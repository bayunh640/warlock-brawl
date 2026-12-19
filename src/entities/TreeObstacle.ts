import * as THREE from 'three';
import { MAP1_TREES } from '../config/constants.ts';
import type { StaticCircleObstacle, TerrainObstacle } from '../core/Physics.ts';
import { buildVoxelTree } from './models/VoxelPropsBuilder.ts';

export interface TreeSpec {
  id: string;
  x: number;
  z: number;
  radius: number;
  canopyRadius: number;
  heightScale: number;
  rotationY: number;
  variant: 'pine' | 'oak';
  theme?: 'forest' | 'snow';
}

export class TreeObstacle implements StaticCircleObstacle, TerrainObstacle {
  public readonly id: string;
  public readonly kind = 'tree' as const;
  public x: number;
  public z: number;
  public readonly radius: number;
  public readonly canopyRadius: number;

  public readonly maxHp: number = MAP1_TREES.MAX_HP;
  public hp: number = MAP1_TREES.MAX_HP;
  public alive = true;

  public readonly root = new THREE.Group();

  private readonly treePivot = new THREE.Group();
  private readonly foliageGroup = new THREE.Group();
  private readonly foliageMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly baseFoliageColors: THREE.Color[] = [];
  private readonly hpPips: THREE.Mesh[] = [];
  private readonly hpBarGroup = new THREE.Group();

  private shakeTimer = 0;
  private shakeDirX = 0;
  private shakeDirZ = 0;
  private hitFlashTimer = 0;

  constructor(spec: TreeSpec) {
    this.id = spec.id;
    this.x = spec.x;
    this.z = spec.z;
    this.radius = spec.radius;
    this.canopyRadius = spec.canopyRadius;

    this.root.position.set(spec.x, 0, spec.z);
    this.root.add(this.treePivot);

    this.buildTreeVisuals(spec);
    this.buildHpPips();
  }

  /**
   * Applies terrain damage from a projectile hit (1 for fireball, 3 for giant fireball, 0 for ricochet).
   * Returns true if the tree is destroyed (hp reaches 0).
   */
  public takeDamage(amount: number, hitDirX: number, hitDirZ: number): boolean {
    if (!this.alive) return false;

    const len = Math.hypot(hitDirX, hitDirZ) || 1;
    this.shakeDirX = hitDirX / len;
    this.shakeDirZ = hitDirZ / len;
    this.shakeTimer = amount > 0 ? 0.28 : 0.14;

    if (amount <= 0) {
      return false;
    }

    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.16;
    this.updateDamageVisuals();

    if (this.hp <= 0) {
      this.alive = false;
      return true;
    }
    return false;
  }

  public takeHit(hitDirX: number, hitDirZ: number): boolean {
    return this.takeDamage(1, hitDirX, hitDirZ);
  }

  public setPosition(nx: number, nz: number): void {
    this.x = nx;
    this.z = nz;
    this.root.position.set(nx, 0, nz);
  }

  public updateVisuals(renderDt: number): void {
    if (!this.alive) return;

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - renderDt);
      const t = this.shakeTimer / 0.28;
      const wobble = Math.sin(t * Math.PI * 5) * t * 0.24;
      this.treePivot.rotation.z = -this.shakeDirX * wobble;
      this.treePivot.rotation.x = this.shakeDirZ * wobble;
    } else {
      this.treePivot.rotation.x = 0;
      this.treePivot.rotation.z = 0;
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - renderDt);
      const ratio = this.hitFlashTimer / 0.16;
      for (const mat of this.foliageMaterials) {
        mat.emissive.setHex(0xff6b1a);
        mat.emissiveIntensity = ratio * 0.85;
      }
    } else {
      for (const mat of this.foliageMaterials) {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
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

  private buildTreeVisuals(spec: TreeSpec): void {
    // Ground collider outline so players clearly feel the exact obstacle boundary
    const baseRing = new THREE.Mesh(
      new THREE.RingGeometry(this.radius - 0.08, this.radius, 24),
      new THREE.MeshBasicMaterial({
        color: spec.theme === 'snow' ? 0x38bdf8 : 0x14532d,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = 0.025;
    this.root.add(baseRing);

    // Snap tree orientation to crisp 45-degree voxel increments
    const snappedYaw = Math.round(spec.rotationY / (Math.PI * 0.25)) * (Math.PI * 0.25);
    const built = buildVoxelTree(
      spec.variant,
      spec.theme ?? 'forest',
      this.radius,
      this.canopyRadius,
      spec.heightScale,
    );
    built.trunkMesh.rotation.y = snappedYaw;
    this.treePivot.add(built.trunkMesh);

    this.foliageGroup.rotation.y = snappedYaw;
    this.foliageGroup.add(built.foliageMesh);
    this.treePivot.add(this.foliageGroup);

    this.foliageMaterials.push(built.foliageMat);
    this.baseFoliageColors.push(built.foliageMat.color.clone());
  }

  private buildHpPips(): void {
    this.hpBarGroup.position.set(0, 3.85, 0);
    this.hpBarGroup.visible = false;

    const spacing = 0.34;
    for (let i = 0; i < this.maxHp; i++) {
      const pip = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.14, 0.14),
        new THREE.MeshBasicMaterial({ color: 0x4ade80 }),
      );
      pip.position.x = (i - (this.maxHp - 1) / 2) * spacing;
      this.hpBarGroup.add(pip);
      this.hpPips.push(pip);
    }
    this.root.add(this.hpBarGroup);
  }

  private updateDamageVisuals(): void {
    const damageRatio = 1 - this.hp / this.maxHp;
    const scorchColor = new THREE.Color(0x5c3a21);

    for (let i = 0; i < this.foliageMaterials.length; i++) {
      this.foliageMaterials[i].color
        .copy(this.baseFoliageColors[i])
        .lerp(scorchColor, damageRatio * 0.72);
    }

    // Visually shrink and slightly tilt canopy as tree gets charred
    const scale = 1 - damageRatio * 0.22;
    this.foliageGroup.scale.setScalar(scale);

    // Show 3-pip HP bar once damaged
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
