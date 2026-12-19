# Warlock Brawl (《术士之战》网页 3D 体素版)

纯前端 **Vite + TypeScript + Three.js** 驱动的 3D 俯视角圆形竞技场法术击退混战游戏（致敬经典魔兽 RPG《术士之战》）。

## 核心特性
- **60Hz 定步长物理与击退解耦**：`InputVelocity + KnockbackVelocity` + 残血击退增幅（Smash 机制）+ 8u 宽外圈大岩浆海与 5 阶段缩圈。
- **5 学派 16 技能自由配装**：火焰 / 奥术 / 冰霜 / 死亡 / 护卫（每学派至多选 1 个，共自选 4 技能 + 固定火球术）。
- **6 回合 4 人混战商店经济**：技能升级（Lv.1~3）、被动装备、一次性消耗品、支持撤销与重置、完整每回合记分板。
- **统一 2 头身体素 Q 版 + 浮空岛美学**：面剔除 + 烘焙四角 AO 体素引擎，4 位差异化术士、体素骷髅双雄、6 张主题浮空岛地图（同时内置设置一键热切换 16k GLB 模型）。
- **高性能 WebGL 架构**：固定 4 光源池零 Shader 重编 + Zero-GC `InstancedMesh` 粒子与地形装饰，实测 68~91 FPS。

## 在线试玩（GitHub Pages）
- 直接开打：https://bayunh640.github.io/warlock-brawl/
- 3D 体素角色三视图预览：https://bayunh640.github.io/warlock-brawl/?preview=turnaround

## 快速运行（本地开发）
```bash
npm install
npm run dev -- --port 5173 --strictPort
```

- 实战入口：`http://localhost:5173/`（加 `?autostart=1` 直接开打）
- 角色三视图 & 4 人辨识度预览：`http://localhost:5173/?preview=turnaround`
- 构建与物理回归测试：
  ```bash
  npm run build
  node scripts/test_physics.ts
  ```

> 详细架构文档、工程红线与后续迭代建议请直接阅读 [HANDOFF.md](./HANDOFF.md)。
