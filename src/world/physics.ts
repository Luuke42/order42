import * as THREE from 'three';
import { Terrain, WATER_LEVEL } from './terrain';

/** Box collider with yaw rotation (vertical extent minY..maxY). */
export interface OBB { cx: number; cz: number; hx: number; hz: number; cos: number; sin: number; minY: number; maxY: number }

export interface Rail { a: THREE.Vector3; b: THREE.Vector3; name: string }

export interface GroundHit { h: number; normal: THREE.Vector3; structure: boolean }

const _ray = new THREE.Raycaster();
const _o = new THREE.Vector3(), _dn = new THREE.Vector3(0, -1, 0);
const _nm = new THREE.Matrix3();

export class Physics {
  obbs: OBB[] = [];
  walkables: THREE.Mesh[] = [];
  rails: Rail[] = [];
  /** Optional alternate-map hooks (e.g. Order 66 story mission). */
  suppressIsland = false;
  extraObbs: OBB[] = [];
  extraWalkables: THREE.Mesh[] = [];
  floorOverride: ((x: number, z: number, fromY: number) => number | null) | null = null;
  /** Optional orbital capital-ship hangar deck floor hook (active at space altitudes). */
  hangarFloorHook: ((x: number, z: number, fromY: number) => number | null) | null = null;
  constructor(public terrain: Terrain) {}

  addOBB(cx: number, cz: number, hx: number, hz: number, yaw: number, minY: number, maxY: number) {
    // rotation convention matches THREE rotation.y
    this.obbs.push({ cx, cz, hx, hz, cos: Math.cos(yaw), sin: Math.sin(yaw), minY, maxY });
  }

  /** Highest support surface under (x,z) starting the downward probe at fromY. */
  ground(x: number, z: number, fromY: number, out: GroundHit = { h: 0, normal: new THREE.Vector3(), structure: false }): GroundHit {
    if (this.hangarFloorHook && fromY > 750) {
      const hh = this.hangarFloorHook(x, z, fromY);
      if (hh !== null) {
        out.h = hh;
        out.structure = true;
        out.normal.set(0, 1, 0);
        return out;
      }
    }
    if (this.suppressIsland && this.floorOverride) {
      const oh = this.floorOverride(x, z, fromY);
      const th = oh ?? 0;
      out.h = th;
      out.structure = true;
      out.normal.set(0, 1, 0);
      let meshNormalSet = false;
      if (this.extraWalkables.length && fromY > th - 0.15) {
        _o.set(x, Math.max(fromY, th + 0.25), z);
        _ray.set(_o, _dn);
        _ray.far = Math.max(0.5, _o.y - th + 0.25);
        const hits = _ray.intersectObjects(this.extraWalkables, false);
        if (hits.length) {
          const hit = hits[0];
          if (hit.point.y >= th - 0.12 && hit.face) {
            if (hit.point.y > th) out.h = hit.point.y;
            out.structure = true;
            _nm.getNormalMatrix(hit.object.matrixWorld);
            out.normal.copy(hit.face.normal).applyMatrix3(_nm).normalize();
            if (out.normal.y < 0) out.normal.negate();
            meshNormalSet = true;
          }
        }
      }
      if (!meshNormalSet) {
        // Compute accurate finite-difference slope normal on ramps, stairs & spherical ice moon floors
        const eps = 0.25;
        const hXp = this.floorOverride(x + eps, z, fromY);
        const hXm = this.floorOverride(x - eps, z, fromY);
        const hZp = this.floorOverride(x, z + eps, fromY);
        const hZm = this.floorOverride(x, z - eps, fromY);
        let sx = 0;
        let sz = 0;
        if (hXp !== null && hXm !== null && Math.abs(hXp - th) < 0.6 && Math.abs(hXm - th) < 0.6) {
          sx = (hXp - hXm) / (2 * eps);
        } else if (hXp !== null && Math.abs(hXp - th) < 0.6) {
          sx = (hXp - th) / eps;
        } else if (hXm !== null && Math.abs(hXm - th) < 0.6) {
          sx = (th - hXm) / eps;
        }
        if (hZp !== null && hZm !== null && Math.abs(hZp - th) < 0.6 && Math.abs(hZm - th) < 0.6) {
          sz = (hZp - hZm) / (2 * eps);
        } else if (hZp !== null && Math.abs(hZp - th) < 0.6) {
          sz = (hZp - th) / eps;
        } else if (hZm !== null && Math.abs(hZm - th) < 0.6) {
          sz = (th - hZm) / eps;
        }
        out.normal.set(-sx, 1, -sz).normalize();
      }
      return out;
    }
    const th = this.terrain.heightAt(x, z);
    out.h = th;
    out.structure = false;
    this.terrain.normalAt(x, z, out.normal);
    if (fromY > th) {
      _o.set(x, fromY, z);
      _ray.set(_o, _dn);
      _ray.far = fromY - th + 0.01;
      const hits = _ray.intersectObjects(this.walkables, false);
      if (hits.length) {
        const hit = hits[0];
        if (hit.point.y > th && hit.face) {
          out.h = hit.point.y;
          out.structure = true;
          _nm.getNormalMatrix(hit.object.matrixWorld);
          out.normal.copy(hit.face.normal).applyMatrix3(_nm).normalize();
          if (out.normal.y < 0) out.normal.negate();
        }
      }
    }
    return out;
  }

  /** Terrain + water, ignoring structures (cheap; used by flying things). */
  floorAt(x: number, z: number, fromY = 600) {
    if (this.hangarFloorHook && fromY > 750) {
      const hh = this.hangarFloorHook(x, z, fromY);
      if (hh !== null) return hh;
    }
    if (this.suppressIsland && this.floorOverride) {
      return this.floorOverride(x, z, fromY) ?? 0;
    }
    return Math.max(this.terrain.heightAt(x, z), WATER_LEVEL);
  }

  /**
   * Push a vertical cylinder (radius r, feet at y, height ht) out of OBBs.
   * Obstacles whose top is within `step` of the feet are ignored (they are stepped onto).
   * Returns the accumulated push normal (zero if no contact).
   */
  pushOut(p: THREE.Vector3, r: number, ht: number, step: number, outNormal?: THREE.Vector3): boolean {
    let hit = false;
    if (outNormal) outNormal.set(0, 0, 0);
    const list = this.suppressIsland ? this.extraObbs : this.obbs;
    for (const b of list) {
      if (p.y >= b.maxY - step || p.y + ht <= b.minY) continue;
      const dx = p.x - b.cx, dz = p.z - b.cz;
      const reach = Math.max(b.hx, b.hz) + r;
      if (Math.abs(dx) > reach * 1.42 || Math.abs(dz) > reach * 1.42) continue;
      const lx = dx * b.cos - dz * b.sin;
      const lz = dx * b.sin + dz * b.cos;
      const qx = Math.max(-b.hx, Math.min(b.hx, lx));
      const qz = Math.max(-b.hz, Math.min(b.hz, lz));
      let nx = lx - qx, nz = lz - qz;
      let d = Math.hypot(nx, nz);
      let pen: number;
      if (d > 1e-6) {
        if (d >= r) continue;
        nx /= d; nz /= d; pen = r - d;
      } else {
        // centre inside the box: exit along the shallowest axis
        const px = b.hx - Math.abs(lx), pz = b.hz - Math.abs(lz);
        if (px < pz) { nx = Math.sign(lx) || 1; nz = 0; pen = px + r; }
        else { nx = 0; nz = Math.sign(lz) || 1; pen = pz + r; }
      }
      // local -> world
      const wx = nx * b.cos + nz * b.sin;
      const wz = -nx * b.sin + nz * b.cos;
      p.x += wx * pen; p.z += wz * pen;
      if (outNormal) { outNormal.x += wx; outNormal.z += wz; }
      hit = true;
    }
    if (hit && outNormal) outNormal.normalize();
    return hit;
  }

  /** True if point is inside any OBB (used by fast movers for crash detection). */
  insideOBB(p: THREE.Vector3, margin = 0): boolean {
    const list = this.suppressIsland ? this.extraObbs : this.obbs;
    for (const b of list) {
      if (p.y > b.maxY + margin || p.y < b.minY - margin) continue;
      const dx = p.x - b.cx, dz = p.z - b.cz;
      const lx = dx * b.cos - dz * b.sin, lz = dx * b.sin + dz * b.cos;
      if (Math.abs(lx) <= b.hx + margin && Math.abs(lz) <= b.hz + margin) return true;
    }
    return false;
  }
}
