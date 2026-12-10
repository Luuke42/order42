import * as THREE from 'three';
import type { Avatar } from '../entities/avatar';

/**
 * Jedi Academy + Batman Arkham Knight + Samurai Katana inspired energy-blade combat (clean-room):
 * - Four stances: Fast / Medium / Strong / Dual-Blade Staff (cycled via Mouse Wheel / R3).
 * - Rich 8-way directional 3-hit combo sequences (27 distinct maneuvers) with diverse arcs:
 *   overhead cleaves, low crouching sweeps, iaido lunging thrusts, rising uppercuts,
 *   reverse backhand guards, 360° cyclones, and smooth martial-arts staff figure-8 sweeps.
 * - Body pose metadata (dip/crouch, lateral lean, forward commitment, spin yaw) driven into Avatar.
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
  { name: 'Fast', color: '#4fd8ff', hex: 0x4fd8ff, dur: 0.31, dmg: 28, chain: 3, recover: 0.12, moveMul: 0.92, blockBreak: 0.22, lunge: 4.6, twoHanded: false },
  { name: 'Medium', color: '#ffd84f', hex: 0xffd84f, dur: 0.42, dmg: 35, chain: 3, recover: 0.15, moveMul: 0.78, blockBreak: 0.48, lunge: 5.8, twoHanded: true },
  { name: 'Strong', color: '#ff5a4f', hex: 0xff5a4f, dur: 0.56, dmg: 52, chain: 3, recover: 0.24, moveMul: 0.56, blockBreak: 0.90, lunge: 7.2, twoHanded: true },
  // Deliberately rhythmic, fluid martial-arts staff cadence (no abrupt snaps!)
  { name: 'Dual-Blade Staff', color: '#a86cff', hex: 0xa86cff, dur: 0.52, dmg: 36, chain: 3, recover: 0.16, moveMul: 0.88, blockBreak: 0.56, lunge: 5.4, twoHanded: true, isStaff: true },
];

export type SwingKind = 'normal' | 'spin' | 'dfa' | 'dash_strike';
export type SwingArc = 'slash' | 'overhead' | 'thrust' | 'lowsweep' | 'uppercut' | 'whirlwind' | 'reverse';

export interface Swing {
  u: THREE.Vector3; // local plane direction the blade sweeps towards
  t: number;
  dur: number;
  dmg: number;
  kind: SwingKind;
  arc?: SwingArc;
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
  /** Body choreography accents applied smoothly over the swing. */
  bodyDip?: number;
  bodyLeanX?: number;
  bodyLeanZ?: number;
  bodySpinDir?: number;
}

export interface DirectionalSwingResult {
  u: THREE.Vector3;
  name: string;
  arc: SwingArc;
  stepX: number;
  stepZ: number;
  spinFinisher: boolean;
  bodyDip: number;
  bodyLeanX: number;
  bodyLeanZ: number;
  bodySpinDir: number;
}

/**
 * Jedi Academy / Ronin 8-way directional 3-hit combo table.
 * mx: +1 = right, my: +1 = forward. (Character local +X is LEFT, +Z is FORWARD.)
 * Each direction + combo step selects a visibly distinct slash arc, stance crouch/lean, and footwork vector.
 */
export function swingFromInput(mx: number, my: number, chain: number): DirectionalSwingResult {
  const sx = Math.abs(mx) > 0.25 ? Math.sign(mx) : 0; // +1 right, -1 left
  const sy = Math.abs(my) > 0.25 ? Math.sign(my) : 0; // +1 front, -1 back
  const step = ((chain % 3) + 3) % 3;
  const spinFinisher = step === 2;

  let stepX = -sx * 0.85;
  let stepZ = sy * 0.90;
  let ux = 0, uy = -1, name = 'overhead cleave';
  let arc: SwingArc = 'slash';
  let bodyDip = 0.08;
  let bodyLeanX = 0;
  let bodyLeanZ = 0.14;
  let bodySpinDir = 0;

  if (sx === 0 && sy === 0) {
    // Neutral 3-hit Ronin Katana Form: Diagonal Kesagiri -> Reverse Return Cut -> 360° Rising Cyclone
    stepZ = step === 2 ? 1.0 : 0.58;
    stepX = step === 0 ? -0.18 : step === 1 ? 0.18 : 0;
    if (step === 0) {
      ux = 0.74; uy = -0.67; name = 'kesagiri opener'; arc = 'slash';
      bodyDip = 0.10; bodyLeanX = 0.10; bodyLeanZ = 0.16;
    } else if (step === 1) {
      ux = -0.86; uy = -0.50; name = 'reverse draw-cut'; arc = 'reverse';
      bodyDip = 0.14; bodyLeanX = -0.14; bodyLeanZ = 0.18;
    } else {
      ux = 0.96; uy = 0.22; name = 'ronin cyclone finisher'; arc = 'whirlwind';
      bodyDip = 0.18; bodyLeanZ = 0.20; bodySpinDir = 1;
    }
  } else if (sx === 0 && sy > 0) {
    // Front 3-hit: High Overhead Cleave -> Lunging Iaido Thrust -> Leaping Helm-Splitter
    stepZ = step === 2 ? 1.28 : 1.02;
    stepX = step === 1 ? 0.14 : 0;
    if (step === 0) {
      ux = 0.08; uy = -0.99; name = 'overhead helm-cleave'; arc = 'overhead';
      bodyDip = -0.05; bodyLeanZ = 0.26;
    } else if (step === 1) {
      ux = -0.16; uy = -0.18; name = 'iaido piercing thrust'; arc = 'thrust';
      bodyDip = 0.22; bodyLeanZ = 0.34;
    } else {
      ux = 0.14; uy = -0.99; name = 'leaping sky-splitter'; arc = 'overhead';
      bodyDip = -0.12; bodyLeanZ = 0.30; bodySpinDir = 1;
    }
  } else if (sx === 0 && sy < 0) {
    // Back 3-hit: Retreating Rising Uppercut -> Crouching Low Back-Sweep -> Evading Reverse Twirl
    stepZ = step === 2 ? -0.52 : -0.86;
    stepX = step === 1 ? -0.26 : 0;
    if (step === 0) {
      ux = -0.22; uy = 0.97; name = 'retreating rising uppercut'; arc = 'uppercut';
      bodyDip = 0.22; bodyLeanZ = -0.16;
    } else if (step === 1) {
      ux = 0.96; uy = 0.22; name = 'crouching low back-sweep'; arc = 'lowsweep';
      bodyDip = 0.34; bodyLeanZ = -0.12;
    } else {
      ux = -0.94; uy = 0.34; name = 'backstep counter-whirl'; arc = 'whirlwind';
      bodyDip = 0.16; bodyLeanZ = -0.14; bodySpinDir = -1;
    }
  } else if (sy === 0 && sx < 0) {
    // Left 3-hit: Wide Low Left Sweep -> Rising Left Uppercut -> Left Whirlwind Cyclone
    stepX = 0.98; stepZ = 0.24;
    if (step === 0) {
      ux = 0.98; uy = -0.14; name = 'low left crescent sweep'; arc = 'lowsweep';
      bodyDip = 0.28; bodyLeanX = 0.22; bodyLeanZ = 0.10;
    } else if (step === 1) {
      ux = -0.78; uy = 0.62; name = 'left rising fang-cut'; arc = 'uppercut';
      bodyDip = 0.14; bodyLeanX = 0.18; bodyLeanZ = 0.14;
    } else {
      ux = 0.96; uy = 0.24; name = 'left tempest cyclone'; arc = 'whirlwind';
      bodyDip = 0.20; bodyLeanX = 0.16; bodySpinDir = 1;
    }
  } else if (sy === 0 && sx > 0) {
    // Right 3-hit: Wide Low Right Sweep -> Reverse Cross-Slash -> Right Whirlwind Cyclone
    stepX = -0.98; stepZ = 0.24;
    if (step === 0) {
      ux = -0.98; uy = -0.14; name = 'low right crescent sweep'; arc = 'lowsweep';
      bodyDip = 0.28; bodyLeanX = -0.22; bodyLeanZ = 0.10;
    } else if (step === 1) {
      ux = 0.80; uy = 0.60; name = 'right rising fang-cut'; arc = 'uppercut';
      bodyDip = 0.14; bodyLeanX = -0.18; bodyLeanZ = 0.14;
    } else {
      ux = -0.96; uy = 0.24; name = 'right tempest cyclone'; arc = 'whirlwind';
      bodyDip = 0.20; bodyLeanX = -0.16; bodySpinDir = -1;
    }
  } else {
    // Diagonal mix (Front-Left, Front-Right, Back-Left, Back-Right): distinct angled samurai stances
    const len = Math.hypot(stepX, stepZ) || 1;
    stepX /= len; stepZ /= len;
    const side = -sx; // +1 left, -1 right
    if (step === 0) {
      ux = side * 0.72; uy = -sy * 0.69;
      arc = sy > 0 ? 'slash' : 'reverse';
      name = `${sy > 0 ? 'advancing' : 'fading'} ${sx < 0 ? 'left' : 'right'} cleave`;
      bodyDip = sy > 0 ? 0.16 : 0.22; bodyLeanX = side * 0.20; bodyLeanZ = sy * 0.22;
    } else if (step === 1) {
      ux = -side * 0.76; uy = sy > 0 ? 0.64 : -0.64;
      arc = sy > 0 ? 'thrust' : 'lowsweep';
      name = `${sy > 0 ? 'angled lunge thrust' : 'evasive low sweep'}`;
      bodyDip = 0.26; bodyLeanX = -side * 0.16; bodyLeanZ = sy * 0.24;
    } else {
      ux = side * 0.95; uy = sy > 0 ? -0.30 : 0.30;
      arc = 'whirlwind';
      name = `${sx < 0 ? 'left' : 'right'} vortex finisher`;
      bodyDip = 0.18; bodyLeanX = side * 0.14; bodyLeanZ = sy * 0.18; bodySpinDir = side;
    }
  }

  return { u: new THREE.Vector3(ux, uy, 0).normalize(), name, arc, stepX, stepZ, spinFinisher, bodyDip, bodyLeanX, bodyLeanZ, bodySpinDir };
}

const F = new THREE.Vector3(0, 0.12, 1).normalize();
const CHEST = new THREE.Vector3(0, 1.24, 0.08);
const _off = new THREE.Vector3();
const _vAxis = new THREE.Vector3();

// Stance guards (Fast = agile katana chudan, Medium = classic two-hand ready, Strong = high jodan overhead, Staff = balanced horizontal double-blade guard so rear blade never scrapes ground!)
const IDLE: { hilt: THREE.Vector3; dir: THREE.Vector3 }[] = [
  { hilt: new THREE.Vector3(-0.24, 1.04, 0.38), dir: new THREE.Vector3(-0.18, 0.56, 0.80).normalize() },
  { hilt: new THREE.Vector3(-0.08, 1.08, 0.42), dir: new THREE.Vector3(0.24, 0.80, 0.55).normalize() },
  { hilt: new THREE.Vector3(-0.14, 1.48, 0.24), dir: new THREE.Vector3(0.22, 0.86, -0.44).normalize() },
  { hilt: new THREE.Vector3(-0.04, 1.18, 0.44), dir: new THREE.Vector3(0.96, 0.14, 0.24).normalize() },
];
// Crisp defensive Jedi guards (horizontal staff guard keeps rear blade well above the floor)
const BLOCK = { hilt: new THREE.Vector3(-0.20, 1.18, 0.46), dir: new THREE.Vector3(0.82, 0.54, 0.18).normalize() };
const BLOCK_STAFF = { hilt: new THREE.Vector3(-0.12, 1.24, 0.46), dir: new THREE.Vector3(0.94, 0.22, 0.24).normalize() };
// Iconic Fallen Order / Ronin sprint poses: lightsaber dragged sleekly behind the runner!
const SPRINT_SINGLE = { hilt: new THREE.Vector3(-0.34, 0.90, -0.14), dir: new THREE.Vector3(-0.42, 0.16, -0.89).normalize() };
const SPRINT_STAFF = { hilt: new THREE.Vector3(-0.36, 1.12, -0.06), dir: new THREE.Vector3(-0.28, 0.10, -0.95).normalize() };

/** Whip-through katana curve: coiled windup (0..0.20), decisive strike (0.20..0.72), smooth zanshin settle (0.72..1). */
function swingCurve(p: number): number {
  if (p < 0.20) {
    const t = p / 0.20;
    return -0.16 * Math.sin(t * Math.PI);
  }
  if (p < 0.72) {
    const t = (p - 0.20) / 0.52;
    return t * t * (3 - 2 * t) * 1.04;
  }
  const t = (p - 0.72) / 0.28;
  return 1.04 - 0.04 * (t * t * (3 - 2 * t));
}

/** Smooth, rhythmic quintic S-curve for Dual-Blade Staff (zero abrupt jumps at start or end!). */
function staffCurve(p: number): number {
  const s = Math.max(0, Math.min(1, p));
  return s * s * s * (s * (s * 6 - 15) + 10);
}

export interface PoseResult {
  active: boolean;
  twistYaw: number;
  twistPitch: number;
  bodyDip: number;
  bodyLeanX: number;
  bodyLeanZ: number;
  bodySpinYaw: number;
}

export function bladePose(
  swing: Swing | null,
  stance: number,
  blocking: number,
  hilt: THREE.Vector3,
  dir: THREE.Vector3,
  breathT = 0,
  sprintBlend = 0,
): PoseResult {
  if (swing) {
    const p = Math.min(1, swing.t / swing.dur);
    const bell = Math.sin(p * Math.PI); // 0 -> 1 -> 0 smooth body accent envelope
    const dip = (swing.bodyDip ?? 0.10) * bell;
    const leanX = (swing.bodyLeanX ?? 0) * bell;
    const leanZ = (swing.bodyLeanZ ?? 0.14) * bell;

    if (swing.kind === 'spin') {
      const sp = staffCurve(p);
      const a = -Math.PI * 0.55 + sp * Math.PI * 2.15;
      dir.set(Math.sin(a), -0.02, Math.cos(a)).normalize();
      hilt.set(0, 1.16, 0.08).addScaledVector(dir, 0.48);
      return { active: p > 0.10 && p < 0.92, twistYaw: Math.sin(sp * Math.PI * 2) * 0.60, twistPitch: 0.15, bodyDip: 0.16 * bell, bodyLeanX: 0, bodyLeanZ: 0.16 * bell, bodySpinYaw: sp * Math.PI * 2 };
    }
    if (swing.kind === 'dfa') {
      // Fallen Order Air Plunging Attack: raise blade high overhead while diving, then slam straight down!
      const s = -2.05 + Math.min(1, p * 1.65) * 3.45;
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
      hilt.copy(CHEST).addScaledVector(dir, 0.48).add(_off.set(0, 0.08, 0.22));
      return { active: p > 0.18, twistYaw: 0, twistPitch: -0.25 + p * 0.85, bodyDip: -0.14 * bell, bodyLeanX: 0, bodyLeanZ: 0.34 * bell, bodySpinYaw: 0 };
    }
    if (swing.kind === 'dash_strike') {
      // Fallen Order Force Dash Strike: coiled low draw -> explosive lunging thrust-cleave -> crisp follow-through!
      const c = swingCurve(p);
      const s = -1.65 + c * 3.35;
      _vAxis.set(0.76, -0.58, 0.28).normalize();
      dir.set(0.08, 0.04, 0.99).normalize().multiplyScalar(Math.cos(s)).addScaledVector(_vAxis, Math.sin(s)).normalize();
      hilt.set(-0.08, 1.04, 0.34 + 0.38 * bell).addScaledVector(dir, 0.38);
      return {
        active: p > 0.14 && p < 0.84,
        twistYaw: 0.55 - c * 1.25,
        twistPitch: 0.26 * bell,
        bodyDip: 0.24 * bell,
        bodyLeanX: -0.12 * bell,
        bodyLeanZ: 0.36 * bell,
        bodySpinYaw: 0,
      };
    }

    // ---- Dual-Blade Staff: smooth, horizontal-biased martial-arts figure-8 & sweeping polearm choreography ----
    if (STANCES[stance]?.isStaff) {
      const c = staffCurve(p);
      const rotDir = swing.chain % 2 === 0 ? 1 : -1;
      const arc = swing.arc ?? 'slash';
      const sweep = arc === 'whirlwind' ? Math.PI * 1.62 : arc === 'overhead' ? Math.PI * 1.25 : Math.PI * 1.32;
      const startA = arc === 'overhead' ? -Math.PI * 0.62 : -Math.PI * 0.58;
      const a = rotDir * (startA + c * sweep);

      // Keep vertical tilt subtle except on deliberate overhead/lowsweep so rear blade stays clear of floor!
      const yBias = arc === 'overhead' ? swing.u.y * 0.72 : arc === 'lowsweep' ? -0.34 : swing.u.y * 0.32;
      const fig8 = Math.sin(c * Math.PI * 2) * 0.14;
      _vAxis.set(swing.u.x || 0.92, yBias + fig8, 0.18 * Math.sin(c * Math.PI)).normalize();
      dir.copy(F).multiplyScalar(Math.cos(a)).addScaledVector(_vAxis, Math.sin(a)).normalize();
      if (arc !== 'lowsweep' && arc !== 'overhead') {
        dir.y = Math.max(-0.34, Math.min(0.42, dir.y));
        dir.normalize();
      }

      const yHilt = arc === 'lowsweep' ? 0.96 : arc === 'overhead' ? 1.32 : 1.18;
      const zReach = arc === 'thrust' ? 0.48 + 0.34 * bell : 0.46 + 0.10 * bell;
      hilt.set(-0.04 + Math.sin(a) * 0.18, yHilt + Math.sin(c * Math.PI) * (arc === 'overhead' ? 0.14 : -0.03), zReach);

      const spinYaw = (arc === 'whirlwind' && swing.bodySpinDir) ? swing.bodySpinDir * c * Math.PI * 2 : 0;
      return {
        active: p > 0.16 && p < 0.88,
        twistYaw: -rotDir * (c - 0.5) * 0.95,
        twistPitch: 0.12 + (arc === 'lowsweep' ? 0.16 : 0) * bell,
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: spinYaw,
      };
    }

    // ---- Single-Blade Katana / Jedi Academy 8-Directional Diverse Arcs ----
    const c = swingCurve(p);
    const arc = swing.arc ?? 'slash';

    if (arc === 'thrust') {
      // Piercing Iaido Lunging Thrust: draw hilt back to hip -> rocket blade straight forward -> smooth retract
      const thrustBell = p < 0.22 ? -(p / 0.22) * 0.18 : p < 0.68 ? Math.sin(((p - 0.22) / 0.46) * Math.PI * 0.5) : 1 - (p - 0.68) / 0.32;
      dir.set(swing.u.x * 0.16, 0.04 + swing.u.y * 0.10, 0.98).normalize();
      hilt.set(-0.18 + thrustBell * 0.14, 1.06 - thrustBell * 0.06, 0.26 + thrustBell * 0.54);
      return {
        active: p > 0.20 && p < 0.74,
        twistYaw: 0.45 - thrustBell * 0.88,
        twistPitch: 0.18 * thrustBell,
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ + 0.12 * thrustBell,
        bodySpinYaw: 0,
      };
    }

    if (arc === 'lowsweep') {
      // Deep crouching ankle/knee crescent cut (blade sweeps low and grazes floor for scorch marks!)
      const s = -1.78 + c * 3.55;
      _vAxis.set(swing.u.x, -0.22, 0).normalize();
      dir.set(0, -0.30, 0.95).normalize().multiplyScalar(Math.cos(s)).addScaledVector(_vAxis, Math.sin(s)).normalize();
      hilt.set(-0.04, 0.82, 0.16).addScaledVector(dir, 0.44);
      if (hilt.y < 0.56) hilt.y = 0.56;
      return {
        active: p > 0.18 && p < 0.82,
        twistYaw: -swing.u.x * (c - 0.48) * 1.25,
        twistPitch: 0.24 * bell,
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: 0,
      };
    }

    if (arc === 'overhead') {
      // Dramatic Jodan high-overhead downward helm-splitter (blade starts behind head, slams down!)
      const s = -2.15 + c * 3.85;
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
      hilt.set(0, 1.38 - c * 0.34, 0.12).addScaledVector(dir, 0.46);
      if (hilt.y < 0.62) hilt.y = 0.62;
      const spinYaw = swing.spinFinisher && swing.bodySpinDir ? swing.bodySpinDir * staffCurve(p) * Math.PI * 2 : 0;
      return {
        active: p > 0.20 && p < 0.80,
        twistYaw: -swing.u.x * (c - 0.5) * 0.55,
        twistPitch: -0.24 + c * 0.68,
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: spinYaw,
      };
    }

    if (arc === 'uppercut') {
      // Rising low-to-high fang uppercut launching upward
      const s = -1.85 + c * 3.65;
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
      hilt.set(-0.04, 0.92 + c * 0.42, 0.16).addScaledVector(dir, 0.46);
      return {
        active: p > 0.18 && p < 0.80,
        twistYaw: -swing.u.x * (c - 0.46) * 1.05,
        twistPitch: 0.24 - c * 0.46,
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: 0,
      };
    }

    if (arc === 'whirlwind') {
      // Full 360° cinematic samurai cyclone finisher!
      const sp = staffCurve(p);
      const sDir = swing.bodySpinDir || (swing.u.x >= 0 ? 1 : -1);
      const s = -1.95 + c * 4.25;
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
      hilt.copy(CHEST).addScaledVector(dir, 0.48).add(_off.set(-0.02, -0.04, 0.24));
      if (hilt.y < 0.62) hilt.y = 0.62;
      return {
        active: p > 0.16 && p < 0.86,
        twistYaw: -swing.u.x * (c - 0.48) * 1.15,
        twistPitch: 0.16 * bell,
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: sDir * sp * Math.PI * 2,
      };
    }

    // Default 'slash' / 'reverse' wide samurai kesagiri cut
    const span = arc === 'reverse' ? 3.85 : 3.65;
    const s = -1.90 + c * span;
    dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
    hilt.copy(CHEST).addScaledVector(dir, 0.46).add(_off.set(-0.04, -0.04, 0.24));
    if (hilt.y < 0.62) hilt.y = 0.62;
    const twistYaw = -swing.u.x * (c - 0.48) * 1.12;
    const twistPitch = -swing.u.y * (c - 0.45) * 0.36 + 0.12;
    return { active: p > 0.18 && p < 0.80, twistYaw, twistPitch, bodyDip: dip, bodyLeanX: leanX, bodyLeanZ: leanZ, bodySpinYaw: 0 };
  }

  const idle = IDLE[stance] ?? IDLE[1];
  const isStaff = !!STANCES[stance]?.isStaff;
  const blk = isStaff ? BLOCK_STAFF : BLOCK;
  const spr = isStaff ? SPRINT_STAFF : SPRINT_SINGLE;
  const sp = Math.max(0, Math.min(1, sprintBlend)) * (1 - blocking);
  const b = Math.sin(breathT * (2.2 + sp * 4.5)) * (0.02 + sp * 0.025) * (1 - blocking * 0.8);

  hilt.copy(idle.hilt).lerp(spr.hilt, sp).lerp(blk.hilt, blocking);
  hilt.y += b;
  dir.copy(idle.dir).lerp(spr.dir, sp).lerp(blk.dir, blocking).normalize();
  return {
    active: false,
    twistYaw: blocking * 0.10 - sp * 0.20,
    twistPitch: 0.04 + blocking * 0.06 + sp * 0.14,
    bodyDip: blocking * 0.06 + sp * 0.04,
    bodyLeanX: -sp * 0.05,
    bodyLeanZ: blocking * 0.04 + sp * 0.16,
    bodySpinYaw: 0,
  };
}

/** Pose the Avatar's torso & hands to hold the energy blade naturally. */
export function poseAvatarToSaber(avatar: Avatar, twoHanded: boolean, twistYaw: number, twistPitch: number) {
  avatar.twist(twistYaw, twistPitch, 0);
  const hilt = avatar.saber.hiltLocal;
  avatar.reach('R', hilt, 1);
  if (twoHanded) {
    const lowerGrip = _off.copy(hilt).addScaledVector(avatar.saber.dirLocal, -0.16);
    avatar.reach('L', lowerGrip, 0.95);
  }
}
