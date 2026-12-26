import { SHRINK_ZONE } from '../config/constants.ts';
import {
  BGM_SCENES,
  BGM_TRACKS,
  BgmManager,
  computeShrinkBgmRate,
  type BgmPitchMode,
  type BgmSceneId,
  type BgmTrackMeta,
} from '../audio/BgmManager.ts';
import { SoundManager } from '../audio/SoundManager.ts';

interface ShrinkPreset {
  label: string;
  sub: string;
  radius: number;
  stage: number;
}

const SHRINK_PRESETS: readonly ShrinkPreset[] = [
  { label: '开局 Stage 0', sub: 'R=18.0u', radius: 18.0, stage: 0 },
  { label: '一缩 Stage 1', sub: 'R=14.0u', radius: 14.0, stage: 1 },
  { label: '二缩 Stage 2', sub: 'R=8.5u', radius: 8.5, stage: 2 },
  { label: '三缩 Stage 3', sub: 'R=6.4u', radius: 6.375, stage: 3 },
  { label: '四缩 Stage 4', sub: 'R=4.8u', radius: 4.78, stage: 4 },
  { label: '决赛绝境 S5', sub: 'R=0.8u', radius: 0.8, stage: 5 },
];

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function mountBgmPreview(container: HTMLElement): void {
  const bgm = new BgmManager();
  const sfx = new SoundManager();

  document.querySelectorAll<HTMLElement>('.screen-overlay, #hud, .modal-backdrop').forEach((el) => {
    el.style.display = 'none';
  });

  container.innerHTML = '';
  container.style.cssText =
    'position:fixed;inset:0;z-index:9999;overflow-y:auto;background:radial-gradient(circle at top,#141b36 0%,#090d1a 72%);color:#e2e8f0;font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;padding:22px 26px 40px;box-sizing:border-box;';

  const wrap = document.createElement('div');
  wrap.style.cssText = 'max-width:1180px;margin:0 auto;';
  container.appendChild(wrap);

  // Selected track per scene (default to first listed track, which puts Snow Plan C first)
  const selectedTrackByScene = new Map<BgmSceneId, string>();
  for (const scene of BGM_SCENES) {
    const primary = BGM_TRACKS.find((t) => t.scene === scene.id);
    if (primary) selectedTrackByScene.set(scene.id, primary.id);
  }

  let currentScene: BgmSceneId = 'title';
  let safeRadius: number = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
  let maxBoost = 0.36;
  let demoRunning = false;
  let demoElapsed = 0;
  let lastWarnStage = -1;
  let demoRaf = 0;
  let lastFrameMs = 0;

  // Header
  const header = document.createElement('div');
  header.style.cssText =
    'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid rgba(148,163,184,0.2);';
  header.innerHTML = `
    <div>
      <h1 style="margin:0;font-size:22px;color:#f8fafc;">🎼 术士之战 · 多地图中世纪 BGM 与缩圈变速小样台</h1>
      <div style="margin-top:4px;font-size:13px;color:#94a3b8;">
        全部曲目均为 CC0 1.0 公开领域授权 · 统一 -16 LUFS 响度母带 · 双碟平滑交叉淡入淡出 · 随缩圈连续变速
      </div>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;">
      <a href="./?preview=sfx" style="padding:8px 13px;border-radius:8px;border:1px solid rgba(56,189,248,0.45);background:rgba(56,189,248,0.14);color:#bae6fd;font-weight:700;font-size:13px;text-decoration:none;">🎧 音效试听台</a>
      <a href="./?preview=turnaround" style="padding:8px 13px;border-radius:8px;border:1px solid rgba(192,132,252,0.45);background:rgba(168,85,247,0.14);color:#e9d5ff;font-weight:700;font-size:13px;text-decoration:none;">🧊 模型三视图</a>
      <a href="./" style="padding:8px 14px;border-radius:8px;border:1px solid #22c55e;background:rgba(34,197,94,0.18);color:#bbf7d0;font-weight:700;font-size:13px;text-decoration:none;">返回实战</a>
    </div>
  `;
  wrap.appendChild(header);

  // Main Interactive Console Panel
  const consolePanel = document.createElement('div');
  consolePanel.style.cssText =
    'display:grid;grid-template-columns:210px minmax(0,1fr);gap:18px;padding:18px;border-radius:14px;background:rgba(15,23,42,0.88);border:1px solid rgba(148,163,184,0.26);box-shadow:0 16px 40px rgba(2,6,23,0.45);margin-bottom:20px;align-items:center;';
  wrap.appendChild(consolePanel);

  // Left: Shrink-Zone + Live FFT Spectrum Radar Canvas
  const radarWrap = document.createElement('div');
  radarWrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:8px;';
  const canvas = document.createElement('canvas');
  canvas.width = 200;
  canvas.height = 200;
  canvas.style.cssText =
    'width:196px;height:196px;border-radius:50%;background:radial-gradient(circle,#1e1b4b 0%,#0b0f1e 100%);border:1px solid rgba(251,191,36,0.3);';
  const radarCaption = document.createElement('div');
  radarCaption.id = 'bgm-radar-caption';
  radarCaption.style.cssText =
    'font-size:12px;font-weight:700;color:#fde68a;font-family:ui-monospace,Menlo,Consolas,monospace;text-align:center;';
  radarCaption.textContent = '安全半径 18.0u · 1.00×';
  radarWrap.append(canvas, radarCaption);
  consolePanel.appendChild(radarWrap);

  // Right: Transport + Shrink Speed Controls
  const controls = document.createElement('div');
  controls.style.cssText = 'display:flex;flex-direction:column;gap:12px;min-width:0;';
  controls.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:10px;">
      <div style="min-width:0;flex:1;">
        <div id="bgm-now-scene" style="font-size:12px;font-weight:700;color:#c084fc;letter-spacing:0.04em;">点击下方任意场景卡片开始试听</div>
        <div id="bgm-now-title" style="font-size:19px;font-weight:800;color:#f8fafc;margin-top:2px;">尚未播放 BGM</div>
        <div id="bgm-now-vibe" style="font-size:12.5px;color:#94a3b8;margin-top:3px;">支持实时拖动缩圈滑块、A/B 曲目对比、保调/升调变速切换，以及叠加实战火球混音试听。</div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
        <button id="bgm-toggle-play" type="button" style="padding:8px 16px;border-radius:8px;border:1px solid #fbbf24;background:linear-gradient(120deg,rgba(251,191,36,0.28),rgba(245,158,11,0.2));color:#fef08a;font-weight:800;font-size:13px;cursor:pointer;">▶ 试听当前曲目</button>
        <button id="bgm-stop" type="button" style="padding:8px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:rgba(30,41,59,0.85);color:#cbd5e1;font-weight:700;font-size:13px;cursor:pointer;">⏹ 停止</button>
      </div>
    </div>

    <div style="display:flex;align-items:center;gap:10px;">
      <span id="bgm-time-cur" style="font-size:11.5px;font-family:ui-monospace,monospace;color:#94a3b8;min-width:34px;">0:00</span>
      <input id="bgm-seek" type="range" min="0" max="1000" value="0" style="flex:1;accent-color:#c084fc;cursor:pointer;" />
      <span id="bgm-time-dur" style="font-size:11.5px;font-family:ui-monospace,monospace;color:#94a3b8;min-width:34px;">0:00</span>
      <span style="font-size:12px;color:#94a3b8;margin-left:8px;">音量</span>
      <input id="bgm-volume" type="range" min="0" max="100" value="52" style="width:92px;accent-color:#38bdf8;cursor:pointer;" />
      <span id="bgm-volume-val" style="font-size:11.5px;font-family:ui-monospace,monospace;color:#bae6fd;min-width:34px;">52%</span>
    </div>

    <div style="padding:12px 14px;border-radius:10px;background:rgba(2,6,23,0.58);border:1px solid rgba(251,146,60,0.32);display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
        <div style="font-size:13px;font-weight:800;color:#fdba74;">🔥 缩圈动态变速控制（安全半径 18.0u → 0.0u）</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          <button id="bgm-auto-shrink" type="button" style="padding:5px 12px;border-radius:7px;border:1px solid #f97316;background:rgba(249,115,22,0.22);color:#ffedd5;font-weight:800;font-size:12px;cursor:pointer;">▶ 24秒模拟整局缩圈加速</button>
          <span id="bgm-rate-pill" style="padding:4px 10px;border-radius:999px;background:rgba(251,191,36,0.16);border:1px solid rgba(251,191,36,0.5);color:#fef08a;font-family:ui-monospace,monospace;font-size:12.5px;font-weight:800;">1.00×</span>
        </div>
      </div>

      <div style="display:flex;align-items:center;gap:10px;">
        <span style="font-size:11.5px;color:#94a3b8;white-space:nowrap;">开局安全</span>
        <input id="bgm-shrink-slider" type="range" min="0" max="1000" value="0" style="flex:1;accent-color:#f97316;cursor:pointer;" />
        <span style="font-size:11.5px;color:#fca5a5;white-space:nowrap;">岩浆绝境</span>
      </div>

      <div id="bgm-stage-presets" style="display:flex;flex-wrap:wrap;gap:6px;"></div>

      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-top:6px;border-top:1px solid rgba(148,163,184,0.16);">
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          <span style="font-size:12px;color:#94a3b8;">变速算法：</span>
          <button id="bgm-mode-preserve" type="button" style="padding:4px 10px;border-radius:6px;border:1px solid #38bdf8;background:rgba(56,189,248,0.22);color:#e0f2fe;font-size:12px;font-weight:700;cursor:pointer;">🎵 保调加速（推荐·不变尖嗓）</button>
          <button id="bgm-mode-classic" type="button" style="padding:4px 10px;border-radius:6px;border:1px solid rgba(148,163,184,0.3);background:rgba(30,41,59,0.7);color:#cbd5e1;font-size:12px;font-weight:700;cursor:pointer;">🏎️ 微升调加速（街机决赛圈）</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          <span style="font-size:12px;color:#94a3b8;">极限提速：</span>
          <button data-boost="0.25" class="bgm-boost-btn" type="button" style="padding:3px 8px;border-radius:6px;border:1px solid rgba(148,163,184,0.3);background:rgba(30,41,59,0.7);color:#cbd5e1;font-size:11.5px;font-weight:700;cursor:pointer;">1.25×</button>
          <button data-boost="0.36" class="bgm-boost-btn" type="button" style="padding:3px 8px;border-radius:6px;border:1px solid #fbbf24;background:rgba(251,191,36,0.22);color:#fef08a;font-size:11.5px;font-weight:700;cursor:pointer;">1.36×</button>
          <button data-boost="0.45" class="bgm-boost-btn" type="button" style="padding:3px 8px;border-radius:6px;border:1px solid rgba(148,163,184,0.3);background:rgba(30,41,59,0.7);color:#cbd5e1;font-size:11.5px;font-weight:700;cursor:pointer;">1.45×</button>
        </div>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
        <span style="font-size:12px;color:#94a3b8;">实战混音测试：</span>
        <button id="bgm-test-ko" type="button" style="padding:4px 10px;border-radius:6px;border:1px solid rgba(248,113,113,0.45);background:rgba(127,29,29,0.28);color:#fecaca;font-size:12px;font-weight:700;cursor:pointer;">💀 绝杀慢动作压低 (Ducking): 关</button>
        <button id="bgm-test-fireball" type="button" style="padding:4px 10px;border-radius:6px;border:1px solid rgba(251,146,60,0.45);background:rgba(154,52,18,0.28);color:#fed7aa;font-size:12px;font-weight:700;cursor:pointer;">🔥 叠放火球爆炸</button>
        <button id="bgm-test-warn" type="button" style="padding:4px 10px;border-radius:6px;border:1px solid rgba(250,204,21,0.45);background:rgba(113,63,18,0.28);color:#fef08a;font-size:12px;font-weight:700;cursor:pointer;">🚨 叠放缩圈警示音</button>
        <button id="bgm-test-buy" type="button" style="padding:4px 10px;border-radius:6px;border:1px solid rgba(74,222,128,0.45);background:rgba(20,83,45,0.28);color:#bbf7d0;font-size:12px;font-weight:700;cursor:pointer;">🪙 叠放金币购买</button>
      </div>
    </div>
  `;
  consolePanel.appendChild(controls);

  const statusLine = document.createElement('div');
  statusLine.id = 'bgm-status-line';
  statusLine.style.cssText =
    'margin-bottom:14px;padding:9px 13px;border-radius:8px;background:rgba(30,41,59,0.65);border:1px solid rgba(148,163,184,0.18);font-size:12.5px;color:#cbd5e1;';
  statusLine.textContent = '💡 提示：点击下方任意地图卡片即可交叉淡入淡出切歌；标注「主推 A / 备选 B」的地图支持一键切换对比！';
  wrap.appendChild(statusLine);

  // Scene Cards Grid
  const grid = document.createElement('div');
  grid.id = 'bgm-scene-grid';
  grid.style.cssText =
    'display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px;';
  wrap.appendChild(grid);

  const nowSceneEl = controls.querySelector<HTMLElement>('#bgm-now-scene')!;
  const nowTitleEl = controls.querySelector<HTMLElement>('#bgm-now-title')!;
  const nowVibeEl = controls.querySelector<HTMLElement>('#bgm-now-vibe')!;
  const playToggleBtn = controls.querySelector<HTMLButtonElement>('#bgm-toggle-play')!;
  const stopBtn = controls.querySelector<HTMLButtonElement>('#bgm-stop')!;
  const seekSlider = controls.querySelector<HTMLInputElement>('#bgm-seek')!;
  const timeCurEl = controls.querySelector<HTMLElement>('#bgm-time-cur')!;
  const timeDurEl = controls.querySelector<HTMLElement>('#bgm-time-dur')!;
  const volumeSlider = controls.querySelector<HTMLInputElement>('#bgm-volume')!;
  const volumeValEl = controls.querySelector<HTMLElement>('#bgm-volume-val')!;
  const shrinkSlider = controls.querySelector<HTMLInputElement>('#bgm-shrink-slider')!;
  const ratePillEl = controls.querySelector<HTMLElement>('#bgm-rate-pill')!;
  const autoShrinkBtn = controls.querySelector<HTMLButtonElement>('#bgm-auto-shrink')!;
  const modePreserveBtn = controls.querySelector<HTMLButtonElement>('#bgm-mode-preserve')!;
  const modeClassicBtn = controls.querySelector<HTMLButtonElement>('#bgm-mode-classic')!;
  const presetsWrap = controls.querySelector<HTMLElement>('#bgm-stage-presets')!;
  const koDuckBtn = controls.querySelector<HTMLButtonElement>('#bgm-test-ko')!;

  const cardEls = new Map<BgmSceneId, HTMLElement>();

  function getActiveSceneTrack(sceneId: BgmSceneId): BgmTrackMeta {
    const pickedId = selectedTrackByScene.get(sceneId);
    return (
      BGM_TRACKS.find((t) => t.id === pickedId) ??
      BGM_TRACKS.find((t) => t.scene === sceneId)!
    );
  }

  function applyShrinkRate(immediate = false): void {
    const rate = computeShrinkBgmRate(safeRadius, maxBoost);
    bgm.setTargetRate(rate, immediate);
    const pct = Math.round(((SHRINK_ZONE.INITIAL_SAFE_RADIUS - safeRadius) / SHRINK_ZONE.INITIAL_SAFE_RADIUS) * 100);
    ratePillEl.textContent = `${rate.toFixed(2)}×`;
    radarCaption.textContent = `安全半径 ${safeRadius.toFixed(1)}u (${pct}%) · ${rate.toFixed(2)}×`;
    shrinkSlider.value = String(Math.round(((SHRINK_ZONE.INITIAL_SAFE_RADIUS - safeRadius) / SHRINK_ZONE.INITIAL_SAFE_RADIUS) * 1000));
  }

  function updateNowPlayingHeader(): void {
    const meta = getActiveSceneTrack(currentScene);
    const playing = bgm.isPlaying();
    nowSceneEl.textContent = `${meta.sceneLabel} · ${meta.sceneSubtitle} · ${meta.variantLabel}`;
    nowSceneEl.style.color = meta.accentColor;
    nowTitleEl.textContent = `${meta.trackTitle}  —  ${meta.composer}`;
    nowVibeEl.textContent = meta.vibe;
    playToggleBtn.textContent = playing ? '⏸ 暂停' : '▶ 试听当前曲目';
  }

  function refreshSceneCards(): void {
    const activeId = bgm.getActiveTrackId();
    const playing = bgm.isPlaying();
    for (const scene of BGM_SCENES) {
      const card = cardEls.get(scene.id);
      if (!card) continue;
      const meta = getActiveSceneTrack(scene.id);
      const isSelected = currentScene === scene.id;
      const isThisPlaying = playing && activeId === meta.id;
      card.style.borderColor = isSelected ? scene.accentColor : 'rgba(148,163,184,0.22)';
      card.style.boxShadow = isThisPlaying
        ? `0 0 0 1px ${scene.accentColor}, 0 10px 26px rgba(2,6,23,0.55)`
        : 'none';
      const titleNode = card.querySelector<HTMLElement>('.bgm-card-track');
      const compNode = card.querySelector<HTMLElement>('.bgm-card-comp');
      const vibeNode = card.querySelector<HTMLElement>('.bgm-card-vibe');
      const playBtn = card.querySelector<HTMLButtonElement>('.bgm-card-play');
      if (titleNode) titleNode.textContent = meta.trackTitle;
      if (compNode) compNode.textContent = meta.composer;
      if (vibeNode) vibeNode.textContent = meta.vibe;
      if (playBtn) {
        playBtn.textContent = isThisPlaying ? '🔊 正在播放' : '▶ 切歌试听';
        playBtn.style.background = isThisPlaying
          ? 'rgba(34,197,94,0.26)'
          : 'rgba(30,41,59,0.9)';
        playBtn.style.borderColor = isThisPlaying ? '#4ade80' : 'rgba(148,163,184,0.35)';
        playBtn.style.color = isThisPlaying ? '#dcfce7' : '#f1f5f9';
      }
      card.querySelectorAll<HTMLButtonElement>('.bgm-variant-btn').forEach((vBtn) => {
        const active = vBtn.dataset.trackId === meta.id;
        vBtn.style.borderColor = active ? scene.accentColor : 'rgba(148,163,184,0.26)';
        vBtn.style.background = active ? 'rgba(56,189,248,0.2)' : 'rgba(15,23,42,0.75)';
        vBtn.style.color = active ? '#f8fafc' : '#94a3b8';
      });
    }
  }

  async function selectAndPlay(sceneId: BgmSceneId, trackId?: string): Promise<void> {
    currentScene = sceneId;
    if (trackId) selectedTrackByScene.set(sceneId, trackId);
    const meta = getActiveSceneTrack(sceneId);

    // Non-combat scenes reset speed to 1.00x automatically unless demo is actively running.
    if (!meta.supportsShrinkSpeedup) {
      stopAutoShrinkDemo();
      safeRadius = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
      applyShrinkRate(false);
    } else {
      applyShrinkRate(false);
    }

    try {
      await bgm.playTrack(meta.id, 0.72);
      statusLine.textContent = meta.supportsShrinkSpeedup
        ? `🔊 正在播放 ${meta.sceneLabel}「${meta.trackTitle}」· 拖动上方缩圈滑块或点击「24秒模拟整局缩圈加速」体验变速效果！`
        : `🔊 正在播放 ${meta.sceneLabel}「${meta.trackTitle}」（非战斗场景默认恒速 1.00×，也可手动拖滑块测试）。`;
    } catch (err) {
      statusLine.textContent = `⚠️ 播放失败：${err}（请点击页面任意按钮解锁浏览器音频）。`;
    }
    updateNowPlayingHeader();
    refreshSceneCards();
  }

  // Build scene cards
  for (const scene of BGM_SCENES) {
    const variants = BGM_TRACKS.filter((t) => t.scene === scene.id);
    const card = document.createElement('div');
    card.dataset.scene = scene.id;
    card.style.cssText =
      'display:flex;flex-direction:column;justify-content:space-between;gap:10px;padding:14px;border-radius:12px;background:rgba(15,23,42,0.85);border:1px solid rgba(148,163,184,0.22);transition:border-color 0.15s,box-shadow 0.15s;';

    const top = document.createElement('div');
    top.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
        <span style="font-size:14.5px;font-weight:800;color:#f8fafc;">${scene.label}</span>
        <span style="font-size:10.5px;padding:2px 7px;border-radius:999px;background:rgba(30,41,59,0.9);border:1px solid ${scene.accentColor}66;color:${scene.accentColor};font-weight:700;">${scene.badgeText ?? (scene.supportsShrinkSpeedup ? '支持缩圈变速' : '恒速大厅/商店')}</span>
      </div>
      <div style="font-size:11.5px;color:#94a3b8;margin-top:2px;">${scene.subtitle}</div>
      <div class="bgm-card-track" style="font-size:13.5px;font-weight:700;color:#e2e8f0;margin-top:8px;"></div>
      <div class="bgm-card-comp" style="font-size:11px;color:#64748b;margin-top:1px;"></div>
      <div class="bgm-card-vibe" style="font-size:12px;color:#94a3b8;line-height:1.45;margin-top:6px;"></div>
    `;

    const bottom = document.createElement('div');
    bottom.style.cssText = 'display:flex;flex-direction:column;gap:7px;';

    if (variants.length > 1) {
      const varRow = document.createElement('div');
      varRow.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;';
      for (const v of variants) {
        const vBtn = document.createElement('button');
        vBtn.type = 'button';
        vBtn.className = 'bgm-variant-btn';
        vBtn.dataset.trackId = v.id;
        vBtn.textContent = v.variantLabel;
        vBtn.style.cssText =
          'padding:4px 6px;border-radius:6px;border:1px solid rgba(148,163,184,0.26);background:rgba(15,23,42,0.75);color:#94a3b8;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
        vBtn.addEventListener('click', () => {
          void selectAndPlay(scene.id, v.id);
        });
        varRow.appendChild(vBtn);
      }
      bottom.appendChild(varRow);
    }

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'bgm-card-play';
    playBtn.textContent = scene.selectionMode === 'random_pool' ? '🎲 随机切一首试听' : '▶ 切歌试听';
    playBtn.style.cssText =
      'width:100%;padding:8px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:rgba(30,41,59,0.9);color:#f1f5f9;font-size:12.5px;font-weight:700;cursor:pointer;';
    playBtn.addEventListener('click', () => {
      if (scene.selectionMode === 'random_pool' && variants.length > 1) {
        const currentPicked = selectedTrackByScene.get(scene.id);
        const others = variants.filter((v) => v.id !== currentPicked);
        const next = others[Math.floor(Math.random() * others.length)] ?? variants[0];
        void selectAndPlay(scene.id, next.id);
      } else {
        void selectAndPlay(scene.id);
      }
    });
    bottom.appendChild(playBtn);

    card.append(top, bottom);
    grid.appendChild(card);
    cardEls.set(scene.id, card);
  }

  // Stage quick preset buttons
  for (const preset of SHRINK_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.stage = String(preset.stage);
    btn.innerHTML = `${preset.label} <span style="opacity:0.7;font-size:10.5px;">${preset.sub}</span>`;
    btn.style.cssText =
      'padding:4px 9px;border-radius:6px;border:1px solid rgba(148,163,184,0.28);background:rgba(30,41,59,0.82);color:#e2e8f0;font-size:11.5px;font-weight:700;cursor:pointer;';
    btn.addEventListener('click', () => {
      stopAutoShrinkDemo();
      safeRadius = preset.radius;
      applyShrinkRate(false);
      // If currently on title/shop and user clicks a late shrink stage, keep playing or switch smoothly
      statusLine.textContent = `🔥 已跳至 ${preset.label}（${preset.sub}）→ 当前目标倍速 ${bgm.getTargetRate().toFixed(2)}×`;
    });
    presetsWrap.appendChild(btn);
  }

  // Auto-shrink 24s demo timeline (compresses a full 65s shrink arc into 24s)
  const DEMO_DURATION_SEC = 24;
  function stopAutoShrinkDemo(): void {
    demoRunning = false;
    autoShrinkBtn.textContent = '▶ 24秒模拟整局缩圈加速';
    autoShrinkBtn.style.background = 'rgba(249,115,22,0.22)';
  }

  autoShrinkBtn.addEventListener('click', () => {
    if (demoRunning) {
      stopAutoShrinkDemo();
      return;
    }
    // If user hasn't picked a battle map yet, auto-start Map 0 so they hear combat BGM accelerate immediately
    const activeMeta = getActiveSceneTrack(currentScene);
    if (!bgm.isPlaying() || !activeMeta.supportsShrinkSpeedup) {
      const targetScene: BgmSceneId = activeMeta.supportsShrinkSpeedup ? currentScene : 'map0';
      void selectAndPlay(targetScene);
    }
    demoRunning = true;
    demoElapsed = 0;
    lastWarnStage = 0;
    safeRadius = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
    applyShrinkRate(true);
    autoShrinkBtn.textContent = '⏹ 停止缩圈演示';
    autoShrinkBtn.style.background = 'rgba(239,68,68,0.34)';
    statusLine.textContent = '🔥 正在模拟整局 5 阶段缩圈：音乐将随安全区半径 18.0u → 0.0u 持续丝滑提速！';
  });

  // Transport controls
  playToggleBtn.addEventListener('click', async () => {
    if (bgm.isPlaying()) {
      bgm.pause();
      updateNowPlayingHeader();
      refreshSceneCards();
    } else if (bgm.getActiveTrackId()) {
      await bgm.resume();
      updateNowPlayingHeader();
      refreshSceneCards();
    } else {
      await selectAndPlay(currentScene);
    }
  });

  stopBtn.addEventListener('click', () => {
    stopAutoShrinkDemo();
    bgm.stop(0.25);
    updateNowPlayingHeader();
    refreshSceneCards();
  });

  seekSlider.addEventListener('input', () => {
    const { duration } = bgm.getPlaybackProgress();
    if (duration > 0) {
      bgm.seekTo((Number(seekSlider.value) / 1000) * duration);
    }
  });

  volumeSlider.addEventListener('input', () => {
    const v = Number(volumeSlider.value);
    volumeValEl.textContent = `${v}%`;
    bgm.setVolume(v / 100);
  });

  shrinkSlider.addEventListener('input', () => {
    stopAutoShrinkDemo();
    const t = Number(shrinkSlider.value) / 1000;
    safeRadius = SHRINK_ZONE.INITIAL_SAFE_RADIUS * (1 - t);
    applyShrinkRate(true);
  });

  function syncPitchModeButtons(mode: BgmPitchMode): void {
    bgm.setPitchMode(mode);
    const isPreserve = mode === 'preserve';
    modePreserveBtn.style.borderColor = isPreserve ? '#38bdf8' : 'rgba(148,163,184,0.3)';
    modePreserveBtn.style.background = isPreserve ? 'rgba(56,189,248,0.22)' : 'rgba(30,41,59,0.7)';
    modePreserveBtn.style.color = isPreserve ? '#e0f2fe' : '#cbd5e1';
    modeClassicBtn.style.borderColor = !isPreserve ? '#f59e0b' : 'rgba(148,163,184,0.3)';
    modeClassicBtn.style.background = !isPreserve ? 'rgba(245,158,11,0.22)' : 'rgba(30,41,59,0.7)';
    modeClassicBtn.style.color = !isPreserve ? '#fef3c7' : '#cbd5e1';
  }
  modePreserveBtn.addEventListener('click', () => syncPitchModeButtons('preserve'));
  modeClassicBtn.addEventListener('click', () => syncPitchModeButtons('classic'));

  controls.querySelectorAll<HTMLButtonElement>('.bgm-boost-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      maxBoost = Number(btn.dataset.boost) || 0.36;
      controls.querySelectorAll<HTMLButtonElement>('.bgm-boost-btn').forEach((other) => {
        const active = other === btn;
        other.style.borderColor = active ? '#fbbf24' : 'rgba(148,163,184,0.3)';
        other.style.background = active ? 'rgba(251,191,36,0.22)' : 'rgba(30,41,59,0.7)';
        other.style.color = active ? '#fef08a' : '#cbd5e1';
      });
      applyShrinkRate(false);
    });
  });

  // Combat SFX overlay buttons so user can audition BGM + SFX mix headroom
  koDuckBtn.addEventListener('click', async () => {
    const next = !bgm.isKoDucked();
    bgm.setKoDucking(next);
    koDuckBtn.textContent = `💀 绝杀慢动作压低 (Ducking): ${next ? '开' : '关'}`;
    koDuckBtn.style.borderColor = next ? '#f87171' : 'rgba(248,113,113,0.45)';
    koDuckBtn.style.background = next ? 'rgba(220,38,38,0.42)' : 'rgba(127,29,29,0.28)';
    if (next) {
      sfx.unlock();
      await sfx.preloadAll().catch(() => undefined);
      sfx.playWizardKO(true, true, 0);
    }
  });

  controls.querySelector('#bgm-test-fireball')?.addEventListener('click', async () => {
    sfx.unlock();
    await sfx.preloadAll().catch(() => undefined);
    sfx.playCast('giant_fireball', -0.2, 1);
    window.setTimeout(() => {
      sfx.playHit('giant_fireball', 0.2, 1);
      sfx.playKnockbackHit('giant_fireball', 0.35, true, 0.2);
    }, 240);
  });

  controls.querySelector('#bgm-test-warn')?.addEventListener('click', async () => {
    sfx.unlock();
    await sfx.preloadAll().catch(() => undefined);
    sfx.playShrinkWarning();
  });

  controls.querySelector('#bgm-test-buy')?.addEventListener('click', async () => {
    sfx.unlock();
    await sfx.preloadAll().catch(() => undefined);
    sfx.playUi('buy');
  });

  // Render loop: radar + FFT spectrum + playback progress + auto-shrink demo
  const ctx2d = canvas.getContext('2d')!;
  const spectrum = new Uint8Array(new ArrayBuffer(128));

  function tick(nowMs: number): void {
    const dt = lastFrameMs > 0 ? Math.min(0.1, (nowMs - lastFrameMs) / 1000) : 0;
    lastFrameMs = nowMs;

    if (demoRunning) {
      demoElapsed += dt;
      const u = Math.min(1, demoElapsed / DEMO_DURATION_SEC);
      // Piecewise curve mirroring real 5-stage shrink cadence
      let r = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
      let stage = 0;
      if (u < 0.2) {
        r = 18.0 - (u / 0.2) * 4.0; // 18 -> 14
        stage = 1;
      } else if (u < 0.45) {
        r = 14.0 - ((u - 0.2) / 0.25) * 5.5; // 14 -> 8.5
        stage = 2;
      } else if (u < 0.65) {
        r = 8.5 - ((u - 0.45) / 0.2) * 2.125; // 8.5 -> 6.375
        stage = 3;
      } else if (u < 0.82) {
        r = 6.375 - ((u - 0.65) / 0.17) * 1.595; // 6.375 -> 4.78
        stage = 4;
      } else {
        r = 4.78 * Math.max(0, 1 - (u - 0.82) / 0.18); // 4.78 -> 0
        stage = 5;
      }
      if (stage > lastWarnStage && stage >= 2 && stage <= 5) {
        lastWarnStage = stage;
        sfx.unlock();
        void sfx.preloadAll().then(() => sfx.playShrinkWarning()).catch(() => undefined);
      }
      safeRadius = r;
      applyShrinkRate(true);
      if (u >= 1) {
        stopAutoShrinkDemo();
        statusLine.textContent = '🌋 缩圈演示已到达终局绝境（1.36×）！可随时点 Stage 0 复原或切其他地图继续试听。';
      }
    }

    // Sync progress bar
    const { currentTime, duration } = bgm.getPlaybackProgress();
    timeCurEl.textContent = fmtTime(currentTime);
    timeDurEl.textContent = fmtTime(duration);
    if (duration > 0 && document.activeElement !== seekSlider) {
      seekSlider.value = String(Math.round((currentTime / duration) * 1000));
    }

    // Draw arena lava shrink radar + live FFT spectrum bars
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const maxR = 84;
    ctx2d.clearRect(0, 0, w, h);

    const shrinkRatio = safeRadius / SHRINK_ZONE.INITIAL_SAFE_RADIUS; // 1 -> 0
    const intensity = 1 - shrinkRatio;

    // Outer lava ring
    const lavaGrad = ctx2d.createRadialGradient(cx, cy, maxR * 0.1, cx, cy, maxR);
    lavaGrad.addColorStop(0, `rgba(${Math.round(180 + intensity * 75)}, ${Math.round(60 - intensity * 30)}, 20, 0.45)`);
    lavaGrad.addColorStop(1, `rgba(220, 38, 38, ${0.28 + intensity * 0.45})`);
    ctx2d.beginPath();
    ctx2d.arc(cx, cy, maxR, 0, Math.PI * 2);
    ctx2d.fillStyle = lavaGrad;
    ctx2d.fill();

    // Live radial spectrum ring
    const hasAudio = bgm.getSpectrumData(spectrum);
    const barCount = 48;
    const activeMeta = getActiveSceneTrack(currentScene);
    for (let i = 0; i < barCount; i++) {
      const val = hasAudio ? spectrum[Math.floor((i * 44) / barCount)] / 255 : 0;
      const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
      const r0 = maxR - 2;
      const r1 = r0 + 2 + val * 14;
      ctx2d.beginPath();
      ctx2d.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
      ctx2d.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
      ctx2d.strokeStyle = val > 0.55 ? '#fde047' : activeMeta.accentColor;
      ctx2d.lineWidth = 2.2;
      ctx2d.stroke();
    }

    // Current safe island circle
    const safePx = Math.max(4, (safeRadius / 26) * maxR);
    ctx2d.beginPath();
    ctx2d.arc(cx, cy, safePx, 0, Math.PI * 2);
    ctx2d.fillStyle = '#1e293b';
    ctx2d.fill();
    ctx2d.lineWidth = 2.5;
    const pulse = 0.65 + 0.35 * Math.sin(nowMs * 0.008 * bgm.getCurrentRate());
    ctx2d.strokeStyle = intensity > 0.55 ? `rgba(248,113,113,${pulse.toFixed(2)})` : '#38bdf8';
    ctx2d.stroke();

    // Center rate readout
    ctx2d.fillStyle = '#f8fafc';
    ctx2d.font = '800 20px ui-monospace, Menlo, Consolas, monospace';
    ctx2d.textAlign = 'center';
    ctx2d.textBaseline = 'middle';
    ctx2d.fillText(`${bgm.getCurrentRate().toFixed(2)}×`, cx, cy - 6);
    ctx2d.fillStyle = '#94a3b8';
    ctx2d.font = '600 10.5px system-ui, sans-serif';
    ctx2d.fillText(bgm.getPitchMode() === 'preserve' ? '保调变速' : '升调加速', cx, cy + 14);

    demoRaf = window.requestAnimationFrame(tick);
  }

  updateNowPlayingHeader();
  refreshSceneCards();
  applyShrinkRate(true);
  demoRaf = window.requestAnimationFrame(tick);

  window.addEventListener('beforeunload', () => {
    window.cancelAnimationFrame(demoRaf);
    bgm.dispose();
  });
}
