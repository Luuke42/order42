import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/math';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * True 3D Spherical Body contract (opt-in via Game.activeSphericalBodies).
 * When active, player locomotion, hovercraft, starfighters, AI, and camera
 * operate smoothly in radial 3D space around any body (Tython or Moon Ashla).
 */
export interface SphericalBody {
  readonly id: 'tython' | 'ashla';
  readonly name: string;
  readonly center: THREE.Vector3;
  readonly radius: number;
  readonly oceanRadius: number;
  readonly gravity: number;
  readonly gravityRange: number;
  readonly atmosphereTop: number;
  surfaceRadiusAt(dir: THREE.Vector3): number;
  walkableRadiusAt(dir: THREE.Vector3): number;
  isWaterAt(dir: THREE.Vector3): boolean;
}

export interface DominantSphericalResult {
  body: SphericalBody;
  up: THREE.Vector3;
  dist: number;
  surfaceR: number;
  walkableR: number;
  alt: number;
  walkableAlt: number;
  gravityStrength: number;
}

// ---------------------------------------------------------------------------
// Planet Tython (R = 2600m -> 5.2 km diameter / 16.34 km circumference)
// North Pole (lat = +90) sits at world (0, 0, 0) with radial up = (0, 1, 0).
// ---------------------------------------------------------------------------
export const TYTHON_SPHERE_RADIUS = 2600;
export const TYTHON_SPHERE_CENTER = new THREE.Vector3(0, -TYTHON_SPHERE_RADIUS, 0);

// Tidally locked landable spherical Moon Ashla (~5.42 km center-to-center -> ~2.46 km space gap)
export const TYTHON_ASHLA_RADIUS = 360;
export const TYTHON_ASHLA_CENTER = new THREE.Vector3(1650, 2350, -1450);

/** Unit normal on Ashla pointing directly toward Tython's center (location of the Whills Obelisk Sanctuary). */
export const TYTHON_ASHLA_SANCTUARY_DIR = new THREE.Vector3()
  .subVectors(TYTHON_SPHERE_CENTER, TYTHON_ASHLA_CENTER)
  .normalize();

// Scratch vectors for zero-allocation hot-path helpers
const _sEast = new THREE.Vector3();
const _sNorth = new THREE.Vector3();
const _sFwd = new THREE.Vector3();
const _sLocalX = new THREE.Vector3();
const _sUp = new THREE.Vector3();
const _sMat = new THREE.Matrix4();
const _sQuat = new THREE.Quaternion();
const _sWorldUp = new THREE.Vector3(0, 1, 0);
const _sFallbackAxis = new THREE.Vector3(1, 0, 0);
const _sTmpDir = new THREE.Vector3();
const _sTmpDiff = new THREE.Vector3();
const _sNormEast = new THREE.Vector3();
const _sNormNorth = new THREE.Vector3();
const _sNormProbe = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Zero-Allocation Spherical Coordinate & Parallel-Transport Math Helpers
// ---------------------------------------------------------------------------

/** Convert geographic (latDeg in [-90..90], lonDeg in [-180..180]) to unit radial vector. */
export function latLonToDir(latDeg: number, lonDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const cLat = Math.cos(lat);
  return out.set(cLat * Math.sin(lon), Math.sin(lat), cLat * Math.cos(lon)).normalize();
}

/** Convert unit radial vector to geographic degrees (latDeg, lonDeg). */
export function dirToLatLon(dir: THREE.Vector3): { latDeg: number; lonDeg: number } {
  const ny = clamp(dir.y, -1, 1);
  return {
    latDeg: Math.asin(ny) * RAD2DEG,
    lonDeg: Math.atan2(dir.x, dir.z) * RAD2DEG,
  };
}

/**
 * Stable orthonormal tangent basis (east, north) at radial unit vector `dir`.
 * Continuity at North Pole (0,1,0): east = (1,0,0), north = (0,0,-1) so south = (0,0,+1) matches Three.js +Z.
 */
export function surfaceBasis(
  dir: THREE.Vector3,
  outEast: THREE.Vector3,
  outNorth: THREE.Vector3,
): void {
  if (Math.abs(dir.y) > 0.9995) {
    outEast.set(1, 0, 0);
    outNorth.set(0, 0, dir.y >= 0 ? -1 : 1);
    return;
  }
  outEast.crossVectors(_sWorldUp, dir).normalize();
  outNorth.crossVectors(dir, outEast).normalize();
}

/** World position on a body's visual surface along unit direction `dir` plus optional radial altitude. */
export function surfacePos(
  body: SphericalBody,
  dir: THREE.Vector3,
  extraAlt = 0,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const r = body.surfaceRadiusAt(dir) + extraAlt;
  return out.copy(dir).multiplyScalar(r).add(body.center);
}

/** World position on a body's walkable surface (includes raised daises/pads) along `dir` + `extraAlt`. */
export function walkablePos(
  body: SphericalBody,
  dir: THREE.Vector3,
  extraAlt = 0,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const r = body.walkableRadiusAt(dir) + extraAlt;
  return out.copy(dir).multiplyScalar(r).add(body.center);
}

/**
 * Zero-allocation finite-difference walkable surface normal on `body` at unit radial `dir`.
 * Accurately tracks terrain hills, beveled stone approaches, and flat horizontal stair treads
 * while filtering out abrupt vertical stair risers.
 */
export function walkableNormalAt(
  body: SphericalBody,
  dir: THREE.Vector3,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  surfaceBasis(dir, _sNormEast, _sNormNorth);
  const eps = 0.24;
  const stepAng = eps / Math.max(10, body.radius);
  const r0 = body.walkableRadiusAt(dir);

  _sNormProbe.copy(dir).addScaledVector(_sNormEast, stepAng).normalize();
  const rEp = body.walkableRadiusAt(_sNormProbe);
  _sNormProbe.copy(dir).addScaledVector(_sNormEast, -stepAng).normalize();
  const rEm = body.walkableRadiusAt(_sNormProbe);

  _sNormProbe.copy(dir).addScaledVector(_sNormNorth, stepAng).normalize();
  const rNp = body.walkableRadiusAt(_sNormProbe);
  _sNormProbe.copy(dir).addScaledVector(_sNormNorth, -stepAng).normalize();
  const rNm = body.walkableRadiusAt(_sNormProbe);

  const wEp = 1 - smoothstep(0.24, 0.52, Math.abs(rEp - r0));
  const wEm = 1 - smoothstep(0.24, 0.52, Math.abs(rEm - r0));
  const wESum = wEp + wEm;
  let slopeE = wESum > 1e-4 ? (wEp * (rEp - r0) + wEm * (r0 - rEm)) / (wESum * eps) : 0;

  const wNp = 1 - smoothstep(0.24, 0.52, Math.abs(rNp - r0));
  const wNm = 1 - smoothstep(0.24, 0.52, Math.abs(rNm - r0));
  const wNSum = wNp + wNm;
  let slopeN = wNSum > 1e-4 ? (wNp * (rNp - r0) + wNm * (r0 - rNm)) / (wNSum * eps) : 0;

  slopeE = clamp(slopeE, -0.88, 0.88);
  slopeN = clamp(slopeN, -0.88, 0.88);
  return out
    .copy(dir)
    .addScaledVector(_sNormEast, -slopeE)
    .addScaledVector(_sNormNorth, -slopeN)
    .normalize();
}

/**
 * Compute unit radial direction at a local tangent offset (eastM, southM) from `anchorDir` on `body`.
 * Local +X = east, local +Z = south (matching Three.js yaw=0 facing +Z at North Pole).
 */
export function offsetDirOnSphere(
  body: SphericalBody,
  anchorDir: THREE.Vector3,
  eastM: number,
  southM: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  surfaceBasis(anchorDir, _sEast, _sNorth);
  const invR = 1 / body.radius;
  return out
    .copy(anchorDir)
    .addScaledVector(_sEast, eastM * invR)
    .addScaledVector(_sNorth, -southM * invR)
    .normalize();
}

/** Compute world position at local tangent offset (eastM, southM) and radial offset `upM` above walkable/surface. */
export function offsetPosOnSphere(
  body: SphericalBody,
  anchorDir: THREE.Vector3,
  eastM: number,
  southM: number,
  upM = 0,
  useWalkable = false,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const d = offsetDirOnSphere(body, anchorDir, eastM, southM, _sTmpDir);
  const r = (useWalkable ? body.walkableRadiusAt(d) : body.surfaceRadiusAt(d)) + upM;
  return out.copy(d).multiplyScalar(r).add(body.center);
}

/**
 * Orient any Three.js Object3D so local +Y aligns with radial up `(pos - center).normalize()`
 * and local +Z points along tangent heading `yaw` (yaw = 0 -> south / +Z at North Pole).
 */
export function alignGroupToSphere(
  obj: THREE.Object3D,
  center: THREE.Vector3,
  pos: THREE.Vector3,
  yaw = 0,
): void {
  _sUp.subVectors(pos, center).normalize();
  surfaceBasis(_sUp, _sEast, _sNorth);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  // Local +Z = fwd = south * cos(yaw) + east * sin(yaw)
  _sFwd.set(
    -_sNorth.x * cy + _sEast.x * sy,
    -_sNorth.y * cy + _sEast.y * sy,
    -_sNorth.z * cy + _sEast.z * sy,
  ).normalize();
  // Local +X = up x fwd (right-handed basis matching Three.js rotateY(yaw))
  _sLocalX.crossVectors(_sUp, _sFwd).normalize();
  _sFwd.crossVectors(_sLocalX, _sUp).normalize();
  _sMat.makeBasis(_sLocalX, _sUp, _sFwd);
  obj.position.copy(pos);
  obj.quaternion.setFromRotationMatrix(_sMat);
}

/** Build a quaternion aligning local +Y with `up` and local +Z with tangent unit vector `fwd`. */
export function quatFromUpForward(
  up: THREE.Vector3,
  fwd: THREE.Vector3,
  out = new THREE.Quaternion(),
): THREE.Quaternion {
  _sFwd.copy(fwd).addScaledVector(up, -fwd.dot(up));
  if (_sFwd.lengthSq() < 1e-8) {
    surfaceBasis(up, _sEast, _sNorth);
    _sFwd.copy(_sNorth).negate();
  } else {
    _sFwd.normalize();
  }
  _sLocalX.crossVectors(up, _sFwd).normalize();
  _sFwd.crossVectors(_sLocalX, up).normalize();
  _sMat.makeBasis(_sLocalX, up, _sFwd);
  return out.setFromRotationMatrix(_sMat);
}

/**
 * Parallel-transport orthonormal tangent basis `(fwd, right)` from `prevUp` to `newUp`
 * via minimal-arc quaternion rotation (zero gimbal lock across poles or equator!).
 * Handedness: `right = fwd x newUp` (matches camera.ts / player.ts screen-right convention).
 */
export function parallelTransportBasis(
  prevUp: THREE.Vector3,
  newUp: THREE.Vector3,
  fwd: THREE.Vector3,
  right: THREE.Vector3,
): void {
  const dot = clamp(prevUp.dot(newUp), -1, 1);
  if (dot < 0.9999999) {
    if (dot > -0.9999) {
      _sQuat.setFromUnitVectors(prevUp, newUp);
      fwd.applyQuaternion(_sQuat);
    } else {
      _sQuat.setFromAxisAngle(_sFallbackAxis, Math.PI);
      fwd.applyQuaternion(_sQuat);
    }
  }
  // Project strictly orthogonal to newUp & re-orthonormalize
  fwd.addScaledVector(newUp, -fwd.dot(newUp));
  if (fwd.lengthSq() < 1e-8) {
    surfaceBasis(newUp, _sEast, _sNorth);
    fwd.copy(_sNorth).negate();
  } else {
    fwd.normalize();
  }
  right.crossVectors(fwd, newUp).normalize();
}

/** Great-circle arc distance in meters between two unit directions on `body`. */
export function greatCircleArcMeters(
  body: SphericalBody,
  dirA: THREE.Vector3,
  dirB: THREE.Vector3,
): number {
  const d = clamp(dirA.dot(dirB), -1, 1);
  return Math.acos(d) * body.radius;
}

/** Resolve the dominant gravitational SphericalBody for a world position (zero allocations when `out` is provided). */
export function resolveDominantSphericalBody(
  pos: THREE.Vector3,
  bodies: readonly SphericalBody[],
  out?: DominantSphericalResult,
): DominantSphericalResult | null {
  if (bodies.length === 0) return null;
  let bestBody = bodies[0];
  let bestScore = -1;
  let bestDist = Infinity;

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const d = pos.distanceTo(b.center);
    let score = 0;
    if (d <= b.gravityRange) {
      const ratio = Math.max(0.5, d / b.radius);
      const fade = 1 - smoothstep(b.gravityRange * 0.72, b.gravityRange, d);
      score = (b.gravity / (ratio * ratio)) * Math.max(0.05, fade);
    }
    if (score > bestScore || (score === bestScore && d - b.radius < bestDist - bestBody.radius)) {
      bestScore = score;
      bestBody = b;
      bestDist = d;
    }
  }

  const up = out ? out.up : new THREE.Vector3();
  up.subVectors(pos, bestBody.center);
  const dist = up.length();
  if (dist > 1e-4) up.divideScalar(dist);
  else up.set(0, 1, 0);

  const surfaceR = bestBody.surfaceRadiusAt(up);
  const walkableR = bestBody.walkableRadiusAt(up);
  const alt = dist - surfaceR;
  const walkableAlt = dist - walkableR;
  const gravFade = 1 - smoothstep(bestBody.gravityRange * 0.78, bestBody.gravityRange, dist);
  const gravityStrength = dist <= bestBody.gravityRange ? bestBody.gravity * gravFade : 0;

  if (out) {
    out.body = bestBody;
    out.dist = dist;
    out.surfaceR = surfaceR;
    out.walkableR = walkableR;
    out.alt = alt;
    out.walkableAlt = walkableAlt;
    out.gravityStrength = gravityStrength;
    return out;
  }
  return {
    body: bestBody,
    up,
    dist,
    surfaceR,
    walkableR,
    alt,
    walkableAlt,
    gravityStrength,
  };
}

// ---------------------------------------------------------------------------
// Widely-Spaced Spherical POI Registry on Tython (R = 2600m)
// ---------------------------------------------------------------------------

export interface TythonSpherePoiDef {
  readonly id: string;
  readonly name: string;
  readonly shortLabel: string;
  readonly latDeg: number;
  readonly lonDeg: number;
  readonly dir: THREE.Vector3;
  readonly elev: number;
  readonly innerArcM: number;
  readonly outerArcM: number;
  readonly kind: 'temple' | 'base' | 'town' | 'spaceport' | 'landmark' | 'moon';
  readonly hasAtpt?: boolean;
}

function makePoi(
  id: string,
  name: string,
  shortLabel: string,
  latDeg: number,
  lonDeg: number,
  elev: number,
  innerArcM: number,
  outerArcM: number,
  kind: TythonSpherePoiDef['kind'],
  hasAtpt?: boolean,
): TythonSpherePoiDef {
  return {
    id,
    name,
    shortLabel,
    latDeg,
    lonDeg,
    dir: latLonToDir(latDeg, lonDeg),
    elev,
    innerArcM,
    outerArcM,
    kind,
    hasAtpt,
  };
}

export const POI_HOME = makePoi('mace_home', "Mace's Cliffside Sanctuary", 'SANCTUARY HOME', 89.4, -35, 26, 28, 64, 'base');
export const POI_REBEL_BASE = makePoi('rebel_base', 'Mace Sanctuary & Rebel Base', 'REBEL BASE', 86.2, 15, 26, 74, 138, 'base');
export const POI_FIRST_TEMPLE = makePoi('first_temple', 'Kaleth First Jedi Temple', 'JEDI TEMPLE', 65.0, -55, 42, 42, 92, 'temple');
export const POI_SEEING_STONE = makePoi('seeing_stone', 'Tython Seeing Stone Summit', 'SEEING STONE', 62.5, 62, 132, 26, 68, 'temple');
export const POI_PODRACE_START = makePoi('podrace_start', 'Podrace Canyon Start', 'PODRACE CANYON', 50.0, 10, 22, 32, 68, 'landmark');
export const POI_ATAT_CLIFF = makePoi('atat_cliff', 'Western Storm Cliffs', 'STORM CLIFFS', 44.0, -115, 24, 56, 114, 'landmark');
export const POI_WHILLS_TEMPLE = makePoi('whills_temple', 'Whills Sanctuary Temple', 'WHILLS TEMPLE', 40.0, -158, 56, 44, 96, 'temple');
export const POI_SITH_TEMPLE = makePoi('sith_temple', 'Ancient Sith Temple', 'SITH TEMPLE', 30.0, 125, 34, 44, 96, 'temple');
export const POI_VENATOR_WRECK = makePoi('venator_wreck', 'Crashed Republic Venator', 'VENATOR WRECK', 18.0, -78, 36, 72, 152, 'landmark');
export const POI_MONOLITH = makePoi('monolith', 'Far-Side Monolith Summit', 'MONOLITH', -52.0, 165, 138, 44, 96, 'temple');

// Additional exploration landmarks
export const POI_RELAY_SPIRE = makePoi('relay_spire', 'Imperial Relay Spire', 'RELAY SPIRE', 10.0, -15, 76, 36, 86, 'landmark');
export const POI_LIGHTHOUSE = makePoi('lighthouse', 'Tython Coastal Lighthouse', 'LIGHTHOUSE', 68.0, 12, 20, 26, 64, 'landmark');
export const POI_STONE_CIRCLE = makePoi('stone_circle', 'Ancient Standing Stone Circle', 'STONE CIRCLE', 48.0, 95, 40, 32, 74, 'landmark');
export const POI_WATERFALL_SHRINE = makePoi('waterfall_shrine', 'Kaleth Falls Meditation Shrine', 'FALLS SHRINE', 72.0, -32, 34, 28, 66, 'temple');
export const POI_SUNKEN_AQUEDUCT = makePoi('sunken_aqueduct', "Ancient Je'daii Aqueduct", 'AQUEDUCT', 57.0, 28, 28, 30, 68, 'landmark');
export const POI_LAAT_CRASH = makePoi('laat_crash', 'Downed Republic LAAT/i Gunship', 'LAAT WRECK', 46.5, -52, 30, 28, 66, 'landmark');
export const POI_CRYSTAL_ARCH = makePoi('crystal_arch', 'Kyber Crystal Arch Canyon', 'CRYSTAL ARCH', 35.0, 92, 46, 30, 70, 'landmark');
export const POI_WATCHTOWER_CITADEL = makePoi('watchtower_citadel', "Highland Je'daii Watchtower", 'WATCHTOWER', 53.0, -88, 62, 30, 70, 'temple');
export const POI_HIGHLAND_VILLAGE = makePoi('highland_village', 'Tythos Highland Village', 'HIGHLAND VILLAGE', 31.0, 58, 22, 40, 82, 'landmark');

// 5 Liberatable Imperial-Occupied Towns distributed across all continents (~1.5 km to ~5.1 km from Base)
export const POI_TOWNS: readonly TythonSpherePoiDef[] = [
  makePoi('coastal_port', 'Coastal Port Village', 'COASTAL PORT', 54.0, 46, 15, 46, 94, 'town'),
  makePoi('canyon_refinery', 'Canyon Refinery Town', 'CANYON REFINERY', 36.0, -25, 28, 46, 94, 'town'),
  makePoi('northern_mining', 'Northern Mining Settlement', 'MINING SETTLEMENT', 24.0, 78, 36, 46, 94, 'town', true),
  makePoi('southern_harbor', 'Southern Archipelago Harbor', 'SOUTHERN HARBOR', -8.0, 18, 16, 46, 94, 'town', true),
  makePoi('western_outpost', 'Western Highland Garrison', 'WESTERN GARRISON', -24.0, -64, 42, 46, 94, 'town', true),
];

// 3 Liberatable Imperial Spaceports across Eastern Rim, Southern Strait, and Far-Side Meridian
export const POI_SPACEPORTS: readonly TythonSpherePoiDef[] = [
  makePoi('east_spaceport', 'Eastern Rim Imperial Spaceport', 'EAST SPACEPORT', 12.0, 155, 28, 66, 134, 'spaceport'),
  makePoi('south_spaceport', 'Southern Strait Imperial Spaceport', 'SOUTH SPACEPORT', -32.0, 68, 22, 66, 134, 'spaceport'),
  makePoi('far_spaceport', 'Far-Side Meridian Spaceport', 'FAR SPACEPORT', -18.0, -142, 30, 66, 134, 'spaceport'),
];

export const ALL_TYTHON_SPHERE_POIS: readonly TythonSpherePoiDef[] = [
  POI_HOME,
  POI_REBEL_BASE,
  POI_FIRST_TEMPLE,
  POI_SEEING_STONE,
  POI_PODRACE_START,
  POI_ATAT_CLIFF,
  POI_WHILLS_TEMPLE,
  POI_SITH_TEMPLE,
  POI_VENATOR_WRECK,
  POI_MONOLITH,
  POI_RELAY_SPIRE,
  POI_LIGHTHOUSE,
  POI_STONE_CIRCLE,
  POI_WATERFALL_SHRINE,
  POI_SUNKEN_AQUEDUCT,
  POI_LAAT_CRASH,
  POI_CRYSTAL_ARCH,
  POI_WATCHTOWER_CITADEL,
  POI_HIGHLAND_VILLAGE,
  ...POI_TOWNS,
  ...POI_SPACEPORTS,
];

export interface TythonSphereRiver {
  readonly id: string;
  readonly widthM: number;
  readonly depthM: number;
  readonly points: readonly THREE.Vector3[];
}

export const TYTHON_SPHERE_RIVERS: readonly TythonSphereRiver[] = [
  {
    id: 'kaleth_river',
    widthM: 18,
    depthM: 4.8,
    points: [
      latLonToDir(69.5, -48),
      latLonToDir(72.0, -35),
      latLonToDir(73.8, -18),
      latLonToDir(72.4, -2),
      latLonToDir(69.5, 14),
    ],
  },
  {
    id: 'aqueduct_river',
    widthM: 16,
    depthM: 4.6,
    points: [
      latLonToDir(61.5, 44),
      latLonToDir(58.8, 35),
      latLonToDir(57.0, 28),
      latLonToDir(54.2, 21),
      latLonToDir(50.2, 26),
    ],
  },
  {
    id: 'crystal_gorge_river',
    widthM: 17,
    depthM: 5.0,
    points: [
      latLonToDir(35.5, 108),
      latLonToDir(35.0, 95),
      latLonToDir(33.2, 79),
      latLonToDir(31.2, 62),
      latLonToDir(29.8, 52),
    ],
  },
  {
    id: 'western_canyon_river',
    widthM: 19,
    depthM: 5.2,
    points: [
      latLonToDir(47.0, -68),
      latLonToDir(44.2, -82),
      latLonToDir(40.5, -94),
      latLonToDir(35.5, -104),
      latLonToDir(30.0, -112),
    ],
  },
];

interface MountainRangeSpec {
  readonly a: THREE.Vector3;
  readonly b: THREE.Vector3;
  readonly halfWidthM: number;
  readonly ridgeBoost: number;
  readonly freq: number;
  readonly minDot: number;
}

const TYTHON_MOUNTAIN_RANGES: readonly MountainRangeSpec[] = (
  [
    [latLonToDir(69, -66), latLonToDir(53, -94), 210, 74, 15.0],
    [latLonToDir(40, 84), latLonToDir(18, 114), 235, 84, 13.5],
    [latLonToDir(-26, 154), latLonToDir(-49, 169), 245, 90, 12.8],
  ] as const
).map(([a, b, halfWidthM, ridgeBoost, freq]) => {
  const mid = new THREE.Vector3().addVectors(a, b).normalize();
  const halfSpan = a.angleTo(b) * 0.5 + (halfWidthM + 120) / TYTHON_SPHERE_RADIUS;
  return {
    a,
    b,
    halfWidthM,
    ridgeBoost,
    freq,
    minDot: Math.cos(Math.min(Math.PI * 0.9, halfSpan)),
  };
});

interface RiverSegPrecomp {
  readonly a: THREE.Vector3;
  readonly b: THREE.Vector3;
  readonly widthM: number;
  readonly depthM: number;
  readonly minDot: number;
}

const TYTHON_RIVER_SEGMENTS: readonly RiverSegPrecomp[] = (() => {
  const out: RiverSegPrecomp[] = [];
  for (const rv of TYTHON_SPHERE_RIVERS) {
    for (let i = 0; i < rv.points.length - 1; i++) {
      const a = rv.points[i];
      const b = rv.points[i + 1];
      const mid = new THREE.Vector3().addVectors(a, b).normalize();
      const ang = a.angleTo(mid) + (rv.widthM * 1.8) / TYTHON_SPHERE_RADIUS;
      void mid;
      out.push({
        a,
        b,
        widthM: rv.widthM,
        depthM: rv.depthM,
        minDot: Math.cos(Math.min(Math.PI * 0.5, ang * 2.2)),
      });
    }
  }
  return out;
})();

// 5 Expansive Continents across the 5.2 km sphere (unit centers + angular radii in radians)
const CONTINENT_CENTERS: readonly { dir: THREE.Vector3; innerRad: number; outerRad: number; elevBoost: number; minDot: number }[] = [
  // 1. Northern Sanctuary Continent (covers North Pole, Home, Base, First Temple, Seeing Stone, Podrace, AT-AT, Whills)
  { dir: latLonToDir(64, -18), innerRad: 0.42, outerRad: 0.96, elevBoost: 24 },
  // 2. Eastern Volcanic & Sith Highlands (Sith Temple, Mining Settlement, Eastern Spaceport, Stone Circle)
  { dir: latLonToDir(22, 118), innerRad: 0.34, outerRad: 0.78, elevBoost: 28 },
  // 3. Western Canyon & Venator Badlands (Venator Wreck, Relay Spire, Western Garrison)
  { dir: latLonToDir(8, -68), innerRad: 0.30, outerRad: 0.74, elevBoost: 26 },
  // 4. Equatorial & Southern Archipelago Continent (Southern Harbor, Southern Strait Spaceport)
  { dir: latLonToDir(-20, 40), innerRad: 0.28, outerRad: 0.68, elevBoost: 20 },
  // 5. Far-Side Obsidian & Monolith Polar Continent (Act IV Monolith, Far-Side Spaceport)
  { dir: latLonToDir(-42, 172), innerRad: 0.34, outerRad: 0.78, elevBoost: 34 },
].map((c) => ({ ...c, minDot: Math.cos(Math.min(Math.PI, c.outerRad + 0.24)) }));

// 3.8 km Closed Spherical Podrace Canyon Circuit around lat +50, lon +10 (16 control points)
export const TYTHON_PODRACE_SPHERE_DIRS: readonly THREE.Vector3[] = (() => {
  const lat0 = 50.0;
  const lon0 = 10.0;
  // Loop of radius ~13 deg lat/lon (~590m radius -> ~3.8 km circumference!)
  const offsets: [number, number][] = [
    [0.0, 0.0],
    [-2.4, 5.2],
    [-6.0, 10.2],
    [-10.4, 13.0],
    [-14.8, 12.2],
    [-18.0, 7.6],
    [-19.2, 1.4],
    [-18.2, -5.2],
    [-15.2, -10.4],
    [-10.6, -12.6],
    [-5.6, -11.4],
    [-1.4, -7.8],
    [1.8, -3.4],
    [2.6, 1.6],
  ];
  return offsets.map(([dLat, dLon]) => latLonToDir(lat0 + dLat, lon0 + dLon));
})();

// ---------------------------------------------------------------------------
// Walkable Raised Platform Registry (Daises, Ziggurats, Houses, Landing Pads)
// ---------------------------------------------------------------------------

interface WalkableDeck {
  readonly dir: THREE.Vector3;
  readonly shape: 'disc' | 'box';
  readonly topArcM: number;
  readonly outerArcM: number;
  readonly halfEastM: number;
  readonly halfSouthM: number;
  readonly bevelM: number;
  readonly elevOffset: number;
  readonly baseElev: number;
  readonly east: THREE.Vector3;
  readonly north: THREE.Vector3;
  // Precomputed cosine threshold for ultra-fast dot-product culling
  readonly minDot: number;
}

const TYTHON_WALKABLE_DECKS: WalkableDeck[] = [];

function registerWalkableDisc(dir: THREE.Vector3, topArcM: number, outerArcM: number, baseElev: number, elevOffset: number): void {
  const east = new THREE.Vector3();
  const north = new THREE.Vector3();
  surfaceBasis(dir, east, north);
  const maxAng = (outerArcM + 4) / TYTHON_SPHERE_RADIUS;
  TYTHON_WALKABLE_DECKS.push({
    dir: dir.clone().normalize(),
    shape: 'disc',
    topArcM,
    outerArcM,
    halfEastM: topArcM,
    halfSouthM: topArcM,
    bevelM: outerArcM - topArcM,
    elevOffset,
    baseElev,
    east,
    north,
    minDot: Math.cos(maxAng),
  });
}

function registerWalkableBox(
  dir: THREE.Vector3,
  halfEastM: number,
  halfSouthM: number,
  bevelM: number,
  baseElev: number,
  elevOffset: number,
): void {
  const east = new THREE.Vector3();
  const north = new THREE.Vector3();
  surfaceBasis(dir, east, north);
  const maxR = Math.hypot(halfEastM + bevelM, halfSouthM + bevelM);
  const maxAng = (maxR + 4) / TYTHON_SPHERE_RADIUS;
  TYTHON_WALKABLE_DECKS.push({
    dir: dir.clone().normalize(),
    shape: 'box',
    topArcM: maxR,
    outerArcM: maxR,
    halfEastM,
    halfSouthM,
    bevelM,
    elevOffset,
    baseElev,
    east,
    north,
    minDot: Math.cos(maxAng),
  });
}

// Rebel Base pad tangent offsets (eastM, southM) matching REBEL_BASE_FLEET in tythonWorld.ts
export const REBEL_BASE_PAD_OFFSETS: readonly [number, number][] = [
  [0, 0],
  [22, -6],
  [-20, -18],
  [38, -24],
  [-36, -34],
  [16, -36],
  [-10, -44],
  [34, -46],
];

// Populate all walkable stone daises, ziggurats, house floors, stairs, altar & landing pad decks
(function initWalkableDecks(): void {
  // 1. Mace's Cliffside Sanctuary Home floor (r=8.2..8.9, +0.525) & outer stone step ring (r=8.9..9.4, +0.22)
  registerWalkableDisc(POI_HOME.dir, 8.2, 8.95, POI_HOME.elev, 0.525);
  registerWalkableDisc(POI_HOME.dir, 8.9, 9.5, POI_HOME.elev, 0.22);

  // 2. All 8 Rebel Base landing pads (r=8.5..9.4, +0.45)
  for (const [ex, sz] of REBEL_BASE_PAD_OFFSETS) {
    const padDir = offsetDirOnSphere(
      { radius: TYTHON_SPHERE_RADIUS } as SphericalBody,
      POI_REBEL_BASE.dir,
      ex,
      sz,
      new THREE.Vector3(),
    );
    registerWalkableDisc(padDir, 8.5, 9.6, POI_REBEL_BASE.elev, 0.45);
  }

  // 3. First Temple circular stone dais (Cylinder rTop=24, rBot=27, top=+1.4)
  registerWalkableDisc(POI_FIRST_TEMPLE.dir, 24.0, 27.0, POI_FIRST_TEMPLE.elev, 1.4);

  // 4. Ancient Sith Temple square obsidian ziggurat (Box 36x2.2x36 -> half=18.0, bevel 2.0, top=+2.2)
  registerWalkableBox(POI_SITH_TEMPLE.dir, 18.0, 18.0, 2.0, POI_SITH_TEMPLE.elev, 2.2);

  // 5. Whills Sanctuary circular marble dais (Cylinder rTop=26, rBot=29, top=+1.2)
  registerWalkableDisc(POI_WHILLS_TEMPLE.dir, 26.0, 29.0, POI_WHILLS_TEMPLE.elev, 1.2);

  // 6. Seeing Stone concentric tiered circular dais (+0.85 outer, +1.125 inner ring, +1.495 center altar)
  registerWalkableDisc(POI_SEEING_STONE.dir, 12.2, 13.9, POI_SEEING_STONE.elev, 0.85);
  registerWalkableDisc(POI_SEEING_STONE.dir, 7.6, 8.2, POI_SEEING_STONE.elev, 1.125);
  registerWalkableDisc(POI_SEEING_STONE.dir, 2.6, 3.3, POI_SEEING_STONE.elev, 1.495);

  // 7. Mountain Monolith obsidian altar floor (+0.70), southern causeway (+0.70) & 4 stepped obsidian throne stairs
  registerWalkableDisc(POI_MONOLITH.dir, 34.0, 37.5, POI_MONOLITH.elev, 0.7);
  const causewayDir = offsetDirOnSphere(
    { radius: TYTHON_SPHERE_RADIUS } as SphericalBody,
    POI_MONOLITH.dir,
    0,
    44,
    new THREE.Vector3(),
  );
  registerWalkableBox(causewayDir, 5.6, 12.2, 1.8, POI_MONOLITH.elev, 0.7);
  for (let st = 0; st < 4; st++) {
    const stairDir = offsetDirOnSphere(
      { radius: TYTHON_SPHERE_RADIUS } as SphericalBody,
      POI_MONOLITH.dir,
      0,
      -14 - st * 2.4,
      new THREE.Vector3(),
    );
    registerWalkableBox(
      stairDir,
      (18 - st * 2) * 0.5,
      2.1,
      0.35,
      POI_MONOLITH.elev,
      0.7 + st * 0.85 + 0.45,
    );
  }

  // 8. All 3 Imperial Spaceports' twin elevated durasteel landing pads (+1.10)
  for (const sp of POI_SPACEPORTS) {
    const padADir = offsetDirOnSphere(
      { radius: TYTHON_SPHERE_RADIUS } as SphericalBody,
      sp.dir,
      -24,
      0,
      new THREE.Vector3(),
    );
    const padBDir = offsetDirOnSphere(
      { radius: TYTHON_SPHERE_RADIUS } as SphericalBody,
      sp.dir,
      26,
      8,
      new THREE.Vector3(),
    );
    registerWalkableDisc(padADir, 18.0, 20.2, sp.elev, 1.1);
    registerWalkableDisc(padBDir, 15.0, 17.2, sp.elev, 1.1);
  }

  // 9. New Exploration POIs walkable stone terraces, aqueduct bridge & landing platforms
  registerWalkableDisc(POI_WATERFALL_SHRINE.dir, 14.0, 16.5, POI_WATERFALL_SHRINE.elev, 1.0);
  registerWalkableBox(POI_SUNKEN_AQUEDUCT.dir, 5.2, 16.5, 1.8, POI_SUNKEN_AQUEDUCT.elev, 2.2);
  registerWalkableDisc(POI_CRYSTAL_ARCH.dir, 11.5, 13.8, POI_CRYSTAL_ARCH.elev, 0.8);
  registerWalkableDisc(POI_WATCHTOWER_CITADEL.dir, 15.5, 18.0, POI_WATCHTOWER_CITADEL.elev, 1.2);
  registerWalkableDisc(POI_HIGHLAND_VILLAGE.dir, 18.0, 20.5, POI_HIGHLAND_VILLAGE.elev, 0.65);
})();

// Precompute cosine bounds for all POI plateaus so tythonSphereElev is ultra-fast
const POI_PLATEAUS = ALL_TYTHON_SPHERE_POIS.map((p) => ({
  dir: p.dir,
  elev: p.elev,
  innerArcM: p.innerArcM,
  outerArcM: p.outerArcM,
  minDot: Math.cos((p.outerArcM + 8) / TYTHON_SPHERE_RADIUS),
}));

// Also precompute Monolith approach plateau (+55m south of Monolith)
const MONOLITH_APPROACH_DIR = offsetDirOnSphere(
  { radius: TYTHON_SPHERE_RADIUS } as SphericalBody,
  POI_MONOLITH.dir,
  0,
  55,
  new THREE.Vector3(),
);
export const TYTHON_MONOLITH_APPROACH_DIR = MONOLITH_APPROACH_DIR;
POI_PLATEAUS.push({
  dir: MONOLITH_APPROACH_DIR,
  elev: POI_MONOLITH.elev,
  innerArcM: 18,
  outerArcM: 48,
  minDot: Math.cos(56 / TYTHON_SPHERE_RADIUS),
});

// ---------------------------------------------------------------------------
// Deterministic 3D Noise Multi-Continent Elevation on Tython (Zero Polar Pinch)
// ---------------------------------------------------------------------------

/** Fast continuous 3D trigonometric fBm noise on unit sphere direction (zero UV seams or polar artifacts). */
function sphereNoise3(nx: number, ny: number, nz: number): number {
  const a =
    Math.sin(nx * 5.2 + ny * 3.7 + 0.4) * Math.cos(nz * 4.8 - ny * 2.9 - 0.3) +
    Math.sin(ny * 6.4 - nz * 5.1 + 1.1) * Math.cos(nx * 4.3 + nz * 3.2);
  const b =
    Math.sin(nx * 11.7 - nz * 9.8 + ny * 7.4) * 0.5 +
    Math.cos(ny * 13.2 + nx * 10.5 - nz * 8.6) * 0.5;
  const c = Math.sin(nx * 24.5 + ny * 21.3 - nz * 22.8) * 0.25;
  return a * 0.52 + b * 0.34 + c * 0.14;
}

/** Deterministic continuous 3D elevation in meters above Tython sea level (`R = 2600m`) for unit direction `dir`. */
export function tythonSphereElev(dir: THREE.Vector3): number {
  const nx = dir.x;
  const ny = dir.y;
  const nz = dir.z;

  // 1. Multi-continent continental shelf mask + island archipelago chains
  let contMask = 0;
  let contBoost = 22;
  const coastWarp = sphereNoise3(nx * 1.15, ny * 1.15, nz * 1.15) * 0.14;
  for (let i = 0; i < CONTINENT_CENTERS.length; i++) {
    const c = CONTINENT_CENTERS[i];
    const dot = clamp(nx * c.dir.x + ny * c.dir.y + nz * c.dir.z, -1, 1);
    if (dot < c.minDot) continue;
    const ang = Math.acos(dot) + coastWarp;
    if (ang < c.outerRad) {
      const m = 1 - smoothstep(c.innerRad, c.outerRad, ang);
      if (m > contMask) {
        contMask = m;
        contBoost = c.elevBoost;
      }
    }
  }

  // Island chains & rocky archipelagos across the open ocean
  const archN =
    Math.sin(nx * 8.2 + nz * 7.4 + 0.5) * Math.cos(ny * 9.1 - nx * 6.3) * 0.55 +
    Math.sin((nx + ny - nz) * 12.4) * 0.35 +
    0.18;
  const islandChain = smoothstep(0.46, 0.82, archN) * 0.72;
  const landMask = Math.max(contMask, islandChain);

  // 2. Multi-octave 3D ridges, highland plateaus & micro-terrain relief
  const nBroad = sphereNoise3(nx * 1.8, ny * 1.8, nz * 1.8) * 26;
  const nMid = sphereNoise3(nx * 4.6 + 2.1, ny * 4.6 - 1.4, nz * 4.6 + 0.7) * 11;
  const nFine = Math.cos(nx * 44 + nz * 41 - ny * 37) * 2.4;
  const ridge = Math.abs(Math.sin(nx * 7.5 - nz * 6.8 + ny * 5.2)) * 28;

  // 3. Dramatic ridged alpine peak massifs under Seeing Stone & Far-Side Monolith (domain-warped to avoid circular cones)
  let peakBoost = 0;
  const dotSee = clamp(nx * POI_SEEING_STONE.dir.x + ny * POI_SEEING_STONE.dir.y + nz * POI_SEEING_STONE.dir.z, -1, 1);
  if (dotSee > 0.945) {
    const seeArc = Math.acos(dotSee) * TYTHON_SPHERE_RADIUS;
    const seeWarp =
      sphereNoise3(nx * 14.0 + 1.3, ny * 14.0 - 0.8, nz * 14.0 + 0.5) * 115 +
      Math.sin(nx * 26.0 - nz * 22.0 + ny * 19.0) * 46;
    const seeEff = seeArc <= 52 ? seeArc : Math.max(52, seeArc + seeWarp * smoothstep(52, 130, seeArc));
    const seeSpur = Math.abs(Math.sin(nx * 19.5 + nz * 17.2 - ny * 14.8)) * 22 * (1 - smoothstep(60, 390, seeArc));
    peakBoost += (1 - smoothstep(44, 430, seeEff)) * 104 + seeSpur;
  }
  const dotMono = clamp(nx * POI_MONOLITH.dir.x + ny * POI_MONOLITH.dir.y + nz * POI_MONOLITH.dir.z, -1, 1);
  if (dotMono > 0.935) {
    const monoArc = Math.acos(dotMono) * TYTHON_SPHERE_RADIUS;
    const monoWarp =
      sphereNoise3(nx * 13.5 - 2.1, ny * 13.5 + 1.7, nz * 13.5 - 0.9) * 128 +
      Math.cos(nx * 24.0 + nz * 21.0 - ny * 17.0) * 52;
    const monoEff = monoArc <= 58 ? monoArc : Math.max(58, monoArc + monoWarp * smoothstep(58, 145, monoArc));
    const monoSpur = Math.abs(Math.cos(nx * 18.0 - nz * 20.5 + ny * 15.2)) * 26 * (1 - smoothstep(66, 440, monoArc));
    peakBoost += (1 - smoothstep(52, 480, monoEff)) * 112 + monoSpur;
  }

  // 4. Scenic bay south of Rebel Base & steep storm cliff drop west of AT-AT arena
  let bayCut = 0;
  const dotBase = clamp(nx * POI_REBEL_BASE.dir.x + ny * POI_REBEL_BASE.dir.y + nz * POI_REBEL_BASE.dir.z, -1, 1);
  if (dotBase > 0.985) {
    // Small scenic cove ~240m south-east of Rebel Base
    const bayDirX = 0.08, bayDirY = 0.986, bayDirZ = 0.145;
    const bDot = clamp(nx * bayDirX + ny * bayDirY + nz * bayDirZ, -1, 1);
    const bArc = Math.acos(bDot) * TYTHON_SPHERE_RADIUS;
    bayCut = (1 - smoothstep(75, 195, bArc)) * 34;
  }

  let h = -22 + landMask * (26 + contBoost + nBroad + nMid + nFine + ridge + peakBoost) - bayCut;

  // 4b. 3 Dramatic Alpine Mountain Ranges (Kaleth Spine, Ashla Cordilleras, Southern Rift Peaks)
  for (let i = 0; i < TYTHON_MOUNTAIN_RANGES.length; i++) {
    const mr = TYTHON_MOUNTAIN_RANGES[i];
    const dotA = clamp(nx * mr.a.x + ny * mr.a.y + nz * mr.a.z, -1, 1);
    const dotB = clamp(nx * mr.b.x + ny * mr.b.y + nz * mr.b.z, -1, 1);
    if (dotA < mr.minDot && dotB < mr.minDot) continue;
    const abx = mr.b.x - mr.a.x;
    const aby = mr.b.y - mr.a.y;
    const abz = mr.b.z - mr.a.z;
    const abLenSq = abx * abx + aby * aby + abz * abz;
    const tSeg = clamp(((nx - mr.a.x) * abx + (ny - mr.a.y) * aby + (nz - mr.a.z) * abz) / Math.max(1e-6, abLenSq), 0, 1);
    const px = mr.a.x + abx * tSeg;
    const py = mr.a.y + aby * tSeg;
    const pz = mr.a.z + abz * tSeg;
    const pInv = 1 / Math.max(1e-6, Math.hypot(px, py, pz));
    const arcM = Math.acos(clamp(nx * px * pInv + ny * py * pInv + nz * pz * pInv, -1, 1)) * TYTHON_SPHERE_RADIUS;
    if (arcM < mr.halfWidthM) {
      const mW = 1 - smoothstep(18, mr.halfWidthM, arcM);
      const sharp = Math.pow(Math.abs(Math.sin(nx * mr.freq + nz * (mr.freq * 0.88) - ny * (mr.freq * 0.72))), 0.75);
      const spur = 0.55 + 0.45 * sharp;
      h += mW * mr.ridgeBoost * spur;
    }
  }

  // 4c. Carve 4 Winding Spherical River Channels before POI plateau blending
  for (let i = 0; i < TYTHON_RIVER_SEGMENTS.length; i++) {
    const rs = TYTHON_RIVER_SEGMENTS[i];
    const dotA = nx * rs.a.x + ny * rs.a.y + nz * rs.a.z;
    if (dotA < rs.minDot) continue;
    const abx = rs.b.x - rs.a.x;
    const aby = rs.b.y - rs.a.y;
    const abz = rs.b.z - rs.a.z;
    const abLenSq = abx * abx + aby * aby + abz * abz;
    const tSeg = clamp(((nx - rs.a.x) * abx + (ny - rs.a.y) * aby + (nz - rs.a.z) * abz) / Math.max(1e-6, abLenSq), 0, 1);
    const px = rs.a.x + abx * tSeg;
    const py = rs.a.y + aby * tSeg;
    const pz = rs.a.z + abz * tSeg;
    const pInv = 1 / Math.max(1e-6, Math.hypot(px, py, pz));
    const arcM = Math.acos(clamp(nx * px * pInv + ny * py * pInv + nz * pz * pInv, -1, 1)) * TYTHON_SPHERE_RADIUS;
    const bankW = rs.widthM * 1.45;
    if (arcM < bankW) {
      const carveW = 1 - smoothstep(rs.widthM * 0.35, bankW, arcM);
      h -= carveW * rs.depthM;
    }
  }

  // 5. Smooth POI plateau blending (guarantees flat clearings for every temple, town, base & spaceport)
  for (let i = 0; i < POI_PLATEAUS.length; i++) {
    const pl = POI_PLATEAUS[i];
    const d = nx * pl.dir.x + ny * pl.dir.y + nz * pl.dir.z;
    if (d > pl.minDot) {
      const arcM = Math.acos(clamp(d, -1, 1)) * TYTHON_SPHERE_RADIUS;
      if (arcM < pl.outerArcM) {
        const w = 1 - smoothstep(pl.innerArcM, pl.outerArcM, arcM);
        h = lerp(h, pl.elev, w);
      }
    }
  }

  return h;
}

/**
 * Walkable elevation above Tython sea level (`R = 2600m`) for unit direction `dir`.
 * Raises terrain cleanly over every stone dais, ziggurat, house floor, and durasteel landing pad.
 */
export function tythonSphereWalkableElev(dir: THREE.Vector3): number {
  const baseH = tythonSphereElev(dir);
  let h = baseH;
  const nx = dir.x;
  const ny = dir.y;
  const nz = dir.z;

  for (let i = 0; i < TYTHON_WALKABLE_DECKS.length; i++) {
    const dk = TYTHON_WALKABLE_DECKS[i];
    const dot = nx * dk.dir.x + ny * dk.dir.y + nz * dk.dir.z;
    if (dot < dk.minDot) continue;

    const topElev = dk.baseElev + dk.elevOffset;
    if (dk.shape === 'disc') {
      const arcM = Math.acos(clamp(dot, -1, 1)) * TYTHON_SPHERE_RADIUS;
      if (arcM >= dk.outerArcM) continue;
      if (arcM <= dk.topArcM) {
        if (topElev > h) h = topElev;
      } else {
        const w = 1 - smoothstep(dk.topArcM, dk.outerArcM, arcM);
        const y = lerp(baseH, topElev, w);
        if (y > h) h = y;
      }
    } else {
      // Tangent-plane box projection around deck center
      _sTmpDiff.set(nx - dk.dir.x, ny - dk.dir.y, nz - dk.dir.z).multiplyScalar(TYTHON_SPHERE_RADIUS);
      const dx = Math.abs(_sTmpDiff.dot(dk.east));
      const dz = Math.abs(_sTmpDiff.dot(dk.north));
      if (dx >= dk.halfEastM + dk.bevelM || dz >= dk.halfSouthM + dk.bevelM) continue;
      if (dx <= dk.halfEastM && dz <= dk.halfSouthM) {
        if (topElev > h) h = topElev;
      } else {
        const ox = Math.max(0, dx - dk.halfEastM);
        const oz = Math.max(0, dz - dk.halfSouthM);
        const dist = Math.hypot(ox, oz);
        if (dist < dk.bevelM) {
          const w = 1 - smoothstep(0, dk.bevelM, dist);
          const y = lerp(baseH, topElev, w);
          if (y > h) h = y;
        }
      }
    }
  }
  return h;
}

// ---------------------------------------------------------------------------
// Deterministic 360-deg Cratered Terrain on Spherical Moon Ashla (R = 360m)
// ---------------------------------------------------------------------------

const ASHLA_CRATERS: readonly [number, number, number, number, number][] = [
  [0.48, 0.62, 0.62, 0.34, 9.5],
  [-0.58, 0.55, -0.52, 0.30, 8.2],
  [0.72, -0.25, -0.60, 0.38, 11.0],
  [-0.32, 0.78, 0.52, 0.24, 6.8],
  [0.25, -0.68, 0.64, 0.36, 9.8],
  [-0.78, -0.22, 0.55, 0.28, 7.6],
  [0.18, 0.32, -0.92, 0.31, 8.6],
  [-0.20, -0.84, -0.49, 0.33, 9.2],
  [0.88, 0.34, 0.32, 0.26, 7.2],
  [-0.86, 0.38, -0.32, 0.29, 8.0],
];

/** Continuous 360-deg cratered elevation in meters relative to TYTHON_ASHLA_RADIUS (360m). */
export function ashlaSphereElev(dir: THREE.Vector3): number {
  const nx = dir.x;
  const ny = dir.y;
  const nz = dir.z;
  let disp =
    Math.sin(nx * 9.0 + nz * 7.0) * 1.8 +
    Math.cos(ny * 11.0 - nx * 8.0) * 1.3 +
    Math.sin((nx - ny + nz) * 21.0) * 0.55;

  for (let i = 0; i < ASHLA_CRATERS.length; i++) {
    const [cx, cy, cz, cr, depth] = ASHLA_CRATERS[i];
    const d = Math.hypot(nx - cx, ny - cy, nz - cz) / cr;
    if (d < 1.38) {
      const bowl = 1 - smoothstep(0, 0.88, d);
      const rim = smoothstep(0.74, 0.98, d) * (1 - smoothstep(0.98, 1.38, d));
      disp += -bowl * depth + rim * (depth * 0.42);
    }
  }

  // Smoothly flatten the Whills Obelisk Sanctuary landing plateau facing Tython
  const sDot = clamp(
    nx * TYTHON_ASHLA_SANCTUARY_DIR.x +
      ny * TYTHON_ASHLA_SANCTUARY_DIR.y +
      nz * TYTHON_ASHLA_SANCTUARY_DIR.z,
    -1,
    1,
  );
  if (sDot > 0.95) {
    const arcM = Math.acos(sDot) * TYTHON_ASHLA_RADIUS;
    const flatW = 1 - smoothstep(26, 62, arcM);
    disp = lerp(disp, 0.0, flatW);
  }
  return disp;
}

/** Walkable elevation on Moon Ashla (raises Whills Obelisk Sanctuary stone landing pad +0.60m). */
export function ashlaSphereWalkableElev(dir: THREE.Vector3): number {
  const baseH = ashlaSphereElev(dir);
  const sDot = clamp(
    dir.x * TYTHON_ASHLA_SANCTUARY_DIR.x +
      dir.y * TYTHON_ASHLA_SANCTUARY_DIR.y +
      dir.z * TYTHON_ASHLA_SANCTUARY_DIR.z,
    -1,
    1,
  );
  if (sDot > 0.99) {
    const arcM = Math.acos(sDot) * TYTHON_ASHLA_RADIUS;
    if (arcM < 23.0) {
      const topH = 0.6;
      if (arcM <= 20.5) return Math.max(baseH, topH);
      const w = 1 - smoothstep(20.5, 23.0, arcM);
      return Math.max(baseH, lerp(baseH, topH, w));
    }
  }
  return baseH;
}

// ---------------------------------------------------------------------------
// Canonical SphericalBody Instances for Tython & Moon Ashla
// ---------------------------------------------------------------------------

export const TYTHON_SPHERE_BODY: SphericalBody = {
  id: 'tython',
  name: 'Planet Tython',
  center: TYTHON_SPHERE_CENTER,
  radius: TYTHON_SPHERE_RADIUS,
  oceanRadius: TYTHON_SPHERE_RADIUS,
  gravity: 22,
  gravityRange: 4150,
  atmosphereTop: 3220,
  surfaceRadiusAt(dir: THREE.Vector3): number {
    return TYTHON_SPHERE_RADIUS + tythonSphereElev(dir);
  },
  walkableRadiusAt(dir: THREE.Vector3): number {
    return TYTHON_SPHERE_RADIUS + tythonSphereWalkableElev(dir);
  },
  isWaterAt(dir: THREE.Vector3): boolean {
    return tythonSphereElev(dir) < 0;
  },
};

export const ASHLA_SPHERE_BODY: SphericalBody = {
  id: 'ashla',
  name: 'Abandoned Moon Ashla',
  center: TYTHON_ASHLA_CENTER,
  radius: TYTHON_ASHLA_RADIUS,
  oceanRadius: 0,
  gravity: 10.5,
  gravityRange: 920,
  atmosphereTop: 440,
  surfaceRadiusAt(dir: THREE.Vector3): number {
    return TYTHON_ASHLA_RADIUS + ashlaSphereElev(dir);
  },
  walkableRadiusAt(dir: THREE.Vector3): number {
    return TYTHON_ASHLA_RADIUS + ashlaSphereWalkableElev(dir);
  },
  isWaterAt(_dir: THREE.Vector3): boolean {
    return false;
  },
};

export const TYTHON_SPHERICAL_BODIES: readonly SphericalBody[] = [
  TYTHON_SPHERE_BODY,
  ASHLA_SPHERE_BODY,
];

/** Convert a North-hemisphere planar (x, z) query into unit radial direction on Tython sphere. */
export function planarXZToTythonDir(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const R = TYTHON_SPHERE_RADIUS;
  const r2 = x * x + z * z;
  const maxR = R * 0.992;
  if (r2 >= maxR * maxR) {
    const inv = maxR / Math.sqrt(r2);
    const sx = x * inv;
    const sz = z * inv;
    const sy = Math.sqrt(Math.max(1, R * R - sx * sx - sz * sz));
    return out.set(sx, sy, sz).normalize();
  }
  const sy = Math.sqrt(Math.max(1, R * R - r2));
  return out.set(x, sy, z).normalize();
}
