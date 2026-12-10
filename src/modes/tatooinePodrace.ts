import * as THREE from 'three';
import type { Game } from '../game';
import { clamp, damp, lerp, mulberry32 } from '../core/math';
import { addInkOutline, toonMat } from '../core/toon';
import { HoverCraft, Podracer } from '../vehicles/hover';

export interface PodraceRivalStanding {
  name: string;
  isPlayer: boolean;
  place: number;
  progressPct: number;
  gapMeters: number;
  finished: boolean;
  finishTime: number;
  accent: string;
}

export interface PodraceStatus {
  active: boolean;
  countdown: number; // > 0 during 3-2-1, <= 0 when racing
  goFlashT: number;
  elapsed: number;
  place: number; // 1..4
  totalRacers: number;
  progressPct: number; // 0..100
  sectorName: string;
  finished: boolean;
  finishTime: number;
  standings: PodraceRivalStanding[];
}

interface TrackSample {
  s: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  nx: number; // right-hand horizontal normal (+nx, +nz)
  nz: number;
  halfWidth: number;
  curvature: number;
  canyonWallH: number;
}

interface PinchPillar {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

interface AIRacer {
  id: string;
  name: string;
  accent: string;
  group: THREE.Group;
  chassis: THREE.Group;
  nacelleL: THREE.Group;
  nacelleR: THREE.Group;
  fanL: THREE.Object3D;
  fanR: THREE.Object3D;
  plumeL: THREE.Group;
  plumeR: THREE.Group;
  binderLine: THREE.Line;
  binderPos: Float32Array;
  pos: THREE.Vector3;
  yaw: number;
  roll: number;
  pitch: number;
  s: number; // unwrapped distance in meters from s=0 start line
  speed: number;
  laneOffset: number;
  targetLane: number;
  laneTimer: number;
  basePace: number; // ~81..84 m/s -> ~117..121s for 9,800m circuit
  cornerSkill: number;
  boostBurstT: number;
  boostCD: number;
  fanAngle: number;
  dustAcc: number;
  finished: boolean;
  finishTime: number;
}

const TARGET_CIRCUIT_LENGTH = 9800; // ~2:00 full Boonta Eve Classic circuit at Podracer racing speeds!
const SAMPLE_COUNT = 980; // 10 m spacing around the 9.8 km loop
const GRID_CELL = 85;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _e1 = new THREE.Euler();
const _up = new THREE.Vector3(0, 1, 0);

let _sandTrackTex: THREE.CanvasTexture | null = null;
let _canyonRockTex: THREE.CanvasTexture | null = null;
let _sunGlowTex: THREE.CanvasTexture | null = null;

function getSunGlowTex(): THREE.CanvasTexture {
  if (_sunGlowTex) return _sunGlowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const rg = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  rg.addColorStop(0, 'rgba(255,255,248,1)');
  rg.addColorStop(0.22, 'rgba(255,232,178,0.92)');
  rg.addColorStop(0.55, 'rgba(255,168,78,0.34)');
  rg.addColorStop(1, 'rgba(255,130,40,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, 128, 128);
  _sunGlowTex = new THREE.CanvasTexture(c);
  _sunGlowTex.colorSpace = THREE.SRGBColorSpace;
  return _sunGlowTex;
}

function getSandTrackTexture(): THREE.CanvasTexture {
  if (_sandTrackTex) return _sandTrackTex;
  const sz = 512;
  const c = document.createElement('canvas');
  c.width = c.height = sz;
  const g = c.getContext('2d')!;
  const rnd = mulberry32(19990519);

  g.fillStyle = '#d9b178';
  g.fillRect(0, 0, sz, sz);

  // Wind-rippled compacted desert hardpack & subtle racing groove streaks along V
  for (let i = 0; i < 2400; i++) {
    const x = rnd() * sz;
    const y = rnd() * sz;
    const w = 4 + rnd() * 26;
    const h = 2 + rnd() * 8;
    const v = 186 + Math.floor(rnd() * 48);
    g.fillStyle = `rgba(${v},${Math.floor(v * 0.81)},${Math.floor(v * 0.54)},0.24)`;
    g.fillRect(x, y, w, h);
  }
  // Scorched turbine racing line down the center & edges
  const lineGrad = g.createLinearGradient(0, 0, sz, 0);
  lineGrad.addColorStop(0.0, 'rgba(138, 86, 44, 0.55)');
  lineGrad.addColorStop(0.14, 'rgba(218, 176, 118, 0.0)');
  lineGrad.addColorStop(0.36, 'rgba(120, 88, 56, 0.16)');
  lineGrad.addColorStop(0.50, 'rgba(232, 194, 136, 0.06)');
  lineGrad.addColorStop(0.64, 'rgba(120, 88, 56, 0.16)');
  lineGrad.addColorStop(0.86, 'rgba(218, 176, 118, 0.0)');
  lineGrad.addColorStop(1.0, 'rgba(138, 86, 44, 0.55)');
  g.fillStyle = lineGrad;
  g.fillRect(0, 0, sz, sz);

  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _sandTrackTex = t;
  return t;
}

function getCanyonRockTexture(): THREE.CanvasTexture {
  if (_canyonRockTex) return _canyonRockTex;
  const sz = 512;
  const c = document.createElement('canvas');
  c.width = c.height = sz;
  const g = c.getContext('2d')!;
  const rnd = mulberry32(770199);

  g.fillStyle = '#b97746';
  g.fillRect(0, 0, sz, sz);

  // Horizontal sedimentary Tatooine sandstone strata bands
  let y = 0;
  while (y < sz) {
    const h = 8 + Math.floor(rnd() * 24);
    const r = 152 + Math.floor(rnd() * 58);
    const gr = Math.floor(r * (0.58 + rnd() * 0.09));
    const b = Math.floor(r * (0.33 + rnd() * 0.07));
    g.fillStyle = `rgb(${r},${gr},${b})`;
    g.fillRect(0, y, sz, h);
    g.fillStyle = 'rgba(72, 38, 18, 0.28)';
    g.fillRect(0, y, sz, 2);
    y += h;
  }
  for (let i = 0; i < 900; i++) {
    const x = rnd() * sz;
    const py = rnd() * sz;
    g.fillStyle = rnd() < 0.5 ? 'rgba(245,205,152,0.14)' : 'rgba(68,36,18,0.16)';
    g.fillRect(x, py, 3 + rnd() * 14, 3 + rnd() * 18);
  }

  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _canyonRockTex = t;
  return t;
}

export class TatooinePodraceMode {
  readonly group = new THREE.Group();
  active = false;
  onRaceFinish?: (status: PodraceStatus) => void;

  private built = false;
  private skyGroup = new THREE.Group();
  private startLampMats: THREE.MeshBasicMaterial[] = [];
  private samples: TrackSample[] = [];
  private totalLen = TARGET_CIRCUIT_LENGTH;
  private spatialGrid = new Map<number, number[]>();
  private pinchPillars: PinchPillar[] = [];

  private playerPod: Podracer | null = null;
  private aiRacers: AIRacer[] = [];

  // Race state
  private countdown = 3.4;
  private lastBeepSec = 4;
  private goFlashT = 0;
  private elapsed = 0;
  private playerUnwrappedS = -18;
  private playerLastSampleIdx = 0;
  private playerMaxCheckpoint = 0;
  private playerFinished = false;
  private playerFinishTime = 0;
  private finishModalShown = false;
  private finishDelayT = 0;
  private wallScrapeCD = 0;

  // Saved environment state for clean exit
  private savedBg: THREE.Color | THREE.Texture | null = null;
  private savedFog: THREE.Fog | THREE.FogExp2 | null = null;
  private savedSunColor = new THREE.Color();
  private savedSunIntensity = 2.6;
  private savedHemiSky = new THREE.Color();
  private savedHemiGnd = new THREE.Color();
  private savedHemiIntensity = 1.8;

  private readonly rnd = mulberry32(3271138);

  constructor(private game: Game) {
    this.group.name = 'tatooine-podrace-mode';
    this.group.visible = false;
    this.game.scene.add(this.group);
  }

  isCountdownLocked(): boolean {
    return this.active && this.countdown > 0;
  }

  enter(): void {
    if (!this.built) {
      this.buildCircuitAndWorld();
      this.buildAIRacers();
      this.built = true;
    }

    if (!this.active) {
      this.savedBg =
        this.game.scene.background instanceof THREE.Color
          ? this.game.scene.background.clone()
          : this.game.scene.background;
      this.savedFog = this.game.scene.fog;
      if (this.game.world?.sun) {
        this.savedSunColor.copy(this.game.world.sun.color);
        this.savedSunIntensity = this.game.world.sun.intensity;
      }
      if (this.game.world?.hemi) {
        this.savedHemiSky.copy(this.game.world.hemi.color);
        this.savedHemiGnd.copy(this.game.world.hemi.groundColor);
        this.savedHemiIntensity = this.game.world.hemi.intensity;
      }
    }

    this.active = true;
    this.group.visible = true;

    // Wire physics floorOverride to our ultra-fast spatial-grid Tatooine circuit floor
    this.game.phys.suppressIsland = true;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = (x, z) => this.floorAt(x, z);

    if (this.game.space) this.game.space.group.visible = false;
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = false;
    }

    this.applyAtmosphere();
    this.resetRaceGrid();
  }

  exit(): void {
    if (!this.active && !this.group.visible) return;
    this.active = false;
    this.group.visible = false;

    this.game.phys.suppressIsland = false;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = null;

    if (this.savedBg !== null) this.game.scene.background = this.savedBg;
    if (this.savedFog !== null) this.game.scene.fog = this.savedFog;
    if (this.game.world?.sun) {
      this.game.world.sun.color.copy(this.savedSunColor);
      this.game.world.sun.intensity = this.savedSunIntensity;
    }
    if (this.game.world?.hemi) {
      this.game.world.hemi.color.copy(this.savedHemiSky);
      this.game.world.hemi.groundColor.copy(this.savedHemiGnd);
      this.game.world.hemi.intensity = this.savedHemiIntensity;
    }
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = f.alive;
    }
  }

  private applyAtmosphere(): void {
    const scene = this.game.scene;
    const world = this.game.world;
    if (world?.sky) world.sky.visible = false;

    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0xdcb888);
    else scene.background.setHex(0xdcb888);

    if (!(scene.fog instanceof THREE.Fog)) scene.fog = new THREE.Fog(0xe6c696, 420, 2950);
    else {
      scene.fog.color.setHex(0xe6c696);
      scene.fog.near = 420;
      scene.fog.far = 2950;
    }

    if (world?.sun) {
      world.sun.color.setHex(0xfff0cc);
      world.sun.intensity = 2.55;
    }
    if (world?.hemi) {
      world.hemi.color.setHex(0xd4e6ff);
      world.hemi.groundColor.setHex(0xc88d52);
      world.hemi.intensity = 1.38;
    }
  }

  private resetRaceGrid(): void {
    this.countdown = 3.35;
    this.lastBeepSec = 4;
    this.goFlashT = 0;
    this.elapsed = 0;
    this.playerFinished = false;
    this.playerFinishTime = 0;
    this.finishModalShown = false;
    this.finishDelayT = 0;
    this.playerMaxCheckpoint = 0;

    // Locate or create player's Podracer
    let pod = this.game.hovers.find((h) => h.kind === 'podracer') as Podracer | undefined;
    if (!pod) {
      pod = new Podracer(this.game, 0, 0, 0);
      this.game.hovers.push(pod);
    }
    this.playerPod = pod;

    for (const c of this.game.cars) c.group.visible = false;
    for (const s of this.game.ships) s.group.visible = false;
    for (const h of this.game.hovers) h.group.visible = h === pod;

    // 2x2 Boonta Eve Starting Grid just behind the Grand Arena Start Arch (s = 0):
    // Row 1 (ahead): Sebulba (-12 m, left -6.5 m), Gasgano (-14 m, right +6.5 m)
    // Row 2 (behind): Mars Guo (-24 m, left -6.5 m), Player (-24 m, right +6.5 m)
    const aiGrid: [number, number][] = [
      [-11, -6.5],
      [-14, 6.5],
      [-23, -6.5],
    ];
    for (let i = 0; i < this.aiRacers.length; i++) {
      const r = this.aiRacers[i];
      const [gs, glane] = aiGrid[i] ?? [-16, 0];
      r.s = gs;
      r.laneOffset = glane;
      r.targetLane = glane;
      r.laneTimer = 1.5 + i * 0.9;
      r.speed = 0;
      r.roll = 0;
      r.pitch = 0;
      r.boostBurstT = 0;
      r.boostCD = 3.5 + i * 1.8;
      r.finished = false;
      r.finishTime = 0;
      this.placeAIAtS(r, 0);
    }

    // Place player in P4 grid slot facing +Z straight through the Mos Espa Grand Arena Arch!
    const playerStartS = -24;
    const sample = this.sampleAtS(playerStartS);
    const px = sample.x + sample.nx * 6.5;
    const pz = sample.z + sample.nz * 6.5;
    const pyaw = Math.atan2(sample.tx, sample.tz);

    this.game.forceFoot();
    pod.reset(px, pz, pyaw);
    pod.occupied = true;
    this.game.activeHover = pod;
    this.game.player.avatar.saber.on = false;
    this.game.player.mode = 'hover';
    this.game.player.pos.copy(pod.pos);

    this.playerUnwrappedS = playerStartS;
    this.playerLastSampleIdx = this.closestSampleIndex(px, pz);

    for (const m of this.startLampMats) m.color.setHex(0x2a1414);
  }

  respawnPlayerOnTrack(craft: HoverCraft): void {
    const idx = this.closestSampleIndex(craft.pos.x, craft.pos.z);
    const smp = this.samples[idx];
    const yaw = Math.atan2(smp.tx, smp.tz);
    craft.reset(smp.x, smp.z, yaw);
    this.game.hud?.toast('Back on Boonta Eve circuit', '#ffd86b');
  }

  // ==========================================================================
  // Circuit Construction (~9,800 m Closed Spline + Spatial Grid + Setpieces)
  // ==========================================================================

  private buildCircuitAndWorld(): void {
    // 21 non-intersecting closed loop waypoints around Tatooine's 5 iconic Boonta Eve sectors
    const rawWaypoints: [number, number, number][] = [
      [0, 10, -380],       // 0: Arena Grid approach
      [0, 10, 0],          // 1: Mos Espa Grand Arena Start/Finish Gate (+Z)
      [0, 10, 440],        // 2: Arena North exit
      [290, 13, 880],      // 3: Mushroom Mesa entry
      [810, 19, 1210],     // 4: Mushroom Mesa North sweep
      [1380, 22, 1060],    // 5: Mushroom Mesa East
      [1700, 15, 590],     // 6: Beggar's Canyon North mouth
      [1500, 11, 80],      // 7: Beggar's Canyon slot bend 1
      [1750, 10, -430],    // 8: Beggar's Canyon slot bend 2
      [1490, 12, -980],    // 9: Beggar's Canyon South gorge
      [1060, 23, -1450],   // 10: Climb to Arch Canyon
      [490, 35, -1650],    // 11: Arch Canyon High Plateau
      [-85, 37, -1610],    // 12: Arch Canyon Jump Crest
      [-575, 19, -1540],   // 13: Jump Landing Apron -> Jag Crag
      [-1150, 15, -1400],  // 14: Jag Crag South-West
      [-1610, 12, -940],   // 15: Dune Sea South-West turn
      [-1710, 11, -240],   // 16: Dune Sea High-Speed Straight
      [-1490, 11, 390],    // 17: Dune Sea North-West Dune
      [-960, 12, 190],     // 18: Mos Espa Outer Basin
      [-630, 11, -470],    // 19: Arena South-West Sweep
      [-225, 10, -650],    // 20: Arena Final Hairpin onto Main Straight
    ];

    const unscaledPts = rawWaypoints.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const probeCurve = new THREE.CatmullRomCurve3(unscaledPts, true, 'catmullrom', 0.45);
    const rawLen = probeCurve.getLength();
    const xzScale = TARGET_CIRCUIT_LENGTH / rawLen;

    // Shift & scale so waypoint 1 (Start/Finish Arch) sits cleanly at (0, 10, 0)
    const scaledPts = rawWaypoints.map(([x, y, z]) => new THREE.Vector3(x * xzScale, y, z * xzScale));
    const curve = new THREE.CatmullRomCurve3(scaledPts, true, 'catmullrom', 0.45);
    curve.arcLengthDivisions = 2400;
    this.totalLen = curve.getLength();

    // Find exact u0 closest to waypoint 1 (0, 10, 0) so s = 0 is the Start/Finish Arch!
    let bestU0 = 0;
    let bestD0 = Infinity;
    for (let k = 0; k < 2000; k++) {
      const u = k / 2000;
      curve.getPointAt(u, _v1);
      const d = _v1.x * _v1.x + _v1.z * _v1.z;
      if (d < bestD0) {
        bestD0 = d;
        bestU0 = u;
      }
    }

    // Uniformly sample 980 points starting at u0 (s = 0 .. totalLen)
    this.samples = [];
    this.spatialGrid.clear();
    const stepLen = this.totalLen / SAMPLE_COUNT;

    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const frac = i / SAMPLE_COUNT;
      const u = (bestU0 + frac) % 1;
      curve.getPointAt(u, _v1);
      curve.getTangentAt(u, _v2);
      const hLen = Math.hypot(_v2.x, _v2.z) || 1;
      const tx = _v2.x / hLen;
      const tz = _v2.z / hLen;
      // Right-hand perpendicular in (+X right, +Z forward) where forward=(0,1) -> right=(-1, 0)?
      // Wait: if facing +Z (tx=0, tz=1), screen-right from behind is -X (cos(0)=-1? No: in Three.js looking +Z from -Z, +X is LEFT and -X is RIGHT, or nx = -tz, nz = tx).
      // Either consistent orthogonal normal works; let's define (+nx, +nz) = (-tz, tx) (starboard right when facing +Z).
      const nx = -tz;
      const nz = tx;

      // Vary track half-width & canyon cliff wall height smoothly by Boonta Eve sector!
      let halfW = 21;
      let wallH = 18;
      if (frac < 0.13 || frac > 0.93) {
        // Sector 1: Wide Mos Espa Grand Arena straight
        halfW = 24;
        wallH = 22;
      } else if (frac < 0.36) {
        // Sector 2: Mushroom Mesa wide desert sweep
        halfW = 21.5;
        wallH = 16;
      } else if (frac < 0.60) {
        // Sector 3: Beggar's Canyon deep narrow slot gorge!
        const gorgeDepth = Math.sin(((frac - 0.36) / 0.24) * Math.PI);
        halfW = lerp(19.5, 13.5, gorgeDepth);
        wallH = lerp(28, 68, gorgeDepth);
      } else if (frac < 0.78) {
        // Sector 4: Arch Canyon High Plateau & Jag Crag
        halfW = 18.5;
        wallH = 40;
      } else {
        // Sector 5: Dune Sea blazing straightaway
        halfW = 23.5;
        wallH = 14;
      }

      this.samples.push({
        s: i * stepLen,
        x: _v1.x,
        y: _v1.y,
        z: _v1.z,
        tx,
        ty: _v2.y,
        tz,
        nx,
        nz,
        halfWidth: halfW,
        curvature: 0,
        canyonWallH: wallH,
      });
    }

    // Compute local horizontal curvature & populate fast 2D spatial hash grid
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const prev = this.samples[(i - 2 + SAMPLE_COUNT) % SAMPLE_COUNT];
      const cur = this.samples[i];
      const next = this.samples[(i + 2) % SAMPLE_COUNT];
      const cross = prev.tx * next.tz - prev.tz * next.tx;
      cur.curvature = cross; // signed curvature over ~40 m

      const gx = Math.floor(cur.x / GRID_CELL);
      const gz = Math.floor(cur.z / GRID_CELL);
      const key = ((gx + 4096) << 13) | ((gz + 4096) & 8191);
      let bucket = this.spatialGrid.get(key);
      if (!bucket) {
        bucket = [];
        this.spatialGrid.set(key, bucket);
      }
      bucket.push(i);
    }

    this.buildSkyAndBinarySuns();
    this.buildDesertTerrainAndTrackMesh();
    this.buildGrandArenaSetpiece();
    this.buildDesertLandmarksAndCanyonArches();
  }

  private buildSkyAndBinarySuns(): void {
    this.skyGroup.name = 'tatooine-sky';

    // Warm Tatooine desert sky dome
    const domeGeo = new THREE.SphereGeometry(5200, 28, 18);
    const pos = domeGeo.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    const cZenith = new THREE.Color(0x3a74be);
    const cMid = new THREE.Color(0x9ec0dc);
    const cHoriz = new THREE.Color(0xf2d3a0);
    const cGround = new THREE.Color(0xd29c5e);
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const yn = clamp(pos.getY(i) / 5200, -1, 1);
      if (yn < 0) {
        tmp.copy(cHoriz).lerp(cGround, Math.min(1, -yn * 3));
      } else if (yn < 0.28) {
        tmp.copy(cHoriz).lerp(cMid, yn / 0.28);
      } else {
        tmp.copy(cMid).lerp(cZenith, (yn - 0.28) / 0.72);
      }
      cols[i * 3] = tmp.r;
      cols[i * 3 + 1] = tmp.g;
      cols[i * 3 + 2] = tmp.b;
    }
    domeGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const dome = new THREE.Mesh(
      domeGeo,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    );
    dome.renderOrder = -12;
    this.skyGroup.add(dome);

    // Iconic Twin Binary Suns of Tatooine (Tatoo I & Tatoo II)
    const glowTex = getSunGlowTex();
    const makeSun = (x: number, y: number, z: number, coreR: number, haloR: number, coreHex: number, haloHex: number) => {
      const disc = new THREE.Mesh(
        new THREE.SphereGeometry(coreR, 16, 12),
        new THREE.MeshBasicMaterial({ color: coreHex, fog: false, depthWrite: false }),
      );
      disc.position.set(x, y, z);
      disc.renderOrder = -11;

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: haloHex,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        }),
      );
      halo.position.set(x, y, z);
      halo.scale.set(haloR, haloR, 1);
      halo.renderOrder = -11;
      this.skyGroup.add(disc, halo);
    };

    makeSun(1850, 1720, 3400, 135, 960, 0xfffbe8, 0xffe09e);
    makeSun(2360, 1390, 3320, 96, 680, 0xffd292, 0xff943e);

    this.group.add(this.skyGroup);
  }

  private buildDesertTerrainAndTrackMesh(): void {
    const sandTex = getSandTrackTexture();
    const rockTex = getCanyonRockTexture();

    // Vast surrounding Dune Sea desert floor plane
    const desertTex = sandTex.clone();
    desertTex.repeat.set(160, 160);
    desertTex.needsUpdate = true;
    const desertFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(11000, 11000).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({
        map: desertTex,
        color: 0xdca86c,
        roughness: 0.92,
        metalness: 0.02,
      }),
    );
    desertFloor.position.y = 6.5;
    desertFloor.receiveShadow = true;
    this.group.add(desertFloor);

    // Continuous 9.8 km 3D Raceway Bed Ribbon + Flanking Banked Berms & Sandstone Canyon Cliff Walls!
    const n = this.samples.length;
    const roadPos = new Float32Array((n + 1) * 4 * 3);
    const roadUv = new Float32Array((n + 1) * 4 * 2);
    const roadIdx: number[] = [];

    const wallPos = new Float32Array((n + 1) * 6 * 3);
    const wallUv = new Float32Array((n + 1) * 6 * 2);
    const wallIdx: number[] = [];

    for (let i = 0; i <= n; i++) {
      const smp = this.samples[i % n];
      const vCoord = (i * (this.totalLen / n)) / 24;
      const hw = smp.halfWidth;

      // 4 road cross-section vertices: [-hw-3 (berm), -hw, +hw, +hw+3 (berm)]
      const offsets: [number, number, number][] = [
        [-hw - 3.5, 1.35, 0.0],
        [-hw, 0.0, 0.08],
        [hw, 0.0, 0.92],
        [hw + 3.5, 1.35, 1.0],
      ];
      for (let c = 0; c < 4; c++) {
        const [lat, dy, uCoord] = offsets[c];
        const vi = i * 4 + c;
        roadPos[vi * 3] = smp.x + smp.nx * lat;
        roadPos[vi * 3 + 1] = smp.y + dy;
        roadPos[vi * 3 + 2] = smp.z + smp.nz * lat;
        roadUv[vi * 2] = uCoord;
        roadUv[vi * 2 + 1] = vCoord;
      }

      // Flanking canyon walls: left outer plateau -> left cliff top -> left berm | right berm -> right cliff top -> right outer plateau
      const wh = smp.canyonWallH;
      const wallCross: [number, number, number][] = [
        [-hw - 44, wh * 0.82, 0.0],
        [-hw - 10.5, wh, 0.35],
        [-hw - 3.2, 1.1, 0.7],
        [hw + 3.2, 1.1, 0.7],
        [hw + 10.5, wh, 0.35],
        [hw + 44, wh * 0.82, 0.0],
      ];
      for (let c = 0; c < 6; c++) {
        const [lat, dy, uCoord] = wallCross[c];
        const wi = i * 6 + c;
        wallPos[wi * 3] = smp.x + smp.nx * lat;
        wallPos[wi * 3 + 1] = smp.y + dy;
        wallPos[wi * 3 + 2] = smp.z + smp.nz * lat;
        wallUv[wi * 2] = uCoord * 2;
        wallUv[wi * 2 + 1] = vCoord * 0.45;
      }

      if (i < n) {
        const r0 = i * 4;
        const r1 = (i + 1) * 4;
        for (let c = 0; c < 3; c++) {
          roadIdx.push(r0 + c, r1 + c, r0 + c + 1);
          roadIdx.push(r0 + c + 1, r1 + c, r1 + c + 1);
        }

        const w0 = i * 6;
        const w1 = (i + 1) * 6;
        // Left canyon wall (cols 0..1 and 1..2) + Right canyon wall (cols 3..4 and 4..5)
        for (const c of [0, 1, 3, 4]) {
          wallIdx.push(w0 + c, w1 + c, w0 + c + 1);
          wallIdx.push(w0 + c + 1, w1 + c, w1 + c + 1);
        }
      }
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('uv', new THREE.BufferAttribute(roadUv, 2));
    roadGeo.setIndex(roadIdx);
    roadGeo.computeVertexNormals();

    const roadTex = sandTex.clone();
    roadTex.needsUpdate = true;
    const roadMesh = new THREE.Mesh(
      roadGeo,
      new THREE.MeshStandardMaterial({
        map: roadTex,
        color: 0xe8c48c,
        roughness: 0.86,
        metalness: 0.04,
      }),
    );
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);

    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.BufferAttribute(wallPos, 3));
    wallGeo.setAttribute('uv', new THREE.BufferAttribute(wallUv, 2));
    wallGeo.setIndex(wallIdx);
    wallGeo.computeVertexNormals();

    const wallTex = rockTex.clone();
    wallTex.needsUpdate = true;
    const wallMesh = new THREE.Mesh(
      wallGeo,
      new THREE.MeshStandardMaterial({
        map: wallTex,
        color: 0xc98552,
        roughness: 0.88,
        metalness: 0.05,
        side: THREE.DoubleSide,
      }),
    );
    wallMesh.castShadow = !this.game.input.isMobile;
    wallMesh.receiveShadow = true;
    this.group.add(wallMesh);
  }

  private buildGrandArenaSetpiece(): void {
    const startSmp = this.samples[0];
    const arenaYaw = Math.atan2(startSmp.tx, startSmp.tz);

    const arena = new THREE.Group();
    arena.position.set(startSmp.x, startSmp.y, startSmp.z);
    arena.rotation.y = arenaYaw;

    const stoneLight = new THREE.MeshStandardMaterial({ color: 0xe2c496, roughness: 0.82, metalness: 0.05 });
    const stoneDark = new THREE.MeshStandardMaterial({ color: 0x9c7248, roughness: 0.85, metalness: 0.08 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x4c525c, roughness: 0.45, metalness: 0.62 });
    const bannerCols = [0xd63826, 0x2468c8, 0xe6a822, 0x289862];

    // Monumental Mos Espa Start / Finish Arch spanning the track at s = 0
    for (const s of [-1, 1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(7.5, 28, 9.5), stoneLight);
      pylon.position.set(s * 27.5, 14, 0);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(9.2, 3.6, 11.2), stoneDark);
      cap.position.set(s * 27.5, 29.2, 0);
      arena.add(pylon, cap);
    }
    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(62, 5.2, 6.4), steelMat);
    crossBeam.position.set(0, 26.2, 0);
    arena.add(crossBeam);

    // Checkered Boonta Eve Start/Finish line painted across the arena sand
    const lineStrip = new THREE.Mesh(
      new THREE.BoxGeometry(47, 0.14, 3.6),
      new THREE.MeshBasicMaterial({ color: 0xf4efe4 }),
    );
    lineStrip.position.set(0, 0.08, 0);
    arena.add(lineStrip);

    // 5 3D Holographic Start Signal Lamps across the timing bridge
    this.startLampMats = [];
    for (let i = 0; i < 5; i++) {
      const lm = new THREE.MeshBasicMaterial({ color: 0x2a1414 });
      this.startLampMats.push(lm);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.55, 12, 10), lm);
      lamp.position.set((i - 2) * 6.2, 26.2, -3.5);
      arena.add(lamp);
    }

    // Tiered Mos Espa Grandstands flanking 420 m of the Start/Finish straight!
    const tierCount = 36;
    const tierGeo = new THREE.BoxGeometry(10, 1, 22);
    const tierInst = new THREE.InstancedMesh(tierGeo, stoneLight, tierCount * 3);
    let tIdx = 0;
    for (const side of [-1, 1]) {
      for (let k = 0; k < 18; k++) {
        const tz = -170 + k * 21;
        for (let step = 0; step < 3; step++) {
          const h = 4.5 + step * 4.2;
          const lat = side * (31 + step * 5.2);
          _m4.compose(_v1.set(lat, h * 0.5, tz), _q1.identity(), _v2.set(1, h, 1));
          tierInst.setMatrixAt(tIdx++, _m4);
        }
        if (k % 2 === 0) {
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 11, 6), steelMat);
          pole.position.set(side * 30.5, 16, tz);
          const flag = new THREE.Mesh(
            new THREE.PlaneGeometry(3.4, 6.2),
            new THREE.MeshBasicMaterial({
              color: bannerCols[(k / 2 + (side > 0 ? 1 : 0)) % bannerCols.length],
              side: THREE.DoubleSide,
            }),
          );
          flag.position.set(side * 28.8, 17.5, tz);
          arena.add(pole, flag);
        }
      }
    }
    tierInst.instanceMatrix.needsUpdate = true;
    arena.add(tierInst);

    // Jabba's Royal Viewing Box Citadel overlooking the finish line
    const royalTower = new THREE.Mesh(new THREE.CylinderGeometry(11, 14, 34, 12), stoneLight);
    royalTower.position.set(-46, 17, 14);
    const royalDome = new THREE.Mesh(
      new THREE.SphereGeometry(10.8, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      stoneDark,
    );
    royalDome.position.set(-46, 34, 14);
    const royalShade = new THREE.Mesh(new THREE.BoxGeometry(16, 1.4, 18), steelMat);
    royalShade.position.set(-37, 27, 14);
    arena.add(royalTower, royalDome, royalShade);

    this.group.add(arena);
  }

  private buildDesertLandmarksAndCanyonArches(): void {
    const rockTex = getCanyonRockTexture();
    const mesaMat = new THREE.MeshStandardMaterial({
      map: rockTex,
      color: 0xc88450,
      roughness: 0.88,
      metalness: 0.04,
    });
    const darkRockMat = new THREE.MeshStandardMaterial({
      color: 0x8e5632,
      roughness: 0.9,
      metalness: 0.05,
    });
    const boneMat = new THREE.MeshStandardMaterial({
      color: 0xece3cf,
      roughness: 0.72,
      metalness: 0.04,
    });
    const rustMat = new THREE.MeshStandardMaterial({
      color: 0x6e4026,
      roughness: 0.78,
      metalness: 0.36,
    });

    // 1. Sector 2: 52 Sculpted Mushroom Mesa Rock Formations & Moisture Vaporators
    const stalkInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(3.2, 5.4, 1, 9), darkRockMat, 52);
    const capInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(11.5, 6.2, 1, 10), mesaMat, 52);
    for (let i = 0; i < 52; i++) {
      const frac = 0.13 + (i / 52) * 0.24;
      const idx = Math.floor(frac * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const side = i % 2 === 0 ? 1 : -1;
      const dist = smp.halfWidth + 20 + this.rnd() * 58;
      const mx = smp.x + smp.nx * side * dist;
      const mz = smp.z + smp.nz * side * dist;
      const h = 18 + this.rnd() * 24;
      const rScale = 0.7 + this.rnd() * 0.75;

      _m4.compose(_v1.set(mx, smp.y + h * 0.5, mz), _q1.identity(), _v2.set(rScale, h, rScale));
      stalkInst.setMatrixAt(i, _m4);
      _m4.compose(_v1.set(mx, smp.y + h + 3.5, mz), _q1.identity(), _v2.set(rScale * 1.15, 7.5, rScale * 1.15));
      capInst.setMatrixAt(i, _m4);
    }
    stalkInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    this.group.add(stalkInst, capInst);

    // 2. Sector 3: Beggar's Canyon Towering Pinch-Gates (narrow center slot rewards sideways Podracer tilt!)
    this.pinchPillars = [];
    const pinchFracs = [0.43, 0.50, 0.56];
    for (const pf of pinchFracs) {
      const idx = Math.floor(pf * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const yaw = Math.atan2(smp.tx, smp.tz);
      const gate = new THREE.Group();
      gate.position.set(smp.x, smp.y, smp.z);
      gate.rotation.y = yaw;

      // Twin sandstone monolith pillars leaving an ~8.0 m thrilling center squeeze (plus outer bypass gaps!)
      const pillarOffset = 6.2;
      const pillarR = 2.15;
      for (const s of [-1, 1]) {
        const pil = new THREE.Mesh(new THREE.CylinderGeometry(pillarR * 0.88, pillarR * 1.12, 46, 9), darkRockMat);
        pil.position.set(s * pillarOffset, 23, 0);
        gate.add(pil);

        this.pinchPillars.push({
          x: smp.x + smp.nx * (s * pillarOffset),
          y: smp.y,
          z: smp.z + smp.nz * (s * pillarOffset),
          radius: pillarR,
          height: 46,
        });
      }
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(30, 7, 9), mesaMat);
      lintel.position.set(0, 44, 0);
      gate.add(lintel);
      this.group.add(gate);
    }

    // 3. Sector 4: 7 Sweeping Natural Sandstone Sky-Arches & Canyon Jump Chevron Lights
    const archFracs = [0.61, 0.64, 0.67, 0.70, 0.73, 0.76, 0.79];
    const chevronMat = new THREE.MeshBasicMaterial({ color: 0x4ef2ff });
    for (let i = 0; i < archFracs.length; i++) {
      const idx = Math.floor(archFracs[i] * SAMPLE_COUNT) % SAMPLE_COUNT;
      const smp = this.samples[idx];
      const yaw = Math.atan2(smp.tx, smp.tz);
      const arch = new THREE.Mesh(
        new THREE.TorusGeometry(smp.halfWidth + 8, 4.6, 8, 22, Math.PI),
        mesaMat,
      );
      arch.position.set(smp.x, smp.y - 2, smp.z);
      arch.rotation.y = yaw;
      this.group.add(arch);

      // Glowing cyan repulsor markers on the Arch Canyon Jump Crest
      if (i === 2 || i === 3) {
        for (const s of [-1, 1]) {
          const beacon = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3.2, 4.5), chevronMat);
          beacon.position.set(
            smp.x + smp.nx * s * (smp.halfWidth - 1.5),
            smp.y + 1.6,
            smp.z + smp.nz * s * (smp.halfWidth - 1.5),
          );
          beacon.rotation.y = yaw;
          this.group.add(beacon);
        }
      }
    }

    // 4. Sector 5: Dune Sea Giant Krayt Dragon Ribcage Overpass & Abandoned Jawa Sandcrawler Monument!
    const kraytIdx = Math.floor(0.84 * SAMPLE_COUNT);
    const ks = this.samples[kraytIdx];
    const kYaw = Math.atan2(ks.tx, ks.tz);
    const kraytGrp = new THREE.Group();
    kraytGrp.position.set(ks.x, ks.y, ks.z);
    kraytGrp.rotation.y = kYaw;
    for (let r = 0; r < 9; r++) {
      const rz = (r - 4) * 9.5;
      for (const s of [-1, 1]) {
        const rib = new THREE.Mesh(
          new THREE.TorusGeometry(ks.halfWidth + 2, 1.15, 6, 14, Math.PI * 0.44),
          boneMat,
        );
        rib.position.set(s * 2, 0, rz);
        rib.rotation.z = s > 0 ? 0.08 : Math.PI - 0.08;
        if (s < 0) rib.scale.y = -1;
        kraytGrp.add(rib);
      }
    }
    this.group.add(kraytGrp);

    const crawlerIdx = Math.floor(0.89 * SAMPLE_COUNT);
    const cs = this.samples[crawlerIdx];
    const crawler = new THREE.Group();
    crawler.position.set(cs.x + cs.nx * (cs.halfWidth + 28), cs.y, cs.z + cs.nz * (cs.halfWidth + 28));
    crawler.rotation.y = Math.atan2(cs.tx, cs.tz) + 0.35;
    const crawlerHull = new THREE.Mesh(new THREE.BoxGeometry(18, 20, 44), rustMat);
    crawlerHull.position.y = 12;
    const crawlerNose = new THREE.Mesh(new THREE.BoxGeometry(17, 18, 12), rustMat);
    crawlerNose.position.set(0, 14, 25);
    crawlerNose.rotation.x = 0.24;
    crawler.add(crawlerHull, crawlerNose);
    this.group.add(crawler);
  }

  // ==========================================================================
  // 3 Rival AI Podracers (Sebulba, Gasgano, Mars Guo)
  // ==========================================================================

  private buildAIRacers(): void {
    this.aiRacers = [];
    const specs: {
      id: string;
      name: string;
      accent: string;
      primaryHex: number;
      secondaryHex: number;
      binderHex: number;
      plumeHex: number;
      nacelleSpan: number;
      nacelleLen: number;
      nacelleRad: number;
      splitX: boolean;
      basePace: number;
      cornerSkill: number;
    }[] = [
      {
        id: 'sebulba',
        name: 'SEBULBA',
        accent: '#ff8c38',
        primaryHex: 0xe8641c,
        secondaryHex: 0x262930,
        binderHex: 0xff44d8,
        plumeHex: 0xff7820,
        nacelleSpan: 2.15,
        nacelleLen: 5.4,
        nacelleRad: 0.82,
        splitX: true,
        basePace: 82.8,
        cornerSkill: 0.86,
      },
      {
        id: 'gasgano',
        name: 'GASGANO',
        accent: '#52f09a',
        primaryHex: 0x229958,
        secondaryHex: 0xe6b632,
        binderHex: 0x4ef6ff,
        plumeHex: 0x48e8ff,
        nacelleSpan: 1.72,
        nacelleLen: 4.9,
        nacelleRad: 0.64,
        splitX: false,
        basePace: 81.9,
        cornerSkill: 0.95,
      },
      {
        id: 'mars_guo',
        name: 'MARS GUO',
        accent: '#ff5e6c',
        primaryHex: 0xc62a32,
        secondaryHex: 0xd8dee8,
        binderHex: 0xd858ff,
        plumeHex: 0xff5a36,
        nacelleSpan: 1.95,
        nacelleLen: 5.2,
        nacelleRad: 0.74,
        splitX: false,
        basePace: 81.1,
        cornerSkill: 0.89,
      },
    ];

    for (const sp of specs) {
      const group = new THREE.Group();
      const chassis = new THREE.Group();
      group.add(chassis);

      const priM = toonMat(sp.primaryHex);
      const secM = toonMat(sp.secondaryHex);
      const darkM = toonMat(0x1c2028);
      const cableM = new THREE.MeshBasicMaterial({ color: 0x9aa6b8 });
      const plumeOuterM = new THREE.MeshBasicMaterial({
        color: sp.plumeHex,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const plumeCoreM = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      // Aft cockpit pod + pilot helmet
      const podBody = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.56, 1.55, 6, 10).rotateX(Math.PI / 2),
        priM,
      );
      podBody.position.set(0, 0.15, -2.5);
      addInkOutline(podBody, 1.04);
      const podTrim = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.35, 1.8), secM);
      podTrim.position.set(0, 0.12, -2.4);
      const pilotHead = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), secM);
      pilotHead.position.set(0, 0.68, -2.35);
      chassis.add(podBody, podTrim, pilotHead);

      const buildNacelle = (side: 1 | -1) => {
        const nac = new THREE.Group();
        nac.position.set(side * sp.nacelleSpan, 0.18, 3.8);

        const body = new THREE.Mesh(
          new THREE.CylinderGeometry(sp.nacelleRad * 0.88, sp.nacelleRad, sp.nacelleLen, 12).rotateX(Math.PI / 2),
          priM,
        );
        addInkOutline(body, 1.03);
        const cowl = new THREE.Mesh(
          new THREE.TorusGeometry(sp.nacelleRad * 0.96, 0.12, 8, 14),
          secM,
        );
        cowl.position.z = sp.nacelleLen * 0.5;
        nac.add(body, cowl);

        if (sp.splitX) {
          // Sebulba's iconic Split-X front intake scoops!
          for (const vAng of [0.62, -0.62]) {
            const vane = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.22, 1.8), secM);
            vane.position.set(0, 0, sp.nacelleLen * 0.34);
            vane.rotation.z = vAng;
            nac.add(vane);
          }
        }

        const fan = new THREE.Group();
        fan.position.z = sp.nacelleLen * 0.46;
        for (let b = 0; b < 4; b++) {
          const blade = new THREE.Mesh(new THREE.BoxGeometry(sp.nacelleRad * 1.7, 0.12, 0.06), darkM);
          blade.rotation.z = (b * Math.PI) / 4;
          fan.add(blade);
        }
        nac.add(fan);

        const plume = new THREE.Group();
        plume.position.z = -sp.nacelleLen * 0.5;
        const pOuter = new THREE.Mesh(
          new THREE.ConeGeometry(sp.nacelleRad * 0.82, 3.8, 10, 1, true).rotateX(-Math.PI / 2),
          plumeOuterM,
        );
        pOuter.position.z = -1.9;
        const pCore = new THREE.Mesh(
          new THREE.ConeGeometry(sp.nacelleRad * 0.42, 2.4, 8, 1, true).rotateX(-Math.PI / 2),
          plumeCoreM,
        );
        pCore.position.z = -1.2;
        plume.add(pOuter, pCore);
        nac.add(plume);

        // Steel tether cable connecting cockpit boom to rear of turbine nacelle
        const cable = new THREE.Mesh(
          new THREE.CylinderGeometry(0.035, 0.035, 4.4, 5).rotateX(Math.PI / 2),
          cableM,
        );
        cable.position.set(side * sp.nacelleSpan * 0.55, 0.16, 0.5);
        cable.rotation.y = side * -0.22;
        chassis.add(cable);

        chassis.add(nac);
        return { nac, fan, plume };
      };

      const leftN = buildNacelle(1);
      const rightN = buildNacelle(-1);

      // Crackling electric energy binder beam between the two front turbine nacelles!
      const binderPos = new Float32Array(9 * 3);
      const binderGeo = new THREE.BufferGeometry();
      binderGeo.setAttribute('position', new THREE.BufferAttribute(binderPos, 3));
      const binderLine = new THREE.Line(
        binderGeo,
        new THREE.LineBasicMaterial({ color: sp.binderHex }),
      );
      chassis.add(binderLine);

      this.group.add(group);
      this.aiRacers.push({
        id: sp.id,
        name: sp.name,
        accent: sp.accent,
        group,
        chassis,
        nacelleL: leftN.nac,
        nacelleR: rightN.nac,
        fanL: leftN.fan,
        fanR: rightN.fan,
        plumeL: leftN.plume,
        plumeR: rightN.plume,
        binderLine,
        binderPos,
        pos: new THREE.Vector3(),
        yaw: 0,
        roll: 0,
        pitch: 0,
        s: -14,
        speed: 0,
        laneOffset: 0,
        targetLane: 0,
        laneTimer: 2,
        basePace: sp.basePace,
        cornerSkill: sp.cornerSkill,
        boostBurstT: 0,
        boostCD: 4,
        fanAngle: 0,
        dustAcc: 0,
        finished: false,
        finishTime: 0,
      });
    }
  }

  // ==========================================================================
  // Fast Spatial-Grid Track Lookup & Floor Override
  // ==========================================================================

  private closestSampleIndex(x: number, z: number): number {
    const gx = Math.floor(x / GRID_CELL);
    const gz = Math.floor(z / GRID_CELL);
    let bestIdx = -1;
    let bestDSq = Infinity;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const key = (((gx + dx) + 4096) << 13) | (((gz + dz) + 4096) & 8191);
        const bucket = this.spatialGrid.get(key);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const idx = bucket[k];
          const smp = this.samples[idx];
          const dSq = (x - smp.x) * (x - smp.x) + (z - smp.z) * (z - smp.z);
          if (dSq < bestDSq) {
            bestDSq = dSq;
            bestIdx = idx;
          }
        }
      }
    }

    if (bestIdx >= 0) return bestIdx;

    // Fallback full scan if far outside track grid
    for (let i = 0; i < this.samples.length; i += 4) {
      const smp = this.samples[i];
      const dSq = (x - smp.x) * (x - smp.x) + (z - smp.z) * (z - smp.z);
      if (dSq < bestDSq) {
        bestDSq = dSq;
        bestIdx = i;
      }
    }
    return Math.max(0, bestIdx);
  }

  private sampleAtS(s: number): TrackSample {
    const n = this.samples.length;
    const wrapped = ((s % this.totalLen) + this.totalLen) % this.totalLen;
    const fIdx = (wrapped / this.totalLen) * n;
    const i0 = Math.floor(fIdx) % n;
    const i1 = (i0 + 1) % n;
    const t = fIdx - Math.floor(fIdx);
    const a = this.samples[i0];
    const b = this.samples[i1];
    return {
      s: wrapped,
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
      z: lerp(a.z, b.z, t),
      tx: lerp(a.tx, b.tx, t),
      ty: lerp(a.ty, b.ty, t),
      tz: lerp(a.tz, b.tz, t),
      nx: lerp(a.nx, b.nx, t),
      nz: lerp(a.nz, b.nz, t),
      halfWidth: lerp(a.halfWidth, b.halfWidth, t),
      curvature: lerp(a.curvature, b.curvature, t),
      canyonWallH: lerp(a.canyonWallH, b.canyonWallH, t),
    };
  }

  floorAt(x: number, z: number): number {
    if (!this.samples.length) return 10;
    const idx = this.closestSampleIndex(x, z);
    const cur = this.samples[idx];
    const next = this.samples[(idx + 1) % this.samples.length];
    const prev = this.samples[(idx - 1 + this.samples.length) % this.samples.length];

    // Project onto local tangent for sub-sample smooth longitudinal elevation!
    const dx = x - cur.x;
    const dz = z - cur.z;
    const along = dx * cur.tx + dz * cur.tz;
    const stepLen = this.totalLen / this.samples.length;
    let baseH = cur.y;
    if (along >= 0) {
      baseH = lerp(cur.y, next.y, clamp(along / stepLen, 0, 1));
    } else {
      baseH = lerp(cur.y, prev.y, clamp(-along / stepLen, 0, 1));
    }

    const lat = Math.abs(dx * cur.nx + dz * cur.nz);
    if (lat <= cur.halfWidth) return baseH;
    const over = lat - cur.halfWidth;
    if (over <= 3.5) {
      return baseH + (over / 3.5) * 1.35;
    }
    return baseH + 1.35 + Math.min(24, (over - 3.5) * 1.6);
  }

  // ==========================================================================
  // Per-Frame Simulation: Countdown, AI Racers, Wall Containment & Standings
  // ==========================================================================

  update(dt: number): void {
    if (!this.active || !this.built) return;
    const clampedDt = Math.min(dt, 0.05);
    this.wallScrapeCD = Math.max(0, this.wallScrapeCD - clampedDt);

    // Keep desert sky dome & binary suns centered on camera
    this.skyGroup.position.set(this.game.camera.position.x, 0, this.game.camera.position.z);

    // 1. 3 - 2 - 1 - GO! Boonta Eve Starting Grid Countdown
    if (this.countdown > 0) {
      this.countdown -= clampedDt;
      const secLeft = Math.ceil(Math.max(0, this.countdown));
      if (secLeft < this.lastBeepSec && secLeft >= 1 && secLeft <= 3) {
        this.lastBeepSec = secLeft;
        this.playRaceHorn(false);
        const lit = 4 - secLeft; // 3->1, 2->2, 1->3..4
        for (let i = 0; i < this.startLampMats.length; i++) {
          this.startLampMats[i].color.setHex(i < lit + 1 ? 0xff3628 : 0x2a1414);
        }
      }
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.goFlashT = 1.35;
        this.playRaceHorn(true);
        for (const m of this.startLampMats) m.color.setHex(0x38ff7a);
        this.game.hud?.toast('BOONTA EVE CLASSIC - GO!', '#5ef59a');
        this.game.input.rumble(220, 0.45, 0.7);
      } else {
        // Animate AI turbine idle spin & crackling binders on the starting grid
        for (const r of this.aiRacers) this.placeAIAtS(r, clampedDt);
        return;
      }
    }

    if (this.goFlashT > 0) this.goFlashT = Math.max(0, this.goFlashT - clampedDt);
    if (!this.playerFinished) {
      this.elapsed += clampedDt;
    }

    // 2. Track Player Unwrapped Progress, Canyon Wall Containment & Pinch-Gate Collisions
    const pod = this.playerPod;
    if (pod && !pod.destroyed) {
      this.updatePlayerTrackContainment(pod, clampedDt);
    }

    // 3. Update All 3 Rival AI Podracers + Pod-to-Pod Capsule Bumping
    for (let i = 0; i < this.aiRacers.length; i++) {
      this.updateAIRacer(this.aiRacers[i], clampedDt);
    }
    this.resolvePodCollisions();

    // 4. Trigger Finish Modal shortly after crossing the Mos Espa Grand Arena Finish Line
    if (this.playerFinished && !this.finishModalShown) {
      this.finishDelayT += clampedDt;
      if (this.finishDelayT >= 1.25) {
        this.finishModalShown = true;
        this.onRaceFinish?.(this.getStatus());
      }
    }
  }

  private playRaceHorn(isGo: boolean): void {
    const ext = this.game.audio as unknown as {
      uiBeep?: (freq?: number, dur?: number) => void;
      afterburnerStart?: () => void;
    };
    if (isGo) {
      ext.afterburnerStart?.();
    } else if (ext.uiBeep) {
      ext.uiBeep(520, 0.11);
    }
  }

  private updatePlayerTrackContainment(pod: Podracer, dt: number): void {
    const idx = this.closestSampleIndex(pod.pos.x, pod.pos.z);
    const smp = this.samples[idx];
    const n = this.samples.length;

    // Unwrap delta index smoothly so progress advances monotonically toward 9,800 m
    let dIdx = idx - this.playerLastSampleIdx;
    if (dIdx > n / 2) dIdx -= n;
    else if (dIdx < -n / 2) dIdx += n;

    if (Math.abs(dIdx) < n / 4) {
      this.playerLastSampleIdx = idx;
      const stepLen = this.totalLen / n;
      const dx = pod.pos.x - smp.x;
      const dz = pod.pos.z - smp.z;
      const subAlong = clamp(dx * smp.tx + dz * smp.tz, -stepLen, stepLen);
      this.playerUnwrappedS += dIdx * stepLen;
      // Gently snap unwrapped s to exact arc-length within current lap
      const lapTurn = Math.round((this.playerUnwrappedS - smp.s) / this.totalLen);
      this.playerUnwrappedS = lapTurn * this.totalLen + smp.s + subAlong;

      const cp = Math.floor(clamp(this.playerUnwrappedS / this.totalLen, 0, 0.999) * 20);
      if (cp === this.playerMaxCheckpoint + 1) {
        this.playerMaxCheckpoint = cp;
      }
    }

    // Check Finish Line (full 9,800 m Boonta Eve circuit completed with checkpoints verified!)
    if (!this.playerFinished && this.playerMaxCheckpoint >= 17 && this.playerUnwrappedS >= this.totalLen) {
      this.playerFinished = true;
      this.playerFinishTime = this.elapsed;
      const st = this.getStatus();
      const ord = st.place === 1 ? '1ST' : st.place === 2 ? '2ND' : st.place === 3 ? '3RD' : '4TH';
      this.game.hud?.toast(`FINISH! ${ord} PLACE (${this.formatTime(this.playerFinishTime)})`, st.place === 1 ? '#5ef59a' : '#ffd84f');
      this.game.hud?.flare('#ffd868', 0.65, 0.5, 0.45, 0.6);
      this.game.input.rumble(380, 0.55, 0.85);
    }

    // Soft sandstone canyon wall containment (respects sideways Podracer tilt narrowing!)
    const dx = pod.pos.x - smp.x;
    const dz = pod.pos.z - smp.z;
    const lat = dx * smp.nx + dz * smp.nz;
    const podRoll = (pod.tilt ?? 0) * 1.35;
    const tiltNarrow = 1.75 * Math.abs(Math.cos(podRoll)) + 0.85;
    const maxLat = Math.max(4.5, smp.halfWidth + 1.2 - tiltNarrow);

    if (Math.abs(lat) > maxLat) {
      const sign = lat >= 0 ? 1 : -1;
      const pen = Math.abs(lat) - maxLat;
      pod.pos.x -= smp.nx * sign * pen;
      pod.pos.z -= smp.nz * sign * pen;

      // Redirect velocity cleanly along canyon wall tangent instead of getting stuck
      const vNorm = pod.vel.x * smp.nx * sign + pod.vel.z * smp.nz * sign;
      if (vNorm > 0) {
        pod.vel.x -= smp.nx * sign * vNorm * 1.18;
        pod.vel.z -= smp.nz * sign * vNorm * 1.18;
        pod.vel.multiplyScalar(0.96);
        if (vNorm > 12 && this.wallScrapeCD <= 0) {
          this.wallScrapeCD = 0.16;
          pod.integrity = Math.max(12, pod.integrity - Math.min(9, vNorm * 0.18));
          this.game.fx.burst(pod.pos.clone().setY(pod.pos.y + 0.5), 0xffb24c, 12, 8, { life: 0.28 });
          this.game.input.rumble(90, 0.35, 0.5);
        }
      }
    }

    // Beggar's Canyon Pinch-Pillar collision (tilting sideways shrinks `podSpan` from 2.65 m -> 0.92 m!)
    const podSpan = 1.75 * Math.abs(Math.cos(podRoll)) + 0.88;
    for (let i = 0; i < this.pinchPillars.length; i++) {
      const pil = this.pinchPillars[i];
      const px = pod.pos.x - pil.x;
      const pz = pod.pos.z - pil.z;
      const minR = pil.radius + podSpan;
      const dSq = px * px + pz * pz;
      if (dSq < minR * minR && pod.pos.y < pil.y + pil.height) {
        const d = Math.sqrt(Math.max(1e-4, dSq));
        const nx = px / d;
        const nz = pz / d;
        const pen = minR - d;
        pod.pos.x += nx * pen;
        pod.pos.z += nz * pen;
        const vn = pod.vel.x * nx + pod.vel.z * nz;
        if (vn < 0) {
          pod.vel.x -= nx * vn * 1.25;
          pod.vel.z -= nz * vn * 1.25;
          pod.vel.multiplyScalar(0.84);
          if (this.wallScrapeCD <= 0) {
            this.wallScrapeCD = 0.22;
            pod.integrity = Math.max(10, pod.integrity - 10);
            this.game.fx.burst(pod.pos.clone().setY(pod.pos.y + 0.6), 0xff9234, 18, 10, { life: 0.34 });
            this.game.cam.shake(0.28);
            this.game.input.rumble(140, 0.5, 0.75);
          }
        }
      }
    }

    // Desert sand dust rooster-tail behind player's roaring turbines!
    if (dt > 0 && pod.speed > 26 && Math.random() < Math.min(1, dt * 28)) {
      _v1.set(
        pod.pos.x - Math.sin(pod.yaw) * 3.5 + (Math.random() - 0.5) * 2.6,
        pod.pos.y - 0.8,
        pod.pos.z - Math.cos(pod.yaw) * 3.5 + (Math.random() - 0.5) * 2.6,
      );
      this.game.fx.burst(_v1, 0xd8ad74, 2, 4.5, { life: 0.45, gravity: 1.5, up: 1.8, drag: 2.2 });
    }
  }

  private updateAIRacer(r: AIRacer, dt: number): void {
    const smp = this.sampleAtS(r.s);
    const aheadSmp = this.sampleAtS(r.s + 55);

    // Corner speed modulation + periodic boost bursts + fair rubber-banding (~118-124s lap time)
    const curvMag = Math.min(1, Math.abs(aheadSmp.curvature) * 3.2);
    let targetSpd = r.basePace * (1 - curvMag * (0.24 - (r.cornerSkill - 0.85) * 0.4));

    r.boostCD -= dt;
    if (r.boostCD <= 0 && curvMag < 0.22) {
      r.boostBurstT = 1.8 + this.rnd() * 1.1;
      r.boostCD = 6.2 + this.rnd() * 3.5;
    }
    if (r.boostBurstT > 0) {
      r.boostBurstT = Math.max(0, r.boostBurstT - dt);
      targetSpd += 17.5;
    }

    // Gentle rubber-banding relative to player so all 3 rivals stay competitive & visible
    if (!r.finished && !this.playerFinished) {
      const gap = r.s - this.playerUnwrappedS; // >0 means AI is ahead of player
      if (gap > 95) {
        targetSpd -= clamp((gap - 95) * 0.055, 0, 8.5);
      } else if (gap < -85) {
        targetSpd += clamp((-85 - gap) * 0.065, 0, 10.5);
      }
    }

    r.speed = damp(r.speed, targetSpd, 3.4, dt);
    r.s += r.speed * dt;

    if (!r.finished && r.s >= this.totalLen) {
      r.finished = true;
      r.finishTime = this.elapsed;
    }

    // Dynamic racing lane selection (threads center slot in Beggar's Canyon!)
    const frac = (((r.s % this.totalLen) + this.totalLen) % this.totalLen) / this.totalLen;
    const inPinchZone =
      Math.abs(frac - 0.43) < 0.018 ||
      Math.abs(frac - 0.50) < 0.018 ||
      Math.abs(frac - 0.56) < 0.018;

    r.laneTimer -= dt;
    if (inPinchZone) {
      r.targetLane = 0; // Thread the Beggar's Canyon pinch gate while tilting sideways!
    } else if (r.laneTimer <= 0) {
      r.laneTimer = 2.4 + this.rnd() * 2.8;
      const safeSpan = Math.max(3, smp.halfWidth - 6.5);
      r.targetLane = (this.rnd() * 2 - 1) * safeSpan * 0.65;
    }
    r.laneOffset = damp(r.laneOffset, clamp(r.targetLane, -(smp.halfWidth - 4.5), smp.halfWidth - 4.5), 2.6, dt);

    // Bank into corners & dramatically tilt sideways (~70 deg) through Beggar's Canyon pinch gates!
    const bankRoll = clamp(-smp.curvature * 1.45, -0.52, 0.52);
    const wantRoll = inPinchZone ? (r.id === 'gasgano' ? -1.18 : 1.18) : bankRoll;
    r.roll = damp(r.roll, wantRoll, 7.5, dt);
    r.pitch = damp(r.pitch, clamp(-smp.ty * 0.75, -0.32, 0.32), 7, dt);

    this.placeAIAtS(r, dt);
  }

  private placeAIAtS(r: AIRacer, dt: number): void {
    const smp = this.sampleAtS(r.s);
    const wx = smp.x + smp.nx * r.laneOffset;
    const wz = smp.z + smp.nz * r.laneOffset;
    const wy = smp.y + 1.28 + Math.sin(this.game.time * 4.2 + r.s * 0.05) * 0.08;
    r.pos.set(wx, wy, wz);
    r.yaw = Math.atan2(smp.tx, smp.tz);

    r.group.position.copy(r.pos);
    r.group.rotation.set(0, r.yaw, 0);

    const rollLift = Math.abs(Math.sin(r.roll)) * 1.15;
    r.chassis.position.set(0, rollLift, 0);
    r.chassis.rotation.set(r.pitch, 0, r.roll);

    r.fanAngle += (12 + r.speed * 0.36) * dt;
    r.fanL.rotation.z = r.fanAngle;
    r.fanR.rotation.z = -r.fanAngle;

    const boostScale = r.boostBurstT > 0 ? 1.55 : 0.95 + (r.speed / 95) * 0.35;
    const flick = 0.9 + Math.sin(this.game.time * 46 + r.fanAngle) * 0.12;
    r.plumeL.scale.set(1, 1, boostScale * flick);
    r.plumeR.scale.set(1, 1, boostScale * flick);

    // Update crackling electric energy binder line between left & right front engine tips
    const lx = r.nacelleL.position.x;
    const rx = r.nacelleR.position.x;
    const by = r.nacelleL.position.y;
    const bz = r.nacelleL.position.z + 2.3;
    for (let k = 0; k <= 8; k++) {
      const u = k / 8;
      const jitter = k === 0 || k === 8 ? 0 : (Math.random() - 0.5) * 0.18;
      r.binderPos[k * 3] = lerp(rx, lx, u);
      r.binderPos[k * 3 + 1] = by + jitter;
      r.binderPos[k * 3 + 2] = bz + jitter * 0.6;
    }
    (r.binderLine.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // Sand rooster-tail behind nearby AI Podracers
    if (dt > 0 && r.speed > 25 && r.pos.distanceToSquared(this.game.camera.position) < 260 * 260) {
      r.dustAcc += dt;
      if (r.dustAcc >= 0.055) {
        r.dustAcc = 0;
        _v3.set(
          r.pos.x - smp.tx * 3.8,
          smp.y + 0.35,
          r.pos.z - smp.tz * 3.8,
        );
        this.game.fx.burst(_v3, 0xd8ad74, 2, 4.2, { life: 0.42, gravity: 1.2, up: 1.6, drag: 2.2 });
      }
    }
  }

  private resolvePodCollisions(): void {
    const pod = this.playerPod;
    if (pod && !pod.destroyed) {
      for (let i = 0; i < this.aiRacers.length; i++) {
        const ai = this.aiRacers[i];
        const dx = pod.pos.x - ai.pos.x;
        const dz = pod.pos.z - ai.pos.z;
        const minR = 4.2;
        const dSq = dx * dx + dz * dz;
        if (dSq < minR * minR && Math.abs(pod.pos.y - ai.pos.y) < 3.4) {
          const d = Math.sqrt(Math.max(1e-4, dSq));
          const nx = dx / d;
          const nz = dz / d;
          const push = (minR - d) * 0.65;
          pod.pos.x += nx * push;
          pod.pos.z += nz * push;
          ai.laneOffset -= (nx * Math.cos(ai.yaw) - nz * Math.sin(ai.yaw)) * push * 0.5;
          if (this.wallScrapeCD <= 0) {
            this.wallScrapeCD = 0.22;
            _v1.copy(pod.pos).add(ai.pos).multiplyScalar(0.5);
            this.game.fx.burst(_v1, 0x70f0ff, 14, 9, { life: 0.26 });
            this.game.input.rumble(100, 0.38, 0.55);
          }
        }
      }
    }

    // Keep AI rivals from overlapping each other laterally
    for (let i = 0; i < this.aiRacers.length; i++) {
      for (let j = i + 1; j < this.aiRacers.length; j++) {
        const a = this.aiRacers[i];
        const b = this.aiRacers[j];
        if (Math.abs(a.s - b.s) < 7.5 && Math.abs(a.laneOffset - b.laneOffset) < 4.2) {
          const dir = a.laneOffset >= b.laneOffset ? 1 : -1;
          a.laneOffset += dir * 0.22;
          b.laneOffset -= dir * 0.22;
        }
      }
    }
  }

  // ==========================================================================
  // Public Race Telemetry & Standings Snapshot for HUD & Finish Modal
  // ==========================================================================

  private getSectorName(frac: number): string {
    if (frac < 0.13 || frac > 0.94) return 'MOS ESPA GRAND ARENA';
    if (frac < 0.36) return 'MUSHROOM MESA FLATS';
    if (frac < 0.60) return 'BEGGARS CANYON GORGE';
    if (frac < 0.78) return 'ARCH CANYON & JAG CRAG';
    return 'DUNE SEA STRAIGHT';
  }

  formatTime(sec: number): string {
    const s = Math.max(0, sec);
    const m = Math.floor(s / 60);
    const rem = s - m * 60;
    const whole = Math.floor(rem);
    const tenths = Math.floor((rem - whole) * 10);
    return `${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
  }

  getStatus(): PodraceStatus {
    const entries: {
      name: string;
      isPlayer: boolean;
      s: number;
      finished: boolean;
      finishTime: number;
      accent: string;
    }[] = [
      {
        name: 'ANAKIN (YOU)',
        isPlayer: true,
        s: this.playerUnwrappedS,
        finished: this.playerFinished,
        finishTime: this.playerFinishTime,
        accent: '#66ecff',
      },
    ];

    for (const r of this.aiRacers) {
      entries.push({
        name: r.name,
        isPlayer: false,
        s: r.s,
        finished: r.finished,
        finishTime: r.finishTime,
        accent: r.accent,
      });
    }

    entries.sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.s - a.s;
    });

    let playerPlace = 1;
    const standings: PodraceRivalStanding[] = entries.map((e, idx) => {
      const place = idx + 1;
      if (e.isPlayer) playerPlace = place;
      return {
        name: e.name,
        isPlayer: e.isPlayer,
        place,
        progressPct: clamp((e.s / this.totalLen) * 100, 0, 100),
        gapMeters: Math.round(e.s - this.playerUnwrappedS),
        finished: e.finished,
        finishTime: e.finishTime,
        accent: e.accent,
      };
    });

    const pct = this.playerFinished ? 100 : clamp((this.playerUnwrappedS / this.totalLen) * 100, 0, 100);
    const frac = clamp(this.playerUnwrappedS / this.totalLen, 0, 1);

    return {
      active: this.active,
      countdown: this.countdown,
      goFlashT: this.goFlashT,
      elapsed: this.playerFinished ? this.playerFinishTime : this.elapsed,
      place: playerPlace,
      totalRacers: 4,
      progressPct: pct,
      sectorName: this.getSectorName(frac),
      finished: this.playerFinished,
      finishTime: this.playerFinishTime,
      standings,
    };
  }
}
