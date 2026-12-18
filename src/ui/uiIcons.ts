import type { ShipAbilityId } from '../vehicles/shipAbilities';

/**
 * Pure inline SVG vector symbol library for Escape Order 42 in-game touch & HUD buttons.
 * Zero text clutter and zero Unicode emojis - crisp geometric 24x24 vector icons across all modes.
 */

const svgWrap = (inner: string): string =>
  `<svg class="uiSym" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export type UiIconId =
  | 'boost'
  | 'blaster'
  | 'gas'
  | 'brake'
  | 'drift'
  | 'tiltL'
  | 'tiltR'
  | 'shiftUp'
  | 'shiftDown'
  | 'repair'
  | 'reset'
  | 'exit'
  | 'camera'
  | 'chase'
  | 'saber'
  | 'staff'
  | 'holster'
  | 'attack'
  | 'block'
  | 'forceCast'
  | 'forceNext'
  | 'forcePrev'
  | 'forceSpeed'
  | 'forcePush'
  | 'forceGrab'
  | 'forceThrow'
  | 'forceLightning'
  | 'jump'
  | 'roll'
  | 'board'
  | 'ollie'
  | 'push'
  | 'kickflip'
  | 'heelflip'
  | 'treFlip'
  | 'hardflip'
  | 'grab'
  | 'tc'
  | 'pause'
  | 'map'
  | 'help'
  | 'orbit'
  | 'close'
  | 'stickMove'
  | 'stickAim'
  | 'stickFlight'
  | 'stickSteer'
  | 'stickTilt';

export const UI_ICONS: Record<UiIconId, string> = {
  // Twin thruster flame + triple forward overdrive chevron
  boost: svgWrap(
    `<path d="M5 17l7-7 7 7"/><path d="M5 11l7-7 7 7"/><path d="M9 21l3-3 3 3"/>`,
  ),
  // Four-tick starfighter laser bore crosshair + center burst
  blaster: svgWrap(
    `<circle cx="12" cy="12" r="5.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>`,
  ),
  // Throttle / forward acceleration pedal chevron + base bar
  gas: svgWrap(
    `<path d="M12 4l6.5 7.5h-4V20h-5v-8.5h-4L12 4z" fill="currentColor" fill-opacity="0.22"/>`,
  ),
  // Airbrake / brake caliper octagon + dual stop bars
  brake: svgWrap(
    `<path d="M7.8 3.5h8.4l4.3 4.3v8.4l-4.3 4.3H7.8l-4.3-4.3V7.8l4.3-4.3z"/><path d="M9.5 9v6M14.5 9v6"/>`,
  ),
  // Repulsor carve / tire drift S-skid tracks
  drift: svgWrap(
    `<path d="M5 19c0-4.2 5.5-4.8 5.5-9S6 5.5 6 4"/><path d="M13 19c0-4.2 5.5-4.8 5.5-9S14 5.5 14 4"/>`,
  ),
  // Podracer / craft bank roll left
  tiltL: svgWrap(
    `<path d="M4 15l16-6"/><path d="M8.5 6.5C5.8 8 4.2 10.6 4 13.5"/><path d="M4 9.5v4h4"/>`,
  ),
  // Podracer / craft bank roll right
  tiltR: svgWrap(
    `<path d="M4 9l16 6"/><path d="M15.5 6.5c2.7 1.5 4.3 4.1 4.5 7"/><path d="M20 9.5v4h-4"/>`,
  ),
  // Gearbox upshift (+)
  shiftUp: svgWrap(
    `<path d="M7 11l5-5 5 5"/><path d="M12 14v6M9 17h6"/>`,
  ),
  // Gearbox downshift (-)
  shiftDown: svgWrap(
    `<path d="M7 13l5 5 5-5"/><path d="M9 8h6"/>`,
  ),
  // Astromech / pit repair cross + tech ring
  repair: svgWrap(
    `<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9M7.5 12h9"/>`,
  ),
  // Reset to track / respawn circular arrow
  reset: svgWrap(
    `<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4 9.2"/><path d="M4 4.5v4.8h4.8"/>`,
  ),
  // Enter / exit cockpit hatch arrow
  exit: svgWrap(
    `<path d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10"/><path d="M10 12h10M16 8l4 4-4 4"/>`,
  ),
  // Camera cycle lens
  camera: svgWrap(
    `<path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2.4l1.4-2h6.4l1.4 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-9z"/><circle cx="12" cy="12.8" r="3.2"/>`,
  ),
  // Episode II Zam Wesell pursuit target diamond
  chase: svgWrap(
    `<path d="M12 3l9 9-9 9-9-9 9-9z"/><circle cx="12" cy="12" r="2.6"/><path d="M12 6.5v2M12 15.5v2M6.5 12h2M15.5 12h2"/>`,
  ),
  // Ignited single lightsaber
  saber: svgWrap(
    `<path d="M5 19l3.2-3.2"/><path d="M6.2 14.2l3.6 3.6"/><path d="M8.4 15.6L19.5 4.5" stroke-width="2.6"/>`,
  ),
  // Dual-bladed saberstaff
  staff: svgWrap(
    `<path d="M4 20L9.5 14.5"/><path d="M14.5 9.5L20 4"/><path d="M9.5 14.5l5-5" stroke-width="3"/><path d="M8.5 12.5l3 3M12.5 8.5l3 3"/>`,
  ),
  // Holster / extinguish blade downward into hilt
  holster: svgWrap(
    `<rect x="10" y="13.5" width="4" height="7" rx="1"/><path d="M9 13.5h6"/><path d="M12 3.5v7.5M9 8.2l3 3 3-3"/>`,
  ),
  // Saber combo slash arc
  attack: svgWrap(
    `<path d="M4.5 19.5L18.5 5.5" stroke-width="2.4"/><path d="M6 7.5c4.5-3.2 10.5-2.8 12.5 1.5"/><path d="M4.5 16.5l3 3"/>`,
  ),
  // Deflector / saber block parry shield
  block: svgWrap(
    `<path d="M12 3.2l7.5 3v5.4c0 4.6-3.1 7.9-7.5 9.2-4.4-1.3-7.5-4.6-7.5-9.2V6.2l7.5-3z"/><path d="M9 14.5l6-6"/>`,
  ),
  // Cast active Force power radiating wave
  forceCast: svgWrap(
    `<circle cx="7" cy="12" r="2.2" fill="currentColor"/><path d="M11.5 8.2a5.4 5.4 0 0 1 0 7.6"/><path d="M15.2 5.4a9.4 9.4 0 0 1 0 13.2"/><path d="M18.8 3a13 13 0 0 1 0 18"/>`,
  ),
  // Cycle next Force power
  forceNext: svgWrap(
    `<path d="M6 7l5 5-5 5"/><path d="M13 7l5 5-5 5"/>`,
  ),
  // Cycle previous Force power
  forcePrev: svgWrap(
    `<path d="M18 7l-5 5 5 5"/><path d="M11 7l-5 5 5 5"/>`,
  ),
  // Force Speed / Flash sprint lightning-chevron
  forceSpeed: svgWrap(
    `<path d="M13 3L6 13h5.5L10 21l8-10.5h-5.5L13 3z" fill="currentColor" fill-opacity="0.22"/>`,
  ),
  // Force Push kinetic shockwave
  forcePush: svgWrap(
    `<path d="M4 12h9"/><path d="M10 8l4 4-4 4"/><path d="M16 6.5a8 8 0 0 1 0 11"/><path d="M19.2 4.5a11 11 0 0 1 0 15"/>`,
  ),
  // Force Grab telekinesis suspension brackets
  forceGrab: svgWrap(
    `<circle cx="12" cy="12" r="3.2"/><path d="M5 8V5h3M19 8V5h-3M5 16v3h3M19 16v3h-3"/>`,
  ),
  // Lightsaber Throw spinning disc arc
  forceThrow: svgWrap(
    `<path d="M6.5 17.5L17.5 6.5" stroke-width="2.4"/><path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5"/><path d="M12 20.5a8.5 8.5 0 0 1-8.5-8.5"/>`,
  ),
  // Force Lightning branching arc
  forceLightning: svgWrap(
    `<path d="M13.5 2.5L7 12h5l-2.5 9.5L18 11h-5l.5-8.5z"/><path d="M16.5 6.5l3-1.5M5 16.5l3-1.2"/>`,
  ),
  // Force Jump / double-jump upward chevron + ground bar
  jump: svgWrap(
    `<path d="M7 11l5-5.5L17 11"/><path d="M12 5.5V17"/><path d="M6 20h12"/>`,
  ),
  // Dodge Roll / Evade curved tumble arrow
  roll: svgWrap(
    `<path d="M5 15a7 7 0 1 1 12.2 3.2"/><path d="M19.5 13.5l-1.3 5-4.8-1.5"/>`,
  ),
  // Skateboard silhouette
  board: svgWrap(
    `<path d="M3.5 13c1.6 0 2.2 1 3.8 1h9.4c1.6 0 2.2-1 3.8-1"/><circle cx="8" cy="16.8" r="1.6"/><circle cx="16" cy="16.8" r="1.6"/>`,
  ),
  // Ollie pop upward board
  ollie: svgWrap(
    `<path d="M4.5 16.5l15-5"/><circle cx="8.5" cy="17.8" r="1.4"/><circle cx="16.5" cy="15" r="1.4"/><path d="M10 4.5l2-2 2 2M12 2.5V9"/>`,
  ),
  // Skate push forward arrow + deck
  push: svgWrap(
    `<path d="M5 10h13M14 6l4 4-4 4"/><path d="M4.5 17h15"/><circle cx="8" cy="19.5" r="1.3"/><circle cx="16" cy="19.5" r="1.3"/>`,
  ),
  // Kickflip counter-clockwise barrel spin
  kickflip: svgWrap(
    `<ellipse cx="12" cy="12" rx="8" ry="3.2"/><path d="M8 6.5C10.5 4.5 14.5 4.8 16.5 7"/><path d="M7.5 4v3.2h3.2"/>`,
  ),
  // Heelflip clockwise barrel spin
  heelflip: svgWrap(
    `<ellipse cx="12" cy="12" rx="8" ry="3.2"/><path d="M16 6.5C13.5 4.5 9.5 4.8 7.5 7"/><path d="M16.5 4v3.2h-3.2"/>`,
  ),
  // 360 Tre-Flip dual orbit arrows
  treFlip: svgWrap(
    `<circle cx="12" cy="12" r="7.5" stroke-dasharray="10 4"/><path d="M16 4.5l3 .8-.8 3"/><path d="M8 19.5l-3-.8.8-3"/>`,
  ),
  // Hardflip vertical diagonal flip
  hardflip: svgWrap(
    `<path d="M6 18L18 6"/><path d="M8 5.5h10.5V16"/><circle cx="8.5" cy="15.5" r="1.5"/>`,
  ),
  // Indy Grab arched deck + hand grip
  grab: svgWrap(
    `<path d="M4 15.5c3-3 13-3 16 0"/><path d="M12 5v8"/><path d="M9.5 10.5L12 13l2.5-2.5"/>`,
  ),
  // Traction control / stability wheel icon
  tc: svgWrap(
    `<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.2"/><path d="M12 4v5.8M5.2 16l5-2.9M18.8 16l-5-2.9"/>`,
  ),
  // Top-bar Pause (||)
  pause: svgWrap(
    `<rect x="6.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none"/>`,
  ),
  // Top-bar Tactical Map (folded sector grid)
  map: svgWrap(
    `<path d="M3.5 6.5l5.5-2.2 6 2.2 5.5-2.2v13.2l-5.5 2.2-6-2.2-5.5 2.2V6.5z"/><path d="M9 4.3v13.2M15 6.5v13.2"/>`,
  ),
  // Top-bar Controls / Help (?)
  help: svgWrap(
    `<circle cx="12" cy="12" r="8.8"/><path d="M9.6 9.3a2.5 2.5 0 1 1 3.7 2.2c-.9.5-1.3 1-1.3 2"/><circle cx="12" cy="16.8" r="1" fill="currentColor" stroke="none"/>`,
  ),
  // Orbit / Launch to Space Battle (planet ring + ascending starfighter)
  orbit: svgWrap(
    `<circle cx="12" cy="13" r="5.2"/><path d="M3.5 15.2c2.2 1.8 14.8-1.4 17-4.4"/><path d="M16.5 3.5l4 1-1 4"/>`,
  ),
  // Close modal (X)
  close: svgWrap(
    `<path d="M6 6l12 12M18 6L6 18"/>`,
  ),
  // Stick subtle glyphs (zero words)
  stickMove: svgWrap(
    `<path d="M12 4v16M4 12h16M12 4l-2.5 2.5M12 4l2.5 2.5M12 20l-2.5-2.5M12 20l2.5-2.5M4 12l2.5-2.5M4 12l2.5 2.5M20 12l-2.5-2.5M20 12l-2.5 2.5"/>`,
  ),
  stickAim: svgWrap(
    `<circle cx="12" cy="12" r="5.5"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>`,
  ),
  stickFlight: svgWrap(
    `<path d="M12 4v16M9.5 6.5L12 4l2.5 2.5"/><path d="M5 13.5c2-2 12-2 14 0"/><path d="M5 13.5l2-2.2M19 13.5l-2-2.2"/>`,
  ),
  stickSteer: svgWrap(
    `<path d="M3.5 12h17M6.5 9L3.5 12l3 3M17.5 9l3 3-3 3"/>`,
  ),
  stickTilt: svgWrap(
    `<path d="M4.5 14.5l15-5"/><path d="M6.5 8.5A7.5 7.5 0 0 1 17.5 8.5"/>`,
  ),
};

/**
 * Distinct geometric vector icons for all 15 Battlefront II starfighter abilities.
 */
export const SHIP_ABILITY_ICONS: Record<ShipAbilityId, string> = {
  afterburner: UI_ICONS.boost,
  // Astromech dome + repair cross
  astromech_repair: svgWrap(
    `<path d="M6 14a6 6 0 0 1 12 0v5H6v-5z"/><path d="M6 14h12"/><circle cx="12" cy="10.5" r="1.4" fill="currentColor" stroke="none"/><path d="M12 15.5v3M10.5 17h3"/>`,
  ),
  // Hexagonal deflector shield + upward surge chevron
  shield_surge: svgWrap(
    `<path d="M12 2.8l7.5 3v5.6c0 4.7-3.1 8-7.5 9.4-4.4-1.4-7.5-4.7-7.5-9.4V5.8l7.5-3z"/><path d="M9.2 12.5L12 9.5l2.8 3M12 9.5v5.5"/>`,
  ),
  // Sensor radar wave + countermeasure jammer slash
  ecm_jammer: svgWrap(
    `<path d="M6.5 17.5a7.8 7.8 0 0 1 0-11"/><path d="M17.5 6.5a7.8 7.8 0 0 1 0 11"/><circle cx="12" cy="12" r="2"/><path d="M4 20L20 4"/>`,
  ),
  // Stygium Cloak stealth eye-slash phantom diamond
  stygium_cloak: svgWrap(
    `<path d="M2.5 12S6.2 6.5 12 6.5 21.5 12 21.5 12 17.8 17.5 12 17.5 2.5 12 2.5 12z" stroke-dasharray="3 2.5"/><path d="M4.5 19.5L19.5 4.5"/>`,
  ),
  // Jedi Force Reflexes 4-point Force compass star
  jedi_focus: svgWrap(
    `<path d="M12 2.5l2.4 7.1 7.1 2.4-7.1 2.4-2.4 7.1-2.4-7.1-7.1-2.4 7.1-2.4L12 2.5z"/>`,
  ),
  // Slave I Seismic Charge core + equatorial acoustic ring
  seismic_charge: svgWrap(
    `<circle cx="12" cy="12" r="3.4" fill="currentColor" fill-opacity="0.3"/><ellipse cx="12" cy="12" rx="9.5" ry="3.6" transform="rotate(-18 12 12)"/>`,
  ),
  // Heat Sink cooling vents / cryo crystal
  heat_sink: svgWrap(
    `<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/><circle cx="12" cy="12" r="2.4"/>`,
  ),
  // Weapon Overcharge quad-linked laser burst
  weapon_overcharge: svgWrap(
    `<path d="M4 6l5 4M20 6l-5 4M4 18l5-4M20 18l-5-4"/><circle cx="12" cy="12" r="3.2" fill="currentColor" fill-opacity="0.32"/><path d="M12 3v3M12 18v3"/>`,
  ),
  // B-Wing Composite Beam converging 4-emitter prism lance
  composite_beam: svgWrap(
    `<path d="M4 5l6 7-6 7M4 12h6"/><path d="M10 12h11" stroke-width="2.8"/><circle cx="10" cy="12" r="2" fill="currentColor"/>`,
  ),
  // Proton Torpedo warhead + fins
  proton_torpedo: svgWrap(
    `<path d="M18.5 5.5c-2.5 0-5.2 1.2-7.4 3.4L6.5 13.5l4 4 4.6-4.6c2.2-2.2 3.4-4.9 3.4-7.4z"/><path d="M6.5 13.5l-3 .8.8 3 3-.8M10.5 17.5l-.8 3 3 .8.8-3"/>`,
  ),
  // Dual Proton Torpedo twin warheads
  dual_torpedo: svgWrap(
    `<path d="M7 13L15.5 4.5M15.5 4.5h-4M15.5 4.5v4"/><path d="M9.5 19.5L18 11M18 11h-4M18 11v4"/><path d="M4.5 15.5l2-2M7 21l2-2"/>`,
  ),
  // Multi-Missile Barrage triple rocket salvo
  missile_barrage: svgWrap(
    `<path d="M5 13l7-7M12 6H8.8M12 6v3.2"/><path d="M7 18l9-9M16 9h-3.2M16 9v3.2"/><path d="M12 20l7-7M19 13h-3.2M19 13v3.2"/>`,
  ),
  // CIS Buzz Droid sabotage pod
  buzz_droid_rocket: svgWrap(
    `<circle cx="12" cy="12" r="4.2"/><path d="M5 7c2.5 1 3 2.5 3 5s-.5 4-3 5"/><path d="M19 7c-2.5 1-3 2.5-3 5s.5 4 3 5"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/>`,
  ),
  // Force-guided Lightning / Ordinance Strike
  force_lightning: UI_ICONS.forceLightning,
  // SW-4 / Twin Ion Cannon EM discharge ring & bolt
  ion_cannon: svgWrap(
    `<circle cx="12" cy="12" r="7.5" stroke-dasharray="4 2.5"/><path d="M13.5 5L8.5 12h4l-2 7 5-7h-4l2-7z"/>`,
  ),
  // T-47 Harpoon barb trailing a looped tow cable
  tow_cable: svgWrap(
    `<path d="M20 4l-7 7M20 4h-4.6M20 4v4.6"/><path d="M13 11c-3.4 3.4-8.6 1.8-8.6 5.2 0 3.6 8.8 3.6 8.8.4 0-2.6-5-2.6-5 .3 0 2.2 2.8 3.1 5.8 3.1"/>`,
  ),
};

/**
 * Draws a compact 14x14 Canvas2D vector symbol for a Starfighter Ability inside #spaceHud tiles.
 */
export function drawCanvasAbilitySymbol(
  ctx: CanvasRenderingContext2D,
  id: ShipAbilityId,
  cx: number,
  cy: number,
  r: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (id) {
    case 'afterburner': {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.65, cy + r * 0.45);
      ctx.lineTo(cx, cy - r * 0.25);
      ctx.lineTo(cx + r * 0.65, cy + r * 0.45);
      ctx.moveTo(cx - r * 0.65, cy - r * 0.05);
      ctx.lineTo(cx, cy - r * 0.75);
      ctx.lineTo(cx + r * 0.65, cy - r * 0.05);
      ctx.stroke();
      break;
    }
    case 'astromech_repair': {
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2);
      ctx.moveTo(cx, cy - r * 0.42);
      ctx.lineTo(cx, cy + r * 0.42);
      ctx.moveTo(cx - r * 0.42, cy);
      ctx.lineTo(cx + r * 0.42, cy);
      ctx.stroke();
      break;
    }
    case 'shield_surge': {
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.85);
      ctx.lineTo(cx + r * 0.7, cy - r * 0.5);
      ctx.lineTo(cx + r * 0.65, cy + r * 0.25);
      ctx.lineTo(cx, cy + r * 0.85);
      ctx.lineTo(cx - r * 0.65, cy + r * 0.25);
      ctx.lineTo(cx - r * 0.7, cy - r * 0.5);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 'ecm_jammer': {
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.68, -Math.PI * 0.35, Math.PI * 0.35);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.68, Math.PI * 0.65, Math.PI * 1.35);
      ctx.moveTo(cx - r * 0.75, cy + r * 0.75);
      ctx.lineTo(cx + r * 0.75, cy - r * 0.75);
      ctx.stroke();
      break;
    }
    case 'stygium_cloak': {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.85, cy);
      ctx.quadraticCurveTo(cx, cy - r * 0.75, cx + r * 0.85, cy);
      ctx.quadraticCurveTo(cx, cy + r * 0.75, cx - r * 0.85, cy);
      ctx.moveTo(cx - r * 0.7, cy + r * 0.7);
      ctx.lineTo(cx + r * 0.7, cy - r * 0.7);
      ctx.stroke();
      break;
    }
    case 'jedi_focus': {
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.88);
      ctx.lineTo(cx + r * 0.25, cy - r * 0.25);
      ctx.lineTo(cx + r * 0.88, cy);
      ctx.lineTo(cx + r * 0.25, cy + r * 0.25);
      ctx.lineTo(cx, cy + r * 0.88);
      ctx.lineTo(cx - r * 0.25, cy + r * 0.25);
      ctx.lineTo(cx - r * 0.88, cy);
      ctx.lineTo(cx - r * 0.25, cy - r * 0.25);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 'seismic_charge': {
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * 0.9, r * 0.34, -0.32, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'heat_sink': {
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3;
        ctx.moveTo(cx - Math.cos(a) * r * 0.8, cy - Math.sin(a) * r * 0.8);
        ctx.lineTo(cx + Math.cos(a) * r * 0.8, cy + Math.sin(a) * r * 0.8);
      }
      ctx.stroke();
      break;
    }
    case 'weapon_overcharge': {
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.36, 0, Math.PI * 2);
      ctx.moveTo(cx - r * 0.8, cy - r * 0.65);
      ctx.lineTo(cx - r * 0.32, cy - r * 0.25);
      ctx.moveTo(cx + r * 0.8, cy - r * 0.65);
      ctx.lineTo(cx + r * 0.32, cy - r * 0.25);
      ctx.moveTo(cx - r * 0.8, cy + r * 0.65);
      ctx.lineTo(cx - r * 0.32, cy + r * 0.25);
      ctx.moveTo(cx + r * 0.8, cy + r * 0.65);
      ctx.lineTo(cx + r * 0.32, cy + r * 0.25);
      ctx.stroke();
      break;
    }
    case 'tow_cable': {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.05, cy + r * 0.05);
      ctx.lineTo(cx + r * 0.85, cy - r * 0.8);
      ctx.moveTo(cx + r * 0.35, cy - r * 0.8);
      ctx.lineTo(cx + r * 0.85, cy - r * 0.8);
      ctx.lineTo(cx + r * 0.85, cy - r * 0.3);
      ctx.moveTo(cx + r * 0.12, cy + r * 0.42);
      ctx.ellipse(cx - r * 0.34, cy + r * 0.42, r * 0.46, r * 0.34, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'composite_beam': {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.8, cy - r * 0.65);
      ctx.lineTo(cx - r * 0.15, cy);
      ctx.lineTo(cx - r * 0.8, cy + r * 0.65);
      ctx.moveTo(cx - r * 0.15, cy);
      ctx.lineTo(cx + r * 0.9, cy);
      ctx.stroke();
      break;
    }
    case 'proton_torpedo': {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.65, cy + r * 0.65);
      ctx.lineTo(cx + r * 0.65, cy - r * 0.65);
      ctx.moveTo(cx + r * 0.15, cy - r * 0.65);
      ctx.lineTo(cx + r * 0.65, cy - r * 0.65);
      ctx.lineTo(cx + r * 0.65, cy - r * 0.15);
      ctx.stroke();
      break;
    }
    case 'dual_torpedo': {
      for (const off of [-0.28, 0.28]) {
        const ox = cx + off * r;
        const oy = cy + off * r;
        ctx.beginPath();
        ctx.moveTo(ox - r * 0.45, oy + r * 0.45);
        ctx.lineTo(ox + r * 0.45, oy - r * 0.45);
        ctx.moveTo(ox + r * 0.1, oy - r * 0.45);
        ctx.lineTo(ox + r * 0.45, oy - r * 0.45);
        ctx.lineTo(ox + r * 0.45, oy - r * 0.1);
        ctx.stroke();
      }
      break;
    }
    case 'missile_barrage': {
      for (const [ox, oy] of [[-0.35, -0.15], [0, 0.05], [0.35, 0.25]]) {
        ctx.beginPath();
        ctx.moveTo(cx + (ox - 0.35) * r, cy + (oy + 0.35) * r);
        ctx.lineTo(cx + (ox + 0.35) * r, cy + (oy - 0.35) * r);
        ctx.stroke();
      }
      break;
    }
    case 'buzz_droid_rocket': {
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
      ctx.moveTo(cx - r * 0.82, cy - r * 0.45);
      ctx.lineTo(cx - r * 0.45, cy);
      ctx.lineTo(cx - r * 0.82, cy + r * 0.45);
      ctx.moveTo(cx + r * 0.82, cy - r * 0.45);
      ctx.lineTo(cx + r * 0.45, cy);
      ctx.lineTo(cx + r * 0.82, cy + r * 0.45);
      ctx.stroke();
      break;
    }
    case 'force_lightning': {
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.15, cy - r * 0.85);
      ctx.lineTo(cx - r * 0.45, cy + r * 0.05);
      ctx.lineTo(cx + r * 0.08, cy + r * 0.05);
      ctx.lineTo(cx - r * 0.18, cy + r * 0.85);
      ctx.lineTo(cx + r * 0.48, cy - r * 0.08);
      ctx.lineTo(cx - r * 0.05, cy - r * 0.08);
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 'ion_cannon': {
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.16, cy - r * 0.56);
      ctx.lineTo(cx - r * 0.34, cy + r * 0.04);
      ctx.lineTo(cx + r * 0.08, cy + r * 0.04);
      ctx.lineTo(cx - r * 0.16, cy + r * 0.56);
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}
