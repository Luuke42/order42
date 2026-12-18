import type { ShipVariant } from './ship';

/**
 * Battlefront II (2017) Starfighter Assault-inspired Triple Ability System.
 * Each playable starship has three tailored tactical abilities:
 * - Slot 1 (Shift / Q / LB): Boost / Afterburner (consistent across the fleet)
 * - Slot 2 (E / RB): Ordnance / Primary Weapon Strike whenever equipped
 * - Slot 3 (R / 3 / L1+R1): Specialist Ability (Ion Cannon, Astromech Repair, Heat Sink, ECM, Cloak, etc.)
 */
export type ShipAbilityId =
  | 'afterburner'
  | 'astromech_repair'
  | 'shield_surge'
  | 'ecm_jammer'
  | 'stygium_cloak'
  | 'jedi_focus'
  | 'seismic_charge'
  | 'heat_sink'
  | 'weapon_overcharge'
  | 'composite_beam'
  | 'ion_cannon'
  | 'proton_torpedo'
  | 'dual_torpedo'
  | 'missile_barrage'
  | 'buzz_droid_rocket'
  | 'force_lightning'
  | 'tow_cable';

export interface ShipAbilityDef {
  id: ShipAbilityId;
  defaultTitle: string;
  touchLabel: string;
  mode: 'hold' | 'tap';
  cooldown: number;
  duration: number;
  accent: string;
  usesTargetLock: boolean;
}

export interface ShipAbilitySlotSpec {
  id: ShipAbilityId;
  title: string;
  touchLabel: string;
  cooldownOverride?: number;
}

export interface ShipAbilityLoadout {
  slot1: ShipAbilitySlotSpec;
  slot2: ShipAbilitySlotSpec;
  slot3: ShipAbilitySlotSpec;
}

export const SHIP_ABILITY_DEFS: Record<ShipAbilityId, ShipAbilityDef> = {
  afterburner: {
    id: 'afterburner',
    defaultTitle: 'Afterburner',
    touchLabel: 'Boost',
    mode: 'hold',
    cooldown: 0,
    duration: 0,
    accent: '#5ce8ff',
    usesTargetLock: false,
  },
  astromech_repair: {
    id: 'astromech_repair',
    defaultTitle: 'Astromech Repair',
    touchLabel: 'Repair',
    mode: 'tap',
    cooldown: 14.0,
    duration: 1.8,
    accent: '#4ef59a',
    usesTargetLock: false,
  },
  shield_surge: {
    id: 'shield_surge',
    defaultTitle: 'Deflector Surge',
    touchLabel: 'Shield+',
    mode: 'tap',
    cooldown: 13.0,
    duration: 4.5,
    accent: '#52dcff',
    usesTargetLock: false,
  },
  ecm_jammer: {
    id: 'ecm_jammer',
    defaultTitle: 'ECM Jammer',
    touchLabel: 'Jammer',
    mode: 'tap',
    cooldown: 12.0,
    duration: 5.0,
    accent: '#9fa8ff',
    usesTargetLock: false,
  },
  stygium_cloak: {
    id: 'stygium_cloak',
    defaultTitle: 'Stygium Cloak',
    touchLabel: 'Cloak',
    mode: 'tap',
    cooldown: 12.5,
    duration: 5.5,
    accent: '#b488ff',
    usesTargetLock: false,
  },
  jedi_focus: {
    id: 'jedi_focus',
    defaultTitle: 'Force Reflexes',
    touchLabel: 'Reflex',
    mode: 'tap',
    cooldown: 11.0,
    duration: 4.5,
    accent: '#7cf2ff',
    usesTargetLock: false,
  },
  seismic_charge: {
    id: 'seismic_charge',
    defaultTitle: 'Seismic Charge',
    touchLabel: 'Seismic',
    mode: 'tap',
    cooldown: 9.0,
    duration: 1.15,
    accent: '#64f4ff',
    usesTargetLock: false,
  },
  heat_sink: {
    id: 'heat_sink',
    defaultTitle: 'Heat Sink',
    touchLabel: 'Heatsink',
    mode: 'tap',
    cooldown: 11.5,
    duration: 5.0,
    accent: '#ffd454',
    usesTargetLock: false,
  },
  weapon_overcharge: {
    id: 'weapon_overcharge',
    defaultTitle: 'Laser Barrage',
    touchLabel: 'Barrage',
    mode: 'tap',
    cooldown: 10.5,
    duration: 4.2,
    accent: '#ff6e48',
    usesTargetLock: false,
  },
  composite_beam: {
    id: 'composite_beam',
    defaultTitle: 'Composite Beam',
    touchLabel: 'Beam',
    mode: 'tap',
    cooldown: 12.5,
    duration: 2.6,
    accent: '#48ff7a',
    usesTargetLock: false,
  },
  ion_cannon: {
    id: 'ion_cannon',
    defaultTitle: 'Ion Cannon',
    touchLabel: 'Ion',
    mode: 'tap',
    cooldown: 11.0,
    duration: 4.0,
    accent: '#42dcff',
    usesTargetLock: false,
  },
  proton_torpedo: {
    id: 'proton_torpedo',
    defaultTitle: 'Proton Torpedo',
    touchLabel: 'Torpedo',
    mode: 'tap',
    cooldown: 2.8,
    duration: 0,
    accent: '#5ce4ff',
    usesTargetLock: true,
  },
  dual_torpedo: {
    id: 'dual_torpedo',
    defaultTitle: 'Dual Torpedoes',
    touchLabel: '2x Torp',
    mode: 'tap',
    cooldown: 3.5,
    duration: 0,
    accent: '#5ce4ff',
    usesTargetLock: true,
  },
  missile_barrage: {
    id: 'missile_barrage',
    defaultTitle: 'Missile Salvo',
    touchLabel: 'Salvo',
    mode: 'tap',
    cooldown: 4.6,
    duration: 0.36,
    accent: '#ff9638',
    usesTargetLock: true,
  },
  buzz_droid_rocket: {
    id: 'buzz_droid_rocket',
    defaultTitle: 'Buzz-Droid Pod',
    touchLabel: 'Buzz Pod',
    mode: 'tap',
    cooldown: 5.2,
    duration: 0,
    accent: '#ff4ca8',
    usesTargetLock: true,
  },
  force_lightning: {
    id: 'force_lightning',
    defaultTitle: 'Force Lightning',
    touchLabel: 'Force Arc',
    mode: 'tap',
    cooldown: 3.6,
    duration: 0.42,
    accent: '#8ce6ff',
    usesTargetLock: true,
  },
  tow_cable: {
    id: 'tow_cable',
    defaultTitle: 'Harpoon Tow Cable',
    touchLabel: 'Tow Cable',
    mode: 'tap',
    cooldown: 9.0,
    duration: 0,
    accent: '#ffd27a',
    usesTargetLock: false,
  },
};

function slot(id: ShipAbilityId, title?: string, touchLabel?: string, cooldownOverride?: number): ShipAbilitySlotSpec {
  const def = SHIP_ABILITY_DEFS[id];
  return {
    id,
    title: title ?? def.defaultTitle,
    touchLabel: touchLabel ?? def.touchLabel,
    cooldownOverride,
  };
}

export const SHIP_ABILITY_LOADOUTS: Record<ShipVariant, ShipAbilityLoadout> = {
  // --- Rebel Alliance / Resistance (GCW & Sequel) ---
  starfighter: {
    slot1: slot('afterburner', 'S-Foil Boost', 'Boost'),
    slot2: slot('proton_torpedo', 'Proton Torpedo', 'Torpedo', 2.8),
    slot3: slot('astromech_repair', 'R2 Astromech', 'Repair'),
  },
  awing: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Missiles', 'Missiles', 4.6),
    slot3: slot('heat_sink', 'Heat Sink', 'Heatsink'),
  },
  ywing: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('dual_torpedo', 'Dual Torpedoes', '2x Torp', 3.2),
    slot3: slot('ion_cannon', 'SW-4 Ion Cannon', 'Ion'),
  },
  uwing: {
    slot1: slot('afterburner', 'Strike-Foil Boost', 'Boost'),
    slot2: slot('shield_surge', 'Deflector Surge', 'Shield+'),
    slot3: slot('ion_cannon', 'Ion Burst', 'Ion'),
  },
  bwing: {
    slot1: slot('afterburner', 'Cross-Foil Boost', 'Boost'),
    slot2: slot('composite_beam', 'Composite Beam', 'Beam'),
    slot3: slot('ion_cannon', 'Heavy Ion Cannon', 'Ion'),
  },
  ewing: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('weapon_overcharge', 'Triple Overcharge', 'Barrage'),
    slot3: slot('astromech_repair', 'R7 Astromech', 'Repair'),
  },
  yt1300: {
    slot1: slot('afterburner', 'Sublight Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Special Mods', 'QuadMod'),
    slot3: slot('astromech_repair', 'Field Patch', 'Repair'),
  },
  ravenclaw: {
    slot1: slot('afterburner', 'Courier Overdrive', 'Boost'),
    slot2: slot('shield_surge', 'Deflector Surge', 'Shield+'),
    slot3: slot('ecm_jammer', 'Courier Jammer', 'Jammer'),
  },
  xwing_t70: {
    slot1: slot('afterburner', 'Black-One Boost', 'Boost'),
    slot2: slot('proton_torpedo', 'Proton Torpedo', 'Torpedo', 2.8),
    slot3: slot('astromech_repair', 'BB-8 Repair', 'Repair'),
  },
  cloud_car: {
    slot1: slot('afterburner', 'Turbine Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Twin-Pod Barrage', 'Barrage'),
    slot3: slot('ecm_jammer', 'Sensor Jammer', 'Jammer'),
  },
  snowspeeder: {
    slot1: slot('afterburner', 'Repulsor Boost', 'Boost'),
    slot2: slot('tow_cable', 'Harpoon Tow Cable', 'Tow Cable'),
    slot3: slot('weapon_overcharge', 'Twin-Laser Surge', 'Barrage'),
  },

  // --- Galactic Empire (GCW) ---
  tie_fighter: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('weapon_overcharge', 'Laser Barrage', 'Barrage'),
    slot3: slot('heat_sink', 'Heat Sink', 'Heatsink'),
  },
  tie_interceptor: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Missiles', 'Missiles', 4.6),
    slot3: slot('heat_sink', 'Target Lock Sink', 'Heatsink'),
  },
  tie_bomber: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('missile_barrage', 'Multi-Missile', 'Salvo', 4.2),
    slot3: slot('ecm_jammer', 'ECM Jammer', 'Jammer'),
  },
  tie_phantom: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('weapon_overcharge', 'Tri-Laser Surge', 'Barrage'),
    slot3: slot('stygium_cloak', 'Stygium Cloak', 'Cloak'),
  },
  tie_defender: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.2),
    slot3: slot('ion_cannon', 'Dual Ion Cannons', 'Ion'),
  },
  tie_avenger: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.4),
    slot3: slot('ecm_jammer', 'ECM Jammer', 'Jammer'),
  },
  lambda: {
    slot1: slot('afterburner', 'Sublight Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Wing Overcharge', 'Barrage'),
    slot3: slot('shield_surge', 'Deflector Surge', 'Shield+'),
  },
  firespray: {
    slot1: slot('afterburner', 'Sublight Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.4),
    slot3: slot('seismic_charge', 'Seismic Charge', 'Seismic'),
  },

  // --- Galactic Republic (Clone Wars) ---
  arc170: {
    slot1: slot('afterburner', 'S-Foil Boost', 'Boost'),
    slot2: slot('proton_torpedo', 'Proton Torpedo', 'Torpedo', 2.6),
    slot3: slot('ion_cannon', 'Aft/Nose Ion Pulse', 'Ion'),
  },
  v19: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.2),
    slot3: slot('shield_surge', 'Deflector Surge', 'Shield+'),
  },
  laat: {
    slot1: slot('afterburner', 'Turbine Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Micro-Missile Swarm', 'Swarm', 7.5),
    slot3: slot('weapon_overcharge', 'Composite Beam Pod', 'Barrage'),
  },
  vwing: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('weapon_overcharge', 'Rapid Laser Surge', 'Barrage'),
    slot3: slot('heat_sink', 'Heat Sink', 'Heatsink'),
  },
  z95: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.6),
    slot3: slot('astromech_repair', 'Field Repair', 'Repair'),
  },
  n1: {
    slot1: slot('afterburner', 'Nubian Boost', 'Boost'),
    slot2: slot('dual_torpedo', 'Dual Torpedoes', '2x Torp', 3.4),
    slot3: slot('astromech_repair', 'R2 Astromech', 'Repair'),
  },
  delta7: {
    slot1: slot('afterburner', 'Jedi Boost', 'Boost'),
    slot2: slot('force_lightning', 'Force Lightning', 'Force Arc'),
    slot3: slot('jedi_focus', 'Force Reflexes', 'Reflex'),
  },
  delta7b: {
    slot1: slot('afterburner', 'Jedi Boost', 'Boost'),
    slot2: slot('force_lightning', 'Force Lightning', 'Force Arc'),
    slot3: slot('jedi_focus', 'Force Reflexes', 'Reflex'),
  },
  eta2_anakin: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('force_lightning', 'Force Lightning', 'Force Arc'),
    slot3: slot('jedi_focus', 'Force Reflexes', 'Reflex'),
  },
  eta2_obiwan: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('jedi_focus', 'Soresu Reflexes', 'Reflex'),
    slot3: slot('astromech_repair', 'R4-P17 Repair', 'R4 Repair', 12.5),
  },
  eta2_ahsoka: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('force_lightning', 'Force Arc', 'Force Arc'),
    slot3: slot('jedi_focus', 'Force Reflexes', 'Reflex'),
  },
  eta2_mace: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('force_lightning', 'Vaapad Force Arc', 'Force Arc'),
    slot3: slot('jedi_focus', 'Vaapad Reflexes', 'Reflex'),
  },
  eta2_mustafar: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('force_lightning', 'Dark Force Arc', 'Force Arc'),
    slot3: slot('jedi_focus', 'Force Reflexes', 'Reflex'),
  },
  eta2_utapau: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('jedi_focus', 'Force Reflexes', 'Reflex'),
    slot3: slot('astromech_repair', 'R4-G9 Repair', 'R4 Repair', 12.5),
  },
  eta2_yoda: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('jedi_focus', 'Grand Master Reflex', 'Reflex'),
    slot3: slot('astromech_repair', 'R2-D2 Repair', 'R2 Repair', 11.5),
  },

  // --- Separatist Alliance / CIS (Clone Wars) ---
  vulture: {
    slot1: slot('afterburner', 'Droid Thrusters', 'Boost'),
    slot2: slot('buzz_droid_rocket', 'Buzz-Droid Pod', 'Buzz Pod'),
    slot3: slot('heat_sink', 'Droid Heat Sink', 'Heatsink'),
  },
  vulture_tpm: {
    slot1: slot('afterburner', 'Droid Thrusters', 'Boost'),
    slot2: slot('buzz_droid_rocket', 'Buzz-Droid Pod', 'Buzz Pod'),
    slot3: slot('heat_sink', 'Droid Heat Sink', 'Heatsink'),
  },
  tridroid: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('buzz_droid_rocket', 'Buzz-Droid Pod', 'Buzz Pod'),
    slot3: slot('heat_sink', 'Overclock Sink', 'Heatsink'),
  },
  hyena: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('missile_barrage', 'Multi-Torpedo', 'Salvo', 4.0),
    slot3: slot('ecm_jammer', 'ECM Jammer', 'Jammer'),
  },
  nantex: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('weapon_overcharge', 'Gimbal Overdrive', 'Overdrive'),
    slot3: slot('ecm_jammer', 'Geo ECM Pod', 'Jammer'),
  },
  cis_shuttle: {
    slot1: slot('afterburner', 'Sublight Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Assault Barrage', 'Barrage'),
    slot3: slot('shield_surge', 'Deflector Surge', 'Shield+'),
  },

  // --- Open-Galaxy Expansion & Bonus Eras ---
  btlb_ywing: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('dual_torpedo', 'Dual Torpedoes', '2x Torp', 3.2),
    slot3: slot('ion_cannon', 'Dorsal Ion Cannon', 'Ion'),
  },
  t6_shuttle: {
    slot1: slot('afterburner', 'Gyrostab Boost', 'Boost'),
    slot2: slot('shield_surge', 'Deflector Surge', 'Shield+'),
    slot3: slot('astromech_repair', 'Droid Hull Patch', 'Repair'),
  },
  gauntlet: {
    slot1: slot('afterburner', 'Mando Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.4),
    slot3: slot('shield_surge', 'Mando Shields', 'Shield+'),
  },
  umbaran_fighter: {
    slot1: slot('afterburner', 'Shadow Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Plasma Surge', 'Barrage'),
    slot3: slot('heat_sink', 'Shadow Cooling', 'Heatsink'),
  },
  naboo_cruiser: {
    slot1: slot('afterburner', 'J-Type Sublight', 'Boost'),
    slot2: slot('shield_surge', 'Nubian Shields', 'Shield+'),
    slot3: slot('astromech_repair', 'R2 Hull Repair', 'Repair'),
  },
  nu_shuttle: {
    slot1: slot('afterburner', 'Assault Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Chin Laser Salvo', 'Barrage'),
    slot3: slot('astromech_repair', 'Troop Field Repair', 'Repair'),
  },
  moldycrow: {
    slot1: slot('afterburner', 'Merc Boost', 'Boost'),
    slot2: slot('proton_torpedo', 'Proton Torpedo', 'Torpedo', 3.0),
    slot3: slot('astromech_repair', 'Jan Repair Kit', 'Repair'),
  },
  yt2400: {
    slot1: slot('afterburner', 'Outrider Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.3),
    slot3: slot('astromech_repair', 'Outrider Patch', 'Repair'),
  },
  xj_wing: {
    slot1: slot('afterburner', 'S-Foil Boost', 'Boost'),
    slot2: slot('dual_torpedo', 'Stutter Torpedoes', '2x Torp', 3.2),
    slot3: slot('astromech_repair', 'R2 Astromech', 'Repair'),
  },
  clawcraft: {
    slot1: slot('afterburner', 'Chiss Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Maser Overcharge', 'Barrage'),
    slot3: slot('heat_sink', 'Cryo Heatsink', 'Heatsink'),
  },
  tie_interceptor_181: {
    slot1: slot('afterburner', 'Bloodstripe Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Ace Concussion Salvo', 'Salvo', 4.2),
    slot3: slot('heat_sink', 'Targeting Heat Sink', 'Heatsink'),
  },
  tie_interceptor_royal: {
    slot1: slot('afterburner', 'Guard Afterburner', 'Boost'),
    slot2: slot('weapon_overcharge', 'Crimson Barrage', 'Barrage'),
    slot3: slot('heat_sink', 'Guard Heat Sink', 'Heatsink'),
  },
  tie_hunter: {
    slot1: slot('afterburner', 'X-Wing Foil Boost', 'Boost'),
    slot2: slot('proton_torpedo', 'Proton Torpedo', 'Torpedo', 2.8),
    slot3: slot('ion_cannon', 'Twin Ion Cannons', 'Ion'),
  },
  tie_reaper: {
    slot1: slot('afterburner', 'Turbine Boost', 'Boost'),
    slot2: slot('ecm_jammer', 'Aileron ECM Jam', 'Jammer'),
    slot3: slot('shield_surge', 'Troop Shield Surge', 'Shield+'),
  },
  assault_gunboat: {
    slot1: slot('afterburner', 'SLAM Overdrive', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.0),
    slot3: slot('ion_cannon', 'Heavy Ion Cannon', 'Ion'),
  },
  missile_boat: {
    slot1: slot('afterburner', 'SLAM Booster', 'Boost'),
    slot2: slot('missile_barrage', 'Advanced Salvo', 'Salvo', 3.4),
    slot3: slot('ecm_jammer', 'Decoy Jammer', 'Jammer'),
  },
  vt49: {
    slot1: slot('afterburner', 'Sublight Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Guided Torpedo Pod', 'Salvo', 4.6),
    slot3: slot('astromech_repair', 'Damage Control', 'Repair'),
  },
  skipray: {
    slot1: slot('afterburner', 'Blastboat Boost', 'Boost'),
    slot2: slot('proton_torpedo', 'Proton Torpedo', 'Torpedo', 2.9),
    slot3: slot('ion_cannon', 'Triple Ion Cannon', 'Ion'),
  },
  punishing_one: {
    slot1: slot('afterburner', 'JumpMaster Boost', 'Boost'),
    slot2: slot('proton_torpedo', 'Proton Torpedo', 'Torpedo', 2.8),
    slot3: slot('astromech_repair', 'R5 Repair', 'Repair'),
  },
  mist_hunter: {
    slot1: slot('afterburner', 'Repulsor Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Tractor Laser Surge', 'Barrage'),
    slot3: slot('ion_cannon', 'Disruptor Ion', 'Ion'),
  },
  aurek: {
    slot1: slot('afterburner', 'Republic Boost', 'Boost'),
    slot2: slot('proton_torpedo', 'Proton Torpedo', 'Torpedo', 2.9),
    slot3: slot('ion_cannon', 'Pulse Ion Cannon', 'Ion'),
  },
  sith_fighter: {
    slot1: slot('afterburner', 'Dark Thruster', 'Boost'),
    slot2: slot('weapon_overcharge', 'Twin Sith Barrage', 'Barrage'),
    slot3: slot('shield_surge', 'Dark Shield Surge', 'Shield+'),
  },
  sith_interceptor: {
    slot1: slot('afterburner', 'Mark VI Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Sith Overcharge', 'Barrage'),
    slot3: slot('heat_sink', 'Core Sink', 'Heatsink'),
  },
  sith_bomber: {
    slot1: slot('afterburner', 'Bomber Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Thermal Salvo', 'Salvo', 4.0),
    slot3: slot('ecm_jammer', 'Stealth Jammer', 'Jammer'),
  },
  ebon_hawk: {
    slot1: slot('afterburner', 'Dynamic Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Quad Turret Surge', 'Barrage'),
    slot3: slot('astromech_repair', 'T3-M4 Repair', 'Repair'),
  },
  sith_fury: {
    slot1: slot('afterburner', 'Imperial Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Fury Missile Salvo', 'Salvo', 4.2),
    slot3: slot('shield_surge', 'Fury Shield Surge', 'Shield+'),
  },
  fo_tie: {
    slot1: slot('afterburner', 'FO Afterburner', 'Boost'),
    slot2: slot('weapon_overcharge', 'Heavy Laser Surge', 'Barrage'),
    slot3: slot('heat_sink', 'Coolant Purge', 'Heatsink'),
  },
  fo_tie_sf: {
    slot1: slot('afterburner', 'SF Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Mag-Pulse Salvo', 'Salvo', 4.1),
    slot3: slot('ion_cannon', 'Turret Ion Pulse', 'Ion'),
  },
  fo_tie_interceptor: {
    slot1: slot('afterburner', 'FO Interceptor Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Missiles', 'Missiles', 4.5),
    slot3: slot('heat_sink', 'Heat Sink', 'Heatsink'),
  },
  fo_tie_bomber: {
    slot1: slot('afterburner', 'Orbital Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Ordnance Salvo', 'Salvo', 4.0),
    slot3: slot('ecm_jammer', 'FO ECM Pod', 'Jammer'),
  },
  vong_coralskipper: {
    slot1: slot('afterburner', 'Dovin Basal Surge', 'Boost'),
    slot2: slot('weapon_overcharge', 'Yaret-Kor Barrage', 'Barrage'),
    slot3: slot('astromech_repair', 'Yorik Coral Regen', 'Regen'),
  },
  vong_gunship: {
    slot1: slot('afterburner', 'Basal Thrust', 'Boost'),
    slot2: slot('weapon_overcharge', 'Heavy Plasma Volley', 'Barrage'),
    slot3: slot('ion_cannon', 'Basal Void Disruptor', 'Ion'),
  },
};

export function getShipAbilityLoadout(variant: ShipVariant): ShipAbilityLoadout {
  return SHIP_ABILITY_LOADOUTS[variant];
}

export function shipUsesTargetLock(variant: ShipVariant): boolean {
  const l = SHIP_ABILITY_LOADOUTS[variant];
  return (
    SHIP_ABILITY_DEFS[l.slot1.id].usesTargetLock ||
    SHIP_ABILITY_DEFS[l.slot2.id].usesTargetLock ||
    SHIP_ABILITY_DEFS[l.slot3.id].usesTargetLock
  );
}
