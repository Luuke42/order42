import * as THREE from 'three';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { clamp, damp, lerp, smoothstep } from '../core/math';
import { WATER_LEVEL } from '../world/terrain';
import {
  buildAWingMesh,
  buildTieBomberMesh,
  buildTieInterceptorMesh,
  buildXWingMesh,
  buildYWingMesh,
  FoilPivot,
} from '../entities/shipMeshes';
import { buildArc170Mesh } from '../entities/arc170Mesh';
import { buildFotgFighterMesh, loadFotgCockpit } from '../entities/fotgModels';

export interface LockableTarget {
  pos: THREE.Vector3;
  alive: boolean;
}

export type ShipVariant =
  | 'starfighter'
  | 'awing'
  | 'tie_fighter'
  | 'tie_interceptor'
  | 'tie_phantom'
  | 'ywing'
  | 'uwing'
  | 'bwing'
  | 'ewing'
  | 'yt1300'
  | 'tie_bomber'
  | 'lambda'
  | 'arc170'
  | 'vwing'
  | 'z95'
  | 'n1'
  | 'delta7'
  | 'eta2_anakin'
  | 'eta2_obiwan'
  | 'vulture'
  | 'tridroid'
  | 'hyena'
  | 'nantex'
  | 'cis_shuttle'
  | 'tie_defender'
  | 'tie_avenger'
  | 'firespray'
  | 'cloud_car';

interface ShipSpec {
  name: string;
  cruiseMin: number;
  cruiseSpan: number;
  boostSpeed: number;
  agility: number;
  rollSpeed?: number;
  maxShields: number;
  shieldRegen: number;
  maxHull: number;
  fireCD: number;
  heatPerShot: number;
  laserColor: number;
  laserDmg: number;
  missileCD: number;
  camDist: number;
  camHeight: number;
}

export const SHIP_SPECS: Record<ShipVariant, ShipSpec> = {
  starfighter: {
    name: 'X-Wing Starfighter',
    cruiseMin: 18, cruiseSpan: 131, boostSpeed: 242, agility: 1.12,
    maxShields: 110, shieldRegen: 13, maxHull: 110,
    fireCD: 0.092, heatPerShot: 0.044, laserColor: 0xff463c, laserDmg: 10.5, missileCD: 2.8,
    camDist: 10.1, camHeight: 2.75,
  },
  awing: {
    name: 'A-Wing Interceptor',
    cruiseMin: 21, cruiseSpan: 160, boostSpeed: 284, agility: 1.44,
    maxShields: 85, shieldRegen: 16, maxHull: 85,
    fireCD: 0.080, heatPerShot: 0.042, laserColor: 0xff4c4c, laserDmg: 9.5, missileCD: 2.3,
    camDist: 8.7, camHeight: 2.3,
  },
  tie_fighter: {
    name: 'TIE/ln Fighter',
    cruiseMin: 19, cruiseSpan: 145, boostSpeed: 258, agility: 1.34,
    maxShields: 42, shieldRegen: 18, maxHull: 92,
    fireCD: 0.078, heatPerShot: 0.036, laserColor: 0x3eff5c, laserDmg: 8.8, missileCD: 3.1,
    camDist: 8.5, camHeight: 2.4,
  },
  tie_interceptor: {
    name: 'TIE Interceptor',
    cruiseMin: 20, cruiseSpan: 154, boostSpeed: 274, agility: 1.40,
    maxShields: 60, shieldRegen: 22, maxHull: 105,
    fireCD: 0.070, heatPerShot: 0.034, laserColor: 0x3eff5c, laserDmg: 9, missileCD: 2.8,
    camDist: 9.0, camHeight: 2.5,
  },
  tie_phantom: {
    name: 'V38 TIE Phantom',
    cruiseMin: 22, cruiseSpan: 165, boostSpeed: 294, agility: 1.50,
    maxShields: 95, shieldRegen: 22, maxHull: 112,
    fireCD: 0.068, heatPerShot: 0.036, laserColor: 0x3eff5c, laserDmg: 11.2, missileCD: 2.4,
    camDist: 10.8, camHeight: 3.0,
  },
  ywing: {
    name: 'Y-Wing Bomber',
    cruiseMin: 14, cruiseSpan: 111, boostSpeed: 198, agility: 0.88,
    maxShields: 140, shieldRegen: 14, maxHull: 150,
    fireCD: 0.135, heatPerShot: 0.055, laserColor: 0xff6238, laserDmg: 14.5, missileCD: 1.65,
    camDist: 10.8, camHeight: 2.95,
  },
  uwing: {
    name: 'U-Wing Gunship',
    cruiseMin: 15, cruiseSpan: 121, boostSpeed: 222, agility: 0.96,
    maxShields: 148, shieldRegen: 15, maxHull: 158,
    fireCD: 0.112, heatPerShot: 0.046, laserColor: 0xff463c, laserDmg: 14.5, missileCD: 1.9,
    camDist: 15.5, camHeight: 4.0,
  },
  bwing: {
    name: 'B-Wing Assault Fighter',
    cruiseMin: 15, cruiseSpan: 116, boostSpeed: 214, agility: 0.94,
    maxShields: 158, shieldRegen: 16, maxHull: 152,
    fireCD: 0.108, heatPerShot: 0.044, laserColor: 0xff4838, laserDmg: 16.5, missileCD: 1.5,
    camDist: 20.8, camHeight: 10.5,
  },
  ewing: {
    name: 'E-Wing Escort Fighter',
    cruiseMin: 20, cruiseSpan: 150, boostSpeed: 268, agility: 1.32,
    maxShields: 126, shieldRegen: 18, maxHull: 122,
    fireCD: 0.082, heatPerShot: 0.040, laserColor: 0xff483c, laserDmg: 12.5, missileCD: 2.1,
    camDist: 10.1, camHeight: 2.7,
  },
  yt1300: {
    name: 'YT-1300 Millennium Falcon',
    cruiseMin: 17, cruiseSpan: 136, boostSpeed: 256, agility: 0.92,
    maxShields: 210, shieldRegen: 20, maxHull: 225,
    fireCD: 0.105, heatPerShot: 0.038, laserColor: 0xff4c38, laserDmg: 16.5, missileCD: 1.8,
    camDist: 20.4, camHeight: 5.7,
  },
  tie_bomber: {
    name: 'TIE Bomber',
    cruiseMin: 14, cruiseSpan: 113, boostSpeed: 202, agility: 0.90,
    maxShields: 65, shieldRegen: 18, maxHull: 165,
    fireCD: 0.125, heatPerShot: 0.048, laserColor: 0x3eff5c, laserDmg: 13.5, missileCD: 1.55,
    camDist: 10.5, camHeight: 2.85,
  },
  lambda: {
    name: 'Lambda T-4a Shuttle',
    cruiseMin: 13, cruiseSpan: 107, boostSpeed: 198, agility: 0.80,
    maxShields: 180, shieldRegen: 17, maxHull: 205,
    fireCD: 0.118, heatPerShot: 0.042, laserColor: 0x3eff5c, laserDmg: 15.5, missileCD: 1.9,
    camDist: 22.6, camHeight: 8.2,
  },
  arc170: {
    name: 'ARC-170 Starfighter',
    cruiseMin: 17, cruiseSpan: 130, boostSpeed: 235, agility: 1.02,
    maxShields: 130, shieldRegen: 15, maxHull: 135,
    fireCD: 0.105, heatPerShot: 0.046, laserColor: 0x48ff68, laserDmg: 14, missileCD: 2.1,
    camDist: 12.6, camHeight: 3.2,
  },
  vwing: {
    name: 'Republic V-Wing',
    cruiseMin: 21, cruiseSpan: 158, boostSpeed: 280, agility: 1.42,
    maxShields: 88, shieldRegen: 16, maxHull: 88,
    fireCD: 0.078, heatPerShot: 0.040, laserColor: 0x48ff72, laserDmg: 9.5, missileCD: 2.3,
    camDist: 8.5, camHeight: 2.3,
  },
  z95: {
    name: 'Z-95 Headhunter',
    cruiseMin: 18, cruiseSpan: 139, boostSpeed: 249, agility: 1.22,
    maxShields: 105, shieldRegen: 14, maxHull: 108,
    fireCD: 0.088, heatPerShot: 0.042, laserColor: 0x48ff68, laserDmg: 11, missileCD: 2.2,
    camDist: 9.9, camHeight: 2.7,
  },
  n1: {
    name: 'Naboo N-1 Starfighter',
    cruiseMin: 21, cruiseSpan: 160, boostSpeed: 285, agility: 1.48,
    maxShields: 92, shieldRegen: 18, maxHull: 88,
    fireCD: 0.076, heatPerShot: 0.038, laserColor: 0x48ff72, laserDmg: 10, missileCD: 2.3,
    camDist: 9.4, camHeight: 2.5,
  },
  delta7: {
    name: 'Delta-7 Aethersprite',
    cruiseMin: 21, cruiseSpan: 162, boostSpeed: 288, agility: 1.72, rollSpeed: 4.35,
    maxShields: 115, shieldRegen: 19, maxHull: 105,
    fireCD: 0.076, heatPerShot: 0.036, laserColor: 0x48ff72, laserDmg: 12.5, missileCD: 2.1,
    camDist: 9.6, camHeight: 2.55,
  },
  eta2_anakin: {
    name: "Anakin's Eta-2 Interceptor",
    cruiseMin: 22, cruiseSpan: 169, boostSpeed: 298, agility: 1.86, rollSpeed: 4.85,
    maxShields: 108, shieldRegen: 18, maxHull: 112,
    fireCD: 0.070, heatPerShot: 0.034, laserColor: 0x48ff72, laserDmg: 13.5, missileCD: 1.95,
    camDist: 9.2, camHeight: 2.45,
  },
  eta2_obiwan: {
    name: "Obi-Wan's Eta-2 Interceptor",
    cruiseMin: 22, cruiseSpan: 163, boostSpeed: 292, agility: 1.80, rollSpeed: 4.65,
    maxShields: 124, shieldRegen: 21, maxHull: 114,
    fireCD: 0.074, heatPerShot: 0.034, laserColor: 0x48ff72, laserDmg: 12.5, missileCD: 2.05,
    camDist: 9.2, camHeight: 2.45,
  },
  vulture: {
    name: 'CIS Vulture Droid',
    cruiseMin: 20, cruiseSpan: 152, boostSpeed: 270, agility: 1.46,
    maxShields: 55, shieldRegen: 20, maxHull: 95,
    fireCD: 0.074, heatPerShot: 0.036, laserColor: 0xff4234, laserDmg: 9, missileCD: 2.5,
    camDist: 8.4, camHeight: 2.25,
  },
  tridroid: {
    name: 'Droid Tri-Fighter',
    cruiseMin: 22, cruiseSpan: 163, boostSpeed: 292, agility: 1.78, rollSpeed: 4.65,
    maxShields: 68, shieldRegen: 21, maxHull: 98,
    fireCD: 0.068, heatPerShot: 0.033, laserColor: 0xff3628, laserDmg: 9.5, missileCD: 2.15,
    camDist: 8.6, camHeight: 2.35,
  },
  hyena: {
    name: 'CIS Hyena Droid Bomber',
    cruiseMin: 15, cruiseSpan: 116, boostSpeed: 210, agility: 0.94,
    maxShields: 88, shieldRegen: 17, maxHull: 168,
    fireCD: 0.120, heatPerShot: 0.046, laserColor: 0xff3c2a, laserDmg: 14.5, missileCD: 1.45,
    camDist: 10.6, camHeight: 2.85,
  },
  nantex: {
    name: 'Geonosian Nantex Starfighter',
    cruiseMin: 22, cruiseSpan: 164, boostSpeed: 292, agility: 1.82, rollSpeed: 4.45,
    maxShields: 74, shieldRegen: 21, maxHull: 92,
    fireCD: 0.072, heatPerShot: 0.035, laserColor: 0xff6228, laserDmg: 10.5, missileCD: 2.25,
    camDist: 10.2, camHeight: 2.65,
  },
  cis_shuttle: {
    name: 'CIS Sheathipede Shuttle',
    cruiseMin: 14, cruiseSpan: 109, boostSpeed: 204, agility: 0.84,
    maxShields: 175, shieldRegen: 17, maxHull: 200,
    fireCD: 0.116, heatPerShot: 0.042, laserColor: 0xff3a2c, laserDmg: 15.5, missileCD: 1.85,
    camDist: 22.8, camHeight: 7.8,
  },
  tie_defender: {
    name: 'TIE/D Defender',
    cruiseMin: 22, cruiseSpan: 166, boostSpeed: 296, agility: 1.56, rollSpeed: 3.65,
    maxShields: 135, shieldRegen: 22, maxHull: 120,
    fireCD: 0.068, heatPerShot: 0.034, laserColor: 0x3eff5c, laserDmg: 11.5, missileCD: 1.95,
    camDist: 11.4, camHeight: 3.15,
  },
  tie_avenger: {
    name: 'TIE/ad Avenger',
    cruiseMin: 21, cruiseSpan: 159, boostSpeed: 284, agility: 1.48, rollSpeed: 3.15,
    maxShields: 112, shieldRegen: 20, maxHull: 114,
    fireCD: 0.072, heatPerShot: 0.035, laserColor: 0x3eff5c, laserDmg: 10.8, missileCD: 2.05,
    camDist: 10.2, camHeight: 2.75,
  },
  firespray: {
    name: 'Firespray Gunship',
    cruiseMin: 16, cruiseSpan: 127, boostSpeed: 230, agility: 0.96,
    maxShields: 145, shieldRegen: 15, maxHull: 155,
    fireCD: 0.115, heatPerShot: 0.048, laserColor: 0xff4632, laserDmg: 15, missileCD: 1.85,
    camDist: 20.8, camHeight: 10.2,
  },
  cloud_car: {
    name: 'Storm IV Twin-Pod Cloud Car',
    cruiseMin: 19, cruiseSpan: 150, boostSpeed: 268, agility: 1.48, rollSpeed: 2.85,
    maxShields: 96, shieldRegen: 17, maxHull: 102,
    fireCD: 0.078, heatPerShot: 0.038, laserColor: 0xff4638, laserDmg: 10.5, missileCD: 2.2,
    camDist: 10.6, camHeight: 2.85,
  },
};

/**
 * Arcade starfighter in the spirit of Rogue Squadron / Battlefront II (2017) starfighter assault:
 * mouse or gamepad left-stick steers the nose, auto-banking, throttle + boost, alternating wing
 * lasers with overheat, lock-on missiles, vertical take-off and landing. Clean-room implementation.
 */
type State = 'landed' | 'takeoff' | 'flying' | 'landing' | 'destroyed';
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _cA = new THREE.Color(), _cB = new THREE.Color(), _cDmg = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, 1);
const _g = { h: 0, normal: new THREE.Vector3(), structure: false };
const _ttShipFwd = new THREE.Vector3();
const _ttBestPos = new THREE.Vector3();
const _ttBestVel = new THREE.Vector3();
const _ttToE = new THREE.Vector3();
const _ttEFwd = new THREE.Vector3();
const _ttMuzzle = new THREE.Vector3();
const _ttLead = new THREE.Vector3();
const _ttAimDir = new THREE.Vector3();
const _ttOrthoU = new THREE.Vector3();
const _ttOrthoV = new THREE.Vector3();
const _ttShotVel = new THREE.Vector3();
const _ttAudioPos = new THREE.Vector3();
const _ttShipUp = new THREE.Vector3();

let _shipFireTex: THREE.CanvasTexture | null = null;
function getShipFireTex(): THREE.CanvasTexture {
  if (_shipFireTex) return _shipFireTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,252,220,1)');
  g.addColorStop(0.28, 'rgba(255,168,48,0.92)');
  g.addColorStop(0.62, 'rgba(235,64,16,0.48)');
  g.addColorStop(1, 'rgba(120,20,0,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  _shipFireTex = new THREE.CanvasTexture(c);
  _shipFireTex.colorSpace = THREE.SRGBColorSpace;
  return _shipFireTex;
}

interface SeismicChargeFx {
  group: THREE.Group;
  canister: THREE.Group;
  halo: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
  ringOuter: THREE.Mesh;
  ringInner: THREE.Mesh;
  disc: THREE.Mesh;
  flash: THREE.Sprite;
  ringOuterMat: THREE.MeshBasicMaterial;
  ringInnerMat: THREE.MeshBasicMaterial;
  discMat: THREE.MeshBasicMaterial;
  flashMat: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  age: number;
  detonated: boolean;
}

export class Ship {
  readonly variant: ShipVariant;
  readonly spec: ShipSpec;
  get name() { return this.spec.name; }
  group = new THREE.Group();
  private model = new THREE.Group();
  private engines: THREE.Mesh[] = [];
  private plumes: THREE.Group[] = [];
  private plumeOuterMat: THREE.MeshBasicMaterial;
  private plumeCoreMat: THREE.MeshBasicMaterial;
  private muzzleFlashes: THREE.Group[] = [];
  private muzzleOffsets: THREE.Vector3[] = [];
  private contrailOffsets: THREE.Vector3[] = [];
  private foilPivots: FoilPivot[] = [];
  sfoilOpen = 0; // 0 = closed flat, 1 = locked open in X attack position
  sfoilTarget = 0;
  private lastWantFoil = 0;
  private muzzleFlashT: number[] = [];
  private gearHeight = 1.5;
  private baseGlowHex = 0x74c4ff;
  private boostGlowHex = 0xffffff;
  private plumeOuterHex = 0x3ba4ff;
  private plumeCoreHex = 0xace6ff;
  private boostVis = 0;
  private thrustVis = 0.4;
  private throttleInput = 0;
  private contrailAcc = 0;
  private dmgSmokeAcc = 0;
  private dmgSparkAcc = 0;
  private dmgShudderCD = 0;
  private damagedEngineIdx = -1;
  private damageFireSprite: THREE.Sprite;
  private damageFireMat: THREE.SpriteMaterial;
  private cockpitRoot: THREE.Group | null = null;
  private cockpitRequested = false;
  private cockpitSwayX = 0;
  private cockpitSwayY = 0;
  private gearNode: THREE.Object3D | null = null;
  private seismicCharges: SeismicChargeFx[] = [];
  private seismicTriggerHeld = false;
  private tailMuzzleFlashes: THREE.Group[] = [];
  private tailFlashT: number[] = [];
  private tailOffsets: THREE.Vector3[] = [];
  private tailBarrel = 0;
  private tailCD = 0.45;
  private tailBurstLeft = 0;
  tailFollowLevel = 0;
  private engineSoundOn = false;
  pos = new THREE.Vector3();
  q = new THREE.Quaternion();
  speed = 0;
  throttle = 0.4;
  boost = 100;
  heat = 0;
  overheated = false;
  shields = 100;
  hull = 100;
  state: State = 'landed';
  private stateT = 0;
  stick = new THREE.Vector2();
  private roll = 0;
  private rollSmoothed = 0;
  private fireCD = 0;
  private wing = 0;
  missileCD = 0;
  lock: { target: LockableTarget | null; t: number } = { target: null, t: 0 };
  private _occupied = false;
  get occupied(): boolean { return this._occupied; }
  set occupied(v: boolean) {
    this._occupied = v;
    if (!v) {
      if (this.cockpitRoot) this.cockpitRoot.visible = false;
      this.model.visible = true;
    }
  }
  boosting = false;
  zooming = false;
  private rocketQueued = false;
  private lastHit = -99;
  private home = { x: 0, z: 0, yaw: 0 };

  constructor(private game: Game, x: number, z: number, yaw: number, variant: ShipVariant = 'starfighter') {
    this.variant = variant;
    this.spec = SHIP_SPECS[variant];
    this.home = { x, z, yaw };

    const fotgBuilt = buildFotgFighterMesh(variant);
    const built =
      fotgBuilt ?? (
        variant === 'awing' || variant === 'vwing' || variant === 'n1' || variant === 'ewing' || variant === 'cloud_car' || variant === 'delta7' || variant === 'eta2_anakin' || variant === 'eta2_obiwan' ? buildAWingMesh() :
        variant === 'tie_fighter' || variant === 'tie_interceptor' || variant === 'tie_phantom' || variant === 'vulture' || variant === 'tridroid' ? buildTieInterceptorMesh({ eliteStripe: false }) :
        variant === 'ywing' || variant === 'uwing' || variant === 'bwing' || variant === 'yt1300' || variant === 'firespray' ? buildYWingMesh() :
        variant === 'tie_bomber' || variant === 'lambda' ? buildTieBomberMesh() :
        variant === 'arc170' ? buildArc170Mesh() :
        buildXWingMesh()
      );

    this.model = built.model;
    this.gearNode = this.model.getObjectByName('gear') ?? null;
    // Realistic sleek fighter scale relative to capital ships, AT-ATs, and Death Star trench
    this.model.scale.setScalar(0.82);
    this.engines = built.engines;
    // Clone per-engine nozzle material so a failing turbine can char/sputter independently of healthy engines
    for (let i = 0; i < this.engines.length; i++) {
      this.engines[i].material = (this.engines[i].material as THREE.MeshBasicMaterial).clone();
    }
    this.plumes = built.plumes;
    this.plumeOuterMat = built.plumeOuterMat;
    this.plumeCoreMat = built.plumeCoreMat;
    this.muzzleFlashes = built.muzzleFlashes;
    this.muzzleOffsets = built.muzzleOffsets;
    this.contrailOffsets = built.contrailOffsets;
    this.foilPivots = built.foilPivots ?? [];
    this.muzzleFlashT = new Array(this.muzzleFlashes.length).fill(0);
    this.gearHeight = built.gearHeight;
    this.baseGlowHex = built.baseGlowHex;
    this.boostGlowHex = built.boostGlowHex;
    this.plumeOuterHex = built.plumeOuterHex;
    this.plumeCoreHex = built.plumeCoreHex;

    // Automatic defensive gunner turrets:
    // - ARC-170: twin rear-facing tail laser gunner
    // - Y-Wing: twin dorsal rotating SW-4 ion cannon turret (electric cyan-blue ion bolts)
    // - Lambda Shuttle: twin rear-facing stern laser cannon turret (Imperial green bolts)
    if (this.variant === 'arc170' || this.variant === 'ywing' || this.variant === 'lambda' || this.variant === 'cis_shuttle') {
      const isYWing = this.variant === 'ywing';
      const isLambda = this.variant === 'lambda';
      const isCisShuttle = this.variant === 'cis_shuttle';
      const tailX = isYWing ? (fotgBuilt ? 0.09 : 0.115) : isCisShuttle ? 0.24 : isLambda ? (fotgBuilt ? 0.19 : 0.16) : (fotgBuilt ? 0.20 : 0.125);
      const tailY = isYWing ? (fotgBuilt ? 1.11 : 0.83) : isCisShuttle ? -1.45 : isLambda ? (fotgBuilt ? 1.91 : 0.35) : (fotgBuilt ? 0.16 : 0.11);
      const tailZ = isYWing ? (fotgBuilt ? 3.55 : 1.56) : isCisShuttle ? -8.95 : isLambda ? (fotgBuilt ? -4.47 : -2.30) : (fotgBuilt ? -7.08 : -6.04);
      const turretColor = isYWing ? 0x4ce0ff : this.spec.laserColor;
      const tailFlashGeo = new THREE.SphereGeometry(isYWing ? 0.24 : 0.28, 8, 6);
      const tailFlashMat = new THREE.MeshBasicMaterial({
        color: turretColor,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      for (const s of [-1, 1]) {
        const fg = new THREE.Group();
        fg.position.set(s * tailX, tailY, tailZ);
        fg.add(new THREE.Mesh(tailFlashGeo, tailFlashMat));
        fg.visible = false;
        this.model.add(fg);
        this.tailMuzzleFlashes.push(fg);
        this.tailFlashT.push(0);
        this.tailOffsets.push(new THREE.Vector3(s * tailX * 0.82, tailY * 0.82, tailZ * 0.82));
      }
    }

    // Flickering 3D fire-tongue sprite mounted dynamically on the damaged turbine at critical hull
    this.damageFireMat = new THREE.SpriteMaterial({
      map: getShipFireTex(),
      color: 0xff8c2a,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.damageFireSprite = new THREE.Sprite(this.damageFireMat);
    this.damageFireSprite.visible = false;
    this.damageFireSprite.frustumCulled = false;
    game.scene.add(this.damageFireSprite);

    this.group.add(this.model);
    game.scene.add(this.group);
    this.resetHome();
  }

  resetHome() {
    const g = this.game.phys.ground(this.home.x, this.home.z, 500, _g);
    this.pos.set(this.home.x, g.h + this.gearHeight, this.home.z);
    this.q.setFromAxisAngle(UP, this.home.yaw);
    this.state = 'landed'; this.speed = 0; this.throttle = 0.4;
    this.hull = this.spec.maxHull; this.shields = this.spec.maxShields; this.heat = 0; this.boost = 100;
    this.boosting = false; this.boostVis = 0; this.thrustVis = 0; this.throttleInput = 0; this.muzzleFlashT.fill(0);
    this.tailCD = 0.45; this.tailBurstLeft = 0; this.tailFollowLevel = 0; this.tailFlashT.fill(0);
    this.damagedEngineIdx = -1; this.dmgSmokeAcc = 0; this.dmgSparkAcc = 0; this.damageFireSprite.visible = false;
    this.sfoilTarget = 0; this.sfoilOpen = 0;
    this.rollSmoothed = 0;
    this.applyFoils();
    if (this.engineSoundOn) { this.game.audio.shipEngine(false, 0, false); this.engineSoundOn = false; }
    if (this.cockpitRoot) this.cockpitRoot.visible = false;
    this.model.visible = true;
    this.group.visible = true;
    this.sync();
  }

  /** Relocate this ship landed at (x, z, yaw) — used by the Debug Spawner & Missions. */
  placeLanded(x: number, z: number, yaw: number, fromY = 500) {
    const g = this.game.phys.ground(x, z, fromY, _g);
    this.occupied = false;
    this.state = 'landed'; this.speed = 0; this.throttle = 0.4;
    this.hull = this.spec.maxHull; this.shields = this.spec.maxShields; this.heat = 0; this.boost = 100;
    this.boosting = false; this.boostVis = 0; this.thrustVis = 0; this.throttleInput = 0; this.muzzleFlashT.fill(0);
    this.tailCD = 0.45; this.tailBurstLeft = 0; this.tailFollowLevel = 0; this.tailFlashT.fill(0);
    this.damagedEngineIdx = -1; this.dmgSmokeAcc = 0; this.dmgSparkAcc = 0; this.damageFireSprite.visible = false;
    this.sfoilTarget = 0; this.sfoilOpen = 0;
    this.rollSmoothed = 0;
    this.applyFoils();
    this.pos.set(x, (this.game.phys.suppressIsland ? g.h : Math.max(g.h, WATER_LEVEL)) + this.gearHeight, z);
    this.q.setFromAxisAngle(UP, yaw);
    this.group.visible = true;
    this.sync();
  }

  /** Place this ship directly in flight (e.g. launching into the Orbital Space Battle). */
  placeFlying(x: number, y: number, z: number, yaw: number, speed = 72) {
    this.state = 'flying';
    this.stateT = 5;
    this.speed = speed;
    this.throttle = 0.58;
    this.hull = this.spec.maxHull;
    this.shields = this.spec.maxShields;
    this.heat = 0;
    this.overheated = false;
    this.boost = 100;
    this.boosting = false;
    this.damagedEngineIdx = -1;
    this.dmgSmokeAcc = 0;
    this.dmgSparkAcc = 0;
    this.damageFireSprite.visible = false;
    this.sfoilTarget = 1; this.sfoilOpen = 1;
    this.tailCD = 0.45; this.tailBurstLeft = 0; this.tailFollowLevel = 0; this.tailFlashT.fill(0);
    this.applyFoils();
    this.stick.set(0, 0);
    this.rollSmoothed = 0;
    this.pos.set(x, y, z);
    this.q.setFromAxisAngle(UP, yaw);
    this.group.visible = true;
    this.sync();
  }

  /** Fold attack S-foils closed while inside the 1s hyperspace tunnel so they lock open on exit. */
  onHyperspaceEnter() {
    if (this.foilPivots.length > 0 && this.variant !== 'lambda') {
      this.sfoilOpen = 0;
      this.lastWantFoil = 0;
      this.applyFoils();
    }
  }

  /** Fold all variable-geometry S-foils / Jedi radiator flaps / wings closed while parked in a hangar bay. */
  foldWingsForHangar() {
    this.sfoilTarget = 0;
    this.sfoilOpen = 0;
    this.lastWantFoil = 0;
    this.applyFoils();
  }

  get forward() { return _v.set(0, 0, 1).applyQuaternion(this.q).clone(); }
  get up() { return _v.set(0, 1, 0).applyQuaternion(this.q).clone(); }
  get altitude() { return this.pos.y - this.game.phys.floorAt(this.pos.x, this.pos.z, this.pos.y + 4); }

  // ---------------------------------------------------------------- input (per frame)
  pre(dt: number) {
    const inp = this.game.input;
    // Switched sticks (Battlefront/Squadrons layout): Right Stick steers Pitch & Yaw; Left Stick controls Throttle & Roll!
    const touchAim = inp.virtualStick.rightActive && !inp.pad.connected;
    const padSteering =
      touchAim ||
      (inp.pad.connected &&
        (inp.usingGamepad || Math.hypot(inp.pad.rx, inp.pad.ry) > 0.02) &&
        inp.mouseDX === 0 &&
        inp.mouseDY === 0);
    if (padSteering) {
      const rx = clamp(inp.pad.rx, -1, 1);
      const ry = clamp(inp.pad.ry, -1, 1);
      // TouchControls already applies OmegaSim deadzone + quadratic fine-aim curve; physical pad applies 1.38 curve
      const curvedX = touchAim ? rx : Math.sign(rx) * Math.pow(Math.abs(rx), 1.38);
      const curvedY = touchAim ? ry : Math.sign(ry) * Math.pow(Math.abs(ry), 1.38);
      this.stick.x = damp(this.stick.x, curvedX, 14, dt);
      this.stick.y = damp(this.stick.y, curvedY, 14, dt);
    } else if (!inp.isTouch) {
      this.stick.x = clamp(this.stick.x + inp.mouseDX * 0.0045, -1, 1);
      this.stick.y = clamp(this.stick.y + inp.mouseDY * 0.0045, -1, 1);
      this.stick.multiplyScalar(Math.exp(-4.2 * dt));
    } else {
      this.stick.x = damp(this.stick.x, 0, 12, dt);
      this.stick.y = damp(this.stick.y, 0, 12, dt);
    }

    if (
      this.state === 'landed' &&
      (inp.pressed('Space') || inp.pressed('KeyW') || inp.mousePressed(0) || inp.padPressed(PAD.A) || inp.rtPressed())
    ) {
      this.state = 'takeoff'; this.stateT = 0;
      inp.rumble(180, 0.25, 0.42);
      this.game.hud.toast('Lift-off');
      this.game.research.log('ship_takeoff', {});
    }

    if (
      this.state === 'flying' &&
      (inp.padPressed(PAD.RB) || inp.pressed('KeyE') || inp.pressed('KeyR'))
    ) {
      this.rocketQueued = true;
    }

    // Toggle X-Wing / ARC-170 S-foils open/closed in flight (X on keyboard or D-pad Left on gamepad)
    if (this.state === 'flying' && this.foilPivots.length > 0 && (inp.pressed('KeyX') || inp.padPressed(PAD.LEFT))) {
      this.sfoilTarget = this.sfoilTarget > 0.5 ? 0 : 1;
      inp.rumble(85, 0.25, 0.2);
      this.game.hud.toast(this.sfoilTarget > 0.5 ? 'S-foils locked in attack position' : 'S-foils closed - high-speed cruise', '#ffd84f');
    }

    // Cycle Starship Camera: Standard -> Close -> Cockpit (C on keyboard, R3 or D-pad Right on gamepad)
    if (inp.pressed('KeyC') || inp.padPressed(PAD.R3) || inp.padPressed(PAD.RIGHT)) {
      const next = this.game.cycleShipCamMode();
      inp.rumble(65, 0.18, 0.14);
      const label = next === 'cockpit' ? 'Cockpit view' : next === 'close' ? 'Close chase view' : 'Standard chase view';
      this.game.hud.toast(`${label} (C / R3)`, '#88dcff');
    }
  }

  tryLand(): boolean {
    if (this.game.assault?.active || this.game.nonnah?.active || this.game.sullust?.active || this.game.jediStarfighter?.active) {
      this.game.hud.toast('Stay airborne - mission in progress', '#70e8ff');
      return false;
    }
    if (this.state !== 'flying') return false;
    const hg = this.game.space?.getHangarAt(this.pos);
    const g = this.game.phys.ground(this.pos.x, this.pos.z, this.pos.y + 2, _g);
    const maxSpd = hg ? 96 : 90;
    if (this.speed < maxSpd && this.pos.y - Math.max(g.h, WATER_LEVEL) < 45 && g.h > WATER_LEVEL + 0.5 && g.normal.y > 0.9) {
      this.state = 'landing'; this.stateT = 0;
      this.boosting = false;
      this.game.hud.toast(hg ? `Landing in ${hg.shipName} Hangar...` : 'Landing...');
      return true;
    }
    this.game.hud.toast('Too fast or too high to land (slow down, < 45 m above flat ground)', '#ffb060');
    return false;
  }

  damage(n: number) {
    if (this.state === 'destroyed') return;
    if (this.occupied && this.game.hyperspace?.isInTunnel()) return;
    this.lastHit = this.game.time;
    const hadShields = this.shields > 0;
    if (this.shields > 0) { this.shields -= n; if (this.shields < 0) { this.hull += this.shields; this.shields = 0; } }
    else this.hull -= n;
    if (this.occupied) {
      this.game.hud.hurt();
      if (hadShields) (this.game.audio as unknown as { shieldHit?: () => void }).shieldHit?.();
      if (this.hull > 0) {
        if (hadShields) this.game.input.rumble(145, 0.48, 0.52);
        else this.game.input.rumble(190, 0.62, 0.8);
      }
    }
    if (this.hull <= 0) this.destroy();
    else if (this.hull / this.spec.maxHull < 0.45 && this.damagedEngineIdx < 0 && this.engines.length > 0) {
      // Lock a specific visible turbine to begin sputtering/failing as hull drops below 45%
      this.damagedEngineIdx = Math.floor(Math.random() * this.engines.length);
    }
  }

  private destroy() {
    const wasAirborne = this.state === 'flying' || this.state === 'takeoff' || this.state === 'landing';
    this.state = 'destroyed'; this.stateT = 0;
    this.boosting = false;
    this.damageFireSprite.visible = false;
    if (this.cockpitRoot) this.cockpitRoot.visible = false;
    this.model.visible = true;
    if (this.engineSoundOn) { this.game.audio.shipEngine(false, 0, false); this.engineSoundOn = false; }
    if (this.occupied) this.game.input.rumble(420, 0.88, 1.0);
    this.group.visible = false;
    if (wasAirborne && this.game.crashes) {
      const inSpace = this.pos.y > 680 || (!!this.game.assault?.active && this.game.assault.mapId === 'coruscant');
      this.game.crashes.spawn({
        variant: this.variant,
        pos: this.pos,
        quat: this.q,
        vel: this.forward.clone().multiplyScalar(Math.max(65, this.speed)),
        scale: 0.82,
        inSpace,
        floorAt: inSpace ? undefined : (x, z) => this.game.phys.floorAt(x, z),
      });
    } else {
      this.game.fx.explosion(this.pos, 2);
      this.game.audio.spaceExplosion(2.0, this.pos);
    }
    this.game.research.log('ship_destroyed', {});
    if (this.game.assault?.active) {
      this.game.assault.onPlayerDestroyed();
    } else if (this.game.nonnah?.active || this.game.sullust?.active || this.game.jediStarfighter?.active) {
      if (this.occupied) this.game.hud.toast(`${this.spec.name} downed - Squadron reinforcement inbound`, '#ffd84f');
    } else if (this.occupied) {
      this.game.hud.toast('Ship destroyed - returning to the Skyport', '#ff6060');
    }
  }

  // ---------------------------------------------------------------- physics
  fixed(h: number) {
    const game = this.game, inp = game.input;
    this.stateT += h;
    this.fireCD -= h; this.missileCD -= h;
    this.heat = Math.max(0, this.heat - (this.overheated ? 0.35 : 0.22) * h);
    if (this.overheated && this.heat < 0.25) this.overheated = false;
    if (game.time - this.lastHit > 4) this.shields = Math.min(this.spec.maxShields, this.shields + this.spec.shieldRegen * h);

    switch (this.state) {
      case 'destroyed':
        if (game.assault?.active || game.nonnah?.active || game.sullust?.active || game.jediStarfighter?.active) return;
        if (this.stateT > 3) { if (this.occupied) game.forceFoot(); this.resetHome(); }
        return;
      case 'landed':
        this.speed = 0;
        this.boosting = false;
        return;
      case 'takeoff': {
        const hg = game.space?.getHangarAt(this.pos);
        if (hg) {
          // Smooth low-hover hangar bay launch so ships glide cleanly out the hangar mouth instead of hitting the ceiling!
          const hoverY = hg.floorY + this.gearHeight + 2.8;
          this.pos.y = damp(this.pos.y, hoverY, 4.5, h);
          this.levelOut(h, 5);
          if (this.stateT > 0.65 && this.foilPivots.length > 0) this.sfoilTarget = 1;
          if (this.stateT > 1.05) { this.state = 'flying'; this.speed = 46; this.throttle = 0.45; }
        } else {
          // Brisk vertical repulsor climb + gentle 10° nose-up attitude so takeoff always clears terrain/hills!
          this.pos.y += 12.2 * h;
          const targetPitch = this.stateT > 1.0 ? -0.18 : 0;
          this.levelOut(h, 3.8, targetPitch);
          if (this.stateT > 0.9 && this.foilPivots.length > 0) this.sfoilTarget = 1;
          if (this.stateT > 2.6) { this.state = 'flying'; this.speed = 48; this.throttle = 0.42; }
        }
        this.sync();
        return;
      }
      case 'landing': {
        this.boosting = false;
        this.sfoilTarget = 0;
        this.speed = damp(this.speed, 0, 2, h);
        this.pos.addScaledVector(this.forward, this.speed * h);
        this.levelOut(h, 3);
        const g = game.phys.ground(this.pos.x, this.pos.z, this.pos.y + 1, _g);
        const target = g.h + this.gearHeight;
        this.pos.y = Math.max(target, this.pos.y - Math.max(2, (this.pos.y - target) * 1.2) * h);
        if (this.pos.y <= target + 0.02 && this.speed < 2) {
          this.state = 'landed'; this.speed = 0;
          if (this.occupied) inp.rumble(110, 0.22, 0.35);
          game.hud.toast('Landed - press F to exit');
          game.research.log('ship_landed', {});
        }
        this.sync();
        return;
      }
    }

    // ---- flying ----
    if (!this.occupied) { this.state = 'landing'; return; }
    if (game.hyperspace?.isInTunnel()) {
      this.boosting = false;
      this.zooming = false;
      this.rocketQueued = false;
      this.stick.set(0, 0);
      this.rollSmoothed = 0;
      this.roll = 0;
      this.speed = this.spec.cruiseMin + this.spec.cruiseSpan * 0.65;
      this.sync();
      return;
    }

    // Throttle: W/S (or Up/Down arrows), D-pad UP/DOWN, or Left Stick Y (switched sticks!)
    const kbThr = (inp.down('KeyW') || inp.down('ArrowUp') ? 1 : 0) - (inp.down('KeyS') || inp.down('ArrowDown') ? 1 : 0);
    const padBtnThr = (inp.padDown(PAD.UP) ? 1 : 0) - (inp.padDown(PAD.DOWN) ? 1 : 0);
    const padStickThr = (inp.pad.connected || inp.virtualStick.active) ? -inp.pad.ly : 0;
    const thrIn = clamp(kbThr + padBtnThr + padStickThr, -1, 1);
    const thrRate = thrIn < 0 ? 1.45 : 0.85;
    this.throttle = clamp(this.throttle + thrIn * thrRate * h, 0, 1);
    this.throttleInput = thrIn;

    // Zoom in: LT (gamepad) or RMB (mouse) — tightens FOV and precision aim like Battlefront II!
    this.zooming = inp.mouseDown(2) || inp.pad.lt > 0.35 || inp.padDown(PAD.LT);

    // Boost (or Seismic Charge on Firespray Gunship!): LB, A, or Shift (L3 toggles Hide UI)
    const boostInput = inp.down('ShiftLeft') || inp.down('ShiftRight') || inp.padDown(PAD.LB) || inp.padDown(PAD.A);
    if (this.variant === 'firespray') {
      this.boosting = false;
      if (boostInput && !this.seismicTriggerHeld && this.boost >= 99.5) {
        this.dropSeismicCharge();
      }
      this.seismicTriggerHeld = boostInput;
      this.boost = Math.min(100, this.boost + 11.5 * h);
    } else {
      const wasBoosting = this.boosting;
      this.boosting = boostInput && this.boost > 0;
      if (this.boosting && !wasBoosting) {
        inp.rumble(190, 0.36, 0.64);
        (this.game.audio as unknown as { afterburnerStart?: () => void }).afterburnerStart?.();
      }
      if (this.boosting) this.boost = Math.max(0, this.boost - 24 * h);
      else this.boost = Math.min(100, this.boost + 11 * h);
    }

    const foilSpeedBonus = this.foilPivots.length > 0 && this.sfoilOpen < 0.35 ? 1.15 : 1.0;
    const brakeHold = !this.boosting && thrIn < -0.08 ? clamp(-thrIn, 0, 1) : 0;
    const baseTarget = this.boosting
      ? this.spec.boostSpeed
      : Math.max(8, this.spec.cruiseMin * (1 - 0.36 * brakeHold) + this.throttle * this.spec.cruiseSpan);
    const target = baseTarget * (brakeHold > 0.1 ? 1.0 : foilSpeedBonus);
    const speedResponse = this.boosting ? 2.4 : brakeHold > 0 ? 3.8 : 1.85;
    this.speed = damp(this.speed, target, speedResponse, h);

    // Roll: A/D or Left Stick X (switched sticks: LS = throttle/roll, RS = pitch/yaw; LB = boost, RB = auto-targeting rockets!)
    const kbRoll = (inp.down('KeyD') || inp.down('ArrowRight') ? 1 : 0) - (inp.down('KeyA') || inp.down('ArrowLeft') ? 1 : 0);
    const rawLx = (inp.pad.connected || inp.virtualStick.active) ? clamp(inp.pad.lx, -1, 1) : 0;
    const padStickRoll =
      inp.virtualStick.active && !inp.pad.connected
        ? rawLx
        : Math.sign(rawLx) * Math.pow(Math.abs(rawLx), 1.4);
    const rollIn = clamp(kbRoll + padStickRoll, -1, 1);
    const maxRollSpd = this.spec.rollSpeed ?? 1.72;
    this.rollSmoothed = damp(this.rollSmoothed, rollIn, maxRollSpd > 3.0 ? 15.0 : 8.5, h);

    // rotation rates (local): inverted yoke by default (pull back = nose up); zooming tightens aim precision
    const zoomSens = this.zooming ? 0.56 : 1.0;
    const agility = clamp(1.25 - this.speed / 460, 0.72, 1.25) * this.spec.agility * zoomSens;
    const pitchSign = this.game.invertFlightY ? -1 : 1;
    const pitchRate = this.stick.y * pitchSign * 1.26 * agility;
    const yawRate = -this.stick.x * 0.65 * agility;
    let rollRate = this.rollSmoothed * maxRollSpd;
    // auto-bank into turns (~33 deg max instead of steep 63 deg), auto-level otherwise
    const fwd = this.forward, right = _v2.set(-1, 0, 0).applyQuaternion(this.q);
    const bank = Math.asin(clamp(-right.y, -1, 1));
    if (Math.abs(rollIn) < 0.05 && Math.abs(fwd.y) < 0.9) {
      const targetBank = clamp(this.stick.x * 0.58, -0.58, 0.58);
      rollRate += (targetBank - bank) * 2.15;
    }
    _q.setFromEuler(_e.set(pitchRate * h, yawRate * h, rollRate * h, 'XYZ'));
    this.q.multiply(_q).normalize();
    // coordinated turn: banked flight turns the nose around world up
    _q.setFromAxisAngle(UP, -bank * 0.62 * h * Math.min(1, this.speed / 60));
    this.q.premultiply(_q).normalize();
    this.roll = bank;
    this.pos.addScaledVector(this.forward, this.speed * h);
    if (this.pos.y > 2100) this.pos.y = 2100;
    const lim = 2800;
    if (Math.abs(this.pos.x) > lim || Math.abs(this.pos.z) > lim) {
      // soft boundary: turn back towards the island / orbital battle
      _v.set(-this.pos.x, 0, -this.pos.z).normalize();
      const look = new THREE.Matrix4().lookAt(new THREE.Vector3(), _v.negate(), UP);
      this.q.slerp(_q.setFromRotationMatrix(look), 1 - Math.exp(-1.5 * h));
      if (this.occupied && Math.random() < 0.01) game.hud.toast('Leaving the area - turning back', '#ffb060');
    }
    // crashes (terrain/structures, or grazing a capital ship hull in orbit / assault)
    const floor = game.phys.floorAt(this.pos.x, this.pos.z, this.pos.y + 4);
    const isKaminoSkim = !!(game.assault?.active && game.assault.mapId === 'kamino');
    const crashMargin = isKaminoSkim ? 0.35 : 1.8;
    if (this.pos.y < floor + crashMargin || game.phys.insideOBB(this.pos, 1.0)) { this.hull = 0; this.destroy(); return; }
    if (game.assault?.active) {
      if (game.assault.enforcePlanetaryShield(this, h)) {
        // Deflected cleanly upward off Scarif's planet-spanning deflector shield
      } else {
        const push = game.assault.shipCollision(this.pos, 3.2);
        if (push) {
          this.pos.add(push);
          this.speed = Math.max(14, this.speed * 0.52);
          this.damage(16);
          game.fx.burst(this.pos, 0x80d8ff, 18, 9, { life: 0.3, gravity: 0 });
        }
      }
    } else if (game.space?.inSpace && game.space.shipCollision(this.pos, 3.2)) {
      this.pos.addScaledVector(this.forward, -this.speed * h * 2.5);
      this.speed = Math.max(14, this.speed * 0.45);
      this.damage(18);
      game.fx.burst(this.pos, 0x80d8ff, 18, 9, { life: 0.3, gravity: 0 });
    }
    // weapons: RT / X / LMB fires lasers (disabled while boosting / power diverted to engines)
    const fireHeld = inp.mouseDown(0) || inp.pad.rt > 0.35 || inp.padDown(PAD.RT) || inp.padDown(PAD.X);
    if (!this.boosting && fireHeld && this.fireCD <= 0 && !this.overheated) this.fireLaser();
    this.updateLock(h);
    if (this.variant === 'arc170' || this.variant === 'ywing' || this.variant === 'lambda' || this.variant === 'cis_shuttle') {
      this.updateTailTurret(h);
    }
    this.sync();
  }

  private levelOut(h: number, rate: number, pitchUp = 0) {
    const f = this.forward; f.y = 0;
    if (f.lengthSq() < 1e-4) f.set(0, 0, 1);
    f.normalize();
    _q.setFromAxisAngle(UP, Math.atan2(f.x, f.z));
    if (pitchUp !== 0) {
      const pq = new THREE.Quaternion().setFromEuler(_e.set(pitchUp, 0, 0, 'XYZ'));
      _q.multiply(pq);
    }
    this.q.slerp(_q, 1 - Math.exp(-rate * h));
  }

  private fireLaser() {
    this.fireCD = this.spec.fireCD;
    const useFoilMuzzles = this.foilPivots.length > 0 && this.foilPivots.length === this.muzzleFlashes.length;
    const count = Math.max(1, useFoilMuzzles ? this.foilPivots.length : this.muzzleOffsets.length);
    this.wing = (this.wing + 1) % count;
    let muzzle: THREE.Vector3;
    const indexedFoil = this.foilPivots.find((fp) => fp.muzzleIdx === this.wing && fp.muzzleObj);
    const foilMuzzleObj = indexedFoil?.muzzleObj ?? (useFoilMuzzles ? this.foilPivots[this.wing]?.muzzleObj : undefined);
    if (foilMuzzleObj) {
      this.group.updateMatrixWorld(true);
      muzzle = foilMuzzleObj.getWorldPosition(new THREE.Vector3());
    } else {
      muzzle = this.muzzleOffsets[this.wing].clone().applyQuaternion(this.q).add(this.pos);
    }
    // converge on a point 250 m ahead (slight aim assist toward the lead marker if close)
    let aim = this.pos.clone().addScaledVector(this.forward, 250);
    const lead = this.game.assault?.active
      ? this.game.assault.leadPoint(this.pos, this.forward, 560 + this.speed)
      : this.game.nonnah?.active
        ? this.game.nonnah.leadPoint(this.pos, this.forward, 560 + this.speed)
        : this.game.sullust?.active
          ? this.game.sullust.leadPoint(this.pos, this.forward, 560 + this.speed)
          : this.game.jediStarfighter?.active
            ? this.game.jediStarfighter.leadPoint(this.pos, this.forward, 560 + this.speed)
        : this.game.space?.inSpace
          ? this.game.space.leadPoint(this.pos, this.forward, 560 + this.speed)
          : this.game.enemies.leadPoint(this.pos, this.forward, 560 + this.speed);
    if (lead && lead.angle < 0.055) aim = lead.point;
    const dir = aim.sub(muzzle).normalize();
    this.game.bolts.fire(muzzle, dir.multiplyScalar(560 + this.speed), 'player', {
      color: this.spec.laserColor,
      damage: this.spec.laserDmg,
      life: 1.6,
      length: 5,
      width: 1.6,
    });

    // Muzzle flash on active cannon + subtle spark + very light haptic tick
    this.muzzleFlashT[this.wing] = 0.055;
    this.game.fx.burst(muzzle, this.spec.laserColor, 3, 4.5, { life: 0.09, gravity: 0, drag: 5 });
    if (this.occupied) this.game.input.rumble(40, 0.13, 0.05);

    this.heat += this.spec.heatPerShot;
    if (this.heat >= 1) { this.overheated = true; this.heat = 1; this.game.hud.toast('Lasers overheated!', '#ff8040'); }
    const extA = this.game.audio as unknown as { awingLaser?: () => void; yt1300Laser?: () => void };
    if (this.variant === 'yt1300' && extA.yt1300Laser) {
      extA.yt1300Laser();
    } else if (this.variant === 'tie_fighter' || this.variant === 'tie_interceptor' || this.variant === 'tie_bomber' || this.variant === 'tie_phantom' || this.variant === 'tie_defender' || this.variant === 'tie_avenger' || this.variant === 'vulture' || this.variant === 'tridroid' || this.variant === 'nantex') {
      this.game.audio.tieLaser();
    } else if (this.variant === 'ywing' || this.variant === 'uwing' || this.variant === 'bwing' || this.variant === 'yt1300' || this.variant === 'lambda' || this.variant === 'cis_shuttle' || this.variant === 'hyena' || this.variant === 'arc170' || this.variant === 'firespray') {
      this.game.audio.heavyLaser();
    } else if ((this.variant === 'awing' || this.variant === 'vwing' || this.variant === 'n1' || this.variant === 'ewing' || this.variant === 'cloud_car' || this.variant === 'delta7' || this.variant === 'eta2_anakin' || this.variant === 'eta2_obiwan') && extA.awingLaser) {
      extA.awingLaser();
    } else {
      this.game.audio.xwingLaser();
    }
  }

  private bestLockTarget(): LockableTarget | null {
    if (this.game.assault?.active) {
      return this.game.assault.bestTarget(this.pos, this.forward, 2350, 0.24);
    }
    if (this.game.nonnah?.active) {
      return this.game.nonnah.bestTarget(this.pos, this.forward, 1600, 0.24);
    }
    if (this.game.sullust?.active) {
      return this.game.sullust.bestTarget(this.pos, this.forward, 2100, 0.22);
    }
    if (this.game.jediStarfighter?.active) {
      return this.game.jediStarfighter.bestTarget(this.pos, this.forward, 2150, 0.22);
    }
    if (this.game.space?.inSpace) {
      return this.game.space.bestTarget(this.pos, this.forward, 1500, 0.22);
    }
    return this.game.enemies.bestTarget(this.pos, this.forward, 1300, 0.18);
  }

  private updateLock(h: number) {
    // Passive auto-targeting: automatically tracks the best target in the forward cone so RB / E launches homing rockets instantly!
    const cand = this.bestLockTarget();
    if (cand && cand.alive) {
      if (cand === this.lock.target) {
        this.lock.t = Math.min(1, this.lock.t + h * 3.5);
      } else {
        this.lock.target = cand;
        this.lock.t = 0.45;
      }
    } else {
      this.lock.target = null;
      this.lock.t = 0;
    }

    if (this.rocketQueued) {
      this.rocketQueued = false;
      if (!this.boosting && this.missileCD <= 0) {
        if (
          this.game.jediStarfighter?.active &&
          (this.variant === 'delta7' || this.variant === 'eta2_anakin' || this.variant === 'eta2_obiwan') &&
          this.game.jediStarfighter.triggerForceLightning(this)
        ) {
          this.missileCD = 2.0;
        } else {
          this.fireMissile(this.lock.target && this.lock.target.alive ? this.lock.target : null);
        }
      }
    }
  }

  /**
   * Automatic defensive gunner turret (ARC-170 aft tail gunner, Y-Wing dorsal SW-4 Ion Cannon, Lambda Shuttle aft laser cannon):
   * Scans enemy ships in the turret's firing arc, firing low-accuracy suppressive bursts while simply
   * flying around (~9-12% hit rate) and ramping up lead precision, fire cadence, and cone tightness
   * (~75-82% hit rate) when an enemy starfighter is actively following on your six.
   */
  private updateTailTurret(h: number) {
    this.tailCD -= h;
    _ttShipFwd.set(0, 0, 1).applyQuaternion(this.q);
    _ttShipUp.set(0, 1, 0).applyQuaternion(this.q);
    const isYWingIon = this.variant === 'ywing';
    const isLambdaTail = this.variant === 'lambda';

    const maxRange = 580;
    let found = false;
    let bestPriority = -Infinity;
    let bestInstFollow = 0;
    let bestHitRadius = 5.8;

    const evaluate = (ePos: THREE.Vector3, eVel: THREE.Vector3, hitRadius: number, explicitChase: boolean) => {
      _ttToE.copy(ePos).sub(this.pos);
      const dist = _ttToE.length();
      if (dist < 16 || dist > maxRange) return;
      _ttToE.divideScalar(dist);
      const aftDot = -_ttShipFwd.dot(_ttToE); // +1 = dead astern (6 o'clock), 0 = 90 deg abeam
      const upDot = _ttShipUp.dot(_ttToE); // +1 = dorsal zenith, -1 = ventral nadir
      if (isYWingIon) {
        // Y-Wing dorsal 360-deg SW-4 Ion Cannon covers aft + upper-dorsal hemisphere without shooting through its own hull
        const inAftArc = aftDot >= 0.16 && upDot >= -0.48;
        const inDorsalArc = upDot >= 0.16 && aftDot >= -0.62;
        if (!inAftArc && !inDorsalArc) return;
      } else {
        if (aftDot < 0.20) return;
      }

      let instFollow = 0;
      const eSpdSq = eVel.lengthSq();
      if (eSpdSq > 1.0) {
        const eSpd = Math.sqrt(eSpdSq);
        _ttEFwd.copy(eVel).divideScalar(eSpd);
        const aimAtUs = -_ttEFwd.dot(_ttToE);
        const coHeading = _ttEFwd.dot(_ttShipFwd);
        const sixCone = smoothstep(0.52, 0.88, aftDot);
        const noseLock = smoothstep(0.84, 0.97, aimAtUs);
        const headingMatch = smoothstep(0.35, 0.82, coHeading);
        const kinFollow = sixCone * noseLock * (0.25 + 0.75 * headingMatch);
        instFollow =
          explicitChase && aftDot > 0.55 && aimAtUs > 0.82
            ? Math.max(kinFollow, 0.78 + 0.22 * noseLock)
            : kinFollow;
      }

      const arcScore = isYWingIon ? Math.max(aftDot, upDot * 0.72) : aftDot;
      const priority = instFollow * 2.6 + arcScore * 0.75 + (1 - dist / maxRange) * 0.65;
      if (priority > bestPriority) {
        bestPriority = priority;
        bestInstFollow = instFollow;
        bestHitRadius = hitRadius;
        _ttBestPos.copy(ePos);
        _ttBestVel.copy(eVel);
        found = true;
      }
    };

    if (this.game.assault?.active) {
      this.game.assault.visitEnemyShips(evaluate);
    } else if (this.game.nonnah?.active) {
      this.game.nonnah.visitEnemyShips(evaluate);
    } else if (this.game.sullust?.active) {
      this.game.sullust.visitEnemyShips(evaluate);
    } else if (this.game.jediStarfighter?.active) {
      this.game.jediStarfighter.visitEnemyShips(evaluate);
    } else if (this.game.space?.inSpace) {
      this.game.space.visitEnemyShips(evaluate);
    } else {
      this.game.enemies.visitEnemyShips(evaluate);
    }

    if (!found) {
      this.tailFollowLevel = Math.max(0, this.tailFollowLevel - 2.4 * h);
      this.tailBurstLeft = 0;
      return;
    }

    this.tailFollowLevel = clamp(
      damp(this.tailFollowLevel, bestInstFollow, bestInstFollow >= this.tailFollowLevel ? 2.4 : 3.4, h),
      0,
      1,
    );
    const effFollow = this.tailFollowLevel;

    if (this.tailCD > 0) return;

    if (this.tailBurstLeft <= 0) {
      this.tailBurstLeft = effFollow > 0.5 ? 3 : 2;
    }
    this.tailBurstLeft--;
    if (this.tailBurstLeft > 0) {
      this.tailCD = isYWingIon ? 0.135 : 0.125;
    } else {
      const basePause = lerp(1.05, 0.50, effFollow);
      this.tailCD = basePause * (0.88 + Math.random() * 0.24);
    }

    if (this.tailOffsets.length > 0) {
      this.tailBarrel = (this.tailBarrel + 1) % this.tailOffsets.length;
      _ttMuzzle.copy(this.tailOffsets[this.tailBarrel]).applyQuaternion(this.q).add(this.pos);
    } else {
      _ttMuzzle.set(0, 0.14, -5.8).applyQuaternion(this.q).add(this.pos);
    }

    const boltSpeed = isYWingIon ? 560 : 580;
    let tLead = _ttMuzzle.distanceTo(_ttBestPos) / boltSpeed;
    for (let it = 0; it < 3; it++) {
      _ttLead.copy(_ttBestPos).addScaledVector(_ttBestVel, tLead);
      tLead = _ttMuzzle.distanceTo(_ttLead) / boltSpeed;
    }
    const leadBlend = lerp(0.46, 1.0, effFollow);
    _ttLead.copy(_ttBestPos).addScaledVector(_ttBestVel, tLead * leadBlend);

    _ttAimDir.copy(_ttLead).sub(_ttMuzzle);
    const interceptDist = Math.max(16, _ttAimDir.length());
    _ttAimDir.divideScalar(interceptDist);

    const thetaHit = Math.atan2(Math.max(3.5, bestHitRadius * 0.9), interceptDist);
    const idleSpread = Math.max(0.095, thetaHit * 3.5);
    const followSpread = Math.max(0.008, thetaHit * 1.15);
    const maxSpread = lerp(idleSpread, followSpread, effFollow);
    const errTheta = maxSpread * Math.sqrt(Math.random());
    const errPhi = Math.random() * Math.PI * 2;

    if (Math.abs(_ttAimDir.y) < 0.92) _ttOrthoU.set(0, 1, 0);
    else _ttOrthoU.set(1, 0, 0);
    _ttOrthoU.cross(_ttAimDir).normalize();
    _ttOrthoV.copy(_ttAimDir).cross(_ttOrthoU).normalize();

    const tanErr = Math.tan(errTheta);
    _ttShotVel
      .copy(_ttAimDir)
      .addScaledVector(_ttOrthoU, Math.cos(errPhi) * tanErr)
      .addScaledVector(_ttOrthoV, Math.sin(errPhi) * tanErr)
      .normalize();

    if (isYWingIon) {
      // Prevent dorsal SW-4 ion turret shots from clipping downward through the Y-Wing nose or engine nacelles
      const fwdLeak = _ttShotVel.dot(_ttShipFwd);
      const upComp = _ttShotVel.dot(_ttShipUp);
      const minUp = fwdLeak > 0.05 ? 0.12 : -0.45;
      if (upComp < minUp) {
        _ttShotVel.addScaledVector(_ttShipUp, minUp - upComp).normalize();
      }
    } else {
      const fwdLeak = _ttShotVel.dot(_ttShipFwd);
      if (fwdLeak > -0.10) {
        _ttShotVel.addScaledVector(_ttShipFwd, -0.10 - fwdLeak).normalize();
      }
    }
    _ttShotVel.multiplyScalar(boltSpeed);

    const boltColor = isYWingIon ? 0x4ce0ff : this.spec.laserColor;
    this.game.bolts.fire(_ttMuzzle, _ttShotVel, 'player', {
      color: boltColor,
      damage: isYWingIon ? 8.0 : 7.5,
      life: 1.45,
      length: isYWingIon ? 4.8 : 4.6,
      width: isYWingIon ? 1.65 : 1.45,
    });

    if (this.tailFlashT.length > this.tailBarrel) {
      this.tailFlashT[this.tailBarrel] = 0.055;
    }
    this.game.fx.burst(_ttMuzzle, boltColor, isYWingIon ? 3 : 2, 3.8, { life: 0.09, gravity: 0, drag: 5 });

    const extA = this.game.audio as unknown as { awingLaser?: (at?: THREE.Vector3) => void };
    _ttAudioPos.copy(this.pos).addScaledVector(_ttShipFwd, isYWingIon ? -12 : -38);
    if (isLambdaTail) {
      this.game.audio.tieLaser();
    } else if (extA.awingLaser) {
      extA.awingLaser(_ttAudioPos);
    }
    else this.game.audio.xwingLaser(_ttAudioPos);
  }

  private fireMissile(t: LockableTarget | null) {
    this.missileCD = this.spec.missileCD;
    const muzzle = new THREE.Vector3(0, -0.6, 2).applyQuaternion(this.q).add(this.pos);
    this.game.bolts.fire(muzzle, this.forward.multiplyScalar(this.speed + 145), 'player', {
      kind: 'missile',
      damage: 100,
      life: 7,
      homing: t ? { target: t, turn: 3.4 } : undefined,
    });
    if (this.occupied) this.game.input.rumble(220, 0.45, 0.72);
    this.game.hud.toast(t ? 'Auto-target rocket away!' : 'Rocket away');
    this.game.audio.protonTorpedo();
  }

  /**
   * Jango Fett Seismic Charge (replaces Boost on Firespray Gunship):
   * ejects a tumbling sonic canister behind the ship that implodes and unleashes a
   * razor-sharp expanding cyan planar shockwave ring vaporizing pursuing fighters.
   */
  private dropSeismicCharge() {
    this.boost = 0;
    const fwd = this.forward;
    const up = this.up;
    const dropPos = this.pos.clone().addScaledVector(fwd, -5.8).addScaledVector(up, -2.6);
    const dropVel = fwd.clone().multiplyScalar(this.speed * 0.28 - 14);

    const group = new THREE.Group();
    group.position.copy(dropPos);
    group.quaternion.copy(this.q);

    // Metallic cylindrical seismic canister with glowing cyan equatorial ring
    const canister = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0x9aa6b4, metalness: 0.78, roughness: 0.32 });
    const coreMat = new THREE.MeshBasicMaterial({ color: 0x62f4ff });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 1.5, 14), hullMat);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(1.14, 1.14, 0.34, 14), coreMat);
    const capTop = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.05, 0.35, 14), hullMat);
    capTop.position.y = 0.92;
    const capBot = capTop.clone();
    capBot.rotation.x = Math.PI;
    capBot.position.y = -0.92;
    canister.add(body, band, capTop, capBot);

    const haloMat = new THREE.SpriteMaterial({
      map: getShipFireTex(),
      color: 0x62f4ff,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.set(6.5, 6.5, 1);

    // Iconic flat planar Attack of the Clones expanding cyan-white sonic shockwave ring + disc
    const ringOuterMat = new THREE.MeshBasicMaterial({
      color: 0x3ce0ff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ringInnerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const discMat = new THREE.MeshBasicMaterial({
      color: 0x48dcff,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const flashMat = new THREE.SpriteMaterial({
      map: getShipFireTex(),
      color: 0x9cf8ff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const ringOuter = new THREE.Mesh(new THREE.RingGeometry(0.76, 1.0, 64).rotateX(-Math.PI / 2), ringOuterMat);
    const ringInner = new THREE.Mesh(new THREE.RingGeometry(0.92, 0.988, 64).rotateX(-Math.PI / 2), ringInnerMat);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.95, 56).rotateX(-Math.PI / 2), discMat);
    const flash = new THREE.Sprite(flashMat);
    flash.scale.set(16, 16, 1);
    ringOuter.visible = false;
    ringInner.visible = false;
    disc.visible = false;
    flash.visible = false;

    group.add(canister, halo, ringOuter, ringInner, disc, flash);
    this.game.scene.add(group);
    this.seismicCharges.push({
      group,
      canister,
      halo,
      haloMat,
      ringOuter,
      ringInner,
      disc,
      flash,
      ringOuterMat,
      ringInnerMat,
      discMat,
      flashMat,
      vel: dropVel,
      age: 0,
      detonated: false,
    });

    if (this.occupied) this.game.input.rumble(120, 0.3, 0.2);
    this.game.hud.toast('Seismic charge deployed', '#66f0ff');
    (this.game.audio as unknown as { seismicDrop?: () => void }).seismicDrop?.();
  }

  private updateSeismicCharges(dt: number) {
    if (this.seismicCharges.length === 0 || dt <= 0) return;
    const FUSE = 1.12;
    const BLAST_DUR = 1.2;
    for (let i = this.seismicCharges.length - 1; i >= 0; i--) {
      const sc = this.seismicCharges[i];
      sc.age += dt;
      if (!sc.detonated) {
        sc.group.position.addScaledVector(sc.vel, dt);
        sc.vel.multiplyScalar(Math.exp(-1.4 * dt));
        sc.canister.rotation.x += dt * 4.8;
        sc.canister.rotation.z += dt * 3.1;
        // Dramatic vacuum implosion pinch in the final 0.22s before detonation!
        const rem = FUSE - sc.age;
        if (rem < 0.22) {
          const pinch = Math.max(0.08, rem / 0.22);
          sc.halo.scale.setScalar(1.8 + pinch * 9.5);
          sc.haloMat.color.setHex(0xffffff);
          sc.haloMat.opacity = 1.0;
        } else {
          const pulse = 5.6 + Math.sin(sc.age * 24) * 1.4;
          sc.halo.scale.set(pulse, pulse, 1);
        }
        if (sc.age >= FUSE) {
          sc.detonated = true;
          sc.canister.visible = false;
          sc.halo.visible = false;
          sc.ringOuter.visible = true;
          sc.ringInner.visible = true;
          sc.disc.visible = true;
          sc.flash.visible = true;

          const p = sc.group.position;
          (this.game.audio as unknown as { seismicBlast?: (at?: THREE.Vector3) => void }).seismicBlast?.(p);
          this.game.cam.shake(1.1);
          if (this.occupied) this.game.input.rumble(460, 0.85, 0.95);
          this.game.hud.flare('#66f2ff', 0.46, 0.5, 0.5, 0.45);
          this.game.fx.burst(p, 0x62f4ff, 58, 34, { life: 0.72, gravity: 0, drag: 1.3 });
          this.game.fx.burst(p, 0xffffff, 28, 22, { life: 0.42, gravity: 0, drag: 1.8 });

          // Devastating 165 m AoE sonic blast damage!
          let kills = 0;
          if (this.game.assault?.active) {
            kills = this.game.assault.seismicBlast(p, 165, 280);
          } else if (this.game.space?.inSpace) {
            // Damage nearby orbital TIEs / targets in Meridian Orbit or Order 66
            for (const tgt of this.game.space.targets) {
              if (tgt.alive && tgt.pos.distanceTo(p) <= 165) {
                tgt.damage(260);
                if (!tgt.alive) kills++;
              }
            }
          }
          if (kills > 0) {
            this.game.hud.toast(`Seismic charge eliminated ${kills} ${kills === 1 ? 'target' : 'targets'}!`, '#66f4ff');
          }
        }
      } else {
        const bt = (sc.age - FUSE) / BLAST_DUR;
        if (bt >= 1) {
          this.game.scene.remove(sc.group);
          sc.group.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) {
              const m = o as THREE.Mesh;
              m.geometry.dispose();
              (m.material as THREE.Material).dispose();
            }
          });
          sc.haloMat.dispose();
          sc.flashMat.dispose();
          this.seismicCharges.splice(i, 1);
          continue;
        }
        // Explosive ease-out planar cyan ring expansion: 4 m -> 175 m!
        const ease = 1 - Math.pow(1 - bt, 3.2);
        const rad = 4 + ease * 171;
        sc.ringOuter.scale.set(rad, 1, rad);
        sc.ringInner.scale.set(rad * 1.01, 1, rad * 1.01);
        sc.disc.scale.set(rad * 0.96, 1, rad * 0.96);
        const fade = Math.pow(1 - bt, 1.55);
        sc.ringOuterMat.opacity = 0.96 * fade;
        sc.ringInnerMat.opacity = 1.0 * Math.pow(1 - bt, 1.25);
        sc.discMat.opacity = 0.26 * Math.pow(1 - bt, 2.2);

        const flashR = bt < 0.18 ? 14 + (bt / 0.18) * 34 : Math.max(0.1, 48 * (1 - (bt - 0.18) / 0.36));
        sc.flash.visible = bt < 0.54;
        sc.flash.scale.set(flashR, flashR, 1);
        sc.flashMat.opacity = Math.max(0, 0.85 * (1 - bt * 2.0));
      }
    }
  }

  sync() {
    this.group.position.copy(this.pos);
    this.group.quaternion.copy(this.q);
    const showGear = this.state === 'landed' || this.state === 'landing' || (this.state === 'takeoff' && this.stateT < 1.2);
    this.model.children.forEach((c) => { if (c.name === 'gear') c.visible = showGear; });
    if (this.state === 'landed' || this.state === 'destroyed') {
      for (const p of this.plumes) p.visible = false;
      for (const f of this.muzzleFlashes) f.visible = false;
      for (const e of this.engines) {
        (e.material as THREE.MeshBasicMaterial).color.setHex(0x2d3f52);
        e.scale.setScalar(1);
      }
    }
    if ((!this.occupied || this.state === 'landed' || this.state === 'destroyed') && this.engineSoundOn) {
      this.game.audio.shipEngine(false, 0, false);
      this.engineSoundOn = false;
    }
  }

  private applyFoils() {
    for (const fp of this.foilPivots) {
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = lerp(fp.closedAngle, fp.openAngle, this.sfoilOpen);
    }
  }

  frame(dt: number) {
    const active = this.state !== 'landed' && this.state !== 'destroyed';
    this.boostVis = dt > 0 ? damp(this.boostVis, active && this.boosting ? 1 : 0, 10, dt) : (active && this.boosting ? 1 : 0);

    // Smooth X-Wing, ARC-170 & Lambda Shuttle wing folding animation
    // (X-Wing & ARC-170 stay folded in hyperspace/boost and lock open on exit; Lambda keeps wings open in flight!)
    const inHyperTunnel = this.occupied && !!this.game.hyperspace?.isInTunnel();
    if (this.foilPivots.length > 0) {
      const autoFoldOnBoost = this.variant !== 'lambda';
      const want = (this.state === 'landed' || this.state === 'landing' || (autoFoldOnBoost && (this.boosting || inHyperTunnel))) ? 0 : this.sfoilTarget;
      if (dt > 0 && this.occupied && want !== this.lastWantFoil) {
        this.lastWantFoil = want;
        (this.game.audio as unknown as { sfoilToggle?: () => void }).sfoilToggle?.();
      }
      this.sfoilOpen = dt > 0 ? damp(this.sfoilOpen, want, 5.2, dt) : want;
      this.applyFoils();
    }

    // V38 TIE Phantom Stygium Cloak shimmer while boosting!
    if (this.variant === 'tie_phantom') {
      const cloakOp = this.boosting && active ? 0.24 : 1.0;
      this.model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          if (this.engines.includes(m)) return;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              const sm = mat as THREE.MeshStandardMaterial;
              const needTrans = cloakOp < 0.99;
              if (sm.transparent !== needTrans || Math.abs(sm.opacity - cloakOp) > 0.02) {
                sm.transparent = needTrans;
                sm.opacity = cloakOp;
                sm.needsUpdate = true;
              }
            }
          }
        }
      });
    }

    // Engine roar audio (passes variant for authentic FotG TIE/X-Wing/Vulture loops!)
    const soundOn = this.occupied && active && dt > 0;
    (this.game.audio.shipEngine as (on: boolean, spd: number, boost: boolean, variant?: string) => void)(
      soundOn,
      this.speed,
      this.boosting,
      this.variant,
    );
    this.engineSoundOn = soundOn;

    // Reactive plasma thrusters: nozzle brightness, plume length/radius/opacity, and flicker
    // respond dynamically to throttle input, live speed, and afterburner boost!
    const speedFrac = clamp((this.speed - this.spec.cruiseMin) / Math.max(1, this.spec.cruiseSpan), 0, 1.35);
    const inputSurge = this.state === 'flying' ? this.throttleInput * 0.22 : 0;
    const targetThrust =
      this.state === 'takeoff'
        ? clamp(0.18 + this.stateT * 0.32, 0.18, 0.75)
        : this.state === 'landing'
          ? clamp(this.speed / Math.max(1, this.spec.cruiseMin) * 0.4, 0.05, 0.4)
          : clamp(this.throttle * 0.65 + Math.min(1, speedFrac) * 0.35 + inputSurge, 0, 1.15);
    this.thrustVis = dt > 0 ? damp(this.thrustVis, active ? targetThrust : 0, 9.5, dt) : (active ? targetThrust : 0);

    const flickFreq = 32 + this.thrustVis * 28 + this.boostVis * 24;
    const flickAmp = 0.035 + this.thrustVis * 0.035 + this.boostVis * 0.04;
    const flick = 1 - flickAmp * 0.5 + Math.sin(this.game.time * flickFreq) * flickAmp;
    if (!active) {
      for (const e of this.engines) {
        (e.material as THREE.MeshBasicMaterial).color.setHex(0x2d3f52);
        e.scale.setScalar(1);
      }
      for (const p of this.plumes) p.visible = false;
      this.damageFireSprite.visible = false;
    } else {
      const hullFrac = clamp(this.hull / Math.max(1, this.spec.maxHull), 0, 1);
      if (hullFrac >= 0.65) {
        this.damagedEngineIdx = -1;
      } else if (hullFrac < 0.45 && this.damagedEngineIdx < 0 && this.engines.length > 0) {
        this.damagedEngineIdx = 0;
      }

      const tNorm = clamp(this.thrustVis, 0, 1);
      const hdrQ = this.game.isQualityGraphics;
      // Cool dim glow at low/braking throttle -> vibrant base glow at cruise -> searing HDR Battlefront boost core
      _cA.setHex(0x1f2e42).lerp(_cB.setHex(this.baseGlowHex), 0.35 + tNorm * 0.65);
      _cA.lerp(_cB.setHex(this.boostGlowHex), clamp(this.boostVis * 0.92 + Math.max(0, this.thrustVis - 0.75) * 0.45, 0, 1));
      if (hdrQ) {
        _cA.multiplyScalar(1.35 + tNorm * 1.15 + this.boostVis * 0.95);
      }
      const nozzleScale = 0.82 + tNorm * 0.32 + this.boostVis * 0.28;

      this.plumeOuterMat.color
        .setHex(this.plumeOuterHex)
        .lerp(_cB.setHex(this.boostGlowHex), clamp(this.boostVis * 0.42 + Math.max(0, tNorm - 0.80) * 0.14, 0, 0.55));
      if (hdrQ) {
        this.plumeOuterMat.color.multiplyScalar(1.32 + tNorm * 0.28);
      }
      this.plumeOuterMat.opacity = clamp(0.12 + tNorm * 0.28 + this.boostVis * 0.24, 0.10, 0.62);

      this.plumeCoreMat.color
        .setHex(this.plumeCoreHex)
        .lerp(_cB.setHex(0xffffff), clamp(this.boostVis * 0.72 + Math.max(0, tNorm - 0.7) * 0.25, 0, 0.85));
      if (hdrQ) {
        this.plumeCoreMat.color.multiplyScalar(1.55 + this.boostVis * 0.55);
      }
      this.plumeCoreMat.opacity = clamp(0.18 + tNorm * 0.34 + this.boostVis * 0.26, 0.16, 0.78);

      // Compact Battlefront turbine wake during normal cruise (~0.95), extending cleanly during boost (~2.15)
      const plumeLen = Math.max(0.14, (0.22 + Math.pow(this.thrustVis, 1.15) * 0.86 + this.boostVis * 1.15) * flick);
      const plumeRad = 0.82 + tNorm * 0.22 + this.boostVis * 0.20;

      // Erratic sputter oscillators for failing turbine(s) at low hull
      const gt = this.game.time;
      const sputterWave1 = Math.sin(gt * 18.5) * Math.sin(gt * 7.1 + 1.3) + Math.sin(gt * 31.4) * 0.38;
      const sputterWave2 = Math.sin(gt * 14.2 + 2.4) * Math.sin(gt * 5.9) + Math.cos(gt * 26.7) * 0.35;
      const secondDamagedIdx =
        hullFrac < 0.24 && this.engines.length >= 3 && this.damagedEngineIdx >= 0
          ? (this.damagedEngineIdx + 2) % this.engines.length
          : -1;
      let primaryEngineCough = false;

      for (let i = 0; i < this.engines.length; i++) {
        const e = this.engines[i];
        const p = this.plumes[i];
        const mat = e.material as THREE.MeshBasicMaterial;

        if (i === this.damagedEngineIdx && hullFrac < 0.45) {
          if (hullFrac < 0.24) {
            // Critical hull: primary turbine completely dead & charred ember-red, plume off!
            const ember = 0.25 + Math.max(0, Math.sin(gt * 24)) * 0.45;
            _cDmg.setHex(0x1a1414).lerp(_cB.setHex(0xff5218), ember);
            mat.color.copy(_cDmg);
            e.scale.setScalar(0.86);
            if (p) p.visible = false;
            primaryEngineCough = sputterWave1 > 0.55;
          } else {
            // Heavy damage (24..45% hull): turbine cuts out ~48% of the time & sputters dim orange-blue
            const aliveBurst = sputterWave1 > 0.08;
            if (!aliveBurst) {
              mat.color.setHex(0x282022);
              e.scale.setScalar(0.78);
              if (p) p.visible = false;
              primaryEngineCough = sputterWave1 < -0.52;
            } else {
              const frac = clamp((sputterWave1 - 0.08) * 1.15, 0.15, 0.72);
              _cDmg.setHex(0xff6b24).lerp(_cA, frac * 0.65);
              mat.color.copy(_cDmg);
              e.scale.setScalar(0.82 + frac * 0.24);
              if (p) {
                p.visible = true;
                p.scale.set(plumeRad * (0.55 + frac * 0.35), plumeRad * (0.55 + frac * 0.35), plumeLen * (0.18 + frac * 0.52));
              }
            }
          }
        } else if (i === secondDamagedIdx) {
          // Critical hull on 3+ engine fighters: a 2nd turbine starts struggling & flickering too!
          const ok = sputterWave2 > -0.18;
          if (!ok) {
            mat.color.setHex(0x2e262c);
            e.scale.setScalar(0.82);
            if (p) p.visible = false;
          } else {
            const frac = clamp(0.42 + sputterWave2 * 0.45, 0.25, 0.9);
            _cDmg.setHex(0xff8438).lerp(_cA, frac);
            mat.color.copy(_cDmg);
            e.scale.setScalar(nozzleScale * (0.85 + frac * 0.15));
            if (p) {
              p.visible = true;
              p.scale.set(plumeRad * 0.82, plumeRad * 0.82, plumeLen * frac);
            }
          }
        } else {
          mat.color.copy(_cA);
          e.scale.setScalar(nozzleScale);
          if (p) {
            p.visible = true;
            p.scale.set(plumeRad, plumeRad, plumeLen);
          }
        }
      }

      // Progressive Diegetic Hull Damage VFX: volumetric smoke, active turbine fire, electrical sparks & sputter shudder
      if (hullFrac < 0.65 && dt > 0 && this.state === 'flying') {
        const dmgSeverity = clamp((0.65 - hullFrac) / 0.65, 0, 1); // 0 at 65% hull -> 1 at 0% hull
        this.group.updateMatrixWorld(true);

        // Anchor smoke/fire directly to the failing turbine nozzle (tracks S-foil wings live!)
        const srcIdx = this.damagedEngineIdx >= 0 && this.damagedEngineIdx < this.engines.length ? this.damagedEngineIdx : 0;
        if (this.engines[srcIdx]) {
          this.engines[srcIdx].getWorldPosition(_v2);
        } else {
          _v2.copy(this.pos).addScaledVector(this.forward, -2.5);
        }

        // Active flickering 3D flame licking from the dead/burning turbine at low hull (< 34%)
        if (hullFrac < 0.34) {
          const fireStrength = clamp((0.34 - hullFrac) / 0.28, 0.25, 1.0);
          const fireFlick = 0.72 + Math.sin(gt * 38) * 0.18 + Math.cos(gt * 57) * 0.14;
          this.damageFireSprite.visible = true;
          this.damageFireSprite.position.copy(_v2).addScaledVector(this.forward, -0.45);
          const fSz = (1.15 + fireStrength * 1.45) * fireFlick;
          this.damageFireSprite.scale.set(fSz, fSz * 1.15, 1);
          this.damageFireMat.opacity = clamp((0.45 + fireStrength * 0.5) * fireFlick, 0.2, 0.96);
        } else {
          this.damageFireSprite.visible = false;
        }

        // Volumetric billowing dark smoke trail streaming backward from damaged turbine
        const smokeRate = 9 + dmgSeverity * 26; // puffs per second
        this.dmgSmokeAcc = Math.min(0.18, this.dmgSmokeAcc + dt);
        const smokeStep = 1 / smokeRate;
        _v3.copy(this.forward).multiplyScalar(this.speed * 0.18);
        while (this.dmgSmokeAcc >= smokeStep) {
          this.dmgSmokeAcc -= smokeStep;
          const darkHex = hullFrac < 0.26 ? 0x16181c : hullFrac < 0.45 ? 0x242830 : 0x424852;
          this.game.fx.smoke(_v2, _v3, 1, {
            color: darkHex,
            life: 0.72 + dmgSeverity * 0.58,
            startSize: 0.65 + dmgSeverity * 0.65,
            endSize: 2.5 + dmgSeverity * 2.8,
            opacity: 0.34 + dmgSeverity * 0.42,
            spread: 2.0 + dmgSeverity * 2.4,
          });
          // Hot orange-yellow fire embers trailing inside the smoke when heavily damaged/critical
          if (hullFrac < 0.42) {
            this.game.fx.burst(_v2, hullFrac < 0.24 ? 0xff7c22 : 0xff9b38, hullFrac < 0.24 ? 3 : 1, 5.5 + dmgSeverity * 5, {
              life: 0.22 + dmgSeverity * 0.18,
              gravity: 0,
              drag: 3.4,
            });
          }
        }

        // Intermittent blue-white electrical arcs & golden hull sparks snapping off the fuselage
        this.dmgSparkAcc -= dt;
        if (this.dmgSparkAcc <= 0) {
          this.dmgSparkAcc = lerp(0.55, 0.12, dmgSeverity) * (0.65 + Math.random() * 0.7);
          const sparkCol = Math.random() < 0.48 ? 0x7ae8ff : 0xffb844;
          this.game.fx.burst(_v2, sparkCol, hullFrac < 0.26 ? 6 : 3, 9 + dmgSeverity * 8, {
            life: 0.16 + Math.random() * 0.14,
            gravity: 0,
            drag: 4.5,
          });
        }

        // Tactile asymmetric engine-cough shudder & gentle rumble tick when the damaged turbine misfires
        this.dmgShudderCD = Math.max(0, this.dmgShudderCD - dt);
        if (primaryEngineCough && this.dmgShudderCD <= 0 && this.occupied) {
          this.dmgShudderCD = hullFrac < 0.24 ? 0.38 : 0.65;
          const kickSide = this.damagedEngineIdx % 2 === 0 ? 1 : -1;
          _q.setFromAxisAngle(FWD, kickSide * (hullFrac < 0.24 ? 0.018 : 0.011));
          this.q.multiply(_q);
          this.game.input.rumble(55, 0.16, 0.24);
        }
      } else {
        this.damageFireSprite.visible = false;
        this.dmgSmokeAcc = 0;
      }
    }

    // Laser muzzle flash decay (forward cannons + ARC-170 rear tail turret)
    for (let i = 0; i < this.muzzleFlashes.length; i++) {
      if (this.muzzleFlashT[i] > 0) {
        this.muzzleFlashT[i] = Math.max(0, this.muzzleFlashT[i] - dt);
        const f = this.muzzleFlashes[i];
        f.visible = this.muzzleFlashT[i] > 0;
        const s = 0.7 + (this.muzzleFlashT[i] / 0.055) * 0.55;
        f.scale.set(s, s, s);
      } else if (this.muzzleFlashes[i]) {
        this.muzzleFlashes[i].visible = false;
      }
    }
    for (let i = 0; i < this.tailMuzzleFlashes.length; i++) {
      if (this.tailFlashT[i] > 0) {
        this.tailFlashT[i] = Math.max(0, this.tailFlashT[i] - dt);
        const f = this.tailMuzzleFlashes[i];
        f.visible = this.tailFlashT[i] > 0;
        const s = 0.7 + (this.tailFlashT[i] / 0.055) * 0.55;
        f.scale.set(s, s, s);
      } else if (this.tailMuzzleFlashes[i]) {
        this.tailMuzzleFlashes[i].visible = false;
      }
    }

    this.updateSeismicCharges(dt);
    if (this.gearNode) {
      this.gearNode.visible = this.state === 'landed';
    }

    if (!this.occupied || this.game.sullust?.isLaunchingFromHangar || this.game.jediStarfighter?.isLaunchingFromHangar) {
      if (this.cockpitRoot) this.cockpitRoot.visible = false;
      this.model.visible = true;
      return;
    }
    const cam = this.game.cam;
    const useCockpit = this.game.cockpitView && this.state !== 'landed' && this.state !== 'destroyed';
    const boostSpan = Math.max(1, this.spec.boostSpeed - this.spec.cruiseMin);
    const speedNorm = clamp((this.speed - this.spec.cruiseMin) / boostSpan, 0, 1.2);
    const boostRush = clamp(this.boostVis * 0.62 + Math.max(0, speedNorm - 0.52) * 0.78, 0, 1);

    if (useCockpit) {
      // Lazily load authentic Fate of the Galaxy 3D cockpit GLB on first cockpit entry
      if (!this.cockpitRequested) {
        this.cockpitRequested = true;
        void loadFotgCockpit(this.variant).then((grp) => {
          if (!grp) return;
          this.cockpitRoot = grp;
          this.cockpitRoot.visible = this.occupied && this.game.cockpitView && this.state !== 'landed' && this.state !== 'destroyed';
          this.game.scene.add(this.cockpitRoot);
        });
      }

      if (cam.camera.near !== 0.04) {
        cam.camera.near = 0.04;
        cam.camera.updateProjectionMatrix();
      }
      const fwd = this.forward, up = this.up;
      const baseFov = this.zooming ? 36 : 74 + speedNorm * 3.2 + this.boostVis * 6.5 + (inHyperTunnel ? 7 : 0);
      cam.camera.fov = damp(cam.camera.fov, baseFov, this.zooming ? 11 : 6.0, dt);
      cam.camera.updateProjectionMatrix();

      if (this.cockpitRoot) {
        // Hide exterior hull so opaque exterior glass never occludes the 3D cockpit canopy
        this.model.visible = false;
        this.cockpitRoot.visible = true;
        cam.firstPerson(this.pos, fwd, up, dt);

        // Subtle Squadrons-style G-force pilot head inertia sway inside the cockpit
        this.cockpitSwayX = damp(this.cockpitSwayX, -this.stick.x * 0.045, 7, dt);
        this.cockpitSwayY = damp(this.cockpitSwayY, -this.stick.y * 0.032, 7, dt);
        this.cockpitRoot.position.copy(cam.camera.position);
        _q.setFromEuler(_e.set(this.cockpitSwayY, this.cockpitSwayX, -this.stick.x * 0.03, 'XYZ'));
        this.cockpitRoot.quaternion.copy(this.q).multiply(_q);
      } else {
        // Unmanned CIS Droid optical visor nose-cam (or while cockpit GLB streams in)
        const isDroidFighter = this.variant === 'vulture' || this.variant === 'tridroid' || this.variant === 'hyena';
        this.model.visible = isDroidFighter;
        _v2.copy(this.pos);
        if (isDroidFighter) {
          _v2.addScaledVector(fwd, this.variant === 'tridroid' ? 1.85 : this.variant === 'hyena' ? 1.05 : 1.45).addScaledVector(up, this.variant === 'hyena' ? 0.65 : 0.36);
        }
        cam.firstPerson(_v2, fwd, up, dt);
      }
      return;
    }

    if (this.cockpitRoot) this.cockpitRoot.visible = false;
    this.model.visible = true;
    if (cam.camera.near !== 0.1) {
      cam.camera.near = 0.1;
      cam.camera.updateProjectionMatrix();
    }

    if (this.state === 'landed' || this.state === 'destroyed') {
      cam.mouseLook(this.game.input, this.game.time);
      cam.resetUp();
      cam.orbit(this.pos.clone().setY(this.pos.y + 1.5), this.spec.camDist + 1.5, dt);
    } else {
      const fwd = this.forward, up = this.up;
      const isCloseCam = this.game.shipCamMode === 'close';
      const isTallHull =
        this.variant === 'firespray' ||
        this.variant === 'bwing' ||
        this.variant === 'lambda' ||
        this.variant === 'yt1300';
      const distMult = isCloseCam ? 0.56 : 1.0;
      const heightMult = isCloseCam ? (isTallHull ? 0.84 : 0.66) : 1.0;
      const effDist = this.spec.camDist * distMult;
      const effHeight = this.spec.camHeight * heightMult;
      const baseFov = this.zooming
        ? 38
        : isCloseCam
          ? 68 + speedNorm * 0.8 + this.boostVis * 1.4 + (inHyperTunnel ? 4.5 : 0)
          : 72 + speedNorm * 4.5 + this.boostVis * 8.0 + (inHyperTunnel ? 8 : 0);
      cam.camera.fov = damp(cam.camera.fov, baseFov, this.zooming ? 11 : 6.0, dt);
      cam.camera.updateProjectionMatrix();
      const zoomDist = this.zooming
        ? effDist * (isCloseCam ? 0.82 : 0.66)
        : isCloseCam
          ? effDist + boostRush * (effDist * 0.02)
          : effDist * 1.12 + boostRush * (effDist * 0.14);
      const zoomHeightMult = isTallHull ? 0.86 : 0.68;
      cam.chase(
        this.pos,
        fwd,
        up,
        zoomDist,
        this.zooming ? effHeight * zoomHeightMult : effHeight,
        44,
        dt,
        this.zooming ? 13 : isCloseCam ? 14.5 : 8.5,
      );
    }
  }
}
