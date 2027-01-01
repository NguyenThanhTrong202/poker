/**
 * Lightweight procedural SFX engine using Web Audio API (zero external MP3 assets).
 * Uses strictly a single reused AudioContext singleton and disconnects every node on end
 * so long mobile sessions never leak audio-graph memory in Safari/Chrome.
 */

const SFX_STORAGE_KEY = 'tlmn_sfx_enabled';

function safeDisconnect(node: AudioNode): void {
  try {
    node.disconnect();
  } catch {
    // Node may already be disconnected
  }
}

class SoundEffectsEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled: boolean;

  constructor() {
    this.enabled = this.loadPreference();
  }

  private loadPreference(): boolean {
    if (typeof window === 'undefined') return true;
    const saved = window.localStorage.getItem(SFX_STORAGE_KEY);
    return saved === null ? true : saved === 'true';
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(next: boolean): void {
    this.enabled = next;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SFX_STORAGE_KEY, String(next));
    }
  }

  /** Lazily initializes and resumes the single AudioContext singleton. */
  unlock(): void {
    const ctx = this.getContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new Ctor();
      this.noiseBuffer = null;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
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
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.008, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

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
    gain.connect(ctx.destination);

    osc.onended = () => {
      osc.onended = null;
      safeDisconnect(osc);
      safeDisconnect(gain);
    };

    osc.start(startTime);
    osc.stop(startTime + duration + 0.015);
  }

  /** Tiếng chia bài: 5 tiếng lướt lá bài liên tiếp sắc gọn */
  playDeal(): void {
    if (!this.enabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    for (let i = 0; i < 5; i++) {
      const t = now + i * 0.06;
      const baseFreq = 1800 + i * 160;
      this.scheduleNoiseBurst(ctx, t, 0.042, baseFreq, baseFreq * 1.25, 0.14, 2.2, 'bandpass');
    }
  }

  /** Tiếng đánh bài: tiếng quẹt bài + gõ nỉ trầm ấm */
  playCardPlay(): void {
    if (!this.enabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.scheduleNoiseBurst(ctx, now, 0.045, 2500, 1400, 0.16, 1.4, 'highpass');
    this.scheduleTone(ctx, now, 0.075, 195, 72, 0.16, 'triangle');
  }

  /** Tiếng bỏ lượt: 2 nốt trầm nhẹ hạ tông */
  playPass(): void {
    if (!this.enabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    this.scheduleTone(ctx, now, 0.09, 340, 290, 0.1, 'sine');
    this.scheduleTone(ctx, now + 0.075, 0.12, 260, 200, 0.09, 'sine');
  }

  /** Tiếng chặt heo kịch tính: cú đập bass + tiếng chém bài + hợp âm sức mạnh */
  playChop(): void {
    if (!this.enabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Heavy low impact
    this.scheduleTone(ctx, now, 0.28, 165, 38, 0.34, 'sine');
    // Dramatic card slash noise
    this.scheduleNoiseBurst(ctx, now, 0.17, 3600, 750, 0.28, 1.3, 'bandpass');

    // Dramatic filtered power chord (A3 + E4 + A4) with guaranteed node disconnect
    const chord = [220, 329.63, 440];
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2200, now);
    filter.frequency.exponentialRampToValueAtTime(520, now + 0.45);
    filter.connect(ctx.destination);

    let remainingOscs = chord.length;

    for (const freq of chord) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + 0.02);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now + 0.02);
      gain.gain.linearRampToValueAtTime(0.085, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);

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

      osc.start(now + 0.02);
      osc.stop(now + 0.48);
    }
  }

  /** Tiếng cướp vòng: chặt mạnh kết hợp điểm nhấn vút cao */
  playStealRound(): void {
    if (!this.enabled) return;
    this.playChop();
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.scheduleTone(ctx, now + 0.06, 0.22, 440, 880, 0.14, 'triangle');
  }

  /** Tiếng chiến thắng / Tới trắng: chuỗi hợp âm fanfare rộn ràng (C5 → E5 → G5 → C6) */
  playVictory(): void {
    if (!this.enabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.09;
      const isLast = idx === notes.length - 1;
      const dur = isLast ? 0.52 : 0.18;
      this.scheduleTone(ctx, t, dur, freq, freq, isLast ? 0.18 : 0.13, 'triangle');
      this.scheduleTone(ctx, t, dur, freq * 2, freq * 2, isLast ? 0.06 : 0.04, 'sine');
    });
  }

  /** Tiếng báo gần hết giờ (5 giây cuối): sắc gọn, cao hơn ở 2 giây cuối */
  playTick(secondsLeft: number): void {
    if (!this.enabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const urgent = secondsLeft <= 2;
    const freq = urgent ? 1120 : 840;
    const gain = urgent ? 0.15 : 0.1;
    this.scheduleTone(ctx, now, 0.055, freq, freq * 0.92, gain, 'sine');
    if (urgent) {
      this.scheduleTone(ctx, now + 0.075, 0.05, freq * 1.12, freq, 0.1, 'sine');
    }
  }
}

export const sfx = new SoundEffectsEngine();
