import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Game } from '../game';
import type { Bolt } from '../fx/bolts';
import { buildRogueLiteFighterMesh } from '../entities/shipMeshes';
import type { Ship, ShipVariant } from '../vehicles/ship';
import type { SpaceRadarContact, SpaceTarget } from '../world/space';
import { clamp, damp, distPointSeg3, fbm, lerp, mulberry32, smoothstep } from '../core/math';
import { PAD } from '../core/input';
import {
  animateHangarAstromechs,
  buildFotgFighterMesh,
  cloneFotgModel,
  computeParkedShipBounds,
  loadFotgModel,
  populateOpenGalaxyHangarScene,
} from '../entities/fotgModels';
import { getTerrainPhotoUniform } from '../world/terrainTextures';
import { applyPbrSurface } from '../world/pbrMaterials';
import type { HangarBayShipSpec } from './sullust';

export interface JediStarfighterObjective {
  inHangar: boolean;
  launching: boolean;
  stage: number;
  totalStages: number;
  title: string;
  detail: string;
  waypoint: THREE.Vector3 | null;
  completed: boolean;
  failed: boolean;
  failReason: string;
  kills: number;
  deaths?: number;
  objectivesDestroyed: number;
  tothHullPct: number;
  elapsed: number;
}

export const JEDI_HANGAR_SHIPS: HangarBayShipSpec[] = [
  {
    variant: 'delta7',
    code: 'BAY 01',
    name: 'Adi Gallia Delta-7',
    role: 'Jedi Council Interceptor',
    recommended: true,
    weapons: 'Force Reflexes / Force Lightning Storm',
    summary: 'Adi Gallia signature crimson-and-white Aethersprite pairing Jedi combat precognition with chaining Force Lightning.',
    stats: { speed: 92, agility: 98, armor: 68, firepower: 90 },
    padScale: 1.0,
    padY: 1.48,
    camDist: 10.4,
    camHeight: 2.4,
    bayOffX: -76,
    padRadius: 5.2,
  },
  {
    variant: 'delta7b',
    code: 'BAY 02',
    name: 'Anakin Delta-7B Aethersprite',
    role: 'Clone Wars Jedi Interceptor',
    weapons: 'Force Reflexes / Force Lightning / R2-D2',
    summary: 'Anakin Skywalker customized yellow-and-slate Clone Wars Delta-7B with centerline R2-D2 socket and twin heavy cannon pods.',
    stats: { speed: 94, agility: 98, armor: 72, firepower: 93 },
    padScale: 1.0,
    padY: 0.85,
    camDist: 10.0,
    camHeight: 2.3,
    bayOffX: -62,
    padRadius: 5.2,
  },
  {
    variant: 'eta2_obiwan',
    code: 'BAY 03',
    name: 'Obi-Wan Eta-2 Actis',
    role: 'Jedi Master Interceptor',
    weapons: 'Radiator-Foil Boost / R4-P17 Astromech Repair',
    summary: 'Ultra-agile Kuat Actis interceptor with folding S-foil radiator flaps and onboard R4-P17 emergency hull and shield repair.',
    stats: { speed: 94, agility: 99, armor: 76, firepower: 88 },
    padScale: 1.0,
    padY: 1.25,
    camDist: 8.4,
    camHeight: 2.0,
    bayOffX: -48,
    padRadius: 4.6,
  },
  {
    variant: 'eta2_anakin',
    code: 'BAY 04',
    name: 'Anakin Eta-2 Actis',
    role: 'Jedi Knight Interceptor',
    weapons: 'Radiator-Foil Boost / Force Lightning Storm',
    summary: 'Aggressive gold-trimmed Jedi Interceptor with folding radiator flaps and chaining Force Lightning discharge.',
    stats: { speed: 96, agility: 98, armor: 66, firepower: 95 },
    padScale: 1.0,
    padY: 1.25,
    camDist: 8.4,
    camHeight: 2.0,
    bayOffX: -35,
    padRadius: 4.6,
  },
  {
    variant: 'eta2_yoda',
    code: 'BAY 05',
    name: 'Yoda Custom Eta-2',
    role: 'Jedi Grand Master Interceptor',
    weapons: 'Grand Master Reflex / R2-D2 Repair',
    summary: 'Compact green-and-ivory Eta-2 custom-built for Grand Master Yoda with unmatched agility, stronger shielding, and onboard R2-D2 repair.',
    stats: { speed: 96, agility: 100, armor: 80, firepower: 92 },
    padScale: 1.0,
    padY: 1.42,
    camDist: 8.0,
    camHeight: 1.9,
    bayOffX: -22,
    padRadius: 4.4,
  },
  {
    variant: 'n1',
    code: 'BAY 06',
    name: 'Naboo N-1 Starfighter',
    role: 'Royal Security Escort',
    weapons: 'R2 Astromech Repair / Dual Proton Torpedoes',
    summary: 'Sleek chromium-and-gold diplomatic escort fighter with onboard R2 field repairs and twin proton torpedo tubes.',
    stats: { speed: 90, agility: 90, armor: 74, firepower: 86 },
    padScale: 1.0,
    padY: 1.55,
    camDist: 12.2,
    camHeight: 2.8,
    bayOffX: -7,
    padRadius: 6.4,
  },
  {
    variant: 'arc170',
    code: 'BAY 07',
    name: 'ARC-170 Heavy Fighter',
    role: 'Heavy Recon Starfighter',
    weapons: 'S-Foil Boost / Aft Turret / Proton Torpedoes',
    summary: 'Heavily shielded Republic strike craft with folding S-foils, an automatic rear tail gunner, and heavy torpedoes.',
    stats: { speed: 74, agility: 68, armor: 96, firepower: 96 },
    padScale: 1.0,
    padY: 1.95,
    camDist: 19.5,
    camHeight: 4.3,
    bayOffX: 16,
    padRadius: 11.8,
  },
  {
    variant: 'vwing',
    code: 'BAY 08',
    name: 'Alpha-3 Nimbus V-Wing',
    role: 'Republic Fleet Interceptor',
    weapons: 'Afterburner / Cryogenic Heat Sink',
    summary: 'Compact Republic Navy fleet defender with cryogenic weapon heat sinks for uninterrupted rapid-fire dogfighting.',
    stats: { speed: 93, agility: 94, armor: 66, firepower: 84 },
    padScale: 1.0,
    padY: 1.46,
    camDist: 10.2,
    camHeight: 2.4,
    bayOffX: 36,
    padRadius: 5.2,
  },
  {
    variant: 'v19',
    code: 'BAY 09',
    name: 'V-19 Torrent',
    role: 'Clone Tri-Wing Assault Fighter',
    weapons: 'Afterburner / Concussion Missile Salvo',
    summary: 'Slayn & Korpil Republic assault starfighter whose twin outer S-foils and center ventral fin fold upward when landed.',
    stats: { speed: 88, agility: 91, armor: 78, firepower: 90 },
    padScale: 1.0,
    padY: 0.78,
    camDist: 13.8,
    camHeight: 3.4,
    bayOffX: 52,
    padRadius: 6.2,
  },
  {
    variant: 'laat',
    code: 'BAY 10',
    name: 'LAAT/i Coruscant Gunship',
    role: 'Republic Assault Gunship',
    weapons: 'Turbine Boost / Composite Ball-Turret Beam',
    summary: 'Armored Coruscant Guard infantry gunship armed with twin chin antipersonnel cannons and converging wingtip composite laser beams.',
    stats: { speed: 76, agility: 72, armor: 99, firepower: 98 },
    padScale: 1.0,
    padY: 3.25,
    camDist: 21.5,
    camHeight: 5.2,
    bayOffX: 73,
    padRadius: 10.2,
  },
];

type GeonosisEnemyKind =
  | 'jammer_pylon'
  | 'trihexalon_bunker'
  | 'cruiser_node'
  | 'cavik_toth'
  | 'turret'
  | 'probe'
  | 'atst'
  | 'vulture'
  | 'tridroid'
  | 'sabaoth_fighter';

interface GeonosisEnemy {
  id: string;
  kind: GeonosisEnemyKind;
  name: string;
  stageReq: number;
  isObjective: boolean;
  group: THREE.Group;
  pos: THREE.Vector3;
  spawnPos: THREE.Vector3;
  vel: THREE.Vector3;
  hp: number;
  maxHp: number;
  radius: number;
  alive: boolean;
  active: boolean;
  fireCD: number;
  phase: number;
  spinPart?: THREE.Object3D | null;
  atstHead?: THREE.Object3D | null;
  fallT?: number;
  target: SpaceTarget;
}

interface GeonosisWingman {
  name: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  offset: THREE.Vector3;
  fireCD: number;
  boltColor: 'blue' | 'green';
}

interface GeonosisBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  fromAlly: boolean;
}

interface ForceLightningArc {
  line: THREE.Line;
  glowLine: THREE.Line;
  fromShip: boolean;
  fromPos: THREE.Vector3;
  target: GeonosisEnemy;
  life: number;
  maxLife: number;
  seed: number;
}

const START_Z = 1820;
const BASIN_Z = -520;
const DUST_FLOOR_Y = 8.0;

const HANGAR_ORIGIN = new THREE.Vector3(2400, 2650, 3400);
const HANGAR_SHIELD_Z = HANGAR_ORIGIN.z - 38;

const GEONOSIS_GLSL_NOISE = `
  float gnHash2(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }
  float gnNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(gnHash2(i), gnHash2(i + vec2(1.0, 0.0)), f.x),
      mix(gnHash2(i + vec2(0.0, 1.0)), gnHash2(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float gnFbm2(vec2 p) {
    mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * gnNoise2(p);
      p = m * p * 2.03;
      a *= 0.5;
    }
    return v;
  }
`;

export function geonosisCenterX(z: number): number {
  const canyonBlend = smoothstep(-140, 440, z);
  return (Math.sin(z * 0.0039) * 175 + Math.cos(z * 0.0082) * 64) * canyonBlend;
}

export function geonosisHeightAt(x: number, z: number): number {
  const cx = geonosisCenterX(z);
  const dxCanyon = x - cx;
  const basinDist = Math.hypot(x, z - BASIN_Z);

  const inBasin = 1 - smoothstep(190, 460, z);
  if (inBasin > 0.001) {
    // Central Trihexalon Foundry Mesa & Geonosian Hive ring platforms
    const coreMesa = (1 - smoothstep(115, 165, basinDist)) * 14.0;
    let bunkerShelf = 0;
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + 0.42;
      const bx = Math.cos(ang) * 310;
      const bz = BASIN_Z + Math.sin(ang) * 310;
      const d = Math.hypot(x - bx, z - bz);
      bunkerShelf = Math.max(bunkerShelf, (1 - smoothstep(44, 84, d)) * 16.0);
    }

    let rimLift = smoothstep(560, 860, basinDist) * 165;
    const southAng = Math.atan2(x - geonosisCenterX(260), z - 260);
    if (z > BASIN_Z && Math.abs(southAng) < 0.56) {
      rimLift *= smoothstep(0.15, 0.54, Math.abs(southAng));
    }

    const n1 = fbm(x * 0.0048 + 7.4, z * 0.0048 - 3.9, 4);
    const n2 = Math.abs(fbm(x * 0.013 - 2.2, z * 0.013 + 6.7, 4));
    const terraces = Math.floor(clamp(n2 * 5.0, 0, 4)) * 4.5 * smoothstep(420, 720, basinDist);
    const basinH =
      DUST_FLOOR_Y +
      coreMesa +
      bunkerShelf +
      rimLift * (0.72 + 0.48 * n2) +
      n1 * 24 * smoothstep(450, 760, basinDist) +
      terraces;

    if (inBasin >= 0.999) return basinH;
    const canyonH = computeRedSpireCanyonH(x, z, dxCanyon);
    return lerp(canyonH, basinH, inBasin);
  }

  return computeRedSpireCanyonH(x, z, dxCanyon);
}

function computeRedSpireCanyonH(x: number, z: number, dx: number): number {
  const adx = Math.abs(dx);
  const shelf = smoothstep(52, 88, adx) * 20.0;
  const cliff = smoothstep(132, 310, adx) * 185.0;
  const n1 = fbm(x * 0.0055 + 3.1, z * 0.0055 - 5.8, 4);
  const n2 = Math.abs(fbm(x * 0.017 + 8.3, z * 0.017 - 2.6, 3));
  // Stepped sandstone mesa strata
  const strata = Math.round(n2 * 5.0) * 5.6 * smoothstep(72, 215, adx);
  return DUST_FLOOR_Y + shelf + cliff + n1 * 24 * smoothstep(65, 210, adx) + strata;
}

function enhanceGeonosisSandstoneMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => 'geonosis-red-sandstone-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoRock = getTerrainPhotoUniform('tatooine_sandstone');
    shader.uniforms.uPhotoSand = getTerrainPhotoUniform('tatooine_sand');
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGnWorldPos;
        varying vec3 vGnWorldNormal;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vGnWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vGnWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoRock;
        uniform sampler2D uPhotoSand;
        varying vec3 vGnWorldPos;
        varying vec3 vGnWorldNormal;
        ${GEONOSIS_GLSL_NOISE}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 gnN = normalize(vGnWorldNormal);
        vec3 aw = abs(gnN);
        vec2 gUv = (aw.y >= aw.x && aw.y >= aw.z) ? vGnWorldPos.xz : ((aw.x >= aw.z) ? vGnWorldPos.zy : vGnWorldPos.xy);
        mat2 gRot = mat2(0.80, -0.60, 0.60, 0.80);
        vec3 rockPhoto = mix(
          texture2D(uPhotoRock, gUv * 0.036).rgb,
          texture2D(uPhotoRock, (gRot * gUv) * 0.0095 + vec2(0.31, 0.57)).rgb,
          0.36
        );
        vec3 dustPhoto = texture2D(uPhotoSand, vGnWorldPos.xz * 0.042).rgb;

        float gnMacro = gnFbm2(vGnWorldPos.xz * 0.0045);
        float gnMid = gnFbm2(vGnWorldPos.xz * 0.026 + vec2(5.7, -2.4));

        // Wind-carved horizontal Geonosian sedimentary strata bands modulated by photogrammetry rock plates
        float strataCoord = vGnWorldPos.y * 0.175 + gnMacro * 2.8 + gnMid * 0.65;
        float strataBand = sin(strataCoord * 6.28318) * 0.5 + 0.5;
        float creviceAO = smoothstep(0.16, 0.44, strataBand);
        float sharpLedge = smoothstep(0.74, 0.96, strataBand);

        vec3 terracotta = vec3(0.90, 0.44, 0.23);
        vec3 ochreDust  = vec3(1.05, 0.68, 0.38);
        vec3 rustCliff  = vec3(0.42, 0.17, 0.09);

        float flatTop = smoothstep(0.60, 0.90, gnN.y);
        vec3 basePhoto = mix(rockPhoto, dustPhoto, flatTop * 0.68);
        vec3 tint = mix(rustCliff, terracotta, 0.28 + 0.72 * creviceAO);
        tint = mix(tint, ochreDust, flatTop * (0.58 + 0.36 * gnMacro) + sharpLedge * 0.24);
        diffuseColor.rgb = basePhoto * tint;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float gnR = gnNoise2(vGnWorldPos.xz * 0.075);
        roughnessFactor = clamp(0.84 + (gnR - 0.5) * 0.12, 0.72, 0.96);`,
      );
  };
  return mat;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _q1 = new THREE.Quaternion();
const _m4 = new THREE.Matrix4();

export class JediStarfighterMission {
  readonly game: Game;
  readonly group = new THREE.Group();
  private readonly hangarGroup = new THREE.Group();
  readonly worldGroup = new THREE.Group();
  private readonly boltGroup = new THREE.Group();
  private readonly lightningGroup = new THREE.Group();

  active = false;
  completed = false;
  failed = false;
  failReason = '';
  playerVariant: ShipVariant = 'delta7';
  awaitingShipSelect = false;

  onComplete?: () => void;
  onHangarStateChange?: (open: boolean) => void;
  onCancelToMenu?: () => void;

  private phase: 'hangar' | 'hangar_launch' | 'intro' | 'combat' | 'outro' = 'hangar';
  private built = false;
  private hangarBuilt = false;
  private stage = 0;
  private kills = 0;
  private deaths = 0;
  private objectivesDestroyed = 0;
  private elapsed = 0;
  private combatTime = 0;
  private respawnTimer = 0;
  private buzzPodCD = 32;
  private dustAcc = 0;
  private rnd = mulberry32(4202);
  private introT = 0;
  private outroT = 0;
  private outroBlastAcc = 0;
  private outroFinished = false;
  private outroTothPos = new THREE.Vector3();
  private outroShipStart = new THREE.Vector3();
  private outroShipDir = new THREE.Vector3(0, 0, -1);

  // Hangar 3D inspection & launch state
  private hangarIdx = 0;
  private hangarOrbitYaw = 0;
  private hangarOrbitPitch = 0;
  private hangarCamPos = new THREE.Vector3();
  private hangarCamLook = new THREE.Vector3();
  private hangarLaunchT = 0;
  private hangarLaunchStart = new THREE.Vector3();
  private hangarBayPositions: THREE.Vector3[] = [];
  private hangarBayRings: THREE.Mesh[] = [];
  private hangarBayBeams: THREE.Mesh[] = [];
  private hangarBayModels: THREE.Group[] = [];
  private deckCeilingKey: THREE.PointLight;
  private deckWarmBack: THREE.PointLight;
  private hangarSpot: THREE.PointLight;
  private hangarFill: THREE.PointLight;
  private hangarShieldMat: THREE.ShaderMaterial | null = null;

  // Geonosis world & combat entities
  private skyDome: THREE.Mesh | null = null;
  private smokeTimeUniform = { value: 0 };
  private sabaothCruisers: THREE.Group[] = [];
  private readonly corePos = new THREE.Vector3(0, 56, BASIN_Z);
  private enemies: GeonosisEnemy[] = [];
  private wingmen: GeonosisWingman[] = [];
  private bolts: GeonosisBolt[] = [];
  private lightningArcs: ForceLightningArc[] = [];
  private ownedFallbackShips: Partial<Record<ShipVariant, Ship>> = {};
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;

  private readonly enemyBoltGeo = new THREE.CylinderGeometry(0.24, 0.24, 9.2, 6).rotateX(Math.PI / 2);
  private readonly enemyRedMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  private readonly enemyVioletMat = new THREE.MeshBasicMaterial({ color: 0xd85cff });
  private readonly allyBlueMat = new THREE.MeshBasicMaterial({ color: 0x58d8ff });
  private readonly allyGreenMat = new THREE.MeshBasicMaterial({ color: 0x56ff7a });
  private readonly lightningCoreMat = new THREE.LineBasicMaterial({
    color: 0xd6f4ff,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
  });
  private readonly lightningGlowMat = new THREE.LineBasicMaterial({
    color: 0x6c7dff,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
  });

  constructor(game: Game) {
    this.game = game;
    this.group.name = 'JediStarfighterGeonosis';
    this.group.visible = false;
    this.group.add(this.hangarGroup, this.worldGroup);
    this.worldGroup.add(this.boltGroup, this.lightningGroup);
    this.game.scene.add(this.group);

    // Borrow pooled scene-root PointLights (Rule 1 compliant, lowers global NUM_POINT_LIGHTS)
    this.deckCeilingKey = this.game.borrowPointLight(0);
    this.deckWarmBack = this.game.borrowPointLight(1);
    this.hangarSpot = this.game.borrowPointLight(2);
    this.hangarFill = this.game.borrowPointLight(3);
  }

  get inHangar(): boolean {
    return this.active && this.phase === 'hangar';
  }

  get isLaunchingFromHangar(): boolean {
    return this.active && (this.phase === 'hangar_launch' || this.phase === 'intro' || this.phase === 'outro');
  }

  getSelectedHangarIndex(): number {
    return this.hangarIdx;
  }

  getSelectedHangarShip(): HangarBayShipSpec {
    return JEDI_HANGAR_SHIPS[this.hangarIdx] ?? JEDI_HANGAR_SHIPS[0];
  }

  selectHangarDelta(delta: number): HangarBayShipSpec {
    const n = JEDI_HANGAR_SHIPS.length;
    this.hangarIdx = ((this.hangarIdx + delta) % n + n) % n;
    this.hangarOrbitYaw = 0;
    this.hangarOrbitPitch = 0;
    this.playerVariant = JEDI_HANGAR_SHIPS[this.hangarIdx].variant;
    this.syncHangarPadHighlights();
    return this.getSelectedHangarShip();
  }

  selectHangarIndex(idx: number): HangarBayShipSpec {
    const n = JEDI_HANGAR_SHIPS.length;
    this.hangarIdx = ((idx % n) + n) % n;
    this.hangarOrbitYaw = 0;
    this.hangarOrbitPitch = 0;
    this.playerVariant = JEDI_HANGAR_SHIPS[this.hangarIdx].variant;
    this.syncHangarPadHighlights();
    return this.getSelectedHangarShip();
  }

  cancelHangarToMenu(): void {
    if (!this.inHangar) return;
    this.onHangarStateChange?.(false);
    this.onCancelToMenu?.();
  }

  confirmHangarLaunch(): void {
    if (!this.inHangar) return;
    const chosen = this.getSelectedHangarShip();
    this.playerVariant = chosen.variant;
    this.phase = 'hangar_launch';
    this.hangarLaunchT = 0;
    this.onHangarStateChange?.(false);

    if (this.hangarBayModels[this.hangarIdx]) {
      this.hangarBayModels[this.hangarIdx].visible = false;
    }
    const padPos = this.hangarBayPositions[this.hangarIdx] ?? HANGAR_ORIGIN;
    this.hangarLaunchStart.set(padPos.x, HANGAR_ORIGIN.y + chosen.padY, padPos.z);

    const ship = this.getShipForVariant(this.playerVariant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }
    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(
      this.hangarLaunchStart.x,
      this.hangarLaunchStart.y + 0.6,
      this.hangarLaunchStart.z,
      Math.PI,
      48,
    );
    ship.foldWingsForHangar();
    ship.throttle = 0.96;
    this.applyAtmosphere();

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    this.game.input.rumble(220, 0.35, 0.55);
    const curVoice = this.game.audio.getActiveVoiceKey();
    if (!this.game.audio.isVoiceSpeaking() || curVoice === 'hangar_pa_welcome') {
      this.game.audio.playVoice('hangar_pa_launch');
    }
  }

  private getShipForVariant(variant: ShipVariant): Ship {
    let target = this.game.ships.find((s) => s.variant === variant);
    if (!target) {
      target = this.ownedFallbackShips[variant];
      if (!target) {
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

  requestPlayerShipSwitch(): boolean {
    if (!this.active || this.completed || this.failed) return false;
    this.enterHangarPhase();
    return true;
  }

  deployRespawnShip(variant: ShipVariant): void {
    if (!this.active) return;
    this.playerVariant = variant;
    this.awaitingShipSelect = false;
    this.respawnTimer = 0;
    this.phase = 'combat';
    this.hangarGroup.visible = false;
    this.worldGroup.visible = true;

    const ship = this.getShipForVariant(variant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }

    const anchorZ =
      this.stage === 0 ? 1560 :
      this.stage === 1 ? 180 :
      this.stage === 2 ? -60 : -140;
    const rx = geonosisCenterX(anchorZ);
    const ry = Math.max(DUST_FLOOR_Y + 88, geonosisHeightAt(rx, anchorZ) + 76);

    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(rx, ry, anchorZ, Math.PI, 108);

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    this.game.cam.resetUp();
    this.game.cinematic?.setEnvPreset('tatooine');
    this.game.hyperspace?.trigger(1.02, 0.72);
  }

  enter(skipHangar = false, initialVariant: ShipVariant = 'delta7'): void {
    if (this.game.order66?.active) this.game.order66.exit();
    if (this.game.assault?.active) this.game.assault.exit();
    if (this.game.nonnah?.active) this.game.nonnah.exit();
    if (this.game.sullust?.active) this.game.sullust.exit();
    if (this.game.podrace?.active) this.game.podrace.exit();

    if (!this.hangarBuilt) {
      this.buildRepublicHangar();
      this.hangarBuilt = true;
    }
    if (!this.built) {
      this.buildGeonosisWorld();
      this.built = true;
    }

    if (!this.savedSceneBeforeRender) {
      this.savedSceneBeforeRender = this.game.scene.onBeforeRender;
      const prev = this.savedSceneBeforeRender;
      const sceneRef = this.game.scene;
      sceneRef.onBeforeRender = (...args: Parameters<THREE.Scene['onBeforeRender']>) => {
        if (prev) prev.apply(sceneRef, args);
        if (this.active) this.applyAtmosphere();
      };
    }

    const initIdx = JEDI_HANGAR_SHIPS.findIndex((s) => s.variant === initialVariant);
    if (initIdx >= 0) this.hangarIdx = initIdx;
    this.playerVariant = JEDI_HANGAR_SHIPS[this.hangarIdx].variant;

    this.active = true;
    this.completed = false;
    this.failed = false;
    this.failReason = '';
    this.stage = 0;
    this.kills = 0;
    this.deaths = 0;
    this.objectivesDestroyed = 0;
    this.elapsed = 0;
    this.combatTime = 0;
    this.respawnTimer = 0;
    this.introT = 0;
    this.outroT = 0;
    this.outroBlastAcc = 0;
    this.outroFinished = false;
    this.awaitingShipSelect = false;
    this.group.visible = true;

    this.game.setIslandVisible(false);
    this.game.space.group.visible = false;
    this.game.phys.suppressIsland = true;
    this.game.phys.floorOverride = (x, z) =>
      this.phase === 'combat' || this.phase === 'intro' || this.phase === 'outro'
        ? geonosisHeightAt(x, z)
        : HANGAR_ORIGIN.y - 2;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];

    for (const c of this.game.cars) c.group.visible = false;
    for (const h of this.game.hovers) h.group.visible = false;
    for (const f of this.game.enemies.fighters) f.group.visible = false;

    this.clearBolts();
    this.clearLightningArcs();
    this.resetMissionEntities();

    if (skipHangar) {
      this.startGeonosisIntro(this.playerVariant, true);
    } else {
      this.enterHangarPhase();
    }
  }

  private enterHangarPhase(): void {
    this.phase = 'hangar';
    this.hangarLaunchT = 0;
    this.introT = 0;
    this.outroT = 0;
    this.outroBlastAcc = 0;
    this.outroFinished = false;
    this.hangarOrbitYaw = 0;
    this.hangarOrbitPitch = 0;
    this.hangarGroup.visible = true;
    this.worldGroup.visible = false;
    for (let i = 0; i < this.hangarBayModels.length; i++) {
      this.hangarBayModels[i].visible = true;
    }
    this.syncHangarPadHighlights();

    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = false;
    }
    this.game.activeShip = null;
    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'foot';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(HANGAR_ORIGIN);

    this.computeDesiredHangarCamera(_v1, _v2);
    this.hangarCamPos.copy(_v1);
    this.hangarCamLook.copy(_v2);
    this.game.camera.fov = 52;
    this.game.camera.near = 0.1;
    this.game.camera.updateProjectionMatrix();
    this.game.camera.position.copy(this.hangarCamPos);
    this.game.camera.lookAt(this.hangarCamLook);
    this.game.cinematic?.setEnvPreset('hangar');
    this.applyAtmosphere();

    this.onHangarStateChange?.(true);
    if (!this.game.audio.isVoiceSpeaking()) {
      this.game.audio.playVoice('hangar_pa_welcome');
    }
  }

  private startGeonosisIntro(variant: ShipVariant, playHyperspace: boolean): void {
    this.phase = 'intro';
    this.introT = 0;
    this.outroT = 0;
    this.outroBlastAcc = 0;
    this.outroFinished = false;
    this.hangarGroup.visible = false;
    this.worldGroup.visible = true;
    this.onHangarStateChange?.(false);

    const ship = this.getShipForVariant(variant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }
    const introStartZ = START_Z + 280;
    const introStartX = geonosisCenterX(introStartZ);
    const introStartY = Math.max(DUST_FLOOR_Y + 185, geonosisHeightAt(introStartX, introStartZ) + 155);

    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(introStartX, introStartY, introStartZ, Math.PI, 118);
    ship.sfoilTarget = 1;
    ship.boosting = false;

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    for (const wm of this.wingmen) {
      wm.pos.copy(ship.pos).add(wm.offset);
      wm.group.position.copy(wm.pos);
      wm.group.visible = true;
    }

    this.game.cinematic?.setEnvPreset('tatooine');
    this.applyAtmosphere();
    this.game.cam.resetUp();
    if (playHyperspace) {
      this.game.hyperspace?.trigger(0.95, 0.72);
    }
    this.game.hud.toast(
      'GEONOSIS APPROACH -- PENETRATE THE SEPARATIST BLOCKADE & RED SPIRE CANYON!',
      '#ff9858',
    );
  }

  private beginCombatOnGeonosis(variant: ShipVariant, playHyperspace: boolean): void {
    this.phase = 'combat';
    this.hangarGroup.visible = false;
    this.worldGroup.visible = true;
    this.onHangarStateChange?.(false);

    const ship = this.getShipForVariant(variant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }
    const startX = geonosisCenterX(START_Z);
    const startY = Math.max(DUST_FLOOR_Y + 92, geonosisHeightAt(startX, START_Z) + 78);

    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(startX, startY, START_Z, Math.PI, 108);

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    for (const wm of this.wingmen) {
      wm.pos.copy(ship.pos).add(wm.offset);
      wm.group.position.copy(wm.pos);
      wm.group.visible = true;
    }

    this.game.cinematic?.setEnvPreset('tatooine');
    this.applyAtmosphere();
    this.game.cam.resetUp();
    this.game.camera.position.set(startX, startY + 6, START_Z + 20);
    this.game.camera.lookAt(startX, startY - 3, START_Z - 60);
    if (playHyperspace) {
      this.game.hyperspace?.trigger(1.05, 0.75);
    }
    const isJediCraft = variant === 'delta7' || variant === 'delta7b' || variant === 'eta2_anakin' || variant === 'eta2_obiwan' || variant === 'eta2_ahsoka' || variant === 'eta2_mace' || variant === 'eta2_mustafar' || variant === 'eta2_utapau' || variant === 'eta2_yoda';
    this.game.hud.toast(
      isJediCraft
        ? 'Battle of Geonosis - Press E or RB for Force Lightning Storm!'
        : 'Battle of Geonosis - Fly with Captain Nym and clear the Canyon Jammers!',
      '#ff9858',
    );
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    this.completed = false;
    this.failed = false;
    this.phase = 'hangar';
    this.introT = 0;
    this.outroT = 0;
    this.outroBlastAcc = 0;
    this.outroFinished = false;
    this.awaitingShipSelect = false;
    this.respawnTimer = 0;
    this.game.cam.resetUp();
    this.onHangarStateChange?.(false);
    this.game.audio.stopVoice();
    this.group.visible = false;
    this.deckCeilingKey.intensity = 0;
    this.deckWarmBack.intensity = 0;
    this.hangarSpot.intensity = 0;
    this.hangarFill.intensity = 0;
    this.clearBolts();
    this.clearLightningArcs();
    this.game.hyperspace?.cancel();

    if (this.savedSceneBeforeRender) {
      this.game.scene.onBeforeRender = this.savedSceneBeforeRender;
      this.savedSceneBeforeRender = null;
    }

    this.game.phys.suppressIsland = false;
    this.game.phys.floorOverride = null;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.setIslandVisible(true);
    this.game.space.group.visible = true;
    for (const f of this.game.enemies.fighters) f.group.visible = f.alive;
  }

  private applyAtmosphere(): void {
    const scene = this.game.scene;
    if (this.phase === 'hangar' || this.phase === 'hangar_launch') {
      if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x04050a);
      else scene.background.setHex(0x04050a);
      const launchFog = this.phase === 'hangar_launch' ? 0.00008 : 0.00045;
      this.game.setSceneFog(0x070912, launchFog);
      this.deckCeilingKey.color.setHex(0xe4f0ff);
      this.deckCeilingKey.distance = 240;
      this.deckCeilingKey.decay = 0;
      this.deckCeilingKey.position.set(HANGAR_ORIGIN.x, HANGAR_ORIGIN.y + 19, HANGAR_ORIGIN.z + 6);
      this.deckCeilingKey.intensity = 1.25;
      this.deckWarmBack.color.setHex(0xffcf9e);
      this.deckWarmBack.distance = 220;
      this.deckWarmBack.decay = 0;
      this.deckWarmBack.position.set(HANGAR_ORIGIN.x, HANGAR_ORIGIN.y + 15, HANGAR_ORIGIN.z + 38);
      this.deckWarmBack.intensity = 0.85;
      if (this.hangarSpot !== this.deckCeilingKey) {
        this.hangarSpot.color.setHex(0xffe4c4);
        this.hangarSpot.distance = 54;
        this.hangarSpot.decay = 0;
        this.hangarSpot.intensity = 0.85;
      }
      if (this.hangarFill !== this.deckWarmBack) {
        this.hangarFill.color.setHex(0x78c8ff);
        this.hangarFill.distance = 48;
        this.hangarFill.decay = 0;
        this.hangarFill.intensity = 0.45;
      }
      if (this.game.world?.sun) {
        const sun = this.game.world.sun;
        sun.color.setHex(0xfff2e0);
        sun.intensity = 2.15;
        const padPos = this.hangarBayPositions[this.hangarIdx] ?? HANGAR_ORIGIN;
        sun.target.position.copy(padPos);
        // 3/4 overhead-side studio key angle so beveled metallic hull plates & chrome/alloy details gleam crisply
        sun.position.set(padPos.x + 24, padPos.y + 25, padPos.z + 15);
        sun.target.updateMatrixWorld();
        sun.updateMatrixWorld();
      }
      if (this.game.world?.hemi) {
        this.game.world.hemi.color.setHex(0xffdec4);
        this.game.world.hemi.groundColor.setHex(0x2c2530);
        this.game.world.hemi.intensity = 1.08;
      }
      return;
    }

    // Sun-baked Geonosis Red Desert & Golden-Ochre Daylight Atmosphere
    this.deckCeilingKey.intensity = 0;
    this.deckWarmBack.intensity = 0;
    this.hangarSpot.intensity = 0;
    this.hangarFill.intensity = 0;
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0xc97b42);
    else scene.background.setHex(0xc97b42);
    const dens = this.game.isMobileGraphics ? 0.00042 : 0.00032;
    this.game.setSceneFog(0xd68a4e, dens);
    if (this.game.world?.sun) {
      const sun = this.game.world.sun;
      sun.color.setHex(0xffe2ba);
      sun.intensity = this.game.isQualityGraphics ? 3.25 : 2.85;
      const fp = this.game.activeShip?.pos ?? this.game.camera.position;
      sun.target.position.set(Math.round(fp.x), Math.round(fp.y), Math.round(fp.z));
      sun.position.set(sun.target.position.x + 280, sun.target.position.y + 370, sun.target.position.z - 260);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
    }
    if (this.game.world?.hemi) {
      this.game.world.hemi.color.setHex(0xffcc96);
      this.game.world.hemi.groundColor.setHex(0x7c391c);
      this.game.world.hemi.intensity = this.game.isQualityGraphics ? 1.05 : 1.25;
    }
  }

  // ============================================================================
  // 1. 3D Republic Acclamator Assault Ship Forward Hangar Bay
  // ============================================================================

  private makeSpotlightConeTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      const g = ctx.createLinearGradient(0, 0, 0, 128);
      g.addColorStop(0.0, 'rgba(255, 224, 185, 0.58)');
      g.addColorStop(0.55, 'rgba(255, 195, 145, 0.16)');
      g.addColorStop(1.0, 'rgba(255, 175, 120, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 128);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildRepublicHangar(): void {
    const hg = this.hangarGroup;
    const ox = HANGAR_ORIGIN.x;
    const oy = HANGAR_ORIGIN.y;
    const oz = HANGAR_ORIGIN.z;

    const staticArch = new THREE.Group();
    const republicRedMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x8e221e, roughness: 0.46, metalness: 0.34 }),
      'republicArmor',
      { repeatX: 14, repeatY: 1 },
    );
    const stripWarmMat = new THREE.MeshBasicMaterial({ color: 0xffd298 });
    const stripCyanMat = new THREE.MeshBasicMaterial({ color: 0x66e8ff });

    // Republic crimson flight-deck centerline & flush runway LEDs on top of Open-Galaxy Carrier Deck
    const crimsonCenterStripe = new THREE.Mesh(new THREE.BoxGeometry(148, 0.02, 2.2), republicRedMat);
    crimsonCenterStripe.position.set(ox, oy + 0.015, oz - 14.5);
    staticArch.add(crimsonCenterStripe);

    for (let gz = -32; gz <= 24; gz += 6.0) {
      for (const gx of [-60, -30, 0, 30, 60]) {
        const dot = new THREE.Mesh(
          new THREE.BoxGeometry(0.85, 0.04, 0.28),
          gz < -20 ? stripWarmMat : stripCyanMat,
        );
        dot.position.set(ox + gx, oy + 0.025, oz + gz);
        staticArch.add(dot);
      }
    }

    const beamTex = this.makeSpotlightConeTex();
    const beamMat = new THREE.MeshBasicMaterial({
      map: beamTex,
      color: 0xffd7a8,
      transparent: true,
      opacity: 0.12,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const baySpecsForProps: { pos: THREE.Vector3; padRadius: number }[] = [];
    const bayMid = (JEDI_HANGAR_SHIPS.length - 1) * 0.5;
    for (let i = 0; i < JEDI_HANGAR_SHIPS.length; i++) {
      const sp = JEDI_HANGAR_SHIPS[i];
      const padR = sp.padRadius ?? 6.8;
      const bx = ox + (sp.bayOffX ?? (i - bayMid) * 19.0);
      const bz = oz + 6.5 + Math.abs(i - bayMid) * 1.5;
      const bayPos = new THREE.Vector3(bx, oy, bz);
      this.hangarBayPositions.push(bayPos);
      baySpecsForProps.push({ pos: bayPos, padRadius: padR });

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffaa4c,
        transparent: true,
        opacity: i === 0 ? 0.95 : 0.25,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(padR - 0.68, padR - 0.26, 40).rotateX(-Math.PI / 2), ringMat);
      ring.position.set(bx, oy + 0.045, bz);
      hg.add(ring);
      this.hangarBayRings.push(ring);

      const cone = new THREE.Mesh(new THREE.ConeGeometry(Math.max(7.2, padR * 1.05), 24.5, 20, 1, true), beamMat.clone());
      cone.position.set(bx, oy + 12.6, bz);
      hg.add(cone);
      this.hangarBayBeams.push(cone);

      // Authentic FotG / Sketchfab 3D Starfighter parked at true 1:1 canon scale with wings folded & flush deck contact!
      const holder = new THREE.Group();
      const built = buildFotgFighterMesh(sp.variant) ?? buildRogueLiteFighterMesh(sp.variant);
      built.model.scale.setScalar(sp.padScale);
      if (built.foilPivots) {
        for (const fp of built.foilPivots) {
          const ax = fp.axis ?? 'z';
          fp.group.rotation[ax] = fp.closedAngle;
        }
      }
      built.model.traverse((c) => {
        if (c.name === 'gear') c.visible = true;
      });
      for (const pl of built.plumes) pl.visible = false;
      for (const mf of built.muzzleFlashes) mf.visible = false;
      const bounds = computeParkedShipBounds(built.model);
      sp.padY = 0.03 - bounds.minY;
      sp.lookHeight = 0.03 + Math.max(0.85, bounds.size.y * 0.46);
      holder.add(built.model);
      holder.position.set(bx, oy + sp.padY, bz);
      holder.rotation.y = Math.PI;
      hg.add(holder);
      this.hangarBayModels.push(holder);
    }

    this.mergeGroupByMaterial(staticArch);
    hg.add(staticArch);

    // Mount authentic Open-Galaxy 3D Carrier Hangar Hall, Yellow Boarding Ladders, Gantries, Containers & Droids!
    populateOpenGalaxyHangarScene(hg, {
      style: 'republic',
      origin: HANGAR_ORIGIN,
      bays: baySpecsForProps,
    });

    this.deckCeilingKey.position.set(ox, oy + 19, oz + 6);
    this.deckWarmBack.position.set(ox, oy + 15, oz + 38);

    this.hangarShieldMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPulse: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uTime;
        uniform float uPulse;
        void main() {
          vec2 edge = min(vUv, 1.0 - vUv);
          float border = 1.0 - smoothstep(0.0, 0.08, min(edge.x, edge.y));
          float scan = sin(vUv.y * 90.0 - uTime * 3.5) * 0.5 + 0.5;
          vec3 col = mix(vec3(0.20, 0.72, 1.0), vec3(0.75, 0.95, 1.0), border + uPulse * 0.6);
          float alpha = 0.06 + border * 0.38 + scan * 0.025 + uPulse * 0.30;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const shieldPlane = new THREE.Mesh(new THREE.PlaneGeometry(178, 24.5), this.hangarShieldMat);
    shieldPlane.position.set(ox, oy + 12.2, HANGAR_SHIELD_Z);
    hg.add(shieldPlane);

    // 360-degree Deep-Space Starfield Skybox + Colossal 3D Ringed Red Planet Geonosis outside the Acclamator launch aperture!
    const spaceDomeMat = new THREE.ShaderMaterial({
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
        ${GEONOSIS_GLSL_NOISE}
        void main() {
          vec3 d = normalize(vDir);
          vec2 uvA = vec2(atan(d.z, d.x) * 96.0, d.y * 192.0);
          vec2 cell = floor(uvA);
          vec2 f = fract(uvA) - 0.5;
          float rnd = gnHash2(cell);
          float star = smoothstep(0.986, 0.999, rnd) * smoothstep(0.38, 0.04, length(f));
          float neb = gnFbm2(d.xy * 3.2 + vec2(d.z * 1.9, -1.4));
          vec3 base = vec3(0.008, 0.010, 0.022) + vec3(0.048, 0.022, 0.012) * smoothstep(0.42, 0.86, neb);
          vec3 starCol = mix(vec3(0.76, 0.88, 1.0), vec3(1.0, 0.88, 0.72), gnHash2(cell + 23.7));
          gl_FragColor = vec4(base + starCol * star * 1.38, 1.0);
        }
      `,
    });
    const spaceDome = new THREE.Mesh(new THREE.SphereGeometry(2250, 40, 28), spaceDomeMat);
    spaceDome.position.set(ox, oy, HANGAR_SHIELD_Z - 480);
    hg.add(spaceDome);

    const geonosisPlanetMat = new THREE.ShaderMaterial({
      fog: false,
      vertexShader: `
        varying vec3 vObjNorm;
        varying vec3 vWorldNorm;
        varying vec3 vWorldPos;
        void main() {
          vObjNorm = normalize(position);
          vWorldNorm = normalize(mat3(modelMatrix) * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vObjNorm;
        varying vec3 vWorldNorm;
        varying vec3 vWorldPos;
        ${GEONOSIS_GLSL_NOISE}
        void main() {
          vec3 N = normalize(vWorldNorm);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(vec3(-0.56, 0.48, 0.67));
          vec3 p = normalize(vObjNorm);
          vec2 sph = vec2(atan(p.z, p.x) * 2.1, p.y * 3.8);

          float continents = gnFbm2(sph * 2.6 + vec2(0.8, -1.5));
          float canyons = 1.0 - abs(gnFbm2(sph * 6.8 + continents * 1.3) * 2.0 - 1.0);
          float dust = gnFbm2(vec2(sph.x * 2.3 + continents * 0.65, sph.y * 4.4));

          vec3 colRustDark = vec3(0.28, 0.085, 0.035);
          vec3 colTerracotta = vec3(0.68, 0.27, 0.11);
          vec3 colOchreSand = vec3(0.88, 0.56, 0.30);
          vec3 surf = mix(colRustDark, colTerracotta, smoothstep(0.22, 0.72, continents));
          surf = mix(surf, colOchreSand, smoothstep(0.55, 0.88, dust) * 0.55);
          surf *= mix(1.0, 0.52, smoothstep(0.76, 0.96, canyons));

          float ndl = dot(N, L);
          float lit = smoothstep(-0.14, 0.78, ndl);
          vec3 col = surf * (0.04 + 0.96 * lit);

          // Swirling ochre dust storm bands in Geonosis's upper atmosphere
          float stormMask = smoothstep(0.54, 0.84, gnFbm2(vec2(sph.x * 1.9 - 1.2, sph.y * 5.2)));
          col = mix(col, vec3(0.95, 0.68, 0.44) * (0.05 + 0.95 * lit), stormMask * 0.36);

          float rim = pow(1.0 - max(0.0, dot(N, V)), 3.2);
          vec3 rimCol = mix(vec3(0.76, 0.30, 0.10), vec3(1.0, 0.68, 0.38), clamp(ndl * 0.5 + 0.5, 0.0, 1.0));
          col += rimCol * rim * (0.28 + 0.60 * clamp(ndl + 0.35, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const geonosisOrb = new THREE.Mesh(new THREE.SphereGeometry(520, 64, 48), geonosisPlanetMat);
    geonosisOrb.position.set(ox - 28, oy - 165, HANGAR_SHIELD_Z - 800);
    hg.add(geonosisOrb);

    const geonosisLimbMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vWorldNorm;
        varying vec3 vWorldPos;
        void main() {
          vWorldNorm = normalize(mat3(modelMatrix) * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vWorldNorm;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vWorldNorm);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(vec3(-0.56, 0.48, 0.67));
          float mu = clamp(dot(-N, V), 0.0, 1.0);
          float rim = pow(smoothstep(0.0, 0.32, mu), 1.8) * exp(-max(0.0, mu - 0.28) * 7.5);
          float sunSide = smoothstep(-0.35, 0.65, dot(-N, L));
          vec3 col = mix(vec3(0.75, 0.28, 0.08), vec3(1.0, 0.66, 0.36), sunSide);
          gl_FragColor = vec4(col, rim * (0.18 + 0.50 * sunSide));
        }
      `,
    });
    const geonosisLimb = new THREE.Mesh(new THREE.SphereGeometry(546, 48, 36), geonosisLimbMat);
    geonosisLimb.position.copy(geonosisOrb.position);
    hg.add(geonosisLimb);

    // Concentric 3D Geonosian Rocky Asteroid Ring System spanning the horizon!
    const ringGeo = new THREE.RingGeometry(635, 980, 96, 4);
    const ringMat = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vLocal;
        void main() {
          vLocal = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vLocal;
        ${GEONOSIS_GLSL_NOISE}
        void main() {
          float r = length(vLocal.xy);
          float t = clamp((r - 635.0) / (980.0 - 635.0), 0.0, 1.0);
          float bands = sin(t * 68.0) * 0.5 + 0.5;
          float fine = sin(t * 210.0) * 0.5 + 0.5;
          float cassiniGap = smoothstep(0.04, 0.11, abs(t - 0.56));
          float edgeFade = smoothstep(0.0, 0.09, t) * (1.0 - smoothstep(0.88, 1.0, t));
          float grit = gnNoise2(vLocal.xy * 0.09);
          vec3 col = mix(vec3(0.54, 0.34, 0.20), vec3(0.92, 0.72, 0.50), bands * 0.65 + fine * 0.35);
          col *= (0.78 + 0.42 * grit);
          float alpha = edgeFade * cassiniGap * (0.28 + 0.44 * bands) * (0.75 + 0.35 * grit);
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.78));
        }
      `,
    });
    const geonosisRing = new THREE.Mesh(ringGeo, ringMat);
    geonosisRing.position.copy(geonosisOrb.position);
    geonosisRing.rotation.set(1.24, 0.22, -0.28);
    hg.add(geonosisRing);

    // Escorting Republic Venator Star Destroyer in Geonosis high orbit
    const ven = cloneFotgModel('venator');
    if (ven) {
      ven.scale.setScalar(0.32);
      ven.position.set(ox + 155, oy + 22, HANGAR_SHIELD_Z - 380);
      ven.rotation.y = -0.52;
      hg.add(ven);
    }

    // Hangar spot and fill PointLights are mounted permanently at scene root in constructor
  }

  private syncHangarPadHighlights(): void {
    for (let i = 0; i < this.hangarBayRings.length; i++) {
      const sel = i === this.hangarIdx;
      const rMat = this.hangarBayRings[i].material as THREE.MeshBasicMaterial;
      rMat.opacity = sel ? 0.96 : 0.22;
      rMat.color.setHex(sel ? 0xffb24c : 0x4ca8cc);
      const bMat = this.hangarBayBeams[i].material as THREE.MeshBasicMaterial;
      bMat.opacity = sel ? 0.22 : 0.06;
    }
  }

  private computeDesiredHangarCamera(outPos: THREE.Vector3, outLook: THREE.Vector3): void {
    const sp = this.getSelectedHangarShip();
    const padPos = this.hangarBayPositions[this.hangarIdx] ?? HANGAR_ORIGIN;
    const baseYaw = -0.44 + this.hangarOrbitYaw;
    const pitch = 0.16 + this.hangarOrbitPitch;
    const horiz = Math.cos(pitch) * sp.camDist;
    const lookY = sp.lookHeight ?? sp.padY + 0.45;
    outPos.set(
      padPos.x + Math.sin(baseYaw) * horiz,
      padPos.y + lookY + sp.camHeight * 0.55 + Math.sin(pitch) * sp.camDist * 0.55,
      padPos.z - Math.cos(baseYaw) * horiz,
    );
    outLook.set(padPos.x, padPos.y + lookY, padPos.z);
  }

  // ============================================================================
  // 2. Geonosis Red-Spire Canyon, Ringed Sky, Hive Spires & Sabaoth Forces
  // ============================================================================

  private buildGeonosisWorld(): void {
    const wg = this.worldGroup;

    // 1. Sunlit Golden-Ochre Geonosis Sky Dome with Overhead Luminous Planetary Rings & Canyon Rim Mesas
    const skyMat = new THREE.ShaderMaterial({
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
        ${GEONOSIS_GLSL_NOISE}
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.2, 1.0);
          vec3 horizon = vec3(0.94, 0.64, 0.35);
          vec3 midSky  = vec3(0.78, 0.47, 0.24);
          vec3 zenith  = vec3(0.44, 0.23, 0.13);
          vec3 col = h < 0.0
            ? mix(horizon, vec3(0.56, 0.27, 0.14), clamp(-h * 3.5, 0.0, 1.0))
            : mix(horizon, midSky, smoothstep(0.0, 0.38, h));
          if (h > 0.0) {
            col = mix(col, zenith, smoothstep(0.32, 0.92, h));
            vec2 uv = d.xz / (h + 0.22);
            float haze = gnFbm2(uv * 0.72 + vec2(3.1, -1.9));
            col = mix(col, vec3(0.96, 0.74, 0.48), smoothstep(0.42, 0.85, haze) * smoothstep(0.01, 0.28, h) * 0.28);
          }

          // Distant canyon mesa horizon silhouettes
          vec2 hc = normalize(d.xz + vec2(1e-5));
          float mesaN = gnFbm2(hc * 3.8 + vec2(2.4, -3.1));
          float mtnH = 0.022 + step(0.46, mesaN) * 0.056 + step(0.64, mesaN) * 0.038 + gnNoise2(hc * 14.0) * 0.012;
          if (h > -0.04 && h < mtnH) {
            col = mix(vec3(0.58, 0.29, 0.16), horizon, 0.34);
          }

          // Blazing Geonosis sun disc & dusty forward-scattering Mie halo
          vec3 sunDir = normalize(vec3(0.52, 0.58, -0.62));
          float sunCos = max(0.0, dot(d, sunDir));
          col += vec3(1.0, 0.78, 0.48) * pow(sunCos, 7.0) * 0.42;
          col += vec3(1.4, 1.2, 0.90) * smoothstep(0.9965, 0.9994, sunCos);

          // Sweeping overhead Geonosis Orbital Asteroid Ring band!
          vec3 ringNormal = normalize(vec3(-0.30, 0.58, 0.76));
          float planeDist = abs(dot(d, ringNormal));
          if (d.y > 0.03 && planeDist < 0.145) {
            float band = 1.0 - smoothstep(0.01, 0.142, planeDist);
            float riblets = 0.54 + 0.46 * sin(planeDist * 280.0) * cos(planeDist * 130.0);
            float cassiniGap = smoothstep(0.008, 0.024, abs(planeDist - 0.062));
            vec3 ringCol = mix(vec3(0.90, 0.66, 0.42), vec3(1.0, 0.88, 0.68), riblets);
            col = mix(col, ringCol, band * cassiniGap * smoothstep(0.03, 0.22, d.y) * 0.52);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(4800, 32, 20), skyMat);
    this.skyDome.frustumCulled = false;
    wg.add(this.skyDome);

    // 2. High-Detail Procedural Red-Sandstone Geonosis Terrain Mesh
    const width = 2800;
    const length = 4300;
    const segX = this.game.isMobileGraphics ? 110 : 176;
    const segZ = this.game.isMobileGraphics ? 160 : 256;
    const tGeo = new THREE.PlaneGeometry(width, length, segX, segZ);
    tGeo.rotateX(-Math.PI / 2);
    tGeo.translate(0, 0, -140);
    const posAttr = tGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      posAttr.setY(i, geonosisHeightAt(vx, vz));
    }
    tGeo.computeVertexNormals();
    const sandMat = enhanceGeonosisSandstoneMaterial(
      new THREE.MeshStandardMaterial({ color: 0x9c4824, roughness: 0.88, metalness: 0.04 }),
    );
    const terrainMesh = new THREE.Mesh(tGeo, sandMat);
    terrainMesh.receiveShadow = true;
    wg.add(terrainMesh);

    // 3. Merged Static Geonosian Hive Cathedral Spires, Red Rock Hoodoo Arches & Foundry Platforms
    const staticProps = new THREE.Group();
    const hiveMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x7c3419, roughness: 0.86, metalness: 0.08 }),
      'sandstoneAshlar',
      { repeatX: 3, repeatY: 5 },
    );
    const foundrySteelMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x3b383c, roughness: 0.48, metalness: 0.64 }),
      'cisMetal',
      { repeatX: 2, repeatY: 2 },
    );
    const foundryDarkMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x222026, roughness: 0.56, metalness: 0.58 }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const trihexGreenMat = new THREE.MeshBasicMaterial({ color: 0x56ff82 });
    const sabaothAmberMat = new THREE.MeshBasicMaterial({ color: 0xff8238 });

    // Sculpted Sandstone Monolith Cathedral Spires ringing the Foundry Basin & Red Spire Canyon
    const monolithRnd = mulberry32(20020518);
    const addSandstoneMonolith = (sx: number, sy: number, sz: number, baseR: number, height: number, yaw: number) => {
      const tiers: [number, number, number, number, number, number][] = [
        [0.0, 0.28, baseR * 1.18, baseR * 0.88, 0, 0],
        [0.24, 0.32, baseR * 0.88, baseR * 0.60, baseR * 0.12, -baseR * 0.08],
        [0.52, 0.26, baseR * 0.52, baseR * 0.40, -baseR * 0.08, baseR * 0.06],
        [0.74, 0.16, baseR * 0.62, baseR * 0.48, 0, 0],
        [0.86, 0.14, baseR * 0.42, baseR * 0.20, baseR * 0.04, 0],
      ];
      const cY = Math.cos(yaw);
      const sY = Math.sin(yaw);
      for (let ti = 0; ti < tiers.length; ti++) {
        const [yStart, hFrac, rBot, rTop, ox, oz] = tiers[ti];
        const segH = height * hFrac;
        const geo = new THREE.CylinderGeometry(rTop, rBot, segH, 10, 1);
        const pa = geo.attributes.position as THREE.BufferAttribute;
        for (let vi = 0; vi < pa.count; vi++) {
          const px = pa.getX(vi);
          const py = pa.getY(vi);
          const pz = pa.getZ(vi);
          const ang = Math.atan2(pz, px);
          const flute = 0.84 + 0.18 * Math.sin(ang * 5.0 + ti * 1.6 + sx * 0.04) + 0.08 * monolithRnd();
          pa.setXYZ(vi, px * flute, py, pz * flute);
        }
        geo.computeVertexNormals();
        const part = new THREE.Mesh(geo, sandMat);
        part.position.set(
          sx + ox * cY - oz * sY,
          sy + (yStart + hFrac * 0.5) * height,
          sz + ox * sY + oz * cY,
        );
        part.rotation.y = yaw + ti * 0.35;
        staticProps.add(part);
      }
    };

    for (let i = 0; i < 18; i++) {
      const inCanyon = i < 8;
      let sx: number;
      let sz: number;
      if (inCanyon) {
        sz = 1520 - i * 185;
        const side = i % 2 === 0 ? 1 : -1;
        sx = geonosisCenterX(sz) + side * (162 + (i % 3) * 34);
      } else {
        const k = i - 8;
        const ang = (k / 10) * Math.PI * 2 + 0.18;
        const rad = 520 + (k % 2) * 85;
        sx = Math.cos(ang) * rad;
        sz = BASIN_Z + Math.sin(ang) * rad;
      }
      const sy = geonosisHeightAt(sx, sz) - 6;
      const h = 128 + (i % 4) * 36;
      addSandstoneMonolith(sx, sy, sz, 22 + (i % 3) * 5, h, i * 0.85);
    }

    // 3 Colossal Red-Sandstone Natural Canyon Arches spanning over Red Spire Canyon
    const archZList = [1180, 820, 460];
    for (let ai = 0; ai < archZList.length; ai++) {
      const az = archZList[ai];
      const acx = geonosisCenterX(az);
      const dxDz = (geonosisCenterX(az + 20) - geonosisCenterX(az - 20)) / 40;
      const canyonYaw = Math.atan2(dxDz, 1);
      const archGrp = new THREE.Group();
      archGrp.position.set(acx, DUST_FLOOR_Y - 6, az);
      archGrp.rotation.y = canyonYaw;
      const spanHalf = 126;
      const pierH = 132 + (ai % 2) * 14;
      for (const side of [-1, 1]) {
        const pier = new THREE.Mesh(new THREE.CylinderGeometry(20, 34, pierH, 9), sandMat);
        pier.position.set(side * spanHalf, pierH * 0.5, 0);
        archGrp.add(pier);
      }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(spanHalf * 2.15, 24, 34), sandMat);
      bridge.position.set(0, pierH + 6, 0);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(spanHalf * 1.45, 16, 24), sandMat);
      crown.position.set(0, pierH + 22, 0);
      archGrp.add(bridge, crown);
      staticProps.add(archGrp);
    }

    // Central Geonosis Droid Foundry Citadel in the Basin Core
    const baseY = geonosisHeightAt(0, BASIN_Z);
    const foundryBase = new THREE.Mesh(new THREE.CylinderGeometry(64, 78, 22, 12), foundryDarkMat);
    foundryBase.position.set(0, baseY + 9, BASIN_Z);
    const foundryTower = new THREE.Mesh(new THREE.CylinderGeometry(24, 38, 62, 10), hiveMat);
    foundryTower.position.set(0, baseY + 46, BASIN_Z);
    const smokestackCap = new THREE.Mesh(new THREE.CylinderGeometry(26, 26, 5.5, 12), foundrySteelMat);
    smokestackCap.position.set(0, baseY + 76, BASIN_Z);
    staticProps.add(foundryBase, foundryTower, smokestackCap);

    this.mergeGroupByMaterial(staticProps);
    wg.add(staticProps);

    // 2 Distant Burning CIS Lucrehulk Core Ships + Billowing Dark Smoke Plumes overlooking the Northern Basin Rim
    const jsSmokeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTime: this.smokeTimeUniform },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        ${GEONOSIS_GLSL_NOISE}
        void main() {
          float billow = gnFbm2(vec2(vUv.x * 3.2 + vUv.y * 0.5, vUv.y * 4.0 - uTime * 0.24));
          float wEnv = 1.0 - abs(vUv.x - 0.5) * 2.0;
          float widthMask = smoothstep(0.06, 0.74, wEnv + (billow - 0.5) * 0.44);
          float hFade = smoothstep(0.0, 0.09, vUv.y) * smoothstep(1.0, 0.16, vUv.y);
          float a = widthMask * hFade * (0.46 + billow * 0.34);
          if (a < 0.02) discard;
          float ember = exp(-vUv.y * 7.2) * smoothstep(0.32, 0.86, billow);
          vec3 col = mix(vec3(0.11, 0.08, 0.07), vec3(0.24, 0.17, 0.14), billow);
          col += vec3(0.95, 0.42, 0.12) * ember * 0.96;
          gl_FragColor = vec4(col, a);
        }
      `,
    });
    const distCoreSpecs: [number, number, number][] = [
      [-640, BASIN_Z - 320, 62],
      [610, BASIN_Z - 260, 58],
    ];
    for (const [cx, cz, cR] of distCoreSpecs) {
      const cg = new THREE.Group();
      const gy = geonosisHeightAt(cx, cz);
      cg.position.set(cx, gy + cR * 0.72, cz);
      const fb = new THREE.Mesh(new THREE.SphereGeometry(cR, 18, 12), foundrySteelMat);
      cg.add(fb);
      const mountCore = () => {
        const m = cloneFotgModel('core_ship');
        if (!m) return false;
        m.scale.setScalar((cR * 2.15) / 140);
        m.position.y = -cR * 0.85;
        cg.add(m);
        fb.visible = false;
        return true;
      };
      if (!mountCore()) {
        void loadFotgModel('core_ship', this.game.isMobileGraphics)
          .then(() => { mountCore(); })
          .catch(() => {});
      }
      wg.add(cg);

      const sGeo = new THREE.PlaneGeometry(cR * 1.45, 290, 1, 1);
      for (const ry of [0.3, Math.PI * 0.5 + 0.3]) {
        const sm = new THREE.Mesh(sGeo, jsSmokeMat);
        sm.position.set(cx, gy + cR * 1.15 + 145, cz);
        sm.rotation.y = ry;
        wg.add(sm);
      }
    }
    const foundrySmokeGeo = new THREE.PlaneGeometry(62, 240, 1, 1);
    for (const ry of [0.2, Math.PI * 0.5 + 0.2]) {
      const sm = new THREE.Mesh(foundrySmokeGeo, jsSmokeMat);
      sm.position.set(0, baseY + 82 + 120, BASIN_Z);
      sm.rotation.y = ry;
      wg.add(sm);
    }

    // 4. Allied Wingmen: Pirate Captain Nym ("Havoc" Bomber) & Jedi Knight Siri Tachi
    this.wingmen = [];
    const nymGroup = new THREE.Group();
    const builtNym = buildFotgFighterMesh('uwing', true) ?? buildRogueLiteFighterMesh('uwing');
    builtNym.model.scale.setScalar(1.0);
    nymGroup.add(builtNym.model);
    wg.add(nymGroup);
    this.wingmen.push({
      name: 'Captain Nym (Havoc)',
      group: nymGroup,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      offset: new THREE.Vector3(-24, 5, -16),
      fireCD: 0.65,
      boltColor: 'blue',
    });

    const siriGroup = new THREE.Group();
    const builtSiri = buildFotgFighterMesh('delta7', true) ?? buildRogueLiteFighterMesh('delta7');
    builtSiri.model.scale.setScalar(1.0);
    siriGroup.add(builtSiri.model);
    wg.add(siriGroup);
    this.wingmen.push({
      name: 'Jedi Siri Tachi',
      group: siriGroup,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      offset: new THREE.Vector3(24, 7, -20),
      fireCD: 0.80,
      boltColor: 'green',
    });

    // 5. Build All 4 Combat Stages of Enemy Objectives, Cruisers, Walkers & CIS Fighters
    this.enemies = [];
    const addEnemy = (cfg: Omit<GeonosisEnemy, 'pos' | 'vel' | 'alive' | 'active' | 'target'>) => {
      const pos = cfg.spawnPos.clone();
      const vel = new THREE.Vector3();
      let rec!: GeonosisEnemy;
      const target: SpaceTarget = {
        pos: pos.clone(),
        vel,
        radius: cfg.radius,
        alive: true,
        name: cfg.name,
        damage: (dmg: number, hit?: THREE.Vector3) => {
          this.damageEnemy(rec, dmg, true, hit, false);
        },
      };
      rec = {
        ...cfg,
        pos,
        vel,
        alive: true,
        active: cfg.stageReq === 0,
        target,
      };
      this.enemies.push(rec);
      wg.add(cfg.group);
    };

    // ------------------------------------------------------------------------
    // STAGE 1: 4 Sabaoth Canyon Sensor Jammer Pylons + Vulture Droids + AT-STs
    // ------------------------------------------------------------------------
    const jammerZList = [1380, 1020, 660, 320];
    for (let i = 0; i < jammerZList.length; i++) {
      const jz = jammerZList[i];
      const side = i % 2 === 0 ? -1 : 1;
      const jx = geonosisCenterX(jz) + side * 74;
      const jy = geonosisHeightAt(jx, jz);

      const jg = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(8, 10.5, 16, 8), foundryDarkMat);
      base.position.y = 8;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 4.4, 28, 8), foundrySteelMat);
      mast.position.y = 26;
      const dish = new THREE.Mesh(new THREE.OctahedronGeometry(5.2, 1), sabaothAmberMat);
      dish.position.y = 40;
      jg.add(base, mast, dish);
      jg.position.set(jx, jy, jz);

      addEnemy({
        id: `jammer_${i}`,
        kind: 'jammer_pylon',
        name: `Sabaoth Jammer Pylon 0${i + 1}`,
        stageReq: 0,
        isObjective: true,
        group: jg,
        spawnPos: new THREE.Vector3(jx, jy + 26, jz),
        hp: 115,
        maxHp: 115,
        radius: 15.5,
        fireCD: 1.8,
        phase: i * 1.3,
        spinPart: dish,
      });

      // Guarding AT-ST Walker on opposite canyon shelf
      const wx = geonosisCenterX(jz) - side * 68;
      const wy = geonosisHeightAt(wx, jz);
      const walker = this.buildAtStWalker();
      walker.group.position.set(wx, wy, jz);
      addEnemy({
        id: `canyon_atst_${i}`,
        kind: 'atst',
        name: 'Sabaoth Recon Walker',
        stageReq: 0,
        isObjective: false,
        group: walker.group,
        spawnPos: new THREE.Vector3(wx, wy + 5.5, jz),
        hp: 70,
        maxHp: 70,
        radius: 9.5,
        fireCD: 1.5 + i * 0.3,
        phase: i * 1.7,
        atstHead: walker.head,
      });
    }

    // 6 CIS Vulture Droids (white/blue RotS markings) patrolling the Red Spire Canyon
    for (let i = 0; i < 6; i++) {
      const vz = 1320 - i * 195;
      const vx = geonosisCenterX(vz) + (i % 2 === 0 ? -42 : 42);
      const vy = DUST_FLOOR_Y + 92 + (i % 3) * 18;
      const vg = this.buildCisFighterGroup('vulture');
      vg.position.set(vx, vy, vz);
      addEnemy({
        id: `canyon_vulture_${i}`,
        kind: 'vulture',
        name: 'CIS Vulture Droid',
        stageReq: 0,
        isObjective: false,
        group: vg,
        spawnPos: new THREE.Vector3(vx, vy, vz),
        hp: 40,
        maxHp: 40,
        radius: 7.4,
        fireCD: 1.1 + i * 0.2,
        phase: i * 1.15,
      });
    }

    // ------------------------------------------------------------------------
    // STAGE 2: 4 Trihexalon Chemical Munitions Bunkers + CIS Droid Tri-Fighters
    // ------------------------------------------------------------------------
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + 0.42;
      const bx = Math.cos(ang) * 310;
      const bz = BASIN_Z + Math.sin(ang) * 310;
      const by = geonosisHeightAt(bx, bz);

      const bg = new THREE.Group();
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(14, 16.5, 12, 10), foundryDarkMat);
      collar.position.y = 6;
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(12.2, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
        trihexGreenMat,
      );
      dome.position.y = 11.5;
      const ribRing = new THREE.Mesh(new THREE.TorusGeometry(13.2, 1.1, 8, 18).rotateX(Math.PI / 2), foundrySteelMat);
      ribRing.position.y = 12.2;
      bg.add(collar, dome, ribRing);
      bg.position.set(bx, by, bz);

      addEnemy({
        id: `trihex_bunker_${k}`,
        kind: 'trihexalon_bunker',
        name: `Trihexalon Depot 0${k + 1}`,
        stageReq: 1,
        isObjective: true,
        group: bg,
        spawnPos: new THREE.Vector3(bx, by + 13, bz),
        hp: 155,
        maxHp: 155,
        radius: 17.5,
        fireCD: 2.0,
        phase: k * 1.4,
      });
    }

    for (let i = 0; i < 6; i++) {
      const kind: GeonosisEnemyKind = i < 3 ? 'tridroid' : 'vulture';
      const ang = (i / 6) * Math.PI * 2;
      const fx = Math.cos(ang) * 265;
      const fz = BASIN_Z + Math.sin(ang) * 265;
      const fy = DUST_FLOOR_Y + 118 + (i % 3) * 22;
      const fg = this.buildCisFighterGroup(kind);
      fg.position.set(fx, fy, fz);
      addEnemy({
        id: `basin_cis_${i}`,
        kind,
        name: kind === 'tridroid' ? 'CIS Droid Tri-Fighter' : 'Foundry Vulture Droid',
        stageReq: 1,
        isObjective: false,
        group: fg,
        spawnPos: new THREE.Vector3(fx, fy, fz),
        hp: kind === 'tridroid' ? 52 : 42,
        maxHp: kind === 'tridroid' ? 52 : 42,
        radius: 7.5,
        fireCD: 0.95 + i * 0.2,
        phase: i * 1.1,
      });
    }

    // ------------------------------------------------------------------------
    // STAGE 3: 2 Hovering Sabaoth Destroyers (4 Bridge / Shield Array Nodes)
    // ------------------------------------------------------------------------
    this.sabaothCruisers = [];
    const cruiserConfigs: [number, number, number, 'dreadnaught' | 'arquitens', string][] = [
      [-235, 238, BASIN_Z - 140, 'dreadnaught', 'Sabaoth Destroyer Reaver'],
      [245, 258, BASIN_Z - 210, 'arquitens', 'Sabaoth Cruiser Hexer'],
    ];
    for (let c = 0; c < cruiserConfigs.length; c++) {
      const [cx, cy, cz, modelKey, cName] = cruiserConfigs[c];
      const cg = new THREE.Group();
      const mdl = cloneFotgModel(modelKey);
      if (mdl) {
        const box = new THREE.Box3().setFromObject(mdl);
        const span = Math.max(1, box.max.x - box.min.x, box.max.z - box.min.z);
        mdl.scale.setScalar(260 / span);
        cg.add(mdl);
      } else {
        cg.add(new THREE.Mesh(new THREE.BoxGeometry(46, 28, 210), foundrySteelMat));
      }
      cg.position.set(cx, cy, cz);
      cg.rotation.y = c === 0 ? 0.22 : -0.24;
      wg.add(cg);
      this.sabaothCruisers.push(cg);

      // Two destructible Subsystem Arrays per Sabaoth Cruiser (Fore Shield Dome & Aft Command Bridge)
      for (let n = 0; n < 2; n++) {
        const zOff = n === 0 ? 58 : -54;
        const nx = cx + Math.sin(cg.rotation.y) * zOff;
        const nz = cz + Math.cos(cg.rotation.y) * zOff;
        const ny = cy + 20;

        const ng = new THREE.Group();
        const ped = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 7.2, 8, 8), foundryDarkMat);
        const orb = new THREE.Mesh(new THREE.OctahedronGeometry(6.2, 1), sabaothAmberMat);
        orb.position.y = 7.5;
        ng.add(ped, orb);
        ng.position.set(nx, ny, nz);

        addEnemy({
          id: `cruiser_${c}_node_${n}`,
          kind: 'cruiser_node',
          name: `${cName} ${n === 0 ? 'Shield Generator' : 'Bridge Array'}`,
          stageReq: 2,
          isObjective: true,
          group: ng,
          spawnPos: new THREE.Vector3(nx, ny + 6, nz),
          hp: 175,
          maxHp: 175,
          radius: 17.0,
          fireCD: 1.35 + n * 0.4,
          phase: c * 1.8 + n,
          spinPart: orb,
        });
      }
    }

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + 0.3;
      const tx = Math.cos(ang) * 290;
      const tz = BASIN_Z - 170 + Math.sin(ang) * 190;
      const ty = 235 + (i % 2) * 26;
      const tg = this.buildCisFighterGroup('tridroid');
      tg.position.set(tx, ty, tz);
      addEnemy({
        id: `cruiser_tri_${i}`,
        kind: 'tridroid',
        name: 'Orbital Droid Tri-Fighter',
        stageReq: 2,
        isObjective: false,
        group: tg,
        spawnPos: new THREE.Vector3(tx, ty, tz),
        hp: 54,
        maxHp: 54,
        radius: 7.5,
        fireCD: 0.9 + i * 0.2,
        phase: i * 1.5,
      });
    }

    // ------------------------------------------------------------------------
    // STAGE 4: Commander Cavik Toth Flagship Heavy Gunship + Sabaoth Wingmen
    // ------------------------------------------------------------------------
    const tothGroup = new THREE.Group();
    const builtToth = buildFotgFighterMesh('firespray', true) ?? buildRogueLiteFighterMesh('firespray');
    builtToth.model.scale.setScalar(1.0);
    tothGroup.add(builtToth.model);
    tothGroup.position.set(0, 225, BASIN_Z - 260);
    tothGroup.visible = false;
    addEnemy({
      id: 'commander_cavik_toth',
      kind: 'cavik_toth',
      name: 'Commander Cavik Toth',
      stageReq: 3,
      isObjective: true,
      group: tothGroup,
      spawnPos: new THREE.Vector3(0, 225, BASIN_Z - 260),
      hp: 460,
      maxHp: 460,
      radius: 14.5,
      fireCD: 0.72,
      phase: 0.4,
    });

    for (let i = 0; i < 4; i++) {
      const sx = (i - 1.5) * 95;
      const sz = BASIN_Z - 240 - (i % 2) * 55;
      const sy = 205 + i * 14;
      const sg = this.buildCisFighterGroup('sabaoth_fighter');
      sg.position.set(sx, sy, sz);
      sg.visible = false;
      addEnemy({
        id: `sabaoth_guard_${i}`,
        kind: 'sabaoth_fighter',
        name: 'Sabaoth Elite Fighter',
        stageReq: 3,
        isObjective: false,
        group: sg,
        spawnPos: new THREE.Vector3(sx, sy, sz),
        hp: 62,
        maxHp: 62,
        radius: 7.8,
        fireCD: 0.88 + i * 0.2,
        phase: i * 1.4,
      });
    }
  }

  private buildAtStWalker(): { group: THREE.Group; head: THREE.Object3D | null } {
    const g = new THREE.Group();
    const mdl = cloneFotgModel('atst');
    if (mdl) {
      mdl.scale.setScalar(1.05);
      g.add(mdl);
      return { group: g, head: mdl.getObjectByName('Head') ?? null };
    }
    const mat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x625a55, roughness: 0.52, metalness: 0.48 }),
      'cisMetal',
    );
    const cab = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.8, 4.4), mat);
    cab.position.y = 7.4;
    g.add(cab);
    return { group: g, head: cab };
  }

  private buildCisFighterGroup(kind: 'vulture' | 'tridroid' | 'sabaoth_fighter'): THREE.Group {
    const variant: ShipVariant = kind === 'sabaoth_fighter' ? 'nantex' : kind;
    const built =
      (this.game.isMobileGraphics
        ? buildRogueLiteFighterMesh(variant)
        : buildFotgFighterMesh(variant, true)) ?? buildRogueLiteFighterMesh(variant);
    const g = new THREE.Group();
    built.model.scale.setScalar(1.0);
    g.add(built.model);
    return g;
  }

  private mergeGroupByMaterial(root: THREE.Group): void {
    root.updateMatrixWorld(true);
    const invRoot = root.matrixWorld.clone().invert();
    const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const toRemove: THREE.Mesh[] = [];
    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      if (Array.isArray(m.material) || !m.material || !m.geometry) return;
      const rel = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
      const src = m.geometry;
      const g = src.index ? src.toNonIndexed() : src.clone();
      g.applyMatrix4(rel);
      for (const k of Object.keys(g.attributes)) {
        if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      }
      if (!g.attributes.uv) {
        g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      }
      let arr = buckets.get(m.material);
      if (!arr) {
        arr = [];
        buckets.set(m.material, arr);
      }
      arr.push(g);
      toRemove.push(m);
    });
    for (const m of toRemove) m.parent?.remove(m);
    for (const [mat, geos] of buckets.entries()) {
      const mg = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (geos.length > 1) for (const g of geos) g.dispose();
      if (mg) root.add(new THREE.Mesh(mg, mat));
    }
  }

  private resetMissionEntities(): void {
    for (const c of this.sabaothCruisers) c.visible = true;
    for (const e of this.enemies) {
      e.hp = e.maxHp;
      e.alive = true;
      e.target.alive = true;
      e.fallT = undefined;
      e.pos.copy(e.spawnPos);
      e.target.pos.copy(e.spawnPos);
      e.vel.set(0, 0, 0);
      e.active = e.stageReq === 0;
      const hideUntilStage3 = e.stageReq === 3;
      e.group.visible = !hideUntilStage3;
      if (e.kind === 'jammer_pylon') {
        e.group.position.set(e.spawnPos.x, e.spawnPos.y - 26, e.spawnPos.z);
      } else if (e.kind === 'trihexalon_bunker') {
        e.group.position.set(e.spawnPos.x, e.spawnPos.y - 13, e.spawnPos.z);
      } else if (e.kind === 'cruiser_node') {
        e.group.position.set(e.spawnPos.x, e.spawnPos.y - 6, e.spawnPos.z);
      } else if (e.kind === 'atst') {
        e.group.position.set(e.spawnPos.x, e.spawnPos.y - 5.5, e.spawnPos.z);
        e.group.rotation.set(0, 0, 0);
      } else {
        e.group.position.copy(e.spawnPos);
        e.group.quaternion.identity();
      }
    }
  }

  // ============================================================================
  // 3. Adi Gallia Signature Force Power: Chaining Force Lightning Storm
  // ============================================================================

  triggerForceLightning(ship: Ship): boolean {
    if (!this.active || this.phase !== 'combat' || this.completed || this.failed) return false;

    const candidates: { e: GeonosisEnemy; score: number }[] = [];
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      const to = _v1.copy(e.target.pos).sub(ship.pos);
      const d = to.length();
      if (d > 620 || d < 8) continue;
      const dot = to.dot(ship.forward) / d;
      if (dot < 0.28) continue;
      const objBonus = e.isObjective && e.stageReq === this.stage ? 0.35 : 0;
      candidates.push({ e, score: dot * 2.1 - d / 620 + objBonus });
    }

    candidates.sort((a, b) => b.score - a.score);
    const struck = candidates.slice(0, 4).map((c) => c.e);

    // Always emit a dramatic forward Force Lightning discharge, chaining into up to 4 targets if in range!
    const nose = ship.pos.clone().addScaledVector(ship.forward, 4.5);
    this.game.fx.burst(nose, 0x92e8ff, 22, 14, { life: 0.32, gravity: 0 });
    this.game.input.rumble(180, 0.42, 0.65);
    this.game.audio.heavyLaser();

    if (struck.length === 0) {
      // Visual crackling arc straight ahead when no enemy is inside 620 m
      const dummyPos = ship.pos.clone().addScaledVector(ship.forward, 190);
      const fakeTarget: GeonosisEnemy = {
        id: 'arc_air',
        kind: 'probe',
        name: 'Air',
        stageReq: 0,
        isObjective: false,
        group: this.lightningGroup,
        pos: dummyPos,
        spawnPos: dummyPos,
        vel: new THREE.Vector3(),
        hp: 1,
        maxHp: 1,
        radius: 1,
        alive: true,
        active: true,
        fireCD: 1,
        phase: 0,
        target: {
          pos: dummyPos,
          vel: new THREE.Vector3(),
          radius: 1,
          alive: true,
          name: 'Air',
          damage: () => {},
        },
      };
      this.spawnLightningArc(true, nose, fakeTarget, 0.34);
      return true;
    }

    for (let i = 0; i < struck.length; i++) {
      const tgt = struck[i];
      const fromShip = i === 0;
      const origin = fromShip ? nose : struck[i - 1].target.pos.clone();
      this.spawnLightningArc(fromShip, origin, tgt, 0.42);
      const dmg = i === 0 ? 92 : 64;
      this.game.fx.burst(tgt.target.pos, 0x8ad8ff, 20, 12, { life: 0.36, gravity: 0 });
      this.damageEnemy(tgt, dmg, true, tgt.target.pos, true);
    }
    return true;
  }

  private spawnLightningArc(fromShip: boolean, fromPos: THREE.Vector3, target: GeonosisEnemy, maxLife: number): void {
    const segs = 13;
    const pts = new Float32Array((segs + 1) * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    const glowGeo = new THREE.BufferGeometry();
    glowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((segs + 1) * 3), 3));

    const line = new THREE.Line(geo, this.lightningCoreMat);
    const glowLine = new THREE.Line(glowGeo, this.lightningGlowMat);
    line.frustumCulled = false;
    glowLine.frustumCulled = false;
    this.lightningGroup.add(line, glowLine);

    const arc: ForceLightningArc = {
      line,
      glowLine,
      fromShip,
      fromPos: fromPos.clone(),
      target,
      life: maxLife,
      maxLife,
      seed: this.rnd() * 100,
    };
    this.refreshLightningGeometry(arc);
    this.lightningArcs.push(arc);
  }

  private refreshLightningGeometry(arc: ForceLightningArc): void {
    const ship = this.game.activeShip;
    const start =
      arc.fromShip && ship
        ? _v1.copy(ship.pos).addScaledVector(ship.forward, 4.5)
        : _v1.copy(arc.fromPos);
    const end = arc.target.target.pos;
    const segs = 13;
    const span = start.distanceTo(end);
    const jitterAmp = clamp(span * 0.055, 1.5, 11.0);

    const coreAttr = arc.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    const glowAttr = arc.glowLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const env = Math.sin(t * Math.PI);
      const jx = (Math.sin(s * 12.7 + this.elapsed * 58 + arc.seed) + (this.rnd() - 0.5) * 0.8) * jitterAmp * env;
      const jy = (Math.cos(s * 9.3 - this.elapsed * 53 + arc.seed) + (this.rnd() - 0.5) * 0.8) * jitterAmp * env;
      const jz = (Math.sin(s * 7.1 + this.elapsed * 47 - arc.seed) + (this.rnd() - 0.5) * 0.8) * jitterAmp * env;
      const px = lerp(start.x, end.x, t) + jx;
      const py = lerp(start.y, end.y, t) + jy;
      const pz = lerp(start.z, end.z, t) + jz;
      coreAttr.setXYZ(s, px, py, pz);
      glowAttr.setXYZ(s, px + env * 0.45, py - env * 0.35, pz);
    }
    coreAttr.needsUpdate = true;
    glowAttr.needsUpdate = true;
  }

  private updateLightningArcs(dt: number): void {
    for (let i = this.lightningArcs.length - 1; i >= 0; i--) {
      const arc = this.lightningArcs[i];
      arc.life -= dt;
      if (arc.life <= 0) {
        this.lightningGroup.remove(arc.line, arc.glowLine);
        arc.line.geometry.dispose();
        arc.glowLine.geometry.dispose();
        this.lightningArcs.splice(i, 1);
        continue;
      }
      this.refreshLightningGeometry(arc);
    }
  }

  private clearLightningArcs(): void {
    for (const arc of this.lightningArcs) {
      this.lightningGroup.remove(arc.line, arc.glowLine);
      arc.line.geometry.dispose();
      arc.glowLine.geometry.dispose();
    }
    this.lightningArcs.length = 0;
  }

  // ============================================================================
  // 4. Per-Frame Mission Update
  // ============================================================================

  update(dt: number): void {
    if (!this.active) return;
    this.elapsed += dt;
    this.smokeTimeUniform.value += dt;

    if (this.phase === 'hangar') {
      this.updateHangarSelection(dt);
      return;
    }

    if (this.phase === 'hangar_launch') {
      this.updateHangarLaunch(dt);
      return;
    }

    if (this.phase === 'intro') {
      this.updateGeonosisIntro(dt);
      return;
    }

    if (this.phase === 'outro') {
      this.updateVictoryOutro(dt);
      return;
    }

    const ship = this.game.activeShip;
    if (!this.completed && !this.failed) {
      this.combatTime += dt;
      if (ship && ship.state === 'flying' && ship.occupied && ship.buzzDroidTimeLeft <= 0) {
        this.buzzPodCD -= dt;
        if (this.buzzPodCD <= 0) {
          const triNear = this.enemies.find(
            (e) => e.alive && e.active && e.kind === 'tridroid' && e.pos.distanceTo(ship.pos) < 420,
          );
          if (triNear) {
            this.buzzPodCD = 46 + Math.random() * 24;
            const res = ship.receiveBuzzDroids();
            if (res === 'repelled') {
              this.game.hud.notice('Shields repelled Buzz Droids!', '#6ae4ff', 2.2);
            } else {
              const msg = ship.isEta2Interceptor
                ? 'BUZZ DROIDS ON WINGS! HIT BOOST (SHIFT) TO CRUSH WITH S-FOILS!'
                : 'BUZZ DROIDS ON HULL - BOOST / FOLD WINGS TO CRUSH!';
              this.game.hud.toast(msg, '#ffb02e');
            }
          } else {
            this.buzzPodCD = 3.0;
          }
        }
      }
    }

    if (this.skyDome) {
      this.skyDome.position.copy(this.game.camera.position);
    }

    if (ship && this.game.world?.sun) {
      const sun = this.game.world.sun;
      sun.target.position.copy(ship.pos);
      sun.position.set(ship.pos.x + 170, ship.pos.y + 225, ship.pos.z - 150);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
    }

    if (!this.completed && !this.failed && ship && ship.state === 'destroyed') {
      if (!this.awaitingShipSelect) {
        this.respawnTimer += dt;
        if (this.respawnTimer >= 1.5) {
          this.respawnTimer = 0;
          this.deaths++;
          this.awaitingShipSelect = true;
          if (this.game.onJediRespawnReady) {
            this.game.onJediRespawnReady();
          } else {
            this.deployRespawnShip(this.playerVariant);
          }
        }
      }
    }

    if (ship && ship.state === 'flying' && !this.completed && !this.failed) {
      if (Math.abs(ship.pos.x) > 1360 || ship.pos.z > 2050 || ship.pos.z < -2050) {
        _v1.set(-ship.pos.x, 0, BASIN_Z - ship.pos.z).normalize();
        _m4.lookAt(_v2.set(0, 0, 0), _v1.negate(), _up);
        ship.q.slerp(_q1.setFromRotationMatrix(_m4), 1 - Math.exp(-2.4 * dt));
      }

      // Blowing red Geonosian sand motes
      this.dustAcc += dt * (this.game.isMobileGraphics ? 6 : 14);
      while (this.dustAcc >= 1) {
        this.dustAcc -= 1;
        _v3.set(
          ship.pos.x + (this.rnd() - 0.5) * 140,
          Math.max(DUST_FLOOR_Y + 2, ship.pos.y - 28 + (this.rnd() - 0.5) * 48),
          ship.pos.z + (this.rnd() - 0.5) * 140,
        );
        this.game.fx.burst(_v3, 0xd87a42, 1, 5, { life: 0.75, gravity: -2.0, up: 2.5, drag: 0.9 });
      }
    }

    if (ship && ship.state === 'flying') {
      this.updateWingmen(dt, ship.pos, ship.forward);
    }
    this.updateEnemies(dt, ship?.pos ?? this.corePos);
    this.updateBolts(dt);
    this.updateLightningArcs(dt);
    this.evaluateStageProgression();
  }

  private updateHangarSelection(dt: number): void {
    const inp = this.game.input;
    if (inp.mouseDown(0) || inp.mouseDown(2)) {
      this.hangarOrbitYaw = clamp(this.hangarOrbitYaw - inp.mouseDX * 0.004, -0.68, 0.68);
      this.hangarOrbitPitch = clamp(this.hangarOrbitPitch + inp.mouseDY * 0.003, -0.35, 0.55);
    } else if (inp.pad.connected && Math.hypot(inp.pad.rx, inp.pad.ry) > 0.08) {
      this.hangarOrbitYaw = clamp(this.hangarOrbitYaw + inp.pad.rx * 1.45 * dt, -0.68, 0.68);
      this.hangarOrbitPitch = clamp(this.hangarOrbitPitch - inp.pad.ry * 0.95 * dt, -0.35, 0.55);
    }

    if (this.hangarShieldMat) {
      this.hangarShieldMat.uniforms.uTime.value = this.elapsed;
      this.hangarShieldMat.uniforms.uPulse.value = damp(this.hangarShieldMat.uniforms.uPulse.value, 0, 4, dt);
    }
    animateHangarAstromechs(this.hangarGroup, dt);

    this.computeDesiredHangarCamera(_v1, _v2);
    this.hangarCamPos.lerp(_v1, 1 - Math.exp(-6.5 * dt));
    this.hangarCamLook.lerp(_v2, 1 - Math.exp(-8.0 * dt));

    const cam = this.game.camera;
    if (Math.abs(cam.fov - 52) > 0.2) {
      cam.fov = 52;
      cam.updateProjectionMatrix();
    }
    cam.position.copy(this.hangarCamPos);
    cam.lookAt(this.hangarCamLook);

    const bayPos = this.hangarBayPositions[this.hangarIdx] ?? HANGAR_ORIGIN;
    if (this.hangarSpot && this.hangarSpot !== this.deckCeilingKey) {
      this.hangarSpot.position.set(bayPos.x - 3, HANGAR_ORIGIN.y + 9.5, bayPos.z - 5);
    }
    if (this.hangarFill && this.hangarFill !== this.deckWarmBack) {
      this.hangarFill.position.set(bayPos.x + 6, HANGAR_ORIGIN.y + 4.5, bayPos.z + 5);
    }
  }

  private updateHangarLaunch(dt: number): void {
    this.hangarLaunchT += dt;
    const t = this.hangarLaunchT;
    const ship = this.game.activeShip;
    if (!ship) {
      this.beginCombatOnGeonosis(this.playerVariant, true);
      return;
    }

    const lift = smoothstep(0.0, 0.65, t) * 5.2 - smoothstep(1.25, 2.6, t) * 9.5;
    const accelDist = Math.pow(Math.max(0, t - 0.12), 1.95) * 34;
    ship.pos.set(
      lerp(this.hangarLaunchStart.x, HANGAR_ORIGIN.x - 4, smoothstep(0.2, 1.5, t) * 0.48),
      this.hangarLaunchStart.y + 0.6 + lift,
      this.hangarLaunchStart.z - accelDist,
    );
    const divePitch = smoothstep(1.15, 2.55, t) * 0.14;
    ship.q.setFromAxisAngle(_up, Math.PI);
    if (divePitch > 0.0001) {
      _q1.setFromAxisAngle(new THREE.Vector3(1, 0, 0), divePitch);
      ship.q.multiply(_q1);
    }
    ship.speed = 48 + smoothstep(0.1, 2.2, t) * 122;
    // Keep Eta-2 radiator flaps & ARC-170 S-foils folded inside the hangar, then pop open in Geonosis orbit!
    const outsideHangar = ship.pos.z < HANGAR_SHIELD_Z - 6 && t > 0.98;
    ship.sfoilTarget = outsideHangar ? 1 : 0;
    ship.boosting = false;
    ship.throttle = 1.0;
    ship.sync();
    this.game.player.pos.copy(ship.pos);

    if (this.hangarShieldMat) {
      this.hangarShieldMat.uniforms.uTime.value = this.elapsed;
      const shieldCross = 1 - Math.min(1, Math.abs(ship.pos.z - HANGAR_SHIELD_Z) / 8);
      this.hangarShieldMat.uniforms.uPulse.value = shieldCross;
    }
    animateHangarAstromechs(this.hangarGroup, dt);

    const cam = this.game.camera;
    cam.fov = lerp(52, 72, smoothstep(0.0, 1.75, t));
    cam.updateProjectionMatrix();
    const outBlend = smoothstep(0.85, 1.85, t);
    cam.position.set(
      HANGAR_ORIGIN.x + lerp((ship.pos.x - HANGAR_ORIGIN.x) * 0.86, (ship.pos.x - HANGAR_ORIGIN.x) + 1.6, outBlend),
      ship.pos.y + lerp(3.3, 4.4, outBlend),
      Math.min(HANGAR_ORIGIN.z + 22, ship.pos.z + lerp(13.2, 15.2, outBlend)),
    );
    cam.lookAt(
      ship.pos.x - outBlend * 4.5,
      ship.pos.y + lerp(0.6, -5.2, outBlend),
      ship.pos.z - 42,
    );

    if (t >= 2.62 || ship.pos.z < HANGAR_SHIELD_Z - 175) {
      ship.sfoilTarget = 1;
      ship.boosting = false;
      this.startGeonosisIntro(this.playerVariant, true);
    }
  }

  private updateGeonosisIntro(dt: number): void {
    this.introT += dt;
    const ship = this.game.activeShip;
    if (!ship) {
      this.beginCombatOnGeonosis(this.playerVariant, false);
      return;
    }

    const dur = 4.0;
    const p = clamp(this.introT / dur, 0, 1);
    const ease = p * p * (3 - 2 * p);

    const curZ = lerp(START_Z + 280, START_Z, ease);
    const curX = geonosisCenterX(curZ);
    const targetY = Math.max(DUST_FLOOR_Y + 92, geonosisHeightAt(curX, curZ) + 78);
    const startY = Math.max(DUST_FLOOR_Y + 185, geonosisHeightAt(geonosisCenterX(START_Z + 280), START_Z + 280) + 155);
    const curY = lerp(startY, targetY, ease);

    ship.pos.set(curX, curY, curZ);
    const bank = Math.sin(p * Math.PI) * 0.18;
    const divePitch = (1 - ease) * 0.16;
    ship.q.setFromAxisAngle(_up, Math.PI);
    _q1.setFromAxisAngle(_v1.set(1, 0, 0), divePitch);
    ship.q.multiply(_q1);
    _q1.setFromAxisAngle(_v1.set(0, 0, 1), bank);
    ship.q.multiply(_q1);
    ship.speed = lerp(124, 108, ease);
    ship.sfoilTarget = 1;
    ship.boosting = false;
    ship.throttle = 0.85;
    ship.sync();
    this.game.player.pos.copy(ship.pos);

    if (this.skyDome) {
      this.skyDome.position.copy(this.game.camera.position);
    }
    this.updateWingmen(dt, ship.pos, ship.forward);

    // Smoothly sweep camera from a high orbital/spire establishing vantage down behind the player's starfighter
    const cam = this.game.camera;
    cam.fov = lerp(54, 64, ease);
    cam.updateProjectionMatrix();
    const orbitArc = 1 - ease;
    cam.position.set(
      curX + Math.sin(orbitArc * 1.45) * 68 * orbitArc,
      curY + lerp(6.5, 42, orbitArc),
      curZ + lerp(20, -48, orbitArc * orbitArc),
    );
    const lookX = lerp(curX, 0, orbitArc * 0.55);
    const lookY = lerp(curY - 3, 210, orbitArc * 0.72);
    const lookZ = lerp(curZ - 60, BASIN_Z - 140, orbitArc * 0.75);
    cam.up.set(0, 1, 0);
    cam.lookAt(lookX, lookY, lookZ);

    const inp = this.game.input;
    const skipPressed =
      this.introT > 0.65 &&
      (inp.pressed('Space') ||
        inp.pressed('Enter') ||
        inp.pressed('Escape') ||
        inp.padPressed(PAD.A) ||
        inp.padPressed(PAD.START));
    if (this.introT >= dur || skipPressed) {
      this.beginCombatOnGeonosis(this.playerVariant, false);
    }
  }

  private startVictoryOutro(): void {
    this.phase = 'outro';
    this.outroT = 0;
    this.outroBlastAcc = 0;
    this.outroFinished = false;
    this.clearBolts();

    const toth = this.enemies.find((e) => e.kind === 'cavik_toth');
    this.outroTothPos.copy(toth?.pos ?? this.corePos);
    const ship = this.game.activeShip;
    if (ship) {
      this.outroShipStart.copy(ship.pos);
      this.outroShipDir.copy(ship.forward);
      if (this.outroShipDir.lengthSq() < 0.01) this.outroShipDir.set(0, 0, -1);
      else this.outroShipDir.normalize();
      ship.boosting = false;
    } else {
      this.outroShipStart.set(0, 220, BASIN_Z);
      this.outroShipDir.set(0, 0, -1);
    }

    this.game.fx.explosion(this.outroTothPos, 5.2);
    this.game.fx.flash(this.outroTothPos, 0xffaa42, 48, 0.85);
    this.game.fx.burst(this.outroTothPos, 0xff8028, 72, 42, { life: 1.5, gravity: 0, drag: 1.1 });
    this.game.debris?.burst(this.outroTothPos, 18, 2.4, 72);
    this.game.audio.spaceExplosion(2.6, this.outroTothPos);
    this.game.hud.flare('#ffd84f', 0.9, 0.5, 0.46, 0.85);
    this.game.hud.toast('CAVIK TOTH DEFEATED -- SEPARATIST FLAGSHIP DETONATING!', '#70ff98');
    this.game.input.rumble(420, 0.78, 0.94);
  }

  private updateVictoryOutro(dt: number): void {
    this.outroT += dt;
    const dur = 4.5;
    const p = clamp(this.outroT / dur, 0, 1);
    const ease = p * p * (3 - 2 * p);

    // Cascading chain-explosions across Cavik Toth's shattered flagship wreckage (ZERO dynamic lights!)
    this.outroBlastAcc += dt;
    if (this.outroT < 3.65 && this.outroBlastAcc >= 0.24) {
      this.outroBlastAcc = 0;
      _v1.set(
        this.outroTothPos.x + (this.rnd() - 0.5) * 44,
        Math.max(DUST_FLOOR_Y + 24, this.outroTothPos.y - ease * 38 + (this.rnd() - 0.5) * 28),
        this.outroTothPos.z + (this.rnd() - 0.5) * 44,
      );
      this.game.fx.explosion(_v1, 2.4 + this.rnd() * 2.0);
      this.game.fx.flash(_v1, 0xffa842, 28, 0.36);
      this.game.fx.burst(_v1, 0xff7c26, 28, 24, { life: 1.15, gravity: 0, drag: 1.1 });
      if (this.rnd() < 0.5) {
        this.game.debris?.burst(_v1, 5, 1.8, 56);
      }
      if (this.rnd() < 0.65) {
        this.game.audio.spaceExplosion(1.6, _v1);
      }
    }

    const ship = this.game.activeShip;
    if (ship) {
      // Heroic climbing Jedi Victory Flyby arcing past the burning flagship toward the crimson Geonosis sky
      const arcAng = ease * 0.95;
      const flyX = this.outroShipStart.x + Math.sin(arcAng) * 145;
      const flyY = Math.max(DUST_FLOOR_Y + 110, this.outroShipStart.y + ease * 115);
      const flyZ = this.outroShipStart.z - ease * 265;
      _v2.set(flyX - ship.pos.x, flyY - ship.pos.y, flyZ - ship.pos.z);
      if (_v2.lengthSq() > 0.001) {
        _v2.normalize();
        _m4.lookAt(_v1.set(0, 0, 0), _v3.copy(_v2).negate(), _up);
        ship.q.setFromRotationMatrix(_m4);
        _q1.setFromAxisAngle(_v3.set(0, 0, 1), -0.44 * Math.sin(p * Math.PI));
        ship.q.multiply(_q1);
      }
      ship.pos.set(flyX, flyY, flyZ);
      ship.speed = 118;
      ship.sfoilTarget = 1;
      ship.throttle = 0.9;
      ship.sync();
      this.game.player.pos.copy(ship.pos);
      this.updateWingmen(dt, ship.pos, ship.forward);

      const cam = this.game.camera;
      cam.fov = lerp(64, 54, ease);
      cam.updateProjectionMatrix();
      cam.position.set(
        ship.pos.x + lerp(-22, 28, ease),
        ship.pos.y + lerp(8, -5, ease),
        ship.pos.z - lerp(26, 34, ease),
      );
      cam.up.set(0, 1, 0);
      cam.lookAt(
        lerp(this.outroTothPos.x, ship.pos.x, 0.55 + ease * 0.35),
        lerp(this.outroTothPos.y, ship.pos.y, 0.55 + ease * 0.35),
        lerp(this.outroTothPos.z, ship.pos.z, 0.55 + ease * 0.35),
      );
    }

    if (this.skyDome) {
      this.skyDome.position.copy(this.game.camera.position);
    }

    if (this.outroT >= dur && !this.outroFinished) {
      this.outroFinished = true;
      this.completed = true;
      this.phase = 'combat';
      this.game.cam.resetUp();
      this.game.hud.toast('Commander Cavik Toth defeated - Geonosis Landing Zone Secured!', '#70ff98');
      this.onComplete?.();
    }
  }

  private updateWingmen(dt: number, playerPos: THREE.Vector3, playerFwd: THREE.Vector3): void {
    const right = _v1.crossVectors(playerFwd, _up).normalize();
    for (const wm of this.wingmen) {
      const goal = _v2
        .copy(playerPos)
        .addScaledVector(right, wm.offset.x)
        .addScaledVector(_up, wm.offset.y)
        .addScaledVector(playerFwd, wm.offset.z);
      const gFloor = geonosisHeightAt(goal.x, goal.z) + 18;
      if (goal.y < gFloor) goal.y = gFloor;

      wm.pos.lerp(goal, 1 - Math.exp(-3.4 * dt));
      wm.group.position.copy(wm.pos);
      _v3.copy(wm.pos).addScaledVector(playerFwd, 30);
      wm.group.lookAt(_v3);

      wm.fireCD -= dt;
      if (wm.fireCD <= 0) {
        wm.fireCD = 0.68 + this.rnd() * 0.55;
        const tgt = this.bestTarget(wm.pos, playerFwd, 880, 0.32);
        if (tgt) {
          this.spawnMissionBolt(wm.pos, tgt.pos, 430, 8, true, wm.boltColor);
        }
      }
    }
  }

  private updateEnemies(dt: number, playerPos: THREE.Vector3): void {
    for (const e of this.enemies) {
      if (!e.alive) {
        if (e.fallT !== undefined && e.fallT > 0 && e.fallT < 1.2) {
          e.fallT += dt;
          e.group.rotation.z = Math.min(1.38, e.fallT * 1.25);
          e.group.position.y -= dt * 2.2;
        }
        continue;
      }
      if (!e.active) continue;

      if (e.spinPart) {
        e.spinPart.rotation.y += dt * 1.8;
      }

      if (e.kind === 'jammer_pylon' || e.kind === 'trihexalon_bunker') {
        continue;
      }

      if (e.kind === 'cruiser_node' || e.kind === 'atst' || e.kind === 'turret') {
        const d = e.target.pos.distanceTo(playerPos);
        if (e.kind === 'atst' && e.atstHead) {
          const yaw = Math.atan2(playerPos.x - e.pos.x, playerPos.z - e.pos.z) - e.group.rotation.y;
          e.atstHead.rotation.y = clamp(yaw, -1.2, 1.2);
        }
        if (d < 920) {
          e.fireCD -= dt;
          if (e.fireCD <= 0) {
            e.fireCD = e.kind === 'cruiser_node' ? 1.20 : 1.65;
            this.spawnMissionBolt(e.target.pos, playerPos, 330, e.kind === 'cruiser_node' ? 7 : 5, false, 'blue');
          }
        }
        continue;
      }

      // Airborne CIS Vulture Droids, Droid Tri-Fighters, Sabaoth Fighters & Commander Cavik Toth!
      const anchor =
        this.stage === 0 ? playerPos :
        this.stage >= 2 ? _v1.set(0, 230, BASIN_Z - 180) :
        this.corePos;
      const isToth = e.kind === 'cavik_toth';
      const orbitR = isToth ? 155 : e.kind === 'tridroid' ? 175 : 205;
      const rate = isToth ? 0.56 : e.kind === 'tridroid' ? 0.64 : 0.48;
      const ang = this.elapsed * rate + e.phase;
      const desired = _v2.set(
        lerp(anchor.x, playerPos.x, isToth ? 0.62 : 0.48) + Math.cos(ang) * orbitR,
        Math.max(DUST_FLOOR_Y + 68, lerp(anchor.y, playerPos.y, 0.56) + Math.sin(ang * 1.6) * 32),
        lerp(anchor.z, playerPos.z, isToth ? 0.62 : 0.48) + Math.sin(ang) * orbitR,
      );
      const gH = geonosisHeightAt(desired.x, desired.z) + 34;
      if (desired.y < gH) desired.y = gH;

      _v3.copy(desired).sub(e.pos);
      const spd = isToth ? 114 : e.kind === 'tridroid' ? 118 : 102;
      if (_v3.lengthSq() > 1) _v3.normalize().multiplyScalar(spd);
      e.vel.lerp(_v3, 1 - Math.exp(-2.5 * dt));
      e.pos.addScaledVector(e.vel, dt);
      e.target.pos.copy(e.pos);
      e.group.position.copy(e.pos);
      if (e.vel.lengthSq() > 4) {
        e.group.lookAt(_v1.copy(e.pos).add(e.vel));
      }

      const dPlayer = e.pos.distanceTo(playerPos);
      if (dPlayer < 760) {
        e.fireCD -= dt;
        if (e.fireCD <= 0) {
          e.fireCD = isToth ? 0.72 : e.kind === 'tridroid' ? 0.98 : 1.32 + this.rnd() * 0.45;
          _v1.copy(e.vel).normalize();
          const toP = _v2.copy(playerPos).sub(e.pos).normalize();
          if (_v1.dot(toP) > (isToth ? 0.18 : 0.32)) {
            this.spawnMissionBolt(e.pos, playerPos, 370, isToth ? 7.5 : 5.0, false, 'blue');
          }
        }
      }
    }
  }

  private spawnMissionBolt(
    from: THREE.Vector3,
    targetPos: THREE.Vector3,
    speed: number,
    damage: number,
    fromAlly: boolean,
    allyTone: 'blue' | 'green',
  ): void {
    const dir = _v3.copy(targetPos).sub(from);
    if (dir.lengthSq() < 1) return;
    dir.normalize();
    if (!fromAlly) {
      dir.x += (this.rnd() - 0.5) * 0.055;
      dir.y += (this.rnd() - 0.5) * 0.055;
      dir.z += (this.rnd() - 0.5) * 0.055;
      dir.normalize();
    }
    const mat = fromAlly
      ? allyTone === 'green'
        ? this.allyGreenMat
        : this.allyBlueMat
      : this.rnd() < 0.28
        ? this.enemyVioletMat
        : this.enemyRedMat;
    const mesh = new THREE.Mesh(this.enemyBoltGeo, mat);
    mesh.position.copy(from).addScaledVector(dir, 5);
    mesh.lookAt(_v1.copy(mesh.position).add(dir));
    this.boltGroup.add(mesh);
    this.bolts.push({
      mesh,
      pos: mesh.position.clone(),
      vel: dir.clone().multiplyScalar(speed),
      life: 2.6,
      damage,
      fromAlly,
    });
  }

  private updateBolts(dt: number): void {
    const ship = this.game.activeShip;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);

      let remove = b.life <= 0 || b.pos.y <= geonosisHeightAt(b.pos.x, b.pos.z);
      if (!remove) {
        if (b.fromAlly) {
          for (const e of this.enemies) {
            if (!e.alive || !e.active || e.isObjective) continue;
            if (b.pos.distanceToSquared(e.target.pos) <= (e.radius + 3.5) * (e.radius + 3.5)) {
              this.damageEnemy(e, b.damage, false, b.pos, false);
              remove = true;
              break;
            }
          }
        } else if (ship && ship.state === 'flying' && b.pos.distanceToSquared(ship.pos) <= 5.2 * 5.2) {
          ship.damage(b.damage);
          this.game.fx.burst(b.pos, 0x70e4ff, 10, 6, { life: 0.25, gravity: 0 });
          remove = true;
        }
      }

      if (remove) {
        this.boltGroup.remove(b.mesh);
        this.bolts.splice(i, 1);
      }
    }
  }

  private clearBolts(): void {
    for (const b of this.bolts) this.boltGroup.remove(b.mesh);
    this.bolts.length = 0;
  }

  private activateStage(nextStage: number): void {
    this.stage = nextStage;
    for (const e of this.enemies) {
      if (e.alive && e.stageReq <= nextStage) {
        e.active = true;
        e.group.visible = true;
      }
    }
  }

  private evaluateStageProgression(): void {
    if (this.completed || this.failed) return;

    if (this.stage === 0) {
      const left = this.enemies.filter((e) => e.kind === 'jammer_pylon' && e.alive).length;
      if (left === 0) {
        this.activateStage(1);
        this.game.hud.toast('Canyon Jammers offline - Destroy the 4 Trihexalon Munitions Depots with Nym!', '#6aff9d');
      }
    } else if (this.stage === 1) {
      const left = this.enemies.filter((e) => e.kind === 'trihexalon_bunker' && e.alive).length;
      if (left === 0) {
        this.activateStage(2);
        this.game.hud.toast('Trihexalon Depots neutralized - Climb and cripple the 2 Sabaoth Cruisers!', '#ffb258');
      }
    } else if (this.stage === 2) {
      const left = this.enemies.filter((e) => e.kind === 'cruiser_node' && e.alive).length;
      if (left === 0) {
        for (const c of this.sabaothCruisers) {
          this.game.fx.explosion(c.position, 4.4);
          this.game.debris?.burst(c.position, 14, 1.9, 68);
          this.game.audio.spaceExplosion(2.4, c.position);
          c.visible = false;
        }
        this.activateStage(3);
        this.game.hud.toast('Sabaoth Cruisers crippled - Commander Cavik Toth is engaging you personally!', '#ffd84f');
      }
    } else if (this.stage === 3) {
      const tothAlive = this.enemies.some((e) => e.kind === 'cavik_toth' && e.alive);
      if (!tothAlive) {
        this.startVictoryOutro();
      }
    }
  }

  // ============================================================================
  // 5. Combat Damage, Lock-On, Lead Reticle, Radar Contacts & HUD Objective API
  // ============================================================================

  checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (this.phase !== 'combat' || b.team !== 'player') return false;

    const extra = b.kind === 'missile' ? 12.0 : 4.0;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (distPointSeg3(e.target.pos, from, to).d <= e.radius + extra) {
        if (b.kind === 'missile') {
          this.checkMissileHit(e.target.pos, 30, b.damage, to);
          this.game.fx.explosion(e.target.pos, 1.7);
        } else {
          this.damageEnemy(e, b.damage, true, to, false);
        }
        return true;
      }
    }
    return false;
  }

  checkMissileHit(pos: THREE.Vector3, radius: number, damage: number, hitPoint?: THREE.Vector3): boolean {
    let hitAny = false;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (pos.distanceTo(e.target.pos) <= e.radius + radius) {
        this.damageEnemy(e, damage, true, hitPoint ?? pos, true);
        hitAny = true;
      }
    }
    return hitAny;
  }

  private damageEnemy(
    e: GeonosisEnemy,
    dmg: number,
    creditPlayer: boolean,
    hitPoint?: THREE.Vector3,
    overkill = false,
  ): void {
    if (!e.alive) return;
    e.hp -= dmg;
    this.game.fx.burst(
      hitPoint ?? e.target.pos,
      e.kind === 'trihexalon_bunker' ? 0x62ff98 : e.isObjective ? 0xff9438 : 0x80dcff,
      8,
      7,
      { life: 0.22, gravity: 0 },
    );

    const isAirShip =
      e.kind === 'vulture' ||
      e.kind === 'tridroid' ||
      e.kind === 'sabaoth_fighter' ||
      e.kind === 'cavik_toth';

    if (e.hp <= 0) {
      e.hp = 0;
      e.alive = false;
      e.target.alive = false;
      if (creditPlayer) this.kills++;
      if (e.isObjective) this.objectivesDestroyed++;

      if (e.kind === 'atst') {
        e.fallT = 0.01;
        this.game.fx.explosion(e.target.pos, 2.0);
        this.game.debris?.burst(e.target.pos, 8, 1.1, 44);
        this.game.audio.spaceExplosion(1.6, e.target.pos);
      } else if (isAirShip && this.game.crashes) {
        e.group.visible = false;
        const crashVariant: ShipVariant =
          e.kind === 'cavik_toth'
            ? 'firespray'
            : e.kind === 'tridroid'
              ? 'tridroid'
              : e.kind === 'sabaoth_fighter'
                ? 'z95'
                : 'vulture';
        this.game.crashes.spawn({
          variant: crashVariant,
          pos: e.pos,
          quat: e.group.quaternion,
          vel: e.vel.lengthSq() > 4 ? e.vel : new THREE.Vector3(0, -12, -55),
          hitPoint,
          overkill,
          inSpace: false,
          floorAt: (x, z) => geonosisHeightAt(x, z),
        });
        if (e.kind === 'cavik_toth') {
          this.game.fx.explosion(e.pos, 3.6);
          this.game.audio.spaceExplosion(2.5, e.pos);
        }
      } else {
        e.group.visible = false;
        this.game.fx.explosion(e.target.pos, e.isObjective ? 2.6 : 1.5);
        this.game.debris?.burst(e.target.pos, e.isObjective ? 10 : 5, e.isObjective ? 1.25 : 0.75, 48);
        this.game.audio.spaceExplosion(e.isObjective ? 1.8 : 1.2, e.target.pos);
        if (e.isObjective) {
          this.game.hud.toast(`${e.name} destroyed!`, '#ffb85c');
        }
      }
    }
  }

  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, maxRange = 2150, minDot = 0.22): SpaceTarget | null {
    if (this.phase !== 'combat') return null;
    let best: SpaceTarget | null = null;
    let bestScore = -Infinity;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      const to = _v1.copy(e.target.pos).sub(pos);
      const d = to.length();
      if (d > maxRange || d < 12) continue;
      const dot = to.dot(fwd) / d;
      if (dot < minDot) continue;
      const objBonus = e.isObjective && e.stageReq === this.stage ? 0.34 : 0;
      const score = dot * 2.0 - d / maxRange + objBonus;
      if (score > bestScore) {
        bestScore = score;
        best = e.target;
      }
    }
    return best;
  }

  leadPoint(
    pos: THREE.Vector3,
    fwd: THREE.Vector3,
    boltSpeed: number,
  ): { target: SpaceTarget; point: THREE.Vector3; angle: number } | null {
    if (this.phase !== 'combat') return null;
    const t = this.bestTarget(pos, fwd, 1650, 0.48);
    if (!t) return null;
    const e = this.enemies.find((x) => x.target === t);
    const dist = pos.distanceTo(t.pos);
    const pt = t.pos.clone();
    if (e) pt.addScaledVector(e.vel, dist / Math.max(120, boltSpeed));
    const dir = pt.clone().sub(pos).normalize();
    return { target: t, point: pt, angle: Math.acos(clamp(fwd.dot(dir), -1, 1)) };
  }

  getEnemyTargets(): SpaceTarget[] {
    if (!this.active || this.phase !== 'combat') return [];
    const out: SpaceTarget[] = [];
    for (const e of this.enemies) if (e.alive && e.active) out.push(e.target);
    return out;
  }

  visitEnemyShips(cb: (pos: THREE.Vector3, vel: THREE.Vector3, hitRadius: number, chasingPlayer: boolean) => void): void {
    if (!this.active || this.phase !== 'combat') return;
    for (const e of this.enemies) {
      if (!e.alive || !e.active || (e.isObjective && e.kind !== 'cavik_toth')) continue;
      cb(e.target.pos, e.vel, e.radius, e.vel.lengthSq() > 25);
    }
  }

  getRadarContacts(): SpaceRadarContact[] {
    if (this.phase !== 'combat') return [];
    const list: SpaceRadarContact[] = [];
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      list.push({
        pos: e.target.pos,
        team: e.isObjective && e.stageReq === this.stage ? 'capital' : 'enemy',
        name: e.name,
      });
    }
    for (const wm of this.wingmen) {
      list.push({ pos: wm.pos, team: 'ally', name: wm.name });
    }
    return list;
  }

  private nearestStageObjectivePos(refPos: THREE.Vector3): THREE.Vector3 | null {
    let best: THREE.Vector3 | null = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      if (!e.alive || !e.active || !e.isObjective || e.stageReq !== this.stage) continue;
      const d = refPos.distanceToSquared(e.target.pos);
      if (d < bestD) {
        bestD = d;
        best = e.target.pos;
      }
    }
    return best;
  }

  getObjective(): JediStarfighterObjective {
    if (this.phase === 'hangar' || this.phase === 'hangar_launch') {
      return {
        inHangar: this.phase === 'hangar',
        launching: this.phase === 'hangar_launch',
        stage: 0,
        totalStages: 4,
        title: 'Republic Hangar Bay - Select Jedi Starfighter',
        detail: 'Choose your Republic or Jedi craft and launch Battle of Geonosis',
        waypoint: null,
        completed: false,
        failed: false,
        failReason: '',
        kills: 0,
        objectivesDestroyed: 0,
        tothHullPct: 100,
        elapsed: this.elapsed,
      };
    }

    if (this.phase === 'intro') {
      return {
        inHangar: false,
        launching: true,
        stage: 0,
        totalStages: 4,
        title: 'Approaching Geonosis Red Spire Canyon',
        detail: 'Penetrate the Separatist blockade and clear the Canyon Jammers!',
        waypoint: null,
        completed: false,
        failed: false,
        failReason: '',
        kills: this.kills,
        objectivesDestroyed: this.objectivesDestroyed,
        tothHullPct: 100,
        elapsed: this.elapsed,
      };
    }

    if (this.phase === 'outro') {
      return {
        inHangar: false,
        launching: true,
        stage: 4,
        totalStages: 4,
        title: 'Commander Cavik Toth Defeated!',
        detail: `Separatist Flagship Detonating -- Jedi Victory Flyby | Kills: ${this.kills}`,
        waypoint: null,
        completed: false,
        failed: false,
        failReason: '',
        kills: this.kills,
        deaths: this.deaths,
        objectivesDestroyed: this.objectivesDestroyed,
        tothHullPct: 0,
        elapsed: this.combatTime > 0 ? this.combatTime : this.elapsed,
      };
    }

    const refPos = this.game.activeShip?.pos ?? this.corePos;
    const toth = this.enemies.find((e) => e.kind === 'cavik_toth');
    const tothPct = toth && toth.alive ? Math.max(1, Math.round((toth.hp / toth.maxHp) * 100)) : 0;

    if (this.completed) {
      return {
        inHangar: false,
        launching: false,
        stage: 4,
        totalStages: 4,
        title: 'Cavik Toth Defeated - Geonosis Secured',
        detail: `Trihexalon Armada Neutralized with Captain Nym | Kills: ${this.kills}`,
        waypoint: null,
        completed: true,
        failed: false,
        failReason: '',
        kills: this.kills,
        deaths: this.deaths,
        objectivesDestroyed: this.objectivesDestroyed,
        tothHullPct: 0,
        elapsed: this.combatTime > 0 ? this.combatTime : this.elapsed,
      };
    }

    if (this.stage === 0) {
      const left = this.enemies.filter((e) => e.kind === 'jammer_pylon' && e.alive).length;
      return {
        inHangar: false,
        launching: false,
        stage: 0,
        totalStages: 4,
        title: `Destroy Sabaoth Canyon Jammers (${4 - left}/4)`,
        detail: `Fly low through Geonosis Red Spire Canyon with Nym | Jammers left: ${left} | Kills: ${this.kills}`,
        waypoint: this.nearestStageObjectivePos(refPos),
        completed: false,
        failed: false,
        failReason: '',
        kills: this.kills,
        objectivesDestroyed: this.objectivesDestroyed,
        tothHullPct: 100,
        elapsed: this.elapsed,
      };
    }

    if (this.stage === 1) {
      const left = this.enemies.filter((e) => e.kind === 'trihexalon_bunker' && e.alive).length;
      return {
        inHangar: false,
        launching: false,
        stage: 1,
        totalStages: 4,
        title: `Destroy Trihexalon Chemical Depots (${4 - left}/4)`,
        detail: `Strike the glowing green Foundry Depots | Depots left: ${left} | Kills: ${this.kills}`,
        waypoint: this.nearestStageObjectivePos(refPos),
        completed: false,
        failed: false,
        failReason: '',
        kills: this.kills,
        objectivesDestroyed: this.objectivesDestroyed,
        tothHullPct: 100,
        elapsed: this.elapsed,
      };
    }

    if (this.stage === 2) {
      const left = this.enemies.filter((e) => e.kind === 'cruiser_node' && e.alive).length;
      return {
        inHangar: false,
        launching: false,
        stage: 2,
        totalStages: 4,
        title: `Cripple Sabaoth Cruisers (${4 - left}/4 Subsystems)`,
        detail: `Climb above the Hive Spires and destroy Cruiser Bridge & Shield Arrays | Left: ${left} | Kills: ${this.kills}`,
        waypoint: this.nearestStageObjectivePos(refPos),
        completed: false,
        failed: false,
        failReason: '',
        kills: this.kills,
        objectivesDestroyed: this.objectivesDestroyed,
        tothHullPct: 100,
        elapsed: this.elapsed,
      };
    }

    return {
      inHangar: false,
      launching: false,
      stage: 3,
      totalStages: 4,
      title: `Defeat Commander Cavik Toth (${tothPct}% Hull)`,
      detail: `Engage Cavik Toth Flagship Gunship & Sabaoth Wingmen | Kills: ${this.kills}`,
      waypoint: this.nearestStageObjectivePos(refPos),
      completed: false,
      failed: false,
      failReason: '',
      kills: this.kills,
      objectivesDestroyed: this.objectivesDestroyed,
      tothHullPct: tothPct,
      elapsed: this.elapsed,
    };
  }
}
