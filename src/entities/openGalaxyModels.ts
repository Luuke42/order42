import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetUrl, withGlbCacheBust } from '../core/assetUrl';
import { applyPbrSurface } from '../world/pbrMaterials';
import {
  attachAztecDetailShader,
  attachStarshipMetalShader,
  disposeObjectTree,
  downscaleMobileTexture,
  isFotgUltraLowMode,
  runSerializedMobile,
  stripSecondaryPbrMapsOnMobile,
  type ShipMetalProfile,
} from './fotgModels';
import type { BuiltShipMesh, FoilPivot } from './shipMeshes';

export type OgModelKey =
  // A1: Death Star Modular Trench & Dish Kit
  | 'ds_tile01'
  | 'ds_tile02'
  | 'ds_tile03'
  | 'ds_tile04'
  | 'ds_tile05'
  | 'ds_tile06'
  | 'ds_trench01'
  | 'ds_trench02'
  | 'ds_trench03'
  | 'ds_trench04'
  | 'ds_trench05'
  | 'ds_subtrench01'
  | 'ds_subtrench02'
  | 'ds_subtrench03'
  | 'ds_hangar'
  | 'ds_tower'
  | 'ds_globe'
  // A2: Executor / ISD Turrets & Sectional ISD Wreckage
  | 'turret_8'
  | 'turret_2'
  | 'turret_4'
  | 'turret_2big'
  | 'imp_gun_turret'
  | 'isd_debris_bow'
  | 'isd_debris_bridge'
  | 'isd_debris_mid'
  | 'isd_debris_stern'
  // A3: Asteroids & Space Debris
  | 'asteroid_small'
  | 'asteroid_medium'
  | 'asteroid_large'
  | 'asteroid_mega'
  | 'asteroid_cove'
  | 'debris05'
  | 'debris06'
  | 'debris07'
  | 'debris08'
  | 'tdebris01'
  | 'tdebris02'
  | 'tdebris03'
  // B1: Clone Wars Capitals
  | 'providence'
  | 'recusant'
  | 'acclamator'
  | 'pelta_republic'
  | 'cis_missile_frigate'
  | 'bblucrehulk'
  // B2: GCW Capitals & Stations
  | 'victory1'
  | 'victory2'
  | 'immobilizer418'
  | 'raider_corvette'
  | 'quasar_fire'
  | 'lancer'
  | 'pelta_phoenix'
  | 'golan1'
  | 'golan2'
  | 'golan3'
  | 'imp_shield_gen'
  | 'arc_hammer'
  // B3: Bonus Era Packs (Old Republic, Sequel, Yuuzhan Vong)
  | 'starforge'
  | 'sith_destroyer'
  | 'sith_battlecruiser'
  | 'centurion'
  | 'hammerhead'
  | 'aurek'
  | 'sith_fighter'
  | 'sith_interceptor'
  | 'sith_bomber'
  | 'ebon_hawk'
  | 'sith_fury'
  | 'finalizer'
  | 'supremacy'
  | 'starkiller_base'
  | 'fo_tie'
  | 'fo_tie_sf'
  | 'fo_tie_interceptor'
  | 'fo_tie_bomber'
  | 'vong_dreadnought'
  | 'vong_worldship'
  | 'vong_miid_roik'
  | 'vong_matalok'
  | 'vong_heavy_frigate'
  | 'vong_coralskipper'
  | 'vong_gunship'
  | 'vong_station'
  // C1-C4: Playable Ships
  | 'btlb_ywing'
  | 't6_shuttle'
  | 'gauntlet'
  | 'umbaran_fighter'
  | 'naboo_cruiser'
  | 'nu_shuttle'
  | 'moldycrow'
  | 'yt2400'
  | 'xj_wing'
  | 'clawcraft'
  | 'tie_interceptor_181'
  | 'tie_interceptor_royal'
  | 'tie_hunter'
  | 'tie_reaper'
  | 'assault_gunboat'
  | 'missile_boat'
  | 'vt49'
  | 'skipray'
  | 'punishing_one'
  | 'mist_hunter'
  // D1: 6x Star Wars Droids
  | 'droid_fx7'
  | 'droid_21b'
  | 'droid_ito'
  | 'droid_mk4'
  | 'droid_probe_og'
  | 'droid_r4'
  // D2: Space Mission Props & 3D Ordnance + E1 Planet Rings
  | 'escape_pod'
  | 'spacebeacon'
  | 'container_a'
  | 'container_i'
  | 'atat_barge'
  | 'ord_torpedo'
  | 'ord_rocket'
  | 'ord_heavy_torp'
  | 'ord_laser_mine'
  | 'planet_rings';

export const OG_MODEL_FILES: Record<OgModelKey, string> = {
  ds_tile01: 'ds_tile01.glb',
  ds_tile02: 'ds_tile02.glb',
  ds_tile03: 'ds_tile03.glb',
  ds_tile04: 'ds_tile04.glb',
  ds_tile05: 'ds_tile05.glb',
  ds_tile06: 'ds_tile06.glb',
  ds_trench01: 'ds_trench01.glb',
  ds_trench02: 'ds_trench02.glb',
  ds_trench03: 'ds_trench03.glb',
  ds_trench04: 'ds_trench04.glb',
  ds_trench05: 'ds_trench05.glb',
  ds_subtrench01: 'ds_subtrench01.glb',
  ds_subtrench02: 'ds_subtrench02.glb',
  ds_subtrench03: 'ds_subtrench03.glb',
  ds_hangar: 'ds_hangar.glb',
  ds_tower: 'ds_tower.glb',
  ds_globe: 'ds_globe.glb',
  turret_8: 'turret_8.glb',
  turret_2: 'turret_2.glb',
  turret_4: 'turret_4.glb',
  turret_2big: 'turret_2big.glb',
  imp_gun_turret: 'imp_gun_turret.glb',
  isd_debris_bow: 'isd_debris_bow.glb',
  isd_debris_bridge: 'isd_debris_bridge.glb',
  isd_debris_mid: 'isd_debris_mid.glb',
  isd_debris_stern: 'isd_debris_stern.glb',
  asteroid_small: 'asteroid_small.glb',
  asteroid_medium: 'asteroid_medium.glb',
  asteroid_large: 'asteroid_large.glb',
  asteroid_mega: 'asteroid_mega.glb',
  asteroid_cove: 'asteroid_cove.glb',
  debris05: 'debris05.glb',
  debris06: 'debris06.glb',
  debris07: 'debris07.glb',
  debris08: 'debris08.glb',
  tdebris01: 'tdebris01.glb',
  tdebris02: 'tdebris02.glb',
  tdebris03: 'tdebris03.glb',
  providence: 'providence.glb',
  recusant: 'recusant.glb',
  acclamator: 'acclamator.glb',
  pelta_republic: 'pelta_republic.glb',
  cis_missile_frigate: 'cis_missile_frigate.glb',
  bblucrehulk: 'bblucrehulk.glb',
  victory1: 'victory1.glb',
  victory2: 'victory2.glb',
  immobilizer418: 'immobilizer418.glb',
  raider_corvette: 'raider_corvette.glb',
  quasar_fire: 'quasar_fire.glb',
  lancer: 'lancer.glb',
  pelta_phoenix: 'pelta_phoenix.glb',
  golan1: 'golan1.glb',
  golan2: 'golan2.glb',
  golan3: 'golan3.glb',
  imp_shield_gen: 'imp_shield_gen.glb',
  arc_hammer: 'arc_hammer.glb',
  starforge: 'starforge.glb',
  sith_destroyer: 'sith_destroyer.glb',
  sith_battlecruiser: 'sith_battlecruiser.glb',
  centurion: 'centurion.glb',
  hammerhead: 'hammerhead.glb',
  aurek: 'aurek.glb',
  sith_fighter: 'sith_fighter.glb',
  sith_interceptor: 'sith_interceptor.glb',
  sith_bomber: 'sith_bomber.glb',
  ebon_hawk: 'ebon_hawk.glb',
  sith_fury: 'sith_fury.glb',
  finalizer: 'finalizer.glb',
  supremacy: 'supremacy.glb',
  starkiller_base: 'starkiller_base.glb',
  fo_tie: 'fo_tie.glb',
  fo_tie_sf: 'fo_tie_sf.glb',
  fo_tie_interceptor: 'fo_tie_interceptor.glb',
  fo_tie_bomber: 'fo_tie_bomber.glb',
  vong_dreadnought: 'vong_dreadnought.glb',
  vong_worldship: 'vong_worldship.glb',
  vong_miid_roik: 'vong_miid_roik.glb',
  vong_matalok: 'vong_matalok.glb',
  vong_heavy_frigate: 'vong_heavy_frigate.glb',
  vong_coralskipper: 'vong_coralskipper.glb',
  vong_gunship: 'vong_gunship.glb',
  vong_station: 'vong_station.glb',
  btlb_ywing: 'btlb_ywing.glb',
  t6_shuttle: 't6_shuttle.glb',
  gauntlet: 'gauntlet.glb',
  umbaran_fighter: 'umbaran_fighter.glb',
  naboo_cruiser: 'naboo_cruiser.glb',
  nu_shuttle: 'nu_shuttle.glb',
  moldycrow: 'moldycrow.glb',
  yt2400: 'yt2400.glb',
  xj_wing: 'xj_wing.glb',
  clawcraft: 'clawcraft.glb',
  tie_interceptor_181: 'tie_interceptor_181.glb',
  tie_interceptor_royal: 'tie_interceptor_royal.glb',
  tie_hunter: 'tie_hunter.glb',
  tie_reaper: 'tie_reaper.glb',
  assault_gunboat: 'assault_gunboat.glb',
  missile_boat: 'missile_boat.glb',
  vt49: 'vt49.glb',
  skipray: 'skipray.glb',
  punishing_one: 'punishing_one.glb',
  mist_hunter: 'mist_hunter.glb',
  droid_fx7: 'droid_fx7.glb',
  droid_21b: 'droid_21b.glb',
  droid_ito: 'droid_ito.glb',
  droid_mk4: 'droid_mk4.glb',
  droid_probe_og: 'droid_probe_og.glb',
  droid_r4: 'droid_r4.glb',
  escape_pod: 'escape_pod.glb',
  spacebeacon: 'spacebeacon.glb',
  container_a: 'container_a.glb',
  container_i: 'container_i.glb',
  atat_barge: 'atat_barge.glb',
  ord_torpedo: 'ord_torpedo.glb',
  ord_rocket: 'ord_rocket.glb',
  ord_heavy_torp: 'ord_heavy_torp.glb',
  ord_laser_mine: 'ord_laser_mine.glb',
  planet_rings: 'planet_rings.glb',
};

export type OgPlayableShipVariant =
  | 'btlb_ywing'
  | 't6_shuttle'
  | 'gauntlet'
  | 'umbaran_fighter'
  | 'naboo_cruiser'
  | 'nu_shuttle'
  | 'moldycrow'
  | 'yt2400'
  | 'xj_wing'
  | 'clawcraft'
  | 'tie_interceptor_181'
  | 'tie_interceptor_royal'
  | 'tie_hunter'
  | 'tie_reaper'
  | 'assault_gunboat'
  | 'missile_boat'
  | 'vt49'
  | 'skipray'
  | 'punishing_one'
  | 'mist_hunter'
  | 'aurek'
  | 'sith_fighter'
  | 'sith_interceptor'
  | 'sith_bomber'
  | 'ebon_hawk'
  | 'sith_fury'
  | 'fo_tie'
  | 'fo_tie_sf'
  | 'fo_tie_interceptor'
  | 'fo_tie_bomber'
  | 'vong_coralskipper'
  | 'vong_gunship';

export const OG_VARIANT_TO_KEY: Record<OgPlayableShipVariant, OgModelKey> = {
  btlb_ywing: 'btlb_ywing',
  t6_shuttle: 't6_shuttle',
  gauntlet: 'gauntlet',
  umbaran_fighter: 'umbaran_fighter',
  naboo_cruiser: 'naboo_cruiser',
  nu_shuttle: 'nu_shuttle',
  moldycrow: 'moldycrow',
  yt2400: 'yt2400',
  xj_wing: 'xj_wing',
  clawcraft: 'clawcraft',
  tie_interceptor_181: 'tie_interceptor_181',
  tie_interceptor_royal: 'tie_interceptor_royal',
  tie_hunter: 'tie_hunter',
  tie_reaper: 'tie_reaper',
  assault_gunboat: 'assault_gunboat',
  missile_boat: 'missile_boat',
  vt49: 'vt49',
  skipray: 'skipray',
  punishing_one: 'punishing_one',
  mist_hunter: 'mist_hunter',
  aurek: 'aurek',
  sith_fighter: 'sith_fighter',
  sith_interceptor: 'sith_interceptor',
  sith_bomber: 'sith_bomber',
  ebon_hawk: 'ebon_hawk',
  sith_fury: 'sith_fury',
  fo_tie: 'fo_tie',
  fo_tie_sf: 'fo_tie_sf',
  fo_tie_interceptor: 'fo_tie_interceptor',
  fo_tie_bomber: 'fo_tie_bomber',
  vong_coralskipper: 'vong_coralskipper',
  vong_gunship: 'vong_gunship',
};

export const OG_SHIP_GLB_SCALE: Record<OgPlayableShipVariant, number> = {
  btlb_ywing: 0.92,
  t6_shuttle: 0.95,
  gauntlet: 0.96,
  umbaran_fighter: 0.95,
  naboo_cruiser: 0.96,
  nu_shuttle: 0.94,
  moldycrow: 0.95,
  yt2400: 0.94,
  xj_wing: 1.0,
  clawcraft: 0.96,
  tie_interceptor_181: 0.98,
  tie_interceptor_royal: 0.98,
  tie_hunter: 0.98,
  tie_reaper: 0.95,
  assault_gunboat: 0.94,
  missile_boat: 0.94,
  vt49: 0.95,
  skipray: 0.92,
  punishing_one: 0.92,
  mist_hunter: 0.92,
  aurek: 0.98,
  sith_fighter: 1.02,
  sith_interceptor: 1.0,
  sith_bomber: 0.96,
  ebon_hawk: 0.95,
  sith_fury: 0.95,
  fo_tie: 1.0,
  fo_tie_sf: 1.0,
  fo_tie_interceptor: 0.98,
  fo_tie_bomber: 0.96,
  vong_coralskipper: 0.98,
  vong_gunship: 0.94,
};

export const OG_SHIP_HIT_RADIUS: Record<OgPlayableShipVariant, number> = {
  btlb_ywing: 7.4,
  t6_shuttle: 9.8,
  gauntlet: 10.2,
  umbaran_fighter: 6.0,
  naboo_cruiser: 10.5,
  nu_shuttle: 9.2,
  moldycrow: 9.5,
  yt2400: 9.8,
  xj_wing: 6.6,
  clawcraft: 5.4,
  tie_interceptor_181: 5.6,
  tie_interceptor_royal: 5.6,
  tie_hunter: 5.8,
  tie_reaper: 9.4,
  assault_gunboat: 7.2,
  missile_boat: 7.2,
  vt49: 10.8,
  skipray: 9.0,
  punishing_one: 8.6,
  mist_hunter: 8.6,
  aurek: 5.8,
  sith_fighter: 5.2,
  sith_interceptor: 5.6,
  sith_bomber: 6.4,
  ebon_hawk: 9.6,
  sith_fury: 10.2,
  fo_tie: 5.4,
  fo_tie_sf: 5.6,
  fo_tie_interceptor: 5.8,
  fo_tie_bomber: 6.2,
  vong_coralskipper: 5.8,
  vong_gunship: 8.2,
};

export function isOgShipVariant(v: string): v is OgPlayableShipVariant {
  return Object.prototype.hasOwnProperty.call(OG_VARIANT_TO_KEY, v);
}

const ogCache: Partial<Record<OgModelKey, THREE.Group>> = {};
const ogPending: Partial<Record<OgModelKey, Promise<THREE.Group | null>>> = {};
const ogBoundsCache: Partial<Record<OgModelKey, { min: THREE.Vector3; max: THREE.Vector3; size: THREE.Vector3 }>> = {};

interface OgHardpointSpec {
  engines: readonly (readonly [number, number, number])[];
  muzzles: readonly (readonly [number, number, number])[];
  contrails?: readonly (readonly [number, number, number])[];
  engR: number;
  engLen: number;
}

const OG_SHIP_HARDPOINTS: Record<OgPlayableShipVariant, OgHardpointSpec> = {
  btlb_ywing: { engines: [[-2.600, -0.220, -7.980], [2.600, -0.220, -7.980]], muzzles: [[-0.340, -0.220, 8.980], [0.340, -0.220, 8.980]], engR: 0.440, engLen: 3.100 },
  t6_shuttle: { engines: [[-4.442, 0.199, -9.805], [4.442, 0.199, -9.805]], muzzles: [[-10.560, 0.869, 4.826], [10.560, 0.869, 4.826]], engR: 0.340, engLen: 2.800 },
  gauntlet: { engines: [[-4.988, -0.020, -12.139], [4.984, -0.021, -12.138]], muzzles: [[-5.018, -0.021, 5.559], [5.018, -0.116, 5.559]], engR: 0.420, engLen: 3.200 },
  naboo_cruiser: { engines: [[-4.115, 0.520, -13.972], [4.115, 0.519, -13.973]], muzzles: [[-3.787, 0.508, 6.300], [3.787, 0.508, 6.300]], engR: 0.360, engLen: 3.000 },
  nu_shuttle: { engines: [[-2.209, 1.329, -5.249], [2.211, 1.329, -5.249]], muzzles: [[-3.769, -1.733, 2.627], [3.769, -1.733, 2.627]], engR: 0.300, engLen: 2.600 },
  umbaran_fighter: { engines: [[-2.163, 3.159, -3.738], [2.177, 3.138, -3.736]], muzzles: [[-2.348, -2.380, 1.865], [2.348, -2.380, 1.865]], engR: 0.240, engLen: 2.400 },
  fo_tie_interceptor: { engines: [[-3.287, -0.010, -4.516], [3.287, -0.020, -4.517]], muzzles: [[-4.226, 3.015, 2.110], [4.226, 3.015, 2.110]], engR: 0.220, engLen: 2.200 },
  aurek: { engines: [[-2.701, -0.158, -5.376], [2.701, -0.158, -5.376]], muzzles: [[-1.011, -0.005, 2.475], [1.011, -0.288, 2.475]], engR: 0.260, engLen: 2.500 },
  sith_fighter: { engines: [[-1.710, 0.236, -3.909], [1.710, 0.236, -3.909]], muzzles: [[-2.798, -0.851, 1.800], [2.798, -0.851, 1.800]], engR: 0.220, engLen: 2.200 },
  sith_interceptor: { engines: [[-0.829, 1.111, -3.563], [0.829, 1.110, -3.563]], muzzles: [[-3.960, -1.951, 1.735], [3.960, -1.951, 1.735]], engR: 0.210, engLen: 2.200 },
  sith_bomber: { engines: [[-4.060, 0.000, -4.651], [4.060, 0.000, -4.651]], muzzles: [[-4.840, -2.634, 2.184], [4.840, -2.634, 2.184]], engR: 0.260, engLen: 2.400 },
  ebon_hawk: { engines: [[-2.948, -0.199, -10.936], [2.963, -0.184, -10.929]], muzzles: [[-10.028, -1.136, 5.400], [10.028, -1.136, 5.400]], engR: 0.440, engLen: 3.400 },
  sith_fury: { engines: [[-4.571, -0.383, -10.869], [-4.571, 0.404, -10.869], [4.571, -0.383, -10.869], [4.571, 0.404, -10.869]], muzzles: [[-4.859, 0.844, 6.791], [4.859, 0.844, 6.791]], engR: 0.340, engLen: 3.000 },
  xj_wing: { engines: [[1.247, 1.240, -6.140], [-1.247, 1.240, -6.140], [1.250, -1.240, -6.140], [-1.250, -1.240, -6.140]], muzzles: [[5.080, 1.731, 2.374], [-5.080, 1.731, 2.375], [5.083, -1.731, 2.375], [-5.083, -1.731, 2.374]], contrails: [[5.080, 1.731, -4.250], [-5.080, 1.731, -4.250]], engR: 0.340, engLen: 2.700 },
  moldycrow: { engines: [[-3.420, -0.337, -10.843], [3.409, -0.338, -10.843]], muzzles: [[-1.726, -1.498, 5.400], [1.726, -1.498, 5.400]], engR: 0.380, engLen: 3.000 },
  yt2400: { engines: [[-0.331, -0.814, -7.733], [-0.370, 0.802, -7.785], [0.331, -0.814, -7.733], [0.370, 0.802, -7.785]], muzzles: [[-10.560, -0.188, 4.040], [10.456, 0.000, 4.040]], engR: 0.360, engLen: 2.900 },
  tie_interceptor_181: { engines: [[-1.014, 0.002, -3.599], [1.014, 0.002, -3.599]], muzzles: [[-3.130, 1.027, 3.744], [3.130, 1.027, 3.744], [-3.130, -1.027, 3.744], [3.130, -1.027, 3.744]], engR: 0.210, engLen: 2.200 },
  tie_interceptor_royal: { engines: [[-1.014, 0.002, -3.599], [1.014, 0.002, -3.599]], muzzles: [[-3.130, 1.027, 3.744], [3.130, 1.027, 3.744], [-3.130, -1.027, 3.744], [3.130, -1.027, 3.744]], engR: 0.210, engLen: 2.200 },
  tie_hunter: { engines: [[-0.800, 0.000, -4.408], [0.800, 0.000, -4.408]], muzzles: [[-3.736, -1.590, 2.295], [3.736, 1.590, 2.295], [-3.736, 1.590, 2.295], [3.736, -1.590, 2.295]], engR: 0.240, engLen: 2.400 },
  tie_reaper: { engines: [[-3.486, 0.000, -10.726], [3.486, 0.000, -10.726]], muzzles: [[-6.387, -3.190, 4.950], [6.387, 3.190, 4.950]], engR: 0.360, engLen: 3.100 },
  assault_gunboat: { engines: [[-1.363, -1.767, -4.570], [1.362, -1.767, -4.570]], muzzles: [[-2.054, -2.326, 2.187], [2.052, -2.326, 2.187], [-1.050, -1.200, 2.187], [1.050, -1.200, 2.187]], engR: 0.260, engLen: 2.500 },
  missile_boat: { engines: [[-1.471, -1.121, -6.049], [1.471, -1.121, -6.123]], muzzles: [[-6.160, -2.256, 2.942], [6.160, -2.256, 2.942], [-2.500, -1.200, 2.942], [2.500, -1.200, 2.942]], engR: 0.300, engLen: 2.700 },
  skipray: { engines: [[-0.417, -0.303, -10.347], [0.417, -0.303, -10.347], [-0.417, 0.303, -10.347], [0.417, 0.303, -10.347]], muzzles: [[-3.765, -2.062, 4.950], [3.765, -2.062, 4.950]], engR: 0.320, engLen: 2.900 },
  vt49: { engines: [[-3.110, 0.582, -13.255], [3.109, 0.587, -13.254]], muzzles: [[-6.686, -1.020, 6.300], [6.686, -1.298, 6.300]], engR: 0.420, engLen: 3.300 },
  clawcraft: { engines: [[0.000, 0.000, -4.282]], muzzles: [[-1.787, 0.829, 1.980], [1.787, 0.829, 1.980]], engR: 0.250, engLen: 2.400 },
  punishing_one: { engines: [[-2.754, 0.335, -8.912], [4.600, -0.435, -9.383]], muzzles: [[-7.700, -0.608, 4.500], [7.700, -0.608, 4.500]], engR: 0.360, engLen: 3.000 },
  mist_hunter: { engines: [[-1.877, 1.265, -9.403], [1.839, 1.265, -9.403]], muzzles: [[-1.288, 0.573, 4.500], [1.265, 0.573, 4.500]], engR: 0.340, engLen: 2.900 },
  fo_tie: { engines: [[-2.611, 0.000, -3.080], [2.611, 0.000, -3.080]], muzzles: [[-2.478, 0.486, 1.444], [2.478, 0.486, 1.444]], engR: 0.200, engLen: 2.000 },
  fo_tie_sf: { engines: [[-2.752, 0.001, -3.246], [2.752, 0.001, -3.246]], muzzles: [[-2.612, 0.513, 1.522], [2.612, 0.513, 1.522]], engR: 0.210, engLen: 2.100 },
  fo_tie_bomber: { engines: [[-1.300, -0.100, -0.553], [1.300, -0.100, -0.553]], muzzles: [[-2.685, -0.099, 2.160], [2.685, -0.099, 2.160]], engR: 0.250, engLen: 2.400 },
  vong_coralskipper: { engines: [[-0.439, 0.020, -5.178], [0.000, 0.020, -5.178], [0.439, 0.020, -5.178]], muzzles: [[-1.619, 0.102, 2.430], [1.615, 0.102, 2.430]], engR: 0.300, engLen: 2.500 },
  vong_gunship: { engines: [[-1.650, -0.344, -8.866], [-0.450, 0.120, -9.041], [0.450, 0.120, -9.041], [1.650, -0.344, -8.866]], muzzles: [[-3.502, 0.000, 4.172], [3.431, 0.000, 4.172]], engR: 0.340, engLen: 2.800 },
};

const OG_CAPITAL_AND_STATION_KEYS: ReadonlySet<OgModelKey> = new Set<OgModelKey>([
  'victory1', 'victory2', 'immobilizer418', 'quasar_fire', 'lancer', 'raider_corvette',
  'pelta_republic', 'pelta_phoenix', 'acclamator', 'providence', 'recusant', 'cis_missile_frigate',
  'bblucrehulk', 'starforge', 'sith_destroyer', 'sith_battlecruiser', 'centurion', 'hammerhead',
  'arc_hammer', 'finalizer', 'supremacy', 'starkiller_base', 'imp_shield_gen',
  'golan1', 'golan2', 'golan3', 'spacebeacon', 'ds_globe',
  'ds_tile01', 'ds_tile02', 'ds_tile03', 'ds_tile04', 'ds_tile05', 'ds_tile06',
  'ds_trench01', 'ds_trench02', 'ds_trench03', 'ds_trench04', 'ds_trench05',
  'ds_subtrench01', 'ds_subtrench02', 'ds_subtrench03', 'ds_hangar', 'ds_tower',
  'container_a', 'container_i', 'atat_barge',
]);

function resolveOgMetalProfile(key: OgModelKey): ShipMetalProfile {
  if (key === 'naboo_cruiser') return 'chrome';
  if (
    key === 'btlb_ywing' || key === 'xj_wing' || key === 'yt2400' ||
    key === 'moldycrow' || key === 'ebon_hawk' || key === 'punishing_one' || key === 'mist_hunter'
  ) {
    return 'weathered';
  }
  if (
    key === 'sith_fighter' || key === 'sith_interceptor' || key === 'sith_bomber' || key === 'sith_fury' ||
    key === 'fo_tie' || key === 'fo_tie_sf' || key === 'fo_tie_interceptor' || key === 'fo_tie_bomber'
  ) {
    return 'anodized';
  }
  return 'alloy';
}

const UNTEXTURED_HULL_TINTS: Partial<Record<OgModelKey, { hex: number; rough: number; metal: number }>> = {
  starkiller_base: { hex: 0x7a828c, rough: 0.62, metal: 0.42 },
  golan1: { hex: 0x6f7782, rough: 0.56, metal: 0.52 },
  golan2: { hex: 0x68727e, rough: 0.54, metal: 0.55 },
  container_i: { hex: 0x867d6e, rough: 0.58, metal: 0.48 },
  spacebeacon: { hex: 0x88a4be, rough: 0.44, metal: 0.62 },
};

function upgradeToPhysicalPbr(sm: THREE.MeshStandardMaterial, opts: {
  clearcoat: number;
  clearcoatRoughness: number;
  roughness?: number;
  metalness?: number;
  envMapIntensity?: number;
  normalScale?: number;
}): THREE.MeshPhysicalMaterial {
  const pm = new THREE.MeshPhysicalMaterial({
    name: sm.name,
    color: sm.color.clone(),
    map: sm.map,
    normalMap: sm.normalMap,
    normalScale: opts.normalScale ? new THREE.Vector2(opts.normalScale, opts.normalScale) : sm.normalScale.clone(),
    roughnessMap: sm.roughnessMap,
    metalnessMap: sm.metalnessMap,
    aoMap: sm.aoMap,
    emissive: sm.emissive.clone(),
    emissiveMap: sm.emissiveMap,
    emissiveIntensity: sm.emissiveIntensity,
    roughness: opts.roughness ?? sm.roughness,
    metalness: opts.metalness ?? sm.metalness,
    clearcoat: opts.clearcoat,
    clearcoatRoughness: opts.clearcoatRoughness,
    envMapIntensity: opts.envMapIntensity ?? sm.envMapIntensity,
    transparent: sm.transparent,
    opacity: sm.opacity,
    side: sm.side,
  });
  return pm;
}

function normalizeOgLoadedScene(key: OgModelKey, raw: THREE.Group, isMobile = false): THREE.Group {
  raw.name = `og-${key}`;
  const tint = UNTEXTURED_HULL_TINTS[key];
  const isVong = key.startsWith('vong_');
  const isCapOrStation = OG_CAPITAL_AND_STATION_KEYS.has(key);
  const aniso = isMobile ? 4 : 8;
  const ultraLow = isFotgUltraLowMode();
  let idxMat = 0;

  raw.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = false;
    m.receiveShadow = !isMobile;
    if (m.geometry && !m.geometry.attributes.normal) {
      m.geometry.computeVertexNormals();
    }
    const wasArray = Array.isArray(m.material);
    const mats: THREE.Material[] = Array.isArray(m.material) ? [...m.material] : [m.material];
    let changedMatArray = false;

    for (let i = 0; i < mats.length; i++) {
      const mt = mats[i];
      if (!mt) continue;
      const sm = mt as THREE.MeshStandardMaterial;
      if (!sm.isMeshStandardMaterial) continue;

      const matName = `${sm.name || ''} ${m.name || ''}`;
      const isCanopy = /canopy|glass|windshield|cockpit_win/i.test(matName);
      const isGlow =
        /glow|engine|thruster|magma|plasma|core|emissive|light/i.test(matName) ||
        (sm.emissive && sm.emissive.r + sm.emissive.g + sm.emissive.b > 0.08);
      const isDroid = /r2|r4|astro/i.test(matName);

      if (!sm.map && !sm.normalMap) {
        if (tint) {
          const v = idxMat % 3 === 0 ? 1.0 : idxMat % 3 === 1 ? 0.86 : 1.12;
          sm.color.setHex(tint.hex).multiplyScalar(v);
          sm.roughness = tint.rough;
          sm.metalness = tint.metal;
          idxMat++;
        }
        if (!isCanopy && !isGlow) {
          applyPbrSurface(sm, isVong ? 'darkBasalt' : 'imperialSteel');
        }
      }

      if (isGlow) {
        sm.emissiveIntensity = Math.max(sm.emissiveIntensity || 1.0, isVong ? 3.2 : 2.6);
        sm.roughness = Math.min(sm.roughness ?? 0.3, 0.32);
      } else if (isCanopy) {
        if (!isMobile) {
          mats[i] = upgradeToPhysicalPbr(sm, {
            clearcoat: 1.0,
            clearcoatRoughness: 0.06,
            roughness: 0.08,
            metalness: 0.16,
            envMapIntensity: 1.85,
          });
          changedMatArray = true;
        } else {
          sm.roughness = 0.10;
          sm.metalness = 0.18;
          sm.envMapIntensity = 1.4;
        }
      } else {
        if (key === 'naboo_cruiser') {
          sm.metalness = Math.max(sm.metalness ?? 0.85, 0.92);
          sm.roughness = Math.min(sm.roughness ?? 0.16, 0.12);
        } else {
          sm.roughness = THREE.MathUtils.clamp(sm.roughness ?? 0.48, 0.24, 0.88);
          sm.metalness = THREE.MathUtils.clamp(sm.metalness ?? 0.30, 0.04, 0.78);
        }

        if (!isMobile) {
          if (isVong) {
            mats[i] = upgradeToPhysicalPbr(sm, {
              clearcoat: 0.35,
              clearcoatRoughness: 0.42,
              envMapIntensity: 1.35,
              normalScale: 1.35,
            });
            changedMatArray = true;
          } else if (isCapOrStation) {
            sm.envMapIntensity = 1.25;
            attachAztecDetailShader(sm, key.startsWith('ds_') ? 18.0 : 12.0);
          } else if (!isDroid) {
            sm.envMapIntensity = key === 'naboo_cruiser' ? 1.85 : 1.35;
            attachStarshipMetalShader(sm, 6.0, resolveOgMetalProfile(key));
          }
        } else {
          downscaleMobileTexture(sm.map, isCapOrStation ? 512 : 384);
          downscaleMobileTexture(sm.emissiveMap, isCapOrStation ? 256 : 192);
          downscaleMobileTexture(sm.normalMap, 256);
          stripSecondaryPbrMapsOnMobile(sm, ultraLow);
          sm.envMapIntensity = Math.min(sm.envMapIntensity ?? 1.0, 1.15);
        }
      }

      const activeMat = mats[i] as THREE.MeshStandardMaterial;
      for (const tex of [
        activeMat.map,
        activeMat.normalMap,
        activeMat.roughnessMap,
        activeMat.metalnessMap,
        activeMat.aoMap,
        activeMat.emissiveMap,
      ]) {
        if (tex) tex.anisotropy = aniso;
      }
      activeMat.needsUpdate = true;
    }

    if (changedMatArray) {
      m.material = wasArray ? mats : mats[0];
    }
  });
  raw.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(raw);
  const min = box.isEmpty() ? new THREE.Vector3(-1, -1, -1) : box.min.clone();
  const max = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.max.clone();
  const size = new THREE.Vector3().subVectors(max, min);
  ogBoundsCache[key] = { min, max, size };
  return raw;
}

export function loadOgModel(key: OgModelKey, isMobile = false): Promise<THREE.Group | null> {
  if (ogCache[key]) return Promise.resolve(ogCache[key]!);
  let p = ogPending[key];
  if (!p) {
    const file = OG_MODEL_FILES[key];
    p = runSerializedMobile(isMobile, () =>
      new GLTFLoader().loadAsync(withGlbCacheBust(assetUrl(`assets/og/${file}`))),
    )
      .then((gltf) => {
        const norm = normalizeOgLoadedScene(key, gltf.scene, isMobile);
        ogCache[key] = norm;
        return norm;
      })
      .catch((err) => {
        console.warn(`Open-Galaxy GLB load failed [${key}]:`, err);
        return null;
      })
      .finally(() => {
        if (ogPending[key] === p) delete ogPending[key];
      });
    ogPending[key] = p;
  }
  return p;
}

export function evictOgModelsExcept(keep: ReadonlySet<OgModelKey>): void {
  for (const k of Object.keys(ogCache) as OgModelKey[]) {
    if (keep.has(k)) continue;
    const tpl = ogCache[k];
    delete ogCache[k];
    delete ogBoundsCache[k];
    if (tpl) disposeObjectTree(tpl);
  }
}

export function hasOgModel(key: OgModelKey): boolean {
  return Boolean(ogCache[key]);
}

export function getOgModel(key: OgModelKey): THREE.Group | null {
  return ogCache[key] ?? null;
}

export function getOgModelBounds(key: OgModelKey): { min: THREE.Vector3; max: THREE.Vector3; size: THREE.Vector3 } | null {
  return ogBoundsCache[key] ?? null;
}

export function cloneOgModel(key: OgModelKey, targetMaxDim?: number): THREE.Group | null {
  const src = ogCache[key];
  if (!src) return null;
  const clone = src.clone(true);
  if (targetMaxDim && targetMaxDim > 0) {
    const b = ogBoundsCache[key];
    const span = b ? Math.max(b.size.x, b.size.y, b.size.z, 0.01) : 10;
    const s = targetMaxDim / span;
    clone.scale.multiplyScalar(s);
  }
  return clone;
}

export async function preloadOgModels(keys: readonly OgModelKey[], isMobile = false): Promise<void> {
  const unique = Array.from(new Set(keys));
  if (unique.length === 0) return;
  if (isMobile) {
    for (const k of unique) {
      await loadOgModel(k, true);
    }
    return;
  }
  const batchSize = 6;
  for (let i = 0; i < unique.length; i += batchSize) {
    await Promise.all(unique.slice(i, i + batchSize).map((k) => loadOgModel(k, false)));
  }
}

export function getOgKeysForMap(mapId: string, era?: string): OgModelKey[] {
  const common: OgModelKey[] = [
    'escape_pod',
    'spacebeacon',
    'ord_torpedo',
    'ord_rocket',
    'ord_heavy_torp',
    'planet_rings',
  ];
  switch (mapId) {
    case 'coruscant':
      return era === 'clone_wars'
        ? [...common, 'providence', 'recusant', 'acclamator', 'pelta_republic', 'cis_missile_frigate', 'btlb_ywing', 't6_shuttle', 'gauntlet', 'nu_shuttle', 'umbaran_fighter', 'droid_r4', 'turret_4']
        : [...common, 'victory1', 'victory2', 'quasar_fire', 'lancer', 'raider_corvette', 'moldycrow', 'yt2400', 'clawcraft', 'tie_hunter', 'assault_gunboat', 'turret_4'];
    case 'geonosis':
      return [...common, 'providence', 'recusant', 'acclamator', 'cis_missile_frigate', 'btlb_ywing', 'gauntlet', 'nu_shuttle', 'asteroid_small', 'asteroid_medium'];
    case 'naboo':
    case 'lucrehulk_dock':
      return [...common, 'bblucrehulk', 'providence', 'recusant', 'pelta_republic', 'cis_missile_frigate', 'btlb_ywing', 'naboo_cruiser', 'nu_shuttle', 'umbaran_fighter', 'droid_r4'];
    case 'kamino':
      return era === 'clone_wars'
        ? [...common, 'acclamator', 'pelta_republic', 'recusant', 'btlb_ywing', 'nu_shuttle', 'gauntlet', 'droid_fx7', 'droid_21b']
        : [...common, 'victory1', 'raider_corvette', 'pelta_phoenix', 'tie_reaper', 'tie_hunter', 'assault_gunboat', 'vt49', 'skipray', 'droid_21b'];
    case 'hoth':
      return [...common, 'victory1', 'victory2', 'pelta_phoenix', 'raider_corvette', 'quasar_fire', 'atat_barge', 'droid_probe_og', 'droid_ito', 'droid_mk4', 'droid_fx7', 'droid_21b', 'xj_wing', 'yt2400', 'tie_reaper', 'assault_gunboat', 'vt49', 'turret_2', 'turret_4'];
    case 'cloud_city':
    case 'cloud_city_day':
      return [...common, 'quasar_fire', 'raider_corvette', 'lancer', 'pelta_phoenix', 'yt2400', 'moldycrow', 'punishing_one', 'mist_hunter', 'tie_interceptor_181', 'tie_interceptor_royal', 'skipray'];
    case 'scarif':
      return [...common, 'victory1', 'quasar_fire', 'lancer', 'raider_corvette', 'pelta_phoenix', 'container_a', 'container_i', 'tie_reaper', 'tie_hunter', 'xj_wing', 'moldycrow'];
    case 'death_star':
      return [...common, 'ds_tile01', 'ds_tile02', 'ds_tile03', 'ds_trench01', 'ds_trench02', 'ds_trench03', 'ds_trench04', 'ds_subtrench01', 'ds_hangar', 'ds_tower', 'imp_gun_turret', 'turret_4', 'turret_8', 'victory1', 'raider_corvette', 'pelta_phoenix', 'btlb_ywing', 'tie_interceptor_181', 'tie_interceptor_royal', 'tie_hunter', 'assault_gunboat', 'isd_debris_bow', 'isd_debris_bridge', 'isd_debris_mid', 'isd_debris_stern', 'debris05', 'debris06'];
    case 'endor_executor':
      return [...common, 'victory1', 'victory2', 'immobilizer418', 'quasar_fire', 'lancer', 'raider_corvette', 'pelta_phoenix', 'golan2', 'golan3', 'turret_8', 'turret_2', 'turret_4', 'turret_2big', 'imp_gun_turret', 'isd_debris_bow', 'isd_debris_bridge', 'isd_debris_mid', 'isd_debris_stern', 'debris05', 'debris06', 'tdebris01', 'tdebris02', 'xj_wing', 'yt2400', 'moldycrow', 'clawcraft', 'tie_interceptor_181', 'tie_interceptor_royal', 'tie_hunter', 'assault_gunboat', 'missile_boat', 'vt49', 'skipray', 'droid_21b', 'droid_fx7'];
    case 'asteroid_cove':
      return [...common, 'asteroid_cove', 'asteroid_small', 'asteroid_medium', 'asteroid_large', 'asteroid_mega', 'golan1', 'golan2', 'raider_corvette', 'pelta_phoenix', 'container_a', 'container_i', 'yt2400', 'moldycrow', 'punishing_one', 'mist_hunter', 'tie_hunter', 'assault_gunboat', 'missile_boat', 'vt49', 'skipray'];
    case 'star_forge':
    case 'korriban_orbit':
      return [...common, 'starforge', 'sith_battlecruiser', 'sith_destroyer', 'centurion', 'hammerhead', 'aurek', 'ebon_hawk', 'sith_fighter', 'sith_interceptor', 'sith_bomber', 'sith_fury', 'turret_4', 'asteroid_small', 'asteroid_medium'];
    case 'starkiller_base':
    case 'supremacy_battle':
      return [...common, 'starkiller_base', 'supremacy', 'finalizer', 'fo_tie', 'fo_tie_sf', 'fo_tie_interceptor', 'fo_tie_bomber', 'pelta_phoenix', 'raider_corvette', 'turret_8', 'turret_2big', 'asteroid_medium'];
    case 'vong_coruscant':
    case 'vong_worldship':
      return [...common, 'vong_dreadnought', 'vong_worldship', 'vong_miid_roik', 'vong_matalok', 'vong_heavy_frigate', 'vong_coralskipper', 'vong_gunship', 'vong_station', 'victory2', 'pelta_phoenix', 'xj_wing', 'clawcraft', 'yt2400', 'moldycrow', 'asteroid_small', 'asteroid_medium'];
    case 'tython':
    case 'tython_campaign':
      return ['droid_fx7', 'droid_21b', 'droid_r4', 'droid_ito', 'droid_mk4', 'droid_probe_og', 'pelta_phoenix'];
    default:
      return common;
  }
}

function getShipGlowProfile(variant: OgPlayableShipVariant): {
  baseGlowHex: number;
  boostGlowHex: number;
  plumeOuterHex: number;
  plumeCoreHex: number;
  laserHex: number;
} {
  if (variant === 'vong_coralskipper' || variant === 'vong_gunship') {
    return { baseGlowHex: 0xff7632, boostGlowHex: 0xffd088, plumeOuterHex: 0xff5420, plumeCoreHex: 0xffb868, laserHex: 0xff7a28 };
  }
  if (
    variant.startsWith('tie_') ||
    variant.startsWith('fo_tie') ||
    variant.startsWith('sith_') ||
    variant === 'clawcraft' ||
    variant === 'assault_gunboat' ||
    variant === 'missile_boat' ||
    variant === 'vt49' ||
    variant === 'skipray'
  ) {
    return { baseGlowHex: 0xff5a42, boostGlowHex: 0xffc6a8, plumeOuterHex: 0xff3c28, plumeCoreHex: 0xff9880, laserHex: 0x48ff70 };
  }
  if (variant === 'punishing_one' || variant === 'mist_hunter' || variant === 'umbaran_fighter') {
    return { baseGlowHex: 0x70ecff, boostGlowHex: 0xffffff, plumeOuterHex: 0x3ad2ff, plumeCoreHex: 0xb6f6ff, laserHex: 0x52ff7c };
  }
  if (variant === 'btlb_ywing' || variant === 't6_shuttle' || variant === 'gauntlet' || variant === 'naboo_cruiser' || variant === 'nu_shuttle') {
    return { baseGlowHex: 0x6ce4ff, boostGlowHex: 0xe6fbff, plumeOuterHex: 0x34b2ff, plumeCoreHex: 0xaaeaff, laserHex: 0x46ff78 };
  }
  // New Republic / Rebel / Old Republic
  return { baseGlowHex: 0xff9654, boostGlowHex: 0xfff0d0, plumeOuterHex: 0xff6230, plumeCoreHex: 0xffd090, laserHex: 0xff463c };
}

let _ogGlowSpriteTex: THREE.Texture | null = null;
function getOgGlowTex(): THREE.Texture {
  if (_ogGlowSpriteTex) return _ogGlowSpriteTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 31);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.28, 'rgba(255,255,255,0.65)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  _ogGlowSpriteTex = t;
  return t;
}

/**
 * Wrap a converted Open-Galaxy starfighter GLB into the exact BuiltShipMesh contract
 * used by Ship, Showcase, and StarshipAssaultMode.
 */
export function buildOgFighterMesh(variant: OgPlayableShipVariant, mobileAiLite = false): BuiltShipMesh | null {
  const key = OG_VARIANT_TO_KEY[variant];
  const src = ogCache[key];
  if (!src) return null;

  const root = new THREE.Group();
  const mdl = src.clone(true);
  const scale = OG_SHIP_GLB_SCALE[variant] ?? 1.0;
  mdl.scale.setScalar(scale);
  root.add(mdl);

  const bounds = ogBoundsCache[key] ?? {
    min: new THREE.Vector3(-4, -1.5, -5),
    max: new THREE.Vector3(4, 1.5, 5),
    size: new THREE.Vector3(8, 3, 10),
  };
  const sx = bounds.size.x * scale;
  const sy = bounds.size.y * scale;
  const minZ = bounds.min.z * scale;
  const maxZ = bounds.max.z * scale;
  const gearHeight = Math.max(1.2, -bounds.min.y * scale + 0.15);

  const profile = getShipGlowProfile(variant);
  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: profile.plumeOuterHex,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: profile.plumeCoreHex,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const flareMat = new THREE.SpriteMaterial({
    map: getOgGlowTex(),
    color: profile.baseGlowHex,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const muzzleFlashes: THREE.Group[] = [];
  const foilPivots: FoilPivot[] = [];

  const hp = OG_SHIP_HARDPOINTS[variant];
  const engR = hp ? hp.engR * scale : THREE.MathUtils.clamp(Math.min(sx, sy) * 0.095, 0.16, 0.56);
  const engLen = hp ? hp.engLen * scale : THREE.MathUtils.clamp((maxZ - minZ) * 0.22, 1.8, 4.2);
  const engPositions: THREE.Vector3[] = hp
    ? hp.engines.map(([x, y, z]) => new THREE.Vector3(x * scale, y * scale, z * scale))
    : (variant === 'btlb_ywing' || variant === 'xj_wing'
        ? [-sx * 0.28, sx * 0.28]
        : sx > 6.5
          ? [-sx * 0.18, sx * 0.18]
          : [-sx * 0.08, sx * 0.08]
      ).map((ex) => new THREE.Vector3(ex, Math.max(-sy * 0.12, Math.min(sy * 0.12, 0)), minZ + 0.12));

  for (const ep of engPositions) {
    const glow = new THREE.Mesh(
      new THREE.SphereGeometry(engR * 0.6, 8, 6),
      new THREE.MeshBasicMaterial({ color: profile.baseGlowHex }),
    );
    glow.position.copy(ep);
    root.add(glow);
    engines.push(glow);

    const pGroup = new THREE.Group();
    pGroup.position.set(ep.x, ep.y, ep.z - 0.05);
    const outer = new THREE.Mesh(
      new THREE.ConeGeometry(engR * 0.9, engLen, 10, 1, true).rotateX(-Math.PI / 2),
      plumeOuterMat,
    );
    outer.position.z = -engLen * 0.5;
    pGroup.add(outer);

    if (!mobileAiLite) {
      const core = new THREE.Mesh(
        new THREE.ConeGeometry(engR * 0.42, engLen * 0.62, 8, 1, true).rotateX(-Math.PI / 2),
        plumeCoreMat,
      );
      core.position.z = -engLen * 0.31;
      const sp = new THREE.Sprite(flareMat);
      sp.scale.set(engR * 3.8, engR * 3.8, 1);
      pGroup.add(core, sp);
    }
    root.add(pGroup);
    plumes.push(pGroup);
  }

  // Weapon muzzle offsets measured from GLB barrels / pods
  const isQuad = variant === 'xj_wing' || variant === 'tie_interceptor_181' || variant === 'tie_interceptor_royal' || variant === 'tie_hunter' || variant === 'assault_gunboat' || variant === 'missile_boat';
  const mxOuter = Math.max(0.45, sx * 0.34);
  const mxInner = Math.max(0.28, sx * 0.14);
  const mz = maxZ * 0.72;
  const muzzleOffsets: THREE.Vector3[] = hp && hp.muzzles.length > 0
    ? hp.muzzles.map(([x, y, z]) => new THREE.Vector3(x * scale, y * scale, z * scale))
    : isQuad
      ? [
          new THREE.Vector3(-mxOuter, -sy * 0.08, mz),
          new THREE.Vector3(mxOuter, -sy * 0.08, mz),
          new THREE.Vector3(-mxInner, sy * 0.08, mz),
          new THREE.Vector3(mxInner, sy * 0.08, mz),
        ]
      : [
          new THREE.Vector3(-mxOuter * 0.7, -sy * 0.06, mz),
          new THREE.Vector3(mxOuter * 0.7, -sy * 0.06, mz),
        ];

  if (!mobileAiLite) {
    const flashGeo = new THREE.SphereGeometry(0.32, 8, 6);
    const flashMat = new THREE.MeshBasicMaterial({
      color: profile.laserHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const mo of muzzleOffsets) {
      const grp = new THREE.Group();
      grp.position.copy(mo);
      const fl = new THREE.Mesh(flashGeo, flashMat);
      grp.add(fl);
      grp.visible = false;
      root.add(grp);
      muzzleFlashes.push(grp);
    }
  }

  const contrailOffsets = hp && hp.contrails && hp.contrails.length > 0
    ? hp.contrails.map(([x, y, z]) => new THREE.Vector3(x * scale, y * scale, z * scale))
    : [
        new THREE.Vector3(-sx * 0.45, 0, minZ * 0.45),
        new THREE.Vector3(sx * 0.45, 0, minZ * 0.45),
      ];

  return {
    model: root,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight,
    baseGlowHex: profile.baseGlowHex,
    boostGlowHex: profile.boostGlowHex,
    plumeOuterHex: profile.plumeOuterHex,
    plumeCoreHex: profile.plumeCoreHex,
    foilPivots,
  };
}
