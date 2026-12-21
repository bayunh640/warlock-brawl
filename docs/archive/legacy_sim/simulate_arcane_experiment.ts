import fs from 'node:fs';
import path from 'node:path';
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

/**
 * EXPERIMENTAL ARCANE SKILL REPLACING BLACK HOLE:
 * 「奥术坍缩 (Arcane Collapse)」
 * - Projectile orb: 9 cells/s (18 u/s), max travel 7 cells (14u), clashes with fireballs to trigger immediately.
 * - Phase 1 (0.65s Implosion): pulls enemies within 3.5 cells (7.0u) inward (3.6 u/s, 35% slow); ZERO effect on caster.
 * - Phase 2 (Detonation at 0.65s): erupts in 2.5 cells (5.0u) radius -> 11 spell DMG + 22 radial outward knockback + 2 terrain DMG.
 * - Cooldown: 11.0s.
 */
const ARCANE_COLLAPSE = {
  NAME: '奥术坍缩',
  COOLDOWN: 11.0,
  ORB_SPEED: 9.0 * PHYSICS.GRID_CELL_SIZE, // 18.0 u/s (9 格/s)
  MAX_DISTANCE: 7.0 * PHYSICS.GRID_CELL_SIZE, // 14.0 u (7 格)
  ORB_RADIUS: 0.48,
  IMPLOSION_SEC: 0.65,
  PULL_RADIUS: 3.5 * PHYSICS.GRID_CELL_SIZE, // 7.0 u (3.5 格)
  PULL_FORCE: 3.6,
  PULL_SLOW: 0.35,
  BLAST_RADIUS: 2.5 * PHYSICS.GRID_CELL_SIZE, // 5.0 u (2.5 格)
  BLAST_DAMAGE: 11,
  BLAST_KNOCKBACK: 22,
  TERRAIN_DAMAGE: 2,
} as const;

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
  boundaryBounceUsed: boolean;
  reflectedCount: number;
}

interface SimArcaneCollapse {
  alive: boolean;
  impacted: boolean;
  ownerId: string;
  x: number;
  z: number;
  age: number;
  pullRadius: number;
  radius: number; // blast radius (for Bot hazard evasion view)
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
      // Experimental Arcane Collapse orb!
      base.radius = ARCANE_COLLAPSE.ORB_RADIUS;
      base.speed = ARCANE_COLLAPSE.ORB_SPEED;
      base.maxLifetime = 3.5;
      base.maxDistance = ARCANE_COLLAPSE.MAX_DISTANCE;
      base.damage = 0;
      base.terrainDamage = 0;
      base.knockbackForce = 0;
      break;
    case 'homing_bolt':
      base.radius = COMBAT.HOMING_RADIUS;
      base.speed = COMBAT.HOMING_SPEED;
      base.maxLifetime = COMBAT.HOMING_MAX_LIFETIME;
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

function runFfaMatch(
  difficulties: [BotDifficulty, BotDifficulty, BotDifficulty, BotDifficulty],
  withForestTrees: boolean,
  rng: () => number,
) {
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
      pullRadius: ARCANE_COLLAPSE.PULL_RADIUS,
      radius: ARCANE_COLLAPSE.BLAST_RADIUS,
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
      case 'blackhole': {
        // Override cooldown to ARCANE_COLLAPSE.COOLDOWN (11s)
        const idx = caster.ai.skills.indexOf('blackhole');
        if (idx !== -1) caster.ai.cooldowns[idx] = ARCANE_COLLAPSE.COOLDOWN;
        spawnProj(caster, nx, nz, 'blackhole_orb');
        break;
      }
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
    for (const w of wizards) if (w.alive) aliveCount++;
    if (aliveCount <= 1) break;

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

    // Bots treat enemy collapsing singularities as urgent meteor-like blast hazards to dodge/blink!
    const allBlastHazards = [...meteors, ...collapses];

    const moves: Array<{ x: number; z: number }> = [];
    for (const w of wizards) {
      w.prevPosition.copy(w.position);
      if (w.reflectShieldTimer > 0) w.reflectShieldTimer = Math.max(0, w.reflectShieldTimer - dt);
      if (w.iceArmorTimer > 0) w.iceArmorTimer = Math.max(0, w.iceArmorTimer - dt);
      if (w.invulnTimer > 0) w.invulnTimer = Math.max(0, w.invulnTimer - dt);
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
      const enemyCollapses = collapses.filter((c) => c.ownerId !== w.id);
      const dec = w.ai.update(
        w,
        wizards,
        shrink.currentRadius,
        activeTrees,
        projectiles,
        enemyCollapses,
        blizzards,
        allBlastHazards.filter((h) => h.ownerId !== w.id),
        dt,
        rng,
      );
      moves.push({ x: dec.moveX, z: dec.moveZ });
      if (dec.cast && w.ai.hasSkill(dec.cast.skillId)) {
        castSkill(w, dec.cast.skillId, dec.cast.targetX, dec.cast.targetZ);
      }
    }

    // Surface flags (Arcane Collapse implosion slow 35% on enemies only + Blizzard slow)
    for (const w of wizards) {
      w.inBlackHole = false;
      w.blackHoleSlow = 0;
      let inBz = false;
      if (w.alive) {
        for (const c of collapses) {
          if (!c.alive || c.ownerId === w.id) continue;
          const dist = Math.hypot(c.x - w.position.x, c.z - w.position.z);
          if (dist <= c.pullRadius) {
            w.inBlackHole = true;
            w.blackHoleSlow = Math.max(w.blackHoleSlow, ARCANE_COLLAPSE.PULL_SLOW);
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

    for (let i = 0; i < 4; i++) {
      const w = wizards[i];
      if (!w.alive) continue;
      stepBodyPhysics(w, moves[i].x, moves[i].z, PHYSICS.MOVE_SPEED, dt);
    }

    // Meteors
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

    // Arcane Collapse (Phase 1: 0.65s inward suction -> Phase 2: radial burst 11 DMG + 22 outward KB!)
    for (let i = collapses.length - 1; i >= 0; i--) {
      const c = collapses[i];
      c.age += dt;
      const caster = wizardMap.get(c.ownerId) ?? null;

      if (c.age < ARCANE_COLLAPSE.IMPLOSION_SEC) {
        for (const w of wizards) {
          if (!w.alive || w.id === c.ownerId) continue;
          applyGravityPull(w, c.x, c.z, c.pullRadius, ARCANE_COLLAPSE.PULL_FORCE, dt, PHYSICS.ARENA_RADIUS);
        }
      } else {
        // Phase 2: Singularity Detonation!
        for (const w of wizards) {
          if (!w.alive || w.id === c.ownerId) continue;
          const dx = w.position.x - c.x;
          const dz = w.position.z - c.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= c.radius + w.radius) {
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            applyKnockback(w, nx, nz, ARCANE_COLLAPSE.BLAST_KNOCKBACK);
            dealSpellDamage(w, ARCANE_COLLAPSE.BLAST_DAMAGE, caster, elapsed);
          }
        }
        for (const sk of skeletons) {
          if (sk.alive && sk.summonerId !== c.ownerId) {
            if (Math.hypot(sk.x - c.x, sk.z - c.z) <= c.radius + sk.radius) {
              sk.hp -= ARCANE_COLLAPSE.BLAST_DAMAGE;
              if (sk.hp <= 0) sk.alive = false;
            }
          }
        }
        for (const t of activeTrees) {
          if (t.alive && Math.hypot(t.x - c.x, t.z - c.z) <= c.radius + t.radius) {
            t.hp -= ARCANE_COLLAPSE.TERRAIN_DAMAGE;
            if (t.hp <= 0) t.alive = false;
          }
        }
        collapses.splice(i, 1);
      }
    }

    // Blizzards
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

    // Skeletons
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
            createProjectile(id, sk.id, sk.summonerId, id, kind, sk.x + nx * 0.85, sk.z + nz * 0.85, nx, nz),
          );
        }
      }
    }

    // Crypt Swarms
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
        if (Math.abs(dist - sw.traveled) > 0.75 + w.radius || dist > sw.maxRange + w.radius) continue;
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
          applyKnockback(w, sw.dirX, sw.dirZ, COMBAT.CRYPT_SWARM_KNOCKBACK, false);
          dealSpellDamage(w, sw.damage, caster, elapsed);
        }
      }
    }

    // Solid collisions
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

    // Shrink lava DPS
    const zoneDps = shrink.getDamagePerSecond();
    for (const w of wizards) {
      if (w.alive && shrink.isOutside(w.position.x, w.position.z)) {
        dealRawDamage(w, zoneDps * dt, elapsed);
      }
    }

    // Projectiles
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

      if (
        fb.kind === 'death_coil' &&
        !fb.deathCoilRedirected &&
        fb.traveledDistance >= COMBAT.DEATH_COIL_TURN_DISTANCE
      ) {
        fb.deathCoilRedirected = true;
        fb.speed = COMBAT.DEATH_COIL_TURNED_SPEED;
        const target = findNearestEnemy(fb.ownerId, fb.position.x, fb.position.z);
        if (target) {
          const dx = target.position.x - fb.position.x;
          const dz = target.position.z - fb.position.z;
          const d = Math.hypot(dx, dz) || 1;
          fb.direction.x = dx / d;
          fb.direction.z = dz / d;
        }
      }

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
        if (oob) fb.alive = false;
      }
    }

    // Clash
    for (let i = 0; i < projectiles.length; i++) {
      const a = projectiles[i];
      if (!a.alive || a.immuneToProjectileClash) continue;
      for (let j = i + 1; j < projectiles.length; j++) {
        const b = projectiles[j];
        if (!b.alive || b.immuneToProjectileClash || a.volleyId === b.volleyId) continue;
        if (checkCircleCollision(a.position.x, a.position.z, a.radius, b.position.x, b.position.z, b.radius)) {
          if (a.kind === 'blackhole_orb' || b.kind === 'blackhole_orb') {
            const orb = a.kind === 'blackhole_orb' ? a : b;
            a.alive = false;
            b.alive = false;
            spawnCollapse(orb.ownerId, (a.position.x + b.position.x) * 0.5, (a.position.z + b.position.z) * 0.5);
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

    // Terrain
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
            } else fb.alive = false;
            break;
          }
          fb.alive = false;
          t.hp -= fb.terrainDamage;
          if (t.hp <= 0) t.alive = false;
          break;
        }
      }
    }

    // Skeleton hit
    for (const fb of projectiles) {
      if (!fb.alive) continue;
      for (const sk of skeletons) {
        if (!sk.alive) continue;
        if (fb.ownerId === sk.id || fb.ownerId === sk.summonerId || fb.friendlyOwnerId === sk.summonerId) continue;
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
          } else fb.alive = false;
          break;
        }
      }
    }

    // Wizard hit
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
          applyKnockback(w, fb.direction.x, fb.direction.z, fb.knockbackForce);
          dealSpellDamage(w, fb.damage, attacker, elapsed);
          if (fb.appliesChill && w.alive) {
            w.chillStacks = Math.min(COMBAT.ICE_BOLT_MAX_STACKS, w.chillStacks + 1);
            w.chillTimer = COMBAT.ICE_BOLT_SLOW_DURATION;
          }
          if (fb.healOnHit > 0 && attacker && attacker.alive) {
            attacker.hp = Math.min(attacker.maxHp, attacker.hp + fb.healOnHit);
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
          } else fb.alive = false;
          break;
        }
      }
    }

    for (let i = projectiles.length - 1; i >= 0; i--) {
      if (!projectiles[i].alive) projectiles.splice(i, 1);
    }
  }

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

function runTierSuite(difficulty: BotDifficulty, numMatches: number, seed: number) {
  const rng = createRng(seed);
  const stats = new Map<ConfigurableSkillId, { picks: number; wins: number; top2: number; placementSum: number; damageSum: number }>();
  for (const id of CONFIGURABLE_SKILL_IDS) {
    stats.set(id, { picks: 0, wins: 0, top2: 0, placementSum: 0, damageSum: 0 });
  }

  let totalDuration = 0;
  const t0 = performance.now();

  for (let m = 0; m < numMatches; m++) {
    const res = runFfaMatch([difficulty, difficulty, difficulty, difficulty], m % 2 === 1, rng);
    totalDuration += res.duration;
    for (let b = 0; b < 4; b++) {
      const won = res.winnerIdx === b;
      const top2 = res.placements[b] <= 2;
      const chosen = res.loadouts[b].slice(1) as ConfigurableSkillId[];
      for (const sId of chosen) {
        const st = stats.get(sId)!;
        st.picks += 1;
        if (won) st.wins += 1;
        if (top2) st.top2 += 1;
        st.placementSum += res.placements[b];
        st.damageSum += res.damageDealt[b];
      }
    }
  }

  const rows = CONFIGURABLE_SKILL_IDS.map((id) => {
    const st = stats.get(id)!;
    return {
      id,
      name: id === 'blackhole' ? `${ARCANE_COLLAPSE.NAME}(新)` : SKILL_CATALOG[id].name,
      school: SKILL_CATALOG[id].school,
      picks: st.picks,
      wins: st.wins,
      winRate: (st.wins / st.picks) * 100,
      top2Rate: (st.top2 / st.picks) * 100,
      avgRank: st.placementSum / st.picks,
      avgDmg: st.damageSum / st.picks,
    };
  }).sort((a, b) => b.winRate - a.winRate);

  return { difficulty, numMatches, avgMatchSec: totalDuration / numMatches, wallMs: performance.now() - t0, rows };
}

console.log('=== Arcane Collapse (奥术坍缩) Experiment: 3,000-Match 4-Bot FFA ===');
const lowRes = runTierSuite('low', 1000, 202601);
const medRes = runTierSuite('medium', 1000, 202602);
const highRes = runTierSuite('high', 1000, 202603);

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

const outPath = path.resolve(process.cwd(), 'scripts/meta_sim_arcane_exp.json');
fs.writeFileSync(outPath, JSON.stringify({ low: lowRes, medium: medRes, high: highRes }, null, 2), 'utf8');
console.log(`\nSaved experiment results to ${outPath}`);
