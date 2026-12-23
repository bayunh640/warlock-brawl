import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ArcCurve3,
  SwayDeformer,
  clamp01,
  createCanvasTexture,
  createCrescentGeometry,
  createFloppyBrimGeometry,
  createStarGeometry,
  createTaperedTube,
  cssHex,
  drawFourPointStar,
  mulberry32,
  paintVertexGradient,
  smoothstep01,
} from './geometryKit.ts';

/**
 * Procedural "Star-Witch Catgirl" 3D character model built from the turnaround reference
 * (front / left / back): crooked floppy witch hat with starry underside & ear slits,
 * periwinkle-to-lavender wavy hair with ahoge & twin side buns, heterochromia anime eyes,
 * rune-embroidered cloak with starry lining & back tail V-slit, laced leather corset with
 * glowing potion vials & chained grimoire, striped thigh-high stockings, curled-toe boots,
 * and a twisted wooden staff topped with a silver crescent moon & floating crystal.
 *
 * Space contract: +Y up, feet strictly at y = 0, character faces +Z (character's left = +X).
 */

export type WizardFactionRole = 'player' | 'bot' | 'turnaround';

export interface WizardColorPalette {
  robe: number;
  /** Trim / rune / metal accent colour. */
  robeAccent: number;
  hat: number;
  crystal: number;
  ring: number;
  lining?: number;
  ribbon?: number;
  hairTop?: number;
  hairTip?: number;
  dress?: number;
  stockingA?: number;
  stockingB?: number;
  leather?: number;
}

/** Exact palette from the 2D turnaround sheet (midnight indigo + gold runes + violet crystal). */
export const TURNAROUND_WIZARD_PALETTE: WizardColorPalette = {
  robe: 0x2c3159,
  robeAccent: 0xe8c478,
  hat: 0x262a4e,
  crystal: 0xc084fc,
  ring: 0xa78bfa,
  lining: 0x141833,
  ribbon: 0xb69ef2,
  hairTop: 0x7c8ef7,
  hairTip: 0xe19df4,
  dress: 0xf5ead2,
  stockingA: 0x4b4878,
  stockingB: 0x9d99cf,
  leather: 0x573a2b,
};

interface ResolvedPalette {
  robe: number;
  trim: number;
  hat: number;
  crystal: number;
  lining: number;
  ribbon: number;
  hairTop: number;
  hairTip: number;
  dress: number;
  stockingA: number;
  stockingB: number;
  leather: number;
}

export type CastAnimStyle = 'sweep' | 'overhead';

export interface WizardAnimInput {
  dt: number;
  time: number;
  alive: boolean;
  moveSpeed: number;
  /** Movement velocity in character-local space normalized to [-1, 1] (+Z forward, +X left). */
  moveLocalX: number;
  moveLocalZ: number;
  walkPhase: number;
  /** 0..1 linear progress of current cast (0 when idle). */
  castProgress: number;
  castStyle: CastAnimStyle;
  /** 0..1 pulse for crystal glow. */
  castPulse: number;
  chargeProgress: number;
  /** 0..1 pulse of the current hit stagger. */
  hitPulse: number;
  /** Knockback direction in model space, scaled 0..1 by strength. */
  knockLocalX: number;
  knockLocalZ: number;
  /** 0..1 eased death collapse progress. */
  deathProgress: number;
  /** Elapsed seconds in victory celebration pose (>= 0 when celebrating, undefined otherwise). */
  victoryTime?: number;
}

export interface WizardModelHandle {
  group: THREE.Group;
  flashMaterials: THREE.MeshStandardMaterial[];
  baseMaterialColors: THREE.Color[];
  staffGroup: THREE.Group;
  staffCrystalMat: THREE.MeshStandardMaterial;
  animParts: WizardAnimRig;
  triangleCount: number;
}

// Key world-space heights (feet at y = 0, hat apex at y ~ 2.23 < 2.25)
const UPPER_Y = 0.92;
const NECK_Y = 1.38;
const HEAD_CENTER = new THREE.Vector3(0, 1.54 - NECK_Y, 0.01);
const HAT_LOCAL_Y = 1.7 - NECK_Y;

const SKIN = 0xffe4d8;
const LACE = 0xfff8ec;
const BOOT = 0x2d2338;
const SOLE = 0x18121e;
const WOOD = 0x6e4a2f;
const SILVER = 0xe2e6f5;
const EAR_INNER = 0xffb6d3;

function isCrimsonPalette(hex: number): boolean {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return (hsl.h > 0.86 || hsl.h < 0.08) && hsl.s > 0.35;
}

function resolvePalette(p: WizardColorPalette, role?: WizardFactionRole): ResolvedPalette {
  const inferredRole: WizardFactionRole =
    role ?? (isCrimsonPalette(p.robe) ? 'bot' : p.crystal === 0xc084fc ? 'turnaround' : 'player');

  if (inferredRole === 'bot') {
    // Enemy Bot: unmistakable Crimson / Amethyst-Violet faction read from top-down camera
    return {
      robe: p.robe,
      trim: p.lining !== undefined ? p.robeAccent : 0xf5a3d7,
      hat: p.hat,
      crystal: p.crystal,
      lining: p.lining ?? 0x280926,
      ribbon: p.ribbon ?? 0xa855f7,
      hairTop: p.hairTop ?? 0x9061f9,
      hairTip: p.hairTip ?? 0xf472b6,
      dress: p.dress ?? 0xf5e3ea,
      stockingA: p.stockingA ?? 0x7f1d45,
      stockingB: p.stockingB ?? 0xd8b4fe,
      leather: p.leather ?? 0x4a2530,
    };
  }

  if (inferredRole === 'turnaround') {
    return {
      robe: p.robe,
      trim: p.robeAccent,
      hat: p.hat,
      crystal: p.crystal,
      lining: p.lining ?? 0x141833,
      ribbon: p.ribbon ?? 0xb69ef2,
      hairTop: p.hairTop ?? 0x7c8ef7,
      hairTip: p.hairTip ?? 0xe19df4,
      dress: p.dress ?? 0xf5ead2,
      stockingA: p.stockingA ?? 0x4b4878,
      stockingB: p.stockingB ?? 0x9d99cf,
      leather: p.leather ?? 0x573a2b,
    };
  }

  // Player: Vivid Royal Sapphire Blue & Bright Gold main read for unmistakable arena clarity
  const sapphireRobe = new THREE.Color(p.robe).lerp(new THREE.Color(0x1d4ed8), 0.55).getHex();
  const sapphireHat = new THREE.Color(p.hat).lerp(new THREE.Color(0x1e3a8a), 0.55).getHex();
  return {
    robe: sapphireRobe,
    trim: p.lining !== undefined ? p.robeAccent : 0xfbbf24,
    hat: sapphireHat,
    crystal: p.crystal,
    lining: p.lining ?? 0x0f1b46,
    ribbon: p.ribbon ?? 0xf5c451,
    hairTop: p.hairTop ?? 0x6394ff,
    hairTip: p.hairTip ?? 0xc4a5fd,
    dress: p.dress ?? 0xf5ead2,
    stockingA: p.stockingA ?? 0x1e40af,
    stockingB: p.stockingB ?? 0x93c5fd,
    leather: p.leather ?? 0x593a2a,
  };
}

/** Owns material creation so flash-able materials stay strictly 1:1 with their base colours. */
class MaterialKit {
  readonly flash: THREE.MeshStandardMaterial[] = [];
  readonly baseColors: THREE.Color[] = [];
  readonly glowStandard: Array<{ mat: THREE.MeshStandardMaterial; base: number }> = [];

  standard(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial(params);
    this.flash.push(mat);
    this.baseColors.push(mat.color.clone());
    return mat;
  }

  cloth(color: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
    return this.standard({ color, roughness: 0.74, metalness: 0.05, ...extra });
  }

  metal(color: number): THREE.MeshStandardMaterial {
    return this.standard({ color, roughness: 0.28, metalness: 0.72 });
  }

  /** Self-lit parts (potions, gems) stay outside flashMaterials so hit-flash reset never blacks them out. */
  glow(color: number, intensity: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: intensity,
      roughness: 0.2,
      metalness: 0.1,
      ...extra,
    });
    this.glowStandard.push({ mat, base: intensity });
    return mat;
  }
}

interface MeshOpts {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  receive?: boolean;
  shadow?: boolean;
}

function addMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  o: MeshOpts = {},
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(o.x ?? 0, o.y ?? 0, o.z ?? 0);
  m.rotation.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
  m.scale.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
  m.castShadow = o.shadow ?? true;
  m.receiveShadow = o.receive ?? false;
  parent.add(m);
  return m;
}

function lathe(
  pts: Array<[number, number]>,
  yOffset: number,
  segments = 18,
  phiStart = 0,
  phiLength = Math.PI * 2,
): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    pts.map(([r, y]) => new THREE.Vector2(r, y - yOffset)),
    segments,
    phiStart,
    phiLength,
  );
}

function faceQuat(dir: THREE.Vector3): THREE.Quaternion {
  return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.clone().normalize());
}

function curve(points: Array<[number, number, number]>): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
}

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------

function createStripeTexture(a: number, b: number): THREE.CanvasTexture | null {
  const tex = createCanvasTexture(8, 64, (ctx) => {
    for (let k = 0; k < 8; k++) {
      ctx.fillStyle = cssHex(k % 2 === 0 ? a : b);
      ctx.fillRect(0, k * 8, 8, 8);
    }
  });
  if (tex) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 1.8);
  }
  return tex;
}

/** Outer cloak panel texture: bold hem + edge trim, rune row and constellation embroidery. */
function createCloakTexture(robe: number, trim: number): THREE.CanvasTexture | null {
  return createCanvasTexture(512, 256, (ctx) => {
    const W = 512;
    const H = 256;
    ctx.fillStyle = cssHex(robe);
    ctx.fillRect(0, 0, W, H);

    // Subtle fold shading
    for (let k = 0; k < 12; k++) {
      const x = k * (W / 12);
      const g = ctx.createLinearGradient(x, 0, x + W / 12, 0);
      g.addColorStop(0, 'rgba(255,255,255,0.05)');
      g.addColorStop(0.5, 'rgba(0,0,0,0.13)');
      g.addColorStop(1, 'rgba(255,255,255,0.05)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, W / 12, H);
    }

    const trimCss = cssHex(trim);
    const rnd = mulberry32(42);
    ctx.strokeStyle = trimCss;
    ctx.fillStyle = trimCss;

    // Constellation embroidery across mid/lower cloak
    for (let c = 0; c < 6; c++) {
      const cx = 46 + c * 74 + rnd() * 16;
      const cy = 68 + rnd() * 92;
      const pts: Array<[number, number]> = [];
      for (let s = 0; s < 4; s++) {
        pts.push([cx + (rnd() - 0.5) * 48, cy + (rnd() - 0.5) * 42]);
      }
      ctx.globalAlpha = 0.42;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.stroke();
      ctx.globalAlpha = 0.9;
      for (const [x, y] of pts) {
        drawFourPointStar(ctx, x, y, 4.8, 1.5);
      }
    }
    ctx.globalAlpha = 1;

    // Rune row above the hem: alternating crescents and four-point stars
    for (let x = 28; x < W - 20; x += 44) {
      const y = H - 48;
      ctx.fillStyle = trimCss;
      ctx.beginPath();
      ctx.arc(x, y, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = cssHex(robe);
      ctx.beginPath();
      ctx.arc(x + 3.6, y - 2, 6.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = trimCss;
      drawFourPointStar(ctx, x + 22, y, 6.5, 2.1);
    }

    // Bold hem band + pin line + front-opening border (u ~ 0) + back tail-slit border (u ~ 1)
    ctx.fillStyle = trimCss;
    ctx.fillRect(0, H - 24, W, 13);
    ctx.fillRect(0, H - 34, W, 3.5);
    ctx.fillRect(0, 0, 14, H);
    ctx.fillRect(W - 14, 0, 14, H);
  });
}

/**
 * Sculpted anime head mesh (phiStart = -PI/2 puts u = 0.5 dead-center at +Z front).
 * Gently flattens the eye plane, tapers the lower jaw into a soft anime chin, and adds
 * a subtle side-profile nose bridge matching the turnaround reference sheet.
 */
function createAnimeHeadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.195, 32, 24, -Math.PI / 2, Math.PI * 2);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    y *= 1.02;

    // Taper lower cheeks smoothly toward a soft anime chin
    if (y < -0.01) {
      const t = clamp01((-0.01 - y) / 0.19);
      const frontWeight = smoothstep01((z + 0.04) / 0.18);
      x *= 1 - 0.34 * Math.pow(t, 1.35);
      z *= 1 - 0.12 * Math.pow(t, 1.5);
      const chinMask = Math.exp(-Math.pow(x / 0.095, 2)) * frontWeight * Math.pow(t, 1.35);
      y -= 0.026 * chinMask;
      z += 0.022 * chinMask;
    }

    // Gently flatten front eye plane so heterochromia eyes read cleanly without fishbowl bulge
    if (z > 0.09 && y > -0.09 && y < 0.09) {
      const flat = Math.exp(-Math.pow(x / 0.14, 2) - Math.pow((y + 0.015) / 0.09, 2));
      z -= 0.012 * flat;
    }

    // Delicate anime nose tip for cute side profile
    if (z > 0.11) {
      const nose = Math.exp(-Math.pow(x / 0.022, 2) - Math.pow((y + 0.044) / 0.024, 2));
      z += 0.015 * nose;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * 1024x512 equirectangular anime face texture (1:1 isotropic around the eye equator).
 * u = 0.5 (px = 512) maps to front +Z; px < 512 = viewer's left (-X, ruby-rose eye);
 * px > 512 = viewer's right (+X, amber-gold eye).
 */
function createAnimeFaceTexture(closedEyes: boolean): THREE.CanvasTexture | null {
  return createCanvasTexture(1024, 512, (ctx) => {
    const W = 1024;
    const H = 512;

    const skinGrad = ctx.createLinearGradient(0, 120, 0, 440);
    skinGrad.addColorStop(0, '#ffe2d5');
    skinGrad.addColorStop(0.55, '#ffe9df');
    skinGrad.addColorStop(1, '#fcd9cc');
    ctx.fillStyle = skinGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle soft forehead bangs shadow gradient
    const browShadow = ctx.createLinearGradient(0, 180, 0, 255);
    browShadow.addColorStop(0, 'rgba(130, 96, 155, 0.14)');
    browShadow.addColorStop(1, 'rgba(130, 96, 155, 0)');
    ctx.fillStyle = browShadow;
    ctx.fillRect(360, 180, 304, 76);

    const cx = 512;
    const eyeY = 278;
    const eyeDx = 60;

    // Soft airbrushed rosy anime cheek blush + tiny diagonal blush marks
    for (const dir of [-1, 1]) {
      const bx = cx + dir * 92;
      const by = 320;
      const g = ctx.createRadialGradient(bx, by, 4, bx, by, 34);
      g.addColorStop(0, 'rgba(255, 132, 162, 0.52)');
      g.addColorStop(0.6, 'rgba(255, 154, 178, 0.22)');
      g.addColorStop(1, 'rgba(255, 154, 178, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(bx, by, 34, 20, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(244, 114, 150, 0.42)';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      for (const k of [-8, 2]) {
        ctx.beginPath();
        ctx.moveTo(bx + k - 4, by + 5);
        ctx.lineTo(bx + k + 4, by - 5);
        ctx.stroke();
      }
    }

    // Delicate arched eyebrows
    ctx.strokeStyle = '#5c4b8a';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    for (const dir of [-1, 1]) {
      const ex = cx + dir * eyeDx;
      ctx.beginPath();
      ctx.moveTo(ex - dir * 24, 238);
      ctx.quadraticCurveTo(ex, 229, ex + dir * 26, 236);
      ctx.stroke();
    }

    // Heterochromia anime eyes (dir = -1 -> viewer left -> rose red; dir = +1 -> viewer right -> amber gold)
    for (const dir of [-1, 1]) {
      const ex = cx + dir * eyeDx;
      if (closedEyes) {
        ctx.strokeStyle = '#331d3b';
        ctx.lineWidth = 5.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ex - dir * 26, eyeY + 4);
        ctx.quadraticCurveTo(ex, eyeY - 12, ex + dir * 28, eyeY + 5);
        ctx.stroke();
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(ex + dir * 24, eyeY + 3);
        ctx.lineTo(ex + dir * 32, eyeY - 3);
        ctx.stroke();
        continue;
      }

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ex - dir * 29, eyeY + 4);
      ctx.bezierCurveTo(ex - dir * 22, eyeY - 26, ex + dir * 20, eyeY - 27, ex + dir * 31, eyeY + 1);
      ctx.bezierCurveTo(ex + dir * 22, eyeY + 26, ex - dir * 20, eyeY + 25, ex - dir * 29, eyeY + 4);
      ctx.closePath();

      ctx.fillStyle = '#fffefe';
      ctx.fill();
      ctx.save();
      ctx.clip();

      const scleraShadow = ctx.createLinearGradient(0, eyeY - 26, 0, eyeY - 4);
      scleraShadow.addColorStop(0, 'rgba(148, 130, 184, 0.32)');
      scleraShadow.addColorStop(1, 'rgba(148, 130, 184, 0)');
      ctx.fillStyle = scleraShadow;
      ctx.fillRect(ex - 36, eyeY - 28, 72, 26);

      const isRightViewerGold = dir > 0;
      const irisX = ex - dir * 1.5;
      const irisY = eyeY + 2;
      const irisRx = 20.5;
      const irisRy = 23.5;

      const irisGrad = ctx.createLinearGradient(0, irisY - irisRy, 0, irisY + irisRy);
      if (isRightViewerGold) {
        irisGrad.addColorStop(0, '#6a2e08');
        irisGrad.addColorStop(0.32, '#c86412');
        irisGrad.addColorStop(0.68, '#f5a623');
        irisGrad.addColorStop(1, '#fff0a6');
      } else {
        irisGrad.addColorStop(0, '#4f0c2c');
        irisGrad.addColorStop(0.32, '#b82555');
        irisGrad.addColorStop(0.68, '#f44f7a');
        irisGrad.addColorStop(1, '#ffb8cf');
      }
      ctx.fillStyle = irisGrad;
      ctx.beginPath();
      ctx.ellipse(irisX, irisY, irisRx, irisRy, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isRightViewerGold ? 'rgba(255, 248, 196, 0.72)' : 'rgba(255, 210, 228, 0.72)';
      ctx.beginPath();
      ctx.ellipse(irisX, irisY + 11, irisRx * 0.66, irisRy * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isRightViewerGold ? '#3b1808' : '#2d081c';
      ctx.beginPath();
      ctx.ellipse(irisX, irisY - 1, 9.2, 11.2, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = isRightViewerGold ? 'rgba(72, 28, 8, 0.75)' : 'rgba(66, 10, 36, 0.75)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(irisX, irisY, irisRx, irisRy, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(irisX - 7.5, irisY - 9.5, 6.2, 5.2, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(irisX + 8.5, irisY + 7.5, 3.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.beginPath();
      ctx.arc(irisX + 6.5, irisY - 11.5, 2.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      ctx.strokeStyle = '#2d1938';
      ctx.lineWidth = 6.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - dir * 30, eyeY + 2);
      ctx.bezierCurveTo(ex - dir * 22, eyeY - 26, ex + dir * 21, eyeY - 27, ex + dir * 32, eyeY - 1);
      ctx.stroke();

      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.moveTo(ex + dir * 26, eyeY - 7);
      ctx.lineTo(ex + dir * 36, eyeY - 13);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(116, 74, 108, 0.55)';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(ex - dir * 20, eyeY - 22);
      ctx.quadraticCurveTo(ex, eyeY - 31, ex + dir * 22, eyeY - 21);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(58, 34, 68, 0.45)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(ex - dir * 16, eyeY + 21);
      ctx.quadraticCurveTo(ex, eyeY + 25, ex + dir * 18, eyeY + 20);
      ctx.stroke();

      ctx.restore();
    }

    ctx.fillStyle = 'rgba(214, 138, 128, 0.58)';
    ctx.beginPath();
    ctx.ellipse(cx, 312, 3.2, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#b85b6f';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 13, 339);
    ctx.quadraticCurveTo(cx - 5, 346, cx, 341.5);
    ctx.quadraticCurveTo(cx + 5, 346, cx + 13, 339);
    ctx.stroke();

    ctx.fillStyle = 'rgba(244, 132, 156, 0.32)';
    ctx.beginPath();
    ctx.ellipse(cx, 347, 7, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();
  });
}

/**
 * Sculpted stylized anime hand with slender wrist, tapered palm, thumb, and 4 posed fingers.
 */
function buildAnimeHand(
  side: number,
  skinMat: THREE.Material,
  holdingStaff: boolean,
): THREE.Group {
  const hand = new THREE.Group();

  // Slender wrist bridging cleanly up inside the bell sleeve cuff
  addMesh(hand, new THREE.CylinderGeometry(0.023, 0.019, 0.14, 10), skinMat, { y: 0.065 });

  // Sculpted flattened palm
  addMesh(hand, new THREE.BoxGeometry(0.044, 0.05, 0.022), skinMat, {
    y: -0.024,
    z: 0.004,
  });
  addMesh(hand, new THREE.SphereGeometry(0.024, 10, 8), skinMat, {
    y: -0.024,
    z: 0.004,
    sx: 0.98,
    sy: 1.05,
    sz: 0.56,
  });

  const fingerGeo = new THREE.CapsuleGeometry(0.0062, 0.028, 4, 6);
  const thumbGeo = new THREE.CapsuleGeometry(0.007, 0.022, 4, 6);

  if (holdingStaff) {
    for (let i = 0; i < 4; i++) {
      const t = (i - 1.5) / 1.5;
      const f = new THREE.Group();
      f.position.set(t * 0.016, -0.046, 0.012);
      f.rotation.set(0.95 + Math.abs(t) * 0.08, 0, -t * 0.06);
      hand.add(f);
      addMesh(f, fingerGeo, skinMat, { y: -0.014, sy: 0.96 - Math.abs(t) * 0.1 });
    }
    const thumb = new THREE.Group();
    thumb.position.set(-side * 0.023, -0.022, 0.014);
    thumb.rotation.set(0.55, 0, side * 0.58);
    hand.add(thumb);
    addMesh(thumb, thumbGeo, skinMat, { y: -0.012 });
  } else {
    const lengths = [0.92, 1.04, 0.98, 0.82];
    for (let i = 0; i < 4; i++) {
      const t = (i - 1.5) / 1.5;
      const f = new THREE.Group();
      f.position.set(t * 0.017, -0.047, 0.005);
      f.rotation.set(0.18 + Math.abs(t) * 0.08, 0, -t * 0.2);
      hand.add(f);
      addMesh(f, fingerGeo, skinMat, { y: -0.017 * lengths[i], sy: lengths[i] });
    }
    const thumb = new THREE.Group();
    thumb.position.set(-side * 0.024, -0.024, 0.007);
    thumb.rotation.set(0.15, 0, side * 0.62);
    hand.add(thumb);
    addMesh(thumb, thumbGeo, skinMat, { y: -0.014 });
  }

  return hand;
}

/** Starry night sky lining used on both the inner cloak and underside of the hat brim. */
function createLiningTexture(lining: number): THREE.CanvasTexture | null {
  return createCanvasTexture(256, 256, (ctx) => {
    ctx.fillStyle = cssHex(lining);
    ctx.fillRect(0, 0, 256, 256);
    const rnd = mulberry32(19);
    for (let i = 0; i < 95; i++) {
      ctx.globalAlpha = 0.45 + rnd() * 0.55;
      ctx.fillStyle = rnd() > 0.65 ? '#c7d2fe' : '#fff6d5';
      ctx.beginPath();
      ctx.arc(rnd() * 256, rnd() * 256, 0.7 + rnd() * 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fff6d5';
    for (let i = 0; i < 11; i++) {
      ctx.globalAlpha = 0.92;
      drawFourPointStar(ctx, rnd() * 256, rnd() * 256, 5.5 + rnd() * 3.5, 1.6);
    }
    ctx.globalAlpha = 1;
  });
}

// ---------------------------------------------------------------------------
// Parametric surfaces
// ---------------------------------------------------------------------------

interface DeformableGeometry {
  geo: THREE.BufferGeometry;
  weights: Float32Array;
  phases: Float32Array;
}

/**
 * Two-panel cloak hanging from the shoulders: open in front to showcase the corset/trinkets,
 * joined across the upper back, and parting into an inverted-V tail slit in the lower back
 * so the fluffy cat tail emerges cleanly just like the back turnaround view.
 */
function createCloakGeometry(): DeformableGeometry {
  const U = 16;
  const V = 10;
  const topY = 1.18;
  const positions: number[] = [];
  const uvs: number[] = [];
  const weights: number[] = [];
  const phases: number[] = [];
  const indices: number[] = [];

  for (const side of [1, -1]) {
    const baseVertex = positions.length / 3;
    for (let j = 0; j <= V; j++) {
      const v = j / V;
      const frontGap = 0.5 + 0.44 * v;
      const backSlit = v <= 0.3 ? 0 : 0.29 * Math.pow((v - 0.3) / 0.7, 1.08);
      const phiStart = side > 0 ? frontGap : Math.PI + backSlit;
      const phiEnd = side > 0 ? Math.PI - backSlit : Math.PI * 2 - frontGap;

      for (let i = 0; i <= U; i++) {
        const rawU = i / U;
        const phi = phiStart + rawU * (phiEnd - phiStart);
        // Keep u=0 at the front opening and u=1 at the back slit on both halves
        const texU = side > 0 ? rawU : 1 - rawU;
        const front = Math.pow(Math.max(0, Math.cos(phi)), 1.2);
        // Subtle pointed tail corners near the back slit & side points
        const pointAccent = 0.045 * v * Math.cos((phi - frontGap) * 4);
        const hemY = 0.21 + 0.29 * front - pointAccent;
        const y = topY - v * (topY - hemY);
        const r = (0.285 + 0.325 * Math.pow(v, 1.48)) * (1 + 0.065 * v * Math.sin(phi * 8));

        positions.push(Math.sin(phi) * r, y - UPPER_Y, Math.cos(phi) * r - 0.02 * v);
        uvs.push(texU, 1 - v);
        weights.push(Math.pow(v, 1.4));
        phases.push(phi * 3 + v * 2);
      }
    }

    const row = U + 1;
    for (let j = 0; j < V; j++) {
      for (let i = 0; i < U; i++) {
        const a = baseVertex + j * row + i;
        const b = baseVertex + j * row + i + 1;
        const c = baseVertex + (j + 1) * row + i;
        const d = baseVertex + (j + 1) * row + i + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geo, weights: Float32Array.from(weights), phases: Float32Array.from(phases) };
}

/** Voluminous wavy back-hair sheet in head-local space. */
function createHairSheet(): THREE.BufferGeometry {
  const U = 20;
  const V = 11;
  const phi0 = Math.PI * 0.47;
  const phi1 = Math.PI * 1.53;
  const positions: number[] = [];
  const uvs: number[] = [];
  for (let j = 0; j <= V; j++) {
    const v = j / V;
    for (let i = 0; i <= U; i++) {
      const u = i / U;
      const phi = phi0 + u * (phi1 - phi0);
      const jag = 0.065 * (0.5 + 0.5 * Math.cos(phi * 11)) * v * v;
      // Deeper center-back arch reveals the back waist belt, moon-star chain & tail V-slit
      const centerArch = 0.28 * Math.exp(-Math.pow((phi - Math.PI) / 0.42, 2)) * Math.pow(v, 1.15);
      const y = 0.2 + v * (-0.64 - 0.2) - jag + centerArch;
      const waveOut = 0.02 * v * (0.5 + 0.5 * Math.sin(phi * 10 + v * 6));
      const r = 0.232 + 0.275 * Math.pow(v, 0.64) + waveOut;
      const backShift = 0.026 * Math.min(0, Math.cos(phi));
      positions.push(Math.sin(phi) * r, y, Math.cos(phi) * r + backShift);
      uvs.push(u, 1 - v);
    }
  }
  const indices: number[] = [];
  const row = U + 1;
  for (let j = 0; j < V; j++) {
    for (let i = 0; i < U; i++) {
      const a = j * row + i;
      const b = j * row + i + 1;
      const c = (j + 1) * row + i;
      const d = (j + 1) * row + i + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function sphereAt(
  r: number,
  w: number,
  h: number,
  pos: THREE.Vector3,
  phiStart = 0,
  phiLength = Math.PI * 2,
  thetaStart = 0,
  thetaLength = Math.PI,
): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, w, h, phiStart, phiLength, thetaStart, thetaLength);
  g.translate(pos.x, pos.y, pos.z);
  return g;
}

/** Complete hairstyle merged into one vertex-coloured deformable mesh (head-local space). */
function createHairGeometry(pal: ResolvedPalette): DeformableGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const hc = HEAD_CENTER;

  parts.push(sphereAt(0.205, 16, 10, new THREE.Vector3(hc.x, hc.y + 0.012, hc.z - 0.005), 0, Math.PI * 2, 0, Math.PI * 0.52));
  parts.push(sphereAt(0.212, 16, 10, new THREE.Vector3(hc.x, hc.y, hc.z - 0.012), Math.PI, Math.PI, 0, Math.PI * 0.85));
  parts.push(createHairSheet());

  // Sculpted 3D curly locks riding prominently OUTSIDE the hair sheet for rich wavy anime silhouette
  const lockCount = 10;
  for (let k = 0; k < lockCount; k++) {
    const phiK = Math.PI * (0.46 + (1.08 * k) / (lockCount - 1));
    const centerLift = 0.25 * Math.exp(-Math.pow((phiK - Math.PI) / 0.4, 2));
    const yEnd = -0.62 + centerLift - (0.11 * ((k * 37) % 5)) / 4;
    const rEnd = 0.51 + (0.07 * ((k * 53) % 7)) / 6;
    const pts: Array<[number, number, number]> = [];
    for (let m = 0; m <= 7; m++) {
      const s = m / 7;
      const y = 0.19 + (yEnd - 0.19) * s;
      const curlWave = 0.042 * (0.5 + 0.5 * Math.sin(s * Math.PI * 3.2 + k * 1.1)) * s;
      const r = 0.225 + (rEnd - 0.225) * Math.pow(s, 0.64) + curlWave;
      const phi = phiK + 0.095 * Math.sin(s * Math.PI * 2.6 + k * 1.4) * s;
      const backShift = 0.038 * Math.min(0, Math.cos(phi));
      pts.push([Math.sin(phi) * r, y, Math.cos(phi) * r + backShift]);
    }
    parts.push(
      createTaperedTube(curve(pts), (t) => 0.064 * Math.pow(1 - t, 0.62) + 0.008, {
        tubularSegments: 16,
        radialSegments: 5,
        flatten: 0.62,
      }),
    );
  }

  // Front side locks draping over shoulders
  for (const side of [1, -1]) {
    const pts: Array<[number, number, number]> = [
      [side * 0.15, 0.2, 0.07],
      [side * 0.21, 0.04, 0.14],
      [side * 0.26, -0.18, 0.19],
      [side * 0.27, -0.36, 0.17],
      [side * 0.29, -0.52, 0.14],
    ];
    parts.push(
      createTaperedTube(curve(pts), (t) => 0.046 * Math.pow(1 - t, 0.6) + 0.008, {
        tubularSegments: 15,
        radialSegments: 5,
        flatten: 0.6,
      }),
    );
  }

  // Forehead bangs (soft wispy strands curving cleanly outside the sculpted anime forehead)
  for (let b = 0; b < 7; b++) {
    const u = (b - 3) / 3;
    const x0 = u * 0.145;
    const centerLift = Math.abs(u) < 0.4 ? 0.022 : 0;
    const pts: Array<[number, number, number]> = [
      [x0 * 0.72, 0.34, 0.06],
      [x0 * 0.96, 0.285, 0.192 - Math.abs(u) * 0.022],
      [x0 * 1.08, 0.195 + centerLift - 0.025 * Math.abs(u), 0.214 - Math.abs(u) * 0.028],
    ];
    parts.push(
      createTaperedTube(curve(pts), (t) => 0.03 * (1 - t * 0.88) + 0.003, {
        tubularSegments: 8,
        radialSegments: 5,
        flatten: 0.45,
      }),
    );
  }
  // Delicate cheek-framing anime side wisps (hime locks)
  for (const side of [1, -1]) {
    parts.push(
      createTaperedTube(
        curve([
          [side * 0.165, 0.26, 0.1],
          [side * 0.198, 0.13, 0.145],
          [side * 0.175, -0.01, 0.148],
          [side * 0.142, -0.11, 0.12],
        ]),
        (t) => 0.028 * (1 - t * 0.82) + 0.004,
        { tubularSegments: 10, radialSegments: 5, flatten: 0.48 },
      ),
    );
  }

  // Signature ahoge curling up at the front of the hat ribbon
  parts.push(
    createTaperedTube(
      curve([
        [0.01, 0.34, 0.2],
        [0.04, 0.45, 0.255],
        [0.015, 0.515, 0.21],
        [-0.025, 0.49, 0.175],
      ]),
      (t) => 0.018 * (1 - t) + 0.003,
      { tubularSegments: 12, radialSegments: 5 },
    ),
  );

  // Twin side buns under the hat brim
  for (const side of [1, -1]) {
    parts.push(sphereAt(0.064, 12, 10, new THREE.Vector3(side * 0.188, 0.2, -0.035)));
  }

  const cleaned = parts.map((g) => {
    const ng = g.index ? g : g.toNonIndexed();
    if (!ng.getAttribute('normal')) ng.computeVertexNormals();
    for (const name of Object.keys(ng.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') ng.deleteAttribute(name);
    }
    return ng;
  });
  const merged = mergeGeometries(cleaned, false);
  if (!merged) throw new Error('Failed to merge hair geometry');

  paintVertexGradient(
    merged,
    new THREE.Color(pal.hairTop),
    new THREE.Color(pal.hairTip),
    (_x, y) => smoothstep01((0.28 - y) / (0.28 + 0.74)),
  );

  const pos = merged.getAttribute('position');
  const weights = new Float32Array(pos.count);
  const phases = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    weights[i] = Math.pow(clamp01((0.05 - y) / 0.75), 1.3);
    phases[i] = Math.atan2(x, z) * 2 + y * 4;
  }
  return { geo: merged, weights, phases };
}

/** Fluffy gradient cat tail emerging cleanly through the cloak's back V-slit and curling to +X. */
function createTailGeometry(pal: ResolvedPalette): DeformableGeometry {
  const path = curve([
    [0, 0.78, -0.15],
    [0.01, 0.71, -0.35],
    [0.07, 0.54, -0.52],
    [0.16, 0.35, -0.6],
    [0.27, 0.25, -0.55],
    [0.36, 0.29, -0.44],
    [0.39, 0.39, -0.37],
  ]);
  const geo = createTaperedTube(
    path,
    (t) => {
      const fluff = 0.04 + 0.034 * t + 0.03 * Math.sin(Math.PI * Math.min(1, t * 1.08));
      const tip = t > 0.84 ? Math.sqrt(Math.max(0, (1 - t) / 0.16)) : 1;
      return fluff * (0.28 + 0.72 * tip);
    },
    { tubularSegments: 26, radialSegments: 9, capEnd: true },
  );
  const uv = geo.getAttribute('uv');
  paintVertexGradient(geo, new THREE.Color(pal.hairTop), new THREE.Color(pal.hairTip), (_x, _y, _z, i) =>
    smoothstep01(uv.getX(i) * 1.12 - 0.05),
  );
  const weights = new Float32Array(uv.count);
  const phases = new Float32Array(uv.count);
  for (let i = 0; i < uv.count; i++) {
    const t = uv.getX(i);
    weights[i] = Math.pow(t, 1.48);
    phases[i] = -t * 3.2;
  }
  return { geo, weights, phases };
}

// ---------------------------------------------------------------------------
// Animation rig
// ---------------------------------------------------------------------------

interface RigParts {
  lower: THREE.Group;
  legL: THREE.Group;
  kneeL: THREE.Group;
  legR: THREE.Group;
  kneeR: THREE.Group;
  upper: THREE.Group;
  head: THREE.Group;
  faceMat: THREE.MeshStandardMaterial;
  faceOpenTex: THREE.CanvasTexture | null;
  faceBlinkTex: THREE.CanvasTexture | null;
  hat: THREE.Group;
  hatTip: THREE.Group;
  ears: THREE.Group[];
  armL: THREE.Group;
  armLAim: THREE.Group;
  armR: THREE.Group;
  handLocal: THREE.Vector3;
  staff: THREE.Group;
  crystal: THREE.Mesh;
  crystalGlow: THREE.Mesh;
  crystalGlowMat: THREE.MeshBasicMaterial;
  castSlashMesh: THREE.Mesh;
  castSlashMat: THREE.MeshBasicMaterial;
  overheadHaloMesh: THREE.Mesh;
  overheadHaloMat: THREE.MeshBasicMaterial;
  staffSparkles: THREE.Mesh[];
  bodySparkles: THREE.Mesh[];
  sparkleMat: THREE.MeshBasicMaterial;
  cloak: SwayDeformer;
  hair: SwayDeformer;
  tail: SwayDeformer;
  glowStandard: Array<{ mat: THREE.MeshStandardMaterial; base: number }>;
}

export class WizardAnimRig {
  private readonly p: RigParts;
  private readonly crystalBaseY: number;
  private readonly hatBase: THREE.Euler;
  private readonly hatBaseY: number;
  private readonly tmp = new THREE.Vector3();
  private readonly rnd = mulberry32(Math.floor(Math.random() * 1e9));
  private moveBlend = 0;
  private smoothMoveX = 0;
  private smoothMoveZ = 0;
  private blinkTimer = 2.4;
  private blinkT = 0;
  private eyesClosed = false;
  private earTimer = 1.5;
  private earT = 0;
  private earSide = 0;

  constructor(parts: RigParts) {
    this.p = parts;
    this.crystalBaseY = parts.crystal.position.y;
    this.hatBase = parts.hat.rotation.clone();
    this.hatBaseY = parts.hat.position.y;
  }

  update(s: WizardAnimInput): void {
    const p = this.p;
    const dt = Math.min(0.05, Math.max(0, s.dt));
    const t = s.time;
    const alive = s.alive;
    const dead = alive ? 0 : s.deathProgress;
    const life = 1 - dead;
    const castProg = alive ? clamp01(s.castProgress) : 0;
    const isCasting = alive && castProg > 0.001 && castProg < 0.999;
    const isOverhead = isCasting && s.castStyle === 'overhead';
    const isSweep = isCasting && s.castStyle === 'sweep';
    const cast = alive ? s.castPulse : 0;
    const charge = alive ? s.chargeProgress : 0;
    const hit = alive ? s.hitPulse : 0;

    const blendAlpha = 1 - Math.exp(-10 * dt);
    const moveTarget = alive && s.moveSpeed > 0.2 ? Math.min(1, s.moveSpeed / 7.5) : 0;
    this.moveBlend += (moveTarget - this.moveBlend) * blendAlpha;
    this.smoothMoveX += ((alive ? s.moveLocalX : 0) - this.smoothMoveX) * blendAlpha;
    this.smoothMoveZ += ((alive ? s.moveLocalZ : 0) - this.smoothMoveZ) * blendAlpha;
    const mv = this.moveBlend;

    // Graceful articulated run cycle with knee flexion & direction-aware stride
    const sinW = Math.sin(s.walkPhase);
    const cosW = Math.cos(s.walkPhase);
    const forwardSign = this.smoothMoveZ < -0.25 ? -1 : 1;
    const strideDir = forwardSign * mv;
    p.lower.rotation.y = -sinW * 0.12 * mv;
    p.legL.rotation.x = -sinW * 0.58 * strideDir;
    p.legR.rotation.x = sinW * 0.58 * strideDir;
    p.legL.position.z = sinW * 0.045 * strideDir;
    p.legR.position.z = -sinW * 0.045 * strideDir;
    p.legL.rotation.z = Math.max(0, sinW) * 0.18 * this.smoothMoveX * mv;
    p.legR.rotation.z = Math.max(0, -sinW) * 0.18 * this.smoothMoveX * mv;
    const liftL = clamp01(sinW * 0.55 + cosW * 0.65);
    const liftR = clamp01(-sinW * 0.55 - cosW * 0.65);
    p.kneeL.rotation.x = (0.08 + liftL * 0.8) * mv;
    p.kneeR.rotation.x = (0.08 + liftR * 0.8) * mv;

    // Grand-Mage cast animation envelopes
    let upperTwistY = 0;
    let upperPitchCast = 0;
    let armLRx = 0;
    let armLRy = 0;
    let armLRz = 0;
    let armRRx = 0;
    let armRRz = 0;
    let staffRx = 0.14;
    let staffRy = 0;
    let staffRz = -0.05;
    let staffLiftY = 0;
    let staffThrustZ = 0;
    let slashOpacity = 0;
    let slashRotZ = 0;
    let haloOpacity = 0;
    let haloScale = 0.2;

    if (isSweep) {
      // Grand-Mage Left (+X) -> Right (-X) sweeping staff slash cleanly IN FRONT OF hat brim
      if (castProg < 0.22) {
        const w = smoothstep01(castProg / 0.22);
        upperTwistY = 0.52 * w;
        upperPitchCast = -0.06 * w;
        armLRx = -0.48 * w;
        armLRy = 0.42 * w;
        armLRz = 0.45 * w;
        armRRx = 0.28 * w;
        armRRz = -0.22 * w;
        staffRx = 0.22 + 0.45 * w;
        staffRy = 0.35 * w;
        staffRz = -0.05 - 0.55 * w;
        staffThrustZ = 0.14 * w;
      } else if (castProg < 0.64) {
        const raw = (castProg - 0.22) / 0.42;
        const sw = 1 - Math.pow(1 - raw, 3);
        upperTwistY = 0.52 - 1.08 * sw;
        upperPitchCast = -0.06 + 0.24 * sw;
        armLRx = -0.48 - 0.45 * sw;
        armLRy = 0.42 - 1.52 * sw;
        armLRz = 0.45 - 0.52 * sw;
        armRRx = 0.28 + 0.42 * sw;
        armRRz = -0.22 - 0.28 * sw;
        staffRx = 0.67 + 0.55 * Math.sin(raw * Math.PI * 0.85);
        staffRy = 0.35 - 1.35 * sw;
        staffRz = -0.6 + 1.52 * sw;
        staffThrustZ = 0.14 + 0.22 * Math.sin(raw * Math.PI);
        slashOpacity = Math.sin(raw * Math.PI) * 0.88;
        slashRotZ = 0.72 - 1.48 * sw;
      } else {
        const rec = smoothstep01((castProg - 0.64) / 0.36);
        const hold = 1 - rec;
        upperTwistY = -0.56 * hold;
        upperPitchCast = 0.18 * hold;
        armLRx = -0.93 * hold;
        armLRy = -1.1 * hold;
        armLRz = -0.07 * hold;
        armRRx = 0.7 * hold;
        armRRz = -0.5 * hold;
        staffRx = 0.14 + 0.55 * hold;
        staffRy = -1.0 * hold;
        staffRz = -0.05 + 0.96 * hold;
        staffThrustZ = 0.14 * hold;
      }
    } else if (isOverhead) {
      // Grand Invocation: raise crescent staff high & slightly outward (clears hat brim & frames under HP bar)
      let lift = 0;
      let slam = 0;
      if (castProg < 0.26) {
        lift = smoothstep01(castProg / 0.26);
      } else if (castProg < 0.72) {
        lift = 1;
        const peak = (castProg - 0.26) / 0.46;
        haloOpacity = Math.sin(peak * Math.PI) * 0.92;
        haloScale = 0.72 + 0.95 * smoothstep01(peak);
      } else {
        const rec = (castProg - 0.72) / 0.28;
        lift = 1 - smoothstep01(rec);
        slam = Math.sin(Math.min(1, rec * 1.6) * Math.PI) * 0.32;
      }
      upperPitchCast = -0.15 * lift + 0.14 * slam;
      armLRx = -2.02 * lift + 0.4 * slam;
      armLRz = 0.34 * lift;
      armRRx = -1.55 * lift + 0.32 * slam;
      armRRz = -0.68 * lift;
      staffRx = 0.14 - 0.12 * lift + 0.38 * slam;
      staffRz = -0.05 - 0.1 * lift;
      staffLiftY = 0.26 * lift - 0.06 * slam;
      staffThrustZ = 0.1 * lift;
    }

    // Breathing + direction-aware lean + cast twist & hit response
    const breathe = Math.sin(t * 2.2) * 0.012 * life;
    p.upper.rotation.x = 0.08 * this.smoothMoveZ * mv + upperPitchCast - 0.12 * hit;
    p.upper.rotation.y = upperTwistY + sinW * 0.055 * mv;
    p.upper.rotation.z = -0.075 * this.smoothMoveX * mv + sinW * 0.025 * mv;
    p.upper.scale.set(1 - breathe * 0.4, 1 + breathe, 1 - breathe * 0.4);

    // Right (free) arm natural counter-swing + cast gesture
    p.armR.rotation.x = sinW * 0.42 * strideDir + armRRx - 0.22 * charge;
    p.armR.rotation.z = armRRz - 0.48 * dead + Math.sin(t * 1.4) * 0.028 * life;

    // Left (staff) arm smoothly guides the crescent-moon staff
    p.armL.rotation.x = armLRx - 0.28 * charge - sinW * 0.18 * strideDir + Math.sin(t * 1.3) * 0.02 * life;
    p.armL.rotation.y = armLRy;
    p.armL.rotation.z = armLRz + 0.25 * dead;

    this.tmp
      .copy(p.handLocal)
      .applyQuaternion(p.armLAim.quaternion)
      .applyQuaternion(p.armL.quaternion)
      .add(p.armL.position);
    p.staff.position.copy(this.tmp);
    p.staff.position.y += staffLiftY;
    p.staff.position.z += staffThrustZ;
    p.staff.rotation.set(
      staffRx + 0.24 * charge + 0.04 * this.smoothMoveZ * mv,
      staffRy,
      staffRz + Math.sin(t * 1.1) * 0.02 * life + 0.3 * dead,
    );

    // Sweeping crescent slash ribbon & overhead arcane invocation halo
    p.castSlashMesh.visible = slashOpacity > 0.02;
    if (p.castSlashMesh.visible) {
      p.castSlashMat.opacity = slashOpacity;
      p.castSlashMesh.rotation.y = slashRotZ;
    }
    p.overheadHaloMesh.visible = haloOpacity > 0.02;
    if (p.overheadHaloMesh.visible) {
      p.overheadHaloMat.opacity = haloOpacity;
      p.overheadHaloMesh.scale.setScalar(haloScale);
      p.overheadHaloMesh.rotation.z = t * 4.5;
    }

    // Floating staff crystal, glow halo & orbiting starlight motes
    const powerGlow = Math.max(cast, isOverhead ? 1.0 : 0);
    p.crystal.position.y = this.crystalBaseY + Math.sin(t * 2.4) * 0.016 * life;
    p.crystal.rotation.y += dt * (1.2 + charge * 7 + powerGlow * 12) * life;
    const glow = 1 + charge * 0.8 + powerGlow * 1.35;
    p.crystalGlow.position.y = p.crystal.position.y;
    p.crystalGlow.scale.setScalar(glow);
    p.crystalGlowMat.opacity = (0.24 + charge * 0.35 + powerGlow * 0.45 + Math.sin(t * 3.1) * 0.04) * life;
    p.sparkleMat.opacity = 0.9 * life;
    const orbit = 0.2 + (isOverhead ? 0.14 : -charge * 0.07);
    p.staffSparkles.forEach((sp, i) => {
      const a = t * (1.6 + charge * 3.5 + (isOverhead ? 5.5 : 0)) + (i * Math.PI * 2) / p.staffSparkles.length;
      sp.position.set(
        Math.cos(a) * orbit,
        this.crystalBaseY + Math.sin(t * 3 + i) * 0.04,
        Math.sin(a) * orbit,
      );
      sp.rotation.y = a * 2;
      sp.scale.setScalar(0.75 + 0.35 * Math.sin(t * 5 + i * 1.7));
      sp.visible = alive;
    });
    p.bodySparkles.forEach((sp, i) => {
      const a = -t * 0.45 + i * Math.PI;
      sp.position.set(Math.cos(a) * 0.56, 0.3 + i * 0.25 + Math.sin(t * 1.3 + i) * 0.06, Math.sin(a) * 0.56);
      sp.rotation.y = t * 2;
      sp.scale.setScalar(0.6 + 0.4 * Math.abs(Math.sin(t * 2.2 + i * 2)));
      sp.visible = alive;
    });

    // Head tilt, look-up during overhead cast, & flinch
    p.head.rotation.z = Math.sin(t * 0.8) * 0.045 * life + Math.sin(t * 40) * 0.04 * hit;
    p.head.rotation.y = -upperTwistY * 0.45;
    p.head.rotation.x = (isOverhead ? -0.18 : -0.04 * cast) + 0.12 * hit + 0.3 * dead;

    // Seamless 2-texture anime blinking & hit wince
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blinkTimer = 2.4 + this.rnd() * 3.0;
      this.blinkT = 0.13;
    }
    if (this.blinkT > 0) {
      this.blinkT = Math.max(0, this.blinkT - dt);
    }
    const wantClosed = !alive || hit > 0.25 || this.blinkT > 0.01;
    if (wantClosed !== this.eyesClosed && p.faceOpenTex && p.faceBlinkTex) {
      this.eyesClosed = wantClosed;
      p.faceMat.map = wantClosed ? p.faceBlinkTex : p.faceOpenTex;
      p.faceMat.needsUpdate = true;
    }

    // Cat ear twitches
    this.earTimer -= dt;
    if (this.earTimer <= 0) {
      this.earTimer = 1.6 + this.rnd() * 3;
      this.earT = 0.22;
      this.earSide = this.rnd() > 0.5 ? 0 : 1;
    }
    this.earT = Math.max(0, this.earT - dt);
    p.ears.forEach((ear, i) => {
      const twitch = i === this.earSide && this.earT > 0 ? Math.sin((this.earT / 0.22) * Math.PI * 2) * 0.35 : 0;
      ear.rotation.x = -0.7 * hit - 0.12 * mv + 0.12 * charge - 0.9 * dead + twitch * 0.4;
      ear.rotation.z = (i === 0 ? -1 : 1) * (twitch * 0.5 + 0.5 * dead + 0.2 * hit);
    });

    // Witch hat bounce & dangling star charm pendulum
    p.hat.position.y = this.hatBaseY + 0.025 * cast + 0.012 * Math.abs(sinW) * mv;
    p.hat.rotation.x = this.hatBase.x - 0.05 * this.smoothMoveZ * mv - 0.05 * cast;
    p.hat.rotation.z = this.hatBase.z + Math.sin(t * 1.1) * 0.02 * life + 0.08 * hit;
    p.hatTip.rotation.z = Math.sin(t * 2.6) * 0.26 * life + p.head.rotation.z * 2;
    p.hatTip.rotation.x = 0.35 * mv + Math.sin(t * 2.1) * 0.12 * life;

    // Direction-aware cloth, hair & tail secondary motion
    const kx = s.knockLocalX;
    const kz = s.knockLocalZ;
    const trailX = -this.smoothMoveX * 0.11 * mv;
    const trailZ = -this.smoothMoveZ * 0.13 * mv;
    const overheadFlare = isOverhead ? 0.14 : 0;
    p.cloak.apply({
      time: t,
      freq: 3.0 + mv * 2.6,
      amp: (0.012 + 0.024 * mv + 0.032 * cast) * life,
      dx: trailX - kx * 0.18,
      dy: 0.04 * mv + overheadFlare * 0.4,
      dz: trailZ - kz * 0.18 + 0.03 * hit,
      flare: 0.06 * cast + 0.03 * mv + 0.05 * charge + overheadFlare,
    });
    p.hair.apply({
      time: t,
      freq: 1.8 + mv * 2.2,
      amp: (0.012 + 0.018 * mv) * life,
      dx: trailX * 0.9 - kx * 0.16,
      dy: 0.035 * mv + overheadFlare * 0.35,
      dz: trailZ * 0.85 - kz * 0.16 - 0.04 * cast,
      flare: 0.03 * cast + 0.04 * hit + overheadFlare * 0.7,
    });
    p.tail.apply({
      time: t,
      freq: 2.6 + mv * 1.8 + charge * 3,
      amp: alive ? 0.07 + 0.045 * mv + 0.06 * charge : 0,
      dx: trailX * 1.2 - kx * 0.2,
      dy: 0.05 * mv + 0.05 * hit - 0.1 * dead,
      dz: trailZ * 0.8 - kz * 0.2,
      flare: 0,
    });

    for (const g of p.glowStandard) {
      g.mat.emissiveIntensity = g.base * (1 - 0.85 * dead);
    }
  }
}

// ---------------------------------------------------------------------------
// Model assembly
// ---------------------------------------------------------------------------

export function buildWizardModel(
  palette: WizardColorPalette,
  role?: WizardFactionRole,
): WizardModelHandle {
  const pal = resolvePalette(palette, role);
  const kit = new MaterialKit();
  const root = new THREE.Group();
  root.name = 'StarWitchCatgirl';

  const skinMat = kit.standard({ color: SKIN, roughness: 0.55, metalness: 0 });
  const hairMat = kit.standard({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.5,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const earMat = kit.standard({
    color: new THREE.Color(pal.hairTop).multiplyScalar(0.92).getHex(),
    roughness: 0.58,
  });
  const earInnerMat = kit.standard({ color: EAR_INNER, roughness: 0.9 });
  const hatTopMat = kit.cloth(pal.hat, { roughness: 0.7, side: THREE.FrontSide });
  const hatConeMat = kit.cloth(pal.hat, { roughness: 0.7, side: THREE.DoubleSide });
  const ribbonMat = kit.cloth(pal.ribbon, { roughness: 0.52, side: THREE.DoubleSide });
  const robeMat = kit.cloth(pal.robe, { side: THREE.DoubleSide });
  const cloakTex = createCloakTexture(pal.robe, pal.trim);
  const cloakMat = kit.cloth(cloakTex ? 0xffffff : pal.robe, { map: cloakTex, side: THREE.FrontSide });
  const liningTex = createLiningTexture(pal.lining);
  const liningMat = kit.cloth(liningTex ? 0xffffff : pal.lining, {
    map: liningTex,
    side: THREE.BackSide,
    roughness: 0.84,
  });
  const dressMat = kit.cloth(pal.dress, { roughness: 0.8, side: THREE.DoubleSide });
  const laceMat = kit.cloth(LACE, { roughness: 0.85, side: THREE.DoubleSide });
  const leatherMat = kit.standard({ color: pal.leather, roughness: 0.55, metalness: 0.18 });
  const bootMat = kit.standard({ color: BOOT, roughness: 0.48, metalness: 0.16 });
  const soleMat = kit.standard({ color: SOLE, roughness: 0.8 });
  const stripeTex = createStripeTexture(pal.stockingA, pal.stockingB);
  const stockingMat = kit.cloth(stripeTex ? 0xffffff : pal.stockingA, { map: stripeTex, roughness: 0.78 });
  const trimMat = kit.metal(pal.trim);
  const silverMat = kit.metal(SILVER);
  const woodMat = kit.standard({ color: WOOD, roughness: 0.84, metalness: 0.03 });
  const bookMat = kit.standard({ color: new THREE.Color(pal.leather).multiplyScalar(0.85).getHex(), roughness: 0.58 });

  const crystalMat = new THREE.MeshStandardMaterial({
    color: pal.crystal,
    emissive: pal.crystal,
    emissiveIntensity: 0.95,
    roughness: 0.15,
    metalness: 0.1,
    flatShading: true,
  });
  const potionAqua = kit.glow(0x67e8f9, 0.8, { transparent: true, opacity: 0.92 });
  const potionViolet = kit.glow(0xd98bff, 0.8, { transparent: true, opacity: 0.92 });
  const gemMat = kit.glow(pal.crystal, 0.95);

  const starGeo = createStarGeometry(0.052, 0.018, 0.012);
  const smallStarGeo = createStarGeometry(0.03, 0.011, 0.008);

  // ---------------- Lower body (legs, boots, layered skirt, fluffy cat tail) ----------------
  const lower = new THREE.Group();
  root.add(lower);

  const legs: THREE.Group[] = [];
  const knees: THREE.Group[] = [];
  for (const side of [1, -1]) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.086, 0.64, 0);
    lower.add(hip);
    legs.push(hip);

    // Upper thigh striped stocking + smooth knee cap so bending never shows a gap
    addMesh(hip, new THREE.CylinderGeometry(0.064, 0.051, 0.36, 14), stockingMat, { y: -0.12 });
    addMesh(hip, new THREE.SphereGeometry(0.05, 12, 8), stockingMat, { y: -0.3 });

    const knee = new THREE.Group();
    knee.position.set(0, -0.3, 0);
    hip.add(knee);
    knees.push(knee);

    // Lower shin stocking bridging into boot cuff
    addMesh(knee, new THREE.CylinderGeometry(0.05, 0.045, 0.14, 12), stockingMat, { y: -0.06 });

    const boot = new THREE.Group();
    boot.position.y = -0.34;
    knee.add(boot);
    addMesh(boot, new THREE.CylinderGeometry(0.064, 0.059, 0.21, 12), bootMat, { y: 0.165 });
    // Folded medieval boot cuff
    addMesh(boot, new THREE.CylinderGeometry(0.08, 0.071, 0.068, 12), bootMat, { y: 0.275 });
    addMesh(boot, new THREE.SphereGeometry(0.065, 12, 8), bootMat, { y: 0.05, z: 0.045, sx: 0.95, sy: 0.62, sz: 1.72 });
    // Curled witch-boot toe
    addMesh(
      boot,
      createTaperedTube(
        curve([
          [0, 0.05, 0.135],
          [0, 0.06, 0.188],
          [0, 0.102, 0.214],
          [0, 0.128, 0.19],
        ]),
        (t) => 0.035 * (1 - t) + 0.006,
        { tubularSegments: 10, radialSegments: 8, capEnd: true },
      ),
      bootMat,
    );
    addMesh(boot, new THREE.BoxGeometry(0.11, 0.022, 0.2), soleMat, { y: 0.011, z: 0.035 });
    addMesh(boot, new THREE.BoxGeometry(0.07, 0.05, 0.06), soleMat, { y: 0.025, z: -0.035 });
    // Upper cuff & ankle four-point star buckles
    addMesh(boot, smallStarGeo, silverMat, { y: 0.268, z: 0.078 });
    addMesh(boot, smallStarGeo, silverMat, { y: 0.115, z: 0.076, rx: -0.25, sx: 0.85, sy: 0.85, sz: 0.85 });
  }
  const [legL, legR] = legs;
  const [kneeL, kneeR] = knees;

  addMesh(
    lower,
    lathe([[0.395, 0.57], [0.365, 0.62], [0.295, 0.72], [0.22, 0.84], [0.17, 0.93], [0.15, 0.99]], 0),
    dressMat,
    { receive: true },
  );
  addMesh(lower, new THREE.TorusGeometry(0.382, 0.008, 4, 24), trimMat, { y: 0.59, rx: Math.PI / 2 });
  addMesh(lower, lathe([[0.425, 0.53], [0.405, 0.56], [0.355, 0.62], [0.295, 0.7]], 0), laceMat);
  addMesh(lower, new THREE.TorusGeometry(0.425, 0.015, 5, 28), laceMat, { y: 0.534, rx: Math.PI / 2 });

  const tailData = createTailGeometry(pal);
  const tailMesh = addMesh(lower, tailData.geo, hairMat);
  tailMesh.frustumCulled = false;

  // ---------------- Upper body ----------------
  const upper = new THREE.Group();
  upper.position.y = UPPER_Y;
  root.add(upper);
  const u = (y: number): number => y - UPPER_Y;

  // Leather corset + criss-cross front lacing + waist belt with front buckle & back moon-star chain
  addMesh(upper, lathe([[0.166, 0.88], [0.155, 0.94], [0.146, 1.0], [0.16, 1.08], [0.174, 1.13]], UPPER_Y), leatherMat, {
    receive: true,
  });
  for (let row = 0; row < 3; row++) {
    const ly = u(0.955 + row * 0.05);
    addMesh(upper, new THREE.BoxGeometry(0.082, 0.008, 0.008), trimMat, { y: ly, z: 0.158, rz: 0.36 });
    addMesh(upper, new THREE.BoxGeometry(0.082, 0.008, 0.008), trimMat, { y: ly, z: 0.158, rz: -0.36 });
  }
  addMesh(upper, new THREE.TorusGeometry(0.173, 0.021, 5, 20), leatherMat, { y: u(0.895), rx: Math.PI / 2 });
  addMesh(upper, new THREE.TorusGeometry(0.024, 0.006, 4, 12), trimMat, { y: u(0.895), z: 0.188 });

  // Cream bodice + neck choker with star charm
  addMesh(upper, lathe([[0.17, 1.1], [0.19, 1.17], [0.19, 1.24], [0.15, 1.31], [0.06, 1.36]], UPPER_Y), dressMat, {
    receive: true,
  });
  addMesh(upper, new THREE.CylinderGeometry(0.042, 0.046, 0.12, 10), skinMat, { y: u(1.38) });
  addMesh(upper, new THREE.TorusGeometry(0.047, 0.009, 6, 16), leatherMat, { y: u(1.368), rx: Math.PI / 2 });
  addMesh(upper, smallStarGeo, silverMat, { y: u(1.335), z: 0.054, sx: 0.65, sy: 0.65, sz: 0.65 });

  // Shoulder capelet (open front) with metallic border & folded back hood
  const capeOpen = 0.4;
  addMesh(
    upper,
    lathe(
      [[0.312, 1.12], [0.3, 1.17], [0.27, 1.24], [0.2, 1.31], [0.1, 1.36], [0.06, 1.38]],
      UPPER_Y,
      24,
      capeOpen,
      Math.PI * 2 - capeOpen * 2,
    ),
    robeMat,
    { receive: true },
  );
  addMesh(
    upper,
    createTaperedTube(new ArcCurve3(0.314, u(1.116), capeOpen, Math.PI * 2 - capeOpen * 2), () => 0.013, {
      tubularSegments: 36,
      radialSegments: 5,
    }),
    trimMat,
  );
  addMesh(upper, new THREE.SphereGeometry(0.12, 12, 8), robeMat, { y: u(1.31), z: -0.13, sx: 1.05, sy: 0.55, sz: 0.52 });
  addMesh(upper, smallStarGeo, trimMat, { y: u(1.2), z: -0.265, ry: Math.PI, sx: 0.9, sy: 0.9, sz: 0.9 });

  // Four-point star collar clasp + gem
  const broochCrescentGeo = createCrescentGeometry(0.14, 0.88, 0.05, 0.028);
  addMesh(upper, starGeo, silverMat, { y: u(1.285), z: 0.19, sx: 1.1, sy: 1.1, sz: 1.1 });
  addMesh(upper, new THREE.OctahedronGeometry(0.014, 0), gemMat, { y: u(1.285), z: 0.2 });

  // Back waist dangling chain with silver crescent moon & star charm (matching Back View)
  addMesh(
    upper,
    createTaperedTube(
      curve([
        [0.01, u(0.89), -0.19],
        [-0.05, u(0.83), -0.23],
        [-0.1, u(0.76), -0.27],
      ]),
      () => 0.004,
      { tubularSegments: 8, radialSegments: 4 },
    ),
    silverMat,
  );
  addMesh(upper, broochCrescentGeo, silverMat, {
    x: -0.105,
    y: u(0.74),
    z: -0.28,
    ry: Math.PI,
    rz: 0.4,
    sx: 0.28,
    sy: 0.28,
    sz: 0.35,
  });
  addMesh(upper, smallStarGeo, silverMat, { x: 0.06, y: u(0.77), z: -0.25, ry: Math.PI, sx: 0.7, sy: 0.7, sz: 0.7 });

  // Split-back cloak with rune exterior & starry night interior
  const cloakData = createCloakGeometry();
  const cloakOuter = addMesh(upper, cloakData.geo, cloakMat, { receive: true });
  const cloakInner = addMesh(upper, cloakData.geo, liningMat);
  cloakOuter.frustumCulled = false;
  cloakInner.frustumCulled = false;

  // Belt trinkets: two glowing potion vials on right hip (-X), chained grimoire on left hip (+X)
  const potions: Array<[number, number, number, number, THREE.MeshStandardMaterial]> = [
    [-0.115, 0.85, 0.185, 0.038, potionAqua],
    [-0.065, 0.835, 0.212, 0.033, potionViolet],
  ];
  for (const [x, y, z, r, mat] of potions) {
    addMesh(upper, new THREE.SphereGeometry(r, 10, 8), mat, { x, y: u(y), z });
    addMesh(upper, new THREE.CylinderGeometry(0.011, 0.013, 0.03, 6), laceMat, { x, y: u(y + r + 0.01), z });
    addMesh(upper, new THREE.CylinderGeometry(0.014, 0.014, 0.02, 6), woodMat, { x, y: u(y + r + 0.03), z });
  }
  const book = new THREE.Group();
  book.position.set(0.115, u(0.79), 0.225);
  book.rotation.set(-0.28, 0.32, -0.12);
  upper.add(book);
  addMesh(book, new THREE.BoxGeometry(0.105, 0.135, 0.038), bookMat);
  addMesh(book, new THREE.BoxGeometry(0.095, 0.124, 0.04), laceMat, { x: 0.006 });
  addMesh(book, smallStarGeo, silverMat, { z: 0.022, sx: 1.05, sy: 1.05, sz: 1.05 });
  addMesh(
    upper,
    createTaperedTube(
      curve([
        [0.095, u(0.895), 0.165],
        [0.108, u(0.855), 0.2],
        [0.115, u(0.825), 0.22],
      ]),
      () => 0.0045,
      { tubularSegments: 6, radialSegments: 4 },
    ),
    silverMat,
  );

  // ---------------- Arms (wide rune-trimmed bell sleeves + sculpted 5-finger anime hands) ----------------
  const buildArm = (
    side: number,
    dir: THREE.Vector3,
    holdingStaff: boolean,
  ): { pivot: THREE.Group; aim: THREE.Group } => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.2, u(1.25), 0);
    upper.add(pivot);
    const aim = new THREE.Group();
    aim.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().normalize());
    pivot.add(aim);
    addMesh(aim, new THREE.CylinderGeometry(0.052, 0.072, 0.3, 10), robeMat, { y: -0.15 });
    addMesh(aim, lathe([[0.132, -0.43], [0.106, -0.38], [0.08, -0.31], [0.065, -0.27]], 0, 16), robeMat);
    addMesh(aim, new THREE.TorusGeometry(0.126, 0.015, 4, 14), laceMat, { y: -0.426, rx: Math.PI / 2 });
    addMesh(aim, new THREE.TorusGeometry(0.118, 0.008, 4, 14), trimMat, { y: -0.394, rx: Math.PI / 2 });
    const hand = buildAnimeHand(side, skinMat, holdingStaff);
    hand.position.set(0, -0.425, 0.008);
    aim.add(hand);
    return { pivot, aim };
  };
  const armR = buildArm(-1, new THREE.Vector3(-0.32, -0.94, 0.1), false);
  const armL = buildArm(1, new THREE.Vector3(0.24, -0.21, 0.46), true);
  const handLocal = new THREE.Vector3(0, -0.445, 0.015);

  // ---------------- Crescent-Moon Crystal Staff ----------------
  const staff = new THREE.Group();
  upper.add(staff);
  addMesh(
    staff,
    createTaperedTube(
      curve([
        [0, -0.99, 0],
        [0.014, -0.62, -0.008],
        [-0.012, -0.25, 0.01],
        [0.01, 0.1, -0.006],
        [-0.014, 0.36, 0.008],
        [0, 0.535, 0],
      ]),
      (t) => (0.026 - 0.005 * t + 0.012 * Math.pow(t, 6)) * (1 + 0.11 * Math.sin(t * 36)),
      { tubularSegments: 24, radialSegments: 6, capEnd: true },
    ),
    woodMat,
  );
  // Sculpted wooden/silver cradle connecting the staff shaft into the crescent base
  addMesh(staff, new THREE.CylinderGeometry(0.036, 0.024, 0.055, 8), silverMat, { y: 0.535 });
  const staffCrescentGeo = createCrescentGeometry(0.145, 0.86, 0.05, 0.03);
  addMesh(staff, staffCrescentGeo, silverMat, { y: 0.65, rz: Math.PI / 2 });
  const crystal = addMesh(staff, new THREE.OctahedronGeometry(0.052, 0), crystalMat, { y: 0.695, sy: 1.65 });
  const crystalGlowMat = new THREE.MeshBasicMaterial({
    color: pal.crystal,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const crystalGlow = addMesh(staff, new THREE.SphereGeometry(0.105, 12, 8), crystalGlowMat, { y: 0.695, shadow: false });
  const sparkleMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(pal.crystal).lerp(new THREE.Color(0xffffff), 0.55),
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sparkleGeo = new THREE.OctahedronGeometry(0.024, 0);
  const staffSparkles = [0, 1, 2].map(() => addMesh(staff, sparkleGeo, sparkleMat, { y: 0.72, shadow: false }));
  const bodySparkles = [0, 1].map(() => addMesh(upper, sparkleGeo, sparkleMat, { shadow: false }));

  // Grand-Mage Cast VFX: glowing sweeping slash ribbon (sweep) & spinning skyward rune halo (overhead)
  const castSlashMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(pal.crystal).lerp(new THREE.Color(0xffffff), 0.35),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const slashGeo = new THREE.RingGeometry(0.68, 1.08, 24, 1, -Math.PI * 0.38, Math.PI * 0.76);
  slashGeo.rotateX(-Math.PI / 2);
  const castSlashMesh = addMesh(upper, slashGeo, castSlashMat, { y: u(1.22), z: 0.12, rx: 0.18, shadow: false });
  castSlashMesh.visible = false;

  const overheadHaloMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(pal.crystal).lerp(new THREE.Color(0xfffbeb), 0.3),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const overheadHaloGeo = new THREE.RingGeometry(0.46, 0.68, 32);
  overheadHaloGeo.rotateX(-Math.PI / 2);
  const overheadHaloMesh = addMesh(staff, overheadHaloGeo, overheadHaloMat, { y: 0.695, shadow: false });
  overheadHaloMesh.visible = false;

  // ---------------- Sculpted Anime Head & High-Res Canvas Heterochromia Face ----------------
  const head = new THREE.Group();
  head.position.y = u(NECK_Y);
  upper.add(head);
  const hc = HEAD_CENTER;

  const faceOpenTex = createAnimeFaceTexture(false);
  const faceBlinkTex = createAnimeFaceTexture(true);
  const faceMat = kit.standard({
    color: faceOpenTex ? 0xffffff : SKIN,
    map: faceOpenTex,
    roughness: 0.58,
    metalness: 0,
  });
  addMesh(head, createAnimeHeadGeometry(), faceMat, { x: hc.x, y: hc.y, z: hc.z, receive: false });

  const hairData = createHairGeometry(pal);
  const hairMesh = addMesh(head, hairData.geo, hairMat, { receive: true });
  hairMesh.frustumCulled = false;
  for (const side of [1, -1]) {
    const clipDir = new THREE.Vector3(side * 0.6, 0, 0.8);
    const clip = addMesh(head, starGeo, silverMat, { x: side * 0.202, y: 0.215, z: 0.03 });
    clip.quaternion.copy(faceQuat(clipDir));
  }

  // ---------------- Crooked Floppy Witch Hat (Tilted Back for Top-Down Face Readability) ----------------
  const hat = new THREE.Group();
  hat.position.set(0, HAT_LOCAL_Y + 0.015, -0.025);
  hat.rotation.set(-0.22, 0, -0.05);
  head.add(hat);

  const brimGeo = createFloppyBrimGeometry(0.15, 0.41);
  addMesh(hat, brimGeo, hatTopMat, { receive: true });
  addMesh(hat, brimGeo, liningMat, { shadow: false });
  addMesh(hat, new THREE.TorusGeometry(0.406, 0.0085, 4, 32), trimMat, { y: -0.03, rx: Math.PI / 2 });

  // Crooked cone tip bends toward +X (character's left / staff side) and -Z (back), matching all 3 turnaround views
  const conePath = curve([
    [0, -0.01, 0],
    [0, 0.16, -0.006],
    [0.01, 0.32, -0.035],
    [0.055, 0.44, -0.09],
    [0.125, 0.485, -0.17],
    [0.195, 0.44, -0.24],
  ]);
  addMesh(
    hat,
    createTaperedTube(conePath, (t) => 0.205 * Math.pow(1 - t, 1.15) + 0.01, {
      tubularSegments: 22,
      radialSegments: 14,
      capEnd: true,
    }),
    hatConeMat,
    { receive: true },
  );
  addMesh(hat, new THREE.CylinderGeometry(0.202, 0.217, 0.082, 20, 1, true), ribbonMat, { y: 0.042 });

  // Silver four-point stars on the ribbon band (prominent star below left ear + back-right accent)
  for (const [phi, scale] of [
    [0.95, 1.25],
    [-0.5, 0.85],
    [2.85, 0.8],
  ] as const) {
    const s = addMesh(hat, starGeo, silverMat, {
      x: Math.sin(phi) * 0.224,
      y: 0.044,
      z: Math.cos(phi) * 0.224,
      sx: scale,
      sy: scale,
      sz: scale,
    });
    s.quaternion.copy(faceQuat(new THREE.Vector3(Math.sin(phi), 0, Math.cos(phi))));
  }

  // Dangling star charm swinging from the crooked hat tip
  const hatTip = new THREE.Group();
  hatTip.position.copy(conePath.getPointAt(1));
  hat.add(hatTip);
  addMesh(hatTip, new THREE.CylinderGeometry(0.004, 0.004, 0.065, 4), silverMat, { y: -0.032 });
  addMesh(hatTip, smallStarGeo, silverMat, { y: -0.078, sx: 1.35, sy: 1.35, sz: 1.35 });

  // Cat ears poking cleanly through slits in the hat crown
  const ears: THREE.Group[] = [];
  for (const side of [1, -1]) {
    const mount = new THREE.Group();
    mount.position.set(side * 0.132, 0.072, 0.005);
    mount.rotation.set(-0.06, 0, -side * 0.44);
    hat.add(mount);
    const ear = new THREE.Group();
    mount.add(ear);
    ears.push(ear);
    const outer = new THREE.ConeGeometry(0.078, 0.178, 4, 1);
    outer.rotateY(Math.PI / 4);
    outer.translate(0, 0.089, 0);
    addMesh(ear, outer, earMat, { sz: 0.55 });
    const inner = new THREE.ConeGeometry(0.052, 0.126, 4, 1);
    inner.rotateY(Math.PI / 4);
    inner.translate(0, 0.063, 0);
    addMesh(ear, inner, earInnerMat, { z: 0.023, sz: 0.35 });
  }

  // ---------------- Finalise ----------------
  const rig = new WizardAnimRig({
    lower,
    legL,
    kneeL,
    legR,
    kneeR,
    upper,
    head,
    faceMat,
    faceOpenTex,
    faceBlinkTex,
    hat,
    hatTip,
    ears,
    armL: armL.pivot,
    armLAim: armL.aim,
    armR: armR.pivot,
    handLocal,
    staff,
    crystal,
    crystalGlow,
    crystalGlowMat,
    castSlashMesh,
    castSlashMat,
    overheadHaloMesh,
    overheadHaloMat,
    staffSparkles,
    bodySparkles,
    sparkleMat,
    cloak: new SwayDeformer(cloakData.geo, cloakData.weights, cloakData.phases),
    hair: new SwayDeformer(hairData.geo, hairData.weights, hairData.phases),
    tail: new SwayDeformer(tailData.geo, tailData.weights, tailData.phases),
    glowStandard: kit.glowStandard,
  });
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

  let triangleCount = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const g = obj.geometry as THREE.BufferGeometry;
      triangleCount += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    }
  });

  return {
    group: root,
    flashMaterials: kit.flash,
    baseMaterialColors: kit.baseColors,
    staffGroup: staff,
    staffCrystalMat: crystalMat,
    animParts: rig,
    triangleCount: Math.round(triangleCount),
  };
}
