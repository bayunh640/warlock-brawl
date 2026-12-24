import type { ProjectileKind } from '../config/constants.ts';
import type { ConsumableId } from '../config/economy.ts';

export type KnockbackSourceKind =
  | ProjectileKind
  | 'meteor'
  | 'arcane_collapse'
  | 'crypt_swarm'
  | 'pillar'
  | 'crystal';

export type ObstacleSoundKind = 'tree' | 'stone_pillar' | 'sand_obelisk' | 'arcane_crystal';

const SFX_FILES = {
  fire_cast_1: 'fire_cast_1.wav',
  fire_cast_2: 'fire_cast_2.wav',
  fire_barrage: 'fire_barrage.wav',
  fire_giant_cast: 'fire_giant_cast.wav',
  fire_hit: 'fire_hit.wav',
  fire_explode: 'fire_explode.wav',
  fire_explode_heavy: 'fire_explode_heavy.wav',
  meteor_boom: 'meteor_boom.wav',
  kb_hit_1: 'kb_hit_1.wav',
  kb_hit_2: 'kb_hit_2.wav',
  kb_smash_1: 'kb_smash_1.wav',
  kb_smash_2: 'kb_smash_2.wav',
  kb_smash_heavy: 'kb_smash_heavy.wav',
  ice_cast: 'ice_cast.wav',
  ice_shatter_1: 'ice_shatter_1.wav',
  ice_shatter_2: 'ice_shatter_2.wav',
  ice_armor: 'ice_armor.wav',
  arcane_zap_1: 'arcane_zap_1.wav',
  arcane_zap_2: 'arcane_zap_2.wav',
  shield_wave: 'shield_wave.wav',
  shadow_cast: 'shadow_cast.wav',
  slash_whoosh: 'slash_whoosh.wav',
  wind_blizzard: 'wind_blizzard.wav',
  rock_slam: 'rock_slam.wav',
  rock_hit: 'rock_hit.wav',
  heal_warm: 'heal_warm.wav',
  spell_cast: 'spell_cast.ogg',
  fire_torch: 'fire_torch.ogg',
  scroll_book: 'scroll_book.ogg',
  wood_crack: 'wood_crack.ogg',
  parry_metal: 'parry_metal.ogg',
  shop_buy_coin: 'shop_buy_coin.ogg',
  gong_ko: 'gong_ko.ogg',
  bell_warn: 'bell_warn.ogg',
} as const;

type SfxKey = keyof typeof SFX_FILES;

const MASTER_GAIN = 0.82;
const decodedSamples = new Map<string, Promise<AudioBuffer>>();

// Web Audio decodes at the context's sample rate. Share in-flight work as well as
// finished PCM across offline auditions, without retaining every input byte array.
function sampleFor(ctx: BaseAudioContext, key: SfxKey): Promise<AudioBuffer> {
  const path = getSfxBaseUrl() + SFX_FILES[key];
  const id = `${ctx.sampleRate}:${path}`;
  const cached = decodedSamples.get(id);
  if (cached) return cached;
  const task = fetch(path)
    .then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return ctx.decodeAudioData(await response.arrayBuffer());
    })
    .catch((error) => {
      decodedSamples.delete(id);
      throw new Error(`${path} · ${error}`, { cause: error });
    });
  decodedSamples.set(id, task);
  return task;
}

function getSfxBaseUrl(): string {
  const base =
    (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  return `${base.endsWith('/') ? base : `${base}/`}sfx/`;
}

/**
 * Sample-driven medieval fantasy RPG Web Audio engine backed by curated CC0 Foley & elemental recordings
 * (`open-RPGFXS` + `rubberduck` OGA CC0 packs).
 *
 * Features:
 * - Randomized sample pools + subtle pitch/rate jitter for natural organic combat feel.
 * - Stereo arena panning (`StereoPannerNode`), light stone-arena reverb tail, and transparent
 *   `DynamicsCompressorNode` bus with headroom for simultaneous impacts.
 */
export class SoundManager {
  private ctx: BaseAudioContext | null = null;
  private dryBus: GainNode | null = null;
  private wetSend: GainNode | null = null;
  private masterOut: GainNode | null = null;

  private readonly decodedBuffers = new Map<SfxKey, AudioBuffer>();
  private preloadPromise: Promise<void> | null = null;
  private readonly lastPlayedAt = new Map<string, number>();
  private muted = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterOut && this.ctx) {
      this.masterOut.gain.setTargetAtTime(this.muted ? 0 : MASTER_GAIN, this.ctx.currentTime, 0.015);
    }
    if (!this.muted) this.unlock();
    return this.muted;
  }

  public unlock(): void {
    if (typeof window === 'undefined' || this.muted) return;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.attachContext(new AudioCtx());
    }
    if (this.ctx && 'resume' in this.ctx && this.ctx.state === 'suspended') {
      void (this.ctx as AudioContext).resume().catch(error => console.warn('[Audio] resume', error));
    }
    if (!this.preloadPromise) {
      void this.preloadAll().catch(error => console.warn('[Audio] 部分音效未加载', error));
    }
  }

  public attachContext(ctx: BaseAudioContext): void {
    this.ctx = ctx;
    this.decodedBuffers.clear();
    this.preloadPromise = null;
    this.lastPlayedAt.clear();

    const dryBus = ctx.createGain();
    dryBus.gain.value = 0.96;

    const wetSend = ctx.createGain();
    wetSend.gain.value = 0.24;

    const reverbHpf = ctx.createBiquadFilter();
    reverbHpf.type = 'highpass';
    reverbHpf.frequency.value = 340;
    reverbHpf.Q.value = 0.7;

    const convolver = ctx.createConvolver();
    convolver.buffer = this.createArenaImpulseResponse(ctx, 0.45);

    const wetReturn = ctx.createGain();
    wetReturn.gain.value = 0.2;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 10;
    compressor.ratio.value = 4.0;
    compressor.attack.value = 0.002;
    compressor.release.value = 0.12;

    const masterOut = ctx.createGain();
    masterOut.gain.value = this.muted ? 0 : MASTER_GAIN;

    dryBus.connect(compressor);
    wetSend.connect(reverbHpf);
    reverbHpf.connect(convolver);
    convolver.connect(wetReturn);
    wetReturn.connect(compressor);

    compressor.connect(masterOut);
    masterOut.connect(ctx.destination);

    this.dryBus = dryBus;
    this.wetSend = wetSend;
    this.masterOut = masterOut;
  }

  /** Retry unavailable samples on the next explicit unlock or audition. */
  public preloadAll(): Promise<void> {
    if (this.preloadPromise) return this.preloadPromise;
    const ctx = this.ctx;
    if (!ctx) return Promise.reject(new Error('音频设备未启用'));
    const keys = Object.keys(SFX_FILES) as SfxKey[];
    this.preloadPromise = Promise.all(keys.map(async key => {
      const buffer = await sampleFor(ctx, key);
      if (this.ctx === ctx) this.decodedBuffers.set(key, buffer);
    })).then(() => undefined, error => {
      if (this.ctx === ctx) this.preloadPromise = null;
      throw error;
    });
    return this.preloadPromise;
  }

  public playUi(action: 'select' | 'buy' | 'undo' | 'start'): void {
    const ctx = this.readyContext();
    if (!ctx || !this.allowVoice(ctx, `ui:${action}`, 0.065)) return;
    switch (action) {
      case 'select':
        this.playSample(ctx, 'rock_hit', { gain: 0.64, rate: 1.45, reverb: 0, maxDurSec: 0.11, delaySec: 0.009 });
        break;
      case 'buy':
        this.playSample(ctx, 'shop_buy_coin', {
          gain: 0.58,
          rate: this.jitter(1.04, 0.04),
          reverb: 0.08,
          maxDurSec: 0.42,
        });
        break;
      case 'undo':
        this.playSample(ctx, 'scroll_book', { gain: 0.62, rate: 1.25, reverb: 0, maxDurSec: 0.18, offsetSec: 0.148 });
        break;
      case 'start':
        this.playSample(ctx, 'shield_wave', { gain: 0.4, rate: 1.35, reverb: 0.12, maxDurSec: 0.36 });
        break;
    }
  }

  public static panFromWorldX(worldX: number): number {
    return Math.max(-0.74, Math.min(0.74, worldX / 18));
  }

  /* ============================================================================
   * Spell Casts
   * ========================================================================== */

  public playCast(kind: ProjectileKind, pan = 0, gainScale = 1.0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const minGap = kind === 'barrage_extra' ? 0.024 : 0.032;
    if (!this.allowVoice(ctx, `cast:${kind}`, minGap)) return;

    if (kind === 'giant_fireball') {
      this.playSample(ctx, 'fire_giant_cast', {
        pan,
        gain: 0.78 * gainScale,
        rate: this.jitter(0.96, 0.06),
        reverb: 0.25,
      });
    } else if (kind === 'barrage_extra') {
      this.playSample(ctx, 'fire_barrage', {
        pan,
        gain: 0.76 * gainScale,
        rate: this.jitter(1.06, 0.1),
        reverb: 0.14,
      });
    } else if (kind === 'ice_bolt') {
      this.playSample(ctx, 'ice_cast', {
        pan,
        gain: 0.68 * gainScale,
        rate: this.jitter(1.02, 0.08),
        reverb: 0.28,
      });
    } else if (kind === 'ricochet') {
      this.playSample(ctx, 'arcane_zap_1', {
        pan,
        gain: 0.58 * gainScale,
        rate: this.jitter(1.12, 0.08),
        reverb: 0.22,
      });
    } else if (kind === 'homing_bolt') {
      this.playSample(ctx, 'spell_cast', {
        pan,
        gain: 0.58 * gainScale,
        rate: this.jitter(1.18, 0.08),
        reverb: 0.28,
      });
    } else if (kind === 'swap_orb') {
      this.playSample(ctx, 'spell_cast', {
        pan,
        gain: 0.54 * gainScale,
        rate: this.jitter(0.96, 0.06),
        reverb: 0.3,
      });
      this.playSample(ctx, 'slash_whoosh', {
        pan,
        gain: 0.32 * gainScale,
        rate: this.jitter(1.08, 0.06),
        reverb: 0.2,
      });
    } else if (kind === 'blackhole_orb') {
      this.playSample(ctx, 'shadow_cast', {
        pan,
        gain: 0.68 * gainScale,
        rate: this.jitter(0.86, 0.05),
        reverb: 0.36,
      });
    } else if (kind === 'death_coil') {
      this.playSample(ctx, 'slash_whoosh', {
        pan,
        gain: 0.52 * gainScale,
        rate: this.jitter(0.88, 0.07),
        reverb: 0.26,
      });
      this.playSample(ctx, 'shadow_cast', {
        pan,
        gain: 0.36 * gainScale,
        rate: this.jitter(1.15, 0.06),
        reverb: 0.3,
        maxDurSec: 0.36,
      });
    } else {
      // Standard Fireball: organic alternating CC0 fire-whoosh launches!
      const key: SfxKey = Math.random() < 0.5 ? 'fire_cast_1' : 'fire_cast_2';
      this.playSample(ctx, key, {
        pan,
        gain: 0.66 * gainScale,
        rate: this.jitter(1.02, 0.08),
        reverb: 0.18,
      });
    }
  }

  /* ============================================================================
   * Elemental Projectile Impacts & Knockback Hits
   * ========================================================================== */

  public playHit(kind: ProjectileKind, pan = 0, gainScale = 1.0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    if (!this.allowVoice(ctx, `hit:${kind}`, 0.032)) return;

    if (kind === 'giant_fireball') {
      this.playSample(ctx, 'fire_explode_heavy', {
        pan,
        gain: 0.86 * gainScale,
        rate: this.jitter(0.95, 0.06),
        reverb: 0.32,
      });
    } else if (kind === 'barrage_extra') {
      this.playSample(ctx, 'fire_hit', {
        pan,
        gain: 0.56 * gainScale,
        rate: this.jitter(1.1, 0.09),
        reverb: 0.16,
      });
    } else if (kind === 'ice_bolt') {
      const key: SfxKey = Math.random() < 0.5 ? 'ice_shatter_1' : 'ice_shatter_2';
      this.playSample(ctx, key, {
        pan,
        gain: 0.72 * gainScale,
        rate: this.jitter(1.0, 0.08),
        reverb: 0.3,
      });
    } else if (kind === 'ricochet' || kind === 'homing_bolt' || kind === 'swap_orb' || kind === 'blackhole_orb') {
      this.playSample(ctx, 'arcane_zap_2', {
        pan,
        gain: 0.64 * gainScale,
        rate: this.jitter(1.0, 0.08),
        reverb: 0.24,
      });
    } else if (kind === 'death_coil') {
      this.playSample(ctx, 'shadow_cast', {
        pan,
        gain: 0.52 * gainScale,
        rate: this.jitter(1.24, 0.07),
        reverb: 0.28,
        maxDurSec: 0.38,
      });
      this.playSample(ctx, 'kb_hit_1', {
        pan,
        gain: 0.45 * gainScale,
        rate: this.jitter(0.92, 0.06),
        reverb: 0.18,
      });
    } else {
      // Standard Fireball impact: warm fiery explosion + ember burst
      const key: SfxKey = Math.random() < 0.55 ? 'fire_explode' : 'fire_hit';
      this.playSample(ctx, key, {
        pan,
        gain: 0.72 * gainScale,
        rate: this.jitter(1.02, 0.08),
        reverb: 0.22,
      });
    }
  }

  /**
   * Visceral Foley blunt/smash knockback impact when a wizard is struck.
   * Escalates cleanly from crisp meaty thwack (full HP) to heavy bone-crunching smash (low HP / heavy spells)!
   */
  public playKnockbackHit(
    kind: KnockbackSourceKind,
    victimHpRatio: number,
    isPlayerInvolved: boolean,
    pan = 0,
  ): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    if (!this.allowVoice(ctx, 'knockback_hit', 0.036)) return;

    const clampedHp = Math.max(0, Math.min(1, victimHpRatio));
    const heavySkill =
      kind === 'giant_fireball' || kind === 'meteor' || kind === 'arcane_collapse' || kind === 'pillar';
    const smashIntensity = Math.min(1, (1 - clampedHp) * 0.85 + (heavySkill ? 0.45 : 0));
    const gainScale = isPlayerInvolved ? 1.0 : 0.68;

    if (smashIntensity >= 0.68) {
      // Low-HP / Heavy Smash launch!
      const key: SfxKey = Math.random() < 0.55 ? 'kb_smash_heavy' : 'kb_smash_2';
      this.playSample(ctx, key, {
        pan,
        gain: 0.86 * gainScale,
        rate: this.jitter(0.95, 0.06),
        reverb: 0.26,
      });
    } else if (smashIntensity >= 0.34) {
      // Mid-HP solid smash knockback
      const key: SfxKey = Math.random() < 0.5 ? 'kb_smash_1' : 'kb_smash_2';
      this.playSample(ctx, key, {
        pan,
        gain: 0.76 * gainScale,
        rate: this.jitter(1.0, 0.07),
        reverb: 0.2,
      });
    } else {
      // Full-HP crisp blunt knockback impact
      const key: SfxKey = Math.random() < 0.5 ? 'kb_hit_1' : 'kb_hit_2';
      this.playSample(ctx, key, {
        pan,
        gain: 0.68 * gainScale,
        rate: this.jitter(1.02, 0.08),
        reverb: 0.16,
      });
    }
  }

  /* ============================================================================
   * Defensive, Mobility, Clash & Environmental Audio
   * ========================================================================== */

  public playClash(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    if (!this.allowVoice(ctx, 'clash', 0.04)) return;

    this.playSample(ctx, 'arcane_zap_2', {
      pan,
      gain: 0.56,
      rate: this.jitter(1.06, 0.08),
      reverb: 0.24,
    });
    this.playSample(ctx, 'fire_hit', {
      pan,
      gain: 0.44,
      rate: this.jitter(1.14, 0.08),
      reverb: 0.18,
      maxDurSec: 0.24,
    });
  }

  public playRicochetBounce(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    if (!this.allowVoice(ctx, 'ricochet_bounce', 0.03)) return;

    this.playSample(ctx, 'arcane_zap_2', {
      pan,
      gain: 0.54,
      rate: this.jitter(1.32, 0.08),
      reverb: 0.3,
      maxDurSec: 0.22,
    });
  }

  public playShieldActivate(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'shield_wave', {
      pan,
      gain: 0.72,
      rate: this.jitter(1.0, 0.05),
      reverb: 0.34,
    });
  }

  public playSpellReflect(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'shield_wave', {
      pan,
      gain: 0.74,
      rate: 1.18,
      reverb: 0.36,
    });
    this.playSample(ctx, 'parry_metal', {
      pan,
      gain: 0.42,
      rate: this.jitter(1.08, 0.05),
      reverb: 0.32,
      maxDurSec: 0.45,
    });
  }

  public playBlink(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    if (!this.allowVoice(ctx, 'blink', 0.035)) return;

    this.playSample(ctx, 'slash_whoosh', {
      pan,
      gain: 0.62,
      rate: this.jitter(1.36, 0.07),
      reverb: 0.26,
    });
  }

  public playSwap(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'spell_cast', {
      pan,
      gain: 0.68,
      rate: 1.14,
      reverb: 0.34,
    });
    this.playSample(ctx, 'shield_wave', {
      pan,
      gain: 0.48,
      rate: 1.12,
      reverb: 0.3,
      delaySec: 0.03,
      maxDurSec: 0.36,
    });
  }

  public playBlackHoleOpen(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'shadow_cast', {
      pan,
      gain: 0.78,
      rate: 0.78,
      reverb: 0.42,
    });
  }

  public playArcaneCollapseBlast(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'fire_explode_heavy', {
      pan,
      gain: 0.84,
      rate: 0.88,
      reverb: 0.38,
    });
    this.playSample(ctx, 'shield_wave', {
      pan,
      gain: 0.56,
      rate: 0.84,
      reverb: 0.42,
    });
  }

  public playMeteorCast(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'fire_torch', {
      pan,
      gain: 0.64,
      rate: 0.82,
      reverb: 0.34,
    });
  }

  public playMeteorImpact(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    // Preserve stereo position, but don't sum four identical rock transients at full level.
    const gain = this.allowVoice(ctx, 'meteor_impact', 0.045) ? 1 : 0.32;
    this.playSample(ctx, 'meteor_boom', {
      pan,
      gain: 0.92 * gain,
      rate: this.jitter(0.95, 0.05),
      reverb: 0.42,
    });
    this.playSample(ctx, 'rock_slam', {
      pan,
      gain: 0.52 * gain,
      rate: 0.9,
      reverb: 0.36,
      delaySec: 0.02,
    });
  }

  public playHeal(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'heal_warm', {
      pan,
      gain: 0.66,
      rate: this.jitter(1.02, 0.05),
      reverb: 0.4,
    });
  }

  public playIceArmor(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'ice_armor', {
      pan,
      gain: 0.74,
      rate: 1.0,
      reverb: 0.38,
    });
  }

  public playBlizzardStart(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'wind_blizzard', {
      pan,
      gain: 0.72,
      rate: 1.0,
      reverb: 0.42,
    });
  }

  public playSummonSkeleton(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    // Crisp dry bone-clack + dark shadow rise
    this.playSample(ctx, 'wood_crack', {
      pan,
      gain: 0.56,
      rate: 1.38,
      reverb: 0.24,
    });
    this.playSample(ctx, 'wood_crack', {
      pan,
      gain: 0.44,
      rate: 1.62,
      reverb: 0.24,
      delaySec: 0.075,
    });
    this.playSample(ctx, 'shadow_cast', {
      pan,
      gain: 0.42,
      rate: 1.05,
      reverb: 0.32,
      maxDurSec: 0.48,
    });
  }

  public playCryptSwarm(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'wind_blizzard', {
      pan,
      gain: 0.62,
      rate: 1.28,
      reverb: 0.28,
      maxDurSec: 0.65,
    });
    this.playSample(ctx, 'shadow_cast', {
      pan,
      gain: 0.42,
      rate: 0.94,
      reverb: 0.3,
      maxDurSec: 0.55,
    });
  }

  public playPillarSlam(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    this.playSample(ctx, 'rock_slam', {
      pan,
      gain: 0.88,
      rate: this.jitter(0.92, 0.05),
      reverb: 0.36,
    });
  }

  public playObstacleHit(obsKind: ObstacleSoundKind, destroyed: boolean, pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    if (!this.allowVoice(ctx, `obs:${obsKind}`, 0.045)) return;

    if (obsKind === 'tree') {
      this.playSample(ctx, 'wood_crack', {
        pan,
        gain: destroyed ? 0.68 : 0.46,
        rate: this.jitter(destroyed ? 0.92 : 1.08, 0.08),
        reverb: 0.2,
      });
    } else if (obsKind === 'arcane_crystal') {
      this.playSample(ctx, 'ice_shatter_2', {
        pan,
        gain: destroyed ? 0.72 : 0.45,
        rate: this.jitter(1.18, 0.08),
        reverb: 0.34,
      });
    } else {
      this.playSample(ctx, destroyed ? 'rock_slam' : 'rock_hit', {
        pan,
        gain: destroyed ? 0.72 : 0.52,
        rate: this.jitter(1.0, 0.08),
        reverb: 0.26,
        maxDurSec: destroyed ? 0.68 : 0.32,
      });
    }
  }

  public playCrystalShatter(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    if (!this.allowVoice(ctx, 'crystal_shatter', 0.045)) return;

    this.playSample(ctx, 'ice_shatter_2', {
      pan,
      gain: 0.78,
      rate: this.jitter(1.12, 0.06),
      reverb: 0.38,
    });
    this.playSample(ctx, 'arcane_zap_1', {
      pan,
      gain: 0.46,
      rate: 1.04,
      reverb: 0.3,
    });
  }

  public playScrollActivate(scrollId: ConsumableId, pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;

    // Authentic parchment book-flip snap
    this.playSample(ctx, 'scroll_book', {
      pan,
      gain: 0.58,
      rate: 1.15,
      reverb: 0.22,
      maxDurSec: 0.34,
    });

    if (scrollId === 'frenzy_scroll') {
      this.playSample(ctx, 'fire_giant_cast', {
        pan,
        gain: 0.66,
        rate: 1.12,
        reverb: 0.28,
        delaySec: 0.04,
        maxDurSec: 0.6,
      });
    } else if (scrollId === 'flamewalk_scroll') {
      this.playSample(ctx, 'heal_warm', {
        pan,
        gain: 0.68,
        rate: 1.08,
        reverb: 0.38,
        delaySec: 0.04,
      });
    } else if (scrollId === 'flash_scroll') {
      this.playSample(ctx, 'shield_wave', {
        pan,
        gain: 0.72,
        rate: 1.18,
        reverb: 0.36,
        delaySec: 0.03,
      });
    } else {
      this.playSample(ctx, 'spell_cast', {
        pan,
        gain: 0.68,
        rate: 1.14,
        reverb: 0.36,
        delaySec: 0.03,
      });
    }
  }

  public playLavaBurn(pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    if (!this.allowVoice(ctx, 'lava_burn', 0.45)) return;

    this.playSample(ctx, 'fire_torch', {
      pan,
      gain: 0.64,
      rate: this.jitter(1.24, 0.08),
      reverb: 0.14,
      maxDurSec: 0.28,
    });
  }

  public playShrinkWarning(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    // Warm medieval arena warning bell (real recording, zero synth beep!)
    this.playSample(ctx, 'bell_warn', {
      pan: 0,
      gain: 0.56,
      rate: 0.96,
      reverb: 0.42,
      maxDurSec: 0.85,
    });
  }

  /**
   * Elimination / Lava Execution / Cinematic Slow-Mo Final KO!
   */
  public playWizardKO(lavaExecution: boolean, isFinalKill: boolean, pan = 0): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    if (!this.allowVoice(ctx, isFinalKill ? 'final_ko' : 'ko', 0.08)) return;

    if (isFinalKill) {
      // Deep seismic final-blow slam + resonant medieval gong!
      this.playSample(ctx, 'meteor_boom', {
        pan,
        gain: 0.84,
        rate: 0.82,
        reverb: 0.45,
      });
      this.playSample(ctx, 'gong_ko', {
        pan: 0,
        gain: 0.68,
        rate: 0.96,
        reverb: 0.5,
        delaySec: 0.04,
      });
    } else if (lavaExecution) {
      this.playSample(ctx, 'fire_explode', {
        pan,
        gain: 0.72,
        rate: 0.92,
        reverb: 0.32,
      });
      this.playSample(ctx, 'gong_ko', {
        pan: 0,
        gain: 0.54,
        rate: 1.08,
        reverb: 0.44,
        delaySec: 0.03,
        maxDurSec: 0.95,
      });
    } else {
      this.playSample(ctx, 'kb_smash_heavy', {
        pan,
        gain: 0.82,
        rate: 0.88,
        reverb: 0.32,
      });
    }
  }

  public playVictory(): void {
    const ctx = this.readyContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const bus = this.createDirectBus(ctx, 0, 0.82, 0.55);

    // Warm medieval fantasy harp fanfare arpeggio + soft chord pad
    const arpNotes = [523.25, 659.25, 783.99, 987.77, 1046.5];
    arpNotes.forEach((freq, i) => {
      this.playHarpPluck(ctx, bus, now + i * 0.075, freq, 0.64, 0.16);
    });

    const padStart = now + 0.12;
    for (const f of [261.63, 392.0, 659.25]) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, padStart);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(900, padStart);
      filter.frequency.exponentialRampToValueAtTime(2200, padStart + 0.24);
      filter.frequency.exponentialRampToValueAtTime(1000, padStart + 0.95);

      gain.gain.setValueAtTime(0.0001, padStart);
      gain.gain.linearRampToValueAtTime(0.08, padStart + 0.09);
      gain.gain.exponentialRampToValueAtTime(0.0001, padStart + 0.96);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(bus);
      osc.start(padStart);
      osc.stop(padStart + 0.99);
    }
  }

  /* ============================================================================
   * Sample Playback Engine & Helpers
   * ========================================================================== */

  private readyContext(): BaseAudioContext | null {
    if (this.muted) return null;
    if (!this.ctx || !this.dryBus || !this.wetSend) return null;
    if (!('startRendering' in this.ctx) && this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  private allowVoice(ctx: BaseAudioContext, key: string, minGapSec: number): boolean {
    const now = ctx.currentTime;
    const prev = this.lastPlayedAt.get(key);
    if (prev !== undefined && now - prev < minGapSec) {
      return false;
    }
    this.lastPlayedAt.set(key, now);
    return true;
  }

  private jitter(base: number, spread: number): number {
    return base + (Math.random() - 0.5) * 2 * spread;
  }

  private playSample(
    ctx: BaseAudioContext,
    key: SfxKey,
    opts: {
      pan?: number;
      gain?: number;
      rate?: number;
      reverb?: number;
      delaySec?: number;
      offsetSec?: number;
      maxDurSec?: number;
    } = {},
  ): void {
    const buf = this.decodedBuffers.get(key);
    if (!buf) return;

    const startTime = ctx.currentTime + (opts.delaySec ?? 0);
    const rate = Math.max(0.5, Math.min(2.0, opts.rate ?? 1.0));
    const gainPeak = Math.max(0.02, Math.min(1.4, opts.gain ?? 0.72));
    const pan = opts.pan ?? 0;
    const reverb = opts.reverb ?? 0.2;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(rate, startTime);

    const env = ctx.createGain();
    const offset = opts.offsetSec ?? 0;
    const naturalDur = (buf.duration - offset) / rate;
    const playDur = opts.maxDurSec ? Math.min(naturalDur, opts.maxDurSec) : naturalDur;

    env.gain.setValueAtTime(gainPeak, startTime);
    if (opts.maxDurSec && playDur < naturalDur) {
      const fadeStart = Math.max(startTime + 0.01, startTime + playDur - 0.045);
      env.gain.setValueAtTime(gainPeak, fadeStart);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + playDur);
    }

    src.connect(env);

    let outNode: AudioNode = env;
    if (typeof ctx.createStereoPanner === 'function' && Math.abs(pan) > 0.01) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.76, Math.min(0.76, pan));
      env.connect(panner);
      outNode = panner;
    }

    if (this.dryBus) {
      outNode.connect(this.dryBus);
    }
    if (this.wetSend && reverb > 0.01) {
      const send = ctx.createGain();
      send.gain.value = Math.min(1.0, reverb);
      outNode.connect(send);
      send.connect(this.wetSend);
    }

    src.start(startTime, offset);
    src.stop(startTime + playDur + 0.02);
  }

  private createDirectBus(
    ctx: BaseAudioContext,
    pan: number,
    gainScale: number,
    reverb: number,
  ): GainNode {
    const input = ctx.createGain();
    input.gain.value = gainScale;
    let outNode: AudioNode = input;
    if (typeof ctx.createStereoPanner === 'function' && Math.abs(pan) > 0.01) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.76, Math.min(0.76, pan));
      input.connect(panner);
      outNode = panner;
    }
    if (this.dryBus) outNode.connect(this.dryBus);
    if (this.wetSend && reverb > 0.01) {
      const send = ctx.createGain();
      send.gain.value = Math.min(1.0, reverb);
      outNode.connect(send);
      send.connect(this.wetSend);
    }
    return input;
  }

  private playHarpPluck(
    ctx: BaseAudioContext,
    dest: AudioNode,
    startTime: number,
    freq: number,
    durationSec: number,
    gainPeak: number,
  ): void {
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const overGain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2, startTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(6800, freq * 5.5), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(520, freq * 1.4), startTime + durationSec);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    overGain.gain.setValueAtTime(0.0001, startTime);
    overGain.gain.linearRampToValueAtTime(gainPeak * 0.36, startTime + 0.002);
    overGain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec * 0.5);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    overtone.connect(overGain);
    overGain.connect(dest);

    osc.start(startTime);
    overtone.start(startTime);
    osc.stop(startTime + durationSec + 0.02);
    overtone.stop(startTime + durationSec + 0.02);
  }

  private createArenaImpulseResponse(ctx: BaseAudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, length, sampleRate);
    const earlyTaps = [
      { ms: 12, gain: 0.36 },
      { ms: 26, gain: 0.24 },
      { ms: 42, gain: 0.14 },
    ];
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const decay = Math.pow(1 - t, 2.9);
        const raw = (Math.random() * 2 - 1) * decay;
        lp = lp * 0.62 + raw * 0.38;
        data[i] = lp * 0.4;
      }
      for (const tap of earlyTaps) {
        const idx = Math.floor(((tap.ms + ch * 2.5) / 1000) * sampleRate);
        if (idx < length) {
          data[idx] += tap.gain * (ch === 0 ? 1 : -0.92);
        }
      }
    }
    return buffer;
  }
}
