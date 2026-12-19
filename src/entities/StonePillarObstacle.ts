import * as THREE from 'three';
import { MAP2_PILLARS } from '../config/constants.ts';
import type { StaticCircleObstacle, TerrainObstacle } from '../core/Physics.ts';
import { buildVoxelStonePillar } from './models/VoxelPropsBuilder.ts';

export interface StonePillarSpec {
  id: string;
  x: number;
  z: number;
  radius: number;
  height: number;
  rotationY: number;
}

export interface PillarImpactEvent {
  pillarId: string;
  startX: number;
  startZ: number;
  dirX: number;
  dirZ: number;
  length: number;
  halfWidth: number;
  damage: number;
}

/**
 * Destructible 10-HP Stone Pillar for Map 2 (石林).
 * - Blocks movement and projectiles.
 * - Destroyed by projectile: topples along the LAST damage source's direction, dealing 20 damage
 *   to wizards caught along its fallen path!
 * - Destroyed by shrink zone: crumbles silently in place WITHOUT toppling or dealing fall damage.
 */
export class StonePillarObstacle implements StaticCircleObstacle, TerrainObstacle {
  public readonly id: string;
  public readonly kind = 'stone_pillar' as const;
  public x: number;
  public z: number;
  public readonly radius: number;
  public readonly height: number;
  public readonly maxHp: number = MAP2_PILLARS.MAX_HP;

  public hp: number = MAP2_PILLARS.MAX_HP;
  public alive = true;
  public toppling = false;
  public toppledDone = false;

  public readonly root = new THREE.Group();

  private readonly pivot = new THREE.Group();
  private readonly stoneMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly baseColors: THREE.Color[] = [];
  private readonly fallTelegraph: THREE.Mesh;

  // Dynamic HP canvas sprite (shown once damaged)
  private hpCanvas: HTMLCanvasElement | null = null;
  private hpCtx: CanvasRenderingContext2D | null = null;
  private hpTexture: THREE.CanvasTexture | null = null;
  private hpSprite: THREE.Sprite | null = null;

  private shakeTimer = 0;
  private shakeDirX = 0;
  private shakeDirZ = 0;
  private hitFlashTimer = 0;

  private fallDirX = 0;
  private fallDirZ = 1;
  private fallElapsed = 0;
  private impactTriggered = false;
  private fadeTimer = 0;

  constructor(spec: StonePillarSpec) {
    this.id = spec.id;
    this.x = spec.x;
    this.z = spec.z;
    this.radius = spec.radius;
    this.height = spec.height;

    this.root.position.set(spec.x, 0, spec.z);
    this.root.add(this.pivot);

    this.buildPillarVisuals(spec);
    this.fallTelegraph = this.buildFallTelegraph();
    this.buildHpBadge();
  }

  /**
   * Applies projectile terrain damage (1 for fireball, 3 for giant fireball, 0 for ricochet).
   * Returns true if the pillar breaks and starts toppling along (hitDirX, hitDirZ).
   */
  public takeDamage(amount: number, hitDirX: number, hitDirZ: number): boolean {
    if (!this.alive) return false;

    const len = Math.hypot(hitDirX, hitDirZ) || 1;
    this.shakeDirX = hitDirX / len;
    this.shakeDirZ = hitDirZ / len;
    this.shakeTimer = amount > 0 ? 0.24 : 0.12;

    if (amount <= 0) {
      return false;
    }

    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.16;
    this.updateDamageVisuals();

    if (this.hp <= 0) {
      this.alive = false;
      this.startTopple(this.shakeDirX, this.shakeDirZ);
      return true;
    }
    return false;
  }

  /**
   * Destroys the pillar via shrink zone WITHOUT triggering toppling or crush damage.
   */
  public destroyByShrinkZone(): void {
    this.alive = false;
    this.toppling = false;
    this.toppledDone = true;
    this.fallTelegraph.visible = false;
    if (this.hpSprite) this.hpSprite.visible = false;
  }

  public setPosition(nx: number, nz: number): void {
    this.x = nx;
    this.z = nz;
    this.root.position.set(nx, 0, nz);
  }

  private startTopple(dirX: number, dirZ: number): void {
    this.toppling = true;
    this.toppledDone = false;
    this.fallElapsed = 0;
    this.impactTriggered = false;
    this.fadeTimer = 0;
    this.fallDirX = dirX;
    this.fallDirZ = dirZ;

    if (this.hpSprite) this.hpSprite.visible = false;

    // Orient pivot so rotating +X tilts the pillar directly along (fallDirX, fallDirZ)
    const fallAngle = Math.atan2(dirX, dirZ);
    this.pivot.rotation.set(0, fallAngle, 0);

    // Show ground fall path danger strip along +Z of rotated telegraph
    this.fallTelegraph.rotation.y = fallAngle;
    this.fallTelegraph.visible = true;
  }

  /**
   * Steps toppling animation on fixed/render dt. Returns a PillarImpactEvent on the exact
   * tick the pillar slams onto the ground so main.ts can deal 20 crush damage once!
   */
  public stepTopple(dt: number): PillarImpactEvent | null {
    if (!this.toppling) return null;

    if (!this.impactTriggered) {
      this.fallElapsed += dt;
      const t = Math.min(1, this.fallElapsed / MAP2_PILLARS.FALL_DURATION);
      // Gravity-like accelerating fall
      const eased = t * t;
      this.pivot.rotation.order = 'YXZ';
      this.pivot.rotation.x = eased * (Math.PI * 0.5);

      if (t >= 1) {
        this.impactTriggered = true;
        this.fallTelegraph.visible = false;
        return {
          pillarId: this.id,
          startX: this.x,
          startZ: this.z,
          dirX: this.fallDirX,
          dirZ: this.fallDirZ,
          length: MAP2_PILLARS.FALL_LENGTH,
          halfWidth: this.radius * 0.95,
          damage: MAP2_PILLARS.FALL_DAMAGE,
        };
      }
      return null;
    }

    // Briefly linger on ground, then sink/clean up
    this.fadeTimer += dt;
    if (this.fadeTimer >= 0.65) {
      this.toppling = false;
      this.toppledDone = true;
    } else {
      const s = 1 - this.fadeTimer / 0.65;
      this.pivot.position.y = -(1 - s) * 0.8;
    }
    return null;
  }

  public updateVisuals(renderDt: number): void {
    if (!this.alive) return;

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - renderDt);
      const t = this.shakeTimer / 0.24;
      const wobble = Math.sin(t * Math.PI * 6) * t * 0.08;
      this.pivot.rotation.z = -this.shakeDirX * wobble;
      this.pivot.rotation.x = this.shakeDirZ * wobble;
    } else {
      this.pivot.rotation.x = 0;
      this.pivot.rotation.z = 0;
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - renderDt);
      const ratio = this.hitFlashTimer / 0.16;
      for (const mat of this.stoneMaterials) {
        mat.emissive.setHex(0xffb703);
        mat.emissiveIntensity = ratio * 0.7;
      }
    } else {
      for (const mat of this.stoneMaterials) {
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
    if (this.hpTexture) this.hpTexture.dispose();
  }

  private buildPillarVisuals(spec: StonePillarSpec): void {
    const baseRing = new THREE.Mesh(
      new THREE.RingGeometry(this.radius - 0.08, this.radius, 24),
      new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = 0.025;
    this.root.add(baseRing);

    const built = buildVoxelStonePillar(this.radius, this.height);
    built.group.rotation.y = Math.round(spec.rotationY / (Math.PI * 0.25)) * (Math.PI * 0.25);
    this.stoneMaterials.push(...built.materials);
    this.baseColors.push(...built.baseColors);
    this.pivot.add(built.group);
  }

  private buildFallTelegraph(): THREE.Mesh {
    const length = MAP2_PILLARS.FALL_LENGTH;
    const width = this.radius * 1.9;
    const geo = new THREE.PlaneGeometry(width, length);
    geo.rotateX(-Math.PI / 2);
    // Shift geometry forward along +Z so origin sits at pillar base
    geo.translate(0, 0.045, length * 0.5);

    const mat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false;
    this.root.add(mesh);
    return mesh;
  }

  private buildHpBadge(): void {
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 192;
    canvas.height = 56;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    this.hpCanvas = canvas;
    this.hpCtx = ctx;
    this.hpTexture = new THREE.CanvasTexture(canvas);

    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.hpTexture,
        transparent: true,
        depthTest: false,
      }),
    );
    sprite.position.set(0, this.height + 0.75, 0);
    sprite.scale.set(2.0, 0.58, 1);
    sprite.visible = false;
    this.root.add(sprite);
    this.hpSprite = sprite;
  }

  private updateDamageVisuals(): void {
    const damageRatio = 1 - this.hp / this.maxHp;
    const crackTint = new THREE.Color(0x3f3a36);
    for (let i = 0; i < this.stoneMaterials.length; i++) {
      this.stoneMaterials[i].color.copy(this.baseColors[i]).lerp(crackTint, damageRatio * 0.65);
    }

    if (!this.hpCtx || !this.hpCanvas || !this.hpTexture || !this.hpSprite) return;
    this.hpSprite.visible = this.hp > 0 && this.hp < this.maxHp;
    if (!this.hpSprite.visible) return;

    const ctx = this.hpCtx;
    ctx.clearRect(0, 0, 192, 56);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
    ctx.beginPath();
    ctx.roundRect(6, 6, 180, 44, 10);
    ctx.fill();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    const ratio = this.hp / this.maxHp;
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.roundRect(16, 32, 160, 10, 4);
    ctx.fill();

    ctx.fillStyle = ratio > 0.5 ? '#94a3b8' : ratio > 0.25 ? '#facc15' : '#ef4444';
    ctx.beginPath();
    ctx.roundRect(16, 32, Math.max(6, 160 * ratio), 10, 4);
    ctx.fill();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 17px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`石柱 ${this.hp}/${this.maxHp}`, 96, 20);

    this.hpTexture.needsUpdate = true;
  }
}
