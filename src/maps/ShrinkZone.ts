import * as THREE from 'three';
import { PHYSICS, SHRINK_ZONE } from '../config/constants.ts';

/**
 * Pure circular shrink-zone simulation state:
 * - Stage 0 (0s): Arena R=20u, outer 2u is initial lava moat -> safe R=18.0u (4 DPS).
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

const _warnGold = new THREE.Color(0xffd166);
const _warnRed = new THREE.Color(0xff2a2a);

const CIRCULAR_LAVA_VERTEX = `
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const CIRCULAR_LAVA_FRAGMENT = `
  uniform float uTime;
  uniform float uSafeRadius;
  uniform float uArenaRadius;
  uniform float uWarning;
  varying vec3 vWorldPos;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 3; i++) {
      v += amp * noise(p);
      p = p * 2.04 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    float r = length(vWorldPos.xz);
    float outerFade = 1.0 - smoothstep(uArenaRadius - 0.15, uArenaRadius + 0.45, r);
    if (outerFade <= 0.001) discard;

    // Subtle organic wave along the molten shoreline so the edge looks natural & fluid
    float angle = atan(vWorldPos.z, vWorldPos.x);
    float shoreNoise =
      (fbm(vec2(cos(angle) * 2.4 + uTime * 0.14, sin(angle) * 2.4 - uTime * 0.11)) - 0.5) * 0.72;

    float d = r - (uSafeRadius + shoreNoise);

    // Feathered transparent heat haze leading smoothly into molten lava
    float innerFade = smoothstep(-0.65, 0.55, d);
    if (innerFade <= 0.002) discard;

    vec2 p = vWorldPos.xz * 0.22;
    vec2 flow = vec2(uTime * 0.14, -uTime * 0.11);
    float q = fbm(p + flow);
    float n = fbm(p * 1.45 - flow * 0.75 + vec2(q * 1.6, -q * 1.3));

    // Cooled obsidian crust -> deep crimson magma -> blazing orange -> golden incandescent veins
    vec3 crust = vec3(0.20, 0.03, 0.02);
    vec3 magmaRed = vec3(0.84, 0.13, 0.04);
    vec3 magmaOrange = vec3(1.0, 0.46, 0.07);
    vec3 magmaCore = vec3(1.0, 0.88, 0.36);

    vec3 col = mix(crust, magmaRed, smoothstep(0.20, 0.54, n));
    col = mix(col, magmaOrange, smoothstep(0.48, 0.74, n));
    col = mix(col, magmaCore, smoothstep(0.74, 0.93, n));

    // Soft glowing shoreline ember halo right along the safe radius boundary
    float shorelineHalo = exp(-pow((d - 0.05) * 2.1, 2.0));
    float emberPulse = 0.78 + 0.22 * sin(uTime * 4.2 + angle * 3.0);
    float warnBlink = uWarning * (0.5 + 0.5 * sin(uTime * (10.0 + uWarning * 8.0)));
    col = mix(col, vec3(1.0, 0.55, 0.12), shorelineHalo * 0.65);
    col += vec3(1.0, 0.38, 0.06) * shorelineHalo * 0.42 * emberPulse;
    col = mix(col, vec3(1.0, 0.18, 0.10), shorelineHalo * warnBlink * 0.78);
    col += vec3(1.0, 0.85, 0.25) * shorelineHalo * warnBlink * 0.55;

    float bodyAlpha = mix(0.62, 0.90, smoothstep(0.25, 0.85, n));
    float finalAlpha = innerFade * outerFade * max(bodyAlpha, shorelineHalo * (0.78 + warnBlink * 0.22));
    gl_FragColor = vec4(col, finalAlpha);
  }
`;

/**
 * Smooth circular molten lava shader disc for the shrinking danger zone.
 */
export class ShrinkZoneView {
  public readonly root = new THREE.Group();

  private readonly lavaDisc: THREE.Mesh;
  private readonly lavaMat: THREE.ShaderMaterial;
  private readonly safeRing: THREE.Mesh;
  private readonly safeRingMat: THREE.MeshBasicMaterial;
  private readonly nextSafeRing: THREE.Mesh;
  private readonly nextSafeRingMat: THREE.MeshBasicMaterial;
  private warnPhase = 0;

  constructor() {
    this.lavaMat = new THREE.ShaderMaterial({
      vertexShader: CIRCULAR_LAVA_VERTEX,
      fragmentShader: CIRCULAR_LAVA_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uSafeRadius: { value: PHYSICS.ARENA_RADIUS },
        uArenaRadius: { value: PHYSICS.ARENA_RADIUS },
        uWarning: { value: 0 },
      },
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.lavaDisc = new THREE.Mesh(
      new THREE.CircleGeometry(PHYSICS.ARENA_RADIUS + 0.5, 96),
      this.lavaMat,
    );
    this.lavaDisc.rotation.x = -Math.PI / 2;
    this.lavaDisc.position.y = 0.04;
    this.root.add(this.lavaDisc);

    // Subtle soft glowing guide ring marking the exact safe radius (flashes urgently 3s before shrink)
    this.safeRingMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.safeRing = new THREE.Mesh(new THREE.RingGeometry(0.982, 1.0, 96), this.safeRingMat);
    this.safeRing.rotation.x = -Math.PI / 2;
    this.safeRing.position.y = 0.055;
    this.root.add(this.safeRing);

    // Inner preview ring shown during the 3-second pre-shrink warning so players see the upcoming safe boundary
    this.nextSafeRingMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.nextSafeRing = new THREE.Mesh(new THREE.RingGeometry(0.985, 1.0, 96), this.nextSafeRingMat);
    this.nextSafeRing.rotation.x = -Math.PI / 2;
    this.nextSafeRing.position.y = 0.058;
    this.nextSafeRing.visible = false;
    this.root.add(this.nextSafeRing);

    this.sync(SHRINK_ZONE.INITIAL_SAFE_RADIUS, 0);
  }

  public sync(
    safeRadius: number,
    renderDt: number,
    warningRemaining = 0,
    nextSafeRadius = safeRadius,
  ): void {
    const outer = PHYSICS.ARENA_RADIUS;
    const clampedSafe = THREE.MathUtils.clamp(safeRadius, 0, outer);
    const hasDanger = outer - clampedSafe > 0.02 || warningRemaining > 0;

    this.root.visible = hasDanger;
    if (!hasDanger) return;

    this.lavaMat.uniforms.uTime.value += renderDt;
    this.lavaMat.uniforms.uSafeRadius.value = clampedSafe;

    const warnRatio = warningRemaining > 0 ? THREE.MathUtils.clamp(1 - warningRemaining / 3.0, 0.15, 1.0) : 0;
    this.lavaMat.uniforms.uWarning.value = warnRatio;

    const showRing = clampedSafe > 0.2;
    this.safeRing.visible = showRing;
    if (showRing) {
      this.safeRing.scale.setScalar(clampedSafe);
      if (warnRatio > 0) {
        const freq = 9.0 + warnRatio * 10.0;
        this.warnPhase += renderDt * freq;
        const blink = 0.5 + 0.5 * Math.sin(this.warnPhase);
        this.safeRingMat.color.copy(_warnGold).lerp(_warnRed, 0.35 + blink * 0.65);
        this.safeRingMat.opacity = 0.42 + blink * 0.56;
      } else {
        this.warnPhase = 0;
        this.safeRingMat.color.copy(_warnGold);
        this.safeRingMat.opacity = 0.45;
      }
    }

    if (warnRatio > 0) {
      const previewR = nextSafeRadius > 0.2 ? Math.min(nextSafeRadius, clampedSafe) : 1.1;
      const blink = 0.5 + 0.5 * Math.sin(this.warnPhase + Math.PI * 0.5);
      this.nextSafeRing.visible = true;
      this.nextSafeRing.scale.setScalar(previewR);
      this.nextSafeRingMat.opacity = 0.22 + blink * 0.48;
    } else {
      this.nextSafeRing.visible = false;
    }
  }
}
