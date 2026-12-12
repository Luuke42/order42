import * as THREE from 'three';
import type { Game } from '../game';
import type { Bolt } from '../fx/bolts';
import type { FoilPivot } from '../entities/shipMeshes';
import { buildRogueLiteFighterMesh } from '../entities/shipMeshes';
import type { Ship, ShipVariant } from '../vehicles/ship';
import type { SpaceRadarContact, SpaceTarget } from '../world/space';
import { clamp, damp, distPointSeg3, fbm, lerp, mulberry32, smoothstep } from '../core/math';
import { buildFotgFighterMesh, cloneFotgModel } from '../entities/fotgModels';
import { HullDebrisField } from '../fx/spaceFx';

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
  kind: 'probe' | 'turret' | 'atat' | 'atst' | 'tie_fighter' | 'tie_interceptor' | 'tie_bomber';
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
  wave: number;
  headRig?: AtAtHeadRig | null;
  atstHead?: THREE.Object3D | null;
  atstLegL?: THREE.Object3D | null;
  atstLegR?: THREE.Object3D | null;
  waterWake?: AtAtWaterWake | null;
  stopDist?: number;
  fallT?: number;
  target: SpaceTarget;
}

interface Wingman {
  name: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  offset: THREE.Vector3;
  fireCD: number;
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

const START_Z = 1680;
const LAKE_Z = -180;
const ESCAPE_Z = -1720;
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
  mat.customProgramCacheKey = () => 'chorax-highland-terrain-v2';
  mat.onBeforeCompile = (shader) => {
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
        varying vec3 vChWorldPos;
        varying vec3 vChWorldNorm;
        ${CHORAX_GLSL_NOISE}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 wp = vChWorldPos;
          float h = wp.y;
          float slope = clamp(1.0 - vChWorldNorm.y, 0.0, 1.0);
          float nMacro = chFbm2(wp.xz * 0.016);
          float nMid   = chFbm2(wp.xz * 0.09 + vec2(2.4, -3.1));
          float nFine  = chNoise2(wp.xz * 1.4);

          vec3 colWetGravel = vec3(0.24, 0.25, 0.23);
          vec3 colPebble    = vec3(0.46, 0.44, 0.37);
          vec3 colMossA     = vec3(0.18, 0.31, 0.19);
          vec3 colMossB     = vec3(0.29, 0.39, 0.24);
          vec3 colSlateDark = vec3(0.24, 0.28, 0.31);
          vec3 colSlateLight = vec3(0.45, 0.50, 0.54);

          vec3 c = mix(colWetGravel, colPebble * (0.85 + 0.30 * nFine), smoothstep(12.3, 14.0, h));
          vec3 mossCol = mix(colMossA, colMossB, nMid) * (0.86 + 0.28 * nFine);
          c = mix(c, mossCol, smoothstep(13.6, 17.2, h));

          float strata = chFbm2(vec2((wp.x + wp.z) * 0.035, wp.y * 0.075));
          vec3 cliffCol = mix(colSlateDark, colSlateLight, strata);
          float cliffMask = clamp(smoothstep(0.22, 0.48, slope) + smoothstep(62.0, 108.0, h) * 0.65, 0.0, 1.0);
          c = mix(c, cliffCol, cliffMask);

          diffuseColor.rgb = c * (0.92 + 0.16 * nMacro);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float wetShore = 1.0 - smoothstep(12.5, 14.2, vChWorldPos.y);
          roughnessFactor = mix(0.88, 0.22, wetShore);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 wp = vChWorldPos;
          float slope = clamp(1.0 - vChWorldNorm.y, 0.0, 1.0);
          float mossH = (chFbm2(wp.xz * 0.32) - 0.5) * 0.16;
          float rockH = (chFbm2(vec2((wp.x - wp.z) * 0.08, wp.y * 0.10)) - 0.5) * 0.30;
          float hRel = mix(mossH, rockH, smoothstep(0.22, 0.48, slope));
          vec3 surfPos = -vViewPosition;
          vec3 vSigmaX = dFdx(surfPos);
          vec3 vSigmaY = dFdy(surfPos);
          vec3 R1 = cross(vSigmaY, normal);
          vec3 R2 = cross(normal, vSigmaX);
          float fDet = dot(vSigmaX, R1);
          float dHx = clamp(dFdx(hRel), -0.26, 0.26);
          float dHy = clamp(dFdy(hRel), -0.26, 0.26);
          vec3 vGrad = sign(fDet) * (dHx * R1 + dHy * R2);
          normal = normalize(abs(fDet) * normal - vGrad);
        }`,
      );
  };
  return mat;
}

/** Winding Chorax misty river & lake canyon centerline X(z). */
export function choraxCenterX(z: number): number {
  return Math.sin(z * 0.0021) * 230 + Math.cos(z * 0.0012 + 0.4) * 115;
}

/** Backward-compatible alias. */
export const barkheshCenterX = choraxCenterX;

/** Misty Chorax mountain valley, central crash lagoon & northern escape gorge heightfield. */
export function choraxHeightAt(x: number, z: number): number {
  const cx = choraxCenterX(z);
  const dx = Math.abs(x - cx);

  const startBowl = Math.exp(-Math.pow((z - START_Z) / 260, 2));
  const lakeBowl = Math.exp(-Math.pow((z - LAKE_Z) / 420, 2));
  const northBowl = Math.exp(-Math.pow((z - ESCAPE_Z) / 340, 2));
  const halfFloor = 95 + startBowl * 95 + lakeBowl * 255 + northBowl * 155;

  // Secluded eastern island sandbar inside Chorax Lake where the Lambda Shuttle Nonnah crashed!
  const coveDx = x - (choraxCenterX(LAKE_Z) + 128);
  const coveDz = z - LAKE_Z;
  const coveDist = Math.hypot(coveDx, coveDz);
  const sandbar = Math.exp(-Math.pow(coveDist / 82, 2)) * 16.2;

  const sideCut = Math.exp(-Math.pow((z - 640) / 130, 2)) * smoothstep(85, 460, x - cx);
  const effectiveDx = Math.max(0, dx - sideCut * 150);

  const wallT = smoothstep(halfFloor, halfFloor + 175, effectiveDx);
  const mtnNoise = fbm(x * 0.0023 + 3.7, z * 0.0023 - 1.9, 4);
  const crag = fbm(x * 0.012, z * 0.012, 2) * 10.5;

  const mountainH = 152 + mtnNoise * 98 + crag;
  // Deep Chorax lagoon bed (~3..4.5m, ~8..9.5m below WATER_Y = 12.5) so AT-ATs wade deep in the water,
  // while the eastern sandbar rises dry above WATER_Y (~18.4m) at the Nonnah crash site
  const lakeDip = lakeBowl * 9.6;
  const floorH = 12.2 - lakeDip + sandbar + Math.sin(z * 0.0055) * 1.1 + crag * 0.14;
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
  private wingmen: Wingman[] = [];
  private bolts: MissionBolt[] = [];

  // Downed / Flying Lambda-class Shuttle "Nonnah"
  private nonnahGroup = new THREE.Group();
  private nonnahModelRoot: THREE.Group | null = null;
  private nonnahFoils: FoilPivot[] = [];
  private nonnahPlumes: THREE.Group[] = [];
  private nonnahCrashPos = new THREE.Vector3(choraxCenterX(LAKE_Z) + 128, 16, LAKE_Z);
  private nonnahPos = new THREE.Vector3();
  private nonnahVel = new THREE.Vector3();
  private nonnahQuat = new THREE.Quaternion();
  private searchZonePos = new THREE.Vector3(choraxCenterX(LAKE_Z) - 10, 48, LAKE_Z + 110);
  private escapeJumpPos = new THREE.Vector3(choraxCenterX(ESCAPE_Z), 295, ESCAPE_Z);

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

  enter(shipVariant: ShipVariant = 'starfighter'): void {
    if (this.game.order66?.active) this.game.order66.exit();
    if (this.game.assault?.active) this.game.assault.exit();
    if (this.game.podrace?.active) this.game.podrace.exit();

    if (!this.built) {
      this.buildWorld();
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
    const startY = Math.max(WATER_Y, choraxHeightAt(startX, START_Z)) + 88;
    this.game.activeShip = playerShip;
    playerShip.occupied = true;
    playerShip.placeFlying(startX, startY, START_Z, Math.PI, 96);

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(playerShip.pos);

    this.game.cam.resetUp();
    this.game.camera.position.set(startX, startY + 5, START_Z + 18);
    this.game.camera.lookAt(startX, startY - 4, START_Z - 80);

    for (const wm of this.wingmen) {
      wm.pos.set(startX + wm.offset.x, startY + wm.offset.y, START_Z + wm.offset.z);
      wm.vel.set(0, 0, -96);
      wm.group.position.copy(wm.pos);
      wm.group.visible = true;
    }

    this.applyAtmosphere();
    this.game.hyperspace?.trigger(1.12, 0.72);
    this.radio(
      'intro',
      'RIEEKAN: The captured Lambda shuttle Nonnah went down in the Chorax fog. Find the wreck before the Empire does!',
      '#ffd84f',
    );
    this.game.audio.setMusic('assault');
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
    if (world?.sky) world.sky.visible = false;
    if (this.game.space) this.game.space.group.visible = false;

    // Dense silver-teal Chorax swamp/lake valley fog
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x93aeb6);
    else scene.background.setHex(0x93aeb6);
    if (!(scene.fog instanceof THREE.Fog)) scene.fog = new THREE.Fog(0x93aeb6, 220, 1980);
    else {
      scene.fog.color.setHex(0x93aeb6);
      scene.fog.near = 220;
      scene.fog.far = 1980;
    }
    if (world?.sun) {
      world.sun.color.setHex(0xebf4f6);
      world.sun.intensity = 2.15;
      if (this.game.isQualityGraphics) {
        const sc = world.sun.shadow.camera;
        sc.left = -360;
        sc.right = 360;
        sc.top = 360;
        sc.bottom = -360;
        sc.near = 14;
        sc.far = 1500;
        world.sun.shadow.bias = -0.00028;
        world.sun.shadow.normalBias = 0.14;
        sc.updateProjectionMatrix();
        const tp = world.sun.target.position;
        world.sun.position.set(tp.x - 245, tp.y + 365, tp.z - 545);
        world.sun.updateMatrixWorld();
      }
    }
    if (world?.hemi) {
      world.hemi.color.setHex(0xc6dce2);
      world.hemi.groundColor.setHex(0x364a3e);
      world.hemi.intensity = 1.28;
    }
  }

  private buildWorld(): void {
    const rnd = mulberry32(19980303);
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;

    // 1. Photorealistic Misty Chorax Overcast Sky Shader Dome
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(4800, 36, 20),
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
          ${CHORAX_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float y = d.y;
            vec3 zenith = vec3(0.20, 0.31, 0.38);
            vec3 midSky = vec3(0.44, 0.56, 0.62);
            vec3 mist   = vec3(0.576, 0.682, 0.714);

            vec3 col = y < 0.0
              ? mix(mist, vec3(0.28, 0.36, 0.34), clamp(-y * 3.5, 0.0, 1.0))
              : mix(mix(zenith, midSky, smoothstep(0.06, 0.62, 1.0 - y)), mist, pow(1.0 - clamp(y, 0.0, 1.0), 2.8));

            if (y > 0.03) {
              vec2 uv = d.xz / (y + 0.22);
              float cloud = chFbm2(uv * 0.85 + vec2(1.7, -0.9));
              col = mix(col, vec3(0.78, 0.86, 0.88), smoothstep(0.42, 0.84, cloud) * smoothstep(0.03, 0.25, y) * 0.38);
            }

            // Filtered silver-white sun break through the highland mist
            vec3 sunDir = normalize(vec3(-0.35, 0.52, -0.78));
            float mu = max(dot(d, sunDir), 0.0);
            col += vec3(0.86, 0.93, 0.95) * (pow(mu, 6.0) * 0.20 + pow(mu, 42.0) * 0.35);

            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    this.group.add(skyDome);

    // 2. 4.2 km x 4.6 km Chorax Mountain Valley & Lake Basin Terrain (Triplanar Slate, Moss & Wet Sandbar Shader)
    const segX = mob ? 116 : 168;
    const segZ = mob ? 148 : 216;
    const terrainGeo = new THREE.PlaneGeometry(4200, 4600, segX, segZ);
    terrainGeo.rotateX(-Math.PI / 2);
    const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, choraxHeightAt(pos.getX(i), pos.getZ(i)));
    }
    terrainGeo.computeVertexNormals();
    const terrainMat = enhanceChoraxTerrainMaterial(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.04 }),
    );
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    this.group.add(terrainMesh);

    // Photorealistic Animated GLSL Misty Chorax Lake & River Water Plane at WATER_Y = 12.5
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
      new THREE.PlaneGeometry(4200, 4600, 48, 48).rotateX(-Math.PI / 2),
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
            float distFade = 1.0 - smoothstep(260.0, 1750.0, vDist);
            float e = 1.2;
            float h0 = chFbm2(xz * 0.055 + vec2(uTime * 0.24, -uTime * 0.17));
            float hx = chFbm2((xz + vec2(e, 0.0)) * 0.055 + vec2(uTime * 0.24, -uTime * 0.17));
            float hz = chFbm2((xz + vec2(0.0, e)) * 0.055 + vec2(uTime * 0.24, -uTime * 0.17));
            float s = 0.45 * (0.25 + 0.75 * distFade);
            vec3 N = normalize(vec3((h0 - hx) * s, 1.0, (h0 - hz) * s));
            vec3 V = normalize(uCameraPos - vWorldPos);
            vec3 L = normalize(vec3(-0.35, 0.52, -0.78));

            vec3 deepLake = vec3(0.06, 0.16, 0.19);
            vec3 shallows = vec3(0.14, 0.29, 0.30);
            float coveD = length(xz - uSandbar);
            float shallowMask = 1.0 - smoothstep(42.0, 135.0, coveD);
            vec3 waterCol = mix(deepLake, shallows, shallowMask);

            // Subtle lapping shoreline ripple rings around the Nonnah crash sandbar
            float ring = sin(coveD * 0.32 - uTime * 2.1 + h0 * 3.0) * 0.5 + 0.5;
            float foam = (1.0 - smoothstep(48.0, 86.0, coveD)) * smoothstep(0.58, 0.92, ring);
            waterCol = mix(waterCol, vec3(0.70, 0.78, 0.80), foam * 0.55);

            float ndv = max(dot(N, V), 0.0);
            float fresnel = 0.03 + 0.97 * pow(1.0 - ndv, 4.4);
            vec3 reflSky = mix(vec3(0.32, 0.44, 0.49), vec3(0.58, 0.68, 0.71), pow(1.0 - ndv, 1.6));
            vec3 col = mix(waterCol, reflSky, clamp(fresnel * 0.74, 0.0, 0.82));

            vec3 H = normalize(L + V);
            float spec = pow(max(dot(N, H), 0.0), 180.0) * 0.75 + pow(max(dot(N, H), 0.0), 24.0) * 0.12;
            col += vec3(0.88, 0.94, 0.96) * spec;

            float fogF = smoothstep(220.0, 1980.0, vDist);
            col = mix(col, vec3(0.576, 0.682, 0.714), fogF);
            float waterAlpha = mix(0.968, 0.86, shallowMask * 0.75);
            gl_FragColor = vec4(col, waterAlpha);
          }
        `,
      }),
    );
    lakeWater.position.y = WATER_Y;
    lakeWater.renderOrder = 1;
    this.group.add(lakeWater);

    // 3. Natural Sculpted Mossy Stone Canyon Arches
    const archMat = enhanceChoraxTerrainMaterial(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.90, metalness: 0.05 }),
    );
    const archBaseGeo = new THREE.TorusGeometry(122, 16, 14, 34, Math.PI);
    const ap = archBaseGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < ap.count; i++) {
      const axp = ap.getX(i);
      const ayp = ap.getY(i);
      const azp = ap.getZ(i);
      const crag = (fbm(axp * 0.045 + 1.3, ayp * 0.045 - 2.1, 3) - 0.5) * 8.5;
      ap.setXYZ(i, axp + crag * 0.5, ayp + crag * 0.4, azp + crag * 0.85);
    }
    archBaseGeo.computeVertexNormals();
    for (const az of [1180, 480, -760, -1320]) {
      const ax = choraxCenterX(az);
      const ay = Math.max(WATER_Y, choraxHeightAt(ax, az));
      const arch = new THREE.Mesh(archBaseGeo, archMat);
      arch.position.set(ax, ay + 12, az);
      arch.scale.set(1.1, 0.88, 1.35);
      this.group.add(arch);
    }

    // 4. Instanced Chorax Conifer Forests lining the misty shores & foothills
    const treeCount = mob ? 240 : 460;
    const trunkInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.5, 0.85, 6.4, 5),
      new THREE.MeshStandardMaterial({ color: 0x3f2e20, roughness: 0.95 }),
      treeCount,
    );
    const crownInst = new THREE.InstancedMesh(
      new THREE.ConeGeometry(4.4, 14.5, 6),
      new THREE.MeshStandardMaterial({ color: 0x274434, roughness: 0.88 }),
      treeCount,
    );
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    let ti = 0;
    for (let tries = 0; tries < 2400 && ti < treeCount; tries++) {
      const tz = ESCAPE_Z - 120 + rnd() * (START_Z - ESCAPE_Z + 240);
      const cx = choraxCenterX(tz);
      const side = rnd() < 0.5 ? -1 : 1;
      const tx = cx + side * (32 + rnd() * 210);
      const ty = choraxHeightAt(tx, tz);
      if (ty < WATER_Y + 0.6 || ty > 72) continue;
      if (Math.hypot(tx - this.nonnahCrashPos.x, tz - this.nonnahCrashPos.z) < 48) continue;
      const s = 0.85 + rnd() * 1.15;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
      sc.set(s, s, s);
      m4.compose(new THREE.Vector3(tx, ty + 2.8 * s, tz), q, sc);
      trunkInst.setMatrixAt(ti, m4);
      m4.compose(new THREE.Vector3(tx, ty + 9.6 * s, tz), q, sc);
      crownInst.setMatrixAt(ti, m4);
      ti++;
    }
    trunkInst.count = ti;
    crownInst.count = ti;
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    this.group.add(trunkInst, crownInst);

    // 5. Imperial Listening Posts & Radar Compounds in the Chorax Fog
    const bunkerMat = new THREE.MeshStandardMaterial({ color: 0x58626c, roughness: 0.58, metalness: 0.42 });
    const bunkerDark = new THREE.MeshStandardMaterial({ color: 0x283038, roughness: 0.52, metalness: 0.62 });
    const beaconRed = new THREE.MeshBasicMaterial({ color: 0xff3b2c });
    for (const [bz, side] of [[1040, -1], [420, 1], [-680, -1], [-1220, 1]] as const) {
      const bx = choraxCenterX(bz) + side * 86;
      const by = Math.max(WATER_Y, choraxHeightAt(bx, bz));
      const bg = new THREE.Group();
      bg.position.set(bx, by, bz);
      const hull = new THREE.Mesh(new THREE.BoxGeometry(32, 15, 24), bunkerMat);
      hull.position.y = 7.5;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(22, 6, 16), bunkerDark);
      roof.position.y = 18;
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 1.5, 4.4, 10, 1, true), bunkerMat);
      dish.position.set(0, 25, 0);
      dish.rotation.x = 0.65;
      const light = new THREE.Mesh(new THREE.SphereGeometry(1.3, 6, 6), beaconRed);
      light.position.set(0, 28, 0);
      bg.add(hull, roof, dish, light);
      this.radarDishes.push(dish);
      this.group.add(bg);
    }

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

    const bRing = new THREE.Mesh(
      new THREE.TorusGeometry(22, 0.55, 8, 36).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x56ecff, transparent: true, opacity: 0.42, depthWrite: false }),
    );
    bRing.position.set(0, -1.5, 0);
    this.beaconRing = bRing;
    this.nonnahGroup.add(bRing);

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
        buildFotgFighterMesh('starfighter', true) ??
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
      });
    }

    // 8. Imperial Order of Battle across Search (Wave 0), Nonnah Defense (Waves 1-3), and Liftoff Escort (Wave 4)!
    // Wave 0 (Search through the Chorax Fog): 6 Viper Probe Droids + 6 Patrolling TIE Fighters + 4 Ridge Turrets
    const probeZs = [1420, 1180, 920, 660, 380, 110];
    for (let i = 0; i < probeZs.length; i++) {
      const pz = probeZs[i];
      const px = choraxCenterX(pz) + (i % 2 === 0 ? -42 : 42);
      const py = Math.max(WATER_Y, choraxHeightAt(px, pz)) + 24 + (i % 3) * 7;
      this.spawnEnemy('probe', `Imperial Probe Droid ${i + 1}`, px, py, pz, 0, 24, 8.0);
    }
    for (let i = 0; i < (mob ? 4 : 6); i++) {
      const pz = 1120 - i * 195;
      const px = choraxCenterX(pz) + (i % 2 === 0 ? -85 : 85);
      this.spawnEnemy('tie_fighter', `Chorax Patrol TIE ${i + 1}`, px, 138 + (i % 3) * 18, pz, 0, 32, 9.5);
    }
    for (const [tz, offset] of [[1040, -135], [680, 145], [320, -295], [-40, -415]] as const) {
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
        choraxCenterX(-1360) + (i === 0 ? -120 : 120),
        265,
        -1420,
        4,
        44,
        9.5,
      );
    }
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
    const minSub = e.kind === 'atst' ? 0.35 : 1.2;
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
      headRig = this.buildAtAtMesh(g);
      waterWake = this.buildAtAtWaterWake(g);
    } else if (kind === 'atst') {
      const fotgAtSt = cloneFotgModel('atst');
      if (fotgAtSt) {
        fotgAtSt.scale.setScalar(1.85);
        atstHead = fotgAtSt.getObjectByName('Head') ?? null;
        atstLegL = fotgAtSt.getObjectByName('LegLeft') ?? null;
        atstLegR = fotgAtSt.getObjectByName('LegRight') ?? null;
        g.add(fotgAtSt);
      }
      waterWake = this.buildAtStWaterWake(g);
    } else {
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(4.2, 5.6, 5.2, 8),
        new THREE.MeshStandardMaterial({ color: 0x525a64, roughness: 0.6, metalness: 0.5 }),
      );
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(3.4, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0x76828e, roughness: 0.45, metalness: 0.55 }),
      );
      dome.position.y = 3.0;
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 0.65, 6.4, 6).rotateX(Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: 0x20262e, metalness: 0.8, roughness: 0.3 }),
      );
      barrel.position.set(0, 3.4, 3.4);
      g.add(base, dome, barrel);
    }

    this.group.add(g);
    const hitYOffset = kind === 'atat' ? 26 : kind === 'atst' ? 10.8 : 0;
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
      isCapitalPart: kind === 'atat' || kind === 'atst',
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

    for (const e of this.enemies) {
      e.hp = e.maxHp;
      e.alive = true;
      e.fallT = 0;
      e.pos.copy(e.spawnPos);
      if (e.kind === 'atat') {
        e.pos.y = choraxHeightAt(e.pos.x, e.pos.z);
      } else if (e.kind === 'atst') {
        e.pos.y = Math.max(WATER_Y - 5.2, choraxHeightAt(e.pos.x, e.pos.z));
      }
      e.vel.set(0, 0, 0);
      e.group.position.copy(e.pos);
      e.group.rotation.set(0, 0, 0);
      if (e.atstHead) e.atstHead.rotation.set(0, 0, 0);
      if (e.atstLegL) e.atstLegL.rotation.set(0, 0, 0);
      if (e.atstLegR) e.atstLegR.rotation.set(0, 0, 0);
      if (e.kind === 'atat' || e.kind === 'atst') this.syncAtAtWaterWake(e);
      e.active = e.wave === 0;
      e.target.alive = e.active;
      const resetYOff = e.kind === 'atat' ? 26 : e.kind === 'atst' ? 10.8 : 0;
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

    if (this.awaitingShipSelect) return;

    const ship = this.game.activeShip;
    if (!ship) return;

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

    // Chorax ceiling & lake/mountain floor safety
    if (ship.pos.y > 620) ship.pos.y = 620;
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
      if (ship.pos.z < 1180) {
        this.radio('patrols', 'WEDGE: Imperial TIE patrols and Probe Droids in the mist! Keep searching the valley!', '#86ecff');
      }
      if (ship.pos.z < 260) {
        this.radio('ping', 'ZEV: Picking up a faint Rebel transponder signal from the eastern lake cove!', '#ffd84f');
      }
      if (ship.pos.distanceTo(this.nonnahCrashPos) < 395) {
        this.stage = 1;
        this.defendWave = 1;
        this.defendTimer = 0;
        if (this.beaconRing) this.beaconRing.visible = true;
        this.activateWave(1);
        this.radio(
          'found_nonnah',
          'NONNAH CREW: Rogue Leader, you found us! AT-AT walkers and TIE Bombers are closing in - protect the shuttle while we repair!',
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

    this.updateWingmen(dt, ship.pos, ship.forward);
    this.updateEnemies(dt, ship.pos);
    this.updateBolts(dt, ship.pos);
  }

  private countActiveShuttleThreats(): number {
    let n = 0;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (e.wave >= 1 && (e.kind === 'atat' || e.kind === 'atst' || e.kind === 'tie_bomber' || e.kind === 'tie_fighter')) n++;
    }
    return n;
  }

  private countActiveBombersAndWalkers(): number {
    let n = 0;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (e.kind === 'atat' || e.kind === 'atst' || e.kind === 'tie_bomber') n++;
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

      // Reached Orbital Escape / Hyperspace Jump Vector!
      if (this.nonnahPos.z <= ESCAPE_Z + 55) {
        this.triggerNonnahHyperspaceVictory();
        return;
      }
    }

    this.nonnahGroup.position.copy(this.nonnahPos);
    this.nonnahGroup.quaternion.copy(this.nonnahQuat);
  }

  private triggerNonnahHyperspaceVictory(): void {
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

    this.completed = true;
    this.stage = 3;
    const hullPct = this.getNonnahHullPct();
    this.medal =
      hullPct >= 72 && this.kills >= 18
        ? 'GOLD'
        : hullPct >= 42 && this.kills >= 10
          ? 'SILVER'
          : 'BRONZE';
    this.radio(
      'win',
      `NONNAH CREW: Jumping to hyperspace - thank you, Rogue Squadron! (${this.medal} MEDAL)`,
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
        this.game.hud.toast(`WARNING: Nonnah hull critical (${pct}%)! Stop those TIE Bombers!`, '#ff5848');
      } else if (pct <= 68) {
        this.game.hud.toast(`NONNAH CREW: We are taking heavy fire (${pct}% hull)!`, '#ffb048');
      }
    }
  }

  private getNonnahHullPct(): number {
    return clamp(Math.ceil((this.nonnahHp / this.nonnahMaxHp) * 100), 0, 100);
  }

  private activateWave(w: number): void {
    if (this.wavesTriggered.has(w)) return;
    this.wavesTriggered.add(w);
    for (const e of this.enemies) {
      if (e.wave === w && e.alive) {
        e.active = true;
        e.target.alive = true;
        e.group.visible = true;
      }
    }
  }

  private updateWingmen(dt: number, playerPos: THREE.Vector3, playerFwd: THREE.Vector3): void {
    if (this.game.hyperspace?.isInTunnel()) return;
    const right = new THREE.Vector3(-playerFwd.z, 0, playerFwd.x).normalize();
    for (const wm of this.wingmen) {
      // Prioritize TIE Bombers threatening the Nonnah!
      let tgt: ChoraxEnemy | null = null;
      let bestScore = 620;
      for (const e of this.enemies) {
        if (!e.alive || !e.active || e.kind === 'atat' || e.kind === 'atst') continue;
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
        // Animate toppling AT-AT / AT-ST collapse into the Chorax lagoon!
        if (e.kind === 'atat' || e.kind === 'atst') {
          if (e.waterWake) e.waterWake.root.visible = false;
          if (e.fallT !== undefined && e.fallT > 0 && e.fallT < 1.5) {
            e.fallT += dt;
            const p = clamp(e.fallT / (e.kind === 'atst' ? 0.95 : 1.2), 0, 1);
            e.group.rotation.z = p * p * 1.38;
            e.group.position.y = e.pos.y - p * p * (e.kind === 'atst' ? 4.2 : 5.5);
            if (e.fallT >= 1.45) e.group.visible = false;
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
        if (horizDist > stopD && this.nonnahState === 'crashed') {
          const walkSpd = 6.2;
          e.pos.x += (dx / horizDist) * walkSpd * dt;
          e.pos.z += (dz / horizDist) * walkSpd * dt;
          e.pos.y = choraxHeightAt(e.pos.x, e.pos.z);
          // Subtle heavy walking cadence sway while feet remain planted deep on the submerged lagoon bed
          e.group.position.set(e.pos.x, e.pos.y + Math.abs(Math.sin(e.phase * 2.6)) * 0.35, e.pos.z);
        } else {
          e.pos.y = choraxHeightAt(e.pos.x, e.pos.z);
          e.group.position.copy(e.pos);
        }
        this.syncAtAtWaterWake(e);

        const muzzleY = e.pos.y + 26;
        if (e.headRig) {
          const pitchDown = clamp(Math.atan2(muzzleY - this.nonnahPos.y, horizDist), -0.22, 0.42);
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
      } else if (e.kind === 'atst') {
        // Agile Imperial AT-ST Scout Walker wading IN the Chorax lagoon shallows & firing twin chin blasters!
        if (this.game.isMobileGraphics) {
          e.group.visible = e.pos.distanceToSquared(playerPos) <= 520 * 520;
        } else if (!e.group.visible) {
          e.group.visible = true;
        }
        const dx = this.nonnahPos.x - e.pos.x;
        const dz = this.nonnahPos.z - e.pos.z;
        const horizDist = Math.hypot(dx, dz) || 1;
        const yaw = Math.atan2(dx, dz);

        const stopD = e.stopDist ?? 94;
        if (horizDist > stopD && this.nonnahState === 'crashed') {
          const walkSpd = 8.4;
          e.pos.x += (dx / horizDist) * walkSpd * dt;
          e.pos.z += (dz / horizDist) * walkSpd * dt;
          e.pos.y = Math.max(WATER_Y - 5.2, choraxHeightAt(e.pos.x, e.pos.z));
          const s = Math.sin(e.phase * 3.4);
          if (e.atstLegL) e.atstLegL.rotation.x = s * 0.35;
          if (e.atstLegR) e.atstLegR.rotation.x = -s * 0.35;
          e.group.position.set(e.pos.x, e.pos.y + Math.abs(s) * 0.38, e.pos.z);
          e.group.rotation.set(0, yaw, Math.cos(e.phase * 3.4) * 0.032);
        } else {
          e.pos.y = Math.max(WATER_Y - 5.2, choraxHeightAt(e.pos.x, e.pos.z));
          e.group.position.copy(e.pos);
          e.group.rotation.set(0, yaw, 0);
          if (e.atstLegL) e.atstLegL.rotation.x = lerp(e.atstLegL.rotation.x, 0, Math.min(1, dt * 5));
          if (e.atstLegR) e.atstLegR.rotation.x = lerp(e.atstLegR.rotation.x, 0, Math.min(1, dt * 5));
        }
        this.syncAtAtWaterWake(e);

        const muzzleY = e.pos.y + 11.0;
        const distToPlayer = e.pos.distanceTo(playerPos);
        const aimAtPlayer = distToPlayer < 190 && playerPos.y < 145;
        const aimTarget = aimAtPlayer ? playerPos : this.nonnahPos;
        const adx = aimTarget.x - e.pos.x;
        const adz = aimTarget.z - e.pos.z;
        const aHoriz = Math.max(6, Math.hypot(adx, adz));
        let relYaw = Math.atan2(adx, adz) - yaw;
        while (relYaw > Math.PI) relYaw -= Math.PI * 2;
        while (relYaw < -Math.PI) relYaw += Math.PI * 2;
        if (e.atstHead) {
          e.atstHead.rotation.y = clamp(relYaw, -1.15, 1.15);
          e.atstHead.rotation.x = clamp(-Math.atan2(aimTarget.y - muzzleY, aHoriz), -0.52, 0.38);
        }

        e.target.pos.set(e.pos.x, e.pos.y + 10.8, e.pos.z);
        e.fireCD -= dt;
        if ((shuttleVulnerable || aimAtPlayer) && e.fireCD <= 0 && aHoriz < 360 && Math.abs(relYaw) < 1.25) {
          e.fireCD = 2.8 + this.rnd() * 1.1;
          const aimYaw = yaw + clamp(relYaw, -1.15, 1.15);
          const muzzle = new THREE.Vector3(
            e.pos.x + Math.sin(aimYaw) * 5.4,
            muzzleY,
            e.pos.z + Math.cos(aimYaw) * 5.4,
          );
          this.spawnBolt(muzzle, aimTarget, 345, aimAtPlayer ? 5.0 : 3.2, 0xff3628, false, false);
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

      if (e.kind === 'atat' || e.kind === 'atst') {
        e.fallT = 0.01;
        this.game.fx.explosion(e.target.pos, e.kind === 'atst' ? 2.0 : 2.8);
        this.game.debris?.burst(e.target.pos, e.kind === 'atst' ? 6 : 9, e.kind === 'atst' ? 1.0 : 1.4, 46);
        this.game.audio.spaceExplosion(e.kind === 'atst' ? 1.4 : 1.9, e.target.pos);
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
      const priorityBonus = e.kind === 'tie_bomber' ? 0.16 : e.kind === 'atat' || e.kind === 'atst' ? 0.12 : 0;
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
    if (this.stage >= 1 && this.nonnahGroup.visible) {
      list.push({ pos: this.nonnahPos, team: 'capital', name: 'Lambda Shuttle Nonnah' });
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
        stage: 3,
        totalStages: 3,
        title: `Lambda Shuttle Nonnah Escaped (${this.medal ?? 'BRONZE'} Medal)`,
        detail: `Nonnah Hull ${hullPct}% | Kills: ${this.kills}`,
        waypoint: null,
        completed: true,
        failed: false,
        medal: this.medal,
        nonnahHullPct: hullPct,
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
        totalStages: 3,
        title: 'Nonnah Destroyed - Mission Failed',
        detail: 'The captured Lambda-class shuttle Nonnah was destroyed by Imperial forces.',
        waypoint: null,
        completed: false,
        failed: true,
        medal: null,
        nonnahHullPct: 0,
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
        totalStages: 3,
        title: 'Locate Lambda-Shuttle Wreck Nonnah',
        detail: `Search misty Chorax Lake Basin | Patrol TIEs: ${patrolsLeft} | Kills: ${this.kills}`,
        waypoint: distToWreck < 620 ? this.nonnahCrashPos : this.searchZonePos,
        completed: false,
        failed: false,
        medal: null,
        nonnahHullPct: hullPct,
        convoyAlive: 1,
        convoyTotal: 1,
        convoyPct: hullPct,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 1) {
      const bombers = this.enemies.filter((e) => e.alive && e.active && e.kind === 'tie_bomber').length;
      const walkers = this.enemies.filter((e) => e.alive && e.active && (e.kind === 'atat' || e.kind === 'atst')).length;
      return {
        stage: 1,
        totalStages: 3,
        title: `Defend Lambda Shuttle Nonnah (Wave ${this.defendWave}/3)`,
        detail: `Nonnah Hull ${hullPct}% | Bombers: ${bombers} | Walkers: ${walkers} | Kills: ${this.kills}`,
        waypoint: this.nonnahPos,
        completed: false,
        failed: false,
        medal: null,
        nonnahHullPct: hullPct,
        convoyAlive: 1,
        convoyTotal: 1,
        convoyPct: hullPct,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }

    // stage === 2: Escort flying Lambda Shuttle Nonnah to Hyperspace Jump!
    const escortPct = clamp(
      Math.round(((LAKE_Z - this.nonnahPos.z) / (LAKE_Z - ESCAPE_Z)) * 100),
      0,
      100,
    );
    return {
      stage: 2,
      totalStages: 3,
      title: 'Escort Flying Lambda Shuttle Nonnah',
      detail: `Nonnah Hull ${hullPct}% | Escape Vector ${escortPct}% | Kills: ${this.kills}`,
      waypoint: this.nonnahPos,
      completed: false,
      failed: false,
      medal: null,
      nonnahHullPct: hullPct,
      convoyAlive: 1,
      convoyTotal: 1,
      convoyPct: hullPct,
      kills: this.kills,
      elapsed: this.elapsed,
    };
  }
}
