import * as THREE from 'three';
import type { StaticCircleObstacle, TerrainObstacle } from '../core/Physics.ts';
import {
  buildVoxelArcaneCrystal,
  buildVoxelSandObelisk,
} from './models/VoxelPropsBuilder.ts';

export interface BiomeMonolithSpec {
  id: string;
  kind: 'sand_obelisk' | 'arcane_crystal';
  x: number;
  z: number;
  radius: number;
  maxHp: number;
  rotationY: number;
}

/**
 * Destructible terrain monolith used for:
 * - Map 4 (沙海流沙): 5-HP Sandstone Obelisks
 * - Map 5 (秘境传送): 4-HP Arcane Crystal Pillars (shatter into a mini arcane blast when broken by spells!)
 */
export class BiomeMonolith implements StaticCircleObstacle, TerrainObstacle {
  public readonly id: string;
  public readonly kind: 'sand_obelisk' | 'arcane_crystal';
  public x: number;
  public z: number;
  public readonly radius: number;
  public readonly maxHp: number;

  public hp: number;
  public alive = true;
  public readonly root = new THREE.Group();

  private readonly pivot = new THREE.Group();
  private readonly materials: THREE.MeshStandardMaterial[] = [];
  private readonly baseColors: THREE.Color[] = [];
  private readonly hpPips: THREE.Mesh[] = [];
  private readonly hpBarGroup = new THREE.Group();

  private shakeTimer = 0;
  private shakeDirX = 0;
  private shakeDirZ = 0;
  private hitFlashTimer = 0;
  private pulseTime = Math.random() * 10;

  constructor(spec: BiomeMonolithSpec) {
    this.id = spec.id;
    this.kind = spec.kind;
    this.x = spec.x;
    this.z = spec.z;
    this.radius = spec.radius;
    this.maxHp = spec.maxHp;
    this.hp = spec.maxHp;

    this.root.position.set(spec.x, 0, spec.z);
    this.root.add(this.pivot);

    if (spec.kind === 'sand_obelisk') {
      this.buildSandObelisk(spec.rotationY);
    } else {
      this.buildArcaneCrystal(spec.rotationY);
    }
    this.buildHpPips();
  }

  public setPosition(nx: number, nz: number): void {
    this.x = nx;
    this.z = nz;
    this.root.position.set(nx, 0, nz);
  }

  public takeDamage(amount: number, hitDirX: number, hitDirZ: number): boolean {
    if (!this.alive) return false;
    const len = Math.hypot(hitDirX, hitDirZ) || 1;
    this.shakeDirX = hitDirX / len;
    this.shakeDirZ = hitDirZ / len;
    this.shakeTimer = amount > 0 ? 0.24 : 0.12;

    if (amount <= 0) return false;

    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.16;
    this.updateDamageVisuals();

    if (this.hp <= 0) {
      this.alive = false;
      return true;
    }
    return false;
  }

  public updateVisuals(renderDt: number): void {
    if (!this.alive) return;
    this.pulseTime += renderDt;

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - renderDt);
      const t = this.shakeTimer / 0.24;
      const wobble = Math.sin(t * Math.PI * 6) * t * 0.12;
      this.pivot.rotation.z = -this.shakeDirX * wobble;
      this.pivot.rotation.x = this.shakeDirZ * wobble;
    } else {
      this.pivot.rotation.x = 0;
      this.pivot.rotation.z = 0;
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - renderDt);
      const ratio = this.hitFlashTimer / 0.16;
      for (const mat of this.materials) {
        mat.emissive.setHex(0xffffff);
        mat.emissiveIntensity = ratio * 0.85;
      }
    } else if (this.kind === 'arcane_crystal') {
      const glow = 0.35 + Math.sin(this.pulseTime * 3.5) * 0.14;
      for (const mat of this.materials) {
        mat.emissive.setHex(0x9333ea);
        mat.emissiveIntensity = glow;
      }
    } else {
      for (const mat of this.materials) {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }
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

  private buildSandObelisk(rotationY: number): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(this.radius - 0.08, this.radius, 24),
      new THREE.MeshBasicMaterial({
        color: 0xd97706,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.025;
    this.root.add(ring);

    const built = buildVoxelSandObelisk(this.radius);
    built.group.rotation.y = Math.round(rotationY / (Math.PI * 0.25)) * (Math.PI * 0.25);
    this.materials.push(...built.materials);
    this.baseColors.push(...built.baseColors);
    this.pivot.add(built.group);
  }

  private buildArcaneCrystal(rotationY: number): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(this.radius - 0.08, this.radius, 24),
      new THREE.MeshBasicMaterial({
        color: 0xc084fc,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.025;
    this.root.add(ring);

    const built = buildVoxelArcaneCrystal(this.radius);
    built.group.rotation.y = Math.round(rotationY / (Math.PI * 0.25)) * (Math.PI * 0.25);
    this.materials.push(...built.materials);
    this.baseColors.push(...built.baseColors);
    this.pivot.add(built.group);
  }

  private buildHpPips(): void {
    this.hpBarGroup.position.set(0, 4.15, 0);
    this.hpBarGroup.visible = false;

    const spacing = 0.28;
    for (let i = 0; i < this.maxHp; i++) {
      const pip = new THREE.Mesh(
        new THREE.BoxGeometry(0.2, 0.12, 0.12),
        new THREE.MeshBasicMaterial({ color: this.kind === 'arcane_crystal' ? 0xc084fc : 0xfbbf24 }),
      );
      pip.position.x = (i - (this.maxHp - 1) / 2) * spacing;
      this.hpBarGroup.add(pip);
      this.hpPips.push(pip);
    }
    this.root.add(this.hpBarGroup);
  }

  private updateDamageVisuals(): void {
    const damageRatio = 1 - this.hp / this.maxHp;
    const scorch = new THREE.Color(0x292524);
    for (let i = 0; i < this.materials.length; i++) {
      this.materials[i].color.copy(this.baseColors[i]).lerp(scorch, damageRatio * 0.55);
    }

    this.hpBarGroup.visible = this.hp > 0 && this.hp < this.maxHp;
    for (let i = 0; i < this.hpPips.length; i++) {
      const mat = this.hpPips[i].material as THREE.MeshBasicMaterial;
      if (i < this.hp) {
        mat.color.setHex(this.hp === 1 ? 0xef4444 : 0xfacc15);
      } else {
        mat.color.setHex(0x1f2937);
      }
    }
  }
}
