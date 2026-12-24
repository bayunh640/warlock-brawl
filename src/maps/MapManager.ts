import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { disposeObject } from '../render/disposeObject.ts';
import { PHYSICS, SHRINK_ZONE, type MapId } from '../config/constants.ts';
import type { ParticleSystem } from '../effects/ParticleSystem.ts';
import { ArcanePortalPair } from '../entities/ArcanePortal.ts';
import { BiomeMonolith } from '../entities/BiomeMonolith.ts';
import { IcePatch } from '../entities/IcePatch.ts';
import { QuicksandPatch } from '../entities/QuicksandPatch.ts';
import { StonePillarObstacle } from '../entities/StonePillarObstacle.ts';
import { TreeObstacle } from '../entities/TreeObstacle.ts';
import { buildVoxelBeaconPost } from '../entities/models/VoxelPropsBuilder.ts';
import {
  generateRandomTreeLayout,
  generateMap2PillarLayout,
  generateMap3SnowLayout,
  generateMap4DesertLayout,
  generateMap5ArcaneLayout,
  samplePointInCircle,
} from './MapLayouts.ts';

type ArenaObstacle = TreeObstacle | StonePillarObstacle | BiomeMonolith;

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
  private remains: THREE.InstancedMesh | null = null;
  private scorch: THREE.InstancedMesh | null = null;
  private readonly remainsTint = new THREE.Color();
  private readonly impactPoint = new THREE.Vector3();
  private readonly obstacles: ArenaObstacle[] = [];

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
    private readonly layoutRng: () => number,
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

  public getObstacles(): ArenaObstacle[] {
    const list = this.obstacles;
    list.length = 0;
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
    this.dispose();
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

    // One record per possible fragment. These cosmetic batches never own live colliders.
    const capacity = this.trees.length * 2 + this.pillars.length * 4;
    if (capacity > 0) {
      const boxes = new THREE.BoxGeometry();
      this.remains = new THREE.InstancedMesh(boxes, new THREE.MeshStandardMaterial({ roughness: 0.92 }), capacity);
      this.remains.receiveShadow = true;
      this.remains.setColorAt(0, this.remainsTint);
      this.remains.count = 0;
      this.remains.frustumCulled = false;
      this.mapRoot.add(this.remains);
      if (this.trees.length > 0) {
        const shade = new THREE.MeshBasicMaterial({ color: 0x261c15, transparent: true, opacity: 0.52, depthWrite: false });
        this.scorch = new THREE.InstancedMesh(boxes, shade, this.trees.length);
        this.scorch.count = 0;
        this.scorch.frustumCulled = false;
        this.mapRoot.add(this.scorch);
      }
    }
  }

  private addFragment(batch: THREE.InstancedMesh, x: number, y: number, z: number,
                      width: number, height: number, yaw: number, tint?: number): void {
    const dummy = this.debrisDummy;
    dummy.position.set(x, y, z);
    dummy.scale.set(width, height, width);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    const i = batch.count++;
    batch.setMatrixAt(i, dummy.matrix);
    batch.instanceMatrix.needsUpdate = true;
    if (tint !== undefined) {
      batch.setColorAt(i, this.remainsTint.setHex(tint));
      batch.instanceColor!.needsUpdate = true;
    }
  }

  public removeTree(tree: TreeObstacle, leaveStump = true): void {
    this.mapRoot.remove(tree.root);
    tree.dispose();
    if (!leaveStump) return;
    const w = tree.radius * 0.56;
    this.addFragment(this.scorch!, tree.x, 0.02, tree.z, tree.radius * 1.1, 0.03, Math.PI * 0.25);
    this.addFragment(this.remains!, tree.x, 0.13, tree.z, w, 0.26, 0, 0x54351d);
    this.addFragment(this.remains!, tree.x, 0.27, tree.z, w * 0.65, 0.04, 0, 0xc99c68);
  }

  public removeStonePillar(pillar: StonePillarObstacle, leaveRubble = true): void {
    this.mapRoot.remove(pillar.root);
    pillar.dispose();
    if (!leaveRubble) return;
    for (let i = 0; i < 4; i++) {
      const sz = 0.22 + Math.random() * 0.18;
      const angle = Math.PI * i / 2 + Math.random() * 0.5;
      this.addFragment(
        this.remains!,
        pillar.x + Math.cos(angle) * (0.28 + Math.random() * 0.42),
        sz * 0.38,
        pillar.z + Math.sin(angle) * (0.28 + Math.random() * 0.42),
        sz, sz * 0.75, Math.random() * Math.PI, 0x6b7482,
      );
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
        particles.spawnExplosion(this.impactPoint.set(tree.x, 0.8, tree.z), 0xff4500, 0xfde047);
        particles.spawnWoodDebris(this.impactPoint.set(tree.x, 0, tree.z), true);
        this.removeTree(tree, false);
      }
    }

    for (const pillar of this.pillars) {
      if (!pillar.alive && !pillar.toppling) continue;
      if (pillar.x * pillar.x + pillar.z * pillar.z >= safeSq) {
        pillar.destroyByShrinkZone();
        particles.spawnExplosion(this.impactPoint.set(pillar.x, 1.2, pillar.z), 0xff4500, 0x94a3b8);
        this.removeStonePillar(pillar, false);
      }
    }

    for (const ice of this.icePatches) {
      if (!ice.alive) continue;
      if (ice.isEngulfedByShrinkZone(safeRadius)) {
        particles.spawnExplosion(this.impactPoint.set(ice.x, 0.3, ice.z), 0x38bdf8, 0xffffff);
        this.removeIcePatch(ice);
      }
    }

    for (const qs of this.quicksands) {
      if (!qs.alive) continue;
      if (qs.isEngulfedByShrinkZone(safeRadius)) {
        particles.spawnExplosion(this.impactPoint.set(qs.x, 0.3, qs.z), 0xd97706, 0xff4500);
        this.removeQuicksand(qs);
      }
    }

    for (const m of this.monoliths) {
      if (!m.alive) continue;
      if (m.x * m.x + m.z * m.z >= safeSq) {
        particles.spawnExplosion(this.impactPoint.set(m.x, 1.0, m.z), 0xff4500, 0xfde047);
        this.removeMonolith(m);
      }
    }

    for (const pair of this.portalPairs) {
      if (!pair.alive) continue;
      if (pair.isEngulfedByShrinkZone(safeRadius)) {
        particles.spawnExplosion(this.impactPoint.set(pair.a.x, 0.6, pair.a.z), pair.colorHex, 0xffffff);
        particles.spawnExplosion(this.impactPoint.set(pair.b.x, 0.6, pair.b.z), pair.colorHex, 0xffffff);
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

  public dispose(): void {
    // Removed terrain is disposed at destruction. Only visit the nodes still attached.
    disposeObject(this.mapRoot);
    this.scene.remove(this.mapRoot);
    this.remains = this.scorch = null;
    this.obstacles.length = 0;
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
  }

  private addCircularGrid(ringColor: number, opacity: number): void {
    const R = PHYSICS.ARENA_RADIUS;
    const mat = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const rings: THREE.RingGeometry[] = [];
    for (let r = 4; r <= R - 2; r += 4) {
      rings.push(new THREE.RingGeometry(r - 0.04, r + 0.04, 72));
    }
    const grid = new THREE.Mesh(mergeGeometries(rings), mat);
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = 0.015;
    this.mapRoot.add(grid);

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

    // The eight fixed lanterns share one solid batch and one emissive batch.
    const beacon = buildVoxelBeaconPost(wallColor, capColor);
    for (const part of beacon.children) {
      if (!(part instanceof THREE.Mesh)) continue;
      const batch = new THREE.InstancedMesh(part.geometry, part.material, 8);
      batch.castShadow = part.castShadow;
      for (let i = 0; i < 8; i++) {
        const angle = Math.PI * i / 4;
        beacon.position.set(Math.cos(angle) * (R + 0.38), 0, Math.sin(angle) * (R + 0.38));
        beacon.rotation.y = -angle;
        beacon.updateMatrix();
        batch.setMatrixAt(i, beacon.matrix);
      }
      this.mapRoot.add(batch);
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

    const layout = generateRandomTreeLayout(undefined, this.layoutRng);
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

    const specs = generateMap2PillarLayout(undefined, this.layoutRng);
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

    const { trees, icePatches } = generateMap3SnowLayout(undefined, this.layoutRng);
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

    const { quicksands, obelisks } = generateMap4DesertLayout(undefined, this.layoutRng);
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

    const { portalPairs, crystals } = generateMap5ArcaneLayout(undefined, this.layoutRng);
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
