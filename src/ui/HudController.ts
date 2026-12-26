import { BOT_DIFFICULTY_LABELS, type BotDifficulty } from '../ai/BotController.ts';
import {
  DEFAULT_LOADOUT,
  HERO_CATALOG,
  HERO_LIST,
  PHYSICS,
  SKILL_CATALOG,
  SKILL_SCHOOLS,
  type ConfigurableSkillId,
  type HeroId,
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
  isBindableCode,
  settingsNotice,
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
  getCharacterStyle: () => PersistedSettings['characterStyle'];
  isMatchPaused: () => boolean;
  getMatchMode: () => 'economy' | 'quick';
  getScreenState: () => 'title' | 'shop' | 'playing';
  isAudioMuted: () => boolean;
  onSelection: () => void;
  onSelectHero: (heroId: HeroId) => void;
  onSelectQuickMap: (mapId: MapId) => void;
  onConfirmEconomyHero: (heroId: HeroId) => void;
  onResumeGame: () => void;
  onReturnToTitle: () => void;
  onStartPrimary: () => void;
  onLaunchQuickGame: () => void;
  onToggleAudioMute: () => void;
  onChangeBgmVolume: (volume: number) => void;
  onToggleBgmBackground: () => void;
  onToggleBloom: () => void;
  onToggleShadows: () => void;
  onToggleCharacterStyle: () => void;
  onChangeBotDifficulty: (diff: BotDifficulty) => void;
  onKeybindsUpdated: () => void;
  onSwitchInGameMap: (mapId: MapId) => void;
  onManualShrink: () => void;
  onPostRoundAction: () => void;
  onPauseToTitle: () => void;
}

export interface HudUpdateSnapshot {
  player: SimWizardState;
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
  roundSettled?: boolean;
}

/**
 * Encapsulates Title Screen, Loadout Modal, Settings Modal, In-Game Skill Bar,
 * live combat HUD, Perf HUD, Toasts, and Victory/Death banners.
 */
export class HudController {
  // Screen & Modal DOM
  private readonly screenTitle = document.getElementById('screen-title')!;
  private readonly modalEconomyHero = document.getElementById('modal-economy-hero');
  private readonly modalLoadout = document.getElementById('modal-loadout');
  private readonly modalSettings = document.getElementById('modal-settings');
  private readonly hudIngame = document.getElementById('hud-ingame');

  private readonly econHeroPicker = document.getElementById('econ-hero-picker');
  private readonly quickHeroPicker = document.getElementById('quick-hero-picker');
  private readonly quickMapPicker = document.getElementById('quick-map-picker');
  private readonly menuResumeBtn = document.getElementById('menu-resume');
  private readonly menuReturnMainBtn = document.getElementById('menu-return-main');
  private readonly menuStartBtn = document.getElementById('menu-start');
  private readonly menuStartQuickBtn = document.getElementById('menu-start-quick');
  private readonly loadoutSlotsRow = document.getElementById('loadout-slots-row');
  private readonly skillPoolGrid = document.getElementById('skill-pool-grid');
  private readonly settingsKeybindsList = document.getElementById('settings-keybinds-list');
  private readonly settingsDevToggle = document.getElementById('settings-dev-toggle');
  private readonly settingsDevPanel = document.getElementById('settings-dev-panel');
  private readonly settingsDevGate = document.getElementById('settings-dev-gate');
  private readonly settingsDevPwd = document.getElementById('settings-dev-pwd') as HTMLInputElement | null;
  private readonly settingsDevUnlock = document.getElementById('settings-dev-unlock');
  private readonly settingsDevError = document.getElementById('settings-dev-error');
  private readonly settingsDevTools = document.getElementById('settings-dev-tools');
  private readonly settingsDevLock = document.getElementById('settings-dev-lock');
  private readonly settingsDevTurnaround = document.getElementById('settings-dev-turnaround');
  private readonly settingsDevSfx = document.getElementById('settings-dev-sfx');
  private readonly settingsDevBgm = document.getElementById('settings-dev-bgm');
  private devPanelOpen = false;
  private devUnlocked = false;
  private readonly settingsAudioToggle = document.getElementById('settings-audio-toggle');
  private readonly settingsBgmVolume = document.getElementById('settings-bgm-volume') as HTMLInputElement | null;
  private readonly settingsBgmVolumeVal = document.getElementById('settings-bgm-volume-val');
  private readonly settingsBgmBgToggle = document.getElementById('settings-bgm-bg-toggle');
  private readonly settingsBotDiffGroup = document.getElementById('settings-bot-difficulty');
  private readonly settingsBloomToggle = document.getElementById('settings-bloom-toggle');
  private readonly settingsShadowToggle = document.getElementById('settings-shadow-toggle');
  private readonly settingsModelToggle = document.getElementById('settings-model-toggle');

  // In-game HUD DOM
  private readonly hudRoundBar = document.getElementById('hud-round-bar');
  private readonly hudSpectateBar = document.getElementById('hud-spectate-bar');
  private readonly hudWinnerPill = document.getElementById('hud-winner-pill');
  private readonly hudRoundText = document.getElementById('hud-round-text');
  private readonly hudScoreText = document.getElementById('hud-score-text');
  private readonly hudGoldText = document.getElementById('hud-gold-text');
  private readonly hudGearText = document.getElementById('hud-gear-text');
  private readonly skillBarEl = document.getElementById('skill-bar');
  private readonly hudControlsHint = document.getElementById('hud-controls-hint');
  private readonly controls = document.querySelector<HTMLDetailsElement>('.hud-controls')!;
  private readonly diagnostics = document.getElementById('hud-details') as HTMLDetailsElement;
  private readonly hudAlive = document.getElementById('hud-alive')!;
  private readonly hudRadius = document.getElementById('hud-radius')!;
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
  public readonly deathWinnerBadge = document.getElementById('death-winner-badge');
  public readonly deathTitle = document.getElementById('death-title');
  public readonly deathSub = document.getElementById('death-sub');
  public readonly deathScoreboard = document.getElementById('death-scoreboard');
  public readonly btnRespawn = document.getElementById('btn-respawn');
  public readonly victoryBanner = document.getElementById('victory-banner');
  public readonly victoryHeroBadge = document.getElementById('victory-hero-badge');
  public readonly victoryTitle = document.getElementById('victory-title');
  public readonly victorySub = document.getElementById('victory-sub');
  public readonly victoryScoreboard = document.getElementById('victory-scoreboard');
  public readonly btnVictoryReplay = document.getElementById('btn-victory-replay');
  public readonly vicTime = document.getElementById('vic-time');
  public readonly vicHits = document.getElementById('vic-hits');
  public readonly vicSpecialLabel = document.getElementById('vic-special-label')!;
  public readonly vicSpecial = document.getElementById('vic-special');

  private readonly hpPanel = document.getElementById('hp-panel');
  private readonly hudPlayerAvatar = document.getElementById('hud-player-avatar') as HTMLImageElement | null;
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
  private pendingEconomyHero: HeroId = 'neon_cat';
  private readonly bindNotice = document.getElementById('bind-notice')!;
  private readonly storageNotice = document.getElementById('storage-notice')!;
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
    this.controls.addEventListener('click', (event) => {
      if (event.target instanceof HTMLButtonElement) this.controls.open = false;
    }, true);
    this.quickMapPicker?.querySelectorAll<HTMLButtonElement>('button[data-map]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onSelection();
        this.cb.onSelectQuickMap(btn.dataset.map as MapId);
      });
    });

    this.menuResumeBtn?.addEventListener('click', () => this.cb.onResumeGame());
    this.menuReturnMainBtn?.addEventListener('click', () => this.cb.onReturnToTitle());
    this.menuStartBtn?.addEventListener('click', () => this.cb.onStartPrimary());
    this.menuStartQuickBtn?.addEventListener('click', () => this.openQuickSetupModal());
    document.getElementById('menu-settings')?.addEventListener('click', () => this.openSettingsModal());

    // Economy hero-select modal controls
    document.getElementById('econ-hero-cancel')?.addEventListener('click', () => this.closeEconomyHeroModal());
    document.getElementById('econ-hero-back')?.addEventListener('click', () => this.closeEconomyHeroModal());
    document.getElementById('econ-hero-confirm')?.addEventListener('click', () => {
      const chosen = this.pendingEconomyHero;
      this.closeEconomyHeroModal();
      this.cb.onConfirmEconomyHero(chosen);
    });

    // Quick match pre-match setup modal controls (Hero + Map + Skill Loadout -> Launch)
    document.getElementById('loadout-close')?.addEventListener('click', () => this.closeQuickSetupModal());
    document.getElementById('loadout-confirm')?.addEventListener('click', () => {
      this.closeQuickSetupModal();
      this.cb.onLaunchQuickGame();
    });
    document.getElementById('loadout-reset')?.addEventListener('click', () => {
      const s = this.cb.getSettings();
      s.loadout = [...DEFAULT_LOADOUT];
      savePersistedSettings(s);
      this.renderQuickSetupModal();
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
    this.settingsBgmVolume?.addEventListener('input', () => {
      const pct = Number(this.settingsBgmVolume?.value ?? 48);
      this.cb.onChangeBgmVolume(pct / 100);
    });
    this.settingsBgmBgToggle?.addEventListener('click', () => this.cb.onToggleBgmBackground());
    this.settingsBloomToggle?.addEventListener('click', () => this.cb.onToggleBloom());
    this.settingsShadowToggle?.addEventListener('click', () => this.cb.onToggleShadows());
    this.settingsModelToggle?.addEventListener('click', () => this.cb.onToggleCharacterStyle());
    this.settingsBotDiffGroup?.querySelectorAll<HTMLButtonElement>('button[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onChangeBotDifficulty(btn.dataset.diff as BotDifficulty);
      });
    });

    // Developer entry (password-gated access to 3D Model Turnaround & SFX Studio)
    this.settingsDevToggle?.addEventListener('click', () => {
      this.listeningBindAction = null;
      this.devPanelOpen = !this.devPanelOpen;
      this.syncDeveloperPanel();
      if (this.devPanelOpen && !this.devUnlocked) {
        this.settingsDevPwd?.focus();
      }
    });
    const tryUnlockDev = (): void => {
      const val = this.settingsDevPwd?.value.trim() ?? '';
      if (val === 'gemini') {
        this.devUnlocked = true;
        if (this.settingsDevPwd) this.settingsDevPwd.value = '';
        this.settingsDevError?.classList.add('hidden');
        this.syncDeveloperPanel();
      } else {
        this.settingsDevError?.classList.remove('hidden');
        this.settingsDevPwd?.focus();
        this.settingsDevPwd?.select();
      }
    };
    this.settingsDevUnlock?.addEventListener('click', tryUnlockDev);
    this.settingsDevPwd?.addEventListener('focus', () => {
      this.listeningBindAction = null;
    });
    this.settingsDevPwd?.addEventListener('keydown', (e) => {
      e.stopPropagation();
      this.settingsDevError?.classList.add('hidden');
      if (e.key === 'Enter') {
        e.preventDefault();
        tryUnlockDev();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.devPanelOpen = false;
        this.syncDeveloperPanel();
      }
    });
    this.settingsDevLock?.addEventListener('click', () => {
      this.devUnlocked = false;
      this.devPanelOpen = false;
      if (this.settingsDevPwd) this.settingsDevPwd.value = '';
      this.settingsDevError?.classList.add('hidden');
      this.syncDeveloperPanel();
    });
    this.settingsDevTurnaround?.addEventListener('click', () => {
      if (!this.devUnlocked) return;
      window.location.href = './?preview=turnaround';
    });
    this.settingsDevSfx?.addEventListener('click', () => {
      if (!this.devUnlocked) return;
      window.location.href = './?preview=sfx';
    });
    this.settingsDevBgm?.addEventListener('click', () => {
      if (!this.devUnlocked) return;
      window.location.href = './?preview=bgm';
    });

    // In-game HUD controls
    document.getElementById('btn-back-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onPauseToTitle();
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
      this.cb.onPostRoundAction();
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
    this.screenTitle.classList.toggle('hidden', screen !== 'title');
    this.screenTitle.inert = false;
    this.hudIngame?.classList.toggle('hidden', screen !== 'playing');
    this.controls.open = false;
    this.diagnostics.open = false;
    if (screen !== 'title') {
      this.modalEconomyHero?.classList.add('hidden');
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
    this.setVictoryShowcase(false);
    this.hudSpectateBar?.classList.add('hidden');
    this.hudWinnerPill?.classList.add('hidden');
  }

  public setWinnerPill(
    visible: boolean,
    mode: 'ko' | 'winner' = 'winner',
    html = '',
    accentColor = '#facc15',
  ): void {
    if (!this.hudWinnerPill) return;
    if (!visible) {
      this.hudWinnerPill.classList.add('hidden');
      return;
    }
    this.hudWinnerPill.classList.remove('hidden');
    this.hudWinnerPill.classList.toggle('ko-mode', mode === 'ko');
    this.hudWinnerPill.style.setProperty('--pill-accent', accentColor);
    this.hudWinnerPill.innerHTML = html;
  }

  public setVictoryShowcase(active: boolean): void {
    this.hudIngame?.classList.toggle('victory-showcase', active);
    this.controls.parentElement!.inert = active;
    this.diagnostics.inert = active;
    if (active) {
      this.controls.open = false;
      this.diagnostics.open = false;
      this.hudSpectateBar?.classList.add('hidden');
    }
  }

  public setSpectateBanner(visible: boolean, text?: string): void {
    if (!this.hudSpectateBar) return;
    this.hudSpectateBar.classList.toggle('hidden', !visible);
    if (visible && text && text !== this.hudSpectateBar.textContent) {
      this.hudSpectateBar.textContent = text;
    }
  }

  public setBotLobbyLabel(diff: BotDifficulty): void {
    if (this.hudBotSkills) {
      this.hudBotSkills.textContent = `4 人混战 · 3 名 ${BOT_DIFFICULTY_LABELS[diff]} AI`;
    }
  }

  public syncAudioButtons(): void {
    const muted = this.cb.isAudioMuted();
    const bgmPct = Math.round((this.cb.getSettings().bgmVolume ?? 0.48) * 100);
    if (this.btnMute) {
      this.btnMute.textContent = muted ? '🔇 静音' : '🔊 音效';
    }
    if (this.settingsAudioToggle) {
      this.settingsAudioToggle.textContent = muted ? '🔇 已静音' : '🔊 开启';
      this.settingsAudioToggle.classList.toggle('active', !muted);
    }
    if (this.settingsBgmVolume && document.activeElement !== this.settingsBgmVolume) {
      this.settingsBgmVolume.value = String(bgmPct);
    }
    if (this.settingsBgmVolumeVal) {
      this.settingsBgmVolumeVal.textContent = muted || bgmPct === 0 ? '关闭' : `${bgmPct}%`;
    }
    if (this.settingsBgmBgToggle) {
      const bgOn = this.cb.getSettings().bgmPlayInBackground === true;
      this.settingsBgmBgToggle.textContent = bgOn ? '🔊 后台继续' : '⏸ 后台暂停';
      this.settingsBgmBgToggle.classList.toggle('active', bgOn);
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
      const isVoxel = this.cb.getCharacterStyle() === 'voxel';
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

    this.screenTitle?.classList.toggle('is-paused', paused);
    if (this.menuResumeBtn) this.menuResumeBtn.classList.toggle('hidden', !paused);
    if (this.menuReturnMainBtn) this.menuReturnMainBtn.classList.toggle('hidden', !paused);
    if (this.menuStartBtn) {
      this.menuStartBtn.querySelector('strong')!.textContent = paused
        ? mode === 'economy' ? '重开经济赛' : '重新开始本局'
        : '六回合经济赛';
      this.menuStartBtn.querySelector('small')!.textContent = paused
        ? '放弃当前对局，重新开始' : '回合间购买法术与装备，争夺总冠军';
      this.menuStartBtn.classList.toggle('primary', !paused);
    }
    if (this.menuStartQuickBtn) this.menuStartQuickBtn.classList.toggle('hidden', paused);

    // Sync in-game HUD portrait with the currently selected hero
    const activeHero = HERO_CATALOG[s.selectedHero] ?? HERO_LIST[0];
    if (this.hudPlayerAvatar) {
      this.hudPlayerAvatar.src = activeHero.portraitUrl;
      this.hudPlayerAvatar.style.borderColor = activeHero.tagColor;
    }

    // Keep open setup modals visually synced when hero/map changes
    if (this.modalLoadout && !this.modalLoadout.classList.contains('hidden')) {
      this.renderQuickSetupModal();
    }
    if (this.modalEconomyHero && !this.modalEconomyHero.classList.contains('hidden')) {
      this.renderEconomyHeroModal();
    }
  }

  private renderHeroPickerGrid(
    container: HTMLElement | null,
    selectedHeroId: HeroId,
    labelText: string,
    onPick: (heroId: HeroId) => void,
  ): void {
    if (!container) return;
    const activeHero = HERO_CATALOG[selectedHeroId] ?? HERO_LIST[0];
    container.innerHTML = '';

    const heading = document.createElement('div');
    heading.className = 'hero-picker-label';
    heading.textContent = labelText;
    container.appendChild(heading);

    const grid = document.createElement('div');
    grid.className = 'hero-picker-grid';
    for (const hero of HERO_LIST) {
      const selected = hero.id === activeHero.id;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `hero-card ${selected ? 'selected' : ''}`;
      card.dataset.hero = hero.id;
      card.setAttribute('aria-pressed', String(selected));
      card.style.setProperty('--hero-accent', hero.tagColor);
      card.innerHTML = `
        <div class="hero-avatar-wrap">
          <img class="hero-avatar-img" src="${hero.portraitUrl}" alt="${hero.name}" />
          ${selected ? '<span class="hero-selected-tag">出战</span>' : ''}
        </div>
        <div class="hero-name">${hero.name}</div>
        <div class="hero-title">${hero.title}</div>
      `;
      card.onclick = () => {
        this.cb.onSelection();
        onPick(hero.id);
        container.querySelector<HTMLButtonElement>('.hero-card.selected')?.focus({ preventScroll: true });
      };
      grid.appendChild(card);
    }
    container.appendChild(grid);
  }

  public openEconomyHeroModal(): void {
    this.pendingEconomyHero = this.cb.getSettings().selectedHero;
    this.screenTitle.inert = true;
    this.modalEconomyHero?.classList.remove('hidden');
    this.renderEconomyHeroModal();
    this.econHeroPicker?.querySelector<HTMLButtonElement>('.hero-card.selected')?.focus();
  }

  public closeEconomyHeroModal(): void {
    this.modalEconomyHero?.classList.add('hidden');
    this.screenTitle.inert = false;
    this.menuStartBtn?.focus({ preventScroll: true });
  }

  private renderEconomyHeroModal(): void {
    const activeHero = HERO_CATALOG[this.pendingEconomyHero] ?? HERO_LIST[0];
    this.renderHeroPickerGrid(
      this.econHeroPicker,
      activeHero.id,
      `已选　${activeHero.name} · ${activeHero.title}`,
      (heroId) => {
        this.pendingEconomyHero = heroId;
        this.renderEconomyHeroModal();
      },
    );
  }

  public openQuickSetupModal(): void {
    if (this.cb.getScreenState() !== 'title' || this.cb.isMatchPaused()) return;
    this.screenTitle.inert = true;
    this.modalLoadout?.classList.remove('hidden');
    this.renderQuickSetupModal();
    this.quickHeroPicker?.querySelector<HTMLButtonElement>('.hero-card.selected')?.focus();
  }

  public closeQuickSetupModal(): void {
    this.modalLoadout?.classList.add('hidden');
    this.screenTitle.inert = false;
    this.menuStartQuickBtn?.focus({ preventScroll: true });
    this.renderTitleScreenState();
  }

  private renderQuickSetupModal(): void {
    if (!this.loadoutSlotsRow || !this.skillPoolGrid) return;
    const s = this.cb.getSettings();
    const activeHero = HERO_CATALOG[s.selectedHero] ?? HERO_LIST[0];

    this.renderHeroPickerGrid(
      this.quickHeroPicker,
      activeHero.id,
      `出战角色　${activeHero.name}`,
      (heroId) => {
        this.cb.onSelectHero(heroId);
      },
    );

    this.quickMapPicker?.querySelectorAll<HTMLButtonElement>('button[data-map]').forEach((btn) => {
      const m = btn.dataset.map as MapId;
      btn.setAttribute('aria-pressed', String(m === s.selectedMap));
      btn.classList.toggle('active', m === s.selectedMap && m === 'map0');
      btn.classList.toggle('map1-active', m === s.selectedMap && m === 'map1');
      btn.classList.toggle('map2-active', m === s.selectedMap && m === 'map2');
      btn.classList.toggle('map3-active', m === s.selectedMap && m === 'map3');
      btn.classList.toggle('map4-active', m === s.selectedMap && m === 'map4');
      btn.classList.toggle('map5-active', m === s.selectedMap && m === 'map5');
    });

    const allSlots: SkillId[] = ['fireball', ...s.loadout];
    const slotKeyCodes = [s.keybinds.slot0, s.keybinds.slot1, s.keybinds.slot2, s.keybinds.slot3, s.keybinds.slot4];

    this.loadoutSlotsRow.innerHTML = '';
    allSlots.forEach((skillId, idx) => {
      const def = SKILL_CATALOG[skillId];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `loadout-slot-btn ${idx === 0 ? 'locked' : ''} ${idx === this.selectedLoadoutSlot ? 'selected' : ''}`;
      btn.innerHTML = `
        <span class="loadout-slot-tag">${formatKeyCode(slotKeyCodes[idx])}</span>
        ${SKILL_ICON_SVGS[skillId]}
        <span class="skill-name">${def.name}</span>
      `;
      btn.disabled = idx === 0;
      btn.setAttribute('aria-pressed', String(idx === this.selectedLoadoutSlot));
      if (idx > 0) {
        btn.dataset.swapSlot = String(idx);
        btn.title = '左键点击选中 · 左键长按拖拽互换技能位置';
        btn.addEventListener('click', () => {
          this.selectedLoadoutSlot = idx;
          this.cb.onSelection();
          this.renderQuickSetupModal();
          this.loadoutSlotsRow?.querySelector<HTMLButtonElement>('.selected')?.focus({ preventScroll: true });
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
          ${pickedSkillInSchool ? '已选' : '未选'}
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
        card.setAttribute('aria-pressed', String(isEquipped));
        card.dataset.skill = skillId;
        card.title = `${def.name} · 冷却 ${def.cooldown}s · ${def.summary}`;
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
          this.cb.onSelection();
          this.skillPoolGrid?.querySelector<HTMLButtonElement>(`[data-skill="${skillId}"]`)?.focus({ preventScroll: true });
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
    this.renderQuickSetupModal();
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
    this.renderQuickSetupModal();
  }

  public openSettingsModal(): void {
    this.listeningBindAction = null;
    this.devPanelOpen = false;
    this.devUnlocked = false;
    if (this.settingsDevPwd) this.settingsDevPwd.value = '';
    this.settingsDevError?.classList.add('hidden');
    this.syncDeveloperPanel();
    this.screenTitle.inert = true;
    this.modalSettings?.classList.remove('hidden');
    document.getElementById('settings-close')?.focus();
    this.syncBotDifficultyButtons();
    this.renderSettingsModal();
  }

  public closeSettingsModal(): void {
    this.listeningBindAction = null;
    this.devPanelOpen = false;
    this.devUnlocked = false;
    if (this.settingsDevPwd) this.settingsDevPwd.value = '';
    this.settingsDevError?.classList.add('hidden');
    this.syncDeveloperPanel();
    this.modalSettings?.classList.add('hidden');
    this.screenTitle.inert = false;
    document.getElementById('menu-settings')?.focus({ preventScroll: true });
    savePersistedSettings(this.cb.getSettings());
    this.cb.onKeybindsUpdated();
    this.renderTitleScreenState();
  }

  private syncDeveloperPanel(): void {
    this.settingsDevPanel?.classList.toggle('hidden', !this.devPanelOpen);
    this.settingsDevGate?.classList.toggle('hidden', this.devUnlocked);
    this.settingsDevTools?.classList.toggle('hidden', !this.devUnlocked);
    if (this.settingsDevToggle) {
      this.settingsDevToggle.textContent = this.devUnlocked
        ? '🔓 已解锁'
        : this.devPanelOpen
          ? '收起'
          : '🔒 进入';
    }
  }

  private renderSettingsModal(): void {
    if (!this.settingsKeybindsList) return;
    const s = this.cb.getSettings();
    this.settingsKeybindsList.innerHTML = '';
    this.storageNotice.textContent = settingsNotice;
    this.bindNotice.textContent = this.listeningBindAction
      ? '等待输入。R、X、M、1–6 和方向键已用于对局。' : '';

    for (const action of Object.keys(KEYBIND_LABELS) as BindAction[]) {
      const row = document.createElement('div');
      row.className = 'setting-row';

      const label = document.createElement('span');
      label.textContent = KEYBIND_LABELS[action];

      const btn = document.createElement('button');
      btn.type = 'button';
      const isListening = this.listeningBindAction === action;
      btn.dataset.action = action;
      btn.setAttribute('aria-label', `${KEYBIND_LABELS[action]}，${formatKeyCode(s.keybinds[action])}`);
      btn.className = `keybind-btn ${isListening ? 'listening' : ''}`;
      btn.textContent = isListening ? '请按键...' : formatKeyCode(s.keybinds[action]);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.listeningBindAction = isListening ? null : action;
        this.renderSettingsModal();
        this.settingsKeybindsList?.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.focus({ preventScroll: true });
      });

      row.append(label, btn);
      this.settingsKeybindsList.appendChild(row);
    }
  }

  private applyRebind(code: string): void {
    if (!this.listeningBindAction) return;
    const s = this.cb.getSettings();
    if (!isBindableCode(code)) {
      this.bindNotice.textContent = '此按键已保留或不受支持，请换一个键。按 Esc 取消。';
      return;
    }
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
    this.settingsKeybindsList?.querySelector<HTMLButtonElement>(`[data-action="${targetAction}"]`)?.focus({ preventScroll: true });
  }

  private readonly onRebindKeyDown = (event: KeyboardEvent): void => {
    if (!this.listeningBindAction || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.code === 'Escape') {
      this.listeningBindAction = null;
      this.renderSettingsModal();
      return;
    }
    this.applyRebind(event.code);
  };

  private readonly onRebindMouseDown = (event: MouseEvent): void => {
    if (!this.listeningBindAction) return;
    if (event.button === 0 && event.target instanceof Element && event.target.closest('button, input, a')) {
      if (!event.target.closest('.keybind-btn')) {
        this.listeningBindAction = null;
        this.renderSettingsModal();
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.button === 2) {
      window.addEventListener('contextmenu', (e) => e.preventDefault(), { once: true });
    }
    this.applyRebind(`Mouse${event.button}`);
  };

  private readonly onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== 'Escape' || event.repeat) return;
    if (this.listeningBindAction) return;

    if (this.modalEconomyHero && !this.modalEconomyHero.classList.contains('hidden')) {
      event.preventDefault();
      this.closeEconomyHeroModal();
      return;
    }
    if (this.modalLoadout && !this.modalLoadout.classList.contains('hidden')) {
      event.preventDefault();
      this.closeQuickSetupModal();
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

  public get showingStats(): boolean {
    return this.diagnostics.open;
  }

  private updateDiagnostics(snap: HudUpdateSnapshot): void {
    const p = snap.player;
    const inputSpeed = Math.hypot(p.inputVelocity.x, p.inputVelocity.z);
    const speedCap = p.alive ? getEffectiveMoveSpeed(p, PHYSICS.MOVE_SPEED) : 0;
    const slowPct = Math.round(getSlowPenaltyFraction(p) * 100);
    const kbSpeed = Math.hypot(p.knockbackVelocity.x, p.knockbackVelocity.z);

    if (this.hudTerrain) {
      this.hudTerrain.textContent = snap.terrainSummary;
    }

    if (this.hudBotSkills) {
      const difficulty = BOT_DIFFICULTY_LABELS[this.cb.getSettings().botDifficulty];
      let label = `[${difficulty}]`;
      for (const bot of snap.wizards) {
        if (!bot.isPlayer) label += `　${bot.displayLabel.replace('AI ', '')} ${bot.alive ? Math.ceil(bot.hp) : '亡'}`;
      }
      this.hudBotSkills.textContent = label;
    }
    this.hudRadius.textContent = `半径 ${snap.shrinkSim.currentRadius.toFixed(1)} · 岩浆 ${snap.shrinkSim.getDamagePerSecond().toFixed(1)} HP/s`;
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

  }

  public updateInGameHud(snap: HudUpdateSnapshot): void {
    const p = snap.player;
    if (this.showingStats) this.updateDiagnostics(snap);
    let alive = 0;
    for (const w of snap.wizards) if (w.alive) alive++;
    this.hudAlive.textContent = `存活 ${alive}/${snap.wizards.length}`;
    if (this.hudZone) {
      const warn = snap.shrinkSim.getWarningRemaining() > 0;
      const seconds = Math.max(0, snap.shrinkSim.timeUntilNextShrink);
      this.hudZone.textContent = p.inDangerZone && p.alive
        ? `岩浆 −${snap.shrinkSim.getDamagePerSecond().toFixed(1)}/s`
        : snap.shrinkSim.continuousMode ? '持续缩圈' : `${seconds.toFixed(1)}s 缩圈`;
      this.hudZone.classList.toggle('zone-danger', p.inDangerZone && p.alive);
      this.hudZone.classList.toggle('zone-warning', !p.inDangerZone && warn);
    }

    if (this.hudSurface) {
      const tags: string[] = [];
      if (p.onIce) tags.push('冰面 · 受力翻倍');
      if (p.inQuicksand) tags.push('流沙 · 减速 35% / 抗退');
      if (p.inBlackHole) tags.push(`引力 (-${Math.round(p.blackHoleSlow * 100)}%速)`);
      if (p.inBlizzard) tags.push(`暴风雪 (-${Math.round(p.blizzardSlow * 100)}%速)`);
      if (p.chillStacks > 0 && p.chillTimer > 0) {
        tags.push(`寒冷×${p.chillStacks} (-${p.chillStacks * 10}%)`);
      }
      if (p.shieldHp > 0 && p.shieldTimer > 0) tags.push(`霸体盾 (${Math.ceil(p.shieldHp)})`);
      if (p.iceArmorTimer > 0) tags.push(`冰甲 (${p.iceArmorTimer.toFixed(1)}s)`);
      if (p.frenzyScrollTimer > 0) tags.push(`🔥狂暴 (${p.frenzyScrollTimer.toFixed(1)}s)`);
      if (p.flamewalkTimer > 0) tags.push(`🌋踏火回血 (${p.flamewalkTimer.toFixed(1)}s)`);
      if (p.flashScrollTimer > 0) tags.push(`⚡闪光护佑 (${p.flashScrollTimer.toFixed(1)}s)`);
      this.hudSurface.textContent = tags.length > 0 ? tags.join(' · ') : '';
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
      if (this.hudRoundText) {
        this.hudRoundText.textContent = `第 ${snap.currentRound} / ${ECONOMY.TOTAL_ROUNDS} 回合`;
      }
      if (this.hudScoreText) {
        this.hudScoreText.textContent = snap.standingText;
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
      const rem = p.slotCooldowns[i];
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
