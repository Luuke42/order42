import * as THREE from 'three';
import type { Avatar } from '../entities/avatar';

/**
 * Jedi Academy + Batman Arkham Knight inspired energy-blade combat (clean-room):
 * - Four stances: Fast / Medium / Strong / Dual-Blade Staff (cycled via Mouse Wheel / R3).
 * - 3-hit directional combo sequences driven by 8-way movement input (Front, Back, Left, Right & diagonals).
 * - Asymmetric whip-through swing curve + 3rd-hit cyclone / overhead finishers.
 * - Two-handed / one-handed Avatar arm IK + dynamic spine twist.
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
  isStaff?: boolean;
}

export const STANCES: Stance[] = [
  { name: 'Fast', color: '#4fd8ff', hex: 0x4fd8ff, dur: 0.28, dmg: 28, chain: 3, recover: 0.10, moveMul: 0.92, blockBreak: 0.18, lunge: 4.4, twoHanded: false },
  { name: 'Medium', color: '#ffd84f', hex: 0xffd84f, dur: 0.36, dmg: 32, chain: 3, recover: 0.14, moveMul: 0.78, blockBreak: 0.42, lunge: 5.6, twoHanded: true },
  { name: 'Strong', color: '#ff5a4f', hex: 0xff5a4f, dur: 0.52, dmg: 48, chain: 3, recover: 0.24, moveMul: 0.56, blockBreak: 0.88, lunge: 7.0, twoHanded: true },
  { name: 'Dual-Blade Staff', color: '#a86cff', hex: 0xa86cff, dur: 0.33, dmg: 32, chain: 3, recover: 0.12, moveMul: 0.90, blockBreak: 0.52, lunge: 5.8, twoHanded: true, isStaff: true },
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
  /** Directional footwork step impulse in character local space (+stepX = left, +stepZ = forward). */
  stepX?: number;
  stepZ?: number;
  /** True on the 3rd hit of the directional combo sequence (cyclone / leaping finisher). */
  spinFinisher?: boolean;
}

export interface DirectionalSwingResult {
  u: THREE.Vector3;
  name: string;
  stepX: number;
  stepZ: number;
  spinFinisher: boolean;
}

/**
 * Jedi Academy 8-way directional 3-hit combo table.
 * mx: +1 = right, my: +1 = forward. (Character local +X is LEFT, +Z is FORWARD.)
 * Each direction plays a distinct 3-animation sequence (step 0 -> 1 -> 2 finisher)
 * and steps the character roughly along the pressed movement direction(s).
 */
export function swingFromInput(mx: number, my: number, chain: number): DirectionalSwingResult {
  const sx = Math.abs(mx) > 0.25 ? Math.sign(mx) : 0; // +1 right, -1 left
  const sy = Math.abs(my) > 0.25 ? Math.sign(my) : 0; // +1 front, -1 back
  const step = ((chain % 3) + 3) % 3;
  const spinFinisher = step === 2;

  // Approximate local step vector (+stepX = left, +stepZ = forward)
  let stepX = -sx * 0.85;
  let stepZ = sy * 0.90;
  let ux = 0, uy = -1, name = 'overhead cleave';

  if (sx === 0 && sy === 0) {
    // Neutral 3-hit Jedi form: Right-to-Left -> Left-to-Right Return -> Rising Cyclone Finisher
    stepZ = step === 2 ? 0.95 : 0.55;
    stepX = step === 0 ? -0.18 : step === 1 ? 0.18 : 0;
    if (step === 0) { ux = 0.78; uy = -0.62; name = 'right-to-left opener'; }
    else if (step === 1) { ux = -0.82; uy = -0.56; name = 'left-to-right return'; }
    else { ux = 0.96; uy = 0.22; name = 'cyclone finisher'; }
  } else if (sx === 0 && sy > 0) {
    // Front 3-hit: Overhead Cleave -> Advancing Cross-Cut -> Leaping Forward Spin Slam
    stepZ = step === 2 ? 1.25 : 0.95;
    stepX = step === 1 ? 0.25 : 0;
    if (step === 0) { ux = 0.06; uy = -0.99; name = 'forward overhead cleave'; }
    else if (step === 1) { ux = -0.74; uy = -0.67; name = 'advancing cross-cut'; }
    else { ux = 0.12; uy = -0.99; name = 'forward spin finisher'; }
  } else if (sx === 0 && sy < 0) {
    // Back 3-hit: Retreating Rising Cut -> Low Back-Sweep -> Defensive Counter-Twirl
    stepZ = step === 2 ? -0.45 : -0.80;
    stepX = step === 1 ? -0.30 : 0;
    if (step === 0) { ux = -0.25; uy = 0.96; name = 'retreating uppercut'; }
    else if (step === 1) { ux = 0.92; uy = 0.36; name = 'defensive back-sweep'; }
    else { ux = -0.94; uy = 0.32; name = 'backstep counter-twirl'; }
  } else if (sy === 0 && sx < 0) {
    // Left 3-hit: Wide Left Sweep -> Reverse Diagonal -> Left Cyclone Finisher
    stepX = 0.95; stepZ = 0.22;
    if (step === 0) { ux = 0.98; uy = -0.14; name = 'left horizontal sweep'; }
    else if (step === 1) { ux = -0.86; uy = -0.50; name = 'left reverse diagonal'; }
    else { ux = 0.96; uy = 0.24; name = 'left cyclone finisher'; }
  } else if (sy === 0 && sx > 0) {
    // Right 3-hit: Wide Right Sweep -> Rising Under-Cut -> Right Cyclone Finisher
    stepX = -0.95; stepZ = 0.22;
    if (step === 0) { ux = -0.98; uy = -0.14; name = 'right horizontal sweep'; }
    else if (step === 1) { ux = 0.86; uy = -0.50; name = 'right reverse diagonal'; }
    else { ux = -0.96; uy = 0.24; name = 'right cyclone finisher'; }
  } else {
    // Diagonal mix (Front-Left, Front-Right, Back-Left, Back-Right): 3-hit angled step & return sequence
    const len = Math.hypot(stepX, stepZ) || 1;
    stepX /= len; stepZ /= len;
    const side = -sx; // +1 left, -1 right
    if (step === 0) {
      ux = side * 0.76; uy = -sy * 0.65;
      name = `${sy > 0 ? 'front' : 'back'}-${sx < 0 ? 'left' : 'right'} diagonal`;
    } else if (step === 1) {
      ux = -side * 0.82; uy = -sy * 0.56;
      name = `${sy > 0 ? 'advancing' : 'evasive'} return slash`;
    } else {
      ux = side * 0.95; uy = sy > 0 ? -0.30 : 0.30;
      name = `${sx < 0 ? 'left' : 'right'} vortex finisher`;
    }
  }

  return { u: new THREE.Vector3(ux, uy, 0).normalize(), name, stepX, stepZ, spinFinisher };
}

const F = new THREE.Vector3(0, 0.12, 1).normalize();
const CHEST = new THREE.Vector3(0, 1.24, 0.08);
const _off = new THREE.Vector3();

// Stance guards (Fast = agile low one-hand, Medium = classic two-hand ready, Strong = high overhead ready, Staff = wide diagonal double-blade guard!)
const IDLE: { hilt: THREE.Vector3; dir: THREE.Vector3 }[] = [
  { hilt: new THREE.Vector3(-0.24, 1.04, 0.36), dir: new THREE.Vector3(-0.18, 0.62, 0.76).normalize() },
  { hilt: new THREE.Vector3(-0.08, 1.08, 0.40), dir: new THREE.Vector3(0.24, 0.82, 0.52).normalize() },
  { hilt: new THREE.Vector3(-0.16, 1.44, 0.24), dir: new THREE.Vector3(0.24, 0.85, -0.45).normalize() },
  { hilt: new THREE.Vector3(-0.06, 1.08, 0.46), dir: new THREE.Vector3(0.76, 0.58, 0.28).normalize() },
];
// Crisp diagonal defensive Jedi guard across the chest (stable, centered, zero awkward twist)
const BLOCK = { hilt: new THREE.Vector3(-0.20, 1.18, 0.46), dir: new THREE.Vector3(0.82, 0.54, 0.18).normalize() };

/** Whip-through curve: short windup (0..0.18), explosive strike (0.18..0.72), smooth settle (0.72..1). */
function swingCurve(p: number): number {
  if (p < 0.18) {
    const t = p / 0.18;
    return -0.18 * Math.sin(t * Math.PI);
  }
  if (p < 0.74) {
    const t = (p - 0.18) / 0.56;
    return t * t * (3 - 2 * t) * 1.06;
  }
  const t = (p - 0.74) / 0.26;
  return 1.06 - 0.06 * (t * t);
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
    if (STANCES[stance]?.isStaff) {
      // Iconic Darth Maul / Jedi Academy Staff helicopter double-ended spin slash!
      const c = swingCurve(p);
      const rotDir = swing.chain % 2 === 0 ? 1 : -1;
      const sweep = swing.spinFinisher ? Math.PI * 2.35 : Math.PI * 1.85;
      const a = rotDir * (-1.45 + c * sweep);
      dir.copy(F).multiplyScalar(Math.cos(a)).addScaledVector(swing.u, Math.sin(a)).normalize();
      hilt.set(-0.04 + Math.sin(a) * 0.16, 1.12, 0.46);
      return { active: p > 0.14 && p < 0.90, twistYaw: -rotDir * (c - 0.5) * 1.25, twistPitch: 0.15 };
    }
    const c = swingCurve(p);
    // 3rd-hit finisher adds a wider, more cinematic wrap-around arc!
    const span = swing.spinFinisher ? 4.35 : 3.7;
    const s = -1.95 + c * span;
    dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
    hilt.copy(CHEST).addScaledVector(dir, 0.46).add(_off.set(-0.04, -0.05, 0.24));
    if (hilt.y < 0.62) hilt.y = 0.62;
    const twistYaw = -swing.u.x * (c - 0.48) * (swing.spinFinisher ? 1.35 : 1.08);
    const twistPitch = -swing.u.y * (c - 0.45) * 0.38 + (swing.spinFinisher ? 0.18 : 0.12);
    return { active: p > 0.18 && p < 0.80, twistYaw, twistPitch };
  }

  const idle = IDLE[stance] ?? IDLE[1];
  const b = Math.sin(breathT * 2.2) * 0.02 * (1 - blocking * 0.8);
  hilt.copy(idle.hilt).lerp(BLOCK.hilt, blocking);
  hilt.y += b;
  dir.copy(idle.dir).lerp(BLOCK.dir, blocking).normalize();
  return { active: false, twistYaw: blocking * 0.10, twistPitch: 0.04 + blocking * 0.06 };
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
