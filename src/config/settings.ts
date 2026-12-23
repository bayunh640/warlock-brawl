import type { BotDifficulty } from '../ai/BotController.ts';
import {
  CONFIGURABLE_SKILL_IDS,
  DEFAULT_LOADOUT,
  HERO_LIST,
  SKILL_CATALOG,
  type ConfigurableSkillId,
  type HeroId,
  type MapId,
} from './constants.ts';

export type BindAction =
  | 'moveUp'
  | 'moveDown'
  | 'moveLeft'
  | 'moveRight'
  | 'slot0'
  | 'slot1'
  | 'slot2'
  | 'slot3'
  | 'slot4'
  | 'consumable';

export type KeybindMap = Record<BindAction, string>;

export type CharacterVisualStyle = 'voxel' | 'glb';

export interface PersistedSettings {
  loadout: [
    ConfigurableSkillId,
    ConfigurableSkillId,
    ConfigurableSkillId,
    ConfigurableSkillId,
  ];
  keybinds: KeybindMap;
  muted: boolean;
  selectedMap: MapId;
  botDifficulty: BotDifficulty;
  bloomEnabled: boolean;
  shadowsEnabled: boolean;
  characterStyle: CharacterVisualStyle;
  selectedHero: HeroId;
}

export const DEFAULT_KEYBINDS: KeybindMap = {
  moveUp: 'KeyW',
  moveDown: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  slot0: 'Mouse0',
  slot1: 'KeyQ',
  slot2: 'KeyE',
  slot3: 'Mouse2',
  slot4: 'KeyF',
  consumable: 'Space',
};

export const KEYBIND_LABELS: Record<BindAction, string> = {
  moveUp: '向上移动',
  moveDown: '向下移动',
  moveLeft: '向左移动',
  moveRight: '向右移动',
  slot0: '技能栏 1（火球术）',
  slot1: '技能栏 2（自选 1）',
  slot2: '技能栏 3（自选 2）',
  slot3: '技能栏 4（自选 3）',
  slot4: '技能栏 5（自选 4）',
  consumable: '消耗品卷轴（主动释放）',
};

const STORAGE_KEY = 'warlock_brawl_settings_v1';

export function formatKeyCode(code: string): string {
  if (code === 'Mouse0') return 'LMB';
  if (code === 'Mouse2') return 'RMB';
  if (code === 'Mouse1') return 'MMB';
  if (code === 'Space') return 'SPACE';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'SHIFT';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code.toUpperCase();
}

/**
 * Validates that a 4-skill loadout contains 4 valid configurable skills with AT MOST 1 skill per school.
 */
export function isValidSchoolLoadout(loadout: unknown): loadout is PersistedSettings['loadout'] {
  if (!Array.isArray(loadout) || loadout.length !== 4) return false;
  const schools = new Set<string>();
  for (const id of loadout) {
    if (!CONFIGURABLE_SKILL_IDS.includes(id as ConfigurableSkillId)) return false;
    const school = SKILL_CATALOG[id as ConfigurableSkillId].school;
    if (schools.has(school)) return false;
    schools.add(school);
  }
  return new Set(loadout).size === 4;
}

export function loadPersistedSettings(): PersistedSettings {
  const fallback: PersistedSettings = {
    loadout: [...DEFAULT_LOADOUT],
    keybinds: { ...DEFAULT_KEYBINDS },
    muted: false,
    selectedMap: 'map0',
    botDifficulty: 'low',
    bloomEnabled: true,
    shadowsEnabled: true,
    characterStyle: 'voxel',
    selectedHero: 'neon_cat',
  };

  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedSettings>;

    // Migrate legacy flame_walk -> meteor & blackhole -> arcane_collapse
    let loadout = fallback.loadout;
    if (Array.isArray(parsed.loadout)) {
      const migrated = parsed.loadout.map((id) => {
        if ((id as string) === 'flame_walk') return 'meteor';
        if ((id as string) === 'blackhole') return 'arcane_collapse';
        return id;
      });
      if (isValidSchoolLoadout(migrated)) {
        loadout = migrated;
      }
    }

    const keybinds: KeybindMap = { ...DEFAULT_KEYBINDS };
    if (parsed.keybinds && typeof parsed.keybinds === 'object') {
      for (const action of Object.keys(DEFAULT_KEYBINDS) as BindAction[]) {
        const val = parsed.keybinds[action];
        if (typeof val === 'string' && val.length > 0) {
          keybinds[action] = val;
        }
      }
    }

    const validMaps: MapId[] = ['map0', 'map1', 'map2', 'map3', 'map4', 'map5'];
    const selectedMap = validMaps.includes(parsed.selectedMap as MapId)
      ? (parsed.selectedMap as MapId)
      : 'map0';

    const validDiffs: BotDifficulty[] = ['low', 'medium', 'high'];
    const botDifficulty: BotDifficulty = validDiffs.includes(parsed.botDifficulty as BotDifficulty)
      ? (parsed.botDifficulty as BotDifficulty)
      : 'low';

    return {
      loadout,
      keybinds,
      muted: Boolean(parsed.muted),
      selectedMap,
      botDifficulty,
      bloomEnabled: parsed.bloomEnabled !== false,
      shadowsEnabled: parsed.shadowsEnabled !== false,
      characterStyle: parsed.characterStyle === 'glb' ? 'glb' : 'voxel',
      selectedHero: HERO_LIST.some((h) => h.id === parsed.selectedHero)
        ? (parsed.selectedHero as HeroId)
        : fallback.selectedHero,
    };
  } catch {
    return fallback;
  }
}

export function savePersistedSettings(settings: PersistedSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}
