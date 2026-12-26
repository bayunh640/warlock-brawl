import { SHRINK_ZONE, type MapId } from '../config/constants.ts';

export type BgmSceneId = 'title' | 'shop' | MapId;
export type BgmPitchMode = 'preserve' | 'classic';

export interface BgmTrackMeta {
  id: string;
  scene: BgmSceneId;
  variant: 'A' | 'B' | 'C' | 'D';
  variantLabel: string;
  sceneLabel: string;
  sceneSubtitle: string;
  accentColor: string;
  trackTitle: string;
  composer: string;
  file: string;
  vibe: string;
  supportsShrinkSpeedup: boolean;
}

export const BGM_SCENES: readonly {
  id: BgmSceneId;
  label: string;
  subtitle: string;
  accentColor: string;
  supportsShrinkSpeedup: boolean;
  selectionMode?: 'random_pool' | 'locked' | 'audition';
  badgeText?: string;
}[] = [
  {
    id: 'title',
    label: '✨ 初始界面',
    subtitle: '星穹魔法大厅 · 标题与选人（双曲随机轮播）',
    accentColor: '#c084fc',
    supportsShrinkSpeedup: false,
    selectionMode: 'random_pool',
    badgeText: '✅ 已定 · 双曲随机',
  },
  {
    id: 'shop',
    label: '🪙 6 回合商店',
    subtitle: '中世纪魔法集市 · 战间休整与买装',
    accentColor: '#fbbf24',
    supportsShrinkSpeedup: false,
    selectionMode: 'locked',
    badgeText: '恒速商店',
  },
  {
    id: 'map0',
    label: '🏟️ Map 0 · 圆形平原',
    subtitle: '古石斗技场 · 正面决斗',
    accentColor: '#f59e0b',
    supportsShrinkSpeedup: true,
    selectionMode: 'locked',
    badgeText: '✅ 缩圈变速',
  },
  {
    id: 'map1',
    label: '🌲 Map 1 · 圆形草地',
    subtitle: '翡翠森林 · 林间游击',
    accentColor: '#22c55e',
    supportsShrinkSpeedup: true,
    selectionMode: 'locked',
    badgeText: '✅ 已定 · 方案 1',
  },
  {
    id: 'map2',
    label: '🪨 Map 2 · 圆形石林',
    subtitle: '远古巨柱 · 掩体倾倒博弈',
    accentColor: '#94a3b8',
    supportsShrinkSpeedup: true,
    selectionMode: 'locked',
    badgeText: '✅ 缩圈变速',
  },
  {
    id: 'map3',
    label: '❄️ Map 3 · 圆形雪地',
    subtitle: '极寒冰原 · 惯性漂移滑冰',
    accentColor: '#38bdf8',
    supportsShrinkSpeedup: true,
    selectionMode: 'locked',
    badgeText: '✅ 已定 · 欢快冰铃',
  },
  {
    id: 'map4',
    label: '🏜️ Map 4 · 沙海流沙',
    subtitle: '烈日沙漠 · 流沙牵引与方尖碑',
    accentColor: '#fb923c',
    supportsShrinkSpeedup: true,
    selectionMode: 'locked',
    badgeText: '✅ 已定 · 方案 2',
  },
  {
    id: 'map5',
    label: '🔮 Map 5 · 秘境传送',
    subtitle: '奥术虚空 · 传送门与晶柱引爆',
    accentColor: '#a855f7',
    supportsShrinkSpeedup: true,
    selectionMode: 'locked',
    badgeText: '✅ 已定 · 方案 2',
  },
] as const;

export const BGM_TRACKS: readonly BgmTrackMeta[] = [
  {
    id: 'title_a',
    scene: 'title',
    variant: 'A',
    variantLabel: '随机池 · 曲目 1',
    sceneLabel: '✨ 初始界面',
    sceneSubtitle: '星穹魔法大厅',
    accentColor: '#c084fc',
    trackTitle: "Medieval: The Bard's Tale (Loop)",
    composer: 'RandomMind (CC0)',
    file: 'title_bards_tale.ogg',
    vibe: '竖琴、鲁特琴与温暖弦乐，与曲目 2 共同纳入初始界面随机轮播池。',
    supportsShrinkSpeedup: false,
  },
  {
    id: 'title_b',
    scene: 'title',
    variant: 'B',
    variantLabel: '随机池 · 曲目 2',
    sceneLabel: '✨ 初始界面',
    sceneSubtitle: '星穹魔法大厅',
    accentColor: '#c084fc',
    trackTitle: 'Medieval: Exploration',
    composer: 'RandomMind (CC0)',
    file: 'title_exploration.ogg',
    vibe: '开阔舒缓的中世纪弦乐与笛声，与曲目 1 共同纳入初始界面随机轮播池。',
    supportsShrinkSpeedup: false,
  },
  {
    id: 'shop_a',
    scene: 'shop',
    variant: 'A',
    variantLabel: '商店常驻',
    sceneLabel: '🪙 6 回合商店',
    sceneSubtitle: '中世纪魔法集市',
    accentColor: '#fbbf24',
    trackTitle: 'Medieval: The Old Tower Inn (Loop)',
    composer: 'RandomMind (CC0)',
    file: 'shop_old_tower_inn.ogg',
    vibe: '经典酒馆鲁特琴与短笛小调，配合金币购买音效松弛解压，与激战形成反差。',
    supportsShrinkSpeedup: false,
  },
  {
    id: 'map0_a',
    scene: 'map0',
    variant: 'A',
    variantLabel: '平原主战曲',
    sceneLabel: '🏟️ Map 0 · 圆形平原',
    sceneSubtitle: '古石斗技场',
    accentColor: '#f59e0b',
    trackTitle: 'Medieval: Battle (Loop)',
    composer: 'RandomMind (CC0)',
    file: 'map0_medieval_battle.ogg',
    vibe: '经典中世纪战鼓、铜管与急促弦乐，开阔竞技场硬碰硬的招牌主战曲。',
    supportsShrinkSpeedup: true,
  },
  {
    id: 'map1_a',
    scene: 'map1',
    variant: 'A',
    variantLabel: '已定 · 方案 1',
    sceneLabel: '🌲 Map 1 · 圆形草地',
    sceneSubtitle: '翡翠森林',
    accentColor: '#22c55e',
    trackTitle: 'Medieval: Minstrel Dance (Loop)',
    composer: 'RandomMind (CC0)',
    file: 'map1_minstrel_dance.ogg',
    vibe: '轻快灵动的森林吟游舞曲，手鼓与鲁特琴在缩圈加速后极其欢脱刺激。',
    supportsShrinkSpeedup: true,
  },
  {
    id: 'map2_a',
    scene: 'map2',
    variant: 'A',
    variantLabel: '石林主战曲',
    sceneLabel: '🪨 Map 2 · 圆形石林',
    sceneSubtitle: '远古巨柱',
    accentColor: '#94a3b8',
    trackTitle: 'Battle Theme A',
    composer: 'cynicmusic (CC0)',
    file: 'map2_battle_theme_a.ogg',
    vibe: '厚重史诗管弦乐与圆号齐奏，契合巨型石柱崩塌与重火力博弈。',
    supportsShrinkSpeedup: true,
  },
  {
    id: 'map3_c',
    scene: 'map3',
    variant: 'C',
    variantLabel: '已定 · 欢快冰铃',
    sceneLabel: '❄️ Map 3 · 圆形雪地',
    sceneSubtitle: '极寒冰原',
    accentColor: '#38bdf8',
    trackTitle: 'Wintery Loop (Sleigh Bells & Woodwinds)',
    composer: 'Emma_MA (CC0)',
    file: 'map3_wintery_loop.ogg',
    vibe: '清脆雪橇铃铛 + 跳跃冬日钢琴与木管，旋律抓耳欢脱，缩圈加速后又欢乐又紧张！',
    supportsShrinkSpeedup: true,
  },
  {
    id: 'map4_b',
    scene: 'map4',
    variant: 'B',
    variantLabel: '已定 · 方案 2',
    sceneLabel: '🏜️ Map 4 · 沙海流沙',
    sceneSubtitle: '烈日沙漠',
    accentColor: '#fb923c',
    trackTitle: 'Desert Mystic (Var. 3)',
    composer: 'PolygonDan (CC0)',
    file: 'map4_desert_mystic.ogg',
    vibe: '古埃及王朝神秘弦乐与打击乐，旋律抓耳，带浓厚法老遗迹方尖碑氛围。',
    supportsShrinkSpeedup: true,
  },
  {
    id: 'map5_b',
    scene: 'map5',
    variant: 'B',
    variantLabel: '已定 · 方案 2',
    sceneLabel: '🔮 Map 5 · 秘境传送',
    sceneSubtitle: '奥术虚空',
    accentColor: '#a855f7',
    trackTitle: "Wizard's Battlefield (165 BPM)",
    composer: 'MintoDog (CC0)',
    file: 'map5_wizards_battlefield.ogg',
    vibe: '高燃快节奏巫师秘境战曲，爆发力极强，适合高频技能传送乱斗。',
    supportsShrinkSpeedup: true,
  },
] as const;

export const BGM_RATE_MIN = 1.0;
export const BGM_RATE_MAX = 1.38;

/**
 * Maps current shrink-zone safe radius (18.0u -> 0.0u) to a smooth BGM playback rate
 * from 1.00x (opening safe island) up to 1.36x (final lava collapse).
 */
export function computeShrinkBgmRate(safeRadius: number, maxBoost = 0.36): number {
  const initialR = SHRINK_ZONE.INITIAL_SAFE_RADIUS;
  const clamped = Math.max(0, Math.min(initialR, safeRadius));
  const progress = (initialR - clamped) / initialR; // 0.0 -> 1.0
  const eased = Math.pow(progress, 1.15);
  return Number((1.0 + maxBoost * eased).toFixed(4));
}

function getBgmBaseUrl(): string {
  const base =
    (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  return `${base.endsWith('/') ? base : `${base}/`}bgm/`;
}

interface BgmDeck {
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  trackId: string | null;
}

type PitchAwareAudio = HTMLAudioElement & {
  preservesPitch?: boolean;
  mozPreservesPitch?: boolean;
  webkitPreservesPitch?: boolean;
};

function applyPitchMode(audio: HTMLAudioElement, mode: BgmPitchMode): void {
  const el = audio as PitchAwareAudio;
  const preserve = mode === 'preserve';
  if ('preservesPitch' in el) el.preservesPitch = preserve;
  if ('mozPreservesPitch' in el) el.mozPreservesPitch = preserve;
  if ('webkitPreservesPitch' in el) el.webkitPreservesPitch = preserve;
}

/**
 * Dual-deck crossfading BGM engine with smooth shrink-zone speed ramping,
 * pitch-preservation toggle, KO slow-motion lowpass ducking, and live FFT telemetry.
 */
export class BgmManager {
  private ctx: AudioContext | null = null;
  private decks: [BgmDeck, BgmDeck] | null = null;
  private activeDeckIdx: 0 | 1 = 0;
  private lowpass: BiquadFilterNode | null = null;
  private duckGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;

  private volume = 0.48;
  private muted = false;
  private playInBackground = false;
  private pausedForBackground = false;
  private koDucked = false;
  private pitchMode: BgmPitchMode = 'preserve';
  private currentRate = 1.0;
  private targetRate = 1.0;
  private activeTrackId: string | null = null;
  private desiredScene: BgmSceneId | null = null;
  private pendingAutoplay = false;
  private playGeneration = 0;
  private rateTimer: number | null = null;
  private fadeOutTimers: [number | null, number | null] = [null, null];
  private visibilityBound = false;

  private readonly onVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      if (!this.playInBackground && this.isPlaying()) {
        this.pausedForBackground = true;
        this.pause();
      }
    } else if (this.pausedForBackground) {
      this.pausedForBackground = false;
      if (!this.muted && this.volume > 0.001) {
        if (this.activeTrackId) {
          void this.resume().catch(() => undefined);
        } else {
          this.resumePendingScene();
        }
      }
    }
  };

  private ensureVisibilityListener(): void {
    if (this.visibilityBound || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.visibilityBound = true;
  }

  private ensureGraph(): AudioContext {
    if (this.ctx && this.decks) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
      return this.ctx;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 20000;
    lowpass.Q.value = 0.85;

    const duckGain = ctx.createGain();
    duckGain.gain.value = 1.0;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.muted ? 0 : this.volume;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.78;

    lowpass.connect(duckGain);
    duckGain.connect(masterGain);
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);

    const makeDeck = (): BgmDeck => {
      const audio = new Audio();
      audio.loop = true;
      audio.preload = 'auto';
      audio.crossOrigin = 'anonymous';
      applyPitchMode(audio, this.pitchMode);
      const source = ctx.createMediaElementSource(audio);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain);
      gain.connect(lowpass);
      return { audio, source, gain, trackId: null };
    };

    this.ctx = ctx;
    this.lowpass = lowpass;
    this.duckGain = duckGain;
    this.masterGain = masterGain;
    this.analyser = analyser;
    this.decks = [makeDeck(), makeDeck()];
    this.startRateSlewLoop();
    this.ensureVisibilityListener();
    return ctx;
  }

  private startRateSlewLoop(): void {
    if (this.rateTimer !== null) return;
    this.rateTimer = window.setInterval(() => {
      if (!this.decks) return;
      const diff = this.targetRate - this.currentRate;
      if (Math.abs(diff) < 0.0015) {
        if (this.currentRate !== this.targetRate) {
          this.currentRate = this.targetRate;
          this.applyRateToDecks(this.currentRate);
        }
        return;
      }
      this.currentRate += diff * 0.22;
      this.applyRateToDecks(this.currentRate);
    }, 33);
  }

  private applyRateToDecks(rate: number): void {
    if (!this.decks) return;
    const safeRate = Math.max(0.5, Math.min(2.0, rate));
    for (const deck of this.decks) {
      if (!deck.audio.paused || deck.trackId) {
        deck.audio.playbackRate = safeRate;
      }
    }
  }

  public getTrackMeta(trackId: string): BgmTrackMeta | undefined {
    return BGM_TRACKS.find((t) => t.id === trackId);
  }

  public getActiveTrackId(): string | null {
    return this.activeTrackId;
  }

  public getCurrentRate(): number {
    return this.currentRate;
  }

  public getTargetRate(): number {
    return this.targetRate;
  }

  public getPitchMode(): BgmPitchMode {
    return this.pitchMode;
  }

  public getVolume(): number {
    return this.volume;
  }

  public getPlayInBackground(): boolean {
    return this.playInBackground;
  }

  public setPlayInBackground(enabled: boolean): void {
    this.playInBackground = enabled;
    this.ensureVisibilityListener();
    if (enabled && this.pausedForBackground && !this.muted && this.volume > 0.001) {
      this.pausedForBackground = false;
      if (this.activeTrackId) {
        void this.resume().catch(() => undefined);
      } else {
        this.resumePendingScene();
      }
    } else if (!enabled && typeof document !== 'undefined' && document.hidden && this.isPlaying()) {
      this.pausedForBackground = true;
      this.pause();
    }
  }

  public isPlaying(): boolean {
    if (!this.decks || !this.activeTrackId) return false;
    return !this.decks[this.activeDeckIdx].audio.paused;
  }

  public getPlaybackProgress(): { currentTime: number; duration: number } {
    if (!this.decks) return { currentTime: 0, duration: 0 };
    const a = this.decks[this.activeDeckIdx].audio;
    return {
      currentTime: Number.isFinite(a.currentTime) ? a.currentTime : 0,
      duration: Number.isFinite(a.duration) ? a.duration : 0,
    };
  }

  public seekTo(seconds: number): void {
    if (!this.decks) return;
    const a = this.decks[this.activeDeckIdx].audio;
    if (Number.isFinite(a.duration) && a.duration > 0) {
      a.currentTime = Math.max(0, Math.min(a.duration - 0.1, seconds));
    }
  }

  public async playScene(
    sceneId: BgmSceneId,
    fadeSec = 0.75,
    forceNew = false,
  ): Promise<BgmTrackMeta | null> {
    this.desiredScene = sceneId;
    const candidates = BGM_TRACKS.filter((t) => t.scene === sceneId);
    if (candidates.length === 0) throw new Error(`No BGM tracks configured for scene: ${sceneId}`);

    if (this.muted || this.volume <= 0.001) {
      this.pendingAutoplay = true;
      return null;
    }

    if (typeof document !== 'undefined' && document.hidden && !this.playInBackground) {
      this.pausedForBackground = true;
      this.pendingAutoplay = true;
      return null;
    }

    const activeMeta = this.activeTrackId ? this.getTrackMeta(this.activeTrackId) : undefined;
    if (!forceNew && activeMeta?.scene === sceneId && this.isPlaying()) {
      this.pendingAutoplay = false;
      return activeMeta;
    }

    const sceneMeta = BGM_SCENES.find((s) => s.id === sceneId);
    let chosen = candidates[0];
    if (sceneMeta?.selectionMode === 'random_pool' && candidates.length > 1) {
      const others = candidates.filter((t) => t.id !== this.activeTrackId);
      const pool = others.length > 0 ? others : candidates;
      chosen = pool[Math.floor(Math.random() * pool.length)];
    }

    try {
      await this.playTrack(chosen.id, fadeSec);
      this.pendingAutoplay = false;
      return chosen;
    } catch {
      this.pendingAutoplay = true;
      return null;
    }
  }

  public resumePendingScene(): void {
    if (this.muted || this.volume <= 0.001) return;
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    if (this.pendingAutoplay && this.desiredScene) {
      void this.playScene(this.desiredScene, 0.45, false);
    } else if (this.activeTrackId && !this.isPlaying()) {
      void this.resume().catch(() => undefined);
    }
  }

  public async playTrack(trackId: string, fadeSec = 0.75): Promise<void> {
    const meta = this.getTrackMeta(trackId);
    if (!meta) throw new Error(`Unknown BGM track: ${trackId}`);
    const gen = ++this.playGeneration;
    this.desiredScene = meta.scene;

    const ctx = this.ensureGraph();
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }
    if (gen !== this.playGeneration) return;

    const decks = this.decks!;
    const now = ctx.currentTime;

    // If same track is already loaded on active deck, simply resume & fade up.
    const currentDeck = decks[this.activeDeckIdx];
    if (currentDeck.trackId === trackId) {
      applyPitchMode(currentDeck.audio, this.pitchMode);
      currentDeck.audio.playbackRate = this.currentRate;
      if (currentDeck.audio.paused) {
        await currentDeck.audio.play();
      }
      if (gen !== this.playGeneration) return;
      currentDeck.gain.gain.cancelScheduledValues(now);
      currentDeck.gain.gain.setValueAtTime(currentDeck.gain.gain.value, now);
      currentDeck.gain.gain.linearRampToValueAtTime(1.0, now + Math.max(0.05, fadeSec * 0.5));
      this.activeTrackId = trackId;
      this.pendingAutoplay = false;
      return;
    }

    const prevIdx = this.activeDeckIdx;
    const nextIdx: 0 | 1 = prevIdx === 0 ? 1 : 0;
    const prevDeck = decks[prevIdx];
    const nextDeck = decks[nextIdx];

    if (this.fadeOutTimers[nextIdx] !== null) {
      window.clearTimeout(this.fadeOutTimers[nextIdx]!);
      this.fadeOutTimers[nextIdx] = null;
    }

    const url = getBgmBaseUrl() + meta.file;
    nextDeck.audio.pause();
    nextDeck.audio.src = url;
    nextDeck.audio.currentTime = 0;
    nextDeck.audio.loop = true;
    applyPitchMode(nextDeck.audio, this.pitchMode);
    nextDeck.audio.playbackRate = this.currentRate;
    nextDeck.trackId = trackId;

    nextDeck.gain.gain.cancelScheduledValues(now);
    nextDeck.gain.gain.setValueAtTime(0.0001, now);

    try {
      await nextDeck.audio.play();
    } catch (err) {
      nextDeck.trackId = null;
      throw err;
    }
    if (gen !== this.playGeneration) {
      nextDeck.audio.pause();
      nextDeck.trackId = null;
      return;
    }

    const startT = ctx.currentTime;
    const dur = Math.max(0.08, fadeSec);
    nextDeck.gain.gain.setValueAtTime(0.0001, startT);
    nextDeck.gain.gain.linearRampToValueAtTime(1.0, startT + dur);

    if (prevDeck.trackId) {
      prevDeck.gain.gain.cancelScheduledValues(startT);
      prevDeck.gain.gain.setValueAtTime(prevDeck.gain.gain.value, startT);
      prevDeck.gain.gain.linearRampToValueAtTime(0.0001, startT + dur);
      if (this.fadeOutTimers[prevIdx] !== null) {
        window.clearTimeout(this.fadeOutTimers[prevIdx]!);
      }
      this.fadeOutTimers[prevIdx] = window.setTimeout(() => {
        prevDeck.audio.pause();
        prevDeck.trackId = null;
        this.fadeOutTimers[prevIdx] = null;
      }, Math.ceil((dur + 0.08) * 1000));
    }

    this.activeDeckIdx = nextIdx;
    this.activeTrackId = trackId;
    this.pendingAutoplay = false;
  }

  public pause(): void {
    if (!this.decks) return;
    for (const deck of this.decks) {
      deck.audio.pause();
    }
  }

  public async resume(): Promise<void> {
    if (!this.decks || !this.activeTrackId) return;
    const ctx = this.ensureGraph();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const active = this.decks[this.activeDeckIdx];
    applyPitchMode(active.audio, this.pitchMode);
    active.audio.playbackRate = this.currentRate;
    await active.audio.play();
  }

  public stop(fadeSec = 0.35): void {
    if (!this.ctx || !this.decks) return;
    const now = this.ctx.currentTime;
    const dur = Math.max(0.05, fadeSec);
    this.decks.forEach((deck, idx) => {
      deck.gain.gain.cancelScheduledValues(now);
      deck.gain.gain.setValueAtTime(deck.gain.gain.value, now);
      deck.gain.gain.linearRampToValueAtTime(0.0001, now + dur);
      const deckIdx = idx as 0 | 1;
      if (this.fadeOutTimers[deckIdx] !== null) {
        window.clearTimeout(this.fadeOutTimers[deckIdx]!);
      }
      this.fadeOutTimers[deckIdx] = window.setTimeout(() => {
        deck.audio.pause();
        deck.audio.currentTime = 0;
        deck.trackId = null;
        this.fadeOutTimers[deckIdx] = null;
      }, Math.ceil((dur + 0.06) * 1000));
    });
    this.activeTrackId = null;
  }

  public setTargetRate(rate: number, immediate = false): void {
    this.targetRate = Math.max(0.75, Math.min(1.6, rate));
    if (immediate) {
      this.currentRate = this.targetRate;
      this.applyRateToDecks(this.currentRate);
    }
  }

  public setPitchMode(mode: BgmPitchMode): void {
    this.pitchMode = mode;
    if (!this.decks) return;
    for (const deck of this.decks) {
      applyPitchMode(deck.audio, mode);
      // Re-assign playbackRate so Chromium immediately reconfigures its time-stretcher.
      deck.audio.playbackRate = this.currentRate;
    }
  }

  public setVolume(vol: number): void {
    const prev = this.volume;
    this.volume = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0.48));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.02,
      );
    }
    if (prev <= 0.001 && this.volume > 0.001 && !this.muted) {
      this.resumePendingScene();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.02,
      );
    }
    if (!this.muted && this.volume > 0.001) {
      this.resumePendingScene();
    }
  }

  public setKoDucking(active: boolean): void {
    this.koDucked = active;
    if (!this.ctx || !this.duckGain || !this.lowpass) return;
    const now = this.ctx.currentTime;
    this.duckGain.gain.setTargetAtTime(active ? 0.28 : 1.0, now, active ? 0.06 : 0.18);
    this.lowpass.frequency.setTargetAtTime(active ? 680 : 20000, now, active ? 0.07 : 0.2);
  }

  public isKoDucked(): boolean {
    return this.koDucked;
  }

  public getSpectrumData(out: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser || !this.isPlaying()) {
      out.fill(0);
      return false;
    }
    this.analyser.getByteFrequencyData(out);
    return true;
  }

  public dispose(): void {
    if (this.visibilityBound && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.visibilityBound = false;
    }
    if (this.rateTimer !== null) {
      window.clearInterval(this.rateTimer);
      this.rateTimer = null;
    }
    for (const t of this.fadeOutTimers) {
      if (t !== null) window.clearTimeout(t);
    }
    this.fadeOutTimers = [null, null];
    if (this.decks) {
      for (const d of this.decks) {
        d.audio.pause();
        d.audio.src = '';
      }
      this.decks = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.activeTrackId = null;
  }
}

let sharedBgmManager: BgmManager | null = null;

export function getSharedBgmManager(): BgmManager {
  if (!sharedBgmManager) {
    sharedBgmManager = new BgmManager();
  }
  return sharedBgmManager;
}
