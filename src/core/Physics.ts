import { COMBAT, MAP4_DESERT, PHYSICS } from '../config/constants.ts';

/** Mutable simulation coordinates. Y stays at ground level for the render adapter. */
export class SimVector {
  x: number;
  y: number;
  z: number;

  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  set(x: number, y: number, z: number): void {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  copy(v: SimVector): void {
    this.set(v.x, v.y, v.z);
  }
}

export interface PhysicsBody {
  position: SimVector;
  prevPosition: SimVector;
  inputVelocity: SimVector;
  knockbackVelocity: SimVector;
  finalVelocity: SimVector;
  radius: number;
  /** True while body is actively undergoing fireball knockback displacement */
  isKnockedBack: boolean;
  /** Whether completing current knockback applies the 50% post-knockback slow (false for Crypt Swarm) */
  applySlowAfterKnockback?: boolean;
  /** Remaining duration (seconds) of the linearly decaying 50% -> 0% slow penalty */
  slowTimer: number;
  /** Remaining duration (seconds) of Blink invulnerability (immune to all damage & knockback) */
  invulnTimer?: number;
  /** Remaining duration (seconds) of Blink post-teleport speed boost (+20% move speed) */
  blinkHasteTimer?: number;
  /** Remaining duration (seconds) of Flamewalk Scroll (+50% move speed & lava-to-heal) */
  flamewalkTimer?: number;
  /** Active universal shield HP & duration (blocks damage AND grants knockback immunity!) */
  shieldHp?: number;
  shieldTimer?: number;
  /** True while standing on an ice patch (Map 3): 2x force, 0.25s turn time, sliding */
  onIce: boolean;
  /** Remaining duration (seconds) of Ice Armor (-30% spell damage, -50% knockback) */
  iceArmorTimer: number;
  /** Stacking chill debuff from Ice Bolt (10% slow per stack, 3.0s duration) */
  chillStacks: number;
  chillTimer: number;
  /** True during ticks when body is inside an active Black Hole gravity well */
  inBlackHole: boolean;
  /** Radial Black Hole slow fraction: 60% inside inner 2-cell ring, decaying to 30% at outer rim */
  blackHoleSlow?: number;
  /** True during ticks when body is inside an active Blizzard storm */
  inBlizzard: boolean;
  /** Escalating Blizzard slow fraction [0, 0.6]: +10% every 0.15s inside storm */
  blizzardSlow: number;
  /** True during ticks when body is inside a Map 4 Quicksand vortex (-35% slow, -35% knockback) */
  inQuicksand: boolean;
  /** Optional HP fields used for Smash-style low-HP knockback amplification */
  hp?: number;
  maxHp?: number;
  /** Optional item passive multipliers (default 1.0 when omitted) */
  moveSpeedMult?: number;
  iceTurnMult?: number;
  incomingKbMult?: number;
  postKbSlowDurationMult?: number;
}

/**
 * Unified interface for all destructible/immovable circular terrain obstacles.
 */
export interface TerrainObstacle {
  readonly id: string;
  readonly kind: 'tree' | 'stone_pillar' | 'sand_obelisk' | 'arcane_crystal';
  x: number;
  z: number;
  readonly radius: number;
  readonly maxHp: number;
  hp: number;
  alive: boolean;
  takeDamage(amount: number, hitDirX: number, hitDirZ: number): boolean;
  setPosition(nx: number, nz: number): void;
}

export interface StaticCircleObstacle {
  x: number;
  z: number;
  radius: number;
}

/**
 * Adds an instantaneous knockback impulse along the normalized XZ hit direction:
 *   KnockbackVelocity += normalize(hitDir) * effectiveForce
 *
 * - On Ice (Map 3): incoming force is DOUBLED (2x).
 * - Multiple simultaneous hits accumulate via vector addition (resultant force).
 * - Active input velocity is cleared and locked during knockback so fireball displacement
 *   is strictly invariant regardless of the target's prior or current movement direction.
 */
/**
 * Returns true while the body has Blink invulnerability or an active barrier shield (霸体):
 * immune to knockback, gravity pull, and movement slows.
 */
export function hasShieldUnstoppable(body: PhysicsBody): boolean {
  return (body.invulnTimer ?? 0) > 0 || ((body.shieldHp ?? 0) > 0 && (body.shieldTimer ?? 0) > 0);
}

export function applyKnockback(
  body: PhysicsBody,
  hitDirX: number,
  hitDirZ: number,
  force: number = PHYSICS.KNOCKBACK_FORCE,
  applyPostSlow = true,
): boolean {
  if (hasShieldUnstoppable(body)) {
    return false;
  }
  const len = Math.hypot(hitDirX, hitDirZ);
  if (len < 1e-6) {
    return false;
  }
  const nx = hitDirX / len;
  const nz = hitDirZ / len;
  let effectiveForce = body.onIce ? force * PHYSICS.ICE_FORCE_MULTIPLIER : force;
  if (body.hp !== undefined && body.maxHp !== undefined && body.maxHp > 0) {
    const missingHpRatio = Math.max(0, Math.min(1, 1 - body.hp / body.maxHp));
    effectiveForce *= 1 + missingHpRatio * PHYSICS.LOW_HP_KNOCKBACK_MAX_BONUS;
  }
  if (body.inQuicksand) {
    effectiveForce *= MAP4_DESERT.QUICKSAND_KNOCKBACK_MULT;
  }
  if (body.iceArmorTimer > 0) {
    effectiveForce *= COMBAT.ICE_ARMOR_KNOCKBACK_MULT;
  }
  if (body.incomingKbMult !== undefined && body.incomingKbMult !== 1) {
    effectiveForce *= body.incomingKbMult;
  }
  body.knockbackVelocity.x += nx * effectiveForce;
  body.knockbackVelocity.z += nz * effectiveForce;

  body.inputVelocity.set(0, 0, 0);
  if (!body.isKnockedBack) {
    body.applySlowAfterKnockback = applyPostSlow;
  } else if (applyPostSlow) {
    body.applySlowAfterKnockback = true;
  }
  body.isKnockedBack = true;
  return true;
}

/**
 * Applies continuous Black Hole radial gravity pull toward (centerX, centerZ) on fixed dt.
 * Doubled on Ice surfaces!
 */
export function applyGravityPull(
  body: PhysicsBody,
  centerX: number,
  centerZ: number,
  pullRadius: number,
  pullSpeed: number,
  dt: number,
  arenaRadius: number = PHYSICS.ARENA_RADIUS,
): boolean {
  if (hasShieldUnstoppable(body)) {
    return false;
  }
  const dx = centerX - body.position.x;
  const dz = centerZ - body.position.z;
  const dist = Math.hypot(dx, dz);
  if (dist > pullRadius || dist < 0.25) {
    return false;
  }

  // Gentle inward pull (88% at rim -> 100% near core):
  // combined with 15% slow, outward escape net speed is ~55% (4.4 / 8.0) of normal speed!
  const falloff = 0.88 + 0.12 * (1 - dist / pullRadius);
  const mult = body.onIce ? PHYSICS.ICE_FORCE_MULTIPLIER : 1.0;
  const stepDist = Math.min(dist - 0.2, pullSpeed * falloff * mult * dt);

  body.position.x += (dx / dist) * stepDist;
  body.position.z += (dz / dist) * stepDist;
  clampBodyToArena(body, arenaRadius);
  return true;
}

/**
 * Returns current movement speed penalty fraction in [0, 0.5], decaying linearly from
 * 50% to 0% over 1.0 second after knockback displacement completes.
 */
export function getSlowPenaltyFraction(body: PhysicsBody): number {
  if (body.slowTimer <= 0) return 0;
  const ratio = Math.min(1, body.slowTimer / PHYSICS.POST_KNOCKBACK_SLOW_DURATION);
  return ratio * PHYSICS.POST_KNOCKBACK_SLOW_PENALTY;
}

export function getEffectiveMoveSpeed(body: PhysicsBody, baseMoveSpeed: number): number {
  const unstoppable = hasShieldUnstoppable(body);
  const postKbPenalty = unstoppable ? 0 : getSlowPenaltyFraction(body);
  const bhSlow =
    !unstoppable && body.inBlackHole
      ? (body.blackHoleSlow ?? COMBAT.BLACKHOLE_SLOW_PENALTY)
      : 0;
  const blizzardSlow =
    !unstoppable && body.inBlizzard
      ? Math.min(COMBAT.BLIZZARD_MAX_SLOW, Math.max(0, body.blizzardSlow))
      : 0;
  const quicksandSlow = !unstoppable && body.inQuicksand ? MAP4_DESERT.QUICKSAND_SLOW_PENALTY : 0;
  const chillSlow =
    !unstoppable && body.chillTimer > 0
      ? Math.min(COMBAT.ICE_BOLT_MAX_STACKS, body.chillStacks) * COMBAT.ICE_BOLT_SLOW_PER_STACK
      : 0;
  const combinedSlow = Math.min(0.8, postKbPenalty + bhSlow + blizzardSlow + quicksandSlow + chillSlow);
  const hasteMult = (body.blinkHasteTimer ?? 0) > 0 ? 1 + COMBAT.BLINK_HASTE_BONUS : 1;
  const flamewalkMult = (body.flamewalkTimer ?? 0) > 0 ? 1.35 : 1;
  const itemSpeedMult = body.moveSpeedMult ?? 1.0;
  return baseMoveSpeed * (1 - combinedSlow) * hasteMult * flamewalkMult * itemSpeedMult;
}

/**
 * Advances a single body by one fixed physics step using decoupled velocity vectors.
 */
export function stepBodyPhysics(
  body: PhysicsBody,
  moveDirX: number,
  moveDirZ: number,
  moveSpeed: number,
  dt: number,
): void {
  if (body.isKnockedBack) {
    body.inputVelocity.set(0, 0, 0);

    const kbSpeed = Math.hypot(body.knockbackVelocity.x, body.knockbackVelocity.z);
    if (kbSpeed < PHYSICS.KNOCKBACK_STOP_EPSILON) {
      body.knockbackVelocity.set(0, 0, 0);
      body.finalVelocity.set(0, 0, 0);
      body.isKnockedBack = false;
      if (body.applySlowAfterKnockback !== false) {
        body.slowTimer = PHYSICS.POST_KNOCKBACK_SLOW_DURATION * (body.postKbSlowDurationMult ?? 1.0);
      }
      body.applySlowAfterKnockback = true;
      clampBodyToArena(body, PHYSICS.ARENA_RADIUS);
      return;
    }

    body.finalVelocity.set(body.knockbackVelocity.x, 0, body.knockbackVelocity.z);
    body.position.x += body.finalVelocity.x * dt;
    body.position.z += body.finalVelocity.z * dt;
    body.position.y = 0;

    const decay = Math.pow(PHYSICS.KNOCKBACK_DAMPING, dt);
    body.knockbackVelocity.x *= decay;
    body.knockbackVelocity.z *= decay;

    if (
      Math.hypot(body.knockbackVelocity.x, body.knockbackVelocity.z) <
      PHYSICS.KNOCKBACK_STOP_EPSILON
    ) {
      body.knockbackVelocity.set(0, 0, 0);
      body.isKnockedBack = false;
      if (body.applySlowAfterKnockback !== false) {
        body.slowTimer = PHYSICS.POST_KNOCKBACK_SLOW_DURATION * (body.postKbSlowDurationMult ?? 1.0);
      }
      body.applySlowAfterKnockback = true;
    }

    clampBodyToArena(body, PHYSICS.ARENA_RADIUS);
    return;
  }

  const effectiveSpeed = getEffectiveMoveSpeed(body, moveSpeed);
  if (body.slowTimer > 0) {
    body.slowTimer = Math.max(0, body.slowTimer - dt);
  }

  const hasMoveInput = Math.hypot(moveDirX, moveDirZ) > 1e-4 && effectiveSpeed > 0;
  const targetVx = moveDirX * effectiveSpeed;
  const targetVz = moveDirZ * effectiveSpeed;

  if (body.onIce) {
    if (hasMoveInput) {
      const turnTime = PHYSICS.ICE_TURN_TIME * (body.iceTurnMult ?? 1.0);
      const iceTurnAlpha = Math.min(1, dt / Math.max(0.04, turnTime));
      body.inputVelocity.x += (targetVx - body.inputVelocity.x) * iceTurnAlpha;
      body.inputVelocity.z += (targetVz - body.inputVelocity.z) * iceTurnAlpha;
    } else {
      const slideDecay = Math.pow(PHYSICS.ICE_SLIDE_DAMPING, dt);
      body.inputVelocity.x *= slideDecay;
      body.inputVelocity.z *= slideDecay;
      if (Math.hypot(body.inputVelocity.x, body.inputVelocity.z) < 0.05) {
        body.inputVelocity.set(0, 0, 0);
      }
    }
  } else {
    const lerpAlpha = Math.min(1, dt / PHYSICS.INPUT_ACCEL_TIME);
    body.inputVelocity.x += (targetVx - body.inputVelocity.x) * lerpAlpha;
    body.inputVelocity.z += (targetVz - body.inputVelocity.z) * lerpAlpha;

    if (
      Math.hypot(body.inputVelocity.x, body.inputVelocity.z) < 0.01 &&
      !hasMoveInput
    ) {
      body.inputVelocity.set(0, 0, 0);
    }
  }

  body.finalVelocity.x = body.inputVelocity.x + body.knockbackVelocity.x;
  body.finalVelocity.z = body.inputVelocity.z + body.knockbackVelocity.z;
  body.finalVelocity.y = 0;

  body.position.x += body.finalVelocity.x * dt;
  body.position.z += body.finalVelocity.z * dt;
  body.position.y = 0;

  clampBodyToArena(body, PHYSICS.ARENA_RADIUS);
}

/**
 * Keeps a circular entity strictly inside the circular arena boundary (radius = 20).
 */
export function clampBodyToArena(
  body: PhysicsBody,
  arenaRadius: number = PHYSICS.ARENA_RADIUS,
): void {
  const maxDist = Math.max(0.1, arenaRadius - body.radius);
  const dist = Math.hypot(body.position.x, body.position.z);
  if (dist <= maxDist) return;

  const nx = body.position.x / dist;
  const nz = body.position.z / dist;
  body.position.x = nx * maxDist;
  body.position.z = nz * maxDist;

  stripInwardVelocity(body.inputVelocity, nx, nz);
  stripInwardVelocity(body.knockbackVelocity, nx, nz);
}

/**
 * Clamps any XZ point inside a circle of radius `maxRadius`.
 */
export function clampPointToCircle(
  x: number,
  z: number,
  maxRadius: number,
): { x: number; z: number } {
  const dist = Math.hypot(x, z);
  if (dist <= maxRadius || dist < 1e-6) {
    return { x, z };
  }
  const scale = maxRadius / dist;
  return { x: x * scale, z: z * scale };
}

export function checkCircleCollision(
  ax: number,
  az: number,
  aRadius: number,
  bx: number,
  bz: number,
  bRadius: number,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const minDist = aRadius + bRadius;
  return dx * dx + dz * dz < minDist * minDist;
}

export function checkCircleCapsuleOverlap(
  px: number,
  pz: number,
  pRadius: number,
  startX: number,
  startZ: number,
  dirX: number,
  dirZ: number,
  length: number,
  halfWidth: number,
): boolean {
  const relX = px - startX;
  const relZ = pz - startZ;
  const proj = Math.max(0, Math.min(length, relX * dirX + relZ * dirZ));
  const closestX = startX + dirX * proj;
  const closestZ = startZ + dirZ * proj;
  const distSq = (px - closestX) * (px - closestX) + (pz - closestZ) * (pz - closestZ);
  const threshold = pRadius + halfWidth;
  return distSq <= threshold * threshold;
}

export function reflectDirectionXZ(
  dirX: number,
  dirZ: number,
  normalX: number,
  normalZ: number,
): { x: number; z: number } {
  const nLen = Math.hypot(normalX, normalZ);
  if (nLen < 1e-6) {
    return { x: -dirX, z: -dirZ };
  }
  const nx = normalX / nLen;
  const nz = normalZ / nLen;
  const dot = dirX * nx + dirZ * nz;
  const rx = dot < 0 ? dirX - 2 * dot * nx : nx;
  const rz = dot < 0 ? dirZ - 2 * dot * nz : nz;
  const rLen = Math.hypot(rx, rz) || 1;
  return { x: rx / rLen, z: rz / rLen };
}

function stripInwardVelocity(vec: SimVector, nx: number, nz: number): void {
  const dot = vec.x * nx + vec.z * nz;
  if (dot > 0) {
    vec.x -= dot * nx;
    vec.z -= dot * nz;
  }
}

export function resolveWizardPairCollision(
  a: PhysicsBody,
  b: PhysicsBody,
  arenaRadius: number = PHYSICS.ARENA_RADIUS,
): boolean {
  const dx = b.position.x - a.position.x;
  const dz = b.position.z - a.position.z;
  const distSq = dx * dx + dz * dz;
  const minDist = a.radius + b.radius;

  if (distSq >= minDist * minDist) {
    return false;
  }

  let dist = Math.sqrt(distSq);
  let nx = 1;
  let nz = 0;
  if (dist > 1e-5) {
    nx = dx / dist;
    nz = dz / dist;
  } else {
    dist = 0;
  }

  const overlap = minDist - dist;

  const stepAx = a.position.x - a.prevPosition.x;
  const stepAz = a.position.z - a.prevPosition.z;
  const stepBx = b.position.x - b.prevPosition.x;
  const stepBz = b.position.z - b.prevPosition.z;

  const inwardA = Math.max(0, stepAx * nx + stepAz * nz);
  const inwardB = Math.max(0, -(stepBx * nx + stepBz * nz));
  const totalInward = inwardA + inwardB;

  let weightA: number;
  let weightB: number;

  if (totalInward > 1e-6) {
    weightA = inwardA / totalInward;
    weightB = inwardB / totalInward;
  } else {
    weightA = 0.5;
    weightB = 0.5;
  }

  if (weightA > 0) {
    a.position.x -= nx * overlap * weightA;
    a.position.z -= nz * overlap * weightA;
    stripInwardVelocity(a.inputVelocity, nx, nz);
    stripInwardVelocity(a.knockbackVelocity, nx, nz);
    clampBodyToArena(a, arenaRadius);
  }

  if (weightB > 0) {
    b.position.x += nx * overlap * weightB;
    b.position.z += nz * overlap * weightB;
    stripInwardVelocity(b.inputVelocity, -nx, -nz);
    stripInwardVelocity(b.knockbackVelocity, -nx, -nz);
    clampBodyToArena(b, arenaRadius);
  }

  return true;
}

export function resolveWizardObstacleCollision(
  body: PhysicsBody,
  obstacle: StaticCircleObstacle,
  arenaRadius: number = PHYSICS.ARENA_RADIUS,
): boolean {
  const dx = body.position.x - obstacle.x;
  const dz = body.position.z - obstacle.z;
  const distSq = dx * dx + dz * dz;
  const minDist = body.radius + obstacle.radius;

  if (distSq >= minDist * minDist) {
    return false;
  }

  let dist = Math.sqrt(distSq);
  let nx = 1;
  let nz = 0;
  if (dist > 1e-5) {
    nx = dx / dist;
    nz = dz / dist;
  } else {
    dist = 0;
  }

  const overlap = minDist - dist;
  body.position.x += nx * overlap;
  body.position.z += nz * overlap;

  stripInwardVelocity(body.inputVelocity, -nx, -nz);
  stripInwardVelocity(body.knockbackVelocity, -nx, -nz);
  clampBodyToArena(body, arenaRadius);
  return true;
}

export function isPointOutsideArena(
  x: number,
  z: number,
  margin: number = 0,
  arenaRadius: number = PHYSICS.ARENA_RADIUS,
): boolean {
  const limit = arenaRadius + margin;
  return x * x + z * z > limit * limit;
}
