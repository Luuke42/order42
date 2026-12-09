import * as THREE from 'three';

export type Team = 'player' | 'enemy';
export interface Bolt {
  mesh: THREE.Mesh;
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

/** Pooled projectile system (blaster bolts, ship lasers, missiles). */
export class Bolts {
  list: Bolt[] = [];
  private geo = new THREE.CylinderGeometry(0.06, 0.06, 1, 6).rotateX(Math.PI / 2);
  private missileGeo = new THREE.ConeGeometry(0.25, 1.6, 8).rotateX(Math.PI / 2);
  private mats: Record<string, THREE.MeshBasicMaterial> = {};

  constructor(private scene: THREE.Scene, private floorAt: (x: number, z: number) => number) {}

  private mat(color: number) {
    return (this.mats[color] ??= new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
  }

  fire(pos: THREE.Vector3, vel: THREE.Vector3, team: Team, opts: { color?: number; damage?: number; life?: number; length?: number; width?: number; kind?: 'laser' | 'missile'; homing?: Bolt['homing'] } = {}) {
    let b = this.list.find((x) => !x.active);
    const kind = opts.kind ?? 'laser';
    if (!b) {
      const mesh = new THREE.Mesh(this.geo, this.mat(0xff3030));
      this.scene.add(mesh);
      b = { mesh, pos: new THREE.Vector3(), vel: new THREE.Vector3(), team, life: 0, damage: 0, active: false, deflected: false, kind };
      this.list.push(b);
    }
    b.mesh.geometry = kind === 'missile' ? this.missileGeo : this.geo;
    b.mesh.material = kind === 'missile' ? this.mat(0xdddddd) : this.mat(opts.color ?? (team === 'enemy' ? 0xff3030 : 0x40ff60));
    const len = opts.length ?? 1.2, w = opts.width ?? 1;
    b.mesh.scale.set(w, w, kind === 'missile' ? 1 : len);
    b.pos.copy(pos); b.vel.copy(vel);
    b.team = team; b.life = opts.life ?? 3; b.damage = opts.damage ?? 10;
    b.active = true; b.deflected = false; b.kind = kind; b.homing = opts.homing;
    b.mesh.visible = true;
    this.orient(b);
    return b;
  }

  private orient(b: Bolt) {
    b.mesh.position.copy(b.pos);
    const s = b.vel.length();
    if (s > 0) b.mesh.quaternion.setFromUnitVectors(_fwd, _p0.copy(b.vel).divideScalar(s));
  }

  kill(b: Bolt) { b.active = false; b.mesh.visible = false; }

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
