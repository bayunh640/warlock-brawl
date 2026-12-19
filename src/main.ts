import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  BOT_DIFFICULTY_LABELS,
  BotController,
  type BotDifficulty,
} from './ai/BotController.ts';
import { SoundManager } from './audio/SoundManager.ts';
import {
  COMBAT,
  DEFAULT_LOADOUT,
  MAP2_PILLARS,
  MAP4_DESERT,
  MAP5_ARCANE,
  PHYSICS,
  SKILL_CATALOG,
  SKILL_SCHOOLS,
  SPAWNS,
  VISUALS,
  type ConfigurableSkillId,
  type MapId,
  type ProjectileKind,
  type SkillId,
} from './config/constants.ts';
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
  canBuySkill,
  cloneEconomyState,
  computeDerivedModifiers,
  createInitialEconomyState,
  getOwnedSkillInSchool,
  getOwnedSkills,
  getScaledSkillCooldown,
  getSkillInvestedGold,
  getSkillLevel,
  getSkillLevelScaling,
  getSkillStatPreview,
  getUpgradeCost,
  refundConsumable,
  runBotShopAI,
  sellPassiveItem,
  sellSkill,
  settleRoundEconomy,
  upgradeSkill,
  type ParticipantEconomyState,
  type SkillLevelScaling,
} from './config/economy.ts';
import {
  DEFAULT_KEYBINDS,
  KEYBIND_LABELS,
  formatKeyCode,
  loadPersistedSettings,
  savePersistedSettings,
  type BindAction,
  type PersistedSettings,
} from './config/settings.ts';
import { InputManager } from './core/InputManager.ts';
import {
  applyGravityPull,
  applyKnockback,
  checkCircleCapsuleOverlap,
  checkCircleCollision,
  clampBodyToArena,
  clampPointToCircle,
  getEffectiveMoveSpeed,
  getSlowPenaltyFraction,
  isPointOutsideArena,
  resolveWizardObstacleCollision,
  resolveWizardPairCollision,
  stepBodyPhysics,
} from './core/Physics.ts';
import { ParticleSystem } from './effects/ParticleSystem.ts';
import { ArcaneCollapseField } from './entities/ArcaneCollapse.ts';
import type { BiomeMonolith } from './entities/BiomeMonolith.ts';
import { BlizzardZone } from './entities/BlizzardZone.ts';
import { CryptSwarmWave } from './entities/CryptSwarm.ts';
import { Fireball } from './entities/Fireball.ts';
import { MeteorStrike } from './entities/MeteorStrike.ts';
import { SkeletonMage } from './entities/SkeletonMage.ts';
import { SoulHealOrb } from './entities/SoulHealOrb.ts';
import type { PillarImpactEvent } from './entities/StonePillarObstacle.ts';
import type { TreeObstacle } from './entities/TreeObstacle.ts';
import { Wizard } from './entities/Wizard.ts';
import { MapManager } from './maps/MapManager.ts';
import { ShrinkZoneSimulation, ShrinkZoneView } from './maps/ShrinkZone.ts';
import { SKILL_ICON_SVGS } from './ui/SkillIcons.ts';

interface SkillSlotUi {
  slot: HTMLElement;
  mask: HTMLElement;
  text: HTMLElement;
  skillId: SkillId | null;
  maxCd: number;
}

type ScreenState = 'title' | 'shop' | 'playing';
type MatchMode = 'economy' | 'quick';
type ShopTab = 'skills' | 'items' | 'consumables';

const MAP_CYCLE: MapId[] = ['map0', 'map1', 'map2', 'map3', 'map4', 'map5'];
const FFA_RANK_POINTS = [0, 4, 2, 1, 0] as const;

interface RoundParticipantStats {
  directDmg: number;
  indirectDmg: number;
  kills: number;
  lavaExecs: number;
  consumableUsed: string | null;
}

class WarlockBrawlGame {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly input: InputManager;
  private readonly sound = new SoundManager();
  private readonly particles: ParticleSystem;
  private readonly mapManager: MapManager;
  private readonly shrinkSim = new ShrinkZoneSimulation();
  private readonly shrinkView = new ShrinkZoneView();
  /** Persistent fixed 4-light pool: keeps NUM_POINT_LIGHTS constant forever (zero WebGL shader recompiles!). */
  private readonly spellLightPool: THREE.PointLight[] = [];
  private readonly botAIs: BotController[];

  private readonly player: Wizard;
  private readonly bots: Wizard[];
  private readonly wizards: Wizard[];
  private readonly fireballs: Fireball[] = [];
  private readonly blackHoles: ArcaneCollapseField[] = [];
  private readonly blizzards: BlizzardZone[] = [];
  private readonly meteors: MeteorStrike[] = [];
  private readonly skeletons: SkeletonMage[] = [];
  private readonly cryptSwarms: CryptSwarmWave[] = [];
  private readonly healOrbs: SoulHealOrb[] = [];

  // Ground aiming reticle & sightline
  private readonly reticleGroup = new THREE.Group();
  private readonly aimLine: THREE.Line;
  private readonly aimLinePositions = new Float32Array(6);

  // Camera follow, title orbit & screen shake
  private readonly cameraTarget = new THREE.Vector3(0, 0, 2);
  private cameraShakeIntensity = 0;
  private titleOrbitAngle = 0;

  // Fixed timestep accumulator (60Hz) + Hitstop freeze timer (40~60ms)
  private accumulator = 0;
  private lastTimestamp = 0;
  private rafId = 0;
  private hitstopTimer = 0;

  // Persistent settings, locked in-match skill loadout & screen state
  private settings: PersistedSettings;
  private screenState: ScreenState = 'title';
  private matchMode: MatchMode = 'economy';
  private matchPaused = false;
  private activeSkills: [SkillId, SkillId | null, SkillId | null, SkillId | null, SkillId | null];
  private slotCooldowns = [0, 0, 0, 0, 0];
  private skillSlotUis: SkillSlotUi[] = [];

  // 6-Round Economy Tournament state (4-Player FFA: Player + 3 Bots)
  private currentRound = 1;
  private playerEcon: ParticipantEconomyState = createInitialEconomyState();
  private botEcons: ParticipantEconomyState[] = [
    createInitialEconomyState(),
    createInitialEconomyState(),
    createInitialEconomyState(),
  ];
  private tournamentPoints = new Map<string, number>();
  private shopRoundBaseline: ParticipantEconomyState | null = null;
  private shopUndoStack: ParticipantEconomyState[] = [];
  private shopTab: ShopTab = 'skills';
  private roundSettled = false;
  private roundElimOrder: string[] = [];
  private readonly roundStats = new Map<string, RoundParticipantStats>();
  private readonly lastAttackerByVictim = new Map<string, string>();
  private lastPillarBreakerId: string | null = null;

  // Pre-match modal state
  private selectedLoadoutSlot = 1; // 1..4 (Slot 0 is locked Fireball)
  private listeningBindAction: BindAction | null = null;

  // Match timers & stats
  private matchElapsed = 0;
  private victoryTriggered = false;
  private burnParticleTimer = 0;
  private lavaRimParticleTimer = 0;

  private fireballCounter = 0;
  private blackHoleCounter = 0;
  private blizzardCounter = 0;
  private meteorCounter = 0;
  private skeletonCounter = 0;
  private swarmCounter = 0;
  private healOrbCounter = 0;
  private volleyCounter = 0;
  private hitsDealt = 0;
  private hitsTaken = 0;
  private clashCount = 0;
  private reflectCount = 0;
  private toastTimeoutId = 0;

  // Screen & Modal DOM
  private readonly screenTitle = document.getElementById('screen-title');
  private readonly modalLoadout = document.getElementById('modal-loadout');
  private readonly modalSettings = document.getElementById('modal-settings');
  private readonly modalShop = document.getElementById('modal-shop');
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

  // Shop Modal DOM
  private readonly shopRoundBadge = document.getElementById('shop-round-badge');
  private readonly shopScorePill = document.getElementById('shop-score-pill');
  private readonly shopGoldPill = document.getElementById('shop-gold-pill');
  private readonly shopIncomeBar = document.getElementById('shop-income-bar');
  private readonly shopOwnedSkills = document.getElementById('shop-owned-skills');
  private readonly shopGearTitle = document.getElementById('shop-gear-title');
  private readonly shopOwnedGear = document.getElementById('shop-owned-gear');
  private readonly shopBotIntel = document.getElementById('shop-bot-intel');
  private readonly shopCatalog = document.getElementById('shop-catalog');
  private readonly shopUndoBtn = document.getElementById('shop-undo-btn') as HTMLButtonElement | null;
  private readonly shopResetBtn = document.getElementById('shop-reset-btn') as HTMLButtonElement | null;
  private readonly shopStartRoundBtn = document.getElementById('shop-start-round');
  private readonly shopTabSkillsBtn = document.getElementById('shop-tab-skills');
  private readonly shopTabItemsBtn = document.getElementById('shop-tab-items');
  private readonly shopTabConsumablesBtn = document.getElementById('shop-tab-consumables');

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
  private readonly settingsBloomToggle = document.getElementById('settings-bloom-toggle');
  private readonly settingsShadowToggle = document.getElementById('settings-shadow-toggle');
  private readonly settingsModelToggle = document.getElementById('settings-model-toggle');
  private readonly sunLight: THREE.DirectionalLight;
  private perfFrames = 0;
  private perfElapsed = 0;
  private currentFps = 60;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private readonly hudToast = document.getElementById('hud-toast');
  private readonly deathBanner = document.getElementById('death-banner');
  private readonly deathTitle = document.getElementById('death-title');
  private readonly deathSub = document.getElementById('death-sub');
  private readonly deathScoreboard = document.getElementById('death-scoreboard');
  private readonly btnRespawn = document.getElementById('btn-respawn');
  private readonly victoryBanner = document.getElementById('victory-banner');
  private readonly victoryTitle = document.getElementById('victory-title');
  private readonly victorySub = document.getElementById('victory-sub');
  private readonly victoryScoreboard = document.getElementById('victory-scoreboard');
  private readonly btnVictoryReplay = document.getElementById('btn-victory-replay');
  private readonly vicTime = document.getElementById('vic-time');
  private readonly vicHits = document.getElementById('vic-hits');
  private readonly vicSpecial = document.getElementById('vic-special');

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

  constructor(container: HTMLElement) {
    this.container = container;
    this.settings = loadPersistedSettings();
    if (this.settings.muted) {
      this.sound.toggleMute();
    }
    this.activeSkills = ['fireball', ...this.settings.loadout];

    // 1. Renderer (capped DPR <= 1.5 for crisp visuals without 4K fill-rate lag)
    const dpr = Math.min(window.devicePixelRatio, 1.5);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.info.autoReset = false;
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Camera & Lighting
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      45,
      window.innerWidth / window.innerHeight,
      0.1,
      150,
    );
    this.camera.position.set(0, VISUALS.CAMERA_OFFSET_Y, VISUALS.CAMERA_OFFSET_Z + 4);
    this.camera.lookAt(this.cameraTarget);

    const { hemi, sun, rim } = this.setupLighting();
    this.sunLight = sun;
    this.renderer.shadowMap.enabled = this.settings.shadowsEnabled;
    this.sunLight.castShadow = this.settings.shadowsEnabled;

    // Fixed persistent 4-light pool (never added/removed -> zero NUM_POINT_LIGHTS shader recompiles!)
    for (let i = 0; i < 4; i++) {
      const pl = new THREE.PointLight(0xff8c2b, 0, 12.0, 1.8);
      pl.position.set(0, -100, 0);
      this.scene.add(pl);
      this.spellLightPool.push(pl);
    }

    // 2b. HDR Selective Bloom post-processing (2x MSAA + half-res bloom for 60 FPS smoothness)
    const initW = Math.max(1, window.innerWidth);
    const initH = Math.max(1, window.innerHeight);
    const renderTarget = new THREE.WebGLRenderTarget(initW, initH, {
      type: THREE.HalfFloatType,
      samples: this.renderer.capabilities.isWebGL2 ? 2 : 0,
    });
    this.composer = new EffectComposer(this.renderer, renderTarget);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(initW, initH);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(initW * 0.5)), Math.max(1, Math.floor(initH * 0.5))),
      0.48,
      0.44,
      1.18,
    );
    this.bloomPass.enabled = this.settings.bloomEnabled;
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // 3. Map Manager + Smooth Circular Lava Shrink Zone
    this.mapManager = new MapManager(this.scene, hemi, sun, rim);
    const queryMap = new URLSearchParams(window.location.search).get('map');
    const initialMap: MapId = MAP_CYCLE.includes(queryMap as MapId)
      ? (queryMap as MapId)
      : this.settings.selectedMap;
    this.settings.selectedMap = initialMap;
    this.mapManager.loadMap(initialMap);
    this.scene.add(this.shrinkView.root);

    // 4. Input & Effects
    this.input = new InputManager(this.renderer.domElement, this.settings.keybinds);
    this.input.setGameActive(false);
    this.particles = new ParticleSystem(this.scene);

    const unlockAudio = () => this.sound.unlock();
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });

    // 5. Aiming Reticle & Sightline
    this.aimLine = this.buildAimIndicators();

    const customModelUrl = new URLSearchParams(window.location.search).get('model');
    const initialModelStyle =
      customModelUrl && customModelUrl !== 'voxel'
        ? 'glb'
        : this.settings.characterStyle;
    const resolvedGltfUrl =
      customModelUrl && customModelUrl !== 'glb' && customModelUrl !== 'voxel'
        ? customModelUrl
        : VISUALS.DEFAULT_WIZARD_GLTF_URL;

    // 6. Entities: 4-Player Free-For-All (Player + 3 Distinct Random-Loadout Bots)
    this.player = new Wizard({
      id: 'player',
      role: 'player',
      spawnX: SPAWNS.PLAYER.x,
      spawnZ: SPAWNS.PLAYER.z,
      palette: VISUALS.PLAYER_COLORS,
      label: '玩家',
      modelStyle: initialModelStyle,
      voxelArchetype: 'neon_cat',
      gltfUrl: resolvedGltfUrl,
    });

    this.bots = VISUALS.BOT_ROSTER.map(
      (cfg, idx) =>
        new Wizard({
          id: cfg.id,
          role: 'bot',
          spawnX: SPAWNS.BOTS[idx].x,
          spawnZ: SPAWNS.BOTS[idx].z,
          palette: cfg.palette,
          label: cfg.label,
          modelStyle: initialModelStyle,
          gltfTintHex: cfg.gltfTintHex,
          gltfUrl: resolvedGltfUrl,
        }),
    );
    this.botAIs = this.bots.map(() => new BotController());

    this.wizards = [this.player, ...this.bots];
    for (const w of this.wizards) {
      this.scene.add(w.root);
      this.tournamentPoints.set(w.id, 0);
    }

    for (let i = 0; i < this.botAIs.length; i++) {
      this.botAIs[i].setDifficulty(this.settings.botDifficulty);
      this.botAIs[i].resetWithRandomLoadout();
    }
    this.player.facePoint(0, 0);
    for (const bot of this.bots) {
      bot.facePoint(0, 0);
    }

    this.bindMenuAndHudEvents();
    this.renderTitleScreenState();
    this.syncAudioButtons();
    this.syncGraphicsButtons();
    this.syncBotDifficultyButtons();
    this.syncMapButtons();

    // Expose lightweight live performance & scene debug handle for Chrome DevTools inspection
    (window as unknown as Record<string, unknown>).__warlockDebug = () => ({
      fps: this.currentFps,
      drawCalls: this.lastDrawCalls,
      triangles: this.lastTriangles,
      bloomEnabled: this.settings.bloomEnabled,
      shadowsEnabled: this.settings.shadowsEnabled,
      screenState: this.screenState,
      map: this.mapManager.getCurrentMapId(),
      activeFireballs: this.fireballs.length,
      activeBlizzards: this.blizzards.length,
      activeCollapses: this.blackHoles.length,
      activeMeteors: this.meteors.length,
      activeSkeletons: this.skeletons.length,
    });

    // Optional ?autostart=1 convenience flag
    if (new URLSearchParams(window.location.search).get('autostart') === '1') {
      this.startGame();
    }

    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onRebindKeyDown, true);
    window.addEventListener('mousedown', this.onRebindMouseDown, true);
    window.addEventListener('keydown', this.onGlobalKeyDown);

    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private setupLighting(): {
    hemi: THREE.HemisphereLight;
    sun: THREE.DirectionalLight;
    rim: THREE.DirectionalLight;
  } {
    const hemi = new THREE.HemisphereLight(0x9ec5ff, 0x1a2234, 0.9);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4e0, 1.55);
    sun.position.set(16, 32, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.camera.near = 5;
    sun.shadow.camera.far = 85;
    const d = PHYSICS.ARENA_RADIUS + 4;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x38bdf8, 0.45);
    rim.position.set(-18, 12, -16);
    this.scene.add(rim);

    return { hemi, sun, rim };
  }

  /* ============================================================================
   * Title Screen, Skill Loadout Modal, Settings Modal & Exit Flow
   * ========================================================================== */

  private bindMenuAndHudEvents(): void {
    // Title screen map buttons
    this.titleMapPicker?.querySelectorAll<HTMLButtonElement>('button[data-map]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mapId = btn.dataset.map as MapId;
        this.settings.selectedMap = mapId;
        savePersistedSettings(this.settings);
        this.mapManager.loadMap(mapId);
        this.renderTitleScreenState();
        this.syncMapButtons();
      });
    });

    // Title screen primary navigation
    this.menuResumeBtn?.addEventListener('click', () => this.resumeGame());
    this.menuReturnMainBtn?.addEventListener('click', () => this.returnToTitle());
    this.menuStartBtn?.addEventListener('click', () => {
      if (this.matchPaused && this.matchMode === 'quick') {
        this.startQuickGame();
      } else {
        this.startEconomyTournament();
      }
    });
    this.menuStartQuickBtn?.addEventListener('click', () => this.startQuickGame());
    this.menuLoadoutBtn?.addEventListener('click', () => this.openLoadoutModal());
    document.getElementById('menu-settings')?.addEventListener('click', () => this.openSettingsModal());
    document.getElementById('exit-return')?.addEventListener('click', () => this.returnToTitle());

    // Economy Shop modal controls (supports both one-click reset and right-click undo!)
    document.getElementById('shop-return-menu')?.addEventListener('click', () => this.returnToTitle());
    this.shopUndoBtn?.addEventListener('click', () => this.undoLastShopAction());
    this.shopResetBtn?.addEventListener('click', () => this.resetRoundShopPurchases());
    this.modalShop?.addEventListener('contextmenu', (e) => {
      if (this.screenState !== 'shop') return;
      e.preventDefault();
      this.undoLastShopAction();
    });
    this.shopStartRoundBtn?.addEventListener('click', () => this.launchEconomyRound());
    this.shopTabSkillsBtn?.addEventListener('click', () => {
      this.shopTab = 'skills';
      this.renderShopModal();
    });
    this.shopTabItemsBtn?.addEventListener('click', () => {
      this.shopTab = 'items';
      this.renderShopModal();
    });
    this.shopTabConsumablesBtn?.addEventListener('click', () => {
      this.shopTab = 'consumables';
      this.renderShopModal();
    });

    // Loadout modal controls
    document.getElementById('loadout-close')?.addEventListener('click', () => this.closeLoadoutModal());
    document.getElementById('loadout-confirm')?.addEventListener('click', () => this.closeLoadoutModal());
    document.getElementById('loadout-reset')?.addEventListener('click', () => {
      this.settings.loadout = [...DEFAULT_LOADOUT];
      savePersistedSettings(this.settings);
      this.renderLoadoutModal();
      this.renderTitleScreenState();
    });

    // Settings modal controls
    document.getElementById('settings-close')?.addEventListener('click', () => this.closeSettingsModal());
    document.getElementById('settings-save')?.addEventListener('click', () => this.closeSettingsModal());
    document.getElementById('settings-reset')?.addEventListener('click', () => {
      this.listeningBindAction = null;
      this.settings.keybinds = { ...DEFAULT_KEYBINDS };
      this.input.setKeybinds(this.settings.keybinds);
      savePersistedSettings(this.settings);
      this.renderSettingsModal();
    });
    this.settingsAudioToggle?.addEventListener('click', () => {
      this.toggleAudioMute();
    });
    this.settingsBloomToggle?.addEventListener('click', () => {
      this.settings.bloomEnabled = !this.settings.bloomEnabled;
      this.bloomPass.enabled = this.settings.bloomEnabled;
      savePersistedSettings(this.settings);
      this.syncGraphicsButtons();
    });
    this.settingsShadowToggle?.addEventListener('click', () => {
      this.settings.shadowsEnabled = !this.settings.shadowsEnabled;
      this.renderer.shadowMap.enabled = this.settings.shadowsEnabled;
      this.sunLight.castShadow = this.settings.shadowsEnabled;
      this.renderer.shadowMap.needsUpdate = true;
      savePersistedSettings(this.settings);
      this.syncGraphicsButtons();
    });
    this.settingsModelToggle?.addEventListener('click', () => {
      this.settings.characterStyle = this.settings.characterStyle === 'voxel' ? 'glb' : 'voxel';
      for (const w of this.wizards) {
        w.setModelStyle(this.settings.characterStyle, VISUALS.DEFAULT_WIZARD_GLTF_URL);
      }
      savePersistedSettings(this.settings);
      this.syncGraphicsButtons();
    });
    this.settingsBotDiffGroup?.querySelectorAll<HTMLButtonElement>('button[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const diff = btn.dataset.diff as BotDifficulty;
        this.settings.botDifficulty = diff;
        for (const ai of this.botAIs) ai.setDifficulty(diff);
        savePersistedSettings(this.settings);
        this.syncBotDifficultyButtons();
      });
    });

    // In-game HUD controls
    document.getElementById('btn-back-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.returnToTitle();
    });
    document.getElementById('btn-death-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.returnToTitle();
    });
    document.getElementById('btn-victory-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.returnToTitle();
    });
    document.getElementById('btn-victory-replay')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handlePostRoundAction();
    });
    document.getElementById('btn-respawn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handlePostRoundAction();
    });

    this.btnMap0?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.switchMap('map0');
    });
    this.btnMap1?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.switchMap('map1');
    });
    this.btnMap2?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.switchMap('map2');
    });
    this.btnMap3?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.switchMap('map3');
    });
    this.btnMap4?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.switchMap('map4');
    });
    this.btnMap5?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.switchMap('map5');
    });
    document.getElementById('btn-reset')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.resetRound();
    });
    document.getElementById('btn-shrink')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.triggerManualShrink();
    });
    this.btnMute?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleAudioMute();
    });
  }

  private toggleAudioMute(): void {
    const muted = this.sound.toggleMute();
    this.settings.muted = muted;
    savePersistedSettings(this.settings);
    this.syncAudioButtons();
  }

  private syncAudioButtons(): void {
    const muted = this.sound.isMuted();
    if (this.btnMute) {
      this.btnMute.textContent = muted ? '🔇 静音' : '🔊 音效';
    }
    if (this.settingsAudioToggle) {
      this.settingsAudioToggle.textContent = muted ? '🔇 已静音' : '🔊 开启';
      this.settingsAudioToggle.classList.toggle('active', !muted);
    }
  }

  private syncBotDifficultyButtons(): void {
    const cur = this.settings.botDifficulty;
    this.settingsBotDiffGroup?.querySelectorAll<HTMLButtonElement>('button[data-diff]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.diff === cur);
    });
  }

  private renderTitleScreenState(): void {
    // Pause-state button adaptation (ESC submenu offers Resume + Return to Main Menu to edit loadout!)
    if (this.menuResumeBtn) {
      this.menuResumeBtn.classList.toggle('hidden', !this.matchPaused);
    }
    if (this.menuReturnMainBtn) {
      this.menuReturnMainBtn.classList.toggle('hidden', !this.matchPaused);
    }
    if (this.menuStartBtn) {
      this.menuStartBtn.textContent = this.matchPaused
        ? this.matchMode === 'economy'
          ? '重开 6 回合经济赛'
          : '重新开始本局'
        : '开始 6 回合经济赛（商店发育）';
      this.menuStartBtn.classList.toggle('primary', !this.matchPaused);
    }
    if (this.menuStartQuickBtn) {
      this.menuStartQuickBtn.classList.toggle('hidden', this.matchPaused);
    }
    if (this.menuLoadoutBtn) {
      this.menuLoadoutBtn.disabled = this.matchPaused;
      this.menuLoadoutBtn.textContent = this.matchPaused
        ? '技能配置（请先返回主菜单修改）'
        : '技能配置（自由对局 4 格）';
    }

    // Highlight selected map on title screen
    this.titleMapPicker?.querySelectorAll<HTMLButtonElement>('button[data-map]').forEach((btn) => {
      const m = btn.dataset.map as MapId;
      btn.classList.toggle('active', m === this.settings.selectedMap && m === 'map0');
      btn.classList.toggle('map1-active', m === this.settings.selectedMap && m === 'map1');
      btn.classList.toggle('map2-active', m === this.settings.selectedMap && m === 'map2');
      btn.classList.toggle('map3-active', m === this.settings.selectedMap && m === 'map3');
      btn.classList.toggle('map4-active', m === this.settings.selectedMap && m === 'map4');
      btn.classList.toggle('map5-active', m === this.settings.selectedMap && m === 'map5');
    });

    // Show current 5-skill preview chips
    if (this.titleLoadoutPreview) {
      const slots: SkillId[] = ['fireball', ...this.settings.loadout];
      const keys = [
        this.settings.keybinds.slot0,
        this.settings.keybinds.slot1,
        this.settings.keybinds.slot2,
        this.settings.keybinds.slot3,
        this.settings.keybinds.slot4,
      ];
      this.titleLoadoutPreview.innerHTML = slots
        .map((id, i) => {
          const def = SKILL_CATALOG[id];
          return `<span class="preview-chip ${i === 0 ? 'fixed' : ''}">[${formatKeyCode(keys[i])}] ${def.name}</span>`;
        })
        .join('');
    }
  }

  private openLoadoutModal(): void {
    if (this.screenState !== 'title' || this.matchPaused) return; // Strictly locked during active match!
    this.modalLoadout?.classList.remove('hidden');
    this.renderLoadoutModal();
  }

  private closeLoadoutModal(): void {
    this.modalLoadout?.classList.add('hidden');
    this.renderTitleScreenState();
  }

  private renderLoadoutModal(): void {
    if (!this.loadoutSlotsRow || !this.skillPoolGrid) return;

    const allSlots: SkillId[] = ['fireball', ...this.settings.loadout];
    const slotKeyCodes = [
      this.settings.keybinds.slot0,
      this.settings.keybinds.slot1,
      this.settings.keybinds.slot2,
      this.settings.keybinds.slot3,
      this.settings.keybinds.slot4,
    ];

    this.loadoutSlotsRow.innerHTML = '';
    allSlots.forEach((skillId, idx) => {
      const def = SKILL_CATALOG[skillId];
      const schoolInfo = SKILL_SCHOOLS.find((s) => s.id === def.school);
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
        btn.addEventListener('click', () => {
          this.selectedLoadoutSlot = idx;
          this.renderLoadoutModal();
        });
      }
      this.loadoutSlotsRow!.appendChild(btn);
    });

    // Grouped 5-school Skill Tree (at most 1 skill per school, 4 total)
    this.skillPoolGrid.innerHTML = '';
    for (const school of SKILL_SCHOOLS) {
      const section = document.createElement('div');
      section.className = 'school-section';

      const pickedSkillInSchool = this.settings.loadout.find(
        (id) => SKILL_CATALOG[id].school === school.id,
      );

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
        const equippedIdx = this.settings.loadout.indexOf(skillId);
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

  /**
   * Enforces the 5-school skill tree rule: at most 1 skill per school, 4 configurable skills total.
   */
  private assignSkillToSlot(slotIndex: number, skillId: ConfigurableSkillId): void {
    const loadoutIdx = slotIndex - 1;
    if (loadoutIdx < 0 || loadoutIdx > 3) return;

    const targetSchool = SKILL_CATALOG[skillId].school;
    const sameSchoolIdx = this.settings.loadout.findIndex(
      (id) => SKILL_CATALOG[id].school === targetSchool,
    );

    if (sameSchoolIdx !== -1) {
      // School already has an equipped skill: replace it directly so never >1 per school!
      this.settings.loadout[sameSchoolIdx] = skillId;
      this.selectedLoadoutSlot = sameSchoolIdx + 1;
    } else {
      // Unused school: assign into currently selected slot & advance selection
      this.settings.loadout[loadoutIdx] = skillId;
      this.selectedLoadoutSlot = (slotIndex % 4) + 1;
    }

    savePersistedSettings(this.settings);
    this.renderLoadoutModal();
    this.renderTitleScreenState();
  }

  private openSettingsModal(): void {
    this.listeningBindAction = null;
    this.modalSettings?.classList.remove('hidden');
    this.syncBotDifficultyButtons();
    this.renderSettingsModal();
  }

  private closeSettingsModal(): void {
    this.listeningBindAction = null;
    this.modalSettings?.classList.add('hidden');
    this.input.setKeybinds(this.settings.keybinds);
    savePersistedSettings(this.settings);
    this.renderTitleScreenState();
  }

  private renderSettingsModal(): void {
    if (!this.settingsKeybindsList) return;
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
      btn.textContent = isListening ? '请按键...' : formatKeyCode(this.settings.keybinds[action]);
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
    const targetAction = this.listeningBindAction;
    const oldCode = this.settings.keybinds[targetAction];

    // If another action already uses this key, swap cleanly
    for (const act of Object.keys(this.settings.keybinds) as BindAction[]) {
      if (act !== targetAction && this.settings.keybinds[act] === code) {
        this.settings.keybinds[act] = oldCode;
      }
    }

    this.settings.keybinds[targetAction] = code;
    this.listeningBindAction = null;
    this.input.setKeybinds(this.settings.keybinds);
    savePersistedSettings(this.settings);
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
    // Allow clicking left/right mouse only for skill slots (or any action)
    event.preventDefault();
    event.stopPropagation();
    this.applyRebind(`Mouse${event.button}`);
  };

  private readonly onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== 'Escape' || event.repeat) return;
    if (this.listeningBindAction) return;

    // Close open modal first if any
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

    // ESC toggles Main Menu seamlessly during an active match
    if (this.screenState === 'playing') {
      event.preventDefault();
      this.pauseToTitle();
    } else if (this.screenState === 'title' && this.matchPaused) {
      event.preventDefault();
      this.resumeGame();
    }
  };

  private pauseToTitle(): void {
    this.screenState = 'title';
    this.matchPaused = true;
    this.input.setGameActive(false);
    this.hudIngame?.classList.add('hidden');
    this.screenTitle?.classList.remove('hidden');
    this.renderTitleScreenState();
  }

  private resumeGame(): void {
    if (!this.matchPaused) return;
    this.screenState = 'playing';
    this.matchPaused = false;
    this.input.setKeybinds(this.settings.keybinds);
    this.buildInGameSkillBar();
    this.screenTitle?.classList.add('hidden');
    this.modalSettings?.classList.add('hidden');
    this.hudIngame?.classList.remove('hidden');
    this.input.setGameActive(true);
  }

  private startGame(): void {
    this.startQuickGame();
  }

  private startQuickGame(): void {
    this.sound.unlock();
    this.listeningBindAction = null;
    this.matchMode = 'quick';
    this.screenState = 'playing';
    this.matchPaused = false;
    this.roundSettled = false;

    // Lock the 5-skill loadout for the match (Fireball + 4 chosen skills)
    this.activeSkills = ['fireball', ...this.settings.loadout];
    this.input.setKeybinds(this.settings.keybinds);

    this.screenTitle?.classList.add('hidden');
    this.modalLoadout?.classList.add('hidden');
    this.modalSettings?.classList.add('hidden');
    this.modalShop?.classList.add('hidden');
    this.hudIngame?.classList.remove('hidden');
    this.hudRoundBar?.classList.add('hidden');

    this.buildInGameSkillBar();
    this.mapManager.loadMap(this.settings.selectedMap);
    this.resetWizardsAndCounters();
    this.syncMapButtons();
    this.input.setGameActive(true);
    this.showToast(
      `4 人混战自由对局开始！3 名 [${BOT_DIFFICULTY_LABELS[this.settings.botDifficulty]} AI] 已随机配装就位`,
    );
  }

  private startEconomyTournament(): void {
    this.sound.unlock();
    this.listeningBindAction = null;
    this.matchMode = 'economy';
    this.matchPaused = false;
    this.currentRound = 1;
    this.roundSettled = false;
    this.playerEcon = createInitialEconomyState();
    this.botEcons = this.bots.map(() => createInitialEconomyState());
    for (const w of this.wizards) {
      this.tournamentPoints.set(w.id, 0);
    }
    for (let i = 0; i < this.botEcons.length; i++) {
      runBotShopAI(this.botEcons[i], this.botAIs[i].difficulty, 1);
    }
    this.shopTab = 'skills';
    this.openShopModal();
  }

  private openShopModal(): void {
    this.screenState = 'shop';
    this.matchPaused = false;
    this.input.setGameActive(false);
    this.clearProjectilesAndFields();
    this.shopRoundBaseline = cloneEconomyState(this.playerEcon);
    this.shopUndoStack.length = 0;
    this.deathBanner?.classList.remove('visible');
    this.victoryBanner?.classList.remove('visible');
    this.screenTitle?.classList.add('hidden');
    this.modalLoadout?.classList.add('hidden');
    this.modalSettings?.classList.add('hidden');
    this.hudIngame?.classList.add('hidden');
    this.modalShop?.classList.remove('hidden');
    this.renderShopModal();
  }

  private runShopTransaction(mutate: (state: ParticipantEconomyState) => boolean): void {
    const prev = cloneEconomyState(this.playerEcon);
    if (mutate(this.playerEcon)) {
      this.shopUndoStack.push(prev);
      this.renderShopModal();
    }
  }

  private undoLastShopAction(): void {
    const prev = this.shopUndoStack.pop();
    if (!prev) return;
    this.playerEcon = prev;
    this.renderShopModal();
  }

  private resetRoundShopPurchases(): void {
    if (!this.shopRoundBaseline || this.shopUndoStack.length === 0) return;
    this.playerEcon = cloneEconomyState(this.shopRoundBaseline);
    this.shopUndoStack.length = 0;
    this.renderShopModal();
  }

  private launchEconomyRound(): void {
    this.sound.unlock();
    this.screenState = 'playing';
    this.matchPaused = false;
    this.roundSettled = false;
    this.activeSkills = [...this.playerEcon.slots];
    this.input.setKeybinds(this.settings.keybinds);

    this.modalShop?.classList.add('hidden');
    this.screenTitle?.classList.add('hidden');
    this.hudIngame?.classList.remove('hidden');
    this.hudRoundBar?.classList.remove('hidden');

    this.clearProjectilesAndFields();
    this.mapManager.loadMap(this.settings.selectedMap);
    this.resetWizardsAndCounters();
    this.buildInGameSkillBar();
    this.syncMapButtons();
    this.input.setGameActive(true);
    this.showToast(
      `第 ${this.currentRound} / ${ECONOMY.TOTAL_ROUNDS} 回合 · 4 人混战开战！`,
    );
  }

  private handlePostRoundAction(): void {
    if (this.matchMode !== 'economy') {
      this.resetRound();
      return;
    }
    if (this.currentRound <= ECONOMY.TOTAL_ROUNDS && this.roundSettled && this.playerEcon.lastBreakdown) {
      if (this.playerEcon.lastBreakdown.roundNumber >= ECONOMY.TOTAL_ROUNDS) {
        this.startEconomyTournament();
      } else {
        this.openShopModal();
      }
      return;
    }
    this.resetRound();
  }

  private getTournamentStandingOrder(): Wizard[] {
    return [...this.wizards].sort((a, b) => {
      const pa = this.tournamentPoints.get(a.id) ?? 0;
      const pb = this.tournamentPoints.get(b.id) ?? 0;
      if (pb !== pa) return pb - pa;
      const ea = this.getEconomyForWizard(a);
      const eb = this.getEconomyForWizard(b);
      return (eb?.wins ?? 0) - (ea?.wins ?? 0);
    });
  }

  private getPlayerStandingText(): string {
    const order = this.getTournamentStandingOrder();
    const rank = order.findIndex((w) => w.id === this.player.id) + 1;
    const pts = this.tournamentPoints.get(this.player.id) ?? 0;
    return `4人混战 · 你 #${rank} (${pts}分)`;
  }

  private renderShopModal(): void {
    if (!this.modalShop) return;
    const p = this.playerEcon;

    if (this.shopRoundBadge) {
      this.shopRoundBadge.textContent = `第 ${this.currentRound} / ${ECONOMY.TOTAL_ROUNDS} 回合`;
    }
    if (this.shopScorePill) {
      this.shopScorePill.textContent = this.getPlayerStandingText();
    }
    if (this.shopGoldPill) {
      this.shopGoldPill.textContent = `💰 ${p.gold} G`;
    }
    const undoDepth = this.shopUndoStack.length;
    if (this.shopUndoBtn) {
      this.shopUndoBtn.disabled = undoDepth === 0;
      this.shopUndoBtn.textContent = undoDepth > 0 ? `↶ 撤销 (右键 · ${undoDepth})` : '↶ 撤销 (右键)';
    }
    if (this.shopResetBtn) {
      this.shopResetBtn.disabled = undoDepth === 0;
    }
    if (this.shopStartRoundBtn) {
      this.shopStartRoundBtn.textContent = `开始第 ${this.currentRound} 回合 ▶`;
    }

    // Round settlement breakdown banner (from Round 2 onwards)
    if (this.shopIncomeBar) {
      const bd = p.lastBreakdown;
      if (bd) {
        this.shopIncomeBar.classList.remove('hidden');
        this.shopIncomeBar.classList.toggle('lost', !bd.wonRound);
        const parts: string[] = [
          `第 ${bd.roundNumber} 回合${bd.wonRound ? '胜出' : '落败'}`,
          `回合低保 +${bd.stipend}G`,
        ];
        if (bd.damageGold > 0) parts.push(`伤害赏金 +${bd.damageGold}G`);
        if (bd.killGold > 0) parts.push(`击杀 +${bd.killGold}G`);
        if (bd.lavaExecGold > 0) parts.push(`🔥熔岩处决 +${bd.lavaExecGold}G`);
        parts.push(`${bd.wonRound ? '胜场' : '连败补贴'} +${bd.resultGold}G`);
        if (bd.firstOutGold > 0) parts.push(`🕊️首淘抚恤 +${bd.firstOutGold}G`);
        if (bd.savingsGold > 0) parts.push(`余韵 +${bd.savingsGold}G`);
        this.shopIncomeBar.innerHTML = `${parts.join(' · ')} &nbsp;⇒&nbsp; <strong>本轮共入账 +${bd.total} G</strong>`;
      } else {
        this.shopIncomeBar.classList.add('hidden');
      }
    }

    // Owned 5 skill slots strip
    if (this.shopOwnedSkills) {
      this.shopOwnedSkills.innerHTML = '';
      p.slots.forEach((skillId, idx) => {
        const card = document.createElement('div');
        if (!skillId) {
          card.className = 'shop-slot-card empty';
          card.innerHTML = `<span>槽位 ${idx + 1}</span><span>空位</span>`;
          this.shopOwnedSkills!.appendChild(card);
          return;
        }
        const def = SKILL_CATALOG[skillId];
        const lv = getSkillLevel(p, skillId);
        const upCost = getUpgradeCost(lv);
        card.className = `shop-slot-card ${lv === 2 ? 'lv2' : lv === 3 ? 'lv3' : ''}`;
        card.innerHTML = `
          ${SKILL_ICON_SVGS[skillId]}
          <span class="skill-name">${def.name}</span>
          <span class="shop-slot-lv">Lv.${lv}${lv === 3 ? ' MAX' : ''}</span>
          <div class="shop-slot-btns"></div>
        `;
        const btnWrap = card.querySelector('.shop-slot-btns') as HTMLElement;
        if (upCost !== null) {
          const upBtn = document.createElement('button');
          upBtn.type = 'button';
          upBtn.className = 'shop-tiny-btn';
          upBtn.textContent = `升Lv.${lv + 1} (${upCost}G)`;
          upBtn.disabled = p.gold < upCost;
          upBtn.onclick = () => {
            this.runShopTransaction((state) => upgradeSkill(state, skillId).ok);
          };
          btnWrap.appendChild(upBtn);
        }
        if (idx > 0) {
          const refund = Math.floor(getSkillInvestedGold(p, skillId as ConfigurableSkillId) * ECONOMY.SELL_REFUND_RATIO);
          const sellBtn = document.createElement('button');
          sellBtn.type = 'button';
          sellBtn.className = 'shop-tiny-btn sell';
          sellBtn.textContent = `卖+${refund}G`;
          sellBtn.onclick = () => {
            this.runShopTransaction((state) => sellSkill(state, skillId as ConfigurableSkillId).ok);
          };
          btnWrap.appendChild(sellBtn);
        }
        this.shopOwnedSkills!.appendChild(card);
      });
    }

    // Owned passive items + consumable strip
    if (this.shopGearTitle) {
      this.shopGearTitle.textContent = `装备栏 (${p.items.length}/${ECONOMY.MAX_PASSIVE_ITEMS}) 与 本回合药剂 (${p.consumable ? 1 : 0}/1)`;
    }
    if (this.shopOwnedGear) {
      this.shopOwnedGear.innerHTML = '';
      if (p.items.length === 0 && !p.consumable) {
        this.shopOwnedGear.innerHTML = '<span class="shop-gear-empty">暂无装备与药剂（点击下方商店购买）</span>';
      } else {
        for (const itemId of p.items) {
          const item = PASSIVE_ITEM_CATALOG[itemId];
          const refund = Math.floor(item.cost * ECONOMY.SELL_REFUND_RATIO);
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'shop-gear-chip';
          chip.title = `${item.summary}（点击半价出售 +${refund}G）`;
          chip.textContent = `${item.icon} ${item.name} [卖+${refund}G]`;
          chip.onclick = () => {
            this.runShopTransaction((state) => sellPassiveItem(state, itemId).ok);
          };
          this.shopOwnedGear.appendChild(chip);
        }
        if (p.consumable) {
          const cons = CONSUMABLE_CATALOG[p.consumable];
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'shop-gear-chip consumable';
          chip.title = `${cons.summary}（开战前点击全额退换 +${cons.cost}G）`;
          chip.textContent = `${cons.icon} ${cons.name} [退+${cons.cost}G]`;
          chip.onclick = () => {
            this.runShopTransaction((state) => refundConsumable(state) > 0);
          };
          this.shopOwnedGear.appendChild(chip);
        }
      }
    }

    // 3-Enemy FFA Bot Intel Strip (so player can counter-build the lobby!)
    if (this.shopBotIntel) {
      const diffText = BOT_DIFFICULTY_LABELS[this.settings.botDifficulty];
      const rows = this.bots.map((bot, idx) => {
        const b = this.botEcons[idx];
        const pts = this.tournamentPoints.get(bot.id) ?? 0;
        const botSkillsText = getOwnedSkills(b)
          .map((id) => `${SKILL_CATALOG[id].name}Lv.${getSkillLevel(b, id)}`)
          .join('·');
        const botItemsText =
          b.items.length > 0
            ? b.items.map((id) => `${PASSIVE_ITEM_CATALOG[id].icon}${PASSIVE_ITEM_CATALOG[id].name}`).join('/')
            : '无装备';
        const botConsText = b.consumable ? `·${CONSUMABLE_CATALOG[b.consumable].icon}` : '';
        return `<div><strong>${bot.displayLabel} (${pts}分)</strong>：${botSkillsText} ｜ ${botItemsText}${botConsText}</div>`;
      });
      this.shopBotIntel.innerHTML = `<div style="margin-bottom:3px;"><strong>4 人混战对手情报 [${diffText} AI]（每回合前四积分 +4/+2/+1/+0）：</strong></div>${rows.join('')}`;
    }

    // Sync tab buttons
    this.shopTabSkillsBtn?.classList.toggle('active', this.shopTab === 'skills');
    this.shopTabSkillsBtn?.classList.toggle('secondary', this.shopTab !== 'skills');
    this.shopTabItemsBtn?.classList.toggle('active', this.shopTab === 'items');
    this.shopTabItemsBtn?.classList.toggle('secondary', this.shopTab !== 'items');
    this.shopTabConsumablesBtn?.classList.toggle('active', this.shopTab === 'consumables');
    this.shopTabConsumablesBtn?.classList.toggle('secondary', this.shopTab !== 'consumables');

    // Render active shop catalog tab
    if (!this.shopCatalog) return;
    this.shopCatalog.innerHTML = '';

    if (this.shopTab === 'skills') {
      for (const school of SKILL_SCHOOLS) {
        const section = document.createElement('div');
        section.className = 'school-section';
        const ownedInSchool = getOwnedSkillInSchool(p, school.id);
        const header = document.createElement('div');
        header.className = 'school-header';
        header.innerHTML = `
          <span style="color: ${school.accentHex};">● ${school.name}系</span>
          <span class="school-badge ${ownedInSchool ? 'picked' : ''}">
            ${ownedInSchool ? `已购 1/1 · ${SKILL_CATALOG[ownedInSchool].name} Lv.${getSkillLevel(p, ownedInSchool)}` : '未购 0/1'}
          </span>
        `;
        section.appendChild(header);

        const row = document.createElement('div');
        row.className = 'school-row';
        for (const skillId of school.skills) {
          const def = SKILL_CATALOG[skillId];
          const owned = p.slots.includes(skillId);
          const lv = getSkillLevel(p, skillId);
          const upCost = owned ? getUpgradeCost(lv) : null;
          const buyCheck = owned ? { ok: false } : canBuySkill(p, skillId);
          const cost = SKILL_UNLOCK_COSTS[skillId];

          const card = document.createElement('button');
          card.type = 'button';
          card.className = `pool-card ${owned ? 'equipped' : ''}`;
          card.disabled = owned ? upCost === null || p.gold < upCost : !buyCheck.ok;

          const rightBadge = owned
            ? upCost !== null
              ? `升Lv.${lv + 1} · ${upCost}G`
              : '已满级 Lv.3'
            : `${cost} G`;
          const statLine = owned
            ? `当前 Lv.${lv}: ${getSkillStatPreview(skillId, lv)}${lv < 3 ? ` → Lv.${lv + 1}: ${getSkillStatPreview(skillId, (lv + 1) as 2 | 3)}` : ''}`
            : def.summary;

          card.innerHTML = `
            ${SKILL_ICON_SVGS[skillId]}
            <div class="pool-card-info">
              <div class="pool-card-name">
                <span>${def.name}</span>
                <span style="color: ${owned ? '#fde047' : buyCheck.ok ? '#fde047' : '#94a3b8'}; font-size: 11px;">
                  ${rightBadge}
                </span>
              </div>
              <div class="pool-card-desc">${statLine}</div>
            </div>
          `;
          card.onclick = () => {
            this.runShopTransaction((state) =>
              owned ? upgradeSkill(state, skillId).ok : buySkill(state, skillId).ok,
            );
          };
          row.appendChild(card);
        }
        section.appendChild(row);
        this.shopCatalog.appendChild(section);
      }
    } else if (this.shopTab === 'items') {
      const grid = document.createElement('div');
      grid.className = 'shop-items-grid';
      for (const item of PASSIVE_ITEM_LIST) {
        const owned = p.items.includes(item.id);
        const full = p.items.length >= ECONOMY.MAX_PASSIVE_ITEMS;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `shop-item-card ${owned ? 'owned' : ''}`;
        card.disabled = owned || full || p.gold < item.cost;
        card.innerHTML = `
          <div>
            <div style="font-weight:700;font-size:13px;margin-bottom:3px;">${item.icon} ${item.name} <span style="font-size:10px;color:#7dd3fc;">[${item.tag}]</span></div>
            <div style="font-size:11px;color:#94a3b8;">${item.summary}</div>
          </div>
          <span class="shop-price-tag">${owned ? '已装备' : `${item.cost} G`}</span>
        `;
        card.onclick = () => {
          this.runShopTransaction((state) => buyPassiveItem(state, item.id).ok);
        };
        grid.appendChild(card);
      }
      this.shopCatalog.appendChild(grid);
    } else {
      const grid = document.createElement('div');
      grid.className = 'shop-items-grid';
      for (const cons of CONSUMABLE_LIST) {
        const owned = p.consumable === cons.id;
        const hasOther = p.consumable !== null && !owned;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `shop-item-card ${owned ? 'owned' : ''}`;
        card.disabled = owned || hasOther || p.gold < cons.cost;
        card.innerHTML = `
          <div>
            <div style="font-weight:700;font-size:13px;margin-bottom:3px;">${cons.icon} ${cons.name}</div>
            <div style="font-size:11px;color:#94a3b8;">${cons.summary}</div>
          </div>
          <span class="shop-price-tag">${owned ? '已购入' : `${cons.cost} G`}</span>
        `;
        card.onclick = () => {
          this.runShopTransaction((state) => buyConsumable(state, cons.id).ok);
        };
        grid.appendChild(card);
      }
      this.shopCatalog.appendChild(grid);
    }
  }

  private returnToTitle(): void {
    this.screenState = 'title';
    this.matchPaused = false;
    this.input.setGameActive(false);
    this.clearProjectilesAndFields();
    this.resetWizardsAndCounters();
    this.hudIngame?.classList.add('hidden');
    this.modalShop?.classList.add('hidden');
    this.screenTitle?.classList.remove('hidden');
    this.renderTitleScreenState();
  }

  private buildInGameSkillBar(): void {
    if (!this.skillBarEl) return;
    this.skillBarEl.innerHTML = '';
    this.skillSlotUis = [];

    const slotKeyCodes = [
      this.settings.keybinds.slot0,
      this.settings.keybinds.slot1,
      this.settings.keybinds.slot2,
      this.settings.keybinds.slot3,
      this.settings.keybinds.slot4,
    ];

    this.activeSkills.forEach((skillId, idx) => {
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
      const maxCd = this.getSkillCooldownFor(this.player, skillId);
      const lvBadge =
        this.matchMode === 'economy'
          ? `<span class="skill-lv-badge">Lv.${getSkillLevel(this.playerEcon, skillId)}</span>`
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

    if (this.hudControlsHint) {
      const kb = this.settings.keybinds;
      const moveStr = `${formatKeyCode(kb.moveUp)}${formatKeyCode(kb.moveLeft)}${formatKeyCode(kb.moveDown)}${formatKeyCode(kb.moveRight)}`;
      const ownedNames = this.activeSkills
        .filter((s): s is SkillId => s !== null)
        .map((s) => SKILL_CATALOG[s].name)
        .join(' / ');
      this.hudControlsHint.textContent = `${moveStr} 移动 · 技能 (${ownedNames}) · [R] ${this.matchMode === 'economy' ? '重开本回合' : '重开'} · [X] 缩圈`;
    }
  }

  /* ============================================================================
   * Map Switching, Round Reset & Combat Helpers
   * ========================================================================== */

  private syncMapButtons(): void {
    const mapId = this.mapManager.getCurrentMapId();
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

  private showToast(message: string): void {
    if (!this.hudToast) return;
    this.hudToast.textContent = message;
    this.hudToast.classList.add('visible');
    window.clearTimeout(this.toastTimeoutId);
    this.toastTimeoutId = window.setTimeout(() => {
      this.hudToast?.classList.remove('visible');
    }, 3400);
  }

  private switchMap(targetMap: MapId): void {
    this.clearProjectilesAndFields();
    this.settings.selectedMap = targetMap;
    savePersistedSettings(this.settings);
    this.mapManager.loadMap(targetMap);
    this.resetWizardsAndCounters();
    this.syncMapButtons();

    if (targetMap === 'map1') {
      this.showToast(
        `Map 1（圆形草地）：随机生成 ${this.mapManager.getInitialTreeCount()} 棵树（占地 ${this.mapManager.getInitialAreaPercent().toFixed(1)}% ≤ 30%）`,
      );
    } else if (targetMap === 'map2') {
      this.showToast(
        `Map 2（圆形石林）：随机生成 ${this.mapManager.getInitialPillarCount()} 根 10 HP 石柱，击毁后沿最后伤害方向倾倒造成 20 伤害！`,
      );
    } else if (targetMap === 'map3') {
      this.showToast(
        `Map 3（圆形雪地）：随机生成 ${this.mapManager.getInitialTreeCount()} 棵雪松 + ${this.mapManager.getInitialIceCount()} 处柔边冰面（2×受力 / 0.25s转向 / 打滑）`,
      );
    } else if (targetMap === 'map4') {
      this.showToast(
        `Map 4（沙海流沙）：${MAP4_DESERT.QUICKSAND_COUNT} 处流沙旋涡（-35%移速·轻度中心牵引·抗击退35%）+ ${MAP4_DESERT.OBELISK_COUNT} 座沙岩方尖碑`,
      );
    } else if (targetMap === 'map5') {
      this.showToast(
        `Map 5（秘境传送）：${MAP5_ARCANE.PORTAL_PAIR_COUNT} 对双向传送阵（角色与法术弹道均可穿越）+ ${MAP5_ARCANE.CRYSTAL_COUNT} 座爆裂奥术水晶柱！`,
      );
    } else {
      this.showToast('已切换至 Map 0（圆形平原竞技场）');
    }
  }

  private resetRound(): void {
    this.clearProjectilesAndFields();
    const cur = this.mapManager.getCurrentMapId();
    if (cur !== 'map0') {
      this.mapManager.loadMap(cur);
    }
    this.resetWizardsAndCounters();
    this.syncMapButtons();
    this.showToast(`新一局 4 人混战开始（${cur}）！`);
  }

  private resetWizardsAndCounters(): void {
    for (const w of this.wizards) {
      w.resetToSpawn();
    }
    if (this.matchMode === 'economy') {
      const pMods = computeDerivedModifiers(this.playerEcon);
      this.player.applyEconomyModifiers(pMods, this.playerEcon.consumable);
      for (let i = 0; i < this.bots.length; i++) {
        const bMods = computeDerivedModifiers(this.botEcons[i]);
        this.bots[i].applyEconomyModifiers(bMods, this.botEcons[i].consumable);
        this.botAIs[i].setCustomLoadout(getOwnedSkills(this.botEcons[i]), (id) =>
          this.getSkillCooldownFor(this.bots[i], id),
        );
      }
    } else {
      this.player.applyEconomyModifiers(null, null);
      for (let i = 0; i < this.bots.length; i++) {
        this.bots[i].applyEconomyModifiers(null, null);
        this.botAIs[i].resetWithRandomLoadout();
      }
    }
    if (this.hudBotSkills) {
      this.hudBotSkills.textContent = `4 人混战 · 3 名 ${BOT_DIFFICULTY_LABELS[this.settings.botDifficulty]} AI`;
    }
    this.player.facePoint(0, 0);
    for (const bot of this.bots) {
      bot.facePoint(0, 0);
    }
    this.shrinkSim.reset();
    this.shrinkView.sync(this.shrinkSim.currentRadius, 0);
    this.slotCooldowns = [0, 0, 0, 0, 0];
    this.hitstopTimer = 0;
    this.matchElapsed = 0;
    this.victoryTriggered = false;
    this.roundSettled = false;
    this.roundElimOrder = [];
    this.lastAttackerByVictim.clear();
    this.lastPillarBreakerId = null;
    this.roundStats.clear();
    for (const w of this.wizards) {
      const econ = this.getEconomyForWizard(w);
      this.roundStats.set(w.id, {
        directDmg: 0,
        indirectDmg: 0,
        kills: 0,
        lavaExecs: 0,
        consumableUsed: econ ? econ.consumable : null,
      });
    }
    this.hitsDealt = 0;
    this.hitsTaken = 0;
    this.clashCount = 0;
    this.reflectCount = 0;
    this.deathBanner?.classList.remove('visible');
    this.victoryBanner?.classList.remove('visible');
  }

  private clearProjectilesAndFields(): void {
    for (const fb of this.fireballs) {
      this.scene.remove(fb.root);
      fb.dispose();
    }
    this.fireballs.length = 0;

    for (const bh of this.blackHoles) {
      this.scene.remove(bh.root);
      bh.dispose();
    }
    this.blackHoles.length = 0;

    for (const bz of this.blizzards) {
      this.scene.remove(bz.root);
      bz.dispose();
    }
    this.blizzards.length = 0;

    for (const m of this.meteors) {
      this.scene.remove(m.root);
      m.dispose();
    }
    this.meteors.length = 0;

    for (const sk of this.skeletons) {
      this.scene.remove(sk.root);
      sk.dispose();
    }
    this.skeletons.length = 0;

    for (const sw of this.cryptSwarms) {
      this.scene.remove(sw.root);
      sw.dispose();
    }
    this.cryptSwarms.length = 0;

    for (const orb of this.healOrbs) {
      this.scene.remove(orb.root);
      orb.dispose();
    }
    this.healOrbs.length = 0;
  }

  private triggerHitstop(durationSec: number): void {
    this.hitstopTimer = Math.max(this.hitstopTimer, durationSec);
  }

  private triggerManualShrink(): void {
    const wasContinuous = this.shrinkSim.continuousMode;
    this.shrinkSim.triggerShrink();
    if (this.shrinkSim.continuousMode && !wasContinuous) {
      this.showToast(
        `第 5 次缩圈开启！进入持续缓慢缩圈直至归零，岩浆伤害每秒 +1（当前 ${this.shrinkSim.getDamagePerSecond().toFixed(0)}/s）！`,
      );
    } else if (this.shrinkSim.continuousMode) {
      this.showToast(
        `持续缩圈推进 → 半径 R=${this.shrinkSim.currentRadius.toFixed(1)}（岩浆伤害 ${this.shrinkSim.getDamagePerSecond().toFixed(1)}/s）`,
      );
    } else {
      this.showToast(
        `第 ${this.shrinkSim.stage} 次缩圈！圆形安全区缩小 25% → R=${this.shrinkSim.targetRadius.toFixed(1)}，岩浆伤害：${this.shrinkSim.getDamagePerSecond()}/s`,
      );
    }
  }

  private buildAimIndicators(): THREE.Line {
    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.38, 0.46, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffb703,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    outerRing.rotation.x = -Math.PI / 2;

    const innerDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.1, 16),
      new THREE.MeshBasicMaterial({
        color: 0xfff3b0,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    innerDot.rotation.x = -Math.PI / 2;

    this.reticleGroup.add(outerRing, innerDot);
    this.reticleGroup.position.set(0, 0.04, 0);
    this.scene.add(this.reticleGroup);

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(this.aimLinePositions, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xffb703,
      transparent: true,
      opacity: 0.28,
    });
    const aimLine = new THREE.Line(lineGeo, lineMat);
    this.scene.add(aimLine);
    return aimLine;
  }

  /* ============================================================================
   * Economy Scaling, Item Combat Hooks & Skill Casting Implementations
   * ========================================================================== */

  private getEconomyForWizard(wizard: Wizard | null): ParticipantEconomyState | null {
    if (this.matchMode !== 'economy' || !wizard) return null;
    if (wizard.id === this.player.id) return this.playerEcon;
    const idx = this.bots.findIndex((b) => b.id === wizard.id);
    return idx >= 0 ? this.botEcons[idx] : null;
  }

  private getRoundStat(wizardId: string): RoundParticipantStats {
    let st = this.roundStats.get(wizardId);
    if (!st) {
      st = { directDmg: 0, indirectDmg: 0, kills: 0, lavaExecs: 0, consumableUsed: null };
      this.roundStats.set(wizardId, st);
    }
    return st;
  }

  private getSkillScalingFor(caster: Wizard | null, skillId: SkillId): SkillLevelScaling {
    const econ = this.getEconomyForWizard(caster);
    const lv = econ ? getSkillLevel(econ, skillId) : 1;
    return getSkillLevelScaling(lv);
  }

  private getSkillCooldownFor(caster: Wizard, skillId: SkillId): number {
    const econ = this.getEconomyForWizard(caster);
    if (!econ) return SKILL_CATALOG[skillId].cooldown;
    const lv = getSkillLevel(econ, skillId);
    const mods = computeDerivedModifiers(econ);
    return getScaledSkillCooldown(skillId, lv, mods.cooldownMult);
  }

  private consumeVolatileOilMult(caster: Wizard): number {
    if (caster.volatileOilCharges <= 0) return 1.0;
    caster.volatileOilCharges -= 1;
    if (caster.id === this.player.id) {
      this.showToast(`🔥 爆裂魔油增伤 +25%！（剩余 ${caster.volatileOilCharges} 次）`);
    }
    return ECONOMY.VOLATILE_OIL_DMG_MULT;
  }

  private applySpellDamageWithEconomy(
    attacker: Wizard | null,
    victim: Wizard,
    rawDmg: number,
    isDot = false,
  ): boolean {
    const beforeHp = victim.hp;
    const died = victim.takeSpellDamage(rawDmg);
    const actualLoss = Math.max(0, beforeHp - victim.hp);

    if (attacker && attacker.id !== victim.id && actualLoss > 0) {
      this.getRoundStat(attacker.id).directDmg += actualLoss;
      this.lastAttackerByVictim.set(victim.id, attacker.id);

      // Siphon Amulet passive healing
      if (attacker.alive && attacker.siphonHeal > 0) {
        if (!isDot || attacker.siphonDotCooldown <= 0) {
          attacker.heal(attacker.siphonHeal);
          if (isDot) attacker.siphonDotCooldown = ECONOMY.SIPHON_AMULET_DOT_CD;
        }
      }
    }

    if (victim.consumeEmergencyPotionTriggered()) {
      this.particles.spawnExplosion(victim.position.clone().setY(1.0), 0x22c55e, 0x86efac);
      this.sound.playHeal();
      this.showToast(
        `❤️‍🩹 ${victim.displayLabel} 急救生命合剂触发，回复 ${ECONOMY.EMERGENCY_POTION_HEAL} HP！`,
      );
    }

    return died;
  }

  private applyKnockbackWithEconomy(
    attacker: Wizard | null,
    victim: Wizard,
    dirX: number,
    dirZ: number,
    baseForce: number,
    applyPostSlow = true,
  ): void {
    const force = baseForce * (attacker?.outgoingKbMult ?? 1.0);
    applyKnockback(victim, dirX, dirZ, force, applyPostSlow);
    if (attacker && attacker.id !== victim.id && force > 0) {
      victim.markKnockedBy(attacker.id);
    }
  }

  private spawnProjectile(
    caster: Wizard,
    dir: THREE.Vector3,
    kind: ProjectileKind,
    volleyId?: string,
    damageOverride?: number,
    speedOverride?: number,
    extraDamageMult = 1.0,
  ): Fireball {
    const normalizedDir = dir.clone().setY(0).normalize();
    const spawnOffset =
      kind === 'giant_fireball'
        ? COMBAT.GIANT_FIREBALL_SPAWN_OFFSET
        : COMBAT.FIREBALL_SPAWN_OFFSET;
    const origin = new THREE.Vector3(
      caster.position.x + normalizedDir.x * spawnOffset,
      COMBAT.FIREBALL_SPAWN_HEIGHT,
      caster.position.z + normalizedDir.z * spawnOffset,
    );

    const fb = new Fireball({
      id: `fb-${++this.fireballCounter}`,
      ownerId: caster.id,
      volleyId: volleyId ?? `single-${this.fireballCounter}`,
      kind,
      origin,
      direction: normalizedDir,
      isEnemy: caster.role !== 'player',
      damageOverride,
      speedOverride,
    });

    if (extraDamageMult !== 1.0) {
      fb.damage = Math.round(fb.damage * extraDamageMult * 100) / 100;
      if (fb.kind === 'ricochet') {
        fb.bouncedDamage = Math.round(fb.bouncedDamage * extraDamageMult * 100) / 100;
      }
      if (fb.healOnHit > 0) {
        fb.healOnHit = Math.round(fb.healOnHit * extraDamageMult * 100) / 100;
      }
    }

    this.fireballs.push(fb);
    this.scene.add(fb.root);
    this.particles.spawnMuzzleFlash(origin, normalizedDir, fb.primaryColor);
    return fb;
  }

  private spawnSkeletonProjectile(
    skeleton: SkeletonMage,
    dir: THREE.Vector3,
    kind: 'fireball' | 'ice_bolt',
  ): void {
    const normalizedDir = dir.clone().setY(0).normalize();
    const origin = new THREE.Vector3(
      skeleton.position.x + normalizedDir.x * 0.85,
      1.05,
      skeleton.position.z + normalizedDir.z * 0.85,
    );
    const fb = new Fireball({
      id: `fb-${++this.fireballCounter}`,
      ownerId: skeleton.id,
      friendlyOwnerId: skeleton.summonerId,
      volleyId: `skel-${this.fireballCounter}`,
      kind,
      origin,
      direction: normalizedDir,
      isEnemy: skeleton.isEnemy,
    });
    this.fireballs.push(fb);
    this.scene.add(fb.root);
    this.particles.spawnMuzzleFlash(origin, normalizedDir, fb.primaryColor);
    this.sound.playCast(kind);
  }

  private getAimDirectionFromWizard(caster: Wizard, targetX: number, targetZ: number): THREE.Vector3 {
    const dx = targetX - caster.position.x;
    const dz = targetZ - caster.position.z;
    const len = Math.hypot(dx, dz);
    if (len > 1e-4) {
      return new THREE.Vector3(dx / len, 0, dz / len);
    }
    return caster.getFacingDirection();
  }

  private castSkillById(skillId: SkillId, caster: Wizard, targetX: number, targetZ: number): void {
    switch (skillId) {
      case 'fireball':
        this.castFireball(caster, targetX, targetZ);
        break;
      case 'barrage':
        this.castBarrage(caster, targetX, targetZ);
        break;
      case 'giant_fireball':
        this.castGiantFireball(caster, targetX, targetZ);
        break;
      case 'ricochet':
        this.castRicochet(caster, targetX, targetZ);
        break;
      case 'reflect':
        this.castSpellReflect(caster);
        break;
      case 'blink':
        this.castBlink(caster, targetX, targetZ);
        break;
      case 'swap':
        this.castSwapOrb(caster, targetX, targetZ);
        break;
      case 'arcane_collapse':
        this.castBlackHoleOrb(caster, targetX, targetZ);
        break;
      case 'homing':
        this.castHomingBolt(caster, targetX, targetZ);
        break;
      case 'meteor':
        this.castMeteor(caster, targetX, targetZ);
        break;
      case 'death_coil':
        this.castDeathCoil(caster, targetX, targetZ);
        break;
      case 'ice_bolt':
        this.castIceBolt(caster, targetX, targetZ);
        break;
      case 'ice_armor':
        this.castIceArmor(caster);
        break;
      case 'blizzard':
        this.castBlizzard(caster, targetX, targetZ);
        break;
      case 'raise_skeleton':
        this.castRaiseSkeleton(caster, targetX, targetZ);
        break;
      case 'crypt_swarm':
        this.castCryptSwarm(caster, targetX, targetZ);
        break;
    }
  }

  private castFireball(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback();
    const sc = this.getSkillScalingFor(caster, 'fireball');
    const oil = this.consumeVolatileOilMult(caster);
    const fb = this.spawnProjectile(caster, dir, 'fireball', undefined, undefined, undefined, sc.powerMult * oil);
    fb.knockbackForce *= sc.kbMult;
    this.sound.playCast('fireball');
  }

  private castBarrage(caster: Wizard, targetX: number, targetZ: number): void {
    const baseDir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    const baseAngle = Math.atan2(baseDir.x, baseDir.z);
    caster.facingAngle = baseAngle;
    caster.triggerCastFeedback();

    const sc = this.getSkillScalingFor(caster, 'barrage');
    const oil = this.consumeVolatileOilMult(caster);
    const mult = sc.powerMult * oil;
    const volleyId = `barrage-${++this.volleyCounter}`;
    const leadBar = this.spawnProjectile(
      caster,
      baseDir,
      'barrage_extra',
      volleyId,
      COMBAT.BARRAGE_DAMAGES[0],
      COMBAT.BARRAGE_SPEEDS[0],
      mult,
    );
    leadBar.knockbackForce *= sc.kbMult;

    const maxSpreadRad = (COMBAT.BARRAGE_SPREAD_DEG * Math.PI) / 180;
    const fanOrigin = new THREE.Vector3(
      caster.position.x + baseDir.x * COMBAT.FIREBALL_SPAWN_OFFSET,
      COMBAT.FIREBALL_SPAWN_HEIGHT,
      caster.position.z + baseDir.z * COMBAT.FIREBALL_SPAWN_OFFSET,
    );
    this.particles.spawnBarrageFanFlare(fanOrigin, baseAngle, maxSpreadRad, caster.role !== 'player');
    for (let i = 0; i < COMBAT.BARRAGE_EXTRA_COUNT; i++) {
      const offsetRad = (Math.random() * 2 - 1) * maxSpreadRad;
      const angle = baseAngle + offsetRad;
      const dir = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
      const exBar = this.spawnProjectile(
        caster,
        dir,
        'barrage_extra',
        volleyId,
        COMBAT.BARRAGE_DAMAGES[i + 1],
        COMBAT.BARRAGE_SPEEDS[i + 1],
        mult,
      );
      exBar.knockbackForce *= sc.kbMult;
    }
    this.sound.playCast('barrage_extra');
  }

  private castGiantFireball(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback();
    const sc = this.getSkillScalingFor(caster, 'giant_fireball');
    const oil = this.consumeVolatileOilMult(caster);
    const giantFb = this.spawnProjectile(
      caster,
      dir,
      'giant_fireball',
      undefined,
      undefined,
      undefined,
      sc.powerMult * oil,
    );
    giantFb.knockbackForce *= sc.kbMult;
    this.particles.spawnGiantFireballCastBurst(giantFb.position, dir, caster.role !== 'player');
    this.sound.playCast('giant_fireball');
  }

  private castRicochet(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback();
    const sc = this.getSkillScalingFor(caster, 'ricochet');
    const oil = this.consumeVolatileOilMult(caster);
    const ric = this.spawnProjectile(caster, dir, 'ricochet', undefined, undefined, undefined, sc.powerMult * oil);
    ric.knockbackForce *= sc.kbMult;
    this.sound.playCast('ricochet');
  }

  private castSpellReflect(caster: Wizard): void {
    const sc = this.getSkillScalingFor(caster, 'reflect');
    caster.activateReflectShield(COMBAT.REFLECT_DURATION * sc.durationMult);
    this.sound.playShieldActivate();
  }

  /**
   * Skill 6: Blink — Instant 3-cell (~6u) teleport along aim direction, no projectile.
   */
  private castBlink(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    caster.facingAngle = Math.atan2(dir.x, dir.z);

    const startPos = caster.position.clone().setY(0.8);

    caster.position.x += dir.x * COMBAT.BLINK_DISTANCE;
    caster.position.z += dir.z * COMBAT.BLINK_DISTANCE;
    clampBodyToArena(caster, PHYSICS.ARENA_RADIUS);

    for (const obs of this.mapManager.getObstacles()) {
      resolveWizardObstacleCollision(caster, obs, PHYSICS.ARENA_RADIUS);
    }
    const sc = this.getSkillScalingFor(caster, 'blink');
    caster.prevPosition.copy(caster.position);
    caster.activateBlinkInvuln(COMBAT.BLINK_INVULN_SEC);
    caster.activateBlinkHaste(COMBAT.BLINK_HASTE_SEC * sc.durationMult);

    this.particles.spawnBlinkWarp(startPos, caster.position.clone().setY(0.8));
    this.sound.playBlink();
  }

  /**
   * Skill 7: Position Swap — swaps with hit wizard/building or teleports + shield.
   */
  private castSwapOrb(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback();
    const sc = this.getSkillScalingFor(caster, 'swap');
    const oil = COMBAT.SWAP_HIT_DAMAGE > 0 ? this.consumeVolatileOilMult(caster) : 1.0;
    this.spawnProjectile(caster, dir, 'swap_orb', undefined, COMBAT.SWAP_HIT_DAMAGE * sc.powerMult * oil);
    this.sound.playCast('swap_orb');
  }

  /**
   * Skill 8: Arcane Collapse Orb
   */
  private castBlackHoleOrb(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback();
    this.spawnProjectile(caster, dir, 'blackhole_orb');
    this.sound.playCast('blackhole_orb');
  }

  /**
   * Skill 9: Homing Bolt
   */
  private castHomingBolt(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback();
    const sc = this.getSkillScalingFor(caster, 'homing');
    const oil = this.consumeVolatileOilMult(caster);
    const hom = this.spawnProjectile(caster, dir, 'homing_bolt', undefined, undefined, undefined, sc.powerMult * oil);
    hom.knockbackForce *= sc.kbMult;
    this.sound.playCast('homing_bolt');
  }

  /**
   * Fire 3: Meteor Strike
   */
  private castMeteor(caster: Wizard, targetX: number, targetZ: number): void {
    const dx = targetX - caster.position.x;
    const dz = targetZ - caster.position.z;
    const dist = Math.hypot(dx, dz);
    const clampedDist = Math.min(dist, COMBAT.METEOR_CAST_RANGE);
    const dir = dist > 1e-4 ? new THREE.Vector3(dx / dist, 0, dz / dist) : caster.getFacingDirection();

    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback('overhead');

    const rawX = caster.position.x + dir.x * clampedDist;
    const rawZ = caster.position.z + dir.z * clampedDist;
    const dest = clampPointToCircle(rawX, rawZ, PHYSICS.ARENA_RADIUS - 0.6);

    const sc = this.getSkillScalingFor(caster, 'meteor');
    const oil = this.consumeVolatileOilMult(caster);
    const meteor = new MeteorStrike(`meteor-${++this.meteorCounter}`, caster.id, dest.x, dest.z);
    meteor.damage = Math.round(meteor.damage * sc.powerMult * oil * 100) / 100;
    meteor.knockback = Math.round(meteor.knockback * sc.kbMult * 100) / 100;
    this.meteors.push(meteor);
    this.scene.add(meteor.root);
    this.sound.playMeteorCast();
  }

  /**
   * Death 1: Death Coil
   */
  private castDeathCoil(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback();
    const sc = this.getSkillScalingFor(caster, 'death_coil');
    const oil = this.consumeVolatileOilMult(caster);
    const fb = this.spawnProjectile(caster, dir, 'death_coil', undefined, undefined, undefined, sc.powerMult * oil);
    fb.healOnHit = Math.round(COMBAT.DEATH_COIL_HEAL * sc.powerMult * 100) / 100;
    this.sound.playCast('death_coil');
  }

  /** Frost 1: Ice Lance (冰锥术) */
  private castIceBolt(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback();
    const sc = this.getSkillScalingFor(caster, 'ice_bolt');
    const oil = this.consumeVolatileOilMult(caster);
    const lance = this.spawnProjectile(
      caster,
      dir,
      'ice_bolt',
      undefined,
      undefined,
      undefined,
      sc.powerMult * oil,
    );
    lance.knockbackForce *= sc.kbMult;
    this.particles.spawnFrostCastBurst(lance.position, dir, caster.role !== 'player');
    this.sound.playCast('ice_bolt');
  }

  /** Frost 2: Ice Armor (冰甲术) */
  private castIceArmor(caster: Wizard): void {
    const sc = this.getSkillScalingFor(caster, 'ice_armor');
    const dur = Math.round(COMBAT.ICE_ARMOR_DURATION * sc.durationMult * 100) / 100;
    caster.activateIceArmor(dur);
    this.particles.spawnIceArmorCastBurst(caster.position);
    this.sound.playIceArmor();
    if (caster.id === this.player.id) {
      this.showToast(`冰甲术激活！法术减伤 30%，击退降低 50%（持续 ${dur.toFixed(1)}s）`);
    }
  }

  /** Frost 3: Blizzard */
  private castBlizzard(caster: Wizard, targetX: number, targetZ: number): void {
    const dx = targetX - caster.position.x;
    const dz = targetZ - caster.position.z;
    const dist = Math.hypot(dx, dz);
    const clampedDist = Math.min(dist, COMBAT.BLIZZARD_CAST_RANGE);
    const dir = dist > 1e-4 ? new THREE.Vector3(dx / dist, 0, dz / dist) : caster.getFacingDirection();

    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback('overhead');

    const rawX = caster.position.x + dir.x * clampedDist;
    const rawZ = caster.position.z + dir.z * clampedDist;
    const dest = clampPointToCircle(rawX, rawZ, PHYSICS.ARENA_RADIUS - 0.6);

    const sc = this.getSkillScalingFor(caster, 'blizzard');
    const oil = this.consumeVolatileOilMult(caster);
    const bz = new BlizzardZone(`bz-${++this.blizzardCounter}`, caster.id, dest.x, dest.z);
    bz.dps = Math.round(bz.dps * sc.powerMult * oil * 100) / 100;
    this.blizzards.push(bz);
    this.scene.add(bz.root);
    this.sound.playCast('ice_bolt');
  }

  /** Death 2: Raise Skeleton (15s CD, spawns 1-HP Skeleton Mage + 15-HP Skeleton Warrior within 1.5 cells for 10s) */
  private castRaiseSkeleton(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    const baseAngle = Math.atan2(dir.x, dir.z);
    caster.facingAngle = baseAngle;
    caster.triggerCastFeedback();

    const obstacles = this.mapManager.getObstacles();
    const pickSpawnPos = (angle: number): { x: number; z: number } => {
      const dist =
        COMBAT.SKELETON_MIN_SPAWN_RADIUS +
        Math.random() * (COMBAT.SKELETON_SPAWN_RADIUS - COMBAT.SKELETON_MIN_SPAWN_RADIUS);
      let pt = clampPointToCircle(
        caster.position.x + Math.sin(angle) * dist,
        caster.position.z + Math.cos(angle) * dist,
        PHYSICS.ARENA_RADIUS - PHYSICS.SKELETON_RADIUS,
      );
      // Push gently clear of any solid terrain obstacle
      for (const obs of obstacles) {
        if (!obs.alive) continue;
        const dx = pt.x - obs.x;
        const dz = pt.z - obs.z;
        const d = Math.hypot(dx, dz);
        const minD = obs.radius + PHYSICS.SKELETON_RADIUS + 0.15;
        if (d < minD) {
          const nx = d > 1e-4 ? dx / d : 1;
          const nz = d > 1e-4 ? dz / d : 0;
          pt = clampPointToCircle(
            obs.x + nx * minD,
            obs.z + nz * minD,
            PHYSICS.ARENA_RADIUS - PHYSICS.SKELETON_RADIUS,
          );
        }
      }
      return pt;
    };

    const mageAngle = Math.random() * Math.PI * 2;
    const warriorAngle = mageAngle + Math.PI * (0.65 + Math.random() * 0.7);
    const magePos = pickSpawnPos(mageAngle);
    const warriorPos = pickSpawnPos(warriorAngle);

    const mage = new SkeletonMage(
      `skel-mage-${++this.skeletonCounter}`,
      caster.id,
      caster.role !== 'player',
      magePos.x,
      magePos.z,
      baseAngle,
      'mage',
    );
    const warrior = new SkeletonMage(
      `skel-warrior-${++this.skeletonCounter}`,
      caster.id,
      caster.role !== 'player',
      warriorPos.x,
      warriorPos.z,
      baseAngle,
      'warrior',
    );

    const sc = this.getSkillScalingFor(caster, 'raise_skeleton');
    mage.maxHp = Math.round(COMBAT.SKELETON_MAGE_HP * sc.powerMult);
    mage.hp = mage.maxHp;
    mage.duration = Math.round(COMBAT.SKELETON_DURATION * sc.durationMult * 10) / 10;
    warrior.maxHp = Math.round(COMBAT.SKELETON_WARRIOR_HP * sc.powerMult);
    warrior.hp = warrior.maxHp;
    warrior.duration = Math.round(COMBAT.SKELETON_DURATION * sc.durationMult * 10) / 10;

    this.skeletons.push(mage, warrior);
    this.scene.add(mage.root, warrior.root);
    this.particles.spawnNecroBurst(
      new THREE.Vector3(magePos.x, 0.7, magePos.z),
      'summon_mage',
      caster.role !== 'player',
    );
    this.particles.spawnNecroBurst(
      new THREE.Vector3(warriorPos.x, 0.7, warriorPos.z),
      'summon_warrior',
      caster.role !== 'player',
    );
    this.sound.playSummonSkeleton();
  }

  /** Death 3: Crypt Swarm */
  private castCryptSwarm(caster: Wizard, targetX: number, targetZ: number): void {
    const dir = this.getAimDirectionFromWizard(caster, targetX, targetZ);
    caster.facingAngle = Math.atan2(dir.x, dir.z);
    caster.triggerCastFeedback();

    const sc = this.getSkillScalingFor(caster, 'crypt_swarm');
    const oil = this.consumeVolatileOilMult(caster);
    const sw = new CryptSwarmWave(
      `swarm-${++this.swarmCounter}`,
      caster.id,
      caster.role !== 'player',
      caster.position.x,
      caster.position.z,
      dir,
    );
    sw.damage = Math.round(sw.damage * sc.powerMult * oil * 100) / 100;
    this.cryptSwarms.push(sw);
    this.scene.add(sw.root);
    this.sound.playCryptSwarm();
  }

  private findNearestEnemyForProjectile(ownerId: string, x: number, z: number): Wizard | null {
    let best: Wizard | null = null;
    let bestDistSq = Infinity;
    for (const w of this.wizards) {
      if (!w.alive || w.id === ownerId) continue;
      const dx = w.position.x - x;
      const dz = w.position.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = w;
      }
    }
    return best;
  }

  private spawnBlackHole(ownerId: string, x: number, z: number): void {
    const clamped = clampPointToCircle(x, z, PHYSICS.ARENA_RADIUS - 0.8);
    const owner = this.findWizardById(ownerId);
    const sc = this.getSkillScalingFor(owner, 'arcane_collapse');
    const oil = owner ? this.consumeVolatileOilMult(owner) : 1.0;
    const bh = new ArcaneCollapseField(
      `ac-${++this.blackHoleCounter}`,
      ownerId,
      clamped.x,
      clamped.z,
    );
    bh.damage = Math.round(bh.damage * sc.powerMult * oil * 100) / 100;
    bh.knockback = Math.round(bh.knockback * sc.kbMult * 100) / 100;
    this.blackHoles.push(bh);
    this.scene.add(bh.root);
    this.particles.spawnExplosion(new THREE.Vector3(clamped.x, 0.8, clamped.z), 0x7c3aed, 0xc084fc);
    this.sound.playBlackHoleOpen();
    this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.24);
  }

  private teleportWizardSafely(wizard: Wizard, destX: number, destZ: number): void {
    if (!wizard.alive) return;
    const startPos = wizard.position.clone().setY(0.8);
    const clamped = clampPointToCircle(destX, destZ, PHYSICS.ARENA_RADIUS - wizard.radius);
    wizard.position.set(clamped.x, 0, clamped.z);
    for (const obs of this.mapManager.getObstacles()) {
      resolveWizardObstacleCollision(wizard, obs, PHYSICS.ARENA_RADIUS);
    }
    wizard.prevPosition.copy(wizard.position);
    this.particles.spawnSwapTether(startPos, wizard.position.clone().setY(0.8));
    this.sound.playSwap();
  }

  private findWizardById(id: string): Wizard | null {
    for (const w of this.wizards) {
      if (w.id === id) return w;
    }
    return null;
  }

  private handleWizardKilled(wizard: Wizard, killedByLava = false): void {
    // 58ms crisp Hitstop on lethal blow!
    this.triggerHitstop(PHYSICS.HITSTOP_KILL_SEC);
    if (this.roundSettled) return;

    if (!this.roundElimOrder.includes(wizard.id)) {
      this.roundElimOrder.push(wizard.id);
    }

    // Credit actual killer & lava execution cleanly in 4-player FFA
    const kbKiller =
      killedByLava && wizard.lastKnockedById && wizard.lastKnockedTimer > 0 && wizard.lastKnockedById !== wizard.id
        ? wizard.lastKnockedById
        : null;
    const killerId = kbKiller ?? this.lastAttackerByVictim.get(wizard.id) ?? null;
    if (killerId && killerId !== wizard.id) {
      const kStat = this.getRoundStat(killerId);
      kStat.kills += 1;
      if (kbKiller) {
        kStat.lavaExecs += 1;
      }
    }

    const aliveWizards = this.wizards.filter((w) => w.alive);
    const killerLabel = killerId ? (this.findWizardById(killerId)?.displayLabel ?? '岩浆') : '岩浆/环境';

    // Continue round while Player is still alive and >= 1 Bot remains!
    if (this.player.alive && aliveWizards.length > 1) {
      this.showToast(
        `💀 ${killerLabel} 淘汰了 ${wizard.displayLabel}${kbKiller ? '（🔥熔岩处决）' : ''}！剩余存活 ${aliveWizards.length} / 4`,
      );
      return;
    }

    // Round ends when Player dies OR only 1 survivor remains!
    this.roundSettled = true;

    // Build exact 4-player round ranking (1st -> 4th): survivors ranked by HP desc, then eliminated in reverse death order
    const survivorsSorted = [...aliveWizards].sort((a, b) => b.hp - a.hp);
    const eliminatedReverse = [...this.roundElimOrder]
      .reverse()
      .map((id) => this.findWizardById(id))
      .filter((w): w is Wizard => w !== null && !w.alive);
    const roundRanking: Wizard[] = [...survivorsSorted, ...eliminatedReverse];
    const placementById = new Map<string, number>();
    roundRanking.forEach((w, idx) => placementById.set(w.id, idx + 1));

    const playerPlacement = placementById.get(this.player.id) ?? 4;
    const playerWonRound = playerPlacement === 1;

    if (this.matchMode === 'economy') {
      // Snapshot round builds BEFORE bots buy next-round items
      const roundEconSnapshots = new Map<string, ParticipantEconomyState>();
      for (const w of this.wizards) {
        const econ = this.getEconomyForWizard(w);
        if (econ) roundEconSnapshots.set(w.id, cloneEconomyState(econ));
      }

      const completedRound = this.currentRound;
      let playerBreakdown = this.playerEcon.lastBreakdown;

      for (const w of this.wizards) {
        const econ = this.getEconomyForWizard(w);
        if (!econ) continue;
        const place = placementById.get(w.id) ?? 4;
        const st = this.getRoundStat(w.id);
        const ptsGain = FFA_RANK_POINTS[place] ?? 0;
        this.tournamentPoints.set(w.id, (this.tournamentPoints.get(w.id) ?? 0) + ptsGain);

        const bd = settleRoundEconomy(econ, completedRound, {
          wonRound: place === 1,
          damageDealt: st.directDmg,
          kills: st.kills,
          lavaExecutions: st.lavaExecs,
          firstOut: place === this.wizards.length,
        });
        if (w.id === this.player.id) {
          playerBreakdown = bd;
        }
      }

      const isFinale = completedRound >= ECONOMY.TOTAL_ROUNDS;
      if (!isFinale) {
        this.currentRound = completedRound + 1;
        for (let i = 0; i < this.botEcons.length; i++) {
          runBotShopAI(this.botEcons[i], this.botAIs[i].difficulty, this.currentRound);
        }
      }

      const overallOrder = this.getTournamentStandingOrder();
      const overallRank = overallOrder.findIndex((w) => w.id === this.player.id) + 1;
      const overallPts = this.tournamentPoints.get(this.player.id) ?? 0;
      const scoreText = `总积分排名 #${overallRank}（${overallPts} 分）`;
      const gainedGold = playerBreakdown?.total ?? 0;
      const lavaNote =
        playerBreakdown && playerBreakdown.lavaExecGold > 0
          ? `（含 🔥熔岩处决 +${playerBreakdown.lavaExecGold}G）`
          : '';

      if (playerWonRound) {
        this.victoryTriggered = true;
        this.sound.playVictory();
        if (this.victoryTitle) {
          this.victoryTitle.textContent = isFinale
            ? overallRank === 1
              ? `🏆 4人6回合总冠军！（${overallPts} 分）`
              : `6 回合混战完赛 · 总排名 #${overallRank}`
            : `第 ${completedRound} 回合吃鸡！（#1 · +4分）`;
        }
        if (this.victorySub) {
          this.victorySub.textContent = isFinale
            ? `${scoreText} · 感谢体验 4 人 6 回合经济混战！`
            : `${scoreText} · 本轮入账 +${gainedGold}G ${lavaNote} → 现有 ${this.playerEcon.gold}G`;
        }
        if (this.btnVictoryReplay) {
          this.btnVictoryReplay.textContent = isFinale
            ? '再来一轮 6 回合混战 [R]'
            : `进入第 ${this.currentRound} 回合商店 ▶ [R]`;
        }
        if (this.vicTime) this.vicTime.textContent = `${this.matchElapsed.toFixed(1)}s`;
        if (this.vicHits) this.vicHits.textContent = `${this.hitsDealt}`;
        if (this.vicSpecial) this.vicSpecial.textContent = `+${gainedGold}G`;
        this.renderRoundScoreboard(
          this.victoryScoreboard,
          roundRanking,
          placementById,
          completedRound,
          roundEconSnapshots,
        );
        this.victoryBanner?.classList.add('visible');
        this.showToast(
          isFinale
            ? `4 人 6 回合锦标赛结束！总排名 #${overallRank}（${overallPts}分）`
            : `第 ${completedRound} 回合吃鸡！入账 +${gainedGold}G ${lavaNote}`,
        );
      } else {
        const ptsGain = FFA_RANK_POINTS[playerPlacement] ?? 0;
        if (this.deathTitle) {
          this.deathTitle.textContent = isFinale
            ? overallRank === 1
              ? `🏆 凭总积分夺冠！（${overallPts} 分）`
              : `6 回合混战完赛 · 总排名 #${overallRank}`
            : `第 ${completedRound} 回合第 ${playerPlacement} 名（+${ptsGain}分）`;
        }
        if (this.deathSub) {
          this.deathSub.textContent = isFinale
            ? `${scoreText} · 点击下方重开 6 回合混战`
            : `${scoreText} · 本轮入账 +${gainedGold}G ${lavaNote} → 现有 ${this.playerEcon.gold}G`;
        }
        if (this.btnRespawn) {
          this.btnRespawn.textContent = isFinale
            ? '再来一轮 6 回合混战 [R]'
            : `进入第 ${this.currentRound} 回合商店 ▶ [R]`;
        }
        this.renderRoundScoreboard(
          this.deathScoreboard,
          roundRanking,
          placementById,
          completedRound,
          roundEconSnapshots,
        );
        this.deathBanner?.classList.add('visible');
        this.showToast(
          isFinale
            ? `4 人 6 回合锦标赛结束！总排名 #${overallRank}`
            : `本回合排名 #${playerPlacement}，入账 +${gainedGold}G，按 [R] 进商店补强！`,
        );
      }
      return;
    }

    // Quick Duel 4-Player FFA end
    if (playerWonRound) {
      this.victoryTriggered = true;
      this.sound.playVictory();
      if (this.victoryTitle) this.victoryTitle.textContent = '4 人混战吃鸡！VICTORY';
      if (this.victorySub) this.victorySub.textContent = '你已淘汰全部 3 名 AI 术士，成为最后赢家！';
      if (this.btnVictoryReplay) this.btnVictoryReplay.textContent = '再来一局 [R]';
      if (this.vicTime) this.vicTime.textContent = `${this.matchElapsed.toFixed(1)}s`;
      if (this.vicHits) this.vicHits.textContent = `${this.hitsDealt}`;
      if (this.vicSpecial) this.vicSpecial.textContent = `${this.reflectCount} / ${this.clashCount}`;
      this.renderRoundScoreboard(this.victoryScoreboard, roundRanking, placementById, null, null);
      this.victoryBanner?.classList.add('visible');
      this.showToast('你已击败全部 3 名 AI 术士！恭喜吃鸡！');
    } else {
      if (this.deathTitle) this.deathTitle.textContent = `本局第 ${playerPlacement} 名`;
      if (this.deathSub) this.deathSub.textContent = `被 ${killerLabel} 淘汰，生命值已归零`;
      if (this.btnRespawn) this.btnRespawn.textContent = '重新开始 [R]';
      this.renderRoundScoreboard(this.deathScoreboard, roundRanking, placementById, null, null);
      this.deathBanner?.classList.add('visible');
      this.showToast(`玩家排名 #${playerPlacement}，按 [R] 重新开始本局。`);
    }
  }

  private renderRoundScoreboard(
    container: HTMLElement | null,
    ranking: Wizard[],
    placementById: Map<string, number>,
    roundNum: number | null,
    econSnapshots: Map<string, ParticipantEconomyState> | null,
  ): void {
    if (!container) return;

    const buildCard = (w: Wizard): string => {
      const place = placementById.get(w.id) ?? 4;
      const st = this.getRoundStat(w.id);
      const econ = econSnapshots?.get(w.id) ?? null;
      const totalDmg = st.directDmg + st.indirectDmg;
      const isPlayer = w.id === this.player.id;

      let skills: SkillId[];
      if (econ) {
        skills = getOwnedSkills(econ);
      } else if (isPlayer) {
        skills = this.activeSkills.filter((s): s is SkillId => s !== null);
      } else {
        const bIdx = this.bots.findIndex((b) => b.id === w.id);
        skills = bIdx >= 0 ? [...this.botAIs[bIdx].skills] : ['fireball'];
      }

      const skillChips = skills
        .map((id) => {
          const lv = econ ? getSkillLevel(econ, id) : 1;
          const lvClass = econ && lv === 3 ? 'lv3' : econ && lv === 2 ? 'lv2' : '';
          const lvText = econ ? ` Lv.${lv}` : '';
          return `<span class="sb-chip ${lvClass}">${SKILL_CATALOG[id].name}${lvText}</span>`;
        })
        .join('');

      const gearParts: string[] = [];
      if (econ && econ.items.length > 0) {
        for (const itemId of econ.items) {
          const it = PASSIVE_ITEM_CATALOG[itemId];
          gearParts.push(`<span class="sb-chip gear">${it.icon} ${it.name}</span>`);
        }
      }
      if (st.consumableUsed && st.consumableUsed in CONSUMABLE_CATALOG) {
        const c = CONSUMABLE_CATALOG[st.consumableUsed as keyof typeof CONSUMABLE_CATALOG];
        gearParts.push(`<span class="sb-chip potion">${c.icon} ${c.name}</span>`);
      }
      if (gearParts.length === 0) {
        gearParts.push(`<span class="sb-chip empty">${econ ? '无装备' : '自由对局'}</span>`);
      }

      const ptsSuffix =
        roundNum !== null ? ` · 总${this.tournamentPoints.get(w.id) ?? 0}分` : '';
      const badgeText = place === 1 ? `🏆 #1${ptsSuffix}` : `#${place}${ptsSuffix}`;
      const killText = st.lavaExecs > 0 ? `${st.kills} 🔥` : `${st.kills}`;

      return `
        <div class="sb-card ${isPlayer ? 'player' : 'bot'}">
          <div class="sb-card-head">
            <span class="sb-name">${w.displayLabel}</span>
            <span class="sb-badge ${place === 1 ? 'win' : ''}">${badgeText}</span>
          </div>
          <div class="sb-metrics">
            <div class="sb-metric"><span>击杀</span><strong>${killText}</strong></div>
            <div class="sb-metric"><span>直接伤害</span><strong>${Math.round(st.directDmg)}</strong></div>
            <div class="sb-metric indirect" title="岩浆灼烧 / 石柱倾倒 / 奥术水晶引爆"><span>间接伤害</span><strong>${Math.round(st.indirectDmg)}</strong></div>
            <div class="sb-metric total"><span>总伤害</span><strong>${Math.round(totalDmg)}</strong></div>
          </div>
          <div class="sb-build-label">技能 Build</div>
          <div class="sb-chips">${skillChips}</div>
          <div class="sb-build-label">装备 & 药剂</div>
          <div class="sb-chips">${gearParts.join('')}</div>
        </div>
      `;
    };

    const titleRight =
      roundNum !== null
        ? `4 人混战 · 第 ${roundNum} / ${ECONOMY.TOTAL_ROUNDS} 回合 · 耗时 ${this.matchElapsed.toFixed(1)}s`
        : `4 人混战自由对局 · 耗时 ${this.matchElapsed.toFixed(1)}s`;

    container.innerHTML = `
      <div class="scoreboard-header">
        <span>📊 本回合计分板（按名次排序）</span>
        <span>${titleRight}</span>
      </div>
      <div class="scoreboard-grid">
        ${ranking.map(buildCard).join('')}
      </div>
    `;
  }

  private handlePillarSlamImpact(impact: PillarImpactEvent): void {
    this.sound.playPillarSlam();
    this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.55);

    for (let s = 1; s <= 3; s++) {
      const d = (impact.length * s) / 3.5;
      this.particles.spawnExplosion(
        new THREE.Vector3(impact.startX + impact.dirX * d, 0.4, impact.startZ + impact.dirZ * d),
        0x94a3b8,
        0xe2e8f0,
      );
    }

    for (const wizard of this.wizards) {
      if (!wizard.alive) continue;
      if (
        checkCircleCapsuleOverlap(
          wizard.position.x,
          wizard.position.z,
          wizard.radius,
          impact.startX,
          impact.startZ,
          impact.dirX,
          impact.dirZ,
          impact.length,
          impact.halfWidth,
        )
      ) {
        applyKnockback(wizard, impact.dirX, impact.dirZ, MAP2_PILLARS.FALL_KNOCKBACK);
        const prevHp = wizard.hp;
        const died = wizard.takeDamage(impact.damage);
        const actualLoss = Math.max(0, prevHp - wizard.hp);
        wizard.triggerHitFeedback();
        if (wizard.id === this.player.id) {
          this.hitsTaken += 1;
        } else {
          this.hitsDealt += 1;
        }
        const creditId =
          this.lastPillarBreakerId && this.lastPillarBreakerId !== wizard.id
            ? this.lastPillarBreakerId
            : this.lastAttackerByVictim.get(wizard.id) ?? null;
        if (actualLoss > 0 && creditId && creditId !== wizard.id) {
          this.getRoundStat(creditId).indirectDmg += actualLoss;
          this.lastAttackerByVictim.set(wizard.id, creditId);
        }
        if (died) {
          this.handleWizardKilled(wizard);
        }
        this.showToast(`石柱倾倒砸中 ${wizard.displayLabel}！造成 ${impact.damage} 点重击伤害！`);
      }
    }
  }

  /* ============================================================================
   * Strict 60Hz Fixed-Timestep Simulation Loop
   * ========================================================================== */

  private fixedUpdate(dt: number): void {
    const mapSwitchReq = this.input.consumeMapSwitchRequest();
    if (mapSwitchReq === 'toggle') {
      const idx = MAP_CYCLE.indexOf(this.mapManager.getCurrentMapId());
      this.switchMap(MAP_CYCLE[(idx + 1) % MAP_CYCLE.length]);
    } else if (mapSwitchReq) {
      this.switchMap(mapSwitchReq);
    }

    if (this.input.consumeResetRequest()) {
      if (this.matchMode === 'economy' && this.roundSettled) {
        this.handlePostRoundAction();
      } else {
        this.resetRound();
      }
    }
    this.input.consumeVolleyTestRequest();
    if (this.input.consumeForceShrinkRequest()) {
      this.triggerManualShrink();
    }

    if (!this.victoryTriggered && this.player.alive) {
      this.matchElapsed += dt;
    }

    for (const w of this.wizards) {
      w.snapshotPosition();
      w.stepStatusTimers(dt);
    }
    for (const fb of this.fireballs) {
      fb.snapshotPosition();
    }
    for (const orb of this.healOrbs) {
      orb.snapshotPosition();
    }

    // 1. Step circular lava shrink zone
    const shrank = this.shrinkSim.step(dt);
    if (shrank) {
      if (this.shrinkSim.continuousMode) {
        this.showToast('第 5 次缩圈开启！圆形安全区持续缓慢收缩至 0，岩浆伤害每秒 +1！');
      } else {
        this.showToast(
          `第 ${this.shrinkSim.stage} 次缩圈！圆形安全区 → R=${this.shrinkSim.targetRadius.toFixed(1)}，岩浆伤害：${this.shrinkSim.getDamagePerSecond()}/s`,
        );
      }
    }

    this.mapManager.destroyTerrainOutsideZone(this.shrinkSim.currentRadius, this.particles);

    // 2. Step toppling stone pillars
    for (const pillar of this.mapManager.getStonePillars()) {
      if (pillar.toppling) {
        const impact = pillar.stepTopple(dt);
        if (impact) {
          this.handlePillarSlamImpact(impact);
        }
      }
    }

    // 3. Tick 5-slot skill cooldowns
    for (let i = 0; i < 5; i++) {
      if (this.slotCooldowns[i] > 0) {
        this.slotCooldowns[i] = Math.max(0, this.slotCooldowns[i] - dt);
      }
    }

    // 4. Player controls (locked when dead!)
    const aimPoint = this.input.updateAimPoint(this.camera);
    let playerMoveX = 0;
    let playerMoveZ = 0;

    if (this.player.alive) {
      this.player.facePoint(aimPoint.x, aimPoint.z);
      const moveDir = this.input.getMoveDirection();
      playerMoveX = moveDir.x;
      playerMoveZ = moveDir.z;

      for (let slotIdx = 0; slotIdx < 5; slotIdx++) {
        if (this.input.consumeSlotTrigger(slotIdx) && this.slotCooldowns[slotIdx] <= 0) {
          const skillId = this.activeSkills[slotIdx];
          if (!skillId) continue;
          this.castSkillById(skillId, this.player, aimPoint.x, aimPoint.z);
          this.slotCooldowns[slotIdx] = this.getSkillCooldownFor(this.player, skillId);
        }
      }
    }

    // 5. 4-Player FFA Bot AI decisions (each Bot targets its nearest living opponent!)
    const obstacles = this.mapManager.getObstacles();
    const botMoves: Array<{ x: number; z: number }> = this.bots.map(() => ({ x: 0, z: 0 }));
    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];
      if (!bot.alive) continue;
      const target =
        this.findNearestEnemyForProjectile(bot.id, bot.position.x, bot.position.z) ?? this.player;
      const ai = this.botAIs[i];
      const decision = ai.update(
        bot,
        target,
        this.shrinkSim.currentRadius,
        obstacles,
        this.fireballs,
        this.blackHoles.filter((c) => c.ownerId !== bot.id && c.isPulling),
        this.blizzards,
        [...this.meteors, ...this.blackHoles.filter((c) => c.ownerId !== bot.id && !c.impacted)],
        dt,
      );
      botMoves[i] = { x: decision.moveX, z: decision.moveZ };
      if (decision.cast && bot.alive && ai.hasSkill(decision.cast.skillId)) {
        this.castSkillById(
          decision.cast.skillId,
          bot,
          decision.cast.targetX,
          decision.cast.targetZ,
        );
      }
    }

    // 6. Update ice, quicksand, Black Hole & Blizzard surface flags BEFORE physics step
    for (const w of this.wizards) {
      w.onIce = w.alive && this.mapManager.isPointOnIce(w.position.x, w.position.z);
      w.inQuicksand = w.alive && this.mapManager.getQuicksandAt(w.position.x, w.position.z) !== null;
      w.inBlackHole = false;
      w.blackHoleSlow = 0;
    }

    for (const bh of this.blackHoles) {
      if (!bh.alive || !bh.isPulling) continue;
      for (const wizard of this.wizards) {
        if (!wizard.alive || wizard.id === bh.ownerId) continue;
        const dist = Math.hypot(bh.x - wizard.position.x, bh.z - wizard.position.z);
        if (dist <= bh.pullRadius) {
          wizard.inBlackHole = true;
          wizard.blackHoleSlow = Math.max(wizard.blackHoleSlow, bh.pullSlow);
        }
      }
    }

    for (const wizard of this.wizards) {
      let insideBlizzard = false;
      if (wizard.alive) {
        for (const bz of this.blizzards) {
          if (!bz.alive || !bz.active || wizard.id === bz.ownerId) continue;
          if (bz.containsPoint(wizard.position.x, wizard.position.z)) {
            insideBlizzard = true;
            break;
          }
        }
      }
      wizard.stepBlizzardSlow(insideBlizzard, dt);
    }

    // 7. Step decoupled velocity physics for Player & all 3 Bots
    if (this.player.alive) {
      stepBodyPhysics(this.player, playerMoveX, playerMoveZ, PHYSICS.MOVE_SPEED, dt);
    }
    for (let i = 0; i < this.bots.length; i++) {
      if (this.bots[i].alive) {
        stepBodyPhysics(this.bots[i], botMoves[i].x, botMoves[i].z, PHYSICS.MOVE_SPEED, dt);
      }
    }

    // 7b. Map 4 Quicksand gentle vortex center pull (when not mid-knockback)
    for (const w of this.wizards) {
      if (!w.alive || !w.inQuicksand || w.isKnockedBack) continue;
      const qs = this.mapManager.getQuicksandAt(w.position.x, w.position.z);
      if (qs) {
        applyGravityPull(
          w,
          qs.x,
          qs.z,
          qs.radius,
          MAP4_DESERT.QUICKSAND_PULL_FORCE,
          dt,
          PHYSICS.ARENA_RADIUS,
        );
      }
    }

    // 7c. Active Meteor Strikes: 1.5s delay -> 15 spell damage + 30 radial knockback + 3 terrain DMG
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      const impactedNow = m.step(dt);
      if (impactedNow) {
        this.sound.playMeteorImpact();
        this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.65);
        this.particles.spawnFireExplosion(
          new THREE.Vector3(m.x, 0.9, m.z),
          'meteor',
          m.ownerId !== this.player.id,
        );

        const meteorCaster = this.findWizardById(m.ownerId);
        for (const w of this.wizards) {
          if (!w.alive || w.id === m.ownerId) continue;
          const dx = w.position.x - m.x;
          const dz = w.position.z - m.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= m.radius + w.radius) {
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            this.applyKnockbackWithEconomy(meteorCaster, w, nx, nz, m.knockback);
            const died = this.applySpellDamageWithEconomy(meteorCaster, w, m.damage);
            if (w.iceArmorTimer > 0 && meteorCaster && meteorCaster.alive && meteorCaster.id !== w.id) {
              meteorCaster.applyChill(COMBAT.ICE_BOLT_SLOW_DURATION);
            }
            w.triggerHitFeedback();
            if (m.ownerId === this.player.id) this.hitsDealt += 1;
            else if (w.id === this.player.id) this.hitsTaken += 1;
            if (died) this.handleWizardKilled(w);
          }
        }

        for (const sk of this.skeletons) {
          if (!sk.alive || sk.summonerId === m.ownerId) continue;
          if (Math.hypot(sk.position.x - m.x, sk.position.z - m.z) <= m.radius + sk.radius) {
            sk.takeDamage(m.damage);
          }
        }

        for (const obs of obstacles) {
          if (!obs.alive) continue;
          const dx = obs.x - m.x;
          const dz = obs.z - m.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= m.radius + obs.radius) {
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            const destroyed = obs.takeDamage(COMBAT.METEOR_TERRAIN_DAMAGE, nx, nz);
            if (obs.kind === 'tree') {
              this.particles.spawnWoodDebris(new THREE.Vector3(obs.x, 0, obs.z), destroyed);
              if (destroyed) this.mapManager.removeTree(obs as TreeObstacle, true);
            } else if ((obs.kind === 'sand_obelisk' || obs.kind === 'arcane_crystal') && destroyed) {
              this.mapManager.removeMonolith(obs as BiomeMonolith);
            }
          }
        }
      }

      if (!m.alive) {
        this.scene.remove(m.root);
        m.dispose();
        this.meteors.splice(i, 1);
      }
    }

    // 8. Active Arcane Collapses: 0.7s pull -> 0.5s charge -> detonation
    for (let i = this.blackHoles.length - 1; i >= 0; i--) {
      const ac = this.blackHoles[i];
      const detonated = ac.step(dt);

      if (ac.isPulling) {
        for (const wizard of this.wizards) {
          if (!wizard.alive || wizard.id === ac.ownerId) continue;
          applyGravityPull(
            wizard,
            ac.x,
            ac.z,
            ac.pullRadius,
            ac.pullForce,
            dt,
            PHYSICS.ARENA_RADIUS,
          );
        }
      }

      if (detonated) {
        this.sound.playArcaneCollapseBlast();
        this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.5);
        this.particles.spawnArcaneCollapseBurst(new THREE.Vector3(ac.x, 0.9, ac.z));

        const acCaster = this.findWizardById(ac.ownerId);
        for (const wizard of this.wizards) {
          if (!wizard.alive || wizard.id === ac.ownerId) continue;
          const dx = wizard.position.x - ac.x;
          const dz = wizard.position.z - ac.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= ac.radius + wizard.radius) {
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            this.applyKnockbackWithEconomy(acCaster, wizard, nx, nz, ac.knockback);
            const died = this.applySpellDamageWithEconomy(acCaster, wizard, ac.damage);
            if (wizard.iceArmorTimer > 0 && acCaster && acCaster.alive && acCaster.id !== wizard.id) {
              acCaster.applyChill(COMBAT.ICE_BOLT_SLOW_DURATION);
            }
            wizard.triggerHitFeedback();
            if (ac.ownerId === this.player.id) this.hitsDealt += 1;
            else if (wizard.id === this.player.id) this.hitsTaken += 1;
            if (died) this.handleWizardKilled(wizard);
          }
        }

        for (const sk of this.skeletons) {
          if (!sk.alive || sk.summonerId === ac.ownerId) continue;
          if (Math.hypot(sk.position.x - ac.x, sk.position.z - ac.z) <= ac.radius + sk.radius) {
            sk.takeDamage(ac.damage);
          }
        }

        for (const obs of obstacles) {
          if (!obs.alive) continue;
          const dx = obs.x - ac.x;
          const dz = obs.z - ac.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= ac.radius + obs.radius) {
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            const destroyed = obs.takeDamage(COMBAT.ARCANE_COLLAPSE_TERRAIN_DAMAGE, nx, nz);
            if (obs.kind === 'tree') {
              this.particles.spawnWoodDebris(new THREE.Vector3(obs.x, 0, obs.z), destroyed);
              if (destroyed) this.mapManager.removeTree(obs as TreeObstacle, true);
            } else if ((obs.kind === 'sand_obelisk' || obs.kind === 'arcane_crystal') && destroyed) {
              this.mapManager.removeMonolith(obs as BiomeMonolith);
            }
          }
        }
      }

      if (!ac.alive) {
        this.scene.remove(ac.root);
        ac.dispose();
        this.blackHoles.splice(i, 1);
      }
    }

    // 8b. Active Blizzard storms: 2s delay -> 3s storm (3 HP/s spell damage + 30% slow)
    for (let i = this.blizzards.length - 1; i >= 0; i--) {
      const bz = this.blizzards[i];
      bz.step(dt);
      if (bz.consumeJustActivated()) {
        this.sound.playBlizzardStart();
      }
      if (!bz.alive) {
        this.scene.remove(bz.root);
        bz.dispose();
        this.blizzards.splice(i, 1);
        continue;
      }
      if (bz.active) {
        const bzCaster = this.findWizardById(bz.ownerId);
        for (const wizard of this.wizards) {
          if (!wizard.alive || wizard.id === bz.ownerId) continue;
          if (bz.containsPoint(wizard.position.x, wizard.position.z)) {
            const died = this.applySpellDamageWithEconomy(bzCaster, wizard, bz.dps * dt, true);
            if (wizard.iceArmorTimer > 0 && bzCaster && bzCaster.alive && bzCaster.id !== wizard.id) {
              bzCaster.chillStacks = Math.max(1, bzCaster.chillStacks);
              bzCaster.chillTimer = Math.max(bzCaster.chillTimer, 0.5);
            }
            if (died) this.handleWizardKilled(wizard);
          }
        }
        for (const sk of this.skeletons) {
          if (!sk.alive || sk.summonerId === bz.ownerId) continue;
          if (bz.containsPoint(sk.position.x, sk.position.z)) {
            sk.takeDamage(bz.dps * dt);
          }
        }
      }
    }

    // 8c. Summoned Skeletons (10s): Mage aims nearest enemy ±20° every 3s (90% Fireball / 10% Ice Bolt); Warrior tanks & attracts projectiles
    for (let i = this.skeletons.length - 1; i >= 0; i--) {
      const sk = this.skeletons[i];
      if (this.shrinkSim.isOutside(sk.position.x, sk.position.z)) {
        sk.takeDamage(this.shrinkSim.getDamagePerSecond() * dt);
      }
      const nearestEnemy = this.findNearestEnemyForProjectile(
        sk.summonerId,
        sk.position.x,
        sk.position.z,
      );
      const shot = sk.step(
        dt,
        nearestEnemy ? { x: nearestEnemy.position.x, z: nearestEnemy.position.z } : null,
      );
      if (shot) {
        this.spawnSkeletonProjectile(sk, shot.direction, shot.kind);
      }
      if (!sk.alive) {
        this.particles.spawnNecroBurst(
          sk.position.clone().setY(0.75),
          'skeleton_death',
          sk.isEnemy,
        );
        this.scene.remove(sk.root);
        sk.dispose();
        this.skeletons.splice(i, 1);
      }
    }

    // 8d. Crypt Swarm cone waves: 60% fireball speed, 4 cells, 12 spell DMG, 30% fireball knockback
    for (let i = this.cryptSwarms.length - 1; i >= 0; i--) {
      const sw = this.cryptSwarms[i];
      sw.step(dt);
      if (!sw.alive) {
        this.scene.remove(sw.root);
        sw.dispose();
        this.cryptSwarms.splice(i, 1);
        continue;
      }

      for (const wizard of this.wizards) {
        if (!wizard.alive || wizard.id === sw.ownerId) continue;
        if (sw.hitsTarget(wizard.id, wizard.position.x, wizard.position.z, wizard.radius)) {
          sw.hitTargetIds.add(wizard.id);

          // Spell Reflect blocks & launches a 1.5x reversed swarm back!
          if (wizard.reflectShieldTimer > 0) {
            const revDir = sw.direction.clone().negate();
            const rev = new CryptSwarmWave(
              `swarm-${++this.swarmCounter}`,
              wizard.id,
              wizard.role !== 'player',
              wizard.position.x,
              wizard.position.z,
              revDir,
            );
            rev.speed = sw.speed * COMBAT.REFLECT_SPEED_MULTIPLIER;
            rev.damage = Math.round(sw.damage * COMBAT.REFLECT_DAMAGE_MULTIPLIER * 100) / 100;
            this.cryptSwarms.push(rev);
            this.scene.add(rev.root);
            this.reflectCount += 1;
            this.particles.spawnReflectParryBurst(wizard.position.clone().setY(0.95), revDir);
            this.sound.playSpellReflect();
            this.triggerHitstop(PHYSICS.HITSTOP_REFLECT_SEC);
            this.showToast(
              `法术反制成功！已以 ${COMBAT.REFLECT_SPEED_MULTIPLIER}× 速度反弹地穴虫群（伤害 ${rev.damage}）`,
            );
            continue;
          }

          const swCaster = this.findWizardById(sw.ownerId);
          if (COMBAT.CRYPT_SWARM_KNOCKBACK > 0) {
            this.applyKnockbackWithEconomy(swCaster, wizard, sw.direction.x, sw.direction.z, COMBAT.CRYPT_SWARM_KNOCKBACK, false);
          }
          const died = this.applySpellDamageWithEconomy(swCaster, wizard, sw.damage);
          if (wizard.iceArmorTimer > 0 && swCaster && swCaster.alive && swCaster.id !== wizard.id) {
            swCaster.applyChill(COMBAT.ICE_BOLT_SLOW_DURATION);
          }
          wizard.triggerHitFeedback();
          this.particles.spawnNecroBurst(wizard.position.clone().setY(0.85), 'swarm_hit', sw.isEnemy);
          this.sound.playHit('death_coil');
          if (sw.ownerId === this.player.id) this.hitsDealt += 1;
          else if (wizard.id === this.player.id) this.hitsTaken += 1;
          if (died) this.handleWizardKilled(wizard);
        }
      }

      for (const sk of this.skeletons) {
        if (!sk.alive || sk.summonerId === sw.ownerId) continue;
        if (sw.hitsTarget(sk.id, sk.position.x, sk.position.z, sk.radius)) {
          sw.hitTargetIds.add(sk.id);
          sk.takeDamage(sw.damage);
        }
      }
    }

    // 9. Resolve solid non-pushing wizard-obstacle & wizard-wizard collisions
    for (let pass = 0; pass < 2; pass++) {
      for (const wizard of this.wizards) {
        if (!wizard.alive) continue;
        for (const obs of obstacles) {
          if (!obs.alive) continue;
          resolveWizardObstacleCollision(wizard, obs, PHYSICS.ARENA_RADIUS);
        }
      }
      for (let i = 0; i < this.wizards.length; i++) {
        if (!this.wizards[i].alive) continue;
        for (let j = i + 1; j < this.wizards.length; j++) {
          if (this.wizards[j].alive) {
            resolveWizardPairCollision(this.wizards[i], this.wizards[j], PHYSICS.ARENA_RADIUS);
          }
        }
      }
    }

    // 9b. Map 5 Arcane Portals: teleport living wizards between paired pads (with cooldown)
    const portalPairs = this.mapManager.getPortalPairs();
    if (portalPairs.length > 0) {
      for (const w of this.wizards) {
        if (!w.alive || w.portalCooldown > 0) continue;
        for (const pair of portalPairs) {
          if (!pair.alive) continue;
          const dest = pair.getDestinationForPoint(w.position.x, w.position.z, 0);
          if (dest) {
            w.portalCooldown = MAP5_ARCANE.PORTAL_WIZARD_COOLDOWN;
            this.teleportWizardSafely(w, dest.toX, dest.toZ);
            this.particles.spawnExplosion(
              new THREE.Vector3(dest.fromX, 0.7, dest.fromZ),
              pair.colorHex,
              0xffffff,
            );
            this.particles.spawnExplosion(
              new THREE.Vector3(dest.toX, 0.7, dest.toZ),
              pair.colorHex,
              0xffffff,
            );
            break;
          }
        }
      }
    }

    // 11. Outside circular lava shrink-zone DPS + ambient lava embers
    const zoneDps = this.shrinkSim.getDamagePerSecond();
    this.burnParticleTimer += dt;
    const emitBurn = this.burnParticleTimer >= 0.14;
    if (emitBurn) this.burnParticleTimer = 0;

    for (const w of this.wizards) {
      if (!w.alive) {
        w.inDangerZone = false;
        continue;
      }
      const outside = this.shrinkSim.isOutside(w.position.x, w.position.z);
      w.inDangerZone = outside;
      if (outside) {
        if (w.lavaWalkerReady) {
          w.lavaWalkerReady = false;
          w.lavaImmunityTimer = ECONOMY.LAVA_WALKER_IMMUNITY_SEC;
          this.showToast(
            `🧪 ${w.displayLabel} 岩浆行者药剂生效！获得 ${ECONOMY.LAVA_WALKER_IMMUNITY_SEC}s 岩浆免疫！`,
          );
        }
        if (w.lavaImmunityTimer <= 0) {
          const prevHp = w.hp;
          const died = w.takeDamage(zoneDps * dt * w.lavaDamageMult);
          const actualBurn = Math.max(0, prevHp - w.hp);
          if (actualBurn > 0) {
            const creditId =
              (w.lastKnockedById && w.lastKnockedById !== w.id ? w.lastKnockedById : null) ??
              this.lastAttackerByVictim.get(w.id) ??
              null;
            if (creditId && creditId !== w.id) {
              this.getRoundStat(creditId).indirectDmg += actualBurn;
            }
          }
          if (w.consumeEmergencyPotionTriggered()) {
            this.particles.spawnExplosion(w.position.clone().setY(1.0), 0x22c55e, 0x86efac);
            this.sound.playHeal();
            this.showToast(
              `❤️‍🩹 ${w.displayLabel} 急救生命合剂触发，回复 ${ECONOMY.EMERGENCY_POTION_HEAL} HP！`,
            );
          }
          if (emitBurn) {
            this.particles.spawnZoneBurn(w.position);
          }
          if (died) {
            this.handleWizardKilled(w, true);
          }
        }
      }
    }

    if (this.shrinkSim.currentRadius < PHYSICS.ARENA_RADIUS - 0.15) {
      this.lavaRimParticleTimer += dt;
      if (this.lavaRimParticleTimer >= 0.12) {
        this.lavaRimParticleTimer = 0;
        const a = Math.random() * Math.PI * 2;
        const r =
          this.shrinkSim.currentRadius +
          Math.random() * Math.max(0.4, PHYSICS.ARENA_RADIUS - this.shrinkSim.currentRadius);
        this.particles.spawnZoneBurn(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
      }
    }

    // 12. Steer Homing Bolts, apply Skeleton Warrior 1-cell projectile attraction & step all projectiles
    for (const fb of this.fireballs) {
      if (fb.alive && fb.kind === 'homing_bolt') {
        const target = this.findNearestEnemyForProjectile(
          fb.ownerId,
          fb.position.x,
          fb.position.z,
        );
        if (target) {
          fb.steerHoming(target.position.x, target.position.z, obstacles, dt);
        }
      }

      // Skeleton Warrior automatically attracts ALL incoming enemy projectiles within 1 grid cell (2.0u)!
      if (fb.alive && this.skeletons.length > 0) {
        for (const sk of this.skeletons) {
          if (!sk.alive || sk.role !== 'warrior') continue;
          if (
            fb.ownerId === sk.id ||
            fb.ownerId === sk.summonerId ||
            fb.friendlyOwnerId === sk.summonerId
          ) {
            continue;
          }
          if (fb.lastBounceId === sk.id && fb.bounceIgnoreTicks > 0) continue;
          if (sk.isWithinAttractRange(fb.position.x, fb.position.z, fb.radius)) {
            fb.attractToward(sk.position.x, sk.position.z, dt);
            break;
          }
        }
      }

      fb.stepPhysics(dt);

      // Death Coil 2nd stage: after 8 cells (16u) without hitting, redirects toward nearest enemy at 8 cells/s!
      if (
        fb.alive &&
        fb.kind === 'death_coil' &&
        !fb.deathCoilRedirected &&
        fb.traveledDistance >= COMBAT.DEATH_COIL_TURN_DISTANCE
      ) {
        const target = this.findNearestEnemyForProjectile(
          fb.ownerId,
          fb.position.x,
          fb.position.z,
        );
        if (target) {
          fb.triggerDeathCoilRedirect(target.position.x, target.position.z);
          this.particles.spawnRicochetSpark(fb.position.clone());
        } else {
          fb.triggerDeathCoilRedirect(
            fb.position.x + fb.direction.x,
            fb.position.z + fb.direction.z,
          );
        }
      }

      // Map 5 Arcane Portals: projectiles warp cleanly through paired pads (max once per pair!)
      if (fb.alive && portalPairs.length > 0) {
        for (const pair of portalPairs) {
          if (!pair.alive || fb.teleportedPortalPairs.has(pair.pairIndex)) continue;
          const dest = pair.getDestinationForPoint(fb.position.x, fb.position.z, fb.radius);
          if (dest) {
            fb.teleportedPortalPairs.add(pair.pairIndex);
            this.particles.spawnRicochetSpark(new THREE.Vector3(dest.fromX, fb.position.y, dest.fromZ));
            const exitOffset = pair.radius * 0.45;
            fb.position.set(
              dest.toX + fb.direction.x * exitOffset,
              fb.position.y,
              dest.toZ + fb.direction.z * exitOffset,
            );
            fb.prevPosition.copy(fb.position);
            this.particles.spawnRicochetSpark(fb.position.clone());
            this.sound.playBlink();
            break;
          }
        }
      }

      // Ricochet Bolt: bounces inward once on first circular arena boundary hit!
      if (
        fb.alive &&
        fb.kind === 'ricochet' &&
        !fb.boundaryBounceUsed &&
        Math.hypot(fb.position.x, fb.position.z) >= PHYSICS.ARENA_RADIUS - fb.radius
      ) {
        if (fb.bounceOffArenaBoundary(PHYSICS.ARENA_RADIUS)) {
          this.particles.spawnRicochetSpark(fb.position.clone());
          this.sound.playRicochetBounce();
          continue;
        }
      }

      const outOfBounds = isPointOutsideArena(fb.position.x, fb.position.z, 0.4, PHYSICS.ARENA_RADIUS);

      if (fb.alive && (fb.reachedMaxDistance || outOfBounds)) {
        if (fb.kind === 'swap_orb') {
          fb.alive = false;
          const caster = this.findWizardById(fb.ownerId);
          if (caster && caster.alive) {
            this.teleportWizardSafely(caster, fb.position.x, fb.position.z);
            if (COMBAT.SWAP_MISS_SHIELD_HP > 0 && COMBAT.SWAP_MISS_SHIELD_DURATION > 0) {
              const sc = this.getSkillScalingFor(caster, 'swap');
              caster.grantShield(
                Math.round(COMBAT.SWAP_MISS_SHIELD_HP * sc.powerMult * 10) / 10,
                COMBAT.SWAP_MISS_SHIELD_DURATION,
              );
            }
          }
          continue;
        }
        if (fb.kind === 'blackhole_orb') {
          fb.alive = false;
          this.spawnBlackHole(fb.ownerId, fb.position.x, fb.position.z);
          continue;
        }
        fb.alive = false;
        this.spawnProjectileImpactVfx(fb);
      }
    }

    // 13. Projectile-vs-Projectile mid-air collision:
    // - Swap Orb is completely immune to fireball cancellation (passes through untouched).
    // - Black Hole Orb colliding with any fireball cancels that fireball AND immediately spawns a Black Hole!
    // - Giant Fireball & Death Coil cannot be cancelled by normal fireballs.
    for (let i = 0; i < this.fireballs.length; i++) {
      const a = this.fireballs[i];
      if (!a.alive || a.immuneToProjectileClash) continue;
      for (let j = i + 1; j < this.fireballs.length; j++) {
        const b = this.fireballs[j];
        if (!b.alive || b.immuneToProjectileClash) continue;
        if (a.volleyId === b.volleyId) continue;

        if (
          checkCircleCollision(
            a.position.x,
            a.position.z,
            a.radius,
            b.position.x,
            b.position.z,
            b.radius,
          )
        ) {
          const mid = new THREE.Vector3().addVectors(a.position, b.position).multiplyScalar(0.5);

          // Black Hole Orb hits a fireball -> cancels fireball AND immediately forms Black Hole!
          if (a.kind === 'blackhole_orb' || b.kind === 'blackhole_orb') {
            const bhOrb = a.kind === 'blackhole_orb' ? a : b;
            const other = a.kind === 'blackhole_orb' ? b : a;
            bhOrb.alive = false;
            other.alive = false;
            this.clashCount += 1;
            this.particles.spawnFireballClash(mid);
            this.spawnBlackHole(bhOrb.ownerId, mid.x, mid.z);
            this.showToast('奥术坍缩撞击火球！已抵消火球并当场展开坍缩奇点！');
            break;
          }

          if (a.cannotBeCancelledByNormal && !b.cannotBeCancelledByNormal) {
            b.alive = false;
            if (a.kind === 'giant_fireball') {
              a.damage = Math.max(0, a.damage - COMBAT.GIANT_FIREBALL_ABSORB_DAMAGE_DECAY);
              a.knockbackForce = Math.max(0, a.knockbackForce - COMBAT.GIANT_FIREBALL_ABSORB_KB_DECAY);
            }
            this.spawnProjectileImpactVfx(b);
            this.sound.playHit(b.kind);
            continue;
          } else if (b.cannotBeCancelledByNormal && !a.cannotBeCancelledByNormal) {
            a.alive = false;
            if (b.kind === 'giant_fireball') {
              b.damage = Math.max(0, b.damage - COMBAT.GIANT_FIREBALL_ABSORB_DAMAGE_DECAY);
              b.knockbackForce = Math.max(0, b.knockbackForce - COMBAT.GIANT_FIREBALL_ABSORB_KB_DECAY);
            }
            this.spawnProjectileImpactVfx(a);
            this.sound.playHit(a.kind);
            break;
          } else {
            a.alive = false;
            b.alive = false;
            this.clashCount += 1;
            this.particles.spawnFireballClash(mid);
            this.sound.playClash();
            this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.22);
            break;
          }
        }
      }
    }

    // 14. Projectile-vs-Terrain (Trees + Stone Pillars + Obelisks + Crystals)
    for (const fb of this.fireballs) {
      if (!fb.alive || fb.ignoresTerrain) continue;
      for (const obs of obstacles) {
        if (!obs.alive) continue;
        if (fb.lastBounceId === obs.id && fb.bounceIgnoreTicks > 0) continue;

        if (
          checkCircleCollision(
            fb.position.x,
            fb.position.z,
            fb.radius,
            obs.x,
            obs.z,
            obs.radius,
          )
        ) {
          if (fb.kind === 'swap_orb') {
            // Swap positions between caster and hit terrain obstacle!
            fb.alive = false;
            const caster = this.findWizardById(fb.ownerId);
            if (caster && caster.alive) {
              const oldCasterX = caster.position.x;
              const oldCasterZ = caster.position.z;
              const oldObsX = obs.x;
              const oldObsZ = obs.z;

              obs.setPosition(oldCasterX, oldCasterZ);
              caster.position.set(oldObsX, 0, oldObsZ);
              clampBodyToArena(caster, PHYSICS.ARENA_RADIUS);
              caster.prevPosition.copy(caster.position);

              this.particles.spawnSwapTether(
                new THREE.Vector3(oldCasterX, 0.9, oldCasterZ),
                new THREE.Vector3(oldObsX, 0.9, oldObsZ),
              );
              this.sound.playSwap();
              const obsName =
                obs.kind === 'stone_pillar'
                  ? '石柱'
                  : obs.kind === 'sand_obelisk'
                    ? '沙岩方尖碑'
                    : obs.kind === 'arcane_crystal'
                      ? '奥术水晶柱'
                      : '树木';
              this.showToast(`移形换位：已与${obsName}互换位置！`);
            }
            break;
          }

          if (fb.kind === 'blackhole_orb') {
            fb.alive = false;
            this.spawnBlackHole(fb.ownerId, fb.position.x, fb.position.z);
            break;
          }

          if (fb.kind === 'homing_bolt') {
            // Homing bolt glides around terrain rather than detonating on it
            const dx = fb.position.x - obs.x;
            const dz = fb.position.z - obs.z;
            const dist = Math.hypot(dx, dz) || 1;
            const safeDist = obs.radius + fb.radius + 0.1;
            fb.position.x = obs.x + (dx / dist) * safeDist;
            fb.position.z = obs.z + (dz / dist) * safeDist;
            continue;
          }

          if (fb.kind === 'ricochet') {
            obs.takeDamage(0, fb.direction.x, fb.direction.z);
            this.particles.spawnRicochetSpark(fb.position);
            this.sound.playRicochetBounce();
            fb.applyBounce(obs.x, obs.z, obs.radius, obs.id);
            break;
          }

          fb.alive = false;
          const destroyed = obs.takeDamage(fb.terrainDamage, fb.direction.x, fb.direction.z);
          this.spawnProjectileImpactVfx(fb);
          this.sound.playHit(fb.kind);

          if (obs.kind === 'tree') {
            this.particles.spawnWoodDebris(new THREE.Vector3(obs.x, 0, obs.z), destroyed);
            if (destroyed) {
              this.mapManager.removeTree(obs as TreeObstacle, true);
              this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.32);
            }
          } else if (obs.kind === 'stone_pillar' && destroyed) {
            this.lastPillarBreakerId = fb.friendlyOwnerId ?? fb.ownerId;
            this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.34);
          } else if (obs.kind === 'sand_obelisk' && destroyed) {
            this.mapManager.removeMonolith(obs as BiomeMonolith);
            this.particles.spawnExplosion(new THREE.Vector3(obs.x, 0.9, obs.z), 0xd97706, 0xfef3c7);
            this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.3);
          } else if (obs.kind === 'arcane_crystal' && destroyed) {
            const crystalBreakerId = fb.friendlyOwnerId ?? fb.ownerId;
            this.mapManager.removeMonolith(obs as BiomeMonolith);
            this.particles.spawnExplosion(new THREE.Vector3(obs.x, 1.0, obs.z), 0x8b5cf6, 0x38bdf8);
            this.sound.playClash();
            this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.44);
            for (const w of this.wizards) {
              if (!w.alive) continue;
              const dx = w.position.x - obs.x;
              const dz = w.position.z - obs.z;
              const dist = Math.hypot(dx, dz);
              if (dist <= MAP5_ARCANE.CRYSTAL_BLAST_RADIUS + w.radius) {
                const nx = dist > 1e-4 ? dx / dist : 1;
                const nz = dist > 1e-4 ? dz / dist : 0;
                applyKnockback(w, nx, nz, MAP5_ARCANE.CRYSTAL_BLAST_KNOCKBACK);
                const prevHp = w.hp;
                const died = w.takeSpellDamage(MAP5_ARCANE.CRYSTAL_BLAST_DAMAGE);
                const actualLoss = Math.max(0, prevHp - w.hp);
                if (actualLoss > 0 && crystalBreakerId && crystalBreakerId !== w.id) {
                  this.getRoundStat(crystalBreakerId).indirectDmg += actualLoss;
                  this.lastAttackerByVictim.set(w.id, crystalBreakerId);
                }
                w.triggerHitFeedback();
                if (died) this.handleWizardKilled(w);
              }
            }
            this.showToast(
              `奥术水晶柱碎裂引爆！周围 ${MAP5_ARCANE.CRYSTAL_BLAST_RADIUS} 半径造成 ${MAP5_ARCANE.CRYSTAL_BLAST_DAMAGE} 点奥术震荡！`,
            );
          }
          break;
        }
      }
    }

    // 14b. Projectile-vs-Skeleton Units (1 HP Mage / 15 HP Projectile-Attracting Warrior)
    for (const fb of this.fireballs) {
      if (!fb.alive) continue;
      for (const sk of this.skeletons) {
        if (!sk.alive) continue;
        if (fb.ownerId === sk.id || fb.ownerId === sk.summonerId || fb.friendlyOwnerId === sk.summonerId) {
          continue;
        }
        if (fb.lastBounceId === sk.id && fb.bounceIgnoreTicks > 0) continue;
        if (checkCircleCollision(fb.position.x, fb.position.z, fb.radius, sk.position.x, sk.position.z, sk.radius)) {
          if (fb.kind === 'swap_orb') {
            fb.alive = false;
            const caster = this.findWizardById(fb.ownerId);
            if (caster && caster.alive) {
              const cx = caster.position.x;
              const cz = caster.position.z;
              const sx = sk.position.x;
              const sz = sk.position.z;
              sk.setPosition(cx, cz);
              caster.position.set(sx, 0, sz);
              clampBodyToArena(caster, PHYSICS.ARENA_RADIUS);
              caster.prevPosition.copy(caster.position);
              this.particles.spawnSwapTether(
                new THREE.Vector3(cx, 0.9, cz),
                new THREE.Vector3(sx, 0.9, sz),
              );
              this.sound.playSwap();
            }
            break;
          }

          sk.takeDamage(Math.max(1, fb.damage));
          if (fb.kind === 'blackhole_orb') {
            fb.alive = false;
            this.spawnBlackHole(fb.ownerId, sk.position.x, sk.position.z);
          } else if (fb.kind !== 'ricochet') {
            fb.alive = false;
            this.spawnProjectileImpactVfx(fb);
            this.sound.playHit(fb.kind);
          } else {
            this.particles.spawnRicochetSpark(fb.position);
            this.sound.playRicochetBounce();
            fb.applyBounce(sk.position.x, sk.position.z, sk.radius, sk.id);
          }
          break;
        }
      }
    }

    // 15. Projectile-vs-Wizard (Spell Reflect + Hitstop -> Swap/BlackHole -> Knockback/Damage/Chill -> Kill Hitstop)
    for (const fb of this.fireballs) {
      if (!fb.alive) continue;
      for (const wizard of this.wizards) {
        if (!wizard.alive) continue;
        if (wizard.id === fb.ownerId || wizard.id === fb.friendlyOwnerId) continue;
        if (fb.lastBounceId === wizard.id && fb.bounceIgnoreTicks > 0) continue;

        if (
          checkCircleCollision(
            fb.position.x,
            fb.position.z,
            fb.radius,
            wizard.position.x,
            wizard.position.z,
            wizard.radius,
          )
        ) {
          // Spell Reflect interception + 48ms Hitstop!
          if (wizard.reflectShieldTimer > 0) {
            fb.reflectBack(
              wizard.id,
              wizard.role !== 'player',
              wizard.position.x,
              wizard.position.z,
              wizard.radius,
              COMBAT.REFLECT_SPEED_MULTIPLIER,
              COMBAT.REFLECT_DAMAGE_MULTIPLIER,
            );
            this.reflectCount += 1;
            this.particles.spawnReflectParryBurst(fb.position, fb.direction);
            this.sound.playSpellReflect();
            this.triggerHitstop(PHYSICS.HITSTOP_REFLECT_SEC);
            this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.28);
            this.showToast(
              `法术反制成功！已以 ${COMBAT.REFLECT_SPEED_MULTIPLIER}× 速度反弹回去（伤害 ${fb.damage}）`,
            );
            break;
          }

          if (fb.kind === 'swap_orb') {
            fb.alive = false;
            const caster = this.findWizardById(fb.ownerId);
            if (caster && caster.alive) {
              const cx = caster.position.x;
              const cz = caster.position.z;
              const wx = wizard.position.x;
              const wz = wizard.position.z;

              caster.position.set(wx, 0, wz);
              caster.prevPosition.copy(caster.position);
              wizard.position.set(cx, 0, cz);
              wizard.prevPosition.copy(wizard.position);

              wizard.markKnockedBy(caster.id);
              const swapDmg = fb.damage > 0 ? fb.damage : COMBAT.SWAP_HIT_DAMAGE;
              if (swapDmg > 0) {
                const died = this.applySpellDamageWithEconomy(caster, wizard, swapDmg);
                if (wizard.iceArmorTimer > 0) {
                  caster.applyChill(COMBAT.ICE_BOLT_SLOW_DURATION);
                }
                if (died) this.handleWizardKilled(wizard);
              }
              wizard.triggerHitFeedback();
              if (caster.id === this.player.id) this.hitsDealt += 1;
              else if (wizard.id === this.player.id) this.hitsTaken += 1;

              this.particles.spawnSwapTether(
                new THREE.Vector3(cx, 0.9, cz),
                new THREE.Vector3(wx, 0.9, wz),
              );
              this.sound.playSwap();
              this.showToast(
                swapDmg > 0
                  ? `移形换位：已互换位置并造成 ${swapDmg.toFixed(1)} 点伤害！`
                  : '移形换位：已与目标互换位置！',
              );
            }
            break;
          }

          if (fb.kind === 'blackhole_orb') {
            fb.alive = false;
            this.spawnBlackHole(fb.ownerId, wizard.position.x, wizard.position.z);
            break;
          }

          const hitDirX = fb.direction.x;
          const hitDirZ = fb.direction.z;
          const dmg = fb.damage;
          const fbAttacker = this.findWizardById(fb.friendlyOwnerId ?? fb.ownerId);

          if (fb.knockbackForce > 0) {
            this.applyKnockbackWithEconomy(fbAttacker, wizard, hitDirX, hitDirZ, fb.knockbackForce);
          }
          const died = this.applySpellDamageWithEconomy(fbAttacker, wizard, dmg);
          if (wizard.iceArmorTimer > 0 && dmg > 0 && fbAttacker && fbAttacker.alive && fbAttacker.id !== wizard.id) {
            fbAttacker.applyChill(COMBAT.ICE_BOLT_SLOW_DURATION);
          }
          wizard.triggerHitFeedback();
          if (fb.appliesChill) {
            wizard.applyChill(COMBAT.ICE_BOLT_SLOW_DURATION);
          }

          // Death Coil lifesteal: launches a 12.5 cells/s Soul Heal Orb flying back to the caster!
          if (fb.healOnHit > 0) {
            const caster = this.findWizardById(fb.ownerId);
            if (caster && caster.alive) {
              const orb = new SoulHealOrb(
                `heal-${++this.healOrbCounter}`,
                caster.id,
                fb.healOnHit,
                wizard.position.x,
                wizard.position.z,
              );
              this.healOrbs.push(orb);
              this.scene.add(orb.root);
            }
          }

          if (fb.ownerId === this.player.id || fb.ownerId.startsWith('volley-emitter-')) {
            this.hitsDealt += 1;
            this.cameraShakeIntensity = Math.max(
              this.cameraShakeIntensity,
              fb.kind === 'giant_fireball' ? 0.42 : 0.24,
            );
          } else if (wizard.id === this.player.id) {
            this.hitsTaken += 1;
            this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.45);
          }

          if (died) {
            this.handleWizardKilled(wizard);
          }

          if (fb.kind === 'ricochet') {
            this.particles.spawnRicochetSpark(fb.position);
            this.sound.playRicochetBounce();
            fb.applyBounce(wizard.position.x, wizard.position.z, wizard.radius, wizard.id);
          } else {
            fb.alive = false;
            this.spawnProjectileImpactVfx(fb);
            this.sound.playHit(fb.kind);
          }
          break;
        }
      }
    }

    // 16. Purge destroyed projectiles & step returning Death Coil Soul Heal Orbs
    for (let i = this.fireballs.length - 1; i >= 0; i--) {
      if (!this.fireballs[i].alive) {
        const fb = this.fireballs[i];
        this.scene.remove(fb.root);
        fb.dispose();
        this.fireballs.splice(i, 1);
      }
    }

    for (let i = this.healOrbs.length - 1; i >= 0; i--) {
      const orb = this.healOrbs[i];
      const caster = this.findWizardById(orb.targetWizardId);
      if (!caster || !caster.alive) {
        this.scene.remove(orb.root);
        orb.dispose();
        this.healOrbs.splice(i, 1);
        continue;
      }
      const arrived = orb.step(caster.position.x, caster.position.z, caster.radius, dt);
      if (arrived) {
        const healed = caster.heal(orb.healAmount);
        if (healed > 0) {
          this.particles.spawnNecroBurst(caster.position.clone().setY(1.0), 'heal', false);
          this.sound.playHeal();
        }
      }
      if (!orb.alive) {
        this.scene.remove(orb.root);
        orb.dispose();
        this.healOrbs.splice(i, 1);
      }
    }
  }

  private spawnProjectileImpactVfx(fb: Fireball): void {
    if (fb.kind === 'giant_fireball') {
      this.particles.spawnFireExplosion(fb.position, 'giant', fb.isEnemy);
      this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, 0.34);
    } else if (fb.kind === 'barrage_extra') {
      this.particles.spawnFireExplosion(fb.position, 'barrage', fb.isEnemy);
    } else if (fb.kind === 'fireball') {
      this.particles.spawnFireExplosion(fb.position, 'normal', fb.isEnemy);
    } else if (fb.kind === 'ice_bolt') {
      this.particles.spawnFrostImpact(fb.position, fb.isEnemy);
    } else if (fb.kind === 'death_coil') {
      this.particles.spawnNecroBurst(fb.position, 'coil', fb.isEnemy);
    } else {
      this.particles.spawnExplosion(fb.position, fb.primaryColor, fb.coreColor);
    }
  }

  private updateVisuals(alpha: number, renderDt: number): void {
    for (const w of this.wizards) {
      w.syncVisuals(alpha, renderDt);
    }
    for (const fb of this.fireballs) {
      fb.syncVisuals(alpha, renderDt, this.particles);
    }
    for (const bh of this.blackHoles) {
      bh.updateVisuals(renderDt, this.particles);
    }
    for (const bz of this.blizzards) {
      bz.updateVisuals(renderDt, this.particles);
    }
    for (const m of this.meteors) {
      m.updateVisuals(renderDt, this.particles);
    }
    for (const sk of this.skeletons) {
      sk.updateVisuals(renderDt, this.particles);
    }
    for (const sw of this.cryptSwarms) {
      sw.updateVisuals(renderDt, this.particles);
    }
    for (const orb of this.healOrbs) {
      orb.syncVisuals(alpha, renderDt, this.particles);
    }

    this.mapManager.updateVisuals(renderDt);
    this.shrinkView.sync(this.shrinkSim.currentRadius, renderDt);
    this.particles.update(renderDt);
    this.syncSpellLightPool();

    const playing = this.screenState === 'playing';
    this.reticleGroup.visible = playing && this.player.alive;
    this.aimLine.visible = playing && this.player.alive;

    if (!playing) {
      // Gentle scenic camera orbit on Title / Exit screen
      this.titleOrbitAngle += renderDt * 0.16;
      this.camera.position.set(
        Math.sin(this.titleOrbitAngle) * 24,
        24,
        Math.cos(this.titleOrbitAngle) * 24,
      );
      this.camera.lookAt(0, 0, 0);
      return;
    }

    if (this.player.alive) {
      const aimPoint = this.input.updateAimPoint(this.camera);
      const clampedAim = clampPointToCircle(aimPoint.x, aimPoint.z, PHYSICS.ARENA_RADIUS);
      this.reticleGroup.position.set(clampedAim.x, 0.04, clampedAim.z);
      this.reticleGroup.rotation.y += renderDt * 2.5;

      this.aimLinePositions[0] = this.player.root.position.x;
      this.aimLinePositions[1] = 0.08;
      this.aimLinePositions[2] = this.player.root.position.z;
      this.aimLinePositions[3] = clampedAim.x;
      this.aimLinePositions[4] = 0.08;
      this.aimLinePositions[5] = clampedAim.z;
      this.aimLine.geometry.attributes.position.needsUpdate = true;
    }

    const desiredTargetX = this.player.root.position.x * VISUALS.CAMERA_FOLLOW_FACTOR;
    const desiredTargetZ = this.player.root.position.z * VISUALS.CAMERA_FOLLOW_FACTOR;
    const camLerp = Math.min(1, renderDt * VISUALS.CAMERA_SMOOTH_SPEED);
    this.cameraTarget.x += (desiredTargetX - this.cameraTarget.x) * camLerp;
    this.cameraTarget.z += (desiredTargetZ - this.cameraTarget.z) * camLerp;

    let shakeX = 0;
    let shakeZ = 0;
    if (this.cameraShakeIntensity > 0.005) {
      shakeX = (Math.random() - 0.5) * 2 * this.cameraShakeIntensity;
      shakeZ = (Math.random() - 0.5) * 2 * this.cameraShakeIntensity;
      this.cameraShakeIntensity *= Math.exp(-VISUALS.CAMERA_SHAKE_DECAY * renderDt);
    } else {
      this.cameraShakeIntensity = 0;
    }

    this.camera.position.set(
      this.cameraTarget.x + shakeX,
      VISUALS.CAMERA_OFFSET_Y,
      this.cameraTarget.z + VISUALS.CAMERA_OFFSET_Z + shakeZ,
    );
    this.camera.lookAt(this.cameraTarget.x + shakeX * 0.4, 0, this.cameraTarget.z + shakeZ * 0.4);

    this.updateHud();
  }

  /**
   * Assigns up to 4 highest-priority active spells to the persistent fixed PointLightPool.
   * Zero lights are ever added/removed from the scene -> zero WebGL shader recompilations!
   */
  private syncSpellLightPool(): void {
    let idx = 0;
    const maxLights = this.spellLightPool.length;
    const assign = (x: number, y: number, z: number, colorHex: number, intensity: number, distance: number) => {
      if (idx >= maxLights || intensity <= 0.05) return;
      const pl = this.spellLightPool[idx++];
      pl.position.set(x, y, z);
      pl.color.setHex(colorHex);
      pl.intensity = intensity;
      pl.distance = distance;
    };

    for (const m of this.meteors) {
      if (m.alive) {
        assign(m.x + m.lightLocalPos.x, m.lightLocalPos.y, m.z + m.lightLocalPos.z, m.lightColorHex, m.lightIntensity, m.lightDistance);
      }
    }
    for (const ac of this.blackHoles) {
      if (ac.alive) {
        assign(ac.x, 1.6, ac.z, ac.lightColorHex, ac.lightIntensity, ac.lightDistance);
      }
    }
    for (const bz of this.blizzards) {
      if (bz.alive) {
        assign(bz.x, 2.4, bz.z, bz.lightColorHex, bz.lightIntensity, bz.lightDistance);
      }
    }
    for (const fb of this.fireballs) {
      if (fb.alive && fb.kind === 'giant_fireball') {
        assign(fb.position.x, fb.position.y, fb.position.z, fb.lightColorHex, fb.lightIntensity, fb.lightDistance);
      }
    }
    for (const sw of this.cryptSwarms) {
      if (sw.alive) {
        const r = Math.max(0.8, sw.traveled);
        assign(
          sw.originX + sw.direction.x * r,
          1.0,
          sw.originZ + sw.direction.z * r,
          sw.lightColorHex,
          sw.lightIntensity,
          sw.lightDistance,
        );
      }
    }
    for (const fb of this.fireballs) {
      if (fb.alive && fb.kind !== 'giant_fireball') {
        assign(fb.position.x, fb.position.y, fb.position.z, fb.lightColorHex, fb.lightIntensity, fb.lightDistance);
      }
    }
    while (idx < maxLights) {
      this.spellLightPool[idx++].intensity = 0;
    }
  }

  private updateHud(): void {
    const inputSpeed = Math.hypot(this.player.inputVelocity.x, this.player.inputVelocity.z);
    const speedCap = this.player.alive ? getEffectiveMoveSpeed(this.player, PHYSICS.MOVE_SPEED) : 0;
    const slowPct = Math.round(getSlowPenaltyFraction(this.player) * 100);
    const kbSpeed = Math.hypot(
      this.player.knockbackVelocity.x,
      this.player.knockbackVelocity.z,
    );

    if (this.hudTerrain) {
      this.hudTerrain.textContent = this.mapManager.getTerrainStatusText();
    }

    if (this.hudBotSkills) {
      const aliveCount = this.wizards.filter((w) => w.alive).length;
      const diffLabel = BOT_DIFFICULTY_LABELS[this.settings.botDifficulty];
      const botHpLine = this.bots
        .map((b) => `${b.displayLabel.replace('AI ', '')}:${b.alive ? Math.ceil(b.hp) : '亡'}`)
        .join(' | ');
      this.hudBotSkills.textContent = `[${diffLabel}] 存活 ${aliveCount}/4 (${botHpLine})`;
    }

    if (this.hudZone) {
      const rStr = this.shrinkSim.currentRadius.toFixed(1);
      const dps = this.shrinkSim.getDamagePerSecond();
      if (this.shrinkSim.continuousMode) {
        this.hudZone.textContent = `R=${rStr} | 持续缩圈 | ${dps.toFixed(1)}/s (+1/s)`;
      } else {
        const nextSec = Math.max(0, this.shrinkSim.timeUntilNextShrink).toFixed(1);
        this.hudZone.textContent = `R=${rStr} | ${nextSec}s | ${dps}/s`;
      }
      this.hudZone.classList.toggle('zone-danger', this.player.inDangerZone);
    }

    if (this.hudSurface) {
      const tags: string[] = [];
      if (this.player.onIce) tags.push('ICE (2×受力/打滑)');
      if (this.player.inQuicksand) tags.push('QUICKSAND (-35%速/抗退)');
      if (this.player.inBlackHole) {
        tags.push(`GRAVITY (-${Math.round(this.player.blackHoleSlow * 100)}%速)`);
      }
      if (this.player.inBlizzard) {
        tags.push(`BLIZZARD (-${Math.round(this.player.blizzardSlow * 100)}%速)`);
      }
      if (this.player.chillStacks > 0 && this.player.chillTimer > 0) {
        tags.push(`CHILL×${this.player.chillStacks} (-${this.player.chillStacks * 10}%)`);
      }
      if (this.player.shieldHp > 0 && this.player.shieldTimer > 0) {
        tags.push(`SHIELD (${Math.ceil(this.player.shieldHp)})`);
      }
      if (this.player.iceArmorTimer > 0) {
        tags.push(`ICE ARMOR (${this.player.iceArmorTimer.toFixed(1)}s)`);
      }
      this.hudSurface.textContent = tags.length > 0 ? tags.join(' · ') : 'NORMAL';
      this.hudSurface.classList.toggle(
        'ice-active',
        this.player.onIce ||
          this.player.inQuicksand ||
          this.player.inBlackHole ||
          this.player.inBlizzard ||
          this.player.iceArmorTimer > 0,
      );
    }

    if (this.hudInputVel) {
      const curCells = inputSpeed / PHYSICS.GRID_CELL_SIZE;
      const capCells = speedCap / PHYSICS.GRID_CELL_SIZE;
      this.hudInputVel.textContent = `${curCells.toFixed(2)} / ${capCells.toFixed(2)} 格/s`;
    }
    if (this.hudSlow) {
      if (!this.player.alive) {
        this.hudSlow.textContent = 'DEAD';
        this.hudSlow.classList.remove('slow-active');
      } else if (this.player.isKnockedBack) {
        this.hudSlow.textContent = 'KNOCKBACK';
        this.hudSlow.classList.remove('slow-active');
      } else if (this.player.slowTimer > 0) {
        this.hudSlow.textContent = `-${slowPct}% (${this.player.slowTimer.toFixed(2)}s)`;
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
      this.hudHits.textContent = `${this.hitsDealt} / ${this.hitsTaken} | ${this.clashCount}`;
    }

    const hpPct = (this.player.hp / this.player.maxHp) * 100;
    if (this.hpFill) {
      this.hpFill.style.width = `${hpPct.toFixed(1)}%`;
      this.hpFill.classList.toggle('mid', hpPct <= 50 && hpPct > 25);
      this.hpFill.classList.toggle('low', hpPct <= 25);
    }
    if (this.hpText) {
      this.hpText.textContent = `${Math.ceil(this.player.hp)} / ${this.player.maxHp}`;
    }
    this.hpPanel?.classList.toggle('in-danger', this.player.inDangerZone && this.player.alive);

    if (this.matchMode === 'economy') {
      const aliveCount = this.wizards.filter((w) => w.alive).length;
      if (this.hudRoundText) {
        this.hudRoundText.textContent = `第 ${this.currentRound} / ${ECONOMY.TOTAL_ROUNDS} 回合`;
      }
      if (this.hudScoreText) {
        this.hudScoreText.textContent = `存活 ${aliveCount}/4 · ${this.getPlayerStandingText()}`;
      }
      if (this.hudGoldText) {
        this.hudGoldText.textContent = `💰 ${this.playerEcon.gold}G`;
      }
      if (this.hudGearText) {
        const gearTokens = this.playerEcon.items.map((id) => PASSIVE_ITEM_CATALOG[id].icon);
        if (this.player.volatileOilCharges > 0) gearTokens.push(`🔥×${this.player.volatileOilCharges}`);
        if (this.player.emergencyPotionReady) gearTokens.push('❤️‍🩹待命');
        if (this.player.lavaWalkerReady) gearTokens.push('🧪待命');
        if (this.player.lavaImmunityTimer > 0) {
          gearTokens.push(`🧪免疫${this.player.lavaImmunityTimer.toFixed(1)}s`);
        }
        this.hudGearText.textContent = gearTokens.join(' ');
      }
    }

    for (let i = 0; i < this.skillSlotUis.length; i++) {
      const ui = this.skillSlotUis[i];
      if (!ui.skillId) continue;
      const rem = this.slotCooldowns[i];
      const onCd = rem > 0;
      ui.slot.classList.toggle('on-cd', onCd);
      ui.slot.classList.toggle('ready', !onCd && this.player.alive);
      ui.slot.classList.toggle(
        'shield-active',
        ui.skillId === 'reflect' && this.player.reflectShieldTimer > 0,
      );
      ui.slot.classList.toggle(
        'ice-armor-active',
        ui.skillId === 'ice_armor' && this.player.iceArmorTimer > 0,
      );
      ui.mask.style.height = onCd ? `${Math.min(100, (rem / ui.maxCd) * 100)}%` : '0%';
      ui.text.textContent = onCd ? `${rem.toFixed(1)}` : '';
    }
  }

  private readonly loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const frameDt = Math.min((now - this.lastTimestamp) / 1000, PHYSICS.MAX_FRAME_DT);
    this.lastTimestamp = now;

    if (this.screenState === 'playing') {
      // Crisp 40~60ms Hitstop freeze on lethal kills & spell reflect moments!
      if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - frameDt);
        this.renderer.info.reset();
        this.composer.render();
        return;
      }

      this.accumulator += frameDt;
      while (this.accumulator >= PHYSICS.FIXED_DT) {
        this.fixedUpdate(PHYSICS.FIXED_DT);
        this.accumulator -= PHYSICS.FIXED_DT;
      }
      const alpha = this.accumulator / PHYSICS.FIXED_DT;
      this.updateVisuals(alpha, frameDt);
    } else {
      this.updateVisuals(1, frameDt);
    }

    this.renderer.info.reset();
    this.composer.render();

    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
    this.perfFrames += 1;
    this.perfElapsed += frameDt;
    if (this.perfElapsed >= 0.4) {
      this.currentFps = Math.round(this.perfFrames / this.perfElapsed);
      if (this.hudPerf) {
        this.hudPerf.textContent = `${this.currentFps} FPS | ${this.lastDrawCalls} calls | ${(this.lastTriangles / 1000).toFixed(0)}k tris`;
      }
      this.perfFrames = 0;
      this.perfElapsed = 0;
    }
  };

  private syncGraphicsButtons(): void {
    if (this.settingsBloomToggle) {
      this.settingsBloomToggle.textContent = this.settings.bloomEnabled ? '✨ 泛光：开' : '✨ 泛光：关';
      this.settingsBloomToggle.classList.toggle('active', this.settings.bloomEnabled);
    }
    if (this.settingsShadowToggle) {
      this.settingsShadowToggle.textContent = this.settings.shadowsEnabled ? '🌓 阴影：开' : '🌓 阴影：关';
      this.settingsShadowToggle.classList.toggle('active', this.settings.shadowsEnabled);
    }
    if (this.settingsModelToggle) {
      const isVoxel = this.settings.characterStyle === 'voxel';
      this.settingsModelToggle.textContent = isVoxel ? '🧱 体素 Q 版' : '🎀 GLB 高精模';
      this.settingsModelToggle.classList.toggle('active', isVoxel);
    }
  }

  private readonly onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onRebindKeyDown, true);
    window.removeEventListener('mousedown', this.onRebindMouseDown, true);
    window.removeEventListener('keydown', this.onGlobalKeyDown);
    this.input.dispose();
    this.particles.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.container.removeChild(this.renderer.domElement);
  }
}

const appRoot = document.getElementById('app');
if (appRoot) {
  if (new URLSearchParams(window.location.search).get('preview') === 'turnaround') {
    void import('./preview/TurnaroundPreview.ts').then(({ mountTurnaroundPreview }) => {
      mountTurnaroundPreview(appRoot);
    });
  } else {
    new WarlockBrawlGame(appRoot);
  }
}
