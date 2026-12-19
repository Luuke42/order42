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
import { cloneEnvKit, preloadEnvKitsForMap } from '../world/envPhotogrammetry';
import { applyPbrSurface } from '../world/pbrMaterials';

export interface Kile2Objective {
  stage: number;
  totalStages: number;
  title: string;
  detail: string;
  waypoint: THREE.Vector3 | null;
  completed: boolean;
  failed: boolean;
  medal: 'GOLD' | 'SILVER' | 'BRONZE' | null;
  extractionActive: boolean;
  objectivesDestroyed: number;
  kills: number;
  deaths: number;
  elapsed: number;
}

type Kile2EnemyKind =
  | 'sensor_array'
  | 'fuel_silo'
  | 'sentinel_transport'
  | 'shield_relay'
  | 'gozanti_cruiser'
  | 'command_center'
  | 'turbolaser'
  | 'atpt'
  | 'tie_fighter'
  | 'tie_interceptor'
  | 'tie_bomber';

interface Kile2Enemy {
  id: string;
  kind: Kile2EnemyKind;
  name: string;
  wave: number;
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
  atptRig?: AtPtRigController | null;
  fallT?: number;
  target: SpaceTarget;
}

interface Kile2Wingman {
  name: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  offset: THREE.Vector3;
  fireCD: number;
  foilPivots: FoilPivot[];
  sfoilOpen: number;
}

interface Kile2Bolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  fromAlly: boolean;
}

// ~4,420m twisting ochre-red canyon from southern entrance (3400) to Spaceport mesa (-1020)
const START_Z = 3400;
const PLATEAU_Z = -1020;
const COMMAND_Z = -1340;

const KILE2_GLSL_NOISE = `
  float k2Hash2(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 37.89);
    return fract(p.x * p.y);
  }
  float k2Noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(k2Hash2(i), k2Hash2(i + vec2(1.0, 0.0)), f.x),
      mix(k2Hash2(i + vec2(0.0, 1.0)), k2Hash2(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float k2Fbm2(vec2 p) {
    mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * k2Noise2(p);
      p = m * p * 2.03;
      a *= 0.5;
    }
    return v;
  }
`;

function enhanceKile2SandstoneMaterial(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => 'kile2-bf2017-sandstone-triplanar-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhotoStone = getTerrainPhotoUniform('tatooine_sandstone');
    shader.uniforms.uPhotoSand = getTerrainPhotoUniform('tatooine_sand');
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vK2WorldPos;
        varying vec3 vK2WorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 kwp = modelMatrix * vec4(transformed, 1.0);
        vK2WorldPos = kwp.xyz;
        vK2WorldNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPhotoStone;
        uniform sampler2D uPhotoSand;
        varying vec3 vK2WorldPos;
        varying vec3 vK2WorldNorm;
        ${KILE2_GLSL_NOISE}
        vec3 k2TriPlanar(sampler2D tex, vec3 wp, vec3 wn, float sc) {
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
          vec3 wp = vK2WorldPos;
          vec3 wn = normalize(vK2WorldNorm);
          float h = wp.y;
          float slope = clamp(1.0 - wn.y, 0.0, 1.0);
          float nMacro = k2Fbm2(wp.xz * 0.0072);
          float nMid   = k2Fbm2(wp.xz * 0.036 + vec2(3.1, -2.2));
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);

          // Battlefront II (2017) tri-planar ochre-red Kile II sandstone strata + wind-rippled canyon floor sand
          vec3 sandRaw = mix(
            texture2D(uPhotoSand, wp.xz * 0.044).rgb,
            texture2D(uPhotoSand, (rot * wp.xz) * 0.013 + vec2(0.31, 0.47)).rgb,
            0.38
          );
          vec3 stoneRaw = mix(
            k2TriPlanar(uPhotoStone, wp, wn, 0.030),
            k2TriPlanar(uPhotoStone, wp * 0.27 + vec3(9.4, -4.1, 6.2), wn, 0.030),
            0.36
          );
          float sandLum = dot(sandRaw, vec3(0.3333));
          float stoneLum = dot(stoneRaw, vec3(0.3333));

          vec3 colSand     = vec3(0.54, 0.29, 0.145) * (0.64 + sandLum * 0.72);
          vec3 colOchre    = vec3(0.49, 0.225, 0.112);
          vec3 colRustRed  = vec3(0.34, 0.125, 0.072);
          vec3 colMesaCap  = vec3(0.58, 0.34, 0.19);
          vec3 colCrevice  = vec3(0.14, 0.055, 0.042);

          // Dramatic horizontal sedimentary canyon strata bands & shadowed mesa crevices
          float strataWarp = k2Fbm2(wp.xz * 0.010) * 16.0;
          float bandA = sin((wp.y + strataWarp) * 0.34);
          float bandB = sin((wp.y + strataWarp * 0.6) * 0.92);
          float crevice = smoothstep(0.74, 0.97, abs(bandB));

          vec3 cliff = mix(colRustRed, colOchre, smoothstep(-0.45, 0.55, bandA));
          cliff = mix(cliff, colMesaCap, smoothstep(0.35, 0.85, stoneLum) * 0.48);
          cliff = mix(cliff, colCrevice, crevice * 0.46);
          cliff *= (0.76 + stoneLum * 0.46);

          // Spaceport plateau ferrocrete deck around (0, PLATEAU_Z)
          float portD = length(wp.xz - vec2(0.0, ${PLATEAU_Z.toFixed(1)}));
          float portDeck = (1.0 - smoothstep(235.0, 315.0, portD)) * (1.0 - smoothstep(0.16, 0.36, slope));
          vec3 ferrocrete = vec3(0.24, 0.23, 0.22) * (0.75 + stoneLum * 0.40);

          vec3 c = mix(colSand, cliff, smoothstep(0.18, 0.46, slope));
          c = mix(c, colMesaCap * (0.75 + nMid * 0.42), smoothstep(95.0, 175.0, h) * (1.0 - slope) * 0.55);
          c = mix(c, ferrocrete, portDeck * 0.82);

          // Deep canyon crevice ambient occlusion
          float canyonAo = mix(0.76, 1.06, smoothstep(18.0, 145.0, h));
          diffuseColor.rgb = c * canyonAo * (0.90 + 0.18 * nMacro);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float grain = k2Fbm2(vK2WorldPos.xz * 0.09);
          roughnessFactor = clamp(0.90 - grain * 0.22, 0.64, 0.96);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 wp = vK2WorldPos;
          vec3 wn = normalize(vK2WorldNorm);
          float photoH = dot(k2TriPlanar(uPhotoStone, wp, wn, 0.036), vec3(0.3333));
          float strataH = sin((wp.y + k2Fbm2(wp.xz * 0.014) * 12.0) * 0.88) * 0.20
                        + (k2Fbm2(vec2((wp.x - wp.z) * 0.068, wp.y * 0.088)) - 0.5) * 0.34
                        + (photoH - 0.5) * 0.28;
          vec3 surfPos = -vViewPosition;
          vec3 vSigmaX = dFdx(surfPos);
          vec3 vSigmaY = dFdy(surfPos);
          vec3 R1 = cross(vSigmaY, normal);
          vec3 R2 = cross(normal, vSigmaX);
          float fDet = dot(vSigmaX, R1);
          float dHx = clamp(dFdx(strataH), -0.32, 0.32);
          float dHy = clamp(dFdy(strataH), -0.32, 0.32);
          vec3 vGrad = sign(fDet) * (dHx * R1 + dHy * R2);
          normal = normalize(abs(fDet) * normal - vGrad);
        }`,
      );
  };
  return mat;
}

/** Twisting Kile II ochre-red sandstone canyon centerline X(z). */
export function kile2CenterX(z: number): number {
  const canyonFade = smoothstep(PLATEAU_Z + 180, PLATEAU_Z + 620, z);
  return (Math.sin(z * 0.0028) * 245 + Math.cos(z * 0.0056 + 0.5) * 95) * canyonFade;
}

/** Sun-scorched Kile II sandstone canyon & elevated Imperial Spaceport mesa plateau. */
export function kile2HeightAt(x: number, z: number): number {
  const cx = kile2CenterX(z);
  const dx = Math.abs(x - cx);
  const portDist = Math.hypot(x, z - PLATEAU_Z);

  // Elevated Imperial Spaceport Mesa Plateau centered at (0, PLATEAU_Z), radius ~390m, flat at y ~ 58m
  const inPlateau = 1 - smoothstep(PLATEAU_Z + 260, PLATEAU_Z + 590, z);
  if (inPlateau > 0.001) {
    const rim = smoothstep(370, 620, portDist) * 145;
    const southGap = z > PLATEAU_Z ? 1 - (1 - smoothstep(75, 220, Math.abs(x - kile2CenterX(PLATEAU_Z + 380)))) * 0.85 : 1;
    const mesaNoise = fbm(x * 0.0042 + 6.1, z * 0.0042 - 3.4, 4) * 34;
    const mesaH = 58 + rim * southGap + mesaNoise * smoothstep(320, 560, portDist);
    if (inPlateau >= 0.999) return mesaH;
    return lerp(computeKile2Canyon(x, z, dx), mesaH, inPlateau);
  }
  return computeKile2Canyon(x, z, dx);
}

function computeKile2Canyon(x: number, z: number, adx: number): number {
  // Gently climbs from southern canyon entrance (y ~ 18m) up toward spaceport plateau approach (y ~ 54m)
  const climb = lerp(18, 54, clamp((START_Z - z) / (START_Z - (PLATEAU_Z + 320)), 0, 1));
  const shelf = smoothstep(82, 138, adx) * 38;
  const wall = smoothstep(145, 315, adx) * 165;
  const n1 = fbm(x * 0.0048 + 2.7, z * 0.0048 - 1.9, 4) * 34;
  const n2 = Math.abs(fbm(x * 0.015 - 4.1, z * 0.015 + 3.8, 3) - 0.5) * 38;
  return climb + shelf + wall + (n1 + n2) * smoothstep(76, 220, adx);
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Star Wars: Rogue Squadron 3D - Mission 08: "Assault on Kile II"
 *
 * Stage 0: Thread through twisting ochre sandstone canyons and destroy 6 Imperial Sensor / Radar Arrays.
 * Stage 1: Assault the Kile II Imperial Spaceport mesa; destroy 6 Fuel Silos, 3 anchored Sentinel Transports,
 *          heavy turbolasers, AT-PT ground patrols, and scrambling TIE Interceptor & TIE Bomber wings.
 * Stage 2: Smash the Imperial Spaceport Command Center.
 * Stage 3: Climb into the upper canyon sky rendezvous trigger zone for synchronized squadron hyperspace jump.
 */
export class Kile2Mission {
  readonly group = new THREE.Group();
  active = false;
  stage = 0;
  completed = false;
  failed = false;
  medal: 'GOLD' | 'SILVER' | 'BRONZE' | null = null;
  elapsed = 0;
  kills = 0;
  deaths = 0;
  objectivesDestroyed = 0;
  playerVariant: ShipVariant = 'starfighter';
  awaitingShipSelect = false;

  private built = false;
  private respawnTimer = 0;
  private ownedFallbackShips: Partial<Record<ShipVariant, Ship>> = {};
  private enemies: Kile2Enemy[] = [];
  private wingmen: Kile2Wingman[] = [];
  private bolts: Kile2Bolt[] = [];

  private phase: 'intro' | 'combat' | 'extracting' = 'combat';
  private introT = 0;
  private extractJumpT = 0;
  private extractJumped = false;
  private extractionActive = false;

  private commandCenterWreck: THREE.Group | null = null;
  private commandCenterEnemy: Kile2Enemy | null = null;
  private commandShieldDome: THREE.Mesh | null = null;
  private commandShieldToastCD = 0;

  private rendezvousPos = new THREE.Vector3(0, 460, COMMAND_Z - 340);
  private rendezvousGroup = new THREE.Group();
  private rendezvousRingA: THREE.Mesh | null = null;
  private rendezvousRingB: THREE.Mesh | null = null;

  private skyDomeMesh: THREE.Mesh | null = null;
  private skyUniforms: { uTime: { value: number } } | null = null;
  private dustSprites: { sprite: THREE.Sprite; baseX: number; baseY: number; amp: number; spd: number; ph: number }[] = [];
  private beaconGlowMat: THREE.MeshBasicMaterial | null = null;

  private radioFlags = new Set<string>();
  private wavesTriggered = new Set<number>();
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;
  private rnd = mulberry32(19980808);

  private readonly enemyBoltGeo = new THREE.CylinderGeometry(0.17, 0.17, 6.2, 5).rotateX(Math.PI / 2);
  private readonly enemyGreenMat = new THREE.MeshBasicMaterial({ color: 0x4cff6e });
  private readonly enemyOrangeMat = new THREE.MeshBasicMaterial({ color: 0xff6624 });
  private readonly allyRedMat = new THREE.MeshBasicMaterial({ color: 0xff463a });

  constructor(private game: Game) {
    this.group.name = 'mission-kile2';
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
    if (this.game.onKile2RespawnReady) {
      this.game.onKile2RespawnReady();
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

    const anchorZ = this.stage === 0 ? START_Z - 260 : PLATEAU_Z + 440;
    const rx = kile2CenterX(anchorZ);
    const ry = kile2HeightAt(rx, anchorZ) + 84;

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

  ensurePendingEnvAttached(): void {
    if (!this.built || this.group.userData.envPhotoAttached) return;
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    const check = cloneEnvKit('alpine_glarus', 'kile2_sandstone', mob);
    if (!check) return;
    this.group.userData.envPhotoAttached = true;

    const grp = new THREE.Group();
    grp.name = 'kile2-env-photogrammetry';
    const rnd = mulberry32(99123);
    let firstUsed = false;
    for (let i = 0; i < 16; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const x = side * (220 + rnd() * 320);
      const z = -1200 + (i / 15) * 2600 + (rnd() - 0.5) * 140;
      const y = kile2HeightAt(x, z);
      const crag = firstUsed ? cloneEnvKit('alpine_glarus', 'kile2_sandstone', mob) : check;
      firstUsed = true;
      if (crag) {
        const sc = 0.75 + rnd() * 0.85;
        crag.scale.setScalar(sc);
        crag.position.set(x, y - 2.0 * sc, z);
        crag.rotation.y = rnd() * Math.PI * 2;
        grp.add(crag);
      }

      const rk = cloneEnvKit('desert_rocks', 'kile2_copper', mob);
      if (rk) {
        const rx = side * (140 + rnd() * 200);
        const rz = z + 45;
        const rsc = 0.7 + rnd() * 0.8;
        rk.scale.setScalar(rsc);
        rk.position.set(rx, kile2HeightAt(rx, rz) - 1.0 * rsc, rz);
        rk.rotation.y = rnd() * Math.PI * 2;
        grp.add(rk);
      }

      if (i % 3 === 0) {
        const vap = cloneEnvKit('vaporator', 'kile2_copper', mob);
        if (vap) {
          const vx = side * (115 + rnd() * 45);
          const vz = z - 25;
          vap.scale.setScalar(1.5);
          vap.position.set(vx, kile2HeightAt(vx, vz) - 0.2, vz);
          vap.rotation.y = rnd() * Math.PI * 2;
          grp.add(vap);
        }
      }
    }
    this.group.add(grp);
  }

  enter(shipVariant: ShipVariant = 'starfighter'): void {
    if (this.game.order66?.active) this.game.order66.exit();
    if (this.game.assault?.active) this.game.assault.exit();
    if (this.game.nonnah?.active) this.game.nonnah.exit();
    if (this.game.sullust?.active) this.game.sullust.exit();
    if (this.game.jediStarfighter?.active) this.game.jediStarfighter.exit();
    if (this.game.corellia?.active) this.game.corellia.exit();
    if (this.game.podrace?.active) this.game.podrace.exit();

    void preloadFotgForMap('kile2', this.game.isMobileGraphics);
    void preloadEnvKitsForMap('kile2', this.game.isMobileGraphics).then(() => {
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
    this.deaths = 0;
    this.objectivesDestroyed = 0;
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
    this.game.phys.floorOverride = (x, z) => kile2HeightAt(x, z);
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
    const startX = kile2CenterX(START_Z);
    const startY = kile2HeightAt(startX, START_Z) + 64;
    this.game.activeShip = playerShip;
    playerShip.occupied = true;
    playerShip.placeFlying(startX, startY, START_Z, Math.PI, 98);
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
    this.game.camera.position.set(startX - 20, startY + 6, START_Z - 28);
    this.game.camera.lookAt(startX, startY, START_Z);

    for (const wm of this.wingmen) {
      wm.pos.set(startX + wm.offset.x, startY + wm.offset.y, START_Z + wm.offset.z);
      wm.vel.set(0, 0, -96);
      wm.group.position.copy(wm.pos);
      wm.group.visible = true;
      this.syncWingmanFoils(wm, 0, 0);
    }

    this.applyAtmosphere();
    this.radio(
      'intro',
      'ACKBAR: Stay low inside the 4,400m Kile II sandstone canyons! Knock out all 6 Imperial Sensor Arrays before storming the Spaceport mesa!',
      '#ffb85c',
    );
    this.game.audio.setMusic('assault_atmo');
  }

  private syncWingmanFoils(wm: Kile2Wingman, want: number, dt: number): void {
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

  private radio(key: string, msg: string, color = '#ffb85c'): void {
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

    // Battlefront II (2017) Sun-Scorched Ochre Desert Mesa Atmosphere (constant light count!)
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0xc4885a);
    else scene.background.setHex(0xc4885a);
    const fogFar = this.game.isQualityGraphics ? 3300 : 2500;
    this.game.setSceneFog(0xc48454, 2.4 / Math.max(120, fogFar));
    if (world?.sun) {
      world.sun.color.setHex(0xffe0b2);
      world.sun.intensity = this.game.isQualityGraphics ? 3.45 : 2.75;
      if (this.game.isQualityGraphics && cam) {
        const sc = world.sun.shadow.camera;
        if (sc.left !== -330 || sc.right !== 330 || sc.top !== 330 || sc.bottom !== -330 || sc.near !== 18 || sc.far !== 1600) {
          sc.left = -330;
          sc.right = 330;
          sc.top = 330;
          sc.bottom = -330;
          sc.near = 18;
          sc.far = 1600;
          sc.updateProjectionMatrix();
        }
        world.sun.shadow.bias = -0.00024;
        world.sun.shadow.normalBias = 0.11;
        // Smooth un-snapped directional sun follow eliminates 2m shadow-camera twitch jitter
        world.sun.target.position.set(cam.position.x, cam.position.y, cam.position.z);
        world.sun.position.set(cam.position.x + 360, cam.position.y + 420, cam.position.z - 340);
        world.sun.target.updateMatrixWorld();
        world.sun.updateMatrixWorld();
      }
    }
    if (world?.hemi) {
      world.hemi.color.setHex(0xdcb48c);
      world.hemi.groundColor.setHex(0x522a16);
      world.hemi.intensity = this.game.isQualityGraphics ? 0.98 : 1.18;
    }
  }

  private buildWorld(): void {
    const rnd = mulberry32(19980808);
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;

    // 1. Sun-Scorched Kile II Ochre Canyon Sky Dome with Heat Haze & High Desert Cirrus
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
          ${KILE2_GLSL_NOISE}
          void main() {
            vec3 d = normalize(vDir);
            float y = d.y;
            vec3 zenith    = vec3(0.14, 0.25, 0.42);
            vec3 midAmber  = vec3(0.56, 0.44, 0.36);
            vec3 dustHoriz = vec3(0.84, 0.56, 0.36);

            vec3 col = mix(dustHoriz, midAmber, smoothstep(-0.02, 0.22, y));
            col = mix(col, zenith, smoothstep(0.18, 0.78, y));

            vec3 sunDir = normalize(vec3(0.54, 0.56, -0.62));
            float mu = max(dot(d, sunDir), 0.0);

            if (y > 0.02) {
              vec2 uv = d.xz / (y + 0.20);
              vec2 drift = vec2(uTime * 0.005, uTime * 0.002);
              float cirrus = k2Fbm2(uv * 1.45 + vec2(1.4, -2.3) + drift);
              float wisp = smoothstep(0.46, 0.86, cirrus);
              vec3 cloudCol = mix(vec3(0.88, 0.72, 0.56), vec3(1.0, 0.90, 0.74), pow(mu, 3.0));
              col = mix(col, cloudCol, wisp * smoothstep(0.04, 0.36, y) * 0.36);
            }

            col += vec3(1.0, 0.86, 0.64) * (pow(mu, 7.0) * 0.28 + pow(mu, 56.0) * 0.72);
            col += vec3(1.0, 0.97, 0.88) * pow(mu, 320.0) * 1.15;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    );
    this.skyDomeMesh = skyDome;
    this.group.add(skyDome);

    // 2. Ochre-Red Sandstone Canyon (~4,400m) & Elevated Imperial Spaceport Mesa Terrain
    const segX = mob ? 128 : 192;
    const segZ = mob ? 190 : 272;
    const terrainGeo = new THREE.PlaneGeometry(4800, 7400, segX, segZ);
    terrainGeo.rotateX(-Math.PI / 2);
    terrainGeo.translate(0, 0, 720);
    const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, kile2HeightAt(pos.getX(i), pos.getZ(i)));
    }
    terrainGeo.computeVertexNormals();
    const terrainMat = enhanceKile2SandstoneMaterial(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.90, metalness: 0.04 }),
    );
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    this.group.add(terrainMesh);

    // 3. Drifting Canyon Heat & Ochre Dust Haze Ribbons
    const dustCanvas = document.createElement('canvas');
    dustCanvas.width = dustCanvas.height = 128;
    const dctx = dustCanvas.getContext('2d');
    if (dctx) {
      const dg = dctx.createRadialGradient(64, 64, 4, 64, 64, 62);
      dg.addColorStop(0, 'rgba(226,158,104,0.24)');
      dg.addColorStop(0.55, 'rgba(196,126,78,0.10)');
      dg.addColorStop(1, 'rgba(165,98,58,0)');
      dctx.fillStyle = dg;
      dctx.fillRect(0, 0, 128, 128);
    }
    const dustTex = new THREE.CanvasTexture(dustCanvas);
    dustTex.colorSpace = THREE.SRGBColorSpace;
    const dustMat = new THREE.SpriteMaterial({
      map: dustTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.dustSprites.length = 0;
    for (let dz = PLATEAU_Z - 180; dz <= START_Z - 180; dz += 320) {
      const dx = kile2CenterX(dz) + (rnd() - 0.5) * 180;
      const dy = kile2HeightAt(dx, dz) + 26 + rnd() * 34;
      const sp = new THREE.Sprite(dustMat);
      sp.position.set(dx, dy, dz);
      const sz = 260 + rnd() * 220;
      sp.scale.set(sz * 1.9, sz * 0.48, 1);
      this.group.add(sp);
      this.dustSprites.push({
        sprite: sp,
        baseX: dx,
        baseY: dy,
        amp: 28 + rnd() * 36,
        spd: 0.14 + rnd() * 0.16,
        ph: rnd() * Math.PI * 2,
      });
    }

    // 4. Imperial Canyon Sensor Bridges, Spaceport Landing Pads & Fortress Perimeter Walls
    const impSteel = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x4b525c, roughness: 0.38, metalness: 0.74 }),
      'imperialSteel',
      { repeatX: 3, repeatY: 2 },
    );
    const impDark = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x1e232b, roughness: 0.44, metalness: 0.76 }),
      'imperialDarkSteel',
      { repeatX: 2, repeatY: 2 },
    );
    const padGlow = new THREE.MeshBasicMaterial({ color: 0xffa638 });
    const cyanGlow = new THREE.MeshBasicMaterial({ color: 0x72e6ff });
    this.beaconGlowMat = new THREE.MeshBasicMaterial({ color: 0xff3b28 });

    // Five Imperial armored canyon sensor bridges spanning the 4,400m twisting sandstone gorge
    for (const bz of [2780, 2120, 1460, 820, 180]) {
      const cx = kile2CenterX(bz);
      const by = kile2HeightAt(cx, bz) + 42;
      const span = new THREE.Mesh(new THREE.BoxGeometry(270, 5.5, 18), impSteel);
      span.position.set(cx, by, bz);
      const underTruss = new THREE.Mesh(new THREE.BoxGeometry(250, 4.0, 10), impDark);
      underTruss.position.set(cx, by - 4.2, bz);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(260, 1.0, 18.8), padGlow);
      strip.position.set(cx, by + 1.0, bz);
      this.group.add(span, underTruss, strip);
      for (const sx of [-98, 98]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(14, 72, 18), impDark);
        pillar.position.set(cx + sx, by - 32, bz);
        this.group.add(pillar);
      }
    }

    // Kile II Imperial Spaceport Landing Pads & Perimeter Bastion Towers on the Mesa Plateau
    const padPositions: [number, number][] = [
      [-165, PLATEAU_Z - 75],
      [165, PLATEAU_Z - 75],
      [0, PLATEAU_Z + 12],
      [-145, PLATEAU_Z + 125],
      [145, PLATEAU_Z + 125],
    ];
    for (const [px, pz] of padPositions) {
      const py = kile2HeightAt(px, pz);
      const deck = new THREE.Mesh(new THREE.CylinderGeometry(36, 40, 5, 14), impDark);
      deck.position.set(px, py + 2, pz);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(33, 0.9, 6, 28).rotateX(Math.PI / 2), padGlow);
      rim.position.set(px, py + 4.8, pz);
      this.group.add(deck, rim);
    }

    // Translucent cyan Command Center deflector shield dome (blocks all early hits until Stage 2!)
    const cmdY = kile2HeightAt(0, COMMAND_Z);
    const shieldMat = new THREE.MeshBasicMaterial({
      color: 0x5ae8ff,
      transparent: true,
      opacity: 0.24,
      wireframe: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const shieldDome = new THREE.Mesh(
      new THREE.SphereGeometry(72, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.56),
      shieldMat,
    );
    const shieldWire = new THREE.Mesh(
      new THREE.SphereGeometry(72.5, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
      new THREE.MeshBasicMaterial({
        color: 0x9ef4ff,
        transparent: true,
        opacity: 0.34,
        wireframe: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    shieldDome.add(shieldWire);
    shieldDome.position.set(0, cmdY - 2, COMMAND_Z);
    this.commandShieldDome = shieldDome;
    this.group.add(shieldDome);

    // Command Center Wreckage (hidden until Stage 2 Command Center collapses)
    this.commandCenterWreck = new THREE.Group();
    const wreckBase = new THREE.Mesh(new THREE.CylinderGeometry(34, 42, 16, 10), impDark);
    wreckBase.position.set(0, cmdY + 8, COMMAND_Z);
    wreckBase.rotation.z = 0.12;
    const wreckCore = new THREE.Mesh(new THREE.SphereGeometry(15, 10, 8), padGlow);
    wreckCore.position.set(0, cmdY + 14, COMMAND_Z);
    this.commandCenterWreck.add(wreckBase, wreckCore);
    this.commandCenterWreck.visible = false;
    this.group.add(this.commandCenterWreck);

    // 5. Upper-Sky Cooperative Squadron Hyperspace Rendezvous Trigger Zone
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

    // 6. Canonical Rogue Squadron Wingmen (Wedge Antilles X-Wing + Wes Janson Y-Wing)
    const wmSpecs: [string, ShipVariant, THREE.Vector3][] = [
      ['Rogue Two (Wedge)', 'starfighter', new THREE.Vector3(-28, -3, 24)],
      ['Rogue Three (Wes)', 'ywing', new THREE.Vector3(28, -4, 26)],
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

    // 7. Imperial Order of Battle (Strictly Canonical 4-Stage Galactic Civil War Raid)
    // Stage 0 (~4,400m Canyon Penetration): 6 Sensor Arrays + Canyon Rim Turbolasers + 2 Patrol TIE Waves
    const sensorCoords: [number, number][] = [
      [kile2CenterX(2780) - 96, 2780],
      [kile2CenterX(2120) + 102, 2120],
      [kile2CenterX(1460) - 98, 1460],
      [kile2CenterX(820) + 104, 820],
      [kile2CenterX(180) - 96, 180],
      [kile2CenterX(-340) + 98, -340],
    ];
    for (let i = 0; i < sensorCoords.length; i++) {
      const [sx, sz] = sensorCoords[i];
      const sy = kile2HeightAt(sx, sz);
      this.spawnEnemy('sensor_array', `Canyon Sensor Array ${i + 1}`, sx, sy, sz, 0, true, 68, 13.5);
    }
    // Canyon rim turbolaser batteries flanking the twisting gorge
    const rimTurretCoords: [number, number][] = [
      [kile2CenterX(2420) + 128, 2420],
      [kile2CenterX(1780) - 128, 1780],
      [kile2CenterX(1120) + 132, 1120],
      [kile2CenterX(440) - 130, 440],
    ];
    for (let i = 0; i < rimTurretCoords.length; i++) {
      const [rx, rz] = rimTurretCoords[i];
      this.spawnEnemy('turbolaser', `Canyon Rim Turbolaser ${i + 1}`, rx, kile2HeightAt(rx, rz), rz, 0, false, 48, 10.0);
    }
    // Patrol TIE Fighter Wave 1 (Southern Canyon Entry)
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      const tz = 2900 - i * 420;
      const tx = kile2CenterX(tz) + (i % 2 === 0 ? -72 : 72);
      this.spawnEnemy('tie_fighter', `Canyon Patrol TIE ${i + 1}`, tx, kile2HeightAt(tx, tz) + 84, tz, 0, false, 32, 9.5);
    }
    // Patrol TIE Fighter Wave 2 (Northern Gorge Interception, wave 10)
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      const tz = 1120 - i * 380;
      const tx = kile2CenterX(tz) + (i % 2 === 0 ? 78 : -78);
      this.spawnEnemy('tie_fighter', `Gorge Intercept TIE ${i + 1}`, tx, kile2HeightAt(tx, tz) + 88, tz, 10, false, 34, 9.5);
    }

    // Stage 1 (Spaceport Mesa Assault): 6 Fuel Silos + 3 Sentinel Transports + 2 Shield Relays + Articulated AT-PTs + TIE Escorts
    const siloCoords: [number, number][] = [
      [-145, PLATEAU_Z + 125],
      [145, PLATEAU_Z + 125],
      [-235, PLATEAU_Z + 20],
      [235, PLATEAU_Z + 20],
      [-225, PLATEAU_Z - 165],
      [225, PLATEAU_Z - 165],
    ];
    for (let i = 0; i < siloCoords.length; i++) {
      const [fx, fz] = siloCoords[i];
      const fy = kile2HeightAt(fx, fz);
      this.spawnEnemy('fuel_silo', `Imperial Fuel Silo ${i + 1}`, fx, fy, fz, 1, true, 92, 16.0);
    }
    const sentinelCoords: [number, number][] = [
      [-165, PLATEAU_Z - 75],
      [165, PLATEAU_Z - 75],
      [0, PLATEAU_Z + 12],
    ];
    for (let i = 0; i < sentinelCoords.length; i++) {
      const [sx, sz] = sentinelCoords[i];
      const sy = kile2HeightAt(sx, sz) + 6.5;
      this.spawnEnemy('sentinel_transport', `Imperial Sentinel Transport ${i + 1}`, sx, sy, sz, 1, true, 112, 17.5);
    }
    const relayCoords: [number, number][] = [
      [-108, COMMAND_Z + 108],
      [108, COMMAND_Z + 108],
    ];
    for (let i = 0; i < relayCoords.length; i++) {
      const [rx, rz] = relayCoords[i];
      this.spawnEnemy('shield_relay', `Command Shield Relay ${i + 1}`, rx, kile2HeightAt(rx, rz), rz, 1, true, 120, 15.5);
    }
    const spaceportTurrets: [number, number][] = [
      [-82, PLATEAU_Z + 170],
      [82, PLATEAU_Z + 170],
      [-98, COMMAND_Z + 62],
      [98, COMMAND_Z + 62],
    ];
    for (let i = 0; i < spaceportTurrets.length; i++) {
      const [tx, tz] = spaceportTurrets[i];
      this.spawnEnemy('turbolaser', `Spaceport Heavy Turbolaser ${i + 1}`, tx, kile2HeightAt(tx, tz), tz, 1, false, 56, 10.5);
    }
    const atptCoords: [number, number][] = [
      [-62, PLATEAU_Z + 65],
      [62, PLATEAU_Z + 65],
      [-48, PLATEAU_Z - 115],
      [48, PLATEAU_Z - 115],
    ];
    for (let i = 0; i < atptCoords.length; i++) {
      const [ax, az] = atptCoords[i];
      this.spawnEnemy('atpt', `Spaceport AT-PT Security ${i + 1}`, ax, kile2HeightAt(ax, az), az, 1, false, 58, 9.5);
    }
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy(
        'tie_interceptor',
        `Kile II Interceptor ${i + 1}`,
        -180 + i * 120,
        195 + (i % 2) * 24,
        PLATEAU_Z - 260 - i * 40,
        1,
        false,
        40,
        9.5,
      );
    }
    for (let i = 0; i < 3; i++) {
      this.spawnEnemy(
        'tie_bomber',
        `Kile II TIE Bomber ${i + 1}`,
        -125 + i * 125,
        175 + i * 14,
        COMMAND_Z - 180,
        1,
        false,
        58,
        10.5,
      );
    }

    // Stage 2 (Finale Objective): Shield collapses -> Fortified 540 HP Command Center + 2 Gozanti Light Cruisers + TIE Interceptors
    const cmdGroundY = kile2HeightAt(0, COMMAND_Z);
    this.commandCenterEnemy = this.spawnEnemy(
      'command_center',
      'Imperial Spaceport Command Center',
      0,
      cmdGroundY,
      COMMAND_Z,
      2,
      true,
      540,
      34.0,
    );
    const gozantiCoords: [number, number, number][] = [
      [-230, cmdGroundY + 148, COMMAND_Z - 60],
      [230, cmdGroundY + 162, COMMAND_Z + 40],
    ];
    for (let i = 0; i < gozantiCoords.length; i++) {
      const [gx, gy, gz] = gozantiCoords[i];
      this.spawnEnemy('gozanti_cruiser', `Imperial Gozanti Cruiser ${i + 1}`, gx, gy, gz, 2, false, 240, 26.0);
    }
    for (let i = 0; i < (mob ? 3 : 5); i++) {
      this.spawnEnemy(
        'tie_interceptor',
        `Command Guard Interceptor ${i + 1}`,
        -220 + i * 110,
        235 + (i % 2) * 24,
        COMMAND_Z - 220,
        2,
        false,
        44,
        9.5,
      );
    }

    // Ambient plateau perimeter beacons (pure emissive, zero lights)
    for (const [bx, bz] of [[-245, PLATEAU_Z], [245, PLATEAU_Z], [0, PLATEAU_Z + 220]] as const) {
      const by = kile2HeightAt(bx, bz);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.5, 22, 6), impDark);
      pole.position.set(bx, by + 11, bz);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.6, 8, 8), cyanGlow);
      lamp.position.set(bx, by + 23, bz);
      this.group.add(pole, lamp);
    }
  }

  private spawnEnemy(
    kind: Kile2EnemyKind,
    name: string,
    x: number,
    y: number,
    z: number,
    wave: number,
    isObjective: boolean,
    hp: number,
    radius: number,
  ): Kile2Enemy {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    let spinPart: THREE.Object3D | null = null;
    let atptRig: AtPtRigController | null = null;

    const steel = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x4e5662, roughness: 0.38, metalness: 0.72 }),
      'imperialSteel',
    );
    const dark = applyPbrSurface(
      new THREE.MeshStandardMaterial({ color: 0x20252d, roughness: 0.46, metalness: 0.74 }),
      'imperialDarkSteel',
    );

    if (kind === 'sensor_array') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(18, 12, 18), dark);
      base.position.y = 6;
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 5.2, 18, 8), steel);
      tower.position.y = 20;
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(11.5, 2.2, 6.2, 12, 1, true), steel);
      dish.position.y = 32;
      dish.rotation.x = 0.58;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(2.0, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff4630 }));
      orb.position.y = 36;
      g.add(base, tower, dish, orb);
      spinPart = dish;
    } else if (kind === 'fuel_silo') {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(14, 15, 26, 14), steel);
      tank.position.y = 13;
      const dome = new THREE.Mesh(new THREE.SphereGeometry(14, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), dark);
      dome.position.y = 26;
      const hazardBand = new THREE.Mesh(new THREE.CylinderGeometry(14.6, 14.6, 3.2, 14), new THREE.MeshBasicMaterial({ color: 0xff8428 }));
      hazardBand.position.y = 16;
      g.add(tank, dome, hazardBand);
    } else if (kind === 'sentinel_transport') {
      const fb = new THREE.Mesh(new THREE.BoxGeometry(16, 10, 32), steel);
      fb.position.y = 5;
      g.add(fb);
      const mountSent = (mdl: THREE.Group) => {
        mdl.scale.setScalar(0.95);
        g.add(mdl);
        attachCapitalEngineGlows(mdl, 'sentinel_shuttle', {
          color: 0x6ce4ff,
          lite: this.game.isMobileGraphics,
          flareScale: 2.2,
        });
        fb.visible = false;
      };
      const cached = cloneFotgModel('sentinel_shuttle');
      if (cached) mountSent(cached);
      else {
        void loadFotgModel('sentinel_shuttle', this.game.isMobileGraphics)
          .then((m) => { if (m) mountSent(m); })
          .catch(() => {});
      }
    } else if (kind === 'shield_relay') {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(11, 14, 10, 8), dark);
      base.position.y = 5;
      const pylon = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 6.2, 26, 8), steel);
      pylon.position.y = 22;
      const core = new THREE.Mesh(new THREE.SphereGeometry(6.8, 12, 10), new THREE.MeshBasicMaterial({ color: 0x62f0ff }));
      core.position.y = 37;
      const ringA = new THREE.Mesh(new THREE.TorusGeometry(10.5, 1.1, 6, 18), new THREE.MeshBasicMaterial({ color: 0x8ef4ff }));
      ringA.position.y = 37;
      g.add(base, pylon, core, ringA);
      spinPart = ringA;
    } else if (kind === 'gozanti_cruiser') {
      const fb = new THREE.Mesh(new THREE.BoxGeometry(24, 11, 56), steel);
      g.add(fb);
      const mountGozanti = (mdl: THREE.Group) => {
        mdl.scale.setScalar(1.0);
        g.add(mdl);
        attachCapitalEngineGlows(mdl, 'gozanti', {
          color: 0x6ce4ff,
          lite: this.game.isMobileGraphics,
          flareScale: 2.4,
        });
        fb.visible = false;
      };
      const cached = cloneFotgModel('gozanti');
      if (cached) mountGozanti(cached);
      else {
        void loadFotgModel('gozanti', this.game.isMobileGraphics)
          .then((m) => { if (m) mountGozanti(m); })
          .catch(() => {});
      }
    } else if (kind === 'command_center') {
      const podium = new THREE.Mesh(new THREE.BoxGeometry(86, 18, 68), dark);
      podium.position.y = 9;
      const midHull = new THREE.Mesh(new THREE.BoxGeometry(62, 26, 48), steel);
      midHull.position.y = 30;
      const winBand = new THREE.Mesh(new THREE.BoxGeometry(63, 4.2, 49), new THREE.MeshBasicMaterial({ color: 0xffaa44 }));
      winBand.position.y = 36;
      const bridgeTower = new THREE.Mesh(new THREE.BoxGeometry(32, 22, 26), dark);
      bridgeTower.position.y = 54;
      const bridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(33, 3.0, 27), new THREE.MeshBasicMaterial({ color: 0x76e8ff }));
      bridgeGlass.position.y = 58;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 3.2, 34, 8), steel);
      mast.position.y = 80;
      const crown = new THREE.Mesh(new THREE.TorusGeometry(11, 1.4, 6, 18).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff4632 }));
      crown.position.y = 84;
      g.add(podium, midHull, winBand, bridgeTower, bridgeGlass, mast, crown);
      spinPart = crown;
    } else if (kind === 'turbolaser') {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 8.8, 7.5, 10), dark);
      base.position.y = 3.7;
      const head = new THREE.Group();
      head.position.y = 8.4;
      const pod = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.4, 7.8), steel);
      const b1 = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.65, 9.2, 6).rotateX(Math.PI / 2), dark);
      b1.position.set(-1.6, 0.4, 6.2);
      const b2 = b1.clone();
      b2.position.x = 1.6;
      head.add(pod, b1, b2);
      g.add(base, head);
      spinPart = head;
    } else if (kind === 'atpt') {
      const fb = new THREE.Group();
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
    const id = `k2-${this.enemies.length}`;
    const pos = new THREE.Vector3(x, y, z);
    const e: Kile2Enemy = {
      id,
      kind,
      name,
      wave,
      isObjective,
      group: g,
      pos,
      spawnPos: pos.clone(),
      vel: new THREE.Vector3(),
      hp,
      maxHp: hp,
      radius,
      alive: true,
      active: wave === 0 || isObjective || kind === 'turbolaser' || kind === 'atpt',
      fireCD: 0.9 + this.rnd() * 1.4,
      phase: this.rnd() * Math.PI * 2,
      spinPart,
      atptRig,
      target: null as unknown as SpaceTarget,
    };
    e.target = {
      name,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      radius,
      alive: true,
      isCapitalPart: isObjective || kind === 'turbolaser',
      damage: (n: number) => this.damageEnemy(e, n, e.target.pos, true),
    };
    g.visible = e.active;
    this.enemies.push(e);
    return e;
  }

  private resetEntities(): void {
    if (this.commandCenterWreck) this.commandCenterWreck.visible = false;
    if (this.commandShieldDome) this.commandShieldDome.visible = true;
    this.commandShieldToastCD = 0;
    this.rendezvousGroup.visible = false;
    for (const e of this.enemies) {
      e.alive = true;
      const isGroundStatic =
        e.kind === 'sensor_array' ||
        e.kind === 'fuel_silo' ||
        e.kind === 'sentinel_transport' ||
        e.kind === 'shield_relay' ||
        e.kind === 'command_center' ||
        e.kind === 'turbolaser' ||
        e.kind === 'atpt';
      e.active = e.wave === 0 || isGroundStatic;
      e.hp = e.maxHp;
      e.fallT = undefined;
      e.pos.copy(e.spawnPos);
      e.vel.set(0, 0, 0);
      e.group.position.copy(e.pos);
      e.group.rotation.set(0, 0, 0);
      e.atptRig?.reset();
      e.group.visible = e.active;
      e.target.alive = e.alive && e.active;
      e.target.pos.copy(e.pos);
      e.target.vel.set(0, 0, 0);
    }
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

  private clearBolts(): void {
    for (const b of this.bolts) this.group.remove(b.mesh);
    this.bolts.length = 0;
  }

  private spawnMissionBolt(from: THREE.Vector3, targetPos: THREE.Vector3, speed: number, damage: number, fromAlly: boolean): void {
    const dir = _v1.copy(targetPos).sub(from);
    if (dir.lengthSq() < 1) return;
    dir.normalize();
    const mat = fromAlly ? this.allyRedMat : (damage >= 16 ? this.enemyOrangeMat : this.enemyGreenMat);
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
    for (let i = 0; i < this.dustSprites.length; i++) {
      const ds = this.dustSprites[i];
      ds.sprite.position.x = ds.baseX + Math.sin(this.elapsed * ds.spd + ds.ph) * ds.amp;
      ds.sprite.position.y = ds.baseY + Math.cos(this.elapsed * ds.spd * 0.7 + ds.ph) * 4;
    }
    if (this.beaconGlowMat) {
      const p = 0.5 + 0.5 * Math.sin(this.elapsed * 4.0);
      this.beaconGlowMat.color.setRGB(1.0 * p, 0.24 * p, 0.14 * p);
    }
    if (this.commandShieldDome && this.commandShieldDome.visible) {
      this.commandShieldDome.rotation.y += dt * 0.18;
      const mat = this.commandShieldDome.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.20 + 0.06 * Math.sin(this.elapsed * 3.1);
    }
    if (this.commandShieldToastCD > 0) this.commandShieldToastCD = Math.max(0, this.commandShieldToastCD - dt);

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
        if (this.game.onKile2RespawnReady) {
          this.awaitingShipSelect = true;
          this.game.onKile2RespawnReady();
        } else {
          this.deployRespawnShip(this.playerVariant);
        }
      }
      return;
    }

    // Canyon ceiling & sandstone floor safety
    if (ship.pos.y > 780) ship.pos.y = 780;
    const minGround = kile2HeightAt(ship.pos.x, ship.pos.z) + 4.5;
    if (ship.pos.y < minGround && ship.state === 'flying') {
      ship.pos.y = minGround;
    }
    if (ship.state === 'destroyed' && !this.failed && !this.completed) {
      this.respawnTimer = 1.2;
      return;
    }

    if (this.rendezvousGroup.visible) {
      if (this.rendezvousRingA) this.rendezvousRingA.rotation.z += dt * 0.85;
      if (this.rendezvousRingB) this.rendezvousRingB.rotation.y -= dt * 1.1;
    }

    if (!this.failed && !this.completed) {
      this.evaluateStages(ship);
    }

    if (this.stage === 3 && this.extractionActive && !this.failed && !this.completed) {
      if (ship.pos.distanceTo(this.rendezvousPos) < 145) {
        this.phase = 'extracting';
        this.extractJumpT = 0.001;
        this.extractJumped = false;
        this.clearBolts();
        this.rendezvousGroup.visible = false;
        this.radio(
          'extract_jump',
          'WEDGE: Kile II Spaceport is in ruins! Locking S-foils and jumping to hyperspace together!',
          '#78f4ff',
        );
        return;
      }
    }

    this.updateWingmen(dt, ship.pos, ship.forward);
    this.updateEnemies(dt, ship.pos);
    this.updateBolts(dt, ship.pos);
  }

  private evaluateStages(ship: Ship): void {
    const sensorsLeft = this.enemies.filter((e) => e.alive && e.kind === 'sensor_array').length;
    const plateauTargetsLeft = this.enemies.filter(
      (e) =>
        e.alive &&
        (e.kind === 'fuel_silo' || e.kind === 'sentinel_transport' || e.kind === 'shield_relay'),
    ).length;
    const cmdAlive = this.commandCenterEnemy?.alive ?? false;

    // Trigger 2nd canyon Patrol TIE Fighter wave halfway down the 4,400m sandstone gorge
    if (this.stage === 0 && (sensorsLeft <= 3 || ship.pos.z < 1500) && !this.wavesTriggered.has(10)) {
      this.activateWave(10);
      this.radio(
        'canyon_wave2',
        'WEDGE: Second TIE patrol flight scrambling through the northern gorge! Watch those canyon rim turbolasers!',
        '#ffaa48',
      );
    }

    if (this.stage === 0 && (sensorsLeft === 0 || ship.pos.z < PLATEAU_Z + 220)) {
      if (sensorsLeft === 0) {
        this.stage = 1;
        this.activateWave(1);
        this.radio(
          'stage1',
          'WEDGE: All 6 Canyon Sensor Arrays down! Storm the Kile II Spaceport mesa - destroy 6 Fuel Silos, 3 Sentinel Transports & 2 Shield Relays!',
          '#ffaa48',
        );
      } else {
        this.activateWave(1);
      }
    }

    if (this.stage === 1 && plateauTargetsLeft === 0) {
      this.stage = 2;
      this.activateWave(2);
      if (this.commandShieldDome && this.commandShieldDome.visible) {
        this.commandShieldDome.visible = false;
        const cp = this.commandCenterEnemy?.target.pos ?? _v1.set(0, kile2HeightAt(0, COMMAND_Z) + 42, COMMAND_Z);
        this.game.fx.flash(cp, 0x72f0ff, 34, 0.55);
        this.game.fx.burst(cp, 0x62e8ff, 58, 42, { life: 0.85, gravity: 0 });
        this.game.audio.spaceExplosion(1.4, cp);
      }
      this.radio(
        'stage2',
        'ACKBAR: Command Center deflector shield collapsed! Two Imperial Gozanti cruisers inbound - demolish the fortified Command Center!',
        '#ff6a42',
      );
    }

    // Strictly require Stage 2 so early fire can NEVER skip stages
    if (this.stage === 2 && !cmdAlive) {
      if (this.commandCenterWreck) this.commandCenterWreck.visible = true;
      this.stage = 3;
      this.extractionActive = true;
      this.rendezvousGroup.visible = true;
      this.radio(
        'stage3',
        'WEDGE: Imperial Command Center demolished! Climb to the high-altitude Rendezvous Zone for synchronized hyperspace extraction!',
        '#62f4ff',
      );
    }
  }

  private finishMissionVictory(): void {
    this.extractionActive = false;
    this.rendezvousGroup.visible = false;
    this.phase = 'combat';
    this.completed = true;
    this.medal =
      this.elapsed <= 290 && this.kills >= 24 && this.deaths === 0
        ? 'GOLD'
        : this.elapsed <= 390 && this.kills >= 16
          ? 'SILVER'
          : 'BRONZE';
    this.radio(
      'win',
      `ROGUE SQUADRON: Assault on Kile II complete - Spaceport destroyed! (${this.medal} MEDAL)`,
      '#ffd84f',
    );
    this.game.onMissionComplete?.();
  }

  private updateIntroCutscene(dt: number, ship: Ship): void {
    this.introT += dt;
    const t = this.introT;
    const dur = 4.6;
    const cam = this.game.camera;
    const inp = this.game.input;

    const uAll = smoothstep(0, dur, t);
    const zNow = lerp(START_Z, START_Z - 280, uAll);
    const xNow = kile2CenterX(zNow);
    const yNow = kile2HeightAt(xNow, zNow) + 64;

    ship.pos.set(xNow, yNow, zNow);
    ship.q.setFromAxisAngle(_up, Math.PI);
    ship.sfoilTarget = t > 1.1 ? 1 : 0;
    ship.sfoilOpen = clamp(ship.sfoilOpen + (ship.sfoilTarget - ship.sfoilOpen) * Math.min(1, dt * 3.8), 0, 1);
    ship.applyFoils();
    ship.speed = 104;
    ship.throttle = 0.80;
    ship.sync();
    this.game.player.pos.copy(ship.pos);

    for (const wm of this.wingmen) {
      wm.pos.set(xNow + wm.offset.x, yNow + wm.offset.y, zNow + wm.offset.z);
      wm.group.position.copy(wm.pos);
      wm.group.rotation.set(0, Math.PI, 0);
      this.syncWingmanFoils(wm, ship.sfoilTarget, dt);
    }

    // Seamless single continuous 4.6s orbital canyon fly-in sweeping directly into chase camera
    const uCam = smoothstep(0, dur, t);
    const arcAng = lerp(-2.35, 0.0, uCam);
    const arcDist = lerp(29, 18, uCam);
    const camOffX = Math.sin(arcAng) * arcDist;
    const camOffZ = Math.cos(arcAng) * arcDist;
    const camOffY = lerp(5.0, 5.5, uCam) + Math.sin(uCam * Math.PI) * 3.6;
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
      ship.placeFlying(xNow, yNow + 8, zNow, Math.PI, 102);
      this.game.cam.resetUp();
      cam.fov = 72;
      cam.updateProjectionMatrix();
      cam.position.set(ship.pos.x, ship.pos.y + 5.5, ship.pos.z + 18);
      cam.lookAt(ship.pos.x, ship.pos.y - 1.5, ship.pos.z - 60);
      this.game.hud.toast('Assault on Kile II - Destroy 6 Canyon Sensor Arrays', '#ffb85c');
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
      const gFloor = kile2HeightAt(goal.x, goal.z) + 18;
      if (goal.y < gFloor) goal.y = gFloor;

      wm.pos.lerp(goal, 1 - Math.exp(-3.4 * dt));
      wm.group.position.copy(wm.pos);
      wm.group.lookAt(_v3.copy(wm.pos).addScaledVector(playerFwd, 36));

      wm.fireCD -= dt;
      if (wm.fireCD <= 0) {
        wm.fireCD = 0.72 + this.rnd() * 0.65;
        const tgt = this.bestTarget(wm.pos, playerFwd, 880, 0.35);
        if (tgt) this.spawnMissionBolt(wm.pos, tgt.pos, 420, 7, true);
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

      if (
        e.kind === 'sensor_array' ||
        e.kind === 'fuel_silo' ||
        e.kind === 'sentinel_transport' ||
        e.kind === 'shield_relay' ||
        e.kind === 'command_center'
      ) {
        if (e.spinPart) {
          if (e.kind === 'shield_relay') {
            e.spinPart.rotation.y += dt * 1.8;
            e.spinPart.rotation.x += dt * 1.1;
          } else {
            e.spinPart.rotation.y += dt * (e.kind === 'sensor_array' ? 1.4 : 1.1);
          }
        }
        const yOff = e.kind === 'command_center' ? 36 : e.kind === 'shield_relay' ? 28 : e.kind === 'sensor_array' ? 24 : 14;
        e.target.pos.set(e.pos.x, e.pos.y + yOff, e.pos.z);
        continue;
      }

      if (e.kind === 'gozanti_cruiser') {
        // Orbit high over Kile II Command Center providing heavy Imperial fire support
        const orbAng = e.phase * 0.24;
        const orbR = 260;
        const goalX = Math.cos(orbAng) * orbR;
        const goalZ = COMMAND_Z + Math.sin(orbAng) * orbR;
        const goalY = e.spawnPos.y + Math.sin(e.phase * 0.5) * 14;
        _v1.set(goalX, goalY, goalZ).sub(e.pos);
        if (_v1.lengthSq() > 1) _v1.normalize().multiplyScalar(32);
        e.vel.lerp(_v1, Math.min(1, dt * 1.4));
        e.pos.addScaledVector(e.vel, dt);
        e.group.position.copy(e.pos);
        if (e.vel.lengthSq() > 2) {
          e.group.lookAt(_v2.copy(e.pos).add(e.vel));
        }
        e.target.pos.copy(e.pos);
        e.target.vel.copy(e.vel);
        e.fireCD -= dt;
        if (e.fireCD <= 0 && e.pos.distanceTo(playerPos) < 760) {
          e.fireCD = 1.65 + this.rnd() * 0.7;
          this.spawnMissionBolt(e.pos, playerPos, 300, 16, false);
        }
        continue;
      }

      if (e.kind === 'turbolaser' || e.kind === 'atpt') {
        const dx = playerPos.x - e.pos.x;
        const dz = playerPos.z - e.pos.z;
        const aimYaw = Math.atan2(dx, dz);
        if (e.atptRig) {
          e.group.rotation.set(0, aimYaw, 0);
          e.group.position.copy(e.pos);
          const horiz = Math.max(8, Math.hypot(dx, dz));
          const pitch = clamp(-Math.atan2(playerPos.y - (e.pos.y + 5.5), horiz), -0.45, 0.35);
          e.atptRig.update({
            walkPhase: e.phase * 3.4,
            strideAmp: 0.45,
            chinYaw: Math.sin(e.phase * 0.9) * 0.16,
            chinPitch: pitch,
          });
        } else if (e.spinPart) {
          e.spinPart.rotation.y = aimYaw;
        } else {
          e.group.lookAt(playerPos.x, e.pos.y, playerPos.z);
        }
        e.target.pos.set(e.pos.x, e.pos.y + 6, e.pos.z);
        e.fireCD -= dt;
        if (e.fireCD <= 0 && e.pos.distanceTo(playerPos) < 620) {
          e.fireCD = e.kind === 'turbolaser' ? 1.5 + this.rnd() * 0.7 : 1.85 + this.rnd() * 0.8;
          _v2.set(e.pos.x, e.pos.y + 9, e.pos.z);
          this.spawnMissionBolt(_v2, playerPos, 270, e.kind === 'turbolaser' ? 14 : 10, false);
        }
        continue;
      }

      // Airborne Imperial TIE Fighter / TIE Interceptor / TIE Bomber AI
      const spd = e.kind === 'tie_interceptor' ? 102 : e.kind === 'tie_bomber' ? 72 : 84;
      const orbitR = e.kind === 'tie_bomber' ? 185 : 235;
      const goalX = playerPos.x + Math.cos(e.phase * 0.74) * orbitR;
      const goalZ = playerPos.z + Math.sin(e.phase * 0.74) * orbitR;
      const goalY = Math.max(kile2HeightAt(goalX, goalZ) + 46, playerPos.y + 24 + Math.sin(e.phase * 1.1) * 32);

      _v1.set(goalX, goalY, goalZ).sub(e.pos);
      if (_v1.lengthSq() > 1) _v1.normalize().multiplyScalar(spd);
      e.vel.lerp(_v1, Math.min(1, dt * 2.4));
      e.pos.addScaledVector(e.vel, dt);
      const minY = kile2HeightAt(e.pos.x, e.pos.z) + 26;
      if (e.pos.y < minY) e.pos.y = minY;

      e.group.position.copy(e.pos);
      if (e.vel.lengthSq() > 4) {
        e.group.lookAt(_v2.copy(e.pos).add(e.vel));
      }
      e.target.pos.copy(e.pos);
      e.target.vel.copy(e.vel);

      e.fireCD -= dt;
      if (e.fireCD <= 0 && e.pos.distanceTo(playerPos) < 580) {
        e.fireCD = e.kind === 'tie_bomber' ? 1.45 + this.rnd() * 0.6 : 1.15 + this.rnd() * 0.7;
        const dmg = e.kind === 'tie_bomber' ? 18 : e.kind === 'tie_interceptor' ? 12 : 9;
        this.spawnMissionBolt(e.pos, playerPos, 330, dmg, false);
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
        if (ship && ship.state === 'flying' && distPointSeg3(playerPos, _v1, b.pos).d < 5.5) {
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

  private damageEnemy(e: Kile2Enemy, dmg: number, hitPos: THREE.Vector3, byPlayer: boolean): void {
    if (!e.alive) return;
    // Imperial Command Center deflector shield blocks all damage until Stage 2 (prevents early stage-skipping!)
    if (e.kind === 'command_center' && this.stage < 2) {
      this.game.fx.burst(hitPos, 0x72f0ff, 12, 14, { life: 0.32, gravity: 0 });
      if (byPlayer && this.commandShieldToastCD <= 0) {
        this.commandShieldToastCD = 3.2;
        this.game.hud.toast(
          'COMMAND CENTER SHIELDED -- Destroy Canyon Sensors, Fuel Silos, Sentinels & Shield Relays first!',
          '#6ee8ff',
        );
      }
      return;
    }
    e.hp -= dmg;
    this.game.fx.burst(hitPos, 0xffaa44, 8, 9, { life: 0.3, gravity: 0 });
    if (e.hp <= 0) {
      e.alive = false;
      e.target.alive = false;
      if (byPlayer) this.kills++;
      if (e.isObjective) this.objectivesDestroyed++;
      if (e.kind === 'atpt') {
        e.fallT = 0.001;
      } else {
        e.group.visible = false;
      }
      const scale =
        e.kind === 'command_center'
          ? 4.4
          : e.kind === 'gozanti_cruiser'
            ? 3.4
            : e.kind === 'fuel_silo' || e.kind === 'sentinel_transport' || e.kind === 'shield_relay'
              ? 2.6
              : 1.5;
      this.game.fx.explosion(e.target.pos, scale);
      this.game.debris?.burst(e.target.pos, e.kind === 'command_center' ? 16 : 7, 1.4, 42);
      this.game.audio.spaceExplosion(scale * 0.8, e.target.pos);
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
      if (e.kind === 'command_center' && this.stage < 2) continue;
      const dSq = e.target.pos.distanceToSquared(origin);
      if (dSq > maxSq || dSq < 4) continue;
      const d = Math.sqrt(dSq);
      _v1.copy(e.target.pos).sub(origin).divideScalar(d);
      const dot = _v1.dot(fwd);
      if (dot < minDot) continue;
      const prio = e.isObjective ? 0.24 : 0;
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
    for (const wm of this.wingmen) {
      if (wm.group.visible) out.push({ pos: wm.pos, team: 'ally', name: wm.name });
    }
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      out.push({
        pos: e.target.pos,
        team: e.isObjective ? 'capital' : 'enemy',
        name: e.name,
      });
    }
    return out;
  }

  getObjective(): Kile2Objective {
    if (this.completed) {
      return {
        stage: 3,
        totalStages: 4,
        title: `Kile II Spaceport Destroyed (${this.medal ?? 'BRONZE'} Medal)`,
        detail: `Squadron Hyperspace Jump Complete | Kills: ${this.kills}`,
        waypoint: null,
        completed: true,
        failed: false,
        medal: this.medal,
        extractionActive: false,
        objectivesDestroyed: this.objectivesDestroyed,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 0) {
      const sensors = this.enemies.filter((e) => e.alive && e.kind === 'sensor_array');
      return {
        stage: 0,
        totalStages: 4,
        title: `Destroy Canyon Sensor Arrays (${6 - sensors.length}/6)`,
        detail: `Thread the 4,400m Kile II red-mesa canyon | Kills: ${this.kills}`,
        waypoint: sensors[0]?.target.pos ?? null,
        completed: false,
        failed: false,
        medal: null,
        extractionActive: false,
        objectivesDestroyed: this.objectivesDestroyed,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 1) {
      const targets = this.enemies.filter(
        (e) =>
          e.alive &&
          (e.kind === 'fuel_silo' || e.kind === 'sentinel_transport' || e.kind === 'shield_relay'),
      );
      return {
        stage: 1,
        totalStages: 4,
        title: `Neutralize Spaceport Mesa (${11 - targets.length}/11)`,
        detail: `Destroy 6 Fuel Silos, 3 Sentinel Transports & 2 Shield Relays | Kills: ${this.kills}`,
        waypoint: targets[0]?.target.pos ?? null,
        completed: false,
        failed: false,
        medal: null,
        extractionActive: false,
        objectivesDestroyed: this.objectivesDestroyed,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 2) {
      const gozLeft = this.enemies.filter((e) => e.alive && e.kind === 'gozanti_cruiser').length;
      return {
        stage: 2,
        totalStages: 4,
        title: 'Destroy Fortified Command Center',
        detail: `Shields Down! Command Center + ${gozLeft} Gozanti Cruisers | Kills: ${this.kills}`,
        waypoint: this.commandCenterEnemy?.target.pos ?? null,
        completed: false,
        failed: false,
        medal: null,
        extractionActive: false,
        objectivesDestroyed: this.objectivesDestroyed,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
      };
    }
    return {
      stage: 3,
      totalStages: 4,
      title: 'Fly to Skyward Hyperspace Rendezvous',
      detail: `Join Wedge & Wes above the Kile II canyon to jump together | Kills: ${this.kills}`,
      waypoint: this.rendezvousPos,
      completed: false,
      failed: false,
      medal: null,
      extractionActive: true,
      objectivesDestroyed: this.objectivesDestroyed,
      kills: this.kills,
      deaths: this.deaths,
      elapsed: this.elapsed,
    };
  }
}
