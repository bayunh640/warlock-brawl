import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createRng } from '../src/core/GameRandom.ts';
import type { BotDifficulty } from '../src/ai/BotController.ts';
import {
  CONFIGURABLE_SKILL_IDS,
  MAP1_TREES,
  PHYSICS,
  SKILL_CATALOG,
  SKILL_SCHOOLS,
  type ConfigurableSkillId,
} from '../src/config/constants.ts';
import {
  CONSUMABLE_CATALOG,
  CONSUMABLE_LIST,
  ECONOMY,
  FFA_RANK_POINTS,
  compareTiedPlayers,
  PASSIVE_ITEM_LIST,
  SKILL_UNLOCK_COSTS,
  buyConsumable,
  buyPassiveItem,
  buySkill,
  createInitialEconomyState,
  getOwnedSkillInSchool,
  getOwnedSkills,
  getSkillLevel,
  getUpgradeCost,
  settleRoundEconomy,
  upgradeSkill,
  type ConsumableId,
  type ParticipantEconomyState,
  type PassiveItemId,
} from '../src/config/economy.ts';
import {
  MatchSimulation,
  type SimEnvironment,
  type SimObstacle,
} from '../src/core/MatchSimulation.ts';
import { generateRandomTreeLayout } from '../src/maps/MapLayouts.ts';

type ShopArchetype = 'wide_skills' | 'tall_upgrades' | 'item_tempo';
const ARCHETYPES: ShopArchetype[] = ['wide_skills', 'tall_upgrades', 'item_tempo'];

function shuffle<T>(arr: readonly T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Randomized builds obey the same budget rules. Wealth and prior wins still
// affect who can afford each item, so holder win rates are observational.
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
    if (roundNumber < ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND) return false;
    if (state.items.length >= ECONOMY.MAX_PASSIVE_ITEMS) return false;
    const candidates = shuffle(PASSIVE_ITEM_LIST, rng).filter(
      (it) => !state.items.includes(it.id) && state.gold >= it.cost,
    );
    if (candidates.length > 0) {
      buyPassiveItem(state, candidates[0].id, roundNumber);
      return true;
    }
    return false;
  };

  const tryBuyRandomScroll = (): boolean => {
    if (roundNumber < ECONOMY.CONSUMABLE_UNLOCK_ROUND) return false;
    if (state.consumable !== null) return false;
    const candidates = shuffle(CONSUMABLE_LIST, rng).filter((c) => state.gold >= c.cost);
    if (candidates.length > 0) {
      buyConsumable(state, candidates[0].id, roundNumber);
      return true;
    }
    return false;
  };

  if (roundNumber === 1) {
    tryBuyRandomSkill();
    if (archetype === 'item_tempo' || rng() < 0.5) {
      tryBuyRandomItem();
    }
    return;
  }

  // After unlock, sample expensive scrolls before skills and items 35% of the time.
  if (roundNumber >= ECONOMY.CONSUMABLE_UNLOCK_ROUND && state.consumable === null && rng() < 0.35) {
    tryBuyRandomScroll();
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
    const itemTarget = Math.min(ECONOMY.MAX_PASSIVE_ITEMS, roundNumber >= 3 ? 3 : 2);
    while (state.items.length < itemTarget && tryBuyRandomItem()) {
      // grab passive items early
    }
    if (ownedConfigCount() < Math.min(4, roundNumber)) tryBuyRandomSkill();
    for (let k = 0; k < 2; k++) tryUpgradeRandomSkill();
    tryBuyRandomSkill();
    tryBuyRandomItem();
  }

  if (roundNumber >= ECONOMY.CONSUMABLE_UNLOCK_ROUND && state.consumable === null && rng() < 0.5) {
    tryBuyRandomScroll();
  }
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
  consumablesUsed: Array<ConsumableId | null>;
  lavaDeaths: number;
  duration: number;
}

/**
 * Lightweight headless environment adapter for Map 0 (open) or Map 1 (forest trees)
 * so Monte Carlo simulations run directly on the single-source-of-truth MatchSimulation!
 */
function createHeadlessEnvironment(
  spawns: Array<{ x: number; z: number }>,
  withForestTrees: boolean,
  rng: () => number,
): SimEnvironment {
  const obstacles: SimObstacle[] = withForestTrees
    ? generateRandomTreeLayout(spawns, rng).specs.map((s) => {
        const obs: SimObstacle = {
          id: s.id,
          kind: 'tree',
          x: s.x,
          z: s.z,
          radius: s.radius,
          maxHp: MAP1_TREES.MAX_HP,
          hp: MAP1_TREES.MAX_HP,
          alive: true,
          takeDamage(amount: number): boolean {
            if (!obs.alive || amount <= 0) return false;
            obs.hp = Math.max(0, obs.hp - amount);
            if (obs.hp <= 0) {
              obs.alive = false;
              return true;
            }
            return false;
          },
          setPosition(nx: number, nz: number): void {
            obs.x = nx;
            obs.z = nz;
          },
        };
        return obs;
      })
    : [];

  return {
    getObstacles: () => obstacles.filter((o) => o.alive),
    isPointOnIce: () => false,
    getQuicksandAt: () => null,
    getPortalPairs: () => [],
    destroyTerrainOutsideZone(safeRadius: number): void {
      const rSq = safeRadius * safeRadius;
      for (const o of obstacles) {
        if (o.alive && o.x * o.x + o.z * o.z > rSq) {
          o.alive = false;
        }
      }
    },
  };
}

function runEconomyRound(
  econs: ParticipantEconomyState[],
  difficulty: BotDifficulty,
  withForestTrees: boolean,
  rng: () => number,
): RoundResult {
  const playerCount = econs.length;
  const baseAngle = rng() * Math.PI * 2;
  const spawnR = playerCount === 2 ? 10.5 : 11.5;
  const spawns = Array.from({ length: playerCount }, (_, i) => {
    const a = baseAngle + (Math.PI * 2 * i) / playerCount;
    return { x: Math.cos(a) * spawnR, z: Math.sin(a) * spawnR };
  });

  const env = createHeadlessEnvironment(spawns, withForestTrees, rng);
  const sim = new MatchSimulation({
    participants: econs.map((econ, i) => ({
      id: `bot-${i}`,
      displayLabel: `Bot ${i}`,
      isPlayer: false,
      isEnemy: true,
      spawnX: spawns[i].x,
      spawnZ: spawns[i].z,
      slots: [...econ.slots],
      economy: econ,
      botDifficulty: difficulty,
      randomBotLoadout: false,
    })),
    environment: env,
    rng,
    emitEvents: false,
    stopWhenPlayerDies: false,
  });

  const maxTicks = 150 * 60;
  for (let tick = 0; tick < maxTicks; tick++) {
    if (sim.isRoundOver()) break;
    sim.step(PHYSICS.FIXED_DT);
  }

  if (!sim.roundSettled) throw new Error(`No winner after ${maxTicks} simulation ticks`);
  const placementsMap = sim.getPlacements();
  const placements = sim.wizards.map((w) => placementsMap.get(w.id)!);
  const winnerIdx = placements.indexOf(1);
  if (winnerIdx < 0) throw new Error('Missing first place in round results');

  return {
    winnerIdx,
    placements,
    damageDealt: sim.wizards.map((w) => w.damageDealt),
    indirectDmgDealt: sim.wizards.map((w) => w.indirectDmgDealt),
    lavaDmgTaken: sim.wizards.map((w) => w.lavaDmgTaken),
    kills: sim.wizards.map((w) => w.kills),
    directKills: sim.wizards.map((w) => w.directKills),
    lavaExecutions: sim.wizards.map((w) => w.lavaExecutions),
    consumablesUsed: sim.wizards.map((w) => w.consumableUsed),
    lavaDeaths: sim.wizards.filter((w) => w.diedToLava).length,
    duration: sim.elapsed,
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
  usedRounds: number;
  usedWins: number;
}

type ScrollRoundKey = '4' | '5' | '6';
const SCROLL_ROUND_KEYS: ScrollRoundKey[] = ['4', '5', '6'];
const ALL_CONS_KEYS: Array<ConsumableId | 'none'> = [
  'none',
  'flash_scroll',
  'frenzy_scroll',
  'flamewalk_scroll',
  'mirror_scroll',
];

interface ConsRoundBucket {
  held: number;
  used: number;
  usedWins: number;
  usedTop2: number;
  laterRounds: number;
  laterWins: number;
  laterTop2: number;
  tourneyWins: number;
  tourneyTop2: number;
  tourneyPtsSum: number;
  entryGoldSum: number;
}

interface SnowballTelemetry {
  r1WinnerLaterWins: number[];
  r1WinnerGoldGapSum: number[];
  r1LastLaterWins: number[];
  r1LastLaterTop2: number[];
  r1LastGoldGapSum: number[];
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
  twoZeroLaterRoundWins: number;
  loseStreak2Rounds: number;
  loseStreak2Wins: number;
  loseStreak2Top2: number;
  scoreDist: Record<string, number>;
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
  consByRound: Record<ScrollRoundKey, Record<ConsumableId | 'none', ConsRoundBucket>>;
}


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
  const mkCons = (): ConsBucket => ({
    rounds: 0,
    roundWins: 0,
    roundTop2: 0,
    usedRounds: 0,
    usedWins: 0,
  });
  const consStats: Record<ConsumableId | 'none', ConsBucket> = {
    none: mkCons(),
    flash_scroll: mkCons(),
    frenzy_scroll: mkCons(),
    flamewalk_scroll: mkCons(),
    mirror_scroll: mkCons(),
  };
  const mkConsRound = (): ConsRoundBucket => ({
    held: 0,
    used: 0,
    usedWins: 0,
    usedTop2: 0,
    laterRounds: 0,
    laterWins: 0,
    laterTop2: 0,
    tourneyWins: 0,
    tourneyTop2: 0,
    tourneyPtsSum: 0,
    entryGoldSum: 0,
  });
  const consByRound = {} as Record<ScrollRoundKey, Record<ConsumableId | 'none', ConsRoundBucket>>;
  for (const rk of SCROLL_ROUND_KEYS) {
    consByRound[rk] = {
      none: mkConsRound(),
      flash_scroll: mkConsRound(),
      frenzy_scroll: mkConsRound(),
      flamewalk_scroll: mkConsRound(),
      mirror_scroll: mkConsRound(),
    };
  }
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
    const cumGold = new Array<number>(playerCount).fill(ECONOMY.ROUND_STIPENDS[0]);
    const r1Starter: Array<ConfigurableSkillId | null> = new Array(playerCount).fill(null);
    const botRoundHistory: Array<
      Array<{
        round: number;
        heldKey: ConsumableId | 'none';
        triggered: boolean;
        won: boolean;
        top2: boolean;
        entryGold: number;
      }>
    > = indices.map(() => []);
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
      const entryGoldSnapshot = indices.map((b) => cumGold[b]);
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
        totalPoints[b] += FFA_RANK_POINTS[res.placements[b]];
        directDmgSum += res.damageDealt[b];
        indirectCreditedSum += res.indirectDmgDealt[b];
        lavaDmgTakenSum += res.lavaDmgTaken[b];
        directKillsTotal += res.directKills[b];
        lavaExecsTotal += res.lavaExecutions[b];

        const usedScroll = res.consumablesUsed[b] !== null;
        if (r >= ECONOMY.CONSUMABLE_UNLOCK_ROUND) {
          const consKey = econs[b].consumable ?? 'none';
          consStats[consKey].rounds += 1;
          if (wonRound) consStats[consKey].roundWins += 1;
          if (res.placements[b] <= 2) consStats[consKey].roundTop2 += 1;
          if (usedScroll) {
            consStats[consKey].usedRounds += 1;
            if (wonRound) consStats[consKey].usedWins += 1;
          }
          botRoundHistory[b].push({
            round: r,
            heldKey: consKey,
            triggered: consKey === 'none' ? true : usedScroll,
            won: wonRound,
            top2: res.placements[b] <= 2,
            entryGold: entryGoldSnapshot[b],
          });
        }

        const bd = settleRoundEconomy(econs[b], r, {
          wonRound,
          damageDealt: res.damageDealt[b],
          kills: res.kills[b],
          lavaExecutions: res.lavaExecutions[b],
          firstOut: playerCount > 2 && res.placements[b] === playerCount,
          consumableUsed: usedScroll,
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

    const order = indices.slice().sort((a, b) => {
      if (totalPoints[b] !== totalPoints[a]) return totalPoints[b] - totalPoints[a];
      return compareTiedPlayers(econs[a], econs[b]);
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
      finalSkillsSum += owned.length - 1;
      for (const id of owned) {
        const lv = getSkillLevel(econs[b], id);
        if (lv >= 2) finalLv2PlusSum += 1;
        if (lv >= 3) finalLv3Sum += 1;
      }
      finalItemsSum += econs[b].items.length;

      const as = archStats[archetypes[b]];
      as.picks += 1;
      if (won) as.wins += 1;
      if (top2) as.top2 += 1;
      as.pointsSum += pts;

      const stId = r1Starter[b];
      if (stId) {
        const sb = skillStarter[stId];
        sb.picks += 1;
        if (won) sb.wins += 1;
        if (top2) sb.top2 += 1;
        sb.pointsSum += pts;
      }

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

      for (const itId of econs[b].items) {
        const ib = itemStats[itId];
        ib.picks += 1;
        if (won) ib.wins += 1;
        if (top2) ib.top2 += 1;
        ib.pointsSum += pts;
      }

      const hist = botRoundHistory[b];
      for (let hi = 0; hi < hist.length; hi++) {
        const h = hist[hi];
        const rk = String(h.round) as ScrollRoundKey;
        const cb = consByRound[rk][h.heldKey];
        cb.held += 1;
        if (h.triggered) {
          cb.used += 1;
          if (h.won) cb.usedWins += 1;
          if (h.top2) cb.usedTop2 += 1;
          cb.entryGoldSum += h.entryGold;
          for (let hj = hi + 1; hj < hist.length; hj++) {
            cb.laterRounds += 1;
            if (hist[hj].won) cb.laterWins += 1;
            if (hist[hj].top2) cb.laterTop2 += 1;
          }
          if (won) cb.tourneyWins += 1;
          if (top2) cb.tourneyTop2 += 1;
          cb.tourneyPtsSum += pts;
        }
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
    consByRound,
  };
}

const execFileAsync = promisify(execFile);

async function runMain(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === '--worker') {
    const low = os.constants.priority.PRIORITY_BELOW_NORMAL;
    if (os.getPriority() < low) os.setPriority(process.pid, low);
    const [count, seed, offset, playerCount] = args.slice(1).map(Number);
    process.stdout.write(JSON.stringify(runTournamentShard(count, seed, offset, playerCount)));
    return;
  }

  const playerCount = args.includes('--1v1') ? 2 : 4;
  const workersArgIdx = args.indexOf('--workers');
  const requestedWorkers = workersArgIdx < 0 ? 2 : Number(args[workersArgIdx + 1]);
  const positionals = args.filter((a, i) =>
    a !== '--1v1' && (workersArgIdx < 0 || (i !== workersArgIdx && i !== workersArgIdx + 1)));
  const TOTAL_TOURNAMENTS = Number(positionals[0] ?? 500);
  if (positionals.length > 1 || !Number.isSafeInteger(TOTAL_TOURNAMENTS) || TOTAL_TOURNAMENTS <= 0
    || !Number.isInteger(requestedWorkers) || requestedWorkers < 1 || requestedWorkers > 3) {
    throw new Error('Usage: node scripts/simulate_economy.ts [tournaments] [--workers 1..3] [--1v1]');
  }
  const workers = Math.min(requestedWorkers, os.availableParallelism(), TOTAL_TOURNAMENTS);
  console.log(
    `=== Warlock Brawl ${TOTAL_TOURNAMENTS.toLocaleString()}-Tournament (x6 Rounds = ${(TOTAL_TOURNAMENTS * 6).toLocaleString()} Rounds) ${playerCount}-Bot Economy Simulation [Unified MatchSimulation] (${workers} low-priority workers) ===`,
  );

  const scriptFile = path.resolve(process.cwd(), 'scripts/simulate_economy.ts');
  const tasks: Array<Promise<RawEconomyShard>> = [];
  const seeds = Array.from({ length: workers }, (_, i) => 20261201 + i * 97);

  const baseChunk = Math.floor(TOTAL_TOURNAMENTS / workers);
  const rem = TOTAL_TOURNAMENTS % workers;
  let offset = 0;
  const tAll = performance.now();

  for (let w = 0; w < workers; w++) {
    const count = baseChunk + (w < rem ? 1 : 0);
    const curOff = offset;
    offset += count;
    tasks.push(
      execFileAsync(process.execPath, [
        scriptFile,
        '--worker',
        String(count),
        String(seeds[w]),
        String(curOff),
        String(playerCount),
      ]).then(({ stdout }) => JSON.parse(stdout) as RawEconomyShard),
    );
  }

  // A worker returns one small aggregate. No shared filenames between runs.
  const shards = await Promise.all(tasks);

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
    for (const k of ALL_CONS_KEYS) {
      merged.consStats[k].rounds += sh.consStats[k].rounds;
      merged.consStats[k].roundWins += sh.consStats[k].roundWins;
      merged.consStats[k].roundTop2 += sh.consStats[k].roundTop2;
      merged.consStats[k].usedRounds += sh.consStats[k].usedRounds;
      merged.consStats[k].usedWins += sh.consStats[k].usedWins;
    }
    for (const rk of SCROLL_ROUND_KEYS) {
      for (const k of ALL_CONS_KEYS) {
        const dst = merged.consByRound[rk][k];
        const src = sh.consByRound[rk][k];
        dst.held += src.held;
        dst.used += src.used;
        dst.usedWins += src.usedWins;
        dst.usedTop2 += src.usedTop2;
        dst.laterRounds += src.laterRounds;
        dst.laterWins += src.laterWins;
        dst.laterTop2 += src.laterTop2;
        dst.tourneyWins += src.tourneyWins;
        dst.tourneyTop2 += src.tourneyTop2;
        dst.tourneyPtsSum += src.tourneyPtsSum;
        dst.entryGoldSum += src.entryGoldSum;
      }
    }
  }

  const N = merged.tournaments;
  const totalBots = N * playerCount;
  const totalRounds = N * ECONOMY.TOTAL_ROUNDS;
  const totalBotRounds = totalRounds * playerCount;
  const totalCombDmg = merged.directDmgSum + merged.lavaDmgTakenSum;
  const totalDeaths = merged.directKillsTotal + merged.lavaDeathsTotal;
  console.log(
    `\n[Wall Time: ${((performance.now() - tAll) / 1000).toFixed(2)}s | ${N.toLocaleString()} Tournaments (${totalRounds.toLocaleString()} Rounds)]`,
  );
  console.log(
    `Economy Telemetry: Avg 6-Round Gold=${(merged.totalGoldSum / totalBots).toFixed(1)}G | Winner=${(merged.winnerGoldSum / N).toFixed(1)}G | Last=${(merged.loserGoldSum / N).toFixed(1)}G | Avg R6 Skills=${(merged.finalSkillsSum / totalBots).toFixed(2)}/4 | Avg Lv2+=${(merged.finalLv2PlusSum / totalBots).toFixed(2)} | Avg Lv3=${(merged.finalLv3Sum / totalBots).toFixed(2)} | Avg Items=${(merged.finalItemsSum / totalBots).toFixed(2)}/3 | LavaExec/Tournament=${(merged.lavaExecsTotal / N).toFixed(2)}`,
  );
  console.log(
    `Damage Mix (Per-Bot/Round): Direct=${(merged.directDmgSum / totalBotRounds).toFixed(1)} | LavaTaken=${(merged.lavaDmgTakenSum / totalBotRounds).toFixed(1)} (Credited Indirect=${(merged.indirectCreditedSum / totalBotRounds).toFixed(1)}) | Direct Share=${((merged.directDmgSum / Math.max(1, totalCombDmg)) * 100).toFixed(1)}% | Lava Share=${((merged.lavaDmgTakenSum / Math.max(1, totalCombDmg)) * 100).toFixed(1)}%`,
  );
  console.log(
    `Kill Mix (${totalRounds.toLocaleString()} Rounds): DirectKills=${merged.directKillsTotal} (${((merged.directKillsTotal / Math.max(1, totalDeaths)) * 100).toFixed(1)}%) | LavaDeaths=${merged.lavaDeathsTotal} (${((merged.lavaDeathsTotal / Math.max(1, totalDeaths)) * 100).toFixed(1)}%, Credited LavaExec=${merged.lavaExecsTotal}) | Avg Round Duration=${(merged.roundDurationSum / totalRounds).toFixed(1)}s`,
  );

  const sb = merged.snowball;
  console.log(`\n=== 0. 滚雪球 & 首淘翻盘专项指标 (${playerCount}-Bot 6回合) ===`);
  console.log(`| 回合 | R1第1名吃鸡率 | R1第1名金币差 | R1首淘(第${playerCount}名)吃鸡率 | R1首淘前二率 | R1首淘金币差 |`);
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
  console.log(`R1 首淘(第${playerCount}名) 后续 R2~R6 平均单局吃鸡率: ${r2to6LastAvg.toFixed(2)}% | 平均前二率: ${r2to6LastTop2.toFixed(1)}%`);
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

  const baseWin = (100 / playerCount).toFixed(2);
  const roundPoints = FFA_RANK_POINTS.slice(1, playerCount + 1).reduce<number>((sum, n) => sum + n, 0);
  const basePoints = (roundPoints * ECONOMY.TOTAL_ROUNDS / playerCount).toFixed(2);
  const skillRows = CONFIGURABLE_SKILL_IDS.map((id) => {
    const f = merged.skillFinal[id];
    const s = merged.skillStarter[id];
    return {
      id,
      name: SKILL_CATALOG[id].name,
      cost: SKILL_UNLOCK_COSTS[id],
      picks: f.picks,
      winRate: f.picks > 0 ? (f.wins / f.picks) * 100 : 0,
      top2Rate: f.picks > 0 ? (f.top2 / f.picks) * 100 : 0,
      avgPts: f.picks > 0 ? f.pointsSum / f.picks : 0,
      avgLv: f.picks > 0 ? f.lvSum / f.picks : 0,
      r1Picks: s.picks,
      r1WinRate: s.picks > 0 ? (s.wins / s.picks) * 100 : 0,
    };
  }).sort((a, b) => b.winRate - a.winRate);

  console.log(`\n=== 1. 技能 6 回合经济赛胜率排行 (基准 ${baseWin}% / 均分 ${basePoints}) ===`);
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

  console.log(`\n=== 2. 8 件被动装备 6 回合胜率排行 (基准 ${baseWin}% / 均分 ${basePoints}) ===`);
  console.log('| 装备 | 价格 | 锦标赛胜率 | 前二率 | 均积分 | 购买次数 |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const r of itemRows) {
    console.log(
      `| ${r.name} | ${r.cost}G | ${r.winRate.toFixed(2)}% | ${r.top2Rate.toFixed(1)}% | ${r.avgPts.toFixed(2)} | ${r.picks} |`,
    );
  }

  const consNames: Record<ConsumableId | 'none', string> = {
    none: '未持有卷轴 (R4~R6对照)',
    flash_scroll: `${CONSUMABLE_CATALOG.flash_scroll.name} (${CONSUMABLE_CATALOG.flash_scroll.cost}G)`,
    frenzy_scroll: `${CONSUMABLE_CATALOG.frenzy_scroll.name} (${CONSUMABLE_CATALOG.frenzy_scroll.cost}G)`,
    flamewalk_scroll: `${CONSUMABLE_CATALOG.flamewalk_scroll.name} (${CONSUMABLE_CATALOG.flamewalk_scroll.cost}G)`,
    mirror_scroll: `${CONSUMABLE_CATALOG.mirror_scroll.name} (${CONSUMABLE_CATALOG.mirror_scroll.cost}G)`,
  };
  const consKeys: Array<ConsumableId | 'none'> = [
    'frenzy_scroll',
    'flamewalk_scroll',
    'flash_scroll',
    'mirror_scroll',
    'none',
  ].sort((a, b) => {
    const ca = merged.consStats[a as ConsumableId | 'none'];
    const cb = merged.consStats[b as ConsumableId | 'none'];
    return cb.roundWins / Math.max(1, cb.rounds) - ca.roundWins / Math.max(1, ca.rounds);
  }) as Array<ConsumableId | 'none'>;
  console.log(`\n=== 3. 主动卷轴消耗品 R4~R6 单回合胜率排行 (基准 ${baseWin}%) ===`);
  console.log('| 卷轴 | 持有单回合胜率 | 持有前二率 | 触发率 | 触发回合胜率 | 持有回合数 |');
  console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const k of consKeys) {
    const c = merged.consStats[k];
    const holdWr = (c.roundWins / Math.max(1, c.rounds)) * 100;
    const holdTop2 = (c.roundTop2 / Math.max(1, c.rounds)) * 100;
    const useRate = k === 'none' ? 0 : (c.usedRounds / Math.max(1, c.rounds)) * 100;
    const usedWr = c.usedRounds > 0 ? (c.usedWins / c.usedRounds) * 100 : 0;
    console.log(
      `| ${consNames[k]} | ${holdWr.toFixed(2)}% | ${holdTop2.toFixed(1)}% | ${k === 'none' ? '-' : `${useRate.toFixed(1)}%`} | ${k === 'none' ? '-' : `${usedWr.toFixed(2)}%`} | ${c.rounds} |`,
    );
  }

  console.log('\n=== 3b. 分回合 (R4/R5/R6) 卷轴触发当回合胜率 & 对后续回合/终局胜率影响 ===');
  for (const rk of SCROLL_ROUND_KEYS) {
    const laterLabel = rk === '6' ? '无后续回合' : `后续R${Number(rk) + 1}~R6单局胜率`;
    console.log(
      `\n[Round ${rk}] | 卷轴 | 触发当回合胜率 | 当回合前二 | ${laterLabel} | 最终6回合夺冠率 | 最终均分 | 进场均累计金币 | 触发样本 |`,
    );
    console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const k of ['flamewalk_scroll', 'frenzy_scroll', 'flash_scroll', 'mirror_scroll', 'none'] as const) {
      const b = merged.consByRound[rk][k];
      const u = Math.max(1, b.used);
      const curWr = (b.usedWins / u) * 100;
      const curTop2 = (b.usedTop2 / u) * 100;
      const laterStr =
        b.laterRounds > 0 ? `${((b.laterWins / b.laterRounds) * 100).toFixed(2)}%` : '-';
      const tWr = (b.tourneyWins / u) * 100;
      const avgPts = b.tourneyPtsSum / u;
      const avgG = b.entryGoldSum / u;
      console.log(
        `| ${consNames[k]} | ${curWr.toFixed(2)}% | ${curTop2.toFixed(1)}% | ${laterStr} | ${tWr.toFixed(2)}% | ${avgPts.toFixed(2)} | ${avgG.toFixed(1)}G | ${b.used} |`,
      );
    }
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
      `| ${archLabels[a]} | ${((st.wins / Math.max(1, st.picks)) * 100).toFixed(2)}% | ${((st.top2 / Math.max(1, st.picks)) * 100).toFixed(1)}% | ${(st.pointsSum / Math.max(1, st.picks)).toFixed(2)} | ${st.picks} |`,
    );
  }

  const outPath = path.resolve(process.cwd(), 'scripts/economy_sim_results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        tournaments: N,
        setup: { playerCount, seeds, rounds: totalRounds, maps: ['map0', 'map1'], difficulty: 'high' },
        directDamage: merged.directDmgSum,
        lavaDamage: merged.lavaDmgTakenSum,
        totalDeaths,
        lavaDeaths: merged.lavaDeathsTotal,
        averageSeconds: merged.roundDurationSum / totalRounds,
        snowball: merged.snowball,
        skillRows,
        itemRows,
        consStats: merged.consStats,
        consByRound: merged.consByRound,
        archStats: merged.archStats,
      },
      null,
      2,
    ),
    'utf8',
  );
  console.log(`\nSaved JSON results to ${outPath}`);
}

void runMain();
