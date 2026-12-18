import * as THREE from 'three';
import type { Game } from '../game';
import type { Bolt } from '../fx/bolts';
import { clamp, damp, distPointSeg3, mulberry32 } from '../core/math';
import { PAD } from '../core/input';
import { buildRogueLiteFighterMesh } from '../entities/shipMeshes';
import { buildFotgFighterMesh, preloadFotgForMap } from '../entities/fotgModels';
import {
  buildOgFighterMesh,
  cloneOgModel,
  isOgShipVariant,
  loadOgModel,
  OG_VARIANT_TO_KEY,
  type OgModelKey,
  preloadOgModels,
} from '../entities/openGalaxyModels';
import {
  createLowOrbitBackdrop,
  createTexturedPlanet,
  type TexturedPlanetHandle,
} from '../fx/celestialBodies';
import {
  getRogueMissionSpec,
  type RogueMedal,
  type RogueMissionId,
  type RogueMissionSpec,
  saveRogueMedal,
} from '../data/rogueMissions';
import type { Ship, ShipVariant } from '../vehicles/ship';
import type { SpaceRadarContact, SpaceTarget } from '../world/space';

export interface RogueObjective {
  stage: number;
  totalStages: number;
  title: string;
  detail: string;
  waypoint: THREE.Vector3 | null;
  completed: boolean;
  failed: boolean;
  medal: RogueMedal | null;
  extractionActive: boolean;
  objectivesDestroyed: number;
  kills: number;
  deaths: number;
  elapsed: number;
  missionTitle: string;
  planetName: string;
}

interface RogueTargetEntity {
  id: string;
  name: string;
  kind: OgModelKey;
  group: THREE.Group;
  pos: THREE.Vector3;
  spawnPos: THREE.Vector3;
  vel: THREE.Vector3;
  hp: number;
  maxHp: number;
  scale: number;
  radius: number;
  alive: boolean;
  requiresIon: boolean;
  ionProgress: number;
  armedTurrets: number;
  fireCD: number;
  moveSpeed: number;
  patrolRadius: number;
  phase: number;
  target: SpaceTarget;
}

interface RogueFighter {
  name: string;
  variant: ShipVariant;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  hp: number;
  maxHp: number;
  radius: number;
  alive: boolean;
  fireCD: number;
  phase: number;
  ionDisabledT: number;
  ionFxAcc: number;
  target: SpaceTarget;
}

interface RogueWingman {
  name: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  offset: THREE.Vector3;
  fireCD: number;
}

interface RogueGate {
  index: number;
  pos: THREE.Vector3;
  mesh: THREE.Mesh;
  cleared: boolean;
}

interface RogueBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  fromAlly: boolean;
}

const START_Z = 920;
const EXTRACT_POS = new THREE.Vector3(0, 260, -1920);
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

export class RogueCampaignMode {
  active = false;
  completed = false;
  failed = false;
  awaitingShipSelect = false;
  missionId: RogueMissionId = 'rs_mos_eisley';
  playerVariant: ShipVariant = 'starfighter';
  group = new THREE.Group();
  medal: RogueMedal | null = null;
  kills = 0;
  deaths = 0;
  elapsed = 0;
  objectivesDestroyed = 0;

  private spec: RogueMissionSpec = getRogueMissionSpec('rs_mos_eisley');
  private targets: RogueTargetEntity[] = [];
  private fighters: RogueFighter[] = [];
  private wingmen: RogueWingman[] = [];
  private gates: RogueGate[] = [];
  private bolts: RogueBolt[] = [];
  private planetHandle: TexturedPlanetHandle | null = null;
  private skyDome: THREE.Mesh | null = null;
  private starPoints: THREE.Points | null = null;
  private repairBayPos = new THREE.Vector3(280, 50, 760);
  private repairRingMesh: THREE.Mesh | null = null;
  private repairHudCD = 0;
  private repairFxCD = 0;
  private ionHintCD = 0;
  private stage = 0;
  private wave2Spawned = false;
  private phase: 'intro' | 'combat' | 'extract' = 'intro';
  private introT = 0;
  private extractT = 0;
  private respawnTimer = 0;
  private aliveBuildToken = 0;
  private ownedFallbackShips: Partial<Record<ShipVariant, Ship>> = {};

  private readonly enemyBoltGeo = new THREE.BoxGeometry(0.32, 0.32, 3.8);
  private readonly allyBoltGeo = new THREE.BoxGeometry(0.28, 0.28, 3.4);
  private readonly enemyBoltMat = new THREE.MeshBasicMaterial({ color: 0x4dff6e });
  private readonly allyBoltMat = new THREE.MeshBasicMaterial({ color: 0xff463a });

  constructor(private game: Game) {
    this.group.name = 'rogue-campaign-mode';
    this.group.visible = false;
    this.game.scene.add(this.group);
  }

  async ensureAssetsReady(missionId?: RogueMissionId): Promise<void> {
    const id = missionId ?? this.missionId;
    const spec = getRogueMissionSpec(id);
    const keys = new Set<OgModelKey>([spec.repairShipKind, 'spacebeacon', 'pelta_phoenix']);
    for (const t of spec.targets) keys.add(t.kind);
    for (const s of spec.scenery) keys.add(s.kind);
    for (const w of spec.waves) {
      if (isOgShipVariant(w.variant)) keys.add(OG_VARIANT_TO_KEY[w.variant]);
    }
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    await Promise.all([
      preloadOgModels([...keys], mob),
      preloadFotgForMap('coruscant', mob),
    ]);
  }

  isCutsceneActive(): boolean {
    return this.active && (this.phase === 'intro' || this.extractT > 0);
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

  enter(missionId: RogueMissionId, shipVariant?: ShipVariant): void {
    if (this.game.order66?.active) this.game.order66.exit();
    if (this.game.campaign?.active) this.game.campaign.exit();
    if (this.game.assault?.active) this.game.exitStarshipAssault(false);
    if (this.game.nonnah?.active) this.game.nonnah.exit();
    if (this.game.sullust?.active) this.game.sullust.exit();
    if (this.game.corellia?.active) this.game.corellia.exit();
    if (this.game.kile2?.active) this.game.kile2.exit();
    if (this.game.jediStarfighter?.active) this.game.jediStarfighter.exit();
    if (this.game.republicCommando?.active) this.game.republicCommando.exit();
    if (this.game.podrace?.active) this.game.podrace.exit();
    if (this.game.coruscantCity?.active) this.game.coruscantCity.exit();

    this.missionId = missionId;
    this.spec = getRogueMissionSpec(missionId);
    this.playerVariant = shipVariant ?? this.spec.defaultShip;
    this.aliveBuildToken++;

    void this.ensureAssetsReady(missionId);

    this.clearWorld();
    this.active = true;
    this.completed = false;
    this.failed = false;
    this.awaitingShipSelect = false;
    this.medal = null;
    this.kills = 0;
    this.deaths = 0;
    this.elapsed = 0;
    this.objectivesDestroyed = 0;
    this.stage = 0;
    this.wave2Spawned = false;
    this.phase = 'intro';
    this.introT = 0;
    this.extractT = 0;
    this.respawnTimer = 0;
    this.ionHintCD = 0;
    this.repairHudCD = 0;
    this.group.visible = true;

    this.buildWorld();

    this.game.setIslandVisible(false);
    this.game.phys.suppressIsland = true;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    const floorY = this.spec.groundFloorY;
    this.game.phys.floorOverride = floorY > -800 ? () => floorY : null;
    if (this.game.space) this.game.space.group.visible = false;
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = false;
    }
    for (const c of this.game.cars) c.group.visible = false;
    for (const hv of this.game.hovers) hv.group.visible = false;

    const playerShip = this.getShipForVariant(this.playerVariant);
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === playerShip;
    }
    this.game.activeShip = playerShip;
    playerShip.occupied = true;
    playerShip.placeFlying(0, 62, START_Z, Math.PI, 98);
    playerShip.sfoilTarget = 1;
    playerShip.sfoilOpen = 1;
    playerShip.applyFoils();

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(playerShip.pos);

    this.game.cam.resetUp();
    this.game.camera.position.set(-18, 68, START_Z - 26);
    this.game.camera.lookAt(0, 62, START_Z);

    this.game.hud.toast(`${this.spec.planetName}: ${this.spec.title}`, this.spec.accent);
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    this.awaitingShipSelect = false;
    this.aliveBuildToken++;
    this.clearWorld();
    this.group.visible = false;
    this.game.phys.suppressIsland = false;
    this.game.phys.floorOverride = null;
    for (const s of this.game.ships) {
      s.occupied = false;
    }
    this.game.activeShip = null;
    this.game.player.mode = 'foot';
  }

  requestPlayerShipSwitch(): boolean {
    if (!this.active || this.completed || this.failed || this.awaitingShipSelect) return false;
    if (this.game.activeShip) {
      this.game.activeShip.occupied = false;
      this.game.activeShip.group.visible = false;
    }
    this.respawnTimer = 0;
    this.awaitingShipSelect = true;
    if (this.game.onRogueRespawnReady) {
      this.game.onRogueRespawnReady();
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

    this.game.activeShip = ship;
    ship.occupied = true;
    ship.placeFlying(this.repairBayPos.x, this.repairBayPos.y + 18, this.repairBayPos.z - 40, Math.PI, 100);
    ship.sfoilTarget = 1;
    ship.sfoilOpen = 1;
    ship.applyFoils();

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(ship.pos);

    this.game.cam.resetUp();
    this.game.hyperspace?.trigger(0.9, 0.65);
  }

  private clearWorld(): void {
    this.targets = [];
    this.fighters = [];
    this.wingmen = [];
    this.gates = [];
    this.bolts = [];
    this.planetHandle = null;
    this.skyDome = null;
    this.starPoints = null;
    this.repairRingMesh = null;
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
  }

  private mountNormalizedOgModel(holder: THREE.Group, key: OgModelKey, scaleDim: number, fallbackColor: number): void {
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    const tok = this.aliveBuildToken;
    const existing = cloneOgModel(key, scaleDim);
    if (existing) {
      holder.add(existing);
      return;
    }
    const fallback = new THREE.Mesh(
      new THREE.BoxGeometry(scaleDim * 0.42, scaleDim * 0.24, scaleDim * 0.52),
      new THREE.MeshStandardMaterial({
        color: fallbackColor,
        roughness: 0.55,
        metalness: 0.38,
      }),
    );
    holder.add(fallback);
    void loadOgModel(key, mob).then((loaded) => {
      if (!loaded || !this.active || tok !== this.aliveBuildToken || !holder.parent) return;
      const cloned = cloneOgModel(key, scaleDim);
      if (!cloned) return;
      holder.remove(fallback);
      holder.add(cloned);
    });
  }

  private buildWorld(): void {
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    const ultraLow = this.game.isUltraLowGraphics;
    const sunDir = new THREE.Vector3(-0.48, 0.42, -0.76).normalize();

    this.skyDome = createLowOrbitBackdrop(this.spec.skyboxId, 13000);
    this.group.add(this.skyDome);

    this.planetHandle = createTexturedPlanet({
      id: this.spec.planetId,
      radius: 2600,
      lightDir: sunDir,
      clouds: this.spec.planetId === 'oceanic01' || this.spec.planetId === 'terran01' ? 2 : 1,
      rings: this.spec.planetId === 'gaseous01' || this.spec.planetId === 'mandalore',
      isMobile: mob,
    });
    this.planetHandle.group.position.set(1600, -1950, -3400);
    this.group.add(this.planetHandle.group);

    // Subtle crisp starfield points
    const starCount = ultraLow ? 220 : mob ? 380 : 620;
    const rnd = mulberry32(4200 + this.spec.chapterNumber * 97);
    const posArr = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const th = rnd() * Math.PI * 2;
      const ph = Math.acos(rnd() * 1.4 - 0.4);
      const r = 6400 + rnd() * 2400;
      posArr[i * 3] = r * Math.sin(ph) * Math.cos(th);
      posArr[i * 3 + 1] = r * Math.cos(ph);
      posArr[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    this.starPoints = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0xe6f2ff, size: 18, sizeAttenuation: true, depthWrite: false }),
    );
    this.starPoints.frustumCulled = false;
    this.group.add(this.starPoints);

    // Planetary terrain disc when groundFloorY > -800
    if (this.spec.groundFloorY > -800) {
      const groundColor =
        this.spec.planetId === 'desert01'
          ? 0xc49558
          : this.spec.planetId === 'snow01'
            ? 0xdcebf7
            : this.spec.planetId === 'oceanic01'
              ? 0x164a6c
              : this.spec.planetId === 'gaseous01'
                ? 0xb87c3a
                : 0x3b593c;
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(7200, 48).rotateX(-Math.PI * 0.5),
        new THREE.MeshStandardMaterial({
          color: groundColor,
          roughness: this.spec.planetId === 'oceanic01' ? 0.25 : 0.88,
          metalness: this.spec.planetId === 'oceanic01' ? 0.22 : 0.04,
        }),
      );
      disc.position.set(0, this.spec.groundFloorY, -400);
      this.group.add(disc);
    }

    // Scenery props
    for (const sc of this.spec.scenery) {
      const holder = new THREE.Group();
      holder.position.set(sc.pos[0], sc.pos[1], sc.pos[2]);
      holder.rotation.y = sc.rotY ?? 0;
      this.mountNormalizedOgModel(holder, sc.kind, sc.scale, 0x5c6472);
      this.group.add(holder);
    }

    // H7 Allied Repair Bay (Pelta Phoenix / Beacon + holographic ring)
    this.repairBayPos.set(this.spec.repairBayPos[0], this.spec.repairBayPos[1], this.spec.repairBayPos[2]);
    const repairShip = new THREE.Group();
    repairShip.position.copy(this.repairBayPos);
    repairShip.rotation.y = Math.PI;
    this.mountNormalizedOgModel(repairShip, this.spec.repairShipKind, 180, 0x6c88a8);
    this.group.add(repairShip);

    this.repairRingMesh = new THREE.Mesh(
      new THREE.TorusGeometry(62, 1.5, 10, 40).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0x4effc8, transparent: true, opacity: 0.42 }),
    );
    this.repairRingMesh.position.copy(this.repairBayPos);
    this.group.add(this.repairRingMesh);

    // Primary mission targets
    for (let i = 0; i < this.spec.targets.length; i++) {
      const ts = this.spec.targets[i];
      const grp = new THREE.Group();
      grp.position.set(ts.pos[0], ts.pos[1], ts.pos[2]);
      this.mountNormalizedOgModel(grp, ts.kind, ts.scale, ts.requiresIon ? 0x86a2c4 : 0x5a6270);
      this.group.add(grp);

      if (ts.requiresIon) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(ts.radius * 0.95, ts.radius * 1.1, 28),
          new THREE.MeshBasicMaterial({ color: 0x64d8ff, side: THREE.DoubleSide, transparent: true, opacity: 0.5 }),
        );
        ring.rotation.x = Math.PI * 0.5;
        grp.add(ring);
      }

      const spawnPos = new THREE.Vector3(ts.pos[0], ts.pos[1], ts.pos[2]);
      const vel = new THREE.Vector3();
      const target: SpaceTarget = {
        pos: grp.position,
        vel,
        alive: true,
        radius: ts.radius,
        name: ts.name,
        isCapitalPart: ts.scale >= 180,
        damage: (n: number) => {
          const item = this.targets.find((x) => x.id === ts.id);
          if (item) this.damageTarget(item, n, item.pos, true, false);
        },
      };
      this.targets.push({
        id: ts.id,
        name: ts.name,
        kind: ts.kind,
        group: grp,
        pos: grp.position,
        spawnPos,
        vel,
        hp: ts.hp,
        maxHp: ts.hp,
        scale: ts.scale,
        radius: ts.radius,
        alive: true,
        requiresIon: !!ts.requiresIon,
        ionProgress: 0,
        armedTurrets: ts.armedTurrets ?? 0,
        fireCD: 0.8 + i * 0.35,
        moveSpeed: ts.moveSpeed ?? 0,
        patrolRadius: ts.patrolRadius ?? 0,
        phase: i * 1.4,
        target,
      });
    }

    // Canyon Run Checkpoint Rings (Beggar Canyon Trial)
    if (this.spec.gatePositions) {
      for (let i = 0; i < this.spec.gatePositions.length; i++) {
        const gp = this.spec.gatePositions[i];
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(32, 1.8, 12, 36),
          new THREE.MeshBasicMaterial({ color: i === 0 ? 0xffda66 : 0x5ce0ff, transparent: true, opacity: i === 0 ? 0.88 : 0.45 }),
        );
        ring.position.set(gp[0], gp[1], gp[2]);
        this.group.add(ring);
        this.gates.push({ index: i, pos: ring.position, mesh: ring, cleared: false });
      }
    }

    // 3 Rogue Squadron Wingmen
    const wmNames = ['Wedge Antilles', 'Wes Janson', 'Hobbie Klivian'];
    const wmOffsets = [
      new THREE.Vector3(-28, 6, 22),
      new THREE.Vector3(28, 6, 22),
      new THREE.Vector3(0, 14, 38),
    ];
    for (let i = 0; i < 3; i++) {
      const built = buildFotgFighterMesh('starfighter', mob) ?? buildRogueLiteFighterMesh('starfighter');
      for (const f of built.muzzleFlashes) f.visible = false;
      built.model.position.set(wmOffsets[i].x, 62 + wmOffsets[i].y, START_Z + wmOffsets[i].z);
      this.group.add(built.model);
      this.wingmen.push({
        name: wmNames[i],
        group: built.model,
        pos: built.model.position,
        vel: new THREE.Vector3(0, 0, -96),
        offset: wmOffsets[i],
        fireCD: 0.4 + i * 0.25,
      });
    }

    // Stage 0 Fighter Wave
    this.spawnWave(0);
  }

  private buildEnemyShipMesh(variant: ShipVariant): THREE.Group {
    const mob = this.game.input.isMobile || this.game.isMobileGraphics;
    if (isOgShipVariant(variant)) {
      const built = buildOgFighterMesh(variant, mob) ?? buildRogueLiteFighterMesh('tie_fighter');
      for (const f of built.muzzleFlashes) f.visible = false;
      if (mob) return built.model;
      const key = OG_VARIANT_TO_KEY[variant];
      if (!cloneOgModel(key)) {
        const tok = this.aliveBuildToken;
        void loadOgModel(key, mob).then((loaded) => {
          if (!loaded || !this.active || tok !== this.aliveBuildToken || !built.model.parent) return;
          const up = buildOgFighterMesh(variant, mob);
          if (!up) return;
          while (built.model.children.length > 0) built.model.remove(built.model.children[0]);
          for (const ch of [...up.model.children]) built.model.add(ch);
        });
      }
      return built.model;
    }
    const built = buildFotgFighterMesh(variant, mob) ?? buildRogueLiteFighterMesh(variant);
    for (const f of built.muzzleFlashes) f.visible = false;
    return built.model;
  }

  private spawnWave(stageTrigger: number): void {
    const rnd = mulberry32(811 + this.spec.chapterNumber * 31 + stageTrigger * 17);
    for (const w of this.spec.waves) {
      if (w.stageTrigger !== stageTrigger) continue;
      for (let i = 0; i < w.count; i++) {
        const model = this.buildEnemyShipMesh(w.variant);
        const px = (rnd() - 0.5) * 860;
        const py = 55 + rnd() * 140;
        const pz = -360 - rnd() * 980;
        model.position.set(px, py, pz);
        this.group.add(model);

        const maxHp = w.variant === 'assault_gunboat' ? 115 : w.variant === 'tie_bomber' ? 95 : 68;
        const f: RogueFighter = {
          name: `${w.variant.replace(/_/g, ' ').toUpperCase()}`,
          variant: w.variant,
          group: model,
          pos: model.position,
          vel: new THREE.Vector3(0, 0, 74),
          hp: maxHp,
          maxHp,
          radius: 7.5,
          alive: true,
          fireCD: 0.9 + rnd() * 1.4,
          phase: rnd() * Math.PI * 2,
          ionDisabledT: 0,
          ionFxAcc: 0,
          target: {
            pos: model.position,
            vel: new THREE.Vector3(),
            alive: true,
            radius: 7.5,
            name: `${w.variant.replace(/_/g, ' ').toUpperCase()}`,
            damage: (n: number) => {
              this.damageFighter(f, n, f.pos, true, false);
            },
          },
        };
        f.target.vel = f.vel;
        this.fighters.push(f);
      }
    }
  }

  private spawnBolt(origin: THREE.Vector3, vel: THREE.Vector3, damage: number, fromAlly: boolean): void {
    if (this.bolts.length > 96) return;
    const mesh = new THREE.Mesh(
      fromAlly ? this.allyBoltGeo : this.enemyBoltGeo,
      fromAlly ? this.allyBoltMat : this.enemyBoltMat,
    );
    mesh.position.copy(origin);
    _v1.copy(vel).normalize();
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _v1);
    this.group.add(mesh);
    this.bolts.push({
      mesh,
      pos: mesh.position,
      vel: vel.clone(),
      life: 2.3,
      damage,
      fromAlly,
    });
  }

  update(dt: number): void {
    if (!this.active) return;
    const clampedDt = Math.min(0.05, dt);
    if (!this.completed && !this.failed) {
      this.elapsed += clampedDt;
    }
    if (this.ionHintCD > 0) this.ionHintCD = Math.max(0, this.ionHintCD - clampedDt);
    if (this.repairHudCD > 0) this.repairHudCD = Math.max(0, this.repairHudCD - clampedDt);
    if (this.repairFxCD > 0) this.repairFxCD = Math.max(0, this.repairFxCD - clampedDt);

    if (this.planetHandle) this.planetHandle.update(this.elapsed);
    if (this.skyDome) this.skyDome.position.copy(this.game.camera.position);
    if (this.starPoints) this.starPoints.position.copy(this.game.camera.position);

    if (this.repairRingMesh) {
      this.repairRingMesh.rotation.z = this.elapsed * 0.65;
      const pulse = 0.34 + 0.16 * Math.sin(this.elapsed * 3.8);
      (this.repairRingMesh.material as THREE.MeshBasicMaterial).opacity = pulse;
    }

    const ship = this.game.activeShip;
    if (!ship) return;

    if (this.phase === 'intro') {
      this.introT += clampedDt;
      ship.placeFlying(0, 62, START_Z - this.introT * 92, Math.PI, 98);
      this.game.player.pos.copy(ship.pos);
      const tNorm = clamp(this.introT / 2.2, 0, 1);
      _v1.set(-14 + tNorm * 14, 66 + (1 - tNorm) * 4, ship.pos.z + 24);
      this.game.camera.position.lerp(_v1, 1 - Math.exp(-6 * clampedDt));
      this.game.camera.lookAt(ship.pos);
      if (this.introT >= 2.2 || this.game.input.pressed('Space') || this.game.input.padPressed(PAD.A)) {
        this.phase = 'combat';
      }
      this.updateWingmen(clampedDt, ship);
      return;
    }

    if (this.awaitingShipSelect) {
      if (this.game.input.pressed('Enter')) this.deployRespawnShip(this.playerVariant);
      return;
    }

    if (this.respawnTimer > 0) {
      this.respawnTimer -= clampedDt;
      if (this.respawnTimer <= 0) {
        this.awaitingShipSelect = true;
        if (this.game.onRogueRespawnReady) {
          this.game.onRogueRespawnReady();
        } else {
          this.deployRespawnShip(this.playerVariant);
        }
      }
      return;
    }

    // Ground & ceiling safety
    if (ship.pos.y > 950) ship.pos.y = 950;
    if (this.spec.groundFloorY > -800 && ship.state === 'flying' && ship.pos.y < this.spec.groundFloorY + 6) {
      ship.pos.y = this.spec.groundFloorY + 6;
    }

    if (ship.state === 'destroyed' && !this.completed && !this.failed) {
      this.deaths++;
      this.respawnTimer = 1.25;
      return;
    }

    // H7 Repair Bay docking
    if (ship.state === 'flying' && ship.pos.distanceToSquared(this.repairBayPos) <= 68 * 68) {
      ship.repairAndResupply(ship.spec.maxHull * 0.30, ship.spec.maxShields * 0.45, 5.5, clampedDt);
      if (this.repairFxCD <= 0) {
        this.repairFxCD = 0.24;
        this.game.fx.burst(ship.pos, 0x4effc8, 10, 12, { life: 0.35, gravity: 0 });
      }
      if (this.repairHudCD <= 0) {
        this.repairHudCD = 2.6;
        this.game.audio.repairDockChirp();
        this.game.hud.toast('REPAIR BAY: Hull, Shields & Ordnance Recharging', '#4effc8');
      }
    }

    // Update targets (patrol & defensive turrets)
    let liveObjectives = 0;
    for (const tgt of this.targets) {
      if (!tgt.alive) continue;
      liveObjectives++;
      if (tgt.moveSpeed > 0 && tgt.patrolRadius > 0) {
        tgt.phase += (tgt.moveSpeed / Math.max(40, tgt.patrolRadius)) * clampedDt;
        const nx = tgt.spawnPos.x + Math.cos(tgt.phase) * tgt.patrolRadius;
        const nz = tgt.spawnPos.z + Math.sin(tgt.phase) * tgt.patrolRadius * 0.65;
        tgt.vel.set((nx - tgt.pos.x) / Math.max(0.01, clampedDt), 0, (nz - tgt.pos.z) / Math.max(0.01, clampedDt));
        tgt.pos.set(nx, tgt.spawnPos.y, nz);
        if (tgt.vel.lengthSq() > 1) {
          tgt.group.rotation.y = Math.atan2(tgt.vel.x, tgt.vel.z);
        }
      }
      if (tgt.armedTurrets > 0 && ship.state === 'flying') {
        tgt.fireCD -= clampedDt;
        const distSq = tgt.pos.distanceToSquared(ship.pos);
        if (tgt.fireCD <= 0 && distSq < 1150 * 1150) {
          tgt.fireCD = Math.max(0.55, 2.2 - tgt.armedTurrets * 0.32);
          _v1.copy(ship.pos).sub(tgt.pos).normalize();
          _v2.copy(tgt.pos).addScaledVector(_up, 14);
          this.spawnBolt(_v2, _v1.multiplyScalar(320), 8, false);
        }
      }
    }

    // Update Beggar Canyon Gates
    let gatesRemaining = 0;
    for (let i = 0; i < this.gates.length; i++) {
      const g = this.gates[i];
      if (g.cleared) continue;
      gatesRemaining++;
      const isNext = i === 0 || this.gates[i - 1].cleared;
      (g.mesh.material as THREE.MeshBasicMaterial).color.setHex(isNext ? 0xffda66 : 0x5ce0ff);
      (g.mesh.material as THREE.MeshBasicMaterial).opacity = isNext ? 0.92 : 0.38;
      g.mesh.rotation.z = this.elapsed * (isNext ? 1.5 : 0.4);
      if (isNext && ship.pos.distanceTo(g.pos) <= 44) {
        g.cleared = true;
        g.mesh.visible = false;
        this.kills++;
        this.objectivesDestroyed++;
        this.game.audio.playUiSound('select');
        this.game.hud.toast(`Arch Gate ${g.index + 1}/${this.gates.length} Cleared!`, '#ffda66');
      }
    }

    // Update enemy fighters (with H4 Ion Disable state!)
    let liveFighters = 0;
    for (const f of this.fighters) {
      if (!f.alive) continue;
      liveFighters++;
      if (f.ionDisabledT > 0) {
        f.ionDisabledT = Math.max(0, f.ionDisabledT - clampedDt);
        f.ionFxAcc += clampedDt;
        f.pos.addScaledVector(f.vel, clampedDt);
        f.vel.y -= 12 * clampedDt;
        f.group.rotation.z += 3.8 * clampedDt;
        f.group.rotation.x += 1.9 * clampedDt;
        if (f.ionFxAcc >= 0.16) {
          f.ionFxAcc = 0;
          this.game.fx.burst(f.pos, 0x64dcff, 5, 8, { life: 0.25, gravity: 0 });
        }
        continue;
      }

      f.phase += clampedDt * 0.72;
      _v1.set(
        ship.pos.x + Math.cos(f.phase * 1.3) * 190,
        clamp(ship.pos.y + Math.sin(f.phase * 1.7) * 75, this.spec.groundFloorY + 45, 580),
        ship.pos.z + Math.sin(f.phase) * 210,
      );
      _v2.copy(_v1).sub(f.pos);
      if (_v2.lengthSq() > 4) _v2.normalize().multiplyScalar(82);
      f.vel.lerp(_v2, 1 - Math.exp(-2.2 * clampedDt));
      f.pos.addScaledVector(f.vel, clampedDt);
      if (f.vel.lengthSq() > 2) {
        _v3.copy(f.vel).normalize();
        _q1.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _v3);
        f.group.quaternion.slerp(_q1, 1 - Math.exp(-6 * clampedDt));
      }

      f.fireCD -= clampedDt;
      if (f.fireCD <= 0 && ship.state === 'flying' && f.pos.distanceToSquared(ship.pos) < 880 * 880) {
        f.fireCD = 1.35;
        _v1.copy(ship.pos).sub(f.pos).normalize();
        if (_v1.dot(_v3.copy(f.vel).normalize()) > 0.4) {
          this.spawnBolt(f.pos, _v1.multiplyScalar(360), 6, false);
        }
      }
    }

    this.updateWingmen(clampedDt, ship);
    this.updateBolts(clampedDt, ship);

    // Stage progression
    if (!this.wave2Spawned && liveObjectives <= Math.ceil(this.spec.targets.length * 0.5)) {
      this.wave2Spawned = true;
      this.spawnWave(1);
      this.stage = 1;
      this.game.hud.toast('Imperial Reinforcements Inbound!', '#ff8c64');
    }

    if (this.stage < 2 && liveObjectives === 0 && gatesRemaining === 0) {
      if (liveFighters === 0 || this.spec.modeKind === 'canyon_run') {
        this.stage = 2;
        this.phase = 'extract';
        this.game.hud.toast('All Objectives Complete! Reach Hyperspace Extraction!', '#68f4a6');
      } else {
        this.stage = 1;
      }
    }

    if (this.stage === 2 && !this.completed) {
      if (ship.pos.distanceTo(EXTRACT_POS) < 220 || (liveFighters === 0 && this.extractT >= 0 && ship.pos.z < -1200)) {
        this.extractT += clampedDt;
        if (this.extractT >= 0.8) {
          this.completeMission();
        }
      }
    }
  }

  private updateWingmen(dt: number, playerShip: Ship): void {
    const liveEnemy = this.fighters.find((f) => f.alive) ?? this.targets.find((t) => t.alive) ?? null;
    for (const wm of this.wingmen) {
      _v1.set(
        playerShip.pos.x + wm.offset.x,
        playerShip.pos.y + wm.offset.y,
        playerShip.pos.z + wm.offset.z,
      );
      wm.pos.x = damp(wm.pos.x, _v1.x, 3.2, dt);
      wm.pos.y = damp(wm.pos.y, _v1.y, 3.2, dt);
      wm.pos.z = damp(wm.pos.z, _v1.z, 3.2, dt);
      wm.group.rotation.y = Math.PI;
      wm.fireCD -= dt;
      if (liveEnemy && wm.fireCD <= 0 && wm.pos.distanceToSquared(liveEnemy.pos) < 1100 * 1100) {
        wm.fireCD = 1.45;
        _v2.copy(liveEnemy.pos).sub(wm.pos).normalize().multiplyScalar(420);
        this.spawnBolt(wm.pos, _v2, 16, true);
      }
    }
  }

  private updateBolts(dt: number, ship: Ship): void {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      _v1.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      let hit = b.life <= 0;

      if (!hit && b.fromAlly) {
        for (const f of this.fighters) {
          if (!f.alive) continue;
          if (distPointSeg3(f.pos, _v1, b.pos).d < f.radius + 2.5) {
            this.damageFighter(f, b.damage, b.pos, false, false);
            hit = true;
            break;
          }
        }
        if (!hit) {
          for (const t of this.targets) {
            if (!t.alive || t.requiresIon) continue;
            if (distPointSeg3(t.pos, _v1, b.pos).d < t.radius + 2.5) {
              this.damageTarget(t, b.damage * 0.65, b.pos, false, false);
              hit = true;
              break;
            }
          }
        }
      } else if (!hit && !b.fromAlly && ship.state === 'flying') {
        if (distPointSeg3(ship.pos, _v1, b.pos).d < 5.5) {
          ship.damage(b.damage * 0.72);
          this.game.fx.burst(b.pos, 0x80d8ff, 8, 6, { life: 0.25, gravity: 0 });
          hit = true;
        }
      }

      if (hit) {
        this.group.remove(b.mesh);
        this.bolts.splice(i, 1);
      }
    }
  }

  private completeMission(): void {
    if (this.completed) return;
    this.completed = true;
    const th = this.spec.medalThresholds;
    const medal: RogueMedal =
      this.deaths === 0 && this.elapsed <= th.goldSec && this.kills >= th.goldKills
        ? 'GOLD'
        : this.deaths <= 1 && this.elapsed <= th.silverSec && this.kills >= th.silverKills
          ? 'SILVER'
          : 'BRONZE';
    this.medal = medal;
    saveRogueMedal(this.missionId, medal);
    this.game.hyperspace?.trigger(1.2, 0.85);
    this.game.hud.flare('#b8f4ff', 0.85, 0.5, 0.5, 0.45);
    this.game.hud.toast(`${this.spec.shortTitle} Complete - ${medal} MEDAL!`, '#ffda66');
    this.game.onMissionComplete?.();
  }

  private damageTarget(
    t: RogueTargetEntity,
    dmg: number,
    hitPos: THREE.Vector3,
    byPlayer: boolean,
    isIon: boolean,
    ionSec = 4.5,
  ): void {
    if (!t.alive) return;
    if (t.requiresIon) {
      if (isIon) {
        t.ionProgress += dmg * 1.45 + 24;
        this.game.fx.burst(hitPos, 0x64dcff, 14, 12, { life: 0.35, gravity: 0 });
        if (byPlayer) this.game.hud.notifyHitConfirm(t.ionProgress >= t.hp, '#64dcff');
        if (t.ionProgress >= t.hp) {
          t.alive = false;
          t.target.alive = false;
          t.moveSpeed = 0;
          if (byPlayer) this.kills++;
          this.objectivesDestroyed++;
          this.game.fx.burst(t.pos, 0x70e8ff, 34, 18, { life: 0.65, gravity: 0 });
          this.game.hud.toast(`${t.name} Disabled with Ion Cannon!`, '#64dcff');
        }
      } else {
        if (byPlayer) {
          this.game.hud.notifyHitConfirm(false, '#ffaa44');
          if (this.ionHintCD <= 0) {
            this.ionHintCD = 3.2;
            this.game.hud.toast('ION REQUIRED: Fire Ion Cannon (R / L1+R1) to disable Shuttle!', '#64dcff');
          }
        }
        t.hp = Math.max(25, t.hp - dmg * 0.15);
        this.game.fx.burst(hitPos, 0xffaa44, 6, 8, { life: 0.24, gravity: 0 });
      }
      return;
    }

    const mult = isIon ? Math.max(1.2, ionSec * 0.35) : 1.0;
    t.hp -= dmg * mult;
    this.game.fx.burst(hitPos, isIon ? 0x64dcff : 0xffaa44, 9, 10, { life: 0.3, gravity: 0 });
    const killed = t.hp <= 0;
    if (byPlayer) this.game.hud.notifyHitConfirm(killed, isIon ? '#64dcff' : undefined);
    if (killed) {
      t.alive = false;
      t.target.alive = false;
      t.group.visible = false;
      if (byPlayer) this.kills++;
      this.objectivesDestroyed++;
      const sc = t.scale >= 250 ? 4.2 : t.scale >= 120 ? 2.8 : 1.8;
      this.game.fx.explosion(t.pos, sc);
      this.game.audio.spaceExplosion(sc, t.pos);
    }
  }

  private damageFighter(
    f: RogueFighter,
    dmg: number,
    hitPos: THREE.Vector3,
    byPlayer: boolean,
    isIon: boolean,
    ionSec = 4.5,
  ): void {
    if (!f.alive) return;
    if (isIon) {
      f.ionDisabledT = Math.max(f.ionDisabledT, ionSec);
    }
    const mult = f.ionDisabledT > 0 ? 1.8 : 1.0;
    f.hp -= dmg * mult;
    this.game.fx.burst(hitPos, isIon ? 0x64dcff : 0xff9a44, 7, 8, { life: 0.26, gravity: 0 });
    const killed = f.hp <= 0;
    if (byPlayer) this.game.hud.notifyHitConfirm(killed, isIon ? '#64dcff' : undefined);
    if (killed) {
      f.alive = false;
      f.target.alive = false;
      f.group.visible = false;
      if (byPlayer) this.kills++;
      this.game.fx.spawnFlipbook(f.pos, 16, 'tie', 0.56);
      this.game.fx.explosion(f.pos, 1.35);
      this.game.audio.spaceExplosion(1.35, f.pos);
    }
  }

  checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (!this.active || b.team !== 'player') return false;
    const extra = b.kind === 'missile' ? 11.5 : 3.8;
    for (const f of this.fighters) {
      if (!f.alive) continue;
      if (distPointSeg3(f.pos, from, to).d <= f.radius + extra) {
        if (b.kind === 'missile') this.game.fx.explosion(f.pos, 1.5);
        this.damageFighter(f, b.damage, to, true, !!b.isIon, b.ionDisableSec ?? 4.5);
        return true;
      }
    }
    for (const t of this.targets) {
      if (!t.alive) continue;
      if (distPointSeg3(t.pos, from, to).d <= t.radius + extra) {
        if (b.kind === 'missile') this.game.fx.explosion(to, 1.7);
        this.damageTarget(t, b.damage, to, true, !!b.isIon, b.ionDisableSec ?? 4.5);
        return true;
      }
    }
    return false;
  }

  bestTarget(origin: THREE.Vector3, fwd: THREE.Vector3, maxRange = 1950, minDot = 0.22): SpaceTarget | null {
    let best: SpaceTarget | null = null;
    let bestScore = -1e9;
    const maxSq = maxRange * maxRange;
    const check = (t: SpaceTarget, prio: number) => {
      if (!t.alive) return;
      const dSq = t.pos.distanceToSquared(origin);
      if (dSq > maxSq || dSq < 4) return;
      const d = Math.sqrt(dSq);
      _v1.copy(t.pos).sub(origin).divideScalar(d);
      const dot = _v1.dot(fwd);
      if (dot < minDot) return;
      const score = dot * 2 + prio - d / maxRange;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    };
    for (const t of this.targets) check(t.target, 0.28);
    for (const f of this.fighters) check(f.target, 0.14);
    return best;
  }

  leadPoint(
    origin: THREE.Vector3,
    fwd: THREE.Vector3,
    boltSpeed: number,
  ): { target: SpaceTarget; point: THREE.Vector3; angle: number } | null {
    const t = this.bestTarget(origin, fwd, 1800, 0.48);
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
    for (const t of this.targets) if (t.alive) out.push(t.target);
    for (const f of this.fighters) if (f.alive) out.push(f.target);
    return out;
  }

  visitEnemyShips(cb: (pos: THREE.Vector3, vel: THREE.Vector3, hitRadius: number, chasingPlayer: boolean) => void): void {
    if (!this.active) return;
    for (const f of this.fighters) {
      if (f.alive) cb(f.pos, f.vel, f.radius, true);
    }
    for (const t of this.targets) {
      if (t.alive) cb(t.pos, t.vel, t.radius, false);
    }
  }

  getRadarContacts(): SpaceRadarContact[] {
    const out: SpaceRadarContact[] = [];
    out.push({ pos: this.repairBayPos, team: 'ally', name: 'REPAIR BAY' });
    for (const wm of this.wingmen) out.push({ pos: wm.pos, team: 'ally', name: wm.name });
    for (const t of this.targets) {
      if (t.alive) out.push({ pos: t.pos, team: 'capital', name: t.name });
    }
    for (const f of this.fighters) {
      if (f.alive) out.push({ pos: f.pos, team: 'enemy', name: f.name });
    }
    return out;
  }

  getObjective(): RogueObjective {
    const liveTargets = this.targets.filter((t) => t.alive);
    const liveFighters = this.fighters.filter((f) => f.alive);
    const nextGate = this.gates.find((g) => !g.cleared) ?? null;

    if (this.completed) {
      return {
        stage: 2,
        totalStages: 3,
        title: `${this.spec.shortTitle} Victory (${this.medal ?? 'BRONZE'} Medal)`,
        detail: `Mission Complete in ${Math.round(this.elapsed)}s | Kills: ${this.kills}`,
        waypoint: null,
        completed: true,
        failed: false,
        medal: this.medal,
        extractionActive: false,
        objectivesDestroyed: this.objectivesDestroyed,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
        missionTitle: this.spec.title,
        planetName: this.spec.planetName,
      };
    }

    if (this.stage === 2) {
      return {
        stage: 2,
        totalStages: 3,
        title: 'Fly to Hyperspace Extraction',
        detail: `${this.spec.planetName} clear! Jump out | Kills: ${this.kills}`,
        waypoint: EXTRACT_POS,
        completed: false,
        failed: false,
        medal: null,
        extractionActive: true,
        objectivesDestroyed: this.objectivesDestroyed,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
        missionTitle: this.spec.title,
        planetName: this.spec.planetName,
      };
    }

    if (this.spec.modeKind === 'canyon_run' && nextGate) {
      const doneGates = this.gates.filter((g) => g.cleared).length;
      return {
        stage: 0,
        totalStages: 3,
        title: `Beggar Canyon Gates (${doneGates}/${this.gates.length}) + ${liveTargets.length} Turrets`,
        detail: `Gold Target: < ${this.spec.medalThresholds.goldSec}s | Elapsed: ${Math.round(this.elapsed)}s`,
        waypoint: nextGate.pos,
        completed: false,
        failed: false,
        medal: null,
        extractionActive: false,
        objectivesDestroyed: this.objectivesDestroyed,
        kills: this.kills,
        deaths: this.deaths,
        elapsed: this.elapsed,
        missionTitle: this.spec.title,
        planetName: this.spec.planetName,
      };
    }

    const doneCount = this.spec.targets.length - liveTargets.length;
    const primaryTip =
      this.spec.modeKind === 'ion_capture' && liveTargets.some((t) => t.requiresIon)
        ? 'Use Ion Cannon (R / L1+R1) on fleeing Shuttles!'
        : `Enemies Left: ${liveFighters.length} | Fly near Green Ring to Repair`;

    return {
      stage: this.stage,
      totalStages: 3,
      title: `${liveTargets.length > 0 ? liveTargets[0].name : 'Clear Imperial Squadron'} (${doneCount}/${this.spec.targets.length})`,
      detail: `${primaryTip} | Kills: ${this.kills}`,
      waypoint: liveTargets[0]?.pos ?? liveFighters[0]?.pos ?? null,
      completed: false,
      failed: false,
      medal: null,
      extractionActive: false,
      objectivesDestroyed: this.objectivesDestroyed,
      kills: this.kills,
      deaths: this.deaths,
      elapsed: this.elapsed,
      missionTitle: this.spec.title,
      planetName: this.spec.planetName,
    };
  }
}
