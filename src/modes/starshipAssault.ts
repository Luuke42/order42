import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Game } from '../game';
import type { Audio } from '../core/audio';
import type { InputLike } from '../core/input';
import type { Bolt } from '../fx/bolts';
import type { Ship, ShipVariant } from '../vehicles/ship';
import type { SpaceRadarContact, SpaceTarget } from '../world/space';
import { clamp, distPointSeg3, fbm, gauss, lerp, mulberry32, smoothstep } from '../core/math';
import {
  buildAWingMesh,
  buildRogueLiteFighterMesh,
  buildTieBomberMesh,
  buildTieInterceptorMesh,
  buildXWingMesh,
  buildYWingMesh,
  type BuiltShipMesh,
} from '../entities/shipMeshes';
import { buildArc170Mesh } from '../entities/arc170Mesh';
import {
  applyAtActCargoShaderToFotgWalker,
  applyDelta7Color,
  attachCapitalEngineGlows,
  buildFotgFighterMesh,
  buildVenatorDorsalHangar,
  cloneFotgAnimatedModel,
  loadFotgAnimatedModel,
  loadFotgModel,
  preloadFotgForMap,
  type Delta7Color,
  type FiresprayLivery,
  type FotgModelKey,
  CANON_SHIP_HIT_RADIUS,
  cloneFotgModel,
  hasFotgModel,
  getCoruscantSkyboxTexture,
  protectCustomShaderMaterial,
} from '../entities/fotgModels';
import {
  createAatRig,
  createAtAtRig,
  createAtStRig,
  createAtTeRig,
  createHailfireRig,
  createSpiderDroidRig,
  type AatRigController,
  type AtAtCollapseStyle,
  type AtAtRigController,
  type AtStRigController,
  type AtTeRigController,
  type HailfireRigController,
  type SpiderDroidRigController,
} from '../entities/vehicleRig';
import { HullDebrisField } from '../fx/spaceFx';
import { FighterStreak } from '../fx/fighterStreak';
import { createMoon, crescentLightDir } from '../fx/celestialBodies';
import { getTerrainPhotoUniform } from '../world/terrainTextures';

// ============================================================================
// Public Types & Metadata
// ============================================================================

export type AssaultEra = 'gcw' | 'clone_wars';
export type AssaultMapId = 'coruscant' | 'hoth' | 'scarif' | 'kamino' | 'death_star' | 'cloud_city' | 'geonosis' | 'lucrehulk_dock' | 'endor_executor';
export type AssaultFaction = 'alliance' | 'empire';
export type AssaultSplitscreenMode = 'off' | 'coop' | 'versus';

/** Seconds at match start during which unique hero ships (YT-1300, Firespray, Delta-7, Anakin/Obi-Wan Eta-2) are reserved for the player before AI can claim them. */
export const HERO_CLAIM_DELAY_SEC = 10;

export function isUniqueHeroShip(v: ShipVariant): boolean {
  return (
    v === 'yt1300' ||
    v === 'firespray' ||
    v === 'delta7' ||
    v === 'eta2_anakin' ||
    v === 'eta2_obiwan' ||
    v === 'eta2_ahsoka' ||
    v === 'eta2_mace'
  );
}

type ExtendedShipVariant = ShipVariant | 'vwing' | 'vulture' | 'firespray';

function asShipVariant(v: ExtendedShipVariant): ShipVariant {
  return v as ShipVariant;
}

function cloneFotgSafe(key: string): THREE.Group | null {
  const g = (cloneFotgModel as (k: string) => THREE.Group | null)(key);
  if (g) g.userData.fotgKey = key;
  return g;
}

function buildFotgFighterSafe(
  variant: string,
  mobileAiLite = false,
  livery?: FiresprayLivery,
  delta7Color?: Delta7Color,
): BuiltShipMesh | null {
  return (
    buildFotgFighterMesh as (
      v: string,
      lite?: boolean,
      l?: FiresprayLivery,
      d7?: Delta7Color,
    ) => BuiltShipMesh | null
  )(variant, mobileAiLite, livery, delta7Color);
}

let _bakedOrbitalCloudTex: THREE.DataTexture | null = null;
/**
 * Seamless 256x256 periodic domain-warped orbital cyclone cloud, cloud-shadow, and continent DataTexture:
 * Replaces 20 per-pixel GLSL noise evaluations on Mobile GPUs (Mali-G57) with 1 single texture fetch
 * while preserving photorealistic swirling orbital cloud decks and cloud shadows.
 */
function getBakedOrbitalCloudTex(): THREE.DataTexture {
  if (_bakedOrbitalCloudTex) return _bakedOrbitalCloudTex;
  const N = 256;
  const data = new Uint8Array(N * N * 4);

  const hashP = (ix: number, iy: number, period: number, seed: number): number => {
    const wx = ((ix % period) + period) % period;
    const wy = ((iy % period) + period) % period;
    let h = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
    h = ((h ^ (h >>> 13)) * 1274126177) | 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };

  const noisePeriodic = (u: number, v: number, period: number, seed: number): number => {
    const x = u * period;
    const y = v * period;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const n00 = hashP(ix, iy, period, seed);
    const n10 = hashP(ix + 1, iy, period, seed);
    const n01 = hashP(ix, iy + 1, period, seed);
    const n11 = hashP(ix + 1, iy + 1, period, seed);
    return (n00 * (1 - sx) + n10 * sx) * (1 - sy) + (n01 * (1 - sx) + n11 * sx) * sy;
  };

  const fbmPeriodic = (u: number, v: number, baseP: number, seed: number): number => {
    let sum = 0;
    let amp = 0.54;
    let p = baseP;
    for (let o = 0; o < 4; o++) {
      sum += amp * noisePeriodic(u, v, p, seed + o * 31);
      p *= 2;
      amp *= 0.48;
    }
    return sum;
  };

  const evalCloud = (u: number, v: number): number => {
    const wx = fbmPeriodic(u + 0.17, v - 0.23, 5, 11) - 0.5;
    const wy = fbmPeriodic(u - 0.31, v + 0.19, 5, 97) - 0.5;
    const wu = u + wx * 0.24;
    const wv = v + wy * 0.24;
    const macro = fbmPeriodic(wu, wv, 8, 211);
    const fine = fbmPeriodic(wu, wv, 20, 353);
    return macro * 0.72 + fine * 0.28;
  };

  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const cld = evalCloud(u, v);
      const shd = evalCloud(u - 0.012, v - 0.009);
      const cont = fbmPeriodic(u + 0.41, v - 0.13, 4, 509);
      const idx = (y * N + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(cld * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(shd * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(cont * 255)));
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  _bakedOrbitalCloudTex = tex;
  return tex;
}

export interface AssaultEraMeta {
  id: AssaultEra;
  name: string;
  allianceName: string;
  empireName: string;
  subtitle: string;
}

export interface AssaultMapMeta {
  id: AssaultMapId;
  era: AssaultEra;
  name: string;
  subtitle: string;
  environment: string;
  accent: string;
}

export interface AssaultShipOption {
  variant: ShipVariant;
  faction: AssaultFaction;
  era: AssaultEra;
  mapId?: AssaultMapId;
  name: string;
  role: string;
  stats: string;
}

export interface AssaultPlayerShipReport {
  variant: ShipVariant;
  name: string;
  role: string;
  flightSec: number;
  kills: number;
  objectivesDestroyed: number;
  damageDealt: number;
  deaths: number;
}

export interface AssaultFleetShipReport {
  variant: ShipVariant;
  faction: AssaultFaction;
  name: string;
  role: string;
  deployed: number;
  losses: number;
  killedByPlayer: number;
}

export interface AssaultObjectiveReport {
  id: string;
  name: string;
  faction: AssaultFaction;
  alive: boolean;
  hullPct: number;
  destroyedByPlayer: boolean;
  ticketValue: number;
}

export interface AssaultP2Status {
  faction: AssaultFaction;
  factionName: string;
  shipName: string;
  variant: ShipVariant;
  speedKmh: number;
  shieldsPct: number;
  hullPct: number;
  heatPct: number;
  overheated: boolean;
  boosting: boolean;
  kills: number;
  deaths: number;
  respawnTimer: number;
  alive: boolean;
}

export interface AssaultStatus {
  active: boolean;
  era: AssaultEra;
  allianceName: string;
  empireName: string;
  mapId: AssaultMapId;
  mapName: string;
  playerFaction: AssaultFaction;
  allianceTickets: number;
  empireTickets: number;
  maxTickets: number;
  playerKills: number;
  playerDeaths: number;
  playerObjectivesDestroyed: number;
  playerDamageDealt: number;
  playerShips: AssaultPlayerShipReport[];
  fleetRoster: AssaultFleetShipReport[];
  objectivesReport: AssaultObjectiveReport[];
  objectivesAlive: number;
  objectivesTotal: number;
  objectiveLabel: string;
  respawnTimer: number;
  awaitingShipSelect: boolean;
  winner: AssaultFaction | null;
  elapsed: number;
  splitscreenMode: AssaultSplitscreenMode;
  p2: AssaultP2Status | null;
}

export const STARTING_TICKETS = 35;

export const ASSAULT_ERAS: AssaultEraMeta[] = [
  {
    id: 'gcw',
    name: 'Galactic Civil War',
    allianceName: 'Rebel Alliance',
    empireName: 'Galactic Empire',
    subtitle: 'Rebel Alliance vs Galactic Empire',
  },
  {
    id: 'clone_wars',
    name: 'Clone Wars',
    allianceName: 'Galactic Republic',
    empireName: 'Separatist Alliance',
    subtitle: 'Galactic Republic vs Separatist Alliance',
  },
];

export const ASSAULT_MAPS: AssaultMapMeta[] = [
  {
    id: 'coruscant',
    era: 'clone_wars',
    name: 'Battle over Coruscant',
    subtitle: 'Capital Fleet Space Assault',
    environment: 'Orbital Space',
    accent: '#66d8ff',
  },
  {
    id: 'geonosis',
    era: 'clone_wars',
    name: 'Battle of Geonosis',
    subtitle: 'AT-TE Assault & CIS Core Ships (Episode II)',
    environment: 'Desert Sandstorm',
    accent: '#ff9a4a',
  },
  {
    id: 'kamino',
    era: 'clone_wars',
    name: 'Kamino: Tipoca City',
    subtitle: 'Stormy Ocean & Rolling Swells',
    environment: 'Storm Ocean',
    accent: '#52b8ff',
  },
  {
    id: 'lucrehulk_dock',
    era: 'clone_wars',
    name: 'Orbital Ring-Dock: Lucrehulk',
    subtitle: 'Space Elevator Tiers & 3 Docked Lucrehulks',
    environment: 'Low Planet Orbit',
    accent: '#78d8ff',
  },
  {
    id: 'death_star',
    era: 'gcw',
    name: 'Death Star Trench',
    subtitle: 'Surface Towers & Thermal Exhaust Port',
    environment: 'Battle Station',
    accent: '#98c8ff',
  },
  {
    id: 'hoth',
    era: 'gcw',
    name: 'Hoth Rebel Outpost',
    subtitle: 'AT-AT Assault & Echo Base',
    environment: 'Frozen Tundra',
    accent: '#b8e4ff',
  },
  {
    id: 'cloud_city',
    era: 'gcw',
    name: 'Bespin: Cloud City',
    subtitle: 'Tibanna Gas Platforms & Golden Clouds',
    environment: 'Gas Giant Sky',
    accent: '#ffb85c',
  },
  {
    id: 'scarif',
    era: 'gcw',
    name: 'Scarif Tropical Islands',
    subtitle: 'Ground Beachhead & Orbital Space Battle',
    environment: 'Ground & Orbit',
    accent: '#36e6c8',
  },
  {
    id: 'endor_executor',
    era: 'gcw',
    name: 'Battle of Endor: Executor SSD',
    subtitle: 'Super Star Destroyer Siege & Death Star II',
    environment: 'Forest Moon Orbit',
    accent: '#66f098',
  },
];

/** Single source of truth for strictly canon starfighters per Assault map & faction (Player, P2, Respawn & NPCs). */
export const CANON_MAP_SHIPS: Record<AssaultMapId, Record<AssaultFaction, readonly ShipVariant[]>> = {
  geonosis: {
    alliance: ['laat', 'delta7'],
    empire: ['nantex', 'vulture', 'cis_shuttle'],
  },
  coruscant: {
    alliance: ['arc170', 'vwing', 'eta2_anakin', 'eta2_obiwan', 'eta2_ahsoka', 'eta2_mace', 'v19', 'z95'],
    empire: ['vulture', 'tridroid', 'hyena', 'cis_shuttle'],
  },
  kamino: {
    alliance: ['arc170', 'v19', 'delta7', 'laat', 'eta2_anakin', 'eta2_obiwan', 'eta2_ahsoka'],
    empire: ['vulture', 'tridroid', 'hyena', 'firespray', 'cis_shuttle'],
  },
  lucrehulk_dock: {
    alliance: ['arc170', 'v19', 'vwing', 'delta7', 'eta2_anakin', 'eta2_obiwan', 'eta2_ahsoka', 'z95'],
    empire: ['vulture', 'tridroid', 'hyena', 'cis_shuttle'],
  },
  death_star: {
    alliance: ['starfighter', 'ywing', 'yt1300'],
    empire: ['tie_fighter', 'tie_interceptor', 'tie_bomber'],
  },
  hoth: {
    alliance: ['snowspeeder', 'starfighter', 'ywing', 'yt1300'],
    empire: ['tie_fighter', 'tie_bomber', 'tie_interceptor', 'lambda'],
  },
  cloud_city: {
    alliance: ['cloud_car', 'starfighter', 'awing', 'yt1300'],
    empire: ['tie_fighter', 'tie_interceptor', 'tie_bomber', 'firespray', 'lambda'],
  },
  scarif: {
    alliance: ['starfighter', 'ywing', 'uwing'],
    empire: ['tie_fighter', 'tie_interceptor', 'tie_bomber', 'lambda'],
  },
  endor_executor: {
    alliance: ['starfighter', 'awing', 'ywing', 'bwing', 'yt1300'],
    empire: ['tie_fighter', 'tie_interceptor', 'tie_bomber', 'lambda'],
  },
};

export function getCanonMapShips(
  era: AssaultEra,
  faction: AssaultFaction,
  mapId: AssaultMapId,
): AssaultShipOption[] {
  const allowed = CANON_MAP_SHIPS[mapId]?.[faction];
  if (!allowed || allowed.length === 0) {
    return ASSAULT_SHIPS.filter((s) => s.era === era && s.faction === faction && (!s.mapId || s.mapId === mapId));
  }
  const out: AssaultShipOption[] = [];
  for (const variant of allowed) {
    const found =
      ASSAULT_SHIPS.find((s) => s.era === era && s.faction === faction && s.variant === variant) ??
      ASSAULT_SHIPS.find((s) => s.faction === faction && s.variant === variant);
    if (found) out.push(found);
  }
  return out;
}

export function getCanonNpcShipPool(
  mapId: AssaultMapId,
  faction: AssaultFaction,
): readonly ShipVariant[] {
  const all = CANON_MAP_SHIPS[mapId]?.[faction] ?? [];
  const standard = all.filter((v) => !isUniqueHeroShip(v));
  return standard.length > 0 ? standard : all;
}

export const ASSAULT_SHIPS: AssaultShipOption[] = [
  // Galactic Civil War (Rebel Alliance vs Galactic Empire)
  {
    variant: asShipVariant('starfighter'),
    faction: 'alliance',
    era: 'gcw',
    name: 'X-Wing',
    role: 'Multi-Role',
    stats: 'Quad Lasers | S-Foil Boost | Proton Torpedo',
  },
  {
    variant: asShipVariant('snowspeeder'),
    faction: 'alliance',
    era: 'gcw',
    mapId: 'hoth',
    name: 'T-47 Snowspeeder',
    role: 'Rogue Squadron Airspeeder',
    stats: 'AP Dual Cannons | Repulsor Boost | AT-AT Tow Cable',
  },
  {
    variant: asShipVariant('awing'),
    faction: 'alliance',
    era: 'gcw',
    name: 'A-Wing',
    role: 'Fast Interceptor',
    stats: 'Rapid Lasers | Afterburner | Heat Sink',
  },
  {
    variant: asShipVariant('ywing'),
    faction: 'alliance',
    era: 'gcw',
    name: 'Y-Wing',
    role: 'Heavy Bomber',
    stats: 'Auto SW-4 Ion Turret | Astromech Repair | Dual Torpedoes',
  },
  {
    variant: asShipVariant('uwing'),
    faction: 'alliance',
    era: 'gcw',
    name: 'U-Wing',
    role: 'Assault Gunship',
    stats: 'Twin Blasters | Strike-Foil Boost | Deflector Surge',
  },
  {
    variant: asShipVariant('bwing'),
    faction: 'alliance',
    era: 'gcw',
    name: 'B-Wing',
    role: 'Heavy Assault',
    stats: 'Heavy Cannons | Cross-Foil Boost | Composite Beam',
  },
  {
    variant: asShipVariant('ewing'),
    faction: 'alliance',
    era: 'gcw',
    name: 'E-Wing',
    role: 'Elite Escort',
    stats: 'Heavy Shields | Afterburner | Triple Overcharge',
  },
  {
    variant: asShipVariant('yt1300'),
    faction: 'alliance',
    era: 'gcw',
    name: 'YT-1300 Falcon',
    role: 'Corellian Freighter',
    stats: 'Quad Turrets | Sublight Boost | Special Mods',
  },
  {
    variant: asShipVariant('cloud_car'),
    faction: 'alliance',
    era: 'gcw',
    mapId: 'cloud_city',
    name: 'Twin-Pod Cloud Car',
    role: 'Bespin Wing Guard',
    stats: 'Atmospheric Agility | Sensor Jammer | Twin-Pod Barrage',
  },
  {
    variant: asShipVariant('tie_fighter'),
    faction: 'empire',
    era: 'gcw',
    name: 'TIE Fighter',
    role: 'Line Fighter',
    stats: 'Agile Frame | Afterburner | Laser Barrage',
  },
  {
    variant: asShipVariant('tie_interceptor'),
    faction: 'empire',
    era: 'gcw',
    name: 'TIE Interceptor',
    role: 'Fast Interceptor',
    stats: 'Quad Rapid Fire | Afterburner | Heat Sink',
  },
  {
    variant: asShipVariant('tie_bomber'),
    faction: 'empire',
    era: 'gcw',
    name: 'TIE Bomber',
    role: 'Heavy Assault',
    stats: 'Reinforced Hull | ECM Jammer | Multi-Missile Salvo',
  },
  {
    variant: asShipVariant('tie_phantom'),
    faction: 'empire',
    era: 'gcw',
    name: 'TIE Phantom',
    role: 'Stealth Striker',
    stats: 'Max Agility | Stygium Cloak | Tri-Laser Surge',
  },
  {
    variant: asShipVariant('tie_defender'),
    faction: 'empire',
    era: 'gcw',
    name: 'TIE/D Defender',
    role: 'Tri-Wing Superiority',
    stats: 'Tri-Wing Lasers | Deflector Surge | Ion-Missile Salvo',
  },
  {
    variant: asShipVariant('tie_avenger'),
    faction: 'empire',
    era: 'gcw',
    name: 'TIE/ad Avenger',
    role: 'Shielded Strike Fighter',
    stats: 'Quad Dagger Lasers | ECM Jammer | Concussion Salvo',
  },
  {
    variant: asShipVariant('lambda'),
    faction: 'empire',
    era: 'gcw',
    name: 'Lambda Shuttle',
    role: 'Armored Gunship',
    stats: 'Auto Aft Cannon | Deflector Surge | Wing Overcharge',
  },
  {
    variant: asShipVariant('firespray'),
    faction: 'empire',
    era: 'gcw',
    name: "Boba Fett's Firespray",
    role: 'Bounty Patrol',
    stats: 'Heavy Blasters | Seismic Charge | Concussion Salvo',
  },
  // Clone Wars (Galactic Republic vs Separatist Alliance - 100% Fate of the Galaxy models)
  {
    variant: asShipVariant('arc170'),
    faction: 'alliance',
    era: 'clone_wars',
    name: 'ARC-170',
    role: 'Heavy Gunship',
    stats: 'Auto Tail Turret | S-Foil Boost | Proton Torpedo',
  },
  {
    variant: asShipVariant('v19'),
    faction: 'alliance',
    era: 'clone_wars',
    name: 'V-19 Torrent',
    role: 'Tri-Wing Assault Fighter',
    stats: 'Tri-Wing Airframe | Afterburner | Concussion Salvo',
  },
  {
    variant: asShipVariant('laat'),
    faction: 'alliance',
    era: 'clone_wars',
    name: 'LAAT/i Coruscant Gunship',
    role: 'Republic Assault Gunship',
    stats: 'Chin Cannons | Turbine Boost | Ball-Turret Beam',
  },
  {
    variant: asShipVariant('vwing'),
    faction: 'alliance',
    era: 'clone_wars',
    name: 'V-Wing',
    role: 'Fast Interceptor',
    stats: 'Rapid Twin Lasers | Afterburner | Heat Sink',
  },
  {
    variant: asShipVariant('z95'),
    faction: 'alliance',
    era: 'clone_wars',
    name: 'Z-95 Headhunter',
    role: 'Multi-Role',
    stats: 'Wingtip Lasers | Field Repair | Concussion Salvo',
  },
  {
    variant: asShipVariant('n1'),
    faction: 'alliance',
    era: 'clone_wars',
    name: 'Naboo N-1',
    role: 'Agile Interceptor',
    stats: 'Chrome Hull | R2 Astromech | Dual Torpedoes',
  },
  {
    variant: asShipVariant('delta7'),
    faction: 'alliance',
    era: 'clone_wars',
    name: 'Delta-7 Aethersprite',
    role: 'Jedi Hero Fighter',
    stats: 'Force Reflexes | Force Lightning | Unique Hero',
  },
  {
    variant: asShipVariant('eta2_anakin'),
    faction: 'alliance',
    era: 'clone_wars',
    name: "Anakin's Eta-2",
    role: 'Jedi Hero Interceptor',
    stats: 'Radiator Boost | Force Lightning | Unique Hero',
  },
  {
    variant: asShipVariant('eta2_obiwan'),
    faction: 'alliance',
    era: 'clone_wars',
    name: "Obi-Wan's Eta-2",
    role: 'Jedi Hero Interceptor',
    stats: 'Radiator Boost | R4-P17 Repair | Unique Hero',
  },
  {
    variant: asShipVariant('eta2_ahsoka'),
    faction: 'alliance',
    era: 'clone_wars',
    name: "Ahsoka's Eta-2",
    role: 'Jedi Hero Interceptor',
    stats: 'Radiator Boost | Force Reflexes | Unique Hero',
  },
  {
    variant: asShipVariant('eta2_mace'),
    faction: 'alliance',
    era: 'clone_wars',
    name: "Mace Windu's Eta-2",
    role: 'Jedi Master Interceptor',
    stats: 'Radiator Boost | Vaapad Force Arc | Unique Hero',
  },
  {
    variant: asShipVariant('cloud_car'),
    faction: 'alliance',
    era: 'clone_wars',
    mapId: 'cloud_city',
    name: 'Twin-Pod Cloud Car',
    role: 'Bespin Security Patrol',
    stats: 'Atmospheric Agility | Sensor Jammer | Twin-Pod Barrage',
  },
  {
    variant: asShipVariant('vulture'),
    faction: 'empire',
    era: 'clone_wars',
    name: 'Vulture Droid',
    role: 'Swarm Fighter',
    stats: 'Swarm Agility | Droid Heat Sink | Buzz-Droid Pod',
  },
  {
    variant: asShipVariant('tridroid'),
    faction: 'empire',
    era: 'clone_wars',
    name: 'Droid Tri-Fighter',
    role: 'Apex Interceptor',
    stats: 'Quad Claw Cannons | Afterburner | Buzz-Droid Pod',
  },
  {
    variant: asShipVariant('hyena'),
    faction: 'empire',
    era: 'clone_wars',
    name: 'Hyena Droid Bomber',
    role: 'Heavy Droid Bomber',
    stats: 'Heavy Hull | ECM Jammer | Multi-Torpedo Salvo',
  },
  {
    variant: asShipVariant('nantex'),
    faction: 'empire',
    era: 'clone_wars',
    name: 'Geonosian Nantex',
    role: 'Agile Interceptor',
    stats: 'Extreme Agility | Afterburner | Gimbal Overdrive',
  },
  {
    variant: asShipVariant('cis_shuttle'),
    faction: 'empire',
    era: 'clone_wars',
    name: 'CIS Sheathipede Shuttle',
    role: 'Armored Shuttle',
    stats: 'Auto Aft Cannon | Deflector Surge | Assault Barrage',
  },
  {
    variant: asShipVariant('firespray'),
    faction: 'empire',
    era: 'clone_wars',
    name: "Jango Fett's Firespray",
    role: 'Heavy Patrol',
    stats: 'Heavy Blasters | Seismic Charge | Concussion Salvo',
  },
];

type ExtendedAudio = Audio & {
  spaceExplosion?: (scale?: number, at?: THREE.Vector3) => void;
  tieFlyby?: () => void;
  vultureFlyby?: () => void;
  waterSkim?: (intensity: number) => void;
  distantThunder?: (intensity?: number, strikeDist?: number) => void;
  thunderStrike?: (intensity?: number, strikeDist?: number) => void;
  stormRain?: (intensity: number, muffled?: boolean) => void;
  tieLaser?: (at?: THREE.Vector3) => void;
  xwingLaser?: (at?: THREE.Vector3) => void;
  heavyLaser?: (at?: THREE.Vector3) => void;
  yt1300Laser?: (at?: THREE.Vector3) => void;
  protonTorpedo?: (at?: THREE.Vector3) => void;
  turbolaser?: (at?: THREE.Vector3) => void;
  atatLaser?: (at?: THREE.Vector3) => void;
};

// ============================================================================
// Reusable Scratch Objects (Zero Per-Frame Allocations)
// ============================================================================

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _v6 = new THREE.Vector3();
const _v7 = new THREE.Vector3();
const _push = new THREE.Vector3();
const _avoidAccum = new THREE.Vector3();
const _avoidPush = new THREE.Vector3();
/** Distances (m) sampled ahead along a spawn heading to guarantee clear sky in front of the player. */
const SPAWN_CLEAR_AHEAD_D = [0, 75, 150, 230, 320, 410] as const;
const _avoidNorm = new THREE.Vector3();
const _avoidTan = new THREE.Vector3();
const _avoidEscape = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m4 = new THREE.Matrix4();
const _fwdAxis = new THREE.Vector3(0, 0, 1);
const _wA = new THREE.Vector3();
const _wB = new THREE.Vector3();
const _wC = new THREE.Vector3();
const _wD = new THREE.Vector3();
const _zero = new THREE.Vector3(0, 0, 0);
const _upAxis = new THREE.Vector3(0, 1, 0);
const _cA = new THREE.Color();
const _cB = new THREE.Color();

const COL_SUN_DEFAULT = new THREE.Color(0xfff1dc);

// Shared Battlefront 2015 PBR material factory (replaces toon shading inside Starship Assault)
function pbrMat(
  color: number,
  roughness = 0.5,
  metalness = 0.25,
  extra?: THREE.MeshStandardMaterialParameters,
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    envMapIntensity: 1.3,
    ...extra,
  });
}

// ============================================================================
// Deterministic Terrain & Wave Height Functions
// ============================================================================

export function hothHeightAt(x: number, z: number): number {
  const absX = Math.abs(x);
  // Wide central Echo Valley snow plains for 5-AT-AT assault + AT-ST escorts
  const valleyFlat = smoothstep(360, 760, absX);
  const northWall = smoothstep(-720, -1080, z);
  const southRidge = smoothstep(980, 1450, z);

  const n1 = fbm(x * 0.0018 + 11.4, z * 0.0018 - 5.2, 4);
  const n2 = fbm(x * 0.0055 - 3.7, z * 0.0055 + 8.1, 3);
  const ridge = 1 - Math.abs(n2 * 2 - 1);

  let h = 11 + n1 * 15 + n2 * 4.5;
  // Jagged 115-210 m alpine flanking mountains
  h += valleyFlat * (94 + ridge * 102 + n1 * 42);
  // North Echo Base glacier mountain massif
  h += northWall * (102 + ridge * 86 + n1 * 36);
  // Distant southern ridge peaks
  h += southRidge * (58 + ridge * 60);

  // Carve clean Echo Base Hangar 7 runway apron in front of z = -820 while raising a craggy glacier headwall directly behind it
  const hangarCut = gauss(x, z, 0, -760, 74);
  h = lerp(h, 16, hangarCut * 0.92);
  const hangarHeadwall = gauss(x, z, 0, -885, 96);
  h += hangarHeadwall * (52 + ridge * 36 + n1 * 18);

  // Elevated plateau saddle far on West Ridge for v-150 Planetary Ion Cannon (-420, -730)
  const ionPad = gauss(x, z, -420, -730, 78);
  h = lerp(h, 62, ionPad * 0.88);

  // Flatten Shield Generator shelves far over on East Ridge (~680-820 m from Ion Cannon!)
  const genA = gauss(x, z, 260, -740, 62);
  const genB = gauss(x, z, 390, -685, 62);
  h = lerp(h, 34, Math.max(genA, genB) * 0.86);

  return h;
}

// Winding sinuous Rogue One Scarif tropical ribbon islands & peninsulas: [ax, az, bx, bz, halfWidth, peakHeight]
const SCARIF_RIBBONS: readonly [number, number, number, number, number, number][] = [
  // 1. South Landing Pad (SW-0608) pointed peninsula & meandering eastward jungle spit
  [-176, 454, 0, 434, 42, 6.2],
  [0, 434, 154, 412, 44, 6.5],
  [154, 412, 292, 264, 34, 6.9],
  [292, 264, 224, 116, 30, 6.4],
  [224, 116, 394, 22, 32, 6.7],
  // 2. Mid-South Causeway stepping-stone ribbon & flanking sandbar cays
  [-116, 116, 84, 96, 28, 5.8],
  [-268, 224, -144, 196, 22, 5.2],
  [110, 198, 204, 222, 20, 5.0],
  // 3. West-Southwest Landing Pad ribbon network
  [-780, 196, -586, 110, 48, 7.1],
  [-586, 110, -432, 184, 35, 6.8],
  [-432, 184, -354, 356, 34, 6.9],
  [-586, 110, -666, -112, 32, 6.7],
  // 4. Detached Northwest Imperial Outpost bunker cay
  [-556, -314, -424, -284, 36, 6.4],
  // 5. East-Southeast Landing Pad & barrier ribbon network
  [394, 22, 596, 100, 46, 7.0],
  [596, 100, 776, -46, 36, 7.2],
  [776, -46, 704, -286, 34, 7.0],
  [596, 100, 676, 316, 32, 6.8],
  // 6. Northeast Archive Pad & northern barrier ribbons
  [384, -610, 520, -700, 44, 7.0],
  [520, -700, 812, -576, 34, 7.2],
  [-386, -666, -90, -740, 38, 7.2],
  [-90, -740, 216, -686, 36, 7.0],
  [-866, -486, -616, -596, 38, 7.4],
  // 7. Outer & connecting sinuous barrier ribbons weaving continuous branching lagoon channels
  [-354, 356, -245, 428, 30, 6.6],
  [-245, 428, -155, 454, 32, 6.4],
  [292, 264, 436, 402, 32, 6.8],
  [436, 402, 498, 586, 36, 7.0],
  [-1140, -86, -940, 246, 42, 7.5],
  [490, 586, 896, 466, 40, 7.2],
];

const SCARIF_CARGO_PADS: readonly {
  id: string;
  cx0: number;
  cz0: number;
  cx1: number;
  cz1: number;
  px: number;
  pz: number;
  pw: number;
  pd: number;
}[] = [
  // Foreground South Transit Causeway -> Beachhead Cargo Pad SW-0608
  { id: 'SW-0608', cx0: 0, cz0: -158, cx1: 0, cz1: 376, px: 0, pz: 428, pw: 76, pd: 64 },
  // West-Southwest Transit Causeway -> West Cargo Pad
  { id: 'SW-0614', cx0: -70, cz0: -214, cx1: -542, cz1: 82, px: -586, pz: 110, pw: 68, pd: 58 },
  // East-Southeast Transit Causeway -> East Cargo Pad
  { id: 'SE-0602', cx0: 70, cz0: -214, cx1: 552, cz1: 74, px: 596, pz: 100, pw: 68, pd: 58 },
  // Northeast Archive Causeway -> Northeast Pad
  { id: 'NE-0519', cx0: 58, cz0: -296, cx1: 436, cz1: -638, px: 474, pz: -672, pw: 64, pd: 56 },
];

export function scarifHeightAt(x: number, z: number): number {
  let maxH = -5.6;

  // 1. Central Citadel Fortress Island Podium around (0, -240)
  const dCit = Math.hypot(x, z + 240);
  if (dCit < 168) {
    const citT = 1 - smoothstep(66, 156, dCit);
    maxH = Math.max(maxH, -2.5 + 8.0 * citT);
  }

  // Attenuate domain warp near the Citadel and 4 Cargo Landing Pads so straight causeways meet peninsulas cleanly
  let warpScale = smoothstep(140, 260, dCit);
  for (let p = 0; p < SCARIF_CARGO_PADS.length; p++) {
    const pad = SCARIF_CARGO_PADS[p];
    const dp = Math.hypot(x - pad.px, z - pad.pz);
    warpScale = Math.min(warpScale, 0.16 + 0.84 * smoothstep(55, 145, dp));
  }

  const n1 = fbm(x * 0.0056 + 4.1, z * 0.0056 - 2.3, 3);
  const n2 = fbm(x * 0.0056 - 3.4, z * 0.0056 + 5.1, 3);
  const nFine = fbm(x * 0.019 + 1.3, z * 0.019 - 2.7, 2);
  const wx = x + (n1 - 0.5) * 74 * warpScale;
  const wz = z + (n2 - 0.5) * 74 * warpScale;

  // 2. Winding sinuous tropical jungle & coral-sand ribbon peninsulas
  for (let i = 0; i < SCARIF_RIBBONS.length; i++) {
    const r = SCARIF_RIBBONS[i];
    const abx = r[2] - r[0];
    const abz = r[3] - r[1];
    const lenSq = abx * abx + abz * abz;
    const tProj = lenSq > 1e-3 ? clamp(((wx - r[0]) * abx + (wz - r[1]) * abz) / lenSq, 0, 1) : 0;
    const dx = wx - (r[0] + abx * tProj);
    const dz = wz - (r[1] + abz * tProj);
    const dist = Math.hypot(dx, dz);
    // Taper ends slightly into pointed sandbar spits
    const tipTaper = 0.74 + 0.26 * Math.sin(Math.PI * clamp(tProj * 0.84 + 0.08, 0, 1));
    const effW = r[4] * tipTaper * (0.78 + n1 * 0.40 + (nFine - 0.5) * 0.18);
    if (dist < effW * 1.48) {
      const u = 1 - smoothstep(0, effW * 1.18, dist);
      // Distinct coral-sand beach apron around low flat-topped rainforest interior
      const h = -2.6 + (r[5] + 2.6) * smoothstep(0.0, 0.74, u) + (nFine - 0.5) * 1.45 * u;
      if (h > maxH) maxH = h;
    }
  }

  // 3. Level dry sandy island shelves directly underneath the 4 Cargo Landing Pads
  for (let p = 0; p < SCARIF_CARGO_PADS.length; p++) {
    const pad = SCARIF_CARGO_PADS[p];
    const dp = Math.max(Math.abs(x - pad.px) - pad.pw * 0.46, Math.abs(z - pad.pz) - pad.pd * 0.46);
    if (dp < 34) {
      const flatW = 1 - smoothstep(0, 32, Math.max(0, dp));
      maxH = lerp(maxH, 2.85, flatW * 0.92);
    }
  }

  // 4. Guarantee knee-deep shallow turquoise coral sandflats along the 2 AT-ACT wading zones
  const dAct1 = Math.hypot(x + 152, z - 152);
  const dAct2 = Math.hypot(x - 162, z - 142);
  const dAct = Math.min(dAct1, dAct2);
  if (dAct < 50) {
    maxH = lerp(-2.45, maxH, smoothstep(26, 50, dAct));
  }

  return maxH;
}

// 4 directional Gerstner-like swell wave components (amplitude sums up to +/-7.2 m)
const KAMINO_WAVES = [
  { dx: 0.86, dz: 0.51, k: 0.0076, omega: 0.86, amp: 15.8, phase: 0.2 },
  { dx: -0.42, dz: 0.91, k: 0.0118, omega: 1.16, amp: 9.4, phase: 1.7 },
  { dx: 0.35, dz: -0.94, k: 0.020, omega: 1.68, amp: 5.0, phase: 3.1 },
  { dx: -0.92, dz: -0.39, k: 0.034, omega: 2.32, amp: 2.5, phase: 4.6 },
] as const;

export function kaminoWaveHeight(x: number, z: number, t: number): number {
  let h = 0;
  for (let i = 0; i < KAMINO_WAVES.length; i++) {
    const w = KAMINO_WAVES[i];
    const arg = (x * w.dx + z * w.dz) * w.k + t * w.omega + w.phase;
    const s = Math.sin(arg);
    // Sharpen wave crests slightly for dramatic ocean swells
    h += w.amp * (s + 0.16 * (s * s - 0.5));
  }
  return h;
}

/** Fast analytical wave height + exact normal derivatives for 60 FPS Kamino ocean mesh. */
function kaminoWaveHeightAndGrad(
  x: number,
  z: number,
  t: number,
  out: { h: number; dhdx: number; dhdz: number },
): void {
  let h = 0;
  let dhdx = 0;
  let dhdz = 0;
  for (let i = 0; i < KAMINO_WAVES.length; i++) {
    const w = KAMINO_WAVES[i];
    const arg = (x * w.dx + z * w.dz) * w.k + t * w.omega + w.phase;
    const s = Math.sin(arg);
    const c = Math.cos(arg);
    h += w.amp * (s + 0.16 * (s * s - 0.5));
    const deriv = w.amp * w.k * c * (1 + 0.32 * s);
    dhdx += deriv * w.dx;
    dhdz += deriv * w.dz;
  }
  out.h = h;
  out.dhdx = dhdx;
  out.dhdz = dhdz;
}

const DS_TRENCH_HALF_W = 52;
const DS_TRENCH_DEPTH = -62;
const SCARIF_SHIELD_Y = 2150;

export function deathStarFloorAt(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const curve = r <= 1850 ? 0 : -((r - 1850) * (r - 1850)) / 74000;
  const inMain = Math.abs(x) < DS_TRENCH_HALF_W - 2;
  const inCross = Math.abs(z + 190) < 40;
  return curve + (inMain || inCross ? DS_TRENCH_DEPTH : 0);
}

// Battle of Geonosis landmark mesas inside the battlefield: [cx, cz, radius, height]
const GEONOSIS_MESAS: readonly [number, number, number, number][] = [
  [-640, -140, 82, 84],
  [660, -210, 92, 98],
  [-540, 420, 74, 68],
  [580, 390, 78, 72],
  [-45, 760, 62, 54],
];
// Flattened CIS core ship landing pads (4 Trade Federation Core Ships across central & flank theater): [x, z, padRadius]
const GEONOSIS_CORE_PADS: readonly [number, number, number][] = [
  [-520, -610, 155],
  [-175, -690, 165],
  [195, -660, 165],
  [535, -580, 155],
];
/** Uniform AT-TE scale applied to the raw atte.glb (19.2 x 8.7 m raw -> ~33 m long movie-scale walker). */
const ATTE_SCALE = 1.7;
/** Mass-driver cannon muzzle in raw atte.glb space (the barrel tip sits at +Z, the walker's forward axis). */
const ATTE_MUZZLE_RAW = new THREE.Vector3(0, 7.05, 11.1);

/** Red-ochre Geonosis desert: rolling dunes, terraced mesa country on the flanks and flattened core ship pads. */
export function geonosisHeightAt(x: number, z: number): number {
  const n1 = fbm(x * 0.0016 + 3.1, z * 0.0016 - 7.4, 4);
  const n2 = fbm(x * 0.0058 - 1.3, z * 0.0058 + 2.2, 3);
  const dunes = Math.sin((x * 0.8 + z * 0.6) * 0.011 + n1 * 5.0) * 0.5 + 0.5;
  let h = 3 + n1 * 14 + n2 * 3.5 + dunes * dunes * 6;

  // Stepped Geonosian mesa country flanking the expanded battlefield and closing the northern / southern horizons
  const flank = smoothstep(680, 960, Math.abs(x));
  const north = smoothstep(-1120, -1380, z);
  const south = smoothstep(1140, 1400, z);
  const mask = Math.max(flank, north, south);
  if (mask > 0.001) {
    const m = fbm(x * 0.0029 + 9.2, z * 0.0029 - 4.6, 3);
    const raw = smoothstep(0.42, 0.52, m) * (58 + n1 * 120) + smoothstep(0.6, 0.66, m) * 40;
    const step = 22;
    const t = raw / step;
    const fl = Math.floor(t);
    h += (fl + smoothstep(0.78, 1.0, t - fl)) * step * mask;
  }

  // Two-tier terraced landmark mesas to weave around at low altitude
  for (let i = 0; i < GEONOSIS_MESAS.length; i++) {
    const [cx, cz, r, mh] = GEONOSIS_MESAS[i];
    const d = Math.hypot(x - cx, z - cz);
    if (d > r * 1.15) continue;
    const lower = 1 - smoothstep(r * 0.94, r * 1.1, d);
    const upper = 1 - smoothstep(r * 0.5, r * 0.6, d);
    h = Math.max(h, lower * mh * 0.66 + upper * mh * 0.34 + n2 * 3 * lower);
  }

  // Flatten the dusty landing pads under the Lucrehulk core ships
  for (let i = 0; i < GEONOSIS_CORE_PADS.length; i++) {
    const [px, pz, pr] = GEONOSIS_CORE_PADS[i];
    const k = 1 - smoothstep(pr * 0.6, pr, Math.hypot(x - px, z - pz));
    if (k > 0) h = lerp(h, 5 + n2 * 2, k * 0.92);
  }
  return h;
}

// ============================================================================
// Procedural Cached Textures
// ============================================================================

let _tipocaDiffTex: THREE.CanvasTexture | null = null;
let _tipocaBumpTex: THREE.CanvasTexture | null = null;
let _tipocaWindowTex: THREE.CanvasTexture | null = null;

function getTipocaHullTextures(): { diffuse: THREE.CanvasTexture; bump: THREE.CanvasTexture; windows: THREE.CanvasTexture } {
  if (_tipocaDiffTex && _tipocaBumpTex && _tipocaWindowTex) {
    return { diffuse: _tipocaDiffTex, bump: _tipocaBumpTex, windows: _tipocaWindowTex };
  }
  const sz = 512;
  const cDiff = document.createElement('canvas');
  cDiff.width = cDiff.height = sz;
  const ctx = cDiff.getContext('2d')!;

  const cBump = document.createElement('canvas');
  cBump.width = cBump.height = sz;
  const btx = cBump.getContext('2d')!;

  const rnd = mulberry32(20020516);
  ctx.fillStyle = '#738391';
  ctx.fillRect(0, 0, sz, sz);
  btx.fillStyle = '#808080';
  btx.fillRect(0, 0, sz, sz);

  // Interlocking rain-slicked Kaminoan slate-titanium armor plates (matching Ref Images 1, 2 & 3)
  const rows = 16;
  const rowH = sz / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    const cols = r % 2 === 0 ? 12 : 16;
    const colW = sz / cols;
    const stagger = (r % 3) * 11;
    for (let c = 0; c < cols; c++) {
      const x = ((c * colW + stagger) % sz);
      const w = Math.min(colW, sz - x);
      const shade = rnd();
      const tone = shade < 0.25 ? '#5d6d7b' : shade < 0.62 ? '#738392' : shade < 0.88 ? '#8696a4' : '#96a6b4';
      ctx.fillStyle = tone;
      ctx.fillRect(x + 1, y + 1, Math.max(1, w - 2), rowH - 2);

      btx.fillStyle = shade < 0.25 ? '#666666' : shade > 0.85 ? '#9c9c9c' : '#808080';
      btx.fillRect(x + 1, y + 1, Math.max(1, w - 2), rowH - 2);

      // Recessed dark structural panel seam
      ctx.strokeStyle = 'rgba(32, 44, 54, 0.62)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), rowH - 1);
      btx.strokeStyle = '#383838';
      btx.lineWidth = 1.2;
      btx.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), rowH - 1);

      if (rnd() < 0.28 && w > 18) {
        ctx.fillStyle = '#485764';
        ctx.fillRect(x + 5, y + 6, w - 10, 4);
        btx.fillStyle = '#4a4a4a';
        btx.fillRect(x + 5, y + 6, w - 10, 4);
      }
    }
  }

  // Subtle vertical rain-streak sheen
  for (let i = 0; i < 180; i++) {
    const rx = rnd() * sz;
    const ry = rnd() * sz;
    const rh = 18 + rnd() * 64;
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(205, 226, 240, 0.05)' : 'rgba(22, 34, 46, 0.07)';
    ctx.fillRect(rx, ry, 1.5, rh);
  }

  const setup = (canvas: HTMLCanvasElement, srgb: boolean, rx: number, ry: number) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  _tipocaDiffTex = setup(cDiff, true, 5, 3);
  _tipocaBumpTex = setup(cBump, false, 5, 3);

  // Subtle architectural perimeter observation gallery window strip (individual rooms + dark mullions)
  const wc = document.createElement('canvas');
  wc.width = 512;
  wc.height = 32;
  const wctx = wc.getContext('2d')!;
  wctx.fillStyle = '#131d26';
  wctx.fillRect(0, 0, 512, 32);
  for (let i = 0; i < 64; i++) {
    const lit = rnd() > 0.24;
    if (!lit) continue;
    const x = i * 8 + 1;
    const bright = rnd() > 0.45;
    wctx.fillStyle = bright ? '#bcecf8' : '#6ca4b8';
    wctx.fillRect(x, 8, 5, 16);
  }
  const wTex = new THREE.CanvasTexture(wc);
  wTex.wrapS = THREE.RepeatWrapping;
  wTex.wrapT = THREE.ClampToEdgeWrapping;
  wTex.repeat.set(6, 1);
  wTex.colorSpace = THREE.SRGBColorSpace;
  _tipocaWindowTex = wTex;

  return { diffuse: _tipocaDiffTex, bump: _tipocaBumpTex, windows: _tipocaWindowTex };
}

let _beaconTex: THREE.CanvasTexture | null = null;
function getBeaconTexture(): THREE.CanvasTexture {
  if (_beaconTex) return _beaconTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.82)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _beaconTex = tex;
  return tex;
}

let _coruscantPlanetTex: THREE.CanvasTexture | null = null;
function getCoruscantPlanetTexture(): THREE.CanvasTexture {
  if (_coruscantPlanetTex) return _coruscantPlanetTex;
  const sz = 1024;
  const c = document.createElement('canvas');
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(197705);

  // High-contrast dark midnight ecumenopolis durasteel base
  const baseGrad = ctx.createLinearGradient(0, 0, 0, sz);
  baseGrad.addColorStop(0, '#040710');
  baseGrad.addColorStop(0.5, '#080e1c');
  baseGrad.addColorStop(1, '#040710');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, sz, sz);

  // Illuminated metropolis district pools (warm amber & cool cyan hubs)
  for (let i = 0; i < 95; i++) {
    const cx = rnd() * sz;
    const cy = rnd() * sz;
    const rad = 28 + rnd() * 96;
    const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    const warm = rnd() < 0.74;
    gr.addColorStop(0, warm ? 'rgba(255, 198, 92, 0.56)' : 'rgba(84, 224, 255, 0.44)');
    gr.addColorStop(0.45, warm ? 'rgba(224, 122, 34, 0.24)' : 'rgba(34, 142, 224, 0.16)');
    gr.addColorStop(1, 'rgba(6, 10, 22, 0)');
    ctx.fillStyle = gr;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  // Fine secondary orthogonal city-block grid
  ctx.lineWidth = 0.85;
  for (let y = 8; y < sz; y += 12 + Math.floor(rnd() * 10)) {
    ctx.strokeStyle = rnd() < 0.82 ? 'rgba(255, 184, 78, 0.34)' : 'rgba(98, 224, 255, 0.26)';
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(sz, y);
    ctx.stroke();
  }
  for (let x = 8; x < sz; x += 12 + Math.floor(rnd() * 12)) {
    ctx.strokeStyle = rnd() < 0.8 ? 'rgba(255, 174, 68, 0.30)' : 'rgba(92, 214, 255, 0.24)';
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, sz);
    ctx.stroke();
  }

  // High-contrast glowing golden primary avenues
  ctx.lineWidth = 2.0;
  for (let i = 0; i < 28; i++) {
    const horiz = i % 2 === 0;
    const pos = Math.floor((i / 28) * sz + rnd() * 24);
    ctx.strokeStyle = 'rgba(255, 218, 124, 0.68)';
    ctx.beginPath();
    if (horiz) {
      ctx.moveTo(0, pos);
      ctx.lineTo(sz, pos + (rnd() - 0.5) * 14);
    } else {
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos + (rnd() - 0.5) * 14, sz);
    }
    ctx.stroke();
  }

  // Bright cyan diagonal & sweeping hyperspace sky-traffic lanes
  for (let i = 0; i < 18; i++) {
    const x0 = rnd() * sz;
    const y0 = rnd() * sz;
    const ang = (rnd() - 0.5) * Math.PI;
    const len = 180 + rnd() * 380;
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;
    ctx.strokeStyle = 'rgba(110, 242, 255, 0.62)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // Bright traffic stream core dashes
    ctx.strokeStyle = 'rgba(220, 252, 255, 0.88)';
    ctx.lineWidth = 0.9;
    ctx.setLineDash([8, 12]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Iconic circular Senate plazas & radial spoke megastructures
  for (let i = 0; i < 22; i++) {
    const hx = 40 + rnd() * (sz - 80);
    const hy = 40 + rnd() * (sz - 80);
    const hr = 14 + rnd() * 34;
    const isCyan = rnd() < 0.32;
    ctx.strokeStyle = isCyan ? 'rgba(132, 244, 255, 0.86)' : 'rgba(255, 228, 146, 0.88)';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.arc(hx, hy, hr, 0, Math.PI * 2);
    ctx.stroke();

    // Inner plaza ring & radial spokes
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(hx, hy, hr * 0.55, 0, Math.PI * 2);
    ctx.stroke();
    for (let s = 0; s < 6; s++) {
      const sa = (s * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(hx + Math.cos(sa) * (hr * 0.25), hy + Math.sin(sa) * (hr * 0.25));
      ctx.lineTo(hx + Math.cos(sa) * (hr * 1.18), hy + Math.sin(sa) * (hr * 1.18));
      ctx.stroke();
    }

    // Glowing Senate rotunda core
    ctx.fillStyle = isCyan ? 'rgba(215, 252, 255, 0.95)' : 'rgba(255, 246, 206, 0.95)';
    ctx.beginPath();
    ctx.arc(hx, hy, 3.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Dense razor-sharp city-light sparkle matrix
  for (let i = 0; i < 6200; i++) {
    const px = Math.floor(rnd() * sz);
    const py = Math.floor(rnd() * sz);
    const dot = rnd() < 0.14 ? 2.2 : 1.2;
    const pick = rnd();
    ctx.fillStyle =
      pick < 0.54
        ? 'rgba(255, 218, 128, 0.92)'
        : pick < 0.78
          ? 'rgba(255, 152, 54, 0.84)'
          : pick < 0.93
            ? 'rgba(120, 238, 255, 0.88)'
            : 'rgba(255, 252, 238, 0.96)';
    ctx.fillRect(px, py, dot, dot);
  }

  // Circular planet disc mask with soft orbital terminator & radiant cyan atmospheric limb
  ctx.globalCompositeOperation = 'destination-in';
  const discMask = ctx.createRadialGradient(sz * 0.5, sz * 0.5, sz * 0.38, sz * 0.5, sz * 0.5, sz * 0.485);
  discMask.addColorStop(0, 'rgba(255,255,255,1)');
  discMask.addColorStop(0.88, 'rgba(255,255,255,1)');
  discMask.addColorStop(0.96, 'rgba(255,255,255,0.55)');
  discMask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = discMask;
  ctx.fillRect(0, 0, sz, sz);

  // Subtle sunlit atmospheric blue-cyan rim on the upper-right planetary limb
  ctx.globalCompositeOperation = 'source-atop';
  const limb = ctx.createRadialGradient(sz * 0.62, sz * 0.36, sz * 0.24, sz * 0.5, sz * 0.5, sz * 0.49);
  limb.addColorStop(0, 'rgba(130, 215, 255, 0.0)');
  limb.addColorStop(0.76, 'rgba(72, 188, 255, 0.14)');
  limb.addColorStop(0.93, 'rgba(128, 232, 255, 0.72)');
  limb.addColorStop(1, 'rgba(190, 244, 255, 0.92)');
  ctx.fillStyle = limb;
  ctx.fillRect(0, 0, sz, sz);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  _coruscantPlanetTex = tex;
  return tex;
}

let _coruscantNebulaTex: THREE.CanvasTexture | null = null;
function getCoruscantNebulaDomeTexture(): THREE.CanvasTexture {
  if (_coruscantNebulaTex) return _coruscantNebulaTex;
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(200505);

  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#02050d');
  bg.addColorStop(0.45, '#050b18');
  bg.addColorStop(0.65, '#060d1c');
  bg.addColorStop(1, '#02040a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle blue-gold galactic dust band sweeping across the skybox dome
  for (let i = 0; i < 42; i++) {
    const cx = rnd() * w;
    const cy = h * (0.28 + rnd() * 0.44) + Math.sin(cx * 0.015) * 26;
    const r = 38 + rnd() * 92;
    const warm = rnd() < 0.36;
    const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, warm ? 'rgba(195, 132, 68, 0.16)' : 'rgba(54, 118, 206, 0.18)');
    gr.addColorStop(0.55, warm ? 'rgba(128, 76, 36, 0.06)' : 'rgba(28, 68, 138, 0.07)');
    gr.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gr;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  // Fine distant background micro-stars embedded in the dome
  for (let i = 0; i < 950; i++) {
    const sx = Math.floor(rnd() * w);
    const sy = Math.floor(rnd() * h);
    const a = 0.25 + rnd() * 0.65;
    const pick = rnd();
    ctx.fillStyle =
      pick < 0.65
        ? `rgba(235, 244, 255, ${a.toFixed(2)})`
        : pick < 0.85
          ? `rgba(150, 205, 255, ${a.toFixed(2)})`
          : `rgba(255, 220, 165, ${a.toFixed(2)})`;
    ctx.fillRect(sx, sy, 1, 1);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  _coruscantNebulaTex = tex;
  return tex;
}

let _hothSnowNormalTex: THREE.CanvasTexture | null = null;
function getHothSnowNormalTexture(): THREE.CanvasTexture {
  if (_hothSnowNormalTex) return _hothSnowNormalTex;
  const sz = 256;
  const hMap = new Float32Array(sz * sz);
  // Tileable wind-carved snowdrifts & crisp icy rock striations
  for (let y = 0; y < sz; y++) {
    const v = (y / sz) * Math.PI * 2;
    for (let x = 0; x < sz; x++) {
      const u = (x / sz) * Math.PI * 2;
      const drift1 = Math.sin(u * 2.0 + Math.sin(v * 2.0) * 1.15) * 0.45;
      const drift2 = Math.sin(u * 5.0 - v * 3.0 + Math.cos(u * 3.0) * 0.7) * 0.25;
      const ridge = Math.abs(Math.sin(u * 9.0 + v * 4.0)) * 0.18;
      const grain = Math.sin(u * 23.0 + v * 17.0) * Math.cos(u * 19.0 - v * 29.0) * 0.12;
      hMap[y * sz + x] = drift1 + drift2 + ridge + grain;
    }
  }
  const c = document.createElement('canvas');
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(sz, sz);
  const d = img.data;
  const strength = 2.6;
  for (let y = 0; y < sz; y++) {
    const ym = (y - 1 + sz) % sz;
    const yp = (y + 1) % sz;
    for (let x = 0; x < sz; x++) {
      const xm = (x - 1 + sz) % sz;
      const xp = (x + 1) % sz;
      const dx = (hMap[y * sz + xp] - hMap[y * sz + xm]) * strength;
      const dy = (hMap[yp * sz + x] - hMap[ym * sz + x]) * strength;
      const invL = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const nx = -dx * invL;
      const ny = -dy * invL;
      const nz = invL;
      const idx = (y * sz + x) * 4;
      d[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.needsUpdate = true;
  _hothSnowNormalTex = tex;
  return tex;
}

let _imperialHullNormalTex: THREE.CanvasTexture | null = null;
function getImperialHullNormalTexture(): THREE.CanvasTexture {
  if (_imperialHullNormalTex) return _imperialHullNormalTex;
  const sz = 256;
  const hMap = new Float32Array(sz * sz);
  const rnd = mulberry32(197711);
  // Precompute subtle plate height variation on an 8x8 Imperial armor grid
  const plateHeights = new Float32Array(64);
  for (let i = 0; i < 64; i++) plateHeights[i] = (rnd() - 0.5) * 0.28;

  for (let y = 0; y < sz; y++) {
    const gy = y & 31;
    const py = y >> 5;
    for (let x = 0; x < sz; x++) {
      const gx = x & 31;
      const px = x >> 5;
      let val = plateHeights[py * 8 + px];
      // Crisp beveled panel seam grooves
      if (gx === 0 || gy === 0) val -= 0.72;
      else if (gx === 1 || gy === 1 || gx === 31 || gy === 31) val -= 0.25;
      // Secondary sub-panel line & recessed maintenance vents
      if (gx === 16 && (py & 1) === 0) val -= 0.42;
      if (gy === 16 && (px & 1) === 1) val -= 0.42;
      // Subtle brushed metallic micro-grain
      val += Math.sin((x * 0.65) + py * 3.1) * 0.04;
      hMap[y * sz + x] = val;
    }
  }
  const c = document.createElement('canvas');
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(sz, sz);
  const d = img.data;
  const strength = 1.9;
  for (let y = 0; y < sz; y++) {
    const ym = (y - 1 + sz) % sz;
    const yp = (y + 1) % sz;
    for (let x = 0; x < sz; x++) {
      const xm = (x - 1 + sz) % sz;
      const xp = (x + 1) % sz;
      const dx = (hMap[y * sz + xp] - hMap[y * sz + xm]) * strength;
      const dy = (hMap[yp * sz + x] - hMap[ym * sz + x]) * strength;
      const invL = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const idx = (y * sz + x) * 4;
      d[idx] = Math.round((-dx * invL * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((-dy * invL * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((invL * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.needsUpdate = true;
  _imperialHullNormalTex = tex;
  return tex;
}

let _deathStarDeckTex: THREE.CanvasTexture | null = null;
let _deathStarBumpTex: THREE.CanvasTexture | null = null;
let _deathStarArmorTex: THREE.CanvasTexture | null = null;
let _deathStarArmorBumpTex: THREE.CanvasTexture | null = null;

/**
 * 1024x1024 1977 Episode IV light-grey Death Star surface hull texture + subtle bump map:
 * Bright matte light-grey styrene plating, dense nested rectangular ILM hull plates, fine panel seams,
 * recessed cool-grey equipment bays, tank clusters, and soft raking micro-bevels.
 */
function buildDeathStarTextures(): { diffuse: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (_deathStarDeckTex && _deathStarBumpTex) {
    return { diffuse: _deathStarDeckTex, bump: _deathStarBumpTex };
  }
  const sz = 1024;
  const cDiff = document.createElement('canvas');
  cDiff.width = cDiff.height = sz;
  const ctx = cDiff.getContext('2d')!;

  const cBump = document.createElement('canvas');
  cBump.width = cBump.height = sz;
  const btx = cBump.getContext('2d')!;

  const rnd = mulberry32(19770525);

  // Bright neutral Episode IV light-grey base hull
  ctx.fillStyle = '#d4d8de';
  ctx.fillRect(0, 0, sz, sz);
  btx.fillStyle = '#808080';
  btx.fillRect(0, 0, sz, sz);

  // Tier 1: Macro hull quadrants (8 x 8 = 128px sectors) in crisp light-grey styrene tones
  const macro = 8;
  const mStep = sz / macro;
  for (let my = 0; my < macro; my++) {
    for (let mx = 0; mx < macro; mx++) {
      const x0 = mx * mStep;
      const y0 = my * mStep;
      const toneRoll = rnd();
      const baseV = toneRoll < 0.24
        ? 198 + Math.floor(rnd() * 14)
        : toneRoll < 0.72
          ? 212 + Math.floor(rnd() * 14)
          : 224 + Math.floor(rnd() * 13);
      ctx.fillStyle = `rgb(${baseV},${baseV + 2},${baseV + 5})`;
      ctx.fillRect(x0 + 1, y0 + 1, mStep - 2, mStep - 2);
      const bh = 118 + Math.floor(rnd() * 24);
      btx.fillStyle = `rgb(${bh},${bh},${bh})`;
      btx.fillRect(x0 + 1, y0 + 1, mStep - 2, mStep - 2);

      // Fine cool-grey expansion seam between macro plates (no thick black borders)
      ctx.strokeStyle = '#9097a2';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(x0 + 0.75, y0 + 0.75, mStep - 1.5, mStep - 1.5);
      btx.strokeStyle = '#525252';
      btx.lineWidth = 1.5;
      btx.strokeRect(x0 + 0.75, y0 + 0.75, mStep - 1.5, mStep - 1.5);

      // Tier 2: Tightly packed rectangular ILM model-kit sub-panels
      const subCount = 14 + Math.floor(rnd() * 10);
      for (let s = 0; s < subCount; s++) {
        const bw = 10 + Math.floor(rnd() * 44);
        const bhPx = 10 + Math.floor(rnd() * 44);
        const bx = x0 + 3 + Math.floor(rnd() * Math.max(1, mStep - bw - 6));
        const by = y0 + 3 + Math.floor(rnd() * Math.max(1, mStep - bhPx - 6));
        const raised = rnd() > 0.22;

        if (raised) {
          const sh = 2 + Math.floor(rnd() * 3);
          // Soft raking micro-shadow cast toward +X/+Z matching our oblique space sun
          ctx.fillStyle = 'rgba(78, 85, 96, 0.28)';
          ctx.fillRect(bx + sh, by + sh, bw, bhPx);
          const subRoll = rnd();
          const v = subRoll < 0.22
            ? 192 + Math.floor(rnd() * 16)
            : subRoll < 0.68
              ? 210 + Math.floor(rnd() * 16)
              : 226 + Math.floor(rnd() * 14);
          ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
          ctx.fillRect(bx, by, bw, bhPx);
          // Crisp sunlit top-left styrene bevel
          ctx.fillStyle = 'rgba(248, 250, 253, 0.62)';
          ctx.fillRect(bx, by, bw, 1.2);
          ctx.fillRect(bx, by, 1.2, bhPx);
          // Subtle shaded bottom-right edge
          ctx.fillStyle = '#8e95a0';
          ctx.fillRect(bx, by + bhPx - 1.2, bw, 1.2);
          ctx.fillRect(bx + bw - 1.2, by, 1.2, bhPx);

          const bv = Math.min(242, 152 + sh * 14);
          btx.fillStyle = `rgb(${bv},${bv},${bv})`;
          btx.fillRect(bx, by, bw, bhPx);
        } else {
          // Recessed cool medium-grey mechanical bay (never pitch black)
          ctx.fillStyle = '#888f9a';
          ctx.fillRect(bx, by, bw, bhPx);
          ctx.fillStyle = '#aeb5bf';
          ctx.fillRect(bx + 2, by + 2, Math.max(2, bw - 4), Math.max(2, bhPx - 4));
          ctx.fillStyle = '#737a86';
          ctx.fillRect(bx + 2, by + 2, Math.max(2, bw - 4), 2);
          btx.fillStyle = '#4a4a4a';
          btx.fillRect(bx, by, bw, bhPx);
        }
      }

      // Tier 3: Low-profile cylindrical tank domes & fine conduit lines
      if (rnd() < 0.68) {
        const cx = x0 + 18 + rnd() * (mStep - 36);
        const cy = y0 + 18 + rnd() * (mStep - 36);
        const cr = 3.5 + rnd() * 7.5;
        ctx.fillStyle = 'rgba(78, 85, 96, 0.26)';
        ctx.beginPath();
        ctx.arc(cx + 2.2, cy + 2.2, cr, 0, Math.PI * 2);
        ctx.fill();
        const cv = 216 + Math.floor(rnd() * 24);
        ctx.fillStyle = `rgb(${cv},${cv + 2},${cv + 5})`;
        ctx.beginPath();
        ctx.arc(cx, cy, cr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#9299a4';
        ctx.lineWidth = 1.0;
        ctx.stroke();

        btx.fillStyle = '#cccccc';
        btx.beginPath();
        btx.arc(cx, cy, cr, 0, Math.PI * 2);
        btx.fill();
      }

      const pipes = 2 + Math.floor(rnd() * 4);
      for (let p = 0; p < pipes; p++) {
        if (rnd() < 0.5) {
          const py = y0 + 8 + Math.floor(rnd() * (mStep - 16));
          ctx.fillStyle = '#9aa1ac';
          ctx.fillRect(x0 + 4, py, mStep - 8, 1.4);
          ctx.fillStyle = '#eef1f5';
          ctx.fillRect(x0 + 4, py - 1, mStep - 8, 1);
        } else {
          const px = x0 + 8 + Math.floor(rnd() * (mStep - 16));
          ctx.fillStyle = '#9aa1ac';
          ctx.fillRect(px, y0 + 4, 1.4, mStep - 8);
          ctx.fillStyle = '#eef1f5';
          ctx.fillRect(px - 1, y0 + 4, 1, mStep - 8);
        }
      }
    }
  }

  const setup = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, 1);
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  _deathStarDeckTex = setup(cDiff, true);
  _deathStarBumpTex = setup(cBump, false);
  return { diffuse: _deathStarDeckTex, bump: _deathStarBumpTex };
}

/**
 * Clean 512x512 architectural styrene armor plating texture + fine seam bump map for 3D Death Star
 * greeble modules, trench walls, trench floors, and turbolaser towers (zero dark bark/cobblestone noise).
 */
function buildDeathStarArmorTextures(): { diffuse: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (_deathStarArmorTex && _deathStarArmorBumpTex) {
    return { diffuse: _deathStarArmorTex, bump: _deathStarArmorBumpTex };
  }
  const sz = 512;
  const cDiff = document.createElement('canvas');
  cDiff.width = cDiff.height = sz;
  const ctx = cDiff.getContext('2d')!;

  const cBump = document.createElement('canvas');
  cBump.width = cBump.height = sz;
  const btx = cBump.getContext('2d')!;

  const rnd = mulberry32(197711);

  ctx.fillStyle = '#dce0e6';
  ctx.fillRect(0, 0, sz, sz);
  btx.fillStyle = '#888888';
  btx.fillRect(0, 0, sz, sz);

  // Clean rectilinear hull armor plates (4 x 4 grid with subdivided styrene hatches & vents)
  const cols = 4;
  const rows = 4;
  const cw = sz / cols;
  const ch = sz / rows;
  for (let ry = 0; ry < rows; ry++) {
    for (let rx = 0; rx < cols; rx++) {
      const x0 = rx * cw;
      const y0 = ry * ch;
      const v = 212 + Math.floor(rnd() * 24);
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
      ctx.fillRect(x0 + 1, y0 + 1, cw - 2, ch - 2);
      const bh = 128 + Math.floor(rnd() * 22);
      btx.fillStyle = `rgb(${bh},${bh},${bh})`;
      btx.fillRect(x0 + 1, y0 + 1, cw - 2, ch - 2);

      // Hairline panel seam + bright bevel highlight
      ctx.strokeStyle = '#9aa1ac';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x0 + 0.6, y0 + 0.6, cw - 1.2, ch - 1.2);
      ctx.fillStyle = 'rgba(250, 252, 255, 0.55)';
      ctx.fillRect(x0 + 1.5, y0 + 1.5, cw - 3, 1.2);
      ctx.fillRect(x0 + 1.5, y0 + 1.5, 1.2, ch - 3);
      btx.strokeStyle = '#5c5c5c';
      btx.lineWidth = 1.2;
      btx.strokeRect(x0 + 0.6, y0 + 0.6, cw - 1.2, ch - 1.2);

      // 2-4 crisp sub-hatches or louver strips per armor plate
      const details = 2 + Math.floor(rnd() * 3);
      for (let d = 0; d < details; d++) {
        const dw = 18 + Math.floor(rnd() * 48);
        const dh = 12 + Math.floor(rnd() * 36);
        const dx = x0 + 8 + Math.floor(rnd() * Math.max(1, cw - dw - 16));
        const dy = y0 + 8 + Math.floor(rnd() * Math.max(1, ch - dh - 16));
        if (rnd() < 0.7) {
          const sv = 204 + Math.floor(rnd() * 28);
          ctx.fillStyle = `rgb(${sv},${sv + 2},${sv + 5})`;
          ctx.fillRect(dx, dy, dw, dh);
          ctx.strokeStyle = '#969da8';
          ctx.lineWidth = 1.0;
          ctx.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);
          btx.fillStyle = '#9a9a9a';
          btx.fillRect(dx, dy, dw, dh);
        } else {
          // Clean mechanical louver slats
          ctx.fillStyle = '#b4bbc5';
          ctx.fillRect(dx, dy, dw, dh);
          ctx.fillStyle = '#8b929e';
          for (let ly = dy + 3; ly < dy + dh - 2; ly += 4) {
            ctx.fillRect(dx + 2, ly, dw - 4, 1.5);
          }
          btx.fillStyle = '#686868';
          btx.fillRect(dx, dy, dw, dh);
        }
      }
    }
  }

  const setup = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, 1);
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  _deathStarArmorTex = setup(cDiff, true);
  _deathStarArmorBumpTex = setup(cBump, false);
  return { diffuse: _deathStarArmorTex, bump: _deathStarArmorBumpTex };
}

let _yavinPlanetTex: THREE.CanvasTexture | null = null;
function getYavinPlanetTexture(): THREE.CanvasTexture {
  if (_yavinPlanetTex) return _yavinPlanetTex;
  const sz = 512;
  const c = document.createElement('canvas');
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(197777);

  // Rich burnt-orange & crimson gas giant atmospheric banding
  const grad = ctx.createLinearGradient(0, 0, 0, sz);
  grad.addColorStop(0.0, '#6e2210');
  grad.addColorStop(0.18, '#b84218');
  grad.addColorStop(0.32, '#e27428');
  grad.addColorStop(0.46, '#c44b1a');
  grad.addColorStop(0.58, '#f0943a');
  grad.addColorStop(0.72, '#a83816');
  grad.addColorStop(0.86, '#d66622');
  grad.addColorStop(1.0, '#5a1a0c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, sz, sz);

  // Turbulent horizontal cloud streaks
  for (let i = 0; i < 64; i++) {
    const by = rnd() * sz;
    const bh = 3 + rnd() * 14;
    const warm = rnd() < 0.55;
    ctx.fillStyle = warm ? 'rgba(255, 192, 102, 0.24)' : 'rgba(110, 28, 12, 0.28)';
    ctx.fillRect(0, by, sz, bh);
  }

  // Great swirling gas-giant storm ovals
  for (let i = 0; i < 8; i++) {
    const sx = sz * (0.2 + rnd() * 0.6);
    const sy = sz * (0.2 + rnd() * 0.6);
    const rx = 20 + rnd() * 44;
    const ry = 8 + rnd() * 14;
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(255, 178, 92, 0.34)' : 'rgba(145, 36, 14, 0.36)';
    ctx.beginPath();
    ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Circular planet disc mask
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(sz * 0.5, sz * 0.5, sz * 0.38, sz * 0.5, sz * 0.5, sz * 0.49);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.9, 'rgba(255,255,255,1)');
  mask.addColorStop(0.97, 'rgba(255,255,255,0.55)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, sz, sz);

  // Dramatic shadowed crescent terminator + warm sunlit amber rim
  ctx.globalCompositeOperation = 'source-atop';
  const shadow = ctx.createRadialGradient(sz * 0.72, sz * 0.34, sz * 0.08, sz * 0.44, sz * 0.54, sz * 0.56);
  shadow.addColorStop(0, 'rgba(255, 224, 150, 0.22)');
  shadow.addColorStop(0.58, 'rgba(20, 8, 4, 0.06)');
  shadow.addColorStop(0.84, 'rgba(10, 4, 4, 0.68)');
  shadow.addColorStop(1, 'rgba(5, 3, 6, 0.92)');
  ctx.fillStyle = shadow;
  ctx.fillRect(0, 0, sz, sz);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  _yavinPlanetTex = tex;
  return tex;
}

function makeSkyGradientTexture(topHex: string, midHex: string, horizonHex: string, bottomHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, topHex);
  g.addColorStop(0.42, midHex);
  g.addColorStop(0.54, horizonHex);
  g.addColorStop(1, bottomHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 16, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const SA_GLSL_NOISE = `
  float saHash2(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float saNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(saHash2(i), saHash2(i + vec2(1.0, 0.0)), f.x),
      mix(saHash2(i + vec2(0.0, 1.0)), saHash2(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float saFbm2(vec2 p) {
    mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * saNoise2(p);
      p = m * p * 2.03;
      a *= 0.5;
    }
    return v;
  }
`;

/**
 * Builds an EA Battlefront II multi-magnitude deep-space starfield:
 * ~82% razor-sharp sub-pixel/1.5px pinpoint stars, ~14% medium blackbody-tinted stars,
 * and ~4% bright HDR navigation stars with Airy glow and subtle cinema diffraction cross.
 */
function createBattlefrontStarfield(opts: {
  count: number;
  minRadius: number;
  maxRadius: number;
  rnd: () => number;
  occluderAxis?: THREE.Vector3;
  cosOccluderLimb?: number;
  initialOpacity?: number;
}): { points: THREE.Points; opacityUniform: { value: number } } {
  const { count, minRadius, maxRadius, rnd, occluderAxis, cosOccluderLimb = 1.0, initialOpacity = 1.0 } = opts;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const sizes = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    let dx = 0;
    let dy = 1;
    let dz = 0;
    for (let attempt = 0; attempt < 32; attempt++) {
      const u = rnd() * 2 - 1;
      const th = rnd() * Math.PI * 2;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      dx = s * Math.cos(th);
      dy = u;
      dz = s * Math.sin(th);
      if (!occluderAxis || dx * occluderAxis.x + dy * occluderAxis.y + dz * occluderAxis.z < cosOccluderLimb) {
        break;
      }
    }
    const r = minRadius + rnd() * (maxRadius - minRadius);
    pos[i * 3] = r * dx;
    pos[i * 3 + 1] = r * dy;
    pos[i * 3 + 2] = r * dz;

    // Power-law stellar magnitude distribution
    const mag = rnd();
    let pxSize = 1.35;
    let hdrGain = 0.72 + rnd() * 0.42;
    if (mag > 0.965) {
      pxSize = 5.4 + rnd() * 3.4;
      hdrGain = 1.65 + rnd() * 0.95;
    } else if (mag > 0.83) {
      pxSize = 2.4 + rnd() * 1.5;
      hdrGain = 1.08 + rnd() * 0.48;
    } else {
      pxSize = 1.2 + rnd() * 0.75;
    }
    sizes[i] = pxSize;

    const spectral = rnd();
    let cr = 0.96;
    let cg = 0.98;
    let cb = 1.0;
    if (spectral < 0.24) {
      // O/B blue-white supergiant
      cr = 0.66; cg = 0.84; cb = 1.0;
    } else if (spectral < 0.74) {
      // A/F crisp white
      cr = 0.95; cg = 0.97; cb = 1.0;
    } else if (spectral < 0.91) {
      // G/K warm golden-cream
      cr = 1.0; cg = 0.88; cb = 0.66;
    } else {
      // K/M pale amber
      cr = 1.0; cg = 0.74; cb = 0.48;
    }
    col[i * 3] = cr * hdrGain;
    col[i * 3 + 1] = cg * hdrGain;
    col[i * 3 + 2] = cb * hdrGain;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aStarSize', new THREE.BufferAttribute(sizes, 1));

  const opacityUniform = { value: initialOpacity };
  const pr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1.0;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    uniforms: {
      uOpacity: opacityUniform,
      uPixelRatio: { value: pr },
    },
    vertexShader: `
      attribute float aStarSize;
      attribute vec3 color;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vBright;
      void main() {
        vColor = color;
        vBright = smoothstep(3.8, 7.2, aStarSize);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aStarSize * uPixelRatio;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vBright;
      void main() {
        vec2 p = gl_PointCoord - vec2(0.5);
        float r2 = dot(p, p);
        if (r2 > 0.25) discard;
        // Tight sub-pixel Gaussian pinpoint core + delicate Airy halo & 4-point diffraction cross on bright stars
        float core = exp(-r2 * mix(22.0, 42.0, vBright));
        float halo = exp(-r2 * 10.5) * (0.16 + 0.44 * vBright);
        float crossSpike = (exp(-abs(p.x) * 28.0) * exp(-abs(p.y) * 5.5) + exp(-abs(p.y) * 28.0) * exp(-abs(p.x) * 5.5)) * vBright * 0.34;
        float intensity = (core + halo + crossSpike) * smoothstep(0.25, 0.08, r2);
        gl_FragColor = vec4(vColor * intensity, clamp(intensity, 0.0, 1.0) * uOpacity);
      }
    `,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, opacityUniform };
}

/**
 * Builds a clean cinema HDR space sun billboard (razor-sharp solar photosphere, smooth Mie corona,
 * and thin horizontal Panavision anamorphic lens flare streak without muddy circular sprite blobs).
 */
function createBattlefrontSunBillboard(sunDir: THREE.Vector3, dist: number, size: number, warmTint = 0xfff3dc): THREE.Mesh {
  const c = new THREE.Color(warmTint);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTint: { value: new THREE.Vector3(c.r, c.g, c.b) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        // Camera-facing billboard in view space
        vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mvCenter.xy += position.xy;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: `
      uniform vec3 uTint;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        // Aspect-corrected wide billboard: x spans [-2.4..2.4], y spans [-1..1]
        vec2 q = vec2(p.x * 2.4, p.y);
        float r = length(q);
        // Tight HDR solar disc + inverse-power optical Mie aureole
        float disc = smoothstep(0.082, 0.042, r) * 2.8;
        float innerGlow = exp(-r * 8.5) * 1.15;
        float outerCorona = exp(-r * 2.8) * 0.24 * smoothstep(1.0, 0.25, r);
        // Razor-thin horizontal Panavision sapphire-cyan anamorphic streak
        float streakY = exp(-abs(q.y) * 52.0);
        float streakX = exp(-abs(q.x) * 1.45) * smoothstep(2.38, 0.15, abs(q.x));
        float streak = streakY * streakX * 0.85;
        vec3 col = vec3(1.0, 0.99, 0.97) * disc
                 + uTint * (innerGlow + outerCorona)
                 + vec3(0.46, 0.80, 1.0) * streak;
        float a = clamp(disc + innerGlow + outerCorona + streak, 0.0, 1.0);
        if (a < 0.003) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size * 2.4, size), mat);
  mesh.position.copy(sunDir).multiplyScalar(dist);
  mesh.frustumCulled = false;
  mesh.renderOrder = -9;
  return mesh;
}

function injectSaWorldVaryings(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vSaWorldPos;
      varying vec3 vSaWorldNorm;`,
    )
    .replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vec4 saWp = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        saWp = instanceMatrix * saWp;
      #endif
      saWp = modelMatrix * saWp;
      vSaWorldPos = saWp.xyz;
      mat3 saNMat = mat3(modelMatrix);
      #ifdef USE_INSTANCING
        saNMat = saNMat * mat3(instanceMatrix);
      #endif
      vSaWorldNorm = normalize(saNMat * objectNormal);`,
    );
}

/**
 * Photorealistic 3D triplanar Death Star Imperial hull plating & contact-AO enhancer:
 * Gives scaled InstancedMesh greebles, trench walls, and towers meter-accurate panel seams on every face
 * (eliminating stretched/squashed UVs), view-space bevel normals, and realistic contact AO at deck/trench bases.
 */
function enhanceDeathStarHullMaterial(
  mat: THREE.MeshStandardMaterial,
  keySuffix: string,
  allowMicroWindows = true,
): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => `ds-triplanar-hull-${keySuffix}-${allowMicroWindows ? 'w1' : 'w0'}`;
  mat.onBeforeCompile = (shader) => {
    injectSaWorldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSaWorldPos;
        varying vec3 vSaWorldNorm;
        ${SA_GLSL_NOISE}
        float dsPanelGrid(vec2 p, out float plateTone) {
          vec2 cell1 = floor(p / 14.0);
          vec2 f1 = fract(p / 14.0);
          float h1 = saHash2(cell1);
          vec2 cell2 = floor(p / 3.5);
          vec2 f2 = fract(p / 3.5);
          float h2 = saHash2(cell2 + vec2(17.3, 9.1));
          plateTone = (h1 - 0.5) * 0.08 + (h2 - 0.5) * 0.05;
          float seam1 = min(min(f1.x, 1.0 - f1.x), min(f1.y, 1.0 - f1.y));
          float seam2 = min(min(f2.x, 1.0 - f2.x), min(f2.y, 1.0 - f2.y));
          float groove = (1.0 - smoothstep(0.0, 0.018, seam1)) * 0.65
                       + (1.0 - smoothstep(0.0, 0.032, seam2)) * (h2 > 0.32 ? 0.42 : 0.0);
          return groove;
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 wp = vSaWorldPos;
          vec3 aw = abs(vSaWorldNorm);
          vec2 triUv = (aw.y >= aw.x && aw.y >= aw.z) ? wp.xz : ((aw.x >= aw.z) ? wp.zy : wp.xy);
          float pTone = 0.0;
          float groove = dsPanelGrid(triUv, pTone);
          float weather = (saFbm2(triUv * 0.06) - 0.5) * 0.06;

          // Analytical contact Ambient Occlusion + Meridian Trench vertical depth gradient
          float vertFace = 1.0 - aw.y;
          float deckAO = 1.0 - vertFace * (1.0 - smoothstep(0.0, 3.2, abs(wp.y))) * 0.28;
          float trenchCornerAO = 1.0 - (1.0 - smoothstep(0.0, 5.6, abs(wp.y + 62.0))) * (1.0 - smoothstep(44.0, 52.0, 52.0 - abs(wp.x))) * 0.34;
          float trenchDepthShade = mix(0.68, 1.0, smoothstep(-62.0, -4.0, wp.y));

          diffuseColor.rgb *= (1.0 + pTone + weather - groove * 0.22) * deckAO * trenchCornerAO * trenchDepthShade;
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        allowMicroWindows
          ? `#include <emissivemap_fragment>
        {
          // Subtle recessed warm-tungsten & cool-cyan Imperial control-room / hangar micro-window clusters on vertical tower & trench faces
          vec3 wpE = vSaWorldPos;
          vec3 awE = abs(vSaWorldNorm);
          if (awE.y < 0.22) {
            vec2 wUv = (awE.x >= awE.z) ? wpE.zy : wpE.xy;
            vec2 blockCell = floor(wUv / vec2(18.0, 10.5));
            float bh = saHash2(blockCell + vec2(31.7, 13.9));
            if (bh > 0.80) {
              vec2 sub = fract(wUv / vec2(1.8, 2.1));
              float winLit = step(0.32, sub.x) * step(sub.x, 0.78) * step(0.36, sub.y) * step(sub.y, 0.68);
              float subOn = step(0.42, saHash2(floor(wUv / vec2(1.8, 2.1))));
              vec3 winTint = bh > 0.93 ? vec3(0.55, 0.88, 1.15) : vec3(1.15, 0.98, 0.72);
              totalEmissiveRadiance += winTint * winLit * subOn * 0.68;
            }
          }
        }`
          : '#include <emissivemap_fragment>',
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          vec3 aw = abs(vSaWorldNorm);
          vec2 triUv = (aw.y >= aw.x && aw.y >= aw.z) ? vSaWorldPos.xz : ((aw.x >= aw.z) ? vSaWorldPos.zy : vSaWorldPos.xy);
          float rVar = saHash2(floor(triUv / 7.0));
          roughnessFactor = clamp(roughnessFactor + (rVar - 0.5) * 0.14, 0.42, 0.92);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 wp = vSaWorldPos;
          vec3 aw = abs(vSaWorldNorm);
          vec2 triUv = (aw.y >= aw.x && aw.y >= aw.z) ? wp.xz : ((aw.x >= aw.z) ? wp.zy : wp.xy);
          float pt = 0.0;
          float gr = dsPanelGrid(triUv, pt);
          float h = -gr * 0.12 + pt * 0.35;
          vec3 surfPos = -vViewPosition;
          vec3 vSigmaX = dFdx(surfPos);
          vec3 vSigmaY = dFdy(surfPos);
          vec3 R1 = cross(vSigmaY, normal);
          vec3 R2 = cross(normal, vSigmaX);
          float fDet = dot(vSigmaX, R1);
          float dHx = clamp(dFdx(h), -0.22, 0.22);
          float dHy = clamp(dFdy(h), -0.22, 0.22);
          vec3 vGrad = sign(fDet) * (dHx * R1 + dHy * R2);
          normal = normalize(abs(fDet) * normal - vGrad);
        }`,
      );
  };
  return mat;
}

/**
 * Photorealistic Rogue One Scarif coral-atoll terrain shader:
 * Wet specular shoreline sand, sun-bleached Maldives coral sand with tide/wind ripples,
 * lush multi-tone jungle canopy relief, and exposed coastal limestone on steep embankments.
 */
function enhanceScarifTerrainMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => 'scarif-atoll-terrain-v5-orbital-aa';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoSand = getTerrainPhotoUniform('tatooine_sand');
    injectSaWorldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoSand;
        varying vec3 vSaWorldPos;
        varying vec3 vSaWorldNorm;
        ${SA_GLSL_NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 wp = vSaWorldPos;
          float h = wp.y;
          float slope = clamp(1.0 - vSaWorldNorm.y, 0.0, 1.0);
          float viewDist = length(vViewPosition);
          // Smooth orbital distance attenuation removes high-frequency sub-pixel shimmer from space
          float fineFade   = 1.0 - smoothstep(140.0, 680.0, viewDist);
          float canopyFade = 1.0 - smoothstep(320.0, 1450.0, viewDist);
          float nMacro = saFbm2(wp.xz * 0.026);
          float nMid   = mix(0.5, saFbm2(wp.xz * 0.14 + vec2(4.2, -1.7)), canopyFade);
          float nFine  = mix(0.5, saNoise2(wp.xz * 1.65), fineFade);

          // Anti-tiled photogrammetry coral beach sand bleached to Rogue One pale ivory-shell white
          mat2 sRot = mat2(0.80, -0.60, 0.60, 0.80);
          vec3 sandTex = mix(
            texture2D(uPhotoSand, wp.xz * 0.065).rgb,
            texture2D(uPhotoSand, (sRot * wp.xz) * 0.017 + vec2(0.31, 0.57)).rgb,
            0.38
          );
          float sandGrain = mix(1.0, mix(0.88, 1.08, smoothstep(0.20, 0.85, dot(sandTex, vec3(0.3333)))), canopyFade);

          vec3 colReefSand     = vec3(0.22, 0.52, 0.48) * sandGrain;
          vec3 colWetSand      = vec3(0.50, 0.48, 0.41) * sandGrain;
          vec3 colDrySand      = vec3(0.85, 0.83, 0.74) * sandGrain;
          vec3 colCoastalScrub = vec3(0.095, 0.185, 0.082);
          vec3 colJungleDeep   = vec3(0.024, 0.072, 0.032);
          vec3 colJunglePalm   = vec3(0.058, 0.132, 0.052);
          vec3 colFerrocrete   = vec3(0.42, 0.44, 0.44) * sandGrain;

          vec3 c = mix(colReefSand, colWetSand, smoothstep(-0.45, 0.18, h));
          c = mix(c, colDrySand * (0.96 + 0.06 * nMid), smoothstep(0.22, 1.18, h));
          float vegEdge = 1.65 + nMacro * 0.85 + (nMid - 0.5) * 0.45;
          float vegMask = smoothstep(vegEdge, vegEdge + 1.05, h);
          float canopyCell = mix(0.52, saFbm2(wp.xz * 0.46), canopyFade);
          float palmFrond  = mix(0.50, saNoise2(wp.xz * 1.45 + vec2(canopyCell * 1.8)), fineFade);
          vec3 vegCol = mix(colCoastalScrub, mix(colJungleDeep, colJunglePalm, smoothstep(0.26, 0.76, nMid * 0.6 + palmFrond * 0.4)), smoothstep(2.2, 5.4, h));
          vegCol *= (0.72 + 0.48 * canopyCell) * (0.88 + 0.22 * nFine);
          c = mix(c, vegCol, vegMask);

          // Weathered Imperial ferrocrete & coral limestone around Citadel fortress base
          float citadelApron = (1.0 - smoothstep(74.0, 128.0, length(wp.xz - vec2(0.0, -240.0)))) * smoothstep(1.2, 4.8, h);
          float rockMask = smoothstep(0.26, 0.52, slope) * smoothstep(1.2, 4.2, h);
          c = mix(c, colFerrocrete * (0.88 + 0.20 * nMid), clamp(rockMask * 0.65 + citadelApron * 0.85, 0.0, 1.0));

          diffuseColor.rgb = c;
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float h = vSaWorldPos.y;
          float viewDist = length(vViewPosition);
          float sparkFade = 1.0 - smoothstep(65.0, 280.0, viewDist);
          float wetBand = (1.0 - smoothstep(0.15, 1.35, h)) * smoothstep(-0.4, 0.05, h);
          float spark = saNoise2(vSaWorldPos.xz * 8.0);
          float orbitalRough = smoothstep(550.0, 1800.0, viewDist);
          float baseRough = 0.84 - smoothstep(0.85, 0.99, spark) * 0.22 * sparkFade;
          roughnessFactor = mix(mix(baseRough, 0.16, wetBand), 0.92, orbitalRough * 0.85);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float viewDist = length(vViewPosition);
          float bumpFade = 1.0 - smoothstep(180.0, 1050.0, viewDist);
          if (bumpFade > 0.005) {
            vec3 wp = vSaWorldPos;
            float veg = smoothstep(3.8, 6.0, wp.y);
            float ripFade = 1.0 - smoothstep(90.0, 420.0, viewDist);
            float sandRip = sin(dot(wp.xz, vec2(0.75, 0.66)) * 2.6 + saNoise2(wp.xz * 0.15) * 3.5) * 0.025 * ripFade;
            float canopyBump = (saFbm2(wp.xz * 0.38) - 0.5) * 0.26 * bumpFade;
            float hRel = mix(sandRip, canopyBump, veg);
            vec3 surfPos = -vViewPosition;
            vec3 vSigmaX = dFdx(surfPos);
            vec3 vSigmaY = dFdy(surfPos);
            vec3 R1 = cross(vSigmaY, normal);
            vec3 R2 = cross(normal, vSigmaX);
            float fDet = dot(vSigmaX, R1);
            if (abs(fDet) > 1e-10) {
              float dHx = clamp(dFdx(hRel), -0.22, 0.22) * bumpFade;
              float dHy = clamp(dFdy(hRel), -0.22, 0.22) * bumpFade;
              vec3 vGrad = sign(fDet) * (dHx * R1 + dHy * R2);
              normal = normalize(abs(fDet) * normal - vGrad);
            }
          }
        }`,
      );
  };
  return mat;
}

/**
 * Photorealistic EA Battlefront (2015) Outpost Beta / Battlefront II Hoth Arctic Snow & Glacier Shader:
 * - Multi-scale photogrammetry snowpack (hoth_snow.jpg) + wind-carved sastrugi drift normal waves
 * - Polar sky-blue subsurface snow scattering in troughs & shadows (zero charcoal-black hillsides!)
 * - Compacted glacier-ice walker tracks & hangar apron snow trails
 * - Pale frost-rimed stratified alpine limestone/ice cliffs strictly on steep high-altitude crags (>54 deg)
 * - View-dependent diamond-dust micro-ice-crystal specular sparkles
 */
/** Lightweight 60 FPS mobile Hoth snow shader (1 texture fetch, 1 noise call, MeshLambertMaterial, zero derivatives). */
function createMobileHothTerrainMaterial(colorHex = 0xffffff): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    color: colorHex,
    vertexColors: colorHex === 0xffffff,
  });
  mat.customProgramCacheKey = () => 'hoth-glacier-terrain-mob-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoSnow = getTerrainPhotoUniform('hoth_snow');
    injectSaWorldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoSnow;
        varying vec3 vSaWorldPos;
        varying vec3 vSaWorldNorm;
        ${SA_GLSL_NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 wp = vSaWorldPos;
          float slope = clamp(1.0 - vSaWorldNorm.y, 0.0, 1.0);
          float drift = saNoise2(wp.xz * 0.025);
          float snowTex = texture2D(uPhotoSnow, wp.xz * 0.045).g;
          float snowMod = mix(0.88, 1.06, snowTex);
          vec3 snowCol = mix(vec3(0.68, 0.82, 0.96), vec3(0.97, 0.99, 1.03), smoothstep(0.22, 0.78, drift)) * snowMod;
          float lanes = (
            exp(-pow((wp.x + 280.0) / 14.0, 2.0)) +
            exp(-pow((wp.x + 150.0) / 14.0, 2.0)) +
            exp(-pow((wp.x - 20.0) / 14.0, 2.0)) +
            exp(-pow((wp.x - 195.0) / 14.0, 2.0)) +
            exp(-pow((wp.x - 295.0) / 14.0, 2.0))
          ) * smoothstep(-440.0, -340.0, wp.z) * (1.0 - smoothstep(520.0, 740.0, wp.z));
          float trackMask = clamp(lanes * 0.55, 0.0, 0.6) * (1.0 - smoothstep(0.08, 0.22, slope));
          snowCol = mix(snowCol, vec3(0.58, 0.72, 0.88) * snowMod, trackMask);
          vec3 slateCol = mix(vec3(0.36, 0.45, 0.58), vec3(0.76, 0.84, 0.94), smoothstep(0.25, 0.80, drift));
          float rockMask = smoothstep(0.38, 0.72, slope) * smoothstep(28.0, 68.0, wp.y);
          diffuseColor.rgb = mix(snowCol, slateCol, rockMask);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float slopeE = clamp(1.0 - vSaWorldNorm.y, 0.0, 1.0);
          float snowCover = 1.0 - smoothstep(0.40, 0.74, slopeE) * 0.65;
          totalEmissiveRadiance += vec3(0.036, 0.086, 0.165) * snowCover * (0.58 + 0.42 * max(vSaWorldNorm.y, 0.0));
        }`,
      );
  };
  protectCustomShaderMaterial(mat);
  return mat;
}

function enhanceHothTerrainMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => 'hoth-glacier-terrain-v6-bf2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoSnow = getTerrainPhotoUniform('hoth_snow');
    shader.uniforms.uPhotoRock = getTerrainPhotoUniform('tatooine_sandstone');
    injectSaWorldVaryings(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoSnow;
        uniform sampler2D uPhotoRock;
        varying vec3 vSaWorldPos;
        varying vec3 vSaWorldNorm;
        ${SA_GLSL_NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 wp = vSaWorldPos;
          float slope = clamp(1.0 - vSaWorldNorm.y, 0.0, 1.0);
          float driftMacro = saFbm2(wp.xz * 0.0095);
          float driftMid   = saFbm2(wp.xz * 0.042 + vec2(driftMacro * 2.4, -driftMacro * 1.9));
          float sastrugiBand = sin(wp.x * 0.22 + wp.z * 0.11 + driftMid * 4.8) * 0.5 + 0.5;

          // Tri-scale anti-tiled world-space Hoth photogrammetry snowpack (lifted so snow stays crisp high-albedo white/ice-blue)
          mat2 hRot = mat2(0.80, -0.60, 0.60, 0.80);
          vec3 snowNear = texture2D(uPhotoSnow, wp.xz * 0.062).rgb;
          vec3 snowMid  = texture2D(uPhotoSnow, (hRot * wp.xz) * 0.018 + vec2(0.29, 0.63)).rgb;
          vec3 snowFar  = texture2D(uPhotoSnow, wp.xz * 0.0048 + vec2(-0.41, 0.17)).rgb;
          vec3 snowTex  = snowNear * 0.46 + snowMid * 0.34 + snowFar * 0.20;
          // Normalize photogrammetry contrast so baked shadows in the texture become soft blue snow ripples, never dark grey mud
          float snowDetail = clamp(dot(snowTex, vec3(0.3333)), 0.0, 1.2);
          float snowMod = mix(0.86, 1.08, smoothstep(0.24, 0.86, snowDetail));

          vec3 pureSnow    = vec3(0.97, 0.99, 1.03);
          vec3 glacialBlue = vec3(0.68, 0.82, 0.96);
          vec3 deepIce     = vec3(0.52, 0.71, 0.90);

          float crestMix = smoothstep(0.18, 0.82, driftMid * 0.58 + driftMacro * 0.24 + sastrugiBand * 0.18);
          vec3 snowCol = mix(glacialBlue, pureSnow, crestMix) * snowMod;

          // Exposed wind-scoured blue glacier ice patches on windward upper ridges
          float icePatch = smoothstep(0.62, 0.88, driftMacro) * smoothstep(0.14, 0.38, slope);
          snowCol = mix(snowCol, deepIce * snowMod, icePatch * 0.45);

          // Compacted 5-lane AT-AT walker march trails across Echo Valley & Echo Base Hangar 7 snow apron
          float walkerLane = (
            exp(-pow((wp.x + 280.0) / 14.0, 2.0)) +
            exp(-pow((wp.x + 150.0) / 14.0, 2.0)) +
            exp(-pow((wp.x - 20.0) / 14.0, 2.0)) +
            exp(-pow((wp.x - 195.0) / 14.0, 2.0)) +
            exp(-pow((wp.x - 295.0) / 14.0, 2.0))
          ) * smoothstep(-440.0, -340.0, wp.z) * (1.0 - smoothstep(540.0, 760.0, wp.z));
          float apronWear = exp(-pow(wp.x / 46.0, 2.0)) * smoothstep(-825.0, -780.0, wp.z) * (1.0 - smoothstep(-690.0, -610.0, wp.z));
          float trackMask = clamp(walkerLane * 0.55 + apronWear * 0.45, 0.0, 0.65) * (1.0 - smoothstep(0.08, 0.22, slope));
          snowCol = mix(snowCol, vec3(0.60, 0.74, 0.89) * snowMod, trackMask);

          // Pale frost-rimed stratified alpine limestone/granite cliffs ONLY on steep crags (>52 deg, slope > 0.38)
          vec3 aw = abs(vSaWorldNorm);
          vec2 cliffUv = (aw.x > aw.z) ? wp.zy : wp.xy;
          vec3 rockRaw = mix(
            texture2D(uPhotoRock, cliffUv * 0.042).rgb,
            texture2D(uPhotoRock, (hRot * cliffUv) * 0.011).rgb,
            0.38
          );
          float rockLum = dot(rockRaw, vec3(0.3333));
          float strata = saFbm2(vec2((wp.x + wp.z) * 0.036, wp.y * 0.085));
          float fineStrata = sin(wp.y * 0.45 + strata * 5.5) * 0.5 + 0.5;
          vec3 paleAlpineSlate = mix(vec3(0.32, 0.41, 0.53), vec3(0.64, 0.75, 0.87), smoothstep(0.18, 0.82, rockLum * 0.7 + fineStrata * 0.3));
          // Heavy horizontal snow ledges & windblown rime frost clinging to cliff faces
          float cliffSnowLedges = smoothstep(0.38, 0.74, strata * 0.65 + fineStrata * 0.35) * (1.0 - smoothstep(0.45, 0.88, slope) * 0.45);
          vec3 rockCol = mix(paleAlpineSlate, snowCol * 0.96, clamp(0.28 + cliffSnowLedges * 0.64, 0.0, 0.90));

          float rockMask = smoothstep(0.38, 0.72, slope + (strata - 0.50) * 0.14) * smoothstep(26.0, 68.0, wp.y + driftMacro * 16.0);
          diffuseColor.rgb = mix(snowCol, rockCol, rockMask);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          vec3 wp = vSaWorldPos;
          float slopeR = clamp(1.0 - vSaWorldNorm.y, 0.0, 1.0);
          // View-dependent sparkling diamond-dust micro-ice crystals across sunlit snowdrifts
          vec3 viewDirW = normalize(cameraPosition - wp);
          float glintA = saNoise2(wp.xz * 14.5 + viewDirW.xz * 2.4);
          float glintB = saNoise2(wp.xz * 29.0 - viewDirW.zx * 3.1);
          float crystalSparkle = smoothstep(0.84, 0.992, glintA * 0.55 + glintB * 0.45);
          float baseR = mix(0.52, 0.76, smoothstep(0.34, 0.72, slopeR));
          roughnessFactor = clamp(baseR - crystalSparkle * 0.42, 0.10, 0.86);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // Physical multiple-scattering polar sky-blue subsurface snow glow so shadowed snow slopes never turn muddy grey!
          float slopeE = clamp(1.0 - vSaWorldNorm.y, 0.0, 1.0);
          float snowCover = 1.0 - smoothstep(0.40, 0.74, slopeE) * 0.65;
          totalEmissiveRadiance += vec3(0.036, 0.086, 0.165) * snowCover * (0.58 + 0.42 * max(vSaWorldNorm.y, 0.0));
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 wp = vSaWorldPos;
          float slope = clamp(1.0 - vSaWorldNorm.y, 0.0, 1.0);
          float driftA = saFbm2(wp.xz * 0.018);
          // Asymmetric wind-carved sastrugi snow wave crests + fine snow grain normal relief
          float sPh = wp.x * 0.24 + wp.z * 0.12 + driftA * 5.4;
          float sastrugi = (sin(sPh) + 0.28 * sin(sPh * 2.0 + 0.6)) * 0.052;
          float snowH = (saFbm2(wp.xz * 0.075 + vec2(driftA * 2.2, -driftA * 1.8)) - 0.5) * 0.19
                      + sastrugi
                      + (saNoise2(wp.xz * 1.15) - 0.5) * 0.030;
          float rockH = (saFbm2(vec2((wp.x - wp.z) * 0.095, wp.y * 0.13)) - 0.5) * 0.38;
          float hRel = mix(snowH, rockH, smoothstep(0.38, 0.70, slope));
          vec3 surfPos = -vViewPosition;
          vec3 vSigmaX = dFdx(surfPos);
          vec3 vSigmaY = dFdy(surfPos);
          vec3 R1 = cross(vSigmaY, normal);
          vec3 R2 = cross(normal, vSigmaX);
          float fDet = dot(vSigmaX, R1);
          float dHx = clamp(dFdx(hRel), -0.30, 0.30);
          float dHy = clamp(dFdy(hRel), -0.30, 0.30);
          vec3 vGrad = sign(fDet) * (dHx * R1 + dHy * R2);
          normal = normalize(abs(fDet) * normal - vGrad);
        }`,
      );
  };
  return mat;
}

/**
 * Builds curved ringed coconut palm trunk & 9-frond arching 3D pinnate palm crown geometries
 * merged into two single BufferGeometries for 2-draw-call InstancedMesh rendering on Scarif.
 */
function buildRealisticPalmGeometries(): { trunkGeo: THREE.BufferGeometry; crownGeo: THREE.BufferGeometry } {
  // 1. Gracefully curved, tapering coconut palm trunk (height 12.2 m, sweeping lean +X)
  const trunkSegs = 8;
  const trunkGeo = new THREE.CylinderGeometry(0.26, 0.62, 12.2, 7, trunkSegs);
  trunkGeo.translate(0, 6.1, 0);
  const tp = trunkGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i);
    const t = clamp(y / 12.2, 0, 1);
    const curveX = t * t * 1.45;
    const ring = 1 + Math.sin(y * 5.5) * 0.05;
    tp.setX(i, tp.getX(i) * ring + curveX);
    tp.setZ(i, tp.getZ(i) * ring);
  }
  trunkGeo.computeVertexNormals();

  // 2. 9 Arching 3D V-folded Pinnate Palm Fronds radiating from top of curved trunk (1.45, 12.1, 0)
  const frondCount = 9;
  const segsAlong = 7;
  const posList: number[] = [];
  const idxList: number[] = [];
  let vBase = 0;

  for (let f = 0; f < frondCount; f++) {
    const tier = f < 5 ? 0 : 1;
    const azim = (f / (tier === 0 ? 5 : 4)) * Math.PI * 2 + tier * 0.42;
    const len = tier === 0 ? 5.6 : 4.4;
    const rise = tier === 0 ? 0.34 : 0.68;
    const droop = tier === 0 ? 2.45 : 1.55;
    const cosA = Math.cos(azim);
    const sinA = Math.sin(azim);
    const px = -sinA;
    const pz = cosA;

    for (let s = 0; s <= segsAlong; s++) {
      const u = s / segsAlong;
      const r = u * len;
      const y = 12.1 + u * len * rise - u * u * droop;
      const cx = 1.45 + cosA * r;
      const cz = sinA * r;
      // Tapered pinnate frond width (widest in middle, pointed tip) with V-fold droop
      const halfW = Math.sin(Math.pow(u, 0.65) * Math.PI) * (tier === 0 ? 0.92 : 0.74) + 0.04;
      const vDrop = halfW * 0.34;

      // Left leaflet edge, center rachis spine, right leaflet edge
      posList.push(cx - px * halfW, y - vDrop, cz - pz * halfW);
      posList.push(cx, y + 0.05, cz);
      posList.push(cx + px * halfW, y - vDrop, cz + pz * halfW);
    }

    for (let s = 0; s < segsAlong; s++) {
      const r0 = vBase + s * 3;
      const r1 = r0 + 3;
      idxList.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
      idxList.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
    }
    vBase += (segsAlong + 1) * 3;
  }

  const crownGeo = new THREE.BufferGeometry();
  crownGeo.setAttribute('position', new THREE.Float32BufferAttribute(posList, 3));
  crownGeo.setIndex(idxList);
  crownGeo.computeVertexNormals();
  return { trunkGeo, crownGeo };
}

/**
 * Merges all static child Meshes inside a procedural Group by Material reference,
 * collapsing dozens of sub-part draw calls (e.g. 54-part Tibanna gas platforms) into 1 draw call per material.
 */
function mergeStaticGroupByMaterial(root: THREE.Group, exclude?: Set<THREE.Object3D>): void {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const buckets = new Map<
    THREE.Material,
    { geos: THREE.BufferGeometry[]; castShadow: boolean; receiveShadow: boolean }
  >();
  const meshesToRemove: THREE.Mesh[] = [];

  const isExcluded = (obj: THREE.Object3D): boolean => {
    if (!exclude || exclude.size === 0) return false;
    let cur: THREE.Object3D | null = obj;
    while (cur && cur !== root) {
      if (exclude.has(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    if (isExcluded(obj)) return;
    const m = obj as THREE.Mesh;
    if (Array.isArray(m.material) || !m.material || !m.geometry) return;
    const relMat = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
    const srcGeo = m.geometry;
    const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
    g.applyMatrix4(relMat);
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') {
        g.deleteAttribute(k);
      }
    }
    if (!g.attributes.uv) {
      const cnt = g.attributes.position.count;
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(cnt * 2), 2));
    }
    let b = buckets.get(m.material);
    if (!b) {
      b = { geos: [], castShadow: false, receiveShadow: false };
      buckets.set(m.material, b);
    }
    b.geos.push(g);
    if (m.castShadow) b.castShadow = true;
    if (m.receiveShadow) b.receiveShadow = true;
    meshesToRemove.push(m);
  });

  if (buckets.size === 0) return;

  for (const m of meshesToRemove) {
    m.parent?.remove(m);
  }
  const hasAnyRenderable = (o: THREE.Object3D): boolean => {
    if ((o as THREE.Mesh).isMesh || (o as THREE.Sprite).isSprite || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) {
      return true;
    }
    for (const c of o.children) {
      if (hasAnyRenderable(c)) return true;
    }
    return false;
  };
  for (let i = root.children.length - 1; i >= 0; i--) {
    if (!hasAnyRenderable(root.children[i]) && (!exclude || !exclude.has(root.children[i]))) {
      root.remove(root.children[i]);
    }
  }

  for (const [mat, b] of buckets.entries()) {
    const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
    if (b.geos.length > 1) {
      for (const g of b.geos) g.dispose();
    }
    if (!merged) continue;
    const mergedMesh = new THREE.Mesh(merged, mat);
    mergedMesh.castShadow = b.castShadow;
    mergedMesh.receiveShadow = b.receiveShadow;
    root.add(mergedMesh);
  }
}

// ============================================================================
// Internal Combat Entities (AI Fighters, Objectives, Visual Bolts, Colliders)
// ============================================================================

const FIGHTER_POOL_SIZE = 36;
const PLANETARY_ACTIVE_FIGHTERS = 28;
const ALL_MAP_IDS: readonly AssaultMapId[] = ['coruscant', 'hoth', 'scarif', 'kamino', 'death_star', 'cloud_city', 'geonosis', 'lucrehulk_dock', 'endor_executor'];

interface AssaultObjective extends SpaceTarget {
  id: string;
  faction: AssaultFaction; // faction that OWNS this objective
  era?: AssaultEra;
  ticketValue?: number;
  hp: number;
  maxHp: number;
  group: THREE.Group;
  coreMeshes: THREE.Mesh[];
  glowMats: THREE.MeshBasicMaterial[];
  smokeAcc: number;
  hitByPlayerT?: number;
  destroyedByPlayer?: boolean;
  onDestroyExtra?: () => void;
}

interface AssaultCollider {
  pos: THREE.Vector3;
  radius: number;
  halfY?: number;
  kind: 'sphere' | 'cylinder' | 'box';
  hx?: number;
  hy?: number;
  hz?: number;
  yaw?: number;
  era?: AssaultEra;
  aliveCheck?: () => boolean;
  lockNegY?: boolean;
  lockPosY?: boolean;
  lockNegZ?: boolean;
  lockPosZ?: boolean;
}

type FighterAIState = 'engage' | 'attack_run' | 'break_off' | 'evade' | 'reposition' | 'formation';

/** Squadron sizes in roster order: every active-slot count (6 / 10 / 14 / 18 per side) ends on a whole 3-4 ship squadron. */
const SQUADRON_SIZES = [3, 3, 4, 4, 4];
/** Wingmen break formation once a hostile comes this close. */
const FORMATION_BREAK_RANGE = 430;
/** Wingmen further than this from their leader fight on their own instead of chasing the formation. */
const FORMATION_MAX_LEASH = 900;
/** Seconds the arrival wingmen stay on the player's wing after the first hyperspace exit. */
const ESCORT_HOLD_SEC = 6.5;

interface AssaultAIFighter extends SpaceTarget {
  faction: AssaultFaction;
  variant: ShipVariant;
  role: 'fighter' | 'bomber';
  slotActive: boolean;
  group: THREE.Group;
  built: BuiltShipMesh;
  beacon: THREE.Sprite;
  beaconMat: THREE.SpriteMaterial;
  streak: FighterStreak;
  quat: THREE.Quaternion;
  speed: number;
  baseSpeed: number;
  turnRate: number;
  bank: number;
  hp: number;
  maxHp: number;
  respawnT: number;
  fireCD: number;
  tailFireCD?: number;
  chasingPlayer?: boolean;
  burstLeft: number;
  targetFighterIdx: number;
  targetObjIdx: number;
  retargetT: number;
  flybyCD: number;
  weavePhase: number;
  hitByPlayerT: number;
  aiState: FighterAIState;
  stateT: number;
  maneuverDir: THREE.Vector3;
  waypoint: THREE.Vector3;
  signedYawAccum: number;
  evadeCD: number;
  rollBias: number;
  lastHitPoint?: THREE.Vector3;
  lastOverkill?: boolean;
  isUniqueHero?: boolean;
  delta7Color?: Delta7Color;
  geonosisOrigDelta7?: {
    color: Delta7Color;
    name: string;
    built: BuiltShipMesh;
    maxHp: number;
    baseSpeed: number;
    turnRate: number;
    radius: number;
  };
  /** Squadron membership: slot 0 is the appointed leader (the lowest living slot takes over when it dies). */
  squadId: number;
  squadSlot: number;
  /** Seconds before this wingman may rejoin formation after breaking off to fight. */
  formCD: number;
  /** Player wing position (0..2) held during the first hyperspace arrival, or -1. */
  escortSlot: number;
  escortT: number;
  escortTargetPos?: THREE.Vector3;
  escortSmoothedFwd?: THREE.Vector3;
  escortRoll?: number;
  baseSpec?: {
    variant: ShipVariant;
    name: string;
    role: 'fighter' | 'bomber';
    built: BuiltShipMesh;
    maxHp: number;
    baseSpeed: number;
    turnRate: number;
    radius: number;
  };
}

interface AssaultVisualBolt {
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  width: number;
  length: number;
  faction: AssaultFaction;
  fromCapital: boolean;
  damage: number;
  life: number;
  active: boolean;
  color: number;
}

interface AtAtHeadSkin {
  mesh: THREE.Mesh;
  posAttr: THREE.BufferAttribute;
  indices: Uint32Array;
  restPos: Float32Array; // 3 floats per head vertex
  weights: Float32Array; // 0..1 smooth neck-bellows weight
  pivotY: number;
  pivotZ: number;
  lastYaw: number;
  lastPitch: number;
}

type WalkerFallMode = 'explode' | 'kneel' | 'topple';
const WALKER_FALL_MODES: WalkerFallMode[] = ['explode', 'kneel', 'topple'];

/** Rest-pose leg vertices of a FotG AT-AT mesh, so the knees can buckle and the tow cable can cinch the legs together. */
interface AtAtLegSkin {
  indices: Uint32Array;
  restPos: Float32Array; // 3 floats per leg vertex
  legZ: Float32Array; // mesh-space Z of the leg each vertex belongs to
}

/** State shared by the Hoth AT-ATs and Scarif AT-ACTs for destruction animations and tow-cable takedowns. */
interface WalkerRig {
  group: THREE.Group;
  gpuRig?: AtAtRigController | null;
  headSkin: AtAtHeadSkin | null;
  headPivot?: THREE.Group | null;
  legs?: { hip: THREE.Group; knee: THREE.Group; phase: number }[];
  headYaw: number;
  headPitch: number;
  alive: boolean;
  fallT: number;
  fallDir: number;
  fallMode: WalkerFallMode;
  fallStage: number;
  legSkin: AtAtLegSkin | null;
  /** 0 = free, rising to 1 as the tow cable wraps the legs (slows the stride, adds a wobble). */
  towK: number;
  /** Tripped by the tow cable: the fall ends in the finisher explosion. */
  towed: boolean;
  objRef: AssaultObjective;
}

type TowStage = 'harpoon' | 'wrap' | 'cinch' | 'fall' | 'done';

interface TowRun {
  ship: Ship;
  w: WalkerRig;
  /** Live ground position of the walker (shared reference, follows the stride). */
  base: THREE.Vector3;
  yaw: number;
  stage: TowStage;
  t: number;
  angle: number;
  dir: 1 | -1;
  entryR: number;
  entryY: number;
  entryRate: number;
  /** World angle of the leg corner the harpoon bites into. */
  anchorAngle: number;
  /** Angle from the anchor to the speeder (along the orbit direction) at the moment the harpoon bit. */
  lead: number;
  /** Radians flown around the walker since the harpoon bit. */
  wrap: number;
  /** True once the pilot has the stick back (the cinch and fall still play out). */
  released: boolean;
  lapShown: number;
  flown: number;
  muzzle: THREE.Vector3;
  cable: THREE.Mesh;
  harpoon: THREE.Group;
}

const TOW_RANGE = 130;
const TOW_LAPS = 3;
const TOW_HARPOON_SEC = 0.55;
const TOW_ORBIT_R = 46;
const TOW_ORBIT_RATE = 2.3;
/** Angle between the speeder's bearing and the point where its taut cable leaves the leg loop. */
const TOW_TANGENT_LAG = 1.15;
const TOW_CABLE_PTS = 110;
const TOW_CABLE_SIDES = 5;
/** Mesh-space leg geometry of atat.glb: hip pivot height, hip-to-ankle length and foot plate height. */
const ATAT_HIP_Y = -9;
const ATAT_LEG_LEN = 20;

/** Enemy homing missile chasing a human pilot. 'discord' is the Tri-Fighter buzz-droid warhead with a blue trail. */
interface HostileMissile {
  kind: 'homing' | 'discord';
  target: Ship;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  life: number;
  locked: boolean;
  evade: number;
  turnRate: number;
  lastFwd: THREE.Vector3;
  smokeAcc: number;
  group: THREE.Group;
}

const MISSILE_INTERVAL_MIN = 95;
const MISSILE_INTERVAL_SPAN = 35;
const MISSILE_HIT_DAMAGE = 55;

interface AtAtWalker extends WalkerRig {
  group: THREE.Group;
  headPivot: THREE.Group | null;
  headSkin: AtAtHeadSkin | null;
  legs: { hip: THREE.Group; knee: THREE.Group; phase: number }[];
  isFotg: boolean;
  muzzleZOffset: number;
  chinFlashes: THREE.Sprite[];
  chinFlashT: number;
  pos: THREE.Vector3;
  homeZ: number;
  baseYaw: number;
  headYaw: number;
  headPitch: number;
  preferredObjIds: string[];
  walkPhase: number;
  fireCD: number;
  alive: boolean;
  fallT: number;
  fallDir: number;
  objRef: AssaultObjective;
}

interface AtStWalker {
  mapId: 'hoth' | 'scarif';
  group: THREE.Group;
  rig?: AtStRigController | null;
  headNode: THREE.Object3D | null;
  legL: THREE.Object3D | null;
  legR: THREE.Object3D | null;
  chinMuzzles: THREE.Object3D[];
  chinFlashes: THREE.Sprite[];
  chinFlashT: number;
  pos: THREE.Vector3;
  homeX: number;
  homeZ: number;
  baseYaw: number;
  headYaw: number;
  headPitch: number;
  walkPhase: number;
  fireCD: number;
  alive: boolean;
  fallT: number;
  fallDir: number;
  objRef: AssaultObjective;
}

interface KaminoStrikeTarget {
  pos: THREE.Vector3;
  kind: 'base' | 'capital';
  era?: AssaultEra;
  label: string;
}

interface TibannaPlatformState {
  group: THREE.Group;
  basePos: THREE.Vector3;
  baseYaw: number;
  intactGroup: THREE.Group;
  wreckGroup: THREE.Group;
  repulsorGlowMat: THREE.MeshBasicMaterial;
  baseGlowHex: number;
  smokeOrigin: THREE.Vector3;
  smokeAcc: number;
  destroyed: boolean;
}

interface BespinCloudVeil {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseOp: number;
  driftSpd: number;
  phase: number;
}

interface BespinCloudCar {
  group: THREE.Group;
  centerX: number;
  centerZ: number;
  baseY: number;
  rx: number;
  rz: number;
  omega: number;
  phase: number;
}

// ============================================================================
// Starship Assault Game Mode
// ============================================================================

/** Animated Republic AT-TE walker marching across the Geonosis desert (Episode II). */
interface GeonosisAtte {
  name: string;
  group: THREE.Group;
  bodyPivot: THREE.Group;
  rig: AtTeRigController | null;
  turretYaw: number;
  turretPitch: number;
  model: THREE.Object3D | null;
  mixer: THREE.AnimationMixer | null;
  action: THREE.AnimationAction | null;
  fallback: THREE.Group | null;
  fallbackLegs: THREE.Object3D[];
  pos: THREE.Vector3;
  homeX: number;
  homeZ: number;
  haltZ: number;
  speed: number;
  walkPhase: number;
  alive: boolean;
  deathT: number;
  fireCD: number;
  flash: THREE.Sprite;
  flashMat: THREE.SpriteMaterial;
  flashT: number;
  colliderPos: THREE.Vector3;
  objRef: AssaultObjective;
  mixerAcc: number;
  smokeAcc: number;
}

/** Spherical CIS Lucrehulk core ship landed on (or lifting off from) the Geonosis desert floor. */
interface GeonosisCoreShip {
  name: string;
  group: THREE.Group;
  hull: THREE.Group;
  R: number;
  baseX: number;
  baseZ: number;
  groundY: number;
  restY: number;
  lifting: boolean;
  liftStarted: boolean;
  liftoffDelay: number;
  defaultLiftoffDelay: number;
  liftProgress: number;
  liftPhase: number;
  crashStartY: number;
  crashDuration: number;
  impactTriggered: boolean;
  colliderPos: THREE.Vector3;
  reactor: AssaultObjective;
  turrets: { obj: AssaultObjective; mesh: THREE.Group; fireCD: number }[];
  repulsorMat: THREE.MeshBasicMaterial | null;
  dustRingMesh: THREE.Mesh;
  dustRingMat: THREE.MeshBasicMaterial;
  wreckT: number;
  smokeAcc: number;
  dustAcc: number;
}

/** CIS armored ground unit (AAT Hover Tank, Homing Spider, Dwarf Spider, Hailfire Droid, or Vulture Walker) on Geonosis. */
interface GeonosisCisUnit {
  kind: 'aat' | 'homing_spider' | 'dwarf_spider' | 'hailfire' | 'vulture_walker';
  name: string;
  group: THREE.Group;
  bodyPivot: THREE.Group;
  aatRig?: AatRigController | null;
  spiderRig?: SpiderDroidRigController | null;
  hailfireRig?: HailfireRigController | null;
  aimYaw: number;
  aimPitch: number;
  legs: THREE.Object3D[];
  pos: THREE.Vector3;
  homeX: number;
  homeZ: number;
  haltZ: number;
  speed: number;
  phase: number;
  alive: boolean;
  deathT: number;
  fireCD: number;
  muzzleLocal: THREE.Vector3;
  flash: THREE.Sprite;
  flashT: number;
  colliderPos: THREE.Vector3;
  objRef: AssaultObjective;
  smokeAcc: number;
  beamGroup?: THREE.Group | null;
  beamTimer: number;
  beamDur: number;
  beamMode: 'ground' | 'aa';
  beamTargetStart: THREE.Vector3;
  beamTargetEnd: THREE.Vector3;
  beamSparkAcc: number;
  salvoLeft: number;
  salvoCD: number;
}

interface GeonosisInfantrySlot {
  homeX: number;
  homeZ: number;
  x: number;
  z: number;
  speed: number;
  phase: number;
  yaw: number;
  scale: number;
  isB2: boolean;
}

interface GeonosisCloneSlot {
  homeX: number;
  homeZ: number;
  x: number;
  z: number;
  speed: number;
  phase: number;
  yaw: number;
  scale: number;
}

interface GeonosisArcRocket {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  smokeAcc: number;
}

export class StarshipAssaultMode {
  readonly group = new THREE.Group();
  active = false;
  era: AssaultEra = 'gcw';
  mapId: AssaultMapId = 'coruscant';
  playerFaction: AssaultFaction = 'alliance';
  playerVariant: ShipVariant = 'starfighter';
  splitscreenMode: AssaultSplitscreenMode = 'off';
  p2Faction: AssaultFaction = 'alliance';
  p2Variant: ShipVariant = 'awing';
  p2Ship: Ship | null = null;
  waterSprayIntensity = 0;

  onMatchEnd?: (status: AssaultStatus) => void;

  targets: SpaceTarget[] = [];

  private allianceTickets = STARTING_TICKETS;
  private empireTickets = STARTING_TICKETS;
  private playerKills = 0;
  private playerDeaths = 0;
  private playerObjectivesDestroyed = 0;
  private playerDamageDealt = 0;
  private playerShipStats = new Map<ShipVariant, AssaultPlayerShipReport>();
  private shipClassLosses = new Map<ShipVariant, number>();
  private shipClassPlayerKills = new Map<ShipVariant, number>();
  private respawnTimer = 0;
  public awaitingShipSelect = false;
  private playerDeadHandled = false;
  private winner: AssaultFaction | null = null;
  private elapsed = 0;
  private matchEndFired = false;
  private claimedHeroShips = new Set<ShipVariant>();

  // Map groups (lazily constructed per map)
  private mapGroups: Partial<Record<AssaultMapId, THREE.Group>> = {};
  private mapObjectives: Record<AssaultMapId, AssaultObjective[]> = {
    coruscant: [],
    hoth: [],
    scarif: [],
    kamino: [],
    death_star: [],
    cloud_city: [],
    geonosis: [],
    lucrehulk_dock: [],
    endor_executor: [],
  };
  private mapColliders: Record<AssaultMapId, AssaultCollider[]> = {
    coruscant: [],
    hoth: [],
    scarif: [],
    kamino: [],
    death_star: [],
    cloud_city: [],
    geonosis: [],
    lucrehulk_dock: [],
    endor_executor: [],
  };

  // Coruscant dynamic refs
  private coruscantBroadsideCD = 0;
  private coruscantTurboAudioCD = 0;
  private coruscantSkyboxGroup: THREE.Group | null = null;
  private coruscantGcwGroup: THREE.Group | null = null;
  private coruscantCwGroup: THREE.Group | null = null;
  /** Venator open dorsal hangar bays that launch live Republic fighters (model-local launch points). */
  private venatorLaunchBays: {
    mapId: AssaultMapId;
    era: AssaultEra;
    root: THREE.Object3D;
    points: THREE.Vector3[];
    fieldMat: THREE.MeshBasicMaterial;
  }[] = [];
  private venatorLaunchCD = 4;
  private venatorLaunchCursor = 0;
  /** Live Coruscant broadside anchor points per era (Republic/Rebel line vs Separatist/Imperial line). */
  private coruscantCwLine: { alliance: [number, number, number][]; empire: [number, number, number][] } = { alliance: [], empire: [] };
  private coruscantMegaBattle = false;
  private coruscantHeroFlagships: {
    name: string;
    era: AssaultEra;
    shipGroup: THREE.Group;
    basePos: THREE.Vector3;
    baseYaw: number;
    scale: number;
    shieldObj: AssaultObjective;
    bridgeObj: AssaultObjective;
    bridgeShieldMesh: THREE.Mesh;
    bridgeShieldMat: THREE.MeshBasicMaterial;
    shieldFlashT: number;
    shieldToastMsg: string;
    dying: boolean;
    deathT: number;
    blastAcc: number;
    smokeAcc: number;
    rollDir: number;
  }[] = [];
  private coruscantShieldToastCD = 0;

  // Hoth dynamic refs
  private hothSkyDome: THREE.Mesh | null = null;
  private hothWalkers: AtAtWalker[] = [];
  private hothAtSts: AtStWalker[] = [];
  private hothAtStGroup: THREE.Group | null = null;
  private hothGcwFleetGroup: THREE.Group | null = null;
  /** Ambient patrolling Gozanti Light Cruisers & Sentinel-Class Landing Craft across GCW battles. */
  private patrolCruisers: {
    mapId: AssaultMapId;
    era: AssaultEra;
    group: THREE.Group;
    cx: number;
    cy: number;
    cz: number;
    rx: number;
    rz: number;
    speed: number;
    phase: number;
  }[] = [];
  /** Looming Executor-Class Super Star Destroyer battleline fire anchors (Hoth & Bespin). */
  private executorAnchors: { mapId: AssaultMapId; era: AssaultEra; pos: THREE.Vector3; targetDir: THREE.Vector3 }[] = [];
  private executorBroadsideCD = 0;
  private hothSnowLines: THREE.LineSegments | null = null;
  private hothSnowGeo: THREE.BufferGeometry | null = null;
  private hothSnowOffsets: Float32Array | null = null;
  private hothIonBeam: THREE.Mesh | null = null;
  private hothIonBeamMat: THREE.MeshBasicMaterial | null = null;
  private hothIonBeamCore: THREE.Mesh | null = null;
  private hothIonBeamCoreMat: THREE.MeshBasicMaterial | null = null;
  private hothIonChargeHalo: THREE.Sprite | null = null;
  private hothIonChargeMat: THREE.SpriteMaterial | null = null;
  private hothIonTimer = 2.5;
  private hothIonObj: AssaultObjective | null = null;

  // Death Star dynamic refs
  private deathStarSkyboxGroup: THREE.Group | null = null;
  private deathStarTurrets: THREE.Vector3[] = [];
  private deathStarTurretCD = 0;
  private deathStarBroadsideCD = 0;
  private deathStarTurboAudioCD = 0;
  private deathStarExhaustBeam: THREE.Mesh | null = null;
  private deathStarExhaustBeamMat: THREE.MeshBasicMaterial | null = null;
  private deathStarExhaustObj: AssaultObjective | null = null;
  private deathStarExhaustToastCD = 0;
  private deathStarVaderTriggered = false;
  private deathStarVaderPursuitT = 0;
  private deathStarVaderIndices: number[] = [];
  private deathStarChainActive = false;
  private deathStarChainT = 0;
  private deathStarChainBlastAcc = 0;
  private deathStarChainPlumeAcc = 0;
  private deathStarChainTicketAcc = 0;
  private deathStarChainPlumeMesh: THREE.Mesh | null = null;
  private deathStarChainPlumeMat: THREE.MeshBasicMaterial | null = null;
  private deathStarChainCoreMesh: THREE.Mesh | null = null;
  private deathStarChainCoreMat: THREE.MeshBasicMaterial | null = null;

  // Scarif dynamic refs (orbital Shield Gate breach -> seamless ground-to-orbit dual theater!)
  private scarifRadarDish: THREE.Object3D | null = null;
  private scarifShieldGateRing: THREE.Mesh | null = null;
  private scarifShieldGateGroup: THREE.Group | null = null;
  private scarifPlanetaryShieldMesh: THREE.Mesh | null = null;
  private scarifPlanetaryShieldUniforms: {
    uTime: { value: number };
    uCameraPos: { value: THREE.Vector3 };
    uImpact: { value: THREE.Vector4 };
  } | null = null;
  public scarifShieldActive = true;
  private scarifShieldHitCD = 0;
  private scarifShieldToastCD = 0;
  private scarifGateWreckSmokeAcc = 0;
  private scarifGateGenObjs: AssaultObjective[] = [];
  private scarifSkyDome: THREE.Mesh | null = null;
  private scarifSkyOpacityUniform: { value: number } | null = null;
  private scarifSpaceStars: THREE.Points | null = null;
  private scarifSpaceStarsOpacityUniform: { value: number } | null = null;
  private scarifClouds: THREE.Group | null = null;
  private scarifBroadsideCD = 0;
  private scarifGroundFireCD = 0;
  private scarifReentryAcc = 0;
  private scarifCloudMistAcc = 0;
  private scarifSpaceZone = 3; // 0 = surface archipelago, 1 = cloud deck, 2 = upper atmosphere, 3 = high orbit
  private scarifOceanUniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uCameraPos: { value: THREE.Vector3 };
  } | null = null;
  private scarifBeaconMats: THREE.MeshBasicMaterial[] = [];
  private scarifAtActs: (WalkerRig & {
    chinFlashes: THREE.Sprite[];
    wakeRings: THREE.Mesh[];
    chinFlashT: number;
    basePos: THREE.Vector3;
    baseYaw: number;
    headYaw: number;
    headPitch: number;
    walkPhase: number;
  })[] = [];
  private scarifAtActGroup: THREE.Group | null = null;
  private scarifAtSts: AtStWalker[] = [];
  private scarifAtStGroup: THREE.Group | null = null;

  // Kamino dynamic refs
  private kaminoWaveGeo: THREE.PlaneGeometry | null = null;
  private kaminoWaveMesh: THREE.Mesh | null = null;
  private kaminoWaveBaseXZ: Float32Array | null = null;
  private kaminoWaveSampleOut = { h: 0, dhdx: 0, dhdz: 0 };
  private kaminoOceanUniforms: {
    uTime: { value: number };
    uLightning: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uFogColor: { value: THREE.Color };
    uCameraPos: { value: THREE.Vector3 };
    uLightningPos: { value: THREE.Vector3 };
  } | null = null;
  private kaminoRainLines: THREE.LineSegments | null = null;
  private kaminoRainMat: THREE.LineBasicMaterial | null = null;
  private kaminoRainGeo: THREE.BufferGeometry | null = null;
  private kaminoRainOffsets: Float32Array | null = null;
  private kaminoRainDrops: THREE.Points | null = null;
  private kaminoRainDropsMat: THREE.PointsMaterial | null = null;
  private kaminoRainDropsGeo: THREE.BufferGeometry | null = null;
  private kaminoRainDropsOffsets: Float32Array | null = null;
  private kaminoBoltCoreInst: THREE.InstancedMesh | null = null;
  private kaminoBoltCoreMat: THREE.MeshBasicMaterial | null = null;
  private kaminoBoltHaloInst: THREE.InstancedMesh | null = null;
  private kaminoBoltHaloMat: THREE.MeshBasicMaterial | null = null;
  private kaminoLightningGlow: THREE.Sprite | null = null;
  private kaminoLightningGlowMat: THREE.SpriteMaterial | null = null;
  private kaminoStrikeImpactGlow: THREE.Sprite | null = null;
  private kaminoStrikeImpactMat: THREE.SpriteMaterial | null = null;
  private kaminoStrikeCoreSprite: THREE.Sprite | null = null;
  private kaminoStrikeCoreMat: THREE.SpriteMaterial | null = null;
  private kaminoLightningLight: THREE.PointLight | null = null;
  private coruscantPlanetBounce: THREE.DirectionalLight | null = null;
  private kaminoStrikeTargets: KaminoStrikeTarget[] = [];
  private kaminoLastHitPos = new THREE.Vector3(0, 120, -215);
  private kaminoLastHitKind: 'base' | 'capital' | 'ocean' = 'base';
  private kaminoStrikeCloudDir = new THREE.Vector3(-0.28, 0.86, -0.42).normalize();
  private kaminoSkyStrikeDirUniform: { value: THREE.Vector3 } | null = null;
  private kaminoRestrikesLeft = 0;
  private kaminoRestrikeTimer = 0;
  private kaminoLightningFlash = 0;
  private kaminoLightningCD = 1.35;
  private kaminoSkyDome: THREE.Mesh | null = null;
  private kaminoSkyTimeUniform: { value: number } | null = null;
  private kaminoCwGroup: THREE.Group | null = null;
  private kaminoGcwGroup: THREE.Group | null = null;

  // Bespin Cloud City dynamic refs
  private cloudCitySkyboxGroup: THREE.Group | null = null;
  private cloudCityPlatforms: TibannaPlatformState[] = [];
  private cloudCityVeils: BespinCloudVeil[] = [];
  private cloudCityCars: BespinCloudCar[] = [];
  private cloudCitySeaUniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uCameraPos: { value: THREE.Vector3 };
    uMobileLite: { value: number };
  } | null = null;
  private cloudCityTowerUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uCameraPos: { value: THREE.Vector3 };
    uMobileLite: { value: number };
  } | null = null;
  private cloudCityPuffRaw: Float32Array | null = null; // 7 floats per puff: x, y, z, rx, ry, towerH, seed
  private cloudCityPuffOrder: number[] = [];
  private cloudCityPuffDepths: Float32Array | null = null;
  private cloudCityPuffCenterAttr: THREE.InstancedBufferAttribute | null = null;
  private cloudCityPuffParamsAttr: THREE.InstancedBufferAttribute | null = null;
  private cloudCityPuffGeo: THREE.InstancedBufferGeometry | null = null;
  private cloudCityPuffCount = 0;
  private cloudCityMobileLiteUniform = { value: 0 };
  private cloudCityGcwGroup: THREE.Group | null = null;
  private cloudCityCwGroup: THREE.Group | null = null;
  private cloudCityFlakCD = 0;
  private coruscantMobileLiteUniform = { value: 0 };
  private coruscantDebrisGroup: THREE.Group | null = null;
  private kaminoWaveTick = 0;
  private lastShadowQuality = false;

  // Geonosis dynamic refs (Episode II red-ochre desert, AT-TE assault & Lucrehulk core ships)
  private geonosisSkyDome: THREE.Mesh | null = null;
  private geonosisAttes: GeonosisAtte[] = [];
  private geonosisCoreShips: GeonosisCoreShip[] = [];
  private geonosisCisUnits: GeonosisCisUnit[] = [];
  private geonosisB1BodyInst: THREE.InstancedMesh | null = null;
  private geonosisB1HeadInst: THREE.InstancedMesh | null = null;
  private geonosisB2BodyInst: THREE.InstancedMesh | null = null;
  private geonosisCloneBodyInst: THREE.InstancedMesh | null = null;
  private geonosisCloneTrimInst: THREE.InstancedMesh | null = null;
  private geonosisCloneHelmetInst: THREE.InstancedMesh | null = null;
  private geonosisInfantry: GeonosisInfantrySlot[] = [];
  private geonosisClones: GeonosisCloneSlot[] = [];
  private geonosisRocketInst: THREE.InstancedMesh | null = null;
  private geonosisRockets: GeonosisArcRocket[] = [];
  private geonosisInfantryFireCD = 0;
  private geonosisInfantryUpdateAcc = 0;
  private geonosisDustSheets: THREE.Mesh[] = [];
  private geonosisSandWalls: { mesh: THREE.Mesh; baseX: number; baseZ: number; speedX: number; phase: number }[] = [];
  private geonosisDustTime = { value: 0 };
  private geonosisDustCam = { value: new THREE.Vector3() };
  private geonosisDustLowAlt = { value: 0 };
  private readonly geonosisHighFogCol = new THREE.Color(0xd27a44);
  private readonly geonosisStormFogCol = new THREE.Color(0xc87442);
  private geonosisSandLines: THREE.LineSegments | null = null;
  private geonosisSandGeo: THREE.BufferGeometry | null = null;
  private geonosisSandOffsets: Float32Array | null = null;
  private geonosisSandMat: THREE.LineBasicMaterial | null = null;
  private geonosisPuffs: THREE.Points | null = null;
  private geonosisPuffGeo: THREE.BufferGeometry | null = null;
  private geonosisPuffData: Float32Array | null = null; // 5 floats per puff: x, z, lift, phase, groundY
  private geonosisPuffMat: THREE.PointsMaterial | null = null;
  private geonosisLowAlt = 0;
  private geonosisChain: { pos: THREE.Vector3; t: number; scale: number }[] = [];
  private geonosisAtteLoad: Promise<void> | null = null;
  private pendingModelAttachments: Promise<unknown>[] = [];

  /** Await all map-specific FotG GLBs and finish attaching any pending lazy models before shader compile. */
  async ensurePendingModelsAttached(): Promise<void> {
    if (!this.active) return;
    await preloadFotgForMap(this.mapId, this.game.isMobileGraphics);
    if (this.pendingModelAttachments.length > 0) {
      const list = this.pendingModelAttachments.splice(0, this.pendingModelAttachments.length);
      await Promise.allSettled(list);
    }
    if (this.geonosisAtteLoad) {
      await this.geonosisAtteLoad.catch(() => {});
    }
  }

  // Orbital Ring-Dock: Lucrehulk dynamic refs
  private lucrehulkDockSkyboxGroup: THREE.Group | null = null;
  private lucrehulkDockGcwGroup: THREE.Group | null = null;
  private lucrehulkDockCwGroup: THREE.Group | null = null;
  private lucrehulkDockBroadsideCD = 0;
  private lucrehulkDockTurboAudioCD = 0;
  private lucrehulkDockBeaconMats: THREE.MeshBasicMaterial[] = [];
  private lucrehulkDockLucrehulkPos: THREE.Vector3[] = [];
  private lucrehulkDockOverwatchPos: THREE.Vector3[] = [];
  private lucrehulkDockTiers: {
    tierIdx: number;
    shipName: string;
    relayObj: AssaultObjective;
    coreObj: AssaultObjective;
    shipGroup: THREE.Group;
    coreObjGroup: THREE.Group;
    basePos: THREE.Vector3;
    baseYaw: number;
    coreBasePos: THREE.Vector3;
    shieldMesh: THREE.Mesh;
    shieldMat: THREE.MeshBasicMaterial;
    shieldFlashT: number;
    dying: boolean;
    deathT: number;
    blastAcc: number;
    smokeAcc: number;
    rollDir: number;
    outDirX: number;
    outDirZ: number;
  }[] = [];
  private lucrehulkShieldToastCD = 0;

  // Battle of Endor: Executor Super Star Destroyer dynamic refs
  private endorSkyboxGroup: THREE.Group | null = null;
  private endorExecutorRoot: THREE.Group | null = null;
  private endorExecutorBasePos = new THREE.Vector3(0, 40, -180);
  private endorExecutorScale = 3.22;
  private endorExecutorDying = false;
  private endorExecutorDeathT = 0;
  private endorExecutorBlastAcc = 0;
  private endorExecutorSmokeAcc = 0;
  private endorShieldDomeObjs: AssaultObjective[] = [];
  private endorShieldDomeCages: THREE.Mesh[] = [];
  private endorShieldDomeCageMats: THREE.MeshBasicMaterial[] = [];
  private endorBridgeObj: AssaultObjective | null = null;
  private endorBridgeShieldMesh: THREE.Mesh | null = null;
  private endorBridgeShieldMat: THREE.MeshBasicMaterial | null = null;
  private endorBridgeShieldFlashT = 0;
  private endorBridgeShieldToastCD = 0;
  private endorBridgeVulnGroup: THREE.Group | null = null;
  private endorBridgeVulnMat: THREE.MeshBasicMaterial | null = null;
  private endorTurretBaseInst: THREE.InstancedMesh | null = null;
  private endorTurretHeadInst: THREE.InstancedMesh | null = null;
  private endorTurretBarrelInst: THREE.InstancedMesh | null = null;
  private endorTurrets: {
    clusterIdx: number;
    localPos: THREE.Vector3;
    yaw: number;
    pitch: number;
    fireCD: number;
    flashT: number;
    flashSprite: THREE.Sprite;
    alive: boolean;
  }[] = [];
  private endorBatteryObjs: AssaultObjective[] = [];
  private endorRebelShipPos: THREE.Vector3[] = [];
  private endorImperialEscortPos: THREE.Vector3[] = [];
  private endorBroadsideCD = 0;
  private endorTurboAudioCD = 0;
  private endorDsBeamGroup: THREE.Group | null = null;
  private endorDsBeamMat: THREE.MeshBasicMaterial | null = null;
  private endorDsChargeSprite: THREE.Sprite | null = null;
  private endorDsBeamState: 'idle' | 'charge' | 'fire' = 'idle';
  private endorDsBeamT = 7.5;
  private endorDsBeamDur = 0;

  // Shared 36-fighter pool & 2-draw-call instanced visual bolt pool
  private fighters: AssaultAIFighter[] = [];
  private fightersBuilt = false;
  private fightersEra: AssaultEra | null = null;
  private fightersMapId: AssaultMapId | null = null;
  private fightersMobileLite = false;
  private boltsBuilt = false;
  private fighterGroup = new THREE.Group();
  private visualBolts: AssaultVisualBolt[] = [];
  private boltGroup = new THREE.Group();
  private boltGeo = new THREE.CylinderGeometry(0.21, 0.21, 1, 6).rotateX(Math.PI / 2);
  private boltCoreGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.94, 5).rotateX(Math.PI / 2);
  private boltOuterMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private boltCoreMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.98,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private boltOuterInst: THREE.InstancedMesh | null = null;
  private boltCoreInst: THREE.InstancedMesh | null = null;

  // Water/snow skim particle timers
  private sprayAcc = 0;
  private snowDustAcc = 0;
  private aiKillCooldown = 0;
  private aiKillOverdue = 0;
  // Preallocated per-frame target-distribution counters for tactical AI (zero GC)
  private readonly aiFighterTargetCounts = new Int16Array(128);
  private readonly aiObjTargetCounts = new Int16Array(128);

  // Saved scene state for clean exit() restoration
  private savedBg: THREE.Color | THREE.Texture | null = null;
  private savedFogState: { color: number; density: number } = { color: 0xbcd3e6, density: 0.00045 };
  private savedSunColor = new THREE.Color(0xfff1dc);
  private savedSunIntensity = 2.8;
  private savedHemiSky = new THREE.Color(0xd6ecff);
  private savedHemiGnd = new THREE.Color(0x7a6a55);
  private savedHemiIntensity = 2.0;
  private savedShadowExtent = 75;
  private savedShadowNear = 1;
  private savedShadowFar = 600;
  private savedShadowBias = -0.0005;
  private savedShadowNormalBias = 0.045;
  private deathStarShadowMode: 'none' | 'death_star' | 'hoth' | 'scarif' | 'coruscant' | 'kamino' | 'cloud_city' | 'geonosis' | 'lucrehulk_dock' | 'endor_executor' = 'none';
  private kaminoCloudLightningUniform: { value: number } | null = null;
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;
  private savedIslandHidden: THREE.Object3D[] = [];
  private ownedFallbackShips: Partial<Record<ShipVariant, Ship>> = {};
  private ownedP2Ships: Partial<Record<ShipVariant, Ship>> = {};
  private p2Kills = 0;
  private p2Deaths = 0;
  private p2RespawnTimer = 0;
  private p2DeadHandled = false;
  private lastBoltKiller: 'p1' | 'p2' = 'p1';
  private splitInputs: { p1: InputLike; p2: InputLike } | null = null;
  private readonly p2PvpTarget: SpaceTarget = {
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    alive: false,
    radius: 5.5,
    name: 'Player 2',
    isCapitalPart: false,
    damage: (n: number) => {
      if (this.p2Ship && this.p2Ship.state === 'flying') this.p2Ship.damage(n);
    },
  };
  private readonly p1PvpTarget: SpaceTarget = {
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    alive: false,
    radius: 5.5,
    name: 'Player 1',
    isCapitalPart: false,
    damage: (n: number) => {
      if (this.game.activeShip && this.game.activeShip.state === 'flying') this.game.activeShip.damage(n);
    },
  };

  private readonly rnd = mulberry32(501212);

  // Starfighter squadrons: squadId -> indices into `fighters`
  private squads: number[][] = [];
  private aiHeroClaims: Record<AssaultFaction, number> = { alliance: 0, empire: 0 };

  // Snowspeeder tow-cable takedowns & walker destruction variety
  private tows: TowRun[] = [];
  private lastWalkerFallMode: WalkerFallMode | null = null;
  private towCableMat: THREE.MeshStandardMaterial | null = null;

  // Incoming enemy homing / buzz-droid discord missiles (index 0 = Player 1, 1 = Player 2)
  private hostileMissiles: HostileMissile[] = [];
  private hostileMissileCD = [75, 85];
  private hostileMissileSearchT = [0, 0];
  private readonly incomingMissileInfo: { pos: THREE.Vector3; urgency: number; kind: 'homing' | 'discord' } = {
    pos: new THREE.Vector3(),
    urgency: 0,
    kind: 'homing',
  };

  constructor(private game: Game) {
    this.group.name = 'starship-assault-mode';
    this.group.visible = false;
    this.group.add(this.fighterGroup, this.boltGroup);
    this.game.scene.add(this.group);

    // Mount Assault's dynamic lights permanently at scene root with intensity=0 so hiding maps or
    // masking during hyperspace tunnel never alters NUM_POINT_LIGHTS / NUM_DIR_LIGHTS or triggers WebGL shader recompiles.
    this.coruscantPlanetBounce = new THREE.DirectionalLight(0x5ea8ff, 0);
    this.coruscantPlanetBounce.position.set(1920, -4800, -3200);
    this.coruscantPlanetBounce.target.position.set(0, 180, 0);
    this.coruscantPlanetBounce.target.userData.isLightTarget = true;
    this.kaminoLightningLight = new THREE.PointLight(0x7ce2ff, 0, 620, 0);
    this.game.scene.add(this.coruscantPlanetBounce, this.coruscantPlanetBounce.target, this.kaminoLightningLight);
  }

  private get extAudio(): ExtendedAudio {
    return this.game.audio as ExtendedAudio;
  }

  private getEraMeta(): AssaultEraMeta {
    return ASSAULT_ERAS.find((e) => e.id === this.era) ?? ASSAULT_ERAS[0];
  }

  private getFactionDisplayName(faction: AssaultFaction): string {
    const meta = this.getEraMeta();
    return faction === 'alliance' ? meta.allianceName : meta.empireName;
  }

  /** Authoritative Kamino storm rain ambience level (0 when inactive, finished, or on another map). */
  getDesiredRainLevel(): number {
    if (!this.active || this.mapId !== 'kamino' || this.winner !== null) return 0;
    if (this.awaitingShipSelect) return 0.55;
    if (this.game.hyperspace?.isInTunnel()) return 0.22;
    return 1.0;
  }

  // ==========================================================================
  // Public Lifecycle: enter() / exit()
  // ==========================================================================

  enter(
    mapId: AssaultMapId,
    faction: AssaultFaction,
    shipVariant: ShipVariant,
    era: AssaultEra = 'gcw',
    splitscreenMode: AssaultSplitscreenMode = 'off',
    p2Variant?: ShipVariant,
  ): void {
    const wasActive = this.active;
    this.era = era;
    this.mapId = mapId;
    this.playerFaction = faction;
    this.playerVariant = shipVariant;
    this.splitscreenMode = splitscreenMode;
    this.clearSplitscreenState();

    if (!this.group.parent) {
      this.game.scene.add(this.group);
    }

    // Trigger battle-specific lazy GLB preload (non-blocking; attaches cleanly as soon as ready)
    void preloadFotgForMap(mapId, this.game.isMobileGraphics);

    // Snapshot scene atmosphere & hide Meridian Isle surface once on entry
    if (!wasActive) {
      this.savedBg = this.game.scene.background instanceof THREE.Color
        ? this.game.scene.background.clone()
        : (this.game.scene.background as THREE.Texture | null);
      this.savedFogState = this.game.getSceneFogState();
      if (this.game.world?.sun) {
        const sun = this.game.world.sun;
        this.savedSunColor.copy(sun.color);
        this.savedSunIntensity = sun.intensity;
        const sc = sun.shadow.camera;
        this.savedShadowExtent = sc.right;
        this.savedShadowNear = sc.near;
        this.savedShadowFar = sc.far;
        this.savedShadowBias = sun.shadow.bias;
        this.savedShadowNormalBias = sun.shadow.normalBias;
      }
      if (this.game.world?.hemi) {
        this.savedHemiSky.copy(this.game.world.hemi.color);
        this.savedHemiGnd.copy(this.game.world.hemi.groundColor);
        this.savedHemiIntensity = this.game.world.hemi.intensity;
      }

      // Hide Meridian Isle world meshes cleanly (NEVER hide ANY scene Light or light target -- zero shader recompiles!)
      this.game.world?.setIslandLightsActive?.(false);
      this.game.space?.zeroHangarLights?.();
      this.savedIslandHidden = [];
      for (const child of this.game.scene.children) {
        if (
          child === this.group ||
          (child as THREE.Light).isLight ||
          child.userData?.isLightTarget ||
          child === this.game.world?.sun ||
          child === this.game.world?.sun?.target ||
          child === this.game.world?.hemi ||
          child === this.game.world?.sky ||
          child === this.game.fx?.points ||
          child === this.game.crashes?.group ||
          child === this.game.debris?.group ||
          child === this.game.hyperspace?.group ||
          (child as THREE.Sprite).isSprite ||
          child === this.game.player?.avatar?.root ||
          child.name === 'order66-mission' ||
          child.name === 'VRCockpitRig'
        ) {
          continue;
        }
        // Keep ships & active bolt meshes managed separately
        const isShip = this.game.ships?.some((s) => s.group === child || s.cockpitRoot === child);
        const isP2Ship = Object.values(this.ownedP2Ships).some((s) => s && (s.group === child || s.cockpitRoot === child));
        const isBolt = this.game.bolts?.list?.some((b) => b.mesh === child);
        if (isShip || isP2Ship || isBolt) continue;
        if (child.visible) {
          child.visible = false;
          this.savedIslandHidden.push(child);
        }
      }

      // Hook scene.onBeforeRender so our map atmosphere is never overwritten by SpaceSector.updateEnvironment
      this.savedSceneBeforeRender = this.game.scene.onBeforeRender;
      const prevHook = this.savedSceneBeforeRender;
      const sceneRef = this.game.scene;
      sceneRef.onBeforeRender = (...args: Parameters<THREE.Scene['onBeforeRender']>) => {
        if (prevHook) prevHook.apply(sceneRef, args);
        if (this.active) this.applyMapAtmosphere(args[2] as THREE.Camera | undefined);
      };
    }

    // Exit Order 66 if it happened to be active
    if (this.game.order66?.active) {
      this.game.order66.exit();
    }

    this.active = true;
    this.group.visible = true;
    this.waterSprayIntensity = 0;

    // Reset match state
    this.allianceTickets = STARTING_TICKETS;
    this.empireTickets = STARTING_TICKETS;
    this.playerKills = 0;
    this.playerDeaths = 0;
    this.playerObjectivesDestroyed = 0;
    this.playerDamageDealt = 0;
    this.playerShipStats.clear();
    this.shipClassLosses.clear();
    this.shipClassPlayerKills.clear();
    this.respawnTimer = 0;
    this.awaitingShipSelect = false;
    this.playerDeadHandled = false;
    this.winner = null;
    this.elapsed = 0;
    this.matchEndFired = false;
    this.aiKillCooldown = 6.5 + Math.random() * 2.5;
    this.aiKillOverdue = 0;
    this.claimedHeroShips.clear();
    this.aiHeroClaims.alliance = 0;
    this.aiHeroClaims.empire = 0;
    this.clearTows();
    this.clearHostileMissiles();
    this.hostileMissileCD[0] = 60 + Math.random() * 30;
    this.hostileMissileCD[1] = 75 + Math.random() * 30;

    // Ensure requested map is lazily built & hide all other map groups
    this.ensureMapBuilt(mapId);
    for (const id of ALL_MAP_IDS) {
      const mg = this.mapGroups[id];
      if (mg) mg.visible = id === mapId;
    }

    // Toggle era-specific capital fleet visibility on Coruscant & Kamino
    if (this.coruscantGcwGroup) {
      this.coruscantGcwGroup.visible = this.era === 'gcw';
    }
    if (this.coruscantCwGroup) {
      this.coruscantCwGroup.visible = this.era === 'clone_wars';
    }
    if (this.kaminoGcwGroup) {
      this.kaminoGcwGroup.visible = this.era === 'gcw';
    }
    if (this.kaminoCwGroup) {
      this.kaminoCwGroup.visible = this.era === 'clone_wars';
    }
    if (this.hothAtStGroup) {
      this.hothAtStGroup.visible = this.era === 'gcw';
    }
    if (this.hothGcwFleetGroup) {
      this.hothGcwFleetGroup.visible = this.era === 'gcw';
    }
    if (this.scarifAtStGroup) {
      this.scarifAtStGroup.visible = this.era === 'gcw';
    }
    if (this.scarifAtActGroup) {
      this.scarifAtActGroup.visible = this.era === 'gcw';
    }
    if (this.cloudCityGcwGroup) {
      this.cloudCityGcwGroup.visible = this.era === 'gcw';
    }
    if (this.cloudCityCwGroup) {
      this.cloudCityCwGroup.visible = this.era === 'clone_wars';
    }
    if (this.lucrehulkDockGcwGroup) {
      this.lucrehulkDockGcwGroup.visible = this.era === 'gcw';
    }
    if (this.lucrehulkDockCwGroup) {
      this.lucrehulkDockCwGroup.visible = this.era === 'clone_wars';
    }

    // Activate studio PMREM IBL reflection environment tuned for this map
    this.game.cinematic?.setEnvPreset(mapId);

    // Reset map objectives & dynamic setpieces for a fresh match
    this.resetMapState(mapId);

    // Build / rebuild era-locked 36 AI fighter pool & bolt pool
    if (!this.boltsBuilt) {
      this.buildVisualBoltPool();
      this.boltsBuilt = true;
    }
    if (
      !this.fightersBuilt ||
      this.fightersEra !== this.era ||
      this.fightersMapId !== this.mapId ||
      this.fightersMobileLite !== this.game.isMobileGraphics
    ) {
      this.buildFighterPool();
      this.fightersBuilt = true;
      this.fightersEra = this.era;
      this.fightersMapId = this.mapId;
      this.fightersMobileLite = this.game.isMobileGraphics;
    }
    this.resetVisualBolts();
    this.spawnAllFighters();

    // Wire physics overrides
    this.game.phys.suppressIsland = true;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = (x, z) => this.floorAt(x, z);

    // Suppress island enemies & orbital space sector while in assault
    if (this.game.space) {
      this.game.space.group.visible = false;
    }
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = false;
    }
    for (const c of this.game.cars) c.group.visible = false;
    for (const hv of this.game.hovers) hv.group.visible = false;

    // Configure lighting, fog & sky for the selected map
    this.applyMapAtmosphere();

    // Place player flying their chosen starfighter at the friendly fleet entry point
    this.deployPlayerShip(shipVariant);

    // Optional 2-Player Local Splitscreen deployment (Co-op wingman or Versus rival faction)
    if (this.splitscreenMode !== 'off') {
      this.splitInputs = this.game.input.createSplitscreenInputs('ship');
      if (this.game.activeShip) {
        this.game.activeShip.inputOverride = this.splitInputs.p1;
      }
      this.p2Faction =
        this.splitscreenMode === 'versus'
          ? (faction === 'alliance' ? 'empire' : 'alliance')
          : faction;
      const resolvedP2 =
        p2Variant ??
        (this.splitscreenMode === 'coop'
          ? this.getSecondaryCoopVariant(this.p2Faction, this.playerVariant)
          : this.getDefaultStandardVariant(this.p2Faction));
      this.deployP2Ship(resolvedP2);
    }

    // Sync camera-dependent skybox & ocean shader uniforms immediately for frame 0
    if (this.game.camera) {
      this.syncSkyboxesToCamera(this.game.camera);
    }

    // Refresh target list for radar & lock-on
    this.rebuildTargets();

    const meta = ASSAULT_MAPS.find((m) => m.id === mapId)!;
    const facName = this.getFactionDisplayName(faction);
    this.game.hud?.toast(`STARSHIP ASSAULT: ${meta.name} | ${facName}`, meta.accent);
  }

  exit(): void {
    if (!this.active && !this.group.visible) return;
    this.active = false;
    this.group.visible = false;
    if (this.coruscantPlanetBounce) this.coruscantPlanetBounce.intensity = 0;
    if (this.kaminoLightningLight) this.kaminoLightningLight.intensity = 0;
    this.waterSprayIntensity = 0;
    this.respawnTimer = 0;
    this.awaitingShipSelect = false;
    this.playerDeadHandled = false;
    this.targets = [];

    this.clearTows();
    this.clearHostileMissiles();
    for (const f of this.fighters) {
      if (f.escortSlot >= 0) this.releaseEscort(f);
    }
    this.resetVisualBolts();
    this.game.hyperspace?.cancel();
    this.extAudio.waterSkim?.(0);
    this.game.audio.stormRain(0);
    this.game.cinematic?.setEnvPreset('default');

    // Restore physics overrides
    this.game.phys.suppressIsland = false;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = null;

    // Restore hidden Meridian Isle objects
    for (const obj of this.savedIslandHidden) {
      obj.visible = true;
    }
    this.savedIslandHidden = [];
    this.game.world?.setIslandLightsActive?.(true);

    // Restore scene render hook & atmosphere
    if (this.savedSceneBeforeRender !== null) {
      this.game.scene.onBeforeRender = this.savedSceneBeforeRender;
      this.savedSceneBeforeRender = null;
    }
    if (this.game.world?.sky) {
      this.game.world.sky.visible = true;
    }
    if (this.savedBg !== null) {
      this.game.scene.background = this.savedBg;
    }
    this.game.setSceneFog(this.savedFogState.color, this.savedFogState.density);
    if (this.game.world?.sun) {
      this.syncAssaultShadowFrustum('none');
      this.game.world.sun.color.copy(this.savedSunColor);
      this.game.world.sun.intensity = this.savedSunIntensity;
    }
    if (this.game.world?.hemi) {
      this.game.world.hemi.color.copy(this.savedHemiSky);
      this.game.world.hemi.groundColor.copy(this.savedHemiGnd);
      this.game.world.hemi.intensity = this.savedHemiIntensity;
    }

    // Restore Meridian vehicles & ships visibility
    for (const c of this.game.cars) c.group.visible = true;
    for (const hv of this.game.hovers) hv.group.visible = true;
    for (const s of this.game.ships) {
      s.inputOverride = undefined;
      s.group.visible = true;
    }
    this.clearSplitscreenState();
    this.splitscreenMode = 'off';
    for (const v of Object.keys(this.ownedFallbackShips) as ShipVariant[]) {
      const fs = this.ownedFallbackShips[v];
      if (fs) {
        if (fs.occupied) this.game.forceFoot();
        fs.group.visible = false;
      }
    }
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = f.alive;
    }

    // Refresh normal environment immediately
    if (this.game.space && this.game.player) {
      this.game.space.updateEnvironment(this.game.focusPos().y, 0, 0, 0);
    }
  }

  // ==========================================================================
  // Public Status & Player Respawn Hooks
  // ==========================================================================

  private ensurePlayerShipStat(variant: ShipVariant): AssaultPlayerShipReport {
    let rec = this.playerShipStats.get(variant);
    if (!rec) {
      const meta =
        ASSAULT_SHIPS.find((s) => s.era === this.era && s.variant === variant) ??
        ASSAULT_SHIPS.find((s) => s.variant === variant);
      rec = {
        variant,
        name: meta?.name ?? variant.toUpperCase(),
        role: meta?.role ?? 'Starfighter',
        flightSec: 0,
        kills: 0,
        objectivesDestroyed: 0,
        damageDealt: 0,
        deaths: 0,
      };
      this.playerShipStats.set(variant, rec);
    }
    return rec;
  }

  private recordPlayerDamage(amount: number): void {
    const rounded = Math.max(1, Math.round(amount));
    this.playerDamageDealt += rounded;
    this.ensurePlayerShipStat(this.playerVariant).damageDealt += rounded;
  }

  getStatus(): AssaultStatus {
    const meta = ASSAULT_MAPS.find((m) => m.id === this.mapId) ?? ASSAULT_MAPS[0];
    const eraMeta = this.getEraMeta();
    const enemyFaction: AssaultFaction = this.playerFaction === 'alliance' ? 'empire' : 'alliance';
    const objs = this.mapObjectives[this.mapId] ?? [];
    let alive = 0;
    let total = 0;
    let firstAliveName = '';
    let gateGensAlive = 0;
    let gateGensTotal = 0;
    let firstGateGenName = '';
    const objectivesReport: AssaultObjectiveReport[] = [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (o.era && o.era !== this.era) continue;
      if (o.id.startsWith('scarif-gate-gen-')) {
        gateGensTotal++;
        if (o.alive) {
          gateGensAlive++;
          if (!firstGateGenName) firstGateGenName = o.name;
        }
      }
      objectivesReport.push({
        id: o.id,
        name: o.name,
        faction: o.faction,
        alive: o.alive,
        hullPct: o.alive ? clamp(Math.ceil((o.hp / Math.max(1, o.maxHp)) * 100), 1, 100) : 0,
        destroyedByPlayer: !!o.destroyedByPlayer,
        ticketValue: o.ticketValue ?? 5,
      });
      if (o.faction !== enemyFaction) continue;
      total++;
      if (o.alive && !this.isObjectiveShielded(o)) {
        alive++;
        if (!firstAliveName) firstAliveName = o.name;
      } else if (o.alive) {
        alive++;
      }
    }

    const eraShips = [
      ...getCanonMapShips(this.era, 'alliance', this.mapId),
      ...getCanonMapShips(this.era, 'empire', this.mapId),
    ];
    const fleetRoster: AssaultFleetShipReport[] = eraShips.map((s) => {
      let activeSlots = 0;
      for (let i = 0; i < this.fighters.length; i++) {
        const f = this.fighters[i];
        if (f.slotActive && f.faction === s.faction && f.variant === s.variant) activeSlots++;
      }
      const pRec = s.faction === this.playerFaction ? this.playerShipStats.get(s.variant) : undefined;
      const playerDeployed = pRec ? 1 : 0;
      const losses = (this.shipClassLosses.get(s.variant) ?? 0) + (pRec?.deaths ?? 0);
      return {
        variant: s.variant,
        faction: s.faction,
        name: s.name,
        role: s.role,
        deployed: activeSlots + playerDeployed,
        losses,
        killedByPlayer: this.shipClassPlayerKills.get(s.variant) ?? 0,
      };
    });

    const playerShips = Array.from(this.playerShipStats.values()).sort(
      (a, b) => (b.kills * 100 + b.objectivesDestroyed * 250 + b.damageDealt + b.flightSec) -
                (a.kills * 100 + a.objectivesDestroyed * 250 + a.damageDealt + a.flightSec),
    );

    let objectiveLabel = 'Eliminate enemy starfighters';
    if (this.winner) {
      objectiveLabel = this.winner === this.playerFaction ? 'Sector Secured - Victory' : 'Fleet Defeated';
    } else if (this.mapId === 'scarif' && this.scarifShieldActive && gateGensAlive > 0) {
      objectiveLabel =
        this.playerFaction === 'alliance'
          ? `Destroy ${firstGateGenName} (${gateGensAlive}/${gateGensTotal} Gate Parts left) to unlock surface`
          : `Defend Orbital Shield Gate (${gateGensAlive}/${gateGensTotal} Gate Parts intact) & destroy ${firstAliveName || 'Rebel Fleet'}`;
    } else if (this.mapId === 'endor_executor') {
      const domesAlive = this.endorShieldDomeObjs.filter((d) => d.alive).length;
      const bridgeAlive = !!this.endorBridgeObj?.alive;
      if (this.playerFaction === 'alliance') {
        if (domesAlive > 0) {
          objectiveLabel = `Destroy Executor Bridge Shield Domes (${domesAlive}/2 left) to expose Command Bridge`;
        } else if (bridgeAlive) {
          objectiveLabel = 'BRIDGE SHIELDS DOWN - Destroy Executor Command Bridge!';
        } else if (alive > 0) {
          objectiveLabel = `Destroy remaining Imperial Fleet (${alive}/${total} left)`;
        } else {
          objectiveLabel = 'Executor & Imperial Fleet crippled - finish remaining fighters';
        }
      } else {
        objectiveLabel =
          alive > 0
            ? `Defend Executor SSD & destroy ${firstAliveName || 'Rebel Fleet'} (${alive}/${total} left)`
            : 'Rebel Fleet shattered - eliminate remaining Rebel starfighters';
      }
    } else if (alive > 0) {
      objectiveLabel = `Destroy ${firstAliveName || 'Enemy Objectives'} (${alive}/${total} left)`;
    } else {
      objectiveLabel = 'All enemy objectives destroyed - finish remaining fighters';
    }

    let p2Status: AssaultP2Status | null = null;
    if (this.splitscreenMode !== 'off') {
      const p2 = this.p2Ship;
      const p2Alive = !!(p2 && p2.state === 'flying');
      p2Status = {
        faction: this.p2Faction,
        factionName: this.getFactionDisplayName(this.p2Faction),
        shipName: p2?.name ?? this.p2Variant.toUpperCase(),
        variant: this.p2Variant,
        speedKmh: p2Alive ? Math.round(p2!.speed * 3.6) : 0,
        shieldsPct: p2Alive ? clamp(Math.round((p2!.shields / Math.max(1, p2!.spec.maxShields)) * 100), 0, 100) : 0,
        hullPct: p2Alive ? clamp(Math.round((p2!.hull / Math.max(1, p2!.spec.maxHull)) * 100), 0, 100) : 0,
        heatPct: p2Alive ? clamp(Math.round(p2!.heat * 100), 0, 100) : 0,
        overheated: p2Alive ? p2!.overheated : false,
        boosting: p2Alive ? p2!.boosting : false,
        kills: this.p2Kills,
        deaths: this.p2Deaths,
        respawnTimer: Math.max(0, this.p2RespawnTimer),
        alive: p2Alive,
      };
    }

    return {
      active: this.active,
      era: this.era,
      allianceName: eraMeta.allianceName,
      empireName: eraMeta.empireName,
      mapId: this.mapId,
      mapName: meta.name,
      playerFaction: this.playerFaction,
      allianceTickets: this.allianceTickets,
      empireTickets: this.empireTickets,
      maxTickets: STARTING_TICKETS,
      playerKills: this.playerKills,
      playerDeaths: this.playerDeaths,
      playerObjectivesDestroyed: this.playerObjectivesDestroyed,
      playerDamageDealt: this.playerDamageDealt,
      playerShips,
      fleetRoster,
      objectivesReport,
      objectivesAlive: alive,
      objectivesTotal: total,
      objectiveLabel,
      respawnTimer: Math.max(0, this.respawnTimer),
      awaitingShipSelect: this.awaitingShipSelect,
      winner: this.winner,
      elapsed: this.elapsed,
      splitscreenMode: this.splitscreenMode,
      p2: p2Status,
    };
  }

  onPlayerDestroyed(isPlayer2 = false): void {
    if (isPlayer2) {
      if (!this.active || this.splitscreenMode === 'off' || this.p2DeadHandled || this.winner) return;
      this.p2DeadHandled = true;
      this.p2Deaths++;
      this.deductTicket(this.p2Faction, 1);
      if (this.getTickets(this.p2Faction) <= 0) {
        this.p2RespawnTimer = 0;
        this.checkVictory();
        return;
      }
      this.p2RespawnTimer = 2.4;
      const p2Pos = this.p2Ship?.pos;
      if (p2Pos) {
        this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.3, p2Pos) : this.game.audio.explosion(p2Pos);
      }
      return;
    }
    if (!this.active || this.playerDeadHandled || this.winner) return;
    this.playerDeadHandled = true;
    this.playerDeaths++;
    this.ensurePlayerShipStat(this.playerVariant).deaths++;
    this.deductTicket(this.playerFaction, 1);

    const remaining = this.getTickets(this.playerFaction);
    if (remaining <= 0) {
      this.respawnTimer = 0;
      this.checkVictory();
      return;
    }

    this.respawnTimer = 1.4;
    this.awaitingShipSelect = false;
    const shipPos = this.game.ship?.pos;
    if (shipPos) {
      this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.4, shipPos) : this.game.audio.explosion(shipPos);
    }
  }

  floorAt(x: number, z: number): number {
    switch (this.mapId) {
      case 'coruscant':
        return -9999;
      case 'hoth':
        return hothHeightAt(x, z);
      case 'scarif': {
        const land = scarifHeightAt(x, z);
        // Over lagoon allow thrilling low wave skimming without instant crash above y = -2.2
        return land > 0.25 ? land : -2.2;
      }
      case 'kamino':
        // Crash floor sits below giant rolling storm crests so players can surf valleys & slice wave crests
        return kaminoWaveHeight(x, z, this.elapsed) - 5.5;
      case 'death_star':
        return deathStarFloorAt(x, z);
      case 'cloud_city':
        return -9999;
      case 'geonosis':
        return geonosisHeightAt(x, z);
      case 'lucrehulk_dock':
        return -9999;
      case 'endor_executor':
        return -9999;
    }
  }

  // ==========================================================================
  // Main Frame Update
  // ==========================================================================

  update(dt: number): void {
    if (!this.active) return;
    const clampedDt = Math.min(dt, 0.05);
    const activeShip = this.game.activeShip;
    if (!this.winner) {
      this.elapsed += clampedDt;
      if (activeShip && activeShip.occupied && activeShip.state === 'flying') {
        this.ensurePlayerShipStat(this.playerVariant).flightSec += clampedDt;
      }
    }

    // Safety net: detect player ship destruction even if Ship.destroy didn't call onPlayerDestroyed directly
    if (activeShip && activeShip.state === 'destroyed' && !this.playerDeadHandled && !this.winner) {
      this.onPlayerDestroyed();
    }

    // Handle player respawn timer -> open ship re-selection picker (keeps same era, map & faction!)
    if (this.respawnTimer > 0 && !this.winner) {
      this.respawnTimer -= clampedDt;
      if (this.respawnTimer <= 0) {
        this.respawnTimer = 0;
        if (this.game.onAssaultRespawnReady) {
          this.awaitingShipSelect = true;
          this.game.onAssaultRespawnReady(this.getStatus());
        } else {
          this.respawnPlayer();
        }
      }
    }

    // After 10s, let AI claim YT-1300 / Firespray once per match if the player has not claimed them
    if (this.elapsed >= HERO_CLAIM_DELAY_SEC && !this.winner && !this.awaitingShipSelect && this.respawnTimer <= 0) {
      this.tryClaimUnclaimedHeroShips();
    }

    // Update map-specific world animations & environmental FX
    switch (this.mapId) {
      case 'coruscant':
        this.updateCoruscant(clampedDt);
        break;
      case 'hoth':
        this.updateHoth(clampedDt);
        break;
      case 'scarif':
        this.updateScarif(clampedDt);
        break;
      case 'kamino':
        this.updateKamino(clampedDt);
        break;
      case 'death_star':
        this.updateDeathStar(clampedDt);
        break;
      case 'cloud_city':
        this.updateCloudCity(clampedDt);
        break;
      case 'geonosis':
        this.updateGeonosis(clampedDt);
        break;
      case 'lucrehulk_dock':
        this.updateLucrehulkDock(clampedDt);
        break;
      case 'endor_executor':
        this.updateEndorExecutor(clampedDt);
        break;
    }
    if (this.venatorLaunchBays.length > 0) this.updateVenatorLaunches(clampedDt);
    if (this.patrolCruisers.length > 0) this.updatePatrolCruisers(clampedDt);
    if (this.executorAnchors.length > 0) this.updateExecutorBroadsides(clampedDt);

    // Update player soft boundary & altitude guidance + water-skim / snow-dust FX
    this.updatePlayerFlightFX(clampedDt);

    // Step Player 2 starfighter physics, arena constraints & auto-respawn in 2P Splitscreen mode
    if (this.splitscreenMode !== 'off') {
      if (this.game.activeShip && this.splitInputs) {
        this.game.activeShip.inputOverride = this.splitInputs.p1;
      }
      const p2 = this.p2Ship;
      if (p2 && p2.state === 'destroyed' && !this.p2DeadHandled && !this.winner) {
        this.onPlayerDestroyed(true);
      }
      if (this.p2RespawnTimer > 0 && !this.winner) {
        this.p2RespawnTimer -= clampedDt;
        if (this.p2RespawnTimer <= 0) {
          this.p2RespawnTimer = 0;
          this.p2DeadHandled = false;
          if (this.getTickets(this.p2Faction) > 0) {
            this.deployP2Ship(this.p2Variant);
          }
        }
      }
      if (p2 && p2.occupied && p2.state === 'flying') {
        if (this.splitInputs) p2.inputOverride = this.splitInputs.p2;
        p2.pre(clampedDt);
        const stepDt = this.game.perfTier <= 1 ? 1 / 60 : 1 / 120;
        const maxSteps = this.game.perfTier === 0 ? 1 : this.game.perfTier === 1 ? 2 : 5;
        const steps = Math.min(maxSteps, Math.max(1, Math.ceil(clampedDt / stepDt - 1e-6)));
        const h = clampedDt / steps;
        for (let s = 0; s < steps; s++) {
          p2.fixed(h);
        }
        p2.sync();
        this.applyP2ArenaConstraints(p2, clampedDt);
      }
    }

    // Update AI dogfight squadron & pooled laser bolts
    this.updateFighters(clampedDt);
    this.updateVisualBolts(clampedDt);
    this.updateHostileMissiles(clampedDt);
    this.updateTowAftermath(clampedDt);

    // Update objective damage smoke / flicker
    this.updateObjectivesFX(clampedDt);

    // Refresh target list & check match victory
    this.rebuildTargets();
    this.checkVictory();
  }

  // ==========================================================================
  // Combat Targeting, Radar, Bolt Hit-Testing & Collisions
  // ==========================================================================

  getEnemyTargets(): SpaceTarget[] {
    return this.active ? this.targets : [];
  }

  bestTarget(
    pos: THREE.Vector3,
    fwd: THREE.Vector3,
    range: number,
    maxAng: number,
    isPlayer2 = false,
  ): SpaceTarget | null {
    if (!this.active) return null;
    let best: SpaceTarget | null = null;
    let bestScore = maxAng;

    const evalCandidate = (t: SpaceTarget) => {
      if (!t.alive) return;
      _v1.copy(t.pos).sub(pos);
      const d = _v1.length();
      if (d > range || d < 1e-3) return;
      const ang = fwd.angleTo(_v1.divideScalar(d));
      const score = ang * (t.isCapitalPart ? 1.06 : 1.0);
      if (ang < maxAng && score < bestScore) {
        bestScore = score;
        best = t;
      }
    };

    if (!isPlayer2 || this.p2Faction === this.playerFaction) {
      for (let i = 0; i < this.targets.length; i++) {
        evalCandidate(this.targets[i]);
      }
    } else {
      // Versus P2: target P1's faction AI fighters & objectives
      const enemyFac = this.playerFaction;
      for (let i = 0; i < this.fighters.length; i++) {
        const f = this.fighters[i];
        if (f.slotActive && f.alive && f.faction === enemyFac) evalCandidate(f);
      }
      const objs = this.mapObjectives[this.mapId] ?? [];
      for (let i = 0; i < objs.length; i++) {
        const o = objs[i];
        if (o.era && o.era !== this.era) continue;
        if (this.isObjectiveShielded(o)) continue;
        const isGatePart = o.id.startsWith('scarif-gate-gen-');
        if (o.alive && (o.faction === enemyFac || (isGatePart && this.scarifShieldActive))) {
          evalCandidate(o);
        }
      }
    }

    // Versus PvP lock-on against the opposing human pilot
    if (this.splitscreenMode === 'versus') {
      if (!isPlayer2 && this.p2Ship && this.p2Ship.state === 'flying' && !this.p2Ship.isRadarHidden) {
        this.p2PvpTarget.alive = true;
        this.p2PvpTarget.pos.copy(this.p2Ship.pos);
        this.p2PvpTarget.vel.copy(this.p2Ship.forward).multiplyScalar(this.p2Ship.speed);
        evalCandidate(this.p2PvpTarget);
      } else if (isPlayer2 && this.game.activeShip && this.game.activeShip.state === 'flying' && !this.game.activeShip.isRadarHidden) {
        this.p1PvpTarget.alive = true;
        this.p1PvpTarget.pos.copy(this.game.activeShip.pos);
        this.p1PvpTarget.vel.copy(this.game.activeShip.forward).multiplyScalar(this.game.activeShip.speed);
        evalCandidate(this.p1PvpTarget);
      }
    }

    return best;
  }

  leadPoint(
    pos: THREE.Vector3,
    fwd: THREE.Vector3,
    spd: number,
    isPlayer2 = false,
  ): { point: THREE.Vector3; angle: number; target: SpaceTarget } | null {
    if (!this.active) return null;
    const t = this.bestTarget(pos, fwd, 1500, 0.52, isPlayer2);
    if (!t) return null;
    const d = t.pos.distanceTo(pos);
    const travel = spd > 1 ? d / spd : 0;
    const point = t.pos.clone().addScaledVector(t.vel, travel);
    const angle = fwd.angleTo(_v1.copy(point).sub(pos).normalize());
    return { point, angle, target: t };
  }

  visitEnemyShips(
    cb: (pos: THREE.Vector3, vel: THREE.Vector3, hitRadius: number, chasingPlayer: boolean) => void,
    isPlayer2 = false,
  ): void {
    if (!this.active) return;
    const myFaction = isPlayer2 ? this.p2Faction : this.playerFaction;
    const enemyFaction: AssaultFaction = myFaction === 'alliance' ? 'empire' : 'alliance';
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (!f.slotActive || !f.alive || f.faction !== enemyFaction) continue;
      cb(f.pos, f.vel, f.radius, !!f.chasingPlayer);
    }
    if (this.splitscreenMode === 'versus') {
      const opp = isPlayer2 ? this.game.activeShip : this.p2Ship;
      if (opp && opp.state === 'flying' && !opp.isRadarHidden) {
        _v5.copy(opp.forward).multiplyScalar(opp.speed);
        cb(opp.pos, _v5, 5.2, true);
      }
    }
  }

  hitTestBolt(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (!this.active) return false;

    const isMissile = b.kind === 'missile';

    // 1. Player 1 & Player 2 bolts hit enemy fighters, enemy objectives, and (in Versus) each other
    if (b.team === 'player' || b.team === 'p2') {
      const isP2 = b.team === 'p2';
      const shooterFaction = isP2 ? this.p2Faction : this.playerFaction;
      const enemyFaction: AssaultFaction = shooterFaction === 'alliance' ? 'empire' : 'alliance';

      // Versus PvP direct dogfight hit test
      if (this.splitscreenMode === 'versus') {
        const oppShip = isP2 ? this.game.activeShip : this.p2Ship;
        if (oppShip && oppShip.state === 'flying') {
          const pvpHitR = isMissile ? 9.5 : 5.2;
          if (distPointSeg3(oppShip.pos, from, to).d <= pvpHitR) {
            if (!isP2) this.recordPlayerDamage(b.damage);
            this.game.fx.burst(to, 0x80dcff, isMissile ? 28 : 14, 11, { life: 0.3, gravity: 0 });
            oppShip.damage(b.damage);
            if ((oppShip.state as string) === 'destroyed') {
              if (isP2) {
                this.p2Kills++;
                this.game.hud?.toast('Player 2 shot down Player 1!', '#ff8468');
              } else {
                this.playerKills++;
                this.ensurePlayerShipStat(this.playerVariant).kills++;
                this.game.hud?.toast('Player 1 shot down Player 2!', '#66f0ff');
              }
            }
            return true;
          }
        }
      }

      // Check enemy AI fighters first
      for (let i = 0; i < this.fighters.length; i++) {
        const f = this.fighters[i];
        if (!f.alive || f.faction !== enemyFaction) continue;
        const hitR = isMissile ? 10.5 : f.radius;
        if (distPointSeg3(f.pos, from, to).d <= hitR) {
          f.hitByPlayerT = 4.0;
          f.lastHitPoint = (f.lastHitPoint ?? new THREE.Vector3()).copy(to);
          f.lastOverkill = isMissile;
          if (!isP2) {
            this.recordPlayerDamage(Math.min(f.hp, b.damage));
          }
          this.lastBoltKiller = isP2 ? 'p2' : 'p1';
          this.game.fx.burst(to, 0xffaa48, isMissile ? 30 : 12, 12, { life: 0.32, gravity: 0 });
          f.damage(b.damage);
          this.lastBoltKiller = 'p1';
          return true;
        }
      }

      // Check enemy map objectives (+ Scarif Shield Gate Generator parts so any player can blow up the gate!)
      const objs = this.mapObjectives[this.mapId] ?? [];
      for (let i = 0; i < objs.length; i++) {
        const obj = objs[i];
        if (obj.era && obj.era !== this.era) continue;
        const isGatePart = obj.id.startsWith('scarif-gate-gen-');
        if (!obj.alive || (!isGatePart && obj.faction !== enemyFaction)) continue;
        const hitR = obj.radius + (isMissile ? 7.0 : 2.8);
        if (this.isObjectiveShielded(obj)) {
          if (distPointSeg3(obj.pos, from, to).d <= hitR + 8) {
            this.onObjectiveShieldDeflect(obj, to, isMissile);
            return true;
          }
          continue;
        }
        if (distPointSeg3(obj.pos, from, to).d <= hitR) {
          if (obj.id === 'ds-exhaust-port') {
            const isHeavyOrTorp = isMissile || b.damage >= 50;
            const dmg = isHeavyOrTorp ? b.damage * 10.0 : b.damage * 0.08;
            obj.hitByPlayerT = 5.0;
            if (!isP2 && obj.faction === enemyFaction) {
              this.recordPlayerDamage(Math.min(obj.hp, dmg));
            }
            if (isHeavyOrTorp) {
              this.game.fx.burst(to, 0xffc848, 42, 22, { life: 0.55, gravity: 0 });
              this.game.fx.flash(to, 0x70f8ff, 14, 0.28);
            } else {
              this.game.fx.burst(to, 0x58f4ff, 14, 13, { life: 0.3, gravity: 0 });
              this.game.fx.flash(to, 0x6ef6ff, 4.5, 0.14);
              if (!isP2 && this.deathStarExhaustToastCD <= 0) {
                this.deathStarExhaustToastCD = 2.8;
                this.game.hud?.toast('RAY-SHIELDED -- FIRE PROTON TORPEDOES! (E / R1)', '#66f0ff');
              }
            }
            obj.damage(dmg);
            return true;
          }
          const dmg = isMissile ? b.damage * 1.45 : b.damage;
          obj.hitByPlayerT = 5.0;
          if (!isP2 && obj.faction === enemyFaction) {
            this.recordPlayerDamage(Math.min(obj.hp, dmg));
          }
          if (obj.id.startsWith('endor-shield-')) {
            this.flashEndorShieldDome(obj.id);
          }
          this.game.fx.burst(to, 0x70f0ff, isMissile ? 34 : 15, 14, { life: 0.36, gravity: 0 });
          this.game.fx.flash(to, 0xffb850, isMissile ? 7.5 : 3.4, 0.16);
          obj.damage(dmg);
          return true;
        }
      }
    } else {
      // Enemy bolts can damage allied fighters
      for (let i = 0; i < this.fighters.length; i++) {
        const f = this.fighters[i];
        if (!f.alive || f.faction !== this.playerFaction) continue;
        if (distPointSeg3(f.pos, from, to).d <= f.radius) {
          this.game.fx.burst(to, 0xff9040, 8, 9, { life: 0.24, gravity: 0 });
          this.damageFighterFromAI(f, b.damage * 0.45);
          return true;
        }
      }
    }

    // 1b. Planet-spanning Scarif deflector shield blocks all gunfire & torpedoes until the Shield Gate is blown up!
    if (this.mapId === 'scarif' && this.scarifShieldActive && to.y <= SCARIF_SHIELD_Y + 0.8) {
      this.triggerScarifShieldImpact(to.x, to.z, isMissile ? 1.0 : 0.72);
      _v1.set(to.x, SCARIF_SHIELD_Y + 1.0, to.z);
      this.game.fx.burst(_v1, 0x58f2ff, isMissile ? 22 : 10, 12, { life: 0.3, gravity: 0 });
      return true;
    }

    // 2. Map structure / hull splash hits
    if (this.sampleColliderPush(to.x, to.y, to.z, 0.9, _push)) {
      this.game.fx.burst(to, 0x86e0ff, 10, 9, { life: 0.25, gravity: 0 });
      return true;
    }

    // 3. Water / snow surface splashes (Kamino waves, Scarif lagoon, Hoth snow)
    if (this.mapId === 'kamino') {
      const wh = kaminoWaveHeight(to.x, to.z, this.elapsed);
      if (to.y <= wh + 0.4) {
        _v1.set(to.x, wh + 0.5, to.z);
        this.game.fx.burst(_v1, 0xd8f4ff, 14, 14, { life: 0.52, gravity: 14, up: 9, drag: 1.4 });
        return true;
      }
    } else if (this.mapId === 'scarif') {
      const lh = scarifHeightAt(to.x, to.z);
      if (lh <= 0.2 && to.y <= 0.4) {
        _v1.set(to.x, 0.4, to.z);
        this.game.fx.burst(_v1, 0x9ef8f0, 14, 13, { life: 0.48, gravity: 13, up: 8, drag: 1.5 });
        return true;
      }
    } else if (this.mapId === 'hoth') {
      const sh = hothHeightAt(to.x, to.z);
      if (to.y <= sh + 0.4) {
        _v1.set(to.x, sh + 0.5, to.z);
        this.game.fx.burst(_v1, 0xeef8ff, 12, 11, { life: 0.46, gravity: 12, up: 6, drag: 1.8 });
        return true;
      }
    } else if (this.mapId === 'death_star') {
      const dh = deathStarFloorAt(to.x, to.z);
      if (to.y <= dh + 0.4) {
        _v1.set(to.x, dh + 0.5, to.z);
        this.game.fx.burst(_v1, 0xffb868, 12, 11, { life: 0.38, gravity: 0, drag: 1.6 });
        return true;
      }
    }

    return false;
  }

  /**
   * Firespray Seismic Charge AoE sonic shockwave: vaporizes pursuing enemy fighters
   * and damages nearby enemy objectives inside `radius`, returning fighter kills scored.
   */
  seismicBlast(center: THREE.Vector3, radius: number, damage: number): number {
    if (!this.active || this.winner) return 0;
    const enemyFaction: AssaultFaction = this.playerFaction === 'alliance' ? 'empire' : 'alliance';
    const rSq = radius * radius;
    let kills = 0;

    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (!f.alive || f.faction !== enemyFaction) continue;
      const dSq = f.pos.distanceToSquared(center);
      if (dSq <= rSq) {
        const falloff = 1 - Math.sqrt(dSq) / (radius * 1.15);
        const dmg = damage * Math.max(0.45, falloff);
        f.hitByPlayerT = 4.0;
        f.lastHitPoint = undefined;
        f.lastOverkill = true;
        this.recordPlayerDamage(Math.min(f.hp, dmg));
        this.game.fx.burst(f.pos, 0x70f4ff, 26, 16, { life: 0.42, gravity: 0 });
        f.damage(dmg);
        if (!f.alive) kills++;
      }
    }

    const objs = this.mapObjectives[this.mapId] ?? [];
    for (let i = 0; i < objs.length; i++) {
      const obj = objs[i];
      if (obj.era && obj.era !== this.era) continue;
      const isGatePart = obj.id.startsWith('scarif-gate-gen-');
      if (!obj.alive || (!isGatePart && obj.faction !== enemyFaction)) continue;
      if (this.isObjectiveShielded(obj)) {
        if (obj.pos.distanceTo(center) - obj.radius <= radius) {
          this.onObjectiveShieldDeflect(obj, obj.pos, true);
        }
        continue;
      }
      const dist = obj.pos.distanceTo(center) - obj.radius;
      if (dist <= radius) {
        const falloff = clamp(1 - Math.max(0, dist) / (radius * 1.15), 0.35, 1);
        const dmg = obj.id === 'ds-exhaust-port' ? damage * 10.0 * falloff : damage * 0.72 * falloff;
        obj.hitByPlayerT = 5.0;
        this.recordPlayerDamage(Math.min(obj.hp, dmg));
        this.game.fx.burst(obj.pos, 0x70f4ff, 34, 18, { life: 0.48, gravity: 0 });
        obj.damage(dmg);
      }
    }

    return kills;
  }

  getRadarContacts(): SpaceRadarContact[] {
    if (!this.active) return [];
    const out: SpaceRadarContact[] = [];
    const enemyFaction: AssaultFaction = this.playerFaction === 'alliance' ? 'empire' : 'alliance';

    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (!f.alive) continue;
      out.push({
        pos: f.pos,
        team: f.faction === this.playerFaction ? 'ally' : 'enemy',
        name: f.name,
      });
    }

    const objs = this.mapObjectives[this.mapId] ?? [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (o.era && o.era !== this.era) continue;
      if (!o.alive || o.faction !== enemyFaction || this.isObjectiveShielded(o)) continue;
      out.push({
        pos: o.pos,
        team: 'capital',
        name: o.name,
      });
    }

    return out;
  }

  /**
   * Zero-allocation multi-pass collider push-out query against capital ship hulls,
   * Shield Gate ring, AT-ATs, Citadel tower, Death Star trench walls, and Tipoca domes.
   * Respects locked internal slice/band seams so multi-slice capital ships push strictly
   * toward exterior hull faces instead of across internal slice boundaries.
   */
  private sampleColliderPush(px: number, py: number, pz: number, r: number, out: THREE.Vector3): boolean {
    out.set(0, 0, 0);
    if (!this.active) return false;
    const cols = this.mapColliders[this.mapId];
    if (!cols) return false;

    let curX = px;
    let curY = py;
    let curZ = pz;
    let hit = false;

    // Planet-wide Scarif orbital deflector barrier (spans the entire planet across all X & Z until Shield Gate is blown up!)
    if (this.mapId === 'scarif' && this.scarifShieldActive && curY < SCARIF_SHIELD_Y + r) {
      curY = SCARIF_SHIELD_Y + r;
      hit = true;
    }

    // Death Star trench canyon walls for bolts & AI fighters (walls at x = +/-DS_TRENCH_HALF_W, y < 0)
    if (this.mapId === 'death_star' && curY < -0.5) {
      const absX = Math.abs(curX);
      const wallLim = DS_TRENCH_HALF_W - 0.3 - Math.min(r, 1.8);
      if (absX > wallLim && absX < DS_TRENCH_HALF_W + 10) {
        const sign = curX >= 0 ? 1 : -1;
        curX -= sign * (absX - wallLim);
        hit = true;
      }
    }

    const seamPad = Math.min(r, 1.5);
    for (let pass = 0; pass < 2; pass++) {
      let passHit = false;
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        if (c.era && c.era !== this.era) continue;
        if (c.aliveCheck && !c.aliveCheck()) continue;

        if (c.kind === 'sphere') {
          const dx = curX - c.pos.x;
          const dy = curY - c.pos.y;
          const dz = curZ - c.pos.z;
          const minD = c.radius + r;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq < minD * minD) {
            const d = Math.sqrt(Math.max(1e-6, dSq));
            const pen = minD - d;
            curX += (dx / d) * pen;
            curY += (dy / d) * pen;
            curZ += (dz / d) * pen;
            hit = true;
            passHit = true;
          }
        } else if (c.kind === 'cylinder') {
          const hy = c.halfY ?? 20;
          if (curY < c.pos.y - hy - r || curY > c.pos.y + hy + r) continue;
          const dx = curX - c.pos.x;
          const dz = curZ - c.pos.z;
          const minR = c.radius + r;
          const dSq = dx * dx + dz * dz;
          if (dSq < minR * minR) {
            const d = Math.sqrt(Math.max(1e-6, dSq));
            const pen = minR - d;
            if (curY > c.pos.y + hy - 4) {
              curY = c.pos.y + hy + r;
            } else {
              curX += (dx / d) * pen;
              curZ += (dz / d) * pen;
            }
            hit = true;
            passHit = true;
          }
        } else {
          // Yaw-rotated 3D box (multi-slice capital ship hull contours & AT-AT bodies)
          const dx = curX - c.pos.x;
          const dy = curY - c.pos.y;
          const dz = curZ - c.pos.z;
          const maxR = c.radius + r + 2;
          if (dx * dx + dy * dy + dz * dz > maxR * maxR) continue;
          const hx0 = c.hx ?? 20;
          const hy0 = c.hy ?? 14;
          const hz0 = c.hz ?? 40;
          const minLy = -hy0 - (c.lockNegY ? seamPad : r);
          const maxLy = hy0 + (c.lockPosY ? seamPad : r);
          if (dy <= minLy || dy >= maxLy) continue;

          const yaw = c.yaw ?? 0;
          const cos = Math.cos(yaw);
          const sin = Math.sin(yaw);
          const lx = dx * cos - dz * sin;
          const lz = dx * sin + dz * cos;
          const minLx = -hx0 - r;
          const maxLx = hx0 + r;
          const minLz = -hz0 - (c.lockNegZ ? seamPad : r);
          const maxLz = hz0 + (c.lockPosZ ? seamPad : r);

          if (lx > minLx && lx < maxLx && lz > minLz && lz < maxLz) {
            let bestPen = lx - minLx;
            let nlx = -bestPen;
            let nly = 0;
            let nlz = 0;

            const pxPos = maxLx - lx;
            if (pxPos < bestPen) {
              bestPen = pxPos;
              nlx = pxPos;
              nly = 0;
              nlz = 0;
            }
            if (!c.lockNegY) {
              const pyNeg = dy - minLy;
              if (pyNeg < bestPen) {
                bestPen = pyNeg;
                nlx = 0;
                nly = -pyNeg;
                nlz = 0;
              }
            }
            if (!c.lockPosY) {
              const pyPos = maxLy - dy;
              if (pyPos < bestPen) {
                bestPen = pyPos;
                nlx = 0;
                nly = pyPos;
                nlz = 0;
              }
            }
            if (!c.lockNegZ) {
              const pzNeg = lz - minLz;
              if (pzNeg < bestPen) {
                bestPen = pzNeg;
                nlx = 0;
                nly = 0;
                nlz = -pzNeg;
              }
            }
            if (!c.lockPosZ) {
              const pzPos = maxLz - lz;
              if (pzPos < bestPen) {
                bestPen = pzPos;
                nlx = 0;
                nly = 0;
                nlz = pzPos;
              }
            }

            curX += nlx * cos + nlz * sin;
            curY += nly;
            curZ += -nlx * sin + nlz * cos;
            hit = true;
            passHit = true;
          }
        }
      }
      if (!passHit) break;
    }

    if (!hit) return false;
    out.set(curX - px, curY - py, curZ - pz);
    return out.lengthSq() > 1e-8;
  }

  private sanitizePointOutsideColliders(pt: THREE.Vector3, clearance: number): void {
    for (let pass = 0; pass < 2; pass++) {
      if (!this.sampleColliderPush(pt.x, pt.y, pt.z, clearance, _avoidPush)) break;
      pt.add(_avoidPush);
      if (_avoidPush.y >= -4) pt.y += 26;
    }
    const minSafe = this.safeMinY(pt.x, pt.z) + 28;
    if (pt.y < minSafe) pt.y = minSafe;
  }

  /**
   * Guarantee >= 400m of unobstructed sky directly ahead of a fresh spawn (Hoth icebergs, Scarif
   * palms / bunkers, Geonosis mesas & spires): lifts the spawn above the tallest terrain sampled
   * along the heading, then climbs over any collider found on the flight line.
   */
  private ensureClearSpawnAhead(pos: THREE.Vector3, yaw: number): void {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    let maxAheadGroundY = -Infinity;
    for (let i = 0; i < SPAWN_CLEAR_AHEAD_D.length; i++) {
      const d = SPAWN_CLEAR_AHEAD_D[i];
      maxAheadGroundY = Math.max(maxAheadGroundY, this.safeMinY(pos.x + fx * d, pos.z + fz * d));
    }
    pos.y = Math.max(pos.y, maxAheadGroundY + 62);
    for (let iter = 0; iter < 10; iter++) {
      let blocked = false;
      for (let i = 0; i < SPAWN_CLEAR_AHEAD_D.length; i++) {
        const d = SPAWN_CLEAR_AHEAD_D[i];
        if (this.sampleColliderPush(pos.x + fx * d, pos.y, pos.z + fz * d, 36, _avoidPush)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) break;
      pos.y += 32;
    }
    this.sanitizePointOutsideColliders(pos, 42);
    const ceiling = this.getArenaMaxY(pos.y) - 40;
    if (pos.y > ceiling) pos.y = Math.max(ceiling, maxAheadGroundY + 40);
  }

  private getArenaMaxY(y: number): number {
    if (this.mapId === 'scarif') return y > 1250 ? 3480 : 620;
    if (this.mapId === 'lucrehulk_dock') return 2550;
    if (this.mapId === 'endor_executor') return 2200;
    if (this.mapId === 'coruscant') return 710;
    if (this.mapId === 'death_star') return 490;
    if (this.mapId === 'cloud_city') return 460;
    return 375;
  }

  private accumulateAvoidProbe(
    pos: THREE.Vector3,
    dir: THREE.Vector3,
    dist: number,
    rad: number,
    weight: number,
    urg: number,
  ): number {
    const px = pos.x + dir.x * dist;
    const py = pos.y + dir.y * dist;
    const pz = pos.z + dir.z * dist;
    if (!this.sampleColliderPush(px, py, pz, rad, _avoidPush)) return 0;
    const len = _avoidPush.length();
    if (len <= 1e-4) return 0;
    const penBoost = 0.65 + Math.min(1.6, len / Math.max(8, rad));
    _avoidAccum.addScaledVector(_avoidPush, (weight * penBoost) / len);
    return clamp(urg * (0.72 + Math.min(0.5, len / Math.max(12, rad))), 0, 1);
  }

  /**
   * Checks collision against capital ship hulls, AT-ATs, Citadel tower, and Tipoca City domes.
   * Returns a push-out vector when colliding, or null when clear.
   */
  shipCollision(pos: THREE.Vector3, r: number): THREE.Vector3 | null {
    return this.sampleColliderPush(pos.x, pos.y, pos.z, r, _push) ? _push.clone() : null;
  }

  /**
   * Unscaled 1.0x local-space interior hangar bay voids for Fate of the Galaxy Clone Wars capital ships.
   * Carved out of fitted hull OBB slices so pilots can fly straight into and through the modeled 3D hangars
   * while preserving solid collision on hangar floors, ceilings, bulkheads, and exterior armor.
   */
  private static readonly FOTG_HANGAR_VOIDS: Record<
    string,
    readonly { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }[]
  > = {
    venator: [
      // Port-to-Starboard through-hull side hangar doorways
      { x0: -96.0, x1: 96.0, y0: -22.3, y1: -16.0, z0: -39.8, z1: -25.2 },
      // Vaulted central cross-hangar bay ceiling inside the side doors
      { x0: -26.5, x1: 26.5, y0: -22.3, y1: -10.2, z0: -39.8, z1: -25.2 },
      // Central longitudinal interior flight deck corridor (stepped ceiling follows sloping dorsal wedge)
      { x0: -6.2, x1: 6.2, y0: -22.3, y1: -10.5, z0: -48.0, z1: 0.0 },
      { x0: -6.2, x1: 6.2, y0: -22.3, y1: -12.4, z0: 0.0, z1: 55.0 },
      { x0: -6.0, x1: 6.0, y0: -22.3, y1: -15.4, z0: 55.0, z1: 142.0 },
      // Open ventral docking hangar bay underneath midship
      { x0: -9.5, x1: 9.5, y0: -46.0, y1: -26.2, z0: -26.0, z1: 8.0 },
      // Open fly-through corridor between twin dorsal bridge towers
      { x0: -4.6, x1: 4.6, y0: 22.5, y1: 44.0, z0: -102.0, z1: -44.0 },
    ],
    venator_republic: [
      // Open recessed dorsal hangar trench along the Republic Venator centerline spine (z = 18..196)
      { x0: -14.5, x1: 14.5, y0: -28.0, y1: -8.0, z0: 18.0, z1: 196.0 },
      // Open fly-through corridor between twin dorsal bridge towers
      { x0: -8.0, x1: 8.0, y0: 6.0, y1: 46.0, z0: -120.0, z1: -36.0 },
    ],
    dreadnaught: [
      // Open ventral midship carrier hangar bay
      { x0: -7.5, x1: 7.5, y0: -32.0, y1: -7.8, z0: -16.8, z1: 39.8 },
      // Forward roofed and floored inner hangar deck pocket
      { x0: -7.2, x1: 7.2, y0: -16.2, y1: -7.8, z0: 39.8, z1: 53.2 },
    ],
  };

  /**
   * Samples all solid hull Mesh vertices inside `shipRoot` in its yaw-aligned local meter frame
   * (skipping Sprites and MeshBasicMaterial indicator rings/halos/flares), carves open any modeled
   * 3D interior hangar bays, and registers tight longitudinal Z-sliced + vertical Y-banded OBBs.
   */
  private registerFittedShipColliders(
    mapId: AssaultMapId,
    shipRoot: THREE.Object3D,
    yaw: number,
    era?: AssaultEra,
    numZSlices = 8,
  ): void {
    shipRoot.updateMatrixWorld(true);
    const origin = new THREE.Vector3();
    shipRoot.getWorldPosition(origin);
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);

    type LocalBox = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
    const localVoids: LocalBox[] = [];
    const scaleProbe = new THREE.Vector3();
    const cornerProbe = new THREE.Vector3();

    // Dedicated exact polar collider builder for Lucrehulk-class battleships (hollow C-ring + central core sphere)
    // Measured raw GLB size 354.2 x 92.8 x 400.0, centered at (0,0,0), bow +Z, stern -Z.
    let lucrehulkObj: THREE.Object3D | null = null;
    shipRoot.traverse((obj) => {
      if (!lucrehulkObj && obj.userData?.fotgKey === 'lucrehulk') {
        lucrehulkObj = obj;
      }
    });
    if (lucrehulkObj) {
      const lh = lucrehulkObj as THREE.Object3D;
      lh.getWorldScale(scaleProbe);
      const sx = Math.abs(scaleProbe.x) || 1;
      const sy = Math.abs(scaleProbe.y) || 1;
      const sz = Math.abs(scaleProbe.z) || 1;
      const sRad = 0.5 * (sx + sz);
      const lhOrigin = new THREE.Vector3().set(0, 0, 0).applyMatrix4(lh.matrixWorld);
      const lhFwd = new THREE.Vector3().set(0, 0, 1).applyMatrix4(lh.matrixWorld).sub(lhOrigin);
      const lhYaw = Math.atan2(lhFwd.x, lhFwd.z);

      const pushLocalBox = (
        x0: number,
        x1: number,
        y0: number,
        y1: number,
        z0: number,
        z1: number,
      ) => {
        const cx = (x0 + x1) * 0.5;
        const cy = (y0 + y1) * 0.5;
        const cz = (z0 + z1) * 0.5;
        const wPos = new THREE.Vector3(cx, cy, cz).applyMatrix4(lh.matrixWorld);
        const hx = Math.abs(x1 - x0) * 0.5 * sx;
        const hy = Math.abs(y1 - y0) * 0.5 * sy;
        const hz = Math.abs(z1 - z0) * 0.5 * sz;
        this.mapColliders[mapId].push({
          pos: wPos,
          radius: Math.hypot(hx, hy, hz),
          kind: 'box',
          hx,
          hy,
          hz,
          yaw: lhYaw,
          era,
        });
      };

      // Central Core Sphere: 3 tight overlapping local OBBs approximating sphere r = 45
      pushLocalBox(-34, 34, -44, 44, -34, 34);
      pushLocalBox(-44, 44, -32, 32, -34, 34);
      pushLocalBox(-34, 34, -32, 32, -44, 44);

      // Aft Bridge Arm connecting core sphere to rear ring
      pushLocalBox(-22, 22, -21, 22, -148, -44);

      // Outer C-Ring: 18 oriented ring-arc OBBs spanning +20 deg to +340 deg (angle = atan2(x, z)),
      // leaving -20..+20 deg at +Z completely open as a forward docking C-mouth and r = 48..95 hollow bay.
      const arcCount = 18;
      const startRad = (20 * Math.PI) / 180;
      const spanRad = (320 * Math.PI) / 180;
      const dTheta = spanRad / arcCount;
      const rIn = 97;
      for (let i = 0; i < arcCount; i++) {
        const thetaMid = startRad + (i + 0.5) * dTheta;
        const thetaDeg = (thetaMid * 180) / Math.PI;
        const isStern = thetaDeg >= 155 && thetaDeg <= 205;
        const rOut = isStern ? 202 : 183;
        const y0 = isStern ? -34 : -27;
        const y1 = isStern ? 36 : 23;
        const rMid = 0.5 * (rIn + rOut);
        const yMid = 0.5 * (y0 + y1);
        const lx = Math.sin(thetaMid) * rMid;
        const lz = Math.cos(thetaMid) * rMid;
        const wPos = new THREE.Vector3(lx, yMid, lz).applyMatrix4(lh.matrixWorld);
        const isMouthTip = i === 0 || i === arcCount - 1;
        const tangHalf = rMid * Math.tan(dTheta * 0.5) * (isMouthTip ? 1.0 : 1.12);
        const radHalf = 0.5 * (rOut - rIn);
        const hx = tangHalf * sRad;
        const hy = 0.5 * (y1 - y0) * sy;
        const hz = radHalf * sRad;
        this.mapColliders[mapId].push({
          pos: wPos,
          radius: Math.hypot(hx, hy, hz),
          kind: 'box',
          hx,
          hy,
          hz,
          yaw: lhYaw + thetaMid,
          era,
        });
      }
      return;
    }

    const ptsX: number[] = [];
    const ptsY: number[] = [];
    const ptsZ: number[] = [];
    const vTmp = new THREE.Vector3();
    let minZ = Infinity;
    let maxZ = -Infinity;

    shipRoot.traverse((obj) => {
      const fotgKey = obj.userData?.fotgKey as string | undefined;
      if (fotgKey && StarshipAssaultMode.FOTG_HANGAR_VOIDS[fotgKey]) {
        obj.getWorldScale(scaleProbe);
        // Only carve fly-in hangars on full-scale capital warships (skip miniature escort frigate clones)
        if (Math.min(scaleProbe.x, scaleProbe.y, scaleProbe.z) >= 1.2) {
          for (const vd of StarshipAssaultMode.FOTG_HANGAR_VOIDS[fotgKey]) {
            let vx0 = Infinity, vx1 = -Infinity;
            let vy0 = Infinity, vy1 = -Infinity;
            let vz0 = Infinity, vz1 = -Infinity;
            for (let cx = 0; cx < 2; cx++) {
              for (let cy = 0; cy < 2; cy++) {
                for (let cz = 0; cz < 2; cz++) {
                  cornerProbe
                    .set(cx ? vd.x1 : vd.x0, cy ? vd.y1 : vd.y0, cz ? vd.z1 : vd.z0)
                    .applyMatrix4(obj.matrixWorld);
                  const dx = cornerProbe.x - origin.x;
                  const dy = cornerProbe.y - origin.y;
                  const dz = cornerProbe.z - origin.z;
                  const lx = dx * cos - dz * sin;
                  const lz = dx * sin + dz * cos;
                  if (lx < vx0) vx0 = lx;
                  if (lx > vx1) vx1 = lx;
                  if (dy < vy0) vy0 = dy;
                  if (dy > vy1) vy1 = dy;
                  if (lz < vz0) vz0 = lz;
                  if (lz > vz1) vz1 = lz;
                }
              }
            }
            localVoids.push({ x0: vx0, x1: vx1, y0: vy0, y1: vy1, z0: vz0, z1: vz1 });
          }
        }
      }

      if (!(obj as THREE.Mesh).isMesh || (obj as THREE.Sprite).isSprite) return;
      const m = obj as THREE.Mesh;
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      if (mat && (mat as THREE.MeshBasicMaterial).isMeshBasicMaterial) return;
      const posAttr = m.geometry?.attributes?.position as THREE.BufferAttribute | undefined;
      if (!posAttr || posAttr.count === 0) return;

      const stride = Math.max(1, Math.floor(posAttr.count / 900));
      const mw = m.matrixWorld;
      for (let i = 0; i < posAttr.count; i += stride) {
        vTmp.fromBufferAttribute(posAttr, i).applyMatrix4(mw);
        const dx = vTmp.x - origin.x;
        const dy = vTmp.y - origin.y;
        const dz = vTmp.z - origin.z;
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;
        ptsX.push(lx);
        ptsY.push(dy);
        ptsZ.push(lz);
        if (lz < minZ) minZ = lz;
        if (lz > maxZ) maxZ = lz;
      }
    });

    if (ptsZ.length < 4 || !(maxZ > minZ + 1)) return;

    const totalLen = maxZ - minZ;
    const slices = Math.max(3, Math.min(16, numZSlices));
    const sliceLen = totalLen / slices;
    const skinInset = 1.4;
    const rawBoxes: LocalBox[] = [];

    const pushCarvedLocalBox = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
      let pieces: LocalBox[] = [{ x0, x1, y0, y1, z0, z1 }];
      for (let vi = 0; vi < localVoids.length && pieces.length > 0; vi++) {
        const v = localVoids[vi];
        const next: LocalBox[] = [];
        for (let pi = 0; pi < pieces.length; pi++) {
          const b = pieces[pi];
          const ox0 = Math.max(b.x0, v.x0);
          const ox1 = Math.min(b.x1, v.x1);
          const oy0 = Math.max(b.y0, v.y0);
          const oy1 = Math.min(b.y1, v.y1);
          const oz0 = Math.max(b.z0, v.z0);
          const oz1 = Math.min(b.z1, v.z1);
          if (ox1 <= ox0 + 0.05 || oy1 <= oy0 + 0.05 || oz1 <= oz0 + 0.05) {
            next.push(b);
            continue;
          }
          if (oz0 - b.z0 > 0.2) next.push({ x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, z0: b.z0, z1: oz0 });
          if (b.z1 - oz1 > 0.2) next.push({ x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, z0: oz1, z1: b.z1 });
          if (oy0 - b.y0 > 0.2) next.push({ x0: b.x0, x1: b.x1, y0: b.y0, y1: oy0, z0: oz0, z1: oz1 });
          if (b.y1 - oy1 > 0.2) next.push({ x0: b.x0, x1: b.x1, y0: oy1, y1: b.y1, z0: oz0, z1: oz1 });
          if (ox0 - b.x0 > 0.2) next.push({ x0: b.x0, x1: ox0, y0: oy0, y1: oy1, z0: oz0, z1: oz1 });
          if (b.x1 - ox1 > 0.2) next.push({ x0: ox1, x1: b.x1, y0: oy0, y1: oy1, z0: oz0, z1: oz1 });
        }
        pieces = next;
      }

      for (let pi = 0; pi < pieces.length; pi++) {
        const p = pieces[pi];
        const rawHx = (p.x1 - p.x0) * 0.5;
        const rawHy = (p.y1 - p.y0) * 0.5;
        const rawHz = (p.z1 - p.z0) * 0.5;
        if (rawHx < 1.2 || rawHy < 1.0 || rawHz < 1.2) continue;
        rawBoxes.push(p);
      }
    };

    for (let s = 0; s < slices; s++) {
      const zA = minZ + s * sliceLen;
      const zB = zA + sliceLen;
      let syMin = Infinity, syMax = -Infinity;
      let sxMin = Infinity, sxMax = -Infinity;
      let count = 0;
      for (let i = 0; i < ptsZ.length; i++) {
        const z = ptsZ[i];
        if (z < zA - 0.4 || z > zB + 0.4) continue;
        const x = ptsX[i], y = ptsY[i];
        if (x < sxMin) sxMin = x;
        if (x > sxMax) sxMax = x;
        if (y < syMin) syMin = y;
        if (y > syMax) syMax = y;
        count++;
      }
      if (count === 0) continue;

      const sliceH = syMax - syMin;
      const bands = sliceH > 48 ? 3 : sliceH > 22 ? 2 : 1;
      if (bands === 1) {
        pushCarvedLocalBox(sxMin, sxMax, syMin, syMax, zA, zB);
      } else {
        const bandH = sliceH / bands;
        for (let b = 0; b < bands; b++) {
          const yA = syMin + b * bandH;
          const yB = yA + bandH;
          let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity, bn = 0;
          for (let i = 0; i < ptsZ.length; i++) {
            const z = ptsZ[i];
            if (z < zA - 0.4 || z > zB + 0.4) continue;
            const y = ptsY[i];
            if (y < yA - 0.4 || y > yB + 0.4) continue;
            const x = ptsX[i];
            if (x < bx0) bx0 = x;
            if (x > bx1) bx1 = x;
            if (y < by0) by0 = y;
            if (y > by1) by1 = y;
            bn++;
          }
          if (bn > 0) {
            pushCarvedLocalBox(bx0, bx1, by0, by1, zA, zB);
          }
        }
      }
    }

    const spanOverlap = (a0: number, a1: number, b0: number, b1: number) =>
      Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

    for (let i = 0; i < rawBoxes.length; i++) {
      const a = rawBoxes[i];
      const wX = a.x1 - a.x0;
      const wY = a.y1 - a.y0;
      const wZ = a.z1 - a.z0;
      let lockNegZ = false;
      let lockPosZ = false;
      let lockNegY = false;
      let lockPosY = false;

      for (let j = 0; j < rawBoxes.length; j++) {
        if (i === j) continue;
        const b = rawBoxes[j];
        const xCov = spanOverlap(a.x0, a.x1, b.x0, b.x1) >= wX * 0.78;
        if (!xCov) continue;
        const yCov = spanOverlap(a.y0, a.y1, b.y0, b.y1) >= wY * 0.78;
        if (yCov) {
          if (Math.abs(b.z1 - a.z0) < 2.4) lockNegZ = true;
          if (Math.abs(b.z0 - a.z1) < 2.4) lockPosZ = true;
        }
        const zCov = spanOverlap(a.z0, a.z1, b.z0, b.z1) >= wZ * 0.78;
        if (zCov) {
          if (Math.abs(b.y1 - a.y0) < 2.4) lockNegY = true;
          if (Math.abs(b.y0 - a.y1) < 2.4) lockPosY = true;
        }
      }

      // Never lock a collider face that borders an open hangar bay void, ensuring ships brushing
      // the hangar deck, ceiling, or bulkheads are always pushed back into the open hangar interior.
      for (let vi = 0; vi < localVoids.length; vi++) {
        const v = localVoids[vi];
        const xOv = spanOverlap(a.x0, a.x1, v.x0, v.x1) > 0.5;
        if (!xOv) continue;
        const zOv = spanOverlap(a.z0, a.z1, v.z0, v.z1) > 0.5;
        if (zOv) {
          if (Math.abs(a.y0 - v.y1) < 1.5) lockNegY = false;
          if (Math.abs(a.y1 - v.y0) < 1.5) lockPosY = false;
        }
        const yOv = spanOverlap(a.y0, a.y1, v.y0, v.y1) > 0.5;
        if (yOv) {
          if (Math.abs(a.z0 - v.z1) < 1.5) lockNegZ = false;
          if (Math.abs(a.z1 - v.z0) < 1.5) lockPosZ = false;
        }
      }

      const rawHx = wX * 0.5;
      const rawHy = wY * 0.5;
      const rawHz = wZ * 0.5;
      const hx = Math.max(Math.min(1.5, rawHx), rawHx - Math.min(skinInset, rawHx * 0.25));
      const hy = Math.max(Math.min(1.3, rawHy), rawHy - Math.min(skinInset * 0.75, rawHy * 0.25));
      const hz = Math.max(Math.min(1.5, rawHz), rawHz - 0.35);
      const clx = (a.x0 + a.x1) * 0.5;
      const cly = (a.y0 + a.y1) * 0.5;
      const clz = (a.z0 + a.z1) * 0.5;
      const wx = origin.x + clx * cos + clz * sin;
      const wy = origin.y + cly;
      const wz = origin.z - clx * sin + clz * cos;
      this.mapColliders[mapId].push({
        pos: new THREE.Vector3(wx, wy, wz),
        radius: Math.hypot(hx, hy, hz),
        kind: 'box',
        hx,
        hy,
        hz,
        yaw,
        era,
        lockNegY,
        lockPosY,
        lockNegZ,
        lockPosZ,
      });
    }
  }

  /**
   * Strut-accurate colliders for open lattice superstructures (Scarif Shield Gate): rasterizes every solid
   * triangle of `root` into a world-space XZ cell grid (yaw 0), records the vertical extent per cell, then
   * greedily merges occupied cells into boxes. Empty scaffold bays and apertures stay fully navigable.
   */
  private registerLatticeColliders(mapId: AssaultMapId, root: THREE.Object3D, cell: number, pad = 3, era?: AssaultEra): number {
    root.updateMatrixWorld(true);
    const occ = new Map<number, { y0: number; y1: number }>();
    const OFF = 4096;
    const key = (ix: number, iz: number) => (ix + OFF) * 8192 + (iz + OFF);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const mark = (x: number, y: number, z: number) => {
      const k = key(Math.floor(x / cell), Math.floor(z / cell));
      const e = occ.get(k);
      if (e) {
        if (y < e.y0) e.y0 = y;
        if (y > e.y1) e.y1 = y;
      } else {
        occ.set(k, { y0: y, y1: y });
      }
    };
    const step = cell * 0.45;
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || (obj as THREE.Sprite).isSprite) return;
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      if (mat && (mat as THREE.MeshBasicMaterial).isMeshBasicMaterial) return;
      const pos = m.geometry?.attributes?.position as THREE.BufferAttribute | undefined;
      if (!pos) return;
      const index = m.geometry.index;
      const triCount = index ? index.count / 3 : pos.count / 3;
      const mw = m.matrixWorld;
      for (let t = 0; t < triCount; t++) {
        const i0 = index ? index.getX(t * 3) : t * 3;
        const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
        a.fromBufferAttribute(pos, i0).applyMatrix4(mw);
        b.fromBufferAttribute(pos, i1).applyMatrix4(mw);
        c.fromBufferAttribute(pos, i2).applyMatrix4(mw);
        const maxEdge = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
        const n = Math.min(40, Math.max(1, Math.ceil(maxEdge / step)));
        for (let i = 0; i <= n; i++) {
          for (let j = 0; j <= n - i; j++) {
            const u = i / n;
            const v = j / n;
            const w = 1 - u - v;
            mark(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v);
          }
        }
      }
    });
    if (occ.size === 0) return 0;

    // Greedy merge: X runs per Z row, then stack identical runs along Z
    const rows = new Map<number, number[]>();
    for (const k of occ.keys()) {
      const ix = Math.floor(k / 8192) - OFF;
      const iz = (k % 8192) - OFF;
      let r = rows.get(iz);
      if (!r) rows.set(iz, (r = []));
      r.push(ix);
    }
    type Run = { x0: number; x1: number; z0: number; z1: number; y0: number; y1: number };
    const open = new Map<string, Run>();
    const done: Run[] = [];
    const zs = [...rows.keys()].sort((p, q) => p - q);
    let prevZ = Number.NaN;
    for (const iz of zs) {
      const xs = rows.get(iz)!.sort((p, q) => p - q);
      const runsThisRow: Run[] = [];
      let s = 0;
      while (s < xs.length) {
        let e = s;
        while (e + 1 < xs.length && xs[e + 1] === xs[e] + 1) e++;
        let y0 = Infinity;
        let y1 = -Infinity;
        for (let q = s; q <= e; q++) {
          const cc = occ.get(key(xs[q], iz))!;
          if (cc.y0 < y0) y0 = cc.y0;
          if (cc.y1 > y1) y1 = cc.y1;
        }
        runsThisRow.push({ x0: xs[s], x1: xs[e], z0: iz, z1: iz, y0, y1 });
        s = e + 1;
      }
      const nextOpen = new Map<string, Run>();
      for (const r of runsThisRow) {
        const id = `${r.x0}:${r.x1}`;
        const prev = iz === prevZ + 1 ? open.get(id) : undefined;
        if (prev && Math.abs(prev.y0 - r.y0) < cell * 0.6 && Math.abs(prev.y1 - r.y1) < cell * 0.6) {
          prev.z1 = iz;
          prev.y0 = Math.min(prev.y0, r.y0);
          prev.y1 = Math.max(prev.y1, r.y1);
          nextOpen.set(id, prev);
          open.delete(id);
        } else {
          nextOpen.set(id, r);
        }
      }
      for (const r of open.values()) done.push(r);
      open.clear();
      for (const [id, r] of nextOpen) open.set(id, r);
      prevZ = iz;
    }
    for (const r of open.values()) done.push(r);

    for (const r of done) {
      const hx = ((r.x1 - r.x0 + 1) * cell) * 0.5 + pad * 0.5;
      const hz = ((r.z1 - r.z0 + 1) * cell) * 0.5 + pad * 0.5;
      const hy = Math.max(2.5, (r.y1 - r.y0) * 0.5 + pad);
      this.mapColliders[mapId].push({
        pos: new THREE.Vector3((r.x0 + r.x1 + 1) * 0.5 * cell, (r.y0 + r.y1) * 0.5, (r.z0 + r.z1 + 1) * 0.5 * cell),
        radius: Math.hypot(hx, hy, hz),
        kind: 'box',
        hx,
        hy,
        hz,
        yaw: 0,
        era,
      });
    }
    return done.length;
  }

  // ==========================================================================
  // Player Deployment & Respawning
  // ==========================================================================

  private getFactionSpawn(faction: AssaultFaction): { x: number; y: number; z: number; yaw: number } {
    const isAlliance = faction === 'alliance';
    switch (this.mapId) {
      case 'coruscant':
        return isAlliance
          ? { x: 0, y: 355, z: 1520, yaw: Math.PI }
          : { x: 0, y: 355, z: -1520, yaw: 0 };
      case 'hoth':
        return isAlliance
          ? { x: 0, y: 270, z: -960, yaw: 0 }
          : { x: 0, y: 245, z: 1080, yaw: Math.PI };
      case 'scarif':
        // All starfighters spawn high in Scarif Orbit (y = 2,640+ m) above the planetary deflector shield!
        return isAlliance
          ? { x: 0, y: 2640, z: 1580, yaw: Math.PI }
          : { x: 0, y: 2660, z: -1640, yaw: 0 };
      case 'kamino':
        return isAlliance
          ? { x: 0, y: 125, z: 780, yaw: Math.PI }
          : { x: 0, y: 130, z: -780, yaw: 0 };
      case 'death_star':
        return isAlliance
          ? { x: 0, y: 105, z: 1580, yaw: Math.PI }
          : { x: 0, y: 220, z: -1540, yaw: 0 };
      case 'cloud_city':
        return isAlliance
          ? { x: 40, y: 175, z: 860, yaw: Math.PI }
          : { x: -40, y: 185, z: -860, yaw: 0 };
      case 'geonosis':
        return isAlliance
          ? { x: 0, y: 155, z: 790, yaw: Math.PI }
          : { x: 0, y: 175, z: -840, yaw: 0 };
      case 'lucrehulk_dock':
        return isAlliance
          ? { x: -320, y: 520, z: 2850, yaw: Math.PI }
          : { x: 260, y: 420, z: -2750, yaw: 0 };
      case 'endor_executor':
        return isAlliance
          ? { x: -240, y: 310, z: 2280, yaw: Math.PI }
          : { x: 240, y: 310, z: -2150, yaw: 0 };
    }
  }

  private getShipForVariant(variant: ShipVariant): Ship {
    let target = this.game.ships.find((s) => s.variant === variant);
    if (!target) {
      target = this.ownedFallbackShips[variant];
      if (!target) {
        // Fallback if variant wasn't pre-created in Game
        const ShipCtor = this.game.ships[0].constructor as new (
          g: Game,
          x: number,
          z: number,
          yaw: number,
          v: ShipVariant,
        ) => Ship;
        target = new ShipCtor(this.game, 0, 0, 0, variant);
        this.game.ships.push(target);
        this.ownedFallbackShips[variant] = target;
      }
    }
    return target;
  }

  isShipAvailable(variant: ShipVariant): boolean {
    if (!isUniqueHeroShip(variant)) return true;
    return !this.claimedHeroShips.has(variant);
  }

  getDefaultStandardVariant(faction: AssaultFaction = this.playerFaction): ShipVariant {
    const pool = getCanonNpcShipPool(this.mapId, faction);
    if (pool.length > 0) return pool[0];
    if (this.era === 'clone_wars') {
      return asShipVariant(faction === 'alliance' ? 'arc170' : 'vulture');
    }
    return asShipVariant(faction === 'alliance' ? 'starfighter' : 'tie_fighter');
  }

  requestPlayerShipSwitch(): boolean {
    if (!this.active || this.winner || this.awaitingShipSelect) return false;
    // Free redeploy during the opening 10s hero-claim window; costs 1 ticket mid-match while alive
    if (this.elapsed >= HERO_CLAIM_DELAY_SEC && !this.playerDeadHandled) {
      if (this.getTickets(this.playerFaction) <= 1) {
        this.game.hud?.toast('Not enough reinforcements to redeploy', '#ffb060');
        return false;
      }
      this.deductTicket(this.playerFaction, 1);
    }
    if (this.game.activeShip) {
      this.game.activeShip.occupied = false;
      this.game.activeShip.group.visible = false;
    }
    this.respawnTimer = 0;
    this.awaitingShipSelect = true;
    this.game.onAssaultRespawnReady?.(this.getStatus());
    return true;
  }

  private deployPlayerShip(variant: ShipVariant): void {
    const resolved = this.isShipAvailable(variant)
      ? variant
      : this.getDefaultStandardVariant(this.playerFaction);
    this.playerVariant = resolved;
    this.ensurePlayerShipStat(resolved);
    if (isUniqueHeroShip(resolved)) {
      this.claimedHeroShips.add(resolved);
    }
    this.syncGeonosisDelta7Uniqueness();
    const sp =
      this.mapId === 'hoth' && resolved === 'snowspeeder' && this.playerFaction === 'alliance'
        ? { x: 0, y: 108, z: -315, yaw: 0 }
        : this.getFactionSpawn(this.playerFaction);
    // Stage player 115m behind their friendly AI wave so lightspeed reversion surveys the approaching fleet ahead
    const spawnPos = _v7.set(
      sp.x - Math.sin(sp.yaw) * 115,
      sp.y,
      sp.z - Math.cos(sp.yaw) * 115,
    );
    spawnPos.y = Math.max(spawnPos.y, this.safeMinY(spawnPos.x, spawnPos.z) + 46);
    this.sanitizePointOutsideColliders(spawnPos, 42);
    this.ensureClearSpawnAhead(spawnPos, sp.yaw);
    const ship = this.getShipForVariant(resolved);

    // Hide all other player ships so only the chosen craft flies
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }

    this.game.activeShip = ship;
    ship.occupied = true;
    ship.isSecondaryPlayer = false;
    ship.boltTeam = 'player';
    if (this.splitInputs) {
      ship.inputOverride = this.splitInputs.p1;
    }
    ship.setLivery(this.getFiresprayLivery());
    ship.placeFlying(spawnPos.x, spawnPos.y, spawnPos.z, sp.yaw, 80);

    const p = this.game.player;
    if (p) {
      p.dead = false;
      p.health = 100;
      p.mode = 'ship';
      p.avatar.saber.on = false;
      p.avatar.setVisible(false);
      p.pos.copy(ship.pos);
    }

    // Snap camera smoothly behind ship so there's zero disorienting whip on spawn
    if (this.game.camera) {
      this.game.cam?.resetUp();
      const cd = ship.spec.camDist;
      const ch = ship.spec.camHeight;
      const backX = spawnPos.x - Math.sin(sp.yaw) * cd;
      const backZ = spawnPos.z - Math.cos(sp.yaw) * cd;
      this.game.camera.position.set(backX, spawnPos.y + ch, backZ);
      this.game.camera.lookAt(spawnPos.x + Math.sin(sp.yaw) * 44, spawnPos.y + ch * 0.25, spawnPos.z + Math.cos(sp.yaw) * 44);
    }

    // 1s lightspeed tunnel flight followed by the realspace reversion exit animation (atmospheric airspeeders deploy directly from hangar!)
    if (resolved !== 'snowspeeder' && resolved !== 'cloud_car' && this.splitscreenMode === 'off') {
      const firstArrival = this.elapsed < 0.1;
      // The opening jump runs slightly longer so the wingmen beside the player read clearly inside the tunnel
      this.game.hyperspace?.trigger(firstArrival ? 1.7 : 1.02, 0.72);
      if (firstArrival && this.game.hyperspace) this.assignArrivalWingmen(ship);
    }
  }

  private clearSplitscreenState(): void {
    if (this.game.activeShip) {
      this.game.activeShip.inputOverride = undefined;
    }
    for (const v of Object.keys(this.ownedP2Ships) as ShipVariant[]) {
      const s = this.ownedP2Ships[v];
      if (s) {
        s.occupied = false;
        s.inputOverride = undefined;
        s.group.visible = false;
        if (s.cockpitRoot) s.cockpitRoot.visible = false;
      }
    }
    this.p2Ship = null;
    this.p2Kills = 0;
    this.p2Deaths = 0;
    this.p2RespawnTimer = 0;
    this.p2DeadHandled = false;
    this.splitInputs = null;
  }

  private getSecondaryCoopVariant(faction: AssaultFaction, p1Variant: ShipVariant): ShipVariant {
    const candidates = getCanonMapShips(this.era, faction, this.mapId);
    const diff = candidates.find((c) => c.variant !== p1Variant && !isUniqueHeroShip(c.variant));
    return diff ? diff.variant : this.getDefaultStandardVariant(faction);
  }

  private getP2ShipForVariant(variant: ShipVariant): Ship {
    let target = this.ownedP2Ships[variant];
    if (!target) {
      const ShipCtor = this.game.ships[0].constructor as new (
        g: Game,
        x: number,
        z: number,
        yaw: number,
        v: ShipVariant,
      ) => Ship;
      target = new ShipCtor(this.game, 0, 0, 0, variant);
      target.isSecondaryPlayer = true;
      target.boltTeam = 'p2';
      this.ownedP2Ships[variant] = target;
    }
    return target;
  }

  private deployP2Ship(variant: ShipVariant): void {
    const resolved =
      isUniqueHeroShip(variant) && this.claimedHeroShips.has(variant)
        ? this.getDefaultStandardVariant(this.p2Faction)
        : variant;
    this.p2Variant = resolved;
    if (isUniqueHeroShip(resolved)) {
      this.claimedHeroShips.add(resolved);
    }
    this.syncGeonosisDelta7Uniqueness();

    for (const v of Object.keys(this.ownedP2Ships) as ShipVariant[]) {
      const s = this.ownedP2Ships[v];
      if (s) {
        s.occupied = false;
        s.group.visible = false;
        if (s.cockpitRoot) s.cockpitRoot.visible = false;
      }
    }

    const sp =
      this.mapId === 'hoth' && resolved === 'snowspeeder' && this.p2Faction === 'alliance'
        ? { x: 24, y: 112, z: -315, yaw: 0 }
        : this.getFactionSpawn(this.p2Faction);

    const lateralOffset = this.splitscreenMode === 'coop' ? 30 : 0;
    const rightX = -Math.cos(sp.yaw);
    const rightZ = Math.sin(sp.yaw);
    const spawnPos = _v7.set(
      sp.x - Math.sin(sp.yaw) * 115 + rightX * lateralOffset,
      sp.y + (this.splitscreenMode === 'coop' ? 6 : 0),
      sp.z - Math.cos(sp.yaw) * 115 + rightZ * lateralOffset,
    );
    spawnPos.y = Math.max(spawnPos.y, this.safeMinY(spawnPos.x, spawnPos.z) + 46);
    this.sanitizePointOutsideColliders(spawnPos, 42);
    this.ensureClearSpawnAhead(spawnPos, sp.yaw);

    const p2 = this.getP2ShipForVariant(resolved);
    p2.isSecondaryPlayer = true;
    p2.boltTeam = 'p2';
    p2.inputOverride = this.splitInputs?.p2;
    p2.occupied = true;
    p2.group.visible = true;
    p2.setLivery(this.getFiresprayLivery());
    p2.placeFlying(spawnPos.x, spawnPos.y, spawnPos.z, sp.yaw, 80);
    this.p2Ship = p2;

    if (this.game.camera2) {
      this.game.cam2?.resetUp();
      const cd = p2.spec.camDist;
      const ch = p2.spec.camHeight;
      const backX = spawnPos.x - Math.sin(sp.yaw) * cd;
      const backZ = spawnPos.z - Math.cos(sp.yaw) * cd;
      this.game.camera2.position.set(backX, spawnPos.y + ch, backZ);
      this.game.camera2.lookAt(
        spawnPos.x + Math.sin(sp.yaw) * 44,
        spawnPos.y + ch * 0.25,
        spawnPos.z + Math.cos(sp.yaw) * 44,
      );
    }
  }

  private applyP2ArenaConstraints(ship: Ship, dt: number): void {
    if (ship.towing) return;
    const px = ship.pos.x;
    const py = ship.pos.y;
    const pz = ship.pos.z;

    if (this.mapId === 'death_star' && py < 0) {
      const absX = Math.abs(px);
      if (absX > DS_TRENCH_HALF_W - 3.5 && absX < DS_TRENCH_HALF_W + 14) {
        const sign = px >= 0 ? 1 : -1;
        ship.pos.x = lerp(px, sign * (DS_TRENCH_HALF_W - 4.2), Math.min(1, dt * 16));
      }
      if (py < DS_TRENCH_DEPTH + 3.2 && Math.abs(ship.pos.x) < DS_TRENCH_HALF_W - 2 && ship.forward.y > -0.45) {
        ship.pos.y = lerp(py, DS_TRENCH_DEPTH + 4.0, Math.min(1, dt * 10));
      }
    }
    if (this.enforcePlanetaryShield(ship, dt)) return;

    const push = this.shipCollision(ship.pos, 3.4);
    if (push) {
      ship.pos.add(push.multiplyScalar(1.35));
      ship.speed = Math.max(32, ship.speed * 0.55);
      ship.damage(16);
      this.game.fx.burst(ship.pos, 0x80dcff, 14, 10, { life: 0.3, gravity: 0 });
    }

    const radial = Math.hypot(px, pz);
    const maxRadial =
      this.mapId === 'lucrehulk_dock'
        ? 3800
        : this.mapId === 'endor_executor'
          ? 3200
          : this.mapId === 'scarif'
            ? 3400
            : this.mapId === 'death_star'
              ? 2150
              : this.mapId === 'coruscant'
                ? 1850
                : this.mapId === 'hoth'
                  ? 1750
                  : this.mapId === 'geonosis'
                    ? 1550
                    : this.mapId === 'cloud_city'
                      ? 1350
                      : 1020;
    if (radial > maxRadial) {
      _v1.set(-px, 0, -pz).normalize();
      _m4.lookAt(_v2.set(0, 0, 0), _v1.negate(), _upAxis);
      ship.q.slerp(_q1.setFromRotationMatrix(_m4), 1 - Math.exp(-2.2 * dt));
    }
    const maxAlt = this.mapId === 'scarif' ? 3750 : this.mapId === 'lucrehulk_dock' ? 2600 : this.mapId === 'endor_executor' ? 2200 : this.mapId === 'death_star' ? 920 : this.mapId === 'hoth' ? 780 : 680;
    if (this.mapId === 'coruscant' || this.mapId === 'lucrehulk_dock' || this.mapId === 'endor_executor') {
      const minFloorY = this.mapId === 'lucrehulk_dock' || this.mapId === 'endor_executor' ? -1200 : -220;
      if (py < minFloorY) ship.pos.y = lerp(py, minFloorY + 5, Math.min(1, dt * 3));
      else if (py > maxAlt) ship.pos.y = lerp(py, maxAlt - 5, Math.min(1, dt * 3));
    } else if (this.mapId === 'cloud_city') {
      if (py < -26) ship.pos.y = lerp(py, -24, Math.min(1, dt * 5.5));
      else if (py > maxAlt) ship.pos.y = lerp(py, maxAlt - 5, Math.min(1, dt * 2.5));
    } else if (py > maxAlt) {
      ship.pos.y = lerp(py, maxAlt - 5, Math.min(1, dt * 2.5));
    }
  }

  /** Synchronize camera-centered skyboxes and ocean/cloud shader eye positions for multi-viewport (Splitscreen / VR). */
  syncSkyboxesToCamera(cam: THREE.Camera): void {
    const pos = cam.position;
    if (this.coruscantSkyboxGroup) this.coruscantSkyboxGroup.position.copy(pos);
    if (this.lucrehulkDockSkyboxGroup) this.lucrehulkDockSkyboxGroup.position.copy(pos);
    if (this.endorSkyboxGroup) this.endorSkyboxGroup.position.copy(pos);
    if (this.deathStarSkyboxGroup) this.deathStarSkyboxGroup.position.copy(pos);
    if (this.cloudCitySkyboxGroup) this.cloudCitySkyboxGroup.position.copy(pos);
    if (this.kaminoSkyDome) this.kaminoSkyDome.position.copy(pos);
    if (this.hothSkyDome) this.hothSkyDome.position.set(pos.x, 0, pos.z);
    if (this.geonosisSkyDome) this.geonosisSkyDome.position.set(pos.x, 0, pos.z);
    this.geonosisDustCam.value.copy(pos);
    if (this.scarifSkyDome) this.scarifSkyDome.position.copy(pos);
    if (this.scarifSpaceStars) this.scarifSpaceStars.position.copy(pos);
    if (this.scarifOceanUniforms) this.scarifOceanUniforms.uCameraPos.value.copy(pos);
    if (this.kaminoOceanUniforms) this.kaminoOceanUniforms.uCameraPos.value.copy(pos);
    if (this.cloudCitySeaUniforms) this.cloudCitySeaUniforms.uCameraPos.value.copy(pos);
    if (this.cloudCityTowerUniforms) this.cloudCityTowerUniforms.uCameraPos.value.copy(pos);
  }

  deployRespawnShip(variant: ShipVariant): void {
    if (!this.active || this.winner) return;
    this.playerVariant = variant;
    this.awaitingShipSelect = false;
    this.respawnTimer = 0;
    this.playerDeadHandled = false;
    this.deployPlayerShip(this.playerVariant);
  }

  private respawnPlayer(): void {
    this.awaitingShipSelect = false;
    this.playerDeadHandled = false;
    this.deployPlayerShip(this.playerVariant);
  }

  // ==========================================================================
  // Ticket & Victory Management
  // ==========================================================================

  private getTickets(faction: AssaultFaction): number {
    return faction === 'alliance' ? this.allianceTickets : this.empireTickets;
  }

  private deductTicket(faction: AssaultFaction, amount: number): void {
    if (this.winner) return;
    if (faction === 'alliance') {
      this.allianceTickets = Math.max(0, this.allianceTickets - amount);
    } else {
      this.empireTickets = Math.max(0, this.empireTickets - amount);
    }
  }

  private checkVictory(): void {
    if (this.winner) return;
    if (this.allianceTickets <= 0) {
      this.winner = 'empire';
    } else if (this.empireTickets <= 0) {
      this.winner = 'alliance';
    }
    if (this.winner && !this.matchEndFired) {
      this.matchEndFired = true;
      this.awaitingShipSelect = false;
      this.respawnTimer = 0;
      const won = this.winner === this.playerFaction;
      const victorName = this.getFactionDisplayName(this.winner).toUpperCase();
      this.game.hud?.toast(
        won ? `VICTORY: ${victorName} CONTROLS THE SECTOR!` : `DEFEAT: ${victorName} OVERRAN THE SECTOR`,
        won ? '#5ef59a' : '#ff5656',
      );
      this.game.input?.rumble(450, won ? 0.45 : 0.75, won ? 0.65 : 0.9);
      if (won) {
        this.game.hud?.flare('#66f0ff', 0.65, 0.5, 0.45, 0.7);
      }
      this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.6) : this.game.audio.explosion();
      this.onMatchEnd?.(this.getStatus());
    }
  }

  private isEndorBridgeShielded(): boolean {
    return this.mapId === 'endor_executor' && this.endorShieldDomeObjs.some((d) => d.alive);
  }

  private isObjectiveShielded(o: AssaultObjective): boolean {
    if (this.mapId === 'scarif' && this.scarifShieldActive && o.pos.y < SCARIF_SHIELD_Y - 25) return true;
    if (this.mapId === 'endor_executor' && o.id === 'endor-executor-bridge' && this.isEndorBridgeShielded()) return true;
    if (this.mapId === 'lucrehulk_dock' && o.id.startsWith('lucrehulk-core-')) {
      for (let i = 0; i < this.lucrehulkDockTiers.length; i++) {
        const t = this.lucrehulkDockTiers[i];
        if (t.coreObj === o) return t.relayObj.alive;
      }
    }
    if (this.mapId === 'coruscant') {
      for (let i = 0; i < this.coruscantHeroFlagships.length; i++) {
        const fs = this.coruscantHeroFlagships[i];
        if (fs.bridgeObj === o) return fs.shieldObj.alive;
      }
    }
    return false;
  }

  private onObjectiveShieldDeflect(obj: AssaultObjective, hitPos: THREE.Vector3, isMissile: boolean): void {
    if (obj.id === 'endor-executor-bridge') {
      this.onEndorBridgeShieldDeflect(hitPos, isMissile);
      return;
    }
    if (this.mapId === 'lucrehulk_dock' && obj.id.startsWith('lucrehulk-core-')) {
      for (let i = 0; i < this.lucrehulkDockTiers.length; i++) {
        const t = this.lucrehulkDockTiers[i];
        if (t.coreObj === obj) {
          t.shieldFlashT = 0.42;
          t.shieldMat.color.setHex(0xd8ffff);
          t.shieldMat.opacity = 0.88;
          break;
        }
      }
      this.game.fx.burst(hitPos, 0x58f4ff, isMissile ? 28 : 14, 15, { life: 0.34, gravity: 0 });
      this.game.fx.flash(hitPos, 0x6ef6ff, isMissile ? 9.0 : 4.5, 0.18);
      if (this.lucrehulkShieldToastCD <= 0) {
        this.lucrehulkShieldToastCD = 2.8;
        this.game.hud?.toast('DESTROY RING POWER RELAY FIRST!', '#66f0ff');
      }
      return;
    }
    if (this.mapId === 'coruscant') {
      let msg = 'DESTROY BRIDGE SHIELD DOMES FIRST!';
      for (let i = 0; i < this.coruscantHeroFlagships.length; i++) {
        const fs = this.coruscantHeroFlagships[i];
        if (fs.bridgeObj === obj) {
          fs.shieldFlashT = 0.42;
          fs.bridgeShieldMat.color.setHex(0xd8ffff);
          fs.bridgeShieldMat.opacity = 0.88;
          msg = fs.shieldToastMsg;
          break;
        }
      }
      this.game.fx.burst(hitPos, 0x58f4ff, isMissile ? 28 : 14, 15, { life: 0.34, gravity: 0 });
      this.game.fx.flash(hitPos, 0x6ef6ff, isMissile ? 9.0 : 4.5, 0.18);
      if (this.coruscantShieldToastCD <= 0) {
        this.coruscantShieldToastCD = 2.8;
        this.game.hud?.toast(msg, '#66f0ff');
      }
    }
  }

  private triggerScarifShieldImpact(wx: number, wz: number, strength = 1.0): void {
    if (this.scarifPlanetaryShieldUniforms) {
      this.scarifPlanetaryShieldUniforms.uImpact.value.set(wx, wz, this.elapsed, strength);
    }
  }

  /**
   * Enforces the planet-spanning Scarif deflector shield (across all X and Z, impossible to fly around!)
   * until all 4 Orbital Shield Gate Generator parts have been destroyed.
   */
  enforcePlanetaryShield(ship: Ship, dt: number): boolean {
    if (!this.active || this.mapId !== 'scarif' || !this.scarifShieldActive) return false;
    const minShipY = SCARIF_SHIELD_Y + 4.4;
    if (ship.pos.y >= minShipY) return false;

    ship.pos.y = minShipY;
    this.triggerScarifShieldImpact(ship.pos.x, ship.pos.z, 1.0);

    // Smoothly deflect nose upward away from the planetary shield plane so the player skims/ricochets cleanly
    const fwd = ship.forward;
    if (fwd.y < 0.14) {
      const hx = fwd.x;
      const hz = fwd.z;
      const hLen = Math.hypot(hx, hz) || 1;
      _v5.set((hx / hLen) * 0.96, 0.24, (hz / hLen) * 0.96).normalize();
      _m4.lookAt(_v6.set(0, 0, 0), _v5.negate(), _upAxis);
      ship.q.slerp(_q1.setFromRotationMatrix(_m4), 1 - Math.exp(-9 * Math.max(dt, 1 / 60)));
    }

    if (this.scarifShieldHitCD <= 0) {
      this.scarifShieldHitCD = 0.55;
      ship.speed = Math.max(36, ship.speed * 0.72);
      ship.damage(8);
      _v5.set(ship.pos.x, SCARIF_SHIELD_Y + 1.0, ship.pos.z);
      this.game.fx.burst(_v5, 0x58f2ff, 22, 14, { life: 0.36, gravity: 0 });
      this.game.input?.rumble(150, 0.45, 0.65);
    }
    if (this.scarifShieldToastCD <= 0) {
      this.scarifShieldToastCD = 3.6;
      const rem = this.scarifGateGenObjs.filter((o) => o.alive).length;
      this.game.hud?.toast(
        `Planetary Shield spans Scarif - destroy Shield Gate parts (${rem} left) to descend!`,
        '#6ef0ff',
      );
    }
    return true;
  }

  private onScarifGateGeneratorDestroyed(): void {
    const rem = this.scarifGateGenObjs.filter((o) => o.alive).length;
    if (rem > 0) {
      this.game.hud?.toast(
        `Shield Gate Generator destroyed (${this.scarifGateGenObjs.length - rem}/${this.scarifGateGenObjs.length}) - ${rem} left to collapse planetary shield!`,
        '#72f4ff',
      );
      return;
    }
    if (!this.scarifShieldActive) return;

    // All 4 Shield Gate Generator parts destroyed -> BLOW UP THE SHIELD GATE & SHUT DOWN PLANETARY SHIELD!
    this.scarifShieldActive = false;
    if (this.scarifPlanetaryShieldMesh) {
      this.scarifPlanetaryShieldMesh.visible = false;
    }
    if (this.scarifShieldGateGroup) {
      // Gentle list only: the strut-accurate lattice colliders stay valid on the crippled 2.5 km superstructure
      this.scarifShieldGateGroup.rotation.set(0.018, 0.03, 0.024);
    }

    // Colossal chain-reaction orbital detonations & FotG hull debris across the 2.5 km Shield Gate superstructure
    const blastPts: [number, number, number, number][] = [
      [0, SCARIF_SHIELD_Y + 40, -240, 7.2],
      [-775, SCARIF_SHIELD_Y + 95, -765, 6.0],
      [790, SCARIF_SHIELD_Y + 95, -765, 6.0],
      [-790, SCARIF_SHIELD_Y + 80, 285, 6.0],
      [775, SCARIF_SHIELD_Y + 80, 285, 6.0],
      [0, SCARIF_SHIELD_Y + 60, -850, 6.4],
      [0, SCARIF_SHIELD_Y + 60, 370, 6.4],
    ];
    for (const [bx, by, bz, sc] of blastPts) {
      _v5.set(bx, by, bz);
      this.game.fx.explosion(_v5, sc);
      this.game.fx.flash(_v5, 0x8cf6ff, 44, 0.85);
      this.game.debris?.burst(_v5, 8, 2.8, 78);
      this.game.fx.burst(_v5, 0xff8c30, 55, 48, { life: 1.6, gravity: 0, drag: 1.1 });
      this.game.fx.burst(_v5, 0x64f2ff, 35, 38, { life: 1.2, gravity: 0, drag: 1.4 });
    }
    this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(2.2) : this.game.audio.explosion();
    this.game.input?.rumble(540, 0.85, 1.0);
    this.game.hud?.flare('#66f4ff', 0.92, 0.5, 0.48, 0.85);
    this.game.hud?.toast('SCARIF SHIELD GATE BLOWN UP - DIVE INTO ATMOSPHERE!', '#5ef8c8');

    // Unlock tropical archipelago & Citadel objectives and send half the AI squadrons diving from orbit through the atmosphere!
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (!f.slotActive || !f.alive) continue;
      if (i % 2 === 0) {
        f.retargetT = 0.05;
        f.aiState = 'reposition';
        f.stateT = 8.5;
        const tx = (this.rnd() - 0.5) * 1150;
        const tz = (this.rnd() - 0.5) * 920;
        f.waypoint.set(tx, 150 + this.rnd() * 165, tz);
      }
    }
    this.rebuildTargets();
  }

  private rebuildTargets(): void {
    this.targets.length = 0;
    const enemyFaction: AssaultFaction = this.playerFaction === 'alliance' ? 'empire' : 'alliance';

    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (f.slotActive && f.alive && f.faction === enemyFaction) {
        this.targets.push(f);
      }
    }
    const objs = this.mapObjectives[this.mapId] ?? [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (o.era && o.era !== this.era) continue;
      if (this.isObjectiveShielded(o)) continue;
      const isGatePart = o.id.startsWith('scarif-gate-gen-');
      if (o.alive && (o.faction === enemyFaction || (isGatePart && this.scarifShieldActive))) {
        this.targets.push(o);
      }
    }
  }

  // ==========================================================================
  // Atmosphere Configuration per Map (called via scene.onBeforeRender too!)
  // ==========================================================================

  private syncAssaultShadowFrustum(mode: 'none' | 'death_star' | 'hoth' | 'scarif' | 'coruscant' | 'kamino' | 'cloud_city' | 'geonosis' | 'lucrehulk_dock' | 'endor_executor'): void {
    const sun = this.game.world?.sun;
    const q = this.game.isQualityGraphics;
    if (!sun || (this.deathStarShadowMode === mode && this.lastShadowQuality === q)) return;
    const sc = sun.shadow.camera;
    if (mode !== 'none') {
      // In PC Quality mode (2048x2048 shadow map), use a tight 165-190 m follow-cam frustum (~16 cm precision at 4x faster rasterization!)
      // so Star Destroyer bridges, Venator trenches, TIE solar panels, and X-Wing S-foils cast razor-sharp Battlefront shadows!
      const ext = q
        ? (mode === 'death_star' ? 165 : mode === 'coruscant' || mode === 'lucrehulk_dock' || mode === 'endor_executor' ? 185 : 190)
        : (mode === 'hoth' || mode === 'geonosis' ? 420 : mode === 'coruscant' || mode === 'kamino' || mode === 'lucrehulk_dock' || mode === 'endor_executor' ? 385 : 460);
      sc.left = -ext;
      sc.right = ext;
      sc.top = ext;
      sc.bottom = -ext;
      sc.near = 25;
      sc.far = 2250;
      sun.shadow.bias = q ? -0.00018 : -0.00048;
      sun.shadow.normalBias = q ? 0.042 : 0.24;
      sc.updateProjectionMatrix();
    } else {
      sc.left = -this.savedShadowExtent;
      sc.right = this.savedShadowExtent;
      sc.top = this.savedShadowExtent;
      sc.bottom = -this.savedShadowExtent;
      sc.near = this.savedShadowNear;
      sc.far = this.savedShadowFar;
      sun.shadow.bias = this.savedShadowBias;
      sun.shadow.normalBias = this.savedShadowNormalBias;
      sc.updateProjectionMatrix();
    }
    this.deathStarShadowMode = mode;
    this.lastShadowQuality = q;
  }

  /** Center directional shadow camera ahead of the active camera (snapped to texel grid) and place sun 980 m upstream. */
  private positionFollowSun(
    sun: THREE.DirectionalLight,
    dirX: number,
    dirY: number,
    dirZ: number,
    renderCam?: THREE.Camera,
  ): void {
    const cam = renderCam ?? this.game.camera;
    if (cam) {
      cam.getWorldDirection(_v1);
      const lead = this.game.isQualityGraphics ? 62 : 95;
      let tx = cam.position.x + _v1.x * lead;
      let ty = cam.position.y + _v1.y * lead;
      let tz = cam.position.z + _v1.z * lead;
      const snap = this.game.isQualityGraphics ? 1.0 : 2.5;
      tx = Math.round(tx / snap) * snap;
      ty = Math.round(ty / snap) * snap;
      tz = Math.round(tz / snap) * snap;
      sun.target.position.set(tx, ty, tz);
    }
    const len = Math.hypot(dirX, dirY, dirZ) || 1;
    const dist = 980;
    const tp = sun.target.position;
    sun.position.set(
      tp.x + (dirX / len) * dist,
      tp.y + (dirY / len) * dist,
      tp.z + (dirZ / len) * dist,
    );
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
  }

  private applyMapAtmosphere(renderCam?: THREE.Camera): void {
    const activeCam = renderCam ?? this.game.camera;
    const scene = this.game.scene;
    const world = this.game.world;
    const isQ = this.game.isQualityGraphics;
    const isMob = this.game.isMobileGraphics;
    this.coruscantMobileLiteUniform.value = isMob ? 1.0 : 0.0;
    this.cloudCityMobileLiteUniform.value = isMob ? 1.0 : 0.0;
    if (this.coruscantDebrisGroup) {
      this.coruscantDebrisGroup.visible = !isMob;
    }

    if (world?.sky) world.sky.visible = false;
    if (this.game.space) {
      this.game.space.group.visible = false;
    }

    switch (this.mapId) {
      case 'coruscant': {
        if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x000103);
        else scene.background.setHex(0x000103);
        this.game.setSceneFog(0x010205, 0.000005);
        if (world?.sun) {
          // Battlefront Starfighter Assault vacuum-space key light aligned with Coruscant Prime sun (3580, 2240, -3380)
          world.sun.color.setHex(0xfffaf2);
          world.sun.intensity = isQ ? 5.35 : isMob ? 2.95 : 3.65;
          if (isQ) {
            this.syncAssaultShadowFrustum('coruscant');
          }
          this.positionFollowSun(world.sun, 3580, 2240, -3380);
        }
        if (world?.hemi) {
          // Deep cosmic shadow side + strong sapphire & Coruscant-amber orbital planetary bounce on ventral hulls
          world.hemi.color.setHex(isQ ? 0x1e3c72 : 0x5c86c4);
          world.hemi.groundColor.setHex(isQ ? 0x4288e8 : 0x2c4868);
          world.hemi.intensity = isQ ? 0.52 : isMob ? 0.82 : 0.62;
        }
        break;
      }
      case 'hoth': {
        if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x9bc4e8);
        else scene.background.setHex(0x9bc4e8);
        this.game.setSceneFog(0xb8d9f4, 0.000175);
        if (world?.sun) {
          world.sun.color.setHex(0xfffcf4);
          world.sun.intensity = isQ ? 3.95 : 2.85;
          this.syncAssaultShadowFrustum('hoth');
          this.positionFollowSun(world.sun, 360, 420, 290);
        }
        if (world?.hemi) {
          // Bright polar cobalt zenith + crisp snow-field bounce illumination onto ventral hulls & AT-AT bellies
          world.hemi.color.setHex(0x8ec4f8);
          world.hemi.groundColor.setHex(0xa8cae8);
          world.hemi.intensity = isQ ? 0.92 : 1.18;
        }
        if (this.hothSkyDome && activeCam) {
          this.hothSkyDome.position.set(activeCam.position.x, 0, activeCam.position.z);
        }
        break;
      }
      case 'scarif': {
        const camPos = activeCam?.position;
        const camY = camPos ? camPos.y : 110;
        const isCam2 = !!(this.game.camera2 && activeCam === this.game.camera2);
        const refShip = isCam2 ? this.p2Ship : this.game.activeShip;
        const shipY = refShip ? refShip.pos.y : camY;
        const sf = smoothstep(720, 2050, Math.max(camY, shipY));

        // Rogue One humid tropical marine mist palette (silvery-celadon sea haze -> stratospheric slate -> deep space)
        _cA.setHex(0x9fb4b3).lerp(_cB.setHex(0x0b1f34), smoothstep(0.0, 0.54, sf));
        _cA.lerp(_cB.setHex(0x000103), smoothstep(0.44, 1.0, sf));
        if (!(scene.background instanceof THREE.Color)) scene.background = _cA.clone();
        else scene.background.copy(_cA);

        _cA.setHex(0xb4c7c5).lerp(_cB.setHex(0x0a1c30), smoothstep(0.0, 0.56, sf));
        _cA.lerp(_cB.setHex(0x010205), smoothstep(0.50, 1.0, sf));
        const fogFar = lerp(2950, 28000, sf);
        const fogDens = lerp(2.4 / Math.max(120, fogFar), 0.000005, smoothstep(0.65, 1.0, sf));
        this.game.setSceneFog(_cA, fogDens);
        if (world?.sun) {
          world.sun.color.setHex(0xfff5e2).lerp(_cB.setHex(0xfffaf2), sf);
          world.sun.intensity = isQ ? lerp(3.18, 5.05, sf) : lerp(2.55, 3.25, sf);
          this.syncAssaultShadowFrustum('scarif');
          this.positionFollowSun(world.sun, 360, 415, -380);
        }
        if (world?.hemi) {
          world.hemi.color.setHex(0xbcd4d6).lerp(_cB.setHex(isQ ? 0x16325e : 0x6a9ce0), sf);
          world.hemi.groundColor.setHex(0x366e68).lerp(_cB.setHex(isQ ? 0x2682b8 : 0x1b3c58), sf);
          world.hemi.intensity = isQ ? lerp(0.88, 0.22, sf) : lerp(1.18, 0.78, sf);
        }
        if (camPos && this.scarifSkyDome && this.scarifSkyOpacityUniform) {
          this.scarifSkyDome.position.copy(camPos);
          this.scarifSkyOpacityUniform.value = Math.max(0, 1 - sf * 1.15);
          this.scarifSkyDome.visible = this.scarifSkyOpacityUniform.value > 0.01;
        }
        if (camPos && this.scarifSpaceStars && this.scarifSpaceStarsOpacityUniform) {
          this.scarifSpaceStars.position.copy(camPos);
          this.scarifSpaceStarsOpacityUniform.value = sf * 0.98;
          this.scarifSpaceStars.visible = sf > 0.03;
        }
        break;
      }
      case 'kamino': {
        const flash = clamp(this.kaminoLightningFlash, 0, 1);
        const flashCurve = Math.pow(flash, 0.72);
        if (this.kaminoCloudLightningUniform) {
          this.kaminoCloudLightningUniform.value = flashCurve;
        }
        if (this.kaminoSkyStrikeDirUniform) {
          this.kaminoSkyStrikeDirUniform.value.copy(this.kaminoStrikeCloudDir);
        }
        // Keep storm sky & fog moody deep electric-slate so white-cyan bolts and glistening raindrops pop with high contrast!
        _cA.setHex(0x070d14).lerp(_cB.setHex(0x224462), flashCurve * 0.58);
        if (!(scene.background instanceof THREE.Color)) scene.background = _cA.clone();
        else scene.background.copy(_cA);

        _cA.setHex(0x09111a).lerp(_cB.setHex(0x1e3d58), flashCurve * 0.56);
        this.game.setSceneFog(_cA, 2.4 / 2100);
        if (world?.sun) {
          world.sun.color.setHex(0x8cb8d4).lerp(_cB.setHex(0xdcf6ff), flashCurve);
          world.sun.intensity = (isQ ? 2.05 : 1.65) + flashCurve * 3.85;
          const sx = flashCurve > 0.04 ? this.kaminoStrikeCloudDir.x * 640 : -280;
          const sy = flashCurve > 0.04 ? Math.max(360, this.kaminoStrikeCloudDir.y * 680) : 450;
          const sz = flashCurve > 0.04 ? this.kaminoStrikeCloudDir.z * 640 : -520;
          if (isQ) {
            this.syncAssaultShadowFrustum('kamino');
          }
          this.positionFollowSun(world.sun, sx, sy, sz);
        }
        if (world?.hemi) {
          world.hemi.color.setHex(0x567892).lerp(_cB.setHex(0xb8e6ff), flashCurve * 0.85);
          world.hemi.groundColor.setHex(0x050a10).lerp(_cB.setHex(0x162d42), flashCurve * 0.65);
          world.hemi.intensity = (isQ ? 0.78 : 1.18) + flashCurve * 0.92;
        }
        break;
      }
      case 'death_star': {
        if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x000001);
        else scene.background.setHex(0x000001);
        this.game.setSceneFog(0x010102, 0.000005);
        if (world?.sun) {
          // Razor-sharp Battlefront / 1977 white space sunlight casting hard pitch-black cross-trench & bridge shadows
          world.sun.color.setHex(0xfafcff);
          world.sun.intensity = isQ ? 5.15 : 3.65;
          this.syncAssaultShadowFrustum('death_star');
          this.positionFollowSun(world.sun, -440, 470, -280);
        }
        if (world?.hemi) {
          world.hemi.color.setHex(0xa6b0bc);
          world.hemi.groundColor.setHex(0x22262e);
          world.hemi.intensity = isQ ? 0.20 : isMob ? 0.68 : 0.44;
        }
        break;
      }
      case 'cloud_city': {
        if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0xd88c48);
        else scene.background.setHex(0xd88c48);
        const ccFogFar = isQ ? 4400 : 3550;
        this.game.setSceneFog(0xe29244, 2.4 / Math.max(120, ccFogFar));
        if (world?.sun) {
          world.sun.color.setHex(0xffe6b0);
          world.sun.intensity = isQ ? 4.05 : 3.25;
          this.syncAssaultShadowFrustum('cloud_city');
          this.positionFollowSun(world.sun, -240, 240, -940);
        }
        if (world?.hemi) {
          // Cool stratospheric Bespin sky fill from above + warm golden cumulus bounce from below!
          world.hemi.color.setHex(isQ ? 0xc8daf4 : 0xffd28e);
          world.hemi.groundColor.setHex(0xc46428);
          world.hemi.intensity = isQ ? 0.92 : 1.24;
        }
        break;
      }
      case 'geonosis': {
        const lowK = clamp(this.geonosisLowAlt, 0, 1);
        _cA.setHex(0xc96b38).lerp(_cB.setHex(0xd47a42), lowK * 0.65);
        if (!(scene.background instanceof THREE.Color)) scene.background = _cA.clone();
        else scene.background.copy(_cA);
        const geoFar = lerp(isQ ? 2650 : 2100, isQ ? 820 : 680, lowK);
        this.game.setSceneFog(_cA, 2.4 / Math.max(120, geoFar));
        if (world?.sun) {
          world.sun.color.setHex(0xffd29a);
          world.sun.intensity = isQ ? 4.35 : 3.45;
          this.syncAssaultShadowFrustum('geonosis');
          this.positionFollowSun(world.sun, 420, 390, -260, activeCam);
        }
        if (world?.hemi) {
          world.hemi.color.setHex(0xffb478);
          world.hemi.groundColor.setHex(0x7a3418);
          world.hemi.intensity = isQ ? 0.85 : 1.15;
        }
        break;
      }
      case 'lucrehulk_dock': {
        if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x000104);
        else scene.background.setHex(0x000104);
        this.game.setSceneFog(0x010308, 0.000005);
        if (world?.sun) {
          // Blazing directional orbital sunlight casting sharp space shadows across Space Elevator rings & Lucrehulk hulls
          world.sun.color.setHex(0xfffaf0);
          world.sun.intensity = isQ ? 5.45 : isMob ? 3.05 : 3.85;
          this.syncAssaultShadowFrustum('lucrehulk_dock');
          this.positionFollowSun(world.sun, 3600, 2400, -3200, activeCam);
        }
        if (world?.hemi) {
          // Deep vacuum shadow contrast + blue-ochre sunlit planet bounce from beneath
          world.hemi.color.setHex(isQ ? 0x1e3c68 : 0x5c84bc);
          world.hemi.groundColor.setHex(isQ ? 0x5288c4 : 0x3b5878);
          world.hemi.intensity = isQ ? 0.48 : isMob ? 0.80 : 0.62;
        }
        break;
      }
      case 'endor_executor': {
        if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x000205);
        else scene.background.setHex(0x000205);
        this.game.setSceneFog(0x010306, 0.000005);
        if (world?.sun) {
          // Razor-sharp Return of the Jedi orbital sunlight cutting across the 2.3 km Executor cityscape & bridge tower
          world.sun.color.setHex(0xfffaf2);
          world.sun.intensity = isQ ? 5.35 : isMob ? 3.05 : 3.85;
          this.syncAssaultShadowFrustum('endor_executor');
          this.positionFollowSun(world.sun, 3400, 2100, -3000, activeCam);
        }
        if (world?.hemi) {
          // Cold cosmic space fill above + emerald-teal Forest Moon of Endor bounce light from below
          world.hemi.color.setHex(isQ ? 0x1b3458 : 0x5882b0);
          world.hemi.groundColor.setHex(isQ ? 0x2a8f5c : 0x246246);
          world.hemi.intensity = isQ ? 0.50 : isMob ? 0.82 : 0.64;
        }
        break;
      }
    }
    if (this.coruscantPlanetBounce) {
      this.coruscantPlanetBounce.intensity =
        this.active &&
        this.mapId === 'coruscant' &&
        !this.game.input.isMobile &&
        !this.game.hyperspace?.isInTunnel()
          ? 1.05
          : 0;
    }
    if (this.kaminoLightningLight && (this.mapId !== 'kamino' || this.game.hyperspace?.isInTunnel())) {
      this.kaminoLightningLight.intensity = 0;
    }
    if (
      this.mapId !== 'death_star' &&
      this.mapId !== 'hoth' &&
      this.mapId !== 'scarif' &&
      this.mapId !== 'cloud_city' &&
      this.mapId !== 'geonosis' &&
      this.mapId !== 'lucrehulk_dock' &&
      this.mapId !== 'endor_executor' &&
      !this.game.isQualityGraphics
    ) {
      this.syncAssaultShadowFrustum('none');
    }
    if (this.game.hyperspace?.isInTunnel() && world?.hemi) {
      world.hemi.color.setHex(0x8ae0ff);
      world.hemi.groundColor.setHex(0x2a62ad);
      world.hemi.intensity = Math.max(world.hemi.intensity, 1.9);
    }
  }

  // ==========================================================================
  // Objective Creation Helper
  // ==========================================================================

  private createObjective(
    mapId: AssaultMapId,
    id: string,
    name: string,
    faction: AssaultFaction,
    pos: THREE.Vector3,
    radius: number,
    maxHp: number,
    group: THREE.Group,
    coreMeshes: THREE.Mesh[],
    glowMats: THREE.MeshBasicMaterial[],
    onDestroyExtra?: () => void,
    era?: AssaultEra,
    ticketValue = 5,
  ): AssaultObjective {
    const obj: AssaultObjective = {
      id,
      name,
      faction,
      era,
      ticketValue,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      alive: true,
      radius,
      isCapitalPart: true,
      hp: maxHp,
      maxHp,
      group,
      coreMeshes,
      glowMats,
      smokeAcc: 0,
      onDestroyExtra,
      damage: (n: number) => {
        if (!obj.alive || this.winner) return;
        if (this.isObjectiveShielded(obj)) return;
        obj.hp -= n;
        if (obj.hp <= 0) {
          this.destroyObjective(obj);
        }
      },
    };
    this.mapObjectives[mapId].push(obj);
    return obj;
  }

  private destroyObjective(obj: AssaultObjective): void {
    obj.alive = false;
    obj.hp = 0;
    const byPlayer = (obj.hitByPlayerT ?? 0) > 0 && obj.faction !== this.playerFaction;
    obj.destroyedByPlayer = byPlayer;
    if (byPlayer) {
      this.playerObjectivesDestroyed++;
      this.ensurePlayerShipStat(this.playerVariant).objectivesDestroyed++;
    }
    for (const m of obj.coreMeshes) {
      m.visible = false;
    }
    for (const gm of obj.glowMats) {
      gm.color.setHex(0x281a14);
    }
    obj.onDestroyExtra?.();

    // Giant chain explosion, authentic FotG hull debris burst & dramatic feedback
    const p = obj.pos;
    this.game.fx.explosion(p, 3.2);
    this.game.fx.flash(p, 0xffd068, 28, 0.55);
    this.game.debris?.burst(p, 10, 2.2, 58);
    this.game.fx.burst(p, 0xff8028, 85, 38, { life: 1.4, gravity: 0, drag: 1.2 });
    this.game.fx.burst(p, 0x78e8ff, 40, 28, { life: 0.9, gravity: 0, drag: 1.6 });
    this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(2.4, p) : this.game.audio.explosion(p);
    this.game.input?.rumble(360, 0.72, 0.92);
    this.game.hud?.flare('#ffae42', 0.65, 0.5, 0.45, 0.45);

    const pts = obj.ticketValue ?? 5;
    const skipSelfTicketPenalty = obj.id.startsWith('scarif-gate-gen-') && obj.faction === this.playerFaction && (obj.hitByPlayerT ?? 0) > 0;
    if (!skipSelfTicketPenalty) {
      this.deductTicket(obj.faction, pts);
      const factionLabel = this.getFactionDisplayName(obj.faction);
      this.game.hud?.toast(`OBJECTIVE DESTROYED: ${obj.name} (-${pts} ${factionLabel})!`, '#ffd84f');
    }
    this.checkVictory();
  }

  private resetMapState(mapId: AssaultMapId): void {
    const objs = this.mapObjectives[mapId] ?? [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      o.alive = true;
      o.hp = o.maxHp;
      o.smokeAcc = 0;
      o.hitByPlayerT = 0;
      o.destroyedByPlayer = false;
      for (const m of o.coreMeshes) m.visible = true;
      for (const gm of o.glowMats) {
        gm.color.setHex(o.faction === 'empire' ? 0xff463c : 0x56ecff);
      }
    }

    if (mapId === 'hoth') {
      for (let i = 0; i < this.hothWalkers.length; i++) {
        const w = this.hothWalkers[i];
        w.alive = true;
        this.resetWalkerRig(w);
        w.chinFlashT = 0;
        for (let cf = 0; cf < w.chinFlashes.length; cf++) {
          w.chinFlashes[cf].visible = false;
        }
        w.pos.z = w.homeZ;
        w.pos.y = hothHeightAt(w.pos.x, w.pos.z);
        w.group.position.copy(w.pos);
        w.group.rotation.set(0, Math.PI, 0);
        w.objRef.pos.set(w.pos.x, w.pos.y + 42, w.pos.z);
      }
      for (let i = 0; i < this.hothAtSts.length; i++) {
        this.resetGroundAtSt(this.hothAtSts[i]);
      }
      this.hothIonTimer = 2.5;
    }

    if (mapId === 'kamino') {
      this.kaminoLightningFlash = 0;
      this.kaminoLightningCD = 1.25;
      this.kaminoRestrikesLeft = 0;
      this.kaminoRestrikeTimer = 0;
      if (this.kaminoBoltCoreInst) this.kaminoBoltCoreInst.visible = false;
      if (this.kaminoBoltHaloInst) this.kaminoBoltHaloInst.visible = false;
      if (this.kaminoLightningGlow) this.kaminoLightningGlow.visible = false;
      if (this.kaminoStrikeImpactGlow) this.kaminoStrikeImpactGlow.visible = false;
      if (this.kaminoStrikeCoreSprite) this.kaminoStrikeCoreSprite.visible = false;
      if (this.kaminoLightningLight) this.kaminoLightningLight.intensity = 0;
    }

    if (mapId === 'scarif') {
      this.scarifShieldActive = true;
      this.scarifShieldHitCD = 0;
      this.scarifShieldToastCD = 0;
      this.scarifGateWreckSmokeAcc = 0;
      this.scarifReentryAcc = 0;
      this.scarifCloudMistAcc = 0;
      this.scarifSpaceZone = 3;
      if (this.scarifPlanetaryShieldMesh) {
        this.scarifPlanetaryShieldMesh.visible = true;
      }
      if (this.scarifPlanetaryShieldUniforms) {
        this.scarifPlanetaryShieldUniforms.uImpact.value.set(0, 0, -99, 0);
      }
      if (this.scarifShieldGateGroup) {
        this.scarifShieldGateGroup.rotation.set(0, 0, 0);
      }
      for (let i = 0; i < this.scarifAtActs.length; i++) {
        const w = this.scarifAtActs[i];
        w.alive = true;
        this.resetWalkerRig(w);
        w.chinFlashT = 0;
        w.headYaw = 0;
        w.headPitch = 0.1;
        w.objRef.pos.set(w.basePos.x, w.basePos.y + 44, w.basePos.z);
        w.group.position.copy(w.basePos);
        w.group.rotation.set(0, w.baseYaw, 0);
        for (let cf = 0; cf < w.chinFlashes.length; cf++) w.chinFlashes[cf].visible = false;
        for (let r = 0; r < w.wakeRings.length; r++) w.wakeRings[r].visible = true;
      }
      for (let i = 0; i < this.scarifAtSts.length; i++) {
        this.resetGroundAtSt(this.scarifAtSts[i]);
      }
    }

    if (mapId === 'coruscant') {
      this.coruscantShieldToastCD = 0;
      for (let i = 0; i < this.coruscantHeroFlagships.length; i++) {
        const fs = this.coruscantHeroFlagships[i];
        fs.dying = false;
        fs.deathT = 0;
        fs.blastAcc = 0;
        fs.smokeAcc = 0;
        fs.shieldFlashT = 0;
        fs.shipGroup.position.copy(fs.basePos);
        fs.shipGroup.rotation.set(0, fs.baseYaw, 0);
        fs.shipGroup.updateMatrixWorld(true);
        fs.bridgeShieldMesh.visible = true;
        fs.bridgeShieldMat.color.setHex(0x4ef2ff);
        fs.bridgeShieldMat.opacity = 0.34;
      }
    }

    if (mapId === 'death_star') {
      this.deathStarTurretCD = 0.25;
      this.deathStarBroadsideCD = 0.35;
      this.deathStarExhaustToastCD = 0;
      this.deathStarVaderTriggered = false;
      this.deathStarVaderPursuitT = 0;
      this.deathStarVaderIndices.length = 0;
      this.deathStarChainActive = false;
      this.deathStarChainT = 0;
      this.deathStarChainBlastAcc = 0;
      this.deathStarChainPlumeAcc = 0;
      this.deathStarChainTicketAcc = 0;
      if (this.deathStarExhaustBeam) {
        this.deathStarExhaustBeam.visible = true;
      }
      if (this.deathStarChainPlumeMesh) {
        this.deathStarChainPlumeMesh.visible = false;
        this.deathStarChainPlumeMesh.scale.set(1, 0.05, 1);
      }
      if (this.deathStarChainCoreMesh) {
        this.deathStarChainCoreMesh.visible = false;
        this.deathStarChainCoreMesh.scale.set(1, 0.05, 1);
      }
    }

    if (mapId === 'cloud_city') {
      this.cloudCityFlakCD = 0.3;
      for (let i = 0; i < this.cloudCityPlatforms.length; i++) {
        const pf = this.cloudCityPlatforms[i];
        pf.destroyed = false;
        pf.smokeAcc = 0;
        pf.intactGroup.visible = true;
        pf.wreckGroup.visible = false;
        pf.group.position.copy(pf.basePos);
        pf.group.rotation.set(0, pf.baseYaw, 0);
        pf.repulsorGlowMat.color.setHex(pf.baseGlowHex);
      }
    }

    if (mapId === 'geonosis') {
      this.geonosisChain.length = 0;
      this.geonosisLowAlt = 0;
      this.geonosisDustLowAlt.value = 0;
      for (let i = 0; i < this.geonosisAttes.length; i++) {
        const w = this.geonosisAttes[i];
        w.alive = true;
        w.deathT = 0;
        w.smokeAcc = 0;
        w.flashT = 0;
        w.fireCD = 1.1 + i * 0.55;
        w.flash.visible = false;
        w.pos.set(w.homeX, geonosisHeightAt(w.homeX, w.homeZ), w.homeZ);
        w.group.position.copy(w.pos);
        w.bodyPivot.position.set(0, 0, 0);
        w.bodyPivot.rotation.set(0, 0, 0);
        w.colliderPos.set(w.pos.x, w.pos.y + 8, w.pos.z);
        w.objRef.pos.set(w.pos.x, w.pos.y + 10, w.pos.z);
        if (w.rig) {
          w.rig.reset();
        } else if (w.action) {
          w.action.reset().play();
        }
        w.turretYaw = 0;
        w.turretPitch = 0;
      }
      for (let i = 0; i < this.geonosisCoreShips.length; i++) {
        const cs = this.geonosisCoreShips[i];
        cs.wreckT = 0;
        cs.smokeAcc = 0;
        cs.dustAcc = 0;
        cs.lifting = false;
        cs.liftStarted = false;
        cs.liftoffDelay = cs.defaultLiftoffDelay;
        cs.liftProgress = 0;
        cs.liftPhase = i * 1.4;
        cs.crashStartY = cs.restY;
        cs.impactTriggered = false;
        cs.group.position.set(cs.baseX, cs.restY, cs.baseZ);
        cs.hull.rotation.set(0, 0, 0);
        cs.colliderPos.set(cs.baseX, cs.restY, cs.baseZ);
        cs.reactor.pos.set(cs.baseX, cs.restY - cs.R * 0.42, cs.baseZ);
        if (cs.repulsorMat) cs.repulsorMat.color.setHex(0x3a7ca8);
        cs.dustRingMesh.visible = false;
        cs.dustRingMesh.scale.set(0.4, 0.4, 1);
        cs.dustRingMat.opacity = 0;
        for (let t = 0; t < cs.turrets.length; t++) {
          cs.turrets[t].fireCD = 0.8 + t * 0.65;
          cs.turrets[t].obj.pos.set(cs.baseX, cs.restY + cs.R * 0.72, cs.baseZ);
        }
      }
      for (let i = 0; i < this.geonosisCisUnits.length; i++) {
        const u = this.geonosisCisUnits[i];
        u.alive = true;
        u.deathT = 0;
        u.smokeAcc = 0;
        u.flashT = 0;
        u.fireCD = 0.9 + i * 0.35;
        u.flash.visible = false;
        u.pos.set(u.homeX, geonosisHeightAt(u.homeX, u.homeZ), u.homeZ);
        u.group.position.copy(u.pos);
        u.bodyPivot.position.set(0, 0, 0);
        u.bodyPivot.rotation.set(0, 0, 0);
        u.colliderPos.set(u.pos.x, u.pos.y + 5.5, u.pos.z);
        u.objRef.pos.set(u.pos.x, u.pos.y + 6.5, u.pos.z);
        u.aimYaw = 0;
        u.aimPitch = 0;
        u.beamTimer = 0;
        u.beamSparkAcc = 0;
        u.salvoLeft = 0;
        u.salvoCD = 0;
        if (u.beamGroup) u.beamGroup.visible = false;
        u.aatRig?.reset();
        u.spiderRig?.reset();
        u.hailfireRig?.reset();
      }
      for (let i = 0; i < this.geonosisInfantry.length; i++) {
        const s = this.geonosisInfantry[i];
        s.x = s.homeX;
        s.z = s.homeZ;
      }
      for (let i = 0; i < this.geonosisClones.length; i++) {
        const cl = this.geonosisClones[i];
        cl.x = cl.homeX;
        cl.z = cl.homeZ;
      }
      for (let i = 0; i < this.geonosisRockets.length; i++) {
        this.geonosisRockets[i].active = false;
      }
      if (this.geonosisRocketInst) this.geonosisRocketInst.count = 0;
      this.geonosisInfantryFireCD = 0.25;
      this.geonosisInfantryUpdateAcc = 1;
    }
    if (mapId === 'lucrehulk_dock') {
      this.lucrehulkDockBroadsideCD = 0.25;
      this.lucrehulkDockTurboAudioCD = 0;
      this.lucrehulkShieldToastCD = 0;
      for (let i = 0; i < this.lucrehulkDockTiers.length; i++) {
        const t = this.lucrehulkDockTiers[i];
        t.dying = false;
        t.deathT = 0;
        t.blastAcc = 0;
        t.smokeAcc = 0;
        t.shieldFlashT = 0;
        t.shipGroup.position.copy(t.basePos);
        t.shipGroup.rotation.set(0, t.baseYaw, 0);
        t.shipGroup.updateMatrixWorld(true);
        t.coreObjGroup.position.copy(t.coreBasePos);
        t.shieldMesh.visible = true;
        t.shieldMat.color.setHex(0x4ef2ff);
        t.shieldMat.opacity = 0.34;
      }
    }
    if (mapId === 'endor_executor') {
      this.endorExecutorDying = false;
      this.endorExecutorDeathT = 0;
      this.endorExecutorBlastAcc = 0;
      this.endorExecutorSmokeAcc = 0;
      this.endorBridgeShieldFlashT = 0;
      this.endorBridgeShieldToastCD = 0;
      this.endorBroadsideCD = 0.22;
      this.endorTurboAudioCD = 0;
      this.endorDsBeamState = 'idle';
      this.endorDsBeamT = 6.5;
      this.endorDsBeamDur = 0;
      if (this.endorExecutorRoot) {
        this.endorExecutorRoot.position.copy(this.endorExecutorBasePos);
        this.endorExecutorRoot.rotation.set(0, 0, 0);
        this.endorExecutorRoot.updateMatrixWorld(true);
      }
      if (this.endorBridgeShieldMesh) this.endorBridgeShieldMesh.visible = true;
      if (this.endorBridgeShieldMat) {
        this.endorBridgeShieldMat.color.setHex(0x4ef2ff);
        this.endorBridgeShieldMat.opacity = 0.34;
      }
      if (this.endorBridgeVulnGroup) this.endorBridgeVulnGroup.visible = false;
      for (let i = 0; i < this.endorShieldDomeCages.length; i++) {
        this.endorShieldDomeCages[i].visible = true;
      }
      for (let i = 0; i < this.endorShieldDomeCageMats.length; i++) {
        this.endorShieldDomeCageMats[i].color.setHex(0x4ef2ff);
        this.endorShieldDomeCageMats[i].opacity = 0.72;
      }
      for (let i = 0; i < this.endorShieldDomeObjs.length; i++) {
        for (const gm of this.endorShieldDomeObjs[i].glowMats) {
          gm.color.setHex(0x52f2ff);
        }
      }
      for (let i = 0; i < this.endorBatteryObjs.length; i++) {
        for (const gm of this.endorBatteryObjs[i].glowMats) {
          gm.color.setHex(0x3eff72);
        }
      }
      if (this.endorDsBeamGroup) this.endorDsBeamGroup.visible = false;
      if (this.endorDsChargeSprite) this.endorDsChargeSprite.visible = false;
      for (let i = 0; i < this.endorTurrets.length; i++) {
        const t = this.endorTurrets[i];
        t.alive = true;
        t.yaw = 0;
        t.pitch = 0.28;
        t.fireCD = 0.2 + (i % 9) * 0.24;
        t.flashT = 0;
        t.flashSprite.visible = false;
      }
      this.syncEndorTurretInstances();
    }
  }

  private ensureMapBuilt(mapId: AssaultMapId): void {
    if (this.mapGroups[mapId]) return;
    switch (mapId) {
      case 'coruscant':
        this.buildCoruscantMap();
        break;
      case 'hoth':
        this.buildHothMap();
        break;
      case 'scarif':
        this.buildScarifMap();
        break;
      case 'kamino':
        this.buildKaminoMap();
        break;
      case 'death_star':
        this.buildDeathStarMap();
        break;
      case 'cloud_city':
        this.buildCloudCityMap();
        break;
      case 'geonosis':
        this.buildGeonosisMap();
        break;
      case 'lucrehulk_dock':
        this.buildLucrehulkDockMap();
        break;
      case 'endor_executor':
        this.buildEndorExecutorMap();
        break;
    }
  }

  // ==========================================================================
  // Lazy Battle-Specific GLB Attachment & Patrol / Executor Helpers
  // ==========================================================================

  private attachLazyFotgModel(
    parent: THREE.Group,
    key: FotgModelKey,
    opts?: {
      scale?: number;
      offsetY?: number;
      fallback?: THREE.Object3D | null;
      engineGlowColor?: number;
      flareScale?: number;
      onAttached?: (mdl: THREE.Group) => void;
    },
  ): void {
    const mount = (mdl: THREE.Group) => {
      mdl.userData.fotgKey = key;
      if (opts?.scale !== undefined) mdl.scale.setScalar(opts.scale);
      if (opts?.offsetY !== undefined) mdl.position.y = opts.offsetY;
      mdl.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = !this.game.isMobileGraphics;
          o.receiveShadow = true;
        }
      });
      parent.add(mdl);
      if (opts?.engineGlowColor !== undefined) {
        attachCapitalEngineGlows(mdl, key, {
          color: opts.engineGlowColor,
          lite: this.game.isMobileGraphics,
          flareScale: opts.flareScale ?? 3.6,
        });
      }
      if (opts?.fallback) opts.fallback.visible = false;
      opts?.onAttached?.(mdl);
    };

    const cached = cloneFotgModel(key);
    if (cached) {
      mount(cached);
      return;
    }
    const p = loadFotgModel(key, this.game.isMobileGraphics)
      .then((loaded) => {
        if (!loaded) return;
        mount(loaded);
      })
      .catch(() => {});
    this.pendingModelAttachments.push(p);
  }

  private spawnLazyCapitalShip(
    parent: THREE.Group,
    key: FotgModelKey,
    scale: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    engineGlowColor: number,
    flareScale = 3.8,
    hangarMapId?: AssaultMapId,
  ): THREE.Group {
    const cg = new THREE.Group();
    cg.position.set(x, y, z);
    cg.rotation.y = yaw;
    parent.add(cg);
    this.attachLazyFotgModel(cg, key, {
      scale,
      engineGlowColor,
      flareScale,
      onAttached:
        key === 'venator_republic'
          ? (mdl) => {
              const hangar = buildVenatorDorsalHangar(this.game.isMobileGraphics, 'venator_republic');
              mdl.add(hangar.group);
              if (hangarMapId) {
                this.venatorLaunchBays.push({
                  mapId: hangarMapId,
                  era: 'clone_wars',
                  root: mdl,
                  points: hangar.launchPoints,
                  fieldMat: hangar.fieldMat,
                });
              }
            }
          : undefined,
    });
    return cg;
  }

  private spawnAmbientPatrolCraft(
    parent: THREE.Group,
    mapId: AssaultMapId,
    era: AssaultEra,
    key: 'gozanti' | 'sentinel_shuttle',
    scale: number,
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    rz: number,
    speed: number,
    phase: number,
  ): void {
    const grp = new THREE.Group();
    grp.position.set(cx + Math.cos(phase) * rx, cy, cz + Math.sin(phase) * rz);
    parent.add(grp);
    this.attachLazyFotgModel(grp, key, {
      scale,
      engineGlowColor: key === 'gozanti' ? 0x62e4ff : 0x70d8ff,
      flareScale: 2.8,
    });
    this.patrolCruisers.push({ mapId, era, group: grp, cx, cy, cz, rx, rz, speed, phase });
  }

  private spawnExecutorDreadnought(
    parent: THREE.Group,
    mapId: AssaultMapId,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    targetDir: THREE.Vector3,
  ): void {
    const exGrp = this.spawnLazyCapitalShip(parent, 'executor', scale, x, y, z, yaw, 0xff4624, 4.4);
    exGrp.name = `${mapId}-executor-ssd`;
    this.executorAnchors.push({
      mapId,
      era: 'gcw',
      pos: new THREE.Vector3(x, y, z),
      targetDir: targetDir.clone().normalize(),
    });
  }

  private updatePatrolCruisers(dt: number): void {
    for (let i = 0; i < this.patrolCruisers.length; i++) {
      const p = this.patrolCruisers[i];
      if (p.mapId !== this.mapId || p.era !== this.era) continue;
      p.phase += dt * p.speed;
      const nx = p.cx + Math.cos(p.phase) * p.rx;
      const nz = p.cz + Math.sin(p.phase) * p.rz;
      const dx = -Math.sin(p.phase) * p.rx * p.speed;
      const dz = Math.cos(p.phase) * p.rz * p.speed;
      p.group.position.set(nx, p.cy + Math.sin(p.phase * 1.7) * 6, nz);
      p.group.rotation.y = Math.atan2(dx, dz);
      p.group.rotation.z = clamp(-p.speed * 0.65, -0.18, 0.18);
    }
  }

  private updateExecutorBroadsides(dt: number): void {
    this.executorBroadsideCD -= dt;
    if (this.executorBroadsideCD > 0) return;
    this.executorBroadsideCD = this.game.isMobileGraphics ? 0.62 : 0.34;
    for (let i = 0; i < this.executorAnchors.length; i++) {
      const ex = this.executorAnchors[i];
      if (ex.mapId !== this.mapId || ex.era !== this.era) continue;
      const spreadX = (this.rnd() - 0.5) * 320;
      const spreadY = (this.rnd() - 0.5) * 36;
      const spreadZ = (this.rnd() - 0.5) * 320;
      _v1.set(ex.pos.x + spreadX, ex.pos.y + spreadY, ex.pos.z + spreadZ);
      _v2
        .copy(ex.targetDir)
        .add(_v3.set((this.rnd() - 0.5) * 0.24, (this.rnd() - 0.5) * 0.16, (this.rnd() - 0.5) * 0.24))
        .normalize()
        .multiplyScalar(560);
      this.spawnVisualBolt(_v1, _v2, 'empire', true, 0, 0x42ff66, 2.4, 34, 4.2);
    }
  }

  // ==========================================================================
  // MAP 1: CORUSCANT (Space Fleet Battle)
  // ==========================================================================

  private buildCoruscantMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-coruscant';
    this.mapGroups.coruscant = g;
    this.group.add(g);
    this.coruscantHeroFlagships = [];

    const rnd = mulberry32(199905);

    // 1. Camera-Following Deep Cosmic Skybox Group (Starfield, Nebula Dome, Distant Coruscant Planet & Sun Flare)
    const skyboxGroup = new THREE.Group();
    skyboxGroup.name = 'coruscant-skybox';
    this.coruscantSkyboxGroup = skyboxGroup;

    // Zero-pixelation mathematical GLSL deep cosmic galactic dust & Battlefront II nebula dome (with 0-noise Mobile fast-path!)
    const coruscantSunDir = new THREE.Vector3(3580, 2240, -3380).normalize();
    const nebulaDome = new THREE.Mesh(
      new THREE.SphereGeometry(8600, 40, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { uMobileLite: this.coruscantMobileLiteUniform },
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uMobileLite;
          varying vec3 vDir;
          float hash3(vec3 p) {
            p = fract(p * 0.3183099 + 0.1);
            p *= 17.0;
            return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
          }
          float noise3(vec3 x) {
            vec3 i = floor(x);
            vec3 f = fract(x);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
                  mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
              mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
                  mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
              f.z
            );
          }
          float fbm3(vec3 p) {
            float v = 0.0;
            float a = 0.52;
            for (int i = 0; i < 4; i++) {
              v += a * noise3(p);
              p = p * 2.08 + vec3(1.7, -2.3, 3.1);
              a *= 0.48;
            }
            return v;
          }
          void main() {
            vec3 d = normalize(vDir);
            float galPlane = exp(-abs(d.y * 1.95 + d.x * 0.48 - d.z * 0.22) * 3.1);
            vec3 col = vec3(0.0003, 0.0006, 0.0014);
            if (uMobileLite > 0.5) {
              col += vec3(0.004, 0.008, 0.018) * galPlane * 0.55;
              gl_FragColor = vec4(col, 1.0);
              return;
            }
            float dust = fbm3(d * 3.4);
            float darkRift = smoothstep(0.36, 0.66, fbm3(d * 6.8 + vec3(4.2, -1.9, 2.7)));
            float cloud = galPlane * smoothstep(0.28, 0.82, dust) * (1.0 - darkRift * 0.68);
            col += vec3(0.007, 0.016, 0.036) * cloud;
            col += vec3(0.018, 0.010, 0.004) * galPlane * smoothstep(0.56, 0.90, dust) * (1.0 - darkRift * 0.5) * 0.45;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    nebulaDome.renderOrder = -12;
    skyboxGroup.add(nebulaDome);

    // 3,800 crisp multi-magnitude Battlefront II foreground cosmic stars (culled outside Coruscant's solid angle!)
    const planetCenter = new THREE.Vector3(1920, -12750, -8390);
    const planetRadius = 14800;
    const planetDist = planetCenter.length();
    const planetAxis = planetCenter.clone().divideScalar(planetDist);
    const cosPlanetLimb = Math.sqrt(Math.max(0, 1 - Math.pow((planetRadius * 1.012) / planetDist, 2)));

    const { points: starPts } = createBattlefrontStarfield({
      count: this.game.input.isMobile ? 1800 : 3800,
      minRadius: 5400,
      maxRadius: 6150,
      rnd,
      occluderAxis: planetAxis,
      cosOccluderLimb: cosPlanetLimb,
      initialOpacity: 0.98,
    });
    starPts.renderOrder = -11;
    skyboxGroup.add(starPts);

    // 2. Battlefront II / Revenge of the Sith Photorealistic 3D Orbital Coruscant Ecumenopolis!
    // 100% planet-wide multi-level cityworld (ZERO Earth blue oceans!):
    // - Conformal stereographic spherical projection (zero polar/horizon UV stretching; circular Senate & Galactic City ring-districts foreshorten into crisp orbital ellipses!)
    // - Sunlit metallic-slate urban megastructure plates, tectonic sector trenches, raking solar skyscraper specular glints, and glowing sub-surface canyon arteries
    // - Blazing multi-tier golden-sodium & white-hot circular ring-districts, radial transit spokes, and metropolitan light constellations across twilight & night
    // - Delicate high-altitude wispy atmospheric cloud veils (never heavy Earth hurricane cover) + physical Rayleigh/Mie limb scattering
    const coruscantBackdropTex = getCoruscantSkyboxTexture() ?? getCoruscantPlanetTexture();

    const planetSphere = new THREE.Mesh(
      new THREE.SphereGeometry(planetRadius, 128, 96),
      new THREE.ShaderMaterial({
        depthWrite: false,
        fog: false,
        uniforms: {
          uCityTex: { value: coruscantBackdropTex },
          uOrbitalCloudTex: { value: getBakedOrbitalCloudTex() },
          // Diagonal orbital terminator vector: upper-right ~48% is sunlit Battlefront II ecumenopolis & sapphire Rayleigh limb,
          // sweeping diagonally across a glowing twilight terminator into ~52% jewel-sharp golden Coruscant night constellations!
          uSunDir: { value: new THREE.Vector3(0.84, 0.22, -0.49).normalize() },
          uMobileLite: this.coruscantMobileLiteUniform,
        },
        vertexShader: `
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vNormalL = normalize(normal);
            vFragFromCam = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uCityTex;
          uniform sampler2D uOrbitalCloudTex;
          uniform vec3 uSunDir;
          uniform float uMobileLite;
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          varying vec2 vUv;
          ${SA_GLSL_NOISE}

          float orbitalClouds(vec2 p) {
            float v = 0.0;
            float a = 0.54;
            mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
            for (int i = 0; i < 4; i++) {
              v += a * saNoise2(p);
              p = rot * p * 2.12 + vec2(1.9, -2.4);
              a *= 0.48;
            }
            return v;
          }

          // Evaluates razor-sharp, delicate low-orbit Coruscant Senate / sector ring-plazas:
          // Strictly bounded inside cell radius (outerR + |jitter| <= 0.38 < 0.50) so ZERO rings ever clip at cell borders!
          vec3 evalEcumenopolisRingGrid(vec2 p, float densityGate, float spokeCountBase) {
            vec2 cell = floor(p);
            float h = saHash2(cell);
            if (h < densityGate) return vec3(0.0);
            vec2 jitter = (vec2(fract(h * 7.13), fract(h * 19.37)) - 0.5) * 0.24;
            vec2 f = fract(p) - 0.5 - jitter;
            float r = length(f);
            if (r > 0.36) return vec3(0.0);
            float ang = atan(f.y, f.x);

            float outerR = 0.11 + fract(h * 3.71) * 0.11;
            float innerR = outerR * (0.46 + fract(h * 5.17) * 0.16);
            float arcBreak = smoothstep(-0.28, 0.32, sin(ang * (2.0 + floor(fract(h * 11.3) * 3.0)) + h * 6.283));

            // Razor-thin architectural jewel filaments (never blurry thick bullseyes)
            float cellEdgeFade = 1.0 - smoothstep(outerR * 1.12, 0.35, r);
            float ringOuter = exp(-abs(r - outerR) * 165.0) * (0.45 + 0.55 * arcBreak) * cellEdgeFade;
            float ringInner = exp(-abs(r - innerR) * 190.0) * (0.60 + 0.40 * arcBreak) * cellEdgeFade;
            float coreHub   = exp(-r * 115.0);

            // Fine radial transit spokes linking core rotunda to outer ring boulevard
            float nSpokes = spokeCountBase + floor(fract(h * 17.9) * 3.0) * 2.0;
            float spokeDist = abs(sin(ang * nSpokes * 0.5 + h * 3.14159)) * r;
            float spokes = exp(-spokeDist * 210.0) * smoothstep(0.008, innerR * 0.5, r) * (1.0 - smoothstep(outerR * 0.92, outerR * 1.18, r));

            float moat = exp(-abs(r - outerR * 1.08) * 130.0) * cellEdgeFade;
            float amberLights = ringOuter * 0.95 + ringInner * 0.85 + spokes * 0.65;
            float whiteCore = coreHub * 1.15;
            return vec3(amberLights, whiteCore, moat);
          }

          void main() {
            vec3 N = normalize(vNormalL);
            vec3 V = normalize(-vFragFromCam);
            vec3 L = normalize(uSunDir);

            float ndl = dot(N, L);
            float dayMask = smoothstep(-0.08, 0.28, ndl);
            float twilightBand = smoothstep(-0.14, 0.08, ndl) * (1.0 - smoothstep(0.06, 0.34, ndl));
            float limbFres = pow(1.0 - max(dot(N, V), 0.0), 2.65);

            // Conformal stereographic spherical projection from hidden south pole (zero UV stretching anywhere on visible globe!)
            vec2 sp = N.xz / (1.0 + max(N.y, -0.68));

            if (uMobileLite > 0.5) {
              vec3 baked = texture2D(uOrbitalCloudTex, sp * 6.5).rgb;
              vec3 citySample = texture2D(uCityTex, fract(sp * 4.5)).rgb;
              vec3 steelPlate = mix(vec3(0.036, 0.044, 0.056), vec3(0.092, 0.104, 0.122), baked.b);
              float cldM = smoothstep(0.46, 0.76, baked.r) * 0.42;
              vec3 dayM = mix(steelPlate, vec3(0.84, 0.90, 0.98), cldM) * clamp(ndl * 1.25 + 0.03, 0.0, 1.0);
              vec3 rayM = mix(vec3(0.035, 0.19, 0.72), vec3(0.32, 0.72, 1.0), limbFres);
              dayM = mix(dayM, rayM, clamp(limbFres * 0.86, 0.0, 0.94) * smoothstep(-0.12, 0.42, ndl));
              float nightM = 1.0 - smoothstep(-0.10, 0.18, ndl);
              vec3 colM = dayM + pow(citySample, vec3(1.7)) * nightM * 1.25;
              gl_FragColor = vec4(colM, 1.0);
              return;
            }

            // --- 1. Ultra-Fine Low-Orbit Ecumenopolis Sector Plates, Spiderweb Transit Arteries & Delicate Senate Rings ---
            vec2 uvMacro = sp * 46.0;
            vec2 uvMid   = sp * 165.0;
            vec2 uvFine  = sp * 540.0;

            float plateToneA = saFbm2(uvMacro * 0.42 + vec2(1.7, -2.3));
            float plateToneB = saFbm2(uvMid * 0.36 + vec2(-4.1, 2.9));

            // Organic multi-octave dark industrial abyssal chasms & unlit power rifts (zero straight artificial grid bars!)
            vec2 riftWarp = vec2(saFbm2(uvMacro * 0.34), saFbm2(uvMacro * 0.34 + vec2(5.2, -3.7))) * 1.35;
            float canyonRiftA = 1.0 - smoothstep(0.08, 0.28, abs(saFbm2(uvMacro * 0.68 + riftWarp) * 2.0 - 1.0));
            float canyonRiftB = 1.0 - smoothstep(0.06, 0.24, abs(saNoise2(uvMid * 0.28 - riftWarp) * 2.0 - 1.0));
            float abyssChasm = clamp(canyonRiftA * 0.78 + canyonRiftB * 0.48, 0.0, 1.0);

            // Realistic planetary-scale Senate & sector ring plazas (delicate ~18-42 px orbital rings, sparse & unclipped!)
            vec3 heroRing = evalEcumenopolisRingGrid(sp * 82.0 + vec2(0.34, -0.18), 0.74, 8.0);
            vec3 regRing  = evalEcumenopolisRingGrid(sp * 176.0 + vec2(-1.12, 0.77), 0.70, 6.0);
            vec3 locRing  = evalEcumenopolisRingGrid(sp * 340.0 + vec2(2.41, -1.63), 0.72, 4.0);

            // Multi-directional spiderweb arterial highways & tangential skylanes linking metropolitan clusters
            vec2 warpArt = uvMid * 0.44 + vec2(saFbm2(uvMacro * 0.62), saFbm2(uvMacro * 0.62 + vec2(6.4, -3.8))) * 2.15;
            float art1 = exp(-abs(sin(warpArt.x * 3.14159)) * 38.0);
            float art2 = exp(-abs(sin((warpArt.x * 0.58 + warpArt.y * 0.81) * 3.14159)) * 40.0);
            float art3 = exp(-abs(sin((warpArt.x * -0.74 + warpArt.y * 0.67) * 3.14159)) * 44.0);
            // Secondary fine urban avenue grid inside populated districts
            vec2 subGrid = uvMid * 1.85 + vec2(plateToneA * 1.4, -plateToneB * 1.2);
            float aveGrid = (exp(-abs(sin(subGrid.x * 3.14159)) * 28.0) + exp(-abs(sin(subGrid.y * 3.14159)) * 28.0)) * 0.38;
            float arteries = (art1 + art2 * 0.88 + art3 * 0.76 + aveGrid) * smoothstep(0.26, 0.74, plateToneA);

            // Millions of razor-sharp pinpoint skyscraper & plaza lights across multiple urban densities
            float hubCluster   = smoothstep(0.46, 0.86, saFbm2(uvMacro * 1.35 - vec2(2.2, 4.1)));
            float microLightsA = smoothstep(0.58, 0.94, saNoise2(uvFine * 1.45));
            float microLightsB = smoothstep(0.70, 0.97, saNoise2(uvFine * 3.35 + vec2(3.7, -2.1)));
            float microSparkle = smoothstep(0.80, 0.985, saNoise2(uvFine * 6.8 - vec2(1.9, 5.4)));
            float cyanPortBeacons = smoothstep(0.89, 0.994, saNoise2(uvFine * 2.6 + vec2(-6.2, 4.9)));
            float urbanCarpet = smoothstep(0.34, 0.82, saNoise2(uvMid * 2.4)) * (0.14 + 0.24 * hubCluster);

            float ringMoat = clamp(heroRing.z + regRing.z * 0.7, 0.0, 1.0);
            float districtDensity = smoothstep(0.20, 0.68, plateToneA * 0.65 + hubCluster * 0.35) * (1.0 - abyssChasm * 0.82) * (1.0 - ringMoat * 0.65);

            float totalAmber = (heroRing.x * 0.95 + regRing.x * 0.80 + locRing.x * 0.62) * (1.0 - abyssChasm * 0.6)
                             + (arteries * 0.78 + microLightsA * 0.66 + urbanCarpet) * districtDensity;
            float totalWhite = (heroRing.y * 1.05 + regRing.y * 0.82 + locRing.y * 0.55) * (1.0 - abyssChasm * 0.6)
                             + (microLightsB * 0.74 + microSparkle * 0.85 * hubCluster) * districtDensity;

            // --- 2. Sunlit Daylight Ecumenopolis Durasteel Architecture, Geometric Sector Plates & Raking Solar Glint ---
            vec3 durasteelDark  = vec3(0.032, 0.040, 0.054);
            vec3 durasteelMid   = vec3(0.078, 0.090, 0.110);
            vec3 durasteelLight = vec3(0.135, 0.148, 0.168);
            vec3 warmSector     = vec3(0.125, 0.112, 0.102);
            vec3 cityAlbedo = mix(durasteelDark, durasteelMid, smoothstep(0.18, 0.72, plateToneB));
            cityAlbedo = mix(cityAlbedo, durasteelLight, smoothstep(0.48, 0.88, plateToneA * 0.6 + hubCluster * 0.4));
            cityAlbedo = mix(cityAlbedo, warmSector, smoothstep(0.56, 0.90, plateToneA) * 0.42);
            // Architectural relief of ring districts & deep dark 5,000-level canyons on the sunlit hemisphere
            cityAlbedo += vec3(0.055, 0.062, 0.072) * clamp(heroRing.x + regRing.x * 0.7 + arteries * 0.35, 0.0, 1.0);
            cityAlbedo *= (1.0 - abyssChasm * 0.62) * (1.0 - ringMoat * 0.48);

            float h0 = plateToneB * 0.45 + arteries * 0.25 + heroRing.x * 0.35 - abyssChasm * 0.55;
            float hx = saFbm2((uvMid + vec2(0.08, 0.0)) * 0.36 + vec2(-4.1, 2.9)) * 0.45;
            float hz = saFbm2((uvMid + vec2(0.0, 0.08)) * 0.36 + vec2(-4.1, 2.9)) * 0.45;
            vec3 N_urban = normalize(N + vec3((h0 - hx) * 0.42, 0.0, (h0 - hz) * 0.42));

            float ndlUrban = max(dot(N_urban, L), 0.0);
            vec3 H = normalize(L + V);
            float towerSpecSharp = pow(max(dot(N_urban, H), 0.0), 72.0) * 0.48 * (1.0 - abyssChasm);
            float towerSpecBroad = pow(max(dot(N_urban, H), 0.0), 16.0) * 0.15 * (1.0 - abyssChasm);

            vec3 daySurface = cityAlbedo * (0.04 + 1.32 * ndlUrban)
                            + vec3(0.96, 0.92, 0.86) * (towerSpecSharp + towerSpecBroad) * smoothstep(-0.02, 0.38, ndl);

            // --- 3. Sheared High-Altitude Orbital Cirrus & Weather Fronts (~42% max opacity so city plates show clearly beneath!) ---
            vec2 cldUv = sp * 24.0;
            float warp = orbitalClouds(cldUv * 0.85 + vec2(3.1, -1.7));
            float cld = orbitalClouds(cldUv * 1.95 + vec2(warp * 1.55, -warp * 1.20));
            float cldFine = orbitalClouds(cldUv * 5.6 - vec2(warp * 1.05, warp * 1.30));
            float cldCombo = cld * 0.62 + cldFine * 0.38;
            float cldShadow = orbitalClouds((cldUv - vec2(0.024, 0.018)) * 1.95 + vec2(warp * 1.55, -warp * 1.20));
            float shadowMask = smoothstep(0.46, 0.74, cldShadow) * 0.44;
            float cloudMask = smoothstep(0.47, 0.80, cldCombo) * 0.48;

            daySurface *= (1.0 - shadowMask * (1.0 - cloudMask));
            vec3 cloudCol = mix(vec3(0.32, 0.48, 0.70), vec3(0.96, 0.97, 1.00), smoothstep(0.48, 0.84, cldCombo));
            cloudCol = mix(cloudCol, vec3(1.02, 0.70, 0.42), twilightBand * 0.55);
            daySurface = mix(daySurface, cloudCol * clamp(ndl * 1.22 + 0.12, 0.0, 1.15), cloudMask);

            // Physical EA Battlefront II sapphire-cyan Rayleigh atmospheric scattering rising toward the sunlit orbital limb
            vec3 rayleighBlue = mix(vec3(0.038, 0.21, 0.76), vec3(0.38, 0.76, 1.00), limbFres);
            vec3 dayLit = mix(daySurface, rayleighBlue, clamp(limbFres * 0.82 + 0.05, 0.0, 0.92) * smoothstep(-0.10, 0.45, ndl));
            dayLit += vec3(0.18, 0.50, 0.98) * pow(limbFres, 2.0) * smoothstep(-0.08, 0.62, ndl) * 0.68;

            // --- 4. Deep Sub-Surface Twilight Canyon Glow & Jewel-Sharp Night Ecumenopolis Constellations ---
            float emissiveMask = 1.0 - smoothstep(-0.10, 0.24, ndl);
            float deepCanyonTwilight = (1.0 - smoothstep(0.04, 0.44, ndl)) * (arteries * 0.38 + heroRing.x * 0.32) * 0.28;
            float nightFactor = clamp(emissiveMask + deepCanyonTwilight, 0.0, 1.0);

            vec3 nightBase = vec3(0.0012, 0.0019, 0.0046) * (1.0 - dayMask);
            float cloudOcc = 1.0 - cloudMask * 0.68;
            vec3 amberSodium = vec3(1.38, 0.64, 0.14) * totalAmber;
            vec3 warmHubs    = vec3(1.62, 1.28, 0.84) * totalWhite;
            vec3 cyanPorts   = vec3(0.40, 1.14, 1.52) * cyanPortBeacons * districtDensity * 0.48;
            vec3 urbanHaze   = vec3(0.18, 0.075, 0.018) * hubCluster * districtDensity;

            vec3 cityEmissive = (amberSodium + warmHubs + cyanPorts + urbanHaze) * cloudOcc * nightFactor * 0.86;

            vec3 col = dayLit * dayMask + nightBase + cityEmissive;
            col += vec3(0.048, 0.16, 0.42) * twilightBand * (0.28 + 0.72 * limbFres);

            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    planetSphere.position.copy(planetCenter);
    planetSphere.renderOrder = -10;
    skyboxGroup.add(planetSphere);

    // Outer Physical Rayleigh Atmospheric Limb-Scatter Shell:
    // Uses exact world-space cameraPosition -> modelMatrix center vector so there is ZERO black gap at any camera offset!
    const atmosOuterR = planetRadius * 1.016;
    const atmosShell = new THREE.Mesh(
      new THREE.SphereGeometry(atmosOuterR, 96, 64),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        uniforms: {
          uSunDir: { value: coruscantSunDir },
        },
        vertexShader: `
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          varying vec3 vCenterFromCam;
          void main() {
            vNormalL = normalize(normal);
            vFragFromCam = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
            vCenterFromCam = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz - cameraPosition;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDir;
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          varying vec3 vCenterFromCam;
          void main() {
            vec3 rayDir = normalize(vFragFromCam);
            // Exact perpendicular ray impact parameter b = |C x d| against planet radius R and atmosphere outerR!
            float R = ${planetRadius.toFixed(1)};
            float outerR = ${atmosOuterR.toFixed(1)};
            float b = length(cross(vCenterFromCam, rayDir));
            float bStart = R - 18.0;
            if (b < bStart) discard;
            float hFrac = clamp((b - bStart) / max(1.0, outerR - bStart), 0.0, 1.0);
            float limbProfile = smoothstep(0.0, 0.18, hFrac) * pow(1.0 - hFrac, 2.4);

            vec3 N = normalize(vNormalL);
            vec3 L = normalize(uSunDir);
            float sunLit = smoothstep(-0.24, 0.52, dot(N, L));
            vec3 limbCol = mix(vec3(0.14, 0.54, 1.00), vec3(0.68, 0.92, 1.00), 1.0 - hFrac);
            float alpha = limbProfile * (0.10 + 0.90 * sunLit);
            gl_FragColor = vec4(limbCol * 1.15, alpha);
          }
        `,
      }),
    );
    atmosShell.position.copy(planetCenter);
    atmosShell.renderOrder = -9;
    skyboxGroup.add(atmosShell);

    // Crisp cinema HDR Coruscant Prime space sun + Panavision anamorphic horizontal lens streak
    const coruscantSunBillboard = createBattlefrontSunBillboard(coruscantSunDir, 5420, 1450, 0xffe8c2);
    skyboxGroup.add(coruscantSunBillboard);

    g.add(skyboxGroup);

    // Upward Orbital Planetary Bounce Light is persistently mounted at scene root and modulated via intensity
    // in applyMapAtmosphere() so hyperspace masking never triggers directional shader recompiles.

    // 3. Dual-Era Interleaved 3D Capital Ship Armada Melee (overlapping factions across altitudes & flanks!)
    const gcwFleet = new THREE.Group();
    gcwFleet.name = 'coruscant-fleet-gcw';
    this.coruscantGcwGroup = gcwFleet;

    // GCW Interleaved 3D Melee: 3 colossal ISDs + Imperial Interdictor + 3 MC80s + MC40a + GR-75 + escorts!
    this.buildCoruscantStarDestroyer(gcwFleet, 'ISD Devastator', 240, 250, -140, 0.12);
    this.buildCoruscantStarDestroyer(gcwFleet, 'ISD Avenger', -760, 100, 280, 0.40);
    this.buildCoruscantStarDestroyer(gcwFleet, 'ISD Tyrant', 740, 280, 390, -0.36);
    this.buildCoruscantSupportShip(gcwFleet, 'interdictor', 'empire', 'gcw', -470, 210, -160, 0.32);
    this.buildCoruscantSupportShip(gcwFleet, 'arquitens', 'empire', 'gcw', 475, 225, -75, -0.28);
    this.buildCoruscantSupportShip(gcwFleet, 'arquitens', 'empire', 'gcw', -40, 360, -580, 0.14);

    this.buildCoruscantMonCalCruiser(gcwFleet, 'MC80 Home One', -235, 120, 160, Math.PI - 0.14);
    this.buildCoruscantMonCalCruiser(gcwFleet, 'MC80 Liberty', -710, 265, -520, Math.PI - 0.34);
    this.buildCoruscantMonCalCruiser(gcwFleet, 'MC80 Independence', 730, 85, -460, Math.PI + 0.34);
    this.buildCoruscantSupportShip(gcwFleet, 'mc40', 'alliance', 'gcw', 460, 65, 150, Math.PI + 0.28);
    this.buildCoruscantSupportShip(gcwFleet, 'nebulonb', 'alliance', 'gcw', -430, 35, 80, Math.PI - 0.32);
    this.buildCoruscantSupportShip(gcwFleet, 'gr75', 'alliance', 'gcw', 30, 25, 540, Math.PI - 0.12);

    // Ambient non-colliding authentic FotG hull debris wreckage floating around the capital broadsides (hidden in Mobile mode for fast draw-call budget)
    const debrisGrp = new THREE.Group();
    HullDebrisField.buildAmbientWreckage(debrisGrp, new THREE.Vector3(0, 175, 0), 720, 150, 560, 22, 1.4, 3.6, rnd);
    debrisGrp.visible = !this.game.isMobileGraphics;
    this.coruscantDebrisGroup = debrisGrp;
    gcwFleet.add(debrisGrp);

    gcwFleet.visible = this.era === 'gcw';
    g.add(gcwFleet);

    const cwFleet = new THREE.Group();
    cwFleet.name = 'coruscant-fleet-clone-wars';
    this.coruscantCwGroup = cwFleet;

    // Episode III Battle of Coruscant mega-fleet: 10 capital ships per side on desktop (5 per side on mobile),
    // stacked in multi-elevation broadside battle lines trading turbolaser volleys across the planetary horizon.
    // Republic line (+Z) sails toward +X, the Separatist line (-Z) toward -X, so both present full broadsides.
    const megaLite = this.game.isMobileGraphics;
    this.coruscantMegaBattle = !megaLite;
    const repYaw = Math.PI / 2;
    const cisYaw = -Math.PI / 2;
    const venSpecs: [string, number, number, number, number][] = [
      ['Venator Resolute', -560, 120, 430, repYaw + 0.06],
      ['Venator Negotiator', 430, 95, 530, repYaw - 0.05],
      ['Venator Steadfast', -470, 365, 655, repYaw + 0.04],
      ['Venator Guarlara', 505, 335, 715, repYaw - 0.07],
      ['Venator Integrity', -380, 600, 485, repYaw + 0.05],
      ['Venator Courageous', 565, 585, 390, repYaw - 0.04],
    ];
    const arqRepSpecs: [number, number, number, number][] = [
      [-60, 225, 300, repYaw + 0.12],
      [130, 455, 330, repYaw - 0.1],
      [-150, 35, 625, repYaw + 0.08],
      [190, 640, 610, repYaw - 0.12],
    ];
    const dreadSpecs: [string, number, number, number, number][] = [
      ['CIS Invisible Hand', 560, 140, -430, cisYaw + 0.06],
      ['CIS Providence Spear', -430, 105, -545, cisYaw - 0.05],
      ['CIS Ironclad', 470, 380, -660, cisYaw + 0.05],
      ['CIS Lucid Voice', -505, 345, -715, cisYaw - 0.06],
      ['CIS Colicoid Swarm', 385, 605, -485, cisYaw + 0.04],
      ['CIS Malevolence Echo', -565, 590, -385, cisYaw - 0.05],
    ];
    const cisFrigSpecs: [number, number, number, number][] = [
      [60, 240, -300, cisYaw + 0.12],
      [-130, 470, -330, cisYaw - 0.1],
      [150, 40, -625, cisYaw + 0.08],
      [-190, 635, -610, cisYaw - 0.12],
    ];
    const capCount = megaLite ? 3 : venSpecs.length;
    const escCount = megaLite ? 2 : arqRepSpecs.length;
    this.coruscantCwLine = { alliance: [], empire: [] };
    for (let i = 0; i < capCount; i++) {
      const [n, x, y, z, yaw] = venSpecs[i];
      this.buildCoruscantVenator(cwFleet, n, x, y, z, yaw, true);
      this.coruscantCwLine.alliance.push([x, y, z]);
    }
    for (let i = 0; i < escCount; i++) {
      const [x, y, z, yaw] = arqRepSpecs[i];
      this.buildCoruscantSupportShip(cwFleet, 'arquitens', 'alliance', 'clone_wars', x, y, z, yaw);
      this.coruscantCwLine.alliance.push([x, y, z]);
    }
    // High-detail Republic Venator flank cruiser with open dorsal hangar alongside the main broadside line
    this.spawnLazyCapitalShip(cwFleet, 'venator_republic', 1.28, -860, 290, 560, repYaw + 0.12, 0x5ae2ff, 3.8, 'coruscant');
    for (let i = 0; i < capCount; i++) {
      const [n, x, y, z, yaw] = dreadSpecs[i];
      this.buildCoruscantDreadnaught(cwFleet, n, x, y, z, yaw);
      this.coruscantCwLine.empire.push([x, y, z]);
    }
    for (let i = 0; i < escCount; i++) {
      const [x, y, z, yaw] = cisFrigSpecs[i];
      this.buildCoruscantSupportShip(cwFleet, 'cis_frigate', 'empire', 'clone_wars', x, y, z, yaw);
      this.coruscantCwLine.empire.push([x, y, z]);
    }
    // Dedicated CIS Munificent-Class Star Frigates screening the Separatist broadside line
    this.spawnLazyCapitalShip(cwFleet, 'munificent', 1.15, 840, 260, -520, cisYaw + 0.14, 0xff9848, 3.8);
    this.spawnLazyCapitalShip(cwFleet, 'munificent', 1.10, -820, 420, -610, cisYaw - 0.12, 0xff9848, 3.8);

    cwFleet.visible = this.era === 'clone_wars';
    g.add(cwFleet);
  }

  private buildCoruscantStarDestroyer(
    parent: THREE.Group,
    name: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
  ): void {
    const sd = new THREE.Group();
    sd.position.set(x, y, z);
    sd.rotation.order = 'YXZ';
    sd.rotation.y = yaw;

    const engineFlareMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0x62ecff,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const engineCoreSpriteMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0xf4feff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const domeCoreMeshes: THREE.Mesh[] = [];
    const domeGlowMats: THREE.MeshBasicMaterial[] = [];
    let domeLocalPos = new THREE.Vector3(0, 100.5, -112);
    let bridgeLocalPos = new THREE.Vector3(0, 81.5, -112);
    let bridgeBeaconPos = new THREE.Vector3(0, 81.5, -100.2);

    const fotgIsd = cloneFotgModel('isd');
    if (fotgIsd) {
      // Real high-poly PBR Fate of the Galaxy ISD (~360 m, bow faces +Z, stern at -180)
      // Lift so main dagger wedge plane sits at y = 0 and bridge domes tower near y = +71
      fotgIsd.position.set(0, 22.7, 0);
      sd.add(fotgIsd);

      // Cyan-white engine glows seated exactly inside the 3 main + 4 auxiliary bells (measured from isd.glb)
      const mobFleetLite = this.game.input.isMobile;
      attachCapitalEngineGlows(fotgIsd, 'isd', { color: 0x62ecff, lite: mobFleetLite, flareScale: 3.4 });

      // Keep movie-accurate FotG ISD bridge domes & command deck completely free of solid debug primitives (HUD draws crisp 2D reticles!)
      domeLocalPos.set(0, 70.5, -113);
      bridgeLocalPos.set(0, 56.5, -108);
      bridgeBeaconPos.set(0, 56.5, -99.5);
    } else {
      // PBR procedural Imperial Star Destroyer fallback
      const hullNorm = getImperialHullNormalTexture();
      const hullLight = pbrMat(0xdce3ec, 0.44, 0.42, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.55, 0.55) });
      const hullMid = pbrMat(0x9eaab8, 0.48, 0.48, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.5, 0.5) });
      const hullDark = pbrMat(0x424d5c, 0.5, 0.58);
      const darkMetal = pbrMat(0x1b212a, 0.36, 0.72);
      const trenchDark = pbrMat(0x141a22, 0.42, 0.65);
      const winWarmMat = new THREE.MeshBasicMaterial({ color: 0xfff0c2 });
      const winCyanMat = new THREE.MeshBasicMaterial({ color: 0x9cf6ff });
      const engineCoreMat = new THREE.MeshBasicMaterial({ color: 0xe8fdff });
      const engineRingMat = new THREE.MeshBasicMaterial({ color: 0x4ee2ff });

      const wedge = new THREE.Shape();
      wedge.moveTo(0, 182);
      wedge.lineTo(104, -132);
      wedge.lineTo(80, -173);
      wedge.lineTo(-80, -173);
      wedge.lineTo(-104, -132);
      wedge.closePath();

      const hullGeo = new THREE.ExtrudeGeometry(wedge, {
        depth: 29,
        bevelEnabled: true,
        bevelThickness: 3.6,
        bevelSize: 2.6,
        bevelSegments: 1,
      });
      hullGeo.rotateX(Math.PI / 2);
      hullGeo.translate(0, 14.5, 0);
      const hp = hullGeo.attributes.position;
      for (let i = 0; i < hp.count; i++) {
        const vx = hp.getX(i);
        const vy = hp.getY(i);
        const vz = hp.getZ(i);
        const u = clamp((vz + 173) / 355, 0, 1);
        const maxX = Math.max(2.5, lerp(104, 2.5, u));
        const lat = clamp(Math.abs(vx) / maxX, 0, 1);
        hp.setY(i, vy * lerp(1.06, 0.14, Math.pow(u, 0.88)) * (1 - 0.56 * lat));
      }
      hullGeo.computeVertexNormals();
      const hull = new THREE.Mesh(hullGeo, hullLight);
      sd.add(hull);

      const dorsalSpine = new THREE.Mesh(new THREE.BoxGeometry(14, 5, 220), hullMid);
      dorsalSpine.position.set(0, 10.5, 18);
      const ventralBay = new THREE.Mesh(new THREE.BoxGeometry(28, 6, 48), trenchDark);
      ventralBay.position.set(0, -10.5, 26);
      const bayRim = new THREE.Mesh(new THREE.BoxGeometry(30, 1.2, 50), winCyanMat);
      bayRim.position.set(0, -13.2, 26);
      sd.add(dorsalSpine, ventralBay, bayRim);

      for (const side of [-1, 1]) {
        const trenchGroove = new THREE.Mesh(new THREE.BoxGeometry(3.2, 4.4, 292), trenchDark);
        trenchGroove.position.set(side * 51.5, 0.5, 16);
        trenchGroove.rotation.y = side * -0.315;
        sd.add(trenchGroove);
      }

      const warmSpots: [number, number, number, number, number, number][] = [];
      const cyanSpots: [number, number, number, number, number, number][] = [];

      for (const side of [-1, 1]) {
        for (let i = 0; i < 24; i++) {
          const t = i / 23;
          const wz = lerp(-124, 152, t);
          const wx = side * lerp(100, 11, t);
          const wy = lerp(0.8, 0.4, t);
          const target = i % 4 === 0 ? cyanSpots : warmSpots;
          target.push([wx, wy + (i % 2 === 0 ? 0.9 : -0.7), wz, 1.9, 1.15, 4.8]);
        }
      }

      const t1 = new THREE.Mesh(new THREE.BoxGeometry(84, 14, 122), hullMid);
      t1.position.set(0, 18, -74);
      const t2 = new THREE.Mesh(new THREE.BoxGeometry(58, 13, 82), hullLight);
      t2.position.set(0, 30, -90);
      const t3 = new THREE.Mesh(new THREE.BoxGeometry(36, 10, 48), hullMid);
      t3.position.set(0, 40, -104);

      const neck = new THREE.Mesh(new THREE.BoxGeometry(20, 34, 24), hullDark);
      neck.position.set(0, 60, -112);
      const neckCollar = new THREE.Mesh(new THREE.BoxGeometry(25, 6, 28), hullMid);
      neckCollar.position.set(0, 46, -112);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(64, 15, 20), hullLight);
      bridge.position.set(0, 81, -112);
      const bridgeBrow = new THREE.Mesh(new THREE.BoxGeometry(66, 3.2, 22), hullMid);
      bridgeBrow.position.set(0, 88.5, -112);
      const bridgeRecess = new THREE.Mesh(new THREE.BoxGeometry(46, 4.4, 2.2), darkMetal);
      bridgeRecess.position.set(0, 81.5, -101.6);
      const bridgeWin = new THREE.Mesh(new THREE.BoxGeometry(42, 2.4, 1.4), winCyanMat);
      bridgeWin.position.set(0, 81.5, -100.8);

      const commMast = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.6, 26, 8), darkMetal);
      commMast.position.set(0, 101, -112);
      const commCross1 = new THREE.Mesh(new THREE.BoxGeometry(16, 1.4, 1.4), hullMid);
      commCross1.position.set(0, 104, -112);
      const commCross2 = new THREE.Mesh(new THREE.BoxGeometry(10, 1.2, 1.2), hullMid);
      commCross2.position.set(0, 109.5, -112);
      const commTip = new THREE.Mesh(new THREE.SphereGeometry(1.6, 8, 6), winCyanMat);
      commTip.position.set(0, 114.5, -112);

      sd.add(t1, t2, t3, neck, neckCollar, bridge, bridgeBrow, bridgeRecess, bridgeWin, commMast, commCross1, commCross2, commTip);

      for (const side of [-1, 1]) {
        for (let i = 0; i < 8; i++) {
          warmSpots.push([side * 42.3, 18.5, lerp(-128, -22, i / 7), 1.0, 1.3, 4.2]);
        }
        for (let i = 0; i < 6; i++) {
          const target = i % 2 === 0 ? warmSpots : cyanSpots;
          target.push([side * 29.3, 30.5, lerp(-124, -56, i / 5), 1.0, 1.2, 3.8]);
        }
        for (let i = 0; i < 4; i++) {
          cyanSpots.push([side * 18.3, 40.5, lerp(-122, -84, i / 3), 0.9, 1.1, 3.2]);
        }
      }
      for (let i = -3; i <= 3; i++) {
        warmSpots.push([i * 10, 18.5, -12.6, 4.2, 1.3, 1.0]);
        if (Math.abs(i) <= 2) cyanSpots.push([i * 10, 30.5, -48.6, 4.0, 1.2, 1.0]);
      }
      for (let j = 0; j < 4; j++) {
        warmSpots.push([0, 50 + j * 6.5, -99.6, 12, 1.2, 1.0]);
      }

      const winGeo = new THREE.BoxGeometry(1, 1, 1);
      const warmInst = new THREE.InstancedMesh(winGeo, winWarmMat, warmSpots.length);
      const cyanInst = new THREE.InstancedMesh(winGeo, winCyanMat, cyanSpots.length);
      for (let i = 0; i < warmSpots.length; i++) {
        const [wx, wy, wz, sx, sy, sz] = warmSpots[i];
        _m4.compose(_v1.set(wx, wy, wz), _q1.identity(), _v2.set(sx, sy, sz));
        warmInst.setMatrixAt(i, _m4);
      }
      for (let i = 0; i < cyanSpots.length; i++) {
        const [wx, wy, wz, sx, sy, sz] = cyanSpots[i];
        _m4.compose(_v1.set(wx, wy, wz), _q1.identity(), _v2.set(sx, sy, sz));
        cyanInst.setMatrixAt(i, _m4);
      }
      warmInst.instanceMatrix.needsUpdate = true;
      cyanInst.instanceMatrix.needsUpdate = true;
      sd.add(warmInst, cyanInst);

      const domeGeo = new THREE.IcosahedronGeometry(9.2, 1);
      for (const s of [-1, 1]) {
        const stalk = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 3.4, 8.5, 8), darkMetal);
        stalk.position.set(s * 20, 92.5, -112);
        const domeGlow = new THREE.MeshBasicMaterial({ color: 0x52ff78 });
        const dome = new THREE.Mesh(domeGeo, hullMid);
        dome.position.set(s * 20, 100.5, -112);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(9.8, 0.95, 6, 18), domeGlow);
        ring.rotation.x = Math.PI / 2;
        dome.add(ring);
        sd.add(stalk, dome);
        domeCoreMeshes.push(dome);
        domeGlowMats.push(domeGlow);
      }

      const engineSpecs: [number, number, number, number][] = [
        [-36, 1.5, 13.5, 48],
        [0, 1.5, 14.5, 54],
        [36, 1.5, 13.5, 48],
        [-18, 9.5, 6.2, 24],
        [18, 9.5, 6.2, 24],
        [-18, -7.5, 6.2, 24],
        [18, -7.5, 6.2, 24],
      ];
      for (const [ex, ey, er, flareSz] of engineSpecs) {
        const bell = new THREE.Mesh(new THREE.CylinderGeometry(er * 0.95, er * 1.18, 11, 14).rotateX(Math.PI / 2), darkMetal);
        bell.position.set(ex, ey, -174);
        const outerGlow = new THREE.Mesh(new THREE.CircleGeometry(er * 0.92, 14).rotateY(Math.PI), engineRingMat);
        outerGlow.position.set(ex, ey, -179.8);
        const innerCore = new THREE.Mesh(new THREE.CircleGeometry(er * 0.56, 12).rotateY(Math.PI), engineCoreMat);
        innerCore.position.set(ex, ey, -180.2);
        const flare = new THREE.Sprite(engineFlareMat);
        flare.position.set(ex, ey, -184);
        flare.scale.set(flareSz, flareSz, 1);
        sd.add(bell, outerGlow, innerCore, flare);
      }
    }

    const S = 2.4; // True massive ~864 m Star Destroyer scale (~93x X-Wing length!)
    sd.scale.setScalar(S);
    parent.add(sd);
    sd.updateMatrixWorld(true);

    // Register exact multi-slice hull contour colliders (tapered bow + narrow stern bridge!)
    this.registerFittedShipColliders('coruscant', sd, yaw, 'gcw', 10);

    // Register 2 destructible objectives per Star Destroyer: Shield Domes & Command Bridge
    const isHeroFlagship = name === 'ISD Devastator';
    let heroBridgeShieldMesh: THREE.Mesh | null = null;
    let heroBridgeShieldMat: THREE.MeshBasicMaterial | null = null;
    if (isHeroFlagship) {
      heroBridgeShieldMat = new THREE.MeshBasicMaterial({
        color: 0x4ef2ff,
        transparent: true,
        opacity: 0.34,
        wireframe: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      heroBridgeShieldMesh = new THREE.Mesh(new THREE.SphereGeometry(24, 16, 12), heroBridgeShieldMat);
      heroBridgeShieldMesh.position.copy(bridgeLocalPos);
      heroBridgeShieldMesh.scale.set(1.25, 0.72, 0.95);
      sd.add(heroBridgeShieldMesh);
    }

    const domeWorldPos = domeLocalPos.clone().applyMatrix4(sd.matrixWorld);
    const shieldObj = this.createObjective(
      'coruscant',
      `${name}-shields`,
      `${name} Shield Domes`,
      'empire',
      domeWorldPos,
      24 * S,
      300,
      sd,
      domeCoreMeshes,
      domeGlowMats,
      isHeroFlagship
        ? () => {
            this.onCoruscantHeroShieldDestroyed(name);
          }
        : undefined,
      'gcw',
    );

    const bridgeWorldPos = bridgeLocalPos.clone().applyMatrix4(sd.matrixWorld);
    const bridgeMeshes: THREE.Mesh[] = [];
    const bridgeMats: THREE.MeshBasicMaterial[] = [];
    if (!fotgIsd) {
      const bridgeCoreGlow = new THREE.MeshBasicMaterial({ color: 0x52ff78 });
      const bridgeBeacon = new THREE.Mesh(new THREE.BoxGeometry(44, 3.6, 2.4), bridgeCoreGlow);
      bridgeBeacon.position.copy(bridgeBeaconPos);
      sd.add(bridgeBeacon);
      bridgeMeshes.push(bridgeBeacon);
      bridgeMats.push(bridgeCoreGlow);
    }
    const bridgeObj = this.createObjective(
      'coruscant',
      `${name}-bridge`,
      `${name} Command Bridge`,
      'empire',
      bridgeWorldPos,
      23 * S,
      340,
      sd,
      bridgeMeshes,
      bridgeMats,
      isHeroFlagship
        ? () => {
            this.triggerCoruscantFlagshipPlunge(name);
          }
        : undefined,
      'gcw',
      isHeroFlagship ? 12 : 5,
    );
    if (isHeroFlagship && heroBridgeShieldMesh && heroBridgeShieldMat) {
      this.coruscantHeroFlagships.push({
        name,
        era: 'gcw',
        shipGroup: sd,
        basePos: new THREE.Vector3(x, y, z),
        baseYaw: yaw,
        scale: S,
        shieldObj,
        bridgeObj,
        bridgeShieldMesh: heroBridgeShieldMesh,
        bridgeShieldMat: heroBridgeShieldMat,
        shieldFlashT: 0,
        shieldToastMsg: 'DESTROY BRIDGE SHIELD DOMES FIRST!',
        dying: false,
        deathT: 0,
        blastAcc: 0,
        smokeAcc: 0,
        rollDir: 1,
      });
    }
  }

  private buildCoruscantMonCalCruiser(
    parent: THREE.Group,
    name: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
  ): void {
    const mc = new THREE.Group();
    mc.position.set(x, y, z);
    mc.rotation.order = 'YXZ';
    mc.rotation.y = yaw;

    const mcFlareMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0x6ce8ff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mcCoreSpriteMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0xf4feff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const bridgeGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff, transparent: true, opacity: 0, depthWrite: false });
    const shieldGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff, transparent: true, opacity: 0, depthWrite: false });
    const bridgeHalo = new THREE.Mesh(new THREE.TorusGeometry(19, 1.3, 6, 22), bridgeGlow);
    bridgeHalo.rotation.x = Math.PI / 2;
    const shieldRing = new THREE.Mesh(new THREE.TorusGeometry(15.5, 1.2, 6, 20), shieldGlow);
    shieldRing.rotation.x = Math.PI / 2;

    let shieldLocalPos = new THREE.Vector3(0, 25, 56);
    let bridgeLocalPos = new THREE.Vector3(0, 30, -22);

    const fotgHomeOne = cloneFotgModel('homeone');
    if (fotgHomeOne) {
      // Real high-poly PBR Fate of the Galaxy Mon Calamari Home One (~300 m, prow +Z, stern -150)
      mc.add(fotgHomeOne);

      // Sky-blue engine glows seated on the 4 measured MC80 stern bells
      attachCapitalEngineGlows(fotgHomeOne, 'homeone', { color: 0x6ce8ff, lite: this.game.input.isMobile, flareScale: 4.2 });

      shieldLocalPos.set(0, 14, 52);
      bridgeLocalPos.set(0, 18, -24);
    } else {
      // PBR procedural Mon Calamari MC80 Cruiser fallback
      const ivoryPearl = pbrMat(0xefe8da, 0.36, 0.28);
      const champagne = pbrMat(0xd6be92, 0.38, 0.34);
      const seafoam = pbrMat(0xa4c0b8, 0.42, 0.32);
      const darkMetal = pbrMat(0x262e3a, 0.38, 0.7);
      const viewportCyan = new THREE.MeshBasicMaterial({ color: 0x76f4ff });
      const viewportWarm = new THREE.MeshBasicMaterial({ color: 0xffe9aa });
      const ionBlue = new THREE.MeshBasicMaterial({ color: 0x52dcff });
      const ionCore = new THREE.MeshBasicMaterial({ color: 0xeafcff });

      const pts: THREE.Vector2[] = [
        new THREE.Vector2(0.01, -146),
        new THREE.Vector2(21, -134),
        new THREE.Vector2(36, -94),
        new THREE.Vector2(42, -26),
        new THREE.Vector2(39, 44),
        new THREE.Vector2(28, 102),
        new THREE.Vector2(13, 134),
        new THREE.Vector2(0.01, 146),
      ];
      const mainGeo = new THREE.LatheGeometry(pts, 24);
      mainGeo.rotateX(Math.PI / 2);
      mainGeo.scale(1.22, 0.56, 1.0);
      const mainHull = new THREE.Mesh(mainGeo, ivoryPearl);
      mc.add(mainHull);

      const blisterSpecs: [number, number, number, number, number, number, THREE.Material][] = [
        [0, 15, 22, 23, 11.5, 62, champagne],
        [4, 17, -42, 18, 10, 44, seafoam],
        [-5, -13, -18, 27, 11, 74, champagne],
        [31, 5, -24, 22, 10.5, 66, ivoryPearl],
        [-30, 6, -16, 21, 10, 62, ivoryPearl],
        [27, 8, 56, 15, 7.5, 38, champagne],
        [-26, 7, 62, 14, 7, 36, seafoam],
        [14, -10, 74, 14, 7, 32, ivoryPearl],
        [-16, -9, -68, 18, 8.5, 42, seafoam],
        [20, 11, -78, 15, 8, 34, champagne],
      ];
      const sphereBase = new THREE.SphereGeometry(1, 14, 10);
      for (const [bx, by, bz, sx, sy, sz, mat] of blisterSpecs) {
        const m = new THREE.Mesh(sphereBase, mat);
        m.position.set(bx, by, bz);
        m.scale.set(sx, sy, sz);
        mc.add(m);
      }

      for (const side of [-1, 1]) {
        const fin = new THREE.Mesh(sphereBase, champagne);
        fin.position.set(side * 56, 0, -24);
        fin.scale.set(24, 5.5, 46);
        fin.rotation.y = side * -0.22;

        const finTip = new THREE.Mesh(sphereBase, seafoam);
        finTip.position.set(side * 74, 0, -34);
        finTip.scale.set(10, 4.2, 22);

        const finGlow = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.0, 26), viewportCyan);
        finGlow.position.set(side * 79, 0.4, -34);
        mc.add(fin, finTip, finGlow);
      }

      for (const side of [-1, 1]) {
        const ribbonUpper = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.2, 118), viewportCyan);
        ribbonUpper.position.set(side * 46, 4.5, -4);
        const ribbonLower = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.6, 92), viewportWarm);
        ribbonLower.position.set(side * 43, -2.5, 10);
        mc.add(ribbonUpper, ribbonLower);
      }
      const mcWinGeo = new THREE.BoxGeometry(1.4, 1.6, 5.2);
      const mcWinCount = 32;
      const mcWinInst = new THREE.InstancedMesh(mcWinGeo, viewportCyan, mcWinCount);
      let wIdx = 0;
      for (const side of [-1, 1]) {
        for (let i = 0; i < 16; i++) {
          const t = i / 15;
          const wz = lerp(-105, 108, t);
          const bulge = Math.sin(t * Math.PI);
          const wx = side * (16 + bulge * 32);
          const wy = 9.5 + bulge * 4.5;
          _m4.compose(_v1.set(wx, wy, wz), _q1.identity(), _v2.set(1, 1, 1));
          mcWinInst.setMatrixAt(wIdx++, _m4);
        }
      }
      mcWinInst.instanceMatrix.needsUpdate = true;
      mc.add(mcWinInst);

      const bridgeDome = new THREE.Mesh(sphereBase, ivoryPearl);
      bridgeDome.position.set(0, 29, -22);
      bridgeDome.scale.set(17, 11.5, 30);
      const bridgeViewport = new THREE.Mesh(new THREE.BoxGeometry(16, 2.2, 2.2), viewportCyan);
      bridgeViewport.position.set(0, 31, 7.5);
      bridgeHalo.position.set(0, 30, -22);
      mc.add(bridgeDome, bridgeViewport, bridgeHalo);

      const shieldPod = new THREE.Mesh(sphereBase, seafoam);
      shieldPod.position.set(0, 24, 56);
      shieldPod.scale.set(14.5, 9.5, 22);
      shieldRing.position.set(0, 25, 56);
      mc.add(shieldPod, shieldRing);

      const engOffsets: [number, number, number, number][] = [
        [0, 4, 9.2, 34],
        [-20, 2, 7.8, 28],
        [20, 2, 7.8, 28],
        [-36, -2, 5.8, 22],
        [36, -2, 5.8, 22],
        [-11, -8, 6.2, 22],
        [11, -8, 6.2, 22],
        [-27, 9, 4.6, 17],
        [27, 9, 4.6, 17],
      ];
      for (const [ex, ey, er, flareSz] of engOffsets) {
        const cowling = new THREE.Mesh(new THREE.CylinderGeometry(er * 1.12, er * 1.25, 15, 12).rotateX(Math.PI / 2), darkMetal);
        cowling.position.set(ex, ey, -138);
        const disc = new THREE.Mesh(new THREE.CircleGeometry(er, 12).rotateY(Math.PI), ionBlue);
        disc.position.set(ex, ey, -145.6);
        const core = new THREE.Mesh(new THREE.CircleGeometry(er * 0.54, 10).rotateY(Math.PI), ionCore);
        core.position.set(ex, ey, -146.0);
        const flare = new THREE.Sprite(mcFlareMat);
        flare.position.set(ex, ey, -149.5);
        flare.scale.set(flareSz, flareSz, 1);
        mc.add(cowling, disc, core, flare);
      }
    }

    const S = 2.3; // True massive ~690 m MC80 Home One scale (matches canonical ratio to ISD!)
    mc.scale.setScalar(S);
    parent.add(mc);
    mc.updateMatrixWorld(true);

    // Register exact multi-slice hull contour colliders
    this.registerFittedShipColliders('coruscant', mc, yaw, 'gcw', 8);

    // Register 2 Alliance objectives (when player is Empire): Shield Pod & Command Blister
    const isHeroFlagship = name === 'MC80 Home One';
    let heroBridgeShieldMesh: THREE.Mesh | null = null;
    let heroBridgeShieldMat: THREE.MeshBasicMaterial | null = null;
    if (isHeroFlagship) {
      heroBridgeShieldMat = new THREE.MeshBasicMaterial({
        color: 0x4ef2ff,
        transparent: true,
        opacity: 0.34,
        wireframe: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      heroBridgeShieldMesh = new THREE.Mesh(new THREE.SphereGeometry(24, 16, 12), heroBridgeShieldMat);
      heroBridgeShieldMesh.position.copy(bridgeLocalPos);
      heroBridgeShieldMesh.scale.set(1.15, 0.72, 1.35);
      mc.add(heroBridgeShieldMesh);
    }

    const shieldWorld = shieldLocalPos.clone().applyMatrix4(mc.matrixWorld);
    const shieldObj = this.createObjective(
      'coruscant',
      `${name}-shield`,
      `${name} Shield Pod`,
      'alliance',
      shieldWorld,
      23 * S,
      300,
      mc,
      fotgHomeOne ? [] : [shieldRing],
      fotgHomeOne ? [] : [shieldGlow],
      isHeroFlagship
        ? () => {
            this.onCoruscantHeroShieldDestroyed(name);
          }
        : undefined,
      'gcw',
    );

    const bridgeWorld = bridgeLocalPos.clone().applyMatrix4(mc.matrixWorld);
    const bridgeObj = this.createObjective(
      'coruscant',
      `${name}-command`,
      `${name} Command Blister`,
      'alliance',
      bridgeWorld,
      25 * S,
      340,
      mc,
      fotgHomeOne ? [] : [bridgeHalo],
      fotgHomeOne ? [] : [bridgeGlow],
      isHeroFlagship
        ? () => {
            this.triggerCoruscantFlagshipPlunge(name);
          }
        : undefined,
      'gcw',
      isHeroFlagship ? 12 : 5,
    );
    if (isHeroFlagship && heroBridgeShieldMesh && heroBridgeShieldMat) {
      this.coruscantHeroFlagships.push({
        name,
        era: 'gcw',
        shipGroup: mc,
        basePos: new THREE.Vector3(x, y, z),
        baseYaw: yaw,
        scale: S,
        shieldObj,
        bridgeObj,
        bridgeShieldMesh: heroBridgeShieldMesh,
        bridgeShieldMat: heroBridgeShieldMat,
        shieldFlashT: 0,
        shieldToastMsg: 'DESTROY SHIELD POD FIRST!',
        dying: false,
        deathT: 0,
        blastAcc: 0,
        smokeAcc: 0,
        rollDir: -1,
      });
    }
  }

  private buildCoruscantVenator(
    parent: THREE.Group,
    name: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    useHighDetailRepublicVariant = true,
  ): void {
    const ven = new THREE.Group();
    ven.position.set(x, y, z);
    ven.rotation.order = 'YXZ';
    ven.rotation.y = yaw;

    const engFlareMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0x5ae2ff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const bridgeGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff, transparent: true, opacity: 0, depthWrite: false });
    const bayGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff, transparent: true, opacity: 0, depthWrite: false });
    const bridgeRing = new THREE.Mesh(new THREE.TorusGeometry(16, 1.2, 6, 20).rotateX(Math.PI / 2), bridgeGlow);
    const bayRing = new THREE.Mesh(new THREE.TorusGeometry(14, 1.1, 6, 18).rotateX(Math.PI / 2), bayGlow);
    const bridgeLocal = new THREE.Vector3(0, 44, -90);
    const bayLocal = useHighDetailRepublicVariant ? new THREE.Vector3(0, -10, 92) : new THREE.Vector3(0, 14, 48);

    const fotgVenator = cloneFotgSafe('venator');
    if (useHighDetailRepublicVariant) {
      // ALL Coruscant Republic Venators mount high-detail venator_republic.glb with visibly OPEN deep dorsal hangar bay!
      const fallbackModel = !hasFotgModel('venator_republic') ? fotgVenator : null;
      if (fallbackModel) {
        ven.add(fallbackModel);
        attachCapitalEngineGlows(fallbackModel, 'venator', { color: 0x5ae2ff, lite: this.game.isMobileGraphics, flareScale: 3.8 });
      }
      this.attachLazyFotgModel(ven, 'venator_republic', {
        scale: 0.92,
        fallback: fallbackModel,
        engineGlowColor: 0x5ae2ff,
        flareScale: 3.8,
        onAttached: (mdl) => {
          const hangar = buildVenatorDorsalHangar(this.game.isMobileGraphics, 'venator_republic');
          mdl.add(hangar.group);
          this.venatorLaunchBays.push({
            mapId: 'coruscant',
            era: 'clone_wars',
            root: mdl,
            points: hangar.launchPoints,
            fieldMat: hangar.fieldMat,
          });
        },
      });
    } else if (fotgVenator) {
      ven.add(fotgVenator);
      // Cyan engine glows seated inside the twin main bells + centreline booster (measured from venator.glb)
      attachCapitalEngineGlows(fotgVenator, 'venator', { color: 0x5ae2ff, lite: this.game.isMobileGraphics, flareScale: 3.8 });
      // Illuminated open dorsal hangar bay along the red spine trench: launches live Republic fighters
      const hangar = buildVenatorDorsalHangar(this.game.isMobileGraphics, 'venator');
      fotgVenator.add(hangar.group);
      this.venatorLaunchBays.push({ mapId: 'coruscant', era: 'clone_wars', root: fotgVenator, points: hangar.launchPoints, fieldMat: hangar.fieldMat });
    } else {
      // Procedural PBR Republic Venator Star Destroyer fallback with crimson stripe & twin command towers
      const hullNorm = getImperialHullNormalTexture();
      const repLight = pbrMat(0xdce2e8, 0.42, 0.44, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.5, 0.5) });
      const repMid = pbrMat(0x8c98a6, 0.46, 0.5);
      const repCrimson = pbrMat(0x9a2222, 0.44, 0.34);
      const darkMetal = pbrMat(0x222a34, 0.38, 0.72);
      const winCyan = new THREE.MeshBasicMaterial({ color: 0x7ef4ff });

      const wedge = new THREE.Shape();
      wedge.moveTo(0, 170);
      wedge.lineTo(86, -98);
      wedge.lineTo(54, -108);
      wedge.lineTo(68, -158);
      wedge.lineTo(-68, -158);
      wedge.lineTo(-54, -108);
      wedge.lineTo(-86, -98);
      wedge.closePath();

      const hullGeo = new THREE.ExtrudeGeometry(wedge, {
        depth: 22,
        bevelEnabled: true,
        bevelThickness: 2.8,
        bevelSize: 2.2,
        bevelSegments: 1,
      });
      hullGeo.rotateX(Math.PI / 2);
      hullGeo.translate(0, 11, 0);
      const hull = new THREE.Mesh(hullGeo, repLight);
      const crimsonStripe = new THREE.Mesh(new THREE.BoxGeometry(16, 2.4, 240), repCrimson);
      crimsonStripe.position.set(0, 12.6, 12);
      const dorsalBay = new THREE.Mesh(new THREE.BoxGeometry(10, 1.4, 155), winCyan);
      dorsalBay.position.set(0, 13.8, 36);
      ven.add(hull, crimsonStripe, dorsalBay);

      // Iconic twin Republic bridge towers at stern
      for (const s of [-1, 1]) {
        const towerNeck = new THREE.Mesh(new THREE.BoxGeometry(9, 28, 16), repMid);
        towerNeck.position.set(s * 16, 26, -96);
        const towerHead = new THREE.Mesh(new THREE.BoxGeometry(15, 11, 20), repLight);
        towerHead.position.set(s * 16, 44, -96);
        const towerWin = new THREE.Mesh(new THREE.BoxGeometry(12, 2.4, 1.4), winCyan);
        towerWin.position.set(s * 16, 44, -85.5);
        ven.add(towerNeck, towerHead, towerWin);
      }

      for (const ex of [-34, -14, 14, 34]) {
        const bell = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 10, 10, 10).rotateX(Math.PI / 2), darkMetal);
        bell.position.set(ex, 0, -160);
        const sp = new THREE.Sprite(engFlareMat);
        sp.position.set(ex, 0, -168);
        sp.scale.set(42, 42, 1);
        ven.add(bell, sp);
      }

      bridgeRing.position.copy(bridgeLocal);
      bayRing.position.copy(bayLocal);
      ven.add(bridgeRing, bayRing);
    }

    const S = 2.05; // True massive ~718 m Republic Venator-class Star Destroyer scale
    ven.scale.setScalar(S);
    parent.add(ven);
    ven.updateMatrixWorld(true);

    this.registerFittedShipColliders('coruscant', ven, yaw, 'clone_wars', 14);

    const isHeroFlagship = name === 'Venator Resolute';
    let heroBridgeShieldMesh: THREE.Mesh | null = null;
    let heroBridgeShieldMat: THREE.MeshBasicMaterial | null = null;
    let shieldNodeObj: AssaultObjective | null = null;
    if (isHeroFlagship) {
      heroBridgeShieldMat = new THREE.MeshBasicMaterial({
        color: 0x4ef2ff,
        transparent: true,
        opacity: 0.34,
        wireframe: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      heroBridgeShieldMesh = new THREE.Mesh(new THREE.SphereGeometry(25, 16, 12), heroBridgeShieldMat);
      heroBridgeShieldMesh.position.copy(bridgeLocal);
      heroBridgeShieldMesh.scale.set(1.25, 0.78, 0.98);
      ven.add(heroBridgeShieldMesh);

      const shieldNodeLocal = new THREE.Vector3(0, 56, -90);
      const shieldNodeWorld = shieldNodeLocal.clone().applyMatrix4(ven.matrixWorld);
      const domeCageMat = new THREE.MeshBasicMaterial({
        color: 0x4ef2ff,
        wireframe: true,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const domeCage = new THREE.Mesh(new THREE.IcosahedronGeometry(11.5, 1), domeCageMat);
      domeCage.position.copy(shieldNodeLocal);
      ven.add(domeCage);
      shieldNodeObj = this.createObjective(
        'coruscant',
        `${name}-shields`,
        `${name} Bridge Shield Domes`,
        'alliance',
        shieldNodeWorld,
        24 * S,
        300,
        ven,
        [domeCage],
        [domeCageMat],
        () => {
          this.onCoruscantHeroShieldDestroyed(name);
        },
        'clone_wars',
        5,
      );
    }

    const bridgeWorld = bridgeLocal.clone().applyMatrix4(ven.matrixWorld);
    const bridgeObj = this.createObjective(
      'coruscant',
      `${name}-bridges`,
      `${name} Twin Bridges`,
      'alliance',
      bridgeWorld,
      25 * S,
      320,
      ven,
      fotgVenator ? [] : [bridgeRing],
      fotgVenator ? [] : [bridgeGlow],
      isHeroFlagship
        ? () => {
            this.triggerCoruscantFlagshipPlunge(name);
          }
        : undefined,
      'clone_wars',
      isHeroFlagship ? 10 : 3,
    );
    if (isHeroFlagship && shieldNodeObj && heroBridgeShieldMesh && heroBridgeShieldMat) {
      this.coruscantHeroFlagships.push({
        name,
        era: 'clone_wars',
        shipGroup: ven,
        basePos: new THREE.Vector3(x, y, z),
        baseYaw: yaw,
        scale: S,
        shieldObj: shieldNodeObj,
        bridgeObj,
        bridgeShieldMesh: heroBridgeShieldMesh,
        bridgeShieldMat: heroBridgeShieldMat,
        shieldFlashT: 0,
        shieldToastMsg: 'DESTROY BRIDGE SHIELD DOMES FIRST!',
        dying: false,
        deathT: 0,
        blastAcc: 0,
        smokeAcc: 0,
        rollDir: 1,
      });
    }

    const bayWorld = bayLocal.clone().applyMatrix4(ven.matrixWorld);
    this.createObjective(
      'coruscant',
      `${name}-hangar`,
      `${name} Dorsal Hangar`,
      'alliance',
      bayWorld,
      23 * S,
      280,
      ven,
      fotgVenator ? [] : [bayRing],
      fotgVenator ? [] : [bayGlow],
      undefined,
      'clone_wars',
      3,
    );
  }

  private buildCoruscantDreadnaught(
    parent: THREE.Group,
    name: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
  ): void {
    const dr = new THREE.Group();
    dr.position.set(x, y, z);
    dr.rotation.order = 'YXZ';
    dr.rotation.y = yaw;

    const engFlareMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0xff9848,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const spireGlow = new THREE.MeshBasicMaterial({ color: 0x52ff78, transparent: true, opacity: 0, depthWrite: false });
    const coreGlow = new THREE.MeshBasicMaterial({ color: 0x52ff78, transparent: true, opacity: 0, depthWrite: false });
    const spireRing = new THREE.Mesh(new THREE.TorusGeometry(14, 1.15, 6, 18).rotateX(Math.PI / 2), spireGlow);
    const coreRing = new THREE.Mesh(new THREE.TorusGeometry(15, 1.15, 6, 18).rotateX(Math.PI / 2), coreGlow);
    const spireLocal = new THREE.Vector3(0, 48, -64);
    const coreLocal = new THREE.Vector3(0, 16, 52);

    const fotgDread = cloneFotgSafe('dreadnaught');
    if (fotgDread) {
      dr.add(fotgDread);
      // Separatist orange engine glows seated in the 5 recessed aft bells (measured from dreadnaught.glb)
      attachCapitalEngineGlows(fotgDread, 'dreadnaught', { color: 0xff9848, lite: this.game.isMobileGraphics, flareScale: 3.8 });
    } else {
      // Procedural PBR Separatist Providence / Dreadnaught Heavy Cruiser fallback
      const hullNorm = getImperialHullNormalTexture();
      const cisSlate = pbrMat(0x5a6778, 0.44, 0.56, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.5, 0.5) });
      const cisBlue = pbrMat(0x3a4f70, 0.42, 0.52);
      const cisDark = pbrMat(0x232a36, 0.36, 0.72);
      const cisGlow = new THREE.MeshBasicMaterial({ color: 0xff6442 });

      const mainSpine = new THREE.Mesh(new THREE.CylinderGeometry(20, 28, 285, 12).rotateX(Math.PI / 2), cisSlate);
      mainSpine.scale.set(1.15, 0.72, 1.0);
      const prow = new THREE.Mesh(new THREE.ConeGeometry(22, 62, 10).rotateX(Math.PI / 2), cisBlue);
      prow.position.set(0, 0, 172);
      prow.scale.set(1.1, 0.65, 1.0);
      const dorsalFin = new THREE.Mesh(new THREE.BoxGeometry(10, 42, 42), cisDark);
      dorsalFin.position.set(0, 28, -64);
      const sensorTower = new THREE.Mesh(new THREE.CylinderGeometry(5, 8, 26, 10), cisBlue);
      sensorTower.position.set(0, 52, -64);
      const bridgeVisor = new THREE.Mesh(new THREE.BoxGeometry(16, 2.6, 2.2), cisGlow);
      bridgeVisor.position.set(0, 48, -51);
      dr.add(mainSpine, prow, dorsalFin, sensorTower, bridgeVisor);

      for (const side of [-1, 1]) {
        const flankPod = new THREE.Mesh(new THREE.BoxGeometry(16, 14, 148), cisBlue);
        flankPod.position.set(side * 34, -2, -16);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.2, 124), cisGlow);
        strip.position.set(side * 42.5, 0, -14);
        dr.add(flankPod, strip);
      }

      for (const [ex, ey] of [[-20, 0], [0, 4], [20, 0]] as const) {
        const bell = new THREE.Mesh(new THREE.CylinderGeometry(8, 9.5, 10, 10).rotateX(Math.PI / 2), cisDark);
        bell.position.set(ex, ey, -146);
        const sp = new THREE.Sprite(engFlareMat);
        sp.position.set(ex, ey, -154);
        sp.scale.set(42, 42, 1);
        dr.add(bell, sp);
      }

      spireRing.position.copy(spireLocal);
      coreRing.position.copy(coreLocal);
      dr.add(spireRing, coreRing);
    }

    const S = 2.8; // ~686 m Separatist heavy cruiser: canon-consistent with the ~718 m Venator (1088 m vs 1137 m)
    dr.scale.setScalar(S);
    parent.add(dr);
    dr.updateMatrixWorld(true);

    this.registerFittedShipColliders('coruscant', dr, yaw, 'clone_wars', 10);

    const isHeroFlagship = name === 'CIS Invisible Hand';
    let heroBridgeShieldMesh: THREE.Mesh | null = null;
    let heroBridgeShieldMat: THREE.MeshBasicMaterial | null = null;
    if (isHeroFlagship) {
      heroBridgeShieldMat = new THREE.MeshBasicMaterial({
        color: 0x4ef2ff,
        transparent: true,
        opacity: 0.34,
        wireframe: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      heroBridgeShieldMesh = new THREE.Mesh(new THREE.SphereGeometry(22, 16, 12), heroBridgeShieldMat);
      heroBridgeShieldMesh.position.copy(spireLocal);
      heroBridgeShieldMesh.scale.set(0.95, 1.25, 0.95);
      dr.add(heroBridgeShieldMesh);
    }

    const spireWorld = spireLocal.clone().applyMatrix4(dr.matrixWorld);
    const bridgeObj = this.createObjective(
      'coruscant',
      `${name}-spire`,
      `${name} Command Spire`,
      'empire',
      spireWorld,
      24 * S,
      320,
      dr,
      fotgDread ? [] : [spireRing],
      fotgDread ? [] : [spireGlow],
      isHeroFlagship
        ? () => {
            this.triggerCoruscantFlagshipPlunge(name);
          }
        : undefined,
      'clone_wars',
      isHeroFlagship ? 10 : 3,
    );

    const coreWorld = coreLocal.clone().applyMatrix4(dr.matrixWorld);
    const shieldObj = this.createObjective(
      'coruscant',
      `${name}-reactor`,
      isHeroFlagship ? `${name} Bridge Shield Generator` : `${name} Dorsal Reactor`,
      'empire',
      coreWorld,
      23 * S,
      280,
      dr,
      fotgDread ? [] : [coreRing],
      fotgDread ? [] : [coreGlow],
      isHeroFlagship
        ? () => {
            this.onCoruscantHeroShieldDestroyed(name);
          }
        : undefined,
      'clone_wars',
      isHeroFlagship ? 5 : 3,
    );
    if (isHeroFlagship && heroBridgeShieldMesh && heroBridgeShieldMat) {
      this.coruscantHeroFlagships.push({
        name,
        era: 'clone_wars',
        shipGroup: dr,
        basePos: new THREE.Vector3(x, y, z),
        baseYaw: yaw,
        scale: S,
        shieldObj,
        bridgeObj,
        bridgeShieldMesh: heroBridgeShieldMesh,
        bridgeShieldMat: heroBridgeShieldMat,
        shieldFlashT: 0,
        shieldToastMsg: 'DESTROY BRIDGE SHIELD GENERATOR FIRST!',
        dying: false,
        deathT: 0,
        blastAcc: 0,
        smokeAcc: 0,
        rollDir: -1,
      });
    }
  }

  private buildCoruscantSupportShip(
    parent: THREE.Group,
    kind: 'arquitens' | 'nebulonb' | 'cis_frigate' | 'interdictor' | 'mc40' | 'gr75',
    faction: AssaultFaction,
    era: AssaultEra,
    x: number,
    y: number,
    z: number,
    yaw: number,
  ): void {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    grp.rotation.y = yaw;

    const flareColor = faction === 'alliance' ? 0x62ecff : era === 'clone_wars' ? 0xff9848 : 0x5ce4ff;
    const flareMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: flareColor,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const modelKey = kind === 'cis_frigate' ? 'dreadnaught' : kind;
    const fotg = cloneFotgSafe(modelKey);
    if (kind === 'cis_frigate') {
      // Mount authentic CIS Munificent-Class Star Frigate (munificent.glb) with lightweight dreadnaught fallback
      if (fotg) {
        fotg.scale.setScalar(0.52);
        grp.add(fotg);
      }
      this.attachLazyFotgModel(grp, 'munificent', {
        scale: 0.78,
        fallback: fotg,
        engineGlowColor: flareColor,
        flareScale: 3.8,
      });
    } else if (fotg) {
      if (kind === 'interdictor' || kind === 'mc40') {
        fotg.scale.setScalar(1.18);
      }
      grp.add(fotg);
      // Engine glows seated on the measured nozzle bells of each escort model
      attachCapitalEngineGlows(fotg, modelKey as 'dreadnaught' | 'arquitens' | 'nebulonb' | 'interdictor' | 'mc40' | 'gr75', {
        color: flareColor,
        lite: this.game.isMobileGraphics,
        flareScale: 4.0,
      });
    } else {
      const hullNorm = getImperialHullNormalTexture();
      const lightMat = pbrMat(0xd2dce6, 0.44, 0.48, {
        normalMap: hullNorm,
        normalScale: new THREE.Vector2(0.45, 0.45),
      });
      const darkMat = pbrMat(0x28303c, 0.4, 0.7);
      const accentMat = pbrMat(
        kind === 'arquitens' && era === 'clone_wars' ? 0x9c2626 : 0x8b98a8,
        0.44,
        0.44,
      );

      if (kind === 'nebulonb') {
        const frontHead = new THREE.Mesh(new THREE.BoxGeometry(22, 26, 48), lightMat);
        frontHead.position.set(0, 4, 42);
        const spar = new THREE.Mesh(new THREE.BoxGeometry(8, 7, 62), darkMat);
        spar.position.set(0, 2, -6);
        const aft = new THREE.Mesh(new THREE.BoxGeometry(18, 16, 30), accentMat);
        aft.position.set(0, 2, -48);
        const sp = new THREE.Sprite(flareMat);
        sp.position.set(0, 2, -66);
        sp.scale.set(28, 20, 1);
        grp.add(frontHead, spar, aft, sp);
      } else {
        const hull = new THREE.Mesh(new THREE.BoxGeometry(34, 10, 118), lightMat);
        const prowL = new THREE.Mesh(new THREE.BoxGeometry(10, 7, 46), accentMat);
        prowL.position.set(-10, 0, 68);
        const prowR = prowL.clone();
        prowR.position.x = 10;
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(16, 10, 16), darkMat);
        bridge.position.set(0, 10, -28);
        const sp = new THREE.Sprite(flareMat);
        sp.position.set(0, 0, -64);
        sp.scale.set(30, 22, 1);
        grp.add(hull, prowL, prowR, bridge, sp);
      }
    }

    const supScale = kind === 'nebulonb' ? 1.15 : 1.3; // ~176-201 m frigate scale (~1/4.5 of ISD)
    grp.scale.setScalar(supScale);
    parent.add(grp);
    this.registerFittedShipColliders('coruscant', grp, yaw, era, 8);
  }

  private onCoruscantHeroShieldDestroyed(shipName: string): void {
    for (let i = 0; i < this.coruscantHeroFlagships.length; i++) {
      const fs = this.coruscantHeroFlagships[i];
      if (fs.name !== shipName) continue;
      fs.bridgeShieldMesh.visible = false;
      this.game.fx.burst(fs.bridgeObj.pos, 0x58f2ff, 62, 34, { life: 0.95, gravity: 0, drag: 1.3 });
      this.game.fx.flash(fs.bridgeObj.pos, 0x80f8ff, 30, 0.5);
      this.game.hud?.flare('#66f4ff', 0.8, 0.5, 0.45, 0.65);
      this.game.hud?.toast(`${shipName.toUpperCase()} BRIDGE SHIELDS DOWN -- STRIKE COMMAND BRIDGE!`, '#ff5c48');
      this.rebuildTargets();
      break;
    }
  }

  private triggerCoruscantFlagshipPlunge(shipName: string): void {
    for (let i = 0; i < this.coruscantHeroFlagships.length; i++) {
      const fs = this.coruscantHeroFlagships[i];
      if (fs.name !== shipName || fs.dying) continue;
      fs.dying = true;
      fs.deathT = 0;
      fs.blastAcc = 0;
      fs.smokeAcc = 0;
      fs.bridgeShieldMesh.visible = false;
      this.game.fx.explosion(fs.bridgeObj.pos, 5.8);
      this.game.fx.flash(fs.bridgeObj.pos, 0xffaa42, 58, 0.9);
      this.game.debris?.burst(fs.bridgeObj.pos, 20, 3.0, 82);
      this.game.hud?.flare('#ff9438', 0.9, 0.5, 0.46, 0.9);
      this.game.hud?.toast(`${shipName.toUpperCase()} BRIDGE SHATTERED -- PLUNGING INTO CORUSCANT!`, '#ffd84f');
      break;
    }
  }

  private updateCoruscant(dt: number): void {
    // Keep cosmic skybox + distant Coruscant planet locked cleanly to camera position
    if (this.coruscantSkyboxGroup) {
      this.coruscantSkyboxGroup.position.copy(this.game.camera.position);
    }

    // Hero flagship bridge shield animations & Revenge of the Sith atmospheric death plunge
    this.coruscantShieldToastCD = Math.max(0, this.coruscantShieldToastCD - dt);
    for (let i = 0; i < this.coruscantHeroFlagships.length; i++) {
      const fs = this.coruscantHeroFlagships[i];
      if (fs.era !== this.era) continue;
      if (fs.shieldFlashT > 0) {
        fs.shieldFlashT = Math.max(0, fs.shieldFlashT - dt);
      }
      if (fs.bridgeShieldMesh.visible) {
        const k = fs.shieldFlashT / 0.42;
        _cA.setHex(0x4ef2ff).lerp(_cB.setHex(0xffffff), k);
        fs.bridgeShieldMat.color.copy(_cA);
        fs.bridgeShieldMat.opacity = 0.28 + Math.sin(this.elapsed * 4.2 + i) * 0.06 + k * 0.52;
      }
      if (fs.dying) {
        fs.deathT += dt;
        const p = clamp(fs.deathT / 14.0, 0, 1);
        const ease = p * p * (3 - 2 * p);
        const fwdX = Math.sin(fs.baseYaw);
        const fwdZ = Math.cos(fs.baseYaw);
        fs.shipGroup.rotation.set(ease * 0.34, fs.baseYaw + ease * 0.08 * fs.rollDir, ease * 0.42 * fs.rollDir);
        fs.shipGroup.position.set(
          fs.basePos.x + fwdX * ease * 210,
          fs.basePos.y - ease * 480,
          fs.basePos.z + fwdZ * ease * 210,
        );
        fs.shipGroup.updateMatrixWorld(true);

        fs.blastAcc += dt;
        if (fs.deathT < 13.5 && fs.blastAcc >= 0.24) {
          fs.blastAcc = 0;
          const sweepZ = lerp(-145, 165, clamp(fs.deathT / 11.5, 0, 1)) + (this.rnd() - 0.5) * 45;
          const sweepX = (this.rnd() - 0.5) * 58;
          const sweepY = 6 + this.rnd() * 24;
          _v1.set(sweepX, sweepY, sweepZ).applyMatrix4(fs.shipGroup.matrixWorld);
          this.game.fx.explosion(_v1, 2.6 + this.rnd() * 2.2);
          this.game.fx.flash(_v1, 0xffaa44, 30, 0.4);
          this.game.fx.burst(_v1, 0xff7824, 32, 26, { life: 1.2, gravity: 0, drag: 1.1 });
          if (this.rnd() < 0.45) {
            this.game.debris?.burst(_v1, 6, 2.2, 60);
          }
          if (this.rnd() < 0.55) {
            this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.5, _v1) : this.game.audio.explosion(_v1);
          }
        }

        fs.smokeAcc += dt;
        if (fs.deathT < 14.0 && fs.smokeAcc >= 0.14) {
          fs.smokeAcc = 0;
          _v2.set((this.rnd() - 0.5) * 32, 24 + this.rnd() * 14, -75 + (this.rnd() - 0.5) * 90)
            .applyMatrix4(fs.shipGroup.matrixWorld);
          this.game.fx.burst(_v2, 0x262220, 14, 18, { life: 2.3, gravity: 0, up: 12, drag: 0.7 });
        }
      }
    }

    // High-intensity Revenge of the Sith point-blank interleaved capital ship broadsides across 12 warships!
    this.coruscantBroadsideCD -= dt;
    this.coruscantTurboAudioCD = Math.max(0, this.coruscantTurboAudioCD - dt);
    if (this.coruscantBroadsideCD <= 0) {
      this.coruscantBroadsideCD = 0.05 + this.rnd() * 0.055;
      const salvoCount = this.coruscantMegaBattle && this.era === 'clone_wars' ? (this.rnd() < 0.6 ? 5 : 4) : this.rnd() < 0.6 ? 3 : 2;
      const playerPos = this.game.activeShip?.pos;

      // Interleaved close-quarters opposing warship duel pairs (matches live 3D fleet positions!)
      const duelPairs: [[number, number, number], [number, number, number]][] =
        this.era === 'clone_wars'
          ? [
              [[-210, 265, 160], [215, 135, -120]],    // Resolute vs Invisible Hand (center broadside!)
              [[-685, 250, -490], [-670, 115, 240]],   // Negotiator vs Providence Spear (west duel)
              [[690, 90, -430], [660, 275, 340]],      // Steadfast vs Ironclad (east duel)
              [[-450, 185, -140], [-420, 45, 55]],     // Arquitens vs CIS Frigate (west melee)
              [[440, 215, -90], [460, 55, 135]],       // Arquitens vs CIS Frigate (east melee)
              [[20, 40, 520], [-670, 115, 240]],       // Southern Arquitens vs Providence Spear
            ]
          : [
              [[-235, 120, 160], [240, 250, -140]],    // Home One vs ISD Devastator (center broadside!)
              [[-710, 265, -520], [-760, 100, 280]],   // Liberty vs ISD Avenger (west duel)
              [[730, 85, -460], [740, 280, 390]],      // Independence vs ISD Tyrant (east duel)
              [[-430, 35, 80], [-470, 195, -140]],     // Nebulon-B vs Arquitens (west melee)
              [[460, 45, 150], [475, 225, -75]],       // Nebulon-B vs Arquitens (east melee)
              [[30, 25, 540], [740, 280, 390]],        // Southern Nebulon-B vs ISD Tyrant
            ];

      for (let s = 0; s < salvoCount; s++) {
        const line = this.coruscantCwLine;
        const useLine = this.era === 'clone_wars' && line.alliance.length > 0 && line.empire.length > 0;
        const pair: [[number, number, number], [number, number, number]] = useLine
          ? [
              line.alliance[Math.floor(this.rnd() * line.alliance.length)],
              line.empire[Math.floor(this.rnd() * line.empire.length)],
            ]
          : duelPairs[Math.floor(this.rnd() * duelPairs.length)];
        const empireFiring = this.rnd() < 0.5;
        const src = empireFiring ? pair[1] : pair[0];
        const dst = empireFiring ? pair[0] : pair[1];
        const fromX = src[0] + (this.rnd() - 0.5) * 180;
        const fromY = src[1] + (this.rnd() - 0.5) * 65;
        const fromZ = src[2] + (this.rnd() - 0.5) * 210;
        const toX = dst[0] + (this.rnd() - 0.5) * 165;
        const toY = dst[1] + (this.rnd() - 0.5) * 65;
        const toZ = dst[2] + (this.rnd() - 0.5) * 210;

        _v1.set(fromX, fromY, fromZ);
        _v2.set(toX, toY, toZ).sub(_v1);
        const dist = _v2.length();
        const spd = 620;
        _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);

        let col: number;
        if (this.era === 'clone_wars') {
          col = empireFiring ? (this.rnd() < 0.8 ? 0xff342a : 0xff7c30) : (this.rnd() < 0.72 ? 0x42caff : 0x38ff7a);
        } else {
          col = empireFiring ? 0x2eff64 : (this.rnd() < 0.82 ? 0xff322c : 0x4ae0ff);
        }

        this.spawnVisualBolt(_v1, _v2, empireFiring ? 'empire' : 'alliance', true, 0, col, dist / spd, 34, 4.6);

        if (this.coruscantTurboAudioCD <= 0 && playerPos && _v1.distanceToSquared(playerPos) < 580 * 580) {
          this.coruscantTurboAudioCD = 0.28 + this.rnd() * 0.22;
          this.extAudio.turbolaser?.(_v1);
        }
      }
    }

    // Battle-scarred capital hull fires & billowing dark smoke vents (just like Episode III opening battle!)
    if (this.rnd() < dt * 7.5) {
      const smokeSpots: [number, number, number][] =
        this.era === 'clone_wars'
          ? (this.coruscantCwLine.alliance.length > 0
              ? [...this.coruscantCwLine.alliance.slice(0, 3), ...this.coruscantCwLine.empire.slice(0, 3)]
              : [[-185, 295, 195], [195, 165, -80], [670, 125, -395]])
          : [[210, 285, -95], [-210, 155, 185], [-735, 135, 260]];
      const spot = smokeSpots[Math.floor(this.rnd() * smokeSpots.length)];
      _v5.set(spot[0] + (this.rnd() - 0.5) * 35, spot[1] + (this.rnd() - 0.5) * 14, spot[2] + (this.rnd() - 0.5) * 45);
      this.game.fx.smoke(_v5, null, 1, { color: 0x1c1e24, life: 2.2, startSize: 12, endSize: 38, opacity: 0.52, spread: 8 });
      if (this.rnd() < 0.45) {
        this.game.fx.flash(_v5, 0xff7428, 16, 0.26);
        this.game.fx.burst(_v5, 0xff8a30, 8, 18, { life: 0.55, gravity: 0, drag: 1.4 });
      }
    }
  }

  // ==========================================================================
  // Venator Open Dorsal Hangar Launches (live Republic fighters emerging from the spine bay)
  // ==========================================================================

  private isVenatorLaunchVariant(v: ShipVariant): boolean {
    return v === 'v19' || v === 'arc170' || v === 'laat';
  }

  /** Re-seat a freshly staged Republic fighter inside a live Venator's open dorsal hangar with launch velocity. */
  private tryLaunchFromVenatorBay(f: AssaultAIFighter): boolean {
    if (this.era !== 'clone_wars' || f.faction !== 'alliance' || !this.isVenatorLaunchVariant(f.variant)) return false;
    const n = this.venatorLaunchBays.length;
    if (n === 0) return false;
    for (let k = 0; k < n; k++) {
      const bay = this.venatorLaunchBays[(this.venatorLaunchCursor + k) % n];
      if (bay.mapId !== this.mapId || bay.era !== this.era) continue;
      this.venatorLaunchCursor = (this.venatorLaunchCursor + k + 1) % n;
      bay.root.updateMatrixWorld(true);
      const lp = bay.points[Math.floor(this.rnd() * bay.points.length)];
      _v1.copy(lp).applyMatrix4(bay.root.matrixWorld);
      // Ship heading = Venator bow (+Z of the model), pitched up out of the bay
      _v2.set(0, 0, 1).transformDirection(bay.root.matrixWorld);
      _v2.y = 0;
      if (_v2.lengthSq() < 1e-6) _v2.set(0, 0, 1);
      _v2.normalize();
      _v3.copy(_v2).multiplyScalar(0.82).add(_v4.set(0, 0.57, 0)).normalize();
      f.pos.copy(_v1);
      _m4.lookAt(_zero, _v3.clone().negate(), _upAxis);
      f.quat.setFromRotationMatrix(_m4);
      f.speed = f.baseSpeed * 1.15;
      f.vel.copy(_v3).multiplyScalar(f.speed);
      f.maneuverDir.copy(_v3);
      f.aiState = 'break_off';
      f.stateT = 2.2;
      f.formCD = 3.5;
      f.group.position.copy(f.pos);
      f.group.quaternion.copy(f.quat);
      f.streak.reset(f.pos.x, f.pos.y, f.pos.z);
      // Thruster flare + mag-con field flash as the fighter punches through the forcefield
      this.game.fx.flash(f.pos, 0x7eeaff, 14, 0.32);
      this.game.fx.burst(f.pos, 0x9cf2ff, 16, 18, { life: 0.42, gravity: 0, drag: 1.6 });
      bay.fieldMat.opacity = 1.0;
      return true;
    }
    return false;
  }

  /** Periodically scramble a waiting Republic fighter straight out of a Venator hangar (Coruscant / Kamino / Bespin). */
  private updateVenatorLaunches(dt: number): void {
    for (const bay of this.venatorLaunchBays) {
      if (bay.fieldMat.opacity > 0.62) bay.fieldMat.opacity = Math.max(0.62, bay.fieldMat.opacity - dt * 1.4);
      if (bay.mapId === this.mapId && bay.fieldMat.map) bay.fieldMat.map.offset.y = (this.elapsed * 0.35) % 1;
    }
    if (this.era !== 'clone_wars' || this.winner || this.getTickets('alliance') <= 0) return;
    this.venatorLaunchCD -= dt;
    if (this.venatorLaunchCD > 0) return;
    this.venatorLaunchCD = (this.coruscantMegaBattle && this.mapId === 'coruscant' ? 3.2 : 6.5) + this.rnd() * 3.5;
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (!f.slotActive || f.alive || f.faction !== 'alliance' || !this.isVenatorLaunchVariant(f.variant)) continue;
      this.spawnFighterAtStaging(f, i);
      this.tryLaunchFromVenatorBay(f);
      return;
    }
  }

  // ==========================================================================
  // MAP 2: HOTH REBEL OUTPOST (Snow Tundra, Echo Base & 3 Marching AT-ATs)
  // ==========================================================================

  private buildHothMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-hoth';
    this.mapGroups.hoth = g;
    this.group.add(g);

    // 0. Photorealistic Hoth Sub-Zero Polar Sky Dome + 22-deg Ice-Crystal Solar Parhelion Halo + Snow-Clad Alpine Horizon
    const hothSunDir = new THREE.Vector3(360, 420, 290).normalize();
    const isMobileHoth = this.game.input.isMobile;
    const hothSkyDome = new THREE.Mesh(
      new THREE.SphereGeometry(8500, isMobileHoth ? 24 : 48, isMobileHoth ? 14 : 28),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { uSunDir: { value: hothSunDir } },
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: isMobileHoth
          ? `
          uniform vec3 uSunDir;
          varying vec3 vDir;
          ${SA_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float y = d.y;
            vec3 zenith = vec3(0.022, 0.098, 0.36);
            vec3 midSky = vec3(0.115, 0.285, 0.58);
            vec3 horiz  = vec3(0.46, 0.66, 0.86);

            vec3 col = y < 0.0
              ? mix(horiz, vec3(0.38, 0.56, 0.76), clamp(-y * 3.5, 0.0, 1.0))
              : mix(mix(zenith, midSky, smoothstep(0.05, 0.72, 1.0 - y)), horiz, pow(1.0 - clamp(y, 0.0, 1.0), 3.6));

            if (y > 0.02) {
              vec2 uv = d.xz / (y + 0.18);
              float wisp = saNoise2(uv * 0.85 + vec2(2.1, -1.3)) * 0.65 + saNoise2(uv * 2.1 - vec2(1.4, 2.7)) * 0.35;
              col = mix(col, vec3(0.90, 0.95, 1.02), smoothstep(0.48, 0.86, wisp) * smoothstep(0.02, 0.24, y) * 0.36);
            }

            vec2 hCircle = normalize(d.xz + vec2(1e-5));
            float ridgeN = saNoise2(hCircle * 3.6 + vec2(1.7, -2.3));
            float mtnH = 0.036 + ridgeN * 0.095;
            if (y > -0.04 && y < mtnH) {
              float sunSide = clamp(dot(normalize(vec3(d.x, 0.22, d.z)), uSunDir) * 0.5 + 0.5, 0.0, 1.0);
              vec3 mtnCol = mix(vec3(0.28, 0.44, 0.66), vec3(0.88, 0.94, 1.02), (y / max(0.01, mtnH)) * (0.4 + 0.6 * sunSide));
              col = mix(mtnCol, horiz, 0.46);
            }

            float mu = max(dot(d, uSunDir), 0.0);
            col += vec3(0.97, 0.99, 1.02) * (pow(mu, 18.0) * 0.22 + pow(mu, 200.0) * 1.45);
            gl_FragColor = vec4(col, 1.0);
          }
        `
          : `
          uniform vec3 uSunDir;
          varying vec3 vDir;
          ${SA_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float y = d.y;
            // Physical Linear HDR EA Battlefront Outpost Beta polar alpine sky gradient
            vec3 zenith = vec3(0.022, 0.098, 0.36);
            vec3 midSky = vec3(0.115, 0.285, 0.58);
            vec3 horiz  = vec3(0.46, 0.66, 0.86);

            vec3 col = y < 0.0
              ? mix(horiz, vec3(0.38, 0.56, 0.76), clamp(-y * 3.5, 0.0, 1.0))
              : mix(mix(zenith, midSky, smoothstep(0.05, 0.72, 1.0 - y)), horiz, pow(1.0 - clamp(y, 0.0, 1.0), 3.6));

            // High polar wind-blown ice-crystal cirrostratus cloud streaks
            if (y > 0.02) {
              vec2 uv = d.xz / (y + 0.18);
              float wisp = saFbm2(uv * 0.85 + vec2(2.1, -1.3));
              float fineWisp = saFbm2(uv * 2.1 - vec2(1.4, 2.7));
              col = mix(col, vec3(0.90, 0.95, 1.02), smoothstep(0.48, 0.86, wisp * 0.65 + fineWisp * 0.35) * smoothstep(0.02, 0.24, y) * 0.38);
            }

            // Distant 360-degree snow-clad Hoth glacier mountain range along the far polar horizon (seamless continuous unit circle!)
            vec2 hCircle = normalize(d.xz + vec2(1e-5));
            float ridgeMacro = saFbm2(hCircle * 3.4 + vec2(1.7, -2.3));
            float ridgeSharp = 1.0 - abs(saNoise2(hCircle * 11.5 + vec2(4.2, 1.9)) * 2.0 - 1.0);
            float mtnH = 0.036 + ridgeMacro * 0.068 + pow(ridgeSharp, 1.5) * 0.042;
            if (y > -0.04 && y < mtnH) {
              float slopeDetail = saFbm2(hCircle * 18.0 + vec2(y * 28.0));
              float sunSide = clamp(dot(normalize(vec3(d.x, 0.22, d.z)), uSunDir) * 0.5 + 0.5, 0.0, 1.0);
              vec3 shadowSnow = vec3(0.28, 0.44, 0.66);
              vec3 litSnow    = vec3(0.88, 0.94, 1.02);
              float snowLit = smoothstep(0.22, 0.76, slopeDetail * 0.45 + (y / max(0.01, mtnH)) * 0.62) * (0.38 + 0.62 * sunSide);
              vec3 mtnCol = mix(shadowSnow, litSnow, snowLit);
              col = mix(mtnCol, horiz, 0.46);
            }

            // Crisp polar solar disc, tight Mie scatter & subtle 22-degree ice-crystal parhelion halo + sun dogs
            float mu = max(dot(d, uSunDir), 0.0);
            float ang = acos(clamp(mu, -1.0, 1.0));
            float halo22 = exp(-pow((ang - 0.384) / 0.030, 2.0)) * 0.10;
            float sundog = halo22 * exp(-pow((d.y - uSunDir.y) / 0.055, 2.0)) * 1.35;
            col += vec3(0.97, 0.99, 1.02) * (pow(mu, 18.0) * 0.22 + pow(mu, 200.0) * 1.45 + halo22 + sundog);

            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    hothSkyDome.renderOrder = -12;
    this.hothSkyDome = hothSkyDome;
    g.add(hothSkyDome);

    // 0b. Hoth's 3 canonical moons hanging in the pale icy daytime sky above the peaks (zero dynamic lights):
    // one large cratered crescent ice moon + two smaller rocky / icy sister moons at distinct azimuths.
    {
      const hothSkyTint = new THREE.Color(0.36, 0.56, 0.8);
      const bigDir = new THREE.Vector3(-0.62, 0.3, -0.72).normalize();
      const bigMoon = createMoon({
        kind: 'ice_crescent',
        radius: 520,
        lightDir: crescentLightDir(bigDir, hothSunDir, 0.24),
        skyTint: hothSkyTint,
        skyBlend: 0.72,
        segments: isMobileHoth ? 24 : 64,
        seed: 1.7,
        lite: isMobileHoth,
      });
      bigMoon.mesh.position.copy(bigDir).multiplyScalar(7000);
      const rockDir = new THREE.Vector3(0.38, 0.44, -0.81).normalize();
      const rockMoon = createMoon({
        kind: 'rock',
        radius: 150,
        lightDir: hothSunDir,
        skyTint: hothSkyTint,
        skyBlend: 0.82,
        segments: isMobileHoth ? 18 : 36,
        seed: 4.2,
        lite: isMobileHoth,
      });
      rockMoon.mesh.position.copy(rockDir).multiplyScalar(7000);
      const icyDir = new THREE.Vector3(-0.88, 0.52, 0.22).normalize();
      const icyMoon = createMoon({
        kind: 'icy',
        radius: 108,
        lightDir: hothSunDir,
        skyTint: hothSkyTint,
        skyBlend: 0.85,
        segments: isMobileHoth ? 16 : 32,
        seed: 8.9,
        lite: isMobileHoth,
      });
      icyMoon.mesh.position.copy(icyDir).multiplyScalar(7000);
      for (const mn of [bigMoon, rockMoon, icyMoon]) {
        mn.mesh.renderOrder = -11;
        hothSkyDome.add(mn.mesh);
      }
    }

    // 1. Sculpted Battlefront Outpost Beta Polar Snow Terrain (4000x4000 inner valley + seamless 10400x10400 3D Outer Glacier Mountain Ring!)
    const isMob = this.game.input.isMobile;
    const hothSegs = isMob ? 64 : 200;
    const geo = new THREE.PlaneGeometry(4000, 4000, hothSegs, hothSegs);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cSnow = new THREE.Color(0xfafdff);
    const cIce = new THREE.Color(0xd8ecfc);
    const cAlpine = new THREE.Color(0xc2d8ee);

    const paintHothVertices = (pAttr: THREE.BufferAttribute, colArr: Float32Array, heightFn: (x: number, z: number) => number) => {
      for (let i = 0; i < pAttr.count; i++) {
        const vx = pAttr.getX(i);
        const vz = pAttr.getZ(i);
        const h = heightFn(vx, vz);
        pAttr.setY(i, h);

        const hx = heightFn(vx + 8, vz);
        const hz = heightFn(vx, vz + 8);
        const slope = Math.hypot(hx - h, hz - h) / 8;

        if (slope > 0.72) {
          _cA.copy(cAlpine);
        } else if (slope > 0.32 || h > 110) {
          _cA.copy(cSnow).lerp(cIce, clamp((slope - 0.26) * 0.95, 0, 0.75));
        } else {
          _cA.copy(cSnow);
        }
        colArr[i * 3] = _cA.r;
        colArr[i * 3 + 1] = _cA.g;
        colArr[i * 3 + 2] = _cA.b;
      }
    };

    paintHothVertices(pos as THREE.BufferAttribute, colors, hothHeightAt);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const snowNormal = isMob ? null : getHothSnowNormalTexture();
    const hullNormal = isMob ? null : getImperialHullNormalTexture();
    const terrainMat = isMob
      ? createMobileHothTerrainMaterial()
      : enhanceHothTerrainMaterial(
          new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.68,
            metalness: 0.02,
            normalMap: snowNormal,
            normalScale: new THREE.Vector2(0.32, 0.32),
            envMapIntensity: 0.78,
          }),
        );
    const terrainMesh = new THREE.Mesh(geo, terrainMat);
    terrainMesh.receiveShadow = true;
    g.add(terrainMesh);

    // 1b. Monumental 3D Outer Hoth Alpine Glacier Mountain Ring (r = 1995..5200 m, 1 merged draw call, 0-seam stitch at r <= 2015 m!)
    const outerHothHeightAt = (x: number, z: number): number => {
      const baseH = hothHeightAt(x, z);
      const cheb = Math.max(Math.abs(x), Math.abs(z));
      if (cheb <= 2015) return baseH;
      const rise = smoothstep(2015, 2950, cheb) * (1 - smoothstep(4000, 5200, cheb) * 0.55);
      const m1 = fbm(x * 0.0011 + 5.3, z * 0.0011 - 3.9, 4);
      const r1 = 1 - Math.abs(fbm(x * 0.0024 - 2.1, z * 0.0024 + 6.4, 3) * 2 - 1);
      const r2 = 1 - Math.abs(fbm(x * 0.0052 + 8.7, z * 0.0052 - 1.5, 2) * 2 - 1);
      // Leave a wide glacial pass along the southern Imperial approach corridor (|x| < 520, z > 1400)
      const southPass = z > 1400 ? 0.32 + 0.68 * smoothstep(380, 920, Math.abs(x)) : 1.0;
      const peakH = (95 + Math.pow(r1, 1.55) * 275 + r2 * 75 + m1 * 115) * southPass;
      return baseH + rise * peakH;
    };

    const outerSlabs: THREE.BufferGeometry[] = [];
    // 4 non-overlapping framing slabs around [-1995..1995] forming a full [-5200..5200] snow-mountain amphitheater
    const innerEdge = 1995;
    const outerEdge = 5200;
    const bandW = outerEdge - innerEdge;
    const fullW = outerEdge * 2;
    const segLong = isMob ? 26 : 88;
    const segShort = isMob ? 12 : 42;
    const slabSpecs: [number, number, number, number, number, number][] = [
      [0, -(innerEdge + bandW * 0.5), fullW, bandW, segLong, segShort], // North glacier massif behind Echo Base
      [0, innerEdge + bandW * 0.5, fullW, bandW, segLong, segShort],    // South polar ice range
      [-(innerEdge + bandW * 0.5), 0, bandW, innerEdge * 2, segShort, isMob ? 16 : 56], // West alpine peaks
      [innerEdge + bandW * 0.5, 0, bandW, innerEdge * 2, segShort, isMob ? 16 : 56],    // East alpine peaks
    ];
    for (const [cx, cz, sw, sd, sxSeg, szSeg] of slabSpecs) {
      const sg = new THREE.PlaneGeometry(sw, sd, sxSeg, szSeg);
      sg.rotateX(-Math.PI / 2);
      sg.translate(cx, 0, cz);
      const sp = sg.attributes.position as THREE.BufferAttribute;
      const sc = new Float32Array(sp.count * 3);
      paintHothVertices(sp, sc, outerHothHeightAt);
      sg.setAttribute('color', new THREE.BufferAttribute(sc, 3));
      sg.computeVertexNormals();
      outerSlabs.push(sg);
    }
    const mergedOuterGeo = mergeGeometries(outerSlabs, false);
    for (const sg of outerSlabs) sg.dispose();
    let outerTerrainMesh: THREE.Mesh | null = null;
    if (mergedOuterGeo) {
      outerTerrainMesh = new THREE.Mesh(mergedOuterGeo, terrainMat);
      outerTerrainMesh.receiveShadow = true;
      g.add(outerTerrainMesh);
    }

    // 2. Echo Base excavated into North Glacier Mountain Ridge (z = -820) -- batched into minimal draw calls
    const wallMat = pbrMat(0xd6e0ea, 0.52, 0.28, hullNormal ? { normalMap: hullNormal, normalScale: new THREE.Vector2(0.42, 0.42) } : {});
    const snowMat = isMob
      ? createMobileHothTerrainMaterial(0xf4f9ff)
      : enhanceHothTerrainMaterial(
          new THREE.MeshStandardMaterial({
            color: 0xf4f9ff,
            roughness: 0.64,
            metalness: 0.02,
            normalMap: snowNormal,
            normalScale: new THREE.Vector2(0.45, 0.45),
            envMapIntensity: 0.78,
          }),
        );
    const darkMetal = pbrMat(0x232b35, 0.44, 0.68);
    const bunkerMat = pbrMat(0x6b7a8a, 0.56, 0.38, hullNormal ? { normalMap: hullNormal, normalScale: new THREE.Vector2(0.48, 0.48) } : {});
    const ionDomeMat = pbrMat(0xf0f6fc, 0.38, 0.18, hullNormal ? { normalMap: hullNormal, normalScale: new THREE.Vector2(0.30, 0.30) } : {});
    const glowTungsten = pbrMat(0xffd28a, 0.22, 0.08, { emissive: 0xffa638, emissiveIntensity: 1.85 });
    const glowBeaconRed = pbrMat(0xff5238, 0.22, 0.08, { emissive: 0xff381e, emissiveIntensity: 1.95 });
    const glowStatusIce = pbrMat(0x88e8ff, 0.24, 0.08, { emissive: 0x3ec8f8, emissiveIntensity: 1.25 });

    const staticHothProps = new THREE.Group();
    staticHothProps.name = 'hoth-static-base';

    const hangarGroup = new THREE.Group();
    const hangarY = hothHeightAt(0, -790);
    hangarGroup.position.set(0, hangarY, -820);

    // Helper: builds an organically sculpted, wind-drifted Gaussian snowbank geometry whose perimeter sinks smoothly below ground (zero box edges!)
    const makeSnowDriftGeo = (len: number, depth: number, crestH: number, seedOff: number) => {
      const dg = new THREE.PlaneGeometry(len, depth, 18, 8);
      dg.rotateX(-Math.PI / 2);
      const dp = dg.attributes.position as THREE.BufferAttribute;
      for (let vi = 0; vi < dp.count; vi++) {
        const lx = dp.getX(vi);
        const lz = dp.getZ(vi);
        const ux = clamp(Math.abs(lx) / (len * 0.5), 0, 1);
        const uz = clamp(lz / (depth * 0.5), -1, 1);
        const endTaper = Math.pow(1 - Math.pow(ux, 2.4), 1.35);
        const crossProfile = Math.exp(-Math.pow((uz + 0.22) / 0.58, 2.0));
        const windRipple = (fbm(lx * 0.09 + seedOff, lz * 0.12 - seedOff, 2) - 0.5) * 0.85;
        const y = -0.95 + (crestH + 0.95) * endTaper * crossProfile + windRipple * endTaper * crossProfile;
        dp.setY(vi, y);
      }
      dg.computeVertexNormals();
      return dg;
    };

    const frame = new THREE.Mesh(new THREE.BoxGeometry(92, 36, 36), wallMat);
    frame.position.set(0, 18, -3);
    const upperLintel = new THREE.Mesh(new THREE.BoxGeometry(74, 5.8, 38), bunkerMat);
    upperLintel.position.set(0, 29.0, -1.5);
    const lintelSnowCap = new THREE.Mesh(makeSnowDriftGeo(108, 36, 7.2, 11.4), snowMat);
    lintelSnowCap.position.set(0, 32.8, -3.0);
    hangarGroup.add(lintelSnowCap);

    const doorVoid = new THREE.Mesh(new THREE.BoxGeometry(56, 25, 14), darkMetal);
    doorVoid.position.set(0, 12.5, 8.5);
    for (const s of [-1, 1]) {
      const blastLeaf = new THREE.Mesh(new THREE.BoxGeometry(9.0, 24.5, 4.4), bunkerMat);
      blastLeaf.position.set(s * 24.5, 12.2, 12.8);
      const blastFlank = new THREE.Mesh(new THREE.BoxGeometry(17, 29, 23), bunkerMat);
      blastFlank.position.set(s * 48, 14.5, 4);
      blastFlank.rotation.y = s * -0.24;
      const snowDriftFlank = new THREE.Mesh(makeSnowDriftGeo(38, 30, 8.8, s * 7.3), snowMat);
      snowDriftFlank.position.set(s * 52, 0.0, 11);
      snowDriftFlank.rotation.y = s * -0.22;
      const beacon = new THREE.Mesh(new THREE.BoxGeometry(1.5, 3.8, 1.3), glowBeaconRed);
      beacon.position.set(s * 29.8, 13.5, 14.4);
      hangarGroup.add(blastLeaf, blastFlank, snowDriftFlank, beacon);
    }
    for (const lx of [-14, 0, 14]) {
      const bayFixture = new THREE.Mesh(new THREE.BoxGeometry(8.0, 1.1, 2.2), glowTungsten);
      bayFixture.position.set(lx, 23.8, 11.8);
      hangarGroup.add(bayFixture);
    }
    for (let rStep = 1; rStep <= 4; rStep++) {
      for (const s of [-1, 1]) {
        const rPost = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 1.6, 6), bunkerMat);
        rPost.position.set(s * 25, 0.8, 18 + rStep * 18);
        const rLamp = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.55, 0.75), glowTungsten);
        rLamp.position.set(s * 25, 1.75, 18 + rStep * 18);
        hangarGroup.add(rPost, rLamp);
      }
    }
    hangarGroup.add(frame, upperLintel, doorVoid);
    staticHothProps.add(hangarGroup);
    this.mapColliders.hoth.push({
      pos: new THREE.Vector3(0, hangarY + 19, -822),
      radius: 49,
      kind: 'box',
      hx: 48,
      hy: 22,
      hz: 19,
    });

    // Wide dual-line Outpost Beta snow trenches spanning across the expanded Echo Valley approach
    const trenchSegments: [number, number, number, number][] = [
      [-340, -592, 62, 0.22],
      [-264, -578, 60, -0.14],
      [-186, -572, 62, 0.12],
      [-110, -565, 62, -0.10],
      [-34, -560, 64, 0.08],
      [42, -562, 64, -0.09],
      [118, -566, 62, 0.11],
      [194, -573, 62, -0.13],
      [272, -580, 60, 0.15],
      [352, -592, 60, -0.20],
      // Forward infantry & dish turret trench line
      [-236, -456, 56, 0.16],
      [-142, -445, 56, -0.11],
      [-48, -440, 56, 0.10],
      [48, -440, 56, -0.10],
      [142, -446, 56, 0.12],
      [238, -458, 56, -0.16],
    ];
    for (let ti = 0; ti < trenchSegments.length; ti++) {
      const [tx, tz, tLen, tYaw] = trenchSegments[ti];
      const ty = hothHeightAt(tx, tz);
      const tGroup = new THREE.Group();
      tGroup.position.set(tx, ty, tz);
      tGroup.rotation.y = tYaw;
      const frontBerm = new THREE.Mesh(makeSnowDriftGeo(tLen + 10, 15.5, 4.2, ti * 3.7 + 1.2), snowMat);
      frontBerm.position.set(0, 0.0, 5.8);
      const rearBerm = new THREE.Mesh(makeSnowDriftGeo(tLen + 8, 11.5, 2.9, ti * 5.1 - 2.4), snowMat);
      rearBerm.position.set(0, 0.0, -4.8);
      rearBerm.rotation.y = Math.PI;
      const trenchFloor = new THREE.Mesh(new THREE.BoxGeometry(tLen - 4, 1.0, 4.0), darkMetal);
      trenchFloor.position.set(0, 0.4, 0.2);
      const innerWall = new THREE.Mesh(new THREE.BoxGeometry(tLen - 3, 3.4, 1.5), bunkerMat);
      innerWall.position.set(0, 1.6, 1.6);
      tGroup.add(frontBerm, rearBerm, trenchFloor, innerWall);

      if (ti % 2 === 0) {
        const dishBase = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 2.0, 3.4, 10), bunkerMat);
        dishBase.position.set(-tLen * 0.24, 2.2, 0.6);
        const dishPlate = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 1.2, 0.9, 12).rotateX(Math.PI / 2), wallMat);
        dishPlate.position.set(-tLen * 0.24, 4.6, 1.4);
        const dishBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 3.4, 6).rotateX(Math.PI / 2), darkMetal);
        dishBarrel.position.set(-tLen * 0.24, 4.6, 3.1);
        tGroup.add(dishBase, dishPlate, dishBarrel);
      } else {
        const crate = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.1, 2.2), bunkerMat);
        crate.position.set(tLen * 0.22, 1.6, -0.4);
        const workLamp = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.45, 0.45), glowTungsten);
        workLamp.position.set(0, 2.9, 0.4);
        tGroup.add(crate, workLamp);
      }
      staticHothProps.add(tGroup);
    }

    // 6 Iconic DF.9 Snowy Dome Anti-Vehicle Perimeter Turrets guarding the wider Echo Base line
    for (const tx of [-320, -195, -80, 80, 210, 340]) {
      const tz = Math.abs(tx) > 220 ? -605 : -586;
      const ty = hothHeightAt(tx, tz);
      const df9 = new THREE.Group();
      df9.position.set(tx, ty, tz);

      const snowSkirt = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 11.8, 3.4, 12), snowMat);
      snowSkirt.position.y = 1.4;
      const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 8.2, 8.8, 12), bunkerMat);
      pedestal.position.y = 4.4;
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(6.6, 6.2, 2.0, 12), wallMat);
      collar.position.y = 9.0;
      const turretDome = new THREE.Mesh(
        new THREE.SphereGeometry(6.4, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
        wallMat,
      );
      turretDome.position.y = 9.6;
      const slot = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.8, 2.2), darkMetal);
      slot.position.set(0, 12.2, 5.4);
      const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.92, 11.5, 8).rotateX(Math.PI / 2), darkMetal);
      cannon.position.set(0, 12.2, 10.6);
      const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 1.4, 8).rotateX(Math.PI / 2), bunkerMat);
      muzzle.position.set(0, 12.2, 16.2);
      const viewportLamp = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.45, 0.5), glowStatusIce);
      viewportLamp.position.set(0, 10.6, 6.3);

      df9.add(snowSkirt, pedestal, collar, turretDome, slot, cannon, muzzle, viewportLamp);
      staticHothProps.add(df9);
    }

    // 3. Large White v-150 Planetary Ion Cannon on high West Ridge plateau (-420, y, -730)
    const ionY = hothHeightAt(-420, -730);
    const ionStaticGroup = new THREE.Group();
    ionStaticGroup.position.set(-420, ionY, -730);
    const ionPlinth = new THREE.Mesh(new THREE.CylinderGeometry(30, 36, 14, 18), bunkerMat);
    ionPlinth.position.y = 7;
    const ionCollar = new THREE.Mesh(new THREE.CylinderGeometry(28.5, 31, 5, 18), wallMat);
    ionCollar.position.y = 15.5;
    const ionSphere = new THREE.Mesh(new THREE.SphereGeometry(28, 22, 16), ionDomeMat);
    ionSphere.position.y = 32;
    const apertureRecess = new THREE.Mesh(new THREE.BoxGeometry(11.5, 18, 22), darkMetal);
    apertureRecess.position.set(0, 50, 6.5);
    apertureRecess.rotation.x = 0.28;
    const apertureRim = new THREE.Mesh(new THREE.TorusGeometry(8.5, 1.3, 8, 18), bunkerMat);
    apertureRim.position.set(0, 56, 8.5);
    apertureRim.rotation.x = Math.PI / 2 - 0.28;
    const ionBarrelBase = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 7.6, 20, 12), darkMetal);
    ionBarrelBase.position.set(0, 56, 7.5);
    ionBarrelBase.rotation.x = 0.28;
    ionStaticGroup.add(ionPlinth, ionCollar, ionSphere, apertureRecess, apertureRim, ionBarrelBase);
    staticHothProps.add(ionStaticGroup);

    const ionGroup = new THREE.Group();
    ionGroup.position.set(-420, ionY, -730);
    const ionBarrel = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 5.2, 24, 12), bunkerMat);
    ionBarrel.position.set(0, 68, 11.2);
    ionBarrel.rotation.x = 0.28;

    const ionGlowMat = new THREE.MeshBasicMaterial({ color: 0x56ecff });
    const ionRing = new THREE.Mesh(new THREE.TorusGeometry(28.8, 1.4, 8, 28), ionGlowMat);
    ionRing.rotation.x = Math.PI / 2;
    ionRing.position.y = 32;

    this.hothIonChargeMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0x62f0ff,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.hothIonChargeHalo = new THREE.Sprite(this.hothIonChargeMat);
    this.hothIonChargeHalo.position.set(0, 79, 14.5);
    this.hothIonChargeHalo.scale.set(22, 22, 1);

    ionGroup.add(ionBarrel, ionRing, this.hothIonChargeHalo);

    this.hothIonBeamMat = new THREE.MeshBasicMaterial({
      color: 0x42dcff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.hothIonBeam = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 11.0, 820, 14, 1, true), this.hothIonBeamMat);
    this.hothIonBeam.position.set(0, 455, 126);
    this.hothIonBeam.rotation.x = 0.28;
    this.hothIonBeam.visible = false;

    this.hothIonBeamCoreMat = new THREE.MeshBasicMaterial({
      color: 0xeaffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.hothIonBeamCore = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 4.4, 820, 10, 1, true), this.hothIonBeamCoreMat);
    this.hothIonBeamCore.position.set(0, 455, 126);
    this.hothIonBeamCore.rotation.x = 0.28;
    this.hothIonBeamCore.visible = false;

    ionGroup.add(this.hothIonBeam, this.hothIonBeamCore);
    g.add(ionGroup);

    this.mapColliders.hoth.push({
      pos: new THREE.Vector3(-420, ionY + 32, -730),
      radius: 30,
      kind: 'sphere',
    });

    this.hothIonObj = this.createObjective(
      'hoth',
      'hoth-ion-cannon',
      'v-150 Planetary Ion Cannon',
      'alliance',
      new THREE.Vector3(-420, ionY + 34, -730),
      30,
      280,
      ionGroup,
      [ionBarrel, ionRing],
      [ionGlowMat],
    );

    // 4. 2 Classic 4-Disc Echo Base Shield Power Generators spaced far on the East Ridge (~680-820 m from Ion Cannon)
    const genSpecs: [string, string, number, number][] = [
      ['hoth-gen-alpha', 'Shield Generator Alpha', 260, -740],
      ['hoth-gen-beta', 'Shield Generator Beta', 390, -685],
    ];
    for (const [id, label, gx, gz] of genSpecs) {
      const gy = hothHeightAt(gx, gz);
      const genStatic = new THREE.Group();
      genStatic.position.set(gx, gy, gz);
      const base = new THREE.Mesh(new THREE.BoxGeometry(46, 8, 22), bunkerMat);
      base.position.y = 4;
      const snowBerm = new THREE.Mesh(new THREE.BoxGeometry(50, 3.6, 26), snowMat);
      snowBerm.position.y = 1.6;
      const axle = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 40, 10).rotateZ(Math.PI / 2), darkMetal);
      axle.position.y = 16.5;
      genStatic.add(snowBerm, base, axle);
      staticHothProps.add(genStatic);

      const genGroup = new THREE.Group();
      genGroup.position.set(gx, gy, gz);

      const gMat = new THREE.MeshBasicMaterial({ color: 0x56ecff });
      const discs: THREE.Mesh[] = [];
      for (let d = 0; d < 4; d++) {
        const dx = -16.5 + d * 11;
        const disc = new THREE.Mesh(new THREE.CylinderGeometry(12.6, 12.6, 3.4, 16).rotateZ(Math.PI / 2), wallMat);
        disc.position.set(dx, 16.5, 0);

        const finV = new THREE.Mesh(new THREE.BoxGeometry(4.2, 26.2, 2.2), bunkerMat);
        const finH = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.2, 26.2), bunkerMat);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(13.0, 0.85, 6, 20).rotateY(Math.PI / 2), gMat);
        disc.add(finV, finH, rim);
        genGroup.add(disc);
        discs.push(disc);
      }
      g.add(genGroup);
      this.mapColliders.hoth.push({
        pos: new THREE.Vector3(gx, gy + 14, gz),
        radius: 25,
        kind: 'box',
        hx: 24,
        hy: 15,
        hz: 14,
      });
      this.createObjective(
        'hoth',
        id,
        label,
        'alliance',
        new THREE.Vector3(gx, gy + 16, gz),
        23,
        220,
        genGroup,
        discs,
        [gMat],
      );
    }

    // Batch ~190 static Hoth fortification/trench/turret meshes down into ~6 draw calls
    mergeStaticGroupByMaterial(staticHothProps);
    g.add(staticHothProps);

    // 5. 5 Towering 56 m Imperial AT-AT Walkers: 3 vanguard walkers + 2 reinforcements advancing from southern/eastern plains
    const walkerCoords: [string, number, number][] = [
      ['AT-AT Blizzard 1', -280, -140],
      ['AT-AT Blizzard 2', 20, -210],
      ['AT-AT Blizzard 3', 295, -110],
      ['AT-AT Blizzard 4', -150, 380],
      ['AT-AT Blizzard 5', 195, 460],
    ];
    for (let i = 0; i < walkerCoords.length; i++) {
      const [wName, wx, wz] = walkerCoords[i];
      this.buildAtAtWalker(g, wName, wx, wz, i);
    }

    // 5a. 6 Imperial AT-ST Scout Walkers flanking both vanguard & approaching Blizzard Force AT-ATs
    this.hothAtSts = [];
    const hothAtStGrp = new THREE.Group();
    hothAtStGrp.name = 'hoth-atst-squad';
    hothAtStGrp.visible = this.era === 'gcw';
    this.hothAtStGroup = hothAtStGrp;
    g.add(hothAtStGrp);
    const hothAtStCoords: [string, number, number, number][] = [
      ['AT-ST Scout 1', -365, -90, Math.PI],
      ['AT-ST Scout 2', -130, -175, Math.PI],
      ['AT-ST Scout 3', 160, -155, Math.PI],
      ['AT-ST Scout 4', 380, -70, Math.PI],
      ['AT-ST Scout 5', -235, 315, Math.PI],
      ['AT-ST Scout 6', 275, 395, Math.PI],
    ];
    for (let i = 0; i < hothAtStCoords.length; i++) {
      const [sName, sx, sz, syaw] = hothAtStCoords[i];
      this.buildGroundAtStWalker('hoth', hothAtStGrp, sName, sx, sz, syaw, i, this.hothAtSts);
    }

    // 5b. Rebel GR-75 Medium Transport evacuating Echo Base + patrolling Imperial Viper Probe Droids
    const gr75Hoth = cloneFotgSafe('gr75');
    if (gr75Hoth) {
      gr75Hoth.position.set(-510, hothHeightAt(-510, -690) + 68, -690);
      gr75Hoth.rotation.set(-0.22, 0.25, 0);
      gr75Hoth.scale.setScalar(1.1);
      g.add(gr75Hoth);
      attachCapitalEngineGlows(gr75Hoth, 'gr75', { color: 0x6ce8ff, lite: isMob });
    }
    for (const [px, pz] of [[-560, 120], [580, 80], [-480, 560], [520, 540]] as const) {
      const pr = cloneFotgSafe('probe');
      if (pr) {
        pr.position.set(px, hothHeightAt(px, pz) + 14, pz);
        pr.scale.setScalar(2.4);
        g.add(pr);
      }
    }

    // 6. Camera-Wrapped Velocity-Aligned Fine 3D Snowflakes (lighter count on mobile for 60 FPS)
    const snowCount = this.game.input.isMobile ? 280 : 620;
    const sOff = new Float32Array(snowCount * 3);
    const rnd = mulberry32(198005);
    for (let i = 0; i < snowCount; i++) {
      sOff[i * 3] = (rnd() - 0.5) * 104;
      sOff[i * 3 + 1] = (rnd() - 0.5) * 56;
      sOff[i * 3 + 2] = (rnd() - 0.5) * 104;
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(snowCount * 6), 3));
    const sLines = new THREE.LineSegments(
      sGeo,
      new THREE.LineBasicMaterial({
        color: 0xf2f8ff,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
    );
    sLines.frustumCulled = false;

    // Low-altitude wind-driven ground spindrift mist veils drifting across Echo Valley around the advancing AT-AT walkers
    if (!isMob) {
      const spindriftTex = this.getBespinCloudSpriteTexture();
      const spindriftMat = new THREE.SpriteMaterial({
        map: spindriftTex,
        color: 0xe6f3ff,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      });
      for (let si = 0; si < 18; si++) {
        const sx = (rnd() - 0.5) * 1040;
        const sz = -620 + rnd() * 1300;
        const sy = hothHeightAt(sx, sz) + 6 + rnd() * 12;
        const sp = new THREE.Sprite(spindriftMat);
        sp.position.set(sx, sy, sz);
        sp.scale.set(95 + rnd() * 110, 18 + rnd() * 14, 1);
        g.add(sp);
      }
    }

    // Enable crisp real-time directional snow shadows on AT-AT walkers, Echo Base hangar, Ion Cannon & generators
    const castHoth = !this.game.input.isMobile;
    g.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && obj !== terrainMesh && obj !== outerTerrainMesh && obj !== hothSkyDome && !obj.userData.noShadow) {
        const m = obj as THREE.Mesh;
        const mat = Array.isArray(m.material) ? m.material[0] : m.material;
        if (mat && !(mat as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
          m.castShadow = castHoth;
          m.receiveShadow = true;
        }
      }
    });

    this.hothSnowOffsets = sOff;
    this.hothSnowGeo = sGeo;
    this.hothSnowLines = sLines;
    g.add(sLines);

    // GCW Imperial Rear Battleline over Hoth: Darth Vader's Executor Super Star Destroyer + patrolling Gozanti & Sentinel Landing Craft
    const hothGcwFleet = new THREE.Group();
    hothGcwFleet.name = 'hoth-fleet-gcw';
    this.hothGcwFleetGroup = hothGcwFleet;
    this.spawnExecutorDreadnought(
      hothGcwFleet,
      'hoth',
      460,
      1080,
      2350,
      Math.PI - 0.14,
      1.85,
      new THREE.Vector3(-0.22, -0.34, -0.92),
    );
    this.spawnAmbientPatrolCraft(hothGcwFleet, 'hoth', 'gcw', 'gozanti', 1.15, -480, 310, 820, 320, 210, 0.13, 0.4);
    if (!isMob) {
      this.spawnAmbientPatrolCraft(hothGcwFleet, 'hoth', 'gcw', 'gozanti', 1.1, 560, 350, 960, 280, 220, -0.11, 2.2);
      this.spawnAmbientPatrolCraft(hothGcwFleet, 'hoth', 'gcw', 'sentinel_shuttle', 1.0, -310, 165, 620, 240, 160, 0.16, 1.1);
    }
    hothGcwFleet.visible = this.era === 'gcw';
    g.add(hothGcwFleet);
  }

  private buildAtAtWalker(parent: THREE.Group, name: string, x: number, z: number, idx: number): void {
    const walker = new THREE.Group();
    const y = hothHeightAt(x, z);
    walker.position.set(x, y, z);
    walker.rotation.order = 'YXZ'; // pitch & roll act in the walker's own frame, so +X always tips it nose-first
    walker.rotation.y = Math.PI; // Facing North (-Z) toward Echo Base

    const objGlow = new THREE.MeshBasicMaterial({ color: 0x52ff78 });
    const neckTargetRing = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.65, 6, 16), objGlow);

    const chinFlashMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0xff4234,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const chinFlashes: THREE.Sprite[] = [];

    let headPivot: THREE.Group | null = null;
    let headSkin: AtAtHeadSkin | null = null;
    let gpuRig: AtAtRigController | null = null;
    const legs: AtAtWalker['legs'] = [];
    let isFotg = false;
    let muzzleZOffset = 46;

    const atatRig = createAtAtRig();
    if (atatRig) {
      // Real high-poly PBR Fate of the Galaxy AT-AT Walker with 14-bone GPU skinning (~56 m tall)
      isFotg = true;
      gpuRig = atatRig;
      muzzleZOffset = 29;
      atatRig.root.scale.setScalar(1.32);
      walker.add(atatRig.root);

      neckTargetRing.position.set(0, 41.5, 13.5);
      walker.add(neckTargetRing);

      // Dual crimson chin-cannon muzzle flash sprites (positioned dynamically onto live head muzzles)
      for (const s of [-1, 1]) {
        const sp = new THREE.Sprite(chinFlashMat);
        sp.position.set(s * 2.5, 34.5, 29.0);
        sp.scale.set(9.5, 9.5, 1);
        sp.visible = false;
        walker.add(sp);
        chinFlashes.push(sp);
      }
    } else {
      // PBR procedural articulated AT-AT Walker fallback
      const hullNorm = getImperialHullNormalTexture();
      const armorLight = pbrMat(0xcbd3dc, 0.44, 0.42, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.45, 0.45) });
      const armorMid = pbrMat(0x98a3b0, 0.46, 0.48, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.45, 0.45) });
      const armorDark = pbrMat(0x636e7b, 0.5, 0.56);
      const jointDark = pbrMat(0x2a323c, 0.38, 0.72);
      const redGlow = pbrMat(0xff2820, 0.15, 0.1, { emissive: 0xff241c, emissiveIntensity: 2.2 });

      const hullProfile = new THREE.Shape();
      hullProfile.moveTo(-5.8, -8.5);
      hullProfile.lineTo(5.8, -8.5);
      hullProfile.lineTo(8.0, -4.5);
      hullProfile.lineTo(8.0, 5.2);
      hullProfile.lineTo(5.2, 9.6);
      hullProfile.lineTo(-5.2, 9.6);
      hullProfile.lineTo(-8.0, 5.2);
      hullProfile.lineTo(-8.0, -4.5);
      hullProfile.closePath();

      const hullGeo = new THREE.ExtrudeGeometry(hullProfile, {
        depth: 36,
        bevelEnabled: true,
        bevelThickness: 1.8,
        bevelSize: 1.2,
        bevelSegments: 1,
      });
      hullGeo.translate(0, 0, -18);
      const mainBody = new THREE.Mesh(hullGeo, armorLight);
      mainBody.position.set(0, 44.5, 0);

      const roofCarapace = new THREE.Mesh(new THREE.BoxGeometry(10.6, 3.0, 31), armorMid);
      roofCarapace.position.set(0, 54.8, -0.5);
      const rearSlope = new THREE.Mesh(new THREE.BoxGeometry(13.5, 11.5, 6.5), armorMid);
      rearSlope.position.set(0, 44.5, -20.5);
      rearSlope.rotation.x = 0.22;

      for (const side of [-1, 1]) {
        const recessPanel = new THREE.Mesh(new THREE.BoxGeometry(0.9, 10.2, 26), armorDark);
        recessPanel.position.set(side * 8.1, 44.5, 0);
        walker.add(recessPanel);
        for (const rz of [-12, -4, 4, 12]) {
          const rib = new THREE.Mesh(new THREE.BoxGeometry(1.5, 12.2, 2.2), armorMid);
          rib.position.set(side * 8.4, 44.5, rz);
          walker.add(rib);
        }
        const drumHatch = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3.6, 1.6, 12).rotateZ(Math.PI / 2), jointDark);
        drumHatch.position.set(side * 8.6, 44.5, 0);
        walker.add(drumHatch);
      }

      const bellyFrame = new THREE.Mesh(new THREE.BoxGeometry(10.2, 5.4, 28), jointDark);
      bellyFrame.position.set(0, 33.8, 0);
      const driveCylL = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 24, 10).rotateX(Math.PI / 2), armorDark);
      driveCylL.position.set(-3.6, 31.8, 0);
      const driveCylR = driveCylL.clone();
      driveCylR.position.x = 3.6;

      neckTargetRing.position.set(0, 43.5, 19.6);
      walker.add(mainBody, roofCarapace, rearSlope, bellyFrame, driveCylL, driveCylR, neckTargetRing);

      headPivot = new THREE.Group();
      headPivot.position.set(0, 43.8, 19.0);

      for (let b = 0; b < 5; b++) {
        const bellows = new THREE.Mesh(
          new THREE.CylinderGeometry(3.2 + (b % 2) * 0.45, 3.4, 1.8, 12).rotateX(Math.PI / 2),
          b % 2 === 0 ? jointDark : armorDark,
        );
        bellows.position.set(0, -0.5, 1.2 + b * 1.75);
        headPivot.add(bellows);
      }

      const headCore = new THREE.Mesh(new THREE.BoxGeometry(10.2, 9.6, 13.8), armorLight);
      headCore.position.set(0, -0.6, 14.8);
      const headBrow = new THREE.Mesh(new THREE.BoxGeometry(8.4, 3.0, 12.2), armorMid);
      headBrow.position.set(0, 4.4, 13.6);
      headBrow.rotation.x = 0.24;
      const headSnout = new THREE.Mesh(new THREE.BoxGeometry(7.2, 5.2, 4.4), armorLight);
      headSnout.position.set(0, -2.0, 22.0);
      headSnout.rotation.x = -0.18;

      const visorRecess = new THREE.Mesh(new THREE.BoxGeometry(7.8, 2.4, 1.2), jointDark);
      visorRecess.position.set(0, 1.2, 21.8);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.45, 1.0), redGlow);
      visor.position.set(0, 1.2, 22.3);

      for (const s of [-1, 1]) {
        const chinMount = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.0, 4.2), jointDark);
        chinMount.position.set(s * 2.9, -4.4, 21.2);
        const chinBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.68, 9.2, 8).rotateX(Math.PI / 2), jointDark);
        chinBarrel.position.set(s * 2.9, -4.4, 26.8);
        const chinCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 1.4, 8).rotateX(Math.PI / 2), armorMid);
        chinCollar.position.set(s * 2.9, -4.4, 24.5);

        const cheekPod = new THREE.Mesh(new THREE.BoxGeometry(2.2, 3.8, 6.2), armorMid);
        cheekPod.position.set(s * 5.8, -0.4, 15.6);
        const cheekGun = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.46, 5.4, 8).rotateX(Math.PI / 2), jointDark);
        cheekGun.position.set(s * 6.0, -0.4, 20.6);

        const sp = new THREE.Sprite(chinFlashMat);
        sp.position.set(s * 2.9, -4.4, 31.6);
        sp.scale.set(9.0, 9.0, 1);
        sp.visible = false;
        chinFlashes.push(sp);

        headPivot.add(chinMount, chinBarrel, chinCollar, cheekPod, cheekGun, sp);
      }
      headPivot.add(headCore, headBrow, headSnout, visorRecess, visor);
      walker.add(headPivot);

      const legSpecs: [number, number, number][] = [
        [-6.8, 12.8, 0.0],
        [6.8, 12.8, Math.PI],
        [-6.8, -12.8, Math.PI * 0.5],
        [6.8, -12.8, Math.PI * 1.5],
      ];
      for (const [lx, lz, phase] of legSpecs) {
        const hip = new THREE.Group();
        hip.position.set(lx, 33.5, lz);
        const hipDisc = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 3.8, 2.8, 12).rotateZ(Math.PI / 2), jointDark);
        const hipHub = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 3.4, 10).rotateZ(Math.PI / 2), armorMid);
        const upperLeg = new THREE.Mesh(new THREE.BoxGeometry(3.0, 16.5, 4.2), armorMid);
        upperLeg.position.y = -8.2;
        const upperPiston = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 13.5, 8), jointDark);
        upperPiston.position.set(0, -8.0, 2.2);

        const knee = new THREE.Group();
        knee.position.set(0, -16.2, 0);
        const kneeDisc = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.1, 3.2, 12).rotateZ(Math.PI / 2), jointDark);
        const kneeHub = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 3.8, 10).rotateZ(Math.PI / 2), armorLight);
        const lowerLeg = new THREE.Mesh(new THREE.BoxGeometry(2.7, 16.2, 3.6), armorLight);
        lowerLeg.position.y = -8.1;
        const ankleDisc = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 2.8, 10).rotateZ(Math.PI / 2), jointDark);
        ankleDisc.position.y = -15.4;

        const foot = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 6.2, 3.0, 12), armorMid);
        foot.position.y = -16.8;
        for (let t = 0; t < 4; t++) {
          const ta = (t * Math.PI) / 2 + Math.PI / 4;
          const toe = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.8, 3.2), armorDark);
          toe.position.set(Math.cos(ta) * 4.8, -17.3, Math.sin(ta) * 4.8);
          toe.rotation.y = -ta;
          knee.add(toe);
        }

        knee.add(kneeDisc, kneeHub, lowerLeg, ankleDisc, foot);
        hip.add(hipDisc, hipHub, upperLeg, upperPiston, knee);
        walker.add(hip);
        legs.push({ hip, knee, phase });
      }
    }

    parent.add(walker);

    const preferredTargets: string[][] = [
      ['hoth-ion-cannon', 'hoth-gen-alpha', 'hoth-gen-beta'], // Blizzard 1 (west vanguard) -> Ion Cannon on West Ridge
      ['hoth-gen-alpha', 'hoth-gen-beta', 'hoth-ion-cannon'], // Blizzard 2 (center vanguard) -> Shield Generator Alpha
      ['hoth-gen-beta', 'hoth-gen-alpha', 'hoth-ion-cannon'], // Blizzard 3 (east vanguard) -> Shield Generator Beta
      ['hoth-ion-cannon', 'hoth-gen-alpha', 'hoth-gen-beta'], // Blizzard 4 (southern reinforcement)
      ['hoth-gen-alpha', 'hoth-gen-beta', 'hoth-ion-cannon'], // Blizzard 5 (eastern reinforcement)
    ];

    const walkerPos = new THREE.Vector3(x, y, z);
    const walkerData: AtAtWalker = {
      group: walker,
      gpuRig,
      headPivot,
      headSkin,
      legs,
      isFotg,
      muzzleZOffset,
      chinFlashes,
      chinFlashT: 0,
      pos: walkerPos,
      homeZ: z,
      baseYaw: Math.PI,
      headYaw: 0,
      headPitch: 0.08,
      preferredObjIds: preferredTargets[idx % preferredTargets.length],
      walkPhase: idx * 1.9,
      fireCD: 1.2 + idx * 0.85,
      alive: true,
      fallT: 0,
      fallMode: 'explode',
      fallStage: 0,
      legSkin: null,
      towK: 0,
      towed: false,
      fallDir: idx % 2 === 0 ? 1 : -1,
      objRef: null as unknown as AssaultObjective,
    };

    const obj = this.createObjective(
      'hoth',
      `hoth-atat-${idx}`,
      name,
      'empire',
      new THREE.Vector3(x, y + 42, z),
      26,
      210,
      walker,
      [neckTargetRing],
      [objGlow],
      () => {
        this.startWalkerFall(walkerData);
        for (let cf = 0; cf < walkerData.chinFlashes.length; cf++) {
          walkerData.chinFlashes[cf].visible = false;
        }
      },
    );
    walkerData.objRef = obj;
    this.hothWalkers.push(walkerData);

    // Dynamic collider tracking walker's live 56 m silhouette
    this.mapColliders.hoth.push({
      pos: obj.pos,
      radius: 26,
      kind: 'box',
      hx: 12,
      hy: 27,
      hz: 24,
      yaw: Math.PI,
      aliveCheck: () => walkerData.alive,
    });
  }

  /**
   * Smoothly rotate the FotG AT-AT's head vertices at its accordion neck bellows:
   * corrects the +25 deg upward rest pose of atat.glb and aims dynamically at Echo Base targets!
   */
  private applyAtAtHeadPose(skin: AtAtHeadSkin, yaw: number, pitchDown: number): void {
    if (Math.abs(yaw - skin.lastYaw) < 0.004 && Math.abs(pitchDown - skin.lastPitch) < 0.004) return;
    skin.lastYaw = yaw;
    skin.lastPitch = pitchDown;
    // +0.98 rad (~56 deg) downward correction levels out the steep upward rest pose of atat.glb!
    const totalPitch = 0.98 + pitchDown;
    const { posAttr, indices, restPos, weights, pivotY, pivotZ } = skin;
    const n = indices.length;
    for (let i = 0; i < n; i++) {
      const w = weights[i];
      const rx = restPos[i * 3];
      const ry = restPos[i * 3 + 1] - pivotY;
      const rz = restPos[i * 3 + 2] - pivotZ;

      const p = totalPitch * w;
      const cp = Math.cos(p);
      const sp = Math.sin(p);
      // Pitch downward around +X (for +Z forward, +p tilts nose down)
      const py = ry * cp - rz * sp;
      const pz = ry * sp + rz * cp;

      const yw = yaw * w;
      const cy = Math.cos(yw);
      const sy = Math.sin(yw);
      // Yaw around +Y
      const fx = rx * cy + pz * sy;
      const fz = -rx * sy + pz * cy;

      posAttr.setXYZ(indices[i], fx, py + pivotY, fz + pivotZ);
    }
    posAttr.needsUpdate = true;
  }

  // ==========================================================================
  // Walker Destruction Variety: core explosion, kneeling collapse, forward topple
  // ==========================================================================

  private getWalkerLegSkin(w: WalkerRig): AtAtLegSkin | null {
    if (w.legSkin || !w.headSkin) return w.legSkin;
    const { posAttr } = w.headSkin;
    const idx: number[] = [];
    const rest: number[] = [];
    const legZ: number[] = [];
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      if (y > ATAT_HIP_Y - 1.6 || Math.abs(x) < 0.5) continue;
      idx.push(i);
      rest.push(x, y, z);
      // The authored stride staggers the legs: port pair at +11.1 / -9.1, starboard pair at +9.1 / -11.1
      legZ.push(z > 0 ? (x < 0 ? 11.1 : 9.1) : x < 0 ? -9.1 : -11.1);
    }
    w.legSkin = {
      indices: new Uint32Array(idx),
      restPos: new Float32Array(rest),
      legZ: new Float32Array(legZ),
    };
    return w.legSkin;
  }

  /**
   * Pose all four legs: kFront / kRear are the remaining hip-to-ankle height (1 = standing, 0.3 = folded under the hull),
   * cinch (0..1) drags the feet together as the tow cable pulls tight.
   */
  private poseWalkerLegs(w: WalkerRig, kFront: number, kRear: number, cinch: number): void {
    const aF = Math.acos(clamp(kFront, 0.12, 1));
    const aR = Math.acos(clamp(kRear, 0.12, 1));
    const skin = this.getWalkerLegSkin(w);
    if (skin && w.headSkin) {
      const { posAttr } = w.headSkin;
      const { indices, restPos, legZ } = skin;
      const half = ATAT_LEG_LEN * 0.5;
      for (let i = 0; i < indices.length; i++) {
        const x = restPos[i * 3];
        const y = restPos[i * 3 + 1];
        const z = restPos[i * 3 + 2];
        const lz = legZ[i];
        const front = lz > 0;
        const a = front ? aF : aR;
        const bend = front ? 1 : -1; // front knees buckle forward, rear knees backward
        const t = (ATAT_HIP_Y - y) / ATAT_LEG_LEN;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        // Bone centreline: hip -> knee -> ankle, with the foot plate kept flat below the ankle
        const u = Math.min(t, 0.5) * ATAT_LEG_LEN;
        const v = clamp(t - 0.5, 0, 0.5) * ATAT_LEG_LEN;
        const cy = ATAT_HIP_Y - (u + v) * ca - Math.max(0, t - 1) * ATAT_LEG_LEN;
        const cz = lz + (u - v) * bend * sa;
        // Cross-section tilt follows each bone and blends smoothly through the knee and ankle joints
        const tilt = bend * a * (1 - 2 * smoothstep(0.42, 0.58, t)) * (1 - smoothstep(0.9, 1.04, t));
        const dz = z - lz;
        const pull = cinch * clamp(t, 0, 1);
        posAttr.setXYZ(
          indices[i],
          x * (1 - 0.36 * pull),
          Math.max(cy + dz * Math.sin(tilt), ATAT_HIP_Y - half * 2 - 4),
          cz + dz * Math.cos(tilt) - lz * 0.42 * pull,
        );
      }
      posAttr.needsUpdate = true;
      return;
    }
    // Procedural fallback walker: articulated hip & knee groups
    for (const leg of w.legs ?? []) {
      const front = leg.hip.position.z > 0;
      const a = front ? aF : aR;
      const bend = front ? 1 : -1;
      leg.hip.rotation.x = -bend * a + Math.sign(leg.hip.position.z) * cinch * 0.16;
      leg.knee.rotation.x = bend * a * 2;
      leg.hip.rotation.z = -Math.sign(leg.hip.position.x) * cinch * 0.1;
    }
  }

  private resetWalkerRig(w: WalkerRig): void {
    w.group.rotation.order = 'YXZ';
    if (w.gpuRig) {
      w.gpuRig.reset();
    } else if (w.fallT > 0 || w.towK > 0 || w.towed) {
      this.poseWalkerLegs(w, 1, 1, 0);
    }
    if (w.headPivot) w.headPivot.rotation.set(w.headPitch, 0, 0);
    w.fallT = 0;
    w.fallStage = 0;
    w.towK = 0;
    w.towed = false;
  }

  /** Objective destroyed: choose one of the three collapse animations (tow-cable kills always trip forward). */
  private startWalkerFall(w: WalkerRig): void {
    if (w.fallT > 0) return; // already falling from the tow-cable trip
    w.alive = false;
    w.fallT = 0.001;
    w.fallStage = 0;
    if (w.towK > 0) {
      w.towed = true;
      w.fallMode = 'topple';
      return;
    }
    const options = WALKER_FALL_MODES.filter((m) => m !== this.lastWalkerFallMode);
    w.fallMode = options[Math.floor(Math.random() * options.length)];
    this.lastWalkerFallMode = w.fallMode;
  }

  private walkerPoint(w: WalkerRig, lx: number, ly: number, lz: number, out: THREE.Vector3): THREE.Vector3 {
    w.group.updateMatrixWorld(true);
    return w.group.localToWorld(out.set(lx, ly, lz));
  }

  private walkerBlast(w: WalkerRig, lx: number, ly: number, lz: number, scale: number): void {
    const p = this.walkerPoint(w, lx, ly, lz, _wA);
    const fx = this.game.fx;
    fx.explosion(p, scale);
    fx.flash(p, 0xffc060, 9 * scale, 0.4);
    fx.burst(p, 0xff7a28, Math.round(22 * scale), 20 + 7 * scale, { life: 1.0, gravity: 6, drag: 1.2 });
    fx.smoke(p, null, 3, { color: 0x1c1e22, life: 2.4, startSize: 4 * scale, endSize: 14 * scale, opacity: 0.6, spread: 4 * scale });
    this.game.debris?.burst(p, Math.round(3 * scale), 1.5, 34);
    if (scale > 1.5 && this.extAudio.spaceExplosion) this.extAudio.spaceExplosion(scale * 0.7, p);
    else this.game.audio.explosion(p);
  }

  /** Snow plume on Hoth, turquoise reef splash on Scarif, thrown up where the hull meets the ground. */
  private walkerGroundImpact(w: WalkerRig, base: THREE.Vector3, lx: number, ly: number, lz: number, power: number): void {
    const p = this.walkerPoint(w, lx, ly, lz, _wA);
    const reef = this.mapId === 'scarif';
    p.y = reef ? 1.2 : Math.max(base.y, this.floorAt(p.x, p.z)) + 1;
    const col = reef ? 0xadfdf6 : 0xf2f8ff;
    this.game.fx.burst(p, col, Math.round(50 * power), 22 + 10 * power, { life: 1.3, gravity: 13, up: 13, drag: 1.2 });
    this.game.fx.smoke(p, null, Math.round(5 * power), {
      color: reef ? 0xd8fbf6 : 0xe9f1f8,
      life: 2.2,
      startSize: 6,
      endSize: 24 * power,
      opacity: 0.5,
      spread: 15 * power,
    });
    const ship = this.game.activeShip;
    if (ship && ship.pos.distanceToSquared(p) < 420 * 420) this.game.input?.rumble(260, 0.5 * power, 0.6);
  }

  /** Keep collapsing walker hulls/heads resting squarely on top of the terrain instead of clipping underground. */
  private clampWalkerFallAboveGround(w: WalkerRig, scale: number): void {
    w.group.updateMatrixWorld(true);
    const s = w.headSkin ? scale / 1.32 : 1;
    const halfW = (w.headSkin ? 12.2 : 8.5) * s;
    const hullMinY = (w.headSkin ? 15.8 : 29.0) * s;
    const hullMidY = (w.headSkin ? 35.5 : 44.5) * s;
    const hullMaxY = (w.headSkin ? 55.9 : 56.0) * s;
    const headMinY = (w.headSkin ? 38.0 : 34.0) * s;
    const headZ = (w.headSkin ? 27.5 : 29.0) * s;
    const embed = this.mapId === 'scarif' ? 0.5 : 0.65;
    const samples: [number, number, number][] = [
      [-halfW * 0.65, hullMinY, 15 * s],
      [halfW * 0.65, hullMinY, 15 * s],
      [-halfW * 0.65, hullMinY, -15 * s],
      [halfW * 0.65, hullMinY, -15 * s],
      [-halfW, hullMidY, 14 * s],
      [halfW, hullMidY, 14 * s],
      [-halfW, hullMidY, -14 * s],
      [halfW, hullMidY, -14 * s],
      [-halfW * 0.65, hullMaxY, 12 * s],
      [halfW * 0.65, hullMaxY, 12 * s],
      [-halfW * 0.65, hullMaxY, -14 * s],
      [halfW * 0.65, hullMaxY, -14 * s],
      [-4.0 * s, headMinY, headZ],
      [4.0 * s, headMinY, headZ],
      [0, hullMaxY, headZ],
      [0, hullMidY, 20 * s],
      [0, hullMidY, -22 * s],
    ];
    let maxPen = -Infinity;
    for (let i = 0; i < samples.length; i++) {
      const pt = samples[i];
      w.group.localToWorld(_wA.set(pt[0], pt[1], pt[2]));
      const pen = (this.floorAt(_wA.x, _wA.z) - embed) - _wA.y;
      if (pen > maxPen) maxPen = pen;
    }
    if (maxPen > 0) {
      w.group.position.y += maxPen;
      w.group.updateMatrixWorld(true);
    }
  }

  /** Advance one collapsing walker. `base` is its ground position, `baseYaw` its heading. */
  private animateWalkerFall(w: WalkerRig, base: THREE.Vector3, baseYaw: number, dt: number): void {
    w.group.rotation.order = 'YXZ';
    const rate = w.fallMode === 'kneel' ? 0.36 : w.fallMode === 'topple' ? 0.34 : 0.52;
    w.fallT = Math.min(1, w.fallT + dt * rate);
    const t = w.fallT;
    const scale = w.group.children[0]?.scale.y ?? 1.32;
    const legM = w.headSkin ? 17.2 * (scale / 1.32) : ATAT_LEG_LEN * 1.5;
    const midZ = -6.4; // walker-local Z halfway between the front and rear feet
    const stage = (n: number, at: number): boolean => {
      if (w.fallStage !== n || t < at) return false;
      w.fallStage++;
      return true;
    };
    const poseHead = (yaw: number, pitch: number): void => {
      if (w.headSkin) this.applyAtAtHeadPose(w.headSkin, yaw, pitch);
      else if (w.headPivot) w.headPivot.rotation.set(pitch, yaw, 0);
    };

    if (w.gpuRig) {
      const style: AtAtCollapseStyle =
        w.fallMode === 'kneel' ? 'kneel' : w.fallMode === 'topple' ? 'topple' : 'side';
      const jolt = style === 'side' ? Math.sin(clamp(t / 0.24, 0, 1) * Math.PI) * 2.2 : 0;
      w.group.rotation.set(0, baseYaw, 0);
      w.group.position.set(base.x, base.y + jolt, base.z);
      w.gpuRig.update({
        walkPhase: 0,
        strideAmp: 0,
        headYaw: w.headYaw,
        headPitch: w.headPitch,
        collapse: t,
        collapseStyle: style,
        collapseDir: w.fallDir,
        towCinch: w.towed ? 1 : w.towK,
      });
      if (w.fallMode === 'explode') {
        if (stage(0, 0)) this.walkerBlast(w, 0, 44, -4, 3.4);
        if (stage(1, 0.12)) this.walkerBlast(w, 0, 42, 16, 2.4);
        if (stage(2, 0.26)) this.walkerBlast(w, w.fallDir * -6, 47, -17, 2.7);
        if (stage(3, 0.42)) this.walkerBlast(w, w.fallDir * 5, 34, 2, 2.0);
        if (stage(4, 0.92)) {
          this.walkerGroundImpact(w, base, w.fallDir * 8, 18, 0, 1.2);
          this.walkerBlast(w, w.fallDir * 6, 18, 6, 1.6);
        }
      } else if (w.fallMode === 'kneel') {
        if (stage(0, 0)) this.walkerBlast(w, w.fallDir * 5.5, 18, 8, 1.4);
        if (stage(1, 0.07)) this.walkerBlast(w, w.fallDir * -5.5, 19, 6, 1.2);
        if (stage(2, 0.34)) this.walkerBlast(w, w.fallDir * -5.5, 19, -18, 1.3);
        if (stage(3, 0.6)) this.walkerGroundImpact(w, base, 0, 16, 10, 0.8);
        if (stage(4, 0.88)) {
          this.walkerGroundImpact(w, base, 0, 16, -12, 1.0);
          this.walkerBlast(w, 0, 24, -8, 1.7);
        }
      } else {
        if (stage(0, 0) && !w.towed) {
          this.walkerBlast(w, -5, 15, 8, 1.5);
          this.walkerBlast(w, 5, 15, 6, 1.5);
        }
        if (stage(1, 0.6)) {
          this.walkerGroundImpact(w, base, 0, 16, 20, 1.5);
          if (w.towed) this.finishTowedWalker(w);
          else this.walkerBlast(w, 0, 22, 12, 2.6);
        }
        if (stage(2, 0.9)) {
          this.walkerGroundImpact(w, base, 0, 16, 0, 1.0);
          this.walkerBlast(w, 0, 24, -10, w.towed ? 2.8 : 1.6);
        }
      }
      if (t >= 1 && !w.objRef.alive) {
        this.walkerPoint(w, 0, 18, 0, w.objRef.pos);
      }
      return;
    }

    if (w.fallMode === 'explode') {
      // (a) Catastrophic core explosion: neck and body blow out in sequence, then the gutted hull rolls onto its side on top of the snow
      if (stage(0, 0)) this.walkerBlast(w, 0, 44, -4, 3.4);
      if (stage(1, 0.12)) this.walkerBlast(w, 0, 42, 16, 2.4);
      if (stage(2, 0.26)) this.walkerBlast(w, w.fallDir * -6, 47, -17, 2.7);
      if (stage(3, 0.42)) this.walkerBlast(w, w.fallDir * 5, 34, 2, 2.0);
      const snap = smoothstep(0.1, 0.34, t);
      poseHead(w.headYaw + w.fallDir * snap * 0.5, w.headPitch + snap * 0.85);
      const jolt = Math.sin(clamp(t / 0.24, 0, 1) * Math.PI) * 2.6;
      const e = Math.pow(clamp((t - 0.2) / 0.72, 0, 1), 2.1);
      const kF = 1 - 0.42 * e;
      const kR = 1 - 0.28 * e;
      this.poseWalkerLegs(w, kF, kR, 0);
      w.group.rotation.set(e * 0.14, baseYaw, w.fallDir * e * 1.42);
      w.group.position.set(base.x, base.y + jolt - e * 3.0, base.z);
      this.clampWalkerFallAboveGround(w, scale);
      if (stage(4, 0.92)) {
        this.walkerGroundImpact(w, base, -w.fallDir * 4, 42, 0, 1.2);
        this.walkerBlast(w, 0, 42, 6, 1.6);
      }
    } else if (w.fallMode === 'kneel') {
      // (b) Kneeling slump: the front knees give way first, the rear follows, and the hull settles onto its folded legs on top of the snow
      if (stage(0, 0)) this.walkerBlast(w, w.fallDir * 5.5, 18, 8, 1.4);
      if (stage(1, 0.07)) this.walkerBlast(w, w.fallDir * -5.5, 19, 6, 1.2);
      if (stage(2, 0.34)) this.walkerBlast(w, w.fallDir * -5.5, 19, -18, 1.3);
      const eF = smoothstep(0.03, 0.62, t);
      const eR = smoothstep(0.26, 0.86, t);
      const kF = 1 - 0.74 * eF;
      const kR = 1 - 0.66 * eR;
      this.poseWalkerLegs(w, kF, kR, 0);
      const sinkF = (1 - kF) * legM;
      const sinkR = (1 - kR) * legM;
      const pitch = Math.atan2(sinkF - sinkR, 27);
      const settle = smoothstep(0.8, 1, t);
      poseHead(w.headYaw * (1 - eR), w.headPitch + eR * 0.42);
      w.group.rotation.set(pitch, baseYaw, w.fallDir * (Math.sin(t * 21) * 0.02 * (1 - t) + settle * 0.07));
      // Keep the point midway between the feet over the same spot while the hull pitches
      const drop = (sinkF + sinkR) * 0.5 + midZ * -Math.sin(pitch);
      w.group.position.set(base.x, base.y - drop, base.z);
      this.clampWalkerFallAboveGround(w, scale);
      if (stage(3, 0.6)) this.walkerGroundImpact(w, base, 0, 24, 10, 0.8);
      if (stage(4, 0.88)) {
        this.walkerGroundImpact(w, base, 0, 24, -12, 1.0);
        this.walkerBlast(w, 0, 46, -8, 1.7);
      }
    } else {
      // (c) Nose-first topple: the front feet stay planted as the pivot and the whole hull pitches down onto the snow surface
      if (stage(0, 0) && !w.towed) {
        this.walkerBlast(w, -5, 15, 8, 1.5);
        this.walkerBlast(w, 5, 15, 6, 1.5);
      }
      const impactT = 0.6;
      const e = t < impactT ? Math.pow(t / impactT, 2.5) : 1;
      const settle = smoothstep(impactT, 1, t);
      const crash = settle * settle;
      const theta = 1.32 * e - 0.22 * crash;
      const pivotZ = 8;
      poseHead(w.headYaw * (1 - e), w.headPitch - e * 0.2 - settle * 0.25);
      this.poseWalkerLegs(w, 1 - 0.8 * crash, 1 - 0.5 * crash, w.towK >= 1 ? 1 : w.towK * e);
      const along = pivotZ * (1 - Math.cos(theta)) + settle * 12;
      w.group.rotation.set(theta, baseYaw, w.fallDir * (e * 0.10 + crash * 0.08));
      w.group.position.set(
        base.x + Math.sin(baseYaw) * along,
        base.y + pivotZ * Math.sin(theta) - crash * 6.0,
        base.z + Math.cos(baseYaw) * along,
      );
      this.clampWalkerFallAboveGround(w, scale);
      if (stage(1, impactT)) {
        this.walkerGroundImpact(w, base, 0, 40, 24, 1.5);
        if (w.towed) this.finishTowedWalker(w);
        else this.walkerBlast(w, 0, 42, 12, 2.6);
      }
      if (stage(2, 0.9)) {
        this.walkerGroundImpact(w, base, 0, 34, 0, 1.0);
        this.walkerBlast(w, 0, 44, -10, w.towed ? 2.8 : 1.6);
      }
    }

    if (t >= 1 && !w.objRef.alive) {
      // Wreck smoke now rises from where the hull actually came to rest
      this.walkerPoint(w, 0, 42, 0, w.objRef.pos);
    }
  }

  // ==========================================================================
  // Snowspeeder Harpoon Tow-Cable Takedown (automated 3-lap wrap)
  // ==========================================================================

  private forEachWalker(cb: (w: WalkerRig, base: THREE.Vector3, yaw: number) => void): void {
    if (this.mapId === 'hoth') {
      for (const w of this.hothWalkers) cb(w, w.pos, w.baseYaw);
    } else if (this.mapId === 'scarif' && this.era === 'gcw') {
      for (const w of this.scarifAtActs) cb(w, w.basePos, w.baseYaw);
    }
  }

  private findTowWalker(ship: Ship): { w: WalkerRig; base: THREE.Vector3; yaw: number } | null {
    if (!this.active || this.winner || ship.state !== 'flying') return null;
    const faction = ship.isSecondaryPlayer ? this.p2Faction : this.playerFaction;
    let best: { w: WalkerRig; base: THREE.Vector3; yaw: number } | null = null;
    let bestD = TOW_RANGE;
    this.forEachWalker((w, base, yaw) => {
      if (!w.alive || !w.objRef.alive || w.towK > 0 || w.objRef.faction === faction) return;
      if (this.isObjectiveShielded(w.objRef) || Math.abs(ship.pos.y - base.y - 30) > 110) return;
      const d = Math.hypot(ship.pos.x - base.x, ship.pos.z - base.z);
      if (d < bestD) {
        bestD = d;
        best = { w, base, yaw };
      }
    });
    return best;
  }

  isWalkerInTowRange(ship: Ship): boolean {
    return this.findTowWalker(ship) !== null;
  }

  getTowHud(isPlayer2: boolean): { label: string; frac: number } | null {
    for (const run of this.tows) {
      if (run.ship.isSecondaryPlayer !== isPlayer2 || run.released || run.stage === 'done') continue;
      if (run.stage === 'harpoon') return { label: 'HARPOON AWAY', frac: 0 };
      if (run.stage === 'wrap') {
        const lap = Math.min(TOW_LAPS, Math.floor(run.wrap / (Math.PI * 2)) + 1);
        return { label: `TOW CABLE WRAP: LAP ${lap}/${TOW_LAPS}`, frac: run.wrap / (Math.PI * 2 * TOW_LAPS) };
      }
      return { label: 'LEGS BOUND - WALKER GOING DOWN', frac: 1 };
    }
    return null;
  }

  private buildTowCable(): THREE.Mesh {
    const geo = new THREE.BufferGeometry();
    const verts = TOW_CABLE_PTS * TOW_CABLE_SIDES;
    const pos = new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const nrm = new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const index: number[] = [];
    for (let i = 0; i < TOW_CABLE_PTS - 1; i++) {
      for (let s = 0; s < TOW_CABLE_SIDES; s++) {
        const a = i * TOW_CABLE_SIDES + s;
        const b = i * TOW_CABLE_SIDES + ((s + 1) % TOW_CABLE_SIDES);
        index.push(a, b, a + TOW_CABLE_SIDES, b, b + TOW_CABLE_SIDES, a + TOW_CABLE_SIDES);
      }
    }
    geo.setAttribute('position', pos);
    geo.setAttribute('normal', nrm);
    geo.setIndex(index);
    if (!this.towCableMat) {
      this.towCableMat = new THREE.MeshStandardMaterial({
        color: 0x4a535e,
        roughness: 0.36,
        metalness: 0.7,
        emissive: 0x14181d,
        side: THREE.DoubleSide,
      });
      this.towCableMat.name = 'tow_cable_steel';
    }
    const mesh = new THREE.Mesh(geo, this.towCableMat);
    mesh.name = 'SnowspeederTowCable';
    mesh.frustumCulled = false;
    return mesh;
  }

  private buildHarpoon(): THREE.Group {
    const g = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0x8b949e, roughness: 0.32, metalness: 0.82 });
    const hot = new THREE.MeshBasicMaterial({ color: 0xffd27a });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 2.2, 8).rotateX(Math.PI / 2), steel);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.3, 8).rotateX(Math.PI / 2), steel);
    head.position.z = 1.7;
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.1, 6, 14), hot);
    collar.position.z = 0.9;
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getBeaconTexture(),
        color: 0xffc45a,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    glow.scale.set(5.5, 5.5, 1);
    g.add(shaft, head, collar, glow);
    return g;
  }

  /** Centre of the four feet in world XZ (the hull overhangs the rear, so this sits behind the walker origin). */
  private towCentre(run: TowRun, out: THREE.Vector3): THREE.Vector3 {
    return out.set(run.base.x - Math.sin(run.yaw) * 6.4, run.base.y, run.base.z - Math.cos(run.yaw) * 6.4);
  }

  /** Point on the cable loop hugging the walker's legs at a world angle, `turn` radians after the anchor. */
  private towLoopPoint(run: TowRun, worldAngle: number, turn: number, cinch: number, out: THREE.Vector3): THREE.Vector3 {
    const a = worldAngle - run.yaw;
    const sx = Math.sin(a);
    const sz = Math.cos(a);
    const hx = 7.4 * (1 - 0.3 * cinch);
    const hz = 17.4 * (1 - 0.32 * cinch);
    const r = Math.pow(Math.pow(Math.abs(sx) / hx, 6) + Math.pow(Math.abs(sz) / hz, 6), -1 / 6);
    this.towCentre(run, out);
    out.x += Math.sin(worldAngle) * r;
    out.z += Math.cos(worldAngle) * r;
    out.y += 11 + (turn / (Math.PI * 2)) * 1.7 + Math.sin(turn * 1.7) * 0.35;
    return out;
  }

  private wrapAngle(a: number): number {
    return Math.atan2(Math.sin(a), Math.cos(a));
  }

  tryStartTowCable(ship: Ship): boolean {
    const hit = this.findTowWalker(ship);
    if (!hit) return false;
    const run: TowRun = {
      ship,
      w: hit.w,
      base: hit.base,
      yaw: hit.yaw,
      stage: 'harpoon',
      t: 0,
      angle: 0,
      dir: 1,
      entryR: 0,
      entryY: ship.pos.y,
      entryRate: 0,
      anchorAngle: 0,
      lead: 0,
      wrap: 0,
      released: false,
      lapShown: 0,
      flown: 0,
      muzzle: new THREE.Vector3(),
      cable: this.buildTowCable(),
      harpoon: this.buildHarpoon(),
    };
    const c = this.towCentre(run, _wA);
    const dx = ship.pos.x - c.x;
    const dz = ship.pos.z - c.z;
    run.entryR = Math.max(14, Math.hypot(dx, dz));
    // Start the orbit at the speed the pilot arrived with
    run.entryRate = Math.min(TOW_ORBIT_RATE, (Math.max(60, ship.speed) * 0.8) / run.entryR);
    run.angle = Math.atan2(dx, dz);
    const fwd = _wB.set(0, 0, 1).applyQuaternion(ship.q);
    run.dir = fwd.x * Math.cos(run.angle) - fwd.z * Math.sin(run.angle) >= 0 ? 1 : -1;
    // Harpoon the nearest of the four legs (corners of the leg box, about 0.4 rad off the walker's long axis)
    let bestGap = Infinity;
    for (const corner of [0.4, -0.4, Math.PI - 0.4, Math.PI + 0.4]) {
      const gap = this.wrapAngle(run.angle - (run.yaw + corner));
      if (Math.abs(gap) < bestGap) {
        bestGap = Math.abs(gap);
        run.anchorAngle = run.yaw + corner;
      }
    }
    run.muzzle.copy(ship.pos);
    hit.w.towK = 0.02; // reserves this walker for the run
    this.tows.push(run);
    this.group.add(run.cable, run.harpoon);
    this.updateTowVisual(run, 0);
    this.game.audio.harpoonFire();
    ship.rumble(170, 0.5, 0.5);
    this.game.hud?.notice('HARPOON LOCKED - TOW CABLE RUN', '#ffd27a', 1.6, ship.isSecondaryPlayer);
    return true;
  }

  /** Tow autopilot, called from the ship's fixed step. Returns false once the pilot has the stick back. */
  updateTowCable(ship: Ship, h: number, cut: boolean): boolean {
    const run = this.tows.find((r) => r.ship === ship && !r.released);
    if (!run) return false;
    const w = run.w;
    const wrapping = run.stage === 'harpoon' || run.stage === 'wrap';
    const lost = wrapping && (!w.alive || !w.objRef.alive);
    if (cut || lost || this.winner || (run.stage === 'done' && run.t > 0.75)) {
      this.releaseTowShip(run);
      if (wrapping) {
        if (w.alive) {
          w.towK = 0;
          this.game.hud?.notice('TOW CABLE CUT', '#ffb060', 1.6, ship.isSecondaryPlayer);
        }
        this.disposeTow(run);
      }
      return false;
    }

    run.t += h;
    run.flown += h;
    const c = this.towCentre(run, _wA);
    // Ease from the entry radius onto a tight low ring, then widen and climb clear once the walker starts to trip
    const k = smoothstep(0, 1.7, run.flown);
    const away = run.stage === 'fall' ? smoothstep(0, 1.3, run.t) : run.stage === 'done' ? 1 : 0;
    const r = lerp(lerp(run.entryR, TOW_ORBIT_R, k), 84, away);
    const rate = Math.min(lerp(run.entryRate, TOW_ORBIT_RATE, smoothstep(0, 1.1, run.flown)), 135 / r) * (1 - away * 0.35);
    run.angle += run.dir * rate * h;

    if (run.stage === 'harpoon' && run.t >= TOW_HARPOON_SEC) {
      run.stage = 'wrap';
      run.lead = this.wrapAngle(run.angle - run.anchorAngle) * run.dir;
      const p = this.towLoopPoint(run, run.anchorAngle, 0, 0, _wC);
      this.game.fx.burst(p, 0xffd27a, 20, 14, { life: 0.4, gravity: 8 });
      this.game.fx.flash(p, 0xffd890, 4.5, 0.2);
      ship.rumble(120, 0.4, 0.5);
    } else if (run.stage === 'wrap' || run.stage === 'cinch') {
      run.wrap += rate * h;
    }

    const px = c.x + Math.sin(run.angle) * r;
    const pz = c.z + Math.cos(run.angle) * r;
    const ground = this.floorAt(px, pz);
    const ringY = Math.max(run.base.y + 16 + away * 26 + Math.sin(run.angle * 2) * 1.2, ground + 9);
    const next = _wB.set(px, Math.max(lerp(run.entryY, ringY, k), ground + 7), pz);
    const dir = _wC.copy(next).sub(ship.pos);
    const step = dir.length();
    // Speed-limited so the hand-over from free flight has no jolt
    const maxStep = lerp(Math.max(90, ship.speed), 175, k) * h;
    if (step > maxStep && step > 1e-5) next.copy(ship.pos).addScaledVector(dir, maxStep / step);
    dir.copy(next).sub(ship.pos);
    const v = dir.length() / Math.max(1e-5, h);
    ship.pos.copy(next);
    if (v > 1) {
      dir.normalize();
      // Banked up-vector leans toward the walker
      const bank = 0.92 * k * (1 - away * 0.35);
      const up = _wD.set(-Math.sin(run.angle), 0, -Math.cos(run.angle)).multiplyScalar(Math.sin(bank));
      up.y = Math.cos(bank);
      _m4.lookAt(_zero, dir.negate(), up);
      ship.q.slerp(_q1.setFromRotationMatrix(_m4), 1 - Math.exp(-8.5 * h)).normalize();
      ship.speed = lerp(ship.speed, clamp(v, 60, 150), Math.min(1, h * 6));
    }
    ship.towBank = -run.dir * 0.7 * k;
    // Keep the toppling hull in frame as it goes down
    ship.towFocus.set(c.x, run.base.y + 26, c.z);
    if (away > 0) {
      ship.towFocus.x += Math.sin(run.yaw) * 26 * away;
      ship.towFocus.z += Math.cos(run.yaw) * 26 * away;
      ship.towFocus.y -= 10 * away;
    }

    if (run.stage === 'wrap') {
      const full = Math.PI * 2 * TOW_LAPS;
      w.objRef.hitByPlayerT = 4;
      w.towK = clamp(run.wrap / full, 0.02, 1);
      const lap = Math.floor(run.wrap / (Math.PI * 2));
      if (lap > run.lapShown && lap < TOW_LAPS) {
        run.lapShown = lap;
        this.game.audio.towCableStrain(lap / TOW_LAPS);
        ship.rumble(90, 0.3, 0.35);
      }
      if (run.wrap >= full) {
        run.stage = 'cinch';
        run.t = 0;
        w.towK = 1;
        this.game.audio.towCableStrain(1);
        ship.rumble(260, 0.5, 0.6);
      }
    }
    return true;
  }

  /** Hand the Snowspeeder back on its orbit tangent, nose slightly up and wings level. */
  private releaseTowShip(run: TowRun): void {
    const ship = run.ship;
    run.released = true;
    ship.towBank = 0;
    if (ship.state !== 'flying') return;
    const dir = _wC.set(0, 0, 1).applyQuaternion(ship.q);
    dir.y = Math.max(dir.y, 0.14);
    dir.normalize();
    _m4.lookAt(_zero, dir.negate(), _upAxis);
    ship.q.slerp(_q1.setFromRotationMatrix(_m4), 0.5).normalize();
    ship.speed = Math.max(ship.speed, 125);
  }

  /** Rebuild the taut cable: loops around the legs, then a straight run to the Snowspeeder (or the flying harpoon). */
  private updateTowVisual(run: TowRun, cinch: number): void {
    const ship = run.ship;
    const attached = run.stage !== 'fall'; // the speeder releases the cable as the walker starts to trip
    const tail = run.muzzle.set(0, 0.35, -2.5).applyQuaternion(ship.q).add(ship.pos);

    // Harpoon head: in flight toward the leg, then bitten into the armor
    const anchor = this.towLoopPoint(run, run.anchorAngle, 0, cinch, run.harpoon.position);
    const c = this.towCentre(run, _wA);
    _wB.set(c.x, anchor.y, c.z);
    if (run.stage === 'harpoon') {
      const k = clamp(run.t / TOW_HARPOON_SEC, 0, 1);
      anchor.lerpVectors(tail, _wC.copy(anchor), k);
    }
    run.harpoon.lookAt(_wB);
    run.harpoon.children[3].scale.setScalar(4.6 + Math.sin(this.elapsed * 13) * 0.9);

    const attr = run.cable.geometry.getAttribute('position') as THREE.BufferAttribute;
    const nAttr = run.cable.geometry.getAttribute('normal') as THREE.BufferAttribute;
    // The loop follows the ship but trails it by the tangent angle between the leg box and the orbit
    const wrapped = run.stage === 'harpoon' ? 0 : Math.max(0, run.wrap + run.lead - TOW_TANGENT_LAG);
    const straightPts = attached ? 12 : 0;
    const loopPts = TOW_CABLE_PTS - straightPts;
    const point = (i: number, out: THREE.Vector3): THREE.Vector3 => {
      if (run.stage === 'harpoon') {
        return out.lerpVectors(run.harpoon.position, tail, i / (TOW_CABLE_PTS - 1));
      }
      if (i < loopPts) {
        const turn = (i / (loopPts - 1)) * wrapped;
        return this.towLoopPoint(run, run.anchorAngle + run.dir * turn, turn, cinch, out);
      }
      const u = (i - loopPts + 1) / straightPts;
      this.towLoopPoint(run, run.anchorAngle + run.dir * wrapped, wrapped, cinch, out).lerp(tail, u);
      out.y -= Math.sin(u * Math.PI) * 0.7;
      return out;
    };
    const rad = 0.2;
    for (let i = 0; i < TOW_CABLE_PTS; i++) {
      point(i, _wA);
      const ahead = i < TOW_CABLE_PTS - 1;
      point(ahead ? i + 1 : i - 1, _wB);
      _wB.sub(_wA);
      if (!ahead) _wB.negate();
      if (_wB.lengthSq() < 1e-8) _wB.set(0, 0, 1);
      _wB.normalize();
      _wC.crossVectors(_wB, _upAxis);
      if (_wC.lengthSq() < 1e-6) _wC.set(1, 0, 0);
      _wC.normalize();
      _wD.crossVectors(_wC, _wB);
      for (let s = 0; s < TOW_CABLE_SIDES; s++) {
        const a = (s / TOW_CABLE_SIDES) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const nx = _wC.x * ca + _wD.x * sa;
        const ny = _wC.y * ca + _wD.y * sa;
        const nz = _wC.z * ca + _wD.z * sa;
        const vi = i * TOW_CABLE_SIDES + s;
        attr.setXYZ(vi, _wA.x + nx * rad, _wA.y + ny * rad, _wA.z + nz * rad);
        nAttr.setXYZ(vi, nx, ny, nz);
      }
    }
    attr.needsUpdate = true;
    nAttr.needsUpdate = true;
  }

  /** Per-frame cable visuals, then the cinch and trip once the third lap is complete. */
  private updateTowAftermath(dt: number): void {
    for (let i = this.tows.length - 1; i >= 0; i--) {
      const run = this.tows[i];
      const w = run.w;
      if (!run.released && (run.ship.state !== 'flying' || !run.ship.occupied || !run.ship.towing)) {
        // Shot down or redeployed mid-run: an unfinished wrap goes with the speeder
        run.released = true;
        run.ship.towing = false;
        run.ship.towBank = 0;
        if (run.stage === 'harpoon' || run.stage === 'wrap') {
          if (w.alive) w.towK = 0;
          this.disposeTow(run);
          continue;
        }
      }
      switch (run.stage) {
        case 'harpoon':
        case 'wrap':
          this.updateTowVisual(run, 0);
          break;
        case 'cinch': {
          if (run.released) run.t += dt;
          w.objRef.hitByPlayerT = 4;
          const c = smoothstep(0, 0.7, run.t);
          if (w.alive) this.poseWalkerLegs(w, 1, 1, c);
          if (run.t < 0.78 && w.alive) {
            this.updateTowVisual(run, c);
            break;
          }
          run.stage = 'fall';
          run.t = 0;
          this.updateTowVisual(run, 1);
          if (w.alive) {
            // The trip starts now; the kill itself lands when the hull hits the ground
            w.alive = false;
            w.fallT = 0.001;
            w.fallStage = 0;
            w.fallMode = 'topple';
            w.towed = true;
          }
          w.group.updateMatrixWorld(true);
          w.group.attach(run.cable);
          w.group.attach(run.harpoon);
          break;
        }
        case 'fall':
          if (run.released) run.t += dt;
          w.objRef.hitByPlayerT = Math.max(w.objRef.hitByPlayerT ?? 0, 4);
          break;
        case 'done':
          if (run.released) this.disposeTow(run);
          break;
      }
    }
  }

  /** The tripped walker's head and hull hit the ground: finisher explosion, kill credit and cable clean-up. */
  private finishTowedWalker(w: WalkerRig): void {
    this.walkerPoint(w, 0, 42, 4, w.objRef.pos);
    const p = w.objRef.pos;
    if (w.objRef.alive && !this.winner) {
      w.objRef.hitByPlayerT = Math.max(w.objRef.hitByPlayerT ?? 0, 1);
      this.destroyObjective(w.objRef);
      for (const run of this.tows) {
        if (run.w === w) this.game.hud?.notice('WALKER DOWN!', '#ffd84f', 2.8, run.ship.isSecondaryPlayer);
      }
    }
    this.walkerBlast(w, 0, 41, 20, 4.4);
    this.walkerBlast(w, 0, 46, 2, 5.2);
    this.game.fx.flash(p, 0xfff0c0, 62, 0.6);
    this.game.fx.burst(p, 0xffb040, 120, 58, { life: 1.7, gravity: 12, up: 18, drag: 1.0 });
    this.game.debris?.burst(p, 16, 2.6, 72);
    for (const run of this.tows) {
      if (run.w !== w) continue;
      run.stage = 'done';
      run.t = 0;
      run.cable.visible = false;
      run.harpoon.visible = false;
    }
  }

  private disposeTow(run: TowRun): void {
    const i = this.tows.indexOf(run);
    if (i >= 0) this.tows.splice(i, 1);
    run.cable.removeFromParent();
    run.cable.geometry.dispose();
    run.harpoon.removeFromParent();
    run.harpoon.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
      if (m.material) (m.material as THREE.Material).dispose();
    });
  }

  private clearTows(): void {
    while (this.tows.length > 0) {
      const run = this.tows[this.tows.length - 1];
      if (!run.released) {
        run.ship.towing = false;
        run.ship.towBank = 0;
      }
      this.disposeTow(run);
    }
  }

  // ==========================================================================
  // Incoming Enemy Homing Missiles & Tri-Fighter Buzz-Droid Discord Missiles
  // ==========================================================================

  getIncomingMissile(isPlayer2: boolean): { pos: THREE.Vector3; urgency: number; kind: 'homing' | 'discord' } | null {
    let best: HostileMissile | null = null;
    let bestD = Infinity;
    for (const m of this.hostileMissiles) {
      if (!m.locked || m.target.isSecondaryPlayer !== isPlayer2) continue;
      const d = m.pos.distanceTo(m.target.pos);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    if (!best) return null;
    this.incomingMissileInfo.pos.copy(best.pos);
    this.incomingMissileInfo.urgency = clamp(1 - bestD / 520, 0, 1);
    this.incomingMissileInfo.kind = best.kind;
    return this.incomingMissileInfo;
  }

  private buildHostileMissile(kind: 'homing' | 'discord'): THREE.Group {
    const g = new THREE.Group();
    const blue = kind === 'discord';
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.26, 2.5, 8).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: blue ? 0x7c8798 : 0xa9afb6, roughness: 0.4, metalness: 0.6 }),
    );
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(0.2, 0.8, 8).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: blue ? 0x9cf2ff : 0xff5a3a }),
    );
    nose.position.z = 1.6;
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getBeaconTexture(),
        color: blue ? 0x48d4ff : 0xff9a48,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    glow.position.z = -1.5;
    glow.scale.set(blue ? 7.5 : 6, blue ? 7.5 : 6, 1);
    g.add(body, nose, glow);
    return g;
  }

  private removeHostileMissile(i: number): void {
    const m = this.hostileMissiles[i];
    this.hostileMissiles.splice(i, 1);
    m.group.removeFromParent();
    for (const o of m.group.children) {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }

  private clearHostileMissiles(): void {
    while (this.hostileMissiles.length > 0) this.removeHostileMissile(this.hostileMissiles.length - 1);
    this.hostileMissileSearchT[0] = 0;
    this.hostileMissileSearchT[1] = 0;
  }

  /** Pick an enemy starfighter in launch position. Clone Wars Tri-Fighters / CIS interceptors launch buzz-droid discord pods! */
  private tryLaunchHostileMissile(ship: Ship, relaxed: boolean): boolean {
    const faction = ship.isSecondaryPlayer ? this.p2Faction : this.playerFaction;
    const isEta2 = ship.isEta2Interceptor;
    const isCloneWarsBuzzMap =
      this.era === 'clone_wars' ||
      this.mapId === 'coruscant' ||
      this.mapId === 'kamino' ||
      this.mapId === 'lucrehulk_dock' ||
      this.mapId === 'geonosis';
    const wantDiscord = isCloneWarsBuzzMap && Math.random() < (isEta2 ? 0.80 : 0.55);
    let best: AssaultAIFighter | null = null;
    let bestScore = -Infinity;
    for (const f of this.fighters) {
      if (!f.slotActive || !f.alive || f.faction === faction || f.role !== 'fighter' || f.escortSlot >= 0) continue;
      _wA.copy(ship.pos).sub(f.pos);
      const d = _wA.length();
      if (d < 190 || d > 760) continue;
      _wB.set(0, 0, 1).applyQuaternion(f.quat);
      const facing = _wB.dot(_wA) / d;
      if (!relaxed && facing < 0.25) continue;
      let score = facing * 1.4 - Math.abs(d - 400) / 420 + Math.random() * 0.5;
      if (wantDiscord && f.variant === 'tridroid') score += 4.5;
      else if (wantDiscord && f.variant === 'vulture') score += 2.0;
      if (score > bestScore) {
        bestScore = score;
        best = f;
      }
    }
    if (!best) return false;

    const kind: HostileMissile['kind'] =
      wantDiscord && (best.variant === 'tridroid' || (isEta2 && best.variant === 'vulture')) ? 'discord' : 'homing';
    const dir = new THREE.Vector3().copy(ship.pos).sub(best.pos).normalize();
    const fwd = _wB.set(0, 0, 1).applyQuaternion(best.quat);
    dir.lerp(fwd, 0.45).normalize();
    const m: HostileMissile = {
      kind,
      target: ship,
      pos: best.pos.clone().addScaledVector(fwd, best.radius + 2),
      dir,
      speed: 150,
      life: 15,
      locked: true,
      evade: 0,
      turnRate: 0,
      lastFwd: new THREE.Vector3(0, 0, 1).applyQuaternion(ship.q),
      smokeAcc: 0,
      group: this.buildHostileMissile(kind),
    };
    this.group.add(m.group);
    this.hostileMissiles.push(m);
    this.game.fx.flash(m.pos, kind === 'discord' ? 0x58d8ff : 0xffa050, 5, 0.22);
    this.game.hud?.toast('INCOMING MISSILE', kind === 'discord' ? '#58d8ff' : '#ff4a3c');
    return true;
  }

  private explodeHostileMissile(i: number, scale: number): void {
    const m = this.hostileMissiles[i];
    const blue = m.kind === 'discord';
    this.game.fx.flash(m.pos, blue ? 0x58d8ff : 0xffb050, 8 * scale, 0.3);
    this.game.fx.burst(m.pos, blue ? 0x58d8ff : 0xff8a34, 34, 20 * scale, { life: 0.6, gravity: 0, drag: 1.4 });
    this.game.fx.burst(m.pos, 0xffd27a, 16, 14 * scale, { life: 0.45, gravity: 0, drag: 1.6 });
    this.game.audio.explosion(m.pos);
    this.removeHostileMissile(i);
  }

  private hitPlayerWithMissile(i: number): void {
    const m = this.hostileMissiles[i];
    const ship = m.target;
    const p2 = ship.isSecondaryPlayer;
    if (m.kind === 'discord') {
      const result = ship.receiveBuzzDroids();
      if (result === 'repelled') {
        this.game.hud?.notice('Shields repelled Buzz Droids!', '#6ae4ff', 2.4, p2);
        this.game.hud?.toast('Shields repelled Buzz Droids!', '#6ae4ff');
      } else {
        const msg = ship.isEta2Interceptor
          ? 'BUZZ DROIDS ON WINGS! HIT BOOST (SHIFT) TO CRUSH WITH S-FOILS!'
          : 'BUZZ DROIDS ON HULL - BOOST / FOLD WINGS TO CRUSH!';
        this.game.hud?.toast(msg, '#ffb02e');
      }
      this.explodeHostileMissile(i, 0.7);
      return;
    }
    this.explodeHostileMissile(i, 1);
    if (ship.isAbilityActive('shield_surge')) {
      ship.damage(10);
      this.game.hud?.notice('DEFLECTOR SURGE ABSORBED MISSILE', '#6ae4ff', 2.0, p2);
    } else {
      ship.damage(MISSILE_HIT_DAMAGE);
    }
    ship.rumble(320, 0.8, 0.9);
  }

  private updateHostileMissiles(dt: number): void {
    const inTunnel = !!this.game.hyperspace?.isInTunnel();

    // Launch timers: one missile roughly every 95-130 s per human pilot
    for (let p = 0; p < 2; p++) {
      const ship = p === 0 ? this.game.activeShip : this.splitscreenMode !== 'off' ? this.p2Ship : null;
      if (!ship || ship.state !== 'flying' || !ship.occupied || this.winner) {
        // Grace period after a respawn
        this.hostileMissileCD[p] = Math.max(this.hostileMissileCD[p], 18);
        continue;
      }
      if (inTunnel || ship.towing) continue;
      this.hostileMissileCD[p] -= dt;
      if (this.hostileMissileCD[p] > 0) continue;
      const busy = ship.buzzDroidTimeLeft > 0 || ship.isRadarHidden || this.hostileMissiles.some((m) => m.target === ship);
      this.hostileMissileSearchT[p] += 1.5;
      if (!busy && this.tryLaunchHostileMissile(ship, this.hostileMissileSearchT[p] > 9)) {
        const eta2CloneWars = ship.isEta2Interceptor && this.era === 'clone_wars';
        this.hostileMissileCD[p] = eta2CloneWars
          ? 42 + Math.random() * 26
          : MISSILE_INTERVAL_MIN + Math.random() * MISSILE_INTERVAL_SPAN;
        this.hostileMissileSearchT[p] = 0;
      } else {
        this.hostileMissileCD[p] = 1.5;
      }
    }

    for (let i = this.hostileMissiles.length - 1; i >= 0; i--) {
      const m = this.hostileMissiles[i];
      const ship = m.target;
      const p2 = ship.isSecondaryPlayer;
      m.life -= dt;
      if (m.locked && (ship.state !== 'flying' || !ship.occupied || this.winner || inTunnel)) {
        m.locked = false;
        m.life = Math.min(m.life, 1.2);
      }

      const dist = m.pos.distanceTo(ship.pos);
      if (m.locked) {
        // Evasion: boosting or a hard break-turn while the warhead is close shakes the seeker; ECM and cloak blind it
        _wA.set(0, 0, 1).applyQuaternion(ship.q);
        const rate = dt > 1e-5 ? _wA.angleTo(m.lastFwd) / dt : 0;
        m.lastFwd.copy(_wA);
        m.turnRate = lerp(m.turnRate, rate, Math.min(1, dt * 9));
        let gain = -0.45;
        if (dist < 480) {
          const boostGain = ship.boosting ? 0.9 : 0;
          const turnGain = m.turnRate > 1.05 ? 1.0 : 0;
          if (boostGain + turnGain > 0) gain = boostGain + turnGain;
        }
        if (ship.isRadarHidden) gain = 4;
        m.evade = Math.max(0, m.evade + gain * dt);
        if (m.evade >= 1.15) {
          m.locked = false;
          m.life = Math.min(m.life, 1.5);
          this.game.hud?.notice('MISSILE EVADED', '#6cf0a8', 1.9, p2);
        } else {
          this.game.audio.missileLockAlert(clamp(1 - dist / 520, 0, 1));
          const want = ship.boosting ? Math.min(335, ship.speed + 26) : Math.max(205, ship.speed + 55);
          m.speed = lerp(m.speed, want, Math.min(1, dt * 2.6));
          const lead = Math.min(0.5, dist / Math.max(120, m.speed) * 0.5);
          _wB.copy(ship.pos).addScaledVector(_wA, ship.speed * lead).sub(m.pos).normalize();
          const ang = m.dir.angleTo(_wB);
          if (ang > 1e-4) m.dir.lerp(_wB, Math.min(1, (1.95 * dt) / ang)).normalize();
        }
      } else {
        // Seeker lost: corkscrew away and self-destruct
        _wA.set(Math.sin(this.elapsed * 11), Math.cos(this.elapsed * 9), Math.sin(this.elapsed * 7));
        m.dir.addScaledVector(_wA, dt * 2.2).normalize();
      }

      _wC.copy(m.pos);
      m.pos.addScaledVector(m.dir, m.speed * dt);
      m.group.position.copy(m.pos);
      m.group.lookAt(_wA.copy(m.pos).add(m.dir));
      m.group.rotateZ(this.elapsed * 6);

      m.smokeAcc += dt;
      const gap = this.game.isMobileGraphics ? 0.045 : 0.022;
      if (m.smokeAcc >= gap) {
        m.smokeAcc = 0;
        _wA.copy(m.pos).addScaledVector(m.dir, -2);
        if (m.kind === 'discord') {
          this.game.fx.smoke(_wA, null, 1, { color: 0x3cc8ff, life: 1.15, startSize: 1.3, endSize: 3.8, opacity: 0.85, spread: 0.35 });
          this.game.fx.burst(_wA, 0x8cf0ff, 2, 4, { life: 0.35, gravity: 0 });
        } else {
          this.game.fx.smoke(_wA, null, 1, { color: 0xd4d9de, life: 0.95, startSize: 1.0, endSize: 3.2, opacity: 0.6, spread: 0.35 });
          this.game.fx.burst(_wA, 0xffa850, 2, 4, { life: 0.25, gravity: 0 });
        }
      }

      if (m.locked) {
        const hitR = (CANON_SHIP_HIT_RADIUS[ship.variant] ?? 6.2) * 0.7 + 2.4;
        if (distPointSeg3(ship.pos, _wC, m.pos).d < hitR) {
          this.hitPlayerWithMissile(i);
          continue;
        }
      }
      const blocked =
        m.pos.y < this.floorAt(m.pos.x, m.pos.z) + 0.8 || this.sampleColliderPush(m.pos.x, m.pos.y, m.pos.z, 0.6, _avoidPush);
      if (blocked || m.life <= 0) {
        if (blocked && m.locked) this.game.hud?.notice('MISSILE EVADED', '#6cf0a8', 1.9, p2);
        this.explodeHostileMissile(i, 0.8);
      }
    }
  }

  private getAtAtMuzzleWorld(w: AtAtWalker, side: number, out: THREE.Vector3): THREE.Vector3 {
    if (w.gpuRig) {
      return w.gpuRig.getMuzzleWorld(side < 0 ? -1 : side > 0 ? 1 : 0, out);
    }
    if (w.headSkin) {
      const totalPitch = 0.98 + w.headPitch;
      const rx = side * 1.9;
      const ry = 11.1 - w.headSkin.pivotY;
      const rz = 25.8 - w.headSkin.pivotZ;
      const cp = Math.cos(totalPitch);
      const sp = Math.sin(totalPitch);
      const py = ry * cp - rz * sp;
      const pz = ry * sp + rz * cp;
      const cy = Math.cos(w.headYaw);
      const sy = Math.sin(w.headYaw);
      out.set(
        rx * cy + pz * sy,
        py + w.headSkin.pivotY,
        -rx * sy + pz * cy + w.headSkin.pivotZ,
      );
      w.headSkin.mesh.updateMatrixWorld(true);
      out.applyMatrix4(w.headSkin.mesh.matrixWorld);
      return out;
    }
    return out.set(w.pos.x + side * 2.6, w.pos.y + 39.2, w.pos.z - w.muzzleZOffset);
  }

  private pickAtAtTarget(w: AtAtWalker): AssaultObjective | null {
    const objs = this.mapObjectives.hoth ?? [];
    for (let p = 0; p < w.preferredObjIds.length; p++) {
      const wantId = w.preferredObjIds[p];
      for (let k = 0; k < objs.length; k++) {
        if (objs[k].id === wantId && objs[k].alive) return objs[k];
      }
    }
    // Fallback to any alive Alliance objective on Hoth
    for (let k = 0; k < objs.length; k++) {
      if (objs[k].faction === 'alliance' && objs[k].alive) return objs[k];
    }
    return null;
  }

  private updateHoth(dt: number): void {
    // 1. Animate 5 towering AT-AT Walkers striding North, swiveling heads onto Shield Generators & Ion Cannon, and bombarding them!
    for (let i = 0; i < this.hothWalkers.length; i++) {
      const w = this.hothWalkers[i];
      if (w.alive) {
        const stride = 1 - w.towK * 0.9;
        w.pos.z -= 2.6 * dt * stride;
        if (w.pos.z < -420) w.pos.z = w.homeZ + 220;
        w.pos.y = hothHeightAt(w.pos.x, w.pos.z);
        w.walkPhase += dt * 1.25 * stride;

        // Pick live Shield Generator or Planetary Ion Cannon target
        const targetObj = this.pickAtAtTarget(w);
        if (targetObj) {
          _v7.copy(targetObj.pos);
        } else {
          _v7.set(0, hothHeightAt(0, -810) + 18, -810);
        }

        // Compute horizontal yaw & downward pitch from AT-AT head to its assigned Echo Base target
        const headWorldY = w.pos.y + 38.0;
        const dx = _v7.x - w.pos.x;
        const dy = _v7.y - headWorldY;
        const dz = _v7.z - (w.pos.z - 18);
        const horizDist = Math.max(10, Math.hypot(dx, dz));
        const worldAimYaw = Math.atan2(dx, dz);
        // Delta yaw relative to walker's +Z forward (walker.rotation.y = Math.PI -> faces -Z)
        let relYaw = worldAimYaw - w.baseYaw;
        while (relYaw > Math.PI) relYaw -= Math.PI * 2;
        while (relYaw < -Math.PI) relYaw += Math.PI * 2;
        const wantHeadYaw = clamp(relYaw, -0.58, 0.58);
        // Positive pitchDown tilts AT-AT head nose DOWN toward low Shield Generators
        const wantHeadPitch = clamp(-Math.atan2(dy, horizDist), -0.18, 0.34);

        w.headYaw = lerp(w.headYaw, wantHeadYaw, Math.min(1, dt * 2.8));
        w.headPitch = lerp(w.headPitch, wantHeadPitch, Math.min(1, dt * 2.8));

        w.group.position.copy(w.pos);
        w.group.rotation.set(0, w.baseYaw, 0);
        if (w.gpuRig) {
          w.gpuRig.update({
            walkPhase: w.walkPhase,
            strideAmp: stride,
            headYaw: w.headYaw,
            headPitch: w.headPitch,
            towCinch: w.towK,
          });
        } else if (w.isFotg) {
          // Heavy mechanical stride rock, pitch & vertical cadence bob for the FotG AT-AT
          w.group.position.y += Math.abs(Math.sin(w.walkPhase * 2)) * 0.65;
          w.group.rotation.x = Math.sin(w.walkPhase * 2) * 0.022;
          w.group.rotation.z = Math.sin(w.walkPhase) * 0.026 + Math.sin(this.elapsed * 7.5) * 0.034 * w.towK;
          if (w.headSkin) {
            this.applyAtAtHeadPose(w.headSkin, w.headYaw, w.headPitch);
          }
        } else {
          w.group.position.y += Math.abs(Math.sin(w.walkPhase * 2)) * 0.55;
          if (w.headPivot) {
            w.headPivot.rotation.y = w.headYaw;
            w.headPivot.rotation.x = w.headPitch;
          }
          for (let l = 0; l < w.legs.length; l++) {
            const leg = w.legs[l];
            const s = Math.sin(w.walkPhase + leg.phase);
            leg.hip.rotation.x = s * 0.28;
            leg.knee.rotation.x = Math.max(0, -s) * 0.36;
          }
        }

        // Decay dual chin-cannon muzzle flash glow (aligned to live swiveling chin barrels!)
        if (w.chinFlashT > 0) {
          w.chinFlashT = Math.max(0, w.chinFlashT - dt);
          const flashOn = w.chinFlashT > 0;
          const flashScale = 6.5 + (w.chinFlashT / 0.16) * 6.5;
          w.group.updateMatrixWorld(true);
          for (let cf = 0; cf < w.chinFlashes.length; cf++) {
            w.chinFlashes[cf].visible = flashOn;
            w.chinFlashes[cf].scale.set(flashScale, flashScale, 1);
            if (flashOn && (w.gpuRig || w.headSkin)) {
              const side = cf === 0 ? -1 : 1;
              this.getAtAtMuzzleWorld(w, side, _v5);
              w.group.worldToLocal(_v5);
              w.chinFlashes[cf].position.copy(_v5);
            }
          }
        }

        // Keep objective target & collider synced with marching AT-AT body
        w.objRef.pos.set(w.pos.x, w.pos.y + 42, w.pos.z);

        // Fire bright red twin heavy chin laser cannons directly at Shield Generators & Ion Cannon!
        w.fireCD -= dt;
        if (w.fireCD <= 0) {
          w.fireCD = 1.65 + this.rnd() * 1.15;
          w.chinFlashT = 0.18;
          w.group.updateMatrixWorld(true);

          const aimX = _v7.x + (this.rnd() - 0.5) * 10;
          const aimY = _v7.y + (this.rnd() - 0.5) * 8;
          const aimZ = _v7.z + (this.rnd() - 0.5) * 10;

          for (const side of [-1, 1]) {
            this.getAtAtMuzzleWorld(w, side, _v1);
            _v2.set(aimX + side * 2.4, aimY, aimZ).sub(_v1);
            const dist = _v2.length();
            const spd = 385;
            _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
            // Fire blazing twin crimson AT-AT bolts straight into the Shield Generator / Ion Cannon!
            this.spawnVisualBolt(_v1, _v2, 'empire', true, 0, 0xff2820, dist / spd, 26, 3.4);
          }

          // Impact explosion burst, dark smoke & paced hull chip damage on the Shield Generator / Ion Cannon!
          _v5.set(aimX, aimY, aimZ);
          this.game.fx.flash(_v5, 0xff5a2c, 12, 0.24);
          this.game.fx.burst(_v5, 0xff7c30, 14, 15, { life: 0.45, gravity: 5, drag: 1.8 });
          this.game.fx.smoke(_v5, null, 2, { color: 0x22262c, life: 1.4, startSize: 3.5, endSize: 11, opacity: 0.55, spread: 4 });
          if (targetObj && targetObj.alive && targetObj.hp > targetObj.maxHp * 0.25) {
            targetObj.hp = Math.max(targetObj.maxHp * 0.25, targetObj.hp - 5);
          }

          this.getAtAtMuzzleWorld(w, 0, _v1);
          this.game.fx.flash(_v1, 0xff3c30, 7.0, 0.16);
          this.extAudio.atatLaser?.(_v1);
        }
      } else if (w.fallT > 0 && w.fallT < 1) {
        // Core explosion, kneeling leg collapse or nose-first topple
        this.animateWalkerFall(w, w.pos, w.baseYaw, dt);
      }
    }

    // 1b. Animate 4 flanking AT-ST Scout Walkers striding across Hoth & engaging low Rebel fighters / Echo Base
    if (this.era === 'gcw') {
      this.updateGroundAtStWalkers(this.hothAtSts, dt);
    }

    // 2. Echo Base v-150 Planetary Ion Cannon charge halo & giant skyward ion bolt
    if (this.hothIonBeam && this.hothIonBeamMat) {
      this.hothIonTimer -= dt;
      if (this.hothIonChargeHalo && this.hothIonChargeMat) {
        if (this.hothIonObj?.alive) {
          const charge = clamp(1 - this.hothIonTimer / 1.8, 0, 1);
          this.hothIonChargeMat.opacity = 0.24 + charge * 0.72;
          const s = 18 + charge * 26;
          this.hothIonChargeHalo.scale.set(s, s, 1);
          this.hothIonChargeHalo.visible = true;
        } else {
          this.hothIonChargeHalo.visible = false;
        }
      }
      if (this.hothIonObj?.alive && this.hothIonTimer <= 0) {
        this.hothIonTimer = 4.8 + this.rnd() * 2.2;
        this.hothIonBeam.visible = true;
        this.hothIonBeamMat.opacity = 0.96;
        if (this.hothIonBeamCore && this.hothIonBeamCoreMat) {
          this.hothIonBeamCore.visible = true;
          this.hothIonBeamCoreMat.opacity = 1.0;
        }
        _v1.set(-420, hothHeightAt(-420, -730) + 79, -716);
        this.game.fx.flash(_v1, 0x6ef2ff, 22, 0.5);
        this.game.fx.burst(_v1, 0x72f0ff, 30, 22, { life: 0.6, gravity: 0, drag: 1.5 });
      }
      if (this.hothIonBeam.visible) {
        this.hothIonBeamMat.opacity = Math.max(0, this.hothIonBeamMat.opacity - dt * 0.92);
        if (this.hothIonBeamCoreMat) {
          this.hothIonBeamCoreMat.opacity = Math.max(0, this.hothIonBeamCoreMat.opacity - dt * 1.15);
        }
        if (this.hothIonBeamMat.opacity <= 0.01) {
          this.hothIonBeam.visible = false;
          if (this.hothIonBeamCore) this.hothIonBeamCore.visible = false;
        }
      }
    }

    // 3. Velocity-Aligned Fine 3D Snowflakes whipping past the cockpit as you accelerate & boost
    if (this.hothSnowLines && this.hothSnowGeo && this.hothSnowOffsets) {
      const cam = this.game.camera.position;
      const ship = this.game.activeShip;
      if (ship && ship.state === 'flying') {
        _v1.copy(ship.forward).multiplyScalar(ship.speed);
      } else {
        _v1.set(0, 0, 0);
      }
      // Relative snow drift velocity: gentle blowing snow (5.5, -6.5, 2.5) minus player velocity
      const gustX = Math.sin(this.elapsed * 0.85) * 2.2;
      _v2.set(5.5 + gustX - _v1.x, -6.5 - _v1.y, 2.5 - _v1.z);
      const relSpd = _v2.length();
      // Dynamic streak length from tiny 0.14 m snow crystals at low speed up to 1.45 m fine wind streaks at boost
      const streakLen = lerp(0.14, 1.45, clamp((relSpd - 14) / 210, 0, 1));
      const invRel = relSpd > 1e-3 ? streakLen / relSpd : 0;
      const sx = _v2.x * invRel;
      const sy = _v2.y * invRel;
      const sz = _v2.z * invRel;

      const off = this.hothSnowOffsets;
      const posAttr = this.hothSnowGeo.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const totalCount = off.length / 3;
      const count = this.game.isMobileGraphics ? Math.min(totalCount, 160) : totalCount;
      this.hothSnowGeo.setDrawRange(0, count * 2);

      for (let i = 0; i < count; i++) {
        let rx = off[i * 3] + _v2.x * dt;
        let ry = off[i * 3 + 1] + _v2.y * dt;
        let rz = off[i * 3 + 2] + _v2.z * dt;

        // Wrap within 104 x 56 x 104 box centered on camera
        if (rx > 52) rx -= 104; else if (rx < -52) rx += 104;
        if (ry > 28) ry -= 56; else if (ry < -28) ry += 56;
        if (rz > 52) rz -= 104; else if (rz < -52) rz += 104;

        off[i * 3] = rx;
        off[i * 3 + 1] = ry;
        off[i * 3 + 2] = rz;

        const wx = cam.x + rx;
        const wy = cam.y + ry;
        const wz = cam.z + rz;
        const b = i * 6;
        arr[b] = wx;
        arr[b + 1] = wy;
        arr[b + 2] = wz;
        arr[b + 3] = wx - sx;
        arr[b + 4] = wy - sy;
        arr[b + 5] = wz - sz;
      }
      posAttr.needsUpdate = true;
    }
  }

  // ==========================================================================
  // MAP 3: SCARIF TROPICAL ISLANDS (Lagoon, Citadel Tower & Shield Gate)
  // ==========================================================================

  private buildScarifMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-scarif';
    this.mapGroups.scarif = g;
    this.group.add(g);

    const rnd = mulberry32(201616);

    // 1. Rogue One Humid Tropical Marine Sky Shader Dome (fades smoothly to stratospheric slate & deep orbital space across y = 720..2050 m)
    const scarifSunVec = new THREE.Vector3(0.54, 0.62, -0.57).normalize();
    const scarifSkyOpacity = { value: 1.0 };
    this.scarifSkyOpacityUniform = scarifSkyOpacity;
    const scarifSkyShader = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: {
        uSunDir: { value: scarifSunVec },
        uOpacity: scarifSkyOpacity,
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform float uOpacity;
        varying vec3 vDir;
        ${SA_GLSL_NOISE}
        void main() {
          vec3 d = normalize(vDir);
          float y = d.y;
          // Physical Linear HDR Rogue One Scarif humid tropical marine mist sky gradient
          vec3 zenith  = vec3(0.052, 0.142, 0.252);
          vec3 midSky  = vec3(0.188, 0.322, 0.406);
          vec3 horizon = vec3(0.455, 0.555, 0.548);
          vec3 seaMist = vec3(0.165, 0.312, 0.326);

          vec3 col = y < 0.0
            ? mix(horizon, seaMist, clamp(-y * 3.6, 0.0, 1.0))
            : mix(mix(zenith, midSky, smoothstep(0.04, 0.72, 1.0 - y)), horizon, pow(1.0 - clamp(y, 0.0, 1.0), 2.8));

          // Soft humid marine stratus & trade-wind cloud veil near the horizon
          if (y > 0.005) {
            vec2 uv = d.xz / (y + 0.14);
            float wispA = saFbm2(uv * 0.58 + vec2(1.9, -2.4));
            float wispB = saFbm2(uv * 1.25 - vec2(0.8, 1.3));
            float veil = smoothstep(0.42, 0.84, wispA * 0.68 + wispB * 0.32);
            col = mix(col, vec3(0.68, 0.74, 0.73), veil * smoothstep(0.005, 0.18, y) * (1.0 - smoothstep(0.22, 0.62, y)) * 0.42);
          }

          float mu = max(dot(d, uSunDir), 0.0);
          col += vec3(0.96, 0.92, 0.80) * (pow(mu, 10.0) * 0.22 + pow(mu, 120.0) * 0.95);
          gl_FragColor = vec4(col, uOpacity);
        }
      `,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(26000, 40, 26), scarifSkyShader);
    skyDome.renderOrder = -10;
    skyDome.frustumCulled = false;
    this.scarifSkyDome = skyDome;
    g.add(skyDome);

    // Camera-following Battlefront II multi-magnitude deep-space starfield above Scarif's stratosphere!
    const { points: scStars, opacityUniform: scStarOp } = createBattlefrontStarfield({
      count: this.game.input.isMobile ? 1600 : 3400,
      minRadius: 28500,
      maxRadius: 33000,
      rnd,
      initialOpacity: 0,
    });
    this.scarifSpaceStarsOpacityUniform = scStarOp;
    this.scarifSpaceStars = scStars;
    this.scarifSpaceStars.renderOrder = -11;
    g.add(this.scarifSpaceStars);

    // Dual-Altitude 3D Sculpted Marine Cumulus Cloud Strata (Lower Trade-Wind Cumulus at y = 480..740 m + High Stratospheric Banks at y = 1080..1360 m)
    const cloudGroup = new THREE.Group();
    const cloudMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uSunDir: { value: scarifSunVec } },
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        varying float vLocalBottom;
        ${SA_GLSL_NOISE}
        void main() {
          vec3 p = position;
          if (p.y < -0.18) {
            p.y = -0.18 + (p.y + 0.18) * 0.22;
          }
          vec4 baseWp = modelMatrix * vec4(p, 1.0);
          float lobeA = saFbm2(baseWp.xz * 0.018 + vec2(baseWp.y * 0.014));
          float lobeB = saNoise2(baseWp.xz * 0.052 - vec2(baseWp.y * 0.038));
          vec3 worldN = normalize(mat3(modelMatrix) * normal);
          float disp = ((lobeA - 0.45) * 26.0 + (lobeB - 0.5) * 11.0) * smoothstep(-0.22, 0.45, position.y);
          vec3 displacedW = baseWp.xyz + worldN * disp;
          vWorldPos = displacedW;
          vNormalW = worldN;
          vLocalBottom = smoothstep(-0.35, 0.35, position.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(displacedW, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        varying float vLocalBottom;
        ${SA_GLSL_NOISE}
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);

          float billowMacro = saFbm2(vWorldPos.xz * 0.013 + vec2(vWorldPos.y * 0.010));
          float billowMid   = saFbm2(vWorldPos.xz * 0.036 - vec2(vWorldPos.y * 0.026));
          float fineWisp    = saNoise2(vWorldPos.xz * 0.095 + vec2(vWorldPos.y * 0.065));

          vec3 N_cld = normalize(N + vec3((billowMid - 0.5) * 0.85, (billowMacro - 0.45) * 0.65, (fineWisp - 0.5) * 0.85));
          float sunLit = clamp(dot(N_cld, L) * 0.5 + 0.5, 0.0, 1.0);
          float topMask = clamp(vLocalBottom * 0.72 + smoothstep(460.0, 1340.0, vWorldPos.y) * 0.28, 0.0, 1.0);

          // Rogue One humid marine cumulus tones: celadon-slate shadow bases -> soft warm-ivory sunlit tops
          vec3 shadowBase = vec3(0.30, 0.38, 0.40);
          vec3 midCloud   = vec3(0.53, 0.61, 0.62);
          vec3 sunlitTop  = vec3(0.92, 0.93, 0.89);
          float lit = clamp(topMask * 0.44 + sunLit * 0.50 + (billowMacro - 0.5) * 0.28, 0.0, 1.0);
          vec3 col = mix(shadowBase, midCloud, smoothstep(0.06, 0.50, lit));
          col = mix(col, sunlitTop, smoothstep(0.38, 0.90, lit));

          float edgeFres = 1.0 - abs(dot(N, V));
          float fwdScatter = pow(max(dot(-V, L), 0.0), 5.0) * edgeFres;
          col += vec3(0.80, 0.76, 0.64) * fwdScatter * 0.42;

          float coreFacing = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 1.35);
          float vaporNoise = billowMacro * 0.52 + billowMid * 0.32 + fineWisp * 0.16;
          float silhouette = coreFacing * 0.62 + (vaporNoise - 0.34) * 0.92;

          float camDist = length(cameraPosition - vWorldPos);
          float nearSoft = smoothstep(10.0, 82.0, camDist);
          float mistBlend = smoothstep(1100.0, 3400.0, camDist) * (1.0 - smoothstep(900.0, 1800.0, cameraPosition.y));
          col = mix(col, vec3(0.455, 0.555, 0.548), mistBlend * 0.65);

          float orbitDim = mix(0.84, 0.52, smoothstep(1450.0, 2450.0, cameraPosition.y));
          float alpha = smoothstep(0.24, 0.68, silhouette) * orbitDim * nearSoft;
          if (alpha < 0.012) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const puffSegW = this.game.input.isMobile ? 14 : 24;
    const puffSegH = this.game.input.isMobile ? 10 : 18;
    const puffGeo = new THREE.SphereGeometry(1, puffSegW, puffSegH);
    for (let i = 0; i < 26; i++) {
      const cg = new THREE.Group();
      const ang = (i / 26) * Math.PI * 2 + rnd() * 0.24;
      const dist = 460 + rnd() * 2180;
      cg.position.set(Math.cos(ang) * dist, 510 + rnd() * 250, Math.sin(ang) * dist);
      for (let k = 0; k < 9; k++) {
        const p = new THREE.Mesh(puffGeo, cloudMat);
        const theta = (k / 9) * Math.PI * 2 + rnd() * 0.55;
        const rad = k === 0 ? 0 : (26 + rnd() * 52);
        p.position.set(Math.cos(theta) * rad * 1.45, k === 0 ? 16 : (k < 4 ? 8 + rnd() * 14 : -4 + rnd() * 10), Math.sin(theta) * rad);
        p.scale.set(44 + rnd() * 48, 16 + rnd() * 22, 36 + rnd() * 42);
        cg.add(p);
      }
      cloudGroup.add(cg);
    }
    for (let i = 0; i < 20; i++) {
      const cg = new THREE.Group();
      const ang = (i / 20) * Math.PI * 2 + 0.15 + rnd() * 0.28;
      const dist = 340 + rnd() * 2850;
      cg.position.set(Math.cos(ang) * dist, 1080 + rnd() * 290, Math.sin(ang) * dist);
      for (let k = 0; k < 7; k++) {
        const p = new THREE.Mesh(puffGeo, cloudMat);
        const theta = (k / 7) * Math.PI * 2 + rnd() * 0.5;
        const rad = k === 0 ? 0 : (42 + rnd() * 74);
        p.position.set(Math.cos(theta) * rad * 1.5, (rnd() - 0.5) * 16, Math.sin(theta) * rad);
        p.scale.set(68 + rnd() * 72, 13 + rnd() * 16, 52 + rnd() * 58);
        cg.add(p);
      }
      cloudGroup.add(cg);
    }
    mergeStaticGroupByMaterial(cloudGroup);
    this.scarifClouds = cloudGroup;
    g.add(cloudGroup);

    // 2. Curved 27 km x 27 km Rogue One Coral Sandflat Lagoon & Deep Slate-Teal Tidal Channel Shader
    const scarifUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.54, 0.62, -0.57).normalize() },
      uCameraPos: { value: new THREE.Vector3() },
      uRibbons: {
        value: SCARIF_RIBBONS.map((r) => new THREE.Vector4(r[0], r[1], r[2], r[3])),
      },
      uRibbonW: {
        value: SCARIF_RIBBONS.map((r) => r[4]),
      },
    };
    this.scarifOceanUniforms = {
      uTime: scarifUniforms.uTime,
      uSunDir: scarifUniforms.uSunDir,
      uCameraPos: scarifUniforms.uCameraPos,
    };

    const lagoonMat = new THREE.ShaderMaterial({
      uniforms: scarifUniforms,
      vertexShader: `
        uniform float uTime;
        uniform vec3 uCameraPos;
        varying vec3 vWorldPos;
        varying float vDist;
        void main() {
          vec3 p = position;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          float horizR = length(wp.xz);
          float swell = sin(wp.x * 0.022 + uTime * 1.05) * 0.18
                      + cos(wp.z * 0.027 - uTime * 0.88) * 0.14
                      + sin((wp.x + wp.z) * 0.016 + uTime * 0.68) * 0.10;
          float curveAmt = smoothstep(520.0, 2000.0, uCameraPos.y);
          float curveExcess = max(0.0, horizR - 2650.0);
          float planetDrop = -(curveExcess * curveExcess) / 30000.0 * curveAmt;
          float swellFade = (1.0 - smoothstep(1800.0, 4200.0, horizR)) * (1.0 - smoothstep(520.0, 1650.0, uCameraPos.y));
          // Slight orbital downward shoreline offset eliminates Z-fighting against atollGeo from space
          float shoreZBias = -0.18 * curveAmt;
          wp.y += swell * swellFade + planetDrop + shoreZBias;
          vWorldPos = wp.xyz;
          vDist = length(wp.xyz - uCameraPos);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uCameraPos;
        uniform vec4 uRibbons[28];
        uniform float uRibbonW[28];
        varying vec3 vWorldPos;
        varying float vDist;

        float hash2(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
            mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float fbmWater(vec2 p, float t) {
          mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
          float v = 0.0;
          float a = 0.52;
          p += vec2(t * 0.24, -t * 0.17);
          for (int i = 0; i < 4; i++) {
            v += a * vnoise(p);
            p = rot * p * 2.07 + vec2(t * 0.12, t * 0.09);
            a *= 0.48;
          }
          return v;
        }
        vec3 oceanNormal(vec2 xz, float t) {
          // Fade wave normal strictly to 0 at orbital altitude & far distance (eliminates stuck 18% orbital sparkle!)
          float altFade = 1.0 - smoothstep(520.0, 1850.0, uCameraPos.y);
          float distFade = (1.0 - smoothstep(360.0, 2200.0, vDist)) * altFade;
          if (distFade <= 0.002) return vec3(0.0, 1.0, 0.0);
          float e = 1.4;
          float h0 = fbmWater(xz * 0.044, t);
          float hx = fbmWater((xz + vec2(e, 0.0)) * 0.044, t);
          float hz = fbmWater((xz + vec2(0.0, e)) * 0.044, t);
          float s = 0.34 * distFade;
          return normalize(vec3((h0 - hx) * s, 1.0, (h0 - hz) * s));
        }

        void main() {
          vec2 xz = vWorldPos.xz;
          float rad = length(xz);
          vec3 N = oceanNormal(xz, uTime);
          if (rad > 2650.0) {
            float curveAmtN = smoothstep(520.0, 2000.0, uCameraPos.y);
            float slope = 2.0 * (rad - 2650.0) / 30000.0 * curveAmtN;
            vec2 rDir = xz / max(1.0, rad);
            N = normalize(vec3(N.x + rDir.x * slope, N.y, N.z + rDir.y * slope));
          }
          vec3 V = normalize(uCameraPos - vWorldPos);
          vec3 L = normalize(uSunDir);

          // Exact distance to the Citadel hub & all 24 winding ribbon peninsulas
          float wA = vnoise(xz * 0.0062 + vec2(3.7, -2.1)) - 0.5;
          float wB = vnoise(xz * 0.0062 - vec2(2.9, 4.4)) - 0.5;
          vec2 wxz = xz + vec2(wA, wB) * 56.0 * smoothstep(140.0, 280.0, length(xz - vec2(0.0, -240.0)));

          float minNormDist = length(xz - vec2(0.0, -240.0)) / 162.0;
          for (int i = 0; i < 28; i++) {
            vec2 a = uRibbons[i].xy;
            vec2 b = uRibbons[i].zw;
            vec2 ab = b - a;
            float lSq = max(1.0, dot(ab, ab));
            float tP = clamp(dot(wxz - a, ab) / lSq, 0.0, 1.0);
            float d = length(wxz - (a + ab * tP));
            float nd = d / max(12.0, uRibbonW[i] * 1.15);
            if (nd < minNormDist) minNormDist = nd;
          }

          float waveDetailFade = (1.0 - smoothstep(420.0, 1850.0, vDist)) * (1.0 - smoothstep(650.0, 1900.0, uCameraPos.y));
          float noiseBreak = mix(0.5, fbmWater(xz * 0.055, uTime * 0.65), waveDetailFade);
          float ring = sin(minNormDist * 11.5 - uTime * 2.1 + noiseBreak * 3.0) * 0.5 + 0.5;
          float shoreWave = (1.0 - smoothstep(0.84, 1.26, minNormDist)) * smoothstep(0.48, 0.92, ring) * (0.25 + 0.75 * waveDetailFade);

          // Vast Rogue One shallow celadon-turquoise coral sandflats crisscrossed by deep slate-teal tidal channels!
          float nearRibbon = 1.0 - smoothstep(0.78, 2.75, minNormDist);
          float reefWarp = vnoise(xz * 0.0018 + vec2(1.4, -2.6));
          float reefShelf = fbmWater(xz * 0.0028 + vec2(reefWarp * 1.35, -reefWarp * 1.15), 0.0);
          float innerLagoonMask = 1.0 - smoothstep(1750.0, 2550.0, rad);
          float sandflatShelf = smoothstep(0.41, 0.58, reefShelf + nearRibbon * 0.36) * innerLagoonMask;
          float paleSandbar   = smoothstep(0.56, 0.72, reefShelf + nearRibbon * 0.42) * innerLagoonMask;

          float shallow = clamp(max(nearRibbon * 0.94, sandflatShelf), 0.0, 1.0);
          float midReef = clamp(max(1.0 - smoothstep(1.5, 4.1, minNormDist), smoothstep(0.30, 0.48, reefShelf + nearRibbon * 0.24) * innerLagoonMask), 0.0, 1.0);

          // Procedural Outer Planetary Coral Archipelago (rad = 1,950..11,800 m)
          float outerMask = smoothstep(1950.0, 2850.0, rad) * (1.0 - smoothstep(10500.0, 12600.0, rad));
          float outerIsl = 0.0;
          if (outerMask > 0.01) {
            float archWarp = fbmWater(xz * 0.00065, 0.0);
            float arch = fbmWater(xz * 0.00125 + vec2(archWarp * 1.5, -archWarp * 1.2), 0.0);
            float outerReef = smoothstep(0.48, 0.62, arch) * outerMask;
            shallow = max(shallow, outerReef * 0.90);
            midReef = max(midReef, smoothstep(0.40, 0.54, arch) * outerMask);
            outerIsl = smoothstep(0.60, 0.66, arch) * outerMask;
          }

          // Authentic Rogue One Scarif water palette: deep pewter-navy -> dark slate-teal channels -> milky celadon-jade sandflats
          vec3 colDeep    = vec3(0.010, 0.038, 0.068);
          vec3 colChannel = vec3(0.020, 0.086, 0.122);
          vec3 colAqua    = vec3(0.142, 0.432, 0.402);
          vec3 colSandbar = vec3(0.305, 0.548, 0.496);

          vec3 waterCol = mix(colDeep, colChannel, midReef);
          waterCol = mix(waterCol, colAqua, shallow * 0.95);
          waterCol = mix(waterCol, colSandbar, paleSandbar * 0.68);

          float coralFade = (1.0 - smoothstep(480.0, 2100.0, vDist)) * (1.0 - smoothstep(650.0, 1950.0, uCameraPos.y));
          float coralPatch = vnoise(xz * 0.045) * mix(0.5, vnoise(xz * 0.14 + vec2(3.1, -1.7)), coralFade);
          waterCol = mix(waterCol, vec3(0.024, 0.115, 0.128), shallow * smoothstep(0.18, 0.50, coralPatch) * 0.48 * (0.3 + 0.7 * coralFade));

          vec2 cWarp = vec2(vnoise(xz * 0.09 + vec2(uTime * 0.35, -uTime * 0.28)), vnoise(xz * 0.09 + vec2(-uTime * 0.31, uTime * 0.34))) * 2.2;
          float cRidge1 = 1.0 - abs(vnoise(xz * 0.26 + cWarp + vec2(uTime * 0.42, 0.0)) * 2.0 - 1.0);
          float cRidge2 = 1.0 - abs(vnoise((mat2(0.8, -0.6, 0.6, 0.8) * xz) * 0.34 - cWarp + vec2(0.0, -uTime * 0.38)) * 2.0 - 1.0);
          float causticNet = pow(clamp(cRidge1 * cRidge2, 0.0, 1.0), 2.4);
          float causticDistFade = 1.0 - smoothstep(220.0, 980.0, vDist);
          waterCol += vec3(0.055, 0.16, 0.15) * shallow * (1.0 - outerMask) * causticNet * causticDistFade * 0.72;

          if (outerIsl > 0.01) {
            vec3 sandCol = vec3(0.82, 0.80, 0.71);
            vec3 jungCol = vec3(0.042, 0.105, 0.048);
            float innerJungle = smoothstep(0.64, 0.86, outerIsl / max(0.01, outerMask));
            vec3 cayCol = mix(sandCol, jungCol, innerJungle);
            waterCol = mix(waterCol, cayCol, outerIsl);
          }

          float ndl = max(dot(N, L), 0.0);
          waterCol *= (0.62 + 0.44 * ndl);

          float foamMask = clamp(shoreWave * 0.68 + (1.0 - smoothstep(0.76, 0.96, minNormDist)) * 0.58, 0.0, 1.0);
          waterCol = mix(waterCol, vec3(0.78, 0.85, 0.84), foamMask * 0.76);

          float ndv = max(dot(N, V), 0.0);
          float fresnel = (0.02 + 0.98 * pow(1.0 - ndv, 4.8)) * (1.0 - outerIsl * 0.88);
          vec3 skyZenith  = vec3(0.06, 0.16, 0.26);
          vec3 skyHorizon = vec3(0.40, 0.51, 0.51);
          vec3 skyRefl = mix(skyZenith, skyHorizon, pow(1.0 - ndv, 1.7));
          vec3 col = mix(waterCol, skyRefl, clamp(fresnel * 0.52, 0.0, 0.56));

          vec3 H = normalize(L + V);
          float ndh = max(dot(N, H), 0.0);
          // Widen specular lobe by fwidth(N) and orbital altitude so sun glint never sparkles/aliases from space
          float specAA = clamp(length(fwidth(N)) * 20.0 + smoothstep(480.0, 1850.0, uCameraPos.y) * 0.92, 0.0, 1.0);
          float sparkPow = mix(220.0, 24.0, specAA);
          float sparkle = pow(ndh, sparkPow) * mix(1.10, 0.0, specAA);
          float sheen = pow(ndh, mix(32.0, 14.0, specAA)) * mix(0.14, 0.10, specAA);
          col += vec3(0.98, 0.93, 0.82) * (sparkle + sheen) * (1.0 - foamMask * 0.65) * (1.0 - outerIsl);

          float orbitFade = smoothstep(720.0, 2050.0, uCameraPos.y);
          if (orbitFade > 0.03) {
            vec2 orbUv = xz * 0.00042 + vec2(uTime * 0.0014, -uTime * 0.0010);
            float warpO = fbmWater(orbUv * 1.7, 0.0);
            float orbCld = fbmWater(orbUv * 3.6 + vec2(warpO * 1.3, -warpO * 0.95), 0.0);
            float orbShd = fbmWater((orbUv - vec2(0.018, 0.014)) * 3.6 + vec2(warpO * 1.3, -warpO * 0.95), 0.0);
            float outerRing = smoothstep(1350.0, 3400.0, rad);
            float cldM = smoothstep(0.46, 0.76, orbCld) * outerRing * orbitFade;
            float shdM = smoothstep(0.45, 0.74, orbShd) * outerRing * orbitFade;
            col *= mix(1.0, 0.34, shdM * (1.0 - cldM));
            vec3 orbCldCol = mix(vec3(0.28, 0.40, 0.48), vec3(0.92, 0.95, 0.96), smoothstep(0.48, 0.84, orbCld));
            col = mix(col, orbCldCol, cldM * 0.90);
          }

          // Humid tropical marine mist perspective matching scarifSkyShader horizon vec3(0.455, 0.555, 0.548)
          float fogFactor = smoothstep(mix(420.0, 5400.0, orbitFade), mix(3250.0, 14800.0, orbitFade), vDist);
          vec3 fogCol = mix(vec3(0.455, 0.555, 0.548), vec3(0.04, 0.19, 0.46), orbitFade);
          col = mix(col, fogCol, fogFactor * (1.0 - orbitFade * 0.45));

          float limbInner = smoothstep(8400.0, 12100.0, rad);
          float limbOuter = 1.0 - smoothstep(12350.0, 13480.0, rad);
          vec3 limbRayleigh = mix(vec3(0.06, 0.32, 0.86), vec3(0.38, 0.82, 0.96), smoothstep(10200.0, 12900.0, rad));
          col = mix(col, limbRayleigh, limbInner * orbitFade * 0.82);
          col += limbRayleigh * limbInner * limbOuter * orbitFade * 1.15;
          col = mix(col, vec3(0.455, 0.555, 0.548), smoothstep(2600.0, 8200.0, rad) * (1.0 - orbitFade));
          float edgeAlpha = 1.0 - smoothstep(12200.0, 13480.0, rad);

          gl_FragColor = vec4(col, edgeAlpha);
        }
      `,
      transparent: true,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 2,
      fog: false,
    });
    const oceanSegs = this.game.input.isMobile ? 96 : 144;
    const oceanGeo = new THREE.PlaneGeometry(27000, 27000, oceanSegs, oceanSegs).rotateX(-Math.PI / 2);
    // Radially concentrate vertices so the inner 3,600 m island theater retains dense wave-swell geometry while outer vertices form a clean circular 13.5 km planetary cap!
    const op = oceanGeo.attributes.position;
    for (let i = 0; i < op.count; i++) {
      const vx = op.getX(i);
      const vz = op.getZ(i);
      const cheb = Math.max(Math.abs(vx), Math.abs(vz)) / 13500;
      if (cheb > 1e-5) {
        const dirLen = Math.hypot(vx, vz) || 1;
        const targetR = 13500 * cheb * (0.24 + 0.76 * Math.pow(cheb, 1.35));
        op.setX(i, (vx / dirLen) * targetR);
        op.setZ(i, (vz / dirLen) * targetR);
      }
    }
    const lagoon = new THREE.Mesh(oceanGeo, lagoonMat);
    lagoon.position.y = 0;
    lagoon.frustumCulled = false;
    g.add(lagoon);

    // 3. Winding Sinuous Ribbon Archipelago across 3.8 km (Pale Ivory Coral Sand Beaches & Dark Olive Rainforest Spits)
    const scarifSegs = this.game.input.isMobile ? 120 : 236;
    const atollGeo = new THREE.PlaneGeometry(3800, 3800, scarifSegs, scarifSegs);
    atollGeo.rotateX(-Math.PI / 2);
    const ap = atollGeo.attributes.position;
    for (let i = 0; i < ap.count; i++) {
      ap.setY(i, scarifHeightAt(ap.getX(i), ap.getZ(i)));
    }
    atollGeo.computeVertexNormals();
    const atollMat = enhanceScarifTerrainMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.80,
        metalness: 0.02,
        envMapIntensity: 0.88,
      }),
    );
    const atollMesh = new THREE.Mesh(atollGeo, atollMat);
    atollMesh.receiveShadow = true;
    g.add(atollMesh);

    // 4. Dense Dark-Olive Coconut Palms & Rainforest Canopy along Every Winding Ribbon Island
    //    (Strictly clear of the Citadel Fortress, 4 Elevated Transit Causeways, and 4 Rectangular Cargo Landing Pads)
    const isClearOfImperialStructures = (px: number, pz: number): boolean => {
      if (Math.hypot(px, pz + 240) < 205) return false;
      if (Math.hypot(px + 484, pz + 298) < 48) return false;
      for (let p = 0; p < SCARIF_CARGO_PADS.length; p++) {
        const pad = SCARIF_CARGO_PADS[p];
        if (Math.abs(px - pad.px) < pad.pw * 0.64 && Math.abs(pz - pad.pz) < pad.pd * 0.64) return false;
        const dx = pad.cx1 - pad.cx0;
        const dz = pad.cz1 - pad.cz0;
        const lSq = Math.max(1, dx * dx + dz * dz);
        const t = clamp(((px - pad.cx0) * dx + (pz - pad.cz0) * dz) / lSq, 0, 1);
        const distC = Math.hypot(px - (pad.cx0 + dx * t), pz - (pad.cz0 + dz * t));
        if (distC < 22) return false;
      }
      return true;
    };

    const castScarif = !this.game.input.isMobile;
    const palmSpots: { x: number; y: number; z: number; scale: number; yaw: number; tilt: number }[] = [];
    const bushSpots: { x: number; y: number; z: number; sx: number; sy: number; sz: number; yaw: number }[] = [];
    const palmsPerRibbon = this.game.input.isMobile ? 22 : 38;
    for (let i = 0; i < SCARIF_RIBBONS.length; i++) {
      const r = SCARIF_RIBBONS[i];
      for (let k = 0; k < palmsPerRibbon; k++) {
        const u = rnd();
        const perp = (rnd() - 0.5) * 2 * r[4] * 1.15;
        const alongX = r[2] - r[0];
        const alongZ = r[3] - r[1];
        const segLen = Math.hypot(alongX, alongZ) || 1;
        const nx = -alongZ / segLen;
        const nz = alongX / segLen;
        const px = r[0] + alongX * u + nx * perp + (rnd() - 0.5) * 18;
        const pz = r[1] + alongZ * u + nz * perp + (rnd() - 0.5) * 18;
        if (!isClearOfImperialStructures(px, pz)) continue;
        const py = scarifHeightAt(px, pz);
        if (py > 1.85) {
          palmSpots.push({
            x: px,
            y: py - 0.25,
            z: pz,
            scale: 0.88 + rnd() * 0.72,
            yaw: rnd() * Math.PI * 2,
            tilt: 0.05 + rnd() * 0.14,
          });
        }
        if (py > 2.65 && k % 2 === 0) {
          const bx = px + (rnd() - 0.5) * 10;
          const bz = pz + (rnd() - 0.5) * 10;
          if (isClearOfImperialStructures(bx, bz)) {
            bushSpots.push({
              x: bx,
              y: scarifHeightAt(bx, bz) + 1.0,
              z: bz,
              sx: 6.5 + rnd() * 7.8,
              sy: 3.4 + rnd() * 3.8,
              sz: 6.5 + rnd() * 7.8,
              yaw: rnd() * Math.PI * 2,
            });
          }
        }
      }
    }
    const { trunkGeo, crownGeo } = buildRealisticPalmGeometries();
    const palmBarkMat = pbrMat(0x64513e, 0.90, 0.02);
    const palmFrondMat = pbrMat(0x1b3b1d, 0.68, 0.03, { side: THREE.DoubleSide });
    const trunkInst = new THREE.InstancedMesh(trunkGeo, palmBarkMat, palmSpots.length);
    const crownInst = new THREE.InstancedMesh(crownGeo, palmFrondMat, palmSpots.length);
    trunkInst.castShadow = castScarif;
    trunkInst.receiveShadow = true;
    crownInst.castShadow = castScarif;
    crownInst.receiveShadow = true;
    for (let i = 0; i < palmSpots.length; i++) {
      const p = palmSpots[i];
      _q1.setFromEuler(new THREE.Euler(p.tilt, p.yaw, 0));
      _v1.setScalar(p.scale);
      _m4.compose(_v2.set(p.x, p.y, p.z), _q1, _v1);
      trunkInst.setMatrixAt(i, _m4);
      crownInst.setMatrixAt(i, _m4);
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    g.add(trunkInst, crownInst);

    if (bushSpots.length > 0) {
      const bushGeo = new THREE.IcosahedronGeometry(1, 2);
      const bp = bushGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < bp.count; i++) {
        const x = bp.getX(i);
        const y = bp.getY(i);
        const z = bp.getZ(i);
        const lobe = 0.78 + 0.24 * Math.sin(x * 4.3 + z * 3.7) + 0.16 * Math.cos(y * 5.1 - x * 3.2);
        bp.setXYZ(i, x * lobe, Math.max(-0.25, y * lobe * 0.72), z * lobe);
      }
      bushGeo.computeVertexNormals();
      const bushMat = pbrMat(0x142c16, 0.88, 0.02);
      const bushInst = new THREE.InstancedMesh(bushGeo, bushMat, bushSpots.length);
      bushInst.castShadow = castScarif;
      bushInst.receiveShadow = true;
      for (let i = 0; i < bushSpots.length; i++) {
        const b = bushSpots[i];
        _q1.setFromAxisAngle(_upAxis, b.yaw);
        _v1.set(b.sx * 0.82, b.sy * 0.66, b.sz * 0.82);
        _m4.compose(_v2.set(b.x, b.y - 0.6, b.z), _q1, _v1);
        bushInst.setMatrixAt(i, _m4);
      }
      bushInst.instanceMatrix.needsUpdate = true;
      g.add(bushInst);
    }

    // 5. Authentic Rogue One Asymmetric Brutalist Imperial Citadel Monolith ((0, citY, -240), ~404 m tall!)
    //    + 8-Pronged Radial Fortress Bastions + 4 Elevated Lagoon Transit Causeways + Rectangular Tan Cargo Landing Pads (SW-0608)
    const citZ = -240;
    const citY = 5.4;
    const citGroup = new THREE.Group();
    citGroup.position.set(0, citY, citZ);

    const hullNorm = getImperialHullNormalTexture();
    const citSlateMain = enhanceDeathStarHullMaterial(
      pbrMat(0x5c6266, 0.62, 0.34, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.45, 0.45) }),
      'scarif-citadel-main',
      false,
    );
    const citSlateDark = enhanceDeathStarHullMaterial(
      pbrMat(0x42484c, 0.68, 0.38, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.50, 0.50) }),
      'scarif-citadel-dark',
      false,
    );
    const citSlateLight = enhanceDeathStarHullMaterial(
      pbrMat(0x6e7478, 0.56, 0.30, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.40, 0.40) }),
      'scarif-citadel-light',
      false,
    );
    const citMid = pbrMat(0x96a3b2, 0.38, 0.54, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.55, 0.55) });
    const citDark = pbrMat(0x28313d, 0.32, 0.72, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.45, 0.45) });
    const tacCyan = pbrMat(0x62f2ff, 0.16, 0.1, { emissive: 0x4ae8ff, emissiveIntensity: 2.2 });
    const citRecess = pbrMat(0x1a1f23, 0.84, 0.22);
    const citFloodWarm = new THREE.MeshBasicMaterial({ color: 0xfff2d4 });
    const citPadTan = pbrMat(0xc8c0a8, 0.86, 0.05);
    const citPadService = pbrMat(0x474c4e, 0.80, 0.14);
    const citCargoOrange = pbrMat(0xd86b24, 0.50, 0.24);

    // Helper to extrude a 2D X-Y architectural profile centered along Z
    const extrudeCenteredZ = (pts: readonly [number, number][], depth: number, bevel = 0.7): THREE.ExtrudeGeometry => {
      const sh = new THREE.Shape();
      sh.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
      sh.closePath();
      const geo = new THREE.ExtrudeGeometry(sh, {
        depth,
        bevelEnabled: bevel > 0,
        bevelThickness: bevel,
        bevelSize: bevel * 0.8,
        bevelSegments: 1,
      });
      geo.translate(0, 0, -depth * 0.5);
      return geo;
    };

    // A. Circular Armored Rotunda Podium & 3 Warm-White Floodlit Dock Portals at Front-Right Base
    const rotundaSub = new THREE.Mesh(new THREE.CylinderGeometry(70, 78, 10, 32), citSlateDark);
    rotundaSub.position.y = -3;
    const rotundaMain = new THREE.Mesh(new THREE.CylinderGeometry(54, 66, 18, 32), citSlateLight);
    rotundaMain.position.y = 9;
    const rotundaCrown = new THREE.Mesh(new THREE.CylinderGeometry(48, 54, 4.2, 32), citSlateMain);
    rotundaCrown.position.y = 19.6;
    citGroup.add(rotundaSub, rotundaMain, rotundaCrown);

    for (let b = 0; b < 3; b++) {
      const bx = 13 + b * 8.5;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(6.8, 14.5, 8.5), citRecess);
      frame.position.set(bx, 6.8, 57.5 - b * 2.2);
      const glow = new THREE.Mesh(new THREE.BoxGeometry(4.4, 12.2, 2.2), citFloodWarm);
      glow.position.set(bx, 6.8, 60.4 - b * 2.2);
      citGroup.add(frame, glow);
    }

    // B. Front Elevated Cantilevered Shuttle Hangar Bay & Sloped Truss Spine (+Z face)
    const rampSpine = new THREE.Mesh(new THREE.BoxGeometry(18, 9, 34), citSlateDark);
    rampSpine.position.set(0, 29, 34);
    rampSpine.rotation.x = 0.54;
    const rampRailL = new THREE.Mesh(new THREE.BoxGeometry(2.4, 11.5, 35), citSlateLight);
    rampRailL.position.set(-9.5, 30.2, 34);
    rampRailL.rotation.x = 0.54;
    const rampRailR = rampRailL.clone();
    rampRailR.position.x = 9.5;

    const shuttleBayHull = new THREE.Mesh(new THREE.BoxGeometry(30, 16, 28), citSlateMain);
    shuttleBayHull.position.set(0, 46, 24);
    const shuttleBayVoid = new THREE.Mesh(new THREE.BoxGeometry(22, 10.5, 16), citRecess);
    shuttleBayVoid.position.set(0, 45.6, 31.2);
    const shuttleBayLight = new THREE.Mesh(new THREE.BoxGeometry(15, 0.9, 8), citFloodWarm);
    shuttleBayLight.position.set(0, 50.1, 28);
    const shuttleBayVisor = new THREE.Mesh(new THREE.BoxGeometry(32.5, 2.8, 31), citSlateLight);
    shuttleBayVisor.position.set(0, 54.6, 25.2);
    citGroup.add(rampSpine, rampRailL, rampRailR, shuttleBayHull, shuttleBayVoid, shuttleBayLight, shuttleBayVisor);

    // C. Sheer Grooved Rectangular/Trapezoidal Data-Vault Monolith Core + Asymmetric Stepped Upper Blade
    const lowerCoreGeo = extrudeCenteredZ(
      [
        [-20.5, 18],
        [20.5, 18],
        [16.8, 206],
        [-16.8, 206],
      ],
      30,
      0.8,
    );
    const lowerCore = new THREE.Mesh(lowerCoreGeo, citSlateMain);

    const upperBladeGeo = extrudeCenteredZ(
      [
        [-16.8, 198],
        [16.8, 198],
        [14.6, 280],
        [4.4, 288],
        [3.4, 322],
        [-3.6, 348],
        [-4.8, 366],
        [-9.8, 366],
        [-12.0, 338],
        [-15.0, 276],
      ],
      22,
      0.7,
    );
    const upperBlade = new THREE.Mesh(upperBladeGeo, citSlateMain);

    const upperInnerGeo = extrudeCenteredZ(
      [
        [-10.8, 200],
        [5.0, 200],
        [3.8, 316],
        [-3.2, 346],
        [-8.8, 346],
      ],
      25.5,
      0.5,
    );
    const upperInner = new THREE.Mesh(upperInnerGeo, citSlateLight);

    const diagCrest = new THREE.Mesh(new THREE.BoxGeometry(4.2, 54, 24.5), citSlateDark);
    diagCrest.position.set(-4.2, 265, 0);
    diagCrest.rotation.z = -0.36;

    for (const gx of [-7.5, 0, 7.5]) {
      const flute = new THREE.Mesh(new THREE.BoxGeometry(2.8, 248, 32.2), citSlateDark);
      flute.position.set(gx, 144, 0);
      citGroup.add(flute);
    }
    citGroup.add(lowerCore, upperBlade, upperInner, diagCrest);

    // D. Massive Right (+X) Sweeping 53-Deg Triangular Dorsal Sail-Wing Buttress + Cantilevered Wing-Spar + Tip Mast
    const eastSailGeo = extrudeCenteredZ(
      [
        [15, 16],
        [112, 16],
        [112, 33.5],
        [144, 39.5],
        [144, 42.6],
        [110, 43.8],
        [17.5, 204],
        [15, 204],
      ],
      15.5,
      0.7,
    );
    const eastSail = new THREE.Mesh(eastSailGeo, citSlateMain);

    const eastShoulderGeo = extrudeCenteredZ(
      [
        [15, 16],
        [88, 16],
        [88, 34],
        [17, 166],
        [15, 166],
      ],
      23,
      0.6,
    );
    const eastShoulder = new THREE.Mesh(eastShoulderGeo, citSlateDark);

    for (let s = 0; s < 3; s++) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(3.4, 13.5, 17.6), citRecess);
      slot.position.set(91 + s * 6.8, 23.5, 0);
      citGroup.add(slot);
    }
    const eastTipMast = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 1.18, 34, 6), citSlateLight);
    eastTipMast.position.set(141.8, 59.5, 0);
    citGroup.add(eastSail, eastShoulder, eastTipMast);

    // E. Steep Left (-X) Faceted Buttress & Upturned Cantilevered Sensor Horn Mast
    const westButtressGeo = extrudeCenteredZ(
      [
        [-15, 16],
        [-54, 16],
        [-54, 30],
        [-70, 34.5],
        [-70, 37.4],
        [-53, 38.4],
        [-17, 194],
        [-15, 194],
      ],
      15,
      0.6,
    );
    const westButtress = new THREE.Mesh(westButtressGeo, citSlateDark);
    const westTipMast = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 1.05, 30, 6), citSlateLight);
    westTipMast.position.set(-68.2, 52.2, 0);
    citGroup.add(westButtress, westTipMast);

    // F. Summit Tilted Parabolic Saucer Transmission Dish + Central Feed-Horn Spike (Alliance Objective #1)
    this.scarifBeaconMats = [];
    const citBeaconMeshes: THREE.Object3D[] = [];
    const beaconGeo = new THREE.SphereGeometry(1.15, 8, 6);
    for (const [bx, by, bz] of [
      [141.8, 77.0, 0],
      [-68.2, 67.6, 0],
      [14.6, 282.0, 0],
    ] as const) {
      const bMat = new THREE.MeshBasicMaterial({ color: 0xff2820 });
      this.scarifBeaconMats.push(bMat);
      const bMesh = new THREE.Mesh(beaconGeo, bMat);
      bMesh.position.set(bx, by, bz);
      citGroup.add(bMesh);
      citBeaconMeshes.push(bMesh);
    }

    const radarPivot = new THREE.Group();
    radarPivot.position.set(-7.2, 366, 0);
    const dishMast = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 2.3, 28, 8), citSlateDark);
    dishMast.position.y = 14;

    const dishHead = new THREE.Group();
    dishHead.position.y = 28;
    dishHead.rotation.set(0.34, 0, -0.10);
    const dishSaucer = new THREE.Mesh(new THREE.CylinderGeometry(27.5, 6.2, 3.8, 32), citSlateLight);
    const dishRim = new THREE.Mesh(new THREE.CylinderGeometry(28.2, 27.5, 1.1, 32), citSlateMain);
    dishRim.position.y = 1.6;
    const dishHub = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 2.8, 5.2, 12), citSlateDark);
    dishHub.position.y = -2.2;
    const feedSpike = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 1.18, 21, 8), citSlateDark);
    feedSpike.position.y = 11.2;
    for (let st = 0; st < 3; st++) {
      const sa = (st * Math.PI * 2) / 3;
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 19.5, 5), citSlateDark);
      strut.position.set(Math.cos(sa) * 7.8, 7.2, Math.sin(sa) * 7.8);
      strut.lookAt(0, 16.5, 0);
      strut.rotateX(Math.PI * 0.5);
      dishHead.add(strut);
    }
    const radarTipBeacon = new THREE.MeshBasicMaterial({ color: 0xff3224 });
    this.scarifBeaconMats.push(radarTipBeacon);
    const dishBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.95, 8, 6), radarTipBeacon);
    dishBeacon.position.y = 22.0;
    dishHead.add(dishSaucer, dishRim, dishHub, feedSpike, dishBeacon);
    radarPivot.add(dishMast, dishHead);
    this.scarifRadarDish = radarPivot;
    citGroup.add(radarPivot);

    citGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.material && !(m.material as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
          m.castShadow = castScarif;
          m.receiveShadow = true;
        }
      }
    });
    g.add(citGroup);
    mergeStaticGroupByMaterial(citGroup, new Set<THREE.Object3D>([radarPivot, ...citBeaconMeshes]));

    // Accurate multi-tier colliders for the Citadel Rotunda, Sail-Wing Base, Monolith Spine & Summit Dish
    this.mapColliders.scarif.push(
      { pos: new THREE.Vector3(0, citY + 24, citZ), radius: 72, halfY: 28, kind: 'cylinder' },
      { pos: new THREE.Vector3(46, citY + 72, citZ), radius: 48, halfY: 56, kind: 'cylinder' },
      { pos: new THREE.Vector3(0, citY + 205, citZ), radius: 28, halfY: 96, kind: 'cylinder' },
      { pos: new THREE.Vector3(-6, citY + 345, citZ), radius: 24, halfY: 58, kind: 'cylinder' },
    );

    this.createObjective(
      'scarif',
      'scarif-citadel-dish',
      'Citadel Transmission Dish',
      'empire',
      new THREE.Vector3(-7.2, citY + 394, citZ),
      44,
      280,
      citGroup,
      [dishSaucer, dishRim, dishHub, feedSpike, dishBeacon],
      [radarTipBeacon],
    );

    // 5B. Sprawling 8-Pronged Radial Imperial Fortress Base, Detached Bunker Cay,
    //     4 Elevated Lagoon Transit Causeways & 4 Rectangular Tan Cargo Landing Pads (SW-0608)
    const complexGroup = new THREE.Group();
    const seawallOct = new THREE.Mesh(new THREE.CylinderGeometry(128, 146, 8.6, 8), citSlateDark);
    seawallOct.position.set(0, 0.8, citZ);
    const fortressDeck = new THREE.Mesh(new THREE.CylinderGeometry(118, 128, 2.6, 8), citSlateMain);
    fortressDeck.position.set(0, 5.6, citZ);
    complexGroup.add(seawallOct, fortressDeck);

    const bastionHullGeo = new THREE.CylinderGeometry(11, 24, 15, 4);
    bastionHullGeo.rotateY(Math.PI * 0.25);
    for (let w = 0; w < 8; w++) {
      const ang = (w * Math.PI) / 4 + Math.PI * 0.125;
      const wingGrp = new THREE.Group();
      wingGrp.position.set(Math.cos(ang) * 142, 0, citZ + Math.sin(ang) * 142);
      wingGrp.rotation.y = -ang + Math.PI * 0.5;

      const spine = new THREE.Mesh(new THREE.BoxGeometry(22, 10.5, 66), citSlateMain);
      spine.position.set(0, 5.2, -26);
      const glacis = new THREE.Mesh(bastionHullGeo, w % 2 === 0 ? citSlateLight : citSlateDark);
      glacis.scale.set(1.15, 1.0, 1.65);
      glacis.position.set(0, 7.5, 8);
      const casemate = new THREE.Mesh(new THREE.BoxGeometry(14, 5.5, 18), citSlateDark);
      casemate.position.set(0, 16.5, 4);
      const blastDoor = new THREE.Mesh(new THREE.BoxGeometry(9.5, 7.5, 4.0), citRecess);
      blastDoor.position.set(0, 4.8, 35.5);
      wingGrp.add(spine, glacis, casemate, blastDoor);
      complexGroup.add(wingGrp);
    }

    // Twin Sloped Pyramidal Imperial Security Bunkers on the Detached Northwest Cay (left midground)
    for (const [ox, oz, sc] of [
      [-502, -304, 1.12],
      [-462, -292, 0.96],
    ] as const) {
      const oy = Math.max(2.5, scarifHeightAt(ox, oz));
      const pyr = new THREE.Mesh(bastionHullGeo, citSlateMain);
      pyr.scale.set(1.15 * sc, 1.18 * sc, 1.35 * sc);
      pyr.position.set(ox, oy + 7.2 * sc, oz);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(10 * sc, 4.5 * sc, 12 * sc), citSlateDark);
      cap.position.set(ox, oy + 15.6 * sc, oz);
      complexGroup.add(pyr, cap);
    }

    // 4 Long Straight Elevated Lagoon Transit Causeways + Sloped Transit Bunkers + Rectangular Tan Cargo Landing Pads
    const crateGeo = new THREE.BoxGeometry(4.2, 2.8, 6.4);
    for (let p = 0; p < SCARIF_CARGO_PADS.length; p++) {
      const pad = SCARIF_CARGO_PADS[p];
      const dx = pad.cx1 - pad.cx0;
      const dz = pad.cz1 - pad.cz0;
      const len = Math.hypot(dx, dz);
      const yaw = Math.atan2(dx, dz);

      const cwGroup = new THREE.Group();
      cwGroup.position.set((pad.cx0 + pad.cx1) * 0.5, 0, (pad.cz0 + pad.cz1) * 0.5);
      cwGroup.rotation.y = yaw;

      const deck = new THREE.Mesh(new THREE.BoxGeometry(13.6, 2.0, len), citSlateDark);
      deck.position.y = 4.4;
      const railSlot = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.45, len), citRecess);
      railSlot.position.y = 5.45;
      const wallL = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.35, len), citSlateLight);
      wallL.position.set(-6.1, 5.65, 0);
      const wallR = wallL.clone();
      wallR.position.x = 6.1;
      cwGroup.add(deck, railSlot, wallL, wallR);

      const pierCount = Math.max(3, Math.floor(len / 38));
      for (let k = 0; k <= pierCount; k++) {
        const zOff = -len * 0.46 + (k / pierCount) * len * 0.92;
        const pier = new THREE.Mesh(new THREE.BoxGeometry(11.6, 9.2, 4.6), citSlateMain);
        pier.position.set(0, 0.2, zOff);
        cwGroup.add(pier);
      }
      complexGroup.add(cwGroup);

      const bunkerGrp = new THREE.Group();
      bunkerGrp.position.set(pad.cx1, 0, pad.cz1);
      bunkerGrp.rotation.y = yaw;
      const bBase = new THREE.Mesh(bastionHullGeo, citSlateLight);
      bBase.scale.set(0.92, 0.90, 0.88);
      bBase.position.set(0, 6.8, 6);
      const bArch = new THREE.Mesh(new THREE.BoxGeometry(9.5, 6.8, 6.0), citRecess);
      bArch.position.set(0, 5.2, 18.5);
      bunkerGrp.add(bBase, bArch);
      complexGroup.add(bunkerGrp);

      const padGrp = new THREE.Group();
      padGrp.position.set(pad.px, 0, pad.pz);
      padGrp.rotation.y = yaw;

      const padCurb = new THREE.Mesh(new THREE.BoxGeometry(pad.pw + 6, 3.6, pad.pd + 6), citSlateMain);
      padCurb.position.y = 1.85;
      const padSlab = new THREE.Mesh(new THREE.BoxGeometry(pad.pw, 0.65, pad.pd), citPadTan);
      padSlab.position.y = 3.75;
      const serviceBay = new THREE.Mesh(new THREE.BoxGeometry(18, 0.55, pad.pd * 0.52), citPadService);
      serviceBay.position.set(-pad.pw * 0.5 - 12, 3.35, 4);
      padGrp.add(padCurb, padSlab, serviceBay);

      for (const [cx, cz, cyRot] of [
        [-pad.pw * 0.32, -pad.pd * 0.26, 0.04],
        [-pad.pw * 0.32, -pad.pd * 0.12, -0.03],
        [pad.pw * 0.30, pad.pd * 0.18, 0.08],
      ] as const) {
        const cr = new THREE.Mesh(crateGeo, citCargoOrange);
        cr.position.set(cx, 5.4, cz);
        cr.rotation.y = cyRot;
        padGrp.add(cr);
      }
      complexGroup.add(padGrp);
    }

    complexGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        m.castShadow = castScarif;
        m.receiveShadow = true;
      }
    });
    g.add(complexGroup);
    mergeStaticGroupByMaterial(complexGroup);

    // 2 Flanking Sloped Brutalist Imperial Heavy AA / Command Bastions (Alliance Objectives #2 & #3)
    for (const [id, label, bx] of [
      ['scarif-aa-west', 'West Citadel Bastion', -172],
      ['scarif-aa-east', 'East Citadel Bastion', 172],
    ] as const) {
      const bz = -188;
      const by = Math.max(1.5, scarifHeightAt(bx, bz));
      const bGroup = new THREE.Group();
      bGroup.position.set(bx, by, bz);

      const bunker = new THREE.Mesh(bastionHullGeo, citSlateMain);
      bunker.scale.set(1.12, 1.32, 1.18);
      bunker.position.y = 9.5;
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(22, 5.5, 24), citSlateDark);
      plinth.position.y = 20.5;
      const turretHead = new THREE.Mesh(new THREE.BoxGeometry(13.5, 7.5, 16.5), citSlateLight);
      turretHead.position.y = 26.8;
      const barrelL = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.05, 14, 8).rotateX(Math.PI * 0.5), citSlateDark);
      barrelL.position.set(-3.2, 27.4, 11.5);
      const barrelR = barrelL.clone();
      barrelR.position.x = 3.2;
      const aaOpticMat = new THREE.MeshBasicMaterial({ color: 0xff3b28 });
      const aaOptic = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.2, 1.0), aaOpticMat);
      aaOptic.position.set(0, 28.2, 8.4);

      bGroup.add(bunker, plinth, turretHead, barrelL, barrelR, aaOptic);
      bGroup.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o !== aaOptic) {
          o.castShadow = castScarif;
          o.receiveShadow = true;
        }
      });
      g.add(bGroup);

      this.mapColliders.scarif.push({
        pos: new THREE.Vector3(bx, by + 16, bz),
        radius: 22,
        halfY: 16,
        kind: 'cylinder',
      });
      this.createObjective(
        'scarif',
        id,
        label,
        'empire',
        new THREE.Vector3(bx, by + 27, bz),
        24,
        210,
        bGroup,
        [turretHead, barrelL, barrelR, aaOptic],
        [aaOpticMat],
      );
    }

    // 2 Patrolling Imperial AT-ACT Cargo Walkers wading knee-deep in shallow celadon-turquoise coral sandflats!
    this.scarifAtActs = [];
    const scarifAtActGrp = new THREE.Group();
    scarifAtActGrp.name = 'scarif-atact-squad';
    scarifAtActGrp.visible = this.era === 'gcw';
    this.scarifAtActGroup = scarifAtActGrp;
    g.add(scarifAtActGrp);
    this.buildScarifAtActWalker(scarifAtActGrp, 'AT-ACT Reef Cargo 1', -152, 152, 0.42, 0);
    this.buildScarifAtActWalker(scarifAtActGrp, 'AT-ACT Reef Cargo 2', 162, 142, -0.48, 1);

    // 4 Imperial AT-ST Scout Walkers patrolling Scarif coral beaches & landing pad approaches (Galactic Civil War)
    this.scarifAtSts = [];
    const scarifAtStGrp = new THREE.Group();
    scarifAtStGrp.name = 'scarif-atst-squad';
    scarifAtStGrp.visible = this.era === 'gcw';
    this.scarifAtStGroup = scarifAtStGrp;
    g.add(scarifAtStGrp);
    const scarifAtStCoords: [string, number, number, number][] = [
      ['AT-ST Beach Scout 1', -72, 108, 0.25],
      ['AT-ST Beach Scout 2', 112, 412, -0.35],
      ['AT-ST Reef Scout 3', -465, 165, 0.35],
      ['AT-ST Reef Scout 4', 445, 42, -0.35],
    ];
    for (let i = 0; i < scarifAtStCoords.length; i++) {
      const [sName, sx, sz, syaw] = scarifAtStCoords[i];
      this.buildGroundAtStWalker('scarif', scarifAtStGrp, sName, sx, sz, syaw, i, this.scarifAtSts);
    }

    // 6. SCARIF HIGH ORBIT CAPITAL FLEET BATTLE (y = 2,520..2,900 m - over 2.5 km in Space above the tropical ocean!)
    //    Rebel Alliance Orbital Fleet: MC80 Home One Flagship "Profundity" + 2 CR90 Corvettes + Nebulon-B Frigate
    const corvetteSpecs: [string, string, number, number, number][] = [
      ['scarif-corvette-1', 'Rebel Corvette Tantive Wing (Orbit)', -540, 2540, 740],
      ['scarif-corvette-2', 'Rebel Corvette Lightmaker (Orbit)', 560, 2560, 720],
    ];
    const rebCream = pbrMat(0xefe8da, 0.42, 0.34, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.4, 0.4) });
    const rebLight = pbrMat(0xd5cec0, 0.45, 0.38);
    const rebRed = pbrMat(0xc82b2b, 0.42, 0.28);
    const crEngBlue = new THREE.MeshBasicMaterial({ color: 0x62ecff });
    const crEngCore = new THREE.MeshBasicMaterial({ color: 0xeaffff });
    const crEngFlareMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0x62e8ff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const crEngCoreSpriteMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0xf4feff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const crNozzleOffsets: [number, number][] = [
      [-6.6, 3.0], [-2.2, 3.0], [2.2, 3.0], [6.6, 3.0],
      [-5.2, 0.0], [0.0, 0.0], [5.2, 0.0],
      [-6.6, -3.0], [-2.2, -3.0], [2.2, -3.0], [6.6, -3.0],
    ];

    for (const [id, label, cx, cy, cz] of corvetteSpecs) {
      const cg = new THREE.Group();
      cg.position.set(cx, cy, cz);
      cg.rotation.y = Math.PI; // Facing North toward Citadel

      const cGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff });
      const cHalo = new THREE.Mesh(new THREE.TorusGeometry(12.5, 0.95, 6, 18), cGlow);
      cHalo.rotation.x = Math.PI / 2;
      cHalo.position.set(0, 8.5, 2);

      const coreMeshes: THREE.Mesh[] = [];
      const glowMats: THREE.MeshBasicMaterial[] = [];
      const fotgCr90 = cloneFotgModel('cr90');
      if (fotgCr90) {
        // Real high-poly PBR Fate of the Galaxy CR90 Blockade Runner (~78 m, bow +Z, stern -39)
        cg.add(fotgCr90);
        // Sky-blue ion glows seated in all 11 measured thruster bells of cr90.glb
        attachCapitalEngineGlows(fotgCr90, 'cr90', { color: 0x6ad8ff, lite: this.game.input.isMobile, flareScale: 4.6 });
        const broadFlare = new THREE.Sprite(crEngFlareMat);
        broadFlare.position.set(0, -0.4, -41.5);
        broadFlare.scale.set(26, 15, 1);
        cg.add(broadFlare);
      } else {
        coreMeshes.push(cHalo);
        glowMats.push(cGlow);
        // PBR procedural CR90 Corvette fallback
        const spine = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.4, 52, 12).rotateX(Math.PI / 2), rebCream);
        const midBand = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 6.8, 7, 12).rotateX(Math.PI / 2), rebRed);
        midBand.position.set(0, 0, 4);
        const escapePods = new THREE.Mesh(new THREE.BoxGeometry(15.5, 6.2, 13), rebLight);
        escapePods.position.set(0, 0, -4);

        const dorsalTurret = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.4, 3.2, 10), rebLight);
        dorsalTurret.position.set(0, 7.2, 10);
        const ventralTurret = dorsalTurret.clone();
        ventralTurret.position.y = -7.2;

        const hammerhead = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 5.6, 22, 12).rotateZ(Math.PI / 2), rebCream);
        hammerhead.position.set(0, 0, 30);
        hammerhead.scale.set(1.0, 0.85, 1.25);
        const noseRed = new THREE.Mesh(new THREE.BoxGeometry(22.4, 2.2, 5.5), rebRed);
        noseRed.position.set(0, 0.4, 30.8);
        const bridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(10.5, 1.8, 1.5), citDark);
        bridgeSlit.position.set(0, 1.6, 36.6);
        const bridgeWin = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.9, 1.0), tacCyan);
        bridgeWin.position.set(0, 1.6, 37.2);

        const engBlock = new THREE.Mesh(new THREE.BoxGeometry(19.5, 11.2, 14), rebLight);
        engBlock.position.set(0, 0, -29);
        const engBack = new THREE.Mesh(new THREE.BoxGeometry(18.2, 9.8, 1.5), citDark);
        engBack.position.set(0, 0, -35.8);
        for (const [nx, ny] of crNozzleOffsets) {
          const cone = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.8, 3.6, 8).rotateX(Math.PI / 2), citDark);
          cone.position.set(nx, ny, -37.2);
          const glow = new THREE.Mesh(new THREE.CircleGeometry(1.3, 8).rotateY(Math.PI), crEngBlue);
          glow.position.set(nx, ny, -39.1);
          const core = new THREE.Mesh(new THREE.CircleGeometry(0.75, 8).rotateY(Math.PI), crEngCore);
          core.position.set(nx, ny, -39.3);
          cg.add(cone, glow, core);
        }
        const engFlare = new THREE.Sprite(crEngFlareMat);
        engFlare.position.set(0, 0, -42);
        engFlare.scale.set(28, 16, 1);

        cg.add(spine, midBand, escapePods, dorsalTurret, ventralTurret, hammerhead, noseRed, bridgeSlit, bridgeWin, engBlock, engBack, engFlare, cHalo);
        coreMeshes.push(hammerhead);
      }

      g.add(cg);

      this.registerFittedShipColliders('scarif', cg, Math.PI, undefined, 6);
      this.createObjective(
        'scarif',
        id,
        label,
        'alliance',
        new THREE.Vector3(cx, cy + 4, cz),
        28,
        250,
        cg,
        coreMeshes,
        glowMats,
      );
    }

    // Rebel Orbital Flagship: Colossal MC80 Home One "Profundity" commanding Scarif High Orbit!
    const profGroup = new THREE.Group();
    profGroup.position.set(0, 2700, 1100);
    profGroup.rotation.y = Math.PI;
    profGroup.scale.setScalar(2.35);
    const profGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff });
    const profRing = new THREE.Mesh(new THREE.TorusGeometry(24, 1.4, 6, 20).rotateX(Math.PI / 2), profGlow);
    profRing.position.set(0, 26, 0);
    const profModel = cloneFotgSafe('homeone');
    if (profModel) {
      profGroup.add(profModel);
      attachCapitalEngineGlows(profModel, 'homeone', { color: 0x6ce8ff, lite: this.game.isMobileGraphics, flareScale: 4.2 });
    } else {
      const hullFb = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), rebLight);
      hullFb.scale.set(46, 22, 130);
      profGroup.add(hullFb, profRing);
    }
    g.add(profGroup);
    this.registerFittedShipColliders('scarif', profGroup, Math.PI, undefined, 8);
    this.createObjective(
      'scarif',
      'scarif-profundity',
      'MC80 Flagship Profundity (Orbit)',
      'alliance',
      new THREE.Vector3(0, 2745, 1100),
      64,
      380,
      profGroup,
      profModel ? [] : [profRing],
      profModel ? [] : [profGlow],
      undefined,
      undefined,
      4,
    );

    // Escort Rebel Nebulon-B Medical Frigate on the orbital west flank
    const nebOrb = cloneFotgSafe('nebulonb');
    if (nebOrb) {
      const nebGrp = new THREE.Group();
      nebGrp.position.set(-640, 2800, 1000);
      nebGrp.rotation.y = Math.PI + 0.14;
      nebGrp.scale.setScalar(1.5);
      nebGrp.add(nebOrb);
      attachCapitalEngineGlows(nebOrb, 'nebulonb', { color: 0x6ce8ff, lite: this.game.isMobileGraphics });
      g.add(nebGrp);
      this.registerFittedShipColliders('scarif', nebGrp, Math.PI + 0.14, undefined, 8);
    }

    // 7. Colossal Imperial Orbital Shield Gate (Rogue One movie scale: ~2.5 km span, y = 2,150 m in geostationary
    // orbit over the Citadel). Wide open scaffold struts and the central aperture are genuinely navigable:
    // colliders are generated from the gate's real lattice geometry, not from solid slabs.
    const gateScale = 3.375;
    const gateZ = -240;
    const gateGroup = new THREE.Group();
    gateGroup.position.set(0, SCARIF_SHIELD_Y, gateZ);
    gateGroup.rotation.set(0, 0, 0);
    gateGroup.scale.setScalar(gateScale);
    this.scarifShieldGateGroup = gateGroup;
    this.scarifShieldGateRing = null;
    this.scarifGateGenObjs = [];

    const fotgGate = cloneFotgSafe('shield_gate');
    if (fotgGate) {
      fotgGate.scale.setScalar(1.35);
      gateGroup.add(fotgGate);
    } else {
      const gateMetallic = new THREE.Mesh(new THREE.TorusGeometry(235, 22, 10, 48).rotateX(Math.PI / 2), citMid);
      const gateInnerFrame = new THREE.Mesh(new THREE.TorusGeometry(198, 7.5, 8, 48).rotateX(Math.PI / 2), citDark);
      gateGroup.add(gateMetallic, gateInnerFrame);
    }

    // 4 Destructible Shield Gate Power Generator / Field Projector Assemblies seated flush into the 4 dorsal quadrant decks of shield-gate.glb
    const gateGenSpecs: [string, string, number, number][] = [
      ['scarif-gate-gen-nw', 'Shield Gate NW Generator', -135, -110],
      ['scarif-gate-gen-ne', 'Shield Gate NE Generator', 135, -110],
      ['scarif-gate-gen-sw', 'Shield Gate SW Generator', -135, 110],
      ['scarif-gate-gen-se', 'Shield Gate SE Generator', 135, 110],
    ];
    const genArmorMat = pbrMat(0x7c8794, 0.38, 0.56, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.45, 0.45) });
    const genScorchMat = pbrMat(0x282e36, 0.62, 0.44);

    for (const [gid, glabel, lx, lz] of gateGenSpecs) {
      const genGrp = new THREE.Group();
      genGrp.position.set(lx, 35.5, lz);

      const basePlinth = new THREE.Mesh(new THREE.CylinderGeometry(19, 22, 9, 8), genScorchMat);
      basePlinth.position.y = 2.5;

      const reactorDrum = new THREE.Mesh(new THREE.CylinderGeometry(13.5, 15.5, 21, 12), genArmorMat);
      reactorDrum.position.y = 16.5;
      const finA = new THREE.Mesh(new THREE.BoxGeometry(34, 15, 4.2), citDark);
      finA.position.y = 16.0;
      const finB = new THREE.Mesh(new THREE.BoxGeometry(4.2, 15, 34), citDark);
      finB.position.y = 16.0;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 4.4, 24, 8), genArmorMat);
      mast.position.y = 35.0;

      const coreGlow = new THREE.MeshBasicMaterial({ color: 0xff463c });
      const haloGlow = new THREE.MeshBasicMaterial({
        color: 0xff463c,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const projectorSphere = new THREE.Mesh(new THREE.SphereGeometry(7.2, 12, 10), coreGlow);
      projectorSphere.position.y = 29.0;
      const targetHalo = new THREE.Mesh(new THREE.TorusGeometry(20, 1.15, 6, 20).rotateX(Math.PI / 2), haloGlow);
      targetHalo.position.y = 22.0;

      genGrp.add(basePlinth, reactorDrum, finA, finB, mast, projectorSphere, targetHalo);
      gateGroup.add(genGrp);

      const worldGenPos = new THREE.Vector3(lx * gateScale, SCARIF_SHIELD_Y + 57 * gateScale, gateZ + lz * gateScale);
      const genObj = this.createObjective(
        'scarif',
        gid,
        glabel,
        'empire',
        worldGenPos,
        46 * 2.2,
        125,
        genGrp,
        [reactorDrum, finA, finB, mast, projectorSphere, targetHalo],
        [coreGlow, haloGlow],
        () => this.onScarifGateGeneratorDestroyed(),
        undefined,
        2,
      );
      this.scarifGateGenObjs.push(genObj);
    }

    g.add(gateGroup);
    gateGroup.updateMatrixWorld(true);

    // Strut-accurate lattice colliders sampled from the gate's actual triangles: open scaffold bays and the
    // central aperture stay clear so an X-Wing can weave through the outer struts and the ring itself.
    this.registerLatticeColliders('scarif', gateGroup, this.game.isMobileGraphics ? 52 : 40, 4);

    // Planet-spanning deflector shield shader plane (36 km x 36 km): flat across the playable arena and curving gently along the outer planetary limb!
    const shieldUniforms = {
      uTime: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
      uImpact: { value: new THREE.Vector4(0, 0, -99, 0) },
    };
    this.scarifPlanetaryShieldUniforms = shieldUniforms;
    const shieldVeil = new THREE.Mesh(
      new THREE.PlaneGeometry(36000, 36000, 48, 48).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        transparent: true,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
        uniforms: shieldUniforms,
        vertexShader: `
          varying vec3 vWorldPos;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            float r = length(wp.xz);
            float ex = max(0.0, r - 4800.0);
            wp.y -= (ex * ex) / 34000.0;
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform vec3 uCameraPos;
          uniform vec4 uImpact;
          varying vec3 vWorldPos;

          float hexEdge(vec2 p) {
            p *= 0.045;
            vec2 r = vec2(1.0, 1.7320508);
            vec2 h = r * 0.5;
            vec2 a = mod(p, r) - h;
            vec2 b = mod(p - h, r) - h;
            vec2 gv = dot(a, a) < dot(b, b) ? a : b;
            float d = max(abs(gv.x), abs(gv.x) * 0.5 + abs(gv.y) * 0.8660254);
            return smoothstep(0.42, 0.50, d);
          }

          void main() {
            vec2 xz = vWorldPos.xz;
            float camDist = length(vWorldPos - uCameraPos);
            float camAltDiff = abs(uCameraPos.y - vWorldPos.y);

            float prox = (1.0 - smoothstep(18.0, 120.0, camAltDiff)) * (1.0 - smoothstep(160.0, 920.0, camDist));
            float hex = hexEdge(xz);
            float alpha = prox * (0.045 + hex * 0.19);

            float age = uTime - uImpact.z;
            if (uImpact.w > 0.01 && age >= 0.0 && age < 0.95) {
              float impDist = length(xz - uImpact.xy);
              float waveR = age * 185.0;
              float ring = exp(-pow((impDist - waveR) / 16.0, 2.0));
              float core = exp(-impDist / 38.0) * (1.0 - age / 0.95);
              float fade = (1.0 - age / 0.95) * uImpact.w;
              alpha += (ring * (0.55 + hex * 0.45) + core * 0.65) * fade;
            }

            if (alpha < 0.003) discard;
            vec3 col = mix(vec3(0.18, 0.82, 1.0), vec3(0.86, 0.98, 1.0), clamp(alpha * 1.1, 0.0, 1.0));
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.88));
          }
        `,
      }),
    );
    shieldVeil.position.set(0, SCARIF_SHIELD_Y, 0);
    shieldVeil.frustumCulled = false;
    this.scarifPlanetaryShieldMesh = shieldVeil;
    g.add(shieldVeil);

    // 2 Colossal Imperial Star Destroyers guarding Scarif High Orbit above the Shield Gate!
    const scarifIsdSpecs: [string, string, number, number, number, number][] = [
      ['scarif-isd-west', 'ISD Persecutor (Orbit)', -900, 2650, -1060, 0.16],
      ['scarif-isd-east', 'ISD Intimidator (Orbit)', 920, 2700, -1000, -0.18],
    ];
    for (const [id, label, ix, iy, iz, iyaw] of scarifIsdSpecs) {
      const ig = new THREE.Group();
      ig.position.set(ix, iy, iz);
      ig.rotation.y = iyaw;
      ig.scale.setScalar(2.55);
      const isdGlow = new THREE.MeshBasicMaterial({ color: 0xff5a48 });
      const isdRing = new THREE.Mesh(new THREE.TorusGeometry(22, 1.4, 6, 18).rotateX(Math.PI / 2), isdGlow);
      isdRing.position.set(0, 44, -68);
      const isdModel = cloneFotgSafe('isd');
      if (isdModel) {
        ig.add(isdModel);
        attachCapitalEngineGlows(isdModel, 'isd', { color: 0x62ecff, lite: this.game.isMobileGraphics, flareScale: 3.4 });
      } else {
        const wFb = new THREE.Mesh(new THREE.ConeGeometry(88, 300, 4).rotateX(Math.PI / 2), citMid);
        wFb.scale.set(1.0, 0.28, 1.0);
        ig.add(wFb, isdRing);
      }
      g.add(ig);
      this.registerFittedShipColliders('scarif', ig, iyaw, undefined, 10);
      this.createObjective(
        'scarif',
        id,
        label,
        'empire',
        new THREE.Vector3(ix, iy + 94, iz - 122),
        58,
        360,
        ig,
        isdModel ? [] : [isdRing],
        isdModel ? [] : [isdGlow],
        undefined,
        undefined,
        4,
      );
    }

    // Imperial Interdictor Star Destroyer & Mon Calamari MC40a + GR-75 reinforcing Scarif High Orbit!
    const interOrb = cloneFotgSafe('interdictor');
    if (interOrb) {
      const ig = new THREE.Group();
      ig.position.set(-420, 2860, -1300);
      ig.scale.setScalar(1.3);
      ig.add(interOrb);
      attachCapitalEngineGlows(interOrb, 'interdictor', { color: 0x62ecff, lite: this.game.isMobileGraphics });
      g.add(ig);
      this.registerFittedShipColliders('scarif', ig, 0, undefined, 10);
    }
    const mc40Orb = cloneFotgSafe('mc40');
    if (mc40Orb) {
      const mg = new THREE.Group();
      mg.position.set(720, 2750, 960);
      mg.rotation.y = Math.PI - 0.16;
      mg.scale.setScalar(1.25);
      mg.add(mc40Orb);
      attachCapitalEngineGlows(mc40Orb, 'mc40', { color: 0x6ce8ff, lite: this.game.isMobileGraphics });
      g.add(mg);
      this.registerFittedShipColliders('scarif', mg, Math.PI - 0.16, undefined, 8);
    }
    const gr75Orb = cloneFotgSafe('gr75');
    if (gr75Orb) {
      const tg = new THREE.Group();
      tg.position.set(-760, 2590, 700);
      tg.rotation.y = Math.PI + 0.12;
      tg.scale.setScalar(1.25);
      tg.add(gr75Orb);
      attachCapitalEngineGlows(gr75Orb, 'gr75', { color: 0x6ce8ff, lite: this.game.isMobileGraphics });
      g.add(tg);
      this.registerFittedShipColliders('scarif', tg, Math.PI + 0.12, undefined, 6);
    }
    HullDebrisField.buildAmbientWreckage(g, new THREE.Vector3(0, 2610, -110), 1050, 160, 860, 22, 1.4, 3.6, rnd);

    // Imperial Gozanti Light Cruisers patrolling Scarif High Orbit & Sentinel-Class Landing Craft shuttling down to Citadel pads
    this.spawnAmbientPatrolCraft(g, 'scarif', 'gcw', 'gozanti', 1.35, -360, 2520, -480, 280, 220, 0.12, 0.6);
    this.spawnAmbientPatrolCraft(g, 'scarif', 'gcw', 'gozanti', 1.3, 460, 2620, -340, 260, 210, -0.11, 2.5);
    this.spawnAmbientPatrolCraft(g, 'scarif', 'gcw', 'sentinel_shuttle', 1.05, 190, 210, 180, 240, 190, 0.16, 0.9);
    this.spawnAmbientPatrolCraft(g, 'scarif', 'gcw', 'sentinel_shuttle', 1.05, -240, 275, -160, 220, 210, -0.14, 3.4);
  }

  private buildGroundAtStWalker(
    mapId: 'hoth' | 'scarif',
    parent: THREE.Group,
    name: string,
    x: number,
    z: number,
    yaw: number,
    idx: number,
    list: AtStWalker[],
  ): void {
    const walker = new THREE.Group();
    const groundY = mapId === 'hoth' ? hothHeightAt(x, z) : Math.max(-1.6, scarifHeightAt(x, z));
    walker.position.set(x, groundY, z);
    walker.rotation.y = yaw;

    const scale = 1.85; // ~16.3 m tall for clear starfighter visibility next to 55 m AT-ATs
    let headNode: THREE.Object3D | null = null;
    let legL: THREE.Object3D | null = null;
    let legR: THREE.Object3D | null = null;

    // On mobile bypass the 56,946-tri Sketchfab AT-ST GLB for an articulated ~800-tri procedural walker so all 6 AT-STs stay smooth at 60 FPS
    const atstRig = this.game.input.isMobile ? null : createAtStRig();
    const fotgAtSt = atstRig ? atstRig.root : null;
    if (atstRig && fotgAtSt) {
      fotgAtSt.scale.setScalar(scale);
      headNode = atstRig.headNode;
      legL = atstRig.legLeftNode;
      legR = atstRig.legRightNode;
      walker.add(fotgAtSt);
    } else {
      const armor = pbrMat(0x9ea8b4, 0.44, 0.44);
      const midMetal = pbrMat(0x646e7c, 0.48, 0.56);
      const dark = pbrMat(0x28303a, 0.36, 0.72);
      const pelvis = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, 4.0), dark);
      pelvis.position.set(0, 8.4, 0);
      const hipAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 5.4, 8).rotateZ(Math.PI / 2), midMetal);
      pelvis.add(hipAxle);

      const makeAtStLeg = (side: -1 | 1) => {
        const legPivot = new THREE.Group();
        legPivot.position.set(side * 2.4, 8.4, -0.3);
        const upperThigh = new THREE.Mesh(new THREE.BoxGeometry(0.95, 4.6, 1.35), armor);
        upperThigh.position.set(0, -1.9, -0.75);
        upperThigh.rotation.x = 0.38; // forward-canted hip -> rear knee joint
        const kneeDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 1.2, 8).rotateZ(Math.PI / 2), dark);
        kneeDrum.position.set(0, -3.9, -1.65);
        const shin = new THREE.Mesh(new THREE.BoxGeometry(0.85, 4.9, 1.25), armor);
        shin.position.set(0, -6.1, -0.35);
        shin.rotation.x = -0.34; // reverse-jointed lower leg kicking back toward ankle
        const footBase = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 2.9), dark);
        footBase.position.set(0, -8.25, 0.55);
        const toeCenter = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 1.2), midMetal);
        toeCenter.position.set(0, -8.3, 2.15);
        legPivot.add(upperThigh, kneeDrum, shin, footBase, toeCenter);
        return legPivot;
      };
      const lPiv = makeAtStLeg(1);
      const rPiv = makeAtStLeg(-1);

      const hPiv = new THREE.Group();
      hPiv.position.set(0, 10.6, 0.55);
      const headMain = new THREE.Mesh(new THREE.BoxGeometry(4.4, 4.2, 5.2), armor);
      headMain.position.set(0, 2.1, 0.6);
      const slopedBrow = new THREE.Mesh(new THREE.BoxGeometry(4.1, 1.4, 5.6), armor);
      slopedBrow.position.set(0, 3.6, 0.9);
      slopedBrow.rotation.x = 0.14;
      const dorsalHatch = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.6, 2.4), midMetal);
      dorsalHatch.position.set(0, 4.5, -0.2);
      const jawBevel = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.6, 3.8), midMetal);
      jawBevel.position.set(0, 0.45, 1.3);
      for (const s of [-1, 1]) {
        const slit = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.55, 0.35), dark);
        slit.position.set(s * 1.05, 2.45, 3.25);
        const chinBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 2.8, 6).rotateX(Math.PI / 2), dark);
        chinBarrel.position.set(s * 0.52, 0.15, 3.9);
        hPiv.add(slit, chinBarrel);
      }
      const cheekCannon = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 3.2, 6).rotateX(Math.PI / 2), midMetal);
      cheekCannon.position.set(-2.55, 1.75, 2.6);
      const podRack = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.65, 2.2), dark);
      podRack.position.set(2.55, 2.1, 0.4);
      hPiv.add(headMain, slopedBrow, dorsalHatch, jawBevel, cheekCannon, podRack);
      walker.add(pelvis, lPiv, rPiv, hPiv);
      headNode = hPiv;
      legL = lPiv;
      legR = rPiv;
    }

    if (mapId === 'scarif' && groundY < 0.35) {
      const foamMat = new THREE.MeshBasicMaterial({
        color: 0xe6ffff,
        transparent: true,
        opacity: 0.6,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const splash = new THREE.Mesh(new THREE.RingGeometry(2.2, 5.2, 14).rotateX(-Math.PI / 2), foamMat);
      splash.position.set(0, Math.max(0.2, -groundY + 0.25), 0);
      walker.add(splash);
    }

    const chinFlashMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0xff4234,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const chinMuzzles: THREE.Object3D[] = [];
    const chinFlashes: THREE.Sprite[] = [];
    for (const side of [-1, 1]) {
      const muz = new THREE.Object3D();
      if (fotgAtSt && headNode) {
        // Head node is inside scaled fotgAtSt, so positions are in unscaled atst.glb space
        muz.position.set(side * 0.28, -0.55, 2.98);
        headNode.add(muz);
      } else if (headNode) {
        muz.position.set(side * 0.52, -0.8, 3.6);
        headNode.add(muz);
      } else {
        muz.position.set(side * 0.52, 9.6, 5.5);
        walker.add(muz);
      }
      const sp = new THREE.Sprite(chinFlashMat);
      sp.scale.set(2.4, 2.4, 1);
      sp.visible = false;
      muz.add(sp);
      chinMuzzles.push(muz);
      chinFlashes.push(sp);
    }

    parent.add(walker);

    const wData: AtStWalker = {
      mapId,
      group: walker,
      rig: atstRig,
      headNode,
      legL,
      legR,
      chinMuzzles,
      chinFlashes,
      chinFlashT: 0,
      pos: new THREE.Vector3(x, groundY, z),
      homeX: x,
      homeZ: z,
      baseYaw: yaw,
      headYaw: 0,
      headPitch: 0,
      walkPhase: idx * 1.65,
      fireCD: 0.85 + idx * 0.55,
      alive: true,
      fallT: 0,
      fallDir: idx % 2 === 0 ? 1 : -1,
      objRef: null as unknown as AssaultObjective,
    };

    const obj = this.createObjective(
      mapId,
      `${mapId}-atst-${idx}`,
      name,
      'empire',
      new THREE.Vector3(x, groundY + 10.8, z),
      11.5,
      95,
      walker,
      [],
      [],
      () => {
        wData.alive = false;
        wData.fallT = 0.001;
        for (let cf = 0; cf < wData.chinFlashes.length; cf++) {
          wData.chinFlashes[cf].visible = false;
        }
      },
      'gcw',
      2,
    );
    wData.objRef = obj;
    list.push(wData);

    this.mapColliders[mapId].push({
      pos: obj.pos,
      radius: 11.5,
      kind: 'box',
      hx: 4.8,
      hy: 8.4,
      hz: 5.2,
      yaw,
      era: 'gcw',
      aliveCheck: () => wData.alive,
    });
  }

  private resetGroundAtSt(w: AtStWalker): void {
    w.alive = true;
    w.fallT = 0;
    w.chinFlashT = 0;
    w.headYaw = 0;
    w.headPitch = 0;
    const gy = w.mapId === 'hoth' ? hothHeightAt(w.homeX, w.homeZ) : Math.max(-1.6, scarifHeightAt(w.homeX, w.homeZ));
    w.pos.set(w.homeX, gy, w.homeZ);
    w.group.position.copy(w.pos);
    w.group.rotation.set(0, w.baseYaw, 0);
    if (w.rig) {
      w.rig.reset();
    } else {
      if (w.headNode) w.headNode.rotation.set(0, 0, 0);
      if (w.legL) w.legL.rotation.set(0, 0, 0);
      if (w.legR) w.legR.rotation.set(0, 0, 0);
    }
    for (let cf = 0; cf < w.chinFlashes.length; cf++) w.chinFlashes[cf].visible = false;
    w.objRef.pos.set(w.pos.x, w.pos.y + 10.8, w.pos.z);
  }

  private updateGroundAtStWalkers(list: AtStWalker[], dt: number): void {
    const playerShip = this.game.activeShip;
    const playerEnemy = !!(playerShip && playerShip.state === 'flying' && this.playerFaction === 'alliance' && !this.winner);
    const isMob = this.game.isMobileGraphics;
    const camPos = this.game.camera?.position;

    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (w.alive) {
        if (isMob) {
          // Each high-poly Sketchfab AT-ST (when rigged) is 56,946 tris; light procedural AT-STs stay visible up to 1350 m
          const maxDistSq = w.rig ? 540 * 540 : 1350 * 1350;
          const tooFar = camPos ? camPos.distanceToSquared(w.pos) > maxDistSq : false;
          const showMob = (!w.rig || i < 2) && !tooFar;
          w.group.visible = showMob;
          if (!showMob) continue;
        } else if (!w.group.visible) {
          w.group.visible = true;
        }
        w.walkPhase += dt * 2.55;
        let curYaw = w.baseYaw;

        if (w.mapId === 'hoth') {
          w.pos.z -= 4.2 * dt;
          if (w.pos.z < -430) w.pos.z = w.homeZ + 180;
          w.pos.y = hothHeightAt(w.pos.x, w.pos.z);
        } else {
          // Patrol back-and-forth along Scarif beachhead / reef sandbar
          const sweep = Math.sin(w.walkPhase * 0.12) * 26;
          const dirSign = Math.cos(w.walkPhase * 0.12) >= 0 ? 0 : Math.PI;
          const sinY = Math.sin(w.baseYaw);
          const cosY = Math.cos(w.baseYaw);
          w.pos.x = w.homeX + sinY * sweep;
          w.pos.z = w.homeZ + cosY * sweep;
          w.pos.y = Math.max(-1.6, scarifHeightAt(w.pos.x, w.pos.z));
          curYaw = w.baseYaw + dirSign;
        }

        // Agile bipedal chicken-walker stride (oscillating thigh/ankle swing + pelvis bob/sway + head tracking)
        if (w.rig) {
          w.group.position.copy(w.pos);
          w.group.rotation.set(0, curYaw, 0);
        } else {
          const s = Math.sin(w.walkPhase);
          if (w.legL) w.legL.rotation.x = s * 0.34;
          if (w.legR) w.legR.rotation.x = -s * 0.34;
          w.group.position.set(w.pos.x, w.pos.y + Math.abs(s) * 0.42, w.pos.z);
          w.group.rotation.set(Math.sin(w.walkPhase * 2) * 0.025, curYaw, Math.cos(w.walkPhase) * 0.036);
        }
        w.objRef.pos.set(w.pos.x, w.pos.y + 10.8, w.pos.z);

        // Pick best target: prioritize low-flying Rebel starfighters within 360 m, otherwise Echo Base ground objectives
        let hasAirTarget = false;
        let hasGroundTarget = false;
        let bestDistSq = 360 * 360;
        const headWorldY = w.pos.y + 11.2;

        if (playerEnemy && (w.mapId !== 'scarif' || !this.scarifShieldActive)) {
          const dSq = playerShip!.pos.distanceToSquared(w.objRef.pos);
          if (dSq < bestDistSq && playerShip!.pos.y < 290) {
            bestDistSq = dSq;
            _v7.copy(playerShip!.pos).addScaledVector(playerShip!.forward, playerShip!.speed * 0.25);
            hasAirTarget = true;
          }
        }
        if (w.mapId !== 'scarif' || !this.scarifShieldActive) {
          for (let fIdx = 0; fIdx < this.fighters.length; fIdx++) {
            const f = this.fighters[fIdx];
            if (!f.slotActive || !f.alive || f.faction !== 'alliance' || f.pos.y > 290) continue;
            const dSq = f.pos.distanceToSquared(w.objRef.pos);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              _v7.copy(f.pos).addScaledVector(f.vel, 0.25);
              hasAirTarget = true;
            }
          }
        }

        if (!hasAirTarget && w.mapId === 'hoth') {
          const hothObjs = this.mapObjectives.hoth;
          for (let k = 0; k < hothObjs.length; k++) {
            if (hothObjs[k].faction === 'alliance' && hothObjs[k].alive) {
              _v7.copy(hothObjs[k].pos);
              hasGroundTarget = true;
              break;
            }
          }
        }

        let wantYaw = Math.sin(w.walkPhase * 0.35) * 0.38;
        let wantPitch = 0;
        if (hasAirTarget || hasGroundTarget) {
          const dx = _v7.x - w.pos.x;
          const dy = _v7.y - headWorldY;
          const dz = _v7.z - w.pos.z;
          const horiz = Math.max(8, Math.hypot(dx, dz));
          let relYaw = Math.atan2(dx, dz) - curYaw;
          while (relYaw > Math.PI) relYaw -= Math.PI * 2;
          while (relYaw < -Math.PI) relYaw += Math.PI * 2;
          if (Math.abs(relYaw) < 1.38) {
            wantYaw = clamp(relYaw, -1.18, 1.18);
            wantPitch = clamp(-Math.atan2(dy, horiz), -0.58, 0.38);
          } else {
            hasAirTarget = false;
            hasGroundTarget = false;
          }
        }

        w.headYaw = lerp(w.headYaw, wantYaw, Math.min(1, dt * 4.5));
        w.headPitch = lerp(w.headPitch, wantPitch, Math.min(1, dt * 4.5));
        if (w.rig) {
          w.rig.update({
            walkPhase: w.walkPhase,
            strideAmp: 1,
            headYaw: w.headYaw,
            headPitch: w.headPitch,
            collapse: 0,
          });
        } else if (w.headNode) {
          w.headNode.rotation.y = w.headYaw;
          w.headNode.rotation.x = w.headPitch;
        }

        if (w.chinFlashT > 0) {
          w.chinFlashT = Math.max(0, w.chinFlashT - dt);
          const on = w.chinFlashT > 0;
          for (let cf = 0; cf < w.chinFlashes.length; cf++) w.chinFlashes[cf].visible = on;
        }

        w.fireCD -= dt;
        if (w.fireCD <= 0 && (hasAirTarget || hasGroundTarget)) {
          w.fireCD = 1.05 + this.rnd() * 0.85;
          w.chinFlashT = 0.12;
          w.group.updateMatrixWorld(true);

          for (let m = 0; m < w.chinMuzzles.length; m++) {
            w.chinMuzzles[m].getWorldPosition(_v1);
            _v2.set(
              _v7.x + (this.rnd() - 0.5) * 9,
              _v7.y + (this.rnd() - 0.5) * 7,
              _v7.z + (this.rnd() - 0.5) * 9,
            ).sub(_v1);
            const dist = _v2.length();
            const spd = 440;
            _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
            this.spawnVisualBolt(
              _v1,
              _v2,
              'empire',
              hasGroundTarget,
              hasAirTarget ? 6 : 0,
              0xff2e24,
              Math.min(1.6, dist / spd + 0.15),
              16,
              2.2,
            );
          }
          if (playerShip && w.pos.distanceToSquared(playerShip.pos) < 260 * 260) {
            this.extAudio.tieLaser ? this.extAudio.tieLaser(w.objRef.pos) : this.extAudio.atatLaser?.(w.objRef.pos);
          }
        }
      } else if (w.fallT > 0 && w.fallT < 1) {
        w.fallT = Math.min(1, w.fallT + dt * 0.72);
        if (w.rig) {
          w.group.position.copy(w.pos);
          w.rig.update({
            walkPhase: w.walkPhase,
            strideAmp: 0,
            headYaw: w.headYaw,
            headPitch: w.headPitch,
            collapse: w.fallT,
            collapseDir: w.fallDir,
          });
        } else {
          const ease = w.fallT * w.fallT;
          w.group.rotation.z = w.fallDir * ease * 1.24;
          w.group.rotation.x = ease * 0.25;
          w.group.position.y = w.pos.y - ease * 4.4;
        }
      }
    }
  }

  private buildScarifAtActWalker(
    parent: THREE.Group,
    name: string,
    x: number,
    z: number,
    yaw: number,
    idx: number,
  ): void {
    const reefFloorY = Math.max(-3.6, Math.min(-1.8, scarifHeightAt(x, z)));
    const walker = new THREE.Group();
    walker.position.set(x, reefFloorY, z);
    walker.rotation.order = 'YXZ';
    walker.rotation.y = yaw;

    // Rescaled taller/leggier Rogue One AT-ACT proportions with 14-bone GPU skinning!
    const sx = 1.26;
    const sy = 1.48;
    const sz = 1.38;
    const headSkin: AtAtHeadSkin | null = null;
    const gpuRig = createAtAtRig({ isAtAct: true });
    if (gpuRig) {
      gpuRig.root.scale.set(sx, sy, sz);
      walker.add(gpuRig.root);
    }

    // 4 turquoise reef water-wake foam rings aligned to atat.glb's exact 4 foot/leg waterline positions!
    const foamMat = new THREE.MeshBasicMaterial({
      color: 0xe6ffff,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const footWaterCoords: [number, number][] = [
      [-4.11 * sx, 6.32 * sz],
      [4.11 * sx, 4.40 * sz],
      [-4.10 * sx, -13.93 * sz],
      [4.11 * sx, -15.87 * sz],
    ];
    const wakeRings: THREE.Mesh[] = [];
    const waterSurfaceLocalY = -reefFloorY + 0.16;
    for (const [lx, lz] of footWaterCoords) {
      const splash = new THREE.Mesh(new THREE.RingGeometry(2.9, 6.4, 18).rotateX(-Math.PI / 2), foamMat);
      splash.position.set(lx, waterSurfaceLocalY, lz);
      walker.add(splash);
      wakeRings.push(splash);
    }

    const chinFlashMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0xff3b2e,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const chinFlashes: THREE.Sprite[] = [];
    for (const s of [-1, 1]) {
      const sp = new THREE.Sprite(chinFlashMat);
      sp.position.set(s * 2.5, 42.0, 29.0);
      sp.scale.set(9.0, 9.0, 1);
      sp.visible = false;
      walker.add(sp);
      chinFlashes.push(sp);
    }

    parent.add(walker);

    const wEntry: (typeof this.scarifAtActs)[number] = {
      group: walker,
      gpuRig,
      headSkin,
      chinFlashes,
      wakeRings,
      chinFlashT: 0,
      basePos: new THREE.Vector3(x, reefFloorY, z),
      baseYaw: yaw,
      headYaw: 0,
      headPitch: 0.10,
      walkPhase: idx * 2.1,
      alive: true,
      fallT: 0,
      fallMode: 'explode',
      fallStage: 0,
      legSkin: null,
      towK: 0,
      towed: false,
      fallDir: idx % 2 === 0 ? 1 : -1,
      objRef: null as unknown as AssaultObjective,
    };

    const obj = this.createObjective(
      'scarif',
      `scarif-atact-${idx + 1}`,
      name,
      'empire',
      new THREE.Vector3(x, reefFloorY + 44, z),
      25,
      480,
      walker,
      [],
      [],
      () => {
        this.startWalkerFall(wEntry);
        for (const cf of wEntry.chinFlashes) cf.visible = false;
        for (const r of wEntry.wakeRings) r.visible = false;
        // Massive turquoise reef splash as the 60m AT-ACT collapses into the lagoon!
        _v5.set(x, 1.5, z);
        this.game.fx.burst(_v5, 0xadfdf6, 48, 28, { life: 1.1, gravity: 14, up: 18, drag: 1.1 });
      },
      'gcw',
      8,
    );
    wEntry.objRef = obj;
    this.scarifAtActs.push(wEntry);

    this.mapColliders.scarif.push({
      pos: new THREE.Vector3(x, reefFloorY + 32, z),
      radius: 26,
      kind: 'box',
      hx: 8.8,
      hy: 32,
      hz: 24,
      yaw,
      aliveCheck: () => wEntry.alive,
    });
  }

  private getScarifAtActMuzzleWorld(
    w: (typeof this.scarifAtActs)[number],
    side: number,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    if (w.gpuRig) {
      return w.gpuRig.getMuzzleWorld(side < 0 ? -1 : side > 0 ? 1 : 0, out);
    }
    if (w.headSkin) {
      const totalPitch = 0.98 + w.headPitch;
      const rx = side * 1.9;
      const ry = 11.1 - w.headSkin.pivotY;
      const rz = 25.8 - w.headSkin.pivotZ;
      const cp = Math.cos(totalPitch);
      const sp = Math.sin(totalPitch);
      const py = ry * cp - rz * sp;
      const pz = ry * sp + rz * cp;
      const cy = Math.cos(w.headYaw);
      const sy = Math.sin(w.headYaw);
      out.set(
        rx * cy + pz * sy,
        py + w.headSkin.pivotY,
        -rx * sy + pz * cy + w.headSkin.pivotZ,
      );
      w.headSkin.mesh.updateMatrixWorld(true);
      out.applyMatrix4(w.headSkin.mesh.matrixWorld);
      return out;
    }
    return out.set(w.basePos.x + side * 2.5, w.basePos.y + 42, w.basePos.z + 24);
  }

  private updateScarif(dt: number): void {
    this.scarifShieldHitCD = Math.max(0, this.scarifShieldHitCD - dt);
    this.scarifShieldToastCD = Math.max(0, this.scarifShieldToastCD - dt);

    if (this.scarifRadarDish) {
      // Subtle dish alignment tracking toward the Orbital Shield Gate (keeps iconic angled Rogue One profile)
      this.scarifRadarDish.rotation.y = Math.sin(this.elapsed * 0.22) * 0.08;
    }
    if (this.scarifPlanetaryShieldUniforms) {
      this.scarifPlanetaryShieldUniforms.uTime.value = this.elapsed;
      this.scarifPlanetaryShieldUniforms.uCameraPos.value.copy(this.game.camera.position);
    }
    if (!this.scarifShieldActive) {
      // Burning wreckage smoke & sparks rising from the blown-up Orbital Shield Gate
      this.scarifGateWreckSmokeAcc += dt;
      if (this.scarifGateWreckSmokeAcc >= 0.24) {
        this.scarifGateWreckSmokeAcc = 0;
        const ang = this.rnd() * Math.PI * 2;
        _v1.set(Math.cos(ang) * 725, SCARIF_SHIELD_Y + 60, -240 + Math.sin(ang) * 625);
        this.game.fx.burst(_v1, 0x262a32, 4, 10, { life: 1.6, gravity: 0, drag: 0.9 });
        this.game.fx.burst(_v1, 0xff7824, 3, 13, { life: 0.72, gravity: 0, drag: 1.3 });
      }
    }
    if (this.scarifShieldGateRing) {
      this.scarifShieldGateRing.rotation.z += dt * 0.14;
      const mat = this.scarifShieldGateRing.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.24 + Math.sin(this.elapsed * 2.4) * 0.07;
    }
    if (this.scarifClouds) {
      this.scarifClouds.rotation.y += dt * 0.008;
    }
    if (this.scarifOceanUniforms) {
      this.scarifOceanUniforms.uTime.value = this.elapsed;
      this.scarifOceanUniforms.uCameraPos.value.copy(this.game.camera.position);
    }
    // Blinking red warning beacons around the Citadel mid-tower platform ring
    for (let i = 0; i < this.scarifBeaconMats.length; i++) {
      const pulse = Math.sin(this.elapsed * 4.5 + i * 1.05) > 0.15;
      this.scarifBeaconMats[i].color.setHex(pulse ? 0xff2c22 : 0x551210);
    }
    // Heavy patrolling reef stride, live articulated atat.glb head tracking & twin chin-cannon fire for the 2 orange AT-ACT Cargo Walkers!
    if (this.era === 'gcw') {
      const playerShip = this.game.activeShip;
      const trackPlayer =
        !this.scarifShieldActive &&
        this.playerFaction === 'alliance' &&
        playerShip &&
        playerShip.state === 'flying' &&
        playerShip.pos.y < 560;

      for (let i = 0; i < this.scarifAtActs.length; i++) {
        const w = this.scarifAtActs[i];
        if (w.alive) {
          w.walkPhase += dt * 1.05 * (1 - w.towK * 0.9);
          const bob = w.gpuRig ? 0 : Math.abs(Math.sin(w.walkPhase * 2)) * 0.52;
          w.group.position.set(w.basePos.x, w.basePos.y + bob, w.basePos.z);
          if (w.gpuRig) {
            w.group.rotation.set(0, w.baseYaw, 0);
          } else {
            w.group.rotation.set(
              Math.sin(w.walkPhase * 2) * 0.018,
              w.baseYaw,
              Math.sin(w.walkPhase) * 0.022 + Math.sin(this.elapsed * 7.5) * 0.034 * w.towK,
            );
          }

          for (let r = 0; r < w.wakeRings.length; r++) {
            const pulse = 1.0 + Math.sin(w.walkPhase * 2.4 + r * 1.57) * 0.14;
            w.wakeRings[r].position.y = -w.basePos.y - bob + 0.16;
            w.wakeRings[r].scale.set(pulse, 1, pulse);
          }

          let wantYaw = Math.sin(this.elapsed * 0.45 + i * 1.9) * 0.36;
          let wantPitch = 0.08 + Math.cos(this.elapsed * 0.35 + i) * 0.05;
          if (trackPlayer && playerShip) {
            const dx = playerShip.pos.x - w.basePos.x;
            const dy = playerShip.pos.y - (w.basePos.y + 44);
            const dz = playerShip.pos.z - w.basePos.z;
            const hDist = Math.max(12, Math.hypot(dx, dz));
            let relYaw = Math.atan2(dx, dz) - w.baseYaw;
            while (relYaw > Math.PI) relYaw -= Math.PI * 2;
            while (relYaw < -Math.PI) relYaw += Math.PI * 2;
            if (Math.abs(relYaw) < 0.85 && hDist < 680) {
              wantYaw = clamp(relYaw, -0.58, 0.58);
              wantPitch = clamp(-Math.atan2(dy, hDist), -0.26, 0.32);
            }
          }
          w.headYaw = lerp(w.headYaw, wantYaw, Math.min(1, dt * 2.6));
          w.headPitch = lerp(w.headPitch, wantPitch, Math.min(1, dt * 2.6));
          if (w.gpuRig) {
            w.gpuRig.update({
              walkPhase: w.walkPhase,
              strideAmp: 0.72 * (1 - w.towK * 0.85),
              headYaw: w.headYaw,
              headPitch: w.headPitch,
              towCinch: w.towK,
            });
          } else if (w.headSkin) {
            this.applyAtAtHeadPose(w.headSkin, w.headYaw, w.headPitch);
          }

          if (w.chinFlashT > 0) {
            w.chinFlashT = Math.max(0, w.chinFlashT - dt);
            const flashOn = w.chinFlashT > 0;
            const flashScale = 6.0 + (w.chinFlashT / 0.16) * 6.0;
            w.group.updateMatrixWorld(true);
            for (let cf = 0; cf < w.chinFlashes.length; cf++) {
              w.chinFlashes[cf].visible = flashOn;
              w.chinFlashes[cf].scale.set(flashScale, flashScale, 1);
              if (flashOn && (w.gpuRig || w.headSkin)) {
                this.getScarifAtActMuzzleWorld(w, cf === 0 ? -1 : 1, _v5);
                w.group.worldToLocal(_v5);
                w.chinFlashes[cf].position.copy(_v5);
              }
            }
          }
        } else if (w.fallT > 0 && w.fallT < 1) {
          this.animateWalkerFall(w, w.basePos, w.baseYaw, dt);
        }
      }
      this.updateGroundAtStWalkers(this.scarifAtSts, dt);
    }

    // 4-Stage Orbit-to-Atmosphere Descent Toasts + Physical Upper-Atmosphere Reentry Ionization & Cloud-Deck Vapor FX!
    const camPos = this.game.camera.position;
    const activeShip = this.game.activeShip;
    const alt = activeShip?.pos.y ?? camPos.y;
    const newZone = alt > 2180 ? 3 : alt > 1360 ? 2 : alt > 480 ? 1 : 0;
    if (newZone !== this.scarifSpaceZone) {
      if (newZone === 3 && this.scarifSpaceZone < 3) {
        this.game.hud?.toast('Scarif High Orbit - Capital Fleet Battle', '#70e8ff');
      } else if (newZone === 2 && this.scarifSpaceZone === 3) {
        this.game.hud?.toast('Entering Scarif Upper Atmosphere', '#ffbe68');
      } else if (newZone === 2 && this.scarifSpaceZone < 2) {
        this.game.hud?.toast('Climbing Through Upper Atmosphere Toward Shield Gate', '#88f0ff');
      } else if (newZone === 1 && this.scarifSpaceZone > 1) {
        this.game.hud?.toast('Breaking Through Stratospheric Cloud Decks', '#9ce8ff');
      } else if (newZone === 0 && this.scarifSpaceZone > 0) {
        this.game.hud?.toast('Scarif Tropical Archipelago - Citadel Sector', '#54f0d0');
      }
      this.scarifSpaceZone = newZone;
    }

    if (activeShip && activeShip.state === 'flying') {
      const fwd = activeShip.forward;
      const spd = activeShip.speed;
      // 1. Upper-Atmosphere Reentry Plasma & Compression Streaks (diving steeply across y = 1180..2060 m!)
      if (alt > 1180 && alt < 2060 && fwd.y < -0.22 && spd > 95) {
        const entryIntensity = clamp((-fwd.y - 0.20) * 1.65, 0.15, 1.0) * clamp((spd - 85) / 130, 0.25, 1.0);
        const bandEnv = Math.sin(clamp((alt - 1180) / 880, 0, 1) * Math.PI);
        const strength = entryIntensity * (0.35 + 0.65 * bandEnv);
        this.scarifReentryAcc += dt * (22 + strength * 48);
        const right = _v4.set(-1, 0, 0).applyQuaternion(activeShip.q);
        while (this.scarifReentryAcc >= 1) {
          this.scarifReentryAcc -= 1;
          for (const side of [-1, 1]) {
            _v3.copy(activeShip.pos)
              .addScaledVector(fwd, 3.8 + (this.rnd() - 0.5) * 2.5)
              .addScaledVector(right, side * (3.2 + this.rnd() * 2.6));
            this.game.fx.burst(_v3, this.rnd() < 0.68 ? 0xff9e42 : 0x9ef4ff, 2, 10 + strength * 14, {
              life: 0.22 + strength * 0.14,
              gravity: 0,
              drag: 2.2,
            });
          }
        }
        if (strength > 0.35) {
          this.game.input?.rumble(45, strength * 0.14, strength * 0.22);
        }
      }

      // 2. Cloud-Punch Vapor Wisps when descending/climbing through the Stratospheric (1060..1360 m) or Lower Cumulus (460..730 m) Cloud Decks
      const inHighClouds = alt > 1060 && alt < 1360;
      const inLowClouds = alt > 460 && alt < 730;
      if ((inHighClouds || inLowClouds) && !this.game.isMobileGraphics && spd > 70) {
        this.scarifCloudMistAcc += dt * 16;
        const right = _v4.set(-1, 0, 0).applyQuaternion(activeShip.q);
        while (this.scarifCloudMistAcc >= 1) {
          this.scarifCloudMistAcc -= 1;
          _v3.copy(activeShip.pos)
            .addScaledVector(fwd, 7.0)
            .addScaledVector(right, (this.rnd() - 0.5) * 14);
          _v3.y += (this.rnd() - 0.5) * 5;
          this.game.fx.smoke(_v3, null, 1, {
            color: 0xeef8ff,
            life: 0.45,
            startSize: 2.4,
            endSize: 6.8,
            opacity: 0.20,
            spread: 3.5,
          });
        }
      }
    }

    // Ground combat fire: AT-ACT walkers firing twin heavy chin laser cannons across the tropical beachhead once planetary shield is breached
    if (!this.scarifShieldActive && this.era === 'gcw') {
      this.scarifGroundFireCD -= dt;
      if (this.scarifGroundFireCD <= 0 && this.scarifAtActs.length > 0) {
        this.scarifGroundFireCD = 0.72 + this.rnd() * 0.52;
        const aliveActs = this.scarifAtActs.filter((a) => a.alive);
        if (aliveActs.length > 0) {
          const w = aliveActs[Math.floor(this.rnd() * aliveActs.length)];
          w.chinFlashT = 0.16;
          w.group.updateMatrixWorld(true);
          const fwdX = Math.sin(w.baseYaw + w.headYaw);
          const fwdZ = Math.cos(w.baseYaw + w.headYaw);
          const aimX = w.basePos.x + fwdX * 260 + (this.rnd() - 0.5) * 90;
          const aimY = 28 + this.rnd() * 115;
          const aimZ = w.basePos.z + fwdZ * 260 + (this.rnd() - 0.5) * 90;
          for (const side of [-1, 1]) {
            this.getScarifAtActMuzzleWorld(w, side, _v1);
            _v2.set(aimX + side * 2.2, aimY, aimZ).sub(_v1);
            const dist = _v2.length();
            const spd = 430;
            _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
            this.spawnVisualBolt(_v1, _v2, 'empire', true, 0, 0xff3b2c, dist / spd, 24, 3.2);
          }
          if (this.game.activeShip && w.basePos.distanceToSquared(this.game.activeShip.pos) < 340 * 340) {
            this.getScarifAtActMuzzleWorld(w, 0, _v1);
            this.extAudio.atatLaser?.(_v1);
          }
        }
      }
    }

    // Orbital Space Capital Fleet Broadsides between the 2 Imperial Star Destroyers & MC80 Profundity / CR90s at y ~ 2,650 m!
    this.scarifBroadsideCD -= dt;
    if (this.scarifBroadsideCD <= 0) {
      this.scarifBroadsideCD = 0.16 + this.rnd() * 0.16;
      const isdFiring = this.rnd() < 0.52;
      if (isdFiring) {
        const sx = this.rnd() < 0.5 ? -720 : 740;
        _v1.set(sx + (this.rnd() - 0.5) * 180, 2660 + (this.rnd() - 0.5) * 75, -890 + (this.rnd() - 0.5) * 200);
        _v2.set((this.rnd() - 0.5) * 560, 2640 + (this.rnd() - 0.5) * 85, 860 + (this.rnd() - 0.5) * 200).sub(_v1);
      } else {
        _v1.set((this.rnd() - 0.5) * 520, 2650 + (this.rnd() - 0.5) * 80, 880 + (this.rnd() - 0.5) * 190);
        const tx = this.rnd() < 0.5 ? -720 : 740;
        _v2.set(tx + (this.rnd() - 0.5) * 190, 2665 + (this.rnd() - 0.5) * 75, -890 + (this.rnd() - 0.5) * 200).sub(_v1);
      }
      const dist = _v2.length();
      const spd = 680;
      _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
      const col = isdFiring ? 0x36ff64 : 0xff3c30;
      this.spawnVisualBolt(_v1, _v2, isdFiring ? 'empire' : 'alliance', true, 0, col, dist / spd, 38, 4.8);
    }
  }

  // ==========================================================================
  // MAP 4: KAMINO TIPOCA CITY (Stormy Ocean, Animated 3D Waves & Water FX)
  // ==========================================================================

  private buildKaminoMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-kamino';
    this.mapGroups.kamino = g;
    this.group.add(g);

    const rnd = mulberry32(200205);
    const mob = this.game.input.isMobile;

    // 1. Photorealistic Volumetric-Layered Storm Overcast Sky Dome (zero floating 3D sphere blobs!)
    const kaminoCloudFlash = { value: 0.0 };
    const skyTimeUniform = { value: 0.0 };
    const skyStrikeDirUniform = { value: new THREE.Vector3(-0.28, 0.86, -0.42).normalize() };
    this.kaminoCloudLightningUniform = kaminoCloudFlash;
    this.kaminoSkyTimeUniform = skyTimeUniform;
    this.kaminoSkyStrikeDirUniform = skyStrikeDirUniform;
    this.kaminoStrikeTargets = [];

    this.kaminoSkyDome = new THREE.Mesh(
      new THREE.SphereGeometry(4200, 64, 40),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTime: skyTimeUniform,
          uLightning: kaminoCloudFlash,
          uStrikeDir: skyStrikeDirUniform,
        },
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uLightning;
          uniform vec3 uStrikeDir;
          varying vec3 vDir;
          ${SA_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float y = d.y;

            vec3 zenith   = vec3(0.008, 0.015, 0.024);
            vec3 midStorm = vec3(0.024, 0.042, 0.062);
            vec3 mistHorz = mix(vec3(0.035, 0.067, 0.102), vec3(0.118, 0.239, 0.345), uLightning * 0.56);
            vec3 nadirSea = vec3(0.004, 0.008, 0.014);

            if (y < 0.0) {
              vec3 below = mix(mistHorz, nadirSea, clamp(-y * 3.8, 0.0, 1.0));
              gl_FragColor = vec4(below, 1.0);
              return;
            }

            vec3 col = mix(mistHorz, mix(midStorm, zenith, smoothstep(0.06, 0.72, y)), smoothstep(0.0, 0.14, y));

            // Dramatic domain-warped brooding storm cloud canopy reaching down behind Tipoca spires (Ref Image 3!)
            vec2 uvMacro = (d.xz / (y + 0.11)) * 0.24 + vec2(uTime * 0.008, -uTime * 0.005);
            float nMacro = saFbm2(uvMacro);
            vec2 warp = vec2(nMacro - 0.5, 0.5 - nMacro) * 0.55;
            vec2 uvBillow = (d.xz / (y + 0.15)) * 0.56 + warp + vec2(-uTime * 0.013, uTime * 0.009);
            vec2 uvDetail = (d.xz / (y + 0.21)) * 1.30 - warp * 0.7 + vec2(uTime * 0.019, -uTime * 0.014);
            float nBillow = saFbm2(uvBillow + vec2(3.7, -1.9));
            float nDetail = saFbm2(uvDetail + vec2(-2.3, 4.1));

            // Remap tight [0.35..0.64] fBm range into high-contrast thunderheads & backlit storm breaks
            float mContrast = smoothstep(0.35, 0.63, nMacro);
            float bContrast = smoothstep(0.36, 0.64, nBillow);
            float dContrast = smoothstep(0.37, 0.65, nDetail);
            float deckFade  = smoothstep(0.004, 0.075, y);

            vec3 squallDark = vec3(0.005, 0.009, 0.015);
            vec3 cloudMid   = vec3(0.044, 0.076, 0.105);
            vec3 cloudBreak = vec3(0.145, 0.225, 0.285);

            col = mix(col, cloudMid, smoothstep(0.22, 0.76, mContrast * 0.5 + bContrast * 0.5) * deckFade * 0.92);
            col = mix(col, squallDark, smoothstep(0.38, 0.84, mContrast * 0.68 + (1.0 - bContrast) * 0.32) * deckFade * 0.94);
            float fissure = smoothstep(0.48, 0.88, bContrast * 0.62 + dContrast * 0.38) * (1.0 - smoothstep(0.45, 0.80, mContrast));
            col = mix(col, cloudBreak, fissure * deckFade * 0.88);

            // Distant diagonal rain-sheet curtains sweeping across the storm horizon (illuminated brightly on flash!)
            float rainVeil = saNoise2(vec2(atan(d.z, d.x) * 24.0 + y * 10.0 + uTime * 0.35, y * 14.0));
            col += vec3(0.018 + uLightning * 0.22, 0.032 + uLightning * 0.36, 0.048 + uLightning * 0.48) * rainVeil * (1.0 - smoothstep(0.02, 0.28, y)) * 0.55;

            // Localized thunderhead epicenter blaze + global sheet-lightning cloud scatter
            float epicDot = max(dot(d, normalize(uStrikeDir)), 0.0);
            float epicCore = pow(epicDot, 8.0);
            float epicHalo = pow(epicDot, 2.5);
            float sheet = (0.18 + 0.82 * fissure) * deckFade;
            col += vec3(0.15, 0.31, 0.47) * uLightning * (0.14 + sheet * 0.50);
            col += vec3(0.32, 0.62, 0.88) * uLightning * (epicHalo * 0.36 + epicCore * 0.50 * (0.4 + 0.6 * bContrast)) * deckFade;

            // Dark storm-horizon mist tie-in matching ocean fog color seamlessly (zero horizon seam)
            col = mix(mistHorz, col, smoothstep(0.0, 0.065, y));
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    this.kaminoSkyDome.renderOrder = -12;
    g.add(this.kaminoSkyDome);

    // 2. Organic Branching 11-Dome Interconnected Tipoca City Network (Reference Images 1, 2 & 3!)
    // Deck heights sit at y = 16..27 m while monster storm swells surge to +28..+31 m and drop to -26 m,
    // allowing giant waves to crash across connecting skybridges and partially submerge lower saucer domes!
    type TipocaArch = 'hub' | 'spire' | 'neck' | 'bridge_tower';
    interface TipocaPlatformSpec {
      x: number;
      z: number;
      deckY: number;
      r: number;
      arch: TipocaArch;
      towerH: number;
      owner?: AssaultFaction;
      id?: string;
      objName?: string;
    }
    const platforms: TipocaPlatformSpec[] = [
      // Central concourse & Northern / Western branching arms (Empire / CIS defensive sector)
      { x: 0, z: -15, deckY: 17, r: 78, arch: 'hub', towerH: 18 },
      { x: -22, z: -215, deckY: 22, r: 74, arch: 'spire', towerH: 76, owner: 'empire', id: 'kamino-imp-north', objName: 'Tipoca North Command Spire' },
      { x: -212, z: -152, deckY: 16, r: 68, arch: 'neck', towerH: 50 },
      { x: -376, z: -204, deckY: 11, r: 56, arch: 'hub', towerH: 14 },
      { x: -252, z: 36, deckY: 20, r: 72, arch: 'spire', towerH: 68, owner: 'empire', id: 'kamino-imp-west', objName: 'Tipoca West Cloning Spire' },
      { x: 176, z: -220, deckY: 15, r: 62, arch: 'hub', towerH: 16 },
      { x: 196, z: -24, deckY: 21, r: 74, arch: 'bridge_tower', towerH: 54, owner: 'empire', id: 'kamino-imp-east', objName: 'Tipoca East Flight Control' },
      // Southern & South-Eastern branching arms (Alliance / Republic sector)
      { x: 226, z: 168, deckY: 20, r: 76, arch: 'spire', towerH: 72, owner: 'alliance', id: 'kamino-all-se', objName: 'South-East Cloning Spire' },
      { x: 18, z: 188, deckY: 17, r: 82, arch: 'hub', towerH: 20, owner: 'alliance', id: 'kamino-all-south', objName: 'South Grand Cloning Hub' },
      { x: -176, z: 214, deckY: 15, r: 66, arch: 'neck', towerH: 46, owner: 'alliance', id: 'kamino-all-sw', objName: 'South-West Sensor Tower' },
      { x: 42, z: 362, deckY: 11, r: 58, arch: 'hub', towerH: 14 },
    ];

    const domeUniformVecs = platforms.map((p) => new THREE.Vector3(p.x, p.z, p.r));

    // 3. Colossal Animated 3D Planetary Storm Wave Mesh (100% GPU Vertex-Shader Displacement, Zero Per-Frame CPU Uploads!)
    const waveSegs = this.game.isQualityGraphics ? 168 : (mob || this.game.isMobileGraphics) ? 68 : 112;
    const waveGeo = new THREE.PlaneGeometry(3400, 3400, waveSegs, waveSegs);
    waveGeo.rotateX(-Math.PI / 2);

    const kaminoUniforms = {
      uTime: { value: 0 },
      uLightning: { value: 0 },
      uSunDir: { value: new THREE.Vector3(-0.35, 0.56, -0.75).normalize() },
      uFogColor: { value: new THREE.Color(0x09111a) },
      uCameraPos: { value: new THREE.Vector3() },
      uLightningPos: { value: new THREE.Vector3(0, 120, -215) },
      uTipocaDomes: { value: domeUniformVecs },
    };
    this.kaminoOceanUniforms = kaminoUniforms;

    const waveMat = new THREE.ShaderMaterial({
      uniforms: kaminoUniforms,
      vertexShader: `
        uniform float uTime;
        uniform vec3 uCameraPos;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vWaveY;
        varying float vDist;
        void main() {
          vec3 pos = position;
          float x = pos.x;
          float z = pos.z;

          float a0 = (x * 0.86 + z * 0.51) * 0.0076 + uTime * 0.86 + 0.2;
          float a1 = (x * -0.42 + z * 0.91) * 0.0118 + uTime * 1.16 + 1.7;
          float a2 = (x * 0.35 + z * -0.94) * 0.0200 + uTime * 1.68 + 3.1;
          float a3 = (x * -0.92 + z * -0.39) * 0.0340 + uTime * 2.32 + 4.6;

          float s0 = sin(a0), c0 = cos(a0);
          float s1 = sin(a1), c1 = cos(a1);
          float s2 = sin(a2), c2 = cos(a2);
          float s3 = sin(a3), c3 = cos(a3);

          float h = 15.8 * (s0 + 0.16 * (s0 * s0 - 0.5))
                  +  9.4 * (s1 + 0.16 * (s1 * s1 - 0.5))
                  +  5.0 * (s2 + 0.16 * (s2 * s2 - 0.5))
                  +  2.5 * (s3 + 0.16 * (s3 * s3 - 0.5));

          float d0 = 15.8 * 0.0076 * c0 * (1.0 + 0.32 * s0);
          float d1 =  9.4 * 0.0118 * c1 * (1.0 + 0.32 * s1);
          float d2 =  5.0 * 0.0200 * c2 * (1.0 + 0.32 * s2);
          float d3 =  2.5 * 0.0340 * c3 * (1.0 + 0.32 * s3);

          float dhdx = d0 * 0.86 + d1 * -0.42 + d2 * 0.35 + d3 * -0.92;
          float dhdz = d0 * 0.51 + d1 *  0.91 + d2 * -0.94 + d3 * -0.39;

          pos.y = h;
          vec3 localN = normalize(vec3(-dhdx, 1.0, -dhdz));
          vec4 wp = modelMatrix * vec4(pos, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * localN);
          vWaveY = h;
          vDist = length(wp.xyz - uCameraPos);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uLightning;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform vec3 uCameraPos;
        uniform vec3 uLightningPos;
        uniform vec3 uTipocaDomes[11];
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vWaveY;
        varying float vDist;

        float hashK(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float noiseK(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hashK(i), hashK(i + vec2(1.0, 0.0)), f.x),
            mix(hashK(i + vec2(0.0, 1.0)), hashK(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float fbmStorm(vec2 p, float t) {
          mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
          float v = 0.0;
          float a = 0.52;
          p += vec2(t * 0.55, -t * 0.38);
          for (int i = 0; i < 4; i++) {
            v += a * noiseK(p);
            p = rot * p * 2.05 + vec2(-t * 0.24, t * 0.21);
            a *= 0.48;
          }
          return v;
        }

        void main() {
          vec2 xz = vWorldPos.xz;
          float distFade = 1.0 - smoothstep(280.0, 1750.0, vDist);

          float e = 1.8;
          float h0 = fbmStorm(xz * 0.042, uTime);
          float hx = fbmStorm((xz + vec2(e, 0.0)) * 0.042, uTime);
          float hz = fbmStorm((xz + vec2(0.0, e)) * 0.042, uTime);
          float s = 0.78 * (0.22 + 0.78 * distFade);
          vec3 N = normalize(vNormalW + vec3((h0 - hx) * s, 0.0, (h0 - hz) * s));
          vec3 V = normalize(uCameraPos - vWorldPos);
          vec3 L = normalize(uSunDir);

          // Deep, ominous abyssal black-navy storm troughs -> dark brooding steel-slate crests (Ref Images 1, 2 & 3!)
          vec3 colTrough = vec3(0.0022, 0.0048, 0.0085);
          vec3 colMid    = vec3(0.0058, 0.0118, 0.0188);
          vec3 colCrest  = vec3(0.0145, 0.0280, 0.0410);

          float hNorm = clamp((vWaveY + 28.0) / 60.0, 0.0, 1.0);
          vec3 waterCol = mix(colTrough, colMid, smoothstep(0.14, 0.66, hNorm));
          float sss = pow(clamp(hNorm, 0.0, 1.0), 2.8) * (0.35 + 0.65 * max(dot(N, L), 0.0));
          waterCol = mix(waterCol, colCrest, sss * 0.58);

          // Thin wind-torn spindrift streaks strictly on razor-sharp breaking crests & violent stilt impacts
          float steep = clamp(1.0 - vNormalW.y, 0.0, 1.0);
          float crestBand = smoothstep(20.0, 32.5, vWaveY);
          float foamNoise = fbmStorm(xz * 0.075, uTime * 1.18);
          float foamFine  = fbmStorm(xz * 0.18 + vec2(3.1, -2.4), uTime * 1.48);
          float wispyNoise = foamNoise * 0.52 + foamFine * 0.48;
          float foamMask = clamp(crestBand * smoothstep(0.54, 0.78, wispyNoise + steep * 0.65), 0.0, 1.0);

          // Subtle broken storm whitewater churning around vertical stilt pilings + shimmering Tipoca observation gallery reflections on the dark swells!
          float structFoam = 0.0;
          float tipocaWinRefl = 0.0;
          for (int di = 0; di < 11; di++) {
            vec3 dm = uTipocaDomes[di];
            float dd = length(xz - dm.xy);
            float outerStiltBand = exp(-pow((dd - dm.z * 0.64) / 5.5, 2.0));
            float innerStiltBand = exp(-pow((dd - dm.z * 0.28) / 4.5, 2.0));
            float rimCrash = exp(-pow((dd - dm.z * 0.97) / 8.5, 2.0)) * smoothstep(14.0, 25.0, vWaveY);
            structFoam = max(structFoam, (outerStiltBand * 0.70 + innerStiltBand * 0.50) * 0.62 + rimCrash * 0.85);
            // Wet ocean reflection ring from each saucer dome's glowing cyan-white perimeter windows
            float galleryBand = exp(-pow((dd - dm.z * 1.06) / 26.0, 2.0));
            tipocaWinRefl += galleryBand;
          }
          float brokenSpray = smoothstep(0.55, 0.82, wispyNoise);
          foamMask = clamp(max(foamMask, structFoam * brokenSpray), 0.0, 1.0);

          vec3 foamCol = mix(vec3(0.13, 0.18, 0.22), vec3(0.56, 0.78, 0.92), 0.18 + 0.82 * uLightning);
          waterCol = mix(waterCol, foamCol, foamMask * 0.54);

          float ndv = max(dot(N, V), 0.0);
          float fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 4.8);
          vec3 stormSky = mix(vec3(0.007, 0.013, 0.021), vec3(0.025, 0.043, 0.062), pow(1.0 - ndv, 1.7));
          vec3 lightningSky = vec3(0.22, 0.44, 0.64);
          vec3 reflSky = mix(stormSky, lightningSky, clamp(uLightning * 0.88, 0.0, 1.0));
          vec3 col = mix(waterCol, reflSky, clamp(fresnel * (0.62 + 0.26 * uLightning), 0.0, 0.80));
          // Shimmering cyan-white Tipoca City window reflections dancing across the dark storm waves
          float waveRippleGlint = smoothstep(0.32, 0.85, wispyNoise + abs(N.x + N.z) * 0.65);
          col += vec3(0.12, 0.34, 0.48) * clamp(tipocaWinRefl, 0.0, 1.4) * waveRippleGlint * fresnel * 0.62;

          vec3 H = normalize(L + V);
          float ndh = max(dot(N, H), 0.0);
          float specSharp = pow(ndh, 210.0) * (0.34 + uLightning * 1.15);
          float specBroad = pow(ndh, 36.0) * (0.032 + uLightning * 0.15);
          vec3 specCol = mix(vec3(0.36, 0.50, 0.62), vec3(0.82, 0.94, 1.0), uLightning);
          col += specCol * (specSharp + specBroad) * (1.0 - foamMask * 0.45);

          // Direct radial wave reflection pool directly beneath the struck Tipoca dome or hovering capital ship!
          vec3 toBolt = vec3(uLightningPos.x - vWorldPos.x, max(45.0, uLightningPos.y + 85.0), uLightningPos.z - vWorldPos.z);
          float boltDistXZ = length(uLightningPos.xz - xz);
          float boltFalloff = exp(-boltDistXZ * 0.0038);
          vec3 Lb = normalize(toBolt);
          vec3 Hb = normalize(Lb + V);
          float boltSpec = pow(max(dot(N, Hb), 0.0), 54.0) * 0.78 + pow(max(dot(N, Hb), 0.0), 10.0) * 0.14;
          col += vec3(0.54, 0.84, 1.0) * uLightning * boltFalloff * (boltSpec + foamMask * 0.22);
          col += waterCol * vec3(0.16, 0.30, 0.46) * uLightning * 0.50;

          // Match kaminoSkyDome's exact dynamic lightning horizon mist color so distant waves dissolve with zero seam!
          vec3 dynStormFog = mix(vec3(0.035, 0.067, 0.102), vec3(0.118, 0.239, 0.345), uLightning * 0.56);
          float fogFactor = smoothstep(260.0, 1360.0, vDist);
          col = mix(col, dynStormFog, fogFactor);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      fog: false,
    });
    const waveMesh = new THREE.Mesh(waveGeo, waveMat);
    waveMesh.frustumCulled = false;
    this.kaminoWaveGeo = waveGeo;
    this.kaminoWaveMesh = waveMesh;
    g.add(waveMesh);

    // 4. Tipoca City Multi-Stilt Saucers, Hyperbolic Spire Towers & Wide Covered Skybridges
    const tipocaTex = getTipocaHullTextures();
    const kamHullLight = pbrMat(0xc4d4e0, 0.34, 0.32, {
      map: tipocaTex.diffuse,
      bumpMap: tipocaTex.bump,
      bumpScale: 0.55,
      envMapIntensity: 1.15,
    });
    const kamHullMid = pbrMat(0x9fb0be, 0.36, 0.36, {
      map: tipocaTex.diffuse,
      bumpMap: tipocaTex.bump,
      bumpScale: 0.48,
      envMapIntensity: 1.1,
    });
    const kamUnderDark = pbrMat(0x2c3c4a, 0.38, 0.48, {
      bumpMap: tipocaTex.bump,
      bumpScale: 0.35,
      envMapIntensity: 1.05,
    });
    const kamStiltDark = pbrMat(0x18232e, 0.34, 0.66, { envMapIntensity: 1.1 });
    const kamWindowBandMat = new THREE.MeshStandardMaterial({
      map: tipocaTex.windows,
      emissiveMap: tipocaTex.windows,
      emissive: new THREE.Color(0x9ee6f8),
      emissiveIntensity: 1.25,
      roughness: 0.2,
      metalness: 0.3,
    });
    const redStrobeMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f });

    // Shared unit LatheGeometries scaled per saucer radius for sleek, seamless Kaminoan curves
    const upperCapPts = [
      new THREE.Vector2(1.02, 1.1),
      new THREE.Vector2(1.00, 2.2),
      new THREE.Vector2(0.90, 4.8),
      new THREE.Vector2(0.72, 8.2),
      new THREE.Vector2(0.48, 10.8),
      new THREE.Vector2(0.22, 12.2),
      new THREE.Vector2(0.0, 12.6),
    ];
    const upperCapGeo = new THREE.LatheGeometry(upperCapPts, 40);

    const underHullPts = [
      new THREE.Vector2(0.18, -11.0),
      new THREE.Vector2(0.42, -8.2),
      new THREE.Vector2(0.72, -4.6),
      new THREE.Vector2(0.95, -1.6),
      new THREE.Vector2(0.94, 0.0),
    ];
    const underHullGeo = new THREE.LatheGeometry(underHullPts, 36);

    // Hyperbolic cooling-tower / volcano spire profile (Reference Images 1 right & 3 background!)
    const spirePts: THREE.Vector2[] = [];
    for (let s = 0; s <= 18; s++) {
      const u = s / 18;
      const rad = 0.115 + 0.365 * Math.pow(1 - u, 2.35);
      spirePts.push(new THREE.Vector2(rad, u));
    }
    const unitSpireGeo = new THREE.LatheGeometry(spirePts, 36);

    // Slender flared neck + bulbous ovoid observation pod (Reference Image 1 foreground!)
    const neckPts: THREE.Vector2[] = [
      new THREE.Vector2(0.14, 0.0),
      new THREE.Vector2(0.075, 0.16),
      new THREE.Vector2(0.046, 0.42),
      new THREE.Vector2(0.042, 0.72),
      new THREE.Vector2(0.068, 0.83),
      new THREE.Vector2(0.128, 0.90),
      new THREE.Vector2(0.132, 0.95),
      new THREE.Vector2(0.085, 0.99),
      new THREE.Vector2(0.0, 1.0),
    ];
    const unitNeckGeo = new THREE.LatheGeometry(neckPts, 30);

    const bridgePairs: [number, number][] = [
      [0, 1],
      [1, 2],
      [2, 3],
      [2, 4],
      [1, 5],
      [0, 6],
      [6, 7],
      [7, 8],
      [0, 8],
      [8, 9],
      [8, 10],
    ];

    // Pre-count all vertical sea-stilts (12 under each of the 11 domes + 4 under each of the 11 wide bridges = 176 pilings!)
    const totalStilts = platforms.length * 12 + bridgePairs.length * 4;
    const stiltGeo = new THREE.CylinderGeometry(1, 1.08, 1, 12);
    const stiltInst = new THREE.InstancedMesh(stiltGeo, kamStiltDark, totalStilts);
    let stiltIdx = 0;
    const addStilt = (sx: number, sz: number, topY: number, rad: number) => {
      const botY = -68;
      const h = topY - botY;
      _m4.compose(_v1.set(sx, botY + h * 0.5, sz), _q1.identity(), _v2.set(rad, h, rad));
      stiltInst.setMatrixAt(stiltIdx++, _m4);
    };

    const needleGeo = new THREE.CylinderGeometry(0.18, 0.95, 1, 8);
    const strobeGeo = new THREE.SphereGeometry(0.62, 6, 6);
    const tipocaStaticGroup = new THREE.Group();
    tipocaStaticGroup.name = 'tipoca-city-structures';
    g.add(tipocaStaticGroup);
    const tipocaDynamicMeshes = new Set<THREE.Object3D>();

    for (let i = 0; i < platforms.length; i++) {
      const pf = platforms[i];
      const pg = new THREE.Group();
      pg.position.set(pf.x, pf.deckY, pf.z);

      // Forest of 12 vertical cylindrical sea-stilt legs beneath every saucer dome (Ref Images 1, 2 & 3!)
      for (let s = 0; s < 8; s++) {
        const ang = (s / 8) * Math.PI * 2 + i * 0.21;
        const dist = pf.r * 0.64;
        addStilt(pf.x + Math.cos(ang) * dist, pf.z + Math.sin(ang) * dist, pf.deckY - 2.5, 2.9);
      }
      for (let s = 0; s < 4; s++) {
        const ang = (s / 4) * Math.PI * 2 + 0.39;
        const dist = pf.r * 0.28;
        addStilt(pf.x + Math.cos(ang) * dist, pf.z + Math.sin(ang) * dist, pf.deckY - 5.0, 3.8);
      }

      // Tapered dark under-saucer + recessed illuminated perimeter observation gallery + wide overhanging upper saucer cap
      const underMesh = new THREE.Mesh(underHullGeo, kamUnderDark);
      underMesh.scale.set(pf.r, 1, pf.r);

      const galleryMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(pf.r * 0.978, pf.r * 0.968, 2.8, 36, 1, true),
        kamWindowBandMat,
      );
      galleryMesh.position.y = 0.2;

      const upperMesh = new THREE.Mesh(upperCapGeo, kamHullLight);
      upperMesh.scale.set(pf.r, pf.r / 64, pf.r);
      upperMesh.position.y = 0.4;

      // Stepped outer saucer rim collar
      const rimCollar = new THREE.Mesh(
        new THREE.CylinderGeometry(pf.r * 0.99, pf.r * 1.02, 1.5, 40),
        kamHullMid,
      );
      rimCollar.position.y = 1.1;

      pg.add(underMesh, galleryMesh, upperMesh, rimCollar);

      const roofBaseY = 0.4 + (pf.r / 64) * 10.5;
      const objCoreMeshes: THREE.Mesh[] = [];
      const objGlowMats: THREE.MeshBasicMaterial[] = [];
      let objTargetY = pf.deckY + roofBaseY + pf.towerH * 0.72;

      if (pf.arch === 'spire') {
        // Sweeping Hyperbolic Spire Tower (Ref Images 1 right & 3 background!)
        const spire = new THREE.Mesh(unitSpireGeo, kamHullLight);
        spire.position.y = roofBaseY - 2.2;
        spire.scale.set(pf.r, pf.towerH, pf.r);

        const crownY = roofBaseY - 2.2 + pf.towerH;
        const crownCap = new THREE.Mesh(
          new THREE.CylinderGeometry(pf.r * 0.118, pf.r * 0.124, 3.8, 24),
          kamUnderDark,
        );
        crownCap.position.y = crownY + 1.2;

        const crownWindows = new THREE.Mesh(
          new THREE.CylinderGeometry(pf.r * 0.121, pf.r * 0.121, 1.8, 24, 1, true),
          kamWindowBandMat,
        );
        crownWindows.position.y = crownY + 1.4;
        pg.add(spire, crownCap, crownWindows);
        objCoreMeshes.push(crownCap);
        objTargetY = pf.deckY + crownY;

        // Asymmetric razor-thin sensor needles + tiny red aviation beacons
        const needleSpecs: [number, number, number][] = [
          [-pf.r * 0.045, 0.02 * pf.r, 26],
          [pf.r * 0.052, -0.03 * pf.r, 19],
          [0, pf.r * 0.055, 14],
        ];
        for (const [nx, nz, nh] of needleSpecs) {
          const nd = new THREE.Mesh(needleGeo, kamHullMid);
          nd.position.set(nx, crownY + 2.8 + nh * 0.5, nz);
          nd.scale.set(1, nh, 1);
          pg.add(nd);
          if (nh >= 24) {
            const st = new THREE.Mesh(strobeGeo, redStrobeMat);
            st.position.set(nx, crownY + 2.8 + nh + 0.4, nz);
            pg.add(st);
          }
        }
      } else if (pf.arch === 'neck') {
        // Slender Observation Control Neck + Bulbous Ovoid Pod (Ref Image 1 foreground!)
        const neck = new THREE.Mesh(unitNeckGeo, kamHullMid);
        neck.position.y = roofBaseY - 1.5;
        neck.scale.set(pf.r, pf.towerH, pf.r);

        const podY = roofBaseY - 1.5 + pf.towerH * 0.92;
        const podWin = new THREE.Mesh(
          new THREE.CylinderGeometry(pf.r * 0.133, pf.r * 0.133, 1.6, 24, 1, true),
          kamWindowBandMat,
        );
        podWin.position.y = podY;
        pg.add(neck, podWin);
        objCoreMeshes.push(neck);
        objTargetY = pf.deckY + podY;

        // Flanking slender vertical spires mounted directly on the saucer dome roof (Ref Image 1!)
        for (const [ang, distF, nh] of [
          [0.6, 0.34, 24],
          [2.4, 0.38, 19],
          [4.3, 0.31, 22],
        ] as const) {
          const nx = Math.cos(ang) * pf.r * distF;
          const nz = Math.sin(ang) * pf.r * distF;
          const nd = new THREE.Mesh(needleGeo, kamHullMid);
          nd.position.set(nx, roofBaseY - 1.0 + nh * 0.5, nz);
          nd.scale.set(0.95, nh, 0.95);
          pg.add(nd);
        }
      } else if (pf.arch === 'bridge_tower') {
        // Angular T-Bridge Flight Control Tower (Ref Image 2 upper-right!)
        const shaft = new THREE.Mesh(
          new THREE.CylinderGeometry(pf.r * 0.13, pf.r * 0.24, pf.towerH * 0.82, 16),
          kamHullLight,
        );
        shaft.position.y = roofBaseY - 1.5 + pf.towerH * 0.41;

        const bridgeY = roofBaseY - 1.5 + pf.towerH * 0.86;
        const tWing = new THREE.Mesh(new THREE.BoxGeometry(pf.r * 0.56, 6.2, 14.5), kamHullMid);
        tWing.position.y = bridgeY;
        const tVisor = new THREE.Mesh(new THREE.BoxGeometry(pf.r * 0.52, 1.8, 15.1), kamWindowBandMat);
        tVisor.position.y = bridgeY + 0.4;

        const mast = new THREE.Mesh(needleGeo, kamHullMid);
        mast.position.set(0, bridgeY + 3.1 + 9, 0);
        mast.scale.set(1, 18, 1);
        const st = new THREE.Mesh(strobeGeo, redStrobeMat);
        st.position.set(0, bridgeY + 21.5, 0);

        pg.add(shaft, tWing, tVisor, mast, st);
        objCoreMeshes.push(tWing);
        objTargetY = pf.deckY + bridgeY;
      } else {
        // Concentric Stepped Saucer Hub / Landing Concourse (Ref Image 2 center & outriggers!)
        const tier1 = new THREE.Mesh(
          new THREE.CylinderGeometry(pf.r * 0.46, pf.r * 0.54, 4.2, 24),
          kamHullMid,
        );
        tier1.position.y = roofBaseY - 0.5;
        const tier2 = new THREE.Mesh(
          new THREE.CylinderGeometry(pf.r * 0.24, pf.r * 0.31, 3.6, 16),
          kamUnderDark,
        );
        tier2.position.y = roofBaseY + 2.4;
        const mast = new THREE.Mesh(needleGeo, kamHullMid);
        mast.position.set(-pf.r * 0.18, roofBaseY + 3.5 + 8, -pf.r * 0.12);
        mast.scale.set(0.85, 16, 0.85);
        pg.add(tier1, tier2, mast);
        objCoreMeshes.push(tier2);
        objTargetY = pf.deckY + roofBaseY + 6;
      }

      tipocaStaticGroup.add(pg);

      // Register Tipoca City spire / lightning-rod / antenna mast apex as an authentic lightning strike rod!
      const rodApexPos =
        pf.arch === 'spire'
          ? new THREE.Vector3(pf.x - pf.r * 0.045, pf.deckY + roofBaseY - 2.2 + pf.towerH + 29.2, pf.z + 0.02 * pf.r)
          : pf.arch === 'neck'
            ? new THREE.Vector3(pf.x, pf.deckY + roofBaseY - 1.5 + pf.towerH, pf.z)
            : pf.arch === 'bridge_tower'
              ? new THREE.Vector3(pf.x, pf.deckY + roofBaseY - 1.5 + pf.towerH * 0.86 + 21.5, pf.z)
              : new THREE.Vector3(pf.x - pf.r * 0.18, pf.deckY + roofBaseY + 19.5, pf.z - pf.r * 0.12);
      this.kaminoStrikeTargets.push({
        pos: rodApexPos,
        kind: 'base',
        label: pf.objName ?? `Tipoca Dome ${i + 1}`,
      });

      // Register saucer cylinder collider + central tower collider if tall
      this.mapColliders.kamino.push({
        pos: new THREE.Vector3(pf.x, pf.deckY + 3, pf.z),
        radius: pf.r * 1.02,
        halfY: 15,
        kind: 'cylinder',
      });
      if (pf.towerH > 30) {
        this.mapColliders.kamino.push({
          pos: new THREE.Vector3(pf.x, pf.deckY + 12 + pf.towerH * 0.5, pf.z),
          radius: pf.r * 0.20,
          halfY: pf.towerH * 0.5,
          kind: 'cylinder',
        });
      }

      if (pf.id && pf.objName && pf.owner) {
        const beaconGlow = new THREE.MeshBasicMaterial({
          color: pf.owner === 'alliance' ? 0x62d8ff : 0xff5a4e,
        });
        const beaconCore = new THREE.Mesh(new THREE.SphereGeometry(2.6, 10, 8), beaconGlow);
        beaconCore.position.set(0, objTargetY - pf.deckY + 2.5, 0);
        pg.add(beaconCore);
        objCoreMeshes.push(beaconCore);
        objGlowMats.push(beaconGlow);

        for (const cm of objCoreMeshes) tipocaDynamicMeshes.add(cm);
        this.createObjective(
          'kamino',
          pf.id,
          pf.objName,
          pf.owner,
          new THREE.Vector3(pf.x, objTargetY, pf.z),
          24,
          250,
          pg,
          objCoreMeshes,
          objGlowMats,
        );
      }
    }

    // 11 Wide (28 m!) Covered Rim-to-Rim Skybridge Corridors with Vertical Ocean Stilt Supports (Ref Image 2!)
    const bridgeW = 28;
    for (const [ia, ib] of bridgePairs) {
      const a = platforms[ia];
      const b = platforms[ib];
      const pA = new THREE.Vector3(a.x, a.deckY + 0.4, a.z);
      const pB = new THREE.Vector3(b.x, b.deckY + 0.4, b.z);
      const fullDist = pA.distanceTo(pB);
      const dir = pB.clone().sub(pA).normalize();

      // Embed cleanly 18 m inside each saucer rim so there is zero gap
      const startOff = Math.max(12, a.r - 18);
      const endOff = Math.max(12, b.r - 18);
      const spanLen = Math.max(24, fullDist - startOff - endOff);
      const startPt = pA.clone().addScaledVector(dir, startOff);
      const endPt = pB.clone().addScaledVector(dir, -endOff);
      const mid = startPt.clone().add(endPt).multiplyScalar(0.5);

      const bg = new THREE.Group();
      bg.position.copy(mid);
      bg.lookAt(endPt);

      const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(bridgeW, 3.2, spanLen), kamHullMid);
      upperDeck.position.y = 1.6;
      const dorsalSpine = new THREE.Mesh(new THREE.BoxGeometry(bridgeW * 0.46, 1.8, spanLen), kamHullLight);
      dorsalSpine.position.y = 3.8;
      const lowerTruss = new THREE.Mesh(new THREE.BoxGeometry(bridgeW * 0.76, 4.6, spanLen), kamUnderDark);
      lowerTruss.position.y = -2.1;
      const sideWindows = new THREE.Mesh(new THREE.BoxGeometry(bridgeW * 0.86, 1.5, spanLen * 0.94), kamWindowBandMat);
      sideWindows.position.y = 0.2;

      bg.add(upperDeck, dorsalSpine, lowerTruss, sideWindows);
      tipocaStaticGroup.add(bg);

      // Twin pairs of vertical sea-stilt pilings supporting each wide skybridge
      const perpX = -dir.z;
      const perpZ = dir.x;
      for (const frac of [0.34, 0.66]) {
        const bx = lerp(startPt.x, endPt.x, frac);
        const by = lerp(startPt.y, endPt.y, frac);
        const bz = lerp(startPt.z, endPt.z, frac);
        for (const side of [-1, 1]) {
          addStilt(bx + perpX * side * 8.5, bz + perpZ * side * 8.5, by - 3.5, 2.5);
        }
      }

      const yaw = Math.atan2(dir.x, dir.z);
      this.mapColliders.kamino.push({
        pos: mid.clone(),
        radius: Math.max(bridgeW * 0.5, spanLen * 0.5),
        kind: 'box',
        hx: bridgeW * 0.5,
        hy: 4.5,
        hz: spanLen * 0.5,
        yaw,
      });
    }

    mergeStaticGroupByMaterial(tipocaStaticGroup, tipocaDynamicMeshes);
    stiltInst.count = stiltIdx;
    stiltInst.instanceMatrix.needsUpdate = true;
    g.add(stiltInst);

    // 5. Storm-Shrouded Capital Warships Hovering in the Kamino Rain Mist (Reference Images 1 & 2!)
    const cwFleet = new THREE.Group();
    cwFleet.name = 'kamino-fleet-clone-wars';
    this.kaminoCwGroup = cwFleet;
    const spawnHoveringCapital = (
      parent: THREE.Group,
      modelKey: string,
      scale: number,
      x: number,
      y: number,
      z: number,
      yaw: number,
      eraLock: AssaultEra,
    ) => {
      const cg = new THREE.Group();
      cg.position.set(x, y, z);
      cg.rotation.y = yaw;
      cg.scale.setScalar(scale);
      const mdl = cloneFotgSafe(modelKey);
      if (mdl) {
        cg.add(mdl);
      } else {
        const fb = new THREE.Mesh(new THREE.ConeGeometry(55, 240, 4).rotateX(Math.PI / 2), kamHullMid);
        fb.scale.set(1, 0.25, 1);
        cg.add(fb);
      }
      parent.add(cg);
      cg.updateMatrixWorld(true);
      this.registerFittedShipColliders('kamino', cg, yaw, eraLock, modelKey === 'venator' ? 14 : 10);

      // Extract exact highest dorsal bridge spire & forward dorsal hull strike coordinates on this capital ship!
      let topBridgePos = new THREE.Vector3(x, y + 36, z);
      let maxBridgeY = -Infinity;
      let fwdHullPos = new THREE.Vector3(x + Math.sin(yaw) * 90, y + 14, z + Math.cos(yaw) * 90);
      let maxFwdScore = -Infinity;
      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);
      cg.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh) return;
        const m = o as THREE.Mesh;
        const pa = m.geometry?.attributes?.position as THREE.BufferAttribute | undefined;
        if (!pa) return;
        const step = Math.max(1, Math.floor(pa.count / 600));
        for (let vi = 0; vi < pa.count; vi += step) {
          _v1.fromBufferAttribute(pa, vi).applyMatrix4(m.matrixWorld);
          if (_v1.y > maxBridgeY) {
            maxBridgeY = _v1.y;
            topBridgePos.copy(_v1);
          }
          const alongFwd = (_v1.x - x) * sinY + (_v1.z - z) * cosY;
          if (alongFwd > 55) {
            const sc = _v1.y + alongFwd * 0.12;
            if (sc > maxFwdScore) {
              maxFwdScore = sc;
              fwdHullPos.copy(_v1);
            }
          }
        }
      });
      this.kaminoStrikeTargets.push(
        { pos: topBridgePos, kind: 'capital', era: eraLock, label: `${modelKey} bridge` },
        { pos: fwdHullPos, kind: 'capital', era: eraLock, label: `${modelKey} bow` },
      );
      if (mdl) {
        const glowCol = modelKey === 'dreadnaught' ? 0xff9848 : modelKey === 'venator' ? 0x5ae2ff : 0x62ecff;
        attachCapitalEngineGlows(mdl, modelKey as 'isd' | 'homeone' | 'venator' | 'dreadnaught', { color: glowCol, lite: this.game.isMobileGraphics });
        if (modelKey === 'venator') {
          const hangar = buildVenatorDorsalHangar(this.game.isMobileGraphics);
          mdl.add(hangar.group);
          this.venatorLaunchBays.push({ mapId: 'kamino', era: 'clone_wars', root: mdl, points: hangar.launchPoints, fieldMat: hangar.fieldMat });
        }
      }
    };

    // Clone Wars: Republic Venators hovering over Tipoca City + CIS Dreadnaughts & Munificent Frigates in the storm mist!
    spawnHoveringCapital(cwFleet, 'venator', 1.65, -285, 168, 245, Math.PI - 0.36, 'clone_wars');
    spawnHoveringCapital(cwFleet, 'venator', 1.62, 325, 212, 385, Math.PI + 0.28, 'clone_wars');
    spawnHoveringCapital(cwFleet, 'dreadnaught', 1.85, 275, 192, -395, -0.24, 'clone_wars');
    spawnHoveringCapital(cwFleet, 'dreadnaught', 1.80, -335, 224, -445, 0.30, 'clone_wars');
    this.spawnLazyCapitalShip(cwFleet, 'venator_republic', 1.32, 30, 290, 620, Math.PI, 0x5ae2ff, 3.8, 'kamino');
    this.spawnLazyCapitalShip(cwFleet, 'munificent', 1.18, -560, 215, -240, 0.42, 0xff9848, 3.6);
    this.spawnLazyCapitalShip(cwFleet, 'munificent', 1.15, 580, 240, -210, -0.38, 0xff9848, 3.6);
    cwFleet.visible = this.era === 'clone_wars';
    g.add(cwFleet);

    // Galactic Civil War: Imperial Star Destroyers vs Mon Calamari MC80 Cruisers in the Kamino storm!
    const gcwFleet = new THREE.Group();
    gcwFleet.name = 'kamino-fleet-gcw';
    this.kaminoGcwGroup = gcwFleet;
    spawnHoveringCapital(gcwFleet, 'homeone', 1.75, -290, 172, 255, Math.PI - 0.34, 'gcw');
    spawnHoveringCapital(gcwFleet, 'homeone', 1.70, 330, 214, 390, Math.PI + 0.26, 'gcw');
    spawnHoveringCapital(gcwFleet, 'isd', 1.95, 275, 196, -395, -0.24, 'gcw');
    spawnHoveringCapital(gcwFleet, 'isd', 1.90, -335, 228, -445, 0.30, 'gcw');
    gcwFleet.visible = this.era === 'gcw';
    g.add(gcwFleet);

    // 6. Volumetric 3D Multi-Branch Lightning Bolts (Blinding White Core + Wide Electric Cyan Corona + Direct Strike Flares & 3D PointLight)
    const maxBoltSegs = 46;
    const segUnitCyl = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    segUnitCyl.translate(0, 0.5, 0);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x32c4ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const boltCoreInst = new THREE.InstancedMesh(segUnitCyl, coreMat, maxBoltSegs);
    const boltHaloInst = new THREE.InstancedMesh(segUnitCyl, haloMat, maxBoltSegs);
    boltCoreInst.frustumCulled = false;
    boltHaloInst.frustumCulled = false;
    boltCoreInst.visible = false;
    boltHaloInst.visible = false;
    boltCoreInst.renderOrder = 8;
    boltHaloInst.renderOrder = 7;
    this.kaminoBoltCoreInst = boltCoreInst;
    this.kaminoBoltCoreMat = coreMat;
    this.kaminoBoltHaloInst = boltHaloInst;
    this.kaminoBoltHaloMat = haloMat;

    this.kaminoLightningGlowMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0x4cc4ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.kaminoLightningGlow = new THREE.Sprite(this.kaminoLightningGlowMat);
    this.kaminoLightningGlow.scale.set(210, 95, 1);
    this.kaminoLightningGlow.visible = false;

    this.kaminoStrikeImpactMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0x44ccff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.kaminoStrikeImpactGlow = new THREE.Sprite(this.kaminoStrikeImpactMat);
    this.kaminoStrikeImpactGlow.scale.set(62, 62, 1);
    this.kaminoStrikeImpactGlow.visible = false;

    this.kaminoStrikeCoreMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.kaminoStrikeCoreSprite = new THREE.Sprite(this.kaminoStrikeCoreMat);
    this.kaminoStrikeCoreSprite.scale.set(20, 20, 1);
    this.kaminoStrikeCoreSprite.visible = false;

    // Strike impact glow & core sprites (kaminoLightningLight is persistently mounted at scene root)
    g.add(
      boltHaloInst,
      boltCoreInst,
      this.kaminoLightningGlow,
      this.kaminoStrikeImpactGlow,
      this.kaminoStrikeCoreSprite,
    );

    // 7. Velocity-Aligned Driving 3D Rain Streaks + Crisp Specular Raindrop Glint Beads (blaze like liquid silver on lightning flashes!)
    const rainCount = 1250;
    const rOffsets = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      rOffsets[i * 3] = (rnd() - 0.5) * 184;
      rOffsets[i * 3 + 1] = (rnd() - 0.5) * 92;
      rOffsets[i * 3 + 2] = (rnd() - 0.5) * 184;
    }
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rainCount * 6), 3));
    const rMat = new THREE.LineBasicMaterial({
      color: 0x94c2da,
      transparent: true,
      opacity: 0.21,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const rLines = new THREE.LineSegments(rGeo, rMat);
    rLines.frustumCulled = false;
    this.kaminoRainOffsets = rOffsets;
    this.kaminoRainGeo = rGeo;
    this.kaminoRainMat = rMat;
    this.kaminoRainLines = rLines;

    // Crisp specular raindrop glint sprite (sharp tiny liquid diamond core + vertical wet specular streak, zero snowball fuzz!)
    const dropTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, 64, 64);
      // Vertical wet glint streak
      const vGrad = ctx.createLinearGradient(32, 4, 32, 60);
      vGrad.addColorStop(0, 'rgba(180,235,255,0)');
      vGrad.addColorStop(0.35, 'rgba(220,248,255,0.55)');
      vGrad.addColorStop(0.5, 'rgba(255,255,255,0.95)');
      vGrad.addColorStop(0.65, 'rgba(220,248,255,0.55)');
      vGrad.addColorStop(1, 'rgba(180,235,255,0)');
      ctx.fillStyle = vGrad;
      ctx.beginPath();
      ctx.ellipse(32, 32, 3.2, 24, 0, 0, Math.PI * 2);
      ctx.fill();
      // Razor-sharp specular liquid bead core
      const rGrad = ctx.createRadialGradient(32, 33, 0, 32, 33, 11);
      rGrad.addColorStop(0, 'rgba(255,255,255,1)');
      rGrad.addColorStop(0.32, 'rgba(230,250,255,0.88)');
      rGrad.addColorStop(0.65, 'rgba(130,215,255,0.22)');
      rGrad.addColorStop(1, 'rgba(110,200,255,0)');
      ctx.fillStyle = rGrad;
      ctx.fillRect(18, 19, 28, 28);
      const tex = new THREE.CanvasTexture(c);
      tex.needsUpdate = true;
      return tex;
    })();

    const dropCount = 720;
    const dOffsets = new Float32Array(dropCount * 3);
    for (let i = 0; i < dropCount; i++) {
      dOffsets[i * 3] = (rnd() - 0.5) * 96;
      dOffsets[i * 3 + 1] = (rnd() - 0.5) * 52;
      dOffsets[i * 3 + 2] = (rnd() - 0.5) * 96;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(dropCount * 3), 3));
    const dMat = new THREE.PointsMaterial({
      size: 0.22,
      map: dropTex,
      color: 0xaad8ee,
      transparent: true,
      opacity: 0.08,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const dPts = new THREE.Points(dGeo, dMat);
    dPts.frustumCulled = false;
    this.kaminoRainDropsOffsets = dOffsets;
    this.kaminoRainDropsGeo = dGeo;
    this.kaminoRainDropsMat = dMat;
    this.kaminoRainDrops = dPts;

    g.add(rLines, dPts);
  }

  private updateKaminoWaves(_t: number): void {
    // Ocean wave displacement and analytical normals now execute 100% on the GPU in waveMat.vertexShader!
    void kaminoWaveHeightAndGrad;
  }

  private triggerKaminoLightning(forcedKind?: 'base' | 'capital' | 'ocean'): void {
    if (!this.kaminoBoltCoreInst || !this.kaminoBoltHaloInst || !this.kaminoBoltCoreMat || !this.kaminoBoltHaloMat) return;

    const camPos = this.game.camera.position;
    _v6.set(0, 0, -1).applyQuaternion(this.game.camera.quaternion);

    // Choose strike target: ~44% Tipoca City base spires/domes, ~42% active era Capital Ships, ~14% surging ocean wave crests
    const roll = this.rnd();
    const wantKind: 'base' | 'capital' | 'ocean' =
      forcedKind ?? (roll < 0.44 ? 'base' : roll < 0.86 ? 'capital' : 'ocean');

    let hitX = 0;
    let hitY = 24;
    let hitZ = -215;
    let hitKind: 'base' | 'capital' | 'ocean' = wantKind;

    if (wantKind === 'base' || wantKind === 'capital') {
      let bestScore = -Infinity;
      let chosen: KaminoStrikeTarget | null = null;
      for (let i = 0; i < this.kaminoStrikeTargets.length; i++) {
        const t = this.kaminoStrikeTargets[i];
        if (t.kind !== wantKind) continue;
        if (t.era && t.era !== this.era) continue;
        _v1.copy(t.pos).sub(camPos);
        const dist = _v1.length();
        if (dist < 45) continue;
        const fwdDot = _v1.divideScalar(dist).dot(_v6);
        // Strongly favor spires and capital ships currently inside the player's forward view + tall lightning-rod spires!
        const viewBonus = fwdDot > 0.25 ? fwdDot * 2.4 : fwdDot * 0.7;
        const rangeBonus = dist < 880 ? 1.0 - dist / 1400 : 0.15;
        const spireRodBonus = t.kind === 'base' && t.pos.y > 70 ? 0.65 : 0;
        const jitter = this.rnd() * 1.25;
        const sc = viewBonus + rangeBonus + spireRodBonus + jitter;
        if (sc > bestScore) {
          bestScore = sc;
          chosen = t;
        }
      }
      if (chosen) {
        hitX = chosen.pos.x;
        hitY = chosen.pos.y;
        hitZ = chosen.pos.z;
      } else {
        hitKind = 'ocean';
      }
    }

    if (hitKind === 'ocean') {
      const fwdAng = Math.atan2(_v6.x, _v6.z) + (this.rnd() - 0.5) * 1.45;
      const dist = 240 + this.rnd() * 440;
      hitX = clamp(camPos.x + Math.sin(fwdAng) * dist, -1100, 1100);
      hitZ = clamp(camPos.z + Math.cos(fwdAng) * dist, -1100, 1100);
      hitY = kaminoWaveHeight(hitX, hitZ, this.elapsed);
    }

    this.kaminoLastHitPos.set(hitX, hitY, hitZ);
    this.kaminoLastHitKind = hitKind;
    if (this.kaminoOceanUniforms) {
      this.kaminoOceanUniforms.uLightningPos.value.set(hitX, hitY, hitZ);
    }

    // Thunderhead origin high above the struck Tipoca spire or capital ship
    const cloudY = Math.max(hitY + 250, 490 + this.rnd() * 95);
    const cloudX = hitX + (this.rnd() - 0.5) * 145;
    const cloudZ = hitZ + (this.rnd() - 0.5) * 145;
    this.kaminoStrikeCloudDir.set(cloudX - camPos.x, cloudY - Math.min(camPos.y, 180), cloudZ - camPos.z).normalize();

    const coreInst = this.kaminoBoltCoreInst;
    const haloInst = this.kaminoBoltHaloInst;
    const maxSegs = coreInst.count;
    let segIdx = 0;

    const addBoltSeg = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      coreR: number, haloR: number,
    ) => {
      if (segIdx >= maxSegs) return;
      _v3.set(bx - ax, by - ay, bz - az);
      const len = _v3.length();
      if (len < 0.05) return;
      _v4.copy(_v3).divideScalar(len);
      _q1.setFromUnitVectors(_upAxis, _v4);
      // Slight overlap (+0.8 m) so jagged bends weld together with zero gap!
      _v1.set(ax, ay, az);
      _m4.compose(_v1, _q1, _v2.set(coreR, len + 0.8, coreR));
      coreInst.setMatrixAt(segIdx, _m4);
      _m4.compose(_v1, _q1, _v2.set(haloR, len + 2.2, haloR));
      haloInst.setMatrixAt(segIdx, _m4);
      segIdx++;
    };

    // Main 18-segment jagged trunk guided smoothly from thunderhead (cloudX, cloudY, cloudZ) right onto (hitX, hitY, hitZ)!
    const trunkSteps = 18;
    let px = cloudX;
    let py = cloudY;
    let pz = cloudZ;
    let fork1X = cloudX, fork1Y = cloudY, fork1Z = cloudZ;
    let fork2X = cloudX, fork2Y = cloudY, fork2Z = cloudZ;
    let fork3X = cloudX, fork3Y = cloudY, fork3Z = cloudZ;
    let driftX = 0;
    let driftZ = 0;

    for (let s = 1; s <= trunkSteps; s++) {
      const u = s / trunkSteps;
      const env = Math.sin(u * Math.PI);
      driftX = driftX * 0.58 + (this.rnd() - 0.5) * 36;
      driftZ = driftZ * 0.58 + (this.rnd() - 0.5) * 36;
      const nx = s === trunkSteps ? hitX : lerp(cloudX, hitX, u) + driftX * env;
      const ny = s === trunkSteps ? hitY : lerp(cloudY, hitY, u);
      const nz = s === trunkSteps ? hitZ : lerp(cloudZ, hitZ, u) + driftZ * env;
      const taper = 1.0 - u * 0.18;
      addBoltSeg(px, py, pz, nx, ny, nz, 1.45 * taper, 5.2 * taper);
      if (s === 4) { fork1X = nx; fork1Y = ny; fork1Z = nz; }
      if (s === 8) { fork2X = nx; fork2Y = ny; fork2Z = nz; }
      if (s === 12) { fork3X = nx; fork3Y = ny; fork3Z = nz; }
      px = nx; py = ny; pz = nz;
    }

    // 3 Jagged Secondary Sky Branches forking outward into the storm rain
    const buildFork = (sx: number, sy: number, sz: number, count: number, dirSign: number) => {
      let fx = sx, fy = sy, fz = sz;
      const vx = dirSign * (13 + this.rnd() * 15);
      const vz = (this.rnd() - 0.5) * 26;
      for (let k = 0; k < count; k++) {
        const t = 1.0 - (k / count) * 0.52;
        const nx = fx + vx + (this.rnd() - 0.5) * 19;
        const ny = fy - (13 + this.rnd() * 9);
        const nz = fz + vz + (this.rnd() - 0.5) * 19;
        addBoltSeg(fx, fy, fz, nx, ny, nz, 0.72 * t, 2.7 * t);
        fx = nx; fy = ny; fz = nz;
      }
    };
    buildFork(fork1X, fork1Y, fork1Z, 10, this.rnd() < 0.5 ? -1 : 1);
    buildFork(fork2X, fork2Y, fork2Z, 9, this.rnd() < 0.5 ? 1 : -1);
    buildFork(fork3X, fork3Y, fork3Z, 9, this.rnd() < 0.5 ? -1 : 1);

    // Zero out any spare instance slots
    _m4.makeScale(0, 0, 0);
    while (segIdx < maxSegs) {
      coreInst.setMatrixAt(segIdx, _m4);
      haloInst.setMatrixAt(segIdx, _m4);
      segIdx++;
    }
    coreInst.instanceMatrix.needsUpdate = true;
    haloInst.instanceMatrix.needsUpdate = true;
    coreInst.visible = true;
    haloInst.visible = true;
    this.kaminoBoltCoreMat.opacity = 1.0;
    this.kaminoBoltHaloMat.opacity = 0.74;

    if (this.kaminoLightningGlow && this.kaminoLightningGlowMat) {
      this.kaminoLightningGlow.position.set(cloudX, cloudY - 12, cloudZ);
      this.kaminoLightningGlow.visible = true;
      this.kaminoLightningGlowMat.opacity = 0.52;
    }
    if (this.kaminoStrikeImpactGlow && this.kaminoStrikeImpactMat && this.kaminoStrikeCoreSprite && this.kaminoStrikeCoreMat) {
      this.kaminoStrikeImpactGlow.position.set(hitX, hitY + 1.5, hitZ);
      this.kaminoStrikeCoreSprite.position.set(hitX, hitY + 1.5, hitZ);
      const impScale = hitKind === 'capital' ? 76 : hitKind === 'base' ? 62 : 48;
      this.kaminoStrikeImpactGlow.scale.set(impScale, impScale, 1);
      this.kaminoStrikeCoreSprite.scale.set(impScale * 0.32, impScale * 0.32, 1);
      this.kaminoStrikeImpactGlow.visible = true;
      this.kaminoStrikeCoreSprite.visible = true;
      this.kaminoStrikeImpactMat.opacity = 0.74;
      this.kaminoStrikeCoreMat.opacity = 0.96;
    }
    if (this.kaminoLightningLight) {
      this.kaminoLightningLight.position.set(
        lerp(hitX, cloudX, 0.12),
        hitY + 30,
        lerp(hitZ, cloudZ, 0.12),
      );
      this.kaminoLightningLight.intensity = 4.6;
    }

    this.spawnKaminoStrikeSparks();

    this.kaminoLightningFlash = 1.0;
    this.kaminoRestrikesLeft = this.rnd() < 0.65 ? 2 : 1;
    this.kaminoRestrikeTimer = 0.075 + this.rnd() * 0.055;

    // Synchronized real thunder strike scaled & time-aligned to strike proximity
    const strikeDist = camPos.distanceTo(this.kaminoLastHitPos);
    const thunderGain = clamp(1.08 - strikeDist / 1650, 0.48, 0.98);
    this.game.audio.thunderStrike(thunderGain, strikeDist);
  }

  private spawnKaminoStrikeSparks(): void {
    const p = this.kaminoLastHitPos;
    if (this.kaminoLastHitKind === 'capital' || this.kaminoLastHitKind === 'base') {
      this.game.fx.flash(p, 0x5cd8ff, 8.5, 0.16);
      this.game.fx.burst(p, 0x62e2ff, 58, 48, { life: 0.78, gravity: 16, drag: 1.25 });
      this.game.fx.burst(p, 0xffffff, 28, 34, { life: 0.44, gravity: 6, drag: 1.75 });
    } else {
      this.game.fx.flash(p, 0x4ccfff, 6.5, 0.14);
      this.game.fx.burst(p, 0x9cecff, 38, 36, { life: 0.68, gravity: 18, drag: 1.2 });
    }
  }

  private updateKamino(dt: number): void {
    // 1. Update colossal animated 3D ocean waves + analytical normals + GLSL storm shader uniforms (throttled to 30 Hz on Mobile mode!)
    this.kaminoWaveTick = (this.kaminoWaveTick + 1) & 1;
    if (!this.game.isMobileGraphics || this.kaminoWaveTick === 0) {
      this.updateKaminoWaves(this.elapsed);
    }

    // 2. Multi-stroke lightning restrike flicker & direct strikes on Tipoca City spires / capital warships
    if (!this.game.hyperspace?.isInTunnel()) {
      this.kaminoLightningCD -= dt;
      if (this.kaminoLightningCD <= 0) {
        this.kaminoLightningCD = 2.45 + this.rnd() * 3.15;
        this.triggerKaminoLightning();
      }
    }

    if (this.kaminoRestrikesLeft > 0) {
      this.kaminoRestrikeTimer -= dt;
      if (this.kaminoRestrikeTimer <= 0) {
        this.kaminoRestrikesLeft--;
        this.kaminoRestrikeTimer = 0.085 + this.rnd() * 0.065;
        this.kaminoLightningFlash = 0.96;
        this.spawnKaminoStrikeSparks();
      }
    }

    if (this.kaminoLightningFlash > 0) {
      this.kaminoLightningFlash = Math.max(0, this.kaminoLightningFlash - dt * 2.35);
      const f = this.kaminoLightningFlash;
      const boltVis = f > 0.025;
      // Sharp strobing plasma core decay while ambient cloud/rain flash lingers slightly longer
      const boltAlpha = Math.pow(f, 1.35);
      if (this.kaminoBoltCoreMat && this.kaminoBoltCoreInst) {
        this.kaminoBoltCoreMat.opacity = boltAlpha;
        this.kaminoBoltCoreInst.visible = boltVis;
      }
      if (this.kaminoBoltHaloMat && this.kaminoBoltHaloInst) {
        this.kaminoBoltHaloMat.opacity = boltAlpha * 0.74;
        this.kaminoBoltHaloInst.visible = boltVis;
      }
      if (this.kaminoLightningGlowMat && this.kaminoLightningGlow) {
        this.kaminoLightningGlowMat.opacity = f * 0.52;
        this.kaminoLightningGlow.visible = boltVis;
      }
      if (this.kaminoStrikeImpactMat && this.kaminoStrikeImpactGlow && this.kaminoStrikeCoreMat && this.kaminoStrikeCoreSprite) {
        this.kaminoStrikeImpactMat.opacity = boltAlpha * 0.74;
        this.kaminoStrikeCoreMat.opacity = boltAlpha * 0.96;
        this.kaminoStrikeImpactGlow.visible = boltVis;
        this.kaminoStrikeCoreSprite.visible = boltVis;
      }
      if (this.kaminoLightningLight) {
        this.kaminoLightningLight.intensity = boltVis ? f * f * 4.6 : 0;
      }
    }

    const flash = clamp(this.kaminoLightningFlash, 0, 1);
    const flashBright = Math.pow(flash, 0.68);
    if (this.kaminoOceanUniforms) {
      this.kaminoOceanUniforms.uTime.value = this.elapsed;
      this.kaminoOceanUniforms.uLightning.value = flashBright;
      this.kaminoOceanUniforms.uFogColor.value.setHex(0x09111a).lerp(_cB.setHex(0x1e3d58), flashBright * 0.56);
      this.kaminoOceanUniforms.uCameraPos.value.copy(this.game.camera.position);
    }
    if (this.kaminoSkyTimeUniform) {
      this.kaminoSkyTimeUniform.value = this.elapsed;
    }
    if (this.kaminoSkyDome) {
      this.kaminoSkyDome.position.copy(this.game.camera.position);
    }

    // 3. Velocity-aligned driving 3D rain streaks & close-camera raindrop beads (highlighted brilliantly by lightning!)
    if (this.kaminoRainLines && this.kaminoRainGeo && this.kaminoRainOffsets) {
      const cam = this.game.camera.position;
      const ship = this.game.activeShip;
      if (ship && ship.state === 'flying') {
        _v1.copy(ship.forward).multiplyScalar(ship.speed);
      } else {
        _v1.set(0, 0, 0);
      }
      _v2.set(14 - _v1.x, -68 - _v1.y, 10 - _v1.z);
      const streakScale = 0.046 * (1.0 + flashBright * 0.42);

      if (this.kaminoRainMat) {
        this.kaminoRainMat.opacity = 0.20 + flashBright * 0.76;
        this.kaminoRainMat.color.setHex(0x8ebad4).lerp(_cB.setHex(0xf4fdff), flashBright);
      }

      const off = this.kaminoRainOffsets;
      const posAttr = this.kaminoRainGeo.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const totalCount = off.length / 3;
      const count = this.game.isMobileGraphics ? Math.min(totalCount, 220) : totalCount;
      this.kaminoRainGeo.setDrawRange(0, count * 2);

      for (let i = 0; i < count; i++) {
        let rx = off[i * 3] + _v2.x * dt;
        let ry = off[i * 3 + 1] + _v2.y * dt;
        let rz = off[i * 3 + 2] + _v2.z * dt;

        if (rx > 92) rx -= 184; else if (rx < -92) rx += 184;
        if (ry > 46) ry -= 92; else if (ry < -46) ry += 92;
        if (rz > 92) rz -= 184; else if (rz < -92) rz += 184;

        off[i * 3] = rx;
        off[i * 3 + 1] = ry;
        off[i * 3 + 2] = rz;

        const wx = cam.x + rx;
        const wy = cam.y + ry;
        const wz = cam.z + rz;
        const b = i * 6;
        arr[b] = wx;
        arr[b + 1] = wy;
        arr[b + 2] = wz;
        arr[b + 3] = wx - _v2.x * streakScale;
        arr[b + 4] = wy - _v2.y * streakScale;
        arr[b + 5] = wz - _v2.z * streakScale;
      }
      posAttr.needsUpdate = true;

      // Update close-camera suspended 3D raindrop glint beads so flashes freeze glistening droplets in mid-air!
      if (this.kaminoRainDrops && this.kaminoRainDropsGeo && this.kaminoRainDropsOffsets && this.kaminoRainDropsMat) {
        const dOff = this.kaminoRainDropsOffsets;
        const dPosAttr = this.kaminoRainDropsGeo.attributes.position as THREE.BufferAttribute;
        const dArr = dPosAttr.array as Float32Array;
        const dTotal = dOff.length / 3;
        const dCount = this.game.isMobileGraphics ? Math.min(dTotal, 160) : dTotal;
        this.kaminoRainDropsGeo.setDrawRange(0, dCount);

        this.kaminoRainDropsMat.opacity = 0.08 + flashBright * 0.88;
        this.kaminoRainDropsMat.size = 0.18 + flashBright * 0.24;
        this.kaminoRainDropsMat.color.setHex(0x9acae2).lerp(_cB.setHex(0xebfcff), flashBright);

        for (let i = 0; i < dCount; i++) {
          let dx = dOff[i * 3] + _v2.x * dt;
          let dy = dOff[i * 3 + 1] + _v2.y * dt;
          let dz = dOff[i * 3 + 2] + _v2.z * dt;

          if (dx > 48) dx -= 96; else if (dx < -48) dx += 96;
          if (dy > 26) dy -= 52; else if (dy < -26) dy += 52;
          if (dz > 48) dz -= 96; else if (dz < -48) dz += 96;

          dOff[i * 3] = dx;
          dOff[i * 3 + 1] = dy;
          dOff[i * 3 + 2] = dz;

          // Keep droplets outside a 6.5 m near-lens bubble so perspective never blows a single drop into a big bokeh disc
          const distSq = dx * dx + dy * dy + dz * dz;
          const b = i * 3;
          if (distSq < 42.25) {
            dArr[b] = cam.x;
            dArr[b + 1] = -9999;
            dArr[b + 2] = cam.z;
          } else {
            dArr[b] = cam.x + dx;
            dArr[b + 1] = cam.y + dy;
            dArr[b + 2] = cam.z + dz;
          }
        }
        dPosAttr.needsUpdate = true;
      }
    }
  }

  // ==========================================================================
  // MAP 5: DEATH STAR SURFACE & TRENCH ASSAULT (Exhaust Port & Turbolasers)
  // ==========================================================================

  private buildDeathStarMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-death-star';
    this.mapGroups.death_star = g;
    this.group.add(g);

    const rnd = mulberry32(19770525);

    // 1. Camera-Following Deep Cosmic Skybox + Huge Glowing Orange-Banded Yavin Gas Giant
    const skyboxGroup = new THREE.Group();
    skyboxGroup.name = 'death-star-skybox';
    this.deathStarSkyboxGroup = skyboxGroup;

    const cosmicDome = new THREE.Mesh(
      new THREE.SphereGeometry(18800, 32, 20),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec3 vDir;
          float hash3(vec3 p) {
            p = fract(p * 0.3183099 + 0.1);
            p *= 17.0;
            return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
          }
          float noise3(vec3 x) {
            vec3 i = floor(x);
            vec3 f = fract(x);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
                  mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
              mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
                  mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
              f.z
            );
          }
          void main() {
            vec3 d = normalize(vDir);
            float n1 = noise3(d * 4.2);
            float band = exp(-abs(d.y * 2.4 - d.x * 0.35) * 2.8);
            vec3 col = vec3(0.0004, 0.0005, 0.0008);
            col += vec3(0.005, 0.006, 0.008) * band * (0.35 + 0.65 * n1);
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    cosmicDome.renderOrder = -12;
    skyboxGroup.add(cosmicDome);

    const yavinCenter = new THREE.Vector3(5400, 1950, -12400);
    const yavinDist = yavinCenter.length();
    const yavinAxis = yavinCenter.clone().divideScalar(yavinDist);
    const cosYavinLimb = Math.sqrt(Math.max(0, 1 - Math.pow((1580 * 1.02) / yavinDist, 2)));

    const { points: starPts } = createBattlefrontStarfield({
      count: this.game.input.isMobile ? 1600 : 3400,
      minRadius: 15600,
      maxRadius: 17800,
      rnd,
      occluderAxis: yavinAxis,
      cosOccluderLimb: cosYavinLimb,
      initialOpacity: 0.96,
    });
    starPts.renderOrder = -11;
    skyboxGroup.add(starPts);

    // Photorealistic 3D Episode IV / Battlefront Yavin Prime Gas Giant & Clean HDR Space Sun Billboard
    const dsSunDir = new THREE.Vector3(-440, 470, -280).normalize();
    const yavinMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1580, 64, 48),
      new THREE.ShaderMaterial({
        depthWrite: false,
        fog: false,
        uniforms: { uSunDir: { value: dsSunDir } },
        vertexShader: `
          varying vec3 vNormalW;
          varying vec3 vLocalPos;
          varying vec3 vViewDir;
          void main() {
            vLocalPos = normalize(position);
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vNormalW = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDir;
          varying vec3 vNormalW;
          varying vec3 vLocalPos;
          varying vec3 vViewDir;
          ${SA_GLSL_NOISE}
          void main() {
            vec3 N = normalize(vNormalW);
            vec3 V = normalize(vViewDir);
            vec3 L = normalize(uSunDir);
            float lat = vLocalPos.y;
            vec2 eqDir = normalize(vLocalPos.xz + vec2(1e-5));
            float turb = saFbm2(eqDir * 3.2 + vec2(lat * 8.5)) * 0.14;
            float jetShear = saNoise2(eqDir * 7.5 + vec2((lat + turb) * 24.0)) * 0.08;
            float bandMacro = sin((lat + turb) * 16.5) * 0.5 + 0.5;
            float bandFine  = sin((lat + turb + jetShear) * 42.0) * 0.5 + 0.5;

            // Luminous Episode IV / Battlefront Yavin Prime coral-salmon, burnt-sienna & warm apricot-cream gas bands
            vec3 cCrimsonBelt = vec3(0.22, 0.042, 0.018);
            vec3 cCoralOrange = vec3(0.68, 0.195, 0.058);
            vec3 cSalmonBand  = vec3(0.92, 0.42, 0.16);
            vec3 cCreamZone   = vec3(1.06, 0.72, 0.44);

            vec3 albedo = mix(cCrimsonBelt, cCoralOrange, smoothstep(0.12, 0.64, bandMacro));
            albedo = mix(albedo, cSalmonBand, smoothstep(0.45, 0.85, bandMacro * 0.68 + bandFine * 0.32));
            albedo = mix(albedo, cCreamZone, smoothstep(0.76, 0.97, bandMacro * 0.55 + bandFine * 0.45) * 0.65);

            // Anticyclonic storm oval in Yavin's southern temperate belt
            vec2 stormDelta = vec2(vLocalPos.x + 0.28, (lat + 0.22) * 2.1);
            float stormR = length(stormDelta);
            float stormSwirl = exp(-stormR * stormR * 36.0);
            albedo = mix(albedo, vec3(1.04, 0.58, 0.26), stormSwirl * 0.72);

            float ndl = dot(N, L);
            float diffuse = smoothstep(-0.12, 0.80, ndl);
            float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.1);
            vec3 col = albedo * (0.006 + diffuse * 1.18);
            col += vec3(1.05, 0.46, 0.16) * fresnel * smoothstep(-0.16, 0.68, ndl) * 0.88;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    yavinMesh.position.set(5400, 1950, -12400);
    yavinMesh.renderOrder = -10;
    skyboxGroup.add(yavinMesh);

    const dsSunBillboard = createBattlefrontSunBillboard(dsSunDir, 14750, 3500, 0xeaf4ff);
    skyboxGroup.add(dsSunBillboard);

    g.add(skyboxGroup);

    // 2. Endless 26 km x 26 km Curving 1977 Episode IV Light-Grey Death Star Surface + Intersecting Cross-Trench
    const { diffuse: dsDiff, bump: dsBump } = buildDeathStarTextures();
    const { diffuse: armorDiff, bump: armorBump } = buildDeathStarArmorTextures();
    const hullNorm = getImperialHullNormalTexture();

    const makeTiledMat = (repX: number, repY: number, tint = 0xf0f3f7, rough = 0.72, metal = 0.08) => {
      const mDiff = dsDiff.clone();
      mDiff.repeat.set(repX, repY);
      mDiff.needsUpdate = true;
      const mBump = dsBump.clone();
      mBump.repeat.set(repX, repY);
      mBump.needsUpdate = true;
      const m = pbrMat(tint, rough, metal, {
        map: mDiff,
        bumpMap: mBump,
        bumpScale: 0.20,
        envMapIntensity: 0.42,
      });
      m.shadowSide = THREE.DoubleSide;
      return m;
    };

    const makeTiledArmorMat = (repX: number, repY: number, tint = 0xe4e8ee, rough = 0.70, metal = 0.08, keyTag = 'trench') => {
      const mDiff = armorDiff.clone();
      mDiff.repeat.set(repX, repY);
      mDiff.needsUpdate = true;
      const mBump = armorBump.clone();
      mBump.repeat.set(repX, repY);
      mBump.needsUpdate = true;
      const m = pbrMat(tint, rough, metal, {
        map: mDiff,
        bumpMap: mBump,
        bumpScale: 0.12,
        envMapIntensity: 0.40,
      });
      m.shadowSide = THREE.DoubleSide;
      return enhanceDeathStarHullMaterial(m, keyTag);
    };

    const armorPale = enhanceDeathStarHullMaterial(
      pbrMat(0xf8fafc, 0.68, 0.06, {
        map: armorDiff,
        bumpMap: armorBump,
        bumpScale: 0.08,
        envMapIntensity: 0.52,
      }),
      'pale',
    );
    const armorLight = enhanceDeathStarHullMaterial(
      pbrMat(0xe8ecf1, 0.70, 0.08, {
        map: armorDiff,
        bumpMap: armorBump,
        bumpScale: 0.09,
        envMapIntensity: 0.50,
      }),
      'light',
    );
    const armorMid = enhanceDeathStarHullMaterial(
      pbrMat(0xd1d7df, 0.72, 0.09, {
        map: armorDiff,
        bumpMap: armorBump,
        bumpScale: 0.10,
        envMapIntensity: 0.48,
      }),
      'mid',
    );
    const armorSlate = enhanceDeathStarHullMaterial(
      pbrMat(0xb4bcc6, 0.74, 0.11, {
        map: armorDiff,
        bumpMap: armorBump,
        bumpScale: 0.10,
        envMapIntensity: 0.46,
      }),
      'slate',
    );
    const armorRecess = pbrMat(0x838b96, 0.76, 0.14, {
      normalMap: hullNorm,
      normalScale: new THREE.Vector2(0.35, 0.35),
      envMapIntensity: 0.40,
    });

    // Gentle moon-curvature drop beyond the flat r <= 1850 m battle zone so the horizon curves naturally into pitch-black space
    const dsCurveY = (x: number, z: number): number => {
      const r = Math.hypot(x, z);
      if (r <= 1850) return 0;
      const d = r - 1850;
      return -(d * d) / 74000;
    };

    const dsHalfSpan = 13000; // 26 km x 26 km endless curving mechanical horizon
    const crossZCenter = -190;
    const crossHalfW = 42; // 84 m wide perpendicular cross-trench matching A New Hope
    const trenchW = DS_TRENCH_HALF_W * 2;
    const trenchH = Math.abs(DS_TRENCH_DEPTH);

    // Build 4 colossal curved light-grey deck quadrants cleanly framing the intersecting Meridian Trench & Cross-Trench
    const buildCurvedQuad = (xMin: number, xMax: number, zMin: number, zMax: number) => {
      const qw = xMax - xMin;
      const qd = zMax - zMin;
      const cx = (xMin + xMax) * 0.5;
      const cz = (zMin + zMax) * 0.5;
      const geo = new THREE.PlaneGeometry(qw, qd, 44, 44);
      geo.rotateX(-Math.PI / 2);
      const pa = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pa.count; i++) {
        const wx = pa.getX(i) + cx;
        const wz = pa.getZ(i) + cz;
        pa.setY(i, dsCurveY(wx, wz));
      }
      geo.computeVertexNormals();
      const mat = makeTiledMat(Math.max(4, qw / 300), Math.max(4, qd / 300), 0xf0f3f7, 0.72, 0.08);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cx, 0, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    };

    g.add(
      buildCurvedQuad(-dsHalfSpan, -DS_TRENCH_HALF_W, crossZCenter + crossHalfW, dsHalfSpan),
      buildCurvedQuad(DS_TRENCH_HALF_W, dsHalfSpan, crossZCenter + crossHalfW, dsHalfSpan),
      buildCurvedQuad(-dsHalfSpan, -DS_TRENCH_HALF_W, -dsHalfSpan, crossZCenter - crossHalfW),
      buildCurvedQuad(DS_TRENCH_HALF_W, dsHalfSpan, -dsHalfSpan, crossZCenter - crossHalfW),
    );

    // 3. Deep Intersecting Equatorial Meridian Trench (z in [-12600, +12600]) + Secondary Cross-Trench (x in [-12600, +12600])
    const buildCurvedStrip = (len: number, width: number, alongZ: boolean, offsetConst: number, yOff: number, mat: THREE.Material) => {
      const geo = new THREE.PlaneGeometry(alongZ ? width : len, alongZ ? len : width, alongZ ? 2 : 72, alongZ ? 72 : 2);
      geo.rotateX(-Math.PI / 2);
      const pa = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pa.count; i++) {
        const wx = pa.getX(i) + (alongZ ? offsetConst : 0);
        const wz = pa.getZ(i) + (alongZ ? 0 : offsetConst);
        pa.setY(i, dsCurveY(wx, wz) + yOff);
      }
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat);
      if (alongZ) m.position.x = offsetConst;
      else m.position.z = offsetConst;
      m.receiveShadow = true;
      return m;
    };

    const buildCurvedWallSeg = (uMin: number, uMax: number, alongZ: boolean, wallPos: number, faceSign: number) => {
      const len = uMax - uMin;
      const uMid = (uMin + uMax) * 0.5;
      const segs = Math.max(8, Math.round(len / 340));
      const geo = new THREE.PlaneGeometry(len, trenchH, segs, 1);
      const pa = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pa.count; i++) {
        const uLocal = pa.getX(i);
        const v = pa.getY(i);
        const uWorld = uMid + (alongZ ? (faceSign > 0 ? -uLocal : uLocal) : (faceSign > 0 ? uLocal : -uLocal));
        const wx = alongZ ? wallPos : uWorld;
        const wz = alongZ ? uWorld : wallPos;
        pa.setY(i, v + dsCurveY(wx, wz) - trenchH * 0.5);
      }
      geo.computeVertexNormals();
      const wallMat = makeTiledArmorMat(Math.max(12, Math.round(len / 44)), 1.6, 0xe4e8ee, 0.70, 0.08);
      const m = new THREE.Mesh(geo, wallMat);
      if (alongZ) {
        m.position.set(wallPos, 0, uMid);
        m.rotation.y = faceSign > 0 ? Math.PI / 2 : -Math.PI / 2;
      } else {
        m.position.set(uMid, 0, wallPos);
        m.rotation.y = faceSign > 0 ? 0 : Math.PI;
      }
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };

    const trenchFloorMat = makeTiledArmorMat(3.2, 560, 0xc8cfd7, 0.74, 0.09);

    // Primary Meridian Trench floor + walls cleanly split around the Cross-Trench crossroads
    g.add(
      buildCurvedStrip(dsHalfSpan * 2, trenchW, true, 0, DS_TRENCH_DEPTH, trenchFloorMat),
      buildCurvedWallSeg(-dsHalfSpan, crossZCenter - crossHalfW, true, -DS_TRENCH_HALF_W, 1),
      buildCurvedWallSeg(crossZCenter + crossHalfW, dsHalfSpan, true, -DS_TRENCH_HALF_W, 1),
      buildCurvedWallSeg(-dsHalfSpan, crossZCenter - crossHalfW, true, DS_TRENCH_HALF_W, -1),
      buildCurvedWallSeg(crossZCenter + crossHalfW, dsHalfSpan, true, DS_TRENCH_HALF_W, -1),
    );
    // Secondary Cross-Trench floor + walls cleanly split around the Primary Meridian crossroads
    const crossFloorMat = makeTiledArmorMat(560, 2.8, 0xc2c9d1, 0.74, 0.09);
    g.add(
      buildCurvedStrip(dsHalfSpan * 2, crossHalfW * 2, false, crossZCenter, DS_TRENCH_DEPTH + 0.4, crossFloorMat),
      buildCurvedWallSeg(-dsHalfSpan, -DS_TRENCH_HALF_W, false, crossZCenter - crossHalfW, 1),
      buildCurvedWallSeg(DS_TRENCH_HALF_W, dsHalfSpan, false, crossZCenter - crossHalfW, 1),
      buildCurvedWallSeg(-dsHalfSpan, -DS_TRENCH_HALF_W, false, crossZCenter + crossHalfW, -1),
      buildCurvedWallSeg(DS_TRENCH_HALF_W, dsHalfSpan, false, crossZCenter + crossHalfW, -1),
    );

    // Authentic Episode IV light-grey mechanical trench floor conduit spine, twin coolant pipes & transverse floor ribs (no highway stripes)
    const trenchSpine = new THREE.Mesh(new THREE.BoxGeometry(7.8, 1.6, 5200), armorMid);
    trenchSpine.position.set(0, DS_TRENCH_DEPTH + 0.8, 0);
    trenchSpine.receiveShadow = true;
    g.add(trenchSpine);
    for (const ps of [-1, 1]) {
      const pipeRun = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.4, 5200), armorPale);
      pipeRun.position.set(ps * 6.4, DS_TRENCH_DEPTH + 0.7, 0);
      pipeRun.receiveShadow = true;
      g.add(pipeRun);
    }
    const floorRibCount = 104;
    const floorRibInst = new THREE.InstancedMesh(new THREE.BoxGeometry(trenchW - 8, 1.0, 3.4), armorSlate, floorRibCount);
    floorRibInst.receiveShadow = true;
    for (let i = 0; i < floorRibCount; i++) {
      const fz = -2400 + (i / (floorRibCount - 1)) * 4800;
      const cy = dsCurveY(0, fz);
      _m4.compose(_v1.set(0, cy + DS_TRENCH_DEPTH + 0.5, fz), _q1.identity(), _v2.set(1, 1, 1));
      floorRibInst.setMatrixAt(i, _m4);
    }
    floorRibInst.instanceMatrix.needsUpdate = true;
    g.add(floorRibInst);

    // Light-grey armored coping lip curbs along both Primary Meridian Trench & Cross-Trench rims
    for (const s of [-1, 1]) {
      const curbN = new THREE.Mesh(new THREE.BoxGeometry(8.5, 3.2, 3200), armorPale);
      curbN.position.set(s * (DS_TRENCH_HALF_W + 4.25), 1.6, crossZCenter - crossHalfW - 1600);
      curbN.castShadow = true;
      curbN.receiveShadow = true;
      const curbS = new THREE.Mesh(new THREE.BoxGeometry(8.5, 3.2, 3200), armorPale);
      curbS.position.set(s * (DS_TRENCH_HALF_W + 4.25), 1.6, crossZCenter + crossHalfW + 1600);
      curbS.castShadow = true;
      curbS.receiveShadow = true;
      const crossCurbW = new THREE.Mesh(new THREE.BoxGeometry(3200, 3.0, 8.0), armorPale);
      crossCurbW.position.set(-DS_TRENCH_HALF_W - 1600, 1.5, crossZCenter + s * (crossHalfW + 4.0));
      crossCurbW.castShadow = true;
      crossCurbW.receiveShadow = true;
      const crossCurbE = new THREE.Mesh(new THREE.BoxGeometry(3200, 3.0, 8.0), armorPale);
      crossCurbE.position.set(DS_TRENCH_HALF_W + 1600, 1.5, crossZCenter + s * (crossHalfW + 4.0));
      crossCurbE.castShadow = true;
      crossCurbE.receiveShadow = true;
      g.add(curbN, curbS, crossCurbW, crossCurbE);
    }

    // Authentic 1977 light-grey structural buttress ribs, conduit ledges & stepped equipment boxes along trench walls
    const ribsPerSide = 88;
    const ribCount = ribsPerSide * 2;
    const ribGeo = new THREE.BoxGeometry(5.6, trenchH - 1.5, 7.6);
    const ribInst = new THREE.InstancedMesh(ribGeo, armorMid, ribCount);
    ribInst.castShadow = true;
    ribInst.receiveShadow = true;
    const ledgeGeo = new THREE.BoxGeometry(3.6, 3.0, 26);
    const ledgeInst = new THREE.InstancedMesh(ledgeGeo, armorLight, ribCount);
    ledgeInst.castShadow = true;
    ledgeInst.receiveShadow = true;
    const wallModGeo = new THREE.BoxGeometry(3.2, 9.5, 15);
    const wallModInst = new THREE.InstancedMesh(wallModGeo, armorPale, ribCount);
    wallModInst.castShadow = true;
    wallModInst.receiveShadow = true;
    let rIdx = 0;
    for (let i = 0; i < ribsPerSide; i++) {
      const rz = -2500 + (i / (ribsPerSide - 1)) * 5000;
      const inCross = Math.abs(rz - crossZCenter) < crossHalfW + 14;
      const cy = dsCurveY(DS_TRENCH_HALF_W, rz);
      for (const s of [-1, 1]) {
        if (inCross) {
          _m4.compose(_v1.set(0, -9999, 0), _q1.identity(), _v2.set(0.01, 0.01, 0.01));
          ribInst.setMatrixAt(rIdx, _m4);
          ledgeInst.setMatrixAt(rIdx, _m4);
          wallModInst.setMatrixAt(rIdx, _m4);
        } else {
          _m4.compose(_v1.set(s * (DS_TRENCH_HALF_W - 2.2), cy - trenchH * 0.5, rz), _q1.identity(), _v2.set(1, 1, 1));
          ribInst.setMatrixAt(rIdx, _m4);
          _m4.compose(_v1.set(s * (DS_TRENCH_HALF_W - 1.5), cy - trenchH * (0.26 + (i % 3) * 0.2), rz + 13), _q1.identity(), _v2.set(1, 1, 1));
          ledgeInst.setMatrixAt(rIdx, _m4);
          _m4.compose(_v1.set(s * (DS_TRENCH_HALF_W - 1.4), cy - trenchH * (0.62 - (i % 2) * 0.24), rz - 12), _q1.identity(), _v2.set(1, 1, 1));
          wallModInst.setMatrixAt(rIdx, _m4);
        }
        rIdx++;
      }
    }
    ribInst.instanceMatrix.needsUpdate = true;
    ledgeInst.instanceMatrix.needsUpdate = true;
    wallModInst.instanceMatrix.needsUpdate = true;
    g.add(ribInst, ledgeInst, wallModInst);

    // 4. 9 Colossal Overhead Trench Brace Archways / Deflection Bridges in crisp light-grey Imperial plating
    const archZs = [1120, 840, 560, 280, 0, -560, -840, -1120, -1340];
    for (const az of archZs) {
      const arch = new THREE.Group();
      arch.position.set(0, 0, az);
      const beam = new THREE.Mesh(new THREE.BoxGeometry(trenchW + 18, 8.2, 16), armorLight);
      beam.position.set(0, 1.2, 0);
      beam.castShadow = true;
      beam.receiveShadow = true;
      const underRib = new THREE.Mesh(new THREE.BoxGeometry(trenchW + 6, 3.6, 9.5), armorSlate);
      underRib.position.set(0, -4.6, 0);
      underRib.castShadow = true;
      underRib.receiveShadow = true;
      for (const s of [-1, 1]) {
        const anchor = new THREE.Mesh(new THREE.BoxGeometry(22, 15, 24), armorPale);
        anchor.position.set(s * (DS_TRENCH_HALF_W + 13), 7.5, 0);
        anchor.castShadow = true;
        anchor.receiveShadow = true;
        arch.add(anchor);
      }
      arch.add(beam, underRib);
      g.add(arch);

      // Collider ONLY on the top lintel beam so flying underneath (y in [-62, -9]) is 100% clear
      this.mapColliders.death_star.push({
        pos: new THREE.Vector3(0, 1.5, az),
        radius: DS_TRENCH_HALF_W + 6,
        kind: 'box',
        hx: DS_TRENCH_HALF_W + 6,
        hy: 5.5,
        hz: 10.0,
      });
    }

    // 5. Iconic Thermal Exhaust Port & Core Reactor Shaft at (0, -58, -1480) (Worth -6 Empire Tickets)
    const exhaustZ = -1480;
    const exhaustGroup = new THREE.Group();
    exhaustGroup.position.set(0, DS_TRENCH_DEPTH + 4, exhaustZ);

    const reactorPlinth = new THREE.Mesh(new THREE.CylinderGeometry(18, 24, 15, 14), armorMid);
    reactorPlinth.position.y = 7.5;
    reactorPlinth.castShadow = true;
    reactorPlinth.receiveShadow = true;
    const portCollar = new THREE.Mesh(new THREE.TorusGeometry(13.5, 2.8, 8, 22).rotateX(Math.PI / 2), armorPale);
    portCollar.position.y = 15.2;
    const exhaustGlowMat = new THREE.MeshBasicMaterial({ color: 0xdfe5ee });
    const portCore = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 10.5, 4.8, 18), armorRecess);
    portCore.position.y = 14.0;
    const portTargetRing = new THREE.Mesh(new THREE.TorusGeometry(17.5, 1.2, 6, 22).rotateX(Math.PI / 2), exhaustGlowMat);
    portTargetRing.position.y = 17.5;

    // Subtle vertical thermal reactor exhaust shimmer plume rising from the port
    this.deathStarExhaustBeamMat = new THREE.MeshBasicMaterial({
      color: 0xd8e0ea,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.deathStarExhaustBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(4.8, 9.6, 112, 12, 1, true),
      this.deathStarExhaustBeamMat,
    );
    this.deathStarExhaustBeam.position.y = 70;

    // Pre-allocated blazing cyan-amber reactor chain-explosion plume (hidden until ds-exhaust-port is destroyed; ZERO dynamic lights)
    this.deathStarChainPlumeMat = new THREE.MeshBasicMaterial({
      color: 0xffa83c,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const chainPlumeGeo = new THREE.CylinderGeometry(16, 42, 480, 14, 1, true);
    chainPlumeGeo.translate(0, 240, 0);
    this.deathStarChainPlumeMesh = new THREE.Mesh(chainPlumeGeo, this.deathStarChainPlumeMat);
    this.deathStarChainPlumeMesh.position.y = 14;
    this.deathStarChainPlumeMesh.scale.set(1, 0.05, 1);
    this.deathStarChainPlumeMesh.visible = false;

    this.deathStarChainCoreMat = new THREE.MeshBasicMaterial({
      color: 0x6ef6ff,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const chainCoreGeo = new THREE.CylinderGeometry(7, 19, 460, 12, 1, true);
    chainCoreGeo.translate(0, 230, 0);
    this.deathStarChainCoreMesh = new THREE.Mesh(chainCoreGeo, this.deathStarChainCoreMat);
    this.deathStarChainCoreMesh.position.y = 14;
    this.deathStarChainCoreMesh.scale.set(1, 0.05, 1);
    this.deathStarChainCoreMesh.visible = false;

    // Light-grey North trench reactor bulkhead rising behind the exhaust port
    const bulkhead = new THREE.Mesh(new THREE.BoxGeometry(trenchW + 24, 92, 38), armorLight);
    bulkhead.position.set(0, 42, -72);
    bulkhead.castShadow = true;
    bulkhead.receiveShadow = true;
    const bulkheadTrim = new THREE.Mesh(new THREE.BoxGeometry(66, 12, 6), armorSlate);
    bulkheadTrim.position.set(0, 48, -51);

    exhaustGroup.add(
      reactorPlinth,
      portCollar,
      portCore,
      portTargetRing,
      this.deathStarExhaustBeam,
      this.deathStarChainPlumeMesh,
      this.deathStarChainCoreMesh,
      bulkhead,
      bulkheadTrim,
    );
    g.add(exhaustGroup);

    this.deathStarExhaustObj = this.createObjective(
      'death_star',
      'ds-exhaust-port',
      'Thermal Exhaust Port',
      'empire',
      new THREE.Vector3(0, DS_TRENCH_DEPTH + 18, exhaustZ),
      28,
      1200,
      exhaustGroup,
      [portCore, portTargetRing],
      [exhaustGlowMat],
      () => {
        this.triggerDeathStarChainReaction();
      },
      undefined,
      35,
    );

    // 6. Dense Low-Relief Multi-Tiered 1977 Episode IV Light-Grey ILM Greeble Carpet (matching A New Hope)
    const mob = this.game.input.isMobile;
    const rimBlockCount = mob ? 170 : 340;
    const paleBlockCount = mob ? 420 : 880;
    const lowBlockCount = mob ? 600 : 1280;
    const midBlockCount = mob ? 450 : 960;
    const slateBlockCount = mob ? 260 : 540;
    const pipeCount = mob ? 150 : 320;
    const siloCount = mob ? 150 : 320;

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const rimInst = new THREE.InstancedMesh(unitBox, armorLight, rimBlockCount);
    const paleInst = new THREE.InstancedMesh(unitBox, armorPale, paleBlockCount);
    const lowInst = new THREE.InstancedMesh(unitBox, armorLight, lowBlockCount);
    const midInst = new THREE.InstancedMesh(unitBox, armorMid, midBlockCount);
    const slateInst = new THREE.InstancedMesh(unitBox, armorSlate, slateBlockCount);
    const pipeInst = new THREE.InstancedMesh(unitBox, armorPale, pipeCount);
    const siloInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1.04, 1, 12), armorPale, siloCount);

    for (const im of [rimInst, paleInst, lowInst, midInst, slateInst, pipeInst, siloInst]) {
      im.castShadow = true;
      im.receiveShadow = true;
    }

    // Continuous stepped light-grey rim blocks directly hugging both trenches so the canyon rims look densely sculpted
    for (let i = 0; i < rimBlockCount; i++) {
      const alongMain = i < Math.floor(rimBlockCount * 0.64);
      const side = i % 2 === 0 ? -1 : 1;
      let bx = 0;
      let bz = 0;
      let bw = 20 + rnd() * 28;
      let bd = 24 + rnd() * 44;
      if (alongMain) {
        const ord = Math.floor(i / 2);
        const tot = Math.max(1, Math.floor(rimBlockCount * 0.32) - 1);
        bz = -2200 + (ord / tot) * 4400 + (rnd() - 0.5) * 26;
        if (Math.abs(bz - crossZCenter) < crossHalfW + bd * 0.5 + 8) {
          bz += bz >= crossZCenter ? crossHalfW + bd * 0.5 + 14 : -(crossHalfW + bd * 0.5 + 14);
        }
        bx = side * (DS_TRENCH_HALF_W + 7 + bw * 0.5 + rnd() * 14);
      } else {
        bw = 26 + rnd() * 46;
        bd = 18 + rnd() * 26;
        const ord = Math.floor((i - Math.floor(rimBlockCount * 0.64)) / 2);
        const tot = Math.max(1, Math.floor(rimBlockCount * 0.18) - 1);
        bx = -2100 + (ord / tot) * 4200 + (rnd() - 0.5) * 28;
        if (Math.abs(bx) < DS_TRENCH_HALF_W + bw * 0.5 + 8) {
          bx += bx >= 0 ? DS_TRENCH_HALF_W + bw * 0.5 + 14 : -(DS_TRENCH_HALF_W + bw * 0.5 + 14);
        }
        bz = crossZCenter + side * (crossHalfW + 6 + bd * 0.5 + rnd() * 12);
      }
      const bh = 2.4 + rnd() * 7.8;
      const cy = dsCurveY(bx, bz);
      _m4.compose(_v1.set(bx, cy + bh * 0.5 - 1.2, bz), _q1.identity(), _v2.set(bw, bh + 2.4, bd));
      rimInst.setMatrixAt(i, _m4);
    }

    const pickSurfaceXZ = (minAbsX: number, maxAbsX: number, maxAbsZ: number, padX = 20, padZ = 20): [number, number] => {
      for (let attempt = 0; attempt < 12; attempt++) {
        const side = rnd() < 0.5 ? -1 : 1;
        // Tightly interlocked ILM greeble density across the +/-1,800 m combat zone, tapering smoothly out to the horizon
        const u = Math.pow(rnd(), 2.15);
        const sx = side * (minAbsX + padX + u * (maxAbsX - minAbsX - padX));
        const sz = (rnd() < 0.5 ? -1 : 1) * Math.pow(rnd(), 1.95) * maxAbsZ;
        if (Math.abs(sz - crossZCenter) < crossHalfW + padZ) continue;
        return [sx, sz];
      }
      return [DS_TRENCH_HALF_W + 160, 420];
    };

    // Broad low-relief light-grey hull terrace plates (bh = 1.8..6.8 m)
    for (let i = 0; i < paleBlockCount; i++) {
      const bw = 32 + rnd() * 82;
      const bd = 32 + rnd() * 92;
      const bh = 1.8 + rnd() * 5.2;
      const [bx, bz] = pickSurfaceXZ(DS_TRENCH_HALF_W + 8, 5600, 5600, bw * 0.5 + 4, bd * 0.5 + 4);
      const cy = dsCurveY(bx, bz);
      _m4.compose(_v1.set(bx, cy + bh * 0.5 - 1.5, bz), _q1.identity(), _v2.set(bw, bh + 3.0, bd));
      paleInst.setMatrixAt(i, _m4);
    }
    for (let i = 0; i < lowBlockCount; i++) {
      const bw = 34 + rnd() * 88;
      const bd = 34 + rnd() * 96;
      const bh = 2.2 + rnd() * 6.4;
      const [bx, bz] = pickSurfaceXZ(DS_TRENCH_HALF_W + 8, 5800, 5800, bw * 0.5 + 4, bd * 0.5 + 4);
      const cy = dsCurveY(bx, bz);
      _m4.compose(_v1.set(bx, cy + bh * 0.5 - 1.5, bz), _q1.identity(), _v2.set(bw, bh + 3.0, bd));
      lowInst.setMatrixAt(i, _m4);
    }
    // Crisp stepped mid-relief mechanical superstructures (bh = 4.2..13.5 m, never tall dark skyscrapers)
    for (let i = 0; i < midBlockCount; i++) {
      const bw = 14 + rnd() * 44;
      const bd = 14 + rnd() * 50;
      const bh = 4.2 + rnd() * 9.5;
      const [bx, bz] = pickSurfaceXZ(DS_TRENCH_HALF_W + 12, 4900, 4900, bw * 0.5 + 6, bd * 0.5 + 6);
      const cy = dsCurveY(bx, bz);
      _m4.compose(_v1.set(bx, cy + bh * 0.5 - 1.0, bz), _q1.identity(), _v2.set(bw, bh + 2.0, bd));
      midInst.setMatrixAt(i, _m4);
    }
    for (let i = 0; i < slateBlockCount; i++) {
      const bw = 12 + rnd() * 36;
      const bd = 12 + rnd() * 42;
      const bh = 3.2 + rnd() * 7.8;
      const [bx, bz] = pickSurfaceXZ(DS_TRENCH_HALF_W + 14, 4600, 4600, bw * 0.5 + 6, bd * 0.5 + 6);
      const cy = dsCurveY(bx, bz);
      _m4.compose(_v1.set(bx, cy + bh * 0.5 - 0.8, bz), _q1.identity(), _v2.set(bw, bh + 1.6, bd));
      slateInst.setMatrixAt(i, _m4);
    }
    // Orthogonal horizontal surface conduit & girder runs
    for (let i = 0; i < pipeCount; i++) {
      const alongX = rnd() < 0.5;
      const plen = 44 + rnd() * 88;
      const pw = 3.2 + rnd() * 3.4;
      const ph = 2.0 + rnd() * 2.6;
      const bw = alongX ? plen : pw;
      const bd = alongX ? pw : plen;
      const [px, pz] = pickSurfaceXZ(DS_TRENCH_HALF_W + 14, 4500, 4500, bw * 0.5 + 6, bd * 0.5 + 6);
      const cy = dsCurveY(px, pz);
      _m4.compose(_v1.set(px, cy + ph * 0.5, pz), _q1.identity(), _v2.set(bw, ph, bd));
      pipeInst.setMatrixAt(i, _m4);
    }
    // Clustered low-profile cylindrical tank batteries (2 to 3 adjacent pods per site, matching Image 2)
    let sIdx = 0;
    while (sIdx < siloCount) {
      const cluster = Math.min(siloCount - sIdx, 2 + Math.floor(rnd() * 2));
      const sr = 4.5 + rnd() * 7.5;
      const sh = 4.2 + rnd() * 7.4;
      const [cx, cz] = pickSurfaceXZ(DS_TRENCH_HALF_W + 18, 4200, 4200, sr * 3 + 12, sr * 3 + 12);
      const alongZ = rnd() < 0.5;
      for (let c = 0; c < cluster; c++) {
        const off = (c - (cluster - 1) * 0.5) * (sr * 2.35);
        const sx = cx + (alongZ ? 0 : off);
        const sz = cz + (alongZ ? off : 0);
        const cy = dsCurveY(sx, sz);
        _m4.compose(_v1.set(sx, cy + sh * 0.5 - 0.8, sz), _q1.identity(), _v2.set(sr, sh + 1.6, sr));
        siloInst.setMatrixAt(sIdx++, _m4);
      }
    }

    rimInst.instanceMatrix.needsUpdate = true;
    paleInst.instanceMatrix.needsUpdate = true;
    lowInst.instanceMatrix.needsUpdate = true;
    midInst.instanceMatrix.needsUpdate = true;
    slateInst.instanceMatrix.needsUpdate = true;
    pipeInst.instanceMatrix.needsUpdate = true;
    siloInst.instanceMatrix.needsUpdate = true;
    g.add(rimInst, paleInst, lowInst, midInst, slateInst, pipeInst, siloInst);

    // 7. 64 Tapered Episode IV Light-Grey Imperial Turbolaser Towers firing vivid green AA bolts skyward
    this.deathStarTurrets = [];
    const turretCount = 64;
    const tPlinthInst = new THREE.InstancedMesh(new THREE.BoxGeometry(15.5, 5.5, 15.5), armorMid, turretCount);
    const tShaftGeo = new THREE.CylinderGeometry(5.0, 8.2, 26, 4);
    tShaftGeo.rotateY(Math.PI * 0.25);
    const tBaseInst = new THREE.InstancedMesh(tShaftGeo, armorLight, turretCount);
    const tHeadInst = new THREE.InstancedMesh(new THREE.BoxGeometry(9.8, 6.8, 11.8), armorPale, turretCount);
    const tBarrelGeo = new THREE.CylinderGeometry(0.65, 0.9, 13.5, 6);
    tBarrelGeo.rotateX(Math.PI * 0.5 - 0.34);
    const tBarrelInst = new THREE.InstancedMesh(tBarrelGeo, armorRecess, turretCount * 2);

    for (const tm of [tPlinthInst, tBaseInst, tHeadInst, tBarrelInst]) {
      tm.castShadow = true;
      tm.receiveShadow = true;
    }

    let tbIdx = 0;
    for (let i = 0; i < turretCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 2);
      const tx = side * (DS_TRENCH_HALF_W + 26 + (row % 4) * 115 + rnd() * 52);
      let tz = -1720 + (row / 31) * 3440 + (rnd() - 0.5) * 80;
      if (Math.abs(tz - crossZCenter) < crossHalfW + 20) {
        tz += tz >= crossZCenter ? crossHalfW + 24 : -(crossHalfW + 24);
      }
      const cy = dsCurveY(tx, tz);
      const th = 22 + (row % 3) * 7;
      const sY = th / 26;
      const yaw = rnd() * Math.PI * 2;

      _m4.compose(_v1.set(tx, cy + 2.75, tz), _q1.identity(), _v2.set(1, 1, 1));
      tPlinthInst.setMatrixAt(i, _m4);
      _m4.compose(_v1.set(tx, cy + 5.5 + th * 0.5, tz), _q1.identity(), _v2.set(1, sY, 1));
      tBaseInst.setMatrixAt(i, _m4);

      const headY = cy + 5.5 + th + 3.2;
      _q1.setFromAxisAngle(_upAxis, yaw);
      _m4.compose(_v1.set(tx, headY, tz), _q1, _v2.set(1, 1, 1));
      tHeadInst.setMatrixAt(i, _m4);

      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);
      for (const bs of [-2.4, 2.4]) {
        const bx = tx + cosY * bs + sinY * 8.4;
        const bz = tz - sinY * bs + cosY * 8.4;
        _m4.compose(_v1.set(bx, headY + 2.2, bz), _q1, _v2.set(1, 1, 1));
        tBarrelInst.setMatrixAt(tbIdx++, _m4);
      }

      this.deathStarTurrets.push(new THREE.Vector3(tx, headY + 8, tz));
    }
    tPlinthInst.instanceMatrix.needsUpdate = true;
    tBaseInst.instanceMatrix.needsUpdate = true;
    tHeadInst.instanceMatrix.needsUpdate = true;
    tBarrelInst.instanceMatrix.needsUpdate = true;
    g.add(tPlinthInst, tBaseInst, tHeadInst, tBarrelInst);

    // 8. 3 Heavy Episode IV Light-Grey Imperial Turbolaser Control Towers (Empire Objectives, zero red neon rings)
    const heavyTowerSpecs: [string, string, number, number, number][] = [
      ['ds-tower-north', 'North Turbolaser Control Tower', -165, -680, 0.55],
      ['ds-tower-mid', 'Central Deflector Tower', 170, -80, -0.75],
      ['ds-tower-south', 'South Turbolaser Control Tower', -175, 540, 0.35],
    ];
    const heavyShaftGeo = new THREE.CylinderGeometry(11.2, 16.5, 54, 4);
    heavyShaftGeo.rotateY(Math.PI * 0.25);
    for (const [id, label, tx, tz, tyaw] of heavyTowerSpecs) {
      const tg = new THREE.Group();
      tg.position.set(tx, 0, tz);

      const baseLow = new THREE.Mesh(new THREE.BoxGeometry(38, 12, 38), armorMid);
      baseLow.position.y = 6;
      const baseMid = new THREE.Mesh(new THREE.BoxGeometry(30, 10, 30), armorLight);
      baseMid.position.y = 17;
      const shaft = new THREE.Mesh(heavyShaftGeo, armorLight);
      shaft.position.y = 49;
      const neck = new THREE.Mesh(new THREE.BoxGeometry(19, 6, 19), armorSlate);
      neck.position.y = 78;

      const turretPivot = new THREE.Group();
      turretPivot.position.y = 88;
      turretPivot.rotation.y = tyaw;

      const head = new THREE.Mesh(new THREE.BoxGeometry(25, 14, 29), armorPale);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(19, 3.6, 21), armorLight);
      crown.position.y = 8.6;
      const mantlet = new THREE.Mesh(new THREE.BoxGeometry(16, 7.6, 6.4), armorSlate);
      mantlet.position.set(0, 0.4, 15.2);

      const gunGeo = new THREE.CylinderGeometry(1.35, 1.85, 28, 8);
      gunGeo.rotateX(Math.PI * 0.5 - 0.28);
      const gunL = new THREE.Mesh(gunGeo, armorRecess);
      gunL.position.set(-4.8, 3.8, 28.0);
      const gunR = new THREE.Mesh(gunGeo, armorRecess);
      gunR.position.set(4.8, 3.8, 28.0);

      turretPivot.add(head, crown, mantlet, gunL, gunR);
      tg.add(baseLow, baseMid, shaft, neck, turretPivot);
      tg.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      g.add(tg);

      this.deathStarTurrets.push(new THREE.Vector3(tx, 102, tz));

      this.mapColliders.death_star.push({
        pos: new THREE.Vector3(tx, 49, tz),
        radius: 26,
        kind: 'box',
        hx: 19,
        hy: 49,
        hz: 19,
      });

      this.createObjective(
        'death_star',
        id,
        label,
        'empire',
        new THREE.Vector3(tx, 88, tz),
        34,
        280,
        tg,
        [head, crown, mantlet, gunL, gunR],
        [],
      );
    }

    // 9. 3 Rebel / Republic Assault Cruisers hovering high above the Death Star meridian (Alliance Objectives)
    const cruiserSpecs: [string, string, number, number, number][] = [
      ['ds-cruiser-west', 'Assault Frigate Redline', -430, 265, 740],
      ['ds-cruiser-center', 'Assault Frigate Yavin Wing', 0, 315, 920],
      ['ds-cruiser-east', 'Assault Frigate Starlight', 440, 255, 720],
    ];
    const cruiserFlareMat = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0x62ecff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const [id, label, cx, cy, cz] of cruiserSpecs) {
      const cg = new THREE.Group();
      cg.position.set(cx, cy, cz);
      cg.rotation.y = Math.PI;
      cg.scale.setScalar(1.45);

      const cGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff });
      const cRing = new THREE.Mesh(new THREE.TorusGeometry(16, 1.2, 6, 18).rotateX(Math.PI / 2), cGlow);
      cRing.position.set(0, 12, 0);

      const coreMeshes: THREE.Mesh[] = [cRing];
      const fotgNeb = cloneFotgSafe('nebulonb') ?? cloneFotgSafe('cr90');
      if (fotgNeb) {
        cg.add(fotgNeb);
        attachCapitalEngineGlows(fotgNeb, (fotgNeb.userData.fotgKey as 'nebulonb' | 'cr90') ?? 'nebulonb', {
          color: 0x6ce8ff,
          lite: this.game.isMobileGraphics,
        });
        cg.add(cRing);
        void cruiserFlareMat;
      } else {
        const bow = new THREE.Mesh(new THREE.BoxGeometry(20, 22, 42), armorLight);
        bow.position.set(0, 3, 34);
        const spar = new THREE.Mesh(new THREE.BoxGeometry(7, 6, 54), armorRecess);
        spar.position.set(0, 1, -8);
        const stern = new THREE.Mesh(new THREE.BoxGeometry(16, 14, 24), armorMid);
        stern.position.set(0, 1, -44);
        const sp = new THREE.Sprite(cruiserFlareMat);
        sp.position.set(0, 1, -58);
        sp.scale.set(28, 20, 1);
        cg.add(bow, spar, stern, sp, cRing);
        coreMeshes.push(bow);
      }

      g.add(cg);
      this.registerFittedShipColliders('death_star', cg, Math.PI, undefined, 8);
      this.createObjective(
        'death_star',
        id,
        label,
        'alliance',
        new THREE.Vector3(cx, cy + 8, cz),
        34,
        260,
        cg,
        coreMeshes,
        [cGlow],
      );
    }

    // 10. Flanking Horizon Capital Ships trading overhead turbolaser salvos (Colossal ISD + MC80 Home One)
    const flankIsdGroup = new THREE.Group();
    flankIsdGroup.position.set(1480, 680, -1620);
    flankIsdGroup.rotation.y = -0.52;
    flankIsdGroup.scale.setScalar(3.15);
    const flankIsd = cloneFotgSafe('isd');
    if (flankIsd) {
      flankIsdGroup.add(flankIsd);
      attachCapitalEngineGlows(flankIsd, 'isd', { color: 0x62ecff, lite: this.game.isMobileGraphics });
    } else {
      const wedgeFallback = new THREE.Mesh(new THREE.ConeGeometry(88, 310, 4).rotateX(Math.PI / 2), armorLight);
      wedgeFallback.scale.set(1.0, 0.28, 1.0);
      flankIsdGroup.add(wedgeFallback);
    }
    g.add(flankIsdGroup);
    this.registerFittedShipColliders('death_star', flankIsdGroup, -0.52, undefined, 10);

    const flankHomeOneGroup = new THREE.Group();
    flankHomeOneGroup.position.set(-1480, 640, 1620);
    flankHomeOneGroup.rotation.y = Math.PI - 0.48;
    flankHomeOneGroup.scale.setScalar(2.95);
    const flankHomeOne = cloneFotgSafe('homeone');
    if (flankHomeOne) {
      flankHomeOneGroup.add(flankHomeOne);
      attachCapitalEngineGlows(flankHomeOne, 'homeone', { color: 0x6ce8ff, lite: this.game.isMobileGraphics });
    } else {
      const mcFallback = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), armorLight);
      mcFallback.scale.set(48, 24, 140);
      flankHomeOneGroup.add(mcFallback);
    }
    g.add(flankHomeOneGroup);
    this.registerFittedShipColliders('death_star', flankHomeOneGroup, Math.PI - 0.48, undefined, 8);

    // Imperial Gozanti Light Cruisers & Sentinel Shuttle escorting the Death Star orbital perimeter
    this.spawnAmbientPatrolCraft(g, 'death_star', 'gcw', 'gozanti', 1.35, 680, 340, -760, 320, 240, 0.11, 0.8);
    this.spawnAmbientPatrolCraft(g, 'death_star', 'gcw', 'sentinel_shuttle', 1.1, -640, 290, -520, 260, 210, -0.14, 2.7);
  }

  private triggerDeathStarVaderPursuit(playerShip: Ship): void {
    this.deathStarVaderTriggered = true;
    this.deathStarVaderPursuitT = 32.0;
    this.deathStarVaderIndices.length = 0;

    this.game.hud?.toast("VADER'S BLACK SQUADRON IN THE TRENCH -- WATCH YOUR SIX!", '#ff4e42');
    this.game.input?.rumble(260, 0.45, 0.65);

    // Pick 3 active Imperial fighter slots to vector into tight Black Squadron trench pursuit behind the player
    const picked: number[] = [];
    for (let i = 0; i < this.fighters.length && picked.length < 3; i++) {
      const f = this.fighters[i];
      if (!f.slotActive || f.faction !== 'empire' || f.isUniqueHero || f.escortSlot >= 0) continue;
      picked.push(i);
    }
    if (picked.length < 3) {
      for (let i = 0; i < this.fighters.length && picked.length < 3; i++) {
        const f = this.fighters[i];
        if (!f.slotActive || f.faction !== 'empire' || picked.includes(i)) continue;
        picked.push(i);
      }
    }

    const baseX = clamp(playerShip.pos.x, -DS_TRENCH_HALF_W + 18, DS_TRENCH_HALF_W - 18);
    const baseY = clamp(playerShip.pos.y + 8, DS_TRENCH_DEPTH + 22, 34);
    const baseZ = playerShip.pos.z + 185;
    const offsets: [number, number, number][] = [
      [0, 0, 0],
      [-15, 5, 28],
      [15, 5, 28],
    ];

    for (let k = 0; k < picked.length; k++) {
      const idx = picked[k];
      const f = this.fighters[idx];
      if (k === 0) {
        // Promote leader slot into Darth Vader's bent-wing TIE Advanced (restored cleanly via restoreFighterBaseSpec!)
        if (!f.baseSpec) {
          f.baseSpec = {
            variant: f.variant,
            name: f.name,
            role: f.role,
            built: f.built,
            maxHp: f.maxHp,
            baseSpeed: f.baseSpeed,
            turnRate: f.turnRate,
            radius: f.radius,
          };
        }
        const vaderBuilt = this.buildAssaultFighterMesh(asShipVariant('tie_avenger'), 0);
        f.group.remove(f.built.model);
        f.built = vaderBuilt;
        f.group.add(vaderBuilt.model);
        f.variant = asShipVariant('tie_avenger');
        f.name = "Darth Vader's TIE Advanced";
        f.role = 'fighter';
        f.maxHp = 115;
        f.hp = 115;
        f.baseSpeed = 148;
        f.speed = 148;
        f.turnRate = 3.7;
        f.isUniqueHero = true;
      } else {
        f.name = k === 1 ? 'Black Two TIE' : 'Black Three TIE';
        f.role = 'fighter';
        f.hp = f.maxHp;
        f.baseSpeed = Math.max(f.baseSpeed, 136);
        f.speed = f.baseSpeed;
      }

      f.alive = true;
      f.respawnT = 0;
      f.group.visible = true;
      const [ox, oy, oz] = offsets[k];
      f.pos.set(
        clamp(baseX + ox, -DS_TRENCH_HALF_W + 10, DS_TRENCH_HALF_W - 10),
        baseY + oy,
        baseZ + oz,
      );
      _v1.copy(playerShip.pos).sub(f.pos).normalize();
      _v4.copy(_v1).negate();
      _m4.lookAt(_v2.set(0, 0, 0), _v4, _upAxis);
      f.quat.setFromRotationMatrix(_m4);
      f.vel.copy(_v1).multiplyScalar(f.speed);
      f.group.position.copy(f.pos);
      f.group.quaternion.copy(f.quat);
      f.aiState = 'engage';
      f.stateT = 22.0;
      f.retargetT = 22.0;
      f.signedYawAccum = 0;
      f.chasingPlayer = true;
      f.fireCD = 0.45 + k * 0.25;
      this.deathStarVaderIndices.push(idx);
    }
    this.rebuildTargets();
  }

  private triggerDeathStarChainReaction(): void {
    if (this.deathStarExhaustBeam) this.deathStarExhaustBeam.visible = false;
    if (this.deathStarChainActive) return;
    this.deathStarChainActive = true;
    this.deathStarChainT = 0;
    this.deathStarChainBlastAcc = 0;
    this.deathStarChainPlumeAcc = 0;
    this.deathStarChainTicketAcc = 0;
    this.deathStarVaderPursuitT = 0;

    if (this.deathStarChainPlumeMesh) {
      this.deathStarChainPlumeMesh.visible = true;
      this.deathStarChainPlumeMesh.scale.set(1.0, 0.12, 1.0);
    }
    if (this.deathStarChainCoreMesh) {
      this.deathStarChainCoreMesh.visible = true;
      this.deathStarChainCoreMesh.scale.set(1.0, 0.14, 1.0);
    }
    if (this.deathStarChainPlumeMat) this.deathStarChainPlumeMat.opacity = 0.92;
    if (this.deathStarChainCoreMat) this.deathStarChainCoreMat.opacity = 0.98;

    const portPos = this.deathStarExhaustObj?.pos ?? _v5.set(0, DS_TRENCH_DEPTH + 18, -1480);
    this.game.fx.explosion(portPos, 6.4);
    this.game.fx.flash(portPos, 0x70f8ff, 68, 1.05);
    this.game.fx.burst(portPos, 0x6ef6ff, 95, 58, { life: 1.8, gravity: 0, up: 42, drag: 0.7 });
    this.game.fx.burst(portPos, 0xffa638, 110, 62, { life: 2.0, gravity: 0, up: 55, drag: 0.7 });
    this.game.debris?.burst(portPos, 24, 3.0, 92);
    this.game.hud?.flare('#66f4ff', 0.95, 0.5, 0.45, 0.95);
    this.game.hud?.toast('GREAT SHOT! CLEAR THE SURFACE!', '#ffd84f');
    this.game.input?.rumble(520, 0.85, 0.95);
  }

  private updateDeathStar(dt: number): void {
    if (this.deathStarSkyboxGroup) {
      this.deathStarSkyboxGroup.position.copy(this.game.camera.position);
    }

    this.deathStarExhaustToastCD = Math.max(0, this.deathStarExhaustToastCD - dt);
    if (this.deathStarVaderPursuitT > 0) {
      this.deathStarVaderPursuitT = Math.max(0, this.deathStarVaderPursuitT - dt);
    }

    // Pulse Thermal Exhaust Port plasma glow
    if (this.deathStarExhaustBeamMat && this.deathStarExhaustObj?.alive) {
      this.deathStarExhaustBeamMat.opacity = 0.34 + Math.sin(this.elapsed * 5.2) * 0.14;
    }

    const playerShip = this.game.activeShip;
    const playerPos = playerShip?.pos;

    // Trigger Vader's Black Squadron trench pursuit when an Alliance player dives deep into the Meridian Trench
    if (
      !this.deathStarVaderTriggered &&
      this.playerFaction === 'alliance' &&
      this.deathStarExhaustObj?.alive &&
      playerShip &&
      playerShip.state === 'flying' &&
      playerPos &&
      playerPos.z < -400 &&
      playerPos.y < 40
    ) {
      this.triggerDeathStarVaderPursuit(playerShip);
    }

    // 10-Second Chain-Explosion Victory Sequence after Thermal Exhaust Port destruction (ZERO dynamic lights!)
    if (this.deathStarChainActive) {
      this.deathStarChainT += dt;
      const p = clamp(this.deathStarChainT / 10.0, 0, 1);
      const rise = clamp(this.deathStarChainT / 2.2, 0, 1);
      const fade = this.deathStarChainT > 8.2 ? clamp(1 - (this.deathStarChainT - 8.2) / 1.8, 0, 1) : 1.0;

      if (this.deathStarChainPlumeMesh && this.deathStarChainPlumeMat) {
        const wPulse = 0.85 + rise * 0.85 + Math.sin(this.elapsed * 18) * 0.12;
        this.deathStarChainPlumeMesh.scale.set(wPulse, 0.15 + rise * 1.65, wPulse);
        this.deathStarChainPlumeMat.opacity = 0.86 * fade;
        this.deathStarChainPlumeMesh.visible = fade > 0.02;
      }
      if (this.deathStarChainCoreMesh && this.deathStarChainCoreMat) {
        const cPulse = 0.9 + rise * 0.55 + Math.cos(this.elapsed * 24) * 0.1;
        this.deathStarChainCoreMesh.scale.set(cPulse, 0.2 + rise * 1.75, cPulse);
        this.deathStarChainCoreMat.opacity = 0.95 * fade;
        this.deathStarChainCoreMesh.visible = fade > 0.02;
      }

      // Blazing cyan-amber reactor plume rising skyward out of the exhaust shaft
      this.deathStarChainPlumeAcc += dt;
      if (this.deathStarChainT < 9.6 && this.deathStarChainPlumeAcc >= 0.14) {
        this.deathStarChainPlumeAcc = 0;
        const plumeH = DS_TRENCH_DEPTH + 40 + this.rnd() * 340;
        _v1.set((this.rnd() - 0.5) * 24, plumeH, -1480 + (this.rnd() - 0.5) * 24);
        this.game.fx.burst(_v1, this.rnd() < 0.45 ? 0x6ef6ff : 0xffa638, 22, 28, { life: 1.15, gravity: 0, up: 48, drag: 0.7 });
      }

      // Rolling trench explosions racing southward along the Meridian Trench & flanking surface towers
      this.deathStarChainBlastAcc += dt;
      if (this.deathStarChainT < 10.0 && this.deathStarChainBlastAcc >= 0.22) {
        this.deathStarChainBlastAcc = 0;
        const rollZ = lerp(-1460, 1280, p) + (this.rnd() - 0.5) * 160;
        const onRim = this.rnd() < 0.38;
        const blastX = onRim ? (this.rnd() < 0.5 ? -1 : 1) * (DS_TRENCH_HALF_W + 25 + this.rnd() * 140) : (this.rnd() - 0.5) * (DS_TRENCH_HALF_W * 1.4);
        const blastY = onRim ? 10 + this.rnd() * 36 : DS_TRENCH_DEPTH + 14 + this.rnd() * 44;
        _v2.set(blastX, blastY, rollZ);
        this.game.fx.explosion(_v2, 3.0 + this.rnd() * 2.5);
        this.game.fx.flash(_v2, this.rnd() < 0.35 ? 0x70f8ff : 0xffaa42, 36, 0.44);
        this.game.fx.burst(_v2, 0xff8228, 34, 30, { life: 1.2, gravity: 0, up: 18, drag: 1.1 });
        if (this.rnd() < 0.45) {
          this.game.debris?.burst(_v2, 6, 2.2, 68);
        }
        if (this.rnd() < 0.6) {
          this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.7, _v2) : this.game.audio.explosion(_v2);
        }
      }

      // Decisive Rebel victory pressure during the 10-second Death Star chain reaction
      if (!this.winner) {
        this.deathStarChainTicketAcc += dt;
        if (this.deathStarChainTicketAcc >= 0.25) {
          this.deathStarChainTicketAcc = 0;
          this.deductTicket('empire', 2);
          this.checkVictory();
        }
        if (this.deathStarChainT >= 10.0 && !this.winner) {
          this.deductTicket('empire', this.getTickets('empire'));
          this.checkVictory();
        }
      }
      if (this.deathStarChainT >= 10.0) {
        this.deathStarChainActive = false;
      }
    }

    this.deathStarTurboAudioCD = Math.max(0, this.deathStarTurboAudioCD - dt);

    // Surface Death Star Turbolaser Towers firing vivid green bolts skyward!
    this.deathStarTurretCD -= dt;
    if (this.deathStarTurretCD <= 0 && this.deathStarTurrets.length > 0) {
      this.deathStarTurretCD = 0.14 + this.rnd() * 0.14;
      const bursts = this.rnd() < 0.5 ? 2 : 1;
      for (let b = 0; b < bursts; b++) {
        const origin = this.deathStarTurrets[Math.floor(this.rnd() * this.deathStarTurrets.length)];
        const aimX = origin.x + (this.rnd() - 0.5) * 260;
        const aimY = 180 + this.rnd() * 240;
        const aimZ = origin.z + (this.rnd() - 0.5) * 280;
        _v1.copy(origin);
        _v2.set(aimX, aimY, aimZ).sub(_v1);
        const dist = _v2.length();
        const spd = 460;
        _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
        this.spawnVisualBolt(_v1, _v2, 'empire', true, 0, 0x36ff64, dist / spd, 22, 3.0);

        if (this.deathStarTurboAudioCD <= 0 && playerPos && _v1.distanceToSquared(playerPos) < 420 * 420) {
          this.deathStarTurboAudioCD = 0.32 + this.rnd() * 0.25;
          this.extAudio.turbolaser?.(_v1);
        }
      }
    }

    // Overhead capital ship broadsides between flanking ISD & Rebel cruisers
    this.deathStarBroadsideCD -= dt;
    if (this.deathStarBroadsideCD <= 0) {
      this.deathStarBroadsideCD = 0.22 + this.rnd() * 0.22;
      const isdFiring = this.rnd() < 0.55;
      if (isdFiring) {
        _v1.set(920 + (this.rnd() - 0.5) * 260, 560 + (this.rnd() - 0.5) * 80, -1120 + (this.rnd() - 0.5) * 240);
        _v2.set(-420 + (this.rnd() - 0.5) * 520, 290 + (this.rnd() - 0.5) * 120, 780 + (this.rnd() - 0.5) * 280).sub(_v1);
      } else {
        _v1.set(-920 + (this.rnd() - 0.5) * 260, 520 + (this.rnd() - 0.5) * 85, 1120 + (this.rnd() - 0.5) * 240);
        _v2.set(940 + (this.rnd() - 0.5) * 260, 580 + (this.rnd() - 0.5) * 80, -1160 + (this.rnd() - 0.5) * 240).sub(_v1);
      }
      const dist = _v2.length();
      const spd = 510;
      _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
      const col = isdFiring ? 0x2eff64 : 0xff362e;
      this.spawnVisualBolt(_v1, _v2, isdFiring ? 'empire' : 'alliance', true, 0, col, dist / spd, 32, 4.2);
    }
  }

  // ==========================================================================
  // MAP 6: BESPIN CLOUD CITY (Skybox Metropolis, Volumetric Clouds & Destructible Tibanna Gas Platforms)
  // ==========================================================================

  private bespinCloudSpriteTex: THREE.CanvasTexture | null = null;

  private getBespinCloudSpriteTexture(): THREE.CanvasTexture {
    if (this.bespinCloudSpriteTex) return this.bespinCloudSpriteTex;
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);

    const rnd = mulberry32(19800521);
    // Compose 30 overlapping soft cauliflower cumulus puffs (sunlit cream-gold crown -> warm apricot belly, zero square border!)
    const puffs: [number, number, number, number][] = [
      [128, 134, 68, 0.55],
      [92, 142, 56, 0.48],
      [166, 140, 58, 0.48],
      [124, 102, 54, 0.58],
      [102, 114, 48, 0.50],
      [154, 112, 50, 0.52],
      [72, 152, 46, 0.40],
      [186, 150, 46, 0.40],
      [128, 82, 40, 0.52],
    ];
    for (let i = 0; i < 22; i++) {
      const ang = rnd() * Math.PI * 2;
      const dist = 16 + rnd() * 56;
      const px = 128 + Math.cos(ang) * dist * 1.12;
      const py = 128 + Math.sin(ang) * dist * 0.78;
      const pr = 24 + rnd() * 32;
      puffs.push([px, py, pr, 0.24 + rnd() * 0.26]);
    }

    for (const [px, py, pr, alpha] of puffs) {
      // Upper puffs are sunlit golden-ivory; lower puffs carry warm peach-amber self-shadowing
      const hFrac = clamp(1 - (py - 64) / 128, 0, 1);
      const rCol = Math.round(lerp(226, 255, hFrac));
      const gCol = Math.round(lerp(142, 244, hFrac));
      const bCol = Math.round(lerp(96, 212, hFrac));
      const grd = ctx.createRadialGradient(px - pr * 0.14, py - pr * 0.18, pr * 0.04, px, py, pr);
      grd.addColorStop(0, `rgba(${rCol},${gCol},${bCol},${alpha.toFixed(3)})`);
      grd.addColorStop(0.46, `rgba(${rCol},${Math.max(104, gCol - 14)},${Math.max(70, bCol - 22)},${(alpha * 0.58).toFixed(3)})`);
      grd.addColorStop(0.78, `rgba(${Math.max(166, rCol - 24)},${Math.max(90, gCol - 32)},${Math.max(58, bCol - 38)},${(alpha * 0.18).toFixed(3)})`);
      grd.addColorStop(1, 'rgba(200,120,75,0)');
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Smooth radial edge-mask guarantees alpha === 0 well inside the 256x256 border (zero straight quad edges ever!)
    ctx.globalCompositeOperation = 'destination-in';
    const edgeMask = ctx.createRadialGradient(128, 128, 64, 128, 128, 122);
    edgeMask.addColorStop(0, 'rgba(255,255,255,1)');
    edgeMask.addColorStop(0.68, 'rgba(255,255,255,0.92)');
    edgeMask.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = edgeMask;
    ctx.fillRect(0, 0, 256, 256);
    ctx.globalCompositeOperation = 'source-over';

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.bespinCloudSpriteTex = tex;
    return tex;
  }

  private buildCloudCityMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-cloud-city';
    this.mapGroups.cloud_city = g;
    this.group.add(g);

    this.cloudCityPlatforms = [];
    this.cloudCityVeils = [];
    this.cloudCityCars = [];

    const rnd = mulberry32(198005);
    const bespinSunDir = new THREE.Vector3(-0.22, 0.23, -0.948).normalize();

    // =========================================================================
    // 1. Camera-Following Golden-Hour Bespin Skybox + Colossal Floating Cloud City Metropolis
    // =========================================================================
    const skyboxGroup = new THREE.Group();
    skyboxGroup.name = 'cloud-city-skybox';
    this.cloudCitySkyboxGroup = skyboxGroup;

    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(14200, 48, 32),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { uSunDir: { value: bespinSunDir }, uMobileLite: this.cloudCityMobileLiteUniform },
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDir;
          uniform float uMobileLite;
          varying vec3 vDir;
          ${SA_GLSL_NOISE}

          float cloudBillow(vec2 p) {
            if (uMobileLite > 0.5) {
              float n = saNoise2(p);
              return 1.0 - abs(n * 2.0 - 1.0);
            }
            float v = 0.0;
            float a = 0.52;
            mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
            for (int i = 0; i < 4; i++) {
              float n = saNoise2(p);
              // Folded billow lobes create authentic rounded cauliflower cumulus crowns!
              float puff = 1.0 - abs(n * 2.0 - 1.0);
              v += a * pow(puff, 1.25);
              p = rot * p * 2.08 + vec2(1.7, -2.3);
              a *= 0.48;
            }
            return v;
          }

          void main() {
            vec3 d = normalize(vDir);
            vec3 L = normalize(uSunDir);
            float y = d.y;
            float sunDot = max(dot(d, L), 0.0);
            float azimSun = pow(max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(L.x, 0.0, L.z))), 0.0), 1.6);

            // EA Battlefront Bespin dual-tone atmosphere: cool stratospheric steel-cerulean upper sky -> blazing golden-apricot cloud horizon!
            vec3 zenithCol = mix(vec3(0.30, 0.43, 0.62), vec3(0.72, 0.56, 0.40), azimSun * 0.58);
            vec3 upperMid  = mix(vec3(0.56, 0.48, 0.46), vec3(0.92, 0.66, 0.38), azimSun * 0.72);
            vec3 midSkyCol = mix(vec3(0.88, 0.50, 0.24), vec3(0.99, 0.74, 0.36), azimSun);
            vec3 horzCol   = mix(vec3(0.86, 0.44, 0.19), vec3(0.99, 0.68, 0.30), azimSun);

            vec3 sky = mix(horzCol, midSkyCol, smoothstep(0.0, 0.20, max(y, 0.0)));
            sky = mix(sky, upperMid, smoothstep(0.18, 0.46, max(y, 0.0)));
            sky = mix(sky, zenithCol, smoothstep(0.40, 0.88, max(y, 0.0)));

            // Controlled golden solar aureole & crisp sun disc shining behind Cloud City (never washes out the spire silhouette)
            sky += vec3(1.00, 0.68, 0.28) * pow(sunDot, 12.0) * 0.24;
            sky += vec3(1.00, 0.86, 0.54) * pow(sunDot, 64.0) * 0.44;
            sky += vec3(1.00, 0.97, 0.88) * smoothstep(0.9988, 0.9997, sunDot) * 1.15;

            // Towering distant cumulus cloud banks ringing the golden horizon (y in [-0.04 .. 0.30])
            // Use continuous 2D unit circle hDir instead of atan(d.x, d.z) so there is ZERO -PI/+PI seam behind Cloud City!
            vec2 hDir = normalize(vec2(d.x, d.z) + vec2(1e-5));
            float bankH1 = cloudBillow(hDir * 3.4 + vec2(1.4, -2.1)) * 0.16 + saFbm2(hDir * 1.6 + vec2(4.2, 0.9)) * 0.09;
            float bankMask = smoothstep(bankH1 + 0.035, bankH1 - 0.055, y) * smoothstep(-0.22, -0.01, y);
            if (bankMask > 0.002) {
              float detail = cloudBillow(hDir * 8.2 + vec2(y * 15.0, 3.1 + hDir.x * 2.4));
              float rim = smoothstep(bankH1 - 0.055, bankH1 + 0.02, y);
              vec3 cShadow = vec3(0.48, 0.23, 0.16);
              vec3 cMid    = vec3(0.91, 0.51, 0.23);
              vec3 cGold   = vec3(1.00, 0.92, 0.70);
              vec3 bCol = mix(cShadow, cMid, smoothstep(0.20, 0.78, detail * 0.65 + rim * 0.55));
              bCol = mix(bCol, cGold, clamp(rim * (0.42 + 0.58 * pow(sunDot, 1.8)), 0.0, 1.0));
              sky = mix(sky, bCol, bankMask * 0.95);
            }

            // Infinite ray-projected lower cumulus cloud ocean (y < 0.02) matching 3D cloud-sea horizon seamlessly
            if (y < 0.03) {
              float depth = clamp(-y, 0.0, 1.0);
              vec2 pUv = d.xz / (abs(y) + 0.11);
              float b1 = cloudBillow(pUv * 0.42);
              float b2 = cloudBillow(pUv * 1.15 + vec2(b1 * 0.8, -b1 * 0.6));
              float puff = clamp(b1 * 0.62 + b2 * 0.38, 0.0, 1.0);

              vec3 abyssChasm = vec3(0.16, 0.075, 0.072);
              vec3 siennaMid  = vec3(0.64, 0.29, 0.15);
              vec3 apricotTop = vec3(0.96, 0.59, 0.26);
              vec3 silverCrown = vec3(1.00, 0.92, 0.72);

              vec3 seaCol = mix(abyssChasm, siennaMid, smoothstep(0.18, 0.66, puff));
              seaCol = mix(seaCol, apricotTop, smoothstep(0.50, 0.86, puff) * (1.0 - depth * 0.42));
              seaCol = mix(seaCol, silverCrown, smoothstep(0.75, 0.98, puff) * (0.35 + 0.65 * azimSun) * (1.0 - depth * 0.55));

              // Blend smoothly into warm golden horizon haze at y -> 0 so 3D cloud-sea mesh has zero seam!
              vec3 hazeEdge = mix(vec3(0.86, 0.47, 0.21), vec3(0.98, 0.66, 0.30), azimSun);
              seaCol = mix(hazeEdge, seaCol, smoothstep(0.0, 0.13, depth));
              sky = mix(sky, seaCol, smoothstep(0.028, -0.018, y));
            }

            gl_FragColor = vec4(sky, 1.0);
          }
        `,
      }),
    );
    skyDome.renderOrder = -12;
    skyboxGroup.add(skyDome);

    // Monumental Floating Cloud City Metropolis in the Skybox (-540, 515, -4350)
    // Positioned right in front of the golden Bespin sun so its colossal wide saucer & mile-long stalk
    // tower over the entire Tibanna battlefield just like Reference Images 1 & 2!
    const cityRoot = new THREE.Group();
    cityRoot.position.set(-540, 515, -4350);

    const cityHullMat = new THREE.ShaderMaterial({
      fog: false,
      uniforms: { uSunDir: { value: bespinSunDir } },
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        varying float vLocalY;
        void main() {
          vLocalY = position.y;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        varying float vLocalY;
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(vViewDir);
          vec3 L = normalize(uSunDir);

          // Bespin architectural plating with crisp terraced horizontal shadow grooves (strong silhouette against golden sky!)
          float band = sin(vLocalY * 0.18) * 0.5 + 0.5;
          float fineTier = smoothstep(0.35, 0.65, sin(vLocalY * 0.52) * 0.5 + 0.5);
          vec3 baseAlbedo = mix(vec3(0.44, 0.32, 0.26), vec3(0.76, 0.63, 0.50), band * 0.55 + fineTier * 0.45);

          float ndl = max(dot(N, L), 0.0);
          float cloudBounce = max(-N.y, 0.0);
          float skyDomeUp = max(N.y, 0.0);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);

          // Dramatic backlit silhouette: shadowed ventral saucer bowl + glowing sunlit upper plaza & rim!
          vec3 lit = baseAlbedo * (
            vec3(0.24, 0.13, 0.11) +
            vec3(1.00, 0.82, 0.52) * ndl * 0.92 +
            vec3(0.78, 0.36, 0.16) * cloudBounce * 0.32 +
            vec3(0.96, 0.78, 0.52) * skyDomeUp * 0.62
          );
          lit += vec3(1.00, 0.80, 0.40) * fresnel * (0.36 + 0.48 * max(dot(-V, L), 0.0));

          // Crisp upper city silhouette fading smoothly down the mile-long lower stalk into the cloud ocean
          float stalkMist = smoothstep(-750.0, -2850.0, vLocalY);
          vec3 atmHaze = mix(vec3(0.93, 0.58, 0.27), vec3(0.72, 0.36, 0.18), stalkMist);
          vec3 finalCol = mix(lit, atmHaze, clamp(0.14 + stalkMist * 0.76, 0.0, 0.95));
          gl_FragColor = vec4(finalCol, 1.0);
        }
      `,
    });

    // Iconic Cloud City Lathe profile: 3,200 m lower unipod mining stalk -> stepped ventral reactor bowl ->
    // 2,760 m wide double-rimmed equatorial promenade saucer -> sweeping low-domed upper residential plaza
    const cityProfile: THREE.Vector2[] = [
      new THREE.Vector2(0, -3200),
      new THREE.Vector2(13, -3150),
      new THREE.Vector2(19, -2200),
      new THREE.Vector2(27, -1350),
      new THREE.Vector2(54, -1220),
      new THREE.Vector2(31, -1180),
      new THREE.Vector2(38, -740),
      new THREE.Vector2(86, -690),
      new THREE.Vector2(52, -650),
      new THREE.Vector2(66, -450),
      new THREE.Vector2(145, -425),
      new THREE.Vector2(128, -370),
      new THREE.Vector2(235, -340),
      new THREE.Vector2(215, -275),
      new THREE.Vector2(375, -245),
      new THREE.Vector2(560, -195),
      new THREE.Vector2(840, -142),
      new THREE.Vector2(1140, -96),
      new THREE.Vector2(1335, -52),
      new THREE.Vector2(1380, -24),
      new THREE.Vector2(1352, -8),
      new THREE.Vector2(1384, 14),
      new THREE.Vector2(1345, 36),
      new THREE.Vector2(1285, 68),
      new THREE.Vector2(1145, 114),
      new THREE.Vector2(940, 156),
      new THREE.Vector2(705, 192),
      new THREE.Vector2(455, 220),
      new THREE.Vector2(240, 236),
      new THREE.Vector2(0, 244),
    ];
    const cityMainMesh = new THREE.Mesh(new THREE.LatheGeometry(cityProfile, 72), cityHullMat);
    cityMainMesh.renderOrder = -9;
    cityRoot.add(cityMainMesh);

    // Recessed glowing equatorial & upper promenade window bands around Cloud City
    const cityGoldWinMat = new THREE.MeshBasicMaterial({
      color: 0xffe092,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const cityCyanWinMat = new THREE.MeshBasicMaterial({
      color: 0xa6ecff,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    for (const [rad, yPos, hBand, mat] of [
      [1358, -10, 7.5, cityGoldWinMat],
      [1318, 46, 6.0, cityGoldWinMat],
      [1045, 134, 5.2, cityCyanWinMat],
      [226, -305, 8.0, cityGoldWinMat],
    ] as const) {
      const winRing = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, hBand, 64, 1, true), mat);
      winRing.position.y = yPos;
      winRing.renderOrder = -8;
      cityRoot.add(winRing);
    }

    // Bristling 48-tower rooftop skyscraper crown at Cloud City's central upper apex (Reference Images 1 & 2!)
    const crownTowerGeo = new THREE.CylinderGeometry(0.64, 1.0, 1, 8);
    crownTowerGeo.translate(0, 0.5, 0);
    for (let ti = 0; ti < 48; ti++) {
      const rFrac = Math.pow(rnd(), 0.78);
      const rad = rFrac * 395;
      const ang = rnd() * Math.PI * 2;
      const tx = Math.cos(ang) * rad;
      const tz = Math.sin(ang) * rad;
      const baseDomeY = 235 - rFrac * 25;
      const th = (1 - rFrac * 0.58) * (95 + rnd() * 175) + 34;
      const tw = 11 + rnd() * 18;
      const tm = new THREE.Mesh(crownTowerGeo, cityHullMat);
      tm.position.set(tx, baseDomeY, tz);
      tm.scale.set(tw, th, tw);
      tm.renderOrder = -9;
      cityRoot.add(tm);
    }

    // Sunlit golden cloud-mist wisps drifting across Cloud City's lower unipod stalk in the skybox
    const cloudSpriteTex = this.getBespinCloudSpriteTexture();
    for (const [wx, wy, wz, sw, sh, op] of [
      [-180, -820, 140, 1650, 520, 0.52],
      [240, -1420, -120, 2100, 660, 0.62],
      [-90, -2150, 180, 2600, 820, 0.72],
    ] as const) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: cloudSpriteTex,
          color: 0xffba6a,
          transparent: true,
          opacity: op,
          depthWrite: false,
          fog: false,
        }),
      );
      sp.position.set(wx, wy, wz);
      sp.scale.set(sw, sh, 1);
      sp.renderOrder = -8;
      cityRoot.add(sp);
    }

    skyboxGroup.add(cityRoot);
    g.add(skyboxGroup);

    // =========================================================================
    // 2. Volumetric 3D Bespin Cumulus Cloud-Sea Blanket + Towering Cloud Mountains & Canyon Walls
    // =========================================================================
    const seaSegs = this.game.isQualityGraphics ? 160 : this.game.isMobileGraphics ? 64 : 108;
    const seaGeo = new THREE.PlaneGeometry(5200, 5200, seaSegs, seaSegs);
    seaGeo.rotateX(-Math.PI / 2);

    const seaUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: bespinSunDir },
      uCameraPos: { value: new THREE.Vector3() },
      uMobileLite: this.cloudCityMobileLiteUniform,
    };
    this.cloudCitySeaUniforms = seaUniforms;

    const seaMesh = new THREE.Mesh(
      seaGeo,
      new THREE.ShaderMaterial({
        uniforms: seaUniforms,
        fog: false,
        vertexShader: `
          uniform float uTime;
          uniform vec3 uCameraPos;
          varying vec3 vWorldPos;
          varying vec3 vNormalW;
          varying float vBillowH;
          varying float vDist;

          float puffWave(vec2 p, float t) {
            float a0 = dot(p, vec2(0.0046, 0.0031)) + t * 0.07;
            float a1 = dot(p, vec2(-0.0034, 0.0052)) - t * 0.05 + 1.4;
            float a2 = dot(p, vec2(0.0088, -0.0064)) + t * 0.09 + 2.7;
            float a3 = dot(p, vec2(-0.0145, -0.0112)) - t * 0.11 + 4.1;
            float b0 = 1.0 - abs(sin(a0));
            float b1 = 1.0 - abs(sin(a1));
            float b2 = 1.0 - abs(sin(a2));
            float b3 = 1.0 - abs(sin(a3));
            return b0 * 30.0 + b1 * 22.0 + b2 * 12.0 + b3 * 6.5 - 34.0;
          }

          void main() {
            vec3 pos = position;
            float e = 4.5;
            float h0 = puffWave(pos.xz, uTime);
            float hx = puffWave(pos.xz + vec2(e, 0.0), uTime);
            float hz = puffWave(pos.xz + vec2(0.0, e), uTime);
            pos.y = -76.0 + h0;

            vec3 localN = normalize(vec3((h0 - hx) / e, 1.0, (h0 - hz) / e));
            vec4 wp = modelMatrix * vec4(pos, 1.0);
            vWorldPos = wp.xyz;
            vNormalW = normalize(mat3(modelMatrix) * localN);
            vBillowH = clamp((h0 + 34.0) / 70.0, 0.0, 1.0);
            vDist = length(wp.xyz - uCameraPos);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform vec3 uSunDir;
          uniform vec3 uCameraPos;
          uniform float uMobileLite;
          varying vec3 vWorldPos;
          varying vec3 vNormalW;
          varying float vBillowH;
          varying float vDist;
          ${SA_GLSL_NOISE}

          float fbmPuff(vec2 p) {
            if (uMobileLite > 0.5) {
              float n = saNoise2(p);
              return 1.0 - abs(n * 2.0 - 1.0);
            }
            float v = 0.0;
            float a = 0.52;
            mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
            for (int i = 0; i < 4; i++) {
              float n = saNoise2(p);
              v += a * (1.0 - abs(n * 2.0 - 1.0));
              p = rot * p * 2.06 + vec2(2.1, -1.6);
              a *= 0.48;
            }
            return v;
          }

          void main() {
            vec2 xz = vWorldPos.xz + vec2(uTime * 1.4, -uTime * 0.9);
            float distFade = 1.0 - smoothstep(450.0, 2100.0, vDist);
            float p0 = fbmPuff(xz * 0.0085);
            vec3 N = normalize(vNormalW);
            float fine = 0.5;
            if (uMobileLite < 0.5) {
              float e = 3.2;
              float px = fbmPuff((xz + vec2(e, 0.0)) * 0.0085);
              float pz = fbmPuff((xz + vec2(0.0, e)) * 0.0085);
              fine = fbmPuff(xz * 0.032 + vec2(4.7, -3.2));
              N = normalize(vNormalW + vec3((p0 - px) * 0.95, 0.0, (p0 - pz) * 0.95) * (0.25 + 0.75 * distFade));
            }
            vec3 V = normalize(uCameraPos - vWorldPos);
            vec3 L = normalize(uSunDir);

            float hMix = clamp(vBillowH * 0.58 + p0 * 0.30 + fine * 0.18, 0.0, 1.0);
            float wrapDiff = smoothstep(-0.48, 0.86, dot(N, L));
            float forwardSun = pow(max(dot(-V, L), 0.0), 3.2);
            float rim = pow(1.0 - max(dot(N, V), 0.0), 2.0);

            vec3 colChasm   = vec3(0.17, 0.075, 0.072);
            vec3 colSienna  = vec3(0.62, 0.28, 0.14);
            vec3 colApricot = vec3(0.95, 0.58, 0.25);
            vec3 colGold    = vec3(1.00, 0.93, 0.74);

            vec3 col = mix(colChasm, colSienna, smoothstep(0.12, 0.54, hMix));
            col = mix(col, colApricot, smoothstep(0.40, 0.82, hMix * 0.72 + wrapDiff * 0.38));
            float silver = clamp(smoothstep(0.62, 0.96, hMix) * wrapDiff * (0.52 + 0.65 * forwardSun) + rim * wrapDiff * 0.38, 0.0, 1.0);
            col = mix(col, colGold, silver);

            // Seamless horizon dissolve into the skybox lower cloud ocean before reaching the 2600 m mesh edge
            float azimSun = pow(max(dot(normalize(vec3(-V.x, 0.0, -V.z)), normalize(vec3(L.x, 0.0, L.z))), 0.0), 1.6);
            vec3 hazeEdge = mix(vec3(0.86, 0.47, 0.21), vec3(0.98, 0.66, 0.30), azimSun);
            float fogF = smoothstep(820.0, 2420.0, vDist);
            col = mix(col, hazeEdge, fogF);
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    seaMesh.frustumCulled = false;
    g.add(seaMesh);

    // Back-to-Front Sorted Volumetric Cumulus Cloud Mountains, Anvils & Fly-Through Canyon Walls (1 Single Instanced Draw Call!)
    // Every puff evaluates a procedural multi-octave FBM cauliflower density field + 3D spherical-billow world normal +
    // Beer-Powder golden silver-lining, giving fluffy photorealistic clouds with ZERO polygon facets or hard edges!
    const puffSpecs: number[] = []; // packed 7 floats per puff: x, y, z, rx, ry, towerH, seed
    const pushPuff = (x: number, y: number, z: number, rx: number, ry: number, towerH: number) => {
      puffSpecs.push(x, y, z, rx, ry, clamp(towerH, 0, 1), rnd() * 100);
    };

    const addCumulusMountain = (cx: number, baseY: number, cz: number, width: number, height: number, count: number) => {
      for (let k = 0; k < count; k++) {
        const u = k / Math.max(1, count - 1); // 0 at deep shadowed base -> 1 at sunlit cauliflower crown
        const spread = width * (1.12 - u * 0.54);
        const ang = rnd() * Math.PI * 2;
        const dist = Math.pow(rnd(), 0.65) * spread * 0.66;
        const lx = cx + Math.cos(ang) * dist;
        const lz = cz + Math.sin(ang) * dist;
        const ly = baseY + u * height + (rnd() - 0.5) * 20;
        const rBase = width * (0.68 - u * 0.22) * (0.85 + rnd() * 0.35);
        pushPuff(
          lx,
          ly,
          lz,
          rBase * (1.02 + rnd() * 0.28),
          rBase * (0.76 + u * 0.26),
          u * 0.90 + 0.08,
        );
      }
    };

    // Towering East, West & Horizon Cumulus Cloud Mountains + Lower Under-Platform Cloud Decks
    // Outer canyon walls (r ~ 580..1150 m) soar up to y ~ +320 m; inner arena banks stay below y ~ +58 m
    // so foreground Tibanna Gas Platforms (y ~ 122..168 m) gleam crisply above the clouds without veil washout!
    const canyonPillars: [number, number, number, number, number, number][] = [
      // Left & Right cumulus canyon walls framing Cloud City & the Tibanna battlefield
      [-585, -62, -480, 195, 275, 18],
      [-675, -66, -150, 220, 310, 19],
      [-595, -60, 230, 195, 260, 17],
      [-700, -70, 590, 235, 300, 17],
      [585, -62, -460, 195, 280, 18],
      [680, -66, -120, 225, 315, 19],
      [600, -60, 250, 195, 255, 17],
      [710, -70, 620, 235, 305, 17],
      // Grand distant sunlit cumulus anvils flanking the Cloud City skybox vista
      [-940, -76, -1020, 320, 410, 20],
      [890, -76, -990, 310, 405, 20],
      [-820, -72, 1000, 280, 355, 16],
      [840, -72, 1020, 285, 365, 16],
      [0, -76, 1160, 310, 340, 17],
      // Low billowing cumulus cloud islands nestled beneath the Tibanna Gas Platforms (tops around y ~ +15..+45 m)
      [-235, -74, -265, 96, 56, 10],
      [35, -76, -425, 104, 60, 10],
      [255, -74, -235, 96, 54, 10],
      [-235, -74, 230, 96, 56, 10],
      [-18, -76, 395, 104, 58, 10],
      [238, -74, 250, 96, 56, 10],
      [-125, -78, -35, 105, 48, 9],
      [140, -78, 35, 108, 50, 9],
      [-410, -68, -680, 155, 135, 13],
      [420, -68, -660, 155, 138, 13],
    ];
    const mobScale = this.game.isMobileGraphics ? 0.64 : 1.0;
    for (const [cx, by, cz, w, h, cnt] of canyonPillars) {
      addCumulusMountain(cx, by, cz, w, h, Math.max(7, Math.round(cnt * mobScale)));
    }

    const puffCount = (puffSpecs.length / 7) | 0;
    this.cloudCityPuffCount = puffCount;
    this.cloudCityPuffRaw = new Float32Array(puffSpecs);
    this.cloudCityPuffDepths = new Float32Array(puffCount);
    this.cloudCityPuffOrder = Array.from({ length: puffCount }, (_, idx) => idx);

    const baseQuad = new THREE.PlaneGeometry(1, 1);
    const puffGeo = new THREE.InstancedBufferGeometry();
    puffGeo.index = baseQuad.index;
    puffGeo.setAttribute('position', baseQuad.attributes.position);
    puffGeo.setAttribute('uv', baseQuad.attributes.uv);
    puffGeo.instanceCount = puffCount;

    const centerArr = new Float32Array(puffCount * 3);
    const paramsArr = new Float32Array(puffCount * 4);
    for (let i = 0; i < puffCount; i++) {
      const s = i * 7;
      centerArr[i * 3] = puffSpecs[s];
      centerArr[i * 3 + 1] = puffSpecs[s + 1];
      centerArr[i * 3 + 2] = puffSpecs[s + 2];
      paramsArr[i * 4] = puffSpecs[s + 3];
      paramsArr[i * 4 + 1] = puffSpecs[s + 4];
      paramsArr[i * 4 + 2] = puffSpecs[s + 5];
      paramsArr[i * 4 + 3] = puffSpecs[s + 6];
    }
    const centerAttr = new THREE.InstancedBufferAttribute(centerArr, 3);
    const paramsAttr = new THREE.InstancedBufferAttribute(paramsArr, 4);
    centerAttr.setUsage(THREE.DynamicDrawUsage);
    paramsAttr.setUsage(THREE.DynamicDrawUsage);
    puffGeo.setAttribute('aCloudCenter', centerAttr);
    puffGeo.setAttribute('aCloudParams', paramsAttr);
    this.cloudCityPuffCenterAttr = centerAttr;
    this.cloudCityPuffParamsAttr = paramsAttr;
    this.cloudCityPuffGeo = puffGeo;

    const towerUniforms = {
      uSunDir: { value: bespinSunDir },
      uCameraPos: { value: new THREE.Vector3() },
      uMobileLite: this.cloudCityMobileLiteUniform,
    };
    this.cloudCityTowerUniforms = towerUniforms;

    const cumulusMesh = new THREE.Mesh(
      puffGeo,
      new THREE.ShaderMaterial({
        uniforms: towerUniforms,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        fog: false,
        vertexShader: `
          attribute vec3 aCloudCenter;
          attribute vec4 aCloudParams;
          varying vec2 vUv;
          varying vec3 vWorldPos;
          varying vec4 vParams;
          varying vec3 vCamRight;
          varying vec3 vCamUp;
          varying vec3 vCamBack;

          void main() {
            vUv = uv;
            vParams = aCloudParams;
            vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
            vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
            vec3 camBack  = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
            vCamRight = camRight;
            vCamUp = camUp;
            vCamBack = camBack;

            vec3 wp = aCloudCenter
                    + camRight * (position.x * aCloudParams.x * 2.0)
                    + camUp    * (position.y * aCloudParams.y * 2.0);
            vWorldPos = wp;
            gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDir;
          uniform vec3 uCameraPos;
          uniform float uMobileLite;
          varying vec2 vUv;
          varying vec3 vWorldPos;
          varying vec4 vParams;
          varying vec3 vCamRight;
          varying vec3 vCamUp;
          varying vec3 vCamBack;
          ${SA_GLSL_NOISE}

          float cauliflowerFbm(vec2 p, vec2 seedOff) {
            float b1 = 1.0 - abs(saNoise2(p * 1.65 + seedOff) * 2.0 - 1.0);
            float b2 = 1.0 - abs(saNoise2(p * 3.45 - seedOff * 1.3 + vec2(b1 * 0.48)) * 2.0 - 1.0);
            if (uMobileLite > 0.5) return b1 * 0.64 + b2 * 0.36;
            float b3 = 1.0 - abs(saNoise2(p * 7.10 + seedOff * 0.7 - vec2(b2 * 0.36)) * 2.0 - 1.0);
            return b1 * 0.54 + b2 * 0.31 + b3 * 0.15;
          }

          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float r2 = dot(p, p);
            if (r2 >= 0.9604) discard;

            vec2 seedOff = vec2(vParams.w * 1.37, vParams.w * 0.73);
            // Multi-lobe asymmetric cumulus metaball base (breaks circular billboard symmetry completely!)
            float sAng = fract(vParams.w * 0.173) * 6.28318;
            vec2 o1 = vec2(cos(sAng), sin(sAng)) * 0.22;
            float m0 = 1.0 - length(p - vec2(-0.22, -0.10) - o1 * 0.35) * 1.36;
            float m1 = 1.0 - length(p - vec2( 0.23, -0.08) + o1 * 0.35) * 1.38;
            float m2 = 1.0 - length(p - vec2(-0.05,  0.19) + vec2(-o1.y, o1.x) * 0.3) * 1.42;
            float m3 = 1.0 - length(p * vec2(0.86, 1.08)) * 1.08;
            float metaBase = clamp(max(max(m0, m1), max(m2, m3)), 0.0, 1.0);
            // Guarantee zero density near quad boundary r -> 0.98
            metaBase *= smoothstep(0.98, 0.62, sqrt(r2));

            vec2 warp = uMobileLite > 0.5
              ? vec2(0.0)
              : vec2(
                  saNoise2(p * 1.35 + seedOff) - 0.5,
                  saNoise2(p * 1.35 - seedOff + vec2(4.1, -2.7)) - 0.5
                ) * 0.36;
            float fbm = cauliflowerFbm(p + warp, seedOff);

            float density = clamp(metaBase * (0.54 + fbm * 0.88) - (1.0 - metaBase) * (1.0 - fbm) * 0.42, 0.0, 1.0);
            if (density <= 0.005) discard;

            vec3 wp = vWorldPos;
            float worldBillow = 0.5;
            float worldFine = 0.5;
            float fx = 0.0;
            float fy = 0.0;
            if (uMobileLite < 0.5) {
              worldBillow = cauliflowerFbm(wp.xz * 0.0075 + vec2(wp.y * 0.0045), vec2(2.3, -1.7));
              worldFine   = cauliflowerFbm(wp.xy * 0.019 - vec2(wp.z * 0.011), vec2(-3.1, 4.4));
              float e = 0.06;
              fx = cauliflowerFbm(p + warp + vec2(e, 0.0), seedOff) - fbm;
              fy = cauliflowerFbm(p + warp + vec2(0.0, e), seedOff) - fbm;
            }
            float sz = sqrt(max(0.06, 1.0 - r2));
            vec3 nView = normalize(vec3(p.x * 0.55 - fx * 1.45, p.y * 0.65 - fy * 1.45, sz * 0.85 + fbm * 0.30));
            vec3 Nw = normalize(vCamRight * nView.x + vCamUp * nView.y + vCamBack * nView.z);

            vec3 toCam = uCameraPos - wp;
            float dist = length(toCam);
            vec3 V = toCam / max(dist, 0.001);
            vec3 L = normalize(uSunDir);

            float ndl = dot(Nw, L);
            float wrap = smoothstep(-0.58, 0.88, ndl);
            float forwardSun = pow(max(dot(-V, L), 0.0), 2.3);
            float worldHeightFrac = clamp((wp.y + 72.0) / 265.0, 0.0, 1.0);
            float hFrac = mix(vParams.z, worldHeightFrac, 0.68);
            // Physical Mie forward-scattering translucency so backlit Bespin clouds glow warm golden-apricot instead of dark silhouettes
            float thinEdge = 1.0 - density * 0.58;
            float mieBacklight = forwardSun * (0.28 + 0.38 * thinEdge) * smoothstep(-0.55, 0.55, p.y);

            float illum = clamp(
              hFrac * 0.46 +
              wrap * 0.36 +
              mieBacklight +
              worldBillow * 0.16 +
              (worldFine - 0.5) * 0.12 +
              p.y * 0.10,
              0.0,
              1.0
            );

            // Authentic Bespin golden-hour cumulus palette (Reference Images 1 & 2: warm amber-plum base -> apricot -> cream-gold crown)
            vec3 colDeepPlum   = vec3(0.28, 0.125, 0.105);
            vec3 colTerracotta = vec3(0.64, 0.30, 0.15);
            vec3 colApricot    = vec3(0.95, 0.59, 0.25);
            vec3 colCreamGold  = vec3(1.00, 0.94, 0.76);

            vec3 col = mix(colDeepPlum, colTerracotta, smoothstep(0.05, 0.42, illum));
            col = mix(col, colApricot, smoothstep(0.30, 0.74, illum));

            // Directional sun-crest & backlit Mie silver-lining on upper sun-facing cauliflower tops
            float upperSunRim = smoothstep(0.15, 0.82, ndl) * smoothstep(-0.05, 0.65, p.y) * smoothstep(0.26, 0.86, hFrac);
            float backlitRim = forwardSun * thinEdge * smoothstep(-0.20, 0.68, p.y) * (0.42 + 0.45 * fbm);
            float crownGlow = smoothstep(0.64, 0.96, illum) * (0.48 + 0.52 * forwardSun) + upperSunRim * (0.24 + 0.46 * forwardSun) * fbm + backlitRim;
            col = mix(col, colCreamGold, clamp(crownGlow, 0.0, 1.0));

            // Warm Bespin atmospheric distance perspective
            float azimSun = pow(max(dot(normalize(vec3(-V.x, 0.0, -V.z)), normalize(vec3(L.x, 0.0, L.z))), 0.0), 1.6);
            vec3 hazeCol = mix(vec3(0.86, 0.47, 0.21), vec3(0.98, 0.66, 0.30), azimSun);
            col = mix(col, hazeCol, smoothstep(620.0, 2450.0, dist) * 0.84);

            float nearFade = smoothstep(22.0, 88.0, dist);
            float farFade  = 1.0 - smoothstep(1950.0, 2750.0, dist);
            float alpha = pow(smoothstep(0.0, 0.68, density), 1.15) * 0.84 * nearFade * farFade;
            gl_FragColor = vec4(col, alpha);
          }
        `,
      }),
    );
    cumulusMesh.frustumCulled = false;
    cumulusMesh.renderOrder = 2;
    g.add(cumulusMesh);

    // =========================================================================
    // 3. Destructible Foreground Tibanna Gas Mining & Refinery Platforms
    // =========================================================================
    const tipocaTex = getTipocaHullTextures();
    const bespinIvoryMat = pbrMat(0xeadac4, 0.42, 0.22, {
      map: tipocaTex.diffuse,
      bumpMap: tipocaTex.bump,
      bumpScale: 0.32,
      envMapIntensity: 1.15,
    });
    const bespinCopperMat = pbrMat(0xc95a24, 0.36, 0.54, {
      bumpMap: tipocaTex.bump,
      bumpScale: 0.28,
      envMapIntensity: 1.35,
    });
    const bespinCopperDarkMat = pbrMat(0x9a3d16, 0.40, 0.58, {
      bumpMap: tipocaTex.bump,
      bumpScale: 0.26,
      envMapIntensity: 1.25,
    });
    const bespinBronzeTrussMat = pbrMat(0x362d28, 0.44, 0.62, {
      bumpMap: tipocaTex.bump,
      bumpScale: 0.30,
      envMapIntensity: 1.1,
    });
    const bespinScorchedMat = pbrMat(0x1b1716, 0.84, 0.24, {
      bumpMap: tipocaTex.bump,
      bumpScale: 0.55,
      envMapIntensity: 0.35,
    });
    const bespinSlagEmberMat = new THREE.MeshBasicMaterial({ color: 0xff5a18 });
    const bespinWindowMat = new THREE.MeshStandardMaterial({
      map: tipocaTex.windows,
      emissiveMap: tipocaTex.windows,
      emissive: new THREE.Color(0xffcf78),
      emissiveIntensity: 1.45,
      roughness: 0.24,
      metalness: 0.32,
    });
    const padGuideAmberMat = new THREE.MeshBasicMaterial({ color: 0xffb844 });

    // Shared geometries for Tibanna pressure drums, stabilizer cones, and structural rings
    const drumBodyGeo = new THREE.CylinderGeometry(7.2, 7.2, 26, 20);
    const drumCapTopGeo = new THREE.SphereGeometry(7.2, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const drumCapBotGeo = new THREE.SphereGeometry(7.2, 20, 10, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
    const drumBandGeo = new THREE.CylinderGeometry(7.48, 7.48, 1.6, 20);
    const drumSpikeGeo = new THREE.ConeGeometry(3.1, 16, 12);
    drumSpikeGeo.rotateX(Math.PI);

    interface PlatformSpec {
      id?: string;
      name: string;
      owner?: AssaultFaction;
      x: number;
      y: number;
      z: number;
      yaw: number;
      scale: number;
    }

    const platformSpecs: PlatformSpec[] = [
      // Northern Line: 3 Destructible Empire / Separatist Tibanna Gas Platforms
      { id: 'bespin-emp-alpha', name: 'Tibanna Refinery Alpha', owner: 'empire', x: -265, y: 136, z: -300, yaw: 0.42, scale: 1.0 },
      { id: 'bespin-emp-beta', name: 'Central Gas Spire Beta', owner: 'empire', x: 40, y: 168, z: -485, yaw: -0.28, scale: 1.08 },
      { id: 'bespin-emp-gamma', name: 'East Tibanna Rig Gamma', owner: 'empire', x: 295, y: 122, z: -265, yaw: 1.15, scale: 0.98 },
      // Southern Line: 3 Destructible Alliance / Republic Tibanna Gas Platforms
      { id: 'bespin-all-delta', name: 'South-West Gas Rig Delta', owner: 'alliance', x: -277, y: 126, z: 265, yaw: 2.15, scale: 0.98 },
      { id: 'bespin-all-epsilon', name: 'South Refinery Hub Epsilon', owner: 'alliance', x: -21, y: 160, z: 455, yaw: -1.85, scale: 1.06 },
      { id: 'bespin-all-zeta', name: 'South-East Tibanna Zeta', owner: 'alliance', x: 277, y: 140, z: 289, yaw: 2.75, scale: 1.0 },
      // 2 Outer Flanking Scenic Tibanna Harvester Rigs framing the cloud canyons
      { name: 'Outer West Harvester', x: -540, y: 108, z: -24, yaw: 0.85, scale: 0.94 },
      { name: 'Outer East Harvester', x: 550, y: 112, z: 35, yaw: -0.95, scale: 0.94 },
    ];

    const addCloudVeil = (vx: number, vy: number, vz: number, sw: number, sh: number, op: number, tint = 0xffca82) => {
      const mat = new THREE.SpriteMaterial({
        map: cloudSpriteTex,
        color: tint,
        transparent: true,
        opacity: op,
        depthWrite: false,
        fog: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.position.set(vx, vy, vz);
      sp.scale.set(sw, sh, 1);
      g.add(sp);
      this.cloudCityVeils.push({
        sprite: sp,
        mat,
        baseX: vx,
        baseY: vy,
        baseZ: vz,
        baseOp: op,
        driftSpd: 1.6 + rnd() * 2.2,
        phase: rnd() * Math.PI * 2,
      });
    };

    for (let i = 0; i < platformSpecs.length; i++) {
      const ps = platformSpecs[i];
      const pg = new THREE.Group();
      pg.position.set(ps.x, ps.y, ps.z);
      pg.rotation.y = ps.yaw;
      pg.scale.setScalar(ps.scale);

      const intact = new THREE.Group();
      const wreck = new THREE.Group();
      wreck.visible = false;

      // Main circular Bespin refinery ring deck + illuminated control gallery + dark bronze structural under-bowl
      const upperDeck = new THREE.Mesh(new THREE.CylinderGeometry(33.5, 35.0, 4.2, 32), bespinIvoryMat);
      upperDeck.castShadow = true;
      upperDeck.receiveShadow = true;

      const galleryBand = new THREE.Mesh(new THREE.CylinderGeometry(34.3, 34.3, 2.2, 32, 1, true), bespinWindowMat);
      galleryBand.position.y = 0.2;

      const underBowl = new THREE.Mesh(new THREE.CylinderGeometry(31.5, 13.5, 11.5, 28), bespinBronzeTrussMat);
      underBowl.position.y = -7.6;

      // Deep ventral stabilizer stalk plunging down into the golden cloud wisps
      const lowerStalk = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 1.3, 74, 14), bespinBronzeTrussMat);
      lowerStalk.position.y = -48;

      const glowHex = ps.owner === 'alliance' ? 0x5ee8ff : ps.owner === 'empire' ? 0xff8c38 : 0xffc468;
      const repulsorGlowMat = new THREE.MeshBasicMaterial({ color: glowHex });
      const repulsorRing = new THREE.Mesh(new THREE.TorusGeometry(13.2, 1.05, 10, 28).rotateX(Math.PI / 2), repulsorGlowMat);
      repulsorRing.position.y = -13.4;

      intact.add(upperDeck, galleryBand, underBowl, lowerStalk, repulsorRing);

      // Cantilevered hexagonal Bespin landing pad outrigger with glowing amber perimeter beacons
      const padArm = new THREE.Mesh(new THREE.BoxGeometry(14, 2.6, 20), bespinBronzeTrussMat);
      padArm.position.set(0, -0.4, 39);
      const padDeck = new THREE.Mesh(new THREE.CylinderGeometry(15.5, 13.5, 2.4, 6), bespinIvoryMat);
      padDeck.position.set(0, 0.5, 52);
      padDeck.receiveShadow = true;
      const padRing = new THREE.Mesh(new THREE.RingGeometry(10.2, 11.4, 24).rotateX(-Math.PI / 2), padGuideAmberMat);
      padRing.position.set(0, 1.78, 52);
      intact.add(padArm, padDeck, padRing);

      // Iconic cluster of 6 colossal vertical cylindrical copper Tibanna gas pressure drums (Ref Image 1 left & Ref Image 2 right!)
      const coreMeshes: THREE.Mesh[] = [];
      for (let d = 0; d < 6; d++) {
        const ang = (d / 6) * Math.PI * 2 + 0.52;
        // Leave clear gap at z+ for the cantilevered landing pad apron
        if (Math.cos(ang) > 0.78) continue;
        const dx = Math.sin(ang) * 24.8;
        const dz = Math.cos(ang) * 24.8;
        const dg = new THREE.Group();
        dg.position.set(dx, 6.5, dz);

        const cMat = d % 2 === 0 ? bespinCopperMat : bespinCopperDarkMat;
        const body = new THREE.Mesh(drumBodyGeo, cMat);
        body.castShadow = true;
        body.receiveShadow = true;
        const capT = new THREE.Mesh(drumCapTopGeo, cMat);
        capT.position.y = 13;
        const capB = new THREE.Mesh(drumCapBotGeo, bespinBronzeTrussMat);
        capB.position.y = -13;
        const b1 = new THREE.Mesh(drumBandGeo, bespinBronzeTrussMat);
        b1.position.y = 6.5;
        const b2 = new THREE.Mesh(drumBandGeo, bespinBronzeTrussMat);
        b2.position.y = -6.5;
        const spike = new THREE.Mesh(drumSpikeGeo, bespinBronzeTrussMat);
        spike.position.y = -27.5;

        dg.add(body, capT, capB, b1, b2, spike);
        intact.add(dg);
        coreMeshes.push(body);
      }

      // Central Tibanna Refinery Command Tower, Glowing Pressurized Cryo-Spheres & Antenna Spire
      const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 12.6, 22, 20), bespinIvoryMat);
      towerBase.position.y = 12.5;
      towerBase.castShadow = true;
      const towerPod = new THREE.Mesh(new THREE.CylinderGeometry(10.4, 8.6, 6.5, 20), bespinBronzeTrussMat);
      towerPod.position.y = 25.5;
      const towerWin = new THREE.Mesh(new THREE.CylinderGeometry(10.55, 10.55, 2.4, 20, 1, true), bespinWindowMat);
      towerWin.position.y = 25.8;
      const spireMast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 2.2, 22, 10), bespinBronzeTrussMat);
      spireMast.position.y = 39.5;
      intact.add(towerBase, towerPod, towerWin, spireMast);

      // 3 Pressurized Metallic Tibanna Cryo-Gas Storage Spheres with Glowing Pressure Rings + Radial Manifold Pipes
      const gasCoreGlow = new THREE.MeshBasicMaterial({
        color: ps.owner === 'alliance' ? 0x62ecff : 0xffb844,
      });
      for (let k = 0; k < 3; k++) {
        const ka = (k / 3) * Math.PI * 2 + 0.25;
        const gx = Math.cos(ka) * 14.5;
        const gz = Math.sin(ka) * 14.5;
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(4.3, 18, 14), bespinIvoryMat);
        sphere.position.set(gx, 5.4, gz);
        sphere.castShadow = true;
        const bandEq = new THREE.Mesh(new THREE.TorusGeometry(4.34, 0.36, 8, 22).rotateX(Math.PI / 2), gasCoreGlow);
        bandEq.position.set(gx, 5.5, gz);
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 9.5, 10).rotateZ(Math.PI / 2), bespinCopperDarkMat);
        pipe.position.set(gx * 0.62, 4.6, gz * 0.62);
        pipe.rotation.y = -ka;
        const cradle = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.2, 2.5, 16), bespinBronzeTrussMat);
        cradle.position.set(gx, 2.8, gz);
        intact.add(sphere, bandEq, pipe, cradle);
        coreMeshes.push(sphere);
      }

      // Build Detailed Ruptured Wreckage State (shown immediately when this Tibanna Platform is blown up!)
      const burntCopperMat = pbrMat(0x5a2312, 0.66, 0.46, {
        bumpMap: tipocaTex.bump,
        bumpScale: 0.48,
        envMapIntensity: 0.55,
      });
      const wreckFireCoreMat = new THREE.MeshBasicMaterial({ color: 0xffb638 });
      const wreckDeck = new THREE.Mesh(new THREE.CylinderGeometry(32.5, 34.0, 4.0, 24), bespinScorchedMat);
      const wreckBowl = new THREE.Mesh(new THREE.CylinderGeometry(30.0, 12.5, 11.0, 20), bespinScorchedMat);
      wreckBowl.position.y = -7.2;
      const wreckStalk = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 1.4, 54, 10), bespinScorchedMat);
      wreckStalk.position.y = -38;
      const wreckStump = new THREE.Mesh(new THREE.CylinderGeometry(6.4, 12.2, 12.5, 14), bespinScorchedMat);
      wreckStump.position.y = 7.4;
      wreckStump.rotation.set(0.22, 0, -0.18);
      const snappedMast = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.9, 15, 8), bespinBronzeTrussMat);
      snappedMast.position.set(3.8, 14.5, -2.4);
      snappedMast.rotation.set(0.68, 0.25, -0.54);
      const wreckSlag = new THREE.Mesh(new THREE.SphereGeometry(6.8, 12, 8), bespinSlagEmberMat);
      wreckSlag.scale.set(1.55, 0.45, 1.55);
      wreckSlag.position.y = 2.8;
      const wreckFireCore = new THREE.Mesh(new THREE.SphereGeometry(4.4, 10, 8), wreckFireCoreMat);
      wreckFireCore.scale.set(1.3, 0.55, 1.3);
      wreckFireCore.position.y = 3.8;
      wreck.add(wreckDeck, wreckBowl, wreckStalk, wreckStump, snappedMast, wreckSlag, wreckFireCore);

      // Twisted dark-bronze structural deck girders & 3 ruptured burnt-copper tank shells with glowing molten interiors
      for (let gIdx = 0; gIdx < 4; gIdx++) {
        const ga = (gIdx / 4) * Math.PI * 2 + 0.35;
        const girder = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.6, 26), bespinBronzeTrussMat);
        girder.position.set(Math.cos(ga) * 14, 3.6, Math.sin(ga) * 14);
        girder.rotation.set(0.18 * (gIdx % 2 === 0 ? 1 : -1), ga, 0.26);
        wreck.add(girder);
      }
      for (const [ang, tiltX, tiltZ, hShell] of [
        [1.45, 0.34, -0.26, 17],
        [3.65, -0.28, 0.35, 14],
        [4.85, 0.42, 0.24, 11],
      ] as const) {
        const tx = Math.sin(ang) * 23.5;
        const tz = Math.cos(ang) * 23.5;
        const rTank = new THREE.Mesh(new THREE.CylinderGeometry(6.6, 7.2, hShell, 16), burntCopperMat);
        rTank.position.set(tx, hShell * 0.35 - 1.5, tz);
        rTank.rotation.set(tiltX, 0, tiltZ);
        const emberCore = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.2, 2.2, 12), bespinSlagEmberMat);
        emberCore.position.set(tx, hShell * 0.65 - 1.2, tz);
        emberCore.rotation.set(tiltX, 0, tiltZ);
        const spikeRem = new THREE.Mesh(drumSpikeGeo, bespinScorchedMat);
        spikeRem.position.set(tx, -14.5, tz);
        wreck.add(rTank, emberCore, spikeRem);
      }

      // Collapse 54 intact sub-meshes & 20 wreckage sub-meshes into ~6 merged material draw calls per platform!
      mergeStaticGroupByMaterial(intact);
      mergeStaticGroupByMaterial(wreck);
      coreMeshes.length = 0;

      pg.add(intact, wreck);
      g.add(pg);

      // Wrap golden cloud-veil wisps around each platform's lower stabilizer stalk
      addCloudVeil(ps.x - 18, ps.y - 46, ps.z + 12, 145 * ps.scale, 62 * ps.scale, 0.42);
      addCloudVeil(ps.x + 22, ps.y - 62, ps.z - 16, 175 * ps.scale, 74 * ps.scale, 0.48);

      const pfState: TibannaPlatformState = {
        group: pg,
        basePos: new THREE.Vector3(ps.x, ps.y, ps.z),
        baseYaw: ps.yaw,
        intactGroup: intact,
        wreckGroup: wreck,
        repulsorGlowMat,
        baseGlowHex: glowHex,
        smokeOrigin: new THREE.Vector3(ps.x, ps.y + 6, ps.z),
        smokeAcc: 0,
        destroyed: false,
      };
      this.cloudCityPlatforms.push(pfState);

      // Register main refinery deck collider + upper drum/tower collider (upper collider deactivates on destruction!)
      this.mapColliders.cloud_city.push(
        {
          pos: new THREE.Vector3(ps.x, ps.y - 2, ps.z),
          radius: 35.5 * ps.scale,
          halfY: 9 * ps.scale,
          kind: 'cylinder',
        },
        {
          pos: new THREE.Vector3(ps.x, ps.y + 16 * ps.scale, ps.z),
          radius: 29.5 * ps.scale,
          halfY: 18 * ps.scale,
          kind: 'cylinder',
          aliveCheck: () => !pfState.destroyed,
        },
      );

      if (ps.id && ps.owner) {
        this.createObjective(
          'cloud_city',
          ps.id,
          ps.name,
          ps.owner,
          new THREE.Vector3(ps.x, ps.y + 12 * ps.scale, ps.z),
          31 * ps.scale,
          240,
          pg,
          coreMeshes,
          [gasCoreGlow, repulsorGlowMat],
          () => this.destroyTibannaPlatform(pfState),
          undefined,
          6,
        );
      }
    }

    // Add extra drifting golden cumulus cloud-veils around lower platform stalks (rad < 520) & high outer cloud canyons (rad >= 520)
    const veilCount = this.game.isMobileGraphics ? 36 : 78;
    for (let v = 0; v < veilCount; v++) {
      const ang = rnd() * Math.PI * 2;
      const rad = 210 + rnd() * 960;
      const vx = Math.cos(ang) * rad;
      const vz = Math.sin(ang) * rad;
      const vy = rad < 520 ? (-58 + rnd() * 112) : (-48 + rnd() * 240);
      const sw = 155 + rnd() * 250;
      const sh = sw * (0.42 + rnd() * 0.18);
      const tint = vy > 85 ? 0xffe4ad : vy > 15 ? 0xffc276 : 0xdc7e48;
      addCloudVeil(vx, vy, vz, sw, sh, 0.22 + rnd() * 0.24, tint);
    }

    // =========================================================================
    // 4. Iconic Storm IV Twin-Pod Bespin Cloud Cars Patrolling Outer Cloud Canyons (Ref Images 1 & 2!)
    // =========================================================================
    const cloudCarOrangeMat = pbrMat(0xd4531e, 0.34, 0.42, { envMapIntensity: 1.35 });
    const cloudCarSilverMat = pbrMat(0x9da8b4, 0.32, 0.68, { envMapIntensity: 1.3 });
    const cloudCarGlassMat = pbrMat(0x1b2836, 0.14, 0.85, { envMapIntensity: 1.6 });
    const cloudCarIonMat = new THREE.MeshBasicMaterial({ color: 0x6ce8ff });

    const buildTwinPodCloudCar = (): THREE.Group => {
      const fotgCar = cloneFotgSafe('cloud_car');
      if (fotgCar) {
        const cg = new THREE.Group();
        cg.add(fotgCar);
        const gearObj = fotgCar.getObjectByName('gear');
        if (gearObj) gearObj.visible = false;
        const ionTop = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), cloudCarIonMat);
        ionTop.position.set(0, -0.58, -0.40);
        const ionBot = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), cloudCarIonMat);
        ionBot.position.set(0, -0.98, -0.40);
        cg.add(ionTop, ionBot);
        cg.scale.setScalar(0.814);
        return cg;
      }
      const cg = new THREE.Group();
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.65, 2.2), cloudCarSilverMat);
      cg.add(bridge);
      for (const side of [-1, 1]) {
        const pod = new THREE.Mesh(new THREE.SphereGeometry(1.35, 16, 12), cloudCarOrangeMat);
        pod.scale.set(0.95, 0.82, 2.55);
        pod.position.set(side * 3.5, 0, 0.2);
        const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.86, 12, 10), cloudCarGlassMat);
        canopy.scale.set(0.86, 0.78, 1.35);
        canopy.position.set(side * 3.5, 0.66, 0.35);
        const thruster = new THREE.Mesh(new THREE.SphereGeometry(0.46, 10, 8), cloudCarIonMat);
        thruster.position.set(side * 3.5, 0.0, -3.15);
        cg.add(pod, canopy, thruster);
      }
      cg.scale.setScalar(1.35);
      mergeStaticGroupByMaterial(cg);
      return cg;
    };

    const carRoutes: [number, number, number, number, number, number, number][] = [
      [-490, -145, 148, 265, 400, 0.14, 0.2],
      [505, 115, 156, 250, 430, -0.13, 1.9],
      [-215, -625, 196, 380, 200, 0.12, 3.5],
      [235, 620, 184, 370, 210, -0.12, 5.0],
    ];
    for (const [cx, cz, by, rx, rz, om, ph] of carRoutes) {
      const carGrp = buildTwinPodCloudCar();
      g.add(carGrp);
      this.cloudCityCars.push({ group: carGrp, centerX: cx, centerZ: cz, baseY: by, rx, rz, omega: om, phase: ph });
    }

    // =========================================================================
    // 5. Era-Locked High-Flank Overwatch Capital Cruisers (Leaves Central Cloud City Vista Wide Open!)
    // =========================================================================
    const spawnOverwatchCapital = (
      parent: THREE.Group,
      modelKey: string,
      scale: number,
      x: number,
      y: number,
      z: number,
      yaw: number,
      eraLock: AssaultEra,
    ) => {
      const cg = new THREE.Group();
      cg.position.set(x, y, z);
      cg.rotation.y = yaw;
      cg.scale.setScalar(scale);
      const mdl = cloneFotgSafe(modelKey);
      if (mdl) {
        cg.add(mdl);
        const glowCol = modelKey === 'dreadnaught' ? 0xff9848 : modelKey === 'venator' ? 0x5ae2ff : modelKey === 'isd' ? 0x62ecff : 0x6ce8ff;
        attachCapitalEngineGlows(mdl, modelKey as 'isd' | 'homeone' | 'venator' | 'dreadnaught', { color: glowCol, lite: this.game.isMobileGraphics });
        if (modelKey === 'venator') {
          const hangar = buildVenatorDorsalHangar(this.game.isMobileGraphics);
          mdl.add(hangar.group);
          this.venatorLaunchBays.push({ mapId: 'cloud_city', era: 'clone_wars', root: mdl, points: hangar.launchPoints, fieldMat: hangar.fieldMat });
        }
      } else {
        const fb = new THREE.Mesh(new THREE.ConeGeometry(55, 240, 4).rotateX(Math.PI / 2), bespinIvoryMat);
        fb.scale.set(1, 0.26, 1);
        cg.add(fb);
      }
      parent.add(cg);
      cg.updateMatrixWorld(true);
      this.registerFittedShipColliders('cloud_city', cg, yaw, eraLock, modelKey === 'venator' ? 12 : 10);
    };

    const gcwFleet = new THREE.Group();
    gcwFleet.name = 'cloud-city-fleet-gcw';
    this.cloudCityGcwGroup = gcwFleet;
    spawnOverwatchCapital(gcwFleet, 'isd', 1.85, 960, 340, -700, -0.45, 'gcw');
    spawnOverwatchCapital(gcwFleet, 'homeone', 1.72, -940, 310, 680, Math.PI - 0.42, 'gcw');
    // Darth Vader's Executor-Class Super Star Destroyer looming in Bespin's golden rear sky + Gozanti & Sentinel patrols
    this.spawnExecutorDreadnought(
      gcwFleet,
      'cloud_city',
      1420,
      620,
      -1480,
      -0.58,
      1.68,
      new THREE.Vector3(-0.62, -0.18, 0.76),
    );
    this.spawnAmbientPatrolCraft(gcwFleet, 'cloud_city', 'gcw', 'gozanti', 1.2, 540, 240, -420, 260, 200, 0.13, 0.5);
    this.spawnAmbientPatrolCraft(gcwFleet, 'cloud_city', 'gcw', 'sentinel_shuttle', 1.05, 420, 175, 210, 220, 180, -0.15, 2.1);
    gcwFleet.visible = this.era === 'gcw';
    g.add(gcwFleet);

    const cwFleet = new THREE.Group();
    cwFleet.name = 'cloud-city-fleet-cw';
    this.cloudCityCwGroup = cwFleet;
    spawnOverwatchCapital(cwFleet, 'dreadnaught', 2.2, 960, 336, -700, -0.45, 'clone_wars');
    spawnOverwatchCapital(cwFleet, 'venator', 1.65, -940, 310, 680, Math.PI - 0.42, 'clone_wars');
    cwFleet.visible = this.era === 'clone_wars';
    g.add(cwFleet);
  }

  private destroyTibannaPlatform(pf: TibannaPlatformState): void {
    if (pf.destroyed) return;
    pf.destroyed = true;
    pf.intactGroup.visible = false;
    pf.wreckGroup.visible = true;
    pf.group.position.set(pf.basePos.x, pf.basePos.y - 9, pf.basePos.z);
    pf.group.rotation.set(0.17, pf.baseYaw + 0.08, -0.22);

    // Colossal volatile Tibanna Gas chain-reaction fireball (matching Reference Image 2 upper-right!)
    const p = pf.basePos;
    this.game.fx.explosion(p, 4.2);
    this.game.fx.flash(p, 0xffd878, 18, 0.52);
    this.game.debris?.burst(p, 14, 2.4, 68);
    this.game.fx.burst(p, 0xffa630, 95, 46, { life: 1.5, gravity: 0, drag: 1.15 });
    this.game.fx.burst(p, 0xff4614, 65, 38, { life: 1.3, gravity: 0, drag: 1.3 });
    this.game.fx.burst(p, 0xfff4c2, 42, 30, { life: 0.85, gravity: 0, drag: 1.6 });

    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + 0.4;
      _v5.set(p.x + Math.cos(ang) * 24, p.y + 8 + (k % 2) * 8, p.z + Math.sin(ang) * 24);
      this.game.fx.explosion(_v5, 2.6);
      this.game.fx.flash(_v5, 0xff9828, 12, 0.40);
      this.game.fx.smoke(_v5, null, 4, {
        color: 0x1e1816,
        life: 2.2,
        startSize: 5.5,
        endSize: 22,
        opacity: 0.78,
        spread: 9,
      });
    }
    this.game.hud?.flare('#ffb648', 0.75, 0.5, 0.46, 0.55);
  }

  private updateCloudCity(dt: number): void {
    const camPos = this.game.camera.position;
    if (this.cloudCitySkyboxGroup) {
      this.cloudCitySkyboxGroup.position.copy(camPos);
    }
    if (this.cloudCitySeaUniforms) {
      this.cloudCitySeaUniforms.uTime.value = this.elapsed;
      this.cloudCitySeaUniforms.uCameraPos.value.copy(camPos);
    }
    if (this.cloudCityTowerUniforms) {
      this.cloudCityTowerUniforms.uCameraPos.value.copy(camPos);
    }

    // Back-to-front sort all volumetric cumulus cloud puffs along camera view direction (0.04 ms, zero alpha-sorting artifacts!)
    if (
      this.cloudCityPuffRaw &&
      this.cloudCityPuffDepths &&
      this.cloudCityPuffCenterAttr &&
      this.cloudCityPuffParamsAttr &&
      this.cloudCityPuffCount > 0
    ) {
      this.game.camera.getWorldDirection(_v1);
      const fx = _v1.x;
      const fy = _v1.y;
      const fz = _v1.z;
      const cx = camPos.x;
      const cy = camPos.y;
      const cz = camPos.z;
      const raw = this.cloudCityPuffRaw;
      const depths = this.cloudCityPuffDepths;
      const order = this.cloudCityPuffOrder;
      const n = this.cloudCityPuffCount;
      const isMob = this.game.isMobileGraphics;
      // On Mobile mode (Galaxy A16), throttle cloud puff depth-sort & VBO upload to 15 Hz and render 33% of puffs
      const doSortNow = !isMob || ((Math.floor(this.elapsed * 60) & 3) === 0);
      if (doSortNow) {
        for (let i = 0; i < n; i++) {
          const s = i * 7;
          depths[i] = (raw[s] - cx) * fx + (raw[s + 1] - cy) * fy + (raw[s + 2] - cz) * fz;
        }
        order.sort((a, b) => depths[b] - depths[a]);
        const cArr = this.cloudCityPuffCenterAttr.array as Float32Array;
        const pArr = this.cloudCityPuffParamsAttr.array as Float32Array;
        let outIdx = 0;
        for (let i = 0; i < n; i++) {
          const idx = order[i];
          if (isMob && (idx & 1) !== 0) continue;
          const s = idx * 7;
          const cDst = outIdx * 3;
          const pDst = outIdx * 4;
          cArr[cDst] = raw[s];
          cArr[cDst + 1] = raw[s + 1];
          cArr[cDst + 2] = raw[s + 2];
          pArr[pDst] = raw[s + 3];
          pArr[pDst + 1] = raw[s + 4];
          pArr[pDst + 2] = raw[s + 5];
          pArr[pDst + 3] = raw[s + 6];
          outIdx++;
        }
        if (this.cloudCityPuffGeo) {
          this.cloudCityPuffGeo.instanceCount = outIdx;
        }
        this.cloudCityPuffCenterAttr.needsUpdate = true;
        this.cloudCityPuffParamsAttr.needsUpdate = true;
      }
    }

    // Gently drift feathery cloud-veil wisps & fade alpha smoothly when flying right through a cloud bank
    const isMobVeil = this.game.isMobileGraphics;
    for (let i = 0; i < this.cloudCityVeils.length; i++) {
      const v = this.cloudCityVeils[i];
      if (isMobVeil && i % 5 !== 0) {
        v.sprite.visible = false;
        continue;
      }
      v.sprite.visible = true;
      const drift = ((this.elapsed * v.driftSpd + v.phase * 40) % 220) - 110;
      const wx = v.baseX + drift * 0.45;
      const wz = v.baseZ + Math.sin(this.elapsed * 0.18 + v.phase) * 18;
      v.sprite.position.set(wx, v.baseY, wz);
      const d = camPos.distanceTo(v.sprite.position);
      const nearFade = smoothstep(24, 86, d);
      const farFade = 1 - smoothstep(1350, 2250, d);
      v.mat.opacity = v.baseOp * nearFade * farFade;
    }

    // Animate Twin-Pod Bespin Cloud Cars cruising along outer golden cloud canyons
    for (let i = 0; i < this.cloudCityCars.length; i++) {
      const cc = this.cloudCityCars[i];
      const th = this.elapsed * cc.omega + cc.phase;
      const nx = cc.centerX + Math.cos(th) * cc.rx;
      const nz = cc.centerZ + Math.sin(th) * cc.rz;
      const ny = cc.baseY + Math.sin(th * 2.0) * 9;
      const vx = -Math.sin(th) * cc.rx * cc.omega;
      const vz = Math.cos(th) * cc.rz * cc.omega;
      cc.group.position.set(nx, ny, nz);
      cc.group.rotation.set(0, Math.atan2(vx, vz), clamp(-cc.omega * 1.6, -0.28, 0.28));
    }

    // Billowing black smoke & burning Tibanna gas flames rising from destroyed Tibanna platforms
    for (let i = 0; i < this.cloudCityPlatforms.length; i++) {
      const pf = this.cloudCityPlatforms[i];
      if (!pf.destroyed) continue;
      pf.smokeAcc += dt;
      if (pf.smokeAcc >= 0.085) {
        pf.smokeAcc = 0;
        _v5.set(
          pf.smokeOrigin.x + (this.rnd() - 0.5) * 24,
          pf.smokeOrigin.y - 3 + this.rnd() * 8,
          pf.smokeOrigin.z + (this.rnd() - 0.5) * 24,
        );
        _v6.set(4.5, 16.5, -3.0);
        this.game.fx.smoke(_v5, _v6, 2, {
          color: 0x161210,
          life: 2.8,
          startSize: 6.5,
          endSize: 28.0,
          opacity: 0.84,
          spread: 6.5,
        });
        if (this.rnd() < 0.78) {
          this.game.fx.burst(_v5, this.rnd() < 0.5 ? 0xff7820 : 0xffbe42, 6, 14, { life: 0.65, gravity: -6, drag: 1.3 });
        }
      }
    }

    // High-flank capital cruiser broadside tracers arcing across the upper golden sky
    this.cloudCityFlakCD -= dt;
    if (this.cloudCityFlakCD <= 0) {
      this.cloudCityFlakCD = 0.24 + this.rnd() * 0.24;
      const empFiring = this.rnd() < 0.52;
      if (empFiring) {
        _v1.set(760 + (this.rnd() - 0.5) * 150, 330 + (this.rnd() - 0.5) * 35, -540 + (this.rnd() - 0.5) * 150);
        _v2.set(-720 + (this.rnd() - 0.5) * 240, 305 + (this.rnd() - 0.5) * 45, 510 + (this.rnd() - 0.5) * 220).sub(_v1);
      } else {
        _v1.set(-740 + (this.rnd() - 0.5) * 150, 305 + (this.rnd() - 0.5) * 35, 520 + (this.rnd() - 0.5) * 150);
        _v2.set(750 + (this.rnd() - 0.5) * 240, 332 + (this.rnd() - 0.5) * 45, -530 + (this.rnd() - 0.5) * 220).sub(_v1);
      }
      const dist = _v2.length();
      const spd = 510;
      _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
      const col =
        this.era === 'clone_wars'
          ? empFiring
            ? 0xff3c30
            : 0x44ccff
          : empFiring
            ? 0x32ff64
            : 0xff3c30;
      this.spawnVisualBolt(_v1, _v2, empFiring ? 'empire' : 'alliance', true, 0, col, dist / spd, 30, 3.8);
    }
  }

  private buildGeonosisMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-geonosis';
    this.mapGroups.geonosis = g;
    this.group.add(g);

    this.geonosisAttes = [];
    this.geonosisCoreShips = [];
    this.geonosisCisUnits = [];
    this.geonosisB1BodyInst = null;
    this.geonosisB1HeadInst = null;
    this.geonosisB2BodyInst = null;
    this.geonosisCloneBodyInst = null;
    this.geonosisCloneTrimInst = null;
    this.geonosisCloneHelmetInst = null;
    this.geonosisInfantry = [];
    this.geonosisClones = [];
    this.geonosisRocketInst = null;
    this.geonosisRockets = [];
    this.geonosisInfantryFireCD = 0.25;
    this.geonosisInfantryUpdateAcc = 1;
    this.geonosisDustSheets = [];
    this.geonosisSandWalls = [];
    this.geonosisChain = [];
    this.geonosisLowAlt = 0;
    this.geonosisDustTime.value = 0;
    this.geonosisDustLowAlt.value = 0;

    const isMob = this.game.input.isMobile;
    const rnd = mulberry32(200205);
    const geoSunDir = new THREE.Vector3(420, 390, -260).normalize();

    // 1. Episode II Copper-Amber Geonosis Sky Dome with distant flat-top mesas & orbital dust glow
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(6800, 48, 28),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { uSunDir: { value: geoSunDir }, uLowAlt: this.geonosisDustLowAlt },
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDir;
          uniform float uLowAlt;
          varying vec3 vDir;
          ${SA_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float y = d.y;
            vec3 zenith = vec3(0.46, 0.22, 0.13);
            vec3 midSky = vec3(0.76, 0.41, 0.21);
            vec3 horiz  = mix(vec3(0.84, 0.47, 0.24), vec3(0.88, 0.53, 0.29), uLowAlt * 0.55);

            vec3 col = y < 0.0
              ? mix(horiz, vec3(0.56, 0.27, 0.14), clamp(-y * 3.5, 0.0, 1.0))
              : mix(mix(zenith, midSky, smoothstep(0.05, 0.68, 1.0 - y)), horiz, pow(1.0 - clamp(y, 0.0, 1.0), 2.8));

            if (y > 0.01) {
              vec2 uv = d.xz / (y + 0.20);
              float haze = saFbm2(uv * 0.72 + vec2(3.1, -1.9));
              col = mix(col, vec3(0.92, 0.64, 0.38), smoothstep(0.42, 0.85, haze) * smoothstep(0.01, 0.25, y) * 0.32);
            }

            // Distant 360-degree stepped Geonosis plateau silhouettes along the desert rim
            vec2 hCircle = normalize(d.xz + vec2(1e-5));
            float mesaN = saFbm2(hCircle * 3.8 + vec2(2.4, -3.1));
            float plateau = step(0.46, mesaN) * 0.052 + step(0.64, mesaN) * 0.036;
            float mtnH = 0.022 + plateau + saNoise2(hCircle * 14.0) * 0.014;
            if (y > -0.05 && y < mtnH) {
              float sunSide = clamp(dot(normalize(vec3(d.x, 0.2, d.z)), uSunDir) * 0.5 + 0.5, 0.0, 1.0);
              vec3 rimCol = mix(vec3(0.46, 0.21, 0.12), vec3(0.78, 0.41, 0.21), sunSide * 0.7);
              col = mix(rimCol, horiz, 0.35 + uLowAlt * 0.35);
            }

            float mu = max(dot(d, uSunDir), 0.0);
            col += vec3(1.0, 0.84, 0.56) * (pow(mu, 14.0) * 0.26 + pow(mu, 140.0) * 1.15);
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    skyDome.renderOrder = -12;
    this.geonosisSkyDome = skyDome;
    g.add(skyDome);

    // 2. Sculpted Red-Ochre Geonosis Desert Terrain (2600x2600 inner + seamless 8600 m horizon skirt)
    const segs = isMob ? 88 : 196;
    const terrainGeo = new THREE.PlaneGeometry(2600, 2600, segs, segs);
    terrainGeo.rotateX(-Math.PI / 2);
    const tPos = terrainGeo.attributes.position as THREE.BufferAttribute;
    const tCol = new Float32Array(tPos.count * 3);
    const cSand = new THREE.Color(0xc96c38);
    const cMesa = new THREE.Color(0xb4572c);
    const cFloor = new THREE.Color(0x9a4824);

    for (let i = 0; i < tPos.count; i++) {
      const vx = tPos.getX(i);
      const vz = tPos.getZ(i);
      const h = geonosisHeightAt(vx, vz);
      tPos.setY(i, h);
      const slope = Math.hypot(geonosisHeightAt(vx + 8, vz) - h, geonosisHeightAt(vx, vz + 8) - h) / 8;
      if (slope > 0.35 || h > 42) {
        _cA.copy(cMesa);
      } else if (h < 10) {
        _cA.copy(cFloor).lerp(cSand, 0.45);
      } else {
        _cA.copy(cSand);
      }
      tCol[i * 3] = _cA.r;
      tCol[i * 3 + 1] = _cA.g;
      tCol[i * 3 + 2] = _cA.b;
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3));
    terrainGeo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.03,
      envMapIntensity: 0.65,
    });
    terrainMat.customProgramCacheKey = () => 'geonosis-desert-terrain-v1';
    terrainMat.onBeforeCompile = (shader) => {
      shader.uniforms.uPhotoSand = getTerrainPhotoUniform('tatooine_sand');
      shader.uniforms.uPhotoRock = getTerrainPhotoUniform('tatooine_sandstone');
      injectSaWorldVaryings(shader);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uPhotoSand;
          uniform sampler2D uPhotoRock;
          varying vec3 vSaWorldPos;
          varying vec3 vSaWorldNorm;
          ${SA_GLSL_NOISE}`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          {
            vec3 wp = vSaWorldPos;
            float slope = clamp(1.0 - vSaWorldNorm.y, 0.0, 1.0);
            mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
            vec3 sA = texture2D(uPhotoSand, wp.xz * 0.048).rgb;
            vec3 sB = texture2D(uPhotoSand, (rot * wp.xz) * 0.014 + vec2(0.31, 0.57)).rgb;
            float sandLum = dot(sA * 0.62 + sB * 0.38, vec3(0.3333));
            float duneRip = sin(dot(wp.xz, vec2(0.82, 0.57)) * 0.45 + saNoise2(wp.xz * 0.05) * 4.0) * 0.5 + 0.5;
            vec3 sandTint = mix(vec3(0.72, 0.33, 0.16), vec3(0.89, 0.49, 0.25), clamp(sandLum * 0.85 + duneRip * 0.24, 0.0, 1.0));

            vec3 aw = abs(vSaWorldNorm);
            vec2 rockUv = (aw.x > aw.z) ? wp.zy : wp.xy;
            vec3 rTex = texture2D(uPhotoRock, rockUv * 0.036).rgb;
            float strata = sin(wp.y * 0.62 + saFbm2(wp.xz * 0.025) * 4.2) * 0.5 + 0.5;
            vec3 rockTint = mix(vec3(0.54, 0.22, 0.11), vec3(0.78, 0.38, 0.19), clamp(dot(rTex, vec3(0.3333)) * 0.7 + strata * 0.35, 0.0, 1.0));

            float rockMask = smoothstep(0.26, 0.60, slope + (strata - 0.5) * 0.14);
            diffuseColor.rgb = mix(sandTint, rockTint, rockMask);
          }`,
        );
    };
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    g.add(terrainMesh);

    const outerGeo = new THREE.RingGeometry(1290, 4400, isMob ? 36 : 72, 6);
    outerGeo.rotateX(-Math.PI / 2);
    const oPos = outerGeo.attributes.position as THREE.BufferAttribute;
    const oCol = new Float32Array(oPos.count * 3);
    for (let i = 0; i < oPos.count; i++) {
      const vx = oPos.getX(i);
      const vz = oPos.getZ(i);
      const r = Math.hypot(vx, vz);
      const baseH = geonosisHeightAt(clamp(vx, -1290, 1290), clamp(vz, -1290, 1290));
      const rise = smoothstep(1320, 2600, r) * (65 + fbm(vx * 0.0014, vz * 0.0014, 3) * 145);
      oPos.setY(i, baseH + rise * 0.72);
      oCol[i * 3] = 0.70;
      oCol[i * 3 + 1] = 0.34;
      oCol[i * 3 + 2] = 0.18;
    }
    outerGeo.setAttribute('color', new THREE.BufferAttribute(oCol, 3));
    outerGeo.computeVertexNormals();
    const outerTerrainMesh = new THREE.Mesh(outerGeo, terrainMat);
    g.add(outerTerrainMesh);

    // Register landmark mesa colliders so starfighters & LAATs weave cleanly around canyons
    for (let i = 0; i < GEONOSIS_MESAS.length; i++) {
      const [cx, cz, mr, mh] = GEONOSIS_MESAS[i];
      const baseY = geonosisHeightAt(cx, cz);
      this.mapColliders.geonosis.push({
        pos: new THREE.Vector3(cx, mh * 0.48, cz),
        radius: mr * 0.74,
        halfY: Math.max(24, mh * 0.56),
        kind: 'cylinder',
      });
      // Build Geonosian Hive Spire topping each landmark mesa & flanking ridge
      const spireMat = pbrMat(0xa5522a, 0.9, 0.05);
      const spire = new THREE.Group();
      spire.position.set(cx, baseY - 2, cz);
      const colMesh = new THREE.Mesh(new THREE.CylinderGeometry(mr * 0.09, mr * 0.24, 62 + i * 14, 9), spireMat);
      colMesh.position.y = (62 + i * 14) * 0.5;
      spire.add(colMesh);
      const coneTip = new THREE.Mesh(new THREE.ConeGeometry(mr * 0.11, 34, 9), spireMat);
      coneTip.position.y = 62 + i * 14 + 16;
      spire.add(coneTip);
      g.add(spire);
      this.mapColliders.geonosis.push({
        pos: new THREE.Vector3(cx, baseY + 42, cz),
        radius: mr * 0.15,
        halfY: 46,
        kind: 'cylinder',
      });
    }

    // 3. 4 Colossal Spherical CIS Trade Federation Core Ships (sequential ~60s liftoff -> concentrated fire -> slow flaming crash!)
    const coreArmorMat = pbrMat(0x8a929e, 0.44, 0.62, { normalMap: getImperialHullNormalTexture(), normalScale: new THREE.Vector2(0.45, 0.45) });
    const coreDarkMat = pbrMat(0x3a404c, 0.5, 0.68);
    const coreNames = ['CIS Core Ship Alpha', 'CIS Core Ship Beta', 'CIS Core Ship Gamma', 'CIS Core Ship Delta'];
    const coreLiftoffDelays = [8, 68, 128, 188];
    const dustRingGeo = new THREE.RingGeometry(0.42, 1.0, 28);
    dustRingGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < GEONOSIS_CORE_PADS.length; i++) {
      const [bx, bz] = GEONOSIS_CORE_PADS[i];
      const groundY = geonosisHeightAt(bx, bz);
      const R = i === 1 || i === 2 ? 66 : 62;
      const restY = groundY + R * 0.88;
      const cg = new THREE.Group();
      cg.position.set(bx, restY, bz);

      const hull = new THREE.Group();
      cg.add(hull);

      // Procedural fallback sphere hidden automatically once real core_ship.glb mounts
      const coreFallback = new THREE.Group();
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(R, isMob ? 18 : 28, isMob ? 14 : 22), coreArmorMat);
      coreFallback.add(sphere);

      const eqRing = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.14, R * 1.14, R * 0.18, 24), coreDarkMat);
      coreFallback.add(eqRing);

      const eqCollar = new THREE.Mesh(new THREE.TorusGeometry(R * 1.12, R * 0.055, 8, 28).rotateX(Math.PI / 2), coreArmorMat);
      coreFallback.add(eqCollar);

      const bridgeTower = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.16, R * 0.24, R * 0.42, 12), coreDarkMat);
      bridgeTower.position.y = R * 0.96;
      coreFallback.add(bridgeTower);
      hull.add(coreFallback);

      // Mount real CIS Lucrehulk Core Ship GLB (core_ship.glb, canonical height 140m grounded Y=0)
      this.attachLazyFotgModel(hull, 'core_ship', {
        scale: (R * 2.18) / 140,
        offsetY: -R * 1.02,
        fallback: coreFallback,
      });

      // Ventral repulsor pad + glowing CIS Reactor Core objective target
      const repulsorMat = new THREE.MeshBasicMaterial({ color: 0x3a7ca8 });
      const repulsorDisc = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.46, R * 0.36, 4.8, 18), repulsorMat);
      repulsorDisc.position.y = -R * 0.96;
      hull.add(repulsorDisc);

      const reactorMat = new THREE.MeshBasicMaterial({ color: 0xff6236 });
      const reactorMesh = new THREE.Mesh(new THREE.SphereGeometry(R * 0.28, 14, 12), reactorMat);
      reactorMesh.position.y = -R * 0.56;
      hull.add(reactorMesh);

      // Expanding radial ochre thruster dust ring seated on the desert pad beneath the Core Ship during liftoff
      const dustRingMat = new THREE.MeshBasicMaterial({
        color: 0xd98042,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const dustRingMesh = new THREE.Mesh(dustRingGeo, dustRingMat);
      dustRingMesh.position.set(bx, groundY + 2.4, bz);
      dustRingMesh.scale.set(R * 0.5, 1, R * 0.5);
      dustRingMesh.visible = false;
      dustRingMesh.renderOrder = 3;
      g.add(dustRingMesh);

      const colliderPos = new THREE.Vector3(bx, restY, bz);
      const reactorPos = new THREE.Vector3(bx, restY - R * 0.42, bz);

      const turrets: { obj: AssaultObjective; mesh: THREE.Group; fireCD: number }[] = [];
      const liftoffDelay = coreLiftoffDelays[i] ?? (8 + i * 60);
      const coreShipData: GeonosisCoreShip = {
        name: coreNames[i] ?? `CIS Core Ship ${i + 1}`,
        group: cg,
        hull,
        R,
        baseX: bx,
        baseZ: bz,
        groundY,
        restY,
        lifting: false,
        liftStarted: false,
        liftoffDelay,
        defaultLiftoffDelay: liftoffDelay,
        liftProgress: 0,
        liftPhase: i * 1.4,
        crashStartY: restY,
        crashDuration: 8.8 + (i % 2) * 1.1,
        impactTriggered: false,
        colliderPos,
        reactor: null as unknown as AssaultObjective,
        turrets,
        repulsorMat,
        dustRingMesh,
        dustRingMat,
        wreckT: 0,
        smokeAcc: 0,
        dustAcc: 0,
      };

      const reactorObj = this.createObjective(
        'geonosis',
        `geo-core-${i}`,
        coreShipData.name,
        'empire',
        reactorPos,
        30,
        320,
        cg,
        [reactorMesh],
        [reactorMat],
        () => {
          coreShipData.crashStartY = coreShipData.group.position.y;
          coreShipData.wreckT = 0.001;
          coreShipData.impactTriggered = false;
          coreShipData.lifting = false;
          coreShipData.dustRingMesh.visible = false;
          if (coreShipData.repulsorMat) coreShipData.repulsorMat.color.setHex(0x281814);
          for (let ti = 0; ti < coreShipData.turrets.length; ti++) {
            const tObj = coreShipData.turrets[ti].obj;
            if (tObj.alive) tObj.damage(tObj.hp + 10);
          }
          // Immediately trigger next waiting Core Ship liftoff ignition when the active lifting ship falls
          const nextWaiting = this.geonosisCoreShips.find((other) => other.reactor.alive && !other.liftStarted);
          if (nextWaiting) {
            nextWaiting.liftoffDelay = Math.min(nextWaiting.liftoffDelay, this.elapsed + 1.8);
          }
          // Prolonged sequential hull explosions across the descending flaming sphere
          for (let c = 0; c < 11; c++) {
            const a = (c / 11) * Math.PI * 2 + i * 0.7;
            const frac = c / 11;
            const estY = lerp(coreShipData.crashStartY, coreShipData.groundY + R * 0.42, frac * frac);
            this.geonosisChain.push({
              pos: new THREE.Vector3(
                coreShipData.baseX + Math.cos(a) * R * 0.68,
                estY + (rnd() - 0.4) * R * 0.55,
                coreShipData.baseZ + Math.sin(a) * R * 0.68,
              ),
              t: 0.14 + c * 0.64,
              scale: 3.2 + (c % 3) * 0.65,
            });
          }
        },
        undefined,
        10,
      );
      coreShipData.reactor = reactorObj;

      // 2 Point-Defense Flak Turrets crowning each Core Ship
      const turretOffsets: [number, number][] = [
        [-R * 0.42, R * 0.24],
        [R * 0.42, -R * 0.24],
      ];
      for (let t = 0; t < turretOffsets.length; t++) {
        const [tx, tz] = turretOffsets[t];
        const ty = Math.sqrt(Math.max(0, R * R - tx * tx - tz * tz)) + 3.5;
        const tGrp = new THREE.Group();
        tGrp.position.set(tx, ty, tz);
        const tBase = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.4, 5.2, 8), coreDarkMat);
        const tGlowMat = new THREE.MeshBasicMaterial({ color: 0xff463c });
        const tCore = new THREE.Mesh(new THREE.SphereGeometry(3.2, 10, 8), tGlowMat);
        tCore.position.y = 3.2;
        const tBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.85, 11, 6).rotateX(Math.PI / 2), coreDarkMat);
        tBarrel.position.set(0, 3.6, 5.5);
        tGrp.add(tBase, tCore, tBarrel);
        hull.add(tGrp);

        const tPos = new THREE.Vector3(bx + tx, restY + ty, bz + tz);
        const tObj = this.createObjective(
          'geonosis',
          `geo-turret-${i}-${t}`,
          `${coreShipData.name} Flak Battery ${t + 1}`,
          'empire',
          tPos,
          14,
          110,
          tGrp,
          [tCore],
          [tGlowMat],
          undefined,
          undefined,
          4,
        );
        turrets.push({ obj: tObj, mesh: tGrp, fireCD: 0.8 + t * 0.65 + i * 0.3 });
      }

      this.mapColliders.geonosis.push({
        pos: colliderPos,
        radius: R * 0.92,
        kind: 'sphere',
        aliveCheck: () => coreShipData.reactor.alive || coreShipData.wreckT < 1.0,
      });

      g.add(cg);
      this.geonosisCoreShips.push(coreShipData);
    }

    // 4. 8 Animated Republic AT-TE Walkers marching North across central thrust & east/west desert flanks
    const atteXCoords = [-460, -325, -195, -65, 65, 195, 325, 460];
    const atteArmorLight = pbrMat(0xc8cbd0, 0.46, 0.34);
    const atteArmorRed = pbrMat(0x8f2424, 0.52, 0.28);
    const atteJoint = pbrMat(0x2c323b, 0.42, 0.65);

    const attachAtteRig = (w: GeonosisAtte) => {
      if (w.model) return;
      const rig = createAtTeRig();
      if (!rig) return;
      rig.root.scale.setScalar(ATTE_SCALE);
      rig.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = !isMob;
          o.receiveShadow = true;
        }
      });
      w.bodyPivot.add(rig.root);
      w.rig = rig;
      w.model = rig.root;
      w.mixer = rig.mixer;
      w.action = rig.action;
      if (rig.action) {
        rig.action.time = w.walkPhase % Math.max(0.5, rig.action.getClip().duration);
      }
      if (w.fallback) w.fallback.visible = false;
    };

    for (let i = 0; i < atteXCoords.length; i++) {
      const ax = atteXCoords[i];
      const az = 465 - (i % 3) * 48;
      const ay = geonosisHeightAt(ax, az);
      const wg = new THREE.Group();
      wg.position.set(ax, ay, az);
      wg.rotation.y = Math.PI; // Facing -Z (North toward CIS Core Ships)

      const bodyPivot = new THREE.Group();
      wg.add(bodyPivot);

      const fallback = new THREE.Group();
      const fbLegs: THREE.Object3D[] = [];
      const fbHull = new THREE.Mesh(new THREE.BoxGeometry(11, 5.2, 22), atteArmorLight);
      fbHull.position.y = 8.4;
      const fbStripe = new THREE.Mesh(new THREE.BoxGeometry(11.3, 1.4, 16), atteArmorRed);
      fbStripe.position.y = 8.8;
      const fbTurret = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.2, 4.4), atteJoint);
      fbTurret.position.set(0, 11.8, -1.5);
      const fbBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.55, 11, 8).rotateX(Math.PI / 2), atteJoint);
      fbBarrel.position.set(0, 12.1, 6.5);
      fallback.add(fbHull, fbStripe, fbTurret, fbBarrel);

      for (const lz of [-7, 0, 7]) {
        for (const side of [-1, 1]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(1.7, 7.2, 2.2), atteJoint);
          leg.position.set(side * (lz === 0 ? 7.4 : 6.2), 3.6, lz);
          fallback.add(leg);
          fbLegs.push(leg);
        }
      }
      bodyPivot.add(fallback);

      const flashMat = new THREE.SpriteMaterial({
        map: getBeaconTexture(),
        color: 0x56ecff,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flash = new THREE.Sprite(flashMat);
      flash.position.set(ATTE_MUZZLE_RAW.x * ATTE_SCALE, ATTE_MUZZLE_RAW.y * ATTE_SCALE, ATTE_MUZZLE_RAW.z * ATTE_SCALE);
      flash.scale.set(7.5, 7.5, 1);
      flash.visible = false;
      bodyPivot.add(flash);

      const targetDotMat = new THREE.MeshBasicMaterial({ color: 0x56ecff });
      const targetDot = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.55, 6, 14), targetDotMat);
      targetDot.position.y = 14.5;
      targetDot.rotation.x = Math.PI / 2;
      wg.add(targetDot);

      const colliderPos = new THREE.Vector3(ax, ay + 8, az);
      const objPos = new THREE.Vector3(ax, ay + 10, az);

      const atte: GeonosisAtte = {
        name: `AT-TE ${i + 1}`,
        group: wg,
        bodyPivot,
        rig: null,
        turretYaw: 0,
        turretPitch: 0,
        model: null,
        mixer: null,
        action: null,
        fallback,
        fallbackLegs: fbLegs,
        pos: new THREE.Vector3(ax, ay, az),
        homeX: ax,
        homeZ: az,
        haltZ: -195 + (i % 3) * 38,
        speed: 4.8 + (i % 2) * 0.7,
        walkPhase: i * 1.15,
        alive: true,
        deathT: 0,
        fireCD: 1.0 + i * 0.42,
        flash,
        flashMat,
        flashT: 0,
        colliderPos,
        objRef: null as unknown as AssaultObjective,
        mixerAcc: 0,
        smokeAcc: 0,
      };

      attachAtteRig(atte);

      const atteObj = this.createObjective(
        'geonosis',
        `geo-atte-${i}`,
        `Republic ${atte.name}`,
        'alliance',
        objPos,
        20,
        220,
        wg,
        [targetDot],
        [targetDotMat],
        () => {
          atte.alive = false;
          atte.deathT = 0.001;
          atte.flash.visible = false;
          this.game.fx.explosion(atte.objRef.pos, 2.5);
          this.game.fx.burst(atte.objRef.pos, 0xff8a32, 34, 24, { life: 0.9, gravity: 8 });
        },
        undefined,
        6,
      );
      atte.objRef = atteObj;

      this.mapColliders.geonosis.push({
        pos: colliderPos,
        radius: 22,
        kind: 'box',
        hx: 11,
        hy: 9,
        hz: 17,
        yaw: Math.PI,
        aliveCheck: () => atte.alive,
      });

      g.add(wg);
      this.geonosisAttes.push(atte);
    }

    if (this.geonosisAttes.some((w) => !w.model)) {
      this.geonosisAtteLoad ??= loadFotgAnimatedModel('atte', this.game.isMobileGraphics)
        .then((loaded) => {
          if (!loaded) return;
          for (let i = 0; i < this.geonosisAttes.length; i++) {
            attachAtteRig(this.geonosisAttes[i]);
          }
        })
        .catch(() => {});
    }

    // 4B. CIS Ground Army across central & east/west flanks (AATs, Homing & Dwarf Spider Droids with continuous laser beams, Hailfire Rocket Tanks)
    const cisTanMat = pbrMat(0xb69564, 0.56, 0.24);
    const cisBronzeMat = pbrMat(0x7c5d3a, 0.50, 0.38);
    const cisGunmetal = pbrMat(0x363d48, 0.42, 0.66);
    const cisBlueTrim = pbrMat(0x2d4666, 0.46, 0.44);
    const cisOpticMat = new THREE.MeshBasicMaterial({ color: 0xff3b28 });

    // Shared additive continuous laser beam geometry & materials for Homing/Dwarf Spider Droids (ZERO dynamic lights!)
    const spiderBeamOuterGeo = new THREE.CylinderGeometry(0.95, 0.95, 1, 8, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
    const spiderBeamCoreGeo = new THREE.CylinderGeometry(0.36, 0.36, 1, 6, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
    const spiderBeamOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff2218,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const spiderBeamCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffd2c2,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const cisPlacements: {
      kind: 'aat' | 'homing_spider' | 'dwarf_spider' | 'hailfire' | 'vulture_walker';
      x: number;
      z: number;
      haltZ: number;
    }[] = [
      // West Flank Battleline
      { kind: 'hailfire', x: -485, z: -245, haltZ: 28 },
      { kind: 'homing_spider', x: -415, z: -275, haltZ: -8 },
      { kind: 'aat', x: -345, z: -220, haltZ: 34 },
      { kind: 'dwarf_spider', x: -285, z: -180, haltZ: 60 },
      // Central Armored Column
      { kind: 'aat', x: -225, z: -215, haltZ: 22 },
      { kind: 'homing_spider', x: -165, z: -265, haltZ: -18 },
      { kind: 'hailfire', x: -108, z: -238, haltZ: 12 },
      { kind: 'aat', x: -58, z: -195, haltZ: 36 },
      { kind: 'dwarf_spider', x: -12, z: -165, haltZ: 55 },
      { kind: 'homing_spider', x: 42, z: -215, haltZ: 28 },
      { kind: 'dwarf_spider', x: 96, z: -172, haltZ: 48 },
      { kind: 'aat', x: 148, z: -235, haltZ: 14 },
      { kind: 'hailfire', x: 205, z: -255, haltZ: -4 },
      { kind: 'homing_spider', x: 265, z: -205, haltZ: 26 },
      // East Flank Battleline
      { kind: 'dwarf_spider', x: 330, z: -178, haltZ: 52 },
      { kind: 'homing_spider', x: 398, z: -240, haltZ: 10 },
      { kind: 'hailfire', x: 465, z: -252, haltZ: 22 },
      { kind: 'vulture_walker', x: 520, z: -225, haltZ: 16 },
    ];

    for (let i = 0; i < cisPlacements.length; i++) {
      const cfg = cisPlacements[i];
      const gy = geonosisHeightAt(cfg.x, cfg.z);
      const ug = new THREE.Group();
      ug.position.set(cfg.x, gy, cfg.z);
      // Facing +Z (South toward the advancing Republic AT-TE line)
      ug.rotation.y = 0;

      const bodyPivot = new THREE.Group();
      ug.add(bodyPivot);
      const fallback = new THREE.Group();
      bodyPivot.add(fallback);
      const legs: THREE.Object3D[] = [];
      let muzzleLocal = new THREE.Vector3(0, 6.2, 8.6);
      let unitName = `CIS AAT Hover Tank ${i + 1}`;
      let unitHp = 135;

      if (cfg.kind === 'aat') {
        const lowerSpade = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 6.6, 2.2, 10), cisTanMat);
        lowerSpade.scale.set(0.88, 1.0, 1.32);
        lowerSpade.position.set(0, 2.4, 1.6);
        const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(6.8, 2.6, 11.4), cisTanMat);
        upperDeck.position.set(0, 4.4, -0.6);
        const turret = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.9, 2.0, 10), cisBronzeMat);
        turret.position.set(0, 6.4, -1.6);
        const mainBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.46, 9.8, 8).rotateX(Math.PI / 2), cisGunmetal);
        mainBarrel.position.set(0, 6.5, 3.8);
        fallback.add(lowerSpade, upperDeck, turret, mainBarrel);
        muzzleLocal = new THREE.Vector3(0, 6.6, 8.2);
        unitName = `CIS AAT Tank ${i + 1}`;
        unitHp = 145;
      } else if (cfg.kind === 'homing_spider') {
        const dome = new THREE.Mesh(new THREE.SphereGeometry(4.2, 12, 8), cisGunmetal);
        dome.position.set(0, 9.2, 0);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.95, 8, 8), cisOpticMat);
        eye.position.set(0, 9.5, 3.9);
        fallback.add(dome, eye);
        muzzleLocal = new THREE.Vector3(0, 12.2, 4.8);
        unitName = `OG-9 Homing Spider Droid ${i + 1}`;
        unitHp = 130;
      } else if (cfg.kind === 'dwarf_spider') {
        const dome = new THREE.Mesh(new THREE.SphereGeometry(2.0, 10, 8), cisBronzeMat);
        dome.position.set(0, 3.2, 0);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.55, 6, 6), cisOpticMat);
        eye.position.set(0, 3.2, 1.9);
        fallback.add(dome, eye);
        muzzleLocal = new THREE.Vector3(0, 4.0, 3.0);
        unitName = `DSD1 Dwarf Spider Droid ${i + 1}`;
        unitHp = 85;
      } else if (cfg.kind === 'hailfire') {
        const hull = new THREE.Mesh(new THREE.BoxGeometry(5.5, 3.4, 4.8), cisBlueTrim);
        hull.position.set(0, 4.8, 0);
        for (const sx of [-4.4, 4.4]) {
          const wheel = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.75, 8, 16).rotateY(Math.PI / 2), cisGunmetal);
          wheel.position.set(sx, 4.4, 0);
          fallback.add(wheel);
        }
        fallback.add(hull);
        muzzleLocal = new THREE.Vector3(0, 9.6, 3.5);
        unitName = `IG-227 Hailfire Droid ${i + 1}`;
        unitHp = 120;
      } else {
        // Vulture Droid Ground Walker: real vulture_walker.glb
        const hull = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.4, 8.8), cisBlueTrim);
        hull.position.set(0, 6.2, 0);
        fallback.add(hull);
        this.attachLazyFotgModel(bodyPivot, 'vulture_walker', { scale: 2.45, offsetY: 1.6, fallback });
        muzzleLocal = new THREE.Vector3(0, 7.4, 6.2);
        unitName = `CIS Vulture Walker ${i + 1}`;
        unitHp = 110;
      }

      const flashMat = new THREE.SpriteMaterial({
        map: getBeaconTexture(),
        color: cfg.kind === 'hailfire' ? 0xff9828 : 0xff4432,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flash = new THREE.Sprite(flashMat);
      flash.position.copy(muzzleLocal);
      flash.scale.set(6.5, 6.5, 1);
      flash.visible = false;
      bodyPivot.add(flash);

      // Pooled additive continuous crimson laser beam mesh for Spider Droids (ground sweep & skyward AA)
      let beamGroup: THREE.Group | null = null;
      if (cfg.kind === 'homing_spider' || cfg.kind === 'dwarf_spider') {
        beamGroup = new THREE.Group();
        const outerM = new THREE.Mesh(spiderBeamOuterGeo, spiderBeamOuterMat);
        const coreM = new THREE.Mesh(spiderBeamCoreGeo, spiderBeamCoreMat);
        outerM.castShadow = false;
        coreM.castShadow = false;
        outerM.renderOrder = 4;
        coreM.renderOrder = 5;
        beamGroup.add(outerM, coreM);
        beamGroup.visible = false;
        g.add(beamGroup);
      }

      const targetDotMat = new THREE.MeshBasicMaterial({ color: 0xff4632 });
      const targetDot = new THREE.Mesh(new THREE.TorusGeometry(3.6, 0.48, 6, 14), targetDotMat);
      targetDot.position.y =
        cfg.kind === 'homing_spider' ? 14.8 : cfg.kind === 'dwarf_spider' ? 7.8 : cfg.kind === 'hailfire' ? 12.6 : 10.2;
      targetDot.rotation.x = Math.PI / 2;
      ug.add(targetDot);

      const colliderPos = new THREE.Vector3(cfg.x, gy + 5.5, cfg.z);
      const objPos = new THREE.Vector3(cfg.x, gy + 6.5, cfg.z);

      const cisUnit: GeonosisCisUnit = {
        kind: cfg.kind,
        name: unitName,
        group: ug,
        bodyPivot,
        aatRig: null,
        spiderRig: null,
        hailfireRig: null,
        aimYaw: 0,
        aimPitch: 0,
        legs,
        pos: new THREE.Vector3(cfg.x, gy, cfg.z),
        homeX: cfg.x,
        homeZ: cfg.z,
        haltZ: cfg.haltZ,
        speed: cfg.kind === 'hailfire' ? 7.8 : cfg.kind === 'aat' ? 5.8 : cfg.kind === 'dwarf_spider' ? 5.0 : 4.2,
        phase: i * 1.37,
        alive: true,
        deathT: 0,
        fireCD: 0.7 + (i % 5) * 0.32,
        muzzleLocal,
        flash,
        flashT: 0,
        colliderPos,
        objRef: null as unknown as AssaultObjective,
        smokeAcc: 0,
        beamGroup,
        beamTimer: 0,
        beamDur: 1.6,
        beamMode: i % 2 === 0 ? 'ground' : 'aa',
        beamTargetStart: new THREE.Vector3(),
        beamTargetEnd: new THREE.Vector3(),
        beamSparkAcc: 0,
        salvoLeft: 0,
        salvoCD: 0,
      };

      const mountCisArticulated = () => {
        if (cfg.kind === 'aat') {
          const rig = createAatRig();
          if (rig) {
            rig.root.scale.setScalar(1.55);
            rig.root.position.y = 0.9;
            bodyPivot.add(rig.root);
            cisUnit.aatRig = rig;
            fallback.visible = false;
            return true;
          }
        } else if (cfg.kind === 'homing_spider' || cfg.kind === 'dwarf_spider') {
          const rig = createSpiderDroidRig(cfg.kind);
          if (rig) {
            rig.root.scale.setScalar(cfg.kind === 'homing_spider' ? 1.78 : 2.35);
            bodyPivot.add(rig.root);
            cisUnit.spiderRig = rig;
            fallback.visible = false;
            return true;
          }
        } else if (cfg.kind === 'hailfire') {
          const rig = createHailfireRig();
          if (rig) {
            rig.root.scale.setScalar(1.55);
            bodyPivot.add(rig.root);
            cisUnit.hailfireRig = rig;
            fallback.visible = false;
            return true;
          }
        }
        return false;
      };
      if (cfg.kind !== 'vulture_walker' && !mountCisArticulated()) {
        void loadFotgModel(cfg.kind, this.game.isMobileGraphics)
          .then(() => { mountCisArticulated(); })
          .catch(() => {});
      }

      const cisObj = this.createObjective(
        'geonosis',
        `geo-cis-${i}`,
        unitName,
        'empire',
        objPos,
        15,
        unitHp,
        ug,
        [targetDot],
        [targetDotMat],
        () => {
          cisUnit.alive = false;
          cisUnit.deathT = 0.001;
          cisUnit.flash.visible = false;
          cisUnit.beamTimer = 0;
          cisUnit.salvoLeft = 0;
          if (cisUnit.beamGroup) cisUnit.beamGroup.visible = false;
          this.game.fx.explosion(cisUnit.objRef.pos, 2.2);
          this.game.fx.burst(cisUnit.objRef.pos, 0xff7028, 30, 22, { life: 0.85, gravity: 8 });
        },
        undefined,
        3,
      );
      cisUnit.objRef = cisObj;

      this.mapColliders.geonosis.push({
        pos: colliderPos,
        radius: 13,
        kind: 'box',
        hx: 6.5,
        hy: 6.0,
        hz: 8.5,
        yaw: 0,
        aliveCheck: () => cisUnit.alive,
      });

      g.add(ug);
      this.geonosisCisUnits.push(cisUnit);
    }

    // 4B-2. Pooled 1-Draw-Call Arcing Hailfire Rockets (parabolic smoke-trailed rocket salvos, ZERO score/ticket impact)
    const maxRockets = isMob ? 18 : 42;
    const rocketGeo = new THREE.CylinderGeometry(0.32, 0.44, 3.6, 6).rotateX(Math.PI / 2);
    const rocketMat = new THREE.MeshBasicMaterial({ color: 0xffaa3a });
    const rocketInst = new THREE.InstancedMesh(rocketGeo, rocketMat, maxRockets);
    rocketInst.frustumCulled = false;
    rocketInst.count = 0;
    rocketInst.castShadow = false;
    rocketInst.receiveShadow = false;
    g.add(rocketInst);
    this.geonosisRocketInst = rocketInst;
    for (let r = 0; r < maxRockets; r++) {
      this.geonosisRockets.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 2.5,
        smokeAcc: 0,
      });
    }

    // 4C. Instanced CIS B1 & B2 Battle Droid Squads + Phase-I Clone Trooper Squads (6 draw calls total, ZERO score/ticket impact!)
    const b1Count = isMob ? 56 : 126;
    const b2Count = isMob ? 24 : 48;
    const cloneCount = isMob ? 40 : 84;
    const b1BodyGeo = new THREE.BoxGeometry(0.95, 2.6, 0.72);
    const b1HeadGeo = new THREE.BoxGeometry(0.58, 0.78, 1.05);
    const b2BodyGeo = new THREE.BoxGeometry(1.65, 3.05, 1.15);
    const b1Mat = pbrMat(0xd4b180, 0.62, 0.22);
    const b1HeadMat = pbrMat(0xc09b6a, 0.56, 0.26);
    const b2Mat = pbrMat(0x4a5768, 0.42, 0.68);

    const b1BodyInst = new THREE.InstancedMesh(b1BodyGeo, b1Mat, b1Count);
    const b1HeadInst = new THREE.InstancedMesh(b1HeadGeo, b1HeadMat, b1Count);
    const b2BodyInst = new THREE.InstancedMesh(b2BodyGeo, b2Mat, b2Count);
    b1BodyInst.frustumCulled = false;
    b1HeadInst.frustumCulled = false;
    b2BodyInst.frustumCulled = false;

    const squadCenters: [number, number][] = [
      [-430, -135],
      [-280, -95],
      [-150, -130],
      [-35, -88],
      [95, -125],
      [235, -92],
      [410, -130],
    ];
    for (let i = 0; i < b1Count; i++) {
      const sq = squadCenters[i % squadCenters.length];
      const rank = Math.floor(i / squadCenters.length);
      const col = rank % 6;
      const row = Math.floor(rank / 6);
      const hx = sq[0] + (col - 2.5) * 4.4 + (rnd() - 0.5) * 1.4;
      const hz = sq[1] - row * 5.2 + (rnd() - 0.5) * 1.6;
      this.geonosisInfantry.push({
        homeX: hx,
        homeZ: hz,
        x: hx,
        z: hz,
        speed: 2.8 + rnd() * 0.9,
        phase: rnd() * Math.PI * 2,
        yaw: (rnd() - 0.5) * 0.25,
        scale: 1.05 + rnd() * 0.16,
        isB2: false,
      });
    }
    for (let i = 0; i < b2Count; i++) {
      const sq = squadCenters[i % squadCenters.length];
      const rank = Math.floor(i / squadCenters.length);
      const col = rank % 4;
      const row = Math.floor(rank / 4);
      const hx = sq[0] + (col - 1.5) * 5.6 + (rnd() - 0.5) * 1.4;
      const hz = sq[1] + 14 - row * 5.0 + (rnd() - 0.5) * 1.4;
      this.geonosisInfantry.push({
        homeX: hx,
        homeZ: hz,
        x: hx,
        z: hz,
        speed: 2.3 + rnd() * 0.7,
        phase: rnd() * Math.PI * 2,
        yaw: (rnd() - 0.5) * 0.22,
        scale: 1.12 + rnd() * 0.14,
        isB2: true,
      });
    }
    g.add(b1BodyInst, b1HeadInst, b2BodyInst);
    this.geonosisB1BodyInst = b1BodyInst;
    this.geonosisB1HeadInst = b1HeadInst;
    this.geonosisB2BodyInst = b2BodyInst;

    // Instanced Phase-I Clone Trooper squads (white armor + olive/crimson trim + finned Phase-I helmet, 3 draw calls!)
    const cloneBodyGeo = new THREE.BoxGeometry(1.08, 2.55, 0.78);
    const cloneTrimGeo = new THREE.BoxGeometry(1.18, 0.62, 0.84);
    const cloneHelmetParts: THREE.BufferGeometry[] = [
      new THREE.BoxGeometry(0.72, 0.76, 0.78), // Phase-I bucket visor dome
      new THREE.BoxGeometry(0.18, 0.34, 0.72).translate(0, 0.52, -0.04), // Iconic Phase-I dorsal fin crest
    ];
    const cloneHelmetGeo = mergeGeometries(cloneHelmetParts, false) ?? cloneHelmetParts[0];
    for (const p of cloneHelmetParts) if (p !== cloneHelmetGeo) p.dispose();
    const cloneWhiteMat = pbrMat(0xe8eaec, 0.46, 0.18);
    const cloneTrimMat = pbrMat(0xffffff, 0.52, 0.22);
    const cloneHelmetMat = pbrMat(0xf0f2f5, 0.40, 0.20);

    const cloneBodyInst = new THREE.InstancedMesh(cloneBodyGeo, cloneWhiteMat, cloneCount);
    const cloneTrimInst = new THREE.InstancedMesh(cloneTrimGeo, cloneTrimMat, cloneCount);
    const cloneHelmetInst = new THREE.InstancedMesh(cloneHelmetGeo, cloneHelmetMat, cloneCount);
    cloneBodyInst.frustumCulled = false;
    cloneTrimInst.frustumCulled = false;
    cloneHelmetInst.frustumCulled = false;

    const cloneSquadCenters: [number, number][] = [
      [-435, 345],
      [-290, 315],
      [-155, 350],
      [-25, 305],
      [110, 345],
      [255, 315],
      [415, 340],
    ];
    const cCloneOlive = new THREE.Color(0x5d7244);
    const cCloneCrimson = new THREE.Color(0x9e2a26);
    const cCloneGold = new THREE.Color(0xc49538);
    for (let i = 0; i < cloneCount; i++) {
      const sq = cloneSquadCenters[i % cloneSquadCenters.length];
      const rank = Math.floor(i / cloneSquadCenters.length);
      const col = rank % 6;
      const row = Math.floor(rank / 6);
      const hx = sq[0] + (col - 2.5) * 4.8 + (rnd() - 0.5) * 1.5;
      const hz = sq[1] + row * 5.4 + (rnd() - 0.5) * 1.6;
      this.geonosisClones.push({
        homeX: hx,
        homeZ: hz,
        x: hx,
        z: hz,
        speed: 3.1 + rnd() * 0.8,
        phase: rnd() * Math.PI * 2,
        yaw: Math.PI + (rnd() - 0.5) * 0.24,
        scale: 1.06 + rnd() * 0.14,
      });
      const trimCol = i % 7 === 0 ? cCloneGold : i % 3 === 0 ? cCloneCrimson : cCloneOlive;
      cloneTrimInst.setColorAt(i, trimCol);
    }
    if (cloneTrimInst.instanceColor) cloneTrimInst.instanceColor.needsUpdate = true;
    g.add(cloneBodyInst, cloneTrimInst, cloneHelmetInst);
    this.geonosisCloneBodyInst = cloneBodyInst;
    this.geonosisCloneTrimInst = cloneTrimInst;
    this.geonosisCloneHelmetInst = cloneHelmetInst;

    // 5. Intense Episode II Ground Sandstorm Dust Sheets, Swirling Wall Ribbons, Wind Streaks & Puffs
    const dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: this.geonosisDustTime,
        uCam: this.geonosisDustCam,
        uLowAlt: this.geonosisDustLowAlt,
      },
      vertexShader: `
        varying vec3 vW;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uCam;
        uniform float uLowAlt;
        varying vec3 vW;
        varying vec2 vUv;
        ${SA_GLSL_NOISE}
        void main() {
          vec2 p = vW.xz * 0.0022 + vec2(uTime * 0.13, -uTime * 0.05);
          float f1 = saFbm2(p);
          float f2 = saNoise2(vW.xz * 0.011 - vec2(uTime * 0.28, uTime * 0.06));
          float density = smoothstep(0.16, 0.74, f1 * 0.65 + f2 * 0.35);
          float edgeFade = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x) * smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.82, vUv.y);
          float camFade = 1.0 - smoothstep(320.0, 1650.0, length(vW.xz - uCam.xz));
          float alpha = density * edgeFade * camFade * (0.30 + uLowAlt * 0.48);
          if (alpha < 0.01) discard;
          vec3 sandCol = mix(vec3(0.76, 0.37, 0.17), vec3(0.91, 0.54, 0.28), f2);
          gl_FragColor = vec4(sandCol, alpha);
        }
      `,
    });

    for (let s = 0; s < (isMob ? 3 : 6); s++) {
      const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2550, 2550, 1, 1), dustMat);
      sheet.rotation.x = -Math.PI / 2;
      sheet.position.set((s % 2 === 0 ? -1 : 1) * 140, 11 + s * 14, (s < 3 ? -180 : 180));
      sheet.renderOrder = 3;
      g.add(sheet);
      this.geonosisDustSheets.push(sheet);
    }

    // Rolling vertical/tilted ochre-terracotta sandstorm wall ribbons sweeping across the desert floor
    const sandWallMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: this.geonosisDustTime,
        uCam: this.geonosisDustCam,
        uLowAlt: this.geonosisDustLowAlt,
      },
      vertexShader: `
        varying vec3 vW;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uCam;
        uniform float uLowAlt;
        varying vec3 vW;
        varying vec2 vUv;
        ${SA_GLSL_NOISE}
        void main() {
          vec2 p = vec2(vUv.x * 4.8 + uTime * 0.25, vUv.y * 2.2 - uTime * 0.06);
          float billow = saFbm2(p);
          float streak = saNoise2(vec2(vUv.x * 15.0 + uTime * 0.62, vUv.y * 4.5));
          float horizFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
          float vertFade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.28, vUv.y);
          float dist = length(vW.xz - uCam.xz);
          float camFade = smoothstep(26.0, 105.0, dist) * (1.0 - smoothstep(460.0, 1550.0, dist));
          float density = smoothstep(0.20, 0.76, billow * 0.70 + streak * 0.30);
          float alpha = density * horizFade * vertFade * camFade * (0.26 + uLowAlt * 0.48);
          if (alpha < 0.01) discard;
          vec3 col = mix(vec3(0.74, 0.36, 0.17), vec3(0.92, 0.56, 0.30), billow);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const wallSpecs: [number, number, number, number, number][] = isMob
      ? [
          [-260, -180, 780, 108, 0.18],
          [120, 35, 840, 118, -0.22],
          [-80, 240, 780, 102, 0.14],
          [320, -240, 740, 106, 0.26],
        ]
      : [
          [-420, -260, 860, 122, 0.20],
          [80, -120, 920, 132, -0.18],
          [-160, 45, 880, 120, 0.15],
          [220, 175, 900, 115, -0.24],
          [-60, 310, 860, 108, 0.12],
          [380, -40, 840, 124, 0.32],
          [-480, 140, 820, 116, -0.15],
          [460, -280, 820, 118, 0.22],
          [0, -440, 980, 128, -0.08],
        ];
    for (let wi = 0; wi < wallSpecs.length; wi++) {
      const [bx, bz, wLen, wH, rotY] = wallSpecs[wi];
      const wallMesh = new THREE.Mesh(new THREE.PlaneGeometry(wLen, wH, 1, 1), sandWallMat);
      wallMesh.position.set(bx, geonosisHeightAt(bx, bz) + wH * 0.42, bz);
      wallMesh.rotation.y = rotY;
      wallMesh.rotation.x = -0.10;
      wallMesh.renderOrder = 4;
      g.add(wallMesh);
      this.geonosisDustSheets.push(wallMesh);
      this.geonosisSandWalls.push({ mesh: wallMesh, baseX: bx, baseZ: bz, speedX: 25 + (wi % 3) * 10, phase: wi * 1.3 });
    }

    const sandCount = isMob ? 220 : 560;
    const sandOff = new Float32Array(sandCount * 3);
    for (let i = 0; i < sandCount; i++) {
      sandOff[i * 3] = (rnd() - 0.5) * 116;
      sandOff[i * 3 + 1] = (rnd() - 0.5) * 56;
      sandOff[i * 3 + 2] = (rnd() - 0.5) * 116;
    }
    const sandGeo = new THREE.BufferGeometry();
    sandGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sandCount * 6), 3));
    const sandMat = new THREE.LineBasicMaterial({
      color: 0xee9f60,
      transparent: true,
      opacity: 0.40,
      depthWrite: false,
    });
    const sandLines = new THREE.LineSegments(sandGeo, sandMat);
    sandLines.frustumCulled = false;
    g.add(sandLines);
    this.geonosisSandLines = sandLines;
    this.geonosisSandGeo = sandGeo;
    this.geonosisSandOffsets = sandOff;
    this.geonosisSandMat = sandMat;

    const puffCount = isMob ? 112 : 300;
    const puffData = new Float32Array(puffCount * 5);
    const puffPos = new Float32Array(puffCount * 3);
    for (let i = 0; i < puffCount; i++) {
      const px = (rnd() - 0.5) * 1400;
      const pz = (rnd() - 0.5) * 1300;
      const gy = geonosisHeightAt(px, pz);
      const lift = 6 + rnd() * 40;
      puffData[i * 5] = px;
      puffData[i * 5 + 1] = pz;
      puffData[i * 5 + 2] = lift;
      puffData[i * 5 + 3] = rnd() * Math.PI * 2;
      puffData[i * 5 + 4] = gy;
      puffPos[i * 3] = px;
      puffPos[i * 3 + 1] = gy + lift;
      puffPos[i * 3 + 2] = pz;
    }
    const puffGeo = new THREE.BufferGeometry();
    puffGeo.setAttribute('position', new THREE.BufferAttribute(puffPos, 3));
    const puffMat = new THREE.PointsMaterial({
      map: this.getBespinCloudSpriteTexture(),
      color: 0xd97d42,
      size: 74,
      transparent: true,
      opacity: 0.40,
      depthWrite: false,
    });
    const puffs = new THREE.Points(puffGeo, puffMat);
    puffs.frustumCulled = false;
    g.add(puffs);
    this.geonosisPuffs = puffs;
    this.geonosisPuffGeo = puffGeo;
    this.geonosisPuffData = puffData;
    this.geonosisPuffMat = puffMat;

    // 6. Shadow tuning across Geonosis structures
    const castGeo = !isMob;
    g.traverse((obj) => {
      if (
        (obj as THREE.Mesh).isMesh &&
        obj !== terrainMesh &&
        obj !== outerTerrainMesh &&
        obj !== skyDome &&
        !this.geonosisDustSheets.includes(obj as THREE.Mesh)
      ) {
        const m = obj as THREE.Mesh;
        const mat = Array.isArray(m.material) ? m.material[0] : m.material;
        if (mat && !(mat as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
          m.castShadow = castGeo;
          m.receiveShadow = true;
        }
      }
    });
  }

  private updateGeonosis(dt: number): void {
    const camPos = this.game.camera.position;
    this.geonosisDustTime.value += dt;
    this.geonosisDustCam.value.copy(camPos);

    // Thicken sandstorm fog & wind opacity dynamically below y < 165 above the desert floor
    const camAlt = Math.max(0, camPos.y - geonosisHeightAt(camPos.x, camPos.z));
    const targetLow = 1 - smoothstep(14, 165, camAlt);
    this.geonosisLowAlt = lerp(this.geonosisLowAlt, targetLow, Math.min(1, dt * 4.5));
    this.geonosisDustLowAlt.value = this.geonosisLowAlt;

    const isQ = this.game.isQualityGraphics;
    const geoFar = lerp(isQ ? 2550 : 2000, isQ ? 450 : 360, this.geonosisLowAlt);
    _cA.lerpColors(this.geonosisHighFogCol, this.geonosisStormFogCol, this.geonosisLowAlt);
    this.game.setSceneFog(_cA, 2.4 / Math.max(120, geoFar));
    if (this.geonosisSandMat) {
      this.geonosisSandMat.opacity = 0.18 + this.geonosisLowAlt * 0.54;
    }
    if (this.geonosisPuffMat) {
      this.geonosisPuffMat.opacity = 0.24 + this.geonosisLowAlt * 0.44;
    }

    // Drift rolling vertical sandstorm wall ribbons across the expanded desert floor
    for (let wi = 0; wi < this.geonosisSandWalls.length; wi++) {
      const sw = this.geonosisSandWalls[wi];
      let wx = sw.mesh.position.x + sw.speedX * dt;
      if (wx > 680) wx -= 1360;
      sw.mesh.position.x = wx;
      sw.mesh.position.z = sw.baseZ + Math.sin(this.elapsed * 0.25 + sw.phase) * 38;
    }

    // 1. Blowing Geonosis sand streaks around player cockpit
    if (this.geonosisSandLines && this.geonosisSandGeo && this.geonosisSandOffsets) {
      const ship = this.game.activeShip;
      if (ship && ship.state === 'flying') {
        _v1.copy(ship.forward).multiplyScalar(ship.speed);
      } else {
        _v1.set(0, 0, 0);
      }
      const gustX = 36 + Math.sin(this.elapsed * 1.15) * 14;
      _v2.set(gustX - _v1.x, -2.4 - _v1.y, 16 - _v1.z);
      const relSpd = _v2.length();
      const streakLen = lerp(0.24, 2.05, clamp((relSpd - 14) / 210, 0, 1));
      const invRel = relSpd > 1e-3 ? streakLen / relSpd : 0;
      const sx = _v2.x * invRel;
      const sy = _v2.y * invRel;
      const sz = _v2.z * invRel;

      const off = this.geonosisSandOffsets;
      const posAttr = this.geonosisSandGeo.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const totalCount = off.length / 3;
      const count = this.game.isMobileGraphics ? Math.min(totalCount, 180) : totalCount;
      this.geonosisSandGeo.setDrawRange(0, count * 2);

      for (let i = 0; i < count; i++) {
        let rx = off[i * 3] + _v2.x * dt;
        let ry = off[i * 3 + 1] + _v2.y * dt;
        let rz = off[i * 3 + 2] + _v2.z * dt;
        if (rx > 55) rx -= 110; else if (rx < -55) rx += 110;
        if (ry > 26) ry -= 52; else if (ry < -26) ry += 52;
        if (rz > 55) rz -= 110; else if (rz < -55) rz += 110;
        off[i * 3] = rx;
        off[i * 3 + 1] = ry;
        off[i * 3 + 2] = rz;
        const wx = camPos.x + rx;
        const wy = camPos.y + ry;
        const wz = camPos.z + rz;
        const b = i * 6;
        arr[b] = wx;
        arr[b + 1] = wy;
        arr[b + 2] = wz;
        arr[b + 3] = wx - sx;
        arr[b + 4] = wy - sy;
        arr[b + 5] = wz - sz;
      }
      posAttr.needsUpdate = true;
    }

    // 2. Drifting desert dust puffs
    if (this.geonosisPuffs && this.geonosisPuffGeo && this.geonosisPuffData) {
      const pAttr = this.geonosisPuffGeo.attributes.position as THREE.BufferAttribute;
      const pArr = pAttr.array as Float32Array;
      const count = this.geonosisPuffData.length / 5;
      for (let i = 0; i < count; i++) {
        let px = this.geonosisPuffData[i * 5] + 32 * dt;
        let pz = this.geonosisPuffData[i * 5 + 1] + 12 * dt;
        if (px > 700) px -= 1400;
        if (pz > 650) pz -= 1300;
        this.geonosisPuffData[i * 5] = px;
        this.geonosisPuffData[i * 5 + 1] = pz;
        const lift = this.geonosisPuffData[i * 5 + 2];
        const phase = this.geonosisPuffData[i * 5 + 3];
        const gy = this.geonosisPuffData[i * 5 + 4];
        pArr[i * 3] = px;
        pArr[i * 3 + 1] = gy + lift + Math.sin(this.elapsed * 1.05 + phase) * 4.5;
        pArr[i * 3 + 2] = pz;
      }
      pAttr.needsUpdate = true;
    }

    // 3. Delayed chain explosions for crumbling Core Ships
    for (let i = this.geonosisChain.length - 1; i >= 0; i--) {
      const ch = this.geonosisChain[i];
      ch.t -= dt;
      if (ch.t <= 0) {
        this.game.fx.explosion(ch.pos, ch.scale);
        this.game.fx.flash(ch.pos, 0xffaa38, 22, 0.45);
        this.game.fx.burst(ch.pos, 0xff7422, 48, 30, { life: 1.1, gravity: 4, drag: 1.3 });
        this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(2.0, ch.pos) : this.game.audio.explosion(ch.pos);
        this.geonosisChain.splice(i, 1);
      }
    }

    // 4. Animate 5 Republic AT-TE Walkers marching North & firing cyan mass-driver cannons at Core Ships
    for (let i = 0; i < this.geonosisAttes.length; i++) {
      const w = this.geonosisAttes[i];
      if (w.alive) {
        const marching = w.pos.z > w.haltZ;
        if (marching) {
          w.pos.z -= w.speed * dt;
          w.walkPhase += dt * 2.4;
        }
        w.pos.y = geonosisHeightAt(w.pos.x, w.pos.z);
        w.group.position.copy(w.pos);
        w.colliderPos.set(w.pos.x, w.pos.y + 8, w.pos.z);
        w.objRef.pos.set(w.pos.x, w.pos.y + 10, w.pos.z);

        // Track nearest CIS target or Core Ship for AT-TE dorsal mass-driver cannon aim
        let wantTurYaw = Math.sin(this.elapsed * 0.4 + i) * 0.28;
        let wantTurPitch = 0.06;
        const aimCis = this.geonosisCisUnits.find((c) => c.alive);
        const aimCore = this.geonosisCoreShips.find((cs) => cs.reactor.alive);
        if (aimCis || aimCore) {
          const tx = aimCis ? aimCis.pos.x : aimCore!.baseX;
          const ty = aimCis ? aimCis.pos.y + 6 : aimCore!.restY + 25;
          const tz = aimCis ? aimCis.pos.z : aimCore!.baseZ;
          const dx = tx - w.pos.x;
          const dz = tz - w.pos.z;
          // AT-TE faces -Z (rotation.y = Math.PI)
          let relY = Math.atan2(dx, dz) - Math.PI;
          while (relY > Math.PI) relY -= Math.PI * 2;
          while (relY < -Math.PI) relY += Math.PI * 2;
          wantTurYaw = clamp(relY, -1.15, 1.15);
          wantTurPitch = clamp(-Math.atan2(ty - (w.pos.y + 11), Math.max(15, Math.hypot(dx, dz))), -0.22, 0.35);
        }
        w.turretYaw = lerp(w.turretYaw, wantTurYaw, Math.min(1, dt * 3.2));
        w.turretPitch = lerp(w.turretPitch, wantTurPitch, Math.min(1, dt * 3.2));

        if (w.rig) {
          let stepDt = dt;
          if (this.game.isMobileGraphics) {
            w.mixerAcc += dt;
            if (w.mixerAcc >= 1 / 30) {
              stepDt = w.mixerAcc;
              w.mixerAcc = 0;
            } else {
              stepDt = 0;
            }
          }
          w.rig.update({
            dt: stepDt,
            speed: marching ? w.speed : 0,
            turretYaw: w.turretYaw,
            turretPitch: w.turretPitch,
            collapse: 0,
          });
        } else if (w.mixer) {
          if (marching) {
            if (this.game.isMobileGraphics) {
              w.mixerAcc += dt;
              if (w.mixerAcc >= 1 / 30) {
                w.mixer.update(w.mixerAcc);
                w.mixerAcc = 0;
              }
            } else {
              w.mixer.update(dt);
            }
          }
        } else if (w.fallback && marching) {
          w.bodyPivot.position.y = Math.abs(Math.sin(w.walkPhase * 2)) * 0.45;
          for (let l = 0; l < w.fallbackLegs.length; l++) {
            w.fallbackLegs[l].rotation.x = Math.sin(w.walkPhase + (l % 2) * Math.PI) * 0.25;
          }
        }

        if (w.flashT > 0) {
          w.flashT = Math.max(0, w.flashT - dt);
          w.flash.visible = w.flashT > 0;
          const fs = 6.5 + (w.flashT / 0.16) * 6.0;
          w.flash.scale.set(fs, fs, 1);
        }

        w.fireCD -= dt;
        if (w.fireCD <= 0) {
          w.fireCD = 1.75 + this.rnd() * 1.25;
          const liveCis = this.geonosisCisUnits.filter((u) => u.alive);
          const liftingCore = this.geonosisCoreShips.find((cs) => cs.reactor.alive && cs.lifting);
          const fallbackCore = this.geonosisCoreShips.find((cs) => cs.reactor.alive) ?? this.geonosisCoreShips[0];
          const targetCore = liftingCore ?? fallbackCore;
          // Concentrate AT-TE mass-driver fire heavily onto any lifting Core Ship (Episode II: "Concentrate all your fire on the nearest starship!")
          const pickCis = liveCis.length > 0 && this.rnd() < (liftingCore ? 0.34 : 0.56);
          const targetCis = pickCis ? liveCis[Math.floor(this.rnd() * liveCis.length)] : null;
          if (targetCis || targetCore) {
            w.group.updateMatrixWorld(true);
            _v1.copy(ATTE_MUZZLE_RAW).multiplyScalar(ATTE_SCALE);
            w.bodyPivot.localToWorld(_v1);
            if (targetCis) {
              _v3.copy(targetCis.objRef.pos).add(
                _v4.set((this.rnd() - 0.5) * 10, (this.rnd() - 0.5) * 6, (this.rnd() - 0.5) * 10),
              );
            } else if (targetCore) {
              _v3.copy(targetCore.group.position).add(
                _v4.set((this.rnd() - 0.5) * 26, (this.rnd() - 0.5) * 20, (this.rnd() - 0.5) * 26),
              );
            }
            _v2.copy(_v3).sub(_v1);
            const dist = _v2.length();
            const spd = 430;
            _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
            this.spawnVisualBolt(_v1, _v2, 'alliance', true, 0, 0x46e0ff, dist / spd, 28, 3.6);
            w.flashT = 0.16;
            this.game.fx.flash(_v1, 0x46e0ff, 6.5, 0.16);
            this.game.fx.burst(_v3, 0x56ecff, 12, 16, { life: 0.42, gravity: 4, drag: 1.7 });
            if (targetCis && targetCis.objRef.alive && targetCis.objRef.hp > targetCis.objRef.maxHp * 0.30) {
              targetCis.objRef.hp = Math.max(targetCis.objRef.maxHp * 0.30, targetCis.objRef.hp - 4);
            } else if (targetCore && targetCore.reactor.alive && targetCore.reactor.hp > targetCore.reactor.maxHp * 0.25) {
              targetCore.reactor.hp = Math.max(targetCore.reactor.maxHp * 0.25, targetCore.reactor.hp - 3);
            }
          }
        }
      } else if (w.deathT > 0 && w.deathT < 1) {
        w.deathT = Math.min(1, w.deathT + dt * 0.72);
        if (w.rig) {
          w.rig.update({
            dt,
            speed: 0,
            turretYaw: w.turretYaw,
            turretPitch: w.turretPitch,
            collapse: w.deathT,
            collapseDir: i % 2 === 0 ? 1 : -1,
          });
        } else {
          w.bodyPivot.rotation.z = w.deathT * 0.36 * (i % 2 === 0 ? 1 : -1);
          w.bodyPivot.rotation.x = w.deathT * 0.22;
          w.bodyPivot.position.y = -w.deathT * 3.8;
        }
        w.smokeAcc += dt;
        if (w.smokeAcc >= 0.12) {
          w.smokeAcc = 0;
          _v5.copy(w.pos).add(_v6.set(0, 7, 0));
          this.game.fx.smoke(_v5, null, 2, { color: 0x1e1916, life: 2.2, startSize: 4.5, endSize: 16, opacity: 0.72, spread: 5 });
        }
      }
    }

    // 4B. Update CIS Ground Army (AATs, Homing/Dwarf Spider Laser Beams, Rolling Hailfire Rocket Salvos & Vulture Walkers)
    const liveAttes = this.geonosisAttes.filter((a) => a.alive);
    const spawnGeonosisRocket = (origin: THREE.Vector3, target: THREE.Vector3) => {
      for (let r = 0; r < this.geonosisRockets.length; r++) {
        const rk = this.geonosisRockets[r];
        if (rk.active) continue;
        rk.active = true;
        rk.pos.copy(origin);
        const flightT = clamp(origin.distanceTo(target) / 175, 1.1, 2.9);
        const grav = 38;
        rk.vel.set(
          (target.x - origin.x) / flightT,
          (target.y - origin.y + 0.5 * grav * flightT * flightT) / flightT,
          (target.z - origin.z) / flightT,
        );
        rk.life = flightT + 0.15;
        rk.maxLife = rk.life;
        rk.smokeAcc = 0;
        return;
      }
    };

    for (let i = 0; i < this.geonosisCisUnits.length; i++) {
      const u = this.geonosisCisUnits[i];
      if (u.alive) {
        const advancing = u.pos.z < u.haltZ;
        if (advancing) {
          u.pos.z += u.speed * dt;
        }
        u.phase += dt * (u.kind === 'aat' ? 2.2 : 3.2);
        u.pos.y = geonosisHeightAt(u.pos.x, u.pos.z);
        u.group.position.copy(u.pos);
        u.colliderPos.set(u.pos.x, u.pos.y + 5.5, u.pos.z);
        u.objRef.pos.set(u.pos.x, u.pos.y + 6.5, u.pos.z);

        // Smoothly aim articulated CIS turret / dish / missile rack toward Republic AT-TE line (or skyward AA when sweeping!)
        let wantAimYaw = Math.sin(u.phase * 0.32 + i) * 0.42;
        let wantAimPitch = -0.06;
        if (u.beamTimer > 0 && (u.kind === 'homing_spider' || u.kind === 'dwarf_spider')) {
          const tFrac = 1 - clamp(u.beamTimer / Math.max(0.2, u.beamDur), 0, 1);
          _v4.lerpVectors(u.beamTargetStart, u.beamTargetEnd, tFrac);
          const dx = _v4.x - u.pos.x;
          const dy = _v4.y - (u.pos.y + u.muzzleLocal.y);
          const dz = _v4.z - u.pos.z;
          wantAimYaw = clamp(Math.atan2(dx, Math.max(10, dz)), -1.2, 1.2);
          wantAimPitch = clamp(-Math.atan2(dy, Math.max(12, Math.hypot(dx, dz))), -0.68, 0.25);
        } else if (liveAttes.length > 0) {
          const tgt = liveAttes[i % liveAttes.length];
          const dx = tgt.pos.x - u.pos.x;
          const dy = tgt.pos.y + 8 - (u.pos.y + 7);
          const dz = tgt.pos.z - u.pos.z;
          wantAimYaw = clamp(Math.atan2(dx, Math.max(10, dz)), -1.1, 1.1);
          wantAimPitch = clamp(-Math.atan2(dy, Math.max(12, Math.hypot(dx, dz))), -0.32, 0.22);
        }
        u.aimYaw = lerp(u.aimYaw, wantAimYaw, Math.min(1, dt * 3.5));
        u.aimPitch = lerp(u.aimPitch, wantAimPitch, Math.min(1, dt * 3.5));

        if (u.aatRig) {
          u.aatRig.update({
            hoverPhase: u.phase,
            turretYaw: u.aimYaw,
            barrelPitch: u.aimPitch,
            collapse: 0,
          });
        } else if (u.hailfireRig) {
          u.hailfireRig.update({
            dt,
            speed: advancing ? u.speed / 1.55 : 0,
            rackPitch: u.salvoLeft > 0 ? -0.46 : u.aimPitch - 0.22,
            phase: u.phase,
            collapse: 0,
          });
        } else if (u.spiderRig) {
          u.spiderRig.update({
            walkPhase: u.phase,
            strideAmp: advancing ? 1.0 : 0.14,
            turretYaw: u.aimYaw,
            turretPitch: u.aimPitch,
            collapse: 0,
          });
        } else if (u.kind === 'aat') {
          u.bodyPivot.position.y = 0.55 + Math.sin(u.phase) * 0.42;
          u.bodyPivot.rotation.z = Math.sin(u.phase * 0.7) * 0.04;
        } else if (u.kind === 'hailfire' && advancing) {
          u.bodyPivot.position.y = Math.abs(Math.sin(u.phase * 2.1)) * 0.24;
          u.bodyPivot.rotation.z = Math.sin(u.phase * 1.1) * 0.035;
        } else if (advancing) {
          u.bodyPivot.position.y = Math.abs(Math.sin(u.phase * 1.5)) * 0.45;
          for (let li = 0; li < u.legs.length; li++) {
            u.legs[li].rotation.x = Math.sin(u.phase + (li % 2) * Math.PI) * 0.24;
          }
        }

        if (u.flashT > 0) {
          u.flashT = Math.max(0, u.flashT - dt);
          u.flash.visible = u.flashT > 0;
          const fs = 5.5 + (u.flashT / 0.16) * 5.2;
          u.flash.scale.set(fs, fs, 1);
        }

        // Update active continuous crimson Spider Droid laser beam (ground sweep & skyward AA)
        if (u.beamGroup) {
          if (u.beamTimer > 0) {
            u.beamTimer = Math.max(0, u.beamTimer - dt);
            u.group.updateMatrixWorld(true);
            _v1.copy(u.muzzleLocal);
            u.bodyPivot.localToWorld(_v1);
            const tFrac = 1 - clamp(u.beamTimer / Math.max(0.2, u.beamDur), 0, 1);
            _v3.lerpVectors(u.beamTargetStart, u.beamTargetEnd, tFrac);
            if (u.beamMode === 'ground') {
              _v3.y = geonosisHeightAt(_v3.x, _v3.z) + 3.5;
            }
            const bLen = Math.max(8, _v1.distanceTo(_v3));
            const pulse = (u.kind === 'homing_spider' ? 1.45 : 0.78) * (0.88 + Math.sin(this.elapsed * 42 + i) * 0.14);
            u.beamGroup.visible = u.beamTimer > 0;
            u.beamGroup.position.copy(_v1);
            u.beamGroup.lookAt(_v3);
            u.beamGroup.scale.set(pulse, pulse, bLen);
            u.flashT = Math.max(u.flashT, 0.08);
            u.flash.visible = true;
            u.beamSparkAcc += dt;
            if (u.beamSparkAcc >= 0.12) {
              u.beamSparkAcc = 0;
              if (u.beamMode === 'ground') {
                this.game.fx.burst(_v3, 0xff3b22, 6, 12, { life: 0.34, gravity: 5, drag: 1.5 });
              }
            }
          } else {
            u.beamGroup.visible = false;
          }
        }

        // Process rapid staggered Hailfire Droid arcing rocket salvos
        if (u.kind === 'hailfire' && u.salvoLeft > 0) {
          u.salvoCD -= dt;
          if (u.salvoCD <= 0) {
            u.salvoCD = 0.15;
            u.salvoLeft--;
            u.group.updateMatrixWorld(true);
            _v1.copy(u.muzzleLocal);
            _v1.x += (u.salvoLeft % 2 === 0 ? -2.6 : 2.6);
            u.bodyPivot.localToWorld(_v1);
            const tgtAtte = liveAttes.length > 0 ? liveAttes[Math.floor(this.rnd() * liveAttes.length)] : null;
            if (tgtAtte) {
              _v3.set(
                tgtAtte.pos.x + (this.rnd() - 0.5) * 48,
                geonosisHeightAt(tgtAtte.pos.x, tgtAtte.pos.z) + 5,
                tgtAtte.pos.z + (this.rnd() - 0.5) * 48,
              );
            } else {
              const rx = u.pos.x + (this.rnd() - 0.5) * 140;
              const rz = u.pos.z + 280 + (this.rnd() - 0.5) * 90;
              _v3.set(rx, geonosisHeightAt(rx, rz) + 4, rz);
            }
            spawnGeonosisRocket(_v1, _v3);
            u.flashT = 0.14;
            this.game.fx.flash(_v1, 0xff9a2e, 5.5, 0.14);
            this.game.fx.smoke(_v1, _v6.set(0, 4, -2), 1, { color: 0xdec8b0, life: 0.85, startSize: 2.0, endSize: 6.2, opacity: 0.52, spread: 1.8 });
          }
        }

        u.fireCD -= dt;
        if (u.fireCD <= 0) {
          if (u.kind === 'homing_spider' || u.kind === 'dwarf_spider') {
            // Alternate sustained continuous red laser sweeps between horizontal ground anti-armor & skyward AA!
            u.beamMode = u.beamMode === 'ground' ? 'aa' : 'ground';
            u.beamDur = u.kind === 'homing_spider' ? 1.75 + this.rnd() * 0.65 : 1.25 + this.rnd() * 0.55;
            u.beamTimer = u.beamDur;
            u.fireCD = u.beamDur + (u.kind === 'homing_spider' ? 1.1 + this.rnd() * 0.85 : 0.95 + this.rnd() * 0.75);
            if (u.beamMode === 'ground') {
              const tgtAtte = liveAttes.length > 0 ? liveAttes[Math.floor(this.rnd() * liveAttes.length)] : null;
              const bx = tgtAtte ? tgtAtte.pos.x : u.pos.x + (this.rnd() - 0.5) * 140;
              const bz = tgtAtte ? tgtAtte.pos.z : u.pos.z + 240 + this.rnd() * 90;
              const sweep = (this.rnd() < 0.5 ? -1 : 1) * (36 + this.rnd() * 34);
              u.beamTargetStart.set(bx - sweep, geonosisHeightAt(bx - sweep, bz) + 4, bz);
              u.beamTargetEnd.set(bx + sweep, geonosisHeightAt(bx + sweep, bz) + 4, bz + (this.rnd() - 0.5) * 30);
              if (tgtAtte && tgtAtte.objRef.alive && tgtAtte.objRef.hp > tgtAtte.objRef.maxHp * 0.30) {
                tgtAtte.objRef.hp = Math.max(tgtAtte.objRef.maxHp * 0.30, tgtAtte.objRef.hp - 3);
              }
            } else {
              // Skyward anti-aircraft laser rake sweeping through Republic gunship / fighter airspace
              const allyAir = this.fighters.find((f) => f.alive && f.slotActive && f.faction === 'alliance');
              const ax = allyAir ? allyAir.pos.x : u.pos.x + (this.rnd() - 0.5) * 260;
              const ay = allyAir ? clamp(allyAir.pos.y, 85, 290) : 130 + this.rnd() * 140;
              const az = allyAir ? allyAir.pos.z : u.pos.z + 180 + (this.rnd() - 0.5) * 180;
              const rakeX = (this.rnd() < 0.5 ? -1 : 1) * (95 + this.rnd() * 80);
              u.beamTargetStart.set(ax - rakeX, ay - 22, az - 45);
              u.beamTargetEnd.set(ax + rakeX, ay + 48, az + 55);
            }
          } else if (u.kind === 'hailfire') {
            // Queue a rapid 5-rocket arcing salvo
            u.salvoLeft = this.game.isMobileGraphics ? 3 : 5;
            u.salvoCD = 0;
            u.fireCD = 2.6 + this.rnd() * 1.1;
          } else {
            u.fireCD = 1.5 + this.rnd() * 1.2;
            const tgtAtte = liveAttes.length > 0 ? liveAttes[Math.floor(this.rnd() * liveAttes.length)] : null;
            u.group.updateMatrixWorld(true);
            _v1.copy(u.muzzleLocal);
            u.bodyPivot.localToWorld(_v1);
            if (tgtAtte) {
              _v3.copy(tgtAtte.objRef.pos).add(
                _v4.set((this.rnd() - 0.5) * 16, (this.rnd() - 0.5) * 8, (this.rnd() - 0.5) * 16),
              );
            } else {
              _v3.set(u.pos.x + (this.rnd() - 0.5) * 90, u.pos.y + 18, u.pos.z + 260);
            }
            _v2.copy(_v3).sub(_v1);
            const dist = _v2.length();
            const spd = u.kind === 'aat' ? 350 : 410;
            _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
            const boltCol = u.kind === 'aat' ? 0xff5a2a : 0xff3028;
            this.spawnVisualBolt(_v1, _v2, 'empire', true, 0, boltCol, dist / spd, u.kind === 'aat' ? 22 : 14, u.kind === 'aat' ? 3.2 : 2.1);
            this.game.fx.flash(_v1, boltCol, 5.5, 0.15);
            u.flashT = 0.16;
            this.game.fx.burst(_v3, 0xff3828, 10, 14, { life: 0.4, gravity: 5, drag: 1.6 });
            if (tgtAtte && tgtAtte.objRef.alive && tgtAtte.objRef.hp > tgtAtte.objRef.maxHp * 0.30) {
              tgtAtte.objRef.hp = Math.max(tgtAtte.objRef.maxHp * 0.30, tgtAtte.objRef.hp - 3);
            }
          }
        }
      } else if (u.deathT > 0 && u.deathT < 1) {
        if (u.beamGroup) u.beamGroup.visible = false;
        u.deathT = Math.min(1, u.deathT + dt * 0.78);
        const colDir = i % 2 === 0 ? 1 : -1;
        if (u.aatRig) {
          u.aatRig.update({ hoverPhase: u.phase, turretYaw: u.aimYaw, barrelPitch: u.aimPitch, collapse: u.deathT, collapseDir: colDir });
        } else if (u.hailfireRig) {
          u.hailfireRig.update({ dt, speed: 0, rackPitch: u.aimPitch, phase: u.phase, collapse: u.deathT, collapseDir: colDir });
        } else if (u.spiderRig) {
          u.spiderRig.update({ walkPhase: u.phase, strideAmp: 0, turretYaw: u.aimYaw, turretPitch: u.aimPitch, collapse: u.deathT, collapseDir: colDir });
        } else {
          u.bodyPivot.rotation.z = u.deathT * 0.44 * colDir;
          u.bodyPivot.rotation.x = u.deathT * 0.25;
          u.bodyPivot.position.y = -u.deathT * 2.6;
        }
        u.smokeAcc += dt;
        if (u.smokeAcc >= 0.14) {
          u.smokeAcc = 0;
          _v5.copy(u.pos).add(_v6.set(0, 5, 0));
          this.game.fx.smoke(_v5, null, 1, { color: 0x1c1714, life: 2.0, startSize: 3.5, endSize: 13, opacity: 0.70, spread: 4 });
        }
      }
    }

    // 4B-2. Advance Pooled Arcing Hailfire Rockets (parabolic gravity + smoke trails + desert explosions, ZERO score/ticket impact)
    if (this.geonosisRocketInst) {
      let activeRockets = 0;
      const rocketGrav = 38;
      for (let r = 0; r < this.geonosisRockets.length; r++) {
        const rk = this.geonosisRockets[r];
        if (!rk.active) continue;
        rk.life -= dt;
        rk.vel.y -= rocketGrav * dt;
        rk.pos.addScaledVector(rk.vel, dt);
        const groundH = geonosisHeightAt(rk.pos.x, rk.pos.z);
        if (rk.life <= 0 || rk.pos.y <= groundH + 1.5) {
          rk.active = false;
          _v5.set(rk.pos.x, Math.max(rk.pos.y, groundH + 1.5), rk.pos.z);
          this.game.fx.burst(_v5, 0xff822c, 12, 18, { life: 0.55, gravity: 7, drag: 1.5 });
          this.game.fx.smoke(_v5, _v6.set(0, 7, 0), 2, { color: 0xc87440, life: 1.4, startSize: 3.2, endSize: 12, opacity: 0.56, spread: 3.5 });
          continue;
        }
        rk.smokeAcc += dt;
        if (rk.smokeAcc >= (this.game.isMobileGraphics ? 0.12 : 0.065)) {
          rk.smokeAcc = 0;
          this.game.fx.smoke(rk.pos, null, 1, { color: 0xdccbb8, life: 0.95, startSize: 1.6, endSize: 5.5, opacity: 0.44, spread: 1.1 });
        }
        const spd = rk.vel.length();
        if (spd > 1e-3) {
          _q1.setFromUnitVectors(_fwdAxis, _v6.copy(rk.vel).divideScalar(spd));
        } else {
          _q1.identity();
        }
        _v5.set(1, 1, 1);
        _m4.compose(rk.pos, _q1, _v5);
        this.geonosisRocketInst.setMatrixAt(activeRockets++, _m4);
      }
      this.geonosisRocketInst.count = activeRockets;
      if (activeRockets > 0) this.geonosisRocketInst.instanceMatrix.needsUpdate = true;
    }

    // 4C. Update Instanced CIS B1/B2 Battle Droids + Phase-I Clone Troopers & Ambient Ground Firefights (ZERO score / ZERO ticket impact!)
    this.geonosisInfantryUpdateAcc += dt;
    const infStep = this.game.isMobileGraphics ? 0.10 : 0.04;
    if (
      this.geonosisInfantryUpdateAcc >= infStep &&
      this.geonosisB1BodyInst &&
      this.geonosisB1HeadInst &&
      this.geonosisB2BodyInst
    ) {
      const idt = this.geonosisInfantryUpdateAcc;
      this.geonosisInfantryUpdateAcc = 0;
      let b1Idx = 0;
      let b2Idx = 0;

      for (let i = 0; i < this.geonosisInfantry.length; i++) {
        const s = this.geonosisInfantry[i];
        if (s.z < 115) {
          s.z += s.speed * idt;
        } else {
          s.z = s.homeZ - 45;
        }
        s.phase += idt * 5.2;
        const gy = geonosisHeightAt(s.x, s.z);
        const bob = Math.abs(Math.sin(s.phase)) * 0.28;
        _q1.setFromAxisAngle(_upAxis, s.yaw + Math.sin(s.phase * 0.5) * 0.08);
        _v4.setScalar(s.scale);
        if (!s.isB2) {
          _v3.set(s.x, gy + 1.3 * s.scale + bob, s.z);
          _m4.compose(_v3, _q1, _v4);
          this.geonosisB1BodyInst.setMatrixAt(b1Idx, _m4);
          _v3.set(s.x, gy + 2.95 * s.scale + bob, s.z + 0.14);
          _m4.compose(_v3, _q1, _v4);
          this.geonosisB1HeadInst.setMatrixAt(b1Idx, _m4);
          b1Idx++;
        } else {
          _v3.set(s.x, gy + 1.55 * s.scale + bob * 0.7, s.z);
          _m4.compose(_v3, _q1, _v4);
          this.geonosisB2BodyInst.setMatrixAt(b2Idx, _m4);
          b2Idx++;
        }
      }
      this.geonosisB1BodyInst.instanceMatrix.needsUpdate = true;
      this.geonosisB1HeadInst.instanceMatrix.needsUpdate = true;
      this.geonosisB2BodyInst.instanceMatrix.needsUpdate = true;

      if (this.geonosisCloneBodyInst && this.geonosisCloneTrimInst && this.geonosisCloneHelmetInst) {
        for (let i = 0; i < this.geonosisClones.length; i++) {
          const cl = this.geonosisClones[i];
          if (cl.z > -40) {
            cl.z -= cl.speed * idt;
          } else {
            cl.z = cl.homeZ + 35;
          }
          cl.phase += idt * 5.5;
          const gy = geonosisHeightAt(cl.x, cl.z);
          const bob = Math.abs(Math.sin(cl.phase)) * 0.26;
          _q1.setFromAxisAngle(_upAxis, cl.yaw + Math.sin(cl.phase * 0.5) * 0.08);
          _v4.setScalar(cl.scale);
          _v3.set(cl.x, gy + 1.28 * cl.scale + bob, cl.z);
          _m4.compose(_v3, _q1, _v4);
          this.geonosisCloneBodyInst.setMatrixAt(i, _m4);
          _v3.set(cl.x, gy + 1.88 * cl.scale + bob, cl.z);
          _m4.compose(_v3, _q1, _v4);
          this.geonosisCloneTrimInst.setMatrixAt(i, _m4);
          _v3.set(cl.x, gy + 2.92 * cl.scale + bob, cl.z);
          _m4.compose(_v3, _q1, _v4);
          this.geonosisCloneHelmetInst.setMatrixAt(i, _m4);
        }
        this.geonosisCloneBodyInst.instanceMatrix.needsUpdate = true;
        this.geonosisCloneTrimInst.instanceMatrix.needsUpdate = true;
        this.geonosisCloneHelmetInst.instanceMatrix.needsUpdate = true;
      }
    }

    // Dense alternating ambient blue Clone vs red Droid blaster firefights (damage = 0 visual bolts ONLY: ZERO score / ZERO ticket impact!)
    this.geonosisInfantryFireCD -= dt;
    if (this.geonosisInfantryFireCD <= 0 && this.geonosisInfantry.length > 0 && this.geonosisClones.length > 0) {
      this.geonosisInfantryFireCD = this.game.isMobileGraphics ? 0.11 : 0.055;
      const bursts = this.game.isMobileGraphics ? 1 : 2;
      for (let b = 0; b < bursts; b++) {
        const droid = this.geonosisInfantry[Math.floor(this.rnd() * this.geonosisInfantry.length)];
        const clone = this.geonosisClones[Math.floor(this.rnd() * this.geonosisClones.length)];
        const dy = geonosisHeightAt(droid.x, droid.z) + 2.4;
        const cy = geonosisHeightAt(clone.x, clone.z) + 2.4;
        if (this.rnd() < 0.5) {
          // CIS Droid red blaster fire toward Phase-I Clone Trooper line (visual-only, dmg = 0)
          _v1.set(droid.x, dy, droid.z);
          _v2.set(clone.x + (this.rnd() - 0.5) * 28 - droid.x, cy + (this.rnd() - 0.5) * 4 - dy, clone.z + (this.rnd() - 0.5) * 22 - droid.z);
          const d = _v2.length();
          const spd = 305;
          _v2.divideScalar(Math.max(1, d)).multiplyScalar(spd);
          this.spawnVisualBolt(_v1, _v2, 'empire', false, 0, 0xff3628, Math.min(1.5, d / spd), 11, 1.45);
        } else {
          // Republic Phase-I Clone Trooper blue DC-15 blaster fire into CIS Droid ranks (visual-only, dmg = 0)
          _v1.set(clone.x, cy, clone.z);
          _v2.set(droid.x + (this.rnd() - 0.5) * 28 - clone.x, dy + (this.rnd() - 0.5) * 4 - cy, droid.z + (this.rnd() - 0.5) * 22 - clone.z);
          const d = _v2.length();
          const spd = 320;
          _v2.divideScalar(Math.max(1, d)).multiplyScalar(spd);
          this.spawnVisualBolt(_v1, _v2, 'alliance', false, 0, 0x3ec8ff, Math.min(1.5, d / spd), 11, 1.45);
        }
      }
    }

    // 5. Update 4 Spherical CIS Core Ships (sequential ~60s liftoff -> dust ring + repulsor -> slow ~9s flaming crash!)
    for (let i = 0; i < this.geonosisCoreShips.length; i++) {
      const cs = this.geonosisCoreShips[i];
      if (cs.reactor.alive) {
        if (!cs.liftStarted && this.elapsed >= cs.liftoffDelay) {
          cs.lifting = true;
          cs.liftStarted = true;
        }
        if (cs.lifting) {
          cs.liftPhase += dt * 1.4;
          cs.liftProgress = Math.min(1, cs.liftProgress + dt / 60);
          const ease = cs.liftProgress * cs.liftProgress * (3 - 2 * cs.liftProgress);
          const hoverY = cs.restY + ease * 140 + Math.sin(cs.liftPhase * 0.7) * 2.2;
          cs.group.position.set(cs.baseX, hoverY, cs.baseZ);
          cs.colliderPos.set(cs.baseX, hoverY, cs.baseZ);
          cs.reactor.pos.set(cs.baseX, hoverY - cs.R * 0.42, cs.baseZ);

          // Ignite glowing cyan ventral repulsor & animate roaring ochre dust ring on the desert pad beneath
          if (cs.repulsorMat) {
            const pulse = 0.85 + Math.sin(this.elapsed * 9 + i) * 0.15;
            cs.repulsorMat.color.setRGB(0.45 * pulse, 0.92 * pulse, 1.0);
          }
          const ringCycle = (this.elapsed * 0.55 + i * 0.37) % 1;
          const ringRadius = cs.R * (0.55 + ringCycle * 1.65);
          cs.dustRingMesh.visible = true;
          cs.dustRingMesh.scale.set(ringRadius, 1, ringRadius);
          cs.dustRingMat.opacity = (1 - ringCycle) * 0.52 * (1 - cs.liftProgress * 0.45);

          cs.dustAcc += dt;
          if (cs.dustAcc >= 0.085) {
            cs.dustAcc = 0;
            const a = this.rnd() * Math.PI * 2;
            const rad = cs.R * (0.45 + this.rnd() * 0.75);
            _v5.set(cs.baseX + Math.cos(a) * rad, cs.groundY + 2.8, cs.baseZ + Math.sin(a) * rad);
            this.game.fx.burst(_v5, 0xd87a42, 6, 24, { life: 1.05, gravity: 2.5, up: 6, drag: 1.35 });
          }
        } else {
          cs.dustRingMesh.visible = false;
        }

        // Point-defense turrets target nearby Republic ships
        for (let t = 0; t < cs.turrets.length; t++) {
          const tur = cs.turrets[t];
          if (!tur.obj.alive) continue;
          tur.mesh.getWorldPosition(tur.obj.pos);
          tur.fireCD -= dt;
          if (tur.fireCD <= 0) {
            tur.fireCD = 0.85 + this.rnd() * 0.75;
            const targetFighter = this.fighters.find((f) => f.alive && f.slotActive && f.faction === 'alliance');
            const targetPos = targetFighter ? targetFighter.pos : _v4.set(0, 140, 0);
            _v1.copy(tur.obj.pos);
            _v2.copy(targetPos).sub(_v1);
            const dist = _v2.length();
            if (dist < 1550) {
              const spd = 440;
              _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
              this.spawnVisualBolt(_v1, _v2, 'empire', true, 5, 0xff3c30, Math.min(2.6, dist / spd), 22, 3.0);
            }
          }
        }
      } else {
        cs.dustRingMesh.visible = false;
        if (cs.wreckT < 1) {
          cs.wreckT = Math.min(1, cs.wreckT + dt / Math.max(6, cs.crashDuration));
          const fallEase = cs.wreckT * cs.wreckT;
          const curY = lerp(cs.crashStartY, cs.groundY + cs.R * 0.34, fallEase);
          cs.group.position.set(cs.baseX, curY, cs.baseZ);
          const tiltSign = i % 2 === 0 ? 1 : -1;
          cs.hull.rotation.x = cs.wreckT * 0.45;
          cs.hull.rotation.z = cs.wreckT * -0.42 * tiltSign;
          cs.colliderPos.set(cs.baseX, curY, cs.baseZ);

          // Colossal desert impact fireball + expanding ochre dust shockwave cloud upon touching down!
          if (cs.wreckT >= 1 && !cs.impactTriggered) {
            cs.impactTriggered = true;
            _v5.set(cs.baseX, cs.groundY + cs.R * 0.45, cs.baseZ);
            this.game.fx.explosion(_v5, 5.2);
            this.game.fx.flash(_v5, 0xffaa38, 46, 0.9);
            this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(2.8, _v5) : this.game.audio.explosion(_v5);
            const ringCount = this.game.isMobileGraphics ? 10 : 18;
            for (let k = 0; k < ringCount; k++) {
              const a = (k / ringCount) * Math.PI * 2;
              _v5.set(cs.baseX + Math.cos(a) * cs.R * 1.12, cs.groundY + 5, cs.baseZ + Math.sin(a) * cs.R * 1.12);
              this.game.fx.burst(_v5, 0xd97d42, 8, 34, { life: 1.6, gravity: 3.5, up: 12, drag: 1.25 });
              this.game.fx.smoke(_v5, _v6.set(Math.cos(a) * 18, 12, Math.sin(a) * 18), 2, {
                color: 0xc26e3a,
                life: 3.4,
                startSize: 12,
                endSize: 44,
                opacity: 0.74,
                spread: 10,
              });
            }
          }
        }
        cs.smokeAcc += dt;
        if (cs.smokeAcc >= 0.085) {
          cs.smokeAcc = 0;
          _v5.set(
            cs.baseX + (this.rnd() - 0.5) * cs.R * 0.95,
            cs.group.position.y + (this.rnd() - 0.25) * cs.R * 0.45,
            cs.baseZ + (this.rnd() - 0.5) * cs.R * 0.95,
          );
          this.game.fx.smoke(_v5, _v6.set(10, 26, 5), 2, {
            color: 0x161210,
            life: 3.8,
            startSize: 10.5,
            endSize: 42,
            opacity: 0.86,
            spread: 9,
          });
        }
      }
    }
  }

  // ==========================================================================
  // MAP 8: ORBITAL RING-DOCK: LUCREHULK (Space Elevator Tiers & 3 Docked Lucrehulks)
  // ==========================================================================

  private buildLucrehulkDockMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-lucrehulk-dock';
    this.mapGroups.lucrehulk_dock = g;
    this.group.add(g);

    const rnd = mulberry32(20260418);
    const isMob = this.game.input.isMobile;
    this.lucrehulkDockBeaconMats = [];
    this.lucrehulkDockLucrehulkPos = [];
    this.lucrehulkDockOverwatchPos = [];
    this.lucrehulkDockTiers = [];

    // 1. Camera-Following Deep-Space Skybox + Colossal Sunlit Blue-Ochre Curved Planet Horizon Beneath
    const skybox = new THREE.Group();
    skybox.name = 'lucrehulk-dock-skybox';
    this.lucrehulkDockSkyboxGroup = skybox;

    const sunDir = new THREE.Vector3(3600, 2400, -3200).normalize();
    const nebulaDome = new THREE.Mesh(
      new THREE.SphereGeometry(12800, 36, 22),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { uMobileLite: this.coruscantMobileLiteUniform },
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uMobileLite;
          varying vec3 vDir;
          ${SA_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float gal = exp(-abs(d.y * 1.7 + d.x * 0.42 + d.z * 0.30) * 3.4);
            vec3 col = vec3(0.0004, 0.0008, 0.0018);
            if (uMobileLite > 0.5) {
              col += vec3(0.005, 0.011, 0.022) * gal * 0.6;
              gl_FragColor = vec4(col, 1.0);
              return;
            }
            float dust = saFbm2(d.xz / (abs(d.y) + 0.35) * 1.6);
            col += vec3(0.009, 0.020, 0.044) * gal * smoothstep(0.24, 0.84, dust);
            col += vec3(0.016, 0.012, 0.006) * gal * smoothstep(0.55, 0.90, dust) * 0.4;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    nebulaDome.renderOrder = -12;
    skybox.add(nebulaDome);

    // Colossal sunlit blue-ochre curved planet horizon directly beneath the Space Elevator (top limb near y ~ -3800)
    const planetRadius = 15200;
    const planetCenter = new THREE.Vector3(1200, -(planetRadius + 3800), -3400);
    const planetDist = planetCenter.length();
    const planetAxis = planetCenter.clone().divideScalar(planetDist);
    const cosLimb = Math.sqrt(Math.max(0, 1 - Math.pow((planetRadius * 1.01) / planetDist, 2)));

    const { points: stars } = createBattlefrontStarfield({
      count: isMob ? 1800 : 3800,
      minRadius: 7200,
      maxRadius: 8600,
      rnd,
      occluderAxis: planetAxis,
      cosOccluderLimb: cosLimb,
      initialOpacity: 0.98,
    });
    stars.renderOrder = -11;
    skybox.add(stars);

    const planetSphere = new THREE.Mesh(
      new THREE.SphereGeometry(planetRadius, 96, 72),
      new THREE.ShaderMaterial({
        depthWrite: false,
        fog: false,
        uniforms: {
          uOrbitalCloudTex: { value: getBakedOrbitalCloudTex() },
          uSunDir: { value: sunDir.clone() },
        },
        vertexShader: `
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          void main() {
            vNormalL = normalize(normal);
            vFragFromCam = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uOrbitalCloudTex;
          uniform vec3 uSunDir;
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          void main() {
            vec3 N = normalize(vNormalL);
            vec3 V = normalize(-vFragFromCam);
            vec3 L = normalize(uSunDir);
            float ndl = dot(N, L);
            float dayLit = smoothstep(-0.14, 0.36, ndl);
            float limb = pow(1.0 - max(dot(N, V), 0.0), 2.55);

            vec2 sp = N.xz / (1.0 + max(N.y, -0.65));
            vec3 texA = texture2D(uOrbitalCloudTex, sp * 3.8).rgb;
            vec3 texB = texture2D(uOrbitalCloudTex, sp * 9.5 + vec2(0.31, -0.17)).rgb;

            // Sunlit azure ocean basins + golden-ochre plateau continents + swirling cloud banks
            float landMask = smoothstep(0.46, 0.56, texA.b * 0.72 + texB.b * 0.28);
            vec3 deepOcean = vec3(0.04, 0.14, 0.30);
            vec3 shallowSea = vec3(0.09, 0.30, 0.48);
            vec3 oceanCol = mix(deepOcean, shallowSea, smoothstep(0.28, 0.52, texA.b));
            vec3 ochreLow = vec3(0.46, 0.34, 0.20);
            vec3 ochreHigh = vec3(0.76, 0.60, 0.38);
            vec3 landCol = mix(ochreLow, ochreHigh, smoothstep(0.44, 0.80, texB.r));
            vec3 surface = mix(oceanCol, landCol, landMask);

            float cloudCov = smoothstep(0.42, 0.78, texA.r * 0.68 + texB.r * 0.32);
            float cloudShd = smoothstep(0.44, 0.80, texA.g * 0.70 + texB.g * 0.30);
            surface *= 1.0 - cloudShd * 0.28;
            surface = mix(surface, vec3(0.92, 0.95, 0.98), cloudCov * 0.72);

            vec3 lit = surface * (0.045 + clamp(ndl * 1.18 + 0.08, 0.0, 1.0) * 1.12);
            // Luminous Rayleigh azure atmospheric rim + warm terminator scatter
            vec3 atmoRim = mix(vec3(0.14, 0.48, 0.96), vec3(0.56, 0.88, 1.0), limb);
            float twilight = smoothstep(-0.18, 0.08, ndl) * (1.0 - smoothstep(0.06, 0.32, ndl));
            lit = mix(lit, atmoRim, clamp(limb * 0.88, 0.0, 0.95) * (0.20 + 0.80 * dayLit));
            lit += vec3(0.95, 0.54, 0.22) * twilight * limb * 0.55;
            gl_FragColor = vec4(lit, 1.0);
          }
        `,
      }),
    );
    planetSphere.position.copy(planetCenter);
    planetSphere.renderOrder = -10;
    skybox.add(planetSphere);

    // Outer additive atmospheric horizon halo shell
    const atmoHalo = new THREE.Mesh(
      new THREE.SphereGeometry(planetRadius * 1.022, 64, 48),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
        uniforms: { uSunDir: { value: sunDir.clone() } },
        vertexShader: `
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          void main() {
            vNormalL = normalize(normal);
            vFragFromCam = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDir;
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          void main() {
            vec3 N = normalize(-vNormalL);
            vec3 V = normalize(-vFragFromCam);
            float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 3.4);
            float sunSide = smoothstep(-0.25, 0.45, dot(N, normalize(uSunDir)));
            vec3 col = vec3(0.24, 0.68, 1.0) * rim * (0.28 + 0.95 * sunSide);
            gl_FragColor = vec4(col, rim * 0.72);
          }
        `,
      }),
    );
    atmoHalo.position.copy(planetCenter);
    atmoHalo.renderOrder = -9;
    skybox.add(atmoHalo);

    // Blazing orbital sun disc & flare sprite
    const sunPos = sunDir.clone().multiplyScalar(7800);
    const sunCore = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getBeaconTexture(),
        color: 0xfffdf4,
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    sunCore.position.copy(sunPos);
    sunCore.scale.set(1250, 1250, 1);
    sunCore.renderOrder = -8;
    skybox.add(sunCore);
    g.add(skybox);

    // 2. Giant Vertical Space-Elevator Spine (~9.5 km tall) & 3 Staggered Circular Orbital Ring-Dock Tiers
    const hullNorm = getImperialHullNormalTexture();
    const steelLight = pbrMat(0xbec8d4, 0.42, 0.56, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.55, 0.55) });
    const steelMid = pbrMat(0x748090, 0.48, 0.64, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.5, 0.5) });
    const steelDark = pbrMat(0x2c3440, 0.44, 0.74);
    const dockTrimGold = pbrMat(0xb88b48, 0.40, 0.58);
    const dockCyanMat = new THREE.MeshBasicMaterial({ color: 0x62e8ff });
    const dockAmberMat = new THREE.MeshBasicMaterial({ color: 0xffb84c });
    this.lucrehulkDockBeaconMats.push(dockCyanMat, dockAmberMat);

    const elevatorGrp = new THREE.Group();
    elevatorGrp.name = 'space-elevator-spine';

    // Central pressurized space-elevator core shaft rising 9.5 km from planet cloud deck (-4550) to high orbit (+4950)
    const coreShaft = new THREE.Mesh(new THREE.CylinderGeometry(68, 80, 9500, 16), steelMid);
    coreShaft.position.set(0, 200, 0);
    coreShaft.castShadow = true;
    coreShaft.receiveShadow = true;
    elevatorGrp.add(coreShaft);

    // 4 massive exterior space-elevator vertical truss pylons + illuminated transit rails
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      const px = Math.cos(a) * 96;
      const pz = Math.sin(a) * 96;
      const col = new THREE.Mesh(new THREE.BoxGeometry(24, 9500, 24), steelLight);
      col.position.set(px, 200, pz);
      col.rotation.y = a;
      col.castShadow = true;
      col.receiveShadow = true;
      elevatorGrp.add(col);

      const rail = new THREE.Mesh(new THREE.BoxGeometry(4.6, 9000, 4.6), dockCyanMat);
      rail.position.set(Math.cos(a) * 112, 200, Math.sin(a) * 112);
      elevatorGrp.add(rail);
    }

    // Periodic armored stabilizer collars along the vertical spine
    for (let cy = -3200; cy <= 3400; cy += 360) {
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(126, 126, 42, 16), steelDark);
      collar.position.set(0, cy, 0);
      elevatorGrp.add(collar);
      const band = new THREE.Mesh(new THREE.TorusGeometry(130, 3.8, 6, 28).rotateX(Math.PI / 2), dockAmberMat);
      band.position.set(0, cy, 0);
      elevatorGrp.add(band);
    }

    // Solid central spine cylinder collider
    this.mapColliders.lucrehulk_dock.push({
      kind: 'cylinder',
      pos: new THREE.Vector3(0, 200, 0),
      radius: 116,
      halfY: 4600,
    });

    // 3 Staggered Circular Orbital Ring-Dock Tiers + 3 Colossal ~2,400 m Horizontally Docked Lucrehulk Battleships!
    const tierSpecs: {
      tierName: string;
      shipName: string;
      y: number;
      ringR: number;
      shipAzimuth: number;
      relayAzimuth: number;
    }[] = [
      { tierName: 'Alpha Lower', shipName: 'Lucrehulk Profiteer', y: -480, ringR: 460, shipAzimuth: 0.35, relayAzimuth: 0.35 + Math.PI },
      { tierName: 'Beta Central', shipName: 'Lucrehulk Captor', y: 320, ringR: 480, shipAzimuth: 0.35 + (Math.PI * 2) / 3, relayAzimuth: 0.35 + (Math.PI * 2) / 3 + Math.PI },
      { tierName: 'Gamma Upper', shipName: 'Lucrehulk Vuutun Palaa', y: 1120, ringR: 460, shipAzimuth: 0.35 + (Math.PI * 4) / 3, relayAzimuth: 0.35 + (Math.PI * 4) / 3 + Math.PI },
    ];

    for (let ti = 0; ti < tierSpecs.length; ti++) {
      const ts = tierSpecs[ti];
      const tierGrp = new THREE.Group();
      tierGrp.position.set(0, ts.y, 0);

      // Primary circular Orbital Ring-Dock structural torus + dorsal/ventral deck plates
      const mainRing = new THREE.Mesh(new THREE.TorusGeometry(ts.ringR, 26, 10, 56).rotateX(Math.PI / 2), steelLight);
      mainRing.scale.set(1, 0.72, 1);
      mainRing.castShadow = true;
      mainRing.receiveShadow = true;
      tierGrp.add(mainRing);

      const innerRing = new THREE.Mesh(new THREE.TorusGeometry(ts.ringR - 40, 10, 8, 44).rotateX(Math.PI / 2), steelDark);
      tierGrp.add(innerRing);

      const glowStripTop = new THREE.Mesh(new THREE.TorusGeometry(ts.ringR + 22, 3.2, 6, 56).rotateX(Math.PI / 2), dockCyanMat);
      glowStripTop.position.y = 14;
      const glowStripBot = new THREE.Mesh(new THREE.TorusGeometry(ts.ringR + 22, 3.2, 6, 56).rotateX(Math.PI / 2), dockAmberMat);
      glowStripBot.position.y = -14;
      tierGrp.add(glowStripTop, glowStripBot);

      // 6 Radial structural truss spokes connecting central Space Elevator spine to the ring
      for (let sp = 0; sp < 6; sp++) {
        const sa = ts.shipAzimuth + (sp * Math.PI) / 3;
        const spokeLen = ts.ringR - 108;
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(28, 22, spokeLen), steelMid);
        const midR = 108 + spokeLen * 0.5;
        spoke.position.set(Math.sin(sa) * midR, 0, Math.cos(sa) * midR);
        spoke.rotation.y = sa;
        spoke.castShadow = true;
        spoke.receiveShadow = true;
        tierGrp.add(spoke);
      }

      // Register segmented ring perimeter colliders (16 spheres around ring leaving wide interior fly-through windows!)
      for (let c = 0; c < 16; c++) {
        const ca = (c / 16) * Math.PI * 2;
        this.mapColliders.lucrehulk_dock.push({
          kind: 'sphere',
          pos: new THREE.Vector3(Math.sin(ca) * ts.ringR, ts.y, Math.cos(ca) * ts.ringR),
          radius: 36,
        });
      }

      // Lengthened Illuminated Clamping Gantry Bridge extending radially from Ring Tier out to the colossal Lucrehulk prong bay
      const ux = Math.sin(ts.shipAzimuth);
      const uz = Math.cos(ts.shipAzimuth);
      const gantryMidR = ts.ringR + 185;
      const gantryGrp = new THREE.Group();
      gantryGrp.position.set(ux * gantryMidR, 0, uz * gantryMidR);
      gantryGrp.rotation.y = ts.shipAzimuth;

      const gantryDeck = new THREE.Mesh(new THREE.BoxGeometry(156, 30, 360), steelDark);
      const gantrySpine = new THREE.Mesh(new THREE.BoxGeometry(52, 50, 380), steelLight);
      const gantryTrimL = new THREE.Mesh(new THREE.BoxGeometry(7, 9, 360), dockAmberMat);
      gantryTrimL.position.set(-80, 7, 0);
      const gantryTrimR = new THREE.Mesh(new THREE.BoxGeometry(7, 9, 360), dockAmberMat);
      gantryTrimR.position.set(80, 7, 0);
      // Twin illuminated docking clamp jaws gripping the colossal Lucrehulk prong bay
      for (const side of [-1, 1]) {
        const jaw = new THREE.Mesh(new THREE.BoxGeometry(44, 66, 128), dockTrimGold);
        jaw.position.set(side * 94, 0, 148);
        const clampLight = new THREE.Mesh(new THREE.BoxGeometry(10, 44, 14), dockCyanMat);
        clampLight.position.set(side * 68, 0, 198);
        gantryGrp.add(jaw, clampLight);
      }
      gantryGrp.add(gantryDeck, gantrySpine, gantryTrimL, gantryTrimR);
      tierGrp.add(gantryGrp);

      // Solid collider for clamping gantry bridge
      this.mapColliders.lucrehulk_dock.push({
        kind: 'box',
        pos: new THREE.Vector3(ux * gantryMidR, ts.y, uz * gantryMidR),
        radius: 215,
        hx: 92,
        hy: 34,
        hz: 185,
        yaw: ts.shipAzimuth,
      });

      // Destroyable Docking Ring Power Relay (ticketValue: 5) on opposite side of the Ring Tier
      const rUx = Math.sin(ts.relayAzimuth);
      const rUz = Math.cos(ts.relayAzimuth);
      const relayPos = new THREE.Vector3(rUx * (ts.ringR + 14), ts.y + 36, rUz * (ts.ringR + 14));
      const relayGrp = new THREE.Group();
      relayGrp.position.copy(relayPos);
      const relayBase = new THREE.Mesh(new THREE.CylinderGeometry(24, 32, 34, 10), steelDark);
      relayBase.position.y = -14;
      const relayGlowMat = new THREE.MeshBasicMaterial({ color: 0xff463c });
      const relayCore = new THREE.Mesh(new THREE.OctahedronGeometry(22, 1), relayGlowMat);
      relayCore.position.y = 18;
      const relayCage = new THREE.Mesh(new THREE.TorusGeometry(28, 3.0, 6, 20), dockTrimGold);
      relayCage.position.y = 18;
      const relayRing2 = new THREE.Mesh(new THREE.TorusGeometry(28, 3.0, 6, 20).rotateY(Math.PI / 2), dockTrimGold);
      relayRing2.position.y = 18;
      relayGrp.add(relayBase, relayCore, relayCage, relayRing2);
      g.add(relayGrp);

      const tierIndex = ti;
      const relayObj = this.createObjective(
        'lucrehulk_dock',
        `ring-relay-${ti + 1}`,
        `${ts.tierName} Ring Power Relay`,
        'empire',
        relayPos.clone().add(new THREE.Vector3(0, 18, 0)),
        44,
        280,
        relayGrp,
        [relayCore],
        [relayGlowMat],
        () => {
          this.onLucrehulkRelayDestroyed(tierIndex);
        },
        undefined,
        5,
      );

      elevatorGrp.add(tierGrp);

      // 3. Colossal Canonical Horizontally Berthed Lucrehulk-Class Battleship (lucrehulk.glb at 6.0x scale -> 2,400 m long x 2,125 m wide x 556 m tall!)
      const lucrehulkScale = 6.0;
      const berthR = ts.ringR + 1440; // ~1,900-1,920 m radial center so forward +Z prong bay (+1,200 m) clamps cleanly onto the gantry!
      const lx = ux * berthR;
      const lz = uz * berthR;
      const shipYaw = Math.atan2(-ux, -uz); // Forward +Z prong bay faces inward into the Orbital Ring-Dock gantry!

      const lGrp = new THREE.Group();
      lGrp.name = `docked-lucrehulk-${ti + 1}`;
      lGrp.position.set(lx, ts.y, lz);
      lGrp.rotation.order = 'YXZ';
      lGrp.rotation.y = shipYaw;
      lGrp.scale.setScalar(lucrehulkScale);

      const fotgLucrehulk = cloneFotgSafe('lucrehulk');
      if (fotgLucrehulk) {
        lGrp.add(fotgLucrehulk);
        attachCapitalEngineGlows(fotgLucrehulk, 'lucrehulk', { color: 0x7ce6ff, lite: isMob, flareScale: 3.2 });
      } else {
        // Fallback procedural Lucrehulk ring-hull + central core sphere
        const ringHull = new THREE.Mesh(new THREE.TorusGeometry(148, 34, 12, 36, Math.PI * 1.72).rotateX(Math.PI / 2), steelLight);
        ringHull.rotation.y = Math.PI * 0.64;
        ringHull.scale.set(1, 0.58, 1);
        const coreSphere = new THREE.Mesh(new THREE.SphereGeometry(56, 20, 14), steelMid);
        lGrp.add(ringHull, coreSphere);
        lGrp.userData.fotgKey = 'lucrehulk';
      }
      g.add(lGrp);
      lGrp.updateMatrixWorld(true);

      this.lucrehulkDockLucrehulkPos.push(new THREE.Vector3(lx, ts.y, lz));
      this.registerFittedShipColliders('lucrehulk_dock', lGrp, shipYaw, undefined, 10);

      // Enlarged Destroyable Lucrehulk Central Reactor Core Objective (radius 120, HP 620, ticketValue: 10) crowning the colossal control sphere
      const coreWorldPos = new THREE.Vector3(lx, ts.y + 255, lz);
      const coreObjGrp = new THREE.Group();
      coreObjGrp.position.copy(coreWorldPos);
      const reactorGlowMat = new THREE.MeshBasicMaterial({ color: 0xff463c });
      const reactorHalo = new THREE.Mesh(new THREE.TorusGeometry(105, 9.5, 10, 32).rotateX(Math.PI / 2), reactorGlowMat);
      const reactorNode = new THREE.Mesh(new THREE.SphereGeometry(52, 16, 12), reactorGlowMat);
      reactorNode.position.y = 32;

      // Translucent cyan deflector shield sphere protecting the Lucrehulk Central Reactor Core until this tier's Ring Power Relay falls!
      const coreShieldMat = new THREE.MeshBasicMaterial({
        color: 0x4ef2ff,
        transparent: true,
        opacity: 0.34,
        wireframe: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const coreShieldMesh = new THREE.Mesh(new THREE.SphereGeometry(132, 18, 12), coreShieldMat);
      coreShieldMesh.position.y = 26;
      coreObjGrp.add(reactorHalo, reactorNode, coreShieldMesh);
      g.add(coreObjGrp);

      const coreObj = this.createObjective(
        'lucrehulk_dock',
        `lucrehulk-core-${ti + 1}`,
        `${ts.shipName} Central Reactor Core`,
        'empire',
        coreWorldPos.clone().add(new THREE.Vector3(0, 26, 0)),
        120,
        620,
        coreObjGrp,
        [reactorNode, reactorHalo],
        [reactorGlowMat],
        () => {
          this.triggerLucrehulkCollapse(tierIndex);
        },
        undefined,
        10,
      );

      this.lucrehulkDockTiers.push({
        tierIdx: ti,
        shipName: ts.shipName,
        relayObj,
        coreObj,
        shipGroup: lGrp,
        coreObjGroup: coreObjGrp,
        basePos: new THREE.Vector3(lx, ts.y, lz),
        baseYaw: shipYaw,
        coreBasePos: coreWorldPos.clone(),
        shieldMesh: coreShieldMesh,
        shieldMat: coreShieldMat,
        shieldFlashT: 0,
        dying: false,
        deathT: 0,
        blastAcc: 0,
        smokeAcc: 0,
        rollDir: ti % 2 === 0 ? 1 : -1,
        outDirX: ux,
        outDirZ: uz,
      });
    }

    g.add(elevatorGrp);

    // 4. Opposing Assault Overwatch Cruisers positioned cleanly outside all 3 colossal 2,400 m Lucrehulk berths
    const spawnOverwatchFleetShip = (
      parent: THREE.Group,
      modelKey: 'venator' | 'homeone' | 'arquitens' | 'nebulonb',
      label: string,
      scale: number,
      x: number,
      y: number,
      z: number,
      yaw: number,
      eraLock: AssaultEra,
      withObj: boolean,
      ticketVal: number,
    ) => {
      const cg = new THREE.Group();
      cg.position.set(x, y, z);
      cg.rotation.y = yaw;
      cg.scale.setScalar(scale);

      const mdl = modelKey === 'venator' ? null : cloneFotgSafe(modelKey);
      if (modelKey === 'venator') {
        const fbVen = !hasFotgModel('venator_republic') ? cloneFotgSafe('venator') : null;
        if (fbVen) {
          cg.add(fbVen);
          attachCapitalEngineGlows(fbVen, 'venator', { color: 0x5ae2ff, lite: isMob, flareScale: 3.4 });
        }
        this.attachLazyFotgModel(cg, 'venator_republic', {
          scale: 0.92,
          fallback: fbVen,
          engineGlowColor: 0x5ae2ff,
          flareScale: 3.6,
          onAttached: (repMdl) => {
            const hangar = buildVenatorDorsalHangar(isMob, 'venator_republic');
            repMdl.add(hangar.group);
            this.venatorLaunchBays.push({
              mapId: 'lucrehulk_dock',
              era: 'clone_wars',
              root: repMdl,
              points: hangar.launchPoints,
              fieldMat: hangar.fieldMat,
            });
          },
        });
      } else if (mdl) {
        cg.add(mdl);
        attachCapitalEngineGlows(mdl, modelKey, { color: 0x5ae2ff, lite: isMob, flareScale: 3.4 });
      } else {
        const fb = new THREE.Mesh(new THREE.ConeGeometry(58, 250, 4).rotateX(Math.PI / 2), steelLight);
        fb.scale.set(1, 0.25, 1);
        cg.add(fb);
      }

      parent.add(cg);
      cg.updateMatrixWorld(true);
      this.lucrehulkDockOverwatchPos.push(new THREE.Vector3(x, y, z));
      this.registerFittedShipColliders('lucrehulk_dock', cg, yaw, eraLock, modelKey === 'venator' ? 12 : 10);

      if (withObj) {
        const localBridge = modelKey === 'venator'
          ? new THREE.Vector3(0, 46, -96)
          : modelKey === 'homeone'
            ? new THREE.Vector3(0, 32, -26)
            : new THREE.Vector3(0, 14, -18);
        const worldBridge = localBridge.applyMatrix4(cg.matrixWorld);
        const objGrp = new THREE.Group();
        objGrp.position.copy(worldBridge);
        const objGlow = new THREE.MeshBasicMaterial({ color: 0x56ecff });
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(14, 10, 8), objGlow);
        objGrp.add(beacon);
        parent.add(objGrp);

        this.createObjective(
          'lucrehulk_dock',
          `overwatch-${eraLock}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          `${label} Command Bridge`,
          'alliance',
          worldBridge,
          44,
          ticketVal >= 10 ? 400 : 260,
          objGrp,
          [beacon],
          [objGlow],
          undefined,
          eraLock,
          ticketVal,
        );
      }
    };

    const cwFleet = new THREE.Group();
    cwFleet.name = 'lucrehulk-dock-fleet-cw';
    this.lucrehulkDockCwGroup = cwFleet;
    spawnOverwatchFleetShip(cwFleet, 'venator', 'Venator Vigilance', 1.95, -1250, 420, 2250, Math.PI - 0.38, 'clone_wars', true, 10);
    spawnOverwatchFleetShip(cwFleet, 'venator', 'Venator Steadfast', 1.95, 520, 680, 2550, Math.PI + 0.18, 'clone_wars', true, 10);
    spawnOverwatchFleetShip(cwFleet, 'arquitens', 'Republic Arquitens Escort', 1.65, -380, 260, 2080, Math.PI - 0.12, 'clone_wars', true, 5);
    // High-detail Republic Venator flank cruiser & CIS Munificent-Class Star Frigates screening the colossal Ring-Dock
    this.spawnLazyCapitalShip(cwFleet, 'venator_republic', 1.75, -1950, 560, 1780, Math.PI - 0.62, 0x5ae2ff, 4.0, 'lucrehulk_dock');
    this.spawnLazyCapitalShip(cwFleet, 'munificent', 1.55, 1850, 120, 680, -0.82, 0xff9848, 3.8);
    this.spawnLazyCapitalShip(cwFleet, 'munificent', 1.55, -1080, 340, -1980, 0.44, 0xff9848, 3.8);
    cwFleet.visible = this.era === 'clone_wars';
    g.add(cwFleet);

    const gcwFleet = new THREE.Group();
    gcwFleet.name = 'lucrehulk-dock-fleet-gcw';
    this.lucrehulkDockGcwGroup = gcwFleet;
    spawnOverwatchFleetShip(gcwFleet, 'homeone', 'MC80 Home One', 1.95, -1250, 420, 2250, Math.PI - 0.38, 'gcw', true, 10);
    spawnOverwatchFleetShip(gcwFleet, 'homeone', 'MC80 Liberty', 1.95, 520, 680, 2550, Math.PI + 0.18, 'gcw', true, 10);
    spawnOverwatchFleetShip(gcwFleet, 'nebulonb', 'Nebulon-B Redemption', 1.65, -380, 260, 2080, Math.PI - 0.12, 'gcw', true, 5);
    gcwFleet.visible = this.era === 'gcw';
    g.add(gcwFleet);
  }

  private onLucrehulkRelayDestroyed(tierIdx: number): void {
    const t = this.lucrehulkDockTiers[tierIdx];
    if (!t) return;
    t.shieldMesh.visible = false;
    this.game.fx.burst(t.coreObj.pos, 0x58f2ff, 72, 42, { life: 1.05, gravity: 0, drag: 1.2 });
    this.game.fx.flash(t.coreObj.pos, 0x80f8ff, 44, 0.58);
    this.game.hud?.flare('#66f4ff', 0.82, 0.5, 0.45, 0.68);
    this.game.hud?.toast(`${t.shipName.toUpperCase()} CORE SHIELD COLLAPSED -- STRIKE CENTRAL REACTOR!`, '#ff5c48');
    this.rebuildTargets();
  }

  private triggerLucrehulkCollapse(tierIdx: number): void {
    const t = this.lucrehulkDockTiers[tierIdx];
    if (!t || t.dying) return;
    t.dying = true;
    t.deathT = 0;
    t.blastAcc = 0;
    t.smokeAcc = 0;
    t.shieldMesh.visible = false;
    this.game.fx.explosion(t.coreObj.pos, 6.4);
    this.game.fx.flash(t.coreObj.pos, 0xffaa42, 68, 0.95);
    this.game.debris?.burst(t.coreObj.pos, 22, 3.2, 88);
    this.game.hud?.flare('#ff9438', 0.92, 0.5, 0.46, 0.92);
    this.game.hud?.toast(`${t.shipName.toUpperCase()} REACTOR BREACHED -- COLOSSAL BATTLESHIP COLLAPSING!`, '#ffd84f');
  }

  private updateLucrehulkDock(dt: number): void {
    if (this.lucrehulkDockSkyboxGroup) {
      this.lucrehulkDockSkyboxGroup.position.copy(this.game.camera.position);
    }

    // Update Lucrehulk core deflector shield pulses & 12-second chain-explosion flaming roll + orbital drift
    this.lucrehulkShieldToastCD = Math.max(0, this.lucrehulkShieldToastCD - dt);
    for (let i = 0; i < this.lucrehulkDockTiers.length; i++) {
      const t = this.lucrehulkDockTiers[i];
      if (t.shieldFlashT > 0) {
        t.shieldFlashT = Math.max(0, t.shieldFlashT - dt);
      }
      if (t.shieldMesh.visible) {
        const k = t.shieldFlashT / 0.42;
        _cA.setHex(0x4ef2ff).lerp(_cB.setHex(0xffffff), k);
        t.shieldMat.color.copy(_cA);
        t.shieldMat.opacity = 0.28 + Math.sin(this.elapsed * 4.0 + i) * 0.06 + k * 0.52;
      }
      if (t.dying) {
        t.deathT += dt;
        const p = clamp(t.deathT / 12.0, 0, 1);
        const ease = p * p * (3 - 2 * p);
        const dx = t.outDirX * ease * 195;
        const dy = -ease * 520;
        const dz = t.outDirZ * ease * 195;
        t.shipGroup.rotation.set(ease * 0.24, t.baseYaw + ease * 0.08 * t.rollDir, ease * 0.34 * t.rollDir);
        t.shipGroup.position.set(t.basePos.x + dx, t.basePos.y + dy, t.basePos.z + dz);
        t.shipGroup.updateMatrixWorld(true);
        t.coreObjGroup.position.set(t.coreBasePos.x + dx, t.coreBasePos.y + dy, t.coreBasePos.z + dz);

        t.blastAcc += dt;
        if (t.deathT < 12.0 && t.blastAcc >= 0.26) {
          t.blastAcc = 0;
          const onRing = this.rnd() < 0.72;
          const ang = this.rnd() * Math.PI * 2;
          const rad = onRing ? 620 + this.rnd() * 420 : this.rnd() * 240;
          _v1.set(
            t.shipGroup.position.x + Math.cos(ang) * rad,
            t.shipGroup.position.y + (onRing ? (this.rnd() - 0.5) * 140 : 120 + this.rnd() * 140),
            t.shipGroup.position.z + Math.sin(ang) * rad,
          );
          this.game.fx.explosion(_v1, 3.2 + this.rnd() * 2.6);
          this.game.fx.flash(_v1, 0xffaa44, 42, 0.45);
          this.game.fx.burst(_v1, 0xff7824, 38, 34, { life: 1.35, gravity: 0, drag: 1.0 });
          if (this.rnd() < 0.45) {
            this.game.debris?.burst(_v1, 6, 2.6, 70);
          }
          if (this.rnd() < 0.55) {
            this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.6, _v1) : this.game.audio.explosion(_v1);
          }
        }

        t.smokeAcc += dt;
        if (t.deathT < 12.0 && t.smokeAcc >= 0.16) {
          t.smokeAcc = 0;
          _v2.set(
            t.coreObjGroup.position.x + (this.rnd() - 0.5) * 140,
            t.coreObjGroup.position.y + (this.rnd() - 0.5) * 80,
            t.coreObjGroup.position.z + (this.rnd() - 0.5) * 140,
          );
          this.game.fx.burst(_v2, 0x262220, 16, 24, { life: 2.4, gravity: 0, up: 14, drag: 0.7 });
        }
      }
    }

    // Capital broadsides & active Lucrehulk point-defense quad-turbolaser fire across the colossal 2,400 m battleships
    this.lucrehulkDockBroadsideCD -= dt;
    this.lucrehulkDockTurboAudioCD = Math.max(0, this.lucrehulkDockTurboAudioCD - dt);
    if (this.lucrehulkDockBroadsideCD <= 0 && this.lucrehulkDockLucrehulkPos.length > 0 && this.lucrehulkDockOverwatchPos.length > 0) {
      this.lucrehulkDockBroadsideCD = 0.065 + this.rnd() * 0.075;
      const salvo = this.rnd() < 0.55 ? 4 : 3;
      const playerPos = this.game.activeShip?.pos;
      for (let s = 0; s < salvo; s++) {
        const empireFiring = this.rnd() < 0.62;
        const lPos = this.lucrehulkDockLucrehulkPos[Math.floor(this.rnd() * this.lucrehulkDockLucrehulkPos.length)];
        const oPos = this.lucrehulkDockOverwatchPos[Math.floor(this.rnd() * this.lucrehulkDockOverwatchPos.length)];
        const pointDefense = empireFiring && this.rnd() < 0.45;
        if (pointDefense) {
          // Active green/red point-defense quad-turbolasers firing off the colossal 1,000 m-radius Lucrehulk C-ring perimeter
          const ringA = this.rnd() * Math.PI * 2;
          const ringRad = 680 + this.rnd() * 380;
          _v1.set(
            lPos.x + Math.cos(ringA) * ringRad,
            lPos.y + (this.rnd() - 0.5) * 190,
            lPos.z + Math.sin(ringA) * ringRad,
          );
          const allyFighter = this.fighters.find((f) => f.alive && f.slotActive && f.faction === 'alliance');
          if (allyFighter && allyFighter.pos.distanceToSquared(_v1) < 2200 * 2200) {
            _v2.copy(allyFighter.pos).add(_v4.set((this.rnd() - 0.5) * 95, (this.rnd() - 0.5) * 65, (this.rnd() - 0.5) * 95)).sub(_v1);
          } else {
            _v2.set(oPos.x + (this.rnd() - 0.5) * 260, oPos.y + (this.rnd() - 0.5) * 120, oPos.z + (this.rnd() - 0.5) * 260).sub(_v1);
          }
          const dist = _v2.length();
          const spd = 720;
          _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
          const pdCol = this.era === 'clone_wars' ? (s % 2 === 0 ? 0xff362a : 0x36ff64) : 0x32ff68;
          this.spawnVisualBolt(_v1, _v2, 'empire', true, 0, pdCol, Math.min(3.2, dist / spd), 32, 4.2);
          continue;
        }
        const src = empireFiring ? lPos : oPos;
        const dst = empireFiring ? oPos : lPos;
        const srcSpread = empireFiring ? 880 : 240;
        const dstSpread = empireFiring ? 240 : 880;
        _v1.set(
          src.x + (this.rnd() - 0.5) * srcSpread,
          src.y + (this.rnd() - 0.5) * (empireFiring ? 220 : 85),
          src.z + (this.rnd() - 0.5) * srcSpread,
        );
        _v2.set(
          dst.x + (this.rnd() - 0.5) * dstSpread,
          dst.y + (this.rnd() - 0.5) * (empireFiring ? 85 : 220),
          dst.z + (this.rnd() - 0.5) * dstSpread,
        ).sub(_v1);
        const dist = _v2.length();
        const spd = 760;
        _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
        const col =
          this.era === 'clone_wars'
            ? (empireFiring ? 0xff362a : 0x42ccff)
            : (empireFiring ? 0x32ff68 : 0xff362c);
        this.spawnVisualBolt(_v1, _v2, empireFiring ? 'empire' : 'alliance', true, 0, col, Math.min(4.2, dist / spd), 42, 5.2);
        if (this.lucrehulkDockTurboAudioCD <= 0 && playerPos && _v1.distanceToSquared(playerPos) < 920 * 920) {
          this.lucrehulkDockTurboAudioCD = 0.32 + this.rnd() * 0.24;
          this.extAudio.turbolaser?.(_v1);
        }
      }
    }
  }

  // ==========================================================================
  // MAP 9: BATTLE OF ENDOR: EXECUTOR SUPER STAR DESTROYER (GCW)
  // ==========================================================================

  private buildEndorExecutorMap(): void {
    const g = new THREE.Group();
    g.name = 'assault-map-endor-executor';
    this.mapGroups.endor_executor = g;
    this.group.add(g);

    const rnd = mulberry32(19830525);
    const isMob = this.game.input.isMobile;
    this.endorShieldDomeObjs = [];
    this.endorShieldDomeCages = [];
    this.endorShieldDomeCageMats = [];
    this.endorBridgeObj = null;
    this.endorTurrets = [];
    this.endorBatteryObjs = [];
    this.endorRebelShipPos = [];
    this.endorImperialEscortPos = [];

    // 1. Camera-Following Deep-Space Skybox + Forest Moon of Endor + Partially Built Death Star II
    const skybox = new THREE.Group();
    skybox.name = 'endor-executor-skybox';
    this.endorSkyboxGroup = skybox;

    const sunDir = new THREE.Vector3(3400, 2100, -3000).normalize();
    const nebulaDome = new THREE.Mesh(
      new THREE.SphereGeometry(13200, 36, 22),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { uMobileLite: this.coruscantMobileLiteUniform },
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uMobileLite;
          varying vec3 vDir;
          ${SA_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float gal = exp(-abs(d.y * 1.55 - d.x * 0.38 + d.z * 0.26) * 3.2);
            vec3 col = vec3(0.0004, 0.0009, 0.0016);
            if (uMobileLite > 0.5) {
              col += vec3(0.004, 0.014, 0.018) * gal * 0.6;
              gl_FragColor = vec4(col, 1.0);
              return;
            }
            float dust = saFbm2(d.xz / (abs(d.y) + 0.36) * 1.7);
            col += vec3(0.006, 0.022, 0.032) * gal * smoothstep(0.24, 0.84, dust);
            col += vec3(0.014, 0.018, 0.010) * gal * smoothstep(0.56, 0.90, dust) * 0.35;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    nebulaDome.renderOrder = -13;
    skybox.add(nebulaDome);

    // Forest Moon of Endor curving dramatically below the battleline (r = 11,500 m)
    const moonRadius = 11500;
    const moonCenter = new THREE.Vector3(-900, -(moonRadius + 2650), 1750);
    const moonDist = moonCenter.length();
    const moonAxis = moonCenter.clone().divideScalar(moonDist);
    const cosMoonLimb = Math.sqrt(Math.max(0, 1 - Math.pow((moonRadius * 1.01) / moonDist, 2)));

    const { points: stars } = createBattlefrontStarfield({
      count: isMob ? 1900 : 4000,
      minRadius: 7400,
      maxRadius: 9000,
      rnd,
      occluderAxis: moonAxis,
      cosOccluderLimb: cosMoonLimb,
      initialOpacity: 0.98,
    });
    stars.renderOrder = -12;
    skybox.add(stars);

    const endorMoonSphere = new THREE.Mesh(
      new THREE.SphereGeometry(moonRadius, 96, 72),
      new THREE.ShaderMaterial({
        depthWrite: false,
        fog: false,
        uniforms: {
          uOrbitalCloudTex: { value: getBakedOrbitalCloudTex() },
          uSunDir: { value: sunDir.clone() },
        },
        vertexShader: `
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          void main() {
            vNormalL = normalize(normal);
            vFragFromCam = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uOrbitalCloudTex;
          uniform vec3 uSunDir;
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          void main() {
            vec3 N = normalize(vNormalL);
            vec3 V = normalize(-vFragFromCam);
            vec3 L = normalize(uSunDir);
            float ndl = dot(N, L);
            float dayLit = smoothstep(-0.16, 0.38, ndl);
            float limb = pow(1.0 - max(dot(N, V), 0.0), 2.55);

            vec2 sp = N.xz / (1.0 + max(N.y, -0.65));
            vec3 texA = texture2D(uOrbitalCloudTex, sp * 4.2 + vec2(0.14, 0.22)).rgb;
            vec3 texB = texture2D(uOrbitalCloudTex, sp * 10.4 + vec2(-0.27, 0.41)).rgb;

            // Lush emerald-pine forest continents & deep sapphire coastal bays
            float landMask = smoothstep(0.36, 0.48, texA.b * 0.72 + texB.b * 0.28);
            vec3 deepBay = vec3(0.03, 0.14, 0.24);
            vec3 coastalSea = vec3(0.06, 0.30, 0.38);
            vec3 seaCol = mix(deepBay, coastalSea, smoothstep(0.20, 0.42, texA.b));

            vec3 darkPine = vec3(0.05, 0.22, 0.09);
            vec3 emeraldCanopy = vec3(0.14, 0.42, 0.18);
            vec3 sunlitMeadow = vec3(0.24, 0.50, 0.22);
            vec3 forestCol = mix(darkPine, emeraldCanopy, smoothstep(0.32, 0.68, texB.r));
            forestCol = mix(forestCol, sunlitMeadow, smoothstep(0.68, 0.92, texA.g) * 0.55);
            vec3 surface = mix(seaCol, forestCol, landMask);

            // Drifting sunlit white cumulus cloud decks + soft cloud shadows
            float cloudCov = smoothstep(0.46, 0.80, texA.r * 0.66 + texB.r * 0.34);
            float cloudShd = smoothstep(0.48, 0.82, texA.g * 0.68 + texB.g * 0.32);
            surface *= 1.0 - cloudShd * 0.26;
            surface = mix(surface, vec3(0.92, 0.97, 0.96), cloudCov * 0.74);

            vec3 lit = surface * (0.045 + clamp(ndl * 1.18 + 0.08, 0.0, 1.0) * 1.14);
            // Crisp Rayleigh blue-emerald atmospheric limb
            vec3 atmoRim = mix(vec3(0.12, 0.68, 0.64), vec3(0.46, 0.96, 0.78), limb);
            float twilight = smoothstep(-0.18, 0.08, ndl) * (1.0 - smoothstep(0.06, 0.32, ndl));
            lit = mix(lit, atmoRim, clamp(limb * 0.88, 0.0, 0.95) * (0.22 + 0.78 * dayLit));
            lit += vec3(0.42, 0.88, 0.56) * twilight * limb * 0.38;
            gl_FragColor = vec4(lit, 1.0);
          }
        `,
      }),
    );
    endorMoonSphere.position.copy(moonCenter);
    endorMoonSphere.renderOrder = -11;
    skybox.add(endorMoonSphere);

    // Outer additive Rayleigh blue-emerald atmospheric halo around Endor
    const endorHalo = new THREE.Mesh(
      new THREE.SphereGeometry(moonRadius * 1.022, 64, 48),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
        uniforms: { uSunDir: { value: sunDir.clone() } },
        vertexShader: `
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          void main() {
            vNormalL = normalize(normal);
            vFragFromCam = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDir;
          varying vec3 vNormalL;
          varying vec3 vFragFromCam;
          void main() {
            vec3 N = normalize(-vNormalL);
            vec3 V = normalize(-vFragFromCam);
            float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 3.2);
            float sunSide = smoothstep(-0.25, 0.45, dot(N, normalize(uSunDir)));
            vec3 col = vec3(0.24, 0.86, 0.68) * rim * (0.30 + 0.95 * sunSide);
            gl_FragColor = vec4(col, rim * 0.74);
          }
        `,
      }),
    );
    endorHalo.position.copy(moonCenter);
    endorHalo.renderOrder = -10;
    skybox.add(endorHalo);

    // Gigantic Partially Constructed Death Star II looming in the upper starry sky!
    const ds2Group = new THREE.Group();
    ds2Group.name = 'endor-death-star-ii';
    const ds2Pos = new THREE.Vector3(-3100, 2250, -5450);
    const ds2R = 1780;
    ds2Group.position.copy(ds2Pos);
    // Tilt so the completed armored western hemisphere + jagged amber unfinished eastern superstructure + northern superlaser dish face the battle!
    ds2Group.rotation.set(0.18, 0.42, -0.14);

    const ds2Sphere = new THREE.Mesh(
      new THREE.SphereGeometry(ds2R, 64, 48),
      new THREE.ShaderMaterial({
        depthWrite: false,
        fog: false,
        uniforms: { uSunDir: { value: sunDir.clone() } },
        vertexShader: `
          varying vec3 vPosL;
          varying vec3 vNormW;
          void main() {
            vPosL = normalize(position);
            vNormW = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uSunDir;
          varying vec3 vPosL;
          varying vec3 vNormW;
          void main() {
            vec3 p = normalize(vPosL);
            vec3 N = normalize(vNormW);
            float ndl = dot(N, normalize(uSunDir));
            float litK = 0.14 + clamp(ndl * 1.15 + 0.12, 0.0, 1.0) * 0.92;

            // Jagged construction seam separating completed battleship armor (left/south) from exposed golden-amber superstructure (right/upper)
            float lat = asin(clamp(p.y, -1.0, 1.0));
            float lon = atan(p.x, p.z);
            float jag = sin(lat * 15.0) * 0.12 + sin(lat * 31.0 + 1.4) * 0.06 + cos(lon * 9.0) * 0.08;
            float unfinished = smoothstep(0.06, 0.14, p.x * 0.82 - p.y * 0.24 + jag);

            // Armored hull panels + equatorial trench + micro city lights
            float gridLat = abs(fract(lat * 18.0) - 0.5);
            float gridLon = abs(fract(lon * 22.0) - 0.5);
            float panelTone = 0.38 + 0.14 * step(0.22, fract(sin(floor(lat * 18.0) * 12.9898 + floor(lon * 22.0) * 78.233) * 43758.5453));
            float eqTrench = 1.0 - smoothstep(0.015, 0.042, abs(p.y));
            vec3 steelCol = vec3(panelTone * 0.86, panelTone * 0.90, panelTone * 0.96) * litK;
            steelCol *= 1.0 - eqTrench * 0.55;
            float winSpark = step(0.965, fract(sin(floor(lat * 95.0) * 31.7 + floor(lon * 115.0) * 57.3) * 19381.2));
            steelCol += vec3(0.65, 0.84, 1.0) * winSpark * 0.35 * (1.0 - eqTrench);

            // Exposed skeletal Death Star II latticework: radial ribs, concentric deck rings & warm golden-amber reactor glow
            float ribRing = smoothstep(0.36, 0.48, abs(fract(lat * 14.0) - 0.5) * 2.0);
            float ribSpoke = smoothstep(0.38, 0.49, abs(fract(lon * 16.0) - 0.5) * 2.0);
            float strut = max(ribRing, ribSpoke);
            float voidHole = smoothstep(0.34, 0.72, p.x - p.y * 0.18 + jag * 0.8) * (1.0 - strut);
            vec3 girderCol = vec3(0.18, 0.19, 0.22) * (0.28 + litK * 0.75);
            float coreGlow = exp(-length(vec2(p.x - 0.36, p.y - 0.04)) * 3.1);
            vec3 amberGlow = vec3(1.0, 0.62, 0.18) * (0.28 + coreGlow * 1.15) * (0.55 + 0.45 * sin(lat * 44.0) * sin(lon * 44.0));
            vec3 unfinCol = mix(amberGlow, girderCol, strut * 0.82);
            unfinCol = mix(unfinCol, vec3(0.015, 0.018, 0.028), voidHole * 0.62);

            // Sunken concave polar Superlaser Focusing Dish on upper-front quadrant
            vec3 dishAxis = normalize(vec3(-0.22, 0.44, 0.87));
            float dishDot = dot(p, dishAxis);
            float dishMask = smoothstep(0.942, 0.954, dishDot);
            float dishRim = smoothstep(0.936, 0.946, dishDot) * (1.0 - smoothstep(0.950, 0.962, dishDot));
            float dishCenter = smoothstep(0.992, 0.9985, dishDot);
            vec3 dishCol = vec3(0.14, 0.18, 0.22) * litK + vec3(0.24, 0.92, 0.44) * dishCenter * 1.45 + vec3(0.45, 0.52, 0.58) * dishRim * 0.45;

            vec3 finalCol = mix(steelCol, unfinCol, unfinished);
            finalCol = mix(finalCol, dishCol, dishMask);
            gl_FragColor = vec4(finalCol, 1.0);
          }
        `,
      }),
    );
    ds2Sphere.renderOrder = -9;
    ds2Group.add(ds2Sphere);

    // Superlaser dish 8-strut focusing array + periodic emerald-green Superlaser test beam (ZERO dynamic lights!)
    const dishDirLocal = new THREE.Vector3(-0.22, 0.44, 0.87).normalize();
    const dishAnchor = dishDirLocal.clone().multiplyScalar(ds2R * 0.995);
    const beamTargetLocal = new THREE.Vector3(2400, -1350, 3900);
    const beamVec = beamTargetLocal.clone().sub(dishAnchor);
    const beamLen = beamVec.length();
    const beamMid = dishAnchor.clone().addScaledVector(beamVec, 0.5);

    const dsBeamGroup = new THREE.Group();
    dsBeamGroup.name = 'endor-ds2-superlaser-beam';
    const dsBeamMat = new THREE.MeshBasicMaterial({
      color: 0x3eff72,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const dsBeamCoreMat = new THREE.MeshBasicMaterial({
      color: 0xd8ffe6,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const dsBeamOuter = new THREE.Mesh(new THREE.CylinderGeometry(42, 68, beamLen, 10, 1, true), dsBeamMat);
    const dsBeamCore = new THREE.Mesh(new THREE.CylinderGeometry(16, 24, beamLen, 8, 1, true), dsBeamCoreMat);
    dsBeamOuter.position.copy(beamMid);
    dsBeamCore.position.copy(beamMid);
    const beamQuat = new THREE.Quaternion().setFromUnitVectors(_upAxis, beamVec.clone().normalize());
    dsBeamOuter.quaternion.copy(beamQuat);
    dsBeamCore.quaternion.copy(beamQuat);
    dsBeamOuter.renderOrder = -7;
    dsBeamCore.renderOrder = -7;
    dsBeamGroup.add(dsBeamOuter, dsBeamCore);

    // 8 tributary converging green laser filaments from dish rim to focal node
    const focalNode = dishAnchor.clone().addScaledVector(beamVec.clone().normalize(), 420);
    const dishUp = new THREE.Vector3(0, 1, 0);
    const dishRight = new THREE.Vector3().crossVectors(dishDirLocal, dishUp).normalize();
    const dishPerpUp = new THREE.Vector3().crossVectors(dishRight, dishDirLocal).normalize();
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const rimPt = dishAnchor
        .clone()
        .addScaledVector(dishRight, Math.cos(a) * 340)
        .addScaledVector(dishPerpUp, Math.sin(a) * 340);
      const seg = focalNode.clone().sub(rimPt);
      const tri = new THREE.Mesh(new THREE.CylinderGeometry(7, 10, seg.length(), 6, 1, true), dsBeamMat);
      tri.position.copy(rimPt).addScaledVector(seg, 0.5);
      tri.quaternion.setFromUnitVectors(_upAxis, seg.clone().normalize());
      tri.renderOrder = -7;
      dsBeamGroup.add(tri);
    }
    dsBeamGroup.visible = false;
    ds2Group.add(dsBeamGroup);
    this.endorDsBeamGroup = dsBeamGroup;
    this.endorDsBeamMat = dsBeamMat;

    const dsChargeSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getBeaconTexture(),
        color: 0x4cff82,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    dsChargeSprite.position.copy(focalNode);
    dsChargeSprite.scale.set(520, 520, 1);
    dsChargeSprite.visible = false;
    dsChargeSprite.renderOrder = -6;
    ds2Group.add(dsChargeSprite);
    this.endorDsChargeSprite = dsChargeSprite;

    skybox.add(ds2Group);

    // Blazing Endor orbital sun disc & flare sprite
    const sunCore = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getBeaconTexture(),
        color: 0xfffdf2,
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    sunCore.position.copy(sunDir.clone().multiplyScalar(8200));
    sunCore.scale.set(1200, 1200, 1);
    sunCore.renderOrder = -8;
    skybox.add(sunCore);
    g.add(skybox);

    // 2. Colossal Playable Executor Super Star Destroyer (~2,306 m long x 590 m wide x 162 m tall)
    const hullNorm = getImperialHullNormalTexture();
    const steelLight = pbrMat(0xb6c2cf, 0.42, 0.56, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.55, 0.55) });
    const steelMid = pbrMat(0x6d7886, 0.46, 0.64, { normalMap: hullNorm, normalScale: new THREE.Vector2(0.5, 0.5) });
    const steelDark = pbrMat(0x2d3540, 0.44, 0.72);
    const domeMetal = pbrMat(0xa8b4c2, 0.36, 0.62);

    const exScale = this.endorExecutorScale;
    const exBase = this.endorExecutorBasePos;
    const exRoot = new THREE.Group();
    exRoot.name = 'endor-executor-root';
    exRoot.position.copy(exBase);
    this.endorExecutorRoot = exRoot;
    g.add(exRoot);

    const exModelHolder = new THREE.Group();
    exModelHolder.name = 'endor-executor-hull';
    exRoot.add(exModelHolder);

    const buildExecutorFallback = (): THREE.Group => {
      const fb = new THREE.Group();
      const wedge = new THREE.Mesh(new THREE.ConeGeometry(92, 716, 4).rotateX(Math.PI / 2), steelMid);
      wedge.scale.set(1, 0.20, 1);
      const spine = new THREE.Mesh(new THREE.BoxGeometry(36, 18, 360), steelDark);
      spine.position.set(0, 11, -110);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(10, 9, 10), steelLight);
      bridge.position.set(0, 22, -195);
      fb.add(wedge, spine, bridge);
      return fb;
    };

    const fbExec = !hasFotgModel('executor') ? buildExecutorFallback() : null;
    if (fbExec) {
      fbExec.scale.setScalar(exScale);
      exModelHolder.add(fbExec);
    }
    this.attachLazyFotgModel(exModelHolder, 'executor', {
      scale: exScale,
      fallback: fbExec,
      engineGlowColor: 0xff4624,
      flareScale: 4.8,
    });

    // Calibrated Multi-Section Colliders matching measured executor.glb cross-sections
    // Leaves wedge slopes & dorsal cityscape trench open for exhilarating low-altitude trench runs without invisible walls!
    const pushExCollider = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
      const cx = (x0 + x1) * 0.5 * exScale;
      const cy = (y0 + y1) * 0.5 * exScale;
      const cz = (z0 + z1) * 0.5 * exScale;
      const hx = Math.abs(x1 - x0) * 0.5 * exScale;
      const hy = Math.abs(y1 - y0) * 0.5 * exScale;
      const hz = Math.abs(z1 - z0) * 0.5 * exScale;
      this.mapColliders.endor_executor.push({
        kind: 'box',
        pos: new THREE.Vector3(exBase.x + cx, exBase.y + cy, exBase.z + cz),
        radius: Math.hypot(hx, hy, hz),
        hx,
        hy,
        hz,
        yaw: 0,
      });
    };
    // Tapered outer dagger-wedge hull slices (bow +354 -> widest beam -175 -> aft stern -348)
    pushExCollider(-10, 10, -13, 0, 285, 354);
    pushExCollider(-21, 21, -14, 1, 215, 285);
    pushExCollider(-33, 33, -15, 2, 145, 215);
    pushExCollider(-46, 46, -15, 2, 70, 145);
    pushExCollider(-58, 58, -19, 2, -5, 70);
    pushExCollider(-71, 71, -21, 3, -80, -5);
    pushExCollider(-83, 83, -23, 4, -150, -80);
    pushExCollider(-88, 88, -23, 5, -205, -150);
    pushExCollider(-54, 54, -18, 6, -260, -205);
    pushExCollider(-30, 30, -14, 9, -342, -260);
    // Stepped dorsal cityscape spine (tight width so fighters can weave along both sides of the spine!)
    pushExCollider(-14, 14, 2, 10, 45, 130);
    pushExCollider(-17, 17, 3, 15.5, -55, 45);
    pushExCollider(-18, 18, 4, 18.2, -180, -55);
    pushExCollider(-14, 14, 6, 17.5, -295, -205);
    // Command Bridge Tower neck & T-head (matches measured x[-4.8..4.8], y[18.5..25.6], z[-200..-192])
    pushExCollider(-2.2, 2.2, 18.0, 21.8, -199.5, -192.2);
    pushExCollider(-5.2, 5.2, 21.6, 25.8, -199.5, -192.0);

    // 3. 36 Actively Firing Dual-Barrel Green Imperial Turbolaser Turrets (4 Destructible Clusters!)
    // Exact measured raw GLB surface coordinates (verified via downward triangle raycast)
    const turretSpecs: [number, number, number, number][] = [
      // Cluster 0: Bow Dorsal Gun Deck (9 turrets)
      [0, 0, 1.0, 295],
      [0, -8, 1.4, 265],
      [0, 8, 1.4, 265],
      [0, -14, 1.6, 225],
      [0, 14, 1.6, 225],
      [0, 0, 3.6, 190],
      [0, -20, 2.2, 165],
      [0, 20, 2.2, 165],
      [0, 0, 5.6, 130],
      // Cluster 1: Port Wedge Flank Battery (9 turrets)
      [1, -28, 2.2, 120],
      [1, -36, 1.6, 75],
      [1, -44, 2.1, 25],
      [1, -50, 2.5, -25],
      [1, -58, 2.0, -75],
      [1, -64, 2.7, -125],
      [1, -72, 2.6, -165],
      [1, -48, 7.0, -195],
      [1, -34, 9.9, -230],
      // Cluster 2: Starboard Wedge Flank Battery (9 turrets)
      [2, 28, 2.2, 120],
      [2, 36, 1.6, 75],
      [2, 44, 2.1, 25],
      [2, 50, 2.5, -25],
      [2, 58, 2.0, -75],
      [2, 64, 2.7, -125],
      [2, 72, 2.6, -165],
      [2, 48, 7.0, -195],
      [2, 34, 9.9, -230],
      // Cluster 3: Cityscape Spine & Bridge Escort Battery (9 turrets)
      [3, 0, 10.0, 75],
      [3, -8, 15.9, 30],
      [3, 8, 15.9, 30],
      [3, -17, 8.2, -30],
      [3, 17, 8.2, -30],
      [3, -17, 15.9, -95],
      [3, 17, 15.9, -95],
      [3, -16, 15.8, -158],
      [3, 16, 15.8, -158],
    ];

    const turretCount = turretSpecs.length;
    const baseGeo = new THREE.CylinderGeometry(5.6, 7.4, 5.2, 8);
    const headGeo = new THREE.BoxGeometry(8.8, 5.6, 10.2);
    // Merged twin heavy Imperial turbolaser barrels per turret head (offset +/- 2.4 m on X, extending +14 m along +Z)
    const barrelL = new THREE.CylinderGeometry(0.85, 1.15, 15.5, 6).rotateX(Math.PI / 2).translate(-2.3, 0.5, 9.8);
    const barrelR = new THREE.CylinderGeometry(0.85, 1.15, 15.5, 6).rotateX(Math.PI / 2).translate(2.3, 0.5, 9.8);
    const mergedBarrels = mergeGeometries([barrelL, barrelR], false);
    const barrelGeo = mergedBarrels ?? barrelL;

    const baseInst = new THREE.InstancedMesh(baseGeo, steelDark, turretCount);
    const headInst = new THREE.InstancedMesh(headGeo, steelLight, turretCount);
    const barrelInst = new THREE.InstancedMesh(barrelGeo, steelMid, turretCount);
    baseInst.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    headInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    barrelInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    baseInst.frustumCulled = false;
    headInst.frustumCulled = false;
    barrelInst.frustumCulled = false;
    exRoot.add(baseInst, headInst, barrelInst);
    this.endorTurretBaseInst = baseInst;
    this.endorTurretHeadInst = headInst;
    this.endorTurretBarrelInst = barrelInst;

    const muzzleMatShared = new THREE.SpriteMaterial({
      map: getBeaconTexture(),
      color: 0x4cff72,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    for (let i = 0; i < turretCount; i++) {
      const [clusterIdx, rx, ry, rz] = turretSpecs[i];
      const localPos = new THREE.Vector3(rx * exScale, ry * exScale + 2.6, rz * exScale);
      const spr = new THREE.Sprite(muzzleMatShared);
      spr.scale.set(22, 22, 1);
      spr.position.copy(localPos).add(new THREE.Vector3(0, 6, 0));
      spr.visible = false;
      exRoot.add(spr);

      this.endorTurrets.push({
        clusterIdx,
        localPos,
        yaw: 0,
        pitch: 0.28,
        fireCD: 0.2 + (i % 9) * 0.24,
        flashT: 0,
        flashSprite: spr,
        alive: true,
      });
    }
    this.syncEndorTurretInstances();

    // 4 Destructible Turbolaser Battery Control Clusters (destroying a cluster silences its 9 turrets!)
    const clusterMeta: { id: string; name: string; rx: number; ry: number; rz: number }[] = [
      { id: 'endor-battery-bow', name: 'Executor Bow Turbolaser Battery', rx: 0, ry: 3.8, rz: 205 },
      { id: 'endor-battery-port', name: 'Executor Port Flank Battery', rx: -54, ry: 2.6, rz: -55 },
      { id: 'endor-battery-stbd', name: 'Executor Starboard Flank Battery', rx: 54, ry: 2.6, rz: -55 },
      { id: 'endor-battery-spine', name: 'Executor Cityscape Turbolaser Battery', rx: 0, ry: 18.2, rz: -115 },
    ];
    for (let ci = 0; ci < clusterMeta.length; ci++) {
      const cm = clusterMeta[ci];
      const localP = new THREE.Vector3(cm.rx * exScale, cm.ry * exScale + 12, cm.rz * exScale);
      const worldP = localP.clone().add(exBase);
      const batGrp = new THREE.Group();
      batGrp.position.copy(localP);
      const bunker = new THREE.Mesh(new THREE.CylinderGeometry(14, 18, 12, 8), steelDark);
      const batGlowMat = new THREE.MeshBasicMaterial({ color: 0x3eff72 });
      const batBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(10.5, 1), batGlowMat);
      batBeacon.position.y = 11;
      const batRing = new THREE.Mesh(new THREE.TorusGeometry(19, 2.2, 6, 20).rotateX(Math.PI / 2), batGlowMat);
      batRing.position.y = 9;
      batGrp.add(bunker, batBeacon, batRing);
      exRoot.add(batGrp);

      const clusterIdx = ci;
      const batObj = this.createObjective(
        'endor_executor',
        cm.id,
        cm.name,
        'empire',
        worldP.clone().add(new THREE.Vector3(0, 10, 0)),
        48,
        420,
        batGrp,
        [batBeacon, batRing],
        [batGlowMat],
        () => {
          // Silence all 9 turrets in this cluster in dramatic chained bursts!
          for (let ti = 0; ti < this.endorTurrets.length; ti++) {
            const t = this.endorTurrets[ti];
            if (t.clusterIdx !== clusterIdx || !t.alive) continue;
            t.alive = false;
            t.flashSprite.visible = false;
            if (this.endorExecutorRoot) {
              _v6.copy(t.localPos).applyMatrix4(this.endorExecutorRoot.matrixWorld);
              this.game.fx.explosion(_v6, 1.55);
              this.game.fx.burst(_v6, 0x4cff72, 16, 18, { life: 0.7, gravity: 0, drag: 1.4 });
            }
          }
          this.syncEndorTurretInstances();
        },
        'gcw',
        5,
      );
      this.endorBatteryObjs.push(batObj);
    }

    // 4. Twin Destructible Bridge Deflector Shield Generator Domes + Shielded Command Bridge
    // Measured bridge crown at raw GLB y=25.64, z=-193.8 -> mounted prominently on armored stalks at local x=+/-16.8, y=89.5, z=-625
    const domeSpecs: { id: string; name: string; side: -1 | 1 }[] = [
      { id: 'endor-shield-port', name: 'Port Bridge Shield Generator Dome', side: -1 },
      { id: 'endor-shield-stbd', name: 'Starboard Bridge Shield Generator Dome', side: 1 },
    ];
    for (let di = 0; di < domeSpecs.length; di++) {
      const ds = domeSpecs[di];
      const domeLocal = new THREE.Vector3(ds.side * 5.4 * exScale, 28.0 * exScale, -194.2 * exScale);
      const domeWorld = domeLocal.clone().add(exBase);
      const domeGrp = new THREE.Group();
      domeGrp.position.copy(domeLocal);

      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.4, 15, 10), steelDark);
      stalk.position.y = -11;
      const domeSphere = new THREE.Mesh(new THREE.IcosahedronGeometry(10.8, 1), domeMetal);
      const domeCoreMat = new THREE.MeshBasicMaterial({ color: 0x52f2ff });
      const domeEquat = new THREE.Mesh(new THREE.TorusGeometry(11.4, 1.2, 6, 20).rotateX(Math.PI / 2), domeCoreMat);

      // Glowing cyan geodesic deflector cage around each shield generator dome
      const cageMat = new THREE.MeshBasicMaterial({
        color: 0x4ef2ff,
        wireframe: true,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const cageMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(14.6, 1), cageMat);
      domeGrp.add(stalk, domeSphere, domeEquat, cageMesh);
      exRoot.add(domeGrp);

      this.endorShieldDomeCages.push(cageMesh);
      this.endorShieldDomeCageMats.push(cageMat);

      const domeObj = this.createObjective(
        'endor_executor',
        ds.id,
        ds.name,
        'empire',
        domeWorld,
        28,
        460,
        domeGrp,
        [domeSphere, domeEquat, cageMesh],
        [domeCoreMat, cageMat],
        () => {
          this.onEndorShieldDomeDestroyed();
        },
        'gcw',
        7,
      );
      this.endorShieldDomeObjs.push(domeObj);
    }

    // Executor Command Bridge target at exact measured ReflectiveGlass viewport (0, 23.08, -192.4)
    const bridgeLocal = new THREE.Vector3(0, 23.1 * exScale, -191.6 * exScale);
    const bridgeWorld = bridgeLocal.clone().add(exBase);
    const bridgeGrp = new THREE.Group();
    bridgeGrp.position.copy(bridgeLocal);

    // Invulnerable cyan deflector shield bubble protecting the Command Bridge until BOTH Shield Domes are destroyed
    const bridgeShieldMat = new THREE.MeshBasicMaterial({
      color: 0x4ef2ff,
      transparent: true,
      opacity: 0.34,
      wireframe: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const bridgeShieldMesh = new THREE.Mesh(new THREE.SphereGeometry(28, 18, 12), bridgeShieldMat);
    bridgeShieldMesh.scale.set(1.25, 0.72, 0.95);
    bridgeGrp.add(bridgeShieldMesh);
    this.endorBridgeShieldMesh = bridgeShieldMesh;
    this.endorBridgeShieldMat = bridgeShieldMat;

    // Red vulnerability beacon rings (hidden while bridge shields hold; ignite dramatically once both domes fall!)
    const vulnGrp = new THREE.Group();
    const vulnMat = new THREE.MeshBasicMaterial({
      color: 0xff3b28,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const vulnRingA = new THREE.Mesh(new THREE.TorusGeometry(22, 2.4, 8, 28), vulnMat);
    const vulnRingB = new THREE.Mesh(new THREE.TorusGeometry(28, 1.8, 8, 28).rotateX(Math.PI / 2), vulnMat);
    const vulnCore = new THREE.Mesh(new THREE.SphereGeometry(8.5, 12, 10), vulnMat);
    vulnGrp.add(vulnRingA, vulnRingB, vulnCore);
    vulnGrp.visible = false;
    bridgeGrp.add(vulnGrp);
    this.endorBridgeVulnGroup = vulnGrp;
    this.endorBridgeVulnMat = vulnMat;

    exRoot.add(bridgeGrp);

    this.endorBridgeObj = this.createObjective(
      'endor_executor',
      'endor-executor-bridge',
      'Executor Command Bridge',
      'empire',
      bridgeWorld,
      34,
      950,
      bridgeGrp,
      [vulnRingA, vulnRingB, vulnCore],
      [vulnMat],
      () => {
        this.triggerEndorExecutorDeath();
      },
      'gcw',
      28,
    );

    // 5. Canonical Battle of Endor Capital Fleets (ISD Chimaera & Accuser vs MC80 Home One, Liberty, Nebulon-B Redemption, MC40, GR-75)
    const spawnEndorFleetShip = (
      modelKey: 'isd' | 'homeone' | 'nebulonb' | 'mc40' | 'gr75',
      label: string,
      faction: AssaultFaction,
      scale: number,
      x: number,
      y: number,
      z: number,
      yaw: number,
      engineColor: number,
      withObj: boolean,
      ticketVal: number,
      hp: number,
    ) => {
      const cg = new THREE.Group();
      cg.name = `endor-ship-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      cg.position.set(x, y, z);
      cg.rotation.y = yaw;
      cg.scale.setScalar(scale);

      const mdl = cloneFotgSafe(modelKey);
      if (mdl) {
        cg.add(mdl);
        attachCapitalEngineGlows(mdl, modelKey, { color: engineColor, lite: isMob, flareScale: 3.4 });
      } else {
        const fb = new THREE.Mesh(new THREE.ConeGeometry(46, 210, 4).rotateX(Math.PI / 2), steelLight);
        fb.scale.set(1, 0.25, 1);
        cg.add(fb);
      }

      g.add(cg);
      cg.updateMatrixWorld(true);
      this.registerFittedShipColliders('endor_executor', cg, yaw, 'gcw', modelKey === 'isd' ? 10 : 8);

      if (faction === 'alliance') this.endorRebelShipPos.push(new THREE.Vector3(x, y, z));
      else this.endorImperialEscortPos.push(new THREE.Vector3(x, y, z));

      if (withObj) {
        const localBridge =
          modelKey === 'isd'
            ? new THREE.Vector3(0, 42, -74)
            : modelKey === 'homeone'
              ? new THREE.Vector3(0, 30, -24)
              : new THREE.Vector3(0, 14, -18);
        const worldBridge = localBridge.applyMatrix4(cg.matrixWorld);
        const objGrp = new THREE.Group();
        objGrp.position.copy(worldBridge);
        const objGlow = new THREE.MeshBasicMaterial({ color: faction === 'empire' ? 0xff463c : 0x56ecff });
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(13, 10, 8), objGlow);
        objGrp.add(beacon);
        g.add(objGrp);

        this.createObjective(
          'endor_executor',
          `endor-fleet-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          `${label} Command Bridge`,
          faction,
          worldBridge,
          42,
          hp,
          objGrp,
          [beacon],
          [objGlow],
          undefined,
          'gcw',
          ticketVal,
        );
      }
    };

    // Imperial Escort Star Destroyers flanking the Executor
    spawnEndorFleetShip('isd', 'ISD Chimaera', 'empire', 1.55, 890, 125, -490, -0.18, 0x70dcff, true, 8, 440);
    spawnEndorFleetShip('isd', 'ISD Accuser', 'empire', 1.55, -910, 95, -530, 0.20, 0x70dcff, true, 8, 440);

    // Imperial Gozanti cruisers & Sentinel patrol craft screening the Executor flanks
    this.spawnAmbientPatrolCraft(g, 'endor_executor', 'gcw', 'gozanti', 1.5, -580, 195, -180, 260, 420, 0.14, 0.4);
    this.spawnAmbientPatrolCraft(g, 'endor_executor', 'gcw', 'gozanti', 1.5, 600, 165, -240, 240, 400, -0.13, 2.2);
    this.spawnAmbientPatrolCraft(g, 'endor_executor', 'gcw', 'sentinel_shuttle', 1.4, 340, 290, -520, 320, 260, 0.19, 1.1);

    // Rebel Alliance Battleline facing the Executor across +Z
    spawnEndorFleetShip('homeone', 'MC80 Home One', 'alliance', 1.78, -440, 140, 1520, Math.PI - 0.14, 0x5ae2ff, true, 10, 520);
    spawnEndorFleetShip('homeone', 'MC80 Liberty', 'alliance', 1.62, 780, 185, 1380, Math.PI + 0.24, 0x5ae2ff, true, 8, 460);
    spawnEndorFleetShip('nebulonb', 'Nebulon-B Redemption', 'alliance', 1.52, 130, 45, 1680, Math.PI + 0.08, 0x70e8ff, true, 5, 320);
    spawnEndorFleetShip('mc40', 'MC40 Defiance', 'alliance', 1.48, -980, 60, 1180, Math.PI - 0.34, 0x60dcff, true, 5, 340);
    spawnEndorFleetShip('gr75', 'GR-75 Rebel Transport 1', 'alliance', 1.65, -690, -35, 1740, Math.PI - 0.12, 0xffaa44, false, 0, 200);
    spawnEndorFleetShip('gr75', 'GR-75 Rebel Transport 2', 'alliance', 1.65, 480, -20, 1790, Math.PI + 0.14, 0xffaa44, false, 0, 200);
  }

  private flashEndorShieldDome(objId: string): void {
    const idx = objId === 'endor-shield-port' ? 0 : 1;
    const mat = this.endorShieldDomeCageMats[idx];
    if (mat) {
      mat.color.setHex(0xffffff);
      mat.opacity = 1.0;
    }
  }

  private onEndorBridgeShieldDeflect(hitPos: THREE.Vector3, isMissile: boolean): void {
    this.endorBridgeShieldFlashT = 0.42;
    if (this.endorBridgeShieldMat) {
      this.endorBridgeShieldMat.color.setHex(0xd8ffff);
      this.endorBridgeShieldMat.opacity = 0.88;
    }
    this.game.fx.burst(hitPos, 0x58f4ff, isMissile ? 28 : 14, 15, { life: 0.34, gravity: 0 });
    this.game.fx.flash(hitPos, 0x6ef6ff, isMissile ? 9.0 : 4.5, 0.18);
    if (this.endorBridgeShieldToastCD <= 0) {
      this.endorBridgeShieldToastCD = 2.8;
      this.game.hud?.toast('DESTROY BRIDGE SHIELD DOMES FIRST!', '#66f0ff');
    }
  }

  private onEndorShieldDomeDestroyed(): void {
    const rem = this.endorShieldDomeObjs.filter((d) => d.alive).length;
    if (rem > 0) {
      this.game.hud?.toast('1 BRIDGE SHIELD DOME DESTROYED - 1 DOME REMAINING!', '#68f2ff');
      return;
    }
    // BOTH Shield Domes destroyed -> collapse Command Bridge deflector shield & expose bridge weak point!
    if (this.endorBridgeShieldMesh) this.endorBridgeShieldMesh.visible = false;
    if (this.endorBridgeVulnGroup) this.endorBridgeVulnGroup.visible = true;
    if (this.endorBridgeObj) {
      this.game.fx.burst(this.endorBridgeObj.pos, 0x58f2ff, 65, 36, { life: 1.0, gravity: 0, drag: 1.3 });
      this.game.fx.flash(this.endorBridgeObj.pos, 0x80f8ff, 34, 0.55);
    }
    this.game.hud?.flare('#66f4ff', 0.85, 0.5, 0.45, 0.72);
    this.game.hud?.toast('BRIDGE SHIELDS COLLAPSED - STRIKE EXECUTOR COMMAND BRIDGE!', '#ff5c48');
    this.rebuildTargets();
  }

  private triggerEndorExecutorDeath(): void {
    if (this.endorExecutorDying) return;
    this.endorExecutorDying = true;
    this.endorExecutorDeathT = 0;
    this.endorExecutorBlastAcc = 0;
    this.endorExecutorSmokeAcc = 0;
    if (this.endorBridgeVulnGroup) this.endorBridgeVulnGroup.visible = false;
    // Silence all remaining Executor turbolaser batteries as power fails across the 2.3 km hull!
    for (let i = 0; i < this.endorTurrets.length; i++) {
      this.endorTurrets[i].alive = false;
      this.endorTurrets[i].flashSprite.visible = false;
    }
    this.syncEndorTurretInstances();
    if (this.endorBridgeObj) {
      this.game.fx.explosion(this.endorBridgeObj.pos, 6.2);
      this.game.fx.flash(this.endorBridgeObj.pos, 0xffaa42, 65, 0.95);
      this.game.debris?.burst(this.endorBridgeObj.pos, 22, 3.2, 85);
    }
    this.game.hud?.flare('#ff9438', 0.95, 0.5, 0.46, 0.95);
    this.game.hud?.toast('EXECUTOR COMMAND BRIDGE SHATTERED - SUPER STAR DESTROYER GOING DOWN!', '#ffd84f');
  }

  private syncEndorTurretInstances(): void {
    const baseInst = this.endorTurretBaseInst;
    const headInst = this.endorTurretHeadInst;
    const barrelInst = this.endorTurretBarrelInst;
    if (!baseInst || !headInst || !barrelInst) return;

    for (let i = 0; i < this.endorTurrets.length; i++) {
      const t = this.endorTurrets[i];
      const sc = t.alive ? 1 : 0.001;
      _wA.set(sc, sc, sc);
      _q1.identity();
      _m4.compose(t.localPos, _q1, _wA);
      baseInst.setMatrixAt(i, _m4);

      _wB.set(t.localPos.x, t.localPos.y + 4.4, t.localPos.z);
      _q1.setFromAxisAngle(_upAxis, t.yaw);
      _m4.compose(_wB, _q1, _wA);
      headInst.setMatrixAt(i, _m4);

      _q2.setFromAxisAngle(_wC.set(1, 0, 0), -t.pitch);
      _q1.multiply(_q2);
      _m4.compose(_wB, _q1, _wA);
      barrelInst.setMatrixAt(i, _m4);
    }
    baseInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    barrelInst.instanceMatrix.needsUpdate = true;
  }

  private updateEndorExecutor(dt: number): void {
    if (this.endorSkyboxGroup) {
      this.endorSkyboxGroup.position.copy(this.game.camera.position);
    }

    // 1. Decay shield dome hit flashes & bridge deflector pulse
    this.endorBridgeShieldToastCD = Math.max(0, this.endorBridgeShieldToastCD - dt);
    if (this.endorBridgeShieldFlashT > 0) {
      this.endorBridgeShieldFlashT = Math.max(0, this.endorBridgeShieldFlashT - dt);
    }
    if (this.endorBridgeShieldMat && this.endorBridgeShieldMesh?.visible) {
      const k = this.endorBridgeShieldFlashT / 0.42;
      _cA.setHex(0x4ef2ff).lerp(_cB.setHex(0xffffff), k);
      this.endorBridgeShieldMat.color.copy(_cA);
      this.endorBridgeShieldMat.opacity = 0.28 + Math.sin(this.elapsed * 4.2) * 0.06 + k * 0.52;
    }
    for (let i = 0; i < this.endorShieldDomeCageMats.length; i++) {
      const mat = this.endorShieldDomeCageMats[i];
      _cA.setHex(0x4ef2ff);
      mat.color.lerp(_cA, Math.min(1, dt * 6));
      mat.opacity = lerp(mat.opacity, 0.66 + Math.sin(this.elapsed * 3.8 + i) * 0.12, Math.min(1, dt * 6));
    }
    if (this.endorBridgeVulnGroup?.visible && this.endorBridgeVulnMat) {
      this.endorBridgeVulnGroup.rotation.y += dt * 1.4;
      const pulse = 0.55 + 0.45 * Math.sin(this.elapsed * 7.5);
      this.endorBridgeVulnMat.opacity = 0.48 + pulse * 0.50;
      const s = 0.92 + pulse * 0.22;
      this.endorBridgeVulnGroup.scale.setScalar(s);
    }

    // 2. Periodic Death Star II Emerald-Green Superlaser Test Beam in the distant skybox (ZERO dynamic lights!)
    this.endorDsBeamT -= dt;
    if (this.endorDsBeamState === 'idle') {
      if (this.endorDsBeamT <= 0) {
        this.endorDsBeamState = 'charge';
        this.endorDsBeamT = 1.65;
        this.endorDsBeamDur = 1.65;
        if (this.endorDsChargeSprite) this.endorDsChargeSprite.visible = true;
      }
    } else if (this.endorDsBeamState === 'charge') {
      const p = clamp(1 - this.endorDsBeamT / Math.max(0.01, this.endorDsBeamDur), 0, 1);
      if (this.endorDsChargeSprite) {
        const sc = 220 + p * 680;
        this.endorDsChargeSprite.scale.set(sc, sc, 1);
      }
      if (this.endorDsBeamT <= 0) {
        this.endorDsBeamState = 'fire';
        this.endorDsBeamT = 2.35;
        this.endorDsBeamDur = 2.35;
        if (this.endorDsBeamGroup) this.endorDsBeamGroup.visible = true;
      }
    } else if (this.endorDsBeamState === 'fire') {
      const rem = clamp(this.endorDsBeamT / Math.max(0.01, this.endorDsBeamDur), 0, 1);
      const fade = rem < 0.28 ? rem / 0.28 : 1.0;
      if (this.endorDsBeamMat) this.endorDsBeamMat.opacity = 0.94 * fade;
      if (this.endorDsChargeSprite) {
        const sc = (780 + Math.sin(this.elapsed * 32) * 90) * fade;
        this.endorDsChargeSprite.scale.set(sc, sc, 1);
      }
      if (this.endorDsBeamT <= 0) {
        this.endorDsBeamState = 'idle';
        this.endorDsBeamT = 11.5 + this.rnd() * 5.0;
        if (this.endorDsBeamGroup) this.endorDsBeamGroup.visible = false;
        if (this.endorDsChargeSprite) this.endorDsChargeSprite.visible = false;
      }
    }

    // 3. Return-of-the-Jedi Super Star Destroyer Death Sequence (stern-to-bow chain explosions & dramatic nose-heavy roll & plunge!)
    if (this.endorExecutorDying && this.endorExecutorRoot) {
      this.endorExecutorDeathT += dt;
      const p = clamp(this.endorExecutorDeathT / 14.0, 0, 1);
      const ease = p * p * (3 - 2 * p);
      // Dramatic ~0.38 rad roll + nose-down pitch + plunging descent toward the Forest Moon horizon
      this.endorExecutorRoot.rotation.z = ease * 0.38;
      this.endorExecutorRoot.rotation.x = ease * 0.24;
      this.endorExecutorRoot.position.set(
        this.endorExecutorBasePos.x - ease * 110,
        this.endorExecutorBasePos.y - ease * 420,
        this.endorExecutorBasePos.z + ease * 185,
      );
      this.endorExecutorRoot.updateMatrixWorld(true);

      this.endorExecutorBlastAcc += dt;
      if (this.endorExecutorDeathT < 13.5 && this.endorExecutorBlastAcc >= 0.24) {
        this.endorExecutorBlastAcc = 0;
        // Sweep stern (-240) -> bow (+300) in raw GLB coordinates
        const sweepZ = lerp(-240, 300, clamp(this.endorExecutorDeathT / 11.5, 0, 1)) + (this.rnd() - 0.5) * 85;
        const sweepX = (this.rnd() - 0.5) * 84;
        const sweepY = 4 + this.rnd() * 18;
        _v1.set(sweepX * this.endorExecutorScale, sweepY * this.endorExecutorScale, sweepZ * this.endorExecutorScale)
          .applyMatrix4(this.endorExecutorRoot.matrixWorld);
        this.game.fx.explosion(_v1, 2.8 + this.rnd() * 2.4);
        this.game.fx.flash(_v1, 0xffaa44, 34, 0.42);
        this.game.fx.burst(_v1, 0xff7824, 36, 28, { life: 1.25, gravity: 0, drag: 1.1 });
        if (this.rnd() < 0.45) {
          this.game.debris?.burst(_v1, 6, 2.4, 62);
        }
        if (this.rnd() < 0.55) {
          this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.6, _v1) : this.game.audio.explosion(_v1);
        }
      }

      this.endorExecutorSmokeAcc += dt;
      if (this.endorExecutorSmokeAcc >= 0.16) {
        this.endorExecutorSmokeAcc = 0;
        _v2.set((this.rnd() - 0.5) * 48, 22 * this.endorExecutorScale, -192 * this.endorExecutorScale)
          .applyMatrix4(this.endorExecutorRoot.matrixWorld);
        this.game.fx.burst(_v2, 0x2a2420, 14, 18, { life: 2.2, gravity: 0, drag: 0.7 });
      }
      return;
    }

    // 4. 36 Actively Tracking & Firing Green Imperial Turbolaser Turrets along the Executor Hull
    this.endorTurboAudioCD = Math.max(0, this.endorTurboAudioCD - dt);
    const playerShip = this.game.activeShip;
    const playerPos = playerShip?.pos;
    const playerIsRebel = this.playerFaction === 'alliance' && playerShip?.state === 'flying';
    let turretPoseChanged = false;

    for (let i = 0; i < this.endorTurrets.length; i++) {
      const t = this.endorTurrets[i];
      if (!t.alive) continue;

      if (t.flashT > 0) {
        t.flashT -= dt;
        if (t.flashT <= 0) {
          t.flashSprite.visible = false;
        }
      }

      t.fireCD -= dt;
      if (t.fireCD > 0) continue;

      t.fireCD = (this.game.isMobileGraphics ? 1.55 : 0.92) + this.rnd() * 0.95;

      // World position of this turret emplacement
      _v1.copy(t.localPos).add(this.endorExecutorBasePos);
      _v1.y += 5.5;

      // Pick nearest Rebel starfighter (or player Rebel ship, or Rebel cruiser fallback)
      let hasTarget = false;
      let bestDistSq = 1550 * 1550;
      if (playerIsRebel && playerPos) {
        const dSq = playerPos.distanceToSquared(_v1);
        if (dSq < bestDistSq && this.rnd() < 0.55) {
          bestDistSq = dSq;
          _v2.copy(playerPos);
          hasTarget = true;
        }
      }
      if (!hasTarget) {
        for (let fi = 0; fi < this.fighters.length; fi++) {
          const f = this.fighters[fi];
          if (!f.alive || !f.slotActive || f.faction !== 'alliance') continue;
          const dSq = f.pos.distanceToSquared(_v1);
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            _v2.copy(f.pos);
            hasTarget = true;
          }
        }
      }
      if (!hasTarget && this.endorRebelShipPos.length > 0) {
        const rc = this.endorRebelShipPos[i % this.endorRebelShipPos.length];
        _v2.set(
          rc.x + (this.rnd() - 0.5) * 260,
          rc.y + (this.rnd() - 0.5) * 90,
          rc.z + (this.rnd() - 0.5) * 260,
        );
        hasTarget = true;
      }
      if (!hasTarget) continue;

      // Aim vector with cinematic spread so the Executor airspace fills with dense emerald green flak & bolts!
      _v3.copy(_v2)
        .add(_v4.set((this.rnd() - 0.5) * 78, (this.rnd() - 0.5) * 52, (this.rnd() - 0.5) * 78))
        .sub(_v1);
      const dist = _v3.length();
      if (dist < 25) continue;

      t.yaw = Math.atan2(_v3.x, _v3.z);
      const horiz = Math.max(1, Math.hypot(_v3.x, _v3.z));
      t.pitch = clamp(Math.atan2(_v3.y, horiz), 0.04, 1.18);
      turretPoseChanged = true;

      // Muzzle flash sprite right at barrel tip (ZERO dynamic lights!)
      const cosP = Math.cos(t.pitch);
      _wD.set(Math.sin(t.yaw) * cosP, Math.sin(t.pitch), Math.cos(t.yaw) * cosP);
      t.flashSprite.position.copy(t.localPos).add(_wC.set(_wD.x * 16.5, 5.2 + _wD.y * 16.5, _wD.z * 16.5));
      t.flashSprite.visible = true;
      t.flashT = 0.095;

      const boltSpd = 690;
      _v3.divideScalar(dist).multiplyScalar(boltSpd);
      _v5.copy(_v1).addScaledVector(_wD, 16.5);
      // Heavy emerald-green Imperial turbolaser bolt (0x42ff66)
      this.spawnVisualBolt(_v5, _v3, 'empire', true, 5, 0x42ff66, Math.min(3.4, dist / boltSpd), 38, 4.4);

      // Periodic green Imperial flak bursts in Executor airspace for Return-of-the-Jedi cinema
      if (this.rnd() < 0.14) {
        const flakD = Math.min(dist * 0.72, 420 + this.rnd() * 380);
        _v6.copy(_v5).addScaledVector(_wD, flakD);
        this.game.fx.burst(_v6, 0x42ff66, 12, 18, { life: 0.45, gravity: 0, drag: 1.8 });
        this.game.fx.flash(_v6, 0x58ff84, 16, 0.16);
      }

      if (this.endorTurboAudioCD <= 0 && playerPos && _v1.distanceToSquared(playerPos) < 950 * 950) {
        this.endorTurboAudioCD = 0.28 + this.rnd() * 0.22;
        this.extAudio.turbolaser?.(_v1);
      }
    }

    if (turretPoseChanged) {
      this.syncEndorTurretInstances();
    }

    // 5. Capital Ship Broadsides (ISD Chimaera / Accuser & Executor vs MC80 Home One / Liberty / Nebulon-B / MC40)
    this.endorBroadsideCD -= dt;
    if (this.endorBroadsideCD <= 0 && this.endorRebelShipPos.length > 0 && this.endorImperialEscortPos.length > 0) {
      this.endorBroadsideCD = this.game.isMobileGraphics ? 0.18 : 0.085 + this.rnd() * 0.075;
      const salvo = this.rnd() < 0.55 ? 3 : 2;
      for (let s = 0; s < salvo; s++) {
        const imperialFiring = this.rnd() < 0.52;
        const impSrc =
          this.rnd() < 0.45
            ? this.endorExecutorBasePos
            : this.endorImperialEscortPos[Math.floor(this.rnd() * this.endorImperialEscortPos.length)];
        const rebSrc = this.endorRebelShipPos[Math.floor(this.rnd() * this.endorRebelShipPos.length)];
        const src = imperialFiring ? impSrc : rebSrc;
        const dst = imperialFiring ? rebSrc : impSrc;
        const srcSpread = src === this.endorExecutorBasePos ? 640 : 210;
        const dstSpread = dst === this.endorExecutorBasePos ? 640 : 210;
        _v1.set(
          src.x + (this.rnd() - 0.5) * srcSpread,
          src.y + (this.rnd() - 0.5) * 95,
          src.z + (this.rnd() - 0.5) * srcSpread,
        );
        _v2.set(
          dst.x + (this.rnd() - 0.5) * dstSpread,
          dst.y + (this.rnd() - 0.5) * 95,
          dst.z + (this.rnd() - 0.5) * dstSpread,
        ).sub(_v1);
        const dist = _v2.length();
        const spd = 760;
        _v2.divideScalar(Math.max(1, dist)).multiplyScalar(spd);
        const col = imperialFiring ? 0x42ff66 : 0xff3b2c;
        this.spawnVisualBolt(_v1, _v2, imperialFiring ? 'empire' : 'alliance', true, 0, col, Math.min(4.2, dist / spd), 44, 5.2);
      }
    }
  }

  // ==========================================================================
  // Player Flight Boundary, Wave-Skim Water FX, Snow Kick & Hull Collision
  // ==========================================================================

  private updatePlayerFlightFX(dt: number): void {
    const ship = this.game.activeShip;
    if (ship?.towing) return; // the tow-cable autopilot keeps its own clearance
    if (!ship || ship.state !== 'flying') {
      this.waterSprayIntensity = Math.max(0, this.waterSprayIntensity - dt * 4);
      this.extAudio.waterSkim?.(this.waterSprayIntensity);
      return;
    }

    const px = ship.pos.x;
    const py = ship.pos.y;
    const pz = ship.pos.z;

    // 0. Death Star Equatorial Trench gentle wall-guidance cushion (|x| > DS_TRENCH_HALF_W-3 && y < 0 pushes gently inward!)
    if (this.mapId === 'death_star' && py < 0) {
      const absX = Math.abs(px);
      if (absX > DS_TRENCH_HALF_W - 3.5 && absX < DS_TRENCH_HALF_W + 14) {
        const sign = px >= 0 ? 1 : -1;
        ship.pos.x = lerp(px, sign * (DS_TRENCH_HALF_W - 4.2), Math.min(1, dt * 16));
        if (absX > DS_TRENCH_HALF_W - 1.8) {
          ship.pos.x = sign * (DS_TRENCH_HALF_W - 3.4);
        }
        if (this.rnd() < 0.25) {
          _v3.set(sign * (DS_TRENCH_HALF_W - 0.8), py, pz);
          this.game.fx.burst(_v3, 0xffc864, 4, 8, { life: 0.22, gravity: 0 });
        }
      }
      if (py < DS_TRENCH_DEPTH + 3.2 && Math.abs(ship.pos.x) < DS_TRENCH_HALF_W - 2 && ship.forward.y > -0.45) {
        ship.pos.y = lerp(py, DS_TRENCH_DEPTH + 4.0, Math.min(1, dt * 10));
      }
    }

    // 0b. Planet-spanning Scarif deflector shield (blocks descending through OR around the Shield Gate until blown up!)
    if (this.enforcePlanetaryShield(ship, dt)) {
      return;
    }

    // 1. Map hull/structure collision push-out for player ship
    const push = this.shipCollision(ship.pos, 3.4);
    if (push) {
      ship.pos.add(push.multiplyScalar(1.35));
      ship.speed = Math.max(32, ship.speed * 0.55);
      ship.damage(16);
      this.game.fx.burst(ship.pos, 0x80dcff, 18, 12, { life: 0.34, gravity: 0 });
      this.game.input?.rumble(180, 0.55, 0.72);
    }

    // 2. Soft arena boundary pull-back & altitude guidance
    const radial = Math.hypot(px, pz);
    const maxRadial =
      this.mapId === 'lucrehulk_dock'
        ? 3800
        : this.mapId === 'endor_executor'
          ? 3200
          : this.mapId === 'scarif'
            ? 3400
            : this.mapId === 'death_star'
              ? 2150
              : this.mapId === 'coruscant'
                ? 1850
                : this.mapId === 'hoth'
                  ? 1750
                  : this.mapId === 'geonosis'
                    ? 1550
                    : this.mapId === 'cloud_city'
                      ? 1350
                      : 1020;
    if (radial > maxRadial) {
      _v1.set(-px, 0, -pz).normalize();
      _m4.lookAt(_v2.set(0, 0, 0), _v1.negate(), _upAxis);
      ship.q.slerp(_q1.setFromRotationMatrix(_m4), 1 - Math.exp(-2.2 * dt));
      if (this.rnd() < 0.015) {
        this.game.hud?.toast('Returning to combat zone', '#ffb060');
      }
    }
    const maxAlt = this.mapId === 'scarif' ? 3750 : this.mapId === 'lucrehulk_dock' ? 2600 : this.mapId === 'endor_executor' ? 2200 : this.mapId === 'death_star' ? 920 : this.mapId === 'hoth' ? 780 : 680;
    if (this.mapId === 'coruscant' || this.mapId === 'lucrehulk_dock' || this.mapId === 'endor_executor') {
      const minFloorY = this.mapId === 'lucrehulk_dock' || this.mapId === 'endor_executor' ? -1200 : -220;
      if (py < minFloorY) {
        ship.pos.y = lerp(py, minFloorY + 5, Math.min(1, dt * 3));
      } else if (py > maxAlt) {
        ship.pos.y = lerp(py, maxAlt - 5, Math.min(1, dt * 3));
      }
    } else if (this.mapId === 'cloud_city') {
      // Gentle dense-cloud buoyancy floor in Bespin's lower gas-giant deck + golden cloud-wisp spray!
      if (py < -26) {
        ship.pos.y = lerp(py, -24, Math.min(1, dt * 5.5));
        const fwd = ship.forward;
        if (fwd.y < -0.18) {
          _v5.set(fwd.x, -0.05, fwd.z).normalize();
          _m4.lookAt(_v6.set(0, 0, 0), _v5.negate(), _upAxis);
          ship.q.slerp(_q1.setFromRotationMatrix(_m4), 1 - Math.exp(-5.5 * dt));
        }
        if (this.rnd() < 0.45) {
          _v3.set(px + (this.rnd() - 0.5) * 8, py - 1.2, pz + (this.rnd() - 0.5) * 8);
          this.game.fx.smoke(_v3, null, 1, {
            color: 0xf4b268,
            life: 0.75,
            startSize: 2.2,
            endSize: 7.5,
            opacity: 0.34,
            spread: 4.5,
          });
        }
      } else if (py > maxAlt) {
        ship.pos.y = lerp(py, maxAlt - 5, Math.min(1, dt * 2.5));
      }
    } else if (py > maxAlt) {
      ship.pos.y = lerp(py, maxAlt - 5, Math.min(1, dt * 2.5));
    }

    // 3. Kamino & Scarif Wave-Skim Water Effects
    let targetSpray = 0;
    if (this.mapId === 'kamino' || (this.mapId === 'scarif' && scarifHeightAt(px, pz) <= 0.25)) {
      const waveY = this.mapId === 'kamino' ? kaminoWaveHeight(px, pz, this.elapsed) : 0;
      const alt = py - waveY;
      const skimRange = this.mapId === 'kamino' ? 24 : 18;

      if (alt < skimRange) {
        targetSpray = clamp(1 - alt / skimRange, 0, 1) * clamp(ship.speed / 45, 0.25, 1);

        // Gentle upward buoyancy cushion + massive wave-slice splash when skimming wave crests (< 3.5 m)
        const fwd = ship.forward;
        if (alt < 3.5) {
          if (fwd.y > -0.45) {
            ship.pos.y += (3.5 - alt) * Math.min(1, dt * 9);
          }
          // Dramatic wave-slice splash curtain!
          _v3.set(px, waveY + 0.8, pz);
          const sliceCol = this.mapId === 'scarif' ? 0x8efcf2 : 0xdff6ff;
          this.game.fx.burst(_v3, sliceCol, 16, 18 + ship.speed * 0.14, { life: 0.65, gravity: 15, up: 12, drag: 1.2 });
          this.game.fx.burst(_v3, 0xffffff, 10, 14, { life: 0.48, gravity: 13, up: 10, drag: 1.5 });
        }

        // Billowing white/aqua foam spray plumes & rooster-tail droplets right on the moving wave surface behind wingtips
        this.sprayAcc += dt * (18 + targetSpray * 34);
        const right = _v4.set(-1, 0, 0).applyQuaternion(ship.q);
        const foamCol = this.mapId === 'scarif' ? 0x86f8ec : 0xcceeff;

        while (this.sprayAcc >= 1) {
          this.sprayAcc -= 1;
          for (const side of [-1, 1]) {
            _v3.set(px, waveY + 0.5, pz)
              .addScaledVector(right, side * 4.4)
              .addScaledVector(fwd, -4.5);
            this.game.fx.burst(_v3, foamCol, 4, 8 + targetSpray * 13, {
              life: 0.48 + targetSpray * 0.22,
              gravity: 13,
              up: 6 + targetSpray * 10,
              drag: 1.5,
            });
            this.game.fx.burst(_v3, 0xffffff, 2, 6 + targetSpray * 9, {
              life: 0.36,
              gravity: 11,
              up: 5 + targetSpray * 8,
              drag: 1.8,
            });
          }
        }

        if (targetSpray > 0.22) {
          this.game.input?.rumble(45, targetSpray * 0.18, targetSpray * 0.28);
        }
      }
    }

    this.waterSprayIntensity = lerp(this.waterSprayIntensity, targetSpray, Math.min(1, dt * 8));
    this.extAudio.waterSkim?.(this.waterSprayIntensity);

    // 4. Hoth low-altitude icy snow dust kicks & Geonosis red-ochre sand kicks
    if (this.mapId === 'hoth' || this.mapId === 'geonosis') {
      const groundY = this.mapId === 'geonosis' ? geonosisHeightAt(px, pz) : hothHeightAt(px, pz);
      const alt = py - groundY;
      const maxKickAlt = this.mapId === 'geonosis' ? 26 : 18;
      if (alt < maxKickAlt && alt > 0) {
        const kick = clamp(1 - alt / maxKickAlt, 0, 1);
        this.snowDustAcc += dt * (10 + kick * 24);
        const dustCol = this.mapId === 'geonosis' ? 0xd87a40 : 0xf2f8ff;
        while (this.snowDustAcc >= 1) {
          this.snowDustAcc -= 1;
          _v3.set(px + (this.rnd() - 0.5) * 6, groundY + 0.6, pz + (this.rnd() - 0.5) * 6);
          this.game.fx.burst(_v3, dustCol, 4, 9 + kick * 10, { life: 0.52, gravity: 7, up: 5, drag: 1.9 });
        }
      }
    }
  }

  // ==========================================================================
  // 36-Fighter Era-Locked High-Action AI Dogfight Engine (0.88x Realistic Scale)
  // ==========================================================================

  private buildFighterPool(): void {
    // Cleanly remove previous era's fighters when switching eras
    for (let i = 0; i < this.fighters.length; i++) {
      this.fighters[i].group.removeFromParent();
      this.fighterGroup.remove(this.fighters[i].streak.mesh);
      this.fighters[i].streak.dispose();
    }
    this.fighters.length = 0;

    type FighterSpec = {
      variant: ShipVariant;
      name: string;
      role: 'fighter' | 'bomber';
      hp: number;
      spd: number;
      turn: number;
      delta7Color?: Delta7Color;
    };

    const gcwAllianceSpecs: FighterSpec[] = [
      { variant: asShipVariant('starfighter'), name: 'Red X-Wing', role: 'fighter', hp: 46, spd: 112, turn: 2.75 },
      { variant: asShipVariant('starfighter'), name: 'Blue X-Wing', role: 'fighter', hp: 46, spd: 116, turn: 2.8 },
      { variant: asShipVariant('starfighter'), name: 'Rogue X-Wing', role: 'fighter', hp: 48, spd: 114, turn: 2.75 },
      { variant: asShipVariant('starfighter'), name: 'Vanguard X-Wing', role: 'fighter', hp: 46, spd: 118, turn: 2.85 },
      { variant: asShipVariant('starfighter'), name: 'Phoenix X-Wing', role: 'fighter', hp: 46, spd: 115, turn: 2.8 },
      { variant: asShipVariant('starfighter'), name: 'Red Five X-Wing', role: 'fighter', hp: 48, spd: 120, turn: 2.9 },
      { variant: asShipVariant('awing'), name: 'Green A-Wing', role: 'fighter', hp: 36, spd: 138, turn: 3.35 },
      { variant: asShipVariant('awing'), name: 'Phoenix A-Wing', role: 'fighter', hp: 36, spd: 142, turn: 3.45 },
      { variant: asShipVariant('awing'), name: 'Razor A-Wing', role: 'fighter', hp: 36, spd: 136, turn: 3.3 },
      { variant: asShipVariant('awing'), name: 'A-Wing Interceptor', role: 'fighter', hp: 36, spd: 140, turn: 3.4 },
      { variant: asShipVariant('ywing'), name: 'Gold Y-Wing', role: 'bomber', hp: 64, spd: 86, turn: 2.15 },
      { variant: asShipVariant('bwing'), name: 'Blade B-Wing', role: 'bomber', hp: 68, spd: 92, turn: 2.25 },
      { variant: asShipVariant('uwing'), name: 'Blue U-Wing', role: 'bomber', hp: 66, spd: 94, turn: 2.3 },
      { variant: asShipVariant('ewing'), name: 'Blackmoon E-Wing', role: 'fighter', hp: 50, spd: 128, turn: 3.05 },
      { variant: asShipVariant('bwing'), name: 'Dagger B-Wing', role: 'bomber', hp: 68, spd: 94, turn: 2.25 },
      { variant: asShipVariant('ewing'), name: 'Knave E-Wing', role: 'fighter', hp: 50, spd: 126, turn: 3.0 },
      // Extra 4 Coruscant / Scarif dual-theater fleet wing slots (indices 14..17)
      { variant: asShipVariant('starfighter'), name: 'Red Leader X-Wing', role: 'fighter', hp: 48, spd: 118, turn: 2.85 },
      { variant: asShipVariant('uwing'), name: 'Rogue U-Wing', role: 'bomber', hp: 66, spd: 96, turn: 2.3 },
      { variant: asShipVariant('bwing'), name: 'Blue B-Wing', role: 'bomber', hp: 68, spd: 92, turn: 2.25 },
      { variant: asShipVariant('ywing'), name: 'Gold Leader Y-Wing', role: 'bomber', hp: 66, spd: 90, turn: 2.2 },
    ];

    const gcwEmpireSpecs: FighterSpec[] = [
      { variant: asShipVariant('tie_fighter'), name: 'TIE/ln Fighter', role: 'fighter', hp: 34, spd: 126, turn: 3.1 },
      { variant: asShipVariant('tie_fighter'), name: 'Black Two TIE', role: 'fighter', hp: 34, spd: 128, turn: 3.15 },
      { variant: asShipVariant('tie_fighter'), name: 'Obsidian TIE', role: 'fighter', hp: 34, spd: 124, turn: 3.08 },
      { variant: asShipVariant('tie_interceptor'), name: 'TIE Interceptor', role: 'fighter', hp: 38, spd: 134, turn: 3.25 },
      { variant: asShipVariant('tie_interceptor'), name: '181st TIE Interceptor', role: 'fighter', hp: 40, spd: 140, turn: 3.35 },
      { variant: asShipVariant('tie_interceptor'), name: 'Saber TIE', role: 'fighter', hp: 40, spd: 142, turn: 3.4 },
      { variant: asShipVariant('tie_phantom'), name: 'Sigma TIE Phantom', role: 'fighter', hp: 44, spd: 144, turn: 3.45 },
      { variant: asShipVariant('tie_defender'), name: 'Onyx TIE Defender', role: 'fighter', hp: 56, spd: 148, turn: 3.55 },
      { variant: asShipVariant('tie_avenger'), name: 'Alpha TIE Avenger', role: 'fighter', hp: 48, spd: 142, turn: 3.4 },
      { variant: asShipVariant('tie_bomber'), name: 'Scimitar TIE Bomber', role: 'bomber', hp: 64, spd: 86, turn: 2.15 },
      { variant: asShipVariant('tie_bomber'), name: 'Gamma TIE Bomber', role: 'bomber', hp: 64, spd: 84, turn: 2.1 },
      { variant: asShipVariant('tie_bomber'), name: 'TIE Bomber', role: 'bomber', hp: 62, spd: 88, turn: 2.2 },
      { variant: asShipVariant('tie_bomber'), name: 'Death Star Bomber', role: 'bomber', hp: 64, spd: 86, turn: 2.15 },
      { variant: asShipVariant('lambda'), name: 'Imperial Lambda Shuttle', role: 'bomber', hp: 82, spd: 82, turn: 1.95 },
      // Extra 4 Coruscant fleet wing slots (indices 14..17)
      { variant: asShipVariant('tie_defender'), name: 'Thrawn TIE Defender', role: 'fighter', hp: 58, spd: 150, turn: 3.6 },
      { variant: asShipVariant('tie_avenger'), name: 'Vanguard TIE Avenger', role: 'fighter', hp: 48, spd: 142, turn: 3.4 },
      { variant: asShipVariant('tie_bomber'), name: 'Titan TIE Bomber', role: 'bomber', hp: 66, spd: 90, turn: 2.2 },
      { variant: asShipVariant('tie_bomber'), name: 'Apex TIE Bomber', role: 'bomber', hp: 64, spd: 88, turn: 2.15 },
    ];

    const cwRepublicSpecs: FighterSpec[] = [
      { variant: asShipVariant('arc170'), name: 'Squad Seven ARC-170', role: 'fighter', hp: 58, spd: 114, turn: 2.55 },
      { variant: asShipVariant('arc170'), name: 'Odd Ball ARC-170', role: 'fighter', hp: 60, spd: 116, turn: 2.6 },
      { variant: asShipVariant('vwing'), name: 'Nimbus V-Wing', role: 'fighter', hp: 38, spd: 140, turn: 3.35 },
      { variant: asShipVariant('vwing'), name: 'Vanguard V-Wing', role: 'fighter', hp: 38, spd: 142, turn: 3.45 },
      { variant: asShipVariant('v19'), name: 'Blue Leader V-19', role: 'fighter', hp: 50, spd: 136, turn: 3.25 },
      { variant: asShipVariant('z95'), name: 'Wolfpack Z-95', role: 'fighter', hp: 48, spd: 128, turn: 3.05 },
      { variant: asShipVariant('n1'), name: 'Bravo Leader N-1', role: 'fighter', hp: 42, spd: 144, turn: 3.45 },
      { variant: asShipVariant('v19'), name: 'Gold Squadron V-19', role: 'fighter', hp: 50, spd: 138, turn: 3.3 },
      { variant: asShipVariant('arc170'), name: '212th ARC-170', role: 'fighter', hp: 60, spd: 115, turn: 2.6 },
      { variant: asShipVariant('vwing'), name: 'Red V-Wing', role: 'fighter', hp: 38, spd: 141, turn: 3.4 },
      { variant: asShipVariant('arc170'), name: 'Shadow ARC-170', role: 'bomber', hp: 66, spd: 108, turn: 2.45 },
      { variant: asShipVariant('laat'), name: 'Coruscant Guard LAAT/i', role: 'bomber', hp: 84, spd: 104, turn: 2.25 },
      { variant: asShipVariant('z95'), name: 'Red Z-95 Headhunter', role: 'fighter', hp: 48, spd: 127, turn: 3.0 },
      { variant: asShipVariant('z95'), name: 'Blue Z-95 Headhunter', role: 'fighter', hp: 48, spd: 126, turn: 3.0 },
      // Extra 4 Coruscant fleet wing slots (indices 14..17)
      { variant: asShipVariant('n1'), name: 'Royal Guard N-1', role: 'fighter', hp: 44, spd: 146, turn: 3.5 },
      { variant: asShipVariant('vwing'), name: 'Blade V-Wing', role: 'fighter', hp: 38, spd: 145, turn: 3.45 },
      { variant: asShipVariant('v19'), name: 'Torrent Strike V-19', role: 'fighter', hp: 56, spd: 126, turn: 3.05 },
      { variant: asShipVariant('laat'), name: 'Shock Wing LAAT/i', role: 'bomber', hp: 86, spd: 102, turn: 2.25 },
    ];

    const cwSeparatistSpecs: FighterSpec[] = [
      { variant: asShipVariant('vulture'), name: 'Vulture Droid', role: 'fighter', hp: 36, spd: 136, turn: 3.35 },
      { variant: asShipVariant('tridroid'), name: 'Droid Tri-Fighter', role: 'fighter', hp: 40, spd: 146, turn: 3.55 },
      { variant: asShipVariant('vulture'), name: 'Swarm Vulture One', role: 'fighter', hp: 36, spd: 134, turn: 3.3 },
      { variant: asShipVariant('tridroid'), name: 'Apex Tri-Fighter', role: 'fighter', hp: 42, spd: 148, turn: 3.6 },
      { variant: asShipVariant('vulture'), name: 'DFS Vulture Droid', role: 'fighter', hp: 38, spd: 142, turn: 3.45 },
      { variant: asShipVariant('tridroid'), name: 'Hunter Tri-Fighter', role: 'fighter', hp: 40, spd: 146, turn: 3.55 },
      { variant: asShipVariant('vulture'), name: 'Hunter Vulture', role: 'fighter', hp: 36, spd: 138, turn: 3.35 },
      { variant: asShipVariant('nantex'), name: 'Geonosian Nantex One', role: 'fighter', hp: 38, spd: 148, turn: 3.65 },
      { variant: asShipVariant('nantex'), name: 'Geonosian Nantex Two', role: 'fighter', hp: 38, spd: 146, turn: 3.6 },
      { variant: asShipVariant('hyena'), name: 'CIS Hyena Bomber', role: 'bomber', hp: 62, spd: 112, turn: 2.65 },
      { variant: asShipVariant('hyena'), name: 'Heavy Hyena Droid', role: 'bomber', hp: 64, spd: 110, turn: 2.6 },
      { variant: asShipVariant('hyena'), name: 'Siege Hyena Bomber', role: 'bomber', hp: 64, spd: 112, turn: 2.65 },
      { variant: asShipVariant('cis_shuttle'), name: 'CIS Sheathipede Shuttle', role: 'bomber', hp: 82, spd: 96, turn: 2.15 },
      { variant: asShipVariant('nantex'), name: 'Petranaki Nantex Ace', role: 'fighter', hp: 40, spd: 150, turn: 3.7 },
      // Extra 4 Coruscant fleet wing slots (indices 14..17)
      { variant: asShipVariant('tridroid'), name: 'Coruscant Tri-Fighter', role: 'fighter', hp: 40, spd: 146, turn: 3.55 },
      { variant: asShipVariant('nantex'), name: 'Spire Nantex Ace', role: 'fighter', hp: 40, spd: 149, turn: 3.65 },
      { variant: asShipVariant('hyena'), name: 'Armored Hyena Bomber', role: 'bomber', hp: 66, spd: 112, turn: 2.65 },
      { variant: asShipVariant('hyena'), name: 'Strike Hyena Bomber', role: 'bomber', hp: 64, spd: 112, turn: 2.65 },
    ];

    // Squadron order: consecutive runs of 3, 3, 4, 4, 4 slots fly as one squadron (see SQUADRON_SIZES)
    const pick = (specs: FighterSpec[], order: number[]): FighterSpec[] => order.map((k) => specs[k]);
    let allianceSpecs =
      this.era === 'clone_wars'
        ? pick(cwRepublicSpecs, [0, 1, 8, 2, 3, 9, 4, 7, 16, 5, 10, 11, 6, 14, 12, 13, 15, 17])
        : pick(gcwAllianceSpecs, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 19, 11, 14, 13, 15, 12, 17, 16, 18]);
    let empireSpecs =
      this.era === 'clone_wars'
        ? pick(cwSeparatistSpecs, [0, 2, 4, 1, 3, 5, 7, 8, 13, 6, 9, 10, 11, 12, 14, 15, 16, 17])
        : pick(gcwEmpireSpecs, [0, 1, 2, 3, 4, 5, 7, 14, 8, 6, 9, 10, 11, 12, 15, 13, 16, 17]);

    // Canon-accurate NPC rosters per battle (the player's own ship selection stays unrestricted)
    const FLIGHT: Partial<Record<ShipVariant, { hp: number; spd: number; turn: number }>> = {
      starfighter: { hp: 47, spd: 116, turn: 2.8 },
      awing: { hp: 36, spd: 139, turn: 3.38 },
      ywing: { hp: 65, spd: 89, turn: 2.2 },
      uwing: { hp: 66, spd: 96, turn: 2.3 },
      snowspeeder: { hp: 54, spd: 126, turn: 3.4 },
      cloud_car: { hp: 46, spd: 135, turn: 3.38 },
      v19: { hp: 50, spd: 137, turn: 3.28 },
      arc170: { hp: 60, spd: 115, turn: 2.6 },
      laat: { hp: 84, spd: 104, turn: 2.25 },
    };
    const wing = (variant: ShipVariant, role: 'fighter' | 'bomber', ...names: string[]): FighterSpec[] =>
      names.map((name) => ({ variant, name, role, ...(FLIGHT[variant] ?? { hp: 46, spd: 118, turn: 2.8 }) }));

    if (this.era === 'gcw' && this.mapId === 'scarif') {
      // Battle of Scarif: Red and Blue Squadron X-Wings, Gold Squadron Y-Wings, U-Wing troop carriers. ZERO A-Wings/B-Wings!
      allianceSpecs = [
        ...wing('starfighter', 'fighter', 'Red Leader X-Wing', 'Red Two X-Wing', 'Red Three X-Wing'),
        ...wing('starfighter', 'fighter', 'Blue Leader X-Wing', 'Blue Two X-Wing', 'Blue Three X-Wing'),
        ...wing('ywing', 'bomber', 'Gold Leader Y-Wing', 'Gold Two Y-Wing', 'Gold Three Y-Wing', 'Gold Four Y-Wing'),
        ...wing('uwing', 'bomber', 'Rogue One U-Wing', 'Blue Nine U-Wing'),
        ...wing('starfighter', 'fighter', 'Blue Four X-Wing', 'Blue Five X-Wing'),
        ...wing('starfighter', 'fighter', 'Red Five X-Wing', 'Red Seven X-Wing', 'Red Nine X-Wing', 'Red Twelve X-Wing'),
      ];
    } else if (this.era === 'gcw' && this.mapId === 'hoth') {
      // Echo Base: Rogue Group T-47s low over the snow, X-Wing & Y-Wing cover above (strictly canon)
      allianceSpecs = [
        ...wing('snowspeeder', 'bomber', 'Rogue Leader Snowspeeder'),
        ...wing('snowspeeder', 'fighter', 'Rogue Two Snowspeeder', 'Rogue Three Snowspeeder'),
        ...wing('starfighter', 'fighter', 'Red X-Wing', 'Rogue X-Wing', 'Vanguard X-Wing'),
        ...wing('snowspeeder', 'bomber', 'Rogue Four Snowspeeder', 'Rogue Five Snowspeeder'),
        ...wing('snowspeeder', 'fighter', 'Rogue Six Snowspeeder', 'Rogue Seven Snowspeeder'),
        ...wing('ywing', 'bomber', 'Gold Y-Wing', 'Gold Two Y-Wing', 'Gold Three Y-Wing', 'Gold Four Y-Wing'),
        ...wing('starfighter', 'fighter', 'Escort X-Wing One', 'Escort X-Wing Two', 'Escort X-Wing Three', 'Escort X-Wing Four'),
      ];
    } else if (this.era === 'gcw' && this.mapId === 'death_star') {
      // Battle of Yavin: Strictly Red Squadron X-Wings & Gold Squadron Y-Wings (YT-1300 arrives as Hero!)
      allianceSpecs = [
        ...wing('starfighter', 'fighter', 'Red Leader X-Wing', 'Red Two X-Wing', 'Red Three X-Wing'),
        ...wing('starfighter', 'fighter', 'Red Five X-Wing', 'Red Six X-Wing', 'Red Seven X-Wing'),
        ...wing('ywing', 'bomber', 'Gold Leader Y-Wing', 'Gold Two Y-Wing', 'Gold Three Y-Wing', 'Gold Five Y-Wing'),
        ...wing('starfighter', 'fighter', 'Red Eight X-Wing', 'Red Nine X-Wing', 'Red Ten X-Wing', 'Red Eleven X-Wing'),
        ...wing('ywing', 'bomber', 'Gold Six Y-Wing', 'Gold Seven Y-Wing', 'Gold Eight Y-Wing', 'Gold Nine Y-Wing'),
      ];
    } else if (this.era === 'gcw' && this.mapId === 'cloud_city') {
      // Bespin: Wing Guard cloud cars with X-Wing and A-Wing support (the YT-1300 arrives as the hero ship)
      allianceSpecs = [
        ...wing('cloud_car', 'fighter', 'Bespin Wing Guard One', 'Bespin Wing Guard Two', 'Bespin Wing Guard Three'),
        ...wing('starfighter', 'fighter', 'Red X-Wing', 'Blue X-Wing', 'Rogue X-Wing'),
        ...wing('awing', 'fighter', 'Green A-Wing', 'Phoenix A-Wing', 'Razor A-Wing', 'A-Wing Interceptor'),
        ...wing('starfighter', 'bomber', 'Strike X-Wing One', 'Strike X-Wing Two', 'Strike X-Wing Three'),
        ...wing('cloud_car', 'bomber', 'Bespin Patrol Car'),
        ...wing('starfighter', 'fighter', 'Vanguard X-Wing', 'Phoenix X-Wing'),
        ...wing('awing', 'fighter', 'Blade A-Wing', 'Sabre A-Wing'),
      ];
    } else if (this.era === 'clone_wars' && this.mapId === 'kamino') {
      // Defence of Tipoca City: V-19 Torrents, ARC-170s and LAAT/i gunships (Delta-7 & Eta-2s arrive as Jedi heroes)
      allianceSpecs = [
        ...wing('v19', 'fighter', 'Blue Leader V-19', 'Blue Two V-19', 'Blue Three V-19'),
        ...wing('arc170', 'fighter', 'Squad Seven ARC-170', 'Odd Ball ARC-170', '212th ARC-170'),
        ...wing('v19', 'fighter', 'Gold Leader V-19', 'Gold Two V-19', 'Gold Three V-19', 'Gold Four V-19'),
        ...wing('laat', 'bomber', 'Kamino Guard LAAT/i', '501st LAAT/i'),
        ...wing('arc170', 'bomber', 'Shadow ARC-170', 'Shadow Two ARC-170'),
        ...wing('v19', 'fighter', 'Torrent Strike V-19', 'Torrent Two V-19', 'Torrent Three V-19', 'Torrent Four V-19'),
      ];
    } else if (this.era === 'clone_wars' && this.mapId === 'coruscant' && !this.game.isMobileGraphics) {
      // Episode III Battle of Coruscant mega-battle: ~20 ARC-170s + ~20 V-19 Torrents vs ~30 Vulture Droids
      const callsigns = ['Squad Seven', 'Odd Ball', 'Blue', 'Gold', 'Red', 'Shadow', 'Warden', 'Hawk', 'Spectre', 'Lancer'];
      const ord = ['Lead', 'Two', 'Three', 'Four'];
      const named = (kind: string, sq: number, n: number) => `${callsigns[sq % callsigns.length]} ${ord[n] ?? n + 1} ${kind}`;
      allianceSpecs = [];
      const sizes = [3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 2];
      let arcLeft = 20;
      let v19Left = 20;
      for (let sq = 0; sq < sizes.length && arcLeft + v19Left > 0; sq++) {
        const useArc = (sq % 2 === 0 && arcLeft > 0) || v19Left === 0;
        const cnt = Math.min(sizes[sq], useArc ? arcLeft : v19Left);
        for (let n = 0; n < cnt; n++) {
          allianceSpecs.push(
            ...wing(useArc ? 'arc170' : 'v19', useArc && n === 0 && sq % 4 === 2 ? 'bomber' : 'fighter', named(useArc ? 'ARC-170' : 'V-19', sq, n)),
          );
        }
        if (useArc) arcLeft -= cnt;
        else v19Left -= cnt;
      }
      empireSpecs = Array.from({ length: 30 }, (_, i): FighterSpec => ({
        variant: asShipVariant('vulture'),
        name: `Vulture Droid ${String(i + 1).padStart(2, '0')}`,
        role: 'fighter',
        hp: 36,
        spd: 134 + (i % 5) * 2,
        turn: 3.3 + (i % 3) * 0.05,
      }));
    } else if (this.mapId === 'geonosis' && this.era === 'clone_wars') {
      // Battle of Geonosis (Episode II): Gunship-dominant airspace (~80% LAAT/i Gunships) + strictly at most 3 unique Delta-7s (1x Red, 1x Yellow, 1x Blue)!
      FLIGHT.delta7 = { hp: 74, spd: 122, turn: 3.9 };
      allianceSpecs = [
        ...wing('laat', 'bomber', 'Gunship Lead LAAT/i', 'Gunship Two LAAT/i', 'Gunship Three LAAT/i'),
        { variant: asShipVariant('delta7'), name: 'Obi-Wan Red Delta-7', role: 'fighter', ...FLIGHT.delta7, delta7Color: 'red' },
        ...wing('laat', 'bomber', 'Ironfist LAAT/i', 'Lancer LAAT/i', 'Hammer LAAT/i'),
        { variant: asShipVariant('delta7'), name: 'Jedi Gold Delta-7', role: 'fighter', ...FLIGHT.delta7, delta7Color: 'yellow' },
        ...wing('laat', 'bomber', 'Anvil LAAT/i', 'Crumb Bomber LAAT/i', 'Plo Bro LAAT/i'),
        { variant: asShipVariant('delta7'), name: 'Jedi Cobalt Delta-7', role: 'fighter', ...FLIGHT.delta7, delta7Color: 'blue' },
        ...wing('laat', 'bomber', 'Wolfpack LAAT/i', '212th LAAT/i', '501st LAAT/i'),
      ];
      empireSpecs = [
        ...[0, 1, 2].map((i): FighterSpec => ({ variant: asShipVariant('vulture'), name: `Geonosis Vulture ${i + 1}`, role: 'fighter', hp: 36, spd: 136, turn: 3.35 })),
        ...[0, 1, 2].map((i): FighterSpec => ({ variant: asShipVariant('nantex'), name: `Geonosian Nantex ${i + 1}`, role: 'fighter', hp: 38, spd: 148, turn: 3.65 })),
        { variant: asShipVariant('cis_shuttle'), name: 'CIS Command Shuttle', role: 'bomber', hp: 82, spd: 96, turn: 2.15 },
        ...[0, 1].map((i): FighterSpec => ({ variant: asShipVariant('vulture'), name: `Swarm Vulture ${i + 1}`, role: 'fighter', hp: 36, spd: 138, turn: 3.4 })),
        { variant: asShipVariant('nantex'), name: 'Geonosian Spire Nantex', role: 'fighter', hp: 38, spd: 149, turn: 3.65 },
        ...[3, 4, 5, 6].map((i): FighterSpec => ({ variant: asShipVariant('vulture'), name: `Geonosis Vulture ${i + 1}`, role: 'fighter', hp: 36, spd: 138, turn: 3.4 })),
        ...[3, 4, 5, 6].map((i): FighterSpec => ({ variant: asShipVariant('nantex'), name: `Petranaki Nantex ${i}`, role: 'fighter', hp: 40, spd: 150, turn: 3.7 })),
      ];
    } else if (this.mapId === 'lucrehulk_dock' && this.era === 'clone_wars') {
      // Orbital Ring-Dock: Lucrehulk canon Clone Wars orbital squadrons (ARC-170, V-19, V-Wing, Z-95 vs Vulture, Tri-Fighter, Hyena, max 1 CIS Shuttle)
      FLIGHT.vwing = { hp: 38, spd: 142, turn: 3.45 };
      FLIGHT.z95 = { hp: 48, spd: 128, turn: 3.05 };
      allianceSpecs = [
        ...wing('arc170', 'fighter', 'Squad Seven ARC-170', 'Odd Ball ARC-170', '212th ARC-170'),
        ...wing('v19', 'fighter', 'Blue Leader V-19', 'Blue Two V-19', 'Blue Three V-19'),
        ...wing('vwing', 'fighter', 'Nimbus V-Wing', 'Vanguard V-Wing', 'Red V-Wing', 'Blade V-Wing'),
        ...wing('z95', 'fighter', 'Wolfpack Z-95', 'Red Z-95 Headhunter', 'Blue Z-95 Headhunter', 'Gold Z-95 Headhunter'),
        ...wing('arc170', 'bomber', 'Shadow ARC-170', 'Hammer ARC-170', 'Valkyrie ARC-170', 'Trident ARC-170'),
      ];
      empireSpecs = [
        ...[0, 1, 2].map((i): FighterSpec => ({ variant: asShipVariant('vulture'), name: `Dock Vulture Droid ${i + 1}`, role: 'fighter', hp: 36, spd: 136, turn: 3.35 })),
        ...[0, 1, 2].map((i): FighterSpec => ({ variant: asShipVariant('tridroid'), name: `Droid Tri-Fighter ${i + 1}`, role: 'fighter', hp: 40, spd: 146, turn: 3.55 })),
        ...[0, 1, 2, 3].map((i): FighterSpec => ({ variant: asShipVariant('hyena'), name: `CIS Hyena Bomber ${i + 1}`, role: 'bomber', hp: 64, spd: 112, turn: 2.65 })),
        ...[3, 4, 5, 6].map((i): FighterSpec => ({ variant: asShipVariant('vulture'), name: `Swarm Vulture ${i}`, role: 'fighter', hp: 36, spd: 138, turn: 3.4 })),
        ...[3, 4, 5].map((i): FighterSpec => ({ variant: asShipVariant('tridroid'), name: `Apex Tri-Fighter ${i}`, role: 'fighter', hp: 42, spd: 148, turn: 3.6 })),
        { variant: asShipVariant('cis_shuttle'), name: 'CIS Sheathipede Shuttle', role: 'bomber', hp: 82, spd: 96, turn: 2.15 },
      ];
    } else if (this.mapId === 'endor_executor') {
      // Battle of Endor canon GCW squadrons: Red X-Wings, Green A-Wings, Gold Y-Wings, Blue B-Wings vs Obsidian TIE/ln, 181st Interceptors, Scimitar Bombers + max 1 Lambda shuttle
      FLIGHT.bwing = { hp: 66, spd: 112, turn: 2.72 };
      allianceSpecs = [
        ...wing('starfighter', 'fighter', 'Red Leader X-Wing', 'Red Two X-Wing', 'Red Three X-Wing', 'Red Four X-Wing', 'Red Five X-Wing'),
        ...wing('awing', 'fighter', 'Green Leader A-Wing', 'Green Two A-Wing', 'Green Three A-Wing', 'Green Four A-Wing', 'Green Five A-Wing'),
        ...wing('ywing', 'bomber', 'Gold Leader Y-Wing', 'Gold Two Y-Wing', 'Gold Three Y-Wing', 'Gold Four Y-Wing'),
        ...wing('bwing', 'bomber', 'Blue Leader B-Wing', 'Blue Two B-Wing', 'Blue Three B-Wing', 'Blue Four B-Wing'),
      ];
      empireSpecs = [
        ...[0, 1, 2, 3, 4, 5, 6].map((i): FighterSpec => ({ variant: asShipVariant('tie_fighter'), name: `Obsidian TIE/ln ${i + 1}`, role: 'fighter', hp: 34, spd: 134, turn: 3.28 })),
        ...[0, 1, 2, 3, 4, 5].map((i): FighterSpec => ({ variant: asShipVariant('tie_interceptor'), name: `181st TIE Interceptor ${i + 1}`, role: 'fighter', hp: 38, spd: 152, turn: 3.68 })),
        ...[0, 1, 2, 3].map((i): FighterSpec => ({ variant: asShipVariant('tie_bomber'), name: `Scimitar TIE Bomber ${i + 1}`, role: 'bomber', hp: 66, spd: 108, turn: 2.55 })),
        { variant: asShipVariant('lambda'), name: 'Imperial Shuttle Tydirium-Escort', role: 'bomber', hp: 88, spd: 94, turn: 2.05 },
      ];
    }

    // Enforce single-source-of-truth CANON_MAP_SHIPS on EVERY NPC fighter slot + global <= 1 shuttle cap per faction!
    const isShuttleVariant = (v: ShipVariant): boolean => v === 'lambda' || v === 'cis_shuttle';
    const enforceCanonSpecs = (faction: AssaultFaction, specs: FighterSpec[]): FighterSpec[] => {
      const allowedSet = new Set(CANON_MAP_SHIPS[this.mapId]?.[faction] ?? []);
      const npcPool = getCanonNpcShipPool(this.mapId, faction);
      const nonShuttlePool = npcPool.filter((v) => !isShuttleVariant(v));
      const fallbackPool = nonShuttlePool.length > 0 ? nonShuttlePool : npcPool;
      const poolSpecs: FighterSpec[] = specs.filter((s) => allowedSet.has(s.variant) && !isShuttleVariant(s.variant));

      const makeReplacement = (idx: number): FighterSpec => {
        if (poolSpecs.length > 0) {
          const fb = poolSpecs[idx % poolSpecs.length];
          return { ...fb, name: `${fb.name} ${idx + 1}` };
        }
        const v = fallbackPool[idx % Math.max(1, fallbackPool.length)] ?? (faction === 'empire' ? (this.era === 'clone_wars' ? 'vulture' : 'tie_fighter') : (this.era === 'clone_wars' ? 'arc170' : 'starfighter'));
        const fl = FLIGHT[v] ?? { hp: 46, spd: 122, turn: 2.9 };
        return {
          variant: v,
          name: `${v.toUpperCase()} ${idx + 1}`,
          role: v === 'ywing' || v === 'tie_bomber' || v === 'hyena' || v === 'laat' ? 'bomber' : 'fighter',
          ...fl,
        };
      };

      const canonized =
        allowedSet.size === 0 || npcPool.length === 0
          ? specs.slice()
          : specs.map((sp, idx) => (allowedSet.has(sp.variant) ? sp : makeReplacement(idx)));

      // Final post-pass: strictly cap total shuttle slots (cis_shuttle / lambda) to <= 1 per faction on EVERY map
      let shuttleCount = 0;
      return canonized.map((sp, idx) => {
        if (!isShuttleVariant(sp.variant)) return sp;
        shuttleCount++;
        if (shuttleCount <= 1) return sp;
        return makeReplacement(idx);
      });
    };
    allianceSpecs = enforceCanonSpecs('alliance', allianceSpecs);
    empireSpecs = enforceCanonSpecs('empire', empireSpecs);

    this.squads = [];
    const addSquadron = (faction: AssaultFaction, specs: FighterSpec[]) => {
      let sqOrd = 0;
      let sqSlot = 0;
      let squad: number[] = [];
      this.squads.push(squad);
      for (let i = 0; i < specs.length; i++) {
        const sp = specs[i];
        if (sqSlot >= (SQUADRON_SIZES[sqOrd] ?? 4)) {
          sqOrd++;
          sqSlot = 0;
          squad = [];
          this.squads.push(squad);
        }
        const built = this.buildAssaultFighterMesh(sp.variant, i, sp.delta7Color);

        const fg = new THREE.Group();
        fg.scale.setScalar(1.0);
        fg.add(built.model);

        // Glowing additive engine-beacon sprite for crisp readability across space/snow/tropical/storm skies
        const beaconMat = new THREE.SpriteMaterial({
          map: getBeaconTexture(),
          color: 0xff3838,
          transparent: true,
          opacity: 0.84,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const beacon = new THREE.Sprite(beaconMat);
        beacon.position.set(0, 0.25, -2.6);
        beacon.scale.set(4.1, 4.1, 1);
        fg.add(beacon);

        this.fighterGroup.add(fg);

        // Soft translucent 3D ion wake ribbon that fades smoothly to 0 at its tail
        const streak = new FighterStreak(faction === 'alliance' ? 0xaeeaff : 0xff9488, 0.13);
        this.fighterGroup.add(streak.mesh);

        const scaledSpd = Math.round(sp.spd * 0.84);
        const fighter: AssaultAIFighter = {
          faction,
          variant: sp.variant,
          role: sp.role,
          slotActive: true,
          name: sp.name,
          delta7Color: sp.delta7Color,
          group: fg,
          built,
          beacon,
          beaconMat,
          streak,
          pos: new THREE.Vector3(),
          vel: new THREE.Vector3(),
          quat: new THREE.Quaternion(),
          speed: scaledSpd,
          baseSpeed: scaledSpd,
          turnRate: sp.turn,
          bank: 0,
          hp: sp.hp,
          maxHp: sp.hp,
          alive: true,
          radius: CANON_SHIP_HIT_RADIUS[sp.variant] ?? 6.2,
          respawnT: 0,
          fireCD: 0.35 + this.rnd() * 1.15,
          burstLeft: 0,
          targetFighterIdx: -1,
          targetObjIdx: -1,
          retargetT: this.rnd() * 1.8,
          flybyCD: 0,
          weavePhase: this.rnd() * Math.PI * 2,
          hitByPlayerT: 0,
          aiState: sp.role === 'bomber' ? 'attack_run' : 'engage',
          stateT: 3.5 + this.rnd() * 3.0,
          maneuverDir: new THREE.Vector3(0, 0.25, 1),
          waypoint: new THREE.Vector3(0, 130, 0),
          signedYawAccum: 0,
          evadeCD: 1.5 + this.rnd() * 2.0,
          rollBias: this.rnd() < 0.5 ? -1 : 1,
          squadId: this.squads.length - 1,
          squadSlot: sqSlot++,
          formCD: 0,
          escortSlot: -1,
          escortT: 0,
          damage: (n: number) => {
            if (!fighter.alive || this.winner) return;
            fighter.hp -= n;
            const isTie =
              fighter.variant === 'tie_fighter' ||
              fighter.variant === 'tie_interceptor' ||
              fighter.variant === 'tie_bomber' ||
              fighter.variant === 'tie_phantom';
            // Crippling player hit on a TIE fighter (<= 26% HP) can immediately shear off a solar wing and send it spinning!
            if (fighter.hp <= 0 || (isTie && fighter.hp <= fighter.maxHp * 0.26 && this.rnd() < 0.38)) {
              this.killFighter(fighter, true, fighter.lastHitPoint, !!fighter.lastOverkill);
            } else if (fighter.evadeCD <= 0 && fighter.aiState !== 'evade') {
              this.enterFighterEvade(fighter);
            }
          },
        };
        squad.push(this.fighters.length);
        this.fighters.push(fighter);
      }
    };

    addSquadron('alliance', allianceSpecs);
    addSquadron('empire', empireSpecs);
  }

  /** This squad's 0-based order within its own faction. */
  private squadOrder(f: AssaultAIFighter): number {
    let ord = 0;
    for (let s = 0; s < f.squadId; s++) {
      const first = this.squads[s]?.[0];
      if (first !== undefined && this.fighters[first]?.faction === f.faction) ord++;
    }
    return ord;
  }

  /** Local-space wing position (metres) behind the squadron leader: right wing, left wing, then far-left trail. */
  private formationOffset(slot: number, spacing: number, out: THREE.Vector3): THREE.Vector3 {
    switch (slot) {
      case 1:
        return out.set(-22 * spacing, 1.5, -17 * spacing);
      case 2:
        return out.set(22 * spacing, -1.5, -17 * spacing);
      case 3:
        return out.set(44 * spacing, 3, -34 * spacing);
      default:
        return out.set(0, 0, 0);
    }
  }

  private spawnFighterAtStaging(f: AssaultAIFighter, slotIdx: number): void {
    const sp = this.getFactionSpawn(f.faction);
    // Whole squadrons stage together in V-formation: every member shares one anchor derived from the squad order
    const ord = this.squadOrder(f);
    const wobble = Math.sin(ord * 7.31 + Math.floor(this.elapsed / 6) * 1.73);
    const anchorX = ((ord % 3) - 1) * 125 + (ord >= 3 ? 62 : 0) + wobble * 24;
    const anchorY = (Math.floor(ord / 3) - 0.35) * 38 + wobble * 8;
    const anchorZ = wobble * 34 - (ord % 2) * 30;
    const yaw = sp.yaw + wobble * 0.12;
    this.formationOffset(f.squadSlot, Math.max(1, f.radius / 6.4), _v5).applyAxisAngle(_upAxis, yaw);
    const spreadX = anchorX;
    const spreadZ = anchorZ + _v5.z;

    // On Scarif, 100% of squadrons spawn in High Orbit (y ~ 2,620 m) while the planetary shield is up; after Shield Gate breach, half dive to the surface archipelago!
    const scarifOrbitSpawn = this.mapId === 'scarif' && (this.scarifShieldActive || ord % 2 === 1);
    const scarifBreachSurface = this.mapId === 'scarif' && !this.scarifShieldActive && ord % 2 === 0;
    const baseY =
      _v5.y +
      (scarifOrbitSpawn
        ? 2620 + (ord - 2) * 46 + wobble * 22
        : scarifBreachSurface
          ? 240 + (ord - 2) * 22
          : sp.y + anchorY);
    const baseZ = scarifOrbitSpawn
      ? (f.faction === 'alliance' ? 1420 : -1500) + spreadZ
      : scarifBreachSurface
        ? (f.faction === 'alliance' ? 1050 : -1080) + spreadZ
        : sp.z + spreadZ;
    const baseX = sp.x + spreadX * (scarifOrbitSpawn ? 2.4 : 1) + _v5.x;
    if (f.group.parent !== this.fighterGroup) this.fighterGroup.add(f.group);
    f.escortSlot = -1;
    f.escortT = 0;
    f.pos.set(baseX, Math.max(this.safeMinY(baseX, baseZ), baseY), baseZ);
    this.sanitizePointOutsideColliders(f.pos, 38);
    f.quat.setFromAxisAngle(_upAxis, yaw);
    f.speed = f.baseSpeed;
    f.vel.set(0, 0, 1).applyQuaternion(f.quat).multiplyScalar(f.speed);
    f.hp = f.maxHp;
    f.alive = true;
    f.respawnT = 0;
    f.bank = 0;
    f.hitByPlayerT = 0;
    f.targetFighterIdx = -1;
    f.targetObjIdx = -1;
    f.retargetT = 0.25 + this.rnd() * 1.1;
    f.burstLeft = 0;
    f.aiState = f.squadSlot > 0 ? 'formation' : f.role === 'bomber' ? 'attack_run' : 'engage';
    f.stateT = f.squadSlot > 0 ? 24 : 4.0 + this.rnd() * 3.0;
    f.formCD = 0;
    f.maneuverDir.set(0, 0, 1).applyQuaternion(f.quat).normalize();
    f.signedYawAccum = 0;
    f.evadeCD = 1.5 + this.rnd() * 2.0;
    f.rollBias = (slotIdx % 2 === 0) ? 1 : -1;
    this.pickSweepWaypoint(f, f.waypoint);
    f.group.visible = true;

    // Fixed faction team colors: Rebels & Galactic Republic = Blue, Empire & Separatists = Red
    const isAlliance = f.faction === 'alliance';
    f.beaconMat.color.setHex(isAlliance ? 0x48e0ff : 0xff3838);
    f.streak.setColor(isAlliance ? 0xaeeaff : 0xff9488);
    f.streak.setVisible(!this.game.isMobileGraphics);
    f.streak.reset(f.pos.x, f.pos.y, f.pos.z);

    f.group.position.copy(f.pos);
    f.group.quaternion.copy(f.quat);

    // Republic reinforcements frequently scramble straight out of a live Venator's open dorsal hangar
    if (this.elapsed > 3 && f.escortSlot < 0 && this.rnd() < 0.55) this.tryLaunchFromVenatorBay(f);
  }

  /** Slave I paint for the current era: Jango's blue/silver in the Clone Wars, Boba's green/red/yellow in the Civil War. */
  private getFiresprayLivery(): FiresprayLivery {
    return this.era === 'clone_wars' ? 'jango' : 'boba';
  }

  /** Whether a unique hero ship may appear as an AI pilot in this battle (strictly enforced via CANON_MAP_SHIPS). */
  private isHeroCanonForNpc(v: ShipVariant, faction: AssaultFaction): boolean {
    const allowed = CANON_MAP_SHIPS[this.mapId]?.[faction];
    if (!allowed) return false;
    return allowed.includes(v);
  }

  private buildAssaultFighterMesh(variant: ShipVariant, idx: number, delta7Color?: Delta7Color): BuiltShipMesh {
    // Merge static hull/wing submeshes + 16-vane Battlefront stator discs + plasma hubs + plumes on ALL AI fighters:
    // Preserves 100% full-resolution FotG PBR geometry & textures while collapsing ~900 redundant submesh draw calls per frame!
    const isMob = this.game.isMobileGraphics;
    const fotg = buildFotgFighterSafe(variant as string, true, this.getFiresprayLivery(), delta7Color);
    if (fotg && variant === 'delta7' && delta7Color) {
      applyDelta7Color(fotg.model, delta7Color);
    }
    if (isMob && !fotg) {
      const lite = buildRogueLiteFighterMesh(variant as string, idx % 3 === 1);
      for (const p of lite.plumes) {
        p.visible = true;
        p.scale.set(1.0, 1.0, 1.2);
      }
      return lite;
    }
    let built: BuiltShipMesh;
    if (fotg) {
      built = fotg;
    } else {
      switch (variant as string) {
        case 'awing':
        case 'vwing':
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
        case 'tie_interceptor':
        case 'vulture':
          built = buildTieInterceptorMesh({ eliteStripe: idx % 3 === 1 });
          break;
        case 'tridroid':
          built = buildRogueLiteFighterMesh('tridroid');
          break;
        default:
          built = buildXWingMesh();
          break;
      }
      built.model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const mat = m.material as THREE.MeshBasicMaterial | undefined;
          if (mat && mat.isMeshBasicMaterial && mat.side === THREE.BackSide) {
            m.visible = false;
          }
        }
      });
    }
    built.model.traverse((c) => { if (c.name === 'gear') c.visible = false; });
    if (built.foilPivots) {
      for (const fp of built.foilPivots) {
        const ax = fp.axis ?? 'z';
        fp.group.rotation[ax] = fp.openAngle;
      }
    }
    for (const p of built.plumes) {
      p.visible = true;
      p.scale.set(1.0, 1.0, 1.3);
    }
    return built;
  }

  private restoreFighterBaseSpec(f: AssaultAIFighter): void {
    if (!f.isUniqueHero || !f.baseSpec) return;
    f.group.remove(f.built.model);
    f.built = f.baseSpec.built;
    f.group.add(f.built.model);
    f.variant = f.baseSpec.variant;
    f.name = f.baseSpec.name;
    f.role = f.baseSpec.role;
    f.maxHp = f.baseSpec.maxHp;
    f.baseSpeed = f.baseSpec.baseSpeed;
    f.turnRate = f.baseSpec.turnRate;
    f.radius = f.baseSpec.radius;
    f.isUniqueHero = false;
  }

  private tryClaimUnclaimedHeroShips(): void {
    const heroSpecs: {
      variant: ShipVariant;
      faction: AssaultFaction;
      role: 'fighter' | 'bomber';
      name: string;
      hp: number;
      spd: number;
      turn: number;
      radius: number;
    }[] =
      this.era === 'gcw'
        ? [
            { variant: asShipVariant('yt1300'), faction: 'alliance', role: 'bomber', name: 'YT-1300 Falcon', hp: 136, spd: 91, turn: 2.35, radius: 9.4 },
            { variant: asShipVariant('firespray'), faction: 'empire', role: 'bomber', name: "Boba Fett's Firespray", hp: 118, spd: 86, turn: 2.45, radius: 7.8 },
          ]
        : [
            { variant: asShipVariant('delta7'), faction: 'alliance', role: 'fighter', name: 'Delta-7 Aethersprite', hp: 74, spd: 122, turn: 3.95, radius: 5.8 },
            { variant: asShipVariant('eta2_anakin'), faction: 'alliance', role: 'fighter', name: "Anakin's Eta-2", hp: 76, spd: 128, turn: 4.15, radius: 5.6 },
            { variant: asShipVariant('eta2_obiwan'), faction: 'alliance', role: 'fighter', name: "Obi-Wan's Eta-2", hp: 80, spd: 124, turn: 4.05, radius: 5.6 },
            { variant: asShipVariant('eta2_ahsoka'), faction: 'alliance', role: 'fighter', name: "Ahsoka's Eta-2", hp: 76, spd: 127, turn: 4.15, radius: 5.6 },
            { variant: asShipVariant('firespray'), faction: 'empire', role: 'bomber', name: "Jango Fett's Firespray", hp: 118, spd: 86, turn: 2.45, radius: 7.8 },
          ];

    const camPos = this.game.camera?.position;
    const heroCap = this.desiredSquadronPerSide() <= 6 ? 2 : 4;
    for (let h = 0; h < heroSpecs.length; h++) {
      const hs = heroSpecs[h];
      if (this.claimedHeroShips.has(hs.variant) || !this.isHeroCanonForNpc(hs.variant, hs.faction)) continue;
      // Geonosis manages its exact unique 1x Red / 1x Yellow / 1x Blue Delta-7 roster via syncGeonosisDelta7Uniqueness()
      if (this.mapId === 'geonosis' && hs.variant === 'delta7') continue;
      if (this.aiHeroClaims[hs.faction] >= heroCap) continue;
      if (this.getTickets(hs.faction) <= 0) continue;

      // Pick a dead/respawning slot on that faction first, or the active slot furthest from the player camera
      let bestIdx = -1;
      let bestScore = -Infinity;
      let slotCounter = 0;
      let bestSlotOrd = 0;
      for (let i = 0; i < this.fighters.length; i++) {
        const f = this.fighters[i];
        if (f.faction !== hs.faction) continue;
        const ord = slotCounter++;
        if (!f.slotActive || f.isUniqueHero || f.escortSlot >= 0) continue;
        const distSq = camPos ? f.pos.distanceToSquared(camPos) : 0;
        const score = (!f.alive ? 1e12 : 0) + distSq;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
          bestSlotOrd = ord;
        }
      }
      if (bestIdx < 0) continue;

      this.claimedHeroShips.add(hs.variant);
      this.aiHeroClaims[hs.faction]++;
      const f = this.fighters[bestIdx];
      if (!f.baseSpec) {
        f.baseSpec = {
          variant: f.variant,
          name: f.name,
          role: f.role,
          built: f.built,
          maxHp: f.maxHp,
          baseSpeed: f.baseSpeed,
          turnRate: f.turnRate,
          radius: f.radius,
        };
      }
      const heroBuilt = this.buildAssaultFighterMesh(hs.variant, 0);
      f.group.remove(f.built.model);
      f.built = heroBuilt;
      f.group.add(heroBuilt.model);
      f.variant = hs.variant;
      f.name = hs.name;
      f.role = hs.role;
      f.maxHp = hs.hp;
      f.hp = hs.hp;
      f.baseSpeed = hs.spd;
      f.speed = hs.spd;
      f.turnRate = hs.turn;
      f.radius = hs.radius;
      f.isUniqueHero = true;
      this.spawnFighterAtStaging(f, bestSlotOrd);

      const col = hs.faction === 'alliance' ? '#78e6ff' : '#ff786e';
      const msg =
        hs.faction === this.playerFaction
          ? `Allied ${hs.name} joined the battle`
          : `Enemy ${hs.name} entered the sector`;
      this.game.hud?.toast(msg, col);
    }
  }

  private desiredSquadronPerSide(): number {
    const basePerSide =
      this.mapId === 'coruscant' || this.mapId === 'scarif' || this.mapId === 'lucrehulk_dock' || this.mapId === 'endor_executor'
        ? FIGHTER_POOL_SIZE / 2
        : PLANETARY_ACTIVE_FIGHTERS / 2;
    if (this.game.isMobileGraphics) return this.mapId === 'hoth' ? 5 : 6; // Lighter mobile cap on Hoth + 12-fighter budget elsewhere
    if (this.game.perfTier <= 1) return Math.min(basePerSide, 10); // 10 vs 10 (20 fighters) in Performance mode
    return basePerSide; // 18 vs 18 (36) or 14 vs 14 (28) in Quality / High mode
  }

  onGraphicsTierChanged(rebuildModels: boolean): void {
    if (!this.fightersBuilt) return;
    const wantLite = this.game.isMobileGraphics;
    if (rebuildModels || this.fightersMobileLite !== wantLite) {
      this.buildFighterPool();
      this.fightersMobileLite = wantLite;
      if (this.active) {
        this.spawnAllFighters();
        this.rebuildTargets();
      }
      return;
    }
    if (!this.active) return;

    const perSide = this.desiredSquadronPerSide();
    let aIdx = 0;
    let eIdx = 0;
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      const slot = f.faction === 'alliance' ? aIdx++ : eIdx++;
      const shouldBeActive = slot < perSide;
      if (shouldBeActive && !f.slotActive) {
        f.slotActive = true;
        if (this.getTickets(f.faction) > 0) {
          this.spawnFighterAtStaging(f, slot);
          f.group.visible = true;
        }
      } else if (!shouldBeActive && f.slotActive && !f.isUniqueHero) {
        f.slotActive = false;
        f.alive = false;
        f.group.visible = false;
        f.streak.setVisible(false);
      } else if (f.slotActive && f.alive) {
        f.streak.setVisible(!wantLite);
      }
    }
    this.rebuildTargets();
  }

  private spawnAllFighters(): void {
    const perSide = this.desiredSquadronPerSide();
    let aIdx = 0;
    let eIdx = 0;
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      this.restoreFighterBaseSpec(f);
      const slot = f.faction === 'alliance' ? aIdx++ : eIdx++;
      if (slot < perSide) {
        f.slotActive = true;
        this.spawnFighterAtStaging(f, slot);
      } else {
        f.slotActive = false;
        f.alive = false;
        f.group.visible = false;
        f.streak.setVisible(false);
      }
    }
    this.syncGeonosisDelta7Uniqueness();
  }

  /**
   * Enforce Geonosis airspace uniqueness across BOTH live Republic AI fighters AND player/P2 ships:
   * Strictly at most ONE Red (`delta7`), ONE Yellow (`delta7_yellow`), and ONE Blue (`delta7_blue`) active simultaneously!
   * Any conflicting AI Delta-7 slot seamlessly switches to a LAAT/i Gunship while that color is occupied.
   */
  private syncGeonosisDelta7Uniqueness(): void {
    if (this.mapId !== 'geonosis' || this.era !== 'clone_wars' || this.fighters.length === 0) return;

    const occupied = new Set<Delta7Color>();
    if (this.playerFaction === 'alliance' && this.playerVariant === 'delta7') {
      occupied.add('red');
    }
    if (this.splitscreenMode !== 'off' && this.p2Faction === 'alliance' && this.p2Variant === 'delta7') {
      occupied.add('red');
    }

    const swapToLaat = (f: AssaultAIFighter, col: Delta7Color, idx: number) => {
      if (!f.geonosisOrigDelta7) {
        f.geonosisOrigDelta7 = {
          color: col,
          name: f.name,
          built: f.built,
          maxHp: f.maxHp,
          baseSpeed: f.baseSpeed,
          turnRate: f.turnRate,
          radius: f.radius,
        };
      }
      if (f.variant === 'laat') return;
      const laatBuilt = this.buildAssaultFighterMesh(asShipVariant('laat'), idx);
      f.group.remove(f.built.model);
      f.built = laatBuilt;
      f.group.add(laatBuilt.model);
      f.variant = asShipVariant('laat');
      f.role = 'bomber';
      f.name = 'Gunship Escort LAAT/i';
      f.delta7Color = undefined;
      f.maxHp = 88;
      f.hp = Math.min(f.hp, f.maxHp);
      f.baseSpeed = Math.round(92 * 0.84);
      f.speed = Math.min(f.speed, f.baseSpeed);
      f.turnRate = 2.05;
      f.radius = CANON_SHIP_HIT_RADIUS.laat ?? 7.8;
    };

    const restoreDelta7 = (f: AssaultAIFighter) => {
      const orig = f.geonosisOrigDelta7;
      if (!orig || f.variant === 'delta7') return;
      f.group.remove(f.built.model);
      f.built = orig.built;
      f.group.add(orig.built.model);
      f.variant = asShipVariant('delta7');
      f.role = 'fighter';
      f.name = orig.name;
      f.delta7Color = orig.color;
      f.maxHp = orig.maxHp;
      f.hp = Math.min(f.hp, orig.maxHp);
      f.baseSpeed = orig.baseSpeed;
      f.speed = orig.baseSpeed;
      f.turnRate = orig.turnRate;
      f.radius = orig.radius;
    };

    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (f.faction !== 'alliance') continue;
      const desiredColor = f.geonosisOrigDelta7?.color ?? (f.variant === 'delta7' ? (f.delta7Color ?? 'red') : undefined);
      if (!desiredColor) continue;
      if (!f.slotActive) continue;

      if (occupied.has(desiredColor)) {
        swapToLaat(f, desiredColor, i);
      } else {
        occupied.add(desiredColor);
        restoreDelta7(f);
        if (f.variant === 'delta7') {
          f.delta7Color = desiredColor;
          applyDelta7Color(f.built.model, desiredColor);
        }
      }
    }
  }

  private safeMinY(x: number, z: number): number {
    if (this.mapId === 'coruscant') return -120;
    if (this.mapId === 'lucrehulk_dock') return -1120;
    if (this.mapId === 'endor_executor') return -1080;
    if (this.mapId === 'cloud_city') return 26;
    if (this.mapId === 'kamino') return Math.max(40, kaminoWaveHeight(x, z, this.elapsed) + 22);
    if (this.mapId === 'scarif') {
      return this.scarifShieldActive ? SCARIF_SHIELD_Y + 36 : Math.max(24, scarifHeightAt(x, z) + 28);
    }
    if (this.mapId === 'death_star') return deathStarFloorAt(x, z) + 26;
    if (this.mapId === 'geonosis') return geonosisHeightAt(x, z) + 32;
    return hothHeightAt(x, z) + 34;
  }

  private countAliveFighters(faction: AssaultFaction): number {
    let n = 0;
    for (let i = 0; i < this.fighters.length; i++) {
      if (this.fighters[i].slotActive && this.fighters[i].alive && this.fighters[i].faction === faction) n++;
    }
    return n;
  }

  private spawnAssaultCrash(f: AssaultAIFighter, hitPoint?: THREE.Vector3, overkill = false): void {
    if (!this.game.crashes) {
      this.game.fx.explosion(f.pos, 1.4);
      this.game.fx.flash(f.pos, 0xffaa44, 10, 0.28);
      this.game.debris?.burst(f.pos, 5, 0.72, 42);
      this.extAudio.spaceExplosion ? this.extAudio.spaceExplosion(1.0, f.pos) : this.game.audio.explosion(f.pos);
      return;
    }

    const highOrbitScarif = this.mapId === 'scarif' && f.pos.y > 1650;
    const inSpace = this.mapId === 'coruscant' || this.mapId === 'cloud_city' || this.mapId === 'lucrehulk_dock' || this.mapId === 'endor_executor' || highOrbitScarif;

    let floorAt: ((x: number, z: number) => number) | undefined;
    let waterAt: ((x: number, z: number) => number | null) | undefined;

    if (this.mapId === 'kamino') {
      waterAt = (x, z) => kaminoWaveHeight(x, z, this.elapsed);
    } else if (this.mapId === 'scarif' && !highOrbitScarif) {
      floorAt = (x, z) => scarifHeightAt(x, z);
      waterAt = () => 0;
    } else if (this.mapId === 'death_star') {
      floorAt = (x, z) => deathStarFloorAt(x, z);
    } else if (this.mapId === 'hoth') {
      floorAt = (x, z) => hothHeightAt(x, z);
    } else if (this.mapId === 'geonosis') {
      floorAt = (x, z) => geonosisHeightAt(x, z);
    }

    this.game.crashes.spawn({
      variant: f.variant,
      livery: this.getFiresprayLivery(),
      pos: f.pos,
      quat: f.quat,
      vel: f.vel,
      hitPoint,
      overkill,
      inSpace,
      floorAt,
      waterAt,
      hitObstacle: (p, r) => this.sampleColliderPush(p.x, p.y, p.z, r, _avoidPush),
    });
  }

  private killFighter(
    f: AssaultAIFighter,
    byPlayer: boolean,
    hitPoint?: THREE.Vector3,
    overkill = false,
  ): void {
    if (!f.alive) return;
    f.alive = false;
    f.hp = 0;
    f.respawnT = 4.2;
    f.group.visible = false;
    f.streak.setVisible(false);

    this.spawnAssaultCrash(f, hitPoint, overkill);
    f.lastHitPoint = undefined;
    f.lastOverkill = false;

    const lostVariant = f.variant;
    this.shipClassLosses.set(lostVariant, (this.shipClassLosses.get(lostVariant) ?? 0) + 1);

    const creditPlayer = byPlayer || f.hitByPlayerT > 0;
    const isP2Kill = creditPlayer && this.lastBoltKiller === 'p2' && this.splitscreenMode !== 'off';
    const isEnemy = f.faction !== (isP2Kill ? this.p2Faction : this.playerFaction);

    if (creditPlayer && isEnemy) {
      if (isP2Kill) {
        this.p2Kills++;
        this.deductTicket(f.faction, 1);
        const facName = this.getFactionDisplayName(f.faction);
        this.game.hud?.toast(`P2 destroyed ${f.name} (-1 ${facName})`, '#78e6ff');
      } else {
        this.playerKills++;
        this.ensurePlayerShipStat(this.playerVariant).kills++;
        this.shipClassPlayerKills.set(lostVariant, (this.shipClassPlayerKills.get(lostVariant) ?? 0) + 1);
        this.deductTicket(f.faction, 1);
        const facName = this.getFactionDisplayName(f.faction);
        this.game.hud?.toast(`${f.name} destroyed (-1 ${facName})`, '#ffd84f');
        this.game.input?.rumble(140, 0.35, 0.52);
      }
    } else if (!creditPlayer) {
      // Steady AI-vs-AI dogfight attrition (~1 shootdown every 10s), never stealing the final 2 tickets
      this.aiKillCooldown = 7.6 + this.rnd() * 3.0;
      this.aiKillOverdue = 0;
      if (this.getTickets(f.faction) > 2) {
        this.deductTicket(f.faction, 1);
      }
    }

    // Unique hero ships (YT-1300 / Firespray) only exist once per match: revert slot to its standard fighter on death
    if (f.isUniqueHero) {
      this.restoreFighterBaseSpec(f);
    }

    this.checkVictory();
  }

  private damageFighterFromAI(f: AssaultAIFighter, dmg: number): void {
    if (!f.alive || this.winner || f.escortSlot >= 0) return;
    const tickets = this.getTickets(f.faction);
    // Never let AI-vs-AI steal the final 2 tickets of a match
    if (tickets <= 2) {
      f.hp = Math.max(Math.ceil(f.maxHp * 0.22), f.hp - dmg * 0.55);
      return;
    }

    if (this.aiKillCooldown > 0) {
      // Wear dogfighting fighters down into visible smoking/sparking state (<48% HP) between kill windows
      const floorHp = Math.max(7, Math.ceil(f.maxHp * 0.18));
      f.hp = Math.max(floorHp, f.hp - dmg * 0.68);
      if (f.evadeCD <= 0 && f.aiState !== 'evade' && this.rnd() < 0.28) {
        this.enterFighterEvade(f);
      }
      return;
    }

    // Kill window is open (~every 10s): real laser hits finish off wounded or lined-up targets decisively
    const lethalMult = 1.5 + Math.min(3.6, this.aiKillOverdue * 1.25);
    f.hp -= dmg * lethalMult;
    if (f.hp <= 0 || (this.aiKillOverdue > 2.2 && f.hp <= f.maxHp * 0.62)) {
      f.hp = 0;
      this.killFighter(f, false);
    } else if (f.evadeCD <= 0 && f.aiState !== 'evade' && this.rnd() < 0.25) {
      this.enterFighterEvade(f);
    }
  }

  private pickSweepWaypoint(f: AssaultAIFighter, out: THREE.Vector3): void {
    if (this.mapId === 'hoth') {
      // Sweep cleanly down expanded Echo Valley between Echo Base (z=-680) and southern AT-AT staging (z=+780)
      const targetZ = f.pos.z < 120 ? 360 + this.rnd() * 420 : -540 + this.rnd() * 300;
      const targetX = (this.rnd() - 0.5) * 680;
      const groundY = hothHeightAt(targetX, targetZ);
      const isLowSpeeder = f.variant === 'snowspeeder';
      out.set(
        targetX,
        isLowSpeeder ? Math.max(groundY + 30, 44 + this.rnd() * 44) : Math.max(groundY + 75, 115 + this.rnd() * 95),
        targetZ,
      );
      this.sanitizePointOutsideColliders(out, isLowSpeeder ? 40 : 52);
      return;
    }
    if (this.mapId === 'death_star') {
      // 42% dramatic Equatorial Trench sweeps, 58% expansive surface turbolaser skirmishes
      if (this.rnd() < 0.42) {
        const targetZ = f.pos.z < 0 ? 920 + this.rnd() * 340 : -980 - this.rnd() * 380;
        out.set((this.rnd() - 0.5) * 56, 16 + this.rnd() * 28, targetZ);
      } else {
        const targetZ = f.pos.z < 0 ? 480 + this.rnd() * 580 : -480 - this.rnd() * 580;
        out.set((this.rnd() - 0.5) * 1350, 125 + this.rnd() * 225, targetZ);
        this.sanitizePointOutsideColliders(out, 62);
      }
      return;
    }
    if (this.mapId === 'coruscant') {
      const targetZ = f.pos.z < 0 ? 360 + this.rnd() * 520 : -360 - this.rnd() * 520;
      out.set((this.rnd() - 0.5) * 1450, 95 + this.rnd() * 380, targetZ);
      this.sanitizePointOutsideColliders(out, 68);
      return;
    }
    if (this.mapId === 'lucrehulk_dock') {
      const ang = this.rnd() * Math.PI * 2;
      const rad = 580 + this.rnd() * 2150;
      const tierY = -620 + this.rnd() * 2050;
      out.set(Math.cos(ang) * rad, tierY, Math.sin(ang) * rad);
      this.sanitizePointOutsideColliders(out, 115);
      return;
    }
    if (this.mapId === 'endor_executor') {
      if (this.rnd() < 0.36) {
        // Low-altitude strafing sweep along the 2.3 km Executor cityscape superstructure & bridge corridor
        const targetZ = f.pos.z < -200 ? 780 + this.rnd() * 480 : -920 - this.rnd() * 320;
        out.set((this.rnd() - 0.5) * 420, 145 + this.rnd() * 165, targetZ);
      } else {
        const targetZ = f.pos.z < 0 ? 520 + this.rnd() * 1100 : -520 - this.rnd() * 1100;
        out.set((this.rnd() - 0.5) * 2100, -140 + this.rnd() * 780, targetZ);
      }
      this.sanitizePointOutsideColliders(out, 85);
      return;
    }
    if (this.mapId === 'scarif') {
      // While the planetary shield is active, 100% of squadrons clash in High Orbit (y = 2,360..2,920 m) above the Shield Gate;
      // once the Shield Gate is blown up, low-altitude squadrons dive through the cloud decks to the 8-island tropical archipelago & Citadel Tower!
      const inOrbit = this.scarifShieldActive || f.pos.y > 1350;
      if (inOrbit) {
        const targetZ = f.pos.z < 0 ? 520 + this.rnd() * 580 : -520 - this.rnd() * 580;
        out.set((this.rnd() - 0.5) * 1850, 2360 + this.rnd() * 560, targetZ);
        this.sanitizePointOutsideColliders(out, 72);
      } else {
        const targetZ = f.pos.z < 0 ? 320 + this.rnd() * 480 : -320 - this.rnd() * 480;
        const targetX = (this.rnd() - 0.5) * 1550;
        const minY = this.safeMinY(targetX, targetZ);
        out.set(targetX, Math.max(minY + 60, 95 + this.rnd() * 235), targetZ);
        this.sanitizePointOutsideColliders(out, 58);
      }
      return;
    }
    if (this.mapId === 'cloud_city') {
      // Sweeping dogfight lanes weaving between the 6 Tibanna Gas Platforms & towering cumulus cloud canyons
      const targetZ = f.pos.z < 0 ? 180 + this.rnd() * 340 : -180 - this.rnd() * 340;
      const targetX = (this.rnd() - 0.5) * 760;
      out.set(targetX, 75 + this.rnd() * 185, targetZ);
      this.sanitizePointOutsideColliders(out, 54);
      return;
    }
    // Kamino sweeping lanes over Tipoca platforms
    const targetZ = f.pos.z < 0 ? 210 + this.rnd() * 250 : -210 - this.rnd() * 250;
    const targetX = (this.rnd() - 0.5) * 720;
    const minY = this.safeMinY(targetX, targetZ);
    out.set(targetX, Math.max(minY + 55, 95 + this.rnd() * 125), targetZ);
    this.sanitizePointOutsideColliders(out, 52);
  }

  private enterFighterBreakOff(f: AssaultAIFighter, dur: number, climbAmt: number): void {
    f.aiState = 'break_off';
    f.stateT = dur;
    f.signedYawAccum = 0;
    f.rollBias = -f.rollBias;

    // Build a committed fly-over & climbing extension vector from current heading
    _v5.set(0, 0, 1).applyQuaternion(f.quat);
    _v6.set(-1, 0, 0).applyQuaternion(f.quat); // right
    const maxY = this.getArenaMaxY(f.pos.y);
    const vert = f.pos.y > maxY - 55 ? -0.26 : climbAmt;

    f.maneuverDir
      .copy(_v5)
      .addScaledVector(_v6, f.rollBias * (0.28 + this.rnd() * 0.22));
    f.maneuverDir.y = clamp(_v5.y * 0.35 + vert, -0.38, 0.62);

    // Map-smart valley escape: on Hoth, pull cleanly out over expanded Echo Valley instead of into cliffs!
    if (this.mapId === 'hoth') {
      if (f.pos.z < -620) {
        f.maneuverDir.z = Math.max(f.maneuverDir.z, 0.45);
        f.maneuverDir.y = Math.max(f.maneuverDir.y, 0.36);
      } else if (f.pos.z > 880) {
        f.maneuverDir.z = Math.min(f.maneuverDir.z, -0.45);
      }
      if (Math.abs(f.pos.x) > 520) {
        f.maneuverDir.x = lerp(f.maneuverDir.x, -Math.sign(f.pos.x) * 0.65, 0.65);
      }
    } else if (this.mapId === 'death_star' && Math.abs(f.pos.x) < DS_TRENCH_HALF_W + 4 && f.pos.y < 18) {
      // Climbing out of the Death Star trench stays straight down the channel while gaining altitude
      f.maneuverDir.x *= 0.25;
      f.maneuverDir.y = Math.max(f.maneuverDir.y, 0.48);
    }

    if (f.maneuverDir.lengthSq() < 1e-4) f.maneuverDir.set(0, 0.4, 1);
    else f.maneuverDir.normalize();
  }

  private enterFighterEvade(f: AssaultAIFighter): void {
    f.aiState = 'evade';
    f.stateT = 1.25 + this.rnd() * 0.85;
    f.evadeCD = 4.4 + this.rnd() * 2.4;
    f.signedYawAccum = 0;
    f.rollBias = -f.rollBias;

    _v5.set(0, 0, 1).applyQuaternion(f.quat);
    _v6.set(-1, 0, 0).applyQuaternion(f.quat);
    const minY = this.safeMinY(f.pos.x, f.pos.z);
    const climb = f.pos.y < minY + 70 ? 0.45 : (this.rnd() - 0.3) * 0.55;

    f.maneuverDir
      .copy(_v5)
      .multiplyScalar(0.75)
      .addScaledVector(_v6, f.rollBias * (0.65 + this.rnd() * 0.25));
    f.maneuverDir.y = clamp(climb, -0.32, 0.55);

    if (this.mapId === 'hoth') {
      if (f.pos.z < -620) f.maneuverDir.z = Math.max(f.maneuverDir.z, 0.4);
      if (Math.abs(f.pos.x) > 520) f.maneuverDir.x = -Math.sign(f.pos.x) * 0.65;
    }
    if (f.maneuverDir.lengthSq() < 1e-4) f.maneuverDir.set(0, 0.35, 1);
    else f.maneuverDir.normalize();
  }

  private pickFighterAssignment(
    f: AssaultAIFighter,
    idx: number,
    objs: AssaultObjective[],
  ): void {
    const oppFaction: AssaultFaction = f.faction === 'alliance' ? 'empire' : 'alliance';
    f.targetObjIdx = -1;
    f.targetFighterIdx = -1;
    f.signedYawAccum = 0;

    // Current forward vector for forward-cone intercept scoring
    _v7.set(0, 0, 1).applyQuaternion(f.quat);

    // Bombers (and ~26% of fighters) run deliberate objective strafe passes, spread across alive objectives
    const wantObj = f.role === 'bomber' || this.rnd() < 0.26;
    if (wantObj) {
      let bestObj = -1;
      let bestScore = Infinity;
      for (let k = 0; k < objs.length; k++) {
        const o = objs[k];
        if (o.era && o.era !== this.era) continue;
        if (!o.alive || o.faction !== oppFaction || this.isObjectiveShielded(o)) continue;
        const dist = f.pos.distanceTo(o.pos);
        // Prioritize Orbital Shield Gate Generators while the Scarif planetary shield is still up!
        const gateBonus = o.id.startsWith('scarif-gate-gen-') ? -280 : 0;
        // Avoid picking an objective we are literally right on top of (forces a clean approach)
        const tooClosePen = dist < 170 ? 420 : 0;
        const crowdPen = (k < this.aiObjTargetCounts.length ? this.aiObjTargetCounts[k] : 0) * 185;
        const score = dist + gateBonus + crowdPen + tooClosePen + this.rnd() * 110;
        if (score < bestScore) {
          bestScore = score;
          bestObj = k;
        }
      }
      if (bestObj >= 0) {
        f.targetObjIdx = bestObj;
        if (bestObj < this.aiObjTargetCounts.length) this.aiObjTargetCounts[bestObj]++;
        f.aiState = 'attack_run';
        f.stateT = 7.5 + this.rnd() * 3.0;
        f.retargetT = 3.2 + this.rnd() * 2.2;
        return;
      }
    }

    // Dogfight intercept with distributed targeting & anti-mutual-circle scoring
    let bestF = -1;
    let bestScore = Infinity;
    for (let k = 0; k < this.fighters.length; k++) {
      const other = this.fighters[k];
      if (!other.slotActive || !other.alive || other.faction !== oppFaction) continue;
      _v5.copy(other.pos).sub(f.pos);
      const dist = _v5.length();
      if (dist < 1e-3) continue;
      const fwdDot = _v7.dot(_v5) / dist;

      // Penalize over-targeted enemies AND mutual close-range tail-chase pairs (breaks circle fights!),
      // while favoring wounded smoking bogeys so wingmen finish dogfight kills cleanly
      const crowdPen = this.aiFighterTargetCounts[k] * 220;
      const mutualPen = other.targetFighterIdx === idx && dist < 310 ? 380 : 0;
      const tooClosePen = dist < 110 && fwdDot < 0.25 ? 300 : 0;
      const coneBonus = -Math.max(0, fwdDot) * 145;
      const woundBonus = -(1 - other.hp / Math.max(1, other.maxHp)) * 145;
      const score = dist + crowdPen + mutualPen + tooClosePen + coneBonus + woundBonus + this.rnd() * 140;

      if (score < bestScore) {
        bestScore = score;
        bestF = k;
      }
    }

    if (bestF >= 0) {
      f.targetFighterIdx = bestF;
      this.aiFighterTargetCounts[bestF]++;
      f.aiState = 'engage';
      f.stateT = 5.5 + this.rnd() * 3.0;
      f.retargetT = 3.0 + this.rnd() * 2.2;
    } else {
      f.aiState = 'reposition';
      f.stateT = 3.2 + this.rnd() * 1.8;
      f.retargetT = 2.0 + this.rnd() * 1.2;
      this.pickSweepWaypoint(f, f.waypoint);
    }
  }

  // ==========================================================================
  // Squadron Formations & First-Arrival Wingmen
  // ==========================================================================

  /** Lowest living, non-escorting member of this fighter's squadron (may be the fighter itself). */
  private getSquadLeader(f: AssaultAIFighter): AssaultAIFighter | null {
    const squad = this.squads[f.squadId];
    if (!squad) return null;
    for (let i = 0; i < squad.length; i++) {
      const m = this.fighters[squad[i]];
      if (m && m.slotActive && m.alive && m.escortSlot < 0) return m;
    }
    return null;
  }

  private hostileWithin(f: AssaultAIFighter, range: number): boolean {
    const r2 = range * range;
    for (let k = 0; k < this.fighters.length; k++) {
      const o = this.fighters[k];
      if (o.slotActive && o.alive && o.faction !== f.faction && o.pos.distanceToSquared(f.pos) < r2) return true;
    }
    const p1 = this.game.activeShip;
    if (f.faction !== this.playerFaction && p1 && p1.state === 'flying' && !p1.isRadarHidden && p1.pos.distanceToSquared(f.pos) < r2) {
      return true;
    }
    const p2 = this.p2Ship;
    return !!(
      this.splitscreenMode !== 'off' &&
      p2 &&
      f.faction !== this.p2Faction &&
      p2.state === 'flying' &&
      !p2.isRadarHidden &&
      p2.pos.distanceToSquared(f.pos) < r2
    );
  }

  /** Send an idle wingman back onto its leader's wing. Returns false when it should pick its own fight instead. */
  private tryFormUp(f: AssaultAIFighter): boolean {
    if (f.formCD > 0) return false;
    const lead = this.getSquadLeader(f);
    if (!lead || lead === f) return false;
    if (f.pos.distanceToSquared(lead.pos) > FORMATION_MAX_LEASH * FORMATION_MAX_LEASH) return false;
    if (this.hostileWithin(f, FORMATION_BREAK_RANGE)) return false;
    f.aiState = 'formation';
    f.stateT = 24;
    f.targetFighterIdx = -1;
    f.targetObjIdx = -1;
    f.signedYawAccum = 0;
    return true;
  }

  /** Release a formation wingman the moment its squadron meets the enemy (or the leader is lost or too far ahead). */
  private updateFormationState(f: AssaultAIFighter, idx: number, objs: AssaultObjective[]): void {
    const lead = this.getSquadLeader(f);
    const leadObj = lead && lead.aiState === 'attack_run' ? objs[lead.targetObjIdx] : undefined;
    const joinRun = !!(lead && leadObj?.alive && lead.pos.distanceToSquared(leadObj.pos) < 540 * 540);
    const lost =
      !lead ||
      lead === f ||
      lead.aiState === 'evade' ||
      f.pos.distanceToSquared(lead.pos) > FORMATION_MAX_LEASH * FORMATION_MAX_LEASH;
    if (!lost && !joinRun && f.stateT > 0 && !this.hostileWithin(f, FORMATION_BREAK_RANGE)) return;

    f.formCD = 7 + this.rnd() * 6;
    this.pickFighterAssignment(f, idx, objs);
    if (joinRun && lead && (f.role === 'bomber' || this.rnd() < 0.6)) {
      f.targetFighterIdx = -1;
      f.targetObjIdx = lead.targetObjIdx;
      f.aiState = 'attack_run';
      f.stateT = 6.5 + this.rnd() * 2.0;
      f.retargetT = 4.0;
    }
  }

  /** Put 2-3 allied fighters on the player's wing for the opening hyperspace jump. */
  private assignArrivalWingmen(ship: Ship): void {
    const want = this.game.isMobileGraphics ? 2 : 3;
    const usable = (f: AssaultAIFighter): boolean =>
      f.slotActive &&
      f.alive &&
      f.faction === this.playerFaction &&
      f.variant !== 'snowspeeder' &&
      f.variant !== 'cloud_car' &&
      f.radius < 9;
    let best: number[] | null = null;
    let bestScore = 0;
    for (const squad of this.squads) {
      const members = squad.filter((k) => usable(this.fighters[k]));
      if (members.length < 2) continue;
      // Prefer pilots flying the same craft as the player, then a full three-ship element
      const same = members.filter((k) => this.fighters[k].variant === ship.variant).length;
      const score = Math.min(want, members.length) + same * 2;
      if (score > bestScore) {
        bestScore = score;
        best = members;
      }
    }
    if (!best) return;
    for (let n = 0; n < Math.min(want, best.length); n++) {
      const f = this.fighters[best[n]];
      f.escortSlot = n;
      f.escortT = ESCORT_HOLD_SEC + n * 0.5;
      f.escortRoll = 0;
      f.escortTargetPos = undefined;
      f.escortSmoothedFwd = undefined;
      this.updateEscort(f, 0);
    }
  }

  private escortWingHalfSpan(v: ShipVariant): number {
    switch (v) {
      case 'arc170': return 13.5;
      case 'yt1300': return 14.5;
      case 'uwing': return 12.0;
      case 'laat': return 11.5;
      case 'lambda': return 11.5;
      case 'bwing': return 10.5;
      case 'ywing': return 10.0;
      case 'starfighter': return 9.5;
      case 'tie_bomber':
      case 'tie_defender': return 8.5;
      default:
        return Math.max(6.8, (CANON_SHIP_HIT_RADIUS[v] ?? 6.2) * 1.15);
    }
  }

  /** Wingspan-aware formation positions around the player so wide craft (ARC-170) never touch wingtips. */
  private escortOffset(f: AssaultAIFighter, ship: Ship, inTunnel: boolean, out: THREE.Vector3): THREE.Vector3 {
    const minSpan = this.escortWingHalfSpan(ship.variant) + this.escortWingHalfSpan(f.variant);
    if (inTunnel) {
      const latT = clamp(minSpan * 0.56, 10.5, 13.2);
      switch (f.escortSlot) {
        case 0:
          return out.set(-latT, 2.6, 13.0);
        case 1:
          return out.set(latT, -2.2, 18.0);
        default:
          return out.set(-3.5, 6.0, 25.0);
      }
    }
    const lat = Math.max(22, minSpan * 1.38);
    switch (f.escortSlot) {
      case 0:
        return out.set(-lat, 1.8, 5.5);
      case 1:
        return out.set(lat, -1.0, 9.5);
      default:
        return out.set(-lat * 1.55, 5.0, 19.0);
    }
  }

  /** Fly one arrival wingman with independent pilot reaction lag & turn-induced bank. */
  private updateEscort(f: AssaultAIFighter, dt: number): boolean {
    const ship = this.game.activeShip;
    const hs = this.game.hyperspace;
    const inTunnel = !!hs?.isInTunnel();
    if (!ship || ship.state !== 'flying' || this.winner) {
      this.releaseEscort(f);
      return false;
    }
    this.escortOffset(f, ship, inTunnel, _v5);

    if (inTunnel && hs) {
      // The assault map is masked inside the tunnel, so wingmen ride in the tunnel's own ship-locked group
      if (f.group.parent !== hs.group) hs.group.add(f.group);
      const sway = this.elapsed * (1.75 + f.escortSlot * 0.28) + f.escortSlot * 2.3;
      _v5.y += Math.sin(sway) * 0.36;
      _v5.x += Math.cos(sway * 0.72) * 0.28;
      f.group.position.copy(_v5);
      f.group.quaternion.setFromAxisAngle(_fwdAxis, Math.sin(sway * 0.55) * 0.085);
      f.pos.copy(_v5).applyQuaternion(ship.q).add(ship.pos);
      f.quat.copy(ship.q);
      f.speed = ship.speed;
      f.vel.set(0, 0, 1).applyQuaternion(f.quat).multiplyScalar(f.speed);
      f.escortTargetPos?.copy(f.pos);
      f.escortSmoothedFwd?.set(0, 0, 1).applyQuaternion(ship.q);
      f.escortRoll = 0;
      f.streak.setVisible(false);
      for (const p of f.built.plumes) {
        p.visible = true;
        p.scale.set(1, 1, 1.7);
      }
      return true;
    }

    if (f.group.parent !== this.fighterGroup) {
      this.fighterGroup.add(f.group);
      f.streak.reset(f.pos.x, f.pos.y, f.pos.z);
      f.streak.setVisible(!this.game.isMobileGraphics);
    }
    f.escortT -= dt;
    const shipFwd = _v6.set(0, 0, 1).applyQuaternion(ship.q).normalize();
    // Transform local station into world space and add gentle independent pilot weave
    _v5.applyQuaternion(ship.q).add(ship.pos);
    const driftT = this.elapsed;
    _v5.x += Math.sin(driftT * (0.75 + f.escortSlot * 0.21) + f.escortSlot * 2.4) * 3.2;
    _v5.y += Math.cos(driftT * (0.62 + f.escortSlot * 0.17) + f.escortSlot) * 1.8;

    if (!f.escortTargetPos) f.escortTargetPos = f.pos.clone();
    if (!f.escortSmoothedFwd) f.escortSmoothedFwd = shipFwd.clone();

    _v3.set(0, 0, 1).applyQuaternion(f.quat).normalize();
    const strayed = _v3.dot(shipFwd) < 0.15 || f.pos.distanceToSquared(_v5) > 195 * 195;
    if (f.escortT <= 0 || strayed || (f.escortT < ESCORT_HOLD_SEC - 2.5 && this.hostileWithin(f, 210))) {
      this.releaseEscort(f);
      return false;
    }

    if (dt > 0) {
      // Human-like pilot reaction lag (~0.45-0.65s) instead of 1:1 mirrored ship attitude
      const reactRate = 1.45 + (f.escortSlot % 3) * 0.22;
      f.escortTargetPos.lerp(_v5, 1 - Math.exp(-reactRate * dt));
      f.escortSmoothedFwd.lerp(shipFwd, 1 - Math.exp(-1.25 * dt)).normalize();

      // Lead-pursuit toward delayed formation station
      _v2.copy(f.escortTargetPos).addScaledVector(f.escortSmoothedFwd, 38).sub(f.pos);
      if (_v2.lengthSq() > 1e-4) _v2.normalize();
      else _v2.copy(f.escortSmoothedFwd);

      // Delayed throttle response to catch up or ease back
      const alongErr = _v4.copy(f.escortTargetPos).sub(f.pos).dot(f.escortSmoothedFwd);
      const desiredSpd = clamp(ship.speed + clamp(alongErr * 0.85, -24, 34), 62, 168);
      f.speed = lerp(f.speed, desiredSpd, 1 - Math.exp(-1.9 * dt));

      // Natural turn-induced roll bank + only subtle ~25% delayed echo of player bank
      const turnBankSign = _wB.crossVectors(_v3, _v2).dot(_upAxis);
      _wC.set(0, 1, 0).applyQuaternion(ship.q);
      _wD.crossVectors(_upAxis, shipFwd);
      const playerRoll = _wD.lengthSq() > 1e-4 ? Math.atan2(_wC.dot(_wD.normalize()), _wC.y) : 0;
      const targetBank = clamp(-turnBankSign * 2.4 + playerRoll * 0.25, -0.88, 0.88);
      f.escortRoll = lerp(f.escortRoll ?? 0, targetBank, 1 - Math.exp(-2.0 * dt));

      // Build banked orientation along wingman's own turn curve and slerp lazily
      _wD.crossVectors(_v2, _upAxis);
      if (_wD.lengthSq() < 1e-4) _wD.set(1, 0, 0);
      else _wD.normalize();
      _wC.crossVectors(_wD, _v2).normalize(); // upright ortho up
      _wB.copy(_wC).multiplyScalar(Math.cos(f.escortRoll)).addScaledVector(_wD, -Math.sin(f.escortRoll)).normalize();
      _m4.makeBasis(_wD.crossVectors(_wB, _v2).normalize(), _wB, _v2);
      _q1.setFromRotationMatrix(_m4);
      f.quat.slerp(_q1, 1 - Math.exp(-2.1 * dt));

      // Fly along wingman's own nose + soft station-keeping catchup
      _v3.set(0, 0, 1).applyQuaternion(f.quat).normalize();
      f.pos.addScaledVector(_v3, f.speed * dt);
      f.pos.lerp(f.escortTargetPos, 1 - Math.exp(-0.9 * dt));
      f.pos.y = Math.max(f.pos.y, this.safeMinY(f.pos.x, f.pos.z) - 14);
    } else {
      f.pos.copy(_v5);
      f.quat.copy(ship.q);
      f.speed = ship.speed;
      f.escortTargetPos.copy(_v5);
      _v3.set(0, 0, 1).applyQuaternion(f.quat);
    }

    f.vel.copy(_v3).multiplyScalar(f.speed);
    f.group.position.copy(f.pos);
    f.group.quaternion.copy(f.quat);
    for (const p of f.built.plumes) {
      p.visible = true;
      p.scale.set(1, 1, 1.35);
    }
    if (!this.game.isMobileGraphics) {
      f.streak.update(dt, f.pos.x - _v3.x * 3.1, f.pos.y - _v3.y * 3.1, f.pos.z - _v3.z * 3.1, this.game.camera.position);
    }
    return true;
  }

  private releaseEscort(f: AssaultAIFighter): void {
    if (f.group.parent !== this.fighterGroup) this.fighterGroup.add(f.group);
    f.escortSlot = -1;
    f.escortT = 0;
    f.formCD = 5 + this.rnd() * 4;
    f.speed = clamp(f.speed, 80, 132);
    f.group.position.copy(f.pos);
    f.group.quaternion.copy(f.quat);
    // Peel away from the player before hunting
    this.enterFighterBreakOff(f, 1.1 + this.rnd() * 0.5, 0.22);
  }

  private updateFighters(dt: number): void {
    if (this.aiKillCooldown > 0) {
      this.aiKillCooldown = Math.max(0, this.aiKillCooldown - dt);
      this.aiKillOverdue = 0;
    } else {
      this.aiKillOverdue += dt;
    }
    const playerShip = this.game.activeShip;
    const playerAlive = !!(playerShip && playerShip.state === 'flying');
    const objs = this.mapObjectives[this.mapId] ?? [];

    // Rebuild lightweight squadron target distribution counts (zero allocation)
    this.aiFighterTargetCounts.fill(0);
    this.aiObjTargetCounts.fill(0);
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (!f.slotActive || !f.alive) continue;
      if (f.targetFighterIdx >= 0 && f.targetFighterIdx < this.aiFighterTargetCounts.length) {
        this.aiFighterTargetCounts[f.targetFighterIdx]++;
      }
      if (f.targetObjIdx >= 0 && f.targetObjIdx < this.aiObjTargetCounts.length) {
        this.aiObjTargetCounts[f.targetObjIdx]++;
      }
    }

    let playerChasers = 0;

    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (!f.slotActive) continue;

      // Reinforcements keep flying in at full squadron strength right up to the final kill, so the sky never empties out.
      // (Tickets only count losses; they no longer cap how many fighters are airborne.)
      if (!f.alive) {
        if (!this.winner && this.getTickets(f.faction) > 0) {
          f.respawnT -= dt;
          if (f.respawnT <= 0) {
            this.spawnFighterAtStaging(f, i);
            // Squadron mates lost in the same fight return together as one formation
            for (const k of this.squads[f.squadId] ?? []) {
              const mate = this.fighters[k];
              if (mate !== f && mate.slotActive && !mate.alive && mate.respawnT < 3.2) this.spawnFighterAtStaging(mate, k);
            }
          }
        }
        continue;
      }

      if (f.escortSlot >= 0 && this.updateEscort(f, dt)) continue;

      f.hitByPlayerT = Math.max(0, f.hitByPlayerT - dt);
      f.formCD = Math.max(0, f.formCD - dt);
      f.flybyCD = Math.max(0, f.flybyCD - dt);
      f.evadeCD = Math.max(0, f.evadeCD - dt);
      f.weavePhase += dt * 2.15;
      f.stateT -= dt;
      f.retargetT -= dt;

      // Current forward vector BEFORE steering (used for state decisions & yaw-circle detector)
      _v3.set(0, 0, 1).applyQuaternion(f.quat);
      const prevFwdX = _v3.x;
      const prevFwdZ = _v3.z;

      // Validate active target or transition expired states
      if (f.aiState === 'formation') {
        this.updateFormationState(f, i, objs);
      } else if (f.aiState === 'break_off' || f.aiState === 'evade') {
        if (f.stateT <= 0 && !this.tryFormUp(f)) {
          this.pickFighterAssignment(f, i, objs);
        }
      } else if (f.aiState === 'reposition') {
        if ((f.stateT <= 0 || f.pos.distanceToSquared(f.waypoint) < 110 * 110) && !this.tryFormUp(f)) {
          this.pickFighterAssignment(f, i, objs);
        }
      } else {
        const objInvalid = f.aiState === 'attack_run' && (f.targetObjIdx < 0 || !objs[f.targetObjIdx]?.alive);
        const fgtInvalid =
          f.aiState === 'engage' &&
          (f.targetFighterIdx < 0 || !this.fighters[f.targetFighterIdx]?.alive);
        if ((objInvalid || fgtInvalid || (f.retargetT <= 0 && f.stateT <= 0)) && !this.tryFormUp(f)) {
          this.pickFighterAssignment(f, i, objs);
        }
      }

      // Compute desired steering vector (_v2) and aim point (_v1) based on tactical AI state
      let chasePlayer = false;
      let hasCombatTarget = false;
      let distToTarget = 350;
      let speedMult = 1.0;
      // Formation flying overrides: absolute speed to hold station and the leader's bank angle (0 / null = not in formation)
      let formSpeed = 0;
      let formBank: number | null = null;

      const squadLead = f.aiState === 'formation' ? this.getSquadLeader(f) : null;
      if (squadLead && squadLead !== f) {
        const spacing = Math.max(1, (squadLead.radius + f.radius) / 12.8);
        this.formationOffset(f.squadSlot, spacing, _v1).applyQuaternion(squadLead.quat).add(squadLead.pos);
        _v5.copy(_v1).sub(f.pos);
        const gap = _v5.length();
        formSpeed = clamp(squadLead.speed + _v5.dot(_v3) * 0.85, 54, 170);
        if (gap < 60) formBank = squadLead.bank;
        // Steer at a point ahead of the wing slot so station-keeping stays smooth instead of hunting side to side
        _v2.set(0, 0, 1).applyQuaternion(squadLead.quat).multiplyScalar(70).add(_v5);
        if (_v2.lengthSq() < 1e-4) _v2.copy(_v3);
        else _v2.normalize();
        distToTarget = gap;
      } else if (f.aiState === 'break_off') {
        // Committed straight high-speed climb / fly-over extension (never turns back early!)
        _v2.copy(f.maneuverDir);
        _v1.copy(f.pos).addScaledVector(f.maneuverDir, 280);
        distToTarget = 280;
        speedMult = 1.16;
      } else if (f.aiState === 'evade') {
        // Agile defensive jink + climb/break turn
        _v2.copy(f.maneuverDir);
        _v6.set(-1, 0, 0).applyQuaternion(f.quat);
        _v2.addScaledVector(_v6, Math.sin(f.weavePhase * 2.6) * 0.28);
        _v2.normalize();
        _v1.copy(f.pos).addScaledVector(_v2, 220);
        distToTarget = 220;
        speedMult = 1.14;
      } else if (f.aiState === 'reposition') {
        _v1.copy(f.waypoint);
        _v2.copy(_v1).sub(f.pos);
        distToTarget = _v2.length();
        if (distToTarget > 1e-3) _v2.divideScalar(distToTarget);
        else _v2.copy(_v3);
        speedMult = 1.08;
      } else if (f.aiState === 'attack_run' && f.targetObjIdx >= 0 && objs[f.targetObjIdx]?.alive) {
        const o = objs[f.targetObjIdx];
        hasCombatTarget = true;
        // Aim elevated above capital bridges and ground objectives so strafing runs clear hull wedges cleanly
        const aimLift = this.mapId === 'coruscant' ? Math.max(24, o.radius * 0.5) : Math.max(12, o.radius * 0.38);
        _v1.set(o.pos.x, o.pos.y + aimLift, o.pos.z);
        _v2.copy(_v1).sub(f.pos);
        distToTarget = _v2.length();
        if (distToTarget > 1e-3) _v2.divideScalar(distToTarget);
        else _v2.copy(_v3);

        const aimDot = _v3.dot(_v2);
        const pullUpDist = Math.max(168, o.radius * 1.45 + 112);
        // Pull up & fly over cleanly as soon as we complete the strafe pass (eliminates objective circling!)
        if (distToTarget < pullUpDist || (distToTarget < 260 && aimDot < 0.22) || f.stateT <= 0) {
          this.enterFighterBreakOff(f, 2.2 + this.rnd() * 1.1, 0.50 + this.rnd() * 0.14);
          _v2.copy(f.maneuverDir);
          hasCombatTarget = false;
          speedMult = 1.16;
        } else {
          speedMult = distToTarget > 340 ? 1.10 : 0.96;
        }
      } else {
        // 'engage' -- 3D energy dogfighting with lead intercept & boom-and-zoom break-offs
        let tPos: THREE.Vector3 | null = null;
        let tVel: THREE.Vector3 | null = null;

        const isVaderTrenchHunter =
          this.mapId === 'death_star' &&
          this.deathStarVaderPursuitT > 0 &&
          this.deathStarExhaustObj?.alive &&
          this.deathStarVaderIndices.includes(i);

        if (
          playerAlive &&
          !playerShip!.isRadarHidden &&
          f.faction !== this.playerFaction &&
          (isVaderTrenchHunter ||
            (f.role === 'fighter' &&
              playerChasers < 3 &&
              f.pos.distanceToSquared(playerShip!.pos) < 620 * 620))
        ) {
          chasePlayer = true;
          if (!isVaderTrenchHunter) playerChasers++;
          tPos = playerShip!.pos;
          _v5.copy(playerShip!.forward).multiplyScalar(playerShip!.speed);
          tVel = _v5;
        } else if (f.targetFighterIdx >= 0 && this.fighters[f.targetFighterIdx]?.alive) {
          const tf = this.fighters[f.targetFighterIdx];
          tPos = tf.pos;
          tVel = tf.vel;
        }

        if (tPos) {
          hasCombatTarget = true;
          const rawDist = f.pos.distanceTo(tPos);
          let tLead = clamp(rawDist / 560, 0.04, 1.02);
          _v1.copy(tPos);
          if (tVel) {
            _v1.addScaledVector(tVel, tLead);
            tLead = clamp(f.pos.distanceTo(_v1) / 560, 0.04, 1.08);
            _v1.copy(tPos).addScaledVector(tVel, tLead);
          }

          _v2.copy(_v1).sub(f.pos);
          distToTarget = _v2.length();
          if (distToTarget > 1e-3) _v2.divideScalar(distToTarget);
          else _v2.copy(_v3);

          const aimDot = _v3.dot(_v2);
          // Overshoot or sustained circle-fight deadlock -> High-Yo-Yo climb & boom-and-zoom extension!
          const overshot = isVaderTrenchHunter
            ? rawDist < 42 || (rawDist < 95 && aimDot < -0.2)
            : rawDist < 84 || (rawDist < 165 && aimDot < -0.05);
          if (overshot || (!isVaderTrenchHunter && (Math.abs(f.signedYawAccum) > 3.15 || f.stateT <= 0))) {
            this.enterFighterBreakOff(f, 1.9 + this.rnd() * 1.0, 0.46 + this.rnd() * 0.16);
            _v2.copy(f.maneuverDir);
            hasCombatTarget = false;
            chasePlayer = false;
            speedMult = 1.15;
          } else {
            // Subtle natural pilot motion only at long range (never creates circular orbits)
            if (rawDist > 260) {
              _v2.x += Math.cos(f.weavePhase * 0.65) * 0.035;
              _v2.y += Math.sin(f.weavePhase * 0.55) * 0.025;
            }
            speedMult = isVaderTrenchHunter
              ? (rawDist > 210 ? 1.18 : rawDist < 85 ? 0.92 : 1.08)
              : (rawDist > 290 ? 1.10 : rawDist < 135 ? 0.93 : 1.02);
          }
        } else {
          f.aiState = 'reposition';
          f.stateT = 3.0 + this.rnd() * 1.5;
          this.pickSweepWaypoint(f, f.waypoint);
          _v1.copy(f.waypoint);
          _v2.copy(_v1).sub(f.pos).normalize();
          speedMult = 1.08;
        }
      }

      // Track whether this fighter is actively pursuing the player so the ARC-170 aft turret can prioritize tailers
      f.chasingPlayer = chasePlayer;

      // Boids separation from nearby fighters (prevents clumping & stacked spins)
      for (let k = 0; k < this.fighters.length; k++) {
        if (k === i || !this.fighters[k].slotActive || !this.fighters[k].alive) continue;
        _v5.copy(f.pos).sub(this.fighters[k].pos);
        const dSq = _v5.lengthSq();
        // Squadron mates holding station may fly tighter than the general anti-clump radius
        if (dSq > 12 * 12 && f.aiState === 'formation' && this.fighters[k].squadId === f.squadId) continue;
        if (dSq > 1e-3 && dSq < 34 * 34) {
          const inv = 1 / Math.sqrt(dSq);
          _v2.addScaledVector(_v5, inv * (1 - dSq / (34 * 34)) * 1.35);
        }
      }

      // Arena boundary pull-back (graceful turn back into combat zone)
      const arenaR =
        this.mapId === 'lucrehulk_dock'
          ? 3550
          : this.mapId === 'endor_executor'
            ? 3100
            : this.mapId === 'scarif'
              ? 2450
              : this.mapId === 'coruscant'
                ? 1880
                : this.mapId === 'death_star'
                  ? 1840
                  : this.mapId === 'geonosis'
                    ? 1300
                    : this.mapId === 'cloud_city'
                      ? 1180
                      : 1050;
      const radSq = f.pos.x * f.pos.x + f.pos.z * f.pos.z;
      if (radSq > arenaR * arenaR) {
        const pull = clamp((Math.sqrt(radSq) - arenaR) / 180, 0, 1.8);
        const returnY =
          this.mapId === 'scarif' && (this.scarifShieldActive || f.pos.y > 1350)
            ? 2580
            : this.mapId === 'lucrehulk_dock'
              ? 340
              : this.mapId === 'endor_executor'
                ? 240
                : this.mapId === 'coruscant'
                  ? 220
                  : 140;
        _v5.set(-f.pos.x, returnY - f.pos.y, -f.pos.z).normalize();
        _v2.addScaledVector(_v5, pull * 2.1);
      }

      // Hoth Echo Valley corridor guidance: keep battles sweeping inside the expanded canyon instead of behind peaks
      if (this.mapId === 'hoth') {
        const outsideX = Math.abs(f.pos.x) - 660;
        if (outsideX > 0) {
          const w = clamp(outsideX / 160, 0, 1.5);
          _v2.x += -Math.sign(f.pos.x) * w * 1.25;
          if (outsideX > 110 && f.aiState === 'engage') {
            f.aiState = 'reposition';
            f.stateT = 2.8;
            this.pickSweepWaypoint(f, f.waypoint);
          }
        }
        if (f.pos.z < -1080) {
          const w = clamp((-1080 - f.pos.z) / 110, 0, 1.6);
          _v2.z += w * 1.55;
          _v2.y += w * 0.55;
        } else if (f.pos.z > 1280) {
          const w = clamp((f.pos.z - 1280) / 120, 0, 1.5);
          _v2.z -= w * 1.4;
        }
      }

      // 3D Look-Ahead Terrain, Mountain Slope & Floor Avoidance
      const minYNow = this.safeMinY(f.pos.x, f.pos.z);
      const minY1 = this.safeMinY(f.pos.x + _v3.x * 125, f.pos.z + _v3.z * 125);
      const minY2 = this.safeMinY(f.pos.x + _v3.x * 245, f.pos.z + _v3.z * 245);
      const lookMinY = Math.max(minYNow, minY1, minY2);
      if (f.pos.y < lookMinY + 38) {
        const urgency = clamp((lookMinY + 38 - f.pos.y) / 44, 0, 2.2);
        _v2.y += urgency * 1.55;

        // Horizontal down-slope steering on rugged planetary terrain (prevents circling into Hoth ridges)
        if (this.mapId === 'hoth' || this.mapId === 'scarif') {
          const gx = this.safeMinY(f.pos.x + 42, f.pos.z) - this.safeMinY(f.pos.x - 42, f.pos.z);
          const gz = this.safeMinY(f.pos.x, f.pos.z + 42) - this.safeMinY(f.pos.x, f.pos.z - 42);
          const gLen = Math.hypot(gx, gz);
          if (gLen > 12) {
            _v2.x -= (gx / gLen) * urgency * 0.92;
            _v2.z -= (gz / gLen) * urgency * 0.92;
          }
        }
      }
      const maxY = this.getArenaMaxY(f.pos.y);
      if (f.pos.y > maxY) {
        _v2.y -= clamp((f.pos.y - maxY) / 75, 0, 1.4);
      }

      if (_v2.lengthSq() < 1e-4) _v2.copy(_v3);
      else _v2.normalize();

      // Multi-probe 3D flight-corridor & desired-turn capital ship / obstacle avoidance (zero allocation)
      _avoidAccum.set(0, 0, 0);
      const spdScale = clamp(f.speed / 105, 0.78, 1.32);
      const avoidUrgency = Math.max(
        this.accumulateAvoidProbe(f.pos, _v3, 0, 24, 3.6, 1.0),
        this.accumulateAvoidProbe(f.pos, _v3, 46 * spdScale, 28, 2.8, 0.92),
        this.accumulateAvoidProbe(f.pos, _v3, 105 * spdScale, 34, 2.1, 0.78),
        this.accumulateAvoidProbe(f.pos, _v3, 175 * spdScale, 40, 1.45, 0.60),
        this.accumulateAvoidProbe(f.pos, _v3, 245 * spdScale, 42, 0.92, 0.42),
        this.accumulateAvoidProbe(f.pos, _v2, 78 * spdScale, 28, 1.85, 0.74),
        this.accumulateAvoidProbe(f.pos, _v2, 148 * spdScale, 32, 1.15, 0.52),
      );

      if (avoidUrgency > 0 && _avoidAccum.lengthSq() > 1e-6) {
        _avoidNorm.copy(_avoidAccum).normalize();

        // Project current flight vector onto the hull's tangent plane so fighters bank AROUND/OVER hulls cleanly
        _avoidTan.copy(_v3);
        const intoFwd = _avoidTan.dot(_avoidNorm);
        if (intoFwd < 0) {
          _avoidTan.addScaledVector(_avoidNorm, -intoFwd);
        }

        // Head-on broadside / wedge approach: commit decisively to rollBias flank + dorsal/ventral clearance
        if (_avoidTan.lengthSq() < 0.18) {
          _v6.set(-1, 0, 0).applyQuaternion(f.quat);
          const vertPref = f.pos.y > maxY - 55 ? -0.58 : _avoidNorm.y >= -0.25 ? 0.74 : -0.62;
          _avoidTan.set(0, vertPref, 0).addScaledVector(_v6, f.rollBias * 0.86);
          _avoidTan.addScaledVector(_avoidNorm, -_avoidTan.dot(_avoidNorm));
          if (_avoidTan.lengthSq() < 1e-4) {
            _avoidTan.set(-_avoidNorm.z, 0.45, _avoidNorm.x);
            _avoidTan.addScaledVector(_avoidNorm, -_avoidTan.dot(_avoidNorm));
          }
        }
        _avoidTan.normalize();

        // Combine sweeping tangential pass with outward normal clearance
        const tanW = lerp(0.86, 0.58, avoidUrgency);
        const normW = lerp(0.50, 0.82, avoidUrgency);
        _avoidEscape
          .copy(_avoidTan)
          .multiplyScalar(tanW)
          .addScaledVector(_avoidNorm, normW)
          .normalize();

        const blend = clamp(avoidUrgency * 1.16, 0.46, 0.99);
        _v2.lerp(_avoidEscape, blend);
        if (_v2.lengthSq() < 1e-4) _v2.copy(_avoidEscape);
        else _v2.normalize();

        // Commit tactical AI state so fighter completes the fly-around instead of snapping back into the hull
        if (avoidUrgency >= 0.62) {
          if (f.aiState === 'attack_run' || f.aiState === 'engage') {
            f.aiState = 'break_off';
            f.stateT = Math.max(f.stateT, 1.65 + this.rnd() * 0.85);
            f.signedYawAccum = 0;
            f.maneuverDir.copy(_avoidEscape);
            hasCombatTarget = false;
            chasePlayer = false;
          } else if (f.aiState === 'break_off' || f.aiState === 'evade') {
            f.maneuverDir.lerp(_avoidEscape, Math.min(1, dt * 9 + avoidUrgency * 0.55)).normalize();
          } else if (f.aiState === 'reposition' && f.pos.distanceToSquared(f.waypoint) < 220 * 220) {
            this.pickSweepWaypoint(f, f.waypoint);
          }
        } else if (f.aiState === 'break_off' || f.aiState === 'evade') {
          f.maneuverDir.lerp(_avoidEscape, Math.min(1, dt * 5.5)).normalize();
        }
      }

      // Smooth quaternion turn with authentic fighter banking
      _v4.set(-1, 0, 0).applyQuaternion(f.quat); // right
      const turnDot = _v4.dot(_v2);
      const wantBank = formBank ?? clamp(turnDot * 1.38, -1.14, 1.14);
      f.bank = lerp(f.bank, wantBank, Math.min(1, dt * 5.2));

      // Dynamic dogfight throttle modulation (68..132 m/s energetic pacing)
      const targetSpd =
        formSpeed > 0
          ? formSpeed
          : clamp(f.baseSpeed * speedMult * (1 - Math.abs(turnDot) * 0.11), 68, 132);
      f.speed = lerp(f.speed, targetSpd, Math.min(1, dt * 3.6));

      _m4.lookAt(_v5.set(0, 0, 0), _v6.copy(_v2).negate(), _upAxis);
      _q1.setFromRotationMatrix(_m4);
      _q2.setFromAxisAngle(_fwdAxis, f.bank);
      _q1.multiply(_q2);
      const effTurn = f.turnRate * (f.aiState === 'evade' ? 1.25 : 1.0) * (1 + avoidUrgency * 1.1);
      f.quat.slerp(_q1, 1 - Math.exp(-effTurn * dt));

      // Advance position + hard physical hull push-out safety net (zero capital-ship mesh clipping)
      _v3.set(0, 0, 1).applyQuaternion(f.quat);
      f.vel.copy(_v3).multiplyScalar(f.speed);
      f.pos.addScaledVector(f.vel, dt);
      const hullHitR = Math.max(6.5, f.radius * 0.85);
      if (this.sampleColliderPush(f.pos.x, f.pos.y, f.pos.z, hullHitR, _avoidPush)) {
        f.pos.add(_avoidPush);
        const pushLen = _avoidPush.length();
        if (pushLen > 1e-4) {
          _avoidPush.divideScalar(pushLen);
          const into = _v3.dot(_avoidPush);
          if (into < 0.08) {
            _v3.addScaledVector(_avoidPush, -into + 0.24).normalize();
            f.vel.copy(_v3).multiplyScalar(f.speed);
            _m4.lookAt(_v5.set(0, 0, 0), _v6.copy(_v3).negate(), _upAxis);
            _q1.setFromRotationMatrix(_m4);
            _q2.setFromAxisAngle(_fwdAxis, f.bank);
            _q1.multiply(_q2);
            f.quat.slerp(_q1, 0.6);
            if (f.aiState !== 'break_off') {
              this.enterFighterBreakOff(f, 1.8 + this.rnd() * 0.7, _avoidPush.y >= -0.2 ? 0.48 : -0.25);
            }
            f.maneuverDir.copy(_v3);
          }
        }
      }
      if (f.pos.y < minYNow) f.pos.y = minYNow;

      // Track signed horizontal heading turn (detects wide OR tight circling with mathematical certainty)
      const hCross = prevFwdX * _v3.z - prevFwdZ * _v3.x;
      const hDot = prevFwdX * _v3.x + prevFwdZ * _v3.z;
      const dYaw = Math.atan2(hCross, hDot);
      if (f.aiState === 'engage' || f.aiState === 'attack_run') {
        if (Math.abs(dYaw) < 0.08 * dt) {
          // Flying straight decays accumulator rapidly
          f.signedYawAccum *= Math.exp(-2.4 * dt);
        } else if (f.signedYawAccum !== 0 && Math.sign(dYaw) !== Math.sign(f.signedYawAccum)) {
          // Reversing bank direction decays previous circle buildup
          f.signedYawAccum = f.signedYawAccum * Math.exp(-3.5 * dt) + dYaw;
        } else {
          f.signedYawAccum += dYaw;
        }
      } else {
        f.signedYawAccum = 0;
      }

      f.group.position.copy(f.pos);
      f.group.quaternion.copy(f.quat);

      // Scale AI thruster plumes with live speed & boost state + sputter/smoke when heavily wounded!
      const aiHullFrac = f.hp / Math.max(1, f.maxHp);
      const aiThrust = clamp((f.speed - 62) / 68, 0.15, 1.25);
      const aiPlumeLen = (0.45 + aiThrust * 1.15) * (0.94 + Math.sin(this.elapsed * 44 + i) * 0.06);
      const aiPlumeRad = 0.85 + aiThrust * 0.24;
      const aiSputter = aiHullFrac < 0.48 && Math.sin(this.elapsed * 21 + i * 2.7) * Math.sin(this.elapsed * 8.3 + i) < 0.1;
      const isMobPlume = this.game.isMobileGraphics;
      for (let p = 0; p < f.built.plumes.length; p++) {
        if (p === 0 && aiSputter) {
          f.built.plumes[p].visible = false;
        } else {
          f.built.plumes[p].visible = true;
          f.built.plumes[p].scale.set(isMobPlume ? 1 : aiPlumeRad, isMobPlume ? 1 : aiPlumeRad, aiPlumeLen);
        }
      }
      // Wounded AI fighters near the player trail visible dark smoke & fire embers!
      if (aiHullFrac < 0.48 && playerAlive && f.pos.distanceToSquared(playerShip!.pos) < 460 * 460) {
        const smokeChance = (aiHullFrac < 0.25 ? 16 : 9) * dt;
        if (this.rnd() < smokeChance) {
          _v5.copy(f.pos).addScaledVector(_v3, -2.8);
          _v6.copy(f.vel).multiplyScalar(0.14);
          this.game.fx.smoke(_v5, _v6, 1, {
            color: aiHullFrac < 0.25 ? 0x16181c : 0x262b33,
            life: 0.9,
            startSize: 1.0,
            endSize: 4.2,
            opacity: aiHullFrac < 0.25 ? 0.72 : 0.48,
            spread: 2.8,
          });
          if (aiHullFrac < 0.30) {
            this.game.fx.burst(_v5, 0xff7e24, 2, 7, { life: 0.28, gravity: 0, drag: 3 });
          }
        }
      }

      // Update soft translucent 3D ion wake ribbon (skipped in Mobile mode & beyond 1150m for zero wasted CPU ribbon uploads)
      if (!this.game.isMobileGraphics) {
        if (f.pos.distanceToSquared(this.game.camera.position) < 1150 * 1150) {
          if (!f.streak.mesh.visible) {
            f.streak.setVisible(true);
            f.streak.reset(f.pos.x - _v3.x * 3.1, f.pos.y - _v3.y * 3.1, f.pos.z - _v3.z * 3.1);
          }
          f.streak.update(
            dt,
            f.pos.x - _v3.x * 3.1,
            f.pos.y - _v3.y * 3.1,
            f.pos.z - _v3.z * 3.1,
            this.game.camera.position,
          );
        } else if (f.streak.mesh.visible) {
          f.streak.setVisible(false);
        }
      }

      // Trigger Imperial TIE howl or Separatist Vulture Droid flyby scream when whipping near the player!
      if (
        playerAlive &&
        f.flybyCD <= 0 &&
        f.speed > 55 &&
        f.pos.distanceToSquared(playerShip!.pos) < 40 * 40
      ) {
        const vStr = f.variant as string;
        if (vStr === 'vulture' || vStr === 'tridroid' || vStr === 'hyena' || vStr === 'nantex') {
          f.flybyCD = 5.5;
          this.extAudio.vultureFlyby?.();
        } else if (vStr === 'tie_interceptor' || vStr === 'tie_bomber' || vStr === 'tie_defender' || vStr === 'tie_avenger') {
          f.flybyCD = 6.0;
          this.extAudio.tieFlyby?.();
        }
      }

      // Fire crisp Star Wars laser bursts when lined up on an active combat target
      f.fireCD -= dt;
      if (hasCombatTarget && f.fireCD <= 0 && distToTarget < 560 && distToTarget > 30) {
        const aimDot = _v3.dot(_v5.copy(_v1).sub(f.pos).divideScalar(distToTarget));
        const minAim = chasePlayer ? 0.92 : f.aiState === 'attack_run' ? 0.88 : 0.85;
        if (aimDot > minAim) {
          if (f.burstLeft <= 0) {
            f.burstLeft = f.role === 'bomber' ? 4 : 3;
          }
          f.burstLeft--;
          f.fireCD = f.burstLeft > 0
            ? 0.12
            : (chasePlayer ? 0.78 + this.rnd() * 0.45 : 0.52 + this.rnd() * 0.46);

          const isJediInterceptor =
            f.variant === 'delta7' || f.variant === 'eta2_anakin' || f.variant === 'eta2_obiwan' || f.variant === 'eta2_ahsoka' || f.variant === 'eta2_mace';
          const bCol = f.variant === 'eta2_mace'
            ? 0xb44fff
            : isJediInterceptor
              ? 0x44ff72
            : this.era === 'clone_wars'
              ? f.faction === 'alliance'
                ? 0x44ccff
                : 0xff3830
              : f.faction === 'alliance'
                ? 0xff4438
                : 0x42ff64;
          const bSpd = 560;
          _v5.copy(_v1).sub(f.pos).normalize();
          // Keep generous dodgeable scatter vs player; tighter gimballed accuracy in AI-vs-AI dogfights
          const spread = chasePlayer ? 0.046 : this.aiKillOverdue > 1.2 ? 0.006 : 0.015;
          _v5.x += (this.rnd() - 0.5) * spread;
          _v5.y += (this.rnd() - 0.5) * spread;
          _v5.z += (this.rnd() - 0.5) * spread;
          _v5.normalize().multiplyScalar(bSpd);

          _v6.copy(f.pos).addScaledVector(_v3, 4.5);
          this.spawnVisualBolt(_v6, _v5, f.faction, false, f.role === 'bomber' ? 15 : 10, bCol, 1.45, 13.0, 1.85);

          if (playerAlive && f.pos.distanceToSquared(playerShip!.pos) < 165 * 165) {
            if ((f.variant as string) === 'yt1300') this.extAudio.yt1300Laser?.(f.pos);
            else if (f.faction === 'empire') this.extAudio.tieLaser?.(f.pos);
            else this.extAudio.xwingLaser?.(f.pos);
          }
        }
      }

      // AI ARC-170 automatic rear-facing tail gunner turret (defends six against pursuing enemy ships)
      if ((f.variant as string) === 'arc170') {
        f.tailFireCD = (f.tailFireCD ?? 0.6 + this.rnd() * 0.6) - dt;
        if (f.tailFireCD <= 0) {
          let bestTailPos: THREE.Vector3 | null = null;
          let bestTailVel: THREE.Vector3 | null = null;
          let bestTailFollow = 0;
          let bestTailScore = -Infinity;
          let tailIsPlayer = false;

          if (playerAlive && f.faction !== this.playerFaction) {
            _v5.copy(playerShip!.pos).sub(f.pos);
            const pd = _v5.length();
            if (pd > 22 && pd < 500) {
              _v5.divideScalar(pd);
              const aftDot = -_v3.dot(_v5);
              if (aftDot > 0.25) {
                const pFwd = playerShip!.forward;
                const aimAtArc = -pFwd.dot(_v5);
                const coHead = pFwd.dot(_v3);
                const flw =
                  smoothstep(0.55, 0.88, aftDot) *
                  smoothstep(0.84, 0.97, aimAtArc) *
                  (0.25 + 0.75 * smoothstep(0.35, 0.82, coHead));
                bestTailScore = flw * 2.4 + aftDot * 0.7 + (1 - pd / 500) * 0.6;
                bestTailFollow = flw;
                bestTailPos = playerShip!.pos;
                _v6.copy(pFwd).multiplyScalar(playerShip!.speed);
                bestTailVel = _v6;
                tailIsPlayer = true;
              }
            }
          }

          for (let k = 0; k < this.fighters.length; k++) {
            const ef = this.fighters[k];
            if (k === i || !ef.slotActive || !ef.alive || ef.faction === f.faction) continue;
            _v5.copy(ef.pos).sub(f.pos);
            const ed = _v5.length();
            if (ed < 22 || ed > 500) continue;
            _v5.divideScalar(ed);
            const aftDot = -_v3.dot(_v5);
            if (aftDot < 0.25) continue;
            const eSpd = Math.max(1, ef.vel.length());
            const aimAtArc = -ef.vel.dot(_v5) / eSpd;
            const coHead = ef.vel.dot(_v3) / eSpd;
            const flw =
              smoothstep(0.55, 0.88, aftDot) *
              smoothstep(0.84, 0.97, aimAtArc) *
              (0.25 + 0.75 * smoothstep(0.35, 0.82, coHead));
            const sc = flw * 2.4 + aftDot * 0.7 + (1 - ed / 500) * 0.6;
            if (sc > bestTailScore) {
              bestTailScore = sc;
              bestTailFollow = flw;
              bestTailPos = ef.pos;
              bestTailVel = ef.vel;
              tailIsPlayer = false;
            }
          }

          if (bestTailPos && bestTailVel) {
            f.tailFireCD = lerp(1.15, 0.58, bestTailFollow) * (0.85 + this.rnd() * 0.3);
            const bSpd = 560;
            const d = f.pos.distanceTo(bestTailPos);
            const leadScale = lerp(0.45, 1.0, bestTailFollow);
            _v5.copy(bestTailPos).addScaledVector(bestTailVel, (d / bSpd) * leadScale).sub(f.pos).normalize();
            const spread = tailIsPlayer
              ? lerp(0.15, 0.055, bestTailFollow)
              : lerp(0.14, 0.022, bestTailFollow);
            _v5.x += (this.rnd() - 0.5) * spread;
            _v5.y += (this.rnd() - 0.5) * spread;
            _v5.z += (this.rnd() - 0.5) * spread;
            _v5.normalize().multiplyScalar(bSpd);
            _v6.copy(f.pos).addScaledVector(_v3, -5.2);
            this.spawnVisualBolt(_v6, _v5, f.faction, false, 7, 0x48ff68, 1.35, 11.5, 1.6);
            if (playerAlive && f.pos.distanceToSquared(playerShip!.pos) < 155 * 155) {
              this.extAudio.xwingLaser?.(f.pos);
            }
          } else {
            f.tailFireCD = 0.35;
          }
        }
      }
    }
  }

  // ==========================================================================
  // Pooled Visual AI / Capital Laser Bolts
  // ==========================================================================

  private buildVisualBoltPool(): void {
    const cap = 260;
    const outerInst = new THREE.InstancedMesh(this.boltGeo, this.boltOuterMat, cap);
    const coreInst = new THREE.InstancedMesh(this.boltCoreGeo, this.boltCoreMat, cap);
    outerInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    coreInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    outerInst.frustumCulled = false;
    coreInst.frustumCulled = false;
    outerInst.count = 0;
    coreInst.count = 0;
    // Initialize instanceColor buffer on outerInst
    _cA.setHex(0xff4438);
    for (let i = 0; i < cap; i++) {
      outerInst.setColorAt(i, _cA);
      this.visualBolts.push({
        pos: new THREE.Vector3(),
        prev: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        width: 1.8,
        length: 12,
        faction: 'alliance',
        fromCapital: false,
        damage: 9,
        life: 0,
        active: false,
        color: 0xff4438,
      });
    }
    if (outerInst.instanceColor) {
      outerInst.instanceColor.setUsage(THREE.DynamicDrawUsage);
      outerInst.instanceColor.needsUpdate = true;
    }
    this.boltOuterInst = outerInst;
    this.boltCoreInst = coreInst;
    this.boltGroup.add(outerInst, coreInst);
  }

  private spawnVisualBolt(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    faction: AssaultFaction,
    fromCapital: boolean,
    damage: number,
    color: number,
    life: number,
    length: number,
    width: number,
  ): void {
    let slot: AssaultVisualBolt | null = null;
    for (let i = 0; i < this.visualBolts.length; i++) {
      if (!this.visualBolts[i].active) {
        slot = this.visualBolts[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.pos.copy(pos);
    slot.prev.copy(pos);
    slot.vel.copy(vel);
    slot.width = width;
    slot.length = length;
    slot.faction = faction;
    slot.fromCapital = fromCapital;
    slot.damage = damage;
    slot.life = life;
    slot.color = color;

    const spd = vel.length();
    if (spd > 1e-3) {
      slot.quat.setFromUnitVectors(_fwdAxis, _v6.copy(vel).divideScalar(spd));
    } else {
      slot.quat.identity();
    }
  }

  private resetVisualBolts(): void {
    for (let i = 0; i < this.visualBolts.length; i++) {
      this.visualBolts[i].active = false;
    }
    if (this.boltOuterInst) this.boltOuterInst.count = 0;
    if (this.boltCoreInst) this.boltCoreInst.count = 0;
  }

  private updateVisualBolts(dt: number): void {
    const playerShip = this.game.activeShip;
    const playerTargetable = !!(playerShip && playerShip.state === 'flying' && !this.winner);
    const outerInst = this.boltOuterInst;
    const coreInst = this.boltCoreInst;
    const isMob = this.game.isMobileGraphics;
    const hdrMul = this.game.isQualityGraphics ? 2.15 : 1.0;
    if (this.boltCoreMat) {
      this.boltCoreMat.color.setScalar(this.game.isQualityGraphics ? 2.4 : 1.0);
    }

    let activeCount = 0;
    for (let i = 0; i < this.visualBolts.length; i++) {
      const b = this.visualBolts[i];
      if (!b.active) continue;

      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;

      if (b.life <= 0) {
        if (b.fromCapital) {
          this.game.fx.flash(b.pos, b.color, 6.2, 0.18);
          this.game.fx.burst(b.pos, b.color, isMob ? 4 : 8, 14, { life: 0.32, gravity: 0, drag: 1.8 });
        }
        b.active = false;
        continue;
      }

      if (!b.fromCapital) {
        // Check hit on player ship (P1)
        if (playerTargetable && b.faction !== this.playerFaction) {
          if (distPointSeg3(playerShip!.pos, b.prev, b.pos).d <= 4.4) {
            playerShip!.damage(7);
            this.game.fx.burst(b.pos, b.color, isMob ? 5 : 10, 10, { life: 0.25, gravity: 0 });
            b.active = false;
            continue;
          }
        }
        // Check hit on Player 2 ship in 2P Splitscreen
        if (
          this.splitscreenMode !== 'off' &&
          this.p2Ship &&
          this.p2Ship.state === 'flying' &&
          !this.winner &&
          b.faction !== this.p2Faction
        ) {
          if (distPointSeg3(this.p2Ship.pos, b.prev, b.pos).d <= 4.4) {
            this.p2Ship.damage(7);
            this.game.fx.burst(b.pos, b.color, isMob ? 5 : 10, 10, { life: 0.25, gravity: 0 });
            b.active = false;
            continue;
          }
        }

        // Check hit on opposing AI fighters
        const aiHitR = this.aiKillCooldown <= 0 ? 8.8 : 7.4;
        let hit = false;
        for (let k = 0; k < this.fighters.length; k++) {
          const f = this.fighters[k];
          if (!f.alive || f.faction === b.faction) continue;
          if (distPointSeg3(f.pos, b.prev, b.pos).d <= aiHitR) {
            this.damageFighterFromAI(f, b.damage);
            this.game.fx.burst(b.pos, b.color, isMob ? 3 : 6, 8, { life: 0.22, gravity: 0 });
            hit = true;
            break;
          }
        }
        if (hit) {
          b.active = false;
          continue;
        }

        // Splash against capital ship hulls & map structures
        if (this.sampleColliderPush(b.pos.x, b.pos.y, b.pos.z, 0.8, _push)) {
          this.game.fx.burst(b.pos, b.color, isMob ? 3 : 6, 8, { life: 0.22, gravity: 0 });
          b.active = false;
          continue;
        }

        // Splash on Kamino waves / Scarif lagoon / Hoth snow / Death Star hull
        if (this.mapId === 'kamino') {
          const wh = kaminoWaveHeight(b.pos.x, b.pos.z, this.elapsed);
          if (b.pos.y <= wh) {
            this.game.fx.burst(b.pos, 0xcdf0ff, isMob ? 4 : 8, 10, { life: 0.36, gravity: 12, up: 7 });
            b.active = false;
            continue;
          }
        } else if (this.mapId === 'scarif' && b.pos.y <= Math.max(0, scarifHeightAt(b.pos.x, b.pos.z))) {
          this.game.fx.burst(b.pos, 0x9ef8f0, isMob ? 4 : 8, 9, { life: 0.34, gravity: 11, up: 6 });
          b.active = false;
          continue;
        } else if (this.mapId === 'hoth' && b.pos.y <= hothHeightAt(b.pos.x, b.pos.z)) {
          this.game.fx.burst(b.pos, 0xeef8ff, isMob ? 4 : 7, 8, { life: 0.34, gravity: 10, up: 5 });
          b.active = false;
          continue;
        } else if (this.mapId === 'death_star' && b.pos.y <= deathStarFloorAt(b.pos.x, b.pos.z)) {
          this.game.fx.burst(b.pos, 0xffb860, isMob ? 4 : 7, 8, { life: 0.3, gravity: 0 });
          b.active = false;
          continue;
        }
      }

      if (outerInst) {
        _v6.set(b.width, b.width, b.length);
        _m4.compose(b.pos, b.quat, _v6);
        outerInst.setMatrixAt(activeCount, _m4);
        _cA.setHex(b.color).multiplyScalar(hdrMul);
        outerInst.setColorAt(activeCount, _cA);
        if (coreInst && !isMob) {
          coreInst.setMatrixAt(activeCount, _m4);
        }
        activeCount++;
      }
    }

    if (outerInst) {
      outerInst.count = activeCount;
      if (activeCount > 0) {
        outerInst.instanceMatrix.needsUpdate = true;
        if (outerInst.instanceColor) outerInst.instanceColor.needsUpdate = true;
      }
    }
    if (coreInst) {
      coreInst.count = isMob ? 0 : activeCount;
      if (!isMob && activeCount > 0) {
        coreInst.instanceMatrix.needsUpdate = true;
      }
    }
  }

  private updateObjectivesFX(dt: number): void {
    const objs = this.mapObjectives[this.mapId] ?? [];
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (o.era && o.era !== this.era) continue;
      if (o.hitByPlayerT && o.hitByPlayerT > 0) {
        o.hitByPlayerT = Math.max(0, o.hitByPlayerT - dt);
      }
      if (!o.alive) {
        // Rising embers & dark smoke from destroyed objectives
        o.smokeAcc += dt;
        if (o.smokeAcc >= 0.22) {
          o.smokeAcc = 0;
          this.game.fx.burst(o.pos, 0xff7a28, 3, 7, { life: 0.7, gravity: -3, drag: 1.2 });
          this.game.fx.burst(o.pos, 0x363a42, 4, 5, { life: 1.2, gravity: -5, drag: 0.9 });
        }
      }
    }
  }
}
