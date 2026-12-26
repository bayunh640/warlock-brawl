import { SoundManager } from '../audio/SoundManager.ts';

interface SfxEntry {
  id: string;
  label: string;
  category: string;
  durationSec: number;
  trigger: (sm: SoundManager) => void;
}

const SFX_ENTRIES: SfxEntry[] = [
  // 🔥 Fire & Launch
  { id: 'cast:fireball', label: '🔥 火球术发射', category: '发射音效 (Cast)', durationSec: 0.45, trigger: (s) => s.playCast('fireball', 0, 1) },
  { id: 'cast:barrage_extra', label: '🎆 火球连发弹', category: '发射音效 (Cast)', durationSec: 0.35, trigger: (s) => s.playCast('barrage_extra', 0.25, 1) },
  { id: 'cast:giant_fireball', label: '☄️ 大火球发射', category: '发射音效 (Cast)', durationSec: 0.65, trigger: (s) => s.playCast('giant_fireball', 0, 1) },
  { id: 'cast:ice_bolt', label: '❄️ 冰锥术发射', category: '发射音效 (Cast)', durationSec: 0.45, trigger: (s) => s.playCast('ice_bolt', -0.2, 1) },
  { id: 'cast:ricochet', label: '💎 折射弹发射', category: '发射音效 (Cast)', durationSec: 0.4, trigger: (s) => s.playCast('ricochet', 0.2, 1) },
  { id: 'cast:homing_bolt', label: '🎯 追踪弹发射', category: '发射音效 (Cast)', durationSec: 0.45, trigger: (s) => s.playCast('homing_bolt', 0, 1) },
  { id: 'cast:swap_orb', label: '🌀 移形换位弹', category: '发射音效 (Cast)', durationSec: 0.45, trigger: (s) => s.playCast('swap_orb', 0, 1) },
  { id: 'cast:blackhole_orb', label: '🕳️ 奥术坍缩弹', category: '发射音效 (Cast)', durationSec: 0.55, trigger: (s) => s.playCast('blackhole_orb', 0, 1) },
  { id: 'cast:death_coil', label: '💀 死亡缠绕发射', category: '发射音效 (Cast)', durationSec: 0.45, trigger: (s) => s.playCast('death_coil', 0, 1) },

  // 💥 Impacts & Knockback
  { id: 'hit:fireball', label: '💥 火球爆炸', category: '命中与击退 (Hit & KB)', durationSec: 0.55, trigger: (s) => s.playHit('fireball', 0, 1) },
  { id: 'hit:giant_fireball', label: '🌋 大火球重爆', category: '命中与击退 (Hit & KB)', durationSec: 0.7, trigger: (s) => s.playHit('giant_fireball', 0, 1) },
  { id: 'hit:ice_bolt', label: '🧊 冰锥碎裂', category: '命中与击退 (Hit & KB)', durationSec: 0.55, trigger: (s) => s.playHit('ice_bolt', 0, 1) },
  { id: 'hit:ricochet', label: '✨ 奥术命中', category: '命中与击退 (Hit & KB)', durationSec: 0.45, trigger: (s) => s.playHit('ricochet', 0, 1) },
  { id: 'hit:death_coil', label: '☠️ 死灵命中', category: '命中与击退 (Hit & KB)', durationSec: 0.5, trigger: (s) => s.playHit('death_coil', 0, 1) },
  { id: 'kb:full_hp', label: '💨 满血击退命中', category: '命中与击退 (Hit & KB)', durationSec: 0.45, trigger: (s) => s.playKnockbackHit('fireball', 0.95, true, 0) },
  { id: 'kb:low_hp_smash', label: '⚡ 残血重击飞出', category: '命中与击退 (Hit & KB)', durationSec: 0.65, trigger: (s) => s.playKnockbackHit('giant_fireball', 0.18, true, 0.35) },

  // 🛡️ Defense, Clash & Big Spells
  { id: 'clash', label: '⚔️ 弹道对撞抵消', category: '法术技能与防御 (Spells)', durationSec: 0.45, trigger: (s) => s.playClash(0) },
  { id: 'ricochet_bounce', label: '🔔 折射弹反弹', category: '法术技能与防御 (Spells)', durationSec: 0.4, trigger: (s) => s.playRicochetBounce(0.3) },
  { id: 'shield', label: '🛡️ 护盾开启', category: '法术技能与防御 (Spells)', durationSec: 0.55, trigger: (s) => s.playShieldActivate(0) },
  { id: 'reflect', label: '✨ 法术反制弹反', category: '法术技能与防御 (Spells)', durationSec: 0.6, trigger: (s) => s.playSpellReflect(0) },
  { id: 'blink', label: '⚡ 闪现瞬移', category: '法术技能与防御 (Spells)', durationSec: 0.4, trigger: (s) => s.playBlink(-0.3) },
  { id: 'swap', label: '🔁 移形换位触发', category: '法术技能与防御 (Spells)', durationSec: 0.5, trigger: (s) => s.playSwap(0) },
  { id: 'bh_open', label: '🌌 坍缩奇点展开', category: '法术技能与防御 (Spells)', durationSec: 0.7, trigger: (s) => s.playBlackHoleOpen(0) },
  { id: 'bh_blast', label: '💣 奥术坍缩引爆', category: '法术技能与防御 (Spells)', durationSec: 0.75, trigger: (s) => s.playArcaneCollapseBlast(0) },
  { id: 'meteor_cast', label: '🌠 陨石降落呼啸', category: '法术技能与防御 (Spells)', durationSec: 0.7, trigger: (s) => s.playMeteorCast(0) },
  { id: 'meteor_impact', label: '🌋 陨石坠地重爆', category: '法术技能与防御 (Spells)', durationSec: 0.85, trigger: (s) => s.playMeteorImpact(0) },
  { id: 'ice_armor', label: '❄️ 冰甲术凝结', category: '法术技能与防御 (Spells)', durationSec: 0.6, trigger: (s) => s.playIceArmor(0) },
  { id: 'blizzard', label: '🌨️ 暴风雪降临', category: '法术技能与防御 (Spells)', durationSec: 0.8, trigger: (s) => s.playBlizzardStart(0) },
  { id: 'summon_skeleton', label: '🦴 唤尸术骨响', category: '法术技能与防御 (Spells)', durationSec: 0.6, trigger: (s) => s.playSummonSkeleton(0) },
  { id: 'crypt_swarm', label: '🦇 地穴虫群振翅', category: '法术技能与防御 (Spells)', durationSec: 0.65, trigger: (s) => s.playCryptSwarm(0) },
  { id: 'heal', label: '💚 魂球治疗竖琴', category: '法术技能与防御 (Spells)', durationSec: 0.65, trigger: (s) => s.playHeal(0) },

  // 🌍 Environment, Scrolls & Finisher
  { id: 'pillar_slam', label: '🪨 石柱倾倒砸地', category: '场景、卷轴与终结 (Env & KO)', durationSec: 0.75, trigger: (s) => s.playPillarSlam(0) },
  { id: 'obs_tree', label: '🌲 树木击碎木裂', category: '场景、卷轴与终结 (Env & KO)', durationSec: 0.45, trigger: (s) => s.playObstacleHit('tree', true, -0.25) },
  { id: 'crystal_shatter', label: '🔮 奥术水晶炸裂', category: '场景、卷轴与终结 (Env & KO)', durationSec: 0.65, trigger: (s) => s.playCrystalShatter(0.25) },
  { id: 'scroll_frenzy', label: '📜 狂暴卷轴展开', category: '场景、卷轴与终结 (Env & KO)', durationSec: 0.6, trigger: (s) => s.playScrollActivate('frenzy_scroll', 0) },
  { id: 'lava_burn', label: '🔥 岩浆灼烧滋滋', category: '场景、卷轴与终结 (Env & KO)', durationSec: 0.35, trigger: (s) => s.playLavaBurn(0) },
  { id: 'shrink_warn', label: '🚨 缩圈 3s 警示警报', category: '场景、卷轴与终结 (Env & KO)', durationSec: 1.65, trigger: (s) => s.playShrinkWarning() },
  { id: 'ko_crowd', label: '📣 普通击杀观众惊呼/欢呼 (2.6s)', category: '场景、卷轴与终结 (Env & KO)', durationSec: 2.65, trigger: (s) => s.playWizardKO(true, false, 0) },
  { id: 'ko_lava_final', label: '🎆 终结击杀 + 胜利欢呼鼓掌同播', category: '场景、卷轴与终结 (Env & KO)', durationSec: 3.65, trigger: (s) => s.playWizardKO(true, true, 0) },
  { id: 'victory', label: '👏 纯胜利欢呼鼓掌 (3.5s)', category: '场景、卷轴与终结 (Env & KO)', durationSec: 3.55, trigger: (s) => s.playVictory() },
  { id: 'ui:select', label: '选择 / 换槽', category: '界面反馈 (UI)', durationSec: 0.16, trigger: s => s.playUi('select') },
  { id: 'ui:buy', label: '💰 购买 / 升级（金币）', category: '界面反馈 (UI)', durationSec: 0.45, trigger: s => s.playUi('buy') },
  { id: 'ui:undo', label: '退换 / 撤销', category: '界面反馈 (UI)', durationSec: 0.26, trigger: s => s.playUi('undo') },
  { id: 'ui:start', label: '进入竞技场', category: '界面反馈 (UI)', durationSec: 0.4, trigger: s => s.playUi('start') },
  {
    id: 'mix:meteor_ko', label: '四重陨石 + 巨火球命中 + 绝杀', category: '混音压力测试 (Mix)', durationSec: 1.65,
    trigger: s => {
      for (const pan of [-0.65, 0.2, -0.25, 0.7]) {
        s.playHit('giant_fireball', pan);
        s.playMeteorImpact(pan);
        s.playKnockbackHit('giant_fireball', 0.1, pan === -0.65, pan);
      }
      s.playWizardKO(true, true, 0.1);
    },
  },
];

interface AcousticMetric {
  id: string;
  label: string;
  peak: number;
  rms: number;
  attackMs: number;
  stereoDiff: number;
  zcrHz: number;
  hasNaN: boolean;
}

async function renderEntryOffline(entry: SfxEntry, sampleRate = 44100): Promise<AudioBuffer> {
  const frames = Math.ceil(sampleRate * (entry.durationSec + 0.35));
  const offCtx = new OfflineAudioContext(2, frames, sampleRate);
  const sm = new SoundManager();
  sm.attachContext(offCtx);
  await sm.preloadAll();
  entry.trigger(sm);
  return offCtx.startRendering();
}

function analyzeBuffer(entry: SfxEntry, buf: AudioBuffer): AcousticMetric {
  const left = buf.getChannelData(0);
  const right = buf.numberOfChannels > 1 ? buf.getChannelData(1) : left;
  const sr = buf.sampleRate;
  let peak = 0;
  let stereoDiff = 0;
  let hasNaN = false;

  for (let i = 0; i < left.length; i++) {
    const l = left[i];
    const r = right[i];
    if (!Number.isFinite(l) || !Number.isFinite(r)) {
      hasNaN = true;
      break;
    }
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
    const d = Math.abs(l - r);
    if (d > stereoDiff) stereoDiff = d;
  }

  let attackSample = 0;
  const halfPeak = peak * 0.5;
  for (let i = 0; i < left.length; i++) {
    if (Math.max(Math.abs(left[i]), Math.abs(right[i])) >= halfPeak) {
      attackSample = i;
      break;
    }
  }

  const rmsLen = Math.min(left.length, Math.floor(sr * 0.35));
  let sumSq = 0;
  for (let i = 0; i < rmsLen; i++) {
    const mono = (left[i] + right[i]) * 0.5;
    sumSq += mono * mono;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, rmsLen));

  const zcrLen = Math.min(left.length, Math.floor(sr * 0.16));
  let crossings = 0;
  for (let i = 1; i < zcrLen; i++) {
    const prev = left[i - 1] + right[i - 1];
    const cur = left[i] + right[i];
    if ((prev >= 0 && cur < 0) || (prev < 0 && cur >= 0)) crossings++;
  }
  const zcrHz = (crossings * sr) / (2 * Math.max(1, zcrLen));

  return {
    id: entry.id,
    label: entry.label,
    peak,
    rms,
    attackMs: (attackSample / sr) * 1000,
    stereoDiff,
    zcrHz,
    hasNaN,
  };
}

function encodeStereoWav(left: Float32Array, right: Float32Array, sampleRate: number): Blob {
  const numFrames = left.length;
  const numChannels = 2;
  const bytesPerSample = 2;
  const dataBytes = numFrames * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string): void => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    offset += 2;
    view.setInt16(offset, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

async function renderAuditionReelWav(): Promise<Blob> {
  const sr = 44100;
  const reelIds = [
    'cast:fireball',
    'hit:fireball',
    'kb:full_hp',
    'cast:giant_fireball',
    'hit:giant_fireball',
    'kb:low_hp_smash',
    'cast:ice_bolt',
    'hit:ice_bolt',
    'cast:death_coil',
    'clash',
    'reflect',
    'bh_blast',
    'meteor_impact',
    'ko_lava_final',
    'victory',
  ];
  const gapFrames = Math.floor(sr * 0.28);
  const rendered: AudioBuffer[] = [];
  let totalFrames = Math.floor(sr * 0.15);

  for (const id of reelIds) {
    const entry = SFX_ENTRIES.find((e) => e.id === id);
    if (!entry) continue;
    const buf = await renderEntryOffline(entry, sr);
    rendered.push(buf);
    totalFrames += buf.length + gapFrames;
  }

  const outL = new Float32Array(totalFrames);
  const outR = new Float32Array(totalFrames);
  let cursor = Math.floor(sr * 0.1);
  for (const buf of rendered) {
    const l = buf.getChannelData(0);
    const r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l;
    outL.set(l, cursor);
    outR.set(r, cursor);
    cursor += buf.length + gapFrames;
  }

  return encodeStereoWav(outL, outR, sr);
}

export function mountSfxPreview(container: HTMLElement): void {
  const sm = new SoundManager();

  // Hide game HUD & title overlays just like TurnaroundPreview
  document.querySelectorAll<HTMLElement>('.screen-overlay, #hud, .modal-backdrop').forEach((el) => {
    el.style.display = 'none';
  });

  container.innerHTML = '';
  container.style.cssText =
    'position:fixed;inset:0;z-index:9999;overflow-y:auto;background:#0b1020;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;padding:24px 28px;box-sizing:border-box;';

  const wrap = document.createElement('div');
  wrap.style.cssText = 'max-width:1160px;margin:0 auto;';
  container.appendChild(wrap);

  const header = document.createElement('div');
  header.style.cssText =
    'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:20px;padding-bottom:14px;border-bottom:1px solid rgba(148,163,184,0.2);';
  header.innerHTML = `
    <div>
      <h1 style="margin:0;font-size:22px;color:#f8fafc;">🎧 术士之战 · 中世纪开源音效试听与质检台</h1>
      <div style="margin-top:4px;font-size:13px;color:#94a3b8;">
        CC0 真实采样（open-RPGFXS + 80/100-CC0-RPG-SFX）+ StereoPanner + 轻量混响 + DynamicsCompressor
      </div>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;">
      <button id="sfx-play-combo" style="padding:8px 14px;border-radius:8px;border:1px solid #f59e0b;background:rgba(245,158,11,0.18);color:#fde68a;font-weight:700;cursor:pointer;">▶ 实战连击试听</button>
      <button id="sfx-run-audit" style="padding:8px 14px;border-radius:8px;border:1px solid #38bdf8;background:rgba(56,189,248,0.18);color:#bae6fd;font-weight:700;cursor:pointer;">🔬 运行声学体检</button>
      <button id="sfx-export-wav" style="padding:8px 14px;border-radius:8px;border:1px solid #a855f7;background:rgba(168,85,247,0.18);color:#e9d5ff;font-weight:700;cursor:pointer;">💾 导出 WAV 试听母带</button>
      <a href="./" style="padding:8px 14px;border-radius:8px;border:1px solid #22c55e;background:rgba(34,197,94,0.18);color:#bbf7d0;font-weight:700;text-decoration:none;">返回实战</a>
    </div>
  `;
  wrap.appendChild(header);

  const statusBar = document.createElement('div');
  statusBar.id = 'sfx-status';
  statusBar.style.cssText =
    'margin-bottom:16px;padding:10px 14px;border-radius:8px;background:rgba(30,41,59,0.7);border:1px solid rgba(148,163,184,0.18);font-size:13px;color:#cbd5e1;';
  statusBar.textContent = `点击音效按钮现场试听，或运行声学体检验证全部 ${SFX_ENTRIES.length} 组波形。`;
  wrap.appendChild(statusBar);

  const showFailure = (error: unknown): void => {
    statusBar.textContent = `音效加载或渲染失败 · ${error}。请检查资源后重试。`;
  };
  const preparePlayback = async (): Promise<boolean> => {
    sm.unlock();
    try {
      await sm.preloadAll();
      return true;
    } catch (error) {
      showFailure(error);
      return false;
    }
  };

  // Categorized sound pads
  const categories = [...new Set(SFX_ENTRIES.map((e) => e.category))];
  for (const cat of categories) {
    const section = document.createElement('div');
    section.style.cssText = 'margin-bottom:18px;';
    const title = document.createElement('h2');
    title.style.cssText = 'margin:0 0 10px 0;font-size:14px;color:#93c5fd;letter-spacing:0.03em;';
    title.textContent = cat;
    section.appendChild(title);

    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));gap:8px;';
    for (const entry of SFX_ENTRIES.filter((e) => e.category === cat)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.sfxId = entry.id;
      btn.textContent = entry.label;
      btn.style.cssText =
        'padding:10px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.22);background:rgba(15,23,42,0.85);color:#f1f5f9;font-size:13px;font-weight:600;text-align:left;cursor:pointer;transition:transform 0.06s,border-color 0.12s;';
      btn.addEventListener('click', async () => {
        if (!await preparePlayback()) return;
        entry.trigger(sm);
        statusBar.textContent = `🔊 正在播放：${entry.label} (${entry.id})`;
        btn.style.borderColor = '#38bdf8';
        btn.style.transform = 'scale(0.97)';
        setTimeout(() => {
          btn.style.borderColor = 'rgba(148,163,184,0.22)';
          btn.style.transform = '';
        }, 140);
      });
      grid.appendChild(btn);
    }
    section.appendChild(grid);
    wrap.appendChild(section);
  }

  const auditBox = document.createElement('pre');
  auditBox.id = 'sfx-audit-report';
  auditBox.style.cssText =
    'margin-top:18px;padding:14px;border-radius:10px;background:#060a14;border:1px solid rgba(56,189,248,0.28);font-size:12px;line-height:1.55;color:#cbd5e1;overflow-x:auto;white-space:pre;display:none;';
  wrap.appendChild(auditBox);

  // Combo preview button
  wrap.querySelector('#sfx-play-combo')?.addEventListener('click', async () => {
    if (!await preparePlayback()) return;
    const seq: Array<{ delayMs: number; id: string }> = [
      { delayMs: 0, id: 'cast:fireball' },
      { delayMs: 260, id: 'hit:fireball' },
      { delayMs: 260, id: 'kb:full_hp' },
      { delayMs: 850, id: 'cast:giant_fireball' },
      { delayMs: 1200, id: 'hit:giant_fireball' },
      { delayMs: 1200, id: 'kb:low_hp_smash' },
      { delayMs: 2050, id: 'cast:ice_bolt' },
      { delayMs: 2300, id: 'hit:ice_bolt' },
      { delayMs: 2850, id: 'reflect' },
      { delayMs: 3500, id: 'meteor_impact' },
      { delayMs: 4350, id: 'ko_lava_final' },
      { delayMs: 5350, id: 'victory' },
    ];
    statusBar.textContent = '▶ 正在播放实战连击试听序列（火球 → 击退 → 大火球 → 残血重击 → 冰锥 → 反制 → 陨石 → 熔岩绝杀 → 胜利）...';
    for (const step of seq) {
      setTimeout(() => {
        const entry = SFX_ENTRIES.find((e) => e.id === step.id);
        entry?.trigger(sm);
      }, step.delayMs);
    }
  });

  // Acoustic OfflineAudioContext audit
  wrap.querySelector('#sfx-run-audit')?.addEventListener('click', async () => {
    auditBox.style.display = 'none';
    auditBox.textContent = '';
    statusBar.textContent = `正在离线检查 ${SFX_ENTRIES.length} 组音效…`;
    const metrics: AcousticMetric[] = [];
    try {
      for (const entry of SFX_ENTRIES) {
        const buf = await renderEntryOffline(entry);
        metrics.push(analyzeBuffer(entry, buf));
      }
    } catch (error) {
      showFailure(error);
      return;
    }
    const issues = metrics.filter((m) => m.hasNaN || m.peak < 0.08 || m.peak > 0.995);
    const lines = [
      `ACOUSTIC_AUDIT_SUMMARY total=${metrics.length} issues=${issues.length}`,
      'ID                    | PEAK  | RMS   | ATK(ms) | STEREO | ZCR(Hz) | STATUS',
      '----------------------+-------+-------+---------+--------+---------+-------',
      ...metrics.map((m) => {
        const ok = !m.hasNaN && m.peak >= 0.08 && m.peak <= 0.995 ? 'PASS' : 'WARN';
        return `${m.id.padEnd(21)} | ${m.peak.toFixed(3)} | ${m.rms.toFixed(3)} | ${m.attackMs.toFixed(1).padStart(7)} | ${m.stereoDiff.toFixed(3).padStart(6)} | ${Math.round(m.zcrHz).toString().padStart(7)} | ${ok}`;
      }),
    ];
    auditBox.textContent = lines.join('\n');
    auditBox.style.display = 'block';
    statusBar.textContent =
      issues.length === 0
        ? `✅ 声学体检全部通过（${metrics.length}/${metrics.length} 采样值有限且峰值达标）`
        : `⚠️ 声学体检发现 ${issues.length} 项警告，请查看下方报表。`;
  });

  // WAV reel exporter
  wrap.querySelector('#sfx-export-wav')?.addEventListener('click', async () => {
    statusBar.textContent = '💾 正在离线合成 44.1kHz 立体声 WAV 试听母带...';
    let blob: Blob;
    try {
      blob = await renderAuditionReelWav();
    } catch (error) {
      showFailure(error);
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'warlock_sfx_audition.wav';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    statusBar.textContent = `💾 已导出 warlock_sfx_audition.wav（${(blob.size / 1024).toFixed(1)} KB）！`;
  });
}
