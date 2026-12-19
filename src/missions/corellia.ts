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
import { createAtPtRig, type AtPtRigController } from '../entities/vehicleRig';
import { getTerrainPhotoUniform } from '../world/terrainTextures';
import { applyPbrSurface } from '../world/pbrMaterials';

export interface CorelliaObjective {
  stage: number;
  totalStages: number;
  title: string;
  detail: string;
  waypoint: THREE.Vector3 | null;
  completed: boolean;
  failed: boolean;
  medal: 'GOLD' | 'SILVER' | 'BRONZE' | null;
  shuttleHullPct: number;
  showHealthBar: boolean;
  extractionActive: boolean;
  kills: number;
  deaths: number;
  elapsed: number;
}

type CorelliaEnemyKind =
  | 'turbolaser'
  | 'atpt'
  | 'jammer'
  | 'tie_fighter'
  | 'tie_interceptor'
  | 'tie_bomber';

interface CorelliaEnemy {
  id: string;
  kind: CorelliaEnemyKind;
  name: string;
  wave: number;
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
  atptRig?: AtPtRigController | null;
  beamMesh?: THREE.Mesh | null;
  fallT?: number;
  target: SpaceTarget;
}

interface CorelliaWingman {
  name: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  offset: THREE.Vector3;
  fireCD: number;
  foilPivots: FoilPivot[];
  sfoilOpen: number;
}

interface CorelliaBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  fromAlly: boolean;
}

const OCEAN_Y = 0.0;
const START_Z = 2050;
const SPACEPORT_Z = 1020;
const BRIDGE_Z = -40;
const BLOCKADE_Z = -1080;
const ESCAPE_Z = -1960;

const CORELLIA_GLSL_NOISE = `
  float corHash2(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 41.23);
    return fract(p.x * p.y);
  }
  float corNoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(corHash2(i), corHash2(i + vec2(1.0, 0.0)), f.x),
      mix(corHash2(i + vec2(0.0, 1.0)), corHash2(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float corFbm2(vec2 p) {
    mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * corNoise2(p);
      p = m * p * 2.02;
      a *= 0.5;
    }
    return v;
  }
`;

function enhanceCorelliaCoastMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => 'corellia-bf2017-coast-pbr-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoRock = getTerrainPhotoUniform('tatooine_sandstone');
    shader.uniforms.uPhotoBasalt = getTerrainPhotoUniform('sullust_basalt');
    shader.uniforms.uPhotoSand = getTerrainPhotoUniform('tatooine_sand');
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCorWorldPos;
        varying vec3 vCorWorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 cwp = modelMatrix * vec4(transformed, 1.0);
        vCorWorldPos = cwp.xyz;
        vCorWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoRock;
        uniform sampler2D uPhotoBasalt;
        uniform sampler2D uPhotoSand;
        varying vec3 vCorWorldPos;
        varying vec3 vCorWorldNorm;
        ${CORELLIA_GLSL_NOISE}
        vec3 corTriPlanar(sampler2D tex, vec3 wp, vec3 wn, float sc) {
          vec3 w = pow(abs(wn), vec3(4.0));
          w /= max(0.0001, w.x + w.y + w.z);
          return texture2D(tex, wp.zy * sc).rgb * w.x
               + texture2D(tex, wp.xz * sc).rgb * w.y
               + texture2D(tex, wp.xy * sc).rgb * w.z;
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 wp = vCorWorldPos;
          vec3 wn = normalize(vCorWorldNorm);
          float h = wp.y;
          float slope = clamp(1.0 - wn.y, 0.0, 1.0);
          float nMacro = corFbm2(wp.xz * 0.0075);
          float nMid = corFbm2(wp.xz * 0.042 + vec2(1.9, -2.6));

          vec3 rockRaw = corTriPlanar(uPhotoRock, wp, wn, 0.032);
          vec3 basRaw  = corTriPlanar(uPhotoBasalt, wp, wn, 0.038);
          vec3 sandRaw = texture2D(uPhotoSand, wp.xz * 0.042).rgb;
          float rockLum = dot(rockRaw, vec3(0.3333));
          float basLum  = clamp(dot(basRaw, vec3(0.3333)) * 4.5, 0.36, 1.55);
          float sandLum = dot(sandRaw, vec3(0.3333));

          // Corellian coastal terrace: wet sea-wall basalt, warm coastal limestone, manicured urban parkland & concrete pads
          vec3 wetShore   = vec3(0.068, 0.078, 0.088) * (0.65 + sandLum * 0.65);
          vec3 concrete   = vec3(0.24, 0.255, 0.275) * (0.76 + rockLum * 0.42);
          vec3 highland   = mix(vec3(0.11, 0.165, 0.105), vec3(0.195, 0.225, 0.135), nMid) * (0.72 + rockLum * 0.45);
          vec3 cliffStone = mix(vec3(0.14, 0.145, 0.16), vec3(0.29, 0.265, 0.24), smoothstep(0.25, 0.80, rockLum)) * basLum;

          float strata = sin((wp.y + nMacro * 14.0) * 0.48);
          cliffStone *= (0.84 + 0.18 * strata);

          // Urban Coronet shelf around west coast (x < -190) uses crisp ferrocrete plaza paving
          float urbanMask = smoothstep(-140.0, -290.0, wp.x) * smoothstep(6.0, 20.0, h) * (1.0 - smoothstep(0.24, 0.48, slope));
          vec3 c = mix(wetShore, highland, smoothstep(1.2, 9.5, h));
          c = mix(c, concrete, urbanMask * 0.78);
          c = mix(c, cliffStone, smoothstep(0.22, 0.50, slope));

          // Glossy wave-splash darkening near OCEAN_Y
          float wetBand = 1.0 - smoothstep(0.0, 4.5, h);
          c *= mix(1.0, 0.64, wetBand * 0.82);
          diffuseColor.rgb = c * (0.90 + 0.18 * nMacro);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float wetShore = 1.0 - smoothstep(0.0, 5.2, vCorWorldPos.y);
          roughnessFactor = mix(0.82, 0.16, wetShore);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 wp = vCorWorldPos;
          vec3 wn = normalize(vCorWorldNorm);
          float hRel = dot(corTriPlanar(uPhotoRock, wp, wn, 0.036), vec3(0.3333)) * 0.34
                     + sin((wp.y + corFbm2(wp.xz * 0.015) * 10.0) * 0.82) * 0.14;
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

/** Coastal Coronet Bay terrain: wide deep ocean channel along center, Coronet City bluff on west (-X), sea cliffs & harbor headlands on east (+X). */
export function corelliaHeightAt(x: number, z: number): number {
  const bayCenter = Math.sin(z * 0.0012) * 135;
  const rx = x - bayCenter;

  // Western Coronet City terraced waterfront plateau (rx < -240)
  const westCoast = smoothstep(-185, -360, rx);
  const westBluff = smoothstep(-620, -1180, rx) * 115;
  const westH = westCoast * 24 + westBluff;

  // Eastern coastal sea-cliff headland & Imperial harbor defense promontories (rx > 260)
  const eastCoast = smoothstep(235, 420, rx);
  const eastPeak = smoothstep(460, 1050, rx) * 145;
  const eastH = eastCoast * 22 + eastPeak;

  // Coronet Spaceport Harbor Jetty extending into the bay at z = SPACEPORT_Z
  const jettyDist = Math.hypot((x + 210) * 0.72, (z - SPACEPORT_Z) * 0.95);
  const jetty = (1 - smoothstep(130, 210, jettyDist)) * 18;

  // Harbor defense islands flanking the bridge & blockade channel
  const isleE = (1 - smoothstep(55, 118, Math.hypot(x - 240, z - (BRIDGE_Z + 120)))) * 20;
  const isleW = (1 - smoothstep(55, 118, Math.hypot(x + 245, z - (BRIDGE_Z - 90)))) * 20;
  const blkW = (1 - smoothstep(48, 105, Math.hypot(x + 215, z - BLOCKADE_Z))) * 22;
  const blkE = (1 - smoothstep(48, 105, Math.hypot(x - 215, z - BLOCKADE_Z))) * 22;

  const crag = fbm(x * 0.0034 + 4.1, z * 0.0034 - 2.3, 4) * 34;
  const fine = fbm(x * 0.011 - 1.4, z * 0.011 + 3.2, 2) * 8;
  const landMask = clamp(Math.max(westCoast, eastCoast), 0, 1);

  return -12 + Math.max(westH, eastH, jetty, isleE, isleW, blkW, blkE) + (crag + fine) * landMask;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _m4 = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Star Wars: Rogue Squadron 3D - Mission 04: "Defection at Corellia"
 *
 * Stage 0: Rendezvous with General Crix Madine's defector Lambda shuttle lifting off from Coronet Spaceport.
 * Stage 1: Escort Madine's shuttle across Coronet Bay while eliminating harbor defense turbolasers,
 *          landing-pad AT-PT walkers, and waves of Imperial TIE Interceptors and TIE Bombers.
 * Stage 2: Smash the 3 Imperial Harbor Shield / Jamming Blockade Pylons so Madine punches to hyperspace.
 * Stage 3: Climb into the upper-sky Rogue Squadron Rendezvous Zone for a synchronized squadron hyperspace jump.
 */
export class CorelliaMission {
  readonly group = new THREE.Group();
  active = false;
  stage = 0;
  completed = false;
  failed = false;
  medal: 'GOLD' | 'SILVER' | 'BRONZE' | null = null;
  elapsed = 0;
  kills = 0;
  deaths = 0;
  playerVariant: ShipVariant = 'starfighter';
  awaitingShipSelect = false;

  private built = false;
  private respawnTimer = 0;
  private ownedFallbackShips: Partial<Record<ShipVariant, Ship>> = {};
  private enemies: CorelliaEnemy[] = [];
  private wingmen: CorelliaWingman[] = [];
  private bolts: CorelliaBolt[] = [];

  private phase: 'intro' | 'combat' | 'extracting' = 'combat';
  private introT = 0;
  private extractJumpT = 0;
  private extractJumped = false;
  private extractionActive = false;

  // General Crix Madine's Defector Lambda-class Shuttle
  private shuttleGroup = new THREE.Group();
  private shuttleFoils: FoilPivot[] = [];
  private shuttlePlumes: THREE.Group[] = [];
  private shuttlePos = new THREE.Vector3(-195, 22, SPACEPORT_Z);
  private shuttleVel = new THREE.Vector3();
  private shuttleQuat = new THREE.Quaternion();
  private shuttleHp = 4200;
  private readonly shuttleMaxHp = 4200;
  private shuttleState: 'launching' | 'escort' | 'holding' | 'jumped' | 'destroyed' = 'launching';
  private shuttleHitToastCD = 0;
  private bridgeTraffic: { mesh: THREE.Mesh; dir: number; speed: number; x: number }[] = [];

  // Harbor Jamming Shield Wall blocking Madine until the 3 Jammer Pylons fall
  private blockadeWall: THREE.Mesh | null = null;
  private blockadeWallUniforms: { uTime: { value: number } } | null = null;

  // Upper-sky cooperative squadron rendezvous zone
  private rendezvousPos = new THREE.Vector3(0, 390, ESCAPE_Z - 140);
  private rendezvousGroup = new THREE.Group();
  private rendezvousRingA: THREE.Mesh | null = null;
  private rendezvousRingB: THREE.Mesh | null = null;

  // Hyperspace jump flash sprite
  private jumpFlashSprite: THREE.Sprite | null = null;
  private jumpFlashMat: THREE.SpriteMaterial | null = null;
  private jumpFlashT = 0;

  // Atmosphere & animated shaders
  private skyDomeMesh: THREE.Mesh | null = null;
  private skyUniforms: { uTime: { value: number } } | null = null;
  private oceanUniforms: { uTime: { value: number }; uCameraPos: { value: THREE.Vector3 } } | null = null;
  private isdGroup: THREE.Group | null = null;
  private beaconGlowMat: THREE.MeshBasicMaterial | null = null;

  private radioFlags = new Set<string>();
  private wavesTriggered = new Set<number>();
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;
  private rnd = mulberry32(19980404);

  private readonly enemyBoltGeo = new THREE.CylinderGeometry(0.17, 0.17, 6.2, 5).rotateX(Math.PI / 2);
  private readonly enemyGreenMat = new THREE.MeshBasicMaterial({ color: 0x4cff6e });
  private readonly enemyAmberMat = new THREE.MeshBasicMaterial({ color: 0xff6a28 });
  private readonly allyRedMat = new THREE.MeshBasicMaterial({ color: 0xff463a });

  constructor(private game: Game) {
    this.group.name = 'mission-corellia';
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
    if (this.game.onCorelliaRespawnReady) {
      this.game.onCorelliaRespawnReady();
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

    const ship = this.getShipForVariant(variant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === ship;
    }

    const anchorZ = Math.min(START_Z - 120, this.shuttlePos.z + 360);
    const rx = clamp(this.shuttlePos.x * 0.4, -180, 180);
    const ry = Math.max(OCEAN_Y + 95, corelliaHeightAt(rx, anchorZ) + 75);

    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(rx, ry, anchorZ, Math.PI, 102);

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    this.game.cam.resetUp();
    this.game.hyperspace?.trigger(1.0, 0.7);
  }

  enter(shipVariant: ShipVariant = 'starfighter'): void {
    if (this.game.order66?.active) this.game.order66.exit();
    if (this.game.assault?.active) this.game.assault.exit();
    if (this.game.nonnah?.active) this.game.nonnah.exit();
    if (this.game.sullust?.active) this.game.sullust.exit();
    if (this.game.jediStarfighter?.active) this.game.jediStarfighter.exit();
    if (this.game.kile2?.active) this.game.kile2.exit();
    if (this.game.podrace?.active) this.game.podrace.exit();

    void preloadFotgForMap('corellia', this.game.isMobileGraphics);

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
    this.deaths = 0;
    this.jumpFlashT = 0;
    this.shuttleHitToastCD = 0;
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
    this.game.phys.floorOverride = (x, z) => Math.max(OCEAN_Y, corelliaHeightAt(x, z));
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
    const startX = 25;
    const startY = 104;
    this.game.activeShip = playerShip;
    playerShip.occupied = true;
    playerShip.placeFlying(startX, startY, START_Z, Math.PI, 92);
    playerShip.sfoilTarget = 0;
    playerShip.sfoilOpen = 0;
    playerShip.applyFoils();

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(playerShip.pos);

    this.game.cam.resetUp();
    this.game.camera.position.set(startX - 24, startY + 8, START_Z - 32);
    this.game.camera.lookAt(startX, startY, START_Z);

    for (const wm of this.wingmen) {
      wm.pos.set(startX + wm.offset.x, startY + wm.offset.y, START_Z + wm.offset.z);
      wm.vel.set(0, 0, -90);
      wm.group.position.copy(wm.pos);
      wm.group.visible = true;
      this.syncWingmanFoils(wm, 0, 0);
    }

    this.applyAtmosphere();
    this.radio(
      'intro',
      'WEDGE: Rogue Squadron, General Crix Madine is defecting from Coronet Spaceport! Lock S-foils and escort his Lambda shuttle past the harbor blockade!',
      '#ffd864',
    );
    this.game.audio.setMusic('assault_bespin');
  }

  private syncWingmanFoils(wm: CorelliaWingman, want: number, dt: number): void {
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

    if (this.savedSceneBeforeRender) {
      this.game.scene.onBeforeRender = this.savedSceneBeforeRender;
      this.savedSceneBeforeRender = null;
    }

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

  private radio(key: string, msg: string, color = '#ffd864'): void {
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

    // Battlefront II (2017) Coronet City Golden-Hour / Dusk Coastal Skyline Atmosphere (constant light count!)
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0x524658);
    else scene.background.setHex(0x524658);
    const fogFar = this.game.isQualityGraphics ? 3600 : 2800;
    this.game.setSceneFog(0x7c5850, 2.4 / Math.max(120, fogFar));
    if (world?.sun) {
      world.sun.color.setHex(0xffb878);
      world.sun.intensity = this.game.isQualityGraphics ? 3.25 : 2.55;
      if (this.game.isQualityGraphics && cam) {
        const sc = world.sun.shadow.camera;
        if (sc.left !== -340 || sc.right !== 340 || sc.top !== 340 || sc.bottom !== -340 || sc.near !== 18 || sc.far !== 1650) {
          sc.left = -340;
          sc.right = 340;
          sc.top = 340;
          sc.bottom = -340;
          sc.near = 18;
          sc.far = 1650;
          sc.updateProjectionMatrix();
        }
        world.sun.shadow.bias = -0.00024;
        world.sun.shadow.normalBias = 0.11;
        // Smooth un-snapped directional sun follow eliminates 2m shadow-camera twitch jitter
        world.sun.target.position.set(cam.position.x, cam.position.y, cam.position.z);
        world.sun.position.set(cam.position.x - 460, cam.position.y + 240, cam.position.z - 520);
        world.sun.target.updateMatrixWorld();
        world.sun.updateMatrixWorld();
      }
    }
    if (world?.hemi) {
      world.hemi.color.setHex(0x8896c8);
      world.hemi.groundColor.setHex(0x3a2622);
      world.hemi.intensity = this.game.isQualityGraphics ? 1.05 : 1.24;
    }
  }

  private buildWorld(): void {
    const rnd = mulberry32(19980404);
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;

    // 1. Golden-Hour / Dusk Corellian Coastal Sky Dome
    this.skyUniforms = { uTime: { value: 0 } };
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(6600, 44, 28),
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
          ${CORELLIA_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float y = d.y;
            vec3 zenith    = vec3(0.055, 0.095, 0.215);
            vec3 duskBlue  = vec3(0.22, 0.24, 0.40);
            vec3 roseAmber = vec3(0.68, 0.36, 0.26);
            vec3 goldHoriz = vec3(0.95, 0.56, 0.30);

            vec3 col = mix(goldHoriz, roseAmber, smoothstep(-0.04, 0.10, y));
            col = mix(col, duskBlue, smoothstep(0.08, 0.36, y));
            col = mix(col, zenith, smoothstep(0.32, 0.85, y));

            vec3 sunDir = normalize(vec3(-0.56, 0.22, -0.80));
            float mu = max(dot(d, sunDir), 0.0);

            if (y > 0.015) {
              vec2 uv = d.xz / (y + 0.18);
              vec2 drift = vec2(uTime * 0.0045, -uTime * 0.0025);
              float cA = corFbm2(uv * 0.72 + vec2(2.3, -1.4) + drift);
              float cB = corFbm2(uv * 2.1 + vec2(-1.7, 3.2) - drift * 1.4);
              float cloud = smoothstep(0.36, 0.82, cA * 0.65 + cB * 0.35);
              vec3 cDark = vec3(0.16, 0.14, 0.22);
              vec3 cLit  = mix(vec3(0.76, 0.48, 0.38), vec3(1.0, 0.78, 0.48), pow(mu, 3.0));
              vec3 cCol = mix(cLit, cDark, smoothstep(0.38, 0.84, cA));
              col = mix(col, cCol, cloud * smoothstep(0.015, 0.22, y) * 0.62);
            }

            // Golden-hour Corellian sun disk & atmospheric scattering halo
            col += vec3(1.0, 0.72, 0.40) * (pow(mu, 6.0) * 0.30 + pow(mu, 48.0) * 0.65);
            col += vec3(1.0, 0.94, 0.80) * pow(mu, 280.0) * 1.1;

            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    this.skyDomeMesh = skyDome;
    this.group.add(skyDome);

    // 2. Photogrammetry Coastal Cliffs, Coronet Waterfront Terrace & Harbor Islands
    const segX = mob ? 120 : 184;
    const segZ = mob ? 156 : 228;
    const terrainGeo = new THREE.PlaneGeometry(5400, 6200, segX, segZ);
    terrainGeo.rotateX(-Math.PI / 2);
    const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, corelliaHeightAt(pos.getX(i), pos.getZ(i)));
    }
    terrainGeo.computeVertexNormals();
    const terrainMat = enhanceCorelliaCoastMaterial(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0.08 }),
    );
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    this.group.add(terrainMesh);

    // 3. Deep Reflective Corellian Ocean Bay (Battlefront II 2017 Golden-Hour Water Shader)
    this.oceanUniforms = {
      uTime: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
    };
    const oceanMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(5800, 6600, 64, 64).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        transparent: true,
        fog: false,
        uniforms: this.oceanUniforms,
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
          varying vec3 vWorldPos;
          varying float vDist;
          ${CORELLIA_GLSL_NOISE}
          void main() {
            vec2 xz = vWorldPos.xz;
            float distFade = 1.0 - smoothstep(380.0, 2900.0, vDist);
            float e = 1.3;
            float w0 = corFbm2(xz * 0.038 + vec2(uTime * 0.28, -uTime * 0.19));
            float wx = corFbm2((xz + vec2(e, 0.0)) * 0.038 + vec2(uTime * 0.28, -uTime * 0.19));
            float wz = corFbm2((xz + vec2(0.0, e)) * 0.038 + vec2(uTime * 0.28, -uTime * 0.19));
            float c0 = corNoise2(xz * 0.16 + vec2(-uTime * 0.36, uTime * 0.24));
            float cx = corNoise2((xz + vec2(0.6, 0.0)) * 0.16 + vec2(-uTime * 0.36, uTime * 0.24));
            float cz = corNoise2((xz + vec2(0.0, 0.6)) * 0.16 + vec2(-uTime * 0.36, uTime * 0.24));
            float s1 = 0.56 * (0.25 + 0.75 * distFade);
            float s2 = 0.18 * distFade;
            vec3 N = normalize(vec3((w0 - wx) * s1 + (c0 - cx) * s2, 1.0, (w0 - wz) * s1 + (c0 - cz) * s2));
            vec3 V = normalize(uCameraPos - vWorldPos);
            vec3 L = normalize(vec3(-0.56, 0.22, -0.80));
            vec3 R = reflect(-V, N);

            vec3 deepOcean = vec3(0.022, 0.062, 0.118);
            vec3 bayMid    = vec3(0.048, 0.125, 0.185);
            vec3 waterCol  = mix(deepOcean, bayMid, smoothstep(0.35, 0.78, w0));

            float ndv = max(dot(N, V), 0.0);
            float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.2);
            vec3 reflSky = mix(vec3(0.18, 0.20, 0.34), vec3(0.88, 0.50, 0.32), pow(1.0 - max(R.y, 0.0), 2.4));
            vec3 col = mix(waterCol, reflSky, clamp(fresnel * 0.88, 0.0, 0.94));

            // Golden-hour glittering sun road across Coronet Bay
            vec3 H = normalize(L + V);
            float ndh = max(dot(N, H), 0.0);
            float spec = pow(ndh, 240.0) * 1.45 + pow(ndh, 32.0) * 0.28;
            col += vec3(1.0, 0.78, 0.48) * spec;

            float fogF = smoothstep(340.0, 3400.0, vDist);
            col = mix(col, vec3(0.486, 0.345, 0.314), fogF);
            gl_FragColor = vec4(col, 0.965);
          }
        `,
      }),
    );
    oceanMesh.position.y = OCEAN_Y;
    oceanMesh.renderOrder = 1;
    this.group.add(oceanMesh);

    // 4. Coronet City Illuminated Coastal Skyline, Seawalls, Spaceport Terminal & Grand Bay Bridge
    const towerMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x525c6a, roughness: 0.36, metalness: 0.70 }),
      'cityTowerSteel',
      { repeatX: 2, repeatY: 6 },
    );
    const towerWarm = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x6a6462, roughness: 0.42, metalness: 0.56 }),
      'cityTowerWarm',
      { repeatX: 2, repeatY: 6 },
    );
    const darkSteel = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x222832, roughness: 0.46, metalness: 0.78 }),
      'imperialDarkSteel',
      { repeatX: 4, repeatY: 2 },
    );
    const goldWinMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });
    const cyanWinMat = new THREE.MeshBasicMaterial({ color: 0x82e6ff });
    this.beaconGlowMat = new THREE.MeshBasicMaterial({ color: 0xff4234 });

    // Instanced Illuminated Urban Sky-Towers lining the western Coronet Waterfront
    const towerCount = mob ? 56 : 110;
    const towerBodyGeo = new THREE.BoxGeometry(1, 1, 1);
    const towerWinGeo = new THREE.BoxGeometry(1.03, 0.78, 1.03);
    const bodyInst = new THREE.InstancedMesh(towerBodyGeo, towerMat, towerCount);
    const winInst = new THREE.InstancedMesh(towerWinGeo, goldWinMat, towerCount);
    const im4 = new THREE.Matrix4();
    const iq = new THREE.Quaternion();
    const isc = new THREE.Vector3();
    let ti = 0;
    for (let i = 0; i < towerCount; i++) {
      const tz = -1580 + (i / towerCount) * 3260 + (rnd() - 0.5) * 90;
      const tier = i % 3;
      const tx = -360 - tier * 135 - rnd() * 95;
      const baseH = Math.max(16, corelliaHeightAt(tx, tz));
      const w = 28 + rnd() * 34;
      const d = 28 + rnd() * 38;
      const h = (tier === 0 ? 55 : tier === 1 ? 115 : 185) + rnd() * 115;
      iq.setFromAxisAngle(_up, (rnd() - 0.5) * 0.25);
      isc.set(w, h, d);
      im4.compose(new THREE.Vector3(tx, baseH + h * 0.5 - 4, tz), iq, isc);
      bodyInst.setMatrixAt(ti, im4);
      isc.set(w * 0.92, h * 0.14, d * 0.92);
      im4.compose(new THREE.Vector3(tx, baseH + h * 0.76, tz), iq, isc);
      winInst.setMatrixAt(ti, im4);
      ti++;
    }
    bodyInst.count = ti;
    winInst.count = ti;
    bodyInst.instanceMatrix.needsUpdate = true;
    winInst.instanceMatrix.needsUpdate = true;
    this.group.add(bodyInst, winInst);

    // Coronet Harbor Seawall Bulkheads & Spaceport Departure Terminal at z = SPACEPORT_Z
    const seawall = new THREE.Mesh(new THREE.BoxGeometry(28, 22, 3400), darkSteel);
    seawall.position.set(-295, 10, 60);
    this.group.add(seawall);

    const spaceportGrp = new THREE.Group();
    spaceportGrp.position.set(-205, 14, SPACEPORT_Z);
    const padDeck = new THREE.Mesh(new THREE.CylinderGeometry(86, 94, 8, 20), towerWarm);
    const padRing = new THREE.Mesh(new THREE.TorusGeometry(74, 1.4, 8, 36).rotateX(Math.PI / 2), cyanWinMat);
    padRing.position.y = 4.5;
    const terminalDome = new THREE.Mesh(
      new THREE.SphereGeometry(48, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
      towerMat,
    );
    terminalDome.position.set(-85, 4, -20);
    const ctrlTower = new THREE.Mesh(new THREE.CylinderGeometry(7, 11, 68, 10), darkSteel);
    ctrlTower.position.set(-96, 36, 48);
    const ctrlDeck = new THREE.Mesh(new THREE.CylinderGeometry(16, 13, 10, 12), towerWarm);
    ctrlDeck.position.set(-96, 70, 48);
    const ctrlGlass = new THREE.Mesh(new THREE.CylinderGeometry(16.4, 16.4, 3.2, 12), cyanWinMat);
    ctrlGlass.position.set(-96, 71, 48);
    spaceportGrp.add(padDeck, padRing, terminalDome, ctrlTower, ctrlDeck, ctrlGlass);
    this.group.add(spaceportGrp);

    // Battlefront II (2017) Coronet Bay Grand Suspension Bridge spanning Coronet Bay at z = BRIDGE_Z
    const bridgeGrp = new THREE.Group();
    bridgeGrp.position.set(0, 0, BRIDGE_Z);
    const deckY = 55;
    const spanHalf = 340;
    const towerX = 165;
    const towerTopY = 152;
    const cableHalfZ = 14.2;

    const concreteMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x5c636c, roughness: 0.88, metalness: 0.14 }),
      'ferrocrete',
      { repeatX: 3, repeatY: 3 },
    );
    const cableMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x262c36, roughness: 0.42, metalness: 0.78 }),
      'imperialDarkSteel',
    );
    const trussMat = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x353c48, roughness: 0.52, metalness: 0.68 }),
      'bridgeTruss',
      { repeatX: 4, repeatY: 2 },
    );
    const lampWarmMat = new THREE.MeshBasicMaterial({ color: 0xffd284 });
    const trafficWarmMat = new THREE.MeshBasicMaterial({ color: 0xffe096 });
    const trafficCyanMat = new THREE.MeshBasicMaterial({ color: 0x8ae8ff });

    // Main roadway deck + raised durasteel side parapets + median divider
    const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(spanHalf * 2 + 24, 4.2, 28), darkSteel);
    bridgeDeck.position.y = deckY;
    bridgeDeck.receiveShadow = true;
    const roadTop = new THREE.Mesh(new THREE.BoxGeometry(spanHalf * 2 + 20, 0.5, 22), concreteMat);
    roadTop.position.y = deckY + 2.25;
    const medianBar = new THREE.Mesh(new THREE.BoxGeometry(spanHalf * 2, 1.3, 1.6), towerWarm);
    medianBar.position.y = deckY + 2.9;
    bridgeGrp.add(bridgeDeck, roadTop, medianBar);

    for (const sz of [-1, 1]) {
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(spanHalf * 2 + 18, 2.2, 1.8), towerWarm);
      parapet.position.set(0, deckY + 3.1, sz * 13.4);
      const curbGlow = new THREE.Mesh(new THREE.BoxGeometry(spanHalf * 2, 0.75, 0.45), goldWinMat);
      curbGlow.position.set(0, deckY + 2.0, sz * 14.35);
      // Lower chord girder beneath deck
      const lowerChord = new THREE.Mesh(new THREE.BoxGeometry(spanHalf * 2, 1.6, 1.8), trussMat);
      lowerChord.position.set(0, deckY - 9.2, sz * 12.2);
      bridgeGrp.add(parapet, curbGlow, lowerChord);
    }

    // Under-deck steel cross-truss ribs & diagonal sway bracing
    const trussCount = 24;
    for (let ti = 0; ti <= trussCount; ti++) {
      const x = lerp(-spanHalf + 18, spanHalf - 18, ti / trussCount);
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 25.4), trussMat);
      crossBeam.position.set(x, deckY - 8.6, 0);
      bridgeGrp.add(crossBeam);
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(1.3, 8.2, 1.3), trussMat);
        post.position.set(x, deckY - 5.1, sz * 12.2);
        bridgeGrp.add(post);
      }
      if (ti < trussCount) {
        const nextX = lerp(-spanHalf + 18, spanHalf - 18, (ti + 1) / trussCount);
        const midX = (x + nextX) * 0.5;
        const dx = nextX - x;
        const diagLen = Math.hypot(dx, 7.6);
        const diagAng = Math.atan2(7.6, dx) * (ti % 2 === 0 ? 1 : -1);
        for (const sz of [-1, 1]) {
          const diag = new THREE.Mesh(new THREE.BoxGeometry(diagLen, 0.95, 0.95), trussMat);
          diag.position.set(midX, deckY - 5.1, sz * 12.2);
          diag.rotation.z = diagAng;
          bridgeGrp.add(diag);
        }
      }
    }

    // Submerged caisson piers + twin sculpted H-frame durasteel suspension towers
    for (const tx of [-towerX, towerX]) {
      // Submerged concrete caisson footing + waterline fender collar
      const caissonBase = new THREE.Mesh(new THREE.BoxGeometry(36, 26, 46), concreteMat);
      caissonBase.position.set(tx, -6, 0);
      const fenderCollar = new THREE.Mesh(new THREE.BoxGeometry(30, 8, 40), darkSteel);
      fenderCollar.position.set(tx, 8.5, 0);
      const pierCap = new THREE.Mesh(new THREE.BoxGeometry(24, 14, 35), towerMat);
      pierCap.position.set(tx, 19, 0);
      bridgeGrp.add(caissonBase, fenderCollar, pierCap);

      // Twin tapered H-frame durasteel columns
      for (const sz of [-1, 1]) {
        const lowerLeg = new THREE.Mesh(new THREE.BoxGeometry(9.6, 62, 7.2), towerWarm);
        lowerLeg.position.set(tx, 52, sz * cableHalfZ);
        const upperLeg = new THREE.Mesh(new THREE.BoxGeometry(7.2, 74, 5.6), towerMat);
        upperLeg.position.set(tx, 118, sz * cableHalfZ);
        const saddle = new THREE.Mesh(new THREE.BoxGeometry(9.4, 5.2, 7.0), darkSteel);
        saddle.position.set(tx, towerTopY + 1.5, sz * cableHalfZ);
        const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 1.4, 18, 6), darkSteel);
        spire.position.set(tx, towerTopY + 12, sz * cableHalfZ);
        const bOrb = new THREE.Mesh(new THREE.SphereGeometry(2.1, 8, 8), this.beaconGlowMat);
        bOrb.position.set(tx, towerTopY + 21.5, sz * cableHalfZ);
        bridgeGrp.add(lowerLeg, upperLeg, saddle, spire, bOrb);
      }
      // 3 sculpted H-frame cross-beams + crown portal truss
      for (const cy of [42, 92, 134, towerTopY - 2]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(7.0, cy > 130 ? 7.2 : 5.4, cableHalfZ * 2 + 2), towerWarm);
        beam.position.set(tx, cy, 0);
        const trim = new THREE.Mesh(new THREE.BoxGeometry(7.4, 1.1, cableHalfZ * 2 - 2), goldWinMat);
        trim.position.set(tx, cy, 0);
        bridgeGrp.add(beam, trim);
      }
    }

    // Shore anchorage piers at x = +/- spanHalf
    for (const ax of [-spanHalf, spanHalf]) {
      const anchorPier = new THREE.Mesh(new THREE.BoxGeometry(34, 72, 38), concreteMat);
      anchorPier.position.set(ax, 24, 0);
      const anchorCap = new THREE.Mesh(new THREE.BoxGeometry(36, 6, 40), towerWarm);
      anchorCap.position.set(ax, 61, 0);
      bridgeGrp.add(anchorPier, anchorCap);
    }

    // Exact catenary elevation helper for main suspension cables & 48 vertical hanger cables
    const cableYAt = (x: number): number => {
      const ax = Math.abs(x);
      if (ax <= towerX) {
        const u = x / towerX; // -1..+1
        return 64.5 + (towerTopY - 64.5) * (u * u);
      }
      const u = clamp((ax - towerX) / (spanHalf - towerX), 0, 1);
      // Graceful back-span catenary descending from tower saddle to shore anchorage
      return lerp(towerTopY, deckY + 4.5, Math.pow(u, 0.88));
    };

    // Twin sweeping catenary main cables (fore & aft) built from smooth multi-segment TubeGeometry
    const cablePts: THREE.Vector3[] = [];
    for (const sz of [-1, 1]) {
      cablePts.length = 0;
      const segs = 40;
      for (let i = 0; i <= segs; i++) {
        const x = lerp(-spanHalf, spanHalf, i / segs);
        cablePts.push(new THREE.Vector3(x, cableYAt(x), sz * cableHalfZ));
      }
      const curve = new THREE.CatmullRomCurve3(cablePts);
      const mainCable = new THREE.Mesh(new THREE.TubeGeometry(curve, 52, 1.55, 7, false), cableMat);
      bridgeGrp.add(mainCable);
    }

    // 48 vertical suspender hanger cables (24 per side) connecting main catenary cables to deck
    const hangersPerSide = 24;
    for (let hi = 0; hi < hangersPerSide; hi++) {
      const x = lerp(-spanHalf + 20, spanHalf - 20, hi / (hangersPerSide - 1));
      if (Math.abs(Math.abs(x) - towerX) < 10) continue;
      const topY = cableYAt(x);
      const botY = deckY + 2.0;
      const hLen = Math.max(2.0, topY - botY);
      for (const sz of [-1, 1]) {
        const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, hLen, 5), cableMat);
        hanger.position.set(x, botY + hLen * 0.5, sz * cableHalfZ);
        bridgeGrp.add(hanger);
      }
    }

    // Warm bridge deck lamps along both parapets
    const lampCount = mob ? 14 : 22;
    for (let li = 0; li < lampCount; li++) {
      const x = lerp(-spanHalf + 26, spanHalf - 26, li / (lampCount - 1));
      for (const sz of [-1, 1]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 8.2, 5), darkSteel);
        pole.position.set(x, deckY + 7.2, sz * 12.6);
        const head = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.65, 2.2), lampWarmMat);
        head.position.set(x, deckY + 11.1, sz * 11.8);
        bridgeGrp.add(pole, head);
      }
    }

    // Gliding sky-traffic streaks along both bridge lanes (animated in update())
    this.bridgeTraffic.length = 0;
    const trafficCount = mob ? 10 : 18;
    const streakGeo = new THREE.BoxGeometry(11.5, 0.75, 1.35);
    for (let ti = 0; ti < trafficCount; ti++) {
      const dir = ti % 2 === 0 ? 1 : -1;
      const laneZ = dir > 0 ? 5.2 + (ti % 3) * 1.9 : -(5.2 + (ti % 3) * 1.9);
      const yOff = deckY + 4.4 + (ti % 3) * 1.6;
      const startX = lerp(-spanHalf + 20, spanHalf - 20, (ti + 0.5) / trafficCount);
      const streak = new THREE.Mesh(streakGeo, dir > 0 ? trafficWarmMat : trafficCyanMat);
      streak.position.set(startX, yOff, laneZ);
      bridgeGrp.add(streak);
      this.bridgeTraffic.push({
        mesh: streak,
        dir,
        speed: 44 + (ti % 4) * 13,
        x: startX,
      });
    }

    this.group.add(bridgeGrp);

    // 5. Looming Atmospheric Imperial-I Star Destroyer Silhouette over Coronet Bay (isd.glb)
    const isdWrap = new THREE.Group();
    isdWrap.position.set(420, 640, -2420);
    isdWrap.rotation.set(0.05, -0.34, 0.03);
    this.isdGroup = isdWrap;
    this.group.add(isdWrap);
    const mountIsd = (mdl: THREE.Group) => {
      mdl.scale.setScalar(1.38);
      isdWrap.add(mdl);
      attachCapitalEngineGlows(mdl, 'isd', { color: 0x72d8ff, lite: mob, flareScale: 3.4 });
    };
    const cachedIsd = cloneFotgModel('isd');
    if (cachedIsd) mountIsd(cachedIsd);
    else {
      void loadFotgModel('isd', mob)
        .then((m) => { if (m) mountIsd(m); })
        .catch(() => {});
    }

    // 6. Imperial Harbor Shield / Jamming Blockade Barrier across outer bay at z = BLOCKADE_Z
    this.blockadeWallUniforms = { uTime: { value: 0 } };
    const wallMat = new THREE.ShaderMaterial({
      uniforms: this.blockadeWallUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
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
        void main() {
          float scan = sin(vUv.y * 65.0 - uTime * 5.2) * 0.5 + 0.5;
          float bars = smoothstep(0.75, 0.96, abs(sin(vUv.x * 48.0)));
          float edgeY = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.82, vUv.y);
          float edgeX = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
          float alpha = (0.14 + scan * 0.10 + bars * 0.22) * edgeX * edgeY;
          vec3 col = mix(vec3(1.0, 0.22, 0.14), vec3(1.0, 0.72, 0.30), bars * 0.7 + scan * 0.3);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.blockadeWall = new THREE.Mesh(new THREE.PlaneGeometry(520, 240), wallMat);
    this.blockadeWall.position.set(0, 120, BLOCKADE_Z);
    this.group.add(this.blockadeWall);

    // 7. Upper-Sky Cooperative Squadron Hyperspace Rendezvous Zone
    this.rendezvousGroup = new THREE.Group();
    this.rendezvousGroup.position.copy(this.rendezvousPos);
    const rvCyan = new THREE.MeshBasicMaterial({
      color: 0x62f4ff,
      transparent: true,
      opacity: 0.76,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const rvGold = new THREE.MeshBasicMaterial({
      color: 0xffd864,
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.rendezvousRingA = new THREE.Mesh(new THREE.TorusGeometry(64, 2.2, 8, 42), rvCyan);
    this.rendezvousRingB = new THREE.Mesh(new THREE.TorusGeometry(48, 1.6, 8, 36).rotateX(Math.PI / 2), rvGold);
    const rvBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(14, 26, 360, 14, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x52e4ff,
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

    // 8. General Crix Madine's Defector Lambda-Class Shuttle (lambda.glb)
    this.shuttleGroup = new THREE.Group();
    const builtLambda = buildFotgFighterMesh('lambda');
    if (builtLambda) {
      builtLambda.model.scale.setScalar(1.0);
      this.shuttleFoils = builtLambda.foilPivots ?? [];
      this.shuttlePlumes = builtLambda.plumes;
      this.shuttleGroup.add(builtLambda.model);
    } else {
      const rawLambda = cloneFotgModel('lambda');
      if (rawLambda) {
        rawLambda.scale.setScalar(1.28);
        this.shuttleGroup.add(rawLambda);
      }
    }
    this.group.add(this.shuttleGroup);

    // Hyperspace jump flash sprite
    const fc = document.createElement('canvas');
    fc.width = fc.height = 128;
    const fctx = fc.getContext('2d');
    if (fctx) {
      const fg = fctx.createRadialGradient(64, 64, 2, 64, 64, 62);
      fg.addColorStop(0, 'rgba(255,255,255,1)');
      fg.addColorStop(0.3, 'rgba(130,235,255,0.92)');
      fg.addColorStop(1, 'rgba(30,120,255,0)');
      fctx.fillStyle = fg;
      fctx.fillRect(0, 0, 128, 128);
    }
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
    this.jumpFlashSprite.scale.set(145, 145, 1);
    this.jumpFlashSprite.visible = false;
    this.group.add(this.jumpFlashSprite);

    // 9. Canonical Rogue Squadron Wingmen (Wedge Antilles X-Wing + Hobbie Klivian A-Wing)
    const wmSpecs: [string, ShipVariant, THREE.Vector3][] = [
      ['Rogue Two (Wedge)', 'starfighter', new THREE.Vector3(-28, -4, 24)],
      ['Rogue Four (Hobbie)', 'awing', new THREE.Vector3(28, -3, 24)],
    ];
    for (const [nm, variant, off] of wmSpecs) {
      const wg = new THREE.Group();
      const keepFoils = variant === 'starfighter';
      const built =
        buildFotgFighterMesh(variant, true, undefined, undefined, keepFoils) ??
        (keepFoils ? buildXWingMesh() : buildRogueLiteFighterMesh(variant));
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
        fireCD: 0.65 + rnd() * 0.7,
        foilPivots: built?.foilPivots ?? [],
        sfoilOpen: 0,
      });
    }

    // 10. Imperial Order of Battle (Strictly Canonical Galactic Civil War Units)
    // Wave 0 (City Skyline Patrol + Spaceport Perimeter AT-PT Walkers & Harbor Turbolasers)
    for (let i = 0; i < (mob ? 4 : 6); i++) {
      const pz = 1520 - i * 260;
      const px = (i % 2 === 0 ? -155 : 140) + (rnd() - 0.5) * 60;
      this.spawnEnemy('tie_fighter', `Coronet Patrol TIE ${i + 1}`, px, 138 + (i % 3) * 20, pz, 0, 32, 9.5);
    }
    const atptPads: [number, number][] = [
      [-155, SPACEPORT_Z - 42],
      [-238, SPACEPORT_Z - 58],
      [-248, BRIDGE_Z - 78],
      [238, BRIDGE_Z + 108],
    ];
    for (let i = 0; i < atptPads.length; i++) {
      const [ax, az] = atptPads[i];
      const ay = Math.max(OCEAN_Y + 2, corelliaHeightAt(ax, az));
      this.spawnEnemy('atpt', `Imperial AT-PT Guard ${i + 1}`, ax, ay, az, i < 2 ? 0 : 1, 56, 9.5);
    }
    const turretCoords: [number, number, number][] = [
      [-280, 26, 680],
      [-280, 26, 310],
      [-240, 62, BRIDGE_Z],
      [240, 62, BRIDGE_Z],
      [255, 22, BRIDGE_Z + 125],
      [-255, 22, BRIDGE_Z - 95],
    ];
    for (let i = 0; i < turretCoords.length; i++) {
      const [tx, ty, tz] = turretCoords[i];
      this.spawnEnemy('turbolaser', `Harbor Defense Turbolaser ${i + 1}`, tx, ty, tz, 1, 52, 10.5);
    }

    // Wave 1 (Escort Strike Wave: TIE Interceptors & Shuttle-Hunting TIE Bombers)
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy(
        'tie_interceptor',
        `Black Squadron Interceptor ${i + 1}`,
        -160 + i * 110,
        155 + (i % 2) * 22,
        BRIDGE_Z - 180 - i * 45,
        1,
        38,
        9.5,
      );
    }
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy(
        'tie_bomber',
        `Harbor Strike TIE Bomber ${i + 1}`,
        -135 + i * 95,
        130 + (i % 2) * 18,
        BRIDGE_Z - 320 - i * 50,
        1,
        58,
        10.5,
      );
    }

    // Wave 2 (Outer Harbor Shield / Jamming Blockade: 3 Jammer Pylons + Final Interceptor & Bomber Wing)
    const jammerCoords: [number, number][] = [
      [-215, BLOCKADE_Z],
      [0, BLOCKADE_Z - 14],
      [215, BLOCKADE_Z],
    ];
    for (let i = 0; i < jammerCoords.length; i++) {
      const [jx, jz] = jammerCoords[i];
      const jy = Math.max(OCEAN_Y + 4, corelliaHeightAt(jx, jz));
      this.spawnEnemy('jammer', `Harbor Blockade Jammer ${i + 1}`, jx, jy, jz, 2, 115, 16.0);
    }
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy(
        'tie_interceptor',
        `Blockade Interceptor ${i + 1}`,
        -190 + i * 125,
        185 + (i % 2) * 24,
        BLOCKADE_Z - 260 - i * 55,
        2,
        42,
        9.5,
      );
    }
    for (let i = 0; i < 3; i++) {
      this.spawnEnemy(
        'tie_bomber',
        `Blockade TIE Bomber ${i + 1}`,
        -120 + i * 120,
        162 + i * 12,
        BLOCKADE_Z - 380 - i * 45,
        2,
        60,
        10.5,
      );
    }
  }

  private spawnEnemy(
    kind: CorelliaEnemyKind,
    name: string,
    x: number,
    y: number,
    z: number,
    wave: number,
    hp: number,
    radius: number,
  ): CorelliaEnemy {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    let spinPart: THREE.Object3D | null = null;
    let atptRig: AtPtRigController | null = null;
    let beamMesh: THREE.Mesh | null = null;

    if (kind === 'turbolaser') {
      const steel = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0x4b535e, roughness: 0.40, metalness: 0.72 }),
        'imperialSteel',
      );
      const dark = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.48, metalness: 0.76 }),
        'imperialDarkSteel',
      );
      const base = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 8.8, 7.5, 10), dark);
      base.position.y = 3.7;
      const head = new THREE.Group();
      head.position.y = 8.4;
      const pod = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.4, 7.8), steel);
      const b1 = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.65, 9.2, 6).rotateX(Math.PI / 2), dark);
      b1.position.set(-1.6, 0.4, 6.2);
      const b2 = b1.clone();
      b2.position.x = 1.6;
      const glow = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.9, 1.0), new THREE.MeshBasicMaterial({ color: 0xff4632 }));
      glow.position.set(0, 1.2, 4.0);
      head.add(pod, b1, b2, glow);
      g.add(base, head);
      spinPart = head;
    } else if (kind === 'jammer') {
      const steel = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0x3b4452, roughness: 0.38, metalness: 0.76 }),
        'imperialSteel',
      );
      const dark = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0x1a1f28, roughness: 0.46, metalness: 0.74 }),
        'imperialDarkSteel',
      );
      const coreMat = new THREE.MeshBasicMaterial({ color: 0xff5a2c });
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(11, 15, 22, 10), dark);
      ped.position.y = 11;
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 8.5, 42, 8), steel);
      spire.position.y = 40;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(10.5, 1.6, 8, 18).rotateX(Math.PI / 2), coreMat);
      ring.position.y = 54;
      const crown = new THREE.Mesh(new THREE.OctahedronGeometry(6.2, 0), coreMat);
      crown.position.y = 65;
      g.add(ped, spire, ring, crown);
      spinPart = crown;

      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(1.4, 3.2, 160, 8, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xff5428,
          transparent: true,
          opacity: 0.34,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      beam.position.y = 145;
      g.add(beam);
      beamMesh = beam;
    } else if (kind === 'atpt') {
      const fb = new THREE.Group();
      const steel = applyPbrSurface(
        new THREE.MeshStandardMaterial({ color: 0x5c646e, roughness: 0.46, metalness: 0.65 }),
        'imperialSteel',
      );
      const pod = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.2, 4.4), steel);
      pod.position.y = 4.6;
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.9, 4.4, 1.0), steel);
      legL.position.set(-1.3, 2.2, 0);
      const legR = legL.clone();
      legR.position.x = 1.3;
      fb.add(pod, legL, legR);
      g.add(fb);
      const mountAtpt = (lateAttach: boolean) => {
        const rig = createAtPtRig();
        if (!rig) return false;
        rig.root.scale.setScalar(1.85);
        g.add(rig.root);
        atptRig = rig;
        if (lateAttach) e.atptRig = rig;
        fb.visible = false;
        return true;
      };
      if (!mountAtpt(false)) {
        void loadFotgModel('atpt', this.game.isMobileGraphics)
          .then(() => { mountAtpt(true); })
          .catch(() => {});
      }
    } else {
      const variant: ShipVariant =
        kind === 'tie_interceptor'
          ? 'tie_interceptor'
          : kind === 'tie_bomber'
            ? 'tie_bomber'
            : 'tie_fighter';
      const built =
        (this.game.isMobileGraphics ? buildRogueLiteFighterMesh(variant) : buildFotgFighterMesh(variant, true)) ??
        buildRogueLiteFighterMesh(variant);
      built.model.scale.setScalar(1.0);
      g.add(built.model);
    }

    this.group.add(g);
    const id = `cor-${this.enemies.length}`;
    const pos = new THREE.Vector3(x, y, z);
    const e: CorelliaEnemy = {
      id,
      kind,
      name,
      wave,
      group: g,
      pos,
      spawnPos: pos.clone(),
      vel: new THREE.Vector3(),
      hp,
      maxHp: hp,
      radius,
      alive: true,
      active: wave === 0,
      fireCD: 0.9 + this.rnd() * 1.4,
      phase: this.rnd() * Math.PI * 2,
      spinPart,
      atptRig,
      beamMesh,
      target: null as unknown as SpaceTarget,
    };
    e.target = {
      name,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      radius,
      alive: true,
      isCapitalPart: kind === 'jammer' || kind === 'turbolaser',
      damage: (n: number) => this.damageEnemy(e, n, e.target.pos, true),
    };
    g.visible = e.active;
    this.enemies.push(e);
    return e;
  }

  private resetEntities(): void {
    this.shuttleHp = this.shuttleMaxHp;
    this.shuttleState = 'launching';
    this.shuttlePos.set(-195, 22, SPACEPORT_Z);
    this.shuttleVel.set(0, 0, 0);
    this.shuttleQuat.setFromAxisAngle(_up, Math.PI);
    this.shuttleGroup.position.copy(this.shuttlePos);
    this.shuttleGroup.quaternion.copy(this.shuttleQuat);
    this.shuttleGroup.visible = true;
    this.syncShuttleWings(0.25, true);

    if (this.blockadeWall) this.blockadeWall.visible = true;
    if (this.jumpFlashSprite) this.jumpFlashSprite.visible = false;
    this.rendezvousGroup.visible = false;

    for (const e of this.enemies) {
      e.alive = true;
      e.active = e.wave === 0 || e.kind === 'jammer' || e.kind === 'turbolaser';
      e.hp = e.maxHp;
      e.fallT = undefined;
      e.pos.copy(e.spawnPos);
      e.vel.set(0, 0, 0);
      e.group.position.copy(e.pos);
      e.group.rotation.set(0, 0, 0);
      e.atptRig?.reset();
      e.group.visible = e.active;
      if (e.beamMesh) e.beamMesh.visible = true;
      e.target.alive = e.alive && e.active;
      e.target.pos.copy(e.pos);
      e.target.vel.set(0, 0, 0);
    }
  }

  private syncShuttleWings(openFrac: number, lit: boolean): void {
    for (const fp of this.shuttleFoils) {
      const ax = fp.axis ?? 'z';
      fp.group.rotation[ax] = lerp(fp.closedAngle, fp.openAngle, clamp(openFrac, 0, 1));
    }
    for (const pl of this.shuttlePlumes) pl.visible = lit;
  }

  private activateWave(wave: number): void {
    if (this.wavesTriggered.has(wave)) return;
    this.wavesTriggered.add(wave);
    for (const e of this.enemies) {
      if (e.wave === wave && e.alive) {
        e.active = true;
        e.group.visible = true;
        e.target.alive = true;
      }
    }
  }

  private getShuttleHullPct(): number {
    return clamp(Math.round((this.shuttleHp / this.shuttleMaxHp) * 100), 0, 100);
  }

  private clearBolts(): void {
    for (const b of this.bolts) this.group.remove(b.mesh);
    this.bolts.length = 0;
  }

  private spawnMissionBolt(from: THREE.Vector3, targetPos: THREE.Vector3, speed: number, damage: number, fromAlly: boolean): void {
    const dir = _v1.copy(targetPos).sub(from);
    if (dir.lengthSq() < 1) return;
    dir.normalize();
    const mat = fromAlly ? this.allyRedMat : (damage >= 18 ? this.enemyAmberMat : this.enemyGreenMat);
    const mesh = new THREE.Mesh(this.enemyBoltGeo, mat);
    mesh.position.copy(from);
    mesh.lookAt(targetPos);
    this.group.add(mesh);
    this.bolts.push({
      mesh,
      pos: from.clone(),
      vel: dir.clone().multiplyScalar(speed),
      life: 2.8,
      damage,
      fromAlly,
    });
  }

  update(dt: number): void {
    if (!this.active) return;
    this.elapsed += dt;

    if (this.skyUniforms) this.skyUniforms.uTime.value = this.elapsed;
    if (this.oceanUniforms) {
      this.oceanUniforms.uTime.value = this.elapsed;
      this.oceanUniforms.uCameraPos.value.copy(this.game.camera.position);
    }
    if (this.blockadeWallUniforms) {
      this.blockadeWallUniforms.uTime.value = this.elapsed;
    }
    if (this.beaconGlowMat) {
      const p = 0.55 + 0.45 * Math.sin(this.elapsed * 3.6);
      this.beaconGlowMat.color.setRGB(1.0 * p, 0.24 * p, 0.18 * p);
    }
    if (this.isdGroup) {
      this.isdGroup.position.y = 640 + Math.sin(this.elapsed * 0.22) * 8;
    }
    for (let ti = 0; ti < this.bridgeTraffic.length; ti++) {
      const tr = this.bridgeTraffic[ti];
      tr.x += tr.dir * tr.speed * dt;
      if (tr.x > 330) tr.x = -330;
      else if (tr.x < -330) tr.x = 330;
      tr.mesh.position.x = tr.x;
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
        this.deaths++;
        if (this.game.onCorelliaRespawnReady) {
          this.awaitingShipSelect = true;
          this.game.onCorelliaRespawnReady();
        } else {
          this.deployRespawnShip(this.playerVariant);
        }
      }
      return;
    }

    // Ceiling & coastal terrain/ocean safety
    if (ship.pos.y > 760) ship.pos.y = 760;
    const minGround = Math.max(OCEAN_Y, corelliaHeightAt(ship.pos.x, ship.pos.z)) + 4.5;
    if (ship.pos.y < minGround && ship.state === 'flying') {
      ship.pos.y = minGround;
    }
    if (ship.state === 'destroyed' && !this.failed && !this.completed) {
      this.respawnTimer = 1.2;
      return;
    }

    if (this.shuttleHitToastCD > 0) this.shuttleHitToastCD = Math.max(0, this.shuttleHitToastCD - dt);

    if (this.rendezvousGroup.visible) {
      if (this.rendezvousRingA) this.rendezvousRingA.rotation.z += dt * 0.85;
      if (this.rendezvousRingB) this.rendezvousRingB.rotation.y -= dt * 1.1;
    }

    if (this.jumpFlashT > 0 && this.jumpFlashSprite && this.jumpFlashMat) {
      this.jumpFlashT = Math.max(0, this.jumpFlashT - dt);
      this.jumpFlashMat.opacity = this.jumpFlashT / 0.85;
      const sc = 115 + (1 - this.jumpFlashT / 0.85) * 190;
      this.jumpFlashSprite.scale.set(sc, sc, 1);
      if (this.jumpFlashT <= 0) this.jumpFlashSprite.visible = false;
    }

    // ------------------------------------------------------------------------
    // Stage progression & General Crix Madine's Lambda Shuttle flight
    // ------------------------------------------------------------------------
    if (!this.failed && !this.completed) {
      this.updateShuttleAndStages(dt, ship);
    }

    // Stage 3: Cooperative Skyward Squadron Extraction Rendezvous
    if (this.stage === 3 && this.extractionActive && !this.failed && !this.completed) {
      if (ship.pos.distanceTo(this.rendezvousPos) < 140) {
        this.phase = 'extracting';
        this.extractJumpT = 0.001;
        this.extractJumped = false;
        this.clearBolts();
        this.rendezvousGroup.visible = false;
        this.radio(
          'extract_jump',
          'WEDGE: Formation locked above Coronet Bay - folding S-foils and jumping to hyperspace together!',
          '#78f4ff',
        );
        return;
      }
    }

    this.updateWingmen(dt, ship.pos, ship.forward);
    this.updateEnemies(dt, ship.pos);
    this.updateBolts(dt, ship.pos);
  }

  private updateShuttleAndStages(dt: number, ship: Ship): void {
    // Passive deflector shield regeneration (+16 HP/s) for General Madine's Lambda shuttle
    if (this.shuttleState !== 'jumped' && this.shuttleState !== 'destroyed' && this.shuttleHp > 0 && this.shuttleHp < this.shuttleMaxHp) {
      this.shuttleHp = Math.min(this.shuttleMaxHp, this.shuttleHp + 16 * dt);
    }
    const jammersAlive = this.enemies.filter((e) => e.alive && e.kind === 'jammer').length;
    if (this.blockadeWall) {
      this.blockadeWall.visible = jammersAlive > 0;
    }

    if (this.stage === 0) {
      // Hover-ascend off Coronet Spaceport pad while awaiting Rogue Squadron close escort
      this.shuttlePos.y = lerp(this.shuttlePos.y, 64, 1 - Math.exp(-0.9 * dt));
      this.syncShuttleWings(clamp((this.shuttlePos.y - 22) / 36, 0.2, 1), true);
      this.shuttleGroup.position.copy(this.shuttlePos);
      this.shuttleGroup.quaternion.copy(this.shuttleQuat);

      if (ship.pos.distanceTo(this.shuttlePos) < 520 || this.elapsed > 20) {
        this.stage = 1;
        this.shuttleState = 'escort';
        this.activateWave(1);
        this.radio(
          'madine_escort',
          'MADINE: Rogue Leader, glad to see you! Lifting off from Coronet Spaceport - clear those harbor turbolasers and TIE waves ahead!',
          '#64f2ff',
        );
      }
      return;
    }

    if (this.stage === 1 || this.stage === 2) {
      this.syncShuttleWings(1, true);

      // Compute Madine's coastal bay flight path from Spaceport -> under/over Bridge -> Outer Blockade -> Escape Vector
      const holdingAtBlockade = jammersAlive > 0 && this.shuttlePos.z <= BLOCKADE_Z + 290;
      if (holdingAtBlockade) {
        this.shuttleState = 'holding';
        if (this.stage === 1) {
          this.stage = 2;
          this.activateWave(2);
          this.radio(
            'blockade_alert',
            'MADINE: Imperial harbor jamming field is locking our hyperdrive! Destroy all 3 Harbor Blockade Jammers so we can punch out!',
            '#ff9648',
          );
        }
        // Circle defensively south of the jamming barrier while Rogue Squadron knocks out the 3 pylons
        const orbAng = this.elapsed * 0.42;
        const goalX = Math.sin(orbAng) * 150;
        const goalZ = BLOCKADE_Z + 330 + Math.cos(orbAng) * 85;
        const goalY = 112 + Math.sin(this.elapsed * 0.7) * 10;
        _v1.set(goalX, goalY, goalZ).sub(this.shuttlePos);
        if (_v1.lengthSq() > 4) {
          _v1.normalize().multiplyScalar(42);
          this.shuttleVel.lerp(_v1, Math.min(1, dt * 2.2));
        }
      } else {
        this.shuttleState = 'escort';
        if (this.stage === 1 && this.shuttlePos.z < BRIDGE_Z - 260) {
          this.stage = 2;
          this.activateWave(2);
          this.radio(
            'blockade_ahead',
            'WEDGE: Harbor jamming blockade dead ahead! Take out the 3 Jammer Pylons before Madine reaches the outer bay!',
            '#ffaa48',
          );
        }
        const targetZ = this.shuttlePos.z - 160;
        const targetX = lerp(0, Math.sin(targetZ * 0.0012) * 80, 0.55);
        const climbFrac = clamp((SPACEPORT_Z - this.shuttlePos.z) / (SPACEPORT_Z - ESCAPE_Z), 0, 1);
        const targetY = jammersAlive === 0 ? lerp(95, 290, climbFrac) : lerp(78, 125, climbFrac);
        _v1.set(targetX, targetY, targetZ).sub(this.shuttlePos).normalize();
        const speed = jammersAlive === 0 ? 64 : 46;
        this.shuttleVel.lerp(_v1.multiplyScalar(speed), Math.min(1, dt * 2.0));
      }

      this.shuttlePos.addScaledVector(this.shuttleVel, dt);
      const minClear = Math.max(OCEAN_Y + 26, corelliaHeightAt(this.shuttlePos.x, this.shuttlePos.z) + 26);
      if (this.shuttlePos.y < minClear) this.shuttlePos.y = minClear;

      if (this.shuttleVel.lengthSq() > 4) {
        _m4.lookAt(_v2.copy(this.shuttlePos).add(this.shuttleVel), this.shuttlePos, _up);
        _q1.setFromRotationMatrix(_m4);
        this.shuttleQuat.slerp(_q1, 1 - Math.exp(-3.0 * dt));
      }

      this.shuttleGroup.position.copy(this.shuttlePos);
      this.shuttleGroup.quaternion.copy(this.shuttleQuat);

      if (jammersAlive === 0 && !this.radioFlags.has('blockade_down')) {
        this.radio(
          'blockade_down',
          'MADINE: Jamming grid collapsed! Accelerating to orbital escape vector - cover our tail!',
          '#5ef59a',
        );
      }

      if (jammersAlive === 0 && this.shuttlePos.z <= ESCAPE_Z + 80) {
        this.beginSkywardExtraction();
      }
    }
  }

  private beginSkywardExtraction(): void {
    this.shuttleState = 'jumped';
    this.shuttleGroup.visible = false;
    if (this.jumpFlashSprite && this.jumpFlashMat) {
      this.jumpFlashSprite.position.copy(this.shuttlePos);
      this.jumpFlashSprite.visible = true;
      this.jumpFlashMat.opacity = 1;
      this.jumpFlashT = 0.85;
    }
    this.game.fx.flash(this.shuttlePos, 0x9ef6ff, 28, 0.52);
    this.game.fx.burst(this.shuttlePos, 0x72f0ff, 52, 40, { life: 0.78, gravity: 0 });
    this.game.audio.hyperspaceJump();

    this.stage = 3;
    this.extractionActive = true;
    this.rendezvousGroup.visible = true;
    this.radio(
      'madine_jumped',
      'WEDGE: General Madine is safely in hyperspace! Form up in the upper-sky Rendezvous Zone - we jump out together!',
      '#62f4ff',
    );
  }

  private finishMissionVictory(): void {
    this.extractionActive = false;
    this.rendezvousGroup.visible = false;
    this.phase = 'combat';
    this.completed = true;
    const hullPct = this.getShuttleHullPct();
    this.medal =
      hullPct >= 72 && this.kills >= 16 && this.deaths === 0
        ? 'GOLD'
        : hullPct >= 44 && this.kills >= 10
          ? 'SILVER'
          : 'BRONZE';
    this.radio(
      'win',
      `ROGUE SQUADRON: Defection at Corellia complete - General Madine extracted! (${this.medal} MEDAL)`,
      '#ffd84f',
    );
    this.game.onMissionComplete?.();
  }

  private damageShuttle(amount: number): void {
    if (this.completed || this.failed || this.shuttleState === 'jumped') return;
    this.shuttleHp = Math.max(0, this.shuttleHp - amount);
    this.game.fx.burst(this.shuttlePos, 0xff8636, 9, 14, { life: 0.4, gravity: 0 });
    if (this.shuttleHp <= 0) {
      this.shuttleState = 'destroyed';
      this.shuttleGroup.visible = false;
      this.failed = true;
      this.game.fx.explosion(this.shuttlePos, 3.2);
      this.game.debris?.burst(this.shuttlePos, 12, 1.8, 52);
      this.game.audio.spaceExplosion(2.2, this.shuttlePos);
      this.game.hud.toast('GENERAL MADINE SHUTTLE DESTROYED - MISSION FAILED', '#ff5248');
      this.game.onMissionComplete?.();
      return;
    }
    if (this.shuttleHitToastCD <= 0 && this.getShuttleHullPct() <= 55) {
      this.shuttleHitToastCD = 6.5;
      this.game.hud.toast(
        `MADINE: Taking heavy Imperial fire over Coronet Bay! Shuttle shields at ${this.getShuttleHullPct()}%!`,
        '#ff7446',
      );
    }
  }

  private updateIntroCutscene(dt: number, ship: Ship): void {
    this.introT += dt;
    const t = this.introT;
    const dur = 4.6;
    const cam = this.game.camera;
    const inp = this.game.input;

    const uAll = smoothstep(0, dur, t);
    const zNow = lerp(START_Z, START_Z - 265, uAll);
    const xNow = lerp(25, -18, uAll);
    const yNow = lerp(112, 92, uAll);

    ship.pos.set(xNow, yNow, zNow);
    ship.q.setFromAxisAngle(_up, Math.PI);
    ship.sfoilTarget = t > 1.15 ? 1 : 0;
    ship.sfoilOpen = clamp(ship.sfoilOpen + (ship.sfoilTarget - ship.sfoilOpen) * Math.min(1, dt * 3.8), 0, 1);
    ship.applyFoils();
    ship.speed = 104;
    ship.throttle = 0.78;
    ship.sync();
    this.game.player.pos.copy(ship.pos);

    for (const wm of this.wingmen) {
      wm.pos.set(xNow + wm.offset.x, yNow + wm.offset.y, zNow + wm.offset.z);
      wm.group.position.copy(wm.pos);
      wm.group.rotation.set(0, Math.PI, 0);
      this.syncWingmanFoils(wm, ship.sfoilTarget, dt);
    }

    // One seamless continuous 4.6s orbital fly-in arc sweeping from front-port hero profile into exact behind-ship chase camera
    const uCam = smoothstep(0, dur, t);
    const arcAng = lerp(-2.35, 0.0, uCam);
    const arcDist = lerp(30, 18, uCam);
    const camOffX = Math.sin(arcAng) * arcDist;
    const camOffZ = Math.cos(arcAng) * arcDist;
    const camOffY = lerp(5.2, 5.5, uCam) + Math.sin(uCam * Math.PI) * 3.8;
    const wantFov = lerp(56, 72, uCam);
    if (Math.abs(cam.fov - wantFov) > 0.01) {
      cam.fov = wantFov;
      cam.updateProjectionMatrix();
    }
    cam.position.set(xNow + camOffX, yNow + camOffY, zNow + camOffZ);
    cam.lookAt(xNow, lerp(yNow + 0.5, yNow - 1.5, uCam), zNow - lerp(12, 68, uCam));

    const skip =
      t > 0.4 &&
      (inp.pressed('Space') ||
        inp.pressed('Enter') ||
        inp.pressed('Escape') ||
        inp.padPressed(PAD.A) ||
        inp.padPressed(PAD.START));

    if (t >= dur || skip) {
      this.phase = 'combat';
      ship.sfoilTarget = 1;
      ship.sfoilOpen = 1;
      ship.applyFoils();
      ship.placeFlying(xNow, yNow, zNow, Math.PI, 102);
      this.game.cam.resetUp();
      cam.fov = 72;
      cam.updateProjectionMatrix();
      cam.position.set(ship.pos.x, ship.pos.y + 5.5, ship.pos.z + 18);
      cam.lookAt(ship.pos.x, ship.pos.y - 1.5, ship.pos.z - 60);
      this.game.hud.toast('Defection at Corellia - Rendezvous with General Madine at Coronet Spaceport', '#ffd864');
    }
  }

  private updateExtractionCutscene(dt: number, ship: Ship): void {
    this.extractJumpT += dt;
    const t = this.extractJumpT;
    const cam = this.game.camera;
    const climbU = clamp(t / 2.2, 0, 1);

    const sx = this.rendezvousPos.x;
    const sy = lerp(this.rendezvousPos.y, this.rendezvousPos.y + 135, climbU);
    const sz = lerp(this.rendezvousPos.z, this.rendezvousPos.z - 330, climbU);

    ship.pos.set(sx, sy, sz);
    ship.q.setFromEuler(new THREE.Euler(-0.22, Math.PI, 0, 'YXZ'));
    ship.sfoilTarget = t > 0.85 ? 0 : 1;
    ship.sfoilOpen = clamp(ship.sfoilOpen + (ship.sfoilTarget - ship.sfoilOpen) * Math.min(1, dt * 4.2), 0, 1);
    ship.applyFoils();
    ship.boosting = t > 1.35;
    ship.speed = t > 1.95 ? 430 : 132;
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

    const anchorY = this.extractJumped ? lerp(this.rendezvousPos.y, this.rendezvousPos.y + 135, 2.05 / 2.2) : sy;
    const anchorZ = this.extractJumped ? lerp(this.rendezvousPos.z, this.rendezvousPos.z - 330, 2.05 / 2.2) : sz;
    cam.fov = 58;
    cam.updateProjectionMatrix();
    cam.position.set(sx - 11, anchorY - 2.5, anchorZ + 26);
    cam.lookAt(sx, anchorY + 6, anchorZ - 95);

    if (t >= 2.75) {
      ship.group.visible = true;
      this.finishMissionVictory();
    }
  }

  private updateWingmen(dt: number, playerPos: THREE.Vector3, playerFwd: THREE.Vector3): void {
    const right = _v1.crossVectors(playerFwd, _up).normalize();
    for (let i = 0; i < this.wingmen.length; i++) {
      const wm = this.wingmen[i];
      if (wm.sfoilOpen < 1) this.syncWingmanFoils(wm, 1, dt);
      if (this.extractionActive) {
        const holdGoal = _v2.set(
          this.rendezvousPos.x + wm.offset.x * 1.15,
          this.rendezvousPos.y + wm.offset.y + Math.sin(this.elapsed * 1.6 + i * 2) * 6,
          this.rendezvousPos.z + 24,
        );
        wm.pos.lerp(holdGoal, 1 - Math.exp(-2.4 * dt));
        wm.group.position.copy(wm.pos);
        wm.group.lookAt(wm.pos.x, wm.pos.y + 8, wm.pos.z - 90);
        continue;
      }

      const goal = _v2
        .copy(playerPos)
        .addScaledVector(right, wm.offset.x)
        .addScaledVector(_up, wm.offset.y)
        .addScaledVector(playerFwd, -wm.offset.z);
      const gFloor = Math.max(OCEAN_Y + 18, corelliaHeightAt(goal.x, goal.z) + 16);
      if (goal.y < gFloor) goal.y = gFloor;

      wm.pos.lerp(goal, 1 - Math.exp(-3.4 * dt));
      wm.group.position.copy(wm.pos);
      wm.group.lookAt(_v3.copy(wm.pos).addScaledVector(playerFwd, 36));

      wm.fireCD -= dt;
      if (wm.fireCD <= 0) {
        wm.fireCD = 0.65 + this.rnd() * 0.55;
        // Allied Rogue Squadron wingmen actively prioritize TIE Bombers threatening General Madine!
        let bomberTgt: SpaceTarget | null = null;
        let bestBomberSq = 1150 * 1150;
        for (const e of this.enemies) {
          if (!e.alive || !e.active || e.kind !== 'tie_bomber') continue;
          const dSq = e.target.pos.distanceToSquared(wm.pos);
          if (dSq < bestBomberSq) {
            bestBomberSq = dSq;
            bomberTgt = e.target;
          }
        }
        const tgt = bomberTgt ?? this.bestTarget(wm.pos, playerFwd, 880, 0.35);
        if (tgt) this.spawnMissionBolt(wm.pos, tgt.pos, 420, bomberTgt ? 11 : 7, true);
      }
    }
  }

  private updateEnemies(dt: number, playerPos: THREE.Vector3): void {
    for (const e of this.enemies) {
      if (!e.alive) {
        if (e.fallT !== undefined && e.fallT < 1.35) {
          e.fallT += dt;
          if (e.atptRig) {
            const p = clamp(e.fallT / 1.1, 0, 1);
            e.group.position.copy(e.pos);
            e.atptRig.update({ walkPhase: e.phase * 4.0, strideAmp: 0, chinYaw: 0, chinPitch: 0, collapse: p, collapseDir: 1 });
          } else {
            e.group.rotation.z = Math.min(1.4, e.fallT * 1.25);
            e.group.position.y -= dt * 2.0;
            if (e.fallT >= 1.2) e.group.visible = false;
          }
        }
        continue;
      }
      if (!e.active) continue;
      e.phase += dt;

      if (e.kind === 'jammer') {
        if (e.spinPart) e.spinPart.rotation.y += dt * 1.8;
        e.target.pos.set(e.pos.x, e.pos.y + 42, e.pos.z);
        continue;
      }

      if (e.kind === 'turbolaser' || e.kind === 'atpt') {
        const aimingShuttle = this.shuttleState !== 'jumped' && e.pos.distanceTo(this.shuttlePos) < 560;
        const focus = aimingShuttle ? this.shuttlePos : playerPos;
        const dx = focus.x - e.pos.x;
        const dz = focus.z - e.pos.z;
        const aimYaw = Math.atan2(dx, dz);
        if (e.atptRig) {
          e.group.rotation.set(0, aimYaw, 0);
          e.group.position.copy(e.pos);
          const horiz = Math.max(8, Math.hypot(dx, dz));
          const pitch = clamp(-Math.atan2(focus.y - (e.pos.y + 5.5), horiz), -0.45, 0.35);
          e.atptRig.update({
            walkPhase: e.phase * 3.2,
            strideAmp: 0.35,
            chinYaw: Math.sin(e.phase * 0.9) * 0.16,
            chinPitch: pitch,
          });
        } else if (e.spinPart) {
          e.spinPart.rotation.y = aimYaw;
        } else {
          e.group.lookAt(focus.x, e.pos.y, focus.z);
        }
        e.target.pos.set(e.pos.x, e.pos.y + 6, e.pos.z);
        e.fireCD -= dt;
        if (e.fireCD <= 0 && e.pos.distanceTo(focus) < 620) {
          e.fireCD = e.kind === 'turbolaser' ? 1.55 + this.rnd() * 0.7 : 1.85 + this.rnd() * 0.8;
          _v2.set(e.pos.x, e.pos.y + 9, e.pos.z);
          if (aimingShuttle) {
            _v3.set(
              focus.x + (this.rnd() * 2 - 1) * 10,
              focus.y + (this.rnd() * 2 - 1) * 10,
              focus.z + (this.rnd() * 2 - 1) * 10,
            );
            this.spawnMissionBolt(_v2, _v3, 260, e.kind === 'turbolaser' ? 14 : 10, false);
          } else {
            this.spawnMissionBolt(_v2, focus, 260, e.kind === 'turbolaser' ? 14 : 10, false);
          }
        }
        continue;
      }

      // Airborne Imperial TIE Fighter / TIE Interceptor / TIE Bomber AI
      const huntShuttle =
        this.shuttleState !== 'jumped' &&
        (e.kind === 'tie_bomber' || (e.kind === 'tie_interceptor' && Math.sin(e.phase * 0.45) > 0));
      const prey = huntShuttle ? this.shuttlePos : playerPos;
      const spd = e.kind === 'tie_interceptor' ? 98 : e.kind === 'tie_bomber' ? 68 : 82;
      const orbitR = e.kind === 'tie_bomber' ? 165 : 220;
      const goalX = prey.x + Math.cos(e.phase * 0.72) * orbitR;
      const goalZ = prey.z + Math.sin(e.phase * 0.72) * orbitR;
      const goalY = Math.max(OCEAN_Y + 46, prey.y + 24 + Math.sin(e.phase * 1.1) * 32);

      _v1.set(goalX, goalY, goalZ).sub(e.pos);
      if (_v1.lengthSq() > 1) _v1.normalize().multiplyScalar(spd);
      e.vel.lerp(_v1, Math.min(1, dt * 2.4));
      e.pos.addScaledVector(e.vel, dt);
      const minY = Math.max(OCEAN_Y + 24, corelliaHeightAt(e.pos.x, e.pos.z) + 24);
      if (e.pos.y < minY) e.pos.y = minY;

      e.group.position.copy(e.pos);
      if (e.vel.lengthSq() > 4) {
        e.group.lookAt(_v2.copy(e.pos).add(e.vel));
      }
      e.target.pos.copy(e.pos);
      e.target.vel.copy(e.vel);

      e.fireCD -= dt;
      if (e.fireCD <= 0 && e.pos.distanceTo(prey) < 560) {
        e.fireCD = e.kind === 'tie_bomber' ? 1.45 + this.rnd() * 0.6 : 1.15 + this.rnd() * 0.7;
        const dmg = e.kind === 'tie_bomber' ? 22 : e.kind === 'tie_interceptor' ? 12 : 9;
        if (huntShuttle) {
          _v3.set(
            prey.x + (this.rnd() * 2 - 1) * 10,
            prey.y + (this.rnd() * 2 - 1) * 10,
            prey.z + (this.rnd() * 2 - 1) * 10,
          );
          this.spawnMissionBolt(e.pos, _v3, 330, dmg, false);
        } else {
          this.spawnMissionBolt(e.pos, prey, 330, dmg, false);
        }
      }
    }
  }

  private updateBolts(dt: number, playerPos: THREE.Vector3): void {
    const ship = this.game.activeShip;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      _v1.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);
      let hit = b.life <= 0;

      if (!hit && b.fromAlly) {
        for (const e of this.enemies) {
          if (!e.alive || !e.active) continue;
          if (distPointSeg3(e.target.pos, _v1, b.pos).d < e.radius + 1.5) {
            this.damageEnemy(e, b.damage, b.pos, false);
            hit = true;
            break;
          }
        }
      } else if (!hit && !b.fromAlly) {
        if (this.shuttleState !== 'jumped' && this.shuttleState !== 'destroyed') {
          if (distPointSeg3(this.shuttlePos, _v1, b.pos).d < 10.5) {
            this.damageShuttle(b.damage * 0.55);
            hit = true;
          }
        }
        if (!hit && ship && ship.state === 'flying' && distPointSeg3(playerPos, _v1, b.pos).d < 5.5) {
          ship.damage(b.damage * 0.65);
          this.game.fx.burst(b.pos, 0x80d8ff, 10, 6, { life: 0.25, gravity: 0 });
          hit = true;
        }
      }

      if (hit) {
        this.group.remove(b.mesh);
        this.bolts.splice(i, 1);
      }
    }
  }

  private damageEnemy(e: CorelliaEnemy, dmg: number, hitPos: THREE.Vector3, byPlayer: boolean): void {
    if (!e.alive) return;
    e.hp -= dmg;
    this.game.fx.burst(hitPos, 0xffaa44, 8, 9, { life: 0.3, gravity: 0 });
    if (e.hp <= 0) {
      e.alive = false;
      e.target.alive = false;
      if (byPlayer) this.kills++;
      if (e.beamMesh) e.beamMesh.visible = false;
      if (e.kind === 'atpt') {
        e.fallT = 0.001;
      } else {
        e.group.visible = false;
      }
      const scale = e.kind === 'jammer' ? 2.6 : e.kind === 'turbolaser' ? 1.8 : 1.35;
      this.game.fx.explosion(e.target.pos, scale);
      this.game.debris?.burst(e.target.pos, e.kind === 'jammer' ? 10 : 6, 1.2, 34);
      this.game.audio.spaceExplosion(scale * 0.85, e.target.pos);
    }
  }

  checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (!this.active || b.team !== 'player') return false;
    const extra = b.kind === 'missile' ? 11.5 : 3.6;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (distPointSeg3(e.target.pos, from, to).d <= e.radius + extra) {
        if (b.kind === 'missile') {
          this.game.fx.explosion(e.target.pos, 1.6);
        }
        this.damageEnemy(e, b.damage, to, true);
        return true;
      }
    }
    return false;
  }

  bestTarget(origin: THREE.Vector3, fwd: THREE.Vector3, maxRange = 1850, minDot = 0.22): SpaceTarget | null {
    let best: SpaceTarget | null = null;
    let bestScore = -1e9;
    const maxSq = maxRange * maxRange;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      const dSq = e.target.pos.distanceToSquared(origin);
      if (dSq > maxSq || dSq < 4) continue;
      const d = Math.sqrt(dSq);
      _v1.copy(e.target.pos).sub(origin).divideScalar(d);
      const dot = _v1.dot(fwd);
      if (dot < minDot) continue;
      const prio = e.kind === 'jammer' ? 0.28 : e.kind === 'tie_bomber' ? 0.16 : 0;
      const score = dot * 2 + prio - d / maxRange;
      if (score > bestScore) {
        bestScore = score;
        best = e.target;
      }
    }
    return best;
  }

  leadPoint(
    origin: THREE.Vector3,
    fwd: THREE.Vector3,
    boltSpeed: number,
  ): { target: SpaceTarget; point: THREE.Vector3; angle: number } | null {
    const t = this.bestTarget(origin, fwd, 1650, 0.50);
    if (!t) return null;
    const dist = origin.distanceTo(t.pos);
    const pt = t.pos.clone();
    if (t.vel) pt.addScaledVector(t.vel, clamp(dist / Math.max(100, boltSpeed), 0, 1.5));
    const dirToLead = pt.clone().sub(origin).normalize();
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
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      cb(e.target.pos, e.vel, e.radius, false);
    }
  }

  getRadarContacts(): SpaceRadarContact[] {
    const out: SpaceRadarContact[] = [];
    if (this.shuttleState !== 'jumped' && this.shuttleState !== 'destroyed') {
      out.push({ pos: this.shuttlePos, team: 'ally', name: 'Madine Shuttle' });
    }
    for (const wm of this.wingmen) {
      if (wm.group.visible) out.push({ pos: wm.pos, team: 'ally', name: wm.name });
    }
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      out.push({
        pos: e.target.pos,
        team: e.kind === 'jammer' ? 'capital' : 'enemy',
        name: e.name,
      });
    }
    return out;
  }

  getObjective(): CorelliaObjective {
    const hullPct = this.getShuttleHullPct();
    if (this.completed) {
      return {
        stage: 3,
        totalStages: 4,
        title: `General Madine Extracted (${this.medal ?? 'BRONZE'} Medal)`,
        detail: `Squadron Hyperspace Jump Complete | Kills: ${this.kills}`,
        waypoint: null,
        completed: true,
        failed: false,
        medal: this.medal,
        shuttleHullPct: hullPct,
        showHealthBar: false,
        extractionActive: false,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
      };
    }
    if (this.failed) {
      return {
        stage: this.stage,
        totalStages: 4,
        title: 'Shuttle Destroyed - Mission Failed',
        detail: 'General Crix Madine was lost over Coronet Bay.',
        waypoint: null,
        completed: false,
        failed: true,
        medal: null,
        shuttleHullPct: 0,
        showHealthBar: false,
        extractionActive: false,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 0) {
      return {
        stage: 0,
        totalStages: 4,
        title: 'Rendezvous with General Madine',
        detail: `Fly to Coronet Spaceport | Protect Defector Lambda Shuttle | Kills: ${this.kills}`,
        waypoint: this.shuttlePos,
        completed: false,
        failed: false,
        medal: null,
        shuttleHullPct: hullPct,
        showHealthBar: true,
        extractionActive: false,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 1) {
      const harborHostiles = this.enemies.filter(
        (e) => e.alive && e.active && e.kind !== 'jammer',
      ).length;
      return {
        stage: 1,
        totalStages: 4,
        title: 'Escort Madine Across Coronet Bay',
        detail: `Imperial Hostiles: ${harborHostiles} | Clear Turbolasers, AT-PTs & TIE Waves | Kills: ${this.kills}`,
        waypoint: this.shuttlePos,
        completed: false,
        failed: false,
        medal: null,
        shuttleHullPct: hullPct,
        showHealthBar: true,
        extractionActive: false,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 2) {
      const jammers = this.enemies.filter((e) => e.alive && e.kind === 'jammer');
      return {
        stage: 2,
        totalStages: 4,
        title: jammers.length > 0 ? `Destroy Harbor Blockade Jammers (${3 - jammers.length}/3)` : 'Cover Madine to Hyperspace',
        detail: jammers.length > 0
          ? `Collapse outer harbor shield wall so Madine can jump | Kills: ${this.kills}`
          : `Blockade down - escort shuttle to jump point | Kills: ${this.kills}`,
        waypoint: jammers.length > 0 ? jammers[0].target.pos : this.shuttlePos,
        completed: false,
        failed: false,
        medal: null,
        shuttleHullPct: hullPct,
        showHealthBar: true,
        extractionActive: false,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
      };
    }
    return {
      stage: 3,
      totalStages: 4,
      title: 'Fly to Skyward Hyperspace Rendezvous',
      detail: `Join Wedge & Hobbie above Coronet Bay to jump together | Kills: ${this.kills}`,
      waypoint: this.rendezvousPos,
      completed: false,
      failed: false,
      medal: null,
      shuttleHullPct: hullPct,
      showHealthBar: false,
      extractionActive: true,
      kills: this.kills,
      deaths: this.deaths,
      elapsed: this.elapsed,
    };
  }
}
