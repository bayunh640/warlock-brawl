import * as THREE from 'three';
import { VoxelGrid } from './VoxelMeshBuilder.ts';
import type {
  WizardAnimInput,
  WizardColorPalette,
  WizardFactionRole,
} from './WizardModelBuilder.ts';

/**
 * 2-Head-Tall Voxel Chibi character builder inspired by stylized indie arena brawlers.
 *
 * 4 unmistakable silhouettes from 45.7-deg top-down camera:
 * - 'neon_cat'    (Player): Purple-blue cat ears, curling ahoge, 4-point star hairclip,
 *                           heterochromia eyes (viewer-left rose-pink, viewer-right warm-gold),
 *                           blue-to-pink wavy hair, starry witch cloak, 3-seg fluffy cat tail,
 *                           wooden crescent-moon amethyst staff.
 * - 'crimson_imp' (Bot 1):  Curved obsidian-ember flame horns, spiky crimson hair, scarlet mantle,
 *                           molten brazier staff.
 * - 'amber_witch' (Bot 2):  Crooked golden-trimmed pointed witch hat, honey-blonde bob,
 *                           navy-amber astral robe, solar astrolabe prism staff.
 * - 'emerald_sage'(Bot 3):  Pointed elf ears, glowing emerald crystal crown, mint-teal hair,
 *                           forest-silver sage cloak, birch soul-lantern staff.
 *
 * Space contract: +Y up, feet strictly at y = 0, character faces +Z.
 */

export type VoxelWizardArchetype = 'neon_cat' | 'crimson_imp' | 'amber_witch' | 'emerald_sage';

export interface IWizardAnimRig {
  update(input: WizardAnimInput): void;
}

export interface VoxelWizardModelHandle {
  group: THREE.Group;
  flashMaterials: THREE.MeshStandardMaterial[];
  baseMaterialColors: THREE.Color[];
  staffGroup: THREE.Group;
  staffCrystalMat: THREE.MeshStandardMaterial;
  animParts: IWizardAnimRig;
  triangleCount: number;
}

interface ArchetypeTheme {
  archetype: VoxelWizardArchetype;
  skin: number;
  skinShadow: number;
  blush: number;
  mouth: number;
  hairTop: number;
  hairMid: number;
  hairTip: number;
  eyeLeftDark: number;
  eyeLeftMain: number;
  eyeLeftGlow: number;
  eyeRightDark: number;
  eyeRightMain: number;
  eyeRightGlow: number;
  cloak: number;
  cloakDark: number;
  trim: number;
  dress: number;
  corset: number;
  stockingA: number;
  stockingB: number;
  boot: number;
  wood: number;
  metal: number;
  crystal: number;
  emissiveAccent: number;
}

const VOXEL_SIZE = 0.088;
const STAFF_VOXEL_SIZE = 0.062;

const THEMES: Record<VoxelWizardArchetype, ArchetypeTheme> = {
  neon_cat: {
    archetype: 'neon_cat',
    skin: 0xffe4d6,
    skinShadow: 0xf7cbbd,
    blush: 0xffadc5,
    mouth: 0xf29bb0,
    hairTop: 0x6f7ff8,
    hairMid: 0xa683f7,
    hairTip: 0xe698f5,
    // Viewer-left eye (-X): rose-pink / magenta
    eyeLeftDark: 0x5c1138,
    eyeLeftMain: 0xf43f7a,
    eyeLeftGlow: 0xffa6c9,
    // Viewer-right eye (+X): warm amber / golden yellow
    eyeRightDark: 0x5c2b08,
    eyeRightMain: 0xf59e0b,
    eyeRightGlow: 0xfef08a,
    cloak: 0x2c325e,
    cloakDark: 0x1a1e3e,
    trim: 0xf2cb74,
    dress: 0xf7ecd6,
    corset: 0x5c3c2e,
    stockingA: 0x4b477a,
    stockingB: 0xa7a0db,
    boot: 0x2a2138,
    wood: 0x734d30,
    metal: 0xdde5f7,
    crystal: 0xc084fc,
    emissiveAccent: 0x7dd3fc,
  },
  crimson_imp: {
    archetype: 'crimson_imp',
    skin: 0xffe2d2,
    skinShadow: 0xf2c3b0,
    blush: 0xff8a8a,
    mouth: 0xc24a56,
    hairTop: 0xdc2626,
    hairMid: 0xf97316,
    hairTip: 0xfbbf24,
    eyeLeftDark: 0x451a03,
    eyeLeftMain: 0xf59e0b,
    eyeLeftGlow: 0xfef08a,
    eyeRightDark: 0x451a03,
    eyeRightMain: 0xf59e0b,
    eyeRightGlow: 0xfef08a,
    cloak: 0x991b2e,
    cloakDark: 0x5c0f1e,
    trim: 0xfbbf24,
    dress: 0x33242c,
    corset: 0x26171d,
    stockingA: 0x7f1d1d,
    stockingB: 0x3b1822,
    boot: 0x1f1419,
    wood: 0x33292e,
    metal: 0xf59e0b,
    crystal: 0xff6b2b,
    emissiveAccent: 0xfb7185,
  },
  amber_witch: {
    archetype: 'amber_witch',
    skin: 0xffe8d6,
    skinShadow: 0xf4ccb4,
    blush: 0xffa69e,
    mouth: 0xd66c6c,
    hairTop: 0xf59e0b,
    hairMid: 0xfbbf24,
    hairTip: 0xfde68a,
    eyeLeftDark: 0x0c4a6e,
    eyeLeftMain: 0x0ea5e9,
    eyeLeftGlow: 0x7dd3fc,
    eyeRightDark: 0x0c4a6e,
    eyeRightMain: 0x0ea5e9,
    eyeRightGlow: 0x7dd3fc,
    cloak: 0xb45309,
    cloakDark: 0x6b2f06,
    trim: 0xfef08a,
    dress: 0x1e293b,
    corset: 0x78350f,
    stockingA: 0x92400e,
    stockingB: 0xfcd34d,
    boot: 0x3b2314,
    wood: 0x7c4a21,
    metal: 0xfcd34d,
    crystal: 0xfde047,
    emissiveAccent: 0xfef08a,
  },
  emerald_sage: {
    archetype: 'emerald_sage',
    skin: 0xffebe0,
    skinShadow: 0xf0cfc2,
    blush: 0xffa8b8,
    mouth: 0xd47286,
    hairTop: 0x10b981,
    hairMid: 0x34d399,
    hairTip: 0xa7f3d0,
    eyeLeftDark: 0x064e3b,
    eyeLeftMain: 0x10b981,
    eyeLeftGlow: 0x6ee7b7,
    eyeRightDark: 0x064e3b,
    eyeRightMain: 0x10b981,
    eyeRightGlow: 0x6ee7b7,
    cloak: 0x047857,
    cloakDark: 0x064e3b,
    trim: 0xcffafe,
    dress: 0xf0fdf4,
    corset: 0x115e59,
    stockingA: 0x065f46,
    stockingB: 0x6ee7b7,
    boot: 0x1b332c,
    wood: 0xd6cfc2,
    metal: 0x99f6e4,
    crystal: 0x34d399,
    emissiveAccent: 0x6ee7b7,
  },
};

export function resolveVoxelArchetype(
  wizardId: string,
  role: WizardFactionRole,
  palette?: WizardColorPalette,
): VoxelWizardArchetype {
  const lower = wizardId.toLowerCase();
  if (lower.includes('crimson')) return 'crimson_imp';
  if (lower.includes('amber')) return 'amber_witch';
  if (lower.includes('emerald')) return 'emerald_sage';
  if (role === 'player' || role === 'turnaround') return 'neon_cat';

  // Fallback inference from palette hue for unnamed bots
  if (palette) {
    const c = new THREE.Color(palette.robe);
    const hsl = { h: 0, s: 0, l: 0 };
    c.getHSL(hsl);
    if (hsl.h > 0.28 && hsl.h < 0.52) return 'emerald_sage';
    if (hsl.h >= 0.06 && hsl.h <= 0.2) return 'amber_witch';
  }
  return 'crimson_imp';
}

function addCompiledPart(
  parent: THREE.Object3D,
  grid: VoxelGrid,
  voxelSize: number,
  pivot: [number, number, number],
  solidMat: THREE.Material,
  emissiveMat: THREE.Material,
  emissiveGain = 1.48,
): number {
  const compiled = grid.compile(voxelSize, pivot, emissiveGain);
  if (compiled.solidGeo) {
    const mesh = new THREE.Mesh(compiled.solidGeo, solidMat);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    parent.add(mesh);
  }
  if (compiled.emissiveGeo) {
    const emMesh = new THREE.Mesh(compiled.emissiveGeo, emissiveMat);
    emMesh.castShadow = false;
    emMesh.receiveShadow = false;
    parent.add(emMesh);
  }
  return compiled.solidTris + compiled.emissiveTris;
}

// ---------------------------------------------------------------------------
// Articulated Body Part Voxel Sculptors
// ---------------------------------------------------------------------------

function buildLegGrid(t: ArchetypeTheme): VoxelGrid {
  const g = new VoxelGrid();
  // Cute boot (y = 0..1, slightly extended to +Z for toe)
  g.box(-1, 0, -1, 1, 1, 2, t.boot);
  // Boot silver/gold clasp pixel on toe front
  g.set(0, 1, 2, t.trim);
  // Striped thigh-high stocking (y = 2..4)
  g.box(-1, 2, -1, 1, 2, 1, t.stockingA);
  g.box(-1, 3, -1, 1, 3, 1, t.stockingB);
  g.box(-1, 4, -1, 1, 4, 1, t.stockingA);
  return g;
}

function buildTorsoGrid(t: ArchetypeTheme): VoxelGrid {
  const g = new VoxelGrid();
  // Inner dress & pleated cream/contrast skirt (y = 0..5, x = -3..2, z = -2..2)
  g.box(-3, 0, -2, 2, 1, 2, t.dress);
  // Subtle pleated skirt highlight trim along bottom hem
  for (let x = -3; x <= 2; x += 2) {
    g.set(x, 0, 2, t.trim);
  }
  // Corset / tunic mid-torso (y = 2..3)
  g.box(-3, 2, -2, 2, 3, 2, t.corset);
  // Corset lacing detail pixels on front
  g.set(-1, 2, 2, t.dress);
  g.set(0, 2, 2, t.dress);
  g.set(-1, 3, 2, t.trim);
  g.set(0, 3, 2, t.trim);

  // Upper chest (y = 4..5)
  g.box(-3, 4, -2, 2, 5, 2, t.dress);

  // Flared starry witch cloak wrapping sides & back (open in front to reveal corset/dress)
  // Lower cloak flare (y = 0..2)
  g.box(-5, 0, -4, -3, 2, 1, t.cloak);
  g.box(2, 0, -4, 4, 2, 1, t.cloak);
  g.box(-4, 0, -4, 3, 2, -2, t.cloak);
  // Mid cloak sides & back (y = 3..4)
  g.box(-4, 3, -3, -3, 4, 1, t.cloak);
  g.box(2, 3, -3, 3, 4, 1, t.cloak);
  g.box(-4, 3, -3, 3, 4, -2, t.cloak);
  // Upper cloak mantle / capelet across shoulders (y = 5..6)
  g.box(-5, 5, -3, 4, 6, 2, t.cloak);
  // Front collar notch showing neck skin
  g.clearBox(-1, 6, 1, 0, 6, 2);
  g.box(-1, 6, -1, 0, 6, 0, t.skin);

  // Gold/trim hem & constellation accents on cloak
  for (let x = -5; x <= -3; x++) g.set(x, 0, 1, t.trim);
  for (let x = 2; x <= 4; x++) g.set(x, 0, 1, t.trim);
  for (let x = -4; x <= 3; x++) g.set(x, 0, -4, t.trim);
  for (let z = -3; z <= 0; z++) {
    g.set(-5, 0, z, t.trim);
    g.set(4, 0, z, t.trim);
  }
  // Starry sparkle pixels on back cloak
  g.set(-3, 2, -4, t.trim);
  g.set(2, 1, -4, t.trim);
  g.set(0, 3, -3, t.emissiveAccent, true);
  g.set(-2, 4, -3, t.trim);
  g.set(2, 4, -3, t.trim);

  // Glowing 4-point star brooch & ribbon at chest collar (y = 5, z = 2..3)
  g.set(-2, 5, 2, t.cloakDark);
  g.set(1, 5, 2, t.cloakDark);
  g.set(-1, 5, 3, t.emissiveAccent, true);
  g.set(0, 5, 3, t.emissiveAccent, true);

  // Cute belt pouch + glowing potion vial on Neon's hip!
  if (t.archetype === 'neon_cat') {
    g.box(-4, 2, 1, -4, 3, 2, 0x6d422c); // mini grimoire
    g.set(-4, 2, 2, t.trim);
    g.set(3, 2, 2, 0xc084fc, true); // glowing mana potion vial!
  }

  return g;
}

function buildArmGrid(t: ArchetypeTheme): VoxelGrid {
  const g = new VoxelGrid();
  // Cute chibi skin hand at bottom (y = 0)
  g.box(-1, 0, -1, 0, 0, 0, t.skin);
  // Lace cuff rim (y = 1)
  g.box(-1, 1, -1, 0, 1, 0, t.dress);
  // Bell sleeve (y = 2..4) with gold trim stripe at y = 2
  g.box(-1, 2, -1, 0, 2, 0, t.trim);
  g.box(-1, 3, -1, 0, 4, 0, t.cloak);
  return g;
}

function buildHeadGrid(t: ArchetypeTheme): VoxelGrid {
  const g = new VoxelGrid();

  // Base 12x10x10 chibi head block (x = -6..5, y = 0..9, z = -5..4)
  // Fill core skin volume
  g.box(-5, 0, -4, 4, 8, 4, t.skin);
  // Softly bevel bottom chin corners for adorable rounded chibi silhouette
  g.clearBox(-5, 0, 4, -5, 0, 4);
  g.clearBox(4, 0, 4, 4, 0, 4);
  g.clearBox(-5, 0, -4, -5, 0, -4);
  g.clearBox(4, 0, -4, 4, 0, -4);

  // Hair cap covering top, back, and sides of head with vertical color gradient
  // Top crown (y = 8..9)
  g.box(-6, 8, -5, 5, 9, 4, t.hairTop);
  // Slightly inset crown cap for crisp rounded voxel head top (y = 10)
  g.box(-5, 10, -4, 4, 10, 3, t.hairTop);

  // Back of head hair shell (z = -5)
  g.box(-6, 5, -5, 5, 8, -5, t.hairTop);
  g.box(-6, 2, -5, 5, 4, -5, t.hairMid);
  g.box(-5, 0, -5, 4, 1, -5, t.hairTip);

  // Side hair walls (x = -6 and x = +5)
  for (const sx of [-6, 5]) {
    g.box(sx, 5, -4, sx, 8, 4, t.hairTop);
    g.box(sx, 2, -4, sx, 4, 4, t.hairMid);
    g.box(sx, 0, -3, sx, 1, 3, t.hairTip);
  }

  // Paint ultra-crisp 2D pixel-art anime face onto z = 4 (x = -5..4, y = 0..7)
  // Viewer-left is x = -5..-1 (columns 0..4); Viewer-right is x = 0..4 (columns 5..9).
  const faceLegend = {
    S: t.skin,
    B: t.blush,
    M: t.mouth,
    W: 0xffffff,
    a: t.eyeLeftDark,
    A: t.eyeLeftMain,
    g: t.eyeLeftGlow,
    b: t.eyeRightDark,
    C: t.eyeRightMain,
    y: t.eyeRightGlow,
    H: t.hairTop,
    m: t.hairMid,
  };
  g.paintXY(
    4,
    -5,
    7,
    [
      'HHSHHHHSHH', // y=7 bangs hairline
      'SSSSSSSSSS', // y=6 forehead
      'SaaSSSSbbS', // y=5 dark upper lash / brow of big 2x3 eyes
      'SWASSSSWCS', // y=4 white sparkle + vibrant heterochromia iris!
      'SgASSSSyCS', // y=3 glowing pastel lower iris
      'BSSSmmSSSB'.replace('mm', 'MM'), // y=2 rosy blush + cute cat mouth
      'SSSSSSSSSS', // y=1 chin
      '.SSSSSSSS.', // y=0 rounded jawline
    ],
    faceLegend,
  );

  // 3D Sculpted Protruding Bangs & Cheek-Framing Hime Side Locks at z = +5!
  // Stepping bangs forward by 1 voxel creates rich MagicaVoxel corner AO right over the eyes.
  g.paintXY(
    5,
    -6,
    9,
    [
      '.HHHHHHHHHH.', // y=9 crown brow
      'HHHHHHHHHHHH', // y=8 upper bangs
      'HHH.HHHH.HHH', // y=7 jagged anime bangs tips
      'HH..H..H..HH', // y=6 wispy bangs strands
      'H..........H', // y=5 side framing locks
      'm..........m', // y=4
      'm..........m', // y=3
      'm..........m', // y=2
      'T..........T', // y=1 cheek-framing tips
    ],
    {
      H: t.hairTop,
      m: t.hairMid,
      T: t.hairTip,
    },
  );

  // ---- Archetype-Specific Headgear & Signature Silhouette ----
  if (t.archetype === 'neon_cat') {
    // Signature purple-blue cat ears (outer purple-blue, inner pale pink, white fluff at base)
    for (const dir of [-1, 1]) {
      const x0 = dir < 0 ? -5 : 2;
      const x1 = dir < 0 ? -3 : 4;
      const xMid = dir < 0 ? -4 : 3;
      const xTip = dir < 0 ? -5 : 4;
      // Ear base (y = 11, z = 0..2)
      g.box(x0, 11, -1, x1, 11, 2, t.hairTop);
      // Ear mid (y = 12, z = 0..2)
      g.box(x0, 12, 0, x1, 12, 2, t.hairTop);
      // Ear tip (y = 13..14, slightly outward)
      g.box(xTip, 13, 0, xMid, 13, 1, t.hairTop);
      g.set(xTip, 14, 1, t.hairMid);
      // Pale pink inner ear facing front (+Z) + white fluff base
      g.set(xMid, 12, 2, 0xffb3d1);
      g.set(xMid, 11, 2, 0xfff5f8);
      if (dir < 0) {
        g.set(x0 + 2, 11, 2, 0xffb3d1);
      } else {
        g.set(x0, 11, 2, 0xffb3d1);
      }
    }

    // Twin cute side hair buns (matching turnaround sheet!)
    g.box(-7, 7, -1, -7, 9, 1, t.hairTop);
    g.box(6, 7, -1, 6, 9, 1, t.hairTop);
    g.set(-7, 8, 0, t.hairMid);
    g.set(6, 8, 0, t.hairMid);

    // Signature Neon curling top Ahoge!
    g.set(0, 11, 2, t.hairTop);
    g.set(0, 12, 2, t.hairTop);
    g.set(1, 13, 2, t.hairMid);
    g.set(2, 13, 2, t.hairTip);
    g.set(2, 12, 2, t.hairTip);

    // Iconic 4-Point Star Hairclip (cyan-lavender-pink gradient, glowing so visible from 45-deg top-down!)
    g.set(3, 8, 5, 0x7dd3fc, true);
    g.set(3, 9, 5, 0xf0abfc, true);
    g.set(3, 7, 5, 0xf0abfc, true);
    g.set(2, 8, 5, 0xc084fc, true);
    g.set(4, 8, 5, 0x38bdf8, true);
    // Tiny top-visible star glint on hairclip crown
    g.set(3, 9, 4, 0xe879f9, true);
  } else if (t.archetype === 'crimson_imp') {
    // Curved obsidian-to-molten-ember demon horns + spiky flame hair tufts
    for (const dir of [-1, 1]) {
      const bx = dir < 0 ? -5 : 4;
      const ox = dir < 0 ? -6 : 5;
      g.box(bx, 10, 0, bx, 11, 2, 0x26171d);
      g.box(ox, 12, 1, ox, 13, 2, 0x451a03);
      g.set(ox, 14, 2, 0xf97316, true);
      g.set(bx, 14, 3, 0xfef08a, true);
    }
    // Spiky flame crest in center crown
    g.box(-2, 11, 1, 1, 11, 3, t.hairMid);
    g.box(-1, 12, 2, 0, 12, 3, t.hairTip);
    // Glowing forehead ember diamond
    g.set(-1, 8, 5, 0xfb923c, true);
    g.set(0, 8, 5, 0xfef08a, true);
  } else if (t.archetype === 'amber_witch') {
    // Iconic crooked pointed Voxel Witch Hat (sits neatly at y = 9..16 so face stays unobstructed)
    // Wide stepped hat brim (y = 9, x = -8..7, z = -7..6, trimmed corners)
    g.box(-8, 9, -6, 7, 9, 5, 0x1e2545);
    g.box(-6, 9, -7, 5, 9, 6, 0x1e2545);
    // Gold glowing trim dots around brim front
    g.set(-5, 9, 6, t.trim);
    g.set(4, 9, 6, t.trim);
    g.set(0, 9, 6, t.trim);
    // Gold ribbon band (y = 10)
    g.box(-5, 10, -5, 4, 10, 4, t.trim);
    g.set(-1, 10, 5, 0xfef08a, true);
    g.set(0, 10, 5, 0xfef08a, true);
    // Crooked conical crown stepping up and curving to the side/back
    g.box(-4, 11, -4, 3, 12, 3, 0x1e2545);
    g.box(-3, 13, -4, 2, 13, 2, 0x1e2545);
    g.box(-2, 14, -4, 2, 14, 1, 0x262f59);
    g.box(-1, 15, -5, 2, 15, 0, 0x262f59);
    g.box(1, 16, -5, 3, 16, -2, 0x262f59);
    // Dangling glowing star charm on crooked tip
    g.set(3, 15, -3, 0xfef08a, true);
  } else if (t.archetype === 'emerald_sage') {
    // Pointed elf ears sticking cleanly out sideways
    for (const dir of [-1, 1]) {
      const x1 = dir < 0 ? -7 : 6;
      const x2 = dir < 0 ? -8 : 7;
      g.box(x1, 4, 0, x1, 5, 1, t.skin);
      g.set(x2, 5, 0, t.skin);
      g.set(x2, 6, -1, t.skinShadow);
    }
    // Floating glowing Emerald Crystal Crown / Leaf Circlet
    g.box(-4, 11, -3, 3, 11, 3, 0x065f46);
    g.set(-3, 12, 3, 0x34d399, true);
    g.set(-1, 12, 4, 0x6ee7b7, true);
    g.set(0, 13, 4, 0xa7f3d0, true);
    g.set(0, 12, 4, 0x6ee7b7, true);
    g.set(2, 12, 3, 0x34d399, true);
    g.set(-4, 12, 0, 0x34d399, true);
    g.set(3, 12, 0, 0x34d399, true);
  }

  return g;
}

function buildBackHairGrid(t: ArchetypeTheme): VoxelGrid {
  const g = new VoxelGrid();
  if (t.archetype === 'neon_cat') {
    // Lush long wavy gradient back hair (blue-violet -> lavender -> pastel pink tips!)
    // Local y = 0 (bottom) .. 8 (top pivot at back of head)
    g.box(-6, 6, -1, 5, 8, 0, t.hairTop);
    g.box(-7, 3, -2, 6, 5, 0, t.hairMid);
    // Wavy flared lower curls with a small center V-arch so the fluffy cat tail peeks out cleanly!
    g.box(-7, 1, -2, -2, 2, 0, t.hairTip);
    g.box(1, 1, -2, 6, 2, 0, t.hairTip);
    g.box(-6, 0, -2, -3, 0, -1, t.hairTip);
    g.box(2, 0, -2, 5, 0, -1, t.hairTip);
    // Highlight curl ridges
    g.set(-5, 4, -2, t.hairTip);
    g.set(4, 4, -2, t.hairTip);
  } else if (t.archetype === 'crimson_imp') {
    // Spiky layered crimson flame hair back
    g.box(-6, 4, -1, 5, 7, 0, t.hairTop);
    g.box(-5, 2, -2, 4, 3, 0, t.hairMid);
    g.set(-4, 1, -2, t.hairTip);
    g.set(0, 1, -2, t.hairTip);
    g.set(3, 1, -2, t.hairTip);
  } else if (t.archetype === 'amber_witch') {
    // Cute honey-blonde bob hair with slight outward flip
    g.box(-6, 4, -1, 5, 7, 0, t.hairTop);
    g.box(-6, 2, -2, 5, 3, 0, t.hairMid);
    g.box(-7, 1, -2, 6, 1, -1, t.hairTip);
  } else {
    // Mint-teal flowing sage hair
    g.box(-6, 5, -1, 5, 7, 0, t.hairTop);
    g.box(-6, 2, -2, 5, 4, 0, t.hairMid);
    g.box(-5, 0, -2, 4, 1, -1, t.hairTip);
  }
  return g;
}

function buildTailSegmentGrid(segIdx: number, t: ArchetypeTheme): VoxelGrid {
  const g = new VoxelGrid();
  if (t.archetype === 'neon_cat') {
    // 3-segment fluffy blue-violet -> lilac -> pink-purple voxel cat tail!
    if (segIdx === 0) {
      g.box(-1, 0, -3, 0, 1, 0, t.hairTop);
    } else if (segIdx === 1) {
      g.box(-1, 0, -3, 1, 2, 0, t.hairMid);
    } else {
      g.box(-1, 0, -3, 1, 2, 0, t.hairTip);
      g.box(-1, 1, -4, 0, 2, -4, 0xf5c2ff);
    }
  } else {
    // Flowing voxel back-cape ribbon tail for Bot rivals (shorter, crisp cape flutter)
    if (segIdx === 0) {
      g.box(-2, 0, -2, 1, 0, 0, t.cloak);
    } else if (segIdx === 1) {
      g.box(-2, 0, -2, 1, 0, 0, t.cloakDark);
      g.set(-2, 0, -2, t.trim);
      g.set(1, 0, -2, t.trim);
    } else {
      g.box(-1, 0, -1, 0, 0, 0, t.trim);
    }
  }
  return g;
}

function buildStaffHead(
  t: ArchetypeTheme,
  solidMat: THREE.Material,
  emissiveMat: THREE.Material,
  crystalMat: THREE.MeshStandardMaterial,
): { group: THREE.Group; crystal: THREE.Mesh; crystalGlow: THREE.Mesh; tris: number } {
  const staffGroup = new THREE.Group();
  const shaftGrid = new VoxelGrid();

  // Slightly gnarled wooden voxel staff shaft (y = -8 .. +13 in micro-voxels, centered at grip y = 0)
  shaftGrid.box(0, -8, 0, 0, 11, 0, t.wood);
  // Subtle organic crook near top & pommel ring at bottom
  shaftGrid.set(1, 7, 0, t.wood);
  shaftGrid.set(0, -8, 0, t.metal);
  shaftGrid.set(0, 11, 0, t.metal);

  if (t.archetype === 'neon_cat') {
    // Silver Crescent Moon crest wrapping around the floating amethyst crystal!
    const moonRows = [
      '..MMM..',
      '.MM....',
      'MM.....',
      'MM.....',
      '.MM....',
      '..MMMM.',
    ];
    shaftGrid.paintXY(0, -3, 17, moonRows, { M: t.metal });
    // Small sparkling silver star tips on crescent horns
    shaftGrid.set(2, 17, 0, 0xffffff, true);
    shaftGrid.set(3, 12, 0, t.metal);
  } else if (t.archetype === 'crimson_imp') {
    // Obsidian Flame Brazier prongs cradling the molten ember core
    const brazierRows = [
      'M.....M',
      'MM...MM',
      '.MM.MM.',
      '..MMM..',
    ];
    shaftGrid.paintXY(0, -3, 16, brazierRows, { M: t.metal });
  } else if (t.archetype === 'amber_witch') {
    // Golden Solar Astrolabe diamond frame
    const sunRows = [
      '...M...',
      '.M...M.',
      'M.....M',
      '.M...M.',
      '...M...',
    ];
    shaftGrid.paintXY(0, -3, 17, sunRows, { M: t.metal });
  } else {
    // Silver-Birch Soul Lantern frame
    const lanternRows = [
      '..MMM..',
      '.M...M.',
      '.M...M.',
      '.M...M.',
      '..MMM..',
    ];
    shaftGrid.paintXY(0, -3, 17, lanternRows, { M: t.metal });
  }

  let tris = addCompiledPart(
    staffGroup,
    shaftGrid,
    STAFF_VOXEL_SIZE,
    [0.5, 0, 0.5],
    solidMat,
    emissiveMat,
    1.4,
  );

  // Floating glowing Voxel Crystal (uses dedicated staffCrystalMat so Wizard.ts cast/charge pulse works natively!)
  const crystalY = 14.5 * STAFF_VOXEL_SIZE;
  const crystalGeo = new THREE.OctahedronGeometry(0.115, 0);
  crystalGeo.scale(0.82, 1.32, 0.82);
  const crystal = new THREE.Mesh(crystalGeo, crystalMat);
  crystal.position.set(0.02, crystalY, 0);
  crystal.castShadow = false;
  staffGroup.add(crystal);
  tris += 8;

  // Soft additive bloom halo around the floating crystal
  const glowMat = new THREE.MeshBasicMaterial({
    color: t.crystal,
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const crystalGlow = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), glowMat);
  crystalGlow.position.copy(crystal.position);
  staffGroup.add(crystalGlow);
  tris += 8;

  return { group: staffGroup, crystal, crystalGlow, tris };
}

// ---------------------------------------------------------------------------
// Snappy Bouncy Voxel Chibi Animation Rig
// ---------------------------------------------------------------------------

interface VoxelRigRefs {
  bodyRoot: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  backHair: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  staff: THREE.Group;
  crystal: THREE.Mesh;
  crystalGlow: THREE.Mesh;
  tailSegs: THREE.Group[];
  castSlashMesh: THREE.Mesh;
  castSlashMat: THREE.MeshBasicMaterial;
  overheadHaloMesh: THREE.Mesh;
  overheadHaloMat: THREE.MeshBasicMaterial;
  isCatTail: boolean;
}

class VoxelWizardAnimRig implements IWizardAnimRig {
  private readonly r: VoxelRigRefs;
  private hairTrailX = 0;
  private hairTrailZ = 0;

  constructor(refs: VoxelRigRefs) {
    this.r = refs;
  }

  public update(input: WizardAnimInput): void {
    const { r } = this;
    const t = input.time;
    const dt = Math.min(0.05, Math.max(0.001, input.dt || 0.016));
    const moveFactor = THREE.MathUtils.clamp(input.moveSpeed / 8.0, 0, 1);

    // Subtle idle breathing + lively Nintendo/Crossy-Road hop-waddle on run!
    const hop = Math.abs(Math.sin(input.walkPhase)) * moveFactor;
    const stride = Math.sin(input.walkPhase) * moveFactor;
    const breath = Math.sin(t * 2.8) * 0.018 * (1 - moveFactor * 0.6);

    if (!input.alive) {
      // Comedic chibi flop
      const d = input.deathProgress;
      r.bodyRoot.position.y = 0;
      r.bodyRoot.rotation.set(0, 0, 0);
      r.bodyRoot.scale.set(1, 1, 1);
      r.legL.rotation.set(-d * 0.45, 0, d * 0.25);
      r.legR.rotation.set(-d * 0.35, 0, -d * 0.25);
      r.armL.rotation.set(-d * 0.7, 0, d * 0.55);
      r.armR.rotation.set(-d * 0.6, 0, -d * 0.45);
      r.head.rotation.set(d * 0.2, 0, d * 0.18);
      r.castSlashMesh.visible = false;
      r.overheadHaloMesh.visible = false;
      return;
    }

    // Energetic chibi hop + cheerful side-to-side waddle
    const overheadHop =
      input.castProgress > 0 && input.castStyle === 'overhead'
        ? Math.sin(input.castProgress * Math.PI) * 0.16
        : 0;
    r.bodyRoot.position.y = hop * 0.095 + overheadHop;
    r.bodyRoot.rotation.z = -stride * 0.085;
    r.bodyRoot.rotation.x = moveFactor * 0.09 + input.knockLocalZ * 0.16;

    // Gentle breathing squash & stretch
    const stretchY = 1 + breath + hop * 0.045;
    const squashXZ = 1 / Math.sqrt(stretchY);
    r.bodyRoot.scale.set(squashXZ, stretchY, squashXZ);

    // Snappy blocky chibi legs alternating kick
    r.legL.rotation.x = -stride * 0.72;
    r.legR.rotation.x = stride * 0.72;
    r.legL.rotation.z = moveFactor * 0.05;
    r.legR.rotation.z = -moveFactor * 0.05;

    // Torso twist & head counter-stabilize (keeps big cute face always readable!)
    let torsoRy = -stride * 0.12;
    let torsoRx = moveFactor * 0.06;
    let armLRx = stride * 0.62;
    let armLRz = 0.14 + moveFactor * 0.08;
    let armRRx = -0.26 - stride * 0.34;
    let armRRy = 0;
    let armRRz = -0.22;
    let staffRx = 0.22;
    let staffRz = 0.22;

    // Cast animations (sweep left->right vs dramatic overhead meteor/blizzard raise)
    r.castSlashMesh.visible = false;
    r.overheadHaloMesh.visible = false;

    if (input.castProgress > 0) {
      const p = input.castProgress;
      const pulse = input.castPulse;
      if (input.castStyle === 'overhead') {
        // Jump + raise BOTH arms skyward with glowing arcane halo!
        armRRx = -2.45 * pulse - 0.35 * (1 - pulse);
        armRRz = -0.18 - pulse * 0.25;
        armLRx = -2.15 * pulse;
        armLRz = 0.25 + pulse * 0.22;
        torsoRx = -pulse * 0.18;
        staffRx = 0.28 * (1 - pulse);

        r.overheadHaloMesh.visible = true;
        r.overheadHaloMesh.rotation.z = t * 5.2;
        const hs = 0.65 + pulse * 0.75;
        r.overheadHaloMesh.scale.setScalar(hs);
        r.overheadHaloMat.opacity = pulse * 0.82;
      } else {
        // Grand-mage left->right horizontal staff sweep
        const sweep =
          p < 0.28
            ? Math.sin((p / 0.28) * (Math.PI * 0.5)) * 0.85
            : Math.cos(((p - 0.28) / 0.72) * Math.PI) * 1.15 - 0.3;
        armRRx = -0.65 - pulse * 0.65;
        armRRy = sweep;
        armRRz = -0.18 - pulse * 0.25;
        staffRx = 0.55 + pulse * 0.45;
        staffRz = -sweep * 0.22;
        torsoRy += sweep * 0.42;

        // Crisp glowing arc slash during the active swing window
        if (p > 0.22 && p < 0.82) {
          const slashAlpha = Math.sin(((p - 0.22) / 0.6) * Math.PI);
          r.castSlashMesh.visible = true;
          r.castSlashMesh.rotation.y = -sweep * 0.6;
          r.castSlashMat.opacity = slashAlpha * 0.78;
        }
      }
    } else if (input.chargeProgress > 0.02) {
      // Bot wind-up telegraph: pull staff slightly back & glow bright
      armRRx = -0.55 - input.chargeProgress * 0.5;
      armRRz = -0.22;
    }

    // Startled hit recoil
    if (input.hitPulse > 0.01) {
      armLRz += input.hitPulse * 0.42;
      armRRz -= input.hitPulse * 0.28;
      torsoRx -= input.hitPulse * 0.18;
    }

    r.torso.rotation.set(torsoRx, torsoRy, 0);
    r.armL.rotation.set(armLRx, 0, armLRz);
    r.armR.rotation.set(armRRx, armRRy, armRRz);
    r.staff.rotation.set(staffRx, 0, staffRz);

    // Expressive chibi head: gentle curiosity bob + counter-yaw so face looks forward
    r.head.rotation.set(
      -torsoRx * 0.55 + Math.sin(t * 2.1) * 0.025,
      -torsoRy * 0.52,
      stride * 0.065 + Math.sin(t * 1.6) * 0.02,
    );

    // Smoothly damped bouncy back hair inertia
    const targetHairX = THREE.MathUtils.clamp(
      moveFactor * 0.28 + Math.max(0, input.moveLocalZ) * 0.18 + hop * 0.15,
      -0.08,
      0.52,
    );
    const targetHairZ = THREE.MathUtils.clamp(-input.moveLocalX * 0.22, -0.25, 0.25);
    const blend = Math.min(1, dt * 11);
    this.hairTrailX = THREE.MathUtils.lerp(this.hairTrailX, targetHairX, blend);
    this.hairTrailZ = THREE.MathUtils.lerp(this.hairTrailZ, targetHairZ, blend);
    r.backHair.rotation.set(
      this.hairTrailX + Math.sin(t * 3.4) * 0.04,
      0,
      this.hairTrailZ + stride * 0.06,
    );

    // Articulated 3-segment fluffy cat tail (happy S-wave wag!) or flowing bot capelet
    for (let i = 0; i < r.tailSegs.length; i++) {
      const seg = r.tailSegs[i];
      if (r.isCatTail) {
        const gain = 1 + i * 0.25;
        const idleYaw = Math.sin(t * 2.8 - i * 0.72) * 0.19 * gain;
        const runYaw = Math.sin(input.walkPhase - i * 0.65) * 0.32 * gain;
        const yaw = THREE.MathUtils.lerp(idleYaw, runYaw, moveFactor);
        const basePitch = i === 0 ? 0.34 : i === 1 ? 0.28 : 0.22;
        const bouncePitch = Math.cos(t * 2.2 - i * 0.5) * 0.06 + hop * 0.14;
        seg.rotation.set(basePitch + bouncePitch, yaw, yaw * 0.2);
      } else {
        const flutter = Math.sin(t * 4.5 + i * 0.9) * (0.06 + moveFactor * 0.16);
        seg.rotation.set(-0.22 + moveFactor * 0.32 + flutter, 0, stride * 0.1);
      }
    }

    // Floating rotating staff crystal
    r.crystal.rotation.y = t * 2.4 + input.castPulse * 4.0;
    const crystalBob = Math.sin(t * 3.8) * 0.025;
    r.crystal.position.y = 14.5 * STAFF_VOXEL_SIZE + crystalBob;
    r.crystalGlow.position.y = r.crystal.position.y;
    const glowScale = 1 + input.castPulse * 0.65 + input.chargeProgress * 0.55;
    r.crystalGlow.scale.setScalar(glowScale);
  }
}

// ---------------------------------------------------------------------------
// Public Entry Point
// ---------------------------------------------------------------------------

export function buildVoxelWizardModel(
  archetype: VoxelWizardArchetype,
  paletteOverride?: WizardColorPalette,
): VoxelWizardModelHandle {
  const baseTheme = THEMES[archetype];
  const theme: ArchetypeTheme =
    paletteOverride && archetype !== 'neon_cat'
      ? {
          ...baseTheme,
          crystal: paletteOverride.crystal ?? baseTheme.crystal,
        }
      : baseTheme;

  const root = new THREE.Group();
  const bodyRoot = new THREE.Group();
  root.add(bodyRoot);

  // Single shared solid vertex-color material (registered in flashMaterials for hit/burn/invuln/death!)
  const solidMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.06,
  });
  // Emissive HDR vertex-color material for glowing star clips, eyes & rune accents (selective bloom!)
  const emissiveMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    toneMapped: false,
  });
  // Dedicated staff crystal material driven directly by Wizard.ts cast/charge glow!
  const crystalMat = new THREE.MeshStandardMaterial({
    color: theme.crystal,
    emissive: theme.crystal,
    emissiveIntensity: 1.2,
    roughness: 0.18,
    metalness: 0.12,
  });

  let totalTris = 0;

  // 1. Legs (hip pivot at y = 4.5 * V so boots touch y = 0.000 exactly)
  const hipY = 4.5 * VOXEL_SIZE;
  const legGrid = buildLegGrid(theme);

  const legL = new THREE.Group();
  legL.position.set(1.85 * VOXEL_SIZE, hipY, 0);
  bodyRoot.add(legL);
  totalTris += addCompiledPart(legL, legGrid, VOXEL_SIZE, [0.5, 4.5, 0.5], solidMat, emissiveMat);

  const legR = new THREE.Group();
  legR.position.set(-1.85 * VOXEL_SIZE, hipY, 0);
  bodyRoot.add(legR);
  totalTris += addCompiledPart(legR, legGrid, VOXEL_SIZE, [0.5, 4.5, 0.5], solidMat, emissiveMat);

  // 2. Torso & Cloak (pivoted at hipY)
  const torso = new THREE.Group();
  torso.position.set(0, hipY, 0);
  bodyRoot.add(torso);
  totalTris += addCompiledPart(
    torso,
    buildTorsoGrid(theme),
    VOXEL_SIZE,
    [0, 0, 0],
    solidMat,
    emissiveMat,
  );

  // 3. Articulated 3-Segment Cat Tail / Flowing Capelet attached to lower back of torso
  const tailSegs: THREE.Group[] = [];
  let tailParent: THREE.Object3D = torso;
  for (let i = 0; i < 3; i++) {
    const seg = new THREE.Group();
    if (i === 0) {
      seg.position.set(0, 1.8 * VOXEL_SIZE, -3.5 * VOXEL_SIZE);
    } else {
      seg.position.set(0, 0.4 * VOXEL_SIZE, -2.6 * VOXEL_SIZE);
    }
    tailParent.add(seg);
    totalTris += addCompiledPart(
      seg,
      buildTailSegmentGrid(i, theme),
      VOXEL_SIZE,
      [0, 0.5, 0],
      solidMat,
      emissiveMat,
    );
    tailSegs.push(seg);
    tailParent = seg;
  }

  // 4. Arms (shoulder pivots on +/- X sides of torso)
  const shoulderY = 5.4 * VOXEL_SIZE;
  const armGrid = buildArmGrid(theme);

  const armL = new THREE.Group();
  armL.position.set(5.15 * VOXEL_SIZE, shoulderY, 0);
  torso.add(armL);
  totalTris += addCompiledPart(armL, armGrid, VOXEL_SIZE, [0, 4.2, 0], solidMat, emissiveMat);

  const armR = new THREE.Group();
  armR.position.set(-5.15 * VOXEL_SIZE, shoulderY, 0);
  torso.add(armR);
  totalTris += addCompiledPart(armR, armGrid, VOXEL_SIZE, [0, 4.2, 0], solidMat, emissiveMat);

  // 5. Voxel Magic Staff mounted cleanly outside the chibi head silhouette so crest & crystal shine!
  const builtStaff = buildStaffHead(theme, solidMat, emissiveMat, crystalMat);
  builtStaff.group.position.set(-0.18, -2.4 * VOXEL_SIZE, 0.22);
  builtStaff.group.rotation.set(0.22, 0, 0.22);
  armR.add(builtStaff.group);
  totalTris += builtStaff.tris;

  // 6. Giant 2-Head-Tall Expressive Chibi Head (pivoted at neck y = 6.3 * V inside torso)
  const head = new THREE.Group();
  head.position.set(0, 6.2 * VOXEL_SIZE, 0);
  torso.add(head);
  totalTris += addCompiledPart(
    head,
    buildHeadGrid(theme),
    VOXEL_SIZE,
    [0, 0, 0],
    solidMat,
    emissiveMat,
  );

  // 7. Articulated Wavy Back Hair attached to back of head
  const backHair = new THREE.Group();
  backHair.position.set(0, 7.6 * VOXEL_SIZE, -4.8 * VOXEL_SIZE);
  head.add(backHair);
  totalTris += addCompiledPart(
    backHair,
    buildBackHairGrid(theme),
    VOXEL_SIZE,
    [0, 8, 0],
    solidMat,
    emissiveMat,
  );

  // 8. Crisp Cast VFX Accents (Horizontal Sweep Slash + Overhead Arcane Halo)
  const castSlashMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(theme.crystal).multiplyScalar(1.6),
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const castSlashGeo = new THREE.RingGeometry(0.62, 0.92, 16, 1, -Math.PI * 0.35, Math.PI * 0.7);
  castSlashGeo.rotateX(-Math.PI / 2);
  const castSlashMesh = new THREE.Mesh(castSlashGeo, castSlashMat);
  castSlashMesh.position.set(0, 0.95, 0.35);
  castSlashMesh.visible = false;
  torso.add(castSlashMesh);

  const overheadHaloMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(theme.crystal).multiplyScalar(1.7),
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const overheadHaloGeo = new THREE.RingGeometry(0.42, 0.56, 6);
  overheadHaloGeo.rotateX(-Math.PI / 2);
  const overheadHaloMesh = new THREE.Mesh(overheadHaloGeo, overheadHaloMat);
  overheadHaloMesh.position.set(0, 2.32, 0);
  overheadHaloMesh.visible = false;
  bodyRoot.add(overheadHaloMesh);

  const rig = new VoxelWizardAnimRig({
    bodyRoot,
    torso,
    head,
    backHair,
    legL,
    legR,
    armL,
    armR,
    staff: builtStaff.group,
    crystal: builtStaff.crystal,
    crystalGlow: builtStaff.crystalGlow,
    tailSegs,
    castSlashMesh,
    castSlashMat,
    overheadHaloMesh,
    overheadHaloMat,
    isCatTail: theme.archetype === 'neon_cat',
  });

  // Apply clean neutral rest pose immediately
  rig.update({
    dt: 0,
    time: 0,
    alive: true,
    moveSpeed: 0,
    moveLocalX: 0,
    moveLocalZ: 0,
    walkPhase: 0,
    castProgress: 0,
    castStyle: 'sweep',
    castPulse: 0,
    chargeProgress: 0,
    hitPulse: 0,
    knockLocalX: 0,
    knockLocalZ: 0,
    deathProgress: 0,
  });

  return {
    group: root,
    flashMaterials: [solidMat],
    baseMaterialColors: [solidMat.color.clone()],
    staffGroup: builtStaff.group,
    staffCrystalMat: crystalMat,
    animParts: rig,
    triangleCount: totalTris,
  };
}
