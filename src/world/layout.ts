/**
 * Static layout of Meridian Isle. All coordinates in metres; +x = east, −z = north.
 * Changing these numbers reshapes the island deterministically.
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
  { id: 'town', name: 'Meridian Town', kind: 'rect', cx: 30, cz: 330, hx: 200, hz: 90, height: 4, blend: 70, paved: true },
  { id: 'skyport', name: 'Skyport', kind: 'circle', cx: -480, cz: 300, r: 130, height: 4, blend: 80, paved: true },
  { id: 'circuit', name: 'Meridian Ring', kind: 'rect', cx: 460, cz: -90, hx: 240, hz: 265, height: 'auto', blend: 70 },
  { id: 'temple', name: 'Old Temple Ruins', kind: 'circle', cx: -420, cz: -380, r: 85, height: 'auto', blend: 60 },
  { id: 'outpost', name: 'Corsair Rock', kind: 'circle', cx: 300, cz: -1150, r: 45, height: 'auto', blend: 20 },
];

/** Named areas used for HUD / minimap / (future) zone-entry events. Checked in order. */
export interface NamedArea { id: string; name: string; x: number; z: number; r: number; color: string }
export const NAMED_AREAS: NamedArea[] = [
  { id: 'skatepark', name: 'Concrete Plaza Skatepark', x: 140, z: 310, r: 60, color: '#d9a441' },
  { id: 'town', name: 'Meridian Town', x: 30, z: 330, r: 220, color: '#e8e2d0' },
  { id: 'skyport', name: 'Skyport', x: -480, z: 300, r: 150, color: '#6fb3ff' },
  { id: 'circuit', name: 'Meridian Ring', x: 460, z: -90, r: 300, color: '#ff5a5a' },
  { id: 'temple', name: 'Old Temple Ruins', x: -420, z: -380, r: 140, color: '#b58cff' },
  { id: 'outpost', name: 'Corsair Rock', x: 300, z: -1150, r: 160, color: '#ff9d3b' },
  { id: 'mount', name: 'Mount Meridian', x: -50, z: -200, r: 200, color: '#c8c8c8' },
  { id: 'canyon', name: 'Red Canyon', x: -150, z: -420, r: 260, color: '#d0703c' },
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
export const ROADS: RoadDef[] = [
  {
    id: 'coastal', width: 12,
    points: [
      [-470, 220], [-400, 330], [-300, 375], [-170, 380], [0, 380], [170, 380], [260, 360],
      [340, 300], [390, 230], [420, 168],
    ],
  },
  {
    id: 'mountain', width: 9,
    points: [
      [-520, 175], [-580, 60], [-560, -80], [-620, -230], [-570, -360], [-500, -390],
    ],
  },
];

/** GT3 circuit control points (closed Catmull-Rom), clockwise seen from above. */
export const TRACK_WIDTH = 13;
export const TRACK_POINTS: [number, number][] = [
  [300, 110], [300, -60], [302, -170], [330, -275], [420, -312], [520, -275], [560, -185],
  [640, -215], [675, -110], [640, -20], [560, -10], [500, -50], [450, 10], [520, 80],
  [630, 100], [645, 140], [560, 150], [420, 150], [330, 145],
];

export const SPAWNS = {
  player: { x: 0, z: 330, yaw: Math.PI },
  townCar: { x: -60, z: 380, yaw: Math.PI / 2 },
  trackCar: { x: 300, z: 40, yaw: Math.PI },
  speeder: { x: 311, z: 54, yaw: Math.PI },
  podracer: { x: 300, z: 72, yaw: Math.PI },
  ship: { x: -480, z: 300, yaw: Math.PI * 0.75 },
  awing: { x: -410, z: 360, yaw: Math.PI * 0.75 },
  tieInterceptor: { x: -560, z: 360, yaw: Math.PI * 0.75 },
  ywing: { x: -430, z: 255, yaw: Math.PI * 0.75 },
  tieBomber: { x: -535, z: 255, yaw: Math.PI * 0.75 },
};

export const SKATEPARK = { x: 140, z: 310, w: 100, d: 80 };
export const TEMPLE = { x: -420, z: -380 };

/** Data-shard collectibles: [x, z, heightAboveGround]. */
export const SHARDS: [number, number, number][] = [
  [140, 290, 4.5],      // on top of skatepark halfpipe deck
  [-15, 300, 1.2],      // town plaza
  [-480, 300, 25],      // above skyport pad (fly or jump off ship)
  [-420, -380, 11],     // temple summit
  [-50, -200, 8],       // mount peak
  [-150, -400, 3],      // canyon floor
  [40, -980, 2],        // canyon mouth
  [300, -1150, 3],      // corsair rock
  [-110, -1010, 4],     // tallest sea stack top
  [675, -110, 1.2],     // circuit hairpin
  [-620, -230, 1.2],    // mountain road
  [600, 520, 1.2],      // south-east beach
];
