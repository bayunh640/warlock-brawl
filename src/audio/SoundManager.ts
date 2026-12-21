import type { ProjectileKind } from '../config/constants.ts';

/**
 * Lightweight procedural Web Audio synthesizer for spell casts, impacts,
 * mid-air clashes, ricochet pings, spell reflect chimes, and falling stone pillars.
 * Zero external audio assets needed; safely unlocks on first user gesture.
 */
export class SoundManager {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public playCast(kind: ProjectileKind): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (kind === 'giant_fireball') {
      // Deep resonant boom + roaring fire whoosh
      this.playTone(ctx, 'sawtooth', 165, 42, now, 0.36, 0.22);
      this.playNoise(ctx, 520, 140, now, 0.38, 0.26, 'bandpass', 1.4);
    } else if (kind === 'ricochet') {
      // Crisp crystalline laser zap
      this.playTone(ctx, 'triangle', 980, 460, now, 0.14, 0.16);
      this.playTone(ctx, 'sine', 1560, 880, now, 0.11, 0.1);
    } else if (kind === 'swap_orb') {
      // Warping twin harmonic pulse
      this.playTone(ctx, 'sine', 420, 740, now, 0.18, 0.15);
      this.playTone(ctx, 'triangle', 640, 320, now, 0.18, 0.11);
    } else if (kind === 'blackhole_orb') {
      // Deep gravity sub-swoop
      this.playTone(ctx, 'sawtooth', 140, 52, now, 0.28, 0.18);
      this.playTone(ctx, 'sine', 240, 68, now, 0.3, 0.16);
    } else if (kind === 'homing_bolt') {
      // Shimmering seeker lock-on whistle
      this.playTone(ctx, 'sine', 640, 1180, now, 0.16, 0.14);
      this.playTone(ctx, 'triangle', 920, 740, now + 0.05, 0.14, 0.1);
    } else if (kind === 'death_coil') {
      // Sharp eerie necromantic screech-zip
      this.playTone(ctx, 'sawtooth', 540, 190, now, 0.18, 0.15);
      this.playTone(ctx, 'sine', 820, 290, now, 0.2, 0.12);
    } else if (kind === 'ice_bolt') {
      // Crisp frosty chime whoosh
      this.playTone(ctx, 'sine', 1120, 620, now, 0.16, 0.14);
      this.playNoise(ctx, 2600, 950, now, 0.16, 0.14, 'highpass', 1.4);
    } else {
      // Snappy fiery whoosh for fireball / barrage
      const pitchJitter = 0.92 + Math.random() * 0.16;
      this.playTone(ctx, 'triangle', 320 * pitchJitter, 110, now, 0.18, 0.16);
      this.playNoise(ctx, 1300 * pitchJitter, 340, now, 0.2, 0.2, 'bandpass', 1.8);
    }
  }

  public playHit(kind: ProjectileKind): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const heavy = kind === 'giant_fireball';
    const dur = heavy ? 0.34 : 0.22;

    // Sub-bass impact punch
    this.playTone(ctx, 'sine', heavy ? 150 : 190, 38, now, dur, heavy ? 0.32 : 0.24);
    // Fiery explosion crackle
    this.playNoise(ctx, heavy ? 700 : 1100, 120, now, dur, heavy ? 0.3 : 0.22, 'lowpass', 1.0);
  }

  public playClash(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'square', 620, 180, now, 0.16, 0.12);
    this.playNoise(ctx, 1800, 420, now, 0.18, 0.18, 'bandpass', 2.0);
  }

  public playRicochetBounce(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 1200, 1850, now, 0.12, 0.16);
    this.playTone(ctx, 'triangle', 760, 1140, now, 0.14, 0.1);
  }

  public playShieldActivate(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 420, 880, now, 0.18, 0.14);
    this.playTone(ctx, 'triangle', 630, 1260, now, 0.22, 0.1);
  }

  public playSpellReflect(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 680, 1520, now, 0.18, 0.2);
    this.playTone(ctx, 'triangle', 1020, 2180, now + 0.02, 0.16, 0.14);
  }

  public playPillarSlam(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 110, 28, now, 0.42, 0.34);
    this.playNoise(ctx, 420, 80, now, 0.45, 0.3, 'lowpass', 0.9);
  }

  public playBlink(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 520, 1480, now, 0.13, 0.16);
    this.playNoise(ctx, 2200, 900, now, 0.11, 0.12, 'highpass', 1.2);
  }

  public playSwap(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 380, 920, now, 0.15, 0.18);
    this.playTone(ctx, 'triangle', 920, 460, now + 0.06, 0.16, 0.15);
  }

  public playBlackHoleOpen(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 180, 42, now, 0.48, 0.26);
    this.playTone(ctx, 'sawtooth', 92, 58, now + 0.05, 0.42, 0.14);
  }

  public playArcaneCollapseBlast(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 240, 44, now, 0.36, 0.32);
    this.playTone(ctx, 'triangle', 760, 190, now, 0.24, 0.18);
    this.playNoise(ctx, 1400, 180, now, 0.34, 0.26, 'bandpass', 1.2);
  }

  public playMeteorCast(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sawtooth', 420, 140, now, 0.36, 0.14);
    this.playNoise(ctx, 1800, 380, now, 0.4, 0.18, 'bandpass', 1.6);
  }

  public playMeteorImpact(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 135, 26, now, 0.48, 0.36);
    this.playTone(ctx, 'sawtooth', 95, 32, now, 0.35, 0.16);
    this.playNoise(ctx, 640, 75, now, 0.5, 0.34, 'lowpass', 0.85);
  }

  public playHeal(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sine', 520, 780, now, 0.16, 0.14);
    this.playTone(ctx, 'sine', 780, 1040, now + 0.06, 0.16, 0.12);
  }

  public playIceArmor(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'triangle', 740, 1380, now, 0.22, 0.16);
    this.playTone(ctx, 'sine', 1120, 1680, now + 0.04, 0.24, 0.12);
  }

  public playBlizzardStart(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playNoise(ctx, 2200, 520, now, 0.45, 0.2, 'bandpass', 1.2);
    this.playTone(ctx, 'sine', 880, 440, now, 0.3, 0.1);
  }

  public playSummonSkeleton(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sawtooth', 180, 320, now, 0.2, 0.14);
    this.playTone(ctx, 'triangle', 420, 260, now + 0.08, 0.18, 0.12);
  }

  public playCryptSwarm(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'sawtooth', 260, 115, now, 0.34, 0.15);
    this.playNoise(ctx, 1400, 480, now, 0.34, 0.18, 'bandpass', 2.2);
  }

  public playShrinkWarning(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.playTone(ctx, 'triangle', 660, 520, now, 0.14, 0.12);
    this.playTone(ctx, 'triangle', 880, 660, now + 0.18, 0.16, 0.12);
  }

  public playVictory(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      this.playTone(ctx, 'triangle', freq, freq * 1.01, now + i * 0.09, 0.32, 0.15);
    });
  }

  private readyContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      this.unlock();
    }
    if (!this.ctx || this.ctx.state !== 'running') {
      return null;
    }
    return this.ctx;
  }

  private playTone(
    ctx: AudioContext,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    startTime: number,
    duration: number,
    gainPeak: number,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private playNoise(
    ctx: AudioContext,
    startFreq: number,
    endFreq: number,
    startTime: number,
    duration: number,
    gainPeak: number,
    filterType: BiquadFilterType,
    q: number,
  ): void {
    if (!this.noiseBuffer) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(startFreq, startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), startTime + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start(startTime);
    source.stop(startTime + duration + 0.02);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.6);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }
}
