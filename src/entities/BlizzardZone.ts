import * as THREE from 'three';
import { COMBAT } from '../config/constants.ts';
import {
  createBlizzardVortexWallMaterial,
  createBlizzardZoneMaterial,
} from '../effects/FrostVfxShaders.ts';
import type { ParticleSystem } from '../effects/ParticleSystem.ts';

interface IceSpear {
  x: number;
  z: number;
  y: number;
  rotY: number;
  scale: number;
  speedY: number;
  driftX: number;
  driftZ: number;
}

const SPEAR_COUNT = 22;
const _spearDummy = new THREE.Object3D();

/**
 * Blizzard AOE zone (Frost school):
 * - 0.6s telegraph delay (rotating 6-fold glacial snowflake rune circle + converging frost ring)
 * - 4.0s active snowstorm (radius 2.5 cells = 5.0u): 5 HP/s spell damage & escalating slow (+10% / 0.15s up to 60%).
 * - Uses 1 single InstancedMesh for all icicle spears + pooled light descriptors (zero PointLight shader recompiles).
 */
export class BlizzardZone {
  public readonly id: string;
  public readonly ownerId: string;
  public readonly x: number;
  public readonly z: number;
  public readonly radius: number = COMBAT.BLIZZARD_RADIUS;
  public readonly delaySec: number = COMBAT.BLIZZARD_DELAY_SEC;
  public durationSec: number = COMBAT.BLIZZARD_DURATION_SEC;
  public dps: number = COMBAT.BLIZZARD_DPS;

  public age = 0;
  public active = false;
  public alive = true;
  public readonly root = new THREE.Group();

  /** Descriptor read by the fixed scene PointLightPool (zero dynamic scene lights). */
  public lightColorHex = 0x38bdf8;
  public lightIntensity = 2.2;
  public lightDistance: number;

  private readonly zoneMat: THREE.ShaderMaterial;
  private readonly vortexWall: THREE.Mesh;
  private readonly vortexWallMat: THREE.ShaderMaterial;
  private readonly spearsMesh: THREE.InstancedMesh;
  private readonly spearMat: THREE.MeshBasicMaterial;
  private readonly spears: IceSpear[] = [];
  private flakeAccum = 0;
  private justActivatedFlag = false;

  constructor(id: string, ownerId: string, x: number, z: number) {
    this.id = id;
    this.ownerId = ownerId;
    this.x = x;
    this.z = z;
    this.lightDistance = this.radius * 2.2;
    this.root.position.set(x, 0, z);

    // 1. GLSL Glacial Frost-Rune / Frozen Floor Shader (radius maps to r=0.92 in UV)
    this.zoneMat = createBlizzardZoneMaterial();
    const planeSize = (this.radius / 0.92) * 2.0;
    const zonePlane = new THREE.Mesh(new THREE.PlaneGeometry(planeSize, planeSize), this.zoneMat);
    zonePlane.rotation.x = -Math.PI / 2;
    zonePlane.position.y = 0.05;
    this.root.add(zonePlane);

    // 2. Swirling translucent 3D snow-wind cyclone wall around the perimeter
    this.vortexWallMat = createBlizzardVortexWallMaterial();
    const wallGeo = new THREE.CylinderGeometry(
      this.radius * 1.02,
      this.radius * 0.94,
      4.4,
      24,
      1,
      true,
    );
    this.vortexWall = new THREE.Mesh(wallGeo, this.vortexWallMat);
    this.vortexWall.position.y = 2.2;
    this.vortexWall.visible = false;
    this.root.add(this.vortexWall);

    // 3. Single InstancedMesh for all 22 falling crystalline icicle spears (1 Draw Call total!)
    this.spearMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.85, 1.55, 1.95),
      transparent: true,
      opacity: 0.9,
      toneMapped: false,
    });
    const spearGeo = new THREE.ConeGeometry(0.14, 0.92, 5);
    spearGeo.rotateX(Math.PI);
    this.spearsMesh = new THREE.InstancedMesh(spearGeo, this.spearMat, SPEAR_COUNT);
    this.spearsMesh.visible = false;
    this.spearsMesh.frustumCulled = false;
    this.root.add(this.spearsMesh);

    for (let i = 0; i < SPEAR_COUNT; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * (this.radius - 0.22);
      this.spears.push({
        x: Math.cos(a) * r,
        z: Math.sin(a) * r,
        y: 1.2 + Math.random() * 7.5,
        rotY: Math.random() * Math.PI * 2,
        scale: 0.72 + Math.random() * 0.55,
        speedY: 11.5 + Math.random() * 5.0,
        driftX: 2.6,
        driftZ: 1.8,
      });
    }
  }

  public step(dt: number): void {
    if (!this.alive) return;
    this.age += dt;
    const wasActive = this.active;
    this.active = this.age >= this.delaySec;
    if (this.active && !wasActive) {
      this.justActivatedFlag = true;
    }
    if (this.age >= this.delaySec + this.durationSec) {
      this.alive = false;
      this.active = false;
    }
  }

  public consumeJustActivated(): boolean {
    if (!this.justActivatedFlag) return false;
    this.justActivatedFlag = false;
    return true;
  }

  public containsPoint(px: number, pz: number): boolean {
    if (!this.active || !this.alive) return false;
    const dx = px - this.x;
    const dz = pz - this.z;
    return dx * dx + dz * dz <= this.radius * this.radius;
  }

  public updateVisuals(renderDt: number, particles?: ParticleSystem): void {
    if (!this.alive) return;

    this.zoneMat.uniforms.uTime.value += renderDt;
    this.vortexWallMat.uniforms.uTime.value += renderDt;

    if (!this.active) {
      const t = Math.min(1, this.age / this.delaySec);
      this.zoneMat.uniforms.uProgress.value = t;
      this.zoneMat.uniforms.uActive.value = 0;
      this.zoneMat.uniforms.uFade.value = 1;
      this.lightIntensity = 1.8 + t * 3.0;
      if (particles) {
        this.flakeAccum += renderDt;
        if (this.flakeAccum >= 0.11) {
          this.flakeAccum = 0;
          particles.spawnFrostFlake(this.x, 0.25, this.z, this.radius * 0.85, 0.85, 3.0, false);
        }
      }
      return;
    }

    const activeElapsed = this.age - this.delaySec;
    const remainRatio = Math.max(0, 1 - activeElapsed / this.durationSec);
    const fade = remainRatio < 0.18 ? remainRatio / 0.18 : 1;
    const rampIn = Math.min(1, activeElapsed / 0.18);

    this.zoneMat.uniforms.uProgress.value = 1;
    this.zoneMat.uniforms.uActive.value = 1;
    this.zoneMat.uniforms.uFade.value = fade;
    this.lightIntensity = 5.2 * fade * (0.65 + 0.35 * rampIn);

    this.vortexWall.visible = true;
    this.vortexWall.rotation.y += renderDt * 1.45;
    this.vortexWallMat.uniforms.uOpacity.value = fade * rampIn;

    if (particles) {
      this.flakeAccum += renderDt;
      if (this.flakeAccum >= 0.085) {
        this.flakeAccum = 0;
        particles.spawnFrostFlake(
          this.x,
          1.2 + Math.random() * 3.4,
          this.z,
          this.radius * 0.92,
          0.95,
          4.2,
          true,
        );
      }
    }

    const showSpears = fade > 0.05;
    this.spearsMesh.visible = showSpears;
    this.spearMat.opacity = 0.9 * fade;
    if (showSpears) {
      const windTiltX = -0.24;
      const windTiltZ = 0.16;
      for (let i = 0; i < this.spears.length; i++) {
        const s = this.spears[i];
        s.y -= s.speedY * renderDt;
        s.x += s.driftX * renderDt;
        s.z += s.driftZ * renderDt;
        if (s.y <= 0.18) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * (this.radius - 0.35);
          s.x = Math.cos(a) * r - s.driftX * 0.45;
          s.z = Math.sin(a) * r - s.driftZ * 0.45;
          s.y = 5.8 + Math.random() * 2.8;
        }
        _spearDummy.position.set(s.x, s.y, s.z);
        _spearDummy.rotation.set(windTiltZ, s.rotY, windTiltX);
        _spearDummy.scale.setScalar(s.scale);
        _spearDummy.updateMatrix();
        this.spearsMesh.setMatrixAt(i, _spearDummy.matrix);
      }
      this.spearsMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.spearsMesh.dispose();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
