import * as THREE from 'three';
import { COMBAT, PHYSICS } from '../config/constants.ts';
import {
  createMagnetFieldMaterial,
  createNecroSummonCircleMaterial,
  createSoulPillarMaterial,
} from '../effects/DeathVfxShaders.ts';
import type { ParticleSystem } from '../effects/ParticleSystem.ts';
import {
  buildVoxelSkeletonMage,
  buildVoxelSkeletonWarrior,
} from './models/VoxelPropsBuilder.ts';

export type SkeletonRole = 'mage' | 'warrior';

export interface SkeletonShot {
  direction: THREE.Vector3;
  kind: 'fireball' | 'ice_bolt';
}

const SPAWN_EMERGE_SEC = 0.55;

/**
 * Summoned Skeleton Unit (Death school — Raise Skeleton):
 * - Rises from a rotating necromantic pentagram & vertical soul-pillar beam (0.55s emergence).
 * - Role 'mage': Hooded Lich-Acolyte (8 HP); charges a floating bone-lantern crystal and fires every 3s.
 * - Role 'warrior': Armored Graveguard (16 HP); projects a GLSL inward-spiraling magnetic taunt field (1 cell = 2.0u).
 */
export class SkeletonMage {
  public readonly id: string;
  public readonly summonerId: string;
  public readonly isEnemy: boolean;
  public readonly role: SkeletonRole;
  public readonly radius: number = PHYSICS.SKELETON_RADIUS;
  public duration: number = COMBAT.SKELETON_DURATION;
  public readonly fireInterval: number = COMBAT.SKELETON_FIRE_INTERVAL;
  public readonly attractRadius: number = COMBAT.SKELETON_WARRIOR_ATTRACT_RADIUS;

  public maxHp: number;
  public hp: number;
  public alive = true;
  public age = 0;
  public fireTimer: number = COMBAT.SKELETON_FIRE_INTERVAL;
  public facingAngle = 0;

  public readonly position: THREE.Vector3;
  public readonly root = new THREE.Group();

  private readonly bodyGroup = new THREE.Group();
  private readonly summonCircleMat: THREE.ShaderMaterial;
  private readonly soulPillar: THREE.Mesh;
  private readonly soulPillarMat: THREE.ShaderMaterial;
  private readonly flashMats: THREE.MeshStandardMaterial[] = [];
  private magnetFieldMat: THREE.ShaderMaterial | null = null;
  private mageLanternOrb: THREE.Mesh | null = null;
  private mageStaffGroup: THREE.Group | null = null;
  private warriorShieldMesh: THREE.Mesh | null = null;
  private hpFillBar: THREE.Mesh | null = null;
  private hitFlashTimer = 0;
  private wispAccum = 0;
  private readonly themeColorHex: number;

  constructor(
    id: string,
    summonerId: string,
    isEnemy: boolean,
    x: number,
    z: number,
    facingAngle: number,
    role: SkeletonRole = 'mage',
  ) {
    this.id = id;
    this.summonerId = summonerId;
    this.isEnemy = isEnemy;
    this.role = role;
    this.maxHp = role === 'warrior' ? COMBAT.SKELETON_WARRIOR_HP : COMBAT.SKELETON_MAGE_HP;
    this.hp = this.maxHp;
    this.facingAngle = facingAngle;
    this.position = new THREE.Vector3(x, 0, z);
    this.root.position.copy(this.position);

    this.themeColorHex =
      role === 'warrior'
        ? isEnemy
          ? 0xfb7185
          : 0x38bdf8
        : isEnemy
          ? 0xe879f9
          : 0x4ade80;

    // 1. GLSL Necromantic Summoning Pentagram + Lifetime Gauge on ground
    this.summonCircleMat = createNecroSummonCircleMaterial(this.themeColorHex);
    const circlePlane = new THREE.Mesh(new THREE.PlaneGeometry(1.95, 1.95), this.summonCircleMat);
    circlePlane.rotation.x = -Math.PI / 2;
    circlePlane.position.y = 0.045;
    this.root.add(circlePlane);

    // 2. Vertical Rising Soul-Pillar Beam (plays during the 0.55s emergence!)
    this.soulPillarMat = createSoulPillarMaterial(this.themeColorHex);
    const pillarGeo = new THREE.CylinderGeometry(0.55, 0.78, 4.8, 20, 1, true);
    pillarGeo.translate(0, 2.4, 0);
    this.soulPillar = new THREE.Mesh(pillarGeo, this.soulPillarMat);
    this.root.add(this.soulPillar);

    this.bodyGroup.rotation.y = facingAngle;
    this.bodyGroup.position.y = -1.45;
    this.root.add(this.bodyGroup);

    if (role === 'warrior') {
      this.buildWarriorVisuals(isEnemy);
    } else {
      this.buildMageVisuals(isEnemy);
    }
  }

  public setPosition(nx: number, nz: number): void {
    this.position.set(nx, 0, nz);
    this.root.position.copy(this.position);
  }

  public syncFromSim(
    x: number,
    z: number,
    facingAngle: number,
    hp: number,
    maxHp: number,
    age: number,
    duration: number,
    fireTimer: number,
    hitFlash: boolean,
  ): void {
    if (this.position.x !== x || this.position.z !== z) {
      this.setPosition(x, z);
    }
    this.facingAngle = facingAngle;
    this.age = age;
    this.duration = duration;
    this.fireTimer = fireTimer;
    if (this.hp !== hp || this.maxHp !== maxHp) {
      this.maxHp = maxHp;
      this.hp = hp;
      this.syncHpBar();
    }
    if (hitFlash) {
      this.hitFlashTimer = 0.16;
    }
  }

  public takeDamage(amount: number): boolean {
    if (!this.alive || amount <= 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.16;
    this.syncHpBar();
    if (this.hp <= 0) {
      this.alive = false;
      return true;
    }
    return false;
  }

  public isWithinAttractRange(px: number, pz: number, extraRadius = 0): boolean {
    if (!this.alive || this.role !== 'warrior') return false;
    const r = this.attractRadius + extraRadius;
    const dx = px - this.position.x;
    const dz = pz - this.position.z;
    return dx * dx + dz * dz <= r * r;
  }

  public step(
    dt: number,
    nearestEnemyPos: { x: number; z: number } | null = null,
    rng: () => number = Math.random,
  ): SkeletonShot | null {
    if (!this.alive) return null;

    this.age += dt;
    if (this.age >= this.duration) {
      this.alive = false;
      return null;
    }

    if (nearestEnemyPos) {
      const dx = nearestEnemyPos.x - this.position.x;
      const dz = nearestEnemyPos.z - this.position.z;
      if (dx * dx + dz * dz > 1e-4) {
        this.facingAngle = Math.atan2(dx, dz);
      }
    }

    if (this.role !== 'mage') {
      return null;
    }

    this.fireTimer -= dt;
    if (this.fireTimer <= 0) {
      this.fireTimer += this.fireInterval;
      let angle: number;
      if (nearestEnemyPos) {
        const baseAngle = Math.atan2(
          nearestEnemyPos.x - this.position.x,
          nearestEnemyPos.z - this.position.z,
        );
        const spreadRad = (COMBAT.SKELETON_AIM_SPREAD_DEG * Math.PI) / 180;
        angle = baseAngle + (rng() * 2 - 1) * spreadRad;
      } else {
        angle = rng() * Math.PI * 2;
      }
      this.facingAngle = angle;
      const kind = rng() < COMBAT.SKELETON_ICE_BOLT_CHANCE ? 'ice_bolt' : 'fireball';
      return {
        direction: new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle)).normalize(),
        kind,
      };
    }
    return null;
  }

  public updateVisuals(renderDt: number, particles?: ParticleSystem): void {
    if (!this.alive) return;

    const emergeT = Math.min(1, this.age / SPAWN_EMERGE_SEC);
    const emergeEase = 1 - Math.pow(1 - emergeT, 3);
    const remainRatio = Math.max(0, 1 - this.age / this.duration);

    // Update necromantic summoning pentagram & vertical soul-pillar beam
    this.summonCircleMat.uniforms.uTime.value += renderDt;
    this.summonCircleMat.uniforms.uRemain.value = remainRatio;
    this.summonCircleMat.uniforms.uSpawnFlash.value = Math.max(0, 1 - emergeT * 1.15);

    const pillarAlpha = Math.max(0, 1 - emergeT * 1.1);
    this.soulPillar.visible = pillarAlpha > 0.01;
    if (this.soulPillar.visible) {
      this.soulPillarMat.uniforms.uTime.value += renderDt;
      this.soulPillarMat.uniforms.uAlpha.value = pillarAlpha;
      this.soulPillar.scale.set(0.85 + emergeT * 0.45, 1, 0.85 + emergeT * 0.45);
    }

    // Dramatic emergence from the earth + floating bob
    const idleBob =
      this.role === 'mage'
        ? 0.14 + Math.sin(this.age * 4.8) * 0.09
        : Math.sin(this.age * 3.6) * 0.05;
    this.bodyGroup.position.y = THREE.MathUtils.lerp(-1.45, idleBob, emergeEase);
    this.bodyGroup.rotation.y = this.facingAngle + (1 - emergeEase) * Math.PI * 0.9;

    // Mage staff lantern charges visibly brighter right before firing!
    if (this.mageLanternOrb && this.mageStaffGroup) {
      const charge = 1 - Math.min(1, this.fireTimer / Math.max(0.1, this.fireInterval));
      const pulse = 1 + Math.sin(this.age * (8 + charge * 18)) * (0.12 + charge * 0.25);
      this.mageLanternOrb.scale.setScalar(pulse * (0.95 + charge * 0.55));
      this.mageLanternOrb.rotation.y += renderDt * (4 + charge * 10);
      this.mageStaffGroup.position.y = Math.sin(this.age * 5.2) * 0.06 + charge * 0.12;
    }

    // Warrior magnetic taunt vortex field + pulsing spectral shield
    if (this.magnetFieldMat) {
      this.magnetFieldMat.uniforms.uTime.value += renderDt;
      this.magnetFieldMat.uniforms.uOpacity.value = Math.min(1, emergeEase) * (remainRatio < 0.15 ? remainRatio / 0.15 : 1);
    }
    if (this.warriorShieldMesh) {
      this.warriorShieldMesh.position.y = Math.sin(this.age * 4.2) * 0.045;
    }

    // Hit flash feedback
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - renderDt);
      const intensity = (this.hitFlashTimer / 0.16) * 1.1;
      for (const m of this.flashMats) {
        m.emissive.setHex(0xffffff);
        m.emissiveIntensity = intensity;
      }
    } else {
      for (const m of this.flashMats) {
        m.emissive.setHex(0x000000);
        m.emissiveIntensity = 0;
      }
    }

    // Subtle rising soul-fire wisps
    if (particles) {
      this.wispAccum += renderDt;
      if (this.wispAccum >= (emergeT < 1 ? 0.045 : 0.2)) {
        this.wispAccum = 0;
        particles.spawnSoulWisp(
          this.position.x,
          0.25,
          this.position.z,
          this.role === 'warrior' ? 0.65 : 0.45,
          this.themeColorHex,
          emergeT < 1 ? 0.95 : 0.62,
        );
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

  private syncHpBar(): void {
    if (!this.hpFillBar) return;
    const ratio = Math.max(0.01, this.hp / this.maxHp);
    this.hpFillBar.scale.x = ratio;
  }

  private buildHpBar(y: number, width: number, colorHex: number): void {
    const bg = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.06, 0.12, 0.08),
      new THREE.MeshBasicMaterial({ color: 0x0f172a }),
    );
    bg.position.set(0, y, 0);
    this.root.add(bg);

    const fill = new THREE.Mesh(
      new THREE.BoxGeometry(width, 0.09, 0.1),
      new THREE.MeshBasicMaterial({ color: colorHex }),
    );
    fill.position.set(0, y, 0);
    this.root.add(fill);
    this.hpFillBar = fill;
  }

  private buildMageVisuals(isEnemy: boolean): void {
    const built = buildVoxelSkeletonMage(isEnemy);
    this.bodyGroup.add(built.group);
    this.flashMats.push(...built.flashMats);
    this.mageStaffGroup = built.staffGroup;
    this.mageLanternOrb = built.lanternOrb;

    this.buildHpBar(1.92, 0.44, isEnemy ? 0xe879f9 : 0x4ade80);
  }

  private buildWarriorVisuals(isEnemy: boolean): void {
    const built = buildVoxelSkeletonWarrior(isEnemy);
    this.bodyGroup.add(built.group);
    this.flashMats.push(...built.flashMats);
    this.warriorShieldMesh = built.shieldMesh;

    // GLSL Inward-Spiraling Magnetic Projectile-Attraction Field (exact 1-cell = 2.0u radius)
    const magnetColor = isEnemy ? 0xfb7185 : 0x38bdf8;
    this.magnetFieldMat = createMagnetFieldMaterial(magnetColor);
    const magnetSize = (this.attractRadius / 0.94) * 2.0;
    const magnetPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(magnetSize, magnetSize),
      this.magnetFieldMat,
    );
    magnetPlane.rotation.x = -Math.PI / 2;
    magnetPlane.position.y = 0.038;
    this.root.add(magnetPlane);

    this.buildHpBar(1.98, 0.78, isEnemy ? 0xf43f5e : 0x38bdf8);
  }
}
