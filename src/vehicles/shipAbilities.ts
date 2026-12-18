import type { ShipVariant } from './ship';

/**
 * Battlefront II (2017) Starfighter Assault-inspired Dual Ability System.
 * Each playable starship has two tailored tactical abilities (Slot 1: Shift / LB, Slot 2: E / RB).
 * All starships with variable-geometry folding S-foils / radiator flaps retain Afterburner Boost in Slot 1.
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
  // --- Rebel Alliance (GCW) ---
  starfighter: {
    slot1: slot('afterburner', 'S-Foil Boost', 'Boost'),
    slot2: slot('proton_torpedo', 'Proton Torpedo', 'Torpedo', 2.8),
  },
  awing: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('heat_sink', 'Heat Sink', 'Heatsink'),
  },
  ywing: {
    slot1: slot('astromech_repair', 'Astromech Repair', 'Repair'),
    slot2: slot('dual_torpedo', 'Dual Torpedoes', '2x Torp', 3.2),
  },
  uwing: {
    slot1: slot('afterburner', 'Strike-Foil Boost', 'Boost'),
    slot2: slot('shield_surge', 'Deflector Surge', 'Shield+'),
  },
  bwing: {
    slot1: slot('afterburner', 'Cross-Foil Boost', 'Boost'),
    slot2: slot('composite_beam', 'Composite Beam', 'Beam'),
  },
  ewing: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('weapon_overcharge', 'Triple Overcharge', 'Barrage'),
  },
  yt1300: {
    slot1: slot('afterburner', 'Sublight Boost', 'Boost'),
    slot2: slot('weapon_overcharge', 'Special Mods', 'QuadMod'),
  },
  ravenclaw: {
    slot1: slot('afterburner', 'Courier Overdrive', 'Boost'),
    slot2: slot('shield_surge', 'Deflector Surge', 'Shield+'),
  },
  xwing_t70: {
    slot1: slot('astromech_repair', 'BB-8 Repair', 'Repair'),
    slot2: slot('weapon_overcharge', 'Black Leader Barrage', 'Barrage'),
  },
  cloud_car: {
    slot1: slot('ecm_jammer', 'Sensor Jammer', 'Jammer'),
    slot2: slot('weapon_overcharge', 'Twin-Pod Barrage', 'Barrage'),
  },
  snowspeeder: {
    slot1: slot('afterburner', 'Repulsor Boost', 'Boost'),
    slot2: slot('tow_cable', 'Harpoon Tow Cable', 'Tow Cable'),
  },

  // --- Galactic Empire (GCW) ---
  tie_fighter: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('weapon_overcharge', 'Laser Barrage', 'Barrage'),
  },
  tie_interceptor: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('heat_sink', 'Heat Sink', 'Heatsink'),
  },
  tie_bomber: {
    slot1: slot('ecm_jammer', 'ECM Jammer', 'Jammer'),
    slot2: slot('missile_barrage', 'Multi-Missile', 'Salvo', 4.2),
  },
  tie_phantom: {
    slot1: slot('stygium_cloak', 'Stygium Cloak', 'Cloak'),
    slot2: slot('weapon_overcharge', 'Tri-Laser Surge', 'Barrage'),
  },
  tie_defender: {
    slot1: slot('shield_surge', 'Deflector Surge', 'Shield+'),
    slot2: slot('missile_barrage', 'Ion-Missile Salvo', 'Salvo', 4.4),
  },
  tie_avenger: {
    slot1: slot('ecm_jammer', 'ECM Jammer', 'Jammer'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.5),
  },
  lambda: {
    slot1: slot('shield_surge', 'Deflector Surge', 'Shield+'),
    slot2: slot('weapon_overcharge', 'Wing Overcharge', 'Barrage'),
  },
  firespray: {
    slot1: slot('seismic_charge', 'Seismic Charge', 'Seismic'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.4),
  },

  // --- Galactic Republic (Clone Wars) ---
  arc170: {
    slot1: slot('afterburner', 'S-Foil Boost', 'Boost'),
    slot2: slot('proton_torpedo', 'Proton Torpedo', 'Torpedo', 2.6),
  },
  v19: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.2),
  },
  laat: {
    slot1: slot('afterburner', 'Turbine Boost', 'Boost'),
    slot2: slot('missile_barrage', 'Micro-Missile Swarm', 'Swarm', 7.5),
  },
  vwing: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('heat_sink', 'Heat Sink', 'Heatsink'),
  },
  z95: {
    slot1: slot('astromech_repair', 'Field Repair', 'Repair'),
    slot2: slot('missile_barrage', 'Concussion Salvo', 'Salvo', 4.6),
  },
  n1: {
    slot1: slot('astromech_repair', 'R2 Astromech', 'Repair'),
    slot2: slot('dual_torpedo', 'Dual Torpedoes', '2x Torp', 3.4),
  },
  delta7: {
    slot1: slot('jedi_focus', 'Force Reflexes', 'Reflex'),
    slot2: slot('force_lightning', 'Force Lightning', 'Force Arc'),
  },
  delta7b: {
    slot1: slot('jedi_focus', 'Force Reflexes', 'Reflex'),
    slot2: slot('force_lightning', 'Force Lightning', 'Force Arc'),
  },
  eta2_anakin: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('force_lightning', 'Force Lightning', 'Force Arc'),
  },
  eta2_obiwan: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('astromech_repair', 'R4-P17 Repair', 'R4 Repair', 12.5),
  },
  eta2_ahsoka: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('jedi_focus', 'Force Reflexes', 'Reflex'),
  },
  eta2_mace: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('force_lightning', 'Vaapad Force Arc', 'Force Arc'),
  },
  eta2_mustafar: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('force_lightning', 'Force Lightning', 'Force Arc'),
  },
  eta2_utapau: {
    slot1: slot('afterburner', 'Radiator Boost', 'Boost'),
    slot2: slot('astromech_repair', 'R4-G9 Repair', 'R4 Repair', 12.5),
  },
  eta2_yoda: {
    slot1: slot('jedi_focus', 'Grand Master Reflex', 'Reflex'),
    slot2: slot('astromech_repair', 'R2-D2 Repair', 'R2 Repair', 11.5),
  },

  // --- Separatist Alliance / CIS (Clone Wars) ---
  vulture: {
    slot1: slot('heat_sink', 'Droid Heat Sink', 'Heatsink'),
    slot2: slot('buzz_droid_rocket', 'Buzz-Droid Pod', 'Buzz Pod'),
  },
  vulture_tpm: {
    slot1: slot('heat_sink', 'Droid Heat Sink', 'Heatsink'),
    slot2: slot('buzz_droid_rocket', 'Buzz-Droid Pod', 'Buzz Pod'),
  },
  tridroid: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('buzz_droid_rocket', 'Buzz-Droid Pod', 'Buzz Pod'),
  },
  hyena: {
    slot1: slot('ecm_jammer', 'ECM Jammer', 'Jammer'),
    slot2: slot('missile_barrage', 'Multi-Torpedo', 'Salvo', 4.0),
  },
  nantex: {
    slot1: slot('afterburner', 'Afterburner', 'Boost'),
    slot2: slot('weapon_overcharge', 'Gimbal Overdrive', 'Overdrive'),
  },
  cis_shuttle: {
    slot1: slot('shield_surge', 'Deflector Surge', 'Shield+'),
    slot2: slot('weapon_overcharge', 'Assault Barrage', 'Barrage'),
  },
};

export function getShipAbilityLoadout(variant: ShipVariant): ShipAbilityLoadout {
  return SHIP_ABILITY_LOADOUTS[variant];
}

export function shipUsesTargetLock(variant: ShipVariant): boolean {
  const l = SHIP_ABILITY_LOADOUTS[variant];
  return SHIP_ABILITY_DEFS[l.slot1.id].usesTargetLock || SHIP_ABILITY_DEFS[l.slot2.id].usesTargetLock;
}
