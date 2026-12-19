import * as THREE from 'three';

export interface QuicksandSpec {
  id: string;
  x: number;
  z: number;
  radius: number;
}

const QUICKSAND_VERTEX = `
  varying vec2 vLocalPos;
  void main() {
    vLocalPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const QUICKSAND_FRAGMENT = `
  uniform float uTime;
  uniform float uRadius;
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

  void main() {
    float r = length(vLocalPos);
    float angle = atan(vLocalPos.y, vLocalPos.x);

    // Organic feathered edge so quicksand blends smoothly into surrounding desert dunes
    float rimNoise = (noise(vLocalPos * 1.1 + vec2(uSeed * 3.1)) - 0.5) * 0.45;
    float d = r - (uRadius + rimNoise);
    float mask = 1.0 - smoothstep(-0.95, 0.35, d);
    if (mask <= 0.004) discard;

    // Swirling spiral sand ripples pulling inward
    float spiral = sin(r * 4.2 + angle * 2.0 + uTime * 2.4 + uSeed);
    float fineGrain = noise(vLocalPos * 3.5 - vec2(uTime * 0.3));

    vec3 deepPit = vec3(0.36, 0.22, 0.09);
    vec3 warmSand = vec3(0.68, 0.48, 0.22);
    vec3 brightRipple = vec3(0.86, 0.68, 0.36);

    float centerDepth = 1.0 - smoothstep(0.0, uRadius * 0.88, r);
    vec3 col = mix(warmSand, brightRipple, smoothstep(-0.3, 0.9, spiral) * 0.55 + fineGrain * 0.2);
    col = mix(col, deepPit, centerDepth * 0.72);

    float alpha = mask * mix(0.68, 0.92, centerDepth * 0.6);
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Swirling desert quicksand vortex for Map 4 (沙海流沙):
 * - Smooth feathered GLSL shader blending naturally into golden sand.
 * - Slows movement by 35%, gently pulls toward vortex center, and cushions knockback by 35%.
 */
export class QuicksandPatch {
  public readonly id: string;
  public readonly x: number;
  public readonly z: number;
  public readonly radius: number;

  public alive = true;
  public readonly root = new THREE.Group();
  private readonly mat: THREE.ShaderMaterial;

  constructor(spec: QuicksandSpec) {
    this.id = spec.id;
    this.x = spec.x;
    this.z = spec.z;
    this.radius = spec.radius;
    this.root.position.set(spec.x, 0, spec.z);

    this.mat = new THREE.ShaderMaterial({
      vertexShader: QUICKSAND_VERTEX,
      fragmentShader: QUICKSAND_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uRadius: { value: spec.radius },
        uSeed: { value: Math.random() * 100 },
      },
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry((spec.radius + 0.8) * 2, (spec.radius + 0.8) * 2),
      this.mat,
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.023;
    this.root.add(disc);
  }

  public updateVisuals(renderDt: number): void {
    if (!this.alive) return;
    this.mat.uniforms.uTime.value += renderDt;
  }

  public containsPoint(px: number, pz: number): boolean {
    if (!this.alive) return false;
    const dx = px - this.x;
    const dz = pz - this.z;
    return dx * dx + dz * dz <= this.radius * this.radius;
  }

  public isEngulfedByShrinkZone(safeRadius: number): boolean {
    return this.x * this.x + this.z * this.z >= safeRadius * safeRadius;
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}
