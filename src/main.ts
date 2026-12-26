import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BOT_DIFFICULTY_LABELS, type BotDifficulty } from './ai/BotController.ts';
import { computeShrinkBgmRate, getSharedBgmManager } from './audio/BgmManager.ts';
import { SoundManager } from './audio/SoundManager.ts';
import {
  MAP4_DESERT,
  MAP5_ARCANE,
  HERO_CATALOG,
  PHYSICS,
  SPAWNS,
  VISUALS,
  getMatchHeroRoster,
  type HeroId,
  type MapId,
  type SkillId,
} from './config/constants.ts';
import {
  ECONOMY,
  FFA_RANK_POINTS,
  compareTiedPlayers,
  cloneEconomyState,
  createInitialEconomyState,
  getOwnedSkills,
  runBotShopAI,
  settleRoundEconomy,
  type ParticipantEconomyState,
} from './config/economy.ts';
import {
  loadPersistedSettings,
  savePersistedSettings,
  type PersistedSettings,
} from './config/settings.ts';
import { InputManager } from './core/InputManager.ts';
import {
  MatchSimulation,
  type CombatEvent,
  type SimEnvironment,
  type SimObstacle,
  type SimPillarImpact,
  type SimWizardParticipantConfig,
  type WizardFrameInput,
} from './core/MatchSimulation.ts';
import { createRng } from './core/GameRandom.ts';
import { clampPointToCircle } from './core/Physics.ts';
import { ParticleSystem } from './effects/ParticleSystem.ts';
import type { BiomeMonolith } from './entities/BiomeMonolith.ts';
import type { TreeObstacle } from './entities/TreeObstacle.ts';
import { Wizard } from './entities/Wizard.ts';
import { MapManager } from './maps/MapManager.ts';
import { disposeObject } from './render/disposeObject.ts';
import { CombatView } from './render/CombatView.ts';
import { HudController } from './ui/HudController.ts';
import {
  ShopUIController,
  type ScoreboardParticipantView,
} from './ui/ShopUIController.ts';

type ScreenState = 'title' | 'shop' | 'playing';
type MatchMode = 'economy' | 'quick';
type FinishPhase = 'none' | 'ko_slowmo' | 'victory_pose' | 'scoreboard';

const FINISH_KO_SLOWMO_DURATION = 1.55;
const FINISH_KO_TIME_SCALE = 0.22;
const FINISH_VICTORY_POSE_DURATION = 1.65;

const MAP_CYCLE: MapId[] = ['map0', 'map1', 'map2', 'map3', 'map4', 'map5'];
const MAP_DISPLAY_NAMES: Record<MapId, string> = {
  map0: 'Map 0（圆形平原）',
  map1: 'Map 1（圆形草地）',
  map2: 'Map 2（圆形石林）',
  map3: 'Map 3（圆形雪地）',
  map4: 'Map 4（沙海流沙）',
  map5: 'Map 5（秘境传送）',
};
const HERO_VICTORY_POSE_NAMES: Record<HeroId, string> = {
  neon_cat: '星海元气雀跃',
  deepseek_chan: '深海提灯领航致意',
  claude_chan: '秘典轻展圣阳礼赞',
  gpt_chan: '白银圣殿龙裔腾空',
};

class WarlockBrawlGame {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;

  private readonly input: InputManager;
  private readonly gameRng = createRng(Math.floor(Math.random() * 0x100000000));
  private readonly sound = new SoundManager();
  private readonly bgm = getSharedBgmManager();
  private readonly particles: ParticleSystem;
  private readonly mapManager: MapManager;
  private readonly simEnv: SimEnvironment;
  private readonly combatView: CombatView;
  private readonly hud: HudController;
  private readonly shopUI: ShopUIController;

  private playerVisual!: Wizard;
  private botVisuals: Wizard[] = [];
  private wizardVisuals: Wizard[] = [];
  private readonly wizardPortraitById = new Map<string, string>();
  private readonly resolvedGltfUrl: string;
  private overrideModelStyle: 'voxel' | 'glb' | null;
  private sim!: MatchSimulation;

  // Ground aiming reticle & sightline
  private readonly reticleGroup = new THREE.Group();
  private readonly aimLine: THREE.Line;
  private readonly aimLinePositions = new Float32Array(6);

  // Camera follow, title orbit, victory close-up & screen shake
  private readonly cameraTarget = new THREE.Vector3(0, 0, 2);
  private readonly victoryCamPos = new THREE.Vector3();
  private readonly victoryLookAt = new THREE.Vector3();
  private readonly victoryDesiredCamPos = new THREE.Vector3();
  private readonly victoryDesiredLookAt = new THREE.Vector3();
  private cameraShakeIntensity = 0;
  private finishPhase: FinishPhase = 'none';
  private finishPhaseElapsed = 0;
  private finishVictimWizard: Wizard | null = null;
  private victoryFocusWizard: Wizard | null = null;
  private pendingResultBanner: 'victory' | 'death' | null = null;
  private pendingResultToast = '';
  private victoryCamElapsed = 0;
  private victorySparkleTimer = 0;

  // Fixed timestep accumulator (60Hz) + Hitstop freeze timer
  private accumulator = 0;
  private lastTimestamp = 0;
  private rafId = 0;
  private hitstopTimer = 0;

  // Performance HUD counters
  private perfFrames = 0;
  private perfElapsed = 0;
  private currentFps = 0;
  private lastDrawCalls = 0;
  private lastTriangles = 0;

  // Persistent settings & top-level game state machine
  private settings: PersistedSettings;
  private screenState: ScreenState = 'title';
  private matchMode: MatchMode = 'economy';
  private matchPaused = false;
  private activeSkills: (SkillId | null)[];
  private roundEndedHandled = false;
  private victoryApplausePlayed = false;
  private playerKillerLabel = '岩浆/环境';

  // 6-Round Economy Tournament state
  private currentRound = 1;
  private economyHeroLocked = false;
  private economyRoundMaps: MapId[] = [...MAP_CYCLE];
  private playerEcon: ParticipantEconomyState = createInitialEconomyState();
  private botEcons: ParticipantEconomyState[] = [];
  private readonly tournamentPoints = new Map<string, number>();

  private hudDelay = 0;
  private roundStanding = '';
  private readonly frameInput: WizardFrameInput = { moveX: 0, moveZ: 0, casts: [] };
  private readonly slotRequests = Array.from({ length: 5 }, (_, slotIndex) => ({ slotIndex, targetX: 0, targetZ: 0 }));
  private readonly humanInputMap = new Map<string, WizardFrameInput>();

  constructor(container: HTMLElement) {
    this.container = container;
    this.settings = loadPersistedSettings();
    if (this.settings.muted) {
      this.sound.toggleMute();
    }
    this.bgm.setVolume(this.settings.bgmVolume);
    this.bgm.setMuted(this.settings.muted);
    this.bgm.setPlayInBackground(this.settings.bgmPlayInBackground);
    this.activeSkills = ['fireball', ...this.settings.loadout];

    // 1. Renderer (capped DPR <= 1.5, autoReset = false for accurate Perf HUD)
    const dpr = Math.min(window.devicePixelRatio, 1.5);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = this.settings.shadowsEnabled;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.info.autoReset = false;
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Camera & Lighting
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 150);
    this.camera.position.set(0, VISUALS.CAMERA_OFFSET_Y, VISUALS.CAMERA_OFFSET_Z + 4);
    this.camera.lookAt(this.cameraTarget);

    const { hemi, sun, rim } = this.setupLighting();
    this.sunLight = sun;
    this.sunLight.castShadow = this.settings.shadowsEnabled;

    // 2b. HDR Selective Bloom post-processing (2x MSAA + half-res bloom)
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
    this.bloomPass.setSize(Math.max(1, Math.floor(initW * 0.5)), Math.max(1, Math.floor(initH * 0.5)));
    this.composer.addPass(new OutputPass());

    // 3. Map Manager + SimEnvironment Adapter
    this.mapManager = new MapManager(this.scene, hemi, sun, rim, this.gameRng);
    const queryMap = new URLSearchParams(window.location.search).get('map');
    const initialMap: MapId = MAP_CYCLE.includes(queryMap as MapId)
      ? (queryMap as MapId)
      : this.settings.selectedMap;
    this.settings.selectedMap = initialMap;

    this.particles = new ParticleSystem(this.scene);
    this.simEnv = this.createMapEnvironmentAdapter();

    // 4. Input & Audio Unlock
    this.input = new InputManager(this.renderer.domElement, this.settings.keybinds);
    this.input.setGameActive(false);

    const unlockAudio = () => {
      this.sound.unlock();
      this.bgm.resumePendingScene();
    };
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });

    // 5. Aiming Reticle & Sightline
    this.aimLine = this.buildAimIndicators();

    // 6. Visual Wizard Roster (4-Player AI-Girls FFA)
    const customModelUrl = new URLSearchParams(window.location.search).get('model');
    this.overrideModelStyle =
      customModelUrl === 'voxel' ? 'voxel' : customModelUrl ? 'glb' : null;
    this.resolvedGltfUrl =
      customModelUrl && customModelUrl !== 'glb' && customModelUrl !== 'voxel'
        ? customModelUrl
        : VISUALS.DEFAULT_WIZARD_GLTF_URL;

    this.buildHeroRosterVisuals(this.settings.selectedHero, false);
    this.botEcons = this.botVisuals.map(() => createInitialEconomyState());

    // 7. CombatView + UI Controllers
    this.combatView = new CombatView(
      this.scene,
      this.particles,
      this.sound,
      this.wizardVisuals,
      this.playerVisual.id,
    );

    this.shopUI = new ShopUIController({
      onReturnToTitle: () => this.returnToTitle(),
      onLaunchRound: () => this.launchEconomyRound(),
      onTransaction: action => this.sound.playUi(action),
      getRenderContext: () => {
        const activeHero = HERO_CATALOG[this.settings.selectedHero];
        return {
          currentRound: this.currentRound,
          standingText: this.getPlayerStandingText(),
          playerHeroName: activeHero.name,
          playerHeroPortraitUrl: activeHero.portraitUrl,
          playerHeroAccent: activeHero.tagColor,
          playerEcon: this.playerEcon,
          botDifficulty: this.settings.botDifficulty,
          opponents: this.botVisuals.map((bot, idx) => ({
            id: bot.id,
            displayLabel: bot.displayLabel,
            portraitUrl: this.wizardPortraitById.get(bot.id),
            points: this.tournamentPoints.get(bot.id) ?? 0,
            econ: this.botEcons[idx],
          })),
        };
      },
      onPlayerEconReplaced: (nextState) => {
        this.playerEcon = nextState;
      },
      isShopActive: () => this.screenState === 'shop',
    });

    this.hud = new HudController({
      getSettings: () => this.settings,
      getCharacterStyle: () => this.overrideModelStyle ?? this.settings.characterStyle,
      isMatchPaused: () => this.matchPaused,
      getMatchMode: () => this.matchMode,
      getScreenState: () => this.screenState,
      isAudioMuted: () => this.sound.isMuted(),
      onSelection: () => this.sound.playUi('select'),
      onSelectHero: (heroId: HeroId) => this.selectHero(heroId),
      onSelectQuickMap: (mapId) => {
        this.settings.selectedMap = mapId;
        savePersistedSettings(this.settings);
        this.hud.renderTitleScreenState();
        this.hud.syncMapButtons(mapId);
      },
      onConfirmEconomyHero: (heroId: HeroId) => {
        this.selectHero(heroId, true);
        this.startEconomyTournament();
      },
      onResumeGame: () => this.resumeGame(),
      onReturnToTitle: () => this.returnToTitle(),
      onStartPrimary: () => {
        if (this.matchPaused && this.matchMode === 'quick') {
          this.startQuickGame();
        } else {
          this.hud.openEconomyHeroModal();
        }
      },
      onLaunchQuickGame: () => this.startQuickGame(),
      onToggleAudioMute: () => {
        this.settings.muted = this.sound.toggleMute();
        this.bgm.setMuted(this.settings.muted);
        savePersistedSettings(this.settings);
        this.hud.syncAudioButtons();
      },
      onChangeBgmVolume: (volume: number) => {
        this.settings.bgmVolume = Math.max(0, Math.min(1, volume));
        this.bgm.setVolume(this.settings.bgmVolume);
        savePersistedSettings(this.settings);
        this.hud.syncAudioButtons();
      },
      onToggleBgmBackground: () => {
        this.settings.bgmPlayInBackground = !this.settings.bgmPlayInBackground;
        this.bgm.setPlayInBackground(this.settings.bgmPlayInBackground);
        savePersistedSettings(this.settings);
        this.hud.syncAudioButtons();
      },
      onToggleBloom: () => {
        this.settings.bloomEnabled = !this.settings.bloomEnabled;
        this.bloomPass.enabled = this.settings.bloomEnabled;
        savePersistedSettings(this.settings);
        this.hud.syncGraphicsButtons();
      },
      onToggleShadows: () => {
        this.settings.shadowsEnabled = !this.settings.shadowsEnabled;
        this.renderer.shadowMap.enabled = this.settings.shadowsEnabled;
        this.sunLight.castShadow = this.settings.shadowsEnabled;
        this.renderer.shadowMap.needsUpdate = true;
        savePersistedSettings(this.settings);
        this.hud.syncGraphicsButtons();
      },
      onToggleCharacterStyle: () => {
        const current = this.overrideModelStyle ?? this.settings.characterStyle;
        this.overrideModelStyle = null;
        this.settings.characterStyle = current === 'voxel' ? 'glb' : 'voxel';
        this.combatView.setCharacterStyle(this.settings.characterStyle, this.resolvedGltfUrl);
        savePersistedSettings(this.settings);
        this.hud.syncGraphicsButtons();
      },
      onChangeBotDifficulty: (diff: BotDifficulty) => {
        this.settings.botDifficulty = diff;
        this.sim?.setBotDifficulty(diff);
        savePersistedSettings(this.settings);
        this.hud.syncBotDifficultyButtons();
      },
      onKeybindsUpdated: () => {
        this.input.setKeybinds(this.settings.keybinds);
      },
      onSwitchInGameMap: (mapId) => this.switchMap(mapId),
      onManualShrink: () => this.triggerManualShrink(),
      onPostRoundAction: () => this.handlePostRoundAction(),
      onPauseToTitle: () => this.pauseToTitle(),
    });

    // Initialize title-screen simulation state
    this.rebuildSimulation();
    this.hud.renderTitleScreenState();
    this.hud.syncAudioButtons();
    this.hud.syncGraphicsButtons();
    this.hud.syncBotDifficultyButtons();
    this.hud.syncMapButtons(initialMap);
    this.sound.unlock();

    // Lightweight live performance & scene debug handle
    (window as unknown as Record<string, unknown>).__warlockDebug = () => ({
      fps: this.currentFps,
      drawCalls: this.lastDrawCalls,
      triangles: this.lastTriangles,
      bloomEnabled: this.settings.bloomEnabled,
      shadowsEnabled: this.settings.shadowsEnabled,
      screenState: this.screenState,
      map: this.mapManager.getCurrentMapId(),
      activeFireballs: this.sim.projectiles.length,
      activeBlizzards: this.sim.blizzards.length,
      activeCollapses: this.sim.collapses.length,
      activeMeteors: this.sim.meteors.length,
      activeSkeletons: this.sim.skeletons.length,
      bgmTrack: this.bgm.getActiveTrackId(),
      bgmRate: Number(this.bgm.getCurrentRate().toFixed(3)),
      bgmPlayInBackground: this.settings.bgmPlayInBackground,
    });

    if (new URLSearchParams(window.location.search).get('autostart') === '1') {
      this.startQuickGame();
    }

    window.addEventListener('resize', this.onResize);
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

  private createMapEnvironmentAdapter(): SimEnvironment {
    const impacts: SimPillarImpact[] = [];
    return {
      getObstacles: () => this.mapManager.getObstacles(),
      isPointOnIce: (x, z) => this.mapManager.isPointOnIce(x, z),
      getQuicksandAt: (x, z) => this.mapManager.getQuicksandAt(x, z),
      getPortalPairs: () => this.mapManager.getPortalPairs(),
      destroyTerrainOutsideZone: (safeRadius) => {
        this.mapManager.destroyTerrainOutsideZone(safeRadius, this.particles);
      },
      stepHazards: (dt): SimPillarImpact[] => {
        impacts.length = 0;
        for (const pillar of this.mapManager.getStonePillars()) {
          if (pillar.toppling) {
            const impact = pillar.stepTopple(dt);
            if (impact) impacts.push(impact);
          }
        }
        return impacts;
      },
      onObstacleDestroyed: (obs: SimObstacle) => {
        if (obs.kind === 'tree') {
          this.mapManager.removeTree(obs as TreeObstacle, true);
        } else if (obs.kind === 'sand_obelisk' || obs.kind === 'arcane_crystal') {
          this.mapManager.removeMonolith(obs as BiomeMonolith);
        }
      },
    };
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
    const aimLine = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ color: 0xffb703, transparent: true, opacity: 0.28 }),
    );
    this.scene.add(aimLine);
    return aimLine;
  }

  /* ============================================================================
   * Match / Tournament Lifecycle & Screen State Machine
   * ========================================================================== */

  private buildHeroRosterVisuals(heroId: HeroId, syncView = true): void {
    const { playerHero, botHeroes } = getMatchHeroRoster(heroId);
    const activeStyle = this.overrideModelStyle ?? this.settings.characterStyle;

    this.playerVisual = new Wizard({
      id: 'player',
      role: 'player',
      spawnX: SPAWNS.PLAYER.x,
      spawnZ: SPAWNS.PLAYER.z,
      palette: playerHero.palette,
      label: `${playerHero.name} (你)`,
      modelStyle: activeStyle,
      voxelArchetype: playerHero.id,
      gltfTintHex: playerHero.gltfTintHex,
      gltfUrl: this.resolvedGltfUrl,
    });

    this.botVisuals = botHeroes.map(
      (hero, idx) =>
        new Wizard({
          id: `bot-${hero.id}`,
          role: 'bot',
          spawnX: SPAWNS.BOTS[idx].x,
          spawnZ: SPAWNS.BOTS[idx].z,
          palette: hero.palette,
          label: hero.name,
          modelStyle: activeStyle,
          voxelArchetype: hero.id,
          gltfTintHex: hero.gltfTintHex,
          gltfUrl: this.resolvedGltfUrl,
        }),
    );

    this.wizardVisuals = [this.playerVisual, ...this.botVisuals];
    this.wizardPortraitById.clear();
    this.wizardPortraitById.set(this.playerVisual.id, playerHero.portraitUrl);
    this.botVisuals.forEach((bot, idx) => {
      this.wizardPortraitById.set(bot.id, botHeroes[idx].portraitUrl);
    });

    this.tournamentPoints.clear();
    for (const w of this.wizardVisuals) {
      this.tournamentPoints.set(w.id, 0);
    }

    if (syncView && this.combatView) {
      this.combatView.replaceWizards(this.wizardVisuals, this.playerVisual.id);
    }
  }

  private selectHero(heroId: HeroId, force = false): void {
    if (!force && (this.matchPaused || this.economyHeroLocked)) return;
    if (this.settings.selectedHero === heroId && !force) return;
    this.settings.selectedHero = heroId;
    savePersistedSettings(this.settings);
    this.hud.renderTitleScreenState();
  }

  private applySelectedRoster(): void {
    if (this.playerVisual.voxelArchetype !== this.settings.selectedHero) {
      this.buildHeroRosterVisuals(this.settings.selectedHero);
    }
  }

  private rebuildSimulation(): void {
    const isEcon = this.matchMode === 'economy';
    const participants: SimWizardParticipantConfig[] = [
      {
        id: this.playerVisual.id,
        displayLabel: this.playerVisual.displayLabel,
        isPlayer: true,
        isEnemy: false,
        spawnX: SPAWNS.PLAYER.x,
        spawnZ: SPAWNS.PLAYER.z,
        slots: [...this.activeSkills],
        economy: isEcon ? this.playerEcon : null,
      },
      ...this.botVisuals.map((bot, idx) => ({
        id: bot.id,
        displayLabel: bot.displayLabel,
        isPlayer: false,
        isEnemy: true,
        spawnX: SPAWNS.BOTS[idx].x,
        spawnZ: SPAWNS.BOTS[idx].z,
        slots: isEcon ? [...this.botEcons[idx].slots] : ['fireball' as SkillId],
        economy: isEcon ? this.botEcons[idx] : null,
        botDifficulty: this.settings.botDifficulty,
        randomBotLoadout: !isEcon,
      })),
    ];

    this.combatView.clearDynamicEntities();
    this.particles.reset();
    for (const w of this.wizardVisuals) {
      w.resetToSpawn();
    }

    this.sim = new MatchSimulation({
      participants,
      environment: this.simEnv,
      rng: this.gameRng,
      emitEvents: true,
      stopWhenPlayerDies: false,
    });

    // Initial visual sync from fresh simulation state
    for (const simW of this.sim.wizards) {
      const visW = this.wizardVisuals.find((w) => w.id === simW.id);
      visW?.syncFromSimState(simW);
    }
    this.combatView.resetShrinkView(this.sim.shrinkSim.currentRadius);

    this.hitstopTimer = 0;
    this.accumulator = 0;
    this.input.clearState();
    this.cameraShakeIntensity = 0;
    this.cameraTarget.set(0, 0, 2);
    this.roundEndedHandled = false;
    this.victoryApplausePlayed = false;
    this.playerKillerLabel = '岩浆/环境';
    this.finishPhase = 'none';
    this.finishPhaseElapsed = 0;
    this.finishVictimWizard = null;
    this.victoryFocusWizard = null;
    this.pendingResultBanner = null;
    this.pendingResultToast = '';
    this.victoryCamElapsed = 0;
    this.victorySparkleTimer = 0;
    this.hud.hideResultBanners();
    this.humanInputMap.set(this.playerVisual.id, this.frameInput);
    this.hudDelay = 0;
    this.hud.setBotLobbyLabel(this.settings.botDifficulty);
  }

  private getEconomyForId(id: string): ParticipantEconomyState | null {
    if (this.matchMode !== 'economy') return null;
    if (id === this.playerVisual.id) return this.playerEcon;
    const idx = this.botVisuals.findIndex((b) => b.id === id);
    return idx >= 0 ? this.botEcons[idx] : null;
  }

  private getTournamentStandingOrder(): Wizard[] {
    return [...this.wizardVisuals].sort((a, b) => {
      const pa = this.tournamentPoints.get(a.id) ?? 0;
      const pb = this.tournamentPoints.get(b.id) ?? 0;
      if (pb !== pa) return pb - pa;
      return compareTiedPlayers(this.getEconomyForId(a.id)!, this.getEconomyForId(b.id)!);
    });
  }

  private getPlayerStandingText(): string {
    if (this.currentRound === 1 && !this.playerEcon.lastBreakdown) return '4 人混战 · 尚未计分';
    const order = this.getTournamentStandingOrder();
    const rank = order.findIndex((w) => w.id === this.playerVisual.id) + 1;
    const pts = this.tournamentPoints.get(this.playerVisual.id) ?? 0;
    return `4人混战 · 你 #${rank} (${pts}分)`;
  }

  private pauseToTitle(): void {
    this.screenState = 'title';
    this.matchPaused = true;
    this.input.setGameActive(false);
    this.bgm.setKoDucking(false);
    this.bgm.setTargetRate(1.0);
    void this.bgm.playScene('title', 0.7);
    this.hud.setScreenVisibility('title', this.matchMode);
    this.hud.renderTitleScreenState();
  }

  private startRendering(): void {
    this.input.setGameActive(true);
    this.hudDelay = 0;
    this.lastTimestamp = performance.now();
    this.perfFrames = this.perfElapsed = 0;
    this.currentFps = 0;
    if (!this.rafId) this.rafId = requestAnimationFrame(this.loop);
  }

  private resumeGame(): void {
    if (!this.matchPaused) return;
    this.screenState = 'playing';
    this.matchPaused = false;
    this.input.setKeybinds(this.settings.keybinds);
    this.rebuildSkillBar();
    this.hud.setScreenVisibility('playing', this.matchMode);
    this.bgm.setKoDucking(false);
    this.bgm.setTargetRate(computeShrinkBgmRate(this.sim.shrinkSim.currentRadius));
    void this.bgm.playScene(this.mapManager.getCurrentMapId(), 0.65);
    this.startRendering();
  }

  private returnToTitle(): void {
    this.screenState = 'title';
    this.matchPaused = false;
    this.economyHeroLocked = false;
    this.input.setGameActive(false);
    this.shopUI.hide();
    this.combatView.clearDynamicEntities();
    this.hud.hideResultBanners();
    this.bgm.setKoDucking(false);
    this.bgm.setTargetRate(1.0);
    void this.bgm.playScene('title', 0.8, true);
    this.hud.setScreenVisibility('title', this.matchMode);
    this.hud.renderTitleScreenState();
  }

  private startQuickGame(): void {
    this.sound.unlock();
    this.hud.clearListeningRebind();
    this.matchMode = 'quick';
    this.applySelectedRoster();
    this.screenState = 'playing';
    this.matchPaused = false;
    this.economyHeroLocked = false;
    this.activeSkills = ['fireball', ...this.settings.loadout];
    this.input.setKeybinds(this.settings.keybinds);

    this.shopUI.hide();
    this.hud.renderTitleScreenState();
    this.hud.setScreenVisibility('playing', 'quick');
    this.mapManager.loadMap(this.settings.selectedMap);
    this.rebuildSimulation();
    this.rebuildSkillBar();
    const activeMap = this.mapManager.getCurrentMapId();
    this.hud.syncMapButtons(activeMap);
    this.sound.playUi('start');
    this.bgm.setKoDucking(false);
    this.bgm.setTargetRate(1.0, true);
    void this.bgm.playScene(activeMap, 0.65);
    this.startRendering();
    this.hud.showToast(
      `4 人混战自由对局开始！3 名 [${BOT_DIFFICULTY_LABELS[this.settings.botDifficulty]} AI] 已随机配装就位`,
    );
  }

  private rollEconomyTournamentMaps(): MapId[] {
    const deck = [...MAP_CYCLE];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(this.gameRng() * (i + 1));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    return deck;
  }

  private startEconomyTournament(): void {
    this.sound.unlock();
    this.hud.clearListeningRebind();
    this.matchMode = 'economy';
    this.applySelectedRoster();
    this.matchPaused = false;
    this.economyHeroLocked = true;
    this.currentRound = 1;
    this.economyRoundMaps = this.rollEconomyTournamentMaps();
    this.playerEcon = createInitialEconomyState();
    this.botEcons = this.botVisuals.map(() => createInitialEconomyState());
    for (const w of this.wizardVisuals) {
      this.tournamentPoints.set(w.id, 0);
    }
    for (let i = 0; i < this.botEcons.length; i++) {
      runBotShopAI(this.botEcons[i], this.settings.botDifficulty, 1, this.gameRng);
    }
    this.hud.renderTitleScreenState();
    this.openShopModal(true);
  }

  private openShopModal(resetTab = false): void {
    this.screenState = 'shop';
    this.matchPaused = false;
    this.input.setGameActive(false);
    this.combatView.clearDynamicEntities();
    this.hud.hideResultBanners();
    this.bgm.setKoDucking(false);
    this.bgm.setTargetRate(1.0);
    void this.bgm.playScene('shop', 0.75);
    this.hud.setScreenVisibility('shop', 'economy');
    this.shopUI.open(this.playerEcon, resetTab);
  }

  private launchEconomyRound(): void {
    this.sound.unlock();
    this.screenState = 'playing';
    this.matchPaused = false;
    this.roundStanding = this.getPlayerStandingText();
    this.activeSkills = [...this.playerEcon.slots];
    this.input.setKeybinds(this.settings.keybinds);

    const roundMap = this.economyRoundMaps[(this.currentRound - 1) % this.economyRoundMaps.length];

    this.shopUI.hide();
    this.hud.setScreenVisibility('playing', 'economy');
    this.mapManager.loadMap(roundMap);
    this.rebuildSimulation();
    this.rebuildSkillBar();
    this.hud.syncMapButtons(roundMap);
    this.sound.playUi('start');
    this.bgm.setKoDucking(false);
    this.bgm.setTargetRate(1.0, true);
    void this.bgm.playScene(roundMap, 0.65);
    this.startRendering();
    this.hud.showToast(
      `第 ${this.currentRound} / ${ECONOMY.TOTAL_ROUNDS} 回合 · 随机地图：${MAP_DISPLAY_NAMES[roundMap]} 开战！`,
    );
  }

  private rebuildSkillBar(): void {
    const simPlayer = this.sim.wizardById.get(this.playerVisual.id)!;
    this.hud.buildInGameSkillBar(this.activeSkills, this.matchMode, this.playerEcon, (skillId) =>
      this.sim.getSkillCooldownFor(simPlayer, skillId),
    );
  }

  private handlePostRoundAction(): void {
    if (this.matchMode !== 'economy') {
      this.resetRound();
      return;
    }
    if (
      this.currentRound <= ECONOMY.TOTAL_ROUNDS &&
      this.sim.roundSettled &&
      this.playerEcon.lastBreakdown
    ) {
      if (this.playerEcon.lastBreakdown.roundNumber >= ECONOMY.TOTAL_ROUNDS) {
        this.economyHeroLocked = false;
        this.screenState = 'title';
        this.matchPaused = false;
        this.input.setGameActive(false);
        this.hud.hideResultBanners();
        this.bgm.setKoDucking(false);
        this.bgm.setTargetRate(1.0);
        void this.bgm.playScene('title', 0.8, true);
        this.hud.setScreenVisibility('title', 'economy');
        this.hud.renderTitleScreenState();
        this.hud.openEconomyHeroModal();
      } else {
        this.openShopModal(false);
      }
      return;
    }
    this.resetRound();
  }

  private switchMap(targetMap: MapId): void {
    if (this.matchMode === 'economy') return;
    this.settings.selectedMap = targetMap;
    savePersistedSettings(this.settings);
    this.mapManager.loadMap(targetMap);
    this.rebuildSimulation();
    this.hud.syncMapButtons(targetMap);
    this.bgm.setKoDucking(false);
    this.bgm.setTargetRate(1.0, true);
    void this.bgm.playScene(targetMap, 0.65);

    if (targetMap === 'map1') {
      this.hud.showToast(
        `Map 1（圆形草地）：随机生成 ${this.mapManager.getInitialTreeCount()} 棵树（占地 ${this.mapManager.getInitialAreaPercent().toFixed(1)}% ≤ 30%）`,
      );
    } else if (targetMap === 'map2') {
      this.hud.showToast(
        `Map 2（圆形石林）：随机生成 ${this.mapManager.getInitialPillarCount()} 根 10 HP 石柱，击毁后沿最后伤害方向倾倒造成 20 伤害！`,
      );
    } else if (targetMap === 'map3') {
      this.hud.showToast(
        `Map 3（圆形雪地）：随机生成 ${this.mapManager.getInitialTreeCount()} 棵雪松 + ${this.mapManager.getInitialIceCount()} 处柔边冰面（2×受力 / 0.25s转向 / 打滑）`,
      );
    } else if (targetMap === 'map4') {
      this.hud.showToast(
        `Map 4（沙海流沙）：${MAP4_DESERT.QUICKSAND_COUNT} 处流沙旋涡（-35%移速·轻度中心牵引·抗击退35%）+ ${MAP4_DESERT.OBELISK_COUNT} 座沙岩方尖碑`,
      );
    } else if (targetMap === 'map5') {
      this.hud.showToast(
        `Map 5（秘境传送）：${MAP5_ARCANE.PORTAL_PAIR_COUNT} 对双向传送阵（角色与法术弹道均可穿越）+ ${MAP5_ARCANE.CRYSTAL_COUNT} 座爆裂奥术水晶柱！`,
      );
    } else {
      this.hud.showToast('已切换至 Map 0（圆形平原竞技场）');
    }
  }

  private resetRound(): void {
    const cur = this.mapManager.getCurrentMapId();
    if (cur !== 'map0') {
      this.mapManager.loadMap(cur);
    }
    this.rebuildSimulation();
    this.hud.syncMapButtons(cur);
    this.bgm.setKoDucking(false);
    this.bgm.setTargetRate(1.0, true);
    void this.bgm.playScene(cur, 0.55);
    this.hud.showToast(`新一局 4 人混战开始（${cur}）！`);
  }

  private triggerManualShrink(): void {
    if (this.sim.roundSettled) return;
    const ev = this.sim.triggerManualShrink();
    const fb = this.combatView.syncFromSimulation(this.sim, [ev], 0);
    for (const msg of fb.toasts) this.hud.showToast(msg);
  }

  private renderWinnerHeroBadge(el: HTMLElement | null, winner: Wizard, isPlayerWinner: boolean): void {
    if (!el) return;
    const hero = HERO_CATALOG[winner.voxelArchetype as HeroId] ?? HERO_CATALOG.neon_cat;
    const poseName = HERO_VICTORY_POSE_NAMES[hero.id] ?? '胜利致意';
    el.classList.remove('hidden');
    el.style.borderColor = hero.tagColor;
    el.innerHTML = `
      <img class="victory-hero-avatar" src="${hero.portraitUrl}" alt="${hero.name}" style="border-color: ${hero.tagColor};" />
      <div class="victory-hero-meta">
        <div class="victory-hero-name">${isPlayerWinner ? '🏆 胜者特写' : '🏆 本局胜者'} · ${hero.name}</div>
        <div class="victory-hero-pose">${hero.title} · 「${poseName}」</div>
      </div>
    `;
  }

  private enterVictoryPosePhase(): void {
    this.combatView.clearDynamicEntities();
    this.finishPhase = 'victory_pose';
    this.finishPhaseElapsed = 0;
    this.victoryCamElapsed = 0;
    this.victorySparkleTimer = 0;
    this.bgm.setTargetRate(1.0);

    if (!this.victoryApplausePlayed && this.pendingResultBanner === 'victory') {
      this.victoryApplausePlayed = true;
      this.sound.playVictory();
    }

    const winner = this.victoryFocusWizard;
    for (const w of this.wizardVisuals) {
      w.setVictoryPose(winner !== null && w === winner && w.alive);
    }

    if (winner && winner.alive) {
      const hero = HERO_CATALOG[winner.voxelArchetype as HeroId] ?? HERO_CATALOG.neon_cat;
      const poseName = HERO_VICTORY_POSE_NAMES[hero.id] ?? '胜利致意';
      this.hud.setWinnerPill(
        true,
        'winner',
        `<img class="winner-pill-avatar" src="${hero.portraitUrl}" alt="${hero.name}" />
         <div class="winner-pill-text">
           <div class="winner-pill-main">${hero.name} 获胜</div>
           <div class="winner-pill-sub">${hero.title} · 「${poseName}」</div>
         </div>`,
        hero.tagColor,
      );
    } else {
      this.enterScoreboardPhase();
    }
  }

  private enterScoreboardPhase(): void {
    this.finishPhase = 'scoreboard';
    this.finishPhaseElapsed = 0;
    this.bgm.setKoDucking(false);
    this.hud.setWinnerPill(false);

    if (this.pendingResultBanner === 'victory') {
      this.hud.victoryBanner?.classList.add('visible');
    } else if (this.pendingResultBanner === 'death') {
      this.hud.deathBanner?.classList.add('visible');
    }
    if (this.pendingResultToast) {
      this.hud.showToast(this.pendingResultToast);
      this.pendingResultToast = '';
    }
  }

  /* ============================================================================
   * Round Settlement & Scoreboard Presentation
   * ========================================================================== */

  private handleRoundEnded(events: CombatEvent[]): void {
    if (this.roundEndedHandled) return;
    this.roundEndedHandled = true;
    this.bgm.setKoDucking(true);

    const ranking = this.sim.getRanking();
    const placements = this.sim.getPlacements();
    const playerPlacement = placements.get(this.playerVisual.id) ?? 4;
    const playerWonRound = playerPlacement === 1;

    // Identify final KO victim & sole surviving champion for 3-phase cinematic finisher!
    const finalKillEv = [...events]
      .reverse()
      .find((e): e is Extract<CombatEvent, { type: 'wizard_killed' }> => e.type === 'wizard_killed');
    if (finalKillEv) {
      // Final kill already layers KO crowd roar + victory cheering & applause together inside CombatView -> SoundManager.playWizardKO.
      this.victoryApplausePlayed = true;
    }
    const victimVis = finalKillEv
      ? (this.wizardVisuals.find((w) => w.id === finalKillEv.wizardId) ?? null)
      : null;

    const winnerSim = ranking[0];
    const winnerVis =
      (winnerSim ? this.wizardVisuals.find((w) => w.id === winnerSim.id) : null) ?? this.playerVisual;

    this.finishVictimWizard = victimVis;
    this.victoryFocusWizard = winnerVis.alive ? winnerVis : null;
    this.hud.vicSpecialLabel.textContent = this.matchMode === 'economy' ? '回合收入' : '反制 / 对撞';
    this.pendingResultBanner = playerWonRound ? 'victory' : 'death';
    this.victoryCamPos.copy(this.camera.position);
    this.victoryLookAt.set(this.cameraTarget.x, 0.8, this.cameraTarget.z);
    this.hud.setVictoryShowcase(true);
    for (const visual of this.wizardVisuals) visual.hideOverheadForFinisher();

    const playerKillEv = [...events]
      .reverse()
      .find(
        (e): e is Extract<CombatEvent, { type: 'wizard_killed' }> =>
          e.type === 'wizard_killed' && e.wizardId === this.playerVisual.id,
      );
    const killerLabel = playerKillEv?.killerLabel ?? this.playerKillerLabel;

    if (this.matchMode === 'economy') {
      const roundEconSnapshots = new Map<string, ParticipantEconomyState>();
      for (const w of this.sim.wizards) {
        const econ = this.getEconomyForId(w.id);
        if (econ) roundEconSnapshots.set(w.id, cloneEconomyState(econ));
      }

      const completedRound = this.currentRound;
      let playerBreakdown = this.playerEcon.lastBreakdown;

      for (const w of this.sim.wizards) {
        const econ = this.getEconomyForId(w.id);
        if (!econ) continue;
        const place = placements.get(w.id) ?? 4;
        const ptsGain = FFA_RANK_POINTS[place] ?? 0;
        this.tournamentPoints.set(w.id, (this.tournamentPoints.get(w.id) ?? 0) + ptsGain);

        const bd = settleRoundEconomy(econ, completedRound, {
          wonRound: place === 1,
          damageDealt: w.damageDealt,
          kills: w.kills,
          lavaExecutions: w.lavaExecutions,
          firstOut: place === this.sim.wizards.length,
          consumableUsed: w.consumableUsed !== null,
        });
        if (w.id === this.playerVisual.id) playerBreakdown = bd;
      }

      const isFinale = completedRound >= ECONOMY.TOTAL_ROUNDS;
      if (!isFinale) {
        this.currentRound = completedRound + 1;
        for (let i = 0; i < this.botEcons.length; i++) {
          runBotShopAI(this.botEcons[i], this.settings.botDifficulty, this.currentRound, this.gameRng);
        }
      }

      const overallOrder = this.getTournamentStandingOrder();
      const overallRank = overallOrder.findIndex((w) => w.id === this.playerVisual.id) + 1;
      const overallPts = this.tournamentPoints.get(this.playerVisual.id) ?? 0;
      const scoreText = `总积分排名 #${overallRank}（${overallPts} 分）`;
      const gainedGold = playerBreakdown?.total ?? 0;
      const lavaNote =
        playerBreakdown && playerBreakdown.lavaExecGold > 0
          ? `（含 🔥熔岩处决 +${playerBreakdown.lavaExecGold}G）`
          : '';

      const rows = this.buildScoreboardRows(ranking, placements, roundEconSnapshots);

      if (playerWonRound) {
        this.renderWinnerHeroBadge(this.hud.victoryHeroBadge, winnerVis, true);
        if (this.hud.victoryTitle) {
          this.hud.victoryTitle.textContent = isFinale
            ? overallRank === 1
              ? `🏆 4人6回合总冠军！（${overallPts} 分）`
              : `6 回合混战完赛 · 总排名 #${overallRank}`
            : `第 ${completedRound} 回合吃鸡！（#1 · +4分）`;
        }
        if (this.hud.victorySub) {
          this.hud.victorySub.textContent = isFinale
            ? `${scoreText} · 感谢体验 4 人 6 回合经济混战！`
            : `${scoreText} · 本轮入账 +${gainedGold}G ${lavaNote} → 现有 ${this.playerEcon.gold}G`;
        }
        if (this.hud.btnVictoryReplay) {
          this.hud.btnVictoryReplay.textContent = isFinale
            ? '再来一轮 6 回合混战 [R]'
            : `进入第 ${this.currentRound} 回合商店 ▶ [R]`;
        }
        if (this.hud.vicTime) this.hud.vicTime.textContent = `${this.sim.elapsed.toFixed(1)}s`;
        if (this.hud.vicHits) this.hud.vicHits.textContent = `${this.sim.hitsDealt}`;
        if (this.hud.vicSpecial) this.hud.vicSpecial.textContent = `+${gainedGold}G`;
        this.shopUI.renderRoundScoreboard(
          this.hud.victoryScoreboard,
          rows,
          completedRound,
          this.sim.elapsed,
        );
        this.pendingResultToast = isFinale
          ? `4 人 6 回合锦标赛结束！总排名 #${overallRank}（${overallPts}分）`
          : `第 ${completedRound} 回合吃鸡！入账 +${gainedGold}G ${lavaNote}`;
      } else {
        this.renderWinnerHeroBadge(this.hud.deathWinnerBadge, winnerVis, false);
        const ptsGain = FFA_RANK_POINTS[playerPlacement] ?? 0;
        if (this.hud.deathTitle) {
          this.hud.deathTitle.textContent = isFinale
            ? overallRank === 1
              ? `🏆 凭总积分夺冠！（${overallPts} 分）`
              : `6 回合混战完赛 · 总排名 #${overallRank}`
            : `第 ${completedRound} 回合第 ${playerPlacement} 名（+${ptsGain}分）`;
        }
        if (this.hud.deathSub) {
          this.hud.deathSub.textContent = isFinale
            ? `${scoreText} · 点击下方重开 6 回合混战`
            : `${scoreText} · 本轮入账 +${gainedGold}G ${lavaNote} → 现有 ${this.playerEcon.gold}G`;
        }
        if (this.hud.btnRespawn) {
          this.hud.btnRespawn.textContent = isFinale
            ? '再来一轮 6 回合混战 [R]'
            : `进入第 ${this.currentRound} 回合商店 ▶ [R]`;
        }
        this.shopUI.renderRoundScoreboard(
          this.hud.deathScoreboard,
          rows,
          completedRound,
          this.sim.elapsed,
        );
        this.pendingResultToast = isFinale
          ? `4 人 6 回合锦标赛结束！总排名 #${overallRank}`
          : `本回合排名 #${playerPlacement}，入账 +${gainedGold}G，按 [R] 进商店补强！`;
      }
    } else {
      // Quick Duel 4-Player FFA end
      const rows = this.buildScoreboardRows(ranking, placements, null);
      if (playerWonRound) {
        this.renderWinnerHeroBadge(this.hud.victoryHeroBadge, winnerVis, true);
        if (this.hud.victoryTitle) this.hud.victoryTitle.textContent = '4 人混战吃鸡！VICTORY';
        if (this.hud.victorySub) this.hud.victorySub.textContent = '你是竞技场上最后一名幸存者！';
        if (this.hud.btnVictoryReplay) this.hud.btnVictoryReplay.textContent = '再来一局 [R]';
        if (this.hud.vicTime) this.hud.vicTime.textContent = `${this.sim.elapsed.toFixed(1)}s`;
        if (this.hud.vicHits) this.hud.vicHits.textContent = `${this.sim.hitsDealt}`;
        if (this.hud.vicSpecial) {
          this.hud.vicSpecial.textContent = `${this.sim.reflectCount} / ${this.sim.clashCount}`;
        }
        this.shopUI.renderRoundScoreboard(this.hud.victoryScoreboard, rows, null, this.sim.elapsed);
        this.pendingResultToast = '你赢得了这场四人混战！';
      } else {
        this.renderWinnerHeroBadge(this.hud.deathWinnerBadge, winnerVis, false);
        if (this.hud.deathTitle) this.hud.deathTitle.textContent = `本局第 ${playerPlacement} 名`;
        if (this.hud.deathSub) this.hud.deathSub.textContent = `被 ${killerLabel} 淘汰，生命值已归零`;
        if (this.hud.btnRespawn) this.hud.btnRespawn.textContent = '重新开始 [R]';
        this.shopUI.renderRoundScoreboard(this.hud.deathScoreboard, rows, null, this.sim.elapsed);
        this.pendingResultToast = `玩家排名 #${playerPlacement}，按 [R] 重新开始本局。`;
      }
    }

    // Phase 1: Decisive final kill -> Enter 0.22x Slow-Mo KO Close-Up on the defeated loser!
    if (finalKillEv && victimVis) {
      this.finishPhase = 'ko_slowmo';
      this.finishPhaseElapsed = 0;
      this.hitstopTimer = Math.min(this.hitstopTimer, 0.05);
      const victimHero = HERO_CATALOG[victimVis.voxelArchetype as HeroId] ?? HERO_CATALOG.neon_cat;
      const killTag = finalKillEv.lavaExecution
        ? '🔥 熔岩终结'
        : finalKillEv.killedByLava
          ? '🌋 岩浆淘汰'
          : '💥 决胜击杀';
      this.hud.setWinnerPill(
        true,
        'ko',
        `<img class="winner-pill-avatar" src="${victimHero.portraitUrl}" alt="${victimHero.name}" />
         <div class="winner-pill-text">
           <div class="winner-pill-main">${killTag} · ${finalKillEv.killerLabel} 击倒 ${finalKillEv.displayLabel}</div>
           <div class="winner-pill-sub">FINAL K.O. · 慢动作击倒特写</div>
         </div>`,
        '#f87171',
      );
    } else {
      this.enterVictoryPosePhase();
    }
  }

  private buildScoreboardRows(
    ranking: MatchSimulation['wizards'],
    placements: Map<string, number>,
    econSnapshots: Map<string, ParticipantEconomyState> | null,
  ): ScoreboardParticipantView[] {
    return ranking.map((w) => {
      const econ = econSnapshots?.get(w.id) ?? null;
      let skills: SkillId[];
      if (econ) {
        skills = getOwnedSkills(econ);
      } else if (w.isPlayer) {
        skills = this.activeSkills.filter((s): s is SkillId => s !== null);
      } else {
        skills = w.botAI ? [...w.botAI.skills] : ['fireball'];
      }
      return {
        id: w.id,
        displayLabel: w.displayLabel,
        portraitUrl: this.wizardPortraitById.get(w.id),
        isPlayer: w.isPlayer,
        placement: placements.get(w.id) ?? 4,
        directDmg: w.damageDealt,
        indirectDmg: w.indirectDmgDealt,
        kills: w.kills,
        lavaExecs: w.lavaExecutions,
        consumableUsed: w.consumableUsed,
        skills,
        econ,
        tournamentPoints: this.tournamentPoints.get(w.id) ?? 0,
      };
    });
  }

  /* ============================================================================
   * 60Hz Fixed-Timestep Simulation & Render Loop
   * ========================================================================== */

  private fixedUpdate(dt: number): void {
    const mapSwitchReq = this.input.consumeMapSwitchRequest();
    if (this.matchMode !== 'economy') {
      if (mapSwitchReq === 'toggle') {
        const idx = MAP_CYCLE.indexOf(this.mapManager.getCurrentMapId());
        this.switchMap(MAP_CYCLE[(idx + 1) % MAP_CYCLE.length]);
        return;
      } else if (mapSwitchReq) {
        this.switchMap(mapSwitchReq);
        return;
      }
    }

    if (this.input.consumeResetRequest()) {
      this.handlePostRoundAction();
      return;
    }
    if (this.sim.roundSettled) return;
    if (this.input.consumeForceShrinkRequest()) {
      this.triggerManualShrink();
    }

    // Build serializable per-tick player input command
    const aimPoint = this.input.updateAimPoint(this.camera);
    const moveDir = this.input.getMoveDirection();
    const input = this.frameInput;
    input.moveX = moveDir.x;
    input.moveZ = moveDir.z;
    input.aimX = aimPoint.x;
    input.aimZ = aimPoint.z;
    input.useConsumable = this.input.consumeConsumableTrigger();
    const casts = input.casts!;
    casts.length = 0;
    for (const request of this.slotRequests) {
      if (this.input.consumeSlotTrigger(request.slotIndex)) {
        request.targetX = aimPoint.x;
        request.targetZ = aimPoint.z;
        casts.push(request);
      }
    }

    // Step pure headless combat simulation & sync Three.js view
    const events = this.sim.step(dt, this.humanInputMap);
    if (!this.sim.roundSettled) {
      this.bgm.setTargetRate(computeShrinkBgmRate(this.sim.shrinkSim.currentRadius));
    }
    if (events.length > 0) this.hudDelay = 0;
    const feedback = this.combatView.syncFromSimulation(this.sim, events, dt);

    if (feedback.hitstopSec > 0) {
      this.hitstopTimer = Math.max(this.hitstopTimer, feedback.hitstopSec);
    }
    if (feedback.cameraShake > 0) {
      this.cameraShakeIntensity = Math.max(this.cameraShakeIntensity, feedback.cameraShake);
    }
    for (const msg of feedback.toasts) {
      this.hud.showToast(msg);
    }

    for (const ev of events) {
      if (ev.type === 'wizard_killed' && ev.wizardId === this.playerVisual.id) {
        this.playerKillerLabel = ev.killerLabel;
        if (!this.sim.roundSettled && ev.aliveCount > 1) {
          this.hud.showToast(
            `你已被 ${ev.killerLabel} 淘汰！进入观战模式（剩余 ${ev.aliveCount} 人），等待最终胜者决出...`,
          );
        }
      }
    }

    if (events.some((e) => e.type === 'round_ended')) {
      this.handleRoundEnded(events);
    }
  }

  // Only the camera changes once the outcome is frozen. Keep terrain in the
  // simulation and exclude tall props that intersect the hero's sightline.
  private hideForegroundObstacles(x: number, z: number): void {
    const dx = this.camera.position.x - x;
    const dz = this.camera.position.z - z;
    const distance = Math.hypot(dx, dz);
    for (const obstacle of this.mapManager.getObstacles()) {
      const ox = obstacle.x - x;
      const oz = obstacle.z - z;
      const depth = ox * dx + oz * dz;
      const lateral = Math.abs(ox * dz - oz * dx);
      obstacle.root.visible = depth <= 0 || depth > distance * (distance + obstacle.radius)
        || lateral > (obstacle.radius + 1.2) * distance;
    }
  }

  private updateVisuals(alpha: number, renderDt: number, realDt = renderDt): void {
    this.combatView.updateVisuals(
      this.sim.roundSettled ? 1 : alpha,
      renderDt,
      this.sim.shrinkSim.currentRadius,
      this.sim.roundSettled ? 0 : this.sim.shrinkSim.getWarningRemaining(),
      this.sim.shrinkSim.getNextShrinkRadius(),
    );
    this.mapManager.updateVisuals(renderDt);
    this.hudDelay -= realDt;
    this.particles.update(renderDt);

    this.reticleGroup.visible = this.aimLine.visible = this.playerVisual.alive && !this.sim.roundSettled;

    // Advance 3-phase cinematic finisher timeline in real time (independent of slow-mo scale!)
    if (this.finishPhase === 'ko_slowmo') {
      this.finishPhaseElapsed += realDt;
      if (this.finishPhaseElapsed >= FINISH_KO_SLOWMO_DURATION) {
        this.enterVictoryPosePhase();
      }
    } else if (this.finishPhase === 'victory_pose') {
      this.finishPhaseElapsed += realDt;
      if (this.finishPhaseElapsed >= FINISH_VICTORY_POSE_DURATION) {
        this.enterScoreboardPhase();
      }
    }

    if (this.finishPhase === 'ko_slowmo' && this.finishVictimWizard) {
      // Phase 1: Dramatic Slow-Mo K.O. Close-Up on the defeated final victim!
      const victim = this.finishVictimWizard;
      const vx = victim.root.position.x;
      const vz = victim.root.position.z;
      const orbit = 0.28 + this.finishPhaseElapsed * 0.16;
      const dist = Math.max(5.6, 4.8 / this.camera.aspect);

      this.victoryDesiredLookAt.set(vx, 0.78, vz);
      this.victoryDesiredCamPos.set(
        vx + Math.sin(orbit) * dist,
        2.45,
        vz + Math.cos(orbit) * dist,
      );

      const camK = 1 - Math.exp(-realDt * 6.2);
      this.victoryCamPos.lerp(this.victoryDesiredCamPos, camK);
      this.victoryLookAt.lerp(this.victoryDesiredLookAt, camK);
      this.camera.position.copy(this.victoryCamPos);
      this.camera.lookAt(this.victoryLookAt);
      this.hideForegroundObstacles(vx, vz);
    } else if (
      (this.finishPhase === 'victory_pose' || this.finishPhase === 'scoreboard') &&
      this.victoryFocusWizard
    ) {
      // Phase 2 (centered full-screen close-up) -> Phase 3 (smooth slide to screen-left for right-side scoreboard)
      const winner = this.victoryFocusWizard;
      this.victoryCamElapsed += realDt;
      const sway = Math.sin(this.victoryCamElapsed * 0.55) * 0.22;
      const isScoreboard = this.finishPhase === 'scoreboard';
      // Match the scoreboard's bottom sheet on portrait / small screens.
      const stacked = isScoreboard && window.innerWidth <= 920 && window.innerHeight > 440;
      const dist = Math.max(stacked ? 10.5 : isScoreboard ? 5.55 : 5.15, 4.8 / this.camera.aspect);
      const halfHeight = dist * Math.tan(this.camera.fov * Math.PI / 360);
      const sideOffset = isScoreboard && !stacked ? 0.44 * halfHeight * this.camera.aspect : 0;
      const lookY = stacked ? 1.55 - 0.54 * halfHeight : 1.38;
      const wx = winner.root.position.x;
      const wz = winner.root.position.z;

      // Smoothly turn the champion to face the close-up hero camera
      const targetFacing = sway * 0.45;
      const angleDiff = Math.atan2(
        Math.sin(targetFacing - winner.facingAngle),
        Math.cos(targetFacing - winner.facingAngle),
      );
      winner.facingAngle += angleDiff * Math.min(1, realDt * 7.5);

      const rightX = Math.cos(sway);
      const rightZ = -Math.sin(sway);
      this.victoryDesiredLookAt.set(wx + rightX * sideOffset, lookY, wz + rightZ * sideOffset);
      this.victoryDesiredCamPos.set(
        this.victoryDesiredLookAt.x + Math.sin(sway) * dist,
        isScoreboard ? 2.3 : 2.18,
        this.victoryDesiredLookAt.z + Math.cos(sway) * dist,
      );

      const camK = 1 - Math.exp(-realDt * 4.8);
      this.victoryCamPos.lerp(this.victoryDesiredCamPos, camK);
      this.victoryLookAt.lerp(this.victoryDesiredLookAt, camK);
      this.camera.position.copy(this.victoryCamPos);
      this.camera.lookAt(this.victoryLookAt);

      this.hideForegroundObstacles(wx, wz);

      // Spawn celebratory golden + hero-accent sparkles rising around the champion
      this.victorySparkleTimer += realDt;
      if (this.victorySparkleTimer >= 0.1) {
        this.victorySparkleTimer = 0;
        this.particles.spawnVictorySparkle(wx, 0.25, wz, winner.accentHex);
      }
    } else {
      if (this.playerVisual.alive && !this.sim.roundSettled) {
        const aimPoint = this.input.updateAimPoint(this.camera);
        const clampedAim = clampPointToCircle(aimPoint.x, aimPoint.z, PHYSICS.ARENA_RADIUS);
        this.reticleGroup.position.set(clampedAim.x, 0.04, clampedAim.z);
        this.reticleGroup.rotation.y += renderDt * 2.5;

        this.aimLinePositions[0] = this.playerVisual.root.position.x;
        this.aimLinePositions[1] = 0.08;
        this.aimLinePositions[2] = this.playerVisual.root.position.z;
        this.aimLinePositions[3] = clampedAim.x;
        this.aimLinePositions[4] = 0.08;
        this.aimLinePositions[5] = clampedAim.z;
        this.aimLine.geometry.attributes.position.needsUpdate = true;
      }

      // Camera target: follow player while alive; smoothly follow remaining fighters during spectator mode
      let focusX = this.playerVisual.root.position.x;
      let focusZ = this.playerVisual.root.position.z;
      if (!this.playerVisual.alive && !this.sim.roundSettled) {
        let sx = 0;
        let sz = 0;
        let count = 0;
        for (const visual of this.wizardVisuals) {
          if (!visual.alive) continue;
          sx += visual.root.position.x;
          sz += visual.root.position.z;
          count++;
        }
        if (this.hudDelay <= 0) this.hud.setSpectateBanner(true, `观战中 · 剩余 ${count} 人`);
        if (count > 0) {
          focusX = sx / count;
          focusZ = sz / count;
        }
      }

      const desiredTargetX = focusX * VISUALS.CAMERA_FOLLOW_FACTOR;
      const desiredTargetZ = focusZ * VISUALS.CAMERA_FOLLOW_FACTOR;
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
    }

    // The HUD displays tenths of a second. Refresh immediately on combat
    // events, otherwise keep DOM work independent of the renderer's frame rate.
    if (this.sim.roundSettled || this.hudDelay > 0) return;
    this.hudDelay = 1 / 20;
    const simPlayer = this.sim.wizardById.get(this.playerVisual.id)!;
    this.hud.updateInGameHud({
      player: simPlayer,
      wizards: this.sim.wizards,
      shrinkSim: this.sim.shrinkSim,
      terrainSummary: this.hud.showingStats ? this.mapManager.getTerrainStatusText() : '',
      matchMode: this.matchMode,
      currentRound: this.currentRound,
      standingText: this.roundStanding,
      playerEcon: this.playerEcon,
      hitsDealt: this.sim.hitsDealt,
      hitsTaken: this.sim.hitsTaken,
      clashCount: this.sim.clashCount,
      reflectCount: this.sim.reflectCount,
      swapRecastReady: this.sim.hasActiveSwapOrb(this.playerVisual.id),
    });
  }

  private readonly loop = (now: number): void => {
    this.rafId = 0;
    if (this.screenState !== 'playing') return;
    const elapsed = (now - this.lastTimestamp) / 1000;
    const frameDt = Math.max(0, Math.min(elapsed, PHYSICS.MAX_FRAME_DT));
    this.lastTimestamp = now;

    this.perfElapsed += Math.max(0, elapsed);
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - frameDt);
      this.rafId = requestAnimationFrame(this.loop);
      return;
    }

    const timeScale = this.finishPhase === 'ko_slowmo' ? FINISH_KO_TIME_SCALE : 1;
    const scaledDt = frameDt * timeScale;
    this.accumulator += scaledDt;
    while (this.accumulator >= PHYSICS.FIXED_DT) {
      this.accumulator -= PHYSICS.FIXED_DT;
      this.fixedUpdate(PHYSICS.FIXED_DT);
      if (this.screenState !== 'playing') return; // R may have opened the next shop.
    }
    this.updateVisuals(this.accumulator / PHYSICS.FIXED_DT, scaledDt, frameDt);
    this.renderer.info.reset();
    this.composer.render();
    this.rafId = requestAnimationFrame(this.loop);

    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
    this.perfFrames += 1;
    if (this.perfElapsed >= 0.4) {
      this.currentFps = Math.round(this.perfFrames / this.perfElapsed);
      this.hud.updatePerfHud(this.currentFps, this.lastDrawCalls, this.lastTriangles);
      this.perfFrames = 0;
      this.perfElapsed = 0;
    }
  };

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
    this.hud.dispose();
    this.shopUI.dispose();
    this.combatView.dispose();
    this.input.dispose();
    this.particles.dispose();
    this.mapManager.dispose();
    disposeObject(this.reticleGroup);
    disposeObject(this.aimLine);
    this.sunLight.shadow.dispose();
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.container.removeChild(this.renderer.domElement);
  }
}

export function mountGame(appRoot: HTMLElement): void {
  new WarlockBrawlGame(appRoot);
}
