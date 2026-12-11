import type { PieceSymbol } from 'chess.js';

/**
 * Synthesized sound effects (Web Audio, no sound files). Browsers only allow audio after a user
 * gesture, so the context is created by unlock() on the first pointer press. Every cue is
 * fire-and-forget; failures are ignored so sound can never affect play.
 */
export type Cue =
  | 'select' | `move-${PieceSymbol}` | `capture-${PieceSymbol}`
  | 'check' | 'castle' | 'promotion' | 'game-end' | 'slash' | 'stomp' | 'rear' | 'charge' | 'beam'
  | 'neigh' | 'neigh-short' | 'hoof' | 'gallop' | 'rumble' | 'crash';

const STORE_KEY = 'wizardChess.sound';

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  enabled: boolean;
  /** Names of cues requested, for tests (kept short). */
  readonly log: Cue[] = [];

  constructor() {
    let stored: string | null = null;
    try { stored = localStorage.getItem(STORE_KEY); } catch { /* storage blocked */ }
    this.enabled = stored !== 'off';
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    try { localStorage.setItem(STORE_KEY, on ? 'on' : 'off'); } catch { /* storage blocked */ }
    if (this.master) this.master.gain.value = on ? 0.5 : 0;
  }

  /** Creates or resumes the audio context; call from a user gesture. */
  unlock(): void {
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.enabled ? 0.5 : 0;
        const comp = this.ctx.createDynamicsCompressor();
        this.master.connect(comp).connect(this.ctx.destination);
        const len = Math.floor(this.ctx.sampleRate * 0.6);
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch { this.ctx = null; }
  }

  play(cue: Cue): void {
    if (this.log.length > 50) this.log.shift();
    this.log.push(cue);
    if (!this.enabled || !this.ctx || !this.master) return;
    try { this.synth(cue, this.ctx.currentTime + 0.005); } catch { /* ignore */ }
  }

  private tone(at: number, freq: number, dur: number, opts: { type?: OscillatorType; gain?: number; to?: number; attack?: number } = {}): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = opts.type ?? 'sine';
    o.frequency.setValueAtTime(freq, at);
    if (opts.to) o.frequency.exponentialRampToValueAtTime(opts.to, at + dur);
    const peak = opts.gain ?? 0.3, atk = opts.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(peak, at + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(this.master!);
    o.start(at);
    o.stop(at + dur + 0.02);
  }

  private noise(at: number, dur: number, opts: { freq?: number; q?: number; type?: BiquadFilterType; gain?: number; to?: number } = {}): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = opts.type ?? 'lowpass';
    f.frequency.setValueAtTime(opts.freq ?? 1200, at);
    if (opts.to) f.frequency.exponentialRampToValueAtTime(opts.to, at + dur);
    f.Q.value = opts.q ?? 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(opts.gain ?? 0.3, at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(f).connect(g).connect(this.master!);
    src.start(at);
    src.stop(at + dur + 0.02);
  }

  /** One hoof striking stone: a hollow knock with a sharp click on top. */
  private clop(at: number, pitch = 1, gain = 1): void {
    this.tone(at, 620 * pitch, 0.07, { type: 'triangle', to: 380 * pitch, gain: 0.22 * gain, attack: 0.002 });
    this.tone(at, 170 * pitch, 0.09, { to: 110 * pitch, gain: 0.2 * gain, attack: 0.002 });
    this.noise(at, 0.035, { type: 'bandpass', freq: 2600 * pitch, q: 2.5, gain: 0.3 * gain });
  }

  /**
   * A horse's whinny: a bright buzzy voice through two vocal formants, rising fast, then falling in
   * a shaking trill, with breath noise under it.
   */
  private whinny(at: number, dur: number, gain: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    const f = o.frequency;
    f.setValueAtTime(520, at);
    f.exponentialRampToValueAtTime(1250, at + dur * 0.14);
    f.exponentialRampToValueAtTime(980, at + dur * 0.4);
    f.exponentialRampToValueAtTime(420, at + dur);
    // The trill: a fast wobble in pitch that gets deeper as the call falls.
    const lfo = ctx.createOscillator();
    lfo.frequency.setValueAtTime(11, at);
    lfo.frequency.linearRampToValueAtTime(17, at + dur);
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(10, at);
    depth.gain.linearRampToValueAtTime(140, at + dur * 0.35);
    depth.gain.linearRampToValueAtTime(90, at + dur);
    lfo.connect(depth).connect(f);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(gain, at + 0.04);
    env.gain.setValueAtTime(gain, at + dur * 0.5);
    env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 1100; f1.Q.value = 3;
    const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 2600; f2.Q.value = 5;
    const g2 = ctx.createGain(); g2.gain.value = 0.6;
    o.connect(f1).connect(env);
    o.connect(f2).connect(g2).connect(env);
    env.connect(this.master!);
    o.start(at); lfo.start(at);
    o.stop(at + dur + 0.05); lfo.stop(at + dur + 0.05);
    this.noise(at, dur * 0.9, { type: 'bandpass', freq: 1800, to: 900, q: 1, gain: gain * 0.35 });
    // A snort to finish.
    this.noise(at + dur * 0.92, 0.18, { type: 'bandpass', freq: 700, q: 1.2, gain: gain * 0.9 });
  }

  /**
   * An elephant's trumpet: a harsh brassy call that swoops up and falls away, roughened by a fast
   * flutter, through a nasal formant, with breath noise and a heavy footfall under it.
   */
  private trumpet(at: number, dur: number, gain: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(330, at);
    o.frequency.exponentialRampToValueAtTime(560, at + dur * 0.22);
    o.frequency.exponentialRampToValueAtTime(520, at + dur * 0.6);
    o.frequency.exponentialRampToValueAtTime(300, at + dur);
    const o2 = ctx.createOscillator(); // a slightly detuned second voice for the brassy beat
    o2.type = 'square';
    o2.frequency.setValueAtTime(333, at);
    o2.frequency.exponentialRampToValueAtTime(566, at + dur * 0.22);
    o2.frequency.exponentialRampToValueAtTime(512, at + dur * 0.6);
    o2.frequency.exponentialRampToValueAtTime(296, at + dur);
    const flutter = ctx.createOscillator();
    flutter.frequency.value = 32;
    const fl = ctx.createGain(); fl.gain.value = 0.35;
    const amp = ctx.createGain(); amp.gain.value = 0.65;
    flutter.connect(fl).connect(amp.gain);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(gain, at + 0.06);
    env.gain.setValueAtTime(gain, at + dur * 0.55);
    env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 1200; f1.Q.value = 1.6;
    const g2 = ctx.createGain(); g2.gain.value = 0.35;
    o.connect(amp); o2.connect(g2).connect(amp);
    amp.connect(f1).connect(env).connect(this.master!);
    for (const n of [o, o2, flutter]) { n.start(at); n.stop(at + dur + 0.05); }
    this.noise(at, dur * 0.8, { type: 'bandpass', freq: 1600, to: 900, q: 1.2, gain: gain * 0.4 });
  }

  /** A deep temple bell: inharmonic partials that ring out slowly after one strike. */
  private bell(at: number, base: number, gain: number): void {
    [[0.5, 1, 2.6], [1, 0.8, 2.0], [1.19, 0.45, 1.6], [1.5, 0.35, 1.3], [2, 0.3, 1.0], [2.74, 0.18, 0.7], [3.76, 0.12, 0.5]]
      .forEach(([r, g, d]) => this.tone(at, base * r, d, { gain: gain * g, attack: 0.004 }));
    this.noise(at, 0.05, { type: 'bandpass', freq: base * 4, q: 3, gain: gain * 0.6 });
  }

  private synth(cue: Cue, t: number): void {
    switch (cue) {
      case 'select': this.tone(t, 880, 0.05, { to: 1320, gain: 0.08 }); break;
      case 'move-p': this.noise(t, 0.06, { freq: 1800, gain: 0.25 }); break;
      case 'move-n': this.clop(t, 0.95, 1.1); this.clop(t + 0.07, 1.05, 0.9); this.tone(t, 70, 0.18, { gain: 0.25, to: 50 }); break;
      case 'hoof': this.clop(t, 1.1, 0.7); this.clop(t + 0.06, 1.0, 0.6); break;
      case 'gallop': [0, 0.09, 0.17, 0.36, 0.45, 0.53].forEach((d, i) => this.clop(t + d, 0.95 + 0.06 * (i % 3), 0.75 + 0.1 * (i % 3))); break;
      case 'neigh': this.whinny(t, 1.1, 0.22); break;
      case 'neigh-short': this.whinny(t, 0.5, 0.12); break;
      case 'rumble': this.noise(t, 0.9, { freq: 260, to: 120, q: 0.7, gain: 0.35 }); this.tone(t, 42, 0.9, { gain: 0.3, attack: 0.25 }); break;
      case 'crash':
        this.tone(t, 50, 0.7, { gain: 0.5, to: 30 });
        [0, 0.07, 0.15, 0.22, 0.31].forEach((d, i) => this.noise(t + d, 0.18, { type: 'bandpass', freq: 900 + 500 * (i % 3), q: 1.5, gain: 0.3 - i * 0.04 }));
        this.noise(t, 0.9, { freq: 1200, to: 200, gain: 0.3 }); break;
      // Bishop: a deep temple bell.
      case 'move-b': this.bell(t, 220, 0.14); break;
      // Rook: an elephant's trumpet over a heavy footfall.
      case 'move-r': this.tone(t, 60, 0.35, { gain: 0.35, to: 40 }); this.noise(t, 0.3, { freq: 400, to: 150, gain: 0.25 }); this.trumpet(t + 0.04, 0.85, 0.2); break;
      // Queen: a rising harp sweep that ends in a sparkling chord.
      case 'move-q':
        [784, 880, 1047, 1175, 1319, 1568, 1760, 2093].forEach((f, i) => this.tone(t + i * 0.035, f, 0.45, { type: 'triangle', gain: 0.09, attack: 0.003 }));
        [2093, 2637, 3136].forEach((f) => this.tone(t + 0.3, f, 0.7, { gain: 0.035, attack: 0.01 }));
        this.noise(t + 0.25, 0.5, { type: 'highpass', freq: 7000, gain: 0.06 }); break;
      case 'move-k': this.tone(t, 70, 0.3, { gain: 0.35 }); this.noise(t, 0.12, { freq: 400, gain: 0.25 }); break;
      case 'capture-p': this.tone(t, 2400, 0.12, { type: 'triangle', gain: 0.12 }); this.noise(t + 0.03, 0.35, { freq: 2500, to: 600, gain: 0.3 }); break;
      case 'capture-n': this.tone(t, 60, 0.35, { gain: 0.45, to: 40 }); this.noise(t, 0.45, { freq: 3000, to: 400, gain: 0.35 }); break;
      case 'capture-b':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(t + i * 0.05, f, 0.5, { gain: 0.08, attack: 0.02 }));
        this.noise(t + 0.2, 0.4, { type: 'highpass', freq: 5000, gain: 0.08 }); break;
      case 'capture-r': this.tone(t, 55, 0.5, { gain: 0.5, to: 35 }); this.noise(t + 0.05, 0.6, { freq: 900, to: 150, gain: 0.4 }); break;
      case 'capture-q':
        [1568, 2093, 2637].forEach((f, i) => this.tone(t + i * 0.04, f, 0.6, { type: 'triangle', gain: 0.06 }));
        this.noise(t, 0.3, { type: 'bandpass', freq: 3000, q: 4, gain: 0.15 }); break;
      case 'capture-k': this.tone(t, 110, 0.8, { type: 'sawtooth', gain: 0.06, attack: 0.08 }); this.tone(t, 165, 0.8, { gain: 0.12, attack: 0.08 }); this.tone(t, 220, 0.8, { gain: 0.08, attack: 0.08 }); break;
      case 'slash': this.noise(t, 0.16, { type: 'bandpass', freq: 3500, to: 9000, q: 2, gain: 0.35 }); this.tone(t + 0.02, 2900, 0.25, { type: 'triangle', gain: 0.06, to: 2500 }); break;
      case 'stomp': this.tone(t, 48, 0.6, { gain: 0.6, to: 30 }); this.noise(t, 0.5, { freq: 700, to: 120, gain: 0.5 }); this.noise(t + 0.06, 0.45, { freq: 3500, to: 800, gain: 0.25 }); break;
      case 'rear': this.tone(t, 420, 0.35, { type: 'sawtooth', to: 620, gain: 0.04, attack: 0.04 }); this.noise(t, 0.2, { freq: 900, gain: 0.12 }); break;
      case 'charge': this.tone(t, 110, 0.45, { type: 'sawtooth', to: 330, gain: 0.05, attack: 0.2 }); this.noise(t, 0.45, { type: 'bandpass', freq: 400, to: 2400, q: 3, gain: 0.1 }); break;
      case 'beam': this.tone(t, 880, 0.4, { type: 'sawtooth', to: 1320, gain: 0.04, attack: 0.02 }); this.tone(t, 1320, 0.4, { gain: 0.06 }); this.noise(t, 0.35, { type: 'highpass', freq: 4000, gain: 0.08 }); break;
      case 'check': this.tone(t, 520, 0.14, { type: 'square', gain: 0.05 }); this.tone(t + 0.15, 780, 0.2, { type: 'square', gain: 0.05 }); break;
      case 'castle': this.tone(t, 80, 0.25, { gain: 0.3 }); this.noise(t + 0.12, 0.3, { freq: 500, to: 200, gain: 0.25 }); break;
      case 'promotion': [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(t + i * 0.045, f, 0.35, { type: 'triangle', gain: 0.07 })); break;
      case 'game-end': [196, 247, 294, 392].forEach((f) => this.tone(t, f, 1.4, { type: 'triangle', gain: 0.08, attack: 0.05 })); break;
    }
  }
}
