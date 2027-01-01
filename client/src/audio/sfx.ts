/**
 * Lightweight procedural SFX engine using Web Audio API (zero external MP3 assets).
 * Routes all sounds through a single master GainNode + DynamicsCompressorNode so output
 * is ~2–2.5x louder, punchy, and distortion-free on phone speakers while strictly reusing
 * one singleton AudioContext and disconnecting every finished node to prevent RAM leaks.
 */

export type SfxVolumeLevel = 'high' | 'medium' | 'off';

const SFX_LEVEL_STORAGE_KEY = 'tlmn_sfx_volume_level';
const LEGACY_SFX_STORAGE_KEY = 'tlmn_sfx_enabled';

const MASTER_GAIN_BY_LEVEL: Record<SfxVolumeLevel, number> = {
  high: 2.35,
  medium: 1.15,
  off: 0,
};

export const SFX_LEVEL_LABELS: Record<SfxVolumeLevel, string> = {
  high: 'To',
  medium: 'Vừa',
  off: 'Tắt',
};

function safeDisconnect(node: AudioNode): void {
  try {
    node.disconnect();
  } catch {
    // Node may already be disconnected
  }
}

class SoundEffectsEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volumeLevel: SfxVolumeLevel;

  constructor() {
    this.volumeLevel = this.loadPreference();
  }

  private loadPreference(): SfxVolumeLevel {
    if (typeof window === 'undefined') return 'high';
    const saved = window.localStorage.getItem(SFX_LEVEL_STORAGE_KEY);
    if (saved === 'high' || saved === 'medium' || saved === 'off') {
      return saved;
    }
    const legacy = window.localStorage.getItem(LEGACY_SFX_STORAGE_KEY);
    if (legacy === 'false') return 'off';
    return 'high';
  }

  getVolumeLevel(): SfxVolumeLevel {
    return this.volumeLevel;
  }

  setVolumeLevel(level: SfxVolumeLevel): void {
    this.volumeLevel = level;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SFX_LEVEL_STORAGE_KEY, level);
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(
        MASTER_GAIN_BY_LEVEL[level],
        this.ctx.currentTime,
      );
    }
  }

  cycleVolumeLevel(): SfxVolumeLevel {
    const order: SfxVolumeLevel[] = ['high', 'medium', 'off'];
    const next = order[(order.indexOf(this.volumeLevel) + 1) % order.length]!;
    this.setVolumeLevel(next);
    return next;
  }

  isEnabled(): boolean {
    return this.volumeLevel !== 'off';
  }

  /** Lazily initializes and resumes the single AudioContext singleton. */
  unlock(): void {
    const bus = this.getAudioBus();
    if (bus && bus.ctx.state === 'suspended') {
      bus.ctx.resume().catch(() => {});
    }
  }

  private getAudioBus(): { ctx: AudioContext; output: GainNode } | null {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;

    if (!this.ctx || this.ctx.state === 'closed') {
      const ctx = new Ctor();
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(
        MASTER_GAIN_BY_LEVEL[this.volumeLevel],
        ctx.currentTime,
      );

      // DynamicsCompressorNode prevents speaker clipping/distortion at high phone volumes
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-14, ctx.currentTime);
      compressor.knee.setValueAtTime(12, ctx.currentTime);
      compressor.ratio.setValueAtTime(6, ctx.currentTime);
      compressor.attack.setValueAtTime(0.003, ctx.currentTime);
      compressor.release.setValueAtTime(0.15, ctx.currentTime);

      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.compressor = compressor;
      this.noiseBuffer = null;
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (!this.masterGain) return null;
    return { ctx: this.ctx, output: this.masterGain };
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const length = Math.floor(ctx.sampleRate * 0.25);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private scheduleNoiseBurst(
    ctx: AudioContext,
    output: AudioNode,
    startTime: number,
    duration: number,
    freqStart: number,
    freqEnd: number,
    peakGain: number,
    q = 1.6,
    filterType: BiquadFilterType = 'bandpass',
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, startTime);
    filter.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(40, freqEnd),
        startTime + duration,
      );
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.007, duration * 0.22));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(output);

    src.onended = () => {
      src.onended = null;
      safeDisconnect(src);
      safeDisconnect(filter);
      safeDisconnect(gain);
    };

    src.start(startTime);
    src.stop(startTime + duration + 0.01);
  }

  private scheduleTone(
    ctx: AudioContext,
    output: AudioNode,
    startTime: number,
    duration: number,
    freqStart: number,
    freqEnd: number,
    peakGain: number,
    type: OscillatorType = 'triangle',
  ): void {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(25, freqEnd),
        startTime + duration,
      );
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.01, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(output);

    osc.onended = () => {
      osc.onended = null;
      safeDisconnect(osc);
      safeDisconnect(gain);
    };

    osc.start(startTime);
    osc.stop(startTime + duration + 0.015);
  }

  /** Tiếng chuông nhẹ rõ ràng báo khi đến lượt của bạn */
  playYourTurn(): void {
    if (!this.isEnabled()) return;
    const bus = this.getAudioBus();
    if (!bus) return;

    const { ctx, output } = bus;
    const now = ctx.currentTime;
    // Crisp bright two-note chime (G5 -> B5) with subtle bell overtone
    this.scheduleTone(ctx, output, now, 0.16, 783.99, 783.99, 0.2, 'sine');
    this.scheduleTone(ctx, output, now, 0.14, 1567.98, 1567.98, 0.06, 'triangle');
    this.scheduleTone(ctx, output, now + 0.095, 0.26, 987.77, 987.77, 0.24, 'sine');
    this.scheduleTone(ctx, output, now + 0.095, 0.2, 1975.53, 1975.53, 0.07, 'triangle');
  }

  /** Tiếng chia bài: 5 tiếng lướt lá bài liên tiếp sắc và rõ */
  playDeal(): void {
    if (!this.isEnabled()) return;
    const bus = this.getAudioBus();
    if (!bus) return;

    const { ctx, output } = bus;
    const now = ctx.currentTime;
    for (let i = 0; i < 5; i++) {
      const t = now + i * 0.058;
      const baseFreq = 1900 + i * 170;
      this.scheduleNoiseBurst(
        ctx,
        output,
        t,
        0.048,
        baseFreq,
        baseFreq * 1.25,
        0.24,
        2.0,
        'bandpass',
      );
    }
  }

  /** Tiếng đánh bài: tiếng quẹt bài sắc nét + gõ mặt bàn vang chắc */
  playCardPlay(): void {
    if (!this.isEnabled()) return;
    const bus = this.getAudioBus();
    if (!bus) return;

    const { ctx, output } = bus;
    const now = ctx.currentTime;
    this.scheduleNoiseBurst(ctx, output, now, 0.05, 2600, 1300, 0.28, 1.3, 'highpass');
    this.scheduleTone(ctx, output, now, 0.085, 215, 76, 0.28, 'triangle');
  }

  /** Tiếng bỏ lượt: 2 nốt trầm rõ ràng hạ tông */
  playPass(): void {
    if (!this.isEnabled()) return;
    const bus = this.getAudioBus();
    if (!bus) return;

    const { ctx, output } = bus;
    const now = ctx.currentTime;
    this.scheduleTone(ctx, output, now, 0.095, 350, 295, 0.16, 'sine');
    this.scheduleTone(ctx, output, now + 0.075, 0.13, 265, 195, 0.15, 'sine');
  }

  /** Tiếng chặt heo kịch tính: cú đập bass mạnh + tiếng chém bài + hợp âm vang */
  playChop(): void {
    if (!this.isEnabled()) return;
    const bus = this.getAudioBus();
    if (!bus) return;

    const { ctx, output } = bus;
    const now = ctx.currentTime;
    // Heavy punchy bass impact
    this.scheduleTone(ctx, output, now, 0.3, 175, 40, 0.48, 'sine');
    // Sharp card-slash sweep
    this.scheduleNoiseBurst(ctx, output, now, 0.19, 3800, 720, 0.4, 1.25, 'bandpass');

    // Dramatic filtered power chord (A3 + E4 + A4) with guaranteed disconnect
    const chord = [220, 329.63, 440];
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2500, now);
    filter.frequency.exponentialRampToValueAtTime(560, now + 0.48);
    filter.connect(output);

    let remainingOscs = chord.length;

    for (const freq of chord) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + 0.015);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now + 0.015);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.045);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);

      osc.connect(gain);
      gain.connect(filter);

      osc.onended = () => {
        osc.onended = null;
        safeDisconnect(osc);
        safeDisconnect(gain);
        remainingOscs -= 1;
        if (remainingOscs <= 0) {
          safeDisconnect(filter);
        }
      };

      osc.start(now + 0.015);
      osc.stop(now + 0.52);
    }
  }

  /** Tiếng cướp vòng: chặt mạnh kết hợp điểm nhấn vút cao */
  playStealRound(): void {
    if (!this.isEnabled()) return;
    this.playChop();
    const bus = this.getAudioBus();
    if (!bus) return;
    const { ctx, output } = bus;
    const now = ctx.currentTime;
    this.scheduleTone(ctx, output, now + 0.055, 0.24, 460, 920, 0.24, 'triangle');
  }

  /** Tiếng chiến thắng / Tới trắng: chuỗi hợp âm fanfare rộn ràng (C5 → E5 → G5 → C6) */
  playVictory(): void {
    if (!this.isEnabled()) return;
    const bus = this.getAudioBus();
    if (!bus) return;

    const { ctx, output } = bus;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.09;
      const isLast = idx === notes.length - 1;
      const dur = isLast ? 0.56 : 0.19;
      this.scheduleTone(ctx, output, t, dur, freq, freq, isLast ? 0.28 : 0.2, 'triangle');
      this.scheduleTone(ctx, output, t, dur, freq * 2, freq * 2, isLast ? 0.1 : 0.06, 'sine');
    });
  }

  /** Tiếng báo gần hết giờ (5 giây cuối): vang sắc gọn, gấp đôi nhịp ở 2 giây cuối */
  playTick(secondsLeft: number): void {
    if (!this.isEnabled()) return;
    const bus = this.getAudioBus();
    if (!bus) return;

    const { ctx, output } = bus;
    const now = ctx.currentTime;
    const urgent = secondsLeft <= 2;
    const freq = urgent ? 1160 : 880;
    const gain = urgent ? 0.28 : 0.2;
    this.scheduleTone(ctx, output, now, 0.06, freq, freq * 0.92, gain, 'sine');
    if (urgent) {
      this.scheduleTone(ctx, output, now + 0.075, 0.055, freq * 1.15, freq, 0.22, 'sine');
    }
  }
}

export const sfx = new SoundEffectsEngine();
