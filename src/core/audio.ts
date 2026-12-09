import * as THREE from 'three';

/** Procedural WebAudio synth kit (no external audio assets required). */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noiseBuf!: AudioBuffer;
  private engineOsc: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private humOsc!: OscillatorNode;
  private humOsc2!: OscillatorNode;
  private humGain!: GainNode;
  private humFilter!: BiquadFilterNode;
  private rollGain!: GainNode;
  private rollFilter!: BiquadFilterNode;
  private slideGain!: GainNode;
  private boostGain!: GainNode;
  private grindSrc: AudioBufferSourceNode | null = null;
  listener = new THREE.Vector3();
  muted = false;

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.52;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // GT3 engine (dual harmonic saw + sub)
    this.engineGain = this.ctx.createGain(); this.engineGain.gain.value = 0;
    this.engineFilter = this.ctx.createBiquadFilter(); this.engineFilter.type = 'lowpass'; this.engineFilter.frequency.value = 900;
    this.engineOsc = this.ctx.createOscillator(); this.engineOsc.type = 'sawtooth';
    this.engineOsc2 = this.ctx.createOscillator(); this.engineOsc2.type = 'triangle';
    const g2 = this.ctx.createGain(); g2.gain.value = 0.5;
    this.engineOsc.connect(this.engineFilter); this.engineOsc2.connect(g2); g2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain); this.engineGain.connect(this.master);
    this.engineOsc.start(); this.engineOsc2.start();

    // Energy blade hum (detuned dual sawtooth + lowpass modulated by swing speed)
    this.humGain = this.ctx.createGain(); this.humGain.gain.value = 0;
    this.humFilter = this.ctx.createBiquadFilter(); this.humFilter.type = 'lowpass'; this.humFilter.frequency.value = 340; this.humFilter.Q.value = 2.5;
    this.humOsc = this.ctx.createOscillator(); this.humOsc.type = 'sawtooth'; this.humOsc.frequency.value = 88;
    this.humOsc2 = this.ctx.createOscillator(); this.humOsc2.type = 'sawtooth'; this.humOsc2.frequency.value = 91.5;
    this.humOsc.connect(this.humFilter); this.humOsc2.connect(this.humFilter);
    this.humFilter.connect(this.humGain); this.humGain.connect(this.master);
    this.humOsc.start(); this.humOsc2.start();

    // Skateboard rolling wheel rumble (continuous filtered noise)
    const rollSrc = this.ctx.createBufferSource(); rollSrc.buffer = this.noiseBuf; rollSrc.loop = true;
    this.rollFilter = this.ctx.createBiquadFilter(); this.rollFilter.type = 'bandpass'; this.rollFilter.frequency.value = 220; this.rollFilter.Q.value = 0.8;
    this.rollGain = this.ctx.createGain(); this.rollGain.gain.value = 0;
    rollSrc.connect(this.rollFilter); this.rollFilter.connect(this.rollGain); this.rollGain.connect(this.master);
    rollSrc.start();

    // Skateboard powerslide / tyre screech
    const slideSrc = this.ctx.createBufferSource(); slideSrc.buffer = this.noiseBuf; slideSrc.loop = true;
    const slideF = this.ctx.createBiquadFilter(); slideF.type = 'bandpass'; slideF.frequency.value = 1750; slideF.Q.value = 3.2;
    this.slideGain = this.ctx.createGain(); this.slideGain.gain.value = 0;
    slideSrc.connect(slideF); slideF.connect(this.slideGain); this.slideGain.connect(this.master);
    slideSrc.start();

    // Starfighter engine / boost roar
    const boostSrc = this.ctx.createBufferSource(); boostSrc.buffer = this.noiseBuf; boostSrc.loop = true;
    const boostF = this.ctx.createBiquadFilter(); boostF.type = 'bandpass'; boostF.frequency.value = 420; boostF.Q.value = 0.6;
    this.boostGain = this.ctx.createGain(); this.boostGain.gain.value = 0;
    boostSrc.connect(boostF); boostF.connect(this.boostGain); this.boostGain.connect(this.master);
    boostSrc.start();
  }

  setMuted(m: boolean) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 0.52; }

  private env(node: AudioNode, gain: number, attack: number, decay: number, at?: THREE.Vector3) {
    const c = this.ctx!;
    const g = c.createGain();
    let vol = gain;
    if (at) vol *= 1 / (1 + at.distanceTo(this.listener) / 28);
    g.gain.setValueAtTime(0, c.currentTime);
    g.gain.linearRampToValueAtTime(vol, c.currentTime + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + attack + decay);
    node.connect(g); g.connect(this.master);
    return c.currentTime + attack + decay + 0.05;
  }

  private tone(type: OscillatorType, f0: number, f1: number, gain: number, dur: number, at?: THREE.Vector3) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, this.ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), this.ctx.currentTime + dur);
    const end = this.env(o, gain, 0.005, dur, at);
    o.start(); o.stop(end);
  }

  private noise(freq: number, q: number, gain: number, dur: number, at?: THREE.Vector3, type: BiquadFilterType = 'bandpass') {
    if (!this.ctx) return;
    const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    s.connect(f);
    const end = this.env(f, gain, 0.005, dur, at);
    s.start(); s.stop(end);
  }

  ignite(on: boolean) {
    if (on) {
      this.noise(2400, 1.4, 0.38, 0.22);
      this.tone('sawtooth', 65, 190, 0.22, 0.26);
    } else {
      this.noise(1400, 1.2, 0.25, 0.2);
      this.tone('sawtooth', 180, 52, 0.18, 0.24);
    }
  }
  clash() {
    this.tone('square', 2100, 260, 0.32, 0.28);
    this.tone('sawtooth', 140, 70, 0.25, 0.24);
    this.noise(3400, 1.8, 0.55, 0.24);
  }
  deflect() {
    this.tone('sawtooth', 1750, 520, 0.26, 0.2);
    this.noise(2900, 2.2, 0.35, 0.14);
  }
  forcePush() {
    this.tone('sine', 140, 36, 0.55, 0.42);
    this.noise(650, 0.7, 0.5, 0.36, undefined, 'lowpass');
  }
  hit() { this.noise(950, 1.1, 0.55, 0.16); this.tone('sawtooth', 260, 55, 0.25, 0.2); }
  swing(intensity = 1) {
    const f = 140 + 60 * intensity;
    this.tone('sawtooth', f * 0.75, f * 1.25, 0.11 * Math.min(1.4, intensity), 0.19);
    this.noise(480 + 220 * intensity, 2.4, 0.18, 0.18);
  }
  pop() { this.noise(1900, 2.5, 0.65, 0.055); this.tone('triangle', 380, 130, 0.32, 0.075); }
  catchBoard() { this.noise(900, 1.8, 0.42, 0.05); this.tone('triangle', 220, 95, 0.22, 0.06); }
  land() { this.noise(380, 0.9, 0.55, 0.11, undefined, 'lowpass'); this.tone('sine', 130, 48, 0.25, 0.1); }
  bail() { this.noise(460, 0.8, 0.65, 0.38, undefined, 'lowpass'); this.tone('sine', 120, 40, 0.3, 0.25); }
  backfire() { this.noise(520, 1.4, 0.45, 0.07, undefined, 'lowpass'); }
  laser() { this.tone('sawtooth', 1550, 180, 0.13, 0.13); }
  missile() { this.noise(950, 0.6, 0.45, 0.85); }
  explosion() { this.noise(180, 0.7, 0.9, 1.25, undefined, 'lowpass'); this.tone('sine', 95, 28, 0.55, 0.95); }
  blaster(at: THREE.Vector3) { this.tone('square', 920, 150, 0.18, 0.16, at); }

  grind(on: boolean) {
    if (!this.ctx) return;
    if (on && !this.grindSrc) {
      const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
      const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2600; f.Q.value = 3.5;
      const g = this.ctx.createGain(); g.gain.value = 0.24;
      s.connect(f); f.connect(g); g.connect(this.master); s.start();
      this.grindSrc = s;
    } else if (!on && this.grindSrc) { try { this.grindSrc.stop(); } catch { /* ignore */ } this.grindSrc = null; }
  }

  skateRoll(speed: number, grounded: boolean) {
    if (!this.ctx || !this.rollGain) return;
    const t = this.ctx.currentTime;
    const lvl = grounded && speed > 0.3 ? Math.min(0.22, speed * 0.018) : 0;
    this.rollFilter.frequency.setTargetAtTime(160 + speed * 28, t, 0.06);
    this.rollGain.gain.setTargetAtTime(lvl, t, 0.06);
  }

  powerslide(intensity: number) {
    if (!this.ctx || !this.slideGain) return;
    this.slideGain.gain.setTargetAtTime(Math.min(0.22, intensity * 0.22), this.ctx.currentTime, 0.05);
  }

  shipEngine(on: boolean, speed: number, boosting: boolean) {
    if (!this.ctx || !this.boostGain) return;
    const lvl = on ? 0.04 + Math.min(0.12, speed / 1500) + (boosting ? 0.12 : 0) : 0;
    this.boostGain.gain.setTargetAtTime(lvl, this.ctx.currentTime, 0.1);
  }

  engine(on: boolean, rpm: number, throttle: number) {
    if (!this.ctx || !this.engineOsc || !this.engineOsc2) return;
    const t = this.ctx.currentTime;
    const f = 32 + (rpm / 60) * 1.55;
    this.engineOsc.frequency.setTargetAtTime(f, t, 0.03);
    this.engineOsc2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    this.engineFilter.frequency.setTargetAtTime(480 + throttle * 2000 + rpm * 0.12, t, 0.05);
    this.engineGain.gain.setTargetAtTime(on ? 0.08 + throttle * 0.08 : 0, t, 0.08);
  }

  hum(level: number, swingVel = 0) {
    if (!this.ctx || !this.humGain) return;
    const t = this.ctx.currentTime;
    const doppler = Math.min(1.6, 1 + swingVel * 0.08);
    this.humOsc.frequency.setTargetAtTime(88 * doppler, t, 0.04);
    this.humOsc2.frequency.setTargetAtTime(91.5 * doppler, t, 0.04);
    this.humFilter.frequency.setTargetAtTime(320 + swingVel * 140, t, 0.04);
    this.humGain.gain.setTargetAtTime(level * (0.055 + Math.min(0.06, swingVel * 0.012)), t, 0.06);
  }
}
