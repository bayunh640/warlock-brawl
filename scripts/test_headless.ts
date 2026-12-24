import assert from 'node:assert/strict';
import { createRng } from '../src/core/GameRandom.ts';
import { PHYSICS, COMBAT } from '../src/config/constants.ts';
import { compareTiedPlayers, createInitialEconomyState, settleRoundEconomy } from '../src/config/economy.ts';
import { MatchSimulation, type SimEnvironment } from '../src/core/MatchSimulation.ts';
import { BotController, type BotProjectileView } from '../src/ai/BotController.ts';

const dt = PHYSICS.FIXED_DT;
const arena: SimEnvironment = {
  getObstacles: () => [],
  isPointOnIce: () => false,
  getQuicksandAt: () => null,
  getPortalPairs: () => [],
};
function duel(environment = arena): MatchSimulation {
  return new MatchSimulation({
    environment,
    stopWhenPlayerDies: false,
    participants: [0, 6].map((x, i) => ({
      id: String(i), displayLabel: String(i), isPlayer: true, isEnemy: i === 1,
      spawnX: x, spawnZ: 0, slots: ['fireball'], economy: null,
    })),
  });
}

const shoot = new Map([['1', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 0, targetX: 0, targetZ: 0 }] }]]);

// A dying caster's projectile used to kill the 1 HP champion after round_ended.
{
  const sim = duel();
  const [survivor, caster] = sim.wizards;
  survivor.hp = 1;
  sim.step(dt, shoot);
  assert.equal(sim.projectiles.length, 1);
  caster.position.x = 21;
  caster.hp = 0.01;
  const events = sim.step(dt);
  assert.deepEqual(events.find(e => e.type === 'round_ended')?.rankingIds, ['0', '1']);
  for (let i = 0; i < 120; i++) assert.deepEqual(sim.step(dt), []);
  assert.equal(survivor.hp, 1);
  assert.equal(sim.getRanking()[0].id, '0');
  assert.equal(sim.elapsed, 2 * dt);
}

// Two victims in the very same pillar impact must leave exactly one champion.
{
  const sim = duel({ ...arena, stepHazards: () => [{
    pillarId: 'test', startX: -1, startZ: 0, dirX: 1, dirZ: 0, length: 10, halfWidth: 1, damage: 20,
  }] });
  for (const w of sim.wizards) w.hp = 1;
  const events = sim.step(dt);
  assert.equal(events.filter(e => e.type === 'round_ended').length, 1);
  assert.equal(sim.wizards.filter(w => w.alive).length, 1);
}

{
  const sim = duel();
  const [victim] = sim.wizards;
  victim.shieldHp = 40;
  victim.shieldTimer = 5;
  sim.step(dt, shoot);
  for (let i = 0; i < 35; i++) sim.step(dt);
  assert.equal(victim.shieldHp, 40 - COMBAT.FIREBALL_DAMAGE);
  assert.equal(victim.lastKnockedById, null);
  victim.shieldHp = 0;
  victim.hp = 0.01;
  victim.position.x = 21;
  const death = sim.step(dt).find(e => e.type === 'wizard_killed');
  assert.equal(death?.lavaExecution, false);
}
console.log('[PASS] Settlement freezes pending hits, simultaneous hazards and shield credit');

// Switching off CombatEvents must never change the sequence of AI decisions.
{
  const battle = (emitEvents: boolean) => {
    const rng = createRng(123);
    const sim = new MatchSimulation({
      emitEvents, environment: arena, stopWhenPlayerDies: false,
      rng,
      participants: [-5, 5].map((spawnX, i) => ({
        id: String(i), displayLabel: String(i), isPlayer: false, isEnemy: true,
        spawnX, spawnZ: 0, slots: ['fireball', 'swap'], economy: null, botDifficulty: 'high',
      })),
    });
    for (let i = 0; i < 600; i++) sim.step(dt);
    return { next: rng(), result: sim.wizards.map(w => [w.hp, w.position.x, w.position.z, w.damageDealt]) };
  };
  assert.deepEqual(battle(true), battle(false));
  const a = createInitialEconomyState();
  const b = createInitialEconomyState();
  const result = { wonRound: true, kills: 0, lavaExecutions: 0 };
  settleRoundEconomy(a, 1, { ...result, damageDealt: 12 });
  settleRoundEconomy(b, 1, { ...result, damageDealt: 34 });
  assert.ok(compareTiedPlayers(a, b) > 0);
  a.wins++;
  assert.ok(compareTiedPlayers(a, b) < 0);
}
console.log('[PASS] Seeded event parity and tournament tie-breaks');

{
  const bot = new BotController('high');
  const [self, enemy] = duel().wizards;
  const orb: BotProjectileView = {
    ownerId: self.id, kind: 'swap_orb', alive: true, friendlyOwnerId: null,
    radius: COMBAT.SWAP_RADIUS, speed: COMBAT.SWAP_SPEED,
    position: { x: 17, z: 0 }, direction: { x: 1, z: 0 },
  };
  enemy.position.x = 19;
  assert.equal(bot.shouldRecastSwap(self, orb, 18, [enemy]), true, 'Never chase an enemy into lava');
  enemy.position.x = 17.2;
  assert.equal(bot.shouldRecastSwap(self, orb, 18, [enemy]), false, 'Allow a safe swap to connect');

  self.position.x = 19;
  enemy.position.set(20, 0, 0);
  const safe = { ...duel().wizards[1], id: '2' };
  safe.position.set(12, 0, 2);
  bot.setCustomLoadout(['swap'], null, () => 0.5);
  const rescue = bot.update(self, [enemy, safe], 18, [], [], [], [], [], 0.5, () => 0.5);
  assert.equal(rescue.cast?.skillId, 'swap');
  assert.ok(Math.abs(rescue.cast!.targetZ - 2) < 1e-6, 'Rescue should target the safe opponent');

  bot.setCustomLoadout(['blink'], null, () => 0.5);
  self.position.x = 3;
  const ownMeteor = { alive: true, ownerId: self.id, x: 3, z: 0, radius: 4 };
  const react = bot.update(self, [enemy], 18, [], [], [], [], [ownMeteor], 0.18, () => 0.5);
  assert.equal(react.cast, null, 'Never waste a defensive blink on own Meteor');
  const evade = bot.update(self, [enemy], 18, [], [], [], [], [{ ...ownMeteor, ownerId: enemy.id }], 0.18, () => 0.5);
  assert.equal(evade.cast?.skillId, 'blink');
}
console.log('[PASS] Bot Swap rescue, recast safety and enemy-only Meteor avoidance');

// Two opposing projectiles break different pillars on the same tick.
{
  const pillars = [2, 4].map((x, i) => ({
    id: 'p' + i, kind: 'stone_pillar' as const, x, z: 0, radius: 0.4,
    hp: 1, maxHp: 1, alive: true,
    takeDamage() { this.hp = 0; this.alive = false; return true; },
    setPosition(nx: number, nz: number) { this.x = nx; this.z = nz; },
  }));
  const impacts = pillars.map((p, i) => ({
    pillarId: p.id, startX: p.x, startZ: p.z, length: 4, halfWidth: 0.4,
    dirX: i === 0 ? 1 : -1, dirZ: 0, damage: 20,
  }));
  const sim = duel({
    ...arena,
    getObstacles: () => pillars.filter(p => p.alive),
    stepHazards: () => pillars.every(p => !p.alive) ? impacts.splice(0) : [],
  });
  const inputs = new Map(shoot);
  inputs.set('0', { moveX: 0, moveZ: 0, casts: [{ slotIndex: 0, targetX: 6, targetZ: 0 }] });
  sim.step(dt, inputs);
  for (let i = 0; i < 15; i++) sim.step(dt);
  assert.equal(impacts.length, 0);
  assert.deepEqual(sim.wizards.map(w => w.indirectDmgDealt), [20, 20]);
  assert.deepEqual(sim.wizards.map(w => w.lastKnockedById), ['1', '0']);
}
console.log('[PASS] Independent simultaneous pillar impacts and lava attribution');
