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
    subtitle: 'Mos Eisley Spaceport / Probe Droids & AT-AT Barges',
    description:
      'Defend Mos Eisley against the surprise Imperial probe raid. Hunt Imperial Viper Probe Droids, flatten AT-AT Landing Barges on the dunes, and clear TIE squadrons.',
    accent: '#ffc46b',
    destId: 'tatooine',
    envPreset: 'tatooine',
    planetId: 'desert01',
    skyboxId: 'desert',
    cardImage: 'assets/maps/tatooine.jpg',
    defaultShip: 'ywing',
    modeKind: 'assault',
    groundFloorY: -180,
    repairBayPos: [260, 45, 760],
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'me_probe1', name: 'Imperial Probe Alpha', kind: 'droid_probe_og', pos: [-180, 12, -220], scale: 18, hp: 70, radius: 14, moveSpeed: 28, patrolRadius: 120 },
      { id: 'me_probe2', name: 'Imperial Probe Beta', kind: 'droid_probe_og', pos: [160, 18, -320], scale: 18, hp: 70, radius: 14, moveSpeed: 28, patrolRadius: 120 },
      { id: 'me_barge1', name: 'AT-AT Landing Barge 01', kind: 'atat_barge', pos: [-340, -25, -720], scale: 130, hp: 340, radius: 46, armedTurrets: 2 },
      { id: 'me_barge2', name: 'AT-AT Landing Barge 02', kind: 'atat_barge', pos: [340, -25, -880], scale: 130, hp: 340, radius: 46, armedTurrets: 2 },
      { id: 'me_turret1', name: 'Dune Defense Tower', kind: 'turret_4', pos: [0, -15, -1080], scale: 62, hp: 240, radius: 28, armedTurrets: 2 },
    ],
    scenery: [
      { kind: 'container_a', pos: [-90, -110, -450], scale: 52, rotY: 0.4 },
      { kind: 'container_i', pos: [140, -110, -610], scale: 55, rotY: 1.1 },
      { kind: 'spacebeacon', pos: [260, 12, 760], scale: 42, rotY: 0 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 5, stageTrigger: 0 },
      { variant: 'tie_bomber', count: 3, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 135, silverSec: 210, goldKills: 10, silverKills: 6 },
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
      'Break the Imperial ambush over Barkhesh canyons. Destroy Imperial Cargo Containers, collapse defensive Laser Towers, and drive off TIE escorts.',
    accent: '#78e6a8',
    destId: 'nonnah',
    envPreset: 'default',
    planetId: 'terran01',
    skyboxId: 'terran',
    cardImage: 'assets/og/planets/terran01_diff.jpg',
    defaultShip: 'ywing',
    modeKind: 'assault',
    groundFloorY: -200,
    repairBayPos: [-280, 50, 720],
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'bk_cont1', name: 'Imperial Munitions Barge A', kind: 'container_a', pos: [-220, 10, -340], scale: 82, hp: 200, radius: 32, armedTurrets: 1 },
      { id: 'bk_cont2', name: 'Imperial Munitions Barge B', kind: 'container_i', pos: [190, 20, -480], scale: 82, hp: 200, radius: 32, armedTurrets: 1 },
      { id: 'bk_tur1', name: 'Canyon Flak Battery North', kind: 'turret_2big', pos: [-120, -10, -840], scale: 66, hp: 220, radius: 28, armedTurrets: 2 },
      { id: 'bk_tur2', name: 'Canyon Flak Battery South', kind: 'turret_2big', pos: [170, -10, -960], scale: 66, hp: 220, radius: 28, armedTurrets: 2 },
      { id: 'bk_raider', name: 'Imperial Raider Corvette', kind: 'raider_corvette', pos: [0, 75, -1240], scale: 220, hp: 480, radius: 64, armedTurrets: 3 },
    ],
    scenery: [
      { kind: 'asteroid_large', pos: [-480, -40, -640], scale: 140, rotY: 0.9 },
      { kind: 'asteroid_large', pos: [460, -25, -720], scale: 155, rotY: 2.1 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 5, stageTrigger: 0 },
      { variant: 'tie_interceptor', count: 3, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 145, silverSec: 225, goldKills: 10, silverKills: 6 },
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
      'Governor Moff fleeing with stolen Gerrard V treasures! Use your Y-Wing Ion Cannon (L1+R1 or Key R) to disable his 3 fleeing Shuttles intact while shattering Imperial Shield Relays.',
    accent: '#64d8ff',
    destId: 'scarif',
    envPreset: 'scarif',
    planetId: 'oceanic01',
    skyboxId: 'oceaanic',
    cardImage: 'assets/og/planets/oceanic01_diff.jpg',
    defaultShip: 'btlb_ywing',
    modeKind: 'ion_capture',
    groundFloorY: -220,
    repairBayPos: [300, 60, 740],
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'gv_sh1', name: 'Fleeing Treasure Shuttle Alpha', kind: 'container_a', pos: [-260, 48, -460], scale: 76, hp: 160, radius: 34, requiresIon: true, moveSpeed: 32, patrolRadius: 180 },
      { id: 'gv_sh2', name: 'Fleeing Treasure Shuttle Beta', kind: 'container_i', pos: [260, 58, -660], scale: 76, hp: 160, radius: 34, requiresIon: true, moveSpeed: 32, patrolRadius: 180 },
      { id: 'gv_sh3', name: 'Governor Loot Transport', kind: 'atat_barge', pos: [0, 72, -920], scale: 96, hp: 200, radius: 40, requiresIon: true, moveSpeed: 28, patrolRadius: 210 },
      { id: 'gv_gen', name: 'Imperial Jamming Shield Relay', kind: 'imp_shield_gen', pos: [-60, 15, -1140], scale: 115, hp: 310, radius: 42, armedTurrets: 2 },
    ],
    scenery: [
      { kind: 'turret_2', pos: [-380, -30, -820], scale: 48, rotY: 0.4 },
      { kind: 'turret_2', pos: [380, -30, -820], scale: 48, rotY: -0.4 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 5, stageTrigger: 0 },
      { variant: 'tie_bomber', count: 4, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 155, silverSec: 235, goldKills: 10, silverKills: 6 },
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
      'Infiltrate the verdant Jade Moon orbit. Knock out Heavy Shield Generators and orbital Turbolasers, then cripple the Quasar Fire Carrier anchoring the Imperial depot.',
    accent: '#5ee8b6',
    destId: 'corellia',
    envPreset: 'coruscant',
    planetId: 'felucia',
    skyboxId: 'sky_clouds01',
    cardImage: 'assets/og/planets/felucia_diff.jpg',
    defaultShip: 'awing',
    modeKind: 'assault',
    groundFloorY: -900,
    repairBayPos: [-320, 40, 780],
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'jm_sh1', name: 'Orbital Shield Dome West', kind: 'imp_shield_gen', pos: [-310, 20, -520], scale: 115, hp: 280, radius: 42, armedTurrets: 2 },
      { id: 'jm_sh2', name: 'Orbital Shield Dome East', kind: 'imp_shield_gen', pos: [310, 20, -560], scale: 115, hp: 280, radius: 42, armedTurrets: 2 },
      { id: 'jm_tur1', name: 'Heavy 8-Barrel Battery', kind: 'turret_8', pos: [0, 35, -820], scale: 78, hp: 250, radius: 34, armedTurrets: 3 },
      { id: 'jm_quasar', name: 'Quasar Fire Carrier', kind: 'quasar_fire', pos: [0, 80, -1260], scale: 340, hp: 620, radius: 88, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'container_a', pos: [-160, -25, -720], scale: 68, rotY: 0.7 },
      { kind: 'container_i', pos: [160, -25, -740], scale: 68, rotY: 1.9 },
    ],
    waves: [
      { variant: 'tie_interceptor', count: 5, stageTrigger: 0 },
      { variant: 'tie_hunter', count: 4, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 155, silverSec: 235, goldKills: 11, silverKills: 7 },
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
      'Raid the fortified Imperial drydocks above Balmorra. Shatter the Golan II orbital platform and sink the docked Victory I Star Destroyer before launch.',
    accent: '#98c4ff',
    destId: 'coruscant',
    envPreset: 'coruscant',
    planetId: 'mandalore',
    skyboxId: 'gasgiant01',
    cardImage: 'assets/og/planets/mandalore_diff.jpg',
    defaultShip: 'starfighter',
    modeKind: 'assault',
    groundFloorY: -900,
    repairBayPos: [340, 45, 760],
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'ic_golan', name: 'Golan II Defense Station', kind: 'golan2', pos: [-280, 35, -620], scale: 260, hp: 520, radius: 74, armedTurrets: 3 },
      { id: 'ic_sh', name: 'Drydock Shield Generator', kind: 'imp_shield_gen', pos: [260, 10, -680], scale: 120, hp: 310, radius: 42, armedTurrets: 2 },
      { id: 'ic_tur', name: 'Gantry Turbolaser Battery', kind: 'turret_4', pos: [0, 30, -960], scale: 72, hp: 240, radius: 32, armedTurrets: 2 },
      { id: 'ic_vic', name: 'Victory I Star Destroyer', kind: 'victory1', pos: [40, 95, -1380], scale: 420, hp: 740, radius: 105, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'debris05', pos: [-450, 90, -1040], scale: 130, rotY: 0.4 },
      { kind: 'debris07', pos: [460, -40, -1120], scale: 130, rotY: 1.5 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 5, stageTrigger: 0 },
      { variant: 'tie_interceptor', count: 4, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 170, silverSec: 255, goldKills: 11, silverKills: 7 },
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
      'Swoop above the golden gas clouds of Taloraan. Ignite Imperial Tibanna Gas Tankers, silence Golan I sentry turrets, and fend off elite TIE Interceptors.',
    accent: '#ffd06e',
    destId: 'cloud_city',
    envPreset: 'cloud_city',
    planetId: 'gaseous01',
    skyboxId: 'gasgiant01',
    cardImage: 'assets/og/planets/gaseous01_diff.jpg',
    defaultShip: 'awing',
    modeKind: 'assault',
    groundFloorY: -360,
    repairBayPos: [-320, 45, 760],
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'tl_gas1', name: 'Tibanna Gas Container 01', kind: 'container_i', pos: [-260, 15, -420], scale: 86, hp: 190, radius: 34, armedTurrets: 1 },
      { id: 'tl_gas2', name: 'Tibanna Gas Container 02', kind: 'container_i', pos: [250, 22, -520], scale: 86, hp: 190, radius: 34, armedTurrets: 1 },
      { id: 'tl_tur', name: 'Cloud Vane Heavy Turret', kind: 'turret_2big', pos: [-40, 28, -820], scale: 76, hp: 230, radius: 32, armedTurrets: 2 },
      { id: 'tl_golan', name: 'Golan I Refinery Hub', kind: 'golan1', pos: [20, 60, -1220], scale: 260, hp: 520, radius: 74, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'spacebeacon', pos: [-320, 15, 760], scale: 45, rotY: 0.2 },
    ],
    waves: [
      { variant: 'tie_interceptor', count: 6, stageTrigger: 0 },
      { variant: 'assault_gunboat', count: 3, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 145, silverSec: 220, goldKills: 11, silverKills: 7 },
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
      'Break through icy Fest defenses. Destroy Imperial Shield Generators protecting the mountain foundry, then cripple the armored Arc Hammer testbed.',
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
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'fs_gen1', name: 'Glacial Shield Generator West', kind: 'imp_shield_gen', pos: [-260, 0, -480], scale: 120, hp: 290, radius: 42, armedTurrets: 2 },
      { id: 'fs_gen2', name: 'Glacial Shield Generator East', kind: 'imp_shield_gen', pos: [260, 0, -560], scale: 120, hp: 290, radius: 42, armedTurrets: 2 },
      { id: 'fs_tur', name: 'Ridge Artillery Emplacement', kind: 'turret_8', pos: [0, 15, -860], scale: 76, hp: 260, radius: 34, armedTurrets: 3 },
      { id: 'fs_arc', name: 'Arc Hammer Production Ship', kind: 'arc_hammer', pos: [0, 75, -1320], scale: 360, hp: 680, radius: 92, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'asteroid_mega', pos: [-540, -60, -760], scale: 190, rotY: 0.6 },
      { kind: 'asteroid_mega', pos: [520, -60, -820], scale: 180, rotY: 2.3 },
    ],
    waves: [
      { variant: 'tie_bomber', count: 5, stageTrigger: 0 },
      { variant: 'tie_interceptor', count: 4, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 165, silverSec: 250, goldKills: 11, silverKills: 7 },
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
      'Break the Imperial siege of Hanna City. Halt armored Supply Trains carrying siege munitions, sink the Lancer anti-fighter frigate, and drive off the Victory Star Destroyer.',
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
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'ch_tr1', name: 'Siege Hover-Train Car 1', kind: 'container_a', pos: [-220, 5, -420], scale: 82, hp: 190, radius: 34, moveSpeed: 24, patrolRadius: 140 },
      { id: 'ch_tr2', name: 'Siege Hover-Train Car 2', kind: 'container_i', pos: [200, 5, -560], scale: 82, hp: 190, radius: 34, moveSpeed: 24, patrolRadius: 140 },
      { id: 'ch_lancer', name: 'Lancer Anti-Starfighter Frigate', kind: 'lancer', pos: [-140, 65, -900], scale: 260, hp: 460, radius: 68, armedTurrets: 4 },
      { id: 'ch_vic', name: 'Siege Victory Star Destroyer', kind: 'victory1', pos: [120, 95, -1340], scale: 410, hp: 700, radius: 98, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'spacebeacon', pos: [-300, 15, 740], scale: 42, rotY: 0.4 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 5, stageTrigger: 0 },
      { variant: 'tie_bomber', count: 4, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 170, silverSec: 255, goldKills: 11, silverKills: 7 },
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
      'Defend Mon Calamari against Silencer-7 World Devastators! Smash their colossal furnace shields, destroy supporting Golan III bastions, and tear down every devouring dreadnought.',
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
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'mc_dev1', name: 'World Devastator Silencer Alpha', kind: 'arc_hammer', pos: [-300, 50, -680], scale: 360, hp: 620, radius: 90, armedTurrets: 4 },
      { id: 'mc_gol3', name: 'Devastator Shield Core', kind: 'golan3', pos: [0, 35, -960], scale: 300, hp: 560, radius: 82, armedTurrets: 4 },
      { id: 'mc_dev2', name: 'World Devastator Silencer-7', kind: 'arc_hammer', pos: [300, 65, -1340], scale: 400, hp: 720, radius: 96, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'turret_8', pos: [-260, -10, -450], scale: 70, rotY: 0.4 },
      { kind: 'turret_8', pos: [260, -10, -450], scale: 70, rotY: -0.4 },
    ],
    waves: [
      { variant: 'tie_interceptor', count: 5, stageTrigger: 0 },
      { variant: 'tie_hunter', count: 5, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 175, silverSec: 265, goldKills: 12, silverKills: 7 },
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
      'Thread the volatile asteroids of the Maw cluster beside the Spice Mines of Kessel. Collapse Imperial Shield Generators, destroy the Golan II Warden Fortress, and rescue Rogue survivors.',
    accent: '#ff8e5c',
    destId: 'asteroid_cove',
    envPreset: 'asteroid_cove',
    planetId: 'korriban',
    skyboxId: 'volcanic',
    cardImage: 'assets/og/planets/korriban_diff.jpg',
    defaultShip: 'yt1300',
    modeKind: 'assault',
    groundFloorY: -900,
    repairBayPos: [-320, 40, 760],
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'ks_sh1', name: 'Maw Detention Shield East', kind: 'imp_shield_gen', pos: [260, 20, -520], scale: 120, hp: 300, radius: 42, armedTurrets: 2 },
      { id: 'ks_sh2', name: 'Maw Detention Shield West', kind: 'imp_shield_gen', pos: [-260, 25, -620], scale: 120, hp: 300, radius: 42, armedTurrets: 2 },
      { id: 'ks_tur', name: 'Asteroid Turret Battery', kind: 'turret_4', pos: [0, 30, -920], scale: 76, hp: 250, radius: 34, armedTurrets: 3 },
      { id: 'ks_golan', name: 'Warden Golan II Fortress', kind: 'golan2', pos: [0, 70, -1320], scale: 300, hp: 620, radius: 84, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'asteroid_mega', pos: [-420, 90, -400], scale: 200, rotY: 0.3 },
      { kind: 'asteroid_large', pos: [410, -70, -500], scale: 170, rotY: 1.4 },
      { kind: 'asteroid_cove', pos: [-460, -80, -960], scale: 240, rotY: 2.1 },
      { kind: 'asteroid_mega', pos: [450, 80, -1080], scale: 210, rotY: 0.9 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 5, stageTrigger: 0 },
      { variant: 'assault_gunboat', count: 4, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 165, silverSec: 250, goldKills: 11, silverKills: 7 },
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
      'Assault Moff Seerdon fortified Bacta Citadel over Thyferra. Topple his Golan III command bastion, sink the Victory II Star Destroyer, and eliminate elite Assault Gunboats.',
    accent: '#ff7068',
    destId: 'sullust',
    envPreset: 'sullust',
    planetId: 'felucia',
    skyboxId: 'terran',
    cardImage: 'assets/og/planets/felucia_diff.jpg',
    defaultShip: 'xj_wing',
    modeKind: 'assault',
    groundFloorY: -220,
    repairBayPos: [300, 50, 760],
    repairShipKind: 'pelta_phoenix',
    targets: [
      { id: 'th_sh', name: 'Bacta Refinery Shield Dome', kind: 'imp_shield_gen', pos: [-220, 15, -520], scale: 120, hp: 320, radius: 44, armedTurrets: 2 },
      { id: 'th_tur', name: 'Heavy Bacta Citadel Turret', kind: 'turret_2big', pos: [210, 20, -640], scale: 78, hp: 280, radius: 34, armedTurrets: 3 },
      { id: 'th_gol', name: 'Seerdon Golan III Citadel', kind: 'golan3', pos: [-40, 55, -1020], scale: 320, hp: 620, radius: 86, armedTurrets: 4 },
      { id: 'th_vic2', name: 'Victory II Flagship', kind: 'victory2', pos: [60, 100, -1440], scale: 430, hp: 780, radius: 105, armedTurrets: 4 },
    ],
    scenery: [
      { kind: 'container_a', pos: [-340, 0, -820], scale: 70, rotY: 0.5 },
      { kind: 'container_i', pos: [340, 0, -880], scale: 70, rotY: 1.7 },
    ],
    waves: [
      { variant: 'tie_interceptor', count: 5, stageTrigger: 0 },
      { variant: 'assault_gunboat', count: 5, stageTrigger: 1 },
    ],
    medalThresholds: { goldSec: 175, silverSec: 265, goldKills: 12, silverKills: 8 },
  },
  {
    id: 'rs_beggars_canyon',
    chapterNumber: 16,
    title: 'Beggar Canyon Trial',
    shortTitle: 'Beggar Canyon',
    series: 'Rogue Squadron / Bonus Chapter 16',
    planetName: 'Tatooine Canyon',
    subtitle: 'High-Speed Checkpoint Run / Stone Needle Challenge',
    description:
      'Race Luke classic Tatooine training course! Boost through all 7 illuminated canyon arches (Shift / L1) and blast the 4 rogue canyon turret targets for Gold Medal glory.',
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
    repairShipKind: 'spacebeacon',
    targets: [
      { id: 'bc_tur1', name: 'Canyon Gun Turret 01', kind: 'turret_2', pos: [-110, 15, 220], scale: 52, hp: 120, radius: 24, armedTurrets: 1 },
      { id: 'bc_tur2', name: 'Stone Needle Turret 02', kind: 'turret_2', pos: [130, 35, -360], scale: 52, hp: 120, radius: 24, armedTurrets: 1 },
      { id: 'bc_tur3', name: 'Diablo Cut Turret 03', kind: 'turret_4', pos: [-130, 28, -940], scale: 58, hp: 150, radius: 26, armedTurrets: 2 },
      { id: 'bc_tur4', name: 'Canyon Exit Radar Spire', kind: 'turret_2big', pos: [60, 42, -1520], scale: 68, hp: 190, radius: 30, armedTurrets: 2 },
    ],
    scenery: [
      { kind: 'asteroid_large', pos: [-260, -20, 100], scale: 160, rotY: 0.2 },
      { kind: 'asteroid_mega', pos: [270, 0, -180], scale: 190, rotY: 1.5 },
      { kind: 'asteroid_large', pos: [-280, 10, -680], scale: 180, rotY: 2.4 },
      { kind: 'asteroid_mega', pos: [270, 15, -1240], scale: 200, rotY: 0.8 },
    ],
    waves: [
      { variant: 'tie_fighter', count: 3, stageTrigger: 0 },
    ],
    gatePositions: [
      [0, 38, 420],
      [-70, 45, 80],
      [85, 52, -260],
      [-90, 44, -620],
      [95, 55, -980],
      [-45, 42, -1340],
      [0, 62, -1720],
    ],
    medalThresholds: { goldSec: 85, silverSec: 130, goldKills: 6, silverKills: 4 },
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
