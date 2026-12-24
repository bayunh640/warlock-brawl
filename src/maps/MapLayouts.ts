import {
  MAP1_TREES,
  MAP2_PILLARS,
  MAP3_SNOW,
  MAP4_DESERT,
  MAP5_ARCANE,
  PHYSICS,
  SHRINK_ZONE,
  SPAWNS,
} from '../config/constants.ts';

export interface PortalPairSpec {
  pairIndex: number;
  colorHex: number;
  a: { x: number; z: number };
  b: { x: number; z: number };
}

export interface BiomeMonolithSpec {
  id: string;
  kind: 'sand_obelisk' | 'arcane_crystal';
  x: number;
  z: number;
  radius: number;
  maxHp: number;
  rotationY: number;
}

export interface IcePatchSpec {
  id: string;
  shape: 'circle' | 'rect';
  x: number;
  z: number;
  /** For circle: radius; for rect: half-width along X */
  halfX: number;
  /** For circle: radius; for rect: half-depth along Z */
  halfZ: number;
}

export interface QuicksandSpec {
  id: string;
  x: number;
  z: number;
  radius: number;
}

export interface StonePillarSpec {
  id: string;
  x: number;
  z: number;
  radius: number;
  height: number;
  rotationY: number;
}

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

export function samplePointInCircle(maxRadius: number, rng: () => number): { x: number; z: number } {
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
