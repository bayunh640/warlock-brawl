import * as THREE from 'three';
import { COMBAT } from '../config/constants.ts';
import {
  createArcaneCollapseFieldMaterial,
  createSingularityOrbMaterial,
} from '../effects/ArcaneGuardVfxShaders.ts';
import type { ParticleSystem } from '../effects/ParticleSystem.ts';

/**
 * Two-stage Arcane Space-Time Singularity (Arcane school):
 * - Phase 1 (0.7s Pull / Implosion): pulls enemies within 3.5 cells (7.0u) inward & slows 35%. ZERO effect on caster.
 * - Phase 2 (0.6s Detonation Charge): locks & superheats the 2.5-cell (5.0u) cosmic star-rune matrix.
 * - Detonation (at 1.3s): erupts outward for 11 spell DMG + 17 radial knockback + 2 terrain DMG.
 */
export class ArcaneCollapseField {
  public readonly id: string;
  public readonly ownerId: string;
  public readonly x: number;
  public readonly z: number;
  public readonly pullRadius: number = COMBAT.ARCANE_COLLAPSE_PULL_RADIUS;
  public readonly pullForce: number = COMBAT.ARCANE_COLLAPSE_PULL_FORCE;
  public readonly pullSlow: number = COMBAT.ARCANE_COLLAPSE_PULL_SLOW;
  public readonly pullDuration: number = COMBAT.ARCANE_COLLAPSE_PULL_SEC;
  public readonly detonateDelay: number = COMBAT.ARCANE_COLLAPSE_DETONATE_DELAY_SEC;
  public readonly radius: number = COMBAT.ARCANE_COLLAPSE_BLAST_RADIUS;
  public damage: number = COMBAT.ARCANE_COLLAPSE_DAMAGE;
  public knockback: number = COMBAT.ARCANE_COLLAPSE_KNOCKBACK;

  public age = 0;
  public impacted = false;
  public alive = true;
  public readonly root = new THREE.Group();

  /** Descriptor read by the fixed scene PointLightPool (zero dynamic scene lights). */
  public lightColorHex = 0x9333ea;
  public lightIntensity = 4.5;
  public lightDistance = 13.0;

  private readonly coreGroup = new THREE.Group();
  private readonly coreShader: THREE.ShaderMaterial;
  private readonly accretionRingA: THREE.Mesh;
  private readonly accretionRingB: THREE.Mesh;
  private readonly fieldMat: THREE.ShaderMaterial;
  private readonly shockwave: THREE.Mesh;
  private readonly shockwaveMat: THREE.MeshBasicMaterial;
  private streakAccum = 0;

  private impactAge = 0;
  private readonly impactFadeSec = 0.44;

  constructor(id: string, ownerId: string, x: number, z: number) {
    this.id = id;
    this.ownerId = ownerId;
    this.x = x;
    this.z = z;
    this.root.position.set(x, 0, z);

    // 1. Pitch-black Event Horizon Singularity Core + Dual Tilted Accretion Disks
    this.coreGroup.position.y = 1.05;
    this.coreShader = createSingularityOrbMaterial();
    const coreMesh = new THREE.Mesh(new THREE.SphereGeometry(0.62, 24, 18), this.coreShader);
    this.coreGroup.add(coreMesh);

    this.accretionRingA = new THREE.Mesh(
      new THREE.TorusGeometry(1.18, 0.065, 8, 44),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(1.9, 0.55, 2.55),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.accretionRingA.rotation.set(1.25, 0.25, 0.35);

    this.accretionRingB = new THREE.Mesh(
      new THREE.TorusGeometry(0.92, 0.045, 8, 36),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.5, 2.15, 2.55),
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.accretionRingB.rotation.set(-1.05, 0.7, -0.4);
    this.coreGroup.add(this.accretionRingA, this.accretionRingB);
    this.root.add(this.coreGroup);

    // 2. Unified Two-Stage GLSL Cosmic Gravity-Well & 8-Pointed Star-Rune Matrix
    const blastRatio = Math.min(0.95, this.radius / Math.max(0.1, this.pullRadius));
    this.fieldMat = createArcaneCollapseFieldMaterial(blastRatio);
    const planeSize = (this.pullRadius / 0.94) * 2.0;
    const fieldPlane = new THREE.Mesh(new THREE.PlaneGeometry(planeSize, planeSize), this.fieldMat);
    fieldPlane.rotation.x = -Math.PI / 2;
    fieldPlane.position.y = 0.055;
    this.root.add(fieldPlane);

    // 3. Detonation Shockwave Ring (crisp cyan-violet, restrained bloom)
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.55, 1.38, 1.65),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.shockwave = new THREE.Mesh(new THREE.RingGeometry(0.68, 1.0, 48), this.shockwaveMat);
    this.shockwave.rotation.x = -Math.PI / 2;
    this.shockwave.position.y = 0.1;
    this.shockwave.visible = false;
    this.root.add(this.shockwave);
  }

  public get isPulling(): boolean {
    return this.alive && !this.impacted && this.age < this.pullDuration;
  }

  public get isChargingBlast(): boolean {
    return this.alive && !this.impacted && this.age >= this.pullDuration;
  }

  /**
   * Steps timer. Returns true on the exact tick when the singularity detonates!
   */
  public step(dt: number): boolean {
    if (!this.alive) return false;
    this.age += dt;

    if (!this.impacted) {
      if (this.age >= this.pullDuration + this.detonateDelay) {
        this.impacted = true;
        this.impactAge = 0;
        return true;
      }
      return false;
    }

    this.impactAge += dt;
    if (this.impactAge >= this.impactFadeSec) {
      this.alive = false;
    }
    return false;
  }

  public updateVisuals(renderDt: number, particles?: ParticleSystem): void {
    if (!this.alive) return;

    this.coreShader.uniforms.uTime.value += renderDt;
    this.fieldMat.uniforms.uTime.value += renderDt;

    if (!this.impacted) {
      if (this.age < this.pullDuration) {
        // Phase 1: Cosmic Gravity-Well Pull
        const p = this.age / this.pullDuration;
        this.fieldMat.uniforms.uPhase.value = 0;
        this.fieldMat.uniforms.uCharge.value = 0;
        this.fieldMat.uniforms.uFade.value = 1;
        this.coreShader.uniforms.uCharge.value = p * 0.25;

        this.coreGroup.scale.setScalar(0.85 + p * 0.35);
        this.accretionRingA.rotation.z -= renderDt * 5.2;
        this.accretionRingB.rotation.z += renderDt * 6.8;
        this.lightColorHex = 0x9333ea;
        this.lightIntensity = 4.2 + p * 3.2;

        if (particles) {
          this.streakAccum += renderDt;
          if (this.streakAccum >= 0.085) {
            this.streakAccum = 0;
            const a = Math.random() * Math.PI * 2;
            const r = 1.8 + Math.random() * (this.pullRadius - 2.0);
            particles.spawnArcaneStreak(
              this.x + Math.cos(a) * r,
              0.45 + Math.random() * 0.5,
              this.z + Math.sin(a) * r,
              Math.random() > 0.4 ? 0xc084fc : 0x38bdf8,
              this.x,
              this.z,
              0.95,
            );
          }
        }
      } else {
        // Phase 2: Overcharging 0.6s Cosmic Star-Rune Detonation Matrix
        const c = Math.min(1, (this.age - this.pullDuration) / this.detonateDelay);
        this.fieldMat.uniforms.uPhase.value = 1;
        this.fieldMat.uniforms.uCharge.value = c;
        this.fieldMat.uniforms.uFade.value = 1;
        this.coreShader.uniforms.uCharge.value = 0.25 + c * 0.75;

        const pulse = 1.15 + c * 0.6 + Math.sin(this.age * 42) * 0.1;
        this.coreGroup.scale.setScalar(pulse);
        this.accretionRingA.rotation.z -= renderDt * (8 + c * 14);
        this.accretionRingA.rotation.x += renderDt * 4.5;
        this.accretionRingB.rotation.z += renderDt * (10 + c * 16);
        this.accretionRingB.rotation.y -= renderDt * 5.2;

        this.lightColorHex = c > 0.55 ? 0x38bdf8 : 0xa855f7;
        this.lightIntensity = 6.5 + c * 6.0;

        if (particles) {
          this.streakAccum += renderDt;
          if (this.streakAccum >= 0.075) {
            this.streakAccum = 0;
            const a = Math.random() * Math.PI * 2;
            const r = Math.random() * this.radius * 0.9;
            particles.spawnArcaneStreak(
              this.x + Math.cos(a) * r,
              0.25 + Math.random() * 0.7,
              this.z + Math.sin(a) * r,
              0x7dd3fc,
              this.x,
              this.z,
              1.1,
            );
          }
        }
      }
      return;
    }

    // Supernova Detonation shockwave fade-out
    const f = Math.min(1, this.impactAge / this.impactFadeSec);
    this.coreGroup.visible = false;
    this.fieldMat.uniforms.uFade.value = Math.max(0, 1 - f * 1.45);
    this.lightIntensity = 12.0 * Math.pow(1 - f, 2);

    this.shockwave.visible = true;
    this.shockwave.scale.setScalar(this.radius * (0.4 + (1 - Math.pow(1 - f, 2.5)) * 1.04));
    this.shockwaveMat.opacity = (1 - f) * 0.62;
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}
