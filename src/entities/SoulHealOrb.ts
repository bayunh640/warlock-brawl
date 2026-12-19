import * as THREE from 'three';
import { COMBAT } from '../config/constants.ts';
import { createNecroSoulMaterial } from '../effects/DeathVfxShaders.ts';
import { FlameRibbonTrail } from '../effects/FireVfxShaders.ts';
import type { ParticleSystem } from '../effects/ParticleSystem.ts';

/**
 * Returning emerald soul orb spawned when Death Coil hits a target:
 * - Flies back toward the caster at 12.5 cells/s (25.0 u/s) leaving a glowing necromantic siphon ribbon.
 * - Restores `healAmount` (8 HP) ONLY upon arriving at the living caster.
 */
export class SoulHealOrb {
  public readonly id: string;
  public readonly targetWizardId: string;
  public readonly healAmount: number;
  public readonly speed: number = COMBAT.DEATH_COIL_HEAL_RETURN_SPEED;

  public readonly position: THREE.Vector3;
  public readonly prevPosition: THREE.Vector3;
  public alive = true;
  public age = 0;

  public readonly root = new THREE.Group();
  private readonly coreShader: THREE.ShaderMaterial;
  private readonly shellMesh: THREE.Mesh;
  private readonly ribbon: FlameRibbonTrail;
  private trailTimer = 0;

  constructor(
    id: string,
    targetWizardId: string,
    healAmount: number,
    originX: number,
    originZ: number,
  ) {
    this.id = id;
    this.targetWizardId = targetWizardId;
    this.healAmount = healAmount;
    this.position = new THREE.Vector3(originX, 1.15, originZ);
    this.prevPosition = this.position.clone();
    this.root.position.copy(this.position);

    this.coreShader = createNecroSoulMaterial(false, true);
    const coreMesh = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 10), this.coreShader);

    this.shellMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.38, 0),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.55, 2.25, 1.3),
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );

    this.ribbon = new FlameRibbonTrail(14, 0.56, 0xecfdf5, 0x10b981, 1.85);
    this.ribbon.reset(this.position);

    this.root.add(coreMesh, this.shellMesh, this.ribbon.mesh);
  }

  public snapshotPosition(): void {
    this.prevPosition.copy(this.position);
  }

  /**
   * Advances orb toward caster's current position at 12.5 cells/s (25 u/s).
   * Returns true on the tick it arrives at the caster.
   */
  public step(targetX: number, targetZ: number, targetRadius: number, dt: number): boolean {
    if (!this.alive) return false;
    this.age += dt;
    if (this.age >= 6.0) {
      this.alive = false;
      return false;
    }

    const dx = targetX - this.position.x;
    const dz = targetZ - this.position.z;
    const dist = Math.hypot(dx, dz);
    const stepDist = this.speed * dt;
    const arrivalDist = targetRadius + 0.3;

    if (dist <= arrivalDist || stepDist >= dist) {
      this.position.set(targetX, 1.1, targetZ);
      this.alive = false;
      return true;
    }

    this.position.x += (dx / dist) * stepDist;
    this.position.z += (dz / dist) * stepDist;
    return false;
  }

  public syncVisuals(alpha: number, renderDt: number, particles: ParticleSystem): void {
    this.root.position.lerpVectors(this.prevPosition, this.position, alpha);
    this.coreShader.uniforms.uTime.value += renderDt;
    this.shellMesh.rotation.y += renderDt * 12;
    this.shellMesh.rotation.x += renderDt * 8;
    const pulse = 1 + Math.sin(this.age * 24) * 0.14;
    this.shellMesh.scale.setScalar(pulse);
    this.ribbon.update(this.root.position, renderDt);

    this.trailTimer += renderDt;
    if (this.trailTimer >= 0.026) {
      this.trailTimer = 0;
      particles.spawnSoulWisp(
        this.root.position.x,
        this.root.position.y,
        this.root.position.z,
        0.22,
        0x4ade80,
        0.78,
      );
    }
  }

  public dispose(): void {
    this.ribbon.dispose();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}
