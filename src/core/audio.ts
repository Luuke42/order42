import * as THREE from 'three';

/**
 * Warm, non-fatiguing procedural WebAudio synth kit (no external audio files).
 * Uses pink & brown noise buffers and a master DynamicsCompressorNode limiter
 * so continuous loops (skateboard wheels, blade hum, engines) sound smooth and never clip.
 */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private whiteBuf!: AudioBuffer;
  private pinkBuf!: AudioBuffer;
  private brownBuf!: AudioBuffer;

  // GT3 engine
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;

  // Energy blade hum
  private humOsc!: OscillatorNode;
  private humOsc2!: OscillatorNode;
  private humGain!: GainNode;
  private humFilter!: BiquadFilterNode;

  // Skateboard rolling + expansion joints + powerslide + grind
  private rollGain!: GainNode;
  private rollFilter!: BiquadFilterNode;
  private rollClickDist = 0;
  private slideGain!: GainNode;
  private grindGain!: GainNode;
  private grindFilter!: BiquadFilterNode;

  // Starfighter / hovercraft thruster
  private boostGain!: GainNode;
  private boostFilter!: BiquadFilterNode;

  // Flash Speed Force rushing wind + electric hum
  private flashGain!: GainNode;
  private flashFilter!: BiquadFilterNode;
  private flashOsc!: OscillatorNode;
  private flashOscGain!: GainNode;

  listener = new THREE.Vector3();
  muted = false;

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();

    // Soft master limiter so impacts/clashes never distort
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.14;

    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.38;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);

    // Pre-bake 2s white, pink, and brown noise buffers (seamless loops)
    const sr = this.ctx.sampleRate;
    const len = sr * 2;
    this.whiteBuf = this.ctx.createBuffer(1, len, sr);
    this.pinkBuf = this.ctx.createBuffer(1, len, sr);
    this.brownBuf = this.ctx.createBuffer(1, len, sr);
    const wd = this.whiteBuf.getChannelData(0);
    const pd = this.pinkBuf.getChannelData(0);
    const bd = this.brownBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, lastB = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      wd[i] = w;
      // Paul Kellet pink noise filter
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      pd[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
      // Smooth brown noise (warm low-end rumble)
      lastB = (lastB + 0.025 * w) / 1.025;
      bd[i] = Math.max(-1, Math.min(1, lastB * 3.2));
    }

    // ---- GT3 Engine (warm fundamental + fifth + soft lowpass) ----
    this.engineGain = this.ctx.createGain(); this.engineGain.gain.value = 0;
    this.engineFilter = this.ctx.createBiquadFilter(); this.engineFilter.type = 'lowpass'; this.engineFilter.frequency.value = 460; this.engineFilter.Q.value = 1.2;
    this.engineOsc1 = this.ctx.createOscillator(); this.engineOsc1.type = 'sawtooth';
    this.engineOsc2 = this.ctx.createOscillator(); this.engineOsc2.type = 'triangle';
    this.engineSub = this.ctx.createOscillator(); this.engineSub.type = 'sine';
    const g1 = this.ctx.createGain(); g1.gain.value = 0.28;
    const g2 = this.ctx.createGain(); g2.gain.value = 0.45;
    const gSub = this.ctx.createGain(); gSub.gain.value = 0.55;
    this.engineOsc1.connect(g1); g1.connect(this.engineFilter);
    this.engineOsc2.connect(g2); g2.connect(this.engineFilter);
    this.engineSub.connect(gSub); gSub.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain); this.engineGain.connect(this.master);
    this.engineOsc1.start(); this.engineOsc2.start(); this.engineSub.start();

    // ---- Energy Blade Hum (warm dual detuned triangle+saw with slow LFO pulse) ----
    this.humGain = this.ctx.createGain(); this.humGain.gain.value = 0;
    this.humFilter = this.ctx.createBiquadFilter(); this.humFilter.type = 'lowpass'; this.humFilter.frequency.value = 240; this.humFilter.Q.value = 2.0;
    this.humOsc = this.ctx.createOscillator(); this.humOsc.type = 'triangle'; this.humOsc.frequency.value = 78;
    this.humOsc2 = this.ctx.createOscillator(); this.humOsc2.type = 'sawtooth'; this.humOsc2.frequency.value = 81.2;
    const hg2 = this.ctx.createGain(); hg2.gain.value = 0.35;
    this.humOsc.connect(this.humFilter);
    this.humOsc2.connect(hg2); hg2.connect(this.humFilter);
    this.humFilter.connect(this.humGain); this.humGain.connect(this.master);
    this.humOsc.start(); this.humOsc2.start();

    // ---- Skateboard Urethane Wheels (warm brown noise, lowpass, very gentle) ----
    const rollSrc = this.ctx.createBufferSource(); rollSrc.buffer = this.brownBuf; rollSrc.loop = true;
    this.rollFilter = this.ctx.createBiquadFilter(); this.rollFilter.type = 'lowpass'; this.rollFilter.frequency.value = 180; this.rollFilter.Q.value = 0.7;
    this.rollGain = this.ctx.createGain(); this.rollGain.gain.value = 0;
    rollSrc.connect(this.rollFilter); this.rollFilter.connect(this.rollGain); this.rollGain.connect(this.master);
    rollSrc.start();

    // ---- Skateboard Powerslide (warm pink noise bandpass, never shrill) ----
    const slideSrc = this.ctx.createBufferSource(); slideSrc.buffer = this.pinkBuf; slideSrc.loop = true;
    const slideF = this.ctx.createBiquadFilter(); slideF.type = 'bandpass'; slideF.frequency.value = 920; slideF.Q.value = 1.6;
    this.slideGain = this.ctx.createGain(); this.slideGain.gain.value = 0;
    slideSrc.connect(slideF); slideF.connect(this.slideGain); this.slideGain.connect(this.master);
    slideSrc.start();

    // ---- Rail Grind (warm metallic resonance on pink noise) ----
    const grindSrc = this.ctx.createBufferSource(); grindSrc.buffer = this.pinkBuf; grindSrc.loop = true;
    this.grindFilter = this.ctx.createBiquadFilter(); this.grindFilter.type = 'bandpass'; this.grindFilter.frequency.value = 1350; this.grindFilter.Q.value = 2.6;
    this.grindGain = this.ctx.createGain(); this.grindGain.gain.value = 0;
    grindSrc.connect(this.grindFilter); this.grindFilter.connect(this.grindGain); this.grindGain.connect(this.master);
    grindSrc.start();

    // ---- Starfighter / Hover Thruster (deep brown+pink rumble) ----
    const boostSrc = this.ctx.createBufferSource(); boostSrc.buffer = this.brownBuf; boostSrc.loop = true;
    this.boostFilter = this.ctx.createBiquadFilter(); this.boostFilter.type = 'lowpass'; this.boostFilter.frequency.value = 260; this.boostFilter.Q.value = 1.0;
    this.boostGain = this.ctx.createGain(); this.boostGain.gain.value = 0;
    boostSrc.connect(this.boostFilter); this.boostFilter.connect(this.boostGain); this.boostGain.connect(this.master);
    boostSrc.start();

    // ---- Flash Speed Force (rushing wind + high-energy electric pulse) ----
    const flashSrc = this.ctx.createBufferSource(); flashSrc.buffer = this.pinkBuf; flashSrc.loop = true;
    this.flashFilter = this.ctx.createBiquadFilter(); this.flashFilter.type = 'bandpass'; this.flashFilter.frequency.value = 520; this.flashFilter.Q.value = 0.9;
    this.flashGain = this.ctx.createGain(); this.flashGain.gain.value = 0;
    flashSrc.connect(this.flashFilter); this.flashFilter.connect(this.flashGain); this.flashGain.connect(this.master);
    flashSrc.start();

    this.flashOsc = this.ctx.createOscillator(); this.flashOsc.type = 'triangle'; this.flashOsc.frequency.value = 185;
    this.flashOscGain = this.ctx.createGain(); this.flashOscGain.gain.value = 0;
    this.flashOsc.connect(this.flashOscGain); this.flashOscGain.connect(this.master);
    this.flashOsc.start();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.38, this.ctx.currentTime, 0.04);
  }

  private env(node: AudioNode, gain: number, attack: number, decay: number, at?: THREE.Vector3) {
    const c = this.ctx!;
    const g = c.createGain();
    let vol = gain;
    if (at) vol *= 1 / (1 + at.distanceTo(this.listener) / 28);
    g.gain.setValueAtTime(0.0001, c.currentTime);
    g.gain.linearRampToValueAtTime(Math.max(0.0001, vol), c.currentTime + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + attack + decay);
    node.connect(g); g.connect(this.master);
    return c.currentTime + attack + decay + 0.04;
  }

  private tone(type: OscillatorType, f0: number, f1: number, gain: number, dur: number, at?: THREE.Vector3) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, this.ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), this.ctx.currentTime + dur);
    const end = this.env(o, gain, 0.004, dur, at);
    o.start(); o.stop(end);
  }

  private noise(buf: AudioBuffer, freq: number, q: number, gain: number, dur: number, at?: THREE.Vector3, type: BiquadFilterType = 'bandpass') {
    if (!this.ctx) return;
    const s = this.ctx.createBufferSource(); s.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    s.connect(f);
    const end = this.env(f, gain, 0.004, dur, at);
    s.start(this.ctx.currentTime, Math.random() * 0.5);
    s.stop(end);
  }

  ignite(on: boolean) {
    if (!this.ctx) return;
    if (on) {
      this.noise(this.pinkBuf, 1400, 1.2, 0.28, 0.2);
      this.tone('triangle', 60, 155, 0.22, 0.25);
    } else {
      this.noise(this.pinkBuf, 900, 1.1, 0.2, 0.18);
      this.tone('triangle', 150, 48, 0.18, 0.22);
    }
  }

  clash() {
    if (!this.ctx) return;
    this.tone('triangle', 1100, 220, 0.24, 0.22);
    this.tone('sine', 120, 58, 0.28, 0.2);
    this.noise(this.pinkBuf, 2200, 1.5, 0.42, 0.18);
  }

  deflect() {
    if (!this.ctx) return;
    this.tone('triangle', 1350, 420, 0.22, 0.18);
    this.noise(this.pinkBuf, 1900, 1.8, 0.25, 0.12);
  }

  forcePush() {
    if (!this.ctx) return;
    this.tone('sine', 125, 34, 0.5, 0.38);
    this.noise(this.brownBuf, 420, 0.8, 0.45, 0.32, undefined, 'lowpass');
  }

  hit() {
    if (!this.ctx) return;
    this.noise(this.brownBuf, 650, 1.0, 0.4, 0.14, undefined, 'lowpass');
    this.tone('sine', 180, 48, 0.28, 0.16);
  }

  swing(intensity = 1) {
    if (!this.ctx) return;
    const f = 115 + 45 * intensity;
    this.tone('triangle', f * 0.8, f * 1.18, 0.09 * Math.min(1.3, intensity), 0.18);
    this.noise(this.pinkBuf, 360 + 140 * intensity, 1.8, 0.16, 0.16);
  }

  /** Crisp wooden tail snap on concrete (authentic maple deck pop!). */
  pop() {
    if (!this.ctx) return;
    this.tone('triangle', 310, 115, 0.32, 0.055);
    this.noise(this.pinkBuf, 1250, 1.6, 0.38, 0.045);
  }

  /** Soft sneaker-on-griptape wood catch mid-air. */
  catchBoard() {
    if (!this.ctx) return;
    this.tone('triangle', 190, 88, 0.24, 0.048);
    this.noise(this.brownBuf, 720, 1.2, 0.22, 0.04, undefined, 'lowpass');
  }

  /** Four urethane wheels touching down cleanly. */
  land() {
    if (!this.ctx) return;
    this.tone('sine', 115, 44, 0.32, 0.09);
    this.noise(this.brownBuf, 340, 0.9, 0.35, 0.09, undefined, 'lowpass');
  }

  bail() {
    if (!this.ctx) return;
    this.tone('sine', 105, 36, 0.34, 0.22);
    this.noise(this.brownBuf, 380, 0.7, 0.45, 0.3, undefined, 'lowpass');
  }

  /** Soft rhythmic concrete expansion-joint click while rolling ("ka-thunk"). */
  private sidewalkTick(speed: number) {
    if (!this.ctx) return;
    const v = Math.min(0.14, speed * 0.014);
    this.tone('triangle', 145, 72, v, 0.032);
    setTimeout(() => {
      if (this.ctx && !this.muted) this.tone('triangle', 135, 68, v * 0.75, 0.03);
    }, Math.max(25, Math.min(95, 520 / Math.max(2, speed))));
  }

  backfire() {
    if (!this.ctx) return;
    this.noise(this.brownBuf, 440, 1.1, 0.38, 0.08, undefined, 'lowpass');
  }
  laser() {
    if (!this.ctx) return;
    this.tone('triangle', 1200, 210, 0.12, 0.11);
    this.noise(this.pinkBuf, 1800, 2.0, 0.08, 0.07);
  }
  missile() {
    if (!this.ctx) return;
    this.noise(this.pinkBuf, 650, 0.7, 0.32, 0.75);
  }
  explosion() {
    if (!this.ctx) return;
    this.noise(this.brownBuf, 190, 0.7, 0.75, 1.1, undefined, 'lowpass');
    this.tone('sine', 85, 26, 0.5, 0.85);
  }
  blaster(at: THREE.Vector3) {
    if (!this.ctx) return;
    this.tone('triangle', 840, 175, 0.16, 0.14, at);
  }
  lightningZap() {
    if (!this.ctx) return;
    this.noise(this.pinkBuf, 2800 + Math.random() * 1400, 3.2, 0.11, 0.055);
    this.tone('triangle', 920 + Math.random() * 480, 260, 0.06, 0.05);
  }
  lightningStrike() {
    if (!this.ctx) return;
    // Thunderclap boom + high-voltage crackle cascade
    this.noise(this.brownBuf, 220, 0.7, 0.72, 0.78, undefined, 'lowpass');
    this.noise(this.pinkBuf, 3200, 2.2, 0.48, 0.24);
    this.tone('sawtooth', 880, 72, 0.24, 0.34);
    this.tone('sine', 110, 32, 0.55, 0.55);
  }
  forceGripHum() {
    if (!this.ctx) return;
    this.tone('sine', 96, 138, 0.14, 0.22);
    this.noise(this.pinkBuf, 640, 2.0, 0.08, 0.18);
  }
  repairPulse() {
    if (!this.ctx) return;
    this.tone('sine', 520, 880, 0.065, 0.08);
    this.noise(this.pinkBuf, 2400, 3.0, 0.06, 0.05);
  }

  speedForce(intensity: number) {
    if (!this.ctx || !this.flashGain || !this.flashOscGain) return;
    const t = this.ctx.currentTime;
    const lvl = Math.max(0, Math.min(1, intensity));
    this.flashFilter.frequency.setTargetAtTime(340 + lvl * 920, t, 0.07);
    this.flashGain.gain.setTargetAtTime(lvl * 0.16, t, 0.07);
    this.flashOsc.frequency.setTargetAtTime(140 + lvl * 210, t, 0.07);
    this.flashOscGain.gain.setTargetAtTime(lvl * 0.045, t, 0.07);
  }

  grind(on: boolean) {
    if (!this.ctx || !this.grindGain) return;
    this.grindGain.gain.setTargetAtTime(on ? 0.16 : 0, this.ctx.currentTime, 0.035);
  }

  skateRoll(speed: number, grounded: boolean, dt = 1 / 60) {
    if (!this.ctx || !this.rollGain) return;
    const t = this.ctx.currentTime;
    const lvl = grounded && speed > 0.35 ? Math.min(0.13, speed * 0.011) : 0;
    this.rollFilter.frequency.setTargetAtTime(125 + speed * 20, t, 0.07);
    this.rollGain.gain.setTargetAtTime(lvl, t, 0.07);
    if (grounded && speed > 1.5) {
      this.rollClickDist += speed * dt;
      if (this.rollClickDist >= 4.2) {
        this.rollClickDist = 0;
        this.sidewalkTick(speed);
      }
    }
  }

  powerslide(intensity: number) {
    if (!this.ctx || !this.slideGain) return;
    this.slideGain.gain.setTargetAtTime(Math.min(0.15, intensity * 0.15), this.ctx.currentTime, 0.05);
  }

  shipEngine(on: boolean, speed: number, boosting: boolean) {
    if (!this.ctx || !this.boostGain) return;
    const t = this.ctx.currentTime;
    const lvl = on ? 0.035 + Math.min(0.09, speed / 1800) + (boosting ? 0.09 : 0) : 0;
    this.boostFilter.frequency.setTargetAtTime(boosting ? 480 : 210 + speed * 1.2, t, 0.12);
    this.boostGain.gain.setTargetAtTime(lvl, t, 0.1);
  }

  engine(on: boolean, rpm: number, throttle: number) {
    if (!this.ctx || !this.engineOsc1 || !this.engineOsc2 || !this.engineSub) return;
    const t = this.ctx.currentTime;
    const f = 34 + (rpm / 60) * 1.35;
    this.engineOsc1.frequency.setTargetAtTime(f, t, 0.035);
    this.engineOsc2.frequency.setTargetAtTime(f * 1.498, t, 0.035); // warm musical fifth harmonic
    this.engineSub.frequency.setTargetAtTime(f * 0.5, t, 0.035);
    this.engineFilter.frequency.setTargetAtTime(320 + throttle * 1100 + rpm * 0.08, t, 0.06);
    this.engineGain.gain.setTargetAtTime(on ? 0.065 + throttle * 0.065 : 0, t, 0.08);
  }

  hum(level: number, swingVel = 0) {
    if (!this.ctx || !this.humGain) return;
    const t = this.ctx.currentTime;
    const doppler = Math.min(1.45, 1 + swingVel * 0.055);
    this.humOsc.frequency.setTargetAtTime(78 * doppler, t, 0.045);
    this.humOsc2.frequency.setTargetAtTime(81.2 * doppler, t, 0.045);
    this.humFilter.frequency.setTargetAtTime(220 + swingVel * 95, t, 0.05);
    this.humGain.gain.setTargetAtTime(level * (0.045 + Math.min(0.045, swingVel * 0.008)), t, 0.06);
  }
}
