import * as THREE from 'three';
import { COMBAT } from '../config/constants.ts';
import {
  createFlameCoronaMaterial,
  createMeteorRockMaterial,
  createMeteorRuneCircleMaterial,
  createReentryConeMaterial,
} from '../effects/FireVfxShaders.ts';
import type { ParticleSystem } from '../effects/ParticleSystem.ts';

/**
 * Meteor Strike AOE (Fire school):
 * - 1.0s arcane fire rune circle telegraph + rising embers + descending blazing volcanic boulder.
 * - On impact: deals 15 spell damage & 30 radial knockback within blast radius (2.6 cells = 5.2u),
 *   and inflicts 3 terrain damage to obstacles inside the crater.
 */
export class MeteorStrike {
  public readonly id: string;
  public readonly ownerId: string;
  public readonly x: number;
  public readonly z: number;
  public readonly delaySec: number = COMBAT.METEOR_DELAY_SEC;
  public readonly radius: number = COMBAT.METEOR_RADIUS;
  public damage: number = COMBAT.METEOR_DAMAGE;
  public knockback: number = COMBAT.METEOR_KNOCKBACK;

  public age = 0;
  public impacted = false;
  public alive = true;
  public readonly root = new THREE.Group();

  private readonly runeMat: THREE.ShaderMaterial;
  private readonly rockGroup: THREE.Group;
  private readonly rockCoreMesh: THREE.Mesh;
  /** Descriptor read by the fixed scene PointLightPool (zero dynamic scene lights). */
  public lightColorHex = 0xff6a1a;
  public lightIntensity = 3.0;
  public lightDistance = 14.0;
  public readonly lightLocalPos = new THREE.Vector3(0, 1.8, 0);

  private readonly rockMat: THREE.ShaderMaterial;
  private readonly rockCoronaMat: THREE.ShaderMaterial;
  private readonly reentryConeMat: THREE.ShaderMaterial;
  private readonly shockwaveRing: THREE.Mesh;
  private readonly shockwaveMat: THREE.MeshBasicMaterial;
  private readonly dropOffset = new THREE.Vector3(-4.6, 22.0, -2.8);
  private emberAccum = 0;
  private impactAge = 0;
  private readonly impactFadeSec = 0.55;

  constructor(id: string, ownerId: string, x: number, z: number) {
    this.id = id;
    this.ownerId = ownerId;
    this.x = x;
    this.z = z;
    this.root.position.set(x, 0, z);

    // 1. Arcane Fire Rune Telegraph Circle (exact radius maps to r=0.92 in shader UV)
    this.runeMat = createMeteorRuneCircleMaterial();
    const runeSize = (this.radius / 0.92) * 2.0;
    const runePlane = new THREE.Mesh(new THREE.PlaneGeometry(runeSize, runeSize), this.runeMat);
    runePlane.rotation.x = -Math.PI / 2;
    runePlane.position.y = 0.055;
    this.root.add(runePlane);

    // 2. Sculpted jagged volcanic meteorite + atmospheric re-entry plasma cone
    this.rockGroup = new THREE.Group();
    const rockGeo = new THREE.IcosahedronGeometry(1.15, 2);
    const pos = rockGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const jag =
        0.84 +
        0.24 * Math.sin(vx * 3.7 + vy * 2.3) * Math.cos(vz * 4.1 - vx * 1.9);
      pos.setXYZ(i, vx * jag, vy * jag, vz * jag);
    }
    rockGeo.computeVertexNormals();

    this.rockMat = createMeteorRockMaterial();
    this.rockCoreMesh = new THREE.Mesh(rockGeo, this.rockMat);
    this.rockGroup.add(this.rockCoreMesh);

    this.rockCoronaMat = createFlameCoronaMaterial({
      innerColor: 0xfff0a0,
      outerColor: 0xff4500,
      speed: 4.5,
      opacity: 0.9,
      intensity: 2.0,
      displacement: 0.16,
    });
    const coronaShell = new THREE.Mesh(new THREE.SphereGeometry(1.48, 20, 14), this.rockCoronaMat);
    this.rockGroup.add(coronaShell);

    // Re-entry shock cone aligned along the fall vector (from sky down toward ground impact)
    this.reentryConeMat = createReentryConeMaterial();
    const coneGeo = new THREE.CylinderGeometry(2.35, 1.05, 7.6, 20, 1, true);
    coneGeo.translate(0, 3.2, 0);
    const reentryCone = new THREE.Mesh(coneGeo, this.reentryConeMat);
    const fallUpDir = this.dropOffset.clone().normalize();
    reentryCone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), fallUpDir);
    this.rockGroup.add(reentryCone);

    this.rockGroup.position.copy(this.dropOffset);
    this.rockGroup.visible = false;
    this.root.add(this.rockGroup);

    // 3. Impact shockwave ring (crisp controlled gold, no over-bloom)
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.45, 1.05, 0.38),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.shockwaveRing = new THREE.Mesh(
      new THREE.RingGeometry(0.68, 1.0, 48),
      this.shockwaveMat,
    );
    this.shockwaveRing.rotation.x = -Math.PI / 2;
    this.shockwaveRing.position.y = 0.1;
    this.shockwaveRing.visible = false;
    this.root.add(this.shockwaveRing);
  }

  /**
   * Advances simulation timer. Returns true on the exact tick when the meteor impacts!
   */
  public step(dt: number): boolean {
    if (!this.alive) return false;
    this.age += dt;

    if (!this.impacted) {
      if (this.age >= this.delaySec) {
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

    this.runeMat.uniforms.uTime.value += renderDt;
    this.rockMat.uniforms.uTime.value += renderDt;
    this.rockCoronaMat.uniforms.uTime.value += renderDt;
    this.reentryConeMat.uniforms.uTime.value += renderDt;

    if (!this.impacted) {
      const t = Math.min(1, this.age / this.delaySec);
      this.runeMat.uniforms.uProgress.value = t;
      this.runeMat.uniforms.uFade.value = 1;
      this.lightIntensity = 2.5 + t * 5.5;

      // Spiraling heat embers rising from the rune circle
      if (particles) {
        this.emberAccum += renderDt;
        const rate = 0.045 - t * 0.022;
        if (this.emberAccum >= rate) {
          this.emberAccum = 0;
          particles.spawnRisingEmber(this.x, 0.12, this.z, this.radius * 0.85, 0.9 + t * 0.4, 3.8 + t * 2.5);
        }
      }

      // Meteor streaks down during the final 0.58s before impact
      const dropDuration = Math.min(this.delaySec, 0.58);
      const dropStart = Math.max(0, this.delaySec - dropDuration);
      if (this.age >= dropStart) {
        const dropT = Math.min(1, (this.age - dropStart) / dropDuration);
        const eased = dropT * dropT;
        this.rockGroup.visible = true;
        const rx = this.dropOffset.x * (1 - eased);
        const ry = 0.85 + this.dropOffset.y * (1 - eased);
        const rz = this.dropOffset.z * (1 - eased);
        this.rockGroup.position.set(rx, ry, rz);
        this.rockCoreMesh.rotation.x += renderDt * 8.5;
        this.rockCoreMesh.rotation.z += renderDt * 6.0;
        this.lightLocalPos.set(rx, Math.max(1.5, ry), rz);
        this.lightIntensity = 6.0 + eased * 6.0;

        if (particles && dropT > 0.05) {
          particles.spawnRisingEmber(
            this.x + rx,
            ry + 0.5,
            this.z + rz,
            1.1,
            1.35,
            2.2,
          );
        }
      }
      return;
    }

    // Impact shockwave expansion + rune circle fade-out
    this.rockGroup.visible = false;
    const p = Math.min(1, this.impactAge / this.impactFadeSec);
    this.runeMat.uniforms.uProgress.value = 1;
    this.runeMat.uniforms.uFade.value = Math.max(0, 1 - p * 1.45);
    this.lightLocalPos.set(0, 2.2, 0);
    this.lightIntensity = 11.0 * Math.pow(1 - p, 2);

    this.shockwaveRing.visible = true;
    this.shockwaveRing.scale.setScalar(this.radius * (0.35 + (1 - Math.pow(1 - p, 2.5)) * 1.05));
    this.shockwaveMat.opacity = (1 - p) * 0.62;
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
