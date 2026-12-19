import * as THREE from 'three';
import type { Game } from '../game';
import type { ShipVariant } from '../vehicles/ship';
import { buildFotgFighterMesh, type FiresprayLivery } from '../entities/fotgModels';
import {
  buildAWingMesh,
  buildRogueLiteFighterMesh,
  buildTieBomberMesh,
  buildTieInterceptorMesh,
  buildXWingMesh,
  buildYWingMesh,
  BuiltShipMesh,
} from '../entities/shipMeshes';
import { buildArc170Mesh } from '../entities/arc170Mesh';

export interface StarshipCrashSpawnOpts {
  variant: ShipVariant;
  pos: THREE.Vector3;
  quat?: THREE.Quaternion;
  fwd?: THREE.Vector3;
  vel: THREE.Vector3;
  scale?: number;
  /** Optional world-space hit point to bias which wing/nacelle shears off. */
  hitPoint?: THREE.Vector3;
  /** True when killed by a proton torpedo / concussion missile / heavy overkill hit. */
  overkill?: boolean;
  /** True in zero-gravity orbital maps (Coruscant, Meridian Orbit, Scarif High Orbit). */
  inSpace?: boolean;
  /** Optional terrain height sampler (returns solid ground Y at (x, z)). */
  floorAt?: (x: number, z: number) => number;
  /** Optional water surface height sampler (returns water Y at (x, z), or null if no water). */
  waterAt?: (x: number, z: number) => number | null;
  /** Optional solid obstacle / capital-ship / trench-wall collision callback. */
  hitObstacle?: (pos: THREE.Vector3, radius: number) => boolean;
  /** Force procedural cel-shaded mesh (e.g. Meridian Isle / SpaceSector procedural fighters). */
  preferProcedural?: boolean;
  /** Firespray paint scheme so Jango's blue/silver hull does not break apart into Boba's green/red wreck. */
  livery?: FiresprayLivery;
}

type BreakupKind =
  | 'intact'
  | 'left'
  | 'right'
  | 'both'
  | 'ventral'
  | 'sfoil_tl'
  | 'sfoil_tr'
  | 'sfoil_bl'
  | 'sfoil_br';

type CrashArchetype =
  | 'tie'
  | 'snub_sfoil'
  | 'nacelle_bomber'
  | 'razor_interceptor'
  | 'asymmetric_heavy'
  | 'droid'
  | 'heavy_gunship';

interface SeveredPieceTemplate {
  group: THREE.Group;
  anchorLocal: THREE.Vector3;
  stumpLocal: THREE.Vector3;
  outwardDirLocal: THREE.Vector3;
  hasResidualThrust: boolean;
}

interface CrashRigTemplate {
  hullGroup: THREE.Group;
  pieces: SeveredPieceTemplate[];
  stumpLocals: THREE.Vector3[];
  engineFireLocal: THREE.Vector3;
  looseWingName?: string;
  looseWingTargetZ?: number;
}

interface ActiveSeveredPiece {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
  hasResidualThrust: boolean;
  thrustTimeLeft: number;
  smokeAcc: number;
  thrustFlare: THREE.Sprite | null;
}

interface ActiveCrash {
  variant: ShipVariant;
  archetype: CrashArchetype;
  hullGroup: THREE.Group;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  angVelLocal: THREE.Vector3;
  corkscrewForce: number;
  missingSide: number;
  gravity: number;
  drag: number;
  age: number;
  maxLife: number;
  scale: number;
  radius: number;
  inSpace: boolean;
  smokeAcc: number;
  sparkAcc: number;
  nextSubExplosionT: number;
  subExplosionCount: number;
  fireSprites: THREE.Sprite[];
  looseWingObj: THREE.Object3D | null;
  looseWingTargetZ: number;
  pieces: ActiveSeveredPiece[];
  floorAt?: (x: number, z: number) => number;
  waterAt?: (x: number, z: number) => number | null;
  hitObstacle?: (pos: THREE.Vector3, radius: number) => boolean;
}

interface ActiveShockRing {
  mesh: THREE.Object3D;
  mat: THREE.Material & { opacity: number };
  age: number;
  dur: number;
  startSize: number;
  maxRadius: number;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _dq = new THREE.Quaternion();
const _invQ = new THREE.Quaternion();
const _lookM = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

const masterVisualCache = new Map<string, THREE.Group>();
const splitTemplateCache = new Map<string, CrashRigTemplate>();

let sharedFireTex: THREE.CanvasTexture | null = null;
let sharedRingGeo: THREE.RingGeometry | null = null;

function getFireGlowTexture(): THREE.CanvasTexture {
  if (sharedFireTex) return sharedFireTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255, 255, 255, 1)');
    g.addColorStop(0.24, 'rgba(255, 232, 150, 0.95)');
    g.addColorStop(0.56, 'rgba(255, 120, 32, 0.52)');
    g.addColorStop(1, 'rgba(255, 40, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  sharedFireTex = tex;
  return tex;
}

function getShockRingGeo(): THREE.RingGeometry {
  if (sharedRingGeo) return sharedRingGeo;
  sharedRingGeo = new THREE.RingGeometry(0.74, 1.0, 36, 1);
  sharedRingGeo.rotateX(-Math.PI / 2);
  return sharedRingGeo;
}

function getArchetype(variant: ShipVariant): CrashArchetype {
  switch (variant) {
    case 'tie_fighter':
    case 'tie_interceptor':
    case 'tie_bomber':
    case 'tie_phantom':
      return 'tie';
    case 'starfighter':
    case 'xwing_t70':
    case 'arc170':
    case 'v19':
    case 'ewing':
    case 'z95':
      return 'snub_sfoil';
    case 'ywing':
    case 'n1':
      return 'nacelle_bomber';
    case 'awing':
    case 'vwing':
    case 'delta7':
    case 'delta7b':
    case 'eta2_anakin':
    case 'eta2_obiwan':
    case 'eta2_ahsoka':
    case 'eta2_mace':
    case 'eta2_mustafar':
    case 'eta2_utapau':
    case 'eta2_yoda':
    case 'cloud_car':
    case 'snowspeeder':
    case 'nantex':
      return 'razor_interceptor';
    case 'bwing':
    case 'uwing':
    case 'lambda':
    case 'cis_shuttle':
      return 'asymmetric_heavy';
    case 'vulture':
    case 'vulture_tpm':
    case 'tridroid':
    case 'hyena':
      return 'droid';
    case 'tie_defender':
    case 'tie_avenger':
    case 'tie_interceptor_181':
    case 'tie_interceptor_royal':
    case 'tie_hunter':
    case 'fo_tie':
    case 'fo_tie_sf':
    case 'fo_tie_interceptor':
    case 'fo_tie_bomber':
    case 'clawcraft':
      return 'tie';
    case 'xj_wing':
    case 'aurek':
    case 'gauntlet':
      return 'snub_sfoil';
    case 'btlb_ywing':
    case 'assault_gunboat':
    case 'missile_boat':
    case 'sith_bomber':
      return 'nacelle_bomber';
    case 'umbaran_fighter':
    case 'sith_fighter':
    case 'sith_interceptor':
    case 'vong_coralskipper':
      return 'razor_interceptor';
    case 't6_shuttle':
    case 'nu_shuttle':
    case 'tie_reaper':
    case 'naboo_cruiser':
      return 'asymmetric_heavy';
    case 'yt1300':
    case 'ravenclaw':
    case 'firespray':
    case 'laat':
    case 'moldycrow':
    case 'yt2400':
    case 'vt49':
    case 'skipray':
    case 'punishing_one':
    case 'mist_hunter':
    case 'ebon_hawk':
    case 'sith_fury':
    case 'vong_gunship':
      return 'heavy_gunship';
    default:
      return 'snub_sfoil';
  }
}

/** Typical rear engine fire local coordinate for each variant. */
function getEngineFireOffset(variant: ShipVariant, side: number): THREE.Vector3 {
  const s = side !== 0 ? side : 1;
  switch (variant) {
    case 'tie_fighter':
      return new THREE.Vector3(s * 0.82, 0, -0.98);
    case 'tie_interceptor':
      return new THREE.Vector3(s * 0.92, 0, -3.05);
    case 'tie_bomber':
      return new THREE.Vector3(s * 1.95, 0, -2.35);
    case 'tie_phantom':
      return new THREE.Vector3(s * 1.2, 0.65, -2.1);
    case 'tie_defender':
      return new THREE.Vector3(s * 0.42, 0, -2.04);
    case 'tie_avenger':
      return new THREE.Vector3(s * 0.64, 0.05, -2.96);
    case 'starfighter':
    case 'xwing_t70':
      return new THREE.Vector3(s * 1.25, 1.15, -5.8);
    case 'arc170':
      return new THREE.Vector3(s * 2.35, -0.52, -6.1);
    case 'awing':
      return new THREE.Vector3(s * 1.52, -0.21, -3.95);
    case 'ywing':
      return new THREE.Vector3(-s * 2.87, -0.14, -3.9);
    case 'n1':
      return new THREE.Vector3(-s * 2.65, -0.41, 2.35);
    case 'vwing':
      return new THREE.Vector3(0, 0.45, -3.85);
    case 'delta7':
      return new THREE.Vector3(s * 0.66, -0.22, -3.18);
    case 'delta7b':
      return new THREE.Vector3(s * 0.27, 0.02, -3.55);
    case 'eta2_anakin':
    case 'eta2_obiwan':
    case 'eta2_ahsoka':
    case 'eta2_mace':
    case 'eta2_mustafar':
    case 'eta2_utapau':
      return new THREE.Vector3(s * 0.42, -0.09, -4.05);
    case 'eta2_yoda':
      return new THREE.Vector3(s * 0.41, -0.51, -2.27);
    case 'ewing':
      return new THREE.Vector3(s * 2.9, -0.85, -2.75);
    case 'z95':
      return new THREE.Vector3(s * 1.49, 0.4, -5.7);
    case 'bwing':
      return new THREE.Vector3(s * 0.5, 3.5, -3.3);
    case 'uwing':
      return new THREE.Vector3(s * 1.99, 0.55, -3.0);
    case 'lambda':
      return new THREE.Vector3(s * 1.85, 0, -3.95);
    case 'vulture':
    case 'vulture_tpm':
      return new THREE.Vector3(s * 0.42, 0, -3.4);
    case 'tridroid':
      return new THREE.Vector3(0, 0, -3.26);
    case 'hyena':
      return new THREE.Vector3(s * 0.82, 0.18, -3.35);
    case 'nantex':
      return new THREE.Vector3(0, 0.04, -4.85);
    case 'cis_shuttle':
      return new THREE.Vector3(s * 2.4, -2.05, -9.12);
    case 'yt1300':
      return new THREE.Vector3(s * 2.1, 0.3, -7.4);
    case 'ravenclaw':
      return new THREE.Vector3(s * 3.55, 0.1, -7.85);
    case 'firespray':
      return new THREE.Vector3(s * 1.45, 0.96, -2.25);
    case 'cloud_car':
      return new THREE.Vector3(0, -0.78, -0.42);
    case 'snowspeeder':
      return new THREE.Vector3(s * 1.18, -0.06, -3.56);
    case 'v19':
      return new THREE.Vector3(s * 1.85, 0.25, -2.55);
    case 'laat':
      return new THREE.Vector3(s * 1.28, 1.85, -7.45);
    default:
      return new THREE.Vector3(s * 1.35, 0, -4.4);
  }
}

/** Anatomical plane cut threshold for shearing a wing, S-foil, or outboard engine nacelle. */
function getPlaneCutSpec(variant: ShipVariant, preferProcedural: boolean): { axis: 'x' | 'y'; threshold: number } | null {
  if (preferProcedural) {
    if (variant === 'tie_interceptor' || variant === 'tie_fighter') return { axis: 'x', threshold: 1.35 };
    if (variant === 'tie_bomber') return { axis: 'x', threshold: 2.15 };
    if (variant === 'awing') return { axis: 'x', threshold: 1.15 };
    return { axis: 'x', threshold: 1.4 };
  }
  switch (variant) {
    case 'tie_fighter':
      return { axis: 'x', threshold: 2.25 };
    case 'tie_interceptor':
      return { axis: 'x', threshold: 2.00 };
    case 'tie_bomber':
      return { axis: 'x', threshold: 3.90 };
    case 'tie_phantom':
      return { axis: 'x', threshold: 1.95 };
    case 'tie_defender':
      return { axis: 'x', threshold: 2.15 };
    case 'tie_avenger':
      return { axis: 'x', threshold: 1.65 };
    case 'hyena':
      return { axis: 'x', threshold: 2.10 };
    case 'cis_shuttle':
      return { axis: 'x', threshold: 3.80 };
    case 'ywing':
      return { axis: 'x', threshold: 2.05 };
    case 'n1':
      return { axis: 'x', threshold: 1.85 };
    case 'awing':
      return { axis: 'x', threshold: 2.10 };
    case 'vwing':
      return { axis: 'x', threshold: 1.15 };
    case 'delta7':
      return { axis: 'x', threshold: 1.35 };
    case 'delta7b':
      return { axis: 'x', threshold: 1.25 };
    case 'eta2_anakin':
    case 'eta2_obiwan':
    case 'eta2_ahsoka':
    case 'eta2_mace':
    case 'eta2_mustafar':
    case 'eta2_utapau':
      return { axis: 'x', threshold: 1.65 };
    case 'eta2_yoda':
      return { axis: 'x', threshold: 1.30 };
    case 'bwing':
      return { axis: 'y', threshold: -3.20 };
    case 'uwing':
      return { axis: 'x', threshold: 2.35 };
    case 'ewing':
      return { axis: 'x', threshold: 2.35 };
    case 'z95':
      return { axis: 'x', threshold: 2.25 };
    case 'vulture':
    case 'vulture_tpm':
      return { axis: 'x', threshold: 1.55 };
    case 'tridroid':
      return { axis: 'x', threshold: 1.15 };
    case 'cloud_car':
      return { axis: 'x', threshold: 1.45 };
    case 'snowspeeder':
      return { axis: 'x', threshold: 1.85 };
    case 'v19':
      return { axis: 'x', threshold: 2.15 };
    case 'laat':
      return { axis: 'x', threshold: 3.15 };
    case 'ravenclaw':
      return { axis: 'x', threshold: 3.15 };
    default:
      return null;
  }
}

/** Build a clean visual-only master hull hierarchy (no lights, beacons, or landing gear) once per variant. */
function getMasterVisualGroup(variant: ShipVariant, preferProcedural: boolean, livery?: FiresprayLivery): THREE.Group {
  const key = `${variant}:${preferProcedural ? 'proc' : 'fotg'}:${livery ?? 'std'}`;
  const cached = masterVisualCache.get(key);
  if (cached) return cached;

  let built: BuiltShipMesh | null = preferProcedural ? null : buildFotgFighterMesh(variant, false, livery);
  if (!built) {
    switch (variant) {
      case 'awing':
      case 'vwing':
      case 'cloud_car':
      case 'snowspeeder':
      case 'v19':
        built = buildAWingMesh();
        break;
      case 'ywing':
        built = buildYWingMesh();
        break;
      case 'arc170':
        built = buildArc170Mesh();
        break;
      case 'tie_bomber':
      case 'firespray':
        built = buildTieBomberMesh();
        break;
      case 'tie_fighter':
      case 'tie_interceptor':
      case 'tie_phantom':
      case 'vulture':
      case 'vulture_tpm':
        built = buildTieInterceptorMesh();
        break;
      case 'tridroid':
      case 'laat':
        built = buildRogueLiteFighterMesh(variant);
        break;
      default:
        built = buildXWingMesh();
        break;
    }
  }

  const cleanRoot = new THREE.Group();
  built.model.position.set(0, 0, 0);
  built.model.quaternion.identity();
  built.model.scale.set(1, 1, 1);
  built.model.updateMatrixWorld(true);

  const plumeSet = new Set<THREE.Object3D>(built.plumes);
  const flashSet = new Set<THREE.Object3D>(built.muzzleFlashes);
  const engineSet = new Set<THREE.Object3D>(built.engines);

  const isExcluded = (obj: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur.name === 'gear' || plumeSet.has(cur) || flashSet.has(cur) || engineSet.has(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  // Preserve named wing groups for X-Wing, ARC-170, and Lambda Shuttle so S-foils detach or sag cleanly!
  const namedWingNames = new Set([
    'WingTopLeft',
    'WingTopRight',
    'WingBottomLeft',
    'WingBottomRight',
    'WingTopLeft_A',
    'WingTopRight_A',
    'WingBottomLeft_A',
    'WingBottomRight_A',
    'WingLeft',
    'WingRight',
  ]);

  const invRoot = new THREE.Matrix4().copy(built.model.matrixWorld).invert();
  const claimedMeshes = new Set<THREE.Mesh>();

  built.model.traverse((node) => {
    if (!namedWingNames.has(node.name)) return;
    if (isExcluded(node)) return;
    const wingGrp = new THREE.Group();
    wingGrp.name = node.name;
    const nodeLocalMat = new THREE.Matrix4().multiplyMatrices(invRoot, node.matrixWorld);
    nodeLocalMat.decompose(wingGrp.position, wingGrp.quaternion, wingGrp.scale);
    const invNode = new THREE.Matrix4().copy(node.matrixWorld).invert();

    node.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh || isExcluded(child)) return;
      const m = child as THREE.Mesh;
      const mat = m.material as THREE.MeshBasicMaterial | undefined;
      if (mat && mat.isMeshBasicMaterial && mat.side === THREE.BackSide) return;
      claimedMeshes.add(m);
      const cm = new THREE.Mesh(m.geometry, m.material);
      cm.castShadow = true;
      cm.receiveShadow = true;
      const rel = new THREE.Matrix4().multiplyMatrices(invNode, m.matrixWorld);
      rel.decompose(cm.position, cm.quaternion, cm.scale);
      wingGrp.add(cm);
    });
    if (wingGrp.children.length > 0) cleanRoot.add(wingGrp);
  });

  built.model.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh || claimedMeshes.has(child as THREE.Mesh) || isExcluded(child)) return;
    const m = child as THREE.Mesh;
    const mat = m.material as THREE.MeshBasicMaterial | undefined;
    if (mat && mat.isMeshBasicMaterial && mat.side === THREE.BackSide) return;
    const cm = new THREE.Mesh(m.geometry, m.material);
    cm.name = m.name || 'hull_part';
    cm.castShadow = true;
    cm.receiveShadow = true;
    const rel = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
    rel.decompose(cm.position, cm.quaternion, cm.scale);
    cleanRoot.add(cm);
  });

  cleanRoot.updateMatrixWorld(true);
  masterVisualCache.set(key, cleanRoot);
  return cleanRoot;
}

/** Create a zero-vertex-copy BufferGeometry view sharing all vertex attributes with a filtered index array. */
function makeSubIndexGeometry(src: THREE.BufferGeometry, indices: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  for (const attrName of Object.keys(src.attributes)) {
    geo.setAttribute(attrName, src.attributes[attrName]);
  }
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/** Partition a THREE.Group across an anatomical plane `axis` (`x` or `y`), re-centering the severed wing on its true centroid. */
function partitionGroupByPlane(
  srcGroup: THREE.Group,
  axis: 'x' | 'y',
  keepLessEqual: boolean,
  threshold: number,
): { kept: THREE.Group; severed: SeveredPieceTemplate | null } {
  srcGroup.position.set(0, 0, 0);
  srcGroup.quaternion.identity();
  srcGroup.scale.set(1, 1, 1);
  srcGroup.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(srcGroup.matrixWorld).invert();

  const keptGroup = new THREE.Group();
  const sevMeshes: THREE.Mesh[] = [];
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const centroidAcc = new THREE.Vector3();
  let totalSevTris = 0;

  srcGroup.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    const geo = m.geometry;
    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!posAttr) return;

    const localMat = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
    const idxAttr = geo.getIndex();
    const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
    if (triCount <= 0) return;

    const keptIdx: number[] = [];
    const sevIdx: number[] = [];

    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

      p0.fromBufferAttribute(posAttr, i0).applyMatrix4(localMat);
      p1.fromBufferAttribute(posAttr, i1).applyMatrix4(localMat);
      p2.fromBufferAttribute(posAttr, i2).applyMatrix4(localMat);

      const cx = (p0.x + p1.x + p2.x) / 3;
      const cy = (p0.y + p1.y + p2.y) / 3;
      const cz = (p0.z + p1.z + p2.z) / 3;
      const coord = axis === 'x' ? cx : cy;
      const isSevered = keepLessEqual ? coord > threshold : coord < threshold;

      if (isSevered) {
        sevIdx.push(i0, i1, i2);
        centroidAcc.x += cx;
        centroidAcc.y += cy;
        centroidAcc.z += cz;
        totalSevTris++;
      } else {
        keptIdx.push(i0, i1, i2);
      }
    }

    if (sevIdx.length === 0) {
      const km = new THREE.Mesh(geo, m.material);
      km.castShadow = true;
      km.receiveShadow = true;
      localMat.decompose(km.position, km.quaternion, km.scale);
      keptGroup.add(km);
    } else if (keptIdx.length === 0) {
      const sm = new THREE.Mesh(geo, m.material);
      sm.castShadow = true;
      sm.receiveShadow = true;
      localMat.decompose(sm.position, sm.quaternion, sm.scale);
      sevMeshes.push(sm);
    } else {
      // If multi-group materials exist on `geo`, preserve single material or first material cleanly
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      const km = new THREE.Mesh(makeSubIndexGeometry(geo, keptIdx), mat);
      km.castShadow = true;
      km.receiveShadow = true;
      localMat.decompose(km.position, km.quaternion, km.scale);
      keptGroup.add(km);

      const sm = new THREE.Mesh(makeSubIndexGeometry(geo, sevIdx), mat);
      sm.castShadow = true;
      sm.receiveShadow = true;
      localMat.decompose(sm.position, sm.quaternion, sm.scale);
      sevMeshes.push(sm);
    }
  });

  if (totalSevTris === 0 || sevMeshes.length === 0) {
    return { kept: keptGroup, severed: null };
  }

  const centroid = centroidAcc.divideScalar(totalSevTris);
  const offsetHolder = new THREE.Group();
  offsetHolder.position.set(-centroid.x, -centroid.y, -centroid.z);
  for (const sm of sevMeshes) offsetHolder.add(sm);

  const pieceRoot = new THREE.Group();
  pieceRoot.add(offsetHolder);

  const stumpLocal =
    axis === 'x'
      ? new THREE.Vector3(threshold, centroid.y * 0.65, centroid.z * 0.5)
      : new THREE.Vector3(centroid.x * 0.5, threshold, centroid.z * 0.5);

  const outwardDirLocal =
    axis === 'x'
      ? new THREE.Vector3(keepLessEqual ? 1 : -1, 0.18, -0.22).normalize()
      : new THREE.Vector3(0.15, keepLessEqual ? 1 : -1, -0.22).normalize();

  return {
    kept: keptGroup,
    severed: {
      group: pieceRoot,
      anchorLocal: centroid,
      stumpLocal,
      outwardDirLocal,
      hasResidualThrust: false,
    },
  };
}

/** Detach a named articulated wing sub-group (`WingTopLeft`, `WingLeft`, etc.) for X-Wing, ARC-170, and Lambda. */
function partitionNamedWing(
  srcGroup: THREE.Group,
  targetWingName: string,
  sideSign: number,
  vertSign: number,
): { kept: THREE.Group; severed: SeveredPieceTemplate | null } {
  const kept = new THREE.Group();
  let targetNode: THREE.Object3D | null = null;

  for (const child of srcGroup.children) {
    if (child.name === targetWingName) {
      targetNode = child;
    } else {
      const c = child.clone(true);
      // Skew surviving S-foils slightly so hydraulic damage reads immediately!
      if (c.name.startsWith('Wing') && c.name !== 'Wing_A') {
        c.rotation.z += (c.name.includes('Left') ? 1 : -1) * 0.19;
      }
      kept.add(c);
    }
  }

  if (!targetNode) {
    return { kept: srcGroup.clone(true), severed: null };
  }

  const clonedWing = targetNode.clone(true);
  const box = new THREE.Box3().setFromObject(clonedWing);
  const centroid = box.isEmpty()
    ? new THREE.Vector3(sideSign * 3.2, vertSign * 0.8, -1.5)
    : box.getCenter(new THREE.Vector3());

  const offsetHolder = new THREE.Group();
  offsetHolder.position.set(-centroid.x, -centroid.y, -centroid.z);
  offsetHolder.add(clonedWing);

  const pieceRoot = new THREE.Group();
  pieceRoot.add(offsetHolder);

  const stumpLocal = new THREE.Vector3(sideSign * 1.35, vertSign * 0.55, centroid.z * 0.55);
  const outwardDirLocal = new THREE.Vector3(sideSign, vertSign * 0.45, -0.28).normalize();

  return {
    kept,
    severed: {
      group: pieceRoot,
      anchorLocal: centroid,
      stumpLocal,
      outwardDirLocal,
      hasResidualThrust: false,
    },
  };
}

function getCrashRigTemplate(
  variant: ShipVariant,
  breakup: BreakupKind,
  preferProcedural: boolean,
  livery?: FiresprayLivery,
): CrashRigTemplate {
  const cacheKey = `${variant}:${breakup}:${preferProcedural ? 'proc' : 'fotg'}:${livery ?? 'std'}`;
  const hit = splitTemplateCache.get(cacheKey);
  if (hit) return hit;

  const master = getMasterVisualGroup(variant, preferProcedural, livery);
  const sideHint = breakup === 'left' || breakup === 'sfoil_tl' || breakup === 'sfoil_bl' ? 1 : -1;
  const engineFireLocal = getEngineFireOffset(variant, sideHint);

  if (breakup === 'intact') {
    let looseWingName: string | undefined;
    let looseWingTargetZ: number | undefined;
    if (!preferProcedural && variant === 'lambda') {
      looseWingName = 'WingRight';
      looseWingTargetZ = -1.45;
    }
    const tpl: CrashRigTemplate = {
      hullGroup: master,
      pieces: [],
      stumpLocals: [],
      engineFireLocal,
      looseWingName,
      looseWingTargetZ,
    };
    splitTemplateCache.set(cacheKey, tpl);
    return tpl;
  }

  // Named S-foil / folding wing detachment on X-Wing, ARC-170, and Lambda Shuttle
  if (!preferProcedural && (variant === 'starfighter' || variant === 'arc170')) {
    const suffix = variant === 'arc170' ? '_A' : '';
    const specMap: Record<string, { name: string; side: number; vert: number }> = {
      sfoil_tl: { name: `WingTopLeft${suffix}`, side: 1, vert: 1 },
      sfoil_tr: { name: `WingTopRight${suffix}`, side: -1, vert: 1 },
      sfoil_bl: { name: `WingBottomLeft${suffix}`, side: 1, vert: -1 },
      sfoil_br: { name: `WingBottomRight${suffix}`, side: -1, vert: -1 },
    };
    const sp = specMap[breakup] ?? specMap.sfoil_tr;
    const res = partitionNamedWing(master, sp.name, sp.side, sp.vert);
    const tpl: CrashRigTemplate = {
      hullGroup: res.kept,
      pieces: res.severed ? [res.severed] : [],
      stumpLocals: res.severed ? [res.severed.stumpLocal] : [],
      engineFireLocal: getEngineFireOffset(variant, sp.side),
    };
    splitTemplateCache.set(cacheKey, tpl);
    return tpl;
  }

  if (!preferProcedural && variant === 'lambda' && (breakup === 'left' || breakup === 'right')) {
    const isLeft = breakup === 'left';
    const res = partitionNamedWing(master, isLeft ? 'WingLeft' : 'WingRight', isLeft ? 1 : -1, -1);
    const tpl: CrashRigTemplate = {
      hullGroup: res.kept,
      pieces: res.severed ? [res.severed] : [],
      stumpLocals: res.severed ? [res.severed.stumpLocal] : [],
      engineFireLocal: getEngineFireOffset(variant, isLeft ? 1 : -1),
      looseWingName: isLeft ? 'WingRight' : 'WingLeft',
      looseWingTargetZ: isLeft ? -1.35 : 1.35,
    };
    splitTemplateCache.set(cacheKey, tpl);
    return tpl;
  }

  // Anatomical triangle-plane wing / nacelle shear
  const cut = getPlaneCutSpec(variant, preferProcedural);
  if (!cut) {
    const tpl: CrashRigTemplate = {
      hullGroup: master,
      pieces: [],
      stumpLocals: [],
      engineFireLocal,
    };
    splitTemplateCache.set(cacheKey, tpl);
    return tpl;
  }

  const hasResidualNacelleThrust = variant === 'ywing' || variant === 'n1';

  if (breakup === 'both' && cut.axis === 'x') {
    const first = partitionGroupByPlane(master, 'x', true, cut.threshold);
    const second = partitionGroupByPlane(first.kept, 'x', false, -cut.threshold);
    const pieces: SeveredPieceTemplate[] = [];
    const stumps: THREE.Vector3[] = [];
    if (first.severed) {
      first.severed.hasResidualThrust = hasResidualNacelleThrust;
      pieces.push(first.severed);
      stumps.push(first.severed.stumpLocal);
    }
    if (second.severed) {
      second.severed.hasResidualThrust = hasResidualNacelleThrust;
      pieces.push(second.severed);
      stumps.push(second.severed.stumpLocal);
    }
    const tpl: CrashRigTemplate = {
      hullGroup: second.kept,
      pieces,
      stumpLocals: stumps,
      engineFireLocal,
    };
    splitTemplateCache.set(cacheKey, tpl);
    return tpl;
  }

  if (cut.axis === 'y' || breakup === 'ventral') {
    const res = partitionGroupByPlane(master, 'y', false, cut.threshold);
    const tpl: CrashRigTemplate = {
      hullGroup: res.kept,
      pieces: res.severed ? [res.severed] : [],
      stumpLocals: res.severed ? [res.severed.stumpLocal] : [],
      engineFireLocal,
    };
    splitTemplateCache.set(cacheKey, tpl);
    return tpl;
  }

  const isPositiveX = breakup === 'left';
  const res = partitionGroupByPlane(
    master,
    'x',
    isPositiveX,
    isPositiveX ? cut.threshold : -cut.threshold,
  );
  if (res.severed) {
    res.severed.hasResidualThrust = hasResidualNacelleThrust;
  }
  const tpl: CrashRigTemplate = {
    hullGroup: res.kept,
    pieces: res.severed ? [res.severed] : [],
    stumpLocals: res.severed ? [res.severed.stumpLocal] : [],
    engineFireLocal: getEngineFireOffset(variant, isPositiveX ? 1 : -1),
  };
  splitTemplateCache.set(cacheKey, tpl);
  return tpl;
}

/**
 * Cinematic 3D Starfighter Wing-Shear, Out-of-Control Corkscrew Spin & Crash System.
 * Handles all 18 Star Wars ship variants across Starship Assault, The Search for the Nonnah,
 * Meridian Orbit / Order 66 Space, and Meridian Isle skies.
 */
export class StarshipCrashSystem {
  readonly group = new THREE.Group();
  private active: ActiveCrash[] = [];
  private standalonePieces: ActiveSeveredPiece[] = [];
  private shockRings: ActiveShockRing[] = [];

  constructor(private game: Game) {
    this.group.name = 'starship-crash-fx';
    this.game.scene.add(this.group);
  }

  /** Decide which wing/foil/nacelle shears off (or intact spiral) based on ship class, hit location & overkill. */
  private chooseBreakup(
    variant: ShipVariant,
    archetype: CrashArchetype,
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    hitPoint?: THREE.Vector3,
    overkill = false,
  ): { breakup: BreakupKind; missingSide: number } {
    // Determine which side of the hull the fatal shot hit (+X is port/left in FotG model space, -X is starboard/right)
    let hitSide = Math.random() < 0.5 ? 1 : -1;
    let hitVert = Math.random() < 0.5 ? 1 : -1;
    if (hitPoint) {
      _invQ.copy(quat).invert();
      _v1.copy(hitPoint).sub(pos).applyQuaternion(_invQ);
      if (Math.abs(_v1.x) > 0.25) hitSide = _v1.x > 0 ? 1 : -1;
      if (Math.abs(_v1.y) > 0.25) hitVert = _v1.y > 0 ? 1 : -1;
    }

    const r = Math.random();

    if (archetype === 'tie') {
      // TIE Fighter / Interceptor / Bomber / Phantom:
      // ~76% lose a solar wing (including ~14% or 42% on torpedo overkill losing BOTH solar wings!), ~24% intact screaming flat-spin
      const dualChance = overkill ? 0.42 : 0.12;
      if (r < dualChance && variant !== 'tie_phantom') {
        return { breakup: 'both', missingSide: hitSide };
      }
      if (r < 0.76) {
        return { breakup: hitSide > 0 ? 'left' : 'right', missingSide: hitSide };
      }
      return { breakup: 'intact', missingSide: hitSide };
    }

    if (variant === 'starfighter' || variant === 'arc170') {
      // ~90% shear off the struck S-foil wing so Rebel/Republic fighters shed wings cleanly without violent spinning!
      if (r < 0.90 || overkill) {
        const foil: BreakupKind =
          hitSide > 0
            ? (hitVert > 0 ? 'sfoil_tl' : 'sfoil_bl')
            : (hitVert > 0 ? 'sfoil_tr' : 'sfoil_br');
        return { breakup: foil, missingSide: hitSide };
      }
      return { breakup: 'intact', missingSide: hitSide };
    }

    if (archetype === 'nacelle_bomber') {
      // Y-Wing & Naboo N-1: ~88% blow off an entire outboard engine nacelle
      if (r < 0.88 || overkill) {
        return { breakup: hitSide > 0 ? 'left' : 'right', missingSide: hitSide };
      }
      return { breakup: 'intact', missingSide: hitSide };
    }

    if (archetype === 'razor_interceptor') {
      // A-Wing & V-Wing: ~85% shear a stabilizer/radiator wing fin cleanly
      if (r < 0.85 || overkill) {
        return { breakup: hitSide > 0 ? 'left' : 'right', missingSide: hitSide };
      }
      return { breakup: 'intact', missingSide: hitSide };
    }

    if (variant === 'bwing') {
      if (r < 0.86 || overkill) {
        return { breakup: 'ventral', missingSide: hitSide };
      }
      return { breakup: 'intact', missingSide: hitSide };
    }

    if (variant === 'uwing' || variant === 'ewing' || variant === 'z95' || variant === 'vulture' || variant === 'vulture_tpm' || variant === 'v19' || variant === 'delta7' || variant === 'eta2_anakin' || variant === 'eta2_obiwan' || variant === 'eta2_ahsoka' || variant === 'eta2_mace' || variant === 'eta2_mustafar' || variant === 'eta2_utapau') {
      if (r < 0.88 || overkill) {
        return { breakup: hitSide > 0 ? 'left' : 'right', missingSide: hitSide };
      }
      return { breakup: 'intact', missingSide: hitSide };
    }

    if (variant === 'lambda') {
      // ~55% shear off one massive lower folding wing; remaining ~45% collapse its hydraulic lock mid-fall!
      if (r < 0.55 || overkill) {
        return { breakup: hitSide > 0 ? 'left' : 'right', missingSide: hitSide };
      }
      return { breakup: 'intact', missingSide: hitSide };
    }

    // Heavy gunships / freighters (YT-1300, Firespray) stay structurally intact during rolling chain-reaction hull breaches
    return { breakup: 'intact', missingSide: hitSide };
  }

  private makeFireSprite(colorHex: number, size: number): THREE.Sprite {
    const mat = new THREE.SpriteMaterial({
      map: getFireGlowTexture(),
      color: colorHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(size, size, 1);
    return sp;
  }

  /** Spawn a dramatic craft-specific spinning crash & breakup sequence at the exact pose of a defeated starship. */
  spawn(opts: StarshipCrashSpawnOpts): void {
    this.group.visible = true;
    const maxPool = this.game.input.isMobile || this.game.perfTier <= 1 ? 6 : 11;
    if (this.active.length >= maxPool) {
      const oldest = this.active.shift()!;
      this.detonateCrash(oldest, false);
    }

    const variant = opts.variant;
    const archetype = getArchetype(variant);
    const scale = opts.scale ?? 1.0;

    const quat = new THREE.Quaternion();
    if (opts.quat) {
      quat.copy(opts.quat);
    } else if (opts.fwd && opts.fwd.lengthSq() > 1e-5) {
      _v1.copy(opts.fwd).normalize().negate();
      _lookM.lookAt(_v2.set(0, 0, 0), _v1, _up);
      quat.setFromRotationMatrix(_lookM);
    }

    const { breakup, missingSide } = this.chooseBreakup(
      variant,
      archetype,
      opts.pos,
      quat,
      opts.hitPoint,
      !!opts.overkill,
    );

    const tpl = getCrashRigTemplate(variant, breakup, !!opts.preferProcedural, variant === 'firespray' ? opts.livery : undefined);
    const hullInstance = tpl.hullGroup.clone(true);
    hullInstance.scale.setScalar(scale);
    hullInstance.position.copy(opts.pos);
    hullInstance.quaternion.copy(quat);
    this.group.add(hullInstance);

    const fireSprites: THREE.Sprite[] = [];
    const isTie = archetype === 'tie';
    const isDroid = archetype === 'droid';

    // Attach glowing molten plasma / electrical arc fire onto each severed wing-pylon stump
    for (const stump of tpl.stumpLocals) {
      const stumpCol = isDroid ? 0x6ae8ff : isTie ? 0xff9e3c : 0xff7e28;
      const sp = this.makeFireSprite(stumpCol, isTie ? 3.2 : 4.2);
      sp.position.copy(stump);
      hullInstance.add(sp);
      fireSprites.push(sp);

      // Immediate bright wing-shear soft glow & spark shower in world space
      _v1.copy(stump).multiplyScalar(scale).applyQuaternion(quat).add(opts.pos);
      this.spawnSoftFlash(_v1, isDroid ? 0x80f0ff : 0xffc458, 9.0 * scale, 0.22);
      this.game.fx.burst(_v1, isDroid ? 0x68e8ff : 0xffa838, 16, 18 * scale, { life: 0.42, gravity: 0 });
      if (isTie) {
        this.game.fx.burst(_v1, 0x58ff92, 8, 14 * scale, { life: 0.32, gravity: 0 });
      }
    }

    // Attach ruptured engine / runaway afterburner flare on the hull
    const engCol =
      archetype === 'razor_interceptor'
        ? 0xff70a8
        : isDroid
          ? 0x72dcff
          : isTie
            ? 0x78ff9e
            : 0xff862c;
    const engFireSize = archetype === 'razor_interceptor' ? 5.6 : archetype === 'heavy_gunship' ? 6.2 : 4.4;
    const engSp = this.makeFireSprite(engCol, engFireSize);
    engSp.position.copy(tpl.engineFireLocal);
    hullInstance.add(engSp);
    fireSprites.push(engSp);

    // Initial soft radial hit flash on main hull so the kill shot feels instantly crisp without hard sphere edges
    this.spawnSoftFlash(opts.pos, isDroid ? 0x7ae8ff : 0xffaa44, 11.0 * scale, 0.20);
    this.game.fx.burst(opts.pos, 0xff9834, 14, 16 * scale, { life: 0.40, gravity: 0 });

    // Spawn physical tumbling severed wing / S-foil / engine nacelle pieces!
    const pieces: ActiveSeveredPiece[] = [];
    for (const pt of tpl.pieces) {
      const pm = pt.group.clone(true);
      pm.scale.setScalar(scale);
      const worldAnchor = _v1.copy(pt.anchorLocal).multiplyScalar(scale).applyQuaternion(quat).add(opts.pos);
      pm.position.copy(worldAnchor);
      pm.quaternion.copy(quat);
      this.group.add(pm);

      const outWorld = _v2.copy(pt.outwardDirLocal).applyQuaternion(quat).normalize();
      const fwdWorld = _v3.set(0, 0, 1).applyQuaternion(quat);
      const pVel = opts.vel.clone().multiplyScalar(pt.hasResidualThrust ? 1.02 : 0.74);
      pVel.addScaledVector(outWorld, (15 + Math.random() * 14) * scale);
      if (!pt.hasResidualThrust) {
        pVel.addScaledVector(fwdWorld, -(10 + Math.random() * 12));
      }

      let thrustFlare: THREE.Sprite | null = null;
      if (pt.hasResidualThrust) {
        thrustFlare = this.makeFireSprite(0x64dcff, 3.8);
        thrustFlare.position.set(0, 0, -1.8);
        pm.add(thrustFlare);
      }

      pieces.push({
        mesh: pm,
        pos: worldAnchor.clone(),
        quat: quat.clone(),
        vel: pVel,
        angVel: new THREE.Vector3(
          (Math.random() < 0.5 ? -1 : 1) * (8 + Math.random() * 7),
          (Math.random() - 0.5) * 11,
          (pt.outwardDirLocal.x >= 0 ? 1 : -1) * (10 + Math.random() * 7),
        ),
        life: 2.3 + Math.random() * 1.1,
        maxLife: 3.2,
        baseScale: scale,
        hasResidualThrust: pt.hasResidualThrust,
        thrustTimeLeft: pt.hasResidualThrust ? 0.68 : 0,
        smokeAcc: 0,
        thrustFlare,
      });
    }

    // Configure craft-specific angular velocity, helical corkscrew force, speed modulation & lifetime
    const vel = opts.vel.clone();
    if (vel.lengthSq() < 25) {
      vel.set(0, 0, 1).applyQuaternion(quat).multiplyScalar(78);
    }

    const rollSign = -missingSide || (Math.random() < 0.5 ? 1 : -1);
    const angVelLocal = new THREE.Vector3();
    let corkscrewForce = 22;
    let drag = 0.22;
    let gravity = opts.inSpace ? 0 : 32;
    let maxLife = 1.55 + Math.random() * 0.65;
    let radius = 4.5 * scale;

    switch (archetype) {
      case 'tie': {
        if (breakup === 'both') {
          // Wingless spherical TIE pod tumbling across axes at readable cinematic speed
          angVelLocal.set(
            (Math.random() < 0.5 ? -1 : 1) * (4.2 + Math.random() * 2.2),
            missingSide * (4.6 + Math.random() * 2.4),
            rollSign * (6.2 + Math.random() * 2.6),
          );
          corkscrewForce = 15;
          maxLife = 1.45 + Math.random() * 0.45;
        } else {
          // Signature Star Wars crippled TIE spin-out (weighty readable RPM synced with wavy shriek!)
          angVelLocal.set(
            -1.45 + (Math.random() - 0.5) * 1.4,
            missingSide * (2.6 + Math.random() * 1.4),
            rollSign * (6.8 + Math.random() * 2.6),
          );
          corkscrewForce = breakup !== 'intact' ? 24 : 18;
          maxLife = 1.65 + Math.random() * 0.65;
        }
        gravity = opts.inSpace ? 4 : 36;
        drag = 0.16;
        // Rhythmic wavy TIE spin-out engine shriek synced to rotation rate
        this.game.audio.tieSpinOutShriek(Math.abs(angVelLocal.z), maxLife);
        break;
      }
      case 'razor_interceptor': {
        // Non-TIE interceptor: sheared stabilizer fin + smoking steep nose-dive without rapid top-spinning
        vel.multiplyScalar(1.04);
        angVelLocal.set(
          -1.45 + (Math.random() - 0.5) * 0.6,
          missingSide * 1.2,
          rollSign * (2.2 + Math.random() * 1.1),
        );
        corkscrewForce = 12;
        drag = 0.06;
        gravity = opts.inSpace ? 3 : 34;
        maxLife = 1.40 + Math.random() * 0.50;
        break;
      }
      case 'snub_sfoil': {
        // X-Wing / ARC-170 / E-Wing / Z-95 / Jedi fighters: shed S-foil wing & bank heavily downward without spinning wildly
        angVelLocal.set(
          -1.65 - Math.random() * 0.75,
          missingSide * (1.05 + Math.random() * 0.65),
          rollSign * (1.45 + Math.random() * 0.95),
        );
        corkscrewForce = 10;
        gravity = opts.inSpace ? 3 : 32;
        maxLife = 1.60 + Math.random() * 0.60;
        break;
      }
      case 'nacelle_bomber': {
        // Y-Wing / Naboo N-1: sheared engine nacelle + heavy yawing banking list
        angVelLocal.set(
          -1.6 - Math.random() * 0.7,
          missingSide * (2.2 + Math.random() * 1.1),
          rollSign * (1.5 + Math.random() * 0.9),
        );
        corkscrewForce = 14;
        gravity = opts.inSpace ? 4 : 34;
        maxLife = 1.65 + Math.random() * 0.60;
        break;
      }
      case 'asymmetric_heavy': {
        if (variant === 'bwing') {
          // B-Wing heavy wounded roll-list after shedding ventral foil
          angVelLocal.set(
            (Math.random() < 0.5 ? 1 : -1) * (1.8 + Math.random() * 0.8),
            missingSide * 1.3,
            rollSign * (2.1 + Math.random() * 0.9),
          );
          corkscrewForce = 12;
          maxLife = 1.65 + Math.random() * 0.55;
        } else if (variant === 'uwing') {
          // Swept swing-wing gunship stall & steep sideslip plunge
          angVelLocal.set(-1.7, missingSide * 1.4, rollSign * (1.6 + Math.random() * 0.8));
          corkscrewForce = 12;
          gravity = opts.inSpace ? 5 : 40;
          maxLife = 1.65 + Math.random() * 0.60;
        } else {
          // Imperial Lambda Shuttle heavy warship list with collapsing wing hydraulics
          angVelLocal.set(-1.35, missingSide * 1.0, rollSign * (1.4 + Math.random() * 0.7));
          corkscrewForce = 10;
          gravity = opts.inSpace ? 5 : 35;
          maxLife = 1.85 + Math.random() * 0.65;
          radius = 6.2 * scale;
        }
        break;
      }
      case 'droid': {
        // CIS Vulture & Tri-Fighter neural short-circuit gyroscopic spin (toned to readable cinematic RPM)
        const spinRate = variant === 'tridroid' ? 9.5 + Math.random() * 3.5 : 7.5 + Math.random() * 3.0;
        angVelLocal.set(
          (Math.random() - 0.5) * (variant === 'tridroid' ? 4.2 : 3.2),
          missingSide * (variant === 'tridroid' ? 3.4 : 2.6),
          rollSign * spinRate,
        );
        corkscrewForce = 28;
        gravity = opts.inSpace ? 3 : 34;
        maxLife = 1.30 + Math.random() * 0.55;
        break;
      }
      case 'heavy_gunship': {
        radius = 6.8 * scale;
        drag = 0.28;
        gravity = opts.inSpace ? 4 : 28;
        maxLife = 1.85 + Math.random() * 0.65;
        if (variant === 'firespray') {
          // Upright Firespray gyro-stabilizer failure: tumbles backward & sideways along its 16m tail skirt
          angVelLocal.set(
            5.8 + Math.random() * 2.4,
            missingSide * 2.6,
            rollSign * (5.2 + Math.random() * 2.2),
          );
          corkscrewForce = 18;
        } else {
          // YT-1300 Corellian Freighter rolling hull-breach dive
          angVelLocal.set(-1.45, missingSide * 1.5, rollSign * (3.8 + Math.random() * 1.7));
          corkscrewForce = 16;
        }
        break;
      }
    }

    const looseWingObj = tpl.looseWingName ? (hullInstance.getObjectByName(tpl.looseWingName) ?? null) : null;

    // Audio cues: crisp structural wing-shear snap + Doppler warbling TIE / turbine spinout!
    const audioAny = this.game.audio as unknown as {
      wingShear?: (at?: THREE.Vector3) => void;
      fighterSpinout?: (v: ShipVariant, dur: number, at?: THREE.Vector3) => void;
    };
    if (tpl.pieces.length > 0) {
      audioAny.wingShear?.(opts.pos);
    }
    audioAny.fighterSpinout?.(variant, maxLife, opts.pos);

    this.active.push({
      variant,
      archetype,
      hullGroup: hullInstance,
      pos: opts.pos.clone(),
      quat,
      vel,
      angVelLocal,
      corkscrewForce,
      missingSide,
      gravity,
      drag,
      age: 0,
      maxLife,
      scale,
      radius,
      inSpace: !!opts.inSpace,
      smokeAcc: 0,
      sparkAcc: 0,
      nextSubExplosionT: archetype === 'heavy_gunship' || variant === 'lambda' ? 0.34 : 99,
      subExplosionCount: 0,
      fireSprites,
      looseWingObj,
      looseWingTargetZ: tpl.looseWingTargetZ ?? 0,
      pieces,
      floorAt: opts.floorAt,
      waterAt: opts.waterAt,
      hitObstacle: opts.hitObstacle,
    });
  }

  private spawnSoftFlash(pos: THREE.Vector3, colorHex: number, maxRadius: number, dur = 0.28): void {
    const mat = new THREE.SpriteMaterial({
      map: getFireGlowTexture(),
      color: colorHex,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.copy(pos);
    const s0 = Math.max(1.8, maxRadius * 0.35);
    sp.scale.set(s0, s0, 1);
    this.group.add(sp);
    this.shockRings.push({ mesh: sp, mat, age: 0, dur, startSize: s0, maxRadius });
  }

  private spawnShockRing(pos: THREE.Vector3, colorHex: number, maxRadius: number, dur = 0.52): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(getShockRingGeo(), mat);
    mesh.position.copy(pos);
    mesh.rotation.set((Math.random() - 0.5) * 0.5, Math.random() * Math.PI, (Math.random() - 0.5) * 0.5);
    mesh.scale.setScalar(1.5);
    this.group.add(mesh);
    this.shockRings.push({ mesh, mat, age: 0, dur, startSize: 1.5, maxRadius });
  }

  private spawnWaterSplash(pos: THREE.Vector3, waterY: number, scale: number): void {
    _v1.set(pos.x, waterY + 0.4, pos.z);
    this.game.fx.burst(_v1, 0xd8f6ff, Math.round(42 * scale), 26 * scale, {
      life: 0.95,
      gravity: 22,
      drag: 1.1,
      up: 14 * scale,
    });
    this.game.fx.burst(_v1, 0x74d8ff, Math.round(24 * scale), 18 * scale, {
      life: 0.75,
      gravity: 18,
      drag: 1.2,
      up: 10 * scale,
    });
    this.game.fx.smoke(_v1, null, 4, {
      color: 0xe6f8ff,
      life: 1.15,
      startSize: 2.2 * scale,
      endSize: 8.5 * scale,
      opacity: 0.68,
      spread: 5.5 * scale,
    });
  }

  private detonateCrash(c: ActiveCrash, hitWater: boolean, waterY = 0): void {
    this.group.remove(c.hullGroup);

    // Promote any still-tumbling severed wings to standalone pieces so they don't vanish abruptly!
    for (const p of c.pieces) {
      if (this.standalonePieces.length < 18) {
        this.standalonePieces.push(p);
      } else {
        this.group.remove(p.mesh);
      }
    }
    c.pieces.length = 0;

    const isHeavy = c.archetype === 'heavy_gunship' || c.variant === 'lambda';
    const isBomber = c.variant === 'tie_bomber' || c.variant === 'ywing' || c.variant === 'bwing' || c.variant === 'uwing' || c.variant === 'arc170';
    const blastScale = (isHeavy ? 1.85 : isBomber ? 1.45 : 1.25) * c.scale;

    this.game.fx.explosion(c.pos, blastScale * 1.18);
    // Fate of the Galaxy multi-stage detonation: blinding white-gold core flash + rolling crimson-orange fireball + ember shower
    this.spawnSoftFlash(
      c.pos,
      c.variant === 'firespray' ? 0xb8f8ff : c.archetype === 'droid' ? 0xc2d8ff : 0xfff4d0,
      (isHeavy ? 38 : 26) * c.scale,
      0.24,
    );
    this.spawnSoftFlash(
      c.pos,
      c.variant === 'firespray' ? 0x62d8ff : c.archetype === 'droid' ? 0x72a8ff : 0xff6e1c,
      (isHeavy ? 48 : 32) * c.scale,
      0.56,
    );
    this.game.fx.burst(c.pos, 0xffd27a, isHeavy ? 28 : 18, (isHeavy ? 44 : 30) * c.scale, { life: 0.72, gravity: c.inSpace ? 0 : 12 });
    this.game.fx.burst(c.pos, 0xff5a18, isHeavy ? 22 : 14, (isHeavy ? 28 : 20) * c.scale, { life: 0.95, gravity: c.inSpace ? 0 : 8 });

    const chunkCount = isHeavy ? 10 : isBomber ? 7 : 6;
    const chunkScale = (isHeavy ? 1.15 : 0.76) * c.scale;
    this.game.debris?.burst(c.pos, chunkCount, chunkScale, isHeavy ? 56 : 44);

    if (c.variant === 'firespray') {
      // Iconic cyan-white seismic shock-ring on Firespray Gunship detonation!
      this.spawnShockRing(c.pos, 0x7ce8ff, 48 * c.scale, 0.58);
    } else {
      // Crisp Fate of the Galaxy ionized expansion shockwave ring on every starship kill
      this.spawnShockRing(c.pos, c.archetype === 'tie' ? 0xffa43c : c.archetype === 'droid' ? 0x78c8ff : 0xffc864, (isHeavy ? 38 : 24) * c.scale, 0.46);
    }

    if (hitWater) {
      this.spawnWaterSplash(c.pos, waterY, isHeavy ? 1.45 : 1.05);
    }

    const camDist = this.game.camera.position.distanceTo(c.pos);
    if (camDist < 1400) {
      this.game.audio.spaceExplosion(isHeavy ? 1.45 : 1.0, c.pos);
    }
  }

  private stepPiece(
    p: ActiveSeveredPiece,
    dt: number,
    floorAt?: (x: number, z: number) => number,
    waterAt?: (x: number, z: number) => number | null,
  ): boolean {
    p.life -= dt;
    if (p.life <= 0) {
      this.group.remove(p.mesh);
      return false;
    }

    if (p.hasResidualThrust && p.thrustTimeLeft > 0) {
      p.thrustTimeLeft -= dt;
      _v1.set(0, 0, 1).applyQuaternion(p.quat);
      p.vel.addScaledVector(_v1, 52 * dt);
      if (p.thrustFlare) {
        p.thrustFlare.visible = p.thrustTimeLeft > 0;
        const s = (2.8 + Math.sin(p.life * 48) * 0.9) * Math.max(0.2, p.thrustTimeLeft / 0.68);
        p.thrustFlare.scale.set(s, s, 1);
      }
    } else if (p.thrustFlare) {
      p.thrustFlare.visible = false;
    }

    if (floorAt || waterAt) {
      p.vel.y -= 24 * dt;
    }
    p.vel.multiplyScalar(Math.max(0.86, 1 - dt * 0.25));
    p.pos.addScaledVector(p.vel, dt);

    const angLen = p.angVel.length();
    if (angLen > 1e-4) {
      _axis.copy(p.angVel).divideScalar(angLen);
      _dq.setFromAxisAngle(_axis, angLen * dt);
      p.quat.multiply(_dq).normalize();
    }

    p.mesh.position.copy(p.pos);
    p.mesh.quaternion.copy(p.quat);

    // Light trailing sparks & smoke from severed wing / runaway nacelle
    p.smokeAcc += dt;
    if (p.smokeAcc >= 0.085 && this.game.camera.position.distanceToSquared(p.pos) < 680 * 680) {
      p.smokeAcc = 0;
      this.game.fx.burst(p.pos, p.hasResidualThrust ? 0x6ae0ff : 0xff9c38, 2, 7, { life: 0.28, gravity: 0 });
      this.game.fx.smoke(p.pos, null, 1, {
        color: 0x242830,
        life: 0.62,
        startSize: 0.85 * p.baseScale,
        endSize: 2.6 * p.baseScale,
        opacity: 0.42,
      });
    }

    const wy = waterAt ? waterAt(p.pos.x, p.pos.z) : null;
    if (wy !== null && p.pos.y <= wy + 0.5) {
      this.spawnWaterSplash(p.pos, wy, 0.55 * p.baseScale);
      this.group.remove(p.mesh);
      return false;
    }
    if (floorAt) {
      const gy = floorAt(p.pos.x, p.pos.z);
      if (p.pos.y <= gy + 0.8) {
        this.game.fx.burst(p.pos, 0xffaa42, 16, 14, { life: 0.42, gravity: 6 });
        this.spawnSoftFlash(p.pos, 0xffb24a, 7.5 * p.baseScale, 0.20);
        this.group.remove(p.mesh);
        return false;
      }
    }

    if (p.life < 0.7) {
      p.mesh.scale.setScalar(p.baseScale * Math.max(0.02, p.life / 0.7));
    }
    return true;
  }

  update(dt: number): void {
    // 1. Step expanding shockwave rings
    for (let i = this.shockRings.length - 1; i >= 0; i--) {
      const r = this.shockRings[i];
      r.age += dt;
      const u = r.age / r.dur;
      if (u >= 1) {
        this.group.remove(r.mesh);
        r.mat.dispose();
        this.shockRings.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - u, 2.2);
      const sz = r.startSize + ease * (r.maxRadius - r.startSize);
      if ((r.mesh as THREE.Sprite).isSprite) {
        r.mesh.scale.set(sz, sz, 1);
      } else {
        r.mesh.scale.setScalar(sz);
      }
      r.mat.opacity = (1 - u) * 0.9;
    }

    // 2. Step standalone severed wings that outlived their parent hull explosion
    for (let i = this.standalonePieces.length - 1; i >= 0; i--) {
      if (!this.stepPiece(this.standalonePieces[i], dt)) {
        this.standalonePieces.splice(i, 1);
      }
    }

    // 3. Step active spinning crashing starfighters
    if (this.active.length === 0) return;

    const camPos = this.game.camera.position;
    const smokeInterval = this.game.perfTier <= 1 ? 0.068 : 0.038;

    for (let i = this.active.length - 1; i >= 0; i--) {
      const c = this.active[i];
      c.age += dt;

      // Vulture droid neural short-circuit erratic angular twitches + cyan-violet electric arcs!
      if (c.archetype === 'droid') {
        c.sparkAcc += dt;
        if (c.sparkAcc >= 0.21) {
          c.sparkAcc = 0;
          c.angVelLocal.x += (Math.random() - 0.5) * 9.0;
          c.angVelLocal.y += (Math.random() - 0.5) * 8.0;
          if (camPos.distanceToSquared(c.pos) < 700 * 700) {
            this.game.fx.burst(c.pos, 0x6ef0ff, 12, 16 * c.scale, { life: 0.26, gravity: 0 });
            this.spawnSoftFlash(c.pos, 0x8a7cff, 8.0 * c.scale, 0.14);
          }
        }
      }

      // Heavy freighters / gunships / shuttles: chain-reaction hull-breach pops during the death roll!
      if (c.age >= c.nextSubExplosionT && c.subExplosionCount < 3) {
        c.subExplosionCount++;
        c.nextSubExplosionT = c.age + 0.36 + Math.random() * 0.16;
        _v1
          .set((Math.random() - 0.5) * 5.5, (Math.random() - 0.5) * 3.2, (Math.random() - 0.5) * 6.5)
          .multiplyScalar(c.scale)
          .applyQuaternion(c.quat)
          .add(c.pos);
        const subCol = c.variant === 'firespray' ? 0x7ce8ff : 0xffa038;
        this.spawnSoftFlash(_v1, subCol, 11.5 * c.scale, 0.22);
        this.game.fx.burst(_v1, subCol, 20, 18 * c.scale, { life: 0.42, gravity: 0 });
        this.game.fx.smoke(_v1, null, 2, {
          color: 0x1e2228,
          life: 1.0,
          startSize: 1.6 * c.scale,
          endSize: 5.2 * c.scale,
          opacity: 0.65,
        });
      }

      // Lambda Shuttle broken hydraulic lower wing folding loose upward mid-dive
      if (c.looseWingObj) {
        c.looseWingObj.rotation.z += (c.looseWingTargetZ - c.looseWingObj.rotation.z) * Math.min(1, dt * 3.2);
      }

      // Integrate body-space spin (high-RPM TIE flat/barrel corkscrew, snubfighter death-roll, B-Wing cartwheel)
      const omega = c.angVelLocal.length();
      if (omega > 1e-4) {
        _axis.copy(c.angVelLocal).divideScalar(omega);
        _dq.setFromAxisAngle(_axis, omega * dt);
        c.quat.multiply(_dq).normalize();
      }

      // Helical corkscrew lateral acceleration from asymmetric missing wing / jammed thruster
      _v1.set(c.missingSide || 1, 0.28, 0).normalize().applyQuaternion(c.quat);
      c.vel.addScaledVector(_v1, c.corkscrewForce * dt);
      c.vel.y -= c.gravity * dt;
      if (c.drag > 0) {
        c.vel.multiplyScalar(Math.max(0.88, 1 - c.drag * dt));
      }

      c.pos.addScaledVector(c.vel, dt);
      c.hullGroup.position.copy(c.pos);
      c.hullGroup.quaternion.copy(c.quat);

      // Flicker attached severed-pylon & ruptured-turbine fire sprites
      for (let s = 0; s < c.fireSprites.length; s++) {
        const sp = c.fireSprites[s];
        const flicker = 0.82 + 0.34 * Math.sin(c.age * 43 + s * 2.1);
        const baseSz = s === c.fireSprites.length - 1 ? 4.5 : 3.3;
        sp.scale.set(baseSz * flicker, baseSz * flicker, 1);
      }

      // Continuous corkscrew dark smoke ribbon & glowing embers along the spiral path!
      c.smokeAcc += dt;
      if (c.smokeAcc >= smokeInterval && camPos.distanceToSquared(c.pos) < 880 * 880) {
        c.smokeAcc = 0;
        const emberCol =
          c.archetype === 'droid'
            ? 0x62e8ff
            : c.archetype === 'tie'
              ? (Math.random() < 0.35 ? 0x58ff90 : 0xff8c2a)
              : 0xff8628;
        this.game.fx.smoke(c.pos, null, 1, {
          color: 0x1d2127,
          life: 1.05,
          startSize: 1.25 * c.scale,
          endSize: 4.8 * c.scale,
          opacity: 0.62,
          spread: 2.0 * c.scale,
        });
        this.game.fx.burst(c.pos, emberCol, 3, 10 * c.scale, { life: 0.36, gravity: 0 });
      }

      // Pre-detonation core overload flashes in the final 0.22s of a mid-air / space spiral
      if (c.maxLife - c.age < 0.22 && Math.random() < dt * 24 && camPos.distanceToSquared(c.pos) < 880 * 880) {
        this.spawnSoftFlash(c.pos, 0xffe49c, 9.5 * c.scale, 0.10);
      }

      // Step child severed wings
      for (let p = c.pieces.length - 1; p >= 0; p--) {
        if (!this.stepPiece(c.pieces[p], dt, c.floorAt, c.waterAt)) {
          c.pieces.splice(p, 1);
        }
      }

      // Check impact against water, terrain, Death Star trench walls, or capital ship hulls!
      let crashed = false;
      let hitWater = false;
      let waterY = 0;

      if (c.age >= 0.10) {
        if (c.waterAt) {
          const wy = c.waterAt(c.pos.x, c.pos.z);
          if (wy !== null && c.pos.y <= wy + c.radius * 0.45) {
            crashed = true;
            hitWater = true;
            waterY = wy;
            c.pos.y = wy + 0.5;
          }
        }
        if (!crashed && c.floorAt) {
          const gy = c.floorAt(c.pos.x, c.pos.z);
          if (c.pos.y <= gy + c.radius * 0.55) {
            crashed = true;
            c.pos.y = gy + 0.9;
          }
        }
        if (!crashed && c.hitObstacle && c.hitObstacle(c.pos, c.radius * 0.85)) {
          crashed = true;
        }
      }

      if (crashed || c.age >= c.maxLife) {
        this.detonateCrash(c, hitWater, waterY);
        this.active.splice(i, 1);
      }
    }
  }

  /** Number of currently active spiraling starship crashes (useful for telemetry & verification). */
  get activeCount(): number {
    return this.active.length;
  }

  clear(): void {
    for (const c of this.active) {
      this.group.remove(c.hullGroup);
      for (const p of c.pieces) this.group.remove(p.mesh);
    }
    this.active.length = 0;
    for (const p of this.standalonePieces) {
      this.group.remove(p.mesh);
    }
    this.standalonePieces.length = 0;
    for (const r of this.shockRings) {
      this.group.remove(r.mesh);
      r.mat.dispose();
    }
    this.shockRings.length = 0;
  }
}
