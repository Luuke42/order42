import * as THREE from 'three';
import type { BladeConfigId } from '../core/saberConfig';
import type { Avatar } from '../entities/avatar';

/**
 * 4 Physical Weapon Forms x 4 Stances Counter Combat System:
 * - 0 [1]: MEDIUM (Single Blade, Form II Makashi)     -- Balanced duelist form vs. Single-Blade Duelists
 * - 1 [2]: FAST   (Shoto Blade, Form III Soresu)       -- Fast speed-blade vs. Single Blasters & Scouts
 * - 2 [3]: DOUBLE (Double-Blade Staff, Form IV-V)      -- Twin blades & cyclones vs. Blaster Swarms & B1 Droids
 * - 3 [4]: HEAVY  (Crossguard Greatsaber, Form VII)    -- Heavy greatsaber vs. Heavy Armor, AT-ST, B2 & 2-Blade Bosses
 *
 * Full-body animation channels (dip, lateral lean, forward lunge, spin yaw, Typhoon Kick leg extension,
 * wide swordsmanship lunge stride, and Zanshin blade-flick follow-through) drive Avatar & MaceWinduSkin.
 */
export type StanceId = 0 | 1 | 2 | 3;
export type AttackWeight = 'light' | 'heavy';

export interface Stance {
  id: StanceId;
  name: string;
  short: string;
  form: string;
  weaponForm: BladeConfigId;
  counterLabel: string;
  counterDesc: string;
  color: string;
  hex: number;
  dur: number;
  dmg: number;
  chain: number;
  heavyChain: number;
  recover: number;
  moveMul: number;
  staggerDmg: number;
  heavyStaggerDmg: number;
  lunge: number;
  twoHanded: boolean;
  swingPitch: number;
  isVaapad?: boolean;
}

export const STANCES: Stance[] = [
  {
    id: 0,
    name: 'Medium Stance',
    short: 'MEDIUM',
    form: 'Single Blade // Form II',
    weaponForm: 'single',
    counterLabel: '1-BLADE',
    counterDesc: 'Single-Blade Duelists',
    color: '#e8c468',
    hex: 0xe8c468,
    dur: 0.44,
    dmg: 34,
    chain: 5,
    heavyChain: 5,
    recover: 0.20,
    moveMul: 0.72,
    staggerDmg: 26,
    heavyStaggerDmg: 42,
    lunge: 4.1,
    twoHanded: true,
    swingPitch: 1.00,
  },
  {
    id: 1,
    name: 'Fast Stance',
    short: 'FAST',
    form: 'Shoto Blade // Form III',
    weaponForm: 'shoto',
    counterLabel: '1 BLASTER',
    counterDesc: 'Single Blasters & Scouts',
    color: '#56d8ff',
    hex: 0x56d8ff,
    dur: 0.31,
    dmg: 24,
    chain: 5,
    heavyChain: 5,
    recover: 0.14,
    moveMul: 0.84,
    staggerDmg: 22,
    heavyStaggerDmg: 34,
    lunge: 3.9,
    twoHanded: false,
    swingPitch: 1.26,
  },
  {
    id: 2,
    name: 'Double Stance',
    short: 'DOUBLE',
    form: 'Double-Blade Staff // Form IV',
    weaponForm: 'staff',
    counterLabel: 'SWARM',
    counterDesc: 'Blaster Swarms & B1 Droids',
    color: '#66f0a8',
    hex: 0x66f0a8,
    dur: 0.46,
    dmg: 30,
    chain: 5,
    heavyChain: 5,
    recover: 0.21,
    moveMul: 0.74,
    staggerDmg: 28,
    heavyStaggerDmg: 46,
    lunge: 4.2,
    twoHanded: true,
    swingPitch: 1.12,
  },
  {
    id: 3,
    name: 'Heavy Stance',
    short: 'HEAVY',
    form: 'Crossguard // Form VII',
    weaponForm: 'crossguard',
    counterLabel: 'BRUTE/2B',
    counterDesc: 'Heavy Armor, AT-ST & 2-Blade',
    color: '#c870ff',
    hex: 0xc870ff,
    dur: 0.64,
    dmg: 62,
    chain: 5,
    heavyChain: 5,
    recover: 0.28,
    moveMul: 0.58,
    staggerDmg: 44,
    heavyStaggerDmg: 72,
    lunge: 4.6,
    twoHanded: true,
    swingPitch: 0.76,
    isVaapad: true,
  },
];

export type SwingKind =
  | 'normal'
  | 'heavy'
  | 'spin'
  | 'dfa'
  | 'dash_strike'
  | 'riposte'
  | 'dodge_counter'
  | 'heavenly_strike';

export type SwingArc =
  | 'slash'
  | 'overhead'
  | 'thrust'
  | 'lowsweep'
  | 'uppercut'
  | 'whirlwind'
  | 'reverse'
  | 'kick_cleave'
  | 'iaido_dash'
  | 'flurry';

export interface Swing {
  u: THREE.Vector3; // local plane direction the blade sweeps towards
  t: number;
  dur: number;
  dmg: number;
  staggerDmg: number;
  stanceId: number;
  kind: SwingKind;
  arc?: SwingArc;
  weight?: AttackWeight;
  unblockable?: boolean;
  /** True on Wind Stance heavy wind-up (auto-parries double-blade strikes!). */
  windAutoParry?: boolean;
  /** True on Moon Stance heavy whirlwind / AoE sweeps that cleave nearby groups. */
  aoeRadius?: number;
  hit: Set<object>;
  chain: number;
  name: string;
  lungeDone: boolean;
  whooshed: boolean;
  /** Directional footwork step impulse in character local space (+stepX = left, +stepZ = forward). */
  stepX?: number;
  stepZ?: number;
  /** True on combo finisher hit. */
  spinFinisher?: boolean;
  /** True on a 5-hit combo finisher when Light & Heavy attacks were mixed. */
  mixedFinisher?: boolean;
  /** Full-body choreography accents applied smoothly over the swing. */
  bodyDip?: number;
  bodyLeanX?: number;
  bodyLeanZ?: number;
  bodySpinDir?: number;
  kickSide?: 'L' | 'R' | null;
  lungeStride?: number;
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
  kickSide?: 'L' | 'R' | null;
  lungeStride?: number;
  aoeRadius?: number;
}

/**
 * Ghost of Tsushima 4-Stance Light & Heavy Choreography Table.
 * Character local +X = LEFT, +Z = FORWARD.
 */
export function swingForStance(
  stanceId: number,
  weight: AttackWeight,
  chain: number,
): DirectionalSwingResult {
  const s = ((stanceId % 4) + 4) % 4;
  const isHeavy = weight === 'heavy';
  const step = ((chain % 5) + 5) % 5;

  // ---- 0: MEDIUM STANCE (Single Blade -- Form II Makashi) ----
  if (s === 0) {
    if (isHeavy) {
      if (step === 0) {
        return {
          u: new THREE.Vector3(0.14, -0.06, 0).normalize(),
          name: 'makashi piercing thrust I',
          arc: 'thrust',
          stepX: -0.10,
          stepZ: 1.15,
          spinFinisher: false,
          bodyDip: 0.18,
          bodyLeanX: -0.08,
          bodyLeanZ: 0.30,
          bodySpinDir: 0,
          lungeStride: 0.90,
        };
      }
      if (step === 1) {
        return {
          u: new THREE.Vector3(-0.88, 0.46, 0).normalize(),
          name: 'makashi cross-rend',
          arc: 'reverse',
          stepX: 0.22,
          stepZ: 1.05,
          spinFinisher: false,
          bodyDip: 0.18,
          bodyLeanX: 0.12,
          bodyLeanZ: 0.28,
          bodySpinDir: 0,
          lungeStride: 0.80,
        };
      }
      if (step === 2) {
        return {
          u: new THREE.Vector3(0.18, 0.08, 0).normalize(),
          name: 'makashi piercing thrust II',
          arc: 'thrust',
          stepX: -0.12,
          stepZ: 1.24,
          spinFinisher: false,
          bodyDip: 0.22,
          bodyLeanX: -0.10,
          bodyLeanZ: 0.34,
          bodySpinDir: 0,
          lungeStride: 0.96,
        };
      }
      if (step === 3) {
        return {
          u: new THREE.Vector3(-0.94, -0.34, 0).normalize(),
          name: 'makashi crescent cleave',
          arc: 'whirlwind',
          stepX: 0,
          stepZ: 1.14,
          spinFinisher: false,
          bodyDip: 0.22,
          bodyLeanX: -0.14,
          bodyLeanZ: 0.30,
          bodySpinDir: -1,
          lungeStride: 0.85,
        };
      }
      return {
        u: new THREE.Vector3(0.08, -0.14, 0).normalize(),
        name: 'makashi shatterpoint impale',
        arc: 'thrust',
        stepX: 0,
        stepZ: 1.55,
        spinFinisher: true,
        bodyDip: 0.26,
        bodyLeanX: 0,
        bodyLeanZ: 0.40,
        bodySpinDir: 0,
        lungeStride: 1.0,
        aoeRadius: 2.4,
      };
    }
    // Medium Light 5-hit: draw-cut -> reverse flick -> rising riposte -> low sweep -> spinning helm-cleave
    if (step === 0) {
      return {
        u: new THREE.Vector3(0.84, -0.54, 0).normalize(),
        name: 'makashi draw-cut',
        arc: 'slash',
        stepX: -0.18,
        stepZ: 0.82,
        spinFinisher: false,
        bodyDip: 0.14,
        bodyLeanX: 0.10,
        bodyLeanZ: 0.20,
        bodySpinDir: 0,
        lungeStride: 0.55,
      };
    }
    if (step === 1) {
      return {
        u: new THREE.Vector3(-0.92, -0.38, 0).normalize(),
        name: 'makashi reverse flick',
        arc: 'reverse',
        stepX: 0.22,
        stepZ: 0.86,
        spinFinisher: false,
        bodyDip: 0.16,
        bodyLeanX: -0.12,
        bodyLeanZ: 0.22,
        bodySpinDir: 0,
        lungeStride: 0.62,
      };
    }
    if (step === 2) {
      return {
        u: new THREE.Vector3(0.74, 0.67, 0).normalize(),
        name: 'makashi rising riposte',
        arc: 'uppercut',
        stepX: -0.20,
        stepZ: 0.92,
        spinFinisher: false,
        bodyDip: 0.18,
        bodyLeanX: 0.12,
        bodyLeanZ: 0.24,
        bodySpinDir: 0,
        lungeStride: 0.68,
      };
    }
    if (step === 3) {
      return {
        u: new THREE.Vector3(-0.96, -0.26, 0).normalize(),
        name: 'makashi low sweep',
        arc: 'lowsweep',
        stepX: 0.24,
        stepZ: 0.90,
        spinFinisher: false,
        bodyDip: 0.24,
        bodyLeanX: -0.14,
        bodyLeanZ: 0.22,
        bodySpinDir: 0,
        lungeStride: 0.72,
      };
    }
    return {
      u: new THREE.Vector3(0.24, -0.97, 0).normalize(),
      name: 'makashi spinning helm-cleave',
      arc: 'overhead',
      stepX: 0,
      stepZ: 1.18,
      spinFinisher: true,
      bodyDip: 0.22,
      bodyLeanX: 0.06,
      bodyLeanZ: 0.32,
      bodySpinDir: 1,
      lungeStride: 0.92,
    };
  }

  // ---- 1: FAST STANCE (Shoto Blade -- Form III Soresu) ----
  if (s === 1) {
    if (isHeavy) {
      // Flowing Surging Flurry 5-hit: 3 rapid waves -> undertow sweep -> crest finisher
      if (step < 3) {
        const dirs: [number, number, string][] = [
          [0.88, -0.46, 'surging wave I'],
          [-0.90, 0.44, 'surging wave II'],
          [0.94, 0.34, 'surging wave III'],
        ];
        const [ux, uy, name] = dirs[step];
        return {
          u: new THREE.Vector3(ux, uy, 0).normalize(),
          name,
          arc: 'flurry',
          stepX: step % 2 === 0 ? -0.26 : 0.26,
          stepZ: 0.86 + step * 0.06,
          spinFinisher: false,
          bodyDip: 0.14 + (step % 2) * 0.06,
          bodyLeanX: step % 2 === 0 ? 0.14 : -0.14,
          bodyLeanZ: 0.24,
          bodySpinDir: 0,
          lungeStride: 0.56 + step * 0.1,
        };
      }
      if (step === 3) {
        return {
          u: new THREE.Vector3(-0.96, -0.28, 0).normalize(),
          name: 'surging undertow sweep',
          arc: 'lowsweep',
          stepX: 0.28,
          stepZ: 0.98,
          spinFinisher: false,
          bodyDip: 0.24,
          bodyLeanX: -0.16,
          bodyLeanZ: 0.26,
          bodySpinDir: 0,
          lungeStride: 0.76,
        };
      }
      return {
        u: new THREE.Vector3(0.32, -0.95, 0).normalize(),
        name: 'surging crest finisher',
        arc: 'overhead',
        stepX: 0,
        stepZ: 1.24,
        spinFinisher: true,
        bodyDip: 0.22,
        bodyLeanX: 0,
        bodyLeanZ: 0.32,
        bodySpinDir: 1,
        lungeStride: 0.94,
      };
    }
    // Fast Light 5-hit: snap-cut I -> rising flash -> darting thrust -> low whip-sweep -> whirlwind flourish
    if (step === 0) {
      return {
        u: new THREE.Vector3(0.92, -0.38, 0).normalize(),
        name: 'shoto snap-cut I',
        arc: 'slash',
        stepX: -0.22,
        stepZ: 0.76,
        spinFinisher: false,
        bodyDip: 0.12,
        bodyLeanX: 0.12,
        bodyLeanZ: 0.18,
        bodySpinDir: 0,
        lungeStride: 0.46,
      };
    }
    if (step === 1) {
      return {
        u: new THREE.Vector3(-0.82, 0.56, 0).normalize(),
        name: 'shoto rising flash',
        arc: 'uppercut',
        stepX: 0.22,
        stepZ: 0.78,
        spinFinisher: false,
        bodyDip: 0.12,
        bodyLeanX: -0.12,
        bodyLeanZ: 0.18,
        bodySpinDir: 0,
        lungeStride: 0.50,
      };
    }
    if (step === 2) {
      return {
        u: new THREE.Vector3(0.16, 0.08, 0).normalize(),
        name: 'shoto darting thrust',
        arc: 'thrust',
        stepX: -0.14,
        stepZ: 0.94,
        spinFinisher: false,
        bodyDip: 0.16,
        bodyLeanX: 0.08,
        bodyLeanZ: 0.24,
        bodySpinDir: 0,
        lungeStride: 0.70,
      };
    }
    if (step === 3) {
      return {
        u: new THREE.Vector3(-0.96, -0.26, 0).normalize(),
        name: 'shoto low whip-sweep',
        arc: 'lowsweep',
        stepX: 0.24,
        stepZ: 0.80,
        spinFinisher: false,
        bodyDip: 0.22,
        bodyLeanX: -0.14,
        bodyLeanZ: 0.20,
        bodySpinDir: 0,
        lungeStride: 0.56,
      };
    }
    return {
      u: new THREE.Vector3(0.90, -0.44, 0).normalize(),
      name: 'shoto whirlwind flourish',
      arc: 'whirlwind',
      stepX: 0,
      stepZ: 1.02,
      spinFinisher: true,
      bodyDip: 0.18,
      bodyLeanX: 0.10,
      bodyLeanZ: 0.26,
      bodySpinDir: 1,
      lungeStride: 0.78,
    };
  }

  // ---- 2: DOUBLE STANCE (Double-Blade Staff -- Crowd Control Whirlwinds) ----
  if (s === 2) {
    if (isHeavy) {
      // Twin-Blade Heavy 5-hit: cyclone I -> reverse tornado -> polearm lunge -> low tempest rotor -> vortex finisher
      if (step === 0) {
        return {
          u: new THREE.Vector3(0.96, -0.26, 0).normalize(),
          name: 'staff cyclone I',
          arc: 'whirlwind',
          stepX: 0,
          stepZ: 0.98,
          spinFinisher: false,
          bodyDip: 0.18,
          bodyLeanX: 0.14,
          bodyLeanZ: 0.22,
          bodySpinDir: 1,
          aoeRadius: 3.6,
        };
      }
      if (step === 1) {
        return {
          u: new THREE.Vector3(-0.96, 0.24, 0).normalize(),
          name: 'staff reverse tornado',
          arc: 'whirlwind',
          stepX: 0,
          stepZ: 1.06,
          spinFinisher: false,
          bodyDip: 0.20,
          bodyLeanX: -0.16,
          bodyLeanZ: 0.24,
          bodySpinDir: -1,
          kickSide: 'L',
          aoeRadius: 3.8,
        };
      }
      if (step === 2) {
        return {
          u: new THREE.Vector3(0.18, 0.12, 0).normalize(),
          name: 'staff polearm lunge',
          arc: 'thrust',
          stepX: -0.10,
          stepZ: 1.24,
          spinFinisher: false,
          bodyDip: 0.20,
          bodyLeanX: 0.08,
          bodyLeanZ: 0.30,
          bodySpinDir: 0,
          lungeStride: 0.94,
          aoeRadius: 3.0,
        };
      }
      if (step === 3) {
        return {
          u: new THREE.Vector3(-0.98, -0.20, 0).normalize(),
          name: 'staff low tempest rotor',
          arc: 'lowsweep',
          stepX: 0,
          stepZ: 1.08,
          spinFinisher: false,
          bodyDip: 0.26,
          bodyLeanX: -0.16,
          bodyLeanZ: 0.24,
          bodySpinDir: -1,
          lungeStride: 0.78,
          aoeRadius: 3.8,
        };
      }
      return {
        u: new THREE.Vector3(0.92, -0.34, 0).normalize(),
        name: 'staff vortex finisher',
        arc: 'whirlwind',
        stepX: 0,
        stepZ: 1.28,
        spinFinisher: true,
        bodyDip: 0.22,
        bodyLeanX: 0,
        bodyLeanZ: 0.32,
        bodySpinDir: 1,
        lungeStride: 0.96,
        aoeRadius: 4.3,
      };
    }
    // Double Staff Light 5-hit: rising twin-cut -> low rotor sweep -> figure-8 cross -> reverse vault-cut -> spinning cleave
    if (step === 0) {
      return {
        u: new THREE.Vector3(0.94, 0.32, 0).normalize(),
        name: 'staff rising twin-cut',
        arc: 'uppercut',
        stepX: -0.26,
        stepZ: 0.90,
        spinFinisher: false,
        bodyDip: 0.16,
        bodyLeanX: 0.16,
        bodyLeanZ: 0.20,
        bodySpinDir: 0,
      };
    }
    if (step === 1) {
      return {
        u: new THREE.Vector3(-0.98, -0.18, 0).normalize(),
        name: 'staff low rotor sweep',
        arc: 'lowsweep',
        stepX: 0.30,
        stepZ: 0.84,
        spinFinisher: false,
        bodyDip: 0.26,
        bodyLeanX: -0.18,
        bodyLeanZ: 0.16,
        bodySpinDir: 0,
      };
    }
    if (step === 2) {
      return {
        u: new THREE.Vector3(0.90, -0.42, 0).normalize(),
        name: 'staff figure-8 cross',
        arc: 'flurry',
        stepX: -0.22,
        stepZ: 0.92,
        spinFinisher: false,
        bodyDip: 0.18,
        bodyLeanX: 0.14,
        bodyLeanZ: 0.22,
        bodySpinDir: 0,
        aoeRadius: 2.6,
      };
    }
    if (step === 3) {
      return {
        u: new THREE.Vector3(-0.88, 0.46, 0).normalize(),
        name: 'staff reverse vault-cut',
        arc: 'reverse',
        stepX: 0.26,
        stepZ: 0.94,
        spinFinisher: false,
        bodyDip: 0.20,
        bodyLeanX: -0.16,
        bodyLeanZ: 0.22,
        bodySpinDir: 0,
        aoeRadius: 2.8,
      };
    }
    return {
      u: new THREE.Vector3(0.92, -0.38, 0).normalize(),
      name: 'staff spinning cleave',
      arc: 'whirlwind',
      stepX: 0,
      stepZ: 1.12,
      spinFinisher: true,
      bodyDip: 0.18,
      bodyLeanX: 0.12,
      bodyLeanZ: 0.26,
      bodySpinDir: 1,
      aoeRadius: 3.4,
    };
  }

  // ---- 3: HEAVY STANCE (Crossguard Greatsaber -- Form VII Vaapad-Djem So) ----
  if (isHeavy) {
    // Typhoon Guard Kick -> Crescent Cleave -> Broadside Sweep -> Pommel-Drive Thrust -> Earthshaker Slam
    if (step === 0) {
      return {
        u: new THREE.Vector3(0.95, 0.28, 0).normalize(),
        name: 'crossguard typhoon kick',
        arc: 'kick_cleave',
        stepX: -0.14,
        stepZ: 1.24,
        spinFinisher: false,
        bodyDip: 0.10,
        bodyLeanX: 0.24,
        bodyLeanZ: -0.10,
        bodySpinDir: 0,
        kickSide: 'R',
        lungeStride: 0.44,
      };
    }
    if (step === 1) {
      return {
        u: new THREE.Vector3(-0.86, 0.50, 0).normalize(),
        name: 'crossguard crescent cleave',
        arc: 'uppercut',
        stepX: 0.32,
        stepZ: 1.08,
        spinFinisher: false,
        bodyDip: 0.22,
        bodyLeanX: -0.18,
        bodyLeanZ: 0.28,
        bodySpinDir: 0,
        lungeStride: 0.84,
      };
    }
    if (step === 2) {
      return {
        u: new THREE.Vector3(0.96, -0.26, 0).normalize(),
        name: 'crossguard broadside sweep',
        arc: 'whirlwind',
        stepX: 0,
        stepZ: 1.16,
        spinFinisher: false,
        bodyDip: 0.22,
        bodyLeanX: 0.16,
        bodyLeanZ: 0.30,
        bodySpinDir: 1,
        lungeStride: 0.88,
        aoeRadius: 3.1,
      };
    }
    if (step === 3) {
      return {
        u: new THREE.Vector3(-0.14, -0.10, 0).normalize(),
        name: 'crossguard pommel-drive thrust',
        arc: 'thrust',
        stepX: 0.12,
        stepZ: 1.32,
        spinFinisher: false,
        bodyDip: 0.24,
        bodyLeanX: -0.10,
        bodyLeanZ: 0.34,
        bodySpinDir: 0,
        lungeStride: 0.98,
      };
    }
    return {
      u: new THREE.Vector3(0.14, -0.99, 0).normalize(),
      name: 'crossguard earthshaker slam',
      arc: 'overhead',
      stepX: 0,
      stepZ: 1.44,
      spinFinisher: true,
      bodyDip: 0.26,
      bodyLeanX: 0,
      bodyLeanZ: 0.40,
      bodySpinDir: 1,
      lungeStride: 1.0,
      aoeRadius: 3.6,
    };
  }
  // Heavy Crossguard Light 5-hit: cross-cut -> broad rend -> rising cleave -> sweeping shatter -> overhead smash
  if (step === 0) {
    return {
      u: new THREE.Vector3(0.76, -0.65, 0).normalize(),
      name: 'crossguard heavy cross-cut',
      arc: 'slash',
      stepX: -0.20,
      stepZ: 0.96,
      spinFinisher: false,
      bodyDip: 0.18,
      bodyLeanX: 0.14,
      bodyLeanZ: 0.26,
      bodySpinDir: 0,
      lungeStride: 0.68,
    };
  }
  if (step === 1) {
    return {
      u: new THREE.Vector3(-0.88, -0.46, 0).normalize(),
      name: 'crossguard broad rend',
      arc: 'reverse',
      stepX: 0.22,
      stepZ: 1.00,
      spinFinisher: false,
      bodyDip: 0.22,
      bodyLeanX: -0.16,
      bodyLeanZ: 0.28,
      bodySpinDir: 0,
      lungeStride: 0.74,
    };
  }
  if (step === 2) {
    return {
      u: new THREE.Vector3(0.78, 0.62, 0).normalize(),
      name: 'crossguard rising cleave',
      arc: 'uppercut',
      stepX: -0.20,
      stepZ: 1.06,
      spinFinisher: false,
      bodyDip: 0.20,
      bodyLeanX: 0.14,
      bodyLeanZ: 0.28,
      bodySpinDir: 0,
      lungeStride: 0.78,
    };
  }
  if (step === 3) {
    return {
      u: new THREE.Vector3(-0.96, -0.28, 0).normalize(),
      name: 'crossguard sweeping shatter',
      arc: 'lowsweep',
      stepX: 0.24,
      stepZ: 1.08,
      spinFinisher: false,
      bodyDip: 0.26,
      bodyLeanX: -0.16,
      bodyLeanZ: 0.30,
      bodySpinDir: 0,
      lungeStride: 0.82,
      aoeRadius: 2.5,
    };
  }
  return {
    u: new THREE.Vector3(0.12, -0.99, 0).normalize(),
    name: 'crossguard overhead smash',
    arc: 'overhead',
    stepX: 0,
    stepZ: 1.26,
    spinFinisher: true,
    bodyDip: 0.22,
    bodyLeanX: 0,
    bodyLeanZ: 0.36,
    bodySpinDir: 0,
    lungeStride: 0.94,
    aoeRadius: 2.8,
  };
}

/**
 * Jedi Academy / Ronin 8-way directional 3-hit combo helper (retained for AI duelists & aerial fallback).
 */
export function swingFromInput(mx: number, my: number, chain: number): DirectionalSwingResult {
  const sx = Math.abs(mx) > 0.25 ? Math.sign(mx) : 0;
  const sy = Math.abs(my) > 0.25 ? Math.sign(my) : 0;
  const step = ((chain % 3) + 3) % 3;
  const spinFinisher = step === 2;

  if (sx === 0 && sy > 0) {
    return {
      u: new THREE.Vector3(step === 1 ? -0.16 : 0.12, step === 1 ? -0.18 : -0.99, 0).normalize(),
      name: step === 1 ? 'iaido thrust' : 'overhead helm-cleave',
      arc: step === 1 ? 'thrust' : 'overhead',
      stepX: 0,
      stepZ: 1.05,
      spinFinisher,
      bodyDip: 0.16,
      bodyLeanX: 0,
      bodyLeanZ: 0.26,
      bodySpinDir: spinFinisher ? 1 : 0,
    };
  }
  if (sx !== 0) {
    const side = -sx;
    return {
      u: new THREE.Vector3(side * 0.92, step === 1 ? 0.38 : -0.34, 0).normalize(),
      name: step === 1 ? 'rising fang-cut' : 'crescent cleave',
      arc: step === 1 ? 'uppercut' : step === 2 ? 'whirlwind' : 'slash',
      stepX: side * 0.52,
      stepZ: 0.65,
      spinFinisher,
      bodyDip: 0.18,
      bodyLeanX: side * 0.16,
      bodyLeanZ: 0.18,
      bodySpinDir: spinFinisher ? side : 0,
    };
  }
  return swingForStance(0, 'light', step);
}

const F = new THREE.Vector3(0, 0.12, 1).normalize();
const CHEST = new THREE.Vector3(0, 1.24, 0.08);
const _off = new THREE.Vector3();
const _vAxis = new THREE.Vector3();
const _footTmp = new THREE.Vector3();
const _kneeTmp = new THREE.Vector3();

// Distinct Ghost of Tsushima 4-Stance Idle Poses (character local +X = LEFT, -X = RIGHT, +Z = FORWARD)
interface StanceIdlePose {
  hilt: THREE.Vector3;
  dir: THREE.Vector3;
  twistYaw: number;
  twistPitch: number;
  bodyDip: number;
  bodyLeanX: number;
  bodyLeanZ: number;
  twoHanded: boolean;
}

const STANCE_IDLE: StanceIdlePose[] = [
  // 0: MEDIUM (Single Blade Chudan low kamae: wide grounded crouch, hilt at solar plexus, tip toward enemy throat)
  {
    hilt: new THREE.Vector3(-0.08, 1.02, 0.44),
    dir: new THREE.Vector3(0.08, 0.42, 0.90).normalize(),
    twistYaw: 0.28,
    twistPitch: 0.08,
    bodyDip: 0.15,
    bodyLeanX: 0.04,
    bodyLeanZ: 0.06,
    twoHanded: true,
  },
  // 1: FAST (Shoto compact one-handed Soresu guard: quick forward parry angle, open left balance hand)
  {
    hilt: new THREE.Vector3(-0.28, 1.18, 0.40),
    dir: new THREE.Vector3(-0.18, 0.62, 0.76).normalize(),
    twistYaw: -0.34,
    twistPitch: 0.02,
    bodyDip: 0.12,
    bodyLeanX: -0.07,
    bodyLeanZ: 0.03,
    twoHanded: false,
  },
  // 2: DOUBLE (Double-Blade Staff low across-body horizontal balance guard)
  {
    hilt: new THREE.Vector3(0.14, 0.96, 0.48),
    dir: new THREE.Vector3(0.84, -0.28, 0.46).normalize(),
    twistYaw: 0.32,
    twistPitch: 0.10,
    bodyDip: 0.17,
    bodyLeanX: 0.08,
    bodyLeanZ: 0.11,
    twoHanded: true,
  },
  // 3: HEAVY (Vaapad / Crossguard deep aggressive shoulder guard: heavy two-hand hilt coiled over right shoulder)
  {
    hilt: new THREE.Vector3(-0.38, 1.44, 0.16),
    dir: new THREE.Vector3(0.54, 0.56, -0.63).normalize(),
    twistYaw: -0.38,
    twistPitch: 0.10,
    bodyDip: 0.18,
    bodyLeanX: -0.09,
    bodyLeanZ: 0.09,
    twoHanded: true,
  },
];

// Dual-Blade Staff subtle idle blend per stance (preserves clear stance silhouette while preventing rear-blade clipping)
const STAFF_IDLE: StanceIdlePose[] = [
  { hilt: new THREE.Vector3(-0.04, 1.14, 0.46), dir: new THREE.Vector3(0.90, 0.22, 0.38).normalize(), twistYaw: 0.16, twistPitch: 0.05, bodyDip: 0.06, bodyLeanX: 0.02, bodyLeanZ: 0.06, twoHanded: true },
  { hilt: new THREE.Vector3(-0.14, 1.32, 0.38), dir: new THREE.Vector3(0.68, 0.68, 0.26).normalize(), twistYaw: -0.18, twistPitch: 0.03, bodyDip: 0.04, bodyLeanX: -0.04, bodyLeanZ: 0.04, twoHanded: true },
  { hilt: new THREE.Vector3(0.14, 1.00, 0.46), dir: new THREE.Vector3(0.84, -0.34, 0.42).normalize(), twistYaw: 0.26, twistPitch: 0.09, bodyDip: 0.14, bodyLeanX: 0.06, bodyLeanZ: 0.08, twoHanded: true },
  { hilt: new THREE.Vector3(-0.12, 1.28, 0.42), dir: new THREE.Vector3(0.95, 0.12, -0.28).normalize(), twistYaw: -0.24, twistPitch: 0.10, bodyDip: 0.10, bodyLeanX: -0.05, bodyLeanZ: 0.13, twoHanded: true },
];

const BLOCK_SINGLE = { hilt: new THREE.Vector3(-0.18, 1.28, 0.36), dir: new THREE.Vector3(0.76, 0.56, 0.32).normalize() };
const BLOCK_WATER = { hilt: new THREE.Vector3(-0.06, 1.24, 0.50), dir: new THREE.Vector3(0.32, 0.88, 0.35).normalize() };
const BLOCK_MOON = { hilt: new THREE.Vector3(-0.18, 1.28, 0.48), dir: new THREE.Vector3(0.92, 0.24, 0.30).normalize() };
const BLOCK_STAFF = { hilt: new THREE.Vector3(-0.10, 1.24, 0.48), dir: new THREE.Vector3(0.94, 0.22, 0.24).normalize() };

// Iconic Ronin jog & sprint poses: lightsaber carried sleekly one-handed low & trailing behind the runner
const JOG_SINGLE = { hilt: new THREE.Vector3(-0.42, 0.90, -0.02), dir: new THREE.Vector3(-0.64, 0.08, -0.76).normalize() };
const SPRINT_SINGLE = { hilt: new THREE.Vector3(-0.46, 0.86, -0.10), dir: new THREE.Vector3(-0.70, 0.06, -0.71).normalize() };
const SPRINT_STAFF = { hilt: new THREE.Vector3(-0.36, 1.08, -0.08), dir: new THREE.Vector3(-0.28, 0.04, -0.96).normalize() };

/** Crisp katana curve: coiled windup (0..0.22), explosive strike (0.22..0.70), planted Zanshin settle (0.70..1). */
interface MartialProfile {
  hipProg: number;
  chestProg: number;
  bladeProg: number;
  drop: number;
  lunge: number;
  spineRoll: number;
  leanFwd: number;
  active: boolean;
}

const _martialProf: MartialProfile = {
  hipProg: 0,
  chestProg: 0,
  bladeProg: 0,
  drop: 0,
  lunge: 0,
  spineRoll: 0,
  leanFwd: 0,
  active: false,
};

function swingPhaseScalar(t01: number, windEnd: number, strikeEnd: number, coilDepth: number, overshoot: number): number {
  const p = Math.max(0, Math.min(1, t01));
  if (p < windEnd) {
    const u = p / windEnd;
    const ease = 1 - Math.pow(1 - u, 2.2);
    return -coilDepth * ease;
  }
  if (p < strikeEnd) {
    const u = (p - windEnd) / (strikeEnd - windEnd);
    const snap = 1 - Math.pow(1 - u, 2.65);
    return -coilDepth * (1 - snap) + (1 + overshoot) * snap;
  }
  const u = (p - strikeEnd) / Math.max(0.001, 1 - strikeEnd);
  const settle = u * u * (3 - 2 * u);
  return 1 + overshoot * (1 - settle);
}

/**
 * Ghost of Tsushima kinetic-chain sampler (zero heap allocation):
 * 1) Coiled anticipation (weight settles onto rear foot, knees load)
 * 2) Front-loaded whip (hips lead -> chest follows -> blade snaps)
 * 3) Planted Zanshin hold & damped absorb
 */
function martialSwingProfile(p: number, isHeavy: boolean, isStaff: boolean): MartialProfile {
  const pp = Math.max(0, Math.min(1, p));
  const windEnd = isHeavy ? 0.32 : isStaff ? 0.20 : 0.24;
  const strikeEnd = isHeavy ? 0.62 : isStaff ? 0.60 : 0.58;
  const coil = isHeavy ? 0.34 : isStaff ? 0.16 : 0.24;

  // Hips initiate ~18% earlier than chest and ~28% earlier than blade
  _martialProf.hipProg = swingPhaseScalar(pp, windEnd * 0.80, strikeEnd * 0.86, coil * 0.85, 0.04);
  _martialProf.chestProg = swingPhaseScalar(pp, windEnd * 0.92, strikeEnd * 0.94, coil * 0.95, 0.06);
  _martialProf.bladeProg = swingPhaseScalar(pp, windEnd, strikeEnd, coil, isHeavy ? 0.09 : 0.07);

  if (pp < windEnd) {
    const u = pp / windEnd;
    _martialProf.drop = 0.45 * Math.sin(u * Math.PI * 0.5);
    _martialProf.lunge = 0;
    _martialProf.leanFwd = -0.36 * u;
  } else if (pp < strikeEnd) {
    const u = (pp - windEnd) / (strikeEnd - windEnd);
    const s = 1 - Math.pow(1 - u, 2.3);
    _martialProf.drop = 0.45 + 0.55 * s;
    _martialProf.lunge = s;
    _martialProf.leanFwd = -0.36 * (1 - s) + s;
  } else {
    const u = (pp - strikeEnd) / Math.max(0.001, 1 - strikeEnd);
    const hold = 1 - u * u;
    _martialProf.drop = hold;
    _martialProf.lunge = Math.max(0, 1 - u * 1.12);
    _martialProf.leanFwd = 0.14 * hold;
  }
  _martialProf.spineRoll = Math.sin(Math.max(0, Math.min(1, (_martialProf.chestProg + coil) / (1 + coil))) * Math.PI);
  _martialProf.active = isHeavy
    ? (pp > 0.30 && pp < 0.66)
    : isStaff
      ? (pp > 0.18 && pp < 0.64)
      : (pp > 0.22 && pp < 0.60);
  return _martialProf;
}

function swingCurve(p: number): number {
  return swingPhaseScalar(p, 0.24, 0.58, 0.24, 0.07);
}

/** Weighty Heavy Stagger-Breaker curve: deep telegraphed windup (0..0.32), blistering arc (0.32..0.62), Zanshin settle. */
function heavySwingCurve(p: number): number {
  return swingPhaseScalar(p, 0.32, 0.62, 0.34, 0.09);
}

/** Smooth, weighted S-curve for Dual-Blade Staff & Whirlwinds with grounded settle. */
function staffCurve(p: number): number {
  return swingPhaseScalar(p, 0.20, 0.60, 0.14, 0.05);
}

export interface PoseResult {
  active: boolean;
  twistYaw: number;
  twistPitch: number;
  hipYaw?: number;
  chestYaw?: number;
  spineRoll?: number;
  headCounterYaw?: number;
  leadFoot?: 'L' | 'R' | null;
  bodyDip: number;
  bodyLeanX: number;
  bodyLeanZ: number;
  bodySpinYaw: number;
  kickSide?: 'L' | 'R' | null;
  kickAmt?: number;
  lungeStride?: number;
  twoHandOverride?: boolean | null;
}

export function bladePose(
  swing: Swing | null,
  stance: number,
  blocking: number,
  hilt: THREE.Vector3,
  dir: THREE.Vector3,
  breathT = 0,
  sprintBlend = 0,
  staffMode = false,
  zanshinAmt = 0,
  jogArmedBlend = 0,
  parryDeflect = 0,
  blockRecoil = 0,
): PoseResult {
  const sIdx = ((stance % 4) + 4) % 4;

  if (swing) {
    const p = Math.min(1, swing.t / swing.dur);
    const isHeavy = swing.kind === 'heavy' || swing.weight === 'heavy';
    const mp = martialSwingProfile(p, isHeavy, staffMode);
    const drop = mp.drop;
    const dip = (swing.bodyDip ?? 0.16) * (0.45 + 0.55 * drop);
    const leanX = (swing.bodyLeanX ?? 0) * drop;
    const leanZ = (swing.bodyLeanZ ?? 0.18) * mp.leanFwd;
    const lungeStride = Math.max(0, (swing.lungeStride ?? 0.45) * mp.lunge);
    const swingDirSign = swing.u.x >= 0 ? 1 : -1;
    const leadFoot: 'L' | 'R' = swing.chain % 2 === 0 ? 'L' : 'R';

    // ---- Ghost of Tsushima Heavenly Strike (Lightning Iaido Dash-Slash!) ----
    if (swing.kind === 'heavenly_strike' || swing.arc === 'iaido_dash') {
      const imp = martialSwingProfile(p, false, false);
      const c = imp.bladeProg;
      const s = -2.25 + c * 4.35;
      _vAxis.set(0.92, -0.36, 0.14).normalize();
      dir.set(0.06, 0.04, 0.99).normalize().multiplyScalar(Math.cos(s)).addScaledVector(_vAxis, Math.sin(s)).normalize();
      hilt.set(-0.10 + c * 0.16, 0.98 + 0.12 * imp.drop, 0.36 + 0.38 * imp.lunge).addScaledVector(dir, 0.42);
      const hipYaw = 0.42 - imp.hipProg * 0.92;
      const chestYaw = 0.36 - imp.chestProg * 0.80;
      return {
        active: p > 0.20 && p < 0.62,
        twistYaw: hipYaw + chestYaw,
        twistPitch: 0.28 * imp.leanFwd,
        hipYaw,
        chestYaw,
        spineRoll: -0.22 * imp.spineRoll,
        headCounterYaw: -(hipYaw + chestYaw) * 0.72,
        leadFoot: 'R',
        bodyDip: 0.30 * imp.drop,
        bodyLeanX: -0.18 * imp.drop,
        bodyLeanZ: 0.42 * imp.leanFwd,
        bodySpinYaw: 0,
        lungeStride: Math.min(1, imp.lunge * 1.15),
        twoHandOverride: p < 0.62,
      };
    }

    // ---- Perfect Parry Riposte & Perfect Dodge Sidestep Counter ----
    if (swing.kind === 'riposte' || swing.kind === 'dodge_counter') {
      const isDodge = swing.kind === 'dodge_counter';
      const c = mp.bladeProg;
      const s = (isDodge ? -2.0 : -1.85) + c * 3.95;
      _vAxis.set(isDodge ? -0.88 : 0.82, isDodge ? 0.42 : -0.56, 0.12).normalize();
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(_vAxis, Math.sin(s)).normalize();
      hilt.copy(CHEST).addScaledVector(dir, 0.48).add(_off.set(isDodge ? 0.10 : -0.26 + c * 0.20, -0.04, 0.26));
      const sign = isDodge ? 1 : -1;
      const hipYaw = sign * (-0.36 + impYaw(mp.hipProg) * 0.78);
      const chestYaw = sign * (-0.34 + impYaw(mp.chestProg) * 0.72);
      return {
        active: p > 0.18 && p < 0.64,
        twistYaw: hipYaw + chestYaw,
        twistPitch: 0.14 * mp.leanFwd,
        hipYaw,
        chestYaw,
        spineRoll: sign * 0.18 * mp.spineRoll,
        headCounterYaw: -(hipYaw + chestYaw) * 0.68,
        leadFoot: isDodge ? 'L' : 'R',
        bodyDip: 0.22 * drop,
        bodyLeanX: (isDodge ? -0.18 : 0.14) * drop,
        bodyLeanZ: 0.22 * mp.leanFwd,
        bodySpinYaw: 0,
        lungeStride: 0.95 * mp.lunge,
        twoHandOverride: true,
      };
    }

    if (swing.kind === 'spin') {
      const sp = staffCurve(p);
      const a = -Math.PI * 0.55 + sp * Math.PI * 2.15;
      dir.set(Math.sin(a), -0.02, Math.cos(a)).normalize();
      hilt.set(0, 1.16, 0.08).addScaledVector(dir, 0.48);
      const hipYaw = Math.sin(sp * Math.PI * 2) * 0.28;
      const chestYaw = Math.sin(sp * Math.PI * 2) * 0.34;
      return {
        active: p > 0.14 && p < 0.76,
        twistYaw: hipYaw + chestYaw,
        twistPitch: 0.15,
        hipYaw,
        chestYaw,
        headCounterYaw: -(hipYaw + chestYaw) * 0.5,
        leadFoot,
        bodyDip: 0.16 * drop,
        bodyLeanX: 0,
        bodyLeanZ: 0.16 * mp.leanFwd,
        bodySpinYaw: sp * Math.PI * 2,
      };
    }

    if (swing.kind === 'dfa') {
      const s = -2.05 + Math.min(1, p * 1.55) * 3.45;
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
      hilt.copy(CHEST).addScaledVector(dir, 0.48).add(_off.set(0, 0.08, 0.22));
      return {
        active: p > 0.18,
        twistYaw: 0,
        twistPitch: -0.25 + p * 0.85,
        hipYaw: 0,
        chestYaw: 0,
        leadFoot: 'R',
        bodyDip: -0.14 * drop,
        bodyLeanX: 0,
        bodyLeanZ: 0.34 * mp.leanFwd,
        bodySpinYaw: 0,
      };
    }

    if (swing.kind === 'dash_strike') {
      const c = mp.bladeProg;
      const s = -1.65 + c * 3.35;
      _vAxis.set(0.76, -0.58, 0.28).normalize();
      dir.set(0.08, 0.04, 0.99).normalize().multiplyScalar(Math.cos(s)).addScaledVector(_vAxis, Math.sin(s)).normalize();
      hilt.set(-0.08, 1.04, 0.34 + 0.38 * mp.lunge).addScaledVector(dir, 0.38);
      const hipYaw = 0.28 - mp.hipProg * 0.64;
      const chestYaw = 0.26 - mp.chestProg * 0.58;
      return {
        active: p > 0.18 && p < 0.66,
        twistYaw: hipYaw + chestYaw,
        twistPitch: 0.26 * mp.leanFwd,
        hipYaw,
        chestYaw,
        spineRoll: -0.18 * mp.spineRoll,
        headCounterYaw: -(hipYaw + chestYaw) * 0.70,
        leadFoot: 'R',
        bodyDip: 0.24 * drop,
        bodyLeanX: -0.12 * drop,
        bodyLeanZ: 0.36 * mp.leanFwd,
        bodySpinYaw: 0,
        lungeStride: 0.90 * mp.lunge,
      };
    }

    const actStart = isHeavy ? 0.30 : 0.20;
    const actEnd = isHeavy ? 0.66 : 0.64;
    const arc = swing.arc ?? 'slash';

    // ---- Wind Stance Typhoon Kick (dramatic high side-kick leg extension + wide counter-sweep!) ----
    if (arc === 'kick_cleave') {
      const kickBell = p < 0.26 ? p / 0.26 : p < 0.64 ? 1.0 : Math.max(0, 1 - (p - 0.64) / 0.36);
      const c = mp.bladeProg;
      hilt.set(0.24 - c * 0.18, 1.18 + 0.08 * kickBell, 0.22 + 0.14 * kickBell);
      dir.set(-0.48 - 0.35 * c, 0.56, -0.58 + 0.45 * c).normalize();
      const hipYaw = 0.26 - kickBell * 0.44;
      const chestYaw = 0.18 - kickBell * 0.34;
      return {
        active: p > 0.26 && p < 0.66,
        twistYaw: hipYaw + chestYaw,
        twistPitch: -0.16 * kickBell,
        hipYaw,
        chestYaw,
        spineRoll: 0.22 * kickBell,
        headCounterYaw: -(hipYaw + chestYaw) * 0.75,
        bodyDip: 0.12 * kickBell,
        bodyLeanX: 0.26 * kickBell,
        bodyLeanZ: -0.14 * kickBell,
        bodySpinYaw: 0,
        kickSide: swing.kickSide ?? 'R',
        kickAmt: kickBell,
        twoHandOverride: true,
      };
    }

    // ---- Dual-Blade Staff overlay (works across ALL 4 Ghost of Tsushima stances!) ----
    if (staffMode) {
      const c = mp.bladeProg;
      const rotDir = swing.chain % 2 === 0 ? 1 : -1;
      const sweep = arc === 'whirlwind' ? Math.PI * 1.72 : arc === 'flurry' ? Math.PI * 1.48 : arc === 'overhead' ? Math.PI * 1.25 : Math.PI * 1.35;
      const startA = arc === 'overhead' ? -Math.PI * 0.62 : -Math.PI * 0.58;
      const a = rotDir * (startA + c * sweep);

      const yBias = arc === 'overhead' ? swing.u.y * 0.72 : arc === 'lowsweep' ? -0.34 : swing.u.y * 0.34;
      const fig8 = Math.sin(c * Math.PI * 2) * 0.16;
      _vAxis.set(swing.u.x || 0.92, yBias + fig8, 0.18 * Math.sin(c * Math.PI)).normalize();
      dir.copy(F).multiplyScalar(Math.cos(a)).addScaledVector(_vAxis, Math.sin(a)).normalize();
      if (arc !== 'lowsweep' && arc !== 'overhead') {
        dir.y = Math.max(-0.34, Math.min(0.42, dir.y));
        dir.normalize();
      }

      const yHilt = arc === 'lowsweep' ? 0.96 : arc === 'overhead' ? 1.32 : 1.18;
      const zReach = arc === 'thrust' ? 0.50 + 0.38 * mp.lunge : 0.46 + 0.12 * mp.lunge;
      hilt.set(-0.04 + Math.sin(a) * 0.18, yHilt + Math.sin(c * Math.PI) * (arc === 'overhead' ? 0.14 : -0.03), zReach);

      const spinYaw = ((arc === 'whirlwind' || (isHeavy && arc === 'lowsweep')) && swing.bodySpinDir) ? swing.bodySpinDir * staffCurve(p) * Math.PI * 2 : 0;
      const hipYaw = -rotDir * (mp.hipProg - 0.5) * 0.52;
      const chestYaw = -rotDir * (mp.chestProg - 0.5) * 0.54;
      return {
        active: p > actStart && p < actEnd,
        twistYaw: hipYaw + chestYaw,
        twistPitch: 0.12 + (arc === 'lowsweep' ? 0.16 : 0) * drop,
        hipYaw,
        chestYaw,
        spineRoll: rotDir * 0.16 * mp.spineRoll,
        headCounterYaw: -(hipYaw + chestYaw) * 0.65,
        leadFoot,
        bodyDip: Math.max(dip, 0.14),
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: spinYaw,
        kickSide: swing.kickSide ?? null,
        kickAmt: swing.kickSide ? drop * 0.85 : 0,
        lungeStride,
        twoHandOverride: true,
      };
    }

    // ---- Single-Blade Ghost of Tsushima Stance Arcs ----
    const c = mp.bladeProg;

    if (arc === 'thrust') {
      // Stone Stance Makashi Piercing Thrust: coiled waist pullback -> blinding straight lunge stab!
      const thrustBell = p < 0.24 ? -(p / 0.24) * 0.28 : p < 0.58 ? Math.sin(((p - 0.24) / 0.34) * Math.PI * 0.5) : 1 - (p - 0.58) / 0.42;
      dir.set(swing.u.x * 0.14, 0.04 + swing.u.y * 0.10, 0.99).normalize();
      hilt.set(-0.12 + thrustBell * 0.10, 1.08 - thrustBell * 0.06, 0.22 + thrustBell * 0.68);
      const hipYaw = 0.28 - thrustBell * 0.54;
      const chestYaw = 0.26 - thrustBell * 0.50;
      return {
        active: p > 0.22 && p < 0.62,
        twistYaw: hipYaw + chestYaw,
        twistPitch: 0.22 * thrustBell,
        hipYaw,
        chestYaw,
        spineRoll: -0.14 * mp.spineRoll,
        headCounterYaw: -(hipYaw + chestYaw) * 0.72,
        leadFoot: 'R',
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ + 0.18 * thrustBell,
        bodySpinYaw: 0,
        lungeStride: Math.max(lungeStride, Math.max(0, thrustBell)),
        twoHandOverride: true,
      };
    }

    if (arc === 'flurry') {
      // Water Stance Flowing Surging Flurry: rapid continuous figure-8 waves with crisp shoulder drive
      const s = -1.72 + c * 3.52;
      const fig8Y = Math.sin(p * Math.PI * 2) * 0.22;
      _vAxis.set(swing.u.x, swing.u.y + fig8Y, 0.12).normalize();
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(_vAxis, Math.sin(s)).normalize();
      hilt.copy(CHEST).addScaledVector(dir, 0.46).add(_off.set(-0.04, 0.02, 0.28));
      const hipYaw = -swingDirSign * (mp.hipProg - 0.48) * 0.58;
      const chestYaw = -swingDirSign * (mp.chestProg - 0.48) * 0.72;
      return {
        active: p > 0.18 && p < 0.64,
        twistYaw: hipYaw + chestYaw,
        twistPitch: 0.14 * mp.leanFwd,
        hipYaw,
        chestYaw,
        spineRoll: swingDirSign * 0.16 * mp.spineRoll,
        headCounterYaw: -(hipYaw + chestYaw) * 0.66,
        leadFoot,
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: 0,
        lungeStride,
        twoHandOverride: false,
      };
    }

    if (arc === 'lowsweep') {
      const s = -1.78 + c * 3.55;
      _vAxis.set(swing.u.x, -0.22, 0).normalize();
      dir.set(0, -0.30, 0.95).normalize().multiplyScalar(Math.cos(s)).addScaledVector(_vAxis, Math.sin(s)).normalize();
      hilt.set(-0.04, 0.82, 0.16).addScaledVector(dir, 0.44);
      if (hilt.y < 0.56) hilt.y = 0.56;
      const hipYaw = -swingDirSign * (mp.hipProg - 0.48) * 0.60;
      const chestYaw = -swingDirSign * (mp.chestProg - 0.48) * 0.68;
      return {
        active: p > actStart && p < actEnd,
        twistYaw: hipYaw + chestYaw,
        twistPitch: 0.24 * mp.leanFwd,
        hipYaw,
        chestYaw,
        spineRoll: swingDirSign * 0.20 * mp.spineRoll,
        headCounterYaw: -(hipYaw + chestYaw) * 0.66,
        leadFoot,
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: 0,
        lungeStride,
      };
    }

    if (arc === 'overhead') {
      const s = (isHeavy ? -2.28 : -2.12) + c * (isHeavy ? 4.05 : 3.8);
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
      hilt.set(-0.20, 1.60 - c * 0.48, 0.24 + Math.max(0, c) * 0.16).addScaledVector(dir, 0.46);
      if (hilt.y < 0.62) hilt.y = 0.62;
      const spinYaw = swing.spinFinisher && swing.bodySpinDir ? swing.bodySpinDir * staffCurve(p) * Math.PI * 2 : 0;
      const hipYaw = -swingDirSign * (mp.hipProg - 0.5) * 0.26;
      const chestYaw = -swingDirSign * (mp.chestProg - 0.5) * 0.32;
      return {
        active: p > actStart && p < actEnd,
        twistYaw: hipYaw + chestYaw,
        twistPitch: -0.20 + c * 0.32,
        hipYaw,
        chestYaw,
        spineRoll: swingDirSign * 0.12 * mp.spineRoll,
        headCounterYaw: -(hipYaw + chestYaw) * 0.62,
        leadFoot: 'R',
        bodyDip: Math.max(dip, 0.14),
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: spinYaw,
        lungeStride,
        twoHandOverride: true,
      };
    }

    if (arc === 'uppercut') {
      const s = -1.85 + c * 3.65;
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
      hilt.set(-0.04, 0.92 + c * 0.44, 0.16).addScaledVector(dir, 0.46);
      const hipYaw = -swingDirSign * (mp.hipProg - 0.46) * 0.52;
      const chestYaw = -swingDirSign * (mp.chestProg - 0.46) * 0.58;
      return {
        active: p > actStart && p < actEnd,
        twistYaw: hipYaw + chestYaw,
        twistPitch: 0.24 - c * 0.48,
        hipYaw,
        chestYaw,
        spineRoll: -swingDirSign * 0.14 * mp.spineRoll,
        headCounterYaw: -(hipYaw + chestYaw) * 0.66,
        leadFoot,
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: 0,
        lungeStride,
      };
    }

    if (arc === 'whirlwind') {
      const sp = staffCurve(p);
      const sDir = swing.bodySpinDir || swingDirSign;
      const s = -1.95 + c * 4.30;
      dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
      hilt.copy(CHEST).addScaledVector(dir, 0.48).add(_off.set(-0.02, -0.04, 0.26));
      if (hilt.y < 0.62) hilt.y = 0.62;
      const hipYaw = -swingDirSign * (mp.hipProg - 0.48) * 0.56;
      const chestYaw = -swingDirSign * (mp.chestProg - 0.48) * 0.64;
      return {
        active: p > actStart && p < 0.68,
        twistYaw: hipYaw + chestYaw,
        twistPitch: 0.16 * drop,
        hipYaw,
        chestYaw,
        spineRoll: swingDirSign * 0.18 * mp.spineRoll,
        headCounterYaw: -(hipYaw + chestYaw) * 0.55,
        leadFoot,
        bodyDip: dip,
        bodyLeanX: leanX,
        bodyLeanZ: leanZ,
        bodySpinYaw: sDir * sp * Math.PI * 2,
        kickSide: swing.kickSide ?? null,
        kickAmt: swing.kickSide ? drop * 0.85 : 0,
        lungeStride,
        twoHandOverride: true,
      };
    }

    // Default 'slash' / 'reverse' wide grounded katana cleave with dramatic coiled windup silhouette
    const span = isHeavy ? 4.18 : (arc === 'reverse' ? 3.96 : 3.82);
    const s = (isHeavy ? -2.14 : -1.98) + c * span;
    dir.copy(F).multiplyScalar(Math.cos(s)).addScaledVector(swing.u, Math.sin(s)).normalize();
    const coilPull = Math.max(0, 1 - Math.max(0, c));
    const latCoil = swingDirSign * coilPull * (isHeavy ? 0.26 : 0.20);
    const reachR = isHeavy ? 0.56 : 0.53;
    hilt.copy(CHEST).addScaledVector(dir, reachR).add(_off.set(-0.04 + latCoil, -0.05, 0.24 + mp.lunge * 0.12));
    if (hilt.y < 0.60) hilt.y = 0.60;
    const hipMul = isHeavy ? 0.72 : 0.60;
    const chestMul = isHeavy ? 0.76 : 0.66;
    const hipYaw = -swingDirSign * (mp.hipProg - 0.48) * hipMul;
    const chestYaw = -swingDirSign * (mp.chestProg - 0.48) * chestMul;
    const twistPitch = Math.max(-0.16, Math.min(0.12, -swing.u.y * (c - 0.45) * 0.28));
    return {
      active: p > actStart && p < actEnd,
      twistYaw: hipYaw + chestYaw,
      twistPitch,
      hipYaw,
      chestYaw,
      spineRoll: swingDirSign * (isHeavy ? 0.24 : 0.18) * mp.spineRoll,
      headCounterYaw: -(hipYaw + chestYaw) * 0.68,
      leadFoot,
      bodyDip: dip,
      bodyLeanX: leanX,
      bodyLeanZ: leanZ,
      bodySpinYaw: 0,
      lungeStride,
      twoHandOverride: isHeavy || swing.chain >= 2 ? true : undefined,
    };
  }

  // ---- Idle / Stance Guard / Block / Armed Jog / Sprint / Deflect / Zanshin ----
  const idle = staffMode ? (STAFF_IDLE[sIdx] ?? STAFF_IDLE[0]) : (STANCE_IDLE[sIdx] ?? STANCE_IDLE[0]);
  const blk = staffMode
    ? BLOCK_STAFF
    : sIdx === 1
      ? BLOCK_WATER
      : sIdx === 3
        ? BLOCK_MOON
        : BLOCK_SINGLE;
  const jog = staffMode ? SPRINT_STAFF : JOG_SINGLE;
  const spr = staffMode ? SPRINT_STAFF : SPRINT_SINGLE;
  const jb = Math.max(0, Math.min(1, jogArmedBlend)) * (1 - blocking);
  const sp = Math.max(0, Math.min(1, sprintBlend)) * (1 - blocking);
  const b = Math.sin(breathT * (1.35 + (sp + jb * 0.5) * 2.4)) * (0.014 + sp * 0.016) * (1 - blocking * 0.8);

  hilt.copy(idle.hilt).lerp(jog.hilt, jb).lerp(spr.hilt, sp).lerp(blk.hilt, blocking);
  hilt.y += b;
  dir.copy(idle.dir).lerp(jog.dir, jb).lerp(spr.dir, sp).lerp(blk.dir, blocking).normalize();

  // Dynamic diagonal parry deflect sweep (snaps blade aggressively across & high-right!)
  const pDef = Math.max(0, Math.min(1, parryDeflect));
  if (pDef > 0.01) {
    const snap = Math.sin(pDef * Math.PI);
    hilt.x += (-0.22 + 0.12 * (1 - pDef)) * snap;
    hilt.y += 0.14 * snap;
    hilt.z += 0.04 * snap;
    dir.lerp(_off.set(-0.78, 0.52, 0.34).normalize(), snap * 0.92).normalize();
  }

  // Heavy guard impact recoil absorb
  const bRec = Math.max(0, Math.min(1, blockRecoil));
  if (bRec > 0.01) {
    hilt.z -= 0.16 * bRec;
    hilt.y -= 0.08 * bRec;
  }

  // Lingering Ghost of Tsushima Zanshin blade-flick flourish after finishing a group!
  if (zanshinAmt > 0.01 && blocking < 0.15 && sp < 0.2) {
    const z = Math.min(1, zanshinAmt);
    const flick = Math.sin(z * Math.PI);
    hilt.x += -0.22 * flick;
    hilt.y += -0.14 * flick;
    hilt.z += 0.10 * flick;
    dir.set(-0.80, -0.50 + 0.26 * Math.sin(z * Math.PI * 2), 0.32).normalize().lerp(dir, 1 - flick).normalize();
  }

  const idleWeight = Math.max(0, (1 - sp) * (1 - jb * 0.72) * (1 - blocking));
  const yawTotal = idle.twistYaw * idleWeight + blocking * 0.22 - sp * 0.18 - jb * 0.14 + pDef * 0.42 + zanshinAmt * -0.24;
  return {
    active: false,
    twistYaw: yawTotal,
    twistPitch: idle.twistPitch * idleWeight + blocking * 0.10 + jb * 0.02 - sp * 0.06 - bRec * 0.14,
    hipYaw: yawTotal * 0.44,
    chestYaw: yawTotal * 0.56,
    spineRoll: pDef * 0.16,
    headCounterYaw: -yawTotal * 0.58,
    leadFoot: null,
    bodyDip: idle.bodyDip * idleWeight + blocking * 0.12 + pDef * 0.10 + bRec * 0.11 + sp * 0.05 + jb * 0.04,
    bodyLeanX: idle.bodyLeanX * idleWeight - sp * 0.05 - pDef * 0.14,
    bodyLeanZ: idle.bodyLeanZ * idleWeight + blocking * 0.08 + jb * 0.03 + sp * 0.02 - bRec * 0.10,
    bodySpinYaw: 0,
    twoHandOverride: blocking > 0.25 ? true : (sp > 0.35 || jb > 0.35) ? false : zanshinAmt > 0.1 ? false : idle.twoHanded,
  };
}

function impYaw(v: number): number {
  return Math.max(-0.5, Math.min(1.3, v));
}

/**
 * Pose the Avatar's torso, arms, and full-body combat legs (Typhoon Kick & wide Makashi/Iaido Lunge).
 * Syncs cleanly into MaceWinduSkin via `syncFromAvatar()`.
 */
export function poseAvatarToSaber(
  avatar: Avatar,
  twoHanded: boolean,
  twistYaw: number,
  twistPitch: number,
  poseExtra?: PoseResult | null,
) {
  const leftMissing = avatar.maceWinduMissingArm;
  // Asymmetric kinetic chain: hips lead -> chest/spine whip -> neck/head stabilize
  if (poseExtra?.hipYaw !== undefined || poseExtra?.chestYaw !== undefined) {
    avatar.twistSegmented(
      poseExtra.hipYaw ?? twistYaw * 0.44,
      poseExtra.chestYaw ?? twistYaw * 0.56,
      twistPitch,
      poseExtra.spineRoll ?? 0,
    );
  } else {
    avatar.twist(twistYaw, twistPitch, 0);
  }
  const hilt = avatar.saber.hiltLocal;

  avatar.reach('R', hilt, 1);
  if (leftMissing) {
    // Athletic counterbalance posture on the severed left shoulder/stump (clear of chest & blade arc)
    const stumpBalance = _off.set(0.28, 1.04, -0.08 + Math.max(0, twistYaw) * 0.14);
    avatar.reach('L', stumpBalance, 0.58);
  } else if (twoHanded) {
    const gripSpan = avatar.saber.weaponForm === 'crossguard' ? -0.22 : -0.16;
    const lowerGrip = _off.copy(hilt).addScaledVector(avatar.saber.dirLocal, gripSpan);
    avatar.reach('L', lowerGrip, 0.95);
  } else {
    // Athletic counter-phase open samurai balance hand (swings dynamically while jogging/sprinting!)
    const swingPhase = poseExtra?.headCounterYaw !== undefined ? Math.sin((poseExtra.twistYaw ?? 0) * 3.0) : 0;
    const openLeft = _off.set(0.32 + Math.abs(swingPhase) * 0.04, 1.02 + Math.max(0, swingPhase) * 0.08, 0.24 + swingPhase * 0.14);
    avatar.reach('L', openLeft, 0.72);
  }

  // Full-body Wind Typhoon Kick / Moon Spin-Kick leg extension!
  const kickAmt = poseExtra?.kickAmt ?? 0;
  const kickSide = poseExtra?.kickSide;
  if (kickSide && kickAmt > 0.04) {
    const sx = kickSide === 'L' ? 0.14 : -0.14;
    _footTmp.set(sx, 1.04 * kickAmt + 0.12 * (1 - kickAmt), 0.92 * kickAmt);
    avatar.root.localToWorld(_footTmp);
    _kneeTmp.set(sx * 1.4, 0.75, 0.65).applyQuaternion(avatar.root.quaternion).normalize();
    avatar.plantFoot(kickSide, _footTmp, _kneeTmp, Math.min(1, kickAmt * 0.95));

    // Plant supporting leg firmly under hips
    const sup: 'L' | 'R' = kickSide === 'L' ? 'R' : 'L';
    _footTmp.set(sup === 'L' ? 0.18 : -0.18, 0.02, -0.08);
    avatar.root.localToWorld(_footTmp);
    _kneeTmp.set(0, 0.15, 1).applyQuaternion(avatar.root.quaternion).normalize();
    avatar.plantFoot(sup, _footTmp, _kneeTmp, Math.min(0.85, kickAmt * 0.85));
  } else if ((poseExtra?.lungeStride ?? 0) > 0.08) {
    // Alternating wide planted samurai lunge stride (lead leg steps forward, rear braces)
    const ls = Math.min(1, poseExtra!.lungeStride!);
    const lead: 'L' | 'R' = poseExtra?.leadFoot === 'R' ? 'R' : 'L';
    const trail: 'L' | 'R' = lead === 'L' ? 'R' : 'L';
    const leadZ = 0.50 * ls;
    const trailZ = -0.46 * ls;
    const leadX = lead === 'L' ? 0.22 : -0.22;
    const trailX = trail === 'L' ? 0.24 : -0.24;
    _kneeTmp.set(0, 0.2, 1).applyQuaternion(avatar.root.quaternion).normalize();
    _footTmp.set(leadX, 0.02, leadZ);
    avatar.root.localToWorld(_footTmp);
    avatar.plantFoot(lead, _footTmp, _kneeTmp, ls * 0.78);
    _footTmp.set(trailX, 0.02, trailZ);
    avatar.root.localToWorld(_footTmp);
    avatar.plantFoot(trail, _footTmp, _kneeTmp, ls * 0.78);
  }
}
