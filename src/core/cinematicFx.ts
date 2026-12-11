import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export type EnvPreset = 'default' | 'coruscant' | 'death_star' | 'tatooine' | 'hoth' | 'scarif' | 'kamino';

/**
 * Battlefront 2015 / Rogue Squadron II+ cinematic post-processing & IBL environment manager:
 * - Selective UnrealBloomPass for blazing blaster cores, ion engine plumes, ISD city lights, and explosions
 * - Procedural PMREM HDR-like environment reflection maps per map so PBR starfighter hulls gleam realistically
 */
export class CinematicFX {
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private pmrem: THREE.PMREMGenerator;
  private envCache: Partial<Record<EnvPreset, THREE.Texture>> = {};
  private currentPreset: EnvPreset | null = null;
  bloomEnabled = false;
  allowBloom = true;
  private pixelRatio = 1;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private isMobile: boolean,
  ) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.composer = new EffectComposer(renderer);
    this.pixelRatio = Math.min(window.devicePixelRatio, isMobile ? 0.9 : 1.4);
    this.allowBloom = !isMobile;
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(innerWidth, innerHeight);
    this.composer.addPass(new RenderPass(scene, camera));

    const bloomRes = new THREE.Vector2(
      Math.max(256, Math.round(innerWidth * (isMobile ? 0.5 : 0.65))),
      Math.max(160, Math.round(innerHeight * (isMobile ? 0.5 : 0.65))),
    );
    this.bloomPass = new UnrealBloomPass(bloomRes, 0.48, 0.38, 0.80);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.setEnvPreset('default');
  }

  resize(w: number, h: number) {
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(
      Math.max(256, Math.round(w * (this.isMobile ? 0.5 : 0.65))),
      Math.max(160, Math.round(h * (this.isMobile ? 0.5 : 0.65))),
    );
  }

  setBloom(enabled: boolean, strength = 0.52, radius = 0.42, threshold = 0.78) {
    this.bloomEnabled = enabled;
    this.bloomPass.strength = strength;
    this.bloomPass.radius = radius;
    this.bloomPass.threshold = threshold;
  }

  setEnvPreset(preset: EnvPreset) {
    if (this.currentPreset === preset) return;
    this.currentPreset = preset;
    let tex = this.envCache[preset];
    if (!tex) {
      tex = this.buildEnvMap(preset);
      this.envCache[preset] = tex;
    }
    this.scene.environment = tex;
  }

  private buildEnvMap(preset: EnvPreset): THREE.Texture {
    const c = document.createElement('canvas');
    const w = 512;
    const h = 256;
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 0, h);

    if (preset === 'death_star') {
      grad.addColorStop(0.0, '#030406');
      grad.addColorStop(0.46, '#141820');
      grad.addColorStop(0.50, '#969fab');
      grad.addColorStop(0.68, '#a6afbb');
      grad.addColorStop(1.0, '#5a616c');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      // Sunlit Death Star hull panel grid bounce in lower hemisphere
      g.fillStyle = 'rgba(218,224,232,0.22)';
      for (let x = 0; x < w; x += 32) g.fillRect(x, 132, 26, 118);
      // Warm Yavin gas-giant rim bounce on horizon + crisp solar key spot
      this.drawHotSpot(g, 110, 118, 68, 'rgba(235,126,58,0.42)', 'rgba(180,72,28,0)');
      this.drawHotSpot(g, 392, 62, 58, 'rgba(255,255,255,1)', 'rgba(210,218,228,0)');
      this.drawHotSpot(g, 184, 184, 96, 'rgba(210,216,226,0.48)', 'rgba(130,136,146,0)');
    } else if (preset === 'tatooine') {
      grad.addColorStop(0.0, '#2a62ad');
      grad.addColorStop(0.28, '#6ca2d4');
      grad.addColorStop(0.46, '#dfCAA8');
      grad.addColorStop(0.50, '#f6e2be');
      grad.addColorStop(0.56, '#dfB47E');
      grad.addColorStop(0.76, '#c48f54');
      grad.addColorStop(1.0, '#7c532e');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      // Sandstone mesa horizon silhouettes & sunlit dune bounce
      g.fillStyle = 'rgba(176,120,68,0.45)';
      g.fillRect(0, 124, w, 14);
      this.drawHotSpot(g, 348, 60, 68, 'rgba(255,252,238,1)', 'rgba(255,216,140,0)');
      this.drawHotSpot(g, 408, 82, 48, 'rgba(255,214,152,0.92)', 'rgba(255,172,88,0)');
      this.drawHotSpot(g, 360, 176, 110, 'rgba(246,204,142,0.46)', 'rgba(198,142,82,0)');
    } else if (preset === 'coruscant') {
      grad.addColorStop(0.0, '#02040a');
      grad.addColorStop(0.45, '#0b172e');
      grad.addColorStop(0.52, '#346da6');
      grad.addColorStop(0.68, '#724c22');
      grad.addColorStop(1.0, '#1c1209');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 392, 72, 64, 'rgba(255,248,232,1)', 'rgba(130,200,255,0)');
      this.drawHotSpot(g, 168, 174, 108, 'rgba(255,186,96,0.68)', 'rgba(255,150,52,0)');
      this.drawHotSpot(g, 260, 134, 90, 'rgba(84,190,255,0.38)', 'rgba(30,95,180,0)');
    } else if (preset === 'hoth') {
      grad.addColorStop(0.0, '#3a74b8');
      grad.addColorStop(0.32, '#8abce6');
      grad.addColorStop(0.48, '#dbeeff');
      grad.addColorStop(0.53, '#f4f9ff');
      grad.addColorStop(0.75, '#d0e4f4');
      grad.addColorStop(1.0, '#9ebad4');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 350, 66, 68, 'rgba(255,255,255,1)', 'rgba(210,236,255,0)');
      this.drawHotSpot(g, 350, 180, 115, 'rgba(242,250,255,0.65)', 'rgba(184,214,238,0)');
    } else if (preset === 'scarif') {
      grad.addColorStop(0.0, '#166ac4');
      grad.addColorStop(0.34, '#5cbcf2');
      grad.addColorStop(0.48, '#c8f2ff');
      grad.addColorStop(0.52, '#e4fbff');
      grad.addColorStop(0.62, '#24c4be');
      grad.addColorStop(0.80, '#128ca6');
      grad.addColorStop(1.0, '#0a4866');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 360, 56, 72, 'rgba(255,252,232,1)', 'rgba(255,230,150,0)');
      this.drawHotSpot(g, 360, 168, 105, 'rgba(120,242,232,0.48)', 'rgba(28,168,184,0)');
    } else if (preset === 'kamino') {
      grad.addColorStop(0.0, '#0a1422');
      grad.addColorStop(0.42, '#22384e');
      grad.addColorStop(0.50, '#466a86');
      grad.addColorStop(0.72, '#143248');
      grad.addColorStop(1.0, '#071420');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 128, 76, 76, 'rgba(195,236,255,0.94)', 'rgba(60,130,190,0)');
      this.drawHotSpot(g, 396, 88, 58, 'rgba(150,210,255,0.75)', 'rgba(40,90,140,0)');
    } else {
      grad.addColorStop(0.0, '#2e6cb8');
      grad.addColorStop(0.44, '#9ec9ea');
      grad.addColorStop(0.50, '#dceaf6');
      grad.addColorStop(0.56, '#b8c4b4');
      grad.addColorStop(1.0, '#48564c');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      this.drawHotSpot(g, 360, 64, 68, 'rgba(255,250,236,1)', 'rgba(255,235,190,0)');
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

  setQuality(pixelRatio: number, allowBloom: boolean) {
    const clamped = Math.max(0.55, Math.min(window.devicePixelRatio || 1, pixelRatio));
    this.allowBloom = allowBloom;
    if (Math.abs(clamped - this.pixelRatio) > 0.03) {
      this.pixelRatio = clamped;
      this.renderer.setPixelRatio(clamped);
      this.composer.setPixelRatio(clamped);
    }
  }

  render() {
    if (this.bloomEnabled && this.allowBloom) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
