import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import * as THREE from 'three';
import {
  BOT_DIFFICULTY_LABELS,
  BotController,
  type BotActorView,
  type BotDifficulty,
  type BotProjectileView,
} from '../src/ai/BotController.ts';
import {
  COMBAT,
  CONFIGURABLE_SKILL_IDS,
  MAP1_TREES,
  PHYSICS,
  SKILL_CATALOG,
  type ConfigurableSkillId,
  type ProjectileKind,
  type SkillId,
} from '../src/config/constants.ts';
import {
  applyGravityPull,
  applyKnockback,
  checkCircleCollision,
  clampBodyToArena,
  clampPointToCircle,
  isPointOutsideArena,
  reflectDirectionXZ,
  resolveWizardObstacleCollision,
  resolveWizardPairCollision,
  stepBodyPhysics,
  type PhysicsBody,
} from '../src/core/Physics.ts';
import { generateRandomTreeLayout } from '../src/maps/MapManager.ts';
import { ShrinkZoneSimulation } from '../src/maps/ShrinkZone.ts';

/** Fast deterministic PRNG (Mulberry32) */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SimWizard extends PhysicsBody, BotActorView {
  id: string;
  ai: BotController;
  hp: number;
  maxHp: number;
  alive: boolean;
  deathTime: number;
  damageDealt: number;
  reflectShieldTimer: number;
  blizzardSlowAccum: number;
  invulnTimer: number;
  blinkHasteTimer: number;
  shieldHp: number;
  shieldTimer: number;
  blackHoleSlow: number;
  applySlowAfterKnockback: boolean;
}

interface SimProjectile extends BotProjectileView {
  id: string;
  volleyId: string;
  age: number;
  maxLifetime: number;
  maxDistance: number;
  traveledDistance: number;
  damage: number;
  bouncedDamage: number;
  terrainDamage: number;
  knockbackForce: number;
  healOnHit: number;
  appliesChill: boolean;
  cannotBeCancelledByNormal: boolean;
  immuneToProjectileClash: boolean;
  ignoresTerrain: boolean;
  bouncesRemaining: number;
  bounceCount: number;
  lastBounceId: string | null;
  bounceIgnoreTicks: number;
  deathCoilRedirected: boolean;
  postTurnTraveled: number;
  boundaryBounceUsed: boolean;
  reflectedCount: number;
}

interface SimHealOrb {
  targetId: string;
  x: number;
  z: number;
  healAmount: number;
  age: number;
}

interface SimArcaneCollapse {
  alive: boolean;
  impacted: boolean;
  ownerId: string;
  x: number;
  z: number;
  age: number;
  pullRadius: number;
  radius: number;
}

interface SimBlizzard {
  alive: boolean;
  ownerId: string;
  x: number;
  z: number;
  age: number;
  active: boolean;
  radius: number;
  dps: number;
}

interface SimMeteor {
  alive: boolean;
  impacted: boolean;
  ownerId: string;
  x: number;
  z: number;
  age: number;
  radius: number;
  damage: number;
  knockback: number;
}

interface SimSkeleton {
  id: string;
  summonerId: string;
  role: 'mage' | 'warrior';
  x: number;
  z: number;
  radius: number;
  hp: number;
  alive: boolean;
  age: number;
  fireTimer: number;
}

interface SimSwarm {
  ownerId: string;
  originX: number;
  originZ: number;
  dirX: number;
  dirZ: number;
  speed: number;
  traveled: number;
  maxRange: number;
  damage: number;
  alive: boolean;
  hitIds: Set<string>;
}

interface SimTree {
  id: string;
  x: number;
  z: number;
  radius: number;
  hp: number;
  alive: boolean;
}

function createSimWizard(
  id: string,
  difficulty: BotDifficulty,
  x: number,
  z: number,
  rng: () => number,
): SimWizard {
  const ai = new BotController(difficulty);
  ai.resetWithRandomLoadout(rng);
  return {
    id,
    ai,
    hp: COMBAT.WIZARD_MAX_HP,
    maxHp: COMBAT.WIZARD_MAX_HP,
    alive: true,
    deathTime: Infinity,
    damageDealt: 0,
    position: new THREE.Vector3(x, 0, z),
    prevPosition: new THREE.Vector3(x, 0, z),
    inputVelocity: new THREE.Vector3(0, 0, 0),
    knockbackVelocity: new THREE.Vector3(0, 0, 0),
    finalVelocity: new THREE.Vector3(0, 0, 0),
    radius: PHYSICS.WIZARD_RADIUS,
    isKnockedBack: false,
    applySlowAfterKnockback: true,
    slowTimer: 0,
    invulnTimer: 0,
    blinkHasteTimer: 0,
    shieldHp: 0,
    shieldTimer: 0,
    onIce: false,
    inQuicksand: false,
    inBlackHole: false,
    blackHoleSlow: 0,
    inBlizzard: false,
    blizzardSlow: 0,
    blizzardSlowAccum: 0,
    iceArmorTimer: 0,
    reflectShieldTimer: 0,
    chillStacks: 0,
    chillTimer: 0,
  };
}

function applyShieldedDamage(victim: SimWizard, rawAmount: number): number {
  let rem = rawAmount;
  if (victim.shieldHp > 0 && victim.shieldTimer > 0) {
    const abs = Math.min(victim.shieldHp, rem);
    victim.shieldHp -= abs;
    rem -= abs;
    if (victim.shieldHp <= 1e-6) {
      victim.shieldHp = 0;
      victim.shieldTimer = 0;
    }
  }
  return rem;
}

function dealSpellDamage(
  victim: SimWizard,
  amount: number,
  attacker: SimWizard | null,
  elapsed: number,
  isDot = false,
): void {
  if (!victim.alive || amount <= 0 || victim.invulnTimer > 0) return;
  const eff = amount * (victim.iceArmorTimer > 0 ? COMBAT.ICE_ARMOR_DAMAGE_MULT : 1.0);
  const afterShield = applyShieldedDamage(victim, eff);
  const actual = Math.min(victim.hp, afterShield);
  victim.hp -= actual;
  if (attacker && attacker.id !== victim.id) {
    attacker.damageDealt += actual;
    // Ice Armor frostbite thorns: taking spell damage slows attacker by 10%
    if (victim.iceArmorTimer > 0 && attacker.alive) {
      if (isDot) {
        attacker.chillStacks = Math.max(1, attacker.chillStacks);
        attacker.chillTimer = Math.max(attacker.chillTimer, 0.5);
      } else {
        attacker.chillStacks = Math.min(COMBAT.ICE_BOLT_MAX_STACKS, attacker.chillStacks + 1);
        attacker.chillTimer = COMBAT.ICE_BOLT_SLOW_DURATION;
      }
    }
  }
  if (victim.hp <= 1e-6) {
    victim.hp = 0;
    victim.alive = false;
    victim.deathTime = elapsed;
    victim.inputVelocity.set(0, 0, 0);
    victim.knockbackVelocity.set(0, 0, 0);
    victim.finalVelocity.set(0, 0, 0);
  }
}

function dealRawDamage(victim: SimWizard, amount: number, elapsed: number): void {
  if (!victim.alive || amount <= 0 || victim.invulnTimer > 0) return;
  const rem = applyShieldedDamage(victim, amount);
  victim.hp = Math.max(0, victim.hp - rem);
  if (victim.hp <= 1e-6) {
    victim.hp = 0;
    victim.alive = false;
    victim.deathTime = elapsed;
  }
}

function createProjectile(
  id: string,
  ownerId: string,
  friendlyOwnerId: string | null,
  volleyId: string,
  kind: ProjectileKind,
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  damageOverride?: number,
  speedOverride?: number,
): SimProjectile {
  const len = Math.hypot(dx, dz) || 1;
  const nx = dx / len;
  const nz = dz / len;

  const base: SimProjectile = {
    id,
    ownerId,
    friendlyOwnerId,
    volleyId,
    kind,
    alive: true,
    age: 0,
    position: { x: ox, z: oz },
    direction: { x: nx, z: nz },
    radius: PHYSICS.FIREBALL_RADIUS,
    speed: COMBAT.FIREBALL_SPEED,
    maxLifetime: COMBAT.FIREBALL_MAX_LIFETIME,
    maxDistance: Infinity,
    traveledDistance: 0,
    damage: COMBAT.FIREBALL_DAMAGE,
    bouncedDamage: COMBAT.FIREBALL_DAMAGE,
    terrainDamage: COMBAT.FIREBALL_TERRAIN_DAMAGE,
    knockbackForce: PHYSICS.KNOCKBACK_FORCE,
    healOnHit: 0,
    appliesChill: kind === 'ice_bolt',
    cannotBeCancelledByNormal: false,
    immuneToProjectileClash: false,
    ignoresTerrain: kind === 'death_coil',
    bouncesRemaining: 0,
    bounceCount: 0,
    lastBounceId: null,
    bounceIgnoreTicks: 0,
    deathCoilRedirected: false,
    postTurnTraveled: 0,
    boundaryBounceUsed: false,
    reflectedCount: 0,
  };

  switch (kind) {
    case 'giant_fireball':
      base.radius = COMBAT.GIANT_FIREBALL_RADIUS;
      base.speed = COMBAT.GIANT_FIREBALL_SPEED;
      base.maxLifetime = COMBAT.GIANT_FIREBALL_MAX_LIFETIME;
      base.damage = COMBAT.GIANT_FIREBALL_DAMAGE;
      base.bouncedDamage = COMBAT.GIANT_FIREBALL_DAMAGE;
      base.terrainDamage = COMBAT.GIANT_FIREBALL_TERRAIN_DAMAGE;
      base.knockbackForce = COMBAT.GIANT_FIREBALL_KNOCKBACK;
      base.cannotBeCancelledByNormal = true;
      break;
    case 'ricochet':
      base.radius = COMBAT.RICOCHET_RADIUS;
      base.speed = COMBAT.RICOCHET_SPEED;
      base.maxLifetime = COMBAT.RICOCHET_MAX_LIFETIME;
      base.damage = COMBAT.RICOCHET_BASE_DAMAGE;
      base.bouncedDamage = COMBAT.RICOCHET_BOUNCED_DAMAGE;
      base.terrainDamage = 0;
      base.bouncesRemaining = COMBAT.RICOCHET_MAX_BOUNCES;
      break;
    case 'swap_orb':
      base.radius = COMBAT.SWAP_RADIUS;
      base.speed = COMBAT.SWAP_SPEED;
      base.maxLifetime = 4.0;
      base.maxDistance = COMBAT.SWAP_MAX_DISTANCE;
      base.damage = 0;
      base.terrainDamage = 0;
      base.knockbackForce = 0;
      base.cannotBeCancelledByNormal = true;
      base.immuneToProjectileClash = true;
      break;
    case 'blackhole_orb':
      base.radius = COMBAT.ARCANE_COLLAPSE_ORB_RADIUS;
      base.speed = COMBAT.ARCANE_COLLAPSE_ORB_SPEED;
      base.maxLifetime = 3.5;
      base.maxDistance = COMBAT.ARCANE_COLLAPSE_MAX_DISTANCE;
      base.damage = 0;
      base.terrainDamage = 0;
      base.knockbackForce = 0;
      break;
    case 'homing_bolt':
      base.radius = COMBAT.HOMING_RADIUS;
      base.speed = COMBAT.HOMING_SPEED;
      base.maxLifetime = COMBAT.HOMING_MAX_LIFETIME;
      base.maxDistance = COMBAT.HOMING_MAX_DISTANCE;
      base.damage = COMBAT.HOMING_DAMAGE;
      base.bouncedDamage = COMBAT.HOMING_DAMAGE;
      base.terrainDamage = 0;
      base.knockbackForce = COMBAT.HOMING_KNOCKBACK;
      break;
    case 'death_coil':
      base.radius = COMBAT.DEATH_COIL_RADIUS;
      base.speed = COMBAT.DEATH_COIL_SPEED;
      base.maxLifetime = COMBAT.DEATH_COIL_MAX_LIFETIME;
      base.damage = COMBAT.DEATH_COIL_DAMAGE;
      base.bouncedDamage = COMBAT.DEATH_COIL_DAMAGE;
      base.terrainDamage = 0;
      base.knockbackForce = 0;
      base.healOnHit = COMBAT.DEATH_COIL_HEAL;
      base.cannotBeCancelledByNormal = true;
      base.immuneToProjectileClash = true;
      break;
    case 'barrage_extra':
      base.damage = COMBAT.BARRAGE_EXTRA_DAMAGE;
      base.bouncedDamage = COMBAT.BARRAGE_EXTRA_DAMAGE;
      break;
    case 'ice_bolt':
      base.damage = COMBAT.ICE_BOLT_DAMAGE;
      base.bouncedDamage = COMBAT.ICE_BOLT_DAMAGE;
      break;
  }
  if (damageOverride !== undefined) base.damage = damageOverride;
  if (speedOverride !== undefined) base.speed = speedOverride;
  return base;
}

interface MatchResult {
  winnerIdx: number;
  placements: number[]; // 1..4 per bot index
  duration: number;
  loadouts: SkillId[][];
  damageDealt: number[];
}

/**
 * Runs one full 4-Bot Free-For-All match at 60Hz fixed timestep using exact game constants & physics.
 */
function runFfaMatch(
  difficulties: [BotDifficulty, BotDifficulty, BotDifficulty, BotDifficulty],
  withForestTrees: boolean,
  rng: () => number,
): MatchResult {
  const dt = PHYSICS.FIXED_DT;
  const baseAngle = rng() * Math.PI * 2;
  const spawnR = 11.5;
  const spawns = [0, 1, 2, 3].map((i) => {
    const a = baseAngle + (Math.PI * 2 * i) / 4;
    return { x: Math.cos(a) * spawnR, z: Math.sin(a) * spawnR };
  });

  const wizards = [0, 1, 2, 3].map((i) =>
    createSimWizard(`bot-${i}`, difficulties[i], spawns[i].x, spawns[i].z, rng),
  );
  const wizardMap = new Map<string, SimWizard>();
  for (const w of wizards) wizardMap.set(w.id, w);

  const trees: SimTree[] = withForestTrees
    ? generateRandomTreeLayout(spawns, rng).specs.map((s) => ({
        id: s.id,
        x: s.x,
        z: s.z,
        radius: s.radius,
        hp: MAP1_TREES.MAX_HP,
        alive: true,
      }))
    : [];

  const shrink = new ShrinkZoneSimulation();
  const projectiles: SimProjectile[] = [];
  const collapses: SimArcaneCollapse[] = [];
  const blizzards: SimBlizzard[] = [];
  const meteors: SimMeteor[] = [];
  const skeletons: SimSkeleton[] = [];
  const swarms: SimSwarm[] = [];
  const healOrbs: SimHealOrb[] = [];

  let uid = 0;
  let elapsed = 0;

  const spawnCollapse = (ownerId: string, x: number, z: number) => {
    const pt = clampPointToCircle(x, z, PHYSICS.ARENA_RADIUS - 0.8);
    collapses.push({
      alive: true,
      impacted: false,
      ownerId,
      x: pt.x,
      z: pt.z,
      age: 0,
      pullRadius: COMBAT.ARCANE_COLLAPSE_PULL_RADIUS,
      radius: COMBAT.ARCANE_COLLAPSE_BLAST_RADIUS,
    });
  };

  const findNearestEnemy = (excludeId: string, x: number, z: number): SimWizard | null => {
    let best: SimWizard | null = null;
    let bestSq = Infinity;
    for (const w of wizards) {
      if (!w.alive || w.id === excludeId) continue;
      const dx = w.position.x - x;
      const dz = w.position.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestSq) {
        bestSq = dSq;
        best = w;
      }
    }
    return best;
  };

  const spawnProj = (
    caster: SimWizard,
    dx: number,
    dz: number,
    kind: ProjectileKind,
    volleyId?: string,
    damageOverride?: number,
    speedOverride?: number,
  ) => {
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    const off =
      kind === 'giant_fireball' ? COMBAT.GIANT_FIREBALL_SPAWN_OFFSET : COMBAT.FIREBALL_SPAWN_OFFSET;
    const id = `p-${++uid}`;
    projectiles.push(
      createProjectile(
        id,
        caster.id,
        null,
        volleyId ?? id,
        kind,
        caster.position.x + nx * off,
        caster.position.z + nz * off,
        nx,
        nz,
        damageOverride,
        speedOverride,
      ),
    );
  };

  const castSkill = (caster: SimWizard, skillId: SkillId, tx: number, tz: number) => {
    const dx = tx - caster.position.x;
    const dz = tz - caster.position.z;
    const dist = Math.hypot(dx, dz);
    const nx = dist > 1e-4 ? dx / dist : 1;
    const nz = dist > 1e-4 ? dz / dist : 0;

    switch (skillId) {
      case 'fireball':
        spawnProj(caster, nx, nz, 'fireball');
        break;
      case 'barrage': {
        const vid = `bar-${++uid}`;
        spawnProj(caster, nx, nz, 'barrage_extra', vid, COMBAT.BARRAGE_DAMAGES[0], COMBAT.BARRAGE_SPEEDS[0]);
        const baseA = Math.atan2(nx, nz);
        const spread = (COMBAT.BARRAGE_SPREAD_DEG * Math.PI) / 180;
        for (let k = 0; k < COMBAT.BARRAGE_EXTRA_COUNT; k++) {
          const a = baseA + (rng() * 2 - 1) * spread;
          spawnProj(
            caster,
            Math.sin(a),
            Math.cos(a),
            'barrage_extra',
            vid,
            COMBAT.BARRAGE_DAMAGES[k + 1],
            COMBAT.BARRAGE_SPEEDS[k + 1],
          );
        }
        break;
      }
      case 'giant_fireball':
        spawnProj(caster, nx, nz, 'giant_fireball');
        break;
      case 'meteor': {
        const d = Math.min(dist, COMBAT.METEOR_CAST_RANGE);
        const dest = clampPointToCircle(
          caster.position.x + nx * d,
          caster.position.z + nz * d,
          PHYSICS.ARENA_RADIUS - 0.6,
        );
        meteors.push({
          alive: true,
          impacted: false,
          ownerId: caster.id,
          x: dest.x,
          z: dest.z,
          age: 0,
          radius: COMBAT.METEOR_RADIUS,
          damage: COMBAT.METEOR_DAMAGE,
          knockback: COMBAT.METEOR_KNOCKBACK,
        });
        break;
      }
      case 'ricochet':
        spawnProj(caster, nx, nz, 'ricochet');
        break;
      case 'arcane_collapse':
        spawnProj(caster, nx, nz, 'blackhole_orb');
        break;
      case 'homing':
        spawnProj(caster, nx, nz, 'homing_bolt');
        break;
      case 'ice_bolt':
        spawnProj(caster, nx, nz, 'ice_bolt');
        break;
      case 'ice_armor':
        caster.iceArmorTimer = COMBAT.ICE_ARMOR_DURATION;
        break;
      case 'blizzard': {
        const d = Math.min(dist, COMBAT.BLIZZARD_CAST_RANGE);
        const dest = clampPointToCircle(
          caster.position.x + nx * d,
          caster.position.z + nz * d,
          PHYSICS.ARENA_RADIUS - 0.6,
        );
        blizzards.push({
          alive: true,
          ownerId: caster.id,
          x: dest.x,
          z: dest.z,
          age: 0,
          active: false,
          radius: COMBAT.BLIZZARD_RADIUS,
          dps: COMBAT.BLIZZARD_DPS,
        });
        break;
      }
      case 'death_coil':
        spawnProj(caster, nx, nz, 'death_coil');
        break;
      case 'raise_skeleton': {
        const a1 = rng() * Math.PI * 2;
        const a2 = a1 + Math.PI * (0.65 + rng() * 0.7);
        const mkPt = (ang: number) => {
          const r =
            COMBAT.SKELETON_MIN_SPAWN_RADIUS +
            rng() * (COMBAT.SKELETON_SPAWN_RADIUS - COMBAT.SKELETON_MIN_SPAWN_RADIUS);
          return clampPointToCircle(
            caster.position.x + Math.sin(ang) * r,
            caster.position.z + Math.cos(ang) * r,
            PHYSICS.ARENA_RADIUS - PHYSICS.SKELETON_RADIUS,
          );
        };
        const p1 = mkPt(a1);
        const p2 = mkPt(a2);
        skeletons.push(
          {
            id: `sk-${++uid}`,
            summonerId: caster.id,
            role: 'mage',
            x: p1.x,
            z: p1.z,
            radius: PHYSICS.SKELETON_RADIUS,
            hp: COMBAT.SKELETON_MAGE_HP,
            alive: true,
            age: 0,
            fireTimer: COMBAT.SKELETON_FIRE_INTERVAL,
          },
          {
            id: `sk-${++uid}`,
            summonerId: caster.id,
            role: 'warrior',
            x: p2.x,
            z: p2.z,
            radius: PHYSICS.SKELETON_RADIUS,
            hp: COMBAT.SKELETON_WARRIOR_HP,
            alive: true,
            age: 0,
            fireTimer: 999,
          },
        );
        break;
      }
      case 'crypt_swarm':
        swarms.push({
          ownerId: caster.id,
          originX: caster.position.x,
          originZ: caster.position.z,
          dirX: nx,
          dirZ: nz,
          speed: COMBAT.CRYPT_SWARM_SPEED,
          traveled: 0,
          maxRange: COMBAT.CRYPT_SWARM_RANGE,
          damage: COMBAT.CRYPT_SWARM_DAMAGE,
          alive: true,
          hitIds: new Set(),
        });
        break;
      case 'blink': {
        caster.position.x += nx * COMBAT.BLINK_DISTANCE;
        caster.position.z += nz * COMBAT.BLINK_DISTANCE;
        clampBodyToArena(caster, PHYSICS.ARENA_RADIUS);
        for (const t of trees) {
          if (t.alive) resolveWizardObstacleCollision(caster, t, PHYSICS.ARENA_RADIUS);
        }
        caster.prevPosition.copy(caster.position);
        caster.invulnTimer = Math.max(caster.invulnTimer, COMBAT.BLINK_INVULN_SEC);
        caster.blinkHasteTimer = Math.max(caster.blinkHasteTimer, COMBAT.BLINK_HASTE_SEC);
        break;
      }
      case 'swap':
        spawnProj(caster, nx, nz, 'swap_orb');
        break;
      case 'reflect':
        caster.reflectShieldTimer = COMBAT.REFLECT_DURATION;
        break;
    }
  };

  const maxTicks = 150 * 60;
  for (let tick = 0; tick < maxTicks; tick++) {
    elapsed += dt;

    let aliveCount = 0;
    for (const w of wizards) {
      if (w.alive) aliveCount++;
    }
    if (aliveCount <= 1) break;

    // 1. Shrink zone & destroy engulfed trees
    shrink.step(dt);
    const activeTrees: SimTree[] = [];
    for (const t of trees) {
      if (!t.alive) continue;
      if (t.x * t.x + t.z * t.z > shrink.currentRadius * shrink.currentRadius) {
        t.alive = false;
        continue;
      }
      activeTrees.push(t);
    }

    // 2. Snapshot & tick timers + AI decisions
    const moves: Array<{ x: number; z: number }> = [];
    for (const w of wizards) {
      w.prevPosition.copy(w.position);
      if (w.reflectShieldTimer > 0) w.reflectShieldTimer = Math.max(0, w.reflectShieldTimer - dt);
      if (w.iceArmorTimer > 0) w.iceArmorTimer = Math.max(0, w.iceArmorTimer - dt);
      if (w.invulnTimer > 0) w.invulnTimer = Math.max(0, w.invulnTimer - dt);
      if (w.blinkHasteTimer > 0) w.blinkHasteTimer = Math.max(0, w.blinkHasteTimer - dt);
      if (w.shieldTimer > 0) {
        w.shieldTimer = Math.max(0, w.shieldTimer - dt);
        if (w.shieldTimer <= 0) w.shieldHp = 0;
      }
      if (w.chillTimer > 0) {
        w.chillTimer = Math.max(0, w.chillTimer - dt);
        if (w.chillTimer <= 0) w.chillStacks = 0;
      }

      if (!w.alive) {
        moves.push({ x: 0, z: 0 });
        continue;
      }
      const enemyPulls = collapses.filter(
        (c) => c.ownerId !== w.id && c.age < COMBAT.ARCANE_COLLAPSE_PULL_SEC,
      );
      const enemyBlasts = [
        ...meteors.filter((m) => m.ownerId !== w.id),
        ...collapses.filter((c) => c.ownerId !== w.id && !c.impacted),
      ];
      const dec = w.ai.update(
        w,
        wizards,
        shrink.currentRadius,
        activeTrees,
        projectiles,
        enemyPulls,
        blizzards,
        enemyBlasts,
        dt,
        rng,
      );
      moves.push({ x: dec.moveX, z: dec.moveZ });
      if (dec.cast && w.ai.hasSkill(dec.cast.skillId)) {
        castSkill(w, dec.cast.skillId, dec.cast.targetX, dec.cast.targetZ);
      }
    }

    // 3. Surface flags (Arcane Collapse 0.7s pull slow 35% on enemies only; Blizzard escalating slow)
    for (const w of wizards) {
      w.inBlackHole = false;
      w.blackHoleSlow = 0;
      let inBz = false;
      if (w.alive) {
        for (const c of collapses) {
          if (!c.alive || c.ownerId === w.id || c.age >= COMBAT.ARCANE_COLLAPSE_PULL_SEC) continue;
          const dist = Math.hypot(c.x - w.position.x, c.z - w.position.z);
          if (dist <= c.pullRadius) {
            w.inBlackHole = true;
            w.blackHoleSlow = Math.max(w.blackHoleSlow, COMBAT.ARCANE_COLLAPSE_PULL_SLOW);
          }
        }
        for (const bz of blizzards) {
          if (!bz.alive || !bz.active || bz.ownerId === w.id) continue;
          const dx = bz.x - w.position.x;
          const dz = bz.z - w.position.z;
          if (dx * dx + dz * dz <= bz.radius * bz.radius) {
            inBz = true;
            break;
          }
        }
      }
      w.inBlizzard = w.alive && inBz;
      if (w.inBlizzard) {
        w.blizzardSlowAccum += dt;
        while (w.blizzardSlowAccum >= COMBAT.BLIZZARD_SLOW_INTERVAL) {
          w.blizzardSlowAccum -= COMBAT.BLIZZARD_SLOW_INTERVAL;
          w.blizzardSlow = Math.min(COMBAT.BLIZZARD_MAX_SLOW, w.blizzardSlow + COMBAT.BLIZZARD_SLOW_STEP);
        }
      } else {
        w.blizzardSlow = 0;
        w.blizzardSlowAccum = 0;
      }
    }

    // 4. Physics step
    for (let i = 0; i < 4; i++) {
      const w = wizards[i];
      if (!w.alive) continue;
      stepBodyPhysics(w, moves[i].x, moves[i].z, PHYSICS.MOVE_SPEED, dt);
    }

    // 5. Meteors
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.age += dt;
      if (m.age >= COMBAT.METEOR_DELAY_SEC) {
        const caster = wizardMap.get(m.ownerId) ?? null;
        for (const w of wizards) {
          if (!w.alive || w.id === m.ownerId) continue;
          const dx = w.position.x - m.x;
          const dz = w.position.z - m.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= m.radius + w.radius) {
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            applyKnockback(w, nx, nz, m.knockback);
            dealSpellDamage(w, m.damage, caster, elapsed);
          }
        }
        for (const sk of skeletons) {
          if (sk.alive && sk.summonerId !== m.ownerId) {
            if (Math.hypot(sk.x - m.x, sk.z - m.z) <= m.radius + sk.radius) {
              sk.hp -= m.damage;
              if (sk.hp <= 0) sk.alive = false;
            }
          }
        }
        for (const t of activeTrees) {
          if (t.alive && Math.hypot(t.x - m.x, t.z - m.z) <= m.radius + t.radius) {
            t.hp -= COMBAT.METEOR_TERRAIN_DAMAGE;
            if (t.hp <= 0) t.alive = false;
          }
        }
        meteors.splice(i, 1);
      }
    }

    // 6. Arcane Collapse (0.7s pull -> 0.6s charge -> detonate at 1.3s: 2.25c, 11 DMG, 17 KB, 2 terrain DMG)
    const totalCollapseTime = COMBAT.ARCANE_COLLAPSE_PULL_SEC + COMBAT.ARCANE_COLLAPSE_DETONATE_DELAY_SEC;
    for (let i = collapses.length - 1; i >= 0; i--) {
      const c = collapses[i];
      c.age += dt;
      const caster = wizardMap.get(c.ownerId) ?? null;

      if (c.age < COMBAT.ARCANE_COLLAPSE_PULL_SEC) {
        for (const w of wizards) {
          if (!w.alive || w.id === c.ownerId) continue;
          applyGravityPull(
            w,
            c.x,
            c.z,
            c.pullRadius,
            COMBAT.ARCANE_COLLAPSE_PULL_FORCE,
            dt,
            PHYSICS.ARENA_RADIUS,
          );
        }
      } else if (c.age >= totalCollapseTime) {
        for (const w of wizards) {
          if (!w.alive || w.id === c.ownerId) continue;
          const dx = w.position.x - c.x;
          const dz = w.position.z - c.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= c.radius + w.radius) {
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            applyKnockback(w, nx, nz, COMBAT.ARCANE_COLLAPSE_KNOCKBACK);
            dealSpellDamage(w, COMBAT.ARCANE_COLLAPSE_DAMAGE, caster, elapsed);
          }
        }
        for (const sk of skeletons) {
          if (sk.alive && sk.summonerId !== c.ownerId) {
            if (Math.hypot(sk.x - c.x, sk.z - c.z) <= c.radius + sk.radius) {
              sk.hp -= COMBAT.ARCANE_COLLAPSE_DAMAGE;
              if (sk.hp <= 0) sk.alive = false;
            }
          }
        }
        for (const t of activeTrees) {
          if (t.alive && Math.hypot(t.x - c.x, t.z - c.z) <= c.radius + t.radius) {
            t.hp -= COMBAT.ARCANE_COLLAPSE_TERRAIN_DAMAGE;
            if (t.hp <= 0) t.alive = false;
          }
        }
        collapses.splice(i, 1);
      }
    }

    // 7. Blizzards
    for (let i = blizzards.length - 1; i >= 0; i--) {
      const bz = blizzards[i];
      bz.age += dt;
      bz.active = bz.age >= COMBAT.BLIZZARD_DELAY_SEC;
      if (bz.age >= COMBAT.BLIZZARD_DELAY_SEC + COMBAT.BLIZZARD_DURATION_SEC) {
        blizzards.splice(i, 1);
        continue;
      }
      if (bz.active) {
        const caster = wizardMap.get(bz.ownerId) ?? null;
        for (const w of wizards) {
          if (!w.alive || w.id === bz.ownerId) continue;
          const dx = w.position.x - bz.x;
          const dz = w.position.z - bz.z;
          if (dx * dx + dz * dz <= bz.radius * bz.radius) {
            dealSpellDamage(w, bz.dps * dt, caster, elapsed, true);
          }
        }
        for (const sk of skeletons) {
          if (!sk.alive || sk.summonerId === bz.ownerId) continue;
          const dx = sk.x - bz.x;
          const dz = sk.z - bz.z;
          if (dx * dx + dz * dz <= bz.radius * bz.radius) {
            sk.hp -= bz.dps * dt;
            if (sk.hp <= 0) sk.alive = false;
          }
        }
      }
    }

    // 8. Skeletons
    for (let i = skeletons.length - 1; i >= 0; i--) {
      const sk = skeletons[i];
      sk.age += dt;
      if (shrink.isOutside(sk.x, sk.z)) {
        sk.hp -= shrink.getDamagePerSecond() * dt;
      }
      if (sk.age >= COMBAT.SKELETON_DURATION || sk.hp <= 0) {
        sk.alive = false;
        skeletons.splice(i, 1);
        continue;
      }
      if (sk.role === 'mage') {
        sk.fireTimer -= dt;
        if (sk.fireTimer <= 0) {
          sk.fireTimer += COMBAT.SKELETON_FIRE_INTERVAL;
          const target = findNearestEnemy(sk.summonerId, sk.x, sk.z);
          let angle: number;
          if (target) {
            const baseA = Math.atan2(target.position.x - sk.x, target.position.z - sk.z);
            const spread = (COMBAT.SKELETON_AIM_SPREAD_DEG * Math.PI) / 180;
            angle = baseA + (rng() * 2 - 1) * spread;
          } else {
            angle = rng() * Math.PI * 2;
          }
          const kind = rng() < COMBAT.SKELETON_ICE_BOLT_CHANCE ? 'ice_bolt' : 'fireball';
          const nx = Math.sin(angle);
          const nz = Math.cos(angle);
          const id = `p-${++uid}`;
          projectiles.push(
            createProjectile(
              id,
              sk.id,
              sk.summonerId,
              id,
              kind,
              sk.x + nx * 0.85,
              sk.z + nz * 0.85,
              nx,
              nz,
            ),
          );
        }
      }
    }

    // 9. Crypt Swarms
    for (let i = swarms.length - 1; i >= 0; i--) {
      const sw = swarms[i];
      sw.traveled += sw.speed * dt;
      if (sw.traveled >= sw.maxRange) {
        swarms.splice(i, 1);
        continue;
      }
      const caster = wizardMap.get(sw.ownerId) ?? null;
      for (const w of wizards) {
        if (!w.alive || w.id === sw.ownerId || sw.hitIds.has(w.id)) continue;
        const dx = w.position.x - sw.originX;
        const dz = w.position.z - sw.originZ;
        const dist = Math.hypot(dx, dz);
        if (Math.abs(dist - sw.traveled) > 0.75 + w.radius || dist > sw.maxRange + w.radius) {
          continue;
        }
        let inCone = dist < 0.2;
        if (!inCone) {
          const dot = (dx / dist) * sw.dirX + (dz / dist) * sw.dirZ;
          const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
          const tol = Math.asin(Math.min(1, w.radius / Math.max(0.5, dist)));
          inCone = ang <= COMBAT.CRYPT_SWARM_HALF_ANGLE_RAD + tol;
        }
        if (inCone) {
          sw.hitIds.add(w.id);
          if (w.reflectShieldTimer > 0) {
            swarms.push({
              ownerId: w.id,
              originX: w.position.x,
              originZ: w.position.z,
              dirX: -sw.dirX,
              dirZ: -sw.dirZ,
              speed: sw.speed * COMBAT.REFLECT_SPEED_MULTIPLIER,
              traveled: 0,
              maxRange: sw.maxRange,
              damage: Math.round(sw.damage * COMBAT.REFLECT_DAMAGE_MULTIPLIER * 100) / 100,
              alive: true,
              hitIds: new Set(),
            });
            continue;
          }
          if (COMBAT.CRYPT_SWARM_KNOCKBACK > 0) {
            applyKnockback(w, sw.dirX, sw.dirZ, COMBAT.CRYPT_SWARM_KNOCKBACK, false);
          }
          dealSpellDamage(w, sw.damage, caster, elapsed);
        }
      }
    }

    // 10. Solid collisions
    for (const w of wizards) {
      if (!w.alive) continue;
      for (const t of activeTrees) {
        if (t.alive) resolveWizardObstacleCollision(w, t, PHYSICS.ARENA_RADIUS);
      }
    }
    for (let i = 0; i < 4; i++) {
      if (!wizards[i].alive) continue;
      for (let j = i + 1; j < 4; j++) {
        if (!wizards[j].alive) continue;
        resolveWizardPairCollision(wizards[i], wizards[j], PHYSICS.ARENA_RADIUS);
      }
    }

    // 11. Shrink lava DPS
    const zoneDps = shrink.getDamagePerSecond();
    for (const w of wizards) {
      if (!w.alive) continue;
      if (shrink.isOutside(w.position.x, w.position.z)) {
        dealRawDamage(w, zoneDps * dt, elapsed);
      }
    }

    // 12. Steer & advance projectiles (Homing accel, Warrior magnet, Death Coil 8-cell turn)
    for (const fb of projectiles) {
      if (!fb.alive) continue;
      fb.age += dt;
      if (fb.age >= fb.maxLifetime) {
        fb.alive = false;
        continue;
      }
      if (fb.bounceIgnoreTicks > 0) {
        fb.bounceIgnoreTicks--;
        if (fb.bounceIgnoreTicks === 0) fb.lastBounceId = null;
      }

      if (fb.kind === 'homing_bolt') {
        fb.speed = Math.min(COMBAT.HOMING_MAX_SPEED, fb.speed + COMBAT.HOMING_ACCEL_PER_SEC * dt);
        const target = findNearestEnemy(fb.ownerId, fb.position.x, fb.position.z);
        if (target) {
          const toTx = target.position.x - fb.position.x;
          const toTz = target.position.z - fb.position.z;
          const tDist = Math.hypot(toTx, toTz);
          if (tDist > 1e-4) {
            const curA = Math.atan2(fb.direction.x, fb.direction.z);
            const tgtA = Math.atan2(toTx, toTz);
            let diff = tgtA - curA;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            const maxT = COMBAT.HOMING_TURN_RATE * dt;
            const nextA = curA + Math.max(-maxT, Math.min(maxT, diff));
            fb.direction.x = Math.sin(nextA);
            fb.direction.z = Math.cos(nextA);
          }
        }
      }

      // Skeleton Warrior 1-cell magnetic attraction
      for (const sk of skeletons) {
        if (!sk.alive || sk.role !== 'warrior') continue;
        if (fb.ownerId === sk.id || fb.ownerId === sk.summonerId || fb.friendlyOwnerId === sk.summonerId) {
          continue;
        }
        if (fb.lastBounceId === sk.id && fb.bounceIgnoreTicks > 0) continue;
        const r = COMBAT.SKELETON_WARRIOR_ATTRACT_RADIUS + fb.radius;
        const dx = sk.x - fb.position.x;
        const dz = sk.z - fb.position.z;
        const dSq = dx * dx + dz * dz;
        if (dSq <= r * r && dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const blend = Math.min(1, dt * 26);
          const bx = fb.direction.x + (dx / d - fb.direction.x) * blend;
          const bz = fb.direction.z + (dz / d - fb.direction.z) * blend;
          const bLen = Math.hypot(bx, bz) || 1;
          fb.direction.x = bx / bLen;
          fb.direction.z = bz / bLen;
          break;
        }
      }

      const stepDist = fb.speed * dt;
      let reachedMax = false;
      if (fb.maxDistance < Infinity && fb.traveledDistance + stepDist >= fb.maxDistance - 1e-5) {
        const rem = Math.max(0, fb.maxDistance - fb.traveledDistance);
        fb.position.x += fb.direction.x * rem;
        fb.position.z += fb.direction.z * rem;
        fb.traveledDistance = fb.maxDistance;
        reachedMax = true;
      } else {
        fb.position.x += fb.direction.x * stepDist;
        fb.position.z += fb.direction.z * stepDist;
        fb.traveledDistance += stepDist;
      }

      // Death Coil 8-cell redirect at 9 cells/s (max 6 cells post-turn!)
      if (fb.kind === 'death_coil') {
        if (!fb.deathCoilRedirected && fb.traveledDistance >= COMBAT.DEATH_COIL_TURN_DISTANCE) {
          fb.deathCoilRedirected = true;
          fb.postTurnTraveled = 0;
          fb.speed = COMBAT.DEATH_COIL_TURNED_SPEED;
          const target = findNearestEnemy(fb.ownerId, fb.position.x, fb.position.z);
          if (target) {
            const dx = target.position.x - fb.position.x;
            const dz = target.position.z - fb.position.z;
            const d = Math.hypot(dx, dz) || 1;
            fb.direction.x = dx / d;
            fb.direction.z = dz / d;
          }
        } else if (fb.deathCoilRedirected) {
          fb.postTurnTraveled += stepDist;
          if (fb.postTurnTraveled >= COMBAT.DEATH_COIL_POST_TURN_MAX_DISTANCE - 1e-5) {
            reachedMax = true;
          }
        }
      }

      // Ricochet first arena boundary bounce!
      if (
        fb.kind === 'ricochet' &&
        !fb.boundaryBounceUsed &&
        fb.bouncesRemaining > 0 &&
        Math.hypot(fb.position.x, fb.position.z) >= PHYSICS.ARENA_RADIUS - fb.radius
      ) {
        const dist = Math.hypot(fb.position.x, fb.position.z) || 1;
        const ref = reflectDirectionXZ(
          fb.direction.x,
          fb.direction.z,
          -fb.position.x / dist,
          -fb.position.z / dist,
        );
        fb.direction.x = ref.x;
        fb.direction.z = ref.z;
        const safeR = PHYSICS.ARENA_RADIUS - fb.radius - 0.12;
        fb.position.x = (fb.position.x / dist) * safeR;
        fb.position.z = (fb.position.z / dist) * safeR;
        fb.boundaryBounceUsed = true;
        fb.bouncesRemaining--;
        fb.bounceCount++;
        fb.damage = fb.bouncedDamage;
        continue;
      }

      const oob = isPointOutsideArena(fb.position.x, fb.position.z, 0.4, PHYSICS.ARENA_RADIUS);
      if (reachedMax || oob) {
        if (fb.kind === 'swap_orb') {
          fb.alive = false;
          const caster = wizardMap.get(fb.ownerId);
          if (caster && caster.alive) {
            const pt = clampPointToCircle(fb.position.x, fb.position.z, PHYSICS.ARENA_RADIUS - caster.radius);
            caster.position.set(pt.x, 0, pt.z);
            caster.prevPosition.copy(caster.position);
            caster.shieldHp = Math.max(caster.shieldHp, COMBAT.SWAP_MISS_SHIELD_HP);
            caster.shieldTimer = Math.max(caster.shieldTimer, COMBAT.SWAP_MISS_SHIELD_DURATION);
          }
          continue;
        }
        if (fb.kind === 'blackhole_orb') {
          fb.alive = false;
          spawnCollapse(fb.ownerId, fb.position.x, fb.position.z);
          continue;
        }
        if (oob || reachedMax) fb.alive = false;
      }
    }

    // 13. Projectile-vs-Projectile clash
    for (let i = 0; i < projectiles.length; i++) {
      const a = projectiles[i];
      if (!a.alive || a.immuneToProjectileClash) continue;
      for (let j = i + 1; j < projectiles.length; j++) {
        const b = projectiles[j];
        if (!b.alive || b.immuneToProjectileClash || a.volleyId === b.volleyId) continue;
        if (checkCircleCollision(a.position.x, a.position.z, a.radius, b.position.x, b.position.z, b.radius)) {
          if (a.kind === 'blackhole_orb' || b.kind === 'blackhole_orb') {
            const bhOrb = a.kind === 'blackhole_orb' ? a : b;
            a.alive = false;
            b.alive = false;
            spawnCollapse(bhOrb.ownerId, (a.position.x + b.position.x) * 0.5, (a.position.z + b.position.z) * 0.5);
            break;
          }
          if (a.cannotBeCancelledByNormal && !b.cannotBeCancelledByNormal) {
            b.alive = false;
            continue;
          }
          if (b.cannotBeCancelledByNormal && !a.cannotBeCancelledByNormal) {
            a.alive = false;
            break;
          }
          a.alive = false;
          b.alive = false;
          break;
        }
      }
    }

    // 14. Projectile-vs-Tree (Death Coil ignores terrain!)
    for (const fb of projectiles) {
      if (!fb.alive || fb.ignoresTerrain) continue;
      for (const t of activeTrees) {
        if (!t.alive) continue;
        if (fb.lastBounceId === t.id && fb.bounceIgnoreTicks > 0) continue;
        if (checkCircleCollision(fb.position.x, fb.position.z, fb.radius, t.x, t.z, t.radius)) {
          if (fb.kind === 'swap_orb') {
            fb.alive = false;
            const caster = wizardMap.get(fb.ownerId);
            if (caster && caster.alive) {
              const cx = caster.position.x;
              const cz = caster.position.z;
              caster.position.set(t.x, 0, t.z);
              caster.prevPosition.copy(caster.position);
              t.x = cx;
              t.z = cz;
            }
            break;
          }
          if (fb.kind === 'blackhole_orb') {
            fb.alive = false;
            spawnCollapse(fb.ownerId, fb.position.x, fb.position.z);
            break;
          }
          if (fb.kind === 'homing_bolt') {
            const dx = fb.position.x - t.x;
            const dz = fb.position.z - t.z;
            const d = Math.hypot(dx, dz) || 1;
            const safe = t.radius + fb.radius + 0.1;
            fb.position.x = t.x + (dx / d) * safe;
            fb.position.z = t.z + (dz / d) * safe;
            continue;
          }
          if (fb.kind === 'ricochet') {
            if (fb.bouncesRemaining > 0) {
              const ref = reflectDirectionXZ(fb.direction.x, fb.direction.z, fb.position.x - t.x, fb.position.z - t.z);
              fb.direction.x = ref.x;
              fb.direction.z = ref.z;
              fb.bouncesRemaining--;
              fb.bounceCount++;
              fb.damage = fb.bouncedDamage;
              fb.lastBounceId = t.id;
              fb.bounceIgnoreTicks = 4;
            } else {
              fb.alive = false;
            }
            break;
          }
          fb.alive = false;
          t.hp -= fb.terrainDamage;
          if (t.hp <= 0) t.alive = false;
          break;
        }
      }
    }

    // 14b. Projectile-vs-Skeleton
    for (const fb of projectiles) {
      if (!fb.alive) continue;
      for (const sk of skeletons) {
        if (!sk.alive) continue;
        if (fb.ownerId === sk.id || fb.ownerId === sk.summonerId || fb.friendlyOwnerId === sk.summonerId) {
          continue;
        }
        if (fb.lastBounceId === sk.id && fb.bounceIgnoreTicks > 0) continue;
        if (checkCircleCollision(fb.position.x, fb.position.z, fb.radius, sk.x, sk.z, sk.radius)) {
          if (fb.kind === 'swap_orb') {
            fb.alive = false;
            const caster = wizardMap.get(fb.ownerId);
            if (caster && caster.alive) {
              const cx = caster.position.x;
              const cz = caster.position.z;
              caster.position.set(sk.x, 0, sk.z);
              caster.prevPosition.copy(caster.position);
              sk.x = cx;
              sk.z = cz;
            }
            break;
          }
          sk.hp -= Math.max(1, fb.damage);
          if (sk.hp <= 0) sk.alive = false;
          if (fb.kind === 'blackhole_orb') {
            fb.alive = false;
            spawnCollapse(fb.ownerId, sk.x, sk.z);
          } else if (fb.kind === 'ricochet' && fb.bouncesRemaining > 0) {
            const ref = reflectDirectionXZ(fb.direction.x, fb.direction.z, fb.position.x - sk.x, fb.position.z - sk.z);
            fb.direction.x = ref.x;
            fb.direction.z = ref.z;
            fb.bouncesRemaining--;
            fb.bounceCount++;
            fb.damage = fb.bouncedDamage;
            fb.lastBounceId = sk.id;
            fb.bounceIgnoreTicks = 4;
          } else {
            fb.alive = false;
          }
          break;
        }
      }
    }

    // 15. Projectile-vs-Wizard
    for (const fb of projectiles) {
      if (!fb.alive) continue;
      for (const w of wizards) {
        if (!w.alive || w.id === fb.ownerId || w.id === fb.friendlyOwnerId) continue;
        if (fb.lastBounceId === w.id && fb.bounceIgnoreTicks > 0) continue;
        if (checkCircleCollision(fb.position.x, fb.position.z, fb.radius, w.position.x, w.position.z, w.radius)) {
          if (w.reflectShieldTimer > 0) {
            fb.direction.x = -fb.direction.x;
            fb.direction.z = -fb.direction.z;
            fb.speed *= COMBAT.REFLECT_SPEED_MULTIPLIER;
            fb.damage = Math.round(fb.damage * COMBAT.REFLECT_DAMAGE_MULTIPLIER * 100) / 100;
            fb.ownerId = w.id;
            fb.friendlyOwnerId = null;
            fb.volleyId = `ref-${fb.id}-${++fb.reflectedCount}`;
            fb.age = 0;
            fb.traveledDistance = 0;
            fb.deathCoilRedirected = false;
            fb.postTurnTraveled = 0;
            const safe = w.radius + fb.radius + 0.16;
            fb.position.x = w.position.x + fb.direction.x * safe;
            fb.position.z = w.position.z + fb.direction.z * safe;
            break;
          }
          if (fb.kind === 'swap_orb') {
            fb.alive = false;
            const caster = wizardMap.get(fb.ownerId);
            if (caster && caster.alive) {
              const cx = caster.position.x;
              const cz = caster.position.z;
              caster.position.set(w.position.x, 0, w.position.z);
              caster.prevPosition.copy(caster.position);
              w.position.set(cx, 0, cz);
              w.prevPosition.copy(w.position);
              dealSpellDamage(w, COMBAT.SWAP_HIT_DAMAGE, caster, elapsed);
            }
            break;
          }
          if (fb.kind === 'blackhole_orb') {
            fb.alive = false;
            spawnCollapse(fb.ownerId, w.position.x, w.position.z);
            break;
          }

          const attacker = wizardMap.get(fb.friendlyOwnerId ?? fb.ownerId) ?? null;
          if (fb.knockbackForce > 0) {
            applyKnockback(w, fb.direction.x, fb.direction.z, fb.knockbackForce);
          }
          dealSpellDamage(w, fb.damage, attacker, elapsed);
          if (fb.appliesChill && w.alive) {
            w.chillStacks = Math.min(COMBAT.ICE_BOLT_MAX_STACKS, w.chillStacks + 1);
            w.chillTimer = COMBAT.ICE_BOLT_SLOW_DURATION;
          }
          if (fb.healOnHit > 0 && attacker && attacker.alive) {
            healOrbs.push({
              targetId: attacker.id,
              x: w.position.x,
              z: w.position.z,
              healAmount: fb.healOnHit,
              age: 0,
            });
          }

          if (fb.kind === 'ricochet' && fb.bouncesRemaining > 0) {
            const ref = reflectDirectionXZ(
              fb.direction.x,
              fb.direction.z,
              fb.position.x - w.position.x,
              fb.position.z - w.position.z,
            );
            fb.direction.x = ref.x;
            fb.direction.z = ref.z;
            fb.bouncesRemaining--;
            fb.bounceCount++;
            fb.damage = fb.bouncedDamage;
            fb.lastBounceId = w.id;
            fb.bounceIgnoreTicks = 4;
          } else {
            fb.alive = false;
          }
          break;
        }
      }
    }

    // 16. Purge dead projectiles & step returning Death Coil heal orbs (12.5 cells/s)
    for (let i = projectiles.length - 1; i >= 0; i--) {
      if (!projectiles[i].alive) projectiles.splice(i, 1);
    }
    for (let i = healOrbs.length - 1; i >= 0; i--) {
      const orb = healOrbs[i];
      orb.age += dt;
      const caster = wizardMap.get(orb.targetId);
      if (!caster || !caster.alive || orb.age >= 6.0) {
        healOrbs.splice(i, 1);
        continue;
      }
      const dx = caster.position.x - orb.x;
      const dz = caster.position.z - orb.z;
      const dist = Math.hypot(dx, dz);
      const step = COMBAT.DEATH_COIL_HEAL_RETURN_SPEED * dt;
      if (dist <= caster.radius + 0.3 || step >= dist) {
        caster.hp = Math.min(caster.maxHp, caster.hp + orb.healAmount);
        healOrbs.splice(i, 1);
      } else {
        orb.x += (dx / dist) * step;
        orb.z += (dz / dist) * step;
      }
    }
  }

  // Rank bots: survivor wins (highest HP if timeout), dead bots ranked by latest deathTime
  const order = [0, 1, 2, 3].sort((a, b) => {
    const wa = wizards[a];
    const wb = wizards[b];
    if (wa.alive !== wb.alive) return wa.alive ? -1 : 1;
    if (wa.alive && wb.alive) return wb.hp - wa.hp;
    return wb.deathTime - wa.deathTime;
  });
  const placements = [0, 0, 0, 0];
  order.forEach((botIdx, rank) => {
    placements[botIdx] = rank + 1;
  });

  return {
    winnerIdx: order[0],
    placements,
    duration: elapsed,
    loadouts: wizards.map((w) => [...w.ai.skills]),
    damageDealt: wizards.map((w) => w.damageDealt),
  };
}

interface SkillStat {
  picks: number;
  wins: number;
  top2: number;
  placementSum: number;
  damageSum: number;
}

interface RawPairStat {
  a: ConfigurableSkillId;
  b: ConfigurableSkillId;
  picks: number;
  wins: number;
  top2: number;
}

interface RawTierShard {
  difficulty: BotDifficulty;
  numMatches: number;
  totalDuration: number;
  wallMs: number;
  stats: Record<ConfigurableSkillId, SkillStat>;
  pairStats: Record<string, RawPairStat>;
}

function runTierShard(
  difficulty: BotDifficulty,
  numMatches: number,
  seed: number,
  matchOffset = 0,
): RawTierShard {
  const rng = createRng(seed);
  const stats = {} as Record<ConfigurableSkillId, SkillStat>;
  for (const id of CONFIGURABLE_SKILL_IDS) {
    stats[id] = { picks: 0, wins: 0, top2: 0, placementSum: 0, damageSum: 0 };
  }
  const pairStats: Record<string, RawPairStat> = {};

  let totalDuration = 0;
  const t0 = performance.now();

  for (let m = 0; m < numMatches; m++) {
    // 50% open arena + 50% forest trees so cover/terrain skills are tested realistically
    const withTrees = (matchOffset + m) % 2 === 1;
    const res = runFfaMatch([difficulty, difficulty, difficulty, difficulty], withTrees, rng);
    totalDuration += res.duration;

    for (let b = 0; b < 4; b++) {
      const won = res.winnerIdx === b;
      const top2 = res.placements[b] <= 2;
      const chosen = [...(res.loadouts[b].slice(1) as ConfigurableSkillId[])].sort();
      for (const sId of chosen) {
        const st = stats[sId];
        st.picks += 1;
        if (won) st.wins += 1;
        if (top2) st.top2 += 1;
        st.placementSum += res.placements[b];
        st.damageSum += res.damageDealt[b];
      }
      // Track all 6 unordered 2-skill pairs in this 4-skill build
      for (let i = 0; i < chosen.length; i++) {
        for (let j = i + 1; j < chosen.length; j++) {
          const key = `${chosen[i]}+${chosen[j]}`;
          let ps = pairStats[key];
          if (!ps) {
            ps = { a: chosen[i], b: chosen[j], picks: 0, wins: 0, top2: 0 };
            pairStats[key] = ps;
          }
          ps.picks += 1;
          if (won) ps.wins += 1;
          if (top2) ps.top2 += 1;
        }
      }
    }
  }

  return {
    difficulty,
    numMatches,
    totalDuration,
    wallMs: performance.now() - t0,
    stats,
    pairStats,
  };
}

function mergeTierShards(difficulty: BotDifficulty, shards: RawTierShard[]) {
  const stats = new Map<ConfigurableSkillId, SkillStat>();
  for (const id of CONFIGURABLE_SKILL_IDS) {
    stats.set(id, { picks: 0, wins: 0, top2: 0, placementSum: 0, damageSum: 0 });
  }
  const pairStats = new Map<string, RawPairStat>();
  let numMatches = 0;
  let totalDuration = 0;
  let wallMs = 0;

  for (const sh of shards) {
    numMatches += sh.numMatches;
    totalDuration += sh.totalDuration;
    wallMs = Math.max(wallMs, sh.wallMs);
    for (const id of CONFIGURABLE_SKILL_IDS) {
      const dst = stats.get(id)!;
      const src = sh.stats[id];
      dst.picks += src.picks;
      dst.wins += src.wins;
      dst.top2 += src.top2;
      dst.placementSum += src.placementSum;
      dst.damageSum += src.damageSum;
    }
    for (const [key, src] of Object.entries(sh.pairStats)) {
      let dst = pairStats.get(key);
      if (!dst) {
        dst = { a: src.a, b: src.b, picks: 0, wins: 0, top2: 0 };
        pairStats.set(key, dst);
      }
      dst.picks += src.picks;
      dst.wins += src.wins;
      dst.top2 += src.top2;
    }
  }

  const rows = CONFIGURABLE_SKILL_IDS.map((id) => {
    const st = stats.get(id)!;
    const winRate = st.picks > 0 ? (st.wins / st.picks) * 100 : 0;
    const top2Rate = st.picks > 0 ? (st.top2 / st.picks) * 100 : 0;
    const avgRank = st.picks > 0 ? st.placementSum / st.picks : 2.5;
    const avgDmg = st.picks > 0 ? st.damageSum / st.picks : 0;
    return {
      id,
      name: SKILL_CATALOG[id].name,
      school: SKILL_CATALOG[id].school,
      picks: st.picks,
      wins: st.wins,
      winRate,
      top2Rate,
      avgRank,
      avgDmg,
    };
  }).sort((a, b) => b.winRate - a.winRate);

  const wrMap = new Map(rows.map((r) => [r.id, r.winRate]));
  const pairs = [...pairStats.values()]
    .filter((p) => p.picks >= 120)
    .map((p) => {
      const winRate = (p.wins / p.picks) * 100;
      const expected = (wrMap.get(p.a) ?? 25) + (wrMap.get(p.b) ?? 25) - 25;
      return {
        pair: `${SKILL_CATALOG[p.a].name} + ${SKILL_CATALOG[p.b].name}`,
        picks: p.picks,
        winRate,
        top2Rate: (p.top2 / p.picks) * 100,
        synergyLift: winRate - expected,
      };
    })
    .sort((a, b) => b.winRate - a.winRate);

  return {
    difficulty,
    numMatches,
    avgMatchSec: totalDuration / numMatches,
    wallMs,
    rows,
    topPairs: pairs.slice(0, 10),
    topSynergyPairs: [...pairs].sort((a, b) => b.synergyLift - a.synergyLift).slice(0, 8),
  };
}

/** Cross-tier calibration test: 300 mixed 4-bot FFA matches (1 High vs 1 Medium vs 2 Low) */
function runCrossTierCalibration(numMatches: number, seed: number) {
  const rng = createRng(seed);
  const wins = { high: 0, medium: 0, low: 0 };
  const appearances = { high: 0, medium: 0, low: 0 };

  for (let m = 0; m < numMatches; m++) {
    const lineup: [BotDifficulty, BotDifficulty, BotDifficulty, BotDifficulty] = [
      'high',
      'medium',
      'low',
      'low',
    ];
    const res = runFfaMatch(lineup, m % 2 === 1, rng);
    for (let i = 0; i < 4; i++) appearances[lineup[i]]++;
    wins[lineup[res.winnerIdx]]++;
  }

  return {
    numMatches,
    highWinRate: (wins.high / appearances.high) * 100,
    mediumWinRate: (wins.medium / appearances.medium) * 100,
    lowWinRate: (wins.low / appearances.low) * 100,
  };
}

const execFileAsync = promisify(execFile);

async function runMain(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === '--worker') {
    const tier = args[1] as BotDifficulty;
    const count = Number(args[2]);
    const seed = Number(args[3]);
    const outFile = args[4];
    const matchOffset = Number(args[5] ?? 0);
    const shard = runTierShard(tier, count, seed, matchOffset);
    fs.writeFileSync(outFile, JSON.stringify(shard), 'utf8');
    return;
  }

  const MATCHES_PER_TIER = Number(args[0] ?? 3000);
  const totalMatches = MATCHES_PER_TIER * 3;
  const maxWorkers = Math.max(3, Math.min(12, os.availableParallelism()));
  const shardsPerTier = Math.max(1, Math.floor(maxWorkers / 3));
  console.log(
    `=== Warlock Brawl ${totalMatches.toLocaleString()}-Match 4-Bot FFA Meta Simulation (${MATCHES_PER_TIER} x 3 tiers, ${shardsPerTier * 3} parallel workers) ===`,
  );

  const scriptFile = path.resolve(process.cwd(), 'scripts/simulate_meta.ts');
  const tiers: Array<{ id: BotDifficulty; baseSeed: number }> = [
    { id: 'low', baseSeed: 202601 },
    { id: 'medium', baseSeed: 202602 },
    { id: 'high', baseSeed: 202603 },
  ];

  const tasks: Array<Promise<void>> = [];
  const tierFiles: Record<BotDifficulty, string[]> = { low: [], medium: [], high: [] };

  const tAll = performance.now();
  for (const tier of tiers) {
    const baseChunk = Math.floor(MATCHES_PER_TIER / shardsPerTier);
    const remainder = MATCHES_PER_TIER % shardsPerTier;
    let offset = 0;
    for (let s = 0; s < shardsPerTier; s++) {
      const count = baseChunk + (s < remainder ? 1 : 0);
      if (count <= 0) continue;
      const outFile = path.resolve(process.cwd(), `scripts/.tmp_sim_${tier.id}_${s}.json`);
      tierFiles[tier.id].push(outFile);
      const seed = tier.baseSeed * 100 + s * 17 + 1;
      const currentOffset = offset;
      offset += count;
      tasks.push(
        execFileAsync(process.execPath, [
          scriptFile,
          '--worker',
          tier.id,
          String(count),
          String(seed),
          outFile,
          String(currentOffset),
        ]).then(() => undefined),
      );
    }
  }

  await Promise.all(tasks);

  const readAndClean = (tier: BotDifficulty) => {
    const shards = tierFiles[tier].map((f) => {
      const data = JSON.parse(fs.readFileSync(f, 'utf8')) as RawTierShard;
      try {
        fs.unlinkSync(f);
      } catch {
        // ignore cleanup error
      }
      return data;
    });
    return mergeTierShards(tier, shards);
  };

  const lowRes = readAndClean('low');
  const medRes = readAndClean('medium');
  const highRes = readAndClean('high');

  const cal = runCrossTierCalibration(300, 202699);
  console.log(
    `\n[Total Wall Time: ${((performance.now() - tAll) / 1000).toFixed(2)}s] [Cross-Tier Calibration (300 mixed FFA: 1 High vs 1 Med vs 2 Low)] High: ${cal.highWinRate.toFixed(1)}% | Medium: ${cal.mediumWinRate.toFixed(1)}% | Low: ${cal.lowWinRate.toFixed(1)}% (baseline 25.0%)`,
  );

  for (const suite of [lowRes, medRes, highRes]) {
    console.log(
      `\n--- ${BOT_DIFFICULTY_LABELS[suite.difficulty]} Bot (${suite.numMatches} matches, avg ${suite.avgMatchSec.toFixed(1)}s/match, sim ${(suite.wallMs / 1000).toFixed(2)}s) ---`,
    );
    console.log('| 技能 | 胜率 | 场次 | 胜场 | 前二率 | 均名次 | 均伤害 |');
    console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const r of suite.rows) {
      console.log(
        `| ${r.name} | ${r.winRate.toFixed(2)}% | ${r.picks} | ${r.wins} | ${r.top2Rate.toFixed(1)}% | ${r.avgRank.toFixed(2)} | ${r.avgDmg.toFixed(1)} |`,
      );
    }
  }

  console.log('\n=== High Bot Top 8 2-Skill Combos (by Win Rate) ===');
  for (const p of highRes.topPairs.slice(0, 8)) {
    console.log(
      `- ${p.pair}: ${p.winRate.toFixed(2)}% WR (${p.picks} picks, Top2 ${p.top2Rate.toFixed(1)}%, Synergy ${p.synergyLift >= 0 ? '+' : ''}${p.synergyLift.toFixed(2)}%)`,
    );
  }
  console.log('\n=== High Bot Top 6 Highest Synergy Lift Combos (1+1 > 2) ===');
  for (const p of highRes.topSynergyPairs.slice(0, 6)) {
    console.log(`- ${p.pair}: ${p.winRate.toFixed(2)}% WR (${p.picks} picks, Synergy +${p.synergyLift.toFixed(2)}%)`);
  }

  const outPath = path.resolve(process.cwd(), 'scripts/meta_sim_results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify({ calibration: cal, low: lowRes, medium: medRes, high: highRes }, null, 2),
    'utf8',
  );
  console.log(`\nSaved JSON results to ${outPath}`);
}

void runMain();
