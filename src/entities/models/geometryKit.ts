import * as THREE from 'three';

export type ScalarFn = (t: number) => number;

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep01(v: number): number {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
}

export function cssHex(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/** Deterministic PRNG so every wizard instance gets identical procedural textures. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Circle arc in the XZ plane that follows the LatheGeometry phi convention
 * (phi = 0 points to +Z and increases toward +X).
 */
export class ArcCurve3 extends THREE.Curve<THREE.Vector3> {
  private readonly radius: number;
  private readonly y: number;
  private readonly phiStart: number;
  private readonly phiLength: number;

  constructor(radius: number, y: number, phiStart: number, phiLength: number) {
    super();
    this.radius = radius;
    this.y = y;
    this.phiStart = phiStart;
    this.phiLength = phiLength;
  }

  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const phi = this.phiStart + t * this.phiLength;
    return target.set(Math.sin(phi) * this.radius, this.y, Math.cos(phi) * this.radius);
  }
}

export interface TaperedTubeOptions {
  tubularSegments?: number;
  radialSegments?: number;
  /** Cross-section scale along the Frenet binormal (1 = round, < 1 = ribbon-like). */
  flatten?: number;
  capEnd?: boolean;
}

/**
 * Tube along a 3D curve whose radius varies along the normalized arc length t in [0, 1].
 * UV.x stores t, which callers use for gradients and sway weights.
 */
export function createTaperedTube(
  curve: THREE.Curve<THREE.Vector3>,
  radiusAt: ScalarFn,
  options: TaperedTubeOptions = {},
): THREE.BufferGeometry {
  const tubular = options.tubularSegments ?? 24;
  const radial = options.radialSegments ?? 8;
  const flatten = options.flatten ?? 1;
  const frames = curve.computeFrenetFrames(tubular, false);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i <= tubular; i++) {
    const t = i / tubular;
    curve.getPointAt(t, p);
    const r = Math.max(0, radiusAt(t));
    const N = frames.normals[i];
    const B = frames.binormals[i];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      positions.push(
        p.x + r * (c * N.x + flatten * s * B.x),
        p.y + r * (c * N.y + flatten * s * B.y),
        p.z + r * (c * N.z + flatten * s * B.z),
      );
      n.set(
        c * N.x + (s * B.x) / flatten,
        c * N.y + (s * B.y) / flatten,
        c * N.z + (s * B.z) / flatten,
      ).normalize();
      normals.push(n.x, n.y, n.z);
      uvs.push(t, j / radial);
    }
  }

  for (let i = 1; i <= tubular; i++) {
    for (let j = 1; j <= radial; j++) {
      const a = (radial + 1) * (i - 1) + (j - 1);
      const b = (radial + 1) * i + (j - 1);
      const c = (radial + 1) * i + j;
      const d = (radial + 1) * (i - 1) + j;
      indices.push(a, b, d, b, c, d);
    }
  }

  if (options.capEnd && radiusAt(1) > 1e-4) {
    const tangent = curve.getTangentAt(1);
    curve.getPointAt(1, p);
    const center = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    normals.push(tangent.x, tangent.y, tangent.z);
    uvs.push(1, 0.5);
    const ringStart = (radial + 1) * tubular;
    for (let j = 0; j < radial; j++) {
      indices.push(ringStart + j, ringStart + j + 1, center);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** Writes a two-stop vertex colour gradient; tFn receives the vertex position and index. */
export function paintVertexGradient(
  geo: THREE.BufferGeometry,
  from: THREE.Color,
  to: THREE.Color,
  tFn: (x: number, y: number, z: number, index: number) => number,
): void {
  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = clamp01(tFn(pos.getX(i), pos.getY(i), pos.getZ(i), i));
    c.copy(from).lerp(to, t);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function buildFourPointStarShape(outer: number, inner: number): THREE.Shape {
  const shape = new THREE.Shape();
  for (let k = 0; k < 8; k++) {
    const a = Math.PI / 2 + (k * Math.PI) / 4;
    const r = k % 2 === 0 ? outer : inner;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (k === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

/** Bevelled four-pointed star (the character's signature motif), facing +Z. */
export function createStarGeometry(outer: number, inner: number, depth: number): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(buildFourPointStarShape(outer, inner), {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.6,
    bevelSize: inner * 0.35,
    bevelSegments: 1,
    curveSegments: 1,
  });
  geo.center();
  return geo;
}

/**
 * Crescent moon in the XY plane (opening toward +X), extruded along Z.
 * openAngle: half-angle of the opening on the outer rim; innerOffset: inner circle centre offset.
 */
export function createCrescentGeometry(
  outerRadius: number,
  openAngle: number,
  innerOffset: number,
  depth: number,
  segments = 16,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i <= segments; i++) {
    const theta = openAngle + (i / segments) * (Math.PI * 2 - openAngle * 2);
    const x = Math.cos(theta) * outerRadius;
    const y = Math.sin(theta) * outerRadius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  const ex = Math.cos(openAngle) * outerRadius - innerOffset;
  const ey = Math.sin(openAngle) * outerRadius;
  const innerRadius = Math.hypot(ex, ey);
  const halfInner = Math.atan2(ey, ex);
  for (let i = 1; i < segments; i++) {
    const psi = Math.PI * 2 - halfInner - (i / segments) * (Math.PI * 2 - halfInner * 2);
    shape.lineTo(innerOffset + Math.cos(psi) * innerRadius, Math.sin(psi) * innerRadius);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.35,
    bevelSize: depth * 0.35,
    bevelSegments: 1,
    curveSegments: 4,
  });
  geo.center();
  return geo;
}

/** Wide, slightly floppy witch-hat brim with a lifted front edge. Normals face +Y. */
export function createFloppyBrimGeometry(
  inner: number,
  outer: number,
  radialSegments = 32,
  rings = 4,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let k = 0; k <= rings; k++) {
    const s = k / rings;
    const rho = inner + (outer - inner) * s;
    for (let j = 0; j <= radialSegments; j++) {
      const phi = (j / radialSegments) * Math.PI * 2;
      const droop = s * s * (0.05 + 0.028 * Math.sin(phi * 3 + 0.6));
      const frontLift = 0.045 * s * s * Math.max(0, Math.cos(phi));
      const y = 0.012 * s - droop + frontLift;
      positions.push(Math.sin(phi) * rho, y, Math.cos(phi) * rho);
      uvs.push(j / radialSegments, s);
    }
  }
  const row = radialSegments + 1;
  for (let k = 0; k < rings; k++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = k * row + j;
      const b = (k + 1) * row + j;
      const c = k * row + j + 1;
      const d = (k + 1) * row + j + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Creates an sRGB canvas texture, or null in non-DOM environments (headless scripts). */
export function createCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  draw(ctx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outer: number,
  inner: number,
): void {
  ctx.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 4;
    const r = k % 2 === 0 ? outer : inner;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (k === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * Per-vertex secondary motion (cloth / hair / tail sway). Displacement is scaled by a
 * per-vertex weight so roots stay pinned while hems and tips trail and flutter.
 */
export interface SwayParams {
  time: number;
  freq: number;
  amp: number;
  dx: number;
  dy: number;
  dz: number;
  flare: number;
}

export class SwayDeformer {
  private readonly attr: THREE.BufferAttribute;
  private readonly base: Float32Array;
  private readonly weights: Float32Array;
  private readonly phases: Float32Array;

  constructor(geo: THREE.BufferGeometry, weights: Float32Array, phases: Float32Array) {
    this.attr = geo.getAttribute('position') as THREE.BufferAttribute;
    this.attr.setUsage(THREE.DynamicDrawUsage);
    this.base = Float32Array.from(this.attr.array as ArrayLike<number>);
    this.weights = weights;
    this.phases = phases;
  }

  apply(p: SwayParams): void {
    const arr = this.attr.array as Float32Array;
    const base = this.base;
    const count = this.weights.length;
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const w = this.weights[i];
      const bx = base[i3];
      const by = base[i3 + 1];
      const bz = base[i3 + 2];
      if (w <= 0) {
        arr[i3] = bx;
        arr[i3 + 1] = by;
        arr[i3 + 2] = bz;
        continue;
      }
      const ph = this.phases[i];
      const waveA = Math.sin(p.time * p.freq + ph);
      const waveB = Math.cos(p.time * p.freq * 0.83 + ph * 1.37);
      const f = 1 + p.flare * w;
      arr[i3] = bx * f + w * (p.dx + p.amp * waveA);
      arr[i3 + 1] = by + w * p.dy;
      arr[i3 + 2] = bz * f + w * (p.dz + p.amp * waveB * 0.6);
    }
    this.attr.needsUpdate = true;
  }
}
