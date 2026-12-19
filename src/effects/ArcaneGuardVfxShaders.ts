import * as THREE from 'three';

const COSMIC_NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 41.73);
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
  float a = 0.55;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 2; i++) {
    v += a * noise2D(p);
    p = rot * p * 2.04 + vec2(2.3, 5.1);
    a *= 0.5;
  }
  return v;
}
`;

export interface ArcanePrismOptions {
  baseColor: number;
  rimColor: number;
  boostColor: number;
  intensity?: number;
}

/**
 * Faceted HDR crystalline energy prism shader for Ricochet Bolt (折射弹) & Homing Bolt (追踪弹).
 * uBoost (0 -> 1): shifts Ricochet into supercharged starlight-gold on bounce,
 * and shifts Homing into hyper-cyan overdrive as it accelerates!
 */
export function createArcanePrismMaterial(opts: ArcanePrismOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color(opts.baseColor) },
      uRimColor: { value: new THREE.Color(opts.rimColor) },
      uBoostColor: { value: new THREE.Color(opts.boostColor) },
      uBoost: { value: 0 },
      uIntensity: { value: opts.intensity ?? 1.75 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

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
      uniform vec3 uBaseColor;
      uniform vec3 uRimColor;
      uniform vec3 uBoostColor;
      uniform float uBoost;
      uniform float uIntensity;

      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      ${COSMIC_NOISE_GLSL}

      void main() {
        float ndv = clamp(abs(dot(normalize(vNormalDir), normalize(vViewDir))), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.9);
        float glint = fbm2D(vec2(vLocalPos.z * 5.0 - uTime * 4.5, (vLocalPos.x - vLocalPos.y) * 5.5));
        float spark = smoothstep(0.54, 0.86, glint);

        vec3 base = mix(uBaseColor, uBoostColor, uBoost * 0.72);
        vec3 rim = mix(uRimColor, vec3(1.0, 0.96, 0.78), uBoost * 0.65);
        vec3 col = mix(base, rim, clamp(fresnel * 0.85 + spark * 0.55, 0.0, 1.0));

        float hdr = mix(0.95, uIntensity + uBoost * 0.55, clamp(fresnel + spark * 0.5 + uBoost * 0.25, 0.0, 1.0));
        gl_FragColor = vec4(col * hdr, 1.0);
      }
    `,
    toneMapped: false,
  });
}

/**
 * Pitch-black Event Horizon singularity sphere with razor-sharp blazing photon-ring Fresnel rim.
 * Used by Arcane Collapse outbound orb and central singularity core!
 */
export function createSingularityOrbMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCharge: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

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
      uniform float uCharge;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      ${COSMIC_NOISE_GLSL}

      void main() {
        float ndv = clamp(dot(normalize(vNormalDir), normalize(vViewDir)), 0.0, 1.0);
        float photonRing = pow(1.0 - ndv, 2.6);
        float swirl = fbm2D(vec2(atan(vLocalPos.z, vLocalPos.x) * 2.5 + uTime * 3.0, vLocalPos.y * 4.0));

        // Pitch-black gravitational void at center; superheats cyan-white during charge phase
        vec3 voidCol = mix(vec3(0.02, 0.005, 0.05), vec3(0.18, 0.06, 0.35), uCharge * 0.7);
        vec3 ringViolet = vec3(0.75, 0.25, 1.0);
        vec3 ringCyan = vec3(0.45, 0.92, 1.0);
        vec3 ringCol = mix(ringViolet, ringCyan, clamp(uCharge * 0.85 + swirl * 0.35, 0.0, 1.0));

        float coreFlare = uCharge * uCharge * pow(ndv, 1.8) * 1.65;
        vec3 col = voidCol + ringCol * photonRing * (2.6 + uCharge * 1.4) + vec3(0.92, 0.98, 1.0) * coreFlare;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    toneMapped: false,
  });
}

/**
 * Two-stage Cosmic Singularity ground shader for Arcane Collapse (奥术坍缩):
 * - Phase 1 (uPhase = 0): Swirling logarithmic gravity-well vortex pulling across pullRadius (r=0.95),
 *   with contracting suction waves & subtle preview of inner blastRadius.
 * - Phase 2 (uPhase = 1, uCharge = 0..1): Locks onto the exact blastRadius (uBlastRatio),
 *   illuminating an overcharging 8-pointed cosmic star-rune matrix + converging detonation ring!
 */
export function createArcaneCollapseFieldMaterial(blastToPullRatio: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPhase: { value: 0 },
      uCharge: { value: 0 },
      uFade: { value: 1 },
      uBlastRatio: { value: blastToPullRatio * 0.94 },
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
      uniform float uPhase;
      uniform float uCharge;
      uniform float uFade;
      uniform float uBlastRatio;
      varying vec2 vUv;

      ${COSMIC_NOISE_GLSL}

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.02) discard;
        float a = atan(p.y, p.x);

        // --- Phase 1: Outer Pull Zone (r = 0.94) ---
        float pullOuter = smoothstep(0.022, 0.0, abs(r - 0.94)) * (1.0 - uPhase * 0.85);
        // Logarithmic accretion spiral arms pulling inward
        float spiralAngle = a + log(max(0.06, r)) * 4.2 - uTime * (4.2 + uPhase * 3.5);
        float spiralArms = pow(0.5 + 0.5 * sin(spiralAngle * 4.0), 3.0) * smoothstep(0.95, 0.14, r) * smoothstep(0.05, 0.18, r);
        // Contracting gravity ripples
        float ripple = fract(r * 2.8 + uTime * 1.9);
        float pullRipples = smoothstep(0.11, 0.0, abs(ripple - 0.5)) * smoothstep(0.94, 0.12, r) * (1.0 - uPhase);

        // --- Phase 2: Exact Blast Zone (r = uBlastRatio) ---
        float blastRim = smoothstep(0.024, 0.0, abs(r - uBlastRatio));
        float blastInnerTrack = smoothstep(0.014, 0.0, abs(r - (uBlastRatio - 0.055)));

        // Rotating 8-pointed cosmic star runes inside blast zone
        float starA = a - uTime * (1.4 + uPhase * 2.6);
        float oct1 = cos(floor(0.5 + starA / 1.570796) * 1.570796 - starA) * (r / max(0.01, uBlastRatio));
        float oct2 = cos(floor(0.5 + (starA + 0.785398) / 1.570796) * 1.570796 - (starA + 0.785398)) * (r / max(0.01, uBlastRatio));
        float starLines = max(
          smoothstep(0.028, 0.0, abs(oct1 - 0.62)),
          smoothstep(0.028, 0.0, abs(oct2 - 0.62))
        ) * step(r, uBlastRatio);

        // Converging detonation lock-on ring during Phase 2
        float targetR = mix(uBlastRatio, 0.06, uCharge);
        float convergeRing = uPhase * smoothstep(0.032, 0.0, abs(r - targetR)) * (1.35 + uCharge * 0.9);

        // Cosmic nebula noise floor inside blast zone
        float nebula = fbm2D(vec2(a * 2.4 - uTime * 1.5, r * 5.2 + uTime * 2.0));
        float blastFill = step(r, uBlastRatio) * (0.08 + uPhase * (0.22 + 0.34 * uCharge)) * (0.65 + nebula * 0.7);
        float centerWell = exp(-r * r * (22.0 - uCharge * 12.0)) * (0.55 + uCharge * 1.65);

        float energy =
          pullOuter * 1.1 +
          spiralArms * (0.72 - uPhase * 0.35) +
          pullRipples * 0.65 +
          blastRim * (0.65 + uPhase * 1.25) +
          blastInnerTrack * (0.25 + uPhase * 0.65) +
          starLines * (0.22 + uPhase * (0.85 + uCharge * 0.5)) +
          convergeRing +
          blastFill +
          centerWell;

        vec3 deepViolet = vec3(0.45, 0.14, 0.92);
        vec3 neonMagenta = vec3(0.88, 0.32, 1.0);
        vec3 astralCyan = vec3(0.32, 0.88, 1.0);
        vec3 whiteStar = vec3(0.94, 0.98, 1.0);

        vec3 col = mix(deepViolet, neonMagenta, clamp(spiralArms + pullRipples, 0.0, 1.0));
        col = mix(col, astralCyan, clamp(blastRim * uPhase + starLines * uPhase * 0.75 + uCharge * 0.45, 0.0, 1.0));
        col = mix(col, whiteStar, clamp(convergeRing * 0.75 + centerWell * uCharge * 0.85, 0.0, 1.0));

        float pulse = 0.9 + 0.14 * sin(uTime * (12.0 + uCharge * 20.0));
        float hdr = (1.05 + uPhase * 0.24 + uCharge * 0.22) * pulse;
        gl_FragColor = vec4(col * hdr, clamp(energy * 0.64 * uFade, 0.0, 0.84));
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
 * Prismatic Arcane Mirror Aegis shader for Spell Reflect (法术反制):
 * Rotating octagonal arcane mirror lattice + iridescent violet/cyan/gold Fresnel shimmer!
 */
export function createReflectBarrierMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.88 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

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
      uniform float uOpacity;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vec3 n = normalize(vNormalDir);
        vec3 v = normalize(vViewDir);
        float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.75);

        // Crisp prismatic mirror grid lines sweeping across the dome
        vec3 p = normalize(vLocalPos);
        float lat = abs(fract(p.y * 4.5 - uTime * 1.4) - 0.5);
        float lon = abs(fract(atan(p.z, p.x) / 0.785398 + uTime * 0.9) - 0.5);
        float grid = max(smoothstep(0.06, 0.0, lat), smoothstep(0.06, 0.0, lon));

        // Iridescent violet -> cyan -> gold prismatic shift
        float prism = sin(p.y * 5.0 + atan(p.z, p.x) * 2.0 - uTime * 6.0) * 0.5 + 0.5;
        vec3 violet = vec3(0.76, 0.38, 1.0);
        vec3 cyan = vec3(0.25, 0.88, 1.0);
        vec3 gold = vec3(1.0, 0.88, 0.42);

        vec3 col = mix(violet, cyan, prism);
        col = mix(col, gold, clamp(grid * 0.65 + fresnel * 0.45, 0.0, 1.0));

        float energy = fresnel * 1.05 + grid * 0.55 + 0.14;
        float hdr = mix(1.15, 2.05, clamp(fresnel + grid * 0.6, 0.0, 1.0));
        gl_FragColor = vec4(col * hdr, clamp(energy * uOpacity, 0.0, 0.92));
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
 * Radiant Emerald-Gold Spatial Shield shader for Position Swap miss-shield & Mirror Emblem (shieldHp > 0).
 */
export function createSwapShieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.75 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec2 vUv;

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
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec2 vUv;

      void main() {
        float ndv = clamp(abs(dot(normalize(vNormalDir), normalize(vViewDir))), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 2.1);

        // Spatial diamond weave scrolling gently upward
        vec2 g = vec2(vUv.x * 14.0 + vUv.y * 7.0, vUv.x * 14.0 - vUv.y * 7.0 - uTime * 1.8);
        float d1 = abs(fract(g.x) - 0.5);
        float d2 = abs(fract(g.y) - 0.5);
        float weave = max(smoothstep(0.055, 0.0, d1), smoothstep(0.055, 0.0, d2));

        vec3 emerald = vec3(0.18, 0.88, 0.62);
        vec3 gold = vec3(1.0, 0.88, 0.36);
        vec3 col = mix(emerald, gold, clamp(fresnel * 0.7 + weave * 0.45, 0.0, 1.0));

        float energy = fresnel * 0.9 + weave * 0.35 + 0.08;
        float hdr = mix(1.0, 1.65, clamp(fresnel + weave * 0.5, 0.0, 1.0));
        gl_FragColor = vec4(col * hdr, clamp(energy * uOpacity, 0.0, 0.86));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}
