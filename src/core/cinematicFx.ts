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
    c.width = 256;
    c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 0, 128);

    if (preset === 'death_star') {
      grad.addColorStop(0.0, '#040507');
      grad.addColorStop(0.45, '#1c2026');
      grad.addColorStop(0.50, '#8d95a0');
      grad.addColorStop(0.70, '#9ba3ae');
      grad.addColorStop(1.0, '#59606a');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 128);
      this.drawHotSpot(g, 196, 32, 32, 'rgba(255,255,255,1)', 'rgba(205,212,220,0)');
      this.drawHotSpot(g, 92, 92, 50, 'rgba(196,202,210,0.45)', 'rgba(130,136,146,0)');
    } else if (preset === 'tatooine') {
      grad.addColorStop(0.0, '#5a8fd0');
      grad.addColorStop(0.42, '#d8cfb8');
      grad.addColorStop(0.50, '#f4dec0');
      grad.addColorStop(0.66, '#c89456');
      grad.addColorStop(1.0, '#7a522e');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 128);
      this.drawHotSpot(g, 174, 30, 34, 'rgba(255,250,232,1)', 'rgba(255,216,140,0)');
      this.drawHotSpot(g, 204, 42, 24, 'rgba(255,214,154,0.88)', 'rgba(255,175,95,0)');
    } else if (preset === 'coruscant') {
      grad.addColorStop(0.0, '#02040a');
      grad.addColorStop(0.45, '#0b162c');
      grad.addColorStop(0.55, '#2e5c8a');
      grad.addColorStop(0.72, '#5c3f1c');
      grad.addColorStop(1.0, '#1a120a');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 128);
      // Bright solar key specular spot & planetary bounce gleam
      this.drawHotSpot(g, 196, 36, 32, 'rgba(255,248,232,1)', 'rgba(130,200,255,0)');
      this.drawHotSpot(g, 82, 86, 46, 'rgba(255,186,96,0.62)', 'rgba(255,160,60,0)');
    } else if (preset === 'hoth') {
      grad.addColorStop(0.0, '#6ba0d4');
      grad.addColorStop(0.46, '#c2dff4');
      grad.addColorStop(0.54, '#eef6ff');
      grad.addColorStop(1.0, '#b8d2e6');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 128);
      this.drawHotSpot(g, 175, 34, 34, 'rgba(255,255,255,1)', 'rgba(210,235,255,0)');
    } else if (preset === 'scarif') {
      grad.addColorStop(0.0, '#1e7ad4');
      grad.addColorStop(0.44, '#88d8ff');
      grad.addColorStop(0.52, '#d8f6ff');
      grad.addColorStop(0.68, '#28b4c8');
      grad.addColorStop(1.0, '#0d5672');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 128);
      this.drawHotSpot(g, 180, 28, 36, 'rgba(255,250,224,1)', 'rgba(255,230,150,0)');
    } else if (preset === 'kamino') {
      grad.addColorStop(0.0, '#0c1828');
      grad.addColorStop(0.45, '#2c445c');
      grad.addColorStop(0.55, '#466882');
      grad.addColorStop(0.75, '#16364c');
      grad.addColorStop(1.0, '#091826');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 128);
      // Electric storm cloud rim highlights
      this.drawHotSpot(g, 64, 38, 36, 'rgba(185,232,255,0.92)', 'rgba(60,130,190,0)');
      this.drawHotSpot(g, 198, 44, 28, 'rgba(150,210,255,0.72)', 'rgba(40,90,140,0)');
    } else {
      grad.addColorStop(0.0, '#3a78c2');
      grad.addColorStop(0.48, '#b8dcf6');
      grad.addColorStop(0.54, '#d2c8b0');
      grad.addColorStop(1.0, '#5a584e');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 128);
      this.drawHotSpot(g, 180, 32, 34, 'rgba(255,248,228,1)', 'rgba(255,235,190,0)');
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
