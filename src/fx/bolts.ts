import * as THREE from 'three';

export type Team = 'player' | 'enemy';
export interface Bolt {
  mesh: THREE.Mesh;
  core: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  team: Team;
  life: number;
  damage: number;
  active: boolean;
  deflected: boolean;
  homing?: { target: { pos: THREE.Vector3; alive: boolean } | null; turn: number };
  kind: 'laser' | 'missile';
}

const _p0 = new THREE.Vector3();
const _fwd = new THREE.Vector3(0, 0, 1);

/**
 * Pooled Star Wars plasma projectile system (blaster bolts, starfighter lasers, proton torpedoes).
 * Renders each bolt with an incandescent white core nested inside a wide additive colored plasma sheath.
 */
export class Bolts {
  list: Bolt[] = [];
  private outerGeo = new THREE.CylinderGeometry(0.115, 0.115, 1, 7).rotateX(Math.PI / 2);
  private coreGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.96, 6).rotateX(Math.PI / 2);
  private torpedoOuterGeo = new THREE.SphereGeometry(0.58, 10, 8);
  private torpedoCoreGeo = new THREE.SphereGeometry(0.28, 8, 6);
  private mats: Record<string, THREE.MeshBasicMaterial> = {};
  private coreMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.98,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  constructor(private scene: THREE.Scene, private floorAt: (x: number, z: number) => number) {}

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
    opts: { color?: number; damage?: number; life?: number; length?: number; width?: number; kind?: 'laser' | 'missile'; homing?: Bolt['homing'] } = {},
  ) {
    let b = this.list.find((x) => !x.active);
    const kind = opts.kind ?? 'laser';
    if (!b) {
      const mesh = new THREE.Mesh(this.outerGeo, this.mat(0xff2828));
      const core = new THREE.Mesh(this.coreGeo, this.coreMat);
      mesh.add(core);
      this.scene.add(mesh);
      b = { mesh, core, pos: new THREE.Vector3(), vel: new THREE.Vector3(), team, life: 0, damage: 0, active: false, deflected: false, kind };
      this.list.push(b);
    }
    if (kind === 'missile') {
      // Classic glowing azure-white Star Wars Proton Torpedo
      b.mesh.geometry = this.torpedoOuterGeo;
      b.mesh.material = this.mat(0x52d8ff, 0.92);
      b.core.geometry = this.torpedoCoreGeo;
      b.mesh.scale.set(1.0, 1.0, 2.8);
    } else {
      b.mesh.geometry = this.outerGeo;
      b.mesh.material = this.mat(opts.color ?? (team === 'enemy' ? 0xff2828 : 0x38ff5c), 0.88);
      b.core.geometry = this.coreGeo;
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
    b.kind = kind;
    b.homing = opts.homing;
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
  update(dt: number, collide: (b: Bolt, from: THREE.Vector3, to: THREE.Vector3) => boolean, onGround: (b: Bolt) => void) {
    for (const b of this.list) {
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) { this.kill(b); continue; }
      if (b.homing && b.homing.target && b.homing.target.alive) {
        const speed = b.vel.length();
        const want = _p0.copy(b.homing.target.pos).sub(b.pos).normalize().multiplyScalar(speed);
        b.vel.lerp(want, Math.min(1, b.homing.turn * dt)).setLength(speed);
      }
      const from = _p0.copy(b.pos);
      const fromC = from.clone();
      b.pos.addScaledVector(b.vel, dt);
      if (collide(b, fromC, b.pos)) { this.kill(b); continue; }
      if (b.pos.y < this.floorAt(b.pos.x, b.pos.z)) { onGround(b); this.kill(b); continue; }
      this.orient(b);
    }
  }
}
