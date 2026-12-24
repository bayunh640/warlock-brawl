import { SHRINK_ZONE } from '../config/constants.ts';

/**
 * Pure circular shrink-zone simulation state:
 * - Stage 0 (0s): Arena R=26u, outer 8u is initial lava moat -> safe R=18.0u (4 DPS).
 * - Stage 1 (15s): Safe R -> 14.0u (4 DPS).
 * - Stage 2 (30s): Safe R -> 8.5u (8 DPS).
 * - Stage 3 (40s, +10s): Safe R -> 8.5 * 0.75 = 6.375u (16 DPS).
 * - Stage 4 (50s, +10s): Safe R -> 6.375 * 0.75 = 4.78u (32 DPS).
 * - Stage 5 (60s, +10s): Continuous slow circular shrink to 0, lava DPS +1/s!
 */
export class ShrinkZoneSimulation {
  public stage = 0;
  public currentRadius: number = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
  public targetRadius: number = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
  public startRadius: number = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
  public transitionElapsed: number = SHRINK_ZONE.TRANSITION_SEC;
  public timeUntilNextShrink: number = SHRINK_ZONE.EARLY_INTERVAL_SEC;

  public continuousMode = false;
  public continuousElapsed = 0;
  private continuousBaseDps = 32;

  public reset(): void {
    this.stage = 0;
    this.currentRadius = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
    this.targetRadius = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
    this.startRadius = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
    this.transitionElapsed = SHRINK_ZONE.TRANSITION_SEC;
    this.timeUntilNextShrink = SHRINK_ZONE.EARLY_INTERVAL_SEC;
    this.continuousMode = false;
    this.continuousElapsed = 0;
    this.continuousBaseDps =
      SHRINK_ZONE.INITIAL_DAMAGE_PER_SEC * Math.pow(2, SHRINK_ZONE.CONTINUOUS_START_STAGE - 2);
  }

  public getDamagePerSecond(): number {
    if (this.continuousMode) {
      return this.continuousBaseDps + this.continuousElapsed * SHRINK_ZONE.CONTINUOUS_DPS_PER_SEC;
    }
    if (this.stage <= 1) {
      return SHRINK_ZONE.INITIAL_DAMAGE_PER_SEC;
    }
    return SHRINK_ZONE.INITIAL_DAMAGE_PER_SEC * Math.pow(2, this.stage - 1);
  }

  public triggerShrink(): void {
    if (this.continuousMode) {
      this.currentRadius = Math.max(0, this.currentRadius - 1.5);
      this.targetRadius = 0;
      return;
    }

    this.stage += 1;

    if (this.stage >= SHRINK_ZONE.CONTINUOUS_START_STAGE) {
      this.continuousMode = true;
      this.continuousElapsed = 0;
      this.continuousBaseDps =
        SHRINK_ZONE.INITIAL_DAMAGE_PER_SEC * Math.pow(2, SHRINK_ZONE.CONTINUOUS_START_STAGE - 2);
      this.targetRadius = 0;
      this.timeUntilNextShrink = 0;
      return;
    }

    this.startRadius = this.currentRadius;
    if (this.stage === 1) {
      this.targetRadius = SHRINK_ZONE.STAGE1_RADIUS;
      this.timeUntilNextShrink = SHRINK_ZONE.EARLY_INTERVAL_SEC;
    } else if (this.stage === 2) {
      this.targetRadius = SHRINK_ZONE.STAGE2_RADIUS;
      this.timeUntilNextShrink = SHRINK_ZONE.LATE_INTERVAL_SEC;
    } else {
      this.targetRadius =
        SHRINK_ZONE.STAGE2_RADIUS * Math.pow(SHRINK_ZONE.KEEP_RATIO, this.stage - 2);
      this.timeUntilNextShrink = SHRINK_ZONE.LATE_INTERVAL_SEC;
    }
    this.transitionElapsed = 0;
  }

  public step(dt: number): boolean {
    if (this.continuousMode) {
      this.continuousElapsed += dt;
      this.currentRadius = Math.max(
        0,
        this.currentRadius - SHRINK_ZONE.CONTINUOUS_SHRINK_SPEED * dt,
      );
      this.targetRadius = 0;
      return false;
    }

    let shrankThisTick = false;

    this.timeUntilNextShrink -= dt;
    if (this.timeUntilNextShrink <= 0) {
      this.triggerShrink();
      shrankThisTick = true;
    }

    if (!this.continuousMode && this.transitionElapsed < SHRINK_ZONE.TRANSITION_SEC) {
      this.transitionElapsed = Math.min(
        SHRINK_ZONE.TRANSITION_SEC,
        this.transitionElapsed + dt,
      );
      const t = this.transitionElapsed / SHRINK_ZONE.TRANSITION_SEC;
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      this.currentRadius =
        this.startRadius + (this.targetRadius - this.startRadius) * eased;
    } else if (!this.continuousMode) {
      this.currentRadius = this.targetRadius;
    }

    return shrankThisTick;
  }

  public isOutside(x: number, z: number): boolean {
    if (this.currentRadius <= 1e-4) {
      return true;
    }
    return x * x + z * z > this.currentRadius * this.currentRadius;
  }

  /** Returns the target radius of the upcoming shrink stage (0 for Stage 5 continuous shrink). */
  public getNextShrinkRadius(): number {
    const nextStage = this.stage + 1;
    if (this.continuousMode || nextStage >= SHRINK_ZONE.CONTINUOUS_START_STAGE) {
      return 0;
    }
    if (nextStage === 1) return SHRINK_ZONE.STAGE1_RADIUS;
    if (nextStage === 2) return SHRINK_ZONE.STAGE2_RADIUS;
    return SHRINK_ZONE.STAGE2_RADIUS * Math.pow(SHRINK_ZONE.KEEP_RATIO, nextStage - 2);
  }

  /** Returns remaining countdown seconds in (0, 3.0] during the 3-second pre-shrink warning window, else 0. */
  public getWarningRemaining(): number {
    if (this.continuousMode) return 0;
    if (this.timeUntilNextShrink > 0 && this.timeUntilNextShrink <= 3.0) {
      return this.timeUntilNextShrink;
    }
    return 0;
  }
}
