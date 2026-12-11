import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

export type EnvPreset = 'default' | 'coruscant' | 'death_star' | 'tatooine' | 'hoth' | 'scarif' | 'kamino';

const PHOTOREAL_LENS_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
    uSharpness: { value: 0.40 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexel;
    uniform float uSharpness;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // 1. Subtle physical optical glass dispersion strictly toward outer lens corners (0 at center reticle)
      float edgeMask = smoothstep(0.08, 0.46, r2);
      vec2 caOff = centered * (0.0024 * edgeMask);
      float cR = texture2D(tDiffuse, clamp(vUv + caOff, 0.0005, 0.9995)).r;
      vec4 centerSample = texture2D(tDiffuse, vUv);
      float cB = texture2D(tDiffuse, clamp(vUv - caOff, 0.0005, 0.9995)).b;
      vec3 c = vec3(cR, centerSample.g, cB);

      // 2. Contrast-Adaptive Sharpening (CAS) for razor-sharp PBR hull & terrain micro-detail without halos
      vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, uTexel.y)).rgb;
      vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, uTexel.y)).rgb;
      vec3 e = texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb;
      vec3 w = texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb;

      vec3 mn = min(min(min(n, s), min(e, w)), c);
      vec3 mx = max(max(max(n, s), max(e, w)), c);
      float localContrast = clamp(1.0 - luma(mx - mn), 0.0, 1.0);
      float casWeight = -0.14 * uSharpness * (0.35 + 0.65 * localContrast);
      vec3 sharpened = clamp((c + (n + s + e + w) * casWeight) / (1.0 + 4.0 * casWeight), 0.0, 1.0);
      vec3 col = mix(c, sharpened, 0.85);

      // 3. Cinema Filmic S-Curve Micro-Contrast (deep true blacks + natural highlight rolloff)
      vec3 sCurve = col * col * (3.0 - 2.0 * col);
      col = mix(col, sCurve, 0.17);

      // 4. Natural cos^4 optical camera lens vignette
      float vig = 1.0 - r2 * 0.34;
      col *= clamp(vig, 0.72, 1.0);

      // 5. Sub-bit optical film dither to eliminate 8-bit sky/fog gradient banding
      float grain = fract(sin(dot(vUv * vec2(1389.7, 947.3), vec2(12.9898, 78.233))) * 43758.5453);
      col += (grain - 0.5) * 0.0065;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), centerSample.a);
    }
  `,
};

/**
 * Multi-tier rendering & IBL environment manager:
 * - Mobile mode: Zero post-processing composer overhead + disabled PMREM IBL for crisp Rogue Squadron 3D shading
 * - Performance mode: Direct fast single-pass render with lightweight 512x256 IBL reflections
 * - Quality mode (Photorealistic PC): 16-bit HalfFloat 4x MSAA HDR framebuffer, supersampling up to 2.0x,
 *   1024x512 studio-grade multi-bounce HDR PMREM reflection maps, selective HDR UnrealBloom, and
 *   Photorealistic Optical Lens & CAS Filmic Mastering pass
 */
export class CinematicFX {
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private photorealPass: ShaderPass;
  private pmrem: THREE.PMREMGenerator;
  private envCacheStd: Partial<Record<EnvPreset, THREE.Texture>> = {};
  private envCacheHi: Partial<Record<EnvPreset, THREE.Texture>> = {};
  private currentPreset: EnvPreset = 'default';
  bloomEnabled = false;
  allowBloom = true;
  photorealEnabled = false;
  envEnabled = true;
  private pixelRatio = 1;
  private usingHdrMsaaTarget = false;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private isMobile: boolean,
  ) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.pixelRatio = Math.min(window.devicePixelRatio || 1, isMobile ? 0.75 : 1.35);
    this.allowBloom = !isMobile;

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(256, Math.round(innerWidth * (isMobile ? 0.5 : 0.75))),
        Math.max(160, Math.round(innerHeight * (isMobile ? 0.5 : 0.75))),
      ),
      0.48,
      0.38,
      0.80,
    );
    this.photorealPass = new ShaderPass(PHOTOREAL_LENS_SHADER);
    this.photorealPass.enabled = false;

    this.composer = this.createComposer(false);
    this.setEnvPreset('default');
  }

  private createComposer(hdrMsaa: boolean): EffectComposer {
    this.usingHdrMsaaTarget = hdrMsaa;
    const effW = Math.max(2, Math.round(innerWidth * this.pixelRatio));
    const effH = Math.max(2, Math.round(innerHeight * this.pixelRatio));
    let comp: EffectComposer;
    if (hdrMsaa && this.renderer.capabilities.isWebGL2) {
      const rt = new THREE.WebGLRenderTarget(effW, effH, {
        type: THREE.HalfFloatType,
        samples: 4,
      });
      comp = new EffectComposer(this.renderer, rt);
    } else {
      comp = new EffectComposer(this.renderer);
    }
    comp.setPixelRatio(this.pixelRatio);
    comp.setSize(innerWidth, innerHeight);
    comp.addPass(new RenderPass(this.scene, this.camera));
    comp.addPass(this.bloomPass);
    comp.addPass(new OutputPass());
    comp.addPass(this.photorealPass);
    this.syncTexelSize(innerWidth, innerHeight);
    return comp;
  }

  private syncTexelSize(w: number, h: number) {
    const effW = Math.max(320, Math.round(w * this.pixelRatio));
    const effH = Math.max(200, Math.round(h * this.pixelRatio));
    this.photorealPass.uniforms['uTexel'].value.set(1 / effW, 1 / effH);
  }

  resize(w: number, h: number) {
    this.composer.setSize(w, h);
    const bloomScale = this.photorealEnabled ? 0.85 : this.isMobile ? 0.5 : 0.65;
    this.bloomPass.resolution.set(
      Math.max(256, Math.round(w * bloomScale)),
      Math.max(160, Math.round(h * bloomScale)),
    );
    this.syncTexelSize(w, h);
  }

  setBloom(enabled: boolean, strength = 0.52, radius = 0.42, threshold = 0.78) {
    this.bloomEnabled = enabled;
    this.bloomPass.strength = strength;
    this.bloomPass.radius = radius;
    this.bloomPass.threshold = threshold;
  }

  setEnvPreset(preset: EnvPreset) {
    this.currentPreset = preset;
    this.syncActiveEnvironment();
  }

  private syncActiveEnvironment() {
    if (!this.envEnabled) {
      this.scene.environment = null;
      return;
    }
    const cache = this.photorealEnabled ? this.envCacheHi : this.envCacheStd;
    let tex = cache[this.currentPreset];
    if (!tex) {
      tex = this.buildEnvMap(this.currentPreset, this.photorealEnabled);
      cache[this.currentPreset] = tex;
    }
    this.scene.environment = tex;
  }

  private buildEnvMap(preset: EnvPreset, hiRes: boolean): THREE.Texture {
    const c = document.createElement('canvas');
    const w = hiRes ? 1024 : 512;
    const h = hiRes ? 512 : 256;
    const sx = w / 512;
    const sy = h / 256;
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 0, h);

    if (preset === 'death_star') {
      grad.addColorStop(0.0, '#020305');
      grad.addColorStop(0.46, '#12161e');
      grad.addColorStop(0.50, '#9ba4b0');
      grad.addColorStop(0.68, '#adb6c2');
      grad.addColorStop(1.0, '#58606b');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(224,230,238,0.26)';
      for (let x = 0; x < w; x += Math.round(24 * sx)) {
        g.fillRect(x, Math.round(130 * sy), Math.round(19 * sx), Math.round(120 * sy));
      }
      this.drawHotSpot(g, 110 * sx, 118 * sy, 72 * sx, 'rgba(240,132,62,0.46)', 'rgba(180,72,28,0)');
      this.drawHotSpot(g, 392 * sx, 62 * sy, 62 * sx, 'rgba(255,255,255,1)', 'rgba(210,218,228,0)');
      if (hiRes) {
        this.drawHotSpot(g, 392 * sx, 62 * sy, 22 * sx, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)');
      }
      this.drawHotSpot(g, 184 * sx, 184 * sy, 98 * sx, 'rgba(218,224,234,0.52)', 'rgba(130,136,146,0)');
    } else if (preset === 'tatooine') {
      grad.addColorStop(0.0, '#2458a2');
      grad.addColorStop(0.28, '#669ed2');
      grad.addColorStop(0.46, '#e2cca8');
      grad.addColorStop(0.50, '#faE6c2');
      grad.addColorStop(0.56, '#e2b67e');
      grad.addColorStop(0.76, '#c69054');
      grad.addColorStop(1.0, '#78502c');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(176,120,68,0.48)';
      g.fillRect(0, Math.round(124 * sy), w, Math.round(14 * sy));
      this.drawHotSpot(g, 348 * sx, 60 * sy, 72 * sx, 'rgba(255,252,238,1)', 'rgba(255,216,140,0)');
      this.drawHotSpot(g, 408 * sx, 82 * sy, 52 * sx, 'rgba(255,218,156,0.96)', 'rgba(255,172,88,0)');
      if (hiRes) {
        for (let i = 0; i < 16; i++) {
          g.fillStyle = i % 2 === 0 ? 'rgba(246,216,170,0.20)' : 'rgba(154,102,56,0.22)';
          g.fillRect(i * (w / 16), Math.round(138 * sy), w / 20, Math.round(92 * sy));
        }
      }
      this.drawHotSpot(g, 360 * sx, 176 * sy, 114 * sx, 'rgba(248,208,146,0.50)', 'rgba(198,142,82,0)');
    } else if (preset === 'coruscant') {
      grad.addColorStop(0.0, '#010308');
      grad.addColorStop(0.45, '#09152b');
      grad.addColorStop(0.52, '#3672ad');
      grad.addColorStop(0.68, '#785024');
      grad.addColorStop(1.0, '#1a1008');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 392 * sx, 72 * sy, 68 * sx, 'rgba(255,250,236,1)', 'rgba(130,200,255,0)');
      this.drawHotSpot(g, 168 * sx, 174 * sy, 112 * sx, 'rgba(255,190,98,0.74)', 'rgba(255,150,52,0)');
      this.drawHotSpot(g, 260 * sx, 134 * sy, 92 * sx, 'rgba(88,196,255,0.42)', 'rgba(30,95,180,0)');
      if (hiRes) {
        // Ecumenopolis orbital city-ring glow arcs reflected in metallic starfighter canopies
        g.fillStyle = 'rgba(255,196,112,0.34)';
        for (let x = 20; x < w; x += Math.round(36 * sx)) {
          g.fillRect(x, Math.round(154 * sy), Math.round(22 * sx), Math.round(4 * sy));
        }
      }
    } else if (preset === 'hoth') {
      grad.addColorStop(0.0, '#3670b6');
      grad.addColorStop(0.32, '#88bce8');
      grad.addColorStop(0.48, '#deF0ff');
      grad.addColorStop(0.53, '#f8fbff');
      grad.addColorStop(0.75, '#d2e6f6');
      grad.addColorStop(1.0, '#9cb8d4');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 350 * sx, 66 * sy, 72 * sx, 'rgba(255,255,255,1)', 'rgba(210,236,255,0)');
      this.drawHotSpot(g, 350 * sx, 180 * sy, 118 * sx, 'rgba(246,252,255,0.70)', 'rgba(184,214,238,0)');
    } else if (preset === 'scarif') {
      grad.addColorStop(0.0, '#1466c2');
      grad.addColorStop(0.34, '#58bcf4');
      grad.addColorStop(0.48, '#caf4ff');
      grad.addColorStop(0.52, '#e8fcff');
      grad.addColorStop(0.62, '#22c8c2');
      grad.addColorStop(0.80, '#108ca8');
      grad.addColorStop(1.0, '#084664');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 360 * sx, 56 * sy, 76 * sx, 'rgba(255,253,236,1)', 'rgba(255,230,150,0)');
      this.drawHotSpot(g, 360 * sx, 168 * sy, 108 * sx, 'rgba(124,246,236,0.52)', 'rgba(28,168,184,0)');
    } else if (preset === 'kamino') {
      grad.addColorStop(0.0, '#050b13');
      grad.addColorStop(0.42, '#162738');
      grad.addColorStop(0.50, '#324e66');
      grad.addColorStop(0.72, '#0b1c2c');
      grad.addColorStop(1.0, '#03080f');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 128 * sx, 76 * sy, 78 * sx, 'rgba(185,230,255,0.92)', 'rgba(50,115,175,0)');
      this.drawHotSpot(g, 396 * sx, 88 * sy, 60 * sx, 'rgba(145,205,250,0.74)', 'rgba(35,80,130,0)');
    } else {
      grad.addColorStop(0.0, '#2a68b6');
      grad.addColorStop(0.44, '#9cc8ea');
      grad.addColorStop(0.50, '#deecf8');
      grad.addColorStop(0.56, '#b8c4b4');
      grad.addColorStop(1.0, '#46544a');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 360 * sx, 64 * sy, 72 * sx, 'rgba(255,252,238,1)', 'rgba(255,235,190,0)');
      if (hiRes) {
        this.drawHotSpot(g, 360 * sx, 64 * sy, 24 * sx, 'rgba(255,255,255,1)', 'rgba(255,250,230,0)');
      }
    }

    const eq = new THREE.CanvasTexture(c);
    eq.mapping = THREE.EquirectangularReflectionMapping;
    eq.colorSpace = THREE.SRGBColorSpace;
    const rt = this.pmrem.fromEquirectangular(eq);
    eq.dispose();
    return rt.texture;
  }

  private drawHotSpot(g: CanvasRenderingContext2D, x: number, y: number, r: number, inner: string, outer: string) {
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, inner);
    rg.addColorStop(1, outer);
    g.fillStyle = rg;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }

  setQuality(pixelRatio: number, allowBloom: boolean, photoreal = false, envEnabled = true) {
    const maxCap = photoreal ? 2.0 : Math.max(1, window.devicePixelRatio || 1);
    const clamped = Math.max(0.55, Math.min(maxCap, pixelRatio));
    const modeChanged = photoreal !== this.photorealEnabled || envEnabled !== this.envEnabled;

    this.allowBloom = allowBloom;
    this.photorealEnabled = photoreal;
    this.envEnabled = envEnabled;
    this.photorealPass.enabled = photoreal;

    // Upgrade or downgrade offscreen EffectComposer render target (4x MSAA 16-bit HalfFloat HDR in Quality mode)
    if (photoreal !== this.usingHdrMsaaTarget) {
      this.pixelRatio = clamped;
      this.renderer.setPixelRatio(clamped);
      const oldComp = this.composer;
      this.composer = this.createComposer(photoreal);
      oldComp.renderTarget1.dispose();
      oldComp.renderTarget2.dispose();
    } else if (Math.abs(clamped - this.pixelRatio) > 0.025) {
      this.pixelRatio = clamped;
      this.renderer.setPixelRatio(clamped);
      this.composer.setPixelRatio(clamped);
      this.resize(innerWidth, innerHeight);
    }

    if (modeChanged) {
      this.resize(innerWidth, innerHeight);
      this.syncActiveEnvironment();
    }
  }

  render() {
    const useComposer = this.photorealEnabled || (this.bloomEnabled && this.allowBloom);
    this.bloomPass.enabled = this.bloomEnabled && this.allowBloom;
    if (useComposer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
