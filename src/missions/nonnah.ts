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
  kills: number;
  elapsed: number;
}

interface CanyonEnemy {
  id: string;
  kind: 'probe' | 'turret' | 'missile_turret' | 'atst' | 'tie_fighter' | 'tie_bomber';
  name: string;
  group: THREE.Group;
  pos: THREE.Vector3;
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
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  offset: THREE.Vector3;
  fireCD: number;
}

interface EnemyBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  isBomb: boolean;
}

/** Winding golden-ochre Barkhesh canyon centerline X(z). */
export function barkheshCenterX(z: number): number {
  return Math.sin(z * 0.0042) * 115 + Math.cos(z * 0.0021) * 55;
}

/** Barkhesh valley & towering flat-topped mesa canyon heightfield. */
export function barkheshHeightAt(x: number, z: number): number {
  const cx = barkheshCenterX(z);
  const dx = Math.abs(x - cx);

  // Broad flat valley pockets around the Nonnah crash site (z ~ -280) and Extraction Base (z ~ -980)
  const crashBowl = Math.exp(-Math.pow((z + 280) / 145, 2));
  const baseBowl = Math.exp(-Math.pow((z + 980) / 165, 2));
  const halfFloor = 66 + crashBowl * 68 + baseBowl * 78;

  const wallT = smoothstep(halfFloor, halfFloor + 95, dx);
  const mesaNoise = fbm(x * 0.0045 + 7.1, z * 0.0045 - 3.4, 4);
  const micro = fbm(x * 0.018, z * 0.018, 2) * 5.0;

  // Stepped flat-topped Barkhesh sandstone mesas rising 85..148 m above the canyon floor
  const rawMesa = 92 + mesaNoise * 56;
  const terrace = Math.round(rawMesa / 24) * 24 * 0.35 + rawMesa * 0.65;
  const floorH = 8.0 + Math.sin(z * 0.009) * 1.4 + micro * 0.32;
  return lerp(floorH, terrace + micro, wallT);
}

/**
 * Mission 2 from Star Wars: Rogue Squadron 3D (1998) - "The Search for the Nonnah"
 * Planet Barkhesh, Chorax System:
 *  1. Follow the distress beacon down the misty canyons & destroy Imperial Viper Probe Droids.
 *  2. Locate the crashed Corellian CR90 Corvette Nonnah & protect the escaping Rebel Convoy.
 *  3. Intercept Imperial TIE Bombers, TIE Fighters, AT-ST Walkers & canyon turrets until the
 *     convoy reaches the GR-75 Evacuation Pad.
 */
export class NonnahMission {
  readonly group = new THREE.Group();
  active = false;
  stage = 0; // 0: Canyon Recon, 1: Protect Convoy, 2: Final Ambush, 3: Complete
  completed = false;
  failed = false;
  medal: 'GOLD' | 'SILVER' | 'BRONZE' | null = null;
  elapsed = 0;
  kills = 0;

  private built = false;
  private enemies: CanyonEnemy[] = [];
  private convoy: ConvoyTruck[] = [];
  private wingmen: Wingman[] = [];
  private bolts: EnemyBolt[] = [];
  private convoyZ = -280;
  private convoyMoving = false;
  private wave2Triggered = false;
  private wave3Triggered = false;
  private smokeAcc = 0;
  private savedSceneBeforeRender: THREE.Scene['onBeforeRender'] | null = null;
  private nonnahPos = new THREE.Vector3(barkheshCenterX(-280) - 24, 12, -280);
  private extractPos = new THREE.Vector3(barkheshCenterX(-980), 12, -980);
  private beaconRing: THREE.Mesh | null = null;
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

    // Hook scene atmosphere so Barkhesh golden-mist sky stays rock solid every frame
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
    this.convoyZ = -275;
    this.convoyMoving = false;
    this.wave2Triggered = false;
    this.wave3Triggered = false;
    this.clearBolts();
    this.resetEntities();

    // Hide Meridian Isle & sandbox clutter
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

    // Put player in Rogue Leader's X-Wing entering the southern Barkhesh canyon!
    const xwing = this.game.ships.find((s) => s.variant === 'starfighter') ?? this.game.ships[0];
    for (const s of this.game.ships) {
      s.occupied = false;
      s.group.visible = s === xwing;
    }
    const startZ = 660;
    const startX = barkheshCenterX(startZ);
    const startY = barkheshHeightAt(startX, startZ) + 64;
    this.game.activeShip = xwing;
    xwing.occupied = true;
    xwing.placeFlying(startX, startY, startZ, Math.PI, 108);

    const p = this.game.player;
    p.dead = false;
    p.health = 100;
    p.mode = 'ship';
    p.avatar.saber.on = false;
    p.avatar.setVisible(false);
    p.pos.copy(xwing.pos);

    this.game.cam.resetUp();
    this.game.camera.position.set(startX, startY + 5, startZ + 18);
    this.game.camera.lookAt(startX, startY - 4, startZ - 60);

    // Position Rogue Two & Rogue Three wingmen in formation
    for (let i = 0; i < this.wingmen.length; i++) {
      const wm = this.wingmen[i];
      wm.pos.set(startX + wm.offset.x, startY + wm.offset.y, startZ + wm.offset.z);
      wm.vel.set(0, 0, -108);
      wm.group.position.copy(wm.pos);
      wm.group.visible = true;
    }

    this.applyAtmosphere();
    this.game.hyperspace?.trigger(1.35);
    this.game.hud.toast('MISSION 02: THE SEARCH FOR THE NONNAH - BARKHESH', '#ffd84f');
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

  private applyAtmosphere(): void {
    const scene = this.game.scene;
    const world = this.game.world;
    if (world?.sky) world.sky.visible = false;
    if (this.game.space) this.game.space.group.visible = false;

    // Classic Rogue Squadron Barkhesh hazy amber-gold canyon atmosphere
    if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color(0xc29e74);
    else scene.background.setHex(0xc29e74);
    if (!(scene.fog instanceof THREE.Fog)) scene.fog = new THREE.Fog(0xb8946a, 180, 1280);
    else {
      scene.fog.color.setHex(0xb8946a);
      scene.fog.near = 180;
      scene.fog.far = 1280;
    }
    if (world?.sun) {
      world.sun.color.setHex(0xffe4b8);
      world.sun.intensity = 2.25;
    }
    if (world?.hemi) {
      world.hemi.color.setHex(0xebd2ad);
      world.hemi.groundColor.setHex(0x5a4028);
      world.hemi.intensity = 1.25;
    }
  }

  private buildWorld(): void {
    const rnd = mulberry32(199802);

    // 1. Barkhesh Golden-Mist Sky Dome
    const c = document.createElement('canvas');
    c.width = 4; c.height = 256;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#4f647d');
    grad.addColorStop(0.36, '#9a8f7c');
    grad.addColorStop(0.56, '#d4ae7e');
    grad.addColorStop(1.0, '#805c3c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 4, 256);
    const skyTex = new THREE.CanvasTexture(c);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(2400, 24, 14),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false, fog: false }),
    );
    skyDome.position.set(0, 0, -180);
    this.group.add(skyDome);

    // 2. Barkhesh Canyon & Mesa Terrain (2200 x 2600 m, vertex-colored ochre mesas + mossy valley floor + river bed)
    const segX = 112;
    const segZ = 148;
    const terrainGeo = new THREE.PlaneGeometry(1800, 2400, segX, segZ);
    terrainGeo.rotateX(-Math.PI / 2);
    const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const colFloor = new THREE.Color(0x6d6846);
    const colRoad = new THREE.Color(0x887456);
    const colCliff = new THREE.Color(0x9a643d);
    const colMesa = new THREE.Color(0xba8454);
    const colTmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i) - 160;
      pos.setZ(i, vz);
      const h = barkheshHeightAt(vx, vz);
      pos.setY(i, h);

      const cx = barkheshCenterX(vz);
      const dx = Math.abs(vx - cx);
      if (dx < 16) {
        colTmp.copy(colRoad);
      } else if (h < 22) {
        colTmp.copy(colFloor).lerp(colCliff, smoothstep(10, 22, h));
      } else if (h < 82) {
        colTmp.copy(colCliff).lerp(colMesa, smoothstep(22, 82, h) * 0.72);
      } else {
        colTmp.copy(colMesa);
      }
      const n = (fbm(vx * 0.02, vz * 0.02, 2) - 0.5) * 0.14;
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

    // 3. Instanced Barkhesh Valley Scrub & Pine Trees along canyon banks (zero draw-call bloat)
    const treeCount = 190;
    const trunkInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.45, 0.75, 5.5, 5),
      new THREE.MeshStandardMaterial({ color: 0x4c3724, roughness: 0.95 }),
      treeCount,
    );
    const crownInst = new THREE.InstancedMesh(
      new THREE.ConeGeometry(3.8, 11.5, 6),
      new THREE.MeshStandardMaterial({ color: 0x3b5832, roughness: 0.88 }),
      treeCount,
    );
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    let ti = 0;
    for (let tries = 0; tries < 900 && ti < treeCount; tries++) {
      const tz = -1080 + rnd() * 1760;
      const cx = barkheshCenterX(tz);
      const side = rnd() < 0.5 ? -1 : 1;
      const tx = cx + side * (22 + rnd() * 58);
      const ty = barkheshHeightAt(tx, tz);
      if (ty > 42) continue;
      const s = 0.75 + rnd() * 0.85;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
      sc.set(s, s, s);
      m4.compose(new THREE.Vector3(tx, ty + 2.5 * s, tz), q, sc);
      trunkInst.setMatrixAt(ti, m4);
      m4.compose(new THREE.Vector3(tx, ty + 8.4 * s, tz), q, sc);
      crownInst.setMatrixAt(ti, m4);
      ti++;
    }
    trunkInst.count = ti;
    crownInst.count = ti;
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    this.group.add(trunkInst, crownInst);

    // 4. Downed Corellian CR90 Corvette "Nonnah" (Authentic FotG cr90.glb!) + Crash Debris Trail
    const nonnahY = barkheshHeightAt(this.nonnahPos.x, this.nonnahPos.z);
    this.nonnahPos.y = nonnahY + 4;
    const nonnahGrp = new THREE.Group();
    nonnahGrp.position.copy(this.nonnahPos);
    nonnahGrp.rotation.set(0.14, 0.42, -0.24);
    const cr90 = cloneFotgModel('cr90');
    if (cr90) {
      cr90.scale.setScalar(1.08);
      nonnahGrp.add(cr90);
    } else {
      const fb = new THREE.Mesh(
        new THREE.BoxGeometry(26, 16, 95),
        new THREE.MeshStandardMaterial({ color: 0xd0d6dc, roughness: 0.5, metalness: 0.35 }),
      );
      nonnahGrp.add(fb);
    }
    // Pulsing distress beacon halo above the crashed Nonnah
    const bRing = new THREE.Mesh(
      new THREE.TorusGeometry(24, 1.1, 8, 32).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffc842, transparent: true, opacity: 0.78, depthWrite: false }),
    );
    bRing.position.set(0, 26, 0);
    this.beaconRing = bRing;
    nonnahGrp.add(bRing);
    this.group.add(nonnahGrp);

    // Scatter authentic FotG hull debris chunks along the Nonnah's impact trench
    HullDebrisField.buildAmbientWreckage(
      this.group,
      new THREE.Vector3(this.nonnahPos.x + 12, nonnahY + 2.2, this.nonnahPos.z + 42),
      34,
      1.8,
      58,
      10,
      0.85,
      2.1,
      rnd,
    );

    // 5. Rebel Extraction Base & Awaiting GR-75 Transport (Authentic FotG gr75.glb!) at z = -980
    const exY = barkheshHeightAt(this.extractPos.x, this.extractPos.z);
    this.extractPos.y = exY + 2;
    const baseGrp = new THREE.Group();
    baseGrp.position.set(this.extractPos.x, exY, this.extractPos.z);
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(52, 56, 2.2, 24),
      new THREE.MeshStandardMaterial({ color: 0x4a525c, roughness: 0.75, metalness: 0.35 }),
    );
    pad.position.y = 1.0;
    const padRing = new THREE.Mesh(
      new THREE.TorusGeometry(46, 0.9, 6, 36).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x4ee8ff }),
    );
    padRing.position.y = 2.4;
    baseGrp.add(pad, padRing);
    const gr75 = cloneFotgModel('gr75');
    if (gr75) {
      gr75.position.set(0, 18, -14);
      gr75.rotation.y = Math.PI;
      gr75.scale.setScalar(0.95);
      baseGrp.add(gr75);
    }
    this.group.add(baseGrp);

    // 6. Build 3 Armored Rebel Convoy Hover-Trucks (leaving Nonnah crash site -> Extraction Base)
    const truckHullMat = new THREE.MeshStandardMaterial({ color: 0xc2b89e, roughness: 0.55, metalness: 0.35 });
    const truckTrimMat = new THREE.MeshStandardMaterial({ color: 0x8a3a2c, roughness: 0.5, metalness: 0.3 });
    const truckGlowMat = new THREE.MeshBasicMaterial({ color: 0x5ae8ff });
    for (let i = 0; i < 3; i++) {
      const tg = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.2, 16.5), truckHullMat);
      body.position.y = 3.2;
      const cab = new THREE.Mesh(new THREE.BoxGeometry(6.2, 3.2, 5.2), truckTrimMat);
      cab.position.set(0, 5.4, -4.6);
      const repulsor = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.7, 14.2), truckGlowMat);
      repulsor.position.y = 1.0;
      tg.add(body, cab, repulsor);
      this.group.add(tg);
      this.convoy.push({
        group: tg,
        pos: new THREE.Vector3(),
        hp: 115,
        maxHp: 115,
        alive: true,
        zOffset: -i * 28,
      });
    }

    // 7. Build 2 AI Rogue Squadron X-Wing Wingmen (Rogue Two & Rogue Three)
    const offsets = [new THREE.Vector3(-24, -4, 18), new THREE.Vector3(24, -4, 18)];
    for (let i = 0; i < 2; i++) {
      const wg = new THREE.Group();
      const built = buildFotgFighterMesh('starfighter');
      if (built) {
        built.model.scale.setScalar(0.82);
        wg.add(built.model);
      }
      this.group.add(wg);
      this.wingmen.push({
        group: wg,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        offset: offsets[i],
        fireCD: 0.8 + i * 0.4,
      });
    }

    // 8. Build Authentic Mission 2 Imperial Forces:
    //    - 6 FotG Viper Probe Droids along the southern canyon approach (Wave 0)
    //    - 6 Imperial Laser & Missile Turrets guarding ridges & canyon checkpoints (Wave 0 & 1)
    //    - 4 TIE Bombers + 4 TIE Fighters + 3 AT-ST Walkers ambushing the convoy (Waves 1, 2, 3)
    const probeZs = [480, 355, 210, 65, -75, -185];
    for (let i = 0; i < probeZs.length; i++) {
      const pz = probeZs[i];
      const px = barkheshCenterX(pz) + (i % 2 === 0 ? -24 : 24);
      const py = barkheshHeightAt(px, pz) + 18 + (i % 3) * 6;
      this.spawnEnemy('probe', `Imperial Probe Droid ${i + 1}`, px, py, pz, 0, 26, 7.5);
    }

    const turretSpecs: [number, number, 'turret' | 'missile_turret', number][] = [
      [140, -1, 'turret', 0],
      [-140, 1, 'turret', 0],
      [-395, -1, 'turret', 1],
      [-560, 1, 'missile_turret', 1],
      [-740, -1, 'missile_turret', 2],
      [-860, 1, 'turret', 2],
    ];
    for (let i = 0; i < turretSpecs.length; i++) {
      const [tz, side, kind, wave] = turretSpecs[i];
      const tx = barkheshCenterX(tz) + side * 46;
      const ty = barkheshHeightAt(tx, tz);
      this.spawnEnemy(
        kind,
        kind === 'missile_turret' ? `Imperial Missile Turret ${i + 1}` : `Imperial Laser Turret ${i + 1}`,
        tx,
        ty + 3.5,
        tz,
        wave,
        kind === 'missile_turret' ? 52 : 38,
        8.5,
      );
    }

    // 3 Imperial AT-ST Scout Walkers ambushing the convoy along the mid/north canyon!
    const atstZs = [-465, -670, -820];
    for (let i = 0; i < atstZs.length; i++) {
      const az = atstZs[i];
      const ax = barkheshCenterX(az) + (i % 2 === 0 ? 32 : -32);
      const ay = barkheshHeightAt(ax, az);
      this.spawnEnemy('atst', `Imperial AT-ST Walker ${i + 1}`, ax, ay + 6.5, az, i === 0 ? 1 : 2, 68, 9.0);
    }

    // Wave 1: 4 Imperial TIE Bombers attacking the Nonnah crash site & convoy departure
    for (let i = 0; i < 4; i++) {
      this.spawnEnemy('tie_bomber', `Scimitar TIE Bomber ${i + 1}`, barkheshCenterX(-420) + (i - 1.5) * 65, 130 + i * 14, -440 - i * 45, 1, 56, 10.5);
    }
    // Wave 2: 4 Imperial TIE Fighters diving into the canyon
    for (let i = 0; i < 4; i++) {
      this.spawnEnemy('tie_fighter', `Imperial TIE Fighter ${i + 1}`, barkheshCenterX(-660) + (i - 1.5) * 70, 145 + i * 12, -680 - i * 40, 2, 34, 9.5);
    }
    // Wave 3: Final strike flight of 3 TIE Bombers + 2 TIE Fighters near the Extraction Base
    for (let i = 0; i < 3; i++) {
      this.spawnEnemy('tie_bomber', `Gamma TIE Bomber ${i + 1}`, barkheshCenterX(-920) + (i - 1) * 75, 140 + i * 16, -980 - i * 35, 3, 58, 10.5);
    }
    for (let i = 0; i < 2; i++) {
      this.spawnEnemy('tie_fighter', `Black Squadron TIE ${i + 1}`, barkheshCenterX(-900) + (i === 0 ? -90 : 90), 160, -1040, 3, 36, 9.5);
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
        m.scale.setScalar(2.6);
        g.add(m);
      } else {
        const s = new THREE.Mesh(new THREE.SphereGeometry(2.6, 10, 8), new THREE.MeshStandardMaterial({ color: 0x2c323a, metalness: 0.7, roughness: 0.35 }));
        g.add(s);
      }
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3828 }));
      eye.position.set(0, 0.5, 2.2);
      g.add(eye);
    } else if (kind === 'tie_fighter' || kind === 'tie_bomber') {
      const built = buildFotgFighterMesh(kind);
      if (built) {
        built.model.scale.setScalar(0.86);
        g.add(built.model);
      }
    } else if (kind === 'atst') {
      const armor = new THREE.MeshStandardMaterial({ color: 0xa2abb5, roughness: 0.5, metalness: 0.42 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x2c333c, roughness: 0.45, metalness: 0.65 });
      const head = new THREE.Mesh(new THREE.BoxGeometry(5.2, 4.6, 6.4), armor);
      head.position.set(0, 6.2, 0.8);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.9, 0.5), new THREE.MeshBasicMaterial({ color: 0xff3628 }));
      visor.position.set(0, 6.6, 4.1);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(1.1, 11.5, 1.5), dark);
      legL.position.set(-2.2, 0.2, 0);
      const legR = legL.clone();
      legR.position.x = 2.2;
      g.add(head, visor, legL, legR);
    } else {
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(3.4, 4.6, 4.2, 8),
        new THREE.MeshStandardMaterial({ color: 0x4e5660, roughness: 0.6, metalness: 0.5 }),
      );
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(2.8, 10, 8),
        new THREE.MeshStandardMaterial({ color: kind === 'missile_turret' ? 0x6e3a32 : 0x768290, roughness: 0.45, metalness: 0.55 }),
      );
      dome.position.y = 2.4;
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.55, 5.2, 6).rotateX(Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: 0x222830, metalness: 0.8, roughness: 0.3 }),
      );
      barrel.position.set(0, 2.8, 2.8);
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
      vel,
      hp,
      maxHp: hp,
      radius,
      alive: true,
      active: wave === 0,
      fireCD: 1.2 + this.rnd() * 1.6,
      phase: this.rnd() * 6.28,
      wave,
      target: null as unknown as SpaceTarget,
    };
    enemyRef.target = {
      pos,
      vel,
      radius,
      alive: true,
      name,
      damage: (amt: number) => this.damageEnemy(enemyRef, amt),
    };
    this.enemies.push(enemyRef);
  }

  private resetEntities(): void {
    // Reset convoy at Nonnah crash site
    for (let i = 0; i < this.convoy.length; i++) {
      const t = this.convoy[i];
      t.hp = t.maxHp;
      t.alive = true;
      const tz = this.convoyZ + t.zOffset;
      const tx = barkheshCenterX(tz) + 12;
      t.pos.set(tx, barkheshHeightAt(tx, tz), tz);
      t.group.position.copy(t.pos);
      t.group.visible = false; // Rolls out once Rogue Leader reaches the Nonnah!
    }
    // Reset all enemies
    for (const e of this.enemies) {
      e.hp = e.maxHp;
      e.alive = true;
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

    // Keep ship safely inside Barkhesh canyon valley envelope
    if (ship.pos.y > 460) ship.pos.y = 460;
    const minGround = barkheshHeightAt(ship.pos.x, ship.pos.z) + 4.5;
    if (ship.pos.y < minGround && ship.state === 'flying') {
      ship.pos.y = minGround;
    }
    if (ship.state === 'destroyed' && !this.failed && !this.completed) {
      // Quick hyperspace reinforcement respawn back behind the current action!
      const rz = this.convoyMoving ? this.convoyZ + 170 : Math.min(640, ship.pos.z + 180);
      const rx = barkheshCenterX(rz);
      const ry = barkheshHeightAt(rx, rz) + 68;
      ship.placeFlying(rx, ry, rz, Math.PI, 105);
      this.game.hyperspace?.trigger(1.2);
    }

    // Pulse Nonnah distress beacon + billowing crash smoke
    if (this.beaconRing) {
      this.beaconRing.rotation.z += dt * 0.9;
      const s = 0.92 + Math.sin(this.elapsed * 3.8) * 0.14;
      this.beaconRing.scale.setScalar(s);
    }
    this.smokeAcc += dt;
    if (this.smokeAcc >= 0.22) {
      this.smokeAcc = 0;
      this.game.fx.burst(this.nonnahPos, 0x26262a, 2, 8, { life: 1.4, gravity: -4 });
      this.game.fx.burst(this.nonnahPos, 0xff6e22, 1, 6, { life: 0.7, gravity: -3 });
    }

    // Stage 0 -> Stage 1: Trigger when Rogue Leader reaches the crashed CR90 Nonnah!
    if (this.stage === 0 && ship.pos.distanceTo(this.nonnahPos) < 265) {
      this.stage = 1;
      this.convoyMoving = true;
      for (const t of this.convoy) t.group.visible = true;
      this.activateWave(1);
      this.game.hud.toast('NONNAH LOCATED! ESCORT THE REBEL CONVOY TO EXTRACTION', '#66f0ff');
    }

    // Advance Rebel Convoy along the winding Barkhesh canyon floor road!
    if (this.convoyMoving && !this.completed && !this.failed) {
      this.convoyZ -= dt * 13.5; // Steady armored hover-convoy advance (~48 km/h)
      let aliveCount = 0;
      for (const t of this.convoy) {
        if (!t.alive) continue;
        aliveCount++;
        const tz = this.convoyZ + t.zOffset;
        const tx = barkheshCenterX(tz) + 6;
        const ty = barkheshHeightAt(tx, tz);
        const nextX = barkheshCenterX(tz - 12) + 6;
        const yaw = Math.atan2(nextX - tx, -12);
        t.pos.set(tx, ty, tz);
        t.group.position.copy(t.pos);
        t.group.rotation.y = yaw;
      }

      if (aliveCount === 0) {
        this.failed = true;
        this.game.hud.toast('CONVOY LOST - MISSION FAILED', '#ff5448');
        this.game.onMissionComplete?.();
        return;
      }

      // Trigger Wave 2 (TIE Fighters + AT-STs) mid-canyon
      if (!this.wave2Triggered && this.convoyZ < -520) {
        this.wave2Triggered = true;
        this.activateWave(2);
        this.game.hud.toast('IMPERIAL AMBUSH AHEAD! TIE FIGHTERS & AT-ST WALKERS!', '#ff9648');
      }

      // Trigger Wave 3 (Final TIE Bomber strike) near Extraction Base
      if (!this.wave3Triggered && this.convoyZ < -775) {
        this.wave3Triggered = true;
        this.stage = 2;
        this.activateWave(3);
        this.game.hud.toast('FINAL IMPERIAL STRIKE WAVE! PROTECT THE CONVOY!', '#ff7060');
      }

      // Mission Victory when convoy reaches the GR-75 Extraction Pad!
      if (this.convoyZ <= -945) {
        const remainingAir = this.enemies.filter((e) => e.alive && e.active && (e.kind === 'tie_bomber' || e.kind === 'tie_fighter')).length;
        if (remainingAir === 0 || this.convoyZ <= -980) {
          this.completed = true;
          this.stage = 3;
          this.convoyMoving = false;
          this.medal = aliveCount === 3 && this.kills >= 12 ? 'GOLD' : aliveCount >= 2 ? 'SILVER' : 'BRONZE';
          this.game.hud.toast(`MISSION COMPLETE - ${this.medal} MEDAL AWARDED!`, '#ffd84f');
          this.game.onMissionComplete?.();
        }
      }
    }

    this.updateWingmen(dt, ship.pos, ship.forward);
    this.updateEnemies(dt, ship.pos);
    this.updateBolts(dt, ship.pos);
  }

  private activateWave(w: number): void {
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
      const targetPos = playerPos
        .clone()
        .addScaledVector(right, wm.offset.x)
        .addScaledVector(playerFwd, -Math.abs(wm.offset.z));
      targetPos.y = Math.max(barkheshHeightAt(targetPos.x, targetPos.z) + 18, playerPos.y + wm.offset.y);
      const to = targetPos.sub(wm.pos);
      wm.vel.lerp(to.multiplyScalar(2.4), Math.min(1, dt * 3.5));
      if (wm.vel.length() > 165) wm.vel.setLength(165);
      wm.pos.addScaledVector(wm.vel, dt);
      wm.group.position.copy(wm.pos);
      if (wm.vel.lengthSq() > 4) {
        wm.group.lookAt(wm.pos.clone().add(wm.vel));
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
        // Hover & bob scanning the canyon floor
        e.pos.y = barkheshHeightAt(e.pos.x, e.pos.z) + 18 + Math.sin(e.phase * 2.1) * 3.5;
        e.group.position.copy(e.pos);
        e.group.rotation.y += dt * 1.15;
        e.fireCD -= dt;
        if (e.fireCD <= 0 && e.pos.distanceTo(playerPos) < 420) {
          e.fireCD = 1.6 + this.rnd() * 0.9;
          this.spawnEnemyBolt(e.pos, playerPos, 280, 6, 0xff3e2c, false);
        }
      } else if (e.kind === 'turret' || e.kind === 'missile_turret') {
        const tgt = focusConvoy && e.pos.distanceTo(focusConvoy.pos) < 340 ? focusConvoy.pos : playerPos;
        if (e.pos.distanceTo(tgt) < 480) {
          e.group.lookAt(tgt.x, e.pos.y, tgt.z);
          e.fireCD -= dt;
          if (e.fireCD <= 0) {
            e.fireCD = e.kind === 'missile_turret' ? 2.4 : 1.35;
            this.spawnEnemyBolt(
              e.pos.clone().setY(e.pos.y + 3.2),
              tgt,
              e.kind === 'missile_turret' ? 220 : 320,
              e.kind === 'missile_turret' ? 11 : 7,
              e.kind === 'missile_turret' ? 0xffae38 : 0x42ff66,
              false,
            );
          }
        }
      } else if (e.kind === 'atst') {
        const tgt = focusConvoy ?? { pos: playerPos };
        e.group.lookAt(tgt.pos.x, e.pos.y, tgt.pos.z);
        e.fireCD -= dt;
        if (e.fireCD <= 0 && e.pos.distanceTo(tgt.pos) < 380) {
          e.fireCD = 1.25 + this.rnd() * 0.5;
          this.spawnEnemyBolt(e.pos.clone().setY(e.pos.y + 6.5), tgt.pos, 310, 9, 0xff3b2c, false);
        }
      } else {
        // TIE Bomber / TIE Fighter sweeping attack runs down the canyon!
        const isBomber = e.kind === 'tie_bomber';
        const anchor = isBomber && focusConvoy ? focusConvoy.pos : playerPos;
        const orbitR = isBomber ? 145 : 195;
        const spd = isBomber ? 72 : 98;
        const desired = new THREE.Vector3(
          anchor.x + Math.cos(e.phase * (isBomber ? 0.55 : 0.85)) * orbitR,
          Math.max(barkheshHeightAt(e.pos.x, e.pos.z) + 34, anchor.y + (isBomber ? 58 : 74) + Math.sin(e.phase * 1.4) * 18),
          anchor.z + Math.sin(e.phase * (isBomber ? 0.55 : 0.85)) * orbitR,
        );
        const dir = desired.sub(e.pos).normalize();
        e.vel.lerp(dir.multiplyScalar(spd), Math.min(1, dt * 2.2));
        e.pos.addScaledVector(e.vel, dt);
        const floor = barkheshHeightAt(e.pos.x, e.pos.z) + 22;
        if (e.pos.y < floor) e.pos.y = floor;
        e.group.position.copy(e.pos);
        if (e.vel.lengthSq() > 4) e.group.lookAt(e.pos.clone().add(e.vel));

        e.fireCD -= dt;
        if (e.fireCD <= 0 && e.pos.distanceTo(anchor) < 420) {
          e.fireCD = isBomber ? 2.1 + this.rnd() * 0.8 : 1.15 + this.rnd() * 0.7;
          this.spawnEnemyBolt(
            e.pos,
            anchor,
            isBomber ? 185 : 340,
            isBomber ? 12 : 7,
            isBomber ? 0x62e8ff : 0x42ff66,
            isBomber,
          );
        }
      }
      e.target.pos.copy(e.pos);
    }
  }

  private spawnEnemyBolt(
    from: THREE.Vector3,
    to: THREE.Vector3,
    speed: number,
    damage: number,
    colorHex: number,
    isBomb: boolean,
  ): void {
    const geo = isBomb ? new THREE.SphereGeometry(1.3, 8, 6) : new THREE.CylinderGeometry(0.28, 0.28, 7.5, 5).rotateX(Math.PI / 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: colorHex }));
    mesh.position.copy(from);
    const vel = to.clone().sub(from).normalize().multiplyScalar(speed);
    mesh.lookAt(to);
    this.group.add(mesh);
    this.bolts.push({ mesh, pos: from.clone(), vel, life: 2.8, damage, isBomb });
  }

  private updateBolts(dt: number, playerPos: THREE.Vector3): void {
    const ship = this.game.activeShip;
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);

      let hit = false;
      if (ship && ship.state === 'flying' && b.pos.distanceToSquared(playerPos) < 42) {
        ship.damage(b.damage);
        hit = true;
      }
      if (!hit && this.convoyMoving) {
        for (const t of this.convoy) {
          if (!t.alive) continue;
          if (b.pos.distanceToSquared(t.pos) < 120) {
            t.hp -= b.damage;
            this.game.fx.burst(t.pos, 0xff8838, 6, 12, { life: 0.4, gravity: 0 });
            if (t.hp <= 0) {
              t.alive = false;
              t.group.visible = false;
              this.game.fx.explosion(t.pos, 1.8);
              this.game.debris?.burst(t.pos, 6, 0.8, 32);
              this.game.hud.toast('A REBEL CONVOY TRUCK WAS DESTROYED!', '#ff6248');
            }
            hit = true;
            break;
          }
        }
      }
      if (!hit && b.pos.y <= barkheshHeightAt(b.pos.x, b.pos.z)) {
        if (b.isBomb) this.game.fx.explosion(b.pos, 0.9);
        hit = true;
      }
      if (hit || b.life <= 0) {
        this.group.remove(b.mesh);
        this.bolts.splice(i, 1);
      }
    }
  }

  private damageEnemy(e: CanyonEnemy, dmg: number): void {
    if (!e.alive || !e.active) return;
    e.hp -= dmg;
    this.game.fx.burst(e.pos, 0xffaa44, 5, 14, { life: 0.3, gravity: 0 });
    if (e.hp <= 0) {
      e.alive = false;
      e.target.alive = false;
      e.group.visible = false;
      this.kills++;
      this.game.fx.explosion(e.pos, e.kind === 'atst' ? 1.8 : 1.3);
      this.game.debris?.burst(e.pos, 5, e.kind === 'probe' ? 0.45 : 0.72, 38);
      this.game.audio.explosion(e.pos);
    }
  }

  // ---- Targeting, Radar & Player Weapon Hit Hooks ----

  bestTarget(pos: THREE.Vector3, fwd: THREE.Vector3, maxRange = 1600, minDot = 0.25): SpaceTarget | null {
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

  leadPoint(pos: THREE.Vector3, fwd: THREE.Vector3, boltSpeed: number): { target: SpaceTarget; point: THREE.Vector3 } | null {
    const t = this.bestTarget(pos, fwd, 1200, 0.55);
    if (!t) return null;
    const e = this.enemies.find((x) => x.target === t);
    const dist = pos.distanceTo(t.pos);
    const pt = t.pos.clone();
    if (e) pt.addScaledVector(e.vel, dist / Math.max(100, boltSpeed));
    return { target: t, point: pt };
  }

  getRadarContacts(): SpaceRadarContact[] {
    const list: SpaceRadarContact[] = [];
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      list.push({ pos: e.pos, team: 'enemy', name: e.name });
    }
    for (const t of this.convoy) {
      if (!t.alive || !t.group.visible) continue;
      list.push({ pos: t.pos, team: 'ally', name: 'Rebel Convoy' });
    }
    for (const wm of this.wingmen) {
      list.push({ pos: wm.pos, team: 'ally', name: 'Rogue Wingman' });
    }
    return list;
  }

  checkBoltHit(b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean {
    if (b.team !== 'player') return false;
    const extra = b.kind === 'missile' ? 9.5 : 3.2;
    for (const e of this.enemies) {
      if (!e.alive || !e.active) continue;
      if (distPointSeg3(e.pos, from, to).d <= e.radius + extra) {
        if (b.kind === 'missile') {
          this.checkMissileHit(e.pos, 22, b.damage);
          this.game.fx.explosion(e.pos, 1.4);
        } else {
          this.damageEnemy(e, b.damage);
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
        this.damageEnemy(e, damage);
        hitAny = true;
      }
    }
    return hitAny;
  }

  getObjective(): NonnahObjective {
    const convoyAlive = this.convoy.filter((t) => t.alive).length;
    if (this.completed) {
      return {
        stage: 3,
        totalStages: 3,
        title: `Nonnah Survivors Extracted (${this.medal ?? 'BRONZE'} Medal)`,
        detail: `Convoy ${convoyAlive}/3 survived | Kills: ${this.kills}`,
        waypoint: null,
        completed: true,
        failed: false,
        medal: this.medal,
        convoyAlive,
        convoyTotal: 3,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    if (this.failed) {
      return {
        stage: this.stage,
        totalStages: 3,
        title: 'Convoy Destroyed - Mission Failed',
        detail: 'All Rebel supply hover-trucks were lost on Barkhesh.',
        waypoint: null,
        completed: false,
        failed: true,
        medal: null,
        convoyAlive: 0,
        convoyTotal: 3,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    if (this.stage === 0) {
      const probesLeft = this.enemies.filter((e) => e.alive && e.kind === 'probe').length;
      return {
        stage: 0,
        totalStages: 3,
        title: 'Locate the Downed CR90 Nonnah',
        detail: `Follow distress beacon north through Barkhesh Canyon | Probe Droids: ${probesLeft}`,
        waypoint: this.nonnahPos,
        completed: false,
        failed: false,
        medal: null,
        convoyAlive,
        convoyTotal: 3,
        kills: this.kills,
        elapsed: this.elapsed,
      };
    }
    const leadTruck = this.convoy.find((t) => t.alive);
    return {
      stage: this.stage,
      totalStages: 3,
      title: this.stage === 2 ? 'Clear Final Imperial Strike Wave' : 'Escort the Rebel Convoy',
      detail: `Protect Convoy (${convoyAlive}/3) to GR-75 Extraction Pad | Kills: ${this.kills}`,
      waypoint: leadTruck ? leadTruck.pos : this.extractPos,
      completed: false,
      failed: false,
      medal: null,
      convoyAlive,
      convoyTotal: 3,
      kills: this.kills,
      elapsed: this.elapsed,
    };
  }
}
