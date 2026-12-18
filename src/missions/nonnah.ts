import * as THREE from 'three';
import type { Game } from '../game';
import type { Bolt } from '../fx/bolts';
import type { FoilPivot } from '../entities/shipMeshes';
import { buildRogueLiteFighterMesh, buildXWingMesh } from '../entities/shipMeshes';
import type { Ship, ShipVariant } from '../vehicles/ship';
import type { SpaceRadarContact, SpaceTarget } from '../world/space';
import { clamp, damp, distPointSeg3, fbm, lerp, mulberry32, smoothstep } from '../core/math';
import { PAD } from '../core/input';
import {
  attachCapitalEngineGlows,
  buildFotgFighterMesh,
  cloneFotgModel,
  loadFotgModel,
  preloadFotgForMap,
} from '../entities/fotgModels';
import {
  ATAT_RAW_STRIDE_PER_CYCLE,
  createAtAtRig,
  createAtPtRig,
  createAtStRig,
  type AtAtRigController,
  type AtPtRigController,
  type AtStRigController,
} from '../entities/vehicleRig';
import { HullDebrisField } from '../fx/spaceFx';
import { getTerrainPhotoUniform } from '../world/terrainTextures';
import { applyPbrSurface } from '../world/pbrMaterials';
import { cloneEnvKit, preloadEnvKitsForMap } from '../world/envPhotogrammetry';

export interface NonnahObjective {
  stage: number;
  totalStages: number;
  title: string;
  detail: string;
  waypoint: THREE.Vector3 | null;
  completed: boolean;
  failed: boolean;
  medal: 'GOLD' | 'SILVER' | 'BRONZE' | null;
  nonnahHullPct: number;
  showHealthBar: boolean;
  extractionActive: boolean;
  convoyAlive: number;
  convoyTotal: number;
  convoyPct: number;
  kills: number;
  elapsed: number;
}

interface AtAtHeadRig {
  mesh: THREE.Mesh;
  posAttr: THREE.BufferAttribute;
  indices: Uint32Array;
  restPos: Float32Array;
  weights: Float32Array;
  pivotY: number;
  pivotZ: number;
  lastYaw: number;
  lastPitch: number;
}

interface AtAtWaterWake {
  root: THREE.Group;
  rings: THREE.Mesh[];
}

interface ChoraxEnemy {
  id: string;
  kind: 'probe' | 'turret' | 'atat' | 'atst' | 'atpt' | 'tie_fighter' | 'tie_interceptor' | 'tie_bomber';
  name: string;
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
  walkPhase?: number;
  wave: number;
  headRig?: AtAtHeadRig | null;
  atatRig?: AtAtRigController | null;
  atstRig?: AtStRigController | null;
  atptRig?: AtPtRigController | null;
  atstHead?: THREE.Object3D | null;
  atstLegL?: THREE.Object3D | null;
  atstLegR?: THREE.Object3D | null;
  waterWake?: AtAtWaterWake | null;
  stopDist?: number;
  fallT?: number;
  deploying?: boolean;
  target: SpaceTarget;
}

interface ImperialDropship {
  wave: number;
  phase: 'idle' | 'inbound' | 'dropping' | 'departing' | 'done';
  group: THREE.Group;
  foils: FoilPivot[];
  plumes: THREE.Group[];
  beam: THREE.Mesh;
  pos: THREE.Vector3;
  startPos: THREE.Vector3;
  dropPos: THREE.Vector3;
  exitPos: THREE.Vector3;
  t: number;
  payload: ChoraxEnemy[];
}

interface Wingman {
  name: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  offset: THREE.Vector3;
  fireCD: number;
  foilPivots: FoilPivot[];
  sfoilOpen: number;
}

interface MissionBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  isBomb: boolean;
  fromAlly: boolean;
}

const START_Z = 2580;
const LAKE_Z = -220;
const ESCAPE_Z = -2650;
const WATER_Y = 12.5;

const CHORAX_GLSL_NOISE = `
  float chHash2(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float chNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(chHash2(i), chHash2(i + vec2(1.0, 0.0)), f.x),
      mix(chHash2(i + vec2(0.0, 1.0)), chHash2(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float chFbm2(vec2 p) {
    mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * chNoise2(p);
      p = m * p * 2.03;
      a *= 0.5;
    }
    return v;
  }
`;

function enhanceChoraxTerrainMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => 'chorax-bf2017-triplanar-pbr-v4';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoBasalt = getTerrainPhotoUniform('sullust_basalt');
    shader.uniforms.uPhotoRock = getTerrainPhotoUniform('tatooine_sandstone');
    shader.uniforms.uPhotoSand = getTerrainPhotoUniform('tatooine_sand');
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vChWorldPos;
        varying vec3 vChWorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 chWp = modelMatrix * vec4(transformed, 1.0);
        vChWorldPos = chWp.xyz;
        vChWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoBasalt;
        uniform sampler2D uPhotoRock;
        uniform sampler2D uPhotoSand;
        varying vec3 vChWorldPos;
        varying vec3 vChWorldNorm;
        ${CHORAX_GLSL_NOISE}
        vec3 chTriPlanar(sampler2D tex, vec3 wp, vec3 wn, float sc) {
          vec3 w = pow(abs(wn), vec3(4.0));
          w /= max(0.0001, w.x + w.y + w.z);
          vec3 cx = texture2D(tex, wp.zy * sc).rgb;
          vec3 cy = texture2D(tex, wp.xz * sc).rgb;
          vec3 cz = texture2D(tex, wp.xy * sc).rgb;
          return cx * w.x + cy * w.y + cz * w.z;
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 wp = vChWorldPos;
          vec3 wn = normalize(vChWorldNorm);
          float h = wp.y;
          float slope = clamp(1.0 - wn.y, 0.0, 1.0);
          float nMacro = chFbm2(wp.xz * 0.0075);
          float nMid   = chFbm2(wp.xz * 0.048 + vec2(2.4, -3.1));
          float nFine  = chNoise2(wp.xz * 0.92);
          mat2 chRot = mat2(0.80, -0.60, 0.60, 0.80);

          // True tri-planar dual-octave photogrammetry rock, mud & highland gravel (Frostbite BF2-2017 look)
          vec3 sandRaw = mix(
            texture2D(uPhotoSand, wp.xz * 0.046).rgb,
            texture2D(uPhotoSand, (chRot * wp.xz) * 0.014 + vec2(0.27, 0.53)).rgb,
            0.40
          );
          vec3 rockRaw = mix(
            chTriPlanar(uPhotoRock, wp, wn, 0.034),
            chTriPlanar(uPhotoRock, wp * 0.28 + vec3(11.3, 5.7, -8.1), wn, 0.034),
            0.38
          );
          vec3 basRaw = mix(
            chTriPlanar(uPhotoBasalt, wp, wn, 0.040),
            chTriPlanar(uPhotoBasalt, wp * 0.30 + vec3(-4.2, 9.1, 6.3), wn, 0.040),
            0.36
          );
          float sandLum = dot(sandRaw, vec3(0.3333));
          float rockLum = dot(rockRaw, vec3(0.3333));
          float basLum  = clamp(dot(basRaw, vec3(0.3333)) * 4.9, 0.30, 1.62);

          // Damp glossy mud/silt shoreline band transitioning to wet pebble gravel and lush mossy highland heather
          float wetBand = 1.0 - smoothstep(12.2, 16.4, h);
          vec3 colWetMud    = vec3(0.052, 0.058, 0.056) * (0.62 + sandLum * 0.78);
          vec3 colPebble    = vec3(0.165, 0.158, 0.138) * (0.55 + rockLum * 0.92);
          vec3 colMossDeep  = vec3(0.058, 0.112, 0.068);
          vec3 colMossOlive = vec3(0.132, 0.172, 0.088);
          vec3 colPeatMud   = vec3(0.095, 0.078, 0.062);

          vec3 c = mix(colWetMud, colPebble, smoothstep(12.4, 15.6, h));
          vec3 highland = mix(colMossDeep, colMossOlive, smoothstep(0.22, 0.78, nMid));
          highland = mix(highland, colPeatMud, smoothstep(0.54, 0.86, nMacro) * 0.52);
          highland *= (0.66 + rockLum * 0.58 + (nFine - 0.5) * 0.15);
          c = mix(c, highland, smoothstep(14.8, 21.5, h));

          // Towering stratified wet granite/slate canyon cliffs with vertical runoff streaks & crevices
          float strataWarp = chFbm2(wp.xz * 0.011) * 16.0;
          float strataWave = sin((wp.y + strataWarp) * 0.46);
          float crevice = smoothstep(0.72, 0.96, abs(sin((wp.y + strataWarp) * 1.02)));
          float runoff = smoothstep(0.56, 0.88, chFbm2(vec2((wp.x + wp.z) * 0.055, wp.y * 0.008)));
          vec3 colBasaltDark = vec3(0.055, 0.066, 0.076);
          vec3 colSlateMid   = vec3(0.158, 0.174, 0.184);
          vec3 colWeathered  = vec3(0.232, 0.218, 0.194);
          vec3 cliffCol = mix(colBasaltDark, colSlateMid, smoothstep(-0.42, 0.58, strataWave));
          cliffCol = mix(cliffCol, colWeathered, smoothstep(0.32, 0.86, rockLum) * 0.45);
          cliffCol *= basLum * (1.0 - crevice * 0.40) * (1.0 - runoff * 0.22);

          // Damp emerald moss & lichen clinging to upward-facing shelves & high ledges
          float ledgeMoss = smoothstep(0.42, 0.78, wn.y) * smoothstep(22.0, 155.0, h);
          cliffCol = mix(cliffCol, colMossDeep * 1.24, ledgeMoss * 0.62);

          float cliffMask = clamp(smoothstep(0.18, 0.44, slope) + smoothstep(84.0, 170.0, h) * 0.70, 0.0, 1.0);
          c = mix(c, cliffCol, cliffMask);

          // Capillary darkening along damp shoreline & canyon-bottom macro AO
          c *= mix(1.0, 0.68, wetBand * 0.85);
          float valleyAo = mix(0.74, 1.05, smoothstep(12.0, 158.0, h));
          diffuseColor.rgb = c * valleyAo * (0.90 + 0.20 * nMacro);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          vec3 wp = vChWorldPos;
          vec3 wn = normalize(vChWorldNorm);
          float wetShore = 1.0 - smoothstep(12.4, 16.8, wp.y);
          float wetStreak = smoothstep(0.60, 0.90, chFbm2(vec2((wp.x + wp.z) * 0.055, wp.y * 0.008))) * smoothstep(0.25, 0.60, 1.0 - wn.y);
          float rockMicro = dot(chTriPlanar(uPhotoBasalt, wp, wn, 0.036), vec3(0.3333));
          float dryRough = clamp(0.88 - rockMicro * 0.28, 0.54, 0.95);
          float cliffWet = mix(dryRough, 0.34, wetStreak * 0.65);
          roughnessFactor = mix(cliffWet, 0.14, wetShore);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 wp = vChWorldPos;
          vec3 wn = normalize(vChWorldNorm);
          float slope = clamp(1.0 - wn.y, 0.0, 1.0);
          float photoH = dot(chTriPlanar(uPhotoRock, wp, wn, 0.038), vec3(0.3333))
                       + dot(chTriPlanar(uPhotoBasalt, wp, wn, 0.048), vec3(0.3333)) * 0.92;
          float mossH = (chFbm2(wp.xz * 0.24) - 0.5) * 0.16 + (photoH - 0.6) * 0.22;
          float rockH = sin((wp.y + chFbm2(wp.xz * 0.014) * 12.0) * 0.90) * 0.18
                      + (chFbm2(vec2((wp.x - wp.z) * 0.072, wp.y * 0.095)) - 0.5) * 0.38
                      + (photoH - 0.6) * 0.30;
          float hRel = mix(mossH, rockH, smoothstep(0.18, 0.44, slope));
          vec3 surfPos = -vViewPosition;
          vec3 vSigmaX = dFdx(surfPos);
          vec3 vSigmaY = dFdy(surfPos);
          vec3 R1 = cross(vSigmaY, normal);
          vec3 R2 = cross(normal, vSigmaX);
          float fDet = dot(vSigmaX, R1);
          float dHx = clamp(dFdx(hRel), -0.34, 0.34);
          float dHy = clamp(dFdy(hRel), -0.34, 0.34);
          vec3 vGrad = sign(fDet) * (dHx * R1 + dHy * R2);
          normal = normalize(abs(fDet) * normal - vGrad);
        }`,
      );
  };
  return mat;
}

/** Winding Chorax misty river & lake canyon centerline X(z). */
export function choraxCenterX(z: number): number {
  return Math.sin(z * 0.00145) * 340 + Math.cos(z * 0.00085 + 0.45) * 165;
}

/** Backward-compatible alias. */
export const barkheshCenterX = choraxCenterX;

/** Gritty expansive Chorax highland canyon, towering sheer cliffs, side passes, central crash lagoon & northern escape gorge. */
export function choraxHeightAt(x: number, z: number): number {
  const cx = choraxCenterX(z);
  const signedDx = x - cx;
  const dx = Math.abs(signedDx);

  const startBowl = Math.exp(-Math.pow((z - START_Z) / 360, 2));
  const lakeBowl = Math.exp(-Math.pow((z - LAKE_Z) / 560, 2));
  const northBowl = Math.exp(-Math.pow((z - ESCAPE_Z) / 420, 2));
  const halfFloor = 148 + startBowl * 125 + lakeBowl * 320 + northBowl * 195;

  // Secluded eastern island sandbar inside Chorax Lake where the Lambda Shuttle Nonnah crashed
  const coveDx = x - (choraxCenterX(LAKE_Z) + 175);
  const coveDz = z - LAKE_Z;
  const coveDist = Math.hypot(coveDx, coveDz);
  const sandbar = Math.exp(-Math.pow(coveDist / 102, 2)) * 16.5;

  // 3 Dramatic carved side passes / flanking canyon cuts for sweeping dogfight maneuvers
  const sideCutE1 = Math.exp(-Math.pow((z - 1480) / 185, 2)) * smoothstep(110, 620, signedDx);
  const sideCutW1 = Math.exp(-Math.pow((z - 640) / 195, 2)) * smoothstep(110, 640, -signedDx);
  const sideCutE2 = Math.exp(-Math.pow((z + 1260) / 210, 2)) * smoothstep(115, 650, signedDx);
  const sidePassRelief = (sideCutE1 + sideCutW1 + sideCutE2) * 260;
  const effectiveDx = Math.max(0, dx - sidePassRelief);

  const wallT = smoothstep(halfFloor, halfFloor + 215, effectiveDx);
  const mtnNoise = fbm(x * 0.0018 + 3.7, z * 0.0018 - 1.9, 4);
  const ridgeDetail = Math.abs(fbm(x * 0.0052 - 1.2, z * 0.0052 + 2.6, 3) - 0.5) * 58;
  const crag = fbm(x * 0.011, z * 0.011, 2) * 16.5;

  // Dramatic towering 265-415 m sheer highland cliff walls
  const mountainH = 265 + mtnNoise * 135 + ridgeDetail + crag;
  const lakeDip = lakeBowl * 9.8;
  const floorH = 12.2 - lakeDip + sandbar + Math.sin(z * 0.0042) * 1.3 + crag * 0.14;
  return lerp(floorH, mountainH, wallT);
}

/** Backward-compatible alias. */
export const barkheshHeightAt = choraxHeightAt;

/**
 * Full-scale replication of Mission 3 from Star Wars: Rogue Squadron 3D (1998):
 * "The Search for the Nonnah" - Planet Chorax
 *
 * Phase 1 (Search): Fly through the misty Chorax river valleys & lake basin past patrolling
 *   TIE Fighters and Viper Probe Droids to locate the downed Rebel-captured Lambda-class shuttle Nonnah.
 * Phase 2 (Defend): Protect the stranded Lambda shuttle wreck against advancing Imperial AT-AT Walkers
 *   and 3 escalating waves of patrolling TIE Fighters and shuttle-hunting TIE Bombers while crews
 *   repair the sublight engines.
 * Phase 3 (Liftoff & Escort): The Lambda shuttle unfolds its trihedral wings, ignites its sublight
 *   engines, lifts off from the Chorax lagoon, and must be escorted through a final Imperial fighter
 *   & bomber interception wave until it jumps safely into hyperspace!
 */
export class NonnahMission {
  readonly group = new THREE.Group();
  active = false;
  stage = 0; // 0: Search for Lambda Wreck, 1: Defend Wreck (Waves 1-3 + AT-ATs), 2: Liftoff & Escort, 3: Complete
  completed = false;
  failed = false;
  medal: 'GOLD' | 'SILVER' | 'BRONZE' | null = null;
  elapsed = 0;
  kills = 0;
  playerVariant: ShipVariant = 'starfighter';
  awaitingShipSelect = false;

  private built = false;
  private respawnTimer = 0;
  private ownedFallbackShips: Partial<Record<ShipVariant, Ship>> = {};
  private enemies: ChoraxEnemy[] = [];
  private dropships: ImperialDropship[] = [];
  private wingmen: Wingman[] = [];
  private bolts: MissionBolt[] = [];

  // Opening intro & cooperative skyward hyperspace extraction state
  private phase: 'intro' | 'combat' | 'extracting' = 'combat';
  private introT = 0;
  private extractJumpT = 0;
  private extractJumped = false;
  private extractionActive = false;
  private rendezvousPos = new THREE.Vector3(choraxCenterX(ESCAPE_Z - 160), 430, ESCAPE_Z - 160);
  private rendezvousGroup = new THREE.Group();
  private rendezvousRingA: THREE.Mesh | null = null;
  private rendezvousRingB: THREE.Mesh | null = null;
  private skyDomeMesh: THREE.Mesh | null = null;

  // Downed / Flying Lambda-class Shuttle "Nonnah"
  private nonnahGroup = new THREE.Group();
  private nonnahModelRoot: THREE.Group | null = null;
  private nonnahFoils: FoilPivot[] = [];
  private nonnahPlumes: THREE.Group[] = [];
  private nonnahCrashPos = new THREE.Vector3(choraxCenterX(LAKE_Z) + 175, 16, LAKE_Z);
  private nonnahPos = new THREE.Vector3();
  private nonnahVel = new THREE.Vector3();
  private nonnahQuat = new THREE.Quaternion();
  private searchZonePos = new THREE.Vector3(choraxCenterX(LAKE_Z) - 10, 56, LAKE_Z + 140);
  private escapeJumpPos = new THREE.Vector3(choraxCenterX(ESCAPE_Z), 340, ESCAPE_Z);

  private nonnahHp = 1250;
  private readonly nonnahMaxHp = 1250;
  private atatWakeTex: THREE.CanvasTexture | null = null;
  private nonnahFoilOpen = 0; // 0 = folded UP in crashed pose, 1 = unfolded DOWN in trihedral flight V
  private nonnahState: 'crashed' | 'liftoff' | 'escort' | 'jumped' | 'destroyed' = 'crashed';
  private defendWave = 0; // 1..3 during Phase 2 siege
  private defendTimer = 0;
  private liftoffT = 0;
  private jumpFlashSprite: THREE.Sprite | null = null;
  private jumpFlashMat: THREE.SpriteMaterial | null = null;
  private jumpFlashT = 0;

  private radioFlags = new Set<string>();
  private wavesTriggered = new Set<number>();
  private smokeAcc = 0;
  private nonnahHitToastCD = 0;
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;
  private beaconRing: THREE.Mesh | null = null;
  private radarDishes: THREE.Object3D[] = [];
  private skyUniforms: { uTime: { value: number } } | null = null;
  private mistUniforms: { uTime: { value: number }; uCameraPos: { value: THREE.Vector3 } } | null = null;
  private mistSprites: { sprite: THREE.Sprite; baseX: number; baseY: number; amp: number; spd: number; ph: number }[] = [];
  private beaconGlowMats: THREE.MeshBasicMaterial[] = [];
  private waterUniforms: {
    uTime: { value: number };
    uCameraPos: { value: THREE.Vector3 };
  } | null = null;
  private rnd = mulberry32(19981203);

  constructor(private game: Game) {
    this.group.name = 'mission-nonnah-chorax';
    this.group.visible = false;
    this.game.scene.add(this.group);
  }

  isCutsceneActive(): boolean {
    return this.active && (this.phase === 'intro' || (this.phase === 'extracting' && this.extractJumpT > 0));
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
    if (!this.active || this.completed || this.failed || this.awaitingShipSelect) return false;
    if (this.game.activeShip) {
      this.game.activeShip.occupied = false;
      this.game.activeShip.group.visible = false;
    }
    this.respawnTimer = 0;
    this.awaitingShipSelect = true;
    if (this.game.onNonnahRespawnReady) {
      this.game.onNonnahRespawnReady();
    } else {
      this.deployRespawnShip(this.playerVariant);
    }
    return true;
  }

  deployRespawnShip(variant: ShipVariant): void {
    if (!this.active) return;
    this.playerVariant = variant;
    this.awaitingShipSelect = false;
    this.respawnTimer = 0;

    const prevShip = this.game.activeShip;
    const ship = this.getShipForVariant(variant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }

    const curZ = prevShip ? prevShip.pos.z : START_Z;
    const anchorZ = this.stage >= 1 ? this.nonnahPos.z + 390 : Math.min(START_Z - 40, curZ + 320);
    const rx = choraxCenterX(anchorZ);
    const ry = Math.max(WATER_Y, choraxHeightAt(rx, anchorZ)) + 96;

    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(rx, ry, anchorZ, Math.PI, 95);

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    this.game.cam.resetUp();
    this.game.hyperspace?.trigger(1.02, 0.72);
  }

  ensurePendingEnvAttached(): void {
    if (!this.built || this.group.userData.envPhotoAttached) return;
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    const check = cloneEnvKit('alpine_glarus', 'nonnah_moss', mob);
    if (!check) return;
    this.group.userData.envPhotoAttached = true;

    const grp = new THREE.Group();
    grp.name = 'nonnah-env-photogrammetry';
    const rnd = mulberry32(44109);
    let firstUsed = false;
    for (let i = 0; i < 18; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const x = side * (220 + rnd() * 340);
      const z = -1700 + (i / 17) * 3000 + (rnd() - 0.5) * 160;
      const y = choraxHeightAt(x, z);
      if (y < WATER_Y + 2.5) continue;
      const crag = firstUsed ? cloneEnvKit('alpine_glarus', 'nonnah_moss', mob) : check;
      firstUsed = true;
      if (!crag) continue;
      const sc = 0.8 + rnd() * 0.9;
      crag.scale.setScalar(sc);
      crag.position.set(x, y - 2.2 * sc, z);
      crag.rotation.y = rnd() * Math.PI * 2;
      grp.add(crag);
    }
    this.group.add(grp);
  }

  enter(shipVariant: ShipVariant = 'starfighter'): void {
    if (this.game.order66?.active) this.game.order66.exit();
    if (this.game.assault?.active) this.game.assault.exit();
    if (this.game.corellia?.active) this.game.corellia.exit();
    if (this.game.kile2?.active) this.game.kile2.exit();
    if (this.game.podrace?.active) this.game.podrace.exit();

    void preloadFotgForMap('nonnah', this.game.isMobileGraphics);
    void preloadEnvKitsForMap('nonnah', this.game.isMobileGraphics).then(() => {
      if (this.active) this.ensurePendingEnvAttached();
    });

    if (!this.built) {
      this.buildWorld();
      this.built = true;
    }
    this.ensurePendingEnvAttached();

    if (!this.savedSceneBeforeRender) {
      this.savedSceneBeforeRender = this.game.scene.onBeforeRender;
      const prev = this.savedSceneBeforeRender;
      const sceneRef = this.game.scene;
      sceneRef.onBeforeRender = (...args: Parameters<THREE.Scene['onBeforeRender']>) => {
        if (prev) prev.apply(sceneRef, args);
        if (this.active) this.applyAtmosphere();
      };
    }

    this.playerVariant = shipVariant;
    this.awaitingShipSelect = false;
    this.respawnTimer = 0;
    this.active = true;
    this.group.visible = true;
    this.stage = 0;
    this.completed = false;
    this.failed = false;
    this.medal = null;
    this.elapsed = 0;
    this.kills = 0;
    this.defendWave = 0;
    this.defendTimer = 0;
    this.liftoffT = 0;
    this.jumpFlashT = 0;
    this.nonnahHitToastCD = 0;
    this.phase = 'intro';
    this.introT = 0;
    this.extractJumpT = 0;
    this.extractJumped = false;
    this.extractionActive = false;
    this.radioFlags.clear();
    this.wavesTriggered.clear();
    this.clearBolts();
    this.resetEntities();

    this.game.setIslandVisible(false);
    this.game.phys.suppressIsland = true;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = (x, z) => Math.max(WATER_Y, choraxHeightAt(x, z));
    if (this.game.space) this.game.space.group.visible = false;
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = false;
    }
    for (const c of this.game.cars) c.group.visible = false;
    for (const hv of this.game.hovers) hv.group.visible = false;

    const playerShip = this.getShipForVariant(shipVariant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === playerShip;
    }
    const startX = choraxCenterX(START_Z);
    const startGroundY = Math.max(WATER_Y, choraxHeightAt(startX, START_Z));
    const startY = startGroundY + 18;
    this.game.activeShip = playerShip;
    playerShip.occupied = true;
    playerShip.placeFlying(startX, startY, START_Z + 80, Math.PI, 42);
    playerShip.sfoilTarget = 0;

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(playerShip.pos);

    this.game.cam.resetUp();
    this.game.camera.position.set(startX - 18, startY + 5, START_Z + 45);
    this.game.camera.lookAt(startX, startY + 2, START_Z + 80);

    for (const wm of this.wingmen) {
      wm.pos.set(startX + wm.offset.x, startY + 4, START_Z + 80 + wm.offset.z);
      wm.vel.set(0, 0, -45);
      wm.group.position.copy(wm.pos);
      wm.group.visible = true;
      this.syncWingmanFoils(wm, 0, 0);
    }

    this.applyAtmosphere();
    this.radio(
      'intro',
      'RIEEKAN: The captured Lambda shuttle Nonnah went down in the Chorax canyon mist. Lift off and find the wreck before Imperial dropships arrive!',
      '#ffd84f',
    );
    this.game.audio.setMusic('squadron_nonnah');
  }

  private syncWingmanFoils(wm: Wingman, want: number, dt: number): void {
    if (wm.foilPivots.length === 0) return;
    wm.sfoilOpen = dt > 0 ? damp(wm.sfoilOpen, want, 5.2, dt) : want;
    if (Math.abs(wm.sfoilOpen - want) < 0.001) wm.sfoilOpen = want;
    for (let i = 0; i < wm.foilPivots.length; i++) {
      const fp = wm.foilPivots[i];
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = lerp(fp.closedAngle, fp.openAngle, wm.sfoilOpen);
    }
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    this.awaitingShipSelect = false;
    this.respawnTimer = 0;
    this.group.visible = false;
    this.game.hyperspace?.cancel();
    this.clearBolts();
    this.game.phys.suppressIsland = false;
    this.game.phys.floorOverride = null;
    this.game.setIslandVisible(true);
    for (const c of this.game.cars) c.group.visible = true;
    for (const hv of this.game.hovers) hv.group.visible = true;
    const islandShips = new Set<string>(['starfighter', 'awing', 'tie_interceptor', 'ywing', 'tie_bomber', 'arc170']);
    for (const s of this.game.ships) {
      const keep = islandShips.has(s.variant) && !this.ownedFallbackShips[s.variant];
      s.group.visible = keep;
      if (keep) s.resetHome();
    }
    for (const v of Object.keys(this.ownedFallbackShips) as ShipVariant[]) {
      const fs = this.ownedFallbackShips[v];
      if (fs) {
        if (fs.occupied) this.game.forceFoot();
        fs.group.visible = false;
      }
    }
  }

  private radio(key: string, msg: string, color = '#78ecff'): void {
    if (this.radioFlags.has(key)) return;
    this.radioFlags.add(key);
    this.game.hud.toast(msg, color);
  }

  private applyAtmosphere(): void {
    const scene = this.game.scene;
    const world = this.game.world;
    const cam = this.game.camera;
    if (world?.sky) world.sky.visible = false;
    if (this.game.space) this.game.space.group.visible = false;
    if (this.skyDomeMesh && cam) {
      this.skyDomeMesh.position.set(cam.position.x, 0, cam.position.z);
    }

    // Gritty Battlefront 2015 Chorax highland atmosphere: slate-teal overcast mist + atmospheric canyon haze
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x6b8088);
    else scene.background.setHex(0x6b8088);
    const fogFar = this.game.isQualityGraphics ? 3100 : 2550;
    this.game.setSceneFog(0x6b8088, 2.4 / Math.max(120, fogFar));
    if (world?.sun) {
      world.sun.color.setHex(0xdfe8ea);
      world.sun.intensity = this.game.isQualityGraphics ? 3.05 : 2.35;
      if (this.game.isQualityGraphics && cam) {
        const sc = world.sun.shadow.camera;
        if (sc.left !== -310 || sc.right !== 310 || sc.top !== 310 || sc.bottom !== -310 || sc.near !== 18 || sc.far !== 1550) {
          sc.left = -310;
          sc.right = 310;
          sc.top = 310;
          sc.bottom = -310;
          sc.near = 18;
          sc.far = 1550;
          sc.updateProjectionMatrix();
        }
        world.sun.shadow.bias = -0.00024;
        world.sun.shadow.normalBias = 0.11;
        const tx = Math.round(cam.position.x / 2) * 2;
        const ty = Math.round(cam.position.y / 2) * 2;
        const tz = Math.round(cam.position.z / 2) * 2;
        world.sun.target.position.set(tx, ty, tz);
        world.sun.position.set(tx - 320, ty + 390, tz - 560);
        world.sun.target.updateMatrixWorld();
        world.sun.updateMatrixWorld();
      }
    }
    if (world?.hemi) {
      world.hemi.color.setHex(0x98b4be);
      world.hemi.groundColor.setHex(0x212c26);
      world.hemi.intensity = this.game.isQualityGraphics ? 0.96 : 1.18;
    }
  }

  private buildWorld(): void {
    const rnd = mulberry32(19980303);
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;

    // 1. Battlefront II (2017) Frostbite Dramatic Highland Storm-Break Sky Dome with Multi-Layered Drifting Clouds
    this.skyUniforms = { uTime: { value: 0 } };
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(6200, 44, 28),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: this.skyUniforms,
        vertexShader: `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          varying vec3 vDir;
          ${CHORAX_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float y = d.y;
            vec3 zenith = vec3(0.068, 0.128, 0.176);
            vec3 midSky = vec3(0.220, 0.318, 0.368);
            vec3 mist   = vec3(0.425, 0.506, 0.538);

            vec3 col = y < 0.0
              ? mix(mist, vec3(0.11, 0.16, 0.16), clamp(-y * 3.5, 0.0, 1.0))
              : mix(mix(zenith, midSky, smoothstep(0.04, 0.56, 1.0 - y)), mist, pow(1.0 - clamp(y, 0.0, 1.0), 2.35));

            vec3 sunDir = normalize(vec3(-0.42, 0.44, -0.79));
            float mu = max(dot(d, sunDir), 0.0);

            if (y > 0.015) {
              vec2 uv = d.xz / (y + 0.17);
              vec2 driftA = vec2(uTime * 0.0055, -uTime * 0.0032);
              vec2 driftB = vec2(-uTime * 0.0085, uTime * 0.0045);
              float cloudA = chFbm2(uv * 0.68 + vec2(1.7, -0.9) + driftA);
              float cloudB = chFbm2(uv * 1.85 + vec2(-2.4, 3.1) + driftB);
              float cirrus = chFbm2(uv * 3.40 + vec2(4.1, -1.6) + driftA * 1.4);
              float thick = smoothstep(0.30, 0.82, cloudA * 0.68 + cloudB * 0.32);
              vec3 darkDeck = vec3(0.115, 0.165, 0.198);
              vec3 litEdge  = vec3(0.70, 0.77, 0.78) + vec3(0.24, 0.16, 0.09) * pow(mu, 4.0);
              vec3 deckCol = mix(litEdge, darkDeck, smoothstep(0.38, 0.84, cloudA));
              float edgeRim = smoothstep(0.24, 0.52, thick) * (1.0 - smoothstep(0.55, 0.88, thick));
              deckCol += vec3(0.92, 0.84, 0.72) * edgeRim * (0.20 + 0.55 * pow(mu, 6.0));
              col = mix(col, deckCol, thick * smoothstep(0.015, 0.22, y) * 0.68);
              col += vec3(0.46, 0.56, 0.62) * smoothstep(0.58, 0.90, cirrus) * smoothstep(0.12, 0.52, y) * 0.12;
            }

            // Piercing silver-gold crepuscular highland sun break through overcast cloud deck
            col += vec3(0.86, 0.90, 0.88) * (pow(mu, 5.0) * 0.22 + pow(mu, 42.0) * 0.52);
            col += vec3(0.98, 0.76, 0.50) * pow(mu, 14.0) * 0.16;

            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    this.skyDomeMesh = skyDome;
    this.group.add(skyDome);

    // 2. Expansive 6.4 km x 7.2 km Chorax Highland Canyon, Towering Cliffs, Side Passes & Lake Basin Terrain
    const segX = mob ? 128 : 196;
    const segZ = mob ? 164 : 244;
    const terrainGeo = new THREE.PlaneGeometry(6400, 7200, segX, segZ);
    terrainGeo.rotateX(-Math.PI / 2);
    const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, choraxHeightAt(pos.getX(i), pos.getZ(i)));
    }
    terrainGeo.computeVertexNormals();
    const terrainMat = enhanceChoraxTerrainMaterial(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.05 }),
    );
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    this.group.add(terrainMesh);

    // Photorealistic Battlefront II (2017) Shimmering Misty Chorax Lake & River Water Plane at WATER_Y = 12.5
    const waterUniforms = {
      uTime: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
      uSandbar: { value: new THREE.Vector2(this.nonnahCrashPos.x, this.nonnahCrashPos.z) },
    };
    this.waterUniforms = {
      uTime: waterUniforms.uTime,
      uCameraPos: waterUniforms.uCameraPos,
    };
    const lakeWater = new THREE.Mesh(
      new THREE.PlaneGeometry(6400, 7200, 64, 64).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        transparent: true,
        fog: false,
        uniforms: waterUniforms,
        vertexShader: `
          uniform vec3 uCameraPos;
          varying vec3 vWorldPos;
          varying float vDist;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            vDist = length(wp.xyz - uCameraPos);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform vec3 uCameraPos;
          uniform vec2 uSandbar;
          varying vec3 vWorldPos;
          varying float vDist;
          ${CHORAX_GLSL_NOISE}
          void main() {
            vec2 xz = vWorldPos.xz;
            float distFade = 1.0 - smoothstep(320.0, 2600.0, vDist);
            float e = 1.15;
            // Dual-octave swell + capillary ripples for crisp Frostbite shimmering water normals
            float wA0 = chFbm2(xz * 0.048 + vec2(uTime * 0.22, -uTime * 0.16));
            float wAx = chFbm2((xz + vec2(e, 0.0)) * 0.048 + vec2(uTime * 0.22, -uTime * 0.16));
            float wAz = chFbm2((xz + vec2(0.0, e)) * 0.048 + vec2(uTime * 0.22, -uTime * 0.16));
            float wB0 = chNoise2(xz * 0.18 + vec2(-uTime * 0.34, uTime * 0.28));
            float wBx = chNoise2((xz + vec2(e * 0.5, 0.0)) * 0.18 + vec2(-uTime * 0.34, uTime * 0.28));
            float wBz = chNoise2((xz + vec2(0.0, e * 0.5)) * 0.18 + vec2(-uTime * 0.34, uTime * 0.28));
            float sA = 0.52 * (0.24 + 0.76 * distFade);
            float sB = 0.18 * distFade;
            vec3 N = normalize(vec3((wA0 - wAx) * sA + (wB0 - wBx) * sB, 1.0, (wA0 - wAz) * sA + (wB0 - wBz) * sB));
            vec3 V = normalize(uCameraPos - vWorldPos);
            vec3 L = normalize(vec3(-0.42, 0.44, -0.79));
            vec3 R = reflect(-V, N);

            vec3 deepLake = vec3(0.028, 0.076, 0.095);
            vec3 shallows = vec3(0.078, 0.168, 0.170);
            float coveD = length(xz - uSandbar);
            float shallowMask = 1.0 - smoothstep(52.0, 175.0, coveD);
            vec3 waterCol = mix(deepLake, shallows, shallowMask);

            // Lapping shoreline ripple rings & foam around the Nonnah crash sandbar
            float ring = sin(coveD * 0.30 - uTime * 2.3 + wA0 * 3.4) * 0.5 + 0.5;
            float foam = (1.0 - smoothstep(58.0, 112.0, coveD)) * smoothstep(0.56, 0.92, ring);
            waterCol = mix(waterCol, vec3(0.62, 0.70, 0.72), foam * 0.58);

            // Crisp sky & storm-cloud deck reflection matching Chorax sky dome
            float ndv = max(dot(N, V), 0.0);
            float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.4);
            float rCloud = chFbm2(R.xz / (max(0.12, R.y) + 0.20) * 0.75 + vec2(uTime * 0.005, -uTime * 0.003));
            vec3 reflSky = mix(vec3(0.15, 0.23, 0.28), vec3(0.52, 0.60, 0.63), smoothstep(0.28, 0.78, rCloud));
            reflSky = mix(reflSky, vec3(0.42, 0.50, 0.53), pow(1.0 - max(R.y, 0.0), 2.0) * 0.65);
            vec3 col = mix(waterCol, reflSky, clamp(fresnel * 0.86, 0.0, 0.92));

            // Multi-lobe sun break specular glitter on shimmering waves
            vec3 H = normalize(L + V);
            float ndh = max(dot(N, H), 0.0);
            float spec = pow(ndh, 260.0) * 1.15 + pow(ndh, 42.0) * 0.22;
            col += vec3(0.94, 0.92, 0.84) * spec;

            float fogF = smoothstep(280.0, 2900.0, vDist);
            col = mix(col, vec3(0.425, 0.506, 0.538), fogF);
            float waterAlpha = mix(0.98, 0.86, shallowMask * 0.75);
            gl_FragColor = vec4(col, waterAlpha);
          }
        `,
      }),
    );
    lakeWater.position.y = WATER_Y;
    lakeWater.renderOrder = 1;
    this.group.add(lakeWater);

    // 2b. Multi-Layered Volumetric Ground Mist & Drifting Canyon Fog Banks (Battlefront II 2017 atmosphere)
    this.mistUniforms = {
      uTime: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
    };
    const mistSheetMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
      uniforms: this.mistUniforms,
      vertexShader: `
        varying vec3 vWorldPos;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uCameraPos;
        varying vec3 vWorldPos;
        varying vec2 vUv;
        ${CHORAX_GLSL_NOISE}
        void main() {
          vec2 p = vWorldPos.xz * 0.0024;
          float n1 = chFbm2(p + vec2(uTime * 0.016, -uTime * 0.010));
          float n2 = chFbm2(p * 2.1 + vec2(-uTime * 0.022, uTime * 0.014) + vec2(n1 * 0.6));
          float wisps = smoothstep(0.32, 0.78, n1 * 0.6 + n2 * 0.4);
          vec2 edge = smoothstep(0.0, 0.22, vUv) * smoothstep(1.0, 0.78, vUv);
          float dist = length(vWorldPos - uCameraPos);
          float nearFade = smoothstep(42.0, 190.0, dist);
          float farFade = 1.0 - smoothstep(1600.0, 2900.0, dist);
          float viewAng = abs(normalize(uCameraPos - vWorldPos).y);
          float grazingFade = smoothstep(0.04, 0.28, viewAng);
          float alpha = wisps * edge.x * edge.y * nearFade * farFade * grazingFade * 0.30;
          vec3 col = mix(vec3(0.46, 0.56, 0.60), vec3(0.76, 0.82, 0.82), smoothstep(0.45, 0.88, n2));
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    for (const [my, mz, sx, sz] of [
      [WATER_Y + 11, 1400, 1400, 2400],
      [WATER_Y + 24, -220, 1900, 2400],
      [WATER_Y + 18, -1650, 1500, 2200],
    ] as const) {
      const sheet = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz).rotateX(-Math.PI / 2), mistSheetMat);
      sheet.position.set(choraxCenterX(mz), my, mz);
      sheet.renderOrder = 2;
      this.group.add(sheet);
    }

    const mistCanvas = document.createElement('canvas');
    mistCanvas.width = mistCanvas.height = 128;
    const mctx = mistCanvas.getContext('2d')!;
    const mg = mctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    mg.addColorStop(0, 'rgba(176,200,208,0.26)');
    mg.addColorStop(0.55, 'rgba(138,168,178,0.12)');
    mg.addColorStop(1, 'rgba(110,136,146,0)');
    mctx.fillStyle = mg;
    mctx.fillRect(0, 0, 128, 128);
    const mistTex = new THREE.CanvasTexture(mistCanvas);
    mistTex.colorSpace = THREE.SRGBColorSpace;
    const mistMat = new THREE.SpriteMaterial({
      map: mistTex,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    this.mistSprites.length = 0;
    for (let mz = ESCAPE_Z + 120; mz <= START_Z - 160; mz += 310) {
      const mx = choraxCenterX(mz) + (rnd() - 0.5) * 260;
      const my = WATER_Y + 28 + rnd() * 44;
      const sp = new THREE.Sprite(mistMat);
      sp.position.set(mx, my, mz);
      const sz = 290 + rnd() * 260;
      sp.scale.set(sz * 1.85, sz * 0.52, 1);
      this.group.add(sp);
      this.mistSprites.push({
        sprite: sp,
        baseX: mx,
        baseY: my,
        amp: 26 + rnd() * 34,
        spd: 0.10 + rnd() * 0.14,
        ph: rnd() * Math.PI * 2,
      });
    }

    // 3. Natural Sculpted Photogrammetry Stone Canyon Arches & Jagged Rocky Crags
    const archMat = enhanceChoraxTerrainMaterial(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.90, metalness: 0.05 }),
    );
    const archBaseGeo = new THREE.TorusGeometry(178, 22, 14, 34, Math.PI);
    const ap = archBaseGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < ap.count; i++) {
      const axp = ap.getX(i);
      const ayp = ap.getY(i);
      const azp = ap.getZ(i);
      const crag = (fbm(axp * 0.036 + 1.3, ayp * 0.036 - 2.1, 3) - 0.5) * 12.5;
      ap.setXYZ(i, axp + crag * 0.5, ayp + crag * 0.4, azp + crag * 0.85);
    }
    archBaseGeo.computeVertexNormals();
    for (const az of [1920, 960, -1080, -1980]) {
      const ax = choraxCenterX(az);
      const ay = Math.max(WATER_Y, choraxHeightAt(ax, az));
      const arch = new THREE.Mesh(archBaseGeo, archMat);
      arch.position.set(ax, ay + 18, az);
      arch.scale.set(1.18, 0.96, 1.45);
      arch.castShadow = true;
      arch.receiveShadow = true;
      this.group.add(arch);
    }

    // Instanced photogrammetry rocky crags & coastal monoliths lining shores and lagoon shoals
    const cragGeo = new THREE.DodecahedronGeometry(9.5, 1);
    const cp = cragGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < cp.count; i++) {
      const vx = cp.getX(i), vy = cp.getY(i), vz = cp.getZ(i);
      const n = 0.72 + fbm(vx * 0.24 + 2.1, vz * 0.24 - 1.4, 2) * 0.56;
      cp.setXYZ(i, vx * n, vy * (n * 0.85), vz * n);
    }
    cragGeo.computeVertexNormals();
    const cragCount = mob ? 90 : 185;
    const cragInst = new THREE.InstancedMesh(cragGeo, archMat, cragCount);
    cragInst.receiveShadow = true;
    const cm4 = new THREE.Matrix4();
    const cq = new THREE.Quaternion();
    const csc = new THREE.Vector3();
    let ci = 0;
    for (let tries = 0; tries < 1400 && ci < cragCount; tries++) {
      const cz = ESCAPE_Z - 120 + rnd() * (START_Z - ESCAPE_Z + 220);
      const cx = choraxCenterX(cz) + (rnd() < 0.5 ? -1 : 1) * (68 + rnd() * 265);
      const cy = choraxHeightAt(cx, cz);
      if (cy < WATER_Y - 5 || cy > 96) continue;
      if (Math.hypot(cx - this.nonnahCrashPos.x, cz - this.nonnahCrashPos.z) < 76) continue;
      cq.setFromEuler(new THREE.Euler(rnd() * 0.5, rnd() * 6.28, rnd() * 0.5));
      csc.set(0.8 + rnd() * 2.4, 0.65 + rnd() * 2.1, 0.8 + rnd() * 2.4);
      cm4.compose(new THREE.Vector3(cx, cy - 1.8, cz), cq, csc);
      cragInst.setMatrixAt(ci, cm4);
      ci++;
    }
    cragInst.count = ci;
    cragInst.instanceMatrix.needsUpdate = true;
    this.group.add(cragInst);

    // 4. Instanced Dark Windswept Chorax Conifer Forests lining the misty shores, foothills & side passes
    const treeCount = mob ? 300 : 620;
    const trunkInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.55, 0.95, 7.2, 5),
      applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 0.95 }), 'weatheredTimber'),
      treeCount,
    );
    const crownInst = new THREE.InstancedMesh(
      new THREE.ConeGeometry(4.8, 16.5, 6),
      applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x1a2d22, roughness: 0.88 }), 'canvasWeave'),
      treeCount,
    );
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    let ti = 0;
    for (let tries = 0; tries < 3600 && ti < treeCount; tries++) {
      const tz = ESCAPE_Z - 160 + rnd() * (START_Z - ESCAPE_Z + 320);
      const cx = choraxCenterX(tz);
      const side = rnd() < 0.5 ? -1 : 1;
      const tx = cx + side * (42 + rnd() * 340);
      const ty = choraxHeightAt(tx, tz);
      if (ty < WATER_Y + 0.8 || ty > 105) continue;
      if (Math.hypot(tx - this.nonnahCrashPos.x, tz - this.nonnahCrashPos.z) < 62) continue;
      const s = 0.9 + rnd() * 1.35;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
      sc.set(s, s, s);
      m4.compose(new THREE.Vector3(tx, ty + 3.2 * s, tz), q, sc);
      trunkInst.setMatrixAt(ti, m4);
      m4.compose(new THREE.Vector3(tx, ty + 11.2 * s, tz), q, sc);
      crownInst.setMatrixAt(ti, m4);
      ti++;
    }
    trunkInst.count = ti;
    crownInst.count = ti;
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    this.group.add(trunkInst, crownInst);

    // 5. Detailed Battlefront II Imperial Listening Outposts, Hangar Pads & Beacon Towers + Rebel Staging Beacon
    const bunkerMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x4b555f, roughness: 0.44, metalness: 0.64 }),
      'imperialSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const bunkerDark = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.42, metalness: 0.76 }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const concreteMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x353c42, roughness: 0.82, metalness: 0.16 }),
      'ferrocrete',
      { repeatX: 3, repeatY: 3 },
    );
    const beaconRed = new THREE.MeshBasicMaterial({ color: 0xff3b2c });
    const beaconCyan = new THREE.MeshBasicMaterial({ color: 0x5ceeff });
    const slitAmber = new THREE.MeshBasicMaterial({ color: 0xffaa44 });
    this.beaconGlowMats = [beaconRed, beaconCyan];
    for (const [bz, side] of [[1820, -1], [1080, 1], [380, -1], [-980, -1], [-1860, 1]] as const) {
      const bx = choraxCenterX(bz) + side * 124;
      const by = Math.max(WATER_Y, choraxHeightAt(bx, bz));
      const bg = new THREE.Group();
      bg.position.set(bx, by, bz);

      // Reinforced landing pad apron & sloped retaining foundation
      const apron = new THREE.Mesh(new THREE.BoxGeometry(62, 6, 46), concreteMat);
      apron.position.y = 1;
      apron.receiveShadow = true;

      // Armored Imperial command bunker + side hangar bay alcove
      const hull = new THREE.Mesh(new THREE.BoxGeometry(38, 16, 26), bunkerMat);
      hull.position.set(-4, 10, 0);
      hull.castShadow = true;
      hull.receiveShadow = true;
      const hangarBay = new THREE.Mesh(new THREE.BoxGeometry(18, 11, 22), bunkerDark);
      hangarBay.position.set(20, 7.5, 0);
      const hangarFrame = new THREE.Mesh(new THREE.BoxGeometry(14, 7.2, 22.8), slitAmber);
      hangarFrame.position.set(20, 6.2, 0);
      const slitWin = new THREE.Mesh(new THREE.BoxGeometry(28, 1.4, 26.5), slitAmber);
      slitWin.position.set(-4, 13.5, 0);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(26, 6.5, 18), bunkerDark);
      roof.position.set(-4, 21, 0);

      // Rotating communications sensor dish + tall warning beacon pylon
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(8.6, 1.8, 5.0, 12, 1, true), bunkerMat);
      dish.position.set(-4, 28.5, 0);
      dish.rotation.x = 0.65;
      const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.6, 24, 6), bunkerDark);
      pylon.position.set(-18, 22, -10);
      const light = new THREE.Mesh(new THREE.SphereGeometry(1.5, 8, 8), beaconRed);
      light.position.set(-18, 35, -10);
      const light2 = new THREE.Mesh(new THREE.SphereGeometry(1.2, 8, 8), beaconRed);
      light2.position.set(-4, 32, 0);
      bg.add(apron, hull, hangarBay, hangarFrame, slitWin, roof, dish, pylon, light, light2);
      this.radarDishes.push(dish);
      this.group.add(bg);
    }

    // Southern Rebel Staging Field Pad & Transponder Beacon behind launch ridge
    const stX = choraxCenterX(START_Z + 120);
    const stY = Math.max(WATER_Y, choraxHeightAt(stX, START_Z + 120));
    const rebelPad = new THREE.Group();
    rebelPad.position.set(stX, stY, START_Z + 120);
    const rDeck = new THREE.Mesh(new THREE.CylinderGeometry(36, 40, 4, 16), concreteMat);
    const rRing = new THREE.Mesh(new THREE.TorusGeometry(32, 0.7, 6, 32).rotateX(Math.PI / 2), beaconCyan);
    rRing.position.y = 2.2;
    const rMast = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.4, 22, 6), bunkerMat);
    rMast.position.set(-28, 12, 0);
    const rLamp = new THREE.Mesh(new THREE.SphereGeometry(1.4, 8, 8), beaconCyan);
    rLamp.position.set(-28, 23.5, 0);
    rebelPad.add(rDeck, rRing, rMast, rLamp);
    this.group.add(rebelPad);

    // 5b. Upper-Sky Cooperative Hyperspace Rendezvous Trigger Zone (revealed after Nonnah jumps!)
    this.rendezvousGroup = new THREE.Group();
    this.rendezvousGroup.position.copy(this.rendezvousPos);
    const rvCyanMat = new THREE.MeshBasicMaterial({
      color: 0x62f4ff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const rvGoldMat = new THREE.MeshBasicMaterial({
      color: 0xffd864,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.rendezvousRingA = new THREE.Mesh(new THREE.TorusGeometry(62, 2.2, 8, 42), rvCyanMat);
    this.rendezvousRingB = new THREE.Mesh(new THREE.TorusGeometry(48, 1.6, 8, 36).rotateX(Math.PI / 2), rvGoldMat);
    const rvBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(14, 24, 380, 14, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x4ae4ff,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    rvBeam.position.y = -110;
    this.rendezvousGroup.add(this.rendezvousRingA, this.rendezvousRingB, rvBeam);
    this.rendezvousGroup.visible = false;
    this.group.add(this.rendezvousGroup);

    // 6. Stranded / Repairable Lambda-class T-4a Shuttle "Nonnah" (Authentic FotG lambda.glb at 1:1 20m canon scale!)
    const crashGroundY = Math.max(WATER_Y + 0.6, choraxHeightAt(this.nonnahCrashPos.x, this.nonnahCrashPos.z));
    this.nonnahCrashPos.y = crashGroundY + 3.15;

    this.nonnahGroup = new THREE.Group();
    const builtLambda = buildFotgFighterMesh('lambda');
    if (builtLambda) {
      builtLambda.model.scale.setScalar(1.0);
      this.nonnahModelRoot = builtLambda.model;
      this.nonnahFoils = builtLambda.foilPivots ?? [];
      this.nonnahPlumes = builtLambda.plumes;
      this.nonnahGroup.add(builtLambda.model);
    } else {
      const rawLambda = cloneFotgModel('lambda');
      if (rawLambda) {
        rawLambda.scale.setScalar(1.282);
        this.nonnahModelRoot = rawLambda;
        this.nonnahGroup.add(rawLambda);
      }
    }

    this.beaconRing = null;

    // Hyperspace jump flash sprite attached for Phase 3 jump-out!
    const fc = document.createElement('canvas');
    fc.width = fc.height = 128;
    const fctx = fc.getContext('2d')!;
    const fg = fctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    fg.addColorStop(0, 'rgba(255,255,255,1)');
    fg.addColorStop(0.3, 'rgba(130,235,255,0.92)');
    fg.addColorStop(1, 'rgba(30,120,255,0)');
    fctx.fillStyle = fg;
    fctx.fillRect(0, 0, 128, 128);
    const ftex = new THREE.CanvasTexture(fc);
    ftex.colorSpace = THREE.SRGBColorSpace;
    this.jumpFlashMat = new THREE.SpriteMaterial({
      map: ftex,
      color: 0xaef6ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.jumpFlashSprite = new THREE.Sprite(this.jumpFlashMat);
    this.jumpFlashSprite.scale.set(140, 140, 1);
    this.jumpFlashSprite.visible = false;
    this.group.add(this.nonnahGroup, this.jumpFlashSprite);

    // Hull wreckage & skid trail behind the Nonnah's forced landing sandbar
    HullDebrisField.buildAmbientWreckage(
      this.group,
      new THREE.Vector3(this.nonnahCrashPos.x + 22, crashGroundY + 1.2, this.nonnahCrashPos.z + 48),
      44,
      1.8,
      65,
      11,
      0.85,
      2.1,
      rnd,
    );

    // 7. 2 Rogue Squadron X-Wing Wingmen (Wedge & Zev)
    const wmSpecs: [string, THREE.Vector3][] = [
      ['Rogue Two (Wedge)', new THREE.Vector3(-28, -4, 24)],
      ['Rogue Three (Zev)', new THREE.Vector3(28, -4, 24)],
    ];
    for (const [nm, off] of wmSpecs) {
      const wg = new THREE.Group();
      const built =
        buildFotgFighterMesh('starfighter', true, undefined, undefined, true) ??
        buildXWingMesh() ??
        buildRogueLiteFighterMesh('starfighter');
      if (built) {
        built.model.scale.setScalar(1.0);
        wg.add(built.model);
      }
      this.group.add(wg);
      this.wingmen.push({
        name: nm,
        group: wg,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        offset: off,
        fireCD: 0.7 + rnd() * 0.8,
        foilPivots: built?.foilPivots ?? [],
        sfoilOpen: 0,
      });
    }

    // 8. Imperial Order of Battle across Search (Wave 0), Nonnah Defense (Waves 1-3), and Liftoff Escort (Wave 4)!
    // Wave 0 (Search through the expanded Chorax Canyon): 6 Viper Probe Droids + 6 Patrolling TIE Fighters + 4 Ridge Turrets
    const probeZs = [2080, 1640, 1220, 820, 440, 90];
    for (let i = 0; i < probeZs.length; i++) {
      const pz = probeZs[i];
      const px = choraxCenterX(pz) + (i % 2 === 0 ? -56 : 56);
      const py = Math.max(WATER_Y, choraxHeightAt(px, pz)) + 26 + (i % 3) * 8;
      this.spawnEnemy('probe', `Imperial Probe Droid ${i + 1}`, px, py, pz, 0, 24, 8.0);
    }
    for (let i = 0; i < (mob ? 4 : 6); i++) {
      const pz = 1850 - i * 310;
      const px = choraxCenterX(pz) + (i % 2 === 0 ? -110 : 110);
      this.spawnEnemy('tie_fighter', `Chorax Patrol TIE ${i + 1}`, px, 155 + (i % 3) * 22, pz, 0, 32, 9.5);
    }
    for (const [tz, offset] of [[1820, -145], [1080, 155], [380, -210], [-40, -340]] as const) {
      const tx = choraxCenterX(tz) + offset;
      const ty = Math.max(WATER_Y + 2, choraxHeightAt(tx, tz));
      this.spawnEnemy('turret', 'Imperial Laser Turret', tx, ty + 3.5, tz, 0, 38, 9.0);
    }

    // Wave 1 (Nonnah Wreck Defense 1): 2 Advancing Imperial AT-AT Walkers wading deep in Chorax Lagoon + 3 Patrol TIE Fighters + 3 TIE Bombers!
    const alphaX = choraxCenterX(LAKE_Z + 95) - 145;
    const alphaZ = LAKE_Z + 95;
    this.spawnEnemy(
      'atat',
      'Imperial Walker Alpha',
      alphaX,
      choraxHeightAt(alphaX, alphaZ),
      alphaZ,
      1,
      155,
      20,
      175,
    );
    const betaX = choraxCenterX(LAKE_Z - 210) + 55;
    const betaZ = LAKE_Z - 210;
    this.spawnEnemy(
      'atat',
      'Imperial Walker Beta',
      betaX,
      choraxHeightAt(betaX, betaZ),
      betaZ,
      1,
      155,
      20,
      180,
    );
    const scout1X = this.nonnahCrashPos.x + 128;
    const scout1Z = this.nonnahCrashPos.z + 118;
    this.spawnEnemy(
      'atst',
      'Imperial AT-ST Scout 1',
      scout1X,
      Math.max(WATER_Y - 5.2, choraxHeightAt(scout1X, scout1Z)),
      scout1Z,
      1,
      68,
      11.5,
      96,
    );
    const scout2X = this.nonnahCrashPos.x + 115;
    const scout2Z = this.nonnahCrashPos.z - 128;
    this.spawnEnemy(
      'atst',
      'Imperial AT-ST Scout 2',
      scout2X,
      Math.max(WATER_Y - 5.2, choraxHeightAt(scout2X, scout2Z)),
      scout2Z,
      1,
      68,
      11.5,
      98,
    );
    const atpt1X = this.nonnahCrashPos.x + 86;
    const atpt1Z = this.nonnahCrashPos.z + 138;
    this.spawnEnemy(
      'atpt',
      'Imperial AT-PT Assault 1',
      atpt1X,
      Math.max(WATER_Y - 2.6, choraxHeightAt(atpt1X, atpt1Z)),
      atpt1Z,
      1,
      54,
      9.2,
      82,
    );
    for (let i = 0; i < 3; i++) {
      this.spawnEnemy(
        'tie_fighter',
        `Patrol TIE ${i + 1}`,
        this.nonnahCrashPos.x - 220 + i * 95,
        175 + i * 14,
        this.nonnahCrashPos.z - 460,
        1,
        32,
        9.5,
      );
    }
    for (let i = 0; i < 3; i++) {
      this.spawnEnemy(
        'tie_bomber',
        `Scimitar TIE Bomber ${i + 1}`,
        this.nonnahCrashPos.x - 180 + i * 120,
        155 + i * 12,
        this.nonnahCrashPos.z - 590 - i * 50,
        1,
        54,
        10.5,
      );
    }

    // Wave 2 (Nonnah Wreck Defense 2): 1 Heavy Reinforcing AT-AT wading through the west lagoon + 4 Patrol TIE Fighters + 4 TIE Bombers!
    const gammaX = choraxCenterX(LAKE_Z - 90) - 140;
    const gammaZ = LAKE_Z - 90;
    this.spawnEnemy(
      'atat',
      'Imperial Walker Gamma',
      gammaX,
      choraxHeightAt(gammaX, gammaZ),
      gammaZ,
      2,
      165,
      20,
      175,
    );
    const scout3X = this.nonnahCrashPos.x + 142;
    const scout3Z = this.nonnahCrashPos.z + 45;
    this.spawnEnemy(
      'atst',
      'Imperial AT-ST Scout 3',
      scout3X,
      Math.max(WATER_Y - 5.2, choraxHeightAt(scout3X, scout3Z)),
      scout3Z,
      2,
      72,
      11.5,
      92,
    );
    const scout4X = this.nonnahCrashPos.x - 108;
    const scout4Z = this.nonnahCrashPos.z + 125;
    this.spawnEnemy(
      'atst',
      'Imperial AT-ST Scout 4',
      scout4X,
      Math.max(WATER_Y - 5.2, choraxHeightAt(scout4X, scout4Z)),
      scout4Z,
      2,
      72,
      11.5,
      96,
    );
    const atpt2X = this.nonnahCrashPos.x - 134;
    const atpt2Z = this.nonnahCrashPos.z + 78;
    this.spawnEnemy(
      'atpt',
      'Imperial AT-PT Assault 2',
      atpt2X,
      Math.max(WATER_Y - 2.6, choraxHeightAt(atpt2X, atpt2Z)),
      atpt2Z,
      2,
      58,
      9.2,
      80,
    );
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy(
        'tie_fighter',
        `Obsidian TIE Fighter ${i + 1}`,
        this.nonnahCrashPos.x + 240 - i * 85,
        185 + i * 12,
        this.nonnahCrashPos.z + 490,
        2,
        34,
        9.5,
      );
    }
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy(
        'tie_bomber',
        `Gamma TIE Bomber ${i + 1}`,
        this.nonnahCrashPos.x + 210 - i * 105,
        162 + i * 14,
        this.nonnahCrashPos.z + 620 + i * 50,
        2,
        56,
        10.5,
      );
    }

    // Wave 3 (Final Wreck Siege before Liftoff): 2 Pincer AT-ST Walkers + 4 Patrol TIE Fighters + 5 TIE Bombers!
    const scout5X = this.nonnahCrashPos.x + 132;
    const scout5Z = this.nonnahCrashPos.z - 88;
    this.spawnEnemy(
      'atst',
      'Imperial AT-ST Scout 5',
      scout5X,
      Math.max(WATER_Y - 5.2, choraxHeightAt(scout5X, scout5Z)),
      scout5Z,
      3,
      74,
      11.5,
      88,
    );
    const scout6X = this.nonnahCrashPos.x - 116;
    const scout6Z = this.nonnahCrashPos.z - 104;
    this.spawnEnemy(
      'atst',
      'Imperial AT-ST Scout 6',
      scout6X,
      Math.max(WATER_Y - 5.2, choraxHeightAt(scout6X, scout6Z)),
      scout6Z,
      3,
      74,
      11.5,
      90,
    );
    const atpt3X = this.nonnahCrashPos.x + 92;
    const atpt3Z = this.nonnahCrashPos.z - 122;
    this.spawnEnemy(
      'atpt',
      'Imperial AT-PT Assault 3',
      atpt3X,
      Math.max(WATER_Y - 2.6, choraxHeightAt(atpt3X, atpt3Z)),
      atpt3Z,
      3,
      60,
      9.2,
      78,
    );
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy(
        'tie_fighter',
        `Tempest TIE Fighter ${i + 1}`,
        this.nonnahCrashPos.x - 260 + i * 110,
        195,
        this.nonnahCrashPos.z - 520,
        3,
        35,
        9.5,
      );
    }
    for (let i = 0; i < (mob ? 4 : 5); i++) {
      const ang = (i / 5) * Math.PI * 2;
      this.spawnEnemy(
        'tie_bomber',
        `Death Squadron Bomber ${i + 1}`,
        this.nonnahCrashPos.x + Math.cos(ang) * 620,
        168 + (i % 3) * 14,
        this.nonnahCrashPos.z + Math.sin(ang) * 620,
        3,
        58,
        10.5,
      );
    }

    // Wave 4 (Airborne Escort Interception after Nonnah Lifts Off!): 4 TIE Fighters + 3 TIE Bombers + 2 TIE Interceptors!
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy(
        'tie_fighter',
        `Pursuit TIE Fighter ${i + 1}`,
        choraxCenterX(-980) + (i - 1.5) * 95,
        235 + i * 14,
        -980 - i * 55,
        4,
        35,
        9.5,
      );
    }
    for (let i = 0; i < 3; i++) {
      this.spawnEnemy(
        'tie_bomber',
        `Intercept Bomber ${i + 1}`,
        choraxCenterX(-1140) + (i - 1) * 110,
        225 + i * 12,
        -1180 - i * 50,
        4,
        56,
        10.5,
      );
    }
    for (let i = 0; i < 2; i++) {
      this.spawnEnemy(
        'tie_interceptor',
        `Elite TIE Interceptor ${i + 1}`,
        choraxCenterX(-1960) + (i === 0 ? -150 : 150),
        295,
        -2060,
        4,
        44,
        9.5,
      );
    }

    // 9. Imperial Lambda Dropship Shuttles that physically fly in and drop AT-AT / AT-ST walkers (zero pop-in!)
    this.buildImperialDropships();
  }

  private buildImperialDropships(): void {
    const waveWalkers = (w: number) =>
      this.enemies.filter((e) => e.wave === w && (e.kind === 'atat' || e.kind === 'atst' || e.kind === 'atpt'));

    const buildOne = (wave: number, payload: ChoraxEnemy[], approachOffX: number, approachOffZ: number) => {
      if (payload.length === 0) return;
      const dropX = payload.reduce((s, e) => s + e.spawnPos.x, 0) / payload.length;
      const dropZ = payload.reduce((s, e) => s + e.spawnPos.z, 0) / payload.length;
      const dropGroundY = Math.max(WATER_Y, choraxHeightAt(dropX, dropZ));
      const dropPos = new THREE.Vector3(dropX, dropGroundY + 56, dropZ);
      const startPos = new THREE.Vector3(dropX + approachOffX, 420, dropZ + approachOffZ);
      const exitPos = new THREE.Vector3(dropX - approachOffX * 0.9, 540, dropZ - approachOffZ * 0.9);

      const g = new THREE.Group();
      let foils: FoilPivot[] = [];
      let plumes: THREE.Group[] = [];
      let fallbackShip: THREE.Object3D | null = null;
      const built = buildFotgFighterMesh('lambda', true);
      if (built) {
        built.model.scale.setScalar(1.55); // Fallback Lambda while sentinel_shuttle.glb loads
        foils = built.foilPivots ?? [];
        plumes = built.plumes;
        fallbackShip = built.model;
        g.add(built.model);
      } else {
        const raw = cloneFotgModel('lambda');
        if (raw) {
          raw.scale.setScalar(1.95);
          fallbackShip = raw;
          g.add(raw);
        }
      }

      // Mount authentic Imperial Sentinel-Class Landing Craft (sentinel_shuttle.glb) for Chorax reinforcement drops
      const mountSentinel = (mdl: THREE.Group) => {
        mdl.scale.setScalar(1.08);
        g.add(mdl);
        attachCapitalEngineGlows(mdl, 'sentinel_shuttle', {
          color: 0x6ce4ff,
          lite: this.game.isMobileGraphics,
          flareScale: 2.8,
        });
        if (fallbackShip) fallbackShip.visible = false;
      };
      const cachedSent = cloneFotgModel('sentinel_shuttle');
      if (cachedSent) {
        mountSentinel(cachedSent);
      } else {
        void loadFotgModel('sentinel_shuttle', this.game.isMobileGraphics)
          .then((m) => { if (m) mountSentinel(m); })
          .catch(() => {});
      }

      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(3.6, 11.5, 58, 12, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0x62e8ff,
          transparent: true,
          opacity: 0.28,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      beam.position.set(0, -32, 0);
      beam.visible = false;
      g.add(beam);

      g.visible = false;
      this.group.add(g);
      this.dropships.push({
        wave,
        phase: 'idle',
        group: g,
        foils,
        plumes,
        beam,
        pos: startPos.clone(),
        startPos,
        dropPos,
        exitPos,
        t: 0,
        payload,
      });
    };

    const w1 = waveWalkers(1);
    buildOne(1, w1.slice(0, 2), -680, -780);
    buildOne(1, w1.slice(2), 620, -680);
    buildOne(2, waveWalkers(2), -640, 740);
    buildOne(3, waveWalkers(3), 580, -740);
  }

  private getAtAtWakeTexture(): THREE.CanvasTexture {
    if (this.atatWakeTex) return this.atatWakeTex;
    const sz = 128;
    const c = document.createElement('canvas');
    c.width = c.height = sz;
    const ctx = c.getContext('2d')!;
    const cx = sz * 0.5;
    // Soft inner splash foam around the submerged AT-AT shin
    const inner = ctx.createRadialGradient(cx, cx, 8, cx, cx, 34);
    inner.addColorStop(0, 'rgba(215, 240, 244, 0.0)');
    inner.addColorStop(0.35, 'rgba(225, 246, 250, 0.62)');
    inner.addColorStop(0.68, 'rgba(170, 214, 222, 0.28)');
    inner.addColorStop(1, 'rgba(140, 195, 205, 0.0)');
    ctx.fillStyle = inner;
    ctx.fillRect(0, 0, sz, sz);

    // Concentric outer wading ripple rings
    for (const [r, alpha, lw] of [
      [38, 0.38, 3.2],
      [52, 0.22, 2.2],
    ] as const) {
      ctx.strokeStyle = `rgba(218, 242, 246, ${alpha})`;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(cx, cx, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.atatWakeTex = tex;
    return tex;
  }

  private buildAtAtWaterWake(g: THREE.Group): AtAtWaterWake {
    const root = new THREE.Group();
    root.renderOrder = 2;
    const ringGeo = new THREE.PlaneGeometry(7.8, 7.8).rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      map: this.getAtAtWakeTexture(),
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    // Exact waterline shin coordinates of FotG atat.glb (scaled 0.86)
    const legOffsets: [number, number][] = [
      [-3.89, 5.52],
      [3.89, 3.8],
      [-3.88, -12.02],
      [3.89, -13.75],
    ];
    const rings: THREE.Mesh[] = [];
    for (const [lx, lz] of legOffsets) {
      const m = new THREE.Mesh(ringGeo, ringMat);
      m.position.set(lx, 0, lz);
      m.renderOrder = 2;
      root.add(m);
      rings.push(m);
    }
    g.add(root);
    return { root, rings };
  }

  private buildAtStWaterWake(g: THREE.Group): AtAtWaterWake {
    const root = new THREE.Group();
    root.renderOrder = 2;
    const ringGeo = new THREE.PlaneGeometry(5.6, 5.6).rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      map: this.getAtAtWakeTexture(),
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const legOffsets: [number, number][] = [
      [-2.45, -0.45],
      [2.45, -0.45],
    ];
    const rings: THREE.Mesh[] = [];
    for (const [lx, lz] of legOffsets) {
      const m = new THREE.Mesh(ringGeo, ringMat);
      m.position.set(lx, 0, lz);
      m.renderOrder = 2;
      root.add(m);
      rings.push(m);
    }
    g.add(root);
    return { root, rings };
  }

  private syncAtAtWaterWake(e: ChoraxEnemy): void {
    const wake = e.waterWake;
    if (!wake) return;
    const submergedDepth = WATER_Y - e.group.position.y;
    const minSub = e.kind === 'atst' || e.kind === 'atpt' ? 0.35 : 1.2;
    if (!e.alive || submergedDepth < minSub) {
      wake.root.visible = false;
      return;
    }
    wake.root.visible = true;
    wake.root.position.y = submergedDepth + 0.08;
    for (let i = 0; i < wake.rings.length; i++) {
      const pulse = 1.0 + Math.sin(e.phase * 2.6 + i * 1.57) * 0.16;
      wake.rings[i].scale.set(pulse, 1, pulse);
    }
  }

  private buildAtAtMesh(g: THREE.Group): AtAtHeadRig | null {
    const fotgAtAt = cloneFotgModel('atat');
    if (!fotgAtAt) return null;

    // Authentic Fate of the Galaxy AT-AT Walker scaled to ~36 m tactical valley assault height
    fotgAtAt.scale.setScalar(0.86);
    let headRig: AtAtHeadRig | null = null;

    fotgAtAt.traverse((obj) => {
      if (headRig || !(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      m.geometry = m.geometry.clone();
      const posAttr = m.geometry.getAttribute('position') as THREE.BufferAttribute;
      if (!posAttr) return;
      const idxList: number[] = [];
      const restList: number[] = [];
      const wList: number[] = [];
      for (let vi = 0; vi < posAttr.count; vi++) {
        const vx = posAttr.getX(vi);
        const vy = posAttr.getY(vi);
        const vz = posAttr.getZ(vi);
        if (vz > 14.9 && vy > -5.5) {
          const w = smoothstep(14.9, 17.0, vz);
          if (w > 1e-4) {
            idxList.push(vi);
            restList.push(vx, vy, vz);
            wList.push(w);
          }
        }
      }
      if (idxList.length > 0) {
        headRig = {
          mesh: m,
          posAttr,
          indices: new Uint32Array(idxList),
          restPos: new Float32Array(restList),
          weights: new Float32Array(wList),
          pivotY: -0.8,
          pivotZ: 15.6,
          lastYaw: 99,
          lastPitch: 99,
        };
      }
    });

    if (headRig) {
      this.applyAtAtHeadPose(headRig, 0, 0.14);
      (headRig as AtAtHeadRig).mesh.geometry.computeVertexNormals();
    }

    fotgAtAt.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(fotgAtAt);
    fotgAtAt.position.y = -box.min.y;
    g.add(fotgAtAt);
    return headRig;
  }

  private applyAtAtHeadPose(skin: AtAtHeadRig, yaw: number, pitchDown: number): void {
    if (Math.abs(yaw - skin.lastYaw) < 0.005 && Math.abs(pitchDown - skin.lastPitch) < 0.005) return;
    skin.lastYaw = yaw;
    skin.lastPitch = pitchDown;
    const totalPitch = 0.98 + pitchDown;
    const { posAttr, indices, restPos, weights, pivotY, pivotZ } = skin;
    for (let i = 0; i < indices.length; i++) {
      const w = weights[i];
      const rx = restPos[i * 3];
      const ry = restPos[i * 3 + 1] - pivotY;
      const rz = restPos[i * 3 + 2] - pivotZ;
      const p = totalPitch * w;
      const cp = Math.cos(p);
      const sp = Math.sin(p);
      const py = ry * cp - rz * sp;
      const pz = ry * sp + rz * cp;
      const yw = yaw * w;
      const cy = Math.cos(yw);
      const sy = Math.sin(yw);
      const fx = rx * cy + pz * sy;
      const fz = -rx * sy + pz * cy;
      posAttr.setXYZ(indices[i], fx, py + pivotY, fz + pivotZ);
    }
    posAttr.needsUpdate = true;
  }

  private spawnEnemy(
    kind: ChoraxEnemy['kind'],
    name: string,
    x: number,
    y: number,
    z: number,
    wave: number,
    hp: number,
    radius: number,
    stopDist = 185,
  ): void {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    let headRig: AtAtHeadRig | null = null;
    let atatRig: AtAtRigController | null = null;
    let atstRig: AtStRigController | null = null;
    let atptRig: AtPtRigController | null = null;
    let atstHead: THREE.Object3D | null = null;
    let atstLegL: THREE.Object3D | null = null;
    let atstLegR: THREE.Object3D | null = null;
    let waterWake: AtAtWaterWake | null = null;

    if (kind === 'probe') {
      const m = cloneFotgModel('probe');
      if (m) {
        m.scale.setScalar(2.8);
        g.add(m);
      }
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.7, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3828 }));
      eye.position.set(0, 0.5, 2.4);
      g.add(eye);
    } else if (kind === 'tie_fighter' || kind === 'tie_interceptor' || kind === 'tie_bomber') {
      const built =
        buildFotgFighterMesh(kind, true) ??
        buildRogueLiteFighterMesh(kind);
      if (built) {
        built.model.scale.setScalar(1.0);
        g.add(built.model);
      }
    } else if (kind === 'atat') {
      atatRig = createAtAtRig();
      if (atatRig) {
        atatRig.root.scale.setScalar(0.86);
        g.add(atatRig.root);
      } else {
        headRig = this.buildAtAtMesh(g);
      }
      waterWake = this.buildAtAtWaterWake(g);
    } else if (kind === 'atst') {
      atstRig = createAtStRig();
      if (atstRig) {
        atstRig.root.scale.setScalar(1.85);
        atstHead = atstRig.headNode;
        atstLegL = atstRig.legLeftNode;
        atstLegR = atstRig.legRightNode;
        g.add(atstRig.root);
      }
      waterWake = this.buildAtStWaterWake(g);
    } else if (kind === 'atpt') {
      // Iconic Rogue Squadron Imperial AT-PT Assault Walker (atpt.glb GPU rig scaled 2.65x for aerial readability)
      const fbAtPt = new THREE.Mesh(
        new THREE.BoxGeometry(3.4, 7.2, 4.4),
        applyPbrSurface(
          new THREE.MeshStandardMaterial({ color: 0x76828e, roughness: 0.55, metalness: 0.45 }),
          'imperialSteel',
        ),
      );
      fbAtPt.position.y = 4.5;
      g.add(fbAtPt);
      const mountAtPt = (lateAttach: boolean) => {
        const rig = createAtPtRig();
        if (!rig) return false;
        rig.root.scale.setScalar(2.65);
        g.add(rig.root);
        atptRig = rig;
        if (lateAttach) enemyRef.atptRig = rig;
        fbAtPt.visible = false;
        return true;
      };
      if (!mountAtPt(false)) {
        void loadFotgModel('atpt', this.game.isMobileGraphics)
          .then(() => { mountAtPt(true); })
          .catch(() => {});
      }
      waterWake = this.buildAtStWaterWake(g);
    } else {
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(4.2, 5.6, 5.2, 8),
        applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x525a64, roughness: 0.6, metalness: 0.5 }), 'imperialDarkSteel'),
      );
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(3.4, 10, 8),
        applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x76828e, roughness: 0.45, metalness: 0.55 }), 'imperialSteel'),
      );
      dome.position.y = 3.0;
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 0.65, 6.4, 6).rotateX(Math.PI / 2),
        applyPbrSurface(new THREE.MeshStandardMaterial({ color: 0x20262e, metalness: 0.8, roughness: 0.3 }), 'imperialDarkSteel'),
      );
      barrel.position.set(0, 3.4, 3.4);
      g.add(base, dome, barrel);
    }

    this.group.add(g);
    const hitYOffset = kind === 'atat' ? 26 : kind === 'atst' ? 10.8 : kind === 'atpt' ? 7.0 : 0;
    const hitPos = new THREE.Vector3(x, y + hitYOffset, z);
    const vel = new THREE.Vector3();
    const enemyRef: ChoraxEnemy = {
      id: `${kind}-${this.enemies.length}`,
      kind,
      name,
      group: g,
      pos: new THREE.Vector3(x, y, z),
      spawnPos: new THREE.Vector3(x, y, z),
      vel,
      hp,
      maxHp: hp,
      radius,
      alive: true,
      active: wave === 0,
      fireCD: 1.0 + this.rnd() * 1.4,
      phase: this.rnd() * 6.28,
      wave,
      headRig,
      atatRig,
      atstRig,
      atptRig,
      atstHead,
      atstLegL,
      atstLegR,
      waterWake,
      stopDist,
      fallT: 0,
      target: null as unknown as SpaceTarget,
    };
    enemyRef.target = {
      pos: hitPos,
      vel,
      radius,
      alive: wave === 0,
      name,
      isCapitalPart: kind === 'atat' || kind === 'atst' || kind === 'atpt',
      damage: (amt: number) => this.damageEnemy(enemyRef, amt),
    };
    this.enemies.push(enemyRef);
  }

  private syncNonnahFoilAndPlumes(openFrac: number, enginesLit: boolean): void {
    this.nonnahFoilOpen = clamp(openFrac, 0, 1);
    for (let i = 0; i < this.nonnahFoils.length; i++) {
      const fp = this.nonnahFoils[i];
      // Slight asymmetric damaged droop on right wing while crashed (`openFrac === 0`)
      const crashedAngle = i === 1 && openFrac < 0.05 ? fp.closedAngle * 0.86 : fp.closedAngle;
      fp.group.rotation.z = lerp(crashedAngle, fp.openAngle, this.nonnahFoilOpen);
    }
    for (let i = 0; i < this.nonnahPlumes.length; i++) {
      this.nonnahPlumes[i].visible = enginesLit;
    }
  }

  private resetEntities(): void {
    this.nonnahHp = this.nonnahMaxHp;
    this.nonnahState = 'crashed';
    this.nonnahPos.copy(this.nonnahCrashPos);
    this.nonnahVel.set(0, 0, 0);
    this.nonnahQuat.setFromEuler(new THREE.Euler(0.11, -0.42, -0.24, 'YXZ'));
    this.nonnahGroup.visible = true;
    this.nonnahGroup.position.copy(this.nonnahPos);
    this.nonnahGroup.quaternion.copy(this.nonnahQuat);
    this.syncNonnahFoilAndPlumes(0, false);
    if (this.beaconRing) this.beaconRing.visible = false;
    if (this.jumpFlashSprite) this.jumpFlashSprite.visible = false;
    this.rendezvousGroup.visible = false;

    for (const ds of this.dropships) {
      ds.phase = 'idle';
      ds.t = 0;
      ds.pos.copy(ds.startPos);
      ds.group.position.copy(ds.pos);
      ds.group.visible = false;
      ds.beam.visible = false;
    }

    for (const e of this.enemies) {
      e.hp = e.maxHp;
      e.alive = true;
      e.fallT = 0;
      e.walkPhase = 0;
      e.deploying = false;
      e.pos.copy(e.spawnPos);
      if (e.kind === 'atat') {
        e.pos.y = choraxHeightAt(e.pos.x, e.pos.z);
      } else if (e.kind === 'atst') {
        e.pos.y = Math.max(WATER_Y - 5.2, choraxHeightAt(e.pos.x, e.pos.z));
      } else if (e.kind === 'atpt') {
        e.pos.y = Math.max(WATER_Y - 2.6, choraxHeightAt(e.pos.x, e.pos.z));
      }
      e.vel.set(0, 0, 0);
      e.group.position.copy(e.pos);
      e.group.rotation.set(0, 0, 0);
      e.atatRig?.reset();
      e.atstRig?.reset();
      e.atptRig?.reset();
      if (e.atstHead) e.atstHead.rotation.set(0, 0, 0);
      if (e.atstLegL) e.atstLegL.rotation.set(0, 0, 0);
      if (e.atstLegR) e.atstLegR.rotation.set(0, 0, 0);
      if (e.kind === 'atat' || e.kind === 'atst' || e.kind === 'atpt') this.syncAtAtWaterWake(e);
      e.active = e.wave === 0;
      e.target.alive = e.active;
      const resetYOff = e.kind === 'atat' ? 26 : e.kind === 'atst' ? 10.8 : e.kind === 'atpt' ? 7.0 : 0;
      e.target.pos.set(e.pos.x, e.pos.y + resetYOff, e.pos.z);
      e.group.visible = e.active;
    }
  }

  private clearBolts(): void {
    for (const b of this.bolts) this.group.remove(b.mesh);
    this.bolts.length = 0;
  }

  update(dt: number): void {
    if (!this.active) return;
    this.elapsed += dt;
    this.nonnahHitToastCD = Math.max(0, this.nonnahHitToastCD - dt);
    if (this.waterUniforms) {
      this.waterUniforms.uTime.value = this.elapsed;
      this.waterUniforms.uCameraPos.value.copy(this.game.camera.position);
    }
    if (this.skyUniforms) {
      this.skyUniforms.uTime.value = this.elapsed;
    }
    if (this.mistUniforms) {
      this.mistUniforms.uTime.value = this.elapsed;
      this.mistUniforms.uCameraPos.value.copy(this.game.camera.position);
    }
    for (let i = 0; i < this.mistSprites.length; i++) {
      const ms = this.mistSprites[i];
      ms.sprite.position.x = ms.baseX + Math.sin(this.elapsed * ms.spd + ms.ph) * ms.amp;
      ms.sprite.position.y = ms.baseY + Math.cos(this.elapsed * ms.spd * 0.7 + ms.ph) * 4.5;
    }
    if (this.beaconGlowMats.length > 0) {
      const pulse = 0.65 + 0.35 * Math.sin(this.elapsed * 3.8);
      this.beaconGlowMats[0].color.setRGB(1.0 * pulse, 0.22 * pulse, 0.16 * pulse);
      if (this.beaconGlowMats[1]) {
        const p2 = 0.72 + 0.28 * Math.cos(this.elapsed * 2.9);
        this.beaconGlowMats[1].color.setRGB(0.36 * p2, 0.94 * p2, 1.0 * p2);
      }
    }

    if (this.awaitingShipSelect) return;

    const ship = this.game.activeShip;
    if (!ship) return;

    if (this.phase === 'intro') {
      this.updateIntroCutscene(dt, ship);
      return;
    }

    if (this.phase === 'extracting' && this.extractJumpT > 0) {
      this.updateExtractionCutscene(dt, ship);
      return;
    }

    if (this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) {
        this.respawnTimer = 0;
        if (this.game.onNonnahRespawnReady) {
          this.awaitingShipSelect = true;
          this.game.onNonnahRespawnReady();
        } else {
          this.deployRespawnShip(this.playerVariant);
        }
      }
      return;
    }

    // Chorax ceiling & lake/mountain floor safety (high ceiling for upper-sky hyperspace extraction!)
    if (ship.pos.y > 760) ship.pos.y = 760;
    const minGround = Math.max(WATER_Y, choraxHeightAt(ship.pos.x, ship.pos.z)) + 4.5;
    if (ship.pos.y < minGround && ship.state === 'flying') {
      ship.pos.y = minGround;
    }
    if (ship.state === 'destroyed' && !this.failed && !this.completed) {
      this.respawnTimer = 1.15;
      return;
    }

    for (const d of this.radarDishes) d.rotation.y += dt * 0.75;
    if (this.beaconRing && this.beaconRing.visible) {
      this.beaconRing.rotation.z += dt * 1.1;
      this.beaconRing.scale.setScalar(0.92 + Math.sin(this.elapsed * 4.0) * 0.12);
    }
    if (this.rendezvousGroup.visible) {
      if (this.rendezvousRingA) this.rendezvousRingA.rotation.z += dt * 0.85;
      if (this.rendezvousRingB) this.rendezvousRingB.rotation.y -= dt * 1.1;
    }

    // Hyperspace escape flash decay
    if (this.jumpFlashT > 0 && this.jumpFlashSprite && this.jumpFlashMat) {
      this.jumpFlashT = Math.max(0, this.jumpFlashT - dt);
      this.jumpFlashMat.opacity = this.jumpFlashT / 0.85;
      const sc = 110 + (1 - this.jumpFlashT / 0.85) * 180;
      this.jumpFlashSprite.scale.set(sc, sc, 1);
      if (this.jumpFlashT <= 0) this.jumpFlashSprite.visible = false;
    }

    // Smoke & welding sparks while the Lambda Shuttle Nonnah is stranded on the Chorax sandbar
    if (this.nonnahState === 'crashed') {
      this.smokeAcc += dt;
      if (this.smokeAcc >= 0.22) {
        this.smokeAcc = 0;
        this.game.fx.burst(this.nonnahPos, 0x2a2e34, 2, 9, { life: 1.5, gravity: -4.5 });
        this.game.fx.burst(this.nonnahPos, this.stage >= 1 ? 0x62f2ff : 0xff7a28, 2, 7, { life: 0.55, gravity: 2 });
      }
    }

    // ------------------------------------------------------------------------
    // PHASE 1 (stage = 0): Search the Chorax Fog for the Lambda Shuttle Wreck
    // ------------------------------------------------------------------------
    if (this.stage === 0) {
      if (ship.pos.z < 1780) {
        this.radio('patrols', 'WEDGE: Imperial TIE patrols and Probe Droids in the canyon mist! Keep searching north!', '#86ecff');
      }
      if (ship.pos.z < 420) {
        this.radio('ping', 'ZEV: Picking up a faint Rebel transponder signal from the eastern lake sandbar!', '#ffd84f');
      }
      if (ship.pos.distanceTo(this.nonnahCrashPos) < 460) {
        this.stage = 1;
        this.defendWave = 1;
        this.defendTimer = 0;
        if (this.beaconRing) this.beaconRing.visible = true;
        this.activateWave(1);
        this.radio(
          'found_nonnah',
          'NONNAH CREW: Rogue Leader, you found us! Imperial Lambda dropships are inbound with walkers and bombers - hold them off while we repair!',
          '#62f4ff',
        );
      }
    }

    // ------------------------------------------------------------------------
    // PHASE 2 (stage = 1): Defend the Stranded Lambda Shuttle (AT-ATs + 3 Waves)
    // ------------------------------------------------------------------------
    if (this.stage === 1 && !this.failed && !this.completed) {
      this.defendTimer += dt;
      const activeThreats = this.countActiveShuttleThreats();

      if (this.defendWave === 1 && (activeThreats === 0 || this.defendTimer >= 48)) {
        this.defendWave = 2;
        this.activateWave(2);
        this.radio(
          'wave2',
          'WEDGE: Second Imperial strike wave! Another AT-AT walker and TIE Bombers inbound on the Nonnah!',
          '#ffaa48',
        );
      } else if (this.defendWave === 2 && (activeThreats === 0 || this.defendTimer >= 96)) {
        this.defendWave = 3;
        this.activateWave(3);
        this.radio(
          'wave3',
          'NONNAH CREW: Repairs at 75%! Heavy squadron of TIE Bombers diving in - hold them off just a little longer!',
          '#ff8250',
        );
      } else if (this.defendWave === 3 && activeThreats === 0 && this.defendTimer >= 36) {
        this.beginNonnahLiftoff();
      } else if (this.defendWave === 3 && this.defendTimer >= 118 && this.countActiveBombersAndWalkers() === 0) {
        this.beginNonnahLiftoff();
      }
    }

    // ------------------------------------------------------------------------
    // PHASE 3 (stage = 2): Lambda Shuttle Liftoff & Airborne Escort to Escape!
    // ------------------------------------------------------------------------
    if (this.stage === 2 && !this.failed && !this.completed) {
      this.updateNonnahFlight(dt);
    }

    // ------------------------------------------------------------------------
    // PHASE 4 (stage = 3): Cooperative Skyward Extraction Rendezvous Zone
    // ------------------------------------------------------------------------
    if (this.stage === 3 && this.extractionActive && !this.failed && !this.completed) {
      if (ship.pos.distanceTo(this.rendezvousPos) < 135) {
        this.phase = 'extracting';
        this.extractJumpT = 0.001;
        this.extractJumped = false;
        this.clearBolts();
        this.rendezvousGroup.visible = false;
        this.radio(
          'extract_jump',
          'WEDGE: All wings locked on extraction vector - folding S-foils and jumping to hyperspace together!',
          '#78f4ff',
        );
        return;
      }
    }

    this.updateDropships(dt);
    this.updateWingmen(dt, ship.pos, ship.forward);
    this.updateEnemies(dt, ship.pos);
    this.updateBolts(dt, ship.pos);
  }

  private updateIntroCutscene(dt: number, ship: Ship): void {
    this.introT += dt;
    const t = this.introT;
    const cam = this.game.camera;
    const inp = this.game.input;

    const startX = choraxCenterX(START_Z);
    const groundY = Math.max(WATER_Y, choraxHeightAt(startX, START_Z));
    const liftFrac = smoothstep(0, 2.5, t);
    const zNow = lerp(START_Z + 80, START_Z - 95, smoothstep(0, 4.6, t));
    const xNow = choraxCenterX(zNow);
    const yNow = lerp(groundY + 18, groundY + 96, liftFrac);

    ship.pos.set(xNow, yNow, zNow);
    ship.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    ship.sfoilTarget = t > 1.05 ? 1 : 0;
    ship.speed = lerp(38, 102, liftFrac);
    ship.throttle = lerp(0.45, 0.78, liftFrac);
    ship.sync();
    this.game.player.pos.copy(ship.pos);

    for (let i = 0; i < this.wingmen.length; i++) {
      const wm = this.wingmen[i];
      const wOff = wm.offset;
      wm.pos.set(xNow + wOff.x, lerp(groundY + 16, yNow + wOff.y, smoothstep(0.15, 2.7, t)), zNow + wOff.z);
      wm.group.position.copy(wm.pos);
      wm.group.rotation.set(0, Math.PI, 0);
      this.syncWingmanFoils(wm, ship.sfoilTarget, dt);
    }

    if (t < 2.4) {
      // Shot 1: Low-angle lift-off sweep tracking Rogue Leader & wingmen ascending out of the misty highland staging ridge
      const u = t / 2.4;
      cam.fov = 58;
      cam.updateProjectionMatrix();
      cam.position.set(
        xNow + lerp(-19, -9, u),
        yNow + lerp(2.5, 7.2, u),
        zNow + lerp(-24, 18, u),
      );
      cam.lookAt(xNow + 1.2, yNow + 0.8, zNow - 10);
    } else {
      // Shot 2: Dramatic recon glide revealing the towering Chorax cliff walls and canyon valley ahead
      const u = clamp((t - 2.4) / 2.2, 0, 1);
      cam.fov = lerp(54, 72, u);
      cam.updateProjectionMatrix();
      cam.position.set(
        lerp(xNow - 36, xNow, u),
        lerp(yNow + 26, yNow + 5.5, u),
        lerp(zNow - 85, zNow + 18, u),
      );
      cam.lookAt(
        lerp(choraxCenterX(zNow - 620), xNow, u),
        lerp(groundY + 52, yNow - 1.5, u),
        lerp(zNow - 620, zNow - 70, u),
      );
    }

    const skip =
      t > 0.4 &&
      (inp.pressed('Space') ||
        inp.pressed('Enter') ||
        inp.pressed('Escape') ||
        inp.mousePressed(0) ||
        inp.padPressed(PAD.A) ||
        inp.padPressed(PAD.START));

    if (t >= 4.6 || skip) {
      this.phase = 'combat';
      ship.sfoilTarget = 1;
      ship.placeFlying(xNow, Math.max(groundY + 86, yNow), zNow, Math.PI, 98);
      cam.fov = 72;
      cam.updateProjectionMatrix();
      cam.position.set(ship.pos.x, ship.pos.y + 5.5, ship.pos.z + 18);
      cam.lookAt(ship.pos.x, ship.pos.y - 1.5, ship.pos.z - 60);
      this.game.hud.toast('Search the Chorax Canyon - Locate the Lambda Shuttle Nonnah', '#78ecff');
    }
  }

  private updateExtractionCutscene(dt: number, ship: Ship): void {
    this.extractJumpT += dt;
    const t = this.extractJumpT;
    const cam = this.game.camera;
    const climbU = clamp(t / 2.2, 0, 1);

    const sx = this.rendezvousPos.x;
    const sy = lerp(this.rendezvousPos.y, this.rendezvousPos.y + 130, climbU);
    const sz = lerp(this.rendezvousPos.z, this.rendezvousPos.z - 320, climbU);

    ship.pos.set(sx, sy, sz);
    ship.q.setFromEuler(new THREE.Euler(-0.22, Math.PI, 0, 'YXZ'));
    ship.sfoilTarget = t > 0.85 ? 0 : 1;
    ship.boosting = t > 1.35;
    ship.speed = t > 1.95 ? 420 : 128;
    ship.throttle = 1.0;
    ship.sync();
    this.game.player.pos.copy(ship.pos);

    for (const wm of this.wingmen) {
      wm.pos.set(sx + wm.offset.x * 0.9, sy + wm.offset.y * 0.75, sz + 18);
      wm.group.position.copy(wm.pos);
      wm.group.quaternion.copy(ship.q);
      wm.group.visible = !this.extractJumped;
      this.syncWingmanFoils(wm, ship.sfoilTarget, dt);
    }

    if (!this.extractJumped && t >= 2.05) {
      this.extractJumped = true;
      ship.group.visible = false;
      this.game.fx.flash(ship.pos, 0xb8f6ff, 36, 0.55);
      this.game.fx.burst(ship.pos, 0x74ecff, 62, 46, { life: 0.78, gravity: 0 });
      this.game.audio.hyperspaceJump();
      this.game.hud.flare('#b8f4ff', 0.85, 0.5, 0.5, 0.48);
    }

    const anchorY = this.extractJumped ? lerp(this.rendezvousPos.y, this.rendezvousPos.y + 130, 2.05 / 2.2) : sy;
    const anchorZ = this.extractJumped ? lerp(this.rendezvousPos.z, this.rendezvousPos.z - 320, 2.05 / 2.2) : sz;
    cam.fov = 58;
    cam.updateProjectionMatrix();
    cam.position.set(sx - 11, anchorY - 2.5, anchorZ + 26);
    cam.lookAt(sx, anchorY + 6, anchorZ - 95);

    if (t >= 2.75) {
      ship.group.visible = true;
      this.finishMissionVictory();
    }
  }

  private updateDropships(dt: number): void {
    for (const ds of this.dropships) {
      if (ds.phase === 'idle' || ds.phase === 'done') continue;
      ds.t += dt;

      if (ds.phase === 'inbound') {
        const dur = 5.4;
        const u = smoothstep(0, dur, ds.t);
        ds.pos.lerpVectors(ds.startPos, ds.dropPos, u);
        ds.group.position.copy(ds.pos);
        ds.group.lookAt(ds.dropPos.x, ds.pos.y - 8, ds.dropPos.z);
        // Unfold trihedral wings while flying inbound, begin folding near hover
        const wingOpen = 1 - smoothstep(dur * 0.78, dur, ds.t) * 0.45;
        for (const fp of ds.foils) fp.group.rotation.z = lerp(fp.closedAngle, fp.openAngle, wingOpen);
        for (const pl of ds.plumes) pl.visible = true;

        // Carry payload walkers slung cleanly beneath the dropship belly!
        for (let i = 0; i < ds.payload.length; i++) {
          const w = ds.payload[i];
          if (!w.alive) continue;
          const offX = (i - (ds.payload.length - 1) * 0.5) * 18;
          w.pos.set(ds.pos.x + offX, ds.pos.y - 34, ds.pos.z);
          w.group.position.copy(w.pos);
          w.group.visible = true;
          w.target.pos.set(w.pos.x, w.pos.y + (w.kind === 'atat' ? 22 : 10), w.pos.z);
        }

        if (ds.t >= dur) {
          ds.phase = 'dropping';
          ds.t = 0;
          ds.beam.visible = true;
        }
      } else if (ds.phase === 'dropping') {
        const dur = 2.6;
        const u = smoothstep(0, dur, ds.t);
        ds.pos.set(ds.dropPos.x, ds.dropPos.y + Math.sin(ds.t * 3.0) * 1.6, ds.dropPos.z);
        ds.group.position.copy(ds.pos);
        ds.beam.visible = true;

        for (let i = 0; i < ds.payload.length; i++) {
          const w = ds.payload[i];
          if (!w.alive) continue;
          const groundY =
            w.kind === 'atat'
              ? choraxHeightAt(w.spawnPos.x, w.spawnPos.z)
              : Math.max(WATER_Y - 5.2, choraxHeightAt(w.spawnPos.x, w.spawnPos.z));
          const startY = ds.dropPos.y - 32;
          w.pos.set(
            lerp(ds.dropPos.x + (i - (ds.payload.length - 1) * 0.5) * 18, w.spawnPos.x, u),
            lerp(startY, groundY, u),
            lerp(ds.dropPos.z, w.spawnPos.z, u),
          );
          w.group.position.copy(w.pos);
          w.target.pos.set(w.pos.x, w.pos.y + (w.kind === 'atat' ? 26 : 10.8), w.pos.z);
        }

        if (ds.t >= dur) {
          ds.beam.visible = false;
          ds.phase = 'departing';
          ds.t = 0;
          for (const w of ds.payload) {
            if (!w.alive) continue;
            w.deploying = false;
            w.active = true;
            w.target.alive = true;
            this.syncAtAtWaterWake(w);
            // Lagoon touchdown splash burst
            this.game.fx.burst(new THREE.Vector3(w.pos.x, WATER_Y + 2, w.pos.z), 0xa8dce4, 24, 22, {
              life: 0.9,
              gravity: 12,
              up: 12,
            });
          }
        }
      } else if (ds.phase === 'departing') {
        const dur = 5.2;
        const u = smoothstep(0, dur, ds.t);
        ds.pos.lerpVectors(ds.dropPos, ds.exitPos, u);
        ds.group.position.copy(ds.pos);
        ds.group.lookAt(ds.exitPos);
        for (const fp of ds.foils) fp.group.rotation.z = fp.openAngle;
        if (ds.t >= dur) {
          ds.phase = 'done';
          ds.group.visible = false;
        }
      }
    }
  }

  private countActiveShuttleThreats(): number {
    let n = 0;
    for (const e of this.enemies) {
      if (!e.alive || (!e.active && !e.deploying)) continue;
      if (e.wave >= 1 && (e.kind === 'atat' || e.kind === 'atst' || e.kind === 'atpt' || e.kind === 'tie_bomber' || e.kind === 'tie_fighter')) n++;
    }
    return n;
  }

  private countActiveBombersAndWalkers(): number {
    let n = 0;
    for (const e of this.enemies) {
      if (!e.alive || (!e.active && !e.deploying)) continue;
      if (e.kind === 'atat' || e.kind === 'atst' || e.kind === 'atpt' || e.kind === 'tie_bomber') n++;
    }
    return n;
  }

  private beginNonnahLiftoff(): void {
    this.stage = 2;
    this.nonnahState = 'liftoff';
    this.liftoffT = 0;
    // Emergency repair crew seals hull breaches as sublight engines come online
    this.nonnahHp = Math.min(this.nonnahMaxHp, this.nonnahHp + Math.round(this.nonnahMaxHp * 0.15));
    if (this.beaconRing) this.beaconRing.visible = false;
    this.activateWave(4);
    this.radio(
      'liftoff',
      'NONNAH CREW: Sublight drive online! Unfolding wings and lifting off - escort us to the hyperspace jump point!',
      '#5ef59a',
    );
  }

  private updateNonnahFlight(dt: number): void {
    this.liftoffT += dt;

    // First 3.5 seconds: hover rise off the Chorax sandbar, level hull, ignite blue engines & unfold trihedral wings!
    const unfold = clamp(this.liftoffT / 3.2, 0, 1);
    this.syncNonnahFoilAndPlumes(unfold, true);

    if (this.liftoffT < 3.4) {
      this.nonnahPos.y = this.nonnahCrashPos.y + smoothstep(0, 3.4, this.liftoffT) * 26;
      const targetQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.08, Math.PI, 0, 'YXZ'));
      this.nonnahQuat.slerp(targetQ, 1 - Math.exp(-2.6 * dt));
    } else {
      this.nonnahState = 'escort';
      // Fly north along Chorax gorge while climbing smoothly toward escapeJumpPos (y = 295, z = -1720)
      const toEscape = new THREE.Vector3(
        choraxCenterX(this.nonnahPos.z - 120),
        lerp(68, this.escapeJumpPos.y, clamp((LAKE_Z - this.nonnahPos.z) / (LAKE_Z - ESCAPE_Z), 0, 1)),
        this.nonnahPos.z - 140,
      ).sub(this.nonnahPos);
      toEscape.normalize();
      const cruiseSpd = 54; // Steady escortable Lambda shuttle climb (~29s from lagoon to hyperspace jump)
      this.nonnahVel.lerp(toEscape.multiplyScalar(cruiseSpd), Math.min(1, dt * 2.2));
      this.nonnahPos.addScaledVector(this.nonnahVel, dt);
      const minClear = Math.max(WATER_Y, choraxHeightAt(this.nonnahPos.x, this.nonnahPos.z)) + 34;
      if (this.nonnahPos.y < minClear) this.nonnahPos.y = minClear;

      if (this.nonnahVel.lengthSq() > 4) {
        const lookM = new THREE.Matrix4().lookAt(
          this.nonnahPos.clone().add(this.nonnahVel),
          this.nonnahPos,
          new THREE.Vector3(0, 1, 0),
        );
        const wantQ = new THREE.Quaternion().setFromRotationMatrix(lookM);
        this.nonnahQuat.slerp(wantQ, 1 - Math.exp(-3.2 * dt));
      }

      if (this.nonnahPos.z < -860) {
        this.radio(
          'escort_ambush',
          'WEDGE: Imperial interceptors and bombers ahead in the upper gorge! Keep them off the Nonnah!',
          '#ffaa48',
        );
      }

      // Reached Orbital Escape / Hyperspace Jump Vector -> transition into Cooperative Skyward Squadron Extraction!
      if (this.nonnahPos.z <= ESCAPE_Z + 80) {
        this.beginSkywardExtraction();
        return;
      }
    }

    this.nonnahGroup.position.copy(this.nonnahPos);
    this.nonnahGroup.quaternion.copy(this.nonnahQuat);
  }

  private beginSkywardExtraction(): void {
    this.nonnahState = 'jumped';
    this.nonnahGroup.visible = false;
    if (this.jumpFlashSprite && this.jumpFlashMat) {
      this.jumpFlashSprite.position.copy(this.nonnahPos);
      this.jumpFlashSprite.visible = true;
      this.jumpFlashMat.opacity = 1;
      this.jumpFlashT = 0.85;
    }
    this.game.fx.flash(this.nonnahPos, 0x9ef6ff, 26, 0.5);
    this.game.fx.burst(this.nonnahPos, 0x72f0ff, 50, 38, { life: 0.75, gravity: 0 });
    this.game.audio.hyperspaceJump();

    this.stage = 3;
    this.extractionActive = true;
    this.rendezvousGroup.visible = true;
    this.radio(
      'nonnah_jumped',
      'WEDGE: The Nonnah jumped to hyperspace! Climb into the upper-sky Rendezvous Zone and form up - we jump together!',
      '#62f4ff',
    );
  }

  private finishMissionVictory(): void {
    this.extractionActive = false;
    this.rendezvousGroup.visible = false;
    this.phase = 'combat';
    this.completed = true;
    const hullPct = this.getNonnahHullPct();
    this.medal =
      hullPct >= 72 && this.kills >= 18
        ? 'GOLD'
        : hullPct >= 42 && this.kills >= 10
          ? 'SILVER'
          : 'BRONZE';
    this.radio(
      'win',
      `ROGUE SQUADRON: Hyperspace jump complete - Nonnah safely extracted! (${this.medal} MEDAL)`,
      '#ffd84f',
    );
    this.game.onMissionComplete?.();
  }

  private damageNonnah(amount: number): void {
    if (this.completed || this.failed || this.nonnahState === 'jumped') return;
    this.nonnahHp = Math.max(0, this.nonnahHp - amount);
    this.game.fx.burst(this.nonnahPos, 0xff8636, 10, 14, { life: 0.42, gravity: 0 });

    const pct = this.getNonnahHullPct();
    if (this.nonnahHp <= 0) {
      this.nonnahState = 'destroyed';
      this.nonnahGroup.visible = false;
      this.failed = true;
      this.game.fx.explosion(this.nonnahPos, 3.2);
      this.game.debris?.burst(this.nonnahPos, 12, 1.8, 52);
      this.game.audio.spaceExplosion(2.2, this.nonnahPos);
      this.game.hud.toast('LAMBDA SHUTTLE NONNAH DESTROYED - MISSION FAILED', '#ff5248');
      this.game.onMissionComplete?.();
      return;
    }

    if (this.nonnahHitToastCD <= 0) {
      this.nonnahHitToastCD = 5.5;
      if (pct <= 35) {
        this.game.hud.toast('WARNING: Nonnah hull critical! Stop those TIE Bombers!', '#ff5848');
      } else if (pct <= 68) {
        this.game.hud.toast('NONNAH CREW: We are taking heavy fire - keep those walkers and bombers off us!', '#ffb048');
      }
    }
  }

  private getNonnahHullPct(): number {
    return clamp(Math.ceil((this.nonnahHp / this.nonnahMaxHp) * 100), 0, 100);
  }

  private activateWave(w: number): void {
    if (this.wavesTriggered.has(w)) return;
    this.wavesTriggered.add(w);

    // 1. Dispatch Imperial Lambda Dropships for ground walkers (AT-AT / AT-ST) so zero units pop in from thin air!
    const dispatchedSet = new Set<ChoraxEnemy>();
    for (const ds of this.dropships) {
      if (ds.wave === w) {
        ds.phase = 'inbound';
        ds.t = 0;
        ds.pos.copy(ds.startPos);
        ds.group.position.copy(ds.pos);
        ds.group.visible = true;
        ds.beam.visible = false;
        for (const p of ds.payload) {
          p.deploying = true;
          dispatchedSet.add(p);
        }
      }
    }

    // 2. Hostile Imperial TIEs sweep down from upper airspace (above the cloud deck / cliff rims) instead of popping in!
    let airIdx = 0;
    for (const e of this.enemies) {
      if (e.wave !== w || !e.alive) continue;
      if (dispatchedSet.has(e)) continue;
      if (e.kind === 'tie_fighter' || e.kind === 'tie_bomber' || e.kind === 'tie_interceptor') {
        const entryDirZ = w === 2 ? 1 : -1;
        const spreadX = ((airIdx % 5) - 2) * 140;
        const anchorZ = w === 4 ? this.nonnahPos.z - 880 : this.nonnahCrashPos.z + entryDirZ * 1280;
        e.pos.set(this.nonnahCrashPos.x + spreadX, 540 + (airIdx % 3) * 45, anchorZ);
        e.vel.set(-spreadX * 0.08, -46, -entryDirZ * 95);
        e.group.position.copy(e.pos);
        e.target.pos.copy(e.pos);
        airIdx++;
      }
      e.active = true;
      e.target.alive = true;
      e.group.visible = true;
    }
  }

  private updateWingmen(dt: number, playerPos: THREE.Vector3, playerFwd: THREE.Vector3): void {
    if (this.game.hyperspace?.isInTunnel()) return;
    const right = new THREE.Vector3(-playerFwd.z, 0, playerFwd.x).normalize();
    for (let wi = 0; wi < this.wingmen.length; wi++) {
      const wm = this.wingmen[wi];
      if (wm.sfoilOpen < 1) this.syncWingmanFoils(wm, 1, dt);

      // During Cooperative Skyward Extraction (Stage 3), wingmen ascend and hold formation in the upper-sky Rendezvous Zone!
      if (this.stage === 3 && this.extractionActive) {
        const holdAng = this.elapsed * 0.65 + wi * Math.PI;
        const holdPos = new THREE.Vector3(
          this.rendezvousPos.x + Math.cos(holdAng) * 46,
          this.rendezvousPos.y + Math.sin(this.elapsed * 1.1 + wi) * 8,
          this.rendezvousPos.z + Math.sin(holdAng) * 46,
        );
        const toHold = holdPos.sub(wm.pos);
        wm.vel.lerp(toHold.multiplyScalar(1.8), Math.min(1, dt * 3.0));
        if (wm.vel.length() > 145) wm.vel.setLength(145);
        wm.pos.addScaledVector(wm.vel, dt);
        wm.group.position.copy(wm.pos);
        if (wm.vel.lengthSq() > 4) wm.group.lookAt(wm.pos.clone().add(wm.vel));
        continue;
      }

      // Prioritize TIE Bombers threatening the Nonnah!
      let tgt: ChoraxEnemy | null = null;
      let bestScore = 620;
      for (const e of this.enemies) {
        if (!e.alive || !e.active || e.kind === 'atat' || e.kind === 'atst' || e.kind === 'atpt') continue;
        const d = wm.pos.distanceTo(e.pos);
        const score = e.kind === 'tie_bomber' ? d * 0.68 : d;
        if (d < 560 && score < bestScore) {
          bestScore = score;
          tgt = e;
        }
      }

      const guardAnchor = this.stage >= 2 ? this.nonnahPos : playerPos;
      const desired = tgt
        ? tgt.pos.clone().add(new THREE.Vector3(Math.cos(this.elapsed * 0.9) * 82, 34, Math.sin(this.elapsed * 0.9) * 82))
        : guardAnchor.clone().addScaledVector(right, wm.offset.x).addScaledVector(playerFwd, -Math.abs(wm.offset.z));
      const floorH = Math.max(WATER_Y, choraxHeightAt(desired.x, desired.z));
      desired.y = Math.max(floorH + 28, tgt ? desired.y : guardAnchor.y + wm.offset.y);

      const to = desired.sub(wm.pos);
      wm.vel.lerp(to.multiplyScalar(2.1), Math.min(1, dt * 3.0));
      if (wm.vel.length() > 148) wm.vel.setLength(148);
      wm.pos.addScaledVector(wm.vel, dt);
      const minY = Math.max(WATER_Y, choraxHeightAt(wm.pos.x, wm.pos.z)) + 20;
      if (wm.pos.y < minY) wm.pos.y = minY;
      wm.group.position.copy(wm.pos);
      if (wm.vel.lengthSq() > 4) wm.group.lookAt(wm.pos.clone().add(wm.vel));

      wm.fireCD -= dt;
      if (tgt && wm.fireCD <= 0 && wm.pos.distanceTo(tgt.pos) < 420) {
        wm.fireCD = 0.85 + this.rnd() * 0.55;
        this.spawnBolt(wm.pos, tgt.pos, 430, 9, 0xff463c, false, true);
      }
    }
  }

  private updateEnemies(dt: number, playerPos: THREE.Vector3): void {
    const shuttleVulnerable = this.stage >= 1 && !this.completed && !this.failed && this.nonnahState !== 'jumped';

    for (const e of this.enemies) {
      if (!e.alive) {
        // Animate articulated AT-AT knee-crumple / AT-ST / AT-PT collapse on top of the Chorax lagoon floor!
        if (e.kind === 'atat' || e.kind === 'atst' || e.kind === 'atpt') {
          if (e.waterWake) e.waterWake.root.visible = false;
          if (e.fallT !== undefined && e.fallT > 0 && e.fallT < 2.2) {
            e.fallT += dt;
            const p = clamp(e.fallT / (e.kind === 'atat' ? 1.55 : 1.05), 0, 1);
            if (e.atatRig) {
              e.group.position.copy(e.pos);
              e.atatRig.update({ walkPhase: e.walkPhase ?? e.phase, strideAmp: 0, headYaw: 0, headPitch: 0.14, collapse: p, collapseStyle: 'kneel', collapseDir: 1 });
            } else if (e.atstRig) {
              e.group.position.copy(e.pos);
              e.atstRig.update({ walkPhase: e.phase * 3.4, strideAmp: 0, headYaw: 0, headPitch: 0, collapse: p, collapseDir: 1 });
            } else if (e.atptRig) {
              e.group.position.copy(e.pos);
              e.atptRig.update({ walkPhase: e.phase * 4.4, strideAmp: 0, chinYaw: 0, chinPitch: 0, collapse: p, collapseDir: 1 });
            } else {
              e.group.rotation.z = p * p * 1.38;
              e.group.position.y = e.pos.y - p * p * (e.kind === 'atat' ? 5.5 : 4.2);
              if (e.fallT >= 1.45) e.group.visible = false;
            }
          }
        }
        continue;
      }
      if (!e.active) continue;
      e.phase += dt;

      if (e.kind === 'probe') {
        e.pos.y = Math.max(WATER_Y, choraxHeightAt(e.pos.x, e.pos.z)) + 22 + Math.sin(e.phase * 2.2) * 4.5;
        e.group.position.copy(e.pos);
        e.group.rotation.y += dt * 1.2;
        e.fireCD -= dt;
        if (e.fireCD <= 0 && e.pos.distanceTo(playerPos) < 460) {
          e.fireCD = 1.6 + this.rnd() * 0.8;
          this.spawnBolt(e.pos, playerPos, 290, 6, 0xff3e2c, false, false);
        }
        e.target.pos.copy(e.pos);
      } else if (e.kind === 'turret') {
        if (e.pos.distanceTo(playerPos) < 560) {
          e.group.lookAt(playerPos.x, e.pos.y, playerPos.z);
          e.fireCD -= dt;
          if (e.fireCD <= 0) {
            e.fireCD = 1.45;
            this.spawnBolt(e.pos.clone().setY(e.pos.y + 4), playerPos, 340, 7, 0x42ff66, false, false);
          }
        }
        e.target.pos.copy(e.pos);
      } else if (e.kind === 'atat') {
        // Imperial AT-AT Walker wading knee-deep IN the Chorax lagoon & firing heavy chin lasers at the Nonnah!
        const dx = this.nonnahPos.x - e.pos.x;
        const dz = this.nonnahPos.z - e.pos.z;
        const horizDist = Math.hypot(dx, dz) || 1;
        const yaw = Math.atan2(dx, dz);
        e.group.rotation.y = yaw;

        const stopD = e.stopDist ?? 180;
        const atatWalking = horizDist > stopD && this.nonnahState === 'crashed';
        if (atatWalking) {
          const walkSpd = 6.2;
          e.pos.x += (dx / horizDist) * walkSpd * dt;
          e.pos.z += (dz / horizDist) * walkSpd * dt;
          const nonnahOmega = (Math.PI * 2 * walkSpd) / (ATAT_RAW_STRIDE_PER_CYCLE * 0.86);
          e.walkPhase = (e.walkPhase ?? e.phase) + dt * nonnahOmega;
        }
        e.pos.y = choraxHeightAt(e.pos.x, e.pos.z);
        e.group.position.set(
          e.pos.x,
          e.pos.y + (!e.atatRig && atatWalking ? Math.abs(Math.sin(e.phase * 2.6)) * 0.35 : 0),
          e.pos.z,
        );
        this.syncAtAtWaterWake(e);

        const muzzleY = e.pos.y + 26;
        const pitchDown = clamp(Math.atan2(muzzleY - this.nonnahPos.y, horizDist), -0.22, 0.42);
        if (e.atatRig) {
          e.atatRig.update({
            walkPhase: e.walkPhase ?? e.phase,
            strideAmp: atatWalking ? 1.0 : 0.0,
            headYaw: Math.sin(e.phase * 0.8) * 0.08,
            headPitch: pitchDown,
          });
        } else if (e.headRig) {
          this.applyAtAtHeadPose(e.headRig, Math.sin(e.phase * 0.8) * 0.08, pitchDown);
        }

        e.target.pos.set(e.pos.x, e.pos.y + 26, e.pos.z);
        e.fireCD -= dt;
        if (shuttleVulnerable && e.fireCD <= 0 && horizDist < 480) {
          e.fireCD = 2.4 + this.rnd() * 0.9;
          const muzzle = new THREE.Vector3(
            e.pos.x + Math.sin(yaw) * 19,
            muzzleY,
            e.pos.z + Math.cos(yaw) * 19,
          );
          this.spawnBolt(muzzle, this.nonnahPos, 330, 7.5, 0xff3b2c, false, false);
          if (muzzle.distanceToSquared(playerPos) < 420 * 420) {
            this.game.audio.atatLaser(muzzle);
          }
        }
      } else if (e.kind === 'atst' || e.kind === 'atpt') {
        // Agile Imperial AT-ST / AT-PT Walkers wading IN the Chorax lagoon shallows & firing twin chin blasters!
        const isAtPt = e.kind === 'atpt';
        if (this.game.isMobileGraphics) {
          e.group.visible = e.pos.distanceToSquared(playerPos) <= 520 * 520;
        } else if (!e.group.visible) {
          e.group.visible = true;
        }
        const dx = this.nonnahPos.x - e.pos.x;
        const dz = this.nonnahPos.z - e.pos.z;
        const horizDist = Math.hypot(dx, dz) || 1;
        const yaw = Math.atan2(dx, dz);

        const stopD = e.stopDist ?? (isAtPt ? 80 : 94);
        const floorSub = isAtPt ? WATER_Y - 2.6 : WATER_Y - 5.2;
        const walking = horizDist > stopD && this.nonnahState === 'crashed';
        if (walking) {
          const walkSpd = isAtPt ? 10.6 : 8.4;
          e.pos.x += (dx / horizDist) * walkSpd * dt;
          e.pos.z += (dz / horizDist) * walkSpd * dt;
        }
        e.pos.y = Math.max(floorSub, choraxHeightAt(e.pos.x, e.pos.z));
        if (e.atstRig || e.atptRig) {
          e.group.position.copy(e.pos);
          e.group.rotation.set(0, yaw, 0);
        } else if (walking) {
          const s = Math.sin(e.phase * (isAtPt ? 4.4 : 3.4));
          if (e.atstLegL) e.atstLegL.rotation.x = s * 0.35;
          if (e.atstLegR) e.atstLegR.rotation.x = -s * 0.35;
          e.group.position.set(e.pos.x, e.pos.y + Math.abs(s) * (isAtPt ? 0.32 : 0.38), e.pos.z);
          e.group.rotation.set(0, yaw, Math.cos(e.phase * (isAtPt ? 4.4 : 3.4)) * (isAtPt ? 0.048 : 0.032));
        } else {
          e.group.position.copy(e.pos);
          e.group.rotation.set(0, yaw, 0);
          if (e.atstLegL) e.atstLegL.rotation.x = lerp(e.atstLegL.rotation.x, 0, Math.min(1, dt * 5));
          if (e.atstLegR) e.atstLegR.rotation.x = lerp(e.atstLegR.rotation.x, 0, Math.min(1, dt * 5));
        }
        this.syncAtAtWaterWake(e);

        const muzzleY = e.pos.y + (isAtPt ? 6.8 : 11.0);
        const distToPlayer = e.pos.distanceTo(playerPos);
        const aimAtPlayer = distToPlayer < 190 && playerPos.y < 145;
        const aimTarget = aimAtPlayer ? playerPos : this.nonnahPos;
        const adx = aimTarget.x - e.pos.x;
        const adz = aimTarget.z - e.pos.z;
        const aHoriz = Math.max(6, Math.hypot(adx, adz));
        let relYaw = Math.atan2(adx, adz) - yaw;
        while (relYaw > Math.PI) relYaw -= Math.PI * 2;
        while (relYaw < -Math.PI) relYaw += Math.PI * 2;
        const aimYawLocal = clamp(relYaw, -1.15, 1.15);
        const aimPitchLocal = clamp(-Math.atan2(aimTarget.y - muzzleY, aHoriz), -0.52, 0.38);
        if (e.atstRig) {
          e.atstRig.update({
            walkPhase: e.phase * 3.4,
            strideAmp: walking ? 1.0 : 0.0,
            headYaw: aimYawLocal,
            headPitch: aimPitchLocal,
          });
        } else if (e.atptRig) {
          e.atptRig.update({
            walkPhase: e.phase * 4.4,
            strideAmp: walking ? 1.0 : 0.0,
            chinYaw: aimYawLocal,
            chinPitch: aimPitchLocal,
          });
        } else if (e.atstHead) {
          e.atstHead.rotation.y = aimYawLocal;
          e.atstHead.rotation.x = aimPitchLocal;
        }

        e.target.pos.set(e.pos.x, e.pos.y + (isAtPt ? 7.0 : 10.8), e.pos.z);
        e.fireCD -= dt;
        if ((shuttleVulnerable || aimAtPlayer) && e.fireCD <= 0 && aHoriz < 360 && Math.abs(relYaw) < 1.25) {
          e.fireCD = (isAtPt ? 2.1 : 2.8) + this.rnd() * 1.0;
          const aimYaw = yaw + clamp(relYaw, -1.15, 1.15);
          const muzzle = new THREE.Vector3(
            e.pos.x + Math.sin(aimYaw) * (isAtPt ? 3.8 : 5.4),
            muzzleY,
            e.pos.z + Math.cos(aimYaw) * (isAtPt ? 3.8 : 5.4),
          );
          this.spawnBolt(muzzle, aimTarget, 345, aimAtPlayer ? 4.6 : 2.8, 0xff3628, false, false);
          if (muzzle.distanceToSquared(playerPos) < 340 * 340) {
            this.game.audio.tieLaser(muzzle);
          }
        }
      } else if (e.kind === 'tie_bomber') {
        // Dedicated Shuttle-Killer TIE Bombers: execute repeating bombing runs directly against the Nonnah!
        const anchor = shuttleVulnerable ? this.nonnahPos : playerPos;
        const cycle = e.phase * 0.42;
        const approachR = 95 + (Math.sin(cycle * 1.7) * 0.5 + 0.5) * 185;
        const desired = new THREE.Vector3(
          anchor.x + Math.cos(cycle) * approachR,
          Math.max(
            Math.max(WATER_Y, choraxHeightAt(e.pos.x, e.pos.z)) + 36,
            anchor.y + 48 + Math.sin(cycle * 2.0) * 16,
          ),
          anchor.z + Math.sin(cycle) * approachR,
        );
        const dir = desired.sub(e.pos).normalize();
        e.vel.lerp(dir.multiplyScalar(68), Math.min(1, dt * 2.1));
        e.pos.addScaledVector(e.vel, dt);
        const floor = Math.max(WATER_Y, choraxHeightAt(e.pos.x, e.pos.z)) + 26;
        if (e.pos.y < floor) e.pos.y = floor;
        e.group.position.copy(e.pos);
        if (e.vel.lengthSq() > 4) e.group.lookAt(e.pos.clone().add(e.vel));
        e.target.pos.copy(e.pos);

        // Drop glowing Proton Bombs / Concussion Warheads onto the Lambda Shuttle Nonnah!
        e.fireCD -= dt;
        const distToShuttle = e.pos.distanceTo(anchor);
        if (e.fireCD <= 0 && distToShuttle < 380) {
          e.fireCD = 3.2 + this.rnd() * 1.1;
          this.spawnBolt(e.pos, anchor, 185, 9.5, 0x62ecff, true, false);
          if (distToShuttle < 320 && e.pos.distanceToSquared(playerPos) < 340 * 340) {
            this.game.audio.protonTorpedo(e.pos);
          }
        }
      } else {
        // Patrolling TIE Fighters & Elite TIE Interceptors (patrol figure-8s in Wave 0, dogfight player / Nonnah in Waves 1-4)
        const isInt = e.kind === 'tie_interceptor';
        const spd = isInt ? 106 : 88;
        let desired: THREE.Vector3;

        if (this.stage === 0 && e.pos.distanceTo(playerPos) > 460) {
          // Misty Chorax canyon figure-8 patrol circuit around spawn station
          desired = new THREE.Vector3(
            e.spawnPos.x + Math.sin(e.phase * 0.65) * 145,
            e.spawnPos.y + Math.cos(e.phase * 0.9) * 18,
            e.spawnPos.z + Math.sin(e.phase * 1.3) * 95,
          );
        } else {
          // Engage player X-Wing (or strafe airborne Nonnah during Stage 2 escort!)
          const chaseShuttle = this.stage === 2 && (e.id.charCodeAt(e.id.length - 1) & 1) === 0;
          const anchor = chaseShuttle ? this.nonnahPos : playerPos;
          const orbitR = isInt ? 230 : 195;
          desired = new THREE.Vector3(
            anchor.x + Math.cos(e.phase * 0.85) * orbitR,
            Math.max(
              Math.max(WATER_Y, choraxHeightAt(e.pos.x, e.pos.z)) + 38,
              anchor.y + 62 + Math.sin(e.phase * 1.3) * 24,
            ),
            anchor.z + Math.sin(e.phase * 0.85) * orbitR,
          );

          e.fireCD -= dt;
          if (e.fireCD <= 0 && e.pos.distanceTo(anchor) < 440) {
            e.fireCD = isInt ? 0.95 + this.rnd() * 0.5 : 1.25 + this.rnd() * 0.65;
            this.spawnBolt(e.pos, anchor, 360, chaseShuttle ? 3.5 : 6.0, 0x42ff66, false, false);
            if (e.pos.distanceToSquared(playerPos) < 220 * 220) {
              this.game.audio.tieLaser(e.pos);
            }
          }
        }

        const dir = desired.sub(e.pos).normalize();
        e.vel.lerp(dir.multiplyScalar(spd), Math.min(1, dt * 2.3));
        e.pos.addScaledVector(e.vel, dt);
        const floor = Math.max(WATER_Y, choraxHeightAt(e.pos.x, e.pos.z)) + 26;
        if (e.pos.y < floor) e.pos.y = floor;
        e.group.position.copy(e.pos);
        if (e.vel.lengthSq() > 4) e.group.lookAt(e.pos.clone().add(e.vel));
        e.target.pos.copy(e.pos);
      }
    }
  }

  private spawnBolt(
    from: THREE.Vector3,
    to: THREE.Vector3,
    speed: number,
    damage: number,
    colorHex: number,
    isBomb: boolean,
    fromAlly: boolean,
  ): void {
    const geo = isBomb
      ? new THREE.SphereGeometry(1.55, 8, 6)
      : new THREE.CylinderGeometry(0.32, 0.32, 8.6, 5).rotateX(Math.PI / 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: colorHex }));
    mesh.position.copy(from);
    const vel = to.clone().sub(from).normalize().multiplyScalar(speed);
    mesh.lookAt(to);
    this.group.add(mesh);
    this.bolts.push({ mesh, pos: from.clone(), vel, life: 3.1, damage, isBomb, fromAlly });
  }

  private updateBolts(dt: number, playerPos: THREE.Vector3): void {
    const ship = this.game.activeShip;
    const shuttleActive = this.stage >= 1 && !this.completed && !this.failed && this.nonnahState !== 'jumped';

    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);

      if (b.isBomb) {
        this.game.fx.burst(b.pos, 0x72f0ff, 1, 1.5, { life: 0.22, gravity: 0 });
      }

      let hit = false;
      if (b.fromAlly) {
        for (const e of this.enemies) {
          if (!e.alive || !e.active) continue;
          if (b.pos.distanceToSquared(e.target.pos) < (e.radius + 4) * (e.radius + 4)) {
            this.damageEnemy(e, b.damage, false);
            hit = true;
            break;
          }
        }
      } else {
        if (ship && ship.state === 'flying' && b.pos.distanceToSquared(playerPos) < 42) {
          ship.damage(b.damage);
          hit = true;
        }
        if (!hit && shuttleActive && b.pos.distanceToSquared(this.nonnahPos) < 22 * 22) {
          if (b.isBomb) this.game.fx.explosion(b.pos, 1.45);
          this.damageNonnah(b.damage);
          hit = true;
        }
      }

      const surfY = Math.max(WATER_Y, choraxHeightAt(b.pos.x, b.pos.z));
      if (!hit && b.pos.y <= surfY) {
        if (b.isBomb) this.game.fx.explosion(b.pos, 1.15);
        hit = true;
      }
      if (hit || b.life <= 0) {
        this.group.remove(b.mesh);
        this.bolts.splice(i, 1);
      }
    }
  }

  private damageEnemy(
    e: ChoraxEnemy,
    dmg: number,
    creditPlayer = true,
    hitPoint?: THREE.Vector3,
    overkill = false,
  ): void {
    if (!e.alive || !e.active) return;
    e.hp -= dmg;
    this.game.fx.burst(hitPoint ?? e.target.pos, 0xffaa44, 6, 14, { life: 0.3, gravity: 0 });
    const isTie = e.kind === 'tie_fighter' || e.kind === 'tie_interceptor' || e.kind === 'tie_bomber';
    if (e.hp <= 0 || (isTie && creditPlayer && e.hp <= e.maxHp * 0.26 && this.rnd() < 0.38)) {
      e.hp = 0;
      e.alive = false;
      e.target.alive = false;
      if (creditPlayer) this.kills++;

      if (e.kind === 'atat' || e.kind === 'atst' || e.kind === 'atpt') {
        e.fallT = 0.01;
        this.game.fx.explosion(e.target.pos, e.kind === 'atat' ? 2.8 : 2.0);
        this.game.debris?.burst(e.target.pos, e.kind === 'atat' ? 9 : 6, e.kind === 'atat' ? 1.4 : 1.0, 46);
        this.game.audio.spaceExplosion(e.kind === 'atat' ? 1.9 : 1.4, e.target.pos);
        this.game.hud.toast(`${e.name} toppled!`, '#ffd84f');
      } else if (isTie && this.game.crashes) {
        e.group.visible = false;
        this.game.crashes.spawn({
          variant: e.kind as ShipVariant,
          pos: e.pos,
          quat: e.group.quaternion,
          vel: e.vel,
          hitPoint,
          overkill,
          inSpace: false,
          floorAt: (x, z) => choraxHeightAt(x, z),
          waterAt: () => WATER_Y,
        });
      } else {
        e.group.visible = false;
        this.game.fx.explosion(e.pos, e.kind === 'tie_bomber' ? 1.7 : 1.4);
        this.game.debris?.burst(e.pos, 5, e.kind === 'probe' ? 0.5 : 0.82, 40);
        this.game.audio.explosion(e.pos);
      }
    }
  }

  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, maxRange = 1850, minDot = 0.24): SpaceTarget | null {
    let best: SpaceTarget | null = null;
    let bestScore = -Infinity;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      const to = e.target.pos.clone().sub(pos);
      const d = to.length();
      if (d > maxRange || d < 12) continue;
      const dot = to.dot(fwd) / d;
      if (dot < minDot) continue;
      const priorityBonus = e.kind === 'tie_bomber' ? 0.16 : e.kind === 'atat' || e.kind === 'atst' || e.kind === 'atpt' ? 0.12 : 0;
      const score = dot * 2 - d / maxRange + priorityBonus;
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
    const t = this.bestTarget(pos, fwd, 1450, 0.52);
    if (!t) return null;
    const e = this.enemies.find((x) => x.target === t);
    const dist = pos.distanceTo(t.pos);
    const pt = t.pos.clone();
    if (e) pt.addScaledVector(e.vel, dist / Math.max(100, boltSpeed));
    const dirToLead = pt.clone().sub(pos).normalize();
    const angle = Math.acos(clamp(fwd.dot(dirToLead), -1, 1));
    return { target: t, point: pt, angle };
  }

  getEnemyTargets(): SpaceTarget[] {
    if (!this.active) return [];
    const out: SpaceTarget[] = [];
    for (const e of this.enemies) if (e.alive && e.active) out.push(e.target);
    return out;
  }

  visitEnemyShips(cb: (pos: THREE.Vector3, vel: THREE.Vector3, hitRadius: number, chasingPlayer: boolean) => void): void {
    if (!this.active) return;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive || !e.active || e.kind === 'atat') continue;
      cb(e.target.pos, e.vel, e.target.radius, false);
    }
  }

  getRadarContacts(): SpaceRadarContact[] {
    const list: SpaceRadarContact[] = [];
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      list.push({ pos: e.target.pos, team: 'enemy', name: e.name });
    }
    for (const ds of this.dropships) {
      if (ds.phase === 'inbound' || ds.phase === 'dropping') {
        list.push({ pos: ds.pos, team: 'enemy', name: 'Imperial Sentinel Dropship' });
      }
    }
    if (this.stage >= 1 && this.nonnahGroup.visible) {
      list.push({ pos: this.nonnahPos, team: 'capital', name: 'Lambda Shuttle Nonnah' });
    }
    if (this.stage === 3 && this.extractionActive) {
      list.push({ pos: this.rendezvousPos, team: 'capital', name: 'Hyperspace Rendezvous' });
    }
    for (const wm of this.wingmen) {
      list.push({ pos: wm.pos, team: 'ally', name: wm.name });
    }
    return list;
  }

  checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (b.team !== 'player') return false;
    const extra = b.kind === 'missile' ? 11.5 : 3.8;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (distPointSeg3(e.target.pos, from, to).d <= e.radius + extra) {
        if (b.kind === 'missile') {
          this.checkMissileHit(e.target.pos, 28, b.damage, to);
          this.game.fx.explosion(e.target.pos, 1.6);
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

  getObjective(): NonnahObjective {
    const hullPct = this.getNonnahHullPct();
    if (this.completed) {
      return {
        stage: 4,
        totalStages: 4,
        title: `Lambda Shuttle Nonnah Extracted (${this.medal ?? 'BRONZE'} Medal)`,
        detail: `Squadron Hyperspace Jump Complete | Kills: ${this.kills}`,
        waypoint: null,
        completed: true,
        failed: false,
        medal: this.medal,
        nonnahHullPct: hullPct,
        showHealthBar: false,
        extractionActive: false,
        convoyAlive: 1,
        convoyTotal: 1,
        convoyPct: hullPct,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    if (this.failed) {
      return {
        stage: this.stage,
        totalStages: 4,
        title: 'Nonnah Destroyed - Mission Failed',
        detail: 'The captured Lambda-class shuttle Nonnah was destroyed by Imperial forces.',
        waypoint: null,
        completed: false,
        failed: true,
        medal: null,
        nonnahHullPct: 0,
        showHealthBar: false,
        extractionActive: false,
        convoyAlive: 0,
        convoyTotal: 1,
        convoyPct: 0,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 0) {
      const ship = this.game.activeShip;
      const distToWreck = ship ? ship.pos.distanceTo(this.nonnahCrashPos) : 9999;
      const patrolsLeft = this.enemies.filter((e) => e.alive && e.active && e.kind === 'tie_fighter').length;
      return {
        stage: 0,
        totalStages: 4,
        title: 'Locate Lambda-Shuttle Wreck Nonnah',
        detail: `Search misty Chorax Canyon | Patrol TIEs: ${patrolsLeft} | Kills: ${this.kills}`,
        waypoint: distToWreck < 720 ? this.nonnahCrashPos : this.searchZonePos,
        completed: false,
        failed: false,
        medal: null,
        nonnahHullPct: hullPct,
        showHealthBar: false,
        extractionActive: false,
        convoyAlive: 1,
        convoyTotal: 1,
        convoyPct: hullPct,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 1) {
      const bombers = this.enemies.filter((e) => e.alive && e.active && e.kind === 'tie_bomber').length;
      const walkers = this.enemies.filter((e) => e.alive && (e.active || e.deploying) && (e.kind === 'atat' || e.kind === 'atst' || e.kind === 'atpt')).length;
      return {
        stage: 1,
        totalStages: 4,
        title: `Defend Lambda Shuttle Nonnah (Wave ${this.defendWave}/3)`,
        detail: `Walkers: ${walkers} | Bombers: ${bombers} | Kills: ${this.kills}`,
        waypoint: this.nonnahPos,
        completed: false,
        failed: false,
        medal: null,
        nonnahHullPct: hullPct,
        showHealthBar: true,
        extractionActive: false,
        convoyAlive: 1,
        convoyTotal: 1,
        convoyPct: hullPct,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 2) {
      // stage === 2: Escort flying Lambda Shuttle Nonnah to Hyperspace Jump!
      const escortPct = clamp(
        Math.round(((LAKE_Z - this.nonnahPos.z) / (LAKE_Z - ESCAPE_Z)) * 100),
        0,
        100,
      );
      return {
        stage: 2,
        totalStages: 4,
        title: 'Escort Flying Lambda Shuttle Nonnah',
        detail: `Escape Vector ${escortPct}% | Clear Northern Gorge | Kills: ${this.kills}`,
        waypoint: this.nonnahPos,
        completed: false,
        failed: false,
        medal: null,
        nonnahHullPct: hullPct,
        showHealthBar: true,
        extractionActive: false,
        convoyAlive: 1,
        convoyTotal: 1,
        convoyPct: hullPct,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }

    // stage === 3: Cooperative Skyward Hyperspace Rendezvous Extraction!
    return {
      stage: 3,
      totalStages: 4,
      title: 'Fly to Skyward Hyperspace Rendezvous',
      detail: `Join Wedge & Zev in upper airspace to jump together | Kills: ${this.kills}`,
      waypoint: this.rendezvousPos,
      completed: false,
      failed: false,
      medal: null,
      nonnahHullPct: hullPct,
      showHealthBar: false,
      extractionActive: true,
      convoyAlive: 1,
      convoyTotal: 1,
      convoyPct: hullPct,
      kills: this.kills,
      elapsed: this.elapsed,
    };
  }
}
