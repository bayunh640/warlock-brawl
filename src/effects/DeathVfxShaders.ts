import * as THREE from 'three';

const DEATH_NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm2D(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise2D(p);
    p = rot * p * 2.02 + vec2(4.2, 1.9);
    a *= 0.5;
  }
  return v;
}
`;

/**
 * Swirling abyssal necromantic soul-plasma material for Death Coil (死亡缠绕) & Soul Heal Orb.
 * Dark obsidian core ripped open by toxic emerald-mint spectral wisps and HDR Fresnel rim.
 */
export function createNecroSoulMaterial(isEnemy = false, isHealOrb = false): THREE.ShaderMaterial {
  const coreHex = isHealOrb ? 0xecfdf5 : isEnemy ? 0xf5d0fe : 0xd9f99d;
  const midHex = isHealOrb ? 0x34d399 : isEnemy ? 0xc026d3 : 0x22c55e;
  const darkHex = isHealOrb ? 0x064e3b : isEnemy ? 0x2e063f : 0x052014;
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCoreColor: { value: new THREE.Color(coreHex) },
      uMidColor: { value: new THREE.Color(midHex) },
      uDarkColor: { value: new THREE.Color(darkHex) },
      uOverdrive: { value: 0 },
      uIntensity: { value: isHealOrb ? 1.95 : 1.75 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uOverdrive;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = position;
        float t = uTime * (2.6 + uOverdrive * 2.2);
        float wisp = sin(position.z * 7.5 - t * 3.0) * cos(position.x * 6.0 + t * 2.2) * 0.055;
        vec3 displaced = position + normal * wisp;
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
      uniform vec3 uDarkColor;
      uniform float uOverdrive;
      uniform float uIntensity;

      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      ${DEATH_NOISE_GLSL}

      void main() {
        vec3 p = normalize(vLocalPos);
        float t = uTime * (2.2 + uOverdrive * 1.6);
        float swirl = fbm2D(vec2(atan(p.y, p.x) * 2.0 + t * 0.8, p.z * 3.2 - t * 1.4));
        float ndv = clamp(dot(normalize(vNormalDir), normalize(vViewDir)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.85);

        float spectral = clamp(swirl * 0.95 + fresnel * 0.85 + uOverdrive * 0.28, 0.0, 1.0);
        vec3 col = mix(uDarkColor, uMidColor, smoothstep(0.18, 0.62, spectral));
        col = mix(col, uCoreColor, smoothstep(0.62, 0.94, spectral));

        float hdr = mix(0.65, uIntensity + uOverdrive * 0.55, clamp(fresnel * 0.9 + swirl * 0.55, 0.0, 1.0));
        gl_FragColor = vec4(col * hdr, 1.0);
      }
    `,
    toneMapped: false,
  });
}

/**
 * Sweeping Crypt Swarm (地穴虫群) plague crescent shader:
 * Jagged toxic wave crest + scrolling miasma turbulence + clean angular & radial fade.
 */
export function createCryptSwarmArcMaterial(isEnemy = false): THREE.ShaderMaterial {
  const brightHex = isEnemy ? 0xf5d0fe : 0xbef264;
  const midHex = isEnemy ? 0xc026d3 : 0x22c55e;
  const darkHex = isEnemy ? 0x4a044e : 0x064e3b;
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.92 },
      uBrightColor: { value: new THREE.Color(brightHex) },
      uMidColor: { value: new THREE.Color(midHex) },
      uDarkColor: { value: new THREE.Color(darkHex) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vLocalXZ;
      void main() {
        // RingGeometry is rotated into XZ plane; track normalized local coords
        vLocalXZ = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uBrightColor;
      uniform vec3 uMidColor;
      uniform vec3 uDarkColor;
      varying vec2 vLocalXZ;

      ${DEATH_NOISE_GLSL}

      void main() {
        float r = length(vLocalXZ);
        // RingGeometry inner=0.58, outer=1.08
        float rn = clamp((r - 0.58) / 0.50, 0.0, 1.0);
        float angle = atan(vLocalXZ.x, vLocalXZ.y);

        float miasma = fbm2D(vec2(angle * 6.5, rn * 4.2 - uTime * 5.2));
        float teeth = sin(angle * 22.0 + uTime * 8.0) * 0.05;
        float leadCrest = smoothstep(0.62, 0.95, rn + teeth) * (1.0 - smoothstep(0.95, 1.0, rn));
        float tailWake = smoothstep(0.0, 0.45, rn) * (1.0 - smoothstep(0.86, 1.0, rn));

        float mask = (tailWake * (0.45 + miasma * 0.85) + leadCrest * 1.45);
        vec3 col = mix(uDarkColor, uMidColor, clamp(miasma * 0.85 + rn * 0.45, 0.0, 1.0));
        col = mix(col, uBrightColor, clamp(leadCrest * 0.9 + miasma * rn * 0.4, 0.0, 1.0));

        float hdr = mix(0.95, 1.85, clamp(leadCrest + miasma * 0.45, 0.0, 1.0));
        gl_FragColor = vec4(col * hdr, clamp(mask * uOpacity * 0.86, 0.0, 0.95));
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
 * Necromantic summoning circle & life-timer rune ring on the ground beneath each summoned skeleton.
 */
export function createNecroSummonCircleMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uRemain: { value: 1 },
      uSpawnFlash: { value: 1 },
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
      uniform vec3 uColor;
      uniform float uRemain;
      uniform float uSpawnFlash;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float a = atan(p.y, p.x);

        // Remaining lifetime radial gauge on outer ring (0..1 around circumference)
        float normA = fract((a + 3.1415926) / 6.2831853);
        float lifeArc = step(normA, uRemain);
        float outerRing = smoothstep(0.045, 0.0, abs(r - 0.88)) * (0.28 + 0.85 * lifeArc);

        // Rotating occult rune segments
        float rotA = a + uTime * 1.5;
        float runes = step(0.32, fract((rotA + 3.14159) / 6.28318 * 10.0)) *
          smoothstep(0.66, 0.70, r) * (1.0 - smoothstep(0.80, 0.84, r));

        // 5-pointed necromantic star (pentagram-inspired polygon)
        float starA = a - uTime * 1.1;
        float pent = cos(floor(0.5 + starA / 1.256637) * 1.256637 - starA) * r;
        float starRing = smoothstep(0.032, 0.0, abs(pent - 0.46));

        float centerGlow = exp(-r * r * 5.0) * (0.25 + uSpawnFlash * 1.25);
        float energy = outerRing * 1.35 + runes * 0.75 + starRing * (0.65 + uSpawnFlash * 0.7) + centerGlow;

        vec3 hotWhite = vec3(0.92, 1.0, 0.95);
        vec3 col = mix(uColor, hotWhite, clamp(uSpawnFlash * 0.65 + outerRing * 0.35, 0.0, 1.0));
        float hdr = 1.35 + uSpawnFlash * 0.9;
        gl_FragColor = vec4(col * hdr, clamp(energy * 0.78, 0.0, 0.95));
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
 * Vertical rising necromantic soul-pillar beam played during the 0.55s skeleton emergence.
 */
export function createSoulPillarMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uAlpha: { value: 1 },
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
      uniform vec3 uColor;
      uniform float uAlpha;
      varying vec2 vUv;

      ${DEATH_NOISE_GLSL}

      void main() {
        float streaks = fbm2D(vec2(vUv.x * 7.0, vUv.y * 2.5 - uTime * 6.5));
        float vFade = smoothstep(0.0, 0.14, vUv.y) * pow(1.0 - vUv.y, 1.35);
        vec3 col = mix(uColor, vec3(0.94, 1.0, 0.96), streaks * 0.55) * 1.85;
        gl_FragColor = vec4(col, clamp(vFade * (0.45 + streaks * 0.85) * uAlpha, 0.0, 0.92));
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
 * Inward-spiraling magnetic taunt field for Skeleton Warrior (1-cell = 2.0u attraction zone).
 * Clearly shows incoming projectiles being pulled toward the Graveguard's shield!
 */
export function createMagnetFieldMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: 0.82 },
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
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float a = atan(p.y, p.x);

        // Exact 1-cell attraction perimeter at r = 0.94
        float outerRing = smoothstep(0.032, 0.0, abs(r - 0.94));
        // Dashed outer boundary ticks
        float ticks = step(0.35, fract((a - uTime * 0.9 + 3.14159) / 6.28318 * 16.0));
        float dashedTrack = smoothstep(0.022, 0.0, abs(r - 0.85)) * ticks;

        // Inward-contracting magnetic wave rings (pulses from r=0.94 -> r=0.22!)
        float wave1 = fract(r * 2.0 + uTime * 1.15);
        float inwardPulse = smoothstep(0.14, 0.0, abs(wave1 - 0.5)) * smoothstep(0.95, 0.3, r) * smoothstep(0.18, 0.35, r);

        // 4 curved spiral pull arms drawing inward
        float spiral = abs(sin((a + r * 3.6 - uTime * 2.4) * 2.0));
        float arms = smoothstep(0.92, 0.995, spiral) * smoothstep(0.94, 0.35, r) * smoothstep(0.2, 0.35, r);

        float energy = outerRing * 1.2 + dashedTrack * 0.75 + inwardPulse * 0.55 + arms * 0.65 + (1.0 - r) * 0.08;
        vec3 col = mix(uColor, vec3(0.92, 0.98, 1.0), clamp(outerRing * 0.5 + inwardPulse * 0.4, 0.0, 1.0)) * 1.45;
        gl_FragColor = vec4(col, clamp(energy * 0.65 * uOpacity, 0.0, 0.85));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}
