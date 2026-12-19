import * as THREE from 'three';
import { COMBAT } from '../config/constants.ts';
import { createCryptSwarmArcMaterial } from '../effects/DeathVfxShaders.ts';
import type { ParticleSystem } from '../effects/ParticleSystem.ts';

interface WingedLocust {
  group: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  offsetAngle: number;
  offsetDist: number;
  baseY: number;
  flapPhase: number;
  flapSpeed: number;
}

/**
 * Crypt Swarm cone wave (Death school):
 * - Advances at 5 cells/s (10.0 u/s) over 4 grid cells (8.0u).
 * - Widening necrotic plague wave + 22 winged crypt scarabs dealing 10 spell damage.
 * - Hits each enemy target at most once.
 */
export class CryptSwarmWave {
  public readonly id: string;
  public ownerId: string;
  public isEnemy: boolean;

  public readonly originX: number;
  public readonly originZ: number;
  public readonly direction: THREE.Vector3;
  public speed: number = COMBAT.CRYPT_SWARM_SPEED;
  public readonly maxRange: number = COMBAT.CRYPT_SWARM_RANGE;
  public damage: number = COMBAT.CRYPT_SWARM_DAMAGE;
  public readonly halfAngleRad: number = COMBAT.CRYPT_SWARM_HALF_ANGLE_RAD;

  public traveled = 0;
  public alive = true;
  public readonly hitTargetIds = new Set<string>();
  public readonly root = new THREE.Group();

  /** Descriptor read by the fixed scene PointLightPool (zero dynamic scene lights). */
  public readonly lightColorHex: number;
  public lightIntensity = 7.5;
  public lightDistance = 11.0;

  private readonly groundArc: THREE.Mesh;
  private readonly crestArc: THREE.Mesh;
  private readonly waveMat: THREE.ShaderMaterial;
  private readonly locusts: WingedLocust[] = [];
  private sporeAccum = 0;

  constructor(
    id: string,
    ownerId: string,
    isEnemy: boolean,
    originX: number,
    originZ: number,
    direction: THREE.Vector3,
  ) {
    this.id = id;
    this.ownerId = ownerId;
    this.isEnemy = isEnemy;
    this.originX = originX;
    this.originZ = originZ;
    this.direction = direction.clone().setY(0).normalize();

    this.root.position.set(originX, 0, originZ);
    this.root.rotation.y = Math.atan2(this.direction.x, this.direction.z);

    // Dual-layer GLSL necrotic plague crescent (ground miasma + elevated jagged crest)
    this.waveMat = createCryptSwarmArcMaterial(isEnemy);
    const arcGeo = new THREE.RingGeometry(
      0.58,
      1.08,
      36,
      1,
      Math.PI / 2 - this.halfAngleRad,
      this.halfAngleRad * 2,
    );
    arcGeo.rotateX(Math.PI / 2);

    this.groundArc = new THREE.Mesh(arcGeo, this.waveMat);
    this.groundArc.position.y = 0.09;
    this.root.add(this.groundArc);

    this.crestArc = new THREE.Mesh(arcGeo, this.waveMat);
    this.crestArc.position.y = 0.52;
    this.root.add(this.crestArc);

    // 22 sculpted flapping winged crypt scarabs surging through the plague cone
    const bodyGeo = new THREE.OctahedronGeometry(0.11, 0);
    bodyGeo.scale(0.75, 0.55, 1.85);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: isEnemy ? 0x2e1065 : 0x052e16,
      emissive: isEnemy ? 0x7e22ce : 0x15803d,
      emissiveIntensity: 0.75,
      roughness: 0.35,
      metalness: 0.45,
    });
    const wingGeo = new THREE.PlaneGeometry(0.32, 0.14);
    wingGeo.translate(0.16, 0, 0);
    const wingMat = new THREE.MeshBasicMaterial({
      color: isEnemy ? new THREE.Color(2.2, 0.7, 2.4) : new THREE.Color(1.4, 2.4, 0.8),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });

    for (let i = 0; i < 22; i++) {
      const ratio = i / 21 - 0.5;
      const g = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      const lWing = new THREE.Mesh(wingGeo, wingMat);
      lWing.position.set(0.03, 0.04, 0);
      const rWing = new THREE.Mesh(wingGeo, wingMat);
      rWing.scale.x = -1;
      rWing.position.set(-0.03, 0.04, 0);
      g.add(body, lWing, rWing);
      g.rotation.y = ratio * this.halfAngleRad * 1.9;
      this.root.add(g);

      this.locusts.push({
        group: g,
        leftWing: lWing,
        rightWing: rWing,
        offsetAngle: ratio * this.halfAngleRad * 1.92 + (Math.random() - 0.5) * 0.08,
        offsetDist: (Math.random() - 0.5) * 0.95,
        baseY: 0.35 + Math.random() * 0.82,
        flapPhase: Math.random() * Math.PI * 2,
        flapSpeed: 34 + Math.random() * 14,
      });
    }

    this.lightColorHex = isEnemy ? 0xc026d3 : 0x22c55e;
  }

  public step(dt: number): void {
    if (!this.alive) return;
    this.traveled += this.speed * dt;
    if (this.traveled >= this.maxRange) {
      this.alive = false;
    }
  }

  public hitsTarget(targetId: string, tx: number, tz: number, tRadius: number): boolean {
    if (!this.alive || this.hitTargetIds.has(targetId)) return false;

    const dx = tx - this.originX;
    const dz = tz - this.originZ;
    const dist = Math.hypot(dx, dz);

    const bandHalfThickness = 0.75 + tRadius;
    if (Math.abs(dist - this.traveled) > bandHalfThickness || dist > this.maxRange + tRadius) {
      return false;
    }
    if (dist < 0.2) return true;

    const dot = (dx / dist) * this.direction.x + (dz / dist) * this.direction.z;
    const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
    const angularTolerance = Math.asin(Math.min(1, tRadius / Math.max(0.5, dist)));
    return angle <= this.halfAngleRad + angularTolerance;
  }

  public updateVisuals(renderDt: number, particles?: ParticleSystem): void {
    if (!this.alive) return;
    const r = Math.max(0.75, this.traveled);
    const fade =
      this.traveled > this.maxRange * 0.76
        ? Math.max(0, 1 - (this.traveled - this.maxRange * 0.76) / (this.maxRange * 0.24))
        : 1;

    this.waveMat.uniforms.uTime.value += renderDt;
    this.waveMat.uniforms.uOpacity.value = 0.94 * fade;

    this.groundArc.scale.set(r, 1, r);
    this.crestArc.scale.set(r * 0.96, 1, r * 0.96);
    this.lightIntensity = 7.5 * fade;

    for (const loc of this.locusts) {
      loc.flapPhase += renderDt * loc.flapSpeed;
      const lr = Math.max(0.35, r + loc.offsetDist);
      const bob = Math.sin(loc.flapPhase * 0.35) * 0.22;
      loc.group.position.set(
        Math.sin(loc.offsetAngle) * lr,
        loc.baseY + bob,
        Math.cos(loc.offsetAngle) * lr,
      );
      const wingAngle = Math.sin(loc.flapPhase) * 0.95;
      loc.leftWing.rotation.z = wingAngle;
      loc.rightWing.rotation.z = -wingAngle;
      loc.group.scale.setScalar(0.85 + fade * 0.25);
    }

    if (particles) {
      this.sporeAccum += renderDt;
      if (this.sporeAccum >= 0.025) {
        this.sporeAccum = 0;
        const a = Math.atan2(this.direction.x, this.direction.z) + (Math.random() * 2 - 1) * this.halfAngleRad;
        const wx = this.originX + Math.sin(a) * r;
        const wz = this.originZ + Math.cos(a) * r;
        particles.spawnSoulWisp(wx, 0.55, wz, 0.5, this.isEnemy ? 0xc026d3 : 0x4ade80, 0.85);
      }
    }
  }

  public dispose(): void {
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
