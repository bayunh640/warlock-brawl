import * as THREE from 'three';

const FROST_NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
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
    p = rot * p * 2.05 + vec2(3.1, 7.4);
    a *= 0.5;
  }
  return v;
}

// Hexagonal grid distance to cell border (0 at edge, >0 inside)
float hexEdgeDist(vec2 p) {
  p.x *= 1.1547005;
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(p, r) - h;
  vec2 b = mod(p - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  vec2 av = abs(gv);
  float d = max(dot(av, normalize(vec2(1.0, 1.7320508))), av.x);
  return 0.5 - d;
}
`;

/**
 * Faceted HDR crystalline ice material for Ice Lance (冰锥术) and Ice Armor prism shards.
 * Combines cool glacial sapphire depth with blazing cyan-white Fresnel edges and internal ice glint.
 */
export function createIceCrystalMaterial(isEnemy = false): THREE.ShaderMaterial {
  const coreHex = isEnemy ? 0xf5d0fe : 0xf0f9ff;
  const midHex = isEnemy ? 0x67e8f9 : 0x38bdf8;
  const deepHex = isEnemy ? 0x4c1d95 : 0x0369a1;
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCoreColor: { value: new THREE.Color(coreHex) },
      uMidColor: { value: new THREE.Color(midHex) },
      uDeepColor: { value: new THREE.Color(deepHex) },
      uIntensity: { value: 1.65 },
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
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uDeepColor;
      uniform float uIntensity;

      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      ${FROST_NOISE_GLSL}

      void main() {
        vec3 n = normalize(vNormalDir);
        vec3 v = normalize(vViewDir);
        float ndv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 2.1);

        // Internal crystalline facet glint & sliding ice-vein shimmer
        float glint = fbm2D(vec2(vLocalPos.z * 5.2 - uTime * 3.4, (vLocalPos.x + vLocalPos.y) * 6.0));
        float crystalBand = smoothstep(0.55, 0.85, glint);
        float tipHeat = smoothstep(-0.2, 0.75, vLocalPos.z);

        vec3 col = mix(uDeepColor, uMidColor, clamp(ndv * 0.65 + tipHeat * 0.45, 0.0, 1.0));
        col = mix(col, uCoreColor, clamp(fresnel * 0.85 + crystalBand * 0.6, 0.0, 1.0));

        float hdr = mix(0.85, uIntensity, clamp(fresnel * 0.9 + crystalBand * 0.55 + tipHeat * 0.25, 0.0, 1.0));
        gl_FragColor = vec4(col * hdr, 0.96);
      }
    `,
    transparent: true,
    toneMapped: false,
  });
}

/**
 * Hexagonal crystalline frost barrier for Ice Armor (冰甲术).
 */
export function createIceArmorShieldMaterial(): THREE.ShaderMaterial {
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

      ${FROST_NOISE_GLSL}

      void main() {
        float ndv = clamp(abs(dot(normalize(vNormalDir), normalize(vViewDir))), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.85);

        // Hexagonal frost lattice scrolling gently upward
        vec2 hexUv = vec2(vUv.x * 12.0, vUv.y * 5.2 - uTime * 0.45);
        float edge = hexEdgeDist(hexUv);
        float hexLine = 1.0 - smoothstep(0.025, 0.085, edge);

        // Sweeping frost sheen
        float sheen = smoothstep(0.35, 0.85, sin(vUv.y * 9.0 - uTime * 3.8 + vUv.x * 6.28) * 0.5 + 0.5);
        float verticalFade = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.84, 1.0, vUv.y));

        vec3 iceCyan = vec3(0.22, 0.75, 0.98);
        vec3 iceWhite = vec3(0.88, 0.97, 1.0);
        vec3 col = mix(iceCyan, iceWhite, clamp(hexLine * 0.75 + fresnel * 0.6 + sheen * 0.25, 0.0, 1.0));

        float energy = (fresnel * 0.85 + hexLine * 0.55 + 0.12) * verticalFade;
        float hdr = mix(1.0, 1.75, clamp(hexLine + fresnel, 0.0, 1.0));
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
 * Ground rotating 6-fold crystal snowflake aura beneath an Ice-Armored wizard.
 */
export function createIceArmorAuraMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.75 },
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
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float a = atan(p.y, p.x) + uTime * 1.1;

        float outerRing = smoothstep(0.04, 0.0, abs(r - 0.88));
        // 6-fold snowflake crystal arms
        float symA = mod(a + 3.14159, 1.0471975) - 0.5235987;
        float armDist = abs(sin(symA)) * r;
        float arms = smoothstep(0.045, 0.0, armDist) * smoothstep(0.25, 0.42, r) * (1.0 - smoothstep(0.84, 0.92, r));
        float hexPoly = cos(floor(0.5 + a / 1.0471975) * 1.0471975 - a) * r;
        float hexRing = smoothstep(0.032, 0.0, abs(hexPoly - 0.56));

        float mask = clamp(outerRing * 1.15 + arms * 0.9 + hexRing * 0.95, 0.0, 1.4);
        vec3 col = mix(vec3(0.22, 0.74, 0.98), vec3(0.92, 0.98, 1.0), clamp(outerRing + hexRing * 0.6, 0.0, 1.0));
        gl_FragColor = vec4(col * 1.45, clamp(mask * 0.68 * uOpacity, 0.0, 0.9));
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
 * Blizzard Zone (暴风雪) ground shader:
 * - Telegraph (uActive = 0): rotating 6-fold crystalline snowflake sigil + converging lock-on ring.
 * - Active storm (uActive = 1): frozen fractured ice ground + glowing cyan frost cracks + swirling vortex.
 */
export function createBlizzardZoneMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uActive: { value: 0 },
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
      uniform float uActive;
      uniform float uFade;
      varying vec2 vUv;

      ${FROST_NOISE_GLSL}

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.02) discard;
        float a = atan(p.y, p.x);

        // Exact blast radius boundary at r = 0.92
        float outerRing = smoothstep(0.025, 0.0, abs(r - 0.92));
        float innerTrack = smoothstep(0.014, 0.0, abs(r - 0.84));

        // 6-fold snowflake rune arms
        float rotA = a + uTime * (0.9 + uActive * 1.6);
        float symA = mod(rotA + 3.1415926, 1.0471975) - 0.5235987;
        float arm = smoothstep(0.022, 0.0, abs(sin(symA)) * r) * step(r, 0.88);
        // Side barbs along snowflake arms
        float barb = smoothstep(0.02, 0.0, abs(abs(sin(symA)) * r - (r - 0.42) * 0.55)) *
          smoothstep(0.42, 0.48, r) * (1.0 - smoothstep(0.76, 0.82, r));
        float hexPoly = cos(floor(0.5 + (a - uTime * 1.1) / 1.0471975) * 1.0471975 - (a - uTime * 1.1)) * r;
        float hexLine = smoothstep(0.02, 0.0, abs(hexPoly - 0.52));

        // Converging telegraph ring
        float targetR = mix(0.92, 0.06, uProgress);
        float convergeRing = (1.0 - uActive) * smoothstep(0.032, 0.0, abs(r - targetR)) * 1.5;

        // Active storm: swirling glacial vortex + fractured glowing ice veins (lightweight 2-oct + 1-oct)
        float vortexAngle = a + r * 3.8 - uTime * 3.6;
        float swirl = fbm2D(vec2(cos(vortexAngle) * 2.2 + r * 2.0, sin(vortexAngle) * 2.2 - uTime * 1.2));
        float iceCracks = 1.0 - smoothstep(0.015, 0.085, abs(noise2D(p * 4.5) - 0.5));
        float activeFloor = uActive * smoothstep(0.92, 0.1, r) * (0.22 + swirl * 0.45 + iceCracks * 0.55);
        float telegraphFloor = (1.0 - uActive) * smoothstep(0.92, 0.15, r) * (0.08 + 0.18 * uProgress);

        float pulse = 0.88 + 0.16 * sin(uTime * 11.0);
        float energy =
          outerRing * (1.35 + uActive * 0.3) +
          innerTrack * 0.6 +
          (arm + barb) * (0.72 - uActive * 0.28) +
          hexLine * 0.78 +
          convergeRing +
          activeFloor +
          telegraphFloor;

        vec3 deepFrost = vec3(0.08, 0.48, 0.88);
        vec3 brightCyan = vec3(0.42, 0.88, 1.0);
        vec3 snowWhite = vec3(0.92, 0.98, 1.0);

        vec3 col = mix(deepFrost, brightCyan, clamp(swirl * 0.65 + uActive * 0.25 + hexLine * 0.4, 0.0, 1.0));
        col = mix(col, snowWhite, clamp(outerRing * 0.7 + convergeRing * 0.6 + iceCracks * uActive * 0.65 + arm * 0.35, 0.0, 1.0));
        col *= (1.25 + uActive * 0.25) * pulse;

        float alpha = clamp(energy * 0.78 * uFade, 0.0, 0.94);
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
 * Swirling translucent snow-wind vortex veil wrapping the Blizzard storm cylinder.
 */
export function createBlizzardVortexWallMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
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
      uniform float uOpacity;
      varying vec2 vUv;

      ${FROST_NOISE_GLSL}

      void main() {
        // Diagonal swirling wind streaks around the cylinder (single fbm2D for fast fill-rate)
        vec2 windUv = vec2(vUv.x * 6.0 - uTime * 2.1 + vUv.y * 1.4, vUv.y * 3.5 + uTime * 0.8);
        float n1 = fbm2D(windUv);
        float streaks = smoothstep(0.32, 0.82, n1 * 1.12);
        float vMask = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));

        vec3 col = mix(vec3(0.32, 0.78, 1.0), vec3(0.92, 0.98, 1.0), streaks) * 1.35;
        gl_FragColor = vec4(col, clamp(streaks * vMask * uOpacity * 0.58, 0.0, 0.75));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}
