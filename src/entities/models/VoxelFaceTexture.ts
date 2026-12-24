import * as THREE from 'three';

export type FaceExpression = 'idle' | 'cast' | 'hurt' | 'dead' | 'victory';
export type FaceArchetype = 'neon_cat' | 'deepseek_chan' | 'claude_chan' | 'gpt_chan';

export interface VoxelFaceTheme {
  archetype: FaceArchetype;
  eyeLeftDark: number;
  eyeLeftMain: number;
  eyeLeftGlow: number;
  eyeRightDark: number;
  eyeRightMain: number;
  eyeRightGlow: number;
  hairTop: number;
  blush: number;
}

export interface VoxelFaceController {
  texture: THREE.CanvasTexture;
  material: THREE.MeshStandardMaterial;
  setExpression(expr: FaceExpression, blinking?: boolean): void;
  dispose(): void;
}

const CANVAS_W = 256;
const CANVAS_H = 196;
// Crisp 4x sub-voxel pixel-art face resolution (matches 10 x 7.6 body voxels 1:1!)
const PIXEL_W = 40;
const PIXEL_H = 31;

// Nendoroid / Genshin-Chibi golden-ratio landmarks on the 256x196 face plane:
// Big expressive eyes (~64x74px each) with ~1 eye-width nose bridge between them!
const LEFT_EYE_X = 66;
const RIGHT_EYE_X = 190;
const EYE_Y = 104;
const EYE_RX = 31;
const EYE_RY = 37;

function hexStr(hex: number, alpha = 1): string {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  color: string,
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Draws a large, glossy, warm Nendoroid-style anime chibi eye.
 * Avoids uncanny valley by filling the eye shape with a lush jewel iris + thick curved
 * dark anime upper lash + big lively specular highlights (NO creepy full white sclera ring).
 */
function drawChibiAnimeEye(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  isLeft: boolean,
  darkHex: number,
  mainHex: number,
  glowHex: number,
  archetype: FaceArchetype,
  focused: boolean,
  regalHalfLid: boolean,
): void {
  const rx = EYE_RX;
  const ry = focused ? EYE_RY - 3 : EYE_RY;
  const outerDir = isLeft ? -1 : 1;

  ctx.save();

  // 1. Soft tiny white sclera corner ONLY peeking cleanly at outer-lower edge (gives anime warmth, never creepy!)
  ctx.fillStyle = 'rgba(255, 252, 254, 0.96)';
  ctx.beginPath();
  ctx.ellipse(cx + outerDir * 3.5, cy + 4, rx + 2.5, ry * 0.84, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. Large rounded-oval anime jewel iris filling almost the entire eye opening
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy + 2, rx - 1, ry * 0.92, 0, 0, Math.PI * 2);
  ctx.clip();

  // Rich saturated multi-stop vertical anime iris gradient
  const irisGrad = ctx.createLinearGradient(cx, cy - ry, cx, cy + ry);
  irisGrad.addColorStop(0.0, hexStr(darkHex));
  irisGrad.addColorStop(0.28, hexStr(darkHex));
  irisGrad.addColorStop(0.58, hexStr(mainHex));
  irisGrad.addColorStop(0.86, hexStr(glowHex));
  irisGrad.addColorStop(1.0, '#fff9fc');
  ctx.fillStyle = irisGrad;
  ctx.fillRect(cx - rx - 2, cy - ry - 2, (rx + 2) * 2, (ry + 2) * 2);

  // Soft dark upper-lid shading gradient for glossy anime depth
  const shadowGrad = ctx.createLinearGradient(cx, cy - ry, cx, cy + 4);
  shadowGrad.addColorStop(0.0, hexStr(darkHex, 0.85));
  shadowGrad.addColorStop(0.55, hexStr(darkHex, 0.35));
  shadowGrad.addColorStop(1.0, hexStr(darkHex, 0));
  ctx.fillStyle = shadowGrad;
  ctx.fillRect(cx - rx - 2, cy - ry - 2, (rx + 2) * 2, ry + 8);

  // Bright luminous lower-iris anime U-crescent glow
  const lowerGlow = ctx.createRadialGradient(cx, cy + ry * 0.56, 3, cx, cy + ry * 0.56, rx * 0.95);
  lowerGlow.addColorStop(0.0, '#ffffff');
  lowerGlow.addColorStop(0.32, hexStr(glowHex, 0.95));
  lowerGlow.addColorStop(0.75, hexStr(glowHex, 0.25));
  lowerGlow.addColorStop(1.0, hexStr(glowHex, 0));
  ctx.fillStyle = lowerGlow;
  ctx.beginPath();
  ctx.ellipse(cx, cy + ry * 0.5, rx * 0.84, ry * 0.48, 0, 0, Math.PI * 2);
  ctx.fill();

  // Soft blended centered pupil (large & gentle, never a tiny staring marble!)
  ctx.fillStyle = hexStr(darkHex, 0.78);
  ctx.beginPath();
  if (archetype === 'gpt_chan') {
    ctx.ellipse(cx, cy + 3, focused ? 7.5 : 9.2, focused ? 15.5 : 17.5, 0, 0, Math.PI * 2);
  } else {
    ctx.ellipse(cx, cy + 3, focused ? 10.5 : 12.2, focused ? 13.0 : 15.0, 0, 0, Math.PI * 2);
  }
  ctx.fill();

  // Regal half-lidded upper skin veil for GPT 娘's triumphant confident victory gaze
  if (regalHalfLid) {
    ctx.fillStyle = '#ffece4';
    ctx.fillRect(cx - rx - 6, cy - ry - 6, (rx + 6) * 2, ry * 0.66);
  }

  // BIG lively anime specular highlights (makes eyes look sparkling, cute, and alive!)
  const hlShiftY = regalHalfLid ? 11 : 0;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.ellipse(cx - 11.5, cy - 11.5 + hlShiftY, 10.5, 8.2, -0.32, 0, Math.PI * 2);
  ctx.fill();

  // Secondary crisp lower-right sparkle dot
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.beginPath();
  ctx.arc(cx + 12.5, cy + 14.5, 4.6, 0, Math.PI * 2);
  ctx.fill();

  // Extra dainty inner star sparkle for Gemini 娘!
  if (archetype === 'neon_cat') {
    drawFourPointStar(ctx, cx + 10.5, cy - 12.0 + hlShiftY, 6.2, 2.2, 'rgba(255, 255, 255, 0.96)');
  }

  ctx.restore(); // end iris clip

  // 3. Soft thin iris outline so the big jewel eye separates cleanly from skin
  ctx.strokeStyle = hexStr(darkHex, 0.55);
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.ellipse(cx, cy + 2, rx - 1, ry * 0.92, 0, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  // 4. Bold, silky, curved dark anime upper eyelash arch with cute outer flick!
  const lashY = regalHalfLid ? cy - ry * 0.28 : cy - ry * 0.78;
  ctx.strokeStyle = '#24182e';
  ctx.lineCap = 'round';
  ctx.lineWidth = regalHalfLid ? 7.8 : 9.2;
  ctx.beginPath();
  ctx.moveTo(cx - outerDir * (rx * 0.86), lashY + 12);
  ctx.quadraticCurveTo(cx + outerDir * 2, lashY - 8, cx + outerDir * (rx + 4.5), lashY + 11);
  ctx.stroke();

  // Cute upturned anime outer lash wing
  ctx.lineWidth = 5.0;
  ctx.beginPath();
  ctx.moveTo(cx + outerDir * (rx + 2), lashY + 9);
  ctx.lineTo(cx + outerDir * (rx + 10), lashY + 2);
  ctx.stroke();

  ctx.restore();
}

function drawHappyClosedEye(ctx: CanvasRenderingContext2D, cx: number, cy: number, archHeight = 22): void {
  ctx.save();
  ctx.strokeStyle = '#251930';
  ctx.lineWidth = 8.0;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 28, cy + 8);
  ctx.quadraticCurveTo(cx, cy - archHeight, cx + 28, cy + 8);
  ctx.stroke();
  ctx.restore();
}

function drawBlinkEye(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.save();
  ctx.strokeStyle = '#251930';
  ctx.lineWidth = 6.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 27, cy + 6);
  ctx.quadraticCurveTo(cx, cy + 16, cx + 27, cy + 6);
  ctx.stroke();
  ctx.restore();
}

function drawHurtEye(ctx: CanvasRenderingContext2D, cx: number, cy: number, isLeft: boolean): void {
  ctx.save();
  ctx.strokeStyle = '#251930';
  ctx.lineWidth = 7.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const dir = isLeft ? 1 : -1;
  ctx.beginPath();
  ctx.moveTo(cx - dir * 21, cy - 17);
  ctx.lineTo(cx + dir * 18, cy + 2);
  ctx.lineTo(cx - dir * 21, cy + 21);
  ctx.stroke();
  ctx.restore();
}

function drawDeadEye(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.save();
  ctx.strokeStyle = '#2f2138';
  ctx.lineWidth = 7.8;
  ctx.lineCap = 'round';
  const r = 19;
  ctx.beginPath();
  ctx.moveTo(cx - r, cy - r);
  ctx.lineTo(cx + r, cy + r);
  ctx.moveTo(cx + r, cy - r);
  ctx.lineTo(cx - r, cy + r);
  ctx.stroke();
  ctx.restore();
}

function drawBlush(ctx: CanvasRenderingContext2D, blushHex: number, intensity = 1.0): void {
  for (const bx of [44, 212]) {
    const by = 148;
    const grad = ctx.createRadialGradient(bx, by, 3, bx, by, 30);
    grad.addColorStop(0, hexStr(blushHex, Math.min(0.88, 0.72 * intensity)));
    grad.addColorStop(0.55, hexStr(blushHex, Math.min(0.45, 0.34 * intensity)));
    grad.addColorStop(1, hexStr(blushHex, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(bx, by, 30, 16, 0, 0, Math.PI * 2);
    ctx.fill();

    // Two tiny cute anime blush diagonal strokes
    ctx.strokeStyle = hexStr(blushHex, Math.min(0.8, 0.62 * intensity));
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx - 7, by + 4);
    ctx.lineTo(bx - 2, by - 4);
    ctx.moveTo(bx + 3, by + 4);
    ctx.lineTo(bx + 8, by - 4);
    ctx.stroke();
  }
}

function drawEyebrows(
  ctx: CanvasRenderingContext2D,
  hairHex: number,
  mode: 'soft' | 'focused' | 'happy' | 'hurt',
): void {
  ctx.save();
  ctx.strokeStyle = hexStr(hairHex, 0.78);
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';

  for (const isLeft of [true, false]) {
    const cx = isLeft ? LEFT_EYE_X : RIGHT_EYE_X;
    const dir = isLeft ? 1 : -1;
    ctx.beginPath();
    if (mode === 'focused') {
      ctx.moveTo(cx - dir * 18, 52);
      ctx.lineTo(cx + dir * 16, 62);
    } else if (mode === 'happy') {
      ctx.moveTo(cx - 17, 56);
      ctx.quadraticCurveTo(cx, 46, cx + 17, 56);
    } else if (mode === 'hurt') {
      ctx.moveTo(cx - dir * 18, 62);
      ctx.lineTo(cx + dir * 16, 52);
    } else {
      ctx.moveTo(cx - 16, 57);
      ctx.quadraticCurveTo(cx, 52, cx + 16, 57);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawMouth(
  ctx: CanvasRenderingContext2D,
  archetype: FaceArchetype,
  expr: FaceExpression,
): void {
  const mx = CANVAS_W * 0.5;
  const my = 152;

  ctx.save();
  ctx.strokeStyle = '#c45b69';
  ctx.lineWidth = 4.0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (expr === 'victory') {
    if (archetype === 'gpt_chan') {
      // Confident triumphant dragon-mage smirk
      ctx.beginPath();
      ctx.moveTo(mx - 13, my + 1);
      ctx.quadraticCurveTo(mx + 2, my + 8, mx + 15, my - 4);
      ctx.stroke();
    } else if (archetype === 'neon_cat') {
      // Super lively laughing cat grin with bright pink tongue + cheeky little fang!
      ctx.fillStyle = '#f0677c';
      ctx.beginPath();
      ctx.moveTo(mx - 18, my - 4);
      ctx.quadraticCurveTo(mx, my - 2, mx + 18, my - 4);
      ctx.quadraticCurveTo(mx + 14, my + 20, mx, my + 20);
      ctx.quadraticCurveTo(mx - 14, my + 20, mx - 18, my - 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Sweet pink inner tongue peek
      ctx.fillStyle = '#ffb4c4';
      ctx.beginPath();
      ctx.ellipse(mx, my + 13, 9, 4.8, 0, 0, Math.PI * 2);
      ctx.fill();
      // Crisp white little cat fang on upper-right corner!
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(mx + 5, my - 3);
      ctx.lineTo(mx + 13, my - 3);
      ctx.lineTo(mx + 9, my + 6);
      ctx.closePath();
      ctx.fill();
    } else {
      // Joyful adorable anime cheering open smile (cute rounded D-shape with soft pink tongue!)
      ctx.fillStyle = '#f07182';
      ctx.beginPath();
      ctx.moveTo(mx - 15, my - 3);
      ctx.quadraticCurveTo(mx, my - 5, mx + 15, my - 3);
      ctx.quadraticCurveTo(mx + 12, my + 17, mx, my + 17);
      ctx.quadraticCurveTo(mx - 12, my + 17, mx - 15, my - 3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Cute inner pink tongue glow
      ctx.fillStyle = '#ffb3bf';
      ctx.beginPath();
      ctx.ellipse(mx, my + 11, 7.5, 4.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (expr === 'cast') {
    // Cute determined open chant "o"
    ctx.fillStyle = '#eb7c8a';
    ctx.beginPath();
    ctx.ellipse(mx, my + 3, 7.5, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (expr === 'hurt') {
    // Cute flustered wavy mouth
    ctx.beginPath();
    ctx.moveTo(mx - 12, my + 3);
    ctx.quadraticCurveTo(mx - 6, my - 4, mx, my + 3);
    ctx.quadraticCurveTo(mx + 6, my + 10, mx + 12, my + 3);
    ctx.stroke();
  } else if (expr === 'dead') {
    // Hilarious dizzy knocked-out open mouth
    ctx.fillStyle = '#d47987';
    ctx.beginPath();
    ctx.ellipse(mx, my + 4, 10.5, 7.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    // Idle: cute dainty anime smile tailored to each AI-girl!
    if (archetype === 'neon_cat') {
      // Lively mischievous happy open cat grin with cute little fang (小虎牙)!
      ctx.fillStyle = '#ef6a7e';
      ctx.beginPath();
      ctx.moveTo(mx - 15, my - 3);
      ctx.quadraticCurveTo(mx - 6, my + 1, mx, my - 2);
      ctx.quadraticCurveTo(mx + 6, my + 1, mx + 15, my - 3);
      ctx.quadraticCurveTo(mx + 12, my + 15, mx, my + 15);
      ctx.quadraticCurveTo(mx - 12, my + 15, mx - 15, my - 3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Sweet light-pink tongue peek
      ctx.fillStyle = '#ffb3c3';
      ctx.beginPath();
      ctx.ellipse(mx, my + 10, 7, 3.8, 0, 0, Math.PI * 2);
      ctx.fill();
      // Mischievous white little cat fang on upper-right!
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(mx + 4, my - 2);
      ctx.lineTo(mx + 11, my - 2);
      ctx.lineTo(mx + 7.5, my + 6);
      ctx.closePath();
      ctx.fill();
    } else if (archetype === 'deepseek_chan') {
      // Confident cool slight smile
      ctx.beginPath();
      ctx.moveTo(mx - 10, my + 2);
      ctx.quadraticCurveTo(mx + 1.5, my + 6.2, mx + 11.5, my - 2);
      ctx.stroke();
    } else if (archetype === 'claude_chan') {
      // Warm gentle scholar smile
      ctx.beginPath();
      ctx.moveTo(mx - 11, my);
      ctx.quadraticCurveTo(mx, my + 8.0, mx + 11, my);
      ctx.stroke();
    } else {
      // GPT 娘: poised serene smile
      ctx.beginPath();
      ctx.moveTo(mx - 10, my + 1);
      ctx.quadraticCurveTo(mx, my + 5.8, mx + 10, my);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function paintFaceCanvas(
  ctx: CanvasRenderingContext2D,
  theme: VoxelFaceTheme,
  expr: FaceExpression,
  blinking: boolean,
): void {
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

  // Soft warm rosy cheek blush
  drawBlush(ctx, theme.blush, expr === 'victory' ? 1.25 : expr === 'hurt' ? 1.15 : 1.0);

  if (expr === 'dead') {
    drawEyebrows(ctx, theme.hairTop, 'hurt');
    drawDeadEye(ctx, LEFT_EYE_X, EYE_Y);
    drawDeadEye(ctx, RIGHT_EYE_X, EYE_Y);
    drawMouth(ctx, theme.archetype, 'dead');
    return;
  }

  if (expr === 'hurt') {
    drawEyebrows(ctx, theme.hairTop, 'hurt');
    drawHurtEye(ctx, LEFT_EYE_X, EYE_Y, true);
    drawHurtEye(ctx, RIGHT_EYE_X, EYE_Y, false);
    drawMouth(ctx, theme.archetype, 'hurt');
    return;
  }

  if (expr === 'victory') {
    drawEyebrows(ctx, theme.hairTop, 'happy');
    if (theme.archetype === 'neon_cat') {
      // Gemini 娘: joyful cheeky Wink! (Left eye happy curved arc, right golden eye sparkling wide with star!)
      drawHappyClosedEye(ctx, LEFT_EYE_X, EYE_Y + 2, 22);
      drawChibiAnimeEye(
        ctx,
        RIGHT_EYE_X,
        EYE_Y,
        false,
        theme.eyeRightDark,
        theme.eyeRightMain,
        theme.eyeRightGlow,
        theme.archetype,
        false,
        false,
      );
      drawFourPointStar(ctx, RIGHT_EYE_X - 1, EYE_Y + 2, 9.5, 3.2, 'rgba(255, 255, 240, 0.96)');
    } else if (theme.archetype === 'gpt_chan') {
      // GPT 娘: regal confident half-lidded dragon gaze!
      drawChibiAnimeEye(
        ctx,
        LEFT_EYE_X,
        EYE_Y,
        true,
        theme.eyeLeftDark,
        theme.eyeLeftMain,
        theme.eyeLeftGlow,
        theme.archetype,
        false,
        true,
      );
      drawChibiAnimeEye(
        ctx,
        RIGHT_EYE_X,
        EYE_Y,
        false,
        theme.eyeRightDark,
        theme.eyeRightMain,
        theme.eyeRightGlow,
        theme.archetype,
        false,
        true,
      );
    } else {
      // DeepSeek 娘 & Claude 娘: adorable warm happy closed-eye smile (⌒ ⌒)!
      const arch = theme.archetype === 'claude_chan' ? 20 : 24;
      drawHappyClosedEye(ctx, LEFT_EYE_X, EYE_Y + 2, arch);
      drawHappyClosedEye(ctx, RIGHT_EYE_X, EYE_Y + 2, arch);
    }
    drawMouth(ctx, theme.archetype, 'victory');
    return;
  }

  if (expr === 'idle' && blinking) {
    drawEyebrows(ctx, theme.hairTop, 'soft');
    drawBlinkEye(ctx, LEFT_EYE_X, EYE_Y + 4);
    drawBlinkEye(ctx, RIGHT_EYE_X, EYE_Y + 4);
    drawMouth(ctx, theme.archetype, 'idle');
    return;
  }

  const focused = expr === 'cast';
  drawEyebrows(ctx, theme.hairTop, focused ? 'focused' : 'soft');
  drawChibiAnimeEye(
    ctx,
    LEFT_EYE_X,
    EYE_Y,
    true,
    theme.eyeLeftDark,
    theme.eyeLeftMain,
    theme.eyeLeftGlow,
    theme.archetype,
    focused,
    false,
  );
  drawChibiAnimeEye(
    ctx,
    RIGHT_EYE_X,
    EYE_Y,
    false,
    theme.eyeRightDark,
    theme.eyeRightMain,
    theme.eyeRightGlow,
    theme.archetype,
    focused,
    false,
  );
  drawMouth(ctx, theme.archetype, expr);
}

/**
 * Downsamples the high-DPI painted face onto a crisp 40x31 pixel-art canvas so the face
 * keeps its exact Nendoroid proportions, curves, sparkles, and expressions while matching
 * the voxel hair & body aesthetic seamlessly (zero blurry anti-aliasing).
 */
function quantizeToPixelArt(
  hiCanvas: HTMLCanvasElement,
  pxCtx: CanvasRenderingContext2D,
  archetype: FaceArchetype,
  expr: FaceExpression,
): ImageData {
  pxCtx.clearRect(0, 0, PIXEL_W, PIXEL_H);
  pxCtx.imageSmoothingEnabled = true;
  pxCtx.imageSmoothingQuality = 'high';
  pxCtx.drawImage(hiCanvas, 0, 0, PIXEL_W, PIXEL_H);

  const img = pxCtx.getImageData(0, 0, PIXEL_W, PIXEL_H);
  const d = img.data;

  for (let y = 0; y < PIXEL_H; y++) {
    for (let x = 0; x < PIXEL_W; x++) {
      const idx = (y * PIXEL_W + x) * 4;
      const r = d[idx];
      const g = d[idx + 1];
      const b = d[idx + 2];
      const a = d[idx + 3];

      if (a < 42) {
        d[idx + 3] = 0;
        continue;
      }

      // Soft pixel-art stepped blush in outer lower cheek zones
      const inBlushZone = y >= 21 && y <= 26 && (x <= 11 || x >= 28);
      if (inBlushZone && a < 215) {
        d[idx + 3] = a >= 115 ? 185 : 96;
        continue;
      }

      // Preserve crisp pure-white anime specular catchlights inside the eyes
      if (r >= 225 && g >= 220 && b >= 220 && a >= 85) {
        d[idx] = 255;
        d[idx + 1] = 255;
        d[idx + 2] = 255;
        d[idx + 3] = 255;
        continue;
      }

      // Crisp pixel-art alpha snapping for eyes, lashes, brows, and mouth
      if (a >= 96) {
        // Subtle 5-bit RGB quantization for authentic cohesive MagicaVoxel / Blockbench palette feel
        d[idx] = Math.min(255, Math.round(r / 12) * 12);
        d[idx + 1] = Math.min(255, Math.round(g / 12) * 12);
        d[idx + 2] = Math.min(255, Math.round(b / 12) * 12);
        d[idx + 3] = 255;
      } else {
        d[idx + 3] = 0;
      }
    }
  }

  // Stamp Gemini 娘's signature crisp 1px pure-white little cat fang (小虎牙) on her lively smile!
  if (archetype === 'neon_cat' && (expr === 'idle' || expr === 'victory')) {
    const fx = 21;
    const fy = 24;
    const fIdx = (fy * PIXEL_W + fx) * 4;
    d[fIdx] = 255;
    d[fIdx + 1] = 255;
    d[fIdx + 2] = 255;
    d[fIdx + 3] = 255;
  }

  return img;
}

/**
 * Creates a crisp pixelated 40x31 anime chibi face texture + material mapped onto the voxel head front.
 * Paints at 256x196 for exact Nendoroid proportions and downsamples to crisp NearestFilter pixel art
 * on first use of an expression. Blink and combat frames reuse the painted pixels.
 */
export function createVoxelFaceController(theme: VoxelFaceTheme): VoxelFaceController | null {
  if (typeof document === 'undefined') return null;

  const hiCanvas = document.createElement('canvas');
  hiCanvas.width = CANVAS_W;
  hiCanvas.height = CANVAS_H;
  const hiCtx = hiCanvas.getContext('2d');
  if (!hiCtx) return null;

  const pxCanvas = document.createElement('canvas');
  pxCanvas.width = PIXEL_W;
  pxCanvas.height = PIXEL_H;
  const pxCtx = pxCanvas.getContext('2d', { willReadFrequently: true });
  if (!pxCtx) return null;

  const texture = new THREE.CanvasTexture(pxCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;

  const material = new THREE.MeshStandardMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    roughness: 0.7,
    metalness: 0.0,
  });

  const frames = new Map<FaceExpression | 'blink', ImageData>();
  let lastFrame: FaceExpression | 'blink' | null = null;

  const setExpression = (expr: FaceExpression, blinking = false): void => {
    const key = expr === 'idle' && blinking ? 'blink' : expr;
    if (key === lastFrame) return;
    let pixels = frames.get(key);
    if (!pixels) {
      paintFaceCanvas(hiCtx, theme, expr, key === 'blink');
      pixels = quantizeToPixelArt(hiCanvas, pxCtx, theme.archetype, expr);
      frames.set(key, pixels);
    }
    pxCtx.putImageData(pixels, 0, 0);
    lastFrame = key;
    texture.needsUpdate = true;
  };

  setExpression('idle', false);

  return {
    texture,
    material,
    setExpression,
    dispose: () => {
      texture.dispose();
      material.dispose();
    },
  };
}
