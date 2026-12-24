import * as THREE from 'three';
import {
  createVoxelFaceController,
  type FaceExpression,
  type VoxelFaceController,
} from './VoxelFaceTexture.ts';
import { VoxelGrid } from './VoxelMeshBuilder.ts';
import type {
  WizardAnimInput,
  WizardColorPalette,
  WizardFactionRole,
} from './WizardModelBuilder.ts';

/**
 * 2-Head-Tall Voxel Chibi character builder for the 4 playable Medieval Warlock AI-Girls:
 * - 'neon_cat'      (Gemini 娘):   Purple-blue cat ears, curling ahoge, 4-point star hairclip,
 *                                  heterochromia eyes, blue-to-pink wavy hair, starry cloak,
 *                                  3-seg fluffy cat tail, crescent-moon amethyst staff.
 * - 'deepseek_chan' (DeepSeek 娘): Weathered navy navigator witch hat, whale-fin ears,
 *                                  leather single shoulder pauldron, quilted tabard,
 *                                  split whale tail, driftwood harbor-lantern staff.
 * - 'claude_chan'   (Claude 娘):   Espresso/terracotta scholar hat, oatmeal monastic cowl,
 *                                  stitched leather baldric, hip grimoire, cascading ginger hair,
 *                                  antique brass sunburst wheel staff.
 * - 'gpt_chan'      (GPT 娘):      Silver-circlet white archmage hat pierced by dragon horns,
 *                                  fluted silver-steel pauldrons, armored tassets, pearl dragon wings,
 *                                  scaled dragon tail, silver hexagonal rune-cage staff.
 *
 * Space contract: +Y up, feet strictly at y = 0, character faces +Z.
 */

export type VoxelWizardArchetype = 'neon_cat' | 'deepseek_chan' | 'claude_chan' | 'gpt_chan';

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

const VOXEL_SIZE = 0.086;
const STAFF_VOXEL_SIZE = 0.064;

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
  deepseek_chan: {
    archetype: 'deepseek_chan',
    skin: 0xffe5d8,
    skinShadow: 0xf4c8b8,
    blush: 0xffa6be,
    mouth: 0xe88ca2,
    hairTop: 0x3b66b8,
    hairMid: 0x5187d1,
    hairTip: 0x84cae8,
    eyeLeftDark: 0x1b3a7a,
    eyeLeftMain: 0x2f78e6,
    eyeLeftGlow: 0x7ce3ff,
    eyeRightDark: 0x1b3a7a,
    eyeRightMain: 0x2f78e6,
    eyeRightGlow: 0x7ce3ff,
    cloak: 0x1f294a,
    cloakDark: 0x151c33,
    trim: 0xc89f5d,
    dress: 0xeae3d2,
    corset: 0x5c3a24,
    stockingA: 0xd9d2c2,
    stockingB: 0xbdb39f,
    boot: 0x3d281a,
    wood: 0x6b4a31,
    metal: 0xc89f5d,
    crystal: 0x7cf2ff,
    emissiveAccent: 0x5bc5f2,
  },
  claude_chan: {
    archetype: 'claude_chan',
    skin: 0xffe7dc,
    skinShadow: 0xf4c9b8,
    blush: 0xffa898,
    mouth: 0xd97c6c,
    hairTop: 0xd96b2b,
    hairMid: 0xe37d3b,
    hairTip: 0xf0a05e,
    eyeLeftDark: 0x4a2312,
    eyeLeftMain: 0xc96d1f,
    eyeLeftGlow: 0xf4b956,
    eyeRightDark: 0x4a2312,
    eyeRightMain: 0xc96d1f,
    eyeRightGlow: 0xf4b956,
    cloak: 0x2a221e,
    cloakDark: 0x1c1613,
    trim: 0xd6a556,
    dress: 0xeae0cc,
    corset: 0x4e3120,
    stockingA: 0xcbbfa9,
    stockingB: 0xa6967f,
    boot: 0x52301c,
    wood: 0x4b2e1f,
    metal: 0xd6a254,
    crystal: 0xffb84d,
    emissiveAccent: 0xff9442,
  },
  gpt_chan: {
    archetype: 'gpt_chan',
    skin: 0xffece4,
    skinShadow: 0xf0d2c8,
    blush: 0xffb4c8,
    mouth: 0xd68ea2,
    hairTop: 0xfaf9fe,
    hairMid: 0xeceaf7,
    hairTip: 0xcbc5e6,
    eyeLeftDark: 0x5d4b9e,
    eyeLeftMain: 0x9580e0,
    eyeLeftGlow: 0xcfc4ff,
    eyeRightDark: 0x5d4b9e,
    eyeRightMain: 0x9580e0,
    eyeRightGlow: 0xcfc4ff,
    cloak: 0xefeff6,
    cloakDark: 0x6f6a96,
    trim: 0x9ea0b8,
    dress: 0xe9e7f4,
    corset: 0x6f6a96,
    stockingA: 0xd5d4e6,
    stockingB: 0x8a8da8,
    boot: 0x635e82,
    wood: 0x8a8da8,
    metal: 0xc8cade,
    crystal: 0xa8e0ff,
    emissiveAccent: 0x9ea8ff,
  },
};

export function resolveVoxelArchetype(
  wizardId: string,
  role: WizardFactionRole,
  _palette?: WizardColorPalette,
): VoxelWizardArchetype {
  const lower = wizardId.toLowerCase();
  if (lower.includes('deepseek')) return 'deepseek_chan';
  if (lower.includes('claude')) return 'claude_chan';
  if (lower.includes('gpt')) return 'gpt_chan';
  if (role === 'player' || role === 'turnaround' || lower.includes('neon') || lower.includes('gemini')) {
    return 'neon_cat';
  }
  return 'deepseek_chan';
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
  // Slightly taller striped stockings / medieval leg wraps (y = 2..5) for graceful 2.5-head chibi proportions
  g.box(-1, 2, -1, 1, 2, 1, t.stockingA);
  g.box(-1, 3, -1, 1, 3, 1, t.stockingB);
  g.box(-1, 4, -1, 1, 4, 1, t.stockingA);
  g.box(-1, 5, -1, 1, 5, 1, t.stockingB);
  return g;
}

function buildTorsoGrid(t: ArchetypeTheme): VoxelGrid {
  const g = new VoxelGrid();
  // Inner dress & pleated skirt (y = 0..2, x = -3..2, z = -2..2)
  g.box(-3, 0, -2, 2, 2, 2, t.dress);
  // Subtle pleated skirt highlight trim along bottom hem
  for (let x = -3; x <= 2; x += 2) {
    g.set(x, 0, 2, t.trim);
  }
  // Corset / tunic mid-torso (y = 3..4)
  g.box(-3, 3, -2, 2, 4, 2, t.corset);
  // Corset lacing detail pixels on front
  g.set(-1, 3, 2, t.dress);
  g.set(0, 3, 2, t.dress);
  g.set(-1, 4, 2, t.trim);
  g.set(0, 4, 2, t.trim);

  // Upper chest (y = 5..6)
  g.box(-3, 5, -2, 2, 6, 2, t.dress);

  // Flared witch cloak wrapping sides & back (open in front to reveal corset/tunic)
  // Lower cloak flare (y = 0..2)
  g.box(-5, 0, -4, -3, 2, 1, t.cloak);
  g.box(2, 0, -4, 4, 2, 1, t.cloak);
  g.box(-4, 0, -4, 3, 2, -2, t.cloak);
  // Mid cloak sides & back (y = 3..5)
  g.box(-4, 3, -3, -3, 5, 1, t.cloak);
  g.box(2, 3, -3, 3, 5, 1, t.cloak);
  g.box(-4, 3, -3, 3, 5, -2, t.cloak);
  // Upper cloak mantle / capelet across shoulders (y = 6..7)
  g.box(-5, 6, -3, 4, 7, 2, t.cloak);
  // Front collar notch showing neck skin
  g.clearBox(-1, 7, 1, 0, 7, 2);
  g.box(-1, 7, -1, 0, 7, 0, t.skin);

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
  g.set(0, 4, -3, t.emissiveAccent, true);
  g.set(-2, 5, -3, t.trim);
  g.set(2, 5, -3, t.trim);

  // Glowing 4-point star brooch & ribbon at chest collar (y = 6, z = 2..3)
  g.set(-2, 6, 2, t.cloakDark);
  g.set(1, 6, 2, t.cloakDark);
  g.set(-1, 6, 3, t.emissiveAccent, true);
  g.set(0, 6, 3, t.emissiveAccent, true);

  // Archetype-specific torso details, aprons, grimoires & armor
  if (t.archetype === 'neon_cat') {
    g.box(-4, 3, 1, -4, 4, 2, 0x6d422c); // mini grimoire
    g.set(-4, 3, 2, t.trim);
    g.set(3, 3, 2, 0xc084fc, true); // glowing mana potion vial!
  } else if (t.archetype === 'deepseek_chan') {
    // Medieval Tide-Navigator Warlock: quilted navy heraldic tabard, brown-leather adventurer belt,
    // stitched leather single shoulder pauldron, rolled scroll tube & glowing cyan mana flask!
    g.box(-2, 0, 2, 1, 3, 2, 0x263c6b); // quilted navy medieval tabard over cream linen tunic
    g.set(-2, 0, 2, t.trim);
    g.set(1, 0, 2, t.trim);
    // Medieval woven whale crest + glowing cyan spout on tabard
    g.set(-1, 1, 3, 0x84cae8);
    g.set(0, 1, 3, 0x84cae8);
    g.set(0, 2, 3, 0x7ce3ff, true);
    // Wide studded brown-leather adventurer waist belt + brass buckle
    g.box(-3, 3, 2, 2, 4, 2, 0x5c3a24);
    g.set(-1, 3, 3, 0xc89f5d);
    g.set(0, 3, 3, 0xc89f5d);
    // Single weathered leather shoulder pauldron (left shoulder) + diagonal chest strap
    g.box(2, 6, -2, 5, 7, 2, 0x6b4a31);
    g.set(4, 7, 1, 0xc89f5d); // brass pauldron stud
    g.set(1, 6, 2, 0x5c3a24);
    g.set(0, 5, 2, 0x5c3a24);
    g.set(-1, 4, 2, 0x5c3a24);
    // Hip adventurer gear: rolled leather scroll case (-X) & glowing cyan sea-mana flask (+X)
    g.box(-4, 3, 0, -4, 4, 2, 0x6b4a31);
    g.set(-4, 4, 2, 0xeae3d2); // parchment roll tip
    g.set(3, 3, 2, 0x7cf2ff, true); // glowing cyan potion flask
  } else if (t.archetype === 'claude_chan') {
    // Medieval Sun-Abbey Archmage: unbleached oatmeal-wool monastic hooded shoulder cowl,
    // quilted rust-terracotta surcoat, cross-body leather scribe baldric & chained iron-clasped Grimoire!
    g.box(-5, 6, -3, 4, 7, 2, 0xeae0cc); // oatmeal-wool monastic shoulder mantle
    g.clearBox(-1, 7, 1, 0, 7, 2);
    g.box(-1, 7, -1, 0, 7, 0, t.skin);
    // Woven terracotta & gold tapestry borders along mantle edge
    for (let x = -5; x <= 4; x++) {
      g.set(x, 6, -3, x % 2 === 0 ? 0xcc5828 : t.trim);
    }
    g.set(-4, 6, 2, 0xcc5828);
    g.set(3, 6, 2, 0xcc5828);
    // Wrought-brass radial sunburst cloak clasp at collar
    g.set(-1, 6, 3, 0xffb84d, true);
    g.set(0, 6, 3, 0xff9442, true);
    // Quilted rust-terracotta medieval surcoat front & dark espresso under-robe panels
    g.box(-2, 0, 2, 1, 4, 2, 0xb84e24);
    g.set(-2, 0, 2, t.trim);
    g.set(1, 0, 2, t.trim);
    // Heavy stitched leather scribe belt + diagonal cross-body baldric strap
    g.box(-3, 3, 2, 2, 4, 2, 0x4e3120);
    g.set(-1, 3, 3, t.trim);
    g.set(-2, 5, 2, 0x4e3120);
    g.set(0, 4, 2, 0x4e3120);
    // Sleek medieval scribe scroll case & brass inkwell at hip (main Grimoire is held open in hand!)
    g.box(3, 3, 0, 4, 4, 2, 0x4e3120);
    g.set(4, 4, 2, 0xeae0cc); // tucked parchment scroll
    g.set(4, 3, 2, 0xff9442, true); // sun-seal clasp
    g.set(-4, 3, 2, 0xc89f5d); // brass inkwell / scroll clasp
  } else if (t.archetype === 'gpt_chan') {
    // Medieval Silver-Order Dragon Battlemage: fluted polished silver-steel shoulder pauldrons,
    // medieval heraldic white/slate surcoat, studded knight-mage belt with armor tassets.
    // Fluted silver-steel pauldrons & gorget across shoulders
    g.box(-5, 6, -2, -3, 7, 2, 0xc8cade);
    g.box(2, 6, -2, 4, 7, 2, 0xc8cade);
    g.set(-5, 7, 0, 0x8a8da8); // fluted armor ridge
    g.set(4, 7, 0, 0x8a8da8);
    g.box(-2, 6, 1, 1, 6, 2, 0x8a8da8); // steel gorget collar
    g.set(-1, 6, 3, 0xa8e0ff, true); // glowing silver-blue sigil clasp
    g.set(0, 6, 3, 0xa8e0ff, true);
    // Heraldic slate-lavender border & metal-trimmed waist tassets (护裙甲)
    g.box(-3, 3, 2, 2, 4, 2, 0x6f6a96); // studded knight-mage belt
    g.set(-1, 3, 3, 0xc8cade);
    g.set(0, 3, 3, 0xc8cade);
    g.box(-3, 0, 2, -2, 2, 2, 0x8f8ca8); // left armored tasset plate
    g.box(1, 0, 2, 2, 2, 2, 0x8f8ca8); // right armored tasset plate
    g.box(-1, 0, 2, 0, 2, 2, 0xefeff6); // center white heraldic tabard
    // Hanging silver reliquary orb at hip
    g.set(-4, 3, 2, 0xa8e0ff, true);
  }

  return g;
}

function buildArmGrid(t: ArchetypeTheme, holdsStaff = false): VoxelGrid {
  const g = new VoxelGrid();
  // Cute chibi skin hand at bottom (y = 0)
  g.box(-1, 0, -1, 0, 0, 0, t.skin);
  if (holdsStaff) {
    // Extended forward gripping fingers wrapping cleanly around the magic staff shaft
    g.box(-1, 0, 1, 0, 0, 1, t.skin);
  }
  // Lace cuff rim (y = 1)
  g.box(-1, 1, -1, 0, 1, 0, t.dress);
  // Longer medieval bell sleeve (y = 2..6) for clean cast reach & zero hat/face clipping!
  g.box(-1, 2, -1, 0, 2, 0, t.trim);
  g.box(-1, 3, -1, 0, 6, 0, t.cloak);
  return g;
}

function buildHeadGrid(t: ArchetypeTheme): VoxelGrid {
  const g = new VoxelGrid();

  // Base 12x10x10 chibi head block (x = -6..5, y = 0..9, z = -5..4)
  // Keep core skin volume completely flush to y = 0 so the cheek/jawline corners never recess into holes
  g.box(-5, 0, -4, 4, 8, 4, t.skin);

  // Hair cap covering top, back, and sides of head with vertical color gradient
  // Top crown (y = 8..9)
  g.box(-6, 8, -5, 5, 9, 4, t.hairTop);
  // Slightly inset crown cap for crisp rounded voxel head top (y = 10)
  g.box(-5, 10, -4, 4, 10, 3, t.hairTop);

  // Back of head hair shell (z = -5)
  g.box(-6, 5, -5, 5, 8, -5, t.hairTop);
  g.box(-6, 2, -5, 5, 4, -5, t.hairMid);
  g.box(-6, 0, -5, 5, 1, -5, t.hairTip);

  // Side hair walls (x = -6 and x = +5) — full z = -4..4 depth down to y = 0 so z = +5 side locks stay 100% backed
  for (const sx of [-6, 5]) {
    g.box(sx, 5, -4, sx, 8, 4, t.hairTop);
    g.box(sx, 2, -4, sx, 4, 4, t.hairMid);
    g.box(sx, 0, -4, sx, 1, 4, t.hairTip);
  }

  // Clean flush skin canvas at z = 4 (pixelated 40x31 2D anime facial features & dynamic expressions
  // are overlaid flush in front of this plane and behind the 3D bangs at z = 5!).
  g.paintXY(
    4,
    -5,
    7,
    [
      'HHSHHHHSHH', // y=7 bangs hairline
      'SSSSSSSSSS', // y=6 forehead
      'SSSSSSSSSS', // y=5 upper face
      'SSSSSSSSSS', // y=4 mid face
      'SSSSSSSSSS', // y=3 lower eye zone
      'SSSSSSSSSS', // y=2 cheeks
      'SSSSSSSSSS', // y=1 chin
      'SSSSSSSSSS', // y=0 flush jawline
    ],
    {
      S: t.skin,
      H: t.hairTop,
    },
  );

  // 3D Sculpted Protruding Bangs & Cheek-Framing Hime Side Locks at z = +5!
  // Stepping bangs forward by 1 voxel creates rich MagicaVoxel corner AO right over the eyes,
  // while extending side locks cleanly to y = 0 avoids any overhanging shelf seam at the cheeks.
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
      'T..........T', // y=0 jawline hime tips
    ],
    {
      H: t.hairTop,
      m: t.hairMid,
      T: t.hairTip,
    },
  );

  // Helper to sculpt a grand sweeping medieval fantasy witch hat (20-voxel wide brim, tall crooked crown y=9..19)
  const paintGrandWitchHat = (
    brimMain: number,
    crownDark: number,
    bandColor: number,
    leanDir: 1 | -1,
    tipGlowColor: number,
  ): void => {
    // Sweeping wide medieval brim (x = -10..9, z = -9..8 at y = 9) with sculpted upturned outer curls
    g.box(-10, 9, -6, 9, 9, 5, brimMain);
    g.box(-9, 9, -8, 8, 9, 7, brimMain);
    g.box(-7, 9, -9, 6, 9, 8, brimMain);
    // Gentle medieval brim curl at outer wings (y = 10)
    g.box(-10, 10, -2, -9, 10, 1, brimMain);
    g.box(8, 10, -2, 9, 10, 1, brimMain);
    // Softly sloped inner brim collar
    g.box(-6, 10, -6, 5, 10, 5, brimMain);
    // Wide hatband wrapping lower crown (y = 10..11)
    g.box(-6, 10, -5, 5, 11, 4, bandColor);
    g.box(-5, 10, -6, 4, 11, 5, bandColor);

    // Tall crooked medieval pointed witch crown (y = 12..19) sweeping dramatically back & sideways!
    g.box(-5, 12, -5, 4, 13, 4, brimMain);
    g.box(-4, 14, -5, 3, 14, 3, brimMain);
    g.box(-3, 15, -6, 2, 15, 2, crownDark);
    if (leanDir > 0) {
      g.box(-2, 16, -6, 2, 16, 0, crownDark);
      g.box(-1, 17, -7, 3, 17, -2, crownDark);
      g.box(1, 18, -8, 4, 18, -4, crownDark);
      g.box(2, 19, -9, 5, 19, -6, crownDark);
      g.set(5, 18, -7, tipGlowColor, true);
      g.box(3, 19, -9, 3, 19, -6, bandColor);
    } else {
      g.box(-3, 16, -6, 1, 16, 0, crownDark);
      g.box(-4, 17, -7, 0, 17, -2, crownDark);
      g.box(-5, 18, -8, -2, 18, -4, crownDark);
      g.box(-6, 19, -9, -3, 19, -6, crownDark);
      g.set(-6, 18, -7, tipGlowColor, true);
      g.box(-4, 19, -9, -4, 19, -6, bandColor);
    }
  };

  // ---- Archetype-Specific Grand Medieval Witch Hats & Signature Silhouette ----
  if (t.archetype === 'neon_cat') {
    // Grand starry midnight-indigo medieval witch hat with lilac ribbon band & twin cat ears poking cleanly out!
    paintGrandWitchHat(0x493779, 0x2e2253, 0xb183ff, 1, 0xf0abfc);
    // Golden celestial trim stars along the grand wide brim
    for (const bx of [-8, -4, 0, 4, 7]) g.set(bx, 9, 7, t.trim);
    g.set(-10, 10, 0, t.trim);
    g.set(9, 10, 0, t.trim);
    g.set(-6, 9, -8, t.trim);
    g.set(5, 9, -8, t.trim);
    // Glowing 4-point Gemini Star brooch pinned right on the front hatband!
    g.set(-1, 11, 5, 0x7dd3fc, true);
    g.set(0, 11, 5, 0xf0abfc, true);
    g.set(0, 12, 5, 0xc084fc, true);
    g.set(-1, 10, 5, 0x38bdf8, true);

    // Signature plush purple-blue & rose-pink Cat Ears poking boldly UP & OUT through the witch hat!
    for (const dir of [-1, 1]) {
      const x0 = dir < 0 ? -7 : 4;
      const x1 = dir < 0 ? -5 : 6;
      const xMid = dir < 0 ? -6 : 5;
      const xTip = dir < 0 ? -7 : 6;
      // Solid plush cat ears piercing cleanly through front-sides of the wide witch hat (y = 10..14, z = 1..4)
      g.box(x0, 10, 1, x1, 12, 4, t.hairTop);
      g.box(xTip, 13, 1, xMid, 13, 4, t.hairTop);
      g.box(xTip, 14, 2, xTip, 14, 3, t.hairMid);
      // Warm rose-pink inner ear clearly visible from front (+Z)!
      g.set(xMid, 11, 4, 0xf48fb1);
      g.set(xMid, 12, 4, 0xf9b4cf);
    }

    // Twin cute side hair buns peeking right below the wide witch hat brim
    g.box(-7, 6, -1, -7, 8, 1, t.hairTop);
    g.box(6, 6, -1, 6, 8, 1, t.hairTop);
    g.set(-7, 7, 0, t.hairMid);
    g.set(6, 7, 0, t.hairMid);

    // Cute curling purple-pink Ahoge peeking playfully out from the front brim!
    g.set(0, 10, 6, t.hairTop);
    g.set(1, 11, 6, t.hairMid);
    g.set(1, 12, 6, t.hairTip);
    g.set(0, 12, 6, t.hairTip);

    // Iconic 4-Point Star Hairclip on front bangs below the brim
    g.set(4, 7, 5, 0x7dd3fc, true);
    g.set(4, 8, 5, 0xf0abfc, true);
    g.set(3, 7, 5, 0xc084fc, true);
  } else if (t.archetype === 'deepseek_chan') {
    // Grand weathered deep-navy navigator medieval witch hat with braided rope band, brass buckle & gull feather!
    paintGrandWitchHat(0x135073, 0x10304e, 0xb18a55, 1, 0x7ce3ff);
    // Brass nautical stitch accents along the wide sweeping brim
    for (const bx of [-7, -3, 1, 5]) g.set(bx, 9, 7, t.trim);
    g.set(-10, 10, 0, t.trim);
    g.set(9, 10, 0, t.trim);
    // Brass astrolabe buckle + glowing cyan sea-glass charm + tall tucked gull feather
    g.box(-1, 10, 5, 0, 11, 5, 0xc89f5d);
    g.set(4, 11, 5, 0x7ce3ff, true);
    g.box(5, 11, 3, 6, 13, 4, 0xeae3d2);
    g.set(6, 14, 3, 0xd8f0ff);

    // Signature large arched blue Ahoge poking out near front-left of wide hat brim!
    g.set(-4, 10, 6, t.hairTop);
    g.set(-5, 11, 6, t.hairMid);
    g.set(-5, 12, 6, t.hairTip);
    g.set(-4, 12, 6, t.hairTip);

    // Iconic Horizontal Whale Pectoral Fin Ears extending cleanly below the grand hat brim!
    for (const dir of [-1, 1]) {
      const innerX = dir < 0 ? -7 : 6;
      const midX = dir < 0 ? -8 : 7;
      const tipX = dir < 0 ? -10 : 9;
      g.box(innerX, 6, -1, innerX, 7, 1, 0x334168);
      g.box(midX, 6, -2, tipX, 6, 1, 0x334168);
      g.box(tipX, 5, -2, tipX, 6, 0, 0x334168);
      g.box(innerX, 5, -1, midX, 5, 1, 0xdce4f0);
    }
    // Tiny brass ring charm on left whale fin
    g.set(6, 7, 2, 0xc89f5d);
  } else if (t.archetype === 'claude_chan') {
    // Grand medieval espresso felted-wool Sun-Abbey archmage hat with sweeping warm terracotta underside lining!
    paintGrandWitchHat(0x713627, 0x49221d, 0xb57636, -1, 0xf2b45a);
    // Rich warm rust-terracotta woven brim underside visible cleanly beneath the wide sweeping brim!
    g.box(-8, 8, 5, 7, 8, 6, 0xc75a2d);
    g.box(-9, 8, -5, -8, 8, 5, 0xc75a2d);
    g.box(7, 8, -5, 8, 8, 5, 0xc75a2d);
    g.set(-9, 9, 5, t.trim);
    g.set(8, 9, 5, t.trim);
    // Antique brass belt buckle + glowing gilded Sun-Seal medallion + tucked parchment scroll with red wax seal!
    g.box(-1, 10, 5, 0, 11, 5, 0xd6a556);
    g.set(4, 11, 5, 0xf2b45a, true);
    g.set(4, 12, 5, 0xde6d32, true);
    g.box(5, 10, 3, 6, 11, 4, 0xeae0cc); // rolled parchment scroll
    g.set(6, 10, 4, 0xb84e24); // red-orange wax seal
  } else if (t.archetype === 'gpt_chan') {
    // Grand regal white-felt Silver-Order archmage hat reinforced with forged silver filigree brow-circlet!
    paintGrandWitchHat(0xefeff6, 0xd0cee4, 0x9ea0b8, 1, 0xa8e0ff);
    // Slate-lavender heraldic trim studs along the sweeping wide brim
    for (const bx of [-7, -3, 1, 5]) g.set(bx, 9, 7, 0x6f6a96);
    g.set(-10, 10, 0, 0x6f6a96);
    g.set(9, 10, 0, 0x6f6a96);
    // Forged silver filigree crown crest at front hatband
    g.set(-2, 12, 5, 0xc8cade);
    g.set(0, 12, 5, 0xa8e0ff, true);
    g.set(2, 12, 5, 0xc8cade);

    // Tall Curved Ribbed Ivory-White Dragon Horns piercing dramatically up & out through the grand hat!
    for (const dir of [-1, 1]) {
      const bx = dir < 0 ? -6 : 5;
      const ox = dir < 0 ? -7 : 6;
      const tipX = dir < 0 ? -6 : 5;
      g.box(bx, 10, 2, bx, 12, 4, 0xf0eef8);
      g.set(bx, 11, 4, 0xb9b2d4);
      g.box(ox, 13, 2, ox, 14, 4, 0xf0eef8);
      g.set(ox, 14, 4, 0xb9b2d4);
      g.box(tipX, 15, 2, tipX, 16, 3, 0xfaf9fe);
      g.set(tipX, 17, 1, 0xcbc5e6);
    }

    // Slender pointed dragon/elf ears sticking cleanly out sideways below the grand brim
    for (const dir of [-1, 1]) {
      const x1 = dir < 0 ? -7 : 6;
      const x2 = dir < 0 ? -9 : 8;
      g.box(x1, 4, 0, x1, 5, 1, t.skin);
      g.box(x2, 5, -1, x1, 5, 0, t.skin);
      g.set(x2, 6, -1, t.skinShadow);
    }
    // Silver rune ear-cuff on left ear
    g.set(5, 6, 4, 0xc8cade);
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
  } else if (t.archetype === 'deepseek_chan') {
    // Lush ocean-wave blue -> azure -> cyan long hair with center arch for whale tail
    g.box(-6, 6, -1, 5, 8, 0, t.hairTop);
    g.box(-7, 3, -2, 6, 5, 0, t.hairMid);
    g.box(-7, 1, -2, -2, 2, 0, t.hairTip);
    g.box(1, 1, -2, 6, 2, 0, t.hairTip);
    g.box(-6, 0, -2, -3, 0, -1, t.hairTip);
    g.box(2, 0, -2, 5, 0, -1, t.hairTip);
    g.set(-5, 4, -2, 0x84cae8);
    g.set(4, 4, -2, 0x84cae8);
  } else if (t.archetype === 'claude_chan') {
    // Extra-long silky terracotta-ginger scholar hair cascading smoothly down her back
    g.box(-6, 6, -1, 5, 8, 0, t.hairTop);
    g.box(-6, 3, -2, 5, 5, 0, t.hairMid);
    g.box(-6, 0, -2, 5, 2, 0, t.hairTip);
    g.box(-5, -1, -2, 4, -1, -1, t.hairTip);
  } else if (t.archetype === 'gpt_chan') {
    // Ethereal porcelain snow-white -> lavender long wavy hair parted softly for dragon wings/tail
    g.box(-6, 6, -1, 5, 8, 0, t.hairTop);
    g.box(-7, 3, -2, 6, 5, 0, t.hairMid);
    g.box(-7, 1, -2, -2, 2, 0, t.hairTip);
    g.box(1, 1, -2, 6, 2, 0, t.hairTip);
    g.box(-6, 0, -2, -3, 0, -1, t.hairTip);
    g.box(2, 0, -2, 5, 0, -1, t.hairTip);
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
  } else if (t.archetype === 'deepseek_chan') {
    // Iconic big plump deep-ocean Whale Tail with pale pleated belly & broad 3D split flukes!
    if (segIdx === 0) {
      // Chunky muscular whale tail root (4x3x5) with bright cobalt-blue outer skin & pale underside
      g.box(-2, 0, -4, 1, 2, 0, 0x2e5fb8);
      g.box(-1, 0, -4, 0, 0, 0, 0xd8f0ff);
      g.box(-2, 1, -3, -2, 1, -1, 0x4b87e0);
      g.box(1, 1, -3, 1, 1, -1, 0x4b87e0);
    } else if (segIdx === 1) {
      // Smooth tapering mid-tail (3x3x5) with glossy dorsal sheen & white whale underbelly
      g.box(-1, 0, -4, 1, 2, 0, 0x356cc9);
      g.box(-1, 0, -4, 1, 0, -1, 0xd8f0ff);
      g.box(0, 2, -3, 0, 2, -1, 0x5aa0f0);
    } else {
      // Broad, 2-voxel-thick sculpted split whale flukes (signature DeepSeek whale silhouette!)
      g.box(-1, 0, -2, 1, 2, 0, 0x356cc9);
      g.box(-1, 0, -1, 1, 0, 0, 0xd8f0ff);
      // Left fluke lobe (-X)
      g.box(-3, 0, -4, -1, 1, -1, 0x2e5fb8);
      g.box(-5, 0, -5, -3, 1, -2, 0x3b76d4);
      g.box(-6, 1, -6, -5, 1, -4, 0x5aa0f0);
      g.box(-4, 0, -4, -2, 0, -2, 0xd8f0ff);
      g.set(-6, 1, -5, 0x7ce3ff, true);
      // Right fluke lobe (+X)
      g.box(1, 0, -4, 3, 1, -1, 0x2e5fb8);
      g.box(3, 0, -5, 5, 1, -2, 0x3b76d4);
      g.box(5, 1, -6, 6, 1, -4, 0x5aa0f0);
      g.box(2, 0, -4, 4, 0, -2, 0xd8f0ff);
      g.set(6, 1, -5, 0x7ce3ff, true);
    }
  } else if (t.archetype === 'gpt_chan') {
    // Long sweeping scaled porcelain-white Dragon Tail with high-contrast slate-amethyst dorsal spines
    // and sleek tapered spaded dragon tail arrowhead!
    if (segIdx === 0) {
      // Muscular dragon tail base (3x2x5) with segmented ventral plates & tall dorsal spines
      g.box(-1, 0, -4, 1, 1, 0, 0xf2f0fa);
      g.box(0, 1, -4, 0, 1, 0, 0xcbc5e6);
      g.set(0, 0, -2, 0x9b94bd);
      g.set(0, 0, -4, 0x9b94bd);
      g.set(0, 2, -1, 0x6f6a96);
      g.set(0, 2, -3, 0x6f6a96);
    } else if (segIdx === 1) {
      // Sleek tapering mid-tail (2x2x5) with lateral scale bands & crystalline dorsal ridge spines
      g.box(-1, 0, -4, 0, 1, 0, 0xf2f0fa);
      g.set(-1, 0, -2, 0x8e88b0);
      g.set(0, 0, -4, 0x8e88b0);
      g.set(0, 2, -1, 0x6f6a96);
      g.set(-1, 2, -3, 0x6f6a96);
      g.set(0, 2, -3, 0xa8e0ff, true);
    } else {
      // Sleek diamond/spade dragon tail arrowhead (1-voxel thin fin blades + raised white bone spine)
      g.box(-1, 0, -2, 0, 1, 0, 0xeceaf7);
      g.set(0, 2, -1, 0x6f6a96);
      // Tapered razor spade fin along y = 0
      g.box(-2, 0, -3, 1, 0, -2, 0x7a73a6);
      g.box(-3, 0, -4, 2, 0, -4, 0x6f6a96);
      g.box(-2, 0, -5, 1, 0, -5, 0x7a73a6);
      g.box(-1, 0, -6, 0, 0, -6, 0x9ea8ff, true);
      g.set(-1, 0, -7, 0xa8e0ff, true);
      g.set(0, 0, -7, 0xa8e0ff, true);
      // Raised porcelain central spine & crest
      g.box(-1, 1, -5, 0, 1, -2, 0xf5f4fc);
      g.set(0, 2, -3, 0x6f6a96);
      g.set(-1, 2, -4, 0xa8e0ff, true);
    }
  }
  return g;
}

function buildStaffHead(
  t: ArchetypeTheme,
  solidMat: THREE.Material,
  emissiveMat: THREE.Material,
  crystalMat: THREE.MeshStandardMaterial,
): {
  group: THREE.Group;
  crystal: THREE.Mesh;
  crystalGlow: THREE.Mesh;
  crystalBaseY: number;
  isGrimoire: boolean;
  tris: number;
} {
  const staffGroup = new THREE.Group();
  const shaftGrid = new VoxelGrid();

  // Specialized Open Illuminated Medieval Grimoire for Claude 娘 (replaces staff!)
  if (t.archetype === 'claude_chan') {
    // Central stitched dark-espresso leather book spine resting cleanly on palm (y = 0)
    shaftGrid.box(-1, 0, -4, 1, 0, 4, 0x3b251b);
    // Brass spine binding bands
    shaftGrid.box(-1, 0, -3, 1, 0, -3, 0xd6a254);
    shaftGrid.box(-1, 0, 0, 1, 0, 0, 0xd6a254);
    shaftGrid.box(-1, 0, 3, 1, 0, 3, 0xd6a254);
    // Left & Right opened leather cover boards flaring into a classic V-spread (y = 1..2)
    shaftGrid.box(-3, 1, -4, -2, 1, 4, 0x3b251b);
    shaftGrid.box(2, 1, -4, 3, 1, 4, 0x3b251b);
    shaftGrid.box(-6, 2, -4, -4, 2, 4, 0x4b2e1f);
    shaftGrid.box(4, 2, -4, 6, 2, 4, 0x4b2e1f);
    // Antique brass corner clasps on both open cover boards
    for (const sx of [-6, 6]) {
      shaftGrid.set(sx, 2, -4, 0xd6a254);
      shaftGrid.set(sx, 2, 4, 0xd6a254);
    }
    // Thick open ivory parchment page blocks sitting cleanly inside covers (y = 1..3)
    shaftGrid.box(-1, 1, -3, 1, 1, 3, 0xeae0cc);
    shaftGrid.box(-3, 2, -3, -2, 2, 3, 0xf5ebd6);
    shaftGrid.box(2, 2, -3, 3, 2, 3, 0xf5ebd6);
    shaftGrid.box(-5, 3, -3, -4, 3, 3, 0xfaf2e1);
    shaftGrid.box(4, 3, -3, 5, 3, 3, 0xfaf2e1);
    // Illuminated medieval calligraphy lines & glowing amber Sun-Seal glyphs across the open pages!
    shaftGrid.set(-4, 3, -2, 0x4b2e1f);
    shaftGrid.set(-4, 3, 0, 0x4b2e1f);
    shaftGrid.set(-4, 3, 2, 0x4b2e1f);
    shaftGrid.set(-3, 2, -1, 0xff9442, true);
    shaftGrid.set(-2, 2, 1, 0xffb84d, true);
    shaftGrid.set(4, 3, -2, 0x4b2e1f);
    shaftGrid.set(4, 3, 1, 0x4b2e1f);
    shaftGrid.set(3, 2, -1, 0xffb84d, true);
    shaftGrid.set(2, 2, 0, 0xff9442, true);
    shaftGrid.set(3, 2, 2, 0xcc5828);
    // Hanging terracotta silk bookmark ribbon + gold tassel below the spine
    shaftGrid.box(0, -3, 4, 0, -1, 4, 0xcc5828);
    shaftGrid.set(0, -3, 4, 0xd6a254);

    let tris = addCompiledPart(
      staffGroup,
      shaftGrid,
      STAFF_VOXEL_SIZE,
      [0.5, 0, 0.5],
      solidMat,
      emissiveMat,
      1.5,
    );

    // Floating glowing golden Sun-Crystal levitating right above the open Grimoire pages!
    const crystalBaseY = 7.4 * STAFF_VOXEL_SIZE;
    const crystalGeo = new THREE.OctahedronGeometry(0.105, 0);
    crystalGeo.scale(0.92, 1.25, 0.92);
    const crystal = new THREE.Mesh(crystalGeo, crystalMat);
    crystal.position.set(0, crystalBaseY, 0);
    crystal.castShadow = false;
    staffGroup.add(crystal);
    tris += 8;

    const glowMat = new THREE.MeshBasicMaterial({
      color: t.crystal,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const crystalGlow = new THREE.Mesh(new THREE.OctahedronGeometry(0.17, 0), glowMat);
    crystalGlow.position.copy(crystal.position);
    staffGroup.add(crystalGlow);
    tris += 8;

    return { group: staffGroup, crystal, crystalGlow, crystalBaseY, isGrimoire: true, tris };
  }

  // Taller grand-mage voxel staff shaft (y = -8 .. +15 in micro-voxels, centered at hand grip y = 0)
  shaftGrid.box(0, -8, 0, 0, 15, 0, t.wood);
  // Leather grip wrap flanking the hand palm (y = -1 and y = +1)
  shaftGrid.set(0, -1, 0, t.corset);
  shaftGrid.set(0, 1, 0, t.corset);
  // Subtle organic crook near top & metal pommel/ferrule rings
  shaftGrid.set(1, 10, 0, t.wood);
  shaftGrid.set(0, -8, 0, t.metal);
  shaftGrid.set(0, 15, 0, t.metal);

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
    shaftGrid.paintXY(0, -3, 21, moonRows, { M: t.metal });
    // Small sparkling silver star tips on crescent horns
    shaftGrid.set(2, 21, 0, 0xffffff, true);
    shaftGrid.set(3, 16, 0, t.metal);
  } else if (t.archetype === 'deepseek_chan') {
    // Gnarled driftwood shepherd's crook curling over a hanging antique brass lantern!
    const crookRows = [
      '..WWWW.',
      '.WW..WW',
      'WW....W',
      'W..MM..',
      '..M..M.',
      '..M..M.',
      '...MM..',
    ];
    shaftGrid.paintXY(0, -3, 22, crookRows, { W: t.wood, M: t.metal });
  } else if (t.archetype === 'gpt_chan') {
    // Brushed silver-platinum OpenAI interlaced hexagonal knot crest!
    const knotRows = [
      '..SSS..',
      '.SM.MS.',
      'SM...MS',
      'S.....S',
      'SM...MS',
      '.SM.MS.',
      '..SSS..',
    ];
    shaftGrid.paintXY(0, -3, 22, knotRows, { S: 0xf0eff8, M: 0x8d89a8 });
    shaftGrid.set(0, 22, 0, 0xa8e0ff, true);
    shaftGrid.set(-3, 19, 0, 0xa8e0ff, true);
    shaftGrid.set(3, 19, 0, 0xa8e0ff, true);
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
  const crystalBaseY = 18.5 * STAFF_VOXEL_SIZE;
  const crystalGeo = new THREE.OctahedronGeometry(0.115, 0);
  crystalGeo.scale(0.82, 1.32, 0.82);
  const crystal = new THREE.Mesh(crystalGeo, crystalMat);
  crystal.position.set(0.02, crystalBaseY, 0);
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

  return { group: staffGroup, crystal, crystalGlow, crystalBaseY, isGrimoire: false, tris };
}

// ---------------------------------------------------------------------------
// Snappy Bouncy Voxel Chibi Animation Rig
// ---------------------------------------------------------------------------

type TailAnimMode = 'cat' | 'whale' | 'dragon' | 'none';

interface VoxelRigRefs {
  archetype: VoxelWizardArchetype;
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
  crystalBaseY: number;
  isGrimoire: boolean;
  wings: THREE.Group[];
  tailSegs: THREE.Group[];
  castSlashMesh: THREE.Mesh;
  castSlashMat: THREE.MeshBasicMaterial;
  tailMode: TailAnimMode;
  faceCtrl: VoxelFaceController | null;
  blinkPhaseOffset: number;
}

class VoxelWizardAnimRig implements IWizardAnimRig {
  private readonly r: VoxelRigRefs;
  private hairTrailX = 0;
  private hairTrailZ = 0;
  // Pre-allocated wrist solver scratch objects (zero per-frame heap allocations!)
  private readonly tmpArmQuat = new THREE.Quaternion();
  private readonly tmpStaffTargetEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  private readonly tmpStaffTargetQuat = new THREE.Quaternion();

  constructor(refs: VoxelRigRefs) {
    this.r = refs;
  }

  /**
   * Solves the local wrist quaternion on `staff` (child of `armR`) so the gripped staff shaft
   * cleanly tracks a desired torso-space orientation without ever flopping over or detaching.
   */
  private applyStaffWristTarget(targetRx: number, targetRy: number, targetRz: number): void {
    this.tmpArmQuat.setFromEuler(this.r.armR.rotation);
    this.tmpStaffTargetEuler.set(targetRx, targetRy, targetRz, 'XYZ');
    this.tmpStaffTargetQuat.setFromEuler(this.tmpStaffTargetEuler);
    this.r.staff.quaternion.copy(this.tmpArmQuat).invert().multiply(this.tmpStaffTargetQuat);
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

    // Shoulder hinges fold into the back on impact and open on the cast downbeat.
    if (r.wings.length) {
      const victory = input.victoryTime;
      const spread = victory === undefined
        ? Math.max(input.castPulse, input.chargeProgress * 0.7)
        : Math.min(1, victory / 0.42);
      const fold = input.alive ? input.hitPulse * 0.32 + moveFactor * 0.12 : input.deathProgress * 0.64;
      const flutter = Math.sin(t * 3.2 + stride) * 0.065;
      const sweep = 0.53 - spread * 0.32 + fold + flutter;
      const lift = -0.06 + spread * 0.31 - fold * 0.62 + flutter;
      r.wings[0].rotation.set(0.1, sweep, lift, 'YXZ');
      r.wings[1].rotation.set(0.1, -sweep, -lift, 'YXZ');
    }

    if (!input.alive) {
      // Comedic chibi flop + dizzy KO face!
      r.faceCtrl?.setExpression('dead', false);
      const d = input.deathProgress;
      r.bodyRoot.position.y = 0;
      r.bodyRoot.rotation.set(0, 0, 0);
      r.bodyRoot.scale.set(1, 1, 1);
      r.legL.rotation.set(-d * 0.45, 0, d * 0.25);
      r.legR.rotation.set(-d * 0.35, 0, -d * 0.25);
      r.armL.rotation.set(-d * 0.7, 0, d * 0.55);
      r.armR.rotation.set(-d * 0.6, 0, -0.44 - d * 0.35);
      this.applyStaffWristTarget(0.14 + d * 0.45, 0, 0.22 + d * 0.25);
      r.head.rotation.set(d * 0.2, 0, d * 0.18);
      r.castSlashMesh.visible = false;
      return;
    }

    // Signature per-character Victory Celebration Pose & Animation!
    if (input.victoryTime !== undefined && input.victoryTime >= 0) {
      r.faceCtrl?.setExpression('victory', false);
      const vt = input.victoryTime;
      const intro = Math.min(1, vt / 0.42);
      const ease = 1 - Math.pow(1 - intro, 3);
      r.castSlashMesh.visible = false;

      let bodyY = 0;
      let bodyRx = 0;
      let bodyRz = 0;
      let stretchY = 1;
      let torsoRx = 0;
      let torsoRy = 0;
      let headRx = 0;
      let headRy = 0;
      let headRz = 0;
      let legLRx = 0;
      let legRRx = 0;
      let armLRx = 0;
      let armLRz = 0.2;
      let armRRx = -0.34;
      let armRRy = 0;
      let armRRz = -0.44;
      let staffTargetRx = 0.14;
      let staffTargetRy = 0;
      let staffTargetRz = 0.22;

      if (r.archetype === 'neon_cat') {
        // Gemini 娘: Energetic starry hop + Crescent Staff held skyward + joyful left-hand wave!
        const hopPhase = Math.sin(vt * 5.2);
        const hopAmp = Math.abs(hopPhase);
        bodyY = hopAmp * 0.17 * ease;
        stretchY = 1 + (hopAmp - 0.35) * 0.08 * ease;
        bodyRz = Math.sin(vt * 2.6) * 0.06 * ease;
        legLRx = -hopPhase * 0.3 * ease;
        legRRx = hopPhase * 0.3 * ease;
        torsoRy = Math.sin(vt * 2.6) * 0.14 * ease;
        torsoRx = -0.05 * ease;
        headRx = -0.07 * ease;
        headRy = -torsoRy * 0.4;
        headRz = Math.sin(vt * 3.4) * 0.14 * ease;
        armRRx = THREE.MathUtils.lerp(-0.34, -2.14, ease);
        armRRz = THREE.MathUtils.lerp(-0.52, -0.96, ease);
        staffTargetRx = THREE.MathUtils.lerp(0.16, 0.08, ease);
        staffTargetRz = THREE.MathUtils.lerp(0.28, 0.18 + Math.sin(vt * 5.2) * 0.07, ease);
        armLRx = -2.16 * ease;
        armLRz = (0.9 + Math.sin(vt * 7.6) * 0.16) * ease;
      } else if (r.archetype === 'deepseek_chan') {
        // DeepSeek 娘: Confident navigator beacon salute + lantern staff raised high + proud 3/4 stance!
        const tide = Math.sin(vt * 2.8);
        bodyY = (0.03 + Math.abs(tide) * 0.05) * ease;
        stretchY = 1 + tide * 0.025 * ease;
        torsoRy = -0.26 * ease;
        torsoRx = -0.04 * ease;
        headRy = 0.26 * ease;
        headRx = (-0.04 + Math.sin(vt * 2.8) * 0.04) * ease;
        headRz = -0.07 * ease;
        legLRx = -0.14 * ease;
        legRRx = 0.14 * ease;
        armRRx = THREE.MathUtils.lerp(-0.34, -1.92, ease);
        armRRz = THREE.MathUtils.lerp(-0.52, -0.8, ease);
        staffTargetRx = THREE.MathUtils.lerp(0.16, 0.18, ease);
        staffTargetRz = THREE.MathUtils.lerp(0.28, 0.22 + tide * 0.05, ease);
        // Left hand raised in a cool navigator hat-brim salute
        armLRx = -1.78 * ease;
        armLRz = (0.44 + Math.sin(vt * 3.1) * 0.08) * ease;
      } else if (r.archetype === 'claude_chan') {
        // Claude 娘: Grimoire Presentation! Cradles open glowing Sun-Abbey Grimoire forward in right hand
        // while left hand gracefully weaves golden runes / turns pages above the illuminated script!
        const bow = vt < 0.85 ? Math.sin((vt / 0.85) * Math.PI) * 0.16 : 0;
        const floatWave = Math.sin(vt * 2.6);
        bodyY = (0.04 + floatWave * 0.035) * ease;
        stretchY = 1 + floatWave * 0.02 * ease;
        torsoRx = (bow - 0.02) * ease;
        torsoRy = (0.14 + Math.sin(vt * 1.8) * 0.06) * ease;
        headRx = (bow * 0.4 - 0.03) * ease;
        headRy = -0.12 * ease;
        headRz = (0.08 + Math.sin(vt * 2.4) * 0.04) * ease;
        // Right arm presents open illuminated Grimoire proudly forward-right toward camera!
        armRRx = THREE.MathUtils.lerp(-0.78, -1.32, ease);
        armRRz = THREE.MathUtils.lerp(-0.44, -0.26, ease);
        staffTargetRx = THREE.MathUtils.lerp(0.28, 0.56, ease);
        staffTargetRy = THREE.MathUtils.lerp(-0.22, -0.32, ease);
        staffTargetRz = THREE.MathUtils.lerp(0.14, 0.08 + floatWave * 0.05, ease);
        // Left hand hovers gracefully above the glowing open pages conducting sun runes!
        armLRx = (-1.28 + Math.sin(vt * 3.4) * 0.14) * ease;
        armLRz = (-0.34 + Math.cos(vt * 3.4) * 0.08) * ease;
      } else {
        // GPT 娘: Regal dragon-wing levitation + Silver Hex-Halberd thrust skyward + dominant arm flare!
        const hover = Math.sin(vt * 3.2);
        bodyY = (0.24 + hover * 0.075) * ease;
        stretchY = 1 + hover * 0.025 * ease;
        torsoRx = -0.1 * ease;
        torsoRy = 0.16 * ease;
        headRy = -0.16 * ease;
        headRx = (0.08 + hover * 0.03) * ease;
        headRz = -0.04 * ease;
        legLRx = (0.24 + hover * 0.06) * ease;
        legRRx = (-0.1 + hover * 0.05) * ease;
        armRRx = THREE.MathUtils.lerp(-0.34, -2.4, ease);
        armRRz = THREE.MathUtils.lerp(-0.52, -0.88, ease);
        staffTargetRx = THREE.MathUtils.lerp(0.16, 0.07, ease);
        staffTargetRz = THREE.MathUtils.lerp(0.28, 0.18, ease);
        armLRx = -0.58 * ease;
        armLRz = (0.86 + hover * 0.08) * ease;
      }

      const squashXZ = 1 / Math.sqrt(Math.max(0.85, stretchY));
      r.bodyRoot.position.y = bodyY;
      r.bodyRoot.rotation.set(bodyRx, 0, bodyRz);
      r.bodyRoot.scale.set(squashXZ, stretchY, squashXZ);
      r.legL.rotation.set(legLRx, 0, 0.06 * ease);
      r.legR.rotation.set(legRRx, 0, -0.06 * ease);
      r.torso.rotation.set(torsoRx, torsoRy, 0);
      r.head.rotation.set(headRx, headRy, headRz);
      r.armL.rotation.set(armLRx, 0, armLRz);
      r.armR.rotation.set(armRRx, armRRy, armRRz);
      this.applyStaffWristTarget(staffTargetRx, staffTargetRy, staffTargetRz);

      // Lively celebratory hair & tail motion
      r.backHair.rotation.set(
        (0.12 + Math.sin(vt * 4.2) * 0.08) * ease,
        0,
        Math.sin(vt * 3.1) * 0.08 * ease,
      );
      for (let i = 0; i < r.tailSegs.length; i++) {
        const seg = r.tailSegs[i];
        const gain = 1 + i * 0.25;
        if (r.tailMode === 'cat') {
          const baseYaw = i === 0 ? -0.22 : i === 1 ? -0.18 : -0.14;
          const wag = Math.sin(vt * 7.6 - i * 0.72) * 0.34 * gain;
          const basePitch = (i === 0 ? 0.44 : i === 1 ? 0.36 : 0.28) + Math.cos(vt * 5.2 - i * 0.5) * 0.08;
          seg.rotation.set(basePitch, baseYaw + wag, wag * 0.22);
        } else if (r.tailMode === 'whale') {
          const baseYaw = i === 0 ? -0.44 : i === 1 ? -0.34 : -0.24;
          const sway = Math.sin(vt * 4.4 - i * 0.75) * 0.24 * gain;
          const basePitch = (i === 0 ? 0.3 : i === 1 ? 0.38 : 0.42) + Math.cos(vt * 3.6 - i * 0.5) * 0.08;
          seg.rotation.set(basePitch, baseYaw + sway, sway * 0.16);
        } else if (r.tailMode === 'dragon') {
          const baseYaw = i === 0 ? -0.46 : i === 1 ? -0.36 : -0.22;
          const swish = Math.sin(vt * 4.8 - i * 0.7) * 0.26 * gain;
          const basePitch = (i === 0 ? 0.2 : i === 1 ? 0.34 : 0.42) + Math.cos(vt * 3.4 - i * 0.5) * 0.07;
          seg.rotation.set(basePitch, baseYaw + swish, swish * 0.18);
        }
      }

      r.crystal.rotation.y = vt * 5.2;
      const crystalBob = Math.sin(vt * 5.5) * 0.036;
      r.crystal.position.y = r.crystalBaseY + crystalBob + (r.isGrimoire ? 0.06 : 0);
      r.crystalGlow.position.y = r.crystal.position.y;
      r.crystalGlow.scale.setScalar(1.42 + Math.sin(vt * 6.0) * 0.22);
      return;
    }

    // Drive dynamic smooth anime facial expression (hurt / cast / idle + natural periodic blink)
    if (r.faceCtrl) {
      const knockStrength = Math.hypot(input.knockLocalX, input.knockLocalZ);
      let expr: FaceExpression = 'idle';
      if (input.hitPulse > 0.06 || knockStrength > 0.35) {
        expr = 'hurt';
      } else if (input.castProgress > 0 || input.chargeProgress > 0.08) {
        expr = 'cast';
      }
      const blinkCycle = (t + r.blinkPhaseOffset) % 3.9;
      const isBlinking = expr === 'idle' && blinkCycle > 3.76;
      r.faceCtrl.setExpression(expr, isBlinking);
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
    // Staff wielders hold staff wide enough to clear grand 20-voxel witch hats; Claude cradles her open Grimoire!
    let torsoRy = -stride * 0.12;
    let torsoRx = moveFactor * 0.06;
    let armLRx = stride * 0.62;
    let armLRz = 0.16 + moveFactor * 0.08;
    let armRRx = r.isGrimoire ? -0.78 - stride * 0.16 : -0.34 - stride * 0.24;
    let armRRy = 0;
    let armRRz = r.isGrimoire ? -0.46 : -0.52;
    let staffTargetRx = r.isGrimoire ? 0.28 + stride * 0.05 : 0.16 + stride * 0.08;
    let staffTargetRy = r.isGrimoire ? -0.22 : 0;
    let staffTargetRz = r.isGrimoire ? 0.14 : 0.28;

    // Cast animations (sweep left->right vs dramatic overhead meteor/blizzard raise)
    r.castSlashMesh.visible = false;

    if (input.castProgress > 0) {
      const p = input.castProgress;
      const pulse = input.castPulse;
      if (input.castStyle === 'overhead') {
        if (r.isGrimoire) {
          // Claude 娘 raises her open Grimoire skyward while channeling golden runes with her left hand!
          armRRx = THREE.MathUtils.lerp(-0.78, -1.95, pulse);
          armRRz = THREE.MathUtils.lerp(-0.46, -0.54, pulse);
          armLRx = -1.85 * pulse;
          armLRz = -0.15 + pulse * 0.25;
          torsoRx = -pulse * 0.14;
          staffTargetRx = 0.34;
          staffTargetRy = -0.18;
          staffTargetRz = 0.08;
        } else {
          // Jump + raise BOTH arms skyward while wrist solver keeps staff pointing STRAIGHT UPWARD!
          armRRx = THREE.MathUtils.lerp(-0.34, -2.35, pulse);
          armRRz = THREE.MathUtils.lerp(-0.52, -0.84, pulse);
          armLRx = -2.15 * pulse;
          armLRz = 0.28 + pulse * 0.32;
          torsoRx = -pulse * 0.16;
          staffTargetRx = THREE.MathUtils.lerp(0.16, 0.08, pulse);
          staffTargetRy = 0;
          staffTargetRz = THREE.MathUtils.lerp(0.28, 0.18, pulse);
        }
      } else {
        // Grand-mage forward horizontal arc sweep (arm reaches forward so weapon never clips face/hat!)
        const sweep =
          p < 0.28
            ? Math.sin((p / 0.28) * (Math.PI * 0.5)) * 0.7
            : Math.cos(((p - 0.28) / 0.72) * Math.PI) * 0.85 - 0.15;
        if (r.isGrimoire) {
          armRRx = -0.95 - pulse * 0.45;
          armRRy = sweep * 0.52;
          armRRz = -0.46 - pulse * 0.22;
          staffTargetRx = 0.48 + pulse * 0.34;
          staffTargetRy = -0.22 + sweep * 0.5;
          staffTargetRz = 0.12 - sweep * 0.16;
          armLRx = -0.9 * pulse;
          armLRz = -0.22 * pulse;
        } else {
          armRRx = -0.34 - pulse * 0.92;
          armRRy = sweep * 0.65;
          armRRz = -0.52 - pulse * 0.34;
          staffTargetRx = 0.16 + pulse * 0.88;
          staffTargetRy = sweep * 0.65;
          staffTargetRz = 0.28 + pulse * 0.18 - sweep * 0.22;
        }
        torsoRy += sweep * 0.38;

        // Crisp glowing arc slash during the active swing window
        if (p > 0.22 && p < 0.82) {
          const slashAlpha = Math.sin(((p - 0.22) / 0.6) * Math.PI);
          r.castSlashMesh.visible = true;
          r.castSlashMesh.rotation.y = -sweep * 0.6;
          r.castSlashMat.opacity = slashAlpha * 0.78;
        }
      }
    } else if (input.chargeProgress > 0.02) {
      // Bot wind-up telegraph: pull weapon slightly back/up & glow bright
      const cp = input.chargeProgress;
      if (r.isGrimoire) {
        armRRx = -0.78 - cp * 0.45;
        armRRz = -0.46;
        staffTargetRx = 0.28 + cp * 0.32;
        staffTargetRz = 0.14;
      } else {
        armRRx = -0.34 - cp * 0.48;
        armRRz = -0.52 - cp * 0.22;
        staffTargetRx = 0.16 + cp * 0.26;
        staffTargetRz = 0.28 + cp * 0.12;
      }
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
    this.applyStaffWristTarget(staffTargetRx, staffTargetRy, staffTargetRz);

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

    // Articulated 3-segment tails (Cat / Whale / Dragon) or flowing scholar waist ribbons
    for (let i = 0; i < r.tailSegs.length; i++) {
      const seg = r.tailSegs[i];
      if (r.tailMode === 'cat') {
        const gain = 1 + i * 0.25;
        const baseYaw = i === 0 ? -0.18 : i === 1 ? -0.14 : -0.1;
        const idleYaw = Math.sin(t * 2.8 - i * 0.72) * 0.19 * gain;
        const runYaw = Math.sin(input.walkPhase - i * 0.65) * 0.32 * gain;
        const wag = THREE.MathUtils.lerp(idleYaw, runYaw, moveFactor);
        const basePitch = i === 0 ? 0.34 : i === 1 ? 0.28 : 0.22;
        const bouncePitch = Math.cos(t * 2.2 - i * 0.5) * 0.06 + hop * 0.14;
        seg.rotation.set(basePitch + bouncePitch, baseYaw + wag, wag * 0.2);
      } else if (r.tailMode === 'whale') {
        // Bold sweeping deep-sea whale tail curving proudly toward +X (opposite the staff)
        const gain = 1 + i * 0.22;
        const baseYaw = i === 0 ? -0.4 : i === 1 ? -0.3 : -0.2;
        const idleYaw = Math.sin(t * 2.1 - i * 0.75) * 0.14 * gain;
        const runYaw = Math.sin(input.walkPhase - i * 0.6) * 0.24 * gain;
        const sway = THREE.MathUtils.lerp(idleYaw, runYaw, moveFactor);
        const basePitch = i === 0 ? 0.22 : i === 1 ? 0.32 : 0.36;
        const swimPitch = Math.cos(t * 1.9 - i * 0.55) * 0.07 + hop * 0.1;
        seg.rotation.set(basePitch + swimPitch, baseYaw + sway, sway * 0.14);
      } else if (r.tailMode === 'dragon') {
        // Long sweeping dragon tail passing cleanly under the dragon wing & curving out to +X
        const gain = 1 + i * 0.24;
        const baseYaw = i === 0 ? -0.44 : i === 1 ? -0.32 : -0.18;
        const idleYaw = Math.sin(t * 2.3 - i * 0.7) * 0.15 * gain;
        const runYaw = Math.sin(input.walkPhase - i * 0.62) * 0.26 * gain;
        const swish = THREE.MathUtils.lerp(idleYaw, runYaw, moveFactor);
        const basePitch = i === 0 ? 0.14 : i === 1 ? 0.28 : 0.38;
        const liftPitch = Math.cos(t * 2.0 - i * 0.5) * 0.05 + hop * 0.1;
        seg.rotation.set(basePitch + liftPitch, baseYaw + swish, swish * 0.16);
      } else {
        const flutter = Math.sin(t * 4.5 + i * 0.9) * (0.06 + moveFactor * 0.16);
        seg.rotation.set(-0.22 + moveFactor * 0.32 + flutter, 0, stride * 0.1);
      }
    }

    // Floating rotating staff/grimoire crystal
    r.crystal.rotation.y = t * 2.4 + input.castPulse * 4.0;
    const crystalBob = Math.sin(t * 3.8) * 0.025;
    r.crystal.position.y = r.crystalBaseY + crystalBob + input.castPulse * (r.isGrimoire ? 0.08 : 0);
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
  _paletteOverride?: WizardColorPalette,
): VoxelWizardModelHandle {
  const theme: ArchetypeTheme = THEMES[archetype] ?? THEMES.neon_cat;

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

  // 1. Legs (hip pivot at y = 5.5 * V so boots touch y = 0.000 exactly)
  const hipY = 5.5 * VOXEL_SIZE;
  const legGrid = buildLegGrid(theme);

  const legL = new THREE.Group();
  legL.position.set(1.85 * VOXEL_SIZE, hipY, 0);
  bodyRoot.add(legL);
  totalTris += addCompiledPart(legL, legGrid, VOXEL_SIZE, [0.5, 5.5, 0.5], solidMat, emissiveMat);

  const legR = new THREE.Group();
  legR.position.set(-1.85 * VOXEL_SIZE, hipY, 0);
  bodyRoot.add(legR);
  totalTris += addCompiledPart(legR, legGrid, VOXEL_SIZE, [0.5, 5.5, 0.5], solidMat, emissiveMat);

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

  // Ivory leading edge, lavender webbing and three scalloped crystal tips.
  const wings: THREE.Group[] = [];
  if (theme.archetype === 'gpt_chan') {
    const membrane = new VoxelGrid().paintXY(0, 0, 5, [
      '........*..',
      '......WWWW.',
      '....WWVBBW.',
      '...WWBVBBVW',
      '.WWBBVBALVW',
      'WBBLVBAAL.V',
      '.VLLBA.V..V',
      '..V.V..V...',
      '....V......',
    ], { W: 0xfffaff, B: 0xb8b8ed, L: 0x9991d3, V: 0x6a5da0, A: 0xd7e7ff, '*': 0x85dfff });
    const right = new THREE.Group();
    const wingTris = addCompiledPart(right, membrane, VOXEL_SIZE, [0, 0, 0.5], solidMat, emissiveMat);
    const left = right.clone();
    right.position.set(2 * VOXEL_SIZE, 4.5 * VOXEL_SIZE, -3.6 * VOXEL_SIZE);
    left.position.set(-right.position.x, right.position.y, right.position.z);
    left.scale.x = -1;
    torso.add(right, left);
    wings.push(right, left);
    totalTris += wingTris * 2;
  }

  // 3. Articulated 3-Segment Tail (Cat / Whale / Dragon only — pure human Claude 娘 has NO tail!)
  const tailMode: TailAnimMode =
    theme.archetype === 'neon_cat'
      ? 'cat'
      : theme.archetype === 'deepseek_chan'
        ? 'whale'
        : theme.archetype === 'gpt_chan'
          ? 'dragon'
          : 'none';

  const tailSegs: THREE.Group[] = [];
  if (tailMode !== 'none') {
    let tailParent: THREE.Object3D = torso;
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.Group();
      if (tailMode === 'whale') {
        if (i === 0) {
          seg.position.set(0.6 * VOXEL_SIZE, 2.1 * VOXEL_SIZE, -3.6 * VOXEL_SIZE);
        } else if (i === 1) {
          seg.position.set(0, 0.7 * VOXEL_SIZE, -3.4 * VOXEL_SIZE);
        } else {
          seg.position.set(0, 0.8 * VOXEL_SIZE, -3.4 * VOXEL_SIZE);
        }
      } else if (tailMode === 'dragon') {
        if (i === 0) {
          seg.position.set(0.5 * VOXEL_SIZE, 1.9 * VOXEL_SIZE, -3.6 * VOXEL_SIZE);
        } else if (i === 1) {
          seg.position.set(0, 0.35 * VOXEL_SIZE, -3.5 * VOXEL_SIZE);
        } else {
          seg.position.set(0, 0.6 * VOXEL_SIZE, -3.5 * VOXEL_SIZE);
        }
      } else if (i === 0) {
        seg.position.set(0, 2.2 * VOXEL_SIZE, -3.5 * VOXEL_SIZE);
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
  }

  // 4. Longer Arms (shoulder pivots on +/- X sides of taller torso, y = 6.4 * V)
  const shoulderY = 6.4 * VOXEL_SIZE;
  const armLeftGrid = buildArmGrid(theme, false);
  const armRightGrid = buildArmGrid(theme, true);

  const armL = new THREE.Group();
  armL.position.set(5.0 * VOXEL_SIZE, shoulderY, 0);
  torso.add(armL);
  totalTris += addCompiledPart(armL, armLeftGrid, VOXEL_SIZE, [0, 6.2, 0], solidMat, emissiveMat);

  const armR = new THREE.Group();
  armR.position.set(-5.0 * VOXEL_SIZE, shoulderY, 0);
  torso.add(armR);
  totalTris += addCompiledPart(armR, armRightGrid, VOXEL_SIZE, [0, 6.2, 0], solidMat, emissiveMat);

  // 5. Longer Voxel Magic Staff (or Claude's Open Illuminated Grimoire!) bound inside the right hand palm!
  const builtStaff = buildStaffHead(theme, solidMat, emissiveMat, crystalMat);
  if (builtStaff.isGrimoire) {
    builtStaff.group.position.set(0, -5.6 * VOXEL_SIZE, 1.35 * VOXEL_SIZE);
  } else {
    builtStaff.group.position.set(0, -5.7 * VOXEL_SIZE, 0.55 * VOXEL_SIZE);
  }
  armR.add(builtStaff.group);
  totalTris += builtStaff.tris;

  // 6. Expressive Chibi Head (pivoted at taller neck y = 7.2 * V inside torso)
  const head = new THREE.Group();
  head.position.set(0, 7.2 * VOXEL_SIZE, 0);
  torso.add(head);
  totalTris += addCompiledPart(
    head,
    buildHeadGrid(theme),
    VOXEL_SIZE,
    [0, 0, 0],
    solidMat,
    emissiveMat,
  );

  // Smooth high-DPI 2D anime Q-chibi face overlay seated flush on head front (behind 3D bangs!)
  const faceCtrl = createVoxelFaceController({
    archetype: theme.archetype,
    eyeLeftDark: theme.eyeLeftDark,
    eyeLeftMain: theme.eyeLeftMain,
    eyeLeftGlow: theme.eyeLeftGlow,
    eyeRightDark: theme.eyeRightDark,
    eyeRightMain: theme.eyeRightMain,
    eyeRightGlow: theme.eyeRightGlow,
    hairTop: theme.hairTop,
    blush: theme.blush,
  });
  if (faceCtrl) {
    const faceGeo = new THREE.PlaneGeometry(10 * VOXEL_SIZE, 8 * VOXEL_SIZE);
    const faceMesh = new THREE.Mesh(faceGeo, faceCtrl.material);
    faceMesh.position.set(0, 4.0 * VOXEL_SIZE, 5.018 * VOXEL_SIZE);
    faceMesh.renderOrder = 2;
    head.add(faceMesh);
    totalTris += 2;
  }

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
  const castSlashGeo = new THREE.RingGeometry(0.68, 1.0, 16, 1, -Math.PI * 0.35, Math.PI * 0.7);
  castSlashGeo.rotateX(-Math.PI / 2);
  const castSlashMesh = new THREE.Mesh(castSlashGeo, castSlashMat);
  castSlashMesh.position.set(0, 1.08, 0.55);
  castSlashMesh.visible = false;
  torso.add(castSlashMesh);

  const blinkOffsets: Record<VoxelWizardArchetype, number> = {
    neon_cat: 0.0,
    deepseek_chan: 1.15,
    claude_chan: 2.3,
    gpt_chan: 3.1,
  };

  const rig = new VoxelWizardAnimRig({
    archetype: theme.archetype,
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
    crystalBaseY: builtStaff.crystalBaseY,
    isGrimoire: builtStaff.isGrimoire,
    wings,
    tailSegs,
    castSlashMesh,
    castSlashMat,
    tailMode,
    faceCtrl,
    blinkPhaseOffset: blinkOffsets[theme.archetype] ?? 0,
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

  const flashMaterials: THREE.MeshStandardMaterial[] = [solidMat];
  if (faceCtrl) flashMaterials.push(faceCtrl.material);

  return {
    group: root,
    flashMaterials,
    baseMaterialColors: flashMaterials.map((m) => m.color.clone()),
    staffGroup: builtStaff.group,
    staffCrystalMat: crystalMat,
    animParts: rig,
    triangleCount: totalTris,
  };
}
