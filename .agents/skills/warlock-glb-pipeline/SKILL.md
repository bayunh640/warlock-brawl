---
name: warlock-glb-pipeline
description: >-
  Use this skill whenever the user supplies a new .glb/.gltf 3D character, summon
  (such as Skeleton Mage/Warrior), weapon, or prop model from Meshy, Tripo3D, or
  Blender to inspect, compress, strip accessories, mount weapons onto skeleton bones,
  or integrate into Warlock Brawl (Three.js).
---

# Warlock Brawl 3D GLB Asset & Rigging Pipeline

Follow this runbook whenever importing or optimizing 3D `.glb` assets for `warlock_brawl`.

## 0. Local Blender 5.2.1 LTS Headless Automation (Verified Available!)

- **Executable**: `C:\Program Files\Blender Foundation\Blender 5.2\blender.exe` (**Blender 5.2.1 LTS**)
- Runs completely headless (`--background --factory-startup --python <script.py>`) without requiring the user to open the GUI.
- Use Blender headless Python (`bpy`) whenever a task needs real mesh/armature authoring that glTF JSON tools cannot do cleanly:
  - Adding hair chain bones (`hair.L.01~03`, `hair.R.01~03`, `hair.B.01~03`) + automatic/spatial vertex weight painting;
  - Posing fingers/palms cleanly around a weapon/staff handle or baking rest poses;
  - Authoring & exporting keyframed `AnimationClip`s (`Idle`, `Walk`, `CastSweep`, `CastOverhead`, `Death`) directly inside `.glb`;
  - Decimation + high-to-low normal baking.

## 1. Inspect the Raw Asset First

Before modifying any `.glb`, check file size, per-mesh triangle counts, texture resolutions, node hierarchy, and skin joints:

```powershell
Set-Location -Path 'D:\project\antigarvity1\warlock_brawl'
$f = Get-Item '<INPUT_GLB>'
Write-Host ("File Size: {0:N2} MB" -f ($f.Length / 1MB))
npx.cmd --yes @gltf-transform/cli inspect '<INPUT_GLB>'
```

Inspect bone names and verify which meshes are skinned (`JOINTS_0`, `WEIGHTS_0`) versus static accessories (e.g., `TailHat`, `Staff`) before simplifying.

## 2. Target MOBA Performance Budgets (Top-Down 45° View)

A `2.15u`-tall wizard renders at ~110px height on screen in 4-player FFA. Never leave >50k tris on a skinned character:

- **Hero body (`SkinnedMesh`)**: `12,000 ~ 16,000` tris (use `simplifyPrimitive` per mesh so low-poly accessories are not crushed).
- **Weapon / Staff**: `1,500 ~ 2,500` tris.
- **Total per wizard**: `~15,000 ~ 18,000` tris, final `.glb` size **`1.5 ~ 2.5 MB`**.
- **Textures**: `baseColorTexture` capped at `1024×1024` JPEG (`q=88`); `normalTexture` & `metallicRoughnessTexture` capped at `512×512` JPEG (`q=82`).

## 3. Compress & Mount via Reusable Script

Use [optimize_glb.mjs](./scripts/optimize_glb.mjs) to strip unwanted nodes, mount a weapon node to a hand bone, run targeted per-mesh `meshoptimizer` simplification (preserving `JOINTS_0` / `WEIGHTS_0`), and resize textures:

```powershell
node 'D:\project\antigarvity1\.agents\skills\warlock-glb-pipeline\scripts\optimize_glb.mjs' `
  --input 'd:\project\meshy1\model.glb' `
  --output 'D:\project\antigarvity1\warlock_brawl\public\models\wizard.glb' `
  --copy 'd:\project\meshy1\model-game.glb' `
  --drop TailHat `
  --body-node Character --body-ratio 0.0028 `
  --aux-node Staff --aux-ratio 0.32
```

Verify the script output confirms:
1. Both body and weapon meshes survived `prune()` (watch out for detached primitives being pruned!).
2. `JOINTS_0` and `WEIGHTS_0` remain present on the simplified skinned mesh.

## 4. Mandatory Three.js Integration Rules (`src/entities/Wizard.ts`)

1. **Always clone rigged GLBs with `SkeletonUtils.clone(template.scene)`** — never `scene.clone(true)`, which breaks `SkinnedMesh` bone bindings when spawning 4 wizards.
2. **Sanitized Bone Lookup**: Three.js `GLTFLoader` strips dots from node names (`thigh.L -> thighL`, `tail.01 -> tail01`). Always look up both the raw name and `THREE.PropertyBinding.sanitizeNodeName(name)`.
3. **SkinnedMesh Flags**: Set `child.frustumCulled = false` (prevents bone-animated clipping) and `child.receiveShadow = false` (prevents self-shadow acne and cuts fragment shadow cost).
4. **Character-Space Bone Rotations**: Blender rigs have arbitrary bone roll. Compute parent world orientation at bind pose relative to character root, then apply rotations via:
   `Q_local = parentWorldInv * Q_worldDelta * parentWorld * restQuat`.
5. **Secondary Hair/Cloth Motion without Hair Bones**: Use `onBeforeCompile` on `SkinnedMesh` `MeshStandardMaterial`s with a shared `customProgramCacheKey` (all 4 wizards share 1 compiled program), driven by a 2nd-order damped spring (`hairLagPos`/`hairLagVel`). Strictly lock face, eyes, cat ears, and staff-gripping hands in the bind-pose spatial mask.

## 5. Verification

1. Run `npm.cmd run build` and `node scripts/test_physics.ts` inside `D:\project\antigarvity1\warlock_brawl`.
2. Visually verify facing direction (`+Z`), grounding (`y=0.000`), weapon grip, and zero console/WebGL errors at `http://localhost:5173/?preview=turnaround`.
