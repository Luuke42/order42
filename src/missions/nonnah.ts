import * as THREE from 'three';
import type { Game } from '../game';
import type { Bolt } from '../fx/bolts';
import type { SpaceRadarContact, SpaceTarget } from '../world/space';
import { clamp, distPointSeg3, fbm, lerp, mulberry32, smoothstep } from '../core/math';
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
  convoyAlive: number;
  convoyTotal: number;
  convoyPct: number;
  kills: number;
  elapsed: number;
}

interface CanyonEnemy {
  id: string;
  kind: 'probe' | 'turret' | 'missile_turret' | 'radar' | 'atst' | 'tie_fighter' | 'tie_interceptor' | 'tie_bomber';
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
  target: SpaceTarget;
}

interface ConvoyTruck {
  group: THREE.Group;
  pos: THREE.Vector3;
  hp: number;
  maxHp: number;
  alive: boolean;
  zOffset: number;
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

const START_Z = 1720;
const NONNAH_Z = 120;
const EXTRACT_Z = -1720;

/** Sweeping 4.4 km golden-ochre Barkhesh canyon centerline X(z). */
export function barkheshCenterX(z: number): number {
  return Math.sin(z * 0.0022) * 240 + Math.cos(z * 0.00115 + 0.5) * 110;
}

/** Full-scale Rogue Squadron Barkhesh canyon, mesas, crash basin & extraction valley heightfield. */
export function barkheshHeightAt(x: number, z: number): number {
  const cx = barkheshCenterX(z);
  const dx = Math.abs(x - cx);

  // Broad natural valley basins around Start Pass, Nonnah Crash Basin, Mid Garrison & Extraction Base
  const startBowl = Math.exp(-Math.pow((z - START_Z) / 260, 2));
  const crashBowl = Math.exp(-Math.pow((z - NONNAH_Z) / 270, 2));
  const midBowl = Math.exp(-Math.pow((z + 820) / 220, 2));
  const baseBowl = Math.exp(-Math.pow((z - EXTRACT_Z) / 310, 2));
  const halfFloor = 92 + startBowl * 95 + crashBowl * 155 + midBowl * 85 + baseBowl * 165;

  // Branching side canyon cut near z = +920 and z = -420 for classic Rogue Squadron flanking routes
  const sideCut1 = Math.exp(-Math.pow((z - 920) / 110, 2)) * smoothstep(90, 480, x - cx);
  const sideCut2 = Math.exp(-Math.pow((z + 420) / 115, 2)) * smoothstep(90, 520, cx - x);
  const effectiveDx = Math.max(0, dx - (sideCut1 + sideCut2) * 160);

  const wallT = smoothstep(halfFloor, halfFloor + 165, effectiveDx);
  const mesaNoise = fbm(x * 0.0024 + 5.2, z * 0.0024 - 2.8, 4);
  const ridgeDetail = fbm(x * 0.011, z * 0.011, 2) * 9.5;

  // Dramatic 145..235 m terraced sandstone mesas rising on both sides of the canyon
  const rawMesa = 148 + mesaNoise * 92;
  const terrace = Math.round(rawMesa / 34) * 34 * 0.38 + rawMesa * 0.62;
  const floorH = 10.0 + Math.sin(z * 0.0048) * 2.2 + ridgeDetail * 0.28;
  return lerp(floorH, terrace + ridgeDetail, wallT);
}

/**
 * Full-scale replication of Mission 2 from Star Wars: Rogue Squadron 3D (1998):
 * "The Search for the Nonnah" - Chorax System, Planet Barkhesh
 *
 *  4.4 km x 4.2 km terraced canyon network with natural sandstone arches, river gorge,
 *  Imperial radar outposts, crashed CR90 Corvette Nonnah, 4-vehicle Rebel hover-convoy,
 *  3 active Rogue Squadron X-Wing wingmen, 52 Imperial enemies across 4 escalating stages,
 *  and classic Rogue Squadron Gold / Silver / Bronze medal scoring.
 */
export class NonnahMission {
  readonly group = new THREE.Group();
  active = false;
  stage = 0; // 0: Canyon Approach, 1: Reach & Defend Nonnah, 2: Escort Convoy, 3: Final Blockade, 4: Complete
  completed = false;
  failed = false;
  medal: 'GOLD' | 'SILVER' | 'BRONZE' | null = null;
  elapsed = 0;
  kills = 0;

  private built = false;
  private enemies: CanyonEnemy[] = [];
  private convoy: ConvoyTruck[] = [];
  private wingmen: Wingman[] = [];
  private bolts: MissionBolt[] = [];
  private convoyZ = NONNAH_Z;
  private convoyMoving = false;
  private radioFlags = new Set<string>();
  private wavesTriggered = new Set<number>();
  private smokeAcc = 0;
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;
  private nonnahPos = new THREE.Vector3(barkheshCenterX(NONNAH_Z) - 42, 16, NONNAH_Z);
  private extractPos = new THREE.Vector3(barkheshCenterX(EXTRACT_Z), 14, EXTRACT_Z);
  private beaconRing: THREE.Mesh | null = null;
  private radarDishes: THREE.Object3D[] = [];
  private rnd = mulberry32(19981207);

  constructor(private game: Game) {
    this.group.name = 'mission-nonnah-barkhesh';
    this.group.visible = false;
    this.game.scene.add(this.group);
  }

  enter(): void {
    if (this.game.order66?.active) this.game.order66.exit();
    if (this.game.assault?.active) this.game.assault.exit();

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

    this.active = true;
    this.group.visible = true;
    this.stage = 0;
    this.completed = false;
    this.failed = false;
    this.medal = null;
    this.elapsed = 0;
    this.kills = 0;
    this.convoyZ = NONNAH_Z - 18;
    this.convoyMoving = false;
    this.radioFlags.clear();
    this.wavesTriggered.clear();
    this.clearBolts();
    this.resetEntities();

    this.game.setIslandVisible(false);
    this.game.phys.suppressIsland = true;
    this.game.phys.extraObbs = [];
    this.game.phys.extraWalkables = [];
    this.game.phys.floorOverride = (x, z) => barkheshHeightAt(x, z);
    if (this.game.space) this.game.space.group.visible = false;
    if (this.game.enemies) {
      for (const f of this.game.enemies.fighters) f.group.visible = false;
    }
    for (const c of this.game.cars) c.group.visible = false;
    for (const hv of this.game.hovers) hv.group.visible = false;

    const xwing = this.game.ships.find((s) => s.variant === 'starfighter') ?? this.game.ships[0];
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === xwing;
    }
    const startX = barkheshCenterX(START_Z);
    const startY = barkheshHeightAt(startX, START_Z) + 86;
    this.game.activeShip = xwing;
    xwing.occupied = true;
    xwing.placeFlying(startX, startY, START_Z, Math.PI, 118);

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(xwing.pos);

    this.game.cam.resetUp();
    this.game.camera.position.set(startX, startY + 5, START_Z + 18);
    this.game.camera.lookAt(startX, startY - 4, START_Z - 80);

    for (const wm of this.wingmen) {
      wm.pos.set(startX + wm.offset.x, startY + wm.offset.y, START_Z + wm.offset.z);
      wm.vel.set(0, 0, -118);
      wm.group.position.copy(wm.pos);
      wm.group.visible = true;
    }

    this.applyAtmosphere();
    this.game.hyperspace?.trigger(1.35);
    this.radio('intro', 'RIEEKAN: Follow the Nonnah homing beacon through Barkhesh Canyon, Luke.', '#ffd84f');
    this.game.audio.setMusic('assault');
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    this.group.visible = false;
    this.clearBolts();
    this.game.phys.suppressIsland = false;
    this.game.phys.floorOverride = null;
    this.game.setIslandVisible(true);
    for (const c of this.game.cars) c.group.visible = true;
    for (const hv of this.game.hovers) hv.group.visible = true;
    for (const s of this.game.ships) s.group.visible = true;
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

    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0xc89f72);
    else scene.background.setHex(0xc89f72);
    if (!(scene.fog instanceof THREE.Fog)) scene.fog = new THREE.Fog(0xbc9368, 280, 2150);
    else {
      scene.fog.color.setHex(0xbc9368);
      scene.fog.near = 280;
      scene.fog.far = 2150;
    }
    if (world?.sun) {
      world.sun.color.setHex(0xffe2b2);
      world.sun.intensity = 2.35;
    }
    if (world?.hemi) {
      world.hemi.color.setHex(0xf0d2a8);
      world.hemi.groundColor.setHex(0x5b3d24);
      world.hemi.intensity = 1.2;
    }
  }

  private buildWorld(): void {
    const rnd = mulberry32(19980202);
    const mob = this.game.input.isMobile;

    // 1. Vast Golden-Amber Barkhesh Sky Dome
    const c = document.createElement('canvas');
    c.width = 4; c.height = 256;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#445872');
    grad.addColorStop(0.32, '#8d8475');
    grad.addColorStop(0.54, '#d9b07d');
    grad.addColorStop(0.74, '#b88554');
    grad.addColorStop(1.0, '#6c492e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 4, 256);
    const skyTex = new THREE.CanvasTexture(c);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(4800, 24, 14),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false, fog: false }),
    );
    this.group.add(skyDome);

    // 2. Massive 4.2 km x 4.6 km Barkhesh Canyon & Terraced Mesa Terrain
    const segX = mob ? 108 : 148;
    const segZ = mob ? 140 : 196;
    const terrainGeo = new THREE.PlaneGeometry(4200, 4600, segX, segZ);
    terrainGeo.rotateX(-Math.PI / 2);
    const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const colRiver = new THREE.Color(0x3a6470);
    const colRoad = new THREE.Color(0x8c7758);
    const colFloor = new THREE.Color(0x696745);
    const colCliff = new THREE.Color(0x9b5f38);
    const colStrata = new THREE.Color(0xb87648);
    const colMesa = new THREE.Color(0xc5925d);
    const colTmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const h = barkheshHeightAt(vx, vz);
      pos.setY(i, h);

      const cx = barkheshCenterX(vz);
      const dx = vx - cx;
      const adx = Math.abs(dx);
      const riverX = cx - 44 + Math.sin(vz * 0.008) * 14;
      if (Math.abs(vx - riverX) < 11 && h < 18) {
        colTmp.copy(colRiver);
      } else if (adx < 18 && h < 18) {
        colTmp.copy(colRoad);
      } else if (h < 28) {
        colTmp.copy(colFloor).lerp(colCliff, smoothstep(13, 28, h));
      } else if (h < 135) {
        const band = Math.sin(h * 0.22) * 0.5 + 0.5;
        colTmp.copy(colCliff).lerp(colStrata, band * 0.65);
      } else {
        colTmp.copy(colMesa);
      }
      const n = (fbm(vx * 0.015, vz * 0.015, 2) - 0.5) * 0.14;
      colors[i * 3] = clamp(colTmp.r + n, 0, 1);
      colors[i * 3 + 1] = clamp(colTmp.g + n, 0, 1);
      colors[i * 3 + 2] = clamp(colTmp.b + n * 0.8, 0, 1);
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.computeVertexNormals();
    const terrainMesh = new THREE.Mesh(
      terrainGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.04 }),
    );
    terrainMesh.receiveShadow = true;
    this.group.add(terrainMesh);

    // 3. Natural Sandstone Rock Arches spanning high over Barkhesh Canyon (classic Rogue Squadron fly-through landmarks!)
    const archMat = new THREE.MeshStandardMaterial({ color: 0xa4683f, roughness: 0.9, metalness: 0.04 });
    for (const az of [1220, 560, -490, -1160]) {
      const ax = barkheshCenterX(az);
      const ay = barkheshHeightAt(ax, az);
      const arch = new THREE.Mesh(new THREE.TorusGeometry(118, 16, 8, 20, Math.PI), archMat);
      arch.position.set(ax, ay + 14, az);
      arch.scale.set(1.08, 0.88, 1.35);
      this.group.add(arch);
    }

    // 4. Instanced Barkhesh Pine & Cypress Groves across valley banks & canyon terraces
    const treeCount = mob ? 220 : 420;
    const trunkInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.5, 0.85, 6.2, 5),
      new THREE.MeshStandardMaterial({ color: 0x4b3522, roughness: 0.95 }),
      treeCount,
    );
    const crownInst = new THREE.InstancedMesh(
      new THREE.ConeGeometry(4.2, 13.5, 6),
      new THREE.MeshStandardMaterial({ color: 0x385530, roughness: 0.88 }),
      treeCount,
    );
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    let ti = 0;
    for (let tries = 0; tries < 2200 && ti < treeCount; tries++) {
      const tz = EXTRACT_Z - 140 + rnd() * (START_Z - EXTRACT_Z + 280);
      const cx = barkheshCenterX(tz);
      const side = rnd() < 0.5 ? -1 : 1;
      const tx = cx + side * (24 + rnd() * 145);
      const ty = barkheshHeightAt(tx, tz);
      if (ty > 62) continue;
      const s = 0.8 + rnd() * 1.1;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
      sc.set(s, s, s);
      m4.compose(new THREE.Vector3(tx, ty + 2.8 * s, tz), q, sc);
      trunkInst.setMatrixAt(ti, m4);
      m4.compose(new THREE.Vector3(tx, ty + 9.4 * s, tz), q, sc);
      crownInst.setMatrixAt(ti, m4);
      ti++;
    }
    trunkInst.count = ti;
    crownInst.count = ti;
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    this.group.add(trunkInst, crownInst);

    // 5. Imperial Canyon Bunkers & Radar Outpost Compounds (visual setpieces along canyon rims!)
    const bunkerMat = new THREE.MeshStandardMaterial({ color: 0x5c646e, roughness: 0.58, metalness: 0.42 });
    const bunkerDark = new THREE.MeshStandardMaterial({ color: 0x2a313a, roughness: 0.52, metalness: 0.62 });
    const beaconRed = new THREE.MeshBasicMaterial({ color: 0xff3b2c });
    for (const [bz, side] of [[1040, -1], [460, 1], [-380, -1], [-840, 1], [-1320, -1]] as const) {
      const bx = barkheshCenterX(bz) + side * 78;
      const by = barkheshHeightAt(bx, bz);
      const bg = new THREE.Group();
      bg.position.set(bx, by, bz);
      const hull = new THREE.Mesh(new THREE.BoxGeometry(34, 16, 26), bunkerMat);
      hull.position.y = 8;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(24, 6, 18), bunkerDark);
      roof.position.y = 19;
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 1.5, 4.5, 10, 1, true), bunkerMat);
      dish.position.set(0, 26, 0);
      dish.rotation.x = 0.65;
      const light = new THREE.Mesh(new THREE.SphereGeometry(1.4, 6, 6), beaconRed);
      light.position.set(0, 29, 0);
      bg.add(hull, roof, dish, light);
      this.radarDishes.push(dish);
      this.group.add(bg);
    }

    // 6. Crashed Corellian CR90 Corvette "Nonnah" (Authentic FotG cr90.glb, 1.65x scale!) + Skid Wreckage
    const nonnahY = barkheshHeightAt(this.nonnahPos.x, this.nonnahPos.z);
    this.nonnahPos.y = nonnahY + 7;
    const nonnahGrp = new THREE.Group();
    nonnahGrp.position.copy(this.nonnahPos);
    nonnahGrp.rotation.set(0.12, 0.36, -0.22);
    const cr90 = cloneFotgModel('cr90');
    if (cr90) {
      cr90.scale.setScalar(1.65);
      nonnahGrp.add(cr90);
    }
    const bRing = new THREE.Mesh(
      new THREE.TorusGeometry(34, 1.4, 8, 36).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.82, depthWrite: false }),
    );
    bRing.position.set(0, 38, 0);
    this.beaconRing = bRing;
    nonnahGrp.add(bRing);
    this.group.add(nonnahGrp);

    // Authentic FotG Hull Debris chunks strewn along the Nonnah's crash trench
    HullDebrisField.buildAmbientWreckage(
      this.group,
      new THREE.Vector3(this.nonnahPos.x + 18, nonnahY + 2.6, this.nonnahPos.z + 65),
      56,
      2.2,
      95,
      14,
      1.1,
      2.8,
      rnd,
    );

    // 7. Rebel Extraction Base & Twin GR-75 Evacuation Transports (Authentic FotG gr75.glb!) at z = -1720
    const exY = barkheshHeightAt(this.extractPos.x, this.extractPos.z);
    this.extractPos.y = exY + 2;
    const baseGrp = new THREE.Group();
    baseGrp.position.set(this.extractPos.x, exY, this.extractPos.z);
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(86, 94, 3.0, 28),
      new THREE.MeshStandardMaterial({ color: 0x4c545e, roughness: 0.72, metalness: 0.38 }),
    );
    pad.position.y = 1.5;
    const padRing = new THREE.Mesh(
      new THREE.TorusGeometry(76, 1.4, 6, 40).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x52eeff }),
    );
    padRing.position.y = 3.4;
    baseGrp.add(pad, padRing);
    for (const [gx, gz, gyaw] of [[-26, -18, Math.PI + 0.14], [32, -24, Math.PI - 0.18]] as const) {
      const gr75 = cloneFotgModel('gr75');
      if (gr75) {
        gr75.position.set(gx, 22, gz);
        gr75.rotation.y = gyaw;
        gr75.scale.setScalar(1.15);
        baseGrp.add(gr75);
      }
    }
    this.group.add(baseGrp);

    // 8. 4-Vehicle Armored Rebel Supply Convoy (Hover-Trucks escorting Nonnah crew & cargo)
    const truckHullMat = new THREE.MeshStandardMaterial({ color: 0xc6bba0, roughness: 0.54, metalness: 0.34 });
    const truckTrimMat = new THREE.MeshStandardMaterial({ color: 0x8d3a2c, roughness: 0.5, metalness: 0.3 });
    const truckGlowMat = new THREE.MeshBasicMaterial({ color: 0x5ae8ff });
    for (let i = 0; i < 4; i++) {
      const tg = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(8.5, 4.8, 19.5), truckHullMat);
      body.position.y = 3.8;
      const cab = new THREE.Mesh(new THREE.BoxGeometry(7.2, 3.6, 6.0), truckTrimMat);
      cab.position.set(0, 6.2, -5.2);
      const repulsor = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.8, 17.0), truckGlowMat);
      repulsor.position.y = 1.2;
      tg.add(body, cab, repulsor);
      this.group.add(tg);
      this.convoy.push({
        group: tg,
        pos: new THREE.Vector3(),
        hp: 145,
        maxHp: 145,
        alive: true,
        zOffset: -i * 34,
      });
    }

    // 9. 3 Active Combat AI Rogue Squadron X-Wing Wingmen (Wedge, Zev, Hobbie)
    const wmSpecs: [string, THREE.Vector3][] = [
      ['Rogue Two (Wedge)', new THREE.Vector3(-28, -4, 22)],
      ['Rogue Three (Zev)', new THREE.Vector3(28, -4, 22)],
      ['Rogue Four (Hobbie)', new THREE.Vector3(0, 14, 42)],
    ];
    for (const [nm, off] of wmSpecs) {
      const wg = new THREE.Group();
      const built = buildFotgFighterMesh('starfighter');
      if (built) {
        built.model.scale.setScalar(0.84);
        wg.add(built.model);
      }
      this.group.add(wg);
      this.wingmen.push({
        name: nm,
        group: wg,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        offset: off,
        fireCD: 0.6 + rnd() * 0.8,
      });
    }

    // 10. Full Rogue Squadron Mission 2 Imperial Order of Battle (52 Enemies across 5 Waves!)
    // Wave 0 (Southern Canyon Recon, z = +1450 -> +260): 12 Viper Probe Droids + 4 Turrets + 3 Patrol TIEs
    const probeZs = [1480, 1340, 1210, 1080, 950, 820, 690, 560, 440, 320, 220, -240];
    for (let i = 0; i < probeZs.length; i++) {
      const pz = probeZs[i];
      const px = barkheshCenterX(pz) + (i % 2 === 0 ? -36 : 36);
      const py = barkheshHeightAt(px, pz) + 22 + (i % 3) * 8;
      this.spawnEnemy('probe', `Imperial Probe Droid ${i + 1}`, px, py, pz, i < 10 ? 0 : 1, 24, 8.0);
    }
    for (let i = 0; i < 3; i++) {
      this.spawnEnemy('tie_fighter', `Barkhesh Patrol TIE ${i + 1}`, barkheshCenterX(780) + (i - 1) * 95, 165 + i * 18, 720 - i * 80, 0, 32, 9.5);
    }

    // Canyon Ridge Laser & Homing Missile Turrets across the full 3.4 km gorge
    const turretSpecs: [number, number, 'turret' | 'missile_turret', number][] = [
      [1040, -1, 'turret', 0],
      [920, 1, 'turret', 0],
      [460, 1, 'missile_turret', 0],
      [260, -1, 'turret', 0],
      [60, 1, 'turret', 1],
      [-140, -1, 'turret', 1],
      [-360, -1, 'missile_turret', 2],
      [-410, 1, 'turret', 2],
      [-640, -1, 'turret', 2],
      [-820, 1, 'missile_turret', 3],
      [-1040, -1, 'turret', 3],
      [-1290, -1, 'missile_turret', 4],
      [-1340, 1, 'missile_turret', 4],
      [-1520, 1, 'turret', 4],
    ];
    for (let i = 0; i < turretSpecs.length; i++) {
      const [tz, side, kind, wave] = turretSpecs[i];
      const tx = barkheshCenterX(tz) + side * 58;
      const ty = barkheshHeightAt(tx, tz);
      this.spawnEnemy(
        kind,
        kind === 'missile_turret' ? `Imperial Missile Turret ${i + 1}` : `Imperial Laser Turret ${i + 1}`,
        tx,
        ty + 4,
        tz,
        wave,
        kind === 'missile_turret' ? 50 : 36,
        9.0,
      );
    }

    // 7 Imperial AT-ST Scout Walkers (2 besieging Nonnah, 2 at mid garrison, 3 at northern blockade!)
    const atstSpecs: [number, number, number][] = [
      [40, 52, 1],
      [-60, -48, 1],
      [-520, 44, 2],
      [-840, -46, 3],
      [-920, 48, 3],
      [-1310, -44, 4],
      [-1420, 42, 4],
    ];
    for (let i = 0; i < atstSpecs.length; i++) {
      const [az, dx, wave] = atstSpecs[i];
      const ax = barkheshCenterX(az) + dx;
      const ay = barkheshHeightAt(ax, az);
      this.spawnEnemy('atst', `Imperial AT-ST Walker ${i + 1}`, ax, ay + 7, az, wave, 64, 9.5);
    }

    // Wave 1 (Nonnah Crash Site Siege): 4 TIE Bombers
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy('tie_bomber', `Scimitar TIE Bomber ${i + 1}`, barkheshCenterX(-80) + (i - 1.5) * 85, 165 + i * 16, -120 - i * 65, 1, 54, 10.5);
    }
    // Wave 2 (Convoy Ambush 1 - Bridge & Canyon Chokepoint): 4 TIE Bombers + 3 TIE Fighters
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy('tie_bomber', `Gamma TIE Bomber ${i + 1}`, barkheshCenterX(-520) + (i - 1.5) * 85, 170 + i * 16, -580 - i * 55, 2, 56, 10.5);
    }
    for (let i = 0; i < (mob ? 2 : 3); i++) {
      this.spawnEnemy('tie_fighter', `Obsidian TIE Fighter ${i + 1}`, barkheshCenterX(-480) + (i - 1) * 90, 195, -640 - i * 45, 2, 32, 9.5);
    }
    // Wave 3 (Convoy Ambush 2 - Canyon Garrison): 4 TIE Fighters + 2 Elite TIE Interceptors
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy('tie_fighter', `Black Squadron TIE ${i + 1}`, barkheshCenterX(-960) + (i - 1.5) * 90, 185 + i * 14, -1020 - i * 50, 3, 34, 9.5);
    }
    for (let i = 0; i < 2; i++) {
      this.spawnEnemy('tie_interceptor', `Imperial TIE Interceptor ${i + 1}`, barkheshCenterX(-1020) + (i === 0 ? -110 : 110), 215, -1120, 3, 40, 9.5);
    }
    // Wave 4 (Final Extraction Ridge Strike): 4 TIE Bombers + 3 TIE Fighters
    for (let i = 0; i < (mob ? 3 : 4); i++) {
      this.spawnEnemy('tie_bomber', `Death Squadron Bomber ${i + 1}`, barkheshCenterX(-1520) + (i - 1.5) * 95, 175 + i * 16, -1620 - i * 50, 4, 58, 10.5);
    }
    for (let i = 0; i < (mob ? 2 : 3); i++) {
      this.spawnEnemy('tie_fighter', `Vengeance TIE Fighter ${i + 1}`, barkheshCenterX(-1580) + (i - 1) * 105, 205, -1720, 4, 36, 9.5);
    }
  }

  private spawnEnemy(
    kind: CanyonEnemy['kind'],
    name: string,
    x: number,
    y: number,
    z: number,
    wave: number,
    hp: number,
    radius: number,
  ): void {
    const g = new THREE.Group();
    g.position.set(x, y, z);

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
      const built = buildFotgFighterMesh(kind);
      if (built) {
        built.model.scale.setScalar(0.88);
        g.add(built.model);
      }
    } else if (kind === 'atst') {
      const armor = new THREE.MeshStandardMaterial({ color: 0xa4adb8, roughness: 0.48, metalness: 0.42 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x2b323b, roughness: 0.45, metalness: 0.65 });
      const head = new THREE.Mesh(new THREE.BoxGeometry(5.8, 5.2, 7.2), armor);
      head.position.set(0, 7.0, 0.9);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.0, 0.5), new THREE.MeshBasicMaterial({ color: 0xff3828 }));
      visor.position.set(0, 7.4, 4.6);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(1.2, 13.0, 1.6), dark);
      legL.position.set(-2.5, 0.2, 0);
      const legR = legL.clone();
      legR.position.x = 2.5;
      g.add(head, visor, legL, legR);
    } else {
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(4.2, 5.6, 5.2, 8),
        new THREE.MeshStandardMaterial({ color: 0x525a64, roughness: 0.6, metalness: 0.5 }),
      );
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(3.4, 10, 8),
        new THREE.MeshStandardMaterial({ color: kind === 'missile_turret' ? 0x723830 : 0x7a8694, roughness: 0.45, metalness: 0.55 }),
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
    const pos = new THREE.Vector3(x, y, z);
    const vel = new THREE.Vector3();
    const enemyRef: CanyonEnemy = {
      id: `${kind}-${this.enemies.length}`,
      kind,
      name,
      group: g,
      pos,
      spawnPos: pos.clone(),
      vel,
      hp,
      maxHp: hp,
      radius,
      alive: true,
      active: wave === 0,
      fireCD: 1.0 + this.rnd() * 1.5,
      phase: this.rnd() * 6.28,
      wave,
      target: null as unknown as SpaceTarget,
    };
    enemyRef.target = {
      pos,
      vel,
      radius,
      alive: wave === 0,
      name,
      damage: (amt: number) => this.damageEnemy(enemyRef, amt),
    };
    this.enemies.push(enemyRef);
  }

  private resetEntities(): void {
    for (let i = 0; i < this.convoy.length; i++) {
      const t = this.convoy[i];
      t.hp = t.maxHp;
      t.alive = true;
      const tz = this.convoyZ + t.zOffset;
      const tx = barkheshCenterX(tz) + 14;
      t.pos.set(tx, barkheshHeightAt(tx, tz), tz);
      t.group.position.copy(t.pos);
      t.group.visible = false;
    }
    for (const e of this.enemies) {
      e.hp = e.maxHp;
      e.alive = true;
      e.pos.copy(e.spawnPos);
      e.vel.set(0, 0, 0);
      e.group.position.copy(e.pos);
      e.active = e.wave === 0;
      e.target.alive = e.active;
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

    const ship = this.game.activeShip;
    if (!ship) return;

    // Gentle Barkhesh canyon envelope & floor safety
    if (ship.pos.y > 580) ship.pos.y = 580;
    const minGround = barkheshHeightAt(ship.pos.x, ship.pos.z) + 5.0;
    if (ship.pos.y < minGround && ship.state === 'flying') {
      ship.pos.y = minGround;
    }
    if (ship.state === 'destroyed' && !this.failed && !this.completed) {
      const rz = this.convoyMoving ? this.convoyZ + 220 : Math.min(START_Z - 40, ship.pos.z + 240);
      const rx = barkheshCenterX(rz);
      const ry = barkheshHeightAt(rx, rz) + 84;
      ship.placeFlying(rx, ry, rz, Math.PI, 112);
      this.game.hyperspace?.trigger(1.2);
    }

    // Animate radar dishes, Nonnah beacon & billowing crash smoke
    for (const d of this.radarDishes) d.rotation.y += dt * 0.75;
    if (this.beaconRing) {
      this.beaconRing.rotation.z += dt * 0.9;
      this.beaconRing.scale.setScalar(0.92 + Math.sin(this.elapsed * 3.8) * 0.14);
    }
    this.smokeAcc += dt;
    if (this.smokeAcc >= 0.24) {
      this.smokeAcc = 0;
      this.game.fx.burst(this.nonnahPos, 0x242428, 2, 10, { life: 1.6, gravity: -5 });
      this.game.fx.burst(this.nonnahPos, 0xff6e22, 1, 7, { life: 0.75, gravity: -3 });
    }

    // Classic Rogue Squadron mid-approach radio cue
    if (this.stage === 0 && ship.pos.z < 1260) {
      this.radio('probes', 'WEDGE: Imperial Probe Droids ahead in the gorge! Take them out!', '#86ecff');
    }

    // Stage 0 -> Stage 1: Reach the crashed CR90 Nonnah!
    if (this.stage === 0 && ship.pos.distanceTo(this.nonnahPos) < 380) {
      this.stage = 1;
      this.convoyMoving = true;
      for (const t of this.convoy) t.group.visible = true;
      this.activateWave(1);
      this.radio('nonnah', 'NONNAH CAPTAIN: Rogue Squadron! Our hover-convoy is rolling out - keep those TIE Bombers off us!', '#66f4ff');
    }

    // Advance the 4-vehicle Rebel Hover-Convoy 1.84 km north along Barkhesh Canyon!
    if (this.convoyMoving && !this.completed && !this.failed) {
      this.convoyZ -= dt * 22.0; // Steady ~79 km/h armored hover-convoy escort (~83s full canyon escort)
      let aliveCount = 0;
      for (const t of this.convoy) {
        if (!t.alive) continue;
        aliveCount++;
        const tz = this.convoyZ + t.zOffset;
        const tx = barkheshCenterX(tz) + 8;
        const ty = barkheshHeightAt(tx, tz);
        const nextX = barkheshCenterX(tz - 14) + 8;
        const yaw = Math.atan2(nextX - tx, -14);
        t.pos.set(tx, ty, tz);
        t.group.position.copy(t.pos);
        t.group.rotation.y = yaw;
      }

      if (aliveCount === 0) {
        this.failed = true;
        this.game.hud.toast('CONVOY DESTROYED - MISSION FAILED', '#ff5448');
        this.game.onMissionComplete?.();
        return;
      }

      // Ambush Wave 2: Bridge & Canyon Chokepoint (z = -360)
      if (!this.wavesTriggered.has(2) && this.convoyZ < -260) {
        this.stage = 2;
        this.activateWave(2);
        this.radio('wave2', 'WEDGE: TIE Bombers diving through the arch ahead! Protect the convoy!', '#ffaa48');
      }

      // Ambush Wave 3: Imperial Canyon Garrison & AT-STs (z = -840)
      if (!this.wavesTriggered.has(3) && this.convoyZ < -720) {
        this.activateWave(3);
        this.radio('wave3', 'ZEV: Imperial garrison ahead! AT-ST walkers and TIE Interceptors closing fast!', '#ff8250');
      }

      // Ambush Wave 4: Final Extraction Ridge Blockade (z = -1260)
      if (!this.wavesTriggered.has(4) && this.convoyZ < -1200) {
        this.stage = 3;
        this.activateWave(4);
        this.radio('wave4', 'RIEEKAN: Extraction pad is just ahead! Clear the final Imperial strike wave!', '#ffd84f');
      }

      // Mission Victory when convoy arrives at the GR-75 Extraction Pad!
      if (this.convoyZ <= EXTRACT_Z + 80) {
        const remainingBombers = this.enemies.filter((e) => e.alive && e.active && e.kind === 'tie_bomber').length;
        if (remainingBombers === 0 || this.convoyZ <= EXTRACT_Z + 10) {
          this.completed = true;
          this.stage = 4;
          this.convoyMoving = false;
          this.medal = aliveCount === 4 && this.kills >= 22 ? 'GOLD' : aliveCount >= 3 && this.kills >= 12 ? 'SILVER' : 'BRONZE';
          this.radio('win', `RIEEKAN: Outstanding flying, Rogue Leader! ${this.medal} MEDAL AWARDED!`, '#ffd84f');
          this.game.onMissionComplete?.();
        }
      }
    }

    this.updateWingmen(dt, ship.pos, ship.forward);
    this.updateEnemies(dt, ship.pos);
    this.updateBolts(dt, ship.pos);
  }

  private activateWave(w: number): void {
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
    const right = new THREE.Vector3(-playerFwd.z, 0, playerFwd.x).normalize();
    for (const wm of this.wingmen) {
      // Find nearest active Imperial enemy within 520 m so wingmen actually dogfight & shoot!
      let tgt: CanyonEnemy | null = null;
      let bestD = 520;
      for (const e of this.enemies) {
        if (!e.alive || !e.active) continue;
        const d = wm.pos.distanceTo(e.pos);
        if (d < bestD) { bestD = d; tgt = e; }
      }

      const desired = tgt
        ? tgt.pos.clone().add(new THREE.Vector3(Math.cos(this.elapsed * 0.9) * 85, 36, Math.sin(this.elapsed * 0.9) * 85))
        : playerPos.clone().addScaledVector(right, wm.offset.x).addScaledVector(playerFwd, -Math.abs(wm.offset.z));
      desired.y = Math.max(barkheshHeightAt(desired.x, desired.z) + 28, tgt ? desired.y : playerPos.y + wm.offset.y);

      const to = desired.sub(wm.pos);
      wm.vel.lerp(to.multiplyScalar(2.3), Math.min(1, dt * 3.0));
      if (wm.vel.length() > 175) wm.vel.setLength(175);
      wm.pos.addScaledVector(wm.vel, dt);
      const minY = barkheshHeightAt(wm.pos.x, wm.pos.z) + 20;
      if (wm.pos.y < minY) wm.pos.y = minY;
      wm.group.position.copy(wm.pos);
      if (wm.vel.lengthSq() > 4) wm.group.lookAt(wm.pos.clone().add(wm.vel));

      // Fire red quad laser bolts at nearby Imperial targets!
      wm.fireCD -= dt;
      if (tgt && wm.fireCD <= 0 && bestD < 360) {
        wm.fireCD = 0.95 + this.rnd() * 0.7;
        this.spawnBolt(wm.pos, tgt.pos, 420, 8, 0xff463c, false, true);
      }
    }
  }

  private updateEnemies(dt: number, playerPos: THREE.Vector3): void {
    const aliveConvoy = this.convoy.filter((t) => t.alive);
    const focusConvoy = aliveConvoy.length ? aliveConvoy[0] : null;

    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      e.phase += dt;

      if (e.kind === 'probe') {
        e.pos.y = barkheshHeightAt(e.pos.x, e.pos.z) + 22 + Math.sin(e.phase * 2.2) * 4.5;
        e.group.position.copy(e.pos);
        e.group.rotation.y += dt * 1.2;
        e.fireCD -= dt;
        if (e.fireCD <= 0 && e.pos.distanceTo(playerPos) < 480) {
          e.fireCD = 1.55 + this.rnd() * 0.8;
          this.spawnBolt(e.pos, playerPos, 290, 6, 0xff3e2c, false, false);
        }
      } else if (e.kind === 'turret' || e.kind === 'missile_turret') {
        const tgt = focusConvoy && e.pos.distanceTo(focusConvoy.pos) < 420 ? focusConvoy.pos : playerPos;
        if (e.pos.distanceTo(tgt) < 560) {
          e.group.lookAt(tgt.x, e.pos.y, tgt.z);
          e.fireCD -= dt;
          if (e.fireCD <= 0) {
            e.fireCD = e.kind === 'missile_turret' ? 2.5 : 1.4;
            this.spawnBolt(
              e.pos.clone().setY(e.pos.y + 4),
              tgt,
              e.kind === 'missile_turret' ? 230 : 340,
              e.kind === 'missile_turret' ? 11 : 7,
              e.kind === 'missile_turret' ? 0xffae38 : 0x42ff66,
              false,
              false,
            );
          }
        }
      } else if (e.kind === 'atst') {
        const tgt = focusConvoy && e.pos.distanceTo(focusConvoy.pos) < 460 ? focusConvoy.pos : playerPos;
        e.group.lookAt(tgt.x, e.pos.y, tgt.z);
        e.fireCD -= dt;
        if (e.fireCD <= 0 && e.pos.distanceTo(tgt) < 440) {
          e.fireCD = 1.2 + this.rnd() * 0.5;
          this.spawnBolt(e.pos.clone().setY(e.pos.y + 7.2), tgt, 320, 9, 0xff3b2c, false, false);
        }
      } else {
        // TIE Bomber / TIE Fighter / TIE Interceptor canyon attack passes!
        const isBomber = e.kind === 'tie_bomber';
        const isInt = e.kind === 'tie_interceptor';
        const anchor = isBomber && focusConvoy ? focusConvoy.pos : playerPos;
        const orbitR = isBomber ? 175 : isInt ? 245 : 215;
        const spd = isBomber ? 78 : isInt ? 128 : 106;
        const desired = new THREE.Vector3(
          anchor.x + Math.cos(e.phase * (isBomber ? 0.48 : 0.82)) * orbitR,
          Math.max(barkheshHeightAt(e.pos.x, e.pos.z) + 38, anchor.y + (isBomber ? 64 : 88) + Math.sin(e.phase * 1.3) * 22),
          anchor.z + Math.sin(e.phase * (isBomber ? 0.48 : 0.82)) * orbitR,
        );
        const dir = desired.sub(e.pos).normalize();
        e.vel.lerp(dir.multiplyScalar(spd), Math.min(1, dt * 2.2));
        e.pos.addScaledVector(e.vel, dt);
        const floor = barkheshHeightAt(e.pos.x, e.pos.z) + 26;
        if (e.pos.y < floor) e.pos.y = floor;
        e.group.position.copy(e.pos);
        if (e.vel.lengthSq() > 4) e.group.lookAt(e.pos.clone().add(e.vel));

        e.fireCD -= dt;
        if (e.fireCD <= 0 && e.pos.distanceTo(anchor) < 480) {
          e.fireCD = isBomber ? 2.2 + this.rnd() * 0.8 : isInt ? 0.85 + this.rnd() * 0.5 : 1.15 + this.rnd() * 0.6;
          this.spawnBolt(
            e.pos,
            anchor,
            isBomber ? 195 : 360,
            isBomber ? 11 : 7,
            isBomber ? 0x62e8ff : 0x42ff66,
            isBomber,
            false,
          );
        }
      }
      e.target.pos.copy(e.pos);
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
      ? new THREE.SphereGeometry(1.4, 8, 6)
      : new THREE.CylinderGeometry(0.3, 0.3, 8.2, 5).rotateX(Math.PI / 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: colorHex }));
    mesh.position.copy(from);
    const vel = to.clone().sub(from).normalize().multiplyScalar(speed);
    mesh.lookAt(to);
    this.group.add(mesh);
    this.bolts.push({ mesh, pos: from.clone(), vel, life: 2.8, damage, isBomb, fromAlly });
  }

  private updateBolts(dt: number, playerPos: THREE.Vector3): void {
    const ship = this.game.activeShip;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);

      let hit = false;
      if (b.fromAlly) {
        for (const e of this.enemies) {
          if (!e.alive || !e.active) continue;
          if (b.pos.distanceToSquared(e.pos) < (e.radius + 4) * (e.radius + 4)) {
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
        if (!hit && this.convoyMoving) {
          for (const t of this.convoy) {
            if (!t.alive) continue;
            if (b.pos.distanceToSquared(t.pos) < 145) {
              t.hp -= b.damage;
              this.game.fx.burst(t.pos, 0xff8838, 6, 12, { life: 0.4, gravity: 0 });
              if (t.hp <= 0) {
                t.alive = false;
                t.group.visible = false;
                this.game.fx.explosion(t.pos, 2.0);
                this.game.debris?.burst(t.pos, 6, 0.9, 34);
                this.game.hud.toast('A REBEL CONVOY TRANSPORT WAS LOST!', '#ff6248');
              }
              hit = true;
              break;
            }
          }
        }
      }
      if (!hit && b.pos.y <= barkheshHeightAt(b.pos.x, b.pos.z)) {
        if (b.isBomb) this.game.fx.explosion(b.pos, 1.0);
        hit = true;
      }
      if (hit || b.life <= 0) {
        this.group.remove(b.mesh);
        this.bolts.splice(i, 1);
      }
    }
  }

  private damageEnemy(e: CanyonEnemy, dmg: number, creditPlayer = true): void {
    if (!e.alive || !e.active) return;
    e.hp -= dmg;
    this.game.fx.burst(e.pos, 0xffaa44, 5, 14, { life: 0.3, gravity: 0 });
    if (e.hp <= 0) {
      e.alive = false;
      e.target.alive = false;
      e.group.visible = false;
      if (creditPlayer) this.kills++;
      this.game.fx.explosion(e.pos, e.kind === 'atst' ? 2.0 : 1.4);
      this.game.debris?.burst(e.pos, 5, e.kind === 'probe' ? 0.5 : 0.78, 40);
      this.game.audio.explosion(e.pos);
    }
  }

  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, maxRange = 1800, minDot = 0.25): SpaceTarget | null {
    let best: SpaceTarget | null = null;
    let bestScore = -Infinity;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      const to = e.pos.clone().sub(pos);
      const d = to.length();
      if (d > maxRange || d < 12) continue;
      const dot = to.dot(fwd) / d;
      if (dot < minDot) continue;
      const score = dot * 2 - d / maxRange;
      if (score > bestScore) {
        bestScore = score;
        best = e.target;
      }
    }
    return best;
  }

  leadPoint(pos: THREE.Vector3, fwd: THREE.Vector3, boltSpeed: number): { target: SpaceTarget; point: THREE.Vector3; angle: number } | null {
    const t = this.bestTarget(pos, fwd, 1400, 0.55);
    if (!t) return null;
    const e = this.enemies.find((x) => x.target === t);
    const dist = pos.distanceTo(t.pos);
    const pt = t.pos.clone();
    if (e) pt.addScaledVector(e.vel, dist / Math.max(100, boltSpeed));
    const dirToLead = pt.clone().sub(pos).normalize();
    const angle = Math.acos(clamp(fwd.dot(dirToLead), -1, 1));
    return { target: t, point: pt, angle };
  }

  getRadarContacts(): SpaceRadarContact[] {
    const list: SpaceRadarContact[] = [];
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      list.push({ pos: e.pos, team: 'enemy', name: e.name });
    }
    for (const t of this.convoy) {
      if (!t.alive || !t.group.visible) continue;
      list.push({ pos: t.pos, team: 'capital', name: 'Rebel Convoy' });
    }
    for (const wm of this.wingmen) {
      list.push({ pos: wm.pos, team: 'ally', name: wm.name });
    }
    return list;
  }

  checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (b.team !== 'player') return false;
    const extra = b.kind === 'missile' ? 10.5 : 3.6;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (distPointSeg3(e.pos, from, to).d <= e.radius + extra) {
        if (b.kind === 'missile') {
          this.checkMissileHit(e.pos, 26, b.damage);
          this.game.fx.explosion(e.pos, 1.5);
        } else {
          this.damageEnemy(e, b.damage, true);
        }
        return true;
      }
    }
    return false;
  }

  checkMissileHit(pos: THREE.Vector3, radius: number, damage: number): boolean {
    let hitAny = false;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (pos.distanceTo(e.pos) <= e.radius + radius) {
        this.damageEnemy(e, damage, true);
        hitAny = true;
      }
    }
    return hitAny;
  }

  getObjective(): NonnahObjective {
    const convoyAlive = this.convoy.filter((t) => t.alive).length;
    const convoyPct = clamp(Math.round(((NONNAH_Z - this.convoyZ) / (NONNAH_Z - EXTRACT_Z)) * 100), 0, 100);
    if (this.completed) {
      return {
        stage: 4,
        totalStages: 4,
        title: `Nonnah Survivors Extracted (${this.medal ?? 'BRONZE'} Medal)`,
        detail: `Convoy ${convoyAlive}/4 survived | Kills: ${this.kills}`,
        waypoint: null,
        completed: true,
        failed: false,
        medal: this.medal,
        convoyAlive,
        convoyTotal: 4,
        convoyPct: 100,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    if (this.failed) {
      return {
        stage: this.stage,
        totalStages: 4,
        title: 'Convoy Destroyed - Mission Failed',
        detail: 'All 4 Rebel supply hover-transports were lost on Barkhesh.',
        waypoint: null,
        completed: false,
        failed: true,
        medal: null,
        convoyAlive: 0,
        convoyTotal: 4,
        convoyPct,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 0) {
      const probesLeft = this.enemies.filter((e) => e.alive && e.active && e.kind === 'probe').length;
      return {
        stage: 0,
        totalStages: 4,
        title: 'Follow Homing Beacon to CR90 Nonnah',
        detail: `Clear Barkhesh Canyon sensor net | Probes: ${probesLeft} | Kills: ${this.kills}`,
        waypoint: this.nonnahPos,
        completed: false,
        failed: false,
        medal: null,
        convoyAlive,
        convoyTotal: 4,
        convoyPct: 0,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    const leadTruck = this.convoy.find((t) => t.alive);
    const stageTitles = [
      'Locate CR90 Nonnah',
      'Defend Nonnah Crash Basin & Convoy',
      'Escort Convoy Through Canyon Ambush',
      'Clear Final Blockade at Extraction Pad',
    ];
    return {
      stage: this.stage,
      totalStages: 4,
      title: stageTitles[Math.min(this.stage, 3)],
      detail: `Convoy ${convoyAlive}/4 (${convoyPct}% to GR-75 Pad) | Kills: ${this.kills}`,
      waypoint: leadTruck ? leadTruck.pos : this.extractPos,
      completed: false,
      failed: false,
      medal: null,
      convoyAlive,
      convoyTotal: 4,
      convoyPct,
      kills: this.kills,
      elapsed: this.elapsed,
    };
  }
}
