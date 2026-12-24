import {
  COMBAT,
  PHYSICS,
  SKILL_CATALOG,
  SKILL_SCHOOLS,
  type ConfigurableSkillId,
  type ProjectileKind,
  type SkillId,
} from '../config/constants.ts';
import { ECONOMY, type ConsumableId } from '../config/economy.ts';
import { SimVector, type StaticCircleObstacle } from '../core/Physics.ts';

export type BotDifficulty = 'low' | 'medium' | 'high';

export const BOT_DIFFICULTY_LABELS: Record<BotDifficulty, string> = {
  low: '低级',
  medium: '中级',
  high: '高级',
};

export interface BotActorView {
  id: string;
  alive: boolean;
  hp: number;
  maxHp: number;
  radius: number;
  position: { x: number; z: number };
  finalVelocity: { x: number; z: number };
  inBlackHole: boolean;
  inBlizzard: boolean;
  chillStacks: number;
  iceArmorTimer: number;
  reflectShieldTimer: number;
  invulnTimer?: number;
  consumableReady?: ConsumableId | null;
  frenzyScrollTimer?: number;
  flamewalkTimer?: number;
  flashScrollTimer?: number;
  facePoint?(x: number, z: number): void;
}

export interface BotProjectileView {
  alive: boolean;
  ownerId: string;
  friendlyOwnerId: string | null;
  kind: ProjectileKind;
  speed: number;
  radius: number;
  position: { x: number; z: number };
  direction: { x: number; z: number };
}

export interface BotBlackHoleView {
  alive: boolean;
  x: number;
  z: number;
  pullRadius: number;
}

export interface BotZoneHazardView {
  alive: boolean;
  ownerId: string;
  x: number;
  z: number;
  radius: number;
  impacted?: boolean;
}

export interface BotCastDecision {
  skillId: SkillId;
  targetX: number;
  targetZ: number;
}

interface DifficultyProfile {
  moveScale: number;
  aimSpreadDeg: number;
  leadFactor: number;
  castIntervalMin: number;
  castIntervalMax: number;
  reflectInterval: number;
  reflectChance: number;
  dodgeProjectiles: boolean;
  dodgeRange: number;
  dodgeUrgency: number;
  dodgeMeteors: boolean;
  centerControl: boolean;
  clutchBlink: boolean;
  tacticalSkillScoring: boolean;
}

const DIFFICULTY_PROFILES: Record<BotDifficulty, DifficultyProfile> = {
  low: {
    moveScale: 0.78,
    aimSpreadDeg: 13.0,
    leadFactor: 0.0,
    castIntervalMin: 0.95,
    castIntervalMax: 1.65,
    reflectInterval: 0.24,
    reflectChance: 0.35,
    dodgeProjectiles: false,
    dodgeRange: 0,
    dodgeUrgency: 0,
    dodgeMeteors: false,
    centerControl: false,
    clutchBlink: false,
    tacticalSkillScoring: false,
  },
  medium: {
    moveScale: 0.95,
    aimSpreadDeg: 4.8,
    leadFactor: 0.55,
    castIntervalMin: 0.44,
    castIntervalMax: 0.78,
    reflectInterval: 0.12,
    reflectChance: 0.68,
    dodgeProjectiles: true,
    dodgeRange: 7.5,
    dodgeUrgency: 2.3,
    dodgeMeteors: true,
    centerControl: false,
    clutchBlink: true,
    tacticalSkillScoring: true,
  },
  high: {
    moveScale: 1.0,
    aimSpreadDeg: 1.4,
    leadFactor: 0.88,
    castIntervalMin: 0.2,
    castIntervalMax: 0.36,
    reflectInterval: 0.05,
    reflectChance: 0.93,
    dodgeProjectiles: true,
    dodgeRange: 10.0,
    dodgeUrgency: 3.4,
    dodgeMeteors: true,
    centerControl: true,
    clutchBlink: true,
    tacticalSkillScoring: true,
  },
};

/**
 * Picks a valid 5-school skill-tree loadout for the Bot:
 * Fixed Fireball + 4 skills chosen from 4 DISTINCT schools (at most 1 per school).
 */
export function pickRandomBotLoadout(
  rng: () => number = Math.random,
): [SkillId, ConfigurableSkillId, ConfigurableSkillId, ConfigurableSkillId, ConfigurableSkillId] {
  const schools = [...SKILL_SCHOOLS];
  for (let i = schools.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = schools[i];
    schools[i] = schools[j];
    schools[j] = tmp;
  }

  const chosen: ConfigurableSkillId[] = [];
  for (let i = 0; i < 4; i++) {
    const schoolSkills = schools[i].skills;
    const pick = schoolSkills[Math.floor(rng() * schoolSkills.length)];
    chosen.push(pick);
  }

  return ['fireball', chosen[0], chosen[1], chosen[2], chosen[3]];
}

/**
 * Multi-tier AI Warlock controller (Low / Medium / High) obeying the 5-school skill tree.
 * Supports both 1v1 (Player vs Bot) and N-bot Free-For-All simulations seamlessly.
 */
export class BotController {
  public difficulty: BotDifficulty;
  public skills: SkillId[] = pickRandomBotLoadout();
  public cooldowns: number[] = [0, 0, 0, 0, 0];
  public lastCastSkill: SkillId | null = null;
  private cooldownResolver: ((skillId: SkillId) => number) | null = null;

  private strafeSign = 1;
  private strafeTimer = 1.6;
  private castDecisionTimer = 1.1;
  private reflectCheckTimer = 0.2;
  private readonly moveDir = new SimVector(0, 0, 0);

  constructor(difficulty: BotDifficulty = 'low') {
    this.difficulty = difficulty;
  }

  public setDifficulty(next: BotDifficulty): void {
    this.difficulty = next;
  }

  public resetWithRandomLoadout(rng: () => number = Math.random): void {
    this.cooldownResolver = null;
    this.skills = pickRandomBotLoadout(rng);
    this.resetRoundTimers(rng);
  }

  /** Sets a custom economy-mode skill list (1..5 skills) and optional scaled cooldown resolver. */
  public setCustomLoadout(
    skills: SkillId[],
    cooldownResolver: ((skillId: SkillId) => number) | null = null,
    rng: () => number = Math.random,
  ): void {
    this.skills = skills.length > 0 ? [...skills] : ['fireball'];
    this.cooldownResolver = cooldownResolver;
    this.resetRoundTimers(rng);
  }

  private resetRoundTimers(rng: () => number): void {
    const prof = DIFFICULTY_PROFILES[this.difficulty];
    const scale = this.difficulty === 'high' ? 0.35 : this.difficulty === 'medium' ? 0.65 : 1.0;
    const baseStaggers = [0.4, 1.2, 1.8, 2.2, 2.6];
    this.cooldowns = this.skills.map((_, idx) => (baseStaggers[idx] ?? 2.0) * scale);
    this.lastCastSkill = null;
    this.strafeSign = rng() < 0.5 ? 1 : -1;
    this.strafeTimer = 1.1 + rng() * 1.3;
    this.castDecisionTimer =
      prof.castIntervalMin + rng() * (prof.castIntervalMax - prof.castIntervalMin);
    this.reflectCheckTimer = prof.reflectInterval;
    this.moveDir.set(0, 0, 0);
  }

  public clampFireballCooldown(maxCd: number): void {
    const idx = this.skills.indexOf('fireball');
    if (idx !== -1 && this.cooldowns[idx] > maxCd) {
      this.cooldowns[idx] = maxCd;
    }
  }

  private getCooldownFor(skillId: SkillId, frenzyActive = false): number {
    if (skillId === 'fireball' && frenzyActive) {
      return ECONOMY.FRENZY_FIREBALL_COOLDOWN;
    }
    return this.cooldownResolver ? this.cooldownResolver(skillId) : SKILL_CATALOG[skillId].cooldown;
  }

  /**
   * Strict whitelist check: guarantees Bot can ONLY ever cast from its locked
   * match loadout (Fireball + 4 distinct-school skills = 5 skills total).
   */
  public hasSkill(skillId: SkillId): boolean {
    return this.skills.includes(skillId);
  }

  public getLoadoutSummary(): string {
    const chosen = this.skills
      .slice(1)
      .map((id) => SKILL_CATALOG[id].name)
      .join(' / ');
    return chosen.length > 0 ? `火球 + ${chosen}` : '火球';
  }

  public update(
    bot: BotActorView,
    enemiesOrSingle: BotActorView | BotActorView[],
    safeRadius: number,
    obstacles: StaticCircleObstacle[],
    projectiles: BotProjectileView[],
    blackHoles: BotBlackHoleView[],
    blizzards: BotZoneHazardView[],
    meteors: BotZoneHazardView[],
    dt: number,
    rng: () => number = Math.random,
  ): { moveX: number; moveZ: number; cast: BotCastDecision | null; useConsumable: boolean } {
    for (let i = 0; i < this.skills.length; i++) {
      if (this.cooldowns[i] > 0) {
        this.cooldowns[i] = Math.max(0, this.cooldowns[i] - dt);
      }
    }

    if (!bot.alive) {
      return { moveX: 0, moveZ: 0, cast: null, useConsumable: false };
    }

    const target = this.pickPrimaryTarget(bot, enemiesOrSingle);
    if (!target) {
      return { moveX: 0, moveZ: 0, cast: null, useConsumable: false };
    }

    bot.facePoint?.(target.position.x, target.position.z);

    const prof = DIFFICULTY_PROFILES[this.difficulty];
    const useConsumable = this.shouldUseConsumable(bot, target, safeRadius, projectiles);
    const frenzyActive =
      (bot.frenzyScrollTimer ?? 0) > 0 || (useConsumable && bot.consumableReady === 'frenzy_scroll');

    const move = this.computeMoveDirection(
      bot,
      target,
      safeRadius,
      obstacles,
      projectiles,
      blackHoles,
      blizzards,
      meteors,
      prof,
      dt,
      rng,
    );

    // 1. Reactive Spell Reflect against imminent incoming projectiles
    this.reflectCheckTimer -= dt;
    if (this.reflectCheckTimer <= 0) {
      this.reflectCheckTimer = prof.reflectInterval;
      const reflectIdx = this.skills.indexOf('reflect');
      if (reflectIdx !== -1 && this.cooldowns[reflectIdx] <= 0 && bot.reflectShieldTimer <= 0) {
        const threatRange = this.difficulty === 'high' ? 6.2 : this.difficulty === 'medium' ? 5.2 : 4.6;
        const threat = this.findIncomingThreat(bot, projectiles, threatRange);
        if (threat && rng() < prof.reflectChance) {
          this.cooldowns[reflectIdx] = this.getCooldownFor('reflect', frenzyActive);
          this.lastCastSkill = 'reflect';
          return {
            moveX: move.x,
            moveZ: move.z,
            cast: { skillId: 'reflect', targetX: target.position.x, targetZ: target.position.z },
            useConsumable,
          };
        }
      }

      // Medium/High clutch defensive reaction: Ice Armor or Blink out of imminent Meteor / heavy hit!
      if (prof.clutchBlink) {
        const urgentMeteor = this.findThreateningMeteor(bot, meteors);
        const blinkIdx = this.skills.indexOf('blink');
        if (urgentMeteor && blinkIdx !== -1 && this.cooldowns[blinkIdx] <= 0) {
          const dx = bot.position.x - urgentMeteor.x;
          const dz = bot.position.z - urgentMeteor.z;
          const d = Math.hypot(dx, dz) || 1;
          // Blend away from meteor + toward safe center
          const escX = (dx / d) * 1.4 + (-bot.position.x / (Math.hypot(bot.position.x, bot.position.z) || 1)) * 0.8;
          const escZ = (dz / d) * 1.4 + (-bot.position.z / (Math.hypot(bot.position.x, bot.position.z) || 1)) * 0.8;
          this.cooldowns[blinkIdx] = this.getCooldownFor('blink', frenzyActive);
          this.lastCastSkill = 'blink';
          return {
            moveX: move.x,
            moveZ: move.z,
            cast: {
              skillId: 'blink',
              targetX: bot.position.x + escX * 8,
              targetZ: bot.position.z + escZ * 8,
            },
            useConsumable,
          };
        }

        const armorIdx = this.skills.indexOf('ice_armor');
        if (
          armorIdx !== -1 &&
          this.cooldowns[armorIdx] <= 0 &&
          bot.iceArmorTimer <= 0 &&
          (urgentMeteor || this.findIncomingThreat(bot, projectiles, 6.0))
        ) {
          this.cooldowns[armorIdx] = this.getCooldownFor('ice_armor', frenzyActive);
          this.lastCastSkill = 'ice_armor';
          return {
            moveX: move.x,
            moveZ: move.z,
            cast: { skillId: 'ice_armor', targetX: target.position.x, targetZ: target.position.z },
            useConsumable,
          };
        }
      }
    }

    // 2. Offensive / tactical skill selection
    if (frenzyActive && this.castDecisionTimer > 0.1) {
      this.castDecisionTimer = 0.08;
    }
    this.castDecisionTimer -= dt;
    let cast: BotCastDecision | null = null;
    if (this.castDecisionTimer <= 0) {
      this.castDecisionTimer = frenzyActive
        ? 0.06 + rng() * 0.05
        : prof.castIntervalMin + rng() * (prof.castIntervalMax - prof.castIntervalMin);
      cast = this.pickSkillToCast(bot, target, enemiesOrSingle, safeRadius, prof, rng, frenzyActive);
      if (cast) {
        this.lastCastSkill = cast.skillId;
      }
    }

    return { moveX: move.x, moveZ: move.z, cast, useConsumable };
  }

  private shouldUseConsumable(
    bot: BotActorView,
    target: BotActorView,
    safeRadius: number,
    projectiles: BotProjectileView[],
  ): boolean {
    const scroll = bot.consumableReady;
    if (!scroll) return false;

    const distFromCenter = Math.hypot(bot.position.x, bot.position.z);
    const distToTarget = Math.hypot(
      target.position.x - bot.position.x,
      target.position.z - bot.position.z,
    );

    switch (scroll) {
      case 'flash_scroll': {
        if (
          (bot.flashScrollTimer ?? 0) > 0 ||
          bot.reflectShieldTimer > 0 ||
          (bot.invulnTimer ?? 0) > 0
        ) {
          return false;
        }
        return this.findIncomingThreat(bot, projectiles, 6.8) !== null;
      }
      case 'flamewalk_scroll': {
        if ((bot.flamewalkTimer ?? 0) > 0) return false;
        if (distFromCenter > safeRadius - 0.25) return true;
        if (
          bot.hp < bot.maxHp * 0.72 &&
          safeRadius < PHYSICS.ARENA_RADIUS - 0.5 &&
          distFromCenter > safeRadius - 2.4
        ) {
          return true;
        }
        return false;
      }
      case 'frenzy_scroll': {
        if ((bot.frenzyScrollTimer ?? 0) > 0) return false;
        return distFromCenter < safeRadius - 0.8 && distToTarget <= 13.8;
      }
      case 'mirror_scroll': {
        if (distFromCenter >= safeRadius - 0.8 || distToTarget > 14.5) return false;
        for (let i = 0; i < this.skills.length; i++) {
          const id = this.skills[i];
          if (id === 'reflect' || id === 'blink' || id === 'ice_armor' || id === 'swap') continue;
          if (this.cooldowns[i] <= 0.35) return true;
        }
        return false;
      }
      default:
        return false;
    }
  }

  private pickPrimaryTarget(
    bot: BotActorView,
    enemiesOrSingle: BotActorView | BotActorView[],
  ): BotActorView | null {
    if (!Array.isArray(enemiesOrSingle)) {
      return enemiesOrSingle.alive && enemiesOrSingle.id !== bot.id ? enemiesOrSingle : null;
    }

    let best: BotActorView | null = null;
    let bestScore = Infinity;
    for (const e of enemiesOrSingle) {
      if (!e.alive || e.id === bot.id) continue;
      const dist = Math.hypot(e.position.x - bot.position.x, e.position.z - bot.position.z);
      // High difficulty prioritizes wounded / isolated targets slightly more
      const hpWeight = this.difficulty === 'high' ? e.hp * 0.09 : this.difficulty === 'medium' ? e.hp * 0.04 : 0;
      const score = dist + hpWeight;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  private computeMoveDirection(
    bot: BotActorView,
    target: BotActorView,
    safeRadius: number,
    obstacles: StaticCircleObstacle[],
    projectiles: BotProjectileView[],
    blackHoles: BotBlackHoleView[],
    blizzards: BotZoneHazardView[],
    meteors: BotZoneHazardView[],
    prof: DifficultyProfile,
    dt: number,
    rng: () => number,
  ): SimVector {
    this.strafeTimer -= dt;
    if (this.strafeTimer <= 0) {
      this.strafeSign = rng() < 0.5 ? 1 : -1;
      this.strafeTimer =
        this.difficulty === 'high'
          ? 0.65 + rng() * 0.85
          : this.difficulty === 'medium'
            ? 1.0 + rng() * 1.1
            : 1.6 + rng() * 1.6;
    }

    const distFromCenter = Math.hypot(bot.position.x, bot.position.z);
    const toTargetX = target.position.x - bot.position.x;
    const toTargetZ = target.position.z - bot.position.z;
    const distToTarget = Math.hypot(toTargetX, toTargetZ) || 1;
    const dirTx = toTargetX / distToTarget;
    const dirTz = toTargetZ / distToTarget;

    let steerX = 0;
    let steerZ = 0;

    // 1. Safe-zone boundary control (during Flamewalk, intentionally dip into lava if wounded to heal!)
    const margin = this.difficulty === 'high' ? 2.8 : 2.2;
    const safeLimit = Math.max(1.0, safeRadius - margin);
    const flamewalking = (bot.flamewalkTimer ?? 0) > 0.35;
    if (
      flamewalking &&
      bot.hp < bot.maxHp * 0.88 &&
      safeRadius < PHYSICS.ARENA_RADIUS - 0.5 &&
      distFromCenter > 0.1
    ) {
      // Gently hug the outer lava rim to absorb healing while strafing
      if (distFromCenter < safeRadius + 0.45) {
        steerX += (bot.position.x / distFromCenter) * 1.8;
        steerZ += (bot.position.z / distFromCenter) * 1.8;
      } else {
        steerX += -dirTz * this.strafeSign * 1.1;
        steerZ += dirTx * this.strafeSign * 1.1;
      }
    } else if (!flamewalking && distFromCenter > safeLimit && distFromCenter > 0.1) {
      const urgency = distFromCenter > safeRadius ? 4.2 : 2.6;
      steerX += (-bot.position.x / distFromCenter) * urgency;
      steerZ += (-bot.position.z / distFromCenter) * urgency;
    } else {
      // Combat spacing & strafing
      const preferredMax = this.difficulty === 'high' ? 11.0 : 12.5;
      const preferredMin = this.difficulty === 'high' ? 5.8 : 6.5;
      if (distToTarget > preferredMax) {
        steerX += dirTx * 0.95;
        steerZ += dirTz * 0.95;
      } else if (distToTarget < preferredMin) {
        steerX -= dirTx * 0.9;
        steerZ -= dirTz * 0.9;
      }
      steerX += -dirTz * this.strafeSign * 0.85;
      steerZ += dirTx * this.strafeSign * 0.85;

      // High-tier center control: subtly claim inner ring so knockbacks punt foes into lava!
      if (prof.centerControl && distFromCenter > safeRadius * 0.38 && distFromCenter > 0.5) {
        steerX += (-bot.position.x / distFromCenter) * 0.55;
        steerZ += (-bot.position.z / distFromCenter) * 0.55;
      }
    }

    // 2. Active projectile side-step dodging (Medium & High)
    if (prof.dodgeProjectiles) {
      for (const fb of projectiles) {
        if (!fb.alive || fb.ownerId === bot.id || fb.friendlyOwnerId === bot.id) continue;
        const rx = bot.position.x - fb.position.x;
        const rz = bot.position.z - fb.position.z;
        const dist = Math.hypot(rx, rz);
        if (dist > prof.dodgeRange || dist < 0.1) continue;

        const forwardProj = rx * fb.direction.x + rz * fb.direction.z;
        if (forwardProj < 0) continue; // already passed

        const perpX = rx - fb.direction.x * forwardProj;
        const perpZ = rz - fb.direction.z * forwardProj;
        const perpDist = Math.hypot(perpX, perpZ);
        const dangerWidth = fb.radius + bot.radius + 0.95;

        if (perpDist < dangerWidth) {
          // Sidestep perpendicular to projectile trajectory; pick side closer to center when ambiguous
          let sideX: number;
          let sideZ: number;
          if (perpDist > 0.08) {
            sideX = perpX / perpDist;
            sideZ = perpZ / perpDist;
          } else {
            const p1x = -fb.direction.z;
            const p1z = fb.direction.x;
            const d1 = Math.hypot(bot.position.x + p1x * 2, bot.position.z + p1z * 2);
            const d2 = Math.hypot(bot.position.x - p1x * 2, bot.position.z - p1z * 2);
            sideX = d1 <= d2 ? p1x : -p1x;
            sideZ = d1 <= d2 ? p1z : -p1z;
          }
          const closeness = 1 - dist / prof.dodgeRange;
          const weight = prof.dodgeUrgency * (0.65 + closeness * 0.9);
          steerX += sideX * weight;
          steerZ += sideZ * weight;
        }
      }
    }

    // 3. Escape Black Holes
    for (const bh of blackHoles) {
      if (!bh.alive) continue;
      const dx = bot.position.x - bh.x;
      const dz = bot.position.z - bh.z;
      const d = Math.hypot(dx, dz);
      if (d < bh.pullRadius + 0.7 && d > 0.08) {
        const w = this.difficulty === 'high' ? 2.6 : 1.9;
        steerX += (dx / d) * w;
        steerZ += (dz / d) * w;
      }
    }

    // 4. Escape enemy Blizzards
    for (const bz of blizzards) {
      if (!bz.alive || bz.ownerId === bot.id) continue;
      const dx = bot.position.x - bz.x;
      const dz = bot.position.z - bz.z;
      const d = Math.hypot(dx, dz);
      if (d < bz.radius + 0.8 && d > 0.08) {
        const w = this.difficulty === 'high' ? 3.2 : 2.1;
        steerX += (dx / d) * w;
        steerZ += (dz / d) * w;
      }
    }

    // 5. Escape incoming Meteors (Medium & High)
    if (prof.dodgeMeteors) {
      for (const m of meteors) {
        if (!m.alive || m.impacted || m.ownerId === bot.id) continue;
        const dx = bot.position.x - m.x;
        const dz = bot.position.z - m.z;
        const d = Math.hypot(dx, dz);
        if (d < m.radius + 1.1) {
          const nx = d > 0.08 ? dx / d : -bot.position.x / (distFromCenter || 1);
          const nz = d > 0.08 ? dz / d : -bot.position.z / (distFromCenter || 1);
          const w = this.difficulty === 'high' ? 4.5 : 3.2;
          steerX += nx * w;
          steerZ += nz * w;
        }
      }
    }

    // 6. Avoid solid terrain obstacles
    for (const obs of obstacles) {
      const dx = bot.position.x - obs.x;
      const dz = bot.position.z - obs.z;
      const d = Math.hypot(dx, dz);
      const avoidDist = obs.radius + bot.radius + 1.2;
      if (d < avoidDist && d > 0.05) {
        const push = (avoidDist - d) / avoidDist;
        steerX += (dx / d) * push * 2.0;
        steerZ += (dz / d) * push * 2.0;
      }
    }

    const len = Math.hypot(steerX, steerZ);
    if (len > 0.05) {
      this.moveDir.set((steerX / len) * prof.moveScale, 0, (steerZ / len) * prof.moveScale);
    } else {
      this.moveDir.set(0, 0, 0);
    }
    return this.moveDir;
  }

  private findIncomingThreat(
    bot: BotActorView,
    projectiles: BotProjectileView[],
    maxDist: number,
  ): BotProjectileView | null {
    let closest: BotProjectileView | null = null;
    let closestDist = Infinity;
    for (const fb of projectiles) {
      if (!fb.alive || fb.ownerId === bot.id || fb.friendlyOwnerId === bot.id) continue;
      const dx = bot.position.x - fb.position.x;
      const dz = bot.position.z - fb.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > maxDist || dist < 0.2) continue;
      const dot = (dx / dist) * fb.direction.x + (dz / dist) * fb.direction.z;
      if (dot > 0.85 && dist < closestDist) {
        closestDist = dist;
        closest = fb;
      }
    }
    return closest;
  }

  private findThreateningMeteor(
    bot: BotActorView,
    meteors: BotZoneHazardView[],
  ): BotZoneHazardView | null {
    for (const m of meteors) {
      if (!m.alive || m.impacted || m.ownerId === bot.id) continue;
      const d = Math.hypot(bot.position.x - m.x, bot.position.z - m.z);
      if (d <= m.radius + bot.radius * 0.6) {
        return m;
      }
    }
    return null;
  }

  private computeAimPoint(
    bot: BotActorView,
    target: BotActorView,
    skillId: SkillId,
    prof: DifficultyProfile,
    rng: () => number,
  ): { x: number; z: number } {
    const dist = Math.hypot(target.position.x - bot.position.x, target.position.z - bot.position.z);
    let leadTime = 0;

    if (prof.leadFactor > 0) {
      if (skillId === 'meteor') {
        leadTime = COMBAT.METEOR_DELAY_SEC * 0.45 * prof.leadFactor;
      } else if (skillId === 'blizzard') {
        leadTime = COMBAT.BLIZZARD_DELAY_SEC * 0.45 * prof.leadFactor;
      } else {
        const projSpeed = this.getSkillProjectileSpeed(skillId);
        if (projSpeed > 0) {
          leadTime = Math.min(1.1, dist / projSpeed) * prof.leadFactor;
        }
      }
    }

    const predX = target.position.x + target.finalVelocity.x * leadTime;
    const predZ = target.position.z + target.finalVelocity.z * leadTime;

    const dx = predX - bot.position.x;
    const dz = predZ - bot.position.z;
    const predDist = Math.hypot(dx, dz) || 1;
    const angle =
      Math.atan2(dx, dz) + ((rng() * 2 - 1) * prof.aimSpreadDeg * Math.PI) / 180;
    return {
      x: bot.position.x + Math.sin(angle) * predDist,
      z: bot.position.z + Math.cos(angle) * predDist,
    };
  }

  private getSkillProjectileSpeed(skillId: SkillId): number {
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

  private pickSkillToCast(
    bot: BotActorView,
    target: BotActorView,
    enemies: BotActorView | BotActorView[],
    safeRadius: number,
    prof: DifficultyProfile,
    rng: () => number,
    frenzyActive = false,
  ): BotCastDecision | null {
    const distToTarget = Math.hypot(
      target.position.x - bot.position.x,
      target.position.z - bot.position.z,
    );
    const distFromCenter = Math.hypot(bot.position.x, bot.position.z);
    const targetDistFromCenter = Math.hypot(target.position.x, target.position.z);
    const inLavaDanger = distFromCenter > Math.max(1, safeRadius - 0.9);

    // Emergency Blink back into safe zone
    if (inLavaDanger) {
      const blinkIdx = this.skills.indexOf('blink');
      if (blinkIdx !== -1 && this.cooldowns[blinkIdx] <= 0) {
        this.cooldowns[blinkIdx] = this.getCooldownFor('blink');
        return { skillId: 'blink', targetX: 0, targetZ: 0 };
      }

      // Emergency Swap rescue: swap with a safe enemy in range, or fire inward to teleport 5 cells + gain shield!
      const swapIdx = this.skills.indexOf('swap');
      if (prof.tacticalSkillScoring && swapIdx !== -1 && this.cooldowns[swapIdx] <= 0) {
        // The weakest/closest enemy may be burning too. Look for a safe landing instead.
        let rescue: BotActorView | null = null;
        let bestRadius = safeRadius - 1.2;
        for (const e of Array.isArray(enemies) ? enemies : [enemies]) {
          if (!e.alive || e.id === bot.id || e.reflectShieldTimer > 0 || e.flashScrollTimer || e.invulnTimer) continue;
          const range = Math.hypot(e.position.x - bot.position.x, e.position.z - bot.position.z);
          if (range > COMBAT.SWAP_MAX_DISTANCE + e.radius) continue;
          const lead = range / COMBAT.SWAP_SPEED * prof.leadFactor;
          const radius = Math.hypot(e.position.x + e.finalVelocity.x * lead, e.position.z + e.finalVelocity.z * lead);
          if (radius < bestRadius) {
            rescue = e;
            bestRadius = radius;
          }
        }
        if (rescue) {
          this.cooldowns[swapIdx] = this.getCooldownFor('swap');
          const aimed = this.computeAimPoint(bot, rescue, 'swap', prof, rng);
          return { skillId: 'swap', targetX: aimed.x, targetZ: aimed.z };
        }
        if (distFromCenter > safeRadius + 0.3) {
          this.cooldowns[swapIdx] = this.getCooldownFor('swap');
          return { skillId: 'swap', targetX: 0, targetZ: 0 };
        }
      }
    }

    let chosenIdx = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < this.skills.length; i++) {
      if (this.cooldowns[i] > 0) continue;
      const id = this.skills[i];
      if (id === 'reflect') continue; // Reactive only
      if (id === 'swap') {
        if (distToTarget > COMBAT.SWAP_MAX_DISTANCE + 1.2) continue;
        const targetOutside = targetDistFromCenter > safeRadius - 1.5;
        // Never swap self into lava or a strictly worse outer rim position
        if (targetOutside && distFromCenter < targetDistFromCenter - 1.0) continue;
        if (
          prof.tacticalSkillScoring &&
          !inLavaDanger &&
          targetDistFromCenter > distFromCenter + 1.2
        ) {
          continue;
        }
      }
      if (id === 'crypt_swarm' && distToTarget > COMBAT.CRYPT_SWARM_RANGE + 0.8) continue;
      if (id === 'blizzard' && distToTarget > COMBAT.BLIZZARD_CAST_RANGE + 2.2) continue;
      if (id === 'meteor' && distToTarget > COMBAT.METEOR_CAST_RANGE + 1.8) continue;
      if (id === 'blink' && !inLavaDanger && rng() < (this.difficulty === 'high' ? 0.82 : 0.72)) continue;
      if (id === 'ice_armor' && bot.hp > 92 && !prof.tacticalSkillScoring && rng() < 0.5) continue;

      let score = 1.0 + rng() * (prof.tacticalSkillScoring ? 0.35 : 2.5);
      if (prof.tacticalSkillScoring) {
        if (id === 'arcane_collapse' && distToTarget <= 14) score += 2.2;
        if (id === 'meteor') {
          score += target.inBlackHole || target.inBlizzard || target.chillStacks > 0 ? 3.5 : 1.7;
        }
        if (id === 'blizzard') {
          score += target.inBlackHole || target.chillStacks > 0 ? 3.0 : 1.5;
        }
        if (id === 'giant_fireball') score += 2.1;
        if (id === 'barrage') score += distToTarget < 11 ? 2.2 : 1.4;
        if (id === 'crypt_swarm') score += distToTarget < 8.5 ? 2.4 : 1.3;
        if (id === 'raise_skeleton') score += 2.0;
        if (id === 'ice_armor') score += bot.hp < 85 ? 2.5 : 1.2;
        if (id === 'death_coil') score += bot.hp < 88 ? 2.4 : 1.2;
        if (id === 'homing') score += 1.6;
        if (id === 'ricochet') score += 1.5;
        if (id === 'ice_bolt') score += 1.7;
        if (id === 'fireball') score += frenzyActive ? 3.8 : 1.0;
        if (id === 'swap') {
          const targetOutside = targetDistFromCenter > safeRadius - 1.5;
          const nearRim = distFromCenter > Math.max(2, safeRadius - 2.8);
          if (inLavaDanger && !targetOutside) {
            score += 4.0;
          } else if (nearRim && targetDistFromCenter < distFromCenter - 1.8) {
            // Edge-trap swap: pull self inward while punting enemy to the lava rim!
            score += 2.8;
          } else if (distFromCenter >= targetDistFromCenter - 0.8) {
            score += 1.65;
          } else {
            continue;
          }
        }
      }
      if (score > bestScore) {
        bestScore = score;
        chosenIdx = i;
      }
    }

    if (chosenIdx < 0) return null;
    const skillId = this.skills[chosenIdx];
    this.cooldowns[chosenIdx] = this.getCooldownFor(skillId, frenzyActive);

    if (skillId === 'blink') {
      // Tactical blink toward center or flanking angle
      const angle = Math.atan2(-bot.position.x, -bot.position.z) + (rng() - 0.5) * 1.4;
      return {
        skillId,
        targetX: bot.position.x + Math.sin(angle) * PHYSICS.ARENA_RADIUS,
        targetZ: bot.position.z + Math.cos(angle) * PHYSICS.ARENA_RADIUS,
      };
    }

    const aimed = this.computeAimPoint(bot, target, skillId, prof, rng);
    return { skillId, targetX: aimed.x, targetZ: aimed.z };
  }

  /**
   * Decides whether a Bot should trigger Position Swap's second cast (recast)
   * to teleport immediately to its in-flight orb:
   * - Stops before overshooting out into lava;
   * - Completes lava escape as soon as the orb reaches safety (when no enemy is lined up ahead);
   * - Captures closest-to-center point if an inward orb starts flying back outward.
   */
  public shouldRecastSwap(
    bot: BotActorView,
    orb: BotProjectileView,
    safeRadius: number,
    enemies: BotActorView[],
  ): boolean {
    const prof = DIFFICULTY_PROFILES[this.difficulty];
    if (!prof.tacticalSkillScoring || !bot.alive || !orb.alive) return false;

    const botDist = Math.hypot(bot.position.x, bot.position.z);
    const orbDist = Math.hypot(orb.position.x, orb.position.z);
    const nextDist = Math.hypot(
      orb.position.x + orb.direction.x * 1.15,
      orb.position.z + orb.direction.z * 1.15,
    );

    // Check if an enemy is directly lined up just ahead of the orb (let it land the swap!)
    let enemyAhead = false;
    for (const e of enemies) {
      if (!e.alive || e.id === bot.id) continue;
      if (Math.hypot(e.position.x, e.position.z) >= safeRadius - 0.45) continue;
      const rx = e.position.x - orb.position.x;
      const rz = e.position.z - orb.position.z;
      const fwd = rx * orb.direction.x + rz * orb.direction.z;
      if (fwd < 0 || fwd > 3.4) continue;
      const perp = Math.hypot(rx - orb.direction.x * fwd, rz - orb.direction.z * fwd);
      if (perp <= e.radius + orb.radius + 0.55) {
        enemyAhead = true;
        break;
      }
    }

    // 1. Prevent lava overshoot: orb is still safe but next tick would cross into lava!
    if (orbDist < safeRadius && nextDist > orbDist && nextDist > safeRadius - 0.45 && !enemyAhead) {
      return true;
    }

    // 2. Lava escape: bot is burning/near edge and orb has already arrived safely inside!
    if (botDist > safeRadius - 0.7 && orbDist <= Math.max(1.4, safeRadius - 2.0) && !enemyAhead) {
      return true;
    }

    // 3. Inward reposition: orb pulled significantly closer to center and is now heading outward again
    const radialOutDot = orb.position.x * orb.direction.x + orb.position.z * orb.direction.z;
    if (orbDist < botDist - 2.2 && orbDist < safeRadius - 1.2 && radialOutDot > 0.35 && !enemyAhead) {
      return true;
    }

    return false;
  }
}
