import * as THREE from 'three';
import type { Game } from '../game';
import type { CameraRig } from '../core/camera';
import { PAD, type InputLike } from '../core/input';
import type { Team } from '../fx/bolts';
import { clamp, damp, lerp, smoothstep } from '../core/math';
import { WATER_LEVEL } from '../world/terrain';
import {
  TYTHON_SPHERE_CENTER,
  quatFromUpForward,
  resolveDominantSphericalBody,
  surfaceBasis,
  walkablePos,
  type SphericalBody,
} from '../missions/tythonSphere';
import {
  buildAWingMesh,
  buildTieBomberMesh,
  buildTieInterceptorMesh,
  buildXWingMesh,
  buildYWingMesh,
  FoilPivot,
} from '../entities/shipMeshes';
import { buildArc170Mesh } from '../entities/arc170Mesh';
import {
  animateAstromechDome,
  applyFiresprayLivery,
  attachVultureWalkerStance,
  buildFotgFighterMesh,
  type FiresprayLivery,
  type VultureStanceRig,
  CANON_SHIP_GLB_SCALE,
  CANON_SHIP_HIT_RADIUS,
  loadFotgCockpit,
  updateCockpitVrControls,
} from '../entities/fotgModels';
import {
  getShipAbilityLoadout,
  SHIP_ABILITY_DEFS,
  shipUsesTargetLock,
  type ShipAbilityId,
  type ShipAbilityLoadout,
  type ShipAbilitySlotSpec,
} from './shipAbilities';
import type { OgPlayableShipVariant } from '../entities/openGalaxyModels';

export interface ShipAbilityHudState {
  id: ShipAbilityId;
  title: string;
  touchLabel: string;
  accent: string;
  mode: 'hold' | 'tap';
  active: boolean;
  ready: boolean;
  fillFrac: number;
  cooldownSec: number;
  activeSec: number;
}

export interface LockableTarget {
  pos: THREE.Vector3;
  vel?: THREE.Vector3;
  alive: boolean;
  isCapitalPart?: boolean;
}

export type ShipVariant =
  | 'starfighter'
  | 'xwing_t70'
  | 'awing'
  | 'tie_fighter'
  | 'tie_interceptor'
  | 'tie_phantom'
  | 'ywing'
  | 'uwing'
  | 'bwing'
  | 'ewing'
  | 'yt1300'
  | 'ravenclaw'
  | 'tie_bomber'
  | 'lambda'
  | 'arc170'
  | 'vwing'
  | 'z95'
  | 'n1'
  | 'delta7'
  | 'delta7b'
  | 'eta2_anakin'
  | 'eta2_obiwan'
  | 'eta2_ahsoka'
  | 'eta2_mace'
  | 'eta2_mustafar'
  | 'eta2_utapau'
  | 'eta2_yoda'
  | 'vulture'
  | 'vulture_tpm'
  | 'tridroid'
  | 'hyena'
  | 'nantex'
  | 'cis_shuttle'
  | 'tie_defender'
  | 'tie_avenger'
  | 'firespray'
  | 'cloud_car'
  | 'snowspeeder'
  | 'v19'
  | 'laat'
  | OgPlayableShipVariant;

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
    camDist: 12.4, camHeight: 3.25,
  },
  xwing_t70: {
    name: "Black One (Poe's T-70 X-Wing)",
    cruiseMin: 20, cruiseSpan: 156, boostSpeed: 278, agility: 1.34,
    maxShields: 135, shieldRegen: 17, maxHull: 128,
    fireCD: 0.080, heatPerShot: 0.038, laserColor: 0xff4a2a, laserDmg: 12.2, missileCD: 2.2,
    camDist: 12.4, camHeight: 3.25,
  },
  awing: {
    name: 'A-Wing Interceptor',
    cruiseMin: 21, cruiseSpan: 160, boostSpeed: 284, agility: 1.44,
    maxShields: 85, shieldRegen: 16, maxHull: 85,
    fireCD: 0.080, heatPerShot: 0.042, laserColor: 0xff4c4c, laserDmg: 9.5, missileCD: 2.3,
    camDist: 8.2, camHeight: 2.2,
  },
  tie_fighter: {
    name: 'TIE/ln Fighter',
    cruiseMin: 19, cruiseSpan: 145, boostSpeed: 258, agility: 1.34,
    maxShields: 42, shieldRegen: 18, maxHull: 92,
    fireCD: 0.078, heatPerShot: 0.036, laserColor: 0x3eff5c, laserDmg: 8.8, missileCD: 3.1,
    camDist: 9.6, camHeight: 2.65,
  },
  tie_interceptor: {
    name: 'TIE Interceptor',
    cruiseMin: 20, cruiseSpan: 154, boostSpeed: 274, agility: 1.40,
    maxShields: 60, shieldRegen: 22, maxHull: 105,
    fireCD: 0.070, heatPerShot: 0.034, laserColor: 0x3eff5c, laserDmg: 9, missileCD: 2.8,
    camDist: 10.4, camHeight: 2.75,
  },
  tie_phantom: {
    name: 'V38 TIE Phantom',
    cruiseMin: 22, cruiseSpan: 165, boostSpeed: 294, agility: 1.50,
    maxShields: 95, shieldRegen: 22, maxHull: 112,
    fireCD: 0.068, heatPerShot: 0.036, laserColor: 0x3eff5c, laserDmg: 11.2, missileCD: 2.4,
    camDist: 11.2, camHeight: 3.0,
  },
  ywing: {
    name: 'Y-Wing Bomber',
    cruiseMin: 14, cruiseSpan: 111, boostSpeed: 198, agility: 0.88,
    maxShields: 140, shieldRegen: 14, maxHull: 150,
    fireCD: 0.135, heatPerShot: 0.055, laserColor: 0xff6238, laserDmg: 14.5, missileCD: 1.65,
    camDist: 14.6, camHeight: 3.65,
  },
  uwing: {
    name: 'U-Wing Gunship',
    cruiseMin: 15, cruiseSpan: 121, boostSpeed: 222, agility: 0.96,
    maxShields: 148, shieldRegen: 15, maxHull: 158,
    fireCD: 0.112, heatPerShot: 0.046, laserColor: 0xff463c, laserDmg: 14.5, missileCD: 1.9,
    camDist: 21.6, camHeight: 5.1,
  },
  bwing: {
    name: 'B-Wing Assault Fighter',
    cruiseMin: 15, cruiseSpan: 116, boostSpeed: 214, agility: 0.94,
    maxShields: 158, shieldRegen: 16, maxHull: 152,
    fireCD: 0.108, heatPerShot: 0.044, laserColor: 0xff4838, laserDmg: 16.5, missileCD: 1.5,
    camDist: 23.5, camHeight: 11.6,
  },
  ewing: {
    name: 'E-Wing Escort Fighter',
    cruiseMin: 20, cruiseSpan: 150, boostSpeed: 268, agility: 1.32,
    maxShields: 126, shieldRegen: 18, maxHull: 122,
    fireCD: 0.082, heatPerShot: 0.040, laserColor: 0xff483c, laserDmg: 12.5, missileCD: 2.1,
    camDist: 11.6, camHeight: 2.95,
  },
  yt1300: {
    name: 'YT-1300 Millennium Falcon',
    cruiseMin: 17, cruiseSpan: 136, boostSpeed: 256, agility: 0.92,
    maxShields: 210, shieldRegen: 20, maxHull: 225,
    fireCD: 0.105, heatPerShot: 0.038, laserColor: 0xff4c38, laserDmg: 16.5, missileCD: 1.8,
    camDist: 33.5, camHeight: 8.8,
  },
  ravenclaw: {
    name: "Raven's Claw",
    cruiseMin: 18, cruiseSpan: 152, boostSpeed: 274, agility: 1.18,
    maxShields: 185, shieldRegen: 20, maxHull: 195,
    fireCD: 0.095, heatPerShot: 0.038, laserColor: 0xff4c38, laserDmg: 15.5, missileCD: 1.85,
    camDist: 20.5, camHeight: 4.8,
  },
  tie_bomber: {
    name: 'TIE Bomber',
    cruiseMin: 14, cruiseSpan: 113, boostSpeed: 202, agility: 0.90,
    maxShields: 65, shieldRegen: 18, maxHull: 165,
    fireCD: 0.125, heatPerShot: 0.048, laserColor: 0x3eff5c, laserDmg: 13.5, missileCD: 1.55,
    camDist: 10.4, camHeight: 2.75,
  },
  lambda: {
    name: 'Lambda T-4a Shuttle',
    cruiseMin: 13, cruiseSpan: 107, boostSpeed: 198, agility: 0.80,
    maxShields: 180, shieldRegen: 17, maxHull: 205,
    fireCD: 0.118, heatPerShot: 0.042, laserColor: 0x3eff5c, laserDmg: 15.5, missileCD: 1.9,
    camDist: 28.5, camHeight: 9.8,
  },
  arc170: {
    name: 'ARC-170 Starfighter',
    cruiseMin: 17, cruiseSpan: 130, boostSpeed: 235, agility: 1.02,
    maxShields: 130, shieldRegen: 15, maxHull: 135,
    fireCD: 0.105, heatPerShot: 0.046, laserColor: 0x48ff68, laserDmg: 14, missileCD: 2.1,
    camDist: 15.8, camHeight: 3.85,
  },
  vwing: {
    name: 'Republic V-Wing',
    cruiseMin: 21, cruiseSpan: 158, boostSpeed: 280, agility: 1.42,
    maxShields: 88, shieldRegen: 16, maxHull: 88,
    fireCD: 0.078, heatPerShot: 0.040, laserColor: 0x48ff72, laserDmg: 9.5, missileCD: 2.3,
    camDist: 9.2, camHeight: 2.45,
  },
  z95: {
    name: 'Z-95 Headhunter',
    cruiseMin: 18, cruiseSpan: 139, boostSpeed: 249, agility: 1.22,
    maxShields: 105, shieldRegen: 14, maxHull: 108,
    fireCD: 0.088, heatPerShot: 0.042, laserColor: 0x48ff68, laserDmg: 11, missileCD: 2.2,
    camDist: 11.8, camHeight: 2.95,
  },
  n1: {
    name: 'Naboo N-1 Starfighter',
    cruiseMin: 21, cruiseSpan: 160, boostSpeed: 285, agility: 1.48,
    maxShields: 92, shieldRegen: 18, maxHull: 88,
    fireCD: 0.076, heatPerShot: 0.038, laserColor: 0x48ff72, laserDmg: 10, missileCD: 2.3,
    camDist: 11.2, camHeight: 2.75,
  },
  delta7: {
    name: 'Delta-7 Aethersprite',
    cruiseMin: 21, cruiseSpan: 162, boostSpeed: 288, agility: 1.72, rollSpeed: 4.35,
    maxShields: 115, shieldRegen: 19, maxHull: 105,
    fireCD: 0.076, heatPerShot: 0.036, laserColor: 0x48ff72, laserDmg: 12.5, missileCD: 2.1,
    camDist: 9.2, camHeight: 2.35,
  },
  delta7b: {
    name: "Anakin's Delta-7B Aethersprite",
    cruiseMin: 21, cruiseSpan: 165, boostSpeed: 294, agility: 1.78, rollSpeed: 4.55,
    maxShields: 118, shieldRegen: 20, maxHull: 110,
    fireCD: 0.072, heatPerShot: 0.035, laserColor: 0x48ff72, laserDmg: 13, missileCD: 2.0,
    camDist: 9.0, camHeight: 2.30,
  },
  eta2_anakin: {
    name: "Anakin's Eta-2 Interceptor",
    cruiseMin: 22, cruiseSpan: 169, boostSpeed: 298, agility: 1.86, rollSpeed: 4.85,
    maxShields: 108, shieldRegen: 18, maxHull: 112,
    fireCD: 0.070, heatPerShot: 0.034, laserColor: 0x48ff72, laserDmg: 13.5, missileCD: 1.95,
    camDist: 7.5, camHeight: 2.05,
  },
  eta2_obiwan: {
    name: "Obi-Wan's Eta-2 Interceptor",
    cruiseMin: 22, cruiseSpan: 163, boostSpeed: 292, agility: 1.80, rollSpeed: 4.65,
    maxShields: 124, shieldRegen: 21, maxHull: 114,
    fireCD: 0.074, heatPerShot: 0.034, laserColor: 0x48ff72, laserDmg: 12.5, missileCD: 2.05,
    camDist: 7.5, camHeight: 2.05,
  },
  eta2_ahsoka: {
    name: "Ahsoka's Eta-2 Interceptor",
    cruiseMin: 22, cruiseSpan: 168, boostSpeed: 296, agility: 1.90, rollSpeed: 4.95,
    maxShields: 112, shieldRegen: 20, maxHull: 108,
    fireCD: 0.070, heatPerShot: 0.034, laserColor: 0x48ff72, laserDmg: 13, missileCD: 2.0,
    camDist: 7.5, camHeight: 2.05,
  },
  eta2_mace: {
    name: "Mace Windu's Eta-2 Interceptor",
    cruiseMin: 22, cruiseSpan: 170, boostSpeed: 300, agility: 1.92, rollSpeed: 4.95,
    maxShields: 120, shieldRegen: 21, maxHull: 118,
    fireCD: 0.068, heatPerShot: 0.033, laserColor: 0xb44fff, laserDmg: 14, missileCD: 1.9,
    camDist: 7.5, camHeight: 2.05,
  },
  eta2_mustafar: {
    name: "Anakin's Green Eta-2 (Mustafar)",
    cruiseMin: 22, cruiseSpan: 169, boostSpeed: 298, agility: 1.88, rollSpeed: 4.88,
    maxShields: 110, shieldRegen: 19, maxHull: 114,
    fireCD: 0.069, heatPerShot: 0.034, laserColor: 0x48ff72, laserDmg: 13.5, missileCD: 1.95,
    camDist: 7.5, camHeight: 2.05,
  },
  eta2_utapau: {
    name: "Obi-Wan's Blue Eta-2 (Utapau)",
    cruiseMin: 22, cruiseSpan: 165, boostSpeed: 294, agility: 1.82, rollSpeed: 4.70,
    maxShields: 124, shieldRegen: 21, maxHull: 116,
    fireCD: 0.073, heatPerShot: 0.034, laserColor: 0x48ff72, laserDmg: 13, missileCD: 2.0,
    camDist: 7.5, camHeight: 2.05,
  },
  eta2_yoda: {
    name: "Yoda's Custom Eta-2 Starfighter",
    cruiseMin: 22, cruiseSpan: 168, boostSpeed: 296, agility: 2.02, rollSpeed: 5.20,
    maxShields: 132, shieldRegen: 23, maxHull: 108,
    fireCD: 0.068, heatPerShot: 0.032, laserColor: 0x3cff68, laserDmg: 13.5, missileCD: 1.85,
    camDist: 7.0, camHeight: 1.95,
  },
  vulture: {
    name: 'CIS Vulture Droid',
    cruiseMin: 20, cruiseSpan: 152, boostSpeed: 270, agility: 1.46,
    maxShields: 55, shieldRegen: 20, maxHull: 95,
    fireCD: 0.074, heatPerShot: 0.036, laserColor: 0xff4234, laserDmg: 9, missileCD: 2.5,
    camDist: 8.4, camHeight: 2.20,
  },
  vulture_tpm: {
    name: 'Trade Federation Vulture Droid',
    cruiseMin: 20, cruiseSpan: 152, boostSpeed: 270, agility: 1.46,
    maxShields: 52, shieldRegen: 20, maxHull: 92,
    fireCD: 0.074, heatPerShot: 0.036, laserColor: 0xff462c, laserDmg: 9, missileCD: 2.5,
    camDist: 8.4, camHeight: 2.20,
  },
  tridroid: {
    name: 'Droid Tri-Fighter',
    cruiseMin: 22, cruiseSpan: 163, boostSpeed: 292, agility: 1.78, rollSpeed: 4.65,
    maxShields: 68, shieldRegen: 21, maxHull: 98,
    fireCD: 0.068, heatPerShot: 0.033, laserColor: 0xff3628, laserDmg: 9.5, missileCD: 2.15,
    camDist: 7.5, camHeight: 2.10,
  },
  hyena: {
    name: 'CIS Hyena Droid Bomber',
    cruiseMin: 15, cruiseSpan: 116, boostSpeed: 210, agility: 0.94,
    maxShields: 88, shieldRegen: 17, maxHull: 168,
    fireCD: 0.120, heatPerShot: 0.046, laserColor: 0xff3c2a, laserDmg: 14.5, missileCD: 1.45,
    camDist: 13.4, camHeight: 3.35,
  },
  nantex: {
    name: 'Geonosian Nantex Starfighter',
    cruiseMin: 22, cruiseSpan: 164, boostSpeed: 292, agility: 1.82, rollSpeed: 4.45,
    maxShields: 74, shieldRegen: 21, maxHull: 92,
    fireCD: 0.072, heatPerShot: 0.035, laserColor: 0xff6228, laserDmg: 10.5, missileCD: 2.25,
    camDist: 10.6, camHeight: 2.65,
  },
  cis_shuttle: {
    name: 'CIS Sheathipede Shuttle',
    cruiseMin: 14, cruiseSpan: 109, boostSpeed: 204, agility: 0.84,
    maxShields: 175, shieldRegen: 17, maxHull: 200,
    fireCD: 0.116, heatPerShot: 0.042, laserColor: 0xff3a2c, laserDmg: 15.5, missileCD: 1.85,
    camDist: 25.5, camHeight: 8.6,
  },
  tie_defender: {
    name: 'TIE/D Defender',
    cruiseMin: 22, cruiseSpan: 166, boostSpeed: 296, agility: 1.56, rollSpeed: 3.65,
    maxShields: 135, shieldRegen: 22, maxHull: 120,
    fireCD: 0.068, heatPerShot: 0.034, laserColor: 0x3eff5c, laserDmg: 11.5, missileCD: 1.95,
    camDist: 12.0, camHeight: 3.30,
  },
  tie_avenger: {
    name: 'TIE/ad Avenger',
    cruiseMin: 21, cruiseSpan: 159, boostSpeed: 284, agility: 1.48, rollSpeed: 3.15,
    maxShields: 112, shieldRegen: 20, maxHull: 114,
    fireCD: 0.072, heatPerShot: 0.035, laserColor: 0x3eff5c, laserDmg: 10.8, missileCD: 2.05,
    camDist: 11.0, camHeight: 2.85,
  },
  firespray: {
    name: 'Firespray Gunship',
    cruiseMin: 16, cruiseSpan: 127, boostSpeed: 230, agility: 0.96,
    maxShields: 145, shieldRegen: 15, maxHull: 155,
    fireCD: 0.115, heatPerShot: 0.048, laserColor: 0xff4632, laserDmg: 15, missileCD: 1.85,
    camDist: 26.8, camHeight: 12.8,
  },
  cloud_car: {
    name: 'Storm IV Twin-Pod Cloud Car',
    cruiseMin: 19, cruiseSpan: 150, boostSpeed: 268, agility: 1.48, rollSpeed: 2.85,
    maxShields: 96, shieldRegen: 17, maxHull: 102,
    fireCD: 0.078, heatPerShot: 0.038, laserColor: 0xff4638, laserDmg: 10.5, missileCD: 2.2,
    camDist: 10.2, camHeight: 2.75,
  },
  snowspeeder: {
    name: 'T-47 Snowspeeder',
    cruiseMin: 16, cruiseSpan: 136, boostSpeed: 246, agility: 1.54, rollSpeed: 3.10,
    maxShields: 95, shieldRegen: 17, maxHull: 128,
    fireCD: 0.082, heatPerShot: 0.038, laserColor: 0xff462c, laserDmg: 13.0, missileCD: 2.2,
    camDist: 7.4, camHeight: 2.05,
  },
  v19: {
    name: 'V-19 Torrent Starfighter',
    cruiseMin: 20, cruiseSpan: 155, boostSpeed: 282, agility: 1.50, rollSpeed: 3.75,
    maxShields: 106, shieldRegen: 17, maxHull: 110,
    fireCD: 0.078, heatPerShot: 0.038, laserColor: 0x48ff72, laserDmg: 11.2, missileCD: 2.05,
    camDist: 12.8, camHeight: 3.25,
  },
  laat: {
    name: 'LAAT/i Coruscant Gunship',
    cruiseMin: 15, cruiseSpan: 124, boostSpeed: 228, agility: 0.98, rollSpeed: 2.65,
    maxShields: 156, shieldRegen: 17, maxHull: 195,
    fireCD: 0.104, heatPerShot: 0.042, laserColor: 0x44ff72, laserDmg: 15.0, missileCD: 1.75,
    camDist: 21.5, camHeight: 5.85,
  },
  btlb_ywing: {
    name: 'BTL-B Republic Y-Wing',
    cruiseMin: 16, cruiseSpan: 126, boostSpeed: 242, agility: 1.06, rollSpeed: 2.75,
    maxShields: 165, shieldRegen: 19, maxHull: 195,
    fireCD: 0.095, heatPerShot: 0.042, laserColor: 0x48a8ff, laserDmg: 14.5, missileCD: 2.4,
    camDist: 16.5, camHeight: 4.1,
  },
  t6_shuttle: {
    name: 'T-6 Jedi Ambassador Shuttle',
    cruiseMin: 17, cruiseSpan: 132, boostSpeed: 252, agility: 1.12, rollSpeed: 2.95,
    maxShields: 190, shieldRegen: 22, maxHull: 210,
    fireCD: 0.10, heatPerShot: 0.038, laserColor: 0x52dcff, laserDmg: 15.2, missileCD: 3.0,
    camDist: 20.5, camHeight: 5.2,
  },
  gauntlet: {
    name: 'Kom\'rk Gauntlet Fighter',
    cruiseMin: 18, cruiseSpan: 146, boostSpeed: 274, agility: 1.28, rollSpeed: 3.45,
    maxShields: 155, shieldRegen: 18, maxHull: 175,
    fireCD: 0.088, heatPerShot: 0.040, laserColor: 0xff3c38, laserDmg: 14.5, missileCD: 2.4,
    camDist: 20.0, camHeight: 5.0,
  },
  umbaran_fighter: {
    name: 'Umbaran Starfighter',
    cruiseMin: 22, cruiseSpan: 168, boostSpeed: 298, agility: 1.72, rollSpeed: 4.25,
    maxShields: 112, shieldRegen: 16, maxHull: 105,
    fireCD: 0.072, heatPerShot: 0.034, laserColor: 0x5cf4ff, laserDmg: 12.2, missileCD: 2.8,
    camDist: 13.0, camHeight: 3.2,
  },
  naboo_cruiser: {
    name: 'Naboo J-Type Diplomatic Cruiser',
    cruiseMin: 20, cruiseSpan: 158, boostSpeed: 288, agility: 1.18, rollSpeed: 3.1,
    maxShields: 210, shieldRegen: 25, maxHull: 185,
    fireCD: 0.095, heatPerShot: 0.038, laserColor: 0x48ff7a, laserDmg: 13.5, missileCD: 3.0,
    camDist: 22.0, camHeight: 5.4,
  },
  nu_shuttle: {
    name: 'Nu-Class Republic Attack Shuttle',
    cruiseMin: 15, cruiseSpan: 126, boostSpeed: 235, agility: 1.02, rollSpeed: 2.65,
    maxShields: 185, shieldRegen: 20, maxHull: 220,
    fireCD: 0.098, heatPerShot: 0.040, laserColor: 0x48a8ff, laserDmg: 15.8, missileCD: 2.8,
    camDist: 21.0, camHeight: 5.4,
  },
  moldycrow: {
    name: 'Moldy Crow (HWK-290)',
    cruiseMin: 18, cruiseSpan: 148, boostSpeed: 278, agility: 1.32, rollSpeed: 3.55,
    maxShields: 160, shieldRegen: 20, maxHull: 170,
    fireCD: 0.088, heatPerShot: 0.038, laserColor: 0xff5a38, laserDmg: 14.2, missileCD: 2.6,
    camDist: 19.5, camHeight: 4.8,
  },
  yt2400: {
    name: 'Outrider (YT-2400 Freighter)',
    cruiseMin: 18, cruiseSpan: 146, boostSpeed: 274, agility: 1.24, rollSpeed: 3.3,
    maxShields: 190, shieldRegen: 22, maxHull: 205,
    fireCD: 0.092, heatPerShot: 0.038, laserColor: 0xff3838, laserDmg: 15.4, missileCD: 2.5,
    camDist: 21.0, camHeight: 5.2,
  },
  xj_wing: {
    name: 'T-65XJ3 X-Wing Starfighter',
    cruiseMin: 20, cruiseSpan: 162, boostSpeed: 292, agility: 1.54, rollSpeed: 3.9,
    maxShields: 142, shieldRegen: 21, maxHull: 140,
    fireCD: 0.076, heatPerShot: 0.036, laserColor: 0xff3838, laserDmg: 14.2, missileCD: 2.6,
    camDist: 13.8, camHeight: 3.3,
  },
  clawcraft: {
    name: 'Chiss Nssis-Class Clawcraft',
    cruiseMin: 22, cruiseSpan: 172, boostSpeed: 306, agility: 1.76, rollSpeed: 4.35,
    maxShields: 115, shieldRegen: 17, maxHull: 110,
    fireCD: 0.070, heatPerShot: 0.034, laserColor: 0x38ff5c, laserDmg: 12.6, missileCD: 2.8,
    camDist: 12.4, camHeight: 3.0,
  },
  tie_interceptor_181: {
    name: '181st Imperial TIE Interceptor',
    cruiseMin: 23, cruiseSpan: 176, boostSpeed: 312, agility: 1.82, rollSpeed: 4.5,
    maxShields: 78, shieldRegen: 12, maxHull: 102,
    fireCD: 0.068, heatPerShot: 0.032, laserColor: 0x38ff5c, laserDmg: 12.0, missileCD: 2.5,
    camDist: 12.0, camHeight: 2.9,
  },
  tie_interceptor_royal: {
    name: 'Royal Guard TIE Interceptor',
    cruiseMin: 23, cruiseSpan: 178, boostSpeed: 316, agility: 1.84, rollSpeed: 4.55,
    maxShields: 118, shieldRegen: 17, maxHull: 115,
    fireCD: 0.066, heatPerShot: 0.032, laserColor: 0x38ff5c, laserDmg: 12.5, missileCD: 2.6,
    camDist: 12.2, camHeight: 2.95,
  },
  tie_hunter: {
    name: 'TIE/hu Hunter',
    cruiseMin: 21, cruiseSpan: 166, boostSpeed: 298, agility: 1.66, rollSpeed: 4.15,
    maxShields: 128, shieldRegen: 18, maxHull: 124,
    fireCD: 0.074, heatPerShot: 0.036, laserColor: 0x38ff5c, laserDmg: 13.4, missileCD: 2.4,
    camDist: 12.8, camHeight: 3.1,
  },
  tie_reaper: {
    name: 'TIE/rp Reaper',
    cruiseMin: 16, cruiseSpan: 130, boostSpeed: 242, agility: 1.06, rollSpeed: 2.8,
    maxShields: 180, shieldRegen: 20, maxHull: 210,
    fireCD: 0.095, heatPerShot: 0.040, laserColor: 0x38ff5c, laserDmg: 15.0, missileCD: 2.8,
    camDist: 20.5, camHeight: 5.2,
  },
  assault_gunboat: {
    name: 'Alpha-Class Xg-1 Star Wing',
    cruiseMin: 18, cruiseSpan: 148, boostSpeed: 276, agility: 1.24, rollSpeed: 3.25,
    maxShields: 175, shieldRegen: 20, maxHull: 190,
    fireCD: 0.092, heatPerShot: 0.040, laserColor: 0x38ff5c, laserDmg: 15.2, missileCD: 2.2,
    camDist: 16.0, camHeight: 4.0,
  },
  missile_boat: {
    name: 'Cygnus Missile Boat',
    cruiseMin: 20, cruiseSpan: 164, boostSpeed: 304, agility: 1.38, rollSpeed: 3.6,
    maxShields: 168, shieldRegen: 20, maxHull: 185,
    fireCD: 0.096, heatPerShot: 0.042, laserColor: 0x38ff5c, laserDmg: 13.8, missileCD: 1.85,
    camDist: 16.2, camHeight: 4.1,
  },
  vt49: {
    name: 'VT-49 Decimator',
    cruiseMin: 15, cruiseSpan: 124, boostSpeed: 230, agility: 0.96, rollSpeed: 2.55,
    maxShields: 230, shieldRegen: 23, maxHull: 265,
    fireCD: 0.105, heatPerShot: 0.042, laserColor: 0x38ff5c, laserDmg: 16.8, missileCD: 2.5,
    camDist: 22.5, camHeight: 5.8,
  },
  skipray: {
    name: 'GAT-12 Skipray Blastboat',
    cruiseMin: 17, cruiseSpan: 138, boostSpeed: 260, agility: 1.16, rollSpeed: 3.05,
    maxShields: 195, shieldRegen: 22, maxHull: 215,
    fireCD: 0.094, heatPerShot: 0.040, laserColor: 0x38ff5c, laserDmg: 15.6, missileCD: 2.35,
    camDist: 19.5, camHeight: 4.9,
  },
  punishing_one: {
    name: 'Punishing One (JumpMaster 5000)',
    cruiseMin: 18, cruiseSpan: 148, boostSpeed: 278, agility: 1.34, rollSpeed: 3.55,
    maxShields: 172, shieldRegen: 21, maxHull: 185,
    fireCD: 0.086, heatPerShot: 0.038, laserColor: 0xff4238, laserDmg: 14.5, missileCD: 2.45,
    camDist: 18.8, camHeight: 4.7,
  },
  mist_hunter: {
    name: 'Mist Hunter (G-1A Starfighter)',
    cruiseMin: 18, cruiseSpan: 144, boostSpeed: 268, agility: 1.24, rollSpeed: 3.3,
    maxShields: 175, shieldRegen: 20, maxHull: 195,
    fireCD: 0.090, heatPerShot: 0.040, laserColor: 0x48ff62, laserDmg: 15.0, missileCD: 2.6,
    camDist: 18.2, camHeight: 4.6,
  },
  aurek: {
    name: 'Aurek-Class Tactical Strikefighter',
    cruiseMin: 21, cruiseSpan: 162, boostSpeed: 292, agility: 1.56, rollSpeed: 3.95,
    maxShields: 130, shieldRegen: 18, maxHull: 125,
    fireCD: 0.076, heatPerShot: 0.036, laserColor: 0x48d8ff, laserDmg: 13.0, missileCD: 2.4,
    camDist: 13.4, camHeight: 3.25,
  },
  sith_fighter: {
    name: 'Sith Supremacy Starfighter',
    cruiseMin: 22, cruiseSpan: 168, boostSpeed: 300, agility: 1.72, rollSpeed: 4.3,
    maxShields: 95, shieldRegen: 14, maxHull: 105,
    fireCD: 0.072, heatPerShot: 0.034, laserColor: 0xff3438, laserDmg: 12.2, missileCD: 2.6,
    camDist: 12.6, camHeight: 3.05,
  },
  sith_interceptor: {
    name: 'Mark VI Sith Interceptor',
    cruiseMin: 23, cruiseSpan: 174, boostSpeed: 308, agility: 1.78, rollSpeed: 4.45,
    maxShields: 112, shieldRegen: 16, maxHull: 110,
    fireCD: 0.068, heatPerShot: 0.033, laserColor: 0xff3438, laserDmg: 12.5, missileCD: 2.6,
    camDist: 12.4, camHeight: 3.0,
  },
  sith_bomber: {
    name: 'B28 Extinction Sith Bomber',
    cruiseMin: 16, cruiseSpan: 128, boostSpeed: 242, agility: 1.08, rollSpeed: 2.8,
    maxShields: 160, shieldRegen: 18, maxHull: 190,
    fireCD: 0.096, heatPerShot: 0.042, laserColor: 0xff3438, laserDmg: 14.8, missileCD: 2.15,
    camDist: 16.5, camHeight: 4.2,
  },
  ebon_hawk: {
    name: 'Ebon Hawk (Dynamic Freighter)',
    cruiseMin: 19, cruiseSpan: 152, boostSpeed: 282, agility: 1.32, rollSpeed: 3.45,
    maxShields: 200, shieldRegen: 23, maxHull: 215,
    fireCD: 0.088, heatPerShot: 0.038, laserColor: 0x58e2ff, laserDmg: 15.2, missileCD: 2.5,
    camDist: 20.5, camHeight: 5.1,
  },
  sith_fury: {
    name: 'Fury-Class Imperial Interceptor',
    cruiseMin: 18, cruiseSpan: 148, boostSpeed: 274, agility: 1.24, rollSpeed: 3.25,
    maxShields: 210, shieldRegen: 24, maxHull: 230,
    fireCD: 0.092, heatPerShot: 0.040, laserColor: 0xff3438, laserDmg: 15.8, missileCD: 2.35,
    camDist: 22.0, camHeight: 5.5,
  },
  fo_tie: {
    name: 'First Order TIE/fo Fighter',
    cruiseMin: 21, cruiseSpan: 164, boostSpeed: 294, agility: 1.66, rollSpeed: 4.2,
    maxShields: 88, shieldRegen: 14, maxHull: 105,
    fireCD: 0.074, heatPerShot: 0.035, laserColor: 0x44ff5c, laserDmg: 11.8, missileCD: 2.7,
    camDist: 12.0, camHeight: 2.95,
  },
  fo_tie_sf: {
    name: 'First Order TIE/sf Special Forces',
    cruiseMin: 20, cruiseSpan: 160, boostSpeed: 290, agility: 1.54, rollSpeed: 3.9,
    maxShields: 132, shieldRegen: 18, maxHull: 136,
    fireCD: 0.078, heatPerShot: 0.037, laserColor: 0x44ff5c, laserDmg: 13.6, missileCD: 2.3,
    camDist: 12.8, camHeight: 3.1,
  },
  fo_tie_interceptor: {
    name: 'First Order TIE/ba Interceptor',
    cruiseMin: 23, cruiseSpan: 176, boostSpeed: 312, agility: 1.82, rollSpeed: 4.5,
    maxShields: 108, shieldRegen: 16, maxHull: 112,
    fireCD: 0.068, heatPerShot: 0.033, laserColor: 0xff3c38, laserDmg: 12.4, missileCD: 2.5,
    camDist: 12.2, camHeight: 2.95,
  },
  fo_tie_bomber: {
    name: 'First Order TIE Bomber',
    cruiseMin: 16, cruiseSpan: 126, boostSpeed: 238, agility: 1.06, rollSpeed: 2.8,
    maxShields: 148, shieldRegen: 17, maxHull: 185,
    fireCD: 0.098, heatPerShot: 0.042, laserColor: 0x44ff5c, laserDmg: 14.2, missileCD: 2.1,
    camDist: 15.8, camHeight: 4.0,
  },
  vong_coralskipper: {
    name: 'Yuuzhan Vong Yorik-et Coralskipper',
    cruiseMin: 21, cruiseSpan: 166, boostSpeed: 298, agility: 1.70, rollSpeed: 4.25,
    maxShields: 128, shieldRegen: 22, maxHull: 126,
    fireCD: 0.078, heatPerShot: 0.036, laserColor: 0xff6830, laserDmg: 13.4, missileCD: 2.6,
    camDist: 12.6, camHeight: 3.05,
  },
  vong_gunship: {
    name: 'Yuuzhan Vong Yorik-Vec Gunship',
    cruiseMin: 16, cruiseSpan: 132, boostSpeed: 244, agility: 1.12, rollSpeed: 2.95,
    maxShields: 195, shieldRegen: 24, maxHull: 225,
    fireCD: 0.094, heatPerShot: 0.040, laserColor: 0xff7838, laserDmg: 15.8, missileCD: 2.4,
    camDist: 19.5, camHeight: 4.9,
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

interface BuzzDroidSwarmFx {
  target: LockableTarget;
  timeLeft: number;
  tickAcc: number;
}

interface ForceLightningArcFx {
  core: THREE.Line;
  glow: THREE.Line;
  fromShip: boolean;
  fromPos: THREE.Vector3;
  target: LockableTarget;
  life: number;
  maxLife: number;
  seed: number;
}

/** Total time a latched Buzz-Droid swarm needs to saw through ~60% of the hull (enough window to crush with S-Foils!). */
const BUZZ_DROID_SEC = 8.5;
const BUZZ_DROID_HULL_FRAC = 0.62;
/** Deflector charge above which Buzz Droids burn up on the shields instead of latching. */
const BUZZ_DROID_SHIELD_MIN = 8;

interface LatchedBuzzDroid {
  root: THREE.Group;
  spark: THREE.Mesh;
  sawBlade: THREE.Mesh;
  phase: number;
}

interface FlyingBuzzShell {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
}

let _buzzHoneycombTex: THREE.CanvasTexture | null = null;
function getBuzzHoneycombTexture(): THREE.CanvasTexture {
  if (_buzzHoneycombTex) return _buzzHoneycombTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1b1d20';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#3c4046';
  ctx.lineWidth = 2;
  const r = 10;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);
  for (let row = -1; row < 10; row++) {
    for (let col = -1; col < 10; col++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 === 0 ? 0 : dy * 0.5);
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const px = cx + Math.cos(a) * (r * 0.86);
        const py = cy + Math.sin(a) * (r * 0.86);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }
  _buzzHoneycombTex = new THREE.CanvasTexture(c);
  _buzzHoneycombTex.wrapS = THREE.RepeatWrapping;
  _buzzHoneycombTex.wrapT = THREE.RepeatWrapping;
  _buzzHoneycombTex.colorSpace = THREE.SRGBColorSpace;
  _buzzHoneycombTex.needsUpdate = true;
  return _buzzHoneycombTex;
}

let _shipFxWarmGroup: THREE.Group | null = null;

/**
 * Pre-warm shared starfighter weapon, flare, buzz-droid honeycomb, aura, and seismic charge
 * textures & materials behind the loading screen so first fire / boost / ability press has zero hitch.
 */
export function prewarmShipFx(renderer: THREE.WebGLRenderer, scene?: THREE.Scene): THREE.Object3D[] {
  const fireTex = getShipFireTex();
  const buzzTex = getBuzzHoneycombTexture();
  renderer.initTexture(fireTex);
  renderer.initTexture(buzzTex);
  if (!scene) return [];
  if (!_shipFxWarmGroup) {
    const g = new THREE.Group();
    g.name = 'ShipFxPrewarmHidden';
    g.visible = false;
    g.position.set(0, -9000, 0);
    const flareSp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: fireTex,
        color: 0x9cf8ff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const auraMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.76, 1.0, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0x3ce0ff,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const buzzMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      new THREE.MeshStandardMaterial({
        map: buzzTex,
        color: 0x4a4e54,
        roughness: 0.65,
        metalness: 0.55,
      }),
    );
    const arcLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]),
      new THREE.LineBasicMaterial({
        color: 0xd6f4ff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
      }),
    );
    g.add(flareSp, auraMesh, buzzMesh, arcLine);
    scene.add(g);
    _shipFxWarmGroup = g;
  }
  return [_shipFxWarmGroup];
}

/**
 * Movie-authentic Episode III Pistoeka Sabotage (Buzz) Droid 3D mesh:
 * - Twin open yellow-ochre (#d8c058) & gunmetal-rimmed hemispherical clamshell halves with dark honeycomb interior
 * - Central weathered silver-steel body, vertical stack of THREE blazing orange-amber glowing photoreceptor eyes
 *   (small top #ff8818, large center #ff5c0c, small bottom #ff8818), dark dome cap, and tall dorsal antenna spike
 * - 6 spindly articulated gunmetal spider legs, spinning circular buzz-saw blade, plasma drill, grapple claw & sparks
 */
function buildEpisode3BuzzDroidMesh(size: number, sparkHex: number): { root: THREE.Group; spark: THREE.Mesh; sawBlade: THREE.Mesh } {
  const root = new THREE.Group();
  const shellMat = new THREE.MeshStandardMaterial({ color: 0xd8c058, roughness: 0.44, metalness: 0.32 });
  const innerMat = new THREE.MeshStandardMaterial({
    map: getBuzzHoneycombTexture(),
    color: 0x4a4e54,
    roughness: 0.82,
    metalness: 0.35,
    side: THREE.BackSide,
  });
  const gunmetalMat = new THREE.MeshStandardMaterial({ color: 0x303640, roughness: 0.42, metalness: 0.78 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x8e98a4, roughness: 0.34, metalness: 0.76 });
  const darkCapMat = new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.48, metalness: 0.65 });

  // Central weathered silver-steel chassis
  const body = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.68, size * 0.74, size * 0.72, 12), steelMat);
  body.position.y = size * 0.96;
  const domeCap = new THREE.Mesh(
    new THREE.SphereGeometry(size * 0.66, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
    darkCapMat,
  );
  domeCap.position.y = size * 1.3;
  // Tall dorsal antenna spike
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.03, size * 0.06, size * 1.15, 6), gunmetalMat);
  antenna.position.set(-size * 0.14, size * 2.15, -size * 0.18);
  antenna.rotation.z = 0.12;
  root.add(body, domeCap, antenna);

  // Vertical stack of THREE blazing orange-amber glowing photoreceptor eyes on front (+Z)
  const eyeTop = new THREE.Mesh(new THREE.SphereGeometry(size * 0.13, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff8818 }));
  eyeTop.position.set(0, size * 1.24, size * 0.68);
  const eyeMid = new THREE.Mesh(new THREE.SphereGeometry(size * 0.24, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff5c0c }));
  eyeMid.position.set(0, size * 0.96, size * 0.74);
  const eyeBot = new THREE.Mesh(new THREE.SphereGeometry(size * 0.13, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff8818 }));
  eyeBot.position.set(0, size * 0.68, size * 0.68);
  root.add(eyeTop, eyeMid, eyeBot);

  // Twin open yellow-ochre hemispherical clamshell halves with gunmetal rim & honeycomb interior on twin struts
  const shellGeo = new THREE.SphereGeometry(size * 1.05, 12, 8, 0, Math.PI, 0, Math.PI);
  const rimGeo = new THREE.TorusGeometry(size * 1.05, size * 0.08, 6, 16);
  const strutGeo = new THREE.CylinderGeometry(size * 0.07, size * 0.07, size * 0.72, 6);
  for (const side of [-1, 1]) {
    const shellPivot = new THREE.Group();
    shellPivot.position.set(side * size * 0.56, size * 1.04, 0);
    shellPivot.rotation.set(0.18, side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, side * -0.58);

    const outer = new THREE.Mesh(shellGeo, shellMat);
    const inner = new THREE.Mesh(shellGeo, innerMat);
    inner.scale.setScalar(0.97);
    const rim = new THREE.Mesh(rimGeo, gunmetalMat);
    const strut = new THREE.Mesh(strutGeo, gunmetalMat);
    strut.position.set(0, -size * 0.2, -size * 0.22);
    strut.rotation.x = 0.55;
    shellPivot.add(outer, inner, rim, strut);
    root.add(shellPivot);
  }

  // 6 spindly articulated two-segment gunmetal spider legs gripping the wing plating
  const upperLegGeo = new THREE.CylinderGeometry(size * 0.075, size * 0.055, size * 0.85, 5);
  const lowerLegGeo = new THREE.CylinderGeometry(size * 0.055, size * 0.03, size * 0.95, 5);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.32;
    const legG = new THREE.Group();
    legG.position.set(Math.cos(a) * size * 0.62, size * 0.74, Math.sin(a) * size * 0.62);
    legG.rotation.y = -a + Math.PI * 0.5;
    const uLeg = new THREE.Mesh(upperLegGeo, gunmetalMat);
    uLeg.position.set(0, 0.08 * size, size * 0.36);
    uLeg.rotation.x = 1.12;
    const lLeg = new THREE.Mesh(lowerLegGeo, gunmetalMat);
    lLeg.position.set(0, -size * 0.36, size * 0.78);
    lLeg.rotation.x = -0.22;
    legG.add(uLeg, lLeg);
    root.add(legG);
  }

  // Spinning circular buzz-saw blade, plasma drill & central grapple claw facing forward-down into the wing!
  const sawArm = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.055, size * 0.055, size * 0.95, 6), gunmetalMat);
  sawArm.position.set(size * 0.34, size * 0.48, size * 0.78);
  sawArm.rotation.x = 0.92;
  const sawBlade = new THREE.Mesh(
    new THREE.CylinderGeometry(size * 0.44, size * 0.44, size * 0.055, 14).rotateZ(Math.PI * 0.5),
    steelMat,
  );
  sawBlade.position.set(size * 0.36, size * 0.16, size * 1.08);
  const drill = new THREE.Mesh(new THREE.ConeGeometry(size * 0.14, size * 0.66, 8).rotateX(Math.PI * 0.72), gunmetalMat);
  drill.position.set(-size * 0.34, size * 0.36, size * 0.96);
  const claw = new THREE.Mesh(new THREE.TorusGeometry(size * 0.22, size * 0.05, 6, 10, Math.PI * 1.4), gunmetalMat);
  claw.position.set(0, size * 0.28, size * 0.95);
  claw.rotation.x = Math.PI * 0.4;
  root.add(sawArm, sawBlade, drill, claw);

  // Blazing orange/cyan cutting spark core right where the buzz-saw meets the wing
  const spark = new THREE.Mesh(
    new THREE.SphereGeometry(size * 0.48, 7, 5),
    new THREE.MeshBasicMaterial({
      color: sparkHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  spark.position.set(size * 0.36, size * 0.14, size * 1.12);
  root.add(spark);

  return { root, spark, sawBlade };
}

interface CompositeBeamFx {
  root: THREE.Group;
  mainOuter: THREE.Mesh;
  mainCore: THREE.Mesh;
  feeders: THREE.Mesh[];
  focalGlow: THREE.Sprite;
  impactGlow: THREE.Sprite;
  outerMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
}

export class Ship {
  readonly variant: ShipVariant;
  readonly spec: ShipSpec;
  readonly abilities: ShipAbilityLoadout;
  readonly usesTargetLock: boolean;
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
  get hasSfoils(): boolean { return this.foilPivots.length > 0; }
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
  /** Firespray paint scheme (Boba green/red/yellow or Jango blue/silver). */
  livery: FiresprayLivery = 'boba';
  // T-47 Snowspeeder articulated airbrakes & trailing-edge steering flaps
  /** Vulture Droid walking-mode stance rig (wing pods pivot down into legs while landed / parked). */
  private vultureStance: VultureStanceRig | null = null;
  private vultureStanceK = 1;
  private airbrakeL: THREE.Object3D | null = null;
  private airbrakeR: THREE.Object3D | null = null;
  private ventralBrakeL: THREE.Object3D | null = null;
  private ventralBrakeR: THREE.Object3D | null = null;
  private steerFlapL: THREE.Object3D | null = null;
  private steerFlapR: THREE.Object3D | null = null;
  private airbrakeVis = 0;
  private flapPitchVis = 0;
  private flapYawVis = 0;
  private flapRollVis = 0;
  private speedAccel = 0;
  // Buzz-Droid Discord swarm currently latched onto this hull
  private buzzLatchT = 0;
  private buzzTickAcc = 0;
  private buzzShedT = 0;
  private buzzRollAcc = 0;
  private buzzFoilAtLatch = 0;
  private buzzDroids: LatchedBuzzDroid[] = [];
  private cockpitBuzzDroids: LatchedBuzzDroid[] = [];
  private buzzDebris: FlyingBuzzShell[] = [];
  private buzzAnchors: { p: THREE.Vector3; n: THREE.Vector3 }[] | null = null;
  /** True while the automated AT-AT tow-cable run is flying this Snowspeeder. */
  towing = false;
  /** Signed bank command of the tow-cable autopilot (drives the steering flaps). */
  towBank = 0;
  /** Walker the tow-run camera keeps in frame next to the speeder. */
  readonly towFocus = new THREE.Vector3();
  private towCamOn = false;
  private towCamOutT = 0;
  private readonly towCamOff = new THREE.Vector3();
  private readonly towCamLook = new THREE.Vector3();
  private contrailAcc = 0;
  private dmgSmokeAcc = 0;
  private dmgSparkAcc = 0;
  private dmgShudderCD = 0;
  private damagedEngineIdx = -1;
  private damageFireSprite: THREE.Sprite;
  private damageFireMat: THREE.SpriteMaterial;
  public cockpitRoot: THREE.Group | null = null;
  private cockpitRequested = false;
  private cockpitLoadPromise: Promise<THREE.Group | null> | null = null;
  private cockpitSwayX = 0;
  private cockpitSwayY = 0;
  private cockpitMuzzleFlashT = 0;
  private astromechDome: THREE.Object3D | null = null;
  private astromechChirpCD = 12 + Math.random() * 14;
  private camLookMode: 'normal' | 'rear' | 'top' = 'normal';
  private freeOrbitActive = false;
  /** Short post-spawn window (s) during which camera / view / S-foil toggles are ignored so menu inputs never leak into flight. */
  spawnInputGraceT = 0.3;
  private freeOrbitYaw = 0.62;
  private freeOrbitPitch = 0.24;
  private freeOrbitDistMult = 1.15;
  private gearNode: THREE.Object3D | null = null;
  private seismicCharges: SeismicChargeFx[] = [];
  private buzzSwarms: BuzzDroidSwarmFx[] = [];
  private lightningArcs: ForceLightningArcFx[] = [];
  private lightningCoreMat: THREE.LineBasicMaterial | null = null;
  private lightningGlowMat: THREE.LineBasicMaterial | null = null;
  private compositeBeamFx: CompositeBeamFx | null = null;
  private compBeamDmgAcc = 0;
  private auraRing: THREE.Mesh | null = null;
  private auraRingMat: THREE.MeshBasicMaterial | null = null;
  private salvoLeft = 0;
  private salvoTimer = 0;
  private salvoSide = 1;
  private salvoTarget: LockableTarget | null = null;
  slot1CD = 0;
  slot2CD = 0;
  slot3CD = 0;
  slot1ActiveT = 0;
  slot2ActiveT = 0;
  slot3ActiveT = 0;
  private slot1Queued = false;
  private slot2Queued = false;
  private slot3Queued = false;
  private pendingPadR1T = 0;
  fireLinkMode: 1 | 2 | 4 = 1;
  private cloakUnshimmerT = 0;
  private tailMuzzleFlashes: THREE.Group[] = [];
  private tailFlashT: number[] = [];
  private tailOffsets: THREE.Vector3[] = [];
  private tailTurretYawNode: THREE.Object3D | null = null;
  private tailTurretPitchNode: THREE.Object3D | null = null;
  private tailMuzzleNodes: THREE.Object3D[] = [];
  private tailAimYaw = 0;
  private tailAimPitch = 0.04;
  private tailAimHoldT = 0;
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
  private sinceLastShotT = 99;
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
  engagedTarget: LockableTarget | null = null;
  private engagedFireHoldT = 0;
  private engagedSwitchCand: LockableTarget | null = null;
  private engagedSwitchDwellT = 0;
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
  inputOverride?: InputLike;
  boltTeam: Team = 'player';
  isSecondaryPlayer = false;
  private lastHit = -99;
  private home = { x: 0, z: 0, yaw: 0 };

  protected get inp(): InputLike {
    return this.inputOverride ?? this.game.input;
  }

  constructor(private game: Game, x: number, z: number, yaw: number, variant: ShipVariant = 'starfighter') {
    this.variant = variant;
    this.spec = SHIP_SPECS[variant];
    this.abilities = getShipAbilityLoadout(variant);
    this.usesTargetLock = shipUsesTargetLock(variant);
    this.home = { x, z, yaw };

    const fotgBuilt = buildFotgFighterMesh(variant);
    const built =
      fotgBuilt ?? (
        variant === 'awing' || variant === 'vwing' || variant === 'n1' || variant === 'ewing' || variant === 'cloud_car' || variant === 'snowspeeder' || variant === 'v19' || variant === 'delta7' || variant === 'delta7b' || variant === 'eta2_anakin' || variant === 'eta2_obiwan' || variant === 'eta2_ahsoka' || variant === 'eta2_mace' || variant === 'eta2_mustafar' || variant === 'eta2_utapau' || variant === 'eta2_yoda' ? buildAWingMesh() :
        variant === 'tie_fighter' || variant === 'tie_interceptor' || variant === 'tie_phantom' || variant === 'vulture' || variant === 'vulture_tpm' || variant === 'tridroid' ? buildTieInterceptorMesh({ eliteStripe: false }) :
        variant === 'ywing' || variant === 'uwing' || variant === 'bwing' || variant === 'yt1300' || variant === 'ravenclaw' || variant === 'firespray' || variant === 'laat' ? buildYWingMesh() :
        variant === 'tie_bomber' || variant === 'lambda' ? buildTieBomberMesh() :
        variant === 'arc170' ? buildArc170Mesh() :
        buildXWingMesh()
      );

    this.model = built.model;
    this.gearNode = this.model.getObjectByName('gear') ?? null;
    if (variant === 'snowspeeder') {
      this.airbrakeL = this.model.getObjectByName('SnowspeederAirbrakeL') ?? null;
      this.airbrakeR = this.model.getObjectByName('SnowspeederAirbrakeR') ?? null;
      this.ventralBrakeL = this.model.getObjectByName('SnowspeederVentralL') ?? null;
      this.ventralBrakeR = this.model.getObjectByName('SnowspeederVentralR') ?? null;
      this.steerFlapL = this.model.getObjectByName('SnowspeederFlapL') ?? null;
      this.steerFlapR = this.model.getObjectByName('SnowspeederFlapR') ?? null;
    }
    // True 1:1 Star Wars canon scale (baked in buildFotgFighterMesh, identical in hangar and in flight)
    this.model.scale.setScalar(1.0);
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
    this.astromechDome = built.astromechDome ?? null;
    this.muzzleFlashT = new Array(this.muzzleFlashes.length).fill(0);
    this.gearHeight = built.gearHeight;
    if ((variant === 'vulture' || variant === 'vulture_tpm') && fotgBuilt && this.model.children[0]) {
      this.vultureStance = attachVultureWalkerStance(this.model, this.model.children[0], this.gearHeight);
      this.vultureStance?.setStance(1, 0);
    }
    this.baseGlowHex = built.baseGlowHex;
    this.boostGlowHex = built.boostGlowHex;
    this.plumeOuterHex = built.plumeOuterHex;
    this.plumeCoreHex = built.plumeCoreHex;

    // Automatic defensive gunner turrets:
    // - ARC-170: twin rear-facing tail laser gunner
    // - Y-Wing: twin dorsal rotating SW-4 ion cannon turret (electric cyan-blue ion bolts)
    // - Lambda Shuttle: twin rear-facing stern laser cannon turret (Imperial green bolts)
    // - LAAT/i Gunship: twin wingtip green composite-beam bubble ball-turrets (360-deg auto-tracking)
    if (this.variant === 'arc170' || this.variant === 'ywing' || this.variant === 'lambda' || this.variant === 'cis_shuttle' || this.variant === 'laat') {
      const isYWing = this.variant === 'ywing';
      const isLambda = this.variant === 'lambda';
      const isCisShuttle = this.variant === 'cis_shuttle';
      const isLaat = this.variant === 'laat';
      const cs = fotgBuilt ? (CANON_SHIP_GLB_SCALE[this.variant] ?? 1.0) : 1.0;
      const tailX = (isLaat ? 9.11 : isYWing ? (fotgBuilt ? 0.09 : 0.115) : isCisShuttle ? 0.24 : isLambda ? (fotgBuilt ? 0.21 : 0.16) : (fotgBuilt ? 0.20 : 0.125)) * cs;
      const tailY = (isLaat ? -1.38 : isYWing ? (fotgBuilt ? 1.11 : 0.83) : isCisShuttle ? -1.45 : isLambda ? (fotgBuilt ? 1.74 : 0.35) : (fotgBuilt ? 0.16 : 0.11)) * cs;
      const tailZ = (isLaat ? -2.53 : isYWing ? (fotgBuilt ? 3.55 : 1.56) : isCisShuttle ? -8.95 : isLambda ? (fotgBuilt ? -8.55 : -2.30) : (fotgBuilt ? -7.08 : -6.04)) * cs;
      const turretColor = isLaat ? 0x48ff70 : isYWing ? 0x4ce0ff : this.spec.laserColor;
      const tailFlashGeo = new THREE.SphereGeometry(isLaat ? 0.42 : isYWing ? 0.24 : 0.28, 8, 6);
      const tailFlashMat = new THREE.MeshBasicMaterial({
        color: turretColor,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const turretYawName = this.variant === 'arc170' ? 'Arc170TailYaw' : this.variant === 'lambda' ? 'LambdaTailYaw' : '';
      const turretPitchName = this.variant === 'arc170' ? 'Arc170TailPitch' : this.variant === 'lambda' ? 'LambdaTailPitch' : '';
      const turretMuzLName = this.variant === 'arc170' ? 'Arc170TailMuzzleL' : this.variant === 'lambda' ? 'LambdaTailMuzzleL' : '';
      const turretMuzRName = this.variant === 'arc170' ? 'Arc170TailMuzzleR' : this.variant === 'lambda' ? 'LambdaTailMuzzleR' : '';
      const arcYawNode = turretYawName ? this.model.getObjectByName(turretYawName) : null;
      const arcPitchNode = turretPitchName ? this.model.getObjectByName(turretPitchName) : null;
      const arcMuzL = turretMuzLName ? this.model.getObjectByName(turretMuzLName) : null;
      const arcMuzR = turretMuzRName ? this.model.getObjectByName(turretMuzRName) : null;
      if (arcYawNode && arcPitchNode) {
        this.tailTurretYawNode = arcYawNode;
        this.tailTurretPitchNode = arcPitchNode;
        arcYawNode.rotation.y = 0;
        arcPitchNode.rotation.x = 0.04;
        if (arcMuzL && arcMuzR) {
          this.tailMuzzleNodes = [arcMuzL, arcMuzR];
        }
      }

      for (let bi = 0; bi < 2; bi++) {
        const s = bi === 0 ? -1 : 1;
        const fg = new THREE.Group();
        fg.add(new THREE.Mesh(tailFlashGeo, tailFlashMat));
        fg.visible = false;
        if (this.tailMuzzleNodes[bi]) {
          this.tailMuzzleNodes[bi].add(fg);
        } else {
          fg.position.set(s * tailX, tailY, tailZ);
          this.model.add(fg);
        }
        this.tailMuzzleFlashes.push(fg);
        this.tailFlashT.push(0);
        this.tailOffsets.push(new THREE.Vector3(s * tailX, tailY, tailZ));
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
    // Pre-mount 3D cockpit GLB on desktop so switching cameras to Cockpit view never hitches
    if (!game.input.isMobile) {
      void this.preloadCockpit();
    }
  }

  /** Preload and mount this starfighter's 3D interior cockpit GLB ahead of time (behind loading screens). */
  public preloadCockpit(): Promise<THREE.Group | null> {
    if (this.cockpitRoot) return Promise.resolve(this.cockpitRoot);
    if (this.cockpitLoadPromise) return this.cockpitLoadPromise;
    this.cockpitRequested = true;
    this.cockpitLoadPromise = loadFotgCockpit(this.variant)
      .then((grp) => {
        if (!grp) return null;
        if (!this.cockpitRoot) {
          this.cockpitRoot = grp;
          const vrActive = !this.isSecondaryPlayer && !!this.game.vr?.isActive();
          const curCamMode = this.isSecondaryPlayer ? this.game.p2CamMode : this.game.shipCamMode;
          this.cockpitRoot.visible =
            this.occupied &&
            (vrActive || curCamMode === 'cockpit') &&
            this.state !== 'landed' &&
            this.state !== 'destroyed';
          this.game.scene.add(this.cockpitRoot);
        }
        return this.cockpitRoot;
      })
      .catch(() => null);
    return this.cockpitLoadPromise;
  }

  resetHome() {
    const g = this.game.phys.ground(this.home.x, this.home.z, 500, _g);
    this.pos.set(this.home.x, g.h + this.gearHeight, this.home.z);
    this.q.setFromAxisAngle(UP, this.home.yaw);
    this.state = 'landed'; this.speed = 0; this.speedAccel = 0; this.airbrakeVis = 0; this.throttle = 0.4;
    this.hull = this.spec.maxHull; this.shields = this.spec.maxShields; this.heat = 0; this.overheated = false; this.sinceLastShotT = 99; this.boost = 100;
    this.boosting = false; this.boostVis = 0; this.thrustVis = 0; this.throttleInput = 0; this.muzzleFlashT.fill(0);
    this.resetAbilities();
    this.engagedTarget = null;
    this.engagedFireHoldT = 0;
    this.engagedSwitchCand = null;
    this.engagedSwitchDwellT = 0;
    this.tailCD = 0.45; this.tailBurstLeft = 0; this.tailFollowLevel = 0; this.tailFlashT.fill(0);
    this.damagedEngineIdx = -1; this.dmgSmokeAcc = 0; this.dmgSparkAcc = 0; this.damageFireSprite.visible = false;
    this.sfoilTarget = 0; this.sfoilOpen = 0;
    this.rollSmoothed = 0;
    this.spawnInputGraceT = 0.3;
    this.applyFoils();
    if (this.engineSoundOn) { this.game.audio.shipEngine(false, 0, false); this.engineSoundOn = false; }
    if (this.cockpitRoot) this.cockpitRoot.visible = false;
    this.model.visible = true;
    this.group.visible = true;
    this.sync();
  }

  /** Relocate this ship landed at (x, z, yaw) - used by the Debug Spawner & Missions. */
  placeLanded(x: number, z: number, yaw: number, fromY = 500) {
    const g = this.game.phys.ground(x, z, fromY, _g);
    this.occupied = false;
    this.state = 'landed'; this.speed = 0; this.speedAccel = 0; this.airbrakeVis = 0; this.throttle = 0.4;
    this.hull = this.spec.maxHull; this.shields = this.spec.maxShields; this.heat = 0; this.overheated = false; this.sinceLastShotT = 99; this.boost = 100;
    this.boosting = false; this.boostVis = 0; this.thrustVis = 0; this.throttleInput = 0; this.muzzleFlashT.fill(0);
    this.resetAbilities();
    this.engagedTarget = null;
    this.engagedFireHoldT = 0;
    this.engagedSwitchCand = null;
    this.engagedSwitchDwellT = 0;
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

  /** Relocate this ship cleanly landed on a 3D spherical body (Tython or Moon Ashla) along unit `dir` & tangent `yaw`. */
  placeLandedOnSphere(body: SphericalBody, dir: THREE.Vector3, yaw: number) {
    this.occupied = false;
    this.state = 'landed'; this.speed = 0; this.speedAccel = 0; this.airbrakeVis = 0; this.throttle = 0.4;
    this.hull = this.spec.maxHull; this.shields = this.spec.maxShields; this.heat = 0; this.overheated = false; this.sinceLastShotT = 99; this.boost = 100;
    this.boosting = false; this.boostVis = 0; this.thrustVis = 0; this.throttleInput = 0; this.muzzleFlashT.fill(0);
    this.resetAbilities();
    this.engagedTarget = null;
    this.engagedFireHoldT = 0;
    this.engagedSwitchCand = null;
    this.engagedSwitchDwellT = 0;
    this.tailCD = 0.45; this.tailBurstLeft = 0; this.tailFollowLevel = 0; this.tailFlashT.fill(0);
    this.damagedEngineIdx = -1; this.dmgSmokeAcc = 0; this.dmgSparkAcc = 0; this.damageFireSprite.visible = false;
    this.sfoilTarget = 0; this.sfoilOpen = 0;
    this.rollSmoothed = 0;
    this.applyFoils();
    const sUp = _v.copy(dir).normalize();
    walkablePos(body, sUp, this.gearHeight, this.pos);
    const east = new THREE.Vector3();
    const north = new THREE.Vector3();
    surfaceBasis(sUp, east, north);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    _v2.set(
      -north.x * cy + east.x * sy,
      -north.y * cy + east.y * sy,
      -north.z * cy + east.z * sy,
    ).normalize();
    quatFromUpForward(sUp, _v2, this.q);
    this.group.visible = true;
    this.sync();
  }

  /** Place this ship directly in flight (e.g. launching into the Orbital Space Battle). */
  placeFlying(x: number, y: number, z: number, yaw: number, speed = 72) {
    this.state = 'flying';
    this.stateT = 5;
    this.speed = speed;
    this.speedAccel = 0;
    this.airbrakeVis = 0;
    this.throttle = 0.58;
    this.hull = this.spec.maxHull;
    this.shields = this.spec.maxShields;
    this.heat = 0;
    this.overheated = false;
    this.sinceLastShotT = 99;
    this.boost = 100;
    this.boosting = false;
    this.resetAbilities();
    this.engagedTarget = null;
    this.engagedFireHoldT = 0;
    this.engagedSwitchCand = null;
    this.engagedSwitchDwellT = 0;
    this.damagedEngineIdx = -1;
    this.dmgSmokeAcc = 0;
    this.dmgSparkAcc = 0;
    this.damageFireSprite.visible = false;
    this.sfoilTarget = 1; this.sfoilOpen = 1;
    this.tailCD = 0.45; this.tailBurstLeft = 0; this.tailFollowLevel = 0; this.tailFlashT.fill(0);
    this.applyFoils();
    this.stick.set(0, 0);
    this.rollSmoothed = 0;
    this.freeOrbitActive = false;
    this.camLookMode = 'normal';
    this.spawnInputGraceT = 0.65;
    this.pos.set(x, y, z);
    this.q.setFromAxisAngle(UP, yaw);
    this.group.visible = true;
    this.sync();
  }

  /** Fold attack S-foils closed while inside the 1s hyperspace tunnel so they lock open on exit. */
  onHyperspaceEnter() {
    if (this.foilPivots.length > 0 && this.variant !== 'lambda' && this.variant !== 'v19' && this.variant !== 'vwing') {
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
  get altitude() {
    if (this.game.isInSphericalMode()) {
      const dom = resolveDominantSphericalBody(this.pos, this.game.activeSphericalBodies);
      return dom ? Math.max(0, dom.alt) : 0;
    }
    return this.pos.y - this.game.phys.floorAt(this.pos.x, this.pos.z, this.pos.y + 4);
  }

  private resetAbilities() {
    this.slot1CD = 0;
    this.slot2CD = 0;
    this.slot3CD = 0;
    this.slot1ActiveT = 0;
    this.slot2ActiveT = 0;
    this.slot3ActiveT = 0;
    this.slot1Queued = false;
    this.slot2Queued = false;
    this.slot3Queued = false;
    this.pendingPadR1T = 0;
    this.fireLinkMode = 1;
    this.cloakUnshimmerT = 0;
    this.salvoLeft = 0;
    this.salvoTimer = 0;
    this.salvoTarget = null;
    this.compBeamDmgAcc = 0;
    if (this.compositeBeamFx) {
      this.compositeBeamFx.root.visible = false;
      this.compositeBeamFx.impactGlow.visible = false;
    }
    if (this.auraRing) this.auraRing.visible = false;
    this.towing = false;
    this.towCamOn = false;
    this.clearBuzzDroids();
  }

  /** Repaint a Firespray between Boba's (Galactic Civil War) and Jango's (Clone Wars) Slave I. */
  setLivery(livery: FiresprayLivery): void {
    if (this.variant !== 'firespray') return;
    this.livery = livery;
    applyFiresprayLivery(this.model, livery);
  }

  /** Controller rumble routed to whichever pilot flies this ship. */
  rumble(durationMs: number, weak = 0.35, strong = 0.35): void {
    if (this.occupied) this.inp.rumble(durationMs, weak, strong);
  }

  /** Remaining Buzz-Droid sabotage time (0 when the hull is clean). */
  get buzzDroidTimeLeft(): number {
    return this.buzzLatchT;
  }

  /** True for Episode III / Clone Wars Eta-2 Actis Jedi Interceptors (4 S-foil radiator wings crush buzz droids). */
  get isEta2Interceptor(): boolean {
    return (
      this.variant === 'eta2_anakin' ||
      this.variant === 'eta2_obiwan' ||
      this.variant === 'eta2_ahsoka' ||
      this.variant === 'eta2_mace' ||
      this.variant === 'eta2_mustafar' ||
      this.variant === 'eta2_utapau'
    );
  }

  /**
   * Resolve a Buzz-Droid Discord Missile impact on this ship.
   * Charged deflectors burn the droids up; Eta-2 Actis interceptors have minimal deflectors so buzz droids
   * latch onto the wings unless shields are actively surging, letting the pilot crush them with S-Foils!
   */
  receiveBuzzDroids(): 'repelled' | 'latched' {
    const shieldMin = this.isEta2Interceptor ? this.spec.maxShields * 0.72 : BUZZ_DROID_SHIELD_MIN;
    if (this.shields > shieldMin && !this.isAbilityActive('shield_surge')) {
      this.shields = Math.max(0, this.shields - this.spec.maxShields * 0.28);
      this.lastHit = this.game.time;
      this.triggerAuraRing(0x52dcff);
      this.game.fx.burst(this.pos, 0x6ae4ff, 30, 20, { life: 0.4, gravity: 0 });
      this.game.fx.burst(this.pos, 0xffc648, 14, 16, { life: 0.36, gravity: 0 });
      if (this.occupied) {
        if (!this.isSecondaryPlayer) this.game.hud.flare('#52dcff', 0.34, 0.5, 0.5, 0.34);
        this.inp.rumble(160, 0.4, 0.5);
        this.game.audio.shieldHit();
      }
      return 'repelled';
    }
    this.clearBuzzDroids();
    this.buzzLatchT = BUZZ_DROID_SEC;
    this.buzzTickAcc = 0;
    this.buzzFoilAtLatch = this.sfoilTarget;
    this.mountBuzzDroids();
    this.game.fx.burst(this.pos, 0xffc648, 26, 14, { life: 0.42, gravity: 0 });
    this.game.fx.burst(this.pos, 0x58e8ff, 18, 12, { life: 0.36, gravity: 0 });
    if (this.occupied) this.inp.rumble(260, 0.6, 0.8);
    this.game.audio.buzzDroidLatch();
    return 'latched';
  }

  /** Sample real hull surface points (once per ship) so droids sit on the plating instead of floating around it. */
  private getBuzzAnchors(): { p: THREE.Vector3; n: THREE.Vector3 }[] {
    if (this.buzzAnchors) return this.buzzAnchors;
    const meshes: THREE.Mesh[] = [];
    this.group.updateMatrixWorld(true);
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.visible || Array.isArray(m.material)) return;
      if (m.material.transparent || m.material.blending === THREE.AdditiveBlending) return;
      meshes.push(m);
    });
    const r = CANON_SHIP_HIT_RADIUS[this.variant] ?? 6.2;
    // On Eta-2 Actis, place 3 Buzz Droids directly on the upper forward wings & wingtip S-foil zone!
    const spots: [number, number, number, number][] = this.isEta2Interceptor
      ? [
          [0.34, 0.24, 1, 0.05],
          [-0.38, 0.16, 1, -0.05],
          [-0.24, 0.44, 1, 0.0],
        ]
      : [
          [0.10, 0.12, 1, 0.1], [-0.16, -0.20, 1, -0.2], [0.34, -0.14, 1, 0.3], [-0.36, 0.02, 1, -0.3],
          [0.05, 0.42, 1, 0],
        ];
    const ray = new THREE.Raycaster();
    const out: { p: THREE.Vector3; n: THREE.Vector3 }[] = [];
    for (const [fx, fz, side, lean] of spots) {
      const origin = new THREE.Vector3(fx * r, side * r * 2.4, fz * r);
      const dir = new THREE.Vector3(-lean * 0.2, -side, 0).normalize();
      ray.set(this.model.localToWorld(origin.clone()), dir.clone().transformDirection(this.model.matrixWorld));
      ray.far = r * 4.8;
      const hit = ray.intersectObjects(meshes, false)[0];
      if (hit) {
        const n = hit.face
          ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
          : dir.clone().negate().transformDirection(this.model.matrixWorld);
        n.applyQuaternion(_q.copy(this.q).invert());
        if (n.y * side < 0) n.negate();
        out.push({ p: this.model.worldToLocal(hit.point.clone()), n });
      } else {
        out.push({ p: new THREE.Vector3(fx * r * 0.4, side * r * 0.16, fz * r * 0.8), n: new THREE.Vector3(0, side, 0) });
      }
    }
    this.buzzAnchors = out;
    return out;
  }

  private mountBuzzDroids(): void {
    const anchors = this.getBuzzAnchors();
    if (this.buzzDroids.length === 0) {
      const size = this.isEta2Interceptor ? 0.29 : clamp((CANON_SHIP_HIT_RADIUS[this.variant] ?? 6.2) * 0.048, 0.20, 0.42);
      for (let i = 0; i < anchors.length; i++) {
        const built = buildEpisode3BuzzDroidMesh(size, i % 2 === 0 ? 0xff9c38 : 0xffcc58);
        this.model.add(built.root);
        this.buzzDroids.push({ root: built.root, spark: built.spark, sawBlade: built.sawBlade, phase: Math.random() * 10 });
      }
    }
    for (let i = 0; i < this.buzzDroids.length; i++) {
      const d = this.buzzDroids[i];
      d.root.position.copy(anchors[i].p);
      d.root.quaternion.setFromUnitVectors(UP, anchors[i].n);
      d.root.visible = true;
    }

    // Mount 2 visible Buzz Droids directly outside the 1st-person cockpit canopy glass on forward wings!
    if (this.cockpitRoot && this.cockpitBuzzDroids.length === 0) {
      const cockpitSpots: [number, number, number, number][] = this.isEta2Interceptor
        ? [
            [-0.74, -0.30, 1.48, 0.42],
            [0.86, -0.34, 1.88, -0.52],
          ]
        : [
            [-0.82, -0.38, 1.95, 0.35],
          ];
      for (let i = 0; i < cockpitSpots.length; i++) {
        const [cx, cy, cz, yaw] = cockpitSpots[i];
        const built = buildEpisode3BuzzDroidMesh(0.24, 0xff9834);
        built.root.position.set(cx, cy, cz);
        built.root.rotation.set(0.18, Math.PI + yaw, 0);
        this.cockpitRoot.add(built.root);
        this.cockpitBuzzDroids.push({ root: built.root, spark: built.spark, sawBlade: built.sawBlade, phase: Math.random() * 10 });
      }
    }
    for (const cd of this.cockpitBuzzDroids) cd.root.visible = true;
  }

  private clearBuzzDroids(): void {
    this.buzzLatchT = 0;
    this.buzzShedT = 0;
    this.buzzRollAcc = 0;
    for (const d of this.buzzDroids) d.root.visible = false;
    for (const cd of this.cockpitBuzzDroids) cd.root.visible = false;
  }

  /** Spawn spinning flying yellow-ochre clamshell halves blasting off the wings when S-Foils crush buzz droids! */
  private spawnFlyingBuzzClamshells(origin: THREE.Vector3): void {
    const shellGeo = new THREE.SphereGeometry(0.32, 8, 6, 0, Math.PI, 0, Math.PI);
    const shellMat = new THREE.MeshStandardMaterial({ color: 0xd8c058, roughness: 0.42, metalness: 0.32, side: THREE.DoubleSide });
    for (let k = 0; k < 2; k++) {
      const m = new THREE.Mesh(shellGeo, shellMat);
      m.position.copy(origin);
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      this.game.scene.add(m);
      const outDir = new THREE.Vector3((Math.random() - 0.5) * 2, 0.5 + Math.random(), (Math.random() - 0.5) * 2).normalize();
      const vel = this.forward.clone().multiplyScalar(this.speed * 0.45).addScaledVector(outDir, 18 + Math.random() * 14);
      const rotVel = new THREE.Vector3((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18);
      this.buzzDebris.push({ mesh: m, vel, rotVel, life: 1.5 });
    }
  }

  /** Latched swarm: steady hull sawing until S-Foil Boost crush, wing fold, or barrel roll blasts them off! */
  private updateBuzzDroids(h: number, rollRate: number): void {
    // Animate flying yellow clamshell debris even after droids are crushed
    for (let i = this.buzzDebris.length - 1; i >= 0; i--) {
      const db = this.buzzDebris[i];
      db.life -= h;
      if (db.life <= 0) {
        this.game.scene.remove(db.mesh);
        db.mesh.geometry.dispose();
        (db.mesh.material as THREE.Material).dispose();
        this.buzzDebris.splice(i, 1);
      } else {
        db.mesh.position.addScaledVector(db.vel, h);
        db.mesh.rotation.x += db.rotVel.x * h;
        db.mesh.rotation.y += db.rotVel.y * h;
        db.mesh.rotation.z += db.rotVel.z * h;
      }
    }

    if (this.buzzLatchT <= 0) return;
    const step = Math.min(h, this.buzzLatchT);
    this.buzzLatchT -= h;
    this.lastHit = this.game.time; // sabotage keeps the deflectors from recharging

    this.buzzShedT = this.boosting ? this.buzzShedT + h : 0;
    if (Math.abs(this.rollSmoothed) > 0.7) this.buzzRollAcc += Math.abs(rollRate) * h;
    else this.buzzRollAcc = Math.max(0, this.buzzRollAcc - 5 * h);
    const wingsMoved =
      this.foilPivots.length > 0 &&
      Math.abs(this.sfoilTarget - this.buzzFoilAtLatch) > 0.5 &&
      Math.abs(this.sfoilOpen - this.sfoilTarget) < 0.5;
    const boostCrushReady = this.isEta2Interceptor ? this.buzzShedT > 0.14 : this.buzzShedT > 0.22;
    if (boostCrushReady || wingsMoved || this.buzzRollAcc > Math.PI * 2) {
      const crushedByFoils = this.isEta2Interceptor && (boostCrushReady || wingsMoved);
      for (const d of this.buzzDroids) {
        if (!d.root.visible) continue;
        d.root.getWorldPosition(_v);
        this.game.fx.burst(_v, 0xff9828, 14, 18, { life: 0.45, gravity: 0 });
        this.game.fx.burst(_v, 0xffdd78, 8, 14, { life: 0.38, gravity: 0 });
        this.spawnFlyingBuzzClamshells(_v);
      }
      this.clearBuzzDroids();
      this.game.audio.buzzDroidCrush();
      if (this.occupied) {
        this.inp.rumble(210, 0.55, 0.7);
        if (!this.isSecondaryPlayer) this.game.cam.shake(0.24);
      }
      const msg = crushedByFoils ? 'BUZZ DROIDS CRUSHED BY S-FOILS!' : 'BUZZ DROIDS DESTROYED';
      this.game.hud.notice(msg, '#6cf0a8', 2.2, this.isSecondaryPlayer);
      if (this.occupied && !this.isSecondaryPlayer) this.game.hud.toast(msg, '#6cf0a8');
      return;
    }

    this.hull -= (this.spec.maxHull * BUZZ_DROID_HULL_FRAC * step) / BUZZ_DROID_SEC;
    this.buzzTickAcc += h;
    if (this.buzzTickAcc >= 0.34) {
      this.buzzTickAcc -= 0.34;
      const d = this.buzzDroids[Math.floor(Math.random() * this.buzzDroids.length)];
      if (d) {
        d.root.getWorldPosition(_v);
        this.game.fx.burst(_v, 0xff9828, 10, 10, { life: 0.28, gravity: 0 });
        this.game.fx.burst(_v, 0xffe078, 6, 8, { life: 0.22, gravity: 0 });
      }
      this.game.audio.buzzDroidLatch();
      if (this.occupied) {
        this.inp.rumble(70, 0.28, 0.2);
        if (!this.isSecondaryPlayer) this.game.hud.hurt();
      }
    }
    if (this.hull <= 0) {
      this.destroy();
      return;
    }
    if (this.hull / this.spec.maxHull < 0.45 && this.damagedEngineIdx < 0 && this.engines.length > 0) {
      this.damagedEngineIdx = Math.floor(Math.random() * this.engines.length);
    }
    if (this.buzzLatchT <= 0) this.clearBuzzDroids();
  }

  isAbilityActive(id: ShipAbilityId): boolean {
    if (id === 'afterburner') return this.boosting;
    return (
      (this.abilities.slot1.id === id && this.slot1ActiveT > 0) ||
      (this.abilities.slot2.id === id && this.slot2ActiveT > 0) ||
      (this.abilities.slot3.id === id && this.slot3ActiveT > 0)
    );
  }

  /** Number of forward laser cannons mounted on this airframe. */
  get barrelCount(): number {
    const useFoilMuzzles = this.foilPivots.length > 0 && this.foilPivots.length === this.muzzleFlashes.length;
    return Math.max(1, useFoilMuzzles ? this.foilPivots.length : this.muzzleOffsets.length);
  }

  /** Human-readable weapon fire-link mode label (1X, 2X, 4X, or ALL). */
  getFireLinkLabel(): string {
    const count = this.barrelCount;
    if (count < 2 || this.fireLinkMode === 1) return '1X';
    if (this.fireLinkMode === 2) return '2X';
    return count >= 4 ? '4X' : 'ALL';
  }

  /** Cycle weapon fire-link configuration (Single alternating -> Dual linked -> Quad linked). */
  cycleFireLink(): void {
    const count = this.barrelCount;
    if (count < 2) {
      this.fireLinkMode = 1;
      return;
    }
    if (this.fireLinkMode === 1) this.fireLinkMode = 2;
    else if (this.fireLinkMode === 2 && count >= 3) this.fireLinkMode = 4;
    else this.fireLinkMode = 1;
    const lbl = this.getFireLinkLabel();
    this.game.hud.toast(`Weapon Fire-Link: ${lbl}`, '#8ce6ff');
    if (this.occupied) {
      this.inp.rumble(45, 0.14, 0.10);
      (this.game.audio as unknown as { fireLinkSwitch?: () => void }).fireLinkSwitch?.();
    }
  }

  /** Hangar / Support Carrier repair bay tick: restores hull & shields and recharges ability/ordnance cooldowns. */
  repairAndResupply(hullRate: number, shieldRate: number, cdAccel: number, dt: number): void {
    if (this.state === 'destroyed') return;
    this.hull = Math.min(this.spec.maxHull, this.hull + hullRate * dt);
    this.shields = Math.min(this.spec.maxShields, this.shields + shieldRate * dt);
    this.heat = Math.max(0, this.heat - 1.2 * dt);
    this.overheated = false;
    this.boost = Math.min(100, this.boost + 42 * dt);
    this.slot1CD = Math.max(0, this.slot1CD - cdAccel * dt);
    this.slot2CD = Math.max(0, this.slot2CD - cdAccel * dt);
    this.slot3CD = Math.max(0, this.slot3CD - cdAccel * dt);
    this.damagedEngineIdx = -1;
    this.damageFireSprite.visible = false;
  }

  /** True when Stygium Cloak or Electronic Countermeasures is actively hiding this ship from enemy AI tracking. */
  get isRadarHidden(): boolean {
    return this.isAbilityActive('stygium_cloak') || this.isAbilityActive('ecm_jammer');
  }

  private slotMaxCooldown(slotSpec: ShipAbilitySlotSpec): number {
    return slotSpec.cooldownOverride ?? SHIP_ABILITY_DEFS[slotSpec.id].cooldown;
  }

  getAbilityStatus(slotNum: 1 | 2 | 3): ShipAbilityHudState {
    const slotSpec = slotNum === 1 ? this.abilities.slot1 : slotNum === 2 ? this.abilities.slot2 : this.abilities.slot3;
    const def = SHIP_ABILITY_DEFS[slotSpec.id];
    if (slotSpec.id === 'afterburner') {
      return {
        id: slotSpec.id,
        title: slotSpec.title,
        touchLabel: slotSpec.touchLabel,
        accent: def.accent,
        mode: 'hold',
        active: this.boosting,
        ready: this.boost > 8,
        fillFrac: clamp(this.boost / 100, 0, 1),
        cooldownSec: 0,
        activeSec: 0,
      };
    }
    const cd = slotNum === 1 ? this.slot1CD : slotNum === 2 ? this.slot2CD : this.slot3CD;
    const actT = slotNum === 1 ? this.slot1ActiveT : slotNum === 2 ? this.slot2ActiveT : this.slot3ActiveT;
    const maxCd = Math.max(0.1, this.slotMaxCooldown(slotSpec));
    if (actT > 0 && def.duration > 0) {
      return {
        id: slotSpec.id,
        title: slotSpec.title,
        touchLabel: slotSpec.touchLabel,
        accent: def.accent,
        mode: 'tap',
        active: true,
        ready: false,
        fillFrac: clamp(actT / def.duration, 0, 1),
        cooldownSec: 0,
        activeSec: actT,
      };
    }
    if (cd > 0) {
      return {
        id: slotSpec.id,
        title: slotSpec.title,
        touchLabel: slotSpec.touchLabel,
        accent: def.accent,
        mode: 'tap',
        active: false,
        ready: false,
        fillFrac: clamp(1 - cd / maxCd, 0, 1),
        cooldownSec: cd,
        activeSec: 0,
      };
    }
    return {
      id: slotSpec.id,
      title: slotSpec.title,
      touchLabel: slotSpec.touchLabel,
      accent: def.accent,
      mode: 'tap',
      active: false,
      ready: true,
      fillFrac: 1,
      cooldownSec: 0,
      activeSec: 0,
    };
  }

  // ---------------------------------------------------------------- input (per frame)
  pre(dt: number) {
    const inp = this.inp;
    if (this.spawnInputGraceT > 0) this.spawnInputGraceT = Math.max(0, this.spawnInputGraceT - dt);
    const spawnGrace = this.spawnInputGraceT > 0;
    // Switched sticks (Battlefront/Squadrons layout): Right Stick steers Pitch & Yaw; Left Stick controls Throttle & Roll!
    const touchAim = inp.virtualStick.rightActive && !inp.pad.connected;
    const padSteering =
      touchAim ||
      (inp.pad.connected &&
        (inp.usingGamepad || Math.hypot(inp.pad.rx, inp.pad.ry) > 0.02) &&
        inp.mouseDX === 0 &&
        inp.mouseDY === 0);
    if (this.freeOrbitActive && this.state === 'flying') {
      // Free-Orbit Admire Camera: keep flight steady while Right Stick / Mouse orbits around the starship
      this.stick.x = damp(this.stick.x, 0, 12, dt);
      this.stick.y = damp(this.stick.y, 0, 12, dt);
      if (padSteering) {
        this.freeOrbitYaw -= clamp(inp.pad.rx, -1, 1) * 2.15 * dt;
        this.freeOrbitPitch = clamp(this.freeOrbitPitch + clamp(inp.pad.ry, -1, 1) * 1.65 * dt, -1.15, 1.25);
      } else if (!inp.isTouch) {
        this.freeOrbitYaw -= inp.mouseDX * 0.0055;
        this.freeOrbitPitch = clamp(this.freeOrbitPitch + inp.mouseDY * 0.0045, -1.15, 1.25);
      }
      const zoomIn = (inp.pad.connected || inp.virtualStick.active ? inp.pad.ly : 0) + ((inp.down('KeyS') ? 1 : 0) - (inp.down('KeyW') ? 1 : 0));
      if (Math.abs(zoomIn) > 0.14) {
        this.freeOrbitDistMult = clamp(this.freeOrbitDistMult + zoomIn * 0.85 * dt, 0.62, 2.35);
      }
    } else if (padSteering) {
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

    if (this.pendingPadR1T > 0) {
      this.pendingPadR1T -= dt;
      if (this.pendingPadR1T <= 0) {
        this.pendingPadR1T = 0;
        if (this.state === 'flying') this.slot2Queued = true;
      }
    }

    if (this.state === 'flying') {
      if (!spawnGrace && (inp.pressed('KeyU') || inp.padPressed(PAD.L3))) {
        this.cycleFireLink();
      }
      if (
        this.abilities.slot1.id !== 'afterburner' &&
        (inp.pressed('ShiftLeft') ||
          inp.pressed('ShiftRight') ||
          inp.pressed('KeyQ') ||
          inp.padPressed(PAD.LB) ||
          inp.padPressed(PAD.A))
      ) {
        this.slot1Queued = true;
      }
      if (inp.pressed('KeyE')) {
        this.slot2Queued = true;
      }
      if (inp.pressed('KeyR') || inp.pressed('Digit3')) {
        this.slot3Queued = true;
      }
      const lbPressed = inp.padPressed(PAD.LB);
      const rbPressed = inp.padPressed(PAD.RB);
      if ((lbPressed && rbPressed) || (inp.padDown(PAD.LB) && rbPressed) || (this.pendingPadR1T > 0 && lbPressed)) {
        this.slot3Queued = true;
        this.pendingPadR1T = 0;
      } else if (rbPressed) {
        this.pendingPadR1T = 0.085;
      }
    }

    // Toggle X-Wing / ARC-170 S-foils open/closed in flight (X on keyboard or D-pad Left on gamepad)
    if (!spawnGrace && this.state === 'flying' && this.foilPivots.length > 0 && (inp.pressed('KeyX') || inp.padPressed(PAD.LEFT))) {
      this.sfoilTarget = this.sfoilTarget > 0.5 ? 0 : 1;
      inp.rumble(85, 0.25, 0.2);
      this.game.hud.toast(this.sfoilTarget > 0.5 ? 'S-foils locked in attack position' : 'S-foils closed - high-speed cruise', '#ffd84f');
    }

    // Cycle Starship Camera: Standard -> Close -> Cockpit (C on keyboard or D-pad Right on gamepad)
    // Strictly guarded to active flight with no respawn picker open so death/respawn NEVER flips camera view!
    if (
      !spawnGrace &&
      this.state === 'flying' &&
      !this.game.isRespawnPickerOpen() &&
      (inp.pressed('KeyC') || inp.padPressed(PAD.RIGHT))
    ) {
      if (this.freeOrbitActive || this.camLookMode !== 'normal') {
        this.freeOrbitActive = false;
        this.camLookMode = 'normal';
        inp.rumble(55, 0.14, 0.10);
        this.game.hud.toast('Standard camera restored', '#88dcff');
      } else {
        const next = this.isSecondaryPlayer ? this.game.cycleP2CamMode() : this.game.cycleShipCamMode();
        inp.rumble(65, 0.18, 0.14);
        const tag = this.isSecondaryPlayer ? 'P2 ' : '';
        const label = next === 'cockpit' ? 'Cockpit view' : next === 'close' ? 'Close chase view' : 'Standard chase view';
        this.game.hud.toast(`${tag}${label}`, '#88dcff');
      }
    }

    // D-Pad Down (or B): Rear View / D-Pad Up (or N): Top-Down View
    if (!spawnGrace && this.state === 'flying' && (inp.padPressed(PAD.DOWN) || inp.pressed('KeyB'))) {
      this.freeOrbitActive = false;
      this.camLookMode = this.camLookMode === 'rear' ? 'normal' : 'rear';
      inp.rumble(45, 0.12, 0.10);
      this.game.hud.toast(this.camLookMode === 'rear' ? 'Rear view' : 'Forward view', '#88dcff');
    }
    if (!spawnGrace && this.state === 'flying' && (inp.padPressed(PAD.UP) || inp.pressed('KeyN'))) {
      this.freeOrbitActive = false;
      this.camLookMode = this.camLookMode === 'top' ? 'normal' : 'top';
      inp.rumble(45, 0.12, 0.10);
      this.game.hud.toast(this.camLookMode === 'top' ? 'Top-down view' : 'Forward view', '#88dcff');
    }

    // R3 (or O): Toggle Free-Orbit Admire Camera (Right Stick / Mouse orbits 360 deg around the ship)
    if (!spawnGrace && this.state === 'flying' && (inp.padPressed(PAD.R3) || inp.pressed('KeyO'))) {
      this.freeOrbitActive = !this.freeOrbitActive;
      if (this.freeOrbitActive) {
        this.camLookMode = 'normal';
        this.freeOrbitYaw = 0.62;
        this.freeOrbitPitch = 0.24;
        this.freeOrbitDistMult = 1.15;
      }
      inp.rumble(60, 0.16, 0.14);
      this.game.hud.toast(this.freeOrbitActive ? 'Free-Orbit Camera (Right Stick to orbit, R3 to exit)' : 'Flight camera', '#9be4ff');
    }
  }

  tryLand(): boolean {
    const assaultHg = this.game.assault?.active ? this.game.assault.getHangarAt(this.pos) : null;
    if (!assaultHg && (this.game.assault?.active || this.game.nonnah?.active || this.game.sullust?.active || this.game.corellia?.active || this.game.kile2?.active || this.game.rogue?.active || this.game.jediStarfighter?.active)) {
      this.game.hud.toast(
        this.game.assault?.active && this.game.assault.mapId === 'naboo'
          ? 'Fly inside the Lucrehulk Bow Hangar Ring to land'
          : 'Stay airborne - mission in progress',
        '#70e8ff',
      );
      return false;
    }
    if (this.state !== 'flying') return false;
    if (assaultHg) {
      if (this.speed < 96 && this.pos.y - assaultHg.floorY < 85) {
        this.state = 'landing'; this.stateT = 0;
        this.boosting = false;
        this.game.hud.toast(`Landing in ${assaultHg.shipName}...`, '#8ceeff');
        return true;
      }
      this.game.hud.toast('Slow down or descend closer to the hangar deck to land', '#ffb060');
      return false;
    }
    if (this.game.isInSphericalMode()) {
      const dom = resolveDominantSphericalBody(this.pos, this.game.activeSphericalBodies);
      if (dom && this.speed < 96 && dom.walkableAlt < 68 && (!dom.body.isWaterAt(dom.up) || dom.body.oceanRadius === 0)) {
        this.state = 'landing';
        this.stateT = 0;
        this.boosting = false;
        this.game.hud.toast(`Landing on ${dom.body.name}...`, '#8ceeff');
        return true;
      }
      this.game.hud.toast('Too fast, over water, or too high to land (slow down, < 65 m above dry ground)', '#ffb060');
      return false;
    }
    const hg = this.game.space?.getHangarAt(this.pos);
    const g = this.game.phys.ground(this.pos.x, this.pos.z, this.pos.y + 2, _g);
    const maxSpd = hg ? 96 : 90;
    const minNormalY = g.h > 2000 ? 0.80 : 0.9;
    if (this.speed < maxSpd && this.pos.y - Math.max(g.h, WATER_LEVEL) < 45 && g.h > WATER_LEVEL + 0.5 && g.normal.y > minNormalY) {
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
    if (this.isAbilityActive('jedi_focus')) {
      // Jedi combat precognition deflects 72% of incoming laser energy with cyan Force sparks
      n *= 0.28;
      this.game.fx.burst(this.pos, 0x7ef2ff, 10, 8, { life: 0.22, gravity: 0 });
    } else if (this.isAbilityActive('stygium_cloak')) {
      n *= 0.25;
    } else if (this.isAbilityActive('ecm_jammer')) {
      n *= 0.34;
    }
    if (this.isAbilityActive('shield_surge')) {
      n *= 0.65;
    }
    // The automated tow-cable run takes the stick away from the pilot, so walker fire is softened meanwhile
    if (this.towing) n *= 0.25;
    this.lastHit = this.game.time;
    const hadShields = this.shields > 0;
    if (this.shields > 0) { this.shields -= n; if (this.shields < 0) { this.hull += this.shields; this.shields = 0; } }
    else this.hull -= n;
    if (this.occupied) {
      if (!this.isSecondaryPlayer) this.game.hud.hurt();
      if (hadShields) (this.game.audio as unknown as { shieldHit?: () => void }).shieldHit?.();
      if (this.hull > 0) {
        if (hadShields) this.inp.rumble(145, 0.48, 0.52);
        else this.inp.rumble(190, 0.62, 0.8);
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
    this.speedAccel = 0;
    this.airbrakeVis = 0;
    this.boosting = false;
    this.resetAbilities();
    this.engagedTarget = null;
    this.engagedFireHoldT = 0;
    this.engagedSwitchCand = null;
    this.engagedSwitchDwellT = 0;
    this.damageFireSprite.visible = false;
    if (this.cockpitRoot) this.cockpitRoot.visible = false;
    this.model.visible = true;
    if (this.engineSoundOn && !this.isSecondaryPlayer) { this.game.audio.shipEngine(false, 0, false); this.engineSoundOn = false; }
    if (this.occupied) this.inp.rumble(420, 0.88, 1.0);
    this.group.visible = false;
    if (wasAirborne && this.game.crashes) {
      const inSpace = this.pos.y > 680 || (!!this.game.assault?.active && this.game.assault.mapId === 'coruscant');
      this.game.crashes.spawn({
        variant: this.variant,
        pos: this.pos,
        quat: this.q,
        livery: this.livery,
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
      this.game.assault.onPlayerDestroyed(this.isSecondaryPlayer);
    } else if (this.game.nonnah?.active || this.game.sullust?.active || this.game.corellia?.active || this.game.kile2?.active || this.game.rogue?.active || this.game.jediStarfighter?.active) {
      if (this.occupied) this.game.hud.toast(`${this.spec.name} downed - Squadron reinforcement inbound`, '#ffd84f');
    } else if (this.occupied) {
      this.game.hud.toast('Ship destroyed - returning to the Skyport', '#ff6060');
    }
  }

  // ---------------------------------------------------------------- physics
  fixed(h: number) {
    const game = this.game, inp = this.inp;
    this.stateT += h;
    this.fireCD -= h;
    this.sinceLastShotT += h;
    this.missileCD = Math.max(0, this.slot2CD);
    if (this.slot1ActiveT > 0) {
      this.slot1ActiveT = Math.max(0, this.slot1ActiveT - h);
    } else if (this.slot1CD > 0) {
      this.slot1CD = Math.max(0, this.slot1CD - h);
    }
    if (this.slot2ActiveT > 0) {
      this.slot2ActiveT = Math.max(0, this.slot2ActiveT - h);
    } else if (this.slot2CD > 0) {
      this.slot2CD = Math.max(0, this.slot2CD - h);
    }
    if (this.slot3ActiveT > 0) {
      this.slot3ActiveT = Math.max(0, this.slot3ActiveT - h);
    } else if (this.slot3CD > 0) {
      this.slot3CD = Math.max(0, this.slot3CD - h);
    }
    if (this.cloakUnshimmerT > 0) {
      this.cloakUnshimmerT = Math.max(0, this.cloakUnshimmerT - h);
      if (this.cloakUnshimmerT <= 0) {
        if (this.abilities.slot1.id === 'stygium_cloak') this.slot1ActiveT = 0;
        if (this.abilities.slot2.id === 'stygium_cloak') this.slot2ActiveT = 0;
        if (this.abilities.slot3.id === 'stygium_cloak') this.slot3ActiveT = 0;
      }
    }

    const noHeatActive =
      this.isAbilityActive('heat_sink') ||
      this.isAbilityActive('weapon_overcharge') ||
      this.isAbilityActive('jedi_focus');
    if (noHeatActive) {
      this.heat = 0;
      this.overheated = false;
    } else if (this.overheated) {
      this.heat = Math.max(0, this.heat - 0.19 * h);
      if (this.heat <= 0.08) this.overheated = false;
    } else {
      const coolRate = this.sinceLastShotT < 0.16 ? 0.08 : 0.85;
      this.heat = Math.max(0, this.heat - coolRate * h);
    }

    if (this.isAbilityActive('astromech_repair')) {
      this.hull = Math.min(this.spec.maxHull, this.hull + this.spec.maxHull * 0.10 * h);
      this.shields = Math.min(this.spec.maxShields, this.shields + this.spec.maxShields * 0.14 * h);
    }

    const shieldCap = this.isAbilityActive('shield_surge') ? this.spec.maxShields * 1.6 : this.spec.maxShields;
    if (this.shields > shieldCap) {
      this.shields = Math.max(shieldCap, this.shields - this.spec.shieldRegen * 1.8 * h);
    } else if (game.time - this.lastHit > 4 && this.shields < this.spec.maxShields) {
      this.shields = Math.min(this.spec.maxShields, this.shields + this.spec.shieldRegen * h);
    }

    switch (this.state) {
      case 'destroyed':
        if (game.assault?.active || game.nonnah?.active || game.sullust?.active || game.corellia?.active || game.kile2?.active || game.rogue?.active || game.jediStarfighter?.active) return;
        if (this.stateT > 3) { if (this.occupied) game.forceFoot(); this.resetHome(); }
        return;
      case 'landed':
        this.speed = 0;
        this.speedAccel = 0;
        this.boosting = false;
        return;
      case 'takeoff': {
        if (game.isInSphericalMode()) {
          const dom = resolveDominantSphericalBody(this.pos, game.activeSphericalBodies);
          const upAxis = dom ? dom.up : UP;
          this.pos.addScaledVector(upAxis, 12.8 * h);
          const targetPitch = this.stateT > 1.0 ? -0.18 : 0;
          this.levelOutToUp(upAxis, h, 3.8, targetPitch);
          if (this.stateT > 0.9 && this.foilPivots.length > 0) this.sfoilTarget = 1;
          if (this.stateT > 2.4) { this.state = 'flying'; this.speed = 50; this.throttle = 0.42; }
          this.sync();
          return;
        }
        const hg = game.space?.getHangarAt(this.pos) ?? (game.assault?.active ? game.assault.getHangarAt(this.pos) : null);
        if (hg) {
          // Smooth low-hover hangar bay launch so ships glide cleanly out the hangar mouth instead of hitting the ceiling!
          const hoverY = hg.floorY + this.gearHeight + 2.8;
          this.pos.y = damp(this.pos.y, hoverY, 4.5, h);
          this.levelOut(h, 5);
          if (this.stateT > 0.65 && this.foilPivots.length > 0) this.sfoilTarget = 1;
          if (this.stateT > 1.05) { this.state = 'flying'; this.speed = 46; this.throttle = 0.45; }
        } else {
          // Brisk vertical repulsor climb + gentle 10 deg nose-up attitude so takeoff always clears terrain/hills!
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
        const prevLandSpd = this.speed;
        this.speed = damp(this.speed, 0, 2, h);
        this.speedAccel = damp(this.speedAccel, h > 1e-4 ? (this.speed - prevLandSpd) / h : 0, 12, h);
        this.pos.addScaledVector(this.forward, this.speed * h);
        if (game.isInSphericalMode()) {
          const dom = resolveDominantSphericalBody(this.pos, game.activeSphericalBodies);
          if (dom) {
            this.levelOutToUp(dom.up, h, 3.6);
            const targetR = dom.walkableR + this.gearHeight;
            const nextR = Math.max(targetR, dom.dist - Math.max(2.5, (dom.dist - targetR) * 1.35) * h);
            this.pos.copy(dom.up).multiplyScalar(nextR).add(dom.body.center);
            if (nextR <= targetR + 0.06 && this.speed < 2.2) {
              this.state = 'landed'; this.speed = 0;
              if (this.occupied) inp.rumble(110, 0.22, 0.35);
              game.hud.toast(`Landed on ${dom.body.name} - press F to exit`);
              game.research.log('ship_landed', {});
            }
          }
          this.sync();
          return;
        }
        this.levelOut(h, 3);
        const assaultHg = game.assault?.active ? game.assault.getHangarAt(this.pos) : null;
        if (assaultHg) {
          const target = assaultHg.floorY + this.gearHeight;
          this.pos.y = Math.max(target, this.pos.y - Math.max(3.5, (this.pos.y - target) * 1.6) * h);
          if (this.pos.y <= target + 0.04 && this.speed < 2.2) {
            this.state = 'landed'; this.speed = 0;
            if (this.occupied) inp.rumble(110, 0.22, 0.35);
            game.hud.toast('Landed in Lucrehulk Hangar - press F to exit | Space to lift off', '#7ef4ff');
            game.research.log('ship_landed', {});
          }
          this.sync();
          return;
        }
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
      this.slot1Queued = false;
      this.slot2Queued = false;
      this.slot3Queued = false;
      this.pendingPadR1T = 0;
      this.stick.set(0, 0);
      this.rollSmoothed = 0;
      this.roll = 0;
      this.speed = this.spec.cruiseMin + this.spec.cruiseSpan * 0.65;
      this.sync();
      return;
    }
    if (this.towing) {
      // Tow-cable autopilot: the assault mode flies the orbit around the walker; Slot 2 again cuts the cable
      this.boosting = false;
      this.zooming = false;
      this.slot1Queued = false;
      this.slot3Queued = false;
      this.pendingPadR1T = 0;
      this.stick.set(0, 0);
      this.throttleInput = 0;
      this.roll = 0;
      const cut = this.slot2Queued;
      this.slot2Queued = false;
      if (!game.assault?.active || !game.assault.updateTowCable(this, h, cut)) this.towing = false;
      this.sync();
      return;
    }

    // Left Stick Axial Deadzone & Cross-Axis Gate:
    // Separates Throttle (Y) from Roll (X) so diagonal forward/back thumb pushes never trigger unintended rolling!
    const rawPadLx = !this.freeOrbitActive && (inp.pad.connected || inp.virtualStick.active) ? clamp(inp.pad.lx, -1, 1) : 0;
    const rawPadLy = !this.freeOrbitActive && (inp.pad.connected || inp.virtualStick.active) ? clamp(inp.pad.ly, -1, 1) : 0;
    const axisDZ = 0.20;
    const absLx = Math.abs(rawPadLx);
    const absLy = Math.abs(rawPadLy);
    let gatedLx = absLx > axisDZ ? Math.sign(rawPadLx) * ((absLx - axisDZ) / (1 - axisDZ)) : 0;
    let gatedLy = absLy > axisDZ ? Math.sign(rawPadLy) * ((absLy - axisDZ) / (1 - axisDZ)) : 0;
    if (absLy > 0.25 && absLx < absLy * 0.62) gatedLx = 0;
    else if (absLx > 0.25 && absLy < absLx * 0.62) gatedLy = 0;

    // Throttle: W/S (or Up/Down arrows) or Left Stick Y (D-Pad UP/DOWN freed for Top/Rear cameras!)
    const kbThr = this.freeOrbitActive
      ? 0
      : (inp.down('KeyW') || inp.down('ArrowUp') ? 1 : 0) - (inp.down('KeyS') || inp.down('ArrowDown') ? 1 : 0);
    const padStickThr = -gatedLy;
    const thrIn = clamp(kbThr + padStickThr, -1, 1);
    const thrRate = thrIn < 0 ? 1.45 : 0.85;
    this.throttle = clamp(this.throttle + thrIn * thrRate * h, 0, 1);
    this.throttleInput = thrIn;

    // Zoom in: LT (gamepad) or RMB (mouse) - tightens FOV and precision aim like Battlefront II!
    this.zooming = inp.mouseDown(2) || inp.pad.lt > 0.35 || inp.padDown(PAD.LT);

    // Slot 1 Ability: Afterburner Boost (hold Shift / Q / LB / A) OR Tactical Tap Ability.
    // Touch screens also provide a dedicated left Boost button (KeyZ) so every starfighter can boost.
    const auxTouchBoost = inp.down('KeyZ');
    const boostInput =
      auxTouchBoost ||
      inp.down('ShiftLeft') ||
      inp.down('ShiftRight') ||
      inp.down('KeyQ') ||
      inp.padDown(PAD.LB) ||
      inp.padDown(PAD.A);
    if (this.abilities.slot1.id === 'afterburner') {
      const wasBoosting = this.boosting;
      this.boosting = boostInput && this.boost > 0;
      if (this.boosting && !wasBoosting) {
        inp.rumble(190, 0.36, 0.64);
        (this.game.audio as unknown as { afterburnerStart?: () => void }).afterburnerStart?.();
      }
      if (this.boosting) this.boost = Math.max(0, this.boost - 24 * h);
      else this.boost = Math.min(100, this.boost + 11 * h);
    } else {
      const wasBoosting = this.boosting;
      this.boosting = auxTouchBoost && this.boost > 0;
      if (this.boosting && !wasBoosting) {
        inp.rumble(190, 0.36, 0.64);
        (this.game.audio as unknown as { afterburnerStart?: () => void }).afterburnerStart?.();
      }
      if (this.boosting) this.boost = Math.max(0, this.boost - 25 * h);
      else this.boost = Math.min(100, this.boost + 11 * h);
      if (this.slot1Queued) {
        this.slot1Queued = false;
        this.tryActivateSlot(1);
      }
    }

    const foilSpeedBonus =
      (this.foilPivots.length > 0 && this.sfoilOpen < 0.35) || (this.variant === 'v19' && this.boosting)
        ? 1.15
        : 1.0;
    const abilitySpeedBonus =
      this.isAbilityActive('stygium_cloak') || this.isAbilityActive('jedi_focus') ? 1.22 : 1.0;
    const brakeHold = !this.boosting && thrIn < -0.08 ? clamp(-thrIn, 0, 1) : 0;
    const baseTarget = this.boosting
      ? this.spec.boostSpeed
      : Math.max(8, this.spec.cruiseMin * (1 - 0.36 * brakeHold) + this.throttle * this.spec.cruiseSpan);
    const target = baseTarget * (brakeHold > 0.1 ? 1.0 : foilSpeedBonus * abilitySpeedBonus);
    const speedResponse = this.boosting ? 2.4 : brakeHold > 0 ? 3.8 : 1.85;
    const prevFlySpd = this.speed;
    this.speed = damp(this.speed, target, speedResponse, h);
    this.speedAccel = damp(this.speedAccel, h > 1e-4 ? (this.speed - prevFlySpd) / h : 0, 12, h);

    // Roll: A/D or gated Left Stick X (axis-gated so throttle pushes do not cause roll!)
    const kbRoll = this.freeOrbitActive
      ? 0
      : (inp.down('KeyD') || inp.down('ArrowRight') ? 1 : 0) - (inp.down('KeyA') || inp.down('ArrowLeft') ? 1 : 0);
    const rawLx = gatedLx;
    const padStickRoll =
      inp.virtualStick.active && !inp.pad.connected
        ? rawLx
        : Math.sign(rawLx) * Math.pow(Math.abs(rawLx), 1.4);
    const rollIn = clamp(kbRoll + padStickRoll, -1, 1);
    const focusAgilMult = this.isAbilityActive('jedi_focus') ? 1.38 : 1.0;
    const maxRollSpd = (this.spec.rollSpeed ?? 1.98) * focusAgilMult * 1.12;
    this.rollSmoothed = damp(this.rollSmoothed, rollIn, maxRollSpd > 3.0 ? 16.5 : 10.5, h);

    // rotation rates (local): inverted yoke by default (pull back = nose up); zooming tightens aim precision
    const zoomSens = this.zooming ? 0.56 : 1.0;
    const agility = clamp(1.32 - this.speed / 480, 0.80, 1.32) * this.spec.agility * focusAgilMult * zoomSens;
    const pitchSign = this.game.invertFlightY ? -1 : 1;
    const pitchRate = this.stick.y * pitchSign * 1.40 * agility;
    const yawRate = -this.stick.x * 0.74 * agility;
    let rollRate = this.rollSmoothed * maxRollSpd;
    // auto-bank into turns (~33 deg max instead of steep 63 deg), auto-level otherwise
    const fwd = this.forward, right = _v2.set(-1, 0, 0).applyQuaternion(this.q);
    let localUp = UP;
    let inAtmoBank = true;
    if (game.isInSphericalMode()) {
      const dom = resolveDominantSphericalBody(this.pos, game.activeSphericalBodies);
      if (dom && dom.dist < dom.body.atmosphereTop) {
        localUp = dom.up;
      } else {
        // Deep orbital space between Tython & Moon Ashla: pure 6DoF starfighter freedom!
        inAtmoBank = false;
      }
    }
    const bank = inAtmoBank ? Math.asin(clamp(-right.dot(localUp), -1, 1)) : 0;
    if (inAtmoBank && Math.abs(rollIn) < 0.05 && Math.abs(fwd.dot(localUp)) < 0.9) {
      const targetBank = clamp(this.stick.x * 0.58, -0.58, 0.58);
      rollRate += (targetBank - bank) * 2.45;
    }
    _q.setFromEuler(_e.set(pitchRate * h, yawRate * h, rollRate * h, 'XYZ'));
    this.q.multiply(_q).normalize();
    // coordinated turn: banked flight turns the nose around local radial up when in atmosphere
    if (inAtmoBank) {
      _q.setFromAxisAngle(localUp, -bank * 0.70 * h * Math.min(1, this.speed / 55));
      this.q.premultiply(_q).normalize();
    }
    this.roll = bank;
    this.updateBuzzDroids(h, rollRate);
    if (this.hull <= 0) return;

    // Touch Auto-Aim: gentle roll-preserving nose magnetism toward enemy lead point when firing or aiming on touch
    const fireHeld = inp.mouseDown(0) || inp.down('Space') || inp.pad.rt > 0.35 || inp.padDown(PAD.RT) || inp.padDown(PAD.X);
    const beamChanneling = this.isAbilityActive('composite_beam');
    if (this.isTouchAimActive() && !this.boosting && !beamChanneling && (fireHeld || inp.virtualStick.rightActive)) {
      const assistBoltSpd = (this.isAbilityActive('weapon_overcharge') ? 640 : 560) + this.speed;
      const assistLead = this.currentLeadPoint(assistBoltSpd);
      const magnetCone = 0.21;
      if (assistLead && assistLead.angle > 0.003 && assistLead.angle < magnetCone) {
        const curFwd = this.forward;
        const toLead = _v.copy(assistLead.point).sub(this.pos);
        if (toLead.lengthSq() > 4) {
          toLead.normalize();
          const rotAxis = _v2.copy(curFwd).cross(toLead);
          const axisLen = rotAxis.length();
          if (axisLen > 1e-4) {
            rotAxis.divideScalar(axisLen);
            const falloff = 1 - assistLead.angle / magnetCone;
            const maxStep = (fireHeld ? 0.56 : 0.28) * (0.45 + 0.55 * falloff) * h;
            _q.setFromAxisAngle(rotAxis, Math.min(assistLead.angle * 0.65, maxStep));
            this.q.premultiply(_q).normalize();
          }
        }
      }
    }

    this.pos.addScaledVector(this.forward, this.speed * h);
    if (game.isInSphericalMode()) {
      // 360-deg seamless planetary & orbital space flight (no flat altitude ceiling or flat box clamps!)
      const sysDist = this.pos.distanceTo(TYTHON_SPHERE_CENTER);
      if (sysDist > 11500) {
        _v.subVectors(TYTHON_SPHERE_CENTER, this.pos).normalize();
        const look = new THREE.Matrix4().lookAt(new THREE.Vector3(), _v.negate(), UP);
        this.q.slerp(_q.setFromRotationMatrix(look), 1 - Math.exp(-1.2 * h));
        if (this.occupied && Math.random() < 0.01) game.hud.toast('Outer Tython system rim - turning back', '#ffb060');
      }
      // Radial terrain / ocean crash check against dominant spherical body (Tython or Moon Ashla)
      const dom = resolveDominantSphericalBody(this.pos, game.activeSphericalBodies);
      if (dom) {
        const minSafeR = Math.max(dom.surfaceR, dom.walkableR, dom.body.oceanRadius) + 1.8;
        if (dom.dist < minSafeR) {
          this.hull = 0;
          this.destroy();
          return;
        }
      }
    } else {
      const isScarif = !!(game.assault?.active && game.assault.mapId === 'scarif');
      const isTythonFlight = !!game.campaign?.isTythonFreeFlight();
      const isCampaign = !!game.campaign?.active;
      const maxShipY = isTythonFlight ? 3800 : isScarif ? 3850 : isCampaign ? 2800 : 2100;
      if (this.pos.y > maxShipY) this.pos.y = maxShipY;
      const lim = isTythonFlight ? 3800 : isCampaign ? 14000 : isScarif ? 3800 : 2800;
      if (Math.abs(this.pos.x) > lim || Math.abs(this.pos.z) > lim) {
        // soft boundary: turn back towards the island / orbital battle
        _v.set(-this.pos.x, 0, -this.pos.z).normalize();
        const look = new THREE.Matrix4().lookAt(new THREE.Vector3(), _v.negate(), UP);
        this.q.slerp(_q.setFromRotationMatrix(look), 1 - Math.exp(-1.5 * h));
        if (this.occupied && Math.random() < 0.01) game.hud.toast('Leaving the area - turning back', '#ffb060');
      }
      // crashes (terrain/structures, or grazing a capital ship hull in orbit / assault)
      const assaultHg = game.assault?.active ? game.assault.getHangarAt(this.pos) : null;
      if (assaultHg) {
        const deckSafeY = assaultHg.floorY + this.gearHeight + 0.25;
        if (this.pos.y < deckSafeY) this.pos.y = deckSafeY;
      } else {
        const floor = game.phys.floorAt(this.pos.x, this.pos.z, this.pos.y + 4);
        const isKaminoSkim = !!(game.assault?.active && game.assault.mapId === 'kamino');
        const crashMargin = isKaminoSkim ? 0.35 : 1.8;
        if (this.pos.y < floor + crashMargin || game.phys.insideOBB(this.pos, 1.0)) { this.hull = 0; this.destroy(); return; }
      }
    }
    const hullCollR = clamp((CANON_SHIP_HIT_RADIUS[this.variant] ?? 6.2) * 0.48, 2.3, 5.4);
    if (game.assault?.active) {
      if (game.assault.enforcePlanetaryShield(this, h)) {
        // Deflected cleanly upward off Scarif's planet-spanning deflector shield
      } else {
        const push = game.assault.shipCollision(this.pos, hullCollR);
        if (push) {
          this.pos.add(push);
          this.speed = Math.max(14, this.speed * 0.52);
          this.damage(16);
          game.fx.burst(this.pos, 0x80d8ff, 18, 9, { life: 0.3, gravity: 0 });
        }
      }
    } else if (game.space?.inSpace && game.space.shipCollision(this.pos, hullCollR)) {
      this.pos.addScaledVector(this.forward, -this.speed * h * 2.5);
      this.speed = Math.max(14, this.speed * 0.45);
      this.damage(18);
      game.fx.burst(this.pos, 0x80d8ff, 18, 9, { life: 0.3, gravity: 0 });
    }
    // weapons: RT / X / LMB fires lasers (disabled while boosting / power diverted to engines, or while channeling B-Wing Composite Beam)
    if (!this.boosting && !beamChanneling && fireHeld && this.fireCD <= 0 && !this.overheated) this.fireLaser();
    this.updateLockAndAbilities(h);
    if (this.variant === 'arc170' || this.variant === 'ywing' || this.variant === 'lambda' || this.variant === 'cis_shuttle' || this.variant === 'laat') {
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

  /** Level ship cleanly relative to an arbitrary spherical radial up vector `surfUp`. */
  private levelOutToUp(surfUp: THREE.Vector3, h: number, rate: number, pitchUp = 0) {
    const f = this.forward;
    f.addScaledVector(surfUp, -f.dot(surfUp));
    if (f.lengthSq() < 1e-4) {
      const e = new THREE.Vector3();
      const n = new THREE.Vector3();
      surfaceBasis(surfUp, e, n);
      f.copy(n).negate();
    } else {
      f.normalize();
    }
    quatFromUpForward(surfUp, f, _q);
    if (pitchUp !== 0) {
      const pq = new THREE.Quaternion().setFromEuler(_e.set(pitchUp, 0, 0, 'XYZ'));
      _q.multiply(pq);
    }
    this.q.slerp(_q, 1 - Math.exp(-rate * h));
  }

  private isTouchAimActive(): boolean {
    if (this.isSecondaryPlayer) return false;
    const inp = this.inp;
    return !!(this.game.hud?.touchControls?.shouldShow() || (inp.isTouch && !inp.pad.connected));
  }

  private rawLeadPoint(boltSpd: number): { point: THREE.Vector3; angle: number; target: LockableTarget } | null {
    if (this.game.assault?.active) return this.game.assault.leadPoint(this.pos, this.forward, boltSpd, this.isSecondaryPlayer);
    if (this.game.nonnah?.active) return this.game.nonnah.leadPoint(this.pos, this.forward, boltSpd);
    if (this.game.sullust?.active) return this.game.sullust.leadPoint(this.pos, this.forward, boltSpd);
    if (this.game.corellia?.active) return this.game.corellia.leadPoint(this.pos, this.forward, boltSpd);
    if (this.game.kile2?.active) return this.game.kile2.leadPoint(this.pos, this.forward, boltSpd);
    if (this.game.rogue?.active) return this.game.rogue.leadPoint(this.pos, this.forward, boltSpd);
    if (this.game.jediStarfighter?.active) return this.game.jediStarfighter.leadPoint(this.pos, this.forward, boltSpd);
    if (this.game.space?.inSpace) return this.game.space.leadPoint(this.pos, this.forward, boltSpd);
    return this.game.enemies.leadPoint(this.pos, this.forward, boltSpd);
  }

  /** Compute exact predicted intercept point and off-bore angles (hull + flight-path lead) for a target. */
  private computeLeadForTarget(
    t: LockableTarget,
    boltSpd: number,
  ): { point: THREE.Vector3; angle: number; hullAngle: number; dist: number; target: LockableTarget } | null {
    if (!t.alive) return null;
    const fwd = this.forward;
    const toHull = _v.copy(t.pos).sub(this.pos);
    const dist = toHull.length();
    if (dist < 1e-3 || dist > 2350) return null;
    const hullAngle = fwd.angleTo(toHull.divideScalar(dist));
    const travel = boltSpd > 1 ? dist / boltSpd : 0;
    const point = t.pos.clone();
    if (t.vel) point.addScaledVector(t.vel, travel);
    const angle = fwd.angleTo(_v2.copy(point).sub(this.pos).normalize());
    return { point, angle, hullAngle, dist, target: t };
  }

  /**
   * Sticky target selection with strong flight-path lead hysteresis:
   * Once an enemy is in your sights, leading ahead along their flight path (or firing bursts)
   * keeps the lock glued to that enemy instead of jumping onto crossing ships near the reticle.
   */
  public getLeadPoint(boltSpd = 560 + this.speed): { point: THREE.Vector3; angle: number; target: LockableTarget } | null {
    const cur = this.engagedTarget && this.engagedTarget.alive ? this.computeLeadForTarget(this.engagedTarget, boltSpd) : null;
    if (cur) {
      const effAng = Math.min(cur.angle, cur.hullAngle);
      const maxKeepEff = this.engagedFireHoldT > 0 ? 0.58 : 0.46;
      if (effAng < maxKeepEff && cur.hullAngle < 0.85 && cur.dist <= 2150) {
        return { point: cur.point, angle: cur.angle, target: cur.target };
      }
    }
    const fresh = this.rawLeadPoint(boltSpd);
    if (fresh && fresh.target.alive) {
      this.engagedTarget = fresh.target;
      return fresh;
    }
    this.engagedTarget = null;
    return null;
  }

  private currentLeadPoint(boltSpd: number): { point: THREE.Vector3; angle: number; target: LockableTarget } | null {
    return this.getLeadPoint(boltSpd);
  }

  private fireLaser() {
    this.sinceLastShotT = 0;
    this.engagedFireHoldT = Math.max(this.engagedFireHoldT, 0.55);
    const overcharged = this.isAbilityActive('weapon_overcharge');
    const heatSink = this.isAbilityActive('heat_sink');
    const jediFocus = this.isAbilityActive('jedi_focus');
    const cloakedAmbush = this.isAbilityActive('stygium_cloak');
    const ionActive = this.isAbilityActive('ion_cannon');
    if (cloakedAmbush && this.cloakUnshimmerT <= 0) {
      this.cloakUnshimmerT = 0.38;
    }

    const useFoilMuzzles = this.foilPivots.length > 0 && this.foilPivots.length === this.muzzleFlashes.length;
    const count = Math.max(1, useFoilMuzzles ? this.foilPivots.length : this.muzzleOffsets.length);
    const linkBarrels = overcharged ? count : Math.min(count, this.fireLinkMode);
    const cdScale = overcharged
      ? 1.18
      : linkBarrels >= 4
        ? 2.05
        : linkBarrels === 3
          ? 1.72
          : linkBarrels === 2
            ? 1.42
            : heatSink
              ? 0.76
              : 1.0;
    this.fireCD = this.spec.fireCD * (heatSink && !overcharged && linkBarrels > 1 ? cdScale * 0.8 : cdScale);

    // converge on a point 250 m ahead (wider gimbal auto-tracking cone on touch controls, Nantex Gimbal Overdrive, or Overcharge)
    let aim = this.pos.clone().addScaledVector(this.forward, 250);
    const boltSpd = (overcharged ? 640 : 560) + this.speed;
    const lead = this.currentLeadPoint(boltSpd);
    const touchAim = this.isTouchAimActive();
    const maxAssistAngle = touchAim
      ? (overcharged ? 0.22 : 0.175)
      : overcharged && this.variant === 'nantex'
        ? 0.19
        : overcharged
          ? 0.085
          : 0.055;
    if (lead && lead.angle < maxAssistAngle) {
      if (touchAim && lead.angle > 0.115) {
        const blend = clamp(1 - (lead.angle - 0.115) / Math.max(0.02, maxAssistAngle - 0.115), 0.38, 1);
        const leadDist = Math.max(40, lead.point.distanceTo(this.pos));
        aim = this.pos.clone().addScaledVector(this.forward, leadDist).lerp(lead.point, blend);
      } else {
        aim = lead.point;
      }
    }

    const boltColor = ionActive ? 0x42dcff : this.spec.laserColor;
    const fireBarrel = (barrelIdx: number, dmgScale: number) => {
      let muzzle: THREE.Vector3;
      const indexedFoil = this.foilPivots.find((fp) => fp.muzzleIdx === barrelIdx && fp.muzzleObj);
      const foilMuzzleObj = indexedFoil?.muzzleObj ?? (useFoilMuzzles ? this.foilPivots[barrelIdx]?.muzzleObj : undefined);
      if (foilMuzzleObj) {
        this.group.updateMatrixWorld(true);
        muzzle = foilMuzzleObj.getWorldPosition(new THREE.Vector3());
      } else {
        muzzle = this.muzzleOffsets[barrelIdx % this.muzzleOffsets.length].clone().applyQuaternion(this.q).add(this.pos);
      }
      const dir = aim.clone().sub(muzzle).normalize();
      this.game.bolts.fire(muzzle, dir.multiplyScalar(boltSpd), this.boltTeam, {
        color: boltColor,
        damage: this.spec.laserDmg * dmgScale * (cloakedAmbush ? 1.60 : 1.0) * (ionActive ? 1.05 : 1.0),
        life: 1.6,
        length: overcharged || cloakedAmbush ? 6.4 : ionActive ? 5.8 : 5,
        width: overcharged || cloakedAmbush || ionActive ? 2.2 : 1.6,
        isIon: ionActive,
        ionDisableSec: ionActive ? 4.5 : 0,
      });
      if (this.muzzleFlashT.length > barrelIdx) this.muzzleFlashT[barrelIdx] = 0.06;
      this.cockpitMuzzleFlashT = 0.095;
      this.game.fx.burst(muzzle, boltColor, 3, 4.5, { life: 0.09, gravity: 0, drag: 5 });
    };

    if (overcharged) {
      // Linked multi-barrel Laser Barrage / Special Modifications volley!
      const perBarrelScale = count >= 4 ? 0.56 : count === 3 ? 0.72 : 0.94;
      this.group.updateMatrixWorld(true);
      for (let b = 0; b < count; b++) fireBarrel(b, perBarrelScale);
    } else if (linkBarrels >= 2) {
      const perBarrelScale = linkBarrels >= 4 ? 0.78 : linkBarrels === 3 ? 0.84 : 0.90;
      this.group.updateMatrixWorld(true);
      for (let b = 0; b < linkBarrels; b++) fireBarrel((this.wing + b) % count, perBarrelScale);
      this.wing = (this.wing + linkBarrels) % count;
    } else {
      this.wing = (this.wing + 1) % count;
      fireBarrel(this.wing, 1.0);
    }

    if (this.occupied) this.inp.rumble(overcharged || linkBarrels >= 4 ? 55 : 40, overcharged || linkBarrels >= 4 ? 0.20 : 0.13, overcharged ? 0.09 : 0.05);

    if (!overcharged && !heatSink && !jediFocus) {
      const heatMult = linkBarrels >= 4 ? 2.25 : linkBarrels === 3 ? 1.90 : linkBarrels === 2 ? 1.60 : 1.0;
      this.heat += this.spec.heatPerShot * heatMult;
      if (this.heat >= 1) { this.overheated = true; this.heat = 1; this.game.audio.overheatVent(); this.game.hud.toast('Lasers overheated!', '#ff8040'); }
    }
    const extA = this.game.audio as unknown as { awingLaser?: () => void; yt1300Laser?: () => void; ionCannonFire?: () => void };
    if (ionActive && extA.ionCannonFire) {
      extA.ionCannonFire();
    } else if ((this.variant === 'yt1300' || this.variant === 'ravenclaw' || this.variant === 'yt2400' || this.variant === 'ebon_hawk' || this.variant === 'moldycrow' || this.variant === 'punishing_one' || this.variant === 'mist_hunter') && extA.yt1300Laser) {
      extA.yt1300Laser();
    } else if (
      this.variant === 'tie_fighter' || this.variant === 'tie_interceptor' || this.variant === 'tie_bomber' ||
      this.variant === 'tie_phantom' || this.variant === 'tie_defender' || this.variant === 'tie_avenger' ||
      this.variant === 'tie_interceptor_181' || this.variant === 'tie_interceptor_royal' || this.variant === 'tie_hunter' ||
      this.variant === 'fo_tie' || this.variant === 'fo_tie_sf' || this.variant === 'fo_tie_interceptor' || this.variant === 'fo_tie_bomber' ||
      this.variant === 'clawcraft' || this.variant === 'vulture' || this.variant === 'vulture_tpm' || this.variant === 'tridroid' || this.variant === 'nantex'
    ) {
      this.game.audio.tieLaser();
    } else if (
      this.variant === 'ywing' || this.variant === 'btlb_ywing' || this.variant === 'uwing' || this.variant === 'bwing' ||
      this.variant === 'yt1300' || this.variant === 'lambda' || this.variant === 'cis_shuttle' || this.variant === 'hyena' ||
      this.variant === 'arc170' || this.variant === 'firespray' || this.variant === 'laat' || this.variant === 'nu_shuttle' ||
      this.variant === 'tie_reaper' || this.variant === 'assault_gunboat' || this.variant === 'missile_boat' || this.variant === 'vt49' ||
      this.variant === 'skipray' || this.variant === 'gauntlet' || this.variant === 't6_shuttle' || this.variant === 'naboo_cruiser' ||
      this.variant === 'sith_bomber' || this.variant === 'sith_fury' || this.variant === 'vong_gunship'
    ) {
      this.game.audio.heavyLaser();
    } else if (
      (this.variant === 'awing' || this.variant === 'vwing' || this.variant === 'v19' || this.variant === 'n1' ||
        this.variant === 'ewing' || this.variant === 'cloud_car' || this.variant === 'aurek' || this.variant === 'umbaran_fighter' ||
        this.variant === 'sith_fighter' || this.variant === 'sith_interceptor' || this.variant === 'vong_coralskipper' ||
        this.variant === 'delta7' || this.variant === 'delta7b' || this.variant === 'eta2_anakin' || this.variant === 'eta2_obiwan' ||
        this.variant === 'eta2_ahsoka' || this.variant === 'eta2_mace' || this.variant === 'eta2_mustafar' || this.variant === 'eta2_utapau' || this.variant === 'eta2_yoda') &&
      extA.awingLaser
    ) {
      extA.awingLaser();
    } else {
      this.game.audio.xwingLaser();
    }
  }

  private bestLockTarget(): LockableTarget | null {
    const touchBonus = this.isTouchAimActive() ? 0.09 : 0;
    if (this.game.assault?.active) {
      return this.game.assault.bestTarget(this.pos, this.forward, 2350, 0.24 + touchBonus, this.isSecondaryPlayer);
    }
    if (this.game.nonnah?.active) {
      return this.game.nonnah.bestTarget(this.pos, this.forward, 1600, 0.24 + touchBonus);
    }
    if (this.game.sullust?.active) {
      return this.game.sullust.bestTarget(this.pos, this.forward, 2100, 0.22 + touchBonus);
    }
    if (this.game.corellia?.active) {
      return this.game.corellia.bestTarget(this.pos, this.forward, 1950, 0.22 + touchBonus);
    }
    if (this.game.kile2?.active) {
      return this.game.kile2.bestTarget(this.pos, this.forward, 1950, 0.22 + touchBonus);
    }
    if (this.game.rogue?.active) {
      return this.game.rogue.bestTarget(this.pos, this.forward, 1950, 0.22 + touchBonus);
    }
    if (this.game.jediStarfighter?.active) {
      return this.game.jediStarfighter.bestTarget(this.pos, this.forward, 2150, 0.22 + touchBonus);
    }
    if (this.game.campaign?.active) {
      return this.game.campaign.bestTarget(this.pos, this.forward, 2150, 0.26 + touchBonus);
    }
    if (this.game.space?.inSpace) {
      return this.game.space.bestTarget(this.pos, this.forward, 1500, 0.22 + touchBonus);
    }
    return this.game.enemies.bestTarget(this.pos, this.forward, 1300, 0.18 + touchBonus);
  }

  private updateLockAndAbilities(h: number) {
    if (this.engagedFireHoldT > 0) this.engagedFireHoldT = Math.max(0, this.engagedFireHoldT - h);

    // Update sticky engagedTarget with lead-point hysteresis (never jump to another ship while leading or firing!)
    const boltSpd = 560 + this.speed;
    const curEval =
      this.engagedTarget && this.engagedTarget.alive
        ? this.computeLeadForTarget(this.engagedTarget, boltSpd)
        : null;
    const maxKeepEff = this.engagedFireHoldT > 0 ? 0.58 : 0.46;
    const keepCurrent =
      !!curEval &&
      Math.min(curEval.angle, curEval.hullAngle) < maxKeepEff &&
      curEval.hullAngle < 0.85 &&
      curEval.dist <= 2150;

    if (!keepCurrent) {
      const fresh = this.rawLeadPoint(boltSpd);
      this.engagedTarget = fresh && fresh.target.alive ? fresh.target : null;
      this.engagedSwitchCand = null;
      this.engagedSwitchDwellT = 0;
    } else if (curEval && this.engagedFireHoldT <= 0) {
      // Only switch away from an actively tracked target if player stops firing and intentionally centers nose (<5.5 deg) onto a new ship for >0.35s
      const curEff = Math.min(curEval.angle, curEval.hullAngle);
      const candLead = this.rawLeadPoint(boltSpd);
      if (candLead && candLead.target !== this.engagedTarget && candLead.target.alive) {
        const candEval = this.computeLeadForTarget(candLead.target, boltSpd);
        if (candEval && candEval.hullAngle < 0.095 && candEval.hullAngle < curEff * 0.42) {
          if (this.engagedSwitchCand === candLead.target) {
            this.engagedSwitchDwellT += h;
            if (this.engagedSwitchDwellT >= 0.35) {
              this.engagedTarget = candLead.target;
              this.engagedSwitchCand = null;
              this.engagedSwitchDwellT = 0;
            }
          } else {
            this.engagedSwitchCand = candLead.target;
            this.engagedSwitchDwellT = 0;
          }
        } else {
          this.engagedSwitchCand = null;
          this.engagedSwitchDwellT = 0;
        }
      } else {
        this.engagedSwitchCand = null;
        this.engagedSwitchDwellT = 0;
      }
    } else {
      this.engagedSwitchCand = null;
      this.engagedSwitchDwellT = 0;
    }

    if (this.usesTargetLock) {
      const touchBonus = this.isTouchAimActive() ? 0.09 : 0;
      const maxLockAng = 0.28 + touchBonus;
      const stickyLockValid =
        curEval &&
        this.engagedTarget === curEval.target &&
        curEval.target.alive &&
        Math.min(curEval.angle, curEval.hullAngle) < maxLockAng &&
        curEval.hullAngle < 0.55;
      const cand = stickyLockValid ? curEval!.target : this.bestLockTarget();
      if (cand && cand.alive) {
        if (cand === this.lock.target) {
          this.lock.t = Math.min(1, this.lock.t + h * (this.isTouchAimActive() ? 4.2 : 3.5));
        } else {
          this.lock.target = cand;
          this.lock.t = 0.45;
        }
      } else {
        this.lock.target = null;
        this.lock.t = 0;
      }
    } else {
      this.lock.target = null;
      this.lock.t = 0;
    }

    if (this.slot2Queued) {
      this.slot2Queued = false;
      this.tryActivateSlot(2);
    }
    if (this.slot3Queued) {
      this.slot3Queued = false;
      this.tryActivateSlot(3);
    }

    // Staggered Concussion Salvo / LAAT 16-rocket Micro-Missile Pod Swarm queue
    if (this.salvoLeft > 0) {
      this.salvoTimer -= h;
      if (this.salvoTimer <= 0) {
        this.salvoLeft--;
        this.salvoSide = -this.salvoSide;
        if (this.variant === 'laat') {
          this.salvoTimer = 0.055;
          this.launchLaatMicroMissile(this.salvoSide, this.salvoLeft);
        } else {
          this.salvoTimer = 0.13;
          const tgt = this.salvoTarget && this.salvoTarget.alive
            ? this.salvoTarget
            : (this.lock.target && this.lock.target.alive ? this.lock.target : null);
          this.launchConcussionWarhead(tgt, this.salvoSide * 1.15);
        }
      }
    }

    // Active CIS Buzz-Droid Sabotage Swarms sawing enemy hulls over 4 seconds
    for (let i = this.buzzSwarms.length - 1; i >= 0; i--) {
      const sw = this.buzzSwarms[i];
      if (!sw.target.alive || sw.timeLeft <= 0) {
        this.buzzSwarms.splice(i, 1);
        continue;
      }
      sw.timeLeft -= h;
      sw.tickAcc += h;
      if (sw.tickAcc >= 0.40) {
        sw.tickAcc -= 0.40;
        this.game.fx.burst(sw.target.pos, 0xffcc38, 12, 10, { life: 0.24, gravity: 0 });
        this.game.fx.burst(sw.target.pos, 0x58e8ff, 8, 8, { life: 0.20, gravity: 0 });
        (this.game.audio as unknown as { buzzDroidLatch?: (at?: THREE.Vector3) => void }).buzzDroidLatch?.(sw.target.pos);
        this.game.damagePointFromPlayer(sw.target.pos, 11.5, false);
      }
    }

    // B-Wing Composite Superlaser Beam continuous ray-damage ticks
    if (this.isAbilityActive('composite_beam')) {
      this.compBeamDmgAcc += h;
      if (this.compBeamDmgAcc >= 0.075) {
        this.compBeamDmgAcc -= 0.075;
        const isLaat = this.variant === 'laat';
        const bScale = CANON_SHIP_GLB_SCALE.bwing ?? 1.0;
        const focalWorld = isLaat
          ? _v3.set(0, -1.75, 11.2).applyQuaternion(this.q).add(this.pos)
          : _v3.set(0, -1.6 * bScale, 7.6 * bScale).applyQuaternion(this.q).add(this.pos);
        const hitPt = new THREE.Vector3();
        const res = this.game.tracePlayerBeam(focalWorld, this.forward, 380, 20.5, hitPt);
        if (res.hit) {
          this.game.fx.burst(hitPt, 0x4eff7a, 10, 14, { life: 0.22, gravity: 0 });
          this.game.fx.burst(hitPt, 0xffaa38, 6, 9, { life: 0.16, gravity: 0 });
        }
      }
    }
  }

  private tryActivateSlot(slotNum: 1 | 2 | 3) {
    const slotSpec = slotNum === 1 ? this.abilities.slot1 : slotNum === 2 ? this.abilities.slot2 : this.abilities.slot3;
    const def = SHIP_ABILITY_DEFS[slotSpec.id];
    const cd = slotNum === 1 ? this.slot1CD : slotNum === 2 ? this.slot2CD : this.slot3CD;
    const act = slotNum === 1 ? this.slot1ActiveT : slotNum === 2 ? this.slot2ActiveT : this.slot3ActiveT;
    if (cd > 0 || act > 0) return;

    const maxCd = this.slotMaxCooldown(slotSpec);
    const setTimers = (duration: number, cooldown: number) => {
      if (slotNum === 1) {
        this.slot1ActiveT = duration;
        this.slot1CD = cooldown;
      } else if (slotNum === 2) {
        this.slot2ActiveT = duration;
        this.slot2CD = cooldown;
      } else {
        this.slot3ActiveT = duration;
        this.slot3CD = cooldown;
      }
    };

    const extA = this.game.audio as unknown as {
      astromechChirp?: () => void;
      shieldSurge?: () => void;
      ecmPulse?: () => void;
      heatSinkVent?: () => void;
      weaponOvercharge?: () => void;
      compositeBeamFire?: () => void;
      ionCannonFire?: () => void;
      forceLightningArc?: () => void;
      buzzDroidLatch?: (at?: THREE.Vector3) => void;
    };
    const locked = this.lock.target && this.lock.target.alive ? this.lock.target : null;

    switch (slotSpec.id) {
      case 'astromech_repair': {
        setTimers(def.duration, maxCd);
        this.damagedEngineIdx = -1;
        this.damageFireSprite.visible = false;
        this.hull = Math.min(this.spec.maxHull, this.hull + this.spec.maxHull * 0.45);
        this.shields = Math.min(this.spec.maxShields, this.shields + this.spec.maxShields * 0.55);
        if (this.occupied) {
          this.game.input.rumble(135, 0.28, 0.36);
          this.game.hud.flare('#4ef59a', 0.30, 0.5, 0.5, 0.34);
          extA.astromechChirp?.();
        }
        this.triggerAuraRing(0x4ef59a);
        break;
      }
      case 'shield_surge': {
        setTimers(def.duration, maxCd);
        this.shields = this.spec.maxShields * 1.60;
        if (this.occupied) {
          this.game.input.rumble(155, 0.35, 0.46);
          this.game.hud.flare('#52dcff', 0.34, 0.5, 0.5, 0.34);
          extA.shieldSurge?.();
        }
        this.triggerAuraRing(0x52dcff);
        break;
      }
      case 'ecm_jammer': {
        setTimers(def.duration, maxCd);
        if (this.occupied) {
          this.game.input.rumble(125, 0.26, 0.32);
          this.game.hud.flare('#9fa8ff', 0.30, 0.5, 0.5, 0.32);
          extA.ecmPulse?.();
        }
        this.game.fx.burst(this.pos, 0x9fa8ff, 22, 16, { life: 0.36, gravity: 0 });
        this.triggerAuraRing(0x9fa8ff);
        break;
      }
      case 'stygium_cloak': {
        setTimers(def.duration, maxCd);
        this.cloakUnshimmerT = 0;
        if (this.occupied) {
          this.game.input.rumble(145, 0.30, 0.38);
          this.game.hud.flare('#b488ff', 0.36, 0.5, 0.5, 0.36);
          extA.ecmPulse?.();
        }
        this.game.fx.burst(this.pos, 0xb488ff, 24, 14, { life: 0.36, gravity: 0 });
        break;
      }
      case 'jedi_focus': {
        setTimers(def.duration, maxCd);
        this.heat = 0;
        this.overheated = false;
        if (this.occupied) {
          this.game.input.rumble(135, 0.28, 0.38);
          this.game.hud.flare('#7cf2ff', 0.34, 0.5, 0.5, 0.32);
          extA.shieldSurge?.();
        }
        this.triggerAuraRing(0x7cf2ff);
        break;
      }
      case 'seismic_charge': {
        setTimers(def.duration, maxCd);
        this.dropSeismicCharge();
        break;
      }
      case 'heat_sink': {
        setTimers(def.duration, maxCd);
        this.heat = 0;
        this.overheated = false;
        if (this.occupied) {
          this.game.input.rumble(110, 0.24, 0.30);
          this.game.hud.flare('#ffd454', 0.26, 0.5, 0.5, 0.26);
          extA.heatSinkVent?.();
        }
        break;
      }
      case 'weapon_overcharge': {
        setTimers(def.duration, maxCd);
        this.heat = 0;
        this.overheated = false;
        if (this.occupied) {
          this.game.input.rumble(165, 0.38, 0.52);
          this.game.hud.flare('#ff6e48', 0.32, 0.5, 0.5, 0.30);
          extA.weaponOvercharge?.();
        }
        break;
      }
      case 'composite_beam': {
        setTimers(def.duration, maxCd);
        this.compBeamDmgAcc = 0.075;
        if (this.occupied) {
          this.game.input.rumble(260, 0.52, 0.78);
          this.game.hud.flare('#48ff7a', 0.42, 0.5, 0.5, 0.38);
          extA.compositeBeamFire?.();
        }
        this.ensureCompositeBeamFx();
        break;
      }
      case 'ion_cannon': {
        setTimers(def.duration, maxCd);
        this.heat = 0;
        this.overheated = false;
        if (this.occupied) {
          this.game.input.rumble(175, 0.38, 0.54);
          this.game.hud.flare('#42dcff', 0.36, 0.5, 0.5, 0.34);
          if (extA.ionCannonFire) extA.ionCannonFire();
          else extA.shieldSurge?.();
        }
        this.triggerAuraRing(0x42dcff);
        break;
      }
      case 'proton_torpedo': {
        setTimers(0, maxCd);
        this.fireProtonTorpedo(locked, 0, 115);
        break;
      }
      case 'dual_torpedo': {
        setTimers(0, maxCd);
        this.fireProtonTorpedo(locked, -1.15, 88);
        this.fireProtonTorpedo(locked, 1.15, 88);
        break;
      }
      case 'missile_barrage': {
        setTimers(def.duration, maxCd);
        this.salvoTarget = locked;
        this.salvoSide = 1;
        if (this.variant === 'laat') {
          // LAAT/i Micro-Missile Pod Swarm: 16 small post-launch auto-seeking rockets (~40% fighter HP each!)
          this.launchLaatMicroMissile(-1, 15);
          this.salvoLeft = 15;
          this.salvoTimer = 0.055;
          this.game.hud.toast('Micro-Missile Pod Swarm away!', '#ffaa44');
        } else {
          this.launchConcussionWarhead(locked, -1.15);
          this.salvoLeft = 2;
          this.salvoTimer = 0.13;
        }
        break;
      }
      case 'buzz_droid_rocket': {
        setTimers(0, maxCd);
        this.fireBuzzDroidPod(locked);
        break;
      }
      case 'force_lightning': {
        setTimers(def.duration, maxCd);
        if (
          this.game.jediStarfighter?.active &&
          this.game.jediStarfighter.triggerForceLightning(this)
        ) {
          extA.forceLightningArc?.();
        } else {
          this.castUniversalForceLightning();
          extA.forceLightningArc?.();
        }
        break;
      }
      case 'tow_cable': {
        if (this.game.assault?.active && this.game.assault.tryStartTowCable(this)) {
          setTimers(0, maxCd);
          this.towing = true;
          this.clearBuzzDroids();
        } else {
          // No walker in tow range: fire the harpoon as a straight kinetic shot
          setTimers(0, 3.0);
          this.fireHarpoonShot();
        }
        break;
      }
      default:
        break;
    }
  }

  /**
   * Automatic defensive gunner turret (ARC-170 aft tail gunner, Y-Wing dorsal SW-4 Ion Cannon, Lambda Shuttle aft laser cannon):
   * Scans enemy ships in the turret's firing arc, firing low-accuracy suppressive bursts while simply
   * flying around (~9-12% hit rate) and ramping up lead precision, fire cadence, and cone tightness
   * (~75-82% hit rate) when an enemy starfighter is actively following on your six.
   */
  private aimTailTurretTowardWorldDir(worldDir: THREE.Vector3, h: number, instant = false): void {
    if (!this.tailTurretYawNode || !this.tailTurretPitchNode) return;
    _q.copy(this.q).invert();
    _v.copy(worldDir).normalize().applyQuaternion(_q);
    // Barrels point along local -Z at yaw=0, pitch=0; pitch > 0 elevates upward (+Y)
    const targetYaw = clamp(Math.atan2(-_v.x, Math.max(0.08, -_v.z)), -1.42, 1.42);
    const horiz = Math.hypot(_v.x, _v.z);
    const minPitch = this.variant === 'lambda' ? -0.48 : -0.22;
    const maxPitch = this.variant === 'lambda' ? 1.15 : 1.32;
    const targetPitch = clamp(Math.atan2(_v.y, Math.max(0.08, horiz)), minPitch, maxPitch);
    if (instant) {
      this.tailAimYaw = targetYaw;
      this.tailAimPitch = targetPitch;
    } else {
      this.tailAimYaw = damp(this.tailAimYaw, targetYaw, 11.5, h);
      this.tailAimPitch = damp(this.tailAimPitch, targetPitch, 11.5, h);
    }
    this.tailTurretYawNode.rotation.y = this.tailAimYaw;
    this.tailTurretPitchNode.rotation.x = this.tailAimPitch;
    this.tailTurretYawNode.updateMatrixWorld(true);
  }

  private updateTailTurret(h: number) {
    this.tailCD -= h;
    if (this.tailAimHoldT > 0) this.tailAimHoldT = Math.max(0, this.tailAimHoldT - h);
    _ttShipFwd.set(0, 0, 1).applyQuaternion(this.q);
    _ttShipUp.set(0, 1, 0).applyQuaternion(this.q);
    const isYWingIon = this.variant === 'ywing';
    const isLambdaTail = this.variant === 'lambda';
    const isLaatBubble = this.variant === 'laat';

    const maxRange = isLaatBubble ? 640 : 580;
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
      if (isLaatBubble) {
        // LAAT/i twin wingtip green composite-beam bubble turrets have wide 360-deg coverage around the gunship!
        if (dist > maxRange) return;
      } else if (isYWingIon) {
        // Y-Wing dorsal 360-deg SW-4 Ion Cannon covers aft + upper-dorsal hemisphere without shooting through its own hull
        const inAftArc = aftDot >= 0.16 && upDot >= -0.48;
        const inDorsalArc = upDot >= 0.16 && aftDot >= -0.62;
        if (!inAftArc && !inDorsalArc) return;
      } else if (isLambdaTail) {
        if (aftDot < 0.15) return;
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

      const arcScore = isLaatBubble ? 0.65 : isYWingIon ? Math.max(aftDot, upDot * 0.72) : aftDot;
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
      this.game.assault.visitEnemyShips(evaluate, this.isSecondaryPlayer);
    } else if (this.game.nonnah?.active) {
      this.game.nonnah.visitEnemyShips(evaluate);
    } else if (this.game.sullust?.active) {
      this.game.sullust.visitEnemyShips(evaluate);
    } else if (this.game.corellia?.active) {
      this.game.corellia.visitEnemyShips(evaluate);
    } else if (this.game.kile2?.active) {
      this.game.kile2.visitEnemyShips(evaluate);
    } else if (this.game.rogue?.active) {
      this.game.rogue.visitEnemyShips(evaluate);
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
      if (this.tailTurretYawNode && this.tailTurretPitchNode && this.tailAimHoldT <= 0) {
        this.tailAimYaw = damp(this.tailAimYaw, 0, 5.0, h);
        this.tailAimPitch = damp(this.tailAimPitch, 0.04, 5.0, h);
        this.tailTurretYawNode.rotation.y = this.tailAimYaw;
        this.tailTurretPitchNode.rotation.x = this.tailAimPitch;
      }
      return;
    }

    this.tailFollowLevel = clamp(
      damp(this.tailFollowLevel, bestInstFollow, bestInstFollow >= this.tailFollowLevel ? 2.4 : 3.4, h),
      0,
      1,
    );
    const effFollow = this.tailFollowLevel;

    // Continuously slew the 3D rear turret barrels to track the active target even between bursts
    if (this.tailTurretYawNode && this.tailTurretPitchNode && this.tailAimHoldT <= 0) {
      _ttAimDir.copy(_ttBestPos).sub(this.pos);
      if (_ttAimDir.lengthSq() > 1e-4) {
        this.aimTailTurretTowardWorldDir(_ttAimDir, h, false);
      }
    }

    if (this.tailCD > 0) return;

    if (this.tailBurstLeft <= 0) {
      this.tailBurstLeft = effFollow > 0.5 ? 3 : 2;
    }
    this.tailBurstLeft--;
    if (this.tailBurstLeft > 0) {
      this.tailCD = isLaatBubble ? 0.11 : isYWingIon ? 0.135 : 0.125;
    } else {
      const basePause = isLaatBubble ? lerp(0.55, 0.26, effFollow) : lerp(1.05, 0.50, effFollow);
      this.tailCD = basePause * (0.88 + Math.random() * 0.24);
    }

    if (this.tailOffsets.length > 0) {
      this.tailBarrel = (this.tailBarrel + 1) % this.tailOffsets.length;
      if (this.tailMuzzleNodes[this.tailBarrel]) {
        this.group.updateMatrixWorld(true);
        this.tailMuzzleNodes[this.tailBarrel].getWorldPosition(_ttMuzzle);
      } else {
        _ttMuzzle.copy(this.tailOffsets[this.tailBarrel]).applyQuaternion(this.q).add(this.pos);
      }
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

    if (isLaatBubble) {
      // Twin wingtip bubble ball-turrets can fire freely across lateral/forward/aft arcs
    } else if (isYWingIon) {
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

    // Snap the physical 3D ARC-170 rear barrels directly into the actual firing direction & re-read exact barrel tip!
    if (this.tailTurretYawNode && this.tailTurretPitchNode) {
      this.aimTailTurretTowardWorldDir(_ttShotVel, h, true);
      this.tailAimHoldT = 0.42;
      if (this.tailMuzzleNodes[this.tailBarrel]) {
        this.tailMuzzleNodes[this.tailBarrel].getWorldPosition(_ttMuzzle);
      }
    }
    _ttShotVel.multiplyScalar(boltSpeed);

    const boltColor = isLaatBubble ? 0x48ff70 : isYWingIon ? 0x4ce0ff : this.spec.laserColor;
    this.game.bolts.fire(_ttMuzzle, _ttShotVel, this.boltTeam, {
      color: boltColor,
      damage: isLaatBubble ? 9.5 : isYWingIon ? 8.0 : 7.5,
      life: 1.55,
      length: isLaatBubble ? 7.8 : isYWingIon ? 4.8 : 4.6,
      width: isLaatBubble ? 2.1 : isYWingIon ? 1.65 : 1.45,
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

  private fireProtonTorpedo(t: LockableTarget | null, lateralOffset = 0, damage = 115) {
    const muzzle = new THREE.Vector3(lateralOffset, -0.55, 2.2).applyQuaternion(this.q).add(this.pos);
    this.game.bolts.fire(muzzle, this.forward.multiplyScalar(this.speed + 150), this.boltTeam, {
      kind: 'missile',
      ordnanceKind: lateralOffset !== 0 ? 'heavy_torp' : 'torpedo',
      color: 0x48dcff,
      tailColor: 0x62e8ff,
      trailColor: 0x70f0ff,
      scale: lateralOffset !== 0 ? 0.90 : 1.0,
      damage,
      life: 7,
      homing: t ? { target: t, turn: 3.6 } : undefined,
    });
    if (this.occupied) this.inp.rumble(220, 0.45, 0.72);
    this.game.audio.protonTorpedo();
  }

  private launchConcussionWarhead(t: LockableTarget | null, lateralOffset: number) {
    const muzzle = new THREE.Vector3(lateralOffset, -0.5, 2.1).applyQuaternion(this.q).add(this.pos);
    const vel = this.forward.multiplyScalar(this.speed + 165);
    this.game.bolts.fire(muzzle, vel, this.boltTeam, {
      kind: 'missile',
      ordnanceKind: 'rocket',
      color: 0xff8428,
      tailColor: 0xffaa44,
      trailColor: 0xff9238,
      scale: 0.78,
      damage: 60,
      life: 6.5,
      homing: t ? { target: t, turn: 3.9 } : undefined,
    });
    if (this.occupied) this.inp.rumble(150, 0.34, 0.52);
    this.game.audio.protonTorpedo();
  }

  /**
   * LAAT/i Dorsal Micro-Missile Pod Swarm:
   * Launches many small rockets (~40% starfighter HP damage each, so 2-3 hits kill a fighter)
   * that fan outward from the twin dorsal launcher pods and autonomously seek nearby enemy targets AFTER launch!
   */
  private launchLaatMicroMissile(side: number, idx: number) {
    const podX = side * 1.51 + (Math.random() - 0.5) * 0.45;
    const podY = 2.86 + (Math.random() - 0.5) * 0.35;
    const podZ = 1.95;
    const muzzle = new THREE.Vector3(podX, podY, podZ).applyQuaternion(this.q).add(this.pos);
    // Fan outward in an energetic Macross / Clone Wars missile-pod arc before seekers lock on!
    const spreadX = side * (0.14 + Math.random() * 0.24) + (Math.random() - 0.5) * 0.14;
    const spreadY = 0.08 + Math.random() * 0.22;
    const launchDir = new THREE.Vector3(spreadX, spreadY, 1.0).normalize().applyQuaternion(this.q);
    const vel = launchDir.multiplyScalar(this.speed + 175 + Math.random() * 30);

    // Distribute across nearby alive enemy targets dynamically after launch
    const seedBias = idx;
    const acquireSeeker = (mPos: THREE.Vector3, mVel: THREE.Vector3): { pos: THREE.Vector3; alive: boolean } | null => {
      const all = this.game.collectEnemyTargets();
      const alive = all.filter((c) => c.alive);
      if (alive.length === 0) return null;
      const mDir = mVel.clone().normalize();
      let best: { pos: THREE.Vector3; alive: boolean } | null = null;
      let bestScore = Infinity;
      for (let i = 0; i < alive.length; i++) {
        const c = alive[(i + seedBias) % alive.length];
        const d = c.pos.distanceTo(mPos);
        if (d > 1350 || d < 6) continue;
        const toC = c.pos.clone().sub(mPos).divideScalar(d);
        const dot = mDir.dot(toC);
        if (dot < -0.15) continue;
        // Slight per-missile deterministic jitter so swarm spreads across multiple enemy fighters!
        const jitter = ((i * 73 + seedBias * 31) % 19) * 14;
        const score = d * (1.25 - 0.45 * dot) + jitter;
        if (score < bestScore) {
          bestScore = score;
          best = c;
        }
      }
      return best;
    };

    this.game.bolts.fire(muzzle, vel, this.boltTeam, {
      kind: 'missile',
      color: 0xffb248,
      tailColor: 0xffd278,
      trailColor: 0xffc864,
      scale: 0.48,
      damage: 26,
      life: 5.8,
      homing: {
        target: null,
        turn: 5.2,
        acquire: acquireSeeker,
        acqCD: 0.14 + (idx % 4) * 0.04,
      },
    });
    if (this.occupied && idx % 3 === 0) this.inp.rumble(75, 0.22, 0.34);
    if (idx % 2 === 0) this.game.audio.protonTorpedo();
  }

  private fireHarpoonShot() {
    const muzzle = new THREE.Vector3(0, -0.35, 2.4).applyQuaternion(this.q).add(this.pos);
    this.game.bolts.fire(muzzle, this.forward.multiplyScalar(this.speed + 260), this.boltTeam, {
      kind: 'missile',
      color: 0xffd27a,
      tailColor: 0xd8c8a0,
      trailColor: 0xcabf9e,
      scale: 0.5,
      damage: 72,
      life: 2.2,
    });
    if (this.occupied) this.inp.rumble(130, 0.4, 0.45);
    this.game.audio.harpoonFire();
  }

  private fireBuzzDroidPod(t: LockableTarget | null) {
    const muzzle = new THREE.Vector3(0, -0.45, 2.2).applyQuaternion(this.q).add(this.pos);
    this.game.bolts.fire(muzzle, this.forward.multiplyScalar(this.speed + 158), this.boltTeam, {
      kind: 'missile',
      color: 0xff2e92,
      tailColor: 0xc858ff,
      trailColor: 0xff3ea0,
      scale: 0.92,
      damage: 64,
      life: 7,
      homing: t ? { target: t, turn: 4.1 } : undefined,
      onHit: (hitPos) => this.attachBuzzDroidSwarm(hitPos, t),
    });
    if (this.occupied) this.inp.rumble(200, 0.42, 0.65);
    this.game.audio.protonTorpedo();
  }

  private attachBuzzDroidSwarm(hitPos: THREE.Vector3, preferred: LockableTarget | null) {
    this.game.fx.burst(hitPos, 0xffcc38, 22, 16, { life: 0.42, gravity: 0 });
    this.game.fx.burst(hitPos, 0xff3ca4, 16, 12, { life: 0.35, gravity: 0 });
    (this.game.audio as unknown as { buzzDroidLatch?: (at?: THREE.Vector3) => void }).buzzDroidLatch?.(hitPos);

    let victim: LockableTarget | null =
      preferred && preferred.alive && preferred.pos.distanceTo(hitPos) < 42 ? preferred : null;
    if (!victim) {
      let bestD = 38;
      for (const cand of this.game.collectEnemyTargets()) {
        if (!cand.alive) continue;
        const d = cand.pos.distanceTo(hitPos);
        if (d < bestD) {
          bestD = d;
          victim = cand;
        }
      }
    }
    if (victim) {
      this.buzzSwarms.push({ target: victim, timeLeft: 4.0, tickAcc: 0 });
    }
  }

  /** Universal Jedi Starfighter Force Lightning chaining across up to 4 targets in ANY combat mode. */
  private castUniversalForceLightning() {
    const fwd = this.forward;
    const nose = this.pos.clone().addScaledVector(fwd, 4.4);
    this.game.fx.burst(nose, 0x92e8ff, 22, 14, { life: 0.32, gravity: 0 });
    if (this.occupied) {
      this.game.input.rumble(190, 0.44, 0.68);
      this.game.hud.flare('#8ce6ff', 0.32, 0.5, 0.5, 0.28);
    }

    const candidates: { t: LockableTarget; score: number }[] = [];
    for (const t of this.game.collectEnemyTargets()) {
      if (!t.alive) continue;
      _v2.copy(t.pos).sub(this.pos);
      const d = _v2.length();
      if (d > 620 || d < 6) continue;
      const dot = _v2.dot(fwd) / d;
      if (dot < 0.26) continue;
      candidates.push({ t, score: dot * 2.1 - d / 620 });
    }
    candidates.sort((a, b) => b.score - a.score);
    const struck = candidates.slice(0, 4).map((c) => c.t);

    if (struck.length === 0) {
      const dummyPos = this.pos.clone().addScaledVector(fwd, 185);
      this.spawnUniversalLightningArc(true, nose, { pos: dummyPos, alive: true }, 0.34);
      return;
    }

    for (let i = 0; i < struck.length; i++) {
      const tgt = struck[i];
      const fromShip = i === 0;
      const origin = fromShip ? nose : struck[i - 1].pos.clone();
      this.spawnUniversalLightningArc(fromShip, origin, tgt, 0.42);
      const dmg = i === 0 ? 96 : 68;
      this.game.fx.burst(tgt.pos, 0x8ad8ff, 20, 12, { life: 0.36, gravity: 0 });
      this.game.damagePointFromPlayer(tgt.pos, dmg, false);
    }
  }

  private spawnUniversalLightningArc(fromShip: boolean, fromPos: THREE.Vector3, target: LockableTarget, maxLife: number) {
    if (!this.lightningCoreMat) {
      this.lightningCoreMat = new THREE.LineBasicMaterial({
        color: 0xf4fbff,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.lightningGlowMat = new THREE.LineBasicMaterial({
        color: 0x58c8ff,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
    }
    const segs = 13;
    const coreGeo = new THREE.BufferGeometry();
    coreGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((segs + 1) * 3), 3));
    const glowGeo = new THREE.BufferGeometry();
    glowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((segs + 1) * 3), 3));
    const core = new THREE.Line(coreGeo, this.lightningCoreMat);
    const glow = new THREE.Line(glowGeo, this.lightningGlowMat!);
    core.frustumCulled = false;
    glow.frustumCulled = false;
    this.game.scene.add(core, glow);
    this.lightningArcs.push({
      core,
      glow,
      fromShip,
      fromPos: fromPos.clone(),
      target,
      life: maxLife,
      maxLife,
      seed: Math.random() * 100,
    });
  }

  private updateUniversalLightningArcs(dt: number) {
    if (this.lightningArcs.length === 0) return;
    const fwd = this.forward;
    for (let i = this.lightningArcs.length - 1; i >= 0; i--) {
      const a = this.lightningArcs[i];
      a.life -= dt;
      if (a.life <= 0) {
        this.game.scene.remove(a.core, a.glow);
        a.core.geometry.dispose();
        a.glow.geometry.dispose();
        this.lightningArcs.splice(i, 1);
        continue;
      }
      const p0 = a.fromShip ? _v2.copy(this.pos).addScaledVector(fwd, 4.2) : a.fromPos;
      const p1 = a.target.pos;
      const segs = 13;
      const cArr = (a.core.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      const gArr = (a.glow.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      const jitter = Math.min(8.5, p0.distanceTo(p1) * 0.055);
      const tPhase = this.game.time * 42 + a.seed;
      for (let s = 0; s <= segs; s++) {
        const f = s / segs;
        const env = Math.sin(f * Math.PI);
        const jx = Math.sin(tPhase + s * 2.7) * jitter * env;
        const jy = Math.cos(tPhase * 1.13 + s * 3.4) * jitter * env;
        const jz = Math.sin(tPhase * 0.87 + s * 4.1) * jitter * env;
        const idx = s * 3;
        const bx = lerp(p0.x, p1.x, f);
        const by = lerp(p0.y, p1.y, f);
        const bz = lerp(p0.z, p1.z, f);
        cArr[idx] = bx + jx;
        cArr[idx + 1] = by + jy;
        cArr[idx + 2] = bz + jz;
        gArr[idx] = bx + jx * 1.45;
        gArr[idx + 1] = by + jy * 1.45;
        gArr[idx + 2] = bz + jz * 1.45;
      }
      a.core.geometry.getAttribute('position').needsUpdate = true;
      a.glow.geometry.getAttribute('position').needsUpdate = true;
    }
  }

  private triggerAuraRing(colorHex: number) {
    if (!this.auraRing) {
      this.auraRingMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.auraRing = new THREE.Mesh(
        new THREE.RingGeometry(3.4, 4.4, 40).rotateX(-Math.PI / 2),
        this.auraRingMat,
      );
      this.group.add(this.auraRing);
    }
    this.auraRingMat!.color.setHex(colorHex);
    this.auraRing.visible = true;
  }

  private ensureCompositeBeamFx(): CompositeBeamFx {
    if (this.compositeBeamFx) {
      this.compositeBeamFx.root.visible = true;
      return this.compositeBeamFx;
    }
    const root = new THREE.Group();
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x38ff6a,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xf4fff2,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const isLaat = this.variant === 'laat';
    const bScale = CANON_SHIP_GLB_SCALE.bwing ?? 1.0;
    const focalLocal = isLaat
      ? new THREE.Vector3(0, -1.75, 11.2)
      : new THREE.Vector3(0, -1.6 * bScale, 7.6 * bScale);
    // Unit-length cylinder along +Z starting at Z=0 -> Z=1 so scale.z sets exact beam length in meters!
    const outerGeo = new THREE.CylinderGeometry(0.46, 0.62, 1, 10, 1, true).rotateX(Math.PI / 2);
    outerGeo.translate(0, 0, 0.5);
    const coreGeo = new THREE.CylinderGeometry(0.18, 0.24, 1, 8, 1, true).rotateX(Math.PI / 2);
    coreGeo.translate(0, 0, 0.5);

    const mainOuter = new THREE.Mesh(outerGeo, outerMat);
    const mainCore = new THREE.Mesh(coreGeo, coreMat);
    mainOuter.position.copy(focalLocal);
    mainCore.position.copy(focalLocal);
    mainOuter.frustumCulled = false;
    mainCore.frustumCulled = false;
    root.add(mainOuter, mainCore);

    // 4 converging emitter feeder beams (LAAT wingtip ball-turrets & chin cannons, or B-Wing cross-foils)
    const emitterPts = isLaat
      ? [
          new THREE.Vector3(-8.82, -1.58, 0.62),
          new THREE.Vector3(8.82, -1.58, 0.62),
          new THREE.Vector3(-0.74, -2.12, 8.38),
          new THREE.Vector3(0.74, -2.12, 8.38),
        ]
      : [
          new THREE.Vector3(-5.15 * bScale, 2.33 * bScale, 3.15 * bScale),
          new THREE.Vector3(5.15 * bScale, 2.33 * bScale, 3.15 * bScale),
          new THREE.Vector3(0.0, 3.85 * bScale, 1.35 * bScale),
          new THREE.Vector3(0.0, -7.72 * bScale, 1.70 * bScale),
        ];
    const feeders: THREE.Mesh[] = [];
    for (const ep of emitterPts) {
      const segVec = focalLocal.clone().sub(ep);
      const len = segVec.length();
      const fg = new THREE.CylinderGeometry(0.13, 0.16, len, 6, 1, true);
      const fm = new THREE.Mesh(fg, outerMat);
      fm.position.copy(ep).addScaledVector(segVec, 0.5);
      fm.quaternion.setFromUnitVectors(UP, segVec.clone().normalize());
      root.add(fm);
      feeders.push(fm);
    }

    const focalGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getShipFireTex(),
        color: 0x82ffa4,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    focalGlow.position.copy(focalLocal);
    focalGlow.scale.set(4.6, 4.6, 1);
    root.add(focalGlow);

    const impactGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getShipFireTex(),
        color: 0xa8ff88,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    impactGlow.scale.set(9.5, 9.5, 1);
    impactGlow.visible = false;
    this.game.scene.add(impactGlow);

    this.model.add(root);
    this.compositeBeamFx = {
      root,
      mainOuter,
      mainCore,
      feeders,
      focalGlow,
      impactGlow,
      outerMat,
      coreMat,
    };
    return this.compositeBeamFx;
  }

  private updateCompositeBeamAndAuras(dt: number) {
    // 1. Holographic ship aura ring (Astromech Repair / Deflector Surge / ECM / Jedi Reflexes)
    if (this.auraRing && this.auraRingMat) {
      const hasAura =
        this.isAbilityActive('astromech_repair') ||
        this.isAbilityActive('shield_surge') ||
        this.isAbilityActive('ecm_jammer') ||
        this.isAbilityActive('ion_cannon') ||
        this.isAbilityActive('jedi_focus');
      this.auraRing.visible = hasAura && this.state === 'flying';
      if (this.auraRing.visible) {
        const wave = (this.game.time * 2.2) % 1;
        this.auraRing.position.set(0, -1.6 + wave * 3.6, 0);
        const sc = 0.78 + Math.sin(wave * Math.PI) * 0.55;
        this.auraRing.scale.setScalar(sc);
        this.auraRingMat.opacity = 0.65 * Math.sin(wave * Math.PI);
      }
    }

    // 2. B-Wing 4-emitter converging Composite Superlaser Beam
    if (this.compositeBeamFx) {
      const beamOn = this.isAbilityActive('composite_beam') && this.state === 'flying';
      this.compositeBeamFx.root.visible = beamOn;
      if (!beamOn) {
        this.compositeBeamFx.impactGlow.visible = false;
      } else {
        const isLaat = this.variant === 'laat';
        const bScale = CANON_SHIP_GLB_SCALE.bwing ?? 1.0;
        const focalWorld = isLaat
          ? _v2.set(0, -1.75, 11.2).applyQuaternion(this.q).add(this.pos)
          : _v2.set(0, -1.6 * bScale, 7.6 * bScale).applyQuaternion(this.q).add(this.pos);
        const hitPt = _v3;
        const res = this.game.tracePlayerBeam(focalWorld, this.forward, 380, 0, hitPt);
        const localLen = Math.max(8, res.length);
        const pulse = 0.88 + Math.sin(this.game.time * 54) * 0.16;
        this.compositeBeamFx.mainOuter.scale.set(pulse, pulse, localLen);
        this.compositeBeamFx.mainCore.scale.set(pulse, pulse, localLen);
        this.compositeBeamFx.focalGlow.scale.setScalar(4.4 * pulse);
        if (res.hit) {
          this.compositeBeamFx.impactGlow.visible = true;
          this.compositeBeamFx.impactGlow.position.copy(hitPt);
          this.compositeBeamFx.impactGlow.scale.setScalar(10.5 * pulse);
        } else {
          this.compositeBeamFx.impactGlow.visible = false;
        }
      }
    }

    this.updateUniversalLightningArcs(dt);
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

          // Devastating 165 m AoE sonic blast damage across ALL combat modes!
          let kills = 0;
          if (this.game.assault?.active) {
            kills = this.game.assault.seismicBlast(p, 165, 280);
          } else {
            for (const tgt of this.game.collectEnemyTargets()) {
              if (tgt.alive && tgt.pos.distanceTo(p) <= 165) {
                this.game.damagePointFromPlayer(tgt.pos, 260, true);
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
    if (this.gearNode) this.gearNode.visible = showGear;
    this.model.traverse((c) => { if (c.name === 'gear') c.visible = showGear; });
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

  applyFoils() {
    for (const fp of this.foilPivots) {
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = lerp(fp.closedAngle, fp.openAngle, this.sfoilOpen);
    }
  }

  /**
   * T-47 airbrakes (top, underside, outer) open strictly while actively decelerating and close
   * back flush once speed settles; all six surfaces also deflect cleanly with steering inputs.
   */
  private animateSpeederSurfaces(dt: number) {
    const flying = this.state === 'flying';
    const activeMove = (flying || this.state === 'landing') && !this.boosting && !this.towing;
    const decelTarget = activeMove && this.speed > 4.5
      ? clamp((-this.speedAccel - 2.0) / 18, 0, 1)
      : 0;
    const pitchCmd = flying ? clamp(this.stick.y * (this.game.invertFlightY ? -1 : 1), -1, 1) : 0;
    const yawCmd = flying ? clamp(this.stick.x * 0.9 + this.rollSmoothed * 0.55 + (this.towing ? this.towBank : 0), -1, 1) : 0;
    const rollCmd = flying ? clamp(this.rollSmoothed + this.stick.x * 0.55 + (this.towing ? this.towBank : 0), -1, 1) : 0;
    if (dt > 0) {
      this.airbrakeVis = damp(this.airbrakeVis, decelTarget, decelTarget > this.airbrakeVis ? 11.5 : 7.0, dt);
      this.flapPitchVis = damp(this.flapPitchVis, pitchCmd, 14, dt);
      this.flapYawVis = damp(this.flapYawVis, yawCmd, 14, dt);
      this.flapRollVis = damp(this.flapRollVis, rollCmd, 14, dt);
    }
    const brake = this.airbrakeVis;
    // Split-airbrake yaw differential: turning left (yaw < 0) opens port flaps; turning right (yaw > 0) opens starboard flaps
    const turnL = clamp(-this.flapYawVis, 0, 1);
    const turnR = clamp(this.flapYawVis, 0, 1);
    // Pulling nose up opens dorsal panels; pushing nose down opens underside panels
    const pitchUp = clamp(-this.flapPitchVis, 0, 1);
    const pitchDown = clamp(this.flapPitchVis, 0, 1);
    // Airflow buffet on open panels
    const buffet = brake * Math.sin(this.game.time * 47) * 0.014 * clamp(this.speed / 60, 0.2, 1.5);
    this.airbrakeL!.rotation.x = clamp(brake * 1.04 + turnL * 0.56 + pitchUp * 0.36 + buffet, 0, 1.16);
    this.airbrakeR!.rotation.x = clamp(brake * 1.04 + turnR * 0.56 + pitchUp * 0.36 - buffet, 0, 1.16);
    if (this.ventralBrakeL) {
      this.ventralBrakeL.rotation.x = -clamp(brake * 1.04 + turnL * 0.56 + pitchDown * 0.36 + buffet, 0, 1.16);
    }
    if (this.ventralBrakeR) {
      this.ventralBrakeR.rotation.x = -clamp(brake * 1.04 + turnR * 0.56 + pitchDown * 0.36 - buffet, 0, 1.16);
    }
    // Outer wing trailing-edge flaps: elevator + aileron steering AND flare open while actively decelerating
    const elev = -this.flapPitchVis * 0.44;
    const ail = this.flapRollVis * 0.50;
    if (this.steerFlapL) this.steerFlapL.rotation.x = clamp(brake * 0.78 + elev - ail, -0.66, 0.98);
    if (this.steerFlapR) this.steerFlapR.rotation.x = clamp(brake * 0.78 + elev + ail, -0.66, 0.98);
  }

  frame(dt: number) {
    const active = this.state !== 'landed' && this.state !== 'destroyed';
    this.boostVis = dt > 0 ? damp(this.boostVis, active && this.boosting ? 1 : 0, 10, dt) : (active && this.boosting ? 1 : 0);

    // Smooth variable-geometry S-foil & wing folding animation
    // (Lambda Shuttle, V-19 Torrent, and Alpha-3 V-Wing only fold wings when landed/parked, never while boosting in flight)
    const holdFoilForHyper = this.occupied && !!this.game.hyperspace?.shouldHoldSfoilsClosed();
    if (this.foilPivots.length > 0) {
      const autoFoldOnBoost = this.variant !== 'lambda' && this.variant !== 'v19' && this.variant !== 'vwing';
      const want = (this.state === 'landed' || this.state === 'landing' || (autoFoldOnBoost && (this.boosting || holdFoilForHyper))) ? 0 : this.sfoilTarget;
      if (dt > 0 && this.occupied && want !== this.lastWantFoil) {
        this.lastWantFoil = want;
        const fAudio = this.game.audio as unknown as {
          sfoilsOpen?: () => void;
          sfoilsClose?: () => void;
          sfoilToggle?: () => void;
        };
        if (want > 0.5) {
          if (fAudio.sfoilsOpen) fAudio.sfoilsOpen();
          else fAudio.sfoilToggle?.();
        } else {
          if (fAudio.sfoilsClose) fAudio.sfoilsClose();
          else fAudio.sfoilToggle?.();
        }
      }
      this.sfoilOpen = dt > 0 ? damp(this.sfoilOpen, want, 5.2, dt) : want;
      this.applyFoils();
    }

    if (this.airbrakeL && this.airbrakeR) this.animateSpeederSurfaces(dt);

    // Vulture Droid: unfold wings smoothly into four crossed-X walker legs on approach/landing, fold back on takeoff
    if (this.vultureStance) {
      const wantStand = this.state === 'landed' || this.state === 'landing' ? 1 : 0;
      if (dt > 0) {
        const stanceStep = dt / (wantStand ? 1.15 : 0.80);
        this.vultureStanceK = wantStand
          ? Math.min(1, this.vultureStanceK + stanceStep)
          : Math.max(0, this.vultureStanceK - stanceStep);
      } else {
        this.vultureStanceK = wantStand;
      }
      this.vultureStance.setStance(this.vultureStanceK, this.game.time);
    }

    // Smoothly animate rotating Canon Astromech Droid Dome (R2-D2, R4-P17, R7-A7, R8-B7, R5)
    if (this.astromechDome && dt > 0) {
      const alertScan =
        this.boosting ||
        this.sinceLastShotT < 0.65 ||
        this.game.time - this.lastHit < 1.3 ||
        this.buzzLatchT > 0;
      animateAstromechDome(this.astromechDome, dt, alertScan);
    }

    // Latched Buzz Droids scuttle, spin circular buzz-saw blades, and throw orange sparks on the wing plating
    if (this.buzzLatchT > 0) {
      const tNow = this.game.time;
      const animateList = (list: LatchedBuzzDroid[]) => {
        for (const d of list) {
          if (!d.root.visible) continue;
          d.root.rotateY(Math.sin(tNow * 2.4 + d.phase) * 1.9 * dt);
          d.sawBlade.rotation.x += dt * 36;
          const fl = Math.abs(Math.sin(tNow * 33 + d.phase * 7)) * Math.abs(Math.sin(tNow * 15 + d.phase));
          d.spark.scale.setScalar(0.35 + fl * 1.65);
          (d.spark.material as THREE.MeshBasicMaterial).opacity = 0.25 + fl * 0.75;
        }
      };
      animateList(this.buzzDroids);
      animateList(this.cockpitBuzzDroids);
    }

    // V38 TIE Phantom Stygium Cloak shimmer while cloaked!
    if (this.variant === 'tie_phantom') {
      const cloaked = this.isAbilityActive('stygium_cloak') && active;
      const cloakOp = cloaked ? 0.18 : 1.0;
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

    // Engine roar audio (passes variant + planetary gravity climb/dive strain pitch!)
    if (!this.isSecondaryPlayer) {
      const soundOn = this.occupied && active && dt > 0;
      const inZeroG =
        !!this.game.space?.inSpace ||
        (!!this.game.assault?.active && (this.game.assault.mapId === 'coruscant' || this.game.assault.mapId === 'death_star'));
      const gravityClimb = inZeroG ? 0 : clamp(this.forward.y, -1, 1);
      this.game.audio.shipEngine(
        soundOn,
        this.speed,
        this.boosting,
        this.variant,
        gravityClimb,
      );
      this.engineSoundOn = soundOn;
    }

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
        const isBarE = !!e.userData?.isHorizontalBar;
        const isBarP = !!p?.userData?.isHorizontalBar;
        const mat = e.material as THREE.MeshBasicMaterial;

        if (i === this.damagedEngineIdx && hullFrac < 0.45) {
          if (hullFrac < 0.24) {
            // Critical hull: primary turbine completely dead & charred ember-red, plume off!
            const ember = 0.25 + Math.max(0, Math.sin(gt * 24)) * 0.45;
            _cDmg.setHex(0x1a1414).lerp(_cB.setHex(0xff5218), ember);
            mat.color.copy(_cDmg);
            if (isBarE) e.scale.set(1, 0.86, 0.86);
            else e.scale.setScalar(0.86);
            if (p) p.visible = false;
            primaryEngineCough = sputterWave1 > 0.55;
          } else {
            // Heavy damage (24..45% hull): turbine cuts out ~48% of the time & sputters dim orange-blue
            const aliveBurst = sputterWave1 > 0.08;
            if (!aliveBurst) {
              mat.color.setHex(0x282022);
              if (isBarE) e.scale.set(1, 0.78, 0.78);
              else e.scale.setScalar(0.78);
              if (p) p.visible = false;
              primaryEngineCough = sputterWave1 < -0.52;
            } else {
              const frac = clamp((sputterWave1 - 0.08) * 1.15, 0.15, 0.72);
              _cDmg.setHex(0xff6b24).lerp(_cA, frac * 0.65);
              mat.color.copy(_cDmg);
              const es = 0.82 + frac * 0.24;
              if (isBarE) e.scale.set(1, es, es);
              else e.scale.setScalar(es);
              if (p) {
                p.visible = true;
                const pr = plumeRad * (0.55 + frac * 0.35);
                p.scale.set(isBarP ? 1 : pr, pr, plumeLen * (0.18 + frac * 0.52));
              }
            }
          }
        } else if (i === secondDamagedIdx) {
          // Critical hull on 3+ engine fighters: a 2nd turbine starts struggling & flickering too!
          const ok = sputterWave2 > -0.18;
          if (!ok) {
            mat.color.setHex(0x2e262c);
            if (isBarE) e.scale.set(1, 0.82, 0.82);
            else e.scale.setScalar(0.82);
            if (p) p.visible = false;
          } else {
            const frac = clamp(0.42 + sputterWave2 * 0.45, 0.25, 0.9);
            _cDmg.setHex(0xff8438).lerp(_cA, frac);
            mat.color.copy(_cDmg);
            const es = nozzleScale * (0.85 + frac * 0.15);
            if (isBarE) e.scale.set(1, es, es);
            else e.scale.setScalar(es);
            if (p) {
              p.visible = true;
              p.scale.set(isBarP ? 1 : plumeRad * 0.82, plumeRad * 0.82, plumeLen * frac);
            }
          }
        } else {
          mat.color.copy(_cA);
          if (isBarE) e.scale.set(1, nozzleScale, nozzleScale);
          else e.scale.setScalar(nozzleScale);
          if (p) {
            p.visible = true;
            p.scale.set(isBarP ? 1 : plumeRad, plumeRad, plumeLen);
          }
        }
      }
      if (this.vultureStance && this.vultureStanceK > 0.35) {
        for (const p of this.plumes) p.visible = false;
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
    this.updateCompositeBeamAndAuras(dt);
    if (this.gearNode) {
      this.gearNode.visible = this.state === 'landed';
    }

    if (!this.occupied || (!this.isSecondaryPlayer && (this.game.sullust?.isLaunchingFromHangar || this.game.jediStarfighter?.isLaunchingFromHangar))) {
      if (this.cockpitRoot) this.cockpitRoot.visible = false;
      this.model.visible = true;
      return;
    }
    if (!this.isSecondaryPlayer) {
      const vrActive = !!this.game.vr?.isActive();
      const mode = vrActive ? 'cockpit' : this.game.shipCamMode;
      this.updateCameraFor(dt, this.game.cam, mode, vrActive);
    }
  }

  /** Toggle interior 3D cockpit vs exterior 3D hull visibility per splitscreen/VR render pass. */
  prepareViewportVisibility(showCockpitInterior: boolean): void {
    if (this.state === 'destroyed') {
      if (this.cockpitRoot) this.cockpitRoot.visible = false;
      this.model.visible = false;
      return;
    }
    if (showCockpitInterior && this.cockpitRoot) {
      this.cockpitRoot.visible = true;
      this.model.visible = false;
    } else {
      if (this.cockpitRoot) this.cockpitRoot.visible = false;
      this.model.visible = true;
    }
  }

  /** Tow-run camera: sits outboard of the speeder so ship, cable and walker legs share the frame, then eases back to chase view. */
  private towCamera(dt: number, cam: CameraRig): void {
    const c = cam.camera;
    if (!this.towCamOn) {
      this.towCamOn = true;
      this.towCamOff.copy(c.position).sub(this.pos);
      this.towCamLook.copy(this.forward).multiplyScalar(44);
    }
    const fwd = this.forward;
    let rate = 4.2;
    if (this.towing) {
      this.towCamOutT = 0.65;
      _v.set(this.pos.x - this.towFocus.x, 0, this.pos.z - this.towFocus.z);
      if (_v.lengthSq() < 1e-4) _v.set(0, 0, 1);
      _v.normalize().multiplyScalar(13).addScaledVector(fwd, -8.5);
      _v.y += 5.5;
      _v2.copy(this.towFocus).sub(this.pos).multiplyScalar(0.5);
    } else {
      this.towCamOutT -= dt;
      rate = 9;
      _v.copy(fwd).multiplyScalar(-this.spec.camDist * 1.12).addScaledVector(this.up, this.spec.camHeight);
      _v2.copy(fwd).multiplyScalar(44);
    }
    const k = 1 - Math.exp(-rate * dt);
    this.towCamOff.lerp(_v, k);
    this.towCamLook.lerp(_v2, k);
    c.position.copy(this.pos).add(this.towCamOff);
    const floor = this.game.phys.floorAt(c.position.x, c.position.z) + 1;
    if (c.position.y < floor) c.position.y = floor;
    c.up.lerp(this.towing ? UP : this.up, 1 - Math.exp(-6 * dt)).normalize();
    c.lookAt(_v.copy(this.pos).add(this.towCamLook));
    const prevFov = c.fov;
    c.fov = damp(c.fov, 70, 6, dt);
    if (Math.abs(c.fov - prevFov) > 0.01) c.updateProjectionMatrix();
    if (!this.towing && this.towCamOutT <= 0) {
      this.towCamOn = false;
      cam.resetUp(); // the chase rig re-seeds from the current heading, matching this pose
    }
  }

  public getCockpitMuzzleFlashIntensity(): number {
    const flashNorm = clamp(this.cockpitMuzzleFlashT / 0.095, 0, 1);
    return flashNorm * flashNorm * 7.5;
  }

  updateCameraFor(
    dt: number,
    cam: CameraRig,
    camMode: 'standard' | 'close' | 'cockpit',
    vrAnchored = false,
  ): void {
    const inHyperTunnel = !this.isSecondaryPlayer && this.occupied && !!this.game.hyperspace?.isInTunnel();
    const useCockpit =
      camMode === 'cockpit' &&
      !this.freeOrbitActive &&
      this.camLookMode === 'normal' &&
      this.state !== 'landed' &&
      this.state !== 'destroyed' &&
      (vrAnchored || !this.towing);
    if (this.cockpitMuzzleFlashT > 0) this.cockpitMuzzleFlashT = Math.max(0, this.cockpitMuzzleFlashT - dt);
    const boostSpan = Math.max(1, this.spec.boostSpeed - this.spec.cruiseMin);
    const speedNorm = clamp((this.speed - this.spec.cruiseMin) / boostSpan, 0, 1.2);
    const boostRush = clamp(this.boostVis * 0.62 + Math.max(0, speedNorm - 0.52) * 0.78, 0, 1);

    if (useCockpit) {
      this.towCamOn = false;
      // Ensure authentic Fate of the Galaxy + 360 VR-augmented 3D cockpit GLB is mounted (already preloaded at start!)
      if (!this.cockpitRequested) {
        void this.preloadCockpit();
      }

      if (cam.camera.near !== 0.04) {
        cam.camera.near = 0.04;
        cam.camera.updateProjectionMatrix();
      }
      const fwd = this.forward, up = this.up;
      if (!vrAnchored) {
        const baseFov = this.zooming ? 36 : 74 + speedNorm * 3.2 + this.boostVis * 6.5 + (inHyperTunnel ? 7 : 0);
        const prevFov = cam.camera.fov;
        cam.camera.fov = damp(cam.camera.fov, baseFov, this.zooming ? 11 : 6.0, dt);
        if (Math.abs(cam.camera.fov - prevFov) > 0.01) cam.camera.updateProjectionMatrix();
      }

      if (this.cockpitRoot) {
        this.model.visible = false;
        this.cockpitRoot.visible = true;
        cam.firstPerson(this.pos, fwd, up, dt);

        // Animate 3D VR HOTAS flight stick / yoke, throttle lever & Jedi Astromech dome live with pilot input!
        updateCockpitVrControls(this.cockpitRoot, this.stick.x, this.stick.y, this.throttle, dt, this.game.time);

        // Rare expressive R2-D2 / R4-P17 astromech droid chirps while flying Jedi Starfighters in cockpit view
        if (
          !this.isSecondaryPlayer &&
          this.state === 'flying' &&
          (this.variant === 'delta7' || this.variant === 'delta7b' || this.variant === 'eta2_anakin' || this.variant === 'eta2_obiwan' || this.variant === 'eta2_ahsoka' || this.variant === 'eta2_mace' || this.variant === 'eta2_mustafar' || this.variant === 'eta2_utapau' || this.variant === 'eta2_yoda')
        ) {
          this.astromechChirpCD -= dt;
          if (this.astromechChirpCD <= 0) {
            this.astromechChirpCD = 19 + Math.random() * 20;
            const mood = this.hull < this.spec.maxHull * 0.42 ? 'alert' : this.boosting ? 'happy' : 'curious';
            this.game.audio.astromechChirp(mood);
          }
        }

        if (vrAnchored) {
          // Strict 1:1 airframe anchoring in VR so 6DoF HMD head tracking leans naturally relative to the cockpit!
          this.cockpitSwayX = 0;
          this.cockpitSwayY = 0;
          this.cockpitRoot.position.copy(this.pos);
          this.cockpitRoot.quaternion.copy(this.q);
        } else {
          // Subtle Squadrons-style G-force pilot head inertia sway on flat monitors
          this.cockpitSwayX = damp(this.cockpitSwayX, -this.stick.x * 0.045, 7, dt);
          this.cockpitSwayY = damp(this.cockpitSwayY, -this.stick.y * 0.032, 7, dt);
          this.cockpitRoot.position.copy(cam.camera.position);
          _q.setFromEuler(_e.set(this.cockpitSwayY, this.cockpitSwayX, -this.stick.x * 0.03, 'XYZ'));
          this.cockpitRoot.quaternion.copy(this.q).multiply(_q);
        }
        if (!this.isSecondaryPlayer) {
          this.game.syncCockpitLights(true, this.cockpitRoot, this.variant, this.spec.laserColor, this.getCockpitMuzzleFlashIntensity());
        }
      } else {
        const isDroidFighter = this.variant === 'vulture' || this.variant === 'vulture_tpm' || this.variant === 'tridroid' || this.variant === 'hyena';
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
    const wantNear = this.game.isInSphericalMode() ? 0.25 : 0.1;
    if (cam.camera.near !== wantNear) {
      cam.camera.near = wantNear;
      cam.camera.updateProjectionMatrix();
    }

    if (this.state === 'landed' || this.state === 'destroyed') {
      if (!this.game.isRespawnPickerOpen()) {
        cam.mouseLook(this.inp as never, this.game.time);
      }
      if (this.game.isInSphericalMode()) {
        const dom = resolveDominantSphericalBody(this.pos, this.game.activeSphericalBodies);
        const sUp = dom ? dom.up : UP;
        cam.orbitSpherical(this.pos.clone().addScaledVector(sUp, 1.5), sUp, this.spec.camDist + 1.5, dt);
      } else {
        cam.resetUp();
        cam.orbit(this.pos.clone().setY(this.pos.y + 1.5), this.spec.camDist + 1.5, dt);
      }
    } else if (this.towing || this.towCamOn) {
      this.towCamera(dt, cam);
    } else if (this.freeOrbitActive) {
      // Free-Orbit Admire Camera: 360-degree spherical view around the flying starship
      const fwd = this.forward;
      const up = this.up;
      const right = _v2.copy(fwd).cross(up).normalize();
      const dist = this.spec.camDist * 1.15 * this.freeOrbitDistMult;
      const cosP = Math.cos(this.freeOrbitPitch);
      const sinP = Math.sin(this.freeOrbitPitch);
      const sinY = Math.sin(this.freeOrbitYaw);
      const cosY = Math.cos(this.freeOrbitYaw);
      _v.copy(this.pos)
        .addScaledVector(fwd, -cosY * cosP * dist)
        .addScaledVector(right, sinY * cosP * dist)
        .addScaledVector(up, sinP * dist);
      const prevFov = cam.camera.fov;
      cam.camera.fov = damp(cam.camera.fov, 64, 7, dt);
      if (Math.abs(cam.camera.fov - prevFov) > 0.01) cam.camera.updateProjectionMatrix();
      cam.camera.position.lerp(_v, 1 - Math.exp(-12 * dt));
      cam.camera.up.lerp(up, 1 - Math.exp(-10 * dt)).normalize();
      cam.camera.lookAt(this.pos);
    } else if (this.camLookMode === 'rear') {
      // D-Pad Down / KeyB: Rear View looking straight back past the tail & rear gunner
      const fwd = this.forward;
      const up = this.up;
      const dist = this.spec.camDist * 1.12;
      _v.copy(this.pos).addScaledVector(fwd, dist * 0.92).addScaledVector(up, this.spec.camHeight * 0.95);
      _v2.copy(this.pos).addScaledVector(fwd, -55);
      const prevFov = cam.camera.fov;
      cam.camera.fov = damp(cam.camera.fov, 72, 9, dt);
      if (Math.abs(cam.camera.fov - prevFov) > 0.01) cam.camera.updateProjectionMatrix();
      cam.camera.position.lerp(_v, 1 - Math.exp(-16 * dt));
      cam.camera.up.lerp(up, 1 - Math.exp(-12 * dt)).normalize();
      cam.camera.lookAt(_v2);
    } else if (this.camLookMode === 'top') {
      // D-Pad Up / KeyN: Top-Down View showcasing the starship dorsal profile & S-foils
      const fwd = this.forward;
      const up = this.up;
      const dist = this.spec.camDist * 1.55;
      _v.copy(this.pos).addScaledVector(up, dist).addScaledVector(fwd, -dist * 0.16);
      const prevFov = cam.camera.fov;
      cam.camera.fov = damp(cam.camera.fov, 66, 9, dt);
      if (Math.abs(cam.camera.fov - prevFov) > 0.01) cam.camera.updateProjectionMatrix();
      cam.camera.position.lerp(_v, 1 - Math.exp(-14 * dt));
      cam.camera.up.lerp(fwd, 1 - Math.exp(-12 * dt)).normalize();
      cam.camera.lookAt(this.pos);
    } else {
      const fwd = this.forward, up = this.up;
      const isCloseCam = camMode === 'close';
      const isTallHull =
        this.variant === 'firespray' ||
        this.variant === 'bwing' ||
        this.variant === 'lambda' ||
        this.variant === 'yt1300' ||
        this.variant === 'ravenclaw';
      const distMult = isCloseCam ? 0.56 : 1.0;
      const heightMult = isCloseCam ? (isTallHull ? 0.84 : 0.66) : 1.0;
      const effDist = this.spec.camDist * distMult;
      const effHeight = this.spec.camHeight * heightMult;
      const baseFov = this.zooming
        ? 38
        : isCloseCam
          ? 68 + speedNorm * 0.8 + this.boostVis * 1.4 + (inHyperTunnel ? 4.5 : 0)
          : 72 + speedNorm * 4.5 + this.boostVis * 8.0 + (inHyperTunnel ? 8 : 0);
      const prevFov = cam.camera.fov;
      cam.camera.fov = damp(cam.camera.fov, baseFov, this.zooming ? 11 : 6.0, dt);
      if (Math.abs(cam.camera.fov - prevFov) > 0.01) cam.camera.updateProjectionMatrix();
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
