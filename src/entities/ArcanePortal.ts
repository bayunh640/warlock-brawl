import * as THREE from 'three';
import { MAP5_ARCANE } from '../config/constants.ts';

export interface PortalPairSpec {
  pairIndex: number;
  colorHex: number;
  a: { x: number; z: number };
  b: { x: number; z: number };
}

interface PortalPadVisual {
  group: THREE.Group;
  outerRing: THREE.Mesh;
  innerRing: THREE.Mesh;
  coreDisc: THREE.Mesh;
}

/**
 * Paired bidirectional Arcane Portal for Map 5 (秘境传送):
 * - Both wizards AND projectiles entering Pad A immediately emerge from Pad B (and vice versa)!
 * - Pair 0 = Cyan, Pair 1 = Gold for instant visual recognition.
 */
export class ArcanePortalPair {
  public readonly pairIndex: number;
  public readonly colorHex: number;
  public readonly radius: number = MAP5_ARCANE.PORTAL_RADIUS;
  public readonly a: { x: number; z: number };
  public readonly b: { x: number; z: number };

  public alive = true;
  public readonly root = new THREE.Group();

  private readonly padA: PortalPadVisual;
  private readonly padB: PortalPadVisual;
  private animTime = 0;

  constructor(spec: PortalPairSpec) {
    this.pairIndex = spec.pairIndex;
    this.colorHex = spec.colorHex;
    this.a = { ...spec.a };
    this.b = { ...spec.b };

    this.padA = this.buildPadVisual(spec.a.x, spec.a.z, spec.colorHex);
    this.padB = this.buildPadVisual(spec.b.x, spec.b.z, spec.colorHex);
    this.root.add(this.padA.group, this.padB.group);
  }

  /**
   * Returns destination pad coordinates if point (px, pz) overlaps either portal pad, else null.
   */
  public getDestinationForPoint(
    px: number,
    pz: number,
    extraRadius = 0,
  ): { fromX: number; fromZ: number; toX: number; toZ: number } | null {
    if (!this.alive) return null;
    const triggerR = this.radius + extraRadius;
    const triggerSq = triggerR * triggerR;

    const dASq = (px - this.a.x) * (px - this.a.x) + (pz - this.a.z) * (pz - this.a.z);
    if (dASq <= triggerSq) {
      return { fromX: this.a.x, fromZ: this.a.z, toX: this.b.x, toZ: this.b.z };
    }

    const dBSq = (px - this.b.x) * (px - this.b.x) + (pz - this.b.z) * (pz - this.b.z);
    if (dBSq <= triggerSq) {
      return { fromX: this.b.x, fromZ: this.b.z, toX: this.a.x, toZ: this.a.z };
    }

    return null;
  }

  public isEngulfedByShrinkZone(safeRadius: number): boolean {
    const sq = safeRadius * safeRadius;
    return (
      this.a.x * this.a.x + this.a.z * this.a.z >= sq ||
      this.b.x * this.b.x + this.b.z * this.b.z >= sq
    );
  }

  public updateVisuals(renderDt: number): void {
    if (!this.alive) return;
    this.animTime += renderDt;
    const pulse = 0.94 + Math.sin(this.animTime * 4.5) * 0.06;

    for (const pad of [this.padA, this.padB]) {
      pad.outerRing.rotation.z += renderDt * 1.8;
      pad.innerRing.rotation.z -= renderDt * 3.1;
      pad.coreDisc.scale.setScalar(pulse);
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

  private buildPadVisual(x: number, z: number, colorHex: number): PortalPadVisual {
    const group = new THREE.Group();
    group.position.set(x, 0, z);

    const coreDisc = new THREE.Mesh(
      new THREE.CircleGeometry(this.radius * 0.78, 32),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    coreDisc.rotation.x = -Math.PI / 2;
    coreDisc.position.y = 0.028;

    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(this.radius - 0.14, this.radius, 8),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.036;

    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(this.radius * 0.48, this.radius * 0.62, 6),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.04;

    // Soft vertical beacon haze
    const column = new THREE.Mesh(
      new THREE.CylinderGeometry(this.radius * 0.55, this.radius * 0.75, 1.4, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    column.position.y = 0.7;

    group.add(coreDisc, outerRing, innerRing, column);
    return { group, outerRing, innerRing, coreDisc };
  }
}
