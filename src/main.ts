import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { BOT_DIFFICULTY_LABELS, type BotDifficulty } from './ai/BotController.ts';
import { SoundManager } from './audio/SoundManager.ts';
import {
  MAP4_DESERT,
  MAP5_ARCANE,
  PHYSICS,
  SPAWNS,
  VISUALS,
  type MapId,
  type SkillId,
} from './config/constants.ts';
import {
  ECONOMY,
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
import { clampPointToCircle } from './core/Physics.ts';
import { ParticleSystem } from './effects/ParticleSystem.ts';
import type { BiomeMonolith } from './entities/BiomeMonolith.ts';
import type { TreeObstacle } from './entities/TreeObstacle.ts';
import { Wizard } from './entities/Wizard.ts';
import { MapManager } from './maps/MapManager.ts';
import { CombatView } from './render/CombatView.ts';
import { HudController } from './ui/HudController.ts';
import {
  ShopUIController,
  type ScoreboardParticipantView,
} from './ui/ShopUIController.ts';

type ScreenState = 'title' | 'shop' | 'playing';
type MatchMode = 'economy' | 'quick';

const MAP_CYCLE: MapId[] = ['map0', 'map1', 'map2', 'map3', 'map4', 'map5'];
const MAP_DISPLAY_NAMES: Record<MapId, string> = {
  map0: 'Map 0（圆形平原）',
  map1: 'Map 1（圆形草地）',
  map2: 'Map 2（圆形石林）',
  map3: 'Map 3（圆形雪地）',
  map4: 'Map 4（沙海流沙）',
  map5: 'Map 5（秘境传送）',
};
const FFA_RANK_POINTS = [0, 4, 2, 1, 0] as const;

class WarlockBrawlGame {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;

  private readonly input: InputManager;
  private readonly sound = new SoundManager();
  private readonly particles: ParticleSystem;
  private readonly mapManager: MapManager;
  private readonly simEnv: SimEnvironment;
  private readonly combatView: CombatView;
  private readonly hud: HudController;
  private readonly shopUI: ShopUIController;

  private readonly playerVisual: Wizard;
  private readonly botVisuals: Wizard[];
  private readonly wizardVisuals: Wizard[];
  private sim!: MatchSimulation;

  // Ground aiming reticle & sightline
  private readonly reticleGroup = new THREE.Group();
  private readonly aimLine: THREE.Line;
  private readonly aimLinePositions = new Float32Array(6);

  // Camera follow, title orbit & screen shake
  private readonly cameraTarget = new THREE.Vector3(0, 0, 2);
  private cameraShakeIntensity = 0;
  private titleOrbitAngle = 0;

  // Fixed timestep accumulator (60Hz) + Hitstop freeze timer
  private accumulator = 0;
  private lastTimestamp = 0;
  private rafId = 0;
  private hitstopTimer = 0;

  // Performance HUD counters
  private perfFrames = 0;
  private perfElapsed = 0;
  private currentFps = 60;
  private lastDrawCalls = 0;
  private lastTriangles = 0;

  // Persistent settings & top-level game state machine
  private settings: PersistedSettings;
  private screenState: ScreenState = 'title';
  private matchMode: MatchMode = 'economy';
  private matchPaused = false;
  private activeSkills: (SkillId | null)[];
  private roundEndedHandled = false;

  // 6-Round Economy Tournament state
  private currentRound = 1;
  private economyRoundMaps: MapId[] = [...MAP_CYCLE];
  private playerEcon: ParticipantEconomyState = createInitialEconomyState();
  private botEcons: ParticipantEconomyState[] = [];
  private readonly tournamentPoints = new Map<string, number>();

  private readonly humanInputMap = new Map<string, WizardFrameInput>();

  constructor(container: HTMLElement) {
    this.container = container;
    this.settings = loadPersistedSettings();
    if (this.settings.muted) {
      this.sound.toggleMute();
    }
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
    this.composer.addPass(new OutputPass());

    // 3. Map Manager + SimEnvironment Adapter
    this.mapManager = new MapManager(this.scene, hemi, sun, rim);
    const queryMap = new URLSearchParams(window.location.search).get('map');
    const initialMap: MapId = MAP_CYCLE.includes(queryMap as MapId)
      ? (queryMap as MapId)
      : this.settings.selectedMap;
    this.settings.selectedMap = initialMap;
    this.mapManager.loadMap(initialMap);

    this.particles = new ParticleSystem(this.scene);
    this.simEnv = this.createMapEnvironmentAdapter();

    // 4. Input & Audio Unlock
    this.input = new InputManager(this.renderer.domElement, this.settings.keybinds);
    this.input.setGameActive(false);

    const unlockAudio = () => this.sound.unlock();
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });

    // 5. Aiming Reticle & Sightline
    this.aimLine = this.buildAimIndicators();

    // 6. Visual Wizard Roster (4-Player FFA)
    const customModelUrl = new URLSearchParams(window.location.search).get('model');
    const initialModelStyle =
      customModelUrl && customModelUrl !== 'voxel' ? 'glb' : this.settings.characterStyle;
    const resolvedGltfUrl =
      customModelUrl && customModelUrl !== 'glb' && customModelUrl !== 'voxel'
        ? customModelUrl
        : VISUALS.DEFAULT_WIZARD_GLTF_URL;

    this.playerVisual = new Wizard({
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

    this.botVisuals = VISUALS.BOT_ROSTER.map(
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

    this.wizardVisuals = [this.playerVisual, ...this.botVisuals];
    this.botEcons = this.botVisuals.map(() => createInitialEconomyState());
    for (const w of this.wizardVisuals) {
      this.tournamentPoints.set(w.id, 0);
    }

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
      getRenderContext: () => ({
        currentRound: this.currentRound,
        standingText: this.getPlayerStandingText(),
        playerEcon: this.playerEcon,
        botDifficulty: this.settings.botDifficulty,
        opponents: this.botVisuals.map((bot, idx) => ({
          id: bot.id,
          displayLabel: bot.displayLabel,
          points: this.tournamentPoints.get(bot.id) ?? 0,
          econ: this.botEcons[idx],
        })),
      }),
      onPlayerEconReplaced: (nextState) => {
        this.playerEcon = nextState;
      },
      isShopActive: () => this.screenState === 'shop',
    });

    this.hud = new HudController({
      getSettings: () => this.settings,
      isMatchPaused: () => this.matchPaused,
      getMatchMode: () => this.matchMode,
      getScreenState: () => this.screenState,
      isAudioMuted: () => this.sound.isMuted(),
      onSelectTitleMap: (mapId) => {
        this.settings.selectedMap = mapId;
        savePersistedSettings(this.settings);
        this.mapManager.loadMap(mapId);
        this.hud.renderTitleScreenState();
        this.hud.syncMapButtons(mapId);
      },
      onResumeGame: () => this.resumeGame(),
      onReturnToTitle: () => this.returnToTitle(),
      onStartPrimary: () => {
        if (this.matchPaused && this.matchMode === 'quick') {
          this.startQuickGame();
        } else {
          this.startEconomyTournament();
        }
      },
      onStartQuick: () => this.startQuickGame(),
      onToggleAudioMute: () => {
        this.settings.muted = this.sound.toggleMute();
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
        this.settings.characterStyle = this.settings.characterStyle === 'voxel' ? 'glb' : 'voxel';
        this.combatView.setCharacterStyle(this.settings.characterStyle, VISUALS.DEFAULT_WIZARD_GLTF_URL);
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
      onResetRound: () => this.resetRound(),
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
    });

    if (new URLSearchParams(window.location.search).get('autostart') === '1') {
      this.startQuickGame();
    }

    window.addEventListener('resize', this.onResize);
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

  private createMapEnvironmentAdapter(): SimEnvironment {
    return {
      getObstacles: () => this.mapManager.getObstacles(),
      isPointOnIce: (x, z) => this.mapManager.isPointOnIce(x, z),
      getQuicksandAt: (x, z) => this.mapManager.getQuicksandAt(x, z),
      getPortalPairs: () => this.mapManager.getPortalPairs(),
      destroyTerrainOutsideZone: (safeRadius) => {
        this.mapManager.destroyTerrainOutsideZone(safeRadius, this.particles);
      },
      stepHazards: (dt): SimPillarImpact[] => {
        const impacts: SimPillarImpact[] = [];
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
    for (const w of this.wizardVisuals) {
      w.resetToSpawn();
    }

    this.sim = new MatchSimulation({
      participants,
      environment: this.simEnv,
      emitEvents: true,
      stopWhenPlayerDies: true,
    });

    // Initial visual sync from fresh simulation state
    for (const simW of this.sim.wizards) {
      const visW = this.wizardVisuals.find((w) => w.id === simW.id);
      visW?.syncFromSimState(simW);
    }
    this.combatView.resetShrinkView(this.sim.shrinkSim.currentRadius);

    this.hitstopTimer = 0;
    this.roundEndedHandled = false;
    this.hud.hideResultBanners();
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
      const ea = this.getEconomyForId(a.id);
      const eb = this.getEconomyForId(b.id);
      return (eb?.wins ?? 0) - (ea?.wins ?? 0);
    });
  }

  private getPlayerStandingText(): string {
    const order = this.getTournamentStandingOrder();
    const rank = order.findIndex((w) => w.id === this.playerVisual.id) + 1;
    const pts = this.tournamentPoints.get(this.playerVisual.id) ?? 0;
    return `4人混战 · 你 #${rank} (${pts}分)`;
  }

  private pauseToTitle(): void {
    this.screenState = 'title';
    this.matchPaused = true;
    this.input.setGameActive(false);
    this.hud.setScreenVisibility('title', this.matchMode);
    this.hud.renderTitleScreenState();
  }

  private resumeGame(): void {
    if (!this.matchPaused) return;
    this.screenState = 'playing';
    this.matchPaused = false;
    this.input.setKeybinds(this.settings.keybinds);
    this.rebuildSkillBar();
    this.hud.setScreenVisibility('playing', this.matchMode);
    this.input.setGameActive(true);
  }

  private returnToTitle(): void {
    this.screenState = 'title';
    this.matchPaused = false;
    this.input.setGameActive(false);
    this.shopUI.hide();
    this.rebuildSimulation();
    this.hud.setScreenVisibility('title', this.matchMode);
    this.hud.renderTitleScreenState();
  }

  private startQuickGame(): void {
    this.sound.unlock();
    this.hud.clearListeningRebind();
    this.matchMode = 'quick';
    this.screenState = 'playing';
    this.matchPaused = false;
    this.activeSkills = ['fireball', ...this.settings.loadout];
    this.input.setKeybinds(this.settings.keybinds);

    this.shopUI.hide();
    this.hud.setScreenVisibility('playing', 'quick');
    this.mapManager.loadMap(this.settings.selectedMap);
    this.rebuildSimulation();
    this.rebuildSkillBar();
    this.hud.syncMapButtons(this.mapManager.getCurrentMapId());
    this.input.setGameActive(true);
    this.hud.showToast(
      `4 人混战自由对局开始！3 名 [${BOT_DIFFICULTY_LABELS[this.settings.botDifficulty]} AI] 已随机配装就位`,
    );
  }

  private rollEconomyTournamentMaps(): MapId[] {
    const deck = [...MAP_CYCLE];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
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
    this.matchPaused = false;
    this.currentRound = 1;
    this.economyRoundMaps = this.rollEconomyTournamentMaps();
    this.playerEcon = createInitialEconomyState();
    this.botEcons = this.botVisuals.map(() => createInitialEconomyState());
    for (const w of this.wizardVisuals) {
      this.tournamentPoints.set(w.id, 0);
    }
    for (let i = 0; i < this.botEcons.length; i++) {
      runBotShopAI(this.botEcons[i], this.settings.botDifficulty, 1);
    }
    this.openShopModal(true);
  }

  private openShopModal(resetTab = false): void {
    this.screenState = 'shop';
    this.matchPaused = false;
    this.input.setGameActive(false);
    this.combatView.clearDynamicEntities();
    this.hud.hideResultBanners();
    this.hud.setScreenVisibility('shop', 'economy');
    this.shopUI.open(this.playerEcon, resetTab);
  }

  private launchEconomyRound(): void {
    this.sound.unlock();
    this.screenState = 'playing';
    this.matchPaused = false;
    this.activeSkills = [...this.playerEcon.slots];
    this.input.setKeybinds(this.settings.keybinds);

    const roundMap = this.economyRoundMaps[(this.currentRound - 1) % this.economyRoundMaps.length];

    this.shopUI.hide();
    this.hud.setScreenVisibility('playing', 'economy');
    this.mapManager.loadMap(roundMap);
    this.rebuildSimulation();
    this.rebuildSkillBar();
    this.hud.syncMapButtons(roundMap);
    this.input.setGameActive(true);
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
        this.startEconomyTournament();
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
    this.hud.showToast(`新一局 4 人混战开始（${cur}）！`);
  }

  private triggerManualShrink(): void {
    const ev = this.sim.triggerManualShrink();
    const fb = this.combatView.syncFromSimulation(this.sim, [ev], 0);
    for (const msg of fb.toasts) this.hud.showToast(msg);
  }

  /* ============================================================================
   * Round Settlement & Scoreboard Presentation
   * ========================================================================== */

  private handleRoundEnded(events: CombatEvent[]): void {
    if (this.roundEndedHandled) return;
    this.roundEndedHandled = true;

    const ranking = this.sim.getRanking();
    const placements = this.sim.getPlacements();
    const playerPlacement = placements.get(this.playerVisual.id) ?? 4;
    const playerWonRound = playerPlacement === 1;

    const lastKillEv = [...events]
      .reverse()
      .find((e): e is Extract<CombatEvent, { type: 'wizard_killed' }> => e.type === 'wizard_killed');
    const killerLabel = lastKillEv?.killerLabel ?? '岩浆/环境';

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
          runBotShopAI(this.botEcons[i], this.settings.botDifficulty, this.currentRound);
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
        this.sound.playVictory();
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
        this.hud.victoryBanner?.classList.add('visible');
        this.hud.showToast(
          isFinale
            ? `4 人 6 回合锦标赛结束！总排名 #${overallRank}（${overallPts}分）`
            : `第 ${completedRound} 回合吃鸡！入账 +${gainedGold}G ${lavaNote}`,
        );
      } else {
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
        this.hud.deathBanner?.classList.add('visible');
        this.hud.showToast(
          isFinale
            ? `4 人 6 回合锦标赛结束！总排名 #${overallRank}`
            : `本回合排名 #${playerPlacement}，入账 +${gainedGold}G，按 [R] 进商店补强！`,
        );
      }
      return;
    }

    // Quick Duel 4-Player FFA end
    const rows = this.buildScoreboardRows(ranking, placements, null);
    if (playerWonRound) {
      this.sound.playVictory();
      if (this.hud.victoryTitle) this.hud.victoryTitle.textContent = '4 人混战吃鸡！VICTORY';
      if (this.hud.victorySub) this.hud.victorySub.textContent = '你已淘汰全部 3 名 AI 术士，成为最后赢家！';
      if (this.hud.btnVictoryReplay) this.hud.btnVictoryReplay.textContent = '再来一局 [R]';
      if (this.hud.vicTime) this.hud.vicTime.textContent = `${this.sim.elapsed.toFixed(1)}s`;
      if (this.hud.vicHits) this.hud.vicHits.textContent = `${this.sim.hitsDealt}`;
      if (this.hud.vicSpecial) {
        this.hud.vicSpecial.textContent = `${this.sim.reflectCount} / ${this.sim.clashCount}`;
      }
      this.shopUI.renderRoundScoreboard(this.hud.victoryScoreboard, rows, null, this.sim.elapsed);
      this.hud.victoryBanner?.classList.add('visible');
      this.hud.showToast('你已击败全部 3 名 AI 术士！恭喜吃鸡！');
    } else {
      if (this.hud.deathTitle) this.hud.deathTitle.textContent = `本局第 ${playerPlacement} 名`;
      if (this.hud.deathSub) this.hud.deathSub.textContent = `被 ${killerLabel} 淘汰，生命值已归零`;
      if (this.hud.btnRespawn) this.hud.btnRespawn.textContent = '重新开始 [R]';
      this.shopUI.renderRoundScoreboard(this.hud.deathScoreboard, rows, null, this.sim.elapsed);
      this.hud.deathBanner?.classList.add('visible');
      this.hud.showToast(`玩家排名 #${playerPlacement}，按 [R] 重新开始本局。`);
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
      if (this.matchMode === 'economy' && this.sim.roundSettled) {
        this.handlePostRoundAction();
      } else {
        this.resetRound();
      }
      return;
    }
    this.input.consumeVolleyTestRequest();
    if (this.input.consumeForceShrinkRequest()) {
      this.triggerManualShrink();
    }

    // Build serializable per-tick player input command
    const aimPoint = this.input.updateAimPoint(this.camera);
    const moveDir = this.input.getMoveDirection();
    const casts: Array<{ slotIndex: number; targetX: number; targetZ: number }> = [];
    for (let slotIdx = 0; slotIdx < 5; slotIdx++) {
      if (this.input.consumeSlotTrigger(slotIdx)) {
        casts.push({ slotIndex: slotIdx, targetX: aimPoint.x, targetZ: aimPoint.z });
      }
    }
    const useConsumable = this.input.consumeConsumableTrigger();
    this.humanInputMap.set(this.playerVisual.id, {
      moveX: moveDir.x,
      moveZ: moveDir.z,
      aimX: aimPoint.x,
      aimZ: aimPoint.z,
      casts: casts.length > 0 ? casts : undefined,
      useConsumable: useConsumable || undefined,
    });

    // Step pure headless combat simulation & sync Three.js view
    const events = this.sim.step(dt, this.humanInputMap);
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

    if (events.some((e) => e.type === 'round_ended')) {
      this.handleRoundEnded(events);
    }
  }

  private updateVisuals(alpha: number, renderDt: number): void {
    this.combatView.updateVisuals(
      alpha,
      renderDt,
      this.sim.shrinkSim.currentRadius,
      this.sim.shrinkSim.getWarningRemaining(),
      this.sim.shrinkSim.getNextShrinkRadius(),
    );
    this.mapManager.updateVisuals(renderDt);
    this.particles.update(renderDt);

    const playing = this.screenState === 'playing';
    this.reticleGroup.visible = playing && this.playerVisual.alive;
    this.aimLine.visible = playing && this.playerVisual.alive;

    if (!playing) {
      this.titleOrbitAngle += renderDt * 0.16;
      this.camera.position.set(
        Math.sin(this.titleOrbitAngle) * 24,
        24,
        Math.cos(this.titleOrbitAngle) * 24,
      );
      this.camera.lookAt(0, 0, 0);
      return;
    }

    if (this.playerVisual.alive) {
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

    const desiredTargetX = this.playerVisual.root.position.x * VISUALS.CAMERA_FOLLOW_FACTOR;
    const desiredTargetZ = this.playerVisual.root.position.z * VISUALS.CAMERA_FOLLOW_FACTOR;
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

    const simPlayer = this.sim.wizardById.get(this.playerVisual.id)!;
    this.hud.updateInGameHud({
      player: simPlayer,
      bots: this.sim.wizards.filter((w) => !w.isPlayer),
      wizards: this.sim.wizards,
      shrinkSim: this.sim.shrinkSim,
      terrainSummary: this.mapManager.getTerrainStatusText(),
      matchMode: this.matchMode,
      currentRound: this.currentRound,
      standingText: this.getPlayerStandingText(),
      playerEcon: this.playerEcon,
      hitsDealt: this.sim.hitsDealt,
      hitsTaken: this.sim.hitsTaken,
      clashCount: this.sim.clashCount,
      reflectCount: this.sim.reflectCount,
      swapRecastReady: this.sim.hasActiveSwapOrb(this.playerVisual.id),
    });
  }

  private readonly loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const frameDt = Math.min((now - this.lastTimestamp) / 1000, PHYSICS.MAX_FRAME_DT);
    this.lastTimestamp = now;

    if (this.screenState === 'playing') {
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
