import * as THREE from 'three';
import {
  MAP1_TREES,
  MAP2_PILLARS,
  MAP3_SNOW,
  MAP4_DESERT,
  MAP5_ARCANE,
  PHYSICS,
  SHRINK_ZONE,
  SPAWNS,
  type MapId,
} from '../config/constants.ts';
import type { TerrainObstacle } from '../core/Physics.ts';
import type { ParticleSystem } from '../effects/ParticleSystem.ts';
import { ArcanePortalPair, type PortalPairSpec } from '../entities/ArcanePortal.ts';
import { BiomeMonolith, type BiomeMonolithSpec } from '../entities/BiomeMonolith.ts';
import { IcePatch, type IcePatchSpec } from '../entities/IcePatch.ts';
import { QuicksandPatch, type QuicksandSpec } from '../entities/QuicksandPatch.ts';
import {
  StonePillarObstacle,
  type StonePillarSpec,
} from '../entities/StonePillarObstacle.ts';
import { TreeObstacle, type TreeSpec } from '../entities/TreeObstacle.ts';
import { buildVoxelBeaconPost } from '../entities/models/VoxelPropsBuilder.ts';

export interface TreeLayoutSummary {
  specs: TreeSpec[];
  totalCanopyArea: number;
  totalColliderArea: number;
  canopyAreaRatio: number;
  colliderAreaRatio: number;
}

export interface Map3SnowLayout {
  trees: TreeSpec[];
  icePatches: IcePatchSpec[];
}

export interface Map4DesertLayout {
  quicksands: QuicksandSpec[];
  obelisks: BiomeMonolithSpec[];
}

export interface Map5ArcaneLayout {
  portalPairs: PortalPairSpec[];
  crystals: BiomeMonolithSpec[];
}

export interface SpawnAnchor {
  x: number;
  z: number;
}

const DEFAULT_SPAWNS: SpawnAnchor[] = [SPAWNS.PLAYER, ...SPAWNS.BOTS];

function samplePointInCircle(maxRadius: number, rng: () => number): { x: number; z: number } {
  const r = Math.sqrt(rng()) * maxRadius;
  const theta = rng() * Math.PI * 2;
  return { x: Math.cos(theta) * r, z: Math.sin(theta) * r };
}

/**
 * Map 1 pure random tree layout generator inside the circular arena (strictly <= 30% map area).
 */
export function generateRandomTreeLayout(
  spawnAnchors: SpawnAnchor[] = DEFAULT_SPAWNS,
  rng: () => number = Math.random,
): TreeLayoutSummary {
  const maxAllowedArea = PHYSICS.ARENA_AREA * MAP1_TREES.MAX_AREA_RATIO;
  const targetCount =
    MAP1_TREES.MIN_COUNT +
    Math.floor(rng() * (MAP1_TREES.MAX_COUNT - MAP1_TREES.MIN_COUNT + 1));

  const specs: TreeSpec[] = [];
  let totalCanopyArea = 0;
  let totalColliderArea = 0;

  const usableRadius = Math.min(SHRINK_ZONE.INITIAL_SAFE_RADIUS - 1.0, PHYSICS.ARENA_RADIUS - MAP1_TREES.BORDER_MARGIN);
  const maxAttempts = targetCount * 45;

  for (let attempt = 0; attempt < maxAttempts && specs.length < targetCount; attempt++) {
    const radius =
      MAP1_TREES.MIN_COLLIDER_RADIUS +
      rng() * (MAP1_TREES.MAX_COLLIDER_RADIUS - MAP1_TREES.MIN_COLLIDER_RADIUS);
    const canopyRadius = radius * MAP1_TREES.CANOPY_RADIUS_MULTIPLIER;
    const canopyArea = Math.PI * canopyRadius * canopyRadius;

    if (totalCanopyArea + canopyArea > maxAllowedArea) {
      continue;
    }

    const { x, z } = samplePointInCircle(Math.max(1, usableRadius - radius), rng);

    let tooCloseToSpawn = false;
    for (const spawn of spawnAnchors) {
      if (Math.hypot(x - spawn.x, z - spawn.z) < MAP1_TREES.SPAWN_CLEARANCE + radius) {
        tooCloseToSpawn = true;
        break;
      }
    }
    if (tooCloseToSpawn) continue;

    let overlapsTree = false;
    for (const existing of specs) {
      if (Math.hypot(x - existing.x, z - existing.z) < existing.radius + radius + MAP1_TREES.TREE_GAP) {
        overlapsTree = true;
        break;
      }
    }
    if (overlapsTree) continue;

    specs.push({
      id: `tree-${specs.length + 1}`,
      x,
      z,
      radius,
      canopyRadius,
      heightScale: 0.9 + rng() * 0.35,
      rotationY: rng() * Math.PI * 2,
      variant: rng() < 0.55 ? 'pine' : 'oak',
      theme: 'forest',
    });
    totalCanopyArea += canopyArea;
    totalColliderArea += Math.PI * radius * radius;
  }

  return {
    specs,
    totalCanopyArea,
    totalColliderArea,
    canopyAreaRatio: totalCanopyArea / PHYSICS.ARENA_AREA,
    colliderAreaRatio: totalColliderArea / PHYSICS.ARENA_AREA,
  };
}

/**
 * Map 2 pure random Stone Pillar generator inside circular arena: exactly 10 pillars (10 HP each).
 */
export function generateMap2PillarLayout(
  spawnAnchors: SpawnAnchor[] = DEFAULT_SPAWNS,
  rng: () => number = Math.random,
): StonePillarSpec[] {
  const specs: StonePillarSpec[] = [];
  const usableRadius = Math.min(SHRINK_ZONE.INITIAL_SAFE_RADIUS - 1.2, PHYSICS.ARENA_RADIUS - MAP2_PILLARS.BORDER_MARGIN);
  const r = MAP2_PILLARS.RADIUS;

  for (let attempt = 0; attempt < 1600 && specs.length < MAP2_PILLARS.COUNT; attempt++) {
    const { x, z } = samplePointInCircle(Math.max(1, usableRadius - r), rng);

    let blocked = false;
    for (const spawn of spawnAnchors) {
      if (Math.hypot(x - spawn.x, z - spawn.z) < MAP2_PILLARS.SPAWN_CLEARANCE + r) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    const minGap = attempt < 900 ? MAP2_PILLARS.PILLAR_GAP : 0.9;
    for (const existing of specs) {
      if (Math.hypot(x - existing.x, z - existing.z) < existing.radius + r + minGap) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    specs.push({
      id: `pillar-${specs.length + 1}`,
      x,
      z,
      radius: r,
      height: MAP2_PILLARS.HEIGHT * (0.94 + rng() * 0.14),
      rotationY: rng() * Math.PI * 2,
    });
  }

  return specs;
}

/**
 * Map 3 pure random Snowfield generator inside circular arena:
 * exactly 15 snow trees + 5 random-sized regular ice patches.
 */
export function generateMap3SnowLayout(
  spawnAnchors: SpawnAnchor[] = DEFAULT_SPAWNS,
  rng: () => number = Math.random,
): Map3SnowLayout {
  const icePatches: IcePatchSpec[] = [];
  const usableRadius = Math.min(SHRINK_ZONE.INITIAL_SAFE_RADIUS - 1.0, PHYSICS.ARENA_RADIUS - MAP3_SNOW.BORDER_MARGIN);

  // 1. Place exactly 5 regular random-sized ice patches strictly inside the circle
  for (let attempt = 0; attempt < 1200 && icePatches.length < MAP3_SNOW.ICE_PATCH_COUNT; attempt++) {
    const shape: 'circle' | 'rect' = rng() < 0.55 ? 'circle' : 'rect';
    const halfX =
      MAP3_SNOW.ICE_MIN_HALF + rng() * (MAP3_SNOW.ICE_MAX_HALF - MAP3_SNOW.ICE_MIN_HALF);
    const halfZ =
      shape === 'circle'
        ? halfX
        : MAP3_SNOW.ICE_MIN_HALF + rng() * (MAP3_SNOW.ICE_MAX_HALF - MAP3_SNOW.ICE_MIN_HALF);

    const boundingR = shape === 'circle' ? halfX : Math.hypot(halfX, halfZ);
    const { x, z } = samplePointInCircle(Math.max(2, usableRadius - boundingR), rng);

    let overlaps = false;
    const gap = attempt < 700 ? MAP3_SNOW.ICE_GAP : 0.15;
    for (const existing of icePatches) {
      const existingR =
        existing.shape === 'circle' ? existing.halfX : Math.hypot(existing.halfX, existing.halfZ);
      if (Math.hypot(x - existing.x, z - existing.z) < boundingR + existingR + gap) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    icePatches.push({
      id: `ice-${icePatches.length + 1}`,
      shape,
      x,
      z,
      halfX,
      halfZ,
    });
  }

  // 2. Place exactly 15 snow pine trees inside the circular arena
  const trees: TreeSpec[] = [];
  for (let attempt = 0; attempt < 2000 && trees.length < MAP3_SNOW.TREE_COUNT; attempt++) {
    const radius =
      MAP1_TREES.MIN_COLLIDER_RADIUS +
      rng() * (MAP1_TREES.MAX_COLLIDER_RADIUS - MAP1_TREES.MIN_COLLIDER_RADIUS);
    const canopyRadius = radius * MAP1_TREES.CANOPY_RADIUS_MULTIPLIER;
    const { x, z } = samplePointInCircle(Math.max(2, usableRadius - radius), rng);

    let blocked = false;
    for (const spawn of spawnAnchors) {
      if (Math.hypot(x - spawn.x, z - spawn.z) < MAP1_TREES.SPAWN_CLEARANCE + radius) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    if (attempt < 1100) {
      for (const ice of icePatches) {
        if (
          Math.abs(x - ice.x) < ice.halfX + radius * 0.4 &&
          Math.abs(z - ice.z) < ice.halfZ + radius * 0.4
        ) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
    }

    const gap = attempt < 1300 ? MAP1_TREES.TREE_GAP : 0.65;
    for (const existing of trees) {
      if (Math.hypot(x - existing.x, z - existing.z) < existing.radius + radius + gap) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    trees.push({
      id: `snow-tree-${trees.length + 1}`,
      x,
      z,
      radius,
      canopyRadius,
      heightScale: 0.92 + rng() * 0.35,
      rotationY: rng() * Math.PI * 2,
      variant: 'pine',
      theme: 'snow',
    });
  }

  return { trees, icePatches };
}

/**
 * Map 4 pure circular Desert generator: 4 Quicksand vortexes + 8 Sandstone Obelisks (5 HP).
 */
export function generateMap4DesertLayout(
  spawnAnchors: SpawnAnchor[] = DEFAULT_SPAWNS,
  rng: () => number = Math.random,
): Map4DesertLayout {
  const quicksands: QuicksandSpec[] = [];
  const usableR = Math.min(SHRINK_ZONE.INITIAL_SAFE_RADIUS - 1.2, PHYSICS.ARENA_RADIUS - MAP4_DESERT.BORDER_MARGIN);

  for (let attempt = 0; attempt < 900 && quicksands.length < MAP4_DESERT.QUICKSAND_COUNT; attempt++) {
    const radius =
      MAP4_DESERT.QUICKSAND_MIN_RADIUS +
      rng() * (MAP4_DESERT.QUICKSAND_MAX_RADIUS - MAP4_DESERT.QUICKSAND_MIN_RADIUS);
    const { x, z } = samplePointInCircle(Math.max(2, usableR - radius), rng);

    let overlaps = false;
    for (const q of quicksands) {
      if (Math.hypot(x - q.x, z - q.z) < radius + q.radius + 1.5) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    quicksands.push({ id: `qs-${quicksands.length + 1}`, x, z, radius });
  }

  const obelisks: BiomeMonolithSpec[] = [];
  const r = MAP4_DESERT.OBELISK_RADIUS;
  for (let attempt = 0; attempt < 1200 && obelisks.length < MAP4_DESERT.OBELISK_COUNT; attempt++) {
    const { x, z } = samplePointInCircle(Math.max(2, usableR - r), rng);

    let blocked = false;
    for (const sp of spawnAnchors) {
      if (Math.hypot(x - sp.x, z - sp.z) < 3.4 + r) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    if (attempt < 700) {
      for (const q of quicksands) {
        if (Math.hypot(x - q.x, z - q.z) < q.radius + r * 0.6) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
    }

    for (const o of obelisks) {
      if (Math.hypot(x - o.x, z - o.z) < o.radius + r + 1.8) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    obelisks.push({
      id: `obelisk-${obelisks.length + 1}`,
      kind: 'sand_obelisk',
      x,
      z,
      radius: r,
      maxHp: MAP4_DESERT.OBELISK_HP,
      rotationY: rng() * Math.PI * 2,
    });
  }

  return { quicksands, obelisks };
}

/**
 * Map 5 pure circular Arcane Ruin generator:
 * 2 Paired Bidirectional Portals (4 pads) + 6 Explosive Arcane Crystal Pillars (4 HP).
 */
export function generateMap5ArcaneLayout(
  spawnAnchors: SpawnAnchor[] = DEFAULT_SPAWNS,
  rng: () => number = Math.random,
): Map5ArcaneLayout {
  const pairColors = [0x22d3ee, 0xfacc15];
  const portalPairs: PortalPairSpec[] = [];
  const allPads: Array<{ x: number; z: number }> = [];
  const usableR = Math.min(SHRINK_ZONE.INITIAL_SAFE_RADIUS - 1.2, PHYSICS.ARENA_RADIUS - MAP5_ARCANE.BORDER_MARGIN) - MAP5_ARCANE.PORTAL_RADIUS;

  // Place 2 well-separated opposing portal pairs (Pair 0 Cyan, Pair 1 Gold)
  const baseAngle = rng() * Math.PI * 2;
  for (let p = 0; p < MAP5_ARCANE.PORTAL_PAIR_COUNT; p++) {
    const angleA = baseAngle + (p * Math.PI) / 2 + (rng() - 0.5) * 0.35;
    const angleB = angleA + Math.PI + (rng() - 0.5) * 0.3;
    const distA = 8.5 + rng() * Math.max(1, usableR - 8.5);
    const distB = 8.5 + rng() * Math.max(1, usableR - 8.5);

    const a = { x: Math.cos(angleA) * distA, z: Math.sin(angleA) * distA };
    const b = { x: Math.cos(angleB) * distB, z: Math.sin(angleB) * distB };

    portalPairs.push({ pairIndex: p, colorHex: pairColors[p % pairColors.length], a, b });
    allPads.push(a, b);
  }

  const crystals: BiomeMonolithSpec[] = [];
  const r = MAP5_ARCANE.CRYSTAL_RADIUS;
  const crystalUsableR = Math.min(
    SHRINK_ZONE.INITIAL_SAFE_RADIUS - 1.2,
    PHYSICS.ARENA_RADIUS - MAP5_ARCANE.BORDER_MARGIN,
  );
  for (let attempt = 0; attempt < 1200 && crystals.length < MAP5_ARCANE.CRYSTAL_COUNT; attempt++) {
    const { x, z } = samplePointInCircle(Math.max(2, crystalUsableR - r), rng);

    let blocked = false;
    for (const sp of spawnAnchors) {
      if (Math.hypot(x - sp.x, z - sp.z) < 3.4 + r) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const pad of allPads) {
      if (Math.hypot(x - pad.x, z - pad.z) < MAP5_ARCANE.PORTAL_RADIUS + r + 1.5) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    for (const c of crystals) {
      if (Math.hypot(x - c.x, z - c.z) < c.radius + r + 2.2) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    crystals.push({
      id: `crystal-${crystals.length + 1}`,
      kind: 'arcane_crystal',
      x,
      z,
      radius: r,
      maxHp: MAP5_ARCANE.CRYSTAL_HP,
      rotationY: rng() * Math.PI * 2,
    });
  }

  return { portalPairs, crystals };
}

export class MapManager {
  private readonly scene: THREE.Scene;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;

  private mapRoot = new THREE.Group();
  private currentMapId: MapId = 'map0';
  private trees: TreeObstacle[] = [];
  private pillars: StonePillarObstacle[] = [];
  private icePatches: IcePatch[] = [];
  private quicksands: QuicksandPatch[] = [];
  private monoliths: BiomeMonolith[] = [];
  private portalPairs: ArcanePortalPair[] = [];
  private floatingDebrisMesh: THREE.InstancedMesh | null = null;
  private floatingDebrisSeeds: Array<{
    angle: number;
    dist: number;
    baseY: number;
    sx: number;
    sy: number;
    sz: number;
    phase: number;
    rotY: number;
  }> = [];
  private mapAnimTime = 0;
  private readonly debrisDummy = new THREE.Object3D();

  private initialTreeCount = 0;
  private initialPillarCount = 0;
  private initialIceCount = 0;
  private initialQuicksandCount = 0;
  private initialMonolithCount = 0;
  private initialPortalCount = 0;
  private initialAreaRatio = 0;

  constructor(
    scene: THREE.Scene,
    hemiLight: THREE.HemisphereLight,
    sunLight: THREE.DirectionalLight,
    rimLight: THREE.DirectionalLight,
  ) {
    this.scene = scene;
    this.hemiLight = hemiLight;
    this.sunLight = sunLight;
    this.rimLight = rimLight;
    this.scene.add(this.mapRoot);
  }

  public getCurrentMapId(): MapId {
    return this.currentMapId;
  }

  public getTrees(): TreeObstacle[] {
    return this.trees;
  }

  public getStonePillars(): StonePillarObstacle[] {
    return this.pillars;
  }

  public getIcePatches(): IcePatch[] {
    return this.icePatches;
  }

  public getQuicksandPatches(): QuicksandPatch[] {
    return this.quicksands;
  }

  public getPortalPairs(): ArcanePortalPair[] {
    return this.portalPairs;
  }

  public getObstacles(): TerrainObstacle[] {
    const list: TerrainObstacle[] = [];
    for (const t of this.trees) {
      if (t.alive) list.push(t);
    }
    for (const p of this.pillars) {
      if (p.alive) list.push(p);
    }
    for (const m of this.monoliths) {
      if (m.alive) list.push(m);
    }
    return list;
  }

  public isPointOnIce(x: number, z: number): boolean {
    for (const ice of this.icePatches) {
      if (ice.alive && ice.containsPoint(x, z)) {
        return true;
      }
    }
    return false;
  }

  public getQuicksandAt(x: number, z: number): QuicksandPatch | null {
    for (const qs of this.quicksands) {
      if (qs.alive && qs.containsPoint(x, z)) {
        return qs;
      }
    }
    return null;
  }

  public getTerrainStatusText(): string {
    if (this.currentMapId === 'map1') {
      const alive = this.trees.filter((t) => t.alive).length;
      return `Trees: ${alive}/${this.initialTreeCount} (${(this.initialAreaRatio * 100).toFixed(1)}%)`;
    }
    if (this.currentMapId === 'map2') {
      const alive = this.pillars.filter((p) => p.alive).length;
      return `Pillars: ${alive}/${this.initialPillarCount} (10 HP)`;
    }
    if (this.currentMapId === 'map3') {
      const aliveTrees = this.trees.filter((t) => t.alive).length;
      const aliveIce = this.icePatches.filter((i) => i.alive).length;
      return `Trees: ${aliveTrees}/${this.initialTreeCount} | Ice: ${aliveIce}/${this.initialIceCount}`;
    }
    if (this.currentMapId === 'map4') {
      const aliveObs = this.monoliths.filter((m) => m.alive).length;
      const aliveQs = this.quicksands.filter((q) => q.alive).length;
      return `Obelisks: ${aliveObs}/${this.initialMonolithCount} | Quicksand: ${aliveQs}/${this.initialQuicksandCount}`;
    }
    if (this.currentMapId === 'map5') {
      const aliveCrys = this.monoliths.filter((m) => m.alive).length;
      const alivePortals = this.portalPairs.filter((p) => p.alive).length;
      return `Portals: ${alivePortals}/${this.initialPortalCount} pairs | Crystals: ${aliveCrys}/${this.initialMonolithCount}`;
    }
    return '';
  }

  public getInitialTreeCount(): number {
    return this.initialTreeCount;
  }

  public getInitialPillarCount(): number {
    return this.initialPillarCount;
  }

  public getInitialIceCount(): number {
    return this.initialIceCount;
  }

  public getInitialAreaPercent(): number {
    return this.initialAreaRatio * 100;
  }

  public loadMap(mapId: MapId): void {
    this.clearCurrentMap();
    this.currentMapId = mapId;
    this.mapRoot = new THREE.Group();
    this.scene.add(this.mapRoot);

    switch (mapId) {
      case 'map1':
        this.buildMap1GrassForest();
        break;
      case 'map2':
        this.buildMap2StoneForest();
        break;
      case 'map3':
        this.buildMap3Snowfield();
        break;
      case 'map4':
        this.buildMap4Desert();
        break;
      case 'map5':
        this.buildMap5ArcaneRuins();
        break;
      case 'map0':
      default:
        this.buildMap0PlainArena();
        break;
    }
  }

  public removeTree(tree: TreeObstacle, leaveStump = true): void {
    this.mapRoot.remove(tree.root);
    tree.dispose();

    if (leaveStump) {
      const scorch = new THREE.Mesh(
        new THREE.BoxGeometry(tree.radius * 1.1, 0.03, tree.radius * 1.1),
        new THREE.MeshBasicMaterial({
          color: 0x261c15,
          transparent: true,
          opacity: 0.52,
          depthWrite: false,
        }),
      );
      scorch.position.set(tree.x, 0.02, tree.z);
      scorch.rotation.y = Math.PI * 0.25;
      this.mapRoot.add(scorch);

      const stumpW = tree.radius * 0.56;
      const stump = new THREE.Mesh(
        new THREE.BoxGeometry(stumpW, 0.26, stumpW),
        new THREE.MeshStandardMaterial({ color: 0x54351d, roughness: 0.94 }),
      );
      stump.position.set(tree.x, 0.13, tree.z);
      stump.receiveShadow = true;
      this.mapRoot.add(stump);

      const heartwood = new THREE.Mesh(
        new THREE.BoxGeometry(stumpW * 0.65, 0.04, stumpW * 0.65),
        new THREE.MeshStandardMaterial({ color: 0xc99c68, roughness: 0.9 }),
      );
      heartwood.position.set(tree.x, 0.27, tree.z);
      this.mapRoot.add(heartwood);
    }
  }

  public removeStonePillar(pillar: StonePillarObstacle, leaveRubble = true): void {
    this.mapRoot.remove(pillar.root);
    pillar.dispose();

    if (leaveRubble) {
      const rubbleMat = new THREE.MeshStandardMaterial({
        color: 0x6b7482,
        roughness: 0.92,
      });
      for (let i = 0; i < 4; i++) {
        const sz = 0.22 + Math.random() * 0.18;
        const rock = new THREE.Mesh(new THREE.BoxGeometry(sz, sz * 0.75, sz), rubbleMat);
        const angle = (Math.PI * 2 * i) / 4 + Math.random() * 0.5;
        rock.position.set(
          pillar.x + Math.cos(angle) * (0.28 + Math.random() * 0.42),
          sz * 0.38,
          pillar.z + Math.sin(angle) * (0.28 + Math.random() * 0.42),
        );
        rock.rotation.y = Math.random() * Math.PI;
        this.mapRoot.add(rock);
      }
    }
  }

  public removeIcePatch(ice: IcePatch): void {
    ice.alive = false;
    this.mapRoot.remove(ice.root);
    ice.dispose();
  }

  public removeMonolith(monolith: BiomeMonolith): void {
    monolith.alive = false;
    this.mapRoot.remove(monolith.root);
    monolith.dispose();
  }

  public removeQuicksand(qs: QuicksandPatch): void {
    qs.alive = false;
    this.mapRoot.remove(qs.root);
    qs.dispose();
  }

  public removePortalPair(pair: ArcanePortalPair): void {
    pair.alive = false;
    this.mapRoot.remove(pair.root);
    pair.dispose();
  }

  /**
   * Destroys ALL terrain features outside the circular safeRadius (pillars do NOT topple, crystals do NOT blast).
   */
  public destroyTerrainOutsideZone(safeRadius: number, particles: ParticleSystem): void {
    if (safeRadius >= PHYSICS.ARENA_RADIUS - 0.05) return;
    const safeSq = safeRadius * safeRadius;

    for (const tree of this.trees) {
      if (!tree.alive) continue;
      if (tree.x * tree.x + tree.z * tree.z >= safeSq) {
        tree.alive = false;
        particles.spawnExplosion(new THREE.Vector3(tree.x, 0.8, tree.z), 0xff4500, 0xfde047);
        particles.spawnWoodDebris(new THREE.Vector3(tree.x, 0, tree.z), true);
        this.removeTree(tree, false);
      }
    }

    for (const pillar of this.pillars) {
      if (!pillar.alive && !pillar.toppling) continue;
      if (pillar.x * pillar.x + pillar.z * pillar.z >= safeSq) {
        pillar.destroyByShrinkZone();
        particles.spawnExplosion(new THREE.Vector3(pillar.x, 1.2, pillar.z), 0xff4500, 0x94a3b8);
        this.removeStonePillar(pillar, false);
      }
    }

    for (const ice of this.icePatches) {
      if (!ice.alive) continue;
      if (ice.isEngulfedByShrinkZone(safeRadius)) {
        particles.spawnExplosion(new THREE.Vector3(ice.x, 0.3, ice.z), 0x38bdf8, 0xffffff);
        this.removeIcePatch(ice);
      }
    }

    for (const qs of this.quicksands) {
      if (!qs.alive) continue;
      if (qs.isEngulfedByShrinkZone(safeRadius)) {
        particles.spawnExplosion(new THREE.Vector3(qs.x, 0.3, qs.z), 0xd97706, 0xff4500);
        this.removeQuicksand(qs);
      }
    }

    for (const m of this.monoliths) {
      if (!m.alive) continue;
      if (m.x * m.x + m.z * m.z >= safeSq) {
        particles.spawnExplosion(new THREE.Vector3(m.x, 1.0, m.z), 0xff4500, 0xfde047);
        this.removeMonolith(m);
      }
    }

    for (const pair of this.portalPairs) {
      if (!pair.alive) continue;
      if (pair.isEngulfedByShrinkZone(safeRadius)) {
        particles.spawnExplosion(new THREE.Vector3(pair.a.x, 0.6, pair.a.z), pair.colorHex, 0xffffff);
        particles.spawnExplosion(new THREE.Vector3(pair.b.x, 0.6, pair.b.z), pair.colorHex, 0xffffff);
        this.removePortalPair(pair);
      }
    }
  }

  public updateVisuals(renderDt: number): void {
    this.mapAnimTime += renderDt;
    if (this.floatingDebrisMesh && this.floatingDebrisSeeds.length > 0) {
      const dummy = this.debrisDummy;
      for (let i = 0; i < this.floatingDebrisSeeds.length; i++) {
        const s = this.floatingDebrisSeeds[i];
        const bob = Math.sin(this.mapAnimTime * 0.9 + s.phase) * 0.35;
        dummy.position.set(Math.cos(s.angle) * s.dist, s.baseY + bob, Math.sin(s.angle) * s.dist);
        dummy.rotation.set(0, s.rotY + this.mapAnimTime * 0.08, 0);
        dummy.scale.set(s.sx, s.sy, s.sz);
        dummy.updateMatrix();
        this.floatingDebrisMesh.setMatrixAt(i, dummy.matrix);
      }
      this.floatingDebrisMesh.instanceMatrix.needsUpdate = true;
    }

    for (const tree of this.trees) {
      if (tree.alive) tree.updateVisuals(renderDt);
    }
    for (const ice of this.icePatches) {
      if (ice.alive) ice.updateVisuals(renderDt);
    }
    for (const qs of this.quicksands) {
      if (qs.alive) qs.updateVisuals(renderDt);
    }
    for (const m of this.monoliths) {
      if (m.alive) m.updateVisuals(renderDt);
    }
    for (const pair of this.portalPairs) {
      if (pair.alive) pair.updateVisuals(renderDt);
    }
    for (const pillar of this.pillars) {
      if (pillar.alive) {
        pillar.updateVisuals(renderDt);
      } else if (pillar.toppledDone && pillar.root.parent === this.mapRoot) {
        this.removeStonePillar(pillar, true);
      }
    }
  }

  private clearCurrentMap(): void {
    for (const tree of this.trees) tree.dispose();
    for (const pillar of this.pillars) pillar.dispose();
    for (const ice of this.icePatches) ice.dispose();
    for (const qs of this.quicksands) qs.dispose();
    for (const m of this.monoliths) m.dispose();
    for (const p of this.portalPairs) p.dispose();
    this.trees = [];
    this.pillars = [];
    this.icePatches = [];
    this.quicksands = [];
    this.monoliths = [];
    this.portalPairs = [];
    this.floatingDebrisMesh = null;
    this.floatingDebrisSeeds = [];
    this.initialTreeCount = 0;
    this.initialPillarCount = 0;
    this.initialIceCount = 0;
    this.initialQuicksandCount = 0;
    this.initialMonolithCount = 0;
    this.initialPortalCount = 0;
    this.initialAreaRatio = 0;

    this.mapRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) {
          mat.forEach((m) => this.disposeMaterial(m));
        } else if (mat) {
          this.disposeMaterial(mat);
        }
      }
    });
    this.scene.remove(this.mapRoot);
  }

  private disposeMaterial(mat: THREE.Material): void {
    if ('map' in mat && mat.map instanceof THREE.Texture) {
      mat.map.dispose();
    }
    mat.dispose();
  }

  /**
   * Builds a clean circular radial/concentric tactical grid inside radius R = 20.
   */
  private addCircularGrid(ringColor: number, opacity: number): void {
    const R = PHYSICS.ARENA_RADIUS;
    const mat = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Concentric distance rings every 4 units (2 grid cells)
    for (let r = 4; r <= R - 2; r += 4) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.04, r + 0.04, 72), mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.015;
      this.mapRoot.add(ring);
    }

    // 8 radial compass spokes
    const spokePositions: number[] = [];
    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI * 2 * i) / 8;
      spokePositions.push(0, 0.015, 0, Math.cos(angle) * R, 0.015, Math.sin(angle) * R);
    }
    const spokeGeo = new THREE.BufferGeometry();
    spokeGeo.setAttribute('position', new THREE.Float32BufferAttribute(spokePositions, 3));
    const spokeLines = new THREE.LineSegments(
      spokeGeo,
      new THREE.LineBasicMaterial({ color: ringColor, transparent: true, opacity: opacity * 0.7 }),
    );
    this.mapRoot.add(spokeLines);
  }

  /**
   * 3D Stepped Floating-Island Cliff Skirt + Orbiting Instanced Voxel Mini-Islets (1 draw call!).
   * Gives every circular arena an unmistakable stylized floating sky-island silhouette.
   */
  private addFloatingIslandChassis(
    lipColor: number,
    midRockColor: number,
    deepRockColor: number,
    abyssColor: number,
    crystalAccent: number,
  ): void {
    const R = PHYSICS.ARENA_RADIUS;

    // Top stepped voxel lip overhang (y = -0.58 .. -0.02)
    const lip = new THREE.Mesh(
      new THREE.CylinderGeometry(R + 0.55, R + 0.32, 0.56, 32),
      new THREE.MeshStandardMaterial({ color: lipColor, roughness: 0.88, flatShading: true }),
    );
    lip.position.y = -0.3;
    lip.receiveShadow = true;
    this.mapRoot.add(lip);

    // Mid stratified cliff wall (y = -3.1 .. -0.56)
    const midCliff = new THREE.Mesh(
      new THREE.CylinderGeometry(R + 0.18, R - 1.55, 2.55, 24),
      new THREE.MeshStandardMaterial({ color: midRockColor, roughness: 0.94, flatShading: true }),
    );
    midCliff.position.y = -1.84;
    this.mapRoot.add(midCliff);

    // Deep tapered bedrock keel (y = -6.6 .. -3.1)
    const keel = new THREE.Mesh(
      new THREE.CylinderGeometry(R - 1.55, R - 5.2, 3.5, 20),
      new THREE.MeshStandardMaterial({ color: deepRockColor, roughness: 0.96, flatShading: true }),
    );
    keel.position.y = -4.85;
    this.mapRoot.add(keel);

    // Distant stylized void plane far below the floating island for crisp depth
    const abyss = new THREE.Mesh(
      new THREE.PlaneGeometry(R * 9, R * 9),
      new THREE.MeshBasicMaterial({ color: abyssColor }),
    );
    abyss.rotation.x = -Math.PI / 2;
    abyss.position.y = -10.5;
    this.mapRoot.add(abyss);

    // 22 instanced floating voxel mini-islets & crystal rocks hovering around the perimeter (1 draw call!)
    const count = 22;
    const cubeGeo = new THREE.BoxGeometry(1, 1, 1);
    const cubeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.06,
    });
    const inst = new THREE.InstancedMesh(cubeGeo, cubeMat, count);
    const dummy = new THREE.Object3D();
    const cLip = new THREE.Color(lipColor);
    const cRock = new THREE.Color(midRockColor);
    const cAccent = new THREE.Color(crystalAccent);

    this.floatingDebrisSeeds = [];
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + ((i * 37) % 10) * 0.025;
      const dist = R + 3.4 + ((i * 19) % 11) * 0.85;
      const baseY = -3.2 + ((i * 13) % 9) * 0.42;
      const isAccent = i % 5 === 0;
      const sx = isAccent ? 0.75 : 1.1 + ((i * 7) % 5) * 0.35;
      const sy = isAccent ? 1.45 : 0.7 + ((i * 11) % 4) * 0.3;
      const sz = isAccent ? 0.75 : 1.0 + ((i * 5) % 5) * 0.32;
      const rotY = (i * 0.785) % (Math.PI * 2);

      this.floatingDebrisSeeds.push({
        angle,
        dist,
        baseY,
        sx,
        sy,
        sz,
        phase: i * 1.15,
        rotY,
      });

      dummy.position.set(Math.cos(angle) * dist, baseY, Math.sin(angle) * dist);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      inst.setColorAt(i, isAccent ? cAccent : i % 2 === 0 ? cLip : cRock);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.mapRoot.add(inst);
    this.floatingDebrisMesh = inst;
  }

  /**
   * Sculpted voxel circular perimeter battlement rim + glowing boundary ring + 8 voxel crystal beacons.
   */
  private addCircularPerimeter(wallColor: number, lineColor: number, capColor: number): void {
    const R = PHYSICS.ARENA_RADIUS;

    const wallMat = new THREE.MeshStandardMaterial({
      color: wallColor,
      roughness: 0.78,
      metalness: 0.08,
      flatShading: true,
    });

    // Crisp faceted low-poly / voxel-style stone perimeter rim curb
    const curb = new THREE.Mesh(new THREE.TorusGeometry(R + 0.38, 0.34, 4, 32), wallMat);
    curb.rotation.x = Math.PI / 2;
    curb.position.y = 0.14;
    curb.castShadow = true;
    curb.receiveShadow = true;
    this.mapRoot.add(curb);

    // Crisp glowing inner boundary ring right at r = R
    const edgeRing = new THREE.Mesh(
      new THREE.RingGeometry(R - 0.09, R + 0.05, 64),
      new THREE.MeshBasicMaterial({
        color: lineColor,
        side: THREE.DoubleSide,
      }),
    );
    edgeRing.rotation.x = -Math.PI / 2;
    edgeRing.position.y = 0.03;
    this.mapRoot.add(edgeRing);

    // 8 symmetric voxel crystal lantern beacons
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8;
      const bx = Math.cos(a) * (R + 0.38);
      const bz = Math.sin(a) * (R + 0.38);
      const beacon = buildVoxelBeaconPost(wallColor, capColor);
      beacon.position.set(bx, 0, bz);
      beacon.rotation.y = -a;
      this.mapRoot.add(beacon);
    }
  }

  /** Map 0: Circular Stylized Slate Floating Arena */
  private buildMap0PlainArena(): void {
    const R = PHYSICS.ARENA_RADIUS;
    this.scene.background = new THREE.Color(0x132038);
    this.scene.fog = new THREE.Fog(0x132038, 62, 128);
    this.hemiLight.color.setHex(0xb8d8ff);
    this.hemiLight.groundColor.setHex(0x22304a);
    this.hemiLight.intensity = 1.05;
    this.sunLight.color.setHex(0xfff5e4);
    this.sunLight.intensity = 1.65;
    this.rimLight.color.setHex(0x38bdf8);
    this.rimLight.intensity = 0.48;

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(R, 48),
      new THREE.MeshStandardMaterial({
        map: this.createVoxelTileTexture('#27354d', ['#2c3c57', '#233046', '#314261'], '#3e5378', '#1b2538'),
        roughness: 0.88,
        metalness: 0.06,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.mapRoot.add(floor);

    this.addFloatingIslandChassis(0x334155, 0x263142, 0x161e2e, 0x0b1222, 0x38bdf8);
    this.addCircularGrid(0x64748b, 0.38);
    this.addCircularPerimeter(0x475569, 0x38bdf8, 0x38bdf8);
  }

  /** Map 1: Circular Sunlit Voxel Grass Meadow with Random Destructible Voxel Trees */
  private buildMap1GrassForest(): void {
    const R = PHYSICS.ARENA_RADIUS;
    this.scene.background = new THREE.Color(0x1e3a38);
    this.scene.fog = new THREE.Fog(0x1e3a38, 64, 132);
    this.hemiLight.color.setHex(0xe0f6ff);
    this.hemiLight.groundColor.setHex(0x3a6134);
    this.hemiLight.intensity = 1.12;
    this.sunLight.color.setHex(0xfff7dc);
    this.sunLight.intensity = 1.8;
    this.rimLight.color.setHex(0x86efac);
    this.rimLight.intensity = 0.38;

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(R, 48),
      new THREE.MeshStandardMaterial({
        map: this.createVoxelTileTexture('#3d8040', ['#458e46', '#36753a', '#4fa04c'], '#6ec25d', '#2b5e30'),
        roughness: 0.9,
        metalness: 0.02,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.mapRoot.add(floor);

    this.addFloatingIslandChassis(0x4a8f45, 0x6e5138, 0x453224, 0x122626, 0xa3e635);
    this.addCircularGrid(0x84cc16, 0.22);
    this.addCircularPerimeter(0x647066, 0xa3e635, 0xfde047);
    this.addMeadowDecorations();

    const layout = generateRandomTreeLayout();
    this.initialTreeCount = layout.specs.length;
    this.initialAreaRatio = layout.canopyAreaRatio;
    for (const spec of layout.specs) {
      const tree = new TreeObstacle(spec);
      this.trees.push(tree);
      this.mapRoot.add(tree.root);
    }
  }

  /** Map 2: Circular Voxel Stone Forest (石林) */
  private buildMap2StoneForest(): void {
    const R = PHYSICS.ARENA_RADIUS;
    this.scene.background = new THREE.Color(0x232c38);
    this.scene.fog = new THREE.Fog(0x232c38, 62, 128);
    this.hemiLight.color.setHex(0xdfe7f2);
    this.hemiLight.groundColor.setHex(0x414a57);
    this.hemiLight.intensity = 1.05;
    this.sunLight.color.setHex(0xf8fafc);
    this.sunLight.intensity = 1.65;
    this.rimLight.color.setHex(0x94a3b8);
    this.rimLight.intensity = 0.42;

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(R, 48),
      new THREE.MeshStandardMaterial({
        map: this.createVoxelTileTexture('#646d7a', ['#6f7987', '#5a626e', '#7a8494'], '#96a1b0', '#484f59'),
        roughness: 0.9,
        metalness: 0.06,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.mapRoot.add(floor);

    this.addFloatingIslandChassis(0x64707d, 0x47505c, 0x2d333d, 0x161c24, 0x93c5fd);
    this.addCircularGrid(0xcbd5e1, 0.24);
    this.addCircularPerimeter(0x525c6b, 0xcbd5e1, 0x93c5fd);

    // Instanced voxel stone pebbles (1 draw call instead of 38!)
    const pebbleCount = 38;
    const pebbleGeo = new THREE.BoxGeometry(0.28, 0.16, 0.28);
    const pebbleMat = new THREE.MeshStandardMaterial({ color: 0x7b8594, roughness: 0.92 });
    const pebbles = new THREE.InstancedMesh(pebbleGeo, pebbleMat, pebbleCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < pebbleCount; i++) {
      const pt = samplePointInCircle(SHRINK_ZONE.INITIAL_SAFE_RADIUS - 1.2, Math.random);
      const s = 0.65 + Math.random() * 0.85;
      dummy.position.set(pt.x, 0.08 * s, pt.z);
      dummy.rotation.set(0, Math.floor(Math.random() * 4) * (Math.PI * 0.25), 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      pebbles.setMatrixAt(i, dummy.matrix);
    }
    pebbles.instanceMatrix.needsUpdate = true;
    this.mapRoot.add(pebbles);

    const specs = generateMap2PillarLayout();
    this.initialPillarCount = specs.length;
    for (const spec of specs) {
      const pillar = new StonePillarObstacle(spec);
      this.pillars.push(pillar);
      this.mapRoot.add(pillar.root);
    }
  }

  /** Map 3: Circular Voxel Snowfield (雪地冰原) — Calibrated alpine snow for zero bloom washout */
  private buildMap3Snowfield(): void {
    const R = PHYSICS.ARENA_RADIUS;
    this.scene.background = new THREE.Color(0x1b2d42);
    this.scene.fog = new THREE.Fog(0x1b2d42, 64, 130);
    this.hemiLight.color.setHex(0xdbeafe);
    this.hemiLight.groundColor.setHex(0x3b5570);
    this.hemiLight.intensity = 0.76;
    this.sunLight.color.setHex(0xeef6ff);
    this.sunLight.intensity = 0.96;
    this.rimLight.color.setHex(0x7dd3fc);
    this.rimLight.intensity = 0.4;

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(R, 48),
      new THREE.MeshStandardMaterial({
        map: this.createVoxelTileTexture('#82a2bd', ['#8dadca', '#7696b3', '#96b5d1'], '#b5cfe4', '#607e99'),
        roughness: 0.9,
        metalness: 0.02,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.mapRoot.add(floor);

    this.addFloatingIslandChassis(0x9cb9d1, 0x475e78, 0x26384d, 0x111f2e, 0x7dd3fc);
    this.addCircularGrid(0x60a5fa, 0.2);
    this.addCircularPerimeter(0x52657d, 0x38bdf8, 0xbae6fd);

    const { trees, icePatches } = generateMap3SnowLayout();
    this.initialTreeCount = trees.length;
    this.initialIceCount = icePatches.length;

    for (const iceSpec of icePatches) {
      const patch = new IcePatch(iceSpec);
      this.icePatches.push(patch);
      this.mapRoot.add(patch.root);
    }

    for (const treeSpec of trees) {
      const tree = new TreeObstacle(treeSpec);
      this.trees.push(tree);
      this.mapRoot.add(tree.root);
    }
  }

  /** Map 4: Circular Voxel Golden Desert (沙海流沙) — 4 Quicksand Vortexes + 8 Voxel Sandstone Obelisks */
  private buildMap4Desert(): void {
    const R = PHYSICS.ARENA_RADIUS;
    this.scene.background = new THREE.Color(0x362414);
    this.scene.fog = new THREE.Fog(0x362414, 62, 130);
    this.hemiLight.color.setHex(0xffedd5);
    this.hemiLight.groundColor.setHex(0x854d0e);
    this.hemiLight.intensity = 1.12;
    this.sunLight.color.setHex(0xffe7b3);
    this.sunLight.intensity = 1.8;
    this.rimLight.color.setHex(0xf59e0b);
    this.rimLight.intensity = 0.42;

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(R, 48),
      new THREE.MeshStandardMaterial({
        map: this.createVoxelTileTexture('#d9ab64', ['#e3b874', '#ca9b54', '#ecc686'], '#f5deb3', '#a67638'),
        roughness: 0.92,
        metalness: 0.02,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.mapRoot.add(floor);

    this.addFloatingIslandChassis(0xd9a85b, 0x9c662e, 0x5c3918, 0x22160c, 0x2dd4bf);
    this.addCircularGrid(0xb45309, 0.22);
    this.addCircularPerimeter(0x9a581c, 0xfbbf24, 0xfef08a);

    const { quicksands, obelisks } = generateMap4DesertLayout();
    this.initialQuicksandCount = quicksands.length;
    this.initialMonolithCount = obelisks.length;

    for (const qsSpec of quicksands) {
      const qs = new QuicksandPatch(qsSpec);
      this.quicksands.push(qs);
      this.mapRoot.add(qs.root);
    }

    for (const obSpec of obelisks) {
      const ob = new BiomeMonolith(obSpec);
      this.monoliths.push(ob);
      this.mapRoot.add(ob.root);
    }
  }

  /** Map 5: Circular Voxel Arcane Ruin (秘境传送) — 2 Bidirectional Portal Pairs + 6 Explosive Voxel Crystals */
  private buildMap5ArcaneRuins(): void {
    const R = PHYSICS.ARENA_RADIUS;
    this.scene.background = new THREE.Color(0x171033);
    this.scene.fog = new THREE.Fog(0x171033, 62, 130);
    this.hemiLight.color.setHex(0xc4b5fd);
    this.hemiLight.groundColor.setHex(0x251f59);
    this.hemiLight.intensity = 1.02;
    this.sunLight.color.setHex(0xe0e7ff);
    this.sunLight.intensity = 1.5;
    this.rimLight.color.setHex(0xc084fc);
    this.rimLight.intensity = 0.65;

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(R, 48),
      new THREE.MeshStandardMaterial({
        map: this.createVoxelTileTexture('#271f4a', ['#30265c', '#20193d', '#372b69'], '#6366f1', '#181230'),
        roughness: 0.84,
        metalness: 0.14,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.mapRoot.add(floor);

    this.addFloatingIslandChassis(0x3c3278, 0x261e52, 0x140f33, 0x0c081c, 0x22d3ee);
    this.addCircularGrid(0x818cf8, 0.3);
    this.addCircularPerimeter(0x3f3785, 0xc084fc, 0x22d3ee);

    const { portalPairs, crystals } = generateMap5ArcaneLayout();
    this.initialPortalCount = portalPairs.length;
    this.initialMonolithCount = crystals.length;

    for (const pairSpec of portalPairs) {
      const pair = new ArcanePortalPair(pairSpec);
      this.portalPairs.push(pair);
      this.mapRoot.add(pair.root);
    }

    for (const crSpec of crystals) {
      const cr = new BiomeMonolith(crSpec);
      this.monoliths.push(cr);
      this.mapRoot.add(cr.root);
    }
  }

  /** Instanced Voxel Grass Tufts & Voxel Meadow Flowers (only 2 draw calls instead of 80!). */
  private addMeadowDecorations(): void {
    const tuftCount = 60;
    const tuftGeo = new THREE.BoxGeometry(0.18, 0.28, 0.18);
    const tuftMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
    const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftCount);

    const flowerCount = 20;
    const flowerGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
    const flowerMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const flowers = new THREE.InstancedMesh(flowerGeo, flowerMat, flowerCount);

    const grassPalette = [new THREE.Color(0x58b84f), new THREE.Color(0x479e44), new THREE.Color(0x6fd15c)];
    const flowerPalette = [new THREE.Color(0xfef08a), new THREE.Color(0xfda4af), new THREE.Color(0xe0f2fe)];
    const dummy = new THREE.Object3D();
    let fIdx = 0;

    for (let i = 0; i < tuftCount; i++) {
      const pt = samplePointInCircle(SHRINK_ZONE.INITIAL_SAFE_RADIUS - 1.2, Math.random);
      const s = 0.75 + Math.random() * 0.6;
      dummy.position.set(pt.x, 0.14 * s, pt.z);
      dummy.rotation.set(0, Math.floor(Math.random() * 4) * (Math.PI * 0.25), 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      tufts.setMatrixAt(i, dummy.matrix);
      tufts.setColorAt(i, grassPalette[i % grassPalette.length]);

      if (i % 3 === 0 && fIdx < flowerCount) {
        dummy.position.set(pt.x + 0.18, 0.12, pt.z - 0.14);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        flowers.setMatrixAt(fIdx, dummy.matrix);
        flowers.setColorAt(fIdx, flowerPalette[fIdx % flowerPalette.length]);
        fIdx++;
      }
    }
    tufts.instanceMatrix.needsUpdate = true;
    if (tufts.instanceColor) tufts.instanceColor.needsUpdate = true;
    flowers.instanceMatrix.needsUpdate = true;
    if (flowers.instanceColor) flowers.instanceColor.needsUpdate = true;
    this.mapRoot.add(tufts, flowers);
  }

  /**
   * Crisp MagicaVoxel-style beveled square tile ground texture (NearestFilter, zero muddiness).
   */
  private createVoxelTileTexture(
    base: string,
    patches: string[],
    lightEdge: string,
    darkEdge: string,
  ): THREE.CanvasTexture {
    const size = 256;
    const tiles = 8;
    const tilePx = size / tiles;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, size, size);

      for (let ty = 0; ty < tiles; ty++) {
        for (let tx = 0; tx < tiles; tx++) {
          const x = tx * tilePx;
          const y = ty * tilePx;
          const hash = (tx * 31 + ty * 17 + tx * ty * 7) % 11;
          ctx.fillStyle = hash < 3 ? base : patches[hash % patches.length];
          ctx.fillRect(x, y, tilePx, tilePx);

          // Subtle pixel-block bevel highlight (top/left) & shade (bottom/right)
          ctx.globalAlpha = 0.18;
          ctx.fillStyle = lightEdge;
          ctx.fillRect(x, y, tilePx, 2);
          ctx.fillRect(x, y, 2, tilePx);

          ctx.globalAlpha = 0.24;
          ctx.fillStyle = darkEdge;
          ctx.fillRect(x, y + tilePx - 2, tilePx, 2);
          ctx.fillRect(x + tilePx - 2, y, 2, tilePx);

          // Tiny crisp voxel speck accent on occasional tiles
          if (hash === 1 || hash === 6) {
            ctx.globalAlpha = 0.22;
            ctx.fillStyle = lightEdge;
            ctx.fillRect(x + 8, y + 10, 4, 4);
          } else if (hash === 4) {
            ctx.globalAlpha = 0.2;
            ctx.fillStyle = darkEdge;
            ctx.fillRect(x + 18, y + 16, 4, 4);
          }
        }
      }
      ctx.globalAlpha = 1;
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(8, 8);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }
}
