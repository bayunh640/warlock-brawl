import {
  BotController,
  type BotBlackHoleView,
  type BotDifficulty,
  type BotProjectileView,
  type BotZoneHazardView,
} from '../ai/BotController.ts';
import {
  COMBAT,
  MAP2_PILLARS,
  MAP4_DESERT,
  MAP5_ARCANE,
  PHYSICS,
  SKILL_CATALOG,
  type ProjectileKind,
  type SkillId,
} from '../config/constants.ts';
import {
  ECONOMY,
  computeDerivedModifiers,
  getOwnedSkills,
  getScaledSkillCooldown,
  getSkillLevel,
  getSkillLevelScaling,
  getSwapHitDamage,
  getSwapMissShieldHp,
  type ConsumableId,
  type ParticipantEconomyState,
  type SkillLevelScaling,
} from '../config/economy.ts';
import {
  applyGravityPull,
  applyKnockback,
  checkCircleCapsuleOverlap,
  checkCircleCollision,
  clampBodyToArena,
  clampPointToCircle,
  isPointOutsideArena,
  reflectDirectionXZ,
  resolveWizardObstacleCollision,
  resolveWizardPairCollision,
  stepBodyPhysics,
  SimVector,
  type PhysicsBody,
  type StaticCircleObstacle,
  type TerrainObstacle,
} from './Physics.ts';
import { ShrinkZoneSimulation } from '../maps/ShrinkZone.ts';

/* ============================================================================
 * Pure Data Interfaces (Environment, Inputs, Entities & Combat Events)
 * ========================================================================== */

export type SimObstacle = TerrainObstacle;

export interface SimPortalPair {
  readonly pairIndex: number;
  readonly colorHex: number;
  readonly radius: number;
  readonly alive: boolean;
  getDestinationForPoint(
    x: number,
    z: number,
    extraRadius?: number,
  ): { fromX: number; fromZ: number; toX: number; toZ: number } | null;
}

export interface SimPillarImpact {
  pillarId: string;
  startX: number;
  startZ: number;
  dirX: number;
  dirZ: number;
  length: number;
  halfWidth: number;
  damage: number;
}

/**
 * Decoupled environment interface bridging MatchSimulation with either
 * the live Three.js MapManager or a lightweight headless simulation arena.
 */
export interface SimEnvironment {
  getObstacles(): SimObstacle[];
  isPointOnIce(x: number, z: number): boolean;
  getQuicksandAt(x: number, z: number): { x: number; z: number; radius: number } | null;
  getPortalPairs(): SimPortalPair[];
  stepHazards?(dt: number): SimPillarImpact[];
  destroyTerrainOutsideZone?(safeRadius: number): void;
  onObstacleDestroyed?(obs: SimObstacle): void;
}

/**
 * Serializable per-tick player input command (directly usable by future network sync).
 */
export interface WizardFrameInput {
  moveX: number;
  moveZ: number;
  aimX?: number;
  aimZ?: number;
  casts?: Array<{ slotIndex: number; targetX: number; targetZ: number }>;
  useConsumable?: boolean;
}

export interface SimWizardParticipantConfig {
  id: string;
  displayLabel: string;
  isPlayer: boolean;
  isEnemy: boolean;
  spawnX: number;
  spawnZ: number;
  slots: (SkillId | null)[];
  economy: ParticipantEconomyState | null;
  botDifficulty?: BotDifficulty;
  randomBotLoadout?: boolean;
}

export interface SimWizardState extends PhysicsBody {
  readonly id: string;
  readonly displayLabel: string;
  readonly isPlayer: boolean;
  readonly isEnemy: boolean;
  readonly spawnX: number;
  readonly spawnZ: number;

  hp: number;
  maxHp: number;
  alive: boolean;
  deathTime: number;
  facingAngle: number;
  inDangerZone: boolean;

  slots: (SkillId | null)[];
  slotCooldowns: number[];
  economy: ParticipantEconomyState | null;
  botAI: BotController | null;

  reflectShieldTimer: number;
  blizzardSlowAccum: number;
  invulnTimer: number;
  blinkHasteTimer: number;
  shieldHp: number;
  shieldTimer: number;
  blackHoleSlow: number;
  applySlowAfterKnockback: boolean;
  portalCooldown: number;

  // Economy modifiers & active scroll consumables
  lavaDamageMult: number;
  outgoingKbMult: number;
  siphonHeal: number;
  siphonCooldown: number;
  consumableReady: ConsumableId | null;
  consumableUsed: ConsumableId | null;
  frenzyScrollTimer: number;
  flamewalkTimer: number;
  flamewalkHealRemaining: number;
  flashScrollTimer: number;

  // Attribution & round telemetry
  lastKnockedById: string | null;
  lastKnockedTimer: number;
  damageDealt: number;
  indirectDmgDealt: number;
  lavaDmgTaken: number;
  kills: number;
  directKills: number;
  lavaExecutions: number;
  diedToLava: boolean;

  facePoint(x: number, z: number): void;
}

export interface SimProjectile extends BotProjectileView {
  readonly id: string;
  volleyId: string;
  isEnemy: boolean;
  prevPosition: { x: number; z: number };
  age: number;
  maxLifetime: number;
  maxDistance: number;
  traveledDistance: number;
  reachedMaxDistance: boolean;
  damage: number;
  bouncedDamage: number;
  terrainDamage: number;
  knockbackForce: number;
  healOnHit: number;
  appliesChill: boolean;
  cannotBeCancelledByNormal: boolean;
  immuneToProjectileClash: boolean;
  ignoresTerrain: boolean;
  bouncesRemaining: number;
  bounceCount: number;
  lastBounceId: string | null;
  bounceIgnoreTicks: number;
  deathCoilRedirected: boolean;
  postTurnTraveled: number;
  boundaryBounceUsed: boolean;
  reflectedCount: number;
  teleportedPortalPairs: Set<number>;
}

export interface SimArcaneCollapse extends BotBlackHoleView, BotZoneHazardView {
  readonly id: string;
  readonly pullForce: number;
  readonly pullSlow: number;
  readonly pullDuration: number;
  readonly detonateDelay: number;
  age: number;
  impacted: boolean;
  damage: number;
  knockback: number;
  readonly isPulling: boolean;
}

export interface SimBlizzard extends BotZoneHazardView {
  readonly id: string;
  readonly delaySec: number;
  readonly durationSec: number;
  age: number;
  active: boolean;
  dps: number;
}

export interface SimMeteor extends BotZoneHazardView {
  readonly id: string;
  readonly delaySec: number;
  age: number;
  impacted: boolean;
  damage: number;
  knockback: number;
}

export interface SimSkeleton {
  readonly id: string;
  readonly summonerId: string;
  readonly isEnemy: boolean;
  readonly role: 'mage' | 'warrior';
  readonly radius: number;
  readonly attractRadius: number;
  readonly fireInterval: number;
  x: number;
  z: number;
  facingAngle: number;
  maxHp: number;
  hp: number;
  duration: number;
  alive: boolean;
  age: number;
  fireTimer: number;
  hitFlashSignal: boolean;
}

export interface SimCryptSwarm {
  readonly id: string;
  ownerId: string;
  isEnemy: boolean;
  readonly originX: number;
  readonly originZ: number;
  readonly dirX: number;
  readonly dirZ: number;
  speed: number;
  readonly maxRange: number;
  damage: number;
  readonly halfAngleRad: number;
  traveled: number;
  alive: boolean;
  readonly hitTargetIds: Set<string>;
}

export interface SimHealOrb {
  readonly id: string;
  readonly targetWizardId: string;
  readonly healAmount: number;
  x: number;
  z: number;
  prevX: number;
  prevZ: number;
  age: number;
  alive: boolean;
}

export interface SimMirrorClone {
  readonly id: string;
  readonly ownerId: string;
  readonly isEnemy: boolean;
  readonly radius: number;
  x: number;
  z: number;
  facingAngle: number;
  age: number;
  maxLifetime: number;
  remainingCharges: number;
  blizzardHitCooldown: number;
  alive: boolean;
}

export type CombatEvent =
  | {
      type: 'shrink_warning';
      nextStage: number;
      nextRadius: number;
      secondsLeft: number;
    }
  | {
      type: 'shrink_stage';
      stage: number;
      targetRadius: number;
      currentRadius: number;
      continuousMode: boolean;
      dps: number;
      manual: boolean;
    }
  | {
      type: 'cast';
      wizardId: string;
      skillId: SkillId;
      animStyle: 'sweep' | 'overhead' | 'none';
      x: number;
      z: number;
      dirX: number;
      dirZ: number;
      isEnemy: boolean;
    }
  | {
      type: 'projectile_spawn';
      projectileId: string;
      kind: ProjectileKind;
      x: number;
      z: number;
      dirX: number;
      dirZ: number;
      isEnemy: boolean;
      fromSkeleton: boolean;
    }
  | {
      type: 'barrage_fan';
      x: number;
      z: number;
      baseAngle: number;
      maxSpreadRad: number;
      isEnemy: boolean;
    }
  | {
      type: 'giant_fireball_cast';
      x: number;
      z: number;
      dirX: number;
      dirZ: number;
      isEnemy: boolean;
    }
  | {
      type: 'frost_cast';
      x: number;
      z: number;
      dirX: number;
      dirZ: number;
      isEnemy: boolean;
    }
  | {
      type: 'ice_armor_cast';
      wizardId: string;
      x: number;
      z: number;
      duration: number;
    }
  | {
      type: 'blink';
      wizardId: string;
      fromX: number;
      fromZ: number;
      toX: number;
      toZ: number;
    }
  | {
      type: 'swap_tether';
      casterId: string;
      targetId?: string;
      fromX: number;
      fromZ: number;
      toX: number;
      toZ: number;
      targetKind: 'wizard' | 'obstacle' | 'skeleton' | 'miss';
      damage: number;
      obsKind?: SimObstacle['kind'];
    }
  | {
      type: 'portal_warp';
      entityKind: 'wizard' | 'projectile';
      fromX: number;
      fromZ: number;
      toX: number;
      toZ: number;
      colorHex: number;
    }
  | {
      type: 'projectile_impact';
      projectileId: string;
      kind: ProjectileKind;
      x: number;
      z: number;
      isEnemy: boolean;
      playSound: boolean;
    }
  | {
      type: 'projectile_clash';
      x: number;
      z: number;
      isBlackHoleClash: boolean;
    }
  | {
      type: 'ricochet_bounce';
      projectileId: string;
      x: number;
      z: number;
    }
  | {
      type: 'death_coil_redirect';
      projectileId: string;
      x: number;
      z: number;
    }
  | {
      type: 'reflect_parry';
      wizardId: string;
      projectileId?: string;
      x: number;
      z: number;
      dirX: number;
      dirZ: number;
      reflectedDamage: number;
      isSwarm: boolean;
    }
  | {
      type: 'arcane_collapse_open';
      x: number;
      z: number;
    }
  | {
      type: 'arcane_collapse_blast';
      collapseId: string;
      x: number;
      z: number;
    }
  | {
      type: 'meteor_impact';
      meteorId: string;
      x: number;
      z: number;
      isEnemy: boolean;
    }
  | {
      type: 'blizzard_activate';
      blizzardId: string;
    }
  | {
      type: 'skeleton_spawn';
      role: 'mage' | 'warrior';
      x: number;
      z: number;
      isEnemy: boolean;
    }
  | {
      type: 'skeleton_death';
      x: number;
      z: number;
      isEnemy: boolean;
    }
  | {
      type: 'crypt_swarm_hit';
      x: number;
      z: number;
      isEnemy: boolean;
    }
  | {
      type: 'heal_orb_arrived';
      wizardId: string;
      x: number;
      z: number;
      healed: number;
    }
  | {
      type: 'scroll_activated';
      wizardId: string;
      displayLabel: string;
      scrollId: ConsumableId;
      x: number;
      z: number;
    }
  | {
      type: 'flash_block';
      wizardId: string;
      displayLabel: string;
      x: number;
      z: number;
    }
  | {
      type: 'mirror_spawn';
      cloneId: string;
      ownerId: string;
      x: number;
      z: number;
      isEnemy: boolean;
    }
  | {
      type: 'mirror_shatter';
      cloneId: string;
      ownerId: string;
      x: number;
      z: number;
      reason: 'hit' | 'mimic' | 'expired';
      isEnemy: boolean;
    }
  | {
      type: 'obstacle_hit';
      obsKind: SimObstacle['kind'];
      x: number;
      z: number;
      destroyed: boolean;
    }
  | {
      type: 'arcane_crystal_blast';
      x: number;
      z: number;
    }
  | {
      type: 'pillar_slam';
      impact: SimPillarImpact;
      hitWizardLabels: string[];
    }
  | {
      type: 'wizard_hit';
      wizardId: string;
      attackerId: string | null;
      kind: ProjectileKind | 'meteor' | 'arcane_collapse' | 'crypt_swarm' | 'pillar' | 'crystal';
    }
  | {
      type: 'wizard_burn';
      wizardId: string;
      x: number;
      z: number;
    }
  | {
      type: 'wizard_killed';
      wizardId: string;
      displayLabel: string;
      killerId: string | null;
      killerLabel: string;
      killedByLava: boolean;
      lavaExecution: boolean;
      aliveCount: number;
    }
  | {
      type: 'round_ended';
      rankingIds: string[];
    };

export interface MatchSimulationOptions {
  participants: SimWizardParticipantConfig[];
  environment: SimEnvironment;
  rng?: () => number;
  emitEvents?: boolean;
  /** Live player mode ends round immediately when human player dies OR <= 1 survivor remains. */
  stopWhenPlayerDies?: boolean;
}

/* ============================================================================
 * Pure Headless Combat Simulation Engine (Single Source of Truth)
 * ========================================================================== */

export class MatchSimulation {
  public readonly wizards: SimWizardState[] = [];
  public readonly wizardById = new Map<string, SimWizardState>();
  public readonly shrinkSim = new ShrinkZoneSimulation();
  public readonly projectiles: SimProjectile[] = [];
  public readonly collapses: SimArcaneCollapse[] = [];
  public readonly blizzards: SimBlizzard[] = [];
  public readonly meteors: SimMeteor[] = [];
  public readonly skeletons: SimSkeleton[] = [];
  public readonly cryptSwarms: SimCryptSwarm[] = [];
  public readonly healOrbs: SimHealOrb[] = [];
  public readonly mirrorClones: SimMirrorClone[] = [];

  public elapsed = 0;
  public roundSettled = false;
  public readonly roundElimOrder: string[] = [];
  public readonly lastAttackerByVictim = new Map<string, string>();
  private readonly movement = new Map<string, { x: number; z: number }>();
  private readonly pullingCollapses: BotBlackHoleView[] = [];
  private readonly dangerZones: BotZoneHazardView[] = [];
  private readonly pillarBreakers = new Map<string, string>();

  public hitsDealt = 0;
  public hitsTaken = 0;
  public clashCount = 0;
  public reflectCount = 0;

  private readonly env: SimEnvironment;
  private readonly rng: () => number;
  private readonly emitEventsEnabled: boolean;
  private readonly stopWhenPlayerDies: boolean;

  private uidCounter = 0;
  private burnParticleTimer = 0;
  private warnedShrinkStage = -1;

  constructor(options: MatchSimulationOptions) {
    this.env = options.environment;
    this.rng = options.rng ?? Math.random;
    this.emitEventsEnabled = options.emitEvents ?? true;
    this.stopWhenPlayerDies = options.stopWhenPlayerDies ?? true;

    for (const cfg of options.participants) {
      const w = this.createWizardState(cfg);
      this.wizards.push(w);
      this.wizardById.set(w.id, w);
      this.movement.set(w.id, { x: 0, z: 0 });
    }
  }

  private createWizardState(cfg: SimWizardParticipantConfig): SimWizardState {
    const mods = cfg.economy ? computeDerivedModifiers(cfg.economy) : null;
    const maxHp = mods ? mods.maxHp : COMBAT.WIZARD_MAX_HP;

    let botAI: BotController | null = null;
    let resolvedSlots = [...cfg.slots];

    if (!cfg.isPlayer) {
      botAI = new BotController(cfg.botDifficulty ?? 'medium');
      if (cfg.economy) {
        const owned = getOwnedSkills(cfg.economy);
        const cdMult = mods!.cooldownMult;
        const econRef = cfg.economy;
        botAI.setCustomLoadout(
          owned,
          (skillId) => getScaledSkillCooldown(skillId, getSkillLevel(econRef, skillId), cdMult),
          this.rng,
        );
        resolvedSlots = [...cfg.economy.slots];
      } else if (cfg.randomBotLoadout !== false) {
        botAI.resetWithRandomLoadout(this.rng);
        resolvedSlots = [...botAI.skills];
      } else {
        const owned = resolvedSlots.filter((s): s is SkillId => s !== null);
        botAI.setCustomLoadout(owned.length > 0 ? owned : ['fireball'], null, this.rng);
      }
    }

    const state: SimWizardState = {
      id: cfg.id,
      displayLabel: cfg.displayLabel,
      isPlayer: cfg.isPlayer,
      isEnemy: cfg.isEnemy,
      spawnX: cfg.spawnX,
      spawnZ: cfg.spawnZ,

      hp: maxHp,
      maxHp,
      alive: true,
      deathTime: Infinity,
      facingAngle: Math.atan2(-cfg.spawnX, -cfg.spawnZ),
      inDangerZone: false,

      slots: resolvedSlots,
      slotCooldowns: [0, 0, 0, 0, 0],
      economy: cfg.economy,
      botAI,

      position: new SimVector(cfg.spawnX, 0, cfg.spawnZ),
      prevPosition: new SimVector(cfg.spawnX, 0, cfg.spawnZ),
      inputVelocity: new SimVector(0, 0, 0),
      knockbackVelocity: new SimVector(0, 0, 0),
      finalVelocity: new SimVector(0, 0, 0),
      radius: PHYSICS.WIZARD_RADIUS,
      isKnockedBack: false,
      applySlowAfterKnockback: true,
      slowTimer: 0,
      invulnTimer: 0,
      blinkHasteTimer: 0,
      shieldHp: mods ? mods.roundStartShieldHp : 0,
      shieldTimer: mods && mods.roundStartShieldHp > 0 ? 9999 : 0,
      onIce: false,
      inQuicksand: false,
      inBlackHole: false,
      blackHoleSlow: 0,
      inBlizzard: false,
      blizzardSlow: 0,
      blizzardSlowAccum: 0,
      iceArmorTimer: 0,
      reflectShieldTimer: 0,
      chillStacks: 0,
      chillTimer: 0,
      portalCooldown: 0,

      moveSpeedMult: mods ? mods.moveSpeedMult : 1.0,
      iceTurnMult: mods ? mods.iceTurnMult : 1.0,
      incomingKbMult: mods ? mods.incomingKbMult : 1.0,
      postKbSlowDurationMult: mods ? mods.postKbSlowDurationMult : 1.0,
      lavaDamageMult: mods ? mods.lavaDamageMult : 1.0,
      outgoingKbMult: mods ? mods.outgoingKbMult : 1.0,
      siphonHeal: mods ? mods.siphonHeal : 0,
      siphonCooldown: 0,
      consumableReady: cfg.economy ? cfg.economy.consumable : null,
      consumableUsed: null,
      frenzyScrollTimer: 0,
      flamewalkTimer: 0,
      flamewalkHealRemaining: 0,
      flashScrollTimer: 0,

      lastKnockedById: null,
      lastKnockedTimer: 0,
      damageDealt: 0,
      indirectDmgDealt: 0,
      lavaDmgTaken: 0,
      kills: 0,
      directKills: 0,
      lavaExecutions: 0,
      diedToLava: false,

      facePoint(x: number, z: number): void {
        const dx = x - this.position.x;
        const dz = z - this.position.z;
        if (dx * dx + dz * dz > 1e-6) {
          this.facingAngle = Math.atan2(dx, dz);
        }
      },
    };

    return state;
  }

  public findActiveSwapOrb(ownerId: string): SimProjectile | null {
    for (const fb of this.projectiles) {
      if (fb.alive && fb.kind === 'swap_orb' && fb.ownerId === ownerId) {
        return fb;
      }
    }
    return null;
  }

  public hasActiveSwapOrb(ownerId: string): boolean {
    return this.findActiveSwapOrb(ownerId) !== null;
  }

  private resolveSwapMissTeleport(
    caster: SimWizardState,
    destX: number,
    destZ: number,
    obstacles: SimObstacle[],
    emit: (ev: CombatEvent) => void,
  ): void {
    this.teleportWizardSafely(caster, destX, destZ, obstacles, true, emit);
    const swapLv = caster.economy ? getSkillLevel(caster.economy, 'swap') : 1;
    const missShieldHp = getSwapMissShieldHp(swapLv);
    if (missShieldHp > 0 && COMBAT.SWAP_MISS_SHIELD_DURATION > 0) {
      this.grantShield(caster, missShieldHp, COMBAT.SWAP_MISS_SHIELD_DURATION);
    }
  }

  private tryRecastSwapOrb(
    caster: SimWizardState,
    obstacles: SimObstacle[],
    emit: (ev: CombatEvent) => void,
  ): boolean {
    const activeOrb = this.findActiveSwapOrb(caster.id);
    if (!activeOrb || activeOrb.age < COMBAT.SWAP_RECAST_MIN_AGE_SEC) return false;
    activeOrb.alive = false;
    this.resolveSwapMissTeleport(caster, activeOrb.position.x, activeOrb.position.z, obstacles, emit);
    return true;
  }

  public setBotDifficulty(diff: BotDifficulty): void {
    for (const w of this.wizards) {
      w.botAI?.setDifficulty(diff);
    }
  }

  public getSkillScalingFor(caster: SimWizardState | null, skillId: SkillId): SkillLevelScaling {
    const lv = caster?.economy ? getSkillLevel(caster.economy, skillId) : 1;
    return getSkillLevelScaling(lv);
  }

  public getSkillCooldownFor(caster: SimWizardState, skillId: SkillId): number {
    if (skillId === 'fireball' && caster.frenzyScrollTimer > 0) {
      return ECONOMY.FRENZY_FIREBALL_COOLDOWN;
    }
    if (!caster.economy) return SKILL_CATALOG[skillId].cooldown;
    const lv = getSkillLevel(caster.economy, skillId);
    const mods = computeDerivedModifiers(caster.economy);
    return getScaledSkillCooldown(skillId, lv, mods.cooldownMult);
  }

  public isRoundOver(): boolean {
    if (this.roundSettled) return true;
    const aliveCount = this.wizards.reduce((acc, w) => acc + (w.alive ? 1 : 0), 0);
    if (aliveCount <= 1) return true;
    if (this.stopWhenPlayerDies) {
      const player = this.wizards.find((w) => w.isPlayer);
      if (player && !player.alive) return true;
    }
    return false;
  }

  public getRanking(): SimWizardState[] {
    const aliveSorted = this.wizards.filter((w) => w.alive).sort((a, b) => b.hp - a.hp);
    const eliminatedReverse = [...this.roundElimOrder]
      .reverse()
      .map((id) => this.wizardById.get(id))
      .filter((w): w is SimWizardState => w !== undefined && !w.alive);

    // Fallback in case any dead wizard wasn't in roundElimOrder
    const seen = new Set<string>([...aliveSorted.map((w) => w.id), ...eliminatedReverse.map((w) => w.id)]);
    const remaining = this.wizards
      .filter((w) => !seen.has(w.id))
      .sort((a, b) => b.deathTime - a.deathTime);

    return [...aliveSorted, ...eliminatedReverse, ...remaining];
  }

  public getPlacements(): Map<string, number> {
    const map = new Map<string, number>();
    const ranking = this.getRanking();
    ranking.forEach((w, idx) => map.set(w.id, idx + 1));
    return map;
  }

  public triggerManualShrink(): CombatEvent {
    if (!this.roundSettled) {
      this.shrinkSim.triggerShrink();
    }
    return {
      type: 'shrink_stage',
      stage: this.shrinkSim.stage,
      targetRadius: this.shrinkSim.targetRadius,
      currentRadius: this.shrinkSim.currentRadius,
      continuousMode: this.shrinkSim.continuousMode,
      dps: this.shrinkSim.getDamagePerSecond(),
      manual: true,
    };
  }

  /**
   * Advances combat by one fixed 60Hz tick.
   */
  public step(dt: number, humanInputs?: Map<string, WizardFrameInput>): CombatEvent[] {
    if (this.roundSettled) return [];
    const events: CombatEvent[] = [];
    const emit = (ev: CombatEvent): void => {
      if (this.emitEventsEnabled) events.push(ev);
    };

    const player = this.wizards.find((w) => w.isPlayer) ?? null;
    if (!this.stopWhenPlayerDies || !player || player.alive) {
      this.elapsed += dt;
    }

    // Snapshot positions & tick wizard status timers
    for (const w of this.wizards) {
      w.prevPosition.copy(w.position);
      this.stepWizardStatusTimers(w, dt);
      for (let i = 0; i < w.slotCooldowns.length; i++) {
        if (w.slotCooldowns[i] > 0) {
          w.slotCooldowns[i] = Math.max(0, w.slotCooldowns[i] - dt);
        }
      }
    }
    for (const fb of this.projectiles) {
      fb.prevPosition.x = fb.position.x;
      fb.prevPosition.z = fb.position.z;
    }
    for (const orb of this.healOrbs) {
      orb.prevX = orb.x;
      orb.prevZ = orb.z;
    }

    // 1. Circular lava shrink zone + 3s pre-shrink warning + terrain destruction outside zone
    const shrank = this.shrinkSim.step(dt);
    if (shrank) {
      this.warnedShrinkStage = -1;
      emit({
        type: 'shrink_stage',
        stage: this.shrinkSim.stage,
        targetRadius: this.shrinkSim.targetRadius,
        currentRadius: this.shrinkSim.currentRadius,
        continuousMode: this.shrinkSim.continuousMode,
        dps: this.shrinkSim.getDamagePerSecond(),
        manual: false,
      });
    } else {
      const warnSec = this.shrinkSim.getWarningRemaining();
      if (warnSec > 0 && this.warnedShrinkStage !== this.shrinkSim.stage) {
        this.warnedShrinkStage = this.shrinkSim.stage;
        emit({
          type: 'shrink_warning',
          nextStage: this.shrinkSim.stage + 1,
          nextRadius: this.shrinkSim.getNextShrinkRadius(),
          secondsLeft: warnSec,
        });
      }
    }
    this.env.destroyTerrainOutsideZone?.(this.shrinkSim.currentRadius);

    // 2. Step map hazards (e.g., toppling stone pillars in Map 2)
    if (this.env.stepHazards) {
      const impacts = this.env.stepHazards(dt);
      for (const impact of impacts) {
        this.resolvePillarSlamImpact(impact, emit);
        if (this.roundSettled) return events;
      }
    }

    // 3. Collect human inputs & run Bot AI decisions
    const obstacles = this.env.getObstacles();

    for (const w of this.wizards) {
      if (!w.alive) continue;
      const move = this.movement.get(w.id)!;

      if (w.isPlayer) {
        const inp = humanInputs?.get(w.id);
        if (inp) {
          if (inp.aimX !== undefined && inp.aimZ !== undefined) {
            w.facePoint(inp.aimX, inp.aimZ);
          }
          move.x = inp.moveX;
          move.z = inp.moveZ;
          if (inp.useConsumable) {
            this.activateConsumable(w, obstacles, emit);
          }
          if (inp.casts) {
            for (const req of inp.casts) {
              if (req.slotIndex < 0 || req.slotIndex >= w.slots.length) continue;
              const skillId = w.slots[req.slotIndex];
              if (!skillId) continue;
              // Position Swap recast: pressing Swap again while orb is in flight teleports immediately!
              if (skillId === 'swap' && this.findActiveSwapOrb(w.id)) {
                this.tryRecastSwapOrb(w, obstacles, emit);
                continue;
              }
              if (w.slotCooldowns[req.slotIndex] > 0) continue;
              this.castSkillById(skillId, w, req.targetX, req.targetZ, obstacles, emit);
              w.slotCooldowns[req.slotIndex] = this.getSkillCooldownFor(w, skillId);
            }
          }
        } else {
          move.x = move.z = 0;
        }
      } else if (w.botAI) {
        // Bot Swap Recast: teleport immediately to prevent lava overshoot or complete lava rescue
        const activeSwapOrb = this.findActiveSwapOrb(w.id);
        if (
          activeSwapOrb &&
          activeSwapOrb.age >= COMBAT.SWAP_RECAST_MIN_AGE_SEC &&
          w.botAI.shouldRecastSwap(w, activeSwapOrb, this.shrinkSim.currentRadius, this.wizards)
        ) {
          this.tryRecastSwapOrb(w, obstacles, emit);
        }
        // The bot reads these arrays synchronously. Rebuild per bot because
        // an earlier cast this tick may already have changed the hazards.
        this.pullingCollapses.length = this.dangerZones.length = 0;
        for (const meteor of this.meteors) this.dangerZones.push(meteor);
        for (const collapse of this.collapses) {
          if (!collapse.alive || collapse.ownerId === w.id) continue;
          if (collapse.isPulling) this.pullingCollapses.push(collapse);
          if (!collapse.impacted) this.dangerZones.push(collapse);
        }
        const decision = w.botAI.update(
          w,
          this.wizards,
          this.shrinkSim.currentRadius,
          obstacles,
          this.projectiles,
          this.pullingCollapses,
          this.blizzards,
          this.dangerZones,
          dt,
          this.rng,
        );
        move.x = decision.moveX;
        move.z = decision.moveZ;
        if (decision.useConsumable && w.alive) {
          this.activateConsumable(w, obstacles, emit);
        }
        if (decision.cast && w.alive && w.botAI.hasSkill(decision.cast.skillId)) {
          this.castSkillById(
            decision.cast.skillId,
            w,
            decision.cast.targetX,
            decision.cast.targetZ,
            obstacles,
            emit,
          );
        }
      }
    }

    // 4. Update ice, quicksand, Arcane Collapse & Blizzard surface flags BEFORE physics step
    for (const w of this.wizards) {
      w.onIce = w.alive && this.env.isPointOnIce(w.position.x, w.position.z);
      w.inQuicksand = w.alive && this.env.getQuicksandAt(w.position.x, w.position.z) !== null;
      w.inBlackHole = false;
      w.blackHoleSlow = 0;
    }

    for (const ac of this.collapses) {
      if (!ac.alive || !ac.isPulling) continue;
      for (const w of this.wizards) {
        if (!w.alive || w.id === ac.ownerId) continue;
        if (Math.hypot(ac.x - w.position.x, ac.z - w.position.z) <= ac.pullRadius) {
          w.inBlackHole = true;
          w.blackHoleSlow = Math.max(w.blackHoleSlow, ac.pullSlow);
        }
      }
    }

    for (const w of this.wizards) {
      let insideBlizzard = false;
      if (w.alive) {
        for (const bz of this.blizzards) {
          if (!bz.alive || !bz.active || w.id === bz.ownerId) continue;
          if (Math.hypot(w.position.x - bz.x, w.position.z - bz.z) <= bz.radius) {
            insideBlizzard = true;
            break;
          }
        }
      }
      this.stepBlizzardSlow(w, insideBlizzard, dt);
    }

    // 5. Step decoupled velocity physics for all living wizards
    for (const w of this.wizards) {
      if (!w.alive) continue;
      const mv = this.movement.get(w.id)!;
      stepBodyPhysics(w, mv.x, mv.z, PHYSICS.MOVE_SPEED, dt);
    }

    // 5b. Map 4 Quicksand vortex pull
    for (const w of this.wizards) {
      if (!w.alive || !w.inQuicksand || w.isKnockedBack) continue;
      const qs = this.env.getQuicksandAt(w.position.x, w.position.z);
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

    // 6. Active Meteor Strikes
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.age += dt;
      if (!m.impacted && m.age >= m.delaySec) {
        m.impacted = true;
        m.alive = false;
        const meteorCaster = this.wizardById.get(m.ownerId) ?? null;
        emit({
          type: 'meteor_impact',
          meteorId: m.id,
          x: m.x,
          z: m.z,
          isEnemy: meteorCaster ? meteorCaster.isEnemy : true,
        });

        for (const w of this.wizards) {
          if (!w.alive || w.id === m.ownerId) continue;
          const dx = w.position.x - m.x;
          const dz = w.position.z - m.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= m.radius + w.radius) {
            if (w.invulnTimer > 0) continue;
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            this.applyKnockbackWithEconomy(meteorCaster, w, nx, nz, m.knockback);
            const died = this.applySpellDamageWithEconomy(meteorCaster, w, m.damage, false, emit);
            if (w.iceArmorTimer > 0 && meteorCaster && meteorCaster.alive && meteorCaster.id !== w.id) {
              this.applyChill(meteorCaster, COMBAT.ICE_BOLT_SLOW_DURATION);
            }
            this.recordHitMetric(m.ownerId, w.id, 'meteor', emit);
            if (died && this.handleWizardKilled(w, false, emit)) return events;
          }
        }

        for (const mc of this.mirrorClones) {
          if (!mc.alive || mc.ownerId === m.ownerId) continue;
          if (Math.hypot(mc.x - m.x, mc.z - m.z) <= m.radius + mc.radius) {
            this.damageMirrorClone(mc, emit);
          }
        }

        for (const sk of this.skeletons) {
          if (!sk.alive || sk.summonerId === m.ownerId) continue;
          if (Math.hypot(sk.x - m.x, sk.z - m.z) <= m.radius + sk.radius) {
            this.damageSkeleton(sk, m.damage);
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
            if (destroyed) this.env.onObstacleDestroyed?.(obs);
            emit({ type: 'obstacle_hit', obsKind: obs.kind, x: obs.x, z: obs.z, destroyed });
          }
        }
      }
      if (!m.alive) {
        this.meteors.splice(i, 1);
      }
    }

    // 7. Active Arcane Collapses (pull -> charge -> detonate)
    for (let i = this.collapses.length - 1; i >= 0; i--) {
      const ac = this.collapses[i];
      ac.age += dt;
      const isPulling = ac.alive && !ac.impacted && ac.age < ac.pullDuration;
      (ac as { isPulling: boolean }).isPulling = isPulling;

      if (isPulling) {
        for (const w of this.wizards) {
          if (!w.alive || w.id === ac.ownerId) continue;
          applyGravityPull(w, ac.x, ac.z, ac.pullRadius, ac.pullForce, dt, PHYSICS.ARENA_RADIUS);
        }
      }

      if (!ac.impacted && ac.age >= ac.pullDuration + ac.detonateDelay) {
        ac.impacted = true;
        ac.alive = false;
        (ac as { isPulling: boolean }).isPulling = false;
        emit({ type: 'arcane_collapse_blast', collapseId: ac.id, x: ac.x, z: ac.z });

        const acCaster = this.wizardById.get(ac.ownerId) ?? null;
        for (const w of this.wizards) {
          if (!w.alive || w.id === ac.ownerId) continue;
          const dx = w.position.x - ac.x;
          const dz = w.position.z - ac.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= ac.radius + w.radius) {
            if (w.invulnTimer > 0) continue;
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            this.applyKnockbackWithEconomy(acCaster, w, nx, nz, ac.knockback);
            const died = this.applySpellDamageWithEconomy(acCaster, w, ac.damage, false, emit);
            if (w.iceArmorTimer > 0 && acCaster && acCaster.alive && acCaster.id !== w.id) {
              this.applyChill(acCaster, COMBAT.ICE_BOLT_SLOW_DURATION);
            }
            this.recordHitMetric(ac.ownerId, w.id, 'arcane_collapse', emit);
            if (died && this.handleWizardKilled(w, false, emit)) return events;
          }
        }

        for (const mc of this.mirrorClones) {
          if (!mc.alive || mc.ownerId === ac.ownerId) continue;
          if (Math.hypot(mc.x - ac.x, mc.z - ac.z) <= ac.radius + mc.radius) {
            this.damageMirrorClone(mc, emit);
          }
        }

        for (const sk of this.skeletons) {
          if (!sk.alive || sk.summonerId === ac.ownerId) continue;
          if (Math.hypot(sk.x - ac.x, sk.z - ac.z) <= ac.radius + sk.radius) {
            this.damageSkeleton(sk, ac.damage);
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
            if (destroyed) this.env.onObstacleDestroyed?.(obs);
            emit({ type: 'obstacle_hit', obsKind: obs.kind, x: obs.x, z: obs.z, destroyed });
          }
        }
      }

      if (!ac.alive) {
        this.collapses.splice(i, 1);
      }
    }

    // 8. Active Blizzard storms
    for (let i = this.blizzards.length - 1; i >= 0; i--) {
      const bz = this.blizzards[i];
      bz.age += dt;
      if (!bz.active && bz.age >= bz.delaySec) {
        bz.active = true;
        emit({ type: 'blizzard_activate', blizzardId: bz.id });
      }
      if (bz.age >= bz.delaySec + bz.durationSec) {
        bz.alive = false;
        this.blizzards.splice(i, 1);
        continue;
      }
      if (bz.active) {
        const bzCaster = this.wizardById.get(bz.ownerId) ?? null;
        for (const w of this.wizards) {
          if (!w.alive || w.id === bz.ownerId) continue;
          if (Math.hypot(w.position.x - bz.x, w.position.z - bz.z) <= bz.radius) {
            const died = this.applySpellDamageWithEconomy(bzCaster, w, bz.dps * dt, true, emit);
            if (w.iceArmorTimer > 0 && bzCaster && bzCaster.alive && bzCaster.id !== w.id) {
              bzCaster.chillStacks = Math.max(1, bzCaster.chillStacks);
              bzCaster.chillTimer = Math.max(bzCaster.chillTimer, 0.5);
            }
            if (died && this.handleWizardKilled(w, false, emit)) return events;
          }
        }
        for (const sk of this.skeletons) {
          if (!sk.alive || sk.summonerId === bz.ownerId) continue;
          if (Math.hypot(sk.x - bz.x, sk.z - bz.z) <= bz.radius) {
            this.damageSkeleton(sk, bz.dps * dt);
          }
        }
        for (const mc of this.mirrorClones) {
          if (!mc.alive || mc.ownerId === bz.ownerId || mc.blizzardHitCooldown > 0) continue;
          if (Math.hypot(mc.x - bz.x, mc.z - bz.z) <= bz.radius) {
            mc.blizzardHitCooldown = 0.5;
            this.damageMirrorClone(mc, emit);
          }
        }
      }
    }

    // 9. Summoned Skeletons
    for (let i = this.skeletons.length - 1; i >= 0; i--) {
      const sk = this.skeletons[i];
      sk.hitFlashSignal = false;
      if (this.shrinkSim.isOutside(sk.x, sk.z)) {
        this.damageSkeleton(sk, this.shrinkSim.getDamagePerSecond() * dt);
      }
      sk.age += dt;
      if (sk.age >= sk.duration) {
        sk.alive = false;
      }
      if (sk.alive) {
        const nearest = this.findNearestEnemy(sk.summonerId, sk.x, sk.z);
        if (nearest) {
          sk.facingAngle = Math.atan2(nearest.position.x - sk.x, nearest.position.z - sk.z);
        }
        if (sk.role === 'mage') {
          sk.fireTimer -= dt;
          if (sk.fireTimer <= 0) {
            sk.fireTimer = sk.fireInterval;
            if (nearest) {
              const spread =
                ((this.rng() * 2 - 1) * COMBAT.SKELETON_AIM_SPREAD_DEG * Math.PI) / 180;
              const angle = sk.facingAngle + spread;
              const kind: 'fireball' | 'ice_bolt' =
                this.rng() < COMBAT.SKELETON_ICE_BOLT_CHANCE ? 'ice_bolt' : 'fireball';
              this.spawnSkeletonProjectile(sk, Math.sin(angle), Math.cos(angle), kind, emit);
            }
          }
        }
      }
      if (!sk.alive) {
        emit({ type: 'skeleton_death', x: sk.x, z: sk.z, isEnemy: sk.isEnemy });
        this.skeletons.splice(i, 1);
      }
    }

    // 9b. Mirror Clones lifetime & cleanup
    for (let i = this.mirrorClones.length - 1; i >= 0; i--) {
      const mc = this.mirrorClones[i];
      if (!mc.alive) {
        this.mirrorClones.splice(i, 1);
        continue;
      }
      mc.age += dt;
      if (mc.blizzardHitCooldown > 0) {
        mc.blizzardHitCooldown = Math.max(0, mc.blizzardHitCooldown - dt);
      }
      const owner = this.wizardById.get(mc.ownerId);
      if (!owner || !owner.alive || mc.age >= mc.maxLifetime) {
        this.shatterMirrorClone(mc, 'expired', emit);
        this.mirrorClones.splice(i, 1);
      }
    }

    // 10. Crypt Swarm cone waves
    for (let i = this.cryptSwarms.length - 1; i >= 0; i--) {
      const sw = this.cryptSwarms[i];
      sw.traveled += sw.speed * dt;
      if (sw.traveled >= sw.maxRange) {
        sw.alive = false;
        this.cryptSwarms.splice(i, 1);
        continue;
      }

      for (const w of this.wizards) {
        if (!w.alive || w.id === sw.ownerId) continue;
        if (this.swarmHitsTarget(sw, w.id, w.position.x, w.position.z, w.radius)) {
          sw.hitTargetIds.add(w.id);

          if (w.reflectShieldTimer > 0) {
            const revDmg = Math.round(sw.damage * COMBAT.REFLECT_DAMAGE_MULTIPLIER * 100) / 100;
            this.cryptSwarms.push({
              id: `swarm-${++this.uidCounter}`,
              ownerId: w.id,
              isEnemy: w.isEnemy,
              originX: w.position.x,
              originZ: w.position.z,
              dirX: -sw.dirX,
              dirZ: -sw.dirZ,
              speed: sw.speed * COMBAT.REFLECT_SPEED_MULTIPLIER,
              maxRange: COMBAT.CRYPT_SWARM_RANGE,
              damage: revDmg,
              halfAngleRad: COMBAT.CRYPT_SWARM_HALF_ANGLE_RAD,
              traveled: 0,
              alive: true,
              hitTargetIds: new Set<string>(),
            });
            this.reflectCount += 1;
            emit({
              type: 'reflect_parry',
              wizardId: w.id,
              x: w.position.x,
              z: w.position.z,
              dirX: -sw.dirX,
              dirZ: -sw.dirZ,
              reflectedDamage: revDmg,
              isSwarm: true,
            });
            continue;
          }

          const swCaster = this.wizardById.get(sw.ownerId) ?? null;
          if (w.invulnTimer > 0) continue;
          if (COMBAT.CRYPT_SWARM_KNOCKBACK > 0) {
            this.applyKnockbackWithEconomy(
              swCaster,
              w,
              sw.dirX,
              sw.dirZ,
              COMBAT.CRYPT_SWARM_KNOCKBACK,
              false,
            );
          }
          const died = this.applySpellDamageWithEconomy(swCaster, w, sw.damage, false, emit);
          if (w.iceArmorTimer > 0 && swCaster && swCaster.alive && swCaster.id !== w.id) {
            this.applyChill(swCaster, COMBAT.ICE_BOLT_SLOW_DURATION);
          }
          this.recordHitMetric(sw.ownerId, w.id, 'crypt_swarm', emit);
          emit({ type: 'crypt_swarm_hit', x: w.position.x, z: w.position.z, isEnemy: sw.isEnemy });
          if (died && this.handleWizardKilled(w, false, emit)) return events;
        }
      }

      for (const sk of this.skeletons) {
        if (!sk.alive || sk.summonerId === sw.ownerId) continue;
        if (this.swarmHitsTarget(sw, sk.id, sk.x, sk.z, sk.radius)) {
          sw.hitTargetIds.add(sk.id);
          this.damageSkeleton(sk, sw.damage);
        }
      }

      for (const mc of this.mirrorClones) {
        if (!mc.alive || mc.ownerId === sw.ownerId) continue;
        if (this.swarmHitsTarget(sw, mc.id, mc.x, mc.z, mc.radius)) {
          sw.hitTargetIds.add(mc.id);
          this.damageMirrorClone(mc, emit);
        }
      }
    }

    // 11. Solid non-pushing wizard-obstacle & wizard-wizard collisions
    for (let pass = 0; pass < 2; pass++) {
      for (const w of this.wizards) {
        if (!w.alive) continue;
        for (const obs of obstacles) {
          if (!obs.alive) continue;
          resolveWizardObstacleCollision(w, obs, PHYSICS.ARENA_RADIUS);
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

    // 11b. Map 5 Arcane Portals (wizards)
    const portalPairs = this.env.getPortalPairs();
    if (portalPairs.length > 0) {
      for (const w of this.wizards) {
        if (!w.alive || w.portalCooldown > 0) continue;
        for (const pair of portalPairs) {
          if (!pair.alive) continue;
          const dest = pair.getDestinationForPoint(w.position.x, w.position.z, 0);
          if (dest) {
            w.portalCooldown = MAP5_ARCANE.PORTAL_WIZARD_COOLDOWN;
            this.teleportWizardSafely(w, dest.toX, dest.toZ, obstacles, false, emit);
            emit({
              type: 'portal_warp',
              entityKind: 'wizard',
              fromX: dest.fromX,
              fromZ: dest.fromZ,
              toX: dest.toX,
              toZ: dest.toZ,
              colorHex: pair.colorHex,
            });
            break;
          }
        }
      }
    }

    // 12. Outside circular lava shrink-zone DPS + ambient lava embers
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
        if (w.flamewalkTimer > 0) {
          if (w.flamewalkHealRemaining > 0) {
            const healed = this.healWizard(w, Math.min(zoneDps * dt, w.flamewalkHealRemaining));
            w.flamewalkHealRemaining = Math.max(0, w.flamewalkHealRemaining - healed);
          }
        } else {
          const prevHp = w.hp;
          const died = this.applyRawDamage(w, zoneDps * dt * w.lavaDamageMult, emit);
          const actualBurn = Math.max(0, prevHp - w.hp);
          w.lavaDmgTaken += actualBurn;
          if (actualBurn > 0) {
            const creditId =
              (w.lastKnockedById && w.lastKnockedById !== w.id ? w.lastKnockedById : null) ??
              this.lastAttackerByVictim.get(w.id) ??
              null;
            if (creditId && creditId !== w.id) {
              const cred = this.wizardById.get(creditId);
              if (cred) cred.indirectDmgDealt += actualBurn;
            }
          }
          if (emitBurn) {
            emit({ type: 'wizard_burn', wizardId: w.id, x: w.position.x, z: w.position.z });
          }
          if (died) {
            w.diedToLava = true;
            if (this.handleWizardKilled(w, true, emit)) return events;
          }
        }
      }
    }

    // 13. Homing steering, Skeleton Warrior 1-cell projectile attraction & projectile movement
    for (const fb of this.projectiles) {
      if (fb.alive && fb.kind === 'homing_bolt') {
        const target = this.findNearestEnemy(fb.ownerId, fb.position.x, fb.position.z);
        if (target) {
          this.steerHomingProjectile(fb, target.position.x, target.position.z, obstacles, dt);
        }
      }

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
          const ar = sk.attractRadius + fb.radius;
          const dx = fb.position.x - sk.x;
          const dz = fb.position.z - sk.z;
          if (dx * dx + dz * dz <= ar * ar) {
            this.attractProjectileToward(fb, sk.x, sk.z, dt);
            break;
          }
        }
      }

      this.stepProjectilePhysics(fb, dt);

      // Death Coil 2nd stage redirect
      if (
        fb.alive &&
        fb.kind === 'death_coil' &&
        !fb.deathCoilRedirected &&
        fb.traveledDistance >= COMBAT.DEATH_COIL_TURN_DISTANCE
      ) {
        const target = this.findNearestEnemy(fb.ownerId, fb.position.x, fb.position.z);
        fb.deathCoilRedirected = true;
        fb.postTurnTraveled = 0;
        if (target) {
          const dx = target.position.x - fb.position.x;
          const dz = target.position.z - fb.position.z;
          const d = Math.hypot(dx, dz);
          if (d > 1e-4) {
            fb.direction.x = dx / d;
            fb.direction.z = dz / d;
          }
        }
        fb.speed = COMBAT.DEATH_COIL_TURNED_SPEED;
        emit({ type: 'death_coil_redirect', projectileId: fb.id, x: fb.position.x, z: fb.position.z });
      }

      // Map 5 Arcane Portals (projectiles)
      if (fb.alive && portalPairs.length > 0) {
        for (const pair of portalPairs) {
          if (!pair.alive || fb.teleportedPortalPairs.has(pair.pairIndex)) continue;
          const dest = pair.getDestinationForPoint(fb.position.x, fb.position.z, fb.radius);
          if (dest) {
            fb.teleportedPortalPairs.add(pair.pairIndex);
            const exitOffset = pair.radius * 0.45;
            fb.position.x = dest.toX + fb.direction.x * exitOffset;
            fb.position.z = dest.toZ + fb.direction.z * exitOffset;
            fb.prevPosition.x = fb.position.x;
            fb.prevPosition.z = fb.position.z;
            emit({
              type: 'portal_warp',
              entityKind: 'projectile',
              fromX: dest.fromX,
              fromZ: dest.fromZ,
              toX: fb.position.x,
              toZ: fb.position.z,
              colorHex: pair.colorHex,
            });
            break;
          }
        }
      }

      // Ricochet Bolt: first circular arena boundary bounce
      if (
        fb.alive &&
        fb.kind === 'ricochet' &&
        !fb.boundaryBounceUsed &&
        fb.bouncesRemaining > 0 &&
        Math.hypot(fb.position.x, fb.position.z) >= PHYSICS.ARENA_RADIUS - fb.radius
      ) {
        if (this.bounceProjectileOffArenaBoundary(fb)) {
          emit({ type: 'ricochet_bounce', projectileId: fb.id, x: fb.position.x, z: fb.position.z });
          continue;
        }
      }

      const outOfBounds = isPointOutsideArena(fb.position.x, fb.position.z, 0.4, PHYSICS.ARENA_RADIUS);
      if (fb.alive && (fb.reachedMaxDistance || outOfBounds)) {
        if (fb.kind === 'swap_orb') {
          fb.alive = false;
          const caster = this.wizardById.get(fb.ownerId) ?? null;
          if (caster && caster.alive) {
            this.resolveSwapMissTeleport(caster, fb.position.x, fb.position.z, obstacles, emit);
          }
          continue;
        }
        if (fb.kind === 'blackhole_orb') {
          fb.alive = false;
          this.spawnArcaneCollapse(fb.ownerId, fb.position.x, fb.position.z, emit);
          continue;
        }
        fb.alive = false;
        emit({
          type: 'projectile_impact',
          projectileId: fb.id,
          kind: fb.kind,
          x: fb.position.x,
          z: fb.position.z,
          isEnemy: fb.isEnemy,
          playSound: false,
        });
      }
    }

    // 14. Projectile-vs-Projectile mid-air collisions
    for (let i = 0; i < this.projectiles.length; i++) {
      const a = this.projectiles[i];
      if (!a.alive || a.immuneToProjectileClash) continue;
      for (let j = i + 1; j < this.projectiles.length; j++) {
        const b = this.projectiles[j];
        if (!b.alive || b.immuneToProjectileClash) continue;
        if (a.volleyId === b.volleyId) continue;
        if ((a.friendlyOwnerId ?? a.ownerId) === (b.friendlyOwnerId ?? b.ownerId)) continue;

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
          const mx = (a.position.x + b.position.x) * 0.5;
          const mz = (a.position.z + b.position.z) * 0.5;

          if (a.kind === 'blackhole_orb' || b.kind === 'blackhole_orb') {
            const bhOrb = a.kind === 'blackhole_orb' ? a : b;
            const other = a.kind === 'blackhole_orb' ? b : a;
            bhOrb.alive = false;
            other.alive = false;
            this.clashCount += 1;
            emit({ type: 'projectile_clash', x: mx, z: mz, isBlackHoleClash: true });
            this.spawnArcaneCollapse(bhOrb.ownerId, mx, mz, emit);
            break;
          }

          if (a.cannotBeCancelledByNormal && !b.cannotBeCancelledByNormal) {
            b.alive = false;
            if (a.kind === 'giant_fireball') {
              a.damage = Math.max(0, a.damage - COMBAT.GIANT_FIREBALL_ABSORB_DAMAGE_DECAY);
              a.knockbackForce = Math.max(
                0,
                a.knockbackForce - COMBAT.GIANT_FIREBALL_ABSORB_KB_DECAY,
              );
            }
            emit({
              type: 'projectile_impact',
              projectileId: b.id,
              kind: b.kind,
              x: b.position.x,
              z: b.position.z,
              isEnemy: b.isEnemy,
              playSound: true,
            });
            continue;
          } else if (b.cannotBeCancelledByNormal && !a.cannotBeCancelledByNormal) {
            a.alive = false;
            if (b.kind === 'giant_fireball') {
              b.damage = Math.max(0, b.damage - COMBAT.GIANT_FIREBALL_ABSORB_DAMAGE_DECAY);
              b.knockbackForce = Math.max(
                0,
                b.knockbackForce - COMBAT.GIANT_FIREBALL_ABSORB_KB_DECAY,
              );
            }
            emit({
              type: 'projectile_impact',
              projectileId: a.id,
              kind: a.kind,
              x: a.position.x,
              z: a.position.z,
              isEnemy: a.isEnemy,
              playSound: true,
            });
            break;
          } else {
            a.alive = false;
            b.alive = false;
            this.clashCount += 1;
            emit({ type: 'projectile_clash', x: mx, z: mz, isBlackHoleClash: false });
            break;
          }
        }
      }
    }

    // 15. Projectile-vs-Terrain
    for (const fb of this.projectiles) {
      if (!fb.alive || fb.ignoresTerrain) continue;
      for (const obs of obstacles) {
        if (!obs.alive) continue;
        if (fb.lastBounceId === obs.id && fb.bounceIgnoreTicks > 0) continue;

        if (
          checkCircleCollision(fb.position.x, fb.position.z, fb.radius, obs.x, obs.z, obs.radius)
        ) {
          if (fb.kind === 'swap_orb') {
            fb.alive = false;
            const caster = this.wizardById.get(fb.ownerId) ?? null;
            if (caster && caster.alive) {
              const oldCasterX = caster.position.x;
              const oldCasterZ = caster.position.z;
              const oldObsX = obs.x;
              const oldObsZ = obs.z;

              obs.setPosition(oldCasterX, oldCasterZ);
              caster.position.set(oldObsX, 0, oldObsZ);
              clampBodyToArena(caster, PHYSICS.ARENA_RADIUS);
              caster.prevPosition.copy(caster.position);

              emit({
                type: 'swap_tether',
                casterId: caster.id,
                fromX: oldCasterX,
                fromZ: oldCasterZ,
                toX: oldObsX,
                toZ: oldObsZ,
                targetKind: 'obstacle',
                damage: 0,
                obsKind: obs.kind,
              });
            }
            break;
          }

          if (fb.kind === 'blackhole_orb') {
            fb.alive = false;
            this.spawnArcaneCollapse(fb.ownerId, fb.position.x, fb.position.z, emit);
            break;
          }

          if (fb.kind === 'homing_bolt') {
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
            this.applyProjectileBounce(fb, obs.x, obs.z, obs.radius, obs.id);
            emit({
              type: 'ricochet_bounce',
              projectileId: fb.id,
              x: fb.position.x,
              z: fb.position.z,
            });
            break;
          }

          fb.alive = false;
          const destroyed = obs.takeDamage(fb.terrainDamage, fb.direction.x, fb.direction.z);
          emit({
            type: 'projectile_impact',
            projectileId: fb.id,
            kind: fb.kind,
            x: fb.position.x,
            z: fb.position.z,
            isEnemy: fb.isEnemy,
            playSound: true,
          });

          if (destroyed) {
            if (obs.kind === 'stone_pillar') {
              this.pillarBreakers.set(obs.id, fb.friendlyOwnerId ?? fb.ownerId);
            }
            this.env.onObstacleDestroyed?.(obs);
          }

          emit({ type: 'obstacle_hit', obsKind: obs.kind, x: obs.x, z: obs.z, destroyed });

          if (obs.kind === 'arcane_crystal' && destroyed) {
            const crystalBreakerId = fb.friendlyOwnerId ?? fb.ownerId;
            emit({ type: 'arcane_crystal_blast', x: obs.x, z: obs.z });
            for (const w of this.wizards) {
              if (!w.alive) continue;
              const dx = w.position.x - obs.x;
              const dz = w.position.z - obs.z;
              const dist = Math.hypot(dx, dz);
              if (dist <= MAP5_ARCANE.CRYSTAL_BLAST_RADIUS + w.radius) {
                const nx = dist > 1e-4 ? dx / dist : 1;
                const nz = dist > 1e-4 ? dz / dist : 0;
                this.applyAttributedKnockback(crystalBreakerId, w, nx, nz, MAP5_ARCANE.CRYSTAL_BLAST_KNOCKBACK);
                const prevHp = w.hp;
                const died = this.applySpellDamageRaw(w, MAP5_ARCANE.CRYSTAL_BLAST_DAMAGE, emit);
                const actualLoss = Math.max(0, prevHp - w.hp);
                if (actualLoss > 0 && crystalBreakerId && crystalBreakerId !== w.id) {
                  const cred = this.wizardById.get(crystalBreakerId);
                  if (cred) cred.indirectDmgDealt += actualLoss;
                  this.lastAttackerByVictim.set(w.id, crystalBreakerId);
                }
                emit({ type: 'wizard_hit', wizardId: w.id, attackerId: crystalBreakerId, kind: 'crystal' });
                if (died && this.handleWizardKilled(w, false, emit)) return events;
              }
            }
          }
          break;
        }
      }
    }

    // 16. Projectile-vs-Skeleton Units
    for (const fb of this.projectiles) {
      if (!fb.alive) continue;
      for (const sk of this.skeletons) {
        if (!sk.alive) continue;
        if (
          fb.ownerId === sk.id ||
          fb.ownerId === sk.summonerId ||
          fb.friendlyOwnerId === sk.summonerId
        ) {
          continue;
        }
        if (fb.lastBounceId === sk.id && fb.bounceIgnoreTicks > 0) continue;

        if (checkCircleCollision(fb.position.x, fb.position.z, fb.radius, sk.x, sk.z, sk.radius)) {
          if (fb.kind === 'swap_orb') {
            fb.alive = false;
            const caster = this.wizardById.get(fb.ownerId) ?? null;
            if (caster && caster.alive) {
              const cx = caster.position.x;
              const cz = caster.position.z;
              const sx = sk.x;
              const sz = sk.z;
              sk.x = cx;
              sk.z = cz;
              caster.position.set(sx, 0, sz);
              clampBodyToArena(caster, PHYSICS.ARENA_RADIUS);
              caster.prevPosition.copy(caster.position);
              emit({
                type: 'swap_tether',
                casterId: caster.id,
                fromX: cx,
                fromZ: cz,
                toX: sx,
                toZ: sz,
                targetKind: 'skeleton',
                damage: 0,
              });
            }
            break;
          }

          this.damageSkeleton(sk, Math.max(1, fb.damage));
          if (fb.kind === 'blackhole_orb') {
            fb.alive = false;
            this.spawnArcaneCollapse(fb.ownerId, sk.x, sk.z, emit);
          } else if (fb.kind !== 'ricochet') {
            fb.alive = false;
            emit({
              type: 'projectile_impact',
              projectileId: fb.id,
              kind: fb.kind,
              x: fb.position.x,
              z: fb.position.z,
              isEnemy: fb.isEnemy,
              playSound: true,
            });
          } else {
            this.applyProjectileBounce(fb, sk.x, sk.z, sk.radius, sk.id);
            emit({
              type: 'ricochet_bounce',
              projectileId: fb.id,
              x: fb.position.x,
              z: fb.position.z,
            });
          }
          break;
        }
      }
    }

    // 16b. Projectile-vs-Mirror Clones (consumes 1 shared charge & absorbs projectile)
    for (const fb of this.projectiles) {
      if (!fb.alive) continue;
      for (const mc of this.mirrorClones) {
        if (!mc.alive) continue;
        if (fb.ownerId === mc.id || fb.ownerId === mc.ownerId || fb.friendlyOwnerId === mc.ownerId) {
          continue;
        }
        if (fb.lastBounceId === mc.id && fb.bounceIgnoreTicks > 0) continue;

        if (checkCircleCollision(fb.position.x, fb.position.z, fb.radius, mc.x, mc.z, mc.radius)) {
          this.damageMirrorClone(mc, emit);
          if (fb.kind === 'blackhole_orb') {
            fb.alive = false;
            this.spawnArcaneCollapse(fb.ownerId, mc.x, mc.z, emit);
          } else if (fb.kind === 'ricochet') {
            this.applyProjectileBounce(fb, mc.x, mc.z, mc.radius, mc.id);
            emit({
              type: 'ricochet_bounce',
              projectileId: fb.id,
              x: fb.position.x,
              z: fb.position.z,
            });
          } else {
            fb.alive = false;
            emit({
              type: 'projectile_impact',
              projectileId: fb.id,
              kind: fb.kind,
              x: fb.position.x,
              z: fb.position.z,
              isEnemy: fb.isEnemy,
              playSound: true,
            });
          }
          break;
        }
      }
    }

    // 17. Projectile-vs-Wizard
    for (const fb of this.projectiles) {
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
          // Spell Reflect interception
          if (wizard.reflectShieldTimer > 0) {
            this.reflectProjectile(fb, wizard);
            this.reflectCount += 1;
            emit({
              type: 'reflect_parry',
              wizardId: wizard.id,
              projectileId: fb.id,
              x: fb.position.x,
              z: fb.position.z,
              dirX: fb.direction.x,
              dirZ: fb.direction.z,
              reflectedDamage: fb.damage,
              isSwarm: false,
            });
            break;
          }

          // Flash Scroll interception: blocks next projectile attack + 0.3s invulnerability
          if (wizard.flashScrollTimer > 0) {
            wizard.flashScrollTimer = 0;
            wizard.invulnTimer = Math.max(wizard.invulnTimer, ECONOMY.FLASH_SCROLL_INVULN_SEC);
            fb.alive = false;
            emit({
              type: 'flash_block',
              wizardId: wizard.id,
              displayLabel: wizard.displayLabel,
              x: wizard.position.x,
              z: wizard.position.z,
            });
            break;
          }

          // Active invulnerability ignores projectile hits/knockback/swap completely
          if (wizard.invulnTimer > 0) {
            continue;
          }

          if (fb.kind === 'swap_orb') {
            fb.alive = false;
            const caster = this.wizardById.get(fb.ownerId) ?? null;
            if (caster && caster.alive) {
              const cx = caster.position.x;
              const cz = caster.position.z;
              const wx = wizard.position.x;
              const wz = wizard.position.z;

              caster.position.set(wx, 0, wz);
              caster.prevPosition.copy(caster.position);
              wizard.position.set(cx, 0, cz);
              wizard.prevPosition.copy(wizard.position);

              wizard.lastKnockedById = caster.id;
              wizard.lastKnockedTimer = ECONOMY.LAVA_EXECUTION_WINDOW_SEC;
              const swapDmg = fb.damage > 0 ? fb.damage : COMBAT.SWAP_HIT_DAMAGE;
              const before = wizard.hp;
              const died = swapDmg > 0 && this.applySpellDamageWithEconomy(caster, wizard, swapDmg, false, emit);
              if (swapDmg > 0) {
                if (wizard.iceArmorTimer > 0) {
                  this.applyChill(caster, COMBAT.ICE_BOLT_SLOW_DURATION);
                }
              }
              this.recordHitMetric(caster.id, wizard.id, 'swap_orb', emit);
              emit({
                type: 'swap_tether',
                casterId: caster.id,
                fromX: cx,
                fromZ: cz,
                toX: wx,
                toZ: wz,
                targetKind: 'wizard',
                targetId: wizard.id,
                damage: before - wizard.hp,
              });
              if (died && this.handleWizardKilled(wizard, false, emit)) return events;
            }
            break;
          }

          if (fb.kind === 'blackhole_orb') {
            fb.alive = false;
            this.spawnArcaneCollapse(fb.ownerId, wizard.position.x, wizard.position.z, emit);
            break;
          }

          const hitDirX = fb.direction.x;
          const hitDirZ = fb.direction.z;
          const dmg = fb.damage;
          const fbAttacker = this.wizardById.get(fb.friendlyOwnerId ?? fb.ownerId) ?? null;

          if (fb.knockbackForce > 0) {
            this.applyKnockbackWithEconomy(fbAttacker, wizard, hitDirX, hitDirZ, fb.knockbackForce);
          }
          const died = this.applySpellDamageWithEconomy(fbAttacker, wizard, dmg, false, emit);
          if (
            wizard.iceArmorTimer > 0 &&
            dmg > 0 &&
            fbAttacker &&
            fbAttacker.alive &&
            fbAttacker.id !== wizard.id
          ) {
            this.applyChill(fbAttacker, COMBAT.ICE_BOLT_SLOW_DURATION);
          }
          if (fb.appliesChill && wizard.alive) {
            this.applyChill(wizard, COMBAT.ICE_BOLT_SLOW_DURATION);
          }

          if (fb.healOnHit > 0) {
            const caster = this.wizardById.get(fb.ownerId) ?? null;
            if (caster && caster.alive) {
              this.healOrbs.push({
                id: `heal-${++this.uidCounter}`,
                targetWizardId: caster.id,
                healAmount: fb.healOnHit,
                x: wizard.position.x,
                z: wizard.position.z,
                prevX: wizard.position.x,
                prevZ: wizard.position.z,
                age: 0,
                alive: true,
              });
            }
          }

          this.recordHitMetric(fb.friendlyOwnerId ?? fb.ownerId, wizard.id, fb.kind, emit);

          if (fb.kind === 'ricochet') {
            this.applyProjectileBounce(fb, wizard.position.x, wizard.position.z, wizard.radius, wizard.id);
            emit({
              type: 'ricochet_bounce',
              projectileId: fb.id,
              x: fb.position.x,
              z: fb.position.z,
            });
          } else {
            fb.alive = false;
            emit({
              type: 'projectile_impact',
              projectileId: fb.id,
              kind: fb.kind,
              x: fb.position.x,
              z: fb.position.z,
              isEnemy: fb.isEnemy,
              playSound: true,
            });
          }
          if (died && this.handleWizardKilled(wizard, false, emit)) return events;
          break;
        }
      }
    }

    // 18. Purge destroyed projectiles & mirror clones, step returning Death Coil Soul Heal Orbs
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      if (!this.projectiles[i].alive) {
        this.projectiles.splice(i, 1);
      }
    }
    for (let i = this.mirrorClones.length - 1; i >= 0; i--) {
      if (!this.mirrorClones[i].alive) {
        this.mirrorClones.splice(i, 1);
      }
    }

    for (let i = this.healOrbs.length - 1; i >= 0; i--) {
      const orb = this.healOrbs[i];
      orb.age += dt;
      const caster = this.wizardById.get(orb.targetWizardId) ?? null;
      if (!caster || !caster.alive || orb.age >= 6.0) {
        orb.alive = false;
        this.healOrbs.splice(i, 1);
        continue;
      }
      const dx = caster.position.x - orb.x;
      const dz = caster.position.z - orb.z;
      const dist = Math.hypot(dx, dz);
      const stepDist = COMBAT.DEATH_COIL_HEAL_RETURN_SPEED * dt;
      if (dist <= caster.radius + 0.3 || stepDist >= dist) {
        orb.x = caster.position.x;
        orb.z = caster.position.z;
        orb.alive = false;
        const healed = this.healWizard(caster, orb.healAmount);
        if (healed > 0) {
          emit({
            type: 'heal_orb_arrived',
            wizardId: caster.id,
            x: caster.position.x,
            z: caster.position.z,
            healed,
          });
        }
        this.healOrbs.splice(i, 1);
      } else {
        orb.x += (dx / dist) * stepDist;
        orb.z += (dz / dist) * stepDist;
      }
    }

    return events;
  }

  /* ============================================================================
   * Internal Combat Helpers
   * ========================================================================== */

  private stepWizardStatusTimers(w: SimWizardState, dt: number): void {
    if (w.reflectShieldTimer > 0) w.reflectShieldTimer = Math.max(0, w.reflectShieldTimer - dt);
    if (w.invulnTimer > 0) w.invulnTimer = Math.max(0, w.invulnTimer - dt);
    if (w.blinkHasteTimer > 0) w.blinkHasteTimer = Math.max(0, w.blinkHasteTimer - dt);
    if (w.portalCooldown > 0) w.portalCooldown = Math.max(0, w.portalCooldown - dt);
    if (w.frenzyScrollTimer > 0) w.frenzyScrollTimer = Math.max(0, w.frenzyScrollTimer - dt);
    if (w.flamewalkTimer > 0) {
      w.flamewalkTimer = Math.max(0, w.flamewalkTimer - dt);
      if (w.flamewalkTimer === 0) w.flamewalkHealRemaining = 0;
    }
    if (w.flashScrollTimer > 0) w.flashScrollTimer = Math.max(0, w.flashScrollTimer - dt);
    if (w.siphonCooldown > 0) w.siphonCooldown = Math.max(0, w.siphonCooldown - dt);
    if (w.lastKnockedTimer > 0) {
      w.lastKnockedTimer = Math.max(0, w.lastKnockedTimer - dt);
      if (w.lastKnockedTimer === 0) w.lastKnockedById = null;
    }
    if (w.shieldTimer > 0) {
      w.shieldTimer = Math.max(0, w.shieldTimer - dt);
      if (w.shieldTimer === 0) w.shieldHp = 0;
    }
    if (w.iceArmorTimer > 0) w.iceArmorTimer = Math.max(0, w.iceArmorTimer - dt);
    if (w.chillTimer > 0) {
      w.chillTimer = Math.max(0, w.chillTimer - dt);
      if (w.chillTimer === 0) w.chillStacks = 0;
    }
  }

  private stepBlizzardSlow(w: SimWizardState, inside: boolean, dt: number): void {
    w.inBlizzard = inside;
    if (inside) {
      if (w.blizzardSlow === 0) {
        w.blizzardSlow = COMBAT.BLIZZARD_SLOW_STEP;
        w.blizzardSlowAccum = 0;
      } else {
        w.blizzardSlowAccum += dt;
        while (w.blizzardSlowAccum >= COMBAT.BLIZZARD_SLOW_INTERVAL) {
          w.blizzardSlowAccum -= COMBAT.BLIZZARD_SLOW_INTERVAL;
          w.blizzardSlow = Math.min(
            COMBAT.BLIZZARD_MAX_SLOW,
            w.blizzardSlow + COMBAT.BLIZZARD_SLOW_STEP,
          );
        }
      }
    } else {
      w.blizzardSlow = 0;
      w.blizzardSlowAccum = 0;
    }
  }

  private applyChill(w: SimWizardState, duration: number): void {
    w.chillStacks = Math.min(COMBAT.ICE_BOLT_MAX_STACKS, w.chillStacks + 1);
    w.chillTimer = Math.max(w.chillTimer, duration);
  }

  private grantShield(w: SimWizardState, hp: number, duration: number): void {
    if (!w.alive || hp <= 0 || duration <= 0) return;
    w.shieldHp = Math.max(w.shieldHp, hp);
    w.shieldTimer = Math.max(w.shieldTimer, duration);
    // Unstoppable (霸体) immediately frees the wizard from residual knockback/slow
    w.isKnockedBack = false;
    w.knockbackVelocity.set(0, 0, 0);
    w.slowTimer = 0;
  }

  private healWizard(w: SimWizardState, amount: number): number {
    if (!w.alive || amount <= 0) return 0;
    const prev = w.hp;
    w.hp = Math.min(w.maxHp, w.hp + amount);
    return w.hp - prev;
  }

  private damageMirrorClone(clone: SimMirrorClone, emit: (ev: CombatEvent) => void): void {
    if (!clone.alive) return;
    clone.remainingCharges -= 1;
    if (clone.remainingCharges <= 0) {
      this.shatterMirrorClone(clone, 'hit', emit);
    }
  }

  private shatterMirrorClone(
    clone: SimMirrorClone,
    reason: 'hit' | 'mimic' | 'expired',
    emit: (ev: CombatEvent) => void,
  ): void {
    if (!clone.alive) return;
    clone.alive = false;
    emit({
      type: 'mirror_shatter',
      cloneId: clone.id,
      ownerId: clone.ownerId,
      x: clone.x,
      z: clone.z,
      reason,
      isEnemy: clone.isEnemy,
    });
  }

  public activateConsumable(
    w: SimWizardState,
    obstacles: SimObstacle[],
    emit: (ev: CombatEvent) => void,
  ): boolean {
    if (!w.alive || !w.consumableReady) return false;
    const scrollId = w.consumableReady;
    w.consumableReady = null;
    w.consumableUsed = scrollId;

    switch (scrollId) {
      case 'frenzy_scroll': {
        w.frenzyScrollTimer = Math.max(w.frenzyScrollTimer, ECONOMY.FRENZY_SCROLL_DURATION);
        for (let i = 0; i < w.slots.length; i++) {
          if (w.slots[i] === 'fireball' && w.slotCooldowns[i] > ECONOMY.FRENZY_FIREBALL_COOLDOWN) {
            w.slotCooldowns[i] = ECONOMY.FRENZY_FIREBALL_COOLDOWN;
          }
        }
        w.botAI?.clampFireballCooldown(ECONOMY.FRENZY_FIREBALL_COOLDOWN);
        break;
      }
      case 'flamewalk_scroll': {
        w.flamewalkTimer = Math.max(w.flamewalkTimer, ECONOMY.FLAMEWALK_SCROLL_DURATION);
        w.flamewalkHealRemaining = ECONOMY.FLAMEWALK_MAX_HEAL;
        break;
      }
      case 'flash_scroll': {
        w.flashScrollTimer = Math.max(w.flashScrollTimer, ECONOMY.FLASH_SCROLL_DURATION);
        break;
      }
      case 'mirror_scroll': {
        for (const existing of this.mirrorClones) {
          if (existing.alive && existing.ownerId === w.id) {
            this.shatterMirrorClone(existing, 'expired', emit);
          }
        }
        const sideAngle = w.facingAngle + (this.rng() < 0.5 ? Math.PI * 0.5 : -Math.PI * 0.5);
        let pos = clampPointToCircle(
          w.position.x + Math.sin(sideAngle) * 1.65,
          w.position.z + Math.cos(sideAngle) * 1.65,
          PHYSICS.ARENA_RADIUS - PHYSICS.WIZARD_RADIUS,
        );
        for (const obs of obstacles) {
          if (!obs.alive) continue;
          const odx = pos.x - obs.x;
          const odz = pos.z - obs.z;
          const od = Math.hypot(odx, odz);
          const minD = obs.radius + PHYSICS.WIZARD_RADIUS + 0.14;
          if (od < minD) {
            const nx = od > 1e-4 ? odx / od : 1;
            const nz = od > 1e-4 ? odz / od : 0;
            pos = clampPointToCircle(
              obs.x + nx * minD,
              obs.z + nz * minD,
              PHYSICS.ARENA_RADIUS - PHYSICS.WIZARD_RADIUS,
            );
          }
        }
        const clone: SimMirrorClone = {
          id: `mirror-${++this.uidCounter}`,
          ownerId: w.id,
          isEnemy: w.isEnemy,
          radius: PHYSICS.WIZARD_RADIUS,
          x: pos.x,
          z: pos.z,
          facingAngle: w.facingAngle,
          age: 0,
          maxLifetime: ECONOMY.MIRROR_SCROLL_MAX_LIFETIME,
          remainingCharges: ECONOMY.MIRROR_SCROLL_CHARGES,
          blizzardHitCooldown: 0,
          alive: true,
        };
        this.mirrorClones.push(clone);
        emit({
          type: 'mirror_spawn',
          cloneId: clone.id,
          ownerId: w.id,
          x: clone.x,
          z: clone.z,
          isEnemy: w.isEnemy,
        });
        break;
      }
    }

    emit({
      type: 'scroll_activated',
      wizardId: w.id,
      displayLabel: w.displayLabel,
      scrollId,
      x: w.position.x,
      z: w.position.z,
    });
    return true;
  }

  private applyRawDamage(
    victim: SimWizardState,
    rawAmount: number,
    _emit: (ev: CombatEvent) => void,
  ): boolean {
    if (!victim.alive || rawAmount <= 0 || victim.invulnTimer > 0) return false;
    let remaining = rawAmount;
    if (victim.shieldHp > 0 && victim.shieldTimer > 0) {
      const absorbed = Math.min(victim.shieldHp, remaining);
      victim.shieldHp -= absorbed;
      remaining -= absorbed;
      if (victim.shieldHp <= 1e-6) {
        victim.shieldHp = 0;
        victim.shieldTimer = 0;
      }
      if (remaining <= 1e-6) return false;
    }
    victim.hp = Math.max(0, victim.hp - remaining);
    if (victim.hp <= 1e-6) {
      victim.hp = 0;
      victim.alive = false;
      victim.deathTime = this.elapsed;
      victim.inputVelocity.set(0, 0, 0);
      victim.knockbackVelocity.set(0, 0, 0);
      victim.finalVelocity.set(0, 0, 0);
      victim.isKnockedBack = false;
      return true;
    }
    return false;
  }

  private applySpellDamageRaw(
    victim: SimWizardState,
    rawAmount: number,
    emit: (ev: CombatEvent) => void,
  ): boolean {
    const mult = victim.iceArmorTimer > 0 ? COMBAT.ICE_ARMOR_DAMAGE_MULT : 1.0;
    return this.applyRawDamage(victim, rawAmount * mult, emit);
  }

  private applySpellDamageWithEconomy(
    attacker: SimWizardState | null,
    victim: SimWizardState,
    rawDmg: number,
    _isDot: boolean,
    emit: (ev: CombatEvent) => void,
  ): boolean {
    const beforeHp = victim.hp;
    const died = this.applySpellDamageRaw(victim, rawDmg, emit);
    const actualLoss = Math.max(0, beforeHp - victim.hp);

    if (attacker && attacker.id !== victim.id && actualLoss > 0) {
      attacker.damageDealt += actualLoss;
      this.lastAttackerByVictim.set(victim.id, attacker.id);

      if (attacker.alive && attacker.siphonHeal > 0 && attacker.siphonCooldown <= 0) {
        this.healWizard(attacker, attacker.siphonHeal);
        attacker.siphonCooldown = ECONOMY.SIPHON_AMULET_CD;
      }
    }
    return died;
  }

  private applyKnockbackWithEconomy(
    attacker: SimWizardState | null,
    victim: SimWizardState,
    dirX: number,
    dirZ: number,
    baseForce: number,
    applyPostSlow = true,
  ): void {
    const force = baseForce * (attacker?.outgoingKbMult ?? 1.0);
    this.applyAttributedKnockback(attacker?.id ?? null, victim, dirX, dirZ, force, applyPostSlow);
  }

  // Environmental impulses have fixed strength, independent of the breaker's equipment.
  private applyAttributedKnockback(
    sourceId: string | null, victim: SimWizardState, dirX: number, dirZ: number,
    force: number, applyPostSlow = true,
  ): void {
    const applied = applyKnockback(victim, dirX, dirZ, force, applyPostSlow);
    if (applied && sourceId && sourceId !== victim.id && force > 0) {
      victim.lastKnockedById = sourceId;
      victim.lastKnockedTimer = ECONOMY.LAVA_EXECUTION_WINDOW_SEC;
    }
  }

  private recordHitMetric(
    attackerId: string | null,
    victimId: string,
    kind: ProjectileKind | 'meteor' | 'arcane_collapse' | 'crypt_swarm' | 'pillar' | 'crystal',
    emit: (ev: CombatEvent) => void,
  ): void {
    const attacker = attackerId ? this.wizardById.get(attackerId) : null;
    const victim = this.wizardById.get(victimId);
    if (attacker?.isPlayer || attackerId?.startsWith('volley-emitter-')) {
      this.hitsDealt += 1;
    } else if (victim?.isPlayer) {
      this.hitsTaken += 1;
    }
    emit({ type: 'wizard_hit', wizardId: victimId, attackerId, kind });
  }

  private damageSkeleton(sk: SimSkeleton, amount: number): void {
    if (!sk.alive || amount <= 0) return;
    sk.hp = Math.max(0, sk.hp - amount);
    sk.hitFlashSignal = true;
    if (sk.hp <= 0) {
      sk.alive = false;
    }
  }

  /** True means the final knockout ended this tick, including any pending hits. */
  private handleWizardKilled(
    wizard: SimWizardState,
    killedByLava: boolean,
    emit: (ev: CombatEvent) => void,
  ): boolean {
    this.roundElimOrder.push(wizard.id);

    const kbKiller =
      killedByLava &&
      wizard.lastKnockedById &&
      wizard.lastKnockedTimer > 0 &&
      wizard.lastKnockedById !== wizard.id
        ? wizard.lastKnockedById
        : null;
    const killerId = kbKiller ?? this.lastAttackerByVictim.get(wizard.id) ?? null;

    if (killerId && killerId !== wizard.id) {
      const killer = this.wizardById.get(killerId);
      if (killer) {
        killer.kills += 1;
        if (kbKiller) {
          killer.lavaExecutions += 1;
        } else if (!killedByLava) {
          killer.directKills += 1;
        }
      }
    }

    const aliveCount = this.wizards.reduce((acc, w) => acc + (w.alive ? 1 : 0), 0);
    const killerLabel = killerId
      ? (this.wizardById.get(killerId)?.displayLabel ?? '岩浆')
      : '岩浆/环境';

    emit({
      type: 'wizard_killed',
      wizardId: wizard.id,
      displayLabel: wizard.displayLabel,
      killerId,
      killerLabel,
      killedByLava,
      lavaExecution: kbKiller !== null,
      aliveCount,
    });

    const player = this.wizards.find((w) => w.isPlayer);
    const shouldEnd = aliveCount <= 1 || (this.stopWhenPlayerDies && player !== undefined && !player.alive);
    if (shouldEnd) {
      this.roundSettled = true;
      for (const survivor of this.wizards) {
        if (!survivor.alive) continue;
        survivor.inDangerZone = false;
        survivor.inputVelocity.set(0, 0, 0);
        survivor.knockbackVelocity.set(0, 0, 0);
        survivor.finalVelocity.set(0, 0, 0);
        survivor.isKnockedBack = false;
      }
      emit({
        type: 'round_ended',
        rankingIds: this.getRanking().map((w) => w.id),
      });
    }
    return shouldEnd;
  }

  private resolvePillarSlamImpact(impact: SimPillarImpact, emit: (ev: CombatEvent) => void): void {
    const breaker = this.pillarBreakers.get(impact.pillarId) ?? null;
    this.pillarBreakers.delete(impact.pillarId);
    const hitLabels: string[] = [];
    for (const w of this.wizards) {
      if (!w.alive) continue;
      if (
        checkCircleCapsuleOverlap(
          w.position.x,
          w.position.z,
          w.radius,
          impact.startX,
          impact.startZ,
          impact.dirX,
          impact.dirZ,
          impact.length,
          impact.halfWidth,
        )
      ) {
        this.applyAttributedKnockback(breaker, w, impact.dirX, impact.dirZ, MAP2_PILLARS.FALL_KNOCKBACK);
        const prevHp = w.hp;
        const died = this.applyRawDamage(w, impact.damage, emit);
        const actualLoss = Math.max(0, prevHp - w.hp);
        hitLabels.push(w.displayLabel);

        const creditId = breaker === w.id ? null : breaker;
        if (actualLoss > 0 && creditId) {
          const cred = this.wizardById.get(creditId);
          if (cred) cred.indirectDmgDealt += actualLoss;
          this.lastAttackerByVictim.set(w.id, creditId);
        }
        this.recordHitMetric(creditId, w.id, 'pillar', emit);
        if (died && this.handleWizardKilled(w, false, emit)) break;
      }
    }
    emit({ type: 'pillar_slam', impact, hitWizardLabels: hitLabels });
  }

  private findNearestEnemy(excludeId: string, x: number, z: number): SimWizardState | null {
    let best: SimWizardState | null = null;
    let bestSq = Infinity;
    for (const w of this.wizards) {
      if (!w.alive || w.id === excludeId) continue;
      const dx = w.position.x - x;
      const dz = w.position.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestSq) {
        bestSq = dSq;
        best = w;
      }
    }
    return best;
  }

  /* ============================================================================
   * Skill Casting & Projectile/Entity Factory
   * ========================================================================== */

  private createProjectileData(
    ownerId: string,
    friendlyOwnerId: string | null,
    isEnemy: boolean,
    volleyId: string,
    kind: ProjectileKind,
    ox: number,
    oz: number,
    dx: number,
    dz: number,
    damageOverride?: number,
    speedOverride?: number,
    extraDamageMult = 1.0,
  ): SimProjectile {
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    const id = `fb-${++this.uidCounter}`;

    const p: SimProjectile = {
      id,
      ownerId,
      friendlyOwnerId,
      volleyId: volleyId || `single-${this.uidCounter}`,
      kind,
      isEnemy,
      alive: true,
      age: 0,
      position: { x: ox, z: oz },
      prevPosition: { x: ox, z: oz },
      direction: { x: nx, z: nz },
      radius: PHYSICS.FIREBALL_RADIUS,
      speed: COMBAT.FIREBALL_SPEED,
      maxLifetime: COMBAT.FIREBALL_MAX_LIFETIME,
      maxDistance: Infinity,
      traveledDistance: 0,
      reachedMaxDistance: false,
      damage: COMBAT.FIREBALL_DAMAGE,
      bouncedDamage: COMBAT.FIREBALL_DAMAGE,
      terrainDamage: COMBAT.FIREBALL_TERRAIN_DAMAGE,
      knockbackForce: PHYSICS.KNOCKBACK_FORCE,
      healOnHit: 0,
      appliesChill: kind === 'ice_bolt',
      cannotBeCancelledByNormal: false,
      immuneToProjectileClash: false,
      ignoresTerrain: kind === 'death_coil',
      bouncesRemaining: 0,
      bounceCount: 0,
      lastBounceId: null,
      bounceIgnoreTicks: 0,
      deathCoilRedirected: false,
      postTurnTraveled: 0,
      boundaryBounceUsed: false,
      reflectedCount: 0,
      teleportedPortalPairs: new Set<number>(),
    };

    switch (kind) {
      case 'giant_fireball':
        p.radius = COMBAT.GIANT_FIREBALL_RADIUS;
        p.speed = COMBAT.GIANT_FIREBALL_SPEED;
        p.maxLifetime = COMBAT.GIANT_FIREBALL_MAX_LIFETIME;
        p.damage = COMBAT.GIANT_FIREBALL_DAMAGE;
        p.bouncedDamage = COMBAT.GIANT_FIREBALL_DAMAGE;
        p.terrainDamage = COMBAT.GIANT_FIREBALL_TERRAIN_DAMAGE;
        p.knockbackForce = COMBAT.GIANT_FIREBALL_KNOCKBACK;
        p.cannotBeCancelledByNormal = true;
        break;
      case 'ricochet':
        p.radius = COMBAT.RICOCHET_RADIUS;
        p.speed = COMBAT.RICOCHET_SPEED;
        p.maxLifetime = COMBAT.RICOCHET_MAX_LIFETIME;
        p.damage = COMBAT.RICOCHET_BASE_DAMAGE;
        p.bouncedDamage = COMBAT.RICOCHET_BOUNCED_DAMAGE;
        p.terrainDamage = 0;
        p.bouncesRemaining = COMBAT.RICOCHET_MAX_BOUNCES;
        break;
      case 'swap_orb':
        p.radius = COMBAT.SWAP_RADIUS;
        p.speed = COMBAT.SWAP_SPEED;
        p.maxLifetime = 4.0;
        p.maxDistance = COMBAT.SWAP_MAX_DISTANCE;
        p.damage = COMBAT.SWAP_HIT_DAMAGE;
        p.bouncedDamage = COMBAT.SWAP_HIT_DAMAGE;
        p.terrainDamage = 0;
        p.knockbackForce = 0;
        p.cannotBeCancelledByNormal = true;
        p.immuneToProjectileClash = true;
        break;
      case 'blackhole_orb':
        p.radius = COMBAT.ARCANE_COLLAPSE_ORB_RADIUS;
        p.speed = COMBAT.ARCANE_COLLAPSE_ORB_SPEED;
        p.maxLifetime = 3.5;
        p.maxDistance = COMBAT.ARCANE_COLLAPSE_MAX_DISTANCE;
        p.damage = 0;
        p.bouncedDamage = 0;
        p.terrainDamage = 0;
        p.knockbackForce = 0;
        break;
      case 'homing_bolt':
        p.radius = COMBAT.HOMING_RADIUS;
        p.speed = COMBAT.HOMING_SPEED;
        p.maxLifetime = COMBAT.HOMING_MAX_LIFETIME;
        p.maxDistance = COMBAT.HOMING_MAX_DISTANCE;
        p.damage = COMBAT.HOMING_DAMAGE;
        p.bouncedDamage = COMBAT.HOMING_DAMAGE;
        p.terrainDamage = 0;
        p.knockbackForce = COMBAT.HOMING_KNOCKBACK;
        break;
      case 'death_coil':
        p.radius = COMBAT.DEATH_COIL_RADIUS;
        p.speed = COMBAT.DEATH_COIL_SPEED;
        p.maxLifetime = COMBAT.DEATH_COIL_MAX_LIFETIME;
        p.damage = COMBAT.DEATH_COIL_DAMAGE;
        p.bouncedDamage = COMBAT.DEATH_COIL_DAMAGE;
        p.terrainDamage = 0;
        p.knockbackForce = 0;
        p.healOnHit = COMBAT.DEATH_COIL_HEAL;
        p.cannotBeCancelledByNormal = true;
        p.immuneToProjectileClash = true;
        break;
      case 'barrage_extra':
        p.damage = COMBAT.BARRAGE_EXTRA_DAMAGE;
        p.bouncedDamage = COMBAT.BARRAGE_EXTRA_DAMAGE;
        break;
      case 'ice_bolt':
        p.damage = COMBAT.ICE_BOLT_DAMAGE;
        p.bouncedDamage = COMBAT.ICE_BOLT_DAMAGE;
        break;
    }

    if (damageOverride !== undefined) p.damage = damageOverride;
    if (speedOverride !== undefined) p.speed = speedOverride;
    if (extraDamageMult !== 1.0) {
      p.damage = Math.round(p.damage * extraDamageMult * 100) / 100;
      if (p.kind === 'ricochet') {
        p.bouncedDamage = Math.round(p.bouncedDamage * extraDamageMult * 100) / 100;
      }
      if (p.healOnHit > 0) {
        p.healOnHit = Math.round(p.healOnHit * extraDamageMult * 100) / 100;
      }
    }

    return p;
  }

  private spawnProjectile(
    caster: SimWizardState,
    dirX: number,
    dirZ: number,
    kind: ProjectileKind,
    emit: (ev: CombatEvent) => void,
    volleyId?: string,
    damageOverride?: number,
    speedOverride?: number,
    extraDamageMult = 1.0,
  ): SimProjectile {
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / len;
    const nz = dirZ / len;
    const offset =
      kind === 'giant_fireball' ? COMBAT.GIANT_FIREBALL_SPAWN_OFFSET : COMBAT.FIREBALL_SPAWN_OFFSET;
    const ox = caster.position.x + nx * offset;
    const oz = caster.position.z + nz * offset;

    const fb = this.createProjectileData(
      caster.id,
      null,
      caster.isEnemy,
      volleyId ?? '',
      kind,
      ox,
      oz,
      nx,
      nz,
      damageOverride,
      speedOverride,
      extraDamageMult,
    );
    this.projectiles.push(fb);
    emit({
      type: 'projectile_spawn',
      projectileId: fb.id,
      kind,
      x: ox,
      z: oz,
      dirX: nx,
      dirZ: nz,
      isEnemy: fb.isEnemy,
      fromSkeleton: false,
    });
    return fb;
  }

  private spawnSkeletonProjectile(
    sk: SimSkeleton,
    dirX: number,
    dirZ: number,
    kind: 'fireball' | 'ice_bolt',
    emit: (ev: CombatEvent) => void,
  ): void {
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / len;
    const nz = dirZ / len;
    const ox = sk.x + nx * 0.85;
    const oz = sk.z + nz * 0.85;
    const fb = this.createProjectileData(
      sk.id,
      sk.summonerId,
      sk.isEnemy,
      `skel-${this.uidCounter + 1}`,
      kind,
      ox,
      oz,
      nx,
      nz,
    );
    this.projectiles.push(fb);
    emit({
      type: 'projectile_spawn',
      projectileId: fb.id,
      kind,
      x: ox,
      z: oz,
      dirX: nx,
      dirZ: nz,
      isEnemy: fb.isEnemy,
      fromSkeleton: true,
    });
  }

  private spawnArcaneCollapse(
    ownerId: string,
    x: number,
    z: number,
    emit: (ev: CombatEvent) => void,
  ): void {
    const clamped = clampPointToCircle(x, z, PHYSICS.ARENA_RADIUS - 0.8);
    const owner = this.wizardById.get(ownerId) ?? null;
    const sc = this.getSkillScalingFor(owner, 'arcane_collapse');

    this.collapses.push({
      id: `ac-${++this.uidCounter}`,
      ownerId,
      x: clamped.x,
      z: clamped.z,
      pullRadius: COMBAT.ARCANE_COLLAPSE_PULL_RADIUS,
      pullForce: COMBAT.ARCANE_COLLAPSE_PULL_FORCE,
      pullSlow: COMBAT.ARCANE_COLLAPSE_PULL_SLOW,
      pullDuration: COMBAT.ARCANE_COLLAPSE_PULL_SEC,
      detonateDelay: COMBAT.ARCANE_COLLAPSE_DETONATE_DELAY_SEC,
      radius: COMBAT.ARCANE_COLLAPSE_BLAST_RADIUS,
      damage: Math.round(COMBAT.ARCANE_COLLAPSE_DAMAGE * sc.powerMult * 100) / 100,
      knockback: Math.round(COMBAT.ARCANE_COLLAPSE_KNOCKBACK * sc.kbMult * 100) / 100,
      age: 0,
      impacted: false,
      alive: true,
      isPulling: true,
    });
    emit({ type: 'arcane_collapse_open', x: clamped.x, z: clamped.z });
  }

  private teleportWizardSafely(
    wizard: SimWizardState,
    destX: number,
    destZ: number,
    obstacles: SimObstacle[],
    emitSwapTether: boolean,
    emit: (ev: CombatEvent) => void,
  ): void {
    if (!wizard.alive) return;
    const fromX = wizard.position.x;
    const fromZ = wizard.position.z;
    const clamped = clampPointToCircle(destX, destZ, PHYSICS.ARENA_RADIUS - wizard.radius);
    wizard.position.set(clamped.x, 0, clamped.z);
    for (const obs of obstacles) {
      if (!obs.alive) continue;
      resolveWizardObstacleCollision(wizard, obs, PHYSICS.ARENA_RADIUS);
    }
    wizard.prevPosition.copy(wizard.position);
    if (emitSwapTether) {
      emit({
        type: 'swap_tether',
        casterId: wizard.id,
        fromX,
        fromZ,
        toX: wizard.position.x,
        toZ: wizard.position.z,
        targetKind: 'miss',
        damage: 0,
      });
    }
  }

  private getAimDir(caster: SimWizardState, targetX: number, targetZ: number): { x: number; z: number } {
    const dx = targetX - caster.position.x;
    const dz = targetZ - caster.position.z;
    const len = Math.hypot(dx, dz);
    if (len > 1e-4) return { x: dx / len, z: dz / len };
    return { x: Math.sin(caster.facingAngle), z: Math.cos(caster.facingAngle) };
  }

  private spawnProjectileFromPoint(
    ownerId: string,
    friendlyOwnerId: string | null,
    isEnemy: boolean,
    originX: number,
    originZ: number,
    dirX: number,
    dirZ: number,
    kind: ProjectileKind,
    emit: (ev: CombatEvent) => void,
    volleyId?: string,
    damageOverride?: number,
    speedOverride?: number,
    extraDamageMult = 1.0,
  ): SimProjectile {
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / len;
    const nz = dirZ / len;
    const offset =
      kind === 'giant_fireball' ? COMBAT.GIANT_FIREBALL_SPAWN_OFFSET : COMBAT.FIREBALL_SPAWN_OFFSET;
    const ox = originX + nx * offset;
    const oz = originZ + nz * offset;

    const fb = this.createProjectileData(
      ownerId,
      friendlyOwnerId,
      isEnemy,
      volleyId ?? '',
      kind,
      ox,
      oz,
      nx,
      nz,
      damageOverride,
      speedOverride,
      extraDamageMult,
    );
    this.projectiles.push(fb);
    emit({
      type: 'projectile_spawn',
      projectileId: fb.id,
      kind,
      x: ox,
      z: oz,
      dirX: nx,
      dirZ: nz,
      isEnemy: fb.isEnemy,
      fromSkeleton: false,
    });
    return fb;
  }

  private getMirrorSkillProjectileSpeed(skillId: SkillId): number {
    switch (skillId) {
      case 'fireball':
      case 'barrage':
      case 'ice_bolt':
        return COMBAT.FIREBALL_SPEED;
      case 'giant_fireball':
        return COMBAT.GIANT_FIREBALL_SPEED;
      case 'ricochet':
        return COMBAT.RICOCHET_SPEED;
      case 'arcane_collapse':
        return COMBAT.ARCANE_COLLAPSE_ORB_SPEED;
      case 'homing':
        return COMBAT.HOMING_SPEED * 1.2;
      case 'death_coil':
        return COMBAT.DEATH_COIL_SPEED;
      case 'crypt_swarm':
        return COMBAT.CRYPT_SWARM_SPEED;
      case 'swap':
        return COMBAT.SWAP_SPEED;
      default:
        return 0;
    }
  }

  /**
   * Picks a random alive enemy wizard and aims using High-difficulty Bot parameters
   * (leadFactor = 0.88, aimSpreadDeg = 1.4°).
   */
  private computeMirrorHighBotAim(
    clone: SimMirrorClone,
    casterId: string,
    skillId: SkillId,
  ): { angle: number; dirX: number; dirZ: number; dist: number } {
    const enemies = this.wizards.filter((w) => w.alive && w.id !== casterId);
    if (enemies.length === 0) {
      const a = this.rng() * Math.PI * 2;
      return { angle: a, dirX: Math.sin(a), dirZ: Math.cos(a), dist: 6.0 };
    }
    const target = enemies[Math.floor(this.rng() * enemies.length)];
    const dist = Math.hypot(target.position.x - clone.x, target.position.z - clone.z);
    const leadFactor = 0.88;
    const aimSpreadDeg = 1.4;
    let leadTime = 0;

    if (skillId === 'meteor') {
      leadTime = COMBAT.METEOR_DELAY_SEC * 0.45 * leadFactor;
    } else if (skillId === 'blizzard') {
      leadTime = COMBAT.BLIZZARD_DELAY_SEC * 0.45 * leadFactor;
    } else {
      const projSpeed = this.getMirrorSkillProjectileSpeed(skillId);
      if (projSpeed > 0) {
        leadTime = Math.min(1.1, dist / projSpeed) * leadFactor;
      }
    }

    const predX = target.position.x + target.finalVelocity.x * leadTime;
    const predZ = target.position.z + target.finalVelocity.z * leadTime;
    const dx = predX - clone.x;
    const dz = predZ - clone.z;
    const predDist = Math.hypot(dx, dz) || 1;
    const angle = Math.atan2(dx, dz) + ((this.rng() * 2 - 1) * aimSpreadDeg * Math.PI) / 180;
    return {
      angle,
      dirX: Math.sin(angle),
      dirZ: Math.cos(angle),
      dist: predDist,
    };
  }

  private castMimickedSkillFromMirror(
    skillId: SkillId,
    caster: SimWizardState,
    clone: SimMirrorClone,
    obstacles: SimObstacle[],
    emit: (ev: CombatEvent) => void,
  ): void {
    const aim = this.computeMirrorHighBotAim(clone, caster.id, skillId);
    const randAngle = aim.angle;
    const dirX = aim.dirX;
    const dirZ = aim.dirZ;
    clone.facingAngle = randAngle;
    const sc = this.getSkillScalingFor(caster, skillId);

    switch (skillId) {
      case 'fireball': {
        const fb = this.spawnProjectileFromPoint(
          caster.id,
          null,
          caster.isEnemy,
          clone.x,
          clone.z,
          dirX,
          dirZ,
          'fireball',
          emit,
          undefined,
          undefined,
          undefined,
          sc.powerMult,
        );
        fb.knockbackForce *= sc.kbMult;
        break;
      }
      case 'barrage': {
        const volleyId = `mirror-barrage-${++this.uidCounter}`;
        const lead = this.spawnProjectileFromPoint(
          caster.id,
          null,
          caster.isEnemy,
          clone.x,
          clone.z,
          dirX,
          dirZ,
          'barrage_extra',
          emit,
          volleyId,
          COMBAT.BARRAGE_DAMAGES[0],
          COMBAT.BARRAGE_SPEEDS[0],
          sc.powerMult,
        );
        lead.knockbackForce *= sc.kbMult;
        const maxSpreadRad = (COMBAT.BARRAGE_SPREAD_DEG * Math.PI) / 180;
        emit({
          type: 'barrage_fan',
          x: clone.x + dirX * COMBAT.FIREBALL_SPAWN_OFFSET,
          z: clone.z + dirZ * COMBAT.FIREBALL_SPAWN_OFFSET,
          baseAngle: randAngle,
          maxSpreadRad,
          isEnemy: caster.isEnemy,
        });
        for (let i = 0; i < COMBAT.BARRAGE_EXTRA_COUNT; i++) {
          const a = randAngle + (this.rng() * 2 - 1) * maxSpreadRad;
          const ex = this.spawnProjectileFromPoint(
            caster.id,
            null,
            caster.isEnemy,
            clone.x,
            clone.z,
            Math.sin(a),
            Math.cos(a),
            'barrage_extra',
            emit,
            volleyId,
            COMBAT.BARRAGE_DAMAGES[i + 1],
            COMBAT.BARRAGE_SPEEDS[i + 1],
            sc.powerMult,
          );
          ex.knockbackForce *= sc.kbMult;
        }
        break;
      }
      case 'giant_fireball': {
        const gf = this.spawnProjectileFromPoint(
          caster.id,
          null,
          caster.isEnemy,
          clone.x,
          clone.z,
          dirX,
          dirZ,
          'giant_fireball',
          emit,
          undefined,
          undefined,
          undefined,
          sc.powerMult,
        );
        gf.knockbackForce *= sc.kbMult;
        emit({ type: 'giant_fireball_cast', x: gf.position.x, z: gf.position.z, dirX, dirZ, isEnemy: caster.isEnemy });
        break;
      }
      case 'ricochet': {
        const ric = this.spawnProjectileFromPoint(
          caster.id,
          null,
          caster.isEnemy,
          clone.x,
          clone.z,
          dirX,
          dirZ,
          'ricochet',
          emit,
          undefined,
          undefined,
          undefined,
          sc.powerMult,
        );
        ric.knockbackForce *= sc.kbMult;
        break;
      }
      case 'arcane_collapse': {
        this.spawnProjectileFromPoint(
          caster.id,
          null,
          caster.isEnemy,
          clone.x,
          clone.z,
          dirX,
          dirZ,
          'blackhole_orb',
          emit,
        );
        break;
      }
      case 'homing': {
        const hom = this.spawnProjectileFromPoint(
          caster.id,
          null,
          caster.isEnemy,
          clone.x,
          clone.z,
          dirX,
          dirZ,
          'homing_bolt',
          emit,
          undefined,
          undefined,
          undefined,
          sc.powerMult,
        );
        hom.knockbackForce *= sc.kbMult;
        break;
      }
      case 'meteor': {
        const castDist = Math.min(aim.dist, COMBAT.METEOR_CAST_RANGE);
        const dest = clampPointToCircle(
          clone.x + dirX * castDist,
          clone.z + dirZ * castDist,
          PHYSICS.ARENA_RADIUS - 0.6,
        );
        this.meteors.push({
          id: `meteor-${++this.uidCounter}`,
          ownerId: caster.id,
          x: dest.x,
          z: dest.z,
          delaySec: COMBAT.METEOR_DELAY_SEC,
          radius: COMBAT.METEOR_RADIUS,
          damage: Math.round(COMBAT.METEOR_DAMAGE * sc.powerMult * 100) / 100,
          knockback: Math.round(COMBAT.METEOR_KNOCKBACK * sc.kbMult * 100) / 100,
          age: 0,
          impacted: false,
          alive: true,
        });
        break;
      }
      case 'death_coil': {
        const fb = this.spawnProjectileFromPoint(
          caster.id,
          null,
          caster.isEnemy,
          clone.x,
          clone.z,
          dirX,
          dirZ,
          'death_coil',
          emit,
          undefined,
          undefined,
          undefined,
          sc.powerMult,
        );
        fb.healOnHit = Math.round(COMBAT.DEATH_COIL_HEAL * sc.powerMult * 100) / 100;
        break;
      }
      case 'ice_bolt': {
        const lance = this.spawnProjectileFromPoint(
          caster.id,
          null,
          caster.isEnemy,
          clone.x,
          clone.z,
          dirX,
          dirZ,
          'ice_bolt',
          emit,
          undefined,
          undefined,
          undefined,
          sc.powerMult,
        );
        lance.knockbackForce *= sc.kbMult;
        emit({ type: 'frost_cast', x: lance.position.x, z: lance.position.z, dirX, dirZ, isEnemy: caster.isEnemy });
        break;
      }
      case 'blizzard': {
        const castDist = Math.min(aim.dist, COMBAT.BLIZZARD_CAST_RANGE);
        const dest = clampPointToCircle(
          clone.x + dirX * castDist,
          clone.z + dirZ * castDist,
          PHYSICS.ARENA_RADIUS - 0.6,
        );
        this.blizzards.push({
          id: `bz-${++this.uidCounter}`,
          ownerId: caster.id,
          x: dest.x,
          z: dest.z,
          radius: COMBAT.BLIZZARD_RADIUS,
          delaySec: COMBAT.BLIZZARD_DELAY_SEC,
          durationSec: COMBAT.BLIZZARD_DURATION_SEC,
          dps: Math.round(COMBAT.BLIZZARD_DPS * sc.powerMult * 100) / 100,
          age: 0,
          active: false,
          alive: true,
        });
        break;
      }
      case 'raise_skeleton': {
        const pickPos = (angle: number): { x: number; z: number } => {
          const d =
            COMBAT.SKELETON_MIN_SPAWN_RADIUS +
            this.rng() * (COMBAT.SKELETON_SPAWN_RADIUS - COMBAT.SKELETON_MIN_SPAWN_RADIUS);
          let pt = clampPointToCircle(
            clone.x + Math.sin(angle) * d,
            clone.z + Math.cos(angle) * d,
            PHYSICS.ARENA_RADIUS - PHYSICS.SKELETON_RADIUS,
          );
          for (const obs of obstacles) {
            if (!obs.alive) continue;
            const odx = pt.x - obs.x;
            const odz = pt.z - obs.z;
            const od = Math.hypot(odx, odz);
            const minD = obs.radius + PHYSICS.SKELETON_RADIUS + 0.15;
            if (od < minD) {
              const onx = od > 1e-4 ? odx / od : 1;
              const onz = od > 1e-4 ? odz / od : 0;
              pt = clampPointToCircle(
                obs.x + onx * minD,
                obs.z + onz * minD,
                PHYSICS.ARENA_RADIUS - PHYSICS.SKELETON_RADIUS,
              );
            }
          }
          return pt;
        };
        const magePos = pickPos(randAngle);
        const warriorPos = pickPos(randAngle + Math.PI * (0.65 + this.rng() * 0.7));
        const dur = Math.round(COMBAT.SKELETON_DURATION * sc.durationMult * 10) / 10;
        const mageHp = Math.round(COMBAT.SKELETON_MAGE_HP * sc.powerMult);
        const warriorHp = Math.round(COMBAT.SKELETON_WARRIOR_HP * sc.powerMult);
        this.skeletons.push(
          {
            id: `skel-mage-${++this.uidCounter}`,
            summonerId: caster.id,
            isEnemy: caster.isEnemy,
            role: 'mage',
            radius: PHYSICS.SKELETON_RADIUS,
            attractRadius: COMBAT.SKELETON_WARRIOR_ATTRACT_RADIUS,
            fireInterval: COMBAT.SKELETON_FIRE_INTERVAL,
            x: magePos.x,
            z: magePos.z,
            facingAngle: randAngle,
            maxHp: mageHp,
            hp: mageHp,
            duration: dur,
            alive: true,
            age: 0,
            fireTimer: COMBAT.SKELETON_FIRE_INTERVAL,
            hitFlashSignal: false,
          },
          {
            id: `skel-warrior-${++this.uidCounter}`,
            summonerId: caster.id,
            isEnemy: caster.isEnemy,
            role: 'warrior',
            radius: PHYSICS.SKELETON_RADIUS,
            attractRadius: COMBAT.SKELETON_WARRIOR_ATTRACT_RADIUS,
            fireInterval: COMBAT.SKELETON_FIRE_INTERVAL,
            x: warriorPos.x,
            z: warriorPos.z,
            facingAngle: randAngle,
            maxHp: warriorHp,
            hp: warriorHp,
            duration: dur,
            alive: true,
            age: 0,
            fireTimer: COMBAT.SKELETON_FIRE_INTERVAL,
            hitFlashSignal: false,
          },
        );
        emit({ type: 'skeleton_spawn', role: 'mage', x: magePos.x, z: magePos.z, isEnemy: caster.isEnemy });
        emit({ type: 'skeleton_spawn', role: 'warrior', x: warriorPos.x, z: warriorPos.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'crypt_swarm': {
        this.cryptSwarms.push({
          id: `swarm-${++this.uidCounter}`,
          ownerId: caster.id,
          isEnemy: caster.isEnemy,
          originX: clone.x,
          originZ: clone.z,
          dirX,
          dirZ,
          speed: COMBAT.CRYPT_SWARM_SPEED,
          maxRange: COMBAT.CRYPT_SWARM_RANGE,
          damage: Math.round(COMBAT.CRYPT_SWARM_DAMAGE * sc.powerMult * 100) / 100,
          halfAngleRad: COMBAT.CRYPT_SWARM_HALF_ANGLE_RAD,
          traveled: 0,
          alive: true,
          hitTargetIds: new Set<string>(),
        });
        break;
      }
      case 'swap': {
        // Decoy orb in random direction: safely avoids teleporting the real player into lava
        const swapLv = caster.economy ? getSkillLevel(caster.economy, 'swap') : 1;
        this.spawnProjectileFromPoint(
          clone.id,
          caster.id,
          caster.isEnemy,
          clone.x,
          clone.z,
          dirX,
          dirZ,
          'swap_orb',
          emit,
          undefined,
          getSwapHitDamage(swapLv),
        );
        break;
      }
      case 'blink': {
        const dest = clampPointToCircle(
          clone.x + dirX * COMBAT.BLINK_DISTANCE,
          clone.z + dirZ * COMBAT.BLINK_DISTANCE,
          PHYSICS.ARENA_RADIUS - clone.radius,
        );
        emit({ type: 'blink', wizardId: clone.id, fromX: clone.x, fromZ: clone.z, toX: dest.x, toZ: dest.z });
        break;
      }
      case 'reflect':
      case 'ice_armor': {
        // Self-buff mimicked visually by the clone before vanishing
        emit({ type: 'ice_armor_cast', wizardId: clone.id, x: clone.x, z: clone.z, duration: 0.4 });
        break;
      }
    }
  }

  private castSkillById(
    skillId: SkillId,
    caster: SimWizardState,
    targetX: number,
    targetZ: number,
    obstacles: SimObstacle[],
    emit: (ev: CombatEvent) => void,
  ): void {
    const dir = this.getAimDir(caster, targetX, targetZ);
    const baseAngle = Math.atan2(dir.x, dir.z);
    const sc = this.getSkillScalingFor(caster, skillId);

    switch (skillId) {
      case 'fireball': {
        caster.facingAngle = baseAngle;
        const fb = this.spawnProjectile(caster, dir.x, dir.z, 'fireball', emit, undefined, undefined, undefined, sc.powerMult);
        fb.knockbackForce *= sc.kbMult;
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'barrage': {
        caster.facingAngle = baseAngle;
        const mult = sc.powerMult;
        const volleyId = `barrage-${++this.uidCounter}`;
        const lead = this.spawnProjectile(
          caster,
          dir.x,
          dir.z,
          'barrage_extra',
          emit,
          volleyId,
          COMBAT.BARRAGE_DAMAGES[0],
          COMBAT.BARRAGE_SPEEDS[0],
          mult,
        );
        lead.knockbackForce *= sc.kbMult;

        const maxSpreadRad = (COMBAT.BARRAGE_SPREAD_DEG * Math.PI) / 180;
        emit({
          type: 'barrage_fan',
          x: caster.position.x + dir.x * COMBAT.FIREBALL_SPAWN_OFFSET,
          z: caster.position.z + dir.z * COMBAT.FIREBALL_SPAWN_OFFSET,
          baseAngle,
          maxSpreadRad,
          isEnemy: caster.isEnemy,
        });
        for (let i = 0; i < COMBAT.BARRAGE_EXTRA_COUNT; i++) {
          const angle = baseAngle + (this.rng() * 2 - 1) * maxSpreadRad;
          const ex = this.spawnProjectile(
            caster,
            Math.sin(angle),
            Math.cos(angle),
            'barrage_extra',
            emit,
            volleyId,
            COMBAT.BARRAGE_DAMAGES[i + 1],
            COMBAT.BARRAGE_SPEEDS[i + 1],
            mult,
          );
          ex.knockbackForce *= sc.kbMult;
        }
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'giant_fireball': {
        caster.facingAngle = baseAngle;
        const gf = this.spawnProjectile(caster, dir.x, dir.z, 'giant_fireball', emit, undefined, undefined, undefined, sc.powerMult);
        gf.knockbackForce *= sc.kbMult;
        emit({ type: 'giant_fireball_cast', x: gf.position.x, z: gf.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'ricochet': {
        caster.facingAngle = baseAngle;
        const ric = this.spawnProjectile(caster, dir.x, dir.z, 'ricochet', emit, undefined, undefined, undefined, sc.powerMult);
        ric.knockbackForce *= sc.kbMult;
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'reflect': {
        caster.reflectShieldTimer = Math.max(caster.reflectShieldTimer, COMBAT.REFLECT_DURATION * sc.durationMult);
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'none', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'blink': {
        caster.facingAngle = baseAngle;
        const fromX = caster.position.x;
        const fromZ = caster.position.z;
        caster.position.x += dir.x * COMBAT.BLINK_DISTANCE;
        caster.position.z += dir.z * COMBAT.BLINK_DISTANCE;
        clampBodyToArena(caster, PHYSICS.ARENA_RADIUS);
        for (const obs of obstacles) {
          if (!obs.alive) continue;
          resolveWizardObstacleCollision(caster, obs, PHYSICS.ARENA_RADIUS);
        }
        caster.prevPosition.copy(caster.position);
        caster.invulnTimer = Math.max(caster.invulnTimer, COMBAT.BLINK_INVULN_SEC);
        caster.blinkHasteTimer = Math.max(caster.blinkHasteTimer, COMBAT.BLINK_HASTE_SEC * sc.durationMult);
        emit({ type: 'blink', wizardId: caster.id, fromX, fromZ, toX: caster.position.x, toZ: caster.position.z });
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'none', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'swap': {
        caster.facingAngle = baseAngle;
        const swapLv = caster.economy ? getSkillLevel(caster.economy, 'swap') : 1;
        const finalSwapDmg = getSwapHitDamage(swapLv);
        this.spawnProjectile(caster, dir.x, dir.z, 'swap_orb', emit, undefined, finalSwapDmg);
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'arcane_collapse': {
        caster.facingAngle = baseAngle;
        this.spawnProjectile(caster, dir.x, dir.z, 'blackhole_orb', emit);
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'homing': {
        caster.facingAngle = baseAngle;
        const hom = this.spawnProjectile(caster, dir.x, dir.z, 'homing_bolt', emit, undefined, undefined, undefined, sc.powerMult);
        hom.knockbackForce *= sc.kbMult;
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'meteor': {
        const dx = targetX - caster.position.x;
        const dz = targetZ - caster.position.z;
        const dist = Math.hypot(dx, dz);
        const clampedDist = Math.min(dist, COMBAT.METEOR_CAST_RANGE);
        caster.facingAngle = baseAngle;
        const dest = clampPointToCircle(
          caster.position.x + dir.x * clampedDist,
          caster.position.z + dir.z * clampedDist,
          PHYSICS.ARENA_RADIUS - 0.6,
        );
        this.meteors.push({
          id: `meteor-${++this.uidCounter}`,
          ownerId: caster.id,
          x: dest.x,
          z: dest.z,
          delaySec: COMBAT.METEOR_DELAY_SEC,
          radius: COMBAT.METEOR_RADIUS,
          damage: Math.round(COMBAT.METEOR_DAMAGE * sc.powerMult * 100) / 100,
          knockback: Math.round(COMBAT.METEOR_KNOCKBACK * sc.kbMult * 100) / 100,
          age: 0,
          impacted: false,
          alive: true,
        });
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'overhead', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'death_coil': {
        caster.facingAngle = baseAngle;
        const fb = this.spawnProjectile(caster, dir.x, dir.z, 'death_coil', emit, undefined, undefined, undefined, sc.powerMult);
        fb.healOnHit = Math.round(COMBAT.DEATH_COIL_HEAL * sc.powerMult * 100) / 100;
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'ice_bolt': {
        caster.facingAngle = baseAngle;
        const lance = this.spawnProjectile(caster, dir.x, dir.z, 'ice_bolt', emit, undefined, undefined, undefined, sc.powerMult);
        lance.knockbackForce *= sc.kbMult;
        emit({ type: 'frost_cast', x: lance.position.x, z: lance.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'ice_armor': {
        const dur = Math.round(COMBAT.ICE_ARMOR_DURATION * sc.durationMult * 100) / 100;
        caster.iceArmorTimer = Math.max(caster.iceArmorTimer, dur);
        emit({ type: 'ice_armor_cast', wizardId: caster.id, x: caster.position.x, z: caster.position.z, duration: dur });
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'none', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'blizzard': {
        const dx = targetX - caster.position.x;
        const dz = targetZ - caster.position.z;
        const dist = Math.hypot(dx, dz);
        const clampedDist = Math.min(dist, COMBAT.BLIZZARD_CAST_RANGE);
        caster.facingAngle = baseAngle;
        const dest = clampPointToCircle(
          caster.position.x + dir.x * clampedDist,
          caster.position.z + dir.z * clampedDist,
          PHYSICS.ARENA_RADIUS - 0.6,
        );
        this.blizzards.push({
          id: `bz-${++this.uidCounter}`,
          ownerId: caster.id,
          x: dest.x,
          z: dest.z,
          radius: COMBAT.BLIZZARD_RADIUS,
          delaySec: COMBAT.BLIZZARD_DELAY_SEC,
          durationSec: COMBAT.BLIZZARD_DURATION_SEC,
          dps: Math.round(COMBAT.BLIZZARD_DPS * sc.powerMult * 100) / 100,
          age: 0,
          active: false,
          alive: true,
        });
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'overhead', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'raise_skeleton': {
        caster.facingAngle = baseAngle;
        const pickPos = (angle: number): { x: number; z: number } => {
          const d =
            COMBAT.SKELETON_MIN_SPAWN_RADIUS +
            this.rng() * (COMBAT.SKELETON_SPAWN_RADIUS - COMBAT.SKELETON_MIN_SPAWN_RADIUS);
          let pt = clampPointToCircle(
            caster.position.x + Math.sin(angle) * d,
            caster.position.z + Math.cos(angle) * d,
            PHYSICS.ARENA_RADIUS - PHYSICS.SKELETON_RADIUS,
          );
          for (const obs of obstacles) {
            if (!obs.alive) continue;
            const odx = pt.x - obs.x;
            const odz = pt.z - obs.z;
            const od = Math.hypot(odx, odz);
            const minD = obs.radius + PHYSICS.SKELETON_RADIUS + 0.15;
            if (od < minD) {
              const onx = od > 1e-4 ? odx / od : 1;
              const onz = od > 1e-4 ? odz / od : 0;
              pt = clampPointToCircle(
                obs.x + onx * minD,
                obs.z + onz * minD,
                PHYSICS.ARENA_RADIUS - PHYSICS.SKELETON_RADIUS,
              );
            }
          }
          return pt;
        };

        const mageAngle = this.rng() * Math.PI * 2;
        const warriorAngle = mageAngle + Math.PI * (0.65 + this.rng() * 0.7);
        const magePos = pickPos(mageAngle);
        const warriorPos = pickPos(warriorAngle);
        const dur = Math.round(COMBAT.SKELETON_DURATION * sc.durationMult * 10) / 10;
        const mageHp = Math.round(COMBAT.SKELETON_MAGE_HP * sc.powerMult);
        const warriorHp = Math.round(COMBAT.SKELETON_WARRIOR_HP * sc.powerMult);

        this.skeletons.push(
          {
            id: `skel-mage-${++this.uidCounter}`,
            summonerId: caster.id,
            isEnemy: caster.isEnemy,
            role: 'mage',
            radius: PHYSICS.SKELETON_RADIUS,
            attractRadius: COMBAT.SKELETON_WARRIOR_ATTRACT_RADIUS,
            fireInterval: COMBAT.SKELETON_FIRE_INTERVAL,
            x: magePos.x,
            z: magePos.z,
            facingAngle: baseAngle,
            maxHp: mageHp,
            hp: mageHp,
            duration: dur,
            alive: true,
            age: 0,
            fireTimer: COMBAT.SKELETON_FIRE_INTERVAL,
            hitFlashSignal: false,
          },
          {
            id: `skel-warrior-${++this.uidCounter}`,
            summonerId: caster.id,
            isEnemy: caster.isEnemy,
            role: 'warrior',
            radius: PHYSICS.SKELETON_RADIUS,
            attractRadius: COMBAT.SKELETON_WARRIOR_ATTRACT_RADIUS,
            fireInterval: COMBAT.SKELETON_FIRE_INTERVAL,
            x: warriorPos.x,
            z: warriorPos.z,
            facingAngle: baseAngle,
            maxHp: warriorHp,
            hp: warriorHp,
            duration: dur,
            alive: true,
            age: 0,
            fireTimer: COMBAT.SKELETON_FIRE_INTERVAL,
            hitFlashSignal: false,
          },
        );
        emit({ type: 'skeleton_spawn', role: 'mage', x: magePos.x, z: magePos.z, isEnemy: caster.isEnemy });
        emit({ type: 'skeleton_spawn', role: 'warrior', x: warriorPos.x, z: warriorPos.z, isEnemy: caster.isEnemy });
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
      case 'crypt_swarm': {
        caster.facingAngle = baseAngle;
        this.cryptSwarms.push({
          id: `swarm-${++this.uidCounter}`,
          ownerId: caster.id,
          isEnemy: caster.isEnemy,
          originX: caster.position.x,
          originZ: caster.position.z,
          dirX: dir.x,
          dirZ: dir.z,
          speed: COMBAT.CRYPT_SWARM_SPEED,
          maxRange: COMBAT.CRYPT_SWARM_RANGE,
          damage: Math.round(COMBAT.CRYPT_SWARM_DAMAGE * sc.powerMult * 100) / 100,
          halfAngleRad: COMBAT.CRYPT_SWARM_HALF_ANGLE_RAD,
          traveled: 0,
          alive: true,
          hitTargetIds: new Set<string>(),
        });
        emit({ type: 'cast', wizardId: caster.id, skillId, animStyle: 'sweep', x: caster.position.x, z: caster.position.z, dirX: dir.x, dirZ: dir.z, isEnemy: caster.isEnemy });
        break;
      }
    }

    // Mirror Scroll: shared 2-charge pool between taking hits and mimicking casts (High-Bot aim)
    const clone = this.mirrorClones.find((mc) => mc.alive && mc.ownerId === caster.id);
    if (clone) {
      this.castMimickedSkillFromMirror(skillId, caster, clone, obstacles, emit);
      clone.remainingCharges -= 1;
      if (clone.remainingCharges <= 0) {
        this.shatterMirrorClone(clone, 'mimic', emit);
      }
    }
  }

  /* ============================================================================
   * Pure Projectile Kinematics & Geometry Helpers
   * ========================================================================== */

  private steerHomingProjectile(
    fb: SimProjectile,
    targetX: number,
    targetZ: number,
    obstacles: StaticCircleObstacle[],
    dt: number,
  ): void {
    const toTx = targetX - fb.position.x;
    const toTz = targetZ - fb.position.z;
    const tDist = Math.hypot(toTx, toTz);
    if (tDist < 1e-4) return;

    let desiredX = toTx / tDist;
    let desiredZ = toTz / tDist;

    const lookahead = Math.min(4.2, tDist);
    for (const obs of obstacles) {
      if ('alive' in obs && !(obs as SimObstacle).alive) continue;
      const ox = obs.x - fb.position.x;
      const oz = obs.z - fb.position.z;
      const oDist = Math.hypot(ox, oz);
      const safeRadius = obs.radius + fb.radius + 0.9;
      if (oDist > lookahead + obs.radius || oDist < 1e-4) continue;

      const forwardProj = ox * desiredX + oz * desiredZ;
      if (forwardProj < -obs.radius * 0.4) continue;

      const clampedProj = Math.max(0, Math.min(lookahead, forwardProj));
      const perpX = ox - desiredX * clampedProj;
      const perpZ = oz - desiredZ * clampedProj;
      const perpDist = Math.hypot(perpX, perpZ);

      if (perpDist < safeRadius || oDist < safeRadius) {
        const unx = ox / oDist;
        const unz = oz / oDist;
        const tan1X = -unz;
        const tan1Z = unx;
        const tan2X = unz;
        const tan2Z = -unx;
        const score1 =
          tan1X * fb.direction.x + tan1Z * fb.direction.z + (tan1X * desiredX + tan1Z * desiredZ) * 0.5;
        const score2 =
          tan2X * fb.direction.x + tan2Z * fb.direction.z + (tan2X * desiredX + tan2Z * desiredZ) * 0.5;
        const bestTanX = score1 >= score2 ? tan1X : tan2X;
        const bestTanZ = score1 >= score2 ? tan1Z : tan2Z;
        const urgency = Math.max(0.25, 1 - (oDist - obs.radius) / (lookahead + 0.5));
        desiredX += bestTanX * urgency * 2.8 - unx * urgency * 1.4;
        desiredZ += bestTanZ * urgency * 2.8 - unz * urgency * 1.4;
      }
    }

    const dLen = Math.hypot(desiredX, desiredZ);
    if (dLen > 1e-4) {
      desiredX /= dLen;
      desiredZ /= dLen;
    }

    const curAngle = Math.atan2(fb.direction.x, fb.direction.z);
    const targetAngle = Math.atan2(desiredX, desiredZ);
    let diff = targetAngle - curAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const maxTurn = COMBAT.HOMING_TURN_RATE * dt;
    const nextAngle = curAngle + Math.max(-maxTurn, Math.min(maxTurn, diff));
    fb.direction.x = Math.sin(nextAngle);
    fb.direction.z = Math.cos(nextAngle);
  }

  private attractProjectileToward(fb: SimProjectile, targetX: number, targetZ: number, dt: number): void {
    const dx = targetX - fb.position.x;
    const dz = targetZ - fb.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-4) return;
    const blend = Math.min(1, dt * 26);
    const bx = fb.direction.x + (dx / dist - fb.direction.x) * blend;
    const bz = fb.direction.z + (dz / dist - fb.direction.z) * blend;
    const bLen = Math.hypot(bx, bz) || 1;
    fb.direction.x = bx / bLen;
    fb.direction.z = bz / bLen;
  }

  private stepProjectilePhysics(fb: SimProjectile, dt: number): void {
    if (!fb.alive) return;
    fb.age += dt;
    if (fb.age >= fb.maxLifetime) {
      fb.alive = false;
      return;
    }
    if (fb.kind === 'homing_bolt' && fb.speed < COMBAT.HOMING_MAX_SPEED) {
      fb.speed = Math.min(COMBAT.HOMING_MAX_SPEED, fb.speed + COMBAT.HOMING_ACCEL_PER_SEC * dt);
    }
    if (fb.bounceIgnoreTicks > 0) {
      fb.bounceIgnoreTicks -= 1;
      if (fb.bounceIgnoreTicks === 0) fb.lastBounceId = null;
    }
    const stepDist = fb.speed * dt;
    if (fb.maxDistance < Infinity && fb.traveledDistance + stepDist >= fb.maxDistance - 1e-5) {
      const rem = Math.max(0, fb.maxDistance - fb.traveledDistance);
      fb.position.x += fb.direction.x * rem;
      fb.position.z += fb.direction.z * rem;
      fb.traveledDistance = fb.maxDistance;
      fb.reachedMaxDistance = true;
      return;
    }
    fb.position.x += fb.direction.x * stepDist;
    fb.position.z += fb.direction.z * stepDist;
    fb.traveledDistance += stepDist;

    if (fb.kind === 'death_coil' && fb.deathCoilRedirected) {
      fb.postTurnTraveled += stepDist;
      if (fb.postTurnTraveled >= COMBAT.DEATH_COIL_POST_TURN_MAX_DISTANCE - 1e-5) {
        fb.reachedMaxDistance = true;
      }
    }
  }

  private applyProjectileBounce(
    fb: SimProjectile,
    hitX: number,
    hitZ: number,
    hitRadius: number,
    hitId: string,
  ): boolean {
    if (fb.bouncesRemaining <= 0) {
      fb.alive = false;
      return false;
    }
    const nx = fb.position.x - hitX;
    const nz = fb.position.z - hitZ;
    const nLen = Math.hypot(nx, nz) || 1;
    const unx = nx / nLen;
    const unz = nz / nLen;
    const reflected = reflectDirectionXZ(fb.direction.x, fb.direction.z, unx, unz);
    fb.direction.x = reflected.x;
    fb.direction.z = reflected.z;

    const safeDist = hitRadius + fb.radius + 0.08;
    fb.position.x = hitX + unx * safeDist;
    fb.position.z = hitZ + unz * safeDist;
    fb.prevPosition.x = fb.position.x;
    fb.prevPosition.z = fb.position.z;

    fb.bounceCount += 1;
    fb.bouncesRemaining -= 1;
    fb.lastBounceId = hitId;
    fb.bounceIgnoreTicks = 4;
    if (fb.bounceCount >= 1) {
      fb.damage = fb.bouncedDamage;
    }
    return true;
  }

  private bounceProjectileOffArenaBoundary(fb: SimProjectile): boolean {
    if (fb.kind !== 'ricochet' || fb.boundaryBounceUsed || fb.bouncesRemaining <= 0) return false;
    const dist = Math.hypot(fb.position.x, fb.position.z);
    if (dist < 1e-4) return false;
    const reflected = reflectDirectionXZ(
      fb.direction.x,
      fb.direction.z,
      -fb.position.x / dist,
      -fb.position.z / dist,
    );
    fb.direction.x = reflected.x;
    fb.direction.z = reflected.z;

    const safeR = Math.max(0.5, PHYSICS.ARENA_RADIUS - fb.radius - 0.12);
    fb.position.x = (fb.position.x / dist) * safeR;
    fb.position.z = (fb.position.z / dist) * safeR;
    fb.prevPosition.x = fb.position.x;
    fb.prevPosition.z = fb.position.z;

    fb.boundaryBounceUsed = true;
    fb.bounceCount += 1;
    fb.bouncesRemaining -= 1;
    fb.damage = fb.bouncedDamage;
    return true;
  }

  private reflectProjectile(fb: SimProjectile, wizard: SimWizardState): void {
    fb.direction.x = -fb.direction.x;
    fb.direction.z = -fb.direction.z;
    fb.speed *= COMBAT.REFLECT_SPEED_MULTIPLIER;
    fb.damage = Math.round(fb.damage * COMBAT.REFLECT_DAMAGE_MULTIPLIER * 100) / 100;
    fb.ownerId = wizard.id;
    fb.friendlyOwnerId = null;
    fb.isEnemy = wizard.isEnemy;
    fb.volleyId = `reflected-${fb.id}-${++fb.reflectedCount}`;
    fb.age = 0;
    fb.traveledDistance = 0;
    fb.deathCoilRedirected = false;
    fb.postTurnTraveled = 0;

    const safeDist = wizard.radius + fb.radius + 0.16;
    fb.position.x = wizard.position.x + fb.direction.x * safeDist;
    fb.position.z = wizard.position.z + fb.direction.z * safeDist;
    fb.prevPosition.x = fb.position.x;
    fb.prevPosition.z = fb.position.z;
  }

  private swarmHitsTarget(
    sw: SimCryptSwarm,
    targetId: string,
    tx: number,
    tz: number,
    tRadius: number,
  ): boolean {
    if (!sw.alive || sw.hitTargetIds.has(targetId)) return false;
    const dx = tx - sw.originX;
    const dz = tz - sw.originZ;
    const dist = Math.hypot(dx, dz);
    const bandHalfThickness = 0.75 + tRadius;
    if (Math.abs(dist - sw.traveled) > bandHalfThickness || dist > sw.maxRange + tRadius) {
      return false;
    }
    if (dist < 0.2) return true;
    const dot = (dx / dist) * sw.dirX + (dz / dist) * sw.dirZ;
    const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
    const angularTolerance = Math.asin(Math.min(1, tRadius / Math.max(0.5, dist)));
    return angle <= sw.halfAngleRad + angularTolerance;
  }
}
