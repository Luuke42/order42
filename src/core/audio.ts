import * as THREE from 'three';

/**
 * Gritty, cinematic procedural WebAudio synthesis engine (100% procedural, zero external audio files).
 * Routes all buses through an analog-warmth soft-clipper WaveShaperNode, DC-blocking high-pass filter,
 * and punchy master DynamicsCompressorNode so simultaneous explosions, clashes, blasters, and thunder
 * hit hard without digital clipping.
 */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private bus!: GainNode;

  // Noise & crackle buffers
  private whiteBuf!: AudioBuffer;
  private pinkBuf!: AudioBuffer;
  private brownBuf!: AudioBuffer;
  private crackleBuf!: AudioBuffer;

  // Saturation curves
  private warmCurve!: Float32Array<ArrayBuffer>;
  private plasmaCurve!: Float32Array<ArrayBuffer>;
  private crunchCurve!: Float32Array<ArrayBuffer>;

  // Per-effect micro-cooldown timestamps (prevents same-frame phase stacking)
  private lastTrig = new Map<string, number>();

  // GT3 V8 engine
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineOsc3: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineDrive!: GainNode;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private engineNoiseGain!: GainNode;

  // Lightsaber plasma hum
  private humOsc!: OscillatorNode;
  private humOsc2!: OscillatorNode;
  private humOsc3!: OscillatorNode;
  private humDrive!: GainNode;
  private humBodyFilter!: BiquadFilterNode;
  private humFilter!: BiquadFilterNode;
  private humFizzFilter!: BiquadFilterNode;
  private humFizzGain!: GainNode;
  private humGain!: GainNode;

  // Skateboard urethane roll + pavement seams + powerslide + metallic grind
  private rollGain!: GainNode;
  private rollFilter!: BiquadFilterNode;
  private rollGritFilter!: BiquadFilterNode;
  private rollGritGain!: GainNode;
  private rollClickDist = 0;
  private slideGain!: GainNode;
  private slideFilter!: BiquadFilterNode;
  private grindGain!: GainNode;
  private grindFilter!: BiquadFilterNode;
  private grindFilter2!: BiquadFilterNode;
  private wasGrinding = false;

  // Starfighter / hovercraft dual-ion turbine + afterburner
  private boostGain!: GainNode;
  private boostFilter!: BiquadFilterNode;
  private turbineOsc1!: OscillatorNode;
  private turbineOsc2!: OscillatorNode;
  private turbineFilter!: BiquadFilterNode;
  private turbineGain!: GainNode;

  // Flash Speed Force rushing slipstream + electric arc hum
  private flashGain!: GainNode;
  private flashFilter!: BiquadFilterNode;
  private flashOsc!: OscillatorNode;
  private flashOsc2!: OscillatorNode;
  private flashOscGain!: GainNode;

  listener = new THREE.Vector3();
  muted = false;

  private makeCurve(drive: number, asym = 0): Float32Array<ArrayBuffer> {
    const n = 2048;
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    const norm = Math.tanh(drive) || 1;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      const biased = x + asym * x * x * 0.18;
      curve[i] = Math.max(-1, Math.min(1, Math.tanh(biased * drive) / norm));
    }
    return curve;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const c = this.ctx;

    // Pre-compute waveshaping curves (analog bus warmth, plasma overdrive, electric arc crunch)
    this.warmCurve = this.makeCurve(1.35, 0.22);
    this.plasmaCurve = this.makeCurve(2.85, 0.3);
    this.crunchCurve = this.makeCurve(5.4, 0.15);

    // ---- Master Bus: Input Bus -> Analog Soft-Clipper -> DC Highpass -> Master Compressor -> Output Gain ----
    this.bus = c.createGain();
    this.bus.gain.value = 0.92;

    const warmShaper = c.createWaveShaper();
    warmShaper.curve = this.warmCurve;
    warmShaper.oversample = '2x';

    const dcBlock = c.createBiquadFilter();
    dcBlock.type = 'highpass';
    dcBlock.frequency.value = 22;
    dcBlock.Q.value = 0.707;

    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;

    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.48;

    this.bus.connect(warmShaper);
    warmShaper.connect(dcBlock);
    dcBlock.connect(comp);
    comp.connect(this.master);
    this.master.connect(c.destination);

    // ---- Pre-bake 2.5s seamless white, pink, brown, and plasma-crackle buffers ----
    const sr = c.sampleRate;
    const len = Math.floor(sr * 2.5);
    this.whiteBuf = c.createBuffer(1, len, sr);
    this.pinkBuf = c.createBuffer(1, len, sr);
    this.brownBuf = c.createBuffer(1, len, sr);
    this.crackleBuf = c.createBuffer(1, len, sr);
    const wd = this.whiteBuf.getChannelData(0);
    const pd = this.pinkBuf.getChannelData(0);
    const bd = this.brownBuf.getChannelData(0);
    const cd = this.crackleBuf.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, lastB = 0, crackEnv = 0;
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
      pd[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.145));
      b6 = w * 0.115926;

      // Deep brown noise (sub rumble & fireball roar)
      lastB = (lastB + 0.024 * w) / 1.024;
      bd[i] = Math.max(-1, Math.min(1, lastB * 3.5));

      // High-crest stochastic electric arc / molten plasma crackle
      if (Math.random() < 0.014) crackEnv = 0.55 + Math.random() * 0.45;
      else crackEnv *= 0.92;
      cd[i] = Math.max(-1, Math.min(1, w * (0.16 + crackEnv * 0.84)));
    }

    // ---- GT3 V8 Engine (cross-plane harmonics + exhaust saturation + air rush) ----
    this.engineDrive = c.createGain(); this.engineDrive.gain.value = 0.8;
    const engineShaper = c.createWaveShaper(); engineShaper.curve = this.plasmaCurve; engineShaper.oversample = '2x';
    this.engineFilter = c.createBiquadFilter(); this.engineFilter.type = 'lowpass'; this.engineFilter.frequency.value = 460; this.engineFilter.Q.value = 1.85;
    this.engineGain = c.createGain(); this.engineGain.gain.value = 0;

    this.engineOsc1 = c.createOscillator(); this.engineOsc1.type = 'sawtooth';
    this.engineOsc2 = c.createOscillator(); this.engineOsc2.type = 'sawtooth';
    this.engineOsc3 = c.createOscillator(); this.engineOsc3.type = 'triangle';
    this.engineSub = c.createOscillator(); this.engineSub.type = 'triangle';
    const eg1 = c.createGain(); eg1.gain.value = 0.42;
    const eg2 = c.createGain(); eg2.gain.value = 0.32;
    const eg3 = c.createGain(); eg3.gain.value = 0.18;
    const egSub = c.createGain(); egSub.gain.value = 0.54;
    this.engineOsc1.connect(eg1); eg1.connect(this.engineDrive);
    this.engineOsc2.connect(eg2); eg2.connect(this.engineDrive);
    this.engineOsc3.connect(eg3); eg3.connect(this.engineDrive);
    this.engineSub.connect(egSub); egSub.connect(this.engineDrive);

    const engNoise = c.createBufferSource(); engNoise.buffer = this.brownBuf; engNoise.loop = true;
    this.engineNoiseGain = c.createGain(); this.engineNoiseGain.gain.value = 0.14;
    engNoise.connect(this.engineNoiseGain); this.engineNoiseGain.connect(this.engineDrive);

    this.engineDrive.connect(engineShaper);
    engineShaper.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.bus);
    this.engineOsc1.start(); this.engineOsc2.start(); this.engineOsc3.start(); this.engineSub.start(); engNoise.start();

    // ---- Iconic Lightsaber Hum (56 Hz + 58.2 Hz detuned dual core -> WaveShaper -> dynamic resonant bandpass 140..480 Hz) ----
    this.humDrive = c.createGain(); this.humDrive.gain.value = 0.85;
    const humShaper = c.createWaveShaper(); humShaper.curve = this.plasmaCurve; humShaper.oversample = '2x';

    this.humOsc = c.createOscillator(); this.humOsc.type = 'sawtooth'; this.humOsc.frequency.value = 56;
    this.humOsc2 = c.createOscillator(); this.humOsc2.type = 'triangle'; this.humOsc2.frequency.value = 58.2;
    this.humOsc3 = c.createOscillator(); this.humOsc3.type = 'sawtooth'; this.humOsc3.frequency.value = 112.4;
    const hg1 = c.createGain(); hg1.gain.value = 0.52;
    const hg2 = c.createGain(); hg2.gain.value = 0.56;
    const hg3 = c.createGain(); hg3.gain.value = 0.18;
    this.humOsc.connect(hg1); hg1.connect(this.humDrive);
    this.humOsc2.connect(hg2); hg2.connect(this.humDrive);
    this.humOsc3.connect(hg3); hg3.connect(this.humDrive);
    this.humDrive.connect(humShaper);

    // Parallel low-end magnetic weight + dynamic Doppler resonant bandpass (140..480 Hz)
    this.humBodyFilter = c.createBiquadFilter(); this.humBodyFilter.type = 'lowpass'; this.humBodyFilter.frequency.value = 195; this.humBodyFilter.Q.value = 1.2;
    const bodyMix = c.createGain(); bodyMix.gain.value = 0.65;
    this.humFilter = c.createBiquadFilter(); this.humFilter.type = 'bandpass'; this.humFilter.frequency.value = 140; this.humFilter.Q.value = 3.1;
    const bandMix = c.createGain(); bandMix.gain.value = 0.92;

    this.humGain = c.createGain(); this.humGain.gain.value = 0;
    humShaper.connect(this.humBodyFilter); this.humBodyFilter.connect(bodyMix); bodyMix.connect(this.humGain);
    humShaper.connect(this.humFilter); this.humFilter.connect(bandMix); bandMix.connect(this.humGain);

    // Subtle ionized corona buzz that intensifies with blade tip speed
    const fizzSrc = c.createBufferSource(); fizzSrc.buffer = this.crackleBuf; fizzSrc.loop = true;
    this.humFizzFilter = c.createBiquadFilter(); this.humFizzFilter.type = 'bandpass'; this.humFizzFilter.frequency.value = 920; this.humFizzFilter.Q.value = 2.2;
    this.humFizzGain = c.createGain(); this.humFizzGain.gain.value = 0.015;
    fizzSrc.connect(this.humFizzFilter); this.humFizzFilter.connect(this.humFizzGain); this.humFizzGain.connect(this.humGain);

    this.humGain.connect(this.bus);
    this.humOsc.start(); this.humOsc2.start(); this.humOsc3.start(); fizzSrc.start();

    // ---- Skateboard Urethane-on-Concrete Rumble (brown concrete body + pink urethane bearing/grain grit) ----
    const rollSrc = c.createBufferSource(); rollSrc.buffer = this.brownBuf; rollSrc.loop = true;
    this.rollFilter = c.createBiquadFilter(); this.rollFilter.type = 'lowpass'; this.rollFilter.frequency.value = 180; this.rollFilter.Q.value = 0.9;
    this.rollGain = c.createGain(); this.rollGain.gain.value = 0;

    const rollGritSrc = c.createBufferSource(); rollGritSrc.buffer = this.pinkBuf; rollGritSrc.loop = true;
    this.rollGritFilter = c.createBiquadFilter(); this.rollGritFilter.type = 'bandpass'; this.rollGritFilter.frequency.value = 720; this.rollGritFilter.Q.value = 1.4;
    this.rollGritGain = c.createGain(); this.rollGritGain.gain.value = 0.34;

    rollSrc.connect(this.rollFilter); this.rollFilter.connect(this.rollGain);
    rollGritSrc.connect(this.rollGritFilter); this.rollGritFilter.connect(this.rollGritGain); this.rollGritGain.connect(this.rollGain);
    this.rollGain.connect(this.bus);
    rollSrc.start(); rollGritSrc.start();

    // ---- Skateboard Powerslide (gritty dual-formant urethane bark) ----
    const slideSrc = c.createBufferSource(); slideSrc.buffer = this.pinkBuf; slideSrc.loop = true;
    this.slideFilter = c.createBiquadFilter(); this.slideFilter.type = 'bandpass'; this.slideFilter.frequency.value = 880; this.slideFilter.Q.value = 2.1;
    const slideF2 = c.createBiquadFilter(); slideF2.type = 'peaking'; slideF2.frequency.value = 1650; slideF2.Q.value = 2.6; slideF2.gain.value = 5;
    const slideShaper = c.createWaveShaper(); slideShaper.curve = this.warmCurve;
    this.slideGain = c.createGain(); this.slideGain.gain.value = 0;
    slideSrc.connect(this.slideFilter); this.slideFilter.connect(slideF2); slideF2.connect(slideShaper);
    slideShaper.connect(this.slideGain); this.slideGain.connect(this.bus);
    slideSrc.start();

    // ---- Rail / Coping Grind (dual metallic resonant formants + spark grit) ----
    const grindPink = c.createBufferSource(); grindPink.buffer = this.pinkBuf; grindPink.loop = true;
    const grindCrack = c.createBufferSource(); grindCrack.buffer = this.crackleBuf; grindCrack.loop = true;
    const grindCrackMix = c.createGain(); grindCrackMix.gain.value = 0.42;
    this.grindFilter = c.createBiquadFilter(); this.grindFilter.type = 'bandpass'; this.grindFilter.frequency.value = 1280; this.grindFilter.Q.value = 3.8;
    this.grindFilter2 = c.createBiquadFilter(); this.grindFilter2.type = 'bandpass'; this.grindFilter2.frequency.value = 2620; this.grindFilter2.Q.value = 5.2;
    const gf2Mix = c.createGain(); gf2Mix.gain.value = 0.58;
    const grindShaper = c.createWaveShaper(); grindShaper.curve = this.plasmaCurve;
    this.grindGain = c.createGain(); this.grindGain.gain.value = 0;

    grindPink.connect(this.grindFilter);
    grindPink.connect(this.grindFilter2);
    grindCrack.connect(grindCrackMix);
    grindCrackMix.connect(this.grindFilter);
    grindCrackMix.connect(this.grindFilter2);
    this.grindFilter.connect(grindShaper);
    this.grindFilter2.connect(gf2Mix); gf2Mix.connect(grindShaper);
    grindShaper.connect(this.grindGain);
    this.grindGain.connect(this.bus);
    grindPink.start(); grindCrack.start();

    // ---- Starfighter / Hovercraft Dual-Ion Turbine + Afterburner Roar ----
    const boostSrc = c.createBufferSource(); boostSrc.buffer = this.brownBuf; boostSrc.loop = true;
    const boostShaper = c.createWaveShaper(); boostShaper.curve = this.plasmaCurve;
    this.boostFilter = c.createBiquadFilter(); this.boostFilter.type = 'lowpass'; this.boostFilter.frequency.value = 260; this.boostFilter.Q.value = 1.35;
    this.boostGain = c.createGain(); this.boostGain.gain.value = 0;
    boostSrc.connect(boostShaper); boostShaper.connect(this.boostFilter);
    this.boostFilter.connect(this.boostGain); this.boostGain.connect(this.bus);
    boostSrc.start();

    this.turbineOsc1 = c.createOscillator(); this.turbineOsc1.type = 'sawtooth'; this.turbineOsc1.frequency.value = 96;
    this.turbineOsc2 = c.createOscillator(); this.turbineOsc2.type = 'triangle'; this.turbineOsc2.frequency.value = 145.5;
    this.turbineFilter = c.createBiquadFilter(); this.turbineFilter.type = 'bandpass'; this.turbineFilter.frequency.value = 340; this.turbineFilter.Q.value = 3.6;
    this.turbineGain = c.createGain(); this.turbineGain.gain.value = 0;
    this.turbineOsc1.connect(this.turbineFilter);
    this.turbineOsc2.connect(this.turbineFilter);
    this.turbineFilter.connect(this.turbineGain);
    this.turbineGain.connect(this.bus);
    this.turbineOsc1.start(); this.turbineOsc2.start();

    // ---- Flash Speed Force (supersonic wind + crackling electric harmonic) ----
    const flashSrc = c.createBufferSource(); flashSrc.buffer = this.pinkBuf; flashSrc.loop = true;
    this.flashFilter = c.createBiquadFilter(); this.flashFilter.type = 'bandpass'; this.flashFilter.frequency.value = 520; this.flashFilter.Q.value = 1.1;
    this.flashGain = c.createGain(); this.flashGain.gain.value = 0;
    flashSrc.connect(this.flashFilter); this.flashFilter.connect(this.flashGain); this.flashGain.connect(this.bus);
    flashSrc.start();

    this.flashOsc = c.createOscillator(); this.flashOsc.type = 'sawtooth'; this.flashOsc.frequency.value = 185;
    this.flashOsc2 = c.createOscillator(); this.flashOsc2.type = 'triangle'; this.flashOsc2.frequency.value = 188.5;
    const flashOscFilter = c.createBiquadFilter(); flashOscFilter.type = 'bandpass'; flashOscFilter.frequency.value = 420; flashOscFilter.Q.value = 2.4;
    this.flashOscGain = c.createGain(); this.flashOscGain.gain.value = 0;
    this.flashOsc.connect(flashOscFilter); this.flashOsc2.connect(flashOscFilter);
    flashOscFilter.connect(this.flashOscGain); this.flashOscGain.connect(this.bus);
    this.flashOsc.start(); this.flashOsc2.start();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.48, this.ctx.currentTime, 0.035);
  }

  private distGain(gain: number, at?: THREE.Vector3, refDist = 30): number {
    if (!at) return gain;
    return gain / (1 + at.distanceTo(this.listener) / refDist);
  }

  private gate(key: string, minSec: number): boolean {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime;
    const prev = this.lastTrig.get(key) ?? -999;
    if (now - prev < minSec) return false;
    this.lastTrig.set(key, now);
    return true;
  }

  private env(
    node: AudioNode,
    gain: number,
    attack: number,
    decay: number,
    at?: THREE.Vector3,
    startOffset = 0,
    shaperCurve?: Float32Array<ArrayBuffer>,
  ): { end: number; out: GainNode } {
    const c = this.ctx!;
    const t0 = c.currentTime + startOffset;
    const vol = Math.max(0.0001, this.distGain(gain, at));
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + Math.max(0.001, attack));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(0.002, attack + decay));

    if (shaperCurve) {
      const ws = c.createWaveShaper();
      ws.curve = shaperCurve;
      node.connect(ws);
      ws.connect(g);
    } else {
      node.connect(g);
    }
    g.connect(this.bus);
    return { end: t0 + attack + decay + 0.03, out: g };
  }

  private bindCleanup(src: AudioScheduledSourceNode, out: GainNode) {
    src.onended = () => {
      out.disconnect();
    };
  }

  private tone(
    type: OscillatorType,
    f0: number,
    f1: number,
    gain: number,
    dur: number,
    at?: THREE.Vector3,
    attack = 0.003,
    startOffset = 0,
    shaperCurve?: Float32Array<ArrayBuffer>,
  ) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t0 = c.currentTime + startOffset;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(18, f0), t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(18, f1), t0 + Math.max(0.005, dur));
    const { end, out } = this.env(o, gain, attack, dur, at, startOffset, shaperCurve);
    this.bindCleanup(o, out);
    o.start(t0);
    o.stop(end);
  }

  private noise(
    buf: AudioBuffer,
    f0: number,
    f1: number,
    q: number,
    gain: number,
    dur: number,
    at?: THREE.Vector3,
    type: BiquadFilterType = 'bandpass',
    attack = 0.003,
    startOffset = 0,
    shaperCurve?: Float32Array<ArrayBuffer>,
  ) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t0 = c.currentTime + startOffset;
    const s = c.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(Math.max(20, f0), t0);
    if (Math.abs(f1 - f0) > 1) {
      f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + Math.max(0.005, dur));
    }
    s.connect(f);
    const { end, out } = this.env(f, gain, attack, dur, at, startOffset, shaperCurve);
    this.bindCleanup(s, out);
    s.start(t0, Math.random() * 1.6);
    s.stop(end);
  }

  // =========================================================================
  // 1. GRITTY, ICONIC LIGHTSABER SOUNDSCAPE
  // =========================================================================

  /** Multi-layered cinematic snap-hiss ignition & magnetic retraction. */
  ignite(on: boolean) {
    if (!this.ctx || !this.gate('ignite', 0.03)) return;
    const c = this.ctx;
    const t = c.currentTime;

    if (on) {
      // 1) Sharp emitter plasma crack transient
      this.noise(this.crackleBuf, 2800, 1400, 1.4, 0.36, 0.038, undefined, 'highpass', 0.001, 0, this.crunchCurve);
      this.tone('sawtooth', 1480, 165, 0.24, 0.042, undefined, 0.001, 0, this.plasmaCurve);

      // 2) High-pressure white-noise hiss burst through resonant upward-then-settling sweep filter
      const hiss = c.createBufferSource(); hiss.buffer = this.whiteBuf; hiss.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 3.2;
      bp.frequency.setValueAtTime(520, t);
      bp.frequency.exponentialRampToValueAtTime(3400, t + 0.075);
      bp.frequency.exponentialRampToValueAtTime(1180, t + 0.34);
      hiss.connect(bp);
      const { end: hEnd, out: hOut } = this.env(bp, 0.34, 0.004, 0.34, undefined, 0, this.warmCurve);
      this.bindCleanup(hiss, hOut);
      hiss.start(t, Math.random()); hiss.stop(hEnd);

      // Airy high-pressure plasma sizzle sheen
      this.noise(this.whiteBuf, 3200, 1800, 0.9, 0.16, 0.26, undefined, 'highpass', 0.005);

      // 3) Deep rising detuned dual-sawtooth power core settling into 56/58.2 Hz plasma thrum
      for (const [fStart, fPeak, fSettle] of [[38, 126, 56], [40.2, 131.5, 58.2]] as const) {
        const osc = c.createOscillator(); osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(fStart, t);
        osc.frequency.exponentialRampToValueAtTime(fPeak, t + 0.14);
        osc.frequency.exponentialRampToValueAtTime(fSettle, t + 0.38);
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2.4;
        lp.frequency.setValueAtTime(150, t);
        lp.frequency.exponentialRampToValueAtTime(720, t + 0.13);
        lp.frequency.exponentialRampToValueAtTime(250, t + 0.38);
        osc.connect(lp);
        const { end, out } = this.env(lp, 0.21, 0.012, 0.37, undefined, 0, this.plasmaCurve);
        this.bindCleanup(osc, out);
        osc.start(t); osc.stop(end);
      }
      this.tone('sine', 42, 74, 0.24, 0.26, undefined, 0.008);
    } else {
      // Magnetic containment switch click
      this.tone('triangle', 740, 135, 0.15, 0.032, undefined, 0.001);
      // Reverse vacuum hiss sweep
      this.noise(this.whiteBuf, 2500, 260, 2.8, 0.26, 0.28, undefined, 'bandpass', 0.005, 0, this.warmCurve);
      this.noise(this.pinkBuf, 1200, 180, 1.2, 0.2, 0.25, undefined, 'lowpass', 0.006);
      // Falling detuned dual-sawtooth power core
      this.tone('sawtooth', 114, 32, 0.19, 0.29, undefined, 0.008, 0, this.plasmaCurve);
      this.tone('sawtooth', 118.6, 33.4, 0.18, 0.29, undefined, 0.008, 0, this.plasmaCurve);
    }
  }

  /** Continuous dual-oscillator (56 + 58.2 Hz) soft-saturated Doppler plasma thrum. */
  hum(ext: number, tipSpeed = 0) {
    if (!this.ctx || !this.humGain) return;
    const t = this.ctx.currentTime;
    const lvl = Math.max(0, Math.min(1.2, ext));
    const spd = Math.max(0, Math.min(1, tipSpeed / 20));
    const doppler = 1 + spd * 0.26;
    const detuneSpread = 2.2 + spd * 2.8; // widens grit beat under fast swings

    this.humOsc.frequency.setTargetAtTime(56 * doppler, t, 0.038);
    this.humOsc2.frequency.setTargetAtTime((56 + detuneSpread) * doppler, t, 0.038);
    this.humOsc3.frequency.setTargetAtTime(112.4 * doppler, t, 0.04);

    // Push harder into soft-saturation WaveShaper + sweep resonant bandpass 140..480 Hz
    this.humDrive.gain.setTargetAtTime(0.82 + spd * 0.72, t, 0.04);
    this.humBodyFilter.frequency.setTargetAtTime(185 + spd * 125, t, 0.045);
    this.humFilter.frequency.setTargetAtTime(140 + spd * 340, t, 0.04);
    this.humFilter.Q.setTargetAtTime(2.8 + spd * 2.0, t, 0.05);
    this.humFizzFilter.frequency.setTargetAtTime(860 + spd * 1150, t, 0.05);
    this.humFizzGain.gain.setTargetAtTime(0.012 + spd * 0.055, t, 0.05);

    this.humGain.gain.setTargetAtTime(lvl * (0.068 + spd * 0.062), t, 0.05);
  }

  /**
   * Rich dual-layer resonant Doppler whoosh (sweeping bandpass plasma core + gritty low-mid air tear).
   * Heavier, deeper, and fuller for Strong (~1.42) & Staff/Medium (~1.12+) swings, or explicit low pitch (<0.85).
   */
  swing(pitch = 1) {
    if (!this.ctx || !this.gate('swing', 0.035)) return;
    const c = this.ctx;
    const t = c.currentTime;

    // Callers pass ~0.90 for Fast, ~1.12..1.24 for Medium/Staff/Throw, ~1.42..1.54 for Strong
    const heavy = pitch < 0.85
      ? Math.min(1, (0.9 - pitch) * 2.2)
      : Math.max(0, Math.min(1, (pitch - 0.94) / 0.52));

    const dur = 0.20 + heavy * 0.12;
    const peakT = t + dur * 0.34;
    const endT = t + dur;
    const baseHz = (86 - heavy * 26) * (pitch < 0.85 ? Math.max(0.65, pitch) : 1);

    // Layer 1: Detuned dual-oscillator Doppler plasma core through WaveShaper + rise-peak-fall resonant bandpass
    const o1 = c.createOscillator(); o1.type = 'sawtooth';
    const o2 = c.createOscillator(); o2.type = 'triangle';
    o1.frequency.setValueAtTime(baseHz * 0.84, t);
    o1.frequency.exponentialRampToValueAtTime(baseHz * (1.58 - heavy * 0.14), peakT);
    o1.frequency.exponentialRampToValueAtTime(baseHz * 0.68, endT);

    o2.frequency.setValueAtTime(baseHz * 0.88 + 2.6, t);
    o2.frequency.exponentialRampToValueAtTime(baseHz * (1.64 - heavy * 0.14) + 4.2, peakT);
    o2.frequency.exponentialRampToValueAtTime(baseHz * 0.71 + 2.1, endT);

    const coreFilter = c.createBiquadFilter();
    coreFilter.type = 'bandpass';
    coreFilter.Q.value = 2.6 + heavy * 0.9;
    const bpBase = 185 - heavy * 48;
    coreFilter.frequency.setValueAtTime(bpBase, t);
    coreFilter.frequency.exponentialRampToValueAtTime(bpBase * 2.85, peakT);
    coreFilter.frequency.exponentialRampToValueAtTime(Math.max(70, bpBase * 0.78), endT);

    const g2 = c.createGain(); g2.gain.value = 0.75;
    o1.connect(coreFilter);
    o2.connect(g2); g2.connect(coreFilter);

    const { end: cEnd, out: cOut } = this.env(coreFilter, 0.21 + heavy * 0.09, dur * 0.26, dur * 0.74, undefined, 0, this.plasmaCurve);
    this.bindCleanup(o1, cOut);
    o1.start(t); o2.start(t);
    o1.stop(cEnd); o2.stop(cEnd);

    // Layer 2: Gritty low-mid ionized air tear (sweeping brown + pink noise)
    const air = c.createBufferSource(); air.buffer = heavy > 0.35 ? this.brownBuf : this.pinkBuf; air.loop = true;
    const airBp = c.createBiquadFilter(); airBp.type = 'bandpass'; airBp.Q.value = 1.9 + heavy * 0.6;
    const airLow = 250 - heavy * 95;
    airBp.frequency.setValueAtTime(airLow, t);
    airBp.frequency.exponentialRampToValueAtTime(airLow * 2.7, peakT);
    airBp.frequency.exponentialRampToValueAtTime(Math.max(85, airLow * 0.72), endT);
    air.connect(airBp);
    const { end: aEnd, out: aOut } = this.env(airBp, 0.22 + heavy * 0.12, dur * 0.24, dur * 0.76, undefined, 0, this.warmCurve);
    this.bindCleanup(air, aOut);
    air.start(t, Math.random()); air.stop(aEnd);

    // Extra deep chest sub-whoosh weight for Strong & Dual-Blade Staff cleaves
    if (heavy > 0.25) {
      this.tone('sine', 78 - heavy * 18, 36, 0.14 + heavy * 0.12, dur * 0.92, undefined, dur * 0.2);
    }
  }

  /** Explosive gritty saber-on-saber plasma lock! */
  clash(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('clash', 0.025)) return;
    // 1) Sub-bass physical shock punch (90 -> 34 Hz)
    this.tone('sine', 90, 34, 0.44, 0.22, at, 0.002);
    this.tone('triangle', 115, 42, 0.26, 0.18, at, 0.002, 0, this.plasmaCurve);
    // 2) Snappy white-hot transient crackle
    this.noise(this.whiteBuf, 2100, 1400, 1.1, 0.42, 0.038, at, 'highpass', 0.001, 0, this.crunchCurve);
    // 3) Harsh distorted electric sizzle noise
    this.noise(this.crackleBuf, 3100, 1050, 3.1, 0.44, 0.26, at, 'bandpass', 0.003, 0, this.crunchCurve);
    // 4) High metallic superconducting plasma ring (inharmonic pair)
    this.tone('sawtooth', 1540, 440, 0.18, 0.21, at, 0.002, 0, this.plasmaCurve);
    this.tone('triangle', 2240, 660, 0.15, 0.19, at, 0.002);
  }

  /** Visceral plasma-on-target impact punch + cauterize sizzle! */
  hit(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('hit', 0.022)) return;
    // Sub-bass punch (90 -> 34 Hz)
    this.tone('sine', 90, 34, 0.42, 0.18, at, 0.002);
    // Distorted plasma sear & armor crunch
    this.noise(this.crackleBuf, 1450, 360, 2.0, 0.38, 0.17, at, 'bandpass', 0.002, 0, this.crunchCurve);
    this.noise(this.brownBuf, 680, 190, 1.1, 0.36, 0.15, at, 'lowpass', 0.002, 0, this.warmCurve);
    // Snappy metallic transient + high ring bite
    this.noise(this.whiteBuf, 2200, 1200, 1.2, 0.28, 0.028, at, 'highpass', 0.001, 0, this.crunchCurve);
    this.tone('sawtooth', 860, 185, 0.18, 0.13, at, 0.002, 0, this.plasmaCurve);
  }

  // =========================================================================
  // 2. HOLLYWOOD SCI-FI BLASTERS, DEFLECTS, EXPLOSIONS & THUNDER
  // =========================================================================

  /** Gritty hammered guy-wire FM laser bolt (1900 -> 140 Hz in 0.11s + spring dispersion bounce). */
  blaster(pos?: THREE.Vector3) {
    if (!this.ctx || !this.gate('blaster', 0.018)) return;
    const c = this.ctx;
    const t = c.currentTime;

    const fireChirp = (fStart: number, fEnd: number, dur: number, gain: number, delay: number) => {
      const t0 = t + delay;
      const carrier = c.createOscillator();
      carrier.type = 'sawtooth';
      carrier.frequency.setValueAtTime(fStart, t0);
      carrier.frequency.exponentialRampToValueAtTime(fEnd, t0 + dur);

      // Inharmonic metallic cable FM modulator (~2.41x ratio gives classic guy-wire dispersion)
      const mod = c.createOscillator();
      mod.type = 'sine';
      mod.frequency.setValueAtTime(fStart * 2.41, t0);
      mod.frequency.exponentialRampToValueAtTime(fEnd * 2.41, t0 + dur);

      const modGain = c.createGain();
      modGain.gain.setValueAtTime(420, t0);
      modGain.gain.exponentialRampToValueAtTime(28, t0 + dur);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      // Resonant metallic body filter
      const peak = c.createBiquadFilter();
      peak.type = 'peaking';
      peak.frequency.value = 980;
      peak.Q.value = 2.4;
      peak.gain.value = 4.5;
      carrier.connect(peak);

      const { end, out } = this.env(peak, gain, 0.0015, dur, pos, delay, this.plasmaCurve);
      this.bindCleanup(carrier, out);
      carrier.start(t0); mod.start(t0);
      carrier.stop(end); mod.stop(end);
    };

    // Primary bolt (1900 -> 140 Hz in 0.11s) + spring-reverb dispersion reflection (16 ms later)
    fireChirp(1900, 140, 0.11, 0.25, 0);
    fireChirp(1560, 124, 0.095, 0.095, 0.017);

    // Crisp high-pass plasma muzzle snap
    this.noise(this.whiteBuf, 2400, 1500, 1.2, 0.22, 0.024, pos, 'highpass', 0.001, 0, this.plasmaCurve);
  }

  /** Starfighter rapid quad-laser cannon bolt (punchier low-end barrel thump + FM bolt). */
  laser() {
    if (!this.ctx || !this.gate('laser', 0.02)) return;
    this.blaster();
    this.tone('triangle', 220, 68, 0.2, 0.075, undefined, 0.001, 0, this.plasmaCurve);
  }

  /** Proton torpedo / concussion missile ignition thump + roaring rocket propellant trail. */
  missile() {
    if (!this.ctx || !this.gate('missile', 0.04)) return;
    this.tone('sine', 145, 42, 0.34, 0.18, undefined, 0.003);
    this.noise(this.whiteBuf, 2200, 750, 1.5, 0.26, 0.18, undefined, 'bandpass', 0.003, 0, this.plasmaCurve);
    this.noise(this.pinkBuf, 980, 320, 0.9, 0.34, 0.78, undefined, 'bandpass', 0.02, 0, this.warmCurve);
  }

  /** Iconic saber ricochet whine (1600 -> 520 Hz resonant ping + plasma spark sizzle). */
  deflect(pos?: THREE.Vector3) {
    if (!this.ctx || !this.gate('deflect', 0.02)) return;
    const c = this.ctx;
    const t = c.currentTime;

    // Ricochet tracer whine: ultra-quick 12ms upward zip into 1600 -> 520 Hz resonant ping
    const o1 = c.createOscillator(); o1.type = 'sawtooth';
    const o2 = c.createOscillator(); o2.type = 'triangle';
    o1.frequency.setValueAtTime(1180, t);
    o1.frequency.exponentialRampToValueAtTime(1640, t + 0.012);
    o1.frequency.exponentialRampToValueAtTime(520, t + 0.19);

    o2.frequency.setValueAtTime(1600, t);
    o2.frequency.exponentialRampToValueAtTime(2180, t + 0.012);
    o2.frequency.exponentialRampToValueAtTime(690, t + 0.18);

    const res = c.createBiquadFilter();
    res.type = 'peaking';
    res.frequency.value = 1240;
    res.Q.value = 4.2;
    res.gain.value = 6;

    const g2 = c.createGain(); g2.gain.value = 0.55;
    o1.connect(res);
    o2.connect(g2); g2.connect(res);
    const { end, out } = this.env(res, 0.24, 0.0015, 0.19, pos, 0, this.plasmaCurve);
    this.bindCleanup(o1, out);
    o1.start(t); o2.start(t);
    o1.stop(end); o2.stop(end);

    // Plasma spark sizzle + blade deflection thump
    this.noise(this.crackleBuf, 2900, 1250, 2.6, 0.3, 0.12, pos, 'bandpass', 0.001, 0, this.crunchCurve);
    this.tone('sine', 280, 88, 0.2, 0.065, pos, 0.001);
  }

  /** Massive 4-stage cinematic detonation: crack transient + sub boom (65->22 Hz) + 1.3s brown rumble + debris crackle! */
  explosion(pos?: THREE.Vector3) {
    if (!this.ctx || !this.gate('explosion', 0.03)) return;
    // 1) Instant shockwave crack transient
    this.noise(this.whiteBuf, 1100, 650, 0.9, 0.56, 0.055, pos, 'highpass', 0.001, 0, this.crunchCurve);
    this.tone('sawtooth', 260, 44, 0.36, 0.12, pos, 0.001, 0, this.crunchCurve);

    // 2) Earth-shaking sub-bass boom (65 -> 22 Hz)
    this.tone('sine', 65, 22, 0.68, 0.96, pos, 0.004);
    this.tone('triangle', 74, 24, 0.42, 0.78, pos, 0.006, 0, this.warmCurve);

    // 3) Rolling low-passed brown-noise fireball rumble (1.3s decay)
    this.noise(this.brownBuf, 460, 78, 1.35, 0.78, 1.3, pos, 'lowpass', 0.012, 0, this.plasmaCurve);

    // 4) Tearing metal shrapnel & crackling debris mid-noise
    this.noise(this.crackleBuf, 1350, 280, 1.6, 0.42, 0.76, pos, 'bandpass', 0.025, 0.015, this.crunchCurve);
  }

  /** Gritty high-voltage electric arc crackle (AM-stuttered filtered noise + jagged FM sawtooth zap). */
  lightningZap() {
    if (!this.ctx || !this.gate('zap', 0.024)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const dur = 0.072;

    // 1) High-rate amplitude-modulated electric arc noise
    const src = c.createBufferSource(); src.buffer = this.crackleBuf; src.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = 2400 + Math.random() * 1900;
    bp.Q.value = 4.0;

    const amGain = c.createGain(); amGain.gain.value = 0.55;
    const amOsc = c.createOscillator(); amOsc.type = 'square';
    amOsc.frequency.value = 52 + Math.random() * 44;
    const amDepth = c.createGain(); amDepth.gain.value = 0.45;
    amOsc.connect(amDepth); amDepth.connect(amGain.gain);

    src.connect(bp); bp.connect(amGain);
    const { end: nEnd, out: nOut } = this.env(amGain, 0.22, 0.001, dur, undefined, 0, this.crunchCurve);
    this.bindCleanup(src, nOut);
    src.start(t, Math.random()); amOsc.start(t);
    src.stop(nEnd); amOsc.stop(nEnd);

    // 2) Jagged FM sawtooth zap
    const zap = c.createOscillator(); zap.type = 'sawtooth';
    const f0 = 1250 + Math.random() * 780;
    zap.frequency.setValueAtTime(f0, t);
    zap.frequency.exponentialRampToValueAtTime(195, t + dur * 0.9);

    const jag = c.createOscillator(); jag.type = 'sawtooth';
    jag.frequency.value = 95 + Math.random() * 90;
    const jagDepth = c.createGain(); jagDepth.gain.value = 440;
    jag.connect(jagDepth); jagDepth.connect(zap.frequency);

    const { end: zEnd, out: zOut } = this.env(zap, 0.13, 0.001, dur * 0.9, undefined, 0, this.crunchCurve);
    this.bindCleanup(zap, zOut);
    zap.start(t); jag.start(t);
    zap.stop(zEnd); jag.stop(zEnd);
  }

  /** Sky-splitting Force Lightning bolt + jagged arc cascade + rolling thunderclap rumble! */
  lightningStrike() {
    if (!this.ctx || !this.gate('strike', 0.04)) return;
    const c = this.ctx;
    const t = c.currentTime;

    // 1) Blinding high-voltage arc snap + AM-modulated plasma crackle cascade
    this.noise(this.whiteBuf, 2800, 1200, 1.1, 0.52, 0.05, undefined, 'highpass', 0.001, 0, this.crunchCurve);

    const arc = c.createBufferSource(); arc.buffer = this.crackleBuf; arc.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2.6;
    bp.frequency.setValueAtTime(3800, t);
    bp.frequency.exponentialRampToValueAtTime(920, t + 0.34);
    const am = c.createGain(); am.gain.value = 0.65;
    const amOsc = c.createOscillator(); amOsc.type = 'square'; amOsc.frequency.value = 64;
    const amD = c.createGain(); amD.gain.value = 0.35;
    amOsc.connect(amD); amD.connect(am.gain);
    arc.connect(bp); bp.connect(am);
    const { end: aEnd, out: aOut } = this.env(am, 0.5, 0.002, 0.34, undefined, 0, this.crunchCurve);
    this.bindCleanup(arc, aOut);
    arc.start(t, Math.random()); amOsc.start(t);
    arc.stop(aEnd); amOsc.stop(aEnd);

    // 2) Jagged FM sawtooth thunderbolt tear
    const bolt = c.createOscillator(); bolt.type = 'sawtooth';
    bolt.frequency.setValueAtTime(1750, t);
    bolt.frequency.exponentialRampToValueAtTime(56, t + 0.38);
    const mod = c.createOscillator(); mod.type = 'sawtooth'; mod.frequency.value = 82;
    const modG = c.createGain(); modG.gain.value = 520;
    mod.connect(modG); modG.connect(bolt.frequency);
    const { end: bEnd, out: bOut } = this.env(bolt, 0.3, 0.002, 0.38, undefined, 0, this.crunchCurve);
    this.bindCleanup(bolt, bOut);
    bolt.start(t); mod.start(t);
    bolt.stop(bEnd); mod.stop(bEnd);

    // 3) Sub-bass thunderclap shockwave + rolling multi-wave brown-noise thunder rumble
    this.tone('sine', 105, 25, 0.64, 0.74, undefined, 0.003);
    this.noise(this.brownBuf, 440, 80, 1.3, 0.74, 1.15, undefined, 'lowpass', 0.008, 0, this.plasmaCurve);
    this.noise(this.brownBuf, 280, 68, 1.1, 0.42, 0.95, undefined, 'lowpass', 0.09, 0.085, this.warmCurve);
  }

  // =========================================================================
  // 3. FORCE POWERS, VEHICLES & SKATEBOARD UPGRADES
  // =========================================================================

  /** Deep resonant telekinetic shockwave whoosh-thump (130 -> 38 Hz + sweeping hollow wind surge). */
  forcePush() {
    if (!this.ctx || !this.gate('forcePush', 0.04)) return;
    const c = this.ctx;
    const t = c.currentTime;

    // Deep chest kinetic sub-thump (130 -> 38 Hz)
    this.tone('sine', 130, 38, 0.58, 0.42, undefined, 0.004);
    this.tone('triangle', 156, 44, 0.3, 0.36, undefined, 0.006, 0, this.plasmaCurve);

    // Sweeping resonant hollow telekinetic wind surge
    const wind = c.createBufferSource(); wind.buffer = this.brownBuf; wind.loop = true;
    const hollow = c.createBiquadFilter(); hollow.type = 'bandpass'; hollow.Q.value = 3.1;
    hollow.frequency.setValueAtTime(150, t);
    hollow.frequency.exponentialRampToValueAtTime(640, t + 0.09);
    hollow.frequency.exponentialRampToValueAtTime(105, t + 0.44);
    wind.connect(hollow);
    const { end, out } = this.env(hollow, 0.52, 0.012, 0.43, undefined, 0, this.plasmaCurve);
    this.bindCleanup(wind, out);
    wind.start(t, Math.random()); wind.stop(end);

    this.noise(this.pinkBuf, 520, 140, 0.9, 0.28, 0.34, undefined, 'lowpass', 0.01);
  }

  /** Ominous low-frequency throbbing telekinetic drone (48 Hz + pulsing resonant filter). */
  forceGripHum() {
    if (!this.ctx || !this.gate('grip', 0.08)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const dur = 0.36;

    const o1 = c.createOscillator(); o1.type = 'sawtooth';
    const o2 = c.createOscillator(); o2.type = 'triangle';
    o1.frequency.setValueAtTime(48, t);
    o1.frequency.exponentialRampToValueAtTime(51.5, t + dur * 0.45);
    o1.frequency.exponentialRampToValueAtTime(46.5, t + dur);

    o2.frequency.setValueAtTime(96.8, t);
    o2.frequency.exponentialRampToValueAtTime(103, t + dur * 0.45);
    o2.frequency.exponentialRampToValueAtTime(93, t + dur);

    const pulseF = c.createBiquadFilter(); pulseF.type = 'bandpass'; pulseF.Q.value = 3.8;
    pulseF.frequency.setValueAtTime(105, t);
    pulseF.frequency.exponentialRampToValueAtTime(285, t + dur * 0.45);
    pulseF.frequency.exponentialRampToValueAtTime(98, t + dur);

    const g2 = c.createGain(); g2.gain.value = 0.45;
    o1.connect(pulseF);
    o2.connect(g2); g2.connect(pulseF);
    const { end, out } = this.env(pulseF, 0.26, 0.075, dur - 0.05, undefined, 0, this.plasmaCurve);
    this.bindCleanup(o1, out);
    o1.start(t); o2.start(t);
    o1.stop(end); o2.stop(end);

    // Deep 48 Hz sub foundation + eerie dark-air shimmer
    this.tone('sine', 48, 46, 0.22, dur, undefined, 0.07);
    this.noise(this.pinkBuf, 440, 210, 3.6, 0.09, dur * 0.85, undefined, 'bandpass', 0.07);
  }

  repairPulse() {
    if (!this.ctx) return;
    this.tone('sine', 520, 920, 0.08, 0.085, undefined, 0.004);
    this.noise(this.crackleBuf, 2600, 1800, 3.2, 0.08, 0.055, undefined, 'bandpass', 0.002);
  }

  speedForce(intensity: number) {
    if (!this.ctx || !this.flashGain || !this.flashOscGain) return;
    const t = this.ctx.currentTime;
    const lvl = Math.max(0, Math.min(1, intensity));
    this.flashFilter.frequency.setTargetAtTime(320 + lvl * 1050, t, 0.065);
    this.flashGain.gain.setTargetAtTime(lvl * 0.18, t, 0.065);
    this.flashOsc.frequency.setTargetAtTime(138 + lvl * 225, t, 0.065);
    this.flashOsc2.frequency.setTargetAtTime(141.5 + lvl * 231, t, 0.065);
    this.flashOscGain.gain.setTargetAtTime(lvl * 0.06, t, 0.065);
  }

  /** Grittier V8 GT3 exhaust growl with cross-plane harmonics & throttle overdrive. */
  engine(on: boolean, rpm: number, throttle: number) {
    if (!this.ctx || !this.engineOsc1 || !this.engineOsc2 || !this.engineOsc3 || !this.engineSub) return;
    const t = this.ctx.currentTime;
    const thr = Math.max(0, Math.min(1, throttle));
    const f = 32 + (Math.max(0, rpm) / 60) * 1.42;

    this.engineSub.frequency.setTargetAtTime(f * 0.5, t, 0.032);     // deep V8 burble
    this.engineOsc1.frequency.setTargetAtTime(f, t, 0.032);          // primary firing order
    this.engineOsc2.frequency.setTargetAtTime(f * 1.503, t, 0.032);  // snarling V8 cross-plane fifth
    this.engineOsc3.frequency.setTargetAtTime(f * 2.005, t, 0.032);  // high-RPM mechanical wail

    this.engineDrive.gain.setTargetAtTime(0.65 + thr * 0.95 + Math.min(0.4, rpm / 18000), t, 0.045);
    this.engineNoiseGain.gain.setTargetAtTime(0.08 + thr * 0.16, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(280 + thr * 1450 + rpm * 0.11, t, 0.055);
    this.engineGain.gain.setTargetAtTime(on ? 0.075 + thr * 0.085 : 0, t, 0.07);
  }

  /** Loud, punchy GT3 overrun exhaust crack-pop backfire! */
  backfire() {
    if (!this.ctx || !this.gate('backfire', 0.04)) return;
    // Sharp unburned-fuel detonation crack
    this.noise(this.crackleBuf, 1450, 380, 1.5, 0.52, 0.062, undefined, 'bandpass', 0.001, 0, this.crunchCurve);
    this.noise(this.brownBuf, 520, 140, 1.2, 0.5, 0.11, undefined, 'lowpass', 0.002, 0, this.plasmaCurve);
    // Hollow twin-pipe resonance thump
    this.tone('triangle', 185, 46, 0.42, 0.1, undefined, 0.001, 0, this.plasmaCurve);

    // Secondary overrun burble pop 48ms later
    this.noise(this.brownBuf, 440, 130, 1.3, 0.26, 0.075, undefined, 'lowpass', 0.002, 0.048, this.plasmaCurve);
    this.tone('triangle', 150, 44, 0.2, 0.07, undefined, 0.001, 0.048);
  }

  /** Deeper dual-ion turbine roar + heavy boost afterburner rumble. */
  shipEngine(on: boolean, speed: number, boosting: boolean) {
    if (!this.ctx || !this.boostGain || !this.turbineGain) return;
    const t = this.ctx.currentTime;
    const spd = Math.max(0, speed);
    const normSpd = Math.min(1, spd / 220);

    const rumbleLvl = on ? 0.048 + Math.min(0.1, spd / 1500) + (boosting ? 0.115 : 0) : 0;
    this.boostFilter.frequency.setTargetAtTime(boosting ? 560 : 195 + normSpd * 240, t, 0.1);
    this.boostGain.gain.setTargetAtTime(rumbleLvl, t, 0.09);

    // Twin-ion turbine scream harmonic layer
    const turbBase = 92 + normSpd * 135 + (boosting ? 58 : 0);
    this.turbineOsc1.frequency.setTargetAtTime(turbBase, t, 0.09);
    this.turbineOsc2.frequency.setTargetAtTime(turbBase * 1.515, t, 0.09);
    this.turbineFilter.frequency.setTargetAtTime(290 + normSpd * 480 + (boosting ? 260 : 0), t, 0.1);
    this.turbineGain.gain.setTargetAtTime(on ? 0.018 + normSpd * 0.028 + (boosting ? 0.028 : 0) : 0, t, 0.09);
  }

  // ---- Skateboard Soundscape ----

  /** Crisp 7-ply maple tail snap on concrete! */
  pop() {
    if (!this.ctx || !this.gate('pop', 0.03)) return;
    // Sharp concrete tail strike click
    this.noise(this.whiteBuf, 2500, 1300, 1.8, 0.36, 0.024, undefined, 'bandpass', 0.001, 0, this.plasmaCurve);
    // Woody 7-ply maple deck modal resonances
    this.tone('triangle', 435, 148, 0.36, 0.062, undefined, 0.001, 0, this.warmCurve);
    this.tone('sine', 780, 295, 0.18, 0.042, undefined, 0.001);
    // Low tail-on-asphalt punch
    this.tone('sine', 142, 56, 0.28, 0.052, undefined, 0.001);
    this.noise(this.pinkBuf, 1180, 620, 1.6, 0.32, 0.048, undefined, 'bandpass', 0.001);
  }

  /** Alias for `pop()` — crisp woody maple tail snap. */
  skatePop() {
    this.pop();
  }

  /** Sneaker-on-griptape mid-air wood catch. */
  catchBoard() {
    if (!this.ctx) return;
    this.tone('triangle', 215, 86, 0.26, 0.05, undefined, 0.002);
    this.noise(this.pinkBuf, 1420, 760, 1.5, 0.24, 0.042, undefined, 'bandpass', 0.001);
  }

  /** Realistic 4-wheel urethane slap + truck compression on concrete! */
  land() {
    if (!this.ctx || !this.gate('land', 0.03)) return;
    // Front/main 4-wheel urethane slap + concrete thud
    this.tone('sine', 124, 42, 0.4, 0.1, undefined, 0.002);
    this.tone('triangle', 275, 96, 0.24, 0.065, undefined, 0.002, 0, this.warmCurve);
    this.noise(this.brownBuf, 460, 160, 1.0, 0.38, 0.095, undefined, 'lowpass', 0.002, 0, this.warmCurve);
    // Staggered rear-axle wheel slap + subtle metal truck clack (+14 ms)
    this.noise(this.pinkBuf, 980, 420, 1.5, 0.26, 0.055, undefined, 'bandpass', 0.001, 0.014, this.warmCurve);
    this.tone('triangle', 620, 210, 0.12, 0.038, undefined, 0.001, 0.014);
  }

  /** Alias for `land()` — realistic 4-wheel slap on concrete. */
  skateLand() {
    this.land();
  }

  bail() {
    if (!this.ctx) return;
    this.tone('sine', 110, 34, 0.42, 0.24, undefined, 0.003);
    this.noise(this.brownBuf, 440, 120, 0.8, 0.48, 0.32, undefined, 'lowpass', 0.004, 0, this.plasmaCurve);
    this.tone('triangle', 360, 125, 0.18, 0.09, undefined, 0.002, 0.04);
  }

  /** Sample-accurate front-and-rear axle concrete expansion-joint click ("ka-thunk"). */
  private sidewalkTick(speed: number) {
    if (!this.ctx) return;
    const v = Math.min(0.16, speed * 0.015);
    const axleDelay = Math.max(0.024, Math.min(0.09, 0.52 / Math.max(2, speed)));

    // Front wheels hit seam
    this.tone('triangle', 175, 74, v, 0.032, undefined, 0.001);
    this.noise(this.pinkBuf, 1450, 720, 2.0, v * 0.7, 0.018, undefined, 'bandpass', 0.001);
    // Rear wheels hit seam
    this.tone('triangle', 158, 68, v * 0.82, 0.03, undefined, 0.001, axleDelay);
    this.noise(this.pinkBuf, 1320, 660, 2.0, v * 0.58, 0.018, undefined, 'bandpass', 0.001, axleDelay);
  }

  /** Metallic steel-truck-on-coping scrape + automatic lock-in clank. */
  grind(on: boolean) {
    if (!this.ctx || !this.grindGain) return;
    const t = this.ctx.currentTime;
    if (on && !this.wasGrinding) {
      // Crisp steel truck lock-in clank on rail/coping
      this.tone('triangle', 980, 360, 0.22, 0.075, undefined, 0.001, 0, this.plasmaCurve);
      this.tone('sine', 1920, 840, 0.12, 0.065, undefined, 0.001);
      this.noise(this.crackleBuf, 2400, 1200, 2.5, 0.22, 0.05, undefined, 'bandpass', 0.001, 0, this.crunchCurve);
    }
    this.wasGrinding = on;
    if (on) {
      const jitter = 1 + (Math.random() - 0.5) * 0.08;
      this.grindFilter.frequency.setTargetAtTime(1280 * jitter, t, 0.05);
      this.grindFilter2.frequency.setTargetAtTime(2620 * jitter, t, 0.05);
    }
    this.grindGain.gain.setTargetAtTime(on ? 0.175 : 0, t, 0.03);
  }

  /** Authentic gritty urethane-on-concrete wheel rumble + rhythmic pavement seam clicks. */
  skateRoll(speed: number, grounded: boolean, dt = 1 / 60) {
    if (!this.ctx || !this.rollGain) return;
    const t = this.ctx.currentTime;
    const lvl = grounded && speed > 0.35 ? Math.min(0.155, speed * 0.013) : 0;
    this.rollFilter.frequency.setTargetAtTime(135 + speed * 24, t, 0.065);
    this.rollGritFilter.frequency.setTargetAtTime(640 + speed * 58, t, 0.065);
    this.rollGain.gain.setTargetAtTime(lvl, t, 0.065);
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
    const t = this.ctx.currentTime;
    const lvl = Math.max(0, Math.min(1, intensity));
    this.slideFilter.frequency.setTargetAtTime(820 + lvl * 340, t, 0.05);
    this.slideGain.gain.setTargetAtTime(lvl * 0.17, t, 0.045);
  }

  // =========================================================================
  // 4. ENVIRONMENTAL & COVER IMPACT DETAILS (ADDITIVE)
  // =========================================================================

  /** Subtle sizzling molten plasma hiss when a saber blade grazes ground or walls. */
  scorchTick(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('scorch', 0.055)) return;
    this.noise(this.crackleBuf, 3100, 1350, 2.6, 0.15, 0.085, at, 'bandpass', 0.003, 0, this.plasmaCurve);
    this.tone('sawtooth', 195, 112, 0.085, 0.075, at, 0.004, 0, this.plasmaCurve);
  }

  /** Gritty metallic/concrete thud + ricochet spark when a bolt or Force wave slams into cover. */
  coverBlock(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('cover', 0.025)) return;
    // Heavy concrete/armor barrier thud
    this.tone('sine', 148, 44, 0.36, 0.14, at, 0.002);
    // Gritty stone/metal spall crunch
    this.noise(this.brownBuf, 760, 220, 1.2, 0.34, 0.12, at, 'lowpass', 0.002, 0, this.crunchCurve);
    // Ricochet spark ping
    this.tone('triangle', 2150, 680, 0.14, 0.09, at, 0.001, 0, this.plasmaCurve);
    this.noise(this.crackleBuf, 2800, 1400, 2.8, 0.22, 0.075, at, 'bandpass', 0.001, 0, this.crunchCurve);
  }
}
