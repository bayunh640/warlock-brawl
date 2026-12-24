import { createRng } from '../src/core/GameRandom.ts';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BotController, pickRandomBotLoadout } from '../src/ai/BotController.ts';
import {
  COMBAT,
  CONFIGURABLE_SKILL_IDS,
  DEFAULT_LOADOUT,
  MAP4_DESERT,
  MAP5_ARCANE,
  PHYSICS,
  SKILL_CATALOG,
  SKILL_SCHOOLS,
} from '../src/config/constants.ts';
import { isValidSchoolLoadout } from '../src/config/settings.ts';
import {
  ECONOMY,
  PASSIVE_ITEM_CATALOG,
  SKILL_UNLOCK_COSTS,
  buyConsumable,
  buyPassiveItem,
  buySkill,
  computeDerivedModifiers,
  createInitialEconomyState,
  getOwnedSkills,
  getScaledSkillCooldown,
  getSkillLevel,
  getSwapHitDamage,
  getSwapMissShieldHp,
  refundConsumable,
  runBotShopAI,
  sellConsumable,
  sellPassiveItem,
  sellSkill,
  settleRoundEconomy,
  upgradeSkill,
} from '../src/config/economy.ts';
import {
  applyGravityPull,
  applyKnockback,
  getEffectiveMoveSpeed,
  hasShieldUnstoppable,
  stepBodyPhysics,
  type PhysicsBody,
} from '../src/core/Physics.ts';
import { MatchSimulation } from '../src/core/MatchSimulation.ts';
import { ArcaneCollapseField } from '../src/entities/ArcaneCollapse.ts';
import { ArcanePortalPair } from '../src/entities/ArcanePortal.ts';
import { BlizzardZone } from '../src/entities/BlizzardZone.ts';
import { CryptSwarmWave } from '../src/entities/CryptSwarm.ts';
import { Fireball } from '../src/entities/Fireball.ts';
import { MeteorStrike } from '../src/entities/MeteorStrike.ts';
import { SkeletonMage } from '../src/entities/SkeletonMage.ts';
import { SoulHealOrb } from '../src/entities/SoulHealOrb.ts';
import { generateMap4DesertLayout, generateMap5ArcaneLayout } from '../src/maps/MapLayouts.ts';

function createBody(x: number, z: number): PhysicsBody {
  return {
    position: new THREE.Vector3(x, 0, z),
    prevPosition: new THREE.Vector3(x, 0, z),
    inputVelocity: new THREE.Vector3(0, 0, 0),
    knockbackVelocity: new THREE.Vector3(0, 0, 0),
    finalVelocity: new THREE.Vector3(0, 0, 0),
    radius: PHYSICS.WIZARD_RADIUS,
    isKnockedBack: false,
    slowTimer: 0,
    onIce: false,
    inQuicksand: false,
    iceArmorTimer: 0,
    chillStacks: 0,
    chillTimer: 0,
    inBlackHole: false,
    inBlizzard: false,
    blizzardSlow: 0,
  };
}

const rng = createRng(20261224);
console.log('=== Warlock Brawl: Combat and Economy Verification ===');

// 1. 5-School Skill Tree structure & max-1-per-school invariant
{
  assert.equal(SKILL_SCHOOLS.length, 5);
  assert.equal(CONFIGURABLE_SKILL_IDS.length, 15);
  assert.equal(isValidSchoolLoadout(DEFAULT_LOADOUT), true);
  // Reject duplicate school (2 Fire skills)
  assert.equal(isValidSchoolLoadout(['barrage', 'giant_fireball', 'ice_bolt', 'reflect']), false);
  // Reject duplicate school (2 Death skills)
  assert.equal(isValidSchoolLoadout(['death_coil', 'raise_skeleton', 'blink', 'arcane_collapse']), false);

  for (let i = 0; i < 50; i++) {
    const botLoadout = pickRandomBotLoadout(rng);
    assert.equal(botLoadout[0], 'fireball');
    assert.equal(isValidSchoolLoadout(botLoadout.slice(1)), true, 'Bot must obey max-1-per-school rule');
  }
  console.log('[PASS] 1. 5-School Skill Tree (15 configurable + Fireball, max 1/school enforced for player & 50 Bot rolls)');
}

// 2. Giant Fireball 8.5 cells/s (17 u/s) & 12s CD
{
  assert.equal(COMBAT.GIANT_FIREBALL_COOLDOWN, 12.0);
  const giant = new Fireball({
    id: 'g1',
    ownerId: 'p',
    kind: 'giant_fireball',
    origin: new THREE.Vector3(0, 1, 0),
    direction: new THREE.Vector3(1, 0, 0),
    isEnemy: false,
  });
  assert.ok(Math.abs(giant.speed - 17.0) < 1e-6);
  console.log(`[PASS] 2. Giant Fireball speed 8.5 cells/s (${giant.speed.toFixed(1)} u/s), 12s CD`);
}

// 3. Ice Bolt (4.25s CD, 10 格/s, base fireball DMG + stackable 10% 3s chill slow)
{
  assert.equal(COMBAT.ICE_BOLT_COOLDOWN, 4.25);
  const ice = new Fireball({
    id: 'ib1',
    ownerId: 'p',
    kind: 'ice_bolt',
    origin: new THREE.Vector3(0, 1, 0),
    direction: new THREE.Vector3(1, 0, 0),
    isEnemy: false,
  });
  assert.equal(ice.speed, COMBAT.FIREBALL_SPEED);
  assert.equal(ice.damage, COMBAT.FIREBALL_DAMAGE);
  assert.equal(ice.appliesChill, true);

  const b = createBody(0, 0);
  b.chillStacks = 1;
  b.chillTimer = 3.0;
  assert.ok(Math.abs(getEffectiveMoveSpeed(b, PHYSICS.MOVE_SPEED) - 7.2) < 1e-6);
  b.chillStacks = 2;
  assert.ok(Math.abs(getEffectiveMoveSpeed(b, PHYSICS.MOVE_SPEED) - 6.4) < 1e-6);
  b.chillStacks = 3;
  assert.ok(Math.abs(getEffectiveMoveSpeed(b, PHYSICS.MOVE_SPEED) - 5.6) < 1e-6);
  console.log(`[PASS] 3. Ice Bolt (${COMBAT.ICE_BOLT_COOLDOWN}s CD), fireball base damage and stacking chill`);
}

// 4. Ice Armor (6.5s duration, -30% spell damage, -50% knockback, 12.5s CD, chills attackers -10%)
{
  assert.equal(COMBAT.ICE_ARMOR_COOLDOWN, 12.5);
  assert.equal(COMBAT.ICE_ARMOR_DURATION, 6.5);
  assert.equal(COMBAT.ICE_ARMOR_DAMAGE_MULT, 0.7);
  assert.equal(COMBAT.ICE_ARMOR_KNOCKBACK_MULT, 0.5);

  const armored = createBody(0, 0);
  armored.iceArmorTimer = 6.5;
  applyKnockback(armored, 1, 0, PHYSICS.KNOCKBACK_FORCE);
  assert.ok(Math.abs(armored.knockbackVelocity.x - PHYSICS.KNOCKBACK_FORCE * 0.5) < 1e-6);
  console.log(`[PASS] 4. Ice Armor (${COMBAT.ICE_ARMOR_DURATION}s duration, ${COMBAT.ICE_ARMOR_COOLDOWN}s CD), damage & knockback multipliers`);
}

// 5. Blizzard (5 cells range = 10u, 0.6s delay -> 4s active, R=2.5 cells = 5.0u, 5 HP/s, escalating -10%/0.15s slow up to 60%, 12s CD)
{
  assert.equal(COMBAT.BLIZZARD_COOLDOWN, 12.0);
  assert.equal(COMBAT.BLIZZARD_CAST_RANGE, 10.0);
  assert.equal(COMBAT.BLIZZARD_RADIUS, 5.0);
  assert.equal(COMBAT.BLIZZARD_DURATION_SEC, 4.0);
  assert.equal(COMBAT.BLIZZARD_DPS, 5);
  assert.equal(COMBAT.BLIZZARD_SLOW_STEP, 0.1);
  assert.equal(COMBAT.BLIZZARD_SLOW_INTERVAL, 0.15);
  assert.equal(COMBAT.BLIZZARD_MAX_SLOW, 0.6);

  const bz = new BlizzardZone('bz1', 'player', 4, 0);
  assert.equal(COMBAT.BLIZZARD_DELAY_SEC, 0.6);
  assert.equal(bz.active, false);
  for (let i = 0; i < 34; i++) bz.step(PHYSICS.FIXED_DT);
  assert.equal(bz.active, false);
  for (let i = 0; i < 4; i++) bz.step(PHYSICS.FIXED_DT);
  assert.equal(bz.active, true);
  assert.equal(bz.containsPoint(8.8, 0), true, 'Radius 2.5 cells = 5.0u should reach x=8.8 from x=4');
  assert.equal(bz.containsPoint(9.5, 0), false);

  // Escalating slow verification (+10% every 0.15s -> caps at 60%)
  const slowed = createBody(4, 0);
  slowed.inBlizzard = true;
  slowed.blizzardSlow = 0.1;
  assert.ok(Math.abs(getEffectiveMoveSpeed(slowed, PHYSICS.MOVE_SPEED) - 7.2) < 1e-6);
  slowed.blizzardSlow = 0.6;
  assert.ok(Math.abs(getEffectiveMoveSpeed(slowed, PHYSICS.MOVE_SPEED) - 3.2) < 1e-6);
  slowed.blizzardSlow = 0.9; // must clamp at 60%
  assert.ok(Math.abs(getEffectiveMoveSpeed(slowed, PHYSICS.MOVE_SPEED) - 3.2) < 1e-6);

  for (let i = 0; i < 245; i++) bz.step(PHYSICS.FIXED_DT);
  assert.equal(bz.alive, false);
  console.log(`[PASS] 5. Blizzard (${COMBAT.BLIZZARD_COOLDOWN}s CD), range, damage and escalating slow`);
}

// 6. Raise Skeleton (Mage 8 HP + Warrior 16 HP within 1.5 cells, 10s duration, 14.5s CD)
{
  assert.equal(COMBAT.RAISE_SKELETON_COOLDOWN, 14.5);
  assert.equal(COMBAT.SKELETON_SPAWN_RADIUS, 3.0);
  assert.equal(COMBAT.SKELETON_MAGE_HP, 8);
  assert.equal(COMBAT.SKELETON_WARRIOR_HP, 16);
  assert.equal(COMBAT.SKELETON_DURATION, 10.0);
  assert.equal(COMBAT.SKELETON_FIRE_INTERVAL, 3.0);
  assert.equal(COMBAT.SKELETON_AIM_SPREAD_DEG, 15);
  assert.equal(COMBAT.SKELETON_ICE_BOLT_CHANCE, 0.15);
  assert.equal(COMBAT.SKELETON_WARRIOR_ATTRACT_RADIUS, 2.0);

  // Skeleton Mage fires every 3s aimed within ±15° toward nearest enemy (85% Fireball / 15% Ice Bolt)
  const mage = new SkeletonMage('sk-m', 'player', false, 0, 0, 0, 'mage');
  let shotsFired = 0;
  let iceShots = 0;
  const enemyPos = { x: 10, z: 0 };
  const targetAngle = Math.atan2(enemyPos.x, enemyPos.z);
  const maxSpreadRad = (15 * Math.PI) / 180 + 1e-5;

  let rngStep = 0;
  const deterministicRng = () => {
    // Alternates spread & triggers ice_bolt on the 2nd shot
    const vals = [0.5, 0.5, 0.8, 0.05, 0.2, 0.5];
    return vals[rngStep++ % vals.length];
  };

  for (let i = 0; i < 10 * 60 + 5; i++) {
    const shot = mage.step(PHYSICS.FIXED_DT, enemyPos, deterministicRng);
    if (shot) {
      shotsFired++;
      if (shot.kind === 'ice_bolt') iceShots++;
      const angle = Math.atan2(shot.direction.x, shot.direction.z);
      let diff = Math.abs(angle - targetAngle);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      assert.ok(diff <= maxSpreadRad, `Mage shot angle diff ${diff} exceeded ±15°`);
    }
  }
  assert.equal(mage.alive, false, 'Skeleton Mage should expire after 10s');
  assert.equal(shotsFired, 3, `Expected 3 shots in 10s (every 3s), got ${shotsFired}`);
  assert.equal(iceShots, 1, 'One sampled attack falls below the Ice Bolt probability');

  // Skeleton Warrior: 16 HP & 1-cell projectile attraction
  const warrior = new SkeletonMage('sk-w', 'player', false, 0, 0, 0, 'warrior');
  assert.equal(warrior.hp, 16);
  assert.equal(warrior.takeDamage(10), false, '16 HP warrior survives 10 DMG fireball');
  assert.equal(warrior.hp, 6);
  assert.equal(warrior.takeDamage(10), true, '16 HP warrior dies on 2nd fireball');

  const warrior2 = new SkeletonMage('sk-w2', 'player', false, 5, 0, 0, 'warrior');
  assert.equal(warrior2.isWithinAttractRange(5, 1.8, 0), true, 'Projectile within 1 cell (2.0u) must be attracted');
  assert.equal(warrior2.isWithinAttractRange(5, 2.6, 0), false);
  const incoming = new Fireball({
    id: 'fb-test',
    ownerId: 'bot-1',
    kind: 'fireball',
    origin: new THREE.Vector3(3.6, 1, 1.2),
    direction: new THREE.Vector3(1, 0, 0),
    isEnemy: true,
  });
  incoming.attractToward(warrior2.position.x, warrior2.position.z, PHYSICS.FIXED_DT);
  assert.ok(incoming.direction.z < -0.1, 'Warrior attraction must curve projectile toward z=0');

  console.log(`[PASS] 6. Skeletons (${COMBAT.SKELETON_MAGE_HP} HP mage / ${COMBAT.SKELETON_WARRIOR_HP} HP warrior), spread, attraction and lifetime`);
}

// 7. Crypt Swarm (5 cells/s = 10 u/s, 4 cells = 8u, 35° cone, 10 DMG, 0 KB, 11s CD) + 格/s speed labels check
{
  assert.equal(COMBAT.CRYPT_SWARM_COOLDOWN, 11.0);
  assert.ok(Math.abs(COMBAT.CRYPT_SWARM_SPEED - 10.0) < 1e-6);
  assert.equal(COMBAT.CRYPT_SWARM_RANGE, 8.0);
  assert.equal(COMBAT.CRYPT_SWARM_DAMAGE, 10);
  assert.equal(COMBAT.CRYPT_SWARM_KNOCKBACK, 0);

  const sw = new CryptSwarmWave('sw1', 'player', false, 0, 0, new THREE.Vector3(1, 0, 0));
  let hitFar = false;
  let hitBehind = false;
  for (let i = 0; i < 60; i++) {
    sw.step(PHYSICS.FIXED_DT);
    if (sw.hitsTarget('enemy-far', 7.2, 0.8, 0.7)) {
      sw.hitTargetIds.add('enemy-far');
      hitFar = true;
    }
    if (sw.hitsTarget('enemy-behind', -3, 0, 0.7)) {
      hitBehind = true;
    }
  }
  assert.equal(hitFar, true, 'Crypt Swarm must hit enemy inside 4-cell (8u) 35° front cone');
  assert.equal(hitBehind, false, 'Crypt Swarm must NOT hit enemy behind caster');
  assert.equal(sw.alive, false, 'Crypt Swarm expires after 10u travel');

  // Verify ALL skill descriptions use 格/s instead of 火球速/火球同速
  for (const def of Object.values(SKILL_CATALOG)) {
    assert.ok(!def.summary.includes('火球速') && !def.summary.includes('火球同速'), `Skill ${def.id} still references 火球速`);
  }

  // Arcane Collapse (replaces Black Hole): 0.7s pull -> 0.5s charge -> detonation at 1.2s (2.5 cells, 9.6 DMG, 28.5 KB, 10s CD)
  const ac = new ArcaneCollapseField('ac1', 'player', 0, 0);
  assert.equal(COMBAT.ARCANE_COLLAPSE_COOLDOWN, 10.0);
  assert.equal(COMBAT.ARCANE_COLLAPSE_PULL_SEC, 0.7);
  assert.equal(COMBAT.ARCANE_COLLAPSE_DETONATE_DELAY_SEC, 0.5);
  assert.equal(COMBAT.ARCANE_COLLAPSE_BLAST_RADIUS, 5.0);
  assert.equal(COMBAT.ARCANE_COLLAPSE_DAMAGE, 9.6);
  assert.equal(COMBAT.ARCANE_COLLAPSE_KNOCKBACK, 28.5);
  assert.equal(ac.isPulling, true);
  let detonated = false;
  for (let i = 0; i < 40; i++) ac.step(PHYSICS.FIXED_DT); // ~0.67s -> still pulling
  assert.equal(ac.isPulling, true);
  for (let i = 0; i < 6; i++) ac.step(PHYSICS.FIXED_DT); // ~0.77s -> charging blast!
  assert.equal(ac.isPulling, false);
  assert.equal(ac.isChargingBlast, true);
  for (let i = 0; i < 30; i++) {
    if (ac.step(PHYSICS.FIXED_DT)) detonated = true;
  }
  assert.equal(detonated, true, 'Arcane Collapse must detonate at 0.7s + 0.5s = 1.2s');
  assert.equal(Object.keys(SKILL_CATALOG).length, 16);

  // Crypt Swarm knockback does NOT apply post-knockback slow!
  const swarmVictim = createBody(0, 0);
  applyKnockback(swarmVictim, 1, 0, COMBAT.CRYPT_SWARM_KNOCKBACK, false);
  for (let i = 0; i < 60; i++) stepBodyPhysics(swarmVictim, 0, 0, PHYSICS.MOVE_SPEED, PHYSICS.FIXED_DT);
  assert.equal(swarmVictim.isKnockedBack, false);
  assert.equal(swarmVictim.slowTimer, 0, 'Crypt Swarm knockback must NOT trigger post-knockback slow');

  console.log(`[PASS] 7. Arcane Collapse pull, charge and detonation (${COMBAT.ARCANE_COLLAPSE_DAMAGE} damage / ${COMBAT.ARCANE_COLLAPSE_KNOCKBACK} knockback) and Crypt Swarm`);
}

// 8. Crypt Swarm zero knockback + Bot strict 5-skill guard + Map 4 & Map 5
{
  assert.equal(COMBAT.CRYPT_SWARM_KNOCKBACK, 0);

  const bot = new BotController();
  bot.resetWithRandomLoadout(rng);
  assert.equal(bot.skills.length, 5);
  assert.equal(bot.skills[0], 'fireball');
  assert.equal(bot.hasSkill('fireball'), true);
  let ownedCount = 0;
  for (const id of Object.keys(SKILL_CATALOG) as (keyof typeof SKILL_CATALOG)[]) {
    if (bot.hasSkill(id)) ownedCount++;
  }
  assert.equal(ownedCount, 5, 'Bot must strictly own exactly 5 skills (Fireball + 4 chosen)');
  assert.ok(bot.getLoadoutSummary().startsWith('火球 + '), 'Bot summary must explicitly display Fireball + 4');

  // Map 4 Quicksand physics (-35% speed, -35% knockback) & generator
  const qsBody = createBody(0, 0);
  qsBody.inQuicksand = true;
  assert.ok(Math.abs(getEffectiveMoveSpeed(qsBody, PHYSICS.MOVE_SPEED) - PHYSICS.MOVE_SPEED * 0.65) < 1e-6);
  applyKnockback(qsBody, 1, 0, PHYSICS.KNOCKBACK_FORCE);
  assert.ok(Math.abs(qsBody.knockbackVelocity.x - PHYSICS.KNOCKBACK_FORCE * 0.65) < 1e-6);

  for (let i = 0; i < 30; i++) {
    const m4 = generateMap4DesertLayout(undefined, rng);
    assert.equal(m4.quicksands.length, MAP4_DESERT.QUICKSAND_COUNT);
    assert.equal(m4.obelisks.length, MAP4_DESERT.OBELISK_COUNT);
    for (const q of m4.quicksands) {
      assert.ok(Math.hypot(q.x, q.z) + q.radius < PHYSICS.ARENA_RADIUS);
    }
    for (const o of m4.obelisks) {
      assert.ok(Math.hypot(o.x, o.z) + o.radius < PHYSICS.ARENA_RADIUS);
    }
  }

  // Map 5 Portal pair bidirectional teleport & generator
  const pair = new ArcanePortalPair({
    pairIndex: 0,
    colorHex: 0x22d3ee,
    a: { x: -8, z: 0 },
    b: { x: 8, z: 0 },
  });
  const toB = pair.getDestinationForPoint(-8, 0.2, 0);
  assert.ok(toB && toB.toX === 8 && toB.toZ === 0);
  const toA = pair.getDestinationForPoint(8, -0.2, 0);
  assert.ok(toA && toA.toX === -8 && toA.toZ === 0);

  for (let i = 0; i < 30; i++) {
    const m5 = generateMap5ArcaneLayout(undefined, rng);
    assert.equal(m5.portalPairs.length, MAP5_ARCANE.PORTAL_PAIR_COUNT);
    assert.equal(m5.crystals.length, MAP5_ARCANE.CRYSTAL_COUNT);
    for (const p of m5.portalPairs) {
      assert.ok(Math.hypot(p.a.x, p.a.z) < PHYSICS.ARENA_RADIUS);
      assert.ok(Math.hypot(p.b.x, p.b.z) < PHYSICS.ARENA_RADIUS);
    }
  }

  console.log(`[PASS] 8. Crypt Swarm (${COMBAT.CRYPT_SWARM_KNOCKBACK} knockback), Bot skill guard, quicksand & portals`);
}

// 9. Phase 9/v4: Homing, Death Coil, Meteor, Giant Fireball, Shield KB immunity, Black Hole terrain erosion
{
  assert.equal(COMBAT.HOMING_COOLDOWN, 13.5);
  assert.equal(COMBAT.HOMING_DAMAGE, 4);
  assert.equal(COMBAT.HOMING_KNOCKBACK, 11.65);
  assert.equal(COMBAT.HOMING_MAX_SPEED, 24.0);
  assert.equal(COMBAT.HOMING_MAX_DISTANCE, 24.0);
  const hb = new Fireball({
    id: 'hb-1',
    ownerId: 'p',
    kind: 'homing_bolt',
    origin: new THREE.Vector3(0, 1, 0),
    direction: new THREE.Vector3(1, 0, 0),
    isEnemy: false,
  });
  const startSpeed = hb.speed;
  for (let i = 0; i < 120; i++) hb.stepPhysics(PHYSICS.FIXED_DT);
  assert.ok(hb.speed > startSpeed, 'Homing bolt must accelerate over flight time');
  assert.equal(hb.reachedMaxDistance, true, 'Homing bolt must stop after 12 cells (24u)');

  // Death Coil: 12.5 cells/s (25.0), 8 DMG/8 Heal, 0 KB, ignoresTerrain, turns after 8 cells at 9 cells/s for max 6 cells (12u)
  const dc = new Fireball({
    id: 'dc-1',
    ownerId: 'p',
    kind: 'death_coil',
    origin: new THREE.Vector3(0, 1, 0),
    direction: new THREE.Vector3(1, 0, 0),
    isEnemy: false,
  });
  assert.equal(dc.speed, 23.0);
  assert.equal(dc.damage, 6);
  assert.equal(dc.healOnHit, 6);
  assert.equal(dc.knockbackForce, 0);
  assert.equal(dc.ignoresTerrain, true);
  assert.equal(dc.terrainDamage, 0);
  for (let i = 0; i < 44; i++) dc.stepPhysics(PHYSICS.FIXED_DT);
  assert.ok(dc.traveledDistance >= COMBAT.DEATH_COIL_TURN_DISTANCE - 1e-4);
  dc.triggerDeathCoilRedirect(16.6, 20);
  assert.equal(dc.deathCoilRedirected, true);
  assert.equal(dc.speed, 18.0);
  assert.ok(dc.direction.z > 0.99);
  for (let i = 0; i < 42; i++) dc.stepPhysics(PHYSICS.FIXED_DT); // 42/60 * 18 = 12.6u > 12u (6 cells)
  assert.equal(dc.reachedMaxDistance, true, 'Death Coil must stop after 6 cells (12u) post-turn');

  // SoulHealOrb returns to caster at 12.5 cells/s (25 u/s)
  const healOrb = new SoulHealOrb('ho-1', 'p', 8, 10, 0);
  let healArrived = false;
  for (let i = 0; i < 30; i++) {
    if (healOrb.step(0, 0, PHYSICS.WIZARD_RADIUS, PHYSICS.FIXED_DT)) {
      healArrived = true;
      break;
    }
  }
  assert.equal(healArrived, true, 'SoulHealOrb must reach caster at 12.5 cells/s');

  // Ricochet first boundary bounce
  const rc = new Fireball({
    id: 'rc-1',
    ownerId: 'p',
    kind: 'ricochet',
    origin: new THREE.Vector3(PHYSICS.ARENA_RADIUS - 0.2, 1, 0),
    direction: new THREE.Vector3(1, 0, 0),
    isEnemy: false,
  });
  assert.equal(rc.bounceOffArenaBoundary(PHYSICS.ARENA_RADIUS), true);
  assert.equal(rc.damage, 13);
  assert.ok(rc.direction.x < -0.9);
  assert.equal(rc.bounceOffArenaBoundary(PHYSICS.ARENA_RADIUS), false, 'Only first boundary hit bounces');

  // Reflect 80% damage
  const fbRef = new Fireball({
    id: 'ref-1',
    ownerId: 'bot',
    kind: 'fireball',
    origin: new THREE.Vector3(2, 1, 0),
    direction: new THREE.Vector3(-1, 0, 0),
    isEnemy: true,
  });
  fbRef.reflectBack('player', false, 0, 0, 0.7);
  assert.ok(Math.abs(fbRef.damage - COMBAT.FIREBALL_DAMAGE * COMBAT.REFLECT_DAMAGE_MULTIPLIER) < 1e-6);

  // Base knockback displacement (~6.0u) & Smash-style low-HP knockback amplification (+80% max)
  const kbFull = createBody(0, 0);
  kbFull.hp = 100;
  kbFull.maxHp = 100;
  applyKnockback(kbFull, 1, 0, PHYSICS.KNOCKBACK_FORCE);
  for (let i = 0; i < 120; i++) stepBodyPhysics(kbFull, 0, 0, PHYSICS.MOVE_SPEED, PHYSICS.FIXED_DT);
  assert.ok(kbFull.position.x > 5.7 && kbFull.position.x < 6.3, `Expected ~6.0u base KB, got ${kbFull.position.x.toFixed(2)}u`);

  const kbHalf = createBody(0, 0);
  kbHalf.hp = 50;
  kbHalf.maxHp = 100;
  applyKnockback(kbHalf, 1, 0, PHYSICS.KNOCKBACK_FORCE);
  assert.ok(
    Math.abs(kbHalf.knockbackVelocity.x - PHYSICS.KNOCKBACK_FORCE * 1.27) < 1e-6,
    '50% HP must receive 1.27x knockback force',
  );
  const kbLow = createBody(0, 0);
  kbLow.hp = 0;
  kbLow.maxHp = 100;
  applyKnockback(kbLow, 1, 0, PHYSICS.KNOCKBACK_FORCE);
  assert.ok(
    Math.abs(kbLow.knockbackVelocity.x - PHYSICS.KNOCKBACK_FORCE * 1.54) < 1e-6,
    '0% HP must receive 1.54x knockback force',
  );

  // Blink invulnerability, post-blink haste (+20% for 1.0s), & active Swap Shield!
  const blinkBody = createBody(0, 0);
  blinkBody.invulnTimer = COMBAT.BLINK_INVULN_SEC;
  blinkBody.blinkHasteTimer = COMBAT.BLINK_HASTE_SEC;
  applyKnockback(blinkBody, 1, 0, 22);
  assert.equal(blinkBody.isKnockedBack, false);
  assert.ok(
    Math.abs(getEffectiveMoveSpeed(blinkBody, PHYSICS.MOVE_SPEED) - PHYSICS.MOVE_SPEED * 1.2) < 1e-6,
    'Blink haste must boost move speed by +20%',
  );

  const shieldBody = createBody(0, 0);
  shieldBody.shieldHp = 10;
  shieldBody.shieldTimer = 4.0;
  applyKnockback(shieldBody, 1, 0, 22);
  assert.equal(shieldBody.isKnockedBack, false, 'Active shield must grant knockback immunity');

  // Meteor Strike: 1.0s delay -> impact, R=2.6 cells (5.2u), 15 DMG, 30 KB, 12s CD
  assert.equal(COMBAT.METEOR_COOLDOWN, 12.0);
  assert.equal(COMBAT.METEOR_DELAY_SEC, 1.0);
  assert.equal(COMBAT.METEOR_RADIUS, 5.2);
  const m = new MeteorStrike('m1', 'p', 2, 3);
  let impacted = false;
  for (let i = 0; i < 65; i++) {
    if (m.step(PHYSICS.FIXED_DT)) impacted = true;
  }
  assert.equal(impacted, true, 'Meteor must impact after 1.0s delay');

  assert.equal(COMBAT.BARRAGE_COOLDOWN, 11.0);
  assert.equal(COMBAT.BARRAGE_SPREAD_DEG, 27.5);
  assert.equal(COMBAT.GIANT_FIREBALL_COOLDOWN, 12.0);
  assert.equal(COMBAT.GIANT_FIREBALL_SPEED, 17.0);
  assert.equal(COMBAT.GIANT_FIREBALL_DAMAGE, 12.8);
  assert.equal(COMBAT.GIANT_FIREBALL_KNOCKBACK, 42);
  assert.equal(COMBAT.GIANT_FIREBALL_ABSORB_DAMAGE_DECAY, 1.0);
  assert.equal(COMBAT.GIANT_FIREBALL_ABSORB_KB_DECAY, 4.3);
  assert.equal(COMBAT.METEOR_DAMAGE, 15);
  assert.equal(COMBAT.METEOR_KNOCKBACK, 55.5);
  assert.equal(COMBAT.RICOCHET_COOLDOWN, 6.5);
  assert.equal(COMBAT.SWAP_COOLDOWN, 9.0);
  assert.equal(COMBAT.SWAP_SPEED, 16.0);
  assert.equal(COMBAT.SWAP_HIT_DAMAGE, 0);
  assert.equal(COMBAT.SWAP_MISS_SHIELD_HP, 0);
  assert.equal(COMBAT.SWAP_MISS_SHIELD_DURATION, 3.0);
  assert.equal(getSwapHitDamage(1), 0);
  assert.equal(getSwapHitDamage(2), 3);
  assert.equal(getSwapHitDamage(3), 6);
  assert.equal(getSwapMissShieldHp(1), 0);
  assert.equal(getSwapMissShieldHp(2), 3);
  assert.equal(getSwapMissShieldHp(3), 6);

  // Shield Unstoppable (霸体): immune to knockback, gravity pull, and movement slows
  const shielded = createBody(0, 0);
  shielded.shieldHp = 3;
  shielded.shieldTimer = 3.0;
  shielded.inBlackHole = true;
  shielded.inBlizzard = true;
  shielded.blizzardSlow = 0.5;
  shielded.chillStacks = 3;
  shielded.chillTimer = 3.0;
  assert.equal(hasShieldUnstoppable(shielded), true);
  assert.equal(getEffectiveMoveSpeed(shielded, PHYSICS.MOVE_SPEED), PHYSICS.MOVE_SPEED);
  assert.equal(applyGravityPull(shielded, 3, 0, 7, 3.6, PHYSICS.FIXED_DT), false);
  applyKnockback(shielded, 1, 0, PHYSICS.KNOCKBACK_FORCE);
  assert.equal(shielded.isKnockedBack, false);

  // Position Swap Recast (二次施法): recasting mid-flight teleports immediately & grants Lv.2 3 HP 霸体 shield
  const swapEcon = createInitialEconomyState();
  swapEcon.gold = 30;
  assert.equal(buySkill(swapEcon, 'swap').ok, true);
  assert.equal(upgradeSkill(swapEcon, 'swap').ok, true);
  const recastSim = new MatchSimulation({
    rng,
    participants: [
      {
        id: 'p',
        displayLabel: 'P',
        isPlayer: true,
        isEnemy: false,
        spawnX: 0,
        spawnZ: 0,
        slots: [...swapEcon.slots],
        economy: swapEcon,
      },
      {
        id: 'b',
        displayLabel: 'B',
        isPlayer: false,
        isEnemy: true,
        spawnX: 0,
        spawnZ: -15,
        slots: ['fireball'],
        economy: null,
        botDifficulty: 'low',
        randomBotLoadout: false,
      },
    ],
    environment: {
      getObstacles: () => [],
      isPointOnIce: () => false,
      getQuicksandAt: () => null,
      getPortalPairs: () => [],
    },
    emitEvents: false,
  });
  recastSim.step(
    PHYSICS.FIXED_DT,
    new Map([['p', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 1, targetX: 10, targetZ: 0 }] }]]),
  );
  assert.equal(recastSim.hasActiveSwapOrb('p'), true);
  for (let t = 0; t < 12; t++) recastSim.step(PHYSICS.FIXED_DT);
  recastSim.step(
    PHYSICS.FIXED_DT,
    new Map([['p', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 1, targetX: 10, targetZ: 0 }] }]]),
  );
  const pSim = recastSim.wizardById.get('p')!;
  assert.equal(recastSim.hasActiveSwapOrb('p'), false, 'Swap orb must resolve on recast');
  assert.ok(pSim.position.x > 2.5 && pSim.position.x < 7.5, 'Recast must teleport immediately mid-flight');
  assert.equal(pSim.shieldHp, 3, 'Lv.2 Swap recast must grant 3 HP shield');
  assert.ok(pSim.shieldTimer > 2.9, 'Lv.2 Swap recast must grant 3s 霸体 shield duration');
  assert.equal(COMBAT.ARCANE_COLLAPSE_COOLDOWN, 10.0);
  assert.equal(COMBAT.ARCANE_COLLAPSE_BLAST_RADIUS, 5.0);
  assert.equal(COMBAT.BLINK_COOLDOWN, 10.5);
  assert.equal(COMBAT.BLINK_INVULN_SEC, 0.35);
  assert.equal(COMBAT.BLINK_HASTE_SEC, 1.0);
  assert.equal(COMBAT.BLINK_HASTE_BONUS, 0.2);
  assert.equal(COMBAT.REFLECT_COOLDOWN, 13.5);
  assert.equal(COMBAT.REFLECT_DURATION, 0.5);
  assert.equal(COMBAT.DEATH_COIL_DAMAGE, 6);
  assert.equal(COMBAT.DEATH_COIL_HEAL, 6);

  console.log(`[PASS] 9. Projectile balance, Blink Haste, Swap recast and SoulHealOrb`);
}

// 10. 6-Round Economy, Shop Rules, Item Physics, & Bot Shop AI
{
  const econ = createInitialEconomyState();
  assert.equal(econ.gold, 15);
  assert.deepEqual(getOwnedSkills(econ), ['fireball']);

  // Buy Meteor (9G) -> 6G left; duplicate Fire school rejected
  assert.equal(buySkill(econ, 'meteor').ok, true);
  assert.equal(econ.gold, 6);
  econ.gold = 50;
  assert.equal(buySkill(econ, 'giant_fireball').ok, false, 'Must enforce max-1-per-school in shop');

  // Upgrade Meteor Lv.1 -> Lv.2 (8G) -> Lv.3 (13G), then sell for 50% of 30G = 15G
  assert.equal(upgradeSkill(econ, 'meteor').ok, true);
  assert.equal(getSkillLevel(econ, 'meteor'), 2);
  assert.equal(upgradeSkill(econ, 'meteor').ok, true);
  assert.equal(getSkillLevel(econ, 'meteor'), 3);
  assert.equal(upgradeSkill(econ, 'meteor').ok, false, 'Cannot upgrade past Lv.3');
  assert.equal(econ.gold, 29);
  const sold = sellSkill(econ, 'meteor');
  assert.equal(sold.ok, true);
  assert.equal(sold.refund, 15);
  assert.equal(econ.gold, 44);

  // Passive items (locked in R1-R2, unlocked R3+, max 3) & Physics integration
  assert.equal(buyPassiveItem(econ, 'swift_boots', 1).ok, false, 'Items must be locked in R1');
  assert.equal(buyPassiveItem(econ, 'swift_boots', 2).ok, false, 'Items must be locked in R2');
  assert.equal(buyPassiveItem(econ, 'swift_boots', 3).ok, true);
  assert.equal(buyPassiveItem(econ, 'stone_greaves', 3).ok, true);
  assert.equal(buyPassiveItem(econ, 'arcane_watch', 3).ok, true);
  assert.equal(buyPassiveItem(econ, 'vital_core', 3).ok, false, 'Max 3 passive items enforced');
  const mods = computeDerivedModifiers(econ);
  assert.ok(Math.abs(mods.moveSpeedMult - 1.085) < 1e-6);
  assert.ok(Math.abs(mods.incomingKbMult - 0.75) < 1e-6);
  assert.ok(Math.abs(mods.cooldownMult - 0.9235) < 1e-6);
  assert.ok(
    Math.abs(
      getScaledSkillCooldown('fireball', 3, mods.cooldownMult) -
        Math.round(COMBAT.FIREBALL_COOLDOWN * 0.75 * 0.9235 * 100) / 100,
    ) < 1e-6,
  );
  assert.equal(ECONOMY.VITAL_CORE_HP_BONUS, 8);
  assert.equal(ECONOMY.MIRROR_EMBLEM_SHIELD_HP, 6);

  const itemBody = createBody(0, 0);
  itemBody.moveSpeedMult = mods.moveSpeedMult;
  itemBody.incomingKbMult = mods.incomingKbMult;
  itemBody.postKbSlowDurationMult = mods.postKbSlowDurationMult;
  assert.ok(Math.abs(getEffectiveMoveSpeed(itemBody, PHYSICS.MOVE_SPEED) - 8 * 1.085) < 1e-6);
  applyKnockback(itemBody, 1, 0, PHYSICS.KNOCKBACK_FORCE);
  assert.ok(Math.abs(itemBody.knockbackVelocity.x - PHYSICS.KNOCKBACK_FORCE * 0.75) < 1e-6);

  // Sell item + buy/refund/retain/sell active scroll consumables (locked in R1-R3, unlocked R4+)
  assert.equal(sellPassiveItem(econ, 'swift_boots').refund, 4);
  assert.equal(buyConsumable(econ, 'flash_scroll', 1).ok, false, 'Scrolls must be locked in R1');
  assert.equal(buyConsumable(econ, 'flash_scroll', 2).ok, false, 'Scrolls must be locked in R2');
  assert.equal(buyConsumable(econ, 'flash_scroll', 3).ok, false, 'Scrolls must be locked in R3');
  assert.equal(buyConsumable(econ, 'flash_scroll', 4).ok, true);
  assert.equal(buyConsumable(econ, 'frenzy_scroll', 4).ok, false, 'Max 1 scroll held at a time');
  assert.equal(refundConsumable(econ), 7);
  // Ensure >=20G before settlement to test max savings bonus (+2G) alongside carried-over scroll
  econ.gold += 11;
  assert.equal(buyConsumable(econ, 'mirror_scroll', 4).ok, true);

  // Round settlement: unused scroll persists across rounds!
  const bd = settleRoundEconomy(econ, 1, {
    wonRound: true,
    damageDealt: 130,
    kills: 1,
    lavaExecutions: 1,
    consumableUsed: false,
  });
  // R2 stipend (12) + dmg cap (6) + kill (3) + lavaExec (2) + win (3) + savings cap (2) = 28
  assert.equal(bd.total, 28);
  assert.equal(bd.lavaExecGold, 2);
  assert.equal(econ.consumable, 'mirror_scroll', 'Unused scroll must persist into the next round');
  assert.equal(sellConsumable(econ), 5, 'Carried-over 11G Mirror Scroll sells for 50% floored (5G)');
  assert.equal(econ.consumable, null);

  assert.equal(buyConsumable(econ, 'frenzy_scroll', 4).ok, true);
  settleRoundEconomy(econ, 4, {
    wonRound: false,
    damageDealt: 0,
    kills: 0,
    lavaExecutions: 0,
    consumableUsed: true,
  });
  assert.equal(econ.consumable, null, 'Used scroll must be cleared on round settlement');

  const botEcon = createInitialEconomyState();
  assert.equal(SKILL_UNLOCK_COSTS.swap, 8);
  assert.equal(SKILL_UNLOCK_COSTS.blink, 9);
  assert.equal(ECONOMY.SIPHON_AMULET_CD, 4.0);
  assert.equal(PASSIVE_ITEM_CATALOG.swift_boots.cost, 9);
  assert.equal(PASSIVE_ITEM_CATALOG.vital_core.cost, 12);
  assert.equal(PASSIVE_ITEM_CATALOG.mirror_emblem.cost, 14);
  for (let r = 1; r <= ECONOMY.TOTAL_ROUNDS; r++) {
    runBotShopAI(botEcon, 'high', r, rng);
    assert.ok(botEcon.gold >= 0, 'Bot gold must never go negative');
    assert.ok(botEcon.items.length <= ECONOMY.MAX_PASSIVE_ITEMS);
    if (r < ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND) {
      assert.equal(botEcon.items.length, 0, 'Bots must not buy passive items before Round 3');
    }
    assert.equal(botEcon.consumable, null, 'Live Bots must not purchase round consumables');
    if (r < ECONOMY.TOTAL_ROUNDS) {
      settleRoundEconomy(botEcon, r, {
        wonRound: r % 2 === 1,
        damageDealt: 85,
        kills: r % 2 === 1 ? 1 : 0,
        lavaExecutions: 0,
        consumableUsed: false,
      });
    }
  }
  assert.ok(getOwnedSkills(botEcon).length >= 3, 'Bot must build out skills across 6 rounds');
  console.log(
    `[PASS] 10. 6-Round Economy verified (Bot R6 build: ${getOwnedSkills(botEcon).length} skills, ${botEcon.items.length} items, ${botEcon.gold}G left)!`,
  );
}

// 11. Active Scroll Consumables & Siphon Amulet 4s Internal Cooldown (MatchSimulation)
{
  const mkEmptyEnv = () => ({
    getObstacles: () => [],
    isPointOnIce: () => false,
    getQuicksandAt: () => null,
    getPortalPairs: () => [],
  });

  // 11a. Frenzy Scroll: Fireball CD drops to 0.3s for 3s
  const eFrenzy = createInitialEconomyState();
  eFrenzy.gold = 50;
  buyConsumable(eFrenzy, 'frenzy_scroll', 4);
  const simFrenzy = new MatchSimulation({
    rng,
    participants: [
      { id: 'p1', displayLabel: 'P1', isPlayer: true, isEnemy: false, spawnX: -6, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: eFrenzy },
      { id: 'p2', displayLabel: 'P2', isPlayer: true, isEnemy: true, spawnX: 6, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: null },
    ],
    environment: mkEmptyEnv(),
    stopWhenPlayerDies: false,
  });
  simFrenzy.step(PHYSICS.FIXED_DT, new Map([['p1', { moveX: 0, moveZ: 0, useConsumable: true, casts: [{ slotIndex: 0, targetX: 6, targetZ: 0 }] }]]));
  assert.ok(Math.abs(simFrenzy.wizards[0].slotCooldowns[0] - 0.3) < 1e-6, 'Frenzy Scroll must set Fireball CD to 0.3s');
  assert.equal(simFrenzy.wizards[0].consumableUsed, 'frenzy_scroll');

  // 11b. Flamewalk Scroll: 1.6s, lava damage -> healing (capped at 16 HP) + move speed +35%
  const eFlame = createInitialEconomyState();
  eFlame.gold = 50;
  buyConsumable(eFlame, 'flamewalk_scroll', 4);
  const simFlame = new MatchSimulation({
    rng,
    participants: [
      { id: 'p1', displayLabel: 'P1', isPlayer: true, isEnemy: false, spawnX: 14, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: eFlame },
      { id: 'p2', displayLabel: 'P2', isPlayer: true, isEnemy: true, spawnX: -4, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: null },
    ],
    environment: mkEmptyEnv(),
    stopWhenPlayerDies: false,
  });
  simFlame.shrinkSim.currentRadius = 10;
  simFlame.shrinkSim.targetRadius = 10;
  simFlame.shrinkSim.stage = 4; // 32 DPS -> 51.2 raw lava dmg over 1.6s, must cap heal at +16 HP!
  simFlame.wizards[0].hp = 40;
  simFlame.step(PHYSICS.FIXED_DT, new Map([['p1', { moveX: 0, moveZ: 0, useConsumable: true }]]));
  assert.ok(simFlame.wizards[0].hp > 40, 'Flamewalk Scroll must convert lava damage into healing');
  assert.ok(
    Math.abs(getEffectiveMoveSpeed(simFlame.wizards[0], PHYSICS.MOVE_SPEED) - PHYSICS.MOVE_SPEED * 1.35) < 1e-6,
    'Flamewalk Scroll must boost move speed by +35%',
  );
  for (let i = 0; i < 92; i++) {
    simFlame.step(PHYSICS.FIXED_DT, new Map());
  }
  assert.ok(
    Math.abs(simFlame.wizards[0].hp - 56) < 0.05,
    `Flamewalk Scroll healing must cap at 16 HP (got ${simFlame.wizards[0].hp})`,
  );

  // 11c. Flash Scroll: Blocks next incoming projectile + 0.3s invuln
  const eFlash = createInitialEconomyState();
  eFlash.gold = 50;
  buyConsumable(eFlash, 'flash_scroll', 4);
  const simFlash = new MatchSimulation({
    rng,
    participants: [
      { id: 'p1', displayLabel: 'P1', isPlayer: true, isEnemy: false, spawnX: -3, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: eFlash },
      { id: 'p2', displayLabel: 'P2', isPlayer: true, isEnemy: true, spawnX: 2, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: null },
    ],
    environment: mkEmptyEnv(),
    stopWhenPlayerDies: false,
  });
  simFlash.step(
    PHYSICS.FIXED_DT,
    new Map([
      ['p1', { moveX: 0, moveZ: 0, useConsumable: true }],
      ['p2', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 0, targetX: -3, targetZ: 0 }] }],
    ]),
  );
  let blocked = false;
  for (let i = 0; i < 60; i++) {
    const evs = simFlash.step(PHYSICS.FIXED_DT, new Map());
    if (evs.some((e) => e.type === 'flash_block')) {
      blocked = true;
      break;
    }
  }
  assert.equal(blocked, true, 'Flash Scroll must block incoming enemy fireball');
  assert.equal(simFlash.wizards[0].hp, simFlash.wizards[0].maxHp, 'Flash Scroll blocked hit must deal 0 damage');
  assert.ok(simFlash.wizards[0].invulnTimer > 0.25, 'Flash Scroll block must grant 0.3s invuln');

  // 11d. Mirror Scroll: Shared 2-charge pool (2 casts OR 1 hit + 1 cast OR 2 hits)
  const eMirror = createInitialEconomyState();
  eMirror.gold = 50;
  buyConsumable(eMirror, 'mirror_scroll', 4);
  const simMirror = new MatchSimulation({
    rng,
    participants: [
      { id: 'p1', displayLabel: 'P1', isPlayer: true, isEnemy: false, spawnX: -5, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: eMirror },
      { id: 'p2', displayLabel: 'P2', isPlayer: true, isEnemy: true, spawnX: 5, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: null },
    ],
    environment: mkEmptyEnv(),
    stopWhenPlayerDies: false,
  });
  simMirror.step(PHYSICS.FIXED_DT, new Map([['p1', { moveX: 0, moveZ: 0, useConsumable: true }]]));
  assert.equal(simMirror.mirrorClones.length, 1, 'Mirror Scroll must summon 1 clone');
  assert.equal(simMirror.mirrorClones[0].remainingCharges, 2);
  simMirror.step(PHYSICS.FIXED_DT, new Map([['p1', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 0, targetX: 5, targetZ: 0 }] }]]));
  assert.equal(simMirror.projectiles.length, 2, 'Mirror clone must mimic the 1st skill cast');
  assert.equal(simMirror.mirrorClones.length, 1, 'Mirror clone must stay alive after 1st cast (1 charge left)');
  assert.equal(simMirror.mirrorClones[0].remainingCharges, 1);
  // Check High-Bot aiming: mimicked fireball direction points toward enemy p2 (+X direction)
  const mirrorFb = simMirror.projectiles[1];
  assert.ok(mirrorFb.direction.x > 0.85, 'Mirror clone must aim toward the enemy using High-Bot precision');
  simMirror.wizards[0].slotCooldowns[0] = 0;
  simMirror.step(PHYSICS.FIXED_DT, new Map([['p1', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 0, targetX: 5, targetZ: 0 }] }]]));
  assert.equal(simMirror.projectiles.length, 4, 'Mirror clone must mimic the 2nd skill cast');
  assert.equal(simMirror.mirrorClones.length, 0, 'Mirror clone must vanish after 2 charges');

  // 11d-2. Mirror Clone shared charges: 1 enemy hit leaves 1 charge, then 1 cast shatters it!
  const eMirrorHit = createInitialEconomyState();
  eMirrorHit.gold = 50;
  buyConsumable(eMirrorHit, 'mirror_scroll', 4);
  const simMirrorHit = new MatchSimulation({
    rng,
    participants: [
      { id: 'p1', displayLabel: 'P1', isPlayer: true, isEnemy: false, spawnX: -4, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: eMirrorHit },
      { id: 'p2', displayLabel: 'P2', isPlayer: true, isEnemy: true, spawnX: 4, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: null },
    ],
    environment: mkEmptyEnv(),
    stopWhenPlayerDies: false,
  });
  simMirrorHit.step(PHYSICS.FIXED_DT, new Map([['p1', { moveX: 0, moveZ: 0, useConsumable: true }]]));
  assert.equal(simMirrorHit.mirrorClones.length, 1);
  const mc = simMirrorHit.mirrorClones[0];
  simMirrorHit.step(PHYSICS.FIXED_DT, new Map([['p2', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 0, targetX: mc.x, targetZ: mc.z }] }]]));
  for (let i = 0; i < 60; i++) {
    simMirrorHit.step(PHYSICS.FIXED_DT, new Map());
    if (mc.remainingCharges === 1) break;
  }
  assert.equal(mc.remainingCharges, 1, '1 enemy hit must leave Mirror Clone with 1 remaining charge');
  assert.equal(simMirrorHit.mirrorClones.length, 1, 'Mirror Clone must survive 1st hit');
  // Now 1 player cast consumes the 2nd charge and vanishes the clone
  simMirrorHit.step(PHYSICS.FIXED_DT, new Map([['p1', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 0, targetX: 4, targetZ: 0 }] }]]));
  assert.equal(simMirrorHit.mirrorClones.length, 0, '1 hit + 1 cast must deplete Mirror Clone and vanish it');

  // 11e. Siphon Amulet 4s unified internal cooldown
  const eSiphon = createInitialEconomyState();
  eSiphon.gold = 50;
  buyPassiveItem(eSiphon, 'siphon_amulet', 3);
  const simSiphon = new MatchSimulation({
    rng,
    participants: [
      { id: 'p1', displayLabel: 'P1', isPlayer: true, isEnemy: false, spawnX: -2, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: eSiphon },
      { id: 'p2', displayLabel: 'P2', isPlayer: true, isEnemy: true, spawnX: 2, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: null },
    ],
    environment: mkEmptyEnv(),
    stopWhenPlayerDies: false,
  });
  simSiphon.wizards[0].hp = 50;
  simSiphon.step(PHYSICS.FIXED_DT, new Map([['p1', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 0, targetX: 2, targetZ: 0 }] }]]));
  for (let i = 0; i < 40; i++) simSiphon.step(PHYSICS.FIXED_DT, new Map());
  assert.ok(Math.abs(simSiphon.wizards[0].hp - 51.5) < 1e-4, 'First hit must trigger Siphon Amulet +1.5 HP');
  assert.ok(simSiphon.wizards[0].siphonCooldown > 3.0, 'Siphon Amulet must enter 4s internal cooldown');
  // Second hit within 4s must NOT heal
  simSiphon.wizards[0].slotCooldowns[0] = 0;
  simSiphon.step(PHYSICS.FIXED_DT, new Map([['p1', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 0, targetX: 2, targetZ: 0 }] }]]));
  for (let i = 0; i < 40; i++) simSiphon.step(PHYSICS.FIXED_DT, new Map());
  assert.ok(Math.abs(simSiphon.wizards[0].hp - 51.5) < 1e-4, 'Second hit during 4s CD must NOT trigger Siphon heal');

  // 11f. Pre-shrink 3-second warning event & radius prediction
  const simWarn = new MatchSimulation({
    rng,
    participants: [
      { id: 'p1', displayLabel: 'P1', isPlayer: true, isEnemy: false, spawnX: -4, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: null },
      { id: 'p2', displayLabel: 'P2', isPlayer: true, isEnemy: true, spawnX: 4, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: null },
    ],
    environment: mkEmptyEnv(),
    stopWhenPlayerDies: false,
  });
  simWarn.shrinkSim.timeUntilNextShrink = 3.01;
  assert.equal(simWarn.shrinkSim.getWarningRemaining(), 0);
  const warnEvents = simWarn.step(PHYSICS.FIXED_DT, new Map());
  assert.ok(simWarn.shrinkSim.getWarningRemaining() > 2.9 && simWarn.shrinkSim.getWarningRemaining() <= 3.0);
  assert.ok(
    warnEvents.some((e) => e.type === 'shrink_warning' && e.nextStage === 1 && Math.abs(e.nextRadius - 14.0) < 1e-6),
    'MatchSimulation must emit shrink_warning exactly 3s before shrink',
  );

  // 11g. Multiplayer-ready settlement (wait for final kill) + immediate shrink freeze & lava immunity on round end
  const simEnd = new MatchSimulation({
    rng,
    participants: [
      { id: 'p1', displayLabel: 'P1', isPlayer: true, isEnemy: false, spawnX: 16, spawnZ: 0, slots: ['fireball', null, null, null, null], economy: null },
      { id: 'b1', displayLabel: 'B1', isPlayer: false, isEnemy: true, spawnX: 16, spawnZ: 1, slots: ['fireball', null, null, null, null], economy: null },
      { id: 'b2', displayLabel: 'B2', isPlayer: false, isEnemy: true, spawnX: 16, spawnZ: -1, slots: ['fireball', null, null, null, null], economy: null },
    ],
    environment: mkEmptyEnv(),
    stopWhenPlayerDies: false,
  });
  simEnd.shrinkSim.currentRadius = 10;
  simEnd.shrinkSim.targetRadius = 10;
  simEnd.shrinkSim.stage = 4; // 32 DPS => >0.53 dmg/tick
  simEnd.shrinkSim.timeUntilNextShrink = 0.2;
  // Kill player first while 2 bots remain alive: round must NOT settle yet!
  simEnd.wizards[0].hp = 0.4;
  simEnd.step(PHYSICS.FIXED_DT, new Map());
  assert.equal(simEnd.wizards[0].alive, false, 'Player should die to lava');
  assert.equal(simEnd.roundSettled, false, 'With stopWhenPlayerDies=false, round must wait for final kill');
  // Now kill b1 so only b2 survives: round settles immediately!
  simEnd.wizards[1].hp = 0.4;
  const endEvents = simEnd.step(PHYSICS.FIXED_DT, new Map());
  assert.equal(simEnd.roundSettled, true, 'Round must settle once final kill leaves <= 1 survivor');
  assert.ok(endEvents.some((e) => e.type === 'round_ended'), 'Must emit round_ended after final kill');
  const frozenRadius = simEnd.shrinkSim.currentRadius;
  const frozenTimer = simEnd.shrinkSim.timeUntilNextShrink;
  const winnerHpBefore = simEnd.wizards[2].hp;
  // Step 120 ticks (2 seconds) AND attempt manual shrink: shrink must remain completely frozen & champion immune to lava!
  simEnd.triggerManualShrink();
  for (let i = 0; i < 120; i++) simEnd.step(PHYSICS.FIXED_DT, new Map());
  assert.equal(simEnd.shrinkSim.currentRadius, frozenRadius, 'Shrink radius must freeze immediately after round_ended');
  assert.equal(simEnd.shrinkSim.timeUntilNextShrink, frozenTimer, 'Shrink timer must freeze immediately after round_ended');
  assert.equal(simEnd.wizards[2].hp, winnerHpBefore, 'Surviving champion must not take lava damage during victory showcase');
  assert.equal(simEnd.wizards[2].inDangerZone, false, 'Champion inDangerZone must clear immediately on round_ended');

  console.log('[PASS] 11. Active Scrolls (R4 unlock), Siphon 4s CD, 3s Shrink Warning, & Victory Freeze verified!');
}

console.log('All 11 combat and economy groups passed.');
