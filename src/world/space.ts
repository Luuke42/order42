import * as THREE from 'three';
import type { Game } from '../game';
import type { Bolt } from '../fx/bolts';
import type { ShipVariant } from '../vehicles/ship';
import { addInkOutline, toonMat } from '../core/toon';
import { clamp, distPointSeg3, lerp, mulberry32, smoothstep } from '../core/math';
import {
  buildAWingMesh,
  buildTieBomberMesh,
  buildTieInterceptorMesh,
  buildXWingMesh,
} from '../entities/shipMeshes';
import { buildArc170Mesh } from '../entities/arc170Mesh';
import {
  attachCapitalEngineGlows,
  buildFotgFighterMesh,
  cloneFotgModel,
  computeParkedShipBounds,
  loadFotgModel,
  type FotgModelKey,
} from '../entities/fotgModels';
import { FighterStreak } from '../fx/fighterStreak';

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

export interface HangarShipSpot {
  id: string;
  hangarId: string;
  pos: THREE.Vector3;
  yaw: number;
  variant: ShipVariant;
  faction: 'empire' | 'alliance';
  mesh: THREE.Object3D;
  taken: boolean;
}

export interface HangarZoneInfo {
  id: string;
  shipName: string;
  faction: 'empire' | 'alliance';
  floorY: number;
  exitPos: THREE.Vector3;
  exitDir: THREE.Vector3;
  meltdownT: number;
}

export interface SpaceRadarContact {
  pos: THREE.Vector3;
  team: 'enemy' | 'ally' | 'capital';
  name: string;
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
  activeMeltdown: { shipName: string; timeLeft: number; inside: boolean } | null;
}

// Reusable scratch math objects (isolated per subsystem so nested calls never alias!)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _colLocal = new THREE.Vector3();
const _frigLocal = new THREE.Vector3();
const _hangarLocalA = new THREE.Vector3();
const _hangarLocalB = new THREE.Vector3();
const _hangarHitPt = new THREE.Vector3();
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
const COL_SKY_MID = new THREE.Color(0x040814);
const COL_SKY_SPACE = new THREE.Color(0x000103);
const COL_FOG_LOW = new THREE.Color(0xbcd3e6);
const COL_HEMI_SKY_LOW = new THREE.Color(0xd6ecff);
const COL_HEMI_SKY_SPACE = new THREE.Color(0x88b4ff);
const COL_HEMI_GND_LOW = new THREE.Color(0x7a6a55);
const COL_HEMI_GND_SPACE = new THREE.Color(0x1b2844);

// Shared geometries & materials for mobile performance across all capital ships & hangars
interface SharedCapitalAssets {
  impHullLight: THREE.Material;
  impHullMid: THREE.Material;
  impDreadMid: THREE.Material;
  impSlate: THREE.Material;
  darkMetal: THREE.Material;
  scorched: THREE.Material;
  impCrimson: THREE.Material;
  allCream: THREE.Material;
  allCrimson: THREE.Material;
  allCobalt: THREE.Material;
  allSlate: THREE.Material;
  deckDark: THREE.Material;
  deckPlate: THREE.Material;
  deckStripeYellow: THREE.Material;
  crateOrange: THREE.Material;
  crateOlive: THREE.Material;
  hazardYellow: THREE.MeshBasicMaterial;
  cyanWindow: THREE.MeshBasicMaterial;
  warmWindow: THREE.MeshBasicMaterial;
  shieldCyan: THREE.MeshBasicMaterial;
  turboGreen: THREE.MeshBasicMaterial;
  turboRed: THREE.MeshBasicMaterial;
  ionDiscMat: THREE.MeshBasicMaterial;
  amberBeaconMat: THREE.MeshBasicMaterial;
  cyanBeaconMat: THREE.MeshBasicMaterial;
  whiteCoreMat: THREE.MeshBasicMaterial;
  moltenMat: THREE.MeshBasicMaterial;
  sdHullGeo: THREE.BufferGeometry;
  sdBridgeGeo: THREE.BufferGeometry;
  cruiserHullGeo: THREE.BufferGeometry;
  ionConeOuterGeo: THREE.BufferGeometry;
  ionConeCoreGeo: THREE.BufferGeometry;
}

let _sharedAssets: SharedCapitalAssets | null = null;

function getSharedCapitalAssets(): SharedCapitalAssets {
  if (_sharedAssets) return _sharedAssets;

  // 1. Shared 360m Star Destroyer Wedge Hull Geometry (clamped >= -5.4 so ventral hangar ceiling at -6.0 is 100% clear)
  const wedgeShape = new THREE.Shape();
  wedgeShape.moveTo(0, 185);
  wedgeShape.lineTo(112, -135);
  wedgeShape.lineTo(86, -175);
  wedgeShape.lineTo(-86, -175);
  wedgeShape.lineTo(-112, -135);
  wedgeShape.closePath();

  const sdHullGeo = new THREE.ExtrudeGeometry(wedgeShape, {
    depth: 28,
    bevelEnabled: true,
    bevelThickness: 3.0,
    bevelSize: 2.2,
    bevelSegments: 1,
  });
  sdHullGeo.rotateX(Math.PI / 2);
  sdHullGeo.translate(0, 14, 0);

  const sdp = sdHullGeo.attributes.position;
  for (let i = 0; i < sdp.count; i++) {
    const x = sdp.getX(i);
    const y = sdp.getY(i);
    const z = sdp.getZ(i);
    const u = clamp((z + 175) / 360, 0, 1);
    const maxEdgeX = z < -135 ? lerp(86, 112, (z + 175) / 40) : Math.max(2.5, lerp(112, 1.5, (z + 135) / 320));
    const latFrac = clamp(Math.abs(x) / maxEdgeX, 0, 1);
    const longScale = lerp(1.08, 0.14, Math.pow(u, 0.92));
    const latScale = 1.0 - 0.56 * Math.pow(latFrac, 0.9);
    sdp.setY(i, Math.max(-5.4, y * longScale * latScale));
  }
  sdHullGeo.computeVertexNormals();

  // 2. Shared Star Destroyer Wide Hammerhead Bridge Geometry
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
  const sdBridgeGeo = new THREE.ExtrudeGeometry(bridgeShape, {
    depth: 16,
    bevelEnabled: true,
    bevelThickness: 1.2,
    bevelSize: 1.0,
    bevelSegments: 1,
  });
  sdBridgeGeo.translate(0, 0, -8);

  // 3. Shared 250m Alliance Capital Cruiser Spearhead Upper Hull Geometry (clamped >= -3.9 so ventral hangar ceiling at -4.5 is 100% clear)
  const cruiserShape = new THREE.Shape();
  cruiserShape.moveTo(0, 128);
  cruiserShape.lineTo(14, 112);
  cruiserShape.lineTo(33, 52);
  cruiserShape.lineTo(37, -42);
  cruiserShape.lineTo(27, -114);
  cruiserShape.lineTo(-27, -114);
  cruiserShape.lineTo(-37, -42);
  cruiserShape.lineTo(-33, 52);
  cruiserShape.lineTo(-14, 112);
  cruiserShape.closePath();

  const cruiserHullGeo = new THREE.ExtrudeGeometry(cruiserShape, {
    depth: 18,
    bevelEnabled: true,
    bevelThickness: 2.5,
    bevelSize: 2.2,
    bevelSegments: 1,
  });
  cruiserHullGeo.rotateX(Math.PI / 2);
  cruiserHullGeo.translate(0, 13.5, 0);

  const chp = cruiserHullGeo.attributes.position;
  for (let i = 0; i < chp.count; i++) {
    const x = chp.getX(i);
    const y = chp.getY(i);
    const z = chp.getZ(i);
    const fwdT = smoothstep(38, 128, z);
    const latT = clamp(Math.abs(x) / 39, 0, 1);
    const scaledY = y * (1 - 0.44 * fwdT) * (1 - 0.30 * latT);
    chp.setY(i, Math.max(-3.9, scaledY));
  }
  cruiserHullGeo.computeVertexNormals();

  const ionConeOuterGeo = new THREE.ConeGeometry(1, 1, 14, 1, true).translate(0, 0.5, 0).rotateX(-Math.PI / 2);
  const ionConeCoreGeo = new THREE.ConeGeometry(0.56, 0.65, 12).translate(0, 0.325, 0).rotateX(-Math.PI / 2);

  _sharedAssets = {
    impHullLight: toonMat(0xd0d7e0),
    impHullMid: toonMat(0xa5b0be),
    impDreadMid: toonMat(0x909dad),
    impSlate: toonMat(0x556070),
    darkMetal: toonMat(0x232a35),
    scorched: toonMat(0x1a1d22),
    impCrimson: toonMat(0x8c2228),
    allCream: toonMat(0xe8e2d5),
    allCrimson: toonMat(0xc2272c),
    allCobalt: toonMat(0x285ea8),
    allSlate: toonMat(0x5b6675),
    deckDark: toonMat(0x28303c),
    deckPlate: toonMat(0x3a4556),
    deckStripeYellow: toonMat(0xd8a628),
    crateOrange: toonMat(0xc86428),
    crateOlive: toonMat(0x4d5d4e),
    hazardYellow: new THREE.MeshBasicMaterial({ color: 0xffc832 }),
    cyanWindow: new THREE.MeshBasicMaterial({ color: 0x92f4ff }),
    warmWindow: new THREE.MeshBasicMaterial({ color: 0xffe9b0 }),
    shieldCyan: new THREE.MeshBasicMaterial({ color: 0x56f0ff }),
    turboGreen: new THREE.MeshBasicMaterial({ color: 0x52ff74 }),
    turboRed: new THREE.MeshBasicMaterial({ color: 0xff5248 }),
    ionDiscMat: new THREE.MeshBasicMaterial({ color: 0xbaf6ff }),
    amberBeaconMat: new THREE.MeshBasicMaterial({ color: 0xffb838 }),
    cyanBeaconMat: new THREE.MeshBasicMaterial({ color: 0x52f2ff }),
    whiteCoreMat: new THREE.MeshBasicMaterial({ color: 0xf4ffff }),
    moltenMat: new THREE.MeshBasicMaterial({ color: 0xff7a22 }),
    sdHullGeo,
    sdBridgeGeo,
    cruiserHullGeo,
    ionConeOuterGeo,
    ionConeCoreGeo,
  };
  return _sharedAssets;
}

let _sharedIonOuterMat: THREE.MeshBasicMaterial | null = null;
let _sharedIonCoreMat: THREE.MeshBasicMaterial | null = null;

function createIonPlume(radius: number, length: number, coreHex = 0xdffbff, outerHex = 0x2ec4ff): THREE.Mesh {
  const assets = getSharedCapitalAssets();
  if (coreHex === 0xdffbff && outerHex === 0x2ec4ff) {
    if (!_sharedIonOuterMat) {
      _sharedIonOuterMat = new THREE.MeshBasicMaterial({
        color: outerHex,
        transparent: true,
        opacity: 0.56,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    }
    if (!_sharedIonCoreMat) {
      _sharedIonCoreMat = new THREE.MeshBasicMaterial({
        color: coreHex,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
    }
    const outer = new THREE.Mesh(assets.ionConeOuterGeo, _sharedIonOuterMat);
    outer.scale.set(radius, radius, length);
    const core = new THREE.Mesh(assets.ionConeCoreGeo, _sharedIonCoreMat);
    outer.add(core);
    return outer;
  }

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
  const outer = new THREE.Mesh(assets.ionConeOuterGeo, outerMat);
  outer.scale.set(radius, radius, length);
  const core = new THREE.Mesh(assets.ionConeCoreGeo, coreMat);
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

/** Closest point from a 3D segment (a -> b) to an axis-aligned box [minX..maxX, minY..maxY, minZ..maxZ]. */
function segIntersectsLocalAABB(
  a: THREE.Vector3,
  b: THREE.Vector3,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  pad: number,
  outPt: THREE.Vector3,
): boolean {
  const bx0 = minX - pad;
  const bx1 = maxX + pad;
  const by0 = minY - pad;
  const by1 = maxY + pad;
  const bz0 = minZ - pad;
  const bz1 = maxZ + pad;

  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-8) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  if (
    !clip(-dx, a.x - bx0) ||
    !clip(dx, bx1 - a.x) ||
    !clip(-dy, a.y - by0) ||
    !clip(dy, by1 - a.y) ||
    !clip(-dz, a.z - bz0) ||
    !clip(dz, bz1 - a.z)
  ) {
    return false;
  }

  const tm = 0.5 * (t0 + t1);
  outPt.set(a.x + dx * tm, a.y + dy * tm, a.z + dz * tm);
  return true;
}

const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
function _debrisRotEuler(x: number, y: number, z: number): THREE.Euler {
  return _tmpEuler.set(x, y, z, 'YXZ');
}

// ============================================================================
// Expanding 3D Plasma / Hyperspace Shockwave Sphere + Tilted Shockwave Ring
// ============================================================================
let _sharedShockSphereGeo: THREE.SphereGeometry | null = null;
let _sharedShockRingGeo: THREE.RingGeometry | null = null;
let _sharedShockTorusGeo: THREE.TorusGeometry | null = null;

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
    if (!_sharedShockSphereGeo) _sharedShockSphereGeo = new THREE.SphereGeometry(1, 24, 18);
    if (!_sharedShockRingGeo) _sharedShockRingGeo = createRadialShockRingGeo(0.55, 1.0, 64);
    if (!_sharedShockTorusGeo) _sharedShockTorusGeo = new THREE.TorusGeometry(0.86, 0.026, 10, 64);

    this.coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.coreSphere = new THREE.Mesh(_sharedShockSphereGeo, this.coreMat);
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
    this.plasmaSphere = new THREE.Mesh(_sharedShockSphereGeo, this.plasmaMat);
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
    this.ringMesh = new THREE.Mesh(_sharedShockRingGeo, this.ringMat);
    this.ringMesh.frustumCulled = false;

    this.rimMat = new THREE.MeshBasicMaterial({
      color: 0xfff8dc,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.rimTorus = new THREE.Mesh(_sharedShockTorusGeo, this.rimMat);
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
    const expand = 1 - Math.pow(1 - u, 2.35);
    const fade = Math.pow(Math.max(0, 1 - u), 1.45);
    const coreFade = Math.pow(Math.max(0, 1 - Math.min(1, u * 1.65)), 1.7);

    const sphereR = lerp(this.minSphere, this.maxSphere, expand);
    const ringR = lerp(this.minRing, this.maxRing, expand);

    this.coreSphere.scale.setScalar(Math.max(0.1, sphereR * 0.62));
    this.plasmaSphere.scale.setScalar(Math.max(0.1, sphereR));
    this.ringPivot.scale.setScalar(Math.max(0.1, ringR));

    if (this.mode === 'plasma') {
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

  constructor(parent: THREE.Group, capacity = 12) {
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
// Spinning Cel-Shaded Hull Debris Chunk (Frigate, Star Destroyer & Cruiser Breakup)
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

    c.vel.multiplyScalar(Math.exp(-0.14 * dt));
    c.group.position.addScaledVector(c.vel, dt);
    c.group.rotateOnAxis(c.rotAxis, c.rotSpeed * dt);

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
  alive = true;

  constructor(
    public readonly owner: CapitalShip,
    public readonly name: string,
    private readonly onDamage: (n: number) => void,
  ) {}

  syncWorldPos() {
    this.owner.localToWorld(0, 44, -96, this.pos);
  }

  damage(n: number) {
    if (!this.alive) return;
    this.onDamage(n);
  }
}

// ============================================================================
// Hangar Interior Destructible Targets: Heavy Blast Door & Capital Reactor Core
// ============================================================================
class HangarBlastDoorTarget implements SpaceTarget {
  readonly isCapitalPart = true;
  readonly isHangarInterior = true;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3(0, 0, 0);
  readonly radius = 6.2;
  readonly maxHp = 90;
  hp = 90;
  alive = true;

  constructor(
    public readonly owner: CapitalShip,
    public readonly name: string,
    public readonly intactGroup: THREE.Group,
    public readonly wreckGroup: THREE.Group,
    public readonly crackMat: THREE.MeshBasicMaterial,
    private readonly onHit: (destroyed: boolean) => void,
  ) {
    this.wreckGroup.visible = false;
    this.crackMat.opacity = 0;
  }

  syncWorldPos() {
    this.owner.localToWorld(0, this.owner.hangarFloorLocalY + 5.0, this.owner.hangarRearZ, this.pos);
  }

  damage(n: number) {
    if (!this.alive || !this.owner.alive) return;
    this.hp = Math.max(0, this.hp - n);
    const dmgFrac = 1 - this.hp / this.maxHp;
    this.crackMat.opacity = clamp(dmgFrac * 1.15, 0.18, 1.0);
    if (this.hp <= 0) {
      this.alive = false;
      this.intactGroup.visible = false;
      this.wreckGroup.visible = true;
      this.onHit(true);
    } else {
      this.onHit(false);
    }
  }

  forceDisable() {
    this.alive = false;
  }

  restore() {
    this.hp = this.maxHp;
    this.alive = true;
    this.intactGroup.visible = true;
    this.wreckGroup.visible = false;
    this.crackMat.opacity = 0;
    this.syncWorldPos();
  }
}

class HangarReactorCoreTarget implements SpaceTarget {
  readonly isCapitalPart = true;
  readonly isHangarInterior = true;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3(0, 0, 0);
  readonly radius = 5.4;
  readonly maxHp = 120;
  hp = 120;
  /** True only when the Blast Door is breached AND the Reactor Core still has > 0 HP! */
  alive = false;
  destroyed = false;

  constructor(
    public readonly owner: CapitalShip,
    public readonly name: string,
    public readonly intactGroup: THREE.Group,
    public readonly wreckGroup: THREE.Group,
    public readonly plasmaRings: THREE.Mesh[],
    public readonly coreColumnMat: THREE.MeshBasicMaterial,
    private readonly onHit: (destroyed: boolean) => void,
  ) {
    this.wreckGroup.visible = false;
  }

  syncWorldPos() {
    this.owner.localToWorld(0, this.owner.hangarFloorLocalY + 7.5, this.owner.reactorCenterZ, this.pos);
  }

  expose() {
    if (!this.destroyed && this.owner.alive) {
      this.alive = true;
      this.syncWorldPos();
    }
  }

  damage(n: number) {
    if (this.destroyed || !this.owner.alive || this.owner.blastDoor.alive) return;
    this.hp = Math.max(0, this.hp - n);
    if (this.hp <= 0) {
      this.destroyed = true;
      this.alive = false;
      this.intactGroup.visible = false;
      this.wreckGroup.visible = true;
      this.onHit(true);
    } else {
      this.onHit(false);
    }
  }

  forceDisable() {
    this.alive = false;
  }

  restore() {
    this.hp = this.maxHp;
    this.destroyed = false;
    this.alive = false; // Sealed behind the restored Blast Door until breached!
    this.intactGroup.visible = true;
    this.wreckGroup.visible = false;
    this.syncWorldPos();
  }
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
    public readonly owner: CapitalShip,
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
// Giant Capital Ship (Imperial Star Destroyer OR Alliance Capital Cruiser)
// Includes Open Landable Hangar Bay, Parked Ships, Blast Door, Reactor & Meltdown!
// ============================================================================
class CapitalShip {
  readonly rootGroup = new THREE.Group();
  private readonly proceduralHullGroup = new THREE.Group();
  private fotgHullGroup: THREE.Group | null = null;
  readonly quat = new THREE.Quaternion();
  readonly invQuat = new THREE.Quaternion();
  readonly cosYaw: number;
  readonly sinYaw: number;

  // Hangar & Reactor Room local bounds (~52 m wide x 18 m high x 72 m deep hangar + 24x16x26 reactor room)
  readonly hangarHalfW = 26.0;
  readonly hangarHeight = 18.0;
  readonly hangarFloorLocalY: number;
  readonly hangarRearZ: number;
  readonly hangarMouthZ: number;
  readonly reactorHalfW = 12.0;
  readonly reactorHeight = 16.0;
  readonly reactorRearZ: number;
  readonly reactorCenterZ: number;
  readonly doorHalfW = 5.5;
  readonly doorHeight = 10.0;

  readonly exitPosWorld = new THREE.Vector3();
  readonly exitDirWorld = new THREE.Vector3();
  readonly hangarCenterWorld = new THREE.Vector3();

  readonly subsystems: CapitalSubsystem[] = [];
  readonly localTurretMuzzles: THREE.Vector3[] = [];
  readonly enginePlumes: THREE.Mesh[] = [];
  readonly hangarSpots: HangarShipSpot[] = [];
  private readonly spotLocalCoords: { x: number; y: number; z: number; localYaw: number }[] = [];
  private readonly debrisChunks: HullDebrisChunk[] = [];
  private readonly shockwave: ShockwaveEffect;

  bridgeTarget: StarDestroyerCoreTarget | null = null;
  blastDoor!: HangarBlastDoorTarget;
  reactorCore!: HangarReactorCoreTarget;

  private hangarLight!: THREE.PointLight;
  private hangarLightWorldPos = new THREE.Vector3();
  zeroHangarLight() {
    if (this.hangarLight) this.hangarLight.intensity = 0;
  }
  private alarmStripMat!: THREE.MeshBasicMaterial;
  private ceilingGlowMat!: THREE.MeshBasicMaterial;
  private fieldRimMat!: THREE.MeshBasicMaterial;
  private fieldCurtainMat!: THREE.MeshBasicMaterial;
  private readonly baseAlarmHex: number;
  private readonly baseCeilingHex: number;
  private readonly baseFieldHex: number;

  readonly maxHull = 1200;
  hull = 1200;
  alive = true;
  get destroyed(): boolean {
    return !this.alive;
  }

  // 20-Second Reactor Meltdown & Multi-Stage Catastrophic Destruction State
  meltdownT = 0;
  private meltdownSparkCD = 0;
  private deathTimer = 0;
  private deathDuration = 4.5;
  private coreDetonated = false;
  private echoTimer = 0;
  private hyperspaceSnapT = 0;
  private damageSmokeCD = 0;
  private laserBlastCount = 0;
  private chainIdx = 0;
  private readonly chainSchedule: { time: number; x: number; y: number; z: number; scale: number }[];
  private readonly rollDir: number;

  constructor(
    private readonly sector: SpaceSector,
    private readonly game: Game,
    public readonly id: 'sd1' | 'sd2' | 'ac1' | 'ac2',
    public readonly name: string,
    public readonly faction: 'empire' | 'alliance',
    public readonly kind: 'star_destroyer' | 'alliance_cruiser',
    public readonly variantIdx: number,
    public readonly homePos: THREE.Vector3,
    public readonly yaw: number,
    private readonly rnd: () => number,
  ) {
    this.cosYaw = Math.cos(yaw);
    this.sinYaw = Math.sin(yaw);
    this.rollDir = variantIdx % 2 === 0 ? 1 : -1;

    if (kind === 'star_destroyer') {
      this.hangarFloorLocalY = -24.0;
      this.hangarRearZ = -16.0;
      this.hangarMouthZ = 56.0; // 72m deep
      this.reactorRearZ = -42.0; // 26m deep
      this.reactorCenterZ = -29.0;
      this.baseCeilingHex = 0xd6f6ff;
      this.baseAlarmHex = 0x58e8ff;
      this.baseFieldHex = 0x4ef2ff;
      this.chainSchedule = [
        { time: 0.08, x: -42, y: 1.5, z: -186, scale: 4.6 },
        { time: 0.30, x: 42, y: 1.5, z: -186, scale: 4.6 },
        { time: 0.52, x: 0, y: 2.5, z: -188, scale: 5.0 },
        { time: 0.76, x: -32, y: 9.0, z: -160, scale: 4.5 },
        { time: 1.00, x: 36, y: 16.5, z: -138, scale: 4.6 },
        { time: 1.24, x: -60, y: 10.5, z: -106, scale: 4.5 },
        { time: 1.48, x: 56, y: 10.5, z: -84, scale: 4.6 },
        { time: 1.72, x: 0, y: -16.0, z: -32, scale: 5.4 },
        { time: 1.96, x: 0, y: 23.0, z: -50, scale: 4.7 },
        { time: 2.20, x: -36, y: 17.5, z: -28, scale: 4.5 },
        { time: 2.44, x: 34, y: 17.0, z: -8, scale: 4.5 },
        { time: 2.68, x: -18, y: 20.5, z: 24, scale: 4.6 },
        { time: 2.92, x: 16, y: 14.5, z: 58, scale: 4.5 },
        { time: 3.18, x: -12, y: 9.5, z: 98, scale: 4.5 },
        { time: 3.44, x: 0, y: 6.5, z: 146, scale: 4.7 },
        { time: 3.72, x: 0, y: 39.0, z: -112, scale: 4.9 },
        { time: 4.02, x: -24, y: 59.0, z: -108, scale: 5.0 },
        { time: 4.30, x: 0, y: 61.5, z: -106, scale: 5.6 },
      ];
    } else {
      this.hangarFloorLocalY = -22.5;
      this.hangarRearZ = -18.0;
      this.hangarMouthZ = 54.0; // 72m deep
      this.reactorRearZ = -44.0; // 26m deep
      this.reactorCenterZ = -31.0;
      this.baseCeilingHex = 0xfff0d4;
      this.baseAlarmHex = 0xffbe46;
      this.baseFieldHex = 0x56ecff;
      this.chainSchedule = [
        { time: 0.08, x: -14, y: 1.5, z: -112, scale: 4.2 },
        { time: 0.34, x: 14, y: 1.5, z: -112, scale: 4.2 },
        { time: 0.62, x: 0, y: -14.0, z: -31, scale: 5.2 },
        { time: 0.90, x: -32, y: 4.5, z: -64, scale: 4.3 },
        { time: 1.18, x: 32, y: 4.5, z: -38, scale: 4.3 },
        { time: 1.48, x: 0, y: 24.0, z: -58, scale: 4.8 },
        { time: 1.78, x: -28, y: 5.0, z: 6, scale: 4.4 },
        { time: 2.08, x: 28, y: 5.0, z: 26, scale: 4.4 },
        { time: 2.40, x: 0, y: -12.0, z: 20, scale: 4.7 },
        { time: 2.74, x: -16, y: 6.5, z: 62, scale: 4.3 },
        { time: 3.10, x: 16, y: 6.5, z: 86, scale: 4.3 },
        { time: 3.52, x: 0, y: 4.0, z: 112, scale: 4.6 },
        { time: 3.92, x: 0, y: 28.0, z: -58, scale: 5.1 },
        { time: 4.28, x: 0, y: 2.0, z: -10, scale: 5.5 },
      ];
    }

    this.rootGroup.position.copy(homePos);
    this.rootGroup.rotation.set(0, yaw, 0, 'YXZ');
    this.rootGroup.add(this.proceduralHullGroup);
    this.sector.group.add(this.rootGroup);
    this.syncTransforms();

    if (kind === 'star_destroyer') {
      this.buildStarDestroyerHull();
      this.buildStarDestroyerDebris();
      this.bridgeTarget = new StarDestroyerCoreTarget(this, `${this.name} Bridge`, (n) => {
        this.bridgeTarget!.syncWorldPos();
        this.localDirToWorld(0, 0.55, 0.83, _hitNorm).normalize();
        this.damageHull(n, this.bridgeTarget!.pos, n >= 45, _hitNorm);
      });
    } else {
      this.buildAllianceCruiserHull();
      this.buildAllianceCruiserDebris();
    }

    this.attachFotgCapitalHull();
    this.buildOpenHangarAndReactor();
    this.buildParkedHangarShips();
    this.shockwave = new ShockwaveEffect(this.sector.group);
    this.syncTransforms();
  }

  syncTransforms() {
    this.rootGroup.updateMatrixWorld(true);
    this.quat.copy(this.rootGroup.quaternion);
    this.invQuat.copy(this.quat).invert();

    this.localToWorld(0, this.hangarFloorLocalY + 8.0, this.hangarMouthZ + 16.0, this.exitPosWorld);
    this.exitDirWorld.set(this.sinYaw, 0, this.cosYaw).normalize();
    this.localToWorld(0, this.hangarFloorLocalY + 9.0, this.hangarRearZ + 28.0, this.hangarCenterWorld);
    this.localToWorld(0, this.hangarFloorLocalY + 13.5, this.hangarRearZ + 20.0, this.hangarLightWorldPos);

    if (this.blastDoor) this.blastDoor.syncWorldPos();
    if (this.reactorCore) this.reactorCore.syncWorldPos();
    if (this.bridgeTarget) this.bridgeTarget.syncWorldPos();
    for (let i = 0; i < this.subsystems.length; i++) {
      this.subsystems[i].syncWorldPos();
    }
    for (let i = 0; i < this.hangarSpots.length; i++) {
      const c = this.spotLocalCoords[i];
      this.localToWorld(c.x, c.y, c.z, this.hangarSpots[i].pos);
      this.hangarSpots[i].yaw = this.yaw + c.localYaw;
    }
  }

  localToWorld(lx: number, ly: number, lz: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(lx, ly, lz).applyQuaternion(this.quat).add(this.rootGroup.position);
  }

  localDirToWorld(dx: number, dy: number, dz: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(dx, dy, dz).applyQuaternion(this.quat);
  }

  worldToLocal(p: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(p).sub(this.rootGroup.position).applyQuaternion(this.invQuat);
  }

  /** Fast exact horizontal world -> local when intact (zero pitch/roll). */
  worldXZToLocal(wx: number, wz: number, out: { x: number; z: number }) {
    const dx = wx - this.homePos.x;
    const dz = wz - this.homePos.z;
    out.x = dx * this.cosYaw - dz * this.sinYaw;
    out.z = dx * this.sinYaw + dz * this.cosYaw;
  }

  private carveHangarPocket(hullRoot: THREE.Object3D): void {
    hullRoot.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(this.rootGroup.matrixWorld).invert();
    const toShipLocal = new THREE.Matrix4();
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const pC = new THREE.Vector3();

    const minY = this.hangarFloorLocalY - 3.5;
    const maxY = this.hangarFloorLocalY + this.hangarHeight + 1.0;
    const minZ = this.reactorRearZ - 2.0;
    const maxZ = this.hangarMouthZ + 10.0;
    const maxX = this.hangarHalfW + 1.6;

    hullRoot.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || !m.geometry) return;
      const srcGeo = m.geometry;
      const pos = srcGeo.getAttribute('position');
      if (!pos) return;
      toShipLocal.multiplyMatrices(invRoot, m.matrixWorld);
      const idx = srcGeo.getIndex();
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
      if (triCount <= 0) return;
      const kept: number[] = [];
      let cut = 0;
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        pA.fromBufferAttribute(pos, i0).applyMatrix4(toShipLocal);
        pB.fromBufferAttribute(pos, i1).applyMatrix4(toShipLocal);
        pC.fromBufferAttribute(pos, i2).applyMatrix4(toShipLocal);
        const cx = (pA.x + pB.x + pC.x) / 3;
        const cy = (pA.y + pB.y + pC.y) / 3;
        const cz = (pA.z + pB.z + pC.z) / 3;
        if (Math.abs(cx) < maxX && cy > minY && cy < maxY && cz > minZ && cz < maxZ) {
          cut++;
        } else {
          kept.push(i0, i1, i2);
        }
      }
      if (cut > 0) {
        const geo = srcGeo.clone();
        geo.setIndex(kept);
        m.geometry = geo;
      }
    });
  }

  private attachFotgCapitalHull(): void {
    const key: FotgModelKey =
      this.kind === 'star_destroyer'
        ? 'isd'
        : this.variantIdx === 1
          ? 'venator_republic'
          : 'homeone';
    const targetLen = this.kind === 'star_destroyer' ? 355 : 250;
    const engineCol = this.faction === 'empire' ? 0x6ce8ff : 0x52dcff;
    const isMob = this.game.input.isMobile;

    const mountHull = (mdl: THREE.Object3D) => {
      if (this.fotgHullGroup) return;
      const box = new THREE.Box3().setFromObject(mdl);
      const sz = new THREE.Vector3();
      const ctr = new THREE.Vector3();
      box.getSize(sz);
      box.getCenter(ctr);
      const sc = targetLen / Math.max(1, sz.z, sz.x);
      mdl.scale.setScalar(sc);
      const yAnchor = this.kind === 'star_destroyer' ? 12 : 4;
      mdl.position.set(-ctr.x * sc, -ctr.y * sc + yAnchor, -ctr.z * sc);

      const holder = new THREE.Group();
      holder.name = `${this.id}-fotg-hull`;
      holder.add(mdl);
      this.fotgHullGroup = holder;
      this.rootGroup.add(holder);
      this.carveHangarPocket(holder);
      attachCapitalEngineGlows(mdl, key, { color: engineCol, lite: isMob, flareScale: 2.8 });
      this.proceduralHullGroup.visible = false;
    };

    const cached = cloneFotgModel(key);
    if (cached) {
      mountHull(cached);
    } else {
      void loadFotgModel(key, isMob).then((loaded) => {
        if (loaded) mountHull(loaded.clone(true));
      });
    }
  }

  // --------------------------------------------------------------------------
  // Exterior Hull Builders
  // --------------------------------------------------------------------------
  private buildStarDestroyerHull() {
    const a = getSharedCapitalAssets();
    const primaryHullMat = this.variantIdx === 1 ? a.impHullMid : a.impHullLight;
    const secondaryHullMat = this.variantIdx === 1 ? a.impDreadMid : a.impHullMid;

    // 1. Main 360m Triangular Wedge Hull
    const mainHull = new THREE.Mesh(a.sdHullGeo, primaryHullMat);
    addInkOutline(mainHull, 1.014);
    this.proceduralHullGroup.add(mainHull);

    // Dreadnought wingmate (sd2) crimson Imperial guard command trim along the dorsal spine
    const spine = new THREE.Mesh(
      new THREE.BoxGeometry(10, 4.2, 265),
      this.variantIdx === 1 ? a.impCrimson : secondaryHullMat,
    );
    spine.position.set(0, 12.2, 12);
    spine.rotation.x = 0.042;
    this.proceduralHullGroup.add(spine);

    for (const side of [-1, 1]) {
      const trenchLen = 336;
      const trenchAngle = Math.atan2(112, 320);
      const trench = new THREE.Mesh(new THREE.BoxGeometry(5.5, 5.2, trenchLen), a.darkMetal);
      trench.position.set(side * 55, 0.2, 24);
      trench.rotation.y = side * -trenchAngle;
      this.proceduralHullGroup.add(trench);

      for (let k = 0; k < 10; k++) {
        const f = (k + 0.5) / 10;
        const wz = lerp(-124, 162, f);
        const wx = side * lerp(108, 9, f);
        const lit = new THREE.Mesh(
          new THREE.BoxGeometry(1.4, 0.95, 9.5),
          k % 3 === 0 ? a.warmWindow : a.cyanWindow,
        );
        lit.position.set(wx, 0.5, wz);
        lit.rotation.y = side * -trenchAngle;
        this.proceduralHullGroup.add(lit);
      }
    }

    // Aft ventral solar ionization reactor bulb (positioned behind the z = -42 reactor chamber)
    const reactorDome = new THREE.Mesh(
      new THREE.SphereGeometry(21, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55).rotateX(Math.PI),
      secondaryHullMat,
    );
    reactorDome.position.set(0, -10.5, -96);
    addInkOutline(reactorDome, 1.025);
    const aftBellyKeel = new THREE.Mesh(new THREE.BoxGeometry(64, 15, 76), a.impSlate);
    aftBellyKeel.position.set(0, -12.5, -88);
    addInkOutline(aftBellyKeel, 1.02);
    this.proceduralHullGroup.add(reactorDome, aftBellyKeel);

    // 2. Stepped Dorsal Command Superstructure Terraces
    const tiers: [number, number, number, number, number, number][] = [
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
      const tg = new THREE.ExtrudeGeometry(ts, {
        depth: th,
        bevelEnabled: true,
        bevelThickness: 0.8,
        bevelSize: 0.8,
        bevelSegments: 1,
      });
      tg.rotateX(Math.PI / 2);
      tg.translate(0, yb + th, 0);
      const tm = new THREE.Mesh(tg, idx % 2 === 0 ? secondaryHullMat : primaryHullMat);
      addInkOutline(tm, 1.02);
      this.proceduralHullGroup.add(tm);

      const fascia = new THREE.Mesh(new THREE.BoxGeometry(fw * 1.65, th * 0.55, 1.8), a.impSlate);
      fascia.position.set(0, yb + th * 0.48, zf + 0.3);
      const slit = new THREE.Mesh(new THREE.BoxGeometry(fw * 1.25, 0.85, 2.0), a.cyanWindow);
      slit.position.set(0, yb + th * 0.52, zf + 0.35);
      this.proceduralHullGroup.add(fascia, slit);
    });

    // 3. Tall Bridge Neck + Hammerhead Bridge Tower
    const bridgeNeck = new THREE.Mesh(new THREE.BoxGeometry(17, 25, 13), a.impSlate);
    bridgeNeck.position.set(0, 41.5, -112);
    bridgeNeck.rotation.x = -0.10;
    addInkOutline(bridgeNeck, 1.028);

    const neckSpine = new THREE.Mesh(new THREE.BoxGeometry(6.5, 26, 15.5), secondaryHullMat);
    neckSpine.position.set(0, 41.5, -112);
    neckSpine.rotation.x = -0.10;

    const bridgeTower = new THREE.Mesh(a.sdBridgeGeo, primaryHullMat);
    bridgeTower.position.set(0, 58, -110);
    addInkOutline(bridgeTower, 1.022);

    const bridgeVisorRecess = new THREE.Mesh(new THREE.BoxGeometry(34, 4.4, 2.2), a.darkMetal);
    bridgeVisorRecess.position.set(0, 58.4, -101.2);
    const mainBridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(28, 1.35, 2.5), a.cyanWindow);
    mainBridgeSlit.position.set(0, 59.0, -101.0);
    const lowerBridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(20, 0.75, 2.5), a.cyanWindow);
    lowerBridgeSlit.position.set(0, 57.1, -101.0);
    this.proceduralHullGroup.add(bridgeNeck, neckSpine, bridgeTower, bridgeVisorRecess, mainBridgeSlit, lowerBridgeSlit);

    // 4. Two Destructible Deflector Shield Generator Domes atop the Bridge (hp = 160 each)
    const domeGeo = new THREE.IcosahedronGeometry(6.8, 1);

    for (const side of [-1, 1]) {
      const label = `${this.name} ${side > 0 ? 'Port' : 'Starboard'} Shield Dome`;
      const root = new THREE.Group();
      root.position.set(side * 20, 69.5, -110);
      this.rootGroup.add(root);

      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.6, 5.2, 8), a.impSlate);
      pedestal.position.y = -3.8;
      root.add(pedestal);

      const intact = new THREE.Group();
      const dome = new THREE.Mesh(domeGeo, primaryHullMat);
      addInkOutline(dome, 1.035);
      intact.add(dome);

      const wreck = new THREE.Group();
      const crater = new THREE.Mesh(new THREE.DodecahedronGeometry(4.2, 0), a.scorched);
      crater.scale.set(1.1, 0.55, 1.1);
      crater.position.y = -1.5;
      const shard1 = new THREE.Mesh(new THREE.BoxGeometry(1.2, 4.2, 1.0), a.darkMetal);
      shard1.position.set(1.2, 0.4, 0.5);
      shard1.rotation.z = -0.4;
      wreck.add(crater, shard1);

      root.add(intact, wreck);

      this.subsystems.push(
        new CapitalSubsystem(
          this,
          'shield_dome',
          label,
          160,
          12.5,
          root,
          intact,
          wreck,
          null,
          new THREE.Vector3(0, 0, 0),
          null,
          (sub, destroyed) => this.handleSubsystemHit(sub, destroyed),
        ),
      );
    }

    // 5. Six Destructible Heavy Turbolaser Batteries along the Dorsal Trenches (hp = 90 each)
    const batteryCoords: [number, number, number][] = [
      [44, 16.5, -88],
      [-44, 16.5, -88],
      [35, 15.8, -36],
      [-35, 15.8, -36],
      [25, 14.8, 16],
      [-25, 14.8, 16],
    ];
    const barbGeo = new THREE.CylinderGeometry(4.8, 5.8, 3.6, 8);
    const houseGeo = new THREE.BoxGeometry(6.8, 3.6, 7.6);
    const barrelGeo = new THREE.CylinderGeometry(0.42, 0.58, 9.2, 8).rotateX(Math.PI / 2);

    batteryCoords.forEach(([bx, by, bz], idx) => {
      const side = bx >= 0 ? 1 : -1;
      const root = new THREE.Group();
      root.position.set(bx, by, bz);
      this.rootGroup.add(root);

      const barbette = new THREE.Mesh(barbGeo, a.impSlate);
      barbette.position.y = -1.2;
      addInkOutline(barbette, 1.03);
      root.add(barbette);

      const intact = new THREE.Group();
      const pivot = new THREE.Group();
      pivot.rotation.y = side > 0 ? 0.38 : -0.18;

      const house = new THREE.Mesh(houseGeo, secondaryHullMat);
      house.position.y = 1.6;
      addInkOutline(house, 1.035);

      for (const gx of [-1.85, 1.85]) {
        const barrel = new THREE.Mesh(barrelGeo, a.darkMetal);
        barrel.position.set(gx, 2.1, 5.2);
        barrel.rotation.x = -0.12;
        pivot.add(barrel);
      }
      pivot.add(house);
      intact.add(pivot);

      const wreck = new THREE.Group();
      const burnt = new THREE.Mesh(new THREE.DodecahedronGeometry(3.5, 0), a.scorched);
      burnt.scale.set(1.2, 0.6, 1.2);
      burnt.position.y = 0.8;
      const bentBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.5, 5.5, 6).rotateX(Math.PI / 2), a.scorched);
      bentBarrel.position.set(0.8, 1.4, 2.6);
      bentBarrel.rotation.set(0.35, 0.4, 0);
      wreck.add(burnt, bentBarrel);

      root.add(intact, wreck);

      this.subsystems.push(
        new CapitalSubsystem(
          this,
          'turbolaser',
          `${this.name} Turbolaser #${idx + 1}`,
          90,
          9.5,
          root,
          intact,
          wreck,
          pivot,
          new THREE.Vector3(0, 2.5, 10.2),
          null,
          (sub, destroyed) => this.handleSubsystemHit(sub, destroyed),
        ),
      );
    });

    // 6. Stern Bulkhead: 3 Massive Glowing Cyan Main Ion Engines + 4 Auxiliary Nozzles
    const sternPlate = new THREE.Mesh(new THREE.BoxGeometry(162, 22, 6), a.darkMetal);
    sternPlate.position.set(0, 0.5, -174);
    this.proceduralHullGroup.add(sternPlate);

    for (const mx of [-42, 0, 42]) {
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 14.8, 18, 16).rotateX(Math.PI / 2), a.impSlate);
      bell.position.set(mx, 1.0, -181);
      addInkOutline(bell, 1.028);
      const inner = new THREE.Mesh(new THREE.CircleGeometry(11.4, 18), a.ionDiscMat);
      inner.position.set(mx, 1.0, -190.2);
      inner.rotation.y = Math.PI;
      const plume = createIonPlume(12.2, 46);
      plume.position.set(mx, 1.0, -190);
      this.proceduralHullGroup.add(bell, inner, plume);
      this.enginePlumes.push(plume);
    }
    for (const [ax, ay] of [
      [-68, 2.5],
      [-21, -3.5],
      [21, -3.5],
      [68, 2.5],
    ]) {
      const auxBell = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 7.6, 12, 12).rotateX(Math.PI / 2), a.darkMetal);
      auxBell.position.set(ax, ay, -179);
      addInkOutline(auxBell, 1.03);
      const auxDisc = new THREE.Mesh(new THREE.CircleGeometry(5.5, 14), a.ionDiscMat);
      auxDisc.position.set(ax, ay, -185.2);
      auxDisc.rotation.y = Math.PI;
      const auxPlume = createIonPlume(5.8, 24);
      auxPlume.position.set(ax, ay, -185);
      this.proceduralHullGroup.add(auxBell, auxDisc, auxPlume);
      this.enginePlumes.push(auxPlume);
    }
  }

  private buildAllianceCruiserHull() {
    const a = getSharedCapitalAssets();
    const liveryAccent = this.variantIdx === 1 ? a.allCobalt : a.allCrimson;

    // 1. Sleek 250m Republic / Alliance Capital Cruiser Spearhead Upper Hull (-114..+128)
    const hull = new THREE.Mesh(a.cruiserHullGeo, a.allCream);
    addInkOutline(hull, 1.016);
    this.proceduralHullGroup.add(hull);

    // Bold Republic/Alliance prow armor & dorsal flight-command stripe (strictly >= -3.6 above hangar ceiling!)
    const prowCap = new THREE.Mesh(new THREE.BoxGeometry(19.5, 9.5, 48), liveryAccent);
    prowCap.position.set(0, 2.8, 96);
    addInkOutline(prowCap, 1.024);

    const dorsalStripe = new THREE.Mesh(new THREE.BoxGeometry(14.5, 3.4, 198), liveryAccent);
    dorsalStripe.position.set(0, 13.8, 6);

    // Aft ventral engineering hull & sensor keel fin (behind the z = -44 reactor chamber)
    const aftEngineering = new THREE.Mesh(new THREE.BoxGeometry(46, 17.5, 62), a.allSlate);
    aftEngineering.position.set(0, -12.5, -78);
    addInkOutline(aftEngineering, 1.02);
    const keelFin = new THREE.Mesh(new THREE.BoxGeometry(7.5, 11.5, 52), liveryAccent);
    keelFin.position.set(0, -23.5, -78);
    addInkOutline(keelFin, 1.024);
    this.proceduralHullGroup.add(prowCap, dorsalStripe, aftEngineering, keelFin);

    // 2. Broadside Gun Decks + Heavy Outrigger Sponsons (10 dual-turbolaser muzzles)
    const turGeo = new THREE.BoxGeometry(4.6, 3.0, 5.2);
    const barGeo = new THREE.CylinderGeometry(0.35, 0.45, 7.0, 6).rotateX(Math.PI / 2);

    for (const side of [-1, 1]) {
      const sponson = new THREE.Mesh(new THREE.BoxGeometry(10.5, 8.2, 108), a.allSlate);
      sponson.position.set(side * 36.5, 2.5, -6);
      addInkOutline(sponson, 1.026);
      const accentBand = new THREE.Mesh(new THREE.BoxGeometry(11.0, 2.4, 86), liveryAccent);
      accentBand.position.set(side * 36.6, 3.2, -4);
      const viewport = new THREE.Mesh(new THREE.BoxGeometry(11.1, 0.9, 64), a.cyanWindow);
      viewport.position.set(side * 36.6, 5.0, -4);
      this.proceduralHullGroup.add(sponson, accentBand, viewport);

      for (const gz of [-46, -20, 6, 32, 58]) {
        const turret = new THREE.Mesh(turGeo, a.allCream);
        turret.position.set(side * 33.5, 8.2, gz);
        addInkOutline(turret, 1.035);
        const barrelL = new THREE.Mesh(barGeo, a.darkMetal);
        barrelL.position.set(side * 34.2, 8.6, gz + 3.8);
        const barrelR = new THREE.Mesh(barGeo, a.darkMetal);
        barrelR.position.set(side * 35.4, 8.6, gz + 3.8);
        this.proceduralHullGroup.add(turret, barrelL, barrelR);
        this.localTurretMuzzles.push(new THREE.Vector3(side * 34.8, 8.8, gz + 7.2));
      }
    }

    // 3. Dorsal Command Spire(s) -- Twin Venator-style Carrier Bridges for ac2, Flagship Command Spire for ac1
    const bridgeOffsets = this.variantIdx === 1 ? [-11.5, 11.5] : [0];
    for (const bx of bridgeOffsets) {
      const spireNeck = new THREE.Mesh(new THREE.BoxGeometry(8.5, 15, 14), a.allSlate);
      spireNeck.position.set(bx, 20.5, -62);
      spireNeck.rotation.x = -0.14;
      addInkOutline(spireNeck, 1.03);

      const spireBridge = new THREE.Mesh(
        new THREE.BoxGeometry(this.variantIdx === 1 ? 16 : 26, 6.2, 12.5),
        a.allCream,
      );
      spireBridge.position.set(bx, 29.2, -64);
      addInkOutline(spireBridge, 1.03);

      const spireCap = new THREE.Mesh(
        new THREE.BoxGeometry(this.variantIdx === 1 ? 12 : 19, 2.0, 10.5),
        liveryAccent,
      );
      spireCap.position.set(bx, 33.0, -64.5);

      const bridgeSlit = new THREE.Mesh(
        new THREE.BoxGeometry(this.variantIdx === 1 ? 13 : 21, 1.25, 13.0),
        a.cyanWindow,
      );
      bridgeSlit.position.set(bx, 29.6, -63.8);
      this.proceduralHullGroup.add(spireNeck, spireBridge, spireCap, bridgeSlit);
    }

    // 4. Four Massive Glowing Cyan Rear Cruiser Engines
    for (const side of [-1, 1]) {
      const mainPod = new THREE.Mesh(new THREE.CylinderGeometry(8.0, 9.2, 24, 14).rotateX(Math.PI / 2), a.allSlate);
      mainPod.position.set(side * 12.5, 2.2, -112);
      addInkOutline(mainPod, 1.03);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(7.2, 16), a.ionDiscMat);
      glow.position.set(side * 12.5, 2.2, -124.2);
      glow.rotation.y = Math.PI;
      const plume = createIonPlume(7.5, 34);
      plume.position.set(side * 12.5, 2.2, -124);

      const trimPod = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 5.2, 16, 12).rotateX(Math.PI / 2), a.darkMetal);
      trimPod.position.set(side * 24.5, 0.2, -109);
      const trimGlow = new THREE.Mesh(new THREE.CircleGeometry(3.8, 12), a.ionDiscMat);
      trimGlow.position.set(side * 24.5, 0.2, -117.2);
      trimGlow.rotation.y = Math.PI;
      const trimPlume = createIonPlume(4.0, 19);
      trimPlume.position.set(side * 24.5, 0.2, -117);

      this.proceduralHullGroup.add(mainPod, glow, plume, trimPod, trimGlow, trimPlume);
      this.enginePlumes.push(plume, trimPlume);
    }
  }

  // --------------------------------------------------------------------------
  // Spacious Landable Interior Hangar Bay (52m x 18m x 72m) + Blast Door + Reactor Chamber
  // --------------------------------------------------------------------------
  private buildOpenHangarAndReactor() {
    const a = getSharedCapitalAssets();
    const isEmpire = this.faction === 'empire';
    const outerArmorMat = isEmpire ? a.impSlate : a.allSlate;
    const trimArmorMat = isEmpire ? a.impHullMid : (this.variantIdx === 1 ? a.allCobalt : a.allCrimson);

    const floorY = this.hangarFloorLocalY;
    const ceilY = floorY + this.hangarHeight; // -6.0 (SD) or -4.5 (AC)
    const rearZ = this.hangarRearZ;
    const mouthZ = this.hangarMouthZ;
    const hangarDepth = mouthZ - rearZ; // 72.0 m
    const hangarMidZ = 0.5 * (rearZ + mouthZ);
    const reacRearZ = this.reactorRearZ;
    const reacDepth = rearZ - reacRearZ; // 26.0 m
    const reacMidZ = 0.5 * (reacRearZ + rearZ);

    // Per-ship dynamic materials for red-alert 3Hz/6Hz meltdown flashing & force-field pulse
    this.alarmStripMat = new THREE.MeshBasicMaterial({ color: this.baseAlarmHex, fog: false });
    this.ceilingGlowMat = new THREE.MeshBasicMaterial({ color: this.baseCeilingHex, fog: false });
    this.fieldRimMat = new THREE.MeshBasicMaterial({ color: this.baseFieldHex, fog: false });
    this.fieldCurtainMat = new THREE.MeshBasicMaterial({
      color: this.baseFieldHex,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });

    const hangarGroup = new THREE.Group();
    this.rootGroup.add(hangarGroup);

    // 1. Solid Flat Cel-Shaded Hangar Deck Floor + 10m Exterior Approach Landing Apron
    const totalDeckLen = hangarDepth + 10.0; // 82m (extends +10m forward as illuminated landing lip)
    const deckSlab = new THREE.Mesh(new THREE.BoxGeometry(60.0, 2.4, totalDeckLen), outerArmorMat);
    deckSlab.position.set(0, floorY - 1.2, rearZ + totalDeckLen * 0.5);
    addInkOutline(deckSlab, 1.016);

    const deckTopSurface = new THREE.Mesh(new THREE.BoxGeometry(52.4, 0.18, totalDeckLen - 0.6), a.deckDark);
    deckTopSurface.position.set(0, floorY - 0.08, rearZ + totalDeckLen * 0.5);

    // Central landing runway plates & approach guide centerline
    const centerRunway = new THREE.Mesh(new THREE.BoxGeometry(14.5, 0.08, totalDeckLen - 3.0), a.deckPlate);
    centerRunway.position.set(0, floorY + 0.01, rearZ + totalDeckLen * 0.5);
    hangarGroup.add(deckSlab, deckTopSurface, centerRunway);

    // Runway approach threshold chevrons & twin glowing beacon strips extending out onto the apron!
    const beaconMat = isEmpire ? a.cyanBeaconMat : a.amberBeaconMat;
    const altBeaconMat = isEmpire ? a.amberBeaconMat : a.cyanBeaconMat;
    const beaconBarGeo = new THREE.BoxGeometry(2.8, 0.22, 0.85);
    for (let k = 0; k < 9; k++) {
      const bz = mouthZ + 8.5 - k * 8.8;
      for (const side of [-1, 1]) {
        const bMesh = new THREE.Mesh(beaconBarGeo, k < 2 ? altBeaconMat : beaconMat);
        bMesh.position.set(side * 8.4, floorY + 0.08, bz);
        hangarGroup.add(bMesh);
      }
      // Centerline dash
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.09, 3.4), a.deckStripeYellow);
      dash.position.set(0, floorY + 0.04, bz);
      hangarGroup.add(dash);
    }

    // Twin protruding approach guide arms flanking the landing apron so pilots spot the entrance from afar!
    for (const side of [-1, 1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.6, 14.0), trimArmorMat);
      pylon.position.set(side * 28.4, floorY + 0.5, mouthZ + 6.0);
      addInkOutline(pylon, 1.03);
      const beaconTip = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.8, 3.0), altBeaconMat);
      beaconTip.position.set(side * 28.4, floorY + 1.2, mouthZ + 12.6);
      hangarGroup.add(pylon, beaconTip);
    }

    // 2. Side Bulkhead Walls (x = +-26..30) & Hangar Ceiling Slab
    const ceilSlab = new THREE.Mesh(new THREE.BoxGeometry(60.0, 1.4, hangarDepth + 2.0), a.darkMetal);
    ceilSlab.position.set(0, ceilY + 0.7, hangarMidZ);
    hangarGroup.add(ceilSlab);

    for (const side of [-1, 1]) {
      const sideWall = new THREE.Mesh(new THREE.BoxGeometry(4.0, this.hangarHeight + 2.4, hangarDepth + 2.0), outerArmorMat);
      sideWall.position.set(side * 28.0, floorY + this.hangarHeight * 0.5, hangarMidZ);
      addInkOutline(sideWall, 1.018);

      // Exterior trim stripe along the ventral hangar pod
      const extStripe = new THREE.Mesh(new THREE.BoxGeometry(0.6, 3.2, hangarDepth - 6), trimArmorMat);
      extStripe.position.set(side * 30.1, floorY + 9.0, hangarMidZ);

      // Interior wall alarm strip running the full 72m depth (flashes red during 20s meltdown!)
      const wallAlarm = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.85, hangarDepth - 4), this.alarmStripMat);
      wallAlarm.position.set(side * 25.85, floorY + 13.2, hangarMidZ);

      // Lower deck illumination dado strip
      const dadoLight = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.45, hangarDepth - 6), this.ceilingGlowMat);
      dadoLight.position.set(side * 25.85, floorY + 2.2, hangarMidZ);

      hangarGroup.add(sideWall, extStripe, wallAlarm, dadoLight);
    }

    // 3. Six Illuminated Overhead Structural Ribs + Alarm Strips
    const legGeo = new THREE.BoxGeometry(1.8, this.hangarHeight, 2.2);
    const crossBeamGeo = new THREE.BoxGeometry(52.0, 1.8, 2.4);
    const ceilPanelGeo = new THREE.BoxGeometry(34.0, 0.35, 1.5);
    const ribAlarmGeo = new THREE.BoxGeometry(8.0, 0.45, 1.6);

    for (let r = 0; r < 6; r++) {
      const rz = rearZ + 7.0 + r * 12.2;
      const crossBeam = new THREE.Mesh(crossBeamGeo, a.darkMetal);
      crossBeam.position.set(0, ceilY - 0.9, rz);
      const lightPanel = new THREE.Mesh(ceilPanelGeo, this.ceilingGlowMat);
      lightPanel.position.set(0, ceilY - 1.82, rz);
      hangarGroup.add(crossBeam, lightPanel);

      for (const side of [-1, 1]) {
        const ribLeg = new THREE.Mesh(legGeo, a.darkMetal);
        ribLeg.position.set(side * 25.1, floorY + this.hangarHeight * 0.5, rz);
        const ribAlarm = new THREE.Mesh(ribAlarmGeo, this.alarmStripMat);
        ribAlarm.position.set(side * 20.5, ceilY - 1.85, rz);
        hangarGroup.add(ribLeg, ribAlarm);
      }
    }

    // 4. Hangar Control Alcove (Elevated Port Bulkhead Observation Booth) & Stacked Cargo Crates
    const controlBooth = new THREE.Mesh(new THREE.BoxGeometry(3.4, 5.2, 14.0), a.darkMetal);
    controlBooth.position.set(-24.3, floorY + 10.5, rearZ + 22.0);
    addInkOutline(controlBooth, 1.03);
    const boothWindow = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.0, 11.2), isEmpire ? a.cyanWindow : a.warmWindow);
    boothWindow.position.set(-22.5, floorY + 10.8, rearZ + 22.0);
    const boothConsole = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.9, 8.0), beaconMat);
    boothConsole.position.set(-23.4, floorY + 9.4, rearZ + 22.0);
    hangarGroup.add(controlBooth, boothWindow, boothConsole);

    const crateBigGeo = new THREE.BoxGeometry(2.6, 2.2, 3.2);
    const crateSmGeo = new THREE.BoxGeometry(1.8, 1.6, 2.0);
    const crateCoords: [number, number, boolean][] = [
      [-23.4, rearZ + 8.0, true],
      [-23.6, rearZ + 12.2, false],
      [23.4, rearZ + 9.0, true],
      [23.5, mouthZ - 10.0, false],
      [-23.4, mouthZ - 9.5, true],
    ];
    for (const [cx, cz, big] of crateCoords) {
      const cm = new THREE.Mesh(
        big ? crateBigGeo : crateSmGeo,
        isEmpire ? a.impSlate : (big ? a.crateOrange : a.crateOlive),
      );
      cm.position.set(cx, floorY + (big ? 1.1 : 0.8), cz);
      addInkOutline(cm, 1.035);
      hangarGroup.add(cm);
    }

    // 5. Glowing Force-Field Containment Rim & Shimmering Magnetic Curtain at Hangar Entrance (z = mouthZ)
    const topRim = new THREE.Mesh(new THREE.BoxGeometry(54.0, 1.35, 1.6), this.fieldRimMat);
    topRim.position.set(0, ceilY - 0.5, mouthZ);
    const botRim = new THREE.Mesh(new THREE.BoxGeometry(54.0, 0.55, 1.6), this.fieldRimMat);
    botRim.position.set(0, floorY + 0.12, mouthZ);
    const leftRim = new THREE.Mesh(new THREE.BoxGeometry(1.4, this.hangarHeight, 1.6), this.fieldRimMat);
    leftRim.position.set(-25.8, floorY + this.hangarHeight * 0.5, mouthZ);
    const rightRim = new THREE.Mesh(new THREE.BoxGeometry(1.4, this.hangarHeight, 1.6), this.fieldRimMat);
    rightRim.position.set(25.8, floorY + this.hangarHeight * 0.5, mouthZ);

    // Entrance top/side red-alert alarm bars visible from outside & inside!
    const mouthAlarmTop = new THREE.Mesh(new THREE.BoxGeometry(46.0, 0.9, 1.9), this.alarmStripMat);
    mouthAlarmTop.position.set(0, ceilY + 0.45, mouthZ + 0.2);

    const curtain = new THREE.Mesh(new THREE.PlaneGeometry(51.2, this.hangarHeight - 0.8), this.fieldCurtainMat);
    curtain.position.set(0, floorY + this.hangarHeight * 0.5, mouthZ);
    curtain.renderOrder = 4;
    hangarGroup.add(topRim, botRim, leftRim, rightRim, mouthAlarmTop, curtain);

    // 6. Rear Hangar Bulkhead Wall (z = rearZ) framing the 11m x 10m Blast Doorway
    const sideWallW = (52.0 - this.doorHalfW * 2) * 0.5; // 20.5m each side
    for (const side of [-1, 1]) {
      const rwPanel = new THREE.Mesh(new THREE.BoxGeometry(sideWallW, this.hangarHeight, 2.2), a.darkMetal);
      rwPanel.position.set(side * (this.doorHalfW + sideWallW * 0.5), floorY + this.hangarHeight * 0.5, rearZ);
      addInkOutline(rwPanel, 1.02);
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(1.4, this.doorHeight + 1.2, 2.8), trimArmorMat);
      jamb.position.set(side * (this.doorHalfW + 0.5), floorY + (this.doorHeight + 1.2) * 0.5, rearZ);
      hangarGroup.add(rwPanel, jamb);
    }
    const headerH = this.hangarHeight - this.doorHeight; // 8.0m above doorway
    const rwHeader = new THREE.Mesh(new THREE.BoxGeometry(this.doorHalfW * 2 + 2.0, headerH, 2.4), a.darkMetal);
    rwHeader.position.set(0, floorY + this.doorHeight + headerH * 0.5, rearZ);
    const doorAlarmHeader = new THREE.Mesh(new THREE.BoxGeometry(12.0, 1.1, 2.9), this.alarmStripMat);
    doorAlarmHeader.position.set(0, floorY + this.doorHeight + 1.5, rearZ);
    hangarGroup.add(rwHeader, doorAlarmHeader);

    // 7. Destructible Heavy Armored Blast Door (hp = 90)
    const doorIntact = new THREE.Group();
    doorIntact.position.set(0, floorY, rearZ);
    for (const side of [-1, 1]) {
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(this.doorHalfW - 0.12, this.doorHeight, 1.5), outerArmorMat);
      leaf.position.set(side * (this.doorHalfW * 0.5), this.doorHeight * 0.5, 0);
      addInkOutline(leaf, 1.03);
      doorIntact.add(leaf);

      // Emissive yellow/amber hazard stripes across both armored door leaves
      for (const hy of [2.0, 5.0, 8.0]) {
        const hBar = new THREE.Mesh(new THREE.BoxGeometry(this.doorHalfW - 0.9, 0.55, 1.66), a.hazardYellow);
        hBar.position.set(side * (this.doorHalfW * 0.5), hy, 0);
        doorIntact.add(hBar);
      }
    }
    const centerLock = new THREE.Mesh(new THREE.BoxGeometry(0.75, this.doorHeight, 1.75), a.darkMetal);
    centerLock.position.set(0, this.doorHeight * 0.5, 0);
    const lockCore = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.4, 1.85), a.amberBeaconMat);
    lockCore.position.set(0, this.doorHeight * 0.5, 0);

    const crackMat = new THREE.MeshBasicMaterial({
      color: 0xff6218,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const crackVeinA = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.34, 1.92), crackMat);
    crackVeinA.position.set(0, 4.8, 0);
    crackVeinA.rotation.z = 0.36;
    const crackVeinB = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.30, 1.92), crackMat);
    crackVeinB.position.set(0.3, 5.6, 0);
    crackVeinB.rotation.z = -0.48;
    doorIntact.add(centerLock, lockCore, crackVeinA, crackVeinB);

    const doorWreck = new THREE.Group();
    doorWreck.position.set(0, floorY, rearZ);
    for (const side of [-1, 1]) {
      const jaggedStub = new THREE.Mesh(new THREE.BoxGeometry(1.3, 4.5, 1.6), a.scorched);
      jaggedStub.position.set(side * (this.doorHalfW - 0.55), 2.2, 0);
      jaggedStub.rotation.z = side * 0.14;
      const moltenEdge = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.8, 1.7), a.moltenMat);
      moltenEdge.position.set(side * (this.doorHalfW - 1.1), 2.1, 0);
      doorWreck.add(jaggedStub, moltenEdge);
    }
    hangarGroup.add(doorIntact, doorWreck);

    this.blastDoor = new HangarBlastDoorTarget(
      this,
      `${this.name} Blast Door`,
      doorIntact,
      doorWreck,
      crackMat,
      (destroyed) => this.handleBlastDoorHit(destroyed),
    );

    // 8. Main Reactor Chamber (~24 m wide x 16 m high x 26 m deep) behind the Blast Door
    const reacFloor = new THREE.Mesh(new THREE.BoxGeometry(28.0, 2.4, reacDepth + 2.0), outerArmorMat);
    reacFloor.position.set(0, floorY - 1.2, reacMidZ);
    const reacDeck = new THREE.Mesh(new THREE.BoxGeometry(24.2, 0.18, reacDepth), a.deckDark);
    reacDeck.position.set(0, floorY - 0.08, reacMidZ);
    const reacCeil = new THREE.Mesh(new THREE.BoxGeometry(28.0, 1.8, reacDepth + 2.0), a.darkMetal);
    reacCeil.position.set(0, floorY + this.reactorHeight + 0.9, reacMidZ);
    const reacBackWall = new THREE.Mesh(new THREE.BoxGeometry(28.0, this.reactorHeight + 2.4, 2.4), outerArmorMat);
    reacBackWall.position.set(0, floorY + this.reactorHeight * 0.5, reacRearZ - 1.0);
    addInkOutline(reacBackWall, 1.02);

    // Glowing floor power conduit leading from doorway straight to the Reactor Core
    const floorConduit = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.1, reacDepth - 3.0), beaconMat);
    floorConduit.position.set(0, floorY + 0.03, reacMidZ);
    hangarGroup.add(reacFloor, reacDeck, reacCeil, reacBackWall, floorConduit);

    for (const side of [-1, 1]) {
      const rWall = new THREE.Mesh(new THREE.BoxGeometry(2.4, this.reactorHeight + 2.4, reacDepth + 2.0), outerArmorMat);
      rWall.position.set(side * (this.reactorHalfW + 1.2), floorY + this.reactorHeight * 0.5, reacMidZ);
      addInkOutline(rWall, 1.02);
      const rAlarm = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.8, reacDepth - 3.0), this.alarmStripMat);
      rAlarm.position.set(side * (this.reactorHalfW - 0.1), floorY + 11.5, reacMidZ);
      hangarGroup.add(rWall, rAlarm);
    }

    // 9. Towering Glowing Capital Reactor Core (hp = 120, spinning plasma rings + humming energy column)
    const coreRoot = new THREE.Group();
    coreRoot.position.set(0, floorY, this.reactorCenterZ);
    hangarGroup.add(coreRoot);

    const basePedestal = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.6, 1.8, 8), a.darkMetal);
    basePedestal.position.y = 0.9;
    addInkOutline(basePedestal, 1.03);
    const topInjector = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 2.6, 2.2, 8), a.darkMetal);
    topInjector.position.y = this.reactorHeight - 1.1;
    addInkOutline(topInjector, 1.03);
    coreRoot.add(basePedestal, topInjector);

    const coreIntact = new THREE.Group();
    const coreColumnMat = new THREE.MeshBasicMaterial({
      color: isEmpire ? 0x46f4ff : 0xffb838,
      transparent: true,
      opacity: 0.84,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const innerBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 13.2, 14), a.whiteCoreMat);
    innerBeam.position.y = 8.0;
    const outerSheath = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.85, 13.2, 16), coreColumnMat);
    outerSheath.position.y = 8.0;
    coreIntact.add(innerBeam, outerSheath);

    const plasmaRings: THREE.Mesh[] = [];
    const ringMat = new THREE.MeshBasicMaterial({
      color: isEmpire ? 0x7ef8ff : 0x58f2ff,
      fog: false,
    });
    const ringRadii = [3.1, 3.7, 3.1];
    const ringHeights = [4.8, 8.0, 11.2];
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(ringRadii[i], 0.24, 8, 28), i === 1 && !isEmpire ? a.amberBeaconMat : ringMat);
      ring.position.y = ringHeights[i];
      ring.rotation.set(0.55 + i * 0.4, i * 0.8, 0.35 * (i - 1));
      coreIntact.add(ring);
      plasmaRings.push(ring);
    }

    const coreWreck = new THREE.Group();
    const lowerStub = new THREE.Mesh(new THREE.DodecahedronGeometry(2.1, 0), a.scorched);
    lowerStub.position.y = 2.0;
    const moltenHeart = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4, 0), a.moltenMat);
    moltenHeart.position.y = 2.4;
    const upperStub = new THREE.Mesh(new THREE.DodecahedronGeometry(1.9, 0), a.scorched);
    upperStub.position.y = this.reactorHeight - 2.3;
    coreWreck.add(lowerStub, moltenHeart, upperStub);
    coreRoot.add(coreIntact, coreWreck);

    this.reactorCore = new HangarReactorCoreTarget(
      this,
      `${this.name} Reactor Core`,
      coreIntact,
      coreWreck,
      plasmaRings,
      coreColumnMat,
      (destroyed) => this.handleReactorCoreHit(destroyed),
    );

    // 10. Borrow shared scene-root Hangar Interior PointLight (zero extra scene lights!)
    this.hangarLight = this.game.borrowPointLight(2);
    this.localToWorld(0, floorY + 13.5, rearZ + 20.0, this.hangarLightWorldPos);
  }

  // --------------------------------------------------------------------------
  // Parked Faction Starfighters inside each Hangar (Boardable HangarShipSpots!)
  // --------------------------------------------------------------------------
  private buildParkedHangarShips() {
    const a = getSharedCapitalAssets();
    const specs: { variant: ShipVariant; lx: number; lz: number; localYaw: number }[] =
      this.faction === 'empire'
        ? [
            { variant: 'tie_interceptor', lx: -17.5, lz: 20.0, localYaw: 0.15 },
            { variant: 'tie_bomber', lx: 17.5, lz: 18.0, localYaw: -0.15 },
          ]
        : [
            { variant: 'starfighter', lx: -17.5, lz: 24.0, localYaw: 0.15 },
            { variant: 'awing', lx: 18.0, lz: 28.0, localYaw: -0.15 },
            { variant: 'arc170', lx: 17.0, lz: 1.0, localYaw: -0.10 },
          ];

    for (let i = 0; i < specs.length; i++) {
      const sp = specs[i];
      const fotgParked = buildFotgFighterMesh(sp.variant, true);
      const built =
        fotgParked ??
        (sp.variant === 'tie_interceptor'
          ? buildTieInterceptorMesh({ eliteStripe: this.variantIdx === 1 })
          : sp.variant === 'tie_bomber'
            ? buildTieBomberMesh()
            : sp.variant === 'awing'
              ? buildAWingMesh()
              : sp.variant === 'arc170'
                ? buildArc170Mesh()
                : buildXWingMesh());

      // Configure parked landed visual state (landing gear extended, plumes off, S-foils closed flat)
      built.model.traverse((c) => {
        if (c.name === 'gear') c.visible = true;
      });
      for (const p of built.plumes) p.visible = false;
      for (const f of built.muzzleFlashes) f.visible = false;
      for (const e of built.engines) {
        const em = e.material as THREE.MeshBasicMaterial | undefined;
        if (em?.color) em.color.setHex(0x2d3f52);
      }
      if (built.foilPivots) {
        for (const fp of built.foilPivots) {
          const ax = fp.axis ?? 'z';
          fp.group.rotation[ax] = fp.closedAngle;
        }
      }

      const bounds = computeParkedShipBounds(built.model);
      const ly = this.hangarFloorLocalY + Math.max(0.4, 0.04 - bounds.minY);
      const holder = new THREE.Group();
      holder.position.set(sp.lx, ly, sp.lz);
      holder.rotation.y = sp.localYaw;
      holder.add(built.model);
      this.rootGroup.add(holder);

      // Subtle painted landing pad circle under each parked starfighter
      const padRing = new THREE.Mesh(
        new THREE.RingGeometry(4.4, 5.0, 24).rotateX(-Math.PI / 2),
        this.faction === 'empire' ? a.cyanBeaconMat : a.amberBeaconMat,
      );
      padRing.position.set(sp.lx, this.hangarFloorLocalY + 0.05, sp.lz);
      this.rootGroup.add(padRing);

      const worldPos = this.localToWorld(sp.lx, ly, sp.lz, new THREE.Vector3());
      const spot: HangarShipSpot = {
        id: `${this.id}_pad_${i + 1}`,
        hangarId: this.id,
        pos: worldPos,
        yaw: this.yaw + sp.localYaw,
        variant: sp.variant,
        faction: this.faction,
        mesh: holder,
        taken: false,
      };

      this.spotLocalCoords.push({ x: sp.lx, y: ly, z: sp.lz, localYaw: sp.localYaw });
      this.hangarSpots.push(spot);
      this.sector.hangarPads.push(spot);
    }
  }

  // --------------------------------------------------------------------------
  // Hull Debris Chunk Builders for Catastrophic Breakup
  // --------------------------------------------------------------------------
  private buildStarDestroyerDebris() {
    const a = getSharedCapitalAssets();
    const hullMat = this.variantIdx === 1 ? a.impHullMid : a.impHullLight;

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
      { offset: [-19, 58, -110], outDir: [-0.65, 0.68, -0.32], size: [24, 10, 15], mat: hullMat, subSize: [14, 4, 12], subMat: a.impSlate, speed: 58, spread: 12 },
      { offset: [19, 55, -110], outDir: [0.66, 0.65, -0.28], size: [24, 13, 15], mat: hullMat, subSize: [10, 14, 11], subMat: a.impSlate, speed: 56, spread: 12 },
      { offset: [-42, 1, -180], outDir: [-0.48, 0.16, -0.86], size: [22, 18, 22], mat: a.impSlate, subSize: [16, 12, 10], subMat: a.scorched, isEngine: true, speed: 52, spread: 14 },
      { offset: [0, 1, -182], outDir: [0.05, -0.22, -0.97], size: [24, 18, 22], mat: a.impSlate, subSize: [18, 12, 10], subMat: a.scorched, isEngine: true, speed: 48, spread: 14 },
      { offset: [42, 1, -180], outDir: [0.48, 0.18, -0.85], size: [22, 18, 22], mat: a.impSlate, subSize: [16, 12, 10], subMat: a.scorched, isEngine: true, speed: 53, spread: 14 },
      { offset: [0, -14, -92], outDir: [0.12, -0.94, -0.25], size: [28, 14, 28], mat: a.impHullMid, subSize: [18, 8, 18], subMat: a.scorched, speed: 46, spread: 15 },
      { offset: [0, 3, 150], outDir: [0.04, 0.15, 0.98], size: [22, 8, 46], mat: hullMat, subSize: [12, 5, 32], subMat: a.scorched, speed: 64, spread: 14 },
      { offset: [-26, 5, 96], outDir: [-0.76, 0.25, 0.58], size: [30, 7.5, 44], mat: hullMat, subSize: [8, 6, 36], subMat: a.scorched, speed: 55, spread: 15 },
      { offset: [26, 5, 96], outDir: [0.76, 0.22, 0.58], size: [30, 7.5, 44], mat: hullMat, subSize: [8, 6, 36], subMat: a.scorched, speed: 54, spread: 15 },
      { offset: [-56, 4, 18], outDir: [-0.90, 0.20, 0.18], size: [36, 9, 50], mat: hullMat, subSize: [10, 6, 44], subMat: a.impSlate, speed: 50, spread: 17 },
      { offset: [56, 4, 18], outDir: [0.90, 0.24, 0.18], size: [36, 9, 50], mat: hullMat, subSize: [10, 6, 44], subMat: a.impSlate, speed: 51, spread: 17 },
      { offset: [0, -18, 22], outDir: [-0.15, -0.88, 0.42], size: [38, 9, 44], mat: a.scorched, subSize: [24, 5, 30], subMat: a.impSlate, speed: 44, spread: 15 },
      { offset: [-28, 18, -72], outDir: [-0.62, 0.72, -0.22], size: [30, 10, 46], mat: a.impHullMid, subSize: [18, 6, 32], subMat: a.scorched, speed: 49, spread: 15 },
      { offset: [28, 18, -72], outDir: [0.62, 0.70, -0.20], size: [30, 10, 46], mat: a.impHullMid, subSize: [18, 6, 32], subMat: a.scorched, speed: 48, spread: 15 },
      { offset: [0, 26, -88], outDir: [0.08, 0.92, -0.32], size: [28, 10, 40], mat: hullMat, subSize: [16, 6, 28], subMat: a.impSlate, speed: 54, spread: 14 },
      { offset: [-78, 5, -118], outDir: [-0.84, -0.18, -0.50], size: [40, 11, 48], mat: hullMat, subSize: [22, 7, 34], subMat: a.scorched, speed: 45, spread: 18 },
      { offset: [78, 5, -118], outDir: [0.84, -0.15, -0.50], size: [40, 11, 48], mat: hullMat, subSize: [22, 7, 34], subMat: a.scorched, speed: 46, spread: 18 },
      { offset: [0, 13, 14], outDir: [-0.08, 0.86, 0.48], size: [16, 8, 56], mat: a.impHullMid, subSize: [10, 5, 44], subMat: a.scorched, speed: 57, spread: 15 },
    ];

    this.populateDebrisChunks(plateSpecs);
  }

  private buildAllianceCruiserDebris() {
    const a = getSharedCapitalAssets();
    const accent = this.variantIdx === 1 ? a.allCobalt : a.allCrimson;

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
      { offset: [0, 4, 96], outDir: [0.06, 0.22, 0.97], size: [20, 10, 42], mat: accent, subSize: [14, 6, 28], subMat: a.allCream, speed: 56, spread: 12 },
      { offset: [-22, 5, 52], outDir: [-0.78, 0.28, 0.55], size: [24, 9, 38], mat: a.allCream, subSize: [12, 5, 28], subMat: accent, speed: 50, spread: 13 },
      { offset: [22, 5, 52], outDir: [0.78, 0.25, 0.55], size: [24, 9, 38], mat: a.allCream, subSize: [12, 5, 28], subMat: accent, speed: 51, spread: 13 },
      { offset: [-35, 3, -6], outDir: [-0.92, 0.22, 0.12], size: [14, 9, 48], mat: a.allSlate, subSize: [10, 4, 36], subMat: accent, speed: 48, spread: 13 },
      { offset: [35, 3, -6], outDir: [0.92, 0.20, 0.12], size: [14, 9, 48], mat: a.allSlate, subSize: [10, 4, 36], subMat: accent, speed: 49, spread: 13 },
      { offset: [0, 13, 8], outDir: [0.04, 0.92, 0.32], size: [16, 7, 52], mat: accent, subSize: [12, 4, 38], subMat: a.scorched, speed: 53, spread: 13 },
      { offset: [0, 28, -62], outDir: [0.15, 0.90, -0.35], size: [24, 8, 14], mat: a.allCream, subSize: [14, 6, 10], subMat: a.allSlate, speed: 55, spread: 10 },
      { offset: [-26, -12, 16], outDir: [-0.84, -0.45, 0.26], size: [12, 16, 42], mat: a.allSlate, subSize: [8, 10, 30], subMat: a.scorched, speed: 44, spread: 13 },
      { offset: [26, -12, 16], outDir: [0.84, -0.42, 0.26], size: [12, 16, 42], mat: a.allSlate, subSize: [8, 10, 30], subMat: a.scorched, speed: 45, spread: 13 },
      { offset: [0, -21, 18], outDir: [-0.10, -0.92, 0.36], size: [36, 6, 44], mat: a.scorched, subSize: [24, 4, 32], subMat: a.allSlate, speed: 42, spread: 14 },
      { offset: [-14, 2, -110], outDir: [-0.42, 0.18, -0.89], size: [18, 16, 22], mat: a.allSlate, subSize: [12, 10, 12], subMat: a.scorched, isEngine: true, speed: 47, spread: 12 },
      { offset: [14, 2, -110], outDir: [0.42, 0.16, -0.89], size: [18, 16, 22], mat: a.allSlate, subSize: [12, 10, 12], subMat: a.scorched, isEngine: true, speed: 48, spread: 12 },
    ];

    this.populateDebrisChunks(plateSpecs);
  }

  private populateDebrisChunks(
    plateSpecs: {
      offset: [number, number, number];
      outDir: [number, number, number];
      size: [number, number, number];
      mat: THREE.Material;
      subSize: [number, number, number];
      subMat: THREE.Material;
      isEngine?: boolean;
      speed: number;
      spread: number;
    }[],
  ) {
    const a = getSharedCapitalAssets();
    for (const s of plateSpecs) {
      const g = new THREE.Group();
      const mainMesh = s.isEngine
        ? new THREE.Mesh(new THREE.CylinderGeometry(9.5, 11.5, 18, 14).rotateX(Math.PI / 2), s.mat)
        : new THREE.Mesh(new THREE.BoxGeometry(s.size[0], s.size[1], s.size[2]), s.mat);
      addInkOutline(mainMesh, 1.028);

      const girder = new THREE.Mesh(new THREE.BoxGeometry(s.subSize[0], s.subSize[1], s.subSize[2]), s.subMat);
      girder.position.set(1.5, -1.8, -1.5);
      girder.rotation.set(0.08, -0.12, 0.06);

      const moltenEdge = new THREE.Mesh(
        new THREE.BoxGeometry(s.size[0] * 0.76, Math.max(1.6, s.size[1] * 0.3), Math.max(2.2, s.size[2] * 0.2)),
        a.moltenMat,
      );
      moltenEdge.position.set(0, -s.size[1] * 0.28, -s.size[2] * 0.36);

      g.add(mainMesh, girder, moltenEdge);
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
        maxLife: 4.5,
        active: false,
      });
    }
  }

  // --------------------------------------------------------------------------
  // Hangar Interior & Outer Hull Spatial Queries
  // --------------------------------------------------------------------------
  /** True if a world position is inside this alive capital ship's hangar bay, landing apron, or reactor chamber. */
  isWorldPointInsideHangar(pos: THREE.Vector3, extraMargin = 0): boolean {
    if (!this.alive) return false;
    const floorY = this.homePos.y + this.hangarFloorLocalY;
    const ceilY = floorY + this.hangarHeight;
    if (pos.y < floorY - 3.5 - extraMargin || pos.y > ceilY + 4.5 + extraMargin) return false;

    const dx = pos.x - this.homePos.x;
    const dz = pos.z - this.homePos.z;
    const lx = dx * this.cosYaw - dz * this.sinYaw;
    const lz = dx * this.sinYaw + dz * this.cosYaw;

    const inMainBay =
      Math.abs(lx) <= this.hangarHalfW + 1.0 + extraMargin &&
      lz >= this.hangarRearZ - 1.5 - extraMargin &&
      lz <= this.hangarMouthZ + 10.0 + extraMargin;
    if (inMainBay) return true;

    const inReactor =
      Math.abs(lx) <= this.reactorHalfW + 1.0 + extraMargin &&
      lz >= this.reactorRearZ - 1.0 - extraMargin &&
      lz <= this.hangarRearZ + 1.0 + extraMargin;
    return inReactor;
  }

  /** Returns exact world Y of the hangar floor deck if (x, z, fromY) is inside this alive ship's hangar/reactor! */
  hangarFloorAt(x: number, z: number, fromY: number): number | null {
    if (!this.alive) return null;
    const floorY = this.homePos.y + this.hangarFloorLocalY;
    const ceilY = floorY + this.hangarHeight;
    if (fromY < floorY - 4.0 || fromY > ceilY + 6.0) return null;

    const dx = x - this.homePos.x;
    const dz = z - this.homePos.z;
    const lx = dx * this.cosYaw - dz * this.sinYaw;
    const lz = dx * this.sinYaw + dz * this.cosYaw;

    const inMainBay =
      Math.abs(lx) <= this.hangarHalfW + 0.8 &&
      lz >= this.hangarRearZ - 1.2 &&
      lz <= this.hangarMouthZ + 10.5;
    const inReactor =
      Math.abs(lx) <= this.reactorHalfW + 0.8 &&
      lz >= this.reactorRearZ - 0.8 &&
      lz <= this.hangarRearZ + 1.2;

    return inMainBay || inReactor ? floorY : null;
  }

  /** Keeps the on-foot player cleanly inside the hangar walls and blocked by the Blast Door until destroyed! */
  hangarPushOut(p: THREE.Vector3, r: number, _ht: number): boolean {
    if (!this.alive) return false;
    const floorY = this.homePos.y + this.hangarFloorLocalY;
    const ceilY = floorY + this.hangarHeight;
    if (p.y < floorY - 3.5 || p.y > ceilY + 3.5) return false;

    const dx = p.x - this.homePos.x;
    const dz = p.z - this.homePos.z;
    let lx = dx * this.cosYaw - dz * this.sinYaw;
    let lz = dx * this.sinYaw + dz * this.cosYaw;

    // Only constrain players actually inside the hangar / reactor footprint
    if (Math.abs(lx) > this.hangarHalfW + 5.0 || lz < this.reactorRearZ - 5.0 || lz > this.hangarMouthZ + 8.0) {
      return false;
    }

    let pushed = false;
    const rearZ = this.hangarRearZ;
    const doorOpen = !this.blastDoor.alive;
    const doorClearW = this.doorHalfW - 0.35;

    if (lz >= rearZ - 0.25) {
      // 1. Inside Main Hangar Bay: Left & Right Side Bulkhead Walls
      const maxX = this.hangarHalfW - 0.7 - r;
      if (lx > maxX) {
        lx = maxX;
        pushed = true;
      } else if (lx < -maxX) {
        lx = -maxX;
        pushed = true;
      }

      // Magnetic containment shield rim prevents on-foot player from walking off into the 1,080m void
      const maxMouthZ = this.hangarMouthZ + 1.2 - r;
      if (lz > maxMouthZ) {
        lz = maxMouthZ;
        pushed = true;
      }

      // Rear Bulkhead Wall + Blast Door collision
      if (!doorOpen || Math.abs(lx) > doorClearW - r) {
        const wallZ = rearZ + (doorOpen ? 1.1 : 0.85) + r;
        if (lz < wallZ) {
          // If door is open and player clips the doorway corner, slide smoothly inward toward the opening
          if (doorOpen && Math.abs(lx) < doorClearW + 0.85) {
            const penZ = wallZ - lz;
            const targetX = Math.sign(lx) * (doorClearW - r);
            const penX = Math.abs(lx - targetX);
            if (penX < penZ) {
              lx = targetX;
            } else {
              lz = wallZ;
            }
          } else {
            lz = wallZ;
          }
          pushed = true;
        }
      }
    } else {
      // 2. Inside Main Reactor Chamber (behind Blast Door)
      if (!doorOpen) {
        lz = rearZ + 0.85 + r;
        pushed = true;
      } else {
        // If still within the doorway tunnel (rearZ - 1.1 .. rearZ), constrain X to doorway width
        if (lz > rearZ - 1.1 - r && Math.abs(lx) > doorClearW - r) {
          const penX = Math.abs(lx) - (doorClearW - r);
          const penZ = lz - (rearZ - 1.1 - r);
          if (penX < penZ) {
            lx = Math.sign(lx) * (doorClearW - r);
          } else {
            lz = rearZ - 1.1 - r;
          }
          pushed = true;
        }

        // Reactor Chamber Side & Back Walls
        const maxRX = this.reactorHalfW - 0.35 - r;
        if (lx > maxRX) {
          lx = maxRX;
          pushed = true;
        } else if (lx < -maxRX) {
          lx = -maxRX;
          pushed = true;
        }

        const minRZ = this.reactorRearZ + 0.4 + r;
        if (lz < minRZ) {
          lz = minRZ;
          pushed = true;
        }

        // Central Reactor Core Pedestal Column push-out
        const coreR = (this.reactorCore.destroyed ? 1.8 : 2.65) + r;
        const cdz = lz - this.reactorCenterZ;
        const cDist = Math.hypot(lx, cdz);
        if (cDist < coreR) {
          if (cDist > 1e-4) {
            const s = coreR / cDist;
            lx *= s;
            lz = this.reactorCenterZ + cdz * s;
          } else {
            lz = this.reactorCenterZ + coreR;
          }
          pushed = true;
        }
      }
    }

    if (pushed) {
      p.x = this.homePos.x + lx * this.cosYaw + lz * this.sinYaw;
      p.z = this.homePos.z - lx * this.sinYaw + lz * this.cosYaw;
    }
    return pushed;
  }

  /**
   * Outer hull collision test with the Open Hangar Bay entrance & interior volume carved out
   * so starfighters fly straight into the hangar bay without colliding with the outer hull!
   */
  containsHullPoint(pos: THREE.Vector3, radius = 3.5, outNormal?: THREE.Vector3): boolean {
    if (!this.rootGroup.visible || this.coreDetonated) return false;
    const boundR = this.kind === 'star_destroyer' ? 235 + radius : 165 + radius;
    if (pos.distanceToSquared(this.rootGroup.position) > boundR * boundR) return false;

    const loc = this.worldToLocal(pos, _colLocal);

    // CARVE OUT Open Hangar Bay interior & straight-ahead approach corridor!
    const inHangarCarveout =
      this.alive &&
      Math.abs(loc.x) < this.hangarHalfW - 1.5 &&
      loc.y > this.hangarFloorLocalY - 1.6 &&
      loc.y < this.hangarFloorLocalY + this.hangarHeight - 1.2 &&
      loc.z > this.hangarRearZ + 2.2 &&
      loc.z < this.hangarMouthZ + 85.0;
    if (inHangarCarveout) return false;

    // Also carve out Reactor Chamber air for bolts/projectiles when the Blast Door is breached
    const inOpenReactorAir =
      this.alive &&
      !this.blastDoor.alive &&
      radius <= 1.6 &&
      Math.abs(loc.x) < this.reactorHalfW - 0.8 &&
      loc.y > this.hangarFloorLocalY + 0.2 &&
      loc.y < this.hangarFloorLocalY + this.reactorHeight - 0.6 &&
      loc.z > this.reactorRearZ + 0.8 &&
      loc.z <= this.hangarRearZ + 2.5;
    if (inOpenReactorAir) return false;

    // Ventral Hangar & Reactor Exterior Armor Casing (walls, roof/floor exterior & aft wall)
    if (
      Math.abs(loc.x) <= 30.5 + radius &&
      loc.y >= this.hangarFloorLocalY - 2.6 - radius &&
      loc.y <= this.hangarFloorLocalY + this.hangarHeight + 1.0 &&
      loc.z >= this.reactorRearZ - 2.5 - radius &&
      loc.z <= this.hangarMouthZ + radius
    ) {
      if (outNormal) {
        this.localDirToWorld(Math.sign(loc.x) * 0.7, loc.y < this.hangarFloorLocalY ? -1 : 0.2, -0.3, outNormal).normalize();
      }
      return true;
    }

    if (this.kind === 'star_destroyer') {
      if (Math.abs(loc.x) <= 125 + radius && Math.abs(loc.y) <= 85 + radius && loc.z >= -196 - radius && loc.z <= 192 + radius) {
        // Main triangular wedge (bottom clamped at y = -5.4 above the hangar ceiling!)
        if (loc.z >= -184 - radius && loc.z <= 185 + radius) {
          const u = clamp((loc.z + 175) / 360, 0, 1);
          const halfW =
            loc.z < -135
              ? lerp(84, 110, clamp((loc.z + 175) / 40, 0, 1))
              : lerp(110, 2, clamp((loc.z + 135) / 320, 0, 1));
          if (Math.abs(loc.x) <= halfW + radius) {
            const latFrac = clamp(Math.abs(loc.x) / Math.max(4, halfW), 0, 1);
            const topY = Math.max(2.0, 14.5 * lerp(1.05, 0.14, Math.pow(u, 0.92)) * (1.0 - 0.55 * latFrac));
            const botY = -5.4;
            if (loc.y >= botY - radius && loc.y <= topY + radius) {
              if (outNormal) this.localDirToWorld(Math.sign(loc.x) * 0.25, loc.y >= 4 ? 1 : -1, 0.1, outNormal).normalize();
              return true;
            }
          }
        }
        // Aft ventral reactor dome (at z = -96)
        const rdx = loc.x;
        const rdy = loc.y + 11.5;
        const rdz = loc.z + 96;
        if (rdx * rdx + rdy * rdy + rdz * rdz <= (20.5 + radius) * (20.5 + radius)) {
          if (outNormal) this.localDirToWorld(rdx, rdy, rdz, outNormal).normalize();
          return true;
        }
        // Stepped dorsal command terraces
        if (loc.z >= -146 - radius && loc.z <= 38 + radius && loc.y >= 11 && loc.y <= 30 + radius) {
          const terrW = lerp(46, 14, clamp((loc.z + 146) / 184, 0, 1));
          if (Math.abs(loc.x) <= terrW + radius) {
            if (outNormal) this.localDirToWorld(Math.sign(loc.x) * 0.4, 1, 0.2, outNormal).normalize();
            return true;
          }
        }
        // Tall bridge neck
        if (Math.abs(loc.x) <= 9.5 + radius && loc.y >= 28 && loc.y <= 53 && loc.z >= -121 - radius && loc.z <= -103 + radius) {
          if (outNormal) this.localDirToWorld(Math.sign(loc.x) || 1, 0.2, 0.4, outNormal).normalize();
          return true;
        }
        // Wide horizontal hammerhead bridge tower
        if (Math.abs(loc.x) <= 29 + radius && loc.y >= 51 - radius && loc.y <= 64.5 + radius && loc.z >= -119 - radius && loc.z <= -101 + radius) {
          if (outNormal) this.localDirToWorld(0, loc.y >= 58 ? 1 : -0.5, 0.6, outNormal).normalize();
          return true;
        }
      }
    } else {
      // Alliance Capital Cruiser upper spearhead hull (y = -3.9 .. +14.5, z = -118 .. +126)
      if (loc.z >= -120 - radius && loc.z <= 126 + radius) {
        const t = clamp((loc.z + 42) / 168, 0, 1);
        const hw = lerp(37, 7.5, t);
        const topY = lerp(14.0, 6.2, t);
        if (Math.abs(loc.x) <= hw + radius && loc.y >= -3.9 - radius && loc.y <= topY + radius) {
          if (outNormal) this.localDirToWorld(Math.sign(loc.x) * 0.45, loc.y >= 4 ? 1 : -1, 0.15, outNormal).normalize();
          return true;
        }
      }
      // Aft engineering keel behind reactor room
      if (Math.abs(loc.x) <= 23 + radius && loc.y >= -24 - radius && loc.y <= -3.5 && loc.z >= -110 - radius && loc.z <= -46 + radius) {
        if (outNormal) this.localDirToWorld(Math.sign(loc.x) * 0.5, -0.7, -0.3, outNormal).normalize();
        return true;
      }
      // Dorsal command spire(s)
      if (Math.abs(loc.x) <= 20 + radius && loc.y >= 13 && loc.y <= 34 + radius && loc.z >= -72 - radius && loc.z <= -54 + radius) {
        if (outNormal) this.localDirToWorld(0, 1, 0.15, outNormal).normalize();
        return true;
      }
    }

    return false;
  }

  // --------------------------------------------------------------------------
  // Melee / Force / Projectile Hangar Destructibles Hit Detection
  // --------------------------------------------------------------------------
  hitSegment(
    aWorld: THREE.Vector3,
    bWorld: THREE.Vector3,
    damage: number,
    pad = 0.85,
  ): { hit: boolean; point: THREE.Vector3; label: string; destroyed: boolean } | null {
    if (!this.alive) return null;
    if (aWorld.distanceToSquared(this.homePos) > 220 * 220) return null;

    const la = this.worldToLocal(aWorld, _hangarLocalA);
    const lb = this.worldToLocal(bWorld, _hangarLocalB);

    // 1. Heavy Armored Blast Door at rear hangar wall
    if (this.blastDoor.alive) {
      if (
        segIntersectsLocalAABB(
          la,
          lb,
          -this.doorHalfW,
          this.doorHalfW,
          this.hangarFloorLocalY,
          this.hangarFloorLocalY + this.doorHeight,
          this.hangarRearZ - 1.0,
          this.hangarRearZ + 1.0,
          pad,
          _hangarHitPt,
        )
      ) {
        const worldHit = this.localToWorld(_hangarHitPt.x, _hangarHitPt.y, _hangarHitPt.z, new THREE.Vector3());
        this.blastDoor.damage(damage);
        if (this.sector.group.visible) {
          this.game.fx.burst(worldHit, 0xffa838, 16, 10, { life: 0.35, gravity: 0 });
        }
        return {
          hit: true,
          point: worldHit,
          label: this.blastDoor.name,
          destroyed: !this.blastDoor.alive,
        };
      }
    }

    // 2. Exposed Capital Reactor Core inside the Main Reactor Chamber
    if (!this.blastDoor.alive && !this.reactorCore.destroyed) {
      if (
        segIntersectsLocalAABB(
          la,
          lb,
          -3.4,
          3.4,
          this.hangarFloorLocalY + 0.2,
          this.hangarFloorLocalY + 15.2,
          this.reactorCenterZ - 3.4,
          this.reactorCenterZ + 3.4,
          pad,
          _hangarHitPt,
        )
      ) {
        const worldHit = this.localToWorld(_hangarHitPt.x, _hangarHitPt.y, _hangarHitPt.z, new THREE.Vector3());
        this.reactorCore.damage(damage);
        if (this.sector.group.visible) {
          this.game.fx.burst(worldHit, 0x5ef4ff, 20, 12, { life: 0.38, gravity: 0 });
        }
        return {
          hit: true,
          point: worldHit,
          label: this.reactorCore.name,
          destroyed: this.reactorCore.destroyed,
        };
      }
    }

    return null;
  }

  hitRadius(centerWorld: THREE.Vector3, radius: number, damage: number): number {
    if (!this.alive) return 0;
    if (centerWorld.distanceToSquared(this.homePos) > (220 + radius) * (220 + radius)) return 0;

    const lc = this.worldToLocal(centerWorld, _hangarLocalA);
    let hits = 0;

    if (this.blastDoor.alive) {
      const qx = clamp(lc.x, -this.doorHalfW, this.doorHalfW);
      const qy = clamp(lc.y, this.hangarFloorLocalY, this.hangarFloorLocalY + this.doorHeight);
      const qz = clamp(lc.z, this.hangarRearZ - 0.9, this.hangarRearZ + 0.9);
      const dSq = (lc.x - qx) ** 2 + (lc.y - qy) ** 2 + (lc.z - qz) ** 2;
      if (dSq <= radius * radius) {
        this.blastDoor.damage(damage);
        hits++;
      }
    } else if (!this.reactorCore.destroyed) {
      const qy = clamp(lc.y, this.hangarFloorLocalY + 0.5, this.hangarFloorLocalY + 15.0);
      const dHoriz = Math.max(0, Math.hypot(lc.x, lc.z - this.reactorCenterZ) - 3.2);
      const dy = lc.y - qy;
      if (dHoriz * dHoriz + dy * dy <= radius * radius) {
        this.reactorCore.damage(damage);
        hits++;
      }
    }

    return hits;
  }

  isOriginInHangarApproach(originWorld: THREE.Vector3): boolean {
    if (!this.alive) return false;
    const loc = this.worldToLocal(originWorld, _hangarLocalA);
    return (
      Math.abs(loc.x) <= 38 &&
      loc.y >= this.hangarFloorLocalY - 12 &&
      loc.y <= this.hangarFloorLocalY + this.hangarHeight + 12 &&
      loc.z >= this.reactorRearZ - 6 &&
      loc.z <= this.hangarMouthZ + 125
    );
  }

  // --------------------------------------------------------------------------
  // Damage, 20-Second Red-Alert Reactor Meltdown & Multi-Stage Explosion
  // --------------------------------------------------------------------------
  private handleBlastDoorHit(destroyed: boolean) {
    this.blastDoor.syncWorldPos();
    if (!destroyed) {
      if (this.sector.group.visible) {
        this.game.fx.flash(this.blastDoor.pos, 0xff9a36, 5.5, 0.16);
        this.game.fx.burst(this.blastDoor.pos, 0xffc248, 22, 14, { life: 0.36, gravity: 0, drag: 1.5 });
      }
      this.game.input.rumble(85, 0.32, 0.38);
      return;
    }

    // Blast Door breached -> expose Main Reactor Core!
    this.reactorCore.expose();

    if (this.sector.group.visible) {
      this.game.fx.explosion(this.blastDoor.pos, 2.6);
      this.game.fx.flash(this.blastDoor.pos, 0xffd078, 18, 0.42);
      this.game.fx.burst(this.blastDoor.pos, 0xff9428, 65, 24, { life: 0.85, gravity: 0, drag: 1.2 });
      this.game.audio.explosion();
      this.game.cam.shake(0.42);
    }
    this.game.input.rumble(260, 0.78, 0.9);
    this.game.hud.toast(`Blast Door breached - destroy ${this.name}'s Reactor Core!`, '#ffd84f');
    this.game.research.log('hangar_blast_door_destroyed', { shipId: this.id, shipName: this.name });
  }

  private handleReactorCoreHit(destroyed: boolean) {
    this.reactorCore.syncWorldPos();
    if (!destroyed) {
      if (this.sector.group.visible) {
        this.game.fx.flash(this.reactorCore.pos, 0x62f6ff, 6.8, 0.18);
        this.game.fx.burst(this.reactorCore.pos, 0x58f2ff, 26, 16, { life: 0.4, gravity: 0, drag: 1.4 });
      }
      this.game.input.rumble(95, 0.38, 0.45);
      return;
    }

    // Reactor Core hits 0 HP -> explode core & start 20.0-second Red-Alert Meltdown!
    this.meltdownT = 20.0;
    this.meltdownSparkCD = 0.15;

    if (this.sector.group.visible) {
      this.game.fx.explosion(this.reactorCore.pos, 3.8);
      this.game.fx.flash(this.reactorCore.pos, 0xffffff, 28, 0.55);
      this.game.fx.burst(this.reactorCore.pos, 0x52f4ff, 95, 32, { life: 1.15, gravity: 0, drag: 1.0 });
      this.game.fx.burst(this.reactorCore.pos, 0xff8824, 80, 28, { life: 1.25, gravity: 0, drag: 0.95 });
      this.game.audio.explosion();
      this.game.cam.shake(0.75);
    }
    this.game.input.rumble(480, 0.95, 1.0);
    this.game.hud.toast(
      `ALERT: ${this.name.toUpperCase()} REACTOR DESTROYED - EVACUATE HANGAR IN 20 SECONDS!`,
      '#ff4848',
    );
    this.game.research.log('capital_reactor_destroyed', { shipId: this.id, shipName: this.name });
  }

  countAliveShieldDomes(): number {
    let domes = 0;
    for (let i = 0; i < this.subsystems.length; i++) {
      if (this.subsystems[i].alive && this.subsystems[i].kind === 'shield_dome') domes++;
    }
    return domes;
  }

  areShieldsUp(): boolean {
    return this.alive && this.kind === 'star_destroyer' && this.countAliveShieldDomes() > 0;
  }

  private handleSubsystemHit(sub: CapitalSubsystem, destroyed: boolean) {
    if (!this.alive) return;
    sub.syncWorldPos();
    if (!destroyed) {
      if (this.sector.group.visible) {
        this.game.fx.burst(sub.pos, sub.kind === 'shield_dome' ? 0x62f0ff : 0x70ff88, 16, 12, {
          life: 0.35,
          gravity: 0,
        });
      }
      return;
    }

    this.sector.kills++;
    const isDome = sub.kind === 'shield_dome';
    if (this.sector.group.visible) {
      this.game.fx.explosion(sub.pos, isDome ? 3.9 : 2.7);
      this.game.fx.flash(sub.pos, isDome ? 0x58f0ff : 0x60ff80, isDome ? 20 : 12, 0.44);
      this.game.fx.burst(sub.pos, isDome ? 0x58f0ff : 0xffb858, isDome ? 90 : 58, 30, {
        life: 1.15,
        gravity: 0,
        drag: 1.05,
      });
      this.game.audio.explosion();
      if (this.sector.inSpace) {
        this.game.cam.shake(isDome ? 0.55 : 0.36);
      }
    }
    this.game.input.rumble(280, 0.85, 0.96);

    const bonusHullDmg = isDome ? 150 : 65;
    this.hull = Math.max(0, this.hull - bonusHullDmg);

    const remaining = this.subsystems.filter((s) => s.alive).length;
    this.game.research.log('capital_subsystem_destroyed', {
      shipId: this.id,
      kind: sub.kind,
      remaining,
      sdHull: Math.round(this.hull),
    });

    if (this.hull <= 0) {
      this.triggerDestruction(false);
      return;
    }

    if (isDome) {
      const domesAlive = this.countAliveShieldDomes();
      if (domesAlive === 0) {
        if (this.sector.group.visible) {
          this.localToWorld(0, 58, -108, _v1);
          this.game.fx.flash(_v1, 0x58f6ff, 42, 0.65);
          this.shockwave.triggerHyperspace(_v1, this.yaw, 120, 0.52);
        }
        this.game.hud.toast(`${this.name} shields DOWN - attack the hull & bridge!`, '#6ff4ff');
      } else {
        this.game.hud.toast(`${this.name} Shield Dome Destroyed! (1 dome left)`, '#6ff4ff');
      }
    } else {
      const turretsLeft = this.subsystems.filter((s) => s.alive && s.kind === 'turbolaser').length;
      this.game.hud.toast(`${this.name} Turbolaser Destroyed! (${turretsLeft}/6 left)`, '#ffd268');
    }
  }

  damageHull(rawDamage: number, hitPos: THREE.Vector3, isHeavyHit: boolean, hitNormal?: THREE.Vector3) {
    if (!this.alive) return;

    const shieldsUp = this.areShieldsUp();
    const effectiveDmg = shieldsUp ? rawDamage * 0.45 : rawDamage;
    this.hull = Math.max(0, this.hull - effectiveDmg);

    if (this.sector.group.visible) {
      if (shieldsUp) {
        if (hitNormal) {
          this.sector.spawnShieldRipple(hitPos, hitNormal, isHeavyHit ? 28 : 13.5, isHeavyHit ? 0.42 : 0.30);
        }
        this.game.fx.flash(hitPos, 0x4cf4ff, isHeavyHit ? 14.5 : 5.4, isHeavyHit ? 0.34 : 0.18);
        this.game.fx.burst(hitPos, 0x64f6ff, isHeavyHit ? 42 : 15, isHeavyHit ? 22 : 12, {
          life: 0.34,
          gravity: 0,
          drag: 1.8,
        });
        if (isHeavyHit) this.game.audio.explosion();
      } else {
        this.laserBlastCount++;
        if (isHeavyHit) {
          this.game.fx.explosion(hitPos, 2.65);
          this.game.fx.flash(hitPos, 0xff561c, 15.5, 0.38);
          this.game.fx.burst(hitPos, 0xff6e22, 60, 28, { life: 0.88, gravity: 0, drag: 1.05 });
          this.game.audio.explosion();
          if (this.sector.inSpace) this.game.cam.shake(0.35);
        } else {
          this.game.fx.flash(hitPos, 0xff521a, 5.6, 0.22);
          this.game.fx.burst(hitPos, 0xff6820, 22, 16, { life: 0.5, gravity: 0, drag: 1.3 });
          this.game.fx.burst(hitPos, 0xffc84e, 9, 11, { life: 0.32, gravity: 0, drag: 1.6 });
          if (this.laserBlastCount % 4 === 0) {
            this.game.fx.explosion(hitPos, 1.3);
          }
        }
      }
    }

    if (this.hull <= 0) {
      this.triggerDestruction(false);
    }
  }

  triggerDestruction(fromMeltdown: boolean) {
    if (!this.alive) return;

    // Check if the player is still inside this hangar when the capital ship blows!
    const playerFocus = this.game.focusPos();
    const playerInside =
      this.isWorldPointInsideHangar(playerFocus, 2.5) ||
      (this.game.player ? this.isWorldPointInsideHangar(this.game.player.pos, 2.5) : false);

    this.hull = 0;
    this.meltdownT = 0;
    this.alive = false;
    this.deathTimer = 0;
    this.deathDuration = fromMeltdown ? 2.1 : 4.5;
    this.coreDetonated = false;
    this.chainIdx = 0;
    this.echoTimer = 0;
    this.hangarLight.intensity = 0;

    if (this.faction === 'empire' || fromMeltdown) {
      this.sector.kills++;
    }

    // Disable targets & hide boardable hangar spots while destroyed
    if (this.bridgeTarget) this.bridgeTarget.alive = false;
    this.blastDoor.forceDisable();
    this.reactorCore.forceDisable();
    for (let i = 0; i < this.subsystems.length; i++) {
      this.subsystems[i].forceDestroyVisual();
    }
    for (let i = 0; i < this.hangarSpots.length; i++) {
      this.hangarSpots[i].taken = true;
      this.hangarSpots[i].mesh.visible = false;
    }

    if (this.sector.group.visible) {
      this.localToWorld(0, this.kind === 'star_destroyer' ? 54 : 26, -88, _v1);
      this.game.fx.explosion(_v1, 5.6);
      this.game.fx.flash(_v1, 0xfff0a8, 42, 0.7);
      this.localToWorld(0, this.hangarFloorLocalY + 6, this.reactorCenterZ, _v2);
      this.game.fx.explosion(_v2, 6.2);
      this.game.fx.flash(_v2, 0xffffff, 54, 0.75);
      this.game.audio.explosion();
      if (this.sector.inSpace) {
        this.game.cam.shake(1.0);
      }
    }

    this.game.input.rumble(720, 1.0, 1.0);
    this.game.hud.toast(`${this.name.toUpperCase()} DESTROYED!`, '#ffd84f');
    this.game.research.log('capital_ship_destroyed', {
      shipId: this.id,
      shipName: this.name,
      fromMeltdown,
      kills: this.sector.kills,
    });

    if (playerInside) {
      if (this.game.player?.mode === 'ship' && this.game.activeShip) {
        this.game.activeShip.damage(999);
      } else {
        this.game.player?.takeDamage(999);
      }
    }
  }

  private triggerCoreDetonation() {
    this.coreDetonated = true;

    const corePos = this.localToWorld(0, 8, -28, new THREE.Vector3());
    const sternPos = this.localToWorld(0, 4, this.kind === 'star_destroyer' ? -148 : -102, new THREE.Vector3());
    const topPos = this.localToWorld(0, this.kind === 'star_destroyer' ? 52 : 28, -68, new THREE.Vector3());
    const bowPos = this.localToWorld(0, 6, 86, new THREE.Vector3());

    launchDebrisChunks(this.debrisChunks, this.rootGroup, this.rnd, 4.1, 4.8);
    this.rootGroup.visible = false;

    if (this.sector.group.visible) {
      this.game.fx.explosion(corePos, 9.5);
      this.game.fx.explosion(sternPos, 6.2);
      this.game.fx.explosion(topPos, 6.5);
      this.game.fx.explosion(bowPos, 5.8);

      this.game.fx.flash(corePos, 0xffffff, 98, 0.85);
      this.game.fx.flash(corePos, 0xffc84a, 138, 1.2);

      this.game.fx.burst(corePos, 0xfff5cc, 220, 88, { life: 2.3, gravity: 0, drag: 0.52 });
      this.game.fx.burst(corePos, 0xff7420, 210, 68, { life: 2.7, gravity: 0, drag: 0.44 });
      this.game.fx.burst(corePos, 0x5ef2ff, 120, 96, { life: 1.7, gravity: 0, drag: 0.62 });

      const maxR = this.kind === 'star_destroyer' ? 340 : 250;
      this.shockwave.triggerPlasma(corePos, {
        minSphere: 20,
        maxSphere: maxR * 0.76,
        minRing: 20,
        maxRing: maxR,
        duration: 3.0,
        tiltX: 0.21 * this.rollDir,
        tiltY: this.yaw + 0.06,
        tiltZ: 0.35 * this.rollDir,
      });

      this.game.audio.explosion();
      this.echoTimer = 0.24;
      if (this.sector.inSpace) {
        this.game.cam.shake(1.0);
      }
    }
    this.game.input.rumble(820, 1.0, 1.0);
  }

  respawnFromHyperspace() {
    this.alive = true;
    this.hull = this.maxHull;
    this.meltdownT = 0;
    this.deathTimer = 0;
    this.coreDetonated = false;
    this.chainIdx = 0;
    this.echoTimer = 0;
    this.hyperspaceSnapT = 0.35;

    hideDebrisChunks(this.debrisChunks);

    this.alarmStripMat.color.setHex(this.baseAlarmHex);
    this.ceilingGlowMat.color.setHex(this.baseCeilingHex);
    this.fieldRimMat.color.setHex(this.baseFieldHex);
    this.fieldCurtainMat.color.setHex(this.baseFieldHex);
    this.fieldCurtainMat.opacity = 0.14;

    this.rootGroup.rotation.set(0, this.yaw, 0, 'YXZ');
    this.rootGroup.position.copy(this.homePos);
    this.syncTransforms();

    this.localDirToWorld(0, 0, -230, _v1);
    this.rootGroup.position.copy(this.homePos).add(_v1);
    this.rootGroup.scale.set(1, 1, 2.05);
    this.rootGroup.visible = true;
    this.syncTransforms();

    for (let i = 0; i < this.enginePlumes.length; i++) {
      this.enginePlumes[i].visible = true;
    }
    for (let i = 0; i < this.subsystems.length; i++) {
      this.subsystems[i].restore();
      this.subsystems[i].syncWorldPos();
    }
    if (this.bridgeTarget) {
      this.bridgeTarget.alive = true;
      this.bridgeTarget.syncWorldPos();
    }
    this.blastDoor.restore();
    this.reactorCore.restore();
    for (let i = 0; i < this.hangarSpots.length; i++) {
      this.hangarSpots[i].taken = false;
      this.hangarSpots[i].mesh.visible = true;
    }

    if (this.sector.group.visible) {
      this.game.fx.flash(this.homePos, 0xdcffff, 88, 0.7);
      this.game.fx.burst(this.homePos, 0x5ef4ff, 165, 74, { life: 0.92, gravity: 0, drag: 1.4 });
      this.shockwave.triggerHyperspace(this.homePos, this.yaw, this.kind === 'star_destroyer' ? 215 : 165, 0.68);
      if (this.sector.inSpace) {
        this.game.cam.shake(0.42);
      }
      this.game.hud.toast(`Reinforcement ${this.name} jumped into Meridian Orbit!`, '#78f6ff');
    }
    this.game.input.rumble(300, 0.68, 0.82);
  }

  // --------------------------------------------------------------------------
  // Per-Frame Update
  // --------------------------------------------------------------------------
  update(dt: number, t: number) {
    this.shockwave.update(dt);
    updateDebrisChunks(this.debrisChunks, dt, this.game, this.sector.group.visible, 0.065);

    if (this.echoTimer > 0) {
      this.echoTimer -= dt;
      if (this.echoTimer <= 0 && this.sector.group.visible) {
        this.game.audio.explosion();
      }
    }

    // Hyperspace arrival deceleration snap
    if (this.alive && this.hyperspaceSnapT > 0) {
      this.hyperspaceSnapT = Math.max(0, this.hyperspaceSnapT - dt);
      const u = this.hyperspaceSnapT / 0.35;
      const ease = u * u;
      this.rootGroup.rotation.set(0, this.yaw, 0, 'YXZ');
      this.rootGroup.position.copy(this.homePos);
      this.syncTransforms();
      this.localDirToWorld(0, 0, -230 * ease, _v1);
      this.rootGroup.position.copy(this.homePos).add(_v1);
      this.rootGroup.scale.set(1, 1, 1 + 1.05 * ease);
      this.syncTransforms();
    }

    if (this.alive) {
      // Sync parked hangar ship visibility with `spot.taken`
      for (let i = 0; i < this.hangarSpots.length; i++) {
        const sp = this.hangarSpots[i];
        sp.mesh.visible = !sp.taken;
      }

      // Engine plume pulse
      const pulse = 0.92 + Math.sin(t * 27 + this.variantIdx * 1.7) * 0.08;
      for (let i = 0; i < this.enginePlumes.length; i++) {
        const pl = this.enginePlumes[i];
        pl.visible = true;
        // Preserve base radius/length set on creation via userData
        if (!pl.userData.baseZ) pl.userData.baseZ = pl.scale.z;
        pl.scale.z = (pl.userData.baseZ as number) * pulse;
      }

      // Spin Reactor Core plasma rings & hum while intact
      if (!this.reactorCore.destroyed) {
        const dmgBoost = 1 + (1 - this.reactorCore.hp / this.reactorCore.maxHp) * 2.2;
        const rings = this.reactorCore.plasmaRings;
        for (let i = 0; i < rings.length; i++) {
          const dir = i % 2 === 0 ? 1 : -1;
          rings[i].rotation.y += dt * (1.8 + i * 0.55) * dir * dmgBoost;
          rings[i].rotation.x += dt * 0.95 * -dir * dmgBoost;
        }
        this.reactorCore.coreColumnMat.opacity = 0.74 + 0.18 * Math.sin(t * 14 * dmgBoost);
      }

      // Sync shared pooled hangar interior PointLight strictly for the active nearby hangar
      const camNearHangar =
        this.sector.group.visible &&
        this.game.camera.position.distanceToSquared(this.hangarCenterWorld) < 165 * 165;

      // 20-Second Red Blinking Warning Lights & Meltdown Countdown!
      if (this.meltdownT > 0) {
        this.meltdownT = Math.max(0, this.meltdownT - dt);
        const urgent = this.meltdownT <= 5.0;
        const freq = urgent ? 6.0 : 3.0; // 3 Hz -> 6 Hz in final 5 seconds!
        const blink = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * freq);
        const sharp = blink > 0.38 ? 1.0 : 0.12;

        _c1.setRGB(1.0 * sharp, 0.08 * sharp, 0.10 * sharp);
        this.alarmStripMat.color.copy(_c1);
        this.ceilingGlowMat.color.setRGB(0.25 + 0.75 * sharp, 0.06 * sharp, 0.08 * sharp);
        this.fieldRimMat.color.setRGB(0.4 + 0.6 * sharp, 0.12, 0.16);
        this.fieldCurtainMat.color.setHex(0xff2430);
        this.fieldCurtainMat.opacity = 0.10 + 0.16 * sharp;

        if (camNearHangar) {
          this.hangarLight.position.copy(this.hangarLightWorldPos);
          this.hangarLight.distance = 92;
          this.hangarLight.decay = 1.5;
          this.hangarLight.color.setHex(0xff1a22);
          this.hangarLight.intensity = 0.6 + 3.4 * sharp;
        }

        // Periodic dramatic spark showers & screen rumble while inside!
        this.meltdownSparkCD -= dt;
        if (this.meltdownSparkCD <= 0) {
          this.meltdownSparkCD = urgent ? 0.22 + this.rnd() * 0.14 : 0.42 + this.rnd() * 0.22;
          if (this.sector.group.visible && camNearHangar) {
            const sparkZ = lerp(this.reactorRearZ + 3, this.hangarMouthZ - 4, this.rnd());
            const sparkX = (this.rnd() * 2 - 1) * (sparkZ < this.hangarRearZ ? 10 : 23);
            const sparkY = this.hangarFloorLocalY + 12 + this.rnd() * 5.5;
            this.localToWorld(sparkX, sparkY, sparkZ, _v1);
            this.game.fx.burst(_v1, 0xff7220, urgent ? 24 : 15, 16, { life: 0.55, gravity: 14, drag: 1.1 });
            this.game.fx.burst(_v1, 0x5ef4ff, urgent ? 12 : 7, 13, { life: 0.36, gravity: 6, drag: 1.5 });
            this.game.fx.flash(_v1, 0xff2a2a, 8.5, 0.14);
          }
          if (this.isWorldPointInsideHangar(this.game.focusPos(), 4.0)) {
            this.game.cam.shake(urgent ? 0.24 : 0.13);
            this.game.input.rumble(115, urgent ? 0.46 : 0.26, urgent ? 0.62 : 0.34);
          }
        }

        if (this.meltdownT <= 0) {
          this.triggerDestruction(true);
          return;
        }
      } else {
        // Normal crisp hangar & force-field illumination
        this.fieldCurtainMat.opacity = 0.12 + 0.03 * Math.sin(t * 3.5 + this.variantIdx);
        if (camNearHangar) {
          this.hangarLight.position.copy(this.hangarLightWorldPos);
          this.hangarLight.distance = 92;
          this.hangarLight.decay = 1.5;
          this.hangarLight.color.setHex(this.faction === 'empire' ? 0x88eeff : 0xffe4b8);
          this.hangarLight.intensity = 2.4;
        }
      }

      // Star Destroyer subsystems animation & hull battle smoke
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

      if (this.hull < this.maxHull * 0.55 && this.sector.group.visible) {
        this.damageSmokeCD -= dt;
        if (this.damageSmokeCD <= 0) {
          this.damageSmokeCD = 0.20 + this.rnd() * 0.24;
          const f = this.rnd();
          const maxW = lerp(this.kind === 'star_destroyer' ? 74 : 32, 10, f);
          this.localToWorld((this.rnd() * 2 - 1) * maxW, 14 + this.rnd() * 14, lerp(-110, 110, f), _v1);
          this.game.fx.burst(_v1, 0xff7424, 9, 14, { life: 0.55, gravity: 0, drag: 1.4 });
          this.game.fx.burst(_v1, 0x383c46, 6, 9, { life: 1.0, gravity: 0, drag: 1.0 });
        }
      }
      return;
    }

    // Multi-Stage Catastrophic Destruction Sequence!
    this.deathTimer += dt;
    if (!this.coreDetonated) {
      const p1 = clamp(this.deathTimer / this.deathDuration, 0, 1);
      const ease = p1 * p1 * (3 - 2 * p1);
      this.rootGroup.rotation.set(
        ease * 0.21,
        this.yaw + ease * 0.06 * this.rollDir,
        ease * 0.35 * this.rollDir,
        'YXZ',
      );
      this.rootGroup.position.set(this.homePos.x, this.homePos.y - ease * 18, this.homePos.z);
      this.syncTransforms();

      const engFade = Math.max(0, 1 - p1 * 1.3);
      const flicker = engFade * (0.55 + 0.45 * Math.sin(this.deathTimer * 38));
      for (let i = 0; i < this.enginePlumes.length; i++) {
        const pl = this.enginePlumes[i];
        pl.visible = flicker > 0.04;
        const bz = (pl.userData.baseZ as number) || 30;
        pl.scale.z = Math.max(0.5, bz * flicker);
      }

      const timeScale = this.deathDuration / 4.5;
      while (
        this.chainIdx < this.chainSchedule.length &&
        this.deathTimer >= this.chainSchedule[this.chainIdx].time * timeScale
      ) {
        const step = this.chainSchedule[this.chainIdx++];
        if (this.sector.group.visible) {
          this.localToWorld(step.x, step.y, step.z, _v1);
          this.game.fx.explosion(_v1, step.scale);
          this.game.fx.flash(_v1, this.chainIdx % 3 === 0 ? 0x72f4ff : 0xffbe50, 25, 0.44);
          this.game.fx.burst(_v1, 0xffd268, 72, 34, { life: 1.2, gravity: 0, drag: 0.95 });
          this.game.audio.explosion();
          if (this.sector.inSpace) {
            this.game.cam.shake(0.3);
          }
        }
        if (this.sector.inSpace) {
          this.game.input.rumble(110, 0.34, 0.45);
        }
      }

      if (this.deathTimer >= this.deathDuration) {
        this.triggerCoreDetonation();
      }
    } else if (this.deathTimer >= 38.0) {
      this.respawnFromHyperspace();
    }
  }

  getRandomWorldTurbolaserMuzzle(out: THREE.Vector3): THREE.Vector3 | null {
    if (!this.alive) return null;
    if (this.kind === 'star_destroyer') {
      const aliveTurrets = this.subsystems.filter((s) => s.alive && s.kind === 'turbolaser');
      if (aliveTurrets.length === 0) return null;
      const tur = aliveTurrets[Math.floor(this.rnd() * aliveTurrets.length)];
      return tur.getWorldMuzzle(out);
    }
    if (this.localTurretMuzzles.length === 0) return null;
    const lm = this.localTurretMuzzles[Math.floor(this.rnd() * this.localTurretMuzzles.length)];
    return this.localToWorld(lm.x, lm.y, lm.z, out);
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

  private syncTransforms() {
    this.rootGroup.updateMatrixWorld(true);
    this.invQuat.copy(this.rootGroup.quaternion).invert();
  }

  private buildHull() {
    const a = getSharedCapitalAssets();

    if (this.variant === 'escort') {
      const prow = new THREE.Mesh(new THREE.BoxGeometry(22, 16, 44), a.impHullLight);
      prow.position.set(0, 1, 33);
      addInkOutline(prow, 1.024);

      const noseBevel = new THREE.Mesh(new THREE.BoxGeometry(16, 10, 13), a.impSlate);
      noseBevel.position.set(0, 1, 53.5);
      addInkOutline(noseBevel, 1.03);

      const impFlankStripe = new THREE.Mesh(new THREE.BoxGeometry(22.7, 2.8, 24), a.impCrimson);
      impFlankStripe.position.set(0, 3.8, 32);

      const trenchBand = new THREE.Mesh(new THREE.BoxGeometry(22.9, 2.2, 40), a.darkMetal);
      trenchBand.position.set(0, 0.2, 32);

      const ventralBlade = new THREE.Mesh(new THREE.BoxGeometry(5.4, 24, 24), a.impSlate);
      ventralBlade.position.set(0, -17, 30);
      addInkOutline(ventralBlade, 1.03);

      const bladeWindow = new THREE.Mesh(new THREE.BoxGeometry(5.8, 6.5, 1.8), a.cyanWindow);
      bladeWindow.position.set(0, -21, 42.1);

      const spine = new THREE.Mesh(new THREE.BoxGeometry(9.0, 8.6, 42), a.impHullMid);
      spine.position.set(0, 1.5, -8);
      addInkOutline(spine, 1.03);

      const aftBlock = new THREE.Mesh(new THREE.BoxGeometry(25, 15, 32), a.impHullLight);
      aftBlock.position.set(0, 2, -39);
      addInkOutline(aftBlock, 1.024);

      const bridgeNeck = new THREE.Mesh(new THREE.BoxGeometry(6.5, 6.5, 7), a.impSlate);
      bridgeNeck.position.set(0, 11.2, -36);
      const bridgePod = new THREE.Mesh(new THREE.BoxGeometry(15, 5.2, 11), a.impHullLight);
      bridgePod.position.set(0, 15.2, -36);
      addInkOutline(bridgePod, 1.035);
      const podSlit = new THREE.Mesh(new THREE.BoxGeometry(11.5, 1.0, 11.4), a.cyanWindow);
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
      const mainDeck = new THREE.Mesh(new THREE.BoxGeometry(26, 13.5, 68), a.impHullLight);
      mainDeck.position.set(0, 1.5, -16);
      addInkOutline(mainDeck, 1.022);

      const dorsalSuper = new THREE.Mesh(new THREE.BoxGeometry(16, 5.5, 48), a.impHullMid);
      dorsalSuper.position.set(0, 10.2, -20);
      addInkOutline(dorsalSuper, 1.026);

      for (const side of [-1, 1]) {
        const prong = new THREE.Mesh(new THREE.BoxGeometry(8.2, 9.5, 42), a.impHullLight);
        prong.position.set(side * 8.4, 1.2, 36);
        addInkOutline(prong, 1.028);
        const prongTip = new THREE.Mesh(new THREE.BoxGeometry(5.8, 6.2, 9), a.impSlate);
        prongTip.position.set(side * 8.4, 1.0, 58);
        const prongStripe = new THREE.Mesh(new THREE.BoxGeometry(8.6, 2.0, 26), a.impCrimson);
        prongStripe.position.set(side * 8.5, 3.0, 34);
        const sideSponson = new THREE.Mesh(new THREE.BoxGeometry(5.5, 6.4, 46), a.impSlate);
        sideSponson.position.set(side * 15.2, 0.8, -14);
        addInkOutline(sideSponson, 1.03);
        const viewport = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.9, 28), a.cyanWindow);
        viewport.position.set(side * 15.3, 1.5, -12);
        this.hullGroup.add(prong, prongTip, prongStripe, sideSponson, viewport);
      }

      const keelPod = new THREE.Mesh(new THREE.BoxGeometry(7.2, 16, 28), a.impSlate);
      keelPod.position.set(0, -11.5, 6);
      addInkOutline(keelPod, 1.03);

      const neck = new THREE.Mesh(new THREE.BoxGeometry(7.5, 9, 8), a.impSlate);
      neck.position.set(0, 16.5, -34);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(19, 5.2, 10.5), a.impHullLight);
      bridge.position.set(0, 22.2, -34);
      addInkOutline(bridge, 1.032);
      const bridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(14.5, 1.05, 11.0), a.cyanWindow);
      bridgeSlit.position.set(0, 22.6, -33.8);

      this.hullGroup.add(mainDeck, dorsalSuper, keelPod, neck, bridge, bridgeSlit);
    }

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
      const house = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.5, 4.4), a.impSlate);
      house.position.set(tx, ty, tz);
      addInkOutline(house, 1.035);
      const barrelL = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 5.6, 6).rotateX(Math.PI / 2), a.darkMetal);
      barrelL.position.set(tx - 0.8, ty + 0.4, tz + 3.2);
      const barrelR = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 5.6, 6).rotateX(Math.PI / 2), a.darkMetal);
      barrelR.position.set(tx + 0.8, ty + 0.4, tz + 3.2);
      const tip = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.7, 0.9), a.turboGreen);
      tip.position.set(tx, ty + 0.4, tz + 6.1);
      this.hullGroup.add(house, barrelL, barrelR, tip);
      this.localMuzzles.push(new THREE.Vector3(tx, ty + 0.4, tz + 6.6));
    }

    const engineZ = this.variant === 'escort' ? -55 : -51;
    for (const ex of [-8.2, 0, 8.2]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(3.7, 4.4, 10, 12).rotateX(Math.PI / 2), a.darkMetal);
      pod.position.set(ex, 2, engineZ);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(3.3, 12), a.ionDiscMat);
      disc.position.set(ex, 2, engineZ - 5.2);
      disc.rotation.y = Math.PI;
      const plume = createIonPlume(3.5, 19);
      plume.position.set(ex, 2, engineZ - 5.0);
      this.hullGroup.add(pod, disc, plume);
      this.enginePlumes.push(plume);
    }
  }

  private buildDebrisChunks() {
    const a = getSharedCapitalAssets();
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
      { offset: [0, 2, 38], outDir: [0.18, 0.22, 0.95], box: [18, 12, 24], mat: a.impHullLight, accent: [18.4, 2.6, 14], accentMat: a.impCrimson, speed: 28, spread: 8 },
      { offset: [0, -15, 24], outDir: [-0.15, -0.88, 0.42], box: [5.6, 20, 20], mat: a.impSlate, accent: [6.2, 4, 8], accentMat: a.scorched, speed: 25, spread: 6 },
      { offset: [-10, 3, 12], outDir: [-0.92, 0.28, 0.25], box: [10, 9, 24], mat: a.impHullLight, accent: [4, 4, 18], accentMat: a.scorched, speed: 31, spread: 7 },
      { offset: [10, 2, -6], outDir: [0.92, 0.22, 0.12], box: [10, 9, 24], mat: a.impSlate, accent: [4.5, 4.5, 18], accentMat: a.impHullLight, speed: 30, spread: 7 },
      { offset: [0, 14, -34], outDir: [0.22, 0.92, -0.25], box: [15, 5.5, 11], mat: a.impHullLight, accent: [7, 6, 7], accentMat: a.impSlate, speed: 33, spread: 5 },
      { offset: [0, 2, -43], outDir: [-0.14, -0.18, -0.96], box: [22, 13, 20], mat: a.impHullLight, accent: [18, 6, 6], accentMat: a.scorched, speed: 24, spread: 9 },
    ];

    for (const s of specs) {
      const g = new THREE.Group();
      const main = new THREE.Mesh(new THREE.BoxGeometry(s.box[0], s.box[1], s.box[2]), s.mat);
      addInkOutline(main, 1.032);
      const sub = new THREE.Mesh(new THREE.BoxGeometry(s.accent[0], s.accent[1], s.accent[2]), s.accentMat);
      sub.position.set(0.8, 0.9, -1.2);
      const seam = new THREE.Mesh(
        new THREE.BoxGeometry(s.box[0] * 0.72, Math.max(1.2, s.box[1] * 0.28), Math.max(1.4, s.box[2] * 0.22)),
        a.moltenMat,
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

  chipDamageFromAlly(n: number) {
    if (!this.alive) return;
    if (this.hp > 65) {
      this.hp = Math.max(65, this.hp - n);
    }
  }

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
    this.game.hud.toast('IMPERIAL FRIGATE DESTROYED!', '#ffd84f');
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
    _frigLocal.set(0, 0, -150).applyQuaternion(this.baseQuat);
    this.rootGroup.position.copy(this.homePos).add(_frigLocal);
    this.rootGroup.scale.set(1, 1, 1.9);
    this.hullGroup.visible = true;
    for (let i = 0; i < this.enginePlumes.length; i++) {
      this.enginePlumes[i].visible = true;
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

    if (this.hyperspaceSnapT > 0) {
      this.hyperspaceSnapT = Math.max(0, this.hyperspaceSnapT - dt);
      const u = this.hyperspaceSnapT / 0.32;
      const ease = u * u;
      _frigLocal.set(0, 0, -150 * ease).applyQuaternion(this.baseQuat);
      this.rootGroup.position.copy(this.homePos).add(_frigLocal);
      this.rootGroup.scale.set(1, 1, 1 + 0.9 * ease);
      this.syncTransforms();
    }

    if (this.alive) {
      for (let i = 0; i < this.enginePlumes.length; i++) {
        const pl = this.enginePlumes[i];
        pl.visible = true;
        if (!pl.userData.baseZ) pl.userData.baseZ = pl.scale.z;
        pl.scale.z = (pl.userData.baseZ as number) * enginePulse;
      }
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

    if (!this.fractured) {
      const p = clamp(this.deathTimer / 1.15, 0, 1);
      _q1.setFromEuler(_debrisRotEuler(p * 0.24, 0, p * 0.42 * this.rollDir));
      this.rootGroup.quaternion.copy(this.baseQuat).multiply(_q1);
      this.rootGroup.position.set(this.homePos.x, this.homePos.y - p * 6.5, this.homePos.z);
      this.syncTransforms();

      const sputter = Math.max(0, 1 - p * 1.25) * (0.5 + 0.5 * Math.sin(this.deathTimer * 48));
      for (let i = 0; i < this.enginePlumes.length; i++) {
        const pl = this.enginePlumes[i];
        pl.visible = sputter > 0.05;
        const bz = (pl.userData.baseZ as number) || 19;
        pl.scale.z = Math.max(0.5, bz * sputter);
      }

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

    if (this.deathTimer >= 35.0) {
      this.respawnFromHyperspace(true);
    }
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

  constructor(private readonly parent: THREE.Group, capacity = 168) {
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
// 3D Orbital AI Dogfighter (10 Friendly A-Wings + 12 Hostile TIE Interceptors)
// ============================================================================
let _fighterGlowTex: THREE.CanvasTexture | null = null;
function getFighterGlowTex(): THREE.CanvasTexture {
  if (_fighterGlowTex) return _fighterGlowTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.28, 'rgba(255,255,255,0.78)');
  grad.addColorStop(0.62, 'rgba(255,255,255,0.22)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  _fighterGlowTex = new THREE.CanvasTexture(c);
  return _fighterGlowTex;
}

class SpaceFighter implements SpaceTarget {
  readonly group = new THREE.Group();
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly fwd = new THREE.Vector3(0, 0, 1);
  readonly radius = 6.8;
  readonly name: string;
  alive = true;
  hp: number;
  readonly maxHp: number;
  speed = 105;

  private mode: 'engage' | 'strafe' | 'evade' = 'engage';
  private modeT = 0;
  private retargetT = 0;
  private targetFighter: SpaceFighter | null = null;
  private chasingPlayer = false;
  private strafeGoal = new THREE.Vector3();
  private evadeOffset = new THREE.Vector3();
  private bankV = 0;
  private signedYawAccum = 0;
  private fireCD = 0;
  private burstCount = 0;
  private muzzleIdx = 0;
  private respawnT = 0;
  private readonly plumes: THREE.Group[];
  private readonly muzzleFlashes: THREE.Group[];
  private readonly muzzleOffsets: THREE.Vector3[];
  private readonly muzzleTimers: number[];
  private readonly streak: FighterStreak;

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

    const variant = team === 'ally' ? 'awing' : 'tie_interceptor';
    const built =
      buildFotgFighterMesh(variant, true) ??
      (team === 'ally' ? buildAWingMesh() : buildTieInterceptorMesh({ eliteStripe: elite }));
    built.model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = false;
    });
    built.model.traverse((c) => {
      if (c.name === 'gear') c.visible = false;
    });
    // True 1:1 Star Wars canon scale matching hangar and playable flight
    built.model.scale.setScalar(1.0);
    for (const p of built.plumes) {
      p.visible = true;
      p.scale.set(1.15, 1.15, 1.30);
    }
    this.plumes = built.plumes;
    this.muzzleFlashes = built.muzzleFlashes;
    this.muzzleOffsets = built.muzzleOffsets;
    this.muzzleTimers = new Array(built.muzzleFlashes.length).fill(0);

    // Bright additive engine glow halo so enemy TIEs pop sharply against the dark starfield!
    const beaconMat = new THREE.SpriteMaterial({
      map: getFighterGlowTex(),
      color: team === 'enemy' ? (elite ? 0xff3048 : 0xff5438) : 0x48e4ff,
      transparent: true,
      opacity: team === 'enemy' ? 0.92 : 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beacon = new THREE.Sprite(beaconMat);
    beacon.position.set(0, 0, -2.6);
    const bSize = team === 'enemy' ? (elite ? 9.5 : 8.2) : 5.8;
    beacon.scale.set(bSize, bSize, 1);
    this.group.add(built.model, beacon);
    this.sector.group.add(this.group);

    // Soft translucent 3D ion flight wake ribbon behind each fighter in orbit
    this.streak = new FighterStreak(team === 'enemy' ? 0xff9488 : 0xaeeaff, team === 'enemy' ? 0.14 : 0.12);
    this.sector.group.add(this.streak.mesh);

    this.spawnInitial();
  }

  private resetTrail() {
    this.streak.setVisible(true);
    this.streak.reset(this.pos.x, this.pos.y, this.pos.z);
  }

  private spawnInitial() {
    this.alive = true;
    this.hp = this.maxHp;
    const total = this.team === 'ally' ? 10 : 12;
    const angle = (this.index / total) * Math.PI * 2 + (this.team === 'ally' ? 0.4 : 2.1);
    const r = 175 + this.rnd() * 250;
    const cx = this.team === 'ally' ? 10 : -110;
    const cz = this.team === 'ally' ? 90 : -240;
    this.pos.set(
      cx + Math.cos(angle) * r,
      ORBIT_Y + (this.rnd() - 0.5) * 165,
      cz + Math.sin(angle) * r,
    );
    this.fwd.set(-Math.sin(angle), (this.rnd() - 0.5) * 0.2, Math.cos(angle)).normalize();
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.fireCD = this.rnd() * 1.1;
    this.retargetT = this.rnd() * 1.5;
    this.resetTrail();
    this.syncTransform(0);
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
    this.streak.setVisible(true);

    if (this.team === 'enemy') {
      const carrier = this.sector.pickAliveStarDestroyer();
      if (carrier) {
        const spreadX = ((this.index % 3) - 1) * 7 + (this.rnd() - 0.5) * 3;
        carrier.localToWorld(spreadX, carrier.hangarFloorLocalY + 9.0, carrier.hangarMouthZ + 12.0, this.pos);
        carrier.localDirToWorld((this.rnd() - 0.5) * 0.22, -0.14, 0.96, this.fwd).normalize();
      } else {
        const escort = this.sector.pickAliveFrigatePos();
        const side = this.index % 2 === 0 ? 1 : -1;
        if (escort) {
          this.pos.set(
            escort.x + side * (36 + (this.index % 3) * 9),
            escort.y + (this.rnd() - 0.5) * 18,
            escort.z + 24,
          );
        } else {
          this.pos.set((this.rnd() - 0.5) * 200 - 120, ORBIT_Y + 55 + (this.rnd() - 0.5) * 30, -540);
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
      const cruiser = this.sector.pickAliveAllianceCruiser();
      if (cruiser) {
        const spreadX = ((this.index % 3) - 1) * 7 + (this.rnd() - 0.5) * 3;
        cruiser.localToWorld(spreadX, cruiser.hangarFloorLocalY + 9.0, cruiser.hangarMouthZ + 14.0, this.pos);
        cruiser.localDirToWorld((this.rnd() - 0.5) * 0.22, 0.08, 0.97, this.fwd).normalize();
      } else {
        const side = this.index % 2 === 0 ? 1 : -1;
        this.pos.set(side * (160 + (this.index % 4) * 20), ORBIT_Y + (this.rnd() - 0.5) * 40, 420);
        this.fwd.copy(this.sector.starDestroyerPos).sub(this.pos).normalize();
      }
      this.mode = 'engage';
      this.modeT = 3.5;
    }
    this.speed = 115;
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.syncTransform(0);
  }

  damage(n: number, hitPoint?: THREE.Vector3, overkill = false) {
    this.applyDamage(n, true, hitPoint, overkill);
  }

  damageFromAI(n: number) {
    this.applyDamage(n, false);
  }

  private applyDamage(n: number, byPlayer: boolean, hitPoint?: THREE.Vector3, overkill = false) {
    if (!this.alive) return;
    this.hp -= n;
    if (this.sector.group.visible) {
      this.game.fx.burst(hitPoint ?? this.pos, this.team === 'enemy' ? 0xffb060 : 0x70d8ff, 10, 9, { life: 0.28, gravity: 0 });
    }
    if (byPlayer && this.team === 'enemy') {
      this.chasingPlayer = true;
      if (this.rnd() < 0.45 && this.mode !== 'evade') {
        this.enterEvade(1.5 + this.rnd());
      }
    }
    const criticalTieWingClip =
      byPlayer && this.team === 'enemy' && this.hp > 0 && this.hp <= this.maxHp * 0.25 && this.rnd() < 0.36;
    if (this.hp <= 0 || criticalTieWingClip) {
      this.alive = false;
      this.hp = 0;
      this.group.visible = false;
      this.streak.setVisible(false);
      this.respawnT = 12 + this.rnd() * 7;
      for (const f of this.muzzleFlashes) f.visible = false;

      if (this.sector.group.visible) {
        if (this.game.crashes) {
          this.game.crashes.spawn({
            variant: this.team === 'enemy' ? 'tie_interceptor' : 'awing',
            pos: this.pos,
            quat: this.group.quaternion,
            vel: this.vel,
            scale: this.team === 'enemy' ? 1.42 : 1.26,
            hitPoint,
            overkill,
            inSpace: true,
            preferProcedural: true,
            hitObstacle: (p, r) => this.sector.shipCollision(p, r),
          });
        } else {
          this.game.fx.explosion(this.pos, 1.75);
          const camDist = this.game.camera.position.distanceTo(this.pos);
          if (byPlayer || camDist < 560) {
            this.game.audio.explosion();
          }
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
    this.signedYawAccum = 0;
    const climb = this.pos.y > ORBIT_Y + 190 ? -0.35 : 0.42 + this.rnd() * 0.25;
    this.evadeOffset
      .copy(this.fwd)
      .add(_sfTmpA.set((this.rnd() - 0.5) * 1.15, climb, (this.rnd() - 0.5) * 1.15))
      .normalize();
  }

  private pickTarget(opponents: SpaceFighter[], playerOutInSpace: boolean, activePlayerChasers: number): boolean {
    this.chasingPlayer = false;
    this.targetFighter = null;

    if (this.team === 'enemy' && playerOutInSpace && activePlayerChasers < 3) {
      const dPlayer = this.pos.distanceTo(this.game.ship.pos);
      if (dPlayer < 920 && (this.index % 3 === 0 || dPlayer < 360)) {
        this.chasingPlayer = true;
        this.mode = 'engage';
        this.modeT = 4 + this.rnd() * 3;
        return true;
      }
    }

    if (this.rnd() < 0.25) {
      this.mode = 'strafe';
      this.modeT = 4.5 + this.rnd() * 2.5;
      if (this.team === 'ally') {
        this.sector.pickAllyStrafeGoal(this.strafeGoal);
      } else {
        this.sector.pickEnemyStrafeGoal(this.strafeGoal);
      }
      return false;
    }

    let best: SpaceFighter | null = null;
    let bestScore = 1e9;
    for (let i = 0; i < opponents.length; i++) {
      const opp = opponents[i];
      if (!opp.alive) continue;
      const peelBonus = this.team === 'ally' && opp.chasingPlayer ? -260 : 0;
      const dist = this.pos.distanceTo(opp.pos);
      const mutualPen = opp.targetFighter === this && dist < 300 ? 360 : 0;
      const score = dist + peelBonus + mutualPen + this.rnd() * 140;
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
        _sfTmpA.set((this.rnd() - 0.5) * 420, (this.rnd() - 0.5) * 120, (this.rnd() - 0.5) * 420),
      );
    }
    return false;
  }

  update(
    dt: number,
    opponents: SpaceFighter[],
    boltPool: SpaceVisualBoltPool,
    playerOutInSpace: boolean,
    activePlayerChasers: number,
  ): boolean {
    if (!this.alive) {
      this.streak.setVisible(false);
      this.respawnT -= dt;
      if (this.respawnT <= 0) { this.respawnWave(); this.resetTrail(); }
      return false;
    }

    this.modeT -= dt;
    this.retargetT -= dt;
    this.fireCD -= dt;

    for (let i = 0; i < this.muzzleFlashes.length; i++) {
      if (this.muzzleTimers[i] > 0) {
        this.muzzleTimers[i] = Math.max(0, this.muzzleTimers[i] - dt);
        if (this.muzzleFlashes[i]) {
          this.muzzleFlashes[i].visible = this.muzzleTimers[i] > 0;
        }
      }
    }

    if (this.chasingPlayer && !playerOutInSpace) {
      this.chasingPlayer = false;
      this.retargetT = 0;
    }
    if (this.mode === 'engage' && !this.chasingPlayer && (!this.targetFighter || !this.targetFighter.alive)) {
      this.retargetT = 0;
    }
    if (this.retargetT <= 0 || this.modeT <= 0) {
      this.retargetT = 2.6 + this.rnd() * 2.4;
      this.pickTarget(opponents, playerOutInSpace, activePlayerChasers);
    }

    const desired = _sfDesired.copy(this.fwd);
    let targetPos: THREE.Vector3 | null = null;
    let targetVel: THREE.Vector3 | null = null;
    let firingAtPlayer = false;

    if (this.mode === 'evade') {
      desired.copy(this.evadeOffset);
      this.speed = lerp(this.speed, this.team === 'ally' ? 131 : 126, 1 - Math.exp(-3 * dt));
    } else if (this.mode === 'strafe') {
      _sfTmpA.copy(this.strafeGoal).sub(this.pos);
      const d = _sfTmpA.length();
      if (d < 88) {
        this.enterEvade(1.8 + this.rnd());
      } else {
        desired.copy(_sfTmpA).divideScalar(d);
        targetPos = this.strafeGoal;
      }
      this.speed = lerp(this.speed, 115, 1 - Math.exp(-2.5 * dt));
    } else if (this.chasingPlayer && playerOutInSpace) {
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
        this.speed = lerp(this.speed, dist > 260 ? 124 : 97, 1 - Math.exp(-2.5 * dt));
      }
    } else if (this.targetFighter && this.targetFighter.alive) {
      const tf = this.targetFighter;
      targetPos = tf.pos;
      targetVel = tf.vel;
      const dist = this.pos.distanceTo(tf.pos);
      if (dist < 76 || Math.abs(this.signedYawAccum) > 3.15) {
        this.enterEvade(2.0 + this.rnd() * 1.3);
      } else {
        const leadT = Math.min(1.4, dist / 430);
        desired.copy(tf.pos).addScaledVector(tf.vel, leadT).sub(this.pos).normalize();
        this.speed = lerp(this.speed, dist > 240 ? 121 : 99, 1 - Math.exp(-2.5 * dt));
      }
    }

    const fromCenter = _sfTmpA.copy(this.pos).sub(this.sector.center);
    const radialDist = fromCenter.length();
    if (radialDist > 780) {
      desired.lerp(fromCenter.negate().normalize(), clamp((radialDist - 780) / 240, 0, 0.85)).normalize();
    }
    if (this.pos.y < ORBIT_Y - 220) {
      desired.y = Math.max(desired.y, 0.55);
      desired.normalize();
    } else if (this.pos.y > ORBIT_Y + 260) {
      desired.y = Math.min(desired.y, -0.45);
      desired.normalize();
    }

    _sfTmpA.copy(this.pos).addScaledVector(this.fwd, 88);
    if (this.sector.shipCollision(_sfTmpA, 20, _sfAvoid)) {
      desired.addScaledVector(_sfAvoid, 2.2).normalize();
    }

    _prevFwd.copy(this.fwd);
    const maxTurn = (this.team === 'ally' ? 1.85 : 1.72) * dt;
    const ang = this.fwd.angleTo(desired);
    if (ang > 1e-4) {
      this.fwd.lerp(desired, Math.min(1, maxTurn / ang)).normalize();
    }
    const turnSide = _prevFwd.cross(this.fwd).y;
    this.bankV = lerp(this.bankV, clamp(-turnSide * 58, -1.28, 1.28), 1 - Math.exp(-4.5 * dt));

    // Track continuous horizontal circling to guarantee boom-and-zoom break-offs
    const hCross = _prevFwd.x * this.fwd.z - _prevFwd.z * this.fwd.x;
    const hDot = _prevFwd.x * this.fwd.x + _prevFwd.z * this.fwd.z;
    const dYaw = Math.atan2(hCross, hDot);
    if (this.mode === 'engage') {
      if (Math.abs(dYaw) < 0.08 * dt) {
        this.signedYawAccum *= Math.exp(-2.4 * dt);
      } else if (this.signedYawAccum !== 0 && Math.sign(dYaw) !== Math.sign(this.signedYawAccum)) {
        this.signedYawAccum = this.signedYawAccum * Math.exp(-3.5 * dt) + dYaw;
      } else {
        this.signedYawAccum += dYaw;
      }
    } else {
      this.signedYawAccum = 0;
    }

    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.pos.addScaledVector(this.vel, dt);

    if (this.sector.shipCollision(this.pos, 7, _sfAvoid)) {
      this.pos.addScaledVector(_sfAvoid, 14 * dt + 1.2);
      this.fwd.addScaledVector(_sfAvoid, 0.5).normalize();
    }

    const plumeScale = 0.88 + (this.speed / 130) * 0.42 + Math.sin(this.game.time * 42 + this.index) * 0.06;
    for (let i = 0; i < this.plumes.length; i++) {
      this.plumes[i].scale.set(this.plumes[i].userData?.isHorizontalBar ? 1 : 0.95, 0.95, plumeScale);
    }

    this.syncTransform(dt);

    if (targetPos && this.fireCD <= 0 && this.sector.group.visible) {
      _sfTmpA.copy(targetPos).sub(this.pos);
      const dist = _sfTmpA.length();
      if (dist > 25 && dist < 580) {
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
    const count = Math.max(1, this.muzzleOffsets.length);
    this.muzzleIdx = (this.muzzleIdx + 1) % count;
    if (this.muzzleIdx < this.muzzleFlashes.length && this.muzzleFlashes[this.muzzleIdx]) {
      this.muzzleTimers[this.muzzleIdx] = 0.06;
      this.muzzleFlashes[this.muzzleIdx].visible = true;
    }

    const offset = this.muzzleOffsets[this.muzzleIdx];
    const muzzle = offset
      ? _sfTmpA.copy(offset).applyQuaternion(this.group.quaternion).add(this.pos)
      : _sfTmpA.copy(this.pos);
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

  private syncTransform(dt = 0) {
    _mat4.lookAt(_sfOrigin, _sfTmpA.copy(this.fwd).negate(), _upUnit);
    _q1.setFromRotationMatrix(_mat4);
    _q2.setFromAxisAngle(_fwdUnit, this.bankV);
    this.group.quaternion.copy(_q1).multiply(_q2);
    this.group.position.copy(this.pos);

    if (dt > 0) {
      this.streak.update(
        dt,
        this.pos.x - this.fwd.x * 2.8,
        this.pos.y - this.fwd.y * 2.8,
        this.pos.z - this.fwd.z * 2.8,
        this.game.camera.position,
      );
    }
  }
}

// ============================================================================
// SpaceSector -- Multi-Capital-Ship Space Battle, Landable Hangars & Meltdowns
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
  readonly center = new THREE.Vector3(-40, ORBIT_Y, -135);

  // Empire Capital Fleet Positions & Yaws
  readonly starDestroyerPos = new THREE.Vector3(0, ORBIT_Y + 25, -340);
  readonly starDestroyerYaw = 0.25;
  readonly starDestroyer2Pos = new THREE.Vector3(-360, ORBIT_Y + 55, -490);
  readonly starDestroyer2Yaw = 0.55;
  readonly escortFrigatePos = new THREE.Vector3(-240, ORBIT_Y + 75, -140);
  readonly assaultFrigatePos = new THREE.Vector3(260, ORBIT_Y + 60, -240);

  // Republic / Alliance Capital Fleet Positions & Yaws
  readonly allianceCruiserPos = new THREE.Vector3(240, ORBIT_Y - 20, 210);
  readonly allianceCruiserYaw = -2.4;
  readonly allianceCruiser2Pos = new THREE.Vector3(-250, ORBIT_Y + 15, 220);
  readonly allianceCruiser2Yaw = 2.6;

  spaceFactor = 0;
  inSpace = false;
  kills = 0;

  /** Enemy TIEs + Imperial Frigates + Star Destroyer subsystems/bridges + alive Blast Doors & exposed Reactor Cores. */
  readonly targets: SpaceTarget[] = [];

  /** Interactive boardable parked starfighters inside all 4 Capital Ship Hangar Bays! */
  readonly hangarPads: HangarShipSpot[] = [];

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

  private cachedSky: THREE.Object3D | null = null;
  private cachedHemi: THREE.HemisphereLight | null = null;

  // Transition state & toast hysteresis
  private prevAltitude: number | null = null;
  private streakAcc = 0;
  private upperAtmoToasted = false;
  private orbitToasted = false;
  private visitedSpace = false;

  // 4 Big Capital Ships + 2 Escort Frigates + Asteroids
  private readonly sd1: CapitalShip;
  private readonly sd2: CapitalShip;
  private readonly ac1: CapitalShip;
  private readonly ac2: CapitalShip;
  private readonly capitalShips: CapitalShip[];
  private readonly starDestroyers: CapitalShip[];
  private readonly allianceCruisers: CapitalShip[];
  private readonly frigates: ImperialFrigate[] = [];
  private readonly asteroids: OrbitalAsteroid[] = [];
  private readonly shieldRipples: ShieldRipplePool;

  // Battle pools, AI squadrons (10 friendly A-Wings + 12 hostile TIE Interceptors) & salvo timers
  private readonly visualBolts: SpaceVisualBoltPool;
  private readonly friendlyFighters: SpaceFighter[] = [];
  private readonly enemyFighters: SpaceFighter[] = [];
  private sdSalvoCD = 0.14;
  private frigateSalvoCD = 0.30;
  private allianceSalvoCD = 0.14;
  private flakCD = 0.9;

  constructor(private readonly game: Game) {
    this.game.scene.background = this.bgColor;

    this.buildAtmosphereAndCelestialSphere();
    this.buildPlanetHorizonLimb();

    this.group.visible = false;
    this.game.scene.add(this.group);

    this.shieldRipples = new ShieldRipplePool(this.group, 12);

    // 1. Build ALL 4 Big Capital Ships (2 Imperial Star Destroyers + 2 Alliance Capital Cruisers)
    this.sd1 = new CapitalShip(
      this,
      this.game,
      'sd1',
      'Imperial Star Destroyer I',
      'empire',
      'star_destroyer',
      0,
      this.starDestroyerPos,
      this.starDestroyerYaw,
      this.rnd,
    );
    this.sd2 = new CapitalShip(
      this,
      this.game,
      'sd2',
      'Imperial Star Destroyer II',
      'empire',
      'star_destroyer',
      1,
      this.starDestroyer2Pos,
      this.starDestroyer2Yaw,
      this.rnd,
    );
    this.ac1 = new CapitalShip(
      this,
      this.game,
      'ac1',
      'Alliance Flagship Cruiser I',
      'alliance',
      'alliance_cruiser',
      0,
      this.allianceCruiserPos,
      this.allianceCruiserYaw,
      this.rnd,
    );
    this.ac2 = new CapitalShip(
      this,
      this.game,
      'ac2',
      'Alliance Carrier Cruiser II',
      'alliance',
      'alliance_cruiser',
      1,
      this.allianceCruiser2Pos,
      this.allianceCruiser2Yaw,
      this.rnd,
    );

    this.starDestroyers = [this.sd1, this.sd2];
    this.allianceCruisers = [this.ac1, this.ac2];
    this.capitalShips = [this.sd1, this.sd2, this.ac1, this.ac2];

    this.buildImperialFrigates();
    this.buildOrbitalAsteroids();

    this.group.updateMatrixWorld(true);
    for (const cap of this.capitalShips) {
      cap.syncTransforms();
    }

    // Register Hangar Blast Doors & Reactor Cores first so shots inside hangars always hit them cleanly!
    for (const cap of this.capitalShips) {
      this.targets.push(cap.blastDoor, cap.reactorCore);
    }

    // Register Star Destroyer external subsystems & Imperial Escort Frigates
    for (const sd of this.starDestroyers) {
      for (const sub of sd.subsystems) {
        sub.syncWorldPos();
        this.targets.push(sub);
      }
    }
    for (const frig of this.frigates) {
      this.targets.push(frig);
    }

    this.visualBolts = new SpaceVisualBoltPool(this.group, 240);

    // 16 Friendly Alliance A-Wings
    for (let i = 0; i < 16; i++) {
      this.friendlyFighters.push(new SpaceFighter(this, this.game, 'ally', i, false, this.rnd));
    }
    // 20 Hostile Imperial TIE Interceptors (first 6 with crimson elite squadron stripes!)
    for (let i = 0; i < 20; i++) {
      const tie = new SpaceFighter(this, this.game, 'enemy', i, i < 6, this.rnd);
      this.enemyFighters.push(tie);
      this.targets.push(tie);
    }

    // Add both Star Destroyer Bridge / Main Hull Core targets last so specific sub-targets always test first!
    for (const sd of this.starDestroyers) {
      if (sd.bridgeTarget) {
        sd.bridgeTarget.syncWorldPos();
        this.targets.push(sd.bridgeTarget);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Backward-Compatible & Fleet Helpers
  // --------------------------------------------------------------------------
  spawnShieldRipple(pos: THREE.Vector3, normal: THREE.Vector3, maxScale: number, dur: number) {
    this.shieldRipples.spawn(pos, normal, maxScale, dur);
  }

  isStarDestroyerDestroyed(): boolean {
    return this.sd1.destroyed && this.sd2.destroyed;
  }

  areSdShieldsUp(): boolean {
    return this.sd1.areShieldsUp() || this.sd2.areShieldsUp();
  }

  sdLocalToWorld(lx: number, ly: number, lz: number, out = new THREE.Vector3()): THREE.Vector3 {
    return this.sd1.localToWorld(lx, ly, lz, out);
  }

  sdLocalDirToWorld(dx: number, dy: number, dz: number, out = new THREE.Vector3()): THREE.Vector3 {
    return this.sd1.localDirToWorld(dx, dy, dz, out);
  }

  pickAliveStarDestroyer(): CapitalShip | null {
    const a = this.sd1.alive ? this.sd1 : null;
    const b = this.sd2.alive ? this.sd2 : null;
    if (a && b) return this.rnd() < 0.5 ? a : b;
    return a ?? b;
  }

  pickAliveAllianceCruiser(): CapitalShip | null {
    const a = this.ac1.alive ? this.ac1 : null;
    const b = this.ac2.alive ? this.ac2 : null;
    if (a && b) return this.rnd() < 0.5 ? a : b;
    return a ?? b;
  }

  pickAliveFrigatePos(): THREE.Vector3 | null {
    const f0 = this.frigates[0]?.alive ? this.frigates[0] : null;
    const f1 = this.frigates[1]?.alive ? this.frigates[1] : null;
    if (f0 && f1) return (this.rnd() < 0.5 ? f0 : f1).pos;
    return f0 ? f0.pos : f1 ? f1.pos : null;
  }

  pickAllyStrafeGoal(out: THREE.Vector3) {
    const sd = this.pickAliveStarDestroyer();
    const aliveFrigPos = this.pickAliveFrigatePos();
    if (sd && (!aliveFrigPos || this.rnd() < 0.72)) {
      sd.localToWorld((this.rnd() - 0.5) * 85, 28 + this.rnd() * 28, -95 + this.rnd() * 160, out);
      return;
    }
    if (aliveFrigPos) {
      out.copy(aliveFrigPos).add(_v1.set((this.rnd() - 0.5) * 34, 10 + this.rnd() * 16, (this.rnd() - 0.5) * 34));
      return;
    }
    out.copy(this.center).add(_v1.set((this.rnd() - 0.5) * 260, (this.rnd() - 0.5) * 80, (this.rnd() - 0.5) * 260));
  }

  pickEnemyStrafeGoal(out: THREE.Vector3) {
    const ac = this.pickAliveAllianceCruiser();
    if (ac) {
      ac.localToWorld((this.rnd() - 0.5) * 62, 16 + this.rnd() * 22, -75 + this.rnd() * 140, out);
      return;
    }
    out.copy(this.allianceCruiserPos).add(_v1.set((this.rnd() - 0.5) * 90, 18 + this.rnd() * 24, (this.rnd() - 0.5) * 90));
  }

  // --------------------------------------------------------------------------
  // Hangar Physics, Landing & Melee/Force Sabotage Public Hooks
  // --------------------------------------------------------------------------
  /** Returns exact world Y of the hangar floor deck if (x, z, fromY) is inside any alive capital ship's hangar/reactor! */
  hangarFloorAt(x: number, z: number, fromY: number): number | null {
    if (!this.group.visible) return null;
    for (let i = 0; i < this.capitalShips.length; i++) {
      const fy = this.capitalShips[i].hangarFloorAt(x, z, fromY);
      if (fy !== null) return fy;
    }
    return null;
  }

  /** Returns hangar metadata if `pos` is inside any alive capital ship's hangar bay, landing apron, or reactor chamber. */
  getHangarAt(pos: THREE.Vector3): HangarZoneInfo | null {
    if (!this.group.visible) return null;
    for (let i = 0; i < this.capitalShips.length; i++) {
      const cap = this.capitalShips[i];
      if (cap.isWorldPointInsideHangar(pos, 0)) {
        return {
          id: cap.id,
          shipName: cap.name,
          faction: cap.faction,
          floorY: cap.homePos.y + cap.hangarFloorLocalY,
          exitPos: cap.exitPosWorld.clone(),
          exitDir: cap.exitDirWorld.clone(),
          meltdownT: cap.meltdownT,
        };
      }
    }
    return null;
  }

  /** Keeps the on-foot player cleanly inside the hangar walls and blocked by the Blast Door until destroyed! */
  hangarPushOut(p: THREE.Vector3, r: number, ht: number): boolean {
    if (!this.group.visible) return false;
    let hit = false;
    for (let i = 0; i < this.capitalShips.length; i++) {
      if (this.capitalShips[i].hangarPushOut(p, r, ht)) hit = true;
    }
    return hit;
  }

  /** Melee / Lightsaber segment slash test against any capital ship's Blast Door or exposed Reactor Core! */
  hitHangarSegment(
    a: THREE.Vector3,
    b: THREE.Vector3,
    damage: number,
  ): { hit: boolean; point: THREE.Vector3; label: string; destroyed: boolean } | null {
    for (let i = 0; i < this.capitalShips.length; i++) {
      const res = this.capitalShips[i].hitSegment(a, b, damage, 0.9);
      if (res) return res;
    }
    return null;
  }

  /** Radial Force Push / Flash Lightning / thrown-prop damage test against Blast Doors & exposed Reactor Cores! */
  hitHangarRadius(center: THREE.Vector3, radius: number, damage: number): number {
    let count = 0;
    for (let i = 0; i < this.capitalShips.length; i++) {
      count += this.capitalShips[i].hitRadius(center, radius, damage);
    }
    return count;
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
    const domeGeo = new THREE.SphereGeometry(6800, 36, 24);
    const posAttr = domeGeo.attributes.position;
    const domeColors = new Float32Array(posAttr.count * 3);
    const cZenith = new THREE.Color(0x02050e);
    const cUpper = new THREE.Color(0x0a1838);
    const cHorizon = new THREE.Color(0x4d9be3);
    const cNadir = new THREE.Color(0x061124);

    for (let i = 0; i < posAttr.count; i++) {
      const ny = posAttr.getY(i) / 6800;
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
        const yNorm = u < -0.35 ? lerp(u, Math.abs(u), 0.35) : u;
        const theta = this.rnd() * Math.PI * 2;
        const rPlanar = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
        const rad = 2600 + this.rnd() * 1600;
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

  private buildImperialFrigates() {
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
      const dist = 480 + this.rnd() * 340;
      const radius = 9 + this.rnd() * 19;
      const geo = new THREE.IcosahedronGeometry(radius, 1);
      const pos = geo.attributes.position;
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

      // Keep wide clearance around ALL 4 Big Capital Ships, Hangar Approaches, and Both Frigates!
      for (const cap of this.capitalShips) {
        if (worldPos.distanceTo(cap.homePos) < 230 || worldPos.distanceTo(cap.exitPosWorld) < 165) {
          _v1.copy(worldPos).sub(this.center).setY(0);
          if (_v1.lengthSq() < 1e-3) _v1.set(1, 0, 0);
          _v1.normalize();
          worldPos.addScaledVector(_v1, 210);
        }
      }
      for (const frigPos of [this.escortFrigatePos, this.assaultFrigatePos]) {
        if (worldPos.distanceTo(frigPos) < 115) {
          _v1.copy(worldPos).sub(this.center).setY(0).normalize();
          worldPos.addScaledVector(_v1, 125);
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
  // Bounding Wedge / Hull / Asteroid Collision Test (Hangar Bays Carved Out!)
  // --------------------------------------------------------------------------
  shipCollision(pos: THREE.Vector3, radius = 3.5, outNormal?: THREE.Vector3): boolean {
    if (!this.group.visible) return false;
    if (pos.y < ORBIT_Y - 280 || pos.y > ORBIT_Y + 360) return false;

    // 1. All 4 Big Capital Ships (sd1, sd2, ac1, ac2) -- open hangar entrances & interiors carved out!
    for (let i = 0; i < this.capitalShips.length; i++) {
      if (this.capitalShips[i].containsHullPoint(pos, radius, outNormal)) {
        return true;
      }
    }

    // 2. Hostile Imperial Escort & Assault Frigates
    for (let i = 0; i < this.frigates.length; i++) {
      if (this.frigates[i].containsWorldPoint(pos, radius, outNormal)) {
        return true;
      }
    }

    // 3. Peripheral Orbital Asteroids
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

  zeroHangarLights() {
    this.game.borrowPointLight(2).intensity = 0;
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

    this.group.visible = altitude > 220;
    if (!this.group.visible) {
      this.zeroHangarLights();
    }

    if (this.spaceFactor < 0.55) {
      this.bgColor.copy(COL_SKY_LOW).lerp(COL_SKY_MID, this.spaceFactor / 0.55);
    } else {
      this.bgColor.copy(COL_SKY_MID).lerp(COL_SKY_SPACE, (this.spaceFactor - 0.55) / 0.45);
    }
    this.game.scene.background = this.bgColor;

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
          : lerp(0.96, 0.10, smoothstep(0.72, 1.0, sf));
    this.atmosphereDome.visible = domeOpacity > 0.004;
    this.atmosphereDomeMat.opacity = domeOpacity;

    _c1.copy(COL_FOG_LOW).lerp(COL_SKY_SPACE, sf);
    const fogFar = lerp(3200, 15000, sf);
    const fogDens = lerp(2.4 / Math.max(120, fogFar), 0.000005, smoothstep(0.65, 1.0, sf));
    this.game.setSceneFog(_c1, fogDens);

    if (this.cachedHemi) {
      this.cachedHemi.intensity = lerp(2.0, 0.85, sf);
      this.cachedHemi.color.copy(COL_HEMI_SKY_LOW).lerp(COL_HEMI_SKY_SPACE, sf);
      this.cachedHemi.groundColor.copy(COL_HEMI_GND_LOW).lerp(COL_HEMI_GND_SPACE, sf);
    }

    const starAlpha = smoothstep(0.12, 0.92, sf);
    this.starGroup.visible = starAlpha > 0.003;
    if (this.starGroup.visible) {
      this.starGroup.position.set(camPos.x, lerp(ORBIT_Y, camPos.y, 0.85), camPos.z);
      this.starFineMat.opacity = starAlpha * 0.92;
      this.starBrightMat.opacity = starAlpha;
      for (let i = 0; i < this.nebulaMats.length; i++) {
        this.nebulaMats[i].opacity = starAlpha * 0.06;
      }
    }

    const limbAlpha = smoothstep(0.32, 0.94, sf);
    this.planetLimbGroup.visible = limbAlpha > 0.004;
    if (this.planetLimbGroup.visible) {
      for (let i = 0; i < this.planetLimbMats.length; i++) {
        const entry = this.planetLimbMats[i];
        (entry.mat as THREE.MeshBasicMaterial).opacity = entry.baseOpacity * limbAlpha;
      }
    }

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
        _v2.crossVectors(up, fwd).normalize();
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

    if (altitude < 260) {
      this.upperAtmoToasted = false;
    }
    if (altitude < 480) {
      this.orbitToasted = false;
    }
    if (flyingShip) {
      if (altitude >= 350 && altitude < 620 && !this.upperAtmoToasted && !this.visitedSpace) {
        this.upperAtmoToasted = true;
        this.game.hud.toast('Upper Atmosphere - Keep climbing toward Meridian Orbit', '#9fd8ff');
      }
      if (altitude >= 660 && !this.orbitToasted) {
        this.orbitToasted = true;
        this.visitedSpace = true;
        this.game.hud.toast('Meridian Orbit - Multi-Capital Fleet Battle', '#6ff4ff');
      }
    }
    if (altitude < 330 && this.visitedSpace) {
      this.visitedSpace = false;
      this.upperAtmoToasted = false;
      this.orbitToasted = false;
      this.game.hud.toast('Atmospheric Re-Entry - Returning to Meridian Isle', '#ffb068');
    }
  }

  // --------------------------------------------------------------------------
  // Ongoing Space Battle Update (4 Capital Ships, 2 Frigates, 22 AI Starfighters)
  // --------------------------------------------------------------------------
  update(dt: number) {
    if (dt <= 0) return;

    const t = this.game.time;
    // Fast early-out when on foot on Meridian Isle / alternate modes and orbit battle is hidden
    if (!this.group.visible) {
      for (let i = 0; i < this.capitalShips.length; i++) {
        if (this.capitalShips[i].meltdownT > 0) {
          this.capitalShips[i].update(dt, t);
        }
      }
      return;
    }

    this.shieldRipples.update(dt);

    // Zero shared hangar interior light only if camera is not near any alive capital ship hangar (and not in hyperspace)
    const camPos = this.game.camera.position;
    let anyNearHangar = false;
    for (let i = 0; i < this.capitalShips.length; i++) {
      const cap = this.capitalShips[i];
      if (cap.alive && camPos.distanceToSquared(cap.hangarCenterWorld) < 165 * 165) {
        anyNearHangar = true;
        break;
      }
    }
    if (!anyNearHangar && !this.game.hyperspace?.isInTunnel()) {
      this.game.borrowPointLight(2).intensity = 0;
    }

    // 1. Update ALL 4 Big Capital Ships (hangar lights, reactor rings, 20s meltdowns & explosions)
    for (let i = 0; i < this.capitalShips.length; i++) {
      this.capitalShips[i].update(dt, t);
    }

    // 2. Update both Imperial Escort Frigates & rotating asteroids
    const alPulse = 0.92 + Math.sin(t * 31 + 1.4) * 0.08;
    for (let i = 0; i < this.frigates.length; i++) {
      this.frigates[i].update(dt, alPulse);
    }
    for (let i = 0; i < this.asteroids.length; i++) {
      const ast = this.asteroids[i];
      ast.mesh.rotateOnAxis(ast.rotAxis, ast.rotSpeed * dt);
    }

    // 3. Heavy Capital-Ship Turbolaser Salvos firing back and forth between BOTH Star Destroyers & BOTH Cruisers!
    const playerFlying = this.game.player?.mode === 'ship' && this.game.ship?.state === 'flying';
    const playerInsideAnyHangar = this.getHangarAt(this.game.focusPos()) !== null;
    const playerOutInOrbit = playerFlying && this.inSpace && !playerInsideAnyHangar;

    if (this.group.visible) {
      this.sdSalvoCD -= dt;
      if (this.sdSalvoCD <= 0) {
        this.fireStarDestroyerTurbolaser();
      }

      this.frigateSalvoCD -= dt;
      if (this.frigateSalvoCD <= 0) {
        this.fireImperialFrigateTurbolaser();
        this.frigateSalvoCD = 0.26 + this.rnd() * 0.22;
      }

      this.allianceSalvoCD -= dt;
      if (this.allianceSalvoCD <= 0) {
        this.fireAllianceTurbolaser();
        this.allianceSalvoCD = 0.12 + this.rnd() * 0.12;
      }
    }

    // Threatening green anti-starfighter flak bolts when flying close to either alive Star Destroyer
    if (playerOutInOrbit) {
      this.flakCD -= dt;
      if (this.flakCD <= 0) {
        this.flakCD = 0.85 + this.rnd() * 0.55;
        const ship = this.game.ship;
        let nearestSd: CapitalShip | null = null;
        let nearestD = 540;
        for (let i = 0; i < this.starDestroyers.length; i++) {
          const sd = this.starDestroyers[i];
          if (!sd.alive) continue;
          const d = ship.pos.distanceTo(sd.homePos);
          if (d < nearestD) {
            nearestD = d;
            nearestSd = sd;
          }
        }
        if (nearestSd && nearestSd.getRandomWorldTurbolaserMuzzle(_v1)) {
          const boltSpd = 415;
          const d = _v1.distanceTo(ship.pos);
          const aim = _v2
            .copy(ship.pos)
            .addScaledVector(ship.forward, ship.speed * (d / boltSpd) * 0.75)
            .add(_v3.set((this.rnd() - 0.5) * 14, (this.rnd() - 0.5) * 14, (this.rnd() - 0.5) * 14));
          const vel = aim.sub(_v1).normalize().multiplyScalar(boltSpd);
          this.game.bolts.fire(_v1, vel, 'enemy', {
            color: 0x42ff64,
            damage: 8,
            life: 2.1,
            length: 10,
            width: 2.2,
          });
          this.game.fx.flash(_v1, 0x4eff70, 3.2, 0.12);
          if (d < 420) this.game.audio.blaster(_v1);
        }
      }
    }

    // 4. Update all 22 AI Dogfighting Starfighters (10 Friendly A-Wings + 12 Hostile TIE Interceptors)
    for (let i = 0; i < this.friendlyFighters.length; i++) {
      this.friendlyFighters[i].update(dt, this.enemyFighters, this.visualBolts, playerOutInOrbit, 0);
    }
    let chasers = 0;
    for (let i = 0; i < this.enemyFighters.length; i++) {
      if (this.enemyFighters[i].update(dt, this.friendlyFighters, this.visualBolts, playerOutInOrbit, chasers)) {
        chasers++;
      }
    }

    // 5. Advance pooled capital & AI dogfight bolts
    this.updateVisualBolts(dt);
  }

  private fireStarDestroyerTurbolaser() {
    const shooter = this.pickAliveStarDestroyer();
    const targetCruiser = this.pickAliveAllianceCruiser();
    if (!shooter || !targetCruiser) {
      this.sdSalvoCD = 0.35;
      return;
    }

    if (!shooter.getRandomWorldTurbolaserMuzzle(_v1)) {
      this.sdSalvoCD = 0.35;
      return;
    }
    this.sdSalvoCD = 0.11 + this.rnd() * 0.12;

    targetCruiser.localToWorld(
      (this.rnd() - 0.5) * 58,
      (this.rnd() - 0.5) * 16 + 4,
      (this.rnd() - 0.5) * 160,
      _v2,
    );

    const dist = _v1.distanceTo(_v2);
    const speed = 540;
    const vel = _v3.copy(_v2).sub(_v1).divideScalar(Math.max(1, dist)).multiplyScalar(speed);

    this.visualBolts.spawn(_v1, vel, {
      color: 0x42ff64,
      length: 23,
      width: 3.3,
      life: dist / speed,
      role: 'cap_imp',
      impactOnExpire: true,
      impactColor: 0x5ee6ff,
    });

    if (this.game.camera.position.distanceToSquared(_v1) < 2000 * 2000) {
      this.game.fx.flash(_v1, 0x4eff72, 3.6, 0.11);
    }
  }

  private fireImperialFrigateTurbolaser() {
    const f0 = this.frigates[0]?.alive ? this.frigates[0] : null;
    const f1 = this.frigates[1]?.alive ? this.frigates[1] : null;
    const targetCruiser = this.pickAliveAllianceCruiser();
    if ((!f0 && !f1) || !targetCruiser) return;

    const shooter = f0 && f1 ? (this.rnd() < 0.5 ? f0 : f1) : (f0 ?? f1)!;
    if (!shooter.getRandomWorldMuzzle(_v1)) return;

    targetCruiser.localToWorld(
      (this.rnd() - 0.5) * 52,
      (this.rnd() - 0.5) * 14 + 3,
      (this.rnd() - 0.5) * 140,
      _v2,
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

    if (this.game.camera.position.distanceToSquared(_v1) < 2000 * 2000) {
      this.game.fx.flash(_v1, 0x4eff72, 3.0, 0.10);
    }
  }

  private fireAllianceTurbolaser() {
    const shooter = this.pickAliveAllianceCruiser();
    if (!shooter || !shooter.getRandomWorldTurbolaserMuzzle(_v1)) return;

    const targetSd = this.pickAliveStarDestroyer();
    const aliveFrigateIndices: number[] = [];
    for (let i = 0; i < this.frigates.length; i++) {
      if (this.frigates[i].alive) aliveFrigateIndices.push(i);
    }
    if (!targetSd && aliveFrigateIndices.length === 0) return;

    let targetFrigateIdx = -1;
    let sdShielded = false;
    if (aliveFrigateIndices.length > 0 && (!targetSd || this.rnd() < 0.28)) {
      targetFrigateIdx = aliveFrigateIndices[Math.floor(this.rnd() * aliveFrigateIndices.length)];
      const frig = this.frigates[targetFrigateIdx];
      _v2.set(
        frig.pos.x + (this.rnd() - 0.5) * 28,
        frig.pos.y + (this.rnd() - 0.5) * 12,
        frig.pos.z + (this.rnd() - 0.5) * 28,
      );
    } else if (targetSd) {
      const f = this.rnd();
      const maxW = lerp(82, 12, f);
      targetSd.localToWorld((this.rnd() * 2 - 1) * maxW, 6 + this.rnd() * 22, lerp(-130, 145, f), _v2);
      sdShielded = targetSd.areShieldsUp();
    }

    const dist = _v1.distanceTo(_v2);
    const speed = 520;
    const vel = _v3.copy(_v2).sub(_v1).divideScalar(Math.max(1, dist)).multiplyScalar(speed);
    const boltColor = this.rnd() < 0.68 ? 0xff443a : 0x46c8ff;

    this.visualBolts.spawn(_v1, vel, {
      color: boltColor,
      length: 22,
      width: 3.1,
      life: dist / speed,
      role: 'cap_all',
      damage: targetFrigateIdx >= 0 ? 2.0 : 0,
      impactOnExpire: true,
      impactColor: targetFrigateIdx >= 0 ? 0xff9a48 : sdShielded ? 0x62f2ff : 0xff7830,
      targetFrigateIdx,
    });

    if (this.game.camera.position.distanceToSquared(_v1) < 2000 * 2000) {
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

        if (b.targetFrigateIdx >= 0 && b.targetFrigateIdx < this.frigates.length) {
          const frig = this.frigates[b.targetFrigateIdx];
          if (frig.alive) {
            frig.chipDamageFromAlly(b.damage);
          } else {
            continue;
          }
        }

        if (b.impactOnExpire && this.group.visible && camPos.distanceToSquared(b.pos) < 2200 * 2200) {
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

      // Only lock onto interior Hangar Blast Doors / Reactor Cores when flying/standing in that hangar's approach!
      if ((t as { isHangarInterior?: boolean }).isHangarInterior) {
        const owner = (t as unknown as { owner: CapitalShip }).owner;
        if (!owner.isOriginInHangarApproach(origin)) continue;
      }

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

  visitEnemyShips(cb: (pos: THREE.Vector3, vel: THREE.Vector3, hitRadius: number, chasingPlayer: boolean) => void): void {
    if (!this.group.visible) return;
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (!t.alive || t.isCapitalPart) continue;
      cb(t.pos, t.vel, t.radius, false);
    }
  }

  hitTestBolt(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (b.team !== 'player' || !this.group.visible) return false;
    if (Math.max(from.y, to.y) < ORBIT_Y - 420) return false;

    const isMissile = b.kind === 'missile';

    // 1. Exact 3D box/cylinder hit test against Hangar Blast Doors & exposed Reactor Cores first!
    for (let i = 0; i < this.capitalShips.length; i++) {
      const hit = this.capitalShips[i].hitSegment(from, to, b.damage, isMissile ? 2.2 : 0.65);
      if (hit) return true;
    }

    // 2. Test Star Destroyer subsystems, hostile Imperial Escort Frigates & enemy space TIE Interceptors
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (!t.alive) continue;
      if (t === this.sd1.bridgeTarget || t === this.sd2.bridgeTarget) continue;
      if ((t as { isHangarInterior?: boolean }).isHangarInterior) {
        const owner = (t as unknown as { owner: CapitalShip }).owner;
        if (!owner.isOriginInHangarApproach(from) && !owner.isOriginInHangarApproach(to)) continue;
      }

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
        (t as { damage: (dmg: number, hit?: THREE.Vector3, ok?: boolean) => void }).damage(
          b.damage,
          to,
          isMissile,
        );
        return true;
      }
    }

    // 3. Test BOTH Star Destroyer Bridge / Main Hull Core targets
    for (let s = 0; s < this.starDestroyers.length; s++) {
      const sd = this.starDestroyers[s];
      const bridge = sd.bridgeTarget;
      if (!bridge || !bridge.alive) continue;

      let aimedAtSpecificSub = false;
      if (b.homing?.target && b.homing.target !== bridge && b.homing.target.alive) {
        aimedAtSpecificSub = true;
      } else if (!isMissile) {
        const spdSq = b.vel.lengthSq();
        if (spdSq > 1e-3) {
          _rayEnd.copy(to).addScaledVector(_boltDir.copy(b.vel).divideScalar(Math.sqrt(spdSq)), 68);
          for (let k = 0; k < sd.subsystems.length; k++) {
            const sub = sd.subsystems[k];
            if (sub.alive && distPointSeg3(sub.pos, from, _rayEnd).d <= sub.radius + 2.2) {
              aimedAtSpecificSub = true;
              break;
            }
          }
        }
      }

      if (!aimedAtSpecificSub) {
        const bridgeHitR = bridge.radius + (isMissile ? 5.5 : 1.5);
        if (distPointSeg3(bridge.pos, from, to).d <= bridgeHitR) {
          _hitNorm.copy(to).sub(bridge.pos);
          if (_hitNorm.lengthSq() < 1e-3) {
            sd.localDirToWorld(0, 0.55, 0.83, _hitNorm);
          }
          _hitNorm.normalize();
          sd.damageHull(b.damage, to, isMissile, _hitNorm);
          return true;
        }
      }
    }

    // 4. Direct hull hits along either alive Imperial Escort / Assault Frigate
    for (let i = 0; i < this.frigates.length; i++) {
      const frig = this.frigates[i];
      if (frig.alive && frig.containsWorldPoint(to, isMissile ? 3.5 : 1.2)) {
        this.game.fx.burst(to, 0xff9840, isMissile ? 30 : 14, 13, { life: 0.34, gravity: 0 });
        frig.damage(b.damage);
        return true;
      }
    }

    // 5. Direct hull hits anywhere on EITHER Imperial Star Destroyer (with hangar bays carved out!)
    for (let s = 0; s < this.starDestroyers.length; s++) {
      const sd = this.starDestroyers[s];
      if (sd.alive && sd.containsHullPoint(to, isMissile ? 3.5 : 1.0, _hitNorm)) {
        sd.damageHull(b.damage, to, isMissile, _hitNorm);
        return true;
      }
    }

    // 6. Stop player bolts cleanly with armor sparks when striking Alliance Cruiser hulls or orbital asteroids
    if (this.shipCollision(to, 0.6)) {
      this.game.fx.burst(to, 0x82dcff, 9, 9, { life: 0.24, gravity: 0 });
      return true;
    }

    return false;
  }

  getRadarContacts(): SpaceRadarContact[] {
    const out: SpaceRadarContact[] = [];
    for (let i = 0; i < this.enemyFighters.length; i++) {
      const f = this.enemyFighters[i];
      if (f.alive) out.push({ pos: f.pos, team: 'enemy', name: f.name });
    }
    for (let i = 0; i < this.friendlyFighters.length; i++) {
      const f = this.friendlyFighters[i];
      if (f.alive) out.push({ pos: f.pos, team: 'ally', name: f.name });
    }
    for (let i = 0; i < this.frigates.length; i++) {
      const fr = this.frigates[i];
      if (fr.alive) out.push({ pos: fr.pos, team: 'capital', name: fr.name });
    }
    for (let i = 0; i < this.starDestroyers.length; i++) {
      const sd = this.starDestroyers[i];
      if (sd.alive && sd.bridgeTarget?.alive) {
        out.push({ pos: sd.bridgeTarget.pos, team: 'capital', name: sd.name });
      }
    }
    return out;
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

    let sdSystems = 0;
    let sdSystemsTotal = 0;
    let sdHullSum = 0;
    let sdHullMaxSum = 0;
    for (let i = 0; i < this.starDestroyers.length; i++) {
      const sd = this.starDestroyers[i];
      sdSystemsTotal += sd.subsystems.length;
      sdHullMaxSum += sd.maxHull;
      if (sd.alive) {
        sdHullSum += sd.hull;
        for (let k = 0; k < sd.subsystems.length; k++) {
          if (sd.subsystems[k].alive) sdSystems++;
        }
      }
    }

    let frigatesAlive = 0;
    for (let i = 0; i < this.frigates.length; i++) {
      if (this.frigates[i].alive) frigatesAlive++;
    }

    const bothSdDestroyed = this.isStarDestroyerDestroyed();
    const sdHullPct =
      bothSdDestroyed || sdHullSum <= 0
        ? 0
        : Math.max(1, Math.min(100, Math.round((sdHullSum / sdHullMaxSum) * 100)));

    // Expose active 20-second reactor meltdown status (prioritizing any hangar the player is currently inside!)
    let activeMeltdown: { shipName: string; timeLeft: number; inside: boolean } | null = null;
    const focus = this.game.focusPos();
    for (let i = 0; i < this.capitalShips.length; i++) {
      const cap = this.capitalShips[i];
      if (cap.alive && cap.meltdownT > 0) {
        const inside = cap.isWorldPointInsideHangar(focus, 1.5);
        if (!activeMeltdown || inside || (!activeMeltdown.inside && cap.meltdownT < activeMeltdown.timeLeft)) {
          activeMeltdown = {
            shipName: cap.name,
            timeLeft: cap.meltdownT,
            inside,
          };
        }
      }
    }

    return {
      enemyFighters: enemyAlive,
      friendlyFighters: friendlyAlive,
      sdSystems,
      sdSystemsTotal,
      kills: this.kills,
      sdHullPct,
      sdDestroyed: bothSdDestroyed,
      frigatesAlive,
      frigatesTotal: this.frigates.length,
      activeMeltdown,
    };
  }
}
