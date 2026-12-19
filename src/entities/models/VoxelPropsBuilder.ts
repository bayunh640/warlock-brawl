import * as THREE from 'three';
import { VoxelGrid } from './VoxelMeshBuilder.ts';

/**
 * Unified Voxel Art Asset Library for Warlock Brawl:
 * - 2-head-tall Voxel Chibi Skeleton Mage & Skeleton Warrior (Raise Skeleton summons)
 * - Voxel Forest Pine, Voxel Forest Oak, and Voxel Snow-Capped Pine trees
 * - Voxel Chiseled Stone Pillar (Map 2)
 * - Voxel Sandstone Obelisk (Map 4) & Voxel Arcane Crystal Spire (Map 5)
 * - Voxel Perimeter Beacon Post
 *
 * Every asset uses face-culled baked 4-level Corner AO vertex colors (zero textures, 1-2 draw calls).
 */

export interface CompiledVoxelObject {
  solidMesh: THREE.Mesh | null;
  emissiveMesh: THREE.Mesh | null;
  solidMat: THREE.MeshStandardMaterial | null;
  emissiveMat: THREE.MeshBasicMaterial | null;
}

function buildVoxelMeshes(
  grid: VoxelGrid,
  voxelSize: number,
  pivot: [number, number, number],
  opts: {
    roughness?: number;
    metalness?: number;
    castShadow?: boolean;
    receiveShadow?: boolean;
    emissiveGain?: number;
  } = {},
): CompiledVoxelObject {
  const compiled = grid.compile(voxelSize, pivot, opts.emissiveGain ?? 1.55);
  let solidMesh: THREE.Mesh | null = null;
  let solidMat: THREE.MeshStandardMaterial | null = null;
  let emissiveMesh: THREE.Mesh | null = null;
  let emissiveMat: THREE.MeshBasicMaterial | null = null;

  if (compiled.solidGeo) {
    solidMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: opts.roughness ?? 0.8,
      metalness: opts.metalness ?? 0.05,
    });
    solidMesh = new THREE.Mesh(compiled.solidGeo, solidMat);
    solidMesh.castShadow = opts.castShadow ?? true;
    solidMesh.receiveShadow = opts.receiveShadow ?? false;
  }

  if (compiled.emissiveGeo) {
    emissiveMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      toneMapped: false,
    });
    emissiveMesh = new THREE.Mesh(compiled.emissiveGeo, emissiveMat);
    emissiveMesh.castShadow = false;
    emissiveMesh.receiveShadow = false;
  }

  return { solidMesh, emissiveMesh, solidMat, emissiveMat };
}

// ---------------------------------------------------------------------------
// 1. Voxel Chibi Skeleton Mage & Skeleton Warrior (Raise Skeleton Summons)
// ---------------------------------------------------------------------------

export interface VoxelSkeletonMageParts {
  group: THREE.Group;
  flashMats: THREE.MeshStandardMaterial[];
  staffGroup: THREE.Group;
  lanternOrb: THREE.Mesh;
}

export function buildVoxelSkeletonMage(isEnemy: boolean): VoxelSkeletonMageParts {
  const V = 0.076;
  const group = new THREE.Group();
  const flashMats: THREE.MeshStandardMaterial[] = [];

  const bone = 0xede7d9;
  const boneDark = 0xc7bea9;
  const robe = isEnemy ? 0x4a1030 : 0x16262e;
  const robeDark = isEnemy ? 0x2c091c : 0x0d171c;
  const glow = isEnemy ? 0xf065ff : 0x4ade80;
  const socket = 0x140f1a;

  const body = new VoxelGrid();

  // Hovering tattered lich robe (y = 1..8, tapered pyramid with notched bottom hem)
  body.box(-4, 1, -3, 3, 2, 2, robeDark);
  body.clearBox(-4, 1, 2, -4, 1, 2);
  body.clearBox(3, 1, 2, 3, 1, 2);
  body.clearBox(-1, 1, 2, 0, 1, 2);
  // Glowing rune hem trim pixels
  body.set(-3, 1, 2, glow, true);
  body.set(2, 1, 2, glow, true);
  body.set(-4, 1, -1, glow, true);
  body.set(3, 1, -1, glow, true);

  body.box(-3, 3, -3, 2, 5, 2, robe);
  body.box(-3, 6, -2, 2, 8, 2, robe);

  // Exposed skeletal ribcage in front of robe chest (y = 5..7, z = 2)
  body.set(-2, 7, 2, bone);
  body.set(1, 7, 2, bone);
  body.box(-2, 6, 2, 1, 6, 2, boneDark);
  body.set(-1, 6, 2, glow, true);
  body.set(0, 6, 2, glow, true);
  body.set(-2, 5, 2, bone);
  body.set(1, 5, 2, bone);

  // Little skeletal sleeve arms sticking out to sides
  body.box(-5, 5, -1, -4, 7, 1, robe);
  body.set(-5, 4, 1, bone);
  body.box(3, 5, -1, 4, 7, 1, robe);
  body.set(4, 4, 1, bone);

  // Giant adorable 2-head-tall Voxel Chibi Skull (y = 9..17, x = -5..4, z = -4..4)
  body.box(-4, 9, -3, 3, 16, 3, bone);
  // Jawline teeth notch at y = 9..10, z = 3
  body.paintXY(
    3,
    -4,
    15,
    [
      'BBBBBBBB',
      'BKKBBKKB',
      'BKEBBKEB',
      'BKKBBKKB',
      'BBBKBBBB',
      '.BKBKBK.',
      '.BBBBBB.',
    ],
    {
      B: bone,
      K: socket,
      E: { color: glow, emissive: true },
    },
  );
  // Crisp tooth grin center
  body.set(-1, 11, 3, socket);
  body.set(0, 11, 3, socket);

  // Pointed Tattered Voxel Lich Hood framing top, sides & back of skull
  body.box(-5, 11, -4, 4, 17, -3, robe);
  body.box(-5, 16, -4, 4, 17, 4, robe);
  body.box(-5, 11, -3, -5, 16, 3, robe);
  body.box(4, 11, -3, 4, 16, 3, robe);
  // Crooked pointed hood peak
  body.box(-3, 18, -4, 2, 19, 1, robe);
  body.box(-2, 20, -5, 1, 20, -1, robeDark);
  // Mini curved bone horns poking through hood
  body.set(-4, 18, 2, bone);
  body.set(-5, 19, 2, bone);
  body.set(3, 18, 2, bone);
  body.set(4, 19, 2, bone);

  const builtBody = buildVoxelMeshes(body, V, [0, 0, 0], { roughness: 0.72 });
  if (builtBody.solidMesh) group.add(builtBody.solidMesh);
  if (builtBody.emissiveMesh) group.add(builtBody.emissiveMesh);
  if (builtBody.solidMat) flashMats.push(builtBody.solidMat);

  // Floating Voxel Bone-Lantern Staff beside right arm (-X)
  const staffGroup = new THREE.Group();
  const staffGrid = new VoxelGrid();
  staffGrid.box(0, 0, 0, 0, 16, 0, boneDark);
  // Curved bone lantern hook at top
  staffGrid.box(0, 17, 0, 2, 17, 0, bone);
  staffGrid.set(2, 16, 0, bone);
  staffGrid.set(-1, 15, 0, bone);
  const builtStaff = buildVoxelMeshes(staffGrid, 0.064, [0.5, 0, 0.5], { roughness: 0.65 });
  const staffHolder = new THREE.Group();
  staffHolder.position.set(-0.48, 0.2, 0.24);
  if (builtStaff.solidMesh) staffHolder.add(builtStaff.solidMesh);
  if (builtStaff.solidMat) flashMats.push(builtStaff.solidMat);
  staffGroup.add(staffHolder);

  // Pulsing voxel soul-lantern crystal orb
  const orbMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(glow).multiplyScalar(1.9),
    toneMapped: false,
  });
  const lanternOrb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), orbMat);
  lanternOrb.position.set(-0.4, 1.24, 0.24);
  lanternOrb.rotation.set(0.4, 0.7, 0.2);
  staffGroup.add(lanternOrb);
  group.add(staffGroup);

  return { group, flashMats, staffGroup, lanternOrb };
}

export interface VoxelSkeletonWarriorParts {
  group: THREE.Group;
  flashMats: THREE.MeshStandardMaterial[];
  shieldMesh: THREE.Mesh;
}

export function buildVoxelSkeletonWarrior(isEnemy: boolean): VoxelSkeletonWarriorParts {
  const V = 0.078;
  const group = new THREE.Group();
  const flashMats: THREE.MeshStandardMaterial[] = [];

  const bone = 0xede7d9;
  const armor = isEnemy ? 0x6b142c : 0x24344d;
  const armorDark = isEnemy ? 0x3b0a18 : 0x151f2e;
  const trim = isEnemy ? 0xfda4af : 0x7dd3fc;
  const glow = isEnemy ? 0xfb7185 : 0x38bdf8;
  const socket = 0x120f1a;

  const body = new VoxelGrid();

  // Chunky armored boots + bone legs (y = 0..4)
  body.box(-3, 0, -1, -1, 1, 2, armorDark);
  body.box(0, 0, -1, 2, 1, 2, armorDark);
  body.box(-2, 2, -1, -1, 4, 1, bone);
  body.box(0, 2, -1, 1, 4, 1, bone);

  // Armored graveguard torso (y = 4..10)
  body.box(-4, 4, -3, 3, 10, 2, armor);
  // Belt + chest skull/rune clasp
  body.box(-4, 5, -3, 3, 5, 2, armorDark);
  body.set(-1, 5, 2, trim);
  body.set(0, 5, 2, trim);
  body.set(-1, 8, 2, glow, true);
  body.set(0, 8, 2, glow, true);

  // Chunky spiked shoulder pauldrons
  body.box(-6, 8, -2, -4, 10, 2, armorDark);
  body.box(3, 8, -2, 5, 10, 2, armorDark);
  body.set(-6, 11, 0, bone);
  body.set(5, 11, 0, bone);
  // Armored arms
  body.box(-5, 5, -1, -4, 7, 1, armor);
  body.box(3, 5, -1, 4, 7, 1, armor);

  // Giant Chibi Skull + Horned Iron Warhelm (y = 11..19)
  body.box(-4, 11, -3, 3, 17, 3, bone);
  body.paintXY(
    3,
    -4,
    16,
    [
      'AAAAAAAA',
      'BKKBBKKB',
      'BKEBBKEB',
      'BKKBBKKB',
      'BBBBBBBB',
      '.BKBKBK.',
    ],
    {
      A: armor,
      B: bone,
      K: socket,
      E: { color: glow, emissive: true },
    },
  );
  // Iron Warhelm cap & nose-guard
  body.box(-5, 16, -4, 4, 18, 4, armor);
  body.box(-4, 19, -3, 3, 19, 3, armorDark);
  body.set(-1, 15, 4, armor);
  body.set(0, 15, 4, armor);
  // Curved Viking bone helm horns
  body.box(-6, 17, 0, -5, 18, 1, bone);
  body.set(-6, 19, 1, bone);
  body.box(4, 17, 0, 5, 18, 1, bone);
  body.set(5, 19, 1, bone);

  // Voxel Bone Greatsword held on right side (-X)
  body.box(-6, 6, 2, -6, 16, 2, bone);
  body.box(-6, 8, 3, -6, 15, 3, glow, true);
  body.box(-7, 6, 2, -5, 6, 2, armorDark);

  const builtBody = buildVoxelMeshes(body, V, [0, 0, 0], { roughness: 0.52, metalness: 0.25 });
  if (builtBody.solidMesh) group.add(builtBody.solidMesh);
  if (builtBody.emissiveMesh) group.add(builtBody.emissiveMesh);
  if (builtBody.solidMat) flashMats.push(builtBody.solidMat);

  // Separate Voxel Rune Tower Shield (so SkeletonMage.updateVisuals can bob it cleanly!)
  const shieldGrid = new VoxelGrid();
  shieldGrid.box(-4, -5, 0, 3, 5, 1, armor);
  // Metallic border rim
  shieldGrid.box(-4, 5, 1, 3, 5, 1, trim);
  shieldGrid.box(-4, -5, 1, 3, -5, 1, trim);
  shieldGrid.box(-4, -5, 1, -4, 5, 1, trim);
  shieldGrid.box(3, -5, 1, 3, 5, 1, trim);
  // Glowing magnetic rune cross in center of tower shield
  shieldGrid.box(-1, -3, 2, 0, 3, 2, glow, true);
  shieldGrid.box(-2, 0, 2, 1, 1, 2, glow, true);

  const builtShield = buildVoxelMeshes(shieldGrid, 0.082, [0, 0, 0.5], {
    roughness: 0.36,
    metalness: 0.42,
  });
  const shieldHolder = new THREE.Group();
  shieldHolder.position.set(0.28, 0.72, 0.44);
  shieldHolder.rotation.y = -0.22;
  let shieldMesh: THREE.Mesh;
  if (builtShield.solidMesh) {
    shieldMesh = builtShield.solidMesh;
    shieldHolder.add(builtShield.solidMesh);
    if (builtShield.emissiveMesh) builtShield.solidMesh.add(builtShield.emissiveMesh);
    if (builtShield.solidMat) flashMats.push(builtShield.solidMat);
  } else {
    shieldMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 0.9, 0.12),
      new THREE.MeshStandardMaterial({ color: armor }),
    );
    shieldHolder.add(shieldMesh);
  }
  group.add(shieldHolder);

  return { group, flashMats, shieldMesh };
}

// ---------------------------------------------------------------------------
// 2. Voxel Terrain Obstacles (Trees, Stone Pillars, Sandstone Obelisks, Arcane Crystals)
// ---------------------------------------------------------------------------

export interface VoxelTreeParts {
  trunkMesh: THREE.Mesh;
  foliageMesh: THREE.Mesh;
  foliageMat: THREE.MeshStandardMaterial;
}

export function buildVoxelTree(
  variant: 'pine' | 'oak',
  theme: 'forest' | 'snow',
  colliderRadius: number,
  canopyRadius: number,
  heightScale: number,
): VoxelTreeParts {
  // Base voxel unit scaled proportionally to colliderRadius & heightScale
  const V = Math.max(0.18, colliderRadius * 0.24);
  const trunkGrid = new VoxelGrid();
  const bark = theme === 'snow' ? 0x5c4033 : 0x734b2b;
  const barkDark = theme === 'snow' ? 0x422c22 : 0x54351d;

  // Flared voxel roots at y = 0 + sturdy 2x2 trunk up to y = 5
  trunkGrid.box(-2, 0, -1, 1, 0, 0, barkDark);
  trunkGrid.box(-1, 0, -2, 0, 0, 1, barkDark);
  trunkGrid.box(-1, 0, -1, 0, 5, 0, bark);
  trunkGrid.set(-1, 2, 0, barkDark);
  trunkGrid.set(0, 4, -1, barkDark);

  const builtTrunk = buildVoxelMeshes(trunkGrid, V, [0, 0, 0], {
    roughness: 0.92,
    castShadow: true,
    receiveShadow: true,
  });
  const trunkMesh = builtTrunk.solidMesh!;
  trunkMesh.scale.set(1, heightScale, 1);

  const leafGrid = new VoxelGrid();
  const rVox = Math.max(3, Math.min(5, Math.round(canopyRadius / V)));

  if (variant === 'pine') {
    const isSnow = theme === 'snow';
    const cBot = isSnow ? 0x265952 : 0x1e6e3a;
    const cMid = isSnow ? 0x35756c : 0x298746;
    const cTop = isSnow ? 0x479186 : 0x38a656;
    const snowCap = 0xd6e6f2; // Calibrated alpine snow (no bloom washout!)

    // 3 stepped Crossy-Road voxel pine tiers!
    const tiers = [
      { y0: 4, h: 3, r: rVox, col: cBot },
      { y0: 7, h: 3, r: Math.max(2, rVox - 1), col: cMid },
      { y0: 10, h: 3, r: Math.max(1, rVox - 2), col: cTop },
    ];
    for (const tier of tiers) {
      for (let dy = 0; dy < tier.h; dy++) {
        const rad = Math.max(0, tier.r - Math.floor(dy * 0.7));
        const y = tier.y0 + dy;
        for (let x = -rad; x < rad; x++) {
          for (let z = -rad; z < rad; z++) {
            // Trim outer corners on wide layers for a crisp octagonal voxel pine look
            if (rad >= 3 && (x === -rad || x === rad - 1) && (z === -rad || z === rad - 1)) {
              continue;
            }
            const useSnow = isSnow && dy === tier.h - 1 && (rad <= 2 || ((x + z) & 1) === 0);
            leafGrid.set(x, y, z, useSnow ? snowCap : tier.col);
          }
        }
      }
    }
    // Crisp pointed pine apex
    leafGrid.box(-1, 13, -1, 0, 13, 0, isSnow ? snowCap : cTop);
    leafGrid.set(0, 14, 0, isSnow ? snowCap : 0x4cc46a);
  } else {
    // Lush MagicaVoxel rounded-cluster Oak Canopy
    const cDeep = 0x247335;
    const cMid = 0x319444;
    const cBright = 0x48b856;
    const cSun = 0x6dd162;

    const r = Math.max(3, rVox);
    for (let x = -r; x < r; x++) {
      for (let z = -r; z < r; z++) {
        for (let y = 5; y <= 10; y++) {
          const dx = (x + 0.5) / r;
          const dz = (z + 0.5) / r;
          const dy = (y - 7.4) / 3.1;
          const d2 = dx * dx + dz * dz + dy * dy;
          if (d2 > 1.04) continue;
          let col = cMid;
          if (y <= 5) col = cDeep;
          else if (y >= 9) col = (x + z) % 2 === 0 ? cSun : cBright;
          else if ((x * 7 + z * 13 + y) % 5 === 0) col = cBright;
          leafGrid.set(x, y, z, col);
        }
      }
    }
    // Cute extra leafy top crown tuft
    leafGrid.box(-2, 11, -2, 1, 11, 1, cSun);
  }

  const builtLeaves = buildVoxelMeshes(leafGrid, V, [0, 0, 0], {
    roughness: 0.78,
    castShadow: true,
    receiveShadow: true,
  });
  const foliageMesh = builtLeaves.solidMesh!;
  foliageMesh.scale.set(1, heightScale, 1);

  return {
    trunkMesh,
    foliageMesh,
    foliageMat: builtLeaves.solidMat!,
  };
}

export interface VoxelStaticObstacleParts {
  group: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
  baseColors: THREE.Color[];
}

export function buildVoxelStonePillar(radius: number, height: number): VoxelStaticObstacleParts {
  const V = Math.max(0.2, radius * 0.28);
  const hVox = Math.max(10, Math.round(height / V));
  const g = new VoxelGrid();

  const stoneBase = 0x5c6470;
  const stoneMain = 0x7c8594;
  const stoneLight = 0x9aa4b2;
  const moss = 0x4d7c58;
  const rune = 0x93c5fd;

  // Stepped voxel plinth (y = 0..1)
  g.box(-3, 0, -3, 2, 0, 2, stoneBase);
  g.clearBox(-3, 0, -3, -3, 0, -3);
  g.clearBox(2, 0, -3, 2, 0, -3);
  g.clearBox(-3, 0, 2, -3, 0, 2);
  g.clearBox(2, 0, 2, 2, 0, 2);
  g.box(-2, 1, -2, 1, 1, 1, stoneBase);

  // Chiseled ashlar stone column (y = 2 .. hVox - 3)
  const midY = Math.floor(hVox * 0.52);
  for (let y = 2; y <= hVox - 3; y++) {
    for (let x = -2; x <= 1; x++) {
      for (let z = -2; z <= 1; z++) {
        // Subtle weathered chiseled edge chips
        if (y === midY) {
          const isFaceCenter = x === -1 || x === 0 || z === -1 || z === 0;
          g.set(x, y, z, isFaceCenter ? rune : stoneLight, isFaceCenter && (x === 0 || z === 0));
        } else {
          const h = Math.abs(x * 17 + y * 31 + z * 13) % 7;
          const col = h === 0 ? stoneLight : h === 1 ? stoneBase : stoneMain;
          g.set(x, y, z, col);
        }
      }
    }
  }
  // Subtle moss patches near base
  g.set(-2, 1, 1, moss);
  g.set(1, 2, -2, moss);

  // Stepped carved capital crown (top 2 layers)
  g.box(-3, hVox - 2, -2, 2, hVox - 2, 1, stoneBase);
  g.box(-2, hVox - 2, -3, 1, hVox - 2, 2, stoneBase);
  g.box(-2, hVox - 1, -2, 1, hVox - 1, 1, stoneLight);

  const built = buildVoxelMeshes(g, V, [0, 0, 0], {
    roughness: 0.88,
    metalness: 0.06,
    castShadow: true,
    receiveShadow: true,
    emissiveGain: 1.35,
  });

  const group = new THREE.Group();
  const materials: THREE.MeshStandardMaterial[] = [];
  const baseColors: THREE.Color[] = [];
  if (built.solidMesh && built.solidMat) {
    group.add(built.solidMesh);
    materials.push(built.solidMat);
    baseColors.push(built.solidMat.color.clone());
  }
  if (built.emissiveMesh) {
    group.add(built.emissiveMesh);
  }
  return { group, materials, baseColors };
}

export function buildVoxelSandObelisk(radius: number): VoxelStaticObstacleParts {
  const V = Math.max(0.22, radius * 0.28);
  const g = new VoxelGrid();

  const sandDark = 0xa87638;
  const sandMain = 0xd9aa66;
  const sandLight = 0xf0cc8c;
  const gold = 0xfbbf24;
  const turquoise = 0x2dd4bf;

  // Stepped temple plinth (y = 0..1)
  g.box(-3, 0, -3, 2, 0, 2, sandDark);
  g.box(-2, 1, -2, 1, 1, 1, sandDark);

  // Tapered sandstone obelisk shaft (y = 2..11)
  g.box(-2, 2, -2, 1, 6, 1, sandMain);
  // Desert turquoise & gold hieroglyph ring at y = 5
  g.box(-2, 5, -2, 1, 5, 1, gold);
  g.set(-1, 5, 1, turquoise, true);
  g.set(0, 5, -2, turquoise, true);
  g.set(-2, 5, 0, turquoise, true);
  g.set(1, 5, -1, turquoise, true);

  // Upper tapered shaft (y = 7..11)
  g.box(-1, 7, -1, 0, 11, 0, sandLight);
  g.set(-1, 9, 0, gold);
  g.set(0, 9, -1, gold);

  // Golden pyramidion cap (y = 12..13)
  g.box(-1, 12, -1, 0, 12, 0, gold);
  g.set(0, 13, 0, 0xfef08a, true);

  const built = buildVoxelMeshes(g, V, [0, 0, 0], {
    roughness: 0.86,
    castShadow: true,
    receiveShadow: true,
    emissiveGain: 1.4,
  });

  const group = new THREE.Group();
  const materials: THREE.MeshStandardMaterial[] = [];
  const baseColors: THREE.Color[] = [];
  if (built.solidMesh && built.solidMat) {
    group.add(built.solidMesh);
    materials.push(built.solidMat);
    baseColors.push(built.solidMat.color.clone());
  }
  if (built.emissiveMesh) {
    group.add(built.emissiveMesh);
  }
  return { group, materials, baseColors };
}

export function buildVoxelArcaneCrystal(radius: number): VoxelStaticObstacleParts {
  const V = Math.max(0.22, radius * 0.28);
  const g = new VoxelGrid();

  const pedDark = 0x26215c;
  const pedTrim = 0x4f46e5;
  const crysDeep = 0x7e22ce;
  const crysMid = 0xa855f7;
  const crysCore = 0xe879f9;
  const crysCyan = 0x67e8f9;

  // Stepped arcane obsidian plinth (y = 0..1)
  g.box(-3, 0, -3, 2, 0, 2, pedDark);
  g.clearBox(-3, 0, -3, -3, 0, -3);
  g.clearBox(2, 0, -3, 2, 0, -3);
  g.clearBox(-3, 0, 2, -3, 0, 2);
  g.clearBox(2, 0, 2, 2, 0, 2);
  g.box(-2, 1, -2, 1, 1, 1, pedTrim);

  // Main stepped amethyst crystal spire (y = 2..12)
  g.box(-2, 2, -2, 1, 4, 1, crysDeep);
  g.box(-1, 5, -1, 0, 10, 0, crysMid);
  // Glowing HDR core & crown tip
  g.set(-1, 7, 0, crysCore, true);
  g.set(0, 8, -1, crysCore, true);
  g.box(-1, 11, -1, 0, 11, 0, crysCore, true);
  g.set(0, 12, 0, crysCyan, true);

  // Two cute angled crystal cluster side-shards
  g.box(-3, 2, 0, -2, 5, 1, crysMid);
  g.set(-3, 6, 1, crysCore, true);
  g.box(1, 2, -2, 2, 4, -1, crysMid);
  g.set(2, 5, -2, crysCyan, true);

  const built = buildVoxelMeshes(g, V, [0, 0, 0], {
    roughness: 0.28,
    metalness: 0.2,
    castShadow: true,
    receiveShadow: false,
    emissiveGain: 1.5,
  });

  const group = new THREE.Group();
  const materials: THREE.MeshStandardMaterial[] = [];
  const baseColors: THREE.Color[] = [];
  if (built.solidMesh && built.solidMat) {
    group.add(built.solidMesh);
    materials.push(built.solidMat);
    baseColors.push(built.solidMat.color.clone());
  }
  if (built.emissiveMesh) {
    group.add(built.emissiveMesh);
  }
  return { group, materials, baseColors };
}

export function buildVoxelBeaconPost(wallColor: number, capColor: number): THREE.Group {
  const V = 0.16;
  const g = new VoxelGrid();
  const darkWall = new THREE.Color(wallColor).multiplyScalar(0.75).getHex();

  // Chunky voxel stone lantern pedestal
  g.box(-2, 0, -2, 1, 0, 1, darkWall);
  g.box(-1, 1, -1, 0, 4, 0, wallColor);
  g.box(-2, 5, -2, 1, 5, 1, darkWall);
  // Glowing voxel crystal lantern cube on top
  g.box(-1, 6, -1, 0, 7, 0, capColor, true);

  const built = buildVoxelMeshes(g, V, [0, 0, 0], {
    roughness: 0.78,
    castShadow: true,
    receiveShadow: false,
    emissiveGain: 1.45,
  });
  const grp = new THREE.Group();
  if (built.solidMesh) grp.add(built.solidMesh);
  if (built.emissiveMesh) grp.add(built.emissiveMesh);
  return grp;
}
