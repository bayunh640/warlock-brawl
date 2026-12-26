# 《术士之战》(Warlock Brawl) — 跨设备交接书 & 架构演进建议

> **交接日期**：2026-12-26（v1.5.0）
> **项目路径**：`warlock-brawl/`（已随仓打包 3 个专用 Agent Skills 至 `.agents/skills/`）
> **当前状态**：`v1.5.0` 已验证并发布（全场景中世纪动态变速 BGM + 后台播放开关 + 竞技场观众击杀/欢呼鼓掌/缩圈警报升级），完整改动见 [CHANGELOG.md](./CHANGELOG.md)。

---

## 1. 给接手 Gemini 的 30 秒冷启动指南

在新电脑克隆本仓库后，按以下顺序即可直接开工：

```bash
# 1. 建议 Node.js 24，与 CI 一致
npm ci

# 2. 启动本地开发服（Windows PowerShell 建议用 npm.cmd）
npm run dev -- --port 5173 --strictPort

# 3. 生产构建与完整回归（上游 CI 执行其中的 test:physics 和构建）
npm run build
npm test

# 4. 经济与平衡蒙特卡洛抽检（默认 500 组，严格 2 低优先级 Worker，不打满 CPU）
npm run sim:economy
```

**常用调试与预览入口**：
- 正常进入游戏（标题页 -> 配置 4 技能 -> 开打）：`http://localhost:5173/`
- 跳过标题页直接 4 人混战：`http://localhost:5173/?autostart=1`
- 3D 角色三视图 & 4 人 45.7° 辨识度核验页：`http://localhost:5173/?preview=turnaround`（亦可在游戏设置 → 开发者入口输入密码 `gemini` 直达）
- 中世纪音效试听与声学体检台：`http://localhost:5173/?preview=sfx`（同样收纳于设置 → 开发者入口）
- 多地图中世纪 BGM 与缩圈变速试听台：`http://localhost:5173/?preview=bgm`（同样收纳于设置 → 开发者入口）
- 强制指定 GLB 高精模对比：`http://localhost:5173/?model=glb`（或游戏内 **设置 → 角色画风** 一键热切换）

> **内置项目技能（务必先看）**：仓内 `.agents/skills/` 已随仓附带 3 个专属 Skill，涉及对应领域请直接查阅：
> - `.agents/skills/warlock-webgl-perf/SKILL.md` — WebGL 性能红线与渲染预算
> - `.agents/skills/warlock-balance-sim/SKILL.md` — 6 回合经济 & 4-Bot FFA 平衡模拟规范
> - `.agents/skills/warlock-glb-pipeline/SKILL.md` — GLB 压缩与骨骼接入管线（如需回切或扩展高模）

---

## 2. 当前项目现状全景（As-Is Baseline）

### 2.1 核心玩法与物理手感（"真·术士之战" 岩浆击退流）
- **定步长物理**：严格 `60Hz`（`FIXED_DT = 1/60`）与渲染解耦；速度矢量严格解耦为 `FinalVelocity = InputVelocity + KnockbackVelocity`（[src/core/Physics.ts](src/core/Physics.ts)）。
- **击退与低血量增幅（Smash 机制）**：
  - 基础击退冲量 `KNOCKBACK_FORCE = 37`、阻尼 `0.0015`（满血约击退 `6.0u`，`1u ≈ 6.161` 冲量），击退后带 50% -> 0% 持续 1s 的减速反馈。
  - **残血击退增幅**：`LOW_HP_KNOCKBACK_MAX_BONUS = 0.54`（50% 血量时受到 `1.27×` 击退，空血极限 `1.54×`），让“压血线 -> 轰进岩浆”成为核心击杀手段。
- **圆形大岩浆海与 5 阶段缩圈**（[src/maps/ShrinkZone.ts](src/maps/ShrinkZone.ts)、[src/config/constants.ts](src/config/constants.ts)）：
  - 外圈边界 `ARENA_RADIUS = 26u`，开局安全半径 `INITIAL_SAFE_RADIUS = 18.0u`（开局即有 `8u` 宽外圈深岩浆海）。
  - 缩圈节奏：`15s -> 14u` -> `30s -> 8.5u` -> 后续每 `10s` 缩 `25%` -> 第 5 阶段起持续缓慢缩至 `0` 且岩浆每秒伤害 `+1`。

### 2.2 技能树、6 回合商店经济与最新平衡基线
- **5 学派 16 技能**（固定火球术 + 每学派至多选 1 个，共自选 4 技能）：
  - **火焰**：火球连发、大火球（吞弹道每次伤害 `-1` / 击退 `-0.7u`）、陨石术
  - **奥术**：折射弹、奥术坍塌（替代旧黑洞）、追踪弹
  - **冰霜**：冰锥术、冰甲术、暴风雪
  - **死亡**：死亡缠绕（穿地形 + 飞回治疗弹）、唤尸术（骷髅法师 + 吸弹道骷髅战士）、地穴虫群
  - **护卫**：闪现、移形换位（可二次施放，Lv.1/2/3 命中伤害和落空护盾各为 0/3/6）、法术反制
- **6 回合锦标赛经济系统**（[src/config/economy.ts](src/config/economy.ts)）：
  - 含每回合基础金 + 排名/伤害/岩浆击杀赏金（熔岩处决 `+2G`）+ 首位阵亡 `2G` 追赶补助；
  - 商店支持 **技能升级（Lv.1~3，含 `kbMult` 击退成长）**、**被动装备**、**一次性消耗品**，支持 **逐步回退 & 一键重置**，每回合结束展示完整记分板（直伤 / 间接岩浆伤 / 击杀 / Build）。
- **锦标赛结算**每回合按 4 / 2 / 1 / 0 计分，同分再看胜场和累计直伤。最后一次淘汰后，演出不再推进战斗。
- **最新平衡基线**在两个低优先级进程上跑了 2,000 场、12,000 回合（高难 Bot 平原与森林交替，模拟含卷轴）：直伤 63.8%，岩浆伤害 36.2%，岩浆致死 63.9%，15 个可选技能持有者夺冠率全部收敛在 `22.23% – 26.89%`。

### 2.3 美术风格（已完成：2.5 头身中世纪体素 Q 版 + 像素风动态表情 + 2D 头像）
- **当前已落地体素与头像资产**：
  - [src/entities/models/VoxelMeshBuilder.ts](src/entities/models/VoxelMeshBuilder.ts)：面剔除 + 烘焙 4 级 MagicaVoxel 四角 AO + 方向明暗 + HDR 自发光分流编译器（零贴图、极低面数）。
  - [src/entities/models/VoxelWizardBuilder.ts](src/entities/models/VoxelWizardBuilder.ts) & [src/entities/models/VoxelFaceTexture.ts](src/entities/models/VoxelFaceTexture.ts)：4 位高辨识度 2.5 头身中世纪体素 AI 娘 + 40×31 像素风动态表情 + 手掌绑骨法杖/魔法书 + 专属胜利动作：
    - `neon_cat`（Gemini 娘：星空大巫师帽双猫耳 + 3 节猫尾 + 新月法杖 + 小虎牙元气笑脸）
    - `deepseek_chan`（DeepSeek 娘：航海家大巫师帽 + 鲸鳍耳 + 3 节蓝鲸大尾 + 漂流木提灯法杖）
    - `claude_chan`（Claude 娘：太阳修道院毡帽 + 展开中世纪发光魔法书 Grimoire）
    - `gpt_chan`（GPT 娘：白银骑士团法帽 + 龙角龙翼 + 3 节瓷白龙尾 + 白银六芒星法杖）
  - `public/portraits/`（网页 WebP，原图在 `docs/portrait-sources/`）与 `docs/concept-sheets/`：4 张 1:1 专属角色头像与中世纪三视图设定稿。
  - [src/entities/models/VoxelPropsBuilder.ts](src/entities/models/VoxelPropsBuilder.ts)：体素 Q 版骷髅法师 & 骷髅战士、体素松树/橡树/雪松、体素石柱、体素沙海方尖碑、体素奥术晶柱、体素晶灯柱。
  - [src/maps/MapManager.ts](src/maps/MapManager.ts)：全部 6 张圆形地图升级为 **体素微倒角地砖 + 3D 浮空岛三层岩层裙边 + 22 块 `InstancedMesh` 环绕浮空碎岛 + 实例化草花/碎石**。
  - **可逆备份**：原有 16k `public/models/wizard.glb` 仍保留，游戏内设置面板支持实时热切换 `🧱 体素 Q 版` / `🎀 GLB 高精模`。

### 2.4 WebGL 性能架构
- **全局固定 4 盏 `spellLightPool`**（[src/render/CombatView.ts](src/render/CombatView.ts)）：所有法术实体严禁创建/销毁 `PointLight`，彻底杜绝 `NUM_POINT_LIGHTS` 变化引发的 WebGL Shader 重编掉帧。
- **粒子池与合批**：[src/effects/ParticleSystem.ts](src/effects/ParticleSystem.ts) 采用单 `InstancedMesh`（容量 512）+ 预分配冲击波/闪光罩/传送光束池；[src/entities/BlizzardZone.ts](src/entities/BlizzardZone.ts) 22 根冰锥合并为 1 个 `InstancedMesh`；`MapManager` 将晶灯、树桩、碎石等分批实例化。弹坑按 12 个槽位循环复用。
- **后处理与画质开关**：半分辨率 `UnrealBloomPass`（阈值 `1.18`）、`pixelRatio <= 1.5`、`1024×1024 PCFShadowMap`，设置内提供持久化的 **泛光 / 阴影 / 角色画风** 开关。

---

## 3. 代码结构地图

```text
warlock_brawl/
├── index.html                           # 标题页、技能配置、商店、设置、记分板与 HUD 模板
├── HANDOFF.md                           # 本交接书
├── public/models/wizard.glb             # 备用 16k 9发骨高精模（可在设置中切换对比）
├── .agents/skills/                      # 随仓打包的 3 个专属 Skill
├── scripts/
│   ├── test_physics.ts                  # 物理、碰撞、缩圈与合力不变量回归测试（已接入 GitHub Actions CI）
│   ├── test_headless.ts                 # 终局、随机数、Bot 决策与倒柱归属
│   ├── test_inputs.ts / test_voxels.ts / test_architecture.ts
│   └── simulate_economy.ts              # 6 回合 4-Bot FFA 蒙特卡洛模拟器（复用 MatchSimulation 单一事实源，务必 --workers 2）
├── docs/archive/                        # 历史文档与旧版实验脚本归档（MODEL_UPGRADE_BRIEF、legacy_sim）
└── src/
    ├── bootstrap.ts                     # 标题、按需启动、预览页入口
    ├── main.ts                          # 状态机/相机/后处理/60Hz 主循环调度
    ├── ai/BotController.ts              # 低/中/高级 Bot 战术 AI
    ├── audio/SoundManager.ts            # CC0 真实中世纪 RPG 采样驱动 Web Audio 引擎（含立体声/混响/动态击退重击/限幅总线）
    ├── config/
    │   ├── constants.ts                 # 全部物理/技能数值/地图参数/色板常量
    │   ├── economy.ts                   # 6 回合金币、升级曲线、装备与消耗品定义
    │   └── settings.ts                  # localStorage 持久化（键位/画质/角色画风/难度）
    ├── core/
    │   ├── InputManager.ts              # WASD 归一化 + 鼠标地面投影
    │   ├── GameRandom.ts                # 战斗随机数流，独立于演出
    │   ├── Physics.ts                   # 60Hz 速度解耦、圆形碰撞、击退与阻尼
    │   └── MatchSimulation.ts           # [无渲染单一事实源] 纯 TS 战斗内核 + WizardFrameInput + CombatEvent[]
    ├── render/
    │   ├── ShrinkZoneView.ts            # 熔岩海 GLSL 与预警圈
    │   ├── disposeObject.ts             # 实例资源与共享 GLB 的释放边界
    │   └── CombatView.ts                # Three.js 实体同步、固定 4 光源池与事件驱动 VFX/SFX 消费层
    ├── ui/
    │   ├── ShopUIController.ts          # 6 回合商店事务（购买/撤销/重置）与回合计分板
    │   ├── HudController.ts             # 菜单交互、技能配置、设置弹窗、局内技能栏与 Perf HUD
    │   └── SkillIcons.ts                # 16 技能矢量图标
    ├── effects/                         # Fire/Frost/Death/ArcaneGuard GLSL Shader + 实例粒子池
    ├── entities/
    │   ├── Wizard.ts                    # 术士实体（voxel 默认直出；glb / legacy 均已改为 dynamic import 懒加载）
    │   ├── SkeletonMage.ts              # 唤尸术：体素骷髅法师 + 吸弹道体素骷髅战士
    │   ├── TreeObstacle.ts / StonePillarObstacle.ts / BiomeMonolith.ts
    │   ├── IcePatch.ts / QuicksandPatch.ts / ArcanePortal.ts
    │   ├── Fireball.ts / MeteorStrike.ts / BlizzardZone.ts / ArcaneCollapse.ts / CryptSwarm.ts / SoulHealOrb.ts
    │   └── models/
    │       ├── VoxelMeshBuilder.ts      # 通用面剔除 + 烘焙四角 AO 体素网格编译器
    │       ├── VoxelWizardBuilder.ts    # 4 位体素 Q 版术士 + 弹跳刚体动画系统
    │       ├── VoxelPropsBuilder.ts     # 体素骷髅、树木、石柱、方尖碑、晶柱、晶灯库
    │       └── WizardModelBuilder.ts    # 旧版程序化兜底模型（已按需动态分包，不占体素首屏体积）
    ├── maps/
    │   ├── MapManager.ts                # 6 张圆形浮空岛地图生成、地形销毁与动画
    │   ├── MapLayouts.ts                # 无渲染依赖的六图布局规则
    │   └── ShrinkZone.ts                # 5 阶段圆形缩圈模拟
    └── preview/                         # TurnaroundPreview.ts 与 SfxPreview.ts
```

---

## 4. 必须死守的 7 条工程红线（踩坑血泪总结）

1. **绝不在任何实体/技能里 `new THREE.PointLight()`**：必须复用 `src/render/CombatView.ts` 的固定 4 盏 `spellLightPool`，否则 Three.js 会因光源数量变化在激战时触发全场景 Shader 重编译，直接掉到 10 FPS。
2. **渲染帧零 GC 分配**：不在 `updateVisuals` / `animate` 内 `new THREE.Object3D`、`new THREE.Vector3`、`new Mesh` 或 `new Material`；所有粒子走 `ParticleSystem` 池。
3. **保留 `renderer.info.autoReset = false`**：`EffectComposer` 的 `OutputPass` 会清空统计，已在 `composer.render()` 前手动 `renderer.info.reset()` 保证 Perf HUD 真实准确。
4. **平衡模拟器严禁打满 CPU**：运行 `scripts/simulate_economy.ts` 时**必须加 `--workers 2`**（最多 3），之前默认开满核曾把主人电脑 CPU 拉到 100%。
5. **雪地 `map3` 防 Bloom 光污染**：雪地地面与树顶雪块色温已严格压在 Bloom 阈值 `1.18` 以下，切勿把雪地调成纯白 `#ffffff` 或拉高雪地太阳光强度，否则技能特效会全屏白茫茫一片。
6. **体素几何体 `dispose()` 隔离**：每个可破坏地形的 `dispose()` 会释放自身的 `BufferGeometry`，不要把多个可破坏障碍物直接指向同一个未克隆的 `BufferGeometry`，否则打爆一棵树会让全图树消失。
7. **不要删除 `public/models/wizard.glb`**：主人明确希望随时可对比回退，设置里已有热切换入口。

---

## 5. 我认为接下来怎么改比较好（Neon 的深度优化与迭代建议）

下面按 **投入产出比与风险收益** 排好优先级（P0 -> P4），建议接手的 Gemini 和主人确认后逐项推进：

### P0（✅ 已完成）：拆分 `src/main.ts` 巨石单体 & 统一单一事实源战斗引擎
- **已落地结构**：
  1. [src/core/MatchSimulation.ts](src/core/MatchSimulation.ts) — 零渲染依赖的纯 TS 战斗内核（支持 `WizardFrameInput` 序列化指令输入与 `CombatEvent[]` 事件流），实机与 [scripts/simulate_economy.ts](scripts/simulate_economy.ts) 共享同一份内核，彻底消灭“双份同步”漂移；
  2. [src/render/CombatView.ts](src/render/CombatView.ts) — 消费状态与事件，管理 Three.js 实体、固定 4 光源池、粒子与音效；
  3. [src/ui/ShopUIController.ts](src/ui/ShopUIController.ts) — 6 回合商店事务与回合计分板；
  4. [src/ui/HudController.ts](src/ui/HudController.ts) — 标题页、技能配置、设置弹窗、技能栏与 Perf HUD；
  5. [src/main.ts](src/main.ts) — 协调状态、相机、输入和表现层；同时 [Wizard.ts](src/entities/Wizard.ts) 已将 `WizardModelBuilder.ts`、`GLTFLoader`、`SkeletonUtils` 改为按需动态分包。

### P1（✅ 核心已落地）：3D 体素 Q 版 + 2D 头像 UI 融合
- 已落地 `public/portraits/` 4 位 AI 娘 1:1 头像，并接入经济赛选人弹窗、快速对局备战面板、商店顶栏、胜利胶囊与回合计分板；后续可继续拓展局内左下角受击动态立绘框与右上角击杀播报（Kill Feed）。

### P2（让浮空岛与“真·术士之战”爽感再上一个台阶）
1. **镜头视距与浮空岛边缘呈现**：
   - 刚才多图实机验证时发现：当前 `CAMERA_OFFSET_Y = 21.5, Z = 21.0` 的紧跟镜头在中心战斗时几乎把竞技场铺满，我们刚做的 **3D 浮空岛悬崖裙边、晶灯柱和环绕浮空碎石** 只有在贴边交战或缩圈后才会露出来。
   - **建议**：在设置里加一档 **镜头视野：`标准 (1.0x)` / `宽广浮空岛 (1.18x)`**，并在开局 1.2 秒加一个轻柔的“高空俯冲落位”开场运镜（`y=34 -> 21.5`），让每回合开始玩家都能一眼震撼地看到整座浮空岛与环绕碎石！
2. **复查移形换位的开局价值**。Bot 已能选择圈内救援目标并检查二段瞬移，命中已增加反馈。仍需对照 Lv.1 起手与后期补购，观察不同地图的风险。
3. **熔岩处决**已有淘汰播报、音效与结算金币明细，可在真人测试中检查玩家能否分清直接击杀和击退助攻。
4. **轻量练习场 / 技能沙盒开关**：
   - 在主菜单加一个 **「练习模式」**（单静止木桩 + 1 可开关移动木桩 + 一键刷新 CD / 切换任意 4 技能），方便主人随时测新技能组合与击退距离，不用每次进 6 回合正赛。

### P3（体素美术细节深化）
- **粒子造型**已经统一为方块。继续调整时优先保证轮廓清晰，保持单批 512 粒子预算。
- **法术特效轻度克制**：保持火/冰/死/奥术已有的高完成度 GLSL Shader，但所有新增技能/道具特效尽量加入几何棱角或像素网格纹理元素，维持与体素角色的视觉契合。

### P4（远期：联机 PVP 路线提示）
- `MatchSimulation` 现可脱离 Three.js 运行。优先建立同种子、同指令逐步回放，补齐六图环境适配与状态校验，再验证权威房间、输入序号、断线恢复和客户端插值。

---

## 6. 主人协作偏好备忘
- 主人对视觉审美和打击感非常敏锐，**任何视觉/模型/场景改动都必须用浏览器实际打开核验**，不能只看构建通过。
- 主人喜欢高效直接、敢提好点子但不啰嗦的配合方式；改动前如果涉及大方向或审美取舍，先给 2~3 个清晰选项再动手。
- 每次改动收尾必跑：`npm run build` + `npm run test:physics`；如果动了技能数值或经济公式，跑 `npm run sim:economy`（默认 500 组 `--workers 2`，别把 CPU 拉满）。

祝出差顺利，旅途愉快！这边的摊子已经收拾得干干净净，接手的兄弟直接接着干就行！
