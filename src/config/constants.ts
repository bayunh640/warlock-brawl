export type MapId = 'map0' | 'map1' | 'map2' | 'map3' | 'map4' | 'map5';

export type SkillSchoolId = 'fire' | 'arcane' | 'frost' | 'death' | 'guard';

export type SkillId =
  | 'fireball'
  | 'barrage'
  | 'giant_fireball'
  | 'meteor'
  | 'ricochet'
  | 'arcane_collapse'
  | 'homing'
  | 'ice_bolt'
  | 'ice_armor'
  | 'blizzard'
  | 'death_coil'
  | 'raise_skeleton'
  | 'crypt_swarm'
  | 'blink'
  | 'swap'
  | 'reflect';

export type ConfigurableSkillId = Exclude<SkillId, 'fireball'>;

export type ProjectileKind =
  | 'fireball'
  | 'barrage_extra'
  | 'giant_fireball'
  | 'ricochet'
  | 'swap_orb'
  | 'blackhole_orb'
  | 'homing_bolt'
  | 'death_coil'
  | 'ice_bolt';

export interface SkillSchoolDefinition {
  id: SkillSchoolId;
  name: string;
  accentHex: string;
  skills: [ConfigurableSkillId, ConfigurableSkillId, ConfigurableSkillId];
}

export interface SkillDefinition {
  id: SkillId;
  school: SkillSchoolId | 'core';
  name: string;
  cooldown: number;
  summary: string;
  badgeText: string;
  themeClass: string;
}

export const PHYSICS = {
  /** Fixed simulation step: 60Hz */
  FIXED_DT: 1 / 60,
  /** Clamp frame delta to avoid spiral of death on tab switch */
  MAX_FRAME_DT: 0.1,

  /** Circular arena dimensions (outer wall R=26u, initial safe island R=18u -> 8u wide lava sea) */
  ARENA_RADIUS: 26,
  ARENA_SIZE: 52,
  ARENA_HALF_SIZE: 26,
  ARENA_AREA: Math.PI * 26 * 26,
  /** 1 tactical grid cell = 2.0 world units */
  GRID_CELL_SIZE: 2.0,

  /** Active movement speed (units/sec) */
  MOVE_SPEED: 8,
  /** Smooth acceleration/deceleration response time (~0.08s) */
  INPUT_ACCEL_TIME: 0.08,

  /** Instantaneous impulse added to knockback velocity on projectile hit (~6.0u displacement at full HP) */
  KNOCKBACK_FORCE: 37,
  /** Exponential ground damping base per second (~0.91s stop, ~6.0u base displacement) */
  KNOCKBACK_DAMPING: 0.0015,
  /** Knockback speed below this threshold snaps to 0 */
  KNOCKBACK_STOP_EPSILON: 0.1,
  /** Low-HP knockback amplification (Smash-style): up to +54% extra knockback as HP approaches 0 (~67% of 80%) */
  LOW_HP_KNOCKBACK_MAX_BONUS: 0.54,

  /** Post-knockback slow penalty: 50% linearly decaying to 0% over 1.0s */
  POST_KNOCKBACK_SLOW_PENALTY: 0.5,
  POST_KNOCKBACK_SLOW_DURATION: 1.0,

  /** Ice surface physics (Map 3) */
  ICE_FORCE_MULTIPLIER: 2.0,
  ICE_TURN_TIME: 0.25,
  ICE_SLIDE_DAMPING: 0.14,

  /** Hitstop freeze durations (40~60ms) */
  HITSTOP_REFLECT_SEC: 0.048,
  HITSTOP_KILL_SEC: 0.058,

  /** XZ circle collider radii */
  WIZARD_RADIUS: 0.7,
  FIREBALL_RADIUS: 0.35,
  SKELETON_RADIUS: 0.52,
} as const;

export const COMBAT = {
  WIZARD_MAX_HP: 100,

  /** Fixed Core Skill: Fireball (0.8x direct dmg -> 8) */
  FIREBALL_SPEED: 20,
  FIREBALL_COOLDOWN: 2.25,
  FIREBALL_DAMAGE: 8,
  FIREBALL_TERRAIN_DAMAGE: 1,
  FIREBALL_MAX_LIFETIME: 3.0,
  FIREBALL_SPAWN_OFFSET: 1.05,
  FIREBALL_SPAWN_HEIGHT: 1.15,

  /** Fire School */
  BARRAGE_COOLDOWN: 11.0,
  BARRAGE_EXTRA_COUNT: 2,
  /** Tiered 3-orb damage (6.4 / 5.6 / 4.8) & speeds (8 / 9 / 10 cells/s = 16 / 18 / 20 u/s) */
  BARRAGE_DAMAGES: [6.4, 5.6, 4.8] as readonly [number, number, number],
  BARRAGE_SPEEDS: [16, 18, 20] as readonly [number, number, number],
  BARRAGE_EXTRA_DAMAGE: 5.6,
  BARRAGE_SPREAD_DEG: 27.5,

  GIANT_FIREBALL_COOLDOWN: 12.0,
  GIANT_FIREBALL_DAMAGE: 12.8,
  GIANT_FIREBALL_KNOCKBACK: 42,
  /** Each normal projectile absorbed reduces remaining damage by 1 and knockback by ~0.7u (4.3 force) */
  GIANT_FIREBALL_ABSORB_DAMAGE_DECAY: 1.0,
  GIANT_FIREBALL_ABSORB_KB_DECAY: 4.3,
  GIANT_FIREBALL_TERRAIN_DAMAGE: 3,
  GIANT_FIREBALL_RADIUS: PHYSICS.FIREBALL_RADIUS * 3, // 1.05
  /** 8.5 cells/s = 17.0 u/s */
  GIANT_FIREBALL_SPEED: 8.5 * PHYSICS.GRID_CELL_SIZE,
  GIANT_FIREBALL_SPAWN_OFFSET: 1.7,
  GIANT_FIREBALL_MAX_LIFETIME: 4.0,

  METEOR_COOLDOWN: 12.0,
  METEOR_DELAY_SEC: 1.0,
  /** 6 grid cells cast range = 12.0 units */
  METEOR_CAST_RANGE: 6 * PHYSICS.GRID_CELL_SIZE,
  /** 2.6 grid cells blast radius = 5.2 units */
  METEOR_RADIUS: 2.6 * PHYSICS.GRID_CELL_SIZE,
  METEOR_DAMAGE: 15,
  /** ~9.0u base displacement at full HP (55.5 / 6.161) */
  METEOR_KNOCKBACK: 55.5,
  METEOR_TERRAIN_DAMAGE: 3,

  /** Arcane School */
  RICOCHET_COOLDOWN: 6.5,
  RICOCHET_BASE_DAMAGE: 6,
  RICOCHET_BOUNCED_DAMAGE: 13,
  RICOCHET_TERRAIN_DAMAGE: 0,
  RICOCHET_RADIUS: PHYSICS.FIREBALL_RADIUS,
  RICOCHET_SPEED: 23,
  RICOCHET_MAX_BOUNCES: 4,
  RICOCHET_MAX_LIFETIME: 3.6,

  ARCANE_COLLAPSE_COOLDOWN: 10.0,
  /** 9 cells/s = 18.0 u/s */
  ARCANE_COLLAPSE_ORB_SPEED: 9.0 * PHYSICS.GRID_CELL_SIZE,
  /** Max travel 7 cells = 14.0u */
  ARCANE_COLLAPSE_MAX_DISTANCE: 7.0 * PHYSICS.GRID_CELL_SIZE,
  ARCANE_COLLAPSE_ORB_RADIUS: 0.48,
  /** Phase 1: 0.7s inward suction (3.5 cells = 7.0u, 35% slow, zero self-effect) */
  ARCANE_COLLAPSE_PULL_SEC: 0.7,
  ARCANE_COLLAPSE_PULL_RADIUS: 3.5 * PHYSICS.GRID_CELL_SIZE,
  ARCANE_COLLAPSE_PULL_FORCE: 3.6,
  ARCANE_COLLAPSE_PULL_SLOW: 0.35,
  /** Phase 2: 0.5s charge -> erupts in 2.5 cells (5.0u) for 9.6 DMG + 28.5 radial KB + 2 terrain DMG */
  ARCANE_COLLAPSE_DETONATE_DELAY_SEC: 0.5,
  ARCANE_COLLAPSE_BLAST_RADIUS: 2.5 * PHYSICS.GRID_CELL_SIZE,
  ARCANE_COLLAPSE_DAMAGE: 9.6,
  ARCANE_COLLAPSE_KNOCKBACK: 28.5,
  ARCANE_COLLAPSE_TERRAIN_DAMAGE: 2,
  /** Kept for legacy BlackHoleField helper reference */
  BLACKHOLE_SLOW_PENALTY: 0.35,

  HOMING_COOLDOWN: 13.5,
  HOMING_DAMAGE: 4,
  /** Reduced by 0.3u vs 13.5 -> 11.65 (~1.89u base displacement) */
  HOMING_KNOCKBACK: 11.65,
  /** Starts at 6.75 cells/s (13.5 u/s), accelerates up to 12 cells/s (24.0 u/s), max range 12 cells (24.0u) */
  HOMING_SPEED: 13.5,
  HOMING_MAX_SPEED: 24.0,
  HOMING_ACCEL_PER_SEC: 7.0,
  HOMING_MAX_DISTANCE: 12 * PHYSICS.GRID_CELL_SIZE,
  HOMING_RADIUS: 0.36,
  HOMING_TURN_RATE: 7.5,
  HOMING_MAX_LIFETIME: 6.5,

  /** Frost School */
  ICE_BOLT_COOLDOWN: 4.25,
  ICE_BOLT_DAMAGE: 8,
  ICE_BOLT_SLOW_PER_STACK: 0.1,
  ICE_BOLT_SLOW_DURATION: 3.0,
  ICE_BOLT_MAX_STACKS: 6,

  ICE_ARMOR_COOLDOWN: 12.5,
  ICE_ARMOR_DURATION: 6.5,
  /** Reduces incoming spell damage by 30% (takes 70%) */
  ICE_ARMOR_DAMAGE_MULT: 0.7,
  /** Reduces incoming knockback by 50% (takes 50%) */
  ICE_ARMOR_KNOCKBACK_MULT: 0.5,
  /** Frostbite thorns: spell attackers are chilled by 10% for 3s */
  ICE_ARMOR_RETALIATE_SLOW: 0.1,

  BLIZZARD_COOLDOWN: 12.0,
  /** 5 grid cells cast range = 10.0 units */
  BLIZZARD_CAST_RANGE: 5 * PHYSICS.GRID_CELL_SIZE,
  BLIZZARD_DELAY_SEC: 0.6,
  BLIZZARD_DURATION_SEC: 4.0,
  /** 2.5 grid cells radius = 5.0 units */
  BLIZZARD_RADIUS: 2.5 * PHYSICS.GRID_CELL_SIZE,
  BLIZZARD_DPS: 5,
  /** Escalating slow: +10% every 0.15s inside active storm, capped at 60% */
  BLIZZARD_SLOW_STEP: 0.1,
  BLIZZARD_SLOW_INTERVAL: 0.15,
  BLIZZARD_MAX_SLOW: 0.6,

  /** Death School */
  DEATH_COIL_COOLDOWN: 12.0,
  /** Launches at 11.5 cells/s (23.0 u/s); ignores terrain; after 8 cells turns at 9 cells/s for max 6 cells (12u) */
  DEATH_COIL_SPEED: 11.5 * PHYSICS.GRID_CELL_SIZE,
  DEATH_COIL_TURN_DISTANCE: 8 * PHYSICS.GRID_CELL_SIZE,
  DEATH_COIL_TURNED_SPEED: 9.0 * PHYSICS.GRID_CELL_SIZE,
  DEATH_COIL_POST_TURN_MAX_DISTANCE: 6 * PHYSICS.GRID_CELL_SIZE,
  /** Returning heal orb flies back to caster at 12.5 cells/s (25.0 u/s) */
  DEATH_COIL_HEAL_RETURN_SPEED: 12.5 * PHYSICS.GRID_CELL_SIZE,
  DEATH_COIL_DAMAGE: 6,
  DEATH_COIL_HEAL: 6,
  DEATH_COIL_RADIUS: 0.4,
  DEATH_COIL_MAX_LIFETIME: 4.2,

  RAISE_SKELETON_COOLDOWN: 14.5,
  /** Summons 1 Mage + 1 Warrior at random positions within 1.5 grid cells (3.0u) */
  SKELETON_SPAWN_RADIUS: 1.5 * PHYSICS.GRID_CELL_SIZE,
  SKELETON_MIN_SPAWN_RADIUS: 0.7 * PHYSICS.GRID_CELL_SIZE,
  SKELETON_MAGE_HP: 8,
  SKELETON_WARRIOR_HP: 16,
  SKELETON_DURATION: 10.0,
  SKELETON_FIRE_INTERVAL: 3.0,
  SKELETON_AIM_SPREAD_DEG: 15,
  SKELETON_ICE_BOLT_CHANCE: 0.15,
  /** Skeleton Warrior pulls all enemy projectiles within 1 grid cell (2.0u) */
  SKELETON_WARRIOR_ATTRACT_RADIUS: 1.0 * PHYSICS.GRID_CELL_SIZE,

  CRYPT_SWARM_COOLDOWN: 11.0,
  /** 10.0 u/s = 5 格/s */
  CRYPT_SWARM_SPEED: 5 * PHYSICS.GRID_CELL_SIZE,
  /** Advances 4 grid cells = 8.0 units */
  CRYPT_SWARM_RANGE: 4 * PHYSICS.GRID_CELL_SIZE,
  CRYPT_SWARM_DAMAGE: 10,
  /** Knockback removed (0 knockback) */
  CRYPT_SWARM_KNOCKBACK: 0,
  /** Total cone angle = 35° (half-angle = 17.5°) */
  CRYPT_SWARM_HALF_ANGLE_RAD: (17.5 * Math.PI) / 180,

  /** Guard School */
  BLINK_COOLDOWN: 10.5,
  BLINK_DISTANCE: 3 * PHYSICS.GRID_CELL_SIZE, // 6.0
  BLINK_INVULN_SEC: 0.35,
  BLINK_HASTE_SEC: 1.0,
  BLINK_HASTE_BONUS: 0.2,

  SWAP_COOLDOWN: 9.0,
  /** 8.0 cells/s = 16.0 u/s */
  SWAP_SPEED: 8.0 * PHYSICS.GRID_CELL_SIZE,
  SWAP_MAX_DISTANCE: 5 * PHYSICS.GRID_CELL_SIZE, // 10.0
  SWAP_RADIUS: 0.42,
  SWAP_RECAST_MIN_AGE_SEC: 0.06,
  SWAP_HIT_DAMAGE: 0,
  SWAP_MISS_SHIELD_HP: 0,
  SWAP_MISS_SHIELD_DURATION: 3.0,
  /** Per-level (Lv.1 / Lv.2 / Lv.3) hit damage & miss shield HP for Position Swap */
  SWAP_HIT_DAMAGE_BY_LEVEL: [0, 3, 6] as readonly [number, number, number],
  SWAP_MISS_SHIELD_HP_BY_LEVEL: [0, 3, 6] as readonly [number, number, number],

  REFLECT_COOLDOWN: 13.5,
  REFLECT_DURATION: 0.5,
  REFLECT_SPEED_MULTIPLIER: 1.2,
  REFLECT_DAMAGE_MULTIPLIER: 0.8,
} as const;

export const SKILL_SCHOOLS: SkillSchoolDefinition[] = [
  {
    id: 'fire',
    name: '火焰',
    accentHex: '#f97316',
    skills: ['barrage', 'giant_fireball', 'meteor'],
  },
  {
    id: 'arcane',
    name: '奥术',
    accentHex: '#a855f7',
    skills: ['ricochet', 'arcane_collapse', 'homing'],
  },
  {
    id: 'frost',
    name: '冰霜',
    accentHex: '#38bdf8',
    skills: ['ice_bolt', 'ice_armor', 'blizzard'],
  },
  {
    id: 'death',
    name: '死亡',
    accentHex: '#22c55e',
    skills: ['death_coil', 'raise_skeleton', 'crypt_swarm'],
  },
  {
    id: 'guard',
    name: '护卫',
    accentHex: '#eab308',
    skills: ['blink', 'swap', 'reflect'],
  },
];

export const SKILL_CATALOG: Record<SkillId, SkillDefinition> = {
  fireball: {
    id: 'fireball',
    school: 'core',
    name: '火球术',
    cooldown: COMBAT.FIREBALL_COOLDOWN,
    summary: '弹道 10 格/s，造成 8 点伤害并强力击退约 6u（残血击退至高 +54%）',
    badgeText: '8伤·6u推 · 2.25s',
    themeClass: 'fireball',
  },
  // Fire School
  barrage: {
    id: 'barrage',
    school: 'fire',
    name: '火球连发',
    cooldown: COMBAT.BARRAGE_COOLDOWN,
    summary: '固定 1 颗 + ±27.5° 随机 2 颗火球，伤害 6.4/5.6/4.8、弹速 8/9/10 格/s',
    badgeText: '6.4/5.6/4.8伤 · 11s',
    themeClass: 'barrage',
  },
  giant_fireball: {
    id: 'giant_fireball',
    school: 'fire',
    name: '大火球',
    cooldown: COMBAT.GIANT_FIREBALL_COOLDOWN,
    summary: '3 倍体积，8.5 格/s，12.8 伤与重炮击退(6.8u)，吞普通弹道(每吞1颗伤-1、击退-0.7u)，3 格地形伤',
    badgeText: '12.8伤·吞弹衰减 · 12s',
    themeClass: 'giant',
  },
  meteor: {
    id: 'meteor',
    school: 'fire',
    name: '陨石术',
    cooldown: COMBAT.METEOR_COOLDOWN,
    summary: '施法 6 格，1s 延迟后砸落陨石（半径 2.6 格），造成 15 伤害与 9u 超强击飞',
    badgeText: '15伤·9u飞 · 12s',
    themeClass: 'flamewalk',
  },
  // Arcane School
  ricochet: {
    id: 'ricochet',
    school: 'arcane',
    name: '折射弹',
    cooldown: COMBAT.RICOCHET_COOLDOWN,
    summary: '弹道 11.5 格/s，命中地形/角色及首次触碰地图边界均可反弹，6 伤→弹射后 13 伤',
    badgeText: '6→13伤 · 6.5s',
    themeClass: 'ricochet',
  },
  arcane_collapse: {
    id: 'arcane_collapse',
    school: 'arcane',
    name: '奥术坍缩',
    cooldown: COMBAT.ARCANE_COLLAPSE_COOLDOWN,
    summary: '9 格/s 飞 7 格(撞火球即触发)：先 0.7s 牵引 3.5 格内敌人(35%缓)，再 0.5s 蓄力于 2.5 格爆裂 9.6 伤与强击退',
    badgeText: '9.6伤·先吸后炸 · 10s',
    themeClass: 'blackhole',
  },
  homing: {
    id: 'homing',
    school: 'arcane',
    name: '追踪弹',
    cooldown: COMBAT.HOMING_COOLDOWN,
    summary: '初始 6.75 格/s 随飞行加速至 12 格/s，最远飞行 12 格，绕障锁定最近敌人，造成 4 伤与 1.9u 击退',
    badgeText: '4伤·12格追踪 · 13.5s',
    themeClass: 'homing',
  },
  // Frost School
  ice_bolt: {
    id: 'ice_bolt',
    school: 'frost',
    name: '冰锥术',
    cooldown: COMBAT.ICE_BOLT_COOLDOWN,
    summary: '发射极寒冰锥（10 格/s），造成 8 点伤害并击退，命中附加 10% 减速持续 3s（可叠加）',
    badgeText: '8伤·叠缓 · 4.25s',
    themeClass: 'frost',
  },
  ice_armor: {
    id: 'ice_armor',
    school: 'frost',
    name: '冰甲术',
    cooldown: COMBAT.ICE_ARMOR_COOLDOWN,
    summary: '持续 6.5s：法术伤害 -30%、击退 -50%，受法术伤害时反向降低来源 10% 移速',
    badgeText: '减伤反缓 · 12.5s',
    themeClass: 'frost',
  },
  blizzard: {
    id: 'blizzard',
    school: 'frost',
    name: '暴风雪',
    cooldown: COMBAT.BLIZZARD_COOLDOWN,
    summary: '施法 5 格，0.6s 预警后持续 4s：半径 2.5 格内每秒 5 伤，每 0.15s 减速 10%（上限 60%）',
    badgeText: '5/s·0.6s · 12s',
    themeClass: 'frost',
  },
  // Death School
  death_coil: {
    id: 'death_coil',
    school: 'death',
    name: '死亡缠绕',
    cooldown: COMBAT.DEATH_COIL_COOLDOWN,
    summary: '11.5 格/s 穿障飞 8 格后以 9 格/s 转向追 6 格，6 伤无击退，命中后魂球 12.5 格/s 飞回治 6 血',
    badgeText: '6伤+飞回6治',
    themeClass: 'deathcoil',
  },
  raise_skeleton: {
    id: 'raise_skeleton',
    school: 'death',
    name: '唤尸术',
    cooldown: COMBAT.RAISE_SKELETON_COOLDOWN,
    summary: '周围 1.5 格随机召唤 8 血法师(3s 朝敌±15°射火球/15%冰锥)与 16 血战士(吸 1 格内弹道)，持续 10s',
    badgeText: '双骷髅 · 14.5s',
    themeClass: 'deathcoil',
  },
  crypt_swarm: {
    id: 'crypt_swarm',
    school: 'death',
    name: '地穴虫群',
    cooldown: COMBAT.CRYPT_SWARM_COOLDOWN,
    summary: '波速 5 格/s、35° 锥形推进 4 格，造成 10 点伤害（无击退）',
    badgeText: '10伤·4格 · 11s',
    themeClass: 'deathcoil',
  },
  // Guard School
  blink: {
    id: 'blink',
    school: 'guard',
    name: '闪现',
    cooldown: COMBAT.BLINK_COOLDOWN,
    summary: '无弹道瞬发，立即瞬移 3 格，闪现后 0.35s 免疫伤害与击退，并获得 1s +20% 移速爆发',
    badgeText: '0.35s无敌+加速 · 10.5s',
    themeClass: 'blink',
  },
  swap: {
    id: 'swap',
    school: 'guard',
    name: '移形换位',
    cooldown: COMBAT.SWAP_COOLDOWN,
    summary: '8 格/s，命中角色或建筑互换位置；飞行中可再按提前瞬移（Lv.2/3 附加 3/6 点命中伤或 3s 霸体护盾）',
    badgeText: '二段瞬移 · Lv2/3+3/6 · 9s',
    themeClass: 'swap',
  },
  reflect: {
    id: 'reflect',
    school: 'guard',
    name: '法术反制',
    cooldown: COMBAT.REFLECT_COOLDOWN,
    summary: '0.5s 护盾，以原方向 1.2× 弹道速度反弹来袭法术，反弹伤害为原伤害的 80%',
    badgeText: '0.5s·80% · 13.5s',
    themeClass: 'reflect',
  },
};

export const CONFIGURABLE_SKILL_IDS: ConfigurableSkillId[] = SKILL_SCHOOLS.flatMap(
  (school) => [...school.skills],
);

/** Valid 4-school default loadout: Fire + Arcane + Frost + Guard (1 per school) */
export const DEFAULT_LOADOUT: [
  ConfigurableSkillId,
  ConfigurableSkillId,
  ConfigurableSkillId,
  ConfigurableSkillId,
] = ['giant_fireball', 'arcane_collapse', 'ice_bolt', 'reflect'];

export const SHRINK_ZONE = {
  INTERVAL_SEC: 20.0,
  KEEP_RATIO: 0.75,
  /** Stage 0: Arena R=26u with 8u outer lava sea (safe R=18u); Stage 1 (15s)->14u; Stage 2 (30s)->8.5u; Stage 3/4 (+10s each, -25%); Stage 5+ continuous */
  INITIAL_LAVA_RING_WIDTH: 8.0,
  INITIAL_SAFE_RADIUS: 18.0,
  STAGE1_RADIUS: 14.0,
  STAGE2_RADIUS: 8.5,
  EARLY_INTERVAL_SEC: 15.0,
  LATE_INTERVAL_SEC: 10.0,
  TRANSITION_SEC: 2.0,
  INITIAL_DAMAGE_PER_SEC: 4,
  CONTINUOUS_START_STAGE: 5,
  CONTINUOUS_SHRINK_SPEED: 0.28,
  CONTINUOUS_DPS_PER_SEC: 1.0,
} as const;

export const MAP1_TREES = {
  MAX_HP: 3,
  MAX_AREA_RATIO: 0.3,
  MIN_COUNT: 14,
  MAX_COUNT: 22,
  MIN_COLLIDER_RADIUS: 0.9,
  MAX_COLLIDER_RADIUS: 1.25,
  CANOPY_RADIUS_MULTIPLIER: 1.45,
  SPAWN_CLEARANCE: 3.4,
  TREE_GAP: 1.4,
  BORDER_MARGIN: 1.8,
} as const;

export const MAP2_PILLARS = {
  COUNT: 10,
  MAX_HP: 10,
  RADIUS: 1.0,
  HEIGHT: 4.5,
  FALL_DURATION: 0.48,
  FALL_LENGTH: 4.6,
  FALL_DAMAGE: 20,
  FALL_KNOCKBACK: 30,
  SPAWN_CLEARANCE: 3.5,
  PILLAR_GAP: 2.1,
  BORDER_MARGIN: 2.2,
} as const;

export const MAP3_SNOW = {
  TREE_COUNT: 15,
  ICE_PATCH_COUNT: 5,
  ICE_MIN_HALF: 2.3,
  ICE_MAX_HALF: 4.0,
  ICE_GAP: 1.0,
  BORDER_MARGIN: 2.0,
} as const;

export const MAP4_DESERT = {
  QUICKSAND_COUNT: 4,
  QUICKSAND_MIN_RADIUS: 2.8,
  QUICKSAND_MAX_RADIUS: 3.9,
  QUICKSAND_SLOW_PENALTY: 0.35,
  QUICKSAND_PULL_FORCE: 1.6,
  /** Quicksand cushions impacts: incoming knockback reduced by 35% (takes 65%) */
  QUICKSAND_KNOCKBACK_MULT: 0.65,
  OBELISK_COUNT: 8,
  OBELISK_HP: 5,
  OBELISK_RADIUS: 0.95,
  BORDER_MARGIN: 2.2,
} as const;

export const MAP5_ARCANE = {
  PORTAL_PAIR_COUNT: 2,
  PORTAL_RADIUS: 1.55,
  PORTAL_WIZARD_COOLDOWN: 2.5,
  PORTAL_MIN_PAIR_DIST: 13.0,
  CRYSTAL_COUNT: 6,
  CRYSTAL_HP: 4,
  CRYSTAL_RADIUS: 0.95,
  CRYSTAL_BLAST_RADIUS: 3.8,
  CRYSTAL_BLAST_DAMAGE: 6,
  CRYSTAL_BLAST_KNOCKBACK: 20,
  BORDER_MARGIN: 2.4,
} as const;

export const SPAWNS = {
  PLAYER: { x: 0, z: 10.5 },
  BOT: { x: 0, z: -10.5 },
  BOTS: [
    { x: 0, z: -10.5 },
    { x: -10.5, z: 0 },
    { x: 10.5, z: 0 },
  ],
} as const;

export type HeroId = 'neon_cat' | 'deepseek_chan' | 'claude_chan' | 'gpt_chan';

export interface HeroDefinition {
  id: HeroId;
  name: string;
  title: string;
  tagColor: string;
  portraitUrl: string;
  gltfTintHex?: number;
  palette: {
    robe: number;
    robeAccent: number;
    hat: number;
    crystal: number;
    ring: number;
  };
}

export const HERO_LIST: readonly HeroDefinition[] = [
  {
    id: 'neon_cat',
    name: 'Gemini 娘',
    title: '星穹猫耳女巫',
    tagColor: '#c084fc',
    portraitUrl: './portraits/gemini_chan.webp',
    palette: {
      robe: 0x2c325e,
      robeAccent: 0xf2cb74,
      hat: 0x262a4e,
      crystal: 0xc084fc,
      ring: 0xc084fc,
    },
  },
  {
    id: 'deepseek_chan',
    name: 'DeepSeek 娘',
    title: '深海航海旅法师',
    tagColor: '#38bdf8',
    portraitUrl: './portraits/deepseek_chan.webp',
    gltfTintHex: 0xbfe6ff,
    palette: {
      robe: 0x1f294a,
      robeAccent: 0xc89f5d,
      hat: 0x1f294a,
      crystal: 0x7cf2ff,
      ring: 0x0ea5e9,
    },
  },
  {
    id: 'claude_chan',
    name: 'Claude 娘',
    title: '太阳修道院大法师',
    tagColor: '#fb923c',
    portraitUrl: './portraits/claude_chan.webp',
    gltfTintHex: 0xfad8b6,
    palette: {
      robe: 0x2a221e,
      robeAccent: 0xd6a556,
      hat: 0x2a221e,
      crystal: 0xffb84d,
      ring: 0xf97316,
    },
  },
  {
    id: 'gpt_chan',
    name: 'GPT 娘',
    title: '白银圣殿龙裔魔导',
    tagColor: '#e2e8f0',
    portraitUrl: './portraits/gpt_chan.webp',
    gltfTintHex: 0xe6e4f7,
    palette: {
      robe: 0xefeff6,
      robeAccent: 0x9ea0b8,
      hat: 0xefeff6,
      crystal: 0xa8e0ff,
      ring: 0xe2e8f0,
    },
  },
] as const;

export const HERO_CATALOG: Record<HeroId, HeroDefinition> = Object.fromEntries(
  HERO_LIST.map((h) => [h.id, h]),
) as Record<HeroId, HeroDefinition>;

export function getMatchHeroRoster(selectedHero: HeroId): {
  playerHero: HeroDefinition;
  botHeroes: HeroDefinition[];
} {
  const playerHero = HERO_CATALOG[selectedHero] ?? HERO_LIST[0];
  const botHeroes = HERO_LIST.filter((h) => h.id !== playerHero.id);
  return { playerHero, botHeroes };
}

export const VISUALS = {
  DEFAULT_WIZARD_GLTF_URL: './models/wizard.glb',

  CAMERA_OFFSET_Y: 21.5,
  CAMERA_OFFSET_Z: 21.0,
  CAMERA_FOLLOW_FACTOR: 0.55,
  CAMERA_SMOOTH_SPEED: 7.5,
  CAMERA_SHAKE_DECAY: 14,

  PLAYER_COLORS: HERO_CATALOG.neon_cat.palette,
  BOT_COLORS: HERO_CATALOG.deepseek_chan.palette,
  BOT_ROSTER: [
    {
      id: 'bot-deepseek',
      heroId: 'deepseek_chan' as HeroId,
      label: 'DeepSeek 娘',
      gltfTintHex: HERO_CATALOG.deepseek_chan.gltfTintHex,
      palette: HERO_CATALOG.deepseek_chan.palette,
    },
    {
      id: 'bot-claude',
      heroId: 'claude_chan' as HeroId,
      label: 'Claude 娘',
      gltfTintHex: HERO_CATALOG.claude_chan.gltfTintHex,
      palette: HERO_CATALOG.claude_chan.palette,
    },
    {
      id: 'bot-gpt',
      heroId: 'gpt_chan' as HeroId,
      label: 'GPT 娘',
      gltfTintHex: HERO_CATALOG.gpt_chan.gltfTintHex,
      palette: HERO_CATALOG.gpt_chan.palette,
    },
  ] as const,
  PLAYER_FIREBALL_COLORS: {
    core: 0xfff3b0,
    outer: 0xff6b1a,
    light: 0xff8c2b,
    spark: 0xffa62b,
  },
  BARRAGE_EXTRA_COLORS: {
    core: 0xfef9c3,
    outer: 0xf59e0b,
    light: 0xfbbf24,
    spark: 0xfde047,
  },
  GIANT_FIREBALL_COLORS: {
    core: 0xffffff,
    outer: 0xef4444,
    light: 0xff4500,
    spark: 0xff7a18,
  },
  RICOCHET_COLORS: {
    core: 0xe0f2fe,
    outer: 0x06b6d4,
    light: 0x22d3ee,
    spark: 0x67e8f9,
  },
  RICOCHET_EMPOWERED_COLORS: {
    core: 0xffffff,
    outer: 0xfacc15,
    light: 0xfde047,
    spark: 0x38bdf8,
  },
  SWAP_ORB_COLORS: {
    core: 0xecfdf5,
    outer: 0x10b981,
    light: 0x34d399,
    spark: 0xfde047,
  },
  BLACKHOLE_ORB_COLORS: {
    core: 0x1e1b4b,
    outer: 0x7c3aed,
    light: 0xa855f7,
    spark: 0xc084fc,
  },
  HOMING_BOLT_COLORS: {
    core: 0xf0fdf4,
    outer: 0x14b8a6,
    light: 0x2dd4bf,
    spark: 0x5eead4,
  },
  DEATH_COIL_COLORS: {
    core: 0x052e16,
    outer: 0x22c55e,
    light: 0x4ade80,
    spark: 0x86efac,
  },
  ICE_BOLT_COLORS: {
    core: 0xf0f9ff,
    outer: 0x38bdf8,
    light: 0x7dd3fc,
    spark: 0xbae6fd,
  },
  ENEMY_FIREBALL_COLORS: {
    core: 0xfce7f3,
    outer: 0xd946ef,
    light: 0xe879f9,
    spark: 0xf43f5e,
  },
} as const;
