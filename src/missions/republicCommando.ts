import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { assetUrl } from '../core/assetUrl';
import { distPointSeg3 } from '../core/math';

export type RcAttachmentId = 'blaster' | 'sniper' | 'anti_armor';
export type RcSquadOrder = 'form_up' | 'search_destroy';
export type RcPhase = 'intro' | 'combat' | 'finale' | 'done';

export interface RcSquadMateStatus {
  id: 'sev' | 'fixxer' | 'scorch';
  callsign: string;
  code: string;
  hp: number;
  maxHp: number;
  state: 'OK' | 'ENGAGING' | 'DOWN' | 'REVIVING';
  accent: string;
}

export interface RcHudState {
  active: boolean;
  phase: RcPhase;
  zoneIndex: number;
  zoneName: string;
  objectiveTitle: string;
  objectiveDetail: string;
  objectivePos: THREE.Vector3 | null;
  objectiveDist: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  shieldRecharging: boolean;
  attachment: RcAttachmentId;
  ammo: number;
  magSize: number;
  reserve: number;
  infiniteReserve: boolean;
  reloading: boolean;
  reloadFrac: number;
  aiming: boolean;
  sniperScope: boolean;
  flashlightOn: boolean;
  yaw: number;
  spreadPx: number;
  hitMarkerAlpha: number;
  hitMarkerCrit: boolean;
  damageDirAlpha: number;
  damageDirAngle: number;
  splatterAlpha: number;
  splatterColor: 'ichor' | 'carbon';
  wiperFrac: number;
  visorBootFrac: number;
  squadOrder: RcSquadOrder;
  squad: RcSquadMateStatus[];
  commsSpeaker: string;
  commsText: string;
  commsAccent: string;
  interactPrompt: string;
  interactFrac: number;
  introSkipHint: boolean;
  cliffhangerAlpha: number;
  cliffhangerTitle: string;
  cliffhangerSub: string;
  kills: number;
  elapsed: number;
  downs: number;
  completed: boolean;
  failed: boolean;
  playerDbno: boolean;
}

interface RcModelEntry {
  scene: THREE.Object3D;
  hasSkinned: boolean;
}

type RcAssetKey =
  | 'delta_boss'
  | 'delta_sev'
  | 'delta_fixxer'
  | 'delta_scorch'
  | 'b1_droid'
  | 'b1_blaster'
  | 'b2_droid'
  | 'geonosian_zombie'
  | 'rc_laat_crash';

const RC_ASSET_PATHS: Record<RcAssetKey, string> = {
  delta_boss: 'assets/rc/delta_boss.glb',
  delta_sev: 'assets/rc/delta_sev.glb',
  delta_fixxer: 'assets/rc/delta_fixxer.glb',
  delta_scorch: 'assets/rc/delta_scorch.glb',
  b1_droid: 'assets/rc/b1_droid.glb',
  b1_blaster: 'assets/rc/b1_blaster.glb',
  b2_droid: 'assets/rc/b2_droid.glb',
  geonosian_zombie: 'assets/rc/geonosian_zombie.glb',
  rc_laat_crash: 'assets/rc/rc_laat_crash.glb',
};

const rcAssetCache: Partial<Record<RcAssetKey, RcModelEntry>> = {};
let rcLoadPromise: Promise<void> | null = null;

function normalizeLoadedModel(
  raw: THREE.Object3D,
  targetHeight: number,
  normalizeByAxis: 'y' | 'x' = 'y',
  yawOffset = 0,
): RcModelEntry {
  let hasSkinned = false;
  raw.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      hasSkinned = true;
      obj.frustumCulled = false;
    }
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const sm = m as THREE.MeshStandardMaterial;
      if (sm && sm.isMeshStandardMaterial) {
        sm.envMapIntensity = Math.max(0.7, sm.envMapIntensity || 1.0);
        sm.needsUpdate = true;
      }
    }
  });

  raw.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(raw);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const refSpan = normalizeByAxis === 'x' ? Math.max(0.01, size.x) : Math.max(0.01, size.y);
  const scale = targetHeight / refSpan;

  const wrapper = new THREE.Group();
  raw.scale.multiplyScalar(scale);
  if (yawOffset !== 0) {
    raw.rotation.y += yawOffset;
  }
  raw.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(raw);
  const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
  raw.position.x -= scaledCenter.x;
  raw.position.z -= scaledCenter.z;
  raw.position.y -= scaledBox.min.y;
  if (!Number.isFinite(center.x)) {
    raw.position.set(0, 0, 0);
  }
  wrapper.add(raw);
  wrapper.updateMatrixWorld(true);
  return { scene: wrapper, hasSkinned };
}

function cloneEntry(entry: RcModelEntry | undefined): THREE.Object3D | null {
  if (!entry) return null;
  const cloned = entry.hasSkinned ? SkeletonUtils.clone(entry.scene) : entry.scene.clone(true);
  cloned.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
      o.frustumCulled = false;
    }
  });
  return cloned;
}

interface CoverBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  topY: number;
}

interface EnemyUnit {
  id: number;
  kind: 'b1' | 'b2' | 'geonosian';
  zone: number;
  mesh: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  radius: number;
  height: number;
  alive: boolean;
  fireCd: number;
  aiTimer: number;
  strafeDir: number;
  hitFlashT: number;
  lungeCd: number;
  deathT: number;
  screechCd: number;
  walkPhase: number;
}

interface SquadMate {
  id: 'sev' | 'fixxer' | 'scorch';
  callsign: string;
  code: string;
  accent: string;
  accentHex: number;
  mesh: THREE.Group;
  beaconMesh: THREE.Mesh;
  pos: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  down: boolean;
  revivingBoss: boolean;
  fireCd: number;
  walkPhase: number;
  formationOffset: THREE.Vector3;
  engagingT: number;
}

interface CoreConduit {
  id: number;
  pos: THREE.Vector3;
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  hp: number;
  maxHp: number;
  alive: boolean;
}

interface AmmoCrate {
  pos: THREE.Vector3;
  mesh: THREE.Group;
  cooldown: number;
}

interface RcProjectile {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fromPlayer: boolean;
  isGrenade: boolean;
  isRocket: boolean;
  damage: number;
  splashRadius: number;
  life: number;
  active: boolean;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();

const ZONE_NAMES = [
  'ZONE 01 // CRASH RIM',
  'ZONE 02 // BREEDING CATACOMBS',
  'ZONE 03 // SEPARATIST FOUNDRY BRIDGE',
  'ZONE 04 // DEEP HIVE CONDUIT CHAMBER',
];

const ATTACHMENT_SPECS: Record<
  RcAttachmentId,
  { label: string; mag: number; maxReserve: number; fireRate: number; damage: number; speed: number; reloadSec: number; spread: number; infinite: boolean }
> = {
  blaster: {
    label: 'DC-17m RAPID BLASTER',
    mag: 60,
    maxReserve: 999,
    fireRate: 0.095,
    damage: 24,
    speed: 92,
    reloadSec: 1.35,
    spread: 0.015,
    infinite: true,
  },
  sniper: {
    label: 'DC-17m SNIPER ATTACHMENT',
    mag: 5,
    maxReserve: 25,
    fireRate: 0.68,
    damage: 145,
    speed: 185,
    reloadSec: 1.75,
    spread: 0.002,
    infinite: false,
  },
  anti_armor: {
    label: 'DC-17m ANTI-ARMOR LAUNCHER',
    mag: 1,
    maxReserve: 8,
    fireRate: 1.1,
    damage: 210,
    speed: 36,
    reloadSec: 1.65,
    spread: 0.006,
    infinite: false,
  },
};

export class RepublicCommandoMission {
  active = false;
  completed = false;
  failed = false;
  phase: RcPhase = 'intro';
  onComplete?: () => void;

  worldGroup = new THREE.Group();
  private viewmodelGroup = new THREE.Group();
  private vmGunRoot = new THREE.Group();
  private vmBarrelBlaster = new THREE.Group();
  private vmBarrelSniper = new THREE.Group();
  private vmBarrelAntiArmor = new THREE.Group();
  private vmAmmoStrip!: THREE.Mesh;
  private vmMuzzleFlash!: THREE.Mesh;
  private vmBladeGroup = new THREE.Group();

  // Persistent lights (mounted ONCE in scene, NEVER toggled .visible, only modulate .intensity!)
  private flashlight = new THREE.SpotLight(0xcbeeff, 0, 56, Math.PI * 0.25, 0.52, 1.3);
  private flashlightTarget = new THREE.Object3D();
  private muzzleLight = new THREE.PointLight(0x60e4ff, 0, 14, 1.5);
  private envLight1 = new THREE.PointLight(0xff6b28, 0, 38, 1.35);
  private envLight2 = new THREE.PointLight(0x52ff78, 0, 32, 1.45);

  // Saved scene state to restore cleanly on exit
  private prevFog: THREE.Fog | THREE.FogExp2 | null = null;
  private prevBg: THREE.Color | THREE.Texture | THREE.CubeTexture | null = null;
  private prevSunIntensity = 2.4;
  private prevHemiIntensity = 0.7;

  // Player FPS state
  pos = new THREE.Vector3(0, 0, -4);
  vel = new THREE.Vector3();
  yaw = Math.PI; // Facing -Z (down the cavern!)
  pitch = 0;
  private grounded = true;
  private hp = 100;
  private maxHp = 100;
  private shield = 100;
  private maxShield = 100;
  private shieldDelayT = 0;
  private shieldRecharging = false;
  private playerDbno = false;
  private selfReviveLeft = 1;
  private lastCheckpointZone = 0;

  // Weapons & viewmodel state
  private attachment: RcAttachmentId = 'blaster';
  private ammoState: Record<RcAttachmentId, { mag: number; reserve: number }> = {
    blaster: { mag: 60, reserve: 999 },
    sniper: { mag: 5, reserve: 20 },
    anti_armor: { mag: 1, reserve: 6 },
  };
  private fireCd = 0;
  private reloadT = 0;
  private reloadDur = 1.35;
  private aiming = false;
  private adsBlend = 0;
  private recoilKick = 0;
  private recoilPitch = 0;
  private muzzleFlashT = 0;
  private meleeT = 0;
  private meleeCd = 0;
  private meleeHitDone = false;
  private flashlightOn = true;
  private bobPhase = 0;
  private stepDist = 0;
  private shakeT = 0;
  private shakeMag = 0;

  // Visor FX & feedback
  private hitMarkerT = 0;
  private hitMarkerCrit = false;
  private damageDirT = 0;
  private damageDirAngle = 0;
  private splatterAlpha = 0;
  private splatterColor: 'ichor' | 'carbon' = 'ichor';
  private wiperT = 0;
  private wiperDelayT = 0;
  private visorBootFrac = 1;
  private spreadBonus = 0;

  // Comms subtitle state
  private commsSpeaker = '';
  private commsText = '';
  private commsAccent = '#6be6ff';
  private commsT = 0;

  // Level & entities
  private zoneIndex = 0;
  private introT = 0;
  private introCrashPlayed = false;
  private introSquadSwept = false;
  private finaleT = 0;
  private finaleRoared = false;
  private cliffhangerAlpha = 0;
  private elapsed = 0;
  private kills = 0;
  private downs = 0;

  private coverBoxes: CoverBox[] = [];
  private squad: SquadMate[] = [];
  private squadOrder: RcSquadOrder = 'search_destroy';
  private enemies: EnemyUnit[] = [];
  private nextEnemyId = 1;
  private projectiles: RcProjectile[] = [];
  private conduits: CoreConduit[] = [];
  private ammoCrates: AmmoCrate[] = [];
  private eggSacs: THREE.Mesh[] = [];
  private worldBuiltWithModels = false;

  // Special interactive world pieces
  private laatMesh: THREE.Object3D | null = null;
  private laatCrashPos = new THREE.Vector3(2.4, 0.1, 7.5);
  private blastDoorGroup = new THREE.Group();
  private blastDoorLeft!: THREE.Mesh;
  private blastDoorRight!: THREE.Mesh;
  private blastDoorBeacon!: THREE.Mesh;
  private blastDoorOpen = false;
  private blastDoorHp = 320;
  private breachChargePlanted = false;
  private breachChargeT = 0;
  private breachHoldFrac = 0;
  private reviveHoldFrac = 0;
  private interactPrompt = '';
  private interactFrac = 0;

  // Zone wave spawn triggers
  private zone2Wave2Spawned = false;
  private zone3Spawned = false;
  private zone4Spawned = false;
  private zone4Wave2Spawned = false;

  // Queen cliffhanger props
  private queenGroup = new THREE.Group();
  private queenEyes: THREE.Mesh[] = [];
  private swarmEyes: THREE.Mesh[] = [];

  // Shared projectile geometries/materials
  private boltGeo = new THREE.CylinderGeometry(0.045, 0.045, 1.35, 6).rotateX(Math.PI / 2);
  private grenadeGeo = new THREE.SphereGeometry(0.14, 8, 6);
  private matCyanBolt = new THREE.MeshBasicMaterial({ color: 0x62f2ff });
  private matRedBolt = new THREE.MeshBasicMaterial({ color: 0xff4030 });
  private matOrangeOrb = new THREE.MeshBasicMaterial({ color: 0xffa438 });
  private matGreenOrb = new THREE.MeshBasicMaterial({ color: 0x66ff66 });

  constructor(private game: Game) {
    this.worldGroup.visible = false;
    this.viewmodelGroup.visible = false;
    this.game.scene.add(this.worldGroup);
    this.game.scene.add(this.viewmodelGroup);

    // Mount fixed lights permanently on scene (intensity 0 when inactive -> zero shader recompiles!)
    this.flashlight.castShadow = false;
    this.flashlight.target = this.flashlightTarget;
    this.game.scene.add(this.flashlight, this.flashlightTarget, this.muzzleLight, this.envLight1, this.envLight2);

    this.buildViewmodel();
  }

  /** Preload all 9 Republic Commando GLB models via assetUrl(...) and normalize bounds once. */
  async ensureAssetsReady(): Promise<void> {
    if (rcLoadPromise) return rcLoadPromise;
    const loader = new GLTFLoader();
    const specs: { key: RcAssetKey; height: number; axis?: 'y' | 'x'; yaw?: number }[] = [
      { key: 'delta_boss', height: 1.85 },
      { key: 'delta_sev', height: 1.85 },
      { key: 'delta_fixxer', height: 1.85 },
      { key: 'delta_scorch', height: 1.85 },
      { key: 'b1_droid', height: 1.88 },
      { key: 'b1_blaster', height: 0.95, axis: 'x', yaw: -Math.PI * 0.5 },
      { key: 'b2_droid', height: 2.03 },
      { key: 'geonosian_zombie', height: 1.85 },
      { key: 'rc_laat_crash', height: 5.5 },
    ];
    rcLoadPromise = Promise.all(
      specs.map(async (sp) => {
        if (rcAssetCache[sp.key]) return;
        try {
          const gltf = await loader.loadAsync(assetUrl(RC_ASSET_PATHS[sp.key]));
          rcAssetCache[sp.key] = normalizeLoadedModel(gltf.scene, sp.height, sp.axis ?? 'y', sp.yaw ?? 0);
        } catch (err) {
          console.warn(`RC asset fallback (${sp.key}):`, err);
        }
      }),
    ).then(() => {});
    await rcLoadPromise;
  }

  /** Await all 9 RC GLBs, rebuild world if entered prior to preload, and upload textures to VRAM. */
  async prepareAssetsAndRebuild(renderer: THREE.WebGLRenderer): Promise<void> {
    await this.ensureAssetsReady();
    if (this.active && !this.worldBuiltWithModels) {
      this.rebuildWorld();
    }
    this.warmCachedTextures(renderer);
  }

  /** Warm up GPU textures on cached templates before live frames start. */
  warmCachedTextures(renderer: THREE.WebGLRenderer): void {
    const touchObj = (root: THREE.Object3D | null | undefined) => {
      if (!root) return;
      root.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh) return;
        const m = o as THREE.Mesh;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          const sm = mat as THREE.MeshStandardMaterial;
          if (!sm) continue;
          for (const t of [sm.map, sm.normalMap, sm.roughnessMap, sm.metalnessMap, sm.emissiveMap, sm.aoMap, sm.bumpMap]) {
            if (t) renderer.initTexture(t);
          }
        }
      });
    };
    for (const k of Object.keys(rcAssetCache) as RcAssetKey[]) {
      touchObj(rcAssetCache[k]?.scene);
    }
    touchObj(this.worldGroup);
    touchObj(this.viewmodelGroup);
  }

  enter(): void {
    this.active = true;
    this.completed = false;
    this.failed = false;
    this.phase = 'intro';
    this.introT = 0;
    this.introCrashPlayed = false;
    this.introSquadSwept = false;
    this.finaleT = 0;
    this.finaleRoared = false;
    this.cliffhangerAlpha = 0;
    this.elapsed = 0;
    this.kills = 0;
    this.downs = 0;
    this.zoneIndex = 0;
    this.lastCheckpointZone = 0;
    this.selfReviveLeft = 1;
    this.playerDbno = false;
    this.hp = this.maxHp;
    this.shield = this.maxShield;
    this.shieldDelayT = 0;
    this.shieldRecharging = false;

    this.attachment = 'blaster';
    this.ammoState = {
      blaster: { mag: 60, reserve: 999 },
      sniper: { mag: 5, reserve: 20 },
      anti_armor: { mag: 1, reserve: 6 },
    };
    this.syncViewmodelAttachment();
    this.fireCd = 0;
    this.reloadT = 0;
    this.aiming = false;
    this.adsBlend = 0;
    this.recoilKick = 0;
    this.recoilPitch = 0;
    this.muzzleFlashT = 0;
    this.meleeT = 0;
    this.meleeCd = 0;
    this.flashlightOn = true;
    this.hitMarkerT = 0;
    this.damageDirT = 0;
    this.splatterAlpha = 0;
    this.wiperT = 0;
    this.wiperDelayT = 0;
    this.visorBootFrac = 0;
    this.squadOrder = 'search_destroy';
    this.breachHoldFrac = 0;
    this.reviveHoldFrac = 0;
    this.interactPrompt = '';
    this.interactFrac = 0;
    this.blastDoorOpen = false;
    this.blastDoorHp = 320;
    this.breachChargePlanted = false;
    this.breachChargeT = 0;
    this.zone2Wave2Spawned = false;
    this.zone3Spawned = false;
    this.zone4Spawned = false;
    this.zone4Wave2Spawned = false;

    this.pos.set(0, 0, -2.5);
    this.vel.set(0, 0, 0);
    this.yaw = Math.PI;
    this.pitch = 0;
    this.grounded = true;

    // Save and configure enclosed dark subterranean cave lighting & fog
    this.prevFog = this.game.scene.fog;
    this.prevBg = this.game.scene.background;
    this.prevSunIntensity = this.game.world.sun.intensity;
    this.prevHemiIntensity = this.game.world.hemi.intensity;

    this.game.scene.background = new THREE.Color(0x050304);
    this.game.scene.fog = new THREE.FogExp2(0x0a0505, 0.022);
    this.game.world.sun.intensity = 0.14;
    this.game.world.hemi.intensity = 0.28;
    this.game.world.hemi.color.setHex(0x4a5c74);
    this.game.world.hemi.groundColor.setHex(0x28120c);

    // Rebuild cavern, Delta Squad, enemies, blast door, conduits & Queen cliffhanger
    this.rebuildWorld();
    this.worldGroup.visible = true;
    this.viewmodelGroup.visible = false; // Shown once intro visor boots!

    this.game.camera.fov = 72;
    this.game.camera.near = 0.04;
    this.game.camera.updateProjectionMatrix();

    this.setComms('ADVISOR CC-01/425', 'Delta Lead, anti-air flak shredded your port turbine! Brace for impact in the chasm mouth!', '#82e4ff', 4.4);
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    this.worldGroup.visible = false;
    this.viewmodelGroup.visible = false;
    this.clearEntities();

    // Turn off persistent lights via intensity = 0 (never toggle .visible)
    this.flashlight.intensity = 0;
    this.muzzleLight.intensity = 0;
    this.envLight1.intensity = 0;
    this.envLight2.intensity = 0;

    // Restore scene atmosphere & camera defaults
    this.game.scene.fog = this.prevFog;
    this.game.scene.background = this.prevBg;
    this.game.world.sun.intensity = this.prevSunIntensity;
    this.game.world.hemi.intensity = this.prevHemiIntensity;
    this.game.world.hemi.color.setHex(0x88b4dc);
    this.game.world.hemi.groundColor.setHex(0x4c4034);
    this.game.camera.fov = 70;
    this.game.camera.near = 0.1;
    this.game.camera.updateProjectionMatrix();
  }

  private clearEntities(): void {
    while (this.worldGroup.children.length > 0) {
      this.worldGroup.remove(this.worldGroup.children[0]);
    }
    this.coverBoxes = [];
    this.squad = [];
    this.enemies = [];
    this.projectiles = [];
    this.conduits = [];
    this.ammoCrates = [];
    this.eggSacs = [];
    this.queenEyes = [];
    this.swarmEyes = [];
    this.laatMesh = null;
  }

  private setComms(speaker: string, text: string, accent = '#6be6ff', dur = 4.2): void {
    this.commsSpeaker = speaker;
    this.commsText = text;
    this.commsAccent = accent;
    this.commsT = dur;
  }

  private addShake(mag: number, dur: number): void {
    this.shakeMag = Math.max(this.shakeMag, mag);
    this.shakeT = Math.max(this.shakeT, dur);
  }

  // ------------------------------------------------------------------ 3D DC-17m Viewmodel
  private buildViewmodel(): void {
    const gunMetal = new THREE.MeshStandardMaterial({ color: 0x262c34, roughness: 0.42, metalness: 0.78 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x151920, roughness: 0.55, metalness: 0.65 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x627080, roughness: 0.35, metalness: 0.82 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x121418, roughness: 0.85, metalness: 0.15 });
    const cyanGlow = new THREE.MeshBasicMaterial({ color: 0x56eeff });
    const amberGlow = new THREE.MeshBasicMaterial({ color: 0xffa638 });

    // Main DC-17m compact boxy commando receiver
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.11, 0.44), gunMetal);
    body.position.set(0, 0, -0.06);
    const upperRail = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.032, 0.40), trimMat);
    upperRail.position.set(0, 0.068, -0.05);
    const lowerGrip = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.11, 0.072), gripMat);
    lowerGrip.position.set(0, -0.09, 0.06);
    lowerGrip.rotation.x = 0.24;
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.095, 0.18), darkSteel);
    stock.position.set(0, -0.015, 0.22);

    // Side ammo cartridge & glowing cyan telemetry strip
    const sideMag = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.064, 0.14), darkSteel);
    sideMag.position.set(-0.058, 0.005, -0.02);
    this.vmAmmoStrip = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.012, 0.14), cyanGlow);
    this.vmAmmoStrip.position.set(0, 0.088, 0.04);

    // Rear holographic iron sight posts
    const sightL = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.028, 0.014), trimMat);
    sightL.position.set(-0.022, 0.095, 0.10);
    const sightR = sightL.clone();
    sightR.position.x = 0.022;
    const sightDot = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.006), cyanGlow);
    sightDot.position.set(0, 0.098, -0.22);

    this.vmGunRoot.add(body, upperRail, lowerGrip, stock, sideMag, this.vmAmmoStrip, sightL, sightR, sightDot);

    // Attachment 1: Rapid Blaster Shroud
    const bShroud = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.072, 0.18), darkSteel);
    bShroud.position.set(0, 0.008, -0.35);
    const bMuzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.11, 8).rotateX(Math.PI / 2), trimMat);
    bMuzzle.position.set(0, 0.014, -0.46);
    const bCore = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.08, 6).rotateX(Math.PI / 2), cyanGlow);
    bCore.position.set(0, 0.014, -0.49);
    this.vmBarrelBlaster.add(bShroud, bMuzzle, bCore);

    // Attachment 2: Precision Sniper Barrel & Scope
    const sRail = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.056, 0.44), darkSteel);
    sRail.position.set(0, 0.012, -0.46);
    const sTube = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.017, 0.56, 8).rotateX(Math.PI / 2), trimMat);
    sTube.position.set(0, 0.024, -0.54);
    const sScope = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.22, 10).rotateX(Math.PI / 2), darkSteel);
    sScope.position.set(0, 0.105, -0.14);
    const sLens = new THREE.Mesh(new THREE.CircleGeometry(0.019, 10), cyanGlow);
    sLens.position.set(0, 0.105, -0.029);
    const sFin = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.018, 0.34), cyanGlow);
    sFin.position.set(0, 0.048, -0.52);
    this.vmBarrelSniper.add(sRail, sTube, sScope, sLens, sFin);

    // Attachment 3: Heavy Anti-Armor Concussion Launcher
    const aaDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.056, 0.28, 10).rotateX(Math.PI / 2), darkSteel);
    aaDrum.position.set(0, -0.01, -0.38);
    const aaCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 10).rotateX(Math.PI / 2), trimMat);
    aaCollar.position.set(0, -0.01, -0.49);
    const aaRing = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.054, 0.018, 10).rotateX(Math.PI / 2), amberGlow);
    aaRing.position.set(0, -0.01, -0.36);
    this.vmBarrelAntiArmor.add(aaDrum, aaCollar, aaRing);

    this.vmGunRoot.add(this.vmBarrelBlaster, this.vmBarrelSniper, this.vmBarrelAntiArmor);

    // Additive muzzle flash star
    const mfMat = new THREE.MeshBasicMaterial({
      color: 0x8ef6ff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.vmMuzzleFlash = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), mfMat);
    this.vmMuzzleFlash.position.set(0, 0.016, -0.56);
    this.vmMuzzleFlash.visible = false;
    this.vmGunRoot.add(this.vmMuzzleFlash);

    // Left Katarn armor gauntlet + glowing cyan Wrist Vibroblade for brutal melee lunge
    const armorWhite = new THREE.MeshStandardMaterial({ color: 0xc2ccd6, roughness: 0.38, metalness: 0.55 });
    const armorOrange = new THREE.MeshStandardMaterial({ color: 0xd96a22, roughness: 0.42, metalness: 0.35 });
    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.085, 0.28), armorWhite);
    forearm.position.set(0, 0, 0.06);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.099, 0.022, 0.14), armorOrange);
    stripe.position.set(0, 0.022, 0.03);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.028, 0.34), trimMat);
    blade.position.set(0.038, 0.012, -0.22);
    const bladeEdge = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.036, 0.35), cyanGlow);
    bladeEdge.position.set(0.044, 0.012, -0.22);
    this.vmBladeGroup.add(forearm, stripe, blade, bladeEdge);
    this.vmBladeGroup.visible = false;

    this.viewmodelGroup.add(this.vmGunRoot, this.vmBladeGroup);
    this.syncViewmodelAttachment();
  }

  private syncViewmodelAttachment(): void {
    this.vmBarrelBlaster.visible = this.attachment === 'blaster';
    this.vmBarrelSniper.visible = this.attachment === 'sniper';
    this.vmBarrelAntiArmor.visible = this.attachment === 'anti_armor';
  }

  // ------------------------------------------------------------------ Dark Geonosian Cavern Builder
  private rebuildWorld(): void {
    this.clearEntities();
    this.worldBuiltWithModels = Object.keys(rcAssetCache).length >= 9;

    const rockMat = new THREE.MeshStandardMaterial({ color: 0x3b241c, roughness: 0.92, metalness: 0.08 });
    const darkRockMat = new THREE.MeshStandardMaterial({ color: 0x241612, roughness: 0.95, metalness: 0.06 });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x2f1d17, roughness: 0.90, metalness: 0.10 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x2a313a, roughness: 0.52, metalness: 0.72 });
    const hazardMat = new THREE.MeshStandardMaterial({ color: 0x70341a, roughness: 0.65, metalness: 0.4 });
    const magmaMat = new THREE.MeshBasicMaterial({ color: 0xff3c14 });
    const eggMat = new THREE.MeshStandardMaterial({
      color: 0x2c6e34,
      emissive: 0x24c848,
      emissiveIntensity: 0.85,
      roughness: 0.45,
      metalness: 0.1,
    });
    const flareMat = new THREE.MeshBasicMaterial({ color: 0xffaa3c });

    const addBox = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      collidable = false,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      this.worldGroup.add(m);
      if (collidable) {
        this.coverBoxes.push({
          minX: x - w * 0.5,
          maxX: x + w * 0.5,
          minZ: z - d * 0.5,
          maxZ: z + d * 0.5,
          topY: y + h * 0.5,
        });
      }
      return m;
    };

    // ---- Enclosed Cavern Floor & Ceiling Segments (Zero Horizon Bleed!) ----
    // Zone 1: Crash Rim (z = +16 to -52, width 24)
    addBox(0, -0.5, -18, 28, 1, 70, floorMat);
    addBox(0, 14.5, -18, 30, 1.5, 72, darkRockMat);
    addBox(-12.5, 7, -18, 3, 16, 72, rockMat);
    addBox(12.5, 7, -18, 3, 16, 72, rockMat);
    addBox(0, 7, 17, 28, 16, 3, darkRockMat); // Rear sealed cavern wall behind crash

    // Zone 2: Breeding Catacombs (z = -52 to -124, width 18)
    addBox(0, -0.5, -88, 22, 1, 74, floorMat);
    addBox(0, 9.8, -88, 24, 1.5, 76, darkRockMat);
    addBox(-9.5, 5, -88, 3, 12, 74, rockMat);
    addBox(9.5, 5, -88, 3, 12, 74, rockMat);
    // Arch bulkhead between Zone 1 and Zone 2
    addBox(-8.5, 6, -52, 7, 14, 3, darkRockMat, true);
    addBox(8.5, 6, -52, 7, 14, 3, darkRockMat, true);
    addBox(0, 11.2, -52, 12, 6, 3.2, darkRockMat);

    // Zone 3: Separatist Foundry Bridge (z = -124 to -190)
    // Industrial steel catwalk bridge over glowing crimson magma abyss!
    addBox(0, -0.45, -157, 10.6, 0.9, 68, steelMat);
    addBox(-5.1, 0.65, -157, 0.4, 1.1, 66, hazardMat);
    addBox(5.1, 0.65, -157, 0.4, 1.1, 66, hazardMat);
    // Outer cavern canyon walls + glowing magma below
    addBox(-17.5, -2, -157, 4, 38, 70, darkRockMat);
    addBox(17.5, -2, -157, 4, 38, 70, darkRockMat);
    addBox(0, 16.5, -157, 38, 2, 70, darkRockMat);
    const magmaPlane = new THREE.Mesh(new THREE.PlaneGeometry(34, 72), magmaMat);
    magmaPlane.rotation.x = -Math.PI / 2;
    magmaPlane.position.set(0, -17.5, -157);
    this.worldGroup.add(magmaPlane);

    // Bridge support struts & overhead industrial gantries
    for (let bz = -132; bz >= -182; bz -= 12) {
      addBox(-4.8, -9, bz, 0.9, 18, 0.9, steelMat);
      addBox(4.8, -9, bz, 0.9, 18, 0.9, steelMat);
      addBox(0, 7.8, bz, 12, 0.8, 0.9, steelMat);
      addBox(-5.4, 4.0, bz, 0.7, 7.8, 0.9, steelMat);
      addBox(5.4, 4.0, bz, 0.7, 7.8, 0.9, steelMat);
    }

    // Bulkhead wall around the Breachable Separatist Blast Door at z = -188
    addBox(-9.8, 7.5, -188, 13.5, 18, 2.4, steelMat);
    addBox(9.8, 7.5, -188, 13.5, 18, 2.4, steelMat);
    addBox(0, 11.2, -188, 7.2, 10.5, 2.4, steelMat);

    // Zone 4: Deep Hive Conduit Chamber (z = -190 to -248, wide vaulted cavern width 40)
    addBox(0, -0.5, -219, 44, 1, 60, floorMat);
    addBox(0, 22.5, -219, 46, 2, 66, darkRockMat);
    addBox(-21.5, 10, -224, 3, 28, 74, rockMat);
    addBox(21.5, 10, -224, 3, 28, 74, rockMat);
    // Far dark abyssal pit behind z = -248 where the Hive Queen rises
    addBox(0, 10, -274, 46, 36, 3, darkRockMat);
    const abyssMagma = new THREE.Mesh(new THREE.PlaneGeometry(42, 26), magmaMat);
    abyssMagma.rotation.x = -Math.PI / 2;
    abyssMagma.position.set(0, -14, -260);
    this.worldGroup.add(abyssMagma);

    // Organic cavern rock ribs, stalactites, and magma fissures along entire tunnel
    const ribGeo = new THREE.TorusGeometry(9.6, 1.35, 6, 12, Math.PI);
    for (let rz = -10; rz >= -120; rz -= 14) {
      const rib = new THREE.Mesh(ribGeo, darkRockMat);
      rib.position.set(0, rz < -50 ? 2.2 : 4.8, rz);
      rib.scale.set(rz < -50 ? 0.95 : 1.25, rz < -50 ? 0.82 : 1.05, 1.0);
      this.worldGroup.add(rib);
    }
    const stalGeo = new THREE.ConeGeometry(0.65, 3.2, 5);
    for (let i = 0; i < 36; i++) {
      const sz = -8 - i * 6.5;
      const maxX = sz > -52 ? 9.5 : sz > -124 ? 6.8 : sz > -190 ? 11 : 17;
      const sx = ((i * 73) % 2 === 0 ? 1 : -1) * (2.5 + ((i * 37) % 100) / 100 * (maxX - 3));
      const sy = sz > -52 ? 12.6 : sz > -124 ? 8.1 : sz > -190 ? 14.5 : 20.5;
      const st = new THREE.Mesh(stalGeo, rockMat);
      st.rotation.x = Math.PI;
      st.position.set(sx, sy, sz);
      this.worldGroup.add(st);
    }

    // Glowing floor magma fissures for moody underground illumination
    for (let fz = -24; fz >= -236; fz -= 32) {
      const fiss = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.08, 0.42), magmaMat);
      fiss.position.set(((fz * 13) % 7) - 3, 0.02, fz);
      fiss.rotation.y = ((fz % 5) - 2) * 0.25;
      this.worldGroup.add(fiss);
    }

    // Tactical cover boulders & crates across all 4 zones (collidable!)
    const coverList: [number, number, number, number, number, boolean][] = [
      // Zone 1 Crash Rim rocks
      [-4.2, -14, 2.8, 1.35, 1.8, false],
      [4.5, -22, 3.0, 1.5, 2.0, false],
      [-2.5, -34, 3.2, 1.3, 1.6, false],
      [5.0, -41, 2.6, 1.4, 1.8, false],
      // Zone 2 Catacomb rock pillars & chitin mounds
      [-3.8, -64, 2.2, 2.4, 2.2, false],
      [3.8, -76, 2.2, 2.4, 2.2, false],
      [-3.4, -92, 2.4, 1.4, 1.8, false],
      [3.2, -106, 2.6, 1.5, 2.0, false],
      // Zone 3 Foundry Bridge industrial cover crates
      [-2.8, -138, 1.9, 1.15, 1.4, true],
      [2.6, -150, 1.9, 1.15, 1.4, true],
      [-2.5, -162, 2.1, 1.25, 1.5, true],
      [2.8, -174, 1.9, 1.15, 1.4, true],
      // Zone 4 Conduit Chamber cover barriers
      [-7.2, -203, 3.2, 1.35, 1.6, true],
      [7.2, -203, 3.2, 1.35, 1.6, true],
      [0, -214, 3.4, 1.35, 1.6, true],
      [-7.8, -225, 3.0, 1.4, 1.6, true],
      [7.8, -225, 3.0, 1.4, 1.6, true],
    ];
    for (const [cx, cz, cw, ch, cd, isSteel] of coverList) {
      addBox(cx, ch * 0.5, cz, cw, ch, cd, isSteel ? steelMat : rockMat, true);
    }

    // Glowing amber tactical flares along the path for clear visual navigation in the dark
    for (const [fx, fz] of [
      [-6.5, -12],
      [6.5, -38],
      [-5.5, -56],
      [5.5, -88],
      [-5.5, -118],
      [-4.2, -142],
      [4.2, -168],
      [-4.2, -184],
      [-10.5, -198],
      [10.5, -198],
    ]) {
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 0.45, 6), flareMat);
      stick.position.set(fx, 0.22, fz);
      this.worldGroup.add(stick);
    }

    // Glowing emerald Geonosian egg sacs in Zone 2 Catacombs
    const eggGeo = new THREE.SphereGeometry(0.62, 10, 8);
    for (let i = 0; i < 16; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const ez = -56 - i * 4.1;
      const egg = new THREE.Mesh(eggGeo, eggMat);
      egg.scale.set(0.85, 1.35, 0.85);
      egg.position.set(side * (6.8 + (i % 3) * 0.4), 0.72 + (i % 3) * 0.65, ez);
      this.worldGroup.add(egg);
      this.eggSacs.push(egg);
    }

    // ---- Crashed Burning LAAT/i Gunship (`rc_laat_crash.glb`) ----
    const laatClone = cloneEntry(rcAssetCache.rc_laat_crash);
    if (laatClone) {
      this.laatMesh = laatClone;
    } else {
      const fb = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(4.5, 3.2, 12), steelMat);
      hull.position.y = 1.6;
      fb.add(hull);
      this.laatMesh = fb;
    }
    this.laatMesh.position.copy(this.laatCrashPos);
    this.laatMesh.rotation.set(0.18, -0.52, -0.28);
    this.worldGroup.add(this.laatMesh);

    // ---- Breachable Separatist Blast Door (Zone 3 -> Zone 4 at z = -188) ----
    this.blastDoorGroup = new THREE.Group();
    this.blastDoorGroup.position.set(0, 0, -188);
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x39434f, roughness: 0.45, metalness: 0.8 });
    this.blastDoorLeft = new THREE.Mesh(new THREE.BoxGeometry(3.55, 6.0, 0.85), doorMat);
    this.blastDoorLeft.position.set(-1.78, 3.0, 0);
    this.blastDoorRight = new THREE.Mesh(new THREE.BoxGeometry(3.55, 6.0, 0.85), doorMat);
    this.blastDoorRight.position.set(1.78, 3.0, 0);
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xff6230 });
    const doorStripe = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.22, 0.92), stripeMat);
    doorStripe.position.set(0, 3.1, 0);
    this.blastDoorBeacon = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.45, 0),
      new THREE.MeshBasicMaterial({ color: 0x56f0ff, wireframe: true }),
    );
    this.blastDoorBeacon.position.set(0, 1.75, 0.9);
    this.blastDoorGroup.add(this.blastDoorLeft, this.blastDoorRight, doorStripe, this.blastDoorBeacon);
    this.worldGroup.add(this.blastDoorGroup);

    // ---- 3 Separatist Core Conduits in Zone 4 ----
    const conduitPositions = [
      new THREE.Vector3(-11.5, 0, -214),
      new THREE.Vector3(11.5, 0, -214),
      new THREE.Vector3(0, 0, -234),
    ];
    conduitPositions.forEach((cPos, idx) => {
      const grp = new THREE.Group();
      grp.position.copy(cPos);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.4, 1.0, 8), steelMat);
      base.position.y = 0.5;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.0, 0.9, 8), steelMat);
      cap.position.y = 6.2;
      const coreMat = new THREE.MeshStandardMaterial({
        color: 0xff5a22,
        emissive: 0xff4410,
        emissiveIntensity: 2.0,
        roughness: 0.25,
      });
      const core = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 5.2, 12), coreMat);
      core.position.y = 3.35;
      grp.add(base, cap, core);
      for (let p = 0; p < 4; p++) {
        const ang = (p / 4) * Math.PI * 2 + Math.PI * 0.25;
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.32, 5.6, 0.32), hazardMat);
        strut.position.set(Math.cos(ang) * 1.75, 3.35, Math.sin(ang) * 1.75);
        grp.add(strut);
      }
      this.worldGroup.add(grp);
      this.coverBoxes.push({
        minX: cPos.x - 2.1,
        maxX: cPos.x + 2.1,
        minZ: cPos.z - 2.1,
        maxZ: cPos.z + 2.1,
        topY: 6.5,
      });
      this.conduits.push({
        id: idx,
        pos: cPos.clone(),
        group: grp,
        coreMesh: core,
        hp: 260,
        maxHp: 260,
        alive: true,
      });
    });

    // ---- Republic Ammo & Bacta Supply Crates ----
    for (const cp of [
      new THREE.Vector3(-6.2, 0, -6.5),
      new THREE.Vector3(-5.8, 0, -118),
      new THREE.Vector3(0, 0, -196),
    ]) {
      const cg = new THREE.Group();
      cg.position.copy(cp);
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.85, 0.9), steelMat);
      box.position.y = 0.42;
      const glow = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 0.55), this.matCyanBolt);
      glow.position.y = 0.88;
      cg.add(box, glow);
      this.worldGroup.add(cg);
      this.ammoCrates.push({ pos: cp.clone(), mesh: cg, cooldown: 0 });
    }

    // ---- Abyssal Geonosian Hive Queen Silhouette + Swarm Eyes (Cliffhanger Finale) ----
    this.buildHiveQueenSetpiece();

    // ---- Spawn Delta Squad (Sev, Fixer, Scorch) ----
    this.spawnDeltaSquad();

    // ---- Spawn Zone 1 B1 Scout Squad & Zone 2 Initial Geonosian Ambushers ----
    this.spawnEnemy('b1', 0, new THREE.Vector3(-5.5, 0, -24));
    this.spawnEnemy('b1', 0, new THREE.Vector3(4.5, 0, -28));
    this.spawnEnemy('b1', 0, new THREE.Vector3(0.5, 0, -35));
    this.spawnEnemy('b1', 0, new THREE.Vector3(-4.0, 0, -44));
    this.spawnEnemy('b1', 0, new THREE.Vector3(4.8, 0, -46));

    // Zone 2 first Geonosian Zombie wave lurking in the dark catacombs
    this.spawnEnemy('geonosian', 1, new THREE.Vector3(-5.5, 0, -66));
    this.spawnEnemy('geonosian', 1, new THREE.Vector3(5.2, 0, -72));
    this.spawnEnemy('geonosian', 1, new THREE.Vector3(-4.2, 0, -84));
    this.spawnEnemy('geonosian', 1, new THREE.Vector3(4.8, 0, -90));
  }

  private buildHiveQueenSetpiece(): void {
    this.queenGroup = new THREE.Group();
    this.queenGroup.position.set(0, -12, -258);
    this.queenGroup.visible = false;

    const chitinMat = new THREE.MeshStandardMaterial({
      color: 0x1a0b08,
      roughness: 0.48,
      metalness: 0.35,
    });
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0x4a1e14,
      emissive: 0x521006,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffd23a });
    const swarmEyeMat = new THREE.MeshBasicMaterial({ color: 0xff4628 });

    // Towering segmented insectoid thorax, abdomen & crown crest
    const abdomen = new THREE.Mesh(new THREE.SphereGeometry(4.2, 12, 10), chitinMat);
    abdomen.scale.set(1.0, 1.35, 1.4);
    abdomen.position.set(0, 4.5, -3.5);
    const thorax = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.0, 7.2, 10), chitinMat);
    thorax.position.set(0, 9.2, -0.5);
    thorax.rotation.x = 0.22;
    const head = new THREE.Mesh(new THREE.ConeGeometry(2.1, 4.2, 7), chitinMat);
    head.position.set(0, 13.8, 1.2);
    head.rotation.x = Math.PI * 0.72;
    // Crown horns
    for (const s of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.45, 3.4, 6), chitinMat);
      horn.position.set(s * 1.45, 15.6, 0.2);
      horn.rotation.z = -s * 0.42;
      this.queenGroup.add(horn);

      // Towering mantis scythe forelimbs
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.85, 6.2, 0.85), chitinMat);
      arm.position.set(s * 3.6, 10.6, 1.8);
      arm.rotation.set(-0.5, 0, -s * 0.35);
      this.queenGroup.add(arm);

      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.55, 5.2, 6), chitinMat);
      claw.position.set(s * 4.8, 11.4, 4.5);
      claw.rotation.set(Math.PI * 0.62, 0, s * 0.22);
      this.queenGroup.add(claw);

      // Massive translucent ribbed wings
      const wing = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 5.2), wingMat);
      wing.position.set(s * 7.2, 12.2, -2.5);
      wing.rotation.set(0.15, -s * 0.32, s * 0.28);
      this.queenGroup.add(wing);

      // Glowing Queen eyes
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 6), eyeMat);
      eye.position.set(s * 0.78, 13.9, 2.35);
      this.queenGroup.add(eye);
      this.queenEyes.push(eye);
    }

    this.queenGroup.add(abdomen, thorax, head);
    this.worldGroup.add(this.queenGroup);

    // 24 pairs of awakening glowing swarm eyes high in the dark cavern shadows
    const sEyeGeo = new THREE.SphereGeometry(0.16, 6, 4);
    for (let i = 0; i < 24; i++) {
      const sx = ((i % 8) - 3.5) * 4.8 + Math.sin(i * 3.1) * 1.2;
      const sy = 6.5 + Math.floor(i / 8) * 4.4 + (i % 3) * 0.9;
      const sz = -246 - (i % 5) * 3.2;
      for (const side of [-0.28, 0.28]) {
        const se = new THREE.Mesh(sEyeGeo, swarmEyeMat);
        se.position.set(sx + side, sy, sz);
        se.visible = false;
        this.worldGroup.add(se);
        this.swarmEyes.push(se);
      }
    }
  }

  private spawnDeltaSquad(): void {
    const specs: {
      id: 'sev' | 'fixxer' | 'scorch';
      asset: RcAssetKey;
      callsign: string;
      code: string;
      accent: string;
      accentHex: number;
      startPos: THREE.Vector3;
      offset: THREE.Vector3;
    }[] = [
      {
        id: 'sev',
        asset: 'delta_sev',
        callsign: 'SEV',
        code: '07',
        accent: '#ff5248',
        accentHex: 0xff4638,
        startPos: new THREE.Vector3(-2.6, 0, -5.5),
        offset: new THREE.Vector3(-2.8, 0, -2.5),
      },
      {
        id: 'fixxer',
        asset: 'delta_fixxer',
        callsign: 'FIXER',
        code: '40',
        accent: '#58e884',
        accentHex: 0x4ae078,
        startPos: new THREE.Vector3(2.8, 0, -6.0),
        offset: new THREE.Vector3(2.8, 0, -2.2),
      },
      {
        id: 'scorch',
        asset: 'delta_scorch',
        callsign: 'SCORCH',
        code: '62',
        accent: '#ffbe48',
        accentHex: 0xffb838,
        startPos: new THREE.Vector3(0.4, 0, -7.8),
        offset: new THREE.Vector3(0.2, 0, -4.4),
      },
    ];

    const visorGlowMat = new THREE.MeshBasicMaterial({ color: 0x52eeff });
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.45, metalness: 0.78 });

    for (const sp of specs) {
      const grp = new THREE.Group();
      const mdl = cloneEntry(rcAssetCache[sp.asset]);
      if (mdl) {
        grp.add(mdl);
      } else {
        const torso = new THREE.Mesh(
          new THREE.BoxGeometry(0.62, 1.55, 0.38),
          new THREE.MeshStandardMaterial({ color: 0xbac4ce, roughness: 0.45, metalness: 0.45 }),
        );
        torso.position.y = 0.92;
        grp.add(torso);
      }

      // Subtle Katarn cyan T-visor accent + DC-17m rifle held at ready
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.05), visorGlowMat);
      visor.position.set(0, 1.66, 0.17);
      const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.11, 0.62), gunMat);
      rifle.position.set(0.24, 1.18, 0.34);
      grp.add(visor, rifle);

      // DBNO pulsing revive beacon (hidden unless downed)
      const beacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.28, 0),
        new THREE.MeshBasicMaterial({ color: 0xffb838 }),
      );
      beacon.position.set(0, 1.65, 0);
      beacon.visible = false;
      grp.add(beacon);

      grp.position.copy(sp.startPos);
      grp.rotation.y = Math.PI;
      this.worldGroup.add(grp);

      this.squad.push({
        id: sp.id,
        callsign: sp.callsign,
        code: sp.code,
        accent: sp.accent,
        accentHex: sp.accentHex,
        mesh: grp,
        beaconMesh: beacon,
        pos: sp.startPos.clone(),
        yaw: Math.PI,
        hp: 100,
        maxHp: 100,
        down: false,
        revivingBoss: false,
        fireCd: 0.4 + Math.random() * 0.5,
        walkPhase: Math.random() * Math.PI * 2,
        formationOffset: sp.offset.clone(),
        engagingT: 0,
      });
    }
  }

  private spawnEnemy(kind: 'b1' | 'b2' | 'geonosian', zone: number, pos: THREE.Vector3): void {
    const grp = new THREE.Group();
    const assetKey: RcAssetKey = kind === 'b1' ? 'b1_droid' : kind === 'b2' ? 'b2_droid' : 'geonosian_zombie';
    const mdl = cloneEntry(rcAssetCache[assetKey]);
    if (mdl) {
      grp.add(mdl);
    } else {
      const col = kind === 'b1' ? 0xc2ab84 : kind === 'b2' ? 0x3b4858 : 0x56643a;
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(kind === 'b2' ? 0.85 : 0.52, kind === 'b2' ? 1.9 : 1.75, 0.45),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.55, metalness: 0.45 }),
      );
      body.position.y = kind === 'b2' ? 0.95 : 0.88;
      grp.add(body);
    }

    // Attach normalized E-5 B1 blaster (`b1_blaster.glb`) into B1 Battle Droid grip
    if (kind === 'b1') {
      const blaster = cloneEntry(rcAssetCache.b1_blaster);
      if (blaster) {
        blaster.position.set(0.24, 1.05, 0.34);
        grp.add(blaster);
      }
    } else if (kind === 'b2') {
      // Glowing red chest photoreceptor sensor dot on B2 Super Battle Droid
      const sensor = new THREE.Mesh(
        new THREE.SphereGeometry(0.065, 6, 4),
        new THREE.MeshBasicMaterial({ color: 0xff3628 }),
      );
      sensor.position.set(-0.16, 1.48, 0.32);
      grp.add(sensor);
    } else {
      // Eerie glowing green eyes on Geonosian Zombie so they gleam in the dark hive!
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x7cff52 });
      const eL = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 4), eyeMat);
      eL.position.set(-0.09, 1.56, 0.22);
      const eR = eL.clone();
      eR.position.x = 0.09;
      grp.add(eL, eR);
    }

    grp.position.copy(pos);
    this.worldGroup.add(grp);

    const maxHp = kind === 'b1' ? 68 : kind === 'b2' ? 235 : 95;
    this.enemies.push({
      id: this.nextEnemyId++,
      kind,
      zone,
      mesh: grp,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      yaw: 0,
      hp: maxHp,
      maxHp,
      radius: kind === 'b2' ? 0.65 : 0.48,
      height: kind === 'b2' ? 2.02 : 1.85,
      alive: true,
      fireCd: 0.8 + Math.random() * 1.1,
      aiTimer: Math.random() * 2,
      strafeDir: Math.random() < 0.5 ? -1 : 1,
      hitFlashT: 0,
      lungeCd: 0.4 + Math.random() * 0.8,
      deathT: 0,
      screechCd: 1.5 + Math.random() * 3.0,
      walkPhase: Math.random() * Math.PI * 2,
    });
  }

  private fireProjectile(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    speed: number,
    fromPlayer: boolean,
    damage: number,
    opts: { isGrenade?: boolean; isRocket?: boolean; splash?: number; color?: 'cyan' | 'red' | 'orange' | 'green' } = {},
  ): void {
    const isGrenade = !!opts.isGrenade;
    const isRocket = !!opts.isRocket;
    const mat =
      opts.color === 'red'
        ? this.matRedBolt
        : opts.color === 'orange'
          ? this.matOrangeOrb
          : opts.color === 'green'
            ? this.matGreenOrb
            : this.matCyanBolt;
    const mesh = new THREE.Mesh(isGrenade || isRocket ? this.grenadeGeo : this.boltGeo, mat);
    mesh.position.copy(origin);
    if (!isGrenade && !isRocket) {
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    }
    this.worldGroup.add(mesh);
    this.projectiles.push({
      mesh,
      pos: origin.clone(),
      vel: dir.clone().multiplyScalar(speed),
      fromPlayer,
      isGrenade,
      isRocket,
      damage,
      splashRadius: opts.splash ?? 0,
      life: isGrenade ? 2.4 : 1.8,
      active: true,
    });
  }

  // ------------------------------------------------------------------ Corridor Containment & Collision
  private clampToCavern(p: THREE.Vector3, radius: number): void {
    // Prevent passing closed blast door at z = -188
    if (!this.blastDoorOpen && p.z < -186.6 + radius && p.z > -191.5) {
      p.z = -186.6 + radius;
    }
    p.z = THREE.MathUtils.clamp(p.z, -244 + radius, 14.5 - radius);

    // Zone-specific lateral half-width
    let halfW = 10.2;
    if (p.z < -190) halfW = 19.2;
    else if (p.z < -124) halfW = 4.65; // Narrow Foundry Bridge!
    else if (p.z < -52) halfW = 7.6;
    p.x = THREE.MathUtils.clamp(p.x, -halfW + radius, halfW - radius);

    // Push out of cover boxes
    for (let i = 0; i < this.coverBoxes.length; i++) {
      const b = this.coverBoxes[i];
      if (p.y > b.topY - 0.15) continue;
      if (p.x + radius > b.minX && p.x - radius < b.maxX && p.z + radius > b.minZ && p.z - radius < b.maxZ) {
        const dxL = Math.abs((p.x + radius) - b.minX);
        const dxR = Math.abs(b.maxX - (p.x - radius));
        const dzF = Math.abs((p.z + radius) - b.minZ);
        const dzB = Math.abs(b.maxZ - (p.z - radius));
        const m = Math.min(dxL, dxR, dzF, dzB);
        if (m === dxL) p.x = b.minX - radius;
        else if (m === dxR) p.x = b.maxX + radius;
        else if (m === dzF) p.z = b.minZ - radius;
        else p.z = b.maxZ + radius;
      }
    }
  }

  private hitWorldWall(p: THREE.Vector3): boolean {
    if (p.y <= 0.05 || p.y >= 22.0) return true;
    if (p.z > 15.2 || p.z < -246.5) return true;
    if (!this.blastDoorOpen && p.z <= -187.4 && p.z >= -188.6 && Math.abs(p.x) < 4.2 && p.y < 6.4) return true;
    let halfW = 11.2;
    if (p.z < -190) halfW = 20.2;
    else if (p.z < -124) halfW = 15.6;
    else if (p.z < -52) halfW = 8.4;
    if (Math.abs(p.x) > halfW) return true;
    for (let i = 0; i < this.coverBoxes.length; i++) {
      const b = this.coverBoxes[i];
      if (p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ && p.y < b.topY) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ Update Loop
  update(dt: number): void {
    if (!this.active) return;

    if (this.commsT > 0) this.commsT = Math.max(0, this.commsT - dt);
    if (this.hitMarkerT > 0) this.hitMarkerT = Math.max(0, this.hitMarkerT - dt);
    if (this.damageDirT > 0) this.damageDirT = Math.max(0, this.damageDirT - dt);
    if (this.muzzleFlashT > 0) this.muzzleFlashT = Math.max(0, this.muzzleFlashT - dt);
    if (this.shakeT > 0) this.shakeT = Math.max(0, this.shakeT - dt);

    // Visor splatter + electric blue wiper sweep lifecycle
    if (this.wiperDelayT > 0) {
      this.wiperDelayT -= dt;
      if (this.wiperDelayT <= 0 && this.splatterAlpha > 0.05) {
        this.wiperT = 0.001;
        this.game.audio.rcShieldSfx('visor_wipe');
      }
    }
    if (this.wiperT > 0) {
      this.wiperT += dt * 1.45;
      this.splatterAlpha = Math.max(0, 1 - this.wiperT * 1.15);
      if (this.wiperT >= 1) {
        this.wiperT = 0;
        this.splatterAlpha = 0;
      }
    }

    // Burning LAAT/i crash site continuous fire & smoke FX
    if (this.laatMesh && Math.random() < dt * 12) {
      _v1.copy(this.laatCrashPos).add(new THREE.Vector3((Math.random() - 0.5) * 4, 1.4 + Math.random() * 1.2, (Math.random() - 0.5) * 3));
      this.game.fx.burst(_v1, Math.random() < 0.65 ? 0xff7628 : 0xffd058, 2, 3.2, { life: 0.45, gravity: -2.2 });
      if (Math.random() < 0.35) {
        this.game.fx.smoke(_v1, null, 1, { color: 0x1a1614, life: 1.5, startSize: 1.1, endSize: 3.4, opacity: 0.48 });
      }
    }

    // Subtle pulsing Geonosian egg sacs & conduits
    const tNow = this.game.time;
    for (let i = 0; i < this.eggSacs.length; i++) {
      const s = 1 + Math.sin(tNow * 2.4 + i * 0.7) * 0.06;
      this.eggSacs[i].scale.set(0.85 * s, 1.35 * (2 - s), 0.85 * s);
    }
    for (const c of this.conduits) {
      if (c.alive) {
        const mat = c.coreMesh.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity = 1.6 + Math.sin(tNow * 6 + c.id) * 0.55;
      }
    }
    if (this.blastDoorBeacon.visible) {
      this.blastDoorBeacon.rotation.y += dt * 2.2;
    }

    if (this.phase === 'intro') {
      this.updateIntro(dt);
      this.updateAmbientLights(dt);
      return;
    }

    if (this.phase === 'finale') {
      this.updateFinale(dt);
      this.updateAmbientLights(dt);
      return;
    }

    if (this.completed || this.failed) {
      this.updateAmbientLights(dt);
      return;
    }

    this.elapsed += dt;
    this.updatePlayer(dt);
    this.updateZoneProgression(dt);
    this.updateSquad(dt);
    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateAmbientLights(dt);
    this.updateViewmodel(dt);
  }

  // ------------------------------------------------------------------ Cinematic LAAT/i Crash Intro
  private updateIntro(dt: number): void {
    this.introT += dt;
    const inp = this.game.input;
    const wantSkip =
      this.introT > 0.5 &&
      (inp.pressed('Space') || inp.pressed('Enter') || inp.padPressed(PAD.A) || inp.mousePressed(0));
    if (wantSkip || this.introT >= 6.2) {
      this.finishIntro();
      return;
    }

    const cam = this.game.camera;
    if (this.introT < 2.55) {
      // Violent plunging descent inside/beside the burning LAAT/i into the chasm mouth!
      const u = this.introT / 2.55;
      const ease = u * u;
      if (this.laatMesh) {
        this.laatMesh.position.set(
          this.laatCrashPos.x + (1 - ease) * 3.5,
          this.laatCrashPos.y + (1 - ease) * 7.8,
          this.laatCrashPos.z + (1 - ease) * 6.5,
        );
        this.laatMesh.rotation.set(0.18 + (1 - u) * 0.25, -0.52, -0.28 + Math.sin(this.introT * 12) * 0.14);
      }
      const sh = 0.28 + u * 0.45;
      cam.position.set(
        -0.8 + (1 - ease) * 2.2 + (Math.random() - 0.5) * sh,
        1.9 + (1 - ease) * 6.4 + (Math.random() - 0.5) * sh,
        2.2 + (1 - ease) * 7.5,
      );
      cam.lookAt(0, 1.4, -26);
      this.visorBootFrac = 0;
      if (Math.random() < dt * 28) {
        this.game.fx.burst(
          new THREE.Vector3((Math.random() - 0.5) * 6, 2 + Math.random() * 3, -2),
          0xff9438,
          6,
          10,
          { life: 0.45, gravity: 5 },
        );
      }
    } else {
      if (!this.introCrashPlayed) {
        this.introCrashPlayed = true;
        this.game.audio.rcCrashImpact();
        this.addShake(0.85, 0.85);
        this.game.fx.explosion(this.laatCrashPos.clone().add(new THREE.Vector3(-2, 1.5, -2)), 1.5);
        if (this.laatMesh) {
          this.laatMesh.position.copy(this.laatCrashPos);
          this.laatMesh.rotation.set(0.18, -0.52, -0.28);
        }
        this.setComms('RC-1262 SCORCH', 'Another happy landing! Boss, visor rebooting - we have Clankers ahead!', '#ffbe48', 4.4);
      }

      // Visor reboot calibration & Delta Squad sweeping out ahead of Boss
      const postT = this.introT - 2.55;
      this.visorBootFrac = THREE.MathUtils.clamp((postT - 0.35) / 1.9, 0.02, 1);

      if (!this.introSquadSwept && postT > 0.7) {
        this.introSquadSwept = true;
        this.game.audio.rcShieldSfx('recharge');
      }

      const sweepU = THREE.MathUtils.clamp((postT - 0.55) / 2.6, 0, 1);
      for (let i = 0; i < this.squad.length; i++) {
        const s = this.squad[i];
        const targetZ = -9.5 - i * 2.1;
        s.pos.z = THREE.MathUtils.lerp(-2.5, targetZ, sweepU);
        s.pos.x = (i === 0 ? -3.0 : i === 1 ? 3.2 : 0.4);
        s.mesh.position.set(s.pos.x, Math.abs(Math.sin(sweepU * 14 + i)) * 0.08, s.pos.z);
        s.mesh.rotation.y = Math.PI;
      }

      const settleU = THREE.MathUtils.clamp(postT / 3.4, 0, 1);
      const sx = this.shakeT > 0 ? (Math.random() - 0.5) * this.shakeMag * 0.4 : 0;
      const sy = this.shakeT > 0 ? (Math.random() - 0.5) * this.shakeMag * 0.4 : 0;
      cam.position.set(
        THREE.MathUtils.lerp(-0.4, this.pos.x, settleU) + sx,
        THREE.MathUtils.lerp(0.65, 1.66, settleU) + sy,
        THREE.MathUtils.lerp(0.4, this.pos.z, settleU),
      );
      cam.lookAt(0, 1.45, -24);
    }
  }

  private finishIntro(): void {
    this.phase = 'combat';
    this.visorBootFrac = 1;
    if (this.laatMesh) {
      this.laatMesh.position.copy(this.laatCrashPos);
      this.laatMesh.rotation.set(0.18, -0.52, -0.28);
    }
    this.squad[0]?.pos.set(-3.0, 0, -9.5);
    this.squad[1]?.pos.set(3.2, 0, -10.5);
    this.squad[2]?.pos.set(0.4, 0, -12.0);
    for (const s of this.squad) s.mesh.position.copy(s.pos);
    this.viewmodelGroup.visible = true;
    this.setComms('RC-1207 SEV', 'Contact! B1 scout squad in the crash rim. Light them up, Boss!', '#ff5248', 4.4);
    this.syncCameraPose();
  }

  // ------------------------------------------------------------------ Player FPS Movement & Weapons
  private updatePlayer(dt: number): void {
    const inp = this.game.input;

    // Look input (mouse + right stick + touch right stick)
    const sensScale = this.aiming ? (this.attachment === 'sniper' ? 0.34 : 0.62) : 1.0;
    const mouseSens = 0.0022 * sensScale;
    this.yaw -= inp.mouseDX * mouseSens;
    this.pitch -= inp.mouseDY * mouseSens;

    const padLookX = Math.abs(inp.pad.rx) > 0.05 ? inp.pad.rx : inp.virtualStick.rightActive ? inp.virtualStick.rx : 0;
    const padLookY = Math.abs(inp.pad.ry) > 0.05 ? inp.pad.ry : inp.virtualStick.rightActive ? inp.virtualStick.ry : 0;
    this.yaw -= padLookX * 2.55 * sensScale * dt;
    this.pitch -= padLookY * 1.95 * sensScale * dt;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.28, 1.28);

    // Decay camera recoil pitch smoothly
    this.recoilPitch = THREE.MathUtils.lerp(this.recoilPitch, 0, 1 - Math.exp(-12 * dt));
    this.recoilKick = THREE.MathUtils.lerp(this.recoilKick, 0, 1 - Math.exp(-15 * dt));
    this.spreadBonus = Math.max(0, this.spreadBonus - dt * 2.2);

    // Shield auto-recharge out of combat
    if (!this.playerDbno) {
      if (this.shieldDelayT > 0) {
        this.shieldDelayT -= dt;
        this.shieldRecharging = false;
      } else if (this.shield < this.maxShield) {
        if (!this.shieldRecharging) {
          this.shieldRecharging = true;
          this.game.audio.rcShieldSfx('recharge');
        }
        this.shield = Math.min(this.maxShield, this.shield + 28 * dt);
      } else {
        this.shieldRecharging = false;
      }
    }

    if (this.playerDbno) {
      this.aiming = false;
      this.syncCameraPose();
      return;
    }

    // Flashlight toggle (L or T)
    if (inp.pressed('KeyL') || inp.pressed('KeyT')) {
      this.flashlightOn = !this.flashlightOn;
      this.game.audio.rcReload();
    }

    // Squad commands: [4] / D-Pad Up -> Form Up, [5] / D-Pad Down -> Search & Destroy
    if (inp.pressed('Digit4') || inp.padPressed(PAD.UP)) {
      this.squadOrder = 'form_up';
      this.setComms('RC-1140 FIXER', 'Copy, Boss. Delta Squad forming tight on your six.', '#58e884', 3.0);
      this.game.audio.rcShieldSfx('recharge');
    } else if (inp.pressed('Digit5') || inp.padPressed(PAD.DOWN)) {
      this.squadOrder = 'search_destroy';
      this.setComms('RC-1207 SEV', 'Search and destroy! Moving up to engage hostiles.', '#ff5248', 3.0);
      this.game.audio.rcShieldSfx('recharge');
    }

    // Switch DC-17m attachments: 1/2/3, KeyQ, Mouse Wheel, or D-Pad Left/Right
    const order: RcAttachmentId[] = ['blaster', 'sniper', 'anti_armor'];
    let wantAtt: RcAttachmentId | null = null;
    if (inp.pressed('Digit1')) wantAtt = 'blaster';
    else if (inp.pressed('Digit2')) wantAtt = 'sniper';
    else if (inp.pressed('Digit3')) wantAtt = 'anti_armor';
    else if (inp.pressed('KeyQ') || inp.wheel !== 0 || inp.padPressed(PAD.LEFT) || inp.padPressed(PAD.RIGHT)) {
      const dir = inp.pressed('KeyQ') || inp.wheel > 0 || inp.padPressed(PAD.RIGHT) ? 1 : -1;
      wantAtt = order[(order.indexOf(this.attachment) + dir + order.length) % order.length];
    }
    if (wantAtt && wantAtt !== this.attachment) {
      this.attachment = wantAtt;
      this.reloadT = 0;
      this.syncViewmodelAttachment();
      this.game.audio.rcReload();
    }

    // Movement (WASD / Left Stick / Touch Left Stick)
    const mv = inp.move();
    const sprinting = !this.aiming && (inp.down('ShiftLeft') || inp.down('ShiftRight') || inp.padDown(PAD.L3)) && mv.y > 0.25;
    const moveSpeed = this.aiming ? 3.8 : sprinting ? 8.6 : 6.1;

    _fwd.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    _right.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));

    const wishX = _fwd.x * mv.y + _right.x * mv.x;
    const wishZ = _fwd.z * mv.y + _right.z * mv.x;
    const wishLen = Math.hypot(wishX, wishZ);
    const nx = wishLen > 1 ? wishX / wishLen : wishX;
    const nz = wishLen > 1 ? wishZ / wishLen : wishZ;

    const accel = this.grounded ? 16 : 5;
    this.vel.x = THREE.MathUtils.lerp(this.vel.x, nx * moveSpeed, 1 - Math.exp(-accel * dt));
    this.vel.z = THREE.MathUtils.lerp(this.vel.z, nz * moveSpeed, 1 - Math.exp(-accel * dt));

    if (this.grounded && (inp.pressed('Space') || inp.padPressed(PAD.A))) {
      this.vel.y = 6.2;
      this.grounded = false;
    }
    this.vel.y -= 17.5 * dt;

    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    this.pos.z += this.vel.z * dt;
    if (this.pos.y <= 0) {
      this.pos.y = 0;
      this.vel.y = 0;
      this.grounded = true;
    }
    this.clampToCavern(this.pos, 0.55);

    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (this.grounded && hSpeed > 0.6) {
      this.bobPhase += dt * (sprinting ? 12.5 : 8.5);
      this.stepDist += hSpeed * dt;
      if (this.stepDist > 2.3) {
        this.stepDist = 0;
      }
    }

    // ADS Zoom (RMB / L2)
    this.aiming = (inp.mouseDown(2) || inp.pad.lt > 0.35) && this.reloadT <= 0 && this.meleeT <= 0;
    this.adsBlend = THREE.MathUtils.lerp(this.adsBlend, this.aiming ? 1 : 0, 1 - Math.exp(-14 * dt));

    // Reload (R / Square)
    const st = this.ammoState[this.attachment];
    const spec = ATTACHMENT_SPECS[this.attachment];
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        this.reloadT = 0;
        if (spec.infinite) {
          st.mag = spec.mag;
        } else {
          const need = spec.mag - st.mag;
          const take = Math.min(need, st.reserve);
          st.mag += take;
          st.reserve -= take;
        }
      }
    } else if ((inp.pressed('KeyR') || inp.padPressed(PAD.X)) && st.mag < spec.mag && (spec.infinite || st.reserve > 0)) {
      this.startReload();
    }

    // Wrist Vibroblade brutal melee lunge (V / E / R3)
    if (this.meleeCd > 0) this.meleeCd -= dt;
    if (this.meleeT > 0) {
      this.meleeT -= dt;
      if (!this.meleeHitDone && this.meleeT < 0.22) {
        this.meleeHitDone = true;
        this.performVibrobladeStrike();
      }
    } else if (this.meleeCd <= 0 && (inp.pressed('KeyV') || inp.pressed('KeyE') || inp.padPressed(PAD.R3))) {
      this.meleeT = 0.34;
      this.meleeCd = 0.56;
      this.meleeHitDone = false;
      this.game.audio.rcVibroblade(false);
      // Forward melee lunge burst!
      this.vel.x += Math.sin(this.yaw) * 7.2;
      this.vel.z += Math.cos(this.yaw) * 7.2;
    }

    // Firing DC-17m (LMB / R2)
    if (this.fireCd > 0) this.fireCd -= dt;
    const wantFire =
      this.attachment === 'blaster'
        ? inp.mouseDown(0) || inp.pad.rt > 0.35
        : inp.mousePressed(0) || inp.rtPressed(0.4);
    if (wantFire && this.fireCd <= 0 && this.reloadT <= 0 && this.meleeT <= 0) {
      if (st.mag > 0) {
        this.fireCurrentWeapon();
      } else if (spec.infinite || st.reserve > 0) {
        this.startReload();
      } else {
        // Out of special attachment ammo -> auto switch back to rapid blaster!
        this.attachment = 'blaster';
        this.syncViewmodelAttachment();
        this.game.audio.rcReload();
      }
    }

    // Context Interact (Hold F / Triangle): Bacta-Revive squadmate, Breach Blast Door, or Ammo Resupply
    this.updateInteractions(dt);
    this.syncCameraPose();
  }

  private startReload(): void {
    const spec = ATTACHMENT_SPECS[this.attachment];
    this.reloadDur = spec.reloadSec;
    this.reloadT = spec.reloadSec;
    this.game.audio.rcReload();
  }

  private fireCurrentWeapon(): void {
    const spec = ATTACHMENT_SPECS[this.attachment];
    const st = this.ammoState[this.attachment];
    st.mag = Math.max(0, st.mag - 1);
    this.fireCd = spec.fireRate;
    this.muzzleFlashT = 0.055;
    this.recoilKick = this.attachment === 'blaster' ? 0.045 : this.attachment === 'sniper' ? 0.12 : 0.16;
    this.recoilPitch += this.attachment === 'blaster' ? 0.014 : this.attachment === 'sniper' ? 0.048 : 0.068;
    this.spreadBonus = Math.min(1.0, this.spreadBonus + (this.attachment === 'blaster' ? 0.16 : 0.45));

    const cam = this.game.camera;
    const aimDir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
    const spread = spec.spread * (this.aiming ? 0.25 : 1 + this.spreadBonus * 0.8);
    aimDir.x += (Math.random() - 0.5) * spread;
    aimDir.y += (Math.random() - 0.5) * spread;
    aimDir.z += (Math.random() - 0.5) * spread;
    aimDir.normalize();

    const muzzlePos = cam.position.clone().addScaledVector(aimDir, 0.72);
    muzzlePos.y -= 0.08;

    if (this.attachment === 'blaster') {
      this.game.audio.rcBlaster();
      this.fireProjectile(muzzlePos, aimDir, spec.speed, true, spec.damage, { color: 'cyan' });
      this.game.input.rumble(35, 0.22, 0.12);
    } else if (this.attachment === 'sniper') {
      this.game.audio.rcSniper();
      this.fireProjectile(muzzlePos, aimDir, spec.speed, true, spec.damage, { color: 'cyan' });
      this.addShake(0.12, 0.14);
      this.game.input.rumble(90, 0.45, 0.35);
    } else {
      this.game.audio.rcAntiArmor();
      this.fireProjectile(muzzlePos, aimDir, spec.speed, true, spec.damage, {
        isGrenade: true,
        splash: 6.2,
        color: 'orange',
      });
      this.addShake(0.22, 0.2);
      this.game.input.rumble(140, 0.65, 0.55);
    }

    if (st.mag === 0 && (spec.infinite || st.reserve > 0)) {
      this.startReload();
    }
  }

  private performVibrobladeStrike(): void {
    const cam = this.game.camera;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
    let hitAny = false;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      _v1.copy(e.pos).setY(e.pos.y + 1.1).sub(cam.position);
      const d = _v1.length();
      if (d < 3.4 && _v1.normalize().dot(fwd) > 0.35) {
        hitAny = true;
        this.damageEnemy(e, 140, e.pos.clone().setY(1.2), true, true);
      }
    }
    if (hitAny) {
      this.game.audio.rcVibroblade(true);
      this.addShake(0.24, 0.18);
      this.game.input.rumble(130, 0.7, 0.6);
    }
  }

  private updateInteractions(dt: number): void {
    const inp = this.game.input;
    const holdInteract = inp.down('KeyF') || inp.padDown(PAD.Y);
    const gp = inp.usingGamepad;
    const keyName = gp ? 'TRIANGLE / Y' : 'F';

    this.interactPrompt = '';
    this.interactFrac = 0;

    // 1. Check downed Delta Squad brother to Bacta-Revive
    let downedMate: SquadMate | null = null;
    let bestD = 3.8;
    for (const s of this.squad) {
      if (!s.down) continue;
      const d = s.pos.distanceTo(this.pos);
      if (d < bestD) {
        bestD = d;
        downedMate = s;
      }
    }
    if (downedMate) {
      this.interactPrompt = `HOLD [${keyName}] BACTA-REVIVE ${downedMate.callsign} ${downedMate.code}`;
      if (holdInteract) {
        this.reviveHoldFrac = Math.min(1, this.reviveHoldFrac + dt / 1.55);
        this.interactFrac = this.reviveHoldFrac;
        if (this.reviveHoldFrac >= 1) {
          this.reviveHoldFrac = 0;
          downedMate.down = false;
          downedMate.hp = 85;
          downedMate.beaconMesh.visible = false;
          downedMate.mesh.position.y = 0;
          downedMate.mesh.rotation.x = 0;
          this.game.audio.rcShieldSfx('recharge');
          this.game.fx.burst(downedMate.pos.clone().setY(1.1), 0x48f0ff, 22, 4.5, { life: 0.45, gravity: 0 });
          this.setComms(`RC-${downedMate.code} ${downedMate.callsign}`, 'Thanks, Boss. Bacta kicking in - back in the fight!', downedMate.accent, 3.4);
        }
      } else {
        this.reviveHoldFrac = Math.max(0, this.reviveHoldFrac - dt * 2.5);
      }
      return;
    } else {
      this.reviveHoldFrac = 0;
    }

    // 2. Breachable Separatist Blast Door at z = -188
    if (!this.blastDoorOpen && !this.breachChargePlanted && Math.abs(this.pos.z - -186.2) < 4.5 && Math.abs(this.pos.x) < 4.2) {
      this.interactPrompt = `HOLD [${keyName}] PLANT BREACH CHARGE (OR FIRE ANTI-ARMOR [3])`;
      if (holdInteract) {
        this.breachHoldFrac = Math.min(1, this.breachHoldFrac + dt / 1.15);
        this.interactFrac = this.breachHoldFrac;
        if (this.breachHoldFrac >= 1) {
          this.breachHoldFrac = 0;
          this.breachChargePlanted = true;
          this.breachChargeT = 2.2;
          this.game.audio.rcReload();
          this.setComms('RC-1262 SCORCH', 'Breach charge armed! Clear the blast zone, Boss - 2 seconds!', '#ffbe48', 3.0);
        }
      } else {
        this.breachHoldFrac = Math.max(0, this.breachHoldFrac - dt * 2.5);
      }
      return;
    } else {
      this.breachHoldFrac = 0;
    }

    // 3. Ammo & Bacta Crate resupply
    for (const crate of this.ammoCrates) {
      if (crate.cooldown > 0) crate.cooldown = Math.max(0, crate.cooldown - dt);
      if (crate.cooldown <= 0 && crate.pos.distanceTo(this.pos) < 3.0) {
        this.interactPrompt = `PRESS [${keyName}] RESUPPLY AMMO & BACTA`;
        if (inp.pressed('KeyF') || inp.padPressed(PAD.Y)) {
          crate.cooldown = 18;
          this.ammoState.sniper.reserve = ATTACHMENT_SPECS.sniper.maxReserve;
          this.ammoState.anti_armor.reserve = ATTACHMENT_SPECS.anti_armor.maxReserve;
          this.hp = Math.min(this.maxHp, this.hp + 45);
          this.shield = this.maxShield;
          this.game.audio.rcReload();
          this.game.audio.rcShieldSfx('recharge');
          this.setComms('DELTA-38 BOSS', 'Resupplied sniper cells, anti-armor rounds, and bacta.', '#6be6ff', 2.8);
        }
        return;
      }
    }
  }

  private detonateBlastDoor(): void {
    if (this.blastDoorOpen) return;
    this.blastDoorOpen = true;
    this.breachChargePlanted = false;
    this.blastDoorBeacon.visible = false;
    this.blastDoorLeft.position.x = -5.6;
    this.blastDoorRight.position.x = 5.6;
    const blastPos = new THREE.Vector3(0, 2.5, -188);
    this.game.fx.explosion(blastPos, 2.1);
    this.game.audio.rcCrashImpact();
    this.addShake(0.65, 0.65);
    this.triggerVisorSplatter('carbon');
    this.setComms('RC-1262 SCORCH', 'BOOM! Now THAT is how you knock on a Separatist door!', '#ffbe48', 4.2);

    // Spawn Zone 4 Deep Hive Conduit Chamber defenders!
    if (!this.zone4Spawned) {
      this.zone4Spawned = true;
      this.spawnEnemy('b1', 3, new THREE.Vector3(-9, 0, -206));
      this.spawnEnemy('b1', 3, new THREE.Vector3(9, 0, -206));
      this.spawnEnemy('b2', 3, new THREE.Vector3(-5.5, 0, -218));
      this.spawnEnemy('b2', 3, new THREE.Vector3(5.5, 0, -218));
      this.spawnEnemy('geonosian', 3, new THREE.Vector3(-14, 0, -226));
      this.spawnEnemy('geonosian', 3, new THREE.Vector3(14, 0, -226));
    }
  }

  private updateZoneProgression(dt: number): void {
    // Breach charge countdown
    if (this.breachChargePlanted && !this.blastDoorOpen) {
      this.breachChargeT -= dt;
      if (this.breachChargeT <= 0) {
        this.detonateBlastDoor();
      }
    }

    // Track active zone based on player Z depth
    let newZone = 0;
    if (this.pos.z < -189) newZone = 3;
    else if (this.pos.z < -124) newZone = 2;
    else if (this.pos.z < -52) newZone = 1;

    if (newZone > this.lastCheckpointZone) {
      this.lastCheckpointZone = newZone;
      this.selfReviveLeft = 1; // Fresh clutch squad revive per zone checkpoint!
      // Refill 2 anti-armor & 5 sniper rounds on checkpoint advance
      this.ammoState.sniper.reserve = Math.min(ATTACHMENT_SPECS.sniper.maxReserve, this.ammoState.sniper.reserve + 5);
      this.ammoState.anti_armor.reserve = Math.min(ATTACHMENT_SPECS.anti_armor.maxReserve, this.ammoState.anti_armor.reserve + 2);

      if (newZone === 1) {
        this.setComms('RC-1140 FIXER', 'Entering Geonosian breeding catacombs. Bio-scanners lighting up - watch the shadows!', '#58e884', 4.6);
      } else if (newZone === 2) {
        this.setComms('RC-1207 SEV', 'Foundry bridge ahead! B2 Super Battle Droids on the catwalk - switch to Anti-Armor or Sniper!', '#ff5248', 4.8);
      } else if (newZone === 3) {
        this.setComms('ADVISOR CC-01/425', 'Delta Squad, destroy all three Separatist Core Conduits to collapse hive power!', '#82e4ff', 5.0);
      }
    }
    this.zoneIndex = newZone;

    // Zone 2 second Geonosian ambush wave
    if (!this.zone2Wave2Spawned && this.pos.z < -82) {
      this.zone2Wave2Spawned = true;
      this.spawnEnemy('geonosian', 1, new THREE.Vector3(-6.0, 0, -102));
      this.spawnEnemy('geonosian', 1, new THREE.Vector3(6.0, 0, -106));
      this.spawnEnemy('geonosian', 1, new THREE.Vector3(-4.5, 0, -116));
      this.spawnEnemy('geonosian', 1, new THREE.Vector3(4.5, 0, -119));
      this.game.audio.rcGeonosianScreech(new THREE.Vector3(0, 2, -104));
      this.setComms('RC-1262 SCORCH', 'Bugs dropping from the ceiling! Use your wrist blade [V] if they get close!', '#ffbe48', 4.2);
    }

    // Zone 3 Foundry Bridge B1 + B2 Super Battle Droids spawn
    if (!this.zone3Spawned && this.pos.z < -118) {
      this.zone3Spawned = true;
      this.spawnEnemy('b1', 2, new THREE.Vector3(-2.6, 0, -142));
      this.spawnEnemy('b1', 2, new THREE.Vector3(2.8, 0, -148));
      this.spawnEnemy('b2', 2, new THREE.Vector3(0, 0, -156));
      this.spawnEnemy('b1', 2, new THREE.Vector3(-3.0, 0, -166));
      this.spawnEnemy('b2', 2, new THREE.Vector3(-2.2, 0, -176));
      this.spawnEnemy('b2', 2, new THREE.Vector3(2.4, 0, -178));
      this.spawnEnemy('b1', 2, new THREE.Vector3(0.4, 0, -182));
    }

    // Zone 4 reinforcement wave when first conduit drops
    const aliveConduits = this.conduits.filter((c) => c.alive).length;
    if (!this.zone4Wave2Spawned && aliveConduits <= 2 && this.zoneIndex === 3) {
      this.zone4Wave2Spawned = true;
      this.spawnEnemy('b2', 3, new THREE.Vector3(0, 0, -230));
      this.spawnEnemy('geonosian', 3, new THREE.Vector3(-13, 0, -218));
      this.spawnEnemy('geonosian', 3, new THREE.Vector3(13, 0, -218));
      this.spawnEnemy('b1', 3, new THREE.Vector3(-6, 0, -236));
      this.spawnEnemy('b1', 3, new THREE.Vector3(6, 0, -236));
      this.game.audio.rcGeonosianScreech(new THREE.Vector3(0, 3, -225));
      this.setComms('RC-1140 FIXER', 'Conduit down! Hostile reinforcements surging from the deep vents!', '#58e884', 4.2);
    }

    // All 3 Conduits destroyed -> Trigger Teaser Cliffhanger Finale!
    if (aliveConduits === 0 && this.phase === 'combat') {
      this.startCliffhangerFinale();
    }
  }

  private startCliffhangerFinale(): void {
    this.phase = 'finale';
    this.finaleT = 0;
    this.finaleRoared = false;
    this.cliffhangerAlpha = 0;
    this.viewmodelGroup.visible = false;
    this.queenGroup.visible = true;
    this.addShake(0.75, 2.8);
    this.game.audio.rcCrashImpact();
    // Clear remaining minor enemies cleanly so the final reveal has pure dread
    for (const e of this.enemies) {
      if (e.alive) {
        e.alive = false;
        e.mesh.visible = false;
      }
    }
    this.setComms('RC-1140 FIXER', 'All three conduits neutralized! Wait... seismic spike off the charts below us!', '#58e884', 3.2);
  }

  private updateFinale(dt: number): void {
    this.finaleT += dt;
    const cam = this.game.camera;

    // Move camera steadily toward an atmospheric overlook facing the dark northern abyss
    const lookTarget = new THREE.Vector3(0, 6.2 + Math.min(4.2, this.finaleT * 0.9), -256);
    const camGoal = new THREE.Vector3(0, 2.3, -226);
    cam.position.lerp(camGoal, 1 - Math.exp(-2.2 * dt));
    const tremor = this.finaleT < 5.6 ? 0.12 + Math.sin(this.finaleT * 18) * 0.05 : 0;
    cam.position.x += (Math.random() - 0.5) * tremor;
    cam.position.y += (Math.random() - 0.5) * tremor;
    cam.lookAt(lookTarget);

    // Position Delta Squad flanking Boss looking up in awe at the chasm!
    this.squad[0]?.mesh.position.set(-3.4, 0, -231);
    this.squad[1]?.mesh.position.set(3.4, 0, -231);
    this.squad[2]?.mesh.position.set(-1.6, 0, -233);
    for (const s of this.squad) {
      s.mesh.rotation.y = Math.PI;
    }

    // Towering Hive Queen rises ominously out of the crimson abyss!
    const riseU = THREE.MathUtils.clamp((this.finaleT - 0.8) / 3.4, 0, 1);
    const easeRise = 1 - Math.pow(1 - riseU, 3);
    this.queenGroup.position.set(0, THREE.MathUtils.lerp(-14.5, -1.8, easeRise), -257 + Math.max(0, this.finaleT - 4.8) * 3.8);
    this.queenGroup.rotation.x = Math.sin(this.finaleT * 2.2) * 0.04;

    // Awakening swarm eyes blink open progressively across the ceiling shadows
    const litCount = Math.floor(THREE.MathUtils.clamp((this.finaleT - 1.2) / 2.8, 0, 1) * this.swarmEyes.length);
    for (let i = 0; i < this.swarmEyes.length; i++) {
      this.swarmEyes[i].visible = i < litCount;
    }

    if (this.finaleT > 2.3 && this.finaleT < 4.5 && this.commsSpeaker !== 'RC-1207 SEV') {
      this.setComms('RC-1207 SEV', 'Boss... what IS that thing rising from the pit?!', '#ff5248', 2.4);
    }
    if (this.finaleT > 4.2 && !this.finaleRoared) {
      this.finaleRoared = true;
      this.game.audio.rcQueenRoar();
      this.addShake(0.9, 1.5);
      this.setComms('RC-1262 SCORCH', 'Hive Queen! And the whole ceiling just woke up - Delta, lock and load!', '#ffbe48', 2.5);
    }

    // Atmospheric Republic Commando teaser blackout
    if (this.finaleT > 5.4) {
      this.cliffhangerAlpha = THREE.MathUtils.clamp((this.finaleT - 5.4) / 0.85, 0, 1);
    }

    if (this.finaleT >= 7.8 && !this.completed) {
      this.completed = true;
      this.phase = 'done';
      this.onComplete?.();
    }
  }

  // ------------------------------------------------------------------ Delta Squad AI
  private updateSquad(dt: number): void {
    // Handle clutch Bacta-Revive when Boss is DBNO
    if (this.playerDbno) {
      const savior = this.squad.find((s) => !s.down);
      if (!savior || this.selfReviveLeft <= 0) {
        if (!this.failed) {
          this.failed = true;
          this.phase = 'done';
          this.onComplete?.();
        }
        return;
      }
      savior.revivingBoss = true;
      _v1.copy(this.pos).sub(savior.pos);
      _v1.y = 0;
      const d = _v1.length();
      if (d > 1.7) {
        _v1.normalize();
        savior.pos.addScaledVector(_v1, 7.6 * dt);
        savior.yaw = Math.atan2(_v1.x, _v1.z);
        savior.walkPhase += dt * 11;
        savior.mesh.position.set(savior.pos.x, Math.abs(Math.sin(savior.walkPhase)) * 0.08, savior.pos.z);
        savior.mesh.rotation.y = savior.yaw;
      } else {
        savior.mesh.position.y = -0.35;
        this.reviveHoldFrac += dt / 1.85;
        if (this.reviveHoldFrac >= 1) {
          this.reviveHoldFrac = 0;
          this.selfReviveLeft = Math.max(0, this.selfReviveLeft - 1);
          this.playerDbno = false;
          this.hp = 75;
          this.shield = this.maxShield;
          savior.revivingBoss = false;
          savior.mesh.position.y = 0;
          this.game.audio.rcShieldSfx('recharge');
          this.game.fx.burst(this.pos.clone().setY(1.1), 0x48f0ff, 26, 4.5, { life: 0.5, gravity: 0 });
          this.setComms(`RC-${savior.code} ${savior.callsign}`, 'Get up, Boss! Bacta boost online - stay sharp!', savior.accent, 3.6);
        }
      }
      return;
    }

    for (let i = 0; i < this.squad.length; i++) {
      const s = this.squad[i];
      if (s.down) {
        s.beaconMesh.visible = true;
        s.beaconMesh.rotation.y += dt * 3.2;
        s.beaconMesh.position.y = 1.45 + Math.sin(this.game.time * 6) * 0.14;
        s.mesh.position.set(s.pos.x, -0.42, s.pos.z);
        s.mesh.rotation.x = 0.25;
        continue;
      }

      if (s.engagingT > 0) s.engagingT -= dt;

      // Find nearest visible live enemy within engagement range
      let target: EnemyUnit | null = null;
      let bestDist = this.squadOrder === 'search_destroy' ? 36 : 24;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        if (!this.blastDoorOpen && (e.pos.z < -188) !== (s.pos.z < -188)) continue;
        const d = e.pos.distanceTo(s.pos);
        if (d < bestDist) {
          bestDist = d;
          target = e;
        }
      }

      // Compute desired tactical position
      const leadDist = this.squadOrder === 'search_destroy' ? 4.8 : 1.4;
      const desired = new THREE.Vector3(
        this.pos.x + s.formationOffset.x * (this.pos.z < -124 && this.pos.z > -190 ? 0.52 : 1.0),
        0,
        this.pos.z + s.formationOffset.z - leadDist,
      );
      if (target && this.squadOrder === 'search_destroy' && bestDist > 12) {
        desired.lerp(target.pos, 0.35);
      }
      this.clampToCavern(desired, 0.7);

      _v1.copy(desired).sub(s.pos);
      _v1.y = 0;
      const moveD = _v1.length();
      if (moveD > 0.7) {
        _v1.normalize();
        const spd = moveD > 8 ? 7.8 : 5.4;
        s.pos.addScaledVector(_v1, Math.min(moveD, spd * dt));
        this.clampToCavern(s.pos, 0.55);
        s.walkPhase += dt * 9.5;
        s.mesh.position.set(s.pos.x, Math.abs(Math.sin(s.walkPhase)) * 0.07, s.pos.z);
      } else {
        s.mesh.position.set(s.pos.x, 0, s.pos.z);
      }

      // Face target or travel heading
      if (target) {
        s.engagingT = 0.8;
        const ang = Math.atan2(target.pos.x - s.pos.x, target.pos.z - s.pos.z);
        s.yaw = ang;
        s.fireCd -= dt;
        if (s.fireCd <= 0 && bestDist < 34) {
          s.fireCd = 0.42 + Math.random() * 0.45;
          const orig = s.pos.clone().setY(1.32);
          const dir = target.pos.clone().setY(1.15).sub(orig).normalize();
          dir.x += (Math.random() - 0.5) * 0.06;
          dir.y += (Math.random() - 0.5) * 0.04;
          dir.z += (Math.random() - 0.5) * 0.06;
          dir.normalize();
          this.fireProjectile(orig, dir, 72, true, 16, { color: 'cyan' });
          this.game.audio.rcBlaster(orig);
        }
      } else if (moveD > 0.7) {
        s.yaw = Math.atan2(_v1.x, _v1.z);
      } else {
        s.yaw = Math.PI;
      }
      s.mesh.rotation.set(0, s.yaw, 0);

      // Slow passive health recovery when out of danger
      if (!target && s.hp < s.maxHp) {
        s.hp = Math.min(s.maxHp, s.hp + 4 * dt);
      }
    }
  }

  // ------------------------------------------------------------------ Enemy AI (B1, B2, Geonosian Zombie)
  private updateEnemies(dt: number): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e.alive) {
        e.deathT += dt;
        e.mesh.rotation.x = THREE.MathUtils.lerp(e.mesh.rotation.x, -Math.PI * 0.48, 1 - Math.exp(-8 * dt));
        e.mesh.position.y = Math.max(-0.2, e.mesh.position.y - dt * 0.9);
        if (e.deathT > 7.5) {
          this.worldGroup.remove(e.mesh);
          this.enemies.splice(i, 1);
        }
        continue;
      }

      // Only wake up enemies when player is in range (same side of blast door)
      if (!this.blastDoorOpen && (e.pos.z < -188) !== (this.pos.z < -188)) continue;
      const distPlayer = e.pos.distanceTo(this.pos);
      if (distPlayer > 54) continue;

      // Choose target (Boss or nearest standing Delta squadmate)
      let targetPos = this.pos;
      let targetMate: SquadMate | null = null;
      let targetDist = distPlayer;
      if (this.playerDbno) targetDist = 999;
      for (const s of this.squad) {
        if (s.down) continue;
        const d = e.pos.distanceTo(s.pos);
        if (d < targetDist * 0.85) {
          targetDist = d;
          targetPos = s.pos;
          targetMate = s;
        }
      }

      _v1.copy(targetPos).sub(e.pos);
      _v1.y = 0;
      const dist = _v1.length();
      if (dist > 0.01) _v1.divideScalar(dist);
      e.yaw = Math.atan2(_v1.x, _v1.z);

      e.aiTimer -= dt;
      if (e.aiTimer <= 0) {
        e.aiTimer = 1.4 + Math.random() * 1.6;
        e.strafeDir = -e.strafeDir;
      }

      if (e.kind === 'geonosian') {
        // Ferocious melee crawler/lunger!
        e.screechCd -= dt;
        if (e.screechCd <= 0 && dist < 24) {
          e.screechCd = 3.5 + Math.random() * 4;
          this.game.audio.rcGeonosianScreech(e.pos);
        }
        const spd = dist < 10 ? 7.4 : 5.6;
        if (dist > 1.75) {
          const sx = -_v1.z * e.strafeDir * 0.25;
          const sz = _v1.x * e.strafeDir * 0.25;
          e.pos.x += (_v1.x + sx) * spd * dt;
          e.pos.z += (_v1.z + sz) * spd * dt;
          this.clampToCavern(e.pos, e.radius);
          e.walkPhase += dt * 13;
        }
        e.lungeCd -= dt;
        if (dist < 2.25 && e.lungeCd <= 0) {
          e.lungeCd = 1.15;
          this.game.audio.rcGeonosianScreech(e.pos);
          if (targetMate) {
            this.damageSquadMate(targetMate, 18);
          } else {
            this.damagePlayer(18, e.pos, 'ichor');
          }
        }
        e.mesh.position.set(e.pos.x, Math.abs(Math.sin(e.walkPhase)) * 0.14, e.pos.z);
        e.mesh.rotation.set(0.18, e.yaw, Math.sin(e.walkPhase) * 0.08);
      } else {
        // B1 Battle Droid / B2 Super Battle Droid ranged tactics
        const idealDist = e.kind === 'b2' ? 11 : 16;
        const spd = e.kind === 'b2' ? 2.8 : 4.0;
        let moveX = 0;
        let moveZ = 0;
        if (dist > idealDist + 4) {
          moveX = _v1.x;
          moveZ = _v1.z;
        } else if (dist < idealDist - 5) {
          moveX = -_v1.x * 0.6;
          moveZ = -_v1.z * 0.6;
        }
        moveX += -_v1.z * e.strafeDir * 0.55;
        moveZ += _v1.x * e.strafeDir * 0.55;
        e.pos.x += moveX * spd * dt;
        e.pos.z += moveZ * spd * dt;
        this.clampToCavern(e.pos, e.radius);
        e.walkPhase += dt * (e.kind === 'b2' ? 5.2 : 7.8);
        e.mesh.position.set(e.pos.x, Math.abs(Math.sin(e.walkPhase)) * 0.05, e.pos.z);
        e.mesh.rotation.set(0, e.yaw, 0);

        e.fireCd -= dt;
        if (e.fireCd <= 0 && dist < 38) {
          const orig = e.pos.clone().setY(e.kind === 'b2' ? 1.42 : 1.24);
          const aimAt = targetPos.clone().setY(1.22);
          const dir = aimAt.sub(orig).normalize();
          const err = e.kind === 'b2' ? 0.045 : 0.075;
          dir.x += (Math.random() - 0.5) * err;
          dir.y += (Math.random() - 0.5) * err * 0.6;
          dir.z += (Math.random() - 0.5) * err;
          dir.normalize();

          if (e.kind === 'b2') {
            const shootRocket = Math.random() < 0.24 && dist > 10;
            e.fireCd = shootRocket ? 2.4 : 1.05 + Math.random() * 0.5;
            this.game.audio.rcB2Cannon(orig, shootRocket);
            this.fireProjectile(orig, dir, shootRocket ? 26 : 54, false, shootRocket ? 28 : 13, {
              isRocket: shootRocket,
              splash: shootRocket ? 4.2 : 0,
              color: shootRocket ? 'orange' : 'red',
            });
          } else {
            e.fireCd = 1.25 + Math.random() * 0.9;
            this.game.audio.rcBlaster(orig);
            this.fireProjectile(orig, dir, 48, false, 8, { color: 'red' });
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------ Projectiles & Damage
  private updateProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      if (pr.life <= 0) {
        this.removeProjectile(i);
        continue;
      }
      _v2.copy(pr.pos);
      if (pr.isGrenade) {
        pr.vel.y -= 11.5 * dt;
      }
      pr.pos.addScaledVector(pr.vel, dt);
      pr.mesh.position.copy(pr.pos);

      let hit = false;
      if (pr.fromPlayer) {
        // Test against Blast Door if closed
        if (
          !this.blastDoorOpen &&
          pr.pos.z <= -187.1 &&
          pr.pos.z >= -189.2 &&
          Math.abs(pr.pos.x) < 4.2 &&
          pr.pos.y < 6.2
        ) {
          hit = true;
          if (pr.isGrenade) {
            this.blastDoorHp -= pr.damage;
            this.game.fx.explosion(pr.pos, 1.3);
            this.game.audio.rcCrashImpact();
            if (this.blastDoorHp <= 0) {
              this.detonateBlastDoor();
            }
          }
        }

        // Test against Zone 4 Core Conduits
        if (!hit) {
          for (const c of this.conduits) {
            if (!c.alive) continue;
            _v3.copy(c.pos).setY(3.2);
            if (distPointSeg3(_v3, _v2, pr.pos).d < 2.25 && pr.pos.y < 6.6) {
              hit = true;
              this.damageConduit(c, pr.damage, pr.pos);
              break;
            }
          }
        }

        // Test against enemies
        if (!hit) {
          for (const e of this.enemies) {
            if (!e.alive) continue;
            _v3.copy(e.pos).setY(e.height * 0.56);
            if (distPointSeg3(_v3, _v2, pr.pos).d < e.radius + (pr.isGrenade ? 0.55 : 0.34)) {
              hit = true;
              const isHead = pr.pos.y > e.height * 0.72;
              this.damageEnemy(e, isHead ? pr.damage * 1.65 : pr.damage, pr.pos, isHead, false);
              break;
            }
          }
        }
      } else {
        // Enemy bolt/rocket vs Player & Squad
        if (!this.playerDbno) {
          _v3.copy(this.pos).setY(this.pos.y + 1.15);
          if (distPointSeg3(_v3, _v2, pr.pos).d < 0.72) {
            hit = true;
            this.damagePlayer(pr.damage, _v2, 'carbon');
          }
        }
        if (!hit) {
          for (const s of this.squad) {
            if (s.down) continue;
            _v3.copy(s.pos).setY(1.1);
            if (distPointSeg3(_v3, _v2, pr.pos).d < 0.68) {
              hit = true;
              this.damageSquadMate(s, pr.damage * 0.72);
              break;
            }
          }
        }
      }

      if (!hit && this.hitWorldWall(pr.pos)) {
        hit = true;
      }

      if (hit) {
        if (pr.splashRadius > 0) {
          this.triggerSplashExplosion(pr.pos, pr.splashRadius, pr.damage, pr.fromPlayer);
        } else {
          this.game.fx.burst(pr.pos, pr.fromPlayer ? 0x62f2ff : 0xff5a38, 8, 5, { life: 0.25 });
        }
        this.removeProjectile(i);
      }
    }
  }

  private removeProjectile(idx: number): void {
    const pr = this.projectiles[idx];
    this.worldGroup.remove(pr.mesh);
    this.projectiles.splice(idx, 1);
  }

  private triggerSplashExplosion(center: THREE.Vector3, radius: number, damage: number, fromPlayer: boolean): void {
    this.game.fx.explosion(center, radius * 0.26);
    this.game.audio.rcCrashImpact();
    const dPlayer = center.distanceTo(this.pos);
    if (dPlayer < 16) {
      this.addShake(Math.max(0.18, (1 - dPlayer / 16) * 0.52), 0.35);
    }
    if (fromPlayer) {
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const d = e.pos.distanceTo(center);
        if (d < radius) {
          this.damageEnemy(e, damage * (1 - d / (radius * 1.2)), e.pos.clone().setY(1.1), true, false);
        }
      }
      for (const c of this.conduits) {
        if (!c.alive) continue;
        if (c.pos.distanceTo(center) < radius + 1.8) {
          this.damageConduit(c, damage * 0.9, center);
        }
      }
      if (!this.blastDoorOpen && Math.abs(center.z - -188) < radius && Math.abs(center.x) < 5) {
        this.blastDoorHp -= damage;
        if (this.blastDoorHp <= 0) this.detonateBlastDoor();
      }
    } else if (!this.playerDbno && dPlayer < radius) {
      this.damagePlayer(damage * (1 - dPlayer / (radius * 1.2)), center, 'carbon');
    }
  }

  private damageEnemy(e: EnemyUnit, amount: number, hitPos: THREE.Vector3, crit: boolean, melee: boolean): void {
    e.hp -= amount;
    e.hitFlashT = 0.12;
    this.hitMarkerT = 0.16;
    this.hitMarkerCrit = crit;

    const sparkCol = e.kind === 'geonosian' ? 0x62ff58 : 0xffb848;
    this.game.fx.burst(hitPos, sparkCol, melee ? 22 : 12, melee ? 6.5 : 4.5, { life: 0.32 });

    if (e.hp <= 0 && e.alive) {
      e.alive = false;
      this.kills++;
      this.game.fx.burst(e.pos.clone().setY(1.1), sparkCol, 26, 7, { life: 0.48 });
      if (e.kind === 'b2') {
        this.game.fx.explosion(e.pos.clone().setY(1.2), 0.85);
      }
      if (melee || e.pos.distanceTo(this.pos) < 3.6) {
        this.triggerVisorSplatter(e.kind === 'geonosian' ? 'ichor' : 'carbon');
      }
      if (this.kills === 5) {
        this.setComms('RC-1207 SEV', 'Crash rim clear. Push through the glowing arch into the catacombs.', '#ff5248', 3.8);
      }
    }
  }

  private damageConduit(c: CoreConduit, amount: number, hitPos: THREE.Vector3): void {
    c.hp -= amount;
    this.hitMarkerT = 0.16;
    this.hitMarkerCrit = true;
    this.game.fx.burst(hitPos, 0xff9238, 16, 6, { life: 0.32 });
    if (c.hp <= 0 && c.alive) {
      c.alive = false;
      const mat = c.coreMesh.material as THREE.MeshStandardMaterial;
      mat.color.setHex(0x1a1a1a);
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
      this.game.fx.explosion(c.pos.clone().setY(3.0), 1.9);
      this.game.audio.rcCrashImpact();
      this.addShake(0.55, 0.55);
    }
  }

  private damagePlayer(amount: number, fromPos: THREE.Vector3, splatter: 'ichor' | 'carbon'): void {
    if (this.playerDbno || this.phase !== 'combat') return;
    this.shieldDelayT = 3.8;
    this.shieldRecharging = false;

    // Directional hit indicator relative to player yaw (clockwise from screen top)
    const dx = fromPos.x - this.pos.x;
    const dz = fromPos.z - this.pos.z;
    const worldAng = Math.atan2(dx, dz);
    this.damageDirAngle = this.yaw - worldAng;
    this.damageDirT = 0.65;

    let rem = amount;
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, rem);
      this.shield -= absorbed;
      rem -= absorbed;
      this.game.audio.rcShieldSfx(this.shield <= 20 ? 'low' : 'hit');
    }
    if (rem > 0) {
      this.hp = Math.max(0, this.hp - rem);
      this.game.hud.hurt();
      this.addShake(0.24, 0.2);
      if (splatter === 'ichor' || Math.random() < 0.35) {
        this.triggerVisorSplatter(splatter);
      }
    }
    this.game.input.rumble(110, 0.5, 0.45);

    if (this.hp <= 0) {
      this.downs++;
      this.playerDbno = true;
      this.reviveHoldFrac = 0;
      const savior = this.squad.find((s) => !s.down);
      if (savior && this.selfReviveLeft > 0) {
        this.setComms(`RC-${savior.code} ${savior.callsign}`, 'Boss is down! Hold on, coming in with bacta!', savior.accent, 3.8);
      } else {
        this.failed = true;
        this.phase = 'done';
        this.onComplete?.();
      }
    }
  }

  private damageSquadMate(s: SquadMate, amount: number): void {
    if (s.down) return;
    s.hp = Math.max(0, s.hp - amount);
    if (s.hp <= 0) {
      s.down = true;
      s.beaconMesh.visible = true;
      this.setComms(`RC-${s.code} ${s.callsign}`, 'Agh - taking heavy fire! Need bacta revive, Boss!', s.accent, 4.4);
    }
  }

  private triggerVisorSplatter(color: 'ichor' | 'carbon'): void {
    this.splatterColor = color;
    this.splatterAlpha = 1.0;
    this.wiperT = 0;
    this.wiperDelayT = 0.85;
  }

  // ------------------------------------------------------------------ Camera, Lights & Viewmodel Sync
  private syncCameraPose(): void {
    const cam = this.game.camera;
    const eyeH = this.playerDbno ? 0.48 : 1.66;
    const bobY = !this.playerDbno && this.grounded ? Math.sin(this.bobPhase * 2) * 0.032 * (1 - this.adsBlend * 0.7) : 0;
    const shX = this.shakeT > 0 ? (Math.random() - 0.5) * this.shakeMag * 0.25 : 0;
    const shY = this.shakeT > 0 ? (Math.random() - 0.5) * this.shakeMag * 0.25 : 0;

    cam.position.set(this.pos.x + shX, this.pos.y + eyeH + bobY + shY, this.pos.z);

    const euler = new THREE.Euler(
      THREE.MathUtils.clamp(this.pitch + this.recoilPitch, -1.35, 1.35),
      this.yaw + Math.PI, // Three.js camera looks down -Z when rotation.y = 0; yaw = PI faces -Z!
      this.playerDbno ? 0.34 : 0,
      'YXZ',
    );
    cam.quaternion.setFromEuler(euler);

    const targetFov = this.aiming ? (this.attachment === 'sniper' ? 24 : 46) : 72;
    if (Math.abs(cam.fov - targetFov) > 0.05) {
      cam.fov = THREE.MathUtils.lerp(cam.fov, targetFov, 0.28);
      cam.updateProjectionMatrix();
    }
  }

  private updateViewmodel(dt: number): void {
    const cam = this.game.camera;
    this.viewmodelGroup.visible = this.phase === 'combat' && !this.playerDbno && !(this.aiming && this.attachment === 'sniper');
    if (!this.viewmodelGroup.visible) return;

    this.viewmodelGroup.position.copy(cam.position);
    this.viewmodelGroup.quaternion.copy(cam.quaternion);

    // Smooth hip-to-ADS positioning + walk sway + recoil kick + reload dip
    const hipX = 0.21;
    const hipY = -0.20;
    const hipZ = -0.34;
    const adsX = 0.0;
    const adsY = -0.105;
    const adsZ = -0.24;

    const bobX = Math.cos(this.bobPhase) * 0.012 * (1 - this.adsBlend * 0.8);
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.012 * (1 - this.adsBlend * 0.8);
    const reloadDip = this.reloadT > 0 ? Math.sin((this.reloadT / Math.max(0.1, this.reloadDur)) * Math.PI) * 0.16 : 0;

    this.vmGunRoot.position.set(
      THREE.MathUtils.lerp(hipX, adsX, this.adsBlend) + bobX,
      THREE.MathUtils.lerp(hipY, adsY, this.adsBlend) - bobY - reloadDip,
      THREE.MathUtils.lerp(hipZ, adsZ, this.adsBlend) + this.recoilKick,
    );
    this.vmGunRoot.rotation.set(
      this.recoilKick * 2.2 - reloadDip * 2.4,
      0,
      reloadDip * 1.4,
    );

    // Update glowing cyan ammo strip scale & color
    const st = this.ammoState[this.attachment];
    const spec = ATTACHMENT_SPECS[this.attachment];
    const frac = Math.max(0.05, st.mag / Math.max(1, spec.mag));
    this.vmAmmoStrip.scale.z = frac;
    const stripMat = this.vmAmmoStrip.material as THREE.MeshBasicMaterial;
    stripMat.color.setHex(frac < 0.25 ? 0xff4636 : this.attachment === 'anti_armor' ? 0xffb038 : 0x56eeff);

    // Muzzle flash star
    this.vmMuzzleFlash.visible = this.muzzleFlashT > 0;
    if (this.muzzleFlashT > 0) {
      this.vmMuzzleFlash.rotation.z += dt * 45;
      const sc = 0.8 + Math.random() * 0.55;
      this.vmMuzzleFlash.scale.setScalar(sc);
    }

    // Wrist Vibroblade diagonal slash animation
    if (this.meleeT > 0) {
      this.vmBladeGroup.visible = true;
      const u = 1 - this.meleeT / 0.34;
      const slash = Math.sin(u * Math.PI);
      this.vmBladeGroup.position.set(
        THREE.MathUtils.lerp(-0.34, 0.22, u),
        THREE.MathUtils.lerp(-0.24, -0.06, slash),
        -0.28 - slash * 0.28,
      );
      this.vmBladeGroup.rotation.set(0.15, THREE.MathUtils.lerp(0.65, -0.85, u), -0.42);
    } else {
      this.vmBladeGroup.visible = false;
    }
  }

  private updateAmbientLights(_dt: number): void {
    const cam = this.game.camera;
    const t = this.game.time;

    // 1. Helmet Tactical Flashlight (SpotLight always visible; modulate intensity only!)
    const flashActive = this.phase === 'combat' && this.flashlightOn && !this.playerDbno;
    this.flashlight.intensity = flashActive ? 42 : this.phase === 'intro' ? 14 : 0;
    this.flashlight.position.copy(cam.position);
    _fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
    this.flashlightTarget.position.copy(cam.position).addScaledVector(_fwd, 16);
    this.flashlightTarget.updateMatrixWorld();

    // 2. Dynamic Muzzle Flash Light
    this.muzzleLight.intensity = this.muzzleFlashT > 0 ? 18 : 0;
    this.muzzleLight.position.copy(cam.position).addScaledVector(_fwd, 1.1);
    this.muzzleLight.color.setHex(this.attachment === 'anti_armor' ? 0xff9838 : 0x56eeff);

    // 3. Zone-Contextual Atmospheric Point Lights (always visible, intensity modulated cleanly)
    if (this.phase === 'finale') {
      const pulse = 0.55 + 0.45 * Math.sin(t * 7.5);
      this.envLight1.color.setHex(0xff2814);
      this.envLight1.position.set(0, 12, -248);
      this.envLight1.intensity = 65 * pulse;
      this.envLight2.color.setHex(0xff5228);
      this.envLight2.position.set(0, 4, -252);
      this.envLight2.intensity = 52;
    } else if (this.zoneIndex === 0) {
      // Burning LAAT/i crash firelight
      this.envLight1.color.setHex(0xff6b24);
      this.envLight1.position.set(this.laatCrashPos.x - 1.5, 3.2, this.laatCrashPos.z - 2.0);
      this.envLight1.intensity = 34 + Math.sin(t * 17) * 6 + Math.cos(t * 23) * 4;
      this.envLight2.color.setHex(0xff9a38);
      this.envLight2.position.set(0, 4.5, -48);
      this.envLight2.intensity = 24;
    } else if (this.zoneIndex === 1) {
      // Eerie emerald Geonosian breeding catacomb glow
      this.envLight1.color.setHex(0x38ff68);
      this.envLight1.position.set(0, 3.5, Math.min(-56, Math.max(-118, this.pos.z - 8)));
      this.envLight1.intensity = 22 + Math.sin(t * 3.5) * 4;
      this.envLight2.color.setHex(0xff6228);
      this.envLight2.position.set(0, 3.2, -120);
      this.envLight2.intensity = 20;
    } else if (this.zoneIndex === 2) {
      // Crimson magma abyss under the Foundry Bridge
      this.envLight1.color.setHex(0xff3814);
      this.envLight1.position.set(0, -4.5, Math.min(-132, Math.max(-182, this.pos.z)));
      this.envLight1.intensity = 46 + Math.sin(t * 5) * 8;
      this.envLight2.color.setHex(0x48e8ff);
      this.envLight2.position.set(0, 2.8, -185);
      this.envLight2.intensity = this.blastDoorOpen ? 10 : 22;
    } else {
      // Deep Hive Conduit Chamber glowing orange cores
      const firstAlive = this.conduits.find((c) => c.alive);
      this.envLight1.color.setHex(0xff5a18);
      this.envLight1.position.set(firstAlive ? firstAlive.pos.x : 0, 5.5, firstAlive ? firstAlive.pos.z : -220);
      this.envLight1.intensity = 48 + Math.sin(t * 6.5) * 9;
      this.envLight2.color.setHex(0xff3418);
      this.envLight2.position.set(0, 9.0, -214);
      this.envLight2.intensity = 32;
    }
  }

  // ------------------------------------------------------------------ HUD Telemetry Snapshot
  getHudState(): RcHudState {
    const spec = ATTACHMENT_SPECS[this.attachment];
    const st = this.ammoState[this.attachment];

    let objectiveTitle = 'SECURE THE CRASH RIM';
    let objectiveDetail = 'Eliminate B1 scouts and advance through the cavern arch.';
    let objectivePos: THREE.Vector3 | null = new THREE.Vector3(0, 2.2, -52);

    if (this.phase === 'intro') {
      objectiveTitle = 'LAAT/I EMERGENCY INSERTION';
      objectiveDetail = 'Brace for impact inside Stalgasin Hive chasm.';
      objectivePos = null;
    } else if (this.phase === 'finale') {
      objectiveTitle = 'SEISMIC ANOMALY DETECTED';
      objectiveDetail = 'Unknown bio-signature rising from the abyss...';
      objectivePos = new THREE.Vector3(0, 8, -256);
    } else if (this.zoneIndex === 0) {
      const z0Left = this.enemies.filter((e) => e.alive && e.zone === 0).length;
      objectiveTitle = z0Left > 0 ? `CLEAR B1 SCOUTS (${z0Left} LEFT)` : 'ENTER BREEDING CATACOMBS';
      objectiveDetail = z0Left > 0 ? 'Neutralize Separatist scouts near the downed gunship.' : 'Advance through the glowing cavern arch ahead.';
      objectivePos = new THREE.Vector3(0, 2.4, -52);
    } else if (this.zoneIndex === 1) {
      const z1Left = this.enemies.filter((e) => e.alive && e.zone === 1).length;
      objectiveTitle = z1Left > 0 ? `SURVIVE HIVE AMBUSH (${z1Left} LEFT)` : 'REACH FOUNDRY BRIDGE';
      objectiveDetail = 'Watch the dark alcoves. Press [V] for wrist vibroblade melee.';
      objectivePos = new THREE.Vector3(0, 2.4, -124);
    } else if (this.zoneIndex === 2) {
      if (!this.blastDoorOpen) {
        objectiveTitle = this.breachChargePlanted ? 'BREACH CHARGE ARMED - STAND BACK!' : 'BREACH SEPARATIST BLAST DOOR';
        objectiveDetail = 'Clear B2 Super Battle Droids, then hold [F] at the door or fire Anti-Armor [3].';
        objectivePos = new THREE.Vector3(0, 2.2, -187.5);
      } else {
        objectiveTitle = 'ENTER DEEP HIVE CONDUIT CHAMBER';
        objectiveDetail = 'Advance past the breached blast door.';
        objectivePos = new THREE.Vector3(0, 2.5, -206);
      }
    } else {
      const aliveConduits = this.conduits.filter((c) => c.alive);
      objectiveTitle = `DESTROY CORE CONDUITS (${3 - aliveConduits.length} / 3)`;
      objectiveDetail = 'Use Anti-Armor [3], Sniper [2], or sustained blaster fire on glowing cores.';
      objectivePos = aliveConduits[0] ? aliveConduits[0].pos.clone().setY(3.4) : null;
    }

    const objectiveDist = objectivePos ? Math.round(objectivePos.distanceTo(this.pos)) : 0;

    return {
      active: this.active,
      phase: this.phase,
      zoneIndex: this.zoneIndex,
      zoneName: ZONE_NAMES[this.zoneIndex] ?? ZONE_NAMES[0],
      objectiveTitle,
      objectiveDetail,
      objectivePos,
      objectiveDist,
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      shield: Math.round(this.shield),
      maxShield: this.maxShield,
      shieldRecharging: this.shieldRecharging,
      attachment: this.attachment,
      ammo: st.mag,
      magSize: spec.mag,
      reserve: st.reserve,
      infiniteReserve: spec.infinite,
      reloading: this.reloadT > 0,
      reloadFrac: this.reloadT > 0 ? 1 - this.reloadT / Math.max(0.1, this.reloadDur) : 0,
      aiming: this.aiming,
      sniperScope: this.aiming && this.attachment === 'sniper' && this.phase === 'combat',
      flashlightOn: this.flashlightOn,
      yaw: this.yaw,
      spreadPx: 8 + this.spreadBonus * 14 + (this.aiming ? -5 : 0),
      hitMarkerAlpha: Math.min(1, this.hitMarkerT * 8),
      hitMarkerCrit: this.hitMarkerCrit,
      damageDirAlpha: Math.min(1, this.damageDirT * 2),
      damageDirAngle: this.damageDirAngle,
      splatterAlpha: this.splatterAlpha,
      splatterColor: this.splatterColor,
      wiperFrac: this.wiperT,
      visorBootFrac: this.visorBootFrac,
      squadOrder: this.squadOrder,
      squad: this.squad.map((s) => ({
        id: s.id,
        callsign: s.callsign,
        code: s.code,
        hp: Math.round(s.hp),
        maxHp: s.maxHp,
        state: s.down ? 'DOWN' : s.revivingBoss ? 'REVIVING' : s.engagingT > 0 ? 'ENGAGING' : 'OK',
        accent: s.accent,
      })),
      commsSpeaker: this.commsT > 0 ? this.commsSpeaker : '',
      commsText: this.commsT > 0 ? this.commsText : '',
      commsAccent: this.commsAccent,
      interactPrompt: this.interactPrompt,
      interactFrac: this.interactFrac,
      introSkipHint: this.phase === 'intro' && this.introT > 0.5,
      cliffhangerAlpha: this.cliffhangerAlpha,
      cliffhangerTitle: 'REPUBLIC COMMANDO // GEONOSIS HIVE',
      cliffhangerSub: 'THE HIVE QUEEN AWAKENS - TO BE CONTINUED',
      kills: this.kills,
      elapsed: this.elapsed,
      downs: this.downs,
      completed: this.completed,
      failed: this.failed,
      playerDbno: this.playerDbno,
    };
  }
}
