import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetUrl } from '../core/assetUrl';
import { clamp, distPointSeg3, lerp, mulberry32 } from '../core/math';
import type { Bolt } from '../fx/bolts';
import {
  cloneFotgModel,
  type FotgModelKey,
  preloadFotgModels,
  runSerializedMobile,
} from '../entities/fotgModels';
import type { Game } from '../game';
import type { Ship, ShipVariant } from '../vehicles/ship';
import type { SpaceRadarContact, SpaceTarget } from '../world/space';

export type ScarifAct = 1 | 2 | 3 | 4 | 5 | 6;

export interface ScarifObjectiveState {
  act: ScarifAct;
  title: string;
  detail: string;
  progress: number;
  uploadActive: boolean;
  kills: number;
  deaths: number;
  elapsed: number;
  completed: boolean;
  waypoint: THREE.Vector3 | null;
}

interface ScarifNodeTarget {
  id: string;
  name: string;
  act: ScarifAct;
  group: THREE.Group;
  pos: THREE.Vector3;
  hp: number;
  maxHp: number;
  radius: number;
  alive: boolean;
  target: SpaceTarget;
}

interface ScarifTie {
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  hp: number;
  maxHp: number;
  alive: boolean;
  phase: number;
  fireCD: number;
  act: ScarifAct;
  target: SpaceTarget;
}

interface ScarifBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  fromAlly: boolean;
  dmg: number;
}

interface EscapeShip {
  group: THREE.Group;
  startPos: THREE.Vector3;
  escaped: boolean;
  escapeT: number;
  jumpAt: number;
  kind: 'homeone' | 'nebulonb' | 'cr90';
}

const ORBIT_Y = 2350;
const SHIELD_GATE_POS = new THREE.Vector3(0, 2120, -240);
const PERSECUTOR_BASE = new THREE.Vector3(-190, 2320, -480);
const INTIMIDATOR_BASE = new THREE.Vector3(240, 2340, -520);
const CITADEL_POS = new THREE.Vector3(0, 0, -260);
const UPLOAD_DURATION = 35.0;
const ACT3_DURATION = 32.0;
const ACT6_DURATION = 35.0;

let _hammerheadTemplate: THREE.Group | null = null;
let _hammerheadPending: Promise<THREE.Group | null> | null = null;

function loadHammerheadGlb(isMobile: boolean): Promise<THREE.Group | null> {
  if (_hammerheadTemplate) return Promise.resolve(_hammerheadTemplate);
  if (!_hammerheadPending) {
    _hammerheadPending = runSerializedMobile(isMobile, () => {
      const loader = new GLTFLoader();
      return loader.loadAsync(assetUrl('assets/fotg/hammerhead.glb'));
    })
      .then((gltf) => {
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const sz = new THREE.Vector3();
        box.getSize(sz);
        const maxD = Math.max(0.01, sz.x, sz.y, sz.z);
        root.scale.multiplyScalar(116 / maxD);
        root.updateMatrixWorld(true);
        _hammerheadTemplate = root;
        return root;
      })
      .catch(() => null);
  }
  return _hammerheadPending;
}

function makeFallbackCapital(w: number, h: number, l: number, hex: number): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.48, metalness: 0.42 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat);
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.28, h * 1.1, l * 0.16), mat);
  bridge.position.set(0, h * 0.8, -l * 0.32);
  g.add(body, bridge);
  return g;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _camGoal = new THREE.Vector3();
const _camLook = new THREE.Vector3();

/**
 * Epic ~10-minute 6-act cinematic Battle of Scarif (Rogue One) mission.
 * Acts:
 *   1: Hyperspace arrival & Shield Gate flak/TIE assault (~90s)
 *   2: Disable ISD Persecutor shield domes, turbolasers & reactor nodes (~120s)
 *   3: 32s Hammerhead Corvette ramming cutscene shattering Shield Gate & planetary shield
 *   4: Tropical Scarif archipelago ground battle (AT-ACTs, AT-STs, Citadel 35s upload defense) (~160s)
 *   5: Return to orbit, 3 fresh ISDs arrive, escort Rebel fleet hyperspace escape (~90s)
 *   6: 35s Death Star eclipse, converging superlaser ignition & Tantive IV hyperspace escape
 * Pure 7-bit ASCII, unlimited respawns, zero Fog constructors, zero Light visibility toggles.
 */
export class ScarifBattleMission {
  public active = false;
  public completed = false;
  public act: ScarifAct = 1;
  public group = new THREE.Group();
  public playerVariant: ShipVariant = 'starfighter';
  public onComplete?: () => void;

  private orbitGroup = new THREE.Group();
  private groundGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private ownedFallbackShips: Partial<Record<ShipVariant, Ship>> = {};

  private shieldGate: THREE.Group | null = null;
  private shieldDome: THREE.Mesh | null = null;
  private shieldDomeMat: THREE.MeshBasicMaterial | null = null;
  private shieldWave: THREE.Mesh | null = null;
  private shieldWaveMat: THREE.MeshBasicMaterial | null = null;
  private isdPersecutor: THREE.Group | null = null;
  private isdIntimidator: THREE.Group | null = null;
  private hammerheadShip: THREE.Group | null = null;
  private deathStarMesh: THREE.Group | null = null;
  private superlaserGroup = new THREE.Group();
  private superlaserCore: THREE.Mesh | null = null;
  private superlaserTributaries: THREE.Mesh[] = [];
  private plasmaDome: THREE.Mesh | null = null;
  private plasmaDomeMat: THREE.MeshBasicMaterial | null = null;
  private freshIsds: THREE.Group[] = [];
  private escapeFleet: EscapeShip[] = [];
  private tantiveIv: THREE.Group | null = null;
  private citadelDish: THREE.Mesh | null = null;

  private nodes: ScarifNodeTarget[] = [];
  private ties: ScarifTie[] = [];
  private bolts: ScarifBolt[] = [];

  private elapsed = 0;
  private actT = 0;
  private uploadProgress = 0;
  private kills = 0;
  private deaths = 0;
  private waveSpawned = new Set<string>();
  private respawnTimer = 0;
  private subtitleKey = '';
  private buildToken = 0;
  private prevBackground: THREE.Color | THREE.Texture | null = null;
  private fallbackCaps: { obj: THREE.Group; key: FotgModelKey; meters: number; parent: THREE.Group }[] = [];
  private fallbackWalkers: { node: ScarifNodeTarget; key: FotgModelKey; meters: number; tintOrange: boolean; parent: THREE.Group }[] = [];
  private fallbackTies: { tie: ScarifTie; key: FotgModelKey; parent: THREE.Group }[] = [];
  private assetsPreloaded = false;

  private readonly allyBoltGeo = new THREE.BoxGeometry(0.45, 0.45, 11.5);
  private readonly empBoltGeo = new THREE.BoxGeometry(0.55, 0.55, 12.5);
  private readonly allyBoltMat = new THREE.MeshBasicMaterial({ color: 0xff4238 });
  private readonly empBoltMat = new THREE.MeshBasicMaterial({ color: 0x36ff64 });

  constructor(private game: Game) {
    this.group.name = 'scarif-battle-mission';
    this.group.visible = false;
    this.group.add(this.orbitGroup, this.groundGroup, this.fxGroup);
    this.game.scene.add(this.group);
  }

  public isCutsceneActive(): boolean {
    return this.active && (this.act === 3 || this.act === 6);
  }

  public getObjectiveState(): ScarifObjectiveState {
    const aliveActNodes = this.nodes.filter((n) => n.act === this.act && n.alive);
    const totalActNodes = this.nodes.filter((n) => n.act === this.act).length || 1;
    let title = 'Battle of Scarif';
    let detail = '';
    let progress = 0;
    let waypoint: THREE.Vector3 | null = null;

    if (this.act === 1) {
      title = 'ACT I: SHIELD GATE ASSAULT';
      const aliveTies = this.ties.filter((t) => t.act === 1 && t.alive).length;
      detail = `Destroy Gate Flak Turrets (${totalActNodes - aliveActNodes.length}/${totalActNodes}) & TIE Escorts (${aliveTies} left)`;
      progress = (totalActNodes - aliveActNodes.length) / totalActNodes;
      waypoint = aliveActNodes[0]?.pos ?? SHIELD_GATE_POS;
    } else if (this.act === 2) {
      title = 'ACT II: DISABLE ISD PERSECUTOR';
      detail = `Destroy Shield Domes, Turbolasers & Reactors (${totalActNodes - aliveActNodes.length}/${totalActNodes})`;
      progress = (totalActNodes - aliveActNodes.length) / totalActNodes;
      waypoint = aliveActNodes[0]?.pos ?? PERSECUTOR_BASE;
    } else if (this.act === 3) {
      title = 'ACT III: LIGHTMAKER IMPACT';
      detail = 'Corvette Lightmaker is ramming Persecutor into the Shield Gate!';
      progress = clamp(this.actT / ACT3_DURATION, 0, 1);
      waypoint = SHIELD_GATE_POS;
    } else if (this.act === 4) {
      if (aliveActNodes.length > 0) {
        title = 'ACT IV: SCARIF ARCHIPELAGO';
        detail = `Eliminate AT-ACTs, AT-STs & Beach Turrets (${totalActNodes - aliveActNodes.length}/${totalActNodes})`;
        progress = (totalActNodes - aliveActNodes.length) / totalActNodes;
        waypoint = aliveActNodes[0].pos;
      } else {
        title = 'ACT IV: CITADEL DATA UPLOAD';
        const pct = Math.round((this.uploadProgress / UPLOAD_DURATION) * 100);
        detail = `Defend the Citadel Transmission Dish (${pct}%)`;
        progress = clamp(this.uploadProgress / UPLOAD_DURATION, 0, 1);
        waypoint = new THREE.Vector3(CITADEL_POS.x, 210, CITADEL_POS.z);
      }
    } else if (this.act === 5) {
      const escaped = this.escapeFleet.filter((e) => e.escaped).length;
      title = 'ACT V: FLEET EVACUATION';
      detail = `Escort Rebel Fleet escape (${escaped}/${this.escapeFleet.length}) -- 3 ISDs inbound!`;
      progress = this.escapeFleet.length ? escaped / this.escapeFleet.length : 1;
      waypoint = new THREE.Vector3(0, ORBIT_Y + 40, 420);
    } else {
      title = 'ACT VI: SINGLE-REACTOR IGNITION';
      detail = this.completed ? 'Plans transmitted -- Hope survives.' : 'Death Star rising over Scarif...';
      progress = clamp(this.actT / ACT6_DURATION, 0, 1);
      waypoint = CITADEL_POS;
    }

    return {
      act: this.act,
      title,
      detail,
      progress,
      uploadActive: this.act === 4 && aliveActNodes.length === 0,
      kills: this.kills,
      deaths: this.deaths,
      elapsed: this.elapsed,
      completed: this.completed,
      waypoint,
    };
  }

  public getTargets(): SpaceTarget[] {
    const out: SpaceTarget[] = [];
    for (const n of this.nodes) {
      if (n.alive && n.act === this.act) out.push(n.target);
    }
    for (const t of this.ties) {
      if (t.alive && t.act === this.act) out.push(t.target);
    }
    return out;
  }

  public getEnemyTargets(): { pos: THREE.Vector3; alive: boolean }[] {
    return this.getTargets();
  }

  public getRadarContacts(): SpaceRadarContact[] {
    const out: SpaceRadarContact[] = [];
    for (const n of this.nodes) {
      if (n.alive && n.act === this.act) {
        out.push({ pos: n.pos, team: 'capital', name: n.name });
      }
    }
    for (const t of this.ties) {
      if (t.alive && t.act === this.act) {
        out.push({ pos: t.pos, team: 'enemy', name: 'TIE Fighter' });
      }
    }
    for (const ef of this.escapeFleet) {
      if (!ef.escaped && this.act >= 5) {
        out.push({ pos: ef.group.position, team: 'ally', name: ef.kind.toUpperCase() });
      }
    }
    return out;
  }

  public checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (!this.active || b.team !== 'player' || this.isCutsceneActive()) return false;
    const isMissile = b.kind === 'missile';
    for (const n of this.nodes) {
      if (!n.alive || n.act !== this.act) continue;
      if (distPointSeg3(n.pos, from, to).d < n.radius + (isMissile ? 5.5 : 2.8)) {
        this.damageNode(n.id, b.damage);
        this.game.fx.burst(to, 0xffb860, 14, 6, { life: 0.3 });
        this.game.hud.notifyHitConfirm(!n.alive);
        return true;
      }
    }
    for (const t of this.ties) {
      if (!t.alive || t.act !== this.act) continue;
      if (distPointSeg3(t.pos, from, to).d < (isMissile ? 11.5 : 7.0)) {
        this.damageTie(t, b.damage);
        this.game.fx.burst(to, 0xffb860, 12, 5.5, { life: 0.28 });
        this.game.hud.notifyHitConfirm(!t.alive);
        return true;
      }
    }
    return false;
  }

  public async ensureAssetsReady(): Promise<void> {
    const isMob = this.game.input.isMobile || this.game.isMobileGraphics;
    const keys: FotgModelKey[] = [
      'shield_gate',
      'isd',
      'homeone',
      'nebulonb',
      'cr90',
      'atat',
      'atst',
      'death_star_ii',
      'tie_fighter',
      'tie_interceptor',
    ];
    await Promise.all([preloadFotgModels(keys, isMob), loadHammerheadGlb(isMob)]);
    this.assetsPreloaded = true;
    if (this.active) {
      this.refreshModelSwaps();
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

  private clearSceneGroups(): void {
    const clearGrp = (g: THREE.Group) => {
      while (g.children.length > 0) {
        g.remove(g.children[0]);
      }
    };
    clearGrp(this.orbitGroup);
    clearGrp(this.groundGroup);
    clearGrp(this.fxGroup);
    this.superlaserGroup = new THREE.Group();
    this.superlaserTributaries = [];
    this.superlaserCore = null;
    this.nodes = [];
    this.ties = [];
    this.bolts = [];
    this.freshIsds = [];
    this.escapeFleet = [];
    this.shieldGate = null;
    this.shieldDome = null;
    this.shieldDomeMat = null;
    this.shieldWave = null;
    this.shieldWaveMat = null;
    this.isdPersecutor = null;
    this.isdIntimidator = null;
    this.hammerheadShip = null;
    this.deathStarMesh = null;
    this.plasmaDome = null;
    this.plasmaDomeMat = null;
    this.tantiveIv = null;
    this.citadelDish = null;
    this.fallbackCaps = [];
    this.fallbackWalkers = [];
    this.fallbackTies = [];
    this.waveSpawned.clear();
  }

  public enter(shipVariant: ShipVariant = 'starfighter'): void {
    if (this.game.order66?.active) this.game.order66.exit();
    if (this.game.campaign?.active) this.game.campaign.exit();
    if (this.game.assault?.active) this.game.exitStarshipAssault(false);
    if (this.game.nonnah?.active) this.game.nonnah.exit();
    if (this.game.sullust?.active) this.game.sullust.exit();
    if (this.game.corellia?.active) this.game.corellia.exit();
    if (this.game.kile2?.active) this.game.kile2.exit();
    if (this.game.rogue?.active) this.game.rogue.exit();
    if (this.game.jediStarfighter?.active) this.game.jediStarfighter.exit();
    if (this.game.republicCommando?.active) this.game.republicCommando.exit();
    if (this.game.podrace?.active) this.game.podrace.exit();
    if (this.game.coruscantCity?.active) this.game.coruscantCity.exit();

    this.buildToken++;
    const tok = this.buildToken;
    this.clearSceneGroups();

    this.active = true;
    this.completed = false;
    this.act = 1;
    this.actT = 0;
    this.elapsed = 0;
    this.uploadProgress = 0;
    this.kills = 0;
    this.deaths = 0;
    this.respawnTimer = 0;
    this.subtitleKey = '';
    this.playerVariant = shipVariant;
    this.group.visible = true;

    this.game.setIslandVisible(false);
    this.game.phys.suppressIsland = true;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = () => 6;
    if (this.game.space) this.game.space.group.visible = false;
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = false;
    }
    for (const c of this.game.cars) c.group.visible = false;
    for (const hv of this.game.hovers) hv.group.visible = false;

    const isMob = this.game.input.isMobile || this.game.isMobileGraphics;
    if (!this.assetsPreloaded) {
      void this.ensureAssetsReady().then(() => {
        if (this.active && this.buildToken === tok) {
          this.refreshModelSwaps();
        }
      });
    }

    this.buildOrbitTheater(isMob);
    this.buildGroundArchipelago(isMob);
    this.groundGroup.visible = false;
    this.buildActNodesAndWaves(isMob);

    const playerShip = this.getShipForVariant(shipVariant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === playerShip;
    }
    this.game.activeShip = playerShip;
    playerShip.occupied = true;
    playerShip.placeFlying(0, ORBIT_Y + 40, 820, Math.PI, 108);

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(playerShip.pos);

    this.prevBackground = this.game.scene.background;
    this.game.cinematic?.setEnvPreset('scarif');
    this.game.setSceneFog(0x05101e, 0.00004);
    this.game.scene.background = new THREE.Color(0x030710);
    this.game.hud.setLetterbox(false);
    this.game.hud.setCinematicSub('ADMIRAL RADDUS', 'Rogue One has reached Scarif. Disable the Shield Gate fleet!');
    this.game.cam.resetUp();
  }

  public exit(): void {
    if (!this.active) return;
    this.active = false;
    this.buildToken++;
    this.group.visible = false;
    this.clearSceneGroups();
    this.game.hud.setLetterbox(false);
    this.game.hud.setCinematicSub('', '');
    this.game.scene.background = this.prevBackground;
    this.prevBackground = null;
    this.game.phys.suppressIsland = false;
    this.game.phys.floorOverride = null;
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = true;
    }
    if (this.game.world?.sky) this.game.world.sky.visible = true;
    this.game.setIslandVisible(true);
    this.game.cinematic?.setEnvPreset('default');
  }

  private cloneCap(key: FotgModelKey, meters: number, fallbackHex: number, trackParent?: THREE.Group): THREE.Group {
    const m = cloneFotgModel(key);
    if (m) {
      const box = new THREE.Box3().setFromObject(m);
      const sz = new THREE.Vector3();
      box.getSize(sz);
      const maxD = Math.max(0.01, sz.x, sz.y, sz.z);
      m.scale.multiplyScalar(meters / maxD);
      return m;
    }
    const fb = makeFallbackCapital(meters * 0.32, meters * 0.14, meters, fallbackHex);
    if (trackParent) {
      this.fallbackCaps.push({ obj: fb, key, meters, parent: trackParent });
    }
    return fb;
  }

  private buildOrbitTheater(isMob: boolean): void {
    // 0. Deep-space starfield sphere
    const starRnd = mulberry32(20161217);
    const starCount = isMob ? 650 : 1100;
    const starPos = new Float32Array(starCount * 3);
    const starCol = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const u = starRnd() * 2 - 1;
      const th = starRnd() * Math.PI * 2;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const r = 7800 + starRnd() * 2200;
      starPos[i * 3] = Math.cos(th) * s * r;
      starPos[i * 3 + 1] = u * r * 0.72 + 1800;
      starPos[i * 3 + 2] = Math.sin(th) * s * r;
      const tint = starRnd();
      const br = 0.65 + starRnd() * 0.35;
      starCol[i * 3] = tint > 0.78 ? br * 0.85 : br;
      starCol[i * 3 + 1] = tint > 0.78 ? br * 0.92 : tint < 0.16 ? br * 0.9 : br;
      starCol[i * 3 + 2] = tint < 0.16 ? br * 0.75 : br;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
    const starField = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ size: 22, sizeAttenuation: true, vertexColors: true, depthWrite: false, fog: false }),
    );
    this.orbitGroup.add(starField);

    // 1. Orbital Scarif curvature globe below the Shield Gate (textured with Scarif orbital map)
    const scarifTex = new THREE.TextureLoader().load(assetUrl('assets/maps/scarif.jpg'));
    scarifTex.colorSpace = THREE.SRGBColorSpace;
    const scarifGlobe = new THREE.Mesh(
      new THREE.SphereGeometry(2800, isMob ? 32 : 52, isMob ? 22 : 36),
      new THREE.MeshStandardMaterial({
        map: scarifTex,
        color: 0xaadfe6,
        roughness: 0.68,
        metalness: 0.06,
      }),
    );
    scarifGlobe.position.set(0, -1450, -680);
    scarifGlobe.rotation.z = 0.18;
    scarifGlobe.rotation.x = 0.42;
    this.orbitGroup.add(scarifGlobe);

    // 2. Translucent cyan planetary energy shield dome above archipelago
    this.shieldDomeMat = new THREE.MeshBasicMaterial({
      color: 0x46e8ff,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      wireframe: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.shieldDome = new THREE.Mesh(
      new THREE.SphereGeometry(2200, isMob ? 20 : 36, isMob ? 12 : 20, 0, Math.PI * 2, 0, Math.PI * 0.45),
      this.shieldDomeMat,
    );
    this.shieldDome.position.set(0, 120, -240);
    this.orbitGroup.add(this.shieldDome);

    // Shattering shockwave ring for Act 3
    this.shieldWaveMat = new THREE.MeshBasicMaterial({
      color: 0xaefbff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.shieldWave = new THREE.Mesh(new THREE.RingGeometry(40, 110, 48).rotateX(-Math.PI / 2), this.shieldWaveMat);
    this.shieldWave.position.copy(SHIELD_GATE_POS);
    this.shieldWave.visible = false;
    this.fxGroup.add(this.shieldWave);

    // 3. Shield Gate station
    this.shieldGate = this.cloneCap('shield_gate', 320, 0x8694a4, this.orbitGroup);
    this.shieldGate.position.copy(SHIELD_GATE_POS);
    this.orbitGroup.add(this.shieldGate);

    // 4. Two Imperial Star Destroyers: Persecutor (lead target) & Intimidator
    this.isdPersecutor = this.cloneCap('isd', 360, 0x9aa4b0, this.orbitGroup);
    this.isdPersecutor.position.copy(PERSECUTOR_BASE);
    this.isdPersecutor.rotation.y = 0.26;
    this.orbitGroup.add(this.isdPersecutor);

    this.isdIntimidator = this.cloneCap('isd', 360, 0x8f9aa6, this.orbitGroup);
    this.isdIntimidator.position.copy(INTIMIDATOR_BASE);
    this.isdIntimidator.rotation.y = -0.18;
    this.orbitGroup.add(this.isdIntimidator);

    // 5. Hammerhead Corvette Lightmaker (moves in Act 3 cutscene)
    this.hammerheadShip = _hammerheadTemplate
      ? _hammerheadTemplate.clone(true)
      : makeFallbackCapital(32, 22, 112, 0xc8c0b0);
    this.hammerheadShip.position.set(-480, 2320, -140);
    this.hammerheadShip.rotation.y = Math.PI * 0.42;
    this.orbitGroup.add(this.hammerheadShip);

    // 6. Rebel Fleet (Profundity + 2 Nebulon-B + 3 CR90)
    const fleetSpecs: { kind: 'homeone' | 'nebulonb' | 'cr90'; pos: [number, number, number]; m: number; jumpAt: number }[] = [
      { kind: 'homeone', pos: [-260, 2440, 420], m: 240, jumpAt: 58 },
      { kind: 'nebulonb', pos: [220, 2410, 390], m: 145, jumpAt: 34 },
      { kind: 'nebulonb', pos: [380, 2360, 560], m: 145, jumpAt: 46 },
      { kind: 'cr90', pos: [-110, 2390, 580], m: 78, jumpAt: 16 },
      { kind: 'cr90', pos: [140, 2350, 620], m: 78, jumpAt: 24 },
      { kind: 'cr90', pos: [-380, 2380, 540], m: 78, jumpAt: 40 },
    ];
    for (const fs of fleetSpecs) {
      const grp = this.cloneCap(fs.kind, fs.m, fs.kind === 'homeone' ? 0x9aa4a0 : 0xc4beb4, this.orbitGroup);
      grp.position.set(fs.pos[0], fs.pos[1], fs.pos[2]);
      grp.rotation.y = Math.PI;
      this.orbitGroup.add(grp);
      this.escapeFleet.push({
        group: grp,
        startPos: grp.position.clone(),
        escaped: false,
        escapeT: 0,
        jumpAt: fs.jumpAt,
        kind: fs.kind,
      });
    }

    // 7. Three fresh reinforcement ISDs (hidden until Act 5)
    const freshCoords: [number, number, number][] = [
      [-520, 2560, -1100],
      [0, 2610, -1250],
      [540, 2540, -1080],
    ];
    for (const fc of freshCoords) {
      const fIsd = this.cloneCap('isd', 360, 0x9ca6b2, this.orbitGroup);
      fIsd.position.set(fc[0], fc[1], fc[2]);
      fIsd.visible = false;
      this.orbitGroup.add(fIsd);
      this.freshIsds.push(fIsd);
    }

    // 8. Death Star & 8 converging emerald superlaser beams (Act 6 Finale)
    this.deathStarMesh = this.cloneCap('death_star_ii', 1800, 0x7c848e, this.orbitGroup);
    this.deathStarMesh.position.set(-1600, 3200, -4800);
    this.deathStarMesh.visible = false;
    this.orbitGroup.add(this.deathStarMesh);

    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x3eff72,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dishFocus = new THREE.Vector3(-1240, 2940, -3950);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const start = new THREE.Vector3(dishFocus.x + Math.cos(a) * 190, dishFocus.y + Math.sin(a) * 190, dishFocus.z - 80);
      const len = start.distanceTo(dishFocus);
      const trib = new THREE.Mesh(new THREE.CylinderGeometry(5, 11, len, 8), beamMat);
      trib.position.copy(start).lerp(dishFocus, 0.5);
      trib.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), _v1.copy(dishFocus).sub(start).normalize());
      this.superlaserGroup.add(trib);
      this.superlaserTributaries.push(trib);
    }
    const coreEnd = new THREE.Vector3(CITADEL_POS.x, 40, CITADEL_POS.z - 900);
    const coreLen = dishFocus.distanceTo(coreEnd);
    this.superlaserCore = new THREE.Mesh(new THREE.CylinderGeometry(28, 42, coreLen, 12), beamMat);
    this.superlaserCore.position.copy(dishFocus).lerp(coreEnd, 0.5);
    this.superlaserCore.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), _v1.copy(coreEnd).sub(dishFocus).normalize());
    this.superlaserCore.visible = false;
    this.superlaserGroup.add(this.superlaserCore);
    this.superlaserGroup.visible = false;
    this.fxGroup.add(this.superlaserGroup);

    // Expanding incandescent plasma shockwave dome (Act 6)
    this.plasmaDomeMat = new THREE.MeshBasicMaterial({
      color: 0xffa642,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.plasmaDome = new THREE.Mesh(new THREE.SphereGeometry(1, isMob ? 18 : 32, isMob ? 14 : 24), this.plasmaDomeMat);
    this.plasmaDome.position.set(CITADEL_POS.x, 0, CITADEL_POS.z - 900);
    this.plasmaDome.visible = false;
    this.fxGroup.add(this.plasmaDome);

    // Lone CR90 Tantive IV escaping in Act 6
    this.tantiveIv = this.cloneCap('cr90', 78, 0xe8e2d8, this.orbitGroup);
    this.tantiveIv.position.set(80, 2380, 480);
    this.tantiveIv.visible = false;
    this.orbitGroup.add(this.tantiveIv);
  }

  private buildGroundArchipelago(isMob: boolean): void {
    // 1. Sunlit turquoise tropical Scarif ocean
    const sea = new THREE.Mesh(
      new THREE.PlaneGeometry(6200, 6200, 1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x169aa4, roughness: 0.24, metalness: 0.14 }),
    );
    sea.position.y = 0;
    this.groundGroup.add(sea);

    // 2. White sand islands & emerald palm groves
    const sandMat = new THREE.MeshStandardMaterial({ color: 0xe6d4a8, roughness: 0.88, metalness: 0.02 });
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x2f6c32, roughness: 0.84, metalness: 0.02 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x624830, roughness: 0.92, metalness: 0.02 });
    const rnd = mulberry32(20161216);

    const islandSpecs: [number, number, number, number][] = [
      [0, -260, 210, 16],
      [-340, -100, 145, 11],
      [330, -110, 150, 12],
      [-230, 180, 110, 9],
      [250, 220, 125, 10],
    ];
    for (const [ix, iz, ir, ih] of islandSpecs) {
      const mound = new THREE.Mesh(new THREE.CylinderGeometry(ir * 0.68, ir, ih, 18), sandMat);
      mound.position.set(ix, ih * 0.35, iz);
      const turf = new THREE.Mesh(new THREE.CylinderGeometry(ir * 0.56, ir * 0.64, ih * 0.45, 16), grassMat);
      turf.position.set(ix, ih * 0.72, iz);
      this.groundGroup.add(mound, turf);

      // Palms around each island
      const palmCnt = isMob ? 6 : 14;
      for (let pi = 0; pi < palmCnt; pi++) {
        const a = rnd() * Math.PI * 2;
        const r = ir * (0.28 + rnd() * 0.36);
        const px = ix + Math.cos(a) * r;
        const pz = iz + Math.sin(a) * r;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.9, 14, 5), trunkMat);
        trunk.position.set(px, ih * 0.9 + 6, pz);
        trunk.rotation.z = (rnd() - 0.5) * 0.28;
        const crown = new THREE.Mesh(new THREE.ConeGeometry(5.5, 4.5, 6), grassMat);
        crown.position.set(px, ih * 0.9 + 13.5, pz);
        this.groundGroup.add(trunk, crown);
      }
    }

    // 3. Towering white Scarif Citadel Tower & transmission dish
    const citadelMat = new THREE.MeshStandardMaterial({ color: 0xe6e4dc, roughness: 0.46, metalness: 0.24 });
    const spireBase = new THREE.Mesh(new THREE.CylinderGeometry(28, 52, 95, 16), citadelMat);
    spireBase.position.set(CITADEL_POS.x, 47, CITADEL_POS.z);
    const spireMid = new THREE.Mesh(new THREE.CylinderGeometry(16, 26, 130, 14), citadelMat);
    spireMid.position.set(CITADEL_POS.x, 155, CITADEL_POS.z);
    this.citadelDish = new THREE.Mesh(
      new THREE.CylinderGeometry(14, 8, 5, 16),
      new THREE.MeshStandardMaterial({ color: 0x38d8ff, emissive: 0x1692cc, emissiveIntensity: 0.95, roughness: 0.25 }),
    );
    this.citadelDish.position.set(CITADEL_POS.x, 224, CITADEL_POS.z);
    this.groundGroup.add(spireBase, spireMid, this.citadelDish);
  }

  private addNodeTarget(
    id: string,
    name: string,
    act: ScarifAct,
    pos: THREE.Vector3,
    hp: number,
    radius: number,
    mesh: THREE.Group,
  ): void {
    mesh.position.copy(pos);
    if (act <= 3 || act >= 5) this.orbitGroup.add(mesh);
    else this.groundGroup.add(mesh);

    const tgt: SpaceTarget = {
      pos: mesh.position,
      vel: new THREE.Vector3(),
      alive: true,
      radius,
      name,
      isCapitalPart: act === 2,
      damage: (amt: number) => this.damageNode(id, amt),
    };
    this.nodes.push({ id, name, act, group: mesh, pos: mesh.position, hp, maxHp: hp, radius, alive: true, target: tgt });
  }

  private buildActNodesAndWaves(isMob: boolean): void {
    const hullPodMat = new THREE.MeshStandardMaterial({ color: 0x3a424d, roughness: 0.45, metalness: 0.62 });
    const glowRed = new THREE.MeshBasicMaterial({ color: 0xff5a36 });
    const glowCyan = new THREE.MeshBasicMaterial({ color: 0x48e8ff });
    const mkNodeBox = (r: number, mat: THREE.Material) => {
      const g = new THREE.Group();
      const podR = Math.max(2.8, Math.min(4.2, r * 0.44));
      const base = new THREE.Mesh(new THREE.CylinderGeometry(podR * 0.85, podR * 1.15, podR * 0.9, 8), hullPodMat);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(podR * 0.58, 10, 8), hullPodMat);
      cap.position.y = podR * 0.38;
      const core = new THREE.Mesh(new THREE.SphereGeometry(podR * 0.34, 8, 6), mat);
      core.position.y = podR * 0.62;
      g.add(base, cap, core);
      return g;
    };

    // Act 1: 6 Shield Gate flak turrets
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const p = new THREE.Vector3(
        SHIELD_GATE_POS.x + Math.cos(a) * 145,
        SHIELD_GATE_POS.y + Math.sin(a) * 40,
        SHIELD_GATE_POS.z + Math.sin(a) * 145,
      );
      this.addNodeTarget(`gate_tur_${i}`, `Gate Flak Turret ${i + 1}`, 1, p, 95, 16, mkNodeBox(9, glowRed));
    }

    // Act 2: ISD Persecutor shield domes, turbolasers & ventral reactor nodes
    const pSpecs: [string, string, number, number, number, number][] = [
      ['sd_dome_l', 'Port Bridge Shield Dome', -34, 62, -98, 160],
      ['sd_dome_r', 'Starboard Bridge Shield Dome', 34, 62, -98, 160],
      ['sd_tl_1', 'Heavy Turbolaser Port', -58, 22, 10, 110],
      ['sd_tl_2', 'Heavy Turbolaser Starboard', 58, 22, 10, 110],
      ['sd_tl_3', 'Forward Battery Port', -36, 16, 86, 110],
      ['sd_tl_4', 'Forward Battery Starboard', 36, 16, 86, 110],
      ['sd_reac_1', 'Ventral Ion Node A', -22, -24, 30, 180],
      ['sd_reac_2', 'Ventral Ion Node B', 22, -24, 30, 180],
    ];
    for (const [id, label, ox, oy, oz, hp] of pSpecs) {
      const isShield = id.startsWith('sd_dome');
      this.addNodeTarget(
        id,
        label,
        2,
        new THREE.Vector3(PERSECUTOR_BASE.x + ox, PERSECUTOR_BASE.y + oy, PERSECUTOR_BASE.z + oz),
        hp,
        18,
        mkNodeBox(isShield ? 10 : 7.5, isShield ? glowCyan : glowRed),
      );
    }

    // Act 4: 2 Orange-Accented AT-ACT Walkers + 3 AT-STs + 4 Beach Turrets
    const atActPositions: [number, number, number][] = [
      [-160, 10, -140],
      [185, 10, -150],
    ];
    for (let i = 0; i < atActPositions.length; i++) {
      const p = atActPositions[i];
      const hadFallback = !cloneFotgModel('atat');
      const walker = this.cloneCap('atat', 38, 0xd8782c);
      walker.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.material && (m.material as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          const sm = (m.material as THREE.MeshStandardMaterial).clone();
          sm.color.lerp(new THREE.Color(0xd96e26), 0.38);
          m.material = sm;
        }
      });
      this.addNodeTarget(`atact_${i}`, `AT-ACT Cargo Walker ${i + 1}`, 4, new THREE.Vector3(p[0], p[1], p[2]), 260, 22, walker);
      if (hadFallback) {
        const added = this.nodes[this.nodes.length - 1];
        this.fallbackWalkers.push({ node: added, key: 'atat', meters: 38, tintOrange: true, parent: this.groundGroup });
      }
    }
    const atStPositions: [number, number, number][] = [
      [-85, 10, -170],
      [95, 10, -165],
      [0, 10, -90],
    ];
    for (let i = 0; i < atStPositions.length; i++) {
      const p = atStPositions[i];
      const hadFallback = !cloneFotgModel('atst');
      const st = this.cloneCap('atst', 14, 0x86909c);
      this.addNodeTarget(`atst_${i}`, `AT-ST Patrol ${i + 1}`, 4, new THREE.Vector3(p[0], p[1], p[2]), 110, 12, st);
      if (hadFallback) {
        const added = this.nodes[this.nodes.length - 1];
        this.fallbackWalkers.push({ node: added, key: 'atst', meters: 14, tintOrange: false, parent: this.groundGroup });
      }
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.5;
      this.addNodeTarget(
        `beach_tur_${i}`,
        `Beach Turret ${i + 1}`,
        4,
        new THREE.Vector3(Math.cos(a) * 145, 14, -260 + Math.sin(a) * 120),
        90,
        12,
        mkNodeBox(6, glowRed),
      );
    }

    this.spawnTieWave(1, isMob ? 5 : 9, SHIELD_GATE_POS, 260);
  }

  private spawnTieWave(act: ScarifAct, count: number, center: THREE.Vector3, spread: number): void {
    const key = `tie_act_${act}`;
    if (this.waveSpawned.has(key)) return;
    this.waveSpawned.add(key);
    for (let i = 0; i < count; i++) {
      const tieKey: FotgModelKey = i % 2 === 0 ? 'tie_fighter' : 'tie_interceptor';
      const m = cloneFotgModel(tieKey);
      const grp = m ?? makeFallbackCapital(7, 7, 6, 0x525a64);
      const parent = act === 4 ? this.groundGroup : this.orbitGroup;
      const a = (i / Math.max(1, count)) * Math.PI * 2;
      grp.position.set(
        center.x + Math.cos(a) * spread,
        center.y + ((i % 3) - 1) * 42,
        center.z + Math.sin(a) * spread,
      );
      parent.add(grp);

      const tie: ScarifTie = {
        group: grp,
        pos: grp.position,
        vel: new THREE.Vector3(),
        hp: act >= 5 ? 65 : 50,
        maxHp: act >= 5 ? 65 : 50,
        alive: true,
        phase: i * 1.13,
        fireCD: 1.0 + i * 0.25,
        act,
        target: {
          pos: grp.position,
          vel: new THREE.Vector3(),
          alive: true,
          radius: 10,
          name: 'TIE Fighter',
          damage: (amt: number) => this.damageTie(tie, amt),
        },
      };
      this.ties.push(tie);
      if (!m) {
        this.fallbackTies.push({ tie, key: tieKey, parent });
      }
    }
  }

  private refreshModelSwaps(): void {
    // Re-populate Hammerhead if it finished loading asynchronously after enter()
    if (_hammerheadTemplate && this.hammerheadShip) {
      const pos = this.hammerheadShip.position.clone();
      const rot = this.hammerheadShip.rotation.clone();
      const vis = this.hammerheadShip.visible;
      this.orbitGroup.remove(this.hammerheadShip);
      this.hammerheadShip = _hammerheadTemplate.clone(true);
      this.hammerheadShip.position.copy(pos);
      this.hammerheadShip.rotation.copy(rot);
      this.hammerheadShip.visible = vis;
      this.orbitGroup.add(this.hammerheadShip);
    }
    // Swap any fallback capital meshes once their GLBs are ready
    for (let i = this.fallbackCaps.length - 1; i >= 0; i--) {
      const fc = this.fallbackCaps[i];
      const real = cloneFotgModel(fc.key);
      if (!real) continue;
      const box = new THREE.Box3().setFromObject(real);
      const sz = new THREE.Vector3();
      box.getSize(sz);
      real.scale.multiplyScalar(fc.meters / Math.max(0.01, sz.x, sz.y, sz.z));
      real.position.copy(fc.obj.position);
      real.rotation.copy(fc.obj.rotation);
      real.visible = fc.obj.visible;
      fc.parent.remove(fc.obj);
      fc.parent.add(real);
      if (this.shieldGate === fc.obj) this.shieldGate = real;
      if (this.isdPersecutor === fc.obj) this.isdPersecutor = real;
      if (this.isdIntimidator === fc.obj) this.isdIntimidator = real;
      if (this.deathStarMesh === fc.obj) this.deathStarMesh = real;
      if (this.tantiveIv === fc.obj) this.tantiveIv = real;
      const fi = this.freshIsds.indexOf(fc.obj);
      if (fi >= 0) this.freshIsds[fi] = real;
      for (const ef of this.escapeFleet) {
        if (ef.group === fc.obj) ef.group = real;
      }
      this.fallbackCaps.splice(i, 1);
    }
    // Swap any fallback AT-ACT / AT-ST walker meshes
    for (let i = this.fallbackWalkers.length - 1; i >= 0; i--) {
      const fw = this.fallbackWalkers[i];
      const real = cloneFotgModel(fw.key);
      if (!real) continue;
      const box = new THREE.Box3().setFromObject(real);
      const sz = new THREE.Vector3();
      box.getSize(sz);
      real.scale.multiplyScalar(fw.meters / Math.max(0.01, sz.x, sz.y, sz.z));
      if (fw.tintOrange) {
        real.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh && m.material && (m.material as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
            const sm = (m.material as THREE.MeshStandardMaterial).clone();
            sm.color.lerp(new THREE.Color(0xd96e26), 0.38);
            m.material = sm;
          }
        });
      }
      real.position.copy(fw.node.group.position);
      real.rotation.copy(fw.node.group.rotation);
      real.visible = fw.node.alive && fw.node.group.visible;
      fw.parent.remove(fw.node.group);
      fw.parent.add(real);
      fw.node.group = real;
      fw.node.pos = real.position;
      fw.node.target.pos = real.position;
      this.fallbackWalkers.splice(i, 1);
    }
    // Swap any fallback TIE meshes
    for (let i = this.fallbackTies.length - 1; i >= 0; i--) {
      const ft = this.fallbackTies[i];
      const real = cloneFotgModel(ft.key);
      if (!real) continue;
      real.position.copy(ft.tie.group.position);
      real.rotation.copy(ft.tie.group.rotation);
      real.visible = ft.tie.alive && ft.tie.group.visible;
      ft.parent.remove(ft.tie.group);
      ft.parent.add(real);
      ft.tie.group = real;
      ft.tie.pos = real.position;
      ft.tie.target.pos = real.position;
      this.fallbackTies.splice(i, 1);
    }
  }

  private damageNode(id: string, dmg: number): void {
    const n = this.nodes.find((x) => x.id === id);
    if (!n || !n.alive) return;
    n.hp -= dmg;
    if (n.hp <= 0) {
      n.hp = 0;
      n.alive = false;
      n.target.alive = false;
      n.group.visible = false;
      this.kills++;
      this.game.fx.explosion(n.pos, 2.2);
      this.game.fx.flash(n.pos, 0xff9a38, 16, 0.42);
      this.game.hud.notice(`${n.name} destroyed!`, '#ffba64', 2.4);
    }
  }

  private damageTie(tie: ScarifTie, dmg: number): void {
    if (!tie.alive) return;
    tie.hp -= dmg;
    if (tie.hp <= 0) {
      tie.hp = 0;
      tie.alive = false;
      tie.target.alive = false;
      tie.group.visible = false;
      this.kills++;
      this.game.fx.explosion(tie.pos, 1.4);
      this.game.fx.flash(tie.pos, 0xffaa44, 10, 0.25);
    }
  }

  private setSub(speaker: string, line: string): void {
    const k = `${speaker}|${line}`;
    if (this.subtitleKey === k) return;
    this.subtitleKey = k;
    this.game.hud.setCinematicSub(speaker, line);
  }

  private transitionToAct(nextAct: ScarifAct): void {
    this.act = nextAct;
    this.actT = 0;
    const isMob = this.game.input.isMobile || this.game.isMobileGraphics;
    const ship = this.game.activeShip;

    if (nextAct === 2) {
      this.game.hud.setLetterbox(false);
      this.setSub('BLUE LEADER', 'Flak grid down! Focus fire on Star Destroyer Persecutor shield domes and reactor nodes!');
      this.spawnTieWave(2, isMob ? 6 : 11, PERSECUTOR_BASE, 290);
    } else if (nextAct === 3) {
      this.game.hud.setLetterbox(true);
      this.setSub('ADMIRAL RADDUS', 'Call up a Hammerhead corvette! I have an idea.');
    } else if (nextAct === 4) {
      this.game.hud.setLetterbox(false);
      this.groundGroup.visible = true;
      this.game.setSceneFog(0x7ac6d6, 0.00024);
      this.game.scene.background = new THREE.Color(0x4ca6c8);
      if (this.shieldDome) this.shieldDome.visible = false;
      if (this.shieldGate) this.shieldGate.visible = false;
      if (this.isdPersecutor) this.isdPersecutor.visible = false;
      if (this.isdIntimidator) this.isdIntimidator.visible = false;
      if (this.hammerheadShip) this.hammerheadShip.visible = false;
      if (ship) ship.placeFlying(0, 145, 340, Math.PI, 102);
      this.setSub('JYN ERSO', 'The shield is down! Clear the beachhead AT-ACTs and cover the Citadel transmission!');
      this.spawnTieWave(4, isMob ? 5 : 9, new THREE.Vector3(0, 130, -240), 260);
    } else if (nextAct === 5) {
      this.game.hud.setLetterbox(false);
      this.groundGroup.visible = false;
      this.game.setSceneFog(0x05101e, 0.00004);
      this.game.scene.background = new THREE.Color(0x030710);
      for (const f of this.freshIsds) f.visible = true;
      if (ship) ship.placeFlying(0, ORBIT_Y + 60, 740, Math.PI, 110);
      this.setSub('ADMIRAL RADDUS', 'The plans are away! Three fresh Star Destroyers incoming -- cover the fleet jump!');
      this.spawnTieWave(5, isMob ? 6 : 12, new THREE.Vector3(0, ORBIT_Y + 40, -180), 340);
    } else if (nextAct === 6) {
      this.game.hud.setLetterbox(true);
      this.groundGroup.visible = false;
      this.game.setSceneFog(0x05101e, 0.00004);
      this.game.scene.background = new THREE.Color(0x030710);
      if (this.deathStarMesh) this.deathStarMesh.visible = true;
      if (this.tantiveIv) this.tantiveIv.visible = true;
      this.setSub('DIRECTOR KRENNIC', 'All Imperial forces, brace for single-reactor ignition...');
    }
  }

  public update(dt: number): void {
    if (!this.active) return;
    this.elapsed += dt;
    this.actT += dt;

    // Unlimited respawns at the active Act rally point
    const ship = this.game.activeShip;
    const p = this.game.player;
    if ((p.dead || (ship && ship.hull <= 0)) && !this.isCutsceneActive() && !this.completed) {
      if (this.respawnTimer <= 0) {
        this.deaths++;
        this.respawnTimer = 2.0;
        this.game.hud.notice('Respawning at squadron rally point...', '#98e2ff', 2.0);
      }
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0 && ship) {
        p.dead = false;
        p.health = 100;
        ship.hull = ship.spec.maxHull;
        ship.shields = ship.spec.maxShields;
        if (this.act === 4) ship.placeFlying(0, 145, 340, Math.PI, 102);
        else ship.placeFlying(0, ORBIT_Y + 45, 760, Math.PI, 108);
      }
    }

    // Update active act combat & cinematic sequences
    if (this.act === 1) {
      const aliveNodes = this.nodes.filter((n) => n.act === 1 && n.alive).length;
      const aliveTies = this.ties.filter((t) => t.act === 1 && t.alive).length;
      if (aliveNodes === 0 && aliveTies === 0) {
        this.transitionToAct(2);
      }
    } else if (this.act === 2) {
      const aliveNodes = this.nodes.filter((n) => n.act === 2 && n.alive).length;
      if (aliveNodes === 0) {
        this.transitionToAct(3);
      }
    } else if (this.act === 3) {
      this.updateAct3HammerheadCutscene(dt);
    } else if (this.act === 4) {
      const aliveNodes = this.nodes.filter((n) => n.act === 4 && n.alive).length;
      if (aliveNodes === 0) {
        this.uploadProgress += dt;
        if (this.citadelDish) this.citadelDish.rotation.y += dt * 1.4;
        if (this.uploadProgress >= 12 && this.uploadProgress < 20) {
          this.setSub('BODHI ROOK', 'Transmission at 40% -- keep those TIEs off the Citadel dish!');
        } else if (this.uploadProgress >= 28) {
          this.setSub('JYN ERSO', 'Almost through! Hold the perimeter!');
        }
        if (this.uploadProgress >= UPLOAD_DURATION) {
          this.transitionToAct(5);
        }
      }
    } else if (this.act === 5) {
      let allEscaped = true;
      for (const ef of this.escapeFleet) {
        if (ef.escaped) continue;
        allEscaped = false;
        if (this.actT >= ef.jumpAt) {
          ef.escapeT += dt * 1.4;
          ef.group.position.z = ef.startPos.z + Math.pow(ef.escapeT, 2.2) * 520;
          if (ef.escapeT > 1.8) {
            ef.escaped = true;
            ef.group.visible = false;
            this.game.fx.flash(ef.group.position, 0x9ceaff, 24, 0.45);
          }
        }
      }
      if (allEscaped || this.actT >= 68) {
        this.transitionToAct(6);
      }
    } else if (this.act === 6) {
      this.updateAct6DeathStarFinale(dt);
    }

    // Orbit TIE AI & fire
    if (!this.isCutsceneActive() && ship) {
      for (const t of this.ties) {
        if (!t.alive || t.act !== this.act) continue;
        const orbitR = this.act === 4 ? 190 : 280;
        const center = this.act === 4 ? new THREE.Vector3(0, 120, -240) : this.act === 2 ? PERSECUTOR_BASE : SHIELD_GATE_POS;
        const a = this.elapsed * 0.62 + t.phase;
        _v1.set(center.x + Math.cos(a) * orbitR, center.y + Math.sin(a * 1.7) * 52, center.z + Math.sin(a) * orbitR);
        _v2.copy(_v1).sub(t.pos).normalize().multiplyScalar(86);
        t.vel.lerp(_v2, Math.min(1, dt * 2.5));
        t.pos.addScaledVector(t.vel, dt);
        t.target.vel.copy(t.vel);
        t.group.lookAt(_v3.copy(t.pos).add(t.vel));
        t.fireCD -= dt;
        if (t.fireCD <= 0 && t.pos.distanceTo(ship.pos) < 520) {
          t.fireCD = 1.65 + (t.phase % 1.0);
          _v3.copy(ship.pos).sub(t.pos).normalize().multiplyScalar(320);
          this.spawnBolt(t.pos, _v3, false, 6);
        }
      }
    }

    // Advance bolts
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);
      if (!b.fromAlly && ship && !this.isCutsceneActive() && b.pos.distanceTo(ship.pos) < 9.5) {
        ship.damage(b.dmg);
        b.life = 0;
      }
      if (b.life <= 0) {
        this.fxGroup.remove(b.mesh);
        this.bolts.splice(i, 1);
      }
    }
  }

  private spawnBolt(origin: THREE.Vector3, vel: THREE.Vector3, fromAlly: boolean, dmg: number): void {
    const m = new THREE.Mesh(fromAlly ? this.allyBoltGeo : this.empBoltGeo, fromAlly ? this.allyBoltMat : this.empBoltMat);
    m.position.copy(origin);
    m.lookAt(_v1.copy(origin).add(vel));
    this.fxGroup.add(m);
    this.bolts.push({ mesh: m, pos: m.position, vel: vel.clone(), life: 1.9, fromAlly, dmg });
  }

  private updateAct3HammerheadCutscene(dt: number): void {
    const t = this.actT;
    if (this.hammerheadShip && this.isdPersecutor && this.isdIntimidator && this.shieldGate) {
      if (t < 8) {
        const k = t / 8;
        this.hammerheadShip.position.set(lerp(-480, -320, k), 2320, lerp(-140, -455, k));
        this.hammerheadShip.lookAt(this.isdPersecutor.position);
        this.setSub('HAMMERHEAD CAPTAIN', 'Lightmaker moving into position -- all power to forward engines!');
      } else if (t < 18) {
        const k = (t - 8) / 10;
        this.hammerheadShip.position.set(lerp(-320, 120, k), 2320, lerp(-455, -490, k));
        this.isdPersecutor.position.set(lerp(PERSECUTOR_BASE.x, 195, k), 2320, lerp(PERSECUTOR_BASE.z, -505, k));
        this.isdPersecutor.rotation.z = k * 0.34;
        if (Math.random() < 0.25) {
          this.game.fx.explosion(_v1.copy(this.isdPersecutor.position).add(new THREE.Vector3(40, 20, 0)), 2.2);
        }
        this.setSub('ADMIRAL RADDUS', 'That Star Destroyer is disabled -- she is cutting straight into the Intimidator!');
      } else {
        const k = clamp((t - 18) / 14, 0, 1);
        this.isdPersecutor.position.set(lerp(195, 25, k), lerp(2320, 2040, k * k), lerp(-505, -260, k));
        this.isdIntimidator.position.set(lerp(INTIMIDATOR_BASE.x, -45, k), lerp(2340, 2030, k * k), lerp(-520, -250, k));
        this.isdPersecutor.rotation.x = -k * 0.6;
        this.isdIntimidator.rotation.x = -k * 0.55;
        if (k > 0.35 && this.shieldWave && this.shieldWaveMat) {
          this.shieldWave.visible = true;
          const wk = (k - 0.35) / 0.65;
          this.shieldWave.scale.setScalar(1 + wk * 28);
          this.shieldWaveMat.opacity = (1 - wk) * 0.92;
        }
        if (this.shieldDomeMat) {
          this.shieldDomeMat.opacity = Math.max(0, 0.24 * (1 - k * 1.4));
        }
        this.setSub('BLUE LEADER', 'Direct hit on the Shield Gate! Planetary shield collapsing!');
      }

      // Dynamic wide cutscene camera tracking the ramming sequence
      _camGoal.set(lerp(-60, 120, t / ACT3_DURATION), lerp(2460, 2380, t / ACT3_DURATION), lerp(140, 240, t / ACT3_DURATION));
      _camLook.copy(this.isdPersecutor.position).lerp(SHIELD_GATE_POS, clamp((t - 16) / 14, 0, 1));
      this.game.camera.position.lerp(_camGoal, Math.min(1, dt * 3.5));
      this.game.camera.lookAt(_camLook);
    }

    if (t >= ACT3_DURATION) {
      this.transitionToAct(4);
    }
  }

  private updateAct6DeathStarFinale(dt: number): void {
    const t = this.actT;
    if (this.deathStarMesh) {
      const rise = clamp(t / 14, 0, 1);
      this.deathStarMesh.position.set(-1600, lerp(2900, 3250, rise), -4800);
      this.deathStarMesh.rotation.y += dt * 0.015;
    }

    if (t < 11) {
      this.superlaserGroup.visible = false;
      this.setSub('DIRECTOR KRENNIC', 'There is a problem on the horizon... there is no horizon.');
    } else if (t < 16) {
      this.superlaserGroup.visible = true;
      if (this.superlaserCore) this.superlaserCore.visible = false;
      for (const tr of this.superlaserTributaries) tr.visible = true;
      this.setSub('IMPERIAL GUNNER', 'Commence primary ignition.');
    } else {
      this.superlaserGroup.visible = true;
      if (this.superlaserCore) this.superlaserCore.visible = true;
      const blastK = clamp((t - 16) / 14, 0, 1);
      if (this.plasmaDome && this.plasmaDomeMat) {
        this.plasmaDome.visible = true;
        this.plasmaDome.scale.setScalar(40 + Math.pow(blastK, 1.35) * 2800);
        this.plasmaDomeMat.opacity = Math.sin(blastK * Math.PI) * 0.85 + 0.15;
      }
      if (this.tantiveIv) {
        this.tantiveIv.visible = true;
        const escK = clamp((t - 22) / 12, 0, 1);
        this.tantiveIv.position.set(80, 2380 + escK * 40, 480 + Math.pow(escK, 2.2) * 1850);
      }
      this.setSub('PRINCESS LEIA', 'Hope.');
    }

    _camGoal.set(lerp(420, 620, t / ACT6_DURATION), lerp(2450, 2600, t / ACT6_DURATION), lerp(950, 1180, t / ACT6_DURATION));
    _camLook.set(-180, lerp(2100, 900, clamp((t - 14) / 12, 0, 1)), -1200);
    this.game.camera.position.lerp(_camGoal, Math.min(1, dt * 2.5));
    this.game.camera.lookAt(_camLook);

    if (t >= ACT6_DURATION && !this.completed) {
      this.completed = true;
      this.game.hud.setLetterbox(false);
      this.setSub('', '');
      this.game.hud.notice('BATTLE OF SCARIF COMPLETE -- Plans transmitted!', '#78f4ff', 5.0);
      this.onComplete?.();
    }
  }
}
