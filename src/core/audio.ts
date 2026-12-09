import * as THREE from 'three';

/** Tiny procedural sound kit (WebAudio, no audio assets needed). */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noiseBuf!: AudioBuffer;
  private engineOsc: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private humGain!: GainNode;
  private grindSrc: AudioBufferSourceNode | null = null;
  listener = new THREE.Vector3();
  muted = false;

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // engine
    this.engineGain = this.ctx.createGain(); this.engineGain.gain.value = 0;
    this.engineFilter = this.ctx.createBiquadFilter(); this.engineFilter.type = 'lowpass'; this.engineFilter.frequency.value = 900;
    this.engineOsc = this.ctx.createOscillator(); this.engineOsc.type = 'sawtooth';
    this.engineOsc2 = this.ctx.createOscillator(); this.engineOsc2.type = 'square';
    const g2 = this.ctx.createGain(); g2.gain.value = 0.35;
    this.engineOsc.connect(this.engineFilter); this.engineOsc2.connect(g2); g2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain); this.engineGain.connect(this.master);
    this.engineOsc.start(); this.engineOsc2.start();
    // blade hum
    this.humGain = this.ctx.createGain(); this.humGain.gain.value = 0;
    const hum = this.ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 92;
    const humF = this.ctx.createBiquadFilter(); humF.type = 'lowpass'; humF.frequency.value = 300;
    hum.connect(humF); humF.connect(this.humGain); this.humGain.connect(this.master); hum.start();
  }

  setMuted(m: boolean) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 0.5; }

  private env(node: AudioNode, gain: number, attack: number, decay: number, at?: THREE.Vector3) {
    const c = this.ctx!;
    const g = c.createGain();
    let vol = gain;
    if (at) vol *= 1 / (1 + at.distanceTo(this.listener) / 25);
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

  clash() { this.tone('square', 1800, 300, 0.25, 0.25); this.noise(3000, 2, 0.4, 0.2); }
  hit() { this.noise(800, 1, 0.5, 0.18); this.tone('sawtooth', 220, 60, 0.2, 0.2); }
  pop() { this.noise(1500, 3, 0.5, 0.06); this.tone('triangle', 300, 120, 0.25, 0.08); }
  land() { this.noise(400, 1, 0.5, 0.12, undefined, 'lowpass'); }
  bail() { this.noise(500, 0.8, 0.6, 0.4, undefined, 'lowpass'); }
  laser() { this.tone('sawtooth', 1400, 180, 0.12, 0.14); }
  missile() { this.noise(900, 0.6, 0.4, 0.8); }
  explosion() { this.noise(180, 0.7, 0.9, 1.2, undefined, 'lowpass'); this.tone('sine', 90, 30, 0.5, 0.9); }
  blaster(at: THREE.Vector3) { this.tone('square', 900, 150, 0.18, 0.16, at); }
  swing() { this.noise(700, 2, 0.15, 0.2); }
  grind(on: boolean) {
    if (!this.ctx) return;
    if (on && !this.grindSrc) {
      const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
      const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2500; f.Q.value = 4;
      const g = this.ctx.createGain(); g.gain.value = 0.2;
      s.connect(f); f.connect(g); g.connect(this.master); s.start();
      this.grindSrc = s;
    } else if (!on && this.grindSrc) { this.grindSrc.stop(); this.grindSrc = null; }
  }

  engine(on: boolean, rpm: number, throttle: number) {
    if (!this.ctx || !this.engineOsc || !this.engineOsc2) return;
    const t = this.ctx.currentTime;
    const f = 30 + rpm / 60 * 1.5;
    this.engineOsc.frequency.setTargetAtTime(f, t, 0.03);
    this.engineOsc2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    this.engineFilter.frequency.setTargetAtTime(500 + throttle * 1800 + rpm * 0.1, t, 0.05);
    this.engineGain.gain.setTargetAtTime(on ? 0.08 + throttle * 0.07 : 0, t, 0.1);
  }

  hum(level: number) {
    if (!this.ctx) return;
    this.humGain.gain.setTargetAtTime(level * 0.05, this.ctx.currentTime, 0.1);
  }
}
