import * as THREE from 'three';
import { Input, PAD } from './core/input';
import { CameraRig } from './core/camera';
import { Audio, type MusicTrack } from './core/audio';
import { CinematicFX } from './core/cinematicFx';
import { VRManager } from './core/vrManager';
import { distPointSeg3, segSegDist, smoothstep } from './core/math';
import { Terrain, WATER_LEVEL, WORLD_HALF } from './world/terrain';
import { Physics } from './world/physics';
import { WorldBuild, WorldBuilder } from './world/builders';
import { ORBIT_Y, SpaceSector } from './world/space';
import { SPAWNS, TEMPLE } from './world/layout';
import { FX } from './fx/fx';
import { Bolt, Bolts } from './fx/bolts';
import { ScorchMarks } from './fx/scorchMarks';
import { HullDebrisField, HyperspaceTunnelFX } from './fx/spaceFx';
import { StarshipCrashSystem } from './fx/starshipCrash';
import { Player } from './player/player';
import { Skate } from './player/skate';
import { Car } from './vehicles/car';
import { prewarmShipFx, Ship, ShipVariant } from './vehicles/ship';
import { HoverCraft, Podracer, PodracerId, SpeederBike } from './vehicles/hover';
import { Droid, Duelist, EnemyManager } from './ai/enemies';
import { loadMaceWinduSource, MaceWinduSkin } from './entities/maceWindu';
import { CloneP1AotcSkin, DroidEnemySkin, InquisitorSkin, type CharPoseState } from './entities/campaignChars';
import { Order66Mission } from './missions/order66';
import { EscapeOrderCampaign } from './missions/campaign';
import { resolveDominantSphericalBody, type DominantSphericalResult, type SphericalBody } from './missions/tythonSphere';
import { NonnahMission } from './missions/nonnah';
import { SullustMission } from './missions/sullust';
import { CorelliaMission } from './missions/corellia';
import { Kile2Mission } from './missions/kile2';
import { RogueCampaignMode } from './modes/rogueCampaign';
import { ScarifBattleMission } from './missions/scarifBattle';
import { getRogueMissionSpec, type RogueMissionId } from './data/rogueMissions';
import { JediStarfighterMission } from './missions/jediStarfighter';
import { RepublicCommandoMission } from './missions/republicCommando';
import { AssaultEra, AssaultFaction, ASSAULT_MAPS, AssaultMapId, AssaultSplitscreenMode, AssaultStatus, StarshipAssaultMode } from './modes/starshipAssault';
import { PodraceCircuitId, PodraceStatus, TatooinePodraceMode } from './modes/tatooinePodrace';
import { AirspeederId, CoruscantModeKind, CoruscantSpeederMode } from './modes/coruscantSpeeder';
import { HUD } from './ui/hud';
import { SaberWorkbench } from './ui/saberWorkbench';
import {
  buildShowcaseModel,
  findShowcaseItem,
  SHOWCASE_ITEMS,
  type ShowcaseAnimState,
  type ShowcaseBuiltModel,
  type ShowcaseItem,
} from './ui/menuPreview3d';
import { closeDialogue, handleDialogueNav, isDialogueOpen, MERIDIAN_HOLOCRON_DIALOGUE, openDialogue } from './ui/dialogue';
import { ResearchLog } from './research/events';
import {
  applyFotgTextureAnisotropy,
  evictFotgModelsExcept,
  FiresprayLivery,
  type FotgModelKey,
  getEssentialKeysForMap,
  preloadFotgForMap,
  setFotgUltraLowMode,
  syncCockpitShaderLighting,
  syncSceneMaterialTier,
} from './entities/fotgModels';
import { applyTerrainTextureAnisotropy } from './world/terrainTextures';
import { setPbrQualityTier } from './world/pbrMaterials';
import { clearEnvKitCache, preloadEnvKitsForMap } from './world/envPhotogrammetry';
import { clearPodracerCache, preloadPodracerAssets, preloadTrackAssets } from './entities/podracerModels';

declare const __EO42_PC_BUILD__: boolean | undefined;

export const IS_DEDICATED_PC_BUILD = typeof __EO42_PC_BUILD__ === 'boolean' && __EO42_PC_BUILD__;

export function isSmallScreen(): boolean {
  if (typeof window === 'undefined') return false;
  const shortEdge = Math.min(window.innerWidth, window.innerHeight);
  if (shortEdge <= 640) return true;
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return coarse && shortEdge <= 760;
}

export function formatGpuAdapterLabel(rawRenderer: string): { label: string; isIntegratedOrSoftware: boolean } {
  const raw = (rawRenderer || '').trim();
  if (!raw) return { label: 'WebGL2 Hardware GPU', isIntegratedOrSoftware: false };
  // Unwrap Chromium ANGLE strings like "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)"
  let cleaned = raw;
  const angleMatch = raw.match(/^ANGLE\s*\((.+)\)$/i);
  if (angleMatch) {
    const parts = angleMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
    const gpuPart = (parts.length >= 2 ? parts[1] : parts[0])
      .replace(/\s*\(0x[0-9a-f]+\)/gi, '')
      .replace(/\s*Direct3D11.*$/i, '')
      .replace(/\s*vs_\d+_\d+.*$/i, '')
      .trim();
    const apiPart = parts.find((p) => /^(D3D11|D3D12|Vulkan|OpenGL|Metal)/i.test(p));
    cleaned = apiPart ? `${gpuPart} (${apiPart.split(/\s+/)[0]})` : gpuPart;
  }
  const isIntegratedOrSoftware = /SwiftShader|Basic Render|llvmpipe|Software|Intel\(R\)\s*(UHD|HD|Iris)|Radeon\(TM\)\s*Graphics$/i.test(cleaned);
  return { label: cleaned || raw, isIntegratedOrSoftware };
}

export type SpawnKind = 'car' | 'ship' | 'awing' | 'tie_interceptor' | 'ywing' | 'tie_bomber' | 'arc170' | 'vulture' | 'tridroid' | 'speeder' | 'podracer';
export type TeleportZone = 'garrison' | 'circuit' | 'skyport' | 'temple' | 'space';
export type GraphicsMode = 'ultra_low' | 'mobile' | 'performance' | 'auto' | 'pc' | 'quality';
export type ShipCamMode = 'standard' | 'close' | 'cockpit';

export interface UiNavInput {
  dx: number;
  dy: number;
  confirm: boolean;
  cancel: boolean;
  start: boolean;
  prevTab: boolean;
  nextTab: boolean;
  actionX: boolean;
  actionY: boolean;
}

const FIXED = 1 / 120;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _v = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const _boltDomRes: DominantSphericalResult = {
  body: null as unknown as SphericalBody,
  up: new THREE.Vector3(0, 1, 0),
  dist: 0,
  surfaceR: 0,
  walkableR: 0,
  alt: 0,
  walkableAlt: 0,
  gravityStrength: 0,
};
const _deflectUp = new THREE.Vector3(0, 1, 0);
const _deflectChest = new THREE.Vector3();
const _deflectTargetUp = new THREE.Vector3(0, 1, 0);
const _camTarget = new THREE.Vector3();
const _followSunDir = new THREE.Vector3();
const _followSunRight = new THREE.Vector3();
const _followSunUp = new THREE.Vector3();
const _followSunSnap = new THREE.Vector3();
const _worldUpTmp = new THREE.Vector3(0, 1, 0);
const _altUpTmp = new THREE.Vector3(0, 0, 1);

export class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  camera2: THREE.PerspectiveCamera;
  cinematic!: CinematicFX;
  input: Input;
  cam: CameraRig;
  cam2: CameraRig;
  vr!: VRManager;
  audio: Audio;
  research = new ResearchLog();
  terrain: Terrain;
  phys: Physics;
  world: WorldBuild;
  fx: FX;
  bolts: Bolts;
  scorch: ScorchMarks;
  hyperspace!: HyperspaceTunnelFX;
  debris!: HullDebrisField;
  crashes!: StarshipCrashSystem;
  hud!: HUD;
  workbench!: SaberWorkbench;
  player!: Player;
  skate!: Skate;
  cars: Car[] = [];
  activeCar: Car | null = null;
  hovers: HoverCraft[] = [];
  activeHover: HoverCraft | null = null;
  ships: Ship[] = [];
  activeShip: Ship | null = null;
  get ship(): Ship { return this.activeShip ?? this.ships[0]; }
  enemies!: EnemyManager;
  space!: SpaceSector;
  order66!: Order66Mission;
  campaign!: EscapeOrderCampaign;
  nonnah!: NonnahMission;
  sullust!: SullustMission;
  corellia!: CorelliaMission;
  kile2!: Kile2Mission;
  rogue!: RogueCampaignMode;
  scarifBattle!: ScarifBattleMission;
  jediStarfighter!: JediStarfighterMission;
  republicCommando!: RepublicCommandoMission;
  assault!: StarshipAssaultMode;
  podrace!: TatooinePodraceMode;
  coruscantCity!: CoruscantSpeederMode;
  activeSphericalBodies: SphericalBody[] = [];
  isInSphericalMode(): boolean { return this.activeSphericalBodies.length > 0; }
  invertFlightY = true;
  shipCamMode: ShipCamMode = 'standard';
  podCamMode: ShipCamMode = 'standard';
  p2CamMode: ShipCamMode = 'standard';
  get cockpitView(): boolean { return this.shipCamMode === 'cockpit'; }
  set cockpitView(v: boolean) { this.shipCamMode = v ? 'cockpit' : 'standard'; }
  setCockpitView(v: boolean) { this.cockpitView = v; }
  /** True whenever any space/atmospheric mode's ship respawn picker is currently open. */
  isRespawnPickerOpen(): boolean {
    return !!(
      (this.assault?.active && this.assault.awaitingShipSelect) ||
      (this.nonnah?.active && this.nonnah.awaitingShipSelect) ||
      (this.sullust?.active && this.sullust.awaitingShipSelect) ||
      (this.corellia?.active && this.corellia.awaitingShipSelect) ||
      (this.kile2?.active && this.kile2.awaitingShipSelect) ||
      (this.rogue?.active && this.rogue.awaitingShipSelect) ||
      (this.jediStarfighter?.active && this.jediStarfighter.awaitingShipSelect)
    );
  }

  cycleShipCamMode(): ShipCamMode {
    this.shipCamMode = this.shipCamMode === 'standard' ? 'close' : this.shipCamMode === 'close' ? 'cockpit' : 'standard';
    return this.shipCamMode;
  }
  cyclePodCamMode(): ShipCamMode {
    this.podCamMode = this.podCamMode === 'standard' ? 'close' : this.podCamMode === 'close' ? 'cockpit' : 'standard';
    return this.podCamMode;
  }
  cycleP2CamMode(): ShipCamMode {
    this.p2CamMode = this.p2CamMode === 'standard' ? 'close' : this.p2CamMode === 'close' ? 'cockpit' : 'standard';
    return this.p2CamMode;
  }
  isSplitscreenActive(): boolean {
    return !!(
      (this.assault?.active && this.assault.splitscreenMode !== 'off') ||
      (this.podrace?.active && this.podrace.splitscreen)
    );
  }
  graphicsMode: GraphicsMode = 'auto';
  perfTier = 3; // -1=Lite PBR (Low-RAM), 0=Mobile PBR, 1=Performance, 2=Balanced, 3=PC High (4x MSAA + 60 FPS dGPU), 4=Ultra Photorealistic GTAO
  smallScreen = isSmallScreen();
  get targetFps(): number { return this.smallScreen ? 30 : 60; }
  fps = isSmallScreen() ? 30 : 60;
  gpuAdapterName = 'Detecting GPU...';
  isIntegratedOrSoftwareGpu = false;
  private lowFpsSec = 0;
  private highFpsSec = 0;
  private perfToastShown = false;
  private hudFrameToggle = 0;
  private clothFrameToggle = 0;
  private renderFrameIdx = 0;
  private appliedShadowRes = 0;
  private appliedAniso = 0;
  private ultraLowDrsRatio = 1.05;
  private mobileDrsRatio = 1.08;
  private mobileDrsLowSec = 0;
  private mobileDrsHighSec = 0;
  private mobileDrsCooldownT = 0;
  private mobileShadowLowSec = 0;
  private mobileShadowsAutoDisabled = false;
  private pcDrsScale = 1.0;
  private pcDrsLowSec = 0;
  private pcDrsHighSec = 0;
  private pcDrsCooldownT = 0;
  private perfGraceT = 0;
  time = 0;
  started = false;
  paused = false;
  onPauseChange?: (paused: boolean) => void;
  onUiNav?: (nav: UiNavInput) => void;
  isUiModalOpen?: () => boolean;
  onStartRequest?: () => void;
  onMissionComplete?: () => void;
  onPodraceFinish?: (status: PodraceStatus) => void;
  onCoruscantFinish?: (info: { sub: string; title: string; desc: string; won: boolean }) => void;
  onAssaultEnd?: (status: AssaultStatus) => void;
  onAssaultRespawnReady?: (status: AssaultStatus) => void;
  onNonnahRespawnReady?: () => void;
  onSullustRespawnReady?: () => void;
  onCorelliaRespawnReady?: () => void;
  onKile2RespawnReady?: () => void;
  onRogueRespawnReady?: () => void;
  onJediRespawnReady?: () => void;
  private islandObjects: THREE.Object3D[] = [];
  private hitStopT = 0;
  private slowMoT = 0;
  private slowMoScale = 1.0;
  private navHoldX = 0;
  private navHoldY = 0;
  private navTimerX = 0;
  private navTimerY = 0;
  private last = performance.now();
  private lastArea = '';
  private openWorldCombatMood: 'sith_encounter' | 'open_world_foot_combat' | null = null;
  private openWorldCombatHoldT = 0;
  private sunOffset = new THREE.Vector3();
  private sunDirUnit = new THREE.Vector3(0.45, 0.72, -0.52).normalize();

  // Full-screen interactive 3D Showcase stage (reuses existing renderer & loaded GLBs)
  public showcaseActive = false;
  private showcaseScene: THREE.Scene | null = null;
  private showcaseCam: THREE.PerspectiveCamera | null = null;
  private showcaseShipHolder: THREE.Group | null = null;
  private showcaseYaw = 0.68;
  private showcasePitch = 0.24;
  private showcaseDist = 14;
  private showcaseTargetYaw = 0.68;
  private showcaseTargetPitch = 0.24;
  private showcaseTargetDist = 14;
  private showcaseBaseDist = 14;
  private showcaseAutoSpin = true;
  private showcaseAutoResumeT = 0;
  private showcaseElapsed = 0;
  private showcaseLoadToken = 0;
  private showcaseCurrentItem: ShowcaseItem | null = null;
  private showcaseBuilt: ShowcaseBuiltModel | null = null;
  private showcaseState: ShowcaseAnimState = {
    sfoilsOpen: true,
    airbrakesOpen: false,
    enginesLit: false,
    actionActive: false,
    sfoilBlend: 1,
    airbrakeBlend: 0,
  };

  // Persistent scene-level cockpit & player saber lights + shared mission light pool (NEVER dynamically add/remove lights or toggle .visible -> zero NUM_POINT_LIGHTS changes)
  private cockpitDashLight = new THREE.PointLight(0xa8dcff, 0, 4.5, 0);
  private cockpitRimLight = new THREE.PointLight(0xdce8ff, 0, 4.5, 0);
  private cockpitMuzzleLight = new THREE.PointLight(0xffffff, 0, 5.2, 1.5);
  private playerSaberLight = new THREE.PointLight(0xa84cff, 0, 8.8, 1.75);
  public readonly sharedPointLights: THREE.PointLight[] = [];
  private _ckLightTmp = new THREE.Vector3();
  private _ckSunDir = new THREE.Vector3(0.45, 0.72, 0.52);
  private _ckSunCol = new THREE.Color(0xfff1dc);
  private _ckSkyCol = new THREE.Color(0x7cb8ea);
  private _saberLightPos = new THREE.Vector3();

  /** Borrow one of the permanent scene-root pooled PointLights (Rule 1 compliant). */
  public borrowPointLight(slot = 0): THREE.PointLight {
    const n = this.sharedPointLights.length;
    if (n === 0) return this.cockpitMuzzleLight;
    return this.sharedPointLights[((slot % n) + n) % n];
  }

  /** Zero intensity on all pooled mission lights without toggling .visible or mutating scene graph. */
  public resetSharedPointLights(): void {
    for (let i = 0; i < this.sharedPointLights.length; i++) {
      this.sharedPointLights[i].intensity = 0;
    }
  }

  /**
   * Position the directional follow-sun onto a light-space texel grid around `focusPos`
   * so shadow edges stay rock-solid without crawling/shimmering, keeping `sun` inside [near, far].
   */
  public positionFollowSun(focusPos: THREE.Vector3, dirTowardSun: THREE.Vector3, dist = 240): void {
    const sun = this.world?.sun;
    if (!sun) return;
    _followSunDir.copy(dirTowardSun);
    const lenSq = _followSunDir.lengthSq();
    if (lenSq < 1e-6) _followSunDir.set(0.45, 0.72, -0.52).normalize();
    else if (Math.abs(lenSq - 1) > 1e-4) _followSunDir.divideScalar(Math.sqrt(lenSq));

    const refUp = Math.abs(_followSunDir.y) > 0.96 ? _altUpTmp : _worldUpTmp;
    _followSunRight.crossVectors(refUp, _followSunDir).normalize();
    _followSunUp.crossVectors(_followSunDir, _followSunRight).normalize();

    const sc = sun.shadow.camera;
    const frustumW = Math.max(20, sc.right - sc.left);
    const shadowMapW = Math.max(256, sun.shadow.mapSize.width || 1024);
    const texelSize = frustumW / shadowMapW;

    const u = Math.round(focusPos.dot(_followSunRight) / texelSize) * texelSize;
    const v = Math.round(focusPos.dot(_followSunUp) / texelSize) * texelSize;
    const w = focusPos.dot(_followSunDir);

    _followSunSnap
      .copy(_followSunRight)
      .multiplyScalar(u)
      .addScaledVector(_followSunUp, v)
      .addScaledVector(_followSunDir, w);

    const safeFar = Math.max(320, sc.far || 600);
    const safeDist = Math.min(dist, safeFar - 140);
    sun.target.position.copy(_followSunSnap);
    sun.position.copy(_followSunSnap).addScaledVector(_followSunDir, safeDist);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
  }

  /** Mutate the single permanent THREE.FogExp2 in-place (zero fog-type WebGL2 shader recompiles). */
  public setSceneFog(color: THREE.Color | number, density: number): void {
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (!fog) return;
    if (typeof color === 'number') fog.color.setHex(color);
    else fog.color.copy(color);
    fog.density = Math.max(0.000001, density);
  }

  public getSceneFogState(): { color: number; density: number } {
    const fog = this.scene.fog as THREE.FogExp2 | null;
    return fog ? { color: fog.color.getHex(), density: fog.density } : { color: 0xbcd3e6, density: 0.00045 };
  }

  constructor(canvas: HTMLCanvasElement, prebuiltTerrain?: Terrain, sharedAudio?: Audio, preferLowMem = false) {
    this.audio = sharedAudio ?? new Audio();
    this.input = new Input(canvas);
    const lowMemCtx = preferLowMem || this.input.isMobile;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !lowMemCtx,
      powerPreference: lowMemCtx ? 'default' : 'high-performance',
      stencil: false,
    });
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.hud?.toast('GPU memory low - Ultra-Lite mode recommended', '#ff9966');
    });
    this.detectWebGLGpuAdapter();
    this.smallScreen = isSmallScreen();
    this.fps = this.targetFps;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowMemCtx ? 1.05 : 1.25));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = !this.input.isMobile;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 38000);
    this.camera2 = new THREE.PerspectiveCamera(70, innerWidth / Math.max(1, innerHeight * 0.5), 0.1, 38000);
    this.cinematic = new CinematicFX(this.renderer, this.scene, this.camera, this.input.isMobile || this.smallScreen);
    this.initGraphicsMode();
    window.addEventListener('resize', () => {
      const prevSmall = this.smallScreen;
      this.smallScreen = isSmallScreen();
      this.renderer.setSize(innerWidth, innerHeight);
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
      this.camera2.aspect = innerWidth / Math.max(1, innerHeight * 0.5);
      this.camera2.updateProjectionMatrix();
      this.cinematic.resize(innerWidth, innerHeight);
      if (prevSmall !== this.smallScreen) {
        this.fps = this.targetFps;
        this.perfGraceT = Math.max(this.perfGraceT, 2.0);
        this.applyPerfTier();
      } else if (this.isMobileGraphics) {
        const maxMob = this.computeMobileMaxPixelRatio(this.perfTier < 0);
        const curPr = this.perfTier < 0 ? this.ultraLowDrsRatio : this.mobileDrsRatio;
        if (curPr > maxMob) {
          if (this.perfTier < 0) this.ultraLowDrsRatio = maxMob;
          else this.mobileDrsRatio = maxMob;
          this.cinematic.setDynamicPixelRatio(maxMob);
        }
      }
    });

    // Initialize single permanent THREE.FogExp2 ONCE at boot (never replace or null out -> zero fog shader recompiles!)
    this.scene.fog = new THREE.FogExp2(0xbcd3e6, 0.00045);

    this.terrain = prebuiltTerrain ?? new Terrain();
    this.phys = new Physics(this.terrain);
    this.world = new WorldBuilder(this.scene, this.phys, this.terrain, this.input.isMobile).build();
    this.world.sun.target.userData.isLightTarget = true;
    const poolCount = this.input.isMobile ? 2 : 4;
    for (let i = 0; i < poolCount; i++) {
      const pl = new THREE.PointLight(0xffffff, 0, 95, 1.5);
      pl.userData.isSharedPoolLight = true;
      this.sharedPointLights.push(pl);
    }
    this.scene.add(
      this.cockpitDashLight,
      this.cockpitRimLight,
      this.cockpitMuzzleLight,
      this.playerSaberLight,
      ...this.sharedPointLights,
    );
    // Snapshot Meridian Isle surface meshes ONLY (ALWAYS exempt all Lights & light targets so NUM_*_LIGHTS never changes!)
    this.islandObjects = this.scene.children.filter(
      (c) => !(c as THREE.Light).isLight && !c.userData?.isLightTarget && c !== this.world.sun.target && c !== this.world.sky,
    );
    this.scene.updateMatrixWorld(true);
    this.sunOffset.copy(this.world.sun.position).normalize().multiplyScalar(250);
    this.sunDirUnit.copy(this.sunOffset).normalize();
    this.cam = new CameraRig(this.camera, this.phys);
    this.cam.sphericalBodiesProvider = () => this.activeSphericalBodies;
    this.cam2 = new CameraRig(this.camera2, this.phys);
    this.cam2.sphericalBodiesProvider = () => this.activeSphericalBodies;
    this.vr = new VRManager(this);
    this.fx = new FX(this.scene);
    this.bolts = new Bolts(
      this.scene,
      (x, z) => this.phys.floorAt(x, z),
      (pos) => this.isPointBelowGround(pos),
    );
    this.scorch = new ScorchMarks(this.scene);
    this.hyperspace = new HyperspaceTunnelFX(this);
    this.debris = new HullDebrisField(this);
    this.crashes = new StarshipCrashSystem(this);
    this.hud = new HUD(this, this.terrain);
    this.workbench = new SaberWorkbench(this.renderer, this.audio, () => this.scene.environment, () => this.isMobileGraphics);
    this.player = new Player(this);
    this.skate = new Skate(this);
    // Meridian Island Base: repulsorlift Speeder Bikes & Podracers only (no modern cars)
    this.hovers.push(new SpeederBike(this, SPAWNS.speeder.x, SPAWNS.speeder.z, SPAWNS.speeder.yaw));
    this.hovers.push(new SpeederBike(this, SPAWNS.outpostSpeeder.x, SPAWNS.outpostSpeeder.z, SPAWNS.outpostSpeeder.yaw, '74-Z Outpost Speeder'));
    this.hovers.push(new Podracer(this, SPAWNS.podracer.x, SPAWNS.podracer.z, SPAWNS.podracer.yaw));
    const sebulbaPod = new Podracer(this, SPAWNS.podracerSebulba.x, SPAWNS.podracerSebulba.z, SPAWNS.podracerSebulba.yaw);
    sebulbaPod.setVariant('sebulba');
    this.hovers.push(sebulbaPod);
    this.ships.push(new Ship(this, SPAWNS.ship.x, SPAWNS.ship.z, SPAWNS.ship.yaw, 'starfighter'));
    this.ships.push(new Ship(this, SPAWNS.awing.x, SPAWNS.awing.z, SPAWNS.awing.yaw, 'awing'));
    this.ships.push(new Ship(this, SPAWNS.tieInterceptor.x, SPAWNS.tieInterceptor.z, SPAWNS.tieInterceptor.yaw, 'tie_interceptor'));
    this.ships.push(new Ship(this, SPAWNS.ywing.x, SPAWNS.ywing.z, SPAWNS.ywing.yaw, 'ywing'));
    this.ships.push(new Ship(this, SPAWNS.tieBomber.x, SPAWNS.tieBomber.z, SPAWNS.tieBomber.yaw, 'tie_bomber'));
    this.ships.push(new Ship(this, SPAWNS.ship.x - 16, SPAWNS.ship.z + 22, -Math.PI * 0.25, 'arc170'));
    // Playable Clone Wars Jedi Starfighters parked on the Adelphi Flight Deck apron
    this.ships.push(new Ship(this, -452, 322, Math.PI * 0.75, 'delta7b'));
    this.ships.push(new Ship(this, -455, 284, Math.PI * 0.75, 'eta2_yoda'));
    // Clone Wars era playable starfighters (parked off-island/hidden until Starship Assault Clone Wars era!)
    const cwVWing = new Ship(this, SPAWNS.awing.x + 14, SPAWNS.awing.z + 10, SPAWNS.awing.yaw, 'vwing');
    const cwVulture = new Ship(this, SPAWNS.tieInterceptor.x + 14, SPAWNS.tieInterceptor.z + 10, SPAWNS.tieInterceptor.yaw, 'vulture');
    const cwTriDroid = new Ship(this, SPAWNS.tieInterceptor.x + 26, SPAWNS.tieInterceptor.z + 14, SPAWNS.tieInterceptor.yaw, 'tridroid');
    const cwFirespray = new Ship(this, SPAWNS.tieBomber.x + 14, SPAWNS.tieBomber.z + 10, SPAWNS.tieBomber.yaw, 'firespray');
    cwVWing.group.visible = cwVulture.group.visible = cwTriDroid.group.visible = cwFirespray.group.visible = false;
    this.ships.push(cwVWing, cwVulture, cwTriDroid, cwFirespray);
    this.enemies = new EnemyManager(this);
    this.space = new SpaceSector(this);
    this.phys.hangarFloorHook = (x, z, fromY) => {
      if (this.assault?.active || this.campaign?.active || this.nonnah?.active || this.sullust?.active || this.corellia?.active || this.kile2?.active || this.rogue?.active || this.scarifBattle?.active || this.jediStarfighter?.active || this.podrace?.active || !this.space?.group.visible) return null;
      const sp = this.space as unknown as { hangarFloorAt?: (x: number, z: number, fromY: number) => number | null };
      return sp?.hangarFloorAt?.(x, z, fromY) ?? null;
    };
    this.order66 = new Order66Mission(this);
    this.order66.onComplete = () => this.onMissionComplete?.();
    this.campaign = new EscapeOrderCampaign(this);
    this.campaign.onComplete = () => this.onMissionComplete?.();
    this.nonnah = new NonnahMission(this);
    this.sullust = new SullustMission(this);
    this.sullust.onComplete = () => this.onMissionComplete?.();
    this.corellia = new CorelliaMission(this);
    this.kile2 = new Kile2Mission(this);
    this.rogue = new RogueCampaignMode(this);
    this.scarifBattle = new ScarifBattleMission(this);
    this.scarifBattle.onComplete = () => this.onMissionComplete?.();
    this.jediStarfighter = new JediStarfighterMission(this);
    this.jediStarfighter.onComplete = () => this.onMissionComplete?.();
    this.republicCommando = new RepublicCommandoMission(this);
    this.republicCommando.onComplete = () => this.onMissionComplete?.();
    this.assault = new StarshipAssaultMode(this);
    this.assault.onMatchEnd = (st) => this.onAssaultEnd?.(st);
    this.podrace = new TatooinePodraceMode(this);
    this.podrace.onRaceFinish = (st) => this.onPodraceFinish?.(st);
    this.coruscantCity = new CoruscantSpeederMode(this);
    this.applyPerfTier();
    this.player.place(SPAWNS.player.x, SPAWNS.player.z, SPAWNS.player.yaw);
    this.player.respawnPoint.set(SPAWNS.player.x, 0, SPAWNS.player.z);
    this.research.log('session_start', { condition: this.research.condition, mobile: this.input.isMobile });
  }

  /** Phased async startup that reports progress to the loading bar without freezing the UI. */
  static async create(
    canvas: HTMLCanvasElement,
    onProgress?: (pct: number, label: string) => void,
    sharedAudio?: Audio,
    preferLowMem = false,
  ): Promise<Game> {
    const yieldFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    onProgress?.(32, 'Preparing terrain...');
    await yieldFrame();
    const terrain = await Terrain.createAsync((ratio, label) => {
      onProgress?.(32 + Math.round(ratio * 34), label);
    });
    onProgress?.(70, 'Initializing world systems...');
    await yieldFrame();
    const game = new Game(canvas, terrain, sharedAudio, preferLowMem);
    if (!preferLowMem) {
      onProgress?.(92, 'Compiling shaders...');
      await yieldFrame();
      game.renderer.compile(game.scene, game.camera);
    }
    onProgress?.(100, 'Ready');
    await yieldFrame();
    return game;
  }

  hitStop(dur: number) { this.hitStopT = Math.max(this.hitStopT, dur); }

  /** Trigger Ghost of Tsushima combat time dilation (Perfect Parry, Perfect Dodge, Heavenly Strike, Zanshin). */
  triggerSlowMo(dur: number, scale = 0.24) {
    if (dur <= 0) return;
    if (this.slowMoT <= 0 || scale < this.slowMoScale) {
      this.slowMoScale = Math.max(0.14, Math.min(0.85, scale));
    }
    this.slowMoT = Math.max(this.slowMoT, dur);
  }

  isSlowMoActive(): boolean {
    return this.slowMoT > 0 || (this.player?.mode === 'foot' && this.player.stanceWheelOpen);
  }

  private detectWebGLGpuAdapter() {
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const raw = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
        : String(gl.getParameter(gl.RENDERER) || '');
      const parsed = formatGpuAdapterLabel(raw);
      this.gpuAdapterName = parsed.label;
      this.isIntegratedOrSoftwareGpu = parsed.isIntegratedOrSoftware;
    } catch {
      this.gpuAdapterName = 'WebGL2 Hardware GPU';
      this.isIntegratedOrSoftwareGpu = false;
    }
  }

  get isUltraLowGraphics(): boolean {
    return this.graphicsMode === 'ultra_low' || this.perfTier < 0;
  }

  get isMobileGraphics(): boolean {
    return this.graphicsMode === 'ultra_low' || this.graphicsMode === 'mobile' || this.perfTier <= 0;
  }

  get isPcHighGraphics(): boolean {
    return this.graphicsMode === 'pc' || (!this.input.isMobile && this.perfTier === 3);
  }

  get isQualityGraphics(): boolean {
    return this.graphicsMode === 'quality' || this.perfTier >= 4 || this.isPcHighGraphics;
  }

  private defaultGraphicsMode(): GraphicsMode {
    if (this.input.isMobile || this.smallScreen) return 'mobile';
    return 'pc';
  }

  private tierForMode(mode: GraphicsMode): number {
    if (mode === 'ultra_low') return -1;
    if (mode === 'mobile') return 0;
    if (mode === 'performance') return 1;
    if (mode === 'pc') return 3;
    if (mode === 'quality') return 4;
    return this.input.isMobile || this.smallScreen ? 0 : 3;
  }

  private initGraphicsMode() {
    let saved: string | null = null;
    try { saved = localStorage.getItem('eo42_gfx_mode_v3'); } catch {}
    if (
      saved === 'ultra_low' ||
      saved === 'mobile' ||
      saved === 'performance' ||
      saved === 'pc' ||
      saved === 'quality' ||
      saved === 'auto'
    ) {
      this.graphicsMode = saved;
    } else {
      this.graphicsMode = this.defaultGraphicsMode();
    }
    setFotgUltraLowMode(this.graphicsMode === 'ultra_low');
    this.perfTier = this.tierForMode(this.graphicsMode);
    setPbrQualityTier(this.isMobileGraphics || this.input.isMobile, this.isUltraLowGraphics);
    this.applyPerfTier();
  }

  setGraphicsMode(mode: GraphicsMode) {
    const prevMobile = this.isMobileGraphics;
    const prevUltra = this.isUltraLowGraphics;
    this.graphicsMode = mode;
    setFotgUltraLowMode(mode === 'ultra_low');
    if (mode === 'ultra_low') {
      clearEnvKitCache();
      clearPodracerCache();
    }
    try { localStorage.setItem('eo42_gfx_mode_v3', mode); } catch {}
    this.lowFpsSec = 0;
    this.highFpsSec = 0;
    this.ultraLowDrsRatio = 1.05;
    this.mobileDrsRatio = 1.08;
    this.mobileDrsLowSec = 0;
    this.mobileDrsHighSec = 0;
    this.mobileDrsCooldownT = 0;
    this.mobileShadowLowSec = 0;
    this.mobileShadowsAutoDisabled = false;
    this.pcDrsScale = 1.0;
    this.pcDrsLowSec = 0;
    this.pcDrsHighSec = 0;
    this.pcDrsCooldownT = 0;
    this.perfTier = this.tierForMode(mode);
    setPbrQualityTier(this.isMobileGraphics || this.input.isMobile, this.isUltraLowGraphics);
    this.applyPerfTier();
    if (prevMobile !== this.isMobileGraphics || prevUltra !== this.isUltraLowGraphics) {
      (this.assault as unknown as { onGraphicsTierChanged?: (rebuildModels: boolean) => void })?.onGraphicsTierChanged?.(true);
    } else {
      (this.assault as unknown as { onGraphicsTierChanged?: (rebuildModels: boolean) => void })?.onGraphicsTierChanged?.(false);
    }
  }

  cycleGraphicsMode(): GraphicsMode {
    const order: GraphicsMode[] = ['ultra_low', 'mobile', 'performance', 'auto', 'pc', 'quality'];
    const next = order[(order.indexOf(this.graphicsMode) + 1) % order.length];
    this.setGraphicsMode(next);
    return next;
  }

  private applySceneAnisotropy(aniso: number) {
    if (this.appliedAniso === aniso) return;
    this.appliedAniso = aniso;
    applyFotgTextureAnisotropy(aniso);
    applyTerrainTextureAnisotropy(aniso);
    const seen = new Set<THREE.Texture>();
    const touch = (t: THREE.Texture | null | undefined) => {
      if (!t || typeof t !== 'object' || !(t as THREE.Texture).isTexture || seen.has(t)) return;
      seen.add(t);
      if (t.anisotropy !== aniso) {
        t.anisotropy = aniso;
        t.needsUpdate = true;
      }
    };
    this.scene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const sm = mat as THREE.MeshStandardMaterial;
        if (!sm) continue;
        touch(sm.map);
        touch(sm.normalMap);
        touch(sm.bumpMap);
        touch(sm.roughnessMap);
        touch(sm.metalnessMap);
        touch(sm.emissiveMap);
      }
    });
  }

  private computeMobileMaxPixelRatio(ultraLow: boolean): number {
    const dpr = window.devicePixelRatio || 1;
    const cssPixels = Math.max(320 * 200, innerWidth * innerHeight);
    const pixelBudget = ultraLow ? 980_000 : 1_100_000;
    const budgetCap = Math.sqrt(pixelBudget / cssPixels);
    const tierMax = ultraLow ? 1.25 : 1.35;
    return Math.max(0.82, Math.min(dpr, tierMax, budgetCap));
  }

  private computePcBasePixelRatio(): number {
    const dpr = window.devicePixelRatio || 1;
    const cssPixels = Math.max(320 * 200, innerWidth * innerHeight);
    const prBudgetPc = Math.sqrt(2_500_000 / cssPixels);
    return this.input.isMobile
      ? Math.min(dpr, 1.15)
      : Math.min(Math.max(dpr, 1.0), 1.20, Math.max(0.86, prBudgetPc));
  }

  private computeUltraBasePixelRatio(): number {
    const dpr = window.devicePixelRatio || 1;
    const cssPixels = Math.max(320 * 200, innerWidth * innerHeight);
    const prBudgetUltra = Math.sqrt(3_200_000 / cssPixels);
    return this.input.isMobile
      ? Math.min(Math.max(dpr, 1.0), 1.15)
      : Math.min(Math.max(dpr, 1.0), 1.35, Math.max(0.92, prBudgetUltra));
  }

  private applyShadowResolution(res: number) {
    const sun = this.world?.sun;
    if (!sun || this.appliedShadowRes === res) return;
    this.appliedShadowRes = res;
    sun.shadow.mapSize.set(res, res);
    if (sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
  }

  applyPerfTier() {
    const dpr = window.devicePixelRatio || 1;
    const isAirMode = !!(this.assault?.active || this.nonnah?.active || this.sullust?.active || this.corellia?.active || this.kile2?.active || this.rogue?.active || this.scarifBattle?.active || this.jediStarfighter?.active);
    const isGroundShadowScene = !isAirMode && !this.coruscantCity?.active && !this.podrace?.active;
    const maxHwAniso = Math.min(16, this.renderer.capabilities.getMaxAnisotropy?.() || 4);
    const useCompactEnv = this.perfTier <= 0 || this.input.isMobile || this.smallScreen;
    let targetPR = dpr;
    let allowBloom = true;
    let photoreal = false;
    let pcMsaa = false;
    let envEnabled = true;
    let shadows = true;
    let shadowRes = 2048;
    let shadowType: THREE.ShadowMapType = THREE.PCFShadowMap;
    let targetAniso = Math.min(4, maxHwAniso);

    if (this.perfTier >= 4) {
      // Ultra Cinema PC Mode: HalfFloat HDR + 0.4x Bilateral GTAO + Contact Shadows + 35mm Panavision Anamorphic Grade
      targetPR = this.computeUltraBasePixelRatio() * this.pcDrsScale;
      allowBloom = true;
      photoreal = true;
      pcMsaa = false;
      envEnabled = true;
      shadows = true;
      shadowRes = 2048;
      shadowType = THREE.PCFSoftShadowMap;
      targetAniso = maxHwAniso;
    } else if (this.perfTier === 3) {
      // PC High (Native Crisp Resolution + Hardware 4x MSAA + Brushed Metal HDR IBL + Panavision Kodak 2383 Grade)
      const basePcPr = this.computePcBasePixelRatio();
      targetPR = basePcPr * this.pcDrsScale;
      allowBloom = true;
      photoreal = false;
      pcMsaa = !this.input.isMobile && !this.smallScreen;
      envEnabled = true;
      shadows = !isAirMode || (!this.input.isMobile && !this.smallScreen);
      shadowRes = this.input.isMobile || this.smallScreen ? 1024 : 2048;
      shadowType = THREE.PCFShadowMap;
      targetAniso = maxHwAniso;
    } else if (this.perfTier === 2) {
      targetPR = Math.min(dpr, 1.05);
      allowBloom = !this.input.isMobile && !this.smallScreen;
      photoreal = false;
      pcMsaa = false;
      envEnabled = true;
      shadows = !isAirMode;
      shadowRes = 1024;
      shadowType = THREE.PCFShadowMap;
      targetAniso = Math.min(4, maxHwAniso);
    } else if (this.perfTier === 1) {
      // Performance Mode: Fast 60 FPS HD with clean PBR reflections, no shadows or post-bloom
      targetPR = Math.min(dpr, 1.25);
      allowBloom = false;
      photoreal = false;
      pcMsaa = false;
      envEnabled = true;
      shadows = false;
      shadowRes = 1024;
      shadowType = THREE.PCFShadowMap;
      targetAniso = Math.min(4, maxHwAniso);
    } else if (this.perfTier < 0) {
      // Lite PBR (Low-RAM Phone / 30 FPS): Crisp 0.82..1.25 DPR + lightweight PBR + compact 256x128 IBL + 1024px ground shadows + 4x aniso
      const maxUltraPr = this.computeMobileMaxPixelRatio(true);
      this.ultraLowDrsRatio = Math.max(0.82, Math.min(maxUltraPr, this.ultraLowDrsRatio));
      targetPR = this.ultraLowDrsRatio;
      allowBloom = false;
      photoreal = false;
      pcMsaa = false;
      envEnabled = true;
      shadows = isGroundShadowScene && !this.mobileShadowsAutoDisabled;
      shadowRes = 1024;
      shadowType = THREE.PCFShadowMap;
      targetAniso = Math.min(4, maxHwAniso);
    } else {
      // Mobile PBR (30 FPS Small Screen): Crisp 0.82..1.35 DPR (~1.1M px budget) + lightweight PBR + compact IBL + 1024px ground shadows + 4x aniso
      const maxMobPr = this.computeMobileMaxPixelRatio(false);
      this.mobileDrsRatio = Math.max(0.82, Math.min(maxMobPr, this.mobileDrsRatio));
      targetPR = this.mobileDrsRatio;
      allowBloom = false;
      photoreal = false;
      pcMsaa = false;
      envEnabled = true;
      shadows = isGroundShadowScene && !this.mobileShadowsAutoDisabled;
      shadowRes = 1024;
      shadowType = THREE.PCFShadowMap;
      targetAniso = Math.min(4, maxHwAniso);
    }

    this.cinematic.setQuality(targetPR, allowBloom, photoreal, envEnabled, pcMsaa, useCompactEnv);
    this.renderer.toneMappingExposure = photoreal || pcMsaa ? 1.04 : this.perfTier <= 0 ? 1.02 : 0.98;

    // Keep lightweight PBR with metallic sheen on mobile, standard PBR on mid tiers, and full Aztec detail on PC/Quality
    syncSceneMaterialTier(this.scene, this.perfTier <= 0 ? 'mobile' : photoreal || pcMsaa ? 'quality' : 'standard');

    // Enable subtle selective HDR bloom even in Open World & Order 66 when in PC High or Ultra Quality mode
    const inDedicatedBloomMode = !!(this.assault?.active || this.campaign?.active || this.nonnah?.active || this.sullust?.active || this.corellia?.active || this.kile2?.active || this.rogue?.active || this.scarifBattle?.active || this.jediStarfighter?.active || this.republicCommando?.active || this.podrace?.active || this.coruscantCity?.active);
    if (!inDedicatedBloomMode) {
      if (photoreal || pcMsaa) {
        this.cinematic.setBloom(true, this.order66?.active ? 0.32 : 0.22, 0.36, 1.12);
      } else {
        this.cinematic.setBloom(false);
      }
    }

    if (shadows) {
      this.applyShadowResolution(shadowRes);
    }
    if (this.renderer.shadowMap.type !== shadowType) {
      this.renderer.shadowMap.type = shadowType;
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (this.world) {
      this.applySceneAnisotropy(targetAniso);
    }

    // Keep generous far clip on mobile ground maps (~8200m) and full orbital clip in space/spherical modes
    const deepSpace = !!(
      this.isInSphericalMode() ||
      this.coruscantCity?.active ||
      this.campaign?.active ||
      (this.assault?.active &&
        this.assault.mapId !== 'hoth' &&
        this.assault.mapId !== 'geonosis' &&
        this.assault.mapId !== 'kamino') ||
      (this.rogue?.active && this.rogue.isOrbital()) ||
      (!this.assault?.active && !this.nonnah?.active && !this.corellia?.active && !this.kile2?.active && !this.rogue?.active && !this.scarifBattle?.active && !this.podrace?.active && !this.order66?.active && this.space?.group?.visible)
    );
    const wantFar =
      this.perfTier <= 0
        ? deepSpace
          ? 30000
          : 8200
        : 38000;
    if (this.camera.far !== wantFar) {
      this.camera.far = wantFar;
      this.camera.updateProjectionMatrix();
    }
    if (this.camera2 && this.camera2.far !== wantFar) {
      this.camera2.far = wantFar;
      this.camera2.updateProjectionMatrix();
    }

    (this.enemies as unknown as { syncGraphicsTier?: () => void })?.syncGraphicsTier?.();
    (this.order66 as unknown as { syncGraphicsTier?: () => void })?.syncGraphicsTier?.();
    (this.nonnah as unknown as { syncGraphicsTier?: () => void })?.syncGraphicsTier?.();
    (this.podrace as unknown as { syncGraphicsTier?: () => void })?.syncGraphicsTier?.();
    (this.hud?.lensFx as unknown as { resize?: () => void })?.resize?.();
  }

  private updateAdaptivePerf(rawDt: number) {
    if (!this.isRunning || rawDt <= 0.002) return;
    // Pause DRS low-FPS counters during slow-mo or hitStop (AGENTS Rule 2)
    if (this.isSlowMoActive() || this.hitStopT > 0) return;
    // Post-load / post-unpause grace window: skip ALL DRS & auto-tier switches while pipeline settles
    if (this.perfGraceT > 0) {
      this.perfGraceT = Math.max(0, this.perfGraceT - Math.min(rawDt, 0.1));
      this.mobileDrsLowSec = 0;
      this.mobileDrsHighSec = 0;
      this.mobileDrsCooldownT = 0;
      this.mobileShadowLowSec = 0;
      this.pcDrsLowSec = 0;
      this.pcDrsHighSec = 0;
      this.pcDrsCooldownT = 0;
      this.lowFpsSec = 0;
      this.highFpsSec = 0;
      return;
    }
    // Ignore isolated single-frame spikes (> 160ms, e.g. alt-tab / OS hitch) so they cannot trigger DRS stutter loops
    if (rawDt > 0.16) return;
    const instFps = Math.min(240, 1 / rawDt);
    const emaAlpha = 1 - Math.exp(-rawDt * 4.5);
    this.fps += (instFps - this.fps) * emaAlpha;

    // Measure performance strictly against the active screen-size FPS target (30 FPS small / 60 FPS large)
    const target = this.targetFps;
    const drsDownFps = target <= 30 ? 26.0 : 51.0;
    const drsUpFps = target <= 30 ? 29.0 : 57.0;
    const shadowDropFps = target <= 30 ? 25.0 : 44.0;

    // Graceful auto-disable of lightweight mobile ground sun shadows if sustained FPS drops below threshold
    if (this.perfTier <= 0 && this.renderer.shadowMap.enabled && !this.mobileShadowsAutoDisabled) {
      if (this.fps < shadowDropFps) {
        this.mobileShadowLowSec += rawDt;
        if (this.mobileShadowLowSec >= 2.5) {
          this.mobileShadowLowSec = 0;
          this.mobileShadowsAutoDisabled = true;
          this.renderer.shadowMap.enabled = false;
          this.renderer.shadowMap.needsUpdate = true;
        }
      } else {
        this.mobileShadowLowSec = Math.max(0, this.mobileShadowLowSec - rawDt * 0.5);
      }
    }

    // Smooth Dynamic Resolution Scaling (DRS) in Lite PBR & Mobile PBR modes (0.82..1.25/1.35 capped by ~1.1M px budget)
    if (this.perfTier <= 0) {
      if (this.mobileDrsCooldownT > 0) {
        this.mobileDrsCooldownT = Math.max(0, this.mobileDrsCooldownT - rawDt);
        this.mobileDrsLowSec = 0;
        this.mobileDrsHighSec = 0;
      } else {
        const isUltra = this.perfTier < 0;
        const maxPr = this.computeMobileMaxPixelRatio(isUltra);
        const curPr = isUltra ? this.ultraLowDrsRatio : this.mobileDrsRatio;
        if (this.fps < drsDownFps && curPr > 0.82) {
          this.mobileDrsLowSec += rawDt;
          this.mobileDrsHighSec = 0;
          if (this.mobileDrsLowSec >= 2.2) {
            this.mobileDrsLowSec = 0;
            const nextPr = Math.max(0.82, +(curPr - 0.05).toFixed(2));
            if (isUltra) this.ultraLowDrsRatio = nextPr;
            else this.mobileDrsRatio = nextPr;
            this.mobileDrsCooldownT = 3.0;
            this.cinematic.setDynamicPixelRatio(nextPr);
          }
        } else if (this.fps > drsUpFps && curPr < maxPr - 0.01) {
          this.mobileDrsHighSec += rawDt;
          this.mobileDrsLowSec = 0;
          if (this.mobileDrsHighSec >= 4.0) {
            this.mobileDrsHighSec = 0;
            const nextPr = Math.min(maxPr, +(curPr + 0.05).toFixed(2));
            if (isUltra) this.ultraLowDrsRatio = nextPr;
            else this.mobileDrsRatio = nextPr;
            this.mobileDrsCooldownT = 3.5;
            this.cinematic.setDynamicPixelRatio(nextPr);
          }
        } else {
          this.mobileDrsLowSec = Math.max(0, this.mobileDrsLowSec - rawDt * 0.5);
          this.mobileDrsHighSec = Math.max(0, this.mobileDrsHighSec - rawDt * 0.5);
        }
      }
    }

    // Smooth PC / Quality Dynamic Resolution Guardrail (0.78..1.00) with 10s cooldown so MSAA/GTAO FBOs never ping-pong
    if (!this.smallScreen && !this.input.isMobile && (this.graphicsMode === 'pc' || this.graphicsMode === 'quality' || this.perfTier >= 3)) {
      if (this.pcDrsCooldownT > 0) {
        this.pcDrsCooldownT = Math.max(0, this.pcDrsCooldownT - rawDt);
        this.pcDrsLowSec = 0;
        this.pcDrsHighSec = 0;
      } else {
        const basePr = this.perfTier >= 4 ? this.computeUltraBasePixelRatio() : this.computePcBasePixelRatio();
        if (this.fps < drsDownFps && this.pcDrsScale > 0.78) {
          this.pcDrsLowSec += rawDt;
          this.pcDrsHighSec = 0;
          if (this.pcDrsLowSec >= 3.0) {
            this.pcDrsLowSec = 0;
            this.pcDrsScale = Math.max(0.78, +(this.pcDrsScale - 0.06).toFixed(2));
            this.pcDrsCooldownT = 10.0;
            this.cinematic.setDynamicPixelRatio(basePr * this.pcDrsScale);
          }
        } else if (this.fps > drsUpFps && this.pcDrsScale < 1.0) {
          this.pcDrsHighSec += rawDt;
          this.pcDrsLowSec = 0;
          if (this.pcDrsHighSec >= 9.0) {
            this.pcDrsHighSec = 0;
            this.pcDrsScale = Math.min(1.0, +(this.pcDrsScale + 0.06).toFixed(2));
            this.pcDrsCooldownT = 10.0;
            this.cinematic.setDynamicPixelRatio(basePr * this.pcDrsScale);
          }
        } else {
          this.pcDrsLowSec = Math.max(0, this.pcDrsLowSec - rawDt * 0.5);
          this.pcDrsHighSec = Math.max(0, this.pcDrsHighSec - rawDt * 0.5);
        }
      }
    }

    // Respect explicit user presets (Quality stays photorealistic, Mobile stays crisp 30fps PBR, Performance stays fixed)
    if (this.graphicsMode !== 'auto') return;

    const maxTier = this.input.isMobile || this.smallScreen ? 1 : 3;
    const dropThreshold = target <= 30 ? 23.0 : 46.0;
    const riseThreshold = target <= 30 ? 29.1 : 57.0;

    if (this.fps < dropThreshold && this.perfTier > 0) {
      this.lowFpsSec += rawDt;
      this.highFpsSec = 0;
      if (this.lowFpsSec >= 2.2) {
        this.lowFpsSec = 0;
        const prevMob = this.isMobileGraphics;
        this.perfTier = Math.max(0, this.perfTier - 1);
        this.applyPerfTier();
        if (prevMob !== this.isMobileGraphics) {
          (this.assault as unknown as { onGraphicsTierChanged?: (rebuildModels: boolean) => void })?.onGraphicsTierChanged?.(false);
        }
        if (!this.perfToastShown) {
          this.perfToastShown = true;
          this.hud?.toast('Adaptive performance active for smoother FPS', '#88e4ff');
        }
      }
    } else if (this.fps > riseThreshold && this.perfTier < maxTier) {
      this.highFpsSec += rawDt;
      this.lowFpsSec = 0;
      if (this.highFpsSec >= 5.5) {
        this.highFpsSec = 0;
        const prevMob = this.isMobileGraphics;
        this.perfTier = Math.min(maxTier, this.perfTier + 1);
        this.applyPerfTier();
        if (prevMob !== this.isMobileGraphics) {
          (this.assault as unknown as { onGraphicsTierChanged?: (rebuildModels: boolean) => void })?.onGraphicsTierChanged?.(false);
        }
      }
    } else {
      this.lowFpsSec = Math.max(0, this.lowFpsSec - rawDt * 0.5);
      this.highFpsSec = Math.max(0, this.highFpsSec - rawDt * 0.5);
    }
  }

  setPaused(p: boolean) {
    if (this.paused === p) return;
    this.paused = p;
    if (p) {
      closeDialogue(false);
      this.workbench?.close();
      const rcHud = document.getElementById('rcVisorHud');
      if (rcHud) rcHud.style.display = 'none';
      const sd = document.getElementById('stanceDiamond');
      if (sd) sd.style.display = 'none';
      const gh = document.getElementById('glintHud');
      if (gh) gh.style.display = 'none';
      this.input.exitLock();
      this.audio.engine(false, 0, 0);
      this.audio.hum(0, 0);
      this.audio.grind(false);
      this.audio?.shipEngine(false, 0, false);
      this.audio.speedForce(0);
      this.audio.skateRoll(0, false);
      this.audio.powerslide(0);
    } else {
      this.perfGraceT = 3.5;
      this.fps = this.targetFps;
      this.last = performance.now();
    }
    this.onPauseChange?.(p);
  }

  private envshotCam: { pos: THREE.Vector3; lookAt: THREE.Vector3 } | null = null;
  public envshotActive = false;
  public animbenchActive = false;
  get isRunning(): boolean {
    return this.started && !this.paused;
  }

  /**
   * Builds/enters a target mission behind the loading screen, preloads all active 3D cockpits,
   * Coruscant buildings, and rigged Clone Trooper skins, uploads GPU textures/shaders (including
   * 1st-person cockpit interiors so camera switches never hitch), and renders live warm-up frames.
   */
  async prepareAndVerifyMission(
    setupFn: () => void,
    onStep?: (pct: number, label: string) => void,
    preloadHint?: { mapId?: string; extraFotgKeys?: readonly FotgModelKey[] },
  ): Promise<void> {
    const yieldFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    this.mobileShadowsAutoDisabled = false;
    this.mobileShadowLowSec = 0;
    if (this.isUltraLowGraphics || (this.isMobileGraphics && (this.input.isMobile || this.smallScreen))) {
      evictFotgModelsExcept(getEssentialKeysForMap(preloadHint?.mapId ?? '', preloadHint?.extraFotgKeys));
      clearEnvKitCache();
      if (preloadHint?.mapId !== 'tatooine_podrace') {
        clearPodracerCache();
      }
    }
    if ((this.isMobileGraphics || this.isUltraLowGraphics) && preloadHint?.mapId) {
      onStep?.(70, 'Preloading map assets (Low-RAM)...');
      await yieldFrame();
      await preloadFotgForMap(preloadHint.mapId, true, preloadHint.extraFotgKeys);
    }
    onStep?.(72, 'Constructing mission geometry & squadrons...');
    await yieldFrame();
    this.resetSharedPointLights();
    setupFn();

    // 1. Pre-warm WebAudio context, waveshapers & noise/reverb impulse buffers behind loader (zero first-keypress stall)
    try {
      this.audio.init();
    } catch {}

    // 2. Await all mission-relevant async GLBs (starfighter cockpits, map fleets/walkers, Coruscant buildings, Clone Troopers)
    onStep?.(79, 'Preloading 3D cockpits & mission assets...');
    await yieldFrame();
    const activeShips: Ship[] = [];
    const addShipUnique = (s: Ship | null | undefined) => {
      if (s && !activeShips.includes(s)) activeShips.push(s);
    };
    addShipUnique(this.activeShip);
    addShipUnique(this.assault?.p2Ship);
    if (!this.isMobileGraphics && !this.campaign?.active && this.ships) {
      for (const s of this.ships) {
        if (s.group.visible) {
          addShipUnique(s);
          if (activeShips.length >= 2) break;
        }
      }
    }
    const skipCockpitPreload = this.isUltraLowGraphics && this.shipCamMode !== 'cockpit';
    const preloadTasks: Promise<unknown>[] = skipCockpitPreload
      ? []
      : activeShips.map((s) => s.preloadCockpit());
    if (this.coruscantCity?.active) {
      preloadTasks.push(this.coruscantCity.ensureAssetsReady());
    }
    if (this.republicCommando?.active) {
      preloadTasks.push(this.republicCommando.prepareAssetsAndRebuild(this.renderer));
    }
    if (this.campaign?.active) {
      preloadTasks.push(this.campaign.ensureAssetsReady());
    }
    if (this.assault?.active) {
      preloadTasks.push(
        Promise.all([
          preloadFotgForMap(this.assault.mapId, this.isMobileGraphics, preloadHint?.extraFotgKeys),
          preloadEnvKitsForMap(this.assault.mapId, this.isMobileGraphics, this.isUltraLowGraphics),
        ]).then(() => this.assault.ensurePendingModelsAttached()),
      );
    }
    if (this.corellia?.active) {
      preloadTasks.push(preloadFotgForMap('corellia', this.isMobileGraphics, preloadHint?.extraFotgKeys));
    }
    if (this.kile2?.active) {
      preloadTasks.push(
        Promise.all([
          preloadFotgForMap('kile2', this.isMobileGraphics, preloadHint?.extraFotgKeys),
          preloadEnvKitsForMap('kile2', this.isMobileGraphics, this.isUltraLowGraphics),
        ]).then(() => this.kile2?.ensurePendingEnvAttached()),
      );
    }
    if (this.rogue?.active) {
      preloadTasks.push(this.rogue.ensureAssetsReady());
    }
    if (this.scarifBattle?.active) {
      preloadTasks.push(this.scarifBattle.ensureAssetsReady());
    }
    if (this.nonnah?.active) {
      preloadTasks.push(
        Promise.all([
          preloadFotgForMap('nonnah', this.isMobileGraphics, preloadHint?.extraFotgKeys),
          preloadEnvKitsForMap('nonnah', this.isMobileGraphics, this.isUltraLowGraphics),
        ]).then(() => this.nonnah?.ensurePendingEnvAttached()),
      );
    }
    if (this.sullust?.active) {
      preloadTasks.push(
        Promise.all([
          preloadFotgForMap('sullust', this.isMobileGraphics, preloadHint?.extraFotgKeys),
          preloadEnvKitsForMap('sullust', this.isMobileGraphics, this.isUltraLowGraphics),
        ]).then(() => this.sullust?.ensurePendingEnvAttached()),
      );
    }
    if (this.jediStarfighter?.active) {
      preloadTasks.push(preloadFotgForMap('geonosis', this.isMobileGraphics, preloadHint?.extraFotgKeys));
    }
    if (this.podrace?.active) {
      preloadTasks.push(
        Promise.all([
          preloadFotgForMap('tatooine_podrace', this.isMobileGraphics, preloadHint?.extraFotgKeys),
          preloadPodracerAssets(this.isMobileGraphics),
          preloadTrackAssets(this.isMobileGraphics),
          preloadEnvKitsForMap('podrace', this.isMobileGraphics, this.isUltraLowGraphics),
        ]).then(() => this.podrace?.ensurePendingAssetsAttached()),
      );
    }
    if (!this.isMobileGraphics && !this.assault?.active && !this.podrace?.active && !this.campaign?.active) {
      preloadTasks.push(
        preloadPodracerAssets(this.isMobileGraphics),
        preloadEnvKitsForMap('tython', this.isMobileGraphics, this.isUltraLowGraphics),
      );
    }
    if (
      this.order66?.active ||
      (!this.assault?.active &&
        !this.campaign?.active &&
        !this.coruscantCity?.active &&
        !this.podrace?.active &&
        !this.nonnah?.active &&
        !this.sullust?.active &&
        !this.corellia?.active &&
        !this.kile2?.active &&
        !this.rogue?.active &&
        !this.scarifBattle?.active &&
        !this.jediStarfighter?.active &&
        !this.republicCommando?.active)
    ) {
      preloadTasks.push(this.enemies.ensureTrooperSkinsReady());
    }
    if (preloadTasks.length > 0) {
      await Promise.all(preloadTasks);
    }
    if (this.appliedAniso > 0) {
      applyFotgTextureAnisotropy(this.appliedAniso);
      applyTerrainTextureAnisotropy(this.appliedAniso);
    }

    // 3. Pre-warm shared weapon/ability/saber/Force textures & materials so first keypress never compiles shaders
    const prewarmVisSaved: { obj: THREE.Object3D; vis: boolean }[] = [];
    const prewarmObjs = [
      ...prewarmShipFx(this.renderer, this.scene),
      ...this.bolts.getPrewarmMeshes(),
      ...this.player.getPrewarmObjects(),
    ];
    for (const obj of prewarmObjs) {
      prewarmVisSaved.push({ obj, vis: obj.visible });
      obj.visible = true;
    }

    this.scene.updateMatrixWorld(true);

    // 2. Temporarily expose & GPU-upload all active cockpit meshes + textures so switching cameras to Cockpit never hitches!
    onStep?.(88, 'Compiling shaders & warming cockpit VRAM...');
    await yieldFrame();
    const warmTex = (root: THREE.Object3D | null | undefined) => {
      if (!root) return;
      root.traverseVisible((o) => {
        if (!(o as THREE.Mesh).isMesh) return;
        const mats = Array.isArray((o as THREE.Mesh).material)
          ? ((o as THREE.Mesh).material as THREE.Material[])
          : [(o as THREE.Mesh).material as THREE.Material];
        for (const m of mats) {
          const sm = m as THREE.MeshStandardMaterial;
          if (!sm) continue;
          for (const t of [sm.map, sm.normalMap, sm.roughnessMap, sm.metalnessMap, sm.emissiveMap, sm.aoMap, sm.bumpMap]) {
            if (t) this.renderer.initTexture(t);
          }
        }
      });
    };

    const savedCockpitStates: {
      root: THREE.Group;
      vis: boolean;
      pos: THREE.Vector3;
      quat: THREE.Quaternion;
    }[] = [];
    for (const sh of activeShips) {
      warmTex(sh.group);
      if (sh.cockpitRoot) {
        savedCockpitStates.push({
          root: sh.cockpitRoot,
          vis: sh.cockpitRoot.visible,
          pos: sh.cockpitRoot.position.clone(),
          quat: sh.cockpitRoot.quaternion.clone(),
        });
        sh.cockpitRoot.position.copy(this.camera.position);
        sh.cockpitRoot.quaternion.copy(this.camera.quaternion);
        sh.cockpitRoot.visible = true;
        warmTex(sh.cockpitRoot);
      }
    }

    // Force every active mission world group (maps, capital ships, terrain, skies) visible while compiling,
    // so the hyperspace tunnel mask on the first live frames can never defer shader compilation until
    // the exit flash (which caused a brief freeze right after spawning).
    const worldGroupCandidates: [THREE.Object3D | null | undefined, boolean][] = [
      [this.assault?.group, !!this.assault?.active],
      [this.campaign?.worldGroup, !!this.campaign?.active],
      [this.sullust?.worldGroup, !!this.sullust?.active],
      [this.jediStarfighter?.worldGroup, !!this.jediStarfighter?.active],
      [this.republicCommando?.worldGroup, !!this.republicCommando?.active],
      [this.nonnah?.group, !!this.nonnah?.active],
      [this.corellia?.group, !!this.corellia?.active],
      [this.kile2?.group, !!this.kile2?.active],
      [this.rogue?.group, !!this.rogue?.active],
      [this.scarifBattle?.group, !!this.scarifBattle?.active],
      [this.podrace?.group, !!this.podrace?.active],
      [this.coruscantCity?.group, !!this.coruscantCity?.active],
      [this.order66?.group, !!this.order66?.active],
      [this.space?.group, !!this.space?.inSpace],
    ];
    const savedWorldVis: { grp: THREE.Object3D; vis: boolean }[] = [];
    for (const [grp, ownerActive] of worldGroupCandidates) {
      if (!grp || (!ownerActive && !grp.visible)) continue;
      savedWorldVis.push({ grp, vis: grp.visible });
      grp.visible = true;
      if (!this.isUltraLowGraphics) {
        warmTex(grp);
      }
    }

    this.scene.updateMatrixWorld(true);
    if (this.isUltraLowGraphics) {
      await yieldFrame();
    }
    this.renderer.compile(this.scene, this.camera);
    // One unmasked warm-up frame behind the opaque loader: uploads geometry buffers & textures for the
    // whole map + capital fleet (and cockpit interiors) before hyperspace masking can hide them.
    if (this.renderer.shadowMap.enabled) this.renderer.shadowMap.needsUpdate = true;
    this.cinematic.render();
    for (const st of savedCockpitStates) {
      st.root.visible = st.vis;
      st.root.position.copy(st.pos);
      st.root.quaternion.copy(st.quat);
    }
    for (const sv of savedWorldVis) sv.grp.visible = sv.vis;
    for (const pw of prewarmVisSaved) pw.obj.visible = pw.vis;

    onStep?.(95, 'Verifying live simulation & frame render...');
    await yieldFrame();
    const warmDt = 1 / 60;
    const warmFrames = this.isUltraLowGraphics ? 1 : 2;
    for (let i = 0; i < warmFrames; i++) {
      this.update(warmDt);
      this.visuals(warmDt);
      // Keep warm-up frames unmasked even if the hyperspace tunnel already started during update()
      const rehidden: THREE.Object3D[] = [];
      for (const sv of savedWorldVis) {
        if (sv.vis && !sv.grp.visible) {
          sv.grp.visible = true;
          rehidden.push(sv.grp);
        }
      }
      this.syncSkyboxesToCamera(this.camera);
      if (this.renderer.shadowMap.enabled) this.renderer.shadowMap.needsUpdate = true;
      this.cinematic.render();
      for (const grp of rehidden) grp.visible = false;
    }
    const fp = this.focusPos();
    if (!Number.isFinite(fp.x) || !Number.isFinite(fp.y) || !Number.isFinite(fp.z)) {
      throw new Error('Mission verification failed: invalid player coordinates');
    }
    // Silence any engine/saber audio triggered during off-screen warm-up ticks while still in loader
    this.audio.engine(false, 0, 0);
    this.audio.hum(0, 0);
    this.audio.grind(false);
    this.audio?.shipEngine(false, 0, false);
    this.audio.speedForce(0);
    this.perfGraceT = 3.5;
    this.fps = this.targetFps;
    this.last = performance.now();

    onStep?.(100, 'Mission ready');
    await yieldFrame();
  }

  // ------------------------------------------------------------------ Story Campaign: Escape the Order (Acts I - III)
  startCampaign(useCheckpoint = false, forcedCp?: number) {
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.order66?.active) this.order66.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.setIslandVisible(false);
    for (const c of this.cars) c.group.visible = false;
    for (const hv of this.hovers) hv.group.visible = false;
    this.campaign.enter(useCheckpoint, forcedCp);
    this.cinematic.setEnvPreset(this.campaign.isTythonFreeFlight() ? 'default' : 'coruscant');
    this.cinematic.setBloom(true, this.isQualityGraphics ? 0.30 : 0.34, 0.38, 1.14);
    this.applyPerfTier();
    this.research.log('campaign_start', { useCheckpoint, forcedCp });
  }

  /** Jump straight into unlocked Planet Tython Free Roam (all Rebel ships, armor, lightsaber, temples, towns & patrols active). */
  startTythonFreeRoam() {
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.order66?.active) this.order66.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.setIslandVisible(false);
    for (const c of this.cars) c.group.visible = false;
    for (const hv of this.hovers) hv.group.visible = false;
    this.campaign.startTythonFreeRoam();
    this.cinematic.setEnvPreset('default');
    this.cinematic.setBloom(true, this.isQualityGraphics ? 0.30 : 0.34, 0.38, 1.14);
    this.applyPerfTier();
    this.research.log('tython_free_roam_start', {});
  }

  // ------------------------------------------------------------------ Map 2: Order 66 Story Mission
  startOrder66Mission(useCheckpoint = false) {
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    // Hide Meridian Isle surface geometry, cars, podracer, and non-ARC-170 starfighters
    this.setIslandVisible(false);
    for (const c of this.cars) c.group.visible = false;
    for (const hv of this.hovers) hv.group.visible = hv.kind === 'speeder';
    for (const s of this.ships) s.group.visible = s.variant === 'arc170';
    this.order66.enter(useCheckpoint);
    this.applyPerfTier();
    this.research.log('order66_start', { useCheckpoint });
  }

  setIslandVisible(vis: boolean) {
    for (const o of this.islandObjects) {
      if ((o as THREE.Light).isLight || o.userData?.isLightTarget) continue;
      o.visible = vis;
    }
    this.world.sky.visible = vis;
    this.world.setIslandLightsActive(vis);
    if (!vis) this.space?.zeroHangarLights();
  }

  startNonnah(variant: ShipVariant = 'starfighter') {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.nonnah.enter(variant);
    this.cinematic.setEnvPreset('scarif');
    this.cinematic.setBloom(true, 0.22, 0.38, 1.32);
    this.applyPerfTier();
    this.research.log('nonnah_start', { variant });
  }

  startCorelliaMission(variant: ShipVariant = 'starfighter') {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.corellia.enter(variant);
    this.cinematic.setEnvPreset('cloud_city');
    this.cinematic.setBloom(true, 0.24, 0.38, 1.34);
    this.applyPerfTier();
    this.research.log('corellia_start', { variant });
  }

  startKile2Mission(variant: ShipVariant = 'starfighter') {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.kile2.enter(variant);
    this.cinematic.setEnvPreset('tatooine');
    this.cinematic.setBloom(true, 0.22, 0.36, 1.38);
    this.applyPerfTier();
    this.research.log('kile2_start', { variant });
  }

  startRogueMission(missionId: RogueMissionId, variant?: ShipVariant) {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    const spec = getRogueMissionSpec(missionId);
    this.rogue.enter(missionId, variant ?? spec.defaultShip);
    this.cinematic.setEnvPreset(spec.envPreset);
    this.cinematic.setBloom(true, 0.24, 0.36, 1.36);
    this.applyPerfTier();
    this.research.log('rogue_start', { missionId, variant: variant ?? spec.defaultShip });
  }

  startScarifBattle(variant: ShipVariant = 'starfighter') {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.scarifBattle.enter(variant);
    this.cinematic.setEnvPreset('scarif');
    this.cinematic.setBloom(true, 0.24, 0.36, 1.38);
    this.applyPerfTier();
    this.research.log('scarif_battle_start', { variant });
  }

  startSullust(skipHangar = false, variant: ShipVariant = 'ywing') {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.sullust.enter(skipHangar, variant);
    this.cinematic.setEnvPreset(skipHangar ? 'sullust' : 'hangar');
    this.cinematic.setBloom(true, 0.24, 0.36, 1.42);
    this.applyPerfTier();
    this.research.log('sullust_start', { skipHangar, variant });
  }

  startJediStarfighter(skipHangar = false, variant: ShipVariant = 'delta7') {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.jediStarfighter.enter(skipHangar, variant);
    this.cinematic.setEnvPreset(skipHangar ? 'tatooine' : 'hangar');
    this.cinematic.setBloom(true, 0.24, 0.36, 1.42);
    this.applyPerfTier();
    this.research.log('jedi_starfighter_start', { skipHangar, variant });
  }

  startRepublicCommando() {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.setIslandVisible(false);
    for (const c of this.cars) c.group.visible = false;
    for (const hv of this.hovers) hv.group.visible = false;
    for (const s of this.ships) s.group.visible = false;
    this.player.avatar.setVisible(false);
    this.republicCommando.enter();
    this.cinematic.setEnvPreset('geonosis');
    this.cinematic.setBloom(true, 0.28, 0.36, 1.16);
    this.applyPerfTier();
    this.research.log('republic_commando_start', {});
  }

  startTatooinePodrace(
    podId: PodracerId = 'anakin',
    circuitId: PodraceCircuitId = 'boonta_eve',
    splitscreen = false,
    p2PodId?: PodracerId,
  ) {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    if (splitscreen && this.vr?.isActive()) void this.vr.exitVR();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.setIslandVisible(false);
    this.podrace.enter(podId, circuitId, splitscreen, p2PodId);
    this.cinematic.setEnvPreset(circuitId === 'malastare_100' ? 'default' : 'tatooine');
    this.cinematic.setBloom(true, 0.24, 0.35, 1.18);
    this.applyPerfTier();
    this.research.log('podrace_start', { podId, circuitId, splitscreen, p2PodId });
  }

  startCoruscantCity(modeKind: CoruscantModeKind = 'chase', speederId: AirspeederId = 'xj6') {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.podrace?.active) this.podrace.exit();
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.setIslandVisible(false);
    for (const c of this.cars) c.group.visible = false;
    for (const hv of this.hovers) hv.group.visible = false;
    for (const s of this.ships) s.group.visible = false;
    this.player.avatar.setVisible(false);
    this.coruscantCity.enter(modeKind, speederId);
    this.cinematic.setEnvPreset('coruscant');
    this.cinematic.setBloom(true, this.isQualityGraphics ? 0.42 : 0.36, 0.38, this.isQualityGraphics ? 1.02 : 1.12);
    this.applyPerfTier();
    this.research.log('coruscant_city_start', { modeKind, speederId });
  }

  // ------------------------------------------------------------------ Starship Assault Mode (Battlefront II style)
  startStarshipAssault(
    mapId: AssaultMapId,
    faction: AssaultFaction,
    variant: ShipVariant,
    era: AssaultEra = 'gcw',
    splitscreenMode: AssaultSplitscreenMode = 'off',
    p2Variant?: ShipVariant,
  ) {
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) this.campaign.exit();
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) this.republicCommando.exit();
    if (this.podrace?.active) this.podrace.exit();
    if (this.coruscantCity?.active) this.coruscantCity.exit();
    if (splitscreenMode !== 'off' && this.vr?.isActive()) void this.vr.exitVR();
    this.forceFoot();
    this.scorch.clear();
    this.crashes.clear();
    this.hud.toggleMap(false);
    this.setIslandVisible(false);
    for (const c of this.cars) c.group.visible = false;
    for (const hv of this.hovers) hv.group.visible = false;
    this.assault.enter(mapId, faction, variant, era, splitscreenMode, p2Variant);
    this.cinematic.setEnvPreset(mapId);
    // Battlefront 2015 selective HDR bloom (high threshold so sunlit armor <= 1.0 stays crisp while HDR turbines/lasers > 1.8 bloom!)
    const qBloom = this.isQualityGraphics;
    const bloomStrength =
      mapId === 'coruscant' || mapId === 'lucrehulk_dock' || mapId === 'endor_executor' ? (qBloom ? 0.24 : 0.44) :
      mapId === 'kamino' || mapId === 'naboo' ? (qBloom ? 0.24 : 0.40) :
      mapId === 'death_star' ? (qBloom ? 0.22 : 0.28) :
      mapId === 'hoth' ? (qBloom ? 0.18 : 0.22) :
      mapId === 'cloud_city' ? (qBloom ? 0.20 : 0.24) : (qBloom ? 0.22 : 0.26);
    const bloomThresh = qBloom
      ? (mapId === 'hoth' ? 1.68 : mapId === 'scarif' || mapId === 'cloud_city' ? 1.62 : 1.58)
      : (mapId === 'hoth' ? 1.50 : mapId === 'scarif' || mapId === 'cloud_city' ? 1.44 : mapId === 'death_star' ? 1.38 : 1.32);
    this.cinematic.setBloom(true, bloomStrength, 0.38, bloomThresh);
    this.applyPerfTier();
    this.research.log('assault_start', { mapId, faction, variant, era, splitscreenMode, p2Variant });
  }

  exitStarshipAssault(restoreMeridian = true) {
    if (!this.assault?.active) return;
    this.forceFoot();
    this.scorch.clear();
    this.crashes.clear();
    this.assault.exit();
    this.cinematic.setEnvPreset('default');
    this.cinematic.setBloom(false);
    if (restoreMeridian) {
      this.setIslandVisible(true);
    this.resetSharedPointLights();
      for (const c of this.cars) c.group.visible = true;
      for (const hv of this.hovers) hv.group.visible = true;
      const islandShips = new Set<string>(['starfighter', 'awing', 'tie_interceptor', 'ywing', 'tie_bomber', 'arc170']);
      for (const s of this.ships) {
        const keep = islandShips.has(s.variant);
        s.group.visible = keep;
        if (keep) s.resetHome();
      }
      this.applyPerfTier();
      this.player.place(SPAWNS.player.x, SPAWNS.player.z, SPAWNS.player.yaw);
      this.player.respawnPoint.set(SPAWNS.player.x, 0, SPAWNS.player.z);
    }
  }

  returnToMeridianIsle(silent = false) {
    if (this.assault?.active) this.exitStarshipAssault(false);
    if (this.nonnah?.active) this.nonnah.exit();
    if (this.sullust?.active) this.sullust.exit();
    if (this.corellia?.active) this.corellia.exit();
    if (this.kile2?.active) this.kile2.exit();
    if (this.rogue?.active) this.rogue.exit();
    if (this.scarifBattle?.active) this.scarifBattle.exit();
    if (this.jediStarfighter?.active) this.jediStarfighter.exit();
    if (this.republicCommando?.active) {
      this.republicCommando.exit();
      this.cinematic.setEnvPreset('default');
      this.cinematic.setBloom(false);
    }
    if (this.podrace?.active) {
      this.podrace.exit();
      this.cinematic.setEnvPreset('default');
      this.cinematic.setBloom(false);
    }
    if (this.coruscantCity?.active) {
      this.coruscantCity.exit();
      this.cinematic.setEnvPreset('default');
      this.cinematic.setBloom(false);
    }
    this.forceFoot();
    this.scorch.clear();
    this.debris.clear();
    this.crashes.clear();
    if (this.order66?.active) this.order66.exit();
    if (this.campaign?.active) {
      this.campaign.exit();
      this.cinematic.setEnvPreset('default');
      this.cinematic.setBloom(false);
    }
    this.setIslandVisible(true);
    this.resetSharedPointLights();
    for (const c of this.cars) c.group.visible = true;
    this.hovers.forEach((hv, idx) => {
      hv.group.visible = true;
      if (hv.kind === 'speeder') {
        const sp = idx === 0 ? SPAWNS.speeder : SPAWNS.outpostSpeeder;
        hv.reset(sp.x, sp.z, sp.yaw);
      }
    });
    const islandShips = new Set<string>(['starfighter', 'awing', 'tie_interceptor', 'ywing', 'tie_bomber', 'arc170']);
    for (const s of this.ships) {
      const keep = islandShips.has(s.variant);
      s.group.visible = keep;
      if (keep) s.resetHome();
    }
    this.applyPerfTier();
    this.player.place(SPAWNS.player.x, SPAWNS.player.z, SPAWNS.player.yaw);
    this.player.respawnPoint.set(SPAWNS.player.x, 0, SPAWNS.player.z);
    if (!silent) {
      this.hud.toast('Returned to Meridian Isle', '#9fd8ff');
    }
    this.research.log('order66_exit', {});
  }

  // ------------------------------------------------------------------ debug spawn & fast-travel
  /** Spawn (relocate) a GT3 car, starfighter, speeder bike or podracer right next to the player. */
  spawnNear(kind: SpawnKind) {
    if (this.assault?.active || this.campaign?.active || this.podrace?.active || this.nonnah?.active || this.sullust?.active || this.corellia?.active || this.kile2?.active || this.jediStarfighter?.active || this.republicCommando?.active) {
      this.hud.toast('Vehicle spawner disabled during active event', '#ffb060');
      return;
    }
    if (this.order66?.active && kind !== 'speeder' && kind !== 'arc170') {
      this.hud.toast('Only Speeder Bike & ARC-170 are available in Order 66!', '#ffb060');
      return;
    }
    const yaw = this.cam.yaw;
    const fp = this.focusPos().clone();
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);
    const btn = this.input.usingGamepad ? 'Y' : 'F';

    // Put player on foot if currently inside the vehicle being respawned
    const isShipKind = kind === 'ship' || kind === 'awing' || kind === 'tie_interceptor' || kind === 'ywing' || kind === 'tie_bomber' || kind === 'arc170' || kind === 'vulture' || kind === 'tridroid';
    if (this.player.mode === 'ship' && isShipKind) this.forceFoot();
    if (this.player.mode === 'car' && kind === 'car') this.forceFoot();
    if (this.player.mode === 'hover' && (kind === 'speeder' || kind === 'podracer')) this.forceFoot();

    if (kind === 'car') {
      // Modern cars removed from Meridian Island; spawn a 74-Z Speeder Bike instead if ever invoked
      const craft = this.hovers.find((h) => h.kind === 'speeder');
      if (!craft) return;
      craft.reset(fp.x + fx * 5.0 + rx * 2, fp.z + fz * 5.0 + rz * 2, yaw);
      this.fx.burst(craft.pos.clone().setY(craft.pos.y + 1.2), 0x5ff0ff, 35, 6, { life: 0.45 });
      this.hud.toast(`${craft.name} spawned nearby - press ${btn} to ride`, '#5ff0ff');
    } else if (isShipKind) {
      const variant: ShipVariant = kind === 'ship' ? 'starfighter' : kind;
      const targetShip = this.ships.find((s) => s.variant === variant) ?? this.ships[0];
      targetShip.group.visible = true;
      targetShip.placeLanded(fp.x + fx * 12.5, fp.z + fz * 12.5, yaw, fp.y + 12);
      const col = variant === 'awing' ? 0xff6060 : variant === 'ywing' ? 0xffc838 : variant === 'arc170' || variant === 'tridroid' ? 0xff5440 : (variant === 'tie_interceptor' || variant === 'tie_bomber') ? 0x52ff72 : 0x70d8ff;
      const hexStr = variant === 'awing' ? '#ff8080' : variant === 'ywing' ? '#ffd860' : variant === 'arc170' || variant === 'tridroid' ? '#ff8a68' : (variant === 'tie_interceptor' || variant === 'tie_bomber') ? '#70ff88' : '#70d8ff';
      this.fx.burst(targetShip.pos.clone(), col, 40, 7, { life: 0.5, gravity: 0 });
      this.hud.toast(`${targetShip.name} spawned nearby - press ${btn} to board`, hexStr);
    } else {
      const craft = this.hovers.find((h) => h.kind === kind);
      if (!craft) return;
      const dist = kind === 'podracer' ? 9.5 : 5.0;
      craft.reset(fp.x + fx * dist + rx * 2, fp.z + fz * dist + rz * 2, yaw);
      this.fx.burst(craft.pos.clone().setY(craft.pos.y + 1.2), kind === 'podracer' ? 0xff60f0 : 0x5ff0ff, 35, 6, { life: 0.45 });
      this.hud.toast(`${craft.name} spawned nearby - press ${btn} to ride`, kind === 'podracer' ? '#ff80ff' : '#5ff0ff');
    }
    this.research.log('debug_spawn', { kind });
  }

  teleportTo(zone: TeleportZone) {
    if (zone === 'space') {
      this.launchToSpace();
      return;
    }
    this.forceFoot();
    const targets: Record<Exclude<TeleportZone, 'space'>, [number, number, number, string]> = {
      garrison: [78, 326, Math.PI * 0.42, 'Garrison & Walker Bay'],
      circuit: [305, 58, Math.PI, 'Meridian Podrace Canyon'],
      skyport: [SPAWNS.ship.x + 15, SPAWNS.ship.z + 8, Math.PI * 1.4, 'Adelphi Flight Deck'],
      temple: [TEMPLE.x, TEMPLE.z + 55, Math.PI, 'Ancient Jedi Temple'],
    };
    const [x, z, yaw, label] = targets[zone];
    this.player.place(x, z, yaw);
    this.hud.toast(`Teleported to ${label}`, '#9fd8ff');
    this.research.log('debug_teleport', { zone });
  }

  /** Fast-travel directly to any clicked world coordinate (from Minimap or Full Map). */
  fastTravelTo(rawX: number, rawZ: number) {
    const x = THREE.MathUtils.clamp(rawX, -WORLD_HALF + 40, WORLD_HALF - 40);
    const z = THREE.MathUtils.clamp(rawZ, -WORLD_HALF + 40, WORLD_HALF - 40);
    const mode = this.player.mode;
    const g = this.phys.ground(x, z, 600);
    if (mode === 'ship' && this.activeShip) {
      const s = this.activeShip;
      if (s.state === 'flying') {
        s.pos.set(x, Math.max(s.pos.y, Math.max(g.h, WATER_LEVEL) + 65), z);
        s.sync();
      } else {
        s.placeLanded(x, z, this.focusYaw());
        s.occupied = true;
      }
    } else if (mode === 'car' && this.activeCar) {
      const car = this.activeCar;
      car.reset(x, z, car.yaw);
      car.occupied = true;
    } else if (mode === 'hover' && this.activeHover) {
      const hv = this.activeHover;
      hv.reset(x, z, hv.yaw);
      hv.occupied = true;
    } else if (mode === 'skate') {
      this.skate.pos.set(x, Math.max(g.h, WATER_LEVEL + 0.5), z);
      this.skate.vel.set(0, 0, 0);
      this.skate.grounded = true;
      this.skate.grind = null;
      this.skate.trick = null;
      this.player.pos.copy(this.skate.pos);
    } else {
      this.player.place(x, z, this.player.yaw);
    }
    this.fx.burst(this.focusPos().clone().add(new THREE.Vector3(0, 1.2, 0)), 0x5ff0ff, 26, 5.5, { life: 0.4, gravity: 0 });
    this.hud.toast(`Fast-traveled to (${Math.round(x)}, ${Math.round(z)})`, '#9fd8ff');
    this.research.log('map_fast_travel', { x: Math.round(x), z: Math.round(z), mode });
  }

  /** Jump straight into Meridian Orbit in your current (or default) starfighter facing the Star Destroyer battle! */
  launchToSpace() {
    const s = this.activeShip ?? this.ships[0];
    if (this.player.mode !== 'ship') {
      this.forceFoot();
      this.activeShip = s;
      s.occupied = true;
      this.player.avatar.saber.on = false;
      this.setMode('ship');
    }
    // Position heading north-west straight toward the Star Destroyer & Fleet Battle at ORBIT_Y!
    const spYaw = Math.PI + 0.16;
    s.placeFlying(80, ORBIT_Y - 15, 290, spYaw, 95);
    this.player.pos.copy(s.pos);
    this.cam.resetUp();
    this.camera.position.set(80 - Math.sin(spYaw) * 16, ORBIT_Y - 10.8, 290 - Math.cos(spYaw) * 16);
    this.camera.lookAt(80 + Math.sin(spYaw) * 40, ORBIT_Y - 15, 290 + Math.cos(spYaw) * 40);
    this.space.updateEnvironment(s.altitude, 0, s.speed, 0);
    this.hyperspace?.trigger(1.08, 0.72);
    this.hud.toast('Meridian Orbit - Capital Fleet Battle', '#7fd8ff');
    this.research.log('launch_to_space', { ship: s.variant });
  }

  // ------------------------------------------------------------------ helpers
  focusPos(): THREE.Vector3 {
    if (this.coruscantCity?.active) return this.coruscantCity.pos;
    if (this.republicCommando?.active) return this.republicCommando.pos;
    switch (this.player.mode) {
      case 'skate': return this.skate.pos;
      case 'car': return this.activeCar!.pos;
      case 'hover': return this.activeHover!.pos;
      case 'ship': return this.ship.pos;
      default: return this.player.pos;
    }
  }

  focusYaw(): number {
    if (this.republicCommando?.active) return this.republicCommando.yaw;
    switch (this.player.mode) {
      case 'skate': return Math.atan2(this.skate.heading.x, this.skate.heading.z);
      case 'car': return this.activeCar!.yaw;
      case 'hover': return this.activeHover!.yaw;
      case 'ship': { const f = this.ship.forward; return Math.atan2(f.x, f.z); }
      default: return this.player.yaw;
    }
  }

  private nearestCar(maxD: number): Car | null {
    if (this.order66?.active) return null;
    let best: Car | null = null, bd = maxD;
    for (const c of this.cars) {
      if (!c.group.visible) continue;
      const d = c.pos.distanceTo(this.player.pos);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  private nearestHover(maxD: number): HoverCraft | null {
    let best: HoverCraft | null = null, bd = maxD;
    for (const h of this.hovers) {
      if (!h.group.visible) continue;
      if (this.order66?.active && h.kind === 'podracer') continue;
      const reach = h.kind === 'podracer' ? maxD + 3 : maxD;
      const d = h.pos.distanceTo(this.player.pos);
      if (d < reach && d < bd + 3) { bd = d; best = h; }
    }
    return best;
  }

  private nearestShip(maxD = 10): Ship | null {
    let best: Ship | null = null, bd = maxD;
    for (const s of this.ships) {
      if (!s.group.visible || s.state !== 'landed') continue;
      const d = s.pos.distanceTo(this.player.pos);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  private nearestHangarPad(maxD = 9.5) {
    if (!this.space?.hangarPads) return null;
    let best = null as (typeof this.space.hangarPads)[number] | null;
    let bd = maxD;
    for (const spot of this.space.hangarPads) {
      if (spot.taken || !spot.mesh.visible) continue;
      const d = spot.pos.distanceTo(this.player.pos);
      if (d < bd) { bd = d; best = spot; }
    }
    return best;
  }

  private isMeridianFootSandbox(): boolean {
    return (
      !this.order66?.active &&
      !this.campaign?.active &&
      !this.assault?.active &&
      !this.nonnah?.active &&
      !this.sullust?.active &&
      !this.corellia?.active &&
      !this.kile2?.active &&
      !this.jediStarfighter?.active &&
      !this.republicCommando?.active &&
      !this.podrace?.active &&
      !this.coruscantCity?.active &&
      !this.space?.inSpace
    );
  }

  private isNearWorkbench(): boolean {
    if (!this.isMeridianFootSandbox() || !this.world?.workbenchPos) return false;
    return this.world.workbenchPos.distanceTo(this.player.pos) < 4.5;
  }

  private isNearHolocron(): boolean {
    if (!this.isMeridianFootSandbox() || !this.world?.holocronSpots) return false;
    for (let i = 0; i < this.world.holocronSpots.length; i++) {
      if (this.world.holocronSpots[i].distanceTo(this.player.pos) < 4.5) return true;
    }
    return false;
  }

  private setShowcaseHudHidden(hidden: boolean): void {
    const hudEl = document.getElementById('hud');
    if (hudEl) hudEl.classList.toggle('showcase-hidden', hidden);
    const touchEl = document.getElementById('touchUI');
    if (touchEl) touchEl.classList.toggle('showcase-hidden', hidden);
    const sd = document.getElementById('stanceDiamond');
    if (hidden && sd) sd.style.display = 'none';
    const gh = document.getElementById('glintHud');
    if (hidden && gh) gh.style.display = 'none';
    const rcHud = document.getElementById('rcVisorHud');
    if (hidden && rcHud) rcHud.style.display = 'none';
  }

  public openSaberWorkbench(onClose?: () => void): void {
    this.input.lockSuppressed = true;
    this.input.exitLock();
    this.setShowcaseHudHidden(true);
    this.workbench.open({
      onApply: (cfg) => this.player.applySaberConfig(cfg),
      onClose: () => {
        this.input.lockSuppressed = false;
        this.setShowcaseHudHidden(false);
        if (!this.started) {
          this.renderer.domElement.classList.remove('activeScene');
        }
        onClose?.();
      },
    });
  }

  public closeSaberWorkbench(): void {
    this.workbench.close();
    this.input.lockSuppressed = false;
    this.setShowcaseHudHidden(false);
  }

  public openHolocronDialogue(): void {
    this.input.exitLock();
    const sd = document.getElementById('stanceDiamond');
    if (sd) sd.style.display = 'none';
    const gh = document.getElementById('glintHud');
    if (gh) gh.style.display = 'none';
    openDialogue(MERIDIAN_HOLOCRON_DIALOGUE, this.audio);
  }

  /** True if player on foot is right beside a boardable vehicle, ship, workbench, holocron, or hangar faction fighter. */
  hasNearbyInteractable(): boolean {
    if (this.player.mode !== 'foot') return false;
    return !!(
      this.isNearWorkbench() ||
      this.isNearHolocron() ||
      this.nearestHover(4.5) ||
      this.nearestCar(4.5) ||
      this.nearestShip(10) ||
      this.nearestHangarPad(9.5)
    );
  }

  interactPrompt(): string {
    const p = this.player;
    const gp = this.input.usingGamepad;
    const btnEnter = gp ? 'Y' : 'F';
    const btnLift = gp ? 'A / RT' : 'Space';
    if (p.dead) return 'You were defeated - respawning...';
    if (this.campaign?.active) {
      const campPrompt = this.campaign.getCustomInteractPrompt();
      if (campPrompt) return campPrompt;
    }
    switch (p.mode) {
      case 'foot': {
        if (this.isNearWorkbench()) return `[<b>${btnEnter}</b>] Lightsaber Workbench`;
        if (this.isNearHolocron()) return `[<b>${btnEnter}</b>] Inspect Ancient Holocron`;
        const hover = this.nearestHover(4.5);
        if (hover) return `Press <b>${btnEnter}</b> to ride ${hover.name}`;
        if (this.nearestCar(4.5)) return `Press <b>${btnEnter}</b> to drive`;
        const ship = this.nearestShip(10);
        if (ship) return `Press <b>${btnEnter}</b> to board ${ship.name}`;
        const pad = this.nearestHangarPad(9.5);
        if (pad) {
          const shipObj = this.ships.find((s) => s.variant === pad.variant);
          return `Press <b>${btnEnter}</b> to board ${pad.faction === 'empire' ? 'Imperial' : 'Alliance'} ${shipObj?.name ?? pad.variant}`;
        }
        return '';
      }
      case 'car': return this.activeCar!.speed < 4 ? `Press <b>${btnEnter}</b> to get out` : '';
      case 'hover': {
        if (this.campaign?.isNearTythonPodraceStart()) return `[<b>${btnEnter}</b>] Start Tython Podrace Challenge`;
        return (!this.podrace?.active && this.activeHover!.speed < 8) ? `Press <b>${btnEnter}</b> to dismount` : '';
      }
      case 'ship': {
        const nabooHangar = !!(this.assault?.active && this.assault.mapId === 'naboo');
        if (!nabooHangar && (this.assault?.active || this.nonnah?.active || this.sullust?.active || this.corellia?.active || this.kile2?.active || this.jediStarfighter?.active)) return '';
        if (this.ship.state === 'landed') return `<b>${btnLift}</b> lift off | <b>${btnEnter}</b> get out`;
        const hg = nabooHangar ? this.assault.getHangarAt(this.ship.pos) : this.space?.getHangarAt(this.ship.pos);
        if (this.ship.state === 'flying' && hg && this.ship.speed < 96) {
          return `Press <b>${btnEnter}</b> to land in ${hg.shipName}`;
        }
        if (!nabooHangar && this.ship.state === 'flying' && this.ship.speed < 90 && this.ship.altitude < 45) return `Press <b>${btnEnter}</b> to land`;
        return '';
      }
      case 'skate': return this.skate.bail > 0 ? 'Bail!' : '';
    }
  }

  private setMode(m: Player['mode']) {
    const from = this.player.mode;
    this.player.mode = m;
    this.player.lockTarget = null;
    if (m !== 'foot') this.player.clearFlashVisuals();
    this.research.log('mode_change', { from, to: m });
    this.cam.resetUp();
    this.camera.fov = 70; this.camera.updateProjectionMatrix();
  }

  forceFoot() {
    const p = this.player;
    if (p.mode === 'skate') this.skate.exit();
    if (p.mode === 'car' && this.activeCar) { this.activeCar.occupied = false; p.pos.copy(this.activeCar.pos); this.activeCar = null; }
    if (p.mode === 'hover' && this.activeHover) {
      const hv = this.activeHover;
      hv.occupied = false;
      this.activeHover = null;
      if (this.isInSphericalMode()) {
        const dom = resolveDominantSphericalBody(hv.pos, this.activeSphericalBodies);
        if (dom) {
          const side = _v.crossVectors(hv.up, hv.forward).normalize();
          const outDir = _a.copy(hv.pos).addScaledVector(side, 2.8).sub(dom.body.center).normalize();
          p.placeOnSphere(dom.body, outDir, hv.yaw);
        }
      } else {
        p.place(hv.pos.x + 2.5, hv.pos.z, hv.yaw);
      }
    }
    if (p.mode === 'ship' && this.activeShip) {
      this.hyperspace?.cancel();
      const s = this.activeShip;
      s.occupied = false;
      this.activeShip = null;
      if (this.isInSphericalMode()) {
        const dom = resolveDominantSphericalBody(s.pos, this.activeSphericalBodies);
        if (dom) {
          const side = _v.crossVectors(dom.up, s.forward).normalize();
          const outDir = _a.copy(s.pos).addScaledVector(side, 6.5).sub(dom.body.center).normalize();
          p.placeOnSphere(dom.body, outDir, p.yaw);
        }
      } else {
        p.place(s.pos.x + 8, s.pos.z + 6, p.yaw);
      }
    }
    if (!this.isInSphericalMode()) p.avatar.root.quaternion.identity();
    p.avatar.body.position.set(0, 0, 0);
    p.avatar.body.rotation.set(0, 0, 0);
    this.setMode('foot');
  }

  private handleInteract() {
    const inp = this.input, p = this.player;
    if (p.dead) return;
    const f = inp.pressed('KeyF') || inp.padPressed(PAD.Y);
    const b = inp.pressed('KeyB') || inp.padPressed(PAD.DOWN);
    switch (p.mode) {
      case 'foot': {
        if (f) {
          if (this.isNearWorkbench()) {
            this.openSaberWorkbench();
            return;
          }
          if (this.isNearHolocron()) {
            this.openHolocronDialogue();
            return;
          }
          const hover = this.nearestHover(4.5);
          if (hover) {
            this.activeHover = hover; hover.occupied = true; hover.lap.idx = -1; hover.lap.active = false;
            p.avatar.saber.on = false;
            this.setMode('hover');
            this.hud.toast(
              inp.usingGamepad
                ? `${hover.name} - RT throttle | LT brake | LS steer | RB boost | Y exit`
                : `${hover.name} - W/S throttle/brake | A/D steer | Shift boost | F exit`,
              hover.kind === 'podracer' ? '#ff90ff' : '#70f0ff',
            );
            return;
          }
          const car = this.nearestCar(4.5);
          if (car) {
            this.activeCar = car; car.occupied = true; car.gear = 2; car.lap.idx = -1; car.lap.active = false;
            p.avatar.saber.on = false;
            this.setMode('car');
            this.hud.toast(
              inp.usingGamepad
                ? `${car.name} - RT gas | LT brake | LS steer | A handbrake | Y exit`
                : `${car.name} - W/S throttle & brake | A/D steer | F exit`,
            );
            return;
          }
          const ship = this.nearestShip(10);
          if (ship) {
            this.activeShip = ship; ship.occupied = true; p.avatar.saber.on = false;
            this.setMode('ship');
            this.hud.toast(inp.usingGamepad ? `${ship.name} - Press A to lift off` : `${ship.name} - Space to lift off`);
            return;
          }
          const pad = this.nearestHangarPad(9.5);
          if (pad) {
            const targetShip = this.ships.find((s) => s.variant === pad.variant) ?? this.ships[0];
            pad.taken = true;
            pad.mesh.visible = false;
            targetShip.placeLanded(pad.pos.x, pad.pos.z, pad.yaw, pad.pos.y + 8);
            targetShip.occupied = true;
            this.activeShip = targetShip;
            p.avatar.saber.on = false;
            this.setMode('ship');
            this.hud.toast(`${targetShip.name} ready in hangar - ${inp.usingGamepad ? 'A' : 'Space'} to launch`, '#70f0ff');
            return;
          }
        }
        // Skateboard removed from Meridian Island Base
        break;
      }
      case 'skate':
        if ((b || f) && this.skate.bail <= 0) { this.skate.exit(); this.setMode('foot'); }
        break;
      case 'car': {
        const car = this.activeCar!;
        if (f && car.speed < 4) {
          const lx = Math.cos(car.yaw), lz = -Math.sin(car.yaw);
          car.occupied = false;
          this.activeCar = null;
          p.place(car.pos.x + lx * 2.4, car.pos.z + lz * 2.4, car.yaw);
          this.setMode('foot');
        }
        break;
      }
      case 'hover': {
        if (this.podrace?.active) break;
        const craft = this.activeHover!;
        if (f && this.campaign?.isNearTythonPodraceStart()) {
          this.campaign.startTythonPodraceChallenge();
          return;
        }
        if (f && craft.speed < 8) {
          craft.occupied = false;
          this.activeHover = null;
          p.avatar.body.position.set(0, 0, 0);
          p.avatar.body.rotation.set(0, 0, 0);
          if (this.isInSphericalMode()) {
            const dom = resolveDominantSphericalBody(craft.pos, this.activeSphericalBodies);
            if (dom) {
              const side = _v.crossVectors(craft.up, craft.forward).normalize();
              const outDir = _a.copy(craft.pos).addScaledVector(side, 3.0).sub(dom.body.center).normalize();
              p.placeOnSphere(dom.body, outDir, craft.yaw);
            }
          } else {
            const lx = Math.cos(craft.yaw), lz = -Math.sin(craft.yaw);
            p.avatar.root.quaternion.identity();
            p.place(craft.pos.x + lx * 2.8, craft.pos.z + lz * 2.8, craft.yaw);
          }
          this.setMode('foot');
        }
        break;
      }
      case 'ship': {
        const nabooHangar = !!(this.assault?.active && this.assault.mapId === 'naboo');
        if (!nabooHangar && (this.assault?.active || this.nonnah?.active || this.sullust?.active || this.corellia?.active || this.kile2?.active || this.jediStarfighter?.active)) break;
        if (!f || !this.activeShip) break;
        const s = this.activeShip;
        if (s.state === 'landed') {
          const fw = s.forward;
          s.occupied = false;
          this.activeShip = null;
          if (this.isInSphericalMode()) {
            const dom = resolveDominantSphericalBody(s.pos, this.activeSphericalBodies);
            if (dom) {
              const side = _v.crossVectors(dom.up, fw);
              if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
              else side.normalize();
              const outDir = _a.copy(s.pos).addScaledVector(side, 6.5).sub(dom.body.center).normalize();
              p.placeOnSphere(dom.body, outDir, p.yaw);
            }
          } else {
            const lx = fw.z, lz = -fw.x;
            p.place(s.pos.x + lx * 6, s.pos.z + lz * 6, Math.atan2(fw.x, fw.z), s.pos.y + 4);
            if (nabooHangar) p.respawnPoint.copy(p.pos);
          }
          this.setMode('foot');
        } else if (nabooHangar || !this.campaign?.active || this.campaign.isTythonFreeFlight()) {
          s.tryLand();
        }
        break;
      }
    }
  }

  private isPointBelowGround(pos: THREE.Vector3): boolean {
    if (this.isInSphericalMode()) {
      const dom = resolveDominantSphericalBody(pos, this.activeSphericalBodies, _boltDomRes);
      return dom ? dom.dist < Math.max(dom.surfaceR, dom.walkableR, dom.body.oceanRadius) : false;
    }
    return pos.y < this.phys.floorAt(pos.x, pos.z, pos.y + 4);
  }

  // ------------------------------------------------------------------ combat resolution
  private boltCollide = (b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean => {
    const p = this.player;
    if (b.team === 'enemy') {
      if ((p.mode === 'foot' || p.mode === 'skate') && !p.dead && !p.isRolling) {
        if (p.mode === 'skate') {
          _a.copy(this.skate.pos).y += 0.25; _b.copy(this.skate.pos).y += 1.65;
        } else {
          p.capsule(_a, _b);
        }
        if (segSegDist(from, to, _a, _b) < 0.5) {
          const waterAuto = p.stance === 1 && p.blockHeld;
          const moon360 = p.stance === 3 && p.blockHeld;
          if (p.mode === 'foot' && p.isBlocking(from) && (waterAuto || moon360 || p.blockHeld || Math.random() < 0.78)) {
            const perfect = p.isPerfectParry() || p.isTimedParry();
            const pUp = p.upVec(_deflectUp);
            this.deflect(b, _deflectChest.copy(p.pos).addScaledVector(pUp, 1.25), p.blockHeld || waterAuto, waterAuto);
            p.onBlocked(perfect);
            this.campaign?.onPlayerDeflectedBolt(perfect);
            return false;
          }
          p.takeDamage(b.damage);
          this.fx.burst(to, 0xff6040, 12, 3.5, { life: 0.3 });
          return true;
        }
      } else if (p.mode === 'ship' && this.ship.state !== 'destroyed') {
        if (distPointSeg3(this.ship.pos, from, to).d < 4.5) {
          this.ship.damage(b.damage);
          this.fx.burst(to, 0x80d0ff, 14, 6, { life: 0.3, gravity: 0 });
          return true;
        }
      }
      return false;
    }
    if (this.assault?.active) {
      return this.assault.hitTestBolt(b, from, to);
    }
    if (this.nonnah?.active) {
      return this.nonnah.checkBoltHit(b, from, to);
    }
    if (this.sullust?.active) {
      return this.sullust.checkBoltHit(b, from, to);
    }
    if (this.corellia?.active) {
      return this.corellia.checkBoltHit(b, from, to);
    }
    if (this.kile2?.active) {
      return this.kile2.checkBoltHit(b, from, to);
    }
    if (this.rogue?.active) {
      return this.rogue.checkBoltHit(b, from, to);
    }
    if (this.scarifBattle?.active) {
      return this.scarifBattle.checkBoltHit(b, from, to);
    }
    if (this.jediStarfighter?.active) {
      return this.jediStarfighter.checkBoltHit(b, from, to);
    }
    if (this.campaign?.active && this.campaign.checkBoltHit(b, from, to)) {
      return true;
    }
    // Deflected / player bolts are blocked by grounded cover barriers!
    const props = (this.world as { forceProps?: { pos: THREE.Vector3; radius: number; held: boolean; thrown: boolean }[] }).forceProps;
    if (props && b.team === 'player') {
      for (const pr of props) {
        if (pr.held || pr.thrown) continue;
        if (distPointSeg3(pr.pos, from, to).d < pr.radius + 0.22) {
          this.fx.burst(to, 0xffe090, 10, 5.5, { life: 0.28 });
          (this.audio as unknown as { coverBlock?: (p?: THREE.Vector3) => void }).coverBlock?.(to);
          return true;
        }
      }
    }
    for (const e of this.enemies.ground) {
      if (!e.alive || e.pos.distanceToSquared(to) > 900) continue;
      // Crouched enemies behind cover are immune to deflected blaster bolts!
      const coverProp = b.deflected ? e.isProtectedByCover?.(p.pos) : null;
      if (coverProp && distPointSeg3(e.pos, from, to).d < 2.2) {
        this.fx.burst(coverProp.pos.clone().setY(coverProp.pos.y + 0.35), 0xffd080, 14, 6, { life: 0.32 });
        (this.audio as unknown as { coverBlock?: (p?: THREE.Vector3) => void }).coverBlock?.(coverProp.pos);
        return true;
      }
      e.capsule(_a, _b);
      if (segSegDist(from, to, _a, _b) < e.radius + 0.16) {
        if (e instanceof Duelist && e.canDeflect(from)) {
          const pUp = p.upVec(_deflectUp);
          const back = _deflectChest.copy(p.pos).addScaledVector(pUp, 1.2);
          b.vel.copy(back.sub(to).normalize().multiplyScalar(b.vel.length()));
          b.team = 'enemy';
          this.fx.burst(to, 0xfff2b0, 14, 5, { life: 0.25 });
          this.audio.deflect();
          return false;
        }
        e.damage(b.damage, from);
        this.fx.burst(to, 0xffa060, 16, 4.5, { life: 0.35 });
        return true;
      }
    }
    for (const f of this.enemies.fighters) {
      if (!f.alive) continue;
      if (distPointSeg3(f.pos, from, to).d < (b.kind === 'missile' ? 9.5 : 5.8)) {
        f.damage(b.damage, to, b.kind === 'missile');
        return true;
      }
    }
    if (this.space?.hitTestBolt(b, from, to)) return true;
    return false;
  };

  private _probeBolt: Bolt | null = null;
  private _probeA = new THREE.Vector3();
  private _probeB = new THREE.Vector3();

  private getProbeBolt(damage: number, asMissile = false): Bolt {
    if (!this._probeBolt) {
      const dummy = new THREE.Mesh();
      this._probeBolt = {
        mesh: dummy,
        core: dummy,
        tail: dummy,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(0, 0, 1),
        team: 'player',
        life: 1,
        damage,
        active: false,
        deflected: false,
        kind: 'laser',
        trailAcc: 0,
        trailColor: 0x70f0ff,
      };
    }
    this._probeBolt.team = 'player';
    this._probeBolt.damage = damage;
    this._probeBolt.kind = asMissile ? 'missile' : 'laser';
    return this._probeBolt;
  }

  /** Deal direct player-attributed damage to a world target position across any active combat mode. */
  damagePointFromPlayer(targetPos: THREE.Vector3, damage: number, asMissile = false): boolean {
    const probe = this.getProbeBolt(damage, asMissile);
    this._probeA.copy(targetPos).addScalar(-0.45);
    this._probeB.copy(targetPos).addScalar(0.45);
    probe.pos.copy(targetPos);
    return this.boltCollide(probe, this._probeA, this._probeB);
  }

  /**
   * Step-trace a continuous superlaser beam (B-Wing Composite Beam) from `from` along `dir` up to `maxLen`.
   * When `damage > 0`, applies native player-attributed damage on the first enemy/objective/surface hit.
   */
  tracePlayerBeam(
    from: THREE.Vector3,
    dir: THREE.Vector3,
    maxLen: number,
    damage: number,
    hitOut?: THREE.Vector3,
  ): { hit: boolean; length: number } {
    const steps = 14;
    const stepLen = maxLen / steps;
    const probe = damage > 0 ? this.getProbeBolt(damage, false) : null;
    for (let i = 0; i < steps; i++) {
      const d0 = i * stepLen;
      const d1 = (i + 1) * stepLen;
      this._probeA.copy(from).addScaledVector(dir, d0);
      this._probeB.copy(from).addScaledVector(dir, d1);
      if (probe) {
        probe.pos.copy(this._probeB);
        if (this.boltCollide(probe, this._probeA, this._probeB)) {
          if (hitOut) hitOut.copy(this._probeB);
          return { hit: true, length: (d0 + d1) * 0.5 };
        }
      }
      if (this.isPointBelowGround(this._probeB) || this.phys.insideOBB(this._probeB, 0.5)) {
        if (hitOut) hitOut.copy(this._probeB);
        return { hit: true, length: d1 };
      }
    }
    if (hitOut) hitOut.copy(from).addScaledVector(dir, maxLen);
    return { hit: false, length: maxLen };
  }

  /** Collect all live lockable enemy targets across whichever mode is active (for Force Lightning, Buzz-Droid DoT, and AoE blasts). */
  collectEnemyTargets(): { pos: THREE.Vector3; alive: boolean }[] {
    if (this.assault?.active) return this.assault.getEnemyTargets();
    if (this.jediStarfighter?.active) return this.jediStarfighter.getEnemyTargets();
    if (this.sullust?.active) return this.sullust.getEnemyTargets();
    if (this.nonnah?.active) return this.nonnah.getEnemyTargets();
    if (this.corellia?.active) return this.corellia.getEnemyTargets();
    if (this.kile2?.active) return this.kile2.getEnemyTargets();
    if (this.rogue?.active) return this.rogue.getEnemyTargets();
    if (this.scarifBattle?.active) return this.scarifBattle.getEnemyTargets();
    if (this.campaign?.active) {
      const spaceTgts = this.campaign.getEnemyTargets();
      if (spaceTgts.length > 0) return spaceTgts;
    }
    if (this.space?.inSpace) return this.space.targets.filter((t) => t.alive);
    const out: { pos: THREE.Vector3; alive: boolean }[] = [];
    for (const f of this.enemies.fighters) if (f.enabled && f.alive) out.push(f);
    for (const g of this.enemies.ground) if (g.alive) out.push(g);
    return out;
  }

  private deflect(b: Bolt, chest: THREE.Vector3, aimed: boolean, precisionWater = false) {
    const speed = b.vel.length() * (precisionWater ? 1.38 : 1.22);
    let dir: THREE.Vector3;
    if (precisionWater) {
      // Water Stance (Form III Soresu): razor-tight return-to-sender along incoming muzzle vector!
      const incomingBack = b.vel.clone().negate().normalize();
      let best: THREE.Vector3 | null = null, bestA = 0.72;
      for (const e of this.enemies.ground) {
        if (!e.alive) continue;
        const eUp = this.isInSphericalMode()
          ? (resolveDominantSphericalBody(e.pos, this.activeSphericalBodies, _boltDomRes)?.up ?? _deflectTargetUp.set(0, 1, 0))
          : _deflectTargetUp.set(0, 1, 0);
        _v.copy(e.pos).addScaledVector(eUp, e.kind === 'atst' ? 6.4 : 1.15).sub(chest);
        const a = incomingBack.angleTo(_v.clone().normalize());
        if (a < bestA && _v.length() < 75) { bestA = a; best = _v.clone(); }
      }
      dir = (best ?? incomingBack).normalize();
    } else if (aimed) {
      const cf = this.cam.forward(new THREE.Vector3());
      let best: THREE.Vector3 | null = null, bestA = 0.48;
      for (const e of this.enemies.ground) {
        if (!e.alive) continue;
        const eUp = this.isInSphericalMode()
          ? (resolveDominantSphericalBody(e.pos, this.activeSphericalBodies, _boltDomRes)?.up ?? _deflectTargetUp.set(0, 1, 0))
          : _deflectTargetUp.set(0, 1, 0);
        _v.copy(e.pos).addScaledVector(eUp, e.kind === 'atst' ? 6.4 : 1.15).sub(chest);
        const a = cf.angleTo(_v.clone().normalize());
        if (a < bestA && _v.length() < 65) { bestA = a; best = _v.clone(); }
      }
      dir = (best ?? cf).normalize();
    } else {
      dir = b.vel.clone().negate().normalize().add(new THREE.Vector3((Math.random() - 0.5) * 0.5, Math.random() * 0.25, (Math.random() - 0.5) * 0.5)).normalize();
    }
    b.vel.copy(dir).multiplyScalar(speed);
    b.pos.copy(chest).addScaledVector(dir, 0.95);
    b.team = 'player'; b.deflected = true; b.damage = precisionWater ? 44 : 32;
    this.fx.burst(b.pos, precisionWater ? 0x88f4ff : 0xfff2b0, 18, 6, { life: 0.28 });
    this.fx.flash(b.pos, 0x80f0ff, 0.55, 0.1);
    this.hud.flare('#90f2ff', 0.42, 0.5, 0.5, 0.22);
    this.audio.deflect();
    this.research.log('bolt_deflected', { aimed, precisionWater });
  }

  syncSkyboxesToCamera(cam: THREE.Camera): void {
    if (this.assault?.active) {
      this.assault.syncSkyboxesToCamera(cam);
    } else if (this.rogue?.active) {
      this.rogue.syncSkyToCamera(cam);
    } else if (this.podrace?.active) {
      this.podrace.syncSkyToCamera(cam);
    } else if (this.campaign?.active) {
      this.campaign.syncCameraUniforms(cam);
    } else if (this.world?.sky?.visible) {
      this.world.sky.position.copy(cam.position);
    }
  }

  getActiveLeadWorldPoint(): THREE.Vector3 | null {
    if (this.player?.mode !== 'ship' || !this.activeShip || this.activeShip.state !== 'flying') return null;
    const s = this.activeShip;
    const boltSpd = 560;
    if (this.assault?.active) {
      return this.assault.leadPoint(s.pos, s.forward, boltSpd, false)?.point ?? null;
    }
    if (this.sullust?.active) {
      return (this.sullust as unknown as { leadPoint?: (p: THREE.Vector3, f: THREE.Vector3, sp: number) => { point: THREE.Vector3 } | null }).leadPoint?.(s.pos, s.forward, boltSpd)?.point ?? null;
    }
    if (this.jediStarfighter?.active) {
      return (this.jediStarfighter as unknown as { leadPoint?: (p: THREE.Vector3, f: THREE.Vector3, sp: number) => { point: THREE.Vector3 } | null }).leadPoint?.(s.pos, s.forward, boltSpd)?.point ?? null;
    }
    if (this.nonnah?.active) {
      return (this.nonnah as unknown as { leadPoint?: (p: THREE.Vector3, f: THREE.Vector3, sp: number) => { point: THREE.Vector3 } | null }).leadPoint?.(s.pos, s.forward, boltSpd)?.point ?? null;
    }
    if (this.corellia?.active) {
      return this.corellia.leadPoint(s.pos, s.forward, boltSpd)?.point ?? null;
    }
    if (this.kile2?.active) {
      return this.kile2.leadPoint(s.pos, s.forward, boltSpd)?.point ?? null;
    }
    if (this.rogue?.active) {
      return this.rogue.leadPoint(s.pos, s.forward, boltSpd)?.point ?? null;
    }
    if (this.campaign?.active) {
      return this.campaign.leadPoint(s.pos, s.forward, boltSpd)?.point ?? null;
    }
    if (this.space?.inSpace) {
      return this.space.leadPoint(s.pos, s.forward, boltSpd)?.point ?? null;
    }
    return null;
  }

  // ------------------------------------------------------------------ main loop
  start() {
    this.last = performance.now();
    this.renderer.setAnimationLoop((time?: number) => {
      const now = typeof time === 'number' && time > 0 ? time : performance.now();
      const elapsedMs = now - this.last;
      if (elapsedMs < -50) {
        this.last = now;
        return;
      }
      // Pace small screens smoothly to 30 FPS (~32.0ms cadence across 60/90/120Hz displays) for ~33ms GPU headroom
      if (this.smallScreen && !this.vr?.isWebXrSessionActive() && elapsedMs < 31.2) {
        return;
      }
      const raw = Math.max(0.0005, elapsedMs / 1000);
      this.last = now;
      this.updateAdaptivePerf(raw);
      this.frame(Math.min(raw, 0.05));
    });
  }

  private pollUiNav(dt: number): UiNavInput {
    const inp = this.input;
    const stickX = inp.pad.rawLx;
    const stickY = inp.pad.rawLy;
    const domX = Math.abs(stickX) >= Math.abs(stickY) * 0.92;
    const domY = Math.abs(stickY) > Math.abs(stickX) * 0.92;

    const wantX =
      inp.padDown(PAD.RIGHT) || inp.down('ArrowRight') || inp.down('KeyD') ? 1 :
      inp.padDown(PAD.LEFT) || inp.down('ArrowLeft') || inp.down('KeyA') ? -1 :
      domX && stickX > 0.50 ? 1 :
      domX && stickX < -0.50 ? -1 : 0;

    const wantY =
      inp.padDown(PAD.DOWN) || inp.down('ArrowDown') || inp.down('KeyS') ? 1 :
      inp.padDown(PAD.UP) || inp.down('ArrowUp') || inp.down('KeyW') ? -1 :
      domY && stickY > 0.50 ? 1 :
      domY && stickY < -0.50 ? -1 : 0;

    let dx = 0;
    if (wantX === 0) {
      if (Math.abs(stickX) < 0.34 && !inp.padDown(PAD.LEFT) && !inp.padDown(PAD.RIGHT) && !inp.down('ArrowLeft') && !inp.down('ArrowRight') && !inp.down('KeyA') && !inp.down('KeyD')) {
        this.navHoldX = 0;
        this.navTimerX = 0;
      }
    } else if (wantX !== this.navHoldX) {
      this.navHoldX = wantX;
      this.navTimerX = 0.28;
      dx = wantX;
    } else {
      this.navTimerX -= dt;
      if (this.navTimerX <= 0) {
        this.navTimerX = 0.13;
        dx = wantX;
      }
    }

    let dy = 0;
    if (wantY === 0) {
      if (Math.abs(stickY) < 0.34 && !inp.padDown(PAD.UP) && !inp.padDown(PAD.DOWN) && !inp.down('ArrowUp') && !inp.down('ArrowDown') && !inp.down('KeyW') && !inp.down('KeyS')) {
        this.navHoldY = 0;
        this.navTimerY = 0;
      }
    } else if (wantY !== this.navHoldY) {
      this.navHoldY = wantY;
      this.navTimerY = 0.28;
      dy = wantY;
    } else {
      this.navTimerY -= dt;
      if (this.navTimerY <= 0) {
        this.navTimerY = 0.13;
        dy = wantY;
      }
    }

    return {
      dx,
      dy,
      confirm: inp.pressed('Enter') || inp.pressed('Space') || inp.padPressed(PAD.A),
      cancel: inp.pressed('Escape') || inp.padPressed(PAD.B),
      start: inp.padPressed(PAD.START),
      prevTab: inp.pressed('KeyQ') || inp.padPressed(PAD.LB),
      nextTab: inp.pressed('KeyE') || inp.padPressed(PAD.RB),
      actionX: inp.pressed('KeyX') || inp.padPressed(PAD.X),
      actionY: inp.pressed('KeyY') || inp.padPressed(PAD.Y),
    };
  }

  private frame(dt: number) {
    const inp = this.input;
    this.vr?.pollXrControllers(dt);
    inp.beginFrame();

    const dlgOpen = isDialogueOpen();
    const modalOpen = !!this.isUiModalOpen?.() || dlgOpen || this.workbench.active;
    const inHangarSelect = !!(this.sullust?.inHangar || this.jediStarfighter?.inHangar);
    const inRespawnPicker = this.isRespawnPickerOpen();
    const wasUiOverlay = !this.started || this.paused || modalOpen || inRespawnPicker || inHangarSelect;
    const wasHelpOpen = !wasUiOverlay && this.hud.showHelp;
    const wasMapOpen = !wasUiOverlay && !wasHelpOpen && this.hud.showBig;

    if (this.workbench.active) {
      this.workbench.setGamepadMode(inp.usingGamepad);
      const nav = this.pollUiNav(dt);
      if (nav.dx !== 0 || nav.dy !== 0 || nav.confirm || nav.cancel || nav.start || nav.prevTab || nav.nextTab || nav.actionX || nav.actionY) {
        this.audio.unlockMusic();
        this.workbench.handleUiNav(nav);
      }
      this.audio.updateMusic(dt);
      this.workbench.render(dt, inp.pad);
      inp.endFrame();
      return;
    }

    if (wasUiOverlay) {
      const nav = this.pollUiNav(dt);
      if (nav.dx !== 0 || nav.dy !== 0 || nav.confirm || nav.cancel || nav.start || nav.prevTab || nav.nextTab || nav.actionX || nav.actionY) {
        this.audio.unlockMusic();
        if (dlgOpen) {
          handleDialogueNav(nav);
        } else {
          this.onUiNav?.(nav);
        }
      }
    } else if (wasHelpOpen) {
      this.navHoldX = this.navHoldY = 0;
      if (
        inp.pressed('KeyH') ||
        inp.pressed('Escape') ||
        inp.pressed('Enter') ||
        inp.pressed('Space') ||
        inp.padPressed(PAD.B) ||
        inp.padPressed(PAD.A) ||
        inp.padPressed(PAD.BACK) ||
        inp.padPressed(PAD.START)
      ) {
        this.hud.toggleHelp(false);
      }
    } else if (wasMapOpen) {
      this.navHoldX = this.navHoldY = 0;
      this.hud.updateBigMapInput(dt);
    } else {
      this.navHoldX = this.navHoldY = 0;
      if (inp.padPressed(PAD.START) || (inp.pressed('Escape') && !inp.locked)) {
        this.setPaused(true);
      }
      // Instant debug spawn hotkeys while playing (Star Wars fleet & repulsorcraft)
      if (inp.pressed('F2')) this.spawnNear('ship');
      if (inp.pressed('F3')) this.spawnNear('speeder');
      if (inp.pressed('F4')) this.spawnNear('podracer');
      if (inp.pressed('F5')) this.spawnNear('awing');
      if (inp.pressed('F6')) this.spawnNear('tie_interceptor');
      if (inp.pressed('F7')) this.spawnNear('ywing');
      if (inp.pressed('F8')) this.spawnNear('tie_bomber');
      if (inp.pressed('F9')) this.spawnNear('arc170');

      const canHideUiKeyJ = inp.pressed('KeyJ');
      const allowPadHideUi = !this.republicCommando?.active && this.player.mode !== 'ship' && inp.padPressed(PAD.L3);
      if (!inp.isMobile && (canHideUiKeyJ || inp.pressed('F10') || allowPadHideUi)) {
        this.hud.toggleUiHidden();
      }
      const usingResolveHealH = this.player.mode === 'foot' && !this.player.dead && this.player.saberOn && this.player.canResolveHeal();
      if (inp.pressed('KeyH') && !usingResolveHealH) this.hud.toggleHelp();
      if (!this.order66?.active && !this.campaign?.active && !this.assault?.active && !this.nonnah?.active && !this.sullust?.active && !this.corellia?.active && !this.kile2?.active && !this.rogue?.active && !this.scarifBattle?.active && !this.jediStarfighter?.active && !this.republicCommando?.active && !this.podrace?.active && (inp.pressed('KeyM') || inp.padPressed(PAD.BACK))) {
        this.hud.toggleMap();
      }
      if (inp.pressed('KeyN')) {
        this.audio.setMuted(!this.audio.muted);
        this.hud.toast(this.audio.muted ? 'Audio muted (N)' : 'Audio unmuted (N)');
      }
      const vrKeyOnFoot =
        this.player.mode !== 'foot' ||
        inp.down('ShiftLeft') ||
        inp.down('ShiftRight') ||
        inp.down('AltLeft') ||
        inp.down('AltRight');
      if (!inp.isMobile && !this.republicCommando?.active && inp.pressed('KeyV') && vrKeyOnFoot) {
        if (this.isSplitscreenActive()) {
          this.hud.toast('Exit 2P Splitscreen first to activate VR Mode', '#ffb060');
        } else {
          void this.vr.toggleVR();
        }
      }
      if (
        this.player.mode === 'hover' &&
        this.activeHover instanceof Podracer &&
        (inp.pressed('KeyT') || inp.pressed('KeyC'))
      ) {
        const mode = this.cyclePodCamMode();
        this.hud.toast(`Podracer camera: ${mode.toUpperCase()} (T)`, '#7ef4ff');
      }
      if (this.isSplitscreenActive() && inp.pressed('KeyP')) {
        const mode = this.cycleP2CamMode();
        this.hud.toast(`Player 2 camera: ${mode.toUpperCase()} (P)`, '#ffbe68');
      }
    }

    const wantMusic: MusicTrack = !this.started || this.paused
      ? 'menu'
      : this.sullust?.inHangar || this.jediStarfighter?.inHangar
        ? 'hangar'
        : this.sullust?.active
          ? (this.sullust.completed ? 'victory' : 'assault_storm')
          : this.nonnah?.active
            ? (this.nonnah.completed ? 'victory' : 'squadron_nonnah')
            : this.corellia?.active
              ? (this.corellia.completed ? 'victory' : 'assault_bespin')
              : this.kile2?.active
                ? (this.kile2.completed ? 'victory' : 'assault_atmo')
              : this.rogue?.active
                ? (this.rogue.completed ? 'victory' : 'assault_gcw')
              : this.scarifBattle?.active
                ? (this.scarifBattle.completed ? 'victory' : 'assault_gcw')
            : this.jediStarfighter?.active
              ? (this.jediStarfighter.completed ? 'victory' : 'squadron_geonosis')
              : this.assault?.active
                ? (this.assault.mapId === 'kamino'
                    ? 'assault_storm'
                    : (this.assault.mapId === 'cloud_city' || this.assault.mapId === 'cloud_city_day')
                      ? 'assault_bespin'
                      : this.assault.mapId === 'scarif' || this.assault.mapId === 'hoth'
                        ? 'assault_atmo'
                        : this.assault.mapId === 'death_star' || this.assault.mapId === 'endor_executor'
                          ? 'assault_gcw'
                          : this.assault.mapId === 'lucrehulk_dock' || this.assault.mapId === 'coruscant' || this.assault.mapId === 'naboo'
                            ? (this.assault.era === 'clone_wars' ? 'assault_cw' : 'assault_gcw')
                            : this.assault.era === 'clone_wars'
                              ? 'assault_cw'
                              : 'assault_gcw')
                : this.podrace?.active
                  ? 'podrace'
                  : this.coruscantCity?.active
                    ? (this.coruscantCity.modeKind === 'chase' ? 'speeder_chase' : 'coruscant_roam')
                    : this.republicCommando?.active
                      ? (this.republicCommando.completed
                          ? 'victory'
                          : this.republicCommando.phase === 'finale'
                            ? 'dark_scene'
                            : this.republicCommando.getHudState().zoneIndex >= 2
                              ? 'open_world_foot_combat'
                              : 'order66')
                      : this.campaign?.active
                        ? this.campaign.getDesiredMusic()
                        : this.order66?.active
                          ? 'order66'
                          : this.resolveOpenWorldMusic(dt);
    this.audio.setMusic(wantMusic);
    this.audio.updateMusic(dt);
    this.updateStormRainAudio();

    if (this.showcaseActive) {
      this.renderShowcase(dt);
      inp.endFrame();
      return;
    }

    if (this.animbenchActive) {
      inp.endFrame();
      return;
    }

    if (!this.started || this.paused) {
      // Do not render the 3D game scene in the background while the menu is open
      inp.endFrame();
      return;
    }

    // Keep live background 3D hangar & battle running during Hangar Ship Select & Respawn Picker
    const blockGameplayUpdate = (wasUiOverlay && !inRespawnPicker && !inHangarSelect) || wasHelpOpen || wasMapOpen;
    const running = this.isRunning && !blockGameplayUpdate;
    let simDt = dt;
    if (running) {
      if (this.slowMoT > 0) {
        this.slowMoT = Math.max(0, this.slowMoT - dt);
      }
      let timeScale = 1.0;
      if (this.player.mode === 'foot' && this.player.stanceWheelOpen) {
        timeScale = 0.22;
      } else if (this.slowMoT > 0) {
        const ramp = this.slowMoT < 0.08 ? this.slowMoT / 0.08 : 1.0;
        timeScale = 1.0 - (1.0 - this.slowMoScale) * ramp;
      }
      simDt = dt * timeScale;
      if (this.hitStopT > 0) {
        this.hitStopT = Math.max(0, this.hitStopT - dt);
        this.fx.update(dt * 0.25);
      } else {
        this.time += simDt;
        this.update(simDt, dt);
      }
    }
    this.visuals(running && this.hitStopT <= 0 ? simDt : 0);
    if (this.campaign?.active) {
      this.campaign.syncSunAfterVisuals();
    }
    this.cinematic.updateCameraAndSun(this.world?.sun);
    this.renderFrameIdx++;
    if (this.renderer.shadowMap.enabled) {
      const highSpeedAerial = !!(
        this.player.mode === 'ship' ||
        this.assault?.active ||
        this.nonnah?.active ||
        this.sullust?.active ||
        this.corellia?.active ||
        this.kile2?.active ||
        this.rogue?.active ||
        this.scarifBattle?.active ||
        this.jediStarfighter?.active
      );
      const cadenced = !highSpeedAerial && !this.smallScreen && (this.perfTier <= 2 || (this.perfTier === 3 && this.isInSphericalMode()));
      if (!cadenced || (this.renderFrameIdx & 1) === 0) {
        this.renderer.shadowMap.needsUpdate = true;
      }
    }
    // During the enclosed 1s lightspeed tunnel, completely mask external planetary clouds/sky/maps
    // so Bespin clouds or capital ships never bleed inside the hyperspace vortex before the exit flash!
    const maskForHyperspace = !!this.hyperspace?.isInTunnel();
    const maskedGroups: THREE.Object3D[] = [];
    if (maskForHyperspace) {
      for (const grp of [
        this.assault?.group,
        this.campaign?.worldGroup,
        this.sullust?.worldGroup,
        this.jediStarfighter?.worldGroup,
        this.nonnah?.group,
        this.corellia?.group,
        this.kile2?.group,
        this.rogue?.group,
        this.scarifBattle?.group,
        this.space?.group,
      ]) {
        if (grp && grp.visible) {
          grp.visible = false;
          maskedGroups.push(grp);
        }
      }
    }
    if (this.envshotActive) {
      this.hyperspace?.cancel();
      if (this.activeShip) this.activeShip.group.visible = false;
      if (this.activeHover) this.activeHover.group.visible = false;
      this.player.avatar.setVisible(false);
      this.hud.setLetterbox(false);
      this.hud.setCinematicSub('', '');
      if (this.envshotCam) {
        this.camera.position.copy(this.envshotCam.pos);
        this.camera.lookAt(this.envshotCam.lookAt);
        if (Math.abs(this.camera.fov - 62) > 0.05) {
          this.camera.fov = 62;
          this.camera.updateProjectionMatrix();
        }
        this.cinematic.updateCameraAndSun(this.world?.sun);
      }
    }
    if (this.vr?.isWebXrSessionActive()) {
      if (this.player.mode === 'ship' && this.activeShip) {
        this.activeShip.prepareViewportVisibility(true);
      } else if (this.player.mode === 'hover' && this.activeHover instanceof Podracer) {
        this.activeHover.setFirstPersonMode(true);
      }
      this.vr.syncToActiveVehicle(dt);
      this.syncSkyboxesToCamera(this.camera);
      this.renderer.render(this.scene, this.camera);
    } else if (this.vr?.isStereoPreviewActive()) {
      if (this.player.mode === 'ship' && this.activeShip) {
        this.activeShip.prepareViewportVisibility(true);
      } else if (this.player.mode === 'hover' && this.activeHover instanceof Podracer) {
        this.activeHover.setFirstPersonMode(true);
      }
      this.vr.syncToActiveVehicle(dt);
      this.vr.renderStereoPreview();
    } else if (this.isSplitscreenActive()) {
      this.renderSplitscreen();
    } else {
      const fullAspect = innerWidth / Math.max(1, innerHeight);
      if (Math.abs(this.camera.aspect - fullAspect) > 1e-4) {
        this.camera.aspect = fullAspect;
        this.camera.updateProjectionMatrix();
      }
      this.syncSkyboxesToCamera(this.camera);
      this.cinematic.render();
    }
    for (let i = 0; i < maskedGroups.length; i++) {
      maskedGroups[i].visible = true;
    }
    inp.endFrame();
  }

  public async setupEnvshot(id: string): Promise<void> {
    (window as unknown as { __envshotReady?: boolean }).__envshotReady = false;
    (window as unknown as { __envshotError?: string | null }).__envshotError = null;
    this.envshotActive = true;
    this.setGraphicsMode('pc');
    this.started = true;
    this.paused = false;
    this.envshotCam = null;

    const assaultMeta = ASSAULT_MAPS.find((m) => m.id === id);
    if (assaultMeta) {
      const mapId = assaultMeta.id;
      const era = assaultMeta.era;
      const shipVar: ShipVariant =
        era === 'clone_wars' ? 'arc170' :
        era === 'old_republic' ? 'ebon_hawk' :
        era === 'sequel' ? 'xwing_t70' :
        era === 'yuuzhan_vong' ? 'xj_wing' : 'starfighter';
      await this.prepareAndVerifyMission(
        () => this.startStarshipAssault(mapId, 'alliance', shipVar, era),
        undefined,
        { mapId, extraFotgKeys: [shipVar as FotgModelKey] },
      );
      this.hyperspace?.cancel();
      const presets: Partial<Record<AssaultMapId, { pos: [number, number, number]; lookAt: [number, number, number] }>> = {
        hoth: { pos: [120, 220, -680], lookAt: [0, 65, 220] },
        cloud_city: { pos: [420, 230, 820], lookAt: [0, 120, -40] },
        cloud_city_day: { pos: [-380, 245, 780], lookAt: [0, 120, -60] },
        death_star: { pos: [160, 260, 1420], lookAt: [0, 40, -600] },
        kamino: { pos: [260, 155, 740], lookAt: [0, 48, 0] },
        geonosis: { pos: [210, 165, 740], lookAt: [0, 45, -80] },
        scarif: { pos: [240, 2580, 1240], lookAt: [0, 2260, -280] },
        coruscant: { pos: [340, 390, 1340], lookAt: [0, 280, -320] },
      };
      const pr = presets[mapId];
      if (pr) {
        this.envshotCam = {
          pos: new THREE.Vector3(pr.pos[0], pr.pos[1], pr.pos[2]),
          lookAt: new THREE.Vector3(pr.lookAt[0], pr.lookAt[1], pr.lookAt[2]),
        };
      } else if (this.activeShip) {
        const fwd = this.activeShip.forward.clone().normalize();
        const base = this.activeShip.pos.clone();
        this.envshotCam = {
          pos: base.clone().add(new THREE.Vector3(0, 36, 0)).addScaledVector(fwd, -40),
          lookAt: base.clone().addScaledVector(fwd, 520),
        };
      }
    } else if (id === 'scarif_battle') {
      await this.prepareAndVerifyMission(
        () => this.startScarifBattle('starfighter'),
        undefined,
        {
          mapId: 'scarif',
          extraFotgKeys: ['shield_gate', 'isd', 'homeone', 'nebulonb', 'cr90', 'atat', 'atst', 'death_star_ii'],
        },
      );
      this.envshotCam = {
        pos: new THREE.Vector3(-220, 2420, 480),
        lookAt: new THREE.Vector3(20, 2200, -420),
      };
    } else if (id === 'tython') {
      await this.prepareAndVerifyMission(() => this.startTythonFreeRoam());
      const p = this.player;
      const up = p.upVec(new THREE.Vector3());
      const fwd = new THREE.Vector3(0, 0, -1).applyAxisAngle(up, p.yaw).normalize();
      const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
      this.envshotCam = {
        pos: p.pos.clone().addScaledVector(up, 28).addScaledVector(fwd, -56).addScaledVector(right, 34),
        lookAt: p.pos.clone().addScaledVector(fwd, 65).addScaledVector(up, 6),
      };
    } else if (id === 'tatooine' || id === 'malastare') {
      const circuit: PodraceCircuitId = id === 'malastare' ? 'malastare_100' : 'boonta_eve';
      await this.prepareAndVerifyMission(
        () => this.startTatooinePodrace('anakin', circuit),
        undefined,
        { mapId: 'tatooine_podrace' },
      );
      const hv = this.activeHover;
      if (hv) {
        const fwd = hv.forward.clone().normalize();
        this.envshotCam = {
          pos: hv.pos.clone().add(new THREE.Vector3(0, 18, 0)).addScaledVector(fwd, -18),
          lookAt: hv.pos.clone().addScaledVector(fwd, 240).add(new THREE.Vector3(0, 4, 0)),
        };
      }
    } else if (id === 'coruscant_speeder') {
      await this.prepareAndVerifyMission(() => this.startCoruscantCity('freeroam', 'xj6'));
      const fwd = this.cam.forward(new THREE.Vector3()).normalize();
      this.envshotCam = {
        pos: this.camera.position.clone().add(new THREE.Vector3(0, 14, 0)),
        lookAt: this.camera.position.clone().add(new THREE.Vector3(0, 14, 0)).addScaledVector(fwd, 220),
      };
    } else if (id === 'nonnah') {
      await this.prepareAndVerifyMission(() => this.startNonnah('starfighter'), undefined, { mapId: 'nonnah' });
      if (this.activeShip) {
        const fwd = this.activeShip.forward.clone().normalize();
        this.envshotCam = {
          pos: this.activeShip.pos.clone().add(new THREE.Vector3(0, 24, 0)).addScaledVector(fwd, -18),
          lookAt: this.activeShip.pos.clone().addScaledVector(fwd, 420),
        };
      }
    } else if (id === 'sullust') {
      await this.prepareAndVerifyMission(() => this.startSullust(true, 'ywing'), undefined, { mapId: 'sullust' });
      if (this.activeShip) {
        const fwd = this.activeShip.forward.clone().normalize();
        this.envshotCam = {
          pos: this.activeShip.pos.clone().add(new THREE.Vector3(0, 24, 0)).addScaledVector(fwd, -18),
          lookAt: this.activeShip.pos.clone().addScaledVector(fwd, 420),
        };
      }
    } else if (id === 'corellia') {
      await this.prepareAndVerifyMission(() => this.startCorelliaMission('starfighter'), undefined, { mapId: 'corellia' });
      if (this.activeShip) {
        const fwd = this.activeShip.forward.clone().normalize();
        this.envshotCam = {
          pos: this.activeShip.pos.clone().add(new THREE.Vector3(0, 24, 0)).addScaledVector(fwd, -18),
          lookAt: this.activeShip.pos.clone().addScaledVector(fwd, 420),
        };
      }
    } else if (id === 'kile2') {
      await this.prepareAndVerifyMission(() => this.startKile2Mission('starfighter'), undefined, { mapId: 'kile2' });
      if (this.activeShip) {
        const fwd = this.activeShip.forward.clone().normalize();
        this.envshotCam = {
          pos: this.activeShip.pos.clone().add(new THREE.Vector3(0, 24, 0)).addScaledVector(fwd, -18),
          lookAt: this.activeShip.pos.clone().addScaledVector(fwd, 420),
        };
      }
    } else {
      await this.prepareAndVerifyMission(() => this.returnToMeridianIsle(true));
      this.envshotCam = {
        pos: new THREE.Vector3(180, 88, 290),
        lookAt: new THREE.Vector3(0, 14, -40),
      };
    }

    this.hud.setLetterbox(false);
    this.hud.setCinematicSub('', '');
    this.hyperspace?.cancel();
    for (let i = 0; i < 14; i++) {
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
    }
    (window as unknown as { __envshotReady?: boolean }).__envshotReady = true;
  }

  public async setupAnimbench(): Promise<void> {
    const win = window as unknown as Record<string, unknown>;
    win.__animbenchReady = false;
    win.__animbenchError = null;
    this.animbenchActive = true;
    this.setGraphicsMode('pc');
    this.started = true;
    this.paused = false;

    await this.prepareAndVerifyMission(() => this.returnToMeridianIsle(true));
    this.hud.setLetterbox(false);
    this.hud.setCinematicSub('', '');
    this.hyperspace?.cancel();

    // Hide sandbox enemies so bench actors have clean unobstructed sightlines
    for (const e of this.enemies.ground) (e as { setEnabled?: (v: boolean) => void }).setEnabled?.(false);
    for (const f of this.enemies.fighters) {
      f.enabled = false;
      f.group.visible = false;
    }

    // Build flat sunlit sandstone bench stage well above terrain clutter (y = 260)
    // so ground shadow contact and full silhouettes are crystal clear at all angles.
    const stageY = 260;
    const stageGrp = new THREE.Group();
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xb6a488, roughness: 0.9, metalness: 0.04 });
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 0.4, 48), floorMat);
    floor.position.set(0, stageY - 0.2, 0);
    floor.receiveShadow = true;
    stageGrp.add(floor);
    // Subtle concentric meter rings + hairline axis lines for visual stride/foot-slide measurement
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x6e5f4a, transparent: true, opacity: 0.42 });
    for (const r of [1, 2, 3, 4, 6]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.022, r + 0.022, 64).rotateX(-Math.PI * 0.5), ringMat);
      ring.position.set(0, stageY + 0.004, 0);
      stageGrp.add(ring);
    }
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x4f4332, transparent: true, opacity: 0.5 });
    const lineZ = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 14).rotateX(-Math.PI * 0.5), lineMat);
    lineZ.position.set(0, stageY + 0.005, 0);
    const lineX = new THREE.Mesh(new THREE.PlaneGeometry(14, 0.03).rotateX(-Math.PI * 0.5), lineMat);
    lineX.position.set(0, stageY + 0.005, 0);
    stageGrp.add(lineZ, lineX);
    this.scene.add(stageGrp);

    // Warm golden Fort-Imai-inspired daylight key angle (cast shadows clearly across stone floor)
    const sun = this.world?.sun;
    if (sun) {
      sun.position.set(16, stageY + 18, 14);
      sun.target.position.set(0, stageY, 0);
      sun.target.updateMatrixWorld();
      sun.intensity = 3.1;
      sun.color.setHex(0xffe6c0);
    }
    if (this.scene.fog && 'density' in this.scene.fog) {
      (this.scene.fog as THREE.FogExp2).density = 0.0005;
    }

    // Override physics ground query for deterministic flat bench contact
    const origGround = this.phys.ground.bind(this.phys);
    const origFloorAt = this.phys.floorAt.bind(this.phys);
    const origPushOut = this.phys.pushOut.bind(this.phys);
    this.phys.ground = (x: number, z: number, fromY: number, out?: { h: number; normal: THREE.Vector3; structure: boolean }) => {
      if (Math.hypot(x, z) < 24) {
        const res = out ?? { h: stageY, normal: new THREE.Vector3(0, 1, 0), structure: false };
        res.h = stageY;
        res.normal.set(0, 1, 0);
        res.structure = false;
        return res;
      }
      return origGround(x, z, fromY, out);
    };
    this.phys.floorAt = (x: number, z: number, fromY: number) => (Math.hypot(x, z) < 24 ? stageY : origFloorAt(x, z, fromY));
    this.phys.pushOut = (pos: THREE.Vector3, r: number, h: number, step = 0.55, outNorm?: THREE.Vector3) => {
      if (Math.hypot(pos.x, pos.z) < 24) return false;
      return origPushOut(pos, r, h, step, outNorm);
    };

    // Load Mace Windu skin + campaign enemy skins
    const maceSrc = await loadMaceWinduSource(false);
    const maceSkin = maceSrc ? new MaceWinduSkin(maceSrc, false) : null;
    if (maceSkin) {
      this.player.avatar.setMaceWinduSkin(maceSkin, false);
    }
    const pAny = this.player as unknown as Record<string, unknown>;
    const p = this.player;
    p.dead = false;
    p.mode = 'foot';
    p.pos.set(0, stageY, 0);
    p.vel.set(0, 0, 0);
    p.yaw = 0;
    p.grounded = true;
    p.swimming = false;
    p.avatar.setSaberOn(true);
    (p.avatar.saber as unknown as { ext: number }).ext = 1;
    p.avatar.root.visible = true;

    const duelist = new Duelist(this, new THREE.Vector3(0, stageY, 0), { noRespawn: true, maxHp: 500, maxGuard: 200 });
    duelist.setEnabled(false);
    duelist.avatar.root.visible = false;

    const cloneTrooper = new Droid(this, [new THREE.Vector3(0, stageY, 0), new THREE.Vector3(0, stageY, 4)], true, 'clone_p2');
    cloneTrooper.setEnabled(false);
    cloneTrooper.avatar.root.visible = false;
    cloneTrooper.rifle.visible = false;
    await (cloneTrooper as unknown as { cloneSkinPromise?: Promise<void> }).cloneSkinPromise;

    const inquisitor = new InquisitorSkin(false);
    inquisitor.group.visible = false;
    this.scene.add(inquisitor.group);
    await inquisitor.readyPromise;

    const b1 = new DroidEnemySkin('b1', false, false);
    b1.group.visible = false;
    this.scene.add(b1.group);
    await b1.ready;

    const cloneP1 = new CloneP1AotcSkin(false);
    cloneP1.group.visible = false;
    this.scene.add(cloneP1.group);
    await cloneP1.ready;

    const benchState = {
      subject: 'mace' as 'mace' | 'duelist' | 'clone' | 'inquisitor' | 'b1' | 'autorig_clone',
      maceMode: 'idle',
      duelistMode: 'idle',
      trooperMode: 'idle',
      rigMode: 'idle' as CharPoseState | 'stagger' | 'sprint',
      simTime: 0,
      camOff: new THREE.Vector3(1.95, 1.38, 2.65),
      camLookY: 0.96,
      camFollow: true,
    };

    const hideAll = () => {
      p.avatar.setVisible(false);
      p.avatar.saber.trail.visible = false;
      duelist.avatar.setVisible(false);
      duelist.avatar.saber.trail.visible = false;
      cloneTrooper.avatar.setVisible(false);
      cloneTrooper.rifle.visible = false;
      inquisitor.group.visible = false;
      b1.group.visible = false;
      cloneP1.group.visible = false;
      // Clear transient glint/ring sprites so prior combat poses never bleed white orbs onto later frames
      pAny.glintFlashT = 0;
      pAny.dodgeRingT = 0;
      pAny.smoothBodyY = 0;
      pAny.smoothBodyRx = 0;
      pAny.smoothBodyRy = 0;
      pAny.smoothBodyRz = 0;
      this.fx.clearTransient();
      for (const k of ['glintFlashSpr', 'dodgeRingMesh', 'blueGlintPrewarm', 'redGlintPrewarm']) {
        const obj = pAny[k] as THREE.Object3D | undefined;
        if (obj) obj.visible = false;
      }
      const dAny = duelist as unknown as Record<string, unknown>;
      for (const k of ['blueGlintSpr', 'redGlintSpr']) {
        const obj = dAny[k] as THREE.Object3D | undefined;
        if (obj) obj.visible = false;
      }
      this.fx.clearTransient();
    };

    const resetMace = () => {
      p.pos.set(0, stageY, 0);
      p.vel.set(0, 0, 0);
      p.yaw = 0;
      p.grounded = true;
      p.swimming = false;
      p.swing = null;
      p.blockHeld = false;
      pAny.evadeT = 0;
      pAny.rollT = 0;
      pAny.autoBlock = 0;
      pAny.blockBlend = 0;
      pAny.sprintHeld = false;
      pAny.sprintPoseBlend = 0;
      pAny.jogArmedBlend = 0;
      pAny.parryDeflectT = 0;
      pAny.blockImpactT = 0;
      pAny.glintFlashT = 0;
      pAny.dodgeRingT = 0;
      pAny.smoothBodyY = 0;
      pAny.smoothBodyRx = 0;
      pAny.smoothBodyRy = 0;
      pAny.smoothBodyRz = 0;
      this.fx.clearTransient();
      for (const k of ['glintFlashSpr', 'dodgeRingMesh', 'blueGlintPrewarm', 'redGlintPrewarm']) {
        const obj = pAny[k] as THREE.Object3D | undefined;
        if (obj) obj.visible = false;
      }
      pAny.zanshinT = 0;
      pAny.chain = 0;
      pAny.stopPlantT = 0;
      pAny.turnBank = 0;
      pAny.hasSmoothSaber = false;
      pAny.landCompress = 0;
      p.avatar.saber.on = true;
      (p.avatar.saber as unknown as { ext: number }).ext = 1;
      p.avatar.setMaceWinduMissingArm(false);
      if (maceSkin) maceSkin.setProstheticDroidArm(false);
      p.setStance(0);
    };

    const startMaceSwing = (kind: string, stanceId = 0, stepIdx = 0) => {
      p.setStance(stanceId);
      pAny.chain = stepIdx;
      if (kind === 'heavenly') {
        p.resolve = 3;
        (p as unknown as { triggerHeavenlyStrike: () => void }).triggerHeavenlyStrike();
      } else {
        (p as unknown as { startSwing: (k: string) => void }).startSwing(kind);
      }
      pAny.arkhamDashT = 0;
    };

    const setSubjectVisible = (subj: typeof benchState.subject) => {
      hideAll();
      benchState.subject = subj;
      if (subj === 'mace') p.avatar.setVisible(true);
      else if (subj === 'duelist') duelist.avatar.setVisible(true);
      else if (subj === 'clone') {
        cloneTrooper.avatar.setVisible(true);
        cloneTrooper.rifle.visible = true;
      } else if (subj === 'inquisitor') inquisitor.group.visible = true;
      else if (subj === 'b1') b1.group.visible = true;
      else if (subj === 'autorig_clone') cloneP1.group.visible = true;
    };

    const stepMace = (dt: number) => {
      const m = benchState.maceMode;
      if (m === 'walk') {
        p.vel.set(0, 0, 2.2);
      } else if (m === 'jog') {
        p.vel.set(0, 0, 4.4);
      } else if (m === 'sprint') {
        pAny.sprintHeld = true;
        p.vel.set(0, 0, 7.6);
      } else if (m === 'turn') {
        pAny.sprintHeld = true;
        p.yaw += dt * 3.8;
        p.vel.set(Math.sin(p.yaw) * 6.4, 0, Math.cos(p.yaw) * 6.4);
      } else if (m === 'stop') {
        p.vel.set(0, 0, 0);
      } else if (m.startsWith('evade_')) {
        if ((pAny.evadeT as number) > 0) {
          pAny.evadeT = Math.max(0, (pAny.evadeT as number) - dt);
          const d = pAny.evadeDir as THREE.Vector3;
          const spd = 8.4 * (0.45 + 0.55 * ((pAny.evadeT as number) / 0.34));
          p.vel.set(d.x * spd, 0, d.z * spd);
        } else {
          p.vel.set(0, 0, 0);
        }
      } else if (m === 'roll') {
        if ((pAny.rollT as number) > 0) {
          pAny.rollT = Math.max(0, (pAny.rollT as number) - dt);
          const d = pAny.rollDir as THREE.Vector3;
          const spd = 6.8 * (0.5 + 0.5 * ((pAny.rollT as number) / 0.56));
          p.vel.set(d.x * spd, 0, d.z * spd);
        } else {
          p.vel.set(0, 0, 0);
        }
      }
      if (p.swing) {
        p.swing.t += dt;
        if (p.swing.t >= p.swing.dur) {
          p.swing = null;
        }
      }
      if (m === 'parry_deflect') {
        pAny.parryDeflectT = Math.max(0, ((pAny.parryDeflectT as number) || 0) - dt);
      }
      if (m === 'block_impact') {
        pAny.blockImpactT = Math.max(0, ((pAny.blockImpactT as number) || 0) - dt);
      }
      if ((pAny.zanshinT as number) > 0) {
        pAny.zanshinT = Math.max(0, (pAny.zanshinT as number) - dt);
      }
      p.footFrame(dt);
    };

    const stepDuelist = (dt: number) => {
      const dAny = duelist as unknown as Record<string, unknown>;
      duelist.pos.set(0, stageY, 0);
      if (benchState.duelistMode === 'death_slash' || benchState.duelistMode === 'death_overhead') {
        duelist.alive = false;
        duelist.update(dt);
        return;
      }
      duelist.alive = true;
      dAny.aggro = true;
      duelist.avatar.saber.on = true;
      (duelist.avatar.saber as unknown as { ext: number }).ext = 1;
      if (benchState.duelistMode === 'strafe') {
        duelist.vel.set(1.85, 0, 0);
        dAny.guardBrokenT = 0;
      } else if (benchState.duelistMode === 'run') {
        duelist.vel.set(0, 0, 4.3);
        dAny.guardBrokenT = 0;
      } else if (benchState.duelistMode === 'stagger') {
        duelist.vel.set(0, 0, 0);
        dAny.guardBrokenT = 2.0;
        duelist.swing = null;
      } else if (benchState.duelistMode === 'attack_light' || benchState.duelistMode === 'attack_heavy') {
        dAny.guardBrokenT = 0;
        duelist.vel.set(0, 0, 0);
      } else {
        dAny.guardBrokenT = 0;
        duelist.vel.set(0, 0, 0);
      }
      dAny.attackCD = 999;
      dAny.stanceT = 999;
      // Keep enemy locked in place at stage center while posing/swinging
      const savedPos = duelist.pos.clone();
      const origPlayerPos = p.pos.clone();
      p.pos.set(0, stageY, 2.8);
      duelist.update(dt);
      duelist.pos.copy(savedPos);
      duelist.avatar.root.position.copy(savedPos);
      p.pos.copy(origPlayerPos);
    };

    const stepTrooper = (dt: number) => {
      const cAny = cloneTrooper as unknown as Record<string, unknown>;
      cloneTrooper.pos.set(0, stageY, 0);
      if (benchState.trooperMode === 'death') {
        cloneTrooper.alive = false;
        cloneTrooper.update(dt);
        return;
      }
      cloneTrooper.alive = true;
      cloneTrooper.enabled = true;
      const origPlayerPos = p.pos.clone();
      if (benchState.trooperMode === 'walk') {
        cloneTrooper.vel.set(0, 0, 2.0);
        cAny.crouching = false;
        p.pos.set(0, stageY, 60);
      } else if (benchState.trooperMode === 'sprint') {
        cloneTrooper.vel.set(0, 0, 5.2);
        cAny.crouching = false;
        p.pos.set(0, stageY, 60);
      } else if (benchState.trooperMode === 'aim_shoot') {
        cloneTrooper.vel.set(0, 0, 0);
        cAny.crouching = false;
        p.pos.set(0, stageY, 12);
        cAny.shootRecoil = 0.85;
      } else if (benchState.trooperMode === 'crouch') {
        cloneTrooper.vel.set(0, 0, 0);
        cAny.crouching = true;
        cAny.crouchBlend = 1;
        p.pos.set(0, stageY, 12);
      } else if (benchState.trooperMode === 'hit') {
        cloneTrooper.vel.set(0, 0, 0);
        cAny.crouching = false;
        p.pos.set(0, stageY, 12);
      } else {
        cloneTrooper.vel.set(0, 0, 0);
        cAny.crouching = false;
        p.pos.set(0, stageY, 60);
      }
      cAny.fireCD = 999;
      cAny.coverSearchCD = 999;
      const savedPos = cloneTrooper.pos.clone();
      const savedVel = cloneTrooper.vel.clone();
      cloneTrooper.update(dt);
      cloneTrooper.pos.copy(savedPos);
      cloneTrooper.vel.copy(savedVel);
      cloneTrooper.avatar.root.position.copy(savedPos);
      p.pos.copy(origPlayerPos);
    };

    const api = {
      stageY,
      setCamera: (ox: number, oy: number, oz: number, lookY = 1.0, fov = 42) => {
        benchState.camOff.set(ox, oy, oz);
        benchState.camLookY = lookY;
        if (Math.abs(this.camera.fov - fov) > 0.05) {
          this.camera.fov = fov;
          this.camera.updateProjectionMatrix();
        }
      },
      setMaceState: (mode: string, opts?: { stance?: number; step?: number; missingArm?: boolean; prostheticArm?: boolean }) => {
        setSubjectVisible('mace');
        resetMace();
        benchState.maceMode = mode;
        if (opts?.stance !== undefined) p.setStance(opts.stance);
        if (opts?.missingArm !== undefined) p.avatar.setMaceWinduMissingArm(opts.missingArm);
        if (opts?.prostheticArm !== undefined && maceSkin) maceSkin.setProstheticDroidArm(opts.prostheticArm);
        if (mode === 'stop') {
          pAny.stopPlantT = 0.85;
        } else if (mode === 'block') {
          p.blockHeld = true;
          pAny.blockBlend = 1;
        } else if (mode === 'block_impact') {
          p.blockHeld = true;
          pAny.blockBlend = 1;
          pAny.blockImpactT = 0.2;
        } else if (mode === 'parry_deflect') {
          pAny.autoBlock = 1;
          pAny.blockBlend = 1;
          pAny.parryDeflectT = 0.30;
          pAny.parryDeflectDir = 1;
        } else if (mode === 'light_swing') {
          startMaceSwing('normal', opts?.stance ?? 0, opts?.step ?? 0);
        } else if (mode === 'heavy_swing') {
          startMaceSwing('heavy', opts?.stance ?? 3, opts?.step ?? 0);
        } else if (mode === 'staff_swing') {
          startMaceSwing('normal', 2, opts?.step ?? 0);
        } else if (mode === 'heavenly') {
          startMaceSwing('heavenly', 0, 0);
        } else if (mode === 'riposte') {
          startMaceSwing('riposte', 0, 0);
        } else if (mode === 'dodge_counter') {
          startMaceSwing('dodge_counter', 0, 0);
        } else if (mode === 'zanshin') {
          pAny.zanshinT = 1.15;
        } else if (mode === 'evade_left') {
          pAny.evadeT = 0.34;
          (pAny.evadeDir as THREE.Vector3).set(1, 0, 0);
        } else if (mode === 'evade_right') {
          pAny.evadeT = 0.34;
          (pAny.evadeDir as THREE.Vector3).set(-1, 0, 0);
        } else if (mode === 'evade_back') {
          pAny.evadeT = 0.34;
          (pAny.evadeDir as THREE.Vector3).set(0, 0, -1);
        } else if (mode === 'roll') {
          pAny.rollT = 0.56;
          (pAny.rollDir as THREE.Vector3).set(0, 0, 1);
          p.avatar.oneShot('Roll', { timeScale: 1.45 });
        }
        // Prime one frame cleanly so avatar mixer updates immediately
        if (mode === 'walk' || mode === 'jog' || mode === 'sprint') {
          p.vel.set(0, 0, mode === 'walk' ? 2.2 : mode === 'jog' ? 4.4 : 7.6);
          if (mode === 'sprint') pAny.sprintHeld = true;
        }
        stepMace(0.016);
      },
      setDuelistState: (mode: string) => {
        setSubjectVisible('duelist');
        const dAny = duelist as unknown as Record<string, unknown>;
        duelist.setEnabled(true);
        duelist.alive = true;
        duelist.pos.set(0, stageY, 0);
        duelist.yaw = 0;
        duelist.vel.set(0, 0, 0);
        duelist.swing = null;
        dAny.dyingT = 0;
        dAny.ragdoll = null;
        dAny.hitReactT = 0;
        dAny.guardBrokenT = 0;
        duelist.avatar.body.position.set(0, 0, 0);
        duelist.avatar.body.rotation.set(0, 0, 0);
        duelist.avatar.saber.on = true;
        (duelist.avatar.saber as unknown as { ext: number }).ext = 1;
        benchState.duelistMode = mode;
        if (mode === 'attack_light' || mode === 'attack_heavy') {
          const isHeavy = mode === 'attack_heavy';
          duelist.swing = {
            u: new THREE.Vector3(isHeavy ? 0.22 : 0.86, isHeavy ? -0.97 : -0.50, 0).normalize(),
            t: 0,
            dur: isHeavy ? 1.15 : 0.82,
            dmg: 25,
            staggerDmg: 16,
            stanceId: isHeavy ? 3 : 0,
            kind: isHeavy ? 'heavy' : 'normal',
            arc: isHeavy ? 'overhead' : 'slash',
            weight: isHeavy ? 'heavy' : 'light',
            unblockable: isHeavy,
            hit: new Set(),
            chain: 0,
            name: 'bench_duel',
            lungeDone: false,
            whooshed: false,
            bodyDip: isHeavy ? 0.22 : 0.16,
            bodyLeanX: isHeavy ? 0.06 : 0.12,
            bodyLeanZ: isHeavy ? 0.32 : 0.24,
            lungeStride: isHeavy ? 0.92 : 0.72,
          };
        } else if (mode === 'hit_left') {
          duelist.damage(1, new THREE.Vector3(1.5, stageY, 1.5), {
            hitZone: 'torso',
            arc: 'slash',
            heavy: true,
            forceMag: 1.2,
            sweepDir: new THREE.Vector3(-1, 0, -0.2).normalize(),
            impactPos: new THREE.Vector3(0, stageY + 1.15, 0),
          });
        } else if (mode === 'hit_overhead') {
          duelist.damage(1, new THREE.Vector3(0, stageY, 1.8), {
            hitZone: 'head',
            arc: 'overhead',
            heavy: true,
            forceMag: 1.2,
            sweepDir: new THREE.Vector3(0.2, -0.95, -0.25).normalize(),
            impactPos: new THREE.Vector3(0, stageY + 1.55, 0),
          });
        } else if (mode === 'death_slash') {
          duelist.damage(999, new THREE.Vector3(1.5, stageY, 1.8), {
            hitZone: 'torso',
            arc: 'slash',
            heavy: true,
            forceMag: 1.15,
            sweepDir: new THREE.Vector3(-0.92, -0.1, -0.35).normalize(),
            impactPos: new THREE.Vector3(0, stageY + 1.15, 0),
          });
        } else if (mode === 'death_overhead') {
          duelist.damage(999, new THREE.Vector3(0, stageY, 1.8), {
            hitZone: 'head',
            arc: 'overhead',
            heavy: true,
            forceMag: 1.25,
            sweepDir: new THREE.Vector3(0.15, -0.96, -0.2).normalize(),
            impactPos: new THREE.Vector3(0, stageY + 1.55, 0),
          });
        }
        stepDuelist(0.016);
      },
      setTrooperState: (mode: string) => {
        setSubjectVisible('clone');
        const cAny = cloneTrooper as unknown as Record<string, unknown>;
        cloneTrooper.setEnabled(true);
        cloneTrooper.alive = true;
        cloneTrooper.pos.set(0, stageY, 0);
        cloneTrooper.yaw = 0;
        cloneTrooper.vel.set(0, 0, 0);
        cAny.dyingT = 0;
        cAny.ragdoll = null;
        cAny.hitReactT = 0;
        cAny.crouching = false;
        cAny.crouchBlend = 0;
        cloneTrooper.avatar.body.position.set(0, 0, 0);
        cloneTrooper.avatar.body.rotation.set(0, 0, 0);
        benchState.trooperMode = mode;
        if (mode === 'hit') {
          cloneTrooper.damage(1, new THREE.Vector3(1.4, stageY, 1.6), {
            hitZone: 'torso',
            arc: 'slash',
            heavy: true,
            forceMag: 1.15,
            sweepDir: new THREE.Vector3(-0.9, 0.1, -0.4).normalize(),
            impactPos: new THREE.Vector3(0, stageY + 1.15, 0),
          });
        } else if (mode === 'death') {
          cloneTrooper.damage(999, new THREE.Vector3(1.4, stageY, 1.6), {
            hitZone: 'torso',
            arc: 'slash',
            heavy: true,
            forceMag: 1.15,
            sweepDir: new THREE.Vector3(-0.92, -0.1, -0.35).normalize(),
            impactPos: new THREE.Vector3(0, stageY + 1.15, 0),
          });
        }
        stepTrooper(0.016);
      },
      setCampaignRigState: (which: 'inquisitor' | 'b1' | 'autorig_clone', mode: CharPoseState | 'stagger' | 'sprint') => {
        setSubjectVisible(which);
        benchState.rigMode = mode;
        const pos = new THREE.Vector3(0, stageY, 0);
        if (which === 'inquisitor') {
          inquisitor.group.position.copy(pos);
          if (mode === 'hit') inquisitor.triggerDirectionalHit(-0.9, 0, -0.35, 'slash');
          if (mode === 'dead') inquisitor.triggerDirectionalDeath(-0.9, -0.1, -0.35, 'slash');
          inquisitor.syncPose(benchState.simTime, mode === 'sprint' || mode === 'stagger' ? 'idle' : mode, 0.016);
        } else if (which === 'b1') {
          b1.group.position.copy(pos);
          if (mode === 'hit') b1.triggerDirectionalHit(-0.9, 0, -0.35, 'slash');
          if (mode === 'dead') b1.triggerDirectionalDeath(-0.9, -0.1, -0.35, 'slash');
          b1.syncPose(benchState.simTime, mode === 'sprint' || mode === 'stagger' ? 'walk' : mode, 0.016);
        } else if (which === 'autorig_clone') {
          cloneP1.group.position.copy(pos);
          cloneP1.syncPose(benchState.simTime, mode === 'sprint' || mode === 'stagger' ? 'walk' : mode, 0.016);
        }
      },
      step: (dt: number, frames = 1) => {
        const subDt = Math.max(0.001, dt);
        for (let i = 0; i < frames; i++) {
          benchState.simTime += subDt;
          this.time = benchState.simTime;
          this.fx.update(subDt);
          if (benchState.subject === 'mace') stepMace(subDt);
          else if (benchState.subject === 'duelist') stepDuelist(subDt);
          else if (benchState.subject === 'clone') stepTrooper(subDt);
          else if (benchState.subject === 'inquisitor') {
            const st = benchState.rigMode;
            inquisitor.syncPose(benchState.simTime, st === 'sprint' || st === 'stagger' ? 'idle' : st, subDt, {
              moveSpeed01: st === 'sprint' ? 1 : st === 'walk' ? 0.65 : 0,
            });
          } else if (benchState.subject === 'b1') {
            const st = benchState.rigMode;
            b1.syncPose(benchState.simTime, st === 'sprint' || st === 'stagger' ? 'walk' : st, subDt, {
              moveSpeed01: st === 'sprint' ? 1 : 0.72,
            });
          } else if (benchState.subject === 'autorig_clone') {
            const st = benchState.rigMode;
            cloneP1.syncPose(benchState.simTime, st === 'sprint' || st === 'stagger' ? 'walk' : st, subDt, {
              moveSpeed01: st === 'sprint' ? 1 : 0.72,
            });
          }
        }
        // Track subject smoothly at exact bench offset
        const target = new THREE.Vector3(0, stageY + benchState.camLookY, 0);
        this.camera.position.set(benchState.camOff.x, stageY + benchState.camOff.y, benchState.camOff.z);
        this.camera.lookAt(target);
        if (this.renderer.shadowMap.enabled) this.renderer.shadowMap.needsUpdate = true;
        this.cinematic.updateCameraAndSun(this.world?.sun);
        this.syncSkyboxesToCamera(this.camera);
        this.cinematic.render();
      },
    };

    win.__animbench = api;
    api.setMaceState('idle');
    api.step(0.016, 4);
    win.__animbenchReady = true;
  }

  private ensureShowcaseScene(): void {
    if (this.showcaseScene) return;
    const sc = new THREE.Scene();
    sc.background = new THREE.Color(0x040812);
    sc.environment = this.scene.environment;
    sc.fog = new THREE.FogExp2(0x040812, 0.0022);

    // Studio Battlefront-II hangar 3-point lighting (constant light count = 3!)
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.75);
    keyLight.position.set(16, 22, 18);
    sc.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x6ecbff, 1.55);
    rimLight.position.set(-18, 10, -20);
    sc.add(rimLight);
    const fillLight = new THREE.HemisphereLight(0x7ca6d8, 0x1a2234, 0.88);
    sc.add(fillLight);

    // Crisp deep-space starfield shell surrounding the showcase bay
    const starCount = 900;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const r = 180 + Math.random() * 120;
      const sr = Math.sqrt(Math.max(0, 1 - u * u));
      starPos[i * 3] = Math.cos(th) * sr * r;
      starPos[i * 3 + 1] = u * r;
      starPos[i * 3 + 2] = Math.sin(th) * sr * r;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({ color: 0xdcecff, size: 1.05, sizeAttenuation: true, transparent: true, opacity: 0.78 });
    sc.add(new THREE.Points(starGeo, starMat));

    // Sleek holographic hangar turntable ring beneath the inspected asset
    const ringGeo = new THREE.RingGeometry(5.6, 5.85, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x4fd8ff,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.name = 'ShowcaseRing';
    sc.add(ring);

    const holder = new THREE.Group();
    sc.add(holder);
    this.showcaseScene = sc;
    this.showcaseShipHolder = holder;
    this.showcaseCam = new THREE.PerspectiveCamera(42, innerWidth / Math.max(1, innerHeight), 0.08, 1200);
  }

  /** Open the full-screen interactive 3D Showcase viewer for any catalog entry (Starfighters, Walkers, Speeders, Characters, Capitals). */
  public async openShowcaseItem(item: ShowcaseItem, preserveCamera = false): Promise<void> {
    this.ensureShowcaseScene();
    this.input.lockSuppressed = true;
    this.input.exitLock();
    this.setShowcaseHudHidden(true);
    this.showcaseActive = true;
    this.showcaseCurrentItem = item;
    this.renderer.domElement.classList.add('activeScene');

    const tok = ++this.showcaseLoadToken;
    let built: Awaited<ReturnType<typeof buildShowcaseModel>>;
    try {
      built = await buildShowcaseModel(item, this.isMobileGraphics);
    } catch (err) {
      console.warn('openShowcaseItem fallback:', err);
      return;
    }
    if (tok !== this.showcaseLoadToken || !this.showcaseActive) return;

    const holder = this.showcaseShipHolder!;
    while (holder.children.length > 0) {
      holder.remove(holder.children[0]);
    }
    this.showcaseBuilt = built;
    this.showcaseState = {
      sfoilsOpen: true,
      airbrakesOpen: false,
      enginesLit: false,
      actionActive: false,
      sfoilBlend: 1,
      airbrakeBlend: 0,
    };

    const obj = built.root;
    holder.add(obj);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(0.5, size.x, size.y, size.z);
    // Normalize extreme capital ships / tiny weapons into a comfortable showcase scale (~12m max span)
    const targetSpan = item.category === 'capitals' ? 16 : item.category === 'troopers' ? 3.2 : 11;
    const normScale = targetSpan / maxDim;
    obj.scale.multiplyScalar(normScale);
    obj.position.sub(center.multiplyScalar(normScale));

    holder.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(obj);
    const size2 = box2.getSize(new THREE.Vector3());
    const radius = Math.max(1.2, size2.length() * 0.5);

    const ring = this.showcaseScene!.getObjectByName('ShowcaseRing');
    if (ring) {
      const rScale = Math.max(0.32, radius / 5.4);
      ring.scale.setScalar(rScale);
      ring.position.set(0, -size2.y * 0.52 - 0.35, 0);
    }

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
  }

  /** Backward-compatible helper for opening any starfighter variant & livery in full-screen Showcase. */
  public openShipShowcase(variant: ShipVariant, livery?: FiresprayLivery): void {
    const match =
      SHOWCASE_ITEMS.find(
        (it) => it.kind === 'ship' && it.shipVariant === variant && (livery ? it.livery === livery : true),
      ) ??
      findShowcaseItem(`ship_${variant}`) ?? {
        id: `ship_${variant}`,
        category: 'starfighters' as const,
        name: variant.toUpperCase(),
        faction: 'Fleet',
        role: 'Starfighter',
        credit: '3D Model: Star Wars: Fate of the Galaxy / OpenGalaxy community assets',
        kind: 'ship' as const,
        shipVariant: variant,
        livery,
        features: ['engines'] as const,
      };
    void this.openShowcaseItem(match);
  }

  public closeShipShowcase(): void {
    this.showcaseLoadToken++;
    this.showcaseActive = false;
    this.showcaseCurrentItem = null;
    this.showcaseBuilt = null;
    this.input.lockSuppressed = false;
    this.setShowcaseHudHidden(false);
    if (this.showcaseShipHolder) {
      while (this.showcaseShipHolder.children.length > 0) {
        this.showcaseShipHolder.remove(this.showcaseShipHolder.children[0]);
      }
    }
    if (!this.started) {
      this.renderer.domElement.classList.remove('activeScene');
    }
  }

  public orbitShipShowcase(dYaw: number, dPitch: number): void {
    this.showcaseTargetYaw += dYaw;
    this.showcaseTargetPitch = Math.max(-1.25, Math.min(1.25, this.showcaseTargetPitch + dPitch));
    this.showcaseAutoSpin = false;
    this.showcaseAutoResumeT = 3.8;
  }

  public zoomShipShowcase(mult: number): void {
    this.showcaseTargetDist = Math.max(
      this.showcaseBaseDist * 0.36,
      Math.min(this.showcaseBaseDist * 2.5, this.showcaseTargetDist * mult),
    );
  }

  public resetShipShowcaseCamera(): void {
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
    this.audio.dialogueChime('passive');
    return this.showcaseState.sfoilsOpen;
  }

  public toggleShowcaseAirbrakes(): boolean {
    this.showcaseState.airbrakesOpen = !this.showcaseState.airbrakesOpen;
    this.audio.dialogueChime('passive');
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
    this.audio.dialogueChime('passive');
    return this.showcaseState.enginesLit;
  }

  public toggleShowcaseAction(): boolean {
    this.showcaseState.actionActive = !this.showcaseState.actionActive;
    if (this.showcaseCurrentItem?.kind === 'mace_windu') {
      if (this.showcaseState.actionActive) this.audio.saberOn();
      else this.audio.saberOff();
    } else {
      this.audio.dialogueChime('passive');
    }
    return this.showcaseState.actionActive;
  }

  public async cycleShowcaseLivery(): Promise<ShowcaseItem | null> {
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
      cur.shipVariant === 'eta2_utapau' ||
      cur.shipVariant === 'eta2_yoda'
    ) {
      const order = [
        'ship_eta2_anakin',
        'ship_eta2_obiwan',
        'ship_eta2_ahsoka',
        'ship_eta2_mace',
        'ship_eta2_mustafar',
        'ship_eta2_utapau',
        'ship_eta2_yoda',
      ];
      const idx = order.indexOf(cur.id);
      nextId = order[(idx + 1) % order.length];
    }
    if (!nextId) return null;
    const nextItem = findShowcaseItem(nextId);
    if (!nextItem) return null;
    const prevSfoils = this.showcaseState.sfoilsOpen;
    const prevEngines = this.showcaseState.enginesLit;
    await this.openShowcaseItem(nextItem, true);
    this.showcaseState.sfoilsOpen = prevSfoils;
    this.showcaseState.enginesLit = prevEngines;
    if (this.showcaseBuilt) {
      for (const p of this.showcaseBuilt.plumes) p.visible = prevEngines;
    }
    this.audio.dialogueChime('passive');
    return nextItem;
  }

  private renderShowcase(dt: number): void {
    if (!this.showcaseScene || !this.showcaseCam) return;
    this.showcaseElapsed += dt;
    const pad = this.input.pad;
    if (pad.connected) {
      if (Math.abs(pad.rx) > 0.14 || Math.abs(pad.ry) > 0.14) {
        this.orbitShipShowcase(-pad.rx * 2.1 * dt, pad.ry * 1.6 * dt);
      }
      const trigZoom = pad.rt - pad.lt;
      if (Math.abs(trigZoom) > 0.08) {
        this.zoomShipShowcase(1 - trigZoom * 1.25 * dt);
      }
    }
    if (this.showcaseAutoResumeT > 0) {
      this.showcaseAutoResumeT -= dt;
      if (this.showcaseAutoResumeT <= 0) this.showcaseAutoSpin = true;
    }
    if (this.showcaseAutoSpin) {
      this.showcaseTargetYaw += 0.34 * dt;
    }

    const dampK = 1 - Math.exp(-11 * dt);
    this.showcaseYaw += (this.showcaseTargetYaw - this.showcaseYaw) * dampK;
    this.showcasePitch += (this.showcaseTargetPitch - this.showcasePitch) * dampK;
    this.showcaseDist += (this.showcaseTargetDist - this.showcaseDist) * dampK;

    // Animate interactive features (S-foils, Snowspeeder airbrakes, engines, walk/action!)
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
        const buffet = st.airbrakeBlend * Math.sin(this.showcaseElapsed * 28) * 0.015;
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
        const flick = 0.92 + Math.sin(this.showcaseElapsed * 38) * 0.14;
        for (const p of this.showcaseBuilt.plumes) {
          p.scale.set(1, 1, flick);
        }
      }

      if (this.showcaseBuilt.animate) {
        this.showcaseBuilt.animate(dt, this.showcaseElapsed, st);
      }
    }

    const aspect = innerWidth / Math.max(1, innerHeight);
    if (Math.abs(this.showcaseCam.aspect - aspect) > 1e-4) {
      this.showcaseCam.aspect = aspect;
      this.showcaseCam.updateProjectionMatrix();
    }
    const cosP = Math.cos(this.showcasePitch);
    const sinP = Math.sin(this.showcasePitch);
    this.showcaseCam.position.set(
      Math.sin(this.showcaseYaw) * cosP * this.showcaseDist,
      sinP * this.showcaseDist,
      Math.cos(this.showcaseYaw) * cosP * this.showcaseDist,
    );
    this.showcaseCam.lookAt(0, 0, 0);
    this.renderer.setViewport(0, 0, innerWidth, innerHeight);
    this.renderer.setScissorTest(false);
    this.renderer.render(this.showcaseScene, this.showcaseCam);
  }

  private renderSplitscreen(): void {
    const W = innerWidth;
    const H = innerHeight;
    const halfH = Math.max(1, Math.floor(H * 0.5));
    const topH = Math.max(1, H - halfH);

    this.camera.aspect = W / topH;
    this.camera.updateProjectionMatrix();
    this.camera2.aspect = W / halfH;
    this.camera2.updateProjectionMatrix();

    // Top Viewport: Player 1
    if (this.assault?.active) {
      this.activeShip?.prepareViewportVisibility(this.shipCamMode === 'cockpit');
      this.assault.p2Ship?.prepareViewportVisibility(false);
      if (this.shipCamMode === 'cockpit' && this.activeShip?.cockpitRoot) {
        this.syncCockpitLights(true, this.activeShip.cockpitRoot, this.activeShip.variant, this.activeShip.spec.laserColor, this.activeShip.getCockpitMuzzleFlashIntensity());
      } else {
        this.syncCockpitLights(false);
      }
    } else if (this.podrace?.active) {
      if (this.activeHover instanceof Podracer) {
        this.activeHover.setFirstPersonMode(this.podCamMode === 'cockpit');
      }
      this.podrace.p2Pod?.setFirstPersonMode(false);
    }
    this.syncSkyboxesToCamera(this.camera);
    this.renderer.setViewport(0, halfH, W, topH);
    this.renderer.setScissor(0, halfH, W, topH);
    this.renderer.setScissorTest(true);
    this.renderer.render(this.scene, this.camera);

    // Bottom Viewport: Player 2
    if (this.assault?.active) {
      this.activeShip?.prepareViewportVisibility(false);
      this.assault.p2Ship?.prepareViewportVisibility(this.p2CamMode === 'cockpit');
      if (this.p2CamMode === 'cockpit' && this.assault.p2Ship?.cockpitRoot) {
        this.syncCockpitLights(true, this.assault.p2Ship.cockpitRoot, this.assault.p2Ship.variant, this.assault.p2Ship.spec.laserColor, this.assault.p2Ship.getCockpitMuzzleFlashIntensity());
      } else {
        this.syncCockpitLights(false);
      }
    } else if (this.podrace?.active) {
      if (this.activeHover instanceof Podracer) {
        this.activeHover.setFirstPersonMode(false);
      }
      this.podrace.p2Pod?.setFirstPersonMode(this.p2CamMode === 'cockpit');
    }
    this.syncSkyboxesToCamera(this.camera2);
    this.renderer.setViewport(0, 0, W, halfH);
    this.renderer.setScissor(0, 0, W, halfH);
    this.renderer.setScissorTest(true);
    this.renderer.render(this.scene, this.camera2);

    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, W, H);
  }

  private updateStormRainAudio() {
    const inRespawnPicker = this.isRespawnPickerOpen();
    const modalBlocking = !!this.isUiModalOpen?.() && !inRespawnPicker;
    if (!this.started || this.paused || modalBlocking) {
      this.audio.stormRain(0);
      return;
    }
    const inCockpit = this.player.mode === 'ship' && this.shipCamMode === 'cockpit';
    const assaultRain = this.assault ? this.assault.getDesiredRainLevel() : 0;
    if (assaultRain > 0) {
      this.audio.stormRain(assaultRain, inCockpit);
      return;
    }
    if (this.campaign?.active) {
      const campRain = this.campaign.getDesiredRainLevel();
      this.audio.stormRain(campRain, inCockpit);
      return;
    }
    if (this.order66?.active && !this.order66.completed) {
      const rainAlpha = 1 - smoothstep(410, 580, this.camera.position.y);
      this.audio.stormRain(rainAlpha, inCockpit);
      return;
    }
    this.audio.stormRain(0);
  }

  private update(dt: number, realDt = dt) {
    const p = this.player, inp = this.input;
    const inHangarLock = !!(
      this.coruscantCity?.active ||
      this.republicCommando?.active ||
      this.campaign?.isCutsceneActive() ||
      this.nonnah?.isCutsceneActive() ||
      this.corellia?.isCutsceneActive() ||
      this.kile2?.isCutsceneActive() ||
      this.rogue?.isCutsceneActive() ||
      this.scarifBattle?.isCutsceneActive() ||
      this.sullust?.inHangar ||
      this.sullust?.isLaunchingFromHangar ||
      this.jediStarfighter?.inHangar ||
      this.jediStarfighter?.isLaunchingFromHangar
    );
    if (!inHangarLock) {
      this.handleInteract();
      switch (p.mode) {
        case 'foot': {
          // Ghost of Tsushima camera: mouse ALWAYS smoothly orbits freely during lightsaber combat!
          this.cam.mouseLook(inp, this.time, true, realDt, true);
          p.footPre(realDt);
          break;
        }
        case 'skate': this.skate.pre(dt); break;
        case 'car': this.cam.mouseLook(inp, this.time, true, dt, true); this.activeCar!.pre(); break;
        case 'hover': this.cam.mouseLook(inp, this.time, true, dt, true); this.activeHover!.pre(); break;
        case 'ship': this.ship.pre(dt); break;
      }
      const stepDt = this.perfTier <= 1 ? 1 / 60 : FIXED;
      const maxSteps = this.perfTier <= 0 ? 2 : this.perfTier === 1 ? 2 : 5;
      // 15% substep hysteresis prevents 60 Hz 2-vs-3 substep frame-pacing oscillation
      const steps = Math.min(maxSteps, Math.max(1, Math.ceil(dt / (stepDt * 1.15))));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        switch (p.mode) {
          case 'foot': p.footFixed(h); break;
          case 'skate': this.skate.fixed(h); p.pos.copy(this.skate.pos); break;
          case 'car': p.pos.copy(this.activeCar!.pos); break;
          case 'hover': p.pos.copy(this.activeHover!.pos); break;
          case 'ship': p.pos.copy(this.ship.pos); break;
        }
        for (const c of this.cars) if (c.group.visible && (c.occupied || c.speed > 0.05 || c.airborne)) c.fixed(h);
        for (const hv of this.hovers) if (hv.group.visible && (hv.occupied || Math.abs(hv.speed) > 0.05 || hv.vel.lengthSq() > 0.01)) hv.fixed(h);
        for (const s of this.ships) if (s.group.visible) s.fixed(h);
        if (p.mode !== 'foot') p.updateForceProps(h);
      }
    }
    if (p.mode !== 'foot') {
      if (this.time - p.lastHurt > 5) p.health = Math.min(100, p.health + 5 * dt);
      p.force = Math.min(100, p.force + 12 * dt);
    }
    if (this.assault?.active) {
      this.assault.update(dt);
    } else if (this.nonnah?.active) {
      this.nonnah.update(dt);
    } else if (this.sullust?.active) {
      this.sullust.update(dt);
    } else if (this.corellia?.active) {
      this.corellia.update(dt);
    } else if (this.kile2?.active) {
      this.kile2.update(dt);
    } else if (this.rogue?.active) {
      this.rogue.update(dt);
    } else if (this.scarifBattle?.active) {
      this.scarifBattle.update(dt);
    } else if (this.jediStarfighter?.active) {
      this.jediStarfighter.update(dt);
    } else if (this.podrace?.active) {
      this.podrace.update(dt);
    } else if (this.coruscantCity?.active) {
      this.coruscantCity.update(dt);
    } else if (this.republicCommando?.active) {
      this.republicCommando.update(dt);
    } else if (this.campaign?.active) {
      this.enemies.update(dt);
      this.campaign.update(dt);
    } else {
      this.enemies.update(dt);
      this.space.update(dt);
      if (this.order66.active) this.order66.update(dt);
    }
    this.bolts.update(
      dt,
      this.boltCollide,
      (b) => this.fx.burst(b.pos, b.team === 'enemy' ? 0xff6040 : 0x80ff90, 6, 3, { life: 0.3 }),
      (mPos, trailCol) => {
        // High-visibility torpedo / concussion / discord missile comet streak!
        this.fx.burst(mPos, trailCol ?? 0x70f0ff, 2, 1.4, { life: 0.55, gravity: 0, drag: 1.5 });
        this.fx.burst(mPos, 0xffffff, 1, 0.6, { life: 0.32, gravity: 0, drag: 2.0 });
      },
    );
    this.fx.update(dt);
    this.debris.update(dt);
    this.crashes.update(dt);
    this.hyperspace.update(dt);
    this.scorch.update(dt);
    if (!this.order66.active && !this.campaign.active && !this.assault.active && !this.nonnah.active && !this.sullust.active && !this.corellia.active && !this.kile2.active && !this.rogue.active && !this.scarifBattle.active && !this.jediStarfighter.active && !this.republicCommando.active && !this.podrace.active) {
      this.collectShards();
      this.trackAreas();
    }

    if (!this.order66.active && !this.campaign.active && !this.assault.active && !this.nonnah.active && !this.sullust.active && !this.corellia.active && !this.kile2.active && !this.rogue.active && !this.scarifBattle.active && !this.jediStarfighter.active && !this.republicCommando.active && !this.podrace.active && p.mode === 'foot' && !p.dead) {
      if (Math.hypot(p.pos.x - TEMPLE.x, p.pos.z - TEMPLE.z) < 160) p.respawnPoint.set(TEMPLE.x, 0, TEMPLE.z + 70);
      else if (Math.hypot(p.pos.x - SPAWNS.player.x, p.pos.z - SPAWNS.player.z) < 300) p.respawnPoint.set(SPAWNS.player.x, 0, SPAWNS.player.z);
    }
  }

  public syncCockpitLights(
    active: boolean,
    cockpitRoot?: THREE.Object3D | null,
    variant?: ShipVariant,
    laserColor?: number,
    muzzleIntensity = 0,
  ): void {
    if (!active || !cockpitRoot) {
      this.cockpitDashLight.intensity = 0;
      this.cockpitRimLight.intensity = 0;
      this.cockpitMuzzleLight.intensity = 0;
      return;
    }
    cockpitRoot.updateMatrixWorld(true);
    if (variant === 'tridroid' || variant === 'vulture' || variant === 'vulture_tpm' || variant === 'hyena') {
      this.cockpitDashLight.color.setHex(0xff4428);
      this.cockpitDashLight.distance = 3.8;
      this.cockpitDashLight.intensity = 0.30;
      this.cockpitDashLight.position.copy(cockpitRoot.localToWorld(this._ckLightTmp.set(0, 0.12, 0.32)));
      this.cockpitRimLight.intensity = 0;
    } else if (variant === 'laat') {
      this.cockpitDashLight.color.setHex(0x88f0b0);
      this.cockpitDashLight.distance = 3.6;
      this.cockpitDashLight.intensity = 0.34;
      this.cockpitDashLight.position.copy(cockpitRoot.localToWorld(this._ckLightTmp.set(0, 0.12, 0.10)));
      this.cockpitRimLight.intensity = 0;
    } else {
      this.cockpitDashLight.color.setHex(0xa8dcff);
      this.cockpitDashLight.distance = 4.5;
      this.cockpitDashLight.intensity = 0.36;
      this.cockpitDashLight.position.copy(cockpitRoot.localToWorld(this._ckLightTmp.set(0, 0.18, -0.08)));
      this.cockpitRimLight.color.setHex(0xdce8ff);
      this.cockpitRimLight.distance = 4.5;
      this.cockpitRimLight.intensity = 0.24;
      this.cockpitRimLight.position.copy(cockpitRoot.localToWorld(this._ckLightTmp.set(0, 0.25, -0.35)));
    }
    this.cockpitMuzzleLight.color.setHex(laserColor ?? 0xffffff);
    this.cockpitMuzzleLight.intensity = muzzleIntensity;
    this.cockpitMuzzleLight.position.copy(cockpitRoot.localToWorld(this._ckLightTmp.set(0, 0.35, 1.65)));

    const sun = this.world?.sun;
    if (sun) {
      this._ckSunDir.copy(sun.position).sub(sun.target.position);
      if (this._ckSunDir.lengthSq() < 1e-4) {
        this._ckSunDir.set(0.45, 0.72, 0.52);
      } else {
        this._ckSunDir.normalize();
      }
      this._ckSunCol.copy(sun.color);
    } else {
      this._ckSunDir.set(0.45, 0.72, 0.52).normalize();
      this._ckSunCol.setHex(0xfff1dc);
    }
    const hemi = this.world?.hemi;
    if (hemi) {
      this._ckSkyCol.copy(hemi.color);
    } else {
      this._ckSkyCol.setHex(0x7cb8ea);
    }
    syncCockpitShaderLighting(
      this._ckSunDir,
      cockpitRoot,
      this._ckSunCol,
      this._ckSkyCol,
      this.cockpitDashLight.color.getHex(),
      laserColor ?? 0xffffff,
      muzzleIntensity,
      this.time,
    );
  }

  private visuals(dt: number) {
    this.syncCockpitLights(false);
    if (this.coruscantCity?.active || this.republicCommando?.active) {
      this.playerSaberLight.intensity = 0;
      this.player.avatar.setVisible(false);
      this.audio.listener.copy(this.camera.position);
      this.hud.touchControls.update();
      this.hudFrameToggle = (this.hudFrameToggle + 1) & 1;
      const throttleHud = this.perfTier <= 0 && !this.smallScreen;
      if (!throttleHud || this.hudFrameToggle === 0) {
        this.hud.update(throttleHud ? dt * 2 : dt);
      }
      return;
    }
    const p = this.player;
    const av = p.avatar;
    switch (p.mode) {
      case 'foot': {
        if (this.sullust?.inHangar || this.jediStarfighter?.inHangar) {
          av.setVisible(false);
          break;
        }
        if (this.campaign?.isCutsceneActive()) {
          break;
        }
        p.footFrame(dt);
        const orbitDist = (p.saberOn ? 3.5 : 4.2) - p.blockZoom * 0.85;
        if (this.isInSphericalMode()) {
          _camTarget.copy(p.pos).addScaledVector(p.surfUp, 1.5);
          this.cam.orbitSpherical(_camTarget, p.surfUp, orbitDist, dt || 1 / 60, p.saberOn ? 0.28 + p.blockZoom * 0.16 : 0, p.getCameraTrackTarget()?.pos ?? null);
        } else {
          _camTarget.copy(p.pos);
          _camTarget.y += 1.5;
          this.cam.orbit(_camTarget, orbitDist, dt || 1 / 60, p.saberOn ? 0.28 + p.blockZoom * 0.16 : 0, p.getCameraTrackTarget()?.pos ?? null);
        }
        break;
      }
      case 'skate': av.setVisible(true); this.skate.frame(dt || 1 / 60); break;
      case 'car': {
        av.setVisible(false);
        const c = this.activeCar!;
        this.cam.chase(c.pos, c.forward, UP, 7.2, 2.25, 9, dt || 1 / 60, 9);
        break;
      }
      case 'hover': {
        const hv = this.activeHover!;
        const isPod = hv instanceof Podracer;
        if (isPod) {
          const effPodCam: ShipCamMode = this.vr?.isActive() ? 'cockpit' : this.podCamMode;
          if (effPodCam === 'cockpit') {
            av.setVisible(false);
            hv.setFirstPersonMode(true);
            hv.getCockpitCameraPose(_a, _b, _v);
            const wantFov = 76;
            const wantNear = 0.04;
            if (Math.abs(this.camera.fov - wantFov) > 0.01 || this.camera.near !== wantNear) {
              this.camera.fov = wantFov;
              this.camera.near = wantNear;
              this.camera.updateProjectionMatrix();
            }
            this.cam.firstPerson(_a, _b, _v, dt || 1 / 60);
          } else {
            hv.setFirstPersonMode(false);
            hv.poseRider(av, dt || 1 / 60);
            const closeCam = effPodCam === 'close';
            const wantFov = THREE.MathUtils.clamp(
              (closeCam ? 69 : 72) + hv.speed * (closeCam ? 0.12 : 0.22) + (hv.boosting ? (closeCam ? 5 : 9) : 0),
              69,
              92,
            );
            const nextFov = THREE.MathUtils.lerp(this.camera.fov, wantFov, 1 - Math.exp(-4 * (dt || 1 / 60)));
            if (Math.abs(nextFov - this.camera.fov) > 0.01 || this.camera.near !== 0.1) {
              this.camera.fov = nextFov;
              this.camera.near = 0.1;
              this.camera.updateProjectionMatrix();
            }
            this.cam.chase(hv.pos, hv.forward, this.isInSphericalMode() ? hv.up : UP, closeCam ? 6.8 : 9.5, closeCam ? 2.0 : 2.6, 18, dt || 1 / 60, closeCam ? 12 : 8.5);
          }
        } else {
          hv.poseRider(av, dt || 1 / 60);
          const wantFov = THREE.MathUtils.clamp(72 + hv.speed * 0.22 + (hv.boosting ? 9 : 0), 72, 92);
          const nextFov = THREE.MathUtils.lerp(this.camera.fov, wantFov, 1 - Math.exp(-4 * (dt || 1 / 60)));
          if (Math.abs(nextFov - this.camera.fov) > 0.01 || this.camera.near !== 0.1) {
            this.camera.fov = nextFov;
            this.camera.near = 0.1;
            this.camera.updateProjectionMatrix();
          }
          this.cam.chase(hv.pos, hv.forward, this.isInSphericalMode() ? hv.up : UP, 5.4, 1.9, 11, dt || 1 / 60, 8.5);
        }
        break;
      }
      case 'ship':
        av.setVisible(false);
        if (
          this.nonnah?.isCutsceneActive() ||
          this.corellia?.isCutsceneActive() ||
          this.kile2?.isCutsceneActive() ||
          this.rogue?.isCutsceneActive() ||
          this.scarifBattle?.isCutsceneActive() ||
          this.campaign?.isCutsceneActive() ||
          this.sullust?.isLaunchingFromHangar ||
          this.jediStarfighter?.isLaunchingFromHangar
        ) break;
        if (this.vr?.isActive()) {
          this.ship.updateCameraFor(dt || 1 / 60, this.cam, 'cockpit', true);
        } else {
          this.ship.frame(dt || 1 / 60);
        }
        break;
    }

    // Sync single permanent scene-root player saber PointLight (intensity=0 when off or in vehicle -> zero NUM_POINT_LIGHTS changes)
    const saberActiveOnFoot =
      p.mode === 'foot' &&
      !this.sullust?.inHangar &&
      !this.jediStarfighter?.inHangar &&
      av.saber.group.visible &&
      av.saber.lightIntensity > 0.001;
    if (saberActiveOnFoot) {
      av.saber.getLightWorldPos(this._saberLightPos);
      this.playerSaberLight.position.copy(this._saberLightPos);
      this.playerSaberLight.color.copy(av.saber.lightColor);
      this.playerSaberLight.intensity = av.saber.lightIntensity;
    } else {
      this.playerSaberLight.intensity = 0;
    }

    // Update Player 2 camera rig when 2P Splitscreen is active
    if (this.assault?.active && this.assault.splitscreenMode !== 'off' && this.assault.p2Ship) {
      this.assault.p2Ship.updateCameraFor(dt || 1 / 60, this.cam2, this.p2CamMode, false);
    } else if (this.podrace?.active && this.podrace.splitscreen && this.podrace.p2Pod) {
      const p2Pod = this.podrace.p2Pod;
      p2Pod.syncVisual(dt);
      if (this.p2CamMode === 'cockpit') {
        p2Pod.setFirstPersonMode(true);
        p2Pod.getCockpitCameraPose(_a, _b, _v);
        if (Math.abs(this.camera2.fov - 76) > 0.01 || this.camera2.near !== 0.04) {
          this.camera2.fov = 76;
          this.camera2.near = 0.04;
          this.camera2.updateProjectionMatrix();
        }
        this.cam2.firstPerson(_a, _b, _v, dt || 1 / 60);
      } else {
        p2Pod.setFirstPersonMode(false);
        const close2 = this.p2CamMode === 'close';
        const wantFov2 = THREE.MathUtils.clamp(
          (close2 ? 69 : 72) + p2Pod.speed * 0.18 + (p2Pod.boosting ? 7 : 0),
          69,
          90,
        );
        if (Math.abs(this.camera2.fov - wantFov2) > 0.01 || this.camera2.near !== 0.1) {
          this.camera2.fov = wantFov2;
          this.camera2.near = 0.1;
          this.camera2.updateProjectionMatrix();
        }
        this.cam2.chase(p2Pod.pos, p2Pod.forward, UP, close2 ? 6.8 : 9.5, close2 ? 2.0 : 2.6, 18, dt || 1 / 60, close2 ? 12 : 8.5);
      }
    }
    for (const c of this.cars) if (c.group.visible) c.syncVisual(dt);
    for (const hv of this.hovers) if (hv.group.visible) hv.syncVisual(dt);
    for (const s of this.ships) if (s.group.visible) s.sync();
    // Update Verlet cloth-physics denim jeans & Clone helmet + cloak AFTER all animations & leg IK have run!
    // Optimization: skip cloth simulation completely when avatar is hidden inside a ship/car, and throttle to 30 Hz in Mobile mode!
    const avatarVisible = p.mode === 'foot' || p.mode === 'skate' || p.mode === 'hover';
    if (avatarVisible) {
      this.clothFrameToggle = (this.clothFrameToggle + 1) & 1;
      const throttleCloth = this.perfTier <= 0 && !this.smallScreen;
      if (!throttleCloth || this.clothFrameToggle === 0) {
        const clothDt = throttleCloth ? dt * 2 : dt;
        av.updateJeans(clothDt);
        av.updateGear(clothDt);
      }
    }
    const inDedicatedMode = !!(this.assault?.active || this.campaign?.active || this.nonnah?.active || this.sullust?.active || this.corellia?.active || this.kile2?.active || this.rogue?.active || this.scarifBattle?.active || this.jediStarfighter?.active || this.podrace?.active);
    if (!inDedicatedMode && !this.order66?.active) {
      this.world.updateFX(this.time, dt);
    }

    const fp = this.focusPos();
    // Seamless atmosphere -> orbit transition (works naturally whenever flying up in any starfighter!)
    if (!inDedicatedMode) {
      const climbRate = p.mode === 'ship' && this.ship.state === 'flying' ? this.ship.forward.y * this.ship.speed : 0;
      const shipSpd = p.mode === 'ship' ? this.ship.speed : 0;
      this.space.updateEnvironment(fp.y, dt, shipSpd, climbRate);

      // Only drive Meridian Isle default sun offset when not in Starship Assault / Nonnah / Tatooine Podrace
      this.positionFollowSun(fp, this.sunDirUnit, 250);
    }

    if (!inDedicatedMode && !this.order66?.active) {
      for (const s of this.world.shards) {
        if (!s.taken) {
          s.mesh.rotation.y += dt * 1.6;
          s.mesh.position.y = s.pos.y + Math.sin(this.time * 2 + s.pos.x) * 0.22;
        }
      }
    }

    // Audio
    this.audio.listener.copy(this.camera.position);
    const car = p.mode === 'car' ? this.activeCar : null;
    this.audio.engine(!!car && dt > 0, car ? car.rpm : 0, car ? car.throttle : 0);
    this.audio.hum(p.mode === 'foot' && dt > 0 ? av.saber.extended : 0, av.saber.tipSpeed);
    this.audio.grind(p.mode === 'skate' && !!this.skate.grind && dt > 0);
    const hv = p.mode === 'hover' ? this.activeHover : null;
    const jetOn = (p.mode === 'ship' && this.ship.state === 'flying') || !!hv;
    this.audio?.shipEngine(
      jetOn && dt > 0,
      hv ? hv.speed * 1.8 : this.ship.speed,
      hv ? hv.boosting : this.ship.boosting,
      p.mode === 'ship' ? this.ship.variant : hv instanceof SpeederBike ? 'speeder_bike' : undefined,
    );
    this.audio.speedForce(p.mode === 'foot' && dt > 0 ? p.flashIntensity : 0);
    if (p.mode !== 'skate' || dt === 0) {
      this.audio.skateRoll(0, false);
      this.audio.powerslide(0);
    }
    this.hudFrameToggle = (this.hudFrameToggle + 1) & 1;
    const throttleHud = this.perfTier <= 0 && !this.smallScreen;
    if (!throttleHud || this.hudFrameToggle === 0) {
      this.hud.update(throttleHud ? dt * 2 : dt);
    }
  }

  private collectShards() {
    const fp = this.focusPos();
    const r = this.player.mode === 'ship' ? 12 : this.player.mode === 'car' || this.player.mode === 'hover' ? 4.5 : 2.3;
    for (const s of this.world.shards) {
      if (s.taken) continue;
      if (s.pos.distanceTo(fp) < r + (this.player.mode === 'foot' ? 0.6 : 0)) {
        s.taken = true; s.mesh.visible = false;
        const n = this.world.shards.filter((x) => x.taken).length;
        this.hud.toast(`Data shard collected (${n}/${this.world.shards.length})`, '#5ff0ff');
        this.fx.burst(s.pos, 0x5ff0ff, 44, 6.5, { life: 0.6, gravity: 0 });
        this.input.rumble(100, 0.4, 0.25);
        this.research.log('shard_collected', { index: this.world.shards.indexOf(s), mode: this.player.mode });
      }
    }
  }

  private resolveOpenWorldMusic(dt: number): MusicTrack {
    const fp = this.focusPos();
    if (this.space?.inSpace) {
      this.openWorldCombatHoldT = 0;
      this.openWorldCombatMood = null;
      const hangar = this.space.getHangarAt(fp);
      const battle = this.space.getBattleStatus();
      if (battle.activeMeltdown) return 'star_destroyer';
      if (hangar) {
        return hangar.faction === 'alliance' ? 'rebel_base' : 'star_destroyer';
      }
      if (!battle.sdDestroyed) {
        const nearSd1 = fp.distanceTo(this.space.starDestroyerPos) < 320;
        const nearSd2 = fp.distanceTo(this.space.starDestroyer2Pos) < 320;
        if (nearSd1 || nearSd2) return 'star_destroyer';
      }
      return 'space_battle';
    }

    if (this.enemies) {
      let sithEngaged = false;
      for (let i = 0; i < this.enemies.duelists.length; i++) {
        const d = this.enemies.duelists[i];
        if (!d.alive) continue;
        const dist = d.pos.distanceTo(fp);
        if (dist < 46 || (dist < 64 && d.isAttacking())) {
          sithEngaged = true;
          break;
        }
      }
      if (sithEngaged) {
        this.openWorldCombatMood = 'sith_encounter';
        this.openWorldCombatHoldT = 4.5;
      } else if (this.player?.mode === 'foot' && !this.player.dead) {
        let footCombat = this.time - this.player.lastHurt < 3.5;
        if (!footCombat) {
          for (let i = 0; i < this.enemies.ground.length; i++) {
            const e = this.enemies.ground[i];
            if (!e.alive || e.kind === 'duelist') continue;
            const dist = e.pos.distanceTo(fp);
            if (dist < 34 || (dist < 54 && e.isAttacking())) {
              footCombat = true;
              break;
            }
          }
        }
        if (footCombat) {
          this.openWorldCombatMood = 'open_world_foot_combat';
          this.openWorldCombatHoldT = 3.8;
        }
      }
    }

    if (this.openWorldCombatHoldT > 0) {
      this.openWorldCombatHoldT = Math.max(0, this.openWorldCombatHoldT - dt);
      if (this.openWorldCombatMood) return this.openWorldCombatMood;
    } else {
      this.openWorldCombatMood = null;
    }

    // Ancient Jedi / Whills Temple sanctuary mood
    if (Math.hypot(fp.x - TEMPLE.x, fp.z - TEMPLE.z) < 155) {
      return 'whills_temple';
    }
    // Adelphi Flight Deck / Rebel Hangar & Meridian Outpost base mood
    if (
      Math.hypot(fp.x - SPAWNS.ship.x, fp.z - SPAWNS.ship.z) < 165 ||
      Math.hypot(fp.x + 12, fp.z - 328) < 140
    ) {
      return 'rebel_base';
    }
    return 'open_world';
  }

  private trackAreas() {
    const fp = this.focusPos();
    const zone = this.hud.zone;
    if (zone && zone !== this.lastArea) {
      this.research.log('area_enter', { area: zone, mode: this.player.mode, x: Math.round(fp.x), z: Math.round(fp.z) });
      this.lastArea = zone;
    }
  }
}
