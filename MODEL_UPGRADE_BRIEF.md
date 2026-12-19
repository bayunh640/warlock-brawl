# 《术士之战 (Warlock Brawl)》3D 角色模型升级任务书

> **给执行者的说明**：本项目是一款基于 **Vite + TypeScript + Three.js** 的纯前端 3D 俯视角竞技场游戏。底层物理、碰撞、AI 与 16 个技能的数值平衡（v8，经 30,000+ 局模拟验证）**已定型**。本次任务专注于根据用户提供的**三视图参考图**，全面重塑游戏内的角色 3D 模型、材质质感与动作表现。

---

## 1. 任务目标与范围边界

### 核心目标
1. **严格还原用户提供的三视图参考图**（正面 / 侧面 / 背面，含比例、剪影、服饰结构、法杖造型与核心视觉记忆点），将当前占位级“胶囊体 + 圆锥帽”术士模型升级为高完成度、俯视角下辨识度极佳的 3D 术士角色。
2. **区分敌我阵营**：保持玩家（蓝/金主调）与敌方 Bot（绯红/紫主调）在混战中一眼可辨，同时尊重三视图的设计风格。
3. **升级角色动态表现**：在现有待机/移动/施法/击退/阵亡框架上，丰富角色动作细节（如法袍/披风微摆、施法挥杖与蓄力反馈、受击硬直、闪现加速视觉反馈等）。
4. **（可选扩展，若用户提供对应参考图）**：同步升级 `src/entities/SkeletonMage.ts` 中的**骷髅法师**与**骷髅战士**召唤物模型。

### 严格红线（禁止修改）
- **严禁修改** `src/config/constants.ts` 中的任何 `PHYSICS` 与 `COMBAT` 数值、技能冷却、伤害、击退或碰撞半径。
- **严禁修改** `src/core/Physics.ts`、`src/ai/BotController.ts` 及 `scripts/simulate_meta.ts` 的逻辑判定。
- 所有视觉改动必须保持 **Headless 物理测试与生产构建 100% 通过**。

---

## 2. 项目渲染环境与视角规范

在建模与调材质时，请务必以**游戏真实俯视角**为第一评判标准（而非仅在平视特写下好看）：

| 参数 | 当前代码配置（`src/main.ts` / `src/config/constants.ts`） | 建模/材质注意点 |
| :--- | :--- | :--- |
| **渲染器** | `WebGLRenderer({ antialias: true })`，`PCFSoftShadowMap`，`ACESFilmicToneMapping`（`exposure = 1.08`） | ACES 色调映射会轻微压暗高饱和色，发光源适当提高 `emissiveIntensity`（`0.8 ~ 2.2`） |
| **相机视角** | `PerspectiveCamera(45°, 0.1, 150)`，相对目标偏移 `(0, +25, +17)`（约 **55.8° 俯角**） | **顶视/斜俯视剪影权重最高**：帽子、双肩、披风、法杖与配色分区必须大块清晰，避免过碎的微纹理 |
| **光照体系** | `HemisphereLight(0x9ec5ff, 0x1a2234, 0.9)` + 主太阳光 `DirectionalLight(0xfff4e0, 1.55)` 位于 `(16, 32, 18)`（2048 阴影）+ 轮廓光 `DirectionalLight(0x38bdf8, 0.45)` 位于 `(-18, 12, -16)` | 材质 `roughness` 与 `metalness` 应有层次对比（布料 `0.65~0.85`、金属饰件 `metalness 0.5~0.8, roughness 0.25~0.4`、宝石/法杖发光体带 `emissive`） |

---

## 3. 坐标系、尺度与空间契约（必须严格遵守）

1. **坐标系与朝向**：
   - Three.js 右手坐标系，**`+Y` 朝上**，角色脚底严格贴合地面 **`y = 0`**。
   - **角色正面必须严格朝向 `+Z` 轴**（代码中 `facingAngle = Math.atan2(dx, dz)`，并直接赋值给 `this.visualPivot.rotation.y`）。
2. **尺寸约束**：
   - 角色圆形碰撞半径：`PHYSICS.WIZARD_RADIUS = 0.7`（直径 `1.4` 单位）。
   - 推荐角色总高度：**`1.95 ~ 2.25` 单位**（若帽子特别高，最高勿超过 `2.45`，避免遮挡位于 `y = 2.9` 的头顶血条 Sprite）。
   - 身体主体横向半径控制在 `<= 0.75`（法杖/帽檐等非核心轮廓可略超出至 `0.95`），确保与障碍物/其他角色贴边时不穿模。
3. **关键挂点与特效对齐**：
   - 法术发射点 `getCastOrigin()`：位于 `(x + sin(angle)*1.05, y = 1.15, z + cos(angle)*1.05)`，法杖前端建议指向 `+Z` 偏左或偏右（当前法杖基座在 `(-0.48, 0, 0.25)`，顶部水晶在 `y ≈ 1.66`），使火球看起来自然从杖尖发出。
   - 护盾特效包裹尺寸：`reflectShieldGroup`（半径 `1.18` 球体，中心 `y = 1.05`）与 `iceArmorGroup`（半径 `0.84`、高 `1.5` 冰晶壳，中心 `y = 0.95`），新模型主体需能被这两个护盾自然包裹。

---

## 4. 代码架构与接口契约（`src/entities/Wizard.ts`）

### 场景图节点层级（不可破坏）
```text
Wizard.root                      // 仅做世界坐标位移插值 (prevPosition -> position) + 挂载地面光环/护盾/血条
└── visualPivot                  // 仅做水平朝向旋转 (rotation.y = facingAngle) + 脚底朝向箭头
    └── bodyContainer            // 承载完整角色 3D 模型！击退倾斜 (rotation.x/z)、受击挤压 (scale)、阵亡倒地 (rotation.x) 均作用于此
```

### 必须兼容的运行时视觉钩子
无论采用哪种实现路径，都必须正确维护以下属性（均在 `src/entities/Wizard.ts`）：
- `this.flashMaterials: THREE.MeshStandardMaterial[]` 与 `this.baseMaterialColors: THREE.Color[]`：
  - **二者长度与索引必须严格 1:1 对应**。
  - `syncVisuals()` 会在受击闪白（`hitFlashTimer`）、岩浆灼烧红闪（`inDangerZone`）、阵亡置灰（`!alive`）与重开恢复（`resetToSpawn()`）时遍历它们。
  - 若某些部件（如法杖宝石、眼睛、自发光符文）不希望被受击覆盖变黑，**不要**加入 `flashMaterials`，或单独维护自发光基准色。
- `this.staffGroup: THREE.Group | null`：施法时（`castAnimTimer`）自动触发前推/挥动动画。
- `this.staffCrystalMat: THREE.MeshStandardMaterial | null`：蓄力/施法时动态提升 `emissiveIntensity`。
- **（加分项）闪现加速反馈**：`Wizard` 现已拥有 `public blinkHasteTimer`（闪现后 `1.0s` 内 `+20%` 移速），可在 `syncVisuals()` 中为其增加清爽的疾风脚环或流光提示。
- **材质与显存安全**：所有 `Mesh` 开启 `castShadow = true`（关键主体同时 `receiveShadow = true`）；若实例化多个角色（玩家 + Bot），材质实例必须独立，防止受击闪白互相污染。

### 推荐实现路径（二选一，或双轨兼容）
- **路径 A（推荐，纯代码高精程序化模型）**：
  - 将复杂模型构建抽离为独立模块（如 `src/entities/models/WizardModelBuilder.ts`），返回结构化句柄 `{ group, flashMaterials, baseMaterialColors, staffGroup, staffCrystalMat, animParts }`，由 `Wizard.ts` 的 `buildProceduralModel(palette)` 调用。
  - 善用 Three.js 进阶几何体（`LatheGeometry` 做修身/褶皱法袍与弧形帽檐、`TubeGeometry` / `CatmullRomCurve3` 做扭曲木质法杖与飘带、`ExtrudeGeometry` 做护肩/领口/金属徽章、低模雕刻感分组）并配合精致的局部动画（行走摆臂/衣摆晃动、施法举杖、待机悬浮水晶自转）。
- **路径 B（外部 `.glb` / `.gltf` 资产接入）**：
  - 将模型放于 `public/models/wizard.glb`（支持通过 `?model=...` URL 参数切换预览），并升级 `Wizard.ts` 中的 `tryLoadGltfModel()`：
    - 保持自动归一化高度至 `~1.95 ~ 2.15` 并贴地（`box.min.y === 0`）；
    - 若 `.glb` 含骨骼动画，接入 `THREE.AnimationMixer` 绑定 `Idle / Walk / Cast / Death`；
    - 保留离线/加载失败时的程序化模型兜底。

---

## 5. 召唤物模型参考（可选扩展）

若本次一并美化召唤物，涉及文件为 `src/entities/SkeletonMage.ts`：
- **坐标与尺度**：`+Z` 朝前，脚底 `y = 0`，碰撞半径 `PHYSICS.SKELETON_RADIUS = 0.52`。
- **骷髅法师（`role === 'mage'`，8 HP）**：总高约 `1.45`（血条在 `y = 1.68`），视觉特征为亡灵法袍 + 骷髅头 + 法杖（每 3s 远程施法）。
- **骷髅战士（`role === 'warrior'`，16 HP）**：总高约 `1.55`（血条在 `y = 1.76`），视觉特征为重甲 + 显眼的大型塔盾（代表其“1 格范围自动吸引敌方弹道”的坦克机制），切勿遮挡或破坏脚底的 `attractAuraRing`。

---

## 6. 用户三视图参考图说明（由用户补充）

> **请用户提交给执行者时在此附上三视图图片，并按需勾选/填写偏好：**
> - **附带参考图**：`[在此附上正面 / 侧面 / 背面三视图]`
> - **目标美术风格**：`[例如：低多边形风格化 (Low-Poly Stylized) / 暗黑卡通手绘感 / 奇幻 Q 版高辨识度]`
> - **玩家 vs 敌方 Bot 区分方式**：`[例如：同模型换色（玩家蓝金 vs Bot 绯红紫） / 玩家与 Bot 使用不同兜帽/饰品细节]`
> - **本次修改范围**：`[ ] 仅主角与 Bot 术士模型   [ ] 同步美化骷髅法师/战士   [ ] 同步优化场景/特效`

---

## 7. 交付与验收清单

完成修改后，请确保满足以下全部标准：
1. **构建零报错**：在 `warlock_brawl` 目录执行 `npm run build`（含 `tsc --noEmit`）通过。
2. **回归测试全绿**：执行 `node scripts/test_physics.ts` 输出 `ALL PHASE 9 INVARIANTS VERIFIED.`。
3. **实战视觉核验**（运行 `npm run dev` 打开 `http://localhost:5173/`）：
   - 玩家与 Bot 均正确朝向鼠标/目标方向（无背对或 90° 偏转问题）；
   - 移动、施法、被火球击退倾斜、受击白闪、冰甲/法术反制护盾包裹、岩浆红闪、阵亡倒地、重开复位全部表现正常；
   - 俯视角下轮廓锐利、配色和谐、不遮挡头顶血条，帧率稳定 60 FPS（单角色建议 `<= 15,000 tris`）。
