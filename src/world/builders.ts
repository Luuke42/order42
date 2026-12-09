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
  trackStart: number;
  water: THREE.Mesh;
}

const MAT = {
  concrete: new THREE.MeshStandardMaterial({ color: 0xb9b6ae, roughness: 0.9, side: THREE.DoubleSide }),
  concreteDark: new THREE.MeshStandardMaterial({ color: 0x8d8a83, roughness: 0.9, side: THREE.DoubleSide }),
  metal: new THREE.MeshStandardMaterial({ color: 0xcfd6dd, roughness: 0.35, metalness: 0.8 }),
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
  constructor(private scene: THREE.Scene, private phys: Physics, private terrain: Terrain) {}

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
    scene.add(new THREE.HemisphereLight(0xd6ecff, 0x7a6a55, 2.0));
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.8);
    sun.position.copy(sunDir).multiplyScalar(200);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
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
    const shards = this.buildShards();
    return { shards, sun, trackStart, water };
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
    // street lamps along the coastal road
    for (let x = -160; x <= 220; x += 30) {
      for (const zz of [372, 388]) {
        this.box(0.25, 6, 0.25, MAT.dark, x, base, zz, 0, { walk: false });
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

  private placeQP(x: number, y: number, z: number, yaw: number, R: number, width: number, deck: number) {
    const qp = this.quarterPipe(R, 80, width, deck);
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.rotation.y = yaw;
    const cm = new THREE.Mesh(qp.curve, MAT.concrete);
    const dm = new THREE.Mesh(qp.deckG, MAT.concreteDark);
    const sm = new THREE.Mesh(qp.sideG, MAT.concreteDark);
    for (const m of [cm, dm, sm]) { m.castShadow = true; m.receiveShadow = true; grp.add(m); }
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

  addRail(a: THREE.Vector3, b: THREE.Vector3, name: string, radius = 0.04, visual = true) {
    this.phys.rails.push({ a: a.clone(), b: b.clone(), name });
    if (!visual) return;
    const len = a.distanceTo(b);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 8), MAT.metal);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    m.castShadow = true;
    this.scene.add(m);
    // posts
    for (const t of [0.1, 0.9]) {
      const p = a.clone().lerp(b, t);
      const ground = this.terrain.heightAt(p.x, p.z);
      const ph = p.y - ground;
      if (ph > 0.05) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, ph, 6), MAT.metal);
        post.position.set(p.x, ground + ph / 2, p.z);
        this.scene.add(post);
      }
    }
  }

  private buildSkatepark() {
    const y = this.terrain.zoneHeight['town'];
    const { x: cx, z: cz, w, d } = SKATEPARK;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), new THREE.MeshStandardMaterial({ color: 0xc9c5bc, roughness: 0.75 }));
    pad.position.set(cx, y + 0.0, cz);
    pad.receiveShadow = true;
    this.scene.add(pad);
    // mini halfpipe (two quarter pipes facing each other along x), at the north part of the park
    const hz = cz - 20, flat = 4;
    this.placeQP(cx - flat, y, hz, Math.PI, 3.4, 12, 2.5);   // rises towards -x
    this.placeQP(cx + flat, y, hz, 0, 3.4, 12, 2.5);         // rises towards +x
    // big single quarter pipe on the east edge (rises toward +x)
    this.placeQP(cx + 40, y, cz + 15, 0, 4.2, 14, 2.5);
    // kicker ramp
    this.placeWedge(cx - 30, y, cz + 15, 0, 3.2, 1.1, 3);
    // funbox with rail
    this.placeWedge(cx - 2, y, cz + 18, 0, 3, 0.8, 4);
    this.box(4, 0.8, 4, MAT.concreteDark, cx + 3, y, cz + 18, 0);
    this.placeWedge(cx + 8, y, cz + 18, Math.PI, 3, 0.8, 4);
    this.addRail(new THREE.Vector3(cx - 1, y + 0.8 + 0.35, cz + 18), new THREE.Vector3(cx + 7, y + 0.8 + 0.35, cz + 18), 'Rail');
    // ledges
    for (const [lx, lz, len, yaw] of [[cx - 25, cz - 10, 7, 0], [cx + 18, cz + 32, 9, 0.3]] as [number, number, number, number][]) {
      this.box(len, 0.45, 0.9, MAT.concreteDark, lx, y, lz, yaw);
      const dx = Math.cos(yaw) * len / 2, dz = -Math.sin(yaw) * len / 2;
      const ox = Math.sin(yaw) * 0.45, oz = Math.cos(yaw) * 0.45;
      for (const s of [-1, 1]) {
        this.addRail(new THREE.Vector3(lx - dx + ox * s, y + 0.45, lz - dz + oz * s), new THREE.Vector3(lx + dx + ox * s, y + 0.45, lz + dz + oz * s), 'Ledge', 0.03, false);
      }
    }
    // flat bars
    this.addRail(new THREE.Vector3(cx - 20, y + 0.4, cz + 30), new THREE.Vector3(cx - 8, y + 0.4, cz + 30), 'Flat bar');
    this.addRail(new THREE.Vector3(cx - 38, y + 0.5, cz - 25), new THREE.Vector3(cx - 38, y + 0.5, cz - 8), 'Flat bar');
    // manual pad
    this.box(5, 0.25, 2.5, MAT.concreteDark, cx + 20, y, cz - 2, 0);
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
    for (const [px, pz] of [[-410, 360], [-560, 360]]) {
      const p2 = pad.clone(); p2.position.set(px, y + 0.15, pz); this.scene.add(p2); p2.updateMatrixWorld(); this.phys.walkables.push(p2);
    }
    // hangar
    this.box(46, 16, 34, MAT.hangar, -555, y, 220, 0.3);
    this.box(30, 12, 0.5, MAT.dark, -547, y, 237.5, 0.3, { collide: false, walk: false });
    // control tower
    this.box(5, 26, 5, MAT.concrete, -405, y, 215, 0);
    this.box(10, 5, 10, new THREE.MeshStandardMaterial({ color: 0x5c7c96, roughness: 0.2, metalness: 0.6 }), -405, y + 26, 215, Math.PI / 4);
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

  // ---------------------------------------------------------------- vegetation
  private buildVegetation() {
    const T = this.terrain;
    const rnd = mulberry32(4242);
    const trunkG = new THREE.CylinderGeometry(0.25, 0.35, 3, 6).translate(0, 1.5, 0);
    const leafG = new THREE.ConeGeometry(2.2, 6, 7).translate(0, 5.5, 0);
    const palmLeaf = new THREE.IcosahedronGeometry(2.2, 0).scale(1.4, 0.5, 1.4).translate(0, 4, 0);
    const count = 2600;
    const trunks = new THREE.InstancedMesh(trunkG, new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 }), count);
    const leaves = new THREE.InstancedMesh(leafG, new THREE.MeshStandardMaterial({ color: 0x2f5a2a, roughness: 1, flatShading: true }), count);
    const palms = new THREE.InstancedMesh(palmLeaf, new THREE.MeshStandardMaterial({ color: 0x4f7a32, roughness: 1, flatShading: true }), 400);
    const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x8a847a, roughness: 1, flatShading: true }), 500);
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
    for (let k = 0; k < 30000 && (ti < count || ri < 500); k++) {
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
      } else if (h >= 1.5 && h < 4 && n.y > 0.9 && pi < 400) {
        const sc = 0.8 + rnd() * 0.5;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
        m4.compose(p.set(x, h - 0.2, z), q, s.set(sc, sc * 1.2, sc));
        palms.setMatrixAt(pi, m4); trunks.setMatrixAt(ti < count ? ti : 0, m4);
        if (ti < count) { leaves.setMatrixAt(ti, new THREE.Matrix4().makeScale(0, 0, 0)); ti++; }
        pi++;
      } else if (n.y < 0.9 && ri < 500) {
        const sc = 0.6 + rnd() * 2.4;
        q.setFromEuler(new THREE.Euler(rnd() * 3, rnd() * 3, rnd() * 3));
        m4.compose(p.set(x, h, z), q, s.set(sc, sc * 0.7, sc));
        rocks.setMatrixAt(ri++, m4);
      }
    }
    trunks.count = ti; leaves.count = ti; palms.count = pi; rocks.count = ri;
    for (const im of [trunks, leaves, palms, rocks]) { im.castShadow = true; im.receiveShadow = true; this.scene.add(im); }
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
