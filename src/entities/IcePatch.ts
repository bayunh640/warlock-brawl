import * as THREE from 'three';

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

const ICE_VERTEX_SHADER = `
  varying vec2 vLocalPos;
  void main() {
    vLocalPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ICE_FRAGMENT_SHADER = `
  uniform float uTime;
  uniform float uIsCircle;
  uniform vec2 uHalfSize;
  uniform float uSeed;
  varying vec2 vLocalPos;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }

  void main() {
    // Signed distance to regular circle or rounded-rectangle ice patch
    float sdf = uIsCircle > 0.5
      ? length(vLocalPos) - uHalfSize.x
      : sdRoundedBox(vLocalPos, uHalfSize, min(uHalfSize.x, uHalfSize.y) * 0.34);

    // Subtle frosty noise along the rim so ice blends smoothly into surrounding snow
    float edgeNoise = (noise(vLocalPos * 1.15 + vec2(uSeed * 7.3, uSeed * 3.1)) - 0.5) * 0.42;
    float d = sdf + edgeNoise;

    // Wide smooth feathered alpha transition (zero harsh cut-out border!)
    float alphaMask = 1.0 - smoothstep(-0.72, 0.28, d);
    if (alphaMask <= 0.004) discard;

    // Glacial crystalline interior pattern & frozen stress cracks
    float frost = noise(vLocalPos * 0.78 + vec2(uSeed * 2.1));
    float depthVar = noise(vLocalPos * 0.35 - vec2(uSeed * 1.4));
    float crackA = abs(noise(vLocalPos * 1.85 + vec2(frost * 1.6)) - 0.5);
    float crackB = abs(noise(vLocalPos * 3.1 - vec2(depthVar * 1.3)) - 0.5);
    float crackHighlight = 1.0 - smoothstep(0.0, 0.055, min(crackA, crackB));

    // Gentle moving glossy mirror sheen across the frozen lake surface
    float sheenWave = sin((vLocalPos.x * 0.65 + vLocalPos.y * 0.5) - uTime * 0.85 + uSeed);
    float sheen = smoothstep(0.62, 0.98, sheenWave) * 0.16;

    // Linear-space calibrated glacial sapphire/cyan palette (clear contrast against white snow under OutputPass)
    vec3 abyssIce = vec3(0.015, 0.14, 0.38);
    vec3 deepIce = vec3(0.032, 0.25, 0.54);
    vec3 brightIce = vec3(0.09, 0.42, 0.70);
    vec3 frostRim = vec3(0.30, 0.64, 0.86);

    // Deeper glassy sapphire center transitioning to a crisp frosty ice bevel rim
    float rimFactor = smoothstep(-1.15, -0.05, d);
    float bevelEdge = smoothstep(0.22, 0.0, abs(d + 0.18));
    vec3 col = mix(abyssIce, deepIce, 0.35 + depthVar * 0.65);
    col = mix(col, brightIce, frost * 0.55);
    col = mix(col, frostRim, rimFactor * 0.48 + bevelEdge * 0.38);
    col += vec3(0.36, 0.66, 0.84) * crackHighlight * 0.48;
    col += vec3(0.45, 0.68, 0.82) * sheen;

    float finalAlpha = alphaMask * mix(0.92, 0.72, rimFactor * 0.45);
    gl_FragColor = vec4(col, finalAlpha);
  }
`;

/**
 * Smooth feathered frosted-ice terrain patch for Map 3 (雪地):
 * - Regular geometric shape (circle or rounded rectangle) with randomized size.
 * - Custom GLSL frosted shader blends naturally into the snowfield.
 * - Doubles knockback/gravity force, requires 0.25s turning time, causes sliding.
 * - Melts cleanly when engulfed by the circular lava shrink zone.
 */
export class IcePatch {
  public readonly id: string;
  public readonly shape: 'circle' | 'rect';
  public readonly x: number;
  public readonly z: number;
  public readonly halfX: number;
  public readonly halfZ: number;

  public alive = true;
  public readonly root = new THREE.Group();
  private readonly shaderMat: THREE.ShaderMaterial;

  constructor(spec: IcePatchSpec) {
    this.id = spec.id;
    this.shape = spec.shape;
    this.x = spec.x;
    this.z = spec.z;
    this.halfX = spec.halfX;
    this.halfZ = spec.halfZ;

    this.root.position.set(spec.x, 0, spec.z);

    this.shaderMat = new THREE.ShaderMaterial({
      vertexShader: ICE_VERTEX_SHADER,
      fragmentShader: ICE_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uIsCircle: { value: spec.shape === 'circle' ? 1.0 : 0.0 },
        uHalfSize: { value: new THREE.Vector2(spec.halfX, spec.halfZ) },
        uSeed: { value: Math.random() * 100 },
      },
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const pad = 0.75;
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry((spec.halfX + pad) * 2, (spec.halfZ + pad) * 2),
      this.shaderMat,
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = 0.024;
    this.root.add(plane);
  }

  public updateVisuals(renderDt: number): void {
    if (!this.alive) return;
    this.shaderMat.uniforms.uTime.value += renderDt;
  }

  public containsPoint(px: number, pz: number): boolean {
    if (!this.alive) return false;
    if (this.shape === 'circle') {
      const dx = px - this.x;
      const dz = pz - this.z;
      return dx * dx + dz * dz <= this.halfX * this.halfX;
    }
    return Math.abs(px - this.x) <= this.halfX && Math.abs(pz - this.z) <= this.halfZ;
  }

  /**
   * Returns true once the circular lava shrink zone reaches this ice patch's center.
   */
  public isEngulfedByShrinkZone(safeRadius: number): boolean {
    return this.x * this.x + this.z * this.z >= safeRadius * safeRadius;
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
