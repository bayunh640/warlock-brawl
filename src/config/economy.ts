import {
  COMBAT,
  SKILL_CATALOG,
  SKILL_SCHOOLS,
  type ConfigurableSkillId,
  type SkillId,
} from './constants.ts';
import type { BotDifficulty } from '../ai/BotController.ts';

export type SkillLevel = 1 | 2 | 3;

export type PassiveItemId =
  | 'swift_boots'
  | 'vital_core'
  | 'stone_greaves'
  | 'molten_cloak'
  | 'siphon_amulet'
  | 'arcane_watch'
  | 'impact_ring'
  | 'mirror_emblem';

export type ConsumableId =
  | 'frenzy_scroll'
  | 'flamewalk_scroll'
  | 'flash_scroll'
  | 'mirror_scroll';

export interface PassiveItemDefinition {
  id: PassiveItemId;
  name: string;
  cost: number;
  icon: string;
  tag: string;
  summary: string;
}

export interface ConsumableDefinition {
  id: ConsumableId;
  name: string;
  cost: number;
  icon: string;
  summary: string;
}

export const ECONOMY = {
  TOTAL_ROUNDS: 6,
  /** Base gold granted at the start of Round 1..6 (total = 95 G) */
  ROUND_STIPENDS: [15, 12, 14, 16, 18, 20] as readonly number[],
  DAMAGE_PER_GOLD: 20,
  DAMAGE_GOLD_CAP: 6,
  KILL_BOUNTY: 3,
  /** Maximum kills rewarded per round in 4-player FFA (caps early triple-kill snowball at +6G) */
  KILL_BOUNTY_CAP: 2,
  /** Extra gold for the first eliminated player (4th place) to offset missed damage/kill bounty */
  FIRST_OUT_COMPENSATION: 2,
  LAVA_EXECUTION_BONUS: 2,
  LAVA_EXECUTION_WINDOW_SEC: 3.0,
  ROUND_WIN_BONUS: 3,
  LOSE_STREAK_1_BONUS: 2,
  LOSE_STREAK_2_BONUS: 4,
  SAVINGS_GOLD_STEP: 10,
  SAVINGS_GOLD_CAP: 2,
  UPGRADE_TO_LV2_COST: 8,
  UPGRADE_TO_LV3_COST: 13,
  MAX_SKILL_LEVEL: 3 as SkillLevel,
  SELL_REFUND_RATIO: 0.5,
  MAX_PASSIVE_ITEMS: 3,
  /** Passive items unlock from Round 3; active scroll consumables unlock from Round 4 */
  PASSIVE_ITEM_UNLOCK_ROUND: 3,
  CONSUMABLE_UNLOCK_ROUND: 4,

  // Item tuning constants (>30% WR items nerfed to 85%, HP/shield floored)
  SWIFT_BOOTS_SPEED_BONUS: 0.085,
  SWIFT_BOOTS_ICE_TURN_MULT: 0.83,
  VITAL_CORE_HP_BONUS: 8,
  STONE_GREAVES_INCOMING_KB_MULT: 0.75,
  STONE_GREAVES_SLOW_DUR_MULT: 0.6,
  MOLTEN_CLOAK_LAVA_DMG_MULT: 0.55,
  SIPHON_AMULET_HEAL: 1.5,
  /** Internal cooldown (seconds) shared across all spell-hit heals from Siphon Amulet */
  SIPHON_AMULET_CD: 4.0,
  ARCANE_WATCH_CD_MULT: 0.9235,
  IMPACT_RING_OUTGOING_KB_MULT: 1.22,
  MIRROR_EMBLEM_SHIELD_HP: 6,

  // Active Scroll Consumable constants (unlocked Round 3+, persisted across rounds if unused)
  FRENZY_SCROLL_DURATION: 3.0,
  FRENZY_FIREBALL_COOLDOWN: 0.3,
  FLAMEWALK_SCROLL_DURATION: 1.6,
  FLAMEWALK_SPEED_BONUS: 0.35,
  FLAMEWALK_MAX_HEAL: 16,
  FLASH_SCROLL_DURATION: 3.0,
  FLASH_SCROLL_INVULN_SEC: 0.3,
  MIRROR_SCROLL_MAX_LIFETIME: 15.0,
  MIRROR_SCROLL_CHARGES: 2,
} as const;

export const SKILL_UNLOCK_COSTS: Record<ConfigurableSkillId, number> = {
  // Value tier (8-9 G) — lifts lower-WR economy skills & early-round flexibility
  blizzard: 8,
  swap: 8,
  blink: 9,
  meteor: 9,
  death_coil: 9,
  arcane_collapse: 9,
  // Standard tier (10 G) — balanced core group
  giant_fireball: 10,
  ice_armor: 10,
  raise_skeleton: 10,
  ricochet: 10,
  reflect: 10,
  // Premium tier (11-12 G) — tempers top economy performers via price
  barrage: 11,
  ice_bolt: 11,
  crypt_swarm: 11,
  homing: 12,
};

export const PASSIVE_ITEM_LIST: PassiveItemDefinition[] = [
  {
    id: 'stone_greaves',
    name: '磐石重靴',
    cost: 7,
    icon: '🛡️',
    tag: '抗退',
    summary: '受击退力度 -25%，击退后减速时间 -40%',
  },
  {
    id: 'molten_cloak',
    name: '熔火斗篷',
    cost: 7,
    icon: '🧥',
    tag: '抗圈',
    summary: '岩浆/缩圈外持续伤害 -45%',
  },
  {
    id: 'swift_boots',
    name: '疾风法靴',
    cost: 9,
    icon: '👢',
    tag: '机动',
    summary: '移速 +8.5%，冰面转向延迟 -17%',
  },
  {
    id: 'vital_core',
    name: '生命晶核',
    cost: 12,
    icon: '💚',
    tag: '生存',
    summary: '最大生命值 +8（每回合 108 HP 开局）',
  },
  {
    id: 'impact_ring',
    name: '冲击增幅戒',
    cost: 9,
    icon: '💍',
    tag: '击退',
    summary: '你造成的所有击退力度 +22%',
  },
  {
    id: 'siphon_amulet',
    name: '吸能护符',
    cost: 10,
    icon: '🔮',
    tag: '续航',
    summary: '法术命中回复 1.5 HP（4s 内置冷却）',
  },
  {
    id: 'arcane_watch',
    name: '奥术怀表',
    cost: 12,
    icon: '⏱️',
    tag: '冷却',
    summary: '全局所有技能冷却缩减 7.65%',
  },
  {
    id: 'mirror_emblem',
    name: '镜面屏障徽章',
    cost: 14,
    icon: '✨',
    tag: '开局盾',
    summary: '每回合开局自带 6 点免击退霸体护盾',
  },
];

export const PASSIVE_ITEM_CATALOG: Record<PassiveItemId, PassiveItemDefinition> = Object.fromEntries(
  PASSIVE_ITEM_LIST.map((item) => [item.id, item]),
) as Record<PassiveItemId, PassiveItemDefinition>;

export const CONSUMABLE_LIST: ConsumableDefinition[] = [
  {
    id: 'flash_scroll',
    name: '闪光卷轴',
    cost: 7,
    icon: '⚡',
    summary: '主动释放：3s 内抵挡下一次弹道攻击并获得 0.3s 无敌（未使用保留至下回合）',
  },
  {
    id: 'frenzy_scroll',
    name: '狂暴卷轴',
    cost: 8,
    icon: '🔥',
    summary: '主动释放：3s 内火球术冷却降至 0.3s（未使用保留至下回合）',
  },
  {
    id: 'flamewalk_scroll',
    name: '踏火卷轴',
    cost: 10,
    icon: '🌋',
    summary: '主动释放：1.6s 内免疫岩浆伤害并将其转化为治疗（上限 16 HP），且移速 +35%（未使用保留至下回合）',
  },
  {
    id: 'mirror_scroll',
    name: '镜像卷轴',
    cost: 11,
    icon: '🪞',
    summary: '主动释放：召唤 1 个分身（共 2 点充能，受击与模仿施法共用；随机选敌按高级AI预判释放）',
  },
];

export const CONSUMABLE_CATALOG: Record<ConsumableId, ConsumableDefinition> = Object.fromEntries(
  CONSUMABLE_LIST.map((c) => [c.id, c]),
) as Record<ConsumableId, ConsumableDefinition>;

/** Pure-stat scaling multipliers for Lv.1 / Lv.2 / Lv.3 (now includes knockback scaling!) */
export interface SkillLevelScaling {
  level: SkillLevel;
  cdMult: number;
  powerMult: number;
  kbMult: number;
  durationMult: number;
  speedMult: number;
}

const LEVEL_SCALING: Record<SkillLevel, SkillLevelScaling> = {
  1: { level: 1, cdMult: 1.0, powerMult: 1.0, kbMult: 1.0, durationMult: 1.0, speedMult: 1.0 },
  2: { level: 2, cdMult: 0.87, powerMult: 1.18, kbMult: 1.06, durationMult: 1.18, speedMult: 1.06 },
  3: { level: 3, cdMult: 0.75, powerMult: 1.36, kbMult: 1.12, durationMult: 1.36, speedMult: 1.12 },
};

export function getSkillLevelScaling(level: SkillLevel): SkillLevelScaling {
  return LEVEL_SCALING[level];
}

export function getSwapHitDamage(level: SkillLevel): number {
  return COMBAT.SWAP_HIT_DAMAGE_BY_LEVEL[level - 1] ?? COMBAT.SWAP_HIT_DAMAGE;
}

export function getSwapMissShieldHp(level: SkillLevel): number {
  return COMBAT.SWAP_MISS_SHIELD_HP_BY_LEVEL[level - 1] ?? COMBAT.SWAP_MISS_SHIELD_HP;
}

export function getUpgradeCost(currentLevel: SkillLevel): number | null {
  if (currentLevel === 1) return ECONOMY.UPGRADE_TO_LV2_COST;
  if (currentLevel === 2) return ECONOMY.UPGRADE_TO_LV3_COST;
  return null;
}

export function getScaledSkillCooldown(
  skillId: SkillId,
  level: SkillLevel,
  globalCdMult = 1.0,
): number {
  const base = SKILL_CATALOG[skillId].cooldown;
  const scaled = base * LEVEL_SCALING[level].cdMult * globalCdMult;
  return Math.round(scaled * 100) / 100;
}

export function getSkillStatPreview(skillId: SkillId, level: SkillLevel): string {
  const s = LEVEL_SCALING[level];
  const cd = getScaledSkillCooldown(skillId, level, 1.0);
  const dmg = (base: number) => Math.round(base * s.powerMult * 10) / 10;
  const dur = (base: number) => Math.round(base * s.durationMult * 100) / 100;
  const kbTag = s.kbMult > 1 ? ` · 击退+${Math.round((s.kbMult - 1) * 100)}%` : '';
  switch (skillId) {
    case 'fireball':
      return `伤害 ${dmg(COMBAT.FIREBALL_DAMAGE)}${kbTag} · CD ${cd}s`;
    case 'barrage':
      return `伤害 ${dmg(COMBAT.BARRAGE_DAMAGES[0])}/${dmg(COMBAT.BARRAGE_DAMAGES[1])}/${dmg(COMBAT.BARRAGE_DAMAGES[2])}${kbTag} · CD ${cd}s`;
    case 'giant_fireball':
      return `伤害 ${dmg(COMBAT.GIANT_FIREBALL_DAMAGE)}${kbTag} · CD ${cd}s`;
    case 'meteor':
      return `伤害 ${dmg(COMBAT.METEOR_DAMAGE)}${kbTag} · CD ${cd}s`;
    case 'ricochet':
      return `伤害 ${dmg(COMBAT.RICOCHET_BASE_DAMAGE)}→${dmg(COMBAT.RICOCHET_BOUNCED_DAMAGE)}${kbTag} · CD ${cd}s`;
    case 'arcane_collapse':
      return `爆裂伤 ${dmg(COMBAT.ARCANE_COLLAPSE_DAMAGE)}${kbTag} · CD ${cd}s`;
    case 'homing':
      return `伤害 ${dmg(COMBAT.HOMING_DAMAGE)}${kbTag} · CD ${cd}s`;
    case 'ice_bolt':
      return `伤害 ${dmg(COMBAT.ICE_BOLT_DAMAGE)} · CD ${cd}s`;
    case 'ice_armor':
      return `持续 ${dur(COMBAT.ICE_ARMOR_DURATION)}s · CD ${cd}s`;
    case 'blizzard':
      return `DPS ${dmg(COMBAT.BLIZZARD_DPS)}/s · CD ${cd}s`;
    case 'death_coil':
      return `伤/治 ${dmg(COMBAT.DEATH_COIL_DAMAGE)} · CD ${cd}s`;
    case 'raise_skeleton':
      return `法${Math.round(COMBAT.SKELETON_MAGE_HP * s.powerMult)}/战${Math.round(COMBAT.SKELETON_WARRIOR_HP * s.powerMult)}血 · CD ${cd}s`;
    case 'crypt_swarm':
      return `伤害 ${dmg(COMBAT.CRYPT_SWARM_DAMAGE)} · CD ${cd}s`;
    case 'blink':
      return `加速 ${dur(COMBAT.BLINK_HASTE_SEC)}s · CD ${cd}s`;
    case 'swap': {
      const swapDmg = getSwapHitDamage(level);
      const swapShield = getSwapMissShieldHp(level);
      return swapDmg > 0 || swapShield > 0
        ? `命中伤 ${swapDmg} / 霸体盾 ${swapShield} (${COMBAT.SWAP_MISS_SHIELD_DURATION}s) · 二段瞬移 · CD ${cd}s`
        : `纯换位/二段瞬移 (0伤/0盾) · CD ${cd}s`;
    }
    case 'reflect':
      return `护盾 ${dur(COMBAT.REFLECT_DURATION)}s · CD ${cd}s`;
  }
}

export interface DerivedCombatModifiers {
  moveSpeedMult: number;
  iceTurnMult: number;
  maxHp: number;
  incomingKbMult: number;
  postKbSlowDurationMult: number;
  lavaDamageMult: number;
  siphonHeal: number;
  cooldownMult: number;
  outgoingKbMult: number;
  roundStartShieldHp: number;
}

export interface RoundIncomeBreakdown {
  roundNumber: number;
  stipend: number;
  damageGold: number;
  killGold: number;
  lavaExecGold: number;
  resultGold: number;
  firstOutGold: number;
  savingsGold: number;
  total: number;
  wonRound: boolean;
}

export const FFA_RANK_POINTS = [0, 4, 2, 1, 0] as const;

export function compareTiedPlayers(a: ParticipantEconomyState, b: ParticipantEconomyState): number {
  return b.wins - a.wins || b.totalDamage - a.totalDamage;
}

export interface ParticipantEconomyState {
  gold: number;
  wins: number;
  totalDamage: number;
  loseStreak: number;
  /** Slot 0 is always 'fireball'; slots 1..4 start null and are purchased in the shop */
  slots: [SkillId, ConfigurableSkillId | null, ConfigurableSkillId | null, ConfigurableSkillId | null, ConfigurableSkillId | null];
  skillLevels: Partial<Record<SkillId, SkillLevel>>;
  items: PassiveItemId[];
  consumable: ConsumableId | null;
  lastBreakdown: RoundIncomeBreakdown | null;
}

export function createInitialEconomyState(): ParticipantEconomyState {
  return {
    gold: ECONOMY.ROUND_STIPENDS[0],
    wins: 0,
    totalDamage: 0,
    loseStreak: 0,
    slots: ['fireball', null, null, null, null],
    skillLevels: { fireball: 1 },
    items: [],
    consumable: null,
    lastBreakdown: null,
  };
}

export function cloneEconomyState(state: ParticipantEconomyState): ParticipantEconomyState {
  return {
    gold: state.gold,
    wins: state.wins,
    totalDamage: state.totalDamage,
    loseStreak: state.loseStreak,
    slots: [...state.slots] as ParticipantEconomyState['slots'],
    skillLevels: { ...state.skillLevels },
    items: [...state.items],
    consumable: state.consumable,
    lastBreakdown: state.lastBreakdown ? { ...state.lastBreakdown } : null,
  };
}

export function getOwnedSkills(state: ParticipantEconomyState): SkillId[] {
  return state.slots.filter((s): s is SkillId => s !== null);
}

export function getSkillLevel(state: ParticipantEconomyState, skillId: SkillId): SkillLevel {
  return state.skillLevels[skillId] ?? 1;
}

export function hasOwnedSkill(state: ParticipantEconomyState, skillId: SkillId): boolean {
  return state.slots.includes(skillId);
}

export function getOwnedSkillInSchool(
  state: ParticipantEconomyState,
  schoolId: string,
): ConfigurableSkillId | null {
  for (let i = 1; i < state.slots.length; i++) {
    const id = state.slots[i];
    if (id && id !== 'fireball' && SKILL_CATALOG[id].school === schoolId) {
      return id;
    }
  }
  return null;
}

export function getSkillInvestedGold(state: ParticipantEconomyState, skillId: ConfigurableSkillId): number {
  const level = getSkillLevel(state, skillId);
  let total = SKILL_UNLOCK_COSTS[skillId];
  if (level >= 2) total += ECONOMY.UPGRADE_TO_LV2_COST;
  if (level >= 3) total += ECONOMY.UPGRADE_TO_LV3_COST;
  return total;
}

export function canBuySkill(
  state: ParticipantEconomyState,
  skillId: ConfigurableSkillId,
): { ok: boolean; reason?: string } {
  if (hasOwnedSkill(state, skillId)) return { ok: false, reason: '已拥有该技能' };
  const emptyIdx = state.slots.indexOf(null);
  if (emptyIdx === -1) return { ok: false, reason: '4 个技能槽已满（可先半价出售替换）' };
  const school = SKILL_CATALOG[skillId].school;
  const conflict = getOwnedSkillInSchool(state, school);
  if (conflict) {
    return { ok: false, reason: `同系限选 1 个（已拥有 ${SKILL_CATALOG[conflict].name}）` };
  }
  const cost = SKILL_UNLOCK_COSTS[skillId];
  if (state.gold < cost) return { ok: false, reason: `金币不足（需要 ${cost}G）` };
  return { ok: true };
}

export function buySkill(
  state: ParticipantEconomyState,
  skillId: ConfigurableSkillId,
): { ok: boolean; reason?: string } {
  const check = canBuySkill(state, skillId);
  if (!check.ok) return check;
  const emptyIdx = state.slots.indexOf(null);
  state.gold -= SKILL_UNLOCK_COSTS[skillId];
  state.slots[emptyIdx] = skillId;
  state.skillLevels[skillId] = 1;
  return { ok: true };
}

export function upgradeSkill(
  state: ParticipantEconomyState,
  skillId: SkillId,
): { ok: boolean; reason?: string; nextLevel?: SkillLevel } {
  if (!hasOwnedSkill(state, skillId)) return { ok: false, reason: '尚未拥有该技能' };
  const cur = getSkillLevel(state, skillId);
  const cost = getUpgradeCost(cur);
  if (cost === null) return { ok: false, reason: '已达满级 Lv.3' };
  if (state.gold < cost) return { ok: false, reason: `金币不足（需要 ${cost}G）` };
  const next = (cur + 1) as SkillLevel;
  state.gold -= cost;
  state.skillLevels[skillId] = next;
  return { ok: true, nextLevel: next };
}

export function sellSkill(
  state: ParticipantEconomyState,
  skillId: ConfigurableSkillId,
): { ok: boolean; refund: number } {
  const idx = state.slots.indexOf(skillId);
  if (idx <= 0) return { ok: false, refund: 0 };
  const refund = Math.floor(getSkillInvestedGold(state, skillId) * ECONOMY.SELL_REFUND_RATIO);
  state.gold += refund;
  state.slots[idx] = null;
  delete state.skillLevels[skillId];
  return { ok: true, refund };
}

export function buyPassiveItem(
  state: ParticipantEconomyState,
  itemId: PassiveItemId,
  roundNumber: number = ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND,
): { ok: boolean; reason?: string } {
  if (roundNumber < ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND) {
    return { ok: false, reason: `被动装备将在第 ${ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND} 回合开放购买` };
  }
  if (state.items.includes(itemId)) return { ok: false, reason: '已装备该道具' };
  if (state.items.length >= ECONOMY.MAX_PASSIVE_ITEMS) {
    return { ok: false, reason: `装备栏已满（最多 ${ECONOMY.MAX_PASSIVE_ITEMS} 件）` };
  }
  const def = PASSIVE_ITEM_CATALOG[itemId];
  if (state.gold < def.cost) return { ok: false, reason: `金币不足（需要 ${def.cost}G）` };
  state.gold -= def.cost;
  state.items.push(itemId);
  return { ok: true };
}

export function sellPassiveItem(
  state: ParticipantEconomyState,
  itemId: PassiveItemId,
): { ok: boolean; refund: number } {
  const idx = state.items.indexOf(itemId);
  if (idx === -1) return { ok: false, refund: 0 };
  const refund = Math.floor(PASSIVE_ITEM_CATALOG[itemId].cost * ECONOMY.SELL_REFUND_RATIO);
  state.gold += refund;
  state.items.splice(idx, 1);
  return { ok: true, refund };
}

export function buyConsumable(
  state: ParticipantEconomyState,
  consumableId: ConsumableId,
  roundNumber: number = ECONOMY.CONSUMABLE_UNLOCK_ROUND,
): { ok: boolean; reason?: string } {
  if (roundNumber < ECONOMY.CONSUMABLE_UNLOCK_ROUND) {
    return { ok: false, reason: `消耗品卷轴将在第 ${ECONOMY.CONSUMABLE_UNLOCK_ROUND} 回合开放购买` };
  }
  if (state.consumable === consumableId) return { ok: false, reason: '已持有该卷轴' };
  if (state.consumable !== null) {
    return { ok: false, reason: '同时最多持有 1 个消耗品（可先点击退换/出售）' };
  }
  const def = CONSUMABLE_CATALOG[consumableId];
  if (state.gold < def.cost) return { ok: false, reason: `金币不足（需要 ${def.cost}G）` };
  state.gold -= def.cost;
  state.consumable = consumableId;
  return { ok: true };
}

export function refundConsumable(state: ParticipantEconomyState): number {
  if (!state.consumable) return 0;
  const cost = CONSUMABLE_CATALOG[state.consumable].cost;
  state.gold += cost;
  state.consumable = null;
  return cost;
}

export function sellConsumable(state: ParticipantEconomyState): number {
  if (!state.consumable) return 0;
  const refund = Math.floor(CONSUMABLE_CATALOG[state.consumable].cost * ECONOMY.SELL_REFUND_RATIO);
  state.gold += refund;
  state.consumable = null;
  return refund;
}

export function computeDerivedModifiers(state: ParticipantEconomyState): DerivedCombatModifiers {
  const has = (id: PassiveItemId) => state.items.includes(id);
  return {
    moveSpeedMult: has('swift_boots') ? 1 + ECONOMY.SWIFT_BOOTS_SPEED_BONUS : 1.0,
    iceTurnMult: has('swift_boots') ? ECONOMY.SWIFT_BOOTS_ICE_TURN_MULT : 1.0,
    maxHp: COMBAT.WIZARD_MAX_HP + (has('vital_core') ? ECONOMY.VITAL_CORE_HP_BONUS : 0),
    incomingKbMult: has('stone_greaves') ? ECONOMY.STONE_GREAVES_INCOMING_KB_MULT : 1.0,
    postKbSlowDurationMult: has('stone_greaves') ? ECONOMY.STONE_GREAVES_SLOW_DUR_MULT : 1.0,
    lavaDamageMult: has('molten_cloak') ? ECONOMY.MOLTEN_CLOAK_LAVA_DMG_MULT : 1.0,
    siphonHeal: has('siphon_amulet') ? ECONOMY.SIPHON_AMULET_HEAL : 0,
    cooldownMult: has('arcane_watch') ? ECONOMY.ARCANE_WATCH_CD_MULT : 1.0,
    outgoingKbMult: has('impact_ring') ? ECONOMY.IMPACT_RING_OUTGOING_KB_MULT : 1.0,
    roundStartShieldHp: has('mirror_emblem') ? ECONOMY.MIRROR_EMBLEM_SHIELD_HP : 0,
  };
}

export function settleRoundEconomy(
  state: ParticipantEconomyState,
  completedRound: number,
  params: {
    wonRound: boolean;
    damageDealt: number;
    kills: number;
    lavaExecutions: number;
    firstOut?: boolean;
    /** Only clear the held scroll if it was actually used during the round; unused scrolls persist! */
    consumableUsed?: boolean;
  },
): RoundIncomeBreakdown {
  state.totalDamage += params.damageDealt;
  if (params.wonRound) {
    state.wins += 1;
    state.loseStreak = 0;
  } else {
    state.loseStreak += 1;
  }

  const nextRoundIdx = Math.min(ECONOMY.ROUND_STIPENDS.length - 1, completedRound);
  const stipend = completedRound < ECONOMY.TOTAL_ROUNDS ? ECONOMY.ROUND_STIPENDS[nextRoundIdx] : 0;
  const damageGold = Math.min(
    ECONOMY.DAMAGE_GOLD_CAP,
    Math.floor(Math.max(0, params.damageDealt) / ECONOMY.DAMAGE_PER_GOLD),
  );
  const killGold = Math.min(ECONOMY.KILL_BOUNTY_CAP, Math.max(0, params.kills)) * ECONOMY.KILL_BOUNTY;
  const lavaExecGold = Math.max(0, params.lavaExecutions) * ECONOMY.LAVA_EXECUTION_BONUS;
  const resultGold = params.wonRound
    ? ECONOMY.ROUND_WIN_BONUS
    : state.loseStreak >= 2
      ? ECONOMY.LOSE_STREAK_2_BONUS
      : ECONOMY.LOSE_STREAK_1_BONUS;
  const firstOutGold = params.firstOut && !params.wonRound ? ECONOMY.FIRST_OUT_COMPENSATION : 0;
  const savingsGold = Math.min(
    ECONOMY.SAVINGS_GOLD_CAP,
    Math.floor(state.gold / ECONOMY.SAVINGS_GOLD_STEP),
  );

  const total = stipend + damageGold + killGold + lavaExecGold + resultGold + firstOutGold + savingsGold;
  state.gold += total;
  if (params.consumableUsed) {
    state.consumable = null;
  }

  const breakdown: RoundIncomeBreakdown = {
    roundNumber: completedRound,
    stipend,
    damageGold,
    killGold,
    lavaExecGold,
    resultGold,
    firstOutGold,
    savingsGold,
    total,
    wonRound: params.wonRound,
  };
  state.lastBreakdown = breakdown;
  return breakdown;
}

/**
 * AI Bot Shopper: spends gold intelligently each round respecting 5-school rules,
 * upgrading core skills and filling passive slots. Live bots do not buy scrolls.
 */
export function runBotShopAI(
  state: ParticipantEconomyState,
  difficulty: BotDifficulty,
  roundNumber: number,
  rng: () => number = Math.random,
): void {
  const shuffle = <T>(arr: T[]): T[] => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  // Desired number of configurable skills by round
  const targetSkillCount = Math.min(4, roundNumber <= 1 ? 1 : roundNumber <= 2 ? 2 : roundNumber <= 4 ? 3 : 4);
  const ownedConfigCount = (): number => state.slots.slice(1).filter((s) => s !== null).length;

  // 1. Expand skills toward target count
  let guard = 0;
  while (ownedConfigCount() < targetSkillCount && guard++ < 8) {
    const candidateSchools = shuffle(
      SKILL_SCHOOLS.filter((s) => !getOwnedSkillInSchool(state, s.id)),
    );
    let boughtAny = false;
    for (const school of candidateSchools) {
      const candidates = shuffle([...school.skills]).filter(
        (id) => state.gold >= SKILL_UNLOCK_COSTS[id],
      );
      if (candidates.length > 0) {
        buySkill(state, candidates[0]);
        boughtAny = true;
        break;
      }
    }
    if (!boughtAny) break;
  }

  // 2. Upgrade owned skills (High/Medium prioritize upgrading core skills to Lv.2/Lv.3)
  const wantUpgradeChance = difficulty === 'high' ? 0.85 : difficulty === 'medium' ? 0.65 : 0.45;
  const owned = shuffle(getOwnedSkills(state));
  for (const id of owned) {
    const curLv = getSkillLevel(state, id);
    const cost = getUpgradeCost(curLv);
    if (cost !== null && state.gold >= cost) {
      const shouldUpgrade =
        roundNumber >= 4 || (curLv === 1 && roundNumber >= 2) || rng() < wantUpgradeChance;
      if (shouldUpgrade) {
        upgradeSkill(state, id);
      }
    }
  }

  // 3. Buy passive items (up to 3, unlocked starting Round 3)
  if (roundNumber >= ECONOMY.PASSIVE_ITEM_UNLOCK_ROUND) {
    const preferredItems: PassiveItemId[] =
      difficulty === 'high'
        ? ['swift_boots', 'arcane_watch', 'mirror_emblem', 'stone_greaves', 'vital_core', 'impact_ring', 'siphon_amulet', 'molten_cloak']
        : shuffle(PASSIVE_ITEM_LIST.map((i) => i.id));
    for (const itemId of preferredItems) {
      if (state.items.length >= ECONOMY.MAX_PASSIVE_ITEMS) break;
      if (state.items.includes(itemId)) continue;
      const def = PASSIVE_ITEM_CATALOG[itemId];
      if (state.gold >= def.cost && (roundNumber >= 3 || state.gold >= def.cost + 2 || rng() < 0.65)) {
        buyPassiveItem(state, itemId, roundNumber);
      }
    }
  }

  // 4. If still rich in late rounds, buy remaining skills or upgrades
  if (roundNumber >= 4 && ownedConfigCount() < 4) {
    for (const school of shuffle(SKILL_SCHOOLS)) {
      if (getOwnedSkillInSchool(state, school.id)) continue;
      for (const id of shuffle([...school.skills])) {
        if (state.gold >= SKILL_UNLOCK_COSTS[id]) {
          buySkill(state, id);
          break;
        }
      }
    }
  }
  for (const id of shuffle(getOwnedSkills(state))) {
    const cost = getUpgradeCost(getSkillLevel(state, id));
    if (cost !== null && state.gold >= cost) {
      upgradeSkill(state, id);
    }
  }
  // Bots are intentionally disabled from purchasing round consumables.
}
