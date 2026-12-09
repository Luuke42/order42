import * as THREE from 'three';
import type { Avatar } from '../entities/avatar';

/**
 * Jedi Academy-inspired energy-blade combat (clean-room):
 * - Three stances (Fast / Medium / Strong) with distinct speeds, combos, lunge & guard break.
 * - 8-directional attacks selected from movement input at swing start (overhead, uppercut, side cuts, diagonals).
 * - Asymmetric swing curve (short windup -> explosive whip-through -> brief follow-through).
 * - Two-handed / one-handed Avatar arm IK + spine twist.
 */
export interface Stance {
  name: string;
  color: string;
  hex: number;
  dur: number;
  dmg: number;
  chain: number;
  recover: number;
  moveMul: number;
  blockBreak: number;
  lunge: number;
  twoHanded: boolean;
}

export const STANCES: Stance[] = [
  { name: 'Fast', color: '#4fd8ff', hex: 0x4fd8ff, dur: 0.28, dmg: 17, chain: 5, recover: 0.06, moveMul: 0.9, blockBreak: 0.12, lunge: 4.0, twoHanded: false },
  { name: 'Medium', color: '#ffd84f', hex: 0xffd84f, dur: 0.42, dmg: 30, chain: 3, recover: 0.13, moveMul: 0.72, blockBreak: 0.38, lunge: 5.2, twoHanded: true },
  { name: 'Strong', color: '#ff5a4f', hex: 0xff5a4f, dur: 0.64, dmg: 56, chain: 1, recover: 0.26, moveMul: 0.48, blockBreak: 0.85, lunge: 6.8, twoHanded: true },
];

export type SwingKind = 'normal' | 'spin' | 'dfa';

export interface Swing {
  u: THREE.Vector3; // local plane direction the blade sweeps towards
  t: number;
  dur: number;
  dmg: number;
  kind: SwingKind;
  hit: Set<object>;
  chain: number;
  name: string;
  lungeDone: boolean;
  whooshed: boolean;
}

const DIAGS: [number, number, string][] = [
  [0.74, -0.67, 'right-to-left cut'],
  [-0.74, -0.67, 'left-to-right cut'],
  [0.98, 0.18, 'left horizontal slash'],
  [-0.98, 0.18, 'right horizontal slash'],
  [0.0, -1.0, 'overhead cleave'],
];

/** mx: +1 = right, my: +1 = forward. Local +X is the character's LEFT. */
export function swingFromInput(mx: number, my: number, chain: number): { u: THREE.Vector3; name: string } {
  const sx = Math.abs(mx) > 0.25 ? Math.sign(mx) : 0;
  const sy = Math.abs(my) > 0.25 ? Math.sign(my) : 0;
  let ux: number, uy: number, name: string;
  if (sx === 0 && sy === 0) {
    const d = DIAGS[chain % DIAGS.length];
    ux = d[0]; uy = d[1]; name = d[2];
  } else if (sx === 0) {
    ux = 0; uy = -sy; name = sy > 0 ? 'overhead cleave' : 'rising uppercut';
  } else if (sy === 0) {
    ux = -sx; uy = 0.08 * (chain % 2 === 0 ? -1 : 1);
    name = sx < 0 ? 'left slash' : 'right slash';
  } else {
    ux = -sx * 0.72; uy = -sy * 0.69;
    name = (sy > 0 ? 'high ' : 'low ') + (sx < 0 ? 'left' : 'right') + ' diagonal';
  }
  return { u: new THREE.Vector3(ux, uy, 0).normalize(), name };
}

const F = new THREE.Vector3(0, 0.12, 1).normalize();
const CHEST = new THREE.Vector3(0, 1.24, 0.08);
const _off = new THREE.Vector3();

// Stance guards (Fast = agile low one-hand, Medium = classic two-hand ready, Strong = high overhead ready)
const IDLE: { hilt: THREE.Vector3; dir: THREE.Vector3 }[] = [
  { hilt: new THREE.Vector3(-0.28, 1.04, 0.34), dir: new THREE.Vector3(-0.25, 0.62, 0.74).normalize() },
  { hilt: new THREE.Vector3(-0.08, 1.06, 0.38), dir: new THREE.Vector3(0.22, 0.82, 0.52).normalize() },
  { hilt: new THREE.Vector3(-0.18, 1.46, 0.22), dir: new THREE.Vector3(0.25, 0.85, -0.45).normalize() },
];
const BLOCK = { hilt: new THREE.Vector3(-0.26, 1.24, 0.44), dir: new THREE.Vector3(0.95, 0.38, 0.18).normalize() };

/** Whip-through curve: short windup (0..0.2), explosive strike (0.2..0.72), smooth settle (0.72..1). */
function swingCurve(p: number): number {
  if (p < 0.2) {
    const t = p / 0.2;
    return -0.16 * Math.sin(t * Math.PI); // subtle anticipation pullback
  }
  if (p < 0.74) {
    const t = (p - 0.2) / 0.54;
    return t * t * (3 - 2 * t) * 1.04;
  }
  const t = (p - 0.74) / 0.26;
  return 1.04 - 0.04 * (t * t);
}

export interface PoseResult {
  active: boolean;
  twistYaw: number;
  twistPitch: number;
}

export function bladePose(
  swing: Swing | null,
  stance: number,
  blocking: number,
  hilt: THREE.Vector3,
  dir: THREE.Vector3,
  breathT = 0,
): PoseResult {
  if (swing) {
    const p = Math.min(1, swing.t / swing.dur);
    if (swing.kind === 'spin') {
      const a = -Math.PI * 0.55 + p * Math.PI * 2.35;
      dir.set(Math.sin(a), -0.05, Math.cos(a)).normalize();
      hilt.set(0, 1.14, 0.08).addScaledVector(dir, 0.48);
      return { active: p > 0.08 && p < 0.94, twistYaw: Math.sin(p * Math.PI * 2) * 0.65, twistPitch: 0.15 };
    }
    if (swing.kind === 'dfa') {
      const s = -1.75 + Math.min(1, p * 1.65) * 3.2;
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
      hilt.copy(CHEST).addScaledVector(dir, 0.46).add(_off.set(0, 0.02, 0.22));
      return { active: p > 0.26, twistYaw: 0, twistPitch: (p - 0.4) * 0.55 };
    }
    const c = swingCurve(p);
    const s = -1.85 + c * 3.7;
    dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
    hilt.copy(CHEST).addScaledVector(dir, 0.44).add(_off.set(-0.04, -0.06, 0.22));
    if (hilt.y < 0.62) hilt.y = 0.62;
    const twistYaw = -swing.u.x * (c - 0.48) * 1.05;
    const twistPitch = -swing.u.y * (c - 0.45) * 0.35 + 0.12;
    return { active: p > 0.2 && p < 0.78, twistYaw, twistPitch };
  }

  const idle = IDLE[stance] ?? IDLE[1];
  const b = Math.sin(breathT * 2.2) * 0.025;
  hilt.copy(idle.hilt).lerp(BLOCK.hilt, blocking);
  hilt.y += b;
  dir.copy(idle.dir).lerp(BLOCK.dir, blocking).normalize();
  return { active: false, twistYaw: blocking * 0.22, twistPitch: 0.05 };
}

/** Pose the Avatar's torso & hands to hold the energy blade naturally. */
export function poseAvatarToSaber(avatar: Avatar, twoHanded: boolean, twistYaw: number, twistPitch: number) {
  avatar.twist(twistYaw, twistPitch, 0);
  const hilt = avatar.saber.hiltLocal;
  avatar.reach('R', hilt, 1);
  if (twoHanded) {
    const lowerGrip = _off.copy(hilt).addScaledVector(avatar.saber.dirLocal, -0.14);
    avatar.reach('L', lowerGrip, 0.95);
  }
}
