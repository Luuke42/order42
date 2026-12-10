import * as THREE from 'three';
import type { Game } from '../game';
import type { Bolt } from '../fx/bolts';
import { addInkOutline, toonMat } from '../core/toon';
import { clamp, distPointSeg3, lerp, mulberry32, smoothstep } from '../core/math';
import { buildAWingMesh, buildTieInterceptorMesh } from '../entities/shipMeshes';

export const SPACE_START_ALT = 300;
export const SPACE_FULL_ALT = 720;
export const ORBIT_Y = 1080;

export interface SpaceTarget {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  alive: boolean;
  radius: number;
  name: string;
  isCapitalPart?: boolean;
  damage(n: number): void;
}

export interface SpaceBattleStatus {
  enemyFighters: number;
  friendlyFighters: number;
  sdSystems: number;
  sdSystemsTotal: number;
  kills: number;
  sdHullPct: number;
  sdDestroyed: boolean;
  frigatesAlive: number;
  frigatesTotal: number;
}

// Reusable scratch math objects (isolated per subsystem so nested calls never alias!)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _colLocal = new THREE.Vector3();
const _frigLocal = new THREE.Vector3();
const _boltDir = new THREE.Vector3();
const _rayEnd = new THREE.Vector3();
const _hitNorm = new THREE.Vector3();
const _debrisPos = new THREE.Vector3();
const _debrisDir = new THREE.Vector3();
const _sfDesired = new THREE.Vector3();
const _sfTmpA = new THREE.Vector3();
const _sfTmpB = new THREE.Vector3();
const _sfAvoid = new THREE.Vector3();
const _sfPlayerVel = new THREE.Vector3();
const _sfOrigin = new THREE.Vector3(0, 0, 0);
const _prevFwd = new THREE.Vector3();
const _fwdUnit = new THREE.Vector3(0, 0, 1);
const _upUnit = new THREE.Vector3(0, 1, 0);
const _mat4 = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _debrisQuat = new THREE.Quaternion();
const _c1 = new THREE.Color();
const _swColA = new THREE.Color();
const _swColB = new THREE.Color();

const COL_SKY_LOW = new THREE.Color(0x9cc6e8);
const COL_SKY_MID = new THREE.Color(0x0b1634);
const COL_SKY_SPACE = new THREE.Color(0x02040a);
const COL_FOG_LOW = new THREE.Color(0xbcd3e6);
const COL_HEMI_SKY_LOW = new THREE.Color(0xd6ecff);
const COL_HEMI_SKY_SPACE = new THREE.Color(0x88b4ff);
const COL_HEMI_GND_LOW = new THREE.Color(0x7a6a55);
const COL_HEMI_GND_SPACE = new THREE.Color(0x1b2844);

function createIonPlume(radius: number, length: number, coreHex = 0xdffbff, outerHex = 0x2ec4ff): THREE.Mesh {
  const outerMat = new THREE.MeshBasicMaterial({
    color: outerHex,
    transparent: true,
    opacity: 0.56,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const coreMat = new THREE.MeshBasicMaterial({
    color: coreHex,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const outer = new THREE.Mesh(
    new THREE.ConeGeometry(radius, length, 14, 1, true).translate(0, length / 2, 0).rotateX(-Math.PI / 2),
    outerMat,
  );
  const core = new THREE.Mesh(
    new THREE.ConeGeometry(radius * 0.56, length * 0.65, 12).translate(0, (length * 0.65) / 2, 0).rotateX(-Math.PI / 2),
    coreMat,
  );
  outer.add(core);
  return outer;
}

let _sharedShockRingTex: THREE.CanvasTexture | null = null;
function getShockRingTexture(): THREE.CanvasTexture {
  if (_sharedShockRingTex) return _sharedShockRingTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 16;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0.0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.28, 'rgba(255,230,170,0.45)');
  grad.addColorStop(0.58, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.82, 'rgba(255,215,140,0.72)');
  grad.addColorStop(1.0, 'rgba(255,140,40,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 16);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _sharedShockRingTex = tex;
  return tex;
}

function createRadialShockRingGeo(innerR = 0.56, outerR = 1.0, segs = 64): THREE.RingGeometry {
  const g = new THREE.RingGeometry(innerR, outerR, segs, 1);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  const span = Math.max(1e-4, outerR - innerR);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i));
    uv.setXY(i, clamp((r - innerR) / span, 0, 1), 0.5);
  }
  return g;
}

// ============================================================================
// Expanding 3D Plasma / Hyperspace Shockwave Sphere + Tilted Shockwave Ring
// ============================================================================
class ShockwaveEffect {
  readonly group = new THREE.Group();
  private readonly coreSphere: THREE.Mesh;
  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly plasmaSphere: THREE.Mesh;
  private readonly plasmaMat: THREE.MeshBasicMaterial;
  private readonly ringPivot = new THREE.Group();
  private readonly ringMesh: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly rimTorus: THREE.Mesh;
  private readonly rimMat: THREE.MeshBasicMaterial;

  private active = false;
  private timer = 0;
  private duration = 1.5;
  private minSphere = 10;
  private maxSphere = 120;
  private minRing = 12;
  private maxRing = 160;
  private mode: 'plasma' | 'hyperspace' = 'plasma';

  constructor(parent: THREE.Group) {
    this.coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.coreSphere = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), this.coreMat);
    this.coreSphere.frustumCulled = false;

    this.plasmaMat = new THREE.MeshBasicMaterial({
      color: 0xffe498,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.plasmaSphere = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), this.plasmaMat);
    this.plasmaSphere.frustumCulled = false;

    this.ringMat = new THREE.MeshBasicMaterial({
      map: getShockRingTexture(),
      color: 0xfff0b8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.ringMesh = new THREE.Mesh(createRadialShockRingGeo(0.55, 1.0, 64), this.ringMat);
    this.ringMesh.frustumCulled = false;

    this.rimMat = new THREE.MeshBasicMaterial({
      color: 0xfff8dc,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.rimTorus = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.026, 10, 64), this.rimMat);
    this.rimTorus.frustumCulled = false;

    this.ringPivot.add(this.ringMesh, this.rimTorus);
    this.group.add(this.coreSphere, this.plasmaSphere, this.ringPivot);
    this.group.visible = false;
    this.group.renderOrder = 6;
    parent.add(this.group);
  }

  triggerPlasma(
    pos: THREE.Vector3,
    opts: {
      minSphere: number;
      maxSphere: number;
      minRing: number;
      maxRing: number;
      duration: number;
      tiltX?: number;
      tiltY?: number;
      tiltZ?: number;
    },
  ) {
    this.active = true;
    this.mode = 'plasma';
    this.timer = 0;
    this.duration = Math.max(0.2, opts.duration);
    this.minSphere = opts.minSphere;
    this.maxSphere = opts.maxSphere;
    this.minRing = opts.minRing;
    this.maxRing = opts.maxRing;
    this.group.position.copy(pos);
    this.ringPivot.rotation.set(
      (opts.tiltX ?? 0.24) + Math.PI / 2,
      opts.tiltY ?? 0.22,
      opts.tiltZ ?? 0.32,
    );
    this.group.visible = true;
    this.applyFrame(0);
  }

  triggerHyperspace(pos: THREE.Vector3, yaw: number, maxRadius: number, duration = 0.65) {
    this.active = true;
    this.mode = 'hyperspace';
    this.timer = 0;
    this.duration = Math.max(0.18, duration);
    this.minSphere = maxRadius * 0.12;
    this.maxSphere = maxRadius * 0.72;
    this.minRing = maxRadius * 0.15;
    this.maxRing = maxRadius;
    this.group.position.copy(pos);
    this.ringPivot.rotation.set(0.12, yaw, 0.08);
    this.group.visible = true;
    this.applyFrame(0);
  }

  private applyFrame(u: number) {
    // Fast explosive expansion curve (decelerating smoothly like a blast front in vacuum)
    const expand = 1 - Math.pow(1 - u, 2.35);
    const fade = Math.pow(Math.max(0, 1 - u), 1.45);
    const coreFade = Math.pow(Math.max(0, 1 - Math.min(1, u * 1.65)), 1.7);

    const sphereR = lerp(this.minSphere, this.maxSphere, expand);
    const ringR = lerp(this.minRing, this.maxRing, expand);

    this.coreSphere.scale.setScalar(Math.max(0.1, sphereR * 0.62));
    this.plasmaSphere.scale.setScalar(Math.max(0.1, sphereR));
    this.ringPivot.scale.setScalar(Math.max(0.1, ringR));

    if (this.mode === 'plasma') {
      // Blinding white-gold -> incandescent gold -> fiery plasma orange
      if (u < 0.35) {
        _swColA.setHex(0xfffef2).lerp(_swColB.setHex(0xffcf56), u / 0.35);
      } else {
        _swColA.setHex(0xffcf56).lerp(_swColB.setHex(0xff5216), (u - 0.35) / 0.65);
      }
      this.coreMat.color.setHex(0xffffff);
      this.coreMat.opacity = coreFade * 0.95;
      this.plasmaMat.color.copy(_swColA);
      this.plasmaMat.opacity = fade * 0.68;
      this.ringMat.color.copy(_swColA);
      this.ringMat.opacity = fade * 0.96;
      this.rimMat.color.setHex(u < 0.3 ? 0xffffff : 0xffb848);
      this.rimMat.opacity = fade * 0.92;
    } else {
      // Crisp cyan-white hyperspace exit shockwave
      _swColA.setHex(0xf2ffff).lerp(_swColB.setHex(0x36dcff), u);
      this.coreMat.color.setHex(0xeaffff);
      this.coreMat.opacity = coreFade * 0.88;
      this.plasmaMat.color.copy(_swColA);
      this.plasmaMat.opacity = fade * 0.46;
      this.ringMat.color.copy(_swColA);
      this.ringMat.opacity = fade * 0.92;
      this.rimMat.color.setHex(0x88f8ff);
      this.rimMat.opacity = fade * 0.9;
    }
  }

  update(dt: number) {
    if (!this.active) return;
    this.timer += dt;
    const u = clamp(this.timer / this.duration, 0, 1);
    if (u >= 1) {
      this.active = false;
      this.group.visible = false;
      return;
    }
    this.applyFrame(u);
  }

  hide() {
    this.active = false;
    this.group.visible = false;
  }
}

// ============================================================================
// Deflector Shield Impact Ripple Pool (Cyan Energy Flashes on Shielded SD Hull)
// ============================================================================
interface ShieldRippleSlot {
  group: THREE.Group;
  discMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  t: number;
  dur: number;
  maxScale: number;
  active: boolean;
}

class ShieldRipplePool {
  private readonly slots: ShieldRippleSlot[] = [];
  private cursor = 0;

  constructor(parent: THREE.Group, capacity = 10) {
    const discGeo = new THREE.CircleGeometry(1, 24);
    const ringGeo = new THREE.TorusGeometry(0.95, 0.06, 8, 28);
    for (let i = 0; i < capacity; i++) {
      const discMat = new THREE.MeshBasicMaterial({
        color: 0x46f0ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xb0fcff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const g = new THREE.Group();
      const disc = new THREE.Mesh(discGeo, discMat);
      const ring = new THREE.Mesh(ringGeo, ringMat);
      g.add(disc, ring);
      g.visible = false;
      g.renderOrder = 5;
      parent.add(g);
      this.slots.push({ group: g, discMat, ringMat, t: 0, dur: 0.32, maxScale: 14, active: false });
    }
  }

  spawn(pos: THREE.Vector3, normal: THREE.Vector3, maxScale = 14, dur = 0.32) {
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % this.slots.length;
    slot.active = true;
    slot.t = 0;
    slot.dur = dur;
    slot.maxScale = maxScale;
    slot.group.position.copy(pos).addScaledVector(normal, 0.75);
    slot.group.quaternion.setFromUnitVectors(_fwdUnit, normal);
    slot.group.scale.setScalar(maxScale * 0.22);
    slot.discMat.opacity = 0.52;
    slot.ringMat.opacity = 0.95;
    slot.group.visible = true;
  }

  update(dt: number) {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      s.t += dt;
      const u = s.t / s.dur;
      if (u >= 1) {
        s.active = false;
        s.group.visible = false;
        continue;
      }
      const expand = 0.22 + 0.78 * (1 - Math.pow(1 - u, 2.2));
      s.group.scale.setScalar(s.maxScale * expand);
      s.discMat.opacity = (1 - u) * (1 - u) * 0.52;
      s.ringMat.opacity = (1 - u) * 0.95;
    }
  }
}

// ============================================================================
// Spinning Cel-Shaded Hull Debris Chunk (Frigate & Star Destroyer Breakup)
// ============================================================================
interface HullDebrisChunk {
  group: THREE.Group;
  homeOffset: THREE.Vector3;
  outDir: THREE.Vector3;
  vel: THREE.Vector3;
  rotAxis: THREE.Vector3;
  rotSpeed: number;
  baseSpeed: number;
  trailSpread: number;
  trailAcc: number;
  life: number;
  maxLife: number;
  active: boolean;
}

function launchDebrisChunks(
  chunks: HullDebrisChunk[],
  shipGroup: THREE.Group,
  rnd: () => number,
  minLife: number,
  maxLife: number,
) {
  shipGroup.updateWorldMatrix(true, false);
  shipGroup.getWorldQuaternion(_debrisQuat);
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    _debrisPos.copy(c.homeOffset).applyMatrix4(shipGroup.matrixWorld);
    _debrisDir
      .copy(c.outDir)
      .add(_sfTmpA.set((rnd() - 0.5) * 0.36, (rnd() - 0.5) * 0.32, (rnd() - 0.5) * 0.36))
      .normalize()
      .applyQuaternion(_debrisQuat);
    const spd = c.baseSpeed * (0.84 + rnd() * 0.36);
    c.vel.copy(_debrisDir).multiplyScalar(spd);
    c.rotAxis.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5);
    if (c.rotAxis.lengthSq() < 1e-4) c.rotAxis.set(0.6, 0.7, 0.3);
    c.rotAxis.normalize();
    c.rotSpeed = (0.65 + rnd() * 1.45) * (rnd() < 0.5 ? -1 : 1);
    c.maxLife = lerp(minLife, maxLife, rnd());
    c.life = c.maxLife;
    c.trailAcc = rnd() * 0.06;
    c.active = true;
    c.group.position.copy(_debrisPos);
    c.group.quaternion.copy(_debrisQuat);
    c.group.scale.setScalar(1);
    c.group.visible = true;
  }
}

function updateDebrisChunks(
  chunks: HullDebrisChunk[],
  dt: number,
  game: Game,
  emitParticles: boolean,
  fireInterval = 0.075,
) {
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    if (!c.active) continue;
    c.life -= dt;
    if (c.life <= 0) {
      c.active = false;
      c.group.visible = false;
      if (emitParticles) {
        game.fx.burst(c.group.position, 0xff8830, 14, 14, { life: 0.45, gravity: 0, drag: 1.5 });
      }
      continue;
    }

    // Gentle vacuum drag + outward drift & heavy tumble
    c.vel.multiplyScalar(Math.exp(-0.14 * dt));
    c.group.position.addScaledVector(c.vel, dt);
    c.group.rotateOnAxis(c.rotAxis, c.rotSpeed * dt);

    // Shrink smoothly over the final 0.75 s as burning plates break up
    if (c.life < 0.75) {
      c.group.scale.setScalar(Math.max(0.05, c.life / 0.75));
    }

    if (emitParticles) {
      c.trailAcc += dt;
      while (c.trailAcc >= fireInterval) {
        c.trailAcc -= fireInterval;
        const spread = c.trailSpread;
        _debrisPos.set(
          c.group.position.x + (Math.random() - 0.5) * spread,
          c.group.position.y + (Math.random() - 0.5) * spread,
          c.group.position.z + (Math.random() - 0.5) * spread,
        );
        // Blazing fire & glowing embers + dark trailing smoke plume
        game.fx.burst(_debrisPos, i % 2 === 0 ? 0xff8828 : 0xffcb52, 4, 8 + spread * 0.4, {
          life: 0.52,
          gravity: 0,
          drag: 1.8,
        });
        game.fx.burst(_debrisPos, 0x3b3f48, 3, 5 + spread * 0.25, {
          life: 0.92,
          gravity: 0,
          drag: 1.1,
        });
      }
    }
  }
}

function hideDebrisChunks(chunks: HullDebrisChunk[]) {
  for (let i = 0; i < chunks.length; i++) {
    chunks[i].active = false;
    chunks[i].group.visible = false;
  }
}

// ============================================================================
// Targetable Star Destroyer Bridge / Main Hull Core (radius = 44)
// ============================================================================
class StarDestroyerCoreTarget implements SpaceTarget {
  readonly isCapitalPart = true;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3(0, 0, 0);
  readonly radius = 44;
  readonly name = 'Star Destroyer Bridge';
  alive = true;

  constructor(
    private readonly sector: SpaceSector,
    private readonly onDamage: (n: number) => void,
  ) {}

  syncWorldPos() {
    // Centered on the forward command bridge tower & upper superstructure core
    this.sector.sdLocalToWorld(0, 44, -96, this.pos);
  }

  damage(n: number) {
    if (!this.alive) return;
    this.onDamage(n);
  }
}

// ============================================================================
// Destructible Hostile Smaller Capital Ship: Imperial Escort / Assault Frigate
// ============================================================================
class ImperialFrigate implements SpaceTarget {
  readonly isCapitalPart = true;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3(0, 0, 0);
  readonly radius = 28;
  readonly maxHp = 420;
  readonly name = 'Imperial Escort Frigate';
  hp = 420;
  alive = true;

  readonly rootGroup = new THREE.Group();
  readonly hullGroup = new THREE.Group();
  private readonly baseQuat = new THREE.Quaternion();
  private readonly invQuat = new THREE.Quaternion();
  private readonly enginePlumes: THREE.Mesh[] = [];
  private readonly localMuzzles: THREE.Vector3[] = [];
  private readonly debrisChunks: HullDebrisChunk[] = [];
  private readonly shockwave: ShockwaveEffect;

  // 5-second multi-stage destruction & 35-second reinforcement respawn state
  private destroying = false;
  private fractured = false;
  private deathTimer = 0;
  private secondaryIdx = 0;
  private readonly secondarySchedule: { time: number; z: number; x: number; y: number }[] = [
    { time: 0.16, z: -44, x: -4, y: 3 },
    { time: 0.36, z: -20, x: 3, y: 2 },
    { time: 0.56, z: 2, x: -3, y: 4 },
    { time: 0.76, z: 25, x: 5, y: 2 },
    { time: 0.96, z: 46, x: 0, y: 1 },
  ];
  private hyperspaceSnapT = 0;
  private damageSmokeCD = 0;
  private readonly rollDir: number;

  constructor(
    private readonly sector: SpaceSector,
    private readonly game: Game,
    public readonly index: number,
    public readonly variant: 'escort' | 'assault',
    public readonly homePos: THREE.Vector3,
    baseEuler: THREE.Euler,
    private readonly rnd: () => number,
  ) {
    this.rollDir = index % 2 === 0 ? 1 : -1;
    this.pos.copy(homePos);
    this.baseQuat.setFromEuler(baseEuler);
    this.rootGroup.position.copy(homePos);
    this.rootGroup.quaternion.copy(this.baseQuat);
    this.rootGroup.add(this.hullGroup);
    this.sector.group.add(this.rootGroup);

    this.buildHull();
    this.buildDebrisChunks();
    this.shockwave = new ShockwaveEffect(this.sector.group);
    this.syncTransforms();
  }

  get isHullSolid(): boolean {
    return this.hullGroup.visible;
  }

  private syncTransforms() {
    this.rootGroup.updateMatrixWorld(true);
    this.invQuat.copy(this.rootGroup.quaternion).invert();
  }

  private buildHull() {
    const impLight = toonMat(0xc0c8d4);
    const impMid = toonMat(0x8894a4);
    const impSlate = toonMat(0x525d6d);
    const darkSteel = toonMat(0x222934);
    const impCrimson = toonMat(0x8c2228);
    const cyanWindow = new THREE.MeshBasicMaterial({ color: 0x8ef4ff });
    const turboGreen = new THREE.MeshBasicMaterial({ color: 0x52ff74 });
    const ionDiscMat = new THREE.MeshBasicMaterial({ color: 0xbaf6ff });

    if (this.variant === 'escort') {
      // Port Flank: ~114m Imperial Escort Frigate (armored hammerhead prow + deep sensor keel blade + spinal spar + aft reactor)
      const prow = new THREE.Mesh(new THREE.BoxGeometry(22, 16, 44), impLight);
      prow.position.set(0, 1, 33);
      addInkOutline(prow, 1.024);

      const noseBevel = new THREE.Mesh(new THREE.BoxGeometry(16, 10, 13), impSlate);
      noseBevel.position.set(0, 1, 53.5);
      addInkOutline(noseBevel, 1.03);

      const impFlankStripe = new THREE.Mesh(new THREE.BoxGeometry(22.7, 2.8, 24), impCrimson);
      impFlankStripe.position.set(0, 3.8, 32);

      const trenchBand = new THREE.Mesh(new THREE.BoxGeometry(22.9, 2.2, 40), darkSteel);
      trenchBand.position.set(0, 0.2, 32);

      const ventralBlade = new THREE.Mesh(new THREE.BoxGeometry(5.4, 24, 24), impSlate);
      ventralBlade.position.set(0, -17, 30);
      addInkOutline(ventralBlade, 1.03);

      const bladeWindow = new THREE.Mesh(new THREE.BoxGeometry(5.8, 6.5, 1.8), cyanWindow);
      bladeWindow.position.set(0, -21, 42.1);

      const spine = new THREE.Mesh(new THREE.BoxGeometry(9.0, 8.6, 42), impMid);
      spine.position.set(0, 1.5, -8);
      addInkOutline(spine, 1.03);

      const aftBlock = new THREE.Mesh(new THREE.BoxGeometry(25, 15, 32), impLight);
      aftBlock.position.set(0, 2, -39);
      addInkOutline(aftBlock, 1.024);

      const bridgeNeck = new THREE.Mesh(new THREE.BoxGeometry(6.5, 6.5, 7), impSlate);
      bridgeNeck.position.set(0, 11.2, -36);
      const bridgePod = new THREE.Mesh(new THREE.BoxGeometry(15, 5.2, 11), impLight);
      bridgePod.position.set(0, 15.2, -36);
      addInkOutline(bridgePod, 1.035);
      const podSlit = new THREE.Mesh(new THREE.BoxGeometry(11.5, 1.0, 11.4), cyanWindow);
      podSlit.position.set(0, 15.6, -35.8);

      this.hullGroup.add(
        prow,
        noseBevel,
        impFlankStripe,
        trenchBand,
        ventralBlade,
        bladeWindow,
        spine,
        aftBlock,
        bridgeNeck,
        bridgePod,
        podSlit,
      );
    } else {
      // Starboard Flank: ~118m Imperial Arquitens-Style Light Assault Frigate (twin assault mandibles + sloped wedge deck + command tower)
      const mainDeck = new THREE.Mesh(new THREE.BoxGeometry(26, 13.5, 68), impLight);
      mainDeck.position.set(0, 1.5, -16);
      addInkOutline(mainDeck, 1.022);

      const dorsalSuper = new THREE.Mesh(new THREE.BoxGeometry(16, 5.5, 48), impMid);
      dorsalSuper.position.set(0, 10.2, -20);
      addInkOutline(dorsalSuper, 1.026);

      // Twin forward Imperial assault prongs (+16..+56)
      for (const side of [-1, 1]) {
        const prong = new THREE.Mesh(new THREE.BoxGeometry(8.2, 9.5, 42), impLight);
        prong.position.set(side * 8.4, 1.2, 36);
        addInkOutline(prong, 1.028);
        const prongTip = new THREE.Mesh(new THREE.BoxGeometry(5.8, 6.2, 9), impSlate);
        prongTip.position.set(side * 8.4, 1.0, 58);
        const prongStripe = new THREE.Mesh(new THREE.BoxGeometry(8.6, 2.0, 26), impCrimson);
        prongStripe.position.set(side * 8.5, 3.0, 34);
        const sideSponson = new THREE.Mesh(new THREE.BoxGeometry(5.5, 6.4, 46), impSlate);
        sideSponson.position.set(side * 15.2, 0.8, -14);
        addInkOutline(sideSponson, 1.03);
        const viewport = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.9, 28), cyanWindow);
        viewport.position.set(side * 15.3, 1.5, -12);
        this.hullGroup.add(prong, prongTip, prongStripe, sideSponson, viewport);
      }

      // Ventral sensor & reactor keel fin
      const keelPod = new THREE.Mesh(new THREE.BoxGeometry(7.2, 16, 28), impSlate);
      keelPod.position.set(0, -11.5, 6);
      addInkOutline(keelPod, 1.03);

      // Imperial hammerhead mini-bridge tower
      const neck = new THREE.Mesh(new THREE.BoxGeometry(7.5, 9, 8), impSlate);
      neck.position.set(0, 16.5, -34);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(19, 5.2, 10.5), impLight);
      bridge.position.set(0, 22.2, -34);
      addInkOutline(bridge, 1.032);
      const bridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(14.5, 1.05, 11.0), cyanWindow);
      bridgeSlit.position.set(0, 22.6, -33.8);

      this.hullGroup.add(mainDeck, dorsalSuper, keelPod, neck, bridge, bridgeSlit);
    }

    // 4 Imperial Green Dual-Turbolaser Turrets along the flanks/dorsal deck
    const turretCoords: [number, number, number][] =
      this.variant === 'escort'
        ? [
            [-11.5, 5.5, 38],
            [11.5, 5.5, 38],
            [-12.5, 6.0, -30],
            [12.5, 6.0, -30],
          ]
        : [
            [-12.5, 7.2, 26],
            [12.5, 7.2, 26],
            [-14.0, 7.2, -10],
            [14.0, 7.2, -10],
          ];
    for (const [tx, ty, tz] of turretCoords) {
      const house = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.5, 4.4), impSlate);
      house.position.set(tx, ty, tz);
      addInkOutline(house, 1.035);
      const barrelL = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 5.6, 6).rotateX(Math.PI / 2), darkSteel);
      barrelL.position.set(tx - 0.8, ty + 0.4, tz + 3.2);
      const barrelR = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 5.6, 6).rotateX(Math.PI / 2), darkSteel);
      barrelR.position.set(tx + 0.8, ty + 0.4, tz + 3.2);
      const tip = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.7, 0.9), turboGreen);
      tip.position.set(tx, ty + 0.4, tz + 6.1);
      this.hullGroup.add(house, barrelL, barrelR, tip);
      this.localMuzzles.push(new THREE.Vector3(tx, ty + 0.4, tz + 6.6));
    }

    // 3 Glowing Cyan-Blue Rear Imperial Ion Thrusters
    const engineZ = this.variant === 'escort' ? -55 : -51;
    for (const ex of [-8.2, 0, 8.2]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(3.7, 4.4, 10, 12).rotateX(Math.PI / 2), darkSteel);
      pod.position.set(ex, 2, engineZ);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(3.3, 12), ionDiscMat);
      disc.position.set(ex, 2, engineZ - 5.2);
      disc.rotation.y = Math.PI;
      const plume = createIonPlume(3.5, 19);
      plume.position.set(ex, 2, engineZ - 5.0);
      this.hullGroup.add(pod, disc, plume);
      this.enginePlumes.push(plume);
    }
  }

  private buildDebrisChunks() {
    // 6 distinct cel-shaded hull sections with scorched girders & glowing molten fracture seams
    const hullGrey = toonMat(0xbcc5d2);
    const slate = toonMat(0x525d6d);
    const scorched = toonMat(0x1d222b);
    const crimson = toonMat(0x8c2228);
    const molten = new THREE.MeshBasicMaterial({ color: 0xff7820 });

    const specs: {
      offset: [number, number, number];
      outDir: [number, number, number];
      box: [number, number, number];
      mat: THREE.Material;
      accent: [number, number, number];
      accentMat: THREE.Material;
      speed: number;
      spread: number;
    }[] = [
      // 1. Forward armored hammerhead prow / bow mandible
      { offset: [0, 2, 38], outDir: [0.18, 0.22, 0.95], box: [18, 12, 24], mat: hullGrey, accent: [18.4, 2.6, 14], accentMat: crimson, speed: 28, spread: 8 },
      // 2. Deep ventral sensor/keel blade
      { offset: [0, -15, 24], outDir: [-0.15, -0.88, 0.42], box: [5.6, 20, 20], mat: slate, accent: [6.2, 4, 8], accentMat: scorched, speed: 25, spread: 6 },
      // 3. Port forward hull & turret sponson plate
      { offset: [-10, 3, 12], outDir: [-0.92, 0.28, 0.25], box: [10, 9, 24], mat: hullGrey, accent: [4, 4, 18], accentMat: scorched, speed: 31, spread: 7 },
      // 4. Starboard spinal armor & turret plate
      { offset: [10, 2, -6], outDir: [0.92, 0.22, 0.12], box: [10, 9, 24], mat: slate, accent: [4.5, 4.5, 18], accentMat: hullGrey, speed: 30, spread: 7 },
      // 5. Dorsal command bridge pod
      { offset: [0, 14, -34], outDir: [0.22, 0.92, -0.25], box: [15, 5.5, 11], mat: hullGrey, accent: [7, 6, 7], accentMat: slate, speed: 33, spread: 5 },
      // 6. Aft reactor & triple ion thruster block
      { offset: [0, 2, -43], outDir: [-0.14, -0.18, -0.96], box: [22, 13, 20], mat: hullGrey, accent: [18, 6, 6], accentMat: scorched, speed: 24, spread: 9 },
    ];

    for (const s of specs) {
      const g = new THREE.Group();
      const main = new THREE.Mesh(new THREE.BoxGeometry(s.box[0], s.box[1], s.box[2]), s.mat);
      addInkOutline(main, 1.032);
      const sub = new THREE.Mesh(new THREE.BoxGeometry(s.accent[0], s.accent[1], s.accent[2]), s.accentMat);
      sub.position.set(0.8, 0.9, -1.2);
      const seam = new THREE.Mesh(
        new THREE.BoxGeometry(s.box[0] * 0.72, Math.max(1.2, s.box[1] * 0.28), Math.max(1.4, s.box[2] * 0.22)),
        molten,
      );
      seam.position.set(0, -s.box[1] * 0.32, -s.box[2] * 0.38);
      g.add(main, sub, seam);
      g.visible = false;
      this.sector.group.add(g);

      this.debrisChunks.push({
        group: g,
        homeOffset: new THREE.Vector3(s.offset[0], s.offset[1], s.offset[2]),
        outDir: new THREE.Vector3(s.outDir[0], s.outDir[1], s.outDir[2]).normalize(),
        vel: new THREE.Vector3(),
        rotAxis: new THREE.Vector3(0, 1, 0),
        rotSpeed: 1,
        baseSpeed: s.speed,
        trailSpread: s.spread,
        trailAcc: 0,
        life: 0,
        maxLife: 3.8,
        active: false,
      });
    }
  }

  getRandomWorldMuzzle(out: THREE.Vector3): THREE.Vector3 | null {
    if (!this.alive || this.localMuzzles.length === 0) return null;
    const lm = this.localMuzzles[Math.floor(this.rnd() * this.localMuzzles.length)];
    return out.copy(lm).applyMatrix4(this.rootGroup.matrixWorld);
  }

  containsWorldPoint(worldPos: THREE.Vector3, radius = 1.5, outNormal?: THREE.Vector3): boolean {
    if (!this.hullGroup.visible) return false;
    if (worldPos.distanceToSquared(this.rootGroup.position) > (76 + radius) * (76 + radius)) return false;

    _frigLocal.copy(worldPos).sub(this.rootGroup.position).applyQuaternion(this.invQuat);
    const hitProw =
      Math.abs(_frigLocal.x) <= 13.5 + radius &&
      _frigLocal.y >= -8.5 - radius &&
      _frigLocal.y <= 10.5 + radius &&
      _frigLocal.z >= 10 - radius &&
      _frigLocal.z <= 59 + radius;
    const hitBlade =
      Math.abs(_frigLocal.x) <= 4.2 + radius &&
      _frigLocal.y >= -29 - radius &&
      _frigLocal.y <= -6 &&
      _frigLocal.z >= -8 - radius &&
      _frigLocal.z <= 44 + radius;
    const hitSpine =
      Math.abs(_frigLocal.x) <= (this.variant === 'assault' ? 16 : 6.5) + radius &&
      Math.abs(_frigLocal.y - 2.0) <= 7.5 + radius &&
      _frigLocal.z >= -26 &&
      _frigLocal.z <= 14;
    const hitAft =
      Math.abs(_frigLocal.x) <= 15.5 + radius &&
      _frigLocal.y >= -6.5 - radius &&
      _frigLocal.y <= 23 + radius &&
      _frigLocal.z >= -58 - radius &&
      _frigLocal.z <= -20 + radius;

    if (hitProw || hitBlade || hitSpine || hitAft) {
      if (outNormal) outNormal.copy(worldPos).sub(this.rootGroup.position).normalize();
      return true;
    }
    return false;
  }

  /** Friendly Alliance Cruiser chip damage — softens the Frigate down to ~15% HP so the player delivers the decisive blow! */
  chipDamageFromAlly(n: number) {
    if (!this.alive) return;
    if (this.hp > 65) {
      this.hp = Math.max(65, this.hp - n);
    }
  }

  /** Player laser / auto-target rocket damage. */
  damage(n: number) {
    if (!this.alive) return;
    this.hp -= n;
    if (this.sector.group.visible && this.hp > 0) {
      const low = this.hp < this.maxHp * 0.45;
      this.game.fx.flash(this.pos, low ? 0xff7028 : 0x6cecff, n >= 50 ? 9.5 : 4.2, 0.2);
    }
    if (this.hp <= 0) {
      this.triggerDestruction();
    }
  }

  private triggerDestruction() {
    if (!this.alive && this.destroying) return;
    this.hp = 0;
    this.alive = false;
    this.destroying = true;
    this.fractured = false;
    this.deathTimer = 0;
    this.secondaryIdx = 0;
    this.sector.kills++;

    // Immediate massive core detonation + HUD toast + camera shake + +1 kill!
    if (this.sector.group.visible) {
      this.game.fx.explosion(this.pos, 4.5);
      this.game.fx.flash(this.pos, 0xfff2b8, 30, 0.58);
      this.game.fx.burst(this.pos, 0xff9432, 120, 38, { life: 1.35, gravity: 0, drag: 0.85 });
      this.game.fx.burst(this.pos, 0x62f2ff, 55, 42, { life: 0.9, gravity: 0, drag: 1.2 });
      this.game.audio.explosion();
      if (this.sector.inSpace) {
        this.game.cam.shake(0.8);
      }
    }
    this.game.input.rumble(400, 0.92, 1.0);
    this.game.hud.toast('★ IMPERIAL FRIGATE DESTROYED! ★', '#ffd84f');
    this.game.research.log('imperial_frigate_destroyed', {
      index: this.index,
      variant: this.variant,
      kills: this.sector.kills,
    });
  }

  private triggerHullBreakup() {
    this.fractured = true;
    this.hullGroup.visible = false;

    if (this.sector.group.visible) {
      this.game.fx.explosion(this.rootGroup.position, 5.2);
      this.game.fx.flash(this.rootGroup.position, 0xffffff, 38, 0.65);
      this.game.fx.burst(this.rootGroup.position, 0xffae42, 130, 44, { life: 1.5, gravity: 0, drag: 0.8 });
      this.game.audio.explosion();
      if (this.sector.inSpace) {
        this.game.cam.shake(0.68);
      }
      this.shockwave.triggerPlasma(this.rootGroup.position, {
        minSphere: 7,
        maxSphere: 95,
        minRing: 9,
        maxRing: 138,
        duration: 1.65,
        tiltX: 0.28 * this.rollDir,
        tiltY: 0.35,
        tiltZ: 0.38 * this.rollDir,
      });
    }

    // Fracture into 6 spinning blazing cel-shaded hull debris chunks (t = 1.15 .. 5.0 s)!
    launchDebrisChunks(this.debrisChunks, this.rootGroup, this.rnd, 3.35, 3.85);
  }

  respawnFromHyperspace(announce = true) {
    this.hp = this.maxHp;
    this.alive = true;
    this.destroying = false;
    this.fractured = false;
    this.deathTimer = 0;
    this.secondaryIdx = 0;
    this.hyperspaceSnapT = 0.32;

    hideDebrisChunks(this.debrisChunks);
    this.pos.copy(this.homePos);
    this.rootGroup.quaternion.copy(this.baseQuat);
    // Start 150m back along local -Z for a crisp hyperspace arrival snap!
    _frigLocal.set(0, 0, -150).applyQuaternion(this.baseQuat);
    this.rootGroup.position.copy(this.homePos).add(_frigLocal);
    this.rootGroup.scale.set(1, 1, 1.9);
    this.hullGroup.visible = true;
    for (let i = 0; i < this.enginePlumes.length; i++) {
      this.enginePlumes[i].visible = true;
      this.enginePlumes[i].scale.set(1, 1, 1);
    }
    this.syncTransforms();

    if (this.sector.group.visible) {
      this.game.fx.flash(this.homePos, 0xc8ffff, 38, 0.55);
      this.game.fx.burst(this.homePos, 0x5ef4ff, 95, 48, { life: 0.78, gravity: 0, drag: 1.6 });
      this.shockwave.triggerHyperspace(this.homePos, Math.atan2(this.homePos.x, this.homePos.z), 96, 0.58);
      if (announce && this.sector.inSpace) {
        this.game.hud.toast('Imperial Escort Frigate jumped out of hyperspace!', '#72f4ff');
      }
    }
  }

  update(dt: number, enginePulse: number) {
    this.shockwave.update(dt);
    updateDebrisChunks(this.debrisChunks, dt, this.game, this.sector.group.visible, 0.07);

    // Hyperspace micro-jump arrival deceleration snap
    if (this.hyperspaceSnapT > 0) {
      this.hyperspaceSnapT = Math.max(0, this.hyperspaceSnapT - dt);
      const u = this.hyperspaceSnapT / 0.32; // 1 -> 0
      const ease = u * u;
      _frigLocal.set(0, 0, -150 * ease).applyQuaternion(this.baseQuat);
      this.rootGroup.position.copy(this.homePos).add(_frigLocal);
      this.rootGroup.scale.set(1, 1, 1 + 0.9 * ease);
      this.syncTransforms();
    }

    if (this.alive) {
      for (let i = 0; i < this.enginePlumes.length; i++) {
        this.enginePlumes[i].visible = true;
        this.enginePlumes[i].scale.set(1, 1, enginePulse);
      }
      // Vent warning smoke & sparks when heavily damaged (< 42% hull)
      if (this.hp < this.maxHp * 0.42 && this.sector.group.visible) {
        this.damageSmokeCD -= dt;
        if (this.damageSmokeCD <= 0) {
          this.damageSmokeCD = 0.22 + this.rnd() * 0.25;
          _frigLocal
            .set((this.rnd() - 0.5) * 16, 4 + this.rnd() * 6, -38 + this.rnd() * 76)
            .applyMatrix4(this.rootGroup.matrixWorld);
          this.game.fx.burst(_frigLocal, 0xff7a28, 7, 11, { life: 0.45, gravity: 0, drag: 1.5 });
          this.game.fx.burst(_frigLocal, 0x3b3f48, 5, 7, { life: 0.85, gravity: 0, drag: 1.0 });
        }
      }
      return;
    }

    if (!this.destroying) return;

    this.deathTimer += dt;

    // Stage 1 (0 .. 1.15 s): Dramatic listing tilt + 5 rapid secondary explosions racing along the hull!
    if (!this.fractured) {
      const p = clamp(this.deathTimer / 1.15, 0, 1);
      _q1.setFromEuler(_debrisRotEuler(p * 0.24, 0, p * 0.42 * this.rollDir));
      this.rootGroup.quaternion.copy(this.baseQuat).multiply(_q1);
      this.rootGroup.position.set(this.homePos.x, this.homePos.y - p * 6.5, this.homePos.z);
      this.syncTransforms();

      // Sputter out rear ion engines
      const sputter = Math.max(0, 1 - p * 1.25) * (0.5 + 0.5 * Math.sin(this.deathTimer * 48));
      for (let i = 0; i < this.enginePlumes.length; i++) {
        this.enginePlumes[i].visible = sputter > 0.05;
        this.enginePlumes[i].scale.set(1, 1, Math.max(0.05, sputter));
      }

      // Fire 5 rapid secondary explosions along the Frigate's length
      while (
        this.secondaryIdx < this.secondarySchedule.length &&
        this.deathTimer >= this.secondarySchedule[this.secondaryIdx].time
      ) {
        const step = this.secondarySchedule[this.secondaryIdx++];
        if (this.sector.group.visible) {
          _frigLocal.set(step.x, step.y, step.z).applyMatrix4(this.rootGroup.matrixWorld);
          this.game.fx.explosion(_frigLocal, 2.9 + this.rnd() * 0.8);
          this.game.fx.flash(_frigLocal, 0xffb84c, 16, 0.34);
          this.game.fx.burst(_frigLocal, 0xffd068, 42, 25, { life: 0.85, gravity: 0, drag: 1.1 });
          this.game.audio.explosion();
        }
      }

      if (this.deathTimer >= 1.15) {
        this.triggerHullBreakup();
      }
      return;
    }

    // Stage 3 (after 35 s): Respawn fresh reinforcement Frigate with cyan hyperspace flash!
    if (this.deathTimer >= 35.0) {
      this.respawnFromHyperspace(true);
    }
  }
}

const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
function _debrisRotEuler(x: number, y: number, z: number): THREE.Euler {
  return _tmpEuler.set(x, y, z, 'YXZ');
}

// ============================================================================
// Destructible Capital-Ship Subsystem (Shield Domes & Heavy Turbolasers)
// ============================================================================
class CapitalSubsystem implements SpaceTarget {
  readonly isCapitalPart = true;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3(0, 0, 0);
  alive = true;
  hp: number;

  constructor(
    public readonly kind: 'shield_dome' | 'turbolaser',
    public readonly name: string,
    public readonly maxHp: number,
    public readonly radius: number,
    public readonly root: THREE.Group,
    public readonly intactGroup: THREE.Group,
    public readonly wreckGroup: THREE.Group,
    public readonly turretPivot: THREE.Group | null,
    public readonly localMuzzle: THREE.Vector3,
    public readonly pulseMesh: THREE.Mesh | null,
    private readonly onHit: (sub: CapitalSubsystem, destroyed: boolean) => void,
  ) {
    this.hp = maxHp;
    this.wreckGroup.visible = false;
  }

  syncWorldPos() {
    this.root.getWorldPosition(this.pos);
  }

  getWorldMuzzle(out: THREE.Vector3): THREE.Vector3 {
    out.copy(this.localMuzzle);
    if (this.turretPivot) {
      this.turretPivot.updateWorldMatrix(true, false);
      return out.applyMatrix4(this.turretPivot.matrixWorld);
    }
    this.root.updateWorldMatrix(true, false);
    return out.applyMatrix4(this.root.matrixWorld);
  }

  damage(n: number) {
    if (!this.alive) return;
    this.hp -= n;
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.intactGroup.visible = false;
      this.wreckGroup.visible = true;
      this.onHit(this, true);
    } else {
      this.onHit(this, false);
    }
  }

  forceDestroyVisual() {
    this.hp = 0;
    this.alive = false;
    this.intactGroup.visible = false;
    this.wreckGroup.visible = true;
  }

  restore() {
    this.hp = this.maxHp;
    this.alive = true;
    this.intactGroup.visible = true;
    this.wreckGroup.visible = false;
  }
}

// ============================================================================
// Lightweight Pooled Visual & AI-vs-AI Laser Bolts (Capital & Dogfight)
// ============================================================================
interface SpaceVisualBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  active: boolean;
  role: 'cap_imp' | 'cap_all' | 'ai_ally' | 'ai_enemy';
  damage: number;
  impactOnExpire: boolean;
  impactColor: number;
  targetFrigateIdx: number;
}

class SpaceVisualBoltPool {
  readonly list: SpaceVisualBolt[] = [];
  private readonly geo = new THREE.CylinderGeometry(0.08, 0.08, 1, 6).rotateX(Math.PI / 2);
  private readonly mats = new Map<number, THREE.MeshBasicMaterial>();

  constructor(private readonly parent: THREE.Group, capacity = 96) {
    const defaultMat = this.getMat(0x42ff64);
    for (let i = 0; i < capacity; i++) {
      const mesh = new THREE.Mesh(this.geo, defaultMat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.parent.add(mesh);
      this.list.push({
        mesh,
        pos: new THREE.Vector3(),
        prev: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        active: false,
        role: 'cap_imp',
        damage: 0,
        impactOnExpire: false,
        impactColor: 0x6ad8ff,
        targetFrigateIdx: -1,
      });
    }
  }

  private getMat(hex: number): THREE.MeshBasicMaterial {
    let m = this.mats.get(hex);
    if (!m) {
      m = new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      this.mats.set(hex, m);
    }
    return m;
  }

  spawn(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    opts: {
      color: number;
      length: number;
      width: number;
      life: number;
      role: SpaceVisualBolt['role'];
      damage?: number;
      impactOnExpire?: boolean;
      impactColor?: number;
      targetFrigateIdx?: number;
    },
  ) {
    let slot: SpaceVisualBolt | null = null;
    for (let i = 0; i < this.list.length; i++) {
      if (!this.list[i].active) {
        slot = this.list[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.pos.copy(pos);
    slot.prev.copy(pos);
    slot.vel.copy(vel);
    slot.life = opts.life;
    slot.role = opts.role;
    slot.damage = opts.damage ?? 0;
    slot.impactOnExpire = !!opts.impactOnExpire;
    slot.impactColor = opts.impactColor ?? opts.color;
    slot.targetFrigateIdx = opts.targetFrigateIdx ?? -1;

    slot.mesh.material = this.getMat(opts.color);
    slot.mesh.scale.set(opts.width, opts.width, opts.length);
    slot.mesh.position.copy(pos);
    const spd = vel.length();
    if (spd > 1e-4) {
      slot.mesh.quaternion.setFromUnitVectors(_fwdUnit, _boltDir.copy(vel).divideScalar(spd));
    }
    slot.mesh.visible = true;
  }
}

// ============================================================================
// 3D Orbital AI Dogfighter (8 Friendly A-Wings + 10 Hostile TIE Interceptors)
// ============================================================================
class SpaceFighter implements SpaceTarget {
  readonly group = new THREE.Group();
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly fwd = new THREE.Vector3(0, 0, 1);
  readonly radius = 5.8;
  readonly name: string;
  alive = true;
  hp: number;
  readonly maxHp: number;
  speed = 125;

  private mode: 'engage' | 'strafe' | 'evade' = 'engage';
  private modeT = 0;
  private retargetT = 0;
  private targetFighter: SpaceFighter | null = null;
  private chasingPlayer = false;
  private strafeGoal = new THREE.Vector3();
  private evadeOffset = new THREE.Vector3();
  private bankV = 0;
  private fireCD = 0;
  private burstCount = 0;
  private muzzleIdx = 0;
  private respawnT = 0;
  private readonly plumes: THREE.Group[];
  private readonly muzzleFlashes: THREE.Group[];
  private readonly muzzleOffsets: THREE.Vector3[];
  private readonly muzzleTimers: number[];

  constructor(
    private readonly sector: SpaceSector,
    private readonly game: Game,
    public readonly team: 'ally' | 'enemy',
    public readonly index: number,
    public readonly elite: boolean,
    private readonly rnd: () => number,
  ) {
    this.maxHp = team === 'enemy' ? (elite ? 46 : 36) : 42;
    this.hp = this.maxHp;
    this.name = team === 'enemy' ? (elite ? 'Elite TIE Interceptor' : 'Imperial TIE Interceptor') : 'Alliance A-Wing';

    const built = team === 'ally' ? buildAWingMesh() : buildTieInterceptorMesh({ eliteStripe: elite });
    built.model.children.forEach((c) => {
      if (c.name === 'gear') c.visible = false;
    });
    for (const p of built.plumes) {
      p.visible = true;
      p.scale.set(0.95, 0.95, 1.05);
    }
    this.plumes = built.plumes;
    this.muzzleFlashes = built.muzzleFlashes;
    this.muzzleOffsets = built.muzzleOffsets;
    this.muzzleTimers = new Array(built.muzzleFlashes.length).fill(0);

    this.group.add(built.model);
    this.sector.group.add(this.group);
    this.spawnInitial();
  }

  private spawnInitial() {
    this.alive = true;
    this.hp = this.maxHp;
    const angle = (this.index / (this.team === 'ally' ? 8 : 10)) * Math.PI * 2 + (this.team === 'ally' ? 0.4 : 2.1);
    const r = 160 + this.rnd() * 210;
    const cx = this.team === 'ally' ? 110 : -45;
    const cz = this.team === 'ally' ? 40 : -200;
    this.pos.set(
      cx + Math.cos(angle) * r,
      ORBIT_Y + (this.rnd() - 0.5) * 150,
      cz + Math.sin(angle) * r,
    );
    this.fwd.set(-Math.sin(angle), (this.rnd() - 0.5) * 0.2, Math.cos(angle)).normalize();
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.fireCD = this.rnd() * 1.1;
    this.retargetT = this.rnd() * 1.5;
    this.syncTransform();
  }

  forceLaunchIfWaiting() {
    if (!this.alive) {
      this.respawnWave();
    }
  }

  respawnWave() {
    this.alive = true;
    this.hp = this.maxHp;
    this.chasingPlayer = false;
    this.targetFighter = null;
    this.group.visible = true;

    if (this.team === 'enemy') {
      if (!this.sector.isStarDestroyerDestroyed()) {
        // Launch directly out of the Star Destroyer's illuminated ventral hangar bay!
        const spreadX = ((this.index % 3) - 1) * 9 + (this.rnd() - 0.5) * 4;
        const spreadZ = 34 + (this.index % 2) * 16;
        this.sector.sdLocalToWorld(spreadX, -15, spreadZ, this.pos);
        this.sector.sdLocalDirToWorld((this.rnd() - 0.5) * 0.25, -0.36, 0.92, this.fwd).normalize();
      } else {
        // Star Destroyer is destroyed — jump in alongside an alive Imperial Escort Frigate or Imperial flank!
        const escort = this.sector.pickAliveFrigatePos();
        const side = this.index % 2 === 0 ? 1 : -1;
        if (escort) {
          this.pos.set(
            escort.x + side * (36 + (this.index % 3) * 9),
            escort.y + (this.rnd() - 0.5) * 18,
            escort.z + 24,
          );
        } else {
          this.pos.set((this.rnd() - 0.5) * 160, ORBIT_Y + 55 + (this.rnd() - 0.5) * 30, -410);
        }
        this.fwd.copy(this.sector.allianceCruiserPos).sub(this.pos).normalize();
        if (this.sector.group.visible) {
          this.game.fx.flash(this.pos, 0x7ef6ff, 7.5, 0.25);
        }
      }
      this.mode = 'evade';
      this.modeT = 1.6;
      this.evadeOffset.copy(this.fwd);
    } else {
      // Arrive in fresh reinforcement formation alongside the Alliance Flagship Cruiser!
      const side = this.index % 2 === 0 ? 1 : -1;
      const rank = Math.floor(this.index / 2);
      this.pos.set(
        this.sector.allianceCruiserPos.x + side * (42 + rank * 8),
        this.sector.allianceCruiserPos.y + 18 + (this.rnd() - 0.5) * 20,
        this.sector.allianceCruiserPos.z + 75 + rank * 14,
      );
      this.fwd.copy(this.sector.starDestroyerPos).sub(this.pos).normalize();
      this.mode = 'engage';
      this.modeT = 3.5;
    }
    this.speed = 138;
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.syncTransform();
  }

  /** Player / SpaceTarget damage callback (awards player kill credit & HUD toast). */
  damage(n: number) {
    this.applyDamage(n, true);
  }

  /** AI-on-AI dogfight damage (explodes dramatically without inflating player kill score). */
  damageFromAI(n: number) {
    this.applyDamage(n, false);
  }

  private applyDamage(n: number, byPlayer: boolean) {
    if (!this.alive) return;
    this.hp -= n;
    if (this.sector.group.visible) {
      this.game.fx.burst(this.pos, this.team === 'enemy' ? 0xffb060 : 0x70d8ff, 10, 9, { life: 0.28, gravity: 0 });
    }
    if (byPlayer && this.team === 'enemy') {
      this.chasingPlayer = true;
      if (this.rnd() < 0.45 && this.mode !== 'evade') {
        this.enterEvade(1.5 + this.rnd());
      }
    }
    if (this.hp <= 0) {
      this.alive = false;
      this.hp = 0;
      this.group.visible = false;
      this.respawnT = 13 + this.rnd() * 8;
      for (const f of this.muzzleFlashes) f.visible = false;

      if (this.sector.group.visible) {
        this.game.fx.explosion(this.pos, 1.75);
        const camDist = this.game.camera.position.distanceTo(this.pos);
        if (byPlayer || camDist < 560) {
          this.game.audio.explosion();
        }
      }

      if (byPlayer && this.team === 'enemy') {
        this.sector.kills++;
        this.game.input.rumble(180, 0.72, 0.9);
        this.game.hud.toast(
          this.elite ? 'Elite TIE Interceptor destroyed!' : 'Imperial TIE Interceptor destroyed!',
          '#ffd080',
        );
        this.game.research.log('enemy_defeated', {
          kind: this.elite ? 'space_tie_elite' : 'space_tie',
          kills: this.sector.kills,
        });
      }
    }
  }

  private enterEvade(dur: number) {
    this.mode = 'evade';
    this.modeT = dur;
    this.evadeOffset
      .copy(this.fwd)
      .add(_sfTmpA.set((this.rnd() - 0.5) * 1.5, (this.rnd() - 0.35) * 0.95, (this.rnd() - 0.5) * 1.5))
      .normalize();
  }

  private pickTarget(opponents: SpaceFighter[], playerInSpace: boolean, activePlayerChasers: number): boolean {
    this.chasingPlayer = false;
    this.targetFighter = null;

    // Up to 3 hostile TIEs actively hunt the player when the player is dogfighting in orbit
    if (this.team === 'enemy' && playerInSpace && activePlayerChasers < 3) {
      const dPlayer = this.pos.distanceTo(this.game.ship.pos);
      if (dPlayer < 900 && (this.index % 3 === 0 || dPlayer < 360)) {
        this.chasingPlayer = true;
        this.mode = 'engage';
        this.modeT = 4 + this.rnd() * 3;
        return true;
      }
    }

    // 25% chance to perform a dramatic trench/broadside strafing run on an opposing capital ship
    if (this.rnd() < 0.24) {
      this.mode = 'strafe';
      this.modeT = 4.5 + this.rnd() * 2.5;
      if (this.team === 'ally') {
        this.sector.pickAllyStrafeGoal(this.strafeGoal);
      } else {
        this.strafeGoal.copy(this.sector.allianceCruiserPos).add(
          _sfTmpA.set((this.rnd() - 0.5) * 70, 18 + this.rnd() * 24, (this.rnd() - 0.5) * 70),
        );
      }
      return false;
    }

    // Pick closest/best opposing AI starfighter
    let best: SpaceFighter | null = null;
    let bestScore = 1e9;
    for (let i = 0; i < opponents.length; i++) {
      const opp = opponents[i];
      if (!opp.alive) continue;
      // Friendly A-Wings prioritize peeling TIEs off the player's tail!
      const peelBonus = this.team === 'ally' && opp.chasingPlayer ? -260 : 0;
      const score = this.pos.distanceTo(opp.pos) + peelBonus + this.rnd() * 140;
      if (score < bestScore) {
        bestScore = score;
        best = opp;
      }
    }

    if (best) {
      this.targetFighter = best;
      this.mode = 'engage';
      this.modeT = 4 + this.rnd() * 3.5;
    } else {
      this.mode = 'strafe';
      this.modeT = 3.5;
      this.strafeGoal.copy(this.sector.center).add(
        _sfTmpA.set((this.rnd() - 0.5) * 320, (this.rnd() - 0.5) * 110, (this.rnd() - 0.5) * 320),
      );
    }
    return false;
  }

  update(
    dt: number,
    opponents: SpaceFighter[],
    boltPool: SpaceVisualBoltPool,
    playerInSpace: boolean,
    activePlayerChasers: number,
  ): boolean {
    if (!this.alive) {
      this.respawnT -= dt;
      if (this.respawnT <= 0) this.respawnWave();
      return false;
    }

    this.modeT -= dt;
    this.retargetT -= dt;
    this.fireCD -= dt;

    // Decay wingtip/side laser muzzle flashes
    for (let i = 0; i < this.muzzleTimers.length; i++) {
      if (this.muzzleTimers[i] > 0) {
        this.muzzleTimers[i] = Math.max(0, this.muzzleTimers[i] - dt);
        this.muzzleFlashes[i].visible = this.muzzleTimers[i] > 0;
      }
    }

    if (this.chasingPlayer && !playerInSpace) {
      this.chasingPlayer = false;
      this.retargetT = 0;
    }
    if (this.mode === 'engage' && !this.chasingPlayer && (!this.targetFighter || !this.targetFighter.alive)) {
      this.retargetT = 0;
    }
    if (this.retargetT <= 0 || this.modeT <= 0) {
      this.retargetT = 2.6 + this.rnd() * 2.4;
      this.pickTarget(opponents, playerInSpace, activePlayerChasers);
    }

    const desired = _sfDesired.copy(this.fwd);
    let targetPos: THREE.Vector3 | null = null;
    let targetVel: THREE.Vector3 | null = null;
    let firingAtPlayer = false;

    if (this.mode === 'evade') {
      desired.copy(this.evadeOffset);
      this.speed = lerp(this.speed, this.team === 'ally' ? 156 : 150, 1 - Math.exp(-3 * dt));
    } else if (this.mode === 'strafe') {
      _sfTmpA.copy(this.strafeGoal).sub(this.pos);
      const d = _sfTmpA.length();
      if (d < 85) {
        this.enterEvade(1.8 + this.rnd());
      } else {
        desired.copy(_sfTmpA).divideScalar(d);
        targetPos = this.strafeGoal;
      }
      this.speed = lerp(this.speed, 138, 1 - Math.exp(-2.5 * dt));
    } else if (this.chasingPlayer && playerInSpace) {
      const ship = this.game.ship;
      targetPos = ship.pos;
      targetVel = _sfPlayerVel.copy(ship.forward).multiplyScalar(ship.speed);
      firingAtPlayer = true;
      const dist = this.pos.distanceTo(ship.pos);
      if (dist < 82) {
        this.enterEvade(2.1 + this.rnd() * 1.2);
      } else {
        const leadT = Math.min(1.5, dist / 420);
        desired.copy(ship.pos).addScaledVector(targetVel, leadT).sub(this.pos).normalize();
        this.speed = lerp(this.speed, dist > 260 ? 148 : 116, 1 - Math.exp(-2.5 * dt));
      }
    } else if (this.targetFighter && this.targetFighter.alive) {
      const tf = this.targetFighter;
      targetPos = tf.pos;
      targetVel = tf.vel;
      const dist = this.pos.distanceTo(tf.pos);
      if (dist < 68) {
        this.enterEvade(1.7 + this.rnd() * 1.3);
      } else {
        const leadT = Math.min(1.4, dist / 430);
        desired.copy(tf.pos).addScaledVector(tf.vel, leadT).sub(this.pos).normalize();
        this.speed = lerp(this.speed, dist > 240 ? 144 : 118, 1 - Math.exp(-2.5 * dt));
      }
    }

    // Keep dogfighters inside the orbital battle sphere and safely above atmosphere
    const fromCenter = _sfTmpA.copy(this.pos).sub(this.sector.center);
    const radialDist = fromCenter.length();
    if (radialDist > 620) {
      desired.lerp(fromCenter.negate().normalize(), clamp((radialDist - 620) / 220, 0, 0.85)).normalize();
    }
    if (this.pos.y < ORBIT_Y - 210) {
      desired.y = Math.max(desired.y, 0.55);
      desired.normalize();
    } else if (this.pos.y > ORBIT_Y + 250) {
      desired.y = Math.min(desired.y, -0.45);
      desired.normalize();
    }

    // Capital-ship & asteroid hull avoidance so fighters bank cleanly around the Star Destroyer bridge & trenches
    _sfTmpA.copy(this.pos).addScaledVector(this.fwd, 88);
    if (this.sector.shipCollision(_sfTmpA, 20, _sfAvoid)) {
      desired.addScaledVector(_sfAvoid, 2.2).normalize();
    }

    // Smooth angular turn + dynamic Clone Wars banking roll
    _prevFwd.copy(this.fwd);
    const maxTurn = (this.team === 'ally' ? 1.85 : 1.72) * dt;
    const ang = this.fwd.angleTo(desired);
    if (ang > 1e-4) {
      this.fwd.lerp(desired, Math.min(1, maxTurn / ang)).normalize();
    }
    const turnSide = _prevFwd.cross(this.fwd).y;
    this.bankV = lerp(this.bankV, clamp(-turnSide * 58, -1.28, 1.28), 1 - Math.exp(-4.5 * dt));

    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.pos.addScaledVector(this.vel, dt);

    // Push out if a fighter still grazes a hull boundary
    if (this.sector.shipCollision(this.pos, 7, _sfAvoid)) {
      this.pos.addScaledVector(_sfAvoid, 14 * dt + 1.2);
      this.fwd.addScaledVector(_sfAvoid, 0.5).normalize();
    }

    // Engine plume pulse
    const plumeScale = 0.88 + (this.speed / 155) * 0.42 + Math.sin(this.game.time * 42 + this.index) * 0.06;
    for (let i = 0; i < this.plumes.length; i++) {
      this.plumes[i].scale.set(0.95, 0.95, plumeScale);
    }

    this.syncTransform();

    // Fire rapid laser bursts when lined up on target
    if (targetPos && this.fireCD <= 0 && this.sector.group.visible) {
      _sfTmpA.copy(targetPos).sub(this.pos);
      const dist = _sfTmpA.length();
      if (dist > 25 && dist < 560) {
        const aimAng = this.fwd.angleTo(_sfTmpA.divideScalar(dist));
        if (aimAng < (this.mode === 'strafe' ? 0.22 : 0.14)) {
          this.fireLaser(targetPos, targetVel, firingAtPlayer, boltPool);
          this.burstCount++;
          this.fireCD = this.burstCount % 4 === 0 ? 0.95 + this.rnd() * 0.65 : 0.13;
        }
      }
    }

    return this.chasingPlayer;
  }

  private fireLaser(
    targetPos: THREE.Vector3,
    targetVel: THREE.Vector3 | null,
    firingAtPlayer: boolean,
    boltPool: SpaceVisualBoltPool,
  ) {
    const count = this.muzzleOffsets.length;
    this.muzzleIdx = (this.muzzleIdx + 1) % count;
    this.muzzleTimers[this.muzzleIdx] = 0.06;
    this.muzzleFlashes[this.muzzleIdx].visible = true;

    const muzzle = _sfTmpA.copy(this.muzzleOffsets[this.muzzleIdx]).applyQuaternion(this.group.quaternion).add(this.pos);
    const boltSpeed = 430;
    const dist = muzzle.distanceTo(targetPos);
    const aim = _sfTmpB.copy(targetPos);
    if (targetVel) aim.addScaledVector(targetVel, (dist / boltSpeed) * 0.82);
    const spread = firingAtPlayer ? 6.5 : 4.2;
    aim.x += (this.rnd() - 0.5) * spread;
    aim.y += (this.rnd() - 0.5) * spread;
    aim.z += (this.rnd() - 0.5) * spread;

    const vel = aim.sub(muzzle).normalize().multiplyScalar(boltSpeed);
    const color = this.team === 'ally' ? 0xff4646 : 0x3eff5c;

    if (firingAtPlayer && this.team === 'enemy') {
      // Real enemy projectile so player shields/hull & deflection/HUD warnings react natively
      this.game.bolts.fire(muzzle, vel, 'enemy', {
        color,
        damage: this.elite ? 7 : 5,
        life: 2.1,
        length: 5.5,
        width: 1.7,
      });
    } else {
      boltPool.spawn(muzzle, vel, {
        color,
        length: 6.2,
        width: 1.7,
        life: 1.55,
        role: this.team === 'ally' ? 'ai_ally' : 'ai_enemy',
        damage: 11,
        impactOnExpire: this.mode === 'strafe',
        impactColor: this.team === 'ally' ? 0x6ad8ff : 0xff9448,
      });
    }

    if (this.game.camera.position.distanceToSquared(this.pos) < 380 * 380) {
      this.game.audio.blaster(this.pos);
    }
  }

  private syncTransform() {
    _mat4.lookAt(
      _sfOrigin,
      _sfTmpA.copy(this.fwd).negate(),
      _upUnit,
    );
    _q1.setFromRotationMatrix(_mat4);
    _q2.setFromAxisAngle(_fwdUnit, this.bankV);
    this.group.quaternion.copy(_q1).multiply(_q2);
    this.group.position.copy(this.pos);
  }
}

// ============================================================================
// SpaceSector — Seamless Atmosphere-to-Orbit Transition & Capital Fleet Battle
// ============================================================================
interface OrbitalAsteroid {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  radius: number;
  rotAxis: THREE.Vector3;
  rotSpeed: number;
}

export class SpaceSector {
  /** Orbital capital-ship & dogfight battle container (visible whenever altitude > 220 m). */
  readonly group = new THREE.Group();
  readonly center = new THREE.Vector3(0, ORBIT_Y, -120);
  readonly starDestroyerPos = new THREE.Vector3(0, ORBIT_Y + 25, -340);
  readonly starDestroyerYaw = 0.25;
  readonly allianceCruiserPos = new THREE.Vector3(230, ORBIT_Y - 25, 190);
  readonly escortFrigatePos = new THREE.Vector3(-240, ORBIT_Y + 75, -140);
  readonly assaultFrigatePos = new THREE.Vector3(260, ORBIT_Y + 60, -240);

  spaceFactor = 0;
  inSpace = false;
  kills = 0;

  /** All enemy space TIE Interceptors + destructible Imperial Escort Frigates + Star Destroyer subsystems & bridge. */
  readonly targets: SpaceTarget[] = [];

  private readonly rnd = mulberry32(2003077);
  private readonly bgColor = new THREE.Color(0x9cc6e8);

  // Sky / Celestial environment objects
  private atmosphereDome!: THREE.Mesh;
  private atmosphereDomeMat!: THREE.MeshBasicMaterial;
  private starGroup = new THREE.Group();
  private starFineMat!: THREE.PointsMaterial;
  private starBrightMat!: THREE.PointsMaterial;
  private nebulaMats: THREE.SpriteMaterial[] = [];
  private planetLimbGroup = new THREE.Group();
  private planetLimbMats: { mat: THREE.Material; baseOpacity: number }[] = [];

  // Cached scene references (safe fallback if WorldBuild sky/hemi are added or present in scene)
  private cachedSky: THREE.Object3D | null = null;
  private cachedHemi: THREE.HemisphereLight | null = null;

  // Transition state & toast hysteresis
  private prevAltitude: number | null = null;
  private streakAcc = 0;
  private upperAtmoToasted = false;
  private orbitToasted = false;
  private visitedSpace = false;

  // Capital ship transforms & animated elements
  private readonly sdGroup = new THREE.Group();
  private readonly sdQuat = new THREE.Quaternion();
  private readonly sdInvQuat = new THREE.Quaternion();
  private readonly cruiserGroup = new THREE.Group();
  private readonly cruiserInvQuat = new THREE.Quaternion();

  private readonly subsystems: CapitalSubsystem[] = [];
  private readonly sdEnginePlumes: THREE.Mesh[] = [];
  private readonly cruiserMuzzles: THREE.Vector3[] = [];
  private readonly cruiserEnginePlumes: THREE.Mesh[] = [];
  private readonly frigates: ImperialFrigate[] = [];
  private readonly asteroids: OrbitalAsteroid[] = [];

  // Star Destroyer hull HP, shield ripple FX & 3-phase catastrophic destruction state
  private readonly sdMaxHull = 1200;
  private sdHull = 1200;
  private sdDestroyed = false;
  private sdDeathTimer = 0;
  private sdCoreDetonated = false;
  private sdEchoTimer = 0;
  private sdHyperspaceSnapT = 0;
  private sdDamageSmokeCD = 0;
  private sdLaserBlastCount = 0;
  private sdChainIdx = 0;
  private readonly sdBridgeTarget: StarDestroyerCoreTarget;
  private readonly sdShockwave: ShockwaveEffect;
  private readonly shieldRipples: ShieldRipplePool;
  private readonly sdDebrisChunks: HullDebrisChunk[] = [];
  private readonly sdChainSchedule: { time: number; x: number; y: number; z: number; scale: number }[] = [
    // 18 massive cascading chain-reaction explosions racing from the 3 rear ion engines up the dorsal trench to the towering bridge!
    { time: 0.08, x: -42, y: 1.5, z: -186, scale: 4.6 },
    { time: 0.32, x: 42, y: 1.5, z: -186, scale: 4.6 },
    { time: 0.56, x: 0, y: 2.5, z: -188, scale: 5.0 },
    { time: 0.80, x: -32, y: 9.0, z: -160, scale: 4.5 },
    { time: 1.04, x: 36, y: 16.5, z: -138, scale: 4.6 },
    { time: 1.28, x: -60, y: 10.5, z: -106, scale: 4.5 },
    { time: 1.52, x: 56, y: 10.5, z: -84, scale: 4.6 },
    { time: 1.76, x: 0, y: -16.0, z: -58, scale: 5.2 },
    { time: 2.00, x: 0, y: 23.0, z: -50, scale: 4.7 },
    { time: 2.24, x: -36, y: 17.5, z: -28, scale: 4.5 },
    { time: 2.48, x: 34, y: 17.0, z: -8, scale: 4.5 },
    { time: 2.72, x: -18, y: 20.5, z: 24, scale: 4.6 },
    { time: 2.96, x: 16, y: 14.5, z: 58, scale: 4.5 },
    { time: 3.20, x: -12, y: 9.5, z: 98, scale: 4.5 },
    { time: 3.44, x: 0, y: 6.5, z: 146, scale: 4.7 },
    { time: 3.72, x: 0, y: 39.0, z: -112, scale: 4.9 },
    { time: 4.02, x: -24, y: 59.0, z: -108, scale: 5.0 },
    { time: 4.30, x: 0, y: 61.5, z: -106, scale: 5.6 },
  ];

  // Battle pools, AI squadrons & timers
  private readonly visualBolts: SpaceVisualBoltPool;
  private readonly friendlyFighters: SpaceFighter[] = [];
  private readonly enemyFighters: SpaceFighter[] = [];
  private sdSalvoCD = 0.2;
  private frigateSalvoCD = 0.34;
  private allianceSalvoCD = 0.25;
  private flakCD = 1.0;

  constructor(private readonly game: Game) {
    this.game.scene.background = this.bgColor;

    this.buildAtmosphereAndCelestialSphere();
    this.buildPlanetHorizonLimb();

    this.group.visible = false;
    this.game.scene.add(this.group);

    this.buildStarDestroyer();
    this.buildStarDestroyerDebris();
    this.buildAllianceCruiser();
    this.buildOrbitalAsteroids();
    this.buildImperialFrigates();

    this.sdShockwave = new ShockwaveEffect(this.group);
    this.shieldRipples = new ShieldRipplePool(this.group, 10);
    this.sdBridgeTarget = new StarDestroyerCoreTarget(this, (n) => {
      this.sdBridgeTarget.syncWorldPos();
      this.sdLocalDirToWorld(0, 0.55, 0.83, _hitNorm).normalize();
      this.damageStarDestroyerHull(n, this.sdBridgeTarget.pos, n >= 45, _hitNorm);
    });

    // Update world matrices once so subsystem, frigate & bridge positions + inverse transforms are immediately valid
    this.syncSdTransform();
    this.group.updateMatrixWorld(true);
    for (const sub of this.subsystems) {
      sub.syncWorldPos();
      this.targets.push(sub);
    }
    for (const frig of this.frigates) {
      this.targets.push(frig);
    }

    this.visualBolts = new SpaceVisualBoltPool(this.group, 112);

    // 8 Friendly Alliance A-Wings
    for (let i = 0; i < 8; i++) {
      this.friendlyFighters.push(new SpaceFighter(this, this.game, 'ally', i, false, this.rnd));
    }
    // 10 Hostile Imperial TIE Interceptors (first 3 with crimson elite squadron stripes!)
    for (let i = 0; i < 10; i++) {
      const tie = new SpaceFighter(this, this.game, 'enemy', i, i < 3, this.rnd);
      this.enemyFighters.push(tie);
      this.targets.push(tie);
    }

    // Add Star Destroyer Bridge / Main Hull Core target after subsystems & fighters so specific sub-targets always test first!
    this.sdBridgeTarget.syncWorldPos();
    this.targets.push(this.sdBridgeTarget);
  }

  // --------------------------------------------------------------------------
  // Coordinate & Battle-State Helpers for the Imperial Star Destroyer
  // --------------------------------------------------------------------------
  isStarDestroyerDestroyed(): boolean {
    return this.sdDestroyed;
  }

  pickAliveFrigatePos(): THREE.Vector3 | null {
    const f0 = this.frigates[0]?.alive ? this.frigates[0] : null;
    const f1 = this.frigates[1]?.alive ? this.frigates[1] : null;
    if (f0 && f1) return (this.rnd() < 0.5 ? f0 : f1).pos;
    return f0 ? f0.pos : f1 ? f1.pos : null;
  }

  pickAllyStrafeGoal(out: THREE.Vector3) {
    const aliveFrigPos = this.pickAliveFrigatePos();
    if (!this.sdDestroyed && (!aliveFrigPos || this.rnd() < 0.68)) {
      this.sdLocalToWorld((this.rnd() - 0.5) * 85, 28 + this.rnd() * 28, -95 + this.rnd() * 160, out);
      return;
    }
    if (aliveFrigPos) {
      out.copy(aliveFrigPos).add(_v1.set((this.rnd() - 0.5) * 34, 10 + this.rnd() * 16, (this.rnd() - 0.5) * 34));
      return;
    }
    out.copy(this.center).add(_v1.set((this.rnd() - 0.5) * 240, (this.rnd() - 0.5) * 80, (this.rnd() - 0.5) * 240));
  }

  private syncSdTransform() {
    this.sdGroup.updateMatrixWorld(true);
    this.sdQuat.copy(this.sdGroup.quaternion);
    this.sdInvQuat.copy(this.sdQuat).invert();
  }

  sdLocalToWorld(lx: number, ly: number, lz: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(lx, ly, lz).applyQuaternion(this.sdQuat).add(this.sdGroup.position);
  }

  sdLocalDirToWorld(dx: number, dy: number, dz: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(dx, dy, dz).applyQuaternion(this.sdQuat);
  }

  private worldToSdLocal(p: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(p).sub(this.sdGroup.position).applyQuaternion(this.sdInvQuat);
  }

  // --------------------------------------------------------------------------
  // Celestial Sphere: Atmosphere Dome, 2,400 Stars, Nebulae & Planet Limb
  // --------------------------------------------------------------------------
  private makeGlowTexture(innerRgba: string, midRgba: string, outerRgba = 'rgba(0,0,0,0)', size = 64): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d')!;
    const h = size / 2;
    const g = ctx.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0, innerRgba);
    g.addColorStop(0.38, midRgba);
    g.addColorStop(1, outerRgba);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildAtmosphereAndCelestialSphere() {
    // 1. Translucent atmospheric horizon dome (seamless bridge from Sky shader -> deep black space)
    const domeGeo = new THREE.SphereGeometry(6800, 36, 24);
    const posAttr = domeGeo.attributes.position;
    const domeColors = new Float32Array(posAttr.count * 3);
    const cZenith = new THREE.Color(0x02050e);
    const cUpper = new THREE.Color(0x0a1838);
    const cHorizon = new THREE.Color(0x4d9be3);
    const cNadir = new THREE.Color(0x061124);

    for (let i = 0; i < posAttr.count; i++) {
      const ny = posAttr.getY(i) / 6800; // -1..+1
      if (ny >= 0.30) {
        _c1.copy(cUpper).lerp(cZenith, smoothstep(0.30, 0.72, ny));
      } else if (ny >= -0.02) {
        _c1.copy(cHorizon).lerp(cUpper, smoothstep(-0.02, 0.30, ny));
      } else {
        _c1.copy(cNadir).lerp(cHorizon, smoothstep(-0.26, -0.02, ny));
      }
      domeColors[i * 3] = _c1.r;
      domeColors[i * 3 + 1] = _c1.g;
      domeColors[i * 3 + 2] = _c1.b;
    }
    domeGeo.setAttribute('color', new THREE.BufferAttribute(domeColors, 3));

    this.atmosphereDomeMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.atmosphereDome = new THREE.Mesh(domeGeo, this.atmosphereDomeMat);
    this.atmosphereDome.renderOrder = -10;
    this.atmosphereDome.frustumCulled = false;
    this.atmosphereDome.visible = false;
    this.game.scene.add(this.atmosphereDome);

    // 2. 3D Starfield (~2,400 crisp stars in spherical shell radius 2600..4200: white, pale cyan, warm gold)
    const starTex = this.makeGlowTexture('rgba(255,255,255,1)', 'rgba(220,242,255,0.58)', 'rgba(255,255,255,0)', 32);
    const palette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xeaf6ff),
      new THREE.Color(0x9ee8ff),
      new THREE.Color(0xffe4a8),
      new THREE.Color(0xcfdcff),
    ];

    const buildStarLayer = (count: number, size: number, renderOrder: number) => {
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const u = this.rnd() * 2 - 1;
        // Bias slightly toward upper & orbital sky while keeping full 3D sphere coverage
        const yNorm = u < -0.35 ? lerp(u, Math.abs(u), 0.35) : u;
        const theta = this.rnd() * Math.PI * 2;
        const rPlanar = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
        const rad = 2600 + this.rnd() * 1600; // 2600..4200
        positions[i * 3] = rPlanar * Math.cos(theta) * rad;
        positions[i * 3 + 1] = yNorm * rad;
        positions[i * 3 + 2] = rPlanar * Math.sin(theta) * rad;

        const baseCol = palette[Math.floor(this.rnd() * palette.length)];
        const bright = 0.72 + this.rnd() * 0.28;
        colors[i * 3] = baseCol.r * bright;
        colors[i * 3 + 1] = baseCol.g * bright;
        colors[i * 3 + 2] = baseCol.b * bright;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const m = new THREE.PointsMaterial({
        size,
        map: starTex,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
        fog: false,
      });
      const pts = new THREE.Points(g, m);
      pts.renderOrder = renderOrder;
      pts.frustumCulled = false;
      this.starGroup.add(pts);
      return m;
    };

    this.starFineMat = buildStarLayer(1960, 22, -8);
    this.starBrightMat = buildStarLayer(440, 38, -7);

    // 3. Subtle translucent additive blue-violet nebula clouds
    const nebulaSpecs: [string, string, number, number, number, number][] = [
      ['rgba(68,128,255,0.42)', 'rgba(42,68,190,0.14)', -1500, 950, -2500, 1750],
      ['rgba(132,74,255,0.36)', 'rgba(64,38,165,0.12)', -650, 1280, -2850, 1550],
      ['rgba(52,196,255,0.34)', 'rgba(28,88,196,0.11)', 1450, 860, -2400, 1650],
      ['rgba(108,82,245,0.32)', 'rgba(38,68,175,0.10)', 2200, 720, 1650, 1850],
      ['rgba(58,154,255,0.30)', 'rgba(32,56,150,0.10)', -2350, 820, 1400, 1700],
      ['rgba(146,88,255,0.28)', 'rgba(48,40,145,0.09)', 320, 1850, 2100, 1600],
    ];
    for (const [inner, mid, nx, ny, nz, scale] of nebulaSpecs) {
      const tex = this.makeGlowTexture(inner, mid, 'rgba(0,0,0,0)', 128);
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const spr = new THREE.Sprite(mat);
      spr.position.set(nx, ny, nz);
      spr.scale.set(scale * 1.35, scale * 0.82, 1);
      spr.renderOrder = -9;
      this.starGroup.add(spr);
      this.nebulaMats.push(mat);
    }

    this.starGroup.position.set(0, ORBIT_Y, 0);
    this.starGroup.visible = false;
    this.game.scene.add(this.starGroup);
  }

  private buildPlanetHorizonLimb() {
    // Soft radial ring texture so Meridian Isle's planetary limb at (y = 580, radius = 1800) glows with zero hard edges
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 16;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0.0, 'rgba(30,140,255,0)');
    grad.addColorStop(0.32, 'rgba(54,195,255,0.42)');
    grad.addColorStop(0.55, 'rgba(132,242,255,0.95)');
    grad.addColorStop(0.76, 'rgba(46,138,255,0.48)');
    grad.addColorStop(1.0, 'rgba(12,40,120,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 16);
    const ringTex = new THREE.CanvasTexture(c);
    ringTex.colorSpace = THREE.SRGBColorSpace;

    // Orient radial UVs from inner->outer radius on RingGeometry
    const ringGeo = new THREE.RingGeometry(1360, 2280, 96, 1);
    const pos = ringGeo.attributes.position;
    const uv = ringGeo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const r = Math.hypot(pos.getX(i), pos.getY(i));
      uv.setXY(i, clamp((r - 1360) / (2280 - 1360), 0, 1), 0.5);
    }
    ringGeo.rotateX(-Math.PI / 2);

    const ringMat = new THREE.MeshBasicMaterial({
      map: ringTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const limbDisk = new THREE.Mesh(ringGeo, ringMat);
    limbDisk.renderOrder = 2;
    this.planetLimbGroup.add(limbDisk);
    this.planetLimbMats.push({ mat: ringMat, baseOpacity: 0.58 });

    // Crisp bright cyan atmospheric curvature rim torus at exact radius 1800
    const rimMat = new THREE.MeshBasicMaterial({
      color: 0x6ef0ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const rimTorus = new THREE.Mesh(new THREE.TorusGeometry(1800, 20, 10, 96).rotateX(Math.PI / 2), rimMat);
    rimTorus.renderOrder = 2;
    this.planetLimbGroup.add(rimTorus);
    this.planetLimbMats.push({ mat: rimMat, baseOpacity: 0.36 });

    // Outer deep azure scattering wall cylinder for vertical depth when viewing horizon obliquely
    const wallGeo = new THREE.CylinderGeometry(1820, 1920, 115, 72, 1, true);
    const wallMat = new THREE.MeshBasicMaterial({
      color: 0x2a96ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    wallMesh.position.y = -24;
    wallMesh.renderOrder = 2;
    this.planetLimbGroup.add(wallMesh);
    this.planetLimbMats.push({ mat: wallMat, baseOpacity: 0.16 });

    this.planetLimbGroup.position.set(0, 580, 0);
    this.planetLimbGroup.visible = false;
    this.game.scene.add(this.planetLimbGroup);
  }

  // --------------------------------------------------------------------------
  // 2003 Clone Wars Cel-Shaded Capital Ships & Orbital Asteroids
  // --------------------------------------------------------------------------
  private buildIonPlume(radius: number, length: number, coreHex = 0xdffbff, outerHex = 0x2ec4ff): THREE.Mesh {
    return createIonPlume(radius, length, coreHex, outerHex);
  }

  private buildStarDestroyer() {
    this.sdGroup.position.copy(this.starDestroyerPos);
    this.sdGroup.rotation.y = this.starDestroyerYaw;
    this.group.add(this.sdGroup);

    const hullLight = toonMat(0xd0d7e0);
    const hullMid = toonMat(0xa5b0be);
    const trenchSlate = toonMat(0x556070);
    const darkMetal = toonMat(0x232a35);
    const scorched = toonMat(0x1a1d22);
    const cyanWindow = new THREE.MeshBasicMaterial({ color: 0x92f4ff });
    const warmWindow = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
    const hangarField = new THREE.MeshBasicMaterial({ color: 0x62e6ff });
    const shieldCyan = new THREE.MeshBasicMaterial({ color: 0x56f0ff });
    const shieldAuraMat = new THREE.MeshBasicMaterial({
      color: 0x38d6ff,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const turboGreen = new THREE.MeshBasicMaterial({ color: 0x52ff74 });

    // 1. Sculpted 360m Triangular Wedge Hull (+Z bow at +185, -Z stern at -175, beam 224m)
    const wedgeShape = new THREE.Shape();
    wedgeShape.moveTo(0, 185);
    wedgeShape.lineTo(112, -135);
    wedgeShape.lineTo(86, -175);
    wedgeShape.lineTo(-86, -175);
    wedgeShape.lineTo(-112, -135);
    wedgeShape.closePath();

    const hullGeo = new THREE.ExtrudeGeometry(wedgeShape, {
      depth: 28,
      bevelEnabled: true,
      bevelThickness: 3.0,
      bevelSize: 2.2,
      bevelSegments: 1,
    });
    hullGeo.rotateX(Math.PI / 2);
    hullGeo.translate(0, 14, 0);

    // Taper wedge vertically toward the razor bow AND laterally toward the port/starboard trenches
    const hp = hullGeo.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      const x = hp.getX(i);
      const y = hp.getY(i);
      const z = hp.getZ(i);
      const u = clamp((z + 175) / 360, 0, 1); // 0 at stern -> 1 at nose
      const maxEdgeX = z < -135 ? lerp(86, 112, (z + 175) / 40) : Math.max(2.5, lerp(112, 1.5, (z + 135) / 320));
      const latFrac = clamp(Math.abs(x) / maxEdgeX, 0, 1);
      const longScale = lerp(1.08, 0.14, Math.pow(u, 0.92));
      const latScale = 1.0 - 0.56 * Math.pow(latFrac, 0.9);
      hp.setY(i, y * longScale * latScale);
    }
    hullGeo.computeVertexNormals();

    const mainHull = new THREE.Mesh(hullGeo, hullLight);
    addInkOutline(mainHull, 1.014);
    this.sdGroup.add(mainHull);

    // Dorsal armor spine ridge & lateral dark mechanical side trenches
    const spine = new THREE.Mesh(new THREE.BoxGeometry(10, 4.2, 265), hullMid);
    spine.position.set(0, 12.2, 12);
    spine.rotation.x = 0.042;
    this.sdGroup.add(spine);

    for (const side of [-1, 1]) {
      const trenchLen = 336;
      const trenchAngle = Math.atan2(112, 320); // ~0.337 rad
      const trench = new THREE.Mesh(new THREE.BoxGeometry(5.5, 5.2, trenchLen), darkMetal);
      trench.position.set(side * 55, 0, 24);
      trench.rotation.y = side * -trenchAngle;
      this.sdGroup.add(trench);

      // Micro city-light viewport clusters along the lateral trenches for colossal scale
      for (let k = 0; k < 10; k++) {
        const f = (k + 0.5) / 10;
        const wz = lerp(-124, 162, f);
        const wx = side * lerp(108, 9, f);
        const lit = new THREE.Mesh(
          new THREE.BoxGeometry(1.4, 0.95, 9.5),
          k % 3 === 0 ? warmWindow : cyanWindow,
        );
        lit.position.set(wx, 0.3, wz);
        lit.rotation.y = side * -trenchAngle;
        this.sdGroup.add(lit);
      }
    }

    // 2. Ventral Illuminated Main Hangar Bay Recess + Secondary Forward Bay + Aft Reactor Bulb
    const hangarFrame = new THREE.Mesh(new THREE.BoxGeometry(46, 7.5, 78), darkMetal);
    hangarFrame.position.set(0, -8.5, 46);
    addInkOutline(hangarFrame, 1.022);
    const hangarVoid = new THREE.Mesh(new THREE.BoxGeometry(36, 4.5, 68), scorched);
    hangarVoid.position.set(0, -10.8, 46);
    const hangarGlowMesh = new THREE.Mesh(new THREE.PlaneGeometry(33, 64).rotateX(Math.PI / 2), hangarField);
    hangarGlowMesh.position.set(0, -12.8, 46);
    // Secondary forward launch bay
    const fwdBay = new THREE.Mesh(new THREE.BoxGeometry(20, 5.2, 24), darkMetal);
    fwdBay.position.set(0, -6.5, 108);
    const fwdBayGlow = new THREE.Mesh(new THREE.PlaneGeometry(15, 19).rotateX(Math.PI / 2), hangarField);
    fwdBayGlow.position.set(0, -9.2, 108);
    // Aft ventral solar ionization reactor bulb
    const reactorDome = new THREE.Mesh(
      new THREE.SphereGeometry(21, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55).rotateX(Math.PI),
      hullMid,
    );
    reactorDome.position.set(0, -12.5, -58);
    addInkOutline(reactorDome, 1.025);
    this.sdGroup.add(hangarFrame, hangarVoid, hangarGlowMesh, fwdBay, fwdBayGlow, reactorDome);

    // 3. Stepped Dorsal Command Superstructure Terraces (3 graphic cel-shaded tiers)
    const tiers: [number, number, number, number, number, number][] = [
      // [rearHalfW, frontHalfW, zRear, zFront, yBase, height]
      [54, 18, -148, 42, 13.5, 6.5],
      [38, 12, -138, 14, 20.0, 5.8],
      [24, 8, -128, -18, 25.8, 5.2],
    ];
    tiers.forEach(([rw, fw, zr, zf, yb, th], idx) => {
      const ts = new THREE.Shape();
      ts.moveTo(-fw, zf);
      ts.lineTo(fw, zf);
      ts.lineTo(rw, zr);
      ts.lineTo(-rw, zr);
      ts.closePath();
      const tg = new THREE.ExtrudeGeometry(ts, { depth: th, bevelEnabled: true, bevelThickness: 0.8, bevelSize: 0.8, bevelSegments: 1 });
      tg.rotateX(Math.PI / 2);
      tg.translate(0, yb + th, 0);
      const tm = new THREE.Mesh(tg, idx % 2 === 0 ? hullMid : hullLight);
      addInkOutline(tm, 1.02);
      this.sdGroup.add(tm);

      // Recessed dark greeble fascia & glowing command window slits on each step
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(fw * 1.65, th * 0.55, 1.8), trenchSlate);
      fascia.position.set(0, yb + th * 0.48, zf + 0.3);
      const slit = new THREE.Mesh(new THREE.BoxGeometry(fw * 1.25, 0.85, 2.0), cyanWindow);
      slit.position.set(0, yb + th * 0.52, zf + 0.35);
      this.sdGroup.add(fascia, slit);
    });

    // 4. Tall Bridge Neck + Wide Horizontal Hammerhead Bridge Tower + Glowing Cyan Slit Windows
    const bridgeNeck = new THREE.Mesh(new THREE.BoxGeometry(17, 25, 13), trenchSlate);
    bridgeNeck.position.set(0, 41.5, -112);
    bridgeNeck.rotation.x = -0.10;
    addInkOutline(bridgeNeck, 1.028);

    const neckSpine = new THREE.Mesh(new THREE.BoxGeometry(6.5, 26, 15.5), hullMid);
    neckSpine.position.set(0, 41.5, -112);
    neckSpine.rotation.x = -0.10;

    // Wide horizontal hammerhead bridge module (58m wide!)
    const bridgeShape = new THREE.Shape();
    bridgeShape.moveTo(-22, 6.5);
    bridgeShape.lineTo(22, 6.5);
    bridgeShape.lineTo(29, 1.2);
    bridgeShape.lineTo(29, -2.5);
    bridgeShape.lineTo(23, -6.5);
    bridgeShape.lineTo(-23, -6.5);
    bridgeShape.lineTo(-29, -2.5);
    bridgeShape.lineTo(-29, 1.2);
    bridgeShape.closePath();
    const bridgeGeo = new THREE.ExtrudeGeometry(bridgeShape, {
      depth: 16,
      bevelEnabled: true,
      bevelThickness: 1.2,
      bevelSize: 1.0,
      bevelSegments: 1,
    });
    bridgeGeo.translate(0, 0, -8);
    const bridgeTower = new THREE.Mesh(bridgeGeo, hullLight);
    bridgeTower.position.set(0, 58, -110);
    addInkOutline(bridgeTower, 1.022);

    // Forward recessed command viewport bay + glowing cyan bridge slit windows
    const bridgeVisorRecess = new THREE.Mesh(new THREE.BoxGeometry(34, 4.4, 2.2), darkMetal);
    bridgeVisorRecess.position.set(0, 58.4, -101.2);
    const mainBridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(28, 1.35, 2.5), cyanWindow);
    mainBridgeSlit.position.set(0, 59.0, -101.0);
    const lowerBridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(20, 0.75, 2.5), cyanWindow);
    lowerBridgeSlit.position.set(0, 57.1, -101.0);
    this.sdGroup.add(bridgeNeck, neckSpine, bridgeTower, bridgeVisorRecess, mainBridgeSlit, lowerBridgeSlit);

    // 5. Two Destructible Deflector Shield Generator Domes atop the Bridge (hp = 160 each)
    for (const side of [-1, 1]) {
      const label = side > 0 ? 'Star Destroyer Port Shield Dome' : 'Star Destroyer Starboard Shield Dome';
      const root = new THREE.Group();
      root.position.set(side * 20, 69.5, -110);
      this.sdGroup.add(root);

      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.6, 5.2, 8), trenchSlate);
      pedestal.position.y = -3.8;
      root.add(pedestal);

      const intact = new THREE.Group();
      const dome = new THREE.Mesh(new THREE.IcosahedronGeometry(6.8, 1), hullLight);
      addInkOutline(dome, 1.035);
      const eqRing = new THREE.Mesh(new THREE.TorusGeometry(7.5, 0.52, 8, 24).rotateX(Math.PI / 2), shieldCyan);
      const vertVane1 = new THREE.Mesh(new THREE.TorusGeometry(7.1, 0.25, 6, 18), shieldCyan);
      const aura = new THREE.Mesh(new THREE.SphereGeometry(9.4, 14, 10), shieldAuraMat);
      intact.add(dome, eqRing, vertVane1, aura);

      const wreck = new THREE.Group();
      const crater = new THREE.Mesh(new THREE.DodecahedronGeometry(4.2, 0), scorched);
      crater.scale.set(1.1, 0.55, 1.1);
      crater.position.y = -1.5;
      const shard1 = new THREE.Mesh(new THREE.BoxGeometry(1.2, 4.2, 1.0), darkMetal);
      shard1.position.set(1.2, 0.4, 0.5);
      shard1.rotation.z = -0.4;
      wreck.add(crater, shard1);

      root.add(intact, wreck);

      this.subsystems.push(
        new CapitalSubsystem(
          'shield_dome',
          label,
          160,
          12.5,
          root,
          intact,
          wreck,
          null,
          new THREE.Vector3(0, 0, 0),
          aura,
          (sub, destroyed) => this.handleSubsystemHit(sub, destroyed),
        ),
      );
    }

    // 6. Six Destructible Heavy Turbolaser Batteries along the Dorsal Trenches (hp = 90 each)
    const batteryCoords: [number, number, number][] = [
      [44, 16.5, -88],
      [-44, 16.5, -88],
      [35, 15.8, -36],
      [-35, 15.8, -36],
      [25, 14.8, 16],
      [-25, 14.8, 16],
    ];
    batteryCoords.forEach(([bx, by, bz], idx) => {
      const side = bx >= 0 ? 1 : -1;
      const root = new THREE.Group();
      root.position.set(bx, by, bz);
      this.sdGroup.add(root);

      const barbette = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.8, 3.6, 8), trenchSlate);
      barbette.position.y = -1.2;
      addInkOutline(barbette, 1.03);
      root.add(barbette);

      const intact = new THREE.Group();
      const pivot = new THREE.Group();
      pivot.rotation.y = side > 0 ? 0.38 : -0.18;

      const house = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.6, 7.6), hullMid);
      house.position.y = 1.6;
      addInkOutline(house, 1.035);

      const capRing = new THREE.Mesh(new THREE.TorusGeometry(3.8, 0.28, 6, 16).rotateX(Math.PI / 2), turboGreen);
      capRing.position.y = 0.2;

      for (const gx of [-1.85, 1.85]) {
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.58, 9.2, 8).rotateX(Math.PI / 2), darkMetal);
        barrel.position.set(gx, 2.1, 5.2);
        barrel.rotation.x = -0.12;
        const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 1.1, 8).rotateX(Math.PI / 2), turboGreen);
        tip.position.set(gx, 2.6, 9.6);
        pivot.add(barrel, tip);
      }
      pivot.add(house, capRing);
      intact.add(pivot);

      const wreck = new THREE.Group();
      const burnt = new THREE.Mesh(new THREE.DodecahedronGeometry(3.5, 0), scorched);
      burnt.scale.set(1.2, 0.6, 1.2);
      burnt.position.y = 0.8;
      const bentBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.5, 5.5, 6).rotateX(Math.PI / 2), scorched);
      bentBarrel.position.set(0.8, 1.4, 2.6);
      bentBarrel.rotation.set(0.35, 0.4, 0);
      wreck.add(burnt, bentBarrel);

      root.add(intact, wreck);

      this.subsystems.push(
        new CapitalSubsystem(
          'turbolaser',
          `Heavy Turbolaser Battery #${idx + 1}`,
          90,
          9.5,
          root,
          intact,
          wreck,
          pivot,
          new THREE.Vector3(0, 2.5, 10.2),
          capRing,
          (sub, destroyed) => this.handleSubsystemHit(sub, destroyed),
        ),
      );
    });

    // 7. Stern Bulkhead: 3 Massive Glowing Cyan Main Ion Engines + 4 Auxiliary Engine Nozzles
    const sternPlate = new THREE.Mesh(new THREE.BoxGeometry(162, 22, 6), darkMetal);
    sternPlate.position.set(0, 0.5, -174);
    this.sdGroup.add(sternPlate);

    const ionDiscMat = new THREE.MeshBasicMaterial({ color: 0xbaf6ff });
    for (const mx of [-42, 0, 42]) {
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 14.8, 18, 16).rotateX(Math.PI / 2), trenchSlate);
      bell.position.set(mx, 1.0, -181);
      addInkOutline(bell, 1.028);
      const inner = new THREE.Mesh(new THREE.CircleGeometry(11.4, 18), ionDiscMat);
      inner.position.set(mx, 1.0, -190.2);
      inner.rotation.y = Math.PI;
      const plume = this.buildIonPlume(12.2, 46);
      plume.position.set(mx, 1.0, -190);
      this.sdGroup.add(bell, inner, plume);
      this.sdEnginePlumes.push(plume);
    }
    for (const [ax, ay] of [
      [-68, 2.5],
      [-21, -3.5],
      [21, -3.5],
      [68, 2.5],
    ]) {
      const auxBell = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 7.6, 12, 12).rotateX(Math.PI / 2), darkMetal);
      auxBell.position.set(ax, ay, -179);
      addInkOutline(auxBell, 1.03);
      const auxDisc = new THREE.Mesh(new THREE.CircleGeometry(5.5, 14), ionDiscMat);
      auxDisc.position.set(ax, ay, -185.2);
      auxDisc.rotation.y = Math.PI;
      const auxPlume = this.buildIonPlume(5.8, 24);
      auxPlume.position.set(ax, ay, -185);
      this.sdGroup.add(auxBell, auxDisc, auxPlume);
      this.sdEnginePlumes.push(auxPlume);
    }
  }

  private buildAllianceCruiser() {
    // ~190m long 2003 Clone Wars cel-shaded Republic/Alliance Flagship Cruiser (crimson & cream livery)
    this.cruiserGroup.position.copy(this.allianceCruiserPos);
    this.cruiserGroup.rotation.set(0.03, -2.52, -0.08, 'YXZ');
    this.cruiserGroup.updateMatrixWorld(true);
    this.cruiserInvQuat.copy(this.cruiserGroup.quaternion).invert();
    this.group.add(this.cruiserGroup);

    const cream = toonMat(0xe8e2d5);
    const crimson = toonMat(0xc2272c);
    const slate = toonMat(0x5b6675);
    const dark = toonMat(0x232934);
    const bridgeCyan = new THREE.MeshBasicMaterial({ color: 0x8ff5ff });
    const ionDiscMat = new THREE.MeshBasicMaterial({ color: 0xbef7ff });

    // Sleek 190m spearhead cruiser hull (-95..+95)
    const hullShape = new THREE.Shape();
    hullShape.moveTo(0, 95);
    hullShape.lineTo(10, 84);
    hullShape.lineTo(25, 18);
    hullShape.lineTo(28, -32);
    hullShape.lineTo(20, -90);
    hullShape.lineTo(-20, -90);
    hullShape.lineTo(-28, -32);
    hullShape.lineTo(-25, 18);
    hullShape.lineTo(-10, 84);
    hullShape.closePath();

    const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
      depth: 18,
      bevelEnabled: true,
      bevelThickness: 2.6,
      bevelSize: 2.2,
      bevelSegments: 1,
    });
    hullGeo.rotateX(Math.PI / 2);
    hullGeo.translate(0, 9, 0);

    const hp = hullGeo.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      const x = hp.getX(i);
      const y = hp.getY(i);
      const z = hp.getZ(i);
      const fwdT = smoothstep(20, 95, z);
      const latT = clamp(Math.abs(x) / 30, 0, 1);
      hp.setY(i, y * (1 - 0.48 * fwdT) * (1 - 0.34 * latT));
    }
    hullGeo.computeVertexNormals();

    const hull = new THREE.Mesh(hullGeo, cream);
    addInkOutline(hull, 1.018);
    this.cruiserGroup.add(hull);

    // Bold crimson Clone Wars Republic/Alliance prow armor & dorsal command stripe
    const prowCap = new THREE.Mesh(new THREE.BoxGeometry(15.5, 10.5, 36), crimson);
    prowCap.position.set(0, 0.5, 72);
    addInkOutline(prowCap, 1.025);
    const dorsalStripe = new THREE.Mesh(new THREE.BoxGeometry(11.5, 3.2, 148), crimson);
    dorsalStripe.position.set(0, 10.2, 4);
    const keelFin = new THREE.Mesh(new THREE.BoxGeometry(6.5, 7.5, 86), slate);
    keelFin.position.set(0, -10.8, -10);
    addInkOutline(keelFin, 1.024);
    this.cruiserGroup.add(prowCap, dorsalStripe, keelFin);

    // Broadside Gun Decks + Heavy Sponsons (store world muzzles for broadside salvos!)
    const localMuzzles: THREE.Vector3[] = [];
    for (const side of [-1, 1]) {
      const sponson = new THREE.Mesh(new THREE.BoxGeometry(8.5, 7.2, 74), slate);
      sponson.position.set(side * 28.5, 0.5, -8);
      addInkOutline(sponson, 1.028);
      const crimsonBand = new THREE.Mesh(new THREE.BoxGeometry(9.0, 2.2, 54), crimson);
      crimsonBand.position.set(side * 28.6, 1.2, -6);
      this.cruiserGroup.add(sponson, crimsonBand);

      for (const gz of [-30, -8, 16, 42]) {
        const turret = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.8, 4.8), cream);
        turret.position.set(side * 25, 6.2, gz);
        addInkOutline(turret, 1.035);
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 6.4, 6).rotateX(Math.PI / 2), dark);
        barrel.position.set(side * 26.2, 6.6, gz + 3.4);
        this.cruiserGroup.add(turret, barrel);
        localMuzzles.push(new THREE.Vector3(side * 26.5, 6.8, gz + 6.5));
      }
    }

    // Dorsal Command Spire with glowing cyan bridge windows
    const spireNeck = new THREE.Mesh(new THREE.BoxGeometry(9.5, 14, 15), slate);
    spireNeck.position.set(0, 16.5, -46);
    spireNeck.rotation.x = -0.14;
    addInkOutline(spireNeck, 1.03);

    const spireBridge = new THREE.Mesh(new THREE.BoxGeometry(24, 6.2, 12), cream);
    spireBridge.position.set(0, 24.8, -48);
    addInkOutline(spireBridge, 1.03);

    const spireCap = new THREE.Mesh(new THREE.BoxGeometry(18, 2.0, 10), crimson);
    spireCap.position.set(0, 28.5, -48.5);
    const bridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(19, 1.2, 12.6), bridgeCyan);
    bridgeSlit.position.set(0, 25.2, -47.9);
    this.cruiserGroup.add(spireNeck, spireBridge, spireCap, bridgeSlit);

    // Twin Massive Glowing Cyan Rear Engines + 2 Outboard Trim Nozzles
    for (const side of [-1, 1]) {
      const mainPod = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 8.4, 22, 14).rotateX(Math.PI / 2), slate);
      mainPod.position.set(side * 10.5, 1.2, -89);
      addInkOutline(mainPod, 1.03);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(6.5, 16), ionDiscMat);
      glow.position.set(side * 10.5, 1.2, -100.2);
      glow.rotation.y = Math.PI;
      const plume = this.buildIonPlume(6.8, 30);
      plume.position.set(side * 10.5, 1.2, -100);

      const trimPod = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.4, 15, 12).rotateX(Math.PI / 2), dark);
      trimPod.position.set(side * 21.5, -0.5, -87);
      const trimGlow = new THREE.Mesh(new THREE.CircleGeometry(3.3, 12), ionDiscMat);
      trimGlow.position.set(side * 21.5, -0.5, -94.7);
      trimGlow.rotation.y = Math.PI;
      const trimPlume = this.buildIonPlume(3.5, 16);
      trimPlume.position.set(side * 21.5, -0.5, -94.6);

      this.cruiserGroup.add(mainPod, glow, plume, trimPod, trimGlow, trimPlume);
      this.cruiserEnginePlumes.push(plume, trimPlume);
    }

    this.cruiserGroup.updateMatrixWorld(true);
    for (const lm of localMuzzles) {
      this.cruiserMuzzles.push(lm.applyMatrix4(this.cruiserGroup.matrixWorld));
    }
  }

  private buildStarDestroyerDebris() {
    // 18 massive cel-shaded hull plate fragments (armor wedges, bridge wings, ion engine bells, reactor dome & dorsal terraces)
    const hullLight = toonMat(0xd0d7e0);
    const hullMid = toonMat(0xa5b0be);
    const slate = toonMat(0x556070);
    const scorched = toonMat(0x1b2029);
    const molten = new THREE.MeshBasicMaterial({ color: 0xff7a22 });

    const plateSpecs: {
      offset: [number, number, number];
      outDir: [number, number, number];
      size: [number, number, number];
      mat: THREE.Material;
      subSize: [number, number, number];
      subMat: THREE.Material;
      isEngine?: boolean;
      speed: number;
      spread: number;
    }[] = [
      // 1-2: Towering Hammerhead Bridge Wings
      { offset: [-19, 58, -110], outDir: [-0.65, 0.68, -0.32], size: [24, 10, 15], mat: hullLight, subSize: [14, 4, 12], subMat: slate, speed: 58, spread: 12 },
      { offset: [19, 55, -110], outDir: [0.66, 0.65, -0.28], size: [24, 13, 15], mat: hullLight, subSize: [10, 14, 11], subMat: slate, speed: 56, spread: 12 },
      // 3-5: Three Massive Stern Main Ion Engine Bells
      { offset: [-42, 1, -180], outDir: [-0.48, 0.16, -0.86], size: [22, 18, 22], mat: slate, subSize: [16, 12, 10], subMat: scorched, isEngine: true, speed: 52, spread: 14 },
      { offset: [0, 1, -182], outDir: [0.05, -0.22, -0.97], size: [24, 18, 22], mat: slate, subSize: [18, 12, 10], subMat: scorched, isEngine: true, speed: 48, spread: 14 },
      { offset: [42, 1, -180], outDir: [0.48, 0.18, -0.85], size: [22, 18, 22], mat: slate, subSize: [16, 12, 10], subMat: scorched, isEngine: true, speed: 53, spread: 14 },
      // 6: Ventral Solar Ionization Reactor Bulb Section
      { offset: [0, -13, -58], outDir: [0.12, -0.94, -0.25], size: [28, 14, 28], mat: hullMid, subSize: [18, 8, 18], subMat: scorched, speed: 46, spread: 15 },
      // 7: Razor Bow Prow Wedge Tip
      { offset: [0, 3, 150], outDir: [0.04, 0.15, 0.98], size: [22, 8, 46], mat: hullLight, subSize: [12, 5, 32], subMat: scorched, speed: 64, spread: 14 },
      // 8-9: Forward Port & Starboard Sloped Wedge Armor Plates
      { offset: [-26, 5, 96], outDir: [-0.76, 0.25, 0.58], size: [30, 7.5, 44], mat: hullLight, subSize: [8, 6, 36], subMat: scorched, speed: 55, spread: 15 },
      { offset: [26, 5, 96], outDir: [0.76, 0.22, 0.58], size: [30, 7.5, 44], mat: hullLight, subSize: [8, 6, 36], subMat: scorched, speed: 54, spread: 15 },
      // 10-11: Mid-Ship Port & Starboard Trench Hull Wings
      { offset: [-56, 4, 18], outDir: [-0.90, 0.20, 0.18], size: [36, 9, 50], mat: hullLight, subSize: [10, 6, 44], subMat: slate, speed: 50, spread: 17 },
      { offset: [56, 4, 18], outDir: [0.90, 0.24, 0.18], size: [36, 9, 50], mat: hullLight, subSize: [10, 6, 44], subMat: slate, speed: 51, spread: 17 },
      // 12: Ventral Main Hangar Bay Frame Girder
      { offset: [0, -8, 46], outDir: [-0.15, -0.88, 0.42], size: [34, 8, 42], mat: scorched, subSize: [24, 5, 30], subMat: slate, speed: 44, spread: 15 },
      // 13-14: Stepped Dorsal Superstructure Terraces (Port & Starboard)
      { offset: [-28, 18, -72], outDir: [-0.62, 0.72, -0.22], size: [30, 10, 46], mat: hullMid, subSize: [18, 6, 32], subMat: scorched, speed: 49, spread: 15 },
      { offset: [28, 18, -72], outDir: [0.62, 0.70, -0.20], size: [30, 10, 46], mat: hullMid, subSize: [18, 6, 32], subMat: scorched, speed: 48, spread: 15 },
      // 15: Upper Command Terrace Spine Block
      { offset: [0, 26, -88], outDir: [0.08, 0.92, -0.32], size: [28, 10, 40], mat: hullLight, subSize: [16, 6, 28], subMat: slate, speed: 54, spread: 14 },
      // 16-17: Colossal Aft Quarter Hull Wings
      { offset: [-78, 5, -118], outDir: [-0.84, -0.18, -0.50], size: [40, 11, 48], mat: hullLight, subSize: [22, 7, 34], subMat: scorched, speed: 45, spread: 18 },
      { offset: [78, 5, -118], outDir: [0.84, -0.15, -0.50], size: [40, 11, 48], mat: hullLight, subSize: [22, 7, 34], subMat: scorched, speed: 46, spread: 18 },
      // 18: Central Dorsal Armor Spine Ridge
      { offset: [0, 13, 14], outDir: [-0.08, 0.86, 0.48], size: [16, 8, 56], mat: hullMid, subSize: [10, 5, 44], subMat: scorched, speed: 57, spread: 15 },
    ];

    for (const s of plateSpecs) {
      const g = new THREE.Group();
      const mainMesh = s.isEngine
        ? new THREE.Mesh(new THREE.CylinderGeometry(11.5, 14, 18, 14).rotateX(Math.PI / 2), s.mat)
        : new THREE.Mesh(new THREE.BoxGeometry(s.size[0], s.size[1], s.size[2]), s.mat);
      addInkOutline(mainMesh, 1.028);

      const girder = new THREE.Mesh(new THREE.BoxGeometry(s.subSize[0], s.subSize[1], s.subSize[2]), s.subMat);
      girder.position.set(1.5, -1.8, -1.5);
      girder.rotation.set(0.08, -0.12, 0.06);

      const moltenEdge = new THREE.Mesh(
        new THREE.BoxGeometry(s.size[0] * 0.76, Math.max(1.6, s.size[1] * 0.3), Math.max(2.2, s.size[2] * 0.2)),
        molten,
      );
      moltenEdge.position.set(0, -s.size[1] * 0.28, -s.size[2] * 0.36);

      g.add(mainMesh, girder, moltenEdge);
      g.visible = false;
      this.group.add(g);

      this.sdDebrisChunks.push({
        group: g,
        homeOffset: new THREE.Vector3(s.offset[0], s.offset[1], s.offset[2]),
        outDir: new THREE.Vector3(s.outDir[0], s.outDir[1], s.outDir[2]).normalize(),
        vel: new THREE.Vector3(),
        rotAxis: new THREE.Vector3(0, 1, 0),
        rotSpeed: 1,
        baseSpeed: s.speed,
        trailSpread: s.spread,
        trailAcc: 0,
        life: 0,
        maxLife: 4.5,
        active: false,
      });
    }
  }

  private buildImperialFrigates() {
    // 1. Port Flank Hostile Imperial Escort Frigate at (-240, ORBIT_Y + 75, -140)
    this.frigates.push(
      new ImperialFrigate(
        this,
        this.game,
        0,
        'escort',
        this.escortFrigatePos,
        new THREE.Euler(0.04, 0.72, -0.06, 'YXZ'),
        this.rnd,
      ),
    );
    // 2. Starboard Flank Hostile Imperial Assault Frigate at (260, ORBIT_Y + 60, -240)
    this.frigates.push(
      new ImperialFrigate(
        this,
        this.game,
        1,
        'assault',
        this.assaultFrigatePos,
        new THREE.Euler(0.03, -0.10, 0.05, 'YXZ'),
        this.rnd,
      ),
    );
  }

  private buildOrbitalAsteroids() {
    const rockMatA = toonMat(0x59606c);
    const rockMatB = toonMat(0x434954);

    for (let i = 0; i < 14; i++) {
      const angle = (i / 14) * Math.PI * 2 + this.rnd() * 0.32;
      const dist = 365 + this.rnd() * 310;
      const radius = 9 + this.rnd() * 19;
      const geo = new THREE.IcosahedronGeometry(radius, 1);
      const pos = geo.attributes.position;
      // Deterministic faceted perturbation so every asteroid is an angular Clone Wars rock
      const sx = 0.78 + this.rnd() * 0.5;
      const sy = 0.65 + this.rnd() * 0.5;
      const sz = 0.78 + this.rnd() * 0.5;
      for (let k = 0; k < pos.count; k++) {
        const vx = pos.getX(k);
        const vy = pos.getY(k);
        const vz = pos.getZ(k);
        const bump = 0.84 + 0.30 * Math.sin(vx * 0.37 + vy * 0.51 + i) * Math.cos(vz * 0.41 - i);
        pos.setXYZ(k, vx * sx * bump, vy * sy * bump, vz * sz * bump);
      }
      geo.computeVertexNormals();

      const mesh = new THREE.Mesh(geo, i % 2 === 0 ? rockMatA : rockMatB);
      addInkOutline(mesh, 1.032);
      const worldPos = new THREE.Vector3(
        this.center.x + Math.cos(angle) * dist,
        ORBIT_Y + (this.rnd() - 0.5) * 230,
        this.center.z + Math.sin(angle) * dist,
      );
      // Keep safe clearance around both flanking Imperial Frigates & Alliance Cruiser
      for (const capPos of [this.escortFrigatePos, this.assaultFrigatePos, this.allianceCruiserPos]) {
        if (worldPos.distanceTo(capPos) < 105) {
          _v1.copy(worldPos).sub(this.center).setY(0).normalize();
          worldPos.addScaledVector(_v1, 115);
        }
      }
      mesh.position.copy(worldPos);
      mesh.rotation.set(this.rnd() * 6, this.rnd() * 6, this.rnd() * 6);
      this.group.add(mesh);

      this.asteroids.push({
        mesh,
        pos: worldPos,
        radius: radius * Math.max(sx, sy, sz),
        rotAxis: new THREE.Vector3(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).normalize(),
        rotSpeed: 0.05 + this.rnd() * 0.14,
      });
    }
  }

  // --------------------------------------------------------------------------
  // Star Destroyer Shields, Subsystems, Hull Damage & 3-Phase Catastrophic Destruction
  // --------------------------------------------------------------------------
  private countAliveShieldDomes(): number {
    let domes = 0;
    for (let i = 0; i < this.subsystems.length; i++) {
      if (this.subsystems[i].alive && this.subsystems[i].kind === 'shield_dome') domes++;
    }
    return domes;
  }

  areSdShieldsUp(): boolean {
    return !this.sdDestroyed && this.countAliveShieldDomes() > 0;
  }

  private handleSubsystemHit(sub: CapitalSubsystem, destroyed: boolean) {
    if (this.sdDestroyed) return;
    sub.syncWorldPos();
    if (!destroyed) {
      if (this.group.visible) {
        this.game.fx.burst(sub.pos, sub.kind === 'shield_dome' ? 0x62f0ff : 0x70ff88, 16, 12, { life: 0.35, gravity: 0 });
      }
      return;
    }

    this.kills++;
    const isDome = sub.kind === 'shield_dome';
    if (this.group.visible) {
      this.game.fx.explosion(sub.pos, isDome ? 3.9 : 2.7);
      this.game.fx.flash(sub.pos, isDome ? 0x58f0ff : 0x60ff80, isDome ? 20 : 12, 0.44);
      this.game.fx.burst(sub.pos, isDome ? 0x58f0ff : 0xffb858, isDome ? 90 : 58, 30, {
        life: 1.15,
        gravity: 0,
        drag: 1.05,
      });
      this.game.audio.explosion();
      if (this.inSpace) {
        this.game.cam.shake(isDome ? 0.55 : 0.36);
      }
    }
    this.game.input.rumble(280, 0.85, 0.96);

    // Bonus hull damage: +150 per Shield Generator Dome, +65 per Heavy Turbolaser Battery!
    const bonusHullDmg = isDome ? 150 : 65;
    this.sdHull = Math.max(0, this.sdHull - bonusHullDmg);

    const remaining = this.subsystems.filter((s) => s.alive).length;
    this.game.research.log('capital_subsystem_destroyed', {
      kind: sub.kind,
      remaining,
      sdHull: Math.round(this.sdHull),
    });

    if (this.sdHull <= 0) {
      this.triggerStarDestroyerDestruction();
      return;
    }

    if (isDome) {
      const domesAlive = this.countAliveShieldDomes();
      if (domesAlive === 0) {
        if (this.group.visible) {
          this.sdLocalToWorld(0, 58, -108, _v1);
          this.game.fx.flash(_v1, 0x58f6ff, 42, 0.65);
          this.sdShockwave.triggerHyperspace(_v1, this.starDestroyerYaw, 120, 0.52);
        }
        this.game.hud.toast('Star Destroyer shields DOWN — attack the hull & bridge!', '#6ff4ff');
      } else {
        this.game.hud.toast('Star Destroyer Shield Dome Destroyed! (1 shield dome left)', '#6ff4ff');
      }
    } else {
      const turretsLeft = this.subsystems.filter((s) => s.alive && s.kind === 'turbolaser').length;
      this.game.hud.toast(
        `Star Destroyer Turbolaser Destroyed! (${turretsLeft}/6 batteries left)`,
        '#ffd268',
      );
    }
  }

  private damageStarDestroyerHull(
    rawDamage: number,
    hitPos: THREE.Vector3,
    isHeavyHit: boolean,
    hitNormal?: THREE.Vector3,
  ) {
    if (this.sdDestroyed) return;

    const shieldsUp = this.areSdShieldsUp();
    const effectiveDmg = shieldsUp ? rawDamage * 0.45 : rawDamage;
    this.sdHull = Math.max(0, this.sdHull - effectiveDmg);

    if (this.group.visible) {
      if (shieldsUp) {
        // Deflector shields active (45% hull bleed-through): bright cyan shield ripple flash!
        if (hitNormal) {
          this.shieldRipples.spawn(hitPos, hitNormal, isHeavyHit ? 28 : 13.5, isHeavyHit ? 0.42 : 0.30);
        }
        this.game.fx.flash(hitPos, 0x4cf4ff, isHeavyHit ? 14.5 : 5.4, isHeavyHit ? 0.34 : 0.18);
        this.game.fx.burst(hitPos, 0x64f6ff, isHeavyHit ? 42 : 15, isHeavyHit ? 22 : 12, {
          life: 0.34,
          gravity: 0,
          drag: 1.8,
        });
        if (isHeavyHit) this.game.audio.explosion();
      } else {
        // Deflector shields DOWN (100% full hull damage): fiery orange-red armor explosions!
        this.sdLaserBlastCount++;
        if (isHeavyHit) {
          this.game.fx.explosion(hitPos, 2.65);
          this.game.fx.flash(hitPos, 0xff561c, 15.5, 0.38);
          this.game.fx.burst(hitPos, 0xff6e22, 60, 28, { life: 0.88, gravity: 0, drag: 1.05 });
          this.game.audio.explosion();
          if (this.inSpace) this.game.cam.shake(0.35);
        } else {
          this.game.fx.flash(hitPos, 0xff521a, 5.6, 0.22);
          this.game.fx.burst(hitPos, 0xff6820, 22, 16, { life: 0.5, gravity: 0, drag: 1.3 });
          this.game.fx.burst(hitPos, 0xffc84e, 9, 11, { life: 0.32, gravity: 0, drag: 1.6 });
          if (this.sdLaserBlastCount % 4 === 0) {
            this.game.fx.explosion(hitPos, 1.3);
          }
        }
      }
    }

    if (this.sdHull <= 0) {
      this.triggerStarDestroyerDestruction();
    }
  }

  private triggerStarDestroyerDestruction() {
    if (this.sdDestroyed) return;
    this.sdHull = 0;
    this.sdDestroyed = true;
    this.sdDeathTimer = 0;
    this.sdCoreDetonated = false;
    this.sdChainIdx = 0;
    this.sdEchoTimer = 0;
    this.kills++;

    // Disable bridge & all subsystems immediately so homing locks clear cleanly
    this.sdBridgeTarget.alive = false;
    for (let i = 0; i < this.subsystems.length; i++) {
      this.subsystems[i].forceDestroyVisual();
    }

    if (this.group.visible) {
      this.sdLocalToWorld(0, 58, -108, _v1);
      this.game.fx.explosion(_v1, 5.4);
      this.game.fx.flash(_v1, 0xfff0a8, 36, 0.65);
      this.sdLocalToWorld(0, 14, -40, _v2);
      this.game.fx.explosion(_v2, 4.8);
      this.game.audio.explosion();
      if (this.inSpace) {
        this.game.cam.shake(0.95);
      }
    }

    this.game.input.rumble(680, 1.0, 1.0);
    this.game.hud.toast('★ STAR DESTROYER DESTROYED! ★', '#ffd84f');
    this.game.research.log('star_destroyer_destroyed', { kills: this.kills });
  }

  private triggerStarDestroyerCoreDetonation() {
    this.sdCoreDetonated = true;

    // Capture world blast centers along the listing dreadnought right before hiding intact hull
    const corePos = this.sdLocalToWorld(0, 10, -34, new THREE.Vector3());
    const sternPos = this.sdLocalToWorld(0, 4, -148, new THREE.Vector3());
    const bridgePos = this.sdLocalToWorld(0, 52, -108, new THREE.Vector3());
    const bowPos = this.sdLocalToWorld(0, 6, 88, new THREE.Vector3());

    // Launch 18 huge cel-shaded hull plate fragments spinning outward with fiery trails!
    launchDebrisChunks(this.sdDebrisChunks, this.sdGroup, this.rnd, 4.1, 4.8);
    this.sdGroup.visible = false;

    if (this.group.visible) {
      this.game.fx.explosion(corePos, 9.5);
      this.game.fx.explosion(sternPos, 6.2);
      this.game.fx.explosion(bridgePos, 6.5);
      this.game.fx.explosion(bowPos, 5.8);

      this.game.fx.flash(corePos, 0xffffff, 98, 0.85);
      this.game.fx.flash(corePos, 0xffc84a, 138, 1.2);

      this.game.fx.burst(corePos, 0xfff5cc, 220, 88, { life: 2.3, gravity: 0, drag: 0.52 });
      this.game.fx.burst(corePos, 0xff7420, 210, 68, { life: 2.7, gravity: 0, drag: 0.44 });
      this.game.fx.burst(corePos, 0x5ef2ff, 120, 96, { life: 1.7, gravity: 0, drag: 0.62 });

      // Phase 2 (4.5..7.5 s): Plasma Shockwave Sphere (20 -> 260 m) + Tilted Shockwave Ring (20 -> 340 m)!
      this.sdShockwave.triggerPlasma(corePos, {
        minSphere: 20,
        maxSphere: 260,
        minRing: 20,
        maxRing: 340,
        duration: 3.0,
        tiltX: 0.21,
        tiltY: this.starDestroyerYaw + 0.06,
        tiltZ: 0.35,
      });

      this.game.audio.explosion();
      this.sdEchoTimer = 0.24;
      if (this.inSpace) {
        this.game.cam.shake(1.0);
      }
    }
    this.game.input.rumble(820, 1.0, 1.0);
  }

  private respawnStarDestroyerBattlegroup() {
    this.sdDestroyed = false;
    this.sdHull = this.sdMaxHull;
    this.sdDeathTimer = 0;
    this.sdCoreDetonated = false;
    this.sdChainIdx = 0;
    this.sdEchoTimer = 0;
    this.sdHyperspaceSnapT = 0.35;

    hideDebrisChunks(this.sdDebrisChunks);

    this.sdGroup.rotation.set(0, this.starDestroyerYaw, 0, 'YXZ');
    this.sdGroup.position.copy(this.starDestroyerPos);
    this.syncSdTransform();

    // Start 230m back along local -Z for a dramatic hyperspace deceleration snap-in!
    this.sdLocalDirToWorld(0, 0, -230, _v1);
    this.sdGroup.position.copy(this.starDestroyerPos).add(_v1);
    this.sdGroup.scale.set(1, 1, 2.05);
    this.sdGroup.visible = true;
    this.syncSdTransform();

    for (let i = 0; i < this.sdEnginePlumes.length; i++) {
      this.sdEnginePlumes[i].visible = true;
      this.sdEnginePlumes[i].scale.set(1, 1, 1);
    }
    for (let i = 0; i < this.subsystems.length; i++) {
      this.subsystems[i].restore();
      this.subsystems[i].syncWorldPos();
    }
    this.sdBridgeTarget.alive = true;
    this.sdBridgeTarget.syncWorldPos();

    // Bring in fresh Escort Frigates & TIE wave if any were destroyed!
    for (let i = 0; i < this.frigates.length; i++) {
      if (!this.frigates[i].alive) {
        this.frigates[i].respawnFromHyperspace(false);
      }
    }
    for (let i = 0; i < this.enemyFighters.length; i++) {
      this.enemyFighters[i].forceLaunchIfWaiting();
    }

    if (this.group.visible) {
      this.game.fx.flash(this.starDestroyerPos, 0xdcffff, 92, 0.72);
      this.game.fx.burst(this.starDestroyerPos, 0x5ef4ff, 180, 78, { life: 0.95, gravity: 0, drag: 1.4 });
      this.sdShockwave.triggerHyperspace(this.starDestroyerPos, this.starDestroyerYaw, 215, 0.68);
      if (this.inSpace) {
        this.game.cam.shake(0.45);
      }
    }
    this.game.input.rumble(320, 0.7, 0.85);
    if (this.group.visible) {
      this.game.hud.toast('New Imperial Star Destroyer entering Meridian Orbit!', '#78f6ff');
    }
    this.game.research.log('star_destroyer_respawned', {});
  }

  // --------------------------------------------------------------------------
  // Bounding Wedge / Hull / Asteroid Collision Test
  // --------------------------------------------------------------------------
  private containsStarDestroyerPoint(pos: THREE.Vector3, radius = 3.5, outNormal?: THREE.Vector3): boolean {
    if (!this.sdGroup.visible) return false;
    const sd = this.worldToSdLocal(pos, _colLocal);
    if (Math.abs(sd.x) <= 125 + radius && Math.abs(sd.y) <= 85 + radius && sd.z >= -196 - radius && sd.z <= 192 + radius) {
      // Main triangular wedge core
      if (sd.z >= -184 - radius && sd.z <= 185 + radius) {
        const u = clamp((sd.z + 175) / 360, 0, 1);
        const halfW = sd.z < -135 ? lerp(84, 110, clamp((sd.z + 175) / 40, 0, 1)) : lerp(110, 2, clamp((sd.z + 135) / 320, 0, 1));
        if (Math.abs(sd.x) <= halfW + radius) {
          const latFrac = clamp(Math.abs(sd.x) / Math.max(4, halfW), 0, 1);
          const halfH = Math.max(2.0, 13.5 * lerp(1.05, 0.14, Math.pow(u, 0.92)) * (1.0 - 0.55 * latFrac));
          // Allow flying cleanly inside the recessed ventral hangar mouth
          const inHangarPocket = sd.z > 12 && sd.z < 80 && Math.abs(sd.x) < 18 && sd.y < -3.5;
          if (!inHangarPocket && Math.abs(sd.y) <= halfH + radius) {
            if (outNormal) this.sdLocalDirToWorld(Math.sign(sd.x) * 0.25, sd.y >= 0 ? 1 : -1, 0.1, outNormal).normalize();
            return true;
          }
        }
      }
      // Aft ventral reactor dome
      const rdx = sd.x;
      const rdy = sd.y + 12.5;
      const rdz = sd.z + 58;
      if (rdx * rdx + rdy * rdy + rdz * rdz <= (18.5 + radius) * (18.5 + radius)) {
        if (outNormal) this.sdLocalDirToWorld(rdx, rdy, rdz, outNormal).normalize();
        return true;
      }
      // Stepped dorsal command terraces
      if (sd.z >= -146 - radius && sd.z <= 38 + radius && sd.y >= 11 && sd.y <= 30 + radius) {
        const terrW = lerp(46, 14, clamp((sd.z + 146) / 184, 0, 1));
        if (Math.abs(sd.x) <= terrW + radius) {
          if (outNormal) this.sdLocalDirToWorld(Math.sign(sd.x) * 0.4, 1, 0.2, outNormal).normalize();
          return true;
        }
      }
      // Tall bridge neck
      if (Math.abs(sd.x) <= 9.5 + radius && sd.y >= 28 && sd.y <= 53 && sd.z >= -121 - radius && sd.z <= -103 + radius) {
        if (outNormal) this.sdLocalDirToWorld(Math.sign(sd.x) || 1, 0.2, 0.4, outNormal).normalize();
        return true;
      }
      // Wide horizontal hammerhead bridge tower
      if (Math.abs(sd.x) <= 29 + radius && sd.y >= 51 - radius && sd.y <= 64.5 + radius && sd.z >= -119 - radius && sd.z <= -101 + radius) {
        if (outNormal) this.sdLocalDirToWorld(0, sd.y >= 58 ? 1 : -0.5, 0.6, outNormal).normalize();
        return true;
      }
    }
    return false;
  }

  shipCollision(pos: THREE.Vector3, radius = 3.5, outNormal?: THREE.Vector3): boolean {
    if (pos.y < ORBIT_Y - 260 || pos.y > ORBIT_Y + 320) return false;

    // 1. Imperial Star Destroyer (only solid while intact/listing prior to Phase 2 core breakup)
    if (this.containsStarDestroyerPoint(pos, radius, outNormal)) {
      return true;
    }

    // 2. Alliance Flagship Cruiser
    if (pos.distanceToSquared(this.allianceCruiserPos) <= (112 + radius) * (112 + radius)) {
      _colLocal.copy(pos).sub(this.allianceCruiserPos).applyQuaternion(this.cruiserInvQuat);
      if (_colLocal.z >= -96 - radius && _colLocal.z <= 94 + radius) {
        const t = clamp((_colLocal.z + 40) / 134, 0, 1);
        const hw = lerp(26, 5.5, t);
        const hh = lerp(10.5, 4.2, t);
        if (Math.abs(_colLocal.x) <= hw + radius && Math.abs(_colLocal.y) <= hh + radius) {
          if (outNormal) outNormal.copy(pos).sub(this.allianceCruiserPos).normalize();
          return true;
        }
      }
      // Cruiser dorsal spire
      if (Math.abs(_colLocal.x) <= 12 + radius && _colLocal.y >= 9 && _colLocal.y <= 29 + radius && _colLocal.z >= -56 - radius && _colLocal.z <= -39 + radius) {
        if (outNormal) outNormal.set(0, 1, 0);
        return true;
      }
    }

    // 3. Hostile Imperial Escort & Assault Frigates (port & starboard flanks)
    for (let i = 0; i < this.frigates.length; i++) {
      if (this.frigates[i].containsWorldPoint(pos, radius, outNormal)) {
        return true;
      }
    }

    // 4. Peripheral Orbital Asteroids
    for (let i = 0; i < this.asteroids.length; i++) {
      const ast = this.asteroids[i];
      const hitR = ast.radius * 0.78 + radius;
      if (pos.distanceToSquared(ast.pos) <= hitR * hitR) {
        if (outNormal) outNormal.copy(pos).sub(ast.pos).normalize();
        return true;
      }
    }

    return false;
  }

  // --------------------------------------------------------------------------
  // Seamless Atmosphere -> Space Transition
  // --------------------------------------------------------------------------
  private resolveWorldSkyAndHemi() {
    const worldAny = this.game.world as { sky?: THREE.Object3D; hemi?: THREE.HemisphereLight };
    if (worldAny.sky) this.cachedSky = worldAny.sky;
    if (worldAny.hemi) this.cachedHemi = worldAny.hemi;

    if (!this.cachedSky || !this.cachedHemi) {
      for (const child of this.game.scene.children) {
        if (!this.cachedHemi && (child as THREE.HemisphereLight).isHemisphereLight) {
          this.cachedHemi = child as THREE.HemisphereLight;
        }
        if (!this.cachedSky && (child as unknown as { isSky?: boolean }).isSky) {
          this.cachedSky = child;
        }
      }
    }
  }

  updateEnvironment(altitude: number, dt: number, shipSpeed?: number, climbRate?: number) {
    this.resolveWorldSkyAndHemi();

    const effectiveSpeed = shipSpeed ?? (this.game.player?.mode === 'ship' ? this.game.ship.speed : 0);
    const effectiveClimb =
      climbRate ??
      (this.prevAltitude !== null && dt > 1e-4 ? (altitude - this.prevAltitude) / dt : 0);
    this.prevAltitude = altitude;

    this.spaceFactor = smoothstep(SPACE_START_ALT, SPACE_FULL_ALT, altitude);
    this.inSpace = altitude > 580;
    if (this.inSpace) this.visitedSpace = true;

    // Keep orbital capital battle visible from upper-atmosphere ascent (altitude > 220 m)
    this.group.visible = altitude > 220;

    // 1. Scene background color: #9cc6e8 -> #0b1634 -> #02040a
    if (this.spaceFactor < 0.55) {
      this.bgColor.copy(COL_SKY_LOW).lerp(COL_SKY_MID, this.spaceFactor / 0.55);
    } else {
      this.bgColor.copy(COL_SKY_MID).lerp(COL_SKY_SPACE, (this.spaceFactor - 0.55) / 0.45);
    }
    this.game.scene.background = this.bgColor;

    // 2. Sky shader + translucent atmospheric horizon dome (zero pop across spaceFactor = 0.72!)
    const sf = this.spaceFactor;
    if (this.cachedSky) {
      this.cachedSky.visible = sf <= 0.72;
      const skyMat = (this.cachedSky as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
      if (skyMat && skyMat.uniforms) {
        const fade = clamp(sf / 0.72, 0, 1);
        if (skyMat.uniforms['rayleigh']) skyMat.uniforms['rayleigh'].value = lerp(1.2, 0.14, fade);
        if (skyMat.uniforms['turbidity']) skyMat.uniforms['turbidity'].value = lerp(3.0, 1.0, fade);
        if (skyMat.uniforms['mieCoefficient']) skyMat.uniforms['mieCoefficient'].value = lerp(0.004, 0.0005, fade);
      }
    }

    const camPos = this.game.camera.position;
    this.atmosphereDome.position.copy(camPos);
    const domeOpacity =
      sf <= 0.005
        ? 0
        : sf <= 0.72
          ? smoothstep(0.005, 0.72, sf) * 0.96
          : lerp(0.96, 0.50, smoothstep(0.72, 1.0, sf));
    this.atmosphereDome.visible = domeOpacity > 0.004;
    this.atmosphereDomeMat.opacity = domeOpacity;

    // 3. Scene Fog: color #bcd3e6 -> #02040a, near 400 -> 3800, far 3200 -> 15000
    const fog = this.game.scene.fog;
    if (fog instanceof THREE.Fog) {
      fog.color.copy(COL_FOG_LOW).lerp(COL_SKY_SPACE, sf);
      fog.near = lerp(400, 3800, sf);
      fog.far = lerp(3200, 15000, sf);
    }

    // 4. Hemisphere light: intensity 2.0 -> 0.85, tint toward cool starlight 0x88b4ff
    if (this.cachedHemi) {
      this.cachedHemi.intensity = lerp(2.0, 0.85, sf);
      this.cachedHemi.color.copy(COL_HEMI_SKY_LOW).lerp(COL_HEMI_SKY_SPACE, sf);
      this.cachedHemi.groundColor.copy(COL_HEMI_GND_LOW).lerp(COL_HEMI_GND_SPACE, sf);
    }

    // 5. 3D Starfield + Nebula Clouds (fades smoothly 0 -> 1 as spaceFactor goes 0.12 -> 0.92)
    const starAlpha = smoothstep(0.12, 0.92, sf);
    this.starGroup.visible = starAlpha > 0.003;
    if (this.starGroup.visible) {
      this.starGroup.position.set(camPos.x, lerp(ORBIT_Y, camPos.y, 0.85), camPos.z);
      this.starFineMat.opacity = starAlpha * 0.92;
      this.starBrightMat.opacity = starAlpha;
      for (let i = 0; i < this.nebulaMats.length; i++) {
        this.nebulaMats[i].opacity = starAlpha * 0.24;
      }
    }

    // 6. Planetary Atmosphere Limb Ring far below (y = 580, radius 1800)
    const limbAlpha = smoothstep(0.32, 0.94, sf);
    this.planetLimbGroup.visible = limbAlpha > 0.004;
    if (this.planetLimbGroup.visible) {
      for (let i = 0; i < this.planetLimbMats.length; i++) {
        const entry = this.planetLimbMats[i];
        (entry.mat as THREE.MeshBasicMaterial).opacity = entry.baseOpacity * limbAlpha;
      }
    }

    // 7. Atmospheric Ascent & Fiery Re-Entry Wind/Plasma Streaks (altitude 320..660, shipSpeed > 40)
    const flyingShip = this.game.player?.mode === 'ship' && this.game.ship?.state === 'flying';
    if (flyingShip && dt > 0 && altitude >= 320 && altitude <= 660 && effectiveSpeed > 40) {
      const rate = clamp(effectiveSpeed / 85, 0.55, 2.5);
      this.streakAcc = Math.min(0.1, this.streakAcc + dt * rate);
      const isReentryDive = effectiveClimb < -6;
      const streakColor = isReentryDive ? 0xff9440 : 0xc8ecff;

      while (this.streakAcc >= 0.022) {
        this.streakAcc -= 0.022;
        const ship = this.game.ship;
        const fwd = ship.forward;
        const up = ship.up;
        _v2.crossVectors(up, fwd).normalize(); // local +X left
        _v1
          .copy(ship.pos)
          .addScaledVector(fwd, 9 + this.rnd() * 9)
          .addScaledVector(_v2, (this.rnd() - 0.5) * 11)
          .addScaledVector(up, (this.rnd() - 0.5) * 4.5);
        this.game.fx.burst(_v1, streakColor, isReentryDive ? 3 : 2, isReentryDive ? 11 : 7, {
          life: isReentryDive ? 0.28 : 0.22,
          gravity: 0,
          drag: 2.8,
        });
      }
    } else {
      this.streakAcc = 0;
    }

    // 8. Clean One-Shot HUD Toasts across Atmospheric & Orbital Boundaries
    if (altitude < 260) {
      this.upperAtmoToasted = false;
    }
    if (altitude < 480) {
      this.orbitToasted = false;
    }
    if (flyingShip) {
      if (altitude >= 350 && altitude < 620 && !this.upperAtmoToasted && !this.visitedSpace) {
        this.upperAtmoToasted = true;
        this.game.hud.toast('Upper Atmosphere — Keep climbing toward Meridian Orbit!', '#9fd8ff');
      }
      if (altitude >= 660 && !this.orbitToasted) {
        this.orbitToasted = true;
        this.visitedSpace = true;
        this.game.hud.toast('Meridian Orbit — Capital Fleet Battle!', '#6ff4ff');
      }
    }
    if (altitude < 330 && this.visitedSpace) {
      this.visitedSpace = false;
      this.upperAtmoToasted = false;
      this.orbitToasted = false;
      this.game.hud.toast('Atmospheric Re-Entry — Returning to Meridian Isle', '#ffb068');
    }
  }

  // --------------------------------------------------------------------------
  // Ongoing Space Battle Update (Capital Salvos, Destruction Sequences, 18 AI Starfighters)
  // --------------------------------------------------------------------------
  update(dt: number) {
    if (dt <= 0) return;

    const t = this.game.time;

    // 1. Update shockwaves, shield-impact ripples, Star Destroyer debris & both Imperial Frigates
    this.sdShockwave.update(dt);
    this.shieldRipples.update(dt);
    updateDebrisChunks(this.sdDebrisChunks, dt, this.game, this.group.visible, 0.065);

    if (this.sdEchoTimer > 0) {
      this.sdEchoTimer -= dt;
      if (this.sdEchoTimer <= 0 && this.group.visible) {
        this.game.audio.explosion();
      }
    }

    const alPulse = 0.92 + Math.sin(t * 31 + 1.4) * 0.08;
    for (let i = 0; i < this.cruiserEnginePlumes.length; i++) {
      this.cruiserEnginePlumes[i].scale.set(1, 1, alPulse);
    }
    for (let i = 0; i < this.frigates.length; i++) {
      this.frigates[i].update(dt, alPulse);
    }

    // Star Destroyer hyperspace arrival deceleration snap
    if (!this.sdDestroyed && this.sdHyperspaceSnapT > 0) {
      this.sdHyperspaceSnapT = Math.max(0, this.sdHyperspaceSnapT - dt);
      const u = this.sdHyperspaceSnapT / 0.35; // 1 -> 0
      const ease = u * u;
      this.sdGroup.rotation.set(0, this.starDestroyerYaw, 0, 'YXZ');
      this.sdGroup.position.copy(this.starDestroyerPos);
      this.syncSdTransform();
      this.sdLocalDirToWorld(0, 0, -230 * ease, _v1);
      this.sdGroup.position.copy(this.starDestroyerPos).add(_v1);
      this.sdGroup.scale.set(1, 1, 1 + 1.05 * ease);
      this.syncSdTransform();
      for (let i = 0; i < this.subsystems.length; i++) {
        this.subsystems[i].syncWorldPos();
      }
      this.sdBridgeTarget.syncWorldPos();
    }

    // 2. Star Destroyer active animation OR 3-Phase Catastrophic Destruction Sequence!
    if (!this.sdDestroyed) {
      const sdPulse = 0.92 + Math.sin(t * 26) * 0.08;
      for (let i = 0; i < this.sdEnginePlumes.length; i++) {
        this.sdEnginePlumes[i].visible = true;
        this.sdEnginePlumes[i].scale.set(1, 1, sdPulse);
      }

      for (let i = 0; i < this.subsystems.length; i++) {
        const sub = this.subsystems[i];
        if (!sub.alive) continue;
        if (sub.kind === 'shield_dome') {
          sub.intactGroup.rotation.y += dt * 0.55;
          if (sub.pulseMesh) {
            const mat = sub.pulseMesh.material as THREE.MeshBasicMaterial;
            mat.opacity = 0.18 + 0.10 * Math.sin(t * 4.2 + i);
          }
        } else if (sub.turretPivot) {
          const baseYaw = sub.root.position.x >= 0 ? 0.36 : -0.16;
          sub.turretPivot.rotation.y = baseYaw + Math.sin(t * 0.8 + i * 1.3) * 0.22;
        }
      }

      // Vent battle-damage fires & smoke across the dorsal hull when SD hull drops below 55%
      if (this.sdHull < this.sdMaxHull * 0.55 && this.group.visible) {
        this.sdDamageSmokeCD -= dt;
        if (this.sdDamageSmokeCD <= 0) {
          this.sdDamageSmokeCD = 0.18 + this.rnd() * 0.22;
          const f = this.rnd();
          const maxW = lerp(74, 10, f);
          this.sdLocalToWorld((this.rnd() * 2 - 1) * maxW, 14 + this.rnd() * 18, lerp(-125, 120, f), _v1);
          this.game.fx.burst(_v1, 0xff7424, 9, 14, { life: 0.55, gravity: 0, drag: 1.4 });
          this.game.fx.burst(_v1, 0x383c46, 6, 9, { life: 1.0, gravity: 0, drag: 1.0 });
        }
      }
    } else {
      this.sdDeathTimer += dt;

      // Phase 1 (0 .. 4.5 s): 18 cascading chain-reaction explosions + slowly listing (+0.35 rad) & pitching downward + dying engines!
      if (!this.sdCoreDetonated) {
        const p1 = clamp(this.sdDeathTimer / 4.5, 0, 1);
        const ease = p1 * p1 * (3 - 2 * p1);
        this.sdGroup.rotation.set(
          ease * 0.21,
          this.starDestroyerYaw + ease * 0.06,
          ease * 0.35,
          'YXZ',
        );
        this.sdGroup.position.set(
          this.starDestroyerPos.x,
          this.starDestroyerPos.y - ease * 18,
          this.starDestroyerPos.z,
        );
        this.syncSdTransform();

        // Ion engine glow flickers & dies out completely before core detonation
        const engFade = Math.max(0, 1 - this.sdDeathTimer / 3.4);
        const flicker = engFade * (0.55 + 0.45 * Math.sin(this.sdDeathTimer * 38));
        for (let i = 0; i < this.sdEnginePlumes.length; i++) {
          this.sdEnginePlumes[i].visible = flicker > 0.04;
          this.sdEnginePlumes[i].scale.set(1, 1, Math.max(0.05, flicker));
        }

        // Fire 18 cascading chain-reaction explosions from the 3 rear engines up the trench to the bridge!
        while (
          this.sdChainIdx < this.sdChainSchedule.length &&
          this.sdDeathTimer >= this.sdChainSchedule[this.sdChainIdx].time
        ) {
          const step = this.sdChainSchedule[this.sdChainIdx++];
          if (this.group.visible) {
            this.sdLocalToWorld(step.x, step.y, step.z, _v1);
            this.game.fx.explosion(_v1, step.scale);
            this.game.fx.flash(_v1, this.sdChainIdx % 3 === 0 ? 0x72f4ff : 0xffbe50, 25, 0.44);
            this.game.fx.burst(_v1, 0xffd268, 72, 34, { life: 1.2, gravity: 0, drag: 0.95 });
            this.game.audio.explosion();
            if (this.inSpace) {
              this.game.cam.shake(0.28);
            }
          }
          if (this.inSpace) {
            this.game.input.rumble(110, 0.34, 0.45);
          }
        }

        if (this.sdDeathTimer >= 4.5) {
          this.triggerStarDestroyerCoreDetonation();
        }
      } else if (this.sdDeathTimer >= 38.0) {
        // Phase 3 (after 38 s): Fresh Imperial Star Destroyer & escort battlegroup jumps back in!
        this.respawnStarDestroyerBattlegroup();
      }
    }

    for (let i = 0; i < this.asteroids.length; i++) {
      const ast = this.asteroids[i];
      ast.mesh.rotateOnAxis(ast.rotAxis, ast.rotSpeed * dt);
    }

    // 3. Capital-Ship Heavy Turbolaser Exchanges (only emit visual bolts when orbital group is visible)
    const playerFlying = this.game.player?.mode === 'ship' && this.game.ship?.state === 'flying';
    const playerInOrbit = playerFlying && this.inSpace;

    if (this.group.visible) {
      if (!this.sdDestroyed) {
        this.sdSalvoCD -= dt;
        if (this.sdSalvoCD <= 0) {
          this.fireStarDestroyerTurbolaser();
        }
      }

      this.frigateSalvoCD -= dt;
      if (this.frigateSalvoCD <= 0) {
        this.fireImperialFrigateTurbolaser();
        this.frigateSalvoCD = 0.28 + this.rnd() * 0.24;
      }

      this.allianceSalvoCD -= dt;
      if (this.allianceSalvoCD <= 0) {
        this.fireAllianceTurbolaser();
        this.allianceSalvoCD = 0.20 + this.rnd() * 0.17;
      }
    }

    // Occasional threatening green flak bolt when player flies close to an active Star Destroyer with live batteries
    if (playerInOrbit && !this.sdDestroyed) {
      this.flakCD -= dt;
      if (this.flakCD <= 0) {
        this.flakCD = 0.9 + this.rnd() * 0.55;
        const ship = this.game.ship;
        const distToSD = ship.pos.distanceTo(this.starDestroyerPos);
        if (distToSD < 540) {
          const activeTurrets = this.subsystems.filter((s) => s.alive && s.kind === 'turbolaser');
          if (activeTurrets.length > 0) {
            const tur = activeTurrets[Math.floor(this.rnd() * activeTurrets.length)];
            const muzzle = tur.getWorldMuzzle(_v1);
            const boltSpd = 415;
            const d = muzzle.distanceTo(ship.pos);
            const aim = _v2
              .copy(ship.pos)
              .addScaledVector(ship.forward, ship.speed * (d / boltSpd) * 0.75)
              .add(_v3.set((this.rnd() - 0.5) * 14, (this.rnd() - 0.5) * 14, (this.rnd() - 0.5) * 14));
            const vel = aim.sub(muzzle).normalize().multiplyScalar(boltSpd);
            this.game.bolts.fire(muzzle, vel, 'enemy', {
              color: 0x42ff64,
              damage: 8,
              life: 2.1,
              length: 10,
              width: 2.2,
            });
            this.game.fx.flash(muzzle, 0x4eff70, 3.2, 0.12);
            if (d < 420) this.game.audio.blaster(muzzle);
          }
        }
      }
    }

    // 4. Update all 18 AI Dogfighting Starfighters
    for (let i = 0; i < this.friendlyFighters.length; i++) {
      this.friendlyFighters[i].update(dt, this.enemyFighters, this.visualBolts, playerInOrbit, 0);
    }
    let chasers = 0;
    for (let i = 0; i < this.enemyFighters.length; i++) {
      if (this.enemyFighters[i].update(dt, this.friendlyFighters, this.visualBolts, playerInOrbit, chasers)) {
        chasers++;
      }
    }

    // 5. Advance pooled capital & AI dogfight bolts + AI-vs-AI hit detection & shield-impact flashes
    this.updateVisualBolts(dt);
  }

  private fireStarDestroyerTurbolaser() {
    if (this.sdDestroyed) return;
    const aliveTurrets = this.subsystems.filter((s) => s.alive && s.kind === 'turbolaser');
    if (aliveTurrets.length === 0) {
      // All 6 heavy turbolaser batteries silenced!
      this.sdSalvoCD = 0.5;
      return;
    }

    this.sdSalvoCD = 0.18 + this.rnd() * 0.17;
    const tur = aliveTurrets[Math.floor(this.rnd() * aliveTurrets.length)];
    tur.getWorldMuzzle(_v1);

    // Target the Alliance Flagship Cruiser
    _v2.set(
      this.allianceCruiserPos.x + (this.rnd() - 0.5) * 64,
      this.allianceCruiserPos.y + (this.rnd() - 0.5) * 18,
      this.allianceCruiserPos.z + (this.rnd() - 0.5) * 64,
    );

    const dist = _v1.distanceTo(_v2);
    const speed = 530;
    const vel = _v3.copy(_v2).sub(_v1).divideScalar(Math.max(1, dist)).multiplyScalar(speed);

    this.visualBolts.spawn(_v1, vel, {
      color: 0x42ff64,
      length: 22,
      width: 3.2,
      life: dist / speed,
      role: 'cap_imp',
      impactOnExpire: true,
      impactColor: 0x5ee6ff,
    });

    if (this.game.camera.position.distanceToSquared(_v1) < 1900 * 1900) {
      this.game.fx.flash(_v1, 0x4eff72, 3.6, 0.11);
    }
  }

  private fireImperialFrigateTurbolaser() {
    const f0 = this.frigates[0]?.alive ? this.frigates[0] : null;
    const f1 = this.frigates[1]?.alive ? this.frigates[1] : null;
    if (!f0 && !f1) return;

    const shooter = f0 && f1 ? (this.rnd() < 0.5 ? f0 : f1) : (f0 ?? f1)!;
    if (!shooter.getRandomWorldMuzzle(_v1)) return;

    _v2.set(
      this.allianceCruiserPos.x + (this.rnd() - 0.5) * 58,
      this.allianceCruiserPos.y + (this.rnd() - 0.5) * 16,
      this.allianceCruiserPos.z + (this.rnd() - 0.5) * 58,
    );

    const dist = _v1.distanceTo(_v2);
    const speed = 505;
    const vel = _v3.copy(_v2).sub(_v1).divideScalar(Math.max(1, dist)).multiplyScalar(speed);

    this.visualBolts.spawn(_v1, vel, {
      color: 0x42ff64,
      length: 17,
      width: 2.6,
      life: dist / speed,
      role: 'cap_imp',
      impactOnExpire: true,
      impactColor: 0x5ee6ff,
    });

    if (this.game.camera.position.distanceToSquared(_v1) < 1900 * 1900) {
      this.game.fx.flash(_v1, 0x4eff72, 3.0, 0.10);
    }
  }

  private fireAllianceTurbolaser() {
    if (this.cruiserMuzzles.length === 0) return;

    const sdIntact = !this.sdDestroyed;
    const aliveFrigateIndices: number[] = [];
    for (let i = 0; i < this.frigates.length; i++) {
      if (this.frigates[i].alive) aliveFrigateIndices.push(i);
    }
    if (!sdIntact && aliveFrigateIndices.length === 0) return;

    _v1.copy(this.cruiserMuzzles[Math.floor(this.rnd() * this.cruiserMuzzles.length)]);

    // Friendly Alliance Cruiser exchanges broadsides with the Star Destroyer AND chips away lightly at the Imperial Frigates!
    let targetFrigateIdx = -1;
    if (aliveFrigateIndices.length > 0 && (!sdIntact || this.rnd() < 0.34)) {
      targetFrigateIdx = aliveFrigateIndices[Math.floor(this.rnd() * aliveFrigateIndices.length)];
      const frig = this.frigates[targetFrigateIdx];
      _v2.set(
        frig.pos.x + (this.rnd() - 0.5) * 28,
        frig.pos.y + (this.rnd() - 0.5) * 12,
        frig.pos.z + (this.rnd() - 0.5) * 28,
      );
    } else {
      const f = this.rnd();
      const maxW = lerp(82, 12, f);
      this.sdLocalToWorld((this.rnd() * 2 - 1) * maxW, 6 + this.rnd() * 22, lerp(-130, 145, f), _v2);
    }

    const dist = _v1.distanceTo(_v2);
    const speed = 510;
    const vel = _v3.copy(_v2).sub(_v1).divideScalar(Math.max(1, dist)).multiplyScalar(speed);
    const boltColor = this.rnd() < 0.68 ? 0xff443a : 0x46c8ff;
    const sdShielded = this.areSdShieldsUp();

    this.visualBolts.spawn(_v1, vel, {
      color: boltColor,
      length: 21,
      width: 3.1,
      life: dist / speed,
      role: 'cap_all',
      damage: targetFrigateIdx >= 0 ? 2.2 : 0,
      impactOnExpire: true,
      impactColor: targetFrigateIdx >= 0 ? 0xff9a48 : sdShielded ? 0x62f2ff : 0xff7830,
      targetFrigateIdx,
    });

    if (this.game.camera.position.distanceToSquared(_v1) < 1900 * 1900) {
      this.game.fx.flash(_v1, boltColor, 3.3, 0.11);
    }
  }

  private updateVisualBolts(dt: number) {
    const camPos = this.game.camera.position;
    const list = this.visualBolts.list;

    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b.active) continue;

      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;

      // AI-vs-AI fighter dogfight hit detection
      if (b.role === 'ai_ally' || b.role === 'ai_enemy') {
        const pool = b.role === 'ai_ally' ? this.enemyFighters : this.friendlyFighters;
        let consumed = false;
        for (let k = 0; k < pool.length; k++) {
          const f = pool[k];
          if (!f.alive) continue;
          if (distPointSeg3(f.pos, b.prev, b.pos).d < 5.6) {
            f.damageFromAI(b.damage);
            b.active = false;
            b.mesh.visible = false;
            consumed = true;
            break;
          }
        }
        if (consumed) continue;
      }

      if (b.life <= 0) {
        b.active = false;
        b.mesh.visible = false;

        // Apply light friendly Alliance Cruiser chip damage to targeted Imperial Escort Frigates
        if (b.targetFrigateIdx >= 0 && b.targetFrigateIdx < this.frigates.length) {
          const frig = this.frigates[b.targetFrigateIdx];
          if (frig.alive) {
            frig.chipDamageFromAlly(b.damage);
          } else {
            continue;
          }
        }

        if (b.impactOnExpire && this.group.visible && camPos.distanceToSquared(b.pos) < 2100 * 2100) {
          this.game.fx.flash(b.pos, b.impactColor, b.role.startsWith('cap') ? 5.6 : 2.5, 0.17);
          this.game.fx.burst(b.pos, b.impactColor, b.role.startsWith('cap') ? 10 : 5, 16, {
            life: 0.32,
            gravity: 0,
            drag: 1.8,
          });
        }
        continue;
      }

      b.mesh.position.copy(b.pos);
    }
  }

  // --------------------------------------------------------------------------
  // Player Targeting, Deflection Lead & Projectile Collision API
  // --------------------------------------------------------------------------
  bestTarget(origin: THREE.Vector3, forward: THREE.Vector3, maxDist: number, maxAngle: number): SpaceTarget | null {
    if (!this.group.visible) return null;
    let best: SpaceTarget | null = null;
    let bestAngle = maxAngle;

    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (!t.alive) continue;
      _v1.copy(t.pos).sub(origin);
      const d = _v1.length();
      if (d > maxDist || d < 1e-3) continue;
      const ang = forward.angleTo(_v1.divideScalar(d));
      if (ang < bestAngle) {
        bestAngle = ang;
        best = t;
      }
    }
    return best;
  }

  leadPoint(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    projSpeed: number,
  ): { point: THREE.Vector3; angle: number; target: SpaceTarget } | null {
    const t = this.bestTarget(origin, forward, 1600, 0.5);
    if (!t) return null;
    const d = t.pos.distanceTo(origin);
    const travelTime = projSpeed > 1 ? d / projSpeed : 0;
    const point = t.pos.clone().addScaledVector(t.vel, travelTime);
    const angle = forward.angleTo(_v1.copy(point).sub(origin).normalize());
    return { point, angle, target: t };
  }

  hitTestBolt(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (b.team !== 'player' || !this.group.visible) return false;
    if (Math.max(from.y, to.y) < ORBIT_Y - 420) return false;

    const isMissile = b.kind === 'missile';

    // 1. Test Star Destroyer subsystems, hostile Imperial Escort Frigates & enemy space TIE Interceptors first
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (!t.alive || t === this.sdBridgeTarget) continue;
      const hitRadius = t.isCapitalPart
        ? t.radius + (isMissile ? 5.5 : 1.5)
        : isMissile
          ? 9.5
          : t.radius;
      if (distPointSeg3(t.pos, from, to).d <= hitRadius) {
        this.game.fx.burst(to, t.isCapitalPart ? 0x70f0ff : 0xffb060, isMissile ? 28 : 12, 11, {
          life: 0.32,
          gravity: 0,
        });
        t.damage(b.damage);
        return true;
      }
    }

    // 2. Test Star Destroyer Bridge / Main Hull Core target (yielding cleanly if bolt is aimed straight at an alive Shield Dome or Turbolaser)
    if (this.sdBridgeTarget.alive) {
      let aimedAtSpecificSub = false;
      if (b.homing?.target && b.homing.target !== this.sdBridgeTarget && b.homing.target.alive) {
        aimedAtSpecificSub = true;
      } else if (!isMissile) {
        const spdSq = b.vel.lengthSq();
        if (spdSq > 1e-3) {
          _rayEnd.copy(to).addScaledVector(_boltDir.copy(b.vel).divideScalar(Math.sqrt(spdSq)), 68);
          for (let k = 0; k < this.subsystems.length; k++) {
            const sub = this.subsystems[k];
            if (sub.alive && distPointSeg3(sub.pos, from, _rayEnd).d <= sub.radius + 2.2) {
              aimedAtSpecificSub = true;
              break;
            }
          }
        }
      }

      if (!aimedAtSpecificSub) {
        const bridgeHitR = this.sdBridgeTarget.radius + (isMissile ? 5.5 : 1.5);
        if (distPointSeg3(this.sdBridgeTarget.pos, from, to).d <= bridgeHitR) {
          _hitNorm.copy(to).sub(this.sdBridgeTarget.pos);
          if (_hitNorm.lengthSq() < 1e-3) {
            this.sdLocalDirToWorld(0, 0.55, 0.83, _hitNorm);
          }
          _hitNorm.normalize();
          this.damageStarDestroyerHull(b.damage, to, isMissile, _hitNorm);
          return true;
        }
      }
    }

    // 3. Allow hits anywhere along an alive Imperial Escort / Assault Frigate's hull to damage that Frigate!
    for (let i = 0; i < this.frigates.length; i++) {
      const frig = this.frigates[i];
      if (frig.alive && frig.containsWorldPoint(to, isMissile ? 3.5 : 1.2)) {
        this.game.fx.burst(to, 0xff9840, isMissile ? 30 : 14, 13, { life: 0.34, gravity: 0 });
        frig.damage(b.damage);
        return true;
      }
    }

    // 4. Allow hits anywhere on the 360m Star Destroyer hull wedge, reactor bulb, terraces & bridge to damage sdHull!
    if (!this.sdDestroyed && this.containsStarDestroyerPoint(to, isMissile ? 3.5 : 1.0, _hitNorm)) {
      this.damageStarDestroyerHull(b.damage, to, isMissile, _hitNorm);
      return true;
    }

    // 5. Stop player bolts cleanly with armor sparks when striking the friendly Alliance Cruiser or orbital asteroids
    if (this.shipCollision(to, 0.6)) {
      this.game.fx.burst(to, 0x82dcff, 9, 9, { life: 0.24, gravity: 0 });
      return true;
    }

    return false;
  }

  getBattleStatus(): SpaceBattleStatus {
    let enemyAlive = 0;
    for (let i = 0; i < this.enemyFighters.length; i++) {
      if (this.enemyFighters[i].alive) enemyAlive++;
    }
    let friendlyAlive = 0;
    for (let i = 0; i < this.friendlyFighters.length; i++) {
      if (this.friendlyFighters[i].alive) friendlyAlive++;
    }
    let sdAlive = 0;
    if (!this.sdDestroyed) {
      for (let i = 0; i < this.subsystems.length; i++) {
        if (this.subsystems[i].alive) sdAlive++;
      }
    }
    let frigatesAlive = 0;
    for (let i = 0; i < this.frigates.length; i++) {
      if (this.frigates[i].alive) frigatesAlive++;
    }
    const sdHullPct =
      this.sdDestroyed || this.sdHull <= 0
        ? 0
        : Math.max(1, Math.min(100, Math.round((this.sdHull / this.sdMaxHull) * 100)));

    return {
      enemyFighters: enemyAlive,
      friendlyFighters: friendlyAlive,
      sdSystems: sdAlive,
      sdSystemsTotal: this.subsystems.length,
      kills: this.kills,
      sdHullPct,
      sdDestroyed: this.sdDestroyed,
      frigatesAlive,
      frigatesTotal: this.frigates.length,
    };
  }
}
