import * as THREE from 'three';
import { cloneOgModel, hasOgModel, type OgModelKey } from '../entities/openGalaxyModels';

export type OrdnanceKind = 'torpedo' | 'rocket' | 'heavy_torp' | 'laser_mine';
const ORDNANCE_MODEL_MAP: Record<OrdnanceKind, OgModelKey> = {
  torpedo: 'ord_torpedo',
  rocket: 'ord_rocket',
  heavy_torp: 'ord_heavy_torp',
  laser_mine: 'ord_laser_mine',
};

export type Team = 'player' | 'p2' | 'enemy';
export interface Bolt {
  mesh: THREE.Mesh;
  core: THREE.Mesh;
  tail: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  team: Team;
  life: number;
  damage: number;
  active: boolean;
  deflected: boolean;
  isIon?: boolean;
  ionDisableSec?: number;
  ordnanceKind?: OrdnanceKind;
  ordnanceCache?: Partial<Record<OrdnanceKind, THREE.Object3D>>;
  homing?: {
    target: { pos: THREE.Vector3; alive: boolean } | null;
    turn: number;
    acquire?: (pos: THREE.Vector3, vel: THREE.Vector3) => { pos: THREE.Vector3; alive: boolean } | null;
    acqCD?: number;
  };
  kind: 'laser' | 'missile';
  trailAcc: number;
  trailColor: number;
  onHit?: (pos: THREE.Vector3) => void;
}

const _p0 = new THREE.Vector3();
const _pFrom = new THREE.Vector3();
const _fwd = new THREE.Vector3(0, 0, 1);

/**
 * Pooled Star Wars plasma projectile system (blaster bolts, starfighter lasers, high-visibility proton torpedoes).
 * - Lasers render with an incandescent white core nested inside a wide additive colored plasma sheath.
 * - Proton torpedoes render with a blazing luminous orb, long tapered glowing wake cone, and continuous ion streak!
 */
export class Bolts {
  list: Bolt[] = [];
  private outerGeo = new THREE.CylinderGeometry(0.115, 0.115, 1, 7).rotateX(Math.PI / 2);
  private coreGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.96, 6).rotateX(Math.PI / 2);
  private torpedoOuterGeo = new THREE.SphereGeometry(1.15, 10, 8);
  private torpedoCoreGeo = new THREE.SphereGeometry(0.55, 8, 6);
  private torpedoTailGeo = new THREE.ConeGeometry(0.68, 12.5, 8, 1, true).rotateX(-Math.PI / 2);
  private mats: Record<string, THREE.MeshBasicMaterial> = {};
  private coreMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.99,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private tailMat = new THREE.MeshBasicMaterial({
    color: 0x62e8ff,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  constructor(
    private scene: THREE.Scene,
    private floorAt: (x: number, z: number) => number,
    private hitGround?: (pos: THREE.Vector3) => boolean,
  ) {
    // Shift cone apex back behind the torpedo orb so it trails smoothly behind the nose
    this.torpedoTailGeo.translate(0, 0, -6.25);
  }

  /** Ensure at least one laser & torpedo mesh + shared materials exist on the scene so compile() warms them behind loader. */
  getPrewarmMeshes(): THREE.Object3D[] {
    if (this.list.length === 0) {
      const mesh = new THREE.Mesh(this.outerGeo, this.mat(0x38ff5c, 0.88));
      const core = new THREE.Mesh(this.coreGeo, this.coreMat);
      const tail = new THREE.Mesh(this.torpedoTailGeo, this.tailMat);
      tail.visible = false;
      mesh.visible = false;
      mesh.add(core, tail);
      this.scene.add(mesh);
      this.list.push({
        mesh,
        core,
        tail,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        team: 'player',
        life: 0,
        damage: 0,
        active: false,
        deflected: false,
        kind: 'laser',
        trailAcc: 0,
        trailColor: 0x70f0ff,
      });
    }
    // Pre-create common laser/torpedo material palette so first shot never constructs a new material
    this.mat(0x38ff5c, 0.88);
    this.mat(0xff2828, 0.88);
    this.mat(0x48dcff, 0.94);
    this.mat(0xffaa38, 0.94);
    return [this.list[0].mesh, this.list[0].tail];
  }

  private mat(color: number, opacity = 0.88) {
    const key = `${color}_${opacity}`;
    return (this.mats[key] ??= new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
  }

  fire(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    team: Team,
    opts: {
      color?: number;
      tailColor?: number;
      trailColor?: number;
      scale?: number;
      damage?: number;
      life?: number;
      length?: number;
      width?: number;
      kind?: 'laser' | 'missile';
      isIon?: boolean;
      ionDisableSec?: number;
      ordnanceKind?: OrdnanceKind;
      homing?: Bolt['homing'];
      onHit?: (pos: THREE.Vector3) => void;
    } = {},
  ) {
    let b = this.list.find((x) => !x.active);
    const kind = opts.kind ?? 'laser';
    if (!b) {
      const mesh = new THREE.Mesh(this.outerGeo, this.mat(0xff2828));
      const core = new THREE.Mesh(this.coreGeo, this.coreMat);
      const tail = new THREE.Mesh(this.torpedoTailGeo, this.tailMat);
      tail.visible = false;
      mesh.add(core, tail);
      this.scene.add(mesh);
      b = { mesh, core, tail, pos: new THREE.Vector3(), vel: new THREE.Vector3(), team, life: 0, damage: 0, active: false, deflected: false, kind, trailAcc: 0, trailColor: 0x70f0ff };
      this.list.push(b);
    }
    if (b.ordnanceCache) {
      for (const obj of Object.values(b.ordnanceCache)) {
        if (obj) obj.visible = false;
      }
    }
    if (kind === 'missile') {
      // High-visibility Star Wars Torpedo / Concussion Missile / CIS Discord Pod
      b.mesh.geometry = this.torpedoOuterGeo;
      b.mesh.material = this.mat(opts.color ?? 0x48dcff, 0.94);
      b.core.geometry = this.torpedoCoreGeo;
      b.tail.material = opts.tailColor ? this.mat(opts.tailColor, 0.78) : this.tailMat;
      b.tail.visible = true;
      const sc = opts.scale ?? 1.0;
      b.mesh.scale.set(sc, sc, sc);
      b.ordnanceKind = opts.ordnanceKind;
      if (opts.ordnanceKind) {
        const ogKey = ORDNANCE_MODEL_MAP[opts.ordnanceKind];
        b.ordnanceCache ??= {};
        let ordObj = b.ordnanceCache[opts.ordnanceKind];
        if (!ordObj && hasOgModel(ogKey)) {
          const cloned = cloneOgModel(ogKey, opts.ordnanceKind === 'heavy_torp' ? 2.4 : 1.85);
          if (cloned) {
            b.ordnanceCache[opts.ordnanceKind] = cloned;
            b.mesh.add(cloned);
            ordObj = cloned;
          }
        }
        if (ordObj) ordObj.visible = true;
      }
    } else {
      b.mesh.geometry = this.outerGeo;
      b.mesh.material = this.mat(opts.color ?? (team === 'enemy' ? 0xff2828 : 0x38ff5c), 0.88);
      b.core.geometry = this.coreGeo;
      b.tail.visible = false;
      b.ordnanceKind = undefined;
      const len = opts.length ?? 1.45, w = opts.width ?? 1;
      b.mesh.scale.set(w, w, len);
    }
    b.pos.copy(pos);
    b.vel.copy(vel);
    b.team = team;
    b.life = opts.life ?? 3;
    b.damage = opts.damage ?? 10;
    b.active = true;
    b.deflected = false;
    b.isIon = !!opts.isIon;
    b.ionDisableSec = opts.ionDisableSec ?? (opts.isIon ? 4.5 : 0);
    b.kind = kind;
    b.homing = opts.homing;
    b.trailAcc = 0;
    b.trailColor = opts.trailColor ?? opts.color ?? 0x70f0ff;
    b.onHit = opts.onHit;
    b.mesh.visible = true;
    this.orient(b);
    return b;
  }

  private orient(b: Bolt) {
    b.mesh.position.copy(b.pos);
    const s = b.vel.length();
    if (s > 0) b.mesh.quaternion.setFromUnitVectors(_fwd, _p0.copy(b.vel).divideScalar(s));
  }

  kill(b: Bolt) {
    b.active = false;
    b.mesh.visible = false;
  }

  /** collide(bolt, from, to) returns true when the bolt was consumed. */
  update(
    dt: number,
    collide: (b: Bolt, from: THREE.Vector3, to: THREE.Vector3) => boolean,
    onGround: (b: Bolt) => void,
    onMissileTrail?: (pos: THREE.Vector3, trailColor: number) => void,
  ) {
    for (const b of this.list) {
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) { this.kill(b); continue; }
      if (b.homing) {
        if ((!b.homing.target || !b.homing.target.alive) && b.homing.acquire) {
          b.homing.acqCD = (b.homing.acqCD ?? 0) - dt;
          if (b.homing.acqCD <= 0) {
            b.homing.acqCD = 0.14;
            b.homing.target = b.homing.acquire(b.pos, b.vel);
          }
        }
        if (b.homing.target && b.homing.target.alive) {
          const speed = b.vel.length();
          const want = _p0.copy(b.homing.target.pos).sub(b.pos).normalize().multiplyScalar(speed);
          b.vel.lerp(want, Math.min(1, b.homing.turn * dt)).setLength(speed);
        }
      }
      const from = _pFrom.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      if (b.kind === 'missile' && onMissileTrail) {
        b.trailAcc += dt;
        if (b.trailAcc >= 0.014) {
          b.trailAcc = 0;
          onMissileTrail(b.pos, b.trailColor);
        }
      }
      if (collide(b, from, b.pos)) {
        const cb = b.onHit;
        b.onHit = undefined;
        if (cb) cb(b.pos);
        this.kill(b);
        continue;
      }
      const hitFloor = this.hitGround ? this.hitGround(b.pos) : b.pos.y < this.floorAt(b.pos.x, b.pos.z);
      if (hitFloor) {
        onGround(b);
        b.onHit = undefined;
        this.kill(b);
        continue;
      }
      this.orient(b);
    }
  }
}
