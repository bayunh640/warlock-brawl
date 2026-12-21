import { BOT_DIFFICULTY_LABELS, type BotDifficulty } from '../ai/BotController.ts';
import {
  DEFAULT_LOADOUT,
  PHYSICS,
  SKILL_CATALOG,
  SKILL_SCHOOLS,
  type ConfigurableSkillId,
  type MapId,
  type SkillId,
} from '../config/constants.ts';
import {
  CONSUMABLE_CATALOG,
  ECONOMY,
  PASSIVE_ITEM_CATALOG,
  getSkillLevel,
  type ParticipantEconomyState,
} from '../config/economy.ts';
import {
  DEFAULT_KEYBINDS,
  KEYBIND_LABELS,
  formatKeyCode,
  savePersistedSettings,
  type BindAction,
  type PersistedSettings,
} from '../config/settings.ts';
import type { SimWizardState } from '../core/MatchSimulation.ts';
import { getEffectiveMoveSpeed, getSlowPenaltyFraction } from '../core/Physics.ts';
import type { ShrinkZoneSimulation } from '../maps/ShrinkZone.ts';
import { SKILL_ICON_SVGS } from './SkillIcons.ts';
import { attachLongPressSlotSwap } from './SlotDragSwap.ts';

interface SkillSlotUi {
  slot: HTMLElement;
  mask: HTMLElement;
  text: HTMLElement;
  skillId: SkillId | null;
  maxCd: number;
}

interface ConsumableSlotUi {
  slot: HTMLElement;
  icon: HTMLElement;
  name: HTMLElement;
  meta: HTMLElement;
  text: HTMLElement;
}

export interface HudCallbacks {
  getSettings: () => PersistedSettings;
  isMatchPaused: () => boolean;
  getMatchMode: () => 'economy' | 'quick';
  getScreenState: () => 'title' | 'shop' | 'playing';
  isAudioMuted: () => boolean;
  onSelectTitleMap: (mapId: MapId) => void;
  onResumeGame: () => void;
  onReturnToTitle: () => void;
  onStartPrimary: () => void;
  onStartQuick: () => void;
  onToggleAudioMute: () => void;
  onToggleBloom: () => void;
  onToggleShadows: () => void;
  onToggleCharacterStyle: () => void;
  onChangeBotDifficulty: (diff: BotDifficulty) => void;
  onKeybindsUpdated: () => void;
  onSwitchInGameMap: (mapId: MapId) => void;
  onResetRound: () => void;
  onManualShrink: () => void;
  onPostRoundAction: () => void;
  onPauseToTitle: () => void;
}

export interface HudUpdateSnapshot {
  player: SimWizardState;
  bots: SimWizardState[];
  wizards: SimWizardState[];
  shrinkSim: ShrinkZoneSimulation;
  terrainSummary: string;
  matchMode: 'economy' | 'quick';
  currentRound: number;
  standingText: string;
  playerEcon: ParticipantEconomyState;
  hitsDealt: number;
  hitsTaken: number;
  clashCount: number;
  reflectCount: number;
  swapRecastReady?: boolean;
}

/**
 * Encapsulates Title Screen, Loadout Modal, Settings Modal, In-Game Skill Bar,
 * live combat HUD, Perf HUD, Toasts, and Victory/Death banners.
 */
export class HudController {
  // Screen & Modal DOM
  private readonly screenTitle = document.getElementById('screen-title');
  private readonly modalLoadout = document.getElementById('modal-loadout');
  private readonly modalSettings = document.getElementById('modal-settings');
  private readonly hudIngame = document.getElementById('hud-ingame');

  private readonly titleMapPicker = document.getElementById('title-map-picker');
  private readonly titleLoadoutPreview = document.getElementById('title-loadout-preview');
  private readonly menuResumeBtn = document.getElementById('menu-resume');
  private readonly menuReturnMainBtn = document.getElementById('menu-return-main');
  private readonly menuStartBtn = document.getElementById('menu-start');
  private readonly menuStartQuickBtn = document.getElementById('menu-start-quick');
  private readonly menuLoadoutBtn = document.getElementById('menu-loadout') as HTMLButtonElement | null;
  private readonly loadoutSlotsRow = document.getElementById('loadout-slots-row');
  private readonly skillPoolGrid = document.getElementById('skill-pool-grid');
  private readonly settingsKeybindsList = document.getElementById('settings-keybinds-list');
  private readonly settingsAudioToggle = document.getElementById('settings-audio-toggle');
  private readonly settingsBotDiffGroup = document.getElementById('settings-bot-difficulty');
  private readonly settingsBloomToggle = document.getElementById('settings-bloom-toggle');
  private readonly settingsShadowToggle = document.getElementById('settings-shadow-toggle');
  private readonly settingsModelToggle = document.getElementById('settings-model-toggle');

  // In-game HUD DOM
  private readonly hudRoundBar = document.getElementById('hud-round-bar');
  private readonly hudRoundText = document.getElementById('hud-round-text');
  private readonly hudScoreText = document.getElementById('hud-score-text');
  private readonly hudGoldText = document.getElementById('hud-gold-text');
  private readonly hudGearText = document.getElementById('hud-gear-text');
  private readonly skillBarEl = document.getElementById('skill-bar');
  private readonly hudControlsHint = document.getElementById('hud-controls-hint');
  private readonly hudMap = document.getElementById('hud-map');
  private readonly hudTerrainRow = document.getElementById('hud-terrain-row');
  private readonly hudTerrain = document.getElementById('hud-terrain');
  private readonly hudBotSkills = document.getElementById('hud-bot-skills');
  private readonly hudZone = document.getElementById('hud-zone');
  private readonly hudSurface = document.getElementById('hud-surface');
  private readonly hudInputVel = document.getElementById('hud-input-vel');
  private readonly hudSlow = document.getElementById('hud-slow');
  private readonly hudKbVel = document.getElementById('hud-kb-vel');
  private readonly hudHits = document.getElementById('hud-hits');
  private readonly hudPerf = document.getElementById('hud-perf');
  private readonly hudToast = document.getElementById('hud-toast');

  public readonly deathBanner = document.getElementById('death-banner');
  public readonly deathTitle = document.getElementById('death-title');
  public readonly deathSub = document.getElementById('death-sub');
  public readonly deathScoreboard = document.getElementById('death-scoreboard');
  public readonly btnRespawn = document.getElementById('btn-respawn');
  public readonly victoryBanner = document.getElementById('victory-banner');
  public readonly victoryTitle = document.getElementById('victory-title');
  public readonly victorySub = document.getElementById('victory-sub');
  public readonly victoryScoreboard = document.getElementById('victory-scoreboard');
  public readonly btnVictoryReplay = document.getElementById('btn-victory-replay');
  public readonly vicTime = document.getElementById('vic-time');
  public readonly vicHits = document.getElementById('vic-hits');
  public readonly vicSpecial = document.getElementById('vic-special');

  private readonly hpPanel = document.getElementById('hp-panel');
  private readonly hpFill = document.getElementById('hp-fill');
  private readonly hpText = document.getElementById('hp-text');

  private readonly btnMap0 = document.getElementById('btn-map0');
  private readonly btnMap1 = document.getElementById('btn-map1');
  private readonly btnMap2 = document.getElementById('btn-map2');
  private readonly btnMap3 = document.getElementById('btn-map3');
  private readonly btnMap4 = document.getElementById('btn-map4');
  private readonly btnMap5 = document.getElementById('btn-map5');
  private readonly btnMute = document.getElementById('btn-mute');

  private readonly cb: HudCallbacks;
  private skillSlotUis: SkillSlotUi[] = [];
  private consumableSlotUi: ConsumableSlotUi | null = null;
  private selectedLoadoutSlot = 1;
  private listeningBindAction: BindAction | null = null;
  private toastTimeoutId = 0;
  private readonly detachLoadoutSwap: (() => void) | null = null;

  constructor(callbacks: HudCallbacks) {
    this.cb = callbacks;
    this.bindEvents();
    if (this.loadoutSlotsRow) {
      this.detachLoadoutSwap = attachLongPressSlotSwap(this.loadoutSlotsRow, {
        onSwap: (fromIdx, toIdx) => this.swapLoadoutSlots(fromIdx, toIdx),
      });
    }
    window.addEventListener('keydown', this.onRebindKeyDown, true);
    window.addEventListener('mousedown', this.onRebindMouseDown, true);
    window.addEventListener('keydown', this.onGlobalKeyDown);
  }

  private bindEvents(): void {
    this.titleMapPicker?.querySelectorAll<HTMLButtonElement>('button[data-map]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onSelectTitleMap(btn.dataset.map as MapId);
      });
    });

    this.menuResumeBtn?.addEventListener('click', () => this.cb.onResumeGame());
    this.menuReturnMainBtn?.addEventListener('click', () => this.cb.onReturnToTitle());
    this.menuStartBtn?.addEventListener('click', () => this.cb.onStartPrimary());
    this.menuStartQuickBtn?.addEventListener('click', () => this.cb.onStartQuick());
    this.menuLoadoutBtn?.addEventListener('click', () => this.openLoadoutModal());
    document.getElementById('menu-settings')?.addEventListener('click', () => this.openSettingsModal());
    document.getElementById('exit-return')?.addEventListener('click', () => this.cb.onReturnToTitle());

    // Loadout modal controls
    document.getElementById('loadout-close')?.addEventListener('click', () => this.closeLoadoutModal());
    document.getElementById('loadout-confirm')?.addEventListener('click', () => this.closeLoadoutModal());
    document.getElementById('loadout-reset')?.addEventListener('click', () => {
      const s = this.cb.getSettings();
      s.loadout = [...DEFAULT_LOADOUT];
      savePersistedSettings(s);
      this.renderLoadoutModal();
      this.renderTitleScreenState();
    });

    // Settings modal controls
    document.getElementById('settings-close')?.addEventListener('click', () => this.closeSettingsModal());
    document.getElementById('settings-save')?.addEventListener('click', () => this.closeSettingsModal());
    document.getElementById('settings-reset')?.addEventListener('click', () => {
      this.listeningBindAction = null;
      const s = this.cb.getSettings();
      s.keybinds = { ...DEFAULT_KEYBINDS };
      savePersistedSettings(s);
      this.cb.onKeybindsUpdated();
      this.renderSettingsModal();
    });
    this.settingsAudioToggle?.addEventListener('click', () => this.cb.onToggleAudioMute());
    this.settingsBloomToggle?.addEventListener('click', () => this.cb.onToggleBloom());
    this.settingsShadowToggle?.addEventListener('click', () => this.cb.onToggleShadows());
    this.settingsModelToggle?.addEventListener('click', () => this.cb.onToggleCharacterStyle());
    this.settingsBotDiffGroup?.querySelectorAll<HTMLButtonElement>('button[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onChangeBotDifficulty(btn.dataset.diff as BotDifficulty);
      });
    });

    // In-game HUD controls
    document.getElementById('btn-back-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onReturnToTitle();
    });
    document.getElementById('btn-death-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onReturnToTitle();
    });
    document.getElementById('btn-victory-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onReturnToTitle();
    });
    document.getElementById('btn-victory-replay')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onPostRoundAction();
    });
    document.getElementById('btn-respawn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onPostRoundAction();
    });

    const mapBtns: Array<[HTMLElement | null, MapId]> = [
      [this.btnMap0, 'map0'],
      [this.btnMap1, 'map1'],
      [this.btnMap2, 'map2'],
      [this.btnMap3, 'map3'],
      [this.btnMap4, 'map4'],
      [this.btnMap5, 'map5'],
    ];
    for (const [btn, mapId] of mapBtns) {
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onSwitchInGameMap(mapId);
      });
    }

    document.getElementById('btn-reset')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onResetRound();
    });
    document.getElementById('btn-shrink')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onManualShrink();
    });
    this.btnMute?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onToggleAudioMute();
    });
  }

  public clearListeningRebind(): void {
    this.listeningBindAction = null;
  }

  public setScreenVisibility(screen: 'title' | 'shop' | 'playing', matchMode: 'economy' | 'quick'): void {
    this.screenTitle?.classList.toggle('hidden', screen !== 'title');
    this.hudIngame?.classList.toggle('hidden', screen !== 'playing');
    if (screen !== 'title') {
      this.modalLoadout?.classList.add('hidden');
      this.modalSettings?.classList.add('hidden');
    }
    if (screen === 'playing') {
      this.hudRoundBar?.classList.toggle('hidden', matchMode !== 'economy');
      const hideMapButtons = matchMode === 'economy';
      this.btnMap0?.classList.toggle('hidden', hideMapButtons);
      this.btnMap1?.classList.toggle('hidden', hideMapButtons);
      this.btnMap2?.classList.toggle('hidden', hideMapButtons);
      this.btnMap3?.classList.toggle('hidden', hideMapButtons);
      this.btnMap4?.classList.toggle('hidden', hideMapButtons);
      this.btnMap5?.classList.toggle('hidden', hideMapButtons);
    }
  }

  public hideResultBanners(): void {
    this.deathBanner?.classList.remove('visible');
    this.victoryBanner?.classList.remove('visible');
  }

  public setBotLobbyLabel(diff: BotDifficulty): void {
    if (this.hudBotSkills) {
      this.hudBotSkills.textContent = `4 人混战 · 3 名 ${BOT_DIFFICULTY_LABELS[diff]} AI`;
    }
  }

  public syncAudioButtons(): void {
    const muted = this.cb.isAudioMuted();
    if (this.btnMute) {
      this.btnMute.textContent = muted ? '🔇 静音' : '🔊 音效';
    }
    if (this.settingsAudioToggle) {
      this.settingsAudioToggle.textContent = muted ? '🔇 已静音' : '🔊 开启';
      this.settingsAudioToggle.classList.toggle('active', !muted);
    }
  }

  public syncBotDifficultyButtons(): void {
    const cur = this.cb.getSettings().botDifficulty;
    this.settingsBotDiffGroup?.querySelectorAll<HTMLButtonElement>('button[data-diff]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.diff === cur);
    });
  }

  public syncGraphicsButtons(): void {
    const s = this.cb.getSettings();
    if (this.settingsBloomToggle) {
      this.settingsBloomToggle.textContent = s.bloomEnabled ? '✨ 泛光：开' : '✨ 泛光：关';
      this.settingsBloomToggle.classList.toggle('active', s.bloomEnabled);
    }
    if (this.settingsShadowToggle) {
      this.settingsShadowToggle.textContent = s.shadowsEnabled ? '🌓 阴影：开' : '🌓 阴影：关';
      this.settingsShadowToggle.classList.toggle('active', s.shadowsEnabled);
    }
    if (this.settingsModelToggle) {
      const isVoxel = s.characterStyle === 'voxel';
      this.settingsModelToggle.textContent = isVoxel ? '🧱 体素 Q 版' : '🎀 GLB 高精模';
      this.settingsModelToggle.classList.toggle('active', isVoxel);
    }
  }

  public syncMapButtons(mapId: MapId): void {
    this.btnMap0?.classList.toggle('active', mapId === 'map0');
    this.btnMap1?.classList.toggle('map1-active', mapId === 'map1');
    this.btnMap2?.classList.toggle('map2-active', mapId === 'map2');
    this.btnMap3?.classList.toggle('map3-active', mapId === 'map3');
    this.btnMap4?.classList.toggle('map4-active', mapId === 'map4');
    this.btnMap5?.classList.toggle('map5-active', mapId === 'map5');

    if (this.hudTerrainRow) {
      this.hudTerrainRow.style.display = mapId === 'map0' ? 'none' : 'block';
    }
    const mapNames: Record<MapId, string> = {
      map0: 'map0 (圆形平原)',
      map1: 'map1 (圆形草地)',
      map2: 'map2 (圆形石林)',
      map3: 'map3 (圆形雪地)',
      map4: 'map4 (沙海流沙)',
      map5: 'map5 (秘境传送)',
    };
    if (this.hudMap) {
      this.hudMap.textContent = mapNames[mapId];
    }
  }

  public renderTitleScreenState(): void {
    const s = this.cb.getSettings();
    const paused = this.cb.isMatchPaused();
    const mode = this.cb.getMatchMode();

    if (this.menuResumeBtn) this.menuResumeBtn.classList.toggle('hidden', !paused);
    if (this.menuReturnMainBtn) this.menuReturnMainBtn.classList.toggle('hidden', !paused);
    if (this.menuStartBtn) {
      this.menuStartBtn.textContent = paused
        ? mode === 'economy'
          ? '重开 6 回合经济赛'
          : '重新开始本局'
        : '开始 6 回合经济赛（商店发育）';
      this.menuStartBtn.classList.toggle('primary', !paused);
    }
    if (this.menuStartQuickBtn) this.menuStartQuickBtn.classList.toggle('hidden', paused);
    if (this.menuLoadoutBtn) {
      this.menuLoadoutBtn.disabled = paused;
      this.menuLoadoutBtn.textContent = paused
        ? '技能配置（请先返回主菜单修改）'
        : '技能配置（自由对局 4 格）';
    }

    // Hide title map picker while paused inside 6-round economy mode (maps are random per round)
    this.titleMapPicker?.classList.toggle('hidden', paused && mode === 'economy');

    this.titleMapPicker?.querySelectorAll<HTMLButtonElement>('button[data-map]').forEach((btn) => {
      const m = btn.dataset.map as MapId;
      btn.classList.toggle('active', m === s.selectedMap && m === 'map0');
      btn.classList.toggle('map1-active', m === s.selectedMap && m === 'map1');
      btn.classList.toggle('map2-active', m === s.selectedMap && m === 'map2');
      btn.classList.toggle('map3-active', m === s.selectedMap && m === 'map3');
      btn.classList.toggle('map4-active', m === s.selectedMap && m === 'map4');
      btn.classList.toggle('map5-active', m === s.selectedMap && m === 'map5');
    });

    if (this.titleLoadoutPreview) {
      const slots: SkillId[] = ['fireball', ...s.loadout];
      const keys = [s.keybinds.slot0, s.keybinds.slot1, s.keybinds.slot2, s.keybinds.slot3, s.keybinds.slot4];
      this.titleLoadoutPreview.innerHTML = slots
        .map((id, i) => {
          const def = SKILL_CATALOG[id];
          return `<span class="preview-chip ${i === 0 ? 'fixed' : ''}">[${formatKeyCode(keys[i])}] ${def.name}</span>`;
        })
        .join('');
    }
  }

  public openLoadoutModal(): void {
    if (this.cb.getScreenState() !== 'title' || this.cb.isMatchPaused()) return;
    this.modalLoadout?.classList.remove('hidden');
    this.renderLoadoutModal();
  }

  public closeLoadoutModal(): void {
    this.modalLoadout?.classList.add('hidden');
    this.renderTitleScreenState();
  }

  private renderLoadoutModal(): void {
    if (!this.loadoutSlotsRow || !this.skillPoolGrid) return;
    const s = this.cb.getSettings();
    const allSlots: SkillId[] = ['fireball', ...s.loadout];
    const slotKeyCodes = [s.keybinds.slot0, s.keybinds.slot1, s.keybinds.slot2, s.keybinds.slot3, s.keybinds.slot4];

    this.loadoutSlotsRow.innerHTML = '';
    allSlots.forEach((skillId, idx) => {
      const def = SKILL_CATALOG[skillId];
      const schoolInfo = SKILL_SCHOOLS.find((sc) => sc.id === def.school);
      const schoolTag = schoolInfo ? schoolInfo.name : '基础';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `loadout-slot-btn ${idx === 0 ? 'locked' : ''} ${idx === this.selectedLoadoutSlot ? 'selected' : ''}`;
      btn.innerHTML = `
        <span class="loadout-slot-tag">${idx === 0 ? '固定' : schoolTag} [${formatKeyCode(slotKeyCodes[idx])}]</span>
        ${SKILL_ICON_SVGS[skillId]}
        <span class="skill-name">${def.name}</span>
      `;
      if (idx > 0) {
        btn.dataset.swapSlot = String(idx);
        btn.title = '左键点击选中 · 左键长按拖拽互换技能位置';
        btn.addEventListener('click', () => {
          this.selectedLoadoutSlot = idx;
          this.renderLoadoutModal();
        });
      }
      this.loadoutSlotsRow!.appendChild(btn);
    });

    this.skillPoolGrid.innerHTML = '';
    for (const school of SKILL_SCHOOLS) {
      const section = document.createElement('div');
      section.className = 'school-section';

      const pickedSkillInSchool = s.loadout.find((id) => SKILL_CATALOG[id].school === school.id);
      const header = document.createElement('div');
      header.className = 'school-header';
      header.innerHTML = `
        <span style="color: ${school.accentHex};">● ${school.name}系</span>
        <span class="school-badge ${pickedSkillInSchool ? 'picked' : ''}">
          ${pickedSkillInSchool ? `已选 1/1 · ${SKILL_CATALOG[pickedSkillInSchool].name}` : '未选 0/1'}
        </span>
      `;
      section.appendChild(header);

      const row = document.createElement('div');
      row.className = 'school-row';
      for (const skillId of school.skills) {
        const def = SKILL_CATALOG[skillId];
        const equippedIdx = s.loadout.indexOf(skillId);
        const isEquipped = equippedIdx !== -1;

        const card = document.createElement('button');
        card.type = 'button';
        card.className = `pool-card ${isEquipped ? 'equipped' : ''}`;
        card.innerHTML = `
          ${SKILL_ICON_SVGS[skillId]}
          <div class="pool-card-info">
            <div class="pool-card-name">
              <span>${def.name}</span>
              <span style="color: ${isEquipped ? '#4ade80' : '#94a3b8'}; font-size: 11px;">
                ${isEquipped ? `槽位 ${equippedIdx + 2}` : `${def.cooldown}s`}
              </span>
            </div>
            <div class="pool-card-desc">${def.summary}</div>
          </div>
        `;
        card.addEventListener('click', () => {
          this.assignSkillToSlot(this.selectedLoadoutSlot, skillId);
        });
        row.appendChild(card);
      }

      section.appendChild(row);
      this.skillPoolGrid.appendChild(section);
    }
  }

  private assignSkillToSlot(slotIndex: number, skillId: ConfigurableSkillId): void {
    const loadoutIdx = slotIndex - 1;
    if (loadoutIdx < 0 || loadoutIdx > 3) return;
    const s = this.cb.getSettings();
    const targetSchool = SKILL_CATALOG[skillId].school;
    const sameSchoolIdx = s.loadout.findIndex((id) => SKILL_CATALOG[id].school === targetSchool);

    if (sameSchoolIdx !== -1) {
      s.loadout[sameSchoolIdx] = skillId;
      this.selectedLoadoutSlot = sameSchoolIdx + 1;
    } else {
      s.loadout[loadoutIdx] = skillId;
      this.selectedLoadoutSlot = (slotIndex % 4) + 1;
    }

    savePersistedSettings(s);
    this.renderLoadoutModal();
    this.renderTitleScreenState();
  }

  private swapLoadoutSlots(fromSlotIdx: number, toSlotIdx: number): void {
    const a = fromSlotIdx - 1;
    const b = toSlotIdx - 1;
    if (a < 0 || a > 3 || b < 0 || b > 3 || a === b) return;
    const s = this.cb.getSettings();
    const tmp = s.loadout[a];
    s.loadout[a] = s.loadout[b];
    s.loadout[b] = tmp;
    this.selectedLoadoutSlot = toSlotIdx;
    savePersistedSettings(s);
    this.renderLoadoutModal();
    this.renderTitleScreenState();
  }

  public openSettingsModal(): void {
    this.listeningBindAction = null;
    this.modalSettings?.classList.remove('hidden');
    this.syncBotDifficultyButtons();
    this.renderSettingsModal();
  }

  public closeSettingsModal(): void {
    this.listeningBindAction = null;
    this.modalSettings?.classList.add('hidden');
    savePersistedSettings(this.cb.getSettings());
    this.cb.onKeybindsUpdated();
    this.renderTitleScreenState();
  }

  private renderSettingsModal(): void {
    if (!this.settingsKeybindsList) return;
    const s = this.cb.getSettings();
    this.settingsKeybindsList.innerHTML = '';

    for (const action of Object.keys(KEYBIND_LABELS) as BindAction[]) {
      const row = document.createElement('div');
      row.className = 'setting-row';

      const label = document.createElement('span');
      label.textContent = KEYBIND_LABELS[action];

      const btn = document.createElement('button');
      btn.type = 'button';
      const isListening = this.listeningBindAction === action;
      btn.className = `keybind-btn ${isListening ? 'listening' : ''}`;
      btn.textContent = isListening ? '请按键...' : formatKeyCode(s.keybinds[action]);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.listeningBindAction = isListening ? null : action;
        this.renderSettingsModal();
      });

      row.append(label, btn);
      this.settingsKeybindsList.appendChild(row);
    }
  }

  private applyRebind(code: string): void {
    if (!this.listeningBindAction) return;
    const s = this.cb.getSettings();
    const targetAction = this.listeningBindAction;
    const oldCode = s.keybinds[targetAction];

    for (const act of Object.keys(s.keybinds) as BindAction[]) {
      if (act !== targetAction && s.keybinds[act] === code) {
        s.keybinds[act] = oldCode;
      }
    }

    s.keybinds[targetAction] = code;
    this.listeningBindAction = null;
    savePersistedSettings(s);
    this.cb.onKeybindsUpdated();
    this.renderSettingsModal();
  }

  private readonly onRebindKeyDown = (event: KeyboardEvent): void => {
    if (!this.listeningBindAction) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.code === 'Escape') {
      this.listeningBindAction = null;
      this.renderSettingsModal();
      return;
    }
    this.applyRebind(event.code);
  };

  private readonly onRebindMouseDown = (event: MouseEvent): void => {
    if (!this.listeningBindAction) return;
    event.preventDefault();
    event.stopPropagation();
    this.applyRebind(`Mouse${event.button}`);
  };

  private readonly onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== 'Escape' || event.repeat) return;
    if (this.listeningBindAction) return;

    if (this.modalLoadout && !this.modalLoadout.classList.contains('hidden')) {
      event.preventDefault();
      this.closeLoadoutModal();
      return;
    }
    if (this.modalSettings && !this.modalSettings.classList.contains('hidden')) {
      event.preventDefault();
      this.closeSettingsModal();
      return;
    }

    const screen = this.cb.getScreenState();
    if (screen === 'playing') {
      event.preventDefault();
      this.cb.onPauseToTitle();
    } else if (screen === 'title' && this.cb.isMatchPaused()) {
      event.preventDefault();
      this.cb.onResumeGame();
    }
  };

  public buildInGameSkillBar(
    activeSkills: (SkillId | null)[],
    matchMode: 'economy' | 'quick',
    playerEcon: ParticipantEconomyState,
    getSkillCooldown: (skillId: SkillId) => number,
  ): void {
    if (!this.skillBarEl) return;
    const s = this.cb.getSettings();
    this.skillBarEl.innerHTML = '';
    this.skillSlotUis = [];
    this.consumableSlotUi = null;

    const slotKeyCodes = [
      s.keybinds.slot0,
      s.keybinds.slot1,
      s.keybinds.slot2,
      s.keybinds.slot3,
      s.keybinds.slot4,
    ];

    activeSkills.forEach((skillId, idx) => {
      const slot = document.createElement('div');
      if (!skillId) {
        slot.className = 'skill-slot unowned';
        slot.innerHTML = `
          <span class="skill-key">${formatKeyCode(slotKeyCodes[idx])}</span>
          <span class="skill-name">空槽位</span>
          <span class="skill-meta">商店购买</span>
          <div class="skill-cd-mask"></div>
          <div class="skill-cd-text"></div>
        `;
        this.skillBarEl!.appendChild(slot);
        this.skillSlotUis.push({
          slot,
          mask: slot.querySelector('.skill-cd-mask') as HTMLElement,
          text: slot.querySelector('.skill-cd-text') as HTMLElement,
          skillId: null,
          maxCd: 1,
        });
        return;
      }

      const def = SKILL_CATALOG[skillId];
      const maxCd = getSkillCooldown(skillId);
      const lvBadge =
        matchMode === 'economy'
          ? `<span class="skill-lv-badge">Lv.${getSkillLevel(playerEcon, skillId)}</span>`
          : '';
      slot.className = `skill-slot ${def.themeClass} ready`;
      slot.innerHTML = `
        <span class="skill-key">${formatKeyCode(slotKeyCodes[idx])}</span>
        ${lvBadge}
        ${SKILL_ICON_SVGS[skillId]}
        <span class="skill-name">${def.name}</span>
        <span class="skill-meta">${maxCd}s</span>
        <div class="skill-cd-mask"></div>
        <div class="skill-cd-text"></div>
      `;
      this.skillBarEl!.appendChild(slot);
      this.skillSlotUis.push({
        slot,
        mask: slot.querySelector('.skill-cd-mask') as HTMLElement,
        text: slot.querySelector('.skill-cd-text') as HTMLElement,
        skillId,
        maxCd,
      });
    });

    if (matchMode === 'economy') {
      const slot = document.createElement('div');
      const held = playerEcon.consumable ? CONSUMABLE_CATALOG[playerEcon.consumable] : null;
      slot.className = held ? 'skill-slot scroll-slot ready' : 'skill-slot scroll-slot unowned';
      slot.innerHTML = `
        <span class="skill-key">${formatKeyCode(s.keybinds.consumable)}</span>
        <span class="scroll-icon">${held ? held.icon : '📜'}</span>
        <span class="skill-name">${held ? held.name : '空卷轴'}</span>
        <span class="skill-meta">${held ? '主动释放' : `R${ECONOMY.CONSUMABLE_UNLOCK_ROUND}商店购买`}</span>
        <div class="skill-cd-mask"></div>
        <div class="skill-cd-text"></div>
      `;
      this.skillBarEl.appendChild(slot);
      this.consumableSlotUi = {
        slot,
        icon: slot.querySelector('.scroll-icon') as HTMLElement,
        name: slot.querySelector('.skill-name') as HTMLElement,
        meta: slot.querySelector('.skill-meta') as HTMLElement,
        text: slot.querySelector('.skill-cd-text') as HTMLElement,
      };
    }

    if (this.hudControlsHint) {
      const kb = s.keybinds;
      const moveStr = `${formatKeyCode(kb.moveUp)}${formatKeyCode(kb.moveLeft)}${formatKeyCode(kb.moveDown)}${formatKeyCode(kb.moveRight)}`;
      const ownedNames = activeSkills
        .filter((sk): sk is SkillId => sk !== null)
        .map((sk) => SKILL_CATALOG[sk].name)
        .join(' / ');
      const scrollHint =
        matchMode === 'economy' ? ` · [${formatKeyCode(kb.consumable)}] 卷轴` : '';
      this.hudControlsHint.textContent = `${moveStr} 移动 · 技能 (${ownedNames})${scrollHint} · [R] ${matchMode === 'economy' ? '重开本回合' : '重开'} · [X] 缩圈`;
    }
  }

  public showToast(message: string): void {
    if (!this.hudToast) return;
    this.hudToast.textContent = message;
    this.hudToast.classList.add('visible');
    window.clearTimeout(this.toastTimeoutId);
    this.toastTimeoutId = window.setTimeout(() => {
      this.hudToast?.classList.remove('visible');
    }, 3400);
  }

  public updatePerfHud(fps: number, drawCalls: number, triangles: number): void {
    if (this.hudPerf) {
      this.hudPerf.textContent = `${fps} FPS | ${drawCalls} calls | ${(triangles / 1000).toFixed(0)}k tris`;
    }
  }

  public updateInGameHud(snap: HudUpdateSnapshot): void {
    const p = snap.player;
    const inputSpeed = Math.hypot(p.inputVelocity.x, p.inputVelocity.z);
    const speedCap = p.alive ? getEffectiveMoveSpeed(p, PHYSICS.MOVE_SPEED) : 0;
    const slowPct = Math.round(getSlowPenaltyFraction(p) * 100);
    const kbSpeed = Math.hypot(p.knockbackVelocity.x, p.knockbackVelocity.z);

    if (this.hudTerrain) {
      this.hudTerrain.textContent = snap.terrainSummary;
    }

    if (this.hudBotSkills) {
      const aliveCount = snap.wizards.filter((w) => w.alive).length;
      const diffLabel = BOT_DIFFICULTY_LABELS[this.cb.getSettings().botDifficulty];
      const botHpLine = snap.bots
        .map((b) => `${b.displayLabel.replace('AI ', '')}:${b.alive ? Math.ceil(b.hp) : '亡'}`)
        .join(' | ');
      this.hudBotSkills.textContent = `[${diffLabel}] 存活 ${aliveCount}/4 (${botHpLine})`;
    }

    if (this.hudZone) {
      const rStr = snap.shrinkSim.currentRadius.toFixed(1);
      const dps = snap.shrinkSim.getDamagePerSecond();
      const warnRem = snap.shrinkSim.getWarningRemaining();
      if (snap.shrinkSim.continuousMode) {
        this.hudZone.textContent = `R=${rStr} | 持续缩圈 | ${dps.toFixed(1)}/s (+1/s)`;
      } else if (warnRem > 0) {
        this.hudZone.textContent = `⚠️ ${warnRem.toFixed(1)}s 后缩圈 | R=${rStr} | ${dps}/s`;
      } else {
        const nextSec = Math.max(0, snap.shrinkSim.timeUntilNextShrink).toFixed(1);
        this.hudZone.textContent = `R=${rStr} | ${nextSec}s | ${dps}/s`;
      }
      this.hudZone.classList.toggle('zone-danger', p.inDangerZone);
      this.hudZone.classList.toggle('zone-warning', !p.inDangerZone && warnRem > 0);
    }

    if (this.hudSurface) {
      const tags: string[] = [];
      if (p.onIce) tags.push('ICE (2×受力/打滑)');
      if (p.inQuicksand) tags.push('QUICKSAND (-35%速/抗退)');
      if (p.inBlackHole) tags.push(`GRAVITY (-${Math.round(p.blackHoleSlow * 100)}%速)`);
      if (p.inBlizzard) tags.push(`BLIZZARD (-${Math.round(p.blizzardSlow * 100)}%速)`);
      if (p.chillStacks > 0 && p.chillTimer > 0) {
        tags.push(`CHILL×${p.chillStacks} (-${p.chillStacks * 10}%)`);
      }
      if (p.shieldHp > 0 && p.shieldTimer > 0) tags.push(`霸体盾 (${Math.ceil(p.shieldHp)})`);
      if (p.iceArmorTimer > 0) tags.push(`ICE ARMOR (${p.iceArmorTimer.toFixed(1)}s)`);
      if (p.frenzyScrollTimer > 0) tags.push(`🔥狂暴 (${p.frenzyScrollTimer.toFixed(1)}s)`);
      if (p.flamewalkTimer > 0) tags.push(`🌋踏火回血 (${p.flamewalkTimer.toFixed(1)}s)`);
      if (p.flashScrollTimer > 0) tags.push(`⚡闪光护佑 (${p.flashScrollTimer.toFixed(1)}s)`);
      this.hudSurface.textContent = tags.length > 0 ? tags.join(' · ') : 'NORMAL';
      this.hudSurface.classList.toggle(
        'ice-active',
        p.onIce ||
          p.inQuicksand ||
          p.inBlackHole ||
          p.inBlizzard ||
          p.iceArmorTimer > 0 ||
          p.frenzyScrollTimer > 0 ||
          p.flamewalkTimer > 0 ||
          p.flashScrollTimer > 0,
      );
    }

    if (this.hudInputVel) {
      const curCells = inputSpeed / PHYSICS.GRID_CELL_SIZE;
      const capCells = speedCap / PHYSICS.GRID_CELL_SIZE;
      this.hudInputVel.textContent = `${curCells.toFixed(2)} / ${capCells.toFixed(2)} 格/s`;
    }

    if (this.hudSlow) {
      if (!p.alive) {
        this.hudSlow.textContent = 'DEAD';
        this.hudSlow.classList.remove('slow-active');
      } else if (p.isKnockedBack) {
        this.hudSlow.textContent = 'KNOCKBACK';
        this.hudSlow.classList.remove('slow-active');
      } else if (p.slowTimer > 0) {
        this.hudSlow.textContent = `-${slowPct}% (${p.slowTimer.toFixed(2)}s)`;
        this.hudSlow.classList.add('slow-active');
      } else {
        this.hudSlow.textContent = 'NONE';
        this.hudSlow.classList.remove('slow-active');
      }
    }

    if (this.hudKbVel) {
      this.hudKbVel.textContent = `${(kbSpeed / PHYSICS.GRID_CELL_SIZE).toFixed(2)} 格/s`;
    }
    if (this.hudHits) {
      this.hudHits.textContent = `${snap.hitsDealt} / ${snap.hitsTaken} | ${snap.clashCount}`;
    }

    const hpPct = (p.hp / p.maxHp) * 100;
    if (this.hpFill) {
      this.hpFill.style.width = `${hpPct.toFixed(1)}%`;
      this.hpFill.classList.toggle('mid', hpPct <= 50 && hpPct > 25);
      this.hpFill.classList.toggle('low', hpPct <= 25);
    }
    if (this.hpText) {
      this.hpText.textContent = `${Math.ceil(p.hp)} / ${p.maxHp}`;
    }
    this.hpPanel?.classList.toggle('in-danger', p.inDangerZone && p.alive);

    if (snap.matchMode === 'economy') {
      const aliveCount = snap.wizards.filter((w) => w.alive).length;
      if (this.hudRoundText) {
        this.hudRoundText.textContent = `第 ${snap.currentRound} / ${ECONOMY.TOTAL_ROUNDS} 回合`;
      }
      if (this.hudScoreText) {
        this.hudScoreText.textContent = `存活 ${aliveCount}/4 · ${snap.standingText}`;
      }
      if (this.hudGoldText) {
        this.hudGoldText.textContent = `💰 ${snap.playerEcon.gold}G`;
      }
      if (this.hudGearText) {
        const gearTokens = snap.playerEcon.items.map((id) => PASSIVE_ITEM_CATALOG[id].icon);
        if (p.consumableReady) {
          gearTokens.push(`${CONSUMABLE_CATALOG[p.consumableReady].icon}待命`);
        }
        if (p.frenzyScrollTimer > 0) gearTokens.push(`🔥${p.frenzyScrollTimer.toFixed(1)}s`);
        if (p.flamewalkTimer > 0) gearTokens.push(`🌋${p.flamewalkTimer.toFixed(1)}s`);
        if (p.flashScrollTimer > 0) gearTokens.push(`⚡${p.flashScrollTimer.toFixed(1)}s`);
        this.hudGearText.textContent = gearTokens.join(' ');
      }
    }

    if (this.consumableSlotUi) {
      const cui = this.consumableSlotUi;
      const activeTimer = Math.max(p.frenzyScrollTimer, p.flamewalkTimer, p.flashScrollTimer);
      const readyDef = p.consumableReady ? CONSUMABLE_CATALOG[p.consumableReady] : null;
      const usedDef = p.consumableUsed ? CONSUMABLE_CATALOG[p.consumableUsed] : null;
      if (readyDef) {
        cui.slot.className = 'skill-slot scroll-slot ready';
        cui.icon.textContent = readyDef.icon;
        cui.name.textContent = readyDef.name;
        cui.meta.textContent = `按 ${formatKeyCode(this.cb.getSettings().keybinds.consumable)} 释放`;
        cui.text.textContent = '';
      } else if (activeTimer > 0 && usedDef) {
        cui.slot.className = 'skill-slot scroll-slot scroll-active';
        cui.icon.textContent = usedDef.icon;
        cui.name.textContent = usedDef.name;
        cui.meta.textContent = '生效中';
        cui.text.textContent = `${activeTimer.toFixed(1)}s`;
      } else if (usedDef) {
        cui.slot.className = 'skill-slot scroll-slot on-cd';
        cui.icon.textContent = usedDef.icon;
        cui.name.textContent = usedDef.name;
        cui.meta.textContent = '已释放';
        cui.text.textContent = '已用';
      } else {
        cui.slot.className = 'skill-slot scroll-slot unowned';
        cui.icon.textContent = '📜';
        cui.name.textContent = '空卷轴';
        cui.meta.textContent = `R${ECONOMY.CONSUMABLE_UNLOCK_ROUND}商店购买`;
        cui.text.textContent = '';
      }
    }

    for (let i = 0; i < this.skillSlotUis.length; i++) {
      const ui = this.skillSlotUis[i];
      if (!ui.skillId) continue;
      const recastActive = ui.skillId === 'swap' && Boolean(snap.swapRecastReady) && p.alive;
      const rem = p.slotCooldowns[i] ?? 0;
      const onCd = rem > 0 && !recastActive;
      ui.slot.classList.toggle('on-cd', onCd);
      ui.slot.classList.toggle('ready', (!onCd || recastActive) && p.alive);
      ui.slot.classList.toggle('recast-active', recastActive);
      ui.slot.classList.toggle('shield-active', ui.skillId === 'reflect' && p.reflectShieldTimer > 0);
      ui.slot.classList.toggle('ice-armor-active', ui.skillId === 'ice_armor' && p.iceArmorTimer > 0);
      ui.mask.style.height = onCd ? `${Math.min(100, (rem / ui.maxCd) * 100)}%` : '0%';
      ui.text.textContent = recastActive ? '瞬移' : onCd ? `${rem.toFixed(1)}` : '';
    }
  }

  public dispose(): void {
    this.detachLoadoutSwap?.();
    window.removeEventListener('keydown', this.onRebindKeyDown, true);
    window.removeEventListener('mousedown', this.onRebindMouseDown, true);
    window.removeEventListener('keydown', this.onGlobalKeyDown);
    window.clearTimeout(this.toastTimeoutId);
  }
}
