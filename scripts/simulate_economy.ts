import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import * as THREE from 'three';
import {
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
  SKILL_SCHOOLS,
  type ConfigurableSkillId,
  type ProjectileKind,
  type SkillId,
} from '../src/config/constants.ts';
import {
  CONSUMABLE_CATALOG,
  CONSUMABLE_LIST,
  ECONOMY,
  PASSIVE_ITEM_CATALOG,
  PASSIVE_ITEM_LIST,
  SKILL_UNLOCK_COSTS,
  buyConsumable,
  buyPassiveItem,
  buySkill,
  computeDerivedModifiers,
  createInitialEconomyState,
  getOwnedSkillInSchool,
  getOwnedSkills,
  getScaledSkillCooldown,
  getSkillLevel,
  getSkillLevelScaling,
  getUpgradeCost,
  settleRoundEconomy,
  upgradeSkill,
  type ConsumableId,
  type ParticipantEconomyState,
  type PassiveItemId,
} from '../src/config/economy.ts';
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

type ShopArchetype = 'wide_skills' | 'tall_upgrades' | 'item_tempo';
const ARCHETYPES: ShopArchetype[] = ['wide_skills', 'tall_upgrades', 'item_tempo'];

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

function shuffle<T>(arr: readonly T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Unbiased randomized shopper obeying all real economy rules so every skill, item,
 * consumable, and strategy archetype receives fair causal sample counts.
 */
function shopFairStrategy(
  state: ParticipantEconomyState,
  archetype: ShopArchetype,
  roundNumber: number,
  rng: () => number,
): void {
  const ownedConfigCount = () => state.slots.slice(1).filter((s) => s !== null).length;

  const tryBuyRandomSkill = (): boolean => {
    if (ownedConfigCount() >= 4) return false;
    const schools = shuffle(
      SKILL_SCHOOLS.filter((s) => !getOwnedSkillInSchool(state, s.id)),
      rng,
    );
    for (const sc of schools) {
      const skills = shuffle(sc.skills, rng).filter((id) => state.gold >= SKILL_UNLOCK_COSTS[id]);
      if (skills.length > 0) {
        buySkill(state, skills[0]);
        return true;
      }
    }
    return false;
  };

  const tryUpgradeRandomSkill = (): boolean => {
    const owned = shuffle(getOwnedSkills(state), rng);
    for (const id of owned) {
      const cost = getUpgradeCost(getSkillLevel(state, id));
      if (cost !== null && state.gold >= cost) {
        upgradeSkill(state, id);
        return true;
      }
    }
    return false;
  };

  const tryBuyRandomItem = (): boolean => {
    if (state.items.length >= ECONOMY.MAX_PASSIVE_ITEMS) return false;
    const candidates = shuffle(PASSIVE_ITEM_LIST, rng).filter(
      (it) => !state.items.includes(it.id) && state.gold >= it.cost,
    );
    if (candidates.length > 0) {
      buyPassiveItem(state, candidates[0].id);
      return true;
    }
    return false;
  };

  const tryBuyRandomConsumable = (): void => {
    if (state.consumable !== null) return;
    // Buy consumable ~65% of the time when affordable so we also measure "none" baseline cleanly
    if (rng() > 0.65) return;
    const candidates = shuffle(CONSUMABLE_LIST, rng).filter((c) => state.gold >= c.cost);
    if (candidates.length > 0) {
      buyConsumable(state, candidates[0].id);
    }
  };

  // Round 1: everyone buys 1 starter skill first (so R1 starter win rate is clean!)
  if (roundNumber === 1) {
    tryBuyRandomSkill();
    if (archetype === 'item_tempo' || rng() < 0.5) {
      tryBuyRandomItem();
    }
    tryBuyRandomConsumable();
    return;
  }

  if (archetype === 'wide_skills') {
    while (ownedConfigCount() < Math.min(4, roundNumber) && tryBuyRandomSkill()) {
      // keep filling skills
    }
    for (let k = 0; k < 2; k++) tryUpgradeRandomSkill();
    for (let k = 0; k < 2; k++) tryBuyRandomItem();
    tryUpgradeRandomSkill();
  } else if (archetype === 'tall_upgrades') {
    const capSkills = roundNumber <= 2 ? 2 : roundNumber <= 4 ? 3 : 4;
    if (ownedConfigCount() < capSkills) tryBuyRandomSkill();
    for (let k = 0; k < 3; k++) tryUpgradeRandomSkill();
    tryBuyRandomItem();
    while (tryUpgradeRandomSkill()) {
      // spend on tall upgrades
    }
    tryBuyRandomSkill();
    tryBuyRandomItem();
  } else {
    // item_tempo: prioritize passive items alongside 2-3 core skills
    const itemTarget = Math.min(ECONOMY.MAX_PASSIVE_ITEMS, roundNumber >= 3 ? 3 : 2);
    while (state.items.length < itemTarget && tryBuyRandomItem()) {
      // grab passive items early
    }
    if (ownedConfigCount() < Math.min(4, roundNumber)) tryBuyRandomSkill();
    for (let k = 0; k < 2; k++) tryUpgradeRandomSkill();
    tryBuyRandomSkill();
    tryBuyRandomItem();
  }

  tryBuyRandomConsumable();
}

interface SimWizard extends PhysicsBody, BotActorView {
  id: string;
  econ: ParticipantEconomyState;
  ai: BotController;
  hp: number;
  maxHp: number;
  alive: boolean;
  deathTime: number;
  damageDealt: number;
  indirectDmgDealt: number;
  lavaDmgTaken: number;
  kills: number;
  directKills: number;
  lavaExecutions: number;
  diedToLava: boolean;
  reflectShieldTimer: number;
  blizzardSlowAccum: number;
  invulnTimer: number;
  blinkHasteTimer: number;
  shieldHp: number;
  shieldTimer: number;
  blackHoleSlow: number;
  applySlowAfterKnockback: boolean;
  // Economy item/consumable combat fields
  lavaDamageMult: number;
  outgoingKbMult: number;
  siphonHeal: number;
  siphonDotCooldown: number;
  lavaWalkerReady: boolean;
  lavaImmunityTimer: number;
  emergencyPotionReady: boolean;
  volatileOilCharges: number;
  lastKnockedById: string | null;
  lastKnockedTimer: number;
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
  damage: number;
  knockback: number;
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
  duration: number;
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

function createRoundWizard(
  id: string,
  econ: ParticipantEconomyState,
  difficulty: BotDifficulty,
  x: number,
  z: number,
  rng: () => number,
): SimWizard {
  const mods = computeDerivedModifiers(econ);
  const ai = new BotController(difficulty);
  ai.setCustomLoadout(
    getOwnedSkills(econ),
    (skillId) => getScaledSkillCooldown(skillId, getSkillLevel(econ, skillId), mods.cooldownMult),
    rng,
  );
  return {
    id,
    econ,
    ai,
    hp: mods.maxHp,
    maxHp: mods.maxHp,
    alive: true,
    deathTime: Infinity,
    damageDealt: 0,
    indirectDmgDealt: 0,
    lavaDmgTaken: 0,
    kills: 0,
    directKills: 0,
    lavaExecutions: 0,
    diedToLava: false,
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
    shieldHp: mods.roundStartShieldHp,
    shieldTimer: mods.roundStartShieldHp > 0 ? 9999 : 0,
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
    moveSpeedMult: mods.moveSpeedMult,
    iceTurnMult: mods.iceTurnMult,
    incomingKbMult: mods.incomingKbMult,
    postKbSlowDurationMult: mods.postKbSlowDurationMult,
    lavaDamageMult: mods.lavaDamageMult,
    outgoingKbMult: mods.outgoingKbMult,
    siphonHeal: mods.siphonHeal,
    siphonDotCooldown: 0,
    lavaWalkerReady: econ.consumable === 'lava_walker',
    lavaImmunityTimer: 0,
    emergencyPotionReady: econ.consumable === 'emergency_potion',
    volatileOilCharges: econ.consumable === 'volatile_oil' ? ECONOMY.VOLATILE_OIL_CHARGES : 0,
    lastKnockedById: null,
    lastKnockedTimer: 0,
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

function maybeTriggerEmergencyPotion(victim: SimWizard): void {
  if (
    victim.hp > 0 &&
    victim.emergencyPotionReady &&
    victim.hp / victim.maxHp < ECONOMY.EMERGENCY_POTION_THRESHOLD
  ) {
    victim.emergencyPotionReady = false;
    victim.hp = Math.min(victim.maxHp, victim.hp + ECONOMY.EMERGENCY_POTION_HEAL);
  }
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

  if (attacker && attacker.id !== victim.id && actual > 0) {
    attacker.damageDealt += actual;
    if (attacker.alive && attacker.siphonHeal > 0) {
      if (!isDot || attacker.siphonDotCooldown <= 0) {
        attacker.hp = Math.min(attacker.maxHp, attacker.hp + attacker.siphonHeal);
        if (isDot) attacker.siphonDotCooldown = ECONOMY.SIPHON_AMULET_DOT_CD;
      }
    }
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

  maybeTriggerEmergencyPotion(victim);

  if (victim.hp <= 1e-6) {
    victim.hp = 0;
    victim.alive = false;
    victim.deathTime = elapsed;
    victim.inputVelocity.set(0, 0, 0);
    victim.knockbackVelocity.set(0, 0, 0);
    victim.finalVelocity.set(0, 0, 0);
    if (attacker && attacker.id !== victim.id) {
      attacker.kills += 1;
      attacker.directKills += 1;
    }
  }
}

function dealLavaDamage(
  victim: SimWizard,
  amount: number,
  elapsed: number,
  wizardMap: Map<string, SimWizard>,
): void {
  if (!victim.alive || amount <= 0 || victim.invulnTimer > 0) return;
  if (victim.lavaWalkerReady) {
    victim.lavaWalkerReady = false;
    victim.lavaImmunityTimer = ECONOMY.LAVA_WALKER_IMMUNITY_SEC;
    return;
  }
  if (victim.lavaImmunityTimer > 0) return;
  const rem = applyShieldedDamage(victim, amount * victim.lavaDamageMult);
  const actualBurn = Math.min(victim.hp, rem);
  victim.hp = Math.max(0, victim.hp - rem);
  victim.lavaDmgTaken += actualBurn;
  if (actualBurn > 0 && victim.lastKnockedById && victim.lastKnockedTimer > 0) {
    const pusher = wizardMap.get(victim.lastKnockedById);
    if (pusher && pusher.id !== victim.id) {
      pusher.indirectDmgDealt += actualBurn;
    }
  }
  maybeTriggerEmergencyPotion(victim);
  if (victim.hp <= 1e-6) {
    victim.hp = 0;
    victim.alive = false;
    victim.diedToLava = true;
    victim.deathTime = elapsed;
    if (victim.lastKnockedById && victim.lastKnockedTimer > 0) {
      const killer = wizardMap.get(victim.lastKnockedById);
      if (killer && killer.id !== victim.id) {
        killer.kills += 1;
        killer.lavaExecutions += 1;
      }
    }
  }
}

function applyEconKb(
  attacker: SimWizard | null,
  victim: SimWizard,
  dirX: number,
  dirZ: number,
  baseForce: number,
): void {
  const force = baseForce * (attacker?.outgoingKbMult ?? 1.0);
  applyKnockback(victim, dirX, dirZ, force);
  if (attacker && attacker.id !== victim.id && force > 0) {
    victim.lastKnockedById = attacker.id;
    victim.lastKnockedTimer = ECONOMY.LAVA_EXECUTION_WINDOW_SEC;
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
  mult = 1.0,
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
      base.damage = COMBAT.SWAP_HIT_DAMAGE;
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
  if (mult !== 1.0) {
    base.damage *= mult;
    base.bouncedDamage *= mult;
  }
  return base;
}

interface RoundResult {
  winnerIdx: number;
  placements: number[];
  damageDealt: number[];
  indirectDmgDealt: number[];
  lavaDmgTaken: number[];
  kills: number[];
  directKills: number[];
  lavaExecutions: number[];
  lavaDeaths: number;
  duration: number;
}

function runEconomyRound(
  econs: ParticipantEconomyState[],
  difficulty: BotDifficulty,
  withForestTrees: boolean,
  rng: () => number,
): RoundResult {
  const playerCount = econs.length;
  const dt = PHYSICS.FIXED_DT;
  const baseAngle = rng() * Math.PI * 2;
  const spawnR = playerCount === 2 ? 10.5 : 11.5;
  const indices = Array.from({ length: playerCount }, (_, i) => i);
  const spawns = indices.map((i) => {
    const a = baseAngle + (Math.PI * 2 * i) / playerCount;
    return { x: Math.cos(a) * spawnR, z: Math.sin(a) * spawnR };
  });

  const wizards = indices.map((i) =>
    createRoundWizard(`bot-${i}`, econs[i], difficulty, spawns[i].x, spawns[i].z, rng),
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

  const consumeOil = (caster: SimWizard): number => {
    if (caster.volatileOilCharges <= 0) return 1.0;
    caster.volatileOilCharges -= 1;
    return ECONOMY.VOLATILE_OIL_DMG_MULT;
  };

  const spawnCollapse = (ownerId: string, x: number, z: number) => {
    const pt = clampPointToCircle(x, z, PHYSICS.ARENA_RADIUS - 0.8);
    const owner = wizardMap.get(ownerId);
    const sc = owner ? getSkillLevelScaling(getSkillLevel(owner.econ, 'arcane_collapse')) : getSkillLevelScaling(1);
    const oil = owner ? consumeOil(owner) : 1.0;
    collapses.push({
      alive: true,
      impacted: false,
      ownerId,
      x: pt.x,
      z: pt.z,
      age: 0,
      pullRadius: COMBAT.ARCANE_COLLAPSE_PULL_RADIUS,
      radius: COMBAT.ARCANE_COLLAPSE_BLAST_RADIUS,
      damage: COMBAT.ARCANE_COLLAPSE_DAMAGE * sc.powerMult * oil,
      knockback: COMBAT.ARCANE_COLLAPSE_KNOCKBACK * sc.kbMult,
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
    mult = 1.0,
  ): SimProjectile => {
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    const off =
      kind === 'giant_fireball' ? COMBAT.GIANT_FIREBALL_SPAWN_OFFSET : COMBAT.FIREBALL_SPAWN_OFFSET;
    const id = `p-${++uid}`;
    const p = createProjectile(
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
      mult,
    );
    projectiles.push(p);
    return p;
  };

  const castSkill = (caster: SimWizard, skillId: SkillId, tx: number, tz: number) => {
    const dx = tx - caster.position.x;
    const dz = tz - caster.position.z;
    const dist = Math.hypot(dx, dz);
    const nx = dist > 1e-4 ? dx / dist : 1;
    const nz = dist > 1e-4 ? dz / dist : 0;
    const sc = getSkillLevelScaling(getSkillLevel(caster.econ, skillId));

    switch (skillId) {
      case 'fireball': {
        const p = spawnProj(caster, nx, nz, 'fireball', undefined, undefined, undefined, sc.powerMult * consumeOil(caster));
        p.knockbackForce *= sc.kbMult;
        break;
      }
      case 'barrage': {
        const vid = `bar-${++uid}`;
        const mult = sc.powerMult * consumeOil(caster);
        const p0 = spawnProj(caster, nx, nz, 'barrage_extra', vid, COMBAT.BARRAGE_DAMAGES[0], COMBAT.BARRAGE_SPEEDS[0], mult);
        p0.knockbackForce *= sc.kbMult;
        const baseA = Math.atan2(nx, nz);
        const spread = (COMBAT.BARRAGE_SPREAD_DEG * Math.PI) / 180;
        for (let k = 0; k < COMBAT.BARRAGE_EXTRA_COUNT; k++) {
          const a = baseA + (rng() * 2 - 1) * spread;
          const pk = spawnProj(
            caster,
            Math.sin(a),
            Math.cos(a),
            'barrage_extra',
            vid,
            COMBAT.BARRAGE_DAMAGES[k + 1],
            COMBAT.BARRAGE_SPEEDS[k + 1],
            mult,
          );
          pk.knockbackForce *= sc.kbMult;
        }
        break;
      }
      case 'giant_fireball': {
        const p = spawnProj(caster, nx, nz, 'giant_fireball', undefined, undefined, undefined, sc.powerMult * consumeOil(caster));
        p.knockbackForce *= sc.kbMult;
        break;
      }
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
          damage: COMBAT.METEOR_DAMAGE * sc.powerMult * consumeOil(caster),
          knockback: COMBAT.METEOR_KNOCKBACK * sc.kbMult,
        });
        break;
      }
      case 'ricochet': {
        const p = spawnProj(caster, nx, nz, 'ricochet', undefined, undefined, undefined, sc.powerMult * consumeOil(caster));
        p.knockbackForce *= sc.kbMult;
        break;
      }
      case 'arcane_collapse':
        spawnProj(caster, nx, nz, 'blackhole_orb');
        break;
      case 'homing': {
        const p = spawnProj(caster, nx, nz, 'homing_bolt', undefined, undefined, undefined, sc.powerMult * consumeOil(caster));
        p.knockbackForce *= sc.kbMult;
        break;
      }
      case 'ice_bolt': {
        const p = spawnProj(caster, nx, nz, 'ice_bolt', undefined, undefined, undefined, sc.powerMult * consumeOil(caster));
        p.knockbackForce *= sc.kbMult;
        break;
      }
      case 'ice_armor':
        caster.iceArmorTimer = COMBAT.ICE_ARMOR_DURATION * sc.durationMult;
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
          dps: COMBAT.BLIZZARD_DPS * sc.powerMult * consumeOil(caster),
        });
        break;
      }
      case 'death_coil': {
        const p = spawnProj(
          caster,
          nx,
          nz,
          'death_coil',
          undefined,
          undefined,
          undefined,
          sc.powerMult * consumeOil(caster),
        );
        p.healOnHit = COMBAT.DEATH_COIL_HEAL * sc.powerMult;
        break;
      }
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
        const skDur = COMBAT.SKELETON_DURATION * sc.durationMult;
        skeletons.push(
          {
            id: `sk-${++uid}`,
            summonerId: caster.id,
            role: 'mage',
            x: p1.x,
            z: p1.z,
            radius: PHYSICS.SKELETON_RADIUS,
            hp: Math.round(COMBAT.SKELETON_MAGE_HP * sc.powerMult),
            duration: skDur,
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
            hp: Math.round(COMBAT.SKELETON_WARRIOR_HP * sc.powerMult),
            duration: skDur,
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
          damage: COMBAT.CRYPT_SWARM_DAMAGE * sc.powerMult * consumeOil(caster),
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
        caster.blinkHasteTimer = Math.max(caster.blinkHasteTimer, COMBAT.BLINK_HASTE_SEC * sc.durationMult);
        break;
      }
      case 'swap':
        spawnProj(
          caster,
          nx,
          nz,
          'swap_orb',
          undefined,
          COMBAT.SWAP_HIT_DAMAGE > 0 ? COMBAT.SWAP_HIT_DAMAGE * sc.powerMult * consumeOil(caster) : 0,
        );
        break;
      case 'reflect':
        caster.reflectShieldTimer = COMBAT.REFLECT_DURATION * sc.durationMult;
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

    const moves: Array<{ x: number; z: number }> = [];
    for (const w of wizards) {
      w.prevPosition.copy(w.position);
      if (w.reflectShieldTimer > 0) w.reflectShieldTimer = Math.max(0, w.reflectShieldTimer - dt);
      if (w.iceArmorTimer > 0) w.iceArmorTimer = Math.max(0, w.iceArmorTimer - dt);
      if (w.invulnTimer > 0) w.invulnTimer = Math.max(0, w.invulnTimer - dt);
      if (w.blinkHasteTimer > 0) w.blinkHasteTimer = Math.max(0, w.blinkHasteTimer - dt);
      if (w.siphonDotCooldown > 0) w.siphonDotCooldown = Math.max(0, w.siphonDotCooldown - dt);
      if (w.lavaImmunityTimer > 0) w.lavaImmunityTimer = Math.max(0, w.lavaImmunityTimer - dt);
      if (w.lastKnockedTimer > 0) {
        w.lastKnockedTimer = Math.max(0, w.lastKnockedTimer - dt);
        if (w.lastKnockedTimer <= 0) w.lastKnockedById = null;
      }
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

    for (let i = 0; i < playerCount; i++) {
      if (wizards[i].alive) stepBodyPhysics(wizards[i], moves[i].x, moves[i].z, PHYSICS.MOVE_SPEED, dt);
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
            applyEconKb(caster, w, nx, nz, m.knockback);
            dealSpellDamage(w, m.damage, caster, elapsed);
          }
        }
        for (const sk of skeletons) {
          if (sk.alive && sk.summonerId !== m.ownerId && Math.hypot(sk.x - m.x, sk.z - m.z) <= m.radius + sk.radius) {
            sk.hp -= m.damage;
            if (sk.hp <= 0) sk.alive = false;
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

    // Arcane Collapse
    const totalCollapseTime = COMBAT.ARCANE_COLLAPSE_PULL_SEC + COMBAT.ARCANE_COLLAPSE_DETONATE_DELAY_SEC;
    for (let i = collapses.length - 1; i >= 0; i--) {
      const c = collapses[i];
      c.age += dt;
      const caster = wizardMap.get(c.ownerId) ?? null;
      if (c.age < COMBAT.ARCANE_COLLAPSE_PULL_SEC) {
        for (const w of wizards) {
          if (!w.alive || w.id === c.ownerId) continue;
          applyGravityPull(w, c.x, c.z, c.pullRadius, COMBAT.ARCANE_COLLAPSE_PULL_FORCE, dt, PHYSICS.ARENA_RADIUS);
        }
      } else if (!c.impacted && c.age >= totalCollapseTime) {
        c.impacted = true;
        c.alive = false;
        for (const w of wizards) {
          if (!w.alive || w.id === c.ownerId) continue;
          const dx = w.position.x - c.x;
          const dz = w.position.z - c.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= c.radius + w.radius) {
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            applyEconKb(caster, w, nx, nz, c.knockback);
            dealSpellDamage(w, c.damage, caster, elapsed);
          }
        }
        for (const sk of skeletons) {
          if (sk.alive && sk.summonerId !== c.ownerId && Math.hypot(sk.x - c.x, sk.z - c.z) <= c.radius + sk.radius) {
            sk.hp -= c.damage;
            if (sk.hp <= 0) sk.alive = false;
          }
        }
        for (const t of activeTrees) {
          if (t.alive && Math.hypot(t.x - c.x, t.z - c.z) <= c.radius + t.radius) {
            t.hp -= COMBAT.ARCANE_COLLAPSE_TERRAIN_DAMAGE;
            if (t.hp <= 0) t.alive = false;
          }
        }
      }
      if (!c.alive) collapses.splice(i, 1);
    }

    // Blizzards
    for (let i = blizzards.length - 1; i >= 0; i--) {
      const bz = blizzards[i];
      bz.age += dt;
      if (!bz.active && bz.age >= COMBAT.BLIZZARD_DELAY_SEC) bz.active = true;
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
    const zoneDps = shrink.getDamagePerSecond();
    for (let i = skeletons.length - 1; i >= 0; i--) {
      const sk = skeletons[i];
      if (!sk.alive) {
        skeletons.splice(i, 1);
        continue;
      }
      sk.age += dt;
      if (sk.age >= sk.duration) {
        sk.alive = false;
        skeletons.splice(i, 1);
        continue;
      }
      if (shrink.isOutside(sk.x, sk.z)) {
        sk.hp -= zoneDps * dt;
        if (sk.hp <= 0) {
          sk.alive = false;
          skeletons.splice(i, 1);
          continue;
        }
      }
      if (sk.role === 'mage') {
        sk.fireTimer -= dt;
        if (sk.fireTimer <= 0) {
          sk.fireTimer += COMBAT.SKELETON_FIRE_INTERVAL;
          const enemy = findNearestEnemy(sk.summonerId, sk.x, sk.z);
          let angle = rng() * Math.PI * 2;
          if (enemy) {
            const baseA = Math.atan2(enemy.position.x - sk.x, enemy.position.z - sk.z);
            const sp = (COMBAT.SKELETON_AIM_SPREAD_DEG * Math.PI) / 180;
            angle = baseA + (rng() * 2 - 1) * sp;
          }
          const kind: ProjectileKind = rng() < COMBAT.SKELETON_ICE_BOLT_CHANCE ? 'ice_bolt' : 'fireball';
          const id = `skp-${++uid}`;
          projectiles.push(
            createProjectile(
              id,
              sk.id,
              sk.summonerId,
              id,
              kind,
              sk.x + Math.sin(angle) * 0.85,
              sk.z + Math.cos(angle) * 0.85,
              Math.sin(angle),
              Math.cos(angle),
            ),
          );
        }
      }
    }

    // Crypt Swarms
    const cosHalf = Math.cos(COMBAT.CRYPT_SWARM_HALF_ANGLE_RAD);
    for (let i = swarms.length - 1; i >= 0; i--) {
      const sw = swarms[i];
      sw.traveled += sw.speed * dt;
      if (sw.traveled >= sw.maxRange) {
        swarms.splice(i, 1);
        continue;
      }
      const caster = wizardMap.get(sw.ownerId) ?? null;
      const front = sw.traveled;
      const back = Math.max(0, sw.traveled - 1.6);
      for (const w of wizards) {
        if (!w.alive || w.id === sw.ownerId || sw.hitIds.has(w.id)) continue;
        const rx = w.position.x - sw.originX;
        const rz = w.position.z - sw.originZ;
        const dist = Math.hypot(rx, rz);
        if (dist < back - w.radius || dist > front + w.radius) continue;
        if (dist > 0.35 && (rx * sw.dirX + rz * sw.dirZ) / dist < cosHalf) continue;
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
            maxRange: COMBAT.CRYPT_SWARM_RANGE,
            damage: sw.damage * COMBAT.REFLECT_DAMAGE_MULTIPLIER,
            alive: true,
            hitIds: new Set(),
          });
          continue;
        }
        dealSpellDamage(w, sw.damage, caster, elapsed);
      }
      for (const sk of skeletons) {
        if (!sk.alive || sk.summonerId === sw.ownerId || sw.hitIds.has(sk.id)) continue;
        const rx = sk.x - sw.originX;
        const rz = sk.z - sw.originZ;
        const dist = Math.hypot(rx, rz);
        if (dist < back - sk.radius || dist > front + sk.radius) continue;
        if (dist > 0.35 && (rx * sw.dirX + rz * sw.dirZ) / dist < cosHalf) continue;
        sw.hitIds.add(sk.id);
        sk.hp -= sw.damage;
        if (sk.hp <= 0) sk.alive = false;
      }
    }

    // Solid collisions
    for (let pass = 0; pass < 2; pass++) {
      for (const w of wizards) {
        if (!w.alive) continue;
        for (const t of activeTrees) resolveWizardObstacleCollision(w, t, PHYSICS.ARENA_RADIUS);
      }
      for (let i = 0; i < playerCount; i++) {
        if (!wizards[i].alive) continue;
        for (let j = i + 1; j < playerCount; j++) {
          if (wizards[j].alive) resolveWizardPairCollision(wizards[i], wizards[j], PHYSICS.ARENA_RADIUS);
        }
      }
    }

    // Lava zone DPS
    for (const w of wizards) {
      if (w.alive && shrink.isOutside(w.position.x, w.position.z)) {
        dealLavaDamage(w, zoneDps * dt, elapsed, wizardMap);
      }
    }

    // Projectiles step
    for (const fb of projectiles) {
      if (!fb.alive) continue;
      if (fb.kind === 'homing_bolt') {
        const tgt = findNearestEnemy(fb.ownerId, fb.position.x, fb.position.z);
        if (tgt) {
          const dx = tgt.position.x - fb.position.x;
          const dz = tgt.position.z - fb.position.z;
          const d = Math.hypot(dx, dz);
          if (d > 1e-4) {
            const curA = Math.atan2(fb.direction.x, fb.direction.z);
            const tgtA = Math.atan2(dx, dz);
            let diff = tgtA - curA;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            const maxStep = COMBAT.HOMING_TURN_RATE * dt;
            const nextA = curA + Math.max(-maxStep, Math.min(maxStep, diff));
            fb.direction.x = Math.sin(nextA);
            fb.direction.z = Math.cos(nextA);
          }
        }
      } else if (fb.kind === 'death_coil' && !fb.deathCoilRedirected && fb.traveledDistance >= COMBAT.DEATH_COIL_TURN_DISTANCE) {
        const tgt = findNearestEnemy(fb.ownerId, fb.position.x, fb.position.z);
        fb.deathCoilRedirected = true;
        fb.speed = COMBAT.DEATH_COIL_TURNED_SPEED;
        if (tgt) {
          const dx = tgt.position.x - fb.position.x;
          const dz = tgt.position.z - fb.position.z;
          const d = Math.hypot(dx, dz) || 1;
          fb.direction.x = dx / d;
          fb.direction.z = dz / d;
        }
      }

      if (fb.kind !== 'swap_orb') {
        for (const sk of skeletons) {
          if (!sk.alive || sk.role !== 'warrior') continue;
          if (fb.ownerId === sk.summonerId || fb.friendlyOwnerId === sk.summonerId || fb.ownerId === sk.id) continue;
          const dx = sk.x - fb.position.x;
          const dz = sk.z - fb.position.z;
          const r = COMBAT.SKELETON_WARRIOR_ATTRACT_RADIUS + fb.radius;
          if (dx * dx + dz * dz <= r * r) {
            const d = Math.hypot(dx, dz) || 1;
            const blend = Math.min(1, 14 * dt);
            fb.direction.x += (dx / d - fb.direction.x) * blend;
            fb.direction.z += (dz / d - fb.direction.z) * blend;
            const nl = Math.hypot(fb.direction.x, fb.direction.z) || 1;
            fb.direction.x /= nl;
            fb.direction.z /= nl;
            break;
          }
        }
      }

      if (fb.kind === 'homing_bolt') {
        fb.speed = Math.min(COMBAT.HOMING_MAX_SPEED, fb.speed + COMBAT.HOMING_ACCEL_PER_SEC * dt);
      }
      const stepDist = fb.speed * dt;
      fb.position.x += fb.direction.x * stepDist;
      fb.position.z += fb.direction.z * stepDist;
      fb.age += dt;
      fb.traveledDistance += stepDist;
      if (fb.deathCoilRedirected) fb.postTurnTraveled += stepDist;
      if (fb.bounceIgnoreTicks > 0) fb.bounceIgnoreTicks--;

      const reachedMax =
        fb.age >= fb.maxLifetime ||
        fb.traveledDistance >= fb.maxDistance ||
        (fb.kind === 'death_coil' &&
          fb.deathCoilRedirected &&
          fb.postTurnTraveled >= COMBAT.DEATH_COIL_POST_TURN_MAX_DISTANCE);

      if (fb.kind === 'ricochet' && !fb.boundaryBounceUsed && fb.bouncesRemaining > 0) {
        const dist = Math.hypot(fb.position.x, fb.position.z);
        if (dist + fb.radius >= PHYSICS.ARENA_RADIUS) {
          const ref = reflectDirectionXZ(fb.direction.x, fb.direction.z, -fb.position.x / dist, -fb.position.z / dist);
          fb.direction.x = ref.x;
          fb.direction.z = ref.z;
          const safeR = Math.max(0.5, PHYSICS.ARENA_RADIUS - fb.radius - 0.08);
          fb.position.x = (fb.position.x / dist) * safeR;
          fb.position.z = (fb.position.z / dist) * safeR;
          fb.boundaryBounceUsed = true;
          fb.bouncesRemaining--;
          fb.bounceCount++;
          fb.damage = fb.bouncedDamage;
          continue;
        }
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
            if (COMBAT.SWAP_MISS_SHIELD_HP > 0 && COMBAT.SWAP_MISS_SHIELD_DURATION > 0) {
              const sc = getSkillLevelScaling(getSkillLevel(caster.econ, 'swap'));
              caster.shieldHp = Math.max(caster.shieldHp, COMBAT.SWAP_MISS_SHIELD_HP * sc.powerMult);
              caster.shieldTimer = Math.max(caster.shieldTimer, COMBAT.SWAP_MISS_SHIELD_DURATION);
            }
          }
          continue;
        }
        if (fb.kind === 'blackhole_orb') {
          fb.alive = false;
          spawnCollapse(fb.ownerId, fb.position.x, fb.position.z);
          continue;
        }
        fb.alive = false;
      }
    }

    // Projectile clashes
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
            if (a.kind === 'giant_fireball') {
              a.damage = Math.max(0, a.damage - COMBAT.GIANT_FIREBALL_ABSORB_DAMAGE_DECAY);
              a.knockbackForce = Math.max(0, a.knockbackForce - COMBAT.GIANT_FIREBALL_ABSORB_KB_DECAY);
            }
            continue;
          }
          if (b.cannotBeCancelledByNormal && !a.cannotBeCancelledByNormal) {
            a.alive = false;
            if (b.kind === 'giant_fireball') {
              b.damage = Math.max(0, b.damage - COMBAT.GIANT_FIREBALL_ABSORB_DAMAGE_DECAY);
              b.knockbackForce = Math.max(0, b.knockbackForce - COMBAT.GIANT_FIREBALL_ABSORB_KB_DECAY);
            }
            break;
          }
          a.alive = false;
          b.alive = false;
          break;
        }
      }
    }

    // Projectile-vs-Tree
    for (const fb of projectiles) {
      if (!fb.alive || fb.ignoresTerrain) continue;
      for (const t of activeTrees) {
        if (!t.alive || (fb.lastBounceId === t.id && fb.bounceIgnoreTicks > 0)) continue;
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
          if (fb.kind === 'ricochet' && fb.bouncesRemaining > 0) {
            const ref = reflectDirectionXZ(fb.direction.x, fb.direction.z, fb.position.x - t.x, fb.position.z - t.z);
            fb.direction.x = ref.x;
            fb.direction.z = ref.z;
            fb.bouncesRemaining--;
            fb.bounceCount++;
            fb.damage = fb.bouncedDamage;
            fb.lastBounceId = t.id;
            fb.bounceIgnoreTicks = 4;
            break;
          }
          fb.alive = false;
          t.hp -= fb.terrainDamage;
          if (t.hp <= 0) t.alive = false;
          break;
        }
      }
    }

    // Projectile-vs-Skeleton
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
          } else {
            fb.alive = false;
          }
          break;
        }
      }
    }

    // Projectile-vs-Wizard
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
              w.lastKnockedById = caster.id;
              w.lastKnockedTimer = ECONOMY.LAVA_EXECUTION_WINDOW_SEC;
              const swapDmg = fb.damage > 0 ? fb.damage : COMBAT.SWAP_HIT_DAMAGE;
              if (swapDmg > 0) {
                dealSpellDamage(w, swapDmg, caster, elapsed);
              }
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
            applyEconKb(attacker, w, fb.direction.x, fb.direction.z, fb.knockbackForce);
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
            const ref = reflectDirectionXZ(fb.direction.x, fb.direction.z, fb.position.x - w.position.x, fb.position.z - w.position.z);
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

  const order = indices.slice().sort((a, b) => {
    const wa = wizards[a];
    const wb = wizards[b];
    if (wa.alive !== wb.alive) return wa.alive ? -1 : 1;
    if (wa.alive && wb.alive) return wb.hp - wa.hp;
    return wb.deathTime - wa.deathTime;
  });
  const placements = new Array<number>(playerCount).fill(0);
  order.forEach((botIdx, rank) => {
    placements[botIdx] = rank + 1;
  });

  return {
    winnerIdx: order[0],
    placements,
    damageDealt: wizards.map((w) => w.damageDealt),
    indirectDmgDealt: wizards.map((w) => w.indirectDmgDealt),
    lavaDmgTaken: wizards.map((w) => w.lavaDmgTaken),
    kills: wizards.map((w) => w.kills),
    directKills: wizards.map((w) => w.directKills),
    lavaExecutions: wizards.map((w) => w.lavaExecutions),
    lavaDeaths: wizards.filter((w) => w.diedToLava).length,
    duration: elapsed,
  };
}

interface StatBucket {
  picks: number;
  wins: number;
  top2: number;
  pointsSum: number;
  lvSum: number;
}

interface ConsBucket {
  rounds: number;
  roundWins: number;
  roundTop2: number;
}

interface SnowballTelemetry {
  r1WinnerLaterWins: number[]; // index 0..4 => R2..R6
  r1WinnerGoldGapSum: number[]; // index 0..4 => cumulative gold gap entering R2..R6
  r1LastLaterWins: number[]; // index 0..4 => R2..R6 win count for R1 4th-place (first-out)
  r1LastLaterTop2: number[]; // index 0..4 => R2..R6 top-2 count for R1 first-out
  r1LastGoldGapSum: number[]; // index 0..4 => cumulative gold gap vs lobby avg for R1 first-out
  r1WinnerSeriesWins: number;
  r1WinnerSeriesTies: number;
  r1WinnerSeriesLosses: number;
  r1WinnerTop2: number;
  r1LastSeriesWins: number;
  r1LastTop2: number;
  twoZeroCount: number;
  twoZeroSeriesWins: number;
  twoZeroSeriesTies: number;
  twoZeroSeriesLosses: number;
  twoZeroLaterRoundWins: number; // wins in R3..R6 out of twoZeroCount * 4
  loseStreak2Rounds: number;
  loseStreak2Wins: number;
  loseStreak2Top2: number;
  scoreDist: Record<string, number>; // '6-0', '5-1', '4-2', '3-3'
}

interface RawEconomyShard {
  tournaments: number;
  playerCount: number;
  wallMs: number;
  totalGoldSum: number;
  winnerGoldSum: number;
  loserGoldSum: number;
  finalSkillsSum: number;
  finalLv2PlusSum: number;
  finalLv3Sum: number;
  finalItemsSum: number;
  directDmgSum: number;
  indirectCreditedSum: number;
  lavaDmgTakenSum: number;
  directKillsTotal: number;
  lavaDeathsTotal: number;
  lavaExecsTotal: number;
  roundDurationSum: number;
  snowball: SnowballTelemetry;
  skillFinal: Record<ConfigurableSkillId, StatBucket>;
  skillStarter: Record<ConfigurableSkillId, StatBucket>;
  itemStats: Record<PassiveItemId, StatBucket>;
  archStats: Record<ShopArchetype, StatBucket>;
  consStats: Record<ConsumableId | 'none', ConsBucket>;
}

const RANK_POINTS = [0, 4, 2, 1, 0]; // index = placement 1..4

function runTournamentShard(
  numTournaments: number,
  seed: number,
  offset: number,
  playerCount = 4,
): RawEconomyShard {
  const rng = createRng(seed);
  const mkBucket = (): StatBucket => ({ picks: 0, wins: 0, top2: 0, pointsSum: 0, lvSum: 0 });
  const skillFinal = {} as Record<ConfigurableSkillId, StatBucket>;
  const skillStarter = {} as Record<ConfigurableSkillId, StatBucket>;
  for (const id of CONFIGURABLE_SKILL_IDS) {
    skillFinal[id] = mkBucket();
    skillStarter[id] = mkBucket();
  }
  const itemStats = {} as Record<PassiveItemId, StatBucket>;
  for (const it of PASSIVE_ITEM_LIST) itemStats[it.id] = mkBucket();
  const archStats = {} as Record<ShopArchetype, StatBucket>;
  for (const a of ARCHETYPES) archStats[a] = mkBucket();
  const consStats: Record<ConsumableId | 'none', ConsBucket> = {
    none: { rounds: 0, roundWins: 0, roundTop2: 0 },
    lava_walker: { rounds: 0, roundWins: 0, roundTop2: 0 },
    emergency_potion: { rounds: 0, roundWins: 0, roundTop2: 0 },
    volatile_oil: { rounds: 0, roundWins: 0, roundTop2: 0 },
  };
  const snowball: SnowballTelemetry = {
    r1WinnerLaterWins: [0, 0, 0, 0, 0],
    r1WinnerGoldGapSum: [0, 0, 0, 0, 0],
    r1LastLaterWins: [0, 0, 0, 0, 0],
    r1LastLaterTop2: [0, 0, 0, 0, 0],
    r1LastGoldGapSum: [0, 0, 0, 0, 0],
    r1WinnerSeriesWins: 0,
    r1WinnerSeriesTies: 0,
    r1WinnerSeriesLosses: 0,
    r1WinnerTop2: 0,
    r1LastSeriesWins: 0,
    r1LastTop2: 0,
    twoZeroCount: 0,
    twoZeroSeriesWins: 0,
    twoZeroSeriesTies: 0,
    twoZeroSeriesLosses: 0,
    twoZeroLaterRoundWins: 0,
    loseStreak2Rounds: 0,
    loseStreak2Wins: 0,
    loseStreak2Top2: 0,
    scoreDist: { '6-0': 0, '5-1': 0, '4-2': 0, '3-3': 0 },
  };

  let totalGoldSum = 0;
  let winnerGoldSum = 0;
  let loserGoldSum = 0;
  let finalSkillsSum = 0;
  let finalLv2PlusSum = 0;
  let finalLv3Sum = 0;
  let finalItemsSum = 0;
  let directDmgSum = 0;
  let indirectCreditedSum = 0;
  let lavaDmgTakenSum = 0;
  let directKillsTotal = 0;
  let lavaDeathsTotal = 0;
  let lavaExecsTotal = 0;
  let roundDurationSum = 0;

  const t0 = performance.now();
  const indices = Array.from({ length: playerCount }, (_, i) => i);

  for (let t = 0; t < numTournaments; t++) {
    const econs = indices.map(() => createInitialEconomyState());
    const archetypes = indices.map(() => ARCHETYPES[Math.floor(rng() * ARCHETYPES.length)]);
    const totalPoints = new Array<number>(playerCount).fill(0);
    const totalDmg = new Array<number>(playerCount).fill(0);
    const cumGold = new Array<number>(playerCount).fill(ECONOMY.ROUND_STIPENDS[0]);
    const r1Starter: Array<ConfigurableSkillId | null> = new Array(playerCount).fill(null);
    let r1WinnerIdx = -1;
    let r1LastIdx = -1;
    let r2WinnerIdx = -1;

    for (let r = 1; r <= ECONOMY.TOTAL_ROUNDS; r++) {
      if (r >= 2 && r1WinnerIdx >= 0) {
        const oppAvg =
          cumGold.reduce((acc, g, idx) => (idx === r1WinnerIdx ? acc : acc + g), 0) /
          (playerCount - 1);
        snowball.r1WinnerGoldGapSum[r - 2] += cumGold[r1WinnerIdx] - oppAvg;
      }
      if (r >= 2 && r1LastIdx >= 0) {
        const oppAvgLast =
          cumGold.reduce((acc, g, idx) => (idx === r1LastIdx ? acc : acc + g), 0) /
          (playerCount - 1);
        snowball.r1LastGoldGapSum[r - 2] += cumGold[r1LastIdx] - oppAvgLast;
      }

      const enteredWithLS2 = indices.map((b) => econs[b].loseStreak >= 2);
      for (let b = 0; b < playerCount; b++) {
        shopFairStrategy(econs[b], archetypes[b], r, rng);
        if (r === 1) {
          r1Starter[b] = econs[b].slots[1];
        }
      }

      const withTrees = (offset + t + r) % 2 === 1;
      const res = runEconomyRound(econs, 'high', withTrees, rng);
      roundDurationSum += res.duration;
      lavaDeathsTotal += res.lavaDeaths;

      if (r === 1) {
        r1WinnerIdx = res.winnerIdx;
        r1LastIdx = res.placements.findIndex((pl) => pl === playerCount);
      } else {
        if (r === 2) r2WinnerIdx = res.winnerIdx;
        if (res.winnerIdx === r1WinnerIdx) {
          snowball.r1WinnerLaterWins[r - 2] += 1;
        }
        if (r1LastIdx >= 0) {
          if (res.winnerIdx === r1LastIdx) snowball.r1LastLaterWins[r - 2] += 1;
          if (res.placements[r1LastIdx] <= 2) snowball.r1LastLaterTop2[r - 2] += 1;
        }
        if (r >= 3 && r1WinnerIdx === r2WinnerIdx && res.winnerIdx === r1WinnerIdx) {
          snowball.twoZeroLaterRoundWins += 1;
        }
      }

      for (let b = 0; b < playerCount; b++) {
        const wonRound = res.winnerIdx === b;
        if (enteredWithLS2[b]) {
          snowball.loseStreak2Rounds += 1;
          if (wonRound) snowball.loseStreak2Wins += 1;
          if (res.placements[b] <= 2) snowball.loseStreak2Top2 += 1;
        }
        totalPoints[b] += RANK_POINTS[res.placements[b]];
        totalDmg[b] += res.damageDealt[b];
        directDmgSum += res.damageDealt[b];
        indirectCreditedSum += res.indirectDmgDealt[b];
        lavaDmgTakenSum += res.lavaDmgTaken[b];
        directKillsTotal += res.directKills[b];
        lavaExecsTotal += res.lavaExecutions[b];

        const consKey = econs[b].consumable ?? 'none';
        consStats[consKey].rounds += 1;
        if (wonRound) consStats[consKey].roundWins += 1;
        if (res.placements[b] <= 2) consStats[consKey].roundTop2 += 1;

        const bd = settleRoundEconomy(econs[b], r, {
          wonRound,
          damageDealt: res.damageDealt[b],
          kills: res.kills[b],
          lavaExecutions: res.lavaExecutions[b],
          firstOut: playerCount > 2 && res.placements[b] === playerCount,
        });
        cumGold[b] += bd.total;
      }
    }

    if (playerCount === 2) {
      const r1W = econs[r1WinnerIdx].wins;
      const oppW = econs[1 - r1WinnerIdx].wins;
      if (r1W > oppW) snowball.r1WinnerSeriesWins += 1;
      else if (r1W === oppW) snowball.r1WinnerSeriesTies += 1;
      else snowball.r1WinnerSeriesLosses += 1;

      if (r1WinnerIdx === r2WinnerIdx) {
        snowball.twoZeroCount += 1;
        if (r1W > oppW) snowball.twoZeroSeriesWins += 1;
        else if (r1W === oppW) snowball.twoZeroSeriesTies += 1;
        else snowball.twoZeroSeriesLosses += 1;
      }

      const hi = Math.max(r1W, oppW);
      const lo = Math.min(r1W, oppW);
      const key = `${hi}-${lo}`;
      snowball.scoreDist[key] = (snowball.scoreDist[key] ?? 0) + 1;
    }

    // Rank tournament standings by total points -> round wins -> total damage
    const order = indices.slice().sort((a, b) => {
      if (totalPoints[b] !== totalPoints[a]) return totalPoints[b] - totalPoints[a];
      if (econs[b].wins !== econs[a].wins) return econs[b].wins - econs[a].wins;
      return totalDmg[b] - totalDmg[a];
    });
    const tRank = new Array<number>(playerCount).fill(0);
    order.forEach((bIdx, rank) => {
      tRank[bIdx] = rank + 1;
    });

    if (playerCount > 2) {
      if (r1WinnerIdx >= 0) {
        if (tRank[r1WinnerIdx] === 1) snowball.r1WinnerSeriesWins += 1;
        if (tRank[r1WinnerIdx] <= 2) snowball.r1WinnerTop2 += 1;
        if (r1WinnerIdx === r2WinnerIdx) {
          snowball.twoZeroCount += 1;
          if (tRank[r1WinnerIdx] === 1) snowball.twoZeroSeriesWins += 1;
        }
      }
      if (r1LastIdx >= 0) {
        if (tRank[r1LastIdx] === 1) snowball.r1LastSeriesWins += 1;
        if (tRank[r1LastIdx] <= 2) snowball.r1LastTop2 += 1;
      }
    }

    for (let b = 0; b < playerCount; b++) {
      const won = tRank[b] === 1;
      const top2 = tRank[b] <= 2;
      const pts = totalPoints[b];

      totalGoldSum += cumGold[b];
      if (won) winnerGoldSum += cumGold[b];
      if (tRank[b] === playerCount) loserGoldSum += cumGold[b];

      const owned = getOwnedSkills(econs[b]);
      finalSkillsSum += owned.length - 1; // configurable skills
      for (const id of owned) {
        const lv = getSkillLevel(econs[b], id);
        if (lv >= 2) finalLv2PlusSum += 1;
        if (lv >= 3) finalLv3Sum += 1;
      }
      finalItemsSum += econs[b].items.length;

      // Archetype stats
      const as = archStats[archetypes[b]];
      as.picks += 1;
      if (won) as.wins += 1;
      if (top2) as.top2 += 1;
      as.pointsSum += pts;

      // R1 Starter stats
      const stId = r1Starter[b];
      if (stId) {
        const sb = skillStarter[stId];
        sb.picks += 1;
        if (won) sb.wins += 1;
        if (top2) sb.top2 += 1;
        sb.pointsSum += pts;
      }

      // Final build skill stats
      for (let sIdx = 1; sIdx < 5; sIdx++) {
        const sId = econs[b].slots[sIdx];
        if (!sId) continue;
        const fb = skillFinal[sId];
        fb.picks += 1;
        if (won) fb.wins += 1;
        if (top2) fb.top2 += 1;
        fb.pointsSum += pts;
        fb.lvSum += getSkillLevel(econs[b], sId);
      }

      // Passive item stats
      for (const itId of econs[b].items) {
        const ib = itemStats[itId];
        ib.picks += 1;
        if (won) ib.wins += 1;
        if (top2) ib.top2 += 1;
        ib.pointsSum += pts;
      }
    }
  }

  return {
    tournaments: numTournaments,
    playerCount,
    wallMs: performance.now() - t0,
    totalGoldSum,
    winnerGoldSum,
    loserGoldSum,
    finalSkillsSum,
    finalLv2PlusSum,
    finalLv3Sum,
    finalItemsSum,
    directDmgSum,
    indirectCreditedSum,
    lavaDmgTakenSum,
    directKillsTotal,
    lavaDeathsTotal,
    lavaExecsTotal,
    roundDurationSum,
    snowball,
    skillFinal,
    skillStarter,
    itemStats,
    archStats,
    consStats,
  };
}

const execFileAsync = promisify(execFile);

async function runMain(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === '--worker') {
    try {
      os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // ignore if unsupported
    }
    const count = Number(args[1]);
    const seed = Number(args[2]);
    const outFile = args[3];
    const offset = Number(args[4] ?? 0);
    const playerCount = Number(args[5] ?? 4);
    const shard = runTournamentShard(count, seed, offset, playerCount);
    fs.writeFileSync(outFile, JSON.stringify(shard), 'utf8');
    return;
  }

  const is1v1 = args.includes('--1v1');
  const playerCount = is1v1 ? 2 : 4;
  const workersArgIdx = args.indexOf('--workers');
  const requestedWorkers = workersArgIdx >= 0 ? Number(args[workersArgIdx + 1]) : 3;
  const numArg = args.find((a, idx) => !a.startsWith('--') && idx !== workersArgIdx + 1);
  const TOTAL_TOURNAMENTS = Number(numArg ?? 1000);
  const workers = Math.max(1, Math.min(requestedWorkers || 2, os.availableParallelism()));
  console.log(
    `=== Warlock Brawl ${TOTAL_TOURNAMENTS.toLocaleString()}-Tournament (x6 Rounds = ${(TOTAL_TOURNAMENTS * 6).toLocaleString()} Rounds) ${playerCount}-Bot Economy Simulation (${workers} low-priority workers) ===`,
  );

  const scriptFile = path.resolve(process.cwd(), 'scripts/simulate_economy.ts');
  const tmpFiles: string[] = [];
  const tasks: Array<Promise<void>> = [];

  const baseChunk = Math.floor(TOTAL_TOURNAMENTS / workers);
  const rem = TOTAL_TOURNAMENTS % workers;
  let offset = 0;
  const tAll = performance.now();

  for (let w = 0; w < workers; w++) {
    const count = baseChunk + (w < rem ? 1 : 0);
    if (count <= 0) continue;
    const outFile = path.resolve(process.cwd(), `scripts/.tmp_econ_${w}.json`);
    tmpFiles.push(outFile);
    const curOff = offset;
    offset += count;
    tasks.push(
      execFileAsync(process.execPath, [
        scriptFile,
        '--worker',
        String(count),
        String(20261200 + w * 97 + 1),
        outFile,
        String(curOff),
        String(playerCount),
      ]).then(() => undefined),
    );
  }

  await Promise.all(tasks);

  const shards = tmpFiles.map((f) => {
    const data = JSON.parse(fs.readFileSync(f, 'utf8')) as RawEconomyShard;
    try {
      fs.unlinkSync(f);
    } catch {
      // ignore
    }
    return data;
  });

  const mergeBucket = (dst: StatBucket, src: StatBucket) => {
    dst.picks += src.picks;
    dst.wins += src.wins;
    dst.top2 += src.top2;
    dst.pointsSum += src.pointsSum;
    dst.lvSum += src.lvSum;
  };

  const merged = shards[0];
  for (let i = 1; i < shards.length; i++) {
    const sh = shards[i];
    merged.tournaments += sh.tournaments;
    merged.totalGoldSum += sh.totalGoldSum;
    merged.winnerGoldSum += sh.winnerGoldSum;
    merged.loserGoldSum += sh.loserGoldSum;
    merged.finalSkillsSum += sh.finalSkillsSum;
    merged.finalLv2PlusSum += sh.finalLv2PlusSum;
    merged.finalLv3Sum += sh.finalLv3Sum;
    merged.finalItemsSum += sh.finalItemsSum;
    merged.directDmgSum += sh.directDmgSum;
    merged.indirectCreditedSum += sh.indirectCreditedSum;
    merged.lavaDmgTakenSum += sh.lavaDmgTakenSum;
    merged.directKillsTotal += sh.directKillsTotal;
    merged.lavaDeathsTotal += sh.lavaDeathsTotal;
    merged.lavaExecsTotal += sh.lavaExecsTotal;
    merged.roundDurationSum += sh.roundDurationSum;
    for (let k = 0; k < 5; k++) {
      merged.snowball.r1WinnerLaterWins[k] += sh.snowball.r1WinnerLaterWins[k];
      merged.snowball.r1WinnerGoldGapSum[k] += sh.snowball.r1WinnerGoldGapSum[k];
      merged.snowball.r1LastLaterWins[k] += sh.snowball.r1LastLaterWins[k];
      merged.snowball.r1LastLaterTop2[k] += sh.snowball.r1LastLaterTop2[k];
      merged.snowball.r1LastGoldGapSum[k] += sh.snowball.r1LastGoldGapSum[k];
    }
    merged.snowball.r1WinnerSeriesWins += sh.snowball.r1WinnerSeriesWins;
    merged.snowball.r1WinnerSeriesTies += sh.snowball.r1WinnerSeriesTies;
    merged.snowball.r1WinnerSeriesLosses += sh.snowball.r1WinnerSeriesLosses;
    merged.snowball.r1WinnerTop2 += sh.snowball.r1WinnerTop2;
    merged.snowball.r1LastSeriesWins += sh.snowball.r1LastSeriesWins;
    merged.snowball.r1LastTop2 += sh.snowball.r1LastTop2;
    merged.snowball.twoZeroCount += sh.snowball.twoZeroCount;
    merged.snowball.twoZeroSeriesWins += sh.snowball.twoZeroSeriesWins;
    merged.snowball.twoZeroSeriesTies += sh.snowball.twoZeroSeriesTies;
    merged.snowball.twoZeroSeriesLosses += sh.snowball.twoZeroSeriesLosses;
    merged.snowball.twoZeroLaterRoundWins += sh.snowball.twoZeroLaterRoundWins;
    merged.snowball.loseStreak2Rounds += sh.snowball.loseStreak2Rounds;
    merged.snowball.loseStreak2Wins += sh.snowball.loseStreak2Wins;
    merged.snowball.loseStreak2Top2 += sh.snowball.loseStreak2Top2;
    for (const [k, v] of Object.entries(sh.snowball.scoreDist)) {
      merged.snowball.scoreDist[k] = (merged.snowball.scoreDist[k] ?? 0) + v;
    }
    for (const id of CONFIGURABLE_SKILL_IDS) {
      mergeBucket(merged.skillFinal[id], sh.skillFinal[id]);
      mergeBucket(merged.skillStarter[id], sh.skillStarter[id]);
    }
    for (const it of PASSIVE_ITEM_LIST) mergeBucket(merged.itemStats[it.id], sh.itemStats[it.id]);
    for (const a of ARCHETYPES) mergeBucket(merged.archStats[a], sh.archStats[a]);
    for (const k of ['none', 'lava_walker', 'emergency_potion', 'volatile_oil'] as const) {
      merged.consStats[k].rounds += sh.consStats[k].rounds;
      merged.consStats[k].roundWins += sh.consStats[k].roundWins;
      merged.consStats[k].roundTop2 += sh.consStats[k].roundTop2;
    }
  }

  const N = merged.tournaments;
  const totalBots = N * playerCount;
  const totalRounds = N * ECONOMY.TOTAL_ROUNDS;
  const totalBotRounds = totalRounds * playerCount;
  const totalCombDmg = merged.directDmgSum + merged.lavaDmgTakenSum;
  const totalDeaths = merged.directKillsTotal + merged.lavaDeathsTotal;
  console.log(`\n[Wall Time: ${((performance.now() - tAll) / 1000).toFixed(2)}s | ${N.toLocaleString()} Tournaments (${totalRounds.toLocaleString()} Rounds)]`);
  console.log(
    `Economy Telemetry: Avg 6-Round Gold=${(merged.totalGoldSum / totalBots).toFixed(1)}G | Winner=${(merged.winnerGoldSum / N).toFixed(1)}G | Last=${(merged.loserGoldSum / N).toFixed(1)}G | Avg R6 Skills=${(merged.finalSkillsSum / totalBots).toFixed(2)}/4 | Avg Lv2+=${(merged.finalLv2PlusSum / totalBots).toFixed(2)} | Avg Lv3=${(merged.finalLv3Sum / totalBots).toFixed(2)} | Avg Items=${(merged.finalItemsSum / totalBots).toFixed(2)}/3 | LavaExec/Tournament=${(merged.lavaExecsTotal / N).toFixed(2)}`,
  );
  console.log(
    `Damage Mix (Per-Bot/Round): Direct=${(merged.directDmgSum / totalBotRounds).toFixed(1)} | LavaTaken=${(merged.lavaDmgTakenSum / totalBotRounds).toFixed(1)} (Credited Indirect=${(merged.indirectCreditedSum / totalBotRounds).toFixed(1)}) | Direct Share=${((merged.directDmgSum / Math.max(1, totalCombDmg)) * 100).toFixed(1)}% | Lava Share=${((merged.lavaDmgTakenSum / Math.max(1, totalCombDmg)) * 100).toFixed(1)}%`,
  );
  console.log(
    `Kill Mix (${totalRounds.toLocaleString()} Rounds): DirectKills=${merged.directKillsTotal} (${((merged.directKillsTotal / Math.max(1, totalDeaths)) * 100).toFixed(1)}%) | LavaDeaths=${merged.lavaDeathsTotal} (${((merged.lavaDeathsTotal / Math.max(1, totalDeaths)) * 100).toFixed(1)}%, Credited LavaExec=${merged.lavaExecsTotal}) | Avg Round Duration=${(merged.roundDurationSum / totalRounds).toFixed(1)}s`,
  );

  // Snowball & Comeback report
  const sb = merged.snowball;
  console.log(`\n=== 0. 滚雪球 & 首淘翻盘专项指标 (${playerCount}-Bot 6回合) ===`);
  console.log('| 回合 | R1第1名吃鸡率 | R1第1名金币差 | R1首淘(第4名)吃鸡率 | R1首淘前二率 | R1首淘金币差 |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (let k = 0; k < 5; k++) {
    const wGap = sb.r1WinnerGoldGapSum[k] / N;
    const lGap = sb.r1LastGoldGapSum[k] / N;
    console.log(
      `| R${k + 2} | ${((sb.r1WinnerLaterWins[k] / N) * 100).toFixed(2)}% | ${wGap >= 0 ? '+' : ''}${wGap.toFixed(2)} G | ${((sb.r1LastLaterWins[k] / N) * 100).toFixed(2)}% | ${((sb.r1LastLaterTop2[k] / N) * 100).toFixed(1)}% | ${lGap >= 0 ? '+' : ''}${lGap.toFixed(2)} G |`,
    );
  }
  const r2to6Avg = (sb.r1WinnerLaterWins.reduce((a, b) => a + b, 0) / (N * 5)) * 100;
  const r2to6LastAvg = (sb.r1LastLaterWins.reduce((a, b) => a + b, 0) / (N * 5)) * 100;
  const r2to6LastTop2 = (sb.r1LastLaterTop2.reduce((a, b) => a + b, 0) / (N * 5)) * 100;
  console.log(`R1 第1名 后续 R2~R6 平均单局吃鸡率: ${r2to6Avg.toFixed(2)}% (基准 ${(100 / playerCount).toFixed(1)}%)`);
  console.log(`R1 首淘(第4名) 后续 R2~R6 平均单局吃鸡率: ${r2to6LastAvg.toFixed(2)}% | 平均前二率: ${r2to6LastTop2.toFixed(1)}%`);
  if (sb.loseStreak2Rounds > 0) {
    console.log(
      `2+ 连败吃满 +4G 补贴后的下回合反击: 吃鸡率 ${((sb.loseStreak2Wins / sb.loseStreak2Rounds) * 100).toFixed(2)}% | 前二率 ${((sb.loseStreak2Top2 / sb.loseStreak2Rounds) * 100).toFixed(2)}% (${sb.loseStreak2Rounds} 局)`,
    );
  }
  if (playerCount > 2) {
    console.log(
      `R1 第1名(吃鸡)整轮(6回合)最终战绩: 夺冠 ${((sb.r1WinnerSeriesWins / N) * 100).toFixed(1)}% (基准25%) | 前二 ${((sb.r1WinnerTop2 / N) * 100).toFixed(1)}% (基准50%)`,
    );
    console.log(
      `R1 第4名(垫底)整轮(6回合)逆袭战绩: 逆袭夺冠 ${((sb.r1LastSeriesWins / N) * 100).toFixed(1)}% (基准25%) | 逆袭前二 ${((sb.r1LastTop2 / N) * 100).toFixed(1)}% (基准50%)`,
    );
    if (sb.twoZeroCount > 0) {
      const tz = sb.twoZeroCount;
      console.log(
        `开局 R1+R2 两连鸡者 (${tz} 场) 后续 R3~R6 单局吃鸡率: ${((sb.twoZeroLaterRoundWins / (tz * 4)) * 100).toFixed(2)}% | 最终夺冠率 ${((sb.twoZeroSeriesWins / tz) * 100).toFixed(1)}%`,
      );
    }
  }
  if (playerCount === 2) {
    console.log(
      `R1 胜者整轮(6回合)最终战绩: 胜 ${((sb.r1WinnerSeriesWins / N) * 100).toFixed(1)}% | 平(3:3) ${((sb.r1WinnerSeriesTies / N) * 100).toFixed(1)}% | 遭翻盘 ${((sb.r1WinnerSeriesLosses / N) * 100).toFixed(1)}%`,
    );
    if (sb.twoZeroCount > 0) {
      const tz = sb.twoZeroCount;
      console.log(
        `开局 2:0 领先者 (${tz} 场) 后续 R3~R6 单局胜率: ${((sb.twoZeroLaterRoundWins / (tz * 4)) * 100).toFixed(2)}% | 最终 胜 ${((sb.twoZeroSeriesWins / tz) * 100).toFixed(1)}% / 平 ${((sb.twoZeroSeriesTies / tz) * 100).toFixed(1)}% / 0:2大翻盘 ${((sb.twoZeroSeriesLosses / tz) * 100).toFixed(1)}%`,
      );
    }
    console.log(
      `1v1 6回合比分分布: 6:0=${((sb.scoreDist['6-0'] / N) * 100).toFixed(1)}% | 5:1=${((sb.scoreDist['5-1'] / N) * 100).toFixed(1)}% | 4:2=${((sb.scoreDist['4-2'] / N) * 100).toFixed(1)}% | 3:3=${((sb.scoreDist['3-3'] / N) * 100).toFixed(1)}%`,
    );
  }

  const skillRows = CONFIGURABLE_SKILL_IDS.map((id) => {
    const f = merged.skillFinal[id];
    const s = merged.skillStarter[id];
    return {
      id,
      name: SKILL_CATALOG[id].name,
      cost: SKILL_UNLOCK_COSTS[id],
      picks: f.picks,
      winRate: (f.wins / f.picks) * 100,
      top2Rate: (f.top2 / f.picks) * 100,
      avgPts: f.pointsSum / f.picks,
      avgLv: f.lvSum / f.picks,
      r1Picks: s.picks,
      r1WinRate: s.picks > 0 ? (s.wins / s.picks) * 100 : 0,
    };
  }).sort((a, b) => b.winRate - a.winRate);

  console.log('\n=== 1. 技能 6 回合经济赛胜率排行 (基准 25.00% / 均分 10.50) ===');
  console.log('| 技能 | 价格 | 终局胜率 | R1首发胜率 | 前二率 | 均积分 | 均终局Lv | 场次 |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of skillRows) {
    console.log(
      `| ${r.name} | ${r.cost}G | ${r.winRate.toFixed(2)}% | ${r.r1WinRate.toFixed(2)}% | ${r.top2Rate.toFixed(1)}% | ${r.avgPts.toFixed(2)} | ${r.avgLv.toFixed(2)} | ${r.picks} |`,
    );
  }

  const itemRows = PASSIVE_ITEM_LIST.map((it) => {
    const st = merged.itemStats[it.id];
    return {
      id: it.id,
      name: it.name,
      cost: it.cost,
      picks: st.picks,
      winRate: st.picks > 0 ? (st.wins / st.picks) * 100 : 0,
      top2Rate: st.picks > 0 ? (st.top2 / st.picks) * 100 : 0,
      avgPts: st.picks > 0 ? st.pointsSum / st.picks : 0,
    };
  }).sort((a, b) => b.winRate - a.winRate);

  console.log('\n=== 2. 8 件被动装备 6 回合胜率排行 (基准 25.00% / 均分 10.50) ===');
  console.log('| 装备 | 价格 | 锦标赛胜率 | 前二率 | 均积分 | 购买次数 |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const r of itemRows) {
    console.log(
      `| ${r.name} | ${r.cost}G | ${r.winRate.toFixed(2)}% | ${r.top2Rate.toFixed(1)}% | ${r.avgPts.toFixed(2)} | ${r.picks} |`,
    );
  }

  const consNames: Record<ConsumableId | 'none', string> = {
    none: '未买药剂 (对照)',
    lava_walker: `${CONSUMABLE_CATALOG.lava_walker.name} (3G)`,
    emergency_potion: `${CONSUMABLE_CATALOG.emergency_potion.name} (4G)`,
    volatile_oil: `${CONSUMABLE_CATALOG.volatile_oil.name} (4G)`,
  };
  console.log('\n=== 3. 回合药剂单回合胜率排行 (30,000 回合，基准 25.00%) ===');
  console.log('| 药剂 | 单回合胜率 | 单回合前二 | 登场回合数 |');
  console.log('| --- | ---: | ---: | ---: |');
  for (const k of ['emergency_potion', 'volatile_oil', 'lava_walker', 'none'] as const) {
    const c = merged.consStats[k];
    console.log(
      `| ${consNames[k]} | ${((c.roundWins / c.rounds) * 100).toFixed(2)}% | ${((c.roundTop2 / c.rounds) * 100).toFixed(1)}% | ${c.rounds} |`,
    );
  }

  const archLabels: Record<ShopArchetype, string> = {
    wide_skills: '多技能铺场流 (早开4技)',
    tall_upgrades: '核心冲级流 (先升Lv2/3)',
    item_tempo: '装备节奏流 (早抢被动装)',
  };
  console.log('\n=== 4. 运营发育路线胜率对比 ===');
  console.log('| 路线 | 锦标赛胜率 | 前二率 | 均积分 | 样本 |');
  console.log('| --- | ---: | ---: | ---: | ---: |');
  for (const a of ARCHETYPES) {
    const st = merged.archStats[a];
    console.log(
      `| ${archLabels[a]} | ${((st.wins / st.picks) * 100).toFixed(2)}% | ${((st.top2 / st.picks) * 100).toFixed(1)}% | ${(st.pointsSum / st.picks).toFixed(2)} | ${st.picks} |`,
    );
  }

  const outPath = path.resolve(process.cwd(), 'scripts/economy_sim_results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify({ tournaments: N, skillRows, itemRows, consStats: merged.consStats, archStats: merged.archStats }, null, 2),
    'utf8',
  );
  console.log(`\nSaved JSON results to ${outPath}`);
}

void runMain();
