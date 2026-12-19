import * as THREE from 'three';

const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm2D(vec2 p) {
  float v = 0.0;
  float amp = 0.52;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += amp * noise2D(p);
    p = rot * p * 2.04 + vec2(1.7, 9.2);
    amp *= 0.5;
  }
  return v;
}
`;

export interface MoltenCoreOptions {
  coreColor: number;
  midColor: number;
  rimColor: number;
  speed?: number;
  displacement?: number;
  noiseScale?: number;
  intensity?: number;
  crustContrast?: number;
}

/**
 * Animated HDR molten plasma sphere shader (Fireball / Barrage / Giant Fireball).
 * Uses HDR output (> 1.0) with toneMapped: false so UnrealBloomPass selectively blooms it.
 */
export function createMoltenCoreMaterial(opts: MoltenCoreOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCoreColor: { value: new THREE.Color(opts.coreColor) },
      uMidColor: { value: new THREE.Color(opts.midColor) },
      uRimColor: { value: new THREE.Color(opts.rimColor) },
      uSpeed: { value: opts.speed ?? 1.8 },
      uDisplacement: { value: opts.displacement ?? 0.08 },
      uNoiseScale: { value: opts.noiseScale ?? 3.2 },
      uIntensity: { value: opts.intensity ?? 1.75 },
      uCrustContrast: { value: opts.crustContrast ?? 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      uniform float uDisplacement;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = position;
        float t = uTime * uSpeed;
        float wave =
          sin(position.x * 6.5 + t * 3.1) *
          cos(position.y * 6.5 - t * 2.6) *
          sin(position.z * 6.5 + t * 3.4);
        vec3 displaced = position + normal * (wave * uDisplacement);
        vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uRimColor;
      uniform float uSpeed;
      uniform float uNoiseScale;
      uniform float uIntensity;
      uniform float uCrustContrast;

      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      ${NOISE_GLSL}

      void main() {
        vec3 n = normalize(vLocalPos);
        float t = uTime * uSpeed;
        vec2 uvA = vec2(atan(n.z, n.x) * 1.15, n.y * 2.2) * uNoiseScale + vec2(t * 0.75, -t * 1.35);
        vec2 uvB = vec2(n.x * 2.4, n.z * 2.4) * (uNoiseScale * 0.85) - vec2(t * 0.9, t * 0.8);
        float f = fbm2D(uvA) * 0.62 + fbm2D(uvB) * 0.38;

        float ndv = clamp(dot(normalize(vNormalDir), normalize(vViewDir)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 2.0);

        float heat = clamp(f * 1.25 + ndv * 0.35 - 0.15, 0.0, 1.0);
        if (uCrustContrast > 0.01) {
          // Giant Fireball volcanic magma fissures: dark cooled crust + blazing incandescent veins
          float veins = smoothstep(0.36, 0.72, heat);
          heat = mix(heat, veins, uCrustContrast);
        }

        vec3 col = mix(uRimColor, uMidColor, smoothstep(0.15, 0.58, heat));
        col = mix(col, uCoreColor, smoothstep(0.55, 0.92, heat));
        col += uMidColor * fresnel * 0.65;

        float hdrBoost = mix(0.75, uIntensity, clamp(heat + fresnel * 0.5, 0.0, 1.0));
        gl_FragColor = vec4(col * hdrBoost, 1.0);
      }
    `,
    toneMapped: false,
  });
}

export interface FlameCoronaOptions {
  innerColor: number;
  outerColor: number;
  speed?: number;
  opacity?: number;
  intensity?: number;
  displacement?: number;
}

/**
 * Volumetric-style additive outer flame shell with soft silhouette falloff and flickering tongues.
 */
export function createFlameCoronaMaterial(opts: FlameCoronaOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uInnerColor: { value: new THREE.Color(opts.innerColor) },
      uOuterColor: { value: new THREE.Color(opts.outerColor) },
      uSpeed: { value: opts.speed ?? 3.4 },
      uOpacity: { value: opts.opacity ?? 0.78 },
      uIntensity: { value: opts.intensity ?? 1.55 },
      uDisplacement: { value: opts.displacement ?? 0.14 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      uniform float uDisplacement;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = position;
        float t = uTime * uSpeed;
        float flicker =
          sin(position.z * 7.0 + t * 2.4) * 0.55 +
          cos(position.x * 8.5 - t * 2.1) * 0.45;
        vec3 displaced = position + normal * (flicker * uDisplacement);
        vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uInnerColor;
      uniform vec3 uOuterColor;
      uniform float uSpeed;
      uniform float uOpacity;
      uniform float uIntensity;

      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      ${NOISE_GLSL}

      void main() {
        vec3 n = normalize(vLocalPos);
        float t = uTime * uSpeed;
        float flame = fbm2D(vec2(atan(n.y, n.x) * 2.1, n.z * 3.0 + t * 1.4));
        float ndv = clamp(dot(normalize(vNormalDir), normalize(vViewDir)), 0.0, 1.0);
        // Peak energy slightly inside the rim, fading smoothly to zero at exact silhouette
        float rimEnvelope = smoothstep(0.0, 0.45, ndv) * (1.0 - smoothstep(0.52, 0.96, ndv) * 0.45);
        float alpha = clamp(rimEnvelope * (0.45 + flame * 0.85) * uOpacity, 0.0, 1.0);
        vec3 col = mix(uOuterColor, uInnerColor, smoothstep(0.32, 0.82, flame));
        gl_FragColor = vec4(col * uIntensity, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
    toneMapped: false,
  });
}

/**
 * Jagged volcanic meteorite boulder material: dark basalt rock ripped by incandescent magma veins.
 */
export function createMeteorRockMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;

      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vLocalPos;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;

      ${NOISE_GLSL}

      void main() {
        vec3 p = normalize(vLocalPos);
        float crackA = abs(fbm2D(p.xy * 4.5 + p.z * 2.1) - 0.5);
        float crackB = abs(fbm2D(p.yz * 5.2 - p.x * 1.8) - 0.5);
        float fissure = 1.0 - smoothstep(0.02, 0.14, min(crackA, crackB));

        float ndv = clamp(dot(normalize(vNormalDir), normalize(vViewDir)), 0.0, 1.0);
        float rimGlow = pow(1.0 - ndv, 2.2);

        vec3 basalt = vec3(0.14, 0.07, 0.06) * (0.65 + 0.55 * ndv);
        float pulse = 0.85 + 0.25 * sin(uTime * 14.0 + p.y * 6.0);
        vec3 magma = mix(vec3(1.0, 0.26, 0.02), vec3(1.0, 0.92, 0.45), fissure) * (2.2 * pulse);
        vec3 col = basalt + magma * fissure + vec3(1.0, 0.42, 0.08) * rimGlow * 1.15;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    toneMapped: false,
  });
}

/**
 * Atmospheric re-entry plasma cone wrapping the descending meteor along its fall vector.
 */
export function createReentryConeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.92 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;

      ${NOISE_GLSL}

      void main() {
        // vUv.y: 0 = leading nose (bottom of cone), 1 = trailing wake (top)
        float streaks = fbm2D(vec2(vUv.x * 8.0, vUv.y * 4.5 - uTime * 9.0));
        float noseFade = smoothstep(0.0, 0.16, vUv.y);
        float tailFade = pow(1.0 - vUv.y, 1.35);
        float edge = pow(abs(dot(normalize(vNormalDir), normalize(vViewDir))), 0.65);

        float mask = noseFade * tailFade * edge * (0.45 + streaks * 0.95);
        vec3 col = mix(vec3(1.0, 0.25, 0.02), vec3(1.0, 0.82, 0.3), (1.0 - vUv.y) * 0.8 + streaks * 0.3);
        gl_FragColor = vec4(col * 1.35, clamp(mask * uOpacity * 0.78, 0.0, 0.88));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

/**
 * Arcane Fire Rune Circle for Meteor Strike 1.0s telegraph:
 * Rotating segmented glyph rings + inner star sigil + shrinking lock-on convergence ring.
 */
export function createMeteorRuneCircleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uFade: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uProgress;
      uniform float uFade;
      varying vec2 vUv;

      ${NOISE_GLSL}

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.02) discard;
        float a = atan(p.y, p.x);

        // Outer crisp boundary ring (exact blast radius at r = 0.92)
        float outerRing = smoothstep(0.026, 0.0, abs(r - 0.92));
        float innerTrack = smoothstep(0.015, 0.0, abs(r - 0.80));

        // Rotating rune dashes between r=0.81 and r=0.90
        float rotA = a + uTime * 1.45;
        float seg = step(0.18, fract((rotA + 3.14159) / 6.28318 * 16.0));
        float runeBand = smoothstep(0.80, 0.82, r) * (1.0 - smoothstep(0.89, 0.91, r)) * seg;

        // 8 cardinal fire spikes pointing inward from outer rim
        float spikesAngle = abs(sin((a - uTime * 0.7) * 4.0));
        float spikes = smoothstep(0.95, 0.995, spikesAngle) * smoothstep(0.62, 0.72, r) * (1.0 - smoothstep(0.89, 0.92, r));

        // Counter-rotating inner hexagram star
        float starA = a - uTime * 1.85;
        float poly1 = cos(floor(0.5 + starA / 2.09439) * 2.09439 - starA) * r;
        float poly2 = cos(floor(0.5 + (starA + 1.0472) / 2.09439) * 2.09439 - (starA + 1.0472)) * r;
        float starLine = max(
          smoothstep(0.024, 0.0, abs(poly1 - 0.36)),
          smoothstep(0.024, 0.0, abs(poly2 - 0.36))
        ) * step(r, 0.76);

        // Converging lock-on ring (shrinks from 0.92 -> 0.06 as uProgress 0 -> 1)
        float targetR = mix(0.92, 0.06, uProgress);
        float convergeRing = smoothstep(0.036, 0.0, abs(r - targetR)) * (1.0 + uProgress * 0.8);

        // Rising inner fill wave + swirling molten floor embers
        float swirl = fbm2D(vec2(a * 2.2, r * 4.5 - uTime * 2.4));
        float innerFill = smoothstep(0.92, 0.1, r) * (0.12 + 0.32 * uProgress) * (0.65 + 0.75 * swirl);
        float centerCore = exp(-r * r * (14.0 - uProgress * 8.0)) * (0.35 + 1.35 * uProgress);

        float pulse = 0.85 + 0.22 * sin(uTime * (10.0 + uProgress * 18.0));
        float intensity =
          outerRing * 1.5 +
          innerTrack * 0.7 +
          runeBand * 0.85 +
          spikes * 1.15 +
          starLine * (0.65 + uProgress * 0.55) +
          convergeRing * 1.9 +
          innerFill +
          centerCore;

        vec3 deepFire = vec3(0.95, 0.22, 0.03);
        vec3 brightGold = vec3(1.0, 0.82, 0.28);
        float hotMix = clamp(convergeRing * 0.65 + centerCore * 0.5 + outerRing * 0.3 + uProgress * 0.25, 0.0, 1.0);
        vec3 col = mix(deepFire, brightGold, hotMix) * (1.12 * pulse);

        float alpha = clamp(intensity * 0.66 * uFade, 0.0, 0.86);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

/**
 * Cooling molten-cracked scorch crater ground decal for Meteor & Giant Fireball impacts.
 * uAge: 0.0 (blazing molten impact) -> 1.0 (cooled & faded away).
 */
export function createScorchCraterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAge: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAge;
      varying vec2 vUv;

      ${NOISE_GLSL}

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float a = atan(p.y, p.x);

        float radialNoise = fbm2D(vec2(a * 3.0, r * 3.8));
        float craterMask = smoothstep(0.98, 0.45, r + (radialNoise - 0.5) * 0.28);

        // Radial fractured lava veins
        float cracks = 1.0 - smoothstep(0.02, 0.11, abs(fbm2D(p * 4.8) - 0.5));
        float radialFissure = 1.0 - smoothstep(0.04, 0.16, abs(sin(a * 7.0 + radialNoise * 4.0)));
        float lavaMask = max(cracks, radialFissure * 0.65) * smoothstep(0.88, 0.12, r);

        // Cool down from molten white-orange -> ember red -> dark char
        float heat = clamp(1.0 - uAge * 1.25, 0.0, 1.0);
        float overallFade = 1.0 - smoothstep(0.55, 1.0, uAge);

        vec3 charCol = vec3(0.06, 0.03, 0.025);
        vec3 lavaCol = mix(vec3(0.95, 0.18, 0.02), vec3(1.0, 0.78, 0.28), heat) * (1.35 * heat);
        vec3 col = mix(charCol, lavaCol, clamp(lavaMask * heat * 1.35, 0.0, 1.0));

        float alpha = craterMask * (0.78 * overallFade);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

/**
 * Continuous local-space glowing flame ribbon trail attached directly to a projectile root.
 * Stores recent world positions and rebuilds a tapered horizontal + vertical cross-ribbon
 * so it looks lush from both 45.7-deg top-down and low camera angles!
 */
export class FlameRibbonTrail {
  public readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly maxPoints: number;
  private readonly halfWidth: number;
  private readonly positions: Float32Array;
  private readonly history: THREE.Vector3[] = [];
  private sampleAccum = 0;

  constructor(
    maxPoints: number,
    width: number,
    headColor: number,
    tailColor: number,
    intensity = 1.65,
  ) {
    this.maxPoints = Math.max(4, maxPoints);
    this.halfWidth = width * 0.5;

    const vertCount = this.maxPoints * 2;
    this.positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let i = 0; i < this.maxPoints; i++) {
      const u = i / (this.maxPoints - 1);
      uvs[i * 4 + 0] = u;
      uvs[i * 4 + 1] = 0;
      uvs[i * 4 + 2] = u;
      uvs[i * 4 + 3] = 1;
      if (i < this.maxPoints - 1) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geometry.setIndex(indices);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uHeadColor: { value: new THREE.Color(headColor) },
        uTailColor: { value: new THREE.Color(tailColor) },
        uIntensity: { value: intensity },
        uLengthFade: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uHeadColor;
        uniform vec3 uTailColor;
        uniform float uIntensity;
        uniform float uLengthFade;
        varying vec2 vUv;

        ${NOISE_GLSL}

        void main() {
          // vUv.x: 0 = head, 1 = tail; vUv.y: 0..1 across width
          float across = 1.0 - abs(vUv.y - 0.5) * 2.0;
          float n = fbm2D(vec2(vUv.x * 5.0 - uTime * 8.5, vUv.y * 2.8));
          float lengthFade = pow(1.0 - vUv.x, 1.45);
          float headSoft = smoothstep(0.0, 0.14, vUv.x);
          float widthSoft = smoothstep(0.0, 0.72, across);
          float flameMask = widthSoft * lengthFade * headSoft * (0.55 + n * 0.85) * uLengthFade;

          vec3 col = mix(uHeadColor, uTailColor, smoothstep(0.08, 0.72, vUv.x));
          gl_FragColor = vec4(col * uIntensity, clamp(flameMask * 0.92, 0.0, 1.0));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  public reset(worldPos: THREE.Vector3): void {
    this.history.length = 0;
    for (let i = 0; i < this.maxPoints; i++) {
      this.history.push(worldPos.clone());
    }
    this.rebuildVertices(worldPos);
  }

  public setColors(headHex: number, tailHex: number): void {
    (this.material.uniforms.uHeadColor.value as THREE.Color).setHex(headHex);
    (this.material.uniforms.uTailColor.value as THREE.Color).setHex(tailHex);
  }

  public update(worldPos: THREE.Vector3, dt: number): void {
    this.material.uniforms.uTime.value += dt;

    if (this.history.length === 0) {
      this.reset(worldPos);
      return;
    }

    // If teleported (e.g. Map 5 Arcane Portal), cleanly reset history so ribbon never stretches across map!
    if (this.history[0].distanceToSquared(worldPos) > 9.0) {
      this.reset(worldPos);
      return;
    }

    this.history[0].copy(worldPos);
    this.sampleAccum += dt;
    if (this.sampleAccum >= 0.016) {
      this.sampleAccum = 0;
      for (let i = this.maxPoints - 1; i >= 1; i--) {
        this.history[i].copy(this.history[i - 1]);
      }
    }

    this.rebuildVertices(worldPos);
  }

  private rebuildVertices(origin: THREE.Vector3): void {
    const posArr = this.positions;
    let lastSideX = 1;
    let lastSideZ = 0;

    for (let i = 0; i < this.maxPoints; i++) {
      const p = this.history[i];
      const next = i < this.maxPoints - 1 ? this.history[i + 1] : p;
      const prev = i > 0 ? this.history[i - 1] : p;

      let tx = prev.x - next.x;
      let tz = prev.z - next.z;
      const tLen = Math.hypot(tx, tz);
      let sideX = lastSideX;
      let sideZ = lastSideZ;
      if (tLen > 1e-4) {
        tx /= tLen;
        tz /= tLen;
        sideX = -tz;
        sideZ = tx;
        lastSideX = sideX;
        lastSideZ = sideZ;
      }

      const taper = 1 - (i / (this.maxPoints - 1)) * 0.88;
      const hw = this.halfWidth * taper;

      // Local-space offset relative to projectile root
      const lx = p.x - origin.x;
      const ly = p.y - origin.y;
      const lz = p.z - origin.z;

      const idx = i * 6;
      posArr[idx + 0] = lx + sideX * hw;
      posArr[idx + 1] = ly;
      posArr[idx + 2] = lz + sideZ * hw;

      posArr[idx + 3] = lx - sideX * hw;
      posArr[idx + 4] = ly;
      posArr[idx + 5] = lz - sideZ * hw;
    }

    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    const tailDist = this.history[0].distanceTo(this.history[this.maxPoints - 1]);
    this.material.uniforms.uLengthFade.value = THREE.MathUtils.clamp(tailDist / 0.55, 0, 1);
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
