---
name: warlock-webgl-perf
description: >-
  Use this skill whenever authoring or modifying Three.js spell VFX, GLSL shaders,
  particles, maps, lighting, or investigating frame-rate drops and stutter in
  Warlock Brawl.
---

# Warlock Brawl Three.js & WebGL Performance Guardrails

Strict architectural rules learned from real GPU bottlenecks in `warlock_brawl` (Three.js + `EffectComposer` + `UnrealBloomPass` + `OutputPass`).

## 1. Zero Dynamic `PointLight` Rule (Prevent Shader Recompilation Storms)

- **NEVER** instantiate `new THREE.PointLight(...)` inside projectiles, AOE zones, summons, or particles (`Fireball`, `MeteorStrike`, `BlizzardZone`, `ArcaneCollapse`, `CryptSwarm`, `SkeletonMage`, `SoulHealOrb`).
- Changing scene `PointLight` count alters `#define NUM_POINT_LIGHTS N` on every `MeshStandardMaterial` and triggers synchronous main-thread GLSL recompilation hitches.
- Instead, expose plain scalar light descriptors (`lightColorHex`, `lightIntensity`, `lightDistance`) on spell entities and let `WarlockBrawlGame.syncSpellLightPool()` in `src/main.ts` assign the top 4 active spells to the **fixed persistent 4-light `spellLightPool`** (unused lights set `intensity = 0`, never removed from `scene`).

## 2. Draw-Call & Shader Fill-Rate Budgets

- **Repeated VFX Meshes**: Always batch ≥6 identical moving VFX meshes (e.g., Blizzard icicle spears) into a single `THREE.InstancedMesh` instead of separate `THREE.Mesh` objects.
- **Large Ground / AOE Shaders** (`ShrinkZone`, `BlizzardZone`, `ArcaneCollapse`, `MeteorStrike`):
  - Keep `fbm2D` to **2–3 octaves** max (never stack multiple 4-octave FBM calls on overlapping full-screen rings/cylinders).
  - Never emit duplicate particles for the same spell in both the 60Hz physics loop (`main.ts`) and `updateVisuals()`. Throttle continuous spell emitters to `~10–14/s`.
- **Renderer & Post-Processing (`src/main.ts`)**:
  - Cap `pixelRatio <= 1.5`.
  - Keep `HalfFloatType` render target at `samples: 2` (`WebGLRenderer({ antialias: false })`).
  - Keep `UnrealBloomPass` at **half resolution** (`Math.floor(w * 0.5), Math.floor(h * 0.5)`) both on init and inside `onResize` (after `composer.setSize`).
  - Keep directional shadow map at `1024×1024` (`THREE.PCFShadowMap`).

## 3. Linear Color Space & Anti-Bloom-Blowout Calibration

- `EffectComposer` + `OutputPass` applies linear-to-sRGB encoding to **all** `ShaderMaterial`s. Ground/terrain shaders (`IcePatch`, `MapManager`) must use darker linear-calibrated RGBs so bright maps (Map 3 Snowfield) do not wash out to white.
- Keep `UnrealBloomPass` threshold at **`1.18`** so lit snow/sand floors stay below bloom threshold.
- Keep additive explosion flash domes compact (`radius <= 2.4u`, opacity `<= 0.38`, HDR `<= 1.35`) so multi-spell detonations stay crisp without whiteout.

## 4. Profiling Stutter with Chrome DevTools

When the user reports lag or frame drops:
1. Ensure Vite dev server is running (`http://localhost:5173/`).
2. Use the installed **Chrome DevTools MCP** plugin to capture a real performance trace during active 4-player combat (especially when Blizzard, Arcane Collapse, Meteor, and Raise Skeleton overlap).
3. Inspect main-thread long tasks (shader compile vs JS GC), frame time distribution, and `renderer.info.render.calls` / `triangles` before proposing fixes.

## 5. Verification

After any rendering or VFX edit, run inside `D:\project\antigarvity1\warlock_brawl`:
```powershell
npm.cmd run build
node scripts/test_physics.ts
```
