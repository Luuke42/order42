import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { mulberry32, smoothstep } from '../core/math';
import { FLATTEN_ZONES, SHARDS, SKATEPARK, TEMPLE, TRACK_WIDTH } from './layout';
import { Physics } from './physics';
import { PathSample, Surface, Terrain, WATER_LEVEL } from './terrain';

export interface Shard { mesh: THREE.Mesh; pos: THREE.Vector3; taken: boolean }

export interface WorldBuild {
  shards: Shard[];
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  sky: Sky;
  trackStart: number;
  water: THREE.Mesh;
}

const MAT = {
  concrete: new THREE.MeshStandardMaterial({ color: 0xb9b6ae, roughness: 0.9, side: THREE.DoubleSide }),
  concreteDark: new THREE.MeshStandardMaterial({ color: 0x8d8a83, roughness: 0.9, side: THREE.DoubleSide }),
  concreteTrim: new THREE.MeshStandardMaterial({ color: 0x43464d, roughness: 0.72, side: THREE.DoubleSide }),
  metal: new THREE.MeshStandardMaterial({ color: 0xcfd6dd, roughness: 0.35, metalness: 0.8 }),
  copingMetal: new THREE.MeshStandardMaterial({ color: 0x38d4de, roughness: 0.2, metalness: 0.85 }),
  copingGold: new THREE.MeshStandardMaterial({ color: 0xf5c536, roughness: 0.22, metalness: 0.82 }),
  railRed: new THREE.MeshStandardMaterial({ color: 0xe23b2e, roughness: 0.28, metalness: 0.65 }),
  railYellow: new THREE.MeshStandardMaterial({ color: 0xf4c430, roughness: 0.28, metalness: 0.65 }),
  railTeal: new THREE.MeshStandardMaterial({ color: 0x1eb8ba, roughness: 0.28, metalness: 0.65 }),
  brakeRed: new THREE.MeshStandardMaterial({ color: 0xd82222, roughness: 0.55 }),
  asphalt: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.85 }),
  stone: new THREE.MeshStandardMaterial({ color: 0xa89f8c, roughness: 0.95 }),
  stoneDark: new THREE.MeshStandardMaterial({ color: 0x7c7466, roughness: 0.95 }),
  pad: new THREE.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.7 }),
  stripe: new THREE.MeshStandardMaterial({ color: 0xf3c623, roughness: 0.6 }),
  white: new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 }),
  hangar: new THREE.MeshStandardMaterial({ color: 0x9aa7b3, roughness: 0.6, metalness: 0.3 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x24282e, roughness: 0.8 }),
  rust: new THREE.MeshStandardMaterial({ color: 0x7a4a30, roughness: 0.9 }),
};

export class WorldBuilder {
  constructor(
    private scene: THREE.Scene,
    private phys: Physics,
    private terrain: Terrain,
    private isMobile = false,
  ) {}

  private box(w: number, h: number, d: number, mat: THREE.Material, x: number, yBottom: number, z: number, yaw = 0, opts: { walk?: boolean; collide?: boolean; shadow?: boolean } = {}) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, yBottom + h / 2, z);
    m.rotation.y = yaw;
    m.castShadow = opts.shadow !== false;
    m.receiveShadow = true;
    this.scene.add(m);
    m.updateMatrixWorld(true);
    if (opts.walk !== false) this.phys.walkables.push(m);
    if (opts.collide !== false) this.phys.addOBB(x, z, w / 2, d / 2, yaw, yBottom, yBottom + h);
    return m;
  }

  build(): WorldBuild {
    const scene = this.scene, terrain = this.terrain;
    // ---- environment ----
    const sky = new Sky();
    sky.scale.setScalar(20000);
    const su = sky.material.uniforms;
    su['turbidity'].value = 3; su['rayleigh'].value = 1.2; su['mieCoefficient'].value = 0.004; su['mieDirectionalG'].value = 0.8;
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(50), THREE.MathUtils.degToRad(210));
    su['sunPosition'].value.copy(sunDir);
    scene.add(sky);
    scene.fog = new THREE.Fog(0xbcd3e6, 400, 3200);
    const hemi = new THREE.HemisphereLight(0xd6ecff, 0x7a6a55, 2.0);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.8);
    sun.position.copy(sunDir).multiplyScalar(200);
    sun.castShadow = true;
    const shadowRes = this.isMobile ? 1024 : 2048;
    sun.shadow.mapSize.set(shadowRes, shadowRes);
    const sc = sun.shadow.camera;
    sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 600;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.05;
    scene.add(sun, sun.target);

    scene.add(terrain.buildMesh());
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(40000, 40000).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x1f6a86, roughness: 0.12, metalness: 0.2, transparent: true, opacity: 0.86 }),
    );
    water.position.y = WATER_LEVEL;
    scene.add(water);

    this.buildRoads();
    const trackStart = this.buildCircuit();
    this.buildTown();
    this.buildSkatepark();
    this.buildSkyport();
    this.buildTemple();
    this.buildOutpost();
    this.buildVegetation();
    this.buildClouds();
    const shards = this.buildShards();
    return { shards, sun, hemi, sky, trackStart, water };
  }

  // ---------------------------------------------------------------- roads & circuit
  private buildRoads() {
    const asphalt = new THREE.Color(0.2, 0.2, 0.22), line = new THREE.Color(0.85, 0.85, 0.8);
    for (const rd of this.terrain.roads) {
      const g = Terrain.ribbon(rd.samples, false, rd.width, 0.08, () => asphalt);
      const m = new THREE.Mesh(g, MAT.asphalt);
      m.receiveShadow = true;
      m.material = MAT.asphalt.clone();
      (m.material as THREE.MeshStandardMaterial).polygonOffset = true;
      (m.material as THREE.MeshStandardMaterial).polygonOffsetFactor = -2;
      this.scene.add(m);
      // dashed centre line
      const dash = Terrain.ribbon(rd.samples, false, 0.25, 0.1, (i) => (Math.floor(i / 2) % 2 ? asphalt : line));
      const dm = new THREE.Mesh(dash, m.material);
      this.scene.add(dm);
    }
  }

  private offsetPath(samples: PathSample[], off: number): PathSample[] {
    return samples.map((s) => ({ ...s, x: s.x - s.hz * off, z: s.z + s.hx * off }));
  }

  private buildCircuit(): number {
    const T = this.terrain, y = T.trackY;
    const asphalt = new THREE.Color(0.16, 0.16, 0.18);
    const mat = MAT.asphalt.clone();
    mat.polygonOffset = true; mat.polygonOffsetFactor = -2;
    const track = new THREE.Mesh(Terrain.ribbon(T.track, true, TRACK_WIDTH, 0.06, () => asphalt), mat);
    track.receiveShadow = true;
    this.scene.add(track);
    const red = new THREE.Color(0.85, 0.1, 0.1), white = new THREE.Color(0.95, 0.95, 0.95), grassEdge = new THREE.Color(0.9, 0.9, 0.88);
    for (const side of [-1, 1]) {
      const edge = this.offsetPath(T.track, side * (TRACK_WIDTH / 2 + 0.8));
      const g = Terrain.ribbon(edge, true, 1.6, 0.07, (i) => {
        const curb = Math.abs(T.track[i].curv) > 0.006;
        return curb ? (Math.floor(i / 1) % 2 ? red : white) : grassEdge;
      });
      this.scene.add(new THREE.Mesh(g, mat));
    }
    // start/finish
    let start = 0, best = 1e9;
    T.track.forEach((s, i) => { const d = Math.hypot(s.x - 300, s.z - 60); if (d < best) { best = d; start = i; } });
    const s0 = T.track[start];
    const line = new THREE.Mesh(new THREE.BoxGeometry(TRACK_WIDTH, 0.05, 1.2), MAT.white);
    line.position.set(s0.x, y + 0.09, s0.z);
    line.rotation.y = Math.atan2(s0.hx, s0.hz);
    this.scene.add(line);
    // gantry over the start
    const yaw = Math.atan2(s0.hx, s0.hz);
    const rx = -s0.hz, rz = s0.hx;
    for (const sd of [-1, 1]) this.box(0.6, 7, 0.6, MAT.metal, s0.x + rx * sd * (TRACK_WIDTH / 2 + 2), y, s0.z + rz * sd * (TRACK_WIDTH / 2 + 2), yaw);
    this.box(TRACK_WIDTH + 5, 1.2, 1, MAT.dark, s0.x, y + 6.5, s0.z, yaw, { collide: false });
    this.box(TRACK_WIDTH + 4.4, 0.18, 1.04, MAT.white, s0.x, y + 7.55, s0.z, yaw, { collide: false, walk: false, shadow: false });
    // glowing green/red start/finish gantry light pods (visible from both directions)
    const redLightMat = new THREE.MeshStandardMaterial({ color: 0xff453a, emissive: 0xff1e14, emissiveIntensity: 2.6, roughness: 0.2 });
    const greenLightMat = new THREE.MeshStandardMaterial({ color: 0x3dff74, emissive: 0x12e64c, emissiveIntensity: 2.8, roughness: 0.2 });
    const redHaloMat = new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.22, depthWrite: false });
    const greenHaloMat = new THREE.MeshBasicMaterial({ color: 0x2eff68, transparent: true, opacity: 0.24, depthWrite: false });
    const podLensG = new THREE.SphereGeometry(0.17, 10, 8);
    const podHaloG = new THREE.SphereGeometry(0.42, 8, 6);
    for (let p = -2; p <= 2; p++) {
      const lat = p * 1.55;
      const px = s0.x + rx * lat, pz = s0.z + rz * lat;
      this.box(0.62, 1.32, 1.12, MAT.dark, px, y + 6.22, pz, yaw, { collide: false, walk: false, shadow: false });
      for (const face of [-1, 1]) {
        const lx = px + s0.hx * face * 0.56, lz = pz + s0.hz * face * 0.56;
        const rl = new THREE.Mesh(podLensG, redLightMat);
        rl.position.set(lx, y + 7.16, lz);
        const rh = new THREE.Mesh(podHaloG, redHaloMat);
        rh.position.copy(rl.position);
        const gl = new THREE.Mesh(podLensG, greenLightMat);
        gl.position.set(lx, y + 6.58, lz);
        const gh = new THREE.Mesh(podHaloG, greenHaloMat);
        gh.position.copy(gl.position);
        this.scene.add(rl, rh, gl, gh);
      }
    }
    // red/white distance brake-marker boards on the outside verge approaching major corners
    const tn = T.track.length;
    const cornerPeaks: number[] = [];
    for (let i = 0; i < tn; i++) {
      const ac = Math.abs(T.track[i].curv);
      if (ac < 0.015) continue;
      let isPeak = true;
      for (let d = -10; d <= 10; d++) {
        if (d !== 0 && Math.abs(T.track[(i + d + tn) % tn].curv) > ac) { isPeak = false; break; }
      }
      if (isPeak) cornerPeaks.push(i);
    }
    cornerPeaks.sort((a, b) => Math.abs(T.track[b].curv) - Math.abs(T.track[a].curv));
    const majorCorners: number[] = [];
    for (const idx of cornerPeaks) {
      if (majorCorners.some((c) => Math.min(Math.abs(idx - c), tn - Math.abs(idx - c)) < 32)) continue;
      majorCorners.push(idx);
    }
    const postG = new THREE.BoxGeometry(0.08, 0.55, 0.08);
    const frameG = new THREE.BoxGeometry(1.52, 0.92, 0.08);
    const faceG = new THREE.BoxGeometry(1.36, 0.76, 0.1);
    const barG = new THREE.BoxGeometry(0.2, 0.68, 0.12);
    for (const apex of majorCorners) {
      const peakCurv = T.track[apex].curv;
      const outSide = peakCurv >= 0 ? -1 : 1; // outside of the corner entry
      let turnIn = apex;
      for (let back = 1; back <= 12; back++) {
        const ci = (apex - back + tn) % tn;
        if (Math.abs(T.track[ci].curv) > 0.009 && Math.sign(T.track[ci].curv) === Math.sign(peakCurv)) turnIn = ci;
        else break;
      }
      for (const [stepBack, bars] of [[9, 1], [18, 2], [27, 3]] as const) {
        const si = (turnIn - stepBack + tn) % tn;
        const sm = T.track[si];
        if (Math.abs(sm.curv) > 0.016) continue;
        if (Math.hypot(sm.x - s0.x, sm.z - s0.z) < 14) continue;
        const lat = outSide * (TRACK_WIDTH / 2 + 2.9);
        const bx = sm.x + (-sm.hz) * lat, bz = sm.z + sm.hx * lat;
        let clear = true;
        for (let q = 0; q < tn; q += 2) {
          if (Math.hypot(T.track[q].x - bx, T.track[q].z - bz) < TRACK_WIDTH / 2 + 2.1) { clear = false; break; }
        }
        if (!clear) continue;
        const grp = new THREE.Group();
        grp.position.set(bx, y, bz);
        grp.rotation.y = Math.atan2(sm.hx, sm.hz);
        for (const sx of [-0.48, 0.48]) {
          const st = new THREE.Mesh(postG, MAT.dark);
          st.position.set(sx, 0.275, 0);
          grp.add(st);
        }
        const fr = new THREE.Mesh(frameG, MAT.brakeRed);
        fr.position.y = 0.88;
        const fc = new THREE.Mesh(faceG, MAT.white);
        fc.position.y = 0.88;
        grp.add(fr, fc);
        for (let b = 0; b < bars; b++) {
          const br = new THREE.Mesh(barG, MAT.brakeRed);
          br.position.set((b - (bars - 1) / 2) * 0.36, 0.88, 0);
          br.rotation.z = -0.22;
          grp.add(br);
        }
        this.scene.add(grp);
      }
    }
    // grandstands west of the main straight, pit building east
    for (let k = 0; k < 4; k++) this.box(6, 2 + k * 2, 110, MAT.concreteDark, 274 - k * 6, y, -40, 0);
    this.box(14, 6, 90, MAT.hangar, 335, y, -40, 0);
    return start;
  }

  // ---------------------------------------------------------------- town
  private buildTown() {
    const rnd = mulberry32(1234);
    const base = this.terrain.zoneHeight['town'];
    const tex = this.windowTexture();
    const town = FLATTEN_ZONES.find((z) => z.id === 'town')!;
    const placed: { x: number; z: number; r: number }[] = [];
    const colors = [0xe9dcc3, 0xd7a87e, 0xc9d3d9, 0xf1efe6, 0xb7c7a3, 0xe0b9a8];
    let tries = 0;
    while (placed.length < 30 && tries++ < 800) {
      const w = 10 + rnd() * 14, d = 10 + rnd() * 12, h = 6 + rnd() * 18;
      const x = town.cx + (rnd() * 2 - 1) * (town.hx! - 12);
      const z = town.cz + (rnd() * 2 - 1) * (town.hz! - 10);
      const r = Math.hypot(w, d) / 2;
      if (Math.abs(z - 380) < 10 + r) continue; // road
      if (Math.abs(x - SKATEPARK.x) < SKATEPARK.w / 2 + r + 6 && Math.abs(z - SKATEPARK.z) < SKATEPARK.d / 2 + r + 6) continue;
      if (Math.hypot(x - 0, z - 320) < 34 + r) continue; // plaza
      if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + r + 5)) continue;
      placed.push({ x, z, r });
      const mat = new THREE.MeshStandardMaterial({ color: colors[Math.floor(rnd() * colors.length)], map: tex.clone(), roughness: 0.85 });
      mat.map!.needsUpdate = true;
      mat.map!.repeat.set(Math.max(1, Math.round(w / 4)), Math.max(1, Math.round(h / 3.5)));
      this.box(w, h, d, mat, x, base, z, 0);
      this.box(w * 0.9, 0.5, d * 0.9, MAT.concreteDark, x, base + h, z, 0, { collide: false });
    }
    // plaza: fountain + benches
    const fountain = new THREE.Mesh(new THREE.CylinderGeometry(6, 6.5, 0.8, 32), MAT.concrete);
    fountain.position.set(0, base + 0.4, 320);
    this.scene.add(fountain);
    this.phys.walkables.push(fountain); fountain.updateMatrixWorld();
    const pool = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 5.4, 0.1, 32), new THREE.MeshStandardMaterial({ color: 0x3b8fb0, roughness: 0.1 }));
    pool.position.set(0, base + 0.76, 320);
    this.scene.add(pool);
    const statue = this.box(1.2, 3.5, 1.2, MAT.stone, 0, base + 0.8, 320);
    statue.castShadow = true;
    this.phys.addOBB(0, 320, 6, 6, 0, base, base + 0.8);
    // fountain water jet & pool ripples
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.68, 0.24, 16), MAT.stoneDark);
    nozzle.position.set(0, base + 4.42, 320);
    this.scene.add(nozzle);
    const jetCoreMat = new THREE.MeshStandardMaterial({
      color: 0xe8fbff,
      emissive: 0x6fd4f5,
      emissiveIntensity: 0.48,
      roughness: 0.15,
      transparent: true,
      opacity: 0.66,
      depthWrite: false,
    });
    const sprayMat = new THREE.MeshBasicMaterial({
      color: 0xd9f6ff,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const jetGrp = new THREE.Group();
    jetGrp.position.set(0, base + 4.5, 320);
    const plume = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.22, 1.85, 12), jetCoreMat);
    plume.position.y = 0.92;
    const crest = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8).scale(1, 1.35, 1), jetCoreMat);
    crest.position.y = 1.82;
    const bellTop = new THREE.Mesh(new THREE.ConeGeometry(1.45, 2.2, 20, 1, true), sprayMat);
    bellTop.position.y = 0.65;
    const bellDrop = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 2.15, 3.1, 20, 1, true), sprayMat);
    bellDrop.position.y = -2.0;
    plume.onBeforeRender = () => {
      const t = performance.now() * 0.001;
      jetGrp.scale.y = 1 + Math.sin(t * 6.5) * 0.045;
      jetGrp.rotation.y = t * 0.6;
    };
    jetGrp.add(plume, crest, bellTop, bellDrop);
    this.scene.add(jetGrp);
    const foamMat = new THREE.MeshBasicMaterial({ color: 0xe2f8ff, transparent: true, opacity: 0.34, depthWrite: false });
    for (const [r0, r1] of [[1.95, 2.35], [3.35, 3.58]] as const) {
      const rip = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 28).rotateX(-Math.PI / 2), foamMat);
      rip.position.set(0, base + 0.825, 320);
      this.scene.add(rip);
    }
    // street lamps along the coastal road with warm glowing lanterns
    const collarG = new THREE.BoxGeometry(0.4, 0.1, 0.4);
    const lanternGlassG = new THREE.CylinderGeometry(0.25, 0.19, 0.52, 6);
    const lanternCapG = new THREE.ConeGeometry(0.36, 0.26, 6);
    const lanternHaloG = new THREE.SphereGeometry(0.95, 10, 8);
    const lanternMat = new THREE.MeshStandardMaterial({ color: 0xffebb5, emissive: 0xffa630, emissiveIntensity: 2.3, roughness: 0.2 });
    const lanternHaloMat = new THREE.MeshBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0.16, depthWrite: false });
    for (let x = -160; x <= 220; x += 30) {
      for (const zz of [372, 388]) {
        this.box(0.25, 6, 0.25, MAT.dark, x, base, zz, 0, { walk: false });
        const collar = new THREE.Mesh(collarG, MAT.dark);
        collar.position.set(x, base + 6.05, zz);
        const glass = new THREE.Mesh(lanternGlassG, lanternMat);
        glass.position.set(x, base + 6.36, zz);
        const cap = new THREE.Mesh(lanternCapG, MAT.dark);
        cap.position.set(x, base + 6.74, zz);
        const halo = new THREE.Mesh(lanternHaloG, lanternHaloMat);
        halo.position.set(x, base + 6.36, zz);
        this.scene.add(collar, glass, cap, halo);
      }
    }
  }

  private windowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#5b6b7a';
    g.fillRect(12, 14, 40, 30);
    g.fillStyle = '#8aa2b6';
    g.fillRect(14, 16, 17, 26); g.fillRect(33, 16, 17, 26);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  // ---------------------------------------------------------------- skatepark
  private quarterPipe(R: number, maxDeg: number, width: number, deck: number) {
    const steps = 18, maxA = THREE.MathUtils.degToRad(maxDeg);
    const prof: [number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * maxA;
      prof.push([R * Math.sin(a), R * (1 - Math.cos(a))]);
    }
    const [lipX, H] = prof[steps];
    const endX = lipX + deck;
    // curved riding surface
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const [x, y] = prof[i];
      pos.push(x, y, -width / 2, x, y, width / 2);
    }
    for (let i = 0; i < steps; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    const curve = new THREE.BufferGeometry();
    curve.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    curve.setIndex(idx);
    curve.computeVertexNormals();
    // deck top
    const deckG = new THREE.BoxGeometry(deck, 0.1, width).translate(lipX + deck / 2, H - 0.05, 0);
    // sides + back (flat shading)
    const side: number[] = [];
    for (const zz of [-width / 2, width / 2]) {
      for (let i = 0; i < steps; i++) {
        side.push(endX, 0, zz, prof[i][0], prof[i][1], zz, prof[i + 1][0], prof[i + 1][1], zz);
      }
      side.push(endX, 0, zz, lipX, H, zz, endX, H, zz);
      side.push(endX, 0, zz, 0, 0, zz, prof[0][0], prof[0][1], zz);
    }
    side.push(endX, 0, -width / 2, endX, H, -width / 2, endX, H, width / 2, endX, 0, -width / 2, endX, H, width / 2, endX, 0, width / 2);
    const sideG = new THREE.BufferGeometry();
    sideG.setAttribute('position', new THREE.Float32BufferAttribute(side, 3));
    sideG.computeVertexNormals();
    return { curve, deckG, sideG, lipX, H, endX };
  }

  private placeQP(x: number, y: number, z: number, yaw: number, R: number, width: number, deck: number, copingMat: THREE.Material = MAT.copingMetal) {
    const qp = this.quarterPipe(R, 80, width, deck);
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.rotation.y = yaw;
    const cm = new THREE.Mesh(qp.curve, MAT.concrete);
    const dm = new THREE.Mesh(qp.deckG, MAT.concreteDark);
    const sm = new THREE.Mesh(qp.sideG, MAT.concreteDark);
    // bright metallic painted coping bar + flush dark concrete coping trim
    const copingBar = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, width + 0.08, 12).rotateX(Math.PI / 2), copingMat);
    copingBar.position.set(qp.lipX, qp.H, 0);
    const lipTrim = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.104, width + 0.02), MAT.concreteTrim);
    lipTrim.position.set(qp.lipX + 0.18, qp.H - 0.049, 0);
    const backTrim = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.104, width + 0.02), MAT.concreteTrim);
    backTrim.position.set(qp.endX - 0.1, qp.H - 0.049, 0);
    for (const m of [cm, dm, sm, copingBar, lipTrim, backTrim]) { m.castShadow = true; m.receiveShadow = true; grp.add(m); }
    this.scene.add(grp);
    grp.updateMatrixWorld(true);
    this.phys.walkables.push(cm, dm);
    // local +X is the riding direction into the ramp: local (lx,lz) -> world
    const toW = (lx: number, lz: number) => new THREE.Vector3(x + lx * Math.cos(yaw) + lz * Math.sin(yaw), 0, z - lx * Math.sin(yaw) + lz * Math.cos(yaw));
    const c = toW((qp.lipX + 0.35 + qp.endX) / 2, 0);
    this.phys.addOBB(c.x, c.z, (qp.endX - qp.lipX - 0.35) / 2, width / 2, yaw, y, y + qp.H);
    // coping rail
    const a = toW(qp.lipX, -width / 2), b = toW(qp.lipX, width / 2);
    a.y = b.y = y + qp.H;
    this.addRail(a, b, 'Coping', 0.05, false);
    return qp;
  }

  private wedge(len: number, h: number, width: number) {
    // ramp rising along +X from (0,0) to (len,h)
    const v = [
      0, 0, -width / 2, len, h, -width / 2, len, h, width / 2,
      0, 0, -width / 2, len, h, width / 2, 0, 0, width / 2,
      len, 0, -width / 2, len, h, -width / 2, len, h, width / 2,
      len, 0, -width / 2, len, h, width / 2, len, 0, width / 2,
      0, 0, -width / 2, len, 0, -width / 2, len, h, -width / 2,
      0, 0, width / 2, len, h, width / 2, len, 0, width / 2,
    ];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals();
    return g;
  }

  private placeWedge(x: number, y: number, z: number, yaw: number, len: number, h: number, width: number) {
    const m = new THREE.Mesh(this.wedge(len, h, width), MAT.concrete);
    m.position.set(x, y, z);
    m.rotation.y = yaw;
    m.castShadow = m.receiveShadow = true;
    this.scene.add(m);
    m.updateMatrixWorld(true);
    this.phys.walkables.push(m);
    // collider on the tall back end only
    const lx = len - 0.3;
    this.phys.addOBB(x + lx * Math.cos(yaw), z - lx * Math.sin(yaw), 0.3, width / 2, yaw, y, y + h);
  }

  addRail(a: THREE.Vector3, b: THREE.Vector3, name: string, radius = 0.04, visual = true, mat: THREE.Material = MAT.metal) {
    this.phys.rails.push({ a: a.clone(), b: b.clone(), name });
    if (!visual) return;
    const len = a.distanceTo(b);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 10), mat);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    m.castShadow = true;
    this.scene.add(m);
    // posts + mounting base plates
    for (const t of [0.1, 0.9]) {
      const p = a.clone().lerp(b, t);
      const ground = this.terrain.heightAt(p.x, p.z);
      const ph = p.y - ground;
      if (ph > 0.05) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, ph, 8), mat);
        post.position.set(p.x, ground + ph / 2, p.z);
        post.castShadow = true;
        const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.025, 8), MAT.concreteTrim);
        plate.position.set(p.x, ground + 0.015, p.z);
        this.scene.add(post, plate);
      }
    }
  }

  private plazaLine(w: number, d: number, x: number, y: number, z: number, yaw: number, mat: THREE.Material) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat);
    m.position.set(x, y, z);
    m.rotation.y = yaw;
    m.receiveShadow = true;
    this.scene.add(m);
  }

  private plazaArrow(x: number, y: number, z: number, yaw: number, mat: THREE.Material, scale = 1) {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.rotation.y = yaw;
    grp.scale.setScalar(scale);
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.22).rotateX(-Math.PI / 2), mat);
    shaft.position.x = -0.35;
    shaft.receiveShadow = true;
    grp.add(shaft);
    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.22).rotateX(-Math.PI / 2), mat);
      wing.position.set(0.55, 0, s * 0.34);
      wing.rotation.y = s * 0.72;
      wing.receiveShadow = true;
      grp.add(wing);
    }
    this.scene.add(grp);
  }

  private buildSkatepark() {
    const y = this.terrain.zoneHeight['town'];
    const { x: cx, z: cz, w, d } = SKATEPARK;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), new THREE.MeshStandardMaterial({ color: 0xc9c5bc, roughness: 0.75 }));
    pad.position.set(cx, y + 0.0, cz);
    pad.receiveShadow = true;
    this.scene.add(pad);

    // subtle Skate-3 plaza court lines, emblem & directional flow arrows on the pad
    const mkPaint = (color: number) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.82, polygonOffset: true, polygonOffsetFactor: -2 });
      return m;
    };
    const paintCream = mkPaint(0xe4dfd2);
    const paintTeal = mkPaint(0x52a9ab);
    const paintGold = mkPaint(0xd8b455);
    const paintRed = mkPaint(0xcf6355);
    const py = y + 0.025;
    // inner court border lines
    this.plazaLine(w - 7, 0.16, cx, py, cz - (d / 2 - 3.5), 0, paintCream);
    this.plazaLine(w - 7, 0.16, cx, py, cz + (d / 2 - 3.5), 0, paintCream);
    this.plazaLine(0.16, d - 7, cx - (w / 2 - 3.5), py, cz, 0, paintCream);
    this.plazaLine(0.16, d - 7, cx + (w / 2 - 3.5), py, cz, 0, paintCream);
    // center plaza ring emblem
    const emblemOuter = new THREE.Mesh(new THREE.RingGeometry(4.4, 4.68, 40).rotateX(-Math.PI / 2), paintTeal);
    emblemOuter.position.set(cx - 4, py, cz + 2);
    emblemOuter.receiveShadow = true;
    const emblemInner = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.38, 32).rotateX(-Math.PI / 2), paintGold);
    emblemInner.position.set(cx - 4, py, cz + 2);
    emblemInner.receiveShadow = true;
    this.scene.add(emblemOuter, emblemInner);
    // flow lane stripes & arrows for key lines (kicker->funbox->big QP, halfpipe, street stair-set)
    for (const zz of [cz + 13.2, cz + 20.8]) this.plazaLine(62, 0.12, cx + 4, py, zz, 0, paintCream);
    this.plazaArrow(cx - 36, py + 0.001, cz + 15, 0, paintGold, 1.0);
    this.plazaArrow(cx - 12, py + 0.001, cz + 18, 0, paintRed, 1.0);
    this.plazaArrow(cx + 26, py + 0.001, cz + 15, 0, paintGold, 1.1);
    this.plazaArrow(cx - 1.4, py + 0.001, cz - 20, Math.PI, paintTeal, 0.85);
    this.plazaArrow(cx + 1.4, py + 0.001, cz - 20, 0, paintTeal, 0.85);
    for (const zz of [cz - 25.4, cz - 18.6]) this.plazaLine(24, 0.12, cx + 25, py, zz, 0, paintTeal);
    this.plazaArrow(cx + 12, py + 0.001, cz - 22, 0, paintRed, 0.95);
    this.plazaArrow(cx + 35, py + 0.001, cz - 22, 0, paintRed, 0.95);

    // concrete perimeter curb & spectator bench border (with wide open entrances on all 4 sides)
    const curbH = 0.22, curbW = 0.75;
    for (const sz of [-1, 1]) {
      for (const sx of [-1, 1]) {
        const segLen = 36;
        const bx = cx + sx * (w / 2 - 0.8 - segLen / 2);
        const bz = cz + sz * (d / 2 - 0.8);
        this.box(segLen, curbH, curbW, MAT.concrete, bx, y, bz, 0);
        this.box(segLen + 0.04, 0.05, curbW + 0.04, MAT.concreteTrim, bx, y + curbH - 0.045, bz, 0, { collide: false, walk: false });
      }
    }
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const segLen = 28;
        const bx = cx + sx * (w / 2 - 0.8);
        const bz = cz + sz * (d / 2 - 1.2 - segLen / 2);
        this.box(curbW, curbH, segLen, MAT.concrete, bx, y, bz, 0);
        this.box(curbW + 0.04, 0.05, segLen + 0.04, MAT.concreteTrim, bx, y + curbH - 0.045, bz, 0, { collide: false, walk: false });
      }
    }
    const benchSpots: [number, number, number][] = [
      [cx - 32, cz - 37.2, 0],
      [cx + 32, cz - 37.2, 0],
      [cx - 32, cz + 37.2, 0],
      [cx + 32, cz + 37.2, 0],
      [cx - 47.2, cz - 24, Math.PI / 2],
      [cx - 47.2, cz + 24, Math.PI / 2],
    ];
    for (const [bx, bz, byaw] of benchSpots) {
      const bLen = 4.6;
      this.box(bLen, 0.44, 0.78, MAT.concrete, bx, y, bz, byaw);
      this.box(bLen + 0.08, 0.08, 0.84, MAT.concreteTrim, bx, y + 0.37, bz, byaw, { collide: false, walk: false });
      const dx = Math.cos(byaw) * (bLen / 2), dz = -Math.sin(byaw) * (bLen / 2);
      const ox = Math.sin(byaw) * 0.39, oz = Math.cos(byaw) * 0.39;
      for (const s of [-1, 1]) {
        this.addRail(new THREE.Vector3(bx - dx + ox * s, y + 0.44, bz - dz + oz * s), new THREE.Vector3(bx + dx + ox * s, y + 0.44, bz + dz + oz * s), 'Bench', 0.03, false);
      }
    }

    // mini halfpipe (two quarter pipes facing each other along x), at the north part of the park
    const hz = cz - 20, flat = 4;
    this.placeQP(cx - flat, y, hz, Math.PI, 3.4, 12, 2.5, MAT.copingMetal);   // rises towards -x
    this.placeQP(cx + flat, y, hz, 0, 3.4, 12, 2.5, MAT.copingMetal);         // rises towards +x
    // big single quarter pipe on the east edge (rises toward +x)
    this.placeQP(cx + 40, y, cz + 15, 0, 4.2, 14, 2.5, MAT.copingGold);
    // kicker ramp
    this.placeWedge(cx - 30, y, cz + 15, 0, 3.2, 1.1, 3);
    // funbox with dark concrete coping trim & painted red rail
    this.placeWedge(cx - 2, y, cz + 18, 0, 3, 0.8, 4);
    this.box(4, 0.8, 4, MAT.concreteDark, cx + 3, y, cz + 18, 0);
    for (const s of [-1, 1]) {
      this.box(4.04, 0.08, 0.22, MAT.concreteTrim, cx + 3, y + 0.725, cz + 18 + s * 1.9, 0, { collide: false, walk: false });
    }
    this.placeWedge(cx + 8, y, cz + 18, Math.PI, 3, 0.8, 4);
    this.addRail(new THREE.Vector3(cx - 1, y + 0.8 + 0.35, cz + 18), new THREE.Vector3(cx + 7, y + 0.8 + 0.35, cz + 18), 'Rail', 0.045, true, MAT.railRed);
    // ledges with dark concrete coping trim
    for (const [lx, lz, len, yaw] of [[cx - 25, cz - 10, 7, 0], [cx + 18, cz + 32, 9, 0.3]] as [number, number, number, number][]) {
      this.box(len, 0.45, 0.9, MAT.concrete, lx, y, lz, yaw);
      this.box(len + 0.05, 0.075, 0.95, MAT.concreteTrim, lx, y + 0.38, lz, yaw, { collide: false, walk: false });
      const dx = Math.cos(yaw) * len / 2, dz = -Math.sin(yaw) * len / 2;
      const ox = Math.sin(yaw) * 0.45, oz = Math.cos(yaw) * 0.45;
      for (const s of [-1, 1]) {
        this.addRail(new THREE.Vector3(lx - dx + ox * s, y + 0.45, lz - dz + oz * s), new THREE.Vector3(lx + dx + ox * s, y + 0.45, lz + dz + oz * s), 'Ledge', 0.03, false);
      }
    }
    // colorful painted flat bars (yellow & teal)
    this.addRail(new THREE.Vector3(cx - 20, y + 0.4, cz + 30), new THREE.Vector3(cx - 8, y + 0.4, cz + 30), 'Flat bar', 0.042, true, MAT.railYellow);
    this.addRail(new THREE.Vector3(cx - 38, y + 0.5, cz - 25), new THREE.Vector3(cx - 38, y + 0.5, cz - 8), 'Flat bar', 0.042, true, MAT.railTeal);
    // manual pad with dark concrete edge coping trim
    this.box(5, 0.25, 2.5, MAT.concrete, cx + 20, y, cz - 2, 0);
    this.box(5.06, 0.055, 2.56, MAT.concreteTrim, cx + 20, y + 0.2, cz - 2, 0, { collide: false, walk: false });

    // smooth street stair-set with roll-up approach bank, hubbas & painted down-rail (NE plaza quadrant)
    const sz = cz - 22, stW = 5.4, stH = 1.0;
    const bankX0 = cx + 15.5, bankLen = 4.0;
    const deckLen = 5.2, deckX0 = bankX0 + bankLen, stairX0 = deckX0 + deckLen;
    const steps = 7, stairLen = 4.9, stairEnd = stairX0 + stairLen;
    // west roll-up approach bank (walkable, no vertical snag OBB)
    const bankM = new THREE.Mesh(this.wedge(bankLen, stH, stW), MAT.concrete);
    bankM.position.set(bankX0, y, sz);
    bankM.castShadow = bankM.receiveShadow = true;
    this.scene.add(bankM);
    bankM.updateMatrixWorld(true);
    this.phys.walkables.push(bankM);
    // raised top terrace deck (inset OBB so rolling up/down either side never snags)
    this.box(deckLen, stH, stW, MAT.concrete, deckX0 + deckLen / 2, y, sz, 0, { collide: false });
    this.phys.addOBB(deckX0 + deckLen / 2, sz, deckLen / 2 - 0.25, stW / 2, 0, y, y + stH);
    for (const s of [-1, 1]) {
      this.box(deckLen + 0.04, 0.08, 0.24, MAT.concreteTrim, deckX0 + deckLen / 2, y + stH - 0.075, sz + s * (stW / 2 - 0.1), 0, { collide: false, walk: false });
    }
    // 7 visual concrete street steps + dark concrete step nosing trim
    for (let k = 1; k < steps; k++) {
      const run = (k / steps) * stairLen;
      const sh = ((steps - k) / steps) * stH;
      this.box(run, sh, stW, MAT.concrete, stairX0 + run / 2, y, sz, 0, { walk: false, collide: false });
      this.box(0.1, 0.045, stW + 0.01, MAT.concreteTrim, stairX0 + run - 0.045, y + sh - 0.04, sz, 0, { walk: false, collide: false, shadow: false });
    }
    // invisible raycast-enabled smooth walkable slope flush across every step nose
    const stairWalkMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false, side: THREE.DoubleSide });
    const stairWalk = new THREE.Mesh(this.wedge(stairLen, stH, stW), stairWalkMat);
    stairWalk.position.set(stairEnd, y, sz);
    stairWalk.rotation.y = Math.PI;
    this.scene.add(stairWalk);
    stairWalk.updateMatrixWorld(true);
    this.phys.walkables.push(stairWalk);
    // slanted side hubba walls with dark concrete coping & grindable hubba edges
    const hubbaSlope = Math.atan2(stH, stairLen);
    const hubbaHyp = Math.hypot(stairLen, stH);
    for (const s of [-1, 1]) {
      const hzPos = sz + s * (stW / 2 + 0.22);
      const hubba = new THREE.Mesh(new THREE.BoxGeometry(hubbaHyp, 0.28, 0.42), MAT.concreteDark);
      hubba.position.set(stairX0 + stairLen / 2, y + stH / 2 + 0.1, hzPos);
      hubba.rotation.z = -hubbaSlope;
      hubba.castShadow = hubba.receiveShadow = true;
      const hubbaCap = new THREE.Mesh(new THREE.BoxGeometry(hubbaHyp + 0.04, 0.065, 0.46), MAT.concreteTrim);
      hubbaCap.position.set(stairX0 + stairLen / 2, y + stH / 2 + 0.22, hzPos);
      hubbaCap.rotation.z = -hubbaSlope;
      hubbaCap.castShadow = true;
      this.scene.add(hubba, hubbaCap);
      this.addRail(
        new THREE.Vector3(stairX0, y + stH + 0.25, hzPos - s * 0.18),
        new THREE.Vector3(stairEnd, y + 0.25, hzPos - s * 0.18),
        'Hubba',
        0.03,
        false,
      );
    }
    // grindable painted handrail down the center of the street stair-set
    this.addRail(
      new THREE.Vector3(stairX0 - 0.45, y + stH + 0.42, sz),
      new THREE.Vector3(stairEnd + 0.2, y + 0.36, sz),
      'Down rail',
      0.045,
      true,
      MAT.railRed,
    );
  }

  // ---------------------------------------------------------------- skyport
  private buildSkyport() {
    const y = this.terrain.zoneHeight['skyport'];
    const cx = -480, cz = 300;
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 0.3, 48), MAT.pad);
    pad.position.set(cx, y + 0.15, cz);
    pad.receiveShadow = true;
    this.scene.add(pad); pad.updateMatrixWorld(); this.phys.walkables.push(pad);
    const ring = new THREE.Mesh(new THREE.RingGeometry(12, 13, 48).rotateX(-Math.PI / 2), MAT.stripe);
    ring.position.set(cx, y + 0.32, cz);
    this.scene.add(ring);
    // pulsing/emissive cyan guide lights around the main landing pad ring
    const guideHousingG = new THREE.CylinderGeometry(0.32, 0.44, 0.08, 10);
    const guideLensG = new THREE.CylinderGeometry(0.22, 0.26, 0.05, 10);
    const guideHaloG = new THREE.SphereGeometry(0.75, 10, 8);
    const cyanMatA = new THREE.MeshStandardMaterial({ color: 0x7df9ff, emissive: 0x00d8ff, emissiveIntensity: 2.6, roughness: 0.15 });
    const cyanMatB = new THREE.MeshStandardMaterial({ color: 0x7df9ff, emissive: 0x00d8ff, emissiveIntensity: 1.8, roughness: 0.15 });
    const cyanHaloA = new THREE.MeshBasicMaterial({ color: 0x3ef0ff, transparent: true, opacity: 0.22, depthWrite: false });
    const cyanHaloB = new THREE.MeshBasicMaterial({ color: 0x3ef0ff, transparent: true, opacity: 0.14, depthWrite: false });
    let driverHooked = false;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const gx = cx + Math.cos(a) * 16.6, gz = cz + Math.sin(a) * 16.6;
      const even = i % 2 === 0;
      const hs = new THREE.Mesh(guideHousingG, MAT.dark);
      hs.position.set(gx, y + 0.34, gz);
      const ln = new THREE.Mesh(guideLensG, even ? cyanMatA : cyanMatB);
      ln.position.set(gx, y + 0.385, gz);
      const hl = new THREE.Mesh(guideHaloG, even ? cyanHaloA : cyanHaloB);
      hl.position.set(gx, y + 0.42, gz);
      if (!driverHooked) {
        driverHooked = true;
        ln.onBeforeRender = () => {
          const t = performance.now() * 0.0036;
          const pA = 0.5 + 0.5 * Math.sin(t);
          const pB = 0.5 + 0.5 * Math.sin(t + Math.PI);
          cyanMatA.emissiveIntensity = 1.5 + pA * 2.0;
          cyanHaloA.opacity = 0.11 + pA * 0.17;
          cyanMatB.emissiveIntensity = 1.5 + pB * 2.0;
          cyanHaloB.opacity = 0.11 + pB * 0.17;
        };
      }
      this.scene.add(hs, ln, hl);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const pip = new THREE.Mesh(guideLensG, i % 2 === 0 ? cyanMatA : cyanMatB);
      pip.position.set(cx + Math.cos(a) * 12.5, y + 0.33, cz + Math.sin(a) * 12.5);
      this.scene.add(pip);
    }
    for (const [px, pz] of [[-410, 360], [-560, 360]]) {
      const p2 = pad.clone(); p2.position.set(px, y + 0.15, pz); this.scene.add(p2); p2.updateMatrixWorld(); this.phys.walkables.push(p2);
    }
    // hangar
    this.box(46, 16, 34, MAT.hangar, -555, y, 220, 0.3);
    this.box(30, 12, 0.5, MAT.dark, -547, y, 237.5, 0.3, { collide: false, walk: false });
    // control tower + illuminated rooftop beacon
    this.box(5, 26, 5, MAT.concrete, -405, y, 215, 0);
    this.box(10, 5, 10, new THREE.MeshStandardMaterial({ color: 0x5c7c96, roughness: 0.2, metalness: 0.6 }), -405, y + 26, 215, Math.PI / 4);
    this.box(3.2, 0.6, 3.2, MAT.dark, -405, y + 31, 215, Math.PI / 4, { collide: false, walk: false });
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.28, 4.8, 8), MAT.metal);
    mast.position.set(-405, y + 34.0, 215);
    const beaconMat = new THREE.MeshStandardMaterial({ color: 0xc8ffff, emissive: 0x00e5ff, emissiveIntensity: 3.4, roughness: 0.1 });
    const beaconInnerMat = new THREE.MeshBasicMaterial({ color: 0x5ff4ff, transparent: true, opacity: 0.32, depthWrite: false });
    const beaconOuterMat = new THREE.MeshBasicMaterial({ color: 0x1fd8ff, transparent: true, opacity: 0.14, depthWrite: false });
    const beaconCore = new THREE.Mesh(new THREE.SphereGeometry(0.62, 14, 10), beaconMat);
    beaconCore.position.set(-405, y + 36.7, 215);
    const beaconInner = new THREE.Mesh(new THREE.SphereGeometry(1.45, 12, 8), beaconInnerMat);
    beaconInner.position.copy(beaconCore.position);
    const beaconOuter = new THREE.Mesh(new THREE.SphereGeometry(3.2, 12, 8), beaconOuterMat);
    beaconOuter.position.copy(beaconCore.position);
    beaconCore.onBeforeRender = () => {
      const s = 0.5 + 0.5 * Math.sin(performance.now() * 0.0045);
      beaconMat.emissiveIntensity = 2.2 + s * 2.4;
      beaconInnerMat.opacity = 0.2 + s * 0.2;
      beaconOuterMat.opacity = 0.08 + s * 0.11;
    };
    this.scene.add(mast, beaconCore, beaconInner, beaconOuter);
    // fuel tanks & crates
    for (let i = 0; i < 4; i++) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 9, 20), MAT.white);
      t.position.set(-380 + i * 10, y + 4.5, 380);
      t.castShadow = true;
      this.scene.add(t);
      this.phys.addOBB(-380 + i * 10, 380, 3.6, 3.6, 0, y, y + 9);
    }
    const rnd = mulberry32(77);
    for (let i = 0; i < 14; i++) {
      const s = 1.5 + rnd() * 1.5;
      this.box(s, s, s, MAT.rust, -520 + rnd() * 40, y, 330 + rnd() * 30, rnd() * 3);
    }
  }

  // ---------------------------------------------------------------- temple
  private buildTemple() {
    const { x, z } = TEMPLE;
    const y = this.terrain.zoneHeight['temple'];
    const tiers = [[26, 3], [19, 3], [12, 3]] as const;
    let yb = y;
    for (const [s, h] of tiers) { this.box(s, h, s, MAT.stone, x, yb, z); yb += h; }
    this.box(5, 3.2, 5, MAT.stoneDark, x, yb, z);
    // grand stair (ramp) on the south face
    const rampLen = 22, rampTop = 9;
    const g = this.wedge(rampLen, rampTop, 4.5);
    const ramp = new THREE.Mesh(g, MAT.stoneDark);
    ramp.position.set(x, y, z + 6 + rampLen);
    ramp.rotation.y = Math.PI / 2; // local +X -> world -Z (towards the temple)
    ramp.castShadow = ramp.receiveShadow = true;
    this.scene.add(ramp); ramp.updateMatrixWorld(); this.phys.walkables.push(ramp);
    // pillar ring
    const rnd = mulberry32(99);
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const px = x + Math.cos(a) * 42, pz = z + Math.sin(a) * 42;
      if (Math.abs(Math.cos(a) * 42) < 6 && Math.sin(a) > 0) continue; // gap at the south entrance
      const broken = rnd() < 0.35;
      this.box(1.8, broken ? 1.5 + rnd() * 3 : 8, 1.8, MAT.stone, px, y, pz, a);
      if (!broken && i % 2 === 0) {
        const a2 = ((i + 1) / 18) * Math.PI * 2;
        const mx = x + Math.cos((a + a2) / 2) * 42, mz = z + Math.sin((a + a2) / 2) * 42;
        this.box(16, 1.2, 1.6, MAT.stoneDark, mx, y + 8, mz, -(a + a2) / 2 + Math.PI / 2, { collide: false });
      }
    }
    // broken walls & rubble
    for (let i = 0; i < 12; i++) {
      const a = rnd() * Math.PI * 2, r = 55 + rnd() * 25;
      this.box(4 + rnd() * 8, 1 + rnd() * 3, 1.2, MAT.stoneDark, x + Math.cos(a) * r, y - 0.5, z + Math.sin(a) * r, rnd() * 3);
    }
    // warm glowing energy braziers flanking the south entrance stairs
    const bowlG = new THREE.CylinderGeometry(0.68, 0.42, 0.42, 8);
    const flameG = new THREE.OctahedronGeometry(0.48, 0).scale(0.85, 1.5, 0.85);
    const innerHaloG = new THREE.SphereGeometry(0.95, 10, 8);
    const outerHaloG = new THREE.SphereGeometry(2.5, 12, 8);
    const flameMat = new THREE.MeshStandardMaterial({ color: 0xffe099, emissive: 0xff7a18, emissiveIntensity: 3.1, roughness: 0.15 });
    const innerHaloMat = new THREE.MeshBasicMaterial({ color: 0xffaa33, transparent: true, opacity: 0.3, depthWrite: false });
    const outerHaloMat = new THREE.MeshBasicMaterial({ color: 0xff7722, transparent: true, opacity: 0.14, depthWrite: false });
    const brazierSpots: [number, number, number, boolean][] = [
      [x - 4.0, y, z + 27.8, true],
      [x + 4.0, y, z + 27.8, true],
      [x - 3.8, y + 3, z + 11.3, false],
      [x + 3.8, y + 3, z + 11.3, false],
      [x - 3.8, y + 9, z + 4.6, false],
      [x + 3.8, y + 9, z + 4.6, false],
    ];
    let flameHooked = false;
    for (const [bx, by, bz, groundCollide] of brazierSpots) {
      this.box(1.05, 1.25, 1.05, MAT.stoneDark, bx, by, bz, 0, { collide: groundCollide, walk: false });
      this.box(1.24, 0.18, 1.24, MAT.stone, bx, by + 1.25, bz, 0, { collide: false, walk: false });
      const bowl = new THREE.Mesh(bowlG, MAT.dark);
      bowl.position.set(bx, by + 1.62, bz);
      bowl.castShadow = true;
      const flame = new THREE.Mesh(flameG, flameMat);
      flame.position.set(bx, by + 2.28, bz);
      const ih = new THREE.Mesh(innerHaloG, innerHaloMat);
      ih.position.copy(flame.position);
      const oh = new THREE.Mesh(outerHaloG, outerHaloMat);
      oh.position.copy(flame.position);
      if (!flameHooked) {
        flameHooked = true;
        flame.onBeforeRender = () => {
          const t = performance.now() * 0.001;
          const flick = 0.5 + 0.35 * Math.sin(t * 5.2) + 0.15 * Math.sin(t * 13.7);
          flameMat.emissiveIntensity = 2.5 + flick * 1.4;
          innerHaloMat.opacity = 0.22 + flick * 0.14;
          outerHaloMat.opacity = 0.1 + flick * 0.07;
        };
      }
      this.scene.add(bowl, flame, ih, oh);
    }
  }

  private buildOutpost() {
    const y = this.terrain.zoneHeight['outpost'];
    const cx = 300, cz = -1150;
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 0.3, 40), MAT.pad);
    pad.position.set(cx, y + 0.15, cz);
    this.scene.add(pad); pad.updateMatrixWorld(); this.phys.walkables.push(pad);
    this.box(14, 8, 10, MAT.rust, cx - 25, y, cz + 10, 0.4);
    this.box(8, 14, 8, MAT.dark, cx + 22, y, cz - 14, 0.2);
    const rnd = mulberry32(5);
    for (let i = 0; i < 8; i++) this.box(2, 2, 2, MAT.rust, cx - 10 + rnd() * 20, y, cz + 18 + rnd() * 8, rnd() * 3);
  }

  // ---------------------------------------------------------------- vegetation & sky clouds
  private buildVegetation() {
    const T = this.terrain;
    const rnd = mulberry32(4242);
    const trunkG = new THREE.CylinderGeometry(0.25, 0.35, 3, 6).translate(0, 1.5, 0);
    const leafG = new THREE.ConeGeometry(2.2, 6, 7).translate(0, 5.5, 0);
    const palmLeaf = new THREE.IcosahedronGeometry(2.2, 0).scale(1.4, 0.5, 1.4).translate(0, 4, 0);
    const vegScale = this.isMobile ? 0.55 : 1;
    const count = Math.round(2600 * vegScale);
    const palmMax = Math.round(400 * vegScale);
    const rockMax = Math.round(500 * vegScale);
    const maxTries = Math.round(30000 * vegScale);
    const trunks = new THREE.InstancedMesh(trunkG, new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 }), count);
    const leaves = new THREE.InstancedMesh(leafG, new THREE.MeshStandardMaterial({ color: 0x2f5a2a, roughness: 1, flatShading: true }), count);
    const palms = new THREE.InstancedMesh(palmLeaf, new THREE.MeshStandardMaterial({ color: 0x4f7a32, roughness: 1, flatShading: true }), palmMax);
    const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x8a847a, roughness: 1, flatShading: true }), rockMax);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const n = new THREE.Vector3();
    let ti = 0, pi = 0, ri = 0;
    const blocked = (x: number, z: number) => {
      for (const zn of FLATTEN_ZONES) {
        if (zn.kind === 'rect') { if (Math.abs(x - zn.cx) < zn.hx! + 15 && Math.abs(z - zn.cz) < zn.hz! + 15) return true; }
        else if (Math.hypot(x - zn.cx, z - zn.cz) < zn.r! + 15) return true;
      }
      return false;
    };
    for (let k = 0; k < maxTries && (ti < count || ri < rockMax); k++) {
      const x = (rnd() * 2 - 1) * 1000, z = (rnd() * 2 - 1) * 1000;
      const h = T.heightAt(x, z);
      if (h < 1.5 || blocked(x, z)) continue;
      const surf = T.surfaceAt(x, z);
      if (surf === Surface.Road || surf === Surface.Track) continue;
      // keep road shoulders clear
      if (T.surfaceAt(x + 8, z) === Surface.Road || T.surfaceAt(x - 8, z) === Surface.Road || T.surfaceAt(x, z + 8) === Surface.Road || T.surfaceAt(x, z - 8) === Surface.Road) continue;
      T.normalAt(x, z, n);
      if (n.y > 0.86 && h > 2.6 && h < 115 && ti < count && rnd() < 0.8 * smoothstep(0, 1, rnd() + 0.3)) {
        const sc = 0.7 + rnd() * 0.8;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
        m4.compose(p.set(x, h - 0.2, z), q, s.set(sc, sc, sc));
        trunks.setMatrixAt(ti, m4); leaves.setMatrixAt(ti, m4); ti++;
      } else if (h >= 1.5 && h < 4 && n.y > 0.9 && pi < palmMax) {
        const sc = 0.8 + rnd() * 0.5;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
        m4.compose(p.set(x, h - 0.2, z), q, s.set(sc, sc * 1.2, sc));
        palms.setMatrixAt(pi, m4); trunks.setMatrixAt(ti < count ? ti : 0, m4);
        if (ti < count) { leaves.setMatrixAt(ti, new THREE.Matrix4().makeScale(0, 0, 0)); ti++; }
        pi++;
      } else if (n.y < 0.9 && ri < rockMax) {
        const sc = 0.6 + rnd() * 2.4;
        q.setFromEuler(new THREE.Euler(rnd() * 3, rnd() * 3, rnd() * 3));
        m4.compose(p.set(x, h, z), q, s.set(sc, sc * 0.7, sc));
        rocks.setMatrixAt(ri++, m4);
      }
    }
    trunks.count = ti; leaves.count = ti; palms.count = pi; rocks.count = ri;
    for (const im of [trunks, leaves, palms, rocks]) { im.castShadow = true; im.receiveShadow = true; this.scene.add(im); }
  }

  private buildClouds() {
    const rnd = mulberry32(7331);
    const clusterCount = 28;
    const maxPuffs = clusterCount * 8;
    const puffGeo = new THREE.IcosahedronGeometry(1, 1);
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xdbe6f2,
      emissiveIntensity: 0.2,
      roughness: 0.92,
      metalness: 0,
      flatShading: true,
    });
    const clouds = new THREE.InstancedMesh(puffGeo, cloudMat, maxPuffs);
    const centers: { x: number; z: number }[] = [];
    let tries = 0;
    while (centers.length < clusterCount && tries++ < 600) {
      const x = (rnd() * 2 - 1) * 1600;
      const z = (rnd() * 2 - 1) * 1600;
      const minSep = tries < 250 ? 320 : 180;
      if (centers.some((c) => Math.hypot(c.x - x, c.z - z) < minSep)) continue;
      centers.push({ x, z });
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const eul = new THREE.Euler();
    const colWhite = new THREE.Color(0xffffff);
    const colCream = new THREE.Color(0xf4ead8);
    const colTint = new THREE.Color();
    let idx = 0;
    for (const c of centers) {
      const cy = 260 + rnd() * 160; // y = 260..420
      const yaw = rnd() * Math.PI * 2;
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      const baseR = 22 + rnd() * 15;
      const lobes = 6 + Math.floor(rnd() * 3); // 6..8 stylized puffs per cluster
      for (let i = 0; i < lobes && idx < maxPuffs; i++) {
        let lx = 0, ly = 0, lz = 0, rx = baseR, ry = baseR * 0.56, rz = baseR * 0.88, creamMix = 0.15;
        if (i === 0) {
          ly = baseR * 0.22;
          rx = baseR * 1.15; ry = baseR * 0.66; rz = baseR * 0.95;
          creamMix = 0.05;
        } else if (i <= 2) {
          const side = i === 1 ? -1 : 1;
          lx = side * baseR * (0.85 + rnd() * 0.35);
          lz = (rnd() - 0.5) * baseR * 0.5;
          ly = -baseR * 0.04 + rnd() * baseR * 0.14;
          const sc = 0.72 + rnd() * 0.22;
          rx = baseR * sc * 1.15; ry = baseR * sc * 0.55; rz = baseR * sc * 0.95;
          creamMix = 0.35;
        } else {
          const a = ((i - 3) / Math.max(1, lobes - 3)) * Math.PI * 2 + rnd() * 0.7;
          const dist = baseR * (0.7 + rnd() * 0.85);
          lx = Math.cos(a) * dist * 1.25;
          lz = Math.sin(a) * dist * 0.85;
          ly = (rnd() - 0.55) * baseR * 0.26;
          const sc = 0.5 + rnd() * 0.35;
          rx = baseR * sc * 1.1; ry = baseR * sc * 0.52; rz = baseR * sc;
          creamMix = ly < 0 ? 0.75 : 0.25;
        }
        const wx = c.x + lx * cos + lz * sin;
        const wz = c.z - lx * sin + lz * cos;
        q.setFromEuler(eul.set((rnd() - 0.5) * 0.25, yaw + rnd() * 1.2, (rnd() - 0.5) * 0.25));
        m4.compose(p.set(wx, cy + ly, wz), q, s.set(rx, ry, rz));
        clouds.setMatrixAt(idx, m4);
        colTint.copy(colWhite).lerp(colCream, creamMix);
        clouds.setColorAt(idx, colTint);
        idx++;
      }
    }
    clouds.count = idx;
    clouds.instanceMatrix.needsUpdate = true;
    if (clouds.instanceColor) clouds.instanceColor.needsUpdate = true;
    clouds.computeBoundingSphere();
    this.scene.add(clouds);
  }

  // ---------------------------------------------------------------- collectibles
  private buildShards(): Shard[] {
    const geo = new THREE.OctahedronGeometry(0.6, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x5ff0ff, emissive: 0x22c8ff, emissiveIntensity: 2.2, roughness: 0.2 });
    return SHARDS.map(([x, z, off]) => {
      const g = this.phys.ground(x, z, 400);
      const pos = new THREE.Vector3(x, Math.max(g.h, WATER_LEVEL) + off, z);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      this.scene.add(mesh);
      const halo = new THREE.Mesh(new THREE.SphereGeometry(1.4, 12, 8), new THREE.MeshBasicMaterial({ color: 0x5ff0ff, transparent: true, opacity: 0.18, depthWrite: false }));
      mesh.add(halo);
      return { mesh, pos, taken: false };
    });
  }
}
