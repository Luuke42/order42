import * as THREE from 'three';
import { applyPbrSurface } from '../world/pbrMaterials';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetUrl } from '../core/assetUrl';
import { getBestGamepad, readGamepadState } from '../core/input';
import {
  animateAstromechDome,
  attachCapitalEngineGlows,
  attachVultureWalkerStance,
  buildFotgFighterMesh,
  cloneFotgAnimatedModel,
  cloneFotgModel,
  evictFotgModelsExcept,
  type FiresprayLivery,
  type FotgModelKey,
  loadFotgAnimatedModel,
  loadFotgHangarAsset,
  loadFotgModel,
  preloadFotgModels,
} from '../entities/fotgModels';
import {
  createAatRig,
  createAtAtRig,
  createAtPtRig,
  createAtStRig,
  createAtTeRig,
  createHailfireRig,
  createSpiderDroidRig,
} from '../entities/vehicleRig';
import { buildRogueLiteFighterMesh, type FoilPivot } from '../entities/shipMeshes';
import { buildStaticHangarCloneGuard, updateHangarCloneGuard } from '../entities/cloneTrooper';
import { loadMaceWinduSource, MaceWinduSkin } from '../entities/maceWindu';
import {
  AutoRigController,
  buildAutoRiggedTemplate,
  type AutoRiggedTemplate,
} from '../entities/autoRig';
import {
  CloneP1AotcSkin,
  DroidEnemySkin,
  InquisitorSkin,
  ScoutTrooperSkin,
  ThrawnSkin,
} from '../entities/campaignChars';
import { Saber } from '../entities/humanoid';
import { buildAirspeederMesh, type AirspeederId } from '../modes/coruscantSpeeder';
import { createTythonPlanet } from '../fx/celestialBodies';
import { getPodracerSpec, type PodracerId } from '../vehicles/hover';
import { clonePodracerParts, loadPodracerModel } from '../entities/podracerModels';
import type { ShipVariant } from '../vehicles/ship';
import type { AssaultEra, AssaultFaction, AssaultMapId } from '../modes/starshipAssault';
import {
  buildOgFighterMesh,
  cloneOgModel,
  evictOgModelsExcept,
  isOgShipVariant,
  loadOgModel,
  OG_VARIANT_TO_KEY,
  preloadOgModels,
  type OgModelKey,
} from '../entities/openGalaxyModels';

// ============================================================================
// Showcase Catalog (5 Categories, 83 Entries - STRICTLY ZERO SPOILERS)
// ============================================================================

export type ShowcaseCategoryId = 'starfighters' | 'walkers' | 'speeders' | 'troopers' | 'capitals';

export interface ShowcaseCategoryMeta {
  id: ShowcaseCategoryId;
  name: string;
  subtitle: string;
  accent: string;
  heroItemId: string;
}

export type ShowcaseFeatureId = 'sfoils' | 'airbrakes' | 'engines' | 'livery' | 'action';

export interface ShowcaseItem {
  id: string;
  category: ShowcaseCategoryId;
  name: string;
  faction: string;
  role: string;
  credit: string;
  kind:
    | 'ship'
    | 'fotg_model'
    | 'atte'
    | 'speeder_glb'
    | 'speeder_bike'
    | 'podracer'
    | 'mace_windu'
    | 'delta_commando'
    | 'clone_guard'
    | 'clone_p1_aotc'
    | 'scout_trooper'
    | 'thrawn'
    | 'rc_droid'
    | 'geonosian'
    | 'chiss_inquisitor'
    | 'astromech'
    | 'dc17m'
    | 'og_model';
  shipVariant?: ShipVariant;
  livery?: FiresprayLivery;
  fotgKey?: FotgModelKey;
  ogKey?: OgModelKey;
  astromechKey?: 'droid_r2' | 'droid_r5';
  speederId?: AirspeederId;
  podracerId?: PodracerId;
  cloneVariant?: 'clone_p1' | 'clone_p2';
  commandoId?: 'boss' | 'sev' | 'fixer' | 'scorch';
  droidKind?: 'b1' | 'b2';
  features: readonly ShowcaseFeatureId[];
  actionLabel?: string;
}

export interface ShowcaseAnimState {
  sfoilsOpen: boolean;
  airbrakesOpen: boolean;
  enginesLit: boolean;
  actionActive: boolean;
  sfoilBlend: number;
  airbrakeBlend: number;
}

export interface ShowcaseBuiltModel {
  root: THREE.Group;
  foilPivots: FoilPivot[];
  airbrakeL: THREE.Object3D | null;
  airbrakeR: THREE.Object3D | null;
  ventralBrakeL?: THREE.Object3D | null;
  ventralBrakeR?: THREE.Object3D | null;
  steerFlapL?: THREE.Object3D | null;
  steerFlapR?: THREE.Object3D | null;
  plumes: THREE.Object3D[];
  astromechDome?: THREE.Object3D | null;
  capitalGlowGroup: THREE.Group | null;
  mixer: THREE.AnimationMixer | null;
  animate?: (dt: number, t: number, state: ShowcaseAnimState) => void;
}

const FOTG_CREDIT = '3D Model: Star Wars: Fate of the Galaxy / OpenGalaxy community assets';

export const SHOWCASE_CATEGORIES: readonly ShowcaseCategoryMeta[] = [
  {
    id: 'starfighters',
    name: 'Starfighters',
    subtitle: '45 Old Republic, CW, GCW, Sequel & Vong craft',
    accent: '#68dcff',
    heroItemId: 'ship_starfighter',
  },
  {
    id: 'walkers',
    name: 'Walkers & Ground',
    subtitle: 'AT-AT, AT-TE, AT-ST, AT-PT, AAT & CIS Droids',
    accent: '#ffaa58',
    heroItemId: 'walker_atat',
  },
  {
    id: 'speeders',
    name: 'Speeders & Podracers',
    subtitle: 'Coruscant Airspeeders, Skyhopper, 74-Z & Pods',
    accent: '#ffd866',
    heroItemId: 'speeder_xj6',
  },
  {
    id: 'troopers',
    name: 'Troopers & Heroes',
    subtitle: 'Mace Windu, Delta Squad, Clones, Thrawn & Droids',
    accent: '#c288ff',
    heroItemId: 'char_mace_windu',
  },
  {
    id: 'capitals',
    name: 'Capital Ships & Shuttles',
    subtitle: 'Venators, Star Destroyers, Executor & Lucrehulk',
    accent: '#76f0c8',
    heroItemId: 'cap_venator',
  },
];

const SFOIL_VARIANTS = new Set<ShipVariant>([
  'starfighter',
  'arc170',
  'bwing',
  'uwing',
  'lambda',
  'v19',
  'vwing',
  'eta2_anakin',
  'eta2_obiwan',
  'eta2_ahsoka',
  'eta2_mace',
  'eta2_mustafar',
  'eta2_utapau',
]);

function shipFeatures(v: ShipVariant): ShowcaseFeatureId[] {
  const f: ShowcaseFeatureId[] = [];
  if (SFOIL_VARIANTS.has(v)) f.push('sfoils');
  if (v === 'vulture' || v === 'vulture_tpm') f.push('action');
  if (v === 'snowspeeder') f.push('airbrakes');
  if (v !== 'snowspeeder') f.push('engines');
  if (
    v === 'firespray' ||
    v === 'eta2_anakin' ||
    v === 'eta2_obiwan' ||
    v === 'eta2_ahsoka' ||
    v === 'eta2_mace' ||
    v === 'eta2_mustafar' ||
    v === 'eta2_utapau'
  ) {
    f.push('livery');
  }
  return f;
}

const STARFIGHTER_DEFS: readonly {
  variant: ShipVariant;
  livery?: FiresprayLivery;
  name: string;
  faction: string;
  role: string;
  credit: string;
}[] = [
  { variant: 'starfighter', name: 'T-65B X-Wing', faction: 'Rebel Alliance', role: 'Space Superiority Fighter', credit: FOTG_CREDIT },
  { variant: 'awing', name: 'RZ-1 A-Wing', faction: 'Rebel Alliance', role: 'High-Speed Interceptor', credit: FOTG_CREDIT },
  { variant: 'ywing', name: 'BTL-A4 Y-Wing', faction: 'Rebel Alliance', role: 'Heavy Assault Bomber', credit: FOTG_CREDIT },
  { variant: 'bwing', name: 'A/SF-01 B-Wing', faction: 'Rebel Alliance', role: 'Heavy Assault Starfighter', credit: FOTG_CREDIT },
  { variant: 'uwing', name: 'UT-60D U-Wing', faction: 'Rebel Alliance', role: 'Tactical Gunship / Transport', credit: FOTG_CREDIT },
  { variant: 'ewing', name: 'E-Wing Escort', faction: 'New Republic', role: 'Advanced Escort Fighter', credit: FOTG_CREDIT },
  { variant: 'yt1300', name: 'YT-1300 Corellian Freighter', faction: 'Rebel Alliance', role: 'Modified Light Freighter', credit: FOTG_CREDIT },
  { variant: 'xwing_t70', name: "Black One (Poe Dameron's T-70)", faction: 'Resistance / Alliance Hero', role: 'Stealth T-70 X-Wing Interceptor', credit: FOTG_CREDIT },
  { variant: 'ravenclaw', name: "Raven's Claw", faction: 'Jedi / Rebel Hero', role: 'Fast Corellian Courier', credit: '3D Model: Ravenclaw / Star Wars Asset Pack' },
  { variant: 'snowspeeder', name: 'T-47 Airspeeder (Snowspeeder)', faction: 'Rebel Alliance', role: 'Atmospheric Low-Altitude Striker', credit: FOTG_CREDIT },
  { variant: 'cloud_car', name: 'Storm IV Twin-Pod Cloud Car', faction: 'Bespin Wing Guard', role: 'Atmospheric Patrol Craft', credit: FOTG_CREDIT },
  { variant: 'tie_fighter', name: 'TIE/ln Starfighter', faction: 'Galactic Empire', role: 'Agile Fleet Interceptor', credit: FOTG_CREDIT },
  { variant: 'tie_interceptor', name: 'TIE/in Interceptor', faction: 'Galactic Empire', role: 'High-Speed Strike Interceptor', credit: FOTG_CREDIT },
  { variant: 'tie_bomber', name: 'TIE/sa Bomber', faction: 'Galactic Empire', role: 'Heavy Ordnance Bomber', credit: FOTG_CREDIT },
  { variant: 'tie_phantom', name: 'V38 TIE Phantom', faction: 'Galactic Empire', role: 'Stygium Stealth Fighter', credit: FOTG_CREDIT },
  { variant: 'tie_defender', name: 'TIE/d Defender', faction: 'Galactic Empire', role: 'Shielded Elite Tri-Wing Fighter', credit: FOTG_CREDIT },
  { variant: 'tie_avenger', name: 'TIE/ad Avenger', faction: 'Galactic Empire', role: 'Advanced Prototype Starfighter', credit: FOTG_CREDIT },
  { variant: 'lambda', name: 'Lambda-Class T-4a Shuttle', faction: 'Galactic Empire', role: 'Armed Imperial Command Shuttle', credit: FOTG_CREDIT },
  { variant: 'firespray', livery: 'boba', name: 'Firespray-31 (Boba Fett)', faction: 'Bounty Hunter / Empire', role: 'Patrol & Attack Craft (Slave I)', credit: FOTG_CREDIT },
  { variant: 'firespray', livery: 'jango', name: 'Firespray-31 (Jango Fett)', faction: 'Bounty Hunter / CIS', role: 'Patrol & Attack Craft (Kamino Livery)', credit: FOTG_CREDIT },
  { variant: 'arc170', name: 'ARC-170 Starfighter', faction: 'Galactic Republic', role: 'Heavy Reconnaissance Fighter', credit: FOTG_CREDIT },
  { variant: 'v19', name: 'V-19 Torrent', faction: 'Galactic Republic', role: 'Tri-Wing Assault Fighter', credit: FOTG_CREDIT },
  { variant: 'vwing', name: 'Alpha-3 Nimbus V-Wing', faction: 'Galactic Republic', role: 'High-Speed Escort Interceptor', credit: FOTG_CREDIT },
  { variant: 'z95', name: 'Z-95 Headhunter', faction: 'Galactic Republic', role: 'Multi-Role Starfighter', credit: FOTG_CREDIT },
  { variant: 'n1', name: 'Naboo N-1 Starfighter', faction: 'Royal Naboo / Republic', role: 'Chromium Space Patrol Fighter', credit: FOTG_CREDIT },
  { variant: 'delta7', name: 'Delta-7 Aethersprite', faction: 'Jedi Order', role: 'Jedi Starfighter', credit: '3D Model: "Delta-7" by DrEgguin (Sketchfab, CC BY 4.0) & FotG cockpit' },
  { variant: 'delta7b', name: "Anakin's Delta-7B Aethersprite", faction: 'Jedi Order / Republic', role: 'Clone Wars Jedi Starfighter', credit: '3D Model: Delta-7B Jedi Interceptor + articulated R2-D2 socket & FotG cockpit' },
  { variant: 'eta2_anakin', name: 'Eta-2 Actis (Anakin)', faction: 'Jedi Order', role: 'Jedi Interceptor (Yellow)', credit: '3D Model: "Eta-2" by Rowen Halpern (Sketchfab, CC BY 4.0) & FotG cockpit' },
  { variant: 'eta2_obiwan', name: 'Eta-2 Actis (Obi-Wan)', faction: 'Jedi Order', role: 'Jedi Interceptor (Crimson)', credit: '3D Model: "Eta-2" by Rowen Halpern (Sketchfab, CC BY 4.0) & FotG cockpit' },
  { variant: 'eta2_ahsoka', name: 'Eta-2 Actis (Ahsoka Tano)', faction: 'Jedi Order', role: 'Clone Wars Jedi Interceptor', credit: '3D Model: "Eta-2" by Rowen Halpern (CC BY 4.0), Ahsoka Clone Wars livery' },
  { variant: 'eta2_mace', name: 'Eta-2 Actis (Mace Windu)', faction: 'Jedi Order', role: 'Amethyst Jedi Master Interceptor', credit: '3D Model: "Eta-2" by Rowen Halpern (CC BY 4.0), Mace Windu Royal Amethyst livery' },
  { variant: 'eta2_mustafar', name: 'Eta-2 Actis (Anakin Mustafar)', faction: 'Jedi Order', role: 'Mustafar Emerald-Green Interceptor', credit: '3D Model: "Eta-2" by Rowen Halpern (CC BY 4.0), Anakin Episode III Mustafar livery' },
  { variant: 'eta2_utapau', name: 'Eta-2 Actis (Obi-Wan Utapau)', faction: 'Jedi Order', role: 'Utapau Slate-Blue Interceptor', credit: '3D Model: "Eta-2" by Rowen Halpern (CC BY 4.0), Obi-Wan Utapau Blue livery' },
  { variant: 'eta2_yoda', name: "Yoda's Custom Eta-2 Starfighter", faction: 'Jedi Order', role: 'Grand Master Interceptor', credit: '3D Model: Custom Yoda Eta-2 Starfighter + articulated R2-D2 socket & FotG cockpit' },
  { variant: 'laat', name: 'LAAT/i Coruscant Guard Gunship', faction: 'Galactic Republic', role: 'Heavy Assault Gunship', credit: '3D Model: "Laat Coruscant Corps" by Just Ryk (sketchfab.com/dryk4085, CC BY 4.0)' },
  { variant: 'vulture', name: 'Vulture-Class Droid Fighter', faction: 'Separatist Alliance', role: 'Swarm Droid Starfighter', credit: FOTG_CREDIT },
  { variant: 'vulture_tpm', name: 'Vulture Droid (Trade Federation)', faction: 'Trade Federation', role: 'Episode I Naboo Droid Fighter', credit: FOTG_CREDIT },
  { variant: 'tridroid', name: 'Droid Tri-Fighter', faction: 'Separatist Alliance', role: 'Elite Buzz-Droid Interceptor', credit: FOTG_CREDIT },
  { variant: 'hyena', name: 'Hyena-Class Droid Bomber', faction: 'Separatist Alliance', role: 'Heavy Separatist Bomber', credit: FOTG_CREDIT },
  { variant: 'nantex', name: 'Nantex-Class Territorial Fighter', faction: 'Geonosian / CIS', role: 'Pinpoint Gimbal Starfighter', credit: FOTG_CREDIT },
  { variant: 'cis_shuttle', name: 'Sheathipede / CIS Command Shuttle', faction: 'Separatist Alliance', role: 'Armed Command Transport', credit: FOTG_CREDIT },
  { variant: 'btlb_ywing', name: 'BTL-B Republic Y-Wing', faction: 'Galactic Republic', role: 'Clone Wars Bomber & Ion Striker', credit: FOTG_CREDIT },
  { variant: 'xj_wing', name: 'T-65XJ X-Wing', faction: 'New Republic / Resistance', role: 'Upgraded Space Superiority Fighter', credit: FOTG_CREDIT },
  { variant: 'moldycrow', name: 'Moldy Crow (HWK-290)', faction: 'Rebel Alliance / Kyle Katarn', role: 'Fast Reconnaissance Freighter', credit: FOTG_CREDIT },
  { variant: 'yt2400', name: 'Outrider (YT-2400)', faction: 'Rebel Alliance / Dash Rendar', role: 'Heavily Armed Light Freighter', credit: FOTG_CREDIT },
  { variant: 'ebon_hawk', name: 'Ebon Hawk', faction: 'Old Republic', role: 'Dynamic-Class Republic Freighter', credit: FOTG_CREDIT },
  { variant: 'sith_fury', name: 'Fury-Class Imperial Interceptor', faction: 'Sith Empire (Old Republic)', role: 'Heavy Sith Strike Cruiser', credit: FOTG_CREDIT },
  { variant: 'clawcraft', name: 'Nssis-Class Clawcraft', faction: 'Galactic Empire / Chiss Ascendancy', role: 'Precision Imperial Chiss Fighter', credit: FOTG_CREDIT },
  { variant: 'tie_hunter', name: 'TIE/hu Hunter', faction: 'Galactic Empire', role: 'S-Foil Special Ops Interceptor', credit: FOTG_CREDIT },
  { variant: 'assault_gunboat', name: 'Alpha-Class Xg-1 Star Wing', faction: 'Galactic Empire', role: 'Heavy Shielded Assault Gunboat', credit: FOTG_CREDIT },
  { variant: 'missile_boat', name: 'Cygnus Missile Boat', faction: 'Galactic Empire', role: 'SLAM Overdrive Ordnance Platform', credit: FOTG_CREDIT },
  { variant: 'vong_coralskipper', name: 'Yorik-et Coralskipper', faction: 'Yuuzhan Vong Empire', role: 'Bio-Plating Dovin Basal Fighter', credit: FOTG_CREDIT },
];

export const SHOWCASE_ITEMS: readonly ShowcaseItem[] = [
  // 1. Starfighters (34)
  ...STARFIGHTER_DEFS.map(
    (s): ShowcaseItem => ({
      id: s.livery ? `ship_${s.variant}_${s.livery}` : `ship_${s.variant}`,
      category: 'starfighters',
      name: s.name,
      faction: s.faction,
      role: s.role,
      credit: s.credit,
      kind: 'ship',
      shipVariant: s.variant,
      livery: s.livery,
      features: shipFeatures(s.variant),
      actionLabel: s.variant === 'vulture' || s.variant === 'vulture_tpm' ? 'Walker Mode' : undefined,
    }),
  ),

  // 2. Walkers & Ground (9)
  {
    id: 'walker_atat',
    category: 'walkers',
    name: 'AT-AT Walker',
    faction: 'Galactic Empire',
    role: 'All Terrain Armored Transport',
    credit: FOTG_CREDIT,
    kind: 'fotg_model',
    fotgKey: 'atat',
    features: ['action'],
    actionLabel: 'Walk / Head Sweep',
  },
  {
    id: 'walker_atst',
    category: 'walkers',
    name: 'AT-ST Scout Walker',
    faction: 'Galactic Empire',
    role: 'All Terrain Scout Transport',
    credit: '3D Model: "At-st Gg" by super7 (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 'atst',
    features: ['action'],
    actionLabel: 'Scout Stride',
  },
  {
    id: 'walker_atte',
    category: 'walkers',
    name: 'AT-TE Republic Walker',
    faction: 'Galactic Republic',
    role: 'All Terrain Tactical Enforcer',
    credit: '3D Model: "AT-TE Walker (Animated)" by R3negadeAidan (Sketchfab, CC BY 4.0)',
    kind: 'atte',
    features: ['action'],
    actionLabel: 'Walk Cycle',
  },
  {
    id: 'walker_atpt',
    category: 'walkers',
    name: 'AT-PT Assault Walker',
    faction: 'Galactic Republic / Empire',
    role: 'All Terrain Personal Transport',
    credit: '3D Model: "AT-PT Walker" by Mcflower\'s Creations (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 'atpt',
    features: ['action'],
    actionLabel: 'Assault Stride',
  },
  {
    id: 'ground_aat',
    category: 'walkers',
    name: 'CIS AAT Hover Tank',
    faction: 'Separatist Alliance',
    role: 'Armored Assault Tank',
    credit: '3D Model: "Star Wars AAT" by ARKON-83 (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 'aat',
    features: ['action'],
    actionLabel: 'Turret Sweep & Hover',
  },
  {
    id: 'ground_hailfire',
    category: 'walkers',
    name: 'IG-227 Hailfire Droid',
    faction: 'Separatist Alliance',
    role: 'Wheeled Missile Artillery Droid',
    credit: '3D Model: "Hailfire Droid" by Pedro Valim (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 'hailfire',
    features: ['action'],
    actionLabel: 'Roll & Aim Salvo',
  },
  {
    id: 'ground_homing_spider',
    category: 'walkers',
    name: 'OG-9 Homing Spider Droid',
    faction: 'Separatist Alliance',
    role: 'Heavy Anti-Armor Quadruped Droid',
    credit: '3D Model: "Homing Spider Droid" by Mind Mulch for The Masses (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 'homing_spider',
    features: ['action'],
    actionLabel: 'Laser Tracking Sweep',
  },
  {
    id: 'ground_dwarf_spider',
    category: 'walkers',
    name: 'DSD1 Dwarf Spider Droid',
    faction: 'Separatist Alliance',
    role: 'All-Terrain Recon Artillery Droid',
    credit: '3D Model: "Dwarf Spider Droid" by Mind Mulch for The Masses (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 'dwarf_spider',
    features: ['action'],
    actionLabel: 'Skitter & Aim',
  },
  {
    id: 'ground_vulture_walker',
    category: 'walkers',
    name: 'CIS Vulture Walker',
    faction: 'Separatist Alliance',
    role: 'Articulated Ground-Mode Droid Starfighter',
    credit: '3D Model: Fate of the Galaxy (articulated Vulture Droid walker)',
    kind: 'fotg_model',
    fotgKey: 'vulture',
    features: ['action'],
    actionLabel: 'Prowl Stance',
  },

  // 3. Speeders & Podracers (9)
  {
    id: 'speeder_xj6',
    category: 'speeders',
    name: 'XJ-6 Airspeeder',
    faction: 'Coruscant Civilian / Jedi',
    role: 'Open-Top Sports Airspeeder (Ep. II)',
    credit: '3D Model: "Star Wars: Hunters - XJ-6 Airspeeder" by Zorg_Sinister (Sketchfab, CC BY 4.0)',
    kind: 'speeder_glb',
    speederId: 'xj6',
    fotgKey: 'xj6',
    features: ['engines'],
  },
  {
    id: 'speeder_koro2',
    category: 'speeders',
    name: 'Koro-2 Exodrive',
    faction: 'Bounty Hunter / Zam Wesell',
    role: 'High-Speed Pursuit Airspeeder',
    credit: '3D Model: "Star Wars Galaxies - Koro-2 Exodrive Airspeeder" by Zorg_Sinister (Sketchfab, CC BY 4.0)',
    kind: 'speeder_glb',
    speederId: 'koro2',
    fotgKey: 'koro2',
    features: ['engines'],
  },
  {
    id: 'speeder_t16',
    category: 'speeders',
    name: 'Incom T-16 Skyhopper',
    faction: 'Tatooine / Rebel Pilots',
    role: 'Tri-Wing Atmospheric Airspeeder',
    credit: '3D Model: "Luke\'s T-16 Skyhopper" by LarsH. (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 't16_skyhopper',
    features: ['engines'],
  },
  {
    id: 'speeder_snowspeeder',
    category: 'speeders',
    name: 'T-47 Snowspeeder',
    faction: 'Rebel Alliance',
    role: 'Modified Incom Atmospheric Airspeeder',
    credit: FOTG_CREDIT,
    kind: 'ship',
    shipVariant: 'snowspeeder',
    features: ['airbrakes'],
  },
  {
    id: 'speeder_74z',
    category: 'speeders',
    name: '74-Z Speeder Bike',
    faction: 'Galactic Republic / Empire',
    role: 'High-Speed Repulsor Recon Bike',
    credit: '3D Model: Escape Order 42 Procedural Repulsor Craft',
    kind: 'speeder_bike',
    features: ['engines', 'action'],
    actionLabel: 'Overdrive Hover',
  },
  {
    id: 'pod_anakin',
    category: 'speeders',
    name: "Anakin's Podracer",
    faction: 'Tatooine Boonta Eve',
    role: 'Radon-Ulzer 620C Custom Twin-Turbine',
    credit: '3D Model: Custom AAA Radon-Ulzer 620C Podracer GLB',
    kind: 'podracer',
    podracerId: 'anakin',
    features: ['engines', 'action'],
    actionLabel: 'Energy Binder Surge',
  },
  {
    id: 'pod_sebulba',
    category: 'speeders',
    name: "Sebulba's Podracer",
    faction: 'Malastare / Dug Champion',
    role: 'Collor Pondrat Plug-F Mammoth Split-X',
    credit: '3D Model: Custom AAA Plug-F Mammoth Podracer GLB',
    kind: 'podracer',
    podracerId: 'sebulba',
    features: ['engines', 'action'],
    actionLabel: 'Energy Binder Surge',
  },
  {
    id: 'pod_quadinaros',
    category: 'speeders',
    name: "Ben Quadinaros's Podracer",
    faction: 'Tund / Boonta Eve',
    role: 'BT310 Quadra-Pod Four-Turbine Racer',
    credit: '3D Model: Escape Order 42 Procedural Podracer Craft',
    kind: 'podracer',
    podracerId: 'quadinaros',
    features: ['engines', 'action'],
    actionLabel: 'Energy Binder Surge',
  },
  {
    id: 'pod_gasgano',
    category: 'speeders',
    name: "Gasgano's Podracer",
    faction: 'Troiken / Xexto Racer',
    role: 'Ord Pedrovia Sleek Razor Podracer',
    credit: '3D Model: Escape Order 42 Procedural Podracer Craft',
    kind: 'podracer',
    podracerId: 'gasgano',
    features: ['engines', 'action'],
    actionLabel: 'Energy Binder Surge',
  },
  {
    id: 'pod_teemto',
    category: 'speeders',
    name: "Teemto Pagalies's Podracer",
    faction: 'Moonus Mandel / Veknoid Racer',
    role: 'IPG-X1131 Longtail Gyro-Ring Podracer',
    credit: '3D Model: Custom AAA IPG-X1131 Longtail Podracer GLB',
    kind: 'podracer',
    podracerId: 'teemto',
    features: ['engines', 'action'],
    actionLabel: 'Energy Binder Surge',
  },
  {
    id: 'pod_bumpy',
    category: 'speeders',
    name: "Ark 'Bumpy' Roose's Podracer",
    faction: 'Sump / Boonta Eve Classic',
    role: 'Vokoff-Strood Plug-8G 927 Cluster Array',
    credit: '3D Model: Custom AAA Plug-8G 927 Cluster Podracer GLB',
    kind: 'podracer',
    podracerId: 'bumpy',
    features: ['engines', 'action'],
    actionLabel: 'Energy Binder Surge',
  },

  // 4. Troopers & Heroes (16 - Spoiler-Free Roster)
  {
    id: 'char_mace_windu',
    category: 'troopers',
    name: 'Mace Windu (Jedi Master)',
    faction: 'Jedi High Council',
    role: 'Master of Vaapad Form VII',
    credit: '3D Model: "Mace Windu" by Mind Mulch for The Masses & "Mace Windu - Lightsaber" by denniswelling (CC BY 4.0)',
    kind: 'mace_windu',
    features: ['action'],
    actionLabel: 'Ignite Lightsaber',
  },
  {
    id: 'char_delta_boss',
    category: 'troopers',
    name: 'RC-1138 "Boss"',
    faction: 'Galactic Republic / Delta Squad',
    role: 'Delta Squad Leader -- Katarn Mk.I Commando',
    credit: '3D Model: Delta Squad Katarn Commando Armor (Republic Commando Assets, CC BY 4.0)',
    kind: 'delta_commando',
    commandoId: 'boss',
    features: ['action'],
    actionLabel: 'Fire DC-17m',
  },
  {
    id: 'char_delta_sev',
    category: 'troopers',
    name: 'RC-1207 "Sev"',
    faction: 'Galactic Republic / Delta Squad',
    role: 'Recon & Marksman Specialist',
    credit: '3D Model: Delta Squad Katarn Commando Armor (Republic Commando Assets, CC BY 4.0)',
    kind: 'delta_commando',
    commandoId: 'sev',
    features: ['action'],
    actionLabel: 'Fire DC-17m',
  },
  {
    id: 'char_delta_fixer',
    category: 'troopers',
    name: 'RC-1140 "Fixer"',
    faction: 'Galactic Republic / Delta Squad',
    role: 'Slicer & Tactical Comms Specialist',
    credit: '3D Model: Delta Squad Katarn Commando Armor (Republic Commando Assets, CC BY 4.0)',
    kind: 'delta_commando',
    commandoId: 'fixer',
    features: ['action'],
    actionLabel: 'Fire DC-17m',
  },
  {
    id: 'char_delta_scorch',
    category: 'troopers',
    name: 'RC-1262 "Scorch"',
    faction: 'Galactic Republic / Delta Squad',
    role: 'Demolitions & Anti-Armor Specialist',
    credit: '3D Model: Delta Squad Katarn Commando Armor (Republic Commando Assets, CC BY 4.0)',
    kind: 'delta_commando',
    commandoId: 'scorch',
    features: ['action'],
    actionLabel: 'Fire DC-17m',
  },
  {
    id: 'char_clone_p1',
    category: 'troopers',
    name: 'Clone Trooper (Phase I)',
    faction: 'Galactic Republic',
    role: 'Coruscant Guard Phase I Armor',
    credit: '3D Model: "Clone Trooper Phase1 (Coruscant Guard)" by Admiral Tributon (sketchfab.com/doctor10, CC BY 4.0)',
    kind: 'clone_guard',
    cloneVariant: 'clone_p1',
    features: ['action'],
    actionLabel: 'Combat Stance',
  },
  {
    id: 'char_clone_p1_aotc',
    category: 'troopers',
    name: 'Clone Trooper (Geonosis Phase I)',
    faction: 'Galactic Republic',
    role: 'Grand Army of the Republic Infantry (DC-15A)',
    credit: '3D Model: "Phase I Clone Trooper (AOTC)" (Sketchfab, CC BY 4.0)',
    kind: 'clone_p1_aotc',
    features: ['action'],
    actionLabel: 'Combat Stance',
  },
  {
    id: 'char_clone_p2',
    category: 'troopers',
    name: 'Clone Trooper (Phase II)',
    faction: 'Galactic Republic',
    role: 'Coruscant Guard Phase II Armor',
    credit: '3D Model: "Clone Trooper Phase2 (Coruscant Guard)" by Admiral Tributon (sketchfab.com/doctor10, CC BY 4.0)',
    kind: 'clone_guard',
    cloneVariant: 'clone_p2',
    features: ['action'],
    actionLabel: 'Combat Stance',
  },
  {
    id: 'char_scout_trooper',
    category: 'troopers',
    name: 'Imperial Scout Trooper',
    faction: 'Galactic Empire',
    role: 'Light Recon & Speeder Specialist',
    credit: '3D Model: "Scout Trooper Starwars" by twitte_king (Sketchfab, CC BY 4.0)',
    kind: 'scout_trooper',
    features: ['action'],
    actionLabel: 'Recon Stance',
  },
  {
    id: 'char_thrawn',
    category: 'troopers',
    name: 'Grand Admiral Thrawn',
    faction: 'Galactic Empire',
    role: 'Seventh Fleet Supreme Tactician',
    credit: '3D Model: "Grand Admiral Thrawn" Imperial Officer Uniform (Sketchfab, CC BY 4.0)',
    kind: 'thrawn',
    features: ['action'],
    actionLabel: 'Tactical Briefing',
  },
  {
    id: 'char_b1_droid',
    category: 'troopers',
    name: 'B1 Battle Droid',
    faction: 'Separatist Alliance',
    role: 'Baktoid Infantry Battle Droid',
    credit: '3D Model: "B1 Battle Droid Star Wars" by leoxx300 (sketchfab.com/leoxx300, CC BY 4.0)',
    kind: 'rc_droid',
    droidKind: 'b1',
    features: ['action'],
    actionLabel: 'Combat Pose',
  },
  {
    id: 'char_b2_droid',
    category: 'troopers',
    name: 'B2 Super Battle Droid',
    faction: 'Separatist Alliance',
    role: 'Heavy Armored Wrist-Blaster Droid',
    credit: '3D Model: "Battle Droid B2" by Andres Kuiper (sketchfab.com/kuiperesteve, CC BY 4.0)',
    kind: 'rc_droid',
    droidKind: 'b2',
    features: ['action'],
    actionLabel: 'Wrist-Cannon Stance',
  },
  {
    id: 'char_r2d2',
    category: 'troopers',
    name: 'R2-D2 Astromech Droid',
    faction: 'Galactic Republic / Rebel Alliance',
    role: 'Industrial Automaton R2-Series Astromech',
    credit: '3D Model: R2-D2 Astromech (Articulated PBR & Holographic Optics)',
    kind: 'astromech',
    astromechKey: 'droid_r2',
    features: ['action'],
    actionLabel: 'Alert Scan',
  },
  {
    id: 'char_r5d4',
    category: 'troopers',
    name: 'R5-D4 Astromech Droid',
    faction: 'Tatooine / Rebel Alliance',
    role: 'Industrial Automaton R5-Series Astromech',
    credit: '3D Model: R5-D4 Astromech (3D Scan Remaster & Articulated Cone Head)',
    kind: 'astromech',
    astromechKey: 'droid_r5',
    features: ['action'],
    actionLabel: 'Bad Motivator',
  },
  {
    id: 'char_geonosian',
    category: 'troopers',
    name: 'Geonosian Hive Warrior',
    faction: 'Geonosis / Separatist Alliance',
    role: 'Winged Catacomb Hive Drone',
    credit: '3D Model: Geonosian Warrior (Republic Commando Assets, CC BY 4.0)',
    kind: 'geonosian',
    features: ['action'],
    actionLabel: 'Hive Lunge',
  },
  {
    id: 'char_chiss_inquisitor',
    category: 'troopers',
    name: 'Chiss Inquisitor',
    faction: 'Imperial Inquisitorius',
    role: 'Eleventh Sister - Spinning Double-Blade Hunter',
    credit: '3D Model: "Inquisitor body" by Cyber_Monkey & "Woman Walking" by Arion Digital (Sketchfab, CC BY 4.0)',
    kind: 'chiss_inquisitor',
    features: ['action'],
    actionLabel: 'Spin Ring Saber',
  },
  {
    id: 'gear_dc17m',
    category: 'troopers',
    name: 'DC-17m Commando Blaster',
    faction: 'Republic Commando / Delta Squad',
    role: 'Interchangeable Weapon System',
    credit: '3D Model: "Republic DC-17m Blaster" by witt-commando(RC-3106) (Sketchfab, CC BY 4.0)',
    kind: 'dc17m',
    features: ['action'],
    actionLabel: 'Inspect Barrel',
  },

  // 5. Capital Ships & Shuttles (14)
  {
    id: 'cap_venator',
    category: 'capitals',
    name: 'Venator-class Star Destroyer',
    faction: 'Galactic Republic',
    role: 'Republic Jedi Cruiser',
    credit: FOTG_CREDIT,
    kind: 'fotg_model',
    fotgKey: 'venator',
    features: ['engines'],
  },
  {
    id: 'cap_isd',
    category: 'capitals',
    name: 'Imperial-I Star Destroyer',
    faction: 'Galactic Empire',
    role: 'Kuat Drive Yards Capital Warship',
    credit: FOTG_CREDIT,
    kind: 'fotg_model',
    fotgKey: 'isd',
    features: ['engines'],
  },
  {
    id: 'cap_executor',
    category: 'capitals',
    name: 'Executor Super Star Destroyer',
    faction: 'Galactic Empire',
    role: '19 km Dreadnought Command Ship',
    credit: '3D Model: Custom AAA Executor-Class Super Star Destroyer GLB',
    kind: 'fotg_model',
    fotgKey: 'executor',
    features: ['engines'],
  },
  {
    id: 'cap_lucrehulk',
    category: 'capitals',
    name: 'Lucrehulk Battleship',
    faction: 'Separatist Alliance',
    role: 'Trade Federation Ring Carrier',
    credit: '3D Model: "Lucrehulk Battleship" Orbital Ring-Dock 3D model',
    kind: 'fotg_model',
    fotgKey: 'lucrehulk',
    features: ['engines'],
  },
  {
    id: 'cap_core_ship',
    category: 'capitals',
    name: 'CIS Separatist Core Ship',
    faction: 'Separatist Alliance',
    role: 'Geonosis Planetary Invasion Sphere',
    credit: '3D Model: "Star Wars Separatist Core Ship" by ThrillDaWill (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 'core_ship',
    features: ['engines'],
  },
  {
    id: 'cap_munificent',
    category: 'capitals',
    name: 'Munificent Star Frigate',
    faction: 'Separatist Alliance',
    role: 'Banking Clan Communications Frigate',
    credit: '3D Model: "Munificent-Class Star Frigate (S7 Style)" by lolqeeeeeeeeee / A308 Digital (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 'munificent',
    features: ['engines'],
  },
  {
    id: 'cap_gozanti',
    category: 'capitals',
    name: 'Gozanti Light Cruiser',
    faction: 'Galactic Empire',
    role: 'Armed Freighter & TIE Carrier',
    credit: '3D Model: "Gozanti Light Cruiser" by Cpt.Kirk (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 'gozanti',
    features: ['engines'],
  },
  {
    id: 'cap_sentinel',
    category: 'capitals',
    name: 'Sentinel Landing Craft',
    faction: 'Galactic Empire / Republic',
    role: 'Armored Assault Troop Transport',
    credit: '3D Model: "Sentinel Shuttle (Clone Wars Style)" by IGB (Sketchfab, CC BY 4.0)',
    kind: 'fotg_model',
    fotgKey: 'sentinel_shuttle',
    features: ['engines'],
  },
  {
    id: 'cap_homeone',
    category: 'capitals',
    name: 'MC80 Home One',
    faction: 'Rebel Alliance',
    role: 'Mon Calamari Fleet Command Cruiser',
    credit: FOTG_CREDIT,
    kind: 'fotg_model',
    fotgKey: 'homeone',
    features: ['engines'],
  },
  {
    id: 'cap_nebulonb',
    category: 'capitals',
    name: 'Nebulon-B Frigate',
    faction: 'Rebel Alliance',
    role: 'EF76 Escort & Medical Frigate',
    credit: FOTG_CREDIT,
    kind: 'fotg_model',
    fotgKey: 'nebulonb',
    features: ['engines'],
  },
  {
    id: 'cap_cr90',
    category: 'capitals',
    name: 'CR90 Corvette',
    faction: 'Rebel Alliance',
    role: 'Corellian Blockade Runner',
    credit: FOTG_CREDIT,
    kind: 'fotg_model',
    fotgKey: 'cr90',
    features: ['engines'],
  },
  {
    id: 'cap_arquitens',
    category: 'capitals',
    name: 'Arquitens Cruiser',
    faction: 'Galactic Republic / Empire',
    role: 'Light Command & Patrol Cruiser',
    credit: FOTG_CREDIT,
    kind: 'fotg_model',
    fotgKey: 'arquitens',
    features: ['engines'],
  },
  {
    id: 'cap_shield_gate',
    category: 'capitals',
    name: 'Scarif Shield Gate',
    faction: 'Galactic Empire',
    role: 'Orbital Planetary Deflector Station',
    credit: FOTG_CREDIT,
    kind: 'fotg_model',
    fotgKey: 'shield_gate',
    features: ['engines'],
  },
  {
    id: 'station_death_star_ii',
    category: 'capitals',
    name: 'Death Star II (Endor Orbit)',
    faction: 'Galactic Empire',
    role: 'DS-2 Orbital Battle Station',
    credit: '3D Model: Custom AAA Death Star II Battle Station GLB',
    kind: 'fotg_model',
    fotgKey: 'death_star_ii',
    features: [],
  },
  // Open-Galaxy Capitals & Space Stations
  {
    id: 'cap_providence',
    category: 'capitals',
    name: 'Providence-Class Dreadnought',
    faction: 'Separatist Alliance',
    role: 'CIS Flagship & Carrier',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'providence',
    features: [],
  },
  {
    id: 'cap_recusant',
    category: 'capitals',
    name: 'Recusant-Class Light Destroyer',
    faction: 'Separatist Alliance',
    role: 'Automated Escort Destroyer',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'recusant',
    features: [],
  },
  {
    id: 'cap_victory1',
    category: 'capitals',
    name: 'Victory I Star Destroyer',
    faction: 'Galactic Empire',
    role: 'Heavy Planetary Siege Destroyer',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'victory1',
    features: [],
  },
  {
    id: 'cap_quasar_fire',
    category: 'capitals',
    name: 'Quasar Fire Bulk Carrier',
    faction: 'Galactic Empire / Rebel Alliance',
    role: 'Starfighter Carrier & Repair Bay',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'quasar_fire',
    features: [],
  },
  {
    id: 'cap_finalizer',
    category: 'capitals',
    name: 'Resurgent-Class Star Destroyer',
    faction: 'First Order',
    role: 'Sequel Era Command Dreadnought',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'finalizer',
    features: [],
  },
  {
    id: 'cap_supremacy',
    category: 'capitals',
    name: 'Mega-Class Star Dreadnought (Supremacy)',
    faction: 'First Order',
    role: 'Mobile Command Wing Flagship',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'supremacy',
    features: [],
  },
  {
    id: 'cap_starforge',
    category: 'capitals',
    name: 'Rakatan Star Forge',
    faction: 'Old Republic / Sith Empire',
    role: 'Solar Orbital Automated Shipyard',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'starforge',
    features: [],
  },
  {
    id: 'cap_vong_worldship',
    category: 'capitals',
    name: 'Koros-Strohna Worldship',
    faction: 'Yuuzhan Vong Empire',
    role: 'Living Yorik-Coral Capital Ark',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'vong_worldship',
    features: [],
  },
  // Open-Galaxy Droids
  {
    id: 'droid_fx7',
    category: 'troopers',
    name: 'FX-7 Medical Assistant Droid',
    faction: 'Rebel Alliance / Echo Base',
    role: 'Field Surgical Support Unit',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'droid_fx7',
    features: [],
  },
  {
    id: 'droid_21b',
    category: 'troopers',
    name: '2-1B Surgical Medical Droid',
    faction: 'Rebel Alliance / Medical Frigate',
    role: 'Rebel Trauma Specialist',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'droid_21b',
    features: [],
  },
  {
    id: 'droid_ito',
    category: 'troopers',
    name: 'IT-O Interrogation Probe Droid',
    faction: 'Galactic Empire',
    role: 'Repulsorlift Imperial Probe',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'droid_ito',
    features: [],
  },
  {
    id: 'droid_mk4',
    category: 'troopers',
    name: 'MK-IV Automated Sentry Droid',
    faction: 'Imperial Security / Republic',
    role: 'Patrol Defense Automaton',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'droid_mk4',
    features: [],
  },
  {
    id: 'droid_probe_og',
    category: 'troopers',
    name: 'Viper Arakyd Probe Droid',
    faction: 'Galactic Empire',
    role: 'Long-Range Deep Space Recon',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'droid_probe_og',
    features: [],
  },
  {
    id: 'droid_r4',
    category: 'troopers',
    name: 'R4-P17 Jedi Astromech Droid',
    faction: 'Galactic Republic / Jedi Order',
    role: 'Starfighter Navigation Unit',
    credit: FOTG_CREDIT,
    kind: 'og_model',
    ogKey: 'droid_r4',
    features: [],
  },
];

export function getShowcaseItemsByCategory(cat: ShowcaseCategoryId): ShowcaseItem[] {
  return SHOWCASE_ITEMS.filter((it) => it.category === cat);
}

export function findShowcaseItem(id: string): ShowcaseItem | undefined {
  return SHOWCASE_ITEMS.find((it) => it.id === id);
}

// ============================================================================
// Shared Standalone 3D Display Builders (Podracers, Speeder Bike, Troopers,
// DC-17m, Planetary Globes, Era/Faction Dioramas, Monolith Diorama)
// ============================================================================

let dc17mCache: THREE.Group | null = null;
let dc17mPending: Promise<THREE.Group | null> | null = null;

async function loadDc17mGlb(): Promise<THREE.Group | null> {
  if (dc17mCache) return dc17mCache.clone(true);
  if (!dc17mPending) {
    const loader = new GLTFLoader();
    dc17mPending = loader
      .loadAsync(assetUrl('assets/rc/dc17m.glb'))
      .then((gltf) => {
        const g = new THREE.Group();
        g.add(gltf.scene);
        g.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            const sm = mat as THREE.MeshStandardMaterial;
            if (sm && sm.isMeshStandardMaterial) {
              sm.envMapIntensity = 1.25;
              sm.needsUpdate = true;
            }
          }
        });
        dc17mCache = g;
        return g;
      })
      .catch(() => null);
  }
  const res = await dc17mPending;
  return res ? res.clone(true) : null;
}

const showcaseAutoRigCache = new Map<string, AutoRiggedTemplate>();
const showcaseAutoRigPending = new Map<string, Promise<AutoRiggedTemplate | null>>();

/** Load a static humanoid RC GLB once, normalize upright (+Y up, +Z forward, feet at y=0), and cache its AutoRiggedTemplate. */
async function loadShowcaseAutoRigTemplate(
  cacheKey: string,
  relPath: string,
  targetHeight: number,
  hasWings: boolean,
  isMobile: boolean,
): Promise<AutoRiggedTemplate | null> {
  const cached = showcaseAutoRigCache.get(cacheKey);
  if (cached) return cached;
  let pending = showcaseAutoRigPending.get(cacheKey);
  if (!pending) {
    const loader = new GLTFLoader();
    pending = loader
      .loadAsync(assetUrl(relPath))
      .then((gltf) => {
        const raw = gltf.scene;
        raw.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          m.castShadow = !isMobile;
          m.receiveShadow = !isMobile;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            const sm = mat as THREE.MeshStandardMaterial;
            if (sm && sm.isMeshStandardMaterial) {
              sm.envMapIntensity = Math.min(sm.envMapIntensity ?? 1.0, 1.15);
              sm.needsUpdate = true;
            }
          }
        });
        raw.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(raw);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const scale = targetHeight / Math.max(0.001, size.y);
        const wrap = new THREE.Group();
        raw.scale.multiplyScalar(scale);
        raw.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
        wrap.add(raw);
        wrap.updateMatrixWorld(true);

        const tpl = buildAutoRiggedTemplate(wrap, {
          cacheKey,
          hasWings,
        });
        showcaseAutoRigCache.set(cacheKey, tpl);
        return tpl;
      })
      .catch(() => null);
    showcaseAutoRigPending.set(cacheKey, pending);
  }
  return pending;
}

/** Build a detailed standalone 3D Podracer craft matching PODRACER_ROSTER specs. */
export function buildPodracerDisplayModel(id: PodracerId, isMobile = false): {
  root: THREE.Group;
  plumes: THREE.Object3D[];
  binderGroup: THREE.Group;
  fans: THREE.Object3D[];
} {
  const spec = getPodracerSpec(id);
  const root = new THREE.Group();
  const plumes: THREE.Object3D[] = [];
  const fans: THREE.Object3D[] = [];

  const primaryM = applyPbrSurface(
    new THREE.MeshStandardMaterial({
      color: spec.primaryHex,
      roughness: 0.38,
      metalness: 0.62,
    }),
    'republicArmor',
    { repeatX: 2, repeatY: 2 },
  );
  const secondaryM = applyPbrSurface(
    new THREE.MeshStandardMaterial({
      color: spec.secondaryHex,
      roughness: 0.42,
      metalness: 0.55,
    }),
    'republicArmor',
    { repeatX: 2, repeatY: 2 },
  );
  const steelM = applyPbrSurface(
    new THREE.MeshStandardMaterial({
      color: 0xaab4c2,
      roughness: 0.30,
      metalness: 0.86,
    }),
    'imperialSteel',
    { repeatX: 2, repeatY: 2 },
  );
  const darkM = applyPbrSurface(
    new THREE.MeshStandardMaterial({
      color: 0x22262e,
      roughness: 0.46,
      metalness: 0.80,
    }),
    'imperialDarkSteel',
    { repeatX: 2, repeatY: 2 },
  );
  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: spec.plumeHex,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xc2f6ff,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const span = spec.nacelleSpan;
  const engLen = 3.2 * spec.nacelleScale[2];
  const engRad = 0.56 * spec.nacelleScale[0];

  const glbParts = clonePodracerParts(id, isMobile);
  const engScale =
    id === 'sebulba' ? 1.08 : id === 'gasgano' ? 0.94 : 1.0;

  if (glbParts) {
    const pairs: [number, THREE.Object3D, THREE.Object3D | null][] = [
      [1, glbParts.engineR, glbParts.fanR],
      [-1, glbParts.engineL, glbParts.fanL],
    ];
    for (const [s, engObj, fanObj] of pairs) {
      const ng = new THREE.Group();
      ng.position.set(s * span, 0.25, 2.5);
      ng.scale.set(spec.nacelleScale[0], spec.nacelleScale[1], spec.nacelleScale[2]);
      ng.add(engObj);
      if (fanObj) {
        const fanPivot = new THREE.Group();
        fanPivot.position.z = 1.38 * engScale;
        fanPivot.add(fanObj);
        ng.add(fanPivot);
        fans.push(fanPivot);
      }
      const pg = new THREE.Group();
      pg.position.z = -1.85 * engScale;
      const r = 0.52;
      const outer = new THREE.Mesh(new THREE.ConeGeometry(r * 0.74, 2.6, 12, 1, true), plumeOuterMat);
      outer.rotation.x = -Math.PI * 0.5;
      outer.position.z = -1.3;
      const core = new THREE.Mesh(new THREE.ConeGeometry(r * 0.36, 1.85, 10, 1, true), plumeCoreMat);
      core.rotation.x = -Math.PI * 0.5;
      core.position.z = -0.92;
      pg.add(outer, core);
      ng.add(pg);
      plumes.push(pg);
      root.add(ng);
    }
    const pod = new THREE.Group();
    pod.position.set(0, 0.0, -3.2);
    pod.add(glbParts.cockpit);
    root.add(pod);
  } else {

  const buildNacelle = (xPos: number, yPos: number, zPos: number, radScale = 1): THREE.Group => {
    const ng = new THREE.Group();
    ng.position.set(xPos, yPos, zPos);
    const r = engRad * radScale;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.84, r, engLen, 16), primaryM);
    body.rotation.x = Math.PI * 0.5;
    ng.add(body);

    const intake = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.12, r * 0.92, engLen * 0.24, 16), secondaryM);
    intake.rotation.x = Math.PI * 0.5;
    intake.position.z = engLen * 0.54;
    ng.add(intake);

    const noseCone = new THREE.Mesh(new THREE.ConeGeometry(r * 0.42, engLen * 0.26, 12), steelM);
    noseCone.rotation.x = Math.PI * 0.5;
    noseCone.position.z = engLen * 0.72;
    ng.add(noseCone);

    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.86, r * 0.64, engLen * 0.22, 16), darkM);
    nozzle.rotation.x = Math.PI * 0.5;
    nozzle.position.z = -engLen * 0.56;
    ng.add(nozzle);

    // Three intake radiator fins
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.35;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(r * 0.14, r * 0.72, engLen * 0.34), secondaryM);
      fin.position.set(Math.cos(a) * r * 1.1, Math.sin(a) * r * 1.1, engLen * 0.45);
      fin.rotation.z = a - Math.PI * 0.5;
      ng.add(fin);
    }

    // Sebulba split-X radiator vents
    if (spec.splitX) {
      for (const sy of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(r * 1.15, r * 0.14, engLen * 0.44), secondaryM);
        wing.position.set(Math.sign(xPos) * r * 0.82, sy * r * 0.52, engLen * 0.22);
        wing.rotation.z = Math.sign(xPos) * sy * 0.55;
        ng.add(wing);
      }
    }

    // Spinning turbine fan inside intake
    const fan = new THREE.Group();
    fan.position.z = engLen * 0.58;
    for (let b = 0; b < 6; b++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(r * 0.12, r * 1.55, 0.04), steelM);
      blade.rotation.z = (b / 6) * Math.PI;
      fan.add(blade);
    }
    ng.add(fan);
    fans.push(fan);

    // Exhaust plume
    const pg = new THREE.Group();
    pg.position.z = -engLen * 0.7;
    const outer = new THREE.Mesh(new THREE.ConeGeometry(r * 0.74, 2.6, 12, 1, true), plumeOuterMat);
    outer.rotation.x = -Math.PI * 0.5;
    outer.position.z = -1.3;
    const core = new THREE.Mesh(new THREE.ConeGeometry(r * 0.36, 1.85, 10, 1, true), plumeCoreMat);
    core.rotation.x = -Math.PI * 0.5;
    core.position.z = -0.92;
    pg.add(outer, core);
    ng.add(pg);
    plumes.push(pg);

    return ng;
  };

  for (const s of [-1, 1] as const) {
    root.add(buildNacelle(s * span, 0.25, 2.5));
    if (spec.quadEngines) {
      root.add(buildNacelle(s * span * 0.82, 1.05, 2.2, 0.78));
    }
  }

  // Trailing control pod cockpit
  const pod = new THREE.Group();
  pod.position.set(0, 0.0, -3.2);
  const hull = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.72, 2.25), primaryM);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.25, 6), secondaryM);
  nose.rotation.x = Math.PI * 0.5;
  nose.position.z = 1.68;
  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(0.76, 0.38, 1.05),
    new THREE.MeshStandardMaterial({ color: 0x1a2c3e, roughness: 0.12, metalness: 0.4, transparent: true, opacity: 0.65 }),
  );
  canopy.position.set(0, 0.42, 0.1);
  const tailFinL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.65, 0.85), secondaryM);
  tailFinL.position.set(-0.62, 0.28, -0.78);
  tailFinL.rotation.z = 0.26;
  const tailFinR = tailFinL.clone();
  tailFinR.position.x = 0.62;
  tailFinR.rotation.z = -0.26;
  pod.add(hull, nose, canopy, tailFinL, tailFinR);
  root.add(pod);
  }

  // Steel control cables linking pod to turbines
  const cableMat = applyPbrSurface(
    new THREE.MeshStandardMaterial({ color: 0x5c6674, metalness: 0.85, roughness: 0.35 }),
    'imperialSteel',
    { repeatX: 1, repeatY: 1 },
  );
  for (const s of [-1, 1] as const) {
    const start = new THREE.Vector3(s * 0.52, 0.05, -2.0);
    const end = new THREE.Vector3(s * span, 0.22, 1.3);
    const dir = end.clone().sub(start);
    const len = dir.length();
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, len, 6), cableMat);
    cyl.position.copy(start).add(end).multiplyScalar(0.5);
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    root.add(cyl);
  }

  // Crackling plasma energy binder between front turbine noses
  const binderGroup = new THREE.Group();
  binderGroup.position.set(0, 0.25, 2.5 + engLen * 0.52);
  const binderCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, span * 2, 10),
    new THREE.MeshBasicMaterial({
      color: 0xffb8ff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  binderCore.rotation.z = Math.PI * 0.5;
  const binderHalo = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.16, span * 2, 10),
    new THREE.MeshBasicMaterial({
      color: spec.binderHex,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  binderHalo.rotation.z = Math.PI * 0.5;
  binderGroup.add(binderCore, binderHalo);
  root.add(binderGroup);

  return { root, plumes, binderGroup, fans };
}

/** Build a crisp 3D 74-Z Speeder Bike display model (standalone, no Game dependency). */
export function buildSpeederBikeDisplayModel(): { root: THREE.Group; plumes: THREE.Object3D[] } {
  const root = new THREE.Group();
  const brownM = applyPbrSurface(
    new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.52, metalness: 0.35 }),
    'republicArmor',
    { repeatX: 2, repeatY: 2 },
  );
  const darkM = applyPbrSurface(
    new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.44, metalness: 0.78 }),
    'imperialDarkSteel',
    { repeatX: 2, repeatY: 2 },
  );
  const steelM = applyPbrSurface(
    new THREE.MeshStandardMaterial({ color: 0x8a94a2, roughness: 0.34, metalness: 0.85 }),
    'imperialSteel',
    { repeatX: 2, repeatY: 2 },
  );
  const glowM = new THREE.MeshBasicMaterial({ color: 0x58eaff });

  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 2.2), darkM);
  const cowl = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.26, 1.35), brownM);
  cowl.position.set(0, 0.16, 0.35);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.88), brownM);
  tail.position.set(0, 0.14, -0.82);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.72), darkM);
  seat.position.set(0, 0.30, -0.35);
  root.add(spine, cowl, tail, seat);

  // Iconic forward steering outrigger forks & vanes
  for (const s of [-1, 1] as const) {
    const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 1.75, 8), steelM);
    fork.rotation.x = Math.PI * 0.5;
    fork.position.set(s * 0.26, 0.08, 1.62);
    const vane = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.035, 0.46), brownM);
    vane.position.set(s * 0.34, 0.08, 2.38);
    vane.rotation.z = s * 0.28;
    const flap = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.32, 0.42), brownM);
    flap.position.set(s * 0.38, 0.18, -1.18);
    flap.rotation.z = -s * 0.35;
    root.add(fork, vane, flap);
  }
  const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.65, 8), darkM);
  gun.rotation.x = Math.PI * 0.5;
  gun.position.set(0, -0.14, 1.15);
  const coil = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 1.15), glowM);
  coil.position.set(0, -0.15, 0.0);
  root.add(gun, coil);

  const plume = new THREE.Group();
  plume.position.set(0, 0.06, -1.28);
  const pOuter = new THREE.Mesh(
    new THREE.ConeGeometry(0.2, 1.4, 10, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x26d4ff, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  pOuter.rotation.x = -Math.PI * 0.5;
  pOuter.position.z = -0.7;
  const pCore = new THREE.Mesh(
    new THREE.ConeGeometry(0.09, 0.95, 8, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xeaffff, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  pCore.rotation.x = -Math.PI * 0.5;
  pCore.position.z = -0.46;
  plume.add(pOuter, pCore);
  root.add(plume);

  return { root, plumes: [plume] };
}

/** Build a procedural CanvasTexture planetary sphere (zero external AI card dependency). */
const planetTexCache = new Map<string, { map: THREE.CanvasTexture; emissive?: THREE.CanvasTexture }>();

function getPlanetTextures(id: string): { map: THREE.CanvasTexture; emissive?: THREE.CanvasTexture } {
  const existing = planetTexCache.get(id);
  if (existing) return existing;

  const W = 512;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  let seed = 1337;
  for (let i = 0; i < id.length; i++) seed = (seed * 31 + id.charCodeAt(i)) >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  let emCanvas: HTMLCanvasElement | null = null;
  let emCtx: CanvasRenderingContext2D | null = null;

  if (id === 'coruscant') {
    ctx.fillStyle = '#182436';
    ctx.fillRect(0, 0, W, H);
    emCanvas = document.createElement('canvas');
    emCanvas.width = W;
    emCanvas.height = H;
    emCtx = emCanvas.getContext('2d')!;
    emCtx.fillStyle = '#000000';
    emCtx.fillRect(0, 0, W, H);
    for (let i = 0; i < 420; i++) {
      const x = rnd() * W;
      const y = 24 + rnd() * (H - 48);
      const rw = 4 + rnd() * 24;
      const rh = 2 + rnd() * 8;
      ctx.fillStyle = rnd() > 0.3 ? '#26364c' : '#3a4a62';
      ctx.fillRect(x, y, rw, rh);
      emCtx.fillStyle = rnd() > 0.22 ? '#ffba52' : '#78d8ff';
      emCtx.globalAlpha = 0.35 + rnd() * 0.65;
      emCtx.fillRect(x, y, rw * 0.72, Math.max(1.2, rh * 0.55));
    }
    emCtx.globalAlpha = 1;
    for (let k = 0; k < 28; k++) {
      const y = 30 + rnd() * (H - 60);
      emCtx.strokeStyle = k % 3 === 0 ? 'rgba(116, 218, 255, 0.55)' : 'rgba(255, 192, 92, 0.7)';
      emCtx.lineWidth = 1.2;
      emCtx.beginPath();
      emCtx.moveTo(0, y);
      emCtx.lineTo(W, y + (rnd() - 0.5) * 18);
      emCtx.stroke();
    }
  } else if (id === 'hoth') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#eef7ff');
    g.addColorStop(0.5, '#c4dcf0');
    g.addColorStop(1, '#e8f5ff');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = rnd() > 0.45 ? 'rgba(255,255,255,0.48)' : 'rgba(126,166,204,0.32)';
      ctx.beginPath();
      ctx.ellipse(rnd() * W, rnd() * H, 12 + rnd() * 44, 5 + rnd() * 14, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (id === 'scarif') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#105c7a');
    g.addColorStop(0.5, '#1ca6b2');
    g.addColorStop(1, '#125e7c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 64; i++) {
      const x = rnd() * W;
      const y = 32 + rnd() * (H - 64);
      const r = 6 + rnd() * 18;
      ctx.fillStyle = 'rgba(72, 232, 210, 0.48)';
      ctx.beginPath();
      ctx.ellipse(x, y, r * 1.4, r * 0.9, rnd() * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d4c496';
      ctx.beginPath();
      ctx.ellipse(x, y, r * 0.85, r * 0.55, rnd() * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2d7a46';
      ctx.beginPath();
      ctx.ellipse(x, y, r * 0.62, r * 0.38, rnd() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 45; i++) {
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.ellipse(rnd() * W, rnd() * H, 18 + rnd() * 46, 4 + rnd() * 9, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (id === 'kamino') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0a1f3c');
    g.addColorStop(0.5, '#133864');
    g.addColorStop(1, '#091a32');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 120; i++) {
      ctx.strokeStyle = rnd() > 0.35 ? 'rgba(176, 216, 250, 0.42)' : 'rgba(98, 168, 224, 0.35)';
      ctx.lineWidth = 2 + rnd() * 5;
      ctx.beginPath();
      const cx = rnd() * W;
      const cy = rnd() * H;
      ctx.arc(cx, cy, 10 + rnd() * 26, rnd() * Math.PI, rnd() * Math.PI + 2.4);
      ctx.stroke();
    }
  } else if (id === 'death_star') {
    ctx.fillStyle = '#6f7782';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 8) {
      for (let x = 0; x < W; x += 12) {
        const v = 96 + Math.floor(rnd() * 44);
        ctx.fillStyle = `rgb(${v},${v + 3},${v + 8})`;
        ctx.fillRect(x + 1, y + 1, 10, 6);
      }
    }
    // Dark equatorial trench
    ctx.fillStyle = '#1c2028';
    ctx.fillRect(0, H * 0.48, W, 10);
    // Superlaser concave dish in northern hemisphere
    const dx = W * 0.38;
    const dy = H * 0.30;
    const dg = ctx.createRadialGradient(dx, dy, 2, dx, dy, 32);
    dg.addColorStop(0, '#202630');
    dg.addColorStop(0.65, '#4c5460');
    dg.addColorStop(0.92, '#343a44');
    dg.addColorStop(1, 'rgba(110,118,128,0)');
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.arc(dx, dy, 32, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'cloud_city' || id === 'cloud_city_day') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#b85c28');
    g.addColorStop(0.25, '#e89846');
    g.addColorStop(0.48, '#ffd28e');
    g.addColorStop(0.72, '#d87c3a');
    g.addColorStop(1, '#8c3e1c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 64; i++) {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,238,200,0.28)' : 'rgba(164,68,24,0.22)';
      ctx.fillRect(0, rnd() * H, W, 2 + rnd() * 7);
    }
  } else if (id === 'geonosis') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#8a3e1c');
    g.addColorStop(0.5, '#c46432');
    g.addColorStop(1, '#7c3416');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 150; i++) {
      ctx.fillStyle = rnd() > 0.45 ? 'rgba(235,144,82,0.34)' : 'rgba(92,34,12,0.34)';
      ctx.beginPath();
      ctx.ellipse(rnd() * W, rnd() * H, 10 + rnd() * 34, 4 + rnd() * 12, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (id === 'tatooine') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#c89652');
    g.addColorStop(0.5, '#e8ba74');
    g.addColorStop(1, '#b68042');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 130; i++) {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,228,176,0.35)' : 'rgba(148,96,42,0.28)';
      ctx.beginPath();
      ctx.ellipse(rnd() * W, rnd() * H, 14 + rnd() * 44, 5 + rnd() * 12, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (id === 'malastare') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#16463a');
    g.addColorStop(0.5, '#2c7e62');
    g.addColorStop(1, '#12382e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 110; i++) {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(92,224,168,0.28)' : 'rgba(16,42,34,0.34)';
      ctx.beginPath();
      ctx.ellipse(rnd() * W, rnd() * H, 14 + rnd() * 40, 4 + rnd() * 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (id === 'naboo') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#105482');
    g.addColorStop(0.5, '#1e82b4');
    g.addColorStop(1, '#0e4a74');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 95; i++) {
      ctx.fillStyle = rnd() > 0.42 ? '#34864a' : '#25663a';
      ctx.beginPath();
      ctx.ellipse(rnd() * W, 18 + rnd() * (H - 36), 18 + rnd() * 48, 9 + rnd() * 24, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 55; i++) {
      ctx.fillStyle = 'rgba(244,250,255,0.62)';
      ctx.beginPath();
      ctx.ellipse(rnd() * W, 14 + rnd() * (H - 28), 16 + rnd() * 38, 4 + rnd() * 9, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (id === 'tython') {
    // Mandalorian Orbital Tython Palette: dark teal inland seas & fjords (#1c3e44, #265359)
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#1c3e44');
    g.addColorStop(0.5, '#265359');
    g.addColorStop(1, '#1c3e44');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // Grounded muted olive-sage & deep forest continents (~68% landmass: #4a5c3a, #35482e)
    for (let i = 0; i < 88; i++) {
      const cx = rnd() * W;
      const cy = 18 + rnd() * (H - 36);
      const rx = 24 + rnd() * 58;
      const ry = 14 + rnd() * 34;
      ctx.fillStyle = rnd() > 0.42 ? '#4a5c3a' : '#35482e';
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Weathered ochre-brown rocky mountain ridges & canyon basins (#7a6854, #8e765c)
    for (let i = 0; i < 95; i++) {
      const cx = rnd() * W;
      const cy = 22 + rnd() * (H - 44);
      const rx = 10 + rnd() * 32;
      const ry = 4 + rnd() * 14;
      ctx.fillStyle = rnd() > 0.48 ? 'rgba(122, 104, 84, 0.78)' : 'rgba(142, 118, 92, 0.72)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Winding dark teal inland seas, rivers & coastal fjords
    for (let i = 0; i < 24; i++) {
      ctx.strokeStyle = i % 2 === 0 ? '#1c3e44' : '#265359';
      ctx.lineWidth = 2 + rnd() * 5;
      ctx.beginPath();
      let rx = rnd() * W;
      let ry = 26 + rnd() * (H - 52);
      ctx.moveTo(rx, ry);
      for (let s = 0; s < 5; s++) {
        rx += (rnd() - 0.35) * 44;
        ry += (rnd() - 0.5) * 24;
        ctx.lineTo(rx, ry);
      }
      ctx.stroke();
    }
    // Delicate scattered wispy white cloud patches (~32% coverage) with soft dark cloud shadows
    for (let i = 0; i < 52; i++) {
      const cx = rnd() * W;
      const cy = 16 + rnd() * (H - 32);
      const rx = 14 + rnd() * 34;
      const ry = 3 + rnd() * 8;
      const rot = (rnd() - 0.5) * 0.45;
      ctx.fillStyle = 'rgba(10, 16, 18, 0.24)';
      ctx.beginPath();
      ctx.ellipse(cx + 3, cy + 3, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(244, 248, 252, 0.56)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.fillStyle = '#244e78';
    ctx.fillRect(0, 0, W, H);
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  const result: { map: THREE.CanvasTexture; emissive?: THREE.CanvasTexture } = { map };
  if (emCanvas) {
    const em = new THREE.CanvasTexture(emCanvas);
    em.colorSpace = THREE.SRGBColorSpace;
    em.wrapS = THREE.RepeatWrapping;
    result.emissive = em;
  }
  planetTexCache.set(id, result);
  return result;
}

export async function buildPlanetDiorama(
  mapId: AssaultMapId | 'tatooine' | 'malastare' | 'tython',
  isMobile = false,
): Promise<{ root: THREE.Group; animate: (dt: number, t: number) => void }> {
  const root = new THREE.Group();
  const base = assetUrl('assets/fotg/');

  if (mapId === 'tython') {
    const tython = createTythonPlanet(1.92, new THREE.Vector3(0.76, 0.34, 0.55).normalize(), isMobile);
    root.add(tython.group);
    return {
      root,
      animate: (_dt, t) => {
        tython.update(t);
      },
    };
  }

  if (mapId === 'lucrehulk_dock') {
    await loadFotgModel('lucrehulk', isMobile, base);
    const lh = cloneFotgModel('lucrehulk');
    if (lh) {
      const box = new THREE.Box3().setFromObject(lh);
      const sz = box.getSize(new THREE.Vector3());
      const cen = box.getCenter(new THREE.Vector3());
      const sc = 4.6 / Math.max(0.001, Math.max(sz.x, sz.y, sz.z));
      lh.scale.setScalar(sc);
      lh.position.copy(cen).multiplyScalar(-sc);
      lh.position.y += 0.35;
      root.add(lh);
    }
    const arc = new THREE.Mesh(
      new THREE.SphereGeometry(5.8, 36, 24),
      applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1b4e86, roughness: 0.65, metalness: 0.1 }), 'jediMarble', { repeatX: 4, repeatY: 2 }),
    );
    arc.position.set(0, -6.9, -1.6);
    root.add(arc);
    return {
      root,
      animate: (dt) => {
        if (lh) lh.rotation.y += dt * 0.28;
      },
    };
  }

  if (mapId === 'endor_executor') {
    await loadFotgModel('executor', isMobile, base);
    const ex = cloneFotgModel('executor');
    if (ex) {
      const box = new THREE.Box3().setFromObject(ex);
      const sz = box.getSize(new THREE.Vector3());
      const cen = box.getCenter(new THREE.Vector3());
      const sc = 4.9 / Math.max(0.001, Math.max(sz.x, sz.y, sz.z));
      ex.scale.setScalar(sc);
      ex.position.copy(cen).multiplyScalar(-sc);
      ex.position.y += 0.45;
      root.add(ex);
    }
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(5.8, 36, 24),
      applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1e663d, roughness: 0.72, metalness: 0.08 }), 'jediMarble', { repeatX: 4, repeatY: 2 }),
    );
    moon.position.set(0, -6.9, -1.6);
    root.add(moon);
    return {
      root,
      animate: (dt) => {
        if (ex) ex.rotation.y += dt * 0.24;
      },
    };
  }

  const tex = getPlanetTextures(mapId);
  const isStation = mapId === 'death_star';
  const radius = 1.95;
  const sphereMat = new THREE.MeshStandardMaterial({
    map: tex.map,
    emissiveMap: tex.emissive ?? null,
    emissive: tex.emissive ? new THREE.Color(0xffffff) : new THREE.Color(0x000000),
    emissiveIntensity: tex.emissive ? 1.45 : 0,
    roughness: isStation ? 0.56 : 0.78,
    metalness: isStation ? 0.58 : 0.08,
  });
  const planet = new THREE.Mesh(new THREE.SphereGeometry(radius, 42, 30), sphereMat);
  root.add(planet);

  // Atmospheric Fresnel rim shell for planets (skip on armored Death Star)
  if (!isStation) {
    const atmoHex =
      mapId === 'coruscant' || mapId === 'vong_coruscant'
        ? 0x76c8ff
        : mapId === 'hoth' || mapId === 'starkiller_base'
          ? 0xbce8ff
          : mapId === 'scarif'
            ? 0x42f0d4
            : mapId === 'kamino'
              ? 0x4898ff
              : mapId === 'cloud_city' || mapId === 'star_forge'
                ? 0xffb866
                : mapId === 'cloud_city_day'
                  ? 0xffe6a2
                : mapId === 'geonosis' || mapId === 'korriban_orbit'
                  ? 0xe87c42
                  : mapId === 'vong_worldship'
                    ? 0xd47aff
                    : mapId === 'supremacy_battle' || mapId === 'asteroid_cove'
                      ? 0x8cc4ff
                      : mapId === 'naboo'
                        ? 0x4ae8c2
                        : mapId === 'tatooine'
                          ? 0xffcf78
                          : 0x48e8a8;
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 1.07, 36, 24),
      new THREE.MeshBasicMaterial({
        color: atmoHex,
        transparent: true,
        opacity: 0.17,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    );
    root.add(atmo);
  }

  const orbiters: { node: THREE.Object3D; r: number; spd: number; phase: number; y: number }[] = [];

  if (mapId === 'hoth') {
    const moonMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0xb8c8d8, roughness: 0.85, metalness: 0.05 }),
      'jediMarble',
      { repeatX: 2, repeatY: 2 },
    );
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.14 + i * 0.04, 14, 12), moonMat);
      root.add(m);
      orbiters.push({ node: m, r: 2.55 + i * 0.42, spd: 0.65 - i * 0.14, phase: i * 2.1, y: (i - 1) * 0.45 });
    }
  } else if (mapId === 'scarif') {
    const gateRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.38, 0.045, 10, 64),
      new THREE.MeshBasicMaterial({
        color: 0x56f2ff,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    gateRing.rotation.x = Math.PI * 0.42;
    gateRing.rotation.y = 0.25;
    root.add(gateRing);
    const gateNode = new THREE.Mesh(
      new THREE.TorusGeometry(0.24, 0.05, 8, 24),
      applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x9aa8b8, metalness: 0.72, roughness: 0.35 }), 'imperialSteel', { repeatX: 2, repeatY: 1 }),
    );
    root.add(gateNode);
    orbiters.push({ node: gateNode, r: 2.38, spd: 0.45, phase: 0.6, y: 0.35 });
  } else if (mapId === 'cloud_city' || mapId === 'cloud_city_day') {
    const cc = new THREE.Group();
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.24, 0.14, 24),
      applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0xf4eee4, roughness: 0.38, metalness: 0.32 }), 'republicArmor', { repeatX: 2, repeatY: 2 }),
    );
    const spire = new THREE.Mesh(
      new THREE.ConeGeometry(0.08, 0.78, 12),
      applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0xd8d2c8, roughness: 0.42, metalness: 0.48 }), 'imperialSteel', { repeatX: 2, repeatY: 2 }),
    );
    spire.rotation.x = Math.PI;
    spire.position.y = -0.44;
    cc.add(disc, spire);
    root.add(cc);
    orbiters.push({ node: cc, r: 2.55, spd: 0.42, phase: 0.8, y: 0.42 });
  } else if (mapId === 'geonosis' || mapId === 'malastare') {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.45, 3.25, 64),
      new THREE.MeshBasicMaterial({
        color: mapId === 'geonosis' ? 0xd48a54 : 0x56dca8,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.rotation.x = Math.PI * 0.42;
    ring.rotation.y = 0.22;
    root.add(ring);
  } else if (mapId === 'tatooine') {
    const sun1 = new THREE.Mesh(
      new THREE.SphereGeometry(0.44, 18, 14),
      new THREE.MeshBasicMaterial({ color: 0xfff0b2 }),
    );
    sun1.position.set(-2.3, 1.35, -1.6);
    const sun2 = new THREE.Mesh(
      new THREE.SphereGeometry(0.30, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xff9b48 }),
    );
    sun2.position.set(-1.55, 0.95, -1.8);
    root.add(sun1, sun2);
  } else if (mapId === 'death_star') {
    const dishRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.46, 0.04, 8, 28),
      applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x404650, metalness: 0.72, roughness: 0.4 }), 'imperialDarkSteel', { repeatX: 2, repeatY: 1 }),
    );
    dishRim.position.set(0.0, 0.72, radius * 0.88);
    dishRim.rotation.x = -0.38;
    planet.add(dishRim);
  }

  return {
    root,
    animate: (dt, t) => {
      planet.rotation.y += dt * 0.22;
      for (const ob of orbiters) {
        const a = t * ob.spd + ob.phase;
        ob.node.position.set(Math.cos(a) * ob.r, ob.y, Math.sin(a) * ob.r);
        ob.node.rotation.y = -a;
      }
    },
  };
}

/** Normalize any loaded GLB/Group so its largest dimension equals `targetSize` centered at origin. */
function normalizeModelToSize(obj: THREE.Object3D, targetSize: number): THREE.Group {
  const wrap = new THREE.Group();
  wrap.add(obj);
  wrap.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(0.001, size.x, size.y, size.z);
  const sc = targetSize / maxDim;
  obj.scale.multiplyScalar(sc);
  obj.position.sub(center.multiplyScalar(sc));
  return wrap;
}

/** Build a complete interactive Showcase model for ANY ShowcaseItem (used by both Full-Screen Showcase & Menu Preview!). */
export async function buildShowcaseModel(
  item: ShowcaseItem,
  isMobile = false,
): Promise<ShowcaseBuiltModel> {
  const base = assetUrl('assets/fotg/');
  const root = new THREE.Group();
  const foilPivots: FoilPivot[] = [];
  let airbrakeL: THREE.Object3D | null = null;
  let airbrakeR: THREE.Object3D | null = null;
  let ventralBrakeL: THREE.Object3D | null = null;
  let ventralBrakeR: THREE.Object3D | null = null;
  let steerFlapL: THREE.Object3D | null = null;
  let steerFlapR: THREE.Object3D | null = null;
  const plumes: THREE.Object3D[] = [];
  let astromechDome: THREE.Object3D | null = null;
  let capitalGlowGroup: THREE.Group | null = null;
  let mixer: THREE.AnimationMixer | null = null;
  let animate: ((dt: number, t: number, state: ShowcaseAnimState) => void) | undefined;

  if (item.kind === 'ship' && item.shipVariant) {
    const v = item.shipVariant;
    let built: ReturnType<typeof buildFotgFighterMesh> = null;
    if (isOgShipVariant(v)) {
      const ogKey = OG_VARIANT_TO_KEY[v];
      if (isMobile) {
        evictFotgModelsExcept(new Set());
        evictOgModelsExcept(new Set([ogKey]));
      }
      await loadOgModel(ogKey, isMobile);
      built = buildOgFighterMesh(v, false);
      if (!built && isMobile) {
        evictFotgModelsExcept(new Set());
        evictOgModelsExcept(new Set());
        await loadOgModel(ogKey, isMobile);
        built = buildOgFighterMesh(v, false);
      }
    } else {
      const keyToLoad: FotgModelKey =
        v === 'firespray' && item.livery === 'jango' ? 'firespray_jango' : (v as FotgModelKey);
      if (isMobile) {
        const keepFotg = new Set<FotgModelKey>([keyToLoad]);
        if (v === 'firespray') keepFotg.add('firespray');
        evictFotgModelsExcept(keepFotg);
        evictOgModelsExcept(new Set());
      }
      await loadFotgModel(keyToLoad, isMobile, base);
      if (v === 'firespray') {
        await loadFotgModel('firespray', isMobile, base);
      }
      if (v === 'starfighter' || v === 'n1' || v === 'delta7b' || v === 'eta2_anakin' || v === 'eta2_mustafar' || v === 'eta2_yoda') {
        await loadFotgHangarAsset('droid_r2', isMobile);
      } else if (v === 'ywing') {
        await loadFotgHangarAsset('droid_r5', isMobile);
      }
      built = buildFotgFighterMesh(v, false, item.livery);
      if (!built && isMobile) {
        evictFotgModelsExcept(new Set());
        evictOgModelsExcept(new Set());
        await loadFotgModel(keyToLoad, isMobile, base);
        if (v === 'firespray') await loadFotgModel('firespray', isMobile, base);
        built = buildFotgFighterMesh(v, false, item.livery);
      }
    }
    if (!built) {
      return {
        root,
        foilPivots,
        airbrakeL,
        airbrakeR,
        ventralBrakeL,
        ventralBrakeR,
        steerFlapL,
        steerFlapR,
        plumes,
        astromechDome,
        capitalGlowGroup,
        mixer,
        animate,
      };
    }
    for (const f of built.muzzleFlashes) f.visible = false;
    for (const p of built.plumes) {
      p.visible = false;
      plumes.push(p);
    }
    built.model.traverse((c) => {
      if (c.name === 'gear') c.visible = false;
    });
    if (built.foilPivots) {
      for (const fp of built.foilPivots) {
        foilPivots.push(fp);
        const ax = fp.axis ?? 'z';
        fp.group.rotation[ax] = fp.openAngle;
      }
    }
    if (v === 'snowspeeder') {
      airbrakeL = built.model.getObjectByName('SnowspeederAirbrakeL') ?? null;
      airbrakeR = built.model.getObjectByName('SnowspeederAirbrakeR') ?? null;
      ventralBrakeL = built.model.getObjectByName('SnowspeederVentralL') ?? null;
      ventralBrakeR = built.model.getObjectByName('SnowspeederVentralR') ?? null;
      steerFlapL = built.model.getObjectByName('SnowspeederFlapL') ?? null;
      steerFlapR = built.model.getObjectByName('SnowspeederFlapR') ?? null;
    }
    if (built.astromechDome) {
      astromechDome = built.astromechDome;
      const domeRef = astromechDome;
      animate = (dt, _t, st) => {
        animateAstromechDome(domeRef, dt, st.enginesLit);
      };
    }
    if ((v === 'vulture' || v === 'vulture_tpm') && built.model.children[0]) {
      const vultureRig = attachVultureWalkerStance(built.model, built.model.children[0], built.gearHeight);
      if (vultureRig) {
        let stanceK = 0;
        let walkPhase = 0;
        let walkAmp = 0;
        vultureRig.setStance(0, 0, 0, 0);
        animate = (dt, t, st) => {
          const target = st.actionActive ? 1 : 0;
          const step = dt / (target ? 1.15 : 0.80);
          stanceK = target ? Math.min(1, stanceK + step) : Math.max(0, stanceK - step);
          const wantWalk = target && stanceK > 0.72 ? 1 : 0;
          walkAmp += (wantWalk - walkAmp) * (1 - Math.exp(-5 * dt));
          if (walkAmp > 0.01) walkPhase += dt * 3.6 * walkAmp;
          vultureRig.setStance(stanceK, t, walkPhase, walkAmp);
          const allowPlume = st.enginesLit && stanceK < 0.35;
          for (const p of plumes) p.visible = allowPlume;
        };
      }
    }
    root.add(built.model);
  } else if (item.kind === 'atte') {
    await loadFotgAnimatedModel('atte', isMobile, base);
    const rig = createAtTeRig();
    if (rig) {
      root.add(rig.root);
      mixer = rig.mixer;
      animate = (dt, t, st) => {
        rig.update({
          dt,
          speed: st.actionActive ? 5.2 : 0,
          turretYaw: st.actionActive ? Math.sin(t * 0.9) * 0.55 : 0,
          turretPitch: st.actionActive ? 0.08 + Math.sin(t * 1.4) * 0.12 : 0,
        });
      };
    } else {
      const anim = cloneFotgAnimatedModel('atte');
      if (anim) {
        root.add(anim.root);
        if (anim.clips.length > 0) {
          mixer = new THREE.AnimationMixer(anim.root);
          const act = mixer.clipAction(anim.clips[0]);
          act.play();
        }
        animate = (dt, t, st) => {
          if (mixer && st.actionActive) {
            mixer.update(dt * 1.15);
          } else if (st.actionActive) {
            anim.root.position.y = Math.abs(Math.sin(t * 3.8)) * 0.14;
          }
        };
      }
    }
  } else if (item.kind === 'speeder_glb' && item.speederId) {
    if (item.fotgKey) await loadFotgModel(item.fotgKey, isMobile, base);
    const builtSp = buildAirspeederMesh(item.speederId, isMobile);
    for (const th of builtSp.thrusters) {
      th.visible = false;
      plumes.push(th);
    }
    root.add(builtSp.root);
  } else if (item.kind === 'speeder_bike') {
    const sb = buildSpeederBikeDisplayModel();
    for (const p of sb.plumes) {
      p.visible = false;
      plumes.push(p);
    }
    root.add(sb.root);
    animate = (_dt, t, st) => {
      sb.root.position.y = st.actionActive ? Math.sin(t * 7.5) * 0.12 + 0.12 : Math.sin(t * 2.2) * 0.04;
      sb.root.rotation.z = st.actionActive ? Math.sin(t * 3.6) * 0.14 : 0;
    };
  } else if (item.kind === 'podracer' && item.podracerId) {
    await loadPodracerModel(item.podracerId, isMobile);
    const pod = buildPodracerDisplayModel(item.podracerId, isMobile);
    for (const p of pod.plumes) {
      p.visible = false;
      plumes.push(p);
    }
    root.add(pod.root);
    animate = (dt, t, st) => {
      const fanSpd = st.enginesLit || st.actionActive ? 14 : 2.8;
      for (const f of pod.fans) f.rotation.z += dt * fanSpd;
      const surge = st.actionActive ? 1.55 + Math.sin(t * 24) * 0.35 : 0.95 + Math.sin(t * 8) * 0.08;
      pod.binderGroup.scale.set(1, surge, surge);
      pod.root.position.y = Math.sin(t * 3.1) * (st.actionActive ? 0.14 : 0.05);
    };
  } else if (item.kind === 'mace_windu') {
    const src = await loadMaceWinduSource(isMobile);
    const saber = new Saber(0xb84cff, false);
    saber.group.position.set(-0.34, 1.06, 0.28);
    saber.group.rotation.set(0.32, 0, -0.22);
    saber.on = false;
    let skin: MaceWinduSkin | null = null;
    if (src) {
      skin = new MaceWinduSkin(src, isMobile);
      skin.setMissingLeftArm(false);
      skin.syncShowcasePose(0, false);
      root.add(skin.group);
    }
    root.add(saber.group);
    const handWorld = new THREE.Vector3();
    animate = (dt, t, st) => {
      if (skin) {
        skin.syncShowcasePose(t, st.actionActive);
        root.updateMatrixWorld(true);
        skin.getRightHandWorldPosition(handWorld);
        root.worldToLocal(handWorld);
        saber.group.position.copy(handWorld);
      }
      saber.on = st.actionActive;
      saber.vaapadIntensity = st.actionActive ? 0.55 : 0;
      saber.update(dt, true, false);
      saber.group.rotation.set(
        st.actionActive ? 0.62 + Math.sin(t * 1.65) * 0.12 : 0.28 + Math.sin(t * 0.85) * 0.035,
        st.actionActive ? -0.18 + Math.sin(t * 1.15) * 0.16 : 0.06,
        st.actionActive ? -0.44 + Math.cos(t * 1.35) * 0.09 : -0.22,
      );
    };
  } else if (item.kind === 'delta_commando' && item.commandoId) {
    const pathMap: Record<'boss' | 'sev' | 'fixer' | 'scorch', string> = {
      boss: 'assets/rc/delta_boss.glb',
      sev: 'assets/rc/delta_sev.glb',
      fixer: 'assets/rc/delta_fixxer.glb',
      scorch: 'assets/rc/delta_scorch.glb',
    };
    const [tpl, gun] = await Promise.all([
      loadShowcaseAutoRigTemplate(`showcase_delta_${item.commandoId}`, pathMap[item.commandoId], 1.88, false, isMobile),
      loadDc17mGlb(),
    ]);
    if (tpl) {
      const rig = new AutoRigController(tpl);
      root.add(rig.root);
      let rifle: THREE.Group | null = null;
      if (gun) {
        // Normalize raw dc17m.glb (~0.82m, barrel pointing +Z) to crisp rifle scale
        const box = new THREE.Box3().setFromObject(gun);
        const sz = box.getSize(new THREE.Vector3());
        const sc = 0.78 / Math.max(0.01, sz.z, sz.x, sz.y);
        gun.scale.multiplyScalar(sc);
        rifle = new THREE.Group();
        rifle.add(gun);
        root.add(rifle);
      }
      rig.update(0, 'aim_rifle', 0.016, { rifleStyle: 'commando' });
      if (rifle) rig.alignTwoHandedProp(rifle, 1, 0.08);
      let nextBurstT = 0.35;
      animate = (dt, t, st) => {
        if (st.actionActive && t >= nextBurstT) {
          rig.triggerShootRecoil(0.95);
          nextBurstT = t + 0.24;
        } else if (!st.actionActive) {
          nextBurstT = t + 0.15;
        }
        rig.update(t, st.actionActive ? 'shoot' : 'aim_rifle', dt, {
          rifleStyle: 'commando',
          headYaw: st.actionActive ? Math.sin(t * 1.9) * 0.14 : Math.sin(t * 0.85) * 0.22,
          headPitch: st.actionActive ? -0.04 : Math.sin(t * 0.6) * 0.06,
        });
        if (rifle) rig.alignTwoHandedProp(rifle, 1, 0.08);
      };
    }
  } else if (item.kind === 'clone_guard' && item.cloneVariant) {
    const guard = await buildStaticHangarCloneGuard(item.cloneVariant, isMobile);
    if (guard) {
      root.add(guard);
      animate = (_dt, t, st) => {
        updateHangarCloneGuard(guard, t, st.actionActive);
      };
    }
  } else if (item.kind === 'clone_p1_aotc') {
    const p1 = new CloneP1AotcSkin(isMobile);
    await p1.ready;
    p1.syncPose(0, 'idle', 0.016);
    root.add(p1.group);
    animate = (dt, t, st) => {
      p1.syncPose(t, st.actionActive ? 'shoot' : 'walk', dt);
    };
  } else if (item.kind === 'scout_trooper') {
    const scout = new ScoutTrooperSkin(isMobile);
    await scout.ready;
    scout.syncPose(0, 'idle', 0.016);
    root.add(scout.group);
    animate = (dt, t, st) => {
      scout.syncPose(t, st.actionActive ? 'shoot' : 'idle', dt);
    };
  } else if (item.kind === 'thrawn') {
    const thrawn = new ThrawnSkin(false, isMobile, true);
    await thrawn.ready;
    thrawn.syncPose(0, 'idle', 0.016);
    root.add(thrawn.group);
    animate = (dt, t, st) => {
      thrawn.syncPose(t, st.actionActive ? 'walk' : 'idle', dt);
    };
  } else if (item.kind === 'rc_droid' && item.droidKind) {
    const droid = new DroidEnemySkin(item.droidKind, false, isMobile);
    await droid.ready;
    droid.syncPose(0, 'idle', 0.016);
    root.add(droid.group);
    animate = (dt, t, st) => {
      droid.syncPose(t, st.actionActive ? 'shoot' : 'walk', dt);
    };
  } else if (item.kind === 'geonosian') {
    const tpl = await loadShowcaseAutoRigTemplate(
      'showcase_geonosian_zombie',
      'assets/rc/geonosian_zombie.glb',
      1.95,
      true,
      isMobile,
    );
    if (tpl) {
      const rig = new AutoRigController(tpl);
      rig.update(0, 'idle', 0.016, { rifleStyle: 'feral' });
      root.add(rig.root);
      animate = (dt, t, st) => {
        rig.update(t, st.actionActive ? 'attack' : 'idle', dt, {
          rifleStyle: 'feral',
          headYaw: Math.sin(t * 1.4) * 0.18,
          headPitch: st.actionActive ? -0.14 : Math.sin(t * 0.85) * 0.06,
        });
      };
    }
  } else if (item.kind === 'chiss_inquisitor') {
    const inq = new InquisitorSkin(isMobile);
    await inq.readyPromise;
    inq.syncPose(0, 'idle', 0.016);
    root.add(inq.group);
    animate = (dt, t, st) => {
      inq.syncPose(t, st.actionActive ? 'attack_top' : 'idle', dt);
    };
  } else if (item.kind === 'astromech' && item.astromechKey) {
    const droid = await loadFotgHangarAsset(item.astromechKey, isMobile);
    if (droid) {
      root.add(droid);
      const dome = droid.getObjectByName('AstromechDome') ?? null;
      astromechDome = dome;
      const isR5 = item.astromechKey === 'droid_r5';
      animate = (dt, t, st) => {
        if (dome) animateAstromechDome(dome, dt, st.actionActive);
        if (st.actionActive) {
          if (isR5) {
            // Iconic R5-D4 sputtering motivator jitter
            droid.rotation.z = Math.sin(t * 28) * 0.032;
            droid.rotation.x = Math.cos(t * 23) * 0.024;
            droid.position.y = Math.abs(Math.sin(t * 14)) * 0.018;
          } else {
            // Excited R2-D2 rocking chirp tilt
            droid.rotation.z = Math.sin(t * 5.6) * 0.075;
            droid.rotation.x = Math.cos(t * 3.8) * 0.035;
            droid.position.y = 0;
          }
        } else {
          droid.rotation.set(0, 0, 0);
          droid.position.y = 0;
        }
      };
    }
  } else if (item.kind === 'dc17m') {
    const gun = await loadDc17mGlb();
    if (gun) {
      root.add(gun);
      animate = (_dt, t, st) => {
        gun.rotation.x = st.actionActive ? Math.sin(t * 2.2) * 0.35 : 0;
      };
    }
  } else if (item.kind === 'fotg_model' && item.fotgKey) {
    await loadFotgModel(item.fotgKey, isMobile, base);
    if (item.fotgKey === 'atat') {
      const rig = createAtAtRig();
      if (rig) {
        root.add(rig.root);
        animate = (_dt, t, st) => {
          rig.update({
            walkPhase: st.actionActive ? t * 1.15 : 0,
            strideAmp: st.actionActive ? 1.0 : 0.0,
            headYaw: st.actionActive ? Math.sin(t * 0.85) * 0.48 : 0,
            headPitch: st.actionActive ? 0.08 + Math.sin(t * 1.3) * 0.12 : 0.06,
          });
        };
      }
    } else if (item.fotgKey === 'atst') {
      const rig = createAtStRig();
      if (rig) {
        root.add(rig.root);
        animate = (_dt, t, st) => {
          rig.update({
            walkPhase: st.actionActive ? t * 3.2 : 0,
            strideAmp: st.actionActive ? 1.0 : 0.0,
            headYaw: st.actionActive ? Math.sin(t * 1.1) * 0.65 : 0,
            headPitch: st.actionActive ? Math.sin(t * 1.6) * 0.16 : 0,
          });
        };
      }
    } else if (item.fotgKey === 'atpt') {
      const rig = createAtPtRig();
      if (rig) {
        root.add(rig.root);
        animate = (_dt, t, st) => {
          rig.update({
            walkPhase: st.actionActive ? t * 4.2 : 0,
            strideAmp: st.actionActive ? 1.0 : 0.0,
            chinYaw: st.actionActive ? Math.sin(t * 1.3) * 0.55 : 0,
            chinPitch: st.actionActive ? Math.sin(t * 1.9) * 0.18 : 0,
          });
        };
      }
    } else if (item.fotgKey === 'hailfire') {
      const rig = createHailfireRig();
      if (rig) {
        root.add(rig.root);
        animate = (dt, t, st) => {
          rig.update({
            dt,
            speed: st.actionActive ? 8.5 : 0,
            rackPitch: st.actionActive ? -0.14 + Math.sin(t * 1.4) * 0.22 : 0,
            phase: t * 3.2,
          });
        };
      }
    } else if (item.fotgKey === 'homing_spider' || item.fotgKey === 'dwarf_spider') {
      const rig = createSpiderDroidRig(item.fotgKey);
      if (rig) {
        root.add(rig.root);
        animate = (_dt, t, st) => {
          rig.update({
            walkPhase: st.actionActive ? t * (item.fotgKey === 'dwarf_spider' ? 4.4 : 2.8) : 0,
            strideAmp: st.actionActive ? 1.0 : 0.0,
            turretYaw: st.actionActive ? Math.sin(t * 1.05) * 0.72 : 0,
            turretPitch: st.actionActive ? Math.sin(t * 1.5) * 0.18 : 0,
          });
        };
      }
    } else if (item.fotgKey === 'aat') {
      const rig = createAatRig();
      if (rig) {
        root.add(rig.root);
        animate = (_dt, t, st) => {
          rig.update({
            hoverPhase: t * (st.actionActive ? 2.6 : 1.4),
            turretYaw: st.actionActive ? Math.sin(t * 0.9) * 0.85 : 0,
            barrelPitch: st.actionActive ? -0.06 + Math.sin(t * 1.5) * 0.14 : 0,
          });
        };
      }
    } else if (item.id === 'ground_vulture_walker') {
      const m = cloneFotgModel('vulture');
      if (m) {
        const craft = new THREE.Group();
        craft.add(m);
        root.add(craft);
        const rig = attachVultureWalkerStance(root, craft, 0.0);
        rig?.setStance(1, 0, 0, 0);
        let walkPhase = 0;
        let walkAmp = 0;
        animate = (dt, t, st) => {
          const wantWalk = st.actionActive ? 1 : 0;
          walkAmp += (wantWalk - walkAmp) * (1 - Math.exp(-6 * dt));
          if (walkAmp > 0.01) walkPhase += dt * 3.8 * walkAmp;
          rig?.setStance(1, t, walkPhase, walkAmp);
        };
      }
    } else {
      const m = cloneFotgModel(item.fotgKey);
      if (m) {
        if (item.category === 'capitals') {
          capitalGlowGroup = attachCapitalEngineGlows(m, item.fotgKey, {
            color: item.faction.includes('Separatist') ? 0xff9248 : 0x5cd8ff,
            plumeLen: 2.2,
            flares: !isMobile,
          });
          if (capitalGlowGroup) capitalGlowGroup.visible = false;
        }
        root.add(m);
        if (item.category === 'walkers') {
          animate = (_dt, t, st) => {
            if (!st.actionActive) {
              m.position.y = 0;
              m.rotation.z = 0;
              return;
            }
            m.position.y = Math.abs(Math.sin(t * 4.6)) * 0.12;
            m.rotation.z = Math.sin(t * 4.6) * 0.04;
          };
        }
      }
    }
  } else if (item.kind === 'og_model' && item.ogKey) {
    await loadOgModel(item.ogKey, isMobile);
    const obj = cloneOgModel(item.ogKey);
    if (obj) root.add(obj);
  }

  return {
    root,
    foilPivots,
    airbrakeL,
    airbrakeR,
    ventralBrakeL,
    ventralBrakeR,
    steerFlapL,
    steerFlapR,
    plumes,
    astromechDome,
    capitalGlowGroup,
    mixer,
    animate,
  };
}

// ============================================================================
// Original-Style Canon Era & Faction Precision Vector SVG Emblems
// ============================================================================

export type CanonEmblemId = 'republic' | 'cis' | 'rebel' | 'empire';

function buildRepublicSvg(color: string): string {
  // Galactic Republic: 8-spoke circular Bendu/Republic cog wheel with outer segmented ring & inner hub
  const cx = 50;
  const cy = 50;
  const parts: string[] = [];
  const segHalfRad = (Math.PI / 8) * 0.78;
  const spokeHalfRad = (Math.PI / 8) * 0.28;
  const pt = (r: number, a: number) => `${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`;

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI * 0.5;
    // Outer segmented ring arc (r=39.5..46.5)
    const a0 = a - segHalfRad;
    const a1 = a + segHalfRad;
    parts.push(
      `<path d="M ${pt(46.5, a0)} A 46.5 46.5 0 0 1 ${pt(46.5, a1)} L ${pt(39.2, a1)} A 39.2 39.2 0 0 0 ${pt(39.2, a0)} Z" fill="${color}"/>`,
    );
    // Tapered radial spoke connecting outer ring to inner hub
    const s0 = a - spokeHalfRad * 0.85;
    const s1 = a + spokeHalfRad * 0.85;
    const h0 = a - spokeHalfRad * 1.15;
    const h1 = a + spokeHalfRad * 1.15;
    parts.push(
      `<polygon points="${pt(39.6, s0)} ${pt(39.6, s1)} ${pt(17.5, h1)} ${pt(17.5, h0)}" fill="${color}"/>`,
    );
    // Inner cog tooth between spokes
    const m = a + Math.PI / 8;
    parts.push(
      `<polygon points="${pt(23.5, m)} ${pt(17.2, m - 0.14)} ${pt(17.2, m + 0.14)}" fill="${color}"/>`,
    );
  }
  // Inner hub ring with hollow circular center
  parts.push(
    `<path fill-rule="evenodd" d="M 50 31.5 A 18.5 18.5 0 1 1 49.99 31.5 Z M 50 38.2 A 11.8 11.8 0 1 0 50.01 38.2 Z" fill="${color}"/>`,
  );
  parts.push(`<circle cx="50" cy="50" r="6.2" fill="${color}"/>`);
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${parts.join('')}</svg>`;
}

function buildCisSvg(color: string): string {
  // Separatist Alliance (CIS): Iconic hexagonal 6-arm CIS Separatist wheel emblem
  const cx = 50;
  const cy = 50;
  const parts: string[] = [];
  const pt = (r: number, a: number) => `${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`;

  // 6 outer hexagonal bar segments separated by crisp vertex gaps + 6 radial inward arms
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * Math.PI * 2 - Math.PI * 0.5;
    const a1 = ((i + 1) / 6) * Math.PI * 2 - Math.PI * 0.5;
    const mid = (a0 + a1) * 0.5;
    // Outer hexagon side bar inset slightly from vertices for iconic CIS split-hex silhouette
    const g = 0.085;
    const pA = pt(45.5, a0 + g);
    const pB = pt(45.5, a1 - g);
    const pC = pt(36.2, a1 - g * 1.15);
    const pD = pt(36.2, a0 + g * 1.15);
    parts.push(`<polygon points="${pA} ${pB} ${pC} ${pD}" fill="${color}"/>`);

    // 6 bold radial CIS arms extending from mid-edge inward to central hexagon ring
    const armHalfOuter = 0.14;
    const armHalfInner = 0.19;
    parts.push(
      `<polygon points="${pt(37.2, mid - armHalfOuter)} ${pt(37.2, mid + armHalfOuter)} ${pt(17.2, mid + armHalfInner)} ${pt(17.2, mid - armHalfInner)}" fill="${color}"/>`,
    );
  }
  // Inner hexagonal hub ring with hollow hexagonal center
  const outerHex: string[] = [];
  const innerHex: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI * 0.5;
    outerHex.push(pt(18.8, a));
    innerHex.push(pt(9.8, a));
  }
  parts.push(
    `<path fill-rule="evenodd" d="M ${outerHex.join(' L ')} Z M ${innerHex.join(' L ')} Z" fill="${color}"/>`,
  );
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${parts.join('')}</svg>`;
}

function buildRebelSvg(color: string): string {
  // Rebel Alliance: Classic sweeping symmetrical Phoenix Starbird crest
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path fill="${color}" d="
      M 50 9.5
      L 56.2 26.8
      C 58.6 22.8 61.6 19.6 64.6 17.8
      C 63.2 25.0 60.4 33.4 55.6 42.2
      C 61.5 39.2 66.8 33.4 69.8 26.2
      C 71.2 22.8 71.8 19.4 71.4 16.4
      C 82.8 25.2 90.0 38.6 90.0 53.6
      C 90.0 74.8 72.6 90.5 50.0 90.5
      C 27.4 90.5 10.0 74.8 10.0 53.6
      C 10.0 38.6 17.2 25.2 28.6 16.4
      C 28.2 19.4 28.8 22.8 30.2 26.2
      C 33.2 33.4 38.5 39.2 44.4 42.2
      C 39.6 33.4 36.8 25.0 35.4 17.8
      C 38.4 19.6 41.4 22.8 43.8 26.8
      Z
      M 50 77.2
      C 64.6 77.2 76.2 66.2 76.2 52.4
      C 76.2 44.2 72.4 36.8 66.4 32.0
      C 63.4 44.2 57.6 54.0 50.0 61.2
      C 42.4 54.0 36.6 44.2 33.6 32.0
      C 27.6 36.8 23.8 44.2 23.8 52.4
      C 23.8 66.2 35.4 77.2 50.0 77.2
      Z
    " fill-rule="evenodd"/>
  </svg>`;
}

function buildEmpireSvg(color: string): string {
  // Galactic Empire: Classic 6-spoke hexagonal Imperial gear/cog emblem
  const cx = 50;
  const cy = 50;
  const parts: string[] = [];
  const pt = (r: number, a: number) => `${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`;

  // Solid outer ring (r=38.8..46.5)
  parts.push(
    `<path fill-rule="evenodd" d="M 50 3.5 A 46.5 46.5 0 1 1 49.99 3.5 Z M 50 11.2 A 38.8 38.8 0 1 0 50.01 11.2 Z" fill="${color}"/>`,
  );
  // 6 broad trapezoidal Imperial spokes + 6 notched inward gear blocks between spokes
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI * 0.5;
    // Tapered radial spoke (wider near outer ring, narrowing cleanly into inner hub)
    parts.push(
      `<polygon points="${pt(39.4, a - 0.145)} ${pt(39.4, a + 0.145)} ${pt(15.6, a + 0.085)} ${pt(15.6, a - 0.085)}" fill="${color}"/>`,
    );
    // Iconic inward cog block midway between adjacent spokes
    const m = a + Math.PI / 6;
    parts.push(
      `<polygon points="${pt(39.4, m - 0.18)} ${pt(39.4, m + 0.18)} ${pt(29.8, m + 0.13)} ${pt(29.8, m - 0.13)}" fill="${color}"/>`,
    );
  }
  // Central hollow circular hub ring with crisp hexagonal collar
  parts.push(
    `<path fill-rule="evenodd" d="M 50 33.8 A 16.2 16.2 0 1 1 49.99 33.8 Z M 50 40.6 A 9.4 9.4 0 1 0 50.01 40.6 Z" fill="${color}"/>`,
  );
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${parts.join('')}</svg>`;
}

export function getCanonEmblemSvg(id: CanonEmblemId, color?: string): string {
  const c =
    color ??
    (id === 'republic'
      ? '#74dcff'
      : id === 'cis'
        ? '#ff7a58'
        : id === 'rebel'
          ? '#ff9d42'
          : '#e4edf8');
  if (id === 'republic') return buildRepublicSvg(c);
  if (id === 'cis') return buildCisSvg(c);
  if (id === 'rebel') return buildRebelSvg(c);
  return buildEmpireSvg(c);
}

/** Resolve crisp AI planet / mission painting path for #saPlanetStage (returns null when Live 3D Preview should run!). */
export function resolveStagePaintingPath(spec: MenuPreviewSpec): string | null {
  if (spec.kind === 'planet') {
    const mapPaths: Record<string, string> = {
      coruscant: 'assets/maps/coruscant.jpg',
      hoth: 'assets/maps/hoth.jpg',
      scarif: 'assets/maps/scarif.jpg',
      kamino: 'assets/maps/kamino.jpg',
      death_star: 'assets/maps/death_star.jpg',
      cloud_city: 'assets/maps/cloud_city.jpg',
      cloud_city_day: 'assets/maps/cloud_city.jpg',
      geonosis: 'assets/maps/geonosis.jpg',
      naboo: 'assets/maps/naboo.jpg',
      lucrehulk_dock: 'assets/cards/map_lucrehulk_dock.jpg',
      endor_executor: 'assets/cards/map_endor_executor.jpg',
      star_forge: 'assets/maps/star_forge.jpg',
      korriban_orbit: 'assets/maps/korriban_orbit.jpg',
      asteroid_cove: 'assets/maps/asteroid_cove.jpg',
      starkiller_base: 'assets/maps/starkiller_base.jpg',
      supremacy_battle: 'assets/maps/supremacy_battle.jpg',
      vong_coruscant: 'assets/maps/vong_coruscant.jpg',
      vong_worldship: 'assets/maps/vong_worldship.jpg',
      tatooine: 'assets/maps/tatooine.jpg',
      malastare: 'assets/maps/malastare.jpg',
      tython: 'assets/maps/tython.jpg',
    };
    return mapPaths[spec.mapId] ?? null;
  }
  if (spec.kind === 'mission') {
    const missionPaths: Record<string, string> = {
      nonnah: 'assets/maps/nonnah.jpg',
      sullust: 'assets/maps/sullust.jpg',
      corellia: 'assets/maps/corellia.jpg',
      kile2: 'assets/maps/kile2.jpg',
      scarif_battle: 'assets/maps/scarif.jpg',
      rs_mos_eisley: 'assets/maps/tatooine.jpg',
      rs_barkhesh: 'assets/maps/barkhesh.jpg',
      rs_gerrard: 'assets/maps/gerrard.jpg',
      rs_jade_moon: 'assets/maps/jade_moon.jpg',
      rs_imperial_construction: 'assets/maps/balmorra.jpg',
      rs_taloraan: 'assets/maps/taloraan.jpg',
      rs_fest: 'assets/maps/hoth.jpg',
      rs_chandril: 'assets/maps/naboo.jpg',
      rs_mon_calamari: 'assets/maps/kamino.jpg',
      rs_kessel: 'assets/maps/asteroid_cove.jpg',
      rs_thyferra: 'assets/maps/thyferra.jpg',
      rs_beggars_canyon: 'assets/maps/tatooine.jpg',
      geonosis_jedi: 'assets/maps/geonosis.jpg',
      republic_commando: 'assets/maps/geonosis.jpg',
      escape_order_campaign: 'assets/maps/coruscant.jpg',
      escape_order_tython: 'assets/maps/tython.jpg',
      tython_free_roam: 'assets/maps/tython.jpg',
      escape_order_monolith: 'assets/maps/tython_night.jpg',
      order66_campaign: 'assets/maps/icemoon.jpg',
    };
    return missionPaths[spec.id] ?? null;
  }
  return null;
}

/** Resolve real UI-free in-game environment screenshot path for #saPlanetStage main image. */
export function resolveStageEnvScreenshotPath(spec: MenuPreviewSpec): string | null {
  if (spec.kind === 'planet') {
    const envPaths: Record<string, string> = {
      coruscant: 'assets/env/coruscant.jpg',
      hoth: 'assets/env/hoth.jpg',
      scarif: 'assets/env/scarif.jpg',
      kamino: 'assets/env/kamino.jpg',
      death_star: 'assets/env/death_star.jpg',
      cloud_city: 'assets/env/cloud_city.jpg',
      cloud_city_day: 'assets/env/cloud_city_day.jpg',
      geonosis: 'assets/env/geonosis.jpg',
      naboo: 'assets/env/naboo.jpg',
      lucrehulk_dock: 'assets/env/lucrehulk_dock.jpg',
      endor_executor: 'assets/env/endor_executor.jpg',
      star_forge: 'assets/env/star_forge.jpg',
      korriban_orbit: 'assets/env/korriban_orbit.jpg',
      asteroid_cove: 'assets/env/asteroid_cove.jpg',
      starkiller_base: 'assets/env/starkiller_base.jpg',
      supremacy_battle: 'assets/env/supremacy_battle.jpg',
      vong_coruscant: 'assets/env/vong_coruscant.jpg',
      vong_worldship: 'assets/env/vong_worldship.jpg',
      tatooine: 'assets/env/tatooine.jpg',
      malastare: 'assets/env/malastare.jpg',
      tython: 'assets/env/tython.jpg',
    };
    return envPaths[spec.mapId] ?? null;
  }
  if (spec.kind === 'mission') {
    const missionEnvPaths: Record<string, string> = {
      scarif_battle: 'assets/env/scarif_battle.jpg',
      nonnah: 'assets/env/nonnah.jpg',
      sullust: 'assets/env/sullust.jpg',
      corellia: 'assets/env/corellia.jpg',
      kile2: 'assets/env/kile2.jpg',
      rs_mos_eisley: 'assets/env/tatooine.jpg',
      rs_barkhesh: 'assets/env/meridian.jpg',
      rs_gerrard: 'assets/env/corellia.jpg',
      rs_jade_moon: 'assets/env/tython.jpg',
      rs_imperial_construction: 'assets/env/sullust.jpg',
      rs_taloraan: 'assets/env/cloud_city_day.jpg',
      rs_fest: 'assets/env/hoth.jpg',
      rs_chandril: 'assets/env/naboo.jpg',
      rs_mon_calamari: 'assets/env/kamino.jpg',
      rs_kessel: 'assets/env/asteroid_cove.jpg',
      rs_thyferra: 'assets/env/scarif.jpg',
      rs_beggars_canyon: 'assets/env/tatooine.jpg',
      geonosis_jedi: 'assets/env/geonosis.jpg',
      republic_commando: 'assets/env/geonosis.jpg',
      escape_order_campaign: 'assets/env/coruscant_speeder.jpg',
      escape_order_tython: 'assets/env/tython.jpg',
      tython_free_roam: 'assets/env/tython.jpg',
      escape_order_monolith: 'assets/env/tython.jpg',
      order66_campaign: 'assets/env/coruscant.jpg',
    };
    return missionEnvPaths[spec.id] ?? null;
  }
  return null;
}

// ============================================================================
// Unified Live 3D Menu Preview Panel (mounted inside #saPlanetStage)
// ============================================================================

export type MenuPreviewSpec =
  | { kind: 'era'; era: AssaultEra }
  | { kind: 'planet'; mapId: AssaultMapId | 'tatooine' | 'malastare' | 'tython' }
  | { kind: 'faction'; era: AssaultEra; faction: AssaultFaction }
  | { kind: 'ship'; variant: ShipVariant; livery?: FiresprayLivery }
  | { kind: 'speeder'; id: AirspeederId }
  | { kind: 'podracer'; id: PodracerId }
  | { kind: 'mission'; id: string }
  | { kind: 'showcase'; itemId: string };

export class MenuPreview3D {
  private renderer: THREE.WebGLRenderer | null = null;
  private envMap: THREE.Texture | null = null;
  private scene: THREE.Scene;
  private cam: THREE.PerspectiveCamera;
  private holder = new THREE.Group();
  private ringMesh: THREE.Mesh;
  private raf = 0;
  private running = false;
  private suppressed = false;
  private prevMs = 0;
  private elapsed = 0;
  private yaw = 0.65;
  private pitch = 0.22;
  private dist = 7.2;
  private currentKey = '';
  private loadToken = 0;
  private activeAnimate: ((dt: number, t: number) => void) | null = null;
  private isMobile: boolean;
  private spinEnabled = true;
  private spinVel = 0.42;
  private gpuReleasedForGame = false;
  private ctxLostListenerBound = false;
  private mountedContainer: HTMLElement | null = null;
  private activePreviewKeepKey: FotgModelKey | null = null;
  private activePreviewKeepOgKey: OgModelKey | null = null;
  private thumbCache = new Map<string, string>();
  private thumbQueue: Promise<void> = Promise.resolve();

  // Interactive Full-Screen 3D Showcase state (runs directly inside MenuPreview3D with zero Game-boot delay!)
  public showcaseActive = false;
  public showcaseCurrentItem: ShowcaseItem | null = null;
  private showcaseLoadToken = 0;
  private showcaseBuilt: ShowcaseBuiltModel | null = null;
  private showcaseState: ShowcaseAnimState = {
    sfoilsOpen: true,
    airbrakesOpen: false,
    enginesLit: false,
    actionActive: false,
    sfoilBlend: 1,
    airbrakeBlend: 0,
  };
  private showcaseYaw = 0.64;
  private showcasePitch = 0.24;
  private showcaseDist = 14;
  private showcaseTargetYaw = 0.64;
  private showcaseTargetPitch = 0.24;
  private showcaseTargetDist = 14;
  private showcaseBaseDist = 14;
  private showcaseAutoSpin = true;
  private showcaseAutoResumeT = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private stageEl: HTMLElement,
    private menuOverlayEl: HTMLElement,
    isMobile = false,
  ) {
    this.isMobile = isMobile;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x040812);

    // Fixed 3-point studio lighting rig (constant light count = 3, never mutated)
    const key = new THREE.DirectionalLight(0xfff2dc, 2.75);
    key.position.set(16, 22, 18);
    const rim = new THREE.DirectionalLight(0x6ad4ff, 1.55);
    rim.position.set(-18, 10, -20);
    const hemi = new THREE.HemisphereLight(0x88bce8, 0x161d2e, 0.92);
    this.scene.add(key, rim, hemi);

    // Subtle deep-space starfield shell outside maximum orbit zoom distance
    const starCount = 480;
    const starPos = new Float32Array(starCount * 3);
    let seed = 42421;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < starCount; i++) {
      const u = rnd() * 2 - 1;
      const th = rnd() * Math.PI * 2;
      const r = 78 + rnd() * 38;
      const sr = Math.sqrt(Math.max(0, 1 - u * u));
      starPos[i * 3] = Math.cos(th) * sr * r;
      starPos[i * 3 + 1] = u * r;
      starPos[i * 3 + 2] = Math.sin(th) * sr * r;
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const sMat = new THREE.PointsMaterial({ color: 0xdceeff, size: 0.48, transparent: true, opacity: 0.78 });
    this.scene.add(new THREE.Points(sGeo, sMat));

    // Holographic turntable ring
    const rGeo = new THREE.RingGeometry(2.35, 2.48, 56);
    rGeo.rotateX(-Math.PI * 0.5);
    const rMat = new THREE.MeshBasicMaterial({
      color: 0x56d8ff,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ringMesh = new THREE.Mesh(rGeo, rMat);
    this.ringMesh.position.y = -1.35;
    this.scene.add(this.ringMesh);

    this.scene.add(this.holder);
    this.cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 140);
  }

  private ensureRenderer(): THREE.WebGLRenderer | null {
    if (this.isMobile && this.gpuReleasedForGame) return null;
    if (this.renderer) return this.renderer;
    if (!this.ctxLostListenerBound) {
      this.ctxLostListenerBound = true;
      this.canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.renderer = null;
        this.envMap = null;
        this.scene.environment = null;
      });
    }
    try {
      const r = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: !this.isMobile,
        alpha: false,
        powerPreference: this.isMobile ? 'default' : 'high-performance',
      });
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobile ? 0.85 : 1.5));
      r.outputColorSpace = THREE.SRGBColorSpace;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = 1.12;
      if (!this.isMobile && !this.envMap) {
        try {
          const w = 512;
          const h = 256;
          const envCanvas = document.createElement('canvas');
          envCanvas.width = w;
          envCanvas.height = h;
          const ctx = envCanvas.getContext('2d');
          if (ctx) {
            const grad = ctx.createLinearGradient(0, 0, 0, h);
            grad.addColorStop(0.0, '#0e1726');
            grad.addColorStop(0.28, '#22344c');
            grad.addColorStop(0.46, '#58789e');
            grad.addColorStop(0.51, '#9cc2e6');
            grad.addColorStop(0.57, '#2c3a4c');
            grad.addColorStop(0.78, '#141c28');
            grad.addColorStop(1.0, '#070b14');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, w, h);

            const drawStudioSpot = (cx: number, cy: number, rad: number, inner: string, outer: string) => {
              const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
              rg.addColorStop(0, inner);
              rg.addColorStop(1, outer);
              ctx.fillStyle = rg;
              ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
            };
            // 4 broad overhead Venator hangar / ILM studio ceiling softboxes for crisp curved canopy & titanium highlights
            for (const lxFrac of [0.14, 0.38, 0.64, 0.88]) {
              drawStudioSpot(lxFrac * w, 54, 74, 'rgba(255,253,248,0.98)', 'rgba(140,185,235,0)');
            }
            // Twin key overhead studio strip glows (smooth vertical falloff, zero PMREM stippling)
            for (const kx of [w * 0.34, w * 0.68]) {
              drawStudioSpot(kx, 46, 34, 'rgba(255,255,255,1.0)', 'rgba(210,232,255,0)');
            }
            // Magnetic hangar portal cyan horizon glow & warm key rim bounce
            drawStudioSpot(256, 126, 140, 'rgba(170,228,255,0.72)', 'rgba(48,108,168,0)');
            drawStudioSpot(96, 132, 105, 'rgba(255,232,202,0.44)', 'rgba(72,82,96,0)');

            const equirect = new THREE.CanvasTexture(envCanvas);
            equirect.mapping = THREE.EquirectangularReflectionMapping;
            equirect.colorSpace = THREE.SRGBColorSpace;
            const pmrem = new THREE.PMREMGenerator(r);
            pmrem.compileEquirectangularShader();
            this.envMap = pmrem.fromEquirectangular(equirect).texture;
            this.scene.environment = this.envMap;
            equirect.dispose();
            pmrem.dispose();
          }
        } catch {
          // Safe fallback if PMREM unavailable on legacy GPU
        }
      }
      this.renderer = r;
      return r;
    } catch {
      return null;
    }
  }

  public setSuppressed(flag: boolean): void {
    this.suppressed = flag;
    this.syncVisible();
  }

  public setSpinEnabled(enabled: boolean): void {
    this.spinEnabled = enabled;
    if (!enabled) {
      this.spinVel = 0;
      this.yaw = 0.62;
    }
  }

  public mountCanvasInto(container: HTMLElement | null): void {
    if (container) {
      if (this.canvas.parentElement !== container) {
        container.appendChild(this.canvas);
      }
      this.canvas.style.display = 'block';
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.mountedContainer = container;
    } else {
      if (this.canvas.parentElement !== this.stageEl) {
        this.stageEl.insertBefore(this.canvas, this.stageEl.firstChild);
      }
      this.mountedContainer = null;
    }
    this.syncVisible();
  }

  public captureShipThumb(variant: ShipVariant, livery?: FiresprayLivery): Promise<string | null> {
    const key = `${variant}:${livery ?? ''}`;
    const cached = this.thumbCache.get(key);
    if (cached) return Promise.resolve(cached);

    const run = async (): Promise<string | null> => {
      if (this.showcaseActive) return null;
      const hit = this.thumbCache.get(key);
      if (hit) return hit;
      const base = assetUrl('assets/fotg/');
      const mob = this.isMobile;
      try {
        let built: ReturnType<typeof buildFotgFighterMesh> = null;
        if (isOgShipVariant(variant)) {
          const ogKey = OG_VARIANT_TO_KEY[variant];
          if (mob) {
            const keepOg = new Set<OgModelKey>([ogKey]);
            if (this.activePreviewKeepOgKey) keepOg.add(this.activePreviewKeepOgKey);
            evictOgModelsExcept(keepOg);
            const keepFotg = new Set<FotgModelKey>();
            if (this.activePreviewKeepKey) keepFotg.add(this.activePreviewKeepKey);
            evictFotgModelsExcept(keepFotg);
          }
          await loadOgModel(ogKey, mob);
          built = buildOgFighterMesh(variant, false);
          if (!built && mob) {
            evictFotgModelsExcept(new Set());
            evictOgModelsExcept(new Set());
            await loadOgModel(ogKey, mob);
            built = buildOgFighterMesh(variant, false);
          }
        } else {
          const keyToLoad: FotgModelKey =
            variant === 'firespray' && livery === 'jango' ? 'firespray_jango' : (variant as FotgModelKey);
          if (mob) {
            const keepFotg = new Set<FotgModelKey>([keyToLoad]);
            if (variant === 'firespray') keepFotg.add('firespray');
            if (this.activePreviewKeepKey) keepFotg.add(this.activePreviewKeepKey);
            evictFotgModelsExcept(keepFotg);
            const keepOg = new Set<OgModelKey>();
            if (this.activePreviewKeepOgKey) keepOg.add(this.activePreviewKeepOgKey);
            evictOgModelsExcept(keepOg);
          }
          await loadFotgModel(keyToLoad, mob, base);
          if (variant === 'firespray') await loadFotgModel('firespray', mob, base);
          built = buildFotgFighterMesh(variant, false, livery);
          if (!built && mob) {
            evictFotgModelsExcept(new Set());
            evictOgModelsExcept(new Set());
            await loadFotgModel(keyToLoad, mob, base);
            if (variant === 'firespray') await loadFotgModel('firespray', mob, base);
            built = buildFotgFighterMesh(variant, false, livery);
          }
        }

        // Never render or cache a procedural placeholder X-Wing when the real GLB is missing or throttled
        if (!built || this.showcaseActive) return null;

        const r = this.ensureRenderer();
        if (!r) return null;

        const savedChildren = [...this.holder.children];
        const savedAnim = this.activeAnimate;
        const savedRingVis = this.ringMesh.visible;
        const savedRingY = this.ringMesh.position.y;
        const savedRingScale = this.ringMesh.scale.x;
        const savedYaw = this.yaw;
        const savedPitch = this.pitch;
        const savedDist = this.dist;
        const savedW = Math.max(120, Math.round(this.canvas.clientWidth || 560));
        const savedH = Math.max(80, Math.round(this.canvas.clientHeight || 315));
        const savedAsp = this.cam.aspect;

        while (this.holder.children.length > 0) this.holder.remove(this.holder.children[0]);
        this.activeAnimate = null;

        for (const f of built.muzzleFlashes) f.visible = false;
        for (const p of built.plumes) p.visible = true;
        built.model.traverse((c) => {
          if (c.name === 'gear') c.visible = false;
        });
        if (built.foilPivots) {
          for (const fp of built.foilPivots) {
            const ax = fp.axis ?? 'z';
            fp.group.rotation[ax] = fp.openAngle;
          }
        }
        this.mountNormalized(built.model, true, 2.25);

        const tw = 384;
        const th = 216;
        const prevPr = r.getPixelRatio();
        r.setPixelRatio(1);
        r.setSize(tw, th, false);
        this.cam.aspect = tw / th;
        this.cam.updateProjectionMatrix();
        const cosP = Math.cos(this.pitch);
        const sinP = Math.sin(this.pitch);
        this.cam.position.set(
          Math.sin(this.yaw) * cosP * this.dist,
          sinP * this.dist,
          Math.cos(this.yaw) * cosP * this.dist,
        );
        this.cam.lookAt(0, 0, 0);
        r.render(this.scene, this.cam);
        let dataUrl: string | null = null;
        try {
          dataUrl = this.canvas.toDataURL('image/jpeg', 0.86);
        } catch {
          dataUrl = null;
        }

        while (this.holder.children.length > 0) this.holder.remove(this.holder.children[0]);
        for (const ch of savedChildren) this.holder.add(ch);
        this.activeAnimate = savedAnim;
        this.ringMesh.visible = savedRingVis;
        this.ringMesh.position.y = savedRingY;
        this.ringMesh.scale.setScalar(savedRingScale);
        this.yaw = savedYaw;
        this.pitch = savedPitch;
        this.dist = savedDist;
        r.setPixelRatio(prevPr);
        r.setSize(savedW, savedH, false);
        this.cam.aspect = savedAsp;
        this.cam.updateProjectionMatrix();
        if (this.running) {
          const cP = Math.cos(this.pitch);
          const sP = Math.sin(this.pitch);
          this.cam.position.set(
            Math.sin(this.yaw) * cP * this.dist,
            sP * this.dist,
            Math.cos(this.yaw) * cP * this.dist,
          );
          this.cam.lookAt(0, 0, 0);
          r.render(this.scene, this.cam);
        }

        if (mob) {
          const keepFotg = new Set<FotgModelKey>();
          if (this.activePreviewKeepKey) keepFotg.add(this.activePreviewKeepKey);
          evictFotgModelsExcept(keepFotg);
          const keepOg = new Set<OgModelKey>();
          if (this.activePreviewKeepOgKey) keepOg.add(this.activePreviewKeepOgKey);
          evictOgModelsExcept(keepOg);
        }

        if (dataUrl) {
          this.thumbCache.set(key, dataUrl);
        }
        return dataUrl;
      } catch {
        return null;
      }
    };

    const next = this.thumbQueue.then(run, run);
    this.thumbQueue = next.then(() => {}, () => {});
    return next;
  }

  private shouldRender(): boolean {
    if (this.showcaseActive) {
      return !document.hidden;
    }
    if (this.suppressed) return false;
    if (document.hidden) return false;
    if (this.menuOverlayEl.style.display === 'none') return false;
    if (this.canvas.style.display === 'none') return false;
    if (this.mountedContainer) {
      if (!this.mountedContainer.isConnected) return false;
      const rect = this.mountedContainer.getBoundingClientRect();
      return rect.width > 16 && rect.height > 16;
    }
    if (this.stageEl.style.display === 'none') return false;
    const rect = this.stageEl.getBoundingClientRect();
    return rect.width > 16 && rect.height > 16;
  }

  /**
   * Open any catalog entry immediately in the Full-Screen Interactive 3D Showcase Viewer
   * using this already-warm WebGL context (no full engine preload required!).
   */
  public async openFullscreenShowcase(
    hostEl: HTMLElement,
    item: ShowcaseItem,
    preserveCamera = false,
    onLoadingChange?: (loading: boolean, errMsg?: string) => void,
  ): Promise<boolean> {
    const tok = ++this.showcaseLoadToken;
    this.loadToken++;
    this.showcaseActive = true;
    this.gpuReleasedForGame = false;
    this.showcaseCurrentItem = item;
    this.showcaseBuilt = null;
    this.clearHolder();
    this.ringMesh.visible = false;
    this.cam.fov = 42;
    this.cam.far = 1200;
    this.cam.updateProjectionMatrix();
    this.mountCanvasInto(hostEl);
    this.ensureRenderer();
    this.syncVisible();
    onLoadingChange?.(true);

    let errMsg: string | undefined;
    try {
      const timeoutPromise = new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), 20_000);
      });
      const built = await Promise.race([buildShowcaseModel(item, this.isMobile), timeoutPromise]);
      if (tok !== this.showcaseLoadToken || !this.showcaseActive) return false;
      if (!built || built.root.children.length === 0) {
        errMsg = '3D model timed out or could not be loaded.';
        return false;
      }

      this.clearHolder();
      this.showcaseBuilt = built;
      if (!preserveCamera) {
        this.showcaseState = {
          sfoilsOpen: true,
          airbrakesOpen: false,
          enginesLit: false,
          actionActive: false,
          sfoilBlend: 1,
          airbrakeBlend: 0,
        };
      }

      const obj = built.root;
      this.holder.add(obj);
      this.holder.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(0.5, size.x, size.y, size.z);
      const targetSpan = item.category === 'capitals' ? 16 : item.category === 'troopers' ? 3.2 : 11;
      const normScale = targetSpan / maxDim;
      obj.scale.multiplyScalar(normScale);
      obj.position.sub(center.multiplyScalar(normScale));

      this.holder.updateMatrixWorld(true);
      const box2 = new THREE.Box3().setFromObject(obj);
      const size2 = box2.getSize(new THREE.Vector3());
      const radius = Math.max(1.2, size2.length() * 0.5);

      this.ringMesh.visible = true;
      this.ringMesh.scale.setScalar(Math.max(0.32, (radius / 5.4) * (5.725 / 2.415)));
      this.ringMesh.position.set(0, -size2.y * 0.52 - 0.35, 0);

      this.showcaseBaseDist = Math.max(3.2, radius * 2.25);
      if (!preserveCamera) {
        this.showcaseDist = this.showcaseBaseDist;
        this.showcaseTargetDist = this.showcaseBaseDist;
        this.showcaseYaw = item.category === 'troopers' ? 0.32 : 0.64;
        this.showcasePitch = item.category === 'troopers' ? 0.14 : 0.24;
        this.showcaseTargetYaw = this.showcaseYaw;
        this.showcaseTargetPitch = this.showcasePitch;
        this.showcaseAutoSpin = true;
        this.showcaseAutoResumeT = 0;
      }
      return true;
    } catch (err) {
      if (tok === this.showcaseLoadToken && this.showcaseActive) {
        errMsg = (err as Error)?.message ?? 'Failed to load 3D model.';
      }
      return false;
    } finally {
      if (tok === this.showcaseLoadToken) {
        onLoadingChange?.(false, errMsg);
      }
    }
  }

  public closeFullscreenShowcase(): void {
    this.showcaseLoadToken++;
    this.showcaseActive = false;
    this.showcaseCurrentItem = null;
    this.showcaseBuilt = null;
    this.clearHolder();
    this.cam.fov = 40;
    this.cam.far = 140;
    this.cam.updateProjectionMatrix();
    this.currentKey = '';
    this.mountCanvasInto(null);
    this.syncVisible();
  }

  public orbitShowcase(dYaw: number, dPitch: number): void {
    this.showcaseTargetYaw += dYaw;
    this.showcaseTargetPitch = Math.max(-1.25, Math.min(1.25, this.showcaseTargetPitch + dPitch));
    this.showcaseAutoSpin = false;
    this.showcaseAutoResumeT = 3.8;
  }

  public zoomShowcase(mult: number): void {
    this.showcaseTargetDist = Math.max(
      this.showcaseBaseDist * 0.36,
      Math.min(this.showcaseBaseDist * 2.5, this.showcaseTargetDist * mult),
    );
  }

  public resetShowcaseCamera(): void {
    const isChar = this.showcaseCurrentItem?.category === 'troopers';
    this.showcaseTargetYaw = isChar ? 0.32 : 0.64;
    this.showcaseTargetPitch = isChar ? 0.14 : 0.24;
    this.showcaseTargetDist = this.showcaseBaseDist;
    this.showcaseAutoSpin = true;
    this.showcaseAutoResumeT = 0;
  }

  public getShowcaseState(): ShowcaseAnimState {
    return { ...this.showcaseState };
  }

  public toggleShowcaseSfoils(): boolean {
    this.showcaseState.sfoilsOpen = !this.showcaseState.sfoilsOpen;
    return this.showcaseState.sfoilsOpen;
  }

  public toggleShowcaseAirbrakes(): boolean {
    this.showcaseState.airbrakesOpen = !this.showcaseState.airbrakesOpen;
    return this.showcaseState.airbrakesOpen;
  }

  public toggleShowcaseEngines(): boolean {
    this.showcaseState.enginesLit = !this.showcaseState.enginesLit;
    if (this.showcaseBuilt) {
      for (const p of this.showcaseBuilt.plumes) {
        p.visible = this.showcaseState.enginesLit;
      }
      if (this.showcaseBuilt.capitalGlowGroup) {
        this.showcaseBuilt.capitalGlowGroup.visible = this.showcaseState.enginesLit;
      }
    }
    return this.showcaseState.enginesLit;
  }

  public toggleShowcaseAction(): boolean {
    this.showcaseState.actionActive = !this.showcaseState.actionActive;
    return this.showcaseState.actionActive;
  }

  public async cycleShowcaseLivery(
    hostEl: HTMLElement,
    onLoadingChange?: (loading: boolean, errMsg?: string) => void,
  ): Promise<ShowcaseItem | null> {
    const cur = this.showcaseCurrentItem;
    if (!cur) return null;
    let nextId: string | null = null;
    if (cur.shipVariant === 'firespray') {
      nextId = cur.livery === 'jango' ? 'ship_firespray_boba' : 'ship_firespray_jango';
    } else if (
      cur.shipVariant === 'eta2_anakin' ||
      cur.shipVariant === 'eta2_obiwan' ||
      cur.shipVariant === 'eta2_ahsoka' ||
      cur.shipVariant === 'eta2_mace' ||
      cur.shipVariant === 'eta2_mustafar' ||
      cur.shipVariant === 'eta2_utapau'
    ) {
      const order = [
        'ship_eta2_anakin',
        'ship_eta2_obiwan',
        'ship_eta2_ahsoka',
        'ship_eta2_mace',
        'ship_eta2_mustafar',
        'ship_eta2_utapau',
      ];
      const idx = order.indexOf(cur.id);
      nextId = order[(idx + 1) % order.length];
    }
    if (!nextId) return null;
    const nextItem = findShowcaseItem(nextId);
    if (!nextItem) return null;
    const prevSfoils = this.showcaseState.sfoilsOpen;
    const prevEngines = this.showcaseState.enginesLit;
    const ok = await this.openFullscreenShowcase(hostEl, nextItem, true, onLoadingChange);
    if (!ok) return null;
    this.showcaseState.sfoilsOpen = prevSfoils;
    this.showcaseState.enginesLit = prevEngines;
    if (this.showcaseBuilt) {
      for (const p of this.showcaseBuilt.plumes) p.visible = prevEngines;
    }
    return nextItem;
  }

  public syncVisible(): void {
    const active = this.shouldRender();
    if (active && !this.running) {
      this.running = true;
      this.prevMs = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    } else if (!active && this.running) {
      this.running = false;
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  public show(spec: MenuPreviewSpec): void {
    if (this.showcaseActive) return;
    if (this.isMobile && this.gpuReleasedForGame) return;
    const key = JSON.stringify(spec);
    this.syncVisible();
    if (key === this.currentKey) return;
    this.currentKey = key;
    const tok = ++this.loadToken;
    void this.loadSpec(spec, tok);
  }

  private clearHolder(): void {
    this.activeAnimate = null;
    while (this.holder.children.length > 0) {
      this.holder.remove(this.holder.children[0]);
    }
  }

  private mountNormalized(obj: THREE.Object3D, showRing: boolean, targetRadius = 2.25): void {
    if (this.showcaseActive) return;
    this.clearHolder();
    this.holder.add(obj);
    this.holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const rad = Math.max(0.25, size.length() * 0.5);
    const scale = targetRadius / rad;
    obj.scale.multiplyScalar(scale);
    obj.position.sub(center.multiplyScalar(scale));

    this.holder.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(obj);
    const sz2 = box2.getSize(new THREE.Vector3());
    this.ringMesh.visible = showRing;
    this.ringMesh.position.y = -sz2.y * 0.52 - 0.16;
    const rScale = Math.max(0.65, Math.max(sz2.x, sz2.z) * 0.34);
    this.ringMesh.scale.setScalar(rScale);

    this.dist = 6.2;
    this.pitch = showRing ? 0.24 : 0.16;
    this.yaw = 0.62;
  }

  private async loadSpec(spec: MenuPreviewSpec, tok: number): Promise<void> {
    if (this.showcaseActive) return;
    const base = assetUrl('assets/fotg/');
    const mob = this.isMobile;

    try {
      if (spec.kind === 'planet') {
        const diorama = await buildPlanetDiorama(spec.mapId, mob);
        if (tok !== this.loadToken || this.showcaseActive) return;
        this.mountNormalized(diorama.root, false, 2.35);
        this.activeAnimate = diorama.animate;
        return;
      }

      if (spec.kind === 'era') {
        const grp = new THREE.Group();
        if (spec.era === 'old_republic') {
          await preloadOgModels(['starforge', 'hammerhead', 'sith_destroyer'], mob);
          if (tok !== this.loadToken) return;
          const sf = cloneOgModel('starforge');
          const hh = cloneOgModel('hammerhead');
          const sd = cloneOgModel('sith_destroyer');
          if (sf) {
            const w = normalizeModelToSize(sf, 2.7);
            w.position.set(0, 0.35, -0.8);
            grp.add(w);
          }
          if (hh) {
            const w = normalizeModelToSize(hh, 1.9);
            w.position.set(-1.4, -0.1, 0.8);
            w.rotation.y = 0.6;
            grp.add(w);
          }
          if (sd) {
            const w = normalizeModelToSize(sd, 2.1);
            w.position.set(1.4, 0.1, 0.65);
            w.rotation.y = -0.6;
            grp.add(w);
          }
        } else if (spec.era === 'sequel') {
          await preloadOgModels(['finalizer', 'xj_wing', 'fo_tie_sf'], mob);
          if (tok !== this.loadToken) return;
          const fn = cloneOgModel('finalizer');
          const xw = cloneOgModel('xj_wing');
          const tf = cloneOgModel('fo_tie_sf');
          if (fn) {
            const w = normalizeModelToSize(fn, 2.8);
            w.position.set(1.1, 0.2, -0.3);
            w.rotation.y = -0.65;
            grp.add(w);
          }
          if (xw) {
            const w = normalizeModelToSize(xw, 1.15);
            w.position.set(-1.35, 0.35, 0.9);
            w.rotation.y = 0.65;
            grp.add(w);
          }
          if (tf) {
            const w = normalizeModelToSize(tf, 0.95);
            w.position.set(1.45, 0.72, 1.1);
            w.rotation.y = -0.5;
            grp.add(w);
          }
        } else if (spec.era === 'yuuzhan_vong') {
          await preloadOgModels(['vong_worldship', 'vong_coralskipper', 'xj_wing'], mob);
          if (tok !== this.loadToken) return;
          const ws = cloneOgModel('vong_worldship');
          const cs = cloneOgModel('vong_coralskipper');
          const xw = cloneOgModel('xj_wing');
          if (ws) {
            const w = normalizeModelToSize(ws, 2.8);
            w.position.set(1.0, 0.15, -0.4);
            grp.add(w);
          }
          if (cs) {
            const w = normalizeModelToSize(cs, 1.1);
            w.position.set(-1.1, 0.55, 1.0);
            grp.add(w);
          }
          if (xw) {
            const w = normalizeModelToSize(xw, 1.15);
            w.position.set(-1.5, -0.25, 0.85);
            grp.add(w);
          }
        } else if (spec.era === 'clone_wars') {
          await preloadFotgModels(['venator', 'lucrehulk', 'munificent'], mob);
          if (tok !== this.loadToken) return;
          const ven = cloneFotgModel('venator');
          const lh = cloneFotgModel('lucrehulk');
          const mun = cloneFotgModel('munificent');
          if (ven) {
            const w = normalizeModelToSize(ven, 2.8);
            w.position.set(-1.55, 0.28, 0.35);
            w.rotation.y = 0.55;
            grp.add(w);
          }
          if (lh) {
            const w = normalizeModelToSize(lh, 2.6);
            w.position.set(1.55, -0.18, -0.35);
            w.rotation.y = -0.65;
            grp.add(w);
          }
          if (mun) {
            const w = normalizeModelToSize(mun, 1.5);
            w.position.set(1.2, 0.72, 0.95);
            w.rotation.y = -0.5;
            grp.add(w);
          }
        } else {
          await preloadFotgModels(['homeone', 'starfighter', 'isd', 'executor'], mob);
          if (tok !== this.loadToken) return;
          const h1 = cloneFotgModel('homeone');
          const xw = cloneFotgModel('starfighter');
          const isd = cloneFotgModel('isd');
          const ex = cloneFotgModel('executor');
          if (h1) {
            const w = normalizeModelToSize(h1, 2.5);
            w.position.set(-1.55, -0.1, 0.45);
            w.rotation.y = 0.65;
            grp.add(w);
          }
          if (xw) {
            const w = normalizeModelToSize(xw, 0.95);
            w.position.set(-0.55, 0.65, 1.1);
            w.rotation.y = 0.75;
            grp.add(w);
          }
          if (isd) {
            const w = normalizeModelToSize(isd, 2.6);
            w.position.set(1.55, 0.15, -0.2);
            w.rotation.y = -0.75;
            grp.add(w);
          }
          if (ex) {
            const w = normalizeModelToSize(ex, 2.9);
            w.position.set(1.1, 0.85, -1.25);
            w.rotation.y = -0.6;
            grp.add(w);
          }
        }
        this.mountNormalized(grp, true, 2.45);
        return;
      }

      if (spec.kind === 'faction') {
        const grp = new THREE.Group();
        if (spec.era === 'old_republic' || spec.era === 'sequel' || spec.era === 'yuuzhan_vong') {
          const ogKeys: OgModelKey[] =
            spec.era === 'old_republic'
              ? spec.faction === 'alliance'
                ? ['hammerhead', 'aurek', 'ebon_hawk']
                : ['sith_destroyer', 'sith_fighter', 'sith_interceptor']
              : spec.era === 'sequel'
                ? spec.faction === 'alliance'
                  ? ['xj_wing', 'yt2400', 'btlb_ywing']
                  : ['finalizer', 'fo_tie', 'fo_tie_sf']
                : spec.faction === 'alliance'
                  ? ['xj_wing', 'moldycrow', 'yt2400']
                  : ['vong_dreadnought', 'vong_coralskipper', 'vong_gunship'];
          await preloadOgModels(ogKeys, mob);
          if (tok !== this.loadToken) return;
          const cap = cloneOgModel(ogKeys[0]);
          const f1 = cloneOgModel(ogKeys[1]);
          const f2 = cloneOgModel(ogKeys[2]);
          if (cap) {
            const w = normalizeModelToSize(cap, 3.0);
            w.position.set(0, 0.1, -0.35);
            grp.add(w);
          }
          if (f1) {
            const w = normalizeModelToSize(f1, 1.15);
            w.position.set(-1.25, 0.48, 1.15);
            grp.add(w);
          }
          if (f2) {
            const w = normalizeModelToSize(f2, 1.0);
            w.position.set(1.22, -0.22, 1.2);
            grp.add(w);
          }
          this.mountNormalized(grp, true, 2.35);
          return;
        }
        const keys: FotgModelKey[] =
          spec.era === 'clone_wars'
            ? spec.faction === 'alliance'
              ? ['venator', 'arc170', 'eta2_anakin']
              : ['munificent', 'vulture', 'tridroid']
            : spec.faction === 'alliance'
              ? ['homeone', 'starfighter', 'awing']
              : ['isd', 'tie_fighter', 'tie_interceptor'];
        await preloadFotgModels(keys, mob);
        if (tok !== this.loadToken) return;
        const cap = cloneFotgModel(keys[0]);
        const f1 = cloneFotgModel(keys[1]);
        const f2 = cloneFotgModel(keys[2]);
        if (cap) {
          const w = normalizeModelToSize(cap, 3.2);
          w.position.set(0, 0.1, -0.35);
          grp.add(w);
        }
        if (f1) {
          const w = normalizeModelToSize(f1, 1.15);
          w.position.set(-1.25, 0.48, 1.15);
          grp.add(w);
        }
        if (f2) {
          const w = normalizeModelToSize(f2, 1.0);
          w.position.set(1.22, -0.22, 1.2);
          grp.add(w);
        }
        this.mountNormalized(grp, true, 2.35);
        return;
      }

      if (spec.kind === 'ship') {
        if (isOgShipVariant(spec.variant)) {
          const ogKey = OG_VARIANT_TO_KEY[spec.variant];
          this.activePreviewKeepOgKey = ogKey;
          this.activePreviewKeepKey = null;
          if (mob) {
            evictFotgModelsExcept(new Set());
            evictOgModelsExcept(new Set([ogKey]));
          }
          await loadOgModel(ogKey, mob);
          if (tok !== this.loadToken) return;
          let built = buildOgFighterMesh(spec.variant, false);
          if (!built && mob) {
            evictFotgModelsExcept(new Set());
            evictOgModelsExcept(new Set());
            await loadOgModel(ogKey, mob);
            if (tok !== this.loadToken) return;
            built = buildOgFighterMesh(spec.variant, false);
          }
          if (!built) {
            this.clearHolder();
            return;
          }
          for (const f of built.muzzleFlashes) f.visible = false;
          for (const p of built.plumes) p.visible = true;
          this.mountNormalized(built.model, true, 2.25);
          return;
        }
        const keyToLoad: FotgModelKey =
          spec.variant === 'firespray' && spec.livery === 'jango'
            ? 'firespray_jango'
            : (spec.variant as FotgModelKey);
        this.activePreviewKeepKey = keyToLoad;
        this.activePreviewKeepOgKey = null;
        if (mob) {
          const keepFotg = new Set<FotgModelKey>([keyToLoad]);
          if (spec.variant === 'firespray') keepFotg.add('firespray');
          evictFotgModelsExcept(keepFotg);
          evictOgModelsExcept(new Set());
        }
        await loadFotgModel(keyToLoad, mob, base);
        if (spec.variant === 'firespray') await loadFotgModel('firespray', mob, base);
        if (tok !== this.loadToken) return;
        let built = buildFotgFighterMesh(spec.variant, false, spec.livery);
        if (!built && mob) {
          evictFotgModelsExcept(new Set());
          evictOgModelsExcept(new Set());
          await loadFotgModel(keyToLoad, mob, base);
          if (spec.variant === 'firespray') await loadFotgModel('firespray', mob, base);
          if (tok !== this.loadToken) return;
          built = buildFotgFighterMesh(spec.variant, false, spec.livery);
        }
        if (!built) {
          this.clearHolder();
          return;
        }
        for (const f of built.muzzleFlashes) f.visible = false;
        for (const p of built.plumes) p.visible = true;
        built.model.traverse((c) => {
          if (c.name === 'gear') c.visible = false;
        });
        if (built.foilPivots) {
          for (const fp of built.foilPivots) {
            const ax = fp.axis ?? 'z';
            fp.group.rotation[ax] = fp.openAngle;
          }
        }
        this.mountNormalized(built.model, true, 2.25);
        return;
      }

      if (spec.kind === 'speeder') {
        const keyMap: Partial<Record<AirspeederId, FotgModelKey>> = {
          xj6: 'xj6',
          koro2: 'koro2',
          laat_guard: 'laat',
        };
        const fk = keyMap[spec.id];
        if (fk) await loadFotgModel(fk, mob, base);
        if (tok !== this.loadToken) return;
        const sp = buildAirspeederMesh(spec.id, mob);
        this.mountNormalized(sp.root, true, 2.2);
        return;
      }

      if (spec.kind === 'podracer') {
        await loadPodracerModel(spec.id, mob);
        if (tok !== this.loadToken) return;
        const pod = buildPodracerDisplayModel(spec.id, mob);
        this.mountNormalized(pod.root, true, 2.3);
        this.activeAnimate = (dt, t) => {
          for (const f of pod.fans) f.rotation.z += dt * 10;
          const s = 1 + Math.sin(t * 16) * 0.18;
          pod.binderGroup.scale.set(1, s, s);
        };
        return;
      }

      if (spec.kind === 'mission') {
        if (spec.id === 'nonnah' || spec.id === 'sullust' || spec.id === 'corellia' || spec.id === 'kile2' || spec.id.startsWith('rs_')) {
          const heroVar: ShipVariant = spec.id === 'rs_mos_eisley' || spec.id === 'rs_barkhesh' ? 'ywing' : spec.id === 'rs_beggars_canyon' || spec.id === 'rs_taloraan' || spec.id === 'rs_jade_moon' ? 'awing' : 'starfighter';
          await loadFotgModel(heroVar, mob, base);
          if (tok !== this.loadToken) return;
          const built = buildFotgFighterMesh(heroVar, false) ?? buildRogueLiteFighterMesh(heroVar);
          for (const f of built.muzzleFlashes) f.visible = false;
          this.mountNormalized(built.model, true, 2.25);
          return;
        }
        if (spec.id === 'geonosis_jedi') {
          await loadFotgModel('delta7', mob, base);
          if (tok !== this.loadToken) return;
          const built = buildFotgFighterMesh('delta7', false) ?? buildRogueLiteFighterMesh('delta7');
          for (const f of built.muzzleFlashes) f.visible = false;
          this.mountNormalized(built.model, true, 2.25);
          return;
        }
        if (spec.id === 'republic_commando') {
          const b2Skin = new DroidEnemySkin('b2', false, mob);
          const [gun] = await Promise.all([loadDc17mGlb(), b2Skin.ready]);
          if (tok !== this.loadToken) return;
          const grp = new THREE.Group();
          b2Skin.syncPose(0, 'shoot', 0.016);
          const wB2 = normalizeModelToSize(b2Skin.group, 2.5);
          wB2.position.set(0.95, 0, -0.3);
          wB2.rotation.y = -0.35;
          grp.add(wB2);
          if (gun) {
            const wGun = normalizeModelToSize(gun, 2.1);
            wGun.position.set(-0.85, 0.12, 0.45);
            wGun.rotation.set(0.15, 0.55, -0.1);
            grp.add(wGun);
          }
          this.mountNormalized(grp, true, 2.3);
          this.activeAnimate = (dt, t) => {
            b2Skin.syncPose(t, 'shoot', dt);
          };
          return;
        }
        if (spec.id === 'order66_campaign') {
          const [, guard] = await Promise.all([
            loadFotgModel('arc170', mob, base),
            buildStaticHangarCloneGuard('clone_p2', mob),
          ]);
          if (tok !== this.loadToken) return;
          const grp = new THREE.Group();
          const arc = cloneFotgModel('arc170');
          if (arc) {
            const w = normalizeModelToSize(arc, 2.5);
            w.position.set(-0.65, 0.45, -0.45);
            grp.add(w);
          }
          if (guard) {
            const w = normalizeModelToSize(guard, 2.1);
            w.position.set(0.95, -0.25, 0.6);
            grp.add(w);
          }
          this.mountNormalized(grp, true, 2.35);
          if (guard) {
            this.activeAnimate = (_dt, t) => {
              updateHangarCloneGuard(guard, t, false);
            };
          }
          return;
        }
        // Campaign / Tython / Tython Free Roam / Act IV Monolith:
        // Mandalorian Orbital Tython Globe for Tython modes; Mace + Monolith for Campaign / Act IV (spoiler-free)
        const isTython = spec.id === 'escape_order_tython' || spec.id === 'tython_free_roam';
        if (isTython) {
          const diorama = await buildPlanetDiorama('tython', mob);
          if (tok !== this.loadToken) return;
          this.mountNormalized(diorama.root, false, 2.35);
          this.activeAnimate = diorama.animate;
          return;
        }
        const maceSrc = await loadMaceWinduSource(mob);
        if (tok !== this.loadToken) return;
        const grp = new THREE.Group();
        const monolith = new THREE.Mesh(
          new THREE.BoxGeometry(1.05, 3.6, 0.52),
          applyPbrSurface(
            new THREE.MeshStandardMaterial({
              color: 0x12101a,
              roughness: 0.28,
              metalness: 0.65,
            }),
            'sithObsidian',
            { repeatX: 2, repeatY: 4 },
          ),
        );
        monolith.position.set(0, 1.8, -1.15);
        const runeGlow = new THREE.Mesh(
          new THREE.BoxGeometry(0.16, 2.65, 0.56),
          new THREE.MeshBasicMaterial({
            color: 0xc254ff,
            transparent: true,
            opacity: 0.85,
          }),
        );
        runeGlow.position.set(0, 1.85, -1.15);
        const plinth = new THREE.Mesh(
          new THREE.CylinderGeometry(1.55, 1.85, 0.24, 16),
          applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x242834, roughness: 0.72, metalness: 0.35 }), 'imperialDarkSteel', { repeatX: 2, repeatY: 2 }),
        );
        plinth.position.y = -0.12;
        grp.add(monolith, runeGlow, plinth);

        const saber = new Saber(0xb84cff, false);
        saber.on = true;
        saber.group.position.set(-0.34, 1.05, 0.86);
        saber.group.rotation.set(0.45, 0, -0.26);
        saber.update(0.5, true, false);
        grp.add(saber.group);

        let maceSkin: MaceWinduSkin | null = null;
        if (maceSrc) {
          maceSkin = new MaceWinduSkin(maceSrc, mob);
          maceSkin.setMissingLeftArm(false);
          maceSkin.group.position.set(0, 0, 0.58);
          maceSkin.syncShowcasePose(0, true);
          grp.add(maceSkin.group);
        }
        this.mountNormalized(grp, true, 2.35);
        const handWorld = new THREE.Vector3();
        this.activeAnimate = (dt, t) => {
          if (maceSkin) {
            maceSkin.syncShowcasePose(t, true);
            grp.updateMatrixWorld(true);
            maceSkin.getRightHandWorldPosition(handWorld);
            grp.worldToLocal(handWorld);
            saber.group.position.copy(handWorld);
          }
          saber.update(dt, true, false);
          saber.group.rotation.set(0.56 + Math.sin(t * 1.35) * 0.09, -0.16 + Math.sin(t * 1.05) * 0.10, -0.38);
          runeGlow.scale.x = 0.88 + Math.sin(t * 2.1) * 0.10;
        };
        return;
      }

      if (spec.kind === 'showcase') {
        const item = findShowcaseItem(spec.itemId);
        if (!item) return;
        const built = await buildShowcaseModel(item, mob);
        if (tok !== this.loadToken) return;
        for (const p of built.plumes) p.visible = true;
        if (built.capitalGlowGroup) built.capitalGlowGroup.visible = true;
        this.mountNormalized(built.root, true, 2.25);
        const previewState: ShowcaseAnimState = {
          sfoilsOpen: true,
          airbrakesOpen: false,
          enginesLit: true,
          actionActive: item.kind === 'mace_windu' || item.kind === 'podracer' || item.kind === 'atte' || item.category === 'walkers',
          sfoilBlend: 1,
          airbrakeBlend: 0,
        };
        if (built.animate) {
          const fn = built.animate;
          this.activeAnimate = (dt, t) => fn(dt, t, previewState);
        }
      }
    } catch (e) {
      console.warn('MenuPreview3D load fallback:', e);
    }
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    if (!this.shouldRender()) {
      this.running = false;
      this.raf = 0;
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - this.prevMs) * 0.001));
    this.prevMs = now;
    this.elapsed += dt;

    if (this.showcaseActive) {
      const gp = getBestGamepad();
      if (gp) {
        const pst = readGamepadState(gp);
        if (Math.abs(pst.rx) > 0.14 || Math.abs(pst.ry) > 0.14) {
          this.orbitShowcase(-pst.rx * 2.1 * dt, pst.ry * 1.6 * dt);
        }
        const trigZoom = pst.rt - pst.lt;
        if (Math.abs(trigZoom) > 0.08) {
          this.zoomShowcase(1 - trigZoom * 1.25 * dt);
        }
      }
      if (this.showcaseAutoResumeT > 0) {
        this.showcaseAutoResumeT -= dt;
        if (this.showcaseAutoResumeT <= 0) this.showcaseAutoSpin = true;
      }
      if (this.showcaseAutoSpin) {
        this.showcaseTargetYaw += 0.22 * dt;
      }

      const dampK = 1 - Math.exp(-8.5 * dt);
      this.showcaseYaw += (this.showcaseTargetYaw - this.showcaseYaw) * dampK;
      this.showcasePitch += (this.showcaseTargetPitch - this.showcasePitch) * dampK;
      this.showcaseDist += (this.showcaseTargetDist - this.showcaseDist) * dampK;

      if (this.showcaseBuilt) {
        const st = this.showcaseState;
        const targetSfoil = st.sfoilsOpen ? 1 : 0;
        st.sfoilBlend += (targetSfoil - st.sfoilBlend) * (1 - Math.exp(-7 * dt));
        if (this.showcaseBuilt.foilPivots.length > 0) {
          for (const fp of this.showcaseBuilt.foilPivots) {
            const ax = fp.axis ?? 'z';
            fp.group.rotation[ax] = fp.closedAngle + (fp.openAngle - fp.closedAngle) * st.sfoilBlend;
          }
        }

        const targetBrake = st.airbrakesOpen ? 1 : 0;
        st.airbrakeBlend += (targetBrake - st.airbrakeBlend) * (1 - Math.exp(-8 * dt));
        if (this.showcaseBuilt.airbrakeL && this.showcaseBuilt.airbrakeR) {
          const buffet = st.airbrakeBlend * Math.sin(this.elapsed * 28) * 0.015;
          this.showcaseBuilt.airbrakeL.rotation.x = st.airbrakeBlend * 1.05 + buffet;
          this.showcaseBuilt.airbrakeR.rotation.x = st.airbrakeBlend * 1.05 - buffet;
          if (this.showcaseBuilt.ventralBrakeL) {
            this.showcaseBuilt.ventralBrakeL.rotation.x = -(st.airbrakeBlend * 1.05 + buffet);
          }
          if (this.showcaseBuilt.ventralBrakeR) {
            this.showcaseBuilt.ventralBrakeR.rotation.x = -(st.airbrakeBlend * 1.05 - buffet);
          }
          if (this.showcaseBuilt.steerFlapL) {
            this.showcaseBuilt.steerFlapL.rotation.x = st.airbrakeBlend * 0.78 + buffet * 0.5;
          }
          if (this.showcaseBuilt.steerFlapR) {
            this.showcaseBuilt.steerFlapR.rotation.x = st.airbrakeBlend * 0.78 - buffet * 0.5;
          }
        }

        if (st.enginesLit && this.showcaseBuilt.plumes.length > 0) {
          const flick = 0.92 + Math.sin(this.elapsed * 38) * 0.14;
          for (const p of this.showcaseBuilt.plumes) {
            p.scale.set(1, 1, flick);
          }
        }

        if (this.showcaseBuilt.animate) {
          this.showcaseBuilt.animate(dt, this.elapsed, st);
        }
      }

      const r = this.ensureRenderer();
      if (r) {
        const w = Math.max(120, Math.round(window.innerWidth));
        const h = Math.max(80, Math.round(window.innerHeight));
        if (this.canvas.width !== Math.round(w * r.getPixelRatio()) || this.canvas.height !== Math.round(h * r.getPixelRatio())) {
          r.setSize(w, h, false);
        }
        const asp = w / Math.max(1, h);
        if (Math.abs(this.cam.aspect - asp) > 1e-4) {
          this.cam.aspect = asp;
          this.cam.updateProjectionMatrix();
        }
        const cosP = Math.cos(this.showcasePitch);
        const sinP = Math.sin(this.showcasePitch);
        this.cam.position.set(
          Math.sin(this.showcaseYaw) * cosP * this.showcaseDist,
          sinP * this.showcaseDist,
          Math.cos(this.showcaseYaw) * cosP * this.showcaseDist,
        );
        this.cam.lookAt(0, 0, 0);
        r.render(this.scene, this.cam);
      }

      this.raf = requestAnimationFrame(this.tick);
      return;
    }

    const targetSpin = this.spinEnabled ? 0.55 : 0;
    this.spinVel += (targetSpin - this.spinVel) * Math.min(1, dt * 6);
    this.yaw += dt * this.spinVel;

    if (this.activeAnimate) {
      this.activeAnimate(dt, this.elapsed);
    }

    const r = this.ensureRenderer();
    if (r) {
      const w = Math.max(120, Math.round(this.canvas.clientWidth || 560));
      const h = Math.max(80, Math.round(this.canvas.clientHeight || 315));
      if (this.canvas.width !== Math.round(w * r.getPixelRatio()) || this.canvas.height !== Math.round(h * r.getPixelRatio())) {
        r.setSize(w, h, false);
      }
      const asp = w / Math.max(1, h);
      if (Math.abs(this.cam.aspect - asp) > 1e-4) {
        this.cam.aspect = asp;
        this.cam.updateProjectionMatrix();
      }
      const cosP = Math.cos(this.pitch);
      const sinP = Math.sin(this.pitch);
      this.cam.position.set(
        Math.sin(this.yaw) * cosP * this.dist,
        sinP * this.dist,
        Math.cos(this.yaw) * cosP * this.dist,
      );
      this.cam.lookAt(0, 0, 0);
      r.render(this.scene, this.cam);
    }

    this.raf = requestAnimationFrame(this.tick);
  };

  public setCanvasVisible(vis: boolean): void {
    this.canvas.style.display = vis ? 'block' : 'none';
  }

  public unlockMobileMenuRenderer(): void {
    this.gpuReleasedForGame = false;
  }

  public releaseGpuResources(lockForMobile = false): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (lockForMobile) {
      this.gpuReleasedForGame = true;
    }
    this.clearHolder();
    this.currentKey = '';
    this.thumbCache.clear();
    this.scene.environment = null;
    this.envMap?.dispose();
    this.envMap = null;
    if (this.renderer) {
      const r = this.renderer;
      this.renderer = null;
      let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
      try {
        gl = r.getContext();
      } catch {}
      try {
        r.dispose();
      } catch {}
      try {
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {}
      // Replace the canvas node so future mobile menu returns get a fresh, non-lost WebGL context!
      const old = this.canvas;
      const fresh = document.createElement('canvas');
      if (old.id) fresh.id = old.id;
      fresh.width = old.width || 560;
      fresh.height = old.height || 315;
      if (old.className) fresh.className = old.className;
      if (old.style.cssText) fresh.style.cssText = old.style.cssText;
      if (old.parentElement) {
        old.parentElement.replaceChild(fresh, old);
      }
      this.canvas = fresh;
      this.ctxLostListenerBound = false;
    }
  }

  public dispose(): void {
    this.releaseGpuResources(true);
  }
}
