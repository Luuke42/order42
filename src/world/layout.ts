/**
 * Static layout of Meridian Island Base (Adelphi-style Rebel / Jedi Outpost).
 * All coordinates in metres; +x = east, -z = north.
 */
export interface FlattenZone {
  id: string;
  name: string;
  kind: 'rect' | 'circle';
  cx: number; cz: number;
  hx?: number; hz?: number; // rect half-size
  r?: number;               // circle radius
  height: number | 'auto';
  blend: number;
  paved?: boolean;
}

export const FLATTEN_ZONES: FlattenZone[] = [
  { id: 'town', name: 'Meridian Outpost & Garrison', kind: 'rect', cx: 35, cz: 325, hx: 205, hz: 92, height: 4.2, blend: 72, paved: true },
  { id: 'skyport', name: 'Adelphi Flight Deck', kind: 'circle', cx: -480, cz: 300, r: 132, height: 4.2, blend: 82, paved: true },
  { id: 'circuit', name: 'Podrace Arena Basin', kind: 'rect', cx: 312, cz: 32, hx: 68, hz: 112, height: 14.5, blend: 58 },
  { id: 'temple', name: 'Ancient Jedi Temple', kind: 'circle', cx: -420, cz: -380, r: 85, height: 'auto', blend: 60 },
  { id: 'outpost', name: 'Corsair Listening Post', kind: 'circle', cx: 300, cz: -1150, r: 48, height: 'auto', blend: 24, paved: true },
];

/** Named areas used for HUD / Tactical Map / zone-entry notifications. Checked in order. */
export interface NamedArea { id: string; name: string; x: number; z: number; r: number; color: string }
export const NAMED_AREAS: NamedArea[] = [
  { id: 'garrison', name: 'Garrison & Walker Bay', x: 132, z: 312, r: 78, color: '#7fd4ff' },
  { id: 'town', name: 'Meridian Outpost', x: -12, z: 328, r: 195, color: '#f0dec0' },
  { id: 'skyport', name: 'Adelphi Flight Deck', x: -480, z: 300, r: 155, color: '#6fb3ff' },
  { id: 'circuit', name: 'Meridian Podrace Canyon', x: 470, z: -85, r: 305, color: '#ffad5a' },
  { id: 'temple', name: 'Ancient Jedi Temple', x: -420, z: -380, r: 140, color: '#b58cff' },
  { id: 'outpost', name: 'Corsair Listening Post', x: 300, z: -1150, r: 160, color: '#ff9d3b' },
  { id: 'mount', name: 'Mount Meridian', x: -50, z: -200, r: 200, color: '#c8c8c8' },
  { id: 'canyon', name: 'Red Sandstone Gorge', x: -150, z: -420, r: 260, color: '#d0703c' },
];

/** Canyon centre-line (carved into terrain; floor descends to the north sea). */
export const CANYON: [number, number][] = [
  [-270, -40], [-230, -200], [-150, -400], [-60, -560], [0, -720], [40, -980],
];

export const SEA_STACKS: [number, number, number][] = [
  // x, z, height
  [-260, -930, 75], [-110, -1010, 95], [120, -960, 60], [520, -900, 85], [700, -760, 55],
];

export interface RoadDef { id: string; width: number; points: [number, number][] }
/** No modern asphalt streets on Meridian Island Base. */
export const ROADS: RoadDef[] = [];

/** Podrace Canyon Circuit control points (closed Catmull-Rom), clockwise seen from above. */
export const TRACK_WIDTH = 20;
export const TRACK_POINTS: [number, number][] = [
  [300, 118], [300, -55], [304, -172], [338, -280], [430, -318], [532, -278], [572, -186],
  [650, -214], [688, -108], [652, -16], [568, -6], [505, -48], [452, 12], [524, 84],
  [636, 104], [652, 146], [564, 156], [420, 154], [332, 148],
];

/** Stationary full-scale Imperial Walkers parked on guard at the Garrison Staging Bay. */
export const WALKER_SPAWNS = {
  atat: { x: 118, z: 304, yaw: -Math.PI * 0.60 },
  atst: { x: 88, z: 328, yaw: -Math.PI * 0.44 },
};

export const SPAWNS = {
  player: { x: 0, z: 334, yaw: Math.PI * 0.72 },
  outpostSpeeder: { x: 26, z: 304, yaw: Math.PI * 0.62 },
  speeder: { x: 318, z: 54, yaw: Math.PI },
  podracer: { x: 295, z: 70, yaw: Math.PI },
  podracerSebulba: { x: 305, z: 82, yaw: Math.PI },
  ship: { x: -480, z: 300, yaw: Math.PI * 0.75 },
  awing: { x: -410, z: 360, yaw: Math.PI * 0.75 },
  tieInterceptor: { x: -560, z: 360, yaw: Math.PI * 0.75 },
  ywing: { x: -430, z: 255, yaw: Math.PI * 0.75 },
  tieBomber: { x: -535, z: 255, yaw: Math.PI * 0.75 },
};

export const TEMPLE = { x: -420, z: -380 };

/** Kyber data-shard collectibles: [x, z, heightAboveGround]. */
export const SHARDS: [number, number, number][] = [
  [162, 308, 7.6],      // atop Garrison Command Bunker roof deck
  [-15, 300, 1.2],      // Meridian Outpost market plaza
  [-480, 300, 25],      // above Adelphi Flight Deck (fly or jump off ship)
  [-420, -380, 11],     // Jedi Temple summit
  [-50, -200, 8],       // Mount Meridian peak
  [-150, -400, 3],      // Red Sandstone Gorge floor
  [40, -980, 2],        // Gorge sea mouth
  [300, -1150, 3],      // Corsair Listening Post
  [-110, -1010, 4],     // Tallest sea stack summit
  [688, -108, 1.4],     // Podrace Canyon eastern mesa hairpin
  [-570, -340, 1.4],    // Western Temple ridge trail
  [600, 520, 1.2],      // South-east coral atoll beach
];
