import type { EnvPreset } from '../core/cinematicFx';
import type { OgModelKey } from '../entities/openGalaxyModels';
import type { OgPlanetId, OgSkyboxId } from '../fx/celestialBodies';
import type { BattlefrontDestId } from '../ui/battlefrontLoader';
import type { GalaxyFocusId } from '../ui/galaxyHighlight';
import type { ShipVariant } from '../vehicles/ship';

export type RogueMedal = 'BRONZE' | 'SILVER' | 'GOLD';

export type RogueMissionId =
  | 'rs_mos_eisley'
  | 'rs_barkhesh'
  | 'rs_gerrard'
  | 'rs_jade_moon'
  | 'rs_imperial_construction'
  | 'rs_taloraan'
  | 'rs_fest'
  | 'rs_chandril'
  | 'rs_mon_calamari'
  | 'rs_kessel'
  | 'rs_thyferra'
  | 'rs_beggars_canyon';

export interface RogueTargetSpec {
  id: string;
  name: string;
  kind: OgModelKey;
  pos: [number, number, number];
  scale: number;
  hp: number;
  radius: number;
  stage?: 0 | 1 | 2;
  requiresIon?: boolean;
  armedTurrets?: number;
  moveSpeed?: number;
  patrolRadius?: number;
}

export interface RogueScenerySpec {
  kind: OgModelKey;
  pos: [number, number, number];
  scale: number;
  rotY?: number;
}

export interface RogueWaveSpec {
  variant: ShipVariant;
  count: number;
  stageTrigger: number;
}

export interface RogueMissionSpec {
  id: RogueMissionId;
  chapterNumber: number;
  title: string;
  shortTitle: string;
  series: string;
  planetName: string;
  subtitle: string;
  description: string;
  accent: string;
  destId: BattlefrontDestId & GalaxyFocusId;
  envPreset: EnvPreset;
  planetId: OgPlanetId;
  skyboxId: OgSkyboxId;
  cardImage: string;
  defaultShip: ShipVariant;
  modeKind: 'assault' | 'ion_capture' | 'canyon_run';
  groundFloorY: number;
  repairBayPos: [number, number, number];
  forwardRepairPos?: [number, number, number];
  repairShipKind: OgModelKey;
  targets: RogueTargetSpec[];
  scenery: RogueScenerySpec[];
  waves: RogueWaveSpec[];
  gatePositions?: [number, number, number][];
  medalThresholds: {
    goldSec: number;
    silverSec: number;
    goldKills: number;
    silverKills: number;
  };
}

export const ROGUE_MISSIONS: readonly RogueMissionSpec[] = [
  {
    id: 'rs_mos_eisley',
    chapterNumber: 1,
    title: 'Ambush at Mos Eisley',
    shortTitle: 'Mos Eisley',
    series: 'Rogue Squadron / Mission 01',
    planetName: 'Tatooine',
    subtitle: 'Mos Eisley Spaceport / 3-Phase Siege & AT-AT Barge Convoy',
    description:
      'Defend Mos Eisley across three escalating siege waves. Hunt Imperial Probe Droids on the outer perimeter, break armored AT-AT Landing Barges in the dune sector, and topple the fortified Siege Command Spire.',
    accent: '#ffc46b',
    destId: 'tatooine',
    envPreset: 'tatooine',
    planetId: 'desert01',
    skyboxId: 'desert',
    cardImage: 'assets/maps/tatooine.jpg',
    defaultShip: 'ywing',
    modeKind: 'assault',
    groundFloorY: -180,
    repairBayPos: [260, 48, 760],
    forwardRepairPos: [-320, 62, -980],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0: Outer Dune Perimeter
      { id: 'me_probe1', name: 'Imperial Probe Alpha', kind: 'droid_probe_og', pos: [-220, 18, -260], scale: 20, hp: 115, radius: 15, stage: 0, moveSpeed: 30, patrolRadius: 130 },
      { id: 'me_probe2', name: 'Imperial Probe Beta', kind: 'droid_probe_og', pos: [190, 22, -380], scale: 20, hp: 115, radius: 15, stage: 0, moveSpeed: 30, patrolRadius: 130 },
      { id: 'me_barge1', name: 'Forward AT-AT Barge 01', kind: 'atat_barge', pos: [-60, -18, -680], scale: 135, hp: 420, radius: 48, stage: 0, armedTurrets: 2 },
      // Stage 1: Mid-Sector Landing Zone
      { id: 'me_barge2', name: 'AT-AT Landing Barge 02', kind: 'atat_barge', pos: [-340, -15, -1040], scale: 140, hp: 460, radius: 48, stage: 1, armedTurrets: 2 },
      { id: 'me_barge3', name: 'AT-AT Landing Barge 03', kind: 'atat_barge', pos: [330, -15, -1180], scale: 140, hp: 460, radius: 48, stage: 1, armedTurrets: 2 },
      { id: 'me_tur1', name: 'Dune Flak Bastion', kind: 'turret_4', pos: [40, -5, -1420], scale: 68, hp: 310, radius: 30, stage: 1, armedTurrets: 3 },
      // Stage 2: Imperial Siege Command
      { id: 'me_sh1', name: 'Siege Shield Relay', kind: 'imp_shield_gen', pos: [-210, 12, -1720], scale: 120, hp: 360, radius: 42, stage: 2, armedTurrets: 2 },
      { id: 'me_tur2', name: 'Mos Eisley Command Tower', kind: 'turret_8', pos: [180, 18, -1820], scale: 76, hp: 340, radius: 34, stage: 2, armedTurrets: 3 },
      { id: 'me_raider', name: 'Imperial Siege Raider', kind: 'raider_corvette', pos: [0, 82, -2060], scale: 230, hp: 580, radius: 66, stage: 2, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'container_a', pos: [-110, -110, -480], scale: 54, rotY: 0.4 },
      { kind: 'container_i', pos: [160, -110, -640], scale: 58, rotY: 1.1 },
      { kind: 'asteroid_large', pos: [-480, -45, -1240], scale: 150, rotY: 0.8 },
      { kind: 'container_a', pos: [320, -95, -1580], scale: 64, rotY: 2.0 },
      { kind: 'spacebeacon', pos: [260, 14, 760], scale: 42, rotY: 0 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 6, stageTrigger: 0 },
      { variant: 'tie_bomber', count: 5, stageTrigger: 1 },
      { variant: 'tie_interceptor', count: 5, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 230, silverSec: 340, goldKills: 21, silverKills: 13 },
  },
  {
    id: 'rs_barkhesh',
    chapterNumber: 2,
    title: 'Rendezvous at Barkhesh',
    shortTitle: 'Barkhesh',
    series: 'Rogue Squadron / Mission 02',
    planetName: 'Barkhesh',
    subtitle: 'Timber Canyon / Rebel Supply Convoy Rescue',
    description:
      'Break the deep Barkhesh canyon blockade in three coordinated strikes. Sink Imperial munitions barges at the gorge entry, silence ridge flak batteries, and destroy the command Raider Corvette.',
    accent: '#78e6a8',
    destId: 'nonnah',
    envPreset: 'default',
    planetId: 'terran01',
    skyboxId: 'terran',
    cardImage: 'assets/maps/barkhesh.jpg',
    defaultShip: 'ywing',
    modeKind: 'assault',
    groundFloorY: -200,
    repairBayPos: [-280, 50, 720],
    forwardRepairPos: [300, 65, -1040],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0
      { id: 'bk_cont1', name: 'Imperial Munitions Barge A', kind: 'container_a', pos: [-230, 14, -360], scale: 86, hp: 260, radius: 34, stage: 0, armedTurrets: 1 },
      { id: 'bk_cont2', name: 'Imperial Munitions Barge B', kind: 'container_i', pos: [210, 22, -520], scale: 86, hp: 260, radius: 34, stage: 0, armedTurrets: 1 },
      // Stage 1
      { id: 'bk_tur1', name: 'Canyon Flak Battery North', kind: 'turret_2big', pos: [-160, -8, -920], scale: 70, hp: 290, radius: 30, stage: 1, armedTurrets: 2 },
      { id: 'bk_tur2', name: 'Canyon Flak Battery South', kind: 'turret_2big', pos: [190, -8, -1120], scale: 70, hp: 290, radius: 30, stage: 1, armedTurrets: 2 },
      { id: 'bk_cont3', name: 'Heavy Fuel Hauler', kind: 'container_i', pos: [0, 34, -1380], scale: 96, hp: 330, radius: 36, stage: 1, armedTurrets: 2, moveSpeed: 22, patrolRadius: 150 },
      // Stage 2
      { id: 'bk_tur3', name: 'Gorge Watchtower 8-Barrel', kind: 'turret_8', pos: [-190, 12, -1720], scale: 78, hp: 340, radius: 34, stage: 2, armedTurrets: 3 },
      { id: 'bk_raider1', name: 'Escort Raider Corvette', kind: 'raider_corvette', pos: [240, 74, -1840], scale: 220, hp: 520, radius: 64, stage: 2, armedTurrets: 3 },
      { id: 'bk_raider2', name: 'Blockade Flagship Raider', kind: 'raider_corvette', pos: [0, 88, -2100], scale: 245, hp: 620, radius: 68, stage: 2, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'asteroid_large', pos: [-490, -40, -640], scale: 145, rotY: 0.9 },
      { kind: 'asteroid_large', pos: [470, -25, -760], scale: 160, rotY: 2.1 },
      { kind: 'asteroid_mega', pos: [-520, -35, -1480], scale: 185, rotY: 1.3 },
      { kind: 'asteroid_mega', pos: [510, -20, -1620], scale: 190, rotY: 2.7 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 6, stageTrigger: 0 },
      { variant: 'tie_interceptor', count: 5, stageTrigger: 1 },
      { variant: 'assault_gunboat', count: 5, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 235, silverSec: 345, goldKills: 21, silverKills: 13 },
  },
  {
    id: 'rs_gerrard',
    chapterNumber: 5,
    title: 'Liberation of Gerrard V',
    shortTitle: 'Gerrard V',
    series: 'Rogue Squadron / Mission 05',
    planetName: 'Gerrard V',
    subtitle: 'Oceanic Coast / Ion Cannon Disable Objective',
    description:
      'Governor Moff is evacuating stolen Gerrard V treasures across three defensive lines! Fire your Y-Wing Ion Cannon (L1+R1 or Key R) to disable every fleeing Shuttle intact while shattering Imperial Jamming Relays.',
    accent: '#64d8ff',
    destId: 'scarif',
    envPreset: 'scarif',
    planetId: 'oceanic01',
    skyboxId: 'oceaanic',
    cardImage: 'assets/maps/gerrard.jpg',
    defaultShip: 'btlb_ywing',
    modeKind: 'ion_capture',
    groundFloorY: -220,
    repairBayPos: [300, 60, 740],
    forwardRepairPos: [-320, 66, -1060],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0: Outer Coastal Interdiction (1 Ion Shuttle + 2 Jamming Towers)
      { id: 'gv_sh1', name: 'Fleeing Treasure Shuttle Alpha', kind: 'container_a', pos: [0, 52, -460], scale: 78, hp: 185, radius: 34, stage: 0, requiresIon: true, moveSpeed: 30, patrolRadius: 170 },
      { id: 'gv_jam1', name: 'Coastal Jamming Relay West', kind: 'turret_4', pos: [-280, 5, -640], scale: 68, hp: 250, radius: 30, stage: 0, armedTurrets: 2 },
      { id: 'gv_jam2', name: 'Coastal Jamming Relay East', kind: 'turret_4', pos: [280, 5, -680], scale: 68, hp: 250, radius: 30, stage: 0, armedTurrets: 2 },
      // Stage 1: Mid-Ocean Convoy (2 Ion Shuttles + 1 Shield Relay)
      { id: 'gv_sh2', name: 'Fleeing Treasure Shuttle Beta', kind: 'container_i', pos: [-250, 60, -1060], scale: 80, hp: 205, radius: 35, stage: 1, requiresIon: true, moveSpeed: 32, patrolRadius: 185 },
      { id: 'gv_sh3', name: 'Fleeing Treasure Shuttle Gamma', kind: 'container_a', pos: [250, 64, -1220], scale: 80, hp: 205, radius: 35, stage: 1, requiresIon: true, moveSpeed: 32, patrolRadius: 185 },
      { id: 'gv_gen', name: 'Imperial Jamming Shield Relay', kind: 'imp_shield_gen', pos: [0, 16, -1420], scale: 120, hp: 350, radius: 44, stage: 1, armedTurrets: 2 },
      // Stage 2: Governor Flagship & Escorts (Command Transport Ion + 2 Escorts)
      { id: 'gv_tur3', name: 'Offshore AA Battery North', kind: 'turret_8', pos: [-240, 14, -1720], scale: 76, hp: 330, radius: 34, stage: 2, armedTurrets: 3 },
      { id: 'gv_raider', name: 'Governor Escort Raider', kind: 'raider_corvette', pos: [260, 74, -1820], scale: 225, hp: 520, radius: 64, stage: 2, armedTurrets: 3 },
      { id: 'gv_cmd', name: 'Governor Moff Command Transport', kind: 'atat_barge', pos: [0, 82, -2060], scale: 118, hp: 280, radius: 46, stage: 2, requiresIon: true, moveSpeed: 28, patrolRadius: 210 },
    ],
    scenery: [
      { kind: 'turret_2', pos: [-400, -30, -820], scale: 48, rotY: 0.4 },
      { kind: 'turret_2', pos: [400, -30, -820], scale: 48, rotY: -0.4 },
      { kind: 'spacebeacon', pos: [-320, 18, -1060], scale: 42, rotY: 0.2 },
      { kind: 'turret_2', pos: [-390, -25, -1620], scale: 52, rotY: 0.7 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 6, stageTrigger: 0 },
      { variant: 'tie_bomber', count: 5, stageTrigger: 1 },
      { variant: 'tie_interceptor', count: 6, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 245, silverSec: 350, goldKills: 22, silverKills: 14 },
  },
  {
    id: 'rs_jade_moon',
    chapterNumber: 6,
    title: 'The Jade Moon',
    shortTitle: 'Jade Moon',
    series: 'Rogue Squadron / Mission 06',
    planetName: 'Jade Moon',
    subtitle: 'Emerald Orbital Shipyard / Quasar Carrier Strike',
    description:
      'Infiltrate the verdant Jade Moon orbit across three defensive rings. Breach dual Orbital Shield Domes, silence heavy turbolaser platforms, and sink the Quasar Fire Carrier command group.',
    accent: '#5ee8b6',
    destId: 'corellia',
    envPreset: 'coruscant',
    planetId: 'felucia',
    skyboxId: 'terran',
    cardImage: 'assets/maps/jade_moon.jpg',
    defaultShip: 'awing',
    modeKind: 'assault',
    groundFloorY: -900,
    repairBayPos: [-320, 40, 780],
    forwardRepairPos: [320, 56, -1050],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0
      { id: 'jm_sh1', name: 'Orbital Shield Dome West', kind: 'imp_shield_gen', pos: [-290, 20, -480], scale: 120, hp: 320, radius: 44, stage: 0, armedTurrets: 2 },
      { id: 'jm_sh2', name: 'Orbital Shield Dome East', kind: 'imp_shield_gen', pos: [290, 20, -560], scale: 120, hp: 320, radius: 44, stage: 0, armedTurrets: 2 },
      // Stage 1
      { id: 'jm_tur1', name: 'Heavy 8-Barrel Battery Alpha', kind: 'turret_8', pos: [-160, 35, -940], scale: 80, hp: 310, radius: 34, stage: 1, armedTurrets: 3 },
      { id: 'jm_gol1', name: 'Golan I Depot Defense Platform', kind: 'golan1', pos: [200, 45, -1240], scale: 240, hp: 520, radius: 70, stage: 1, armedTurrets: 3 },
      { id: 'jm_tur2', name: 'Shipyard Turbolaser Hub', kind: 'turret_4', pos: [-20, 30, -1440], scale: 76, hp: 280, radius: 32, stage: 1, armedTurrets: 2 },
      // Stage 2
      { id: 'jm_esc1', name: 'Imperial Frigate Lancer', kind: 'lancer', pos: [-280, 62, -1740], scale: 250, hp: 490, radius: 66, stage: 2, armedTurrets: 4 },
      { id: 'jm_sh3', name: 'Carrier Umbilical Relay', kind: 'imp_shield_gen', pos: [240, 24, -1820], scale: 120, hp: 340, radius: 44, stage: 2, armedTurrets: 2 },
      { id: 'jm_quasar', name: 'Quasar Fire Carrier Command', kind: 'quasar_fire', pos: [0, 86, -2090], scale: 360, hp: 740, radius: 92, stage: 2, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'container_a', pos: [-180, -25, -720], scale: 70, rotY: 0.7 },
      { kind: 'container_i', pos: [180, -25, -760], scale: 70, rotY: 1.9 },
      { kind: 'debris05', pos: [-440, 60, -1420], scale: 125, rotY: 0.5 },
      { kind: 'container_a', pos: [410, -35, -1580], scale: 72, rotY: 2.3 },
    ],
    waves: [
      { variant: 'tie_interceptor', count: 6, stageTrigger: 0 },
      { variant: 'tie_hunter', count: 6, stageTrigger: 1 },
      { variant: 'assault_gunboat', count: 5, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 250, silverSec: 355, goldKills: 22, silverKills: 14 },
  },
  {
    id: 'rs_imperial_construction',
    chapterNumber: 7,
    title: 'Imperial Construction Yards',
    shortTitle: 'Construction Yards',
    series: 'Rogue Squadron / Mission 07',
    planetName: 'Balmorra Yards',
    subtitle: 'Orbital Drydock / Golan II & Victory I Star Destroyer',
    description:
      'Raid the fortified Imperial drydocks above Balmorra. Tear through outer drydock shield pylons, break the Golan II perimeter bastion, and sink the Victory I Star Destroyer on the final slipway.',
    accent: '#98c4ff',
    destId: 'coruscant',
    envPreset: 'coruscant',
    planetId: 'mandalore',
    skyboxId: 'gasgiant01',
    cardImage: 'assets/maps/balmorra.jpg',
    defaultShip: 'starfighter',
    modeKind: 'assault',
    groundFloorY: -900,
    repairBayPos: [340, 45, 760],
    forwardRepairPos: [-340, 60, -1080],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0
      { id: 'ic_sh1', name: 'Drydock Shield Generator East', kind: 'imp_shield_gen', pos: [260, 14, -540], scale: 120, hp: 340, radius: 44, stage: 0, armedTurrets: 2 },
      { id: 'ic_tur1', name: 'Outer Gantry Battery', kind: 'turret_4', pos: [-220, 28, -620], scale: 76, hp: 290, radius: 34, stage: 0, armedTurrets: 3 },
      // Stage 1
      { id: 'ic_golan', name: 'Golan II Defense Station', kind: 'golan2', pos: [-260, 40, -1060], scale: 270, hp: 590, radius: 78, stage: 1, armedTurrets: 4 },
      { id: 'ic_tur2', name: 'Drydock Turbolaser Spire', kind: 'turret_8', pos: [190, 32, -1280], scale: 82, hp: 330, radius: 35, stage: 1, armedTurrets: 3 },
      { id: 'ic_cont', name: 'Armored Reactor Supply Barge', kind: 'container_i', pos: [20, 18, -1450], scale: 95, hp: 350, radius: 38, stage: 1, armedTurrets: 2 },
      // Stage 2
      { id: 'ic_immo', name: 'Immobilizer 418 Interdictor', kind: 'immobilizer418', pos: [-290, 74, -1760], scale: 340, hp: 660, radius: 88, stage: 2, armedTurrets: 4 },
      { id: 'ic_vic', name: 'Victory I Star Destroyer', kind: 'victory1', pos: [80, 98, -2110], scale: 430, hp: 860, radius: 108, stage: 2, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'debris05', pos: [-460, 90, -1040], scale: 135, rotY: 0.4 },
      { kind: 'debris07', pos: [470, -40, -1180], scale: 135, rotY: 1.5 },
      { kind: 'isd_debris_mid', pos: [-420, -60, -1620], scale: 165, rotY: 0.9 },
      { kind: 'debris06', pos: [440, 80, -1840], scale: 140, rotY: 2.2 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 6, stageTrigger: 0 },
      { variant: 'tie_interceptor', count: 6, stageTrigger: 1 },
      { variant: 'missile_boat', count: 5, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 260, silverSec: 360, goldKills: 22, silverKills: 14 },
  },
  {
    id: 'rs_taloraan',
    chapterNumber: 9,
    title: 'Raid on Taloraan',
    shortTitle: 'Taloraan',
    series: 'Rogue Squadron / Mission 09',
    planetName: 'Taloraan',
    subtitle: 'Golden Cloud Strata / Tibanna Gas Platforms',
    description:
      'Sweep the upper gas strata of Taloraan across three cloud sectors. Ignite Imperial Tibanna Gas Tankers, shatter cloud-vane flak turrets, and destroy the fortified Golan II Refinery Citadel.',
    accent: '#ffd06e',
    destId: 'cloud_city',
    envPreset: 'cloud_city',
    planetId: 'gaseous01',
    skyboxId: 'gasgiant01',
    cardImage: 'assets/maps/taloraan.jpg',
    defaultShip: 'awing',
    modeKind: 'assault',
    groundFloorY: -360,
    repairBayPos: [-320, 45, 760],
    forwardRepairPos: [300, 62, -1040],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0
      { id: 'tl_gas1', name: 'Tibanna Gas Container 01', kind: 'container_i', pos: [-260, 18, -420], scale: 88, hp: 250, radius: 34, stage: 0, armedTurrets: 1 },
      { id: 'tl_gas2', name: 'Tibanna Gas Container 02', kind: 'container_a', pos: [250, 26, -540], scale: 88, hp: 250, radius: 34, stage: 0, armedTurrets: 1 },
      // Stage 1
      { id: 'tl_tur1', name: 'Cloud Vane Heavy Turret West', kind: 'turret_2big', pos: [-220, 28, -940], scale: 78, hp: 290, radius: 32, stage: 1, armedTurrets: 2 },
      { id: 'tl_tur2', name: 'Cloud Vane Heavy Turret East', kind: 'turret_2big', pos: [220, 34, -1120], scale: 78, hp: 290, radius: 32, stage: 1, armedTurrets: 2 },
      { id: 'tl_gol1', name: 'Golan I Harvester Hub', kind: 'golan1', pos: [-10, 56, -1380], scale: 265, hp: 550, radius: 75, stage: 1, armedTurrets: 4 },
      // Stage 2
      { id: 'tl_gas3', name: 'Superheated Tibanna Reservoir', kind: 'container_i', pos: [-240, 38, -1720], scale: 98, hp: 340, radius: 38, stage: 2, armedTurrets: 2 },
      { id: 'tl_raider', name: 'Cloud Patrol Raider', kind: 'raider_corvette', pos: [260, 74, -1800], scale: 225, hp: 520, radius: 64, stage: 2, armedTurrets: 3 },
      { id: 'tl_gol2', name: 'Golan II Refinery Citadel', kind: 'golan2', pos: [0, 72, -2080], scale: 300, hp: 660, radius: 84, stage: 2, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'spacebeacon', pos: [-320, 15, 760], scale: 45, rotY: 0.2 },
      { kind: 'spacebeacon', pos: [300, 24, -1040], scale: 45, rotY: 1.1 },
      { kind: 'container_a', pos: [-460, -10, -1280], scale: 74, rotY: 0.7 },
    ],
    waves: [
      { variant: 'tie_interceptor', count: 6, stageTrigger: 0 },
      { variant: 'assault_gunboat', count: 5, stageTrigger: 1 },
      { variant: 'tie_interceptor_181', count: 6, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 240, silverSec: 345, goldKills: 22, silverKills: 14 },
  },
  {
    id: 'rs_fest',
    chapterNumber: 10,
    title: 'Escape from Fest',
    shortTitle: 'Fest',
    series: 'Rogue Squadron / Mission 10',
    planetName: 'Fest',
    subtitle: 'Glacial Fortress / Dark Trooper Weapons Lab',
    description:
      'Assail the icy mountain weapons foundry on Fest. Shatter twin Glacial Shield Generators, eliminate armored ridge artillery and cargo convoys, and sink the Arc Hammer production Dreadnought.',
    accent: '#a8e4ff',
    destId: 'hoth',
    envPreset: 'hoth',
    planetId: 'snow01',
    skyboxId: 'snow',
    cardImage: 'assets/maps/hoth.jpg',
    defaultShip: 'bwing',
    modeKind: 'assault',
    groundFloorY: -190,
    repairBayPos: [280, 55, 760],
    forwardRepairPos: [-290, 62, -1060],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0
      { id: 'fs_gen1', name: 'Glacial Shield Generator West', kind: 'imp_shield_gen', pos: [-260, 0, -480], scale: 120, hp: 330, radius: 42, stage: 0, armedTurrets: 2 },
      { id: 'fs_gen2', name: 'Glacial Shield Generator East', kind: 'imp_shield_gen', pos: [260, 0, -560], scale: 120, hp: 330, radius: 42, stage: 0, armedTurrets: 2 },
      // Stage 1
      { id: 'fs_tur1', name: 'Ridge Artillery Emplacement', kind: 'turret_8', pos: [-160, 15, -960], scale: 78, hp: 310, radius: 34, stage: 1, armedTurrets: 3 },
      { id: 'fs_barge', name: 'Dark Trooper Supply Barge', kind: 'atat_barge', pos: [210, 10, -1180], scale: 145, hp: 460, radius: 48, stage: 1, armedTurrets: 2 },
      { id: 'fs_tur2', name: 'Glacier Canyon Flak Spire', kind: 'turret_2big', pos: [-20, 22, -1420], scale: 76, hp: 300, radius: 33, stage: 1, armedTurrets: 3 },
      // Stage 2
      { id: 'fs_lancer', name: 'Foundry Escort Lancer', kind: 'lancer', pos: [-260, 64, -1740], scale: 265, hp: 520, radius: 68, stage: 2, armedTurrets: 4 },
      { id: 'fs_gen3', name: 'Arc Hammer Drydock Shield', kind: 'imp_shield_gen', pos: [240, 12, -1820], scale: 125, hp: 360, radius: 44, stage: 2, armedTurrets: 2 },
      { id: 'fs_arc', name: 'Arc Hammer Production Ship', kind: 'arc_hammer', pos: [0, 86, -2110], scale: 380, hp: 820, radius: 98, stage: 2, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'asteroid_mega', pos: [-540, -60, -760], scale: 190, rotY: 0.6 },
      { kind: 'asteroid_mega', pos: [520, -60, -820], scale: 180, rotY: 2.3 },
      { kind: 'asteroid_mega', pos: [-540, -55, -1580], scale: 210, rotY: 1.4 },
      { kind: 'asteroid_large', pos: [510, -45, -1680], scale: 175, rotY: 0.2 },
    ],
    waves: [
      { variant: 'tie_bomber', count: 6, stageTrigger: 0 },
      { variant: 'tie_interceptor', count: 6, stageTrigger: 1 },
      { variant: 'assault_gunboat', count: 5, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 255, silverSec: 360, goldKills: 22, silverKills: 14 },
  },
  {
    id: 'rs_chandril',
    chapterNumber: 11,
    title: 'Blockade on Chandrila',
    shortTitle: 'Chandrila',
    series: 'Rogue Squadron / Mission 11',
    planetName: 'Chandrila',
    subtitle: 'Hanna City Harbor / Imperial Armored Train & Siege Fleet',
    description:
      'Break the three-layer Imperial siege of Hanna City. Halt armored hover-train supply convoys along the coast, sink screening Lancer frigates, and bring down the Siege Victory Star Destroyer.',
    accent: '#76e8d4',
    destId: 'naboo',
    envPreset: 'naboo',
    planetId: 'terran01',
    skyboxId: 'terran',
    cardImage: 'assets/maps/naboo.jpg',
    defaultShip: 'moldycrow',
    modeKind: 'assault',
    groundFloorY: -220,
    repairBayPos: [-300, 50, 740],
    forwardRepairPos: [300, 60, -1040],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0
      { id: 'ch_tr1', name: 'Siege Hover-Train Car 1', kind: 'container_a', pos: [-220, 8, -420], scale: 84, hp: 250, radius: 34, stage: 0, moveSpeed: 26, patrolRadius: 145 },
      { id: 'ch_tr2', name: 'Siege Hover-Train Car 2', kind: 'container_i', pos: [200, 8, -560], scale: 84, hp: 250, radius: 34, stage: 0, moveSpeed: 26, patrolRadius: 145 },
      // Stage 1
      { id: 'ch_tr3', name: 'Munitions Lead Locomotive', kind: 'atat_barge', pos: [0, 12, -960], scale: 130, hp: 440, radius: 46, stage: 1, armedTurrets: 2, moveSpeed: 24, patrolRadius: 165 },
      { id: 'ch_lancer', name: 'Lancer Anti-Starfighter Frigate', kind: 'lancer', pos: [-210, 66, -1240], scale: 265, hp: 520, radius: 68, stage: 1, armedTurrets: 4 },
      { id: 'ch_tur', name: 'Harbor Siege Flak Tower', kind: 'turret_8', pos: [230, 14, -1380], scale: 78, hp: 320, radius: 34, stage: 1, armedTurrets: 3 },
      // Stage 2
      { id: 'ch_sh', name: 'Siege Command Shield Hub', kind: 'imp_shield_gen', pos: [-240, 18, -1720], scale: 120, hp: 350, radius: 44, stage: 2, armedTurrets: 2 },
      { id: 'ch_vic', name: 'Siege Victory Star Destroyer', kind: 'victory1', pos: [100, 98, -2090], scale: 420, hp: 820, radius: 102, stage: 2, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'spacebeacon', pos: [-300, 15, 740], scale: 42, rotY: 0.4 },
      { kind: 'container_a', pos: [-410, -80, -1100], scale: 68, rotY: 0.8 },
      { kind: 'container_i', pos: [410, -80, -1550], scale: 68, rotY: 2.2 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 6, stageTrigger: 0 },
      { variant: 'tie_bomber', count: 5, stageTrigger: 1 },
      { variant: 'tie_hunter', count: 6, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 250, silverSec: 355, goldKills: 22, silverKills: 14 },
  },
  {
    id: 'rs_mon_calamari',
    chapterNumber: 12,
    title: 'Battle of Calamari',
    shortTitle: 'Mon Calamari',
    series: 'Rogue Squadron / Mission 12',
    planetName: 'Mon Calamari',
    subtitle: 'Dac Sea Orbit / World Devastator Armada',
    description:
      'Defend Mon Calamari against the devouring World Devastator fleet! Smash coastal Shield Relays, destroy escort Silencer dreadnoughts and the Golan III bastion, and bring down Silencer-7.',
    accent: '#5ce0ff',
    destId: 'kamino',
    envPreset: 'kamino',
    planetId: 'oceanic01',
    skyboxId: 'oceaanic',
    cardImage: 'assets/maps/kamino.jpg',
    defaultShip: 'vwing',
    modeKind: 'assault',
    groundFloorY: -240,
    repairBayPos: [320, 55, 780],
    forwardRepairPos: [-320, 68, -1080],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0
      { id: 'mc_tur1', name: 'Outer Furnace Battery West', kind: 'turret_8', pos: [-260, 12, -460], scale: 78, hp: 310, radius: 34, stage: 0, armedTurrets: 3 },
      { id: 'mc_tur2', name: 'Outer Furnace Battery East', kind: 'turret_8', pos: [260, 12, -540], scale: 78, hp: 310, radius: 34, stage: 0, armedTurrets: 3 },
      // Stage 1
      { id: 'mc_dev1', name: 'World Devastator Silencer Alpha', kind: 'arc_hammer', pos: [-270, 62, -1040], scale: 365, hp: 690, radius: 92, stage: 1, armedTurrets: 4 },
      { id: 'mc_gol3', name: 'Devastator Golan III Bastion', kind: 'golan3', pos: [230, 42, -1340], scale: 300, hp: 620, radius: 84, stage: 1, armedTurrets: 4 },
      // Stage 2
      { id: 'mc_sh', name: 'Silencer-7 Shield Projector', kind: 'imp_shield_gen', pos: [-240, 22, -1720], scale: 125, hp: 360, radius: 44, stage: 2, armedTurrets: 2 },
      { id: 'mc_raider', name: 'Armada Screen Raider', kind: 'raider_corvette', pos: [270, 74, -1800], scale: 230, hp: 520, radius: 64, stage: 2, armedTurrets: 3 },
      { id: 'mc_dev2', name: 'World Devastator Silencer-7', kind: 'arc_hammer', pos: [0, 82, -2120], scale: 420, hp: 920, radius: 102, stage: 2, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'turret_2', pos: [-380, -30, -820], scale: 52, rotY: 0.4 },
      { kind: 'turret_2', pos: [380, -30, -820], scale: 52, rotY: -0.4 },
      { kind: 'spacebeacon', pos: [-320, 20, -1080], scale: 42, rotY: 0 },
    ],
    waves: [
      { variant: 'tie_interceptor', count: 6, stageTrigger: 0 },
      { variant: 'tie_hunter', count: 6, stageTrigger: 1 },
      { variant: 'tie_interceptor_royal', count: 6, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 265, silverSec: 365, goldKills: 23, silverKills: 15 },
  },
  {
    id: 'rs_kessel',
    chapterNumber: 13,
    title: 'Prisoners of the Maw',
    shortTitle: 'Kessel / The Maw',
    series: 'Rogue Squadron / Mission 13',
    planetName: 'Kessel Maw',
    subtitle: 'Crimson Asteroid Maw / Detention Fortress Liberation',
    description:
      'Navigate the volatile Maw asteroid cluster beside Kessel across three security cordons. Shatter twin detention shield domes, disable Warden turrets, and collapse the Golan III Warden Citadel.',
    accent: '#ff8e5c',
    destId: 'asteroid_cove',
    envPreset: 'asteroid_cove',
    planetId: 'korriban',
    skyboxId: 'volcanic',
    cardImage: 'assets/maps/asteroid_cove.jpg',
    defaultShip: 'yt1300',
    modeKind: 'assault',
    groundFloorY: -900,
    repairBayPos: [-320, 40, 760],
    forwardRepairPos: [310, 56, -1060],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0
      { id: 'ks_sh1', name: 'Maw Detention Shield East', kind: 'imp_shield_gen', pos: [260, 20, -520], scale: 120, hp: 340, radius: 42, stage: 0, armedTurrets: 2 },
      { id: 'ks_sh2', name: 'Maw Detention Shield West', kind: 'imp_shield_gen', pos: [-260, 25, -620], scale: 120, hp: 340, radius: 42, stage: 0, armedTurrets: 2 },
      // Stage 1
      { id: 'ks_tur1', name: 'Asteroid Turret Battery Alpha', kind: 'turret_4', pos: [-140, 32, -980], scale: 78, hp: 310, radius: 34, stage: 1, armedTurrets: 3 },
      { id: 'ks_gol1', name: 'Golan I Maw Gatekeeper', kind: 'golan1', pos: [180, 44, -1240], scale: 260, hp: 560, radius: 74, stage: 1, armedTurrets: 4 },
      { id: 'ks_cont', name: 'Prisoner Transfer Barge', kind: 'container_a', pos: [-40, 22, -1440], scale: 88, hp: 280, radius: 36, stage: 1, armedTurrets: 2 },
      // Stage 2
      { id: 'ks_immo', name: 'Maw Gravity Blockade Cruiser', kind: 'immobilizer418', pos: [-280, 74, -1740], scale: 330, hp: 640, radius: 86, stage: 2, armedTurrets: 4 },
      { id: 'ks_gol2', name: 'Warden Golan III Fortress', kind: 'golan3', pos: [60, 76, -2090], scale: 330, hp: 780, radius: 90, stage: 2, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'asteroid_mega', pos: [-420, 90, -400], scale: 200, rotY: 0.3 },
      { kind: 'asteroid_large', pos: [410, -70, -500], scale: 170, rotY: 1.4 },
      { kind: 'asteroid_cove', pos: [-480, -80, -1040], scale: 245, rotY: 2.1 },
      { kind: 'asteroid_mega', pos: [470, 80, -1260], scale: 215, rotY: 0.9 },
      { kind: 'asteroid_cove', pos: [450, -60, -1820], scale: 240, rotY: 1.7 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 6, stageTrigger: 0 },
      { variant: 'assault_gunboat', count: 6, stageTrigger: 1 },
      { variant: 'missile_boat', count: 5, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 255, silverSec: 360, goldKills: 22, silverKills: 14 },
  },
  {
    id: 'rs_thyferra',
    chapterNumber: 15,
    title: 'Moff Seerdon Revenge',
    shortTitle: 'Thyferra',
    series: 'Rogue Squadron / Mission 15',
    planetName: 'Thyferra',
    subtitle: 'Bacta Citadel / Seerdon Final Stand',
    description:
      'Storm Moff Seerdon heavily defended Bacta Citadel over Thyferra in the final battle. Shatter outer refinery shields, break the Golan III Citadel bastion, and sink his Victory II Flagship.',
    accent: '#ff7068',
    destId: 'sullust',
    envPreset: 'sullust',
    planetId: 'felucia',
    skyboxId: 'terran',
    cardImage: 'assets/maps/thyferra.jpg',
    defaultShip: 'xj_wing',
    modeKind: 'assault',
    groundFloorY: -220,
    repairBayPos: [300, 50, 760],
    forwardRepairPos: [-320, 65, -1080],
    repairShipKind: 'pelta_phoenix',
    targets: [
      // Stage 0
      { id: 'th_sh1', name: 'Bacta Refinery Shield Dome', kind: 'imp_shield_gen', pos: [-240, 15, -500], scale: 120, hp: 350, radius: 44, stage: 0, armedTurrets: 2 },
      { id: 'th_tur1', name: 'Outer Bacta Citadel Turret', kind: 'turret_2big', pos: [230, 22, -640], scale: 80, hp: 310, radius: 34, stage: 0, armedTurrets: 3 },
      // Stage 1
      { id: 'th_gol', name: 'Seerdon Golan III Citadel', kind: 'golan3', pos: [-160, 58, -1060], scale: 325, hp: 690, radius: 88, stage: 1, armedTurrets: 4 },
      { id: 'th_lancer', name: 'Citadel Screen Lancer Frigate', kind: 'lancer', pos: [240, 66, -1320], scale: 270, hp: 540, radius: 68, stage: 1, armedTurrets: 4 },
      { id: 'th_tur2', name: 'Citadel 8-Barrel Battery', kind: 'turret_8', pos: [-10, 26, -1480], scale: 82, hp: 340, radius: 35, stage: 1, armedTurrets: 3 },
      // Stage 2
      { id: 'th_vic1', name: 'Imperial Escort Victory I', kind: 'victory1', pos: [-300, 88, -1780], scale: 390, hp: 740, radius: 96, stage: 2, armedTurrets: 4 },
      { id: 'th_sh2', name: 'Flagship Orbital Shield Hub', kind: 'imp_shield_gen', pos: [260, 22, -1840], scale: 125, hp: 380, radius: 44, stage: 2, armedTurrets: 2 },
      { id: 'th_vic2', name: 'Moff Seerdon Victory II Flagship', kind: 'victory2', pos: [40, 108, -2140], scale: 450, hp: 950, radius: 112, stage: 2, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'container_a', pos: [-360, 0, -820], scale: 72, rotY: 0.5 },
      { kind: 'container_i', pos: [360, 0, -880], scale: 72, rotY: 1.7 },
      { kind: 'debris05', pos: [-450, 75, -1480], scale: 135, rotY: 0.9 },
      { kind: 'container_a', pos: [420, -15, -1620], scale: 75, rotY: 2.3 },
    ],
    waves: [
      { variant: 'tie_interceptor', count: 6, stageTrigger: 0 },
      { variant: 'assault_gunboat', count: 6, stageTrigger: 1 },
      { variant: 'missile_boat', count: 6, stageTrigger: 2 },
    ],
    medalThresholds: { goldSec: 270, silverSec: 365, goldKills: 24, silverKills: 15 },
  },
  {
    id: 'rs_beggars_canyon',
    chapterNumber: 16,
    title: 'Beggar Canyon Trial',
    shortTitle: 'Beggar Canyon',
    series: 'Rogue Squadron / Bonus Chapter 16',
    planetName: 'Tatooine Canyon',
    subtitle: '4.2 km Slalom Run / 15 Illuminated Arches & TIE Ambushes',
    description:
      'Race the extended 4.2 km Tatooine canyon training course! Thread all 15 illuminated canyon arches (Shift / L1), blast 8 rogue canyon turrets along the gorge, and survive three TIE ambush flights.',
    accent: '#ffda66',
    destId: 'tatooine',
    envPreset: 'tatooine',
    planetId: 'desert01',
    skyboxId: 'desert',
    cardImage: 'assets/maps/tatooine.jpg',
    defaultShip: 'awing',
    modeKind: 'canyon_run',
    groundFloorY: -160,
    repairBayPos: [0, 50, 740],
    forwardRepairPos: [0, 58, -1420],
    repairShipKind: 'spacebeacon',
    targets: [
      // Stage 0 turrets (Gates 1-5)
      { id: 'bc_tur1', name: 'Canyon Gun Turret 01', kind: 'turret_2', pos: [-125, 22, 180], scale: 54, hp: 145, radius: 24, stage: 0, armedTurrets: 1 },
      { id: 'bc_tur2', name: 'Stone Needle Turret 02', kind: 'turret_2', pos: [145, 36, -380], scale: 54, hp: 145, radius: 24, stage: 0, armedTurrets: 1 },
      { id: 'bc_tur3', name: 'Diablo Cut Turret 03', kind: 'turret_4', pos: [-135, 30, -780], scale: 60, hp: 175, radius: 26, stage: 0, armedTurrets: 2 },
      // Stage 1 turrets (Gates 6-10)
      { id: 'bc_tur4', name: 'Red Mesa Flak Turret 04', kind: 'turret_4', pos: [155, 38, -1320], scale: 62, hp: 185, radius: 26, stage: 1, armedTurrets: 2 },
      { id: 'bc_tur5', name: 'Jundland Split Turret 05', kind: 'turret_2big', pos: [-150, 42, -1840], scale: 68, hp: 210, radius: 28, stage: 1, armedTurrets: 2 },
      { id: 'bc_tur6', name: 'Dune Arch Battery 06', kind: 'turret_4', pos: [140, 34, -2340], scale: 64, hp: 195, radius: 28, stage: 1, armedTurrets: 2 },
      // Stage 2 turrets (Gates 11-15)
      { id: 'bc_tur7', name: 'Narrow Gorge Turret 07', kind: 'turret_2big', pos: [-130, 44, -2900], scale: 70, hp: 225, radius: 30, stage: 2, armedTurrets: 2 },
      { id: 'bc_tur8', name: 'Canyon Exit Radar Spire 08', kind: 'turret_8', pos: [85, 52, -3420], scale: 76, hp: 260, radius: 32, stage: 2, armedTurrets: 3 },
    ],
    scenery: [
      { kind: 'asteroid_large', pos: [-260, -20, 120], scale: 165, rotY: 0.2 },
      { kind: 'asteroid_mega', pos: [275, 0, -220], scale: 195, rotY: 1.5 },
      { kind: 'asteroid_large', pos: [-285, 10, -680], scale: 185, rotY: 2.4 },
      { kind: 'asteroid_mega', pos: [280, 15, -1180], scale: 205, rotY: 0.8 },
      { kind: 'asteroid_large', pos: [-290, 12, -1680], scale: 190, rotY: 1.9 },
      { kind: 'asteroid_mega', pos: [285, 18, -2160], scale: 215, rotY: 0.4 },
      { kind: 'asteroid_large', pos: [-295, 16, -2640], scale: 195, rotY: 2.8 },
      { kind: 'asteroid_mega', pos: [280, 20, -3140], scale: 220, rotY: 1.1 },
      { kind: 'asteroid_large', pos: [-270, 22, -3480], scale: 185, rotY: 0.6 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 4, stageTrigger: 0 },
      { variant: 'tie_interceptor', count: 4, stageTrigger: 1 },
      { variant: 'tie_fighter', count: 4, stageTrigger: 2 },
    ],
    gatePositions: [
      [0, 38, 500],
      [-72, 46, 200],
      [92, 54, -100],
      [-105, 42, -400],
      [110, 58, -700],
      [-85, 48, -1000],
      [75, 62, -1300],
      [-115, 44, -1600],
      [120, 64, -1900],
      [-90, 52, -2200],
      [95, 66, -2500],
      [-110, 46, -2800],
      [105, 60, -3100],
      [-60, 52, -3380],
      [0, 68, -3620],
    ],
    medalThresholds: { goldSec: 185, silverSec: 275, goldKills: 18, silverKills: 12 },
  },
];

export function isRogueMissionId(id: string): id is RogueMissionId {
  return ROGUE_MISSIONS.some((m) => m.id === id);
}

export function getRogueMissionSpec(id: RogueMissionId): RogueMissionSpec {
  return ROGUE_MISSIONS.find((m) => m.id === id) ?? ROGUE_MISSIONS[0];
}

const ROGUE_MEDALS_KEY = 'order42_rogue_medals_v1';
const MEDAL_RANK: Record<RogueMedal, number> = { BRONZE: 1, SILVER: 2, GOLD: 3 };

function readMedalMap(): Partial<Record<RogueMissionId, RogueMedal>> {
  try {
    const raw = localStorage.getItem(ROGUE_MEDALS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<Record<RogueMissionId, RogueMedal>>) : {};
  } catch {
    return {};
  }
}

export function getRogueMedal(id: RogueMissionId): RogueMedal | null {
  const m = readMedalMap()[id];
  return m === 'GOLD' || m === 'SILVER' || m === 'BRONZE' ? m : null;
}

export function saveRogueMedal(id: RogueMissionId, medal: RogueMedal): void {
  try {
    const cur = readMedalMap();
    const prev = cur[id];
    if (prev && MEDAL_RANK[prev] >= MEDAL_RANK[medal]) return;
    cur[id] = medal;
    localStorage.setItem(ROGUE_MEDALS_KEY, JSON.stringify(cur));
  } catch {
    // ignore storage errors
  }
}
