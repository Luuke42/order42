import * as THREE from 'three';
import { Humanoid } from '../entities/humanoid';

/**
 * Energy-blade move set, modelled on how Jedi Academy plays (clean-room):
 * three stances, swing direction chosen by the movement keys, chained light attacks,
 * auto-blocking while idle, and stance-specific specials.
 */
export interface Stance {
  name: string; color: string; dur: number; dmg: number; chain: number; recover: number;
  moveMul: number; blockBreak: number;
}
export const STANCES: Stance[] = [
  { name: 'Fast', color: '#4fd8ff', dur: 0.3, dmg: 16, chain: 5, recover: 0.08, moveMul: 0.85, blockBreak: 0.1 },
  { name: 'Medium', color: '#ffd84f', dur: 0.45, dmg: 28, chain: 3, recover: 0.16, moveMul: 0.65, blockBreak: 0.35 },
  { name: 'Strong', color: '#ff5a4f', dur: 0.7, dmg: 50, chain: 1, recover: 0.32, moveMul: 0.4, blockBreak: 0.8 },
];

export type SwingKind = 'normal' | 'spin' | 'dfa';
export interface Swing {
  u: THREE.Vector3;   // local direction the blade sweeps towards
  t: number;
  dur: number;
  dmg: number;
  kind: SwingKind;
  hit: Set<object>;
  chain: number;
  name: string;
}

const DIAGS: [number, number, string][] = [
  [0.7, -0.7, 'right-to-left cut'], [-0.7, -0.7, 'left-to-right cut'], [1, 0, 'left slash'], [-1, 0, 'right slash'],
];

/** mx: +1 = right key, my: +1 = forward key. Local +X is the character's LEFT. */
export function swingFromInput(mx: number, my: number, chain: number): { u: THREE.Vector3; name: string } {
  const sx = Math.sign(mx), sy = Math.sign(my);
  let ux: number, uy: number, name: string;
  if (sx === 0 && sy === 0) { const d = DIAGS[chain % DIAGS.length]; ux = d[0]; uy = d[1]; name = d[2]; }
  else if (sx === 0) { ux = 0; uy = -sy; name = sy > 0 ? 'overhead chop' : 'uppercut'; }
  else if (sy === 0) { ux = -sx; uy = 0; name = sx < 0 ? 'left slash' : 'right slash'; }
  else { ux = -sx * 0.7; uy = -sy * 0.7; name = (sy > 0 ? 'high ' : 'low ') + (sx < 0 ? 'left' : 'right') + ' diagonal'; }
  return { u: new THREE.Vector3(ux, uy, 0).normalize(), name };
}

const F = new THREE.Vector3(0, 0.15, 1).normalize();
const CHEST = new THREE.Vector3(0, 1.2, 0);

const IDLE: { hilt: THREE.Vector3; dir: THREE.Vector3 }[] = [
  { hilt: new THREE.Vector3(-0.26, 1.0, 0.3), dir: new THREE.Vector3(-0.1, 0.75, 0.65).normalize() },
  { hilt: new THREE.Vector3(-0.08, 1.0, 0.34), dir: new THREE.Vector3(0.15, 0.9, 0.4).normalize() },
  { hilt: new THREE.Vector3(-0.18, 1.2, 0.18), dir: new THREE.Vector3(-0.2, 0.95, -0.25).normalize() },
];
const BLOCK = { hilt: new THREE.Vector3(-0.28, 1.2, 0.4), dir: new THREE.Vector3(1, 0.4, 0.25).normalize() };

const ease = (x: number) => x * x * (3 - 2 * x);

/** Computes blade hilt/direction in owner-local space. Returns true when the blade is in its damaging window. */
export function bladePose(swing: Swing | null, stance: number, blocking: number, hilt: THREE.Vector3, dir: THREE.Vector3): boolean {
  if (swing) {
    const p = Math.min(1, swing.t / swing.dur);
    if (swing.kind === 'spin') {
      const a = -Math.PI * 0.6 + p * Math.PI * 2.2;
      dir.set(Math.sin(a), -0.08, Math.cos(a)).normalize();
      hilt.set(0, 1.1, 0).addScaledVector(dir, 0.5);
      return p > 0.05 && p < 0.95;
    }
    if (swing.kind === 'dfa') {
      const s = -1.6 + Math.min(1, p * 1.6) * 3.0;
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
      hilt.copy(CHEST).addScaledVector(dir, 0.45).add(_off.set(0, -0.05, 0.2));
      return p > 0.3;
    }
    const s = -1.75 + ease(p) * 3.5;
    dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
    hilt.copy(CHEST).addScaledVector(dir, 0.42).add(_off.set(-0.05, -0.08, 0.2));
    if (hilt.y < 0.55) hilt.y = 0.55;
    return p > 0.18 && p < 0.85;
  }
  const idle = IDLE[stance];
  hilt.copy(idle.hilt).lerp(BLOCK.hilt, blocking);
  dir.copy(idle.dir).lerp(BLOCK.dir, blocking).normalize();
  return false;
}
const _off = new THREE.Vector3();

/** Pose the arms so the hands follow the hilt. */
export function poseArmsToSaber(h: Humanoid, twoHanded: boolean) {
  const hilt = h.saber.hiltLocal;
  h.aimArm(h.armR, hilt);
  if (twoHanded) h.aimArm(h.armL, _off.copy(hilt).addScaledVector(h.saber.dirLocal, -0.12));
}
