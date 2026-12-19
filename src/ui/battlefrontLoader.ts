import type { Audio } from '../core/audio';
import { assetUrl } from '../core/assetUrl';
import { getBestGamepad, PAD, readGamepadState } from '../core/input';

export type BattlefrontDestId =
  | 'coruscant'
  | 'hoth'
  | 'scarif'
  | 'kamino'
  | 'death_star'
  | 'order66'
  | 'escape_campaign'
  | 'tython'
  | 'monolith'
  | 'icemoon'
  | 'meridian'
  | 'nonnah'
  | 'sullust'
  | 'corellia'
  | 'kile2'
  | 'geonosis'
  | 'rc_geonosis'
  | 'tatooine'
  | 'malastare'
  | 'naboo'
  | 'cloud_city'
  | 'cloud_city_day'
  | 'lucrehulk_dock'
  | 'endor_executor'
  | 'star_forge'
  | 'korriban_orbit'
  | 'asteroid_cove'
  | 'starkiller_base'
  | 'supremacy_battle'
  | 'vong_coruscant'
  | 'vong_worldship';

interface DestSpec {
  id: BattlefrontDestId;
  planet: string;
  region: string;
  location: string;
  coords: string;
  gx: number; // normalized 0..1 galaxy coordinates on galaxy.jpg
  gy: number;
  px: number; // normalized -1..1 target offset on planet image
  py: number;
  accent: string;
  planetHue: [string, string, string];
}

const PLANET_REL_PATHS: Record<BattlefrontDestId, string> = {
  coruscant: 'assets/maps/coruscant.jpg',
  hoth: 'assets/maps/hoth.jpg',
  scarif: 'assets/maps/scarif.jpg',
  kamino: 'assets/maps/kamino.jpg',
  death_star: 'assets/maps/death_star.jpg',
  order66: 'assets/cards/mission_order66.jpg',
  escape_campaign: 'assets/maps/coruscant.jpg',
  tython: 'assets/maps/tython.jpg',
  monolith: 'assets/maps/tython_night.jpg',
  icemoon: 'assets/maps/icemoon.jpg',
  meridian: 'assets/maps/meridian.jpg',
  nonnah: 'assets/maps/nonnah.jpg',
  sullust: 'assets/maps/sullust.jpg',
  corellia: 'assets/maps/corellia.jpg',
  kile2: 'assets/maps/kile2.jpg',
  geonosis: 'assets/maps/geonosis.jpg',
  rc_geonosis: 'assets/maps/geonosis.jpg',
  tatooine: 'assets/maps/tatooine.jpg',
  malastare: 'assets/maps/malastare.jpg',
  cloud_city: 'assets/maps/cloud_city.jpg',
  cloud_city_day: 'assets/maps/cloud_city.jpg',
  naboo: 'assets/maps/naboo.jpg',
  lucrehulk_dock: 'assets/cards/map_lucrehulk_dock.jpg',
  endor_executor: 'assets/cards/map_endor_executor.jpg',
  star_forge: 'assets/maps/star_forge.jpg',
  korriban_orbit: 'assets/maps/korriban_orbit.jpg',
  asteroid_cove: 'assets/maps/asteroid_cove.jpg',
  starkiller_base: 'assets/maps/starkiller_base.jpg',
  supremacy_battle: 'assets/maps/supremacy_battle.jpg',
  vong_coruscant: 'assets/maps/vong_coruscant.jpg',
  vong_worldship: 'assets/maps/vong_worldship.jpg',
};

export function getGalaxyImageUrl(): string {
  return assetUrl('assets/maps/galaxy.jpg');
}

export function planetImageUrl(id: BattlefrontDestId): string {
  return assetUrl(PLANET_REL_PATHS[id] ?? 'assets/maps/coruscant.jpg');
}

const DESTS: Record<BattlefrontDestId, DestSpec> = {
  coruscant: {
    id: 'coruscant',
    planet: 'CORUSCANT',
    region: 'CORE WORLDS',
    location: 'HIGH ORBIT / CAPITAL FLEET LINE',
    coords: 'GRID L-09 / 00.00 N 00.00 E',
    gx: 0.52,
    gy: 0.48,
    px: 0.10,
    py: 0.14,
    accent: '#78d8ff',
    planetHue: ['#16263d', '#243c5c', '#e6a856'],
  },
  hoth: {
    id: 'hoth',
    planet: 'HOTH',
    region: 'OUTER RIM / ANOAT SECTOR',
    location: 'ECHO VALLEY / REBEL OUTPOST',
    coords: 'GRID K-18 / 64.12 N 18.44 W',
    gx: 0.60,
    gy: 0.81,
    px: -0.18,
    py: 0.04,
    accent: '#a8e4ff',
    planetHue: ['#223e5c', '#5e8fb8', '#d6ecff'],
  },
  scarif: {
    id: 'scarif',
    planet: 'SCARIF',
    region: 'OUTER RIM / ABRION SECTOR',
    location: 'SHIELD GATE & CITADEL ATOLLS',
    coords: 'GRID S-15 / 11.08 N 84.30 E',
    gx: 0.75,
    gy: 0.70,
    px: 0.02,
    py: 0.12,
    accent: '#5ce8dc',
    planetHue: ['#0e4a62', '#1d8ea2', '#42e0c8'],
  },
  kamino: {
    id: 'kamino',
    planet: 'KAMINO',
    region: 'WILD SPACE / RISHI MAZE',
    location: 'TIPOCA CITY / PLATFORM 09',
    coords: 'GRID S-15 / 04.42 S 112.10 E',
    gx: 0.84,
    gy: 0.54,
    px: 0.06,
    py: -0.10,
    accent: '#6cc8ff',
    planetHue: ['#0c2036', '#1b4768', '#5698c4'],
  },
  death_star: {
    id: 'death_star',
    planet: 'DEATH STAR',
    region: 'OUTER RIM / YAVIN SYSTEM',
    location: 'MERIDIAN TRENCH / EXHAUST PORT',
    coords: 'GRID P-06 / BATTLE STATION ORBIT',
    gx: 0.62,
    gy: 0.23,
    px: -0.08,
    py: -0.04,
    accent: '#98d2ff',
    planetHue: ['#161c24', '#384654', '#8ea2b8'],
  },
  order66: {
    id: 'order66',
    planet: 'CORUSCANT',
    region: 'CORE WORLDS / DIRECTIVE 66',
    location: 'JEDI TEMPLE / GRAND COURTYARD',
    coords: 'GRID L-09 / PRIORITY DIRECTIVE 66',
    gx: 0.52,
    gy: 0.48,
    px: -0.16,
    py: -0.10,
    accent: '#ff7a68',
    planetHue: ['#26141a', '#522428', '#d46448'],
  },
  escape_campaign: {
    id: 'escape_campaign',
    planet: 'CORUSCANT DEPTHS',
    region: 'STORY CAMPAIGN / ACTS I - IV',
    location: 'LEVEL 1313 -> ORBIT -> ICE MOON -> TYTHON -> MONOLITH',
    coords: 'GRID L-09 -> UNKNOWN REGIONS',
    gx: 0.52,
    gy: 0.48,
    px: 0.0,
    py: 0.0,
    accent: '#b46cff',
    planetHue: ['#1c1030', '#4a1e96', '#b46cff'],
  },
  tython: {
    id: 'tython',
    planet: 'TYTHON',
    region: 'ACT III // WORLD OF THE WHILLS',
    location: 'CLIFFSIDE SANCTUARY / TEMPLES / WESTERN CLIFFS',
    coords: 'GRID L-10 / UNKNOWN REGIONS',
    gx: 0.44,
    gy: 0.42,
    px: 0.0,
    py: 0.0,
    accent: '#78e8ff',
    planetHue: ['#163248', '#2a6b88', '#8ee6ff'],
  },
  monolith: {
    id: 'monolith',
    planet: 'TYTHON MONOLITH',
    region: 'ACT IV FINALE // THE SHADOW MASTER',
    location: 'NORTHERN OBSIDIAN SUMMIT / WHILLS NEXUS',
    coords: 'GRID L-10 / 84.10 N 00.00 E',
    gx: 0.44,
    gy: 0.38,
    px: 0.0,
    py: -0.06,
    accent: '#ff4464',
    planetHue: ['#1e0c22', '#521432', '#ff4464'],
  },
  icemoon: {
    id: 'icemoon',
    planet: 'ICE MOON',
    region: 'OUTER RIM SANCTUARY',
    location: 'ABANDONED JEDI TEMPLE / HOLOCRON VAULT',
    coords: 'GRID R-04 / UNCHARTED GLACIER',
    gx: 0.78,
    gy: 0.24,
    px: -0.14,
    py: -0.06,
    accent: '#9ee6ff',
    planetHue: ['#1b334c', '#4f7fa8', '#d6ecff'],
  },
  meridian: {
    id: 'meridian',
    planet: 'MERIDIAN ISLE',
    region: 'MID RIM / ARCHIPELAGO SECTOR',
    location: 'OUTPOST PLAZA / GRAND TEMPLE',
    coords: 'GRID O-11 / 28.50 N 41.15 E',
    gx: 0.65,
    gy: 0.38,
    px: 0.04,
    py: 0.06,
    accent: '#58f0c8',
    planetHue: ['#15384c', '#2a6b78', '#8cc8a2'],
  },
  nonnah: {
    id: 'nonnah',
    planet: 'CHORAX',
    region: 'MID RIM / ROGUE SQUADRON M03',
    location: 'CHORAX LAKE BASIN / LAMBDA SHUTTLE NONNAH',
    coords: 'GRID N-14 / 18.42 N 54.16 E',
    gx: 0.46,
    gy: 0.73,
    px: -0.08,
    py: 0.14,
    accent: '#78e8e0',
    planetHue: ['#1b3c46', '#2e686c', '#98bab8'],
  },
  tatooine: {
    id: 'tatooine',
    planet: 'TATOOINE',
    region: 'OUTER RIM / ARKANIS SECTOR',
    location: 'MOS ESPA / BOONTA EVE CIRCUIT',
    coords: 'GRID R-16 / 14.38 S 77.12 E',
    gx: 0.71,
    gy: 0.79,
    px: -0.06,
    py: 0.08,
    accent: '#ffbf5e',
    planetHue: ['#52321c', '#a86e3c', '#f0c888'],
  },
  cloud_city: {
    id: 'cloud_city',
    planet: 'BESPIN',
    region: 'OUTER RIM / GREATER JAVIN',
    location: 'CLOUD CITY / TIBANNA PLATFORMS (SUNSET)',
    coords: 'GRID K-18 / GAS GIANT STRATOSPHERE',
    gx: 0.56,
    gy: 0.77,
    px: -0.06,
    py: 0.04,
    accent: '#ffa84c',
    planetHue: ['#4a2018', '#c86428', '#ffd47e'],
  },
  cloud_city_day: {
    id: 'cloud_city_day',
    planet: 'BESPIN',
    region: 'OUTER RIM / GREATER JAVIN',
    location: 'CLOUD CITY / HIGH NOON DECK',
    coords: 'GRID K-18 / DAYLIGHT GAS GIANT',
    gx: 0.57,
    gy: 0.75,
    px: -0.04,
    py: 0.05,
    accent: '#ffe6a2',
    planetHue: ['#8a7a62', '#dfcaa0', '#fff7df'],
  },
  sullust: {
    id: 'sullust',
    planet: 'SULLUST',
    region: 'OUTER RIM / SULLUSTAN SECTOR',
    location: 'VOLCANIC CALDERA / GEOTHERMAL CAPACITOR',
    coords: 'GRID M-17 / MAGMA RIFT 09',
    gx: 0.51,
    gy: 0.68,
    px: 0.02,
    py: -0.04,
    accent: '#ff7a38',
    planetHue: ['#260d08', '#8c2c12', '#ff8c34'],
  },
  corellia: {
    id: 'corellia',
    planet: 'CORELLIA',
    region: 'CORE WORLDS / ROGUE SQUADRON M04',
    location: 'CORONET CITY BAY / SPACEPORT HARBOR',
    coords: 'GRID M-11 / 21.14 N 104.08 E',
    gx: 0.55,
    gy: 0.54,
    px: -0.06,
    py: 0.08,
    accent: '#ffbe66',
    planetHue: ['#1c2842', '#525870', '#f0a658'],
  },
  kile2: {
    id: 'kile2',
    planet: 'KILE II',
    region: 'OUTER RIM / ROGUE SQUADRON M08',
    location: 'SANDSTONE CANYONS / IMPERIAL SPACEPORT MESA',
    coords: 'GRID Q-14 / RED CANYON SECTOR 08',
    gx: 0.68,
    gy: 0.62,
    px: 0.04,
    py: -0.05,
    accent: '#ff9652',
    planetHue: ['#482012', '#a85228', '#f2a464'],
  },
  geonosis: {
    id: 'geonosis',
    planet: 'GEONOSIS',
    region: 'OUTER RIM / ARKANIS SECTOR',
    location: 'RED SPIRE CANYON / SABAOTH FOUNDRY BASIN',
    coords: 'GRID R-16 / STALGASIN APPROACH',
    gx: 0.78,
    gy: 0.74,
    px: 0.04,
    py: -0.02,
    accent: '#ff884a',
    planetHue: ['#38140b', '#9e3f1c', '#f29e5e'],
  },
  rc_geonosis: {
    id: 'rc_geonosis',
    planet: 'GEONOSIS',
    region: 'OUTER RIM / DELTA SQUAD DEPLOYMENT',
    location: 'STALGASIN HIVE / SUBTERRANEAN CHASM',
    coords: 'GRID R-16 / DEEP HIVE CONDUIT SECTOR',
    gx: 0.78,
    gy: 0.74,
    px: -0.06,
    py: 0.08,
    accent: '#5ce8ff',
    planetHue: ['#280e08', '#862e14', '#5ce8ff'],
  },
  malastare: {
    id: 'malastare',
    planet: 'MALASTARE',
    region: 'MID RIM / DUSTIG SECTOR',
    location: 'DUG SOVEREIGN SPEEDWAY / METHANE SEA',
    coords: 'GRID N-16 / PIXELITO CIRCUIT',
    gx: 0.58,
    gy: 0.63,
    px: -0.04,
    py: 0.05,
    accent: '#46f0b0',
    planetHue: ['#0e2a24', '#1d6e58', '#68f2c2'],
  },
  lucrehulk_dock: {
    id: 'lucrehulk_dock',
    planet: 'ORBITAL RING-DOCK',
    region: 'MID RIM / LOW PLANET ORBIT',
    location: 'SPACE ELEVATOR TIERS / 3 DOCKED LUCREHULKS',
    coords: 'GRID P-09 / RING STATION 03',
    gx: 0.67,
    gy: 0.45,
    px: 0.04,
    py: 0.06,
    accent: '#78d8ff',
    planetHue: ['#12263c', '#2a5a7e', '#d8a866'],
  },
  naboo: {
    id: 'naboo',
    planet: 'NABOO',
    region: 'MID RIM / CHOMMELL SECTOR',
    location: 'LOW ORBIT / VUUTUN PALAA LUCREHULK',
    coords: 'GRID O-17 / DROIDS CONTROL SHIP',
    gx: 0.60,
    gy: 0.72,
    px: 0.05,
    py: -0.04,
    accent: '#4de8a4',
    planetHue: ['#0c354c', '#1c7864', '#86f4c4'],
  },
  endor_executor: {
    id: 'endor_executor',
    planet: 'ENDOR',
    region: 'OUTER RIM / MODELL SECTOR',
    location: 'FOREST MOON ORBIT / EXECUTOR SSD',
    coords: 'GRID H-16 / SANCTUARY MOON',
    gx: 0.24,
    gy: 0.72,
    px: 0.04,
    py: -0.04,
    accent: '#66f098',
    planetHue: ['#0e2b1d', '#246b42', '#66f098'],
  },
  star_forge: {
    id: 'star_forge',
    planet: 'LEHON / STAR FORGE',
    region: 'UNKNOWN REGIONS / RAKATA ARCHIPELAGO',
    location: 'SOLAR ORBIT / RAKATAN FORGE CORE',
    coords: 'GRID G-11 / OLD REPUBLIC',
    gx: 0.34,
    gy: 0.62,
    px: 0.04,
    py: -0.06,
    accent: '#ffb048',
    planetHue: ['#2c1206', '#9a3c10', '#ffc05c'],
  },
  korriban_orbit: {
    id: 'korriban_orbit',
    planet: 'KORRIBAN',
    region: 'OUTER RIM / HORUSET SYSTEM',
    location: 'HIGH ORBIT / SITH FLEET BLOCKADE',
    coords: 'GRID R-05 / OLD REPUBLIC',
    gx: 0.69,
    gy: 0.22,
    px: -0.06,
    py: 0.05,
    accent: '#ff6454',
    planetHue: ['#24090c', '#6e1e1a', '#ff7c52'],
  },
  asteroid_cove: {
    id: 'asteroid_cove',
    planet: 'ANOAT ASTEROID BELT',
    region: 'OUTER RIM / HOTH SECTOR',
    location: 'SMUGGLER COVE / ASTEROID STATION',
    coords: 'GRID K-18 / GALACTIC CIVIL WAR',
    gx: 0.57,
    gy: 0.79,
    px: 0.08,
    py: 0.02,
    accent: '#8cc4ff',
    planetHue: ['#121d2d', '#314c6e', '#98c8f4'],
  },
  starkiller_base: {
    id: 'starkiller_base',
    planet: 'STARKILLER BASE',
    region: 'UNKNOWN REGIONS / ILUM SYSTEM',
    location: 'THERMAL OSCILLATOR / TRENCH APPROACH',
    coords: 'GRID G-07 / SEQUEL ERA',
    gx: 0.28,
    gy: 0.36,
    px: -0.08,
    py: 0.04,
    accent: '#ff7060',
    planetHue: ['#101c2d', '#36587c', '#d8f0ff'],
  },
  supremacy_battle: {
    id: 'supremacy_battle',
    planet: 'CRAIT ORBIT',
    region: 'OUTER RIM / RESISTANCE LINE',
    location: 'MEGA-CLASS STAR DREADNOUGHT SUPREMACY',
    coords: 'GRID N-17 / SEQUEL ERA',
    gx: 0.54,
    gy: 0.85,
    px: 0.06,
    py: -0.05,
    accent: '#96c8ff',
    planetHue: ['#0e1522', '#283c54', '#a4c8f0'],
  },
  vong_coruscant: {
    id: 'vong_coruscant',
    planet: 'CORUSCANT SIEGE',
    region: 'CORE WORLDS / YUUZHAN VONG WAR',
    location: 'ORBITAL DEFENSE LINE / DOVIN BASAL FLEET',
    coords: 'GRID L-09 / NEW JEDI ORDER',
    gx: 0.52,
    gy: 0.48,
    px: 0.10,
    py: 0.10,
    accent: '#ff9648',
    planetHue: ['#26120c', '#6e2816', '#ff9e4a'],
  },
  vong_worldship: {
    id: 'vong_worldship',
    planet: 'KOROS STROHNA',
    region: 'OUTER RIM / EXTRA-GALACTIC CORRIDOR',
    location: 'VONG WORLDSHIP / BIOLOGICAL HULL',
    coords: 'GRID S-07 / NEW JEDI ORDER',
    gx: 0.81,
    gy: 0.33,
    px: -0.05,
    py: -0.06,
    accent: '#d47aff',
    planetHue: ['#1e0c2a', '#502068', '#d47aff'],
  },
};

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Authentic 2005 Star Wars Battlefront tactical holographic loading animation:
 * Stage 1 (0.00 - 1.15s): Spiral Arm Galaxy Map -> target star system lock & zoom
 * Stage 2 (1.15 - 2.30s): Planet Orbital Artwork -> theater lock & zoom
 * Stage 3 (2.30 - 3.25s): Exact Location tactical schematic -> deploy fade-out
 */
export class BattlefrontLoader {
  private wrap: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private raf = 0;
  private active = false;
  private galaxyImg: HTMLImageElement;
  private planetImgs: Partial<Record<BattlefrontDestId, HTMLImageElement>> = {};

  constructor() {
    this.wrap = document.createElement('div');
    this.wrap.id = 'bfLoader';
    this.wrap.style.cssText =
      'position:fixed;inset:0;z-index:40;display:none;background:#03050a;pointer-events:auto;transition:opacity 0.28s ease-out;';
    this.canvas = document.createElement('canvas');
    this.canvas.style.cssText = 'display:block;width:100%;height:100%;';
    this.wrap.appendChild(this.canvas);
    document.body.appendChild(this.wrap);
    this.ctx = this.canvas.getContext('2d');

    this.galaxyImg = new Image();
    this.ensureImagesLoaded();
  }

  private ensureImagesLoaded(targetId?: BattlefrontDestId): Promise<void> {
    const gUrl = getGalaxyImageUrl();
    if (this.galaxyImg.getAttribute('src') !== gUrl) {
      this.galaxyImg.src = gUrl;
    }
    const allIds = Object.keys(PLANET_REL_PATHS) as BattlefrontDestId[];
    for (const id of allIds) {
      const url = planetImageUrl(id);
      let img = this.planetImgs[id];
      if (!img) {
        img = new Image();
        this.planetImgs[id] = img;
      }
      if (img.getAttribute('src') !== url) {
        img.src = url;
      }
    }

    const waitImg = (im?: HTMLImageElement): Promise<void> => {
      if (!im || (im.complete && im.naturalWidth > 0)) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => resolve();
        im.addEventListener('load', done, { once: true });
        im.addEventListener('error', done, { once: true });
        setTimeout(done, 240);
      });
    };

    return Promise.all([
      waitImg(this.galaxyImg),
      targetId ? waitImg(this.planetImgs[targetId]) : Promise.resolve(),
    ]).then(() => {});
  }

  private drawCoverImage(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    W: number,
    H: number,
  ): void {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (iw <= 0 || ih <= 0) return;
    const scale = Math.max(W / iw, H / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(img, (W - dw) * 0.5, (H - dh) * 0.5, dw, dh);
  }

  isActive(): boolean {
    return this.active;
  }

  /**
   * Play the 3-stage Galaxy -> Planet -> Location zoom while running `onReadyMidway`
   * behind the opaque overlay so the level is initialized before the zoom completes.
   */
  play(
    destId: BattlefrontDestId,
    audio: Audio,
    onReadyMidway: () => void,
    onDone: () => void,
  ): void {
    if (this.active) {
      cancelAnimationFrame(this.raf);
    }
    this.active = true;
    const spec = DESTS[destId];
    this.wrap.style.display = 'block';
    this.wrap.style.opacity = '1';

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.max(320, Math.round(innerWidth * dpr));
    this.canvas.height = Math.max(200, Math.round(innerHeight * dpr));

    let cancelAudio = () => {};
    let elapsed = 0;
    let prevMs = performance.now();
    const TOTAL_S = 3.25;
    let finished = false;
    let initialized = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(this.raf);
      window.removeEventListener('keydown', onSkip);
      this.wrap.removeEventListener('pointerdown', onSkip);
      if (!initialized) {
        initialized = true;
        onReadyMidway();
      }
      this.wrap.style.opacity = '0';
      setTimeout(() => {
        this.wrap.style.display = 'none';
        this.active = false;
      }, 280);
      onDone();
    };

    const onSkip = (e: Event) => {
      if (e instanceof KeyboardEvent && e.code !== 'Space' && e.code !== 'Enter' && e.code !== 'Escape') return;
      if (elapsed < 0.45) return;
      cancelAudio();
      finish();
    };
    window.addEventListener('keydown', onSkip);
    this.wrap.addEventListener('pointerdown', onSkip);

    this.ensureImagesLoaded(destId).then(() => {
      if (finished) return;
      this.drawFrame(spec, 0, TOTAL_S);
      requestAnimationFrame(() => {
        if (finished) return;
        if (!initialized) {
          initialized = true;
          onReadyMidway();
        }
        cancelAudio = audio && typeof audio.battlefrontLoadSeq === 'function' ? audio.battlefrontLoadSeq() : () => {};
        prevMs = performance.now();
        let padReleasedSinceStart = false;
        const tick = () => {
          if (finished) return;
          const now = performance.now();
          const dt = Math.min(0.05, Math.max(0, (now - prevMs) / 1000));
          prevMs = now;
          elapsed += dt;
          const gp = getBestGamepad();
          if (gp) {
            const st = readGamepadState(gp);
            const skipPressed = !!(st.buttons[PAD.A] || st.buttons[PAD.B] || st.buttons[PAD.START]);
            if (!skipPressed) {
              padReleasedSinceStart = true;
            } else if (padReleasedSinceStart && elapsed >= 0.5) {
              cancelAudio();
              finish();
              return;
            }
          }
          this.drawFrame(spec, elapsed, TOTAL_S);
          if (elapsed >= TOTAL_S) {
            finish();
            return;
          }
          this.raf = requestAnimationFrame(tick);
        };
        this.raf = requestAnimationFrame(tick);
      });
    });
  }

  private drawFrame(spec: DestSpec, t: number, total: number): void {
    if (!this || !this.ctx || !spec) return;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const cx = W * 0.5;
    const cy = H * 0.5;
    const minD = Math.min(W, H);

    ctx.fillStyle = '#03050a';
    ctx.fillRect(0, 0, W, H);

    if (t < 1.24) {
      const alpha = t > 1.04 ? Math.max(0, 1 - (t - 1.04) / 0.2) : 1;
      this.drawGalaxyStage(ctx, W, H, minD, spec, t, alpha);
    }
    if (t >= 1.02 && t < 2.38) {
      const fadeIn = Math.min(1, (t - 1.02) / 0.18);
      const fadeOut = t > 2.18 ? Math.max(0, 1 - (t - 2.18) / 0.2) : 1;
      this.drawPlanetStage(ctx, W, H, minD, spec, t - 1.12, fadeIn * fadeOut);
    }
    if (t >= 2.16) {
      const fadeIn = Math.min(1, (t - 2.16) / 0.20);
      this.drawLocationStage(ctx, W, H, minD, spec, t - 2.25, fadeIn);
    }

    this.drawChrome(ctx, W, H, cx, cy, minD, spec, t, total);
  }

  private drawReticle(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    color: string,
    pulse: number,
  ): void {
    const s = size;
    const b = s * 0.34;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - s, y - s + b); ctx.lineTo(x - s, y - s); ctx.lineTo(x - s + b, y - s);
    ctx.moveTo(x + s - b, y - s); ctx.lineTo(x + s, y - s); ctx.lineTo(x + s, y - s + b);
    ctx.moveTo(x - s, y + s - b); ctx.lineTo(x - s, y + s); ctx.lineTo(x - s + b, y + s);
    ctx.moveTo(x + s - b, y + s); ctx.lineTo(x + s, y + s); ctx.lineTo(x + s, y + s - b);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(220, 246, 255, 0.78)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x - s * 1.35, y); ctx.lineTo(x - s * 0.4, y);
    ctx.moveTo(x + s * 0.4, y); ctx.lineTo(x + s * 1.35, y);
    ctx.moveTo(x, y - s * 1.35); ctx.lineTo(x, y - s * 0.4);
    ctx.moveTo(x, y + s * 0.4); ctx.lineTo(x, y + s * 1.35);
    ctx.stroke();

    if (pulse > 0) {
      const r = s * (1 + pulse * 2.2);
      ctx.strokeStyle = color;
      ctx.globalAlpha *= Math.max(0, 1 - pulse);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawGalaxyStage(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    minD: number,
    spec: DestSpec,
    t: number,
    alpha: number,
  ): void {
    const zoomPhase = Math.max(0, Math.min(1, (t - 0.76) / 0.44));
    const zoom = 1 + easeInOutCubic(zoomPhase) * 8.5;
    const tx = spec.gx * W;
    const ty = spec.gy * H;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(W * 0.5, H * 0.5);
    ctx.scale(zoom, zoom);
    ctx.translate(-((W * 0.5) * (1 - zoomPhase) + tx * zoomPhase), -((H * 0.5) * (1 - zoomPhase) + ty * zoomPhase));

    const hasGalaxyImg = this.galaxyImg.complete && this.galaxyImg.naturalWidth > 0;
    if (hasGalaxyImg) {
      // Render the Spiral Arm Galaxy photograph cleanly in full natural contrast & color
      this.drawCoverImage(ctx, this.galaxyImg, W, H);
    }

    // Soft additive spiral-sector glow around the selected star system
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const glowR = (minD * 0.14) / Math.sqrt(zoom);
    const sg = ctx.createRadialGradient(tx, ty, 1, tx, ty, glowR);
    sg.addColorStop(0, spec.accent + '66');
    sg.addColorStop(0.45, spec.accent + '22');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(tx, ty, glowR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Target star system beacon & locking reticle
    ctx.globalAlpha = alpha;
    const lockT = Math.min(1, t / 0.55);
    const retSize = (44 - easeOutCubic(lockT) * 22) / Math.sqrt(zoom);
    const ping = (t * 2.2) % 1;

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(tx, ty, 4.2 / Math.sqrt(zoom), 0, Math.PI * 2);
    ctx.fill();

    this.drawReticle(ctx, tx, ty, retSize, spec.accent, ping);

    if (zoomPhase < 0.45) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
      ctx.shadowBlur = 8;
      ctx.font = `700 ${Math.round(minD * 0.019)}px "Segoe UI", Consolas, monospace`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(spec.planet, tx + retSize + 10, ty - 4);
      ctx.font = `600 ${Math.round(minD * 0.013)}px "Segoe UI", Consolas, monospace`;
      ctx.fillStyle = spec.accent;
      ctx.fillText(spec.region, tx + retSize + 10, ty + 14);
      ctx.restore();
    }
    ctx.restore();
  }

  private drawPlanetStage(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    minD: number,
    spec: DestSpec,
    lt: number,
    alpha: number,
  ): void {
    const pImg = this.planetImgs[spec.id];
    const hasPlanetImg = !!(pImg && pImg.complete && pImg.naturalWidth > 0);
    const enterZoom = 0.96 + easeOutCubic(Math.min(1, Math.max(0, lt / 0.45))) * 0.08;
    const exitPhase = Math.max(0, Math.min(1, (lt - 0.84) / 0.38));
    const zoom = enterZoom * (1 + easeInOutCubic(exitPhase) * 3.6);

    const tx = W * (0.5 + spec.px * 0.72);
    const ty = H * (0.5 + spec.py * 0.72);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(W * 0.5, H * 0.5);
    ctx.scale(zoom, zoom);
    ctx.translate(-((W * 0.5) * (1 - exitPhase) + tx * exitPhase), -((H * 0.5) * (1 - exitPhase) + ty * exitPhase));

    if (hasPlanetImg && pImg) {
      this.drawCoverImage(ctx, pImg, W, H);
      // Light edge vignette only at outer frame edges so top-left text stays readable
      const vig = ctx.createRadialGradient(tx, ty, minD * 0.22, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
      vig.addColorStop(0, 'rgba(4, 10, 20, 0)');
      vig.addColorStop(1, 'rgba(2, 5, 12, 0.42)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = 'rgba(168, 228, 255, 0.24)';
      ctx.lineWidth = 1.2 / Math.sqrt(zoom);
      for (const rr of [minD * 0.10, minD * 0.19]) {
        ctx.beginPath();
        ctx.arc(tx, ty, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    const lockT = Math.min(1, Math.max(0, lt / 0.48));
    const retSize = (42 - easeOutCubic(lockT) * 18) / Math.sqrt(zoom);
    const ping = (Math.max(0, lt) * 2.5) % 1;
    this.drawReticle(ctx, tx, ty, retSize, '#ffffff', ping);

    if (exitPhase < 0.35) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
      ctx.shadowBlur = 8;
      ctx.font = `700 ${Math.round(minD * 0.017)}px "Segoe UI", Consolas, monospace`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(spec.location, tx + retSize + 12, ty + 4);
      ctx.restore();
    }
    ctx.restore();
  }

  private drawLocationStage(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    minD: number,
    spec: DestSpec,
    lt: number,
    alpha: number,
  ): void {
    const enterZoom = 0.55 + easeOutCubic(Math.min(1, Math.max(0, lt / 0.42))) * 0.45;
    const cx = W * 0.5;
    const cy = H * 0.5;
    const S = minD * 0.36;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Zoomed orbital planet artwork backdrop behind the tactical schematic
    const pImg = this.planetImgs[spec.id];
    if (pImg && pImg.complete && pImg.naturalWidth > 0) {
      ctx.save();
      const bgZoom = 2.35 + Math.max(0, lt) * 0.45;
      const focusX = W * (0.5 + spec.px * 0.72);
      const focusY = H * (0.5 + spec.py * 0.72);
      ctx.translate(cx, cy);
      ctx.scale(bgZoom, bgZoom);
      ctx.translate(-focusX, -focusY);
      ctx.globalAlpha = alpha * 0.44;
      this.drawCoverImage(ctx, pImg, W, H);
      ctx.restore();
    }

    ctx.translate(cx, cy);
    ctx.scale(enterZoom, enterZoom);

    ctx.strokeStyle = 'rgba(95, 206, 255, 0.22)';
    ctx.lineWidth = 1.2;
    for (const r of [S * 0.38, S * 0.72, S * 1.05]) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.strokeStyle = spec.accent;
    ctx.fillStyle = spec.accent + '22';
    ctx.lineWidth = 2;

    if (spec.id === 'coruscant') {
      for (const sx of [-S * 0.42, S * 0.42]) {
        ctx.beginPath();
        ctx.moveTo(sx, -S * 0.14);
        ctx.lineTo(sx - S * 0.18, -S * 0.62);
        ctx.lineTo(sx + S * 0.18, -S * 0.62);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(sx, S * 0.44, S * 0.12, S * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (spec.id === 'hoth' || spec.id === 'icemoon') {
      ctx.beginPath();
      ctx.arc(0, -S * 0.48, S * 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      for (const ax of [-S * 0.42, 0, S * 0.42]) {
        ctx.strokeRect(ax - 12, S * 0.18, 24, 34);
        ctx.beginPath();
        ctx.moveTo(ax, S * 0.14);
        ctx.lineTo(ax, -S * 0.22);
        ctx.stroke();
      }
    } else if (spec.id === 'scarif') {
      for (const [ax, ay, ar] of [[0, -0.1, 0.24], [-0.45, 0.32, 0.16], [0.48, 0.26, 0.18], [-0.52, -0.35, 0.15], [0.46, -0.38, 0.14]]) {
        ctx.beginPath();
        ctx.arc(ax * S, ay * S, ar * S, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, -0.1 * S, S * 0.08, 0, Math.PI * 2);
      ctx.stroke();
    } else if (spec.id === 'kamino') {
      const pads: [number, number][] = [[0, 0], [-0.55, -0.18], [0.55, -0.18], [-0.42, 0.42], [0.42, 0.42], [0, -0.62]];
      ctx.beginPath();
      for (let i = 1; i < pads.length; i++) {
        ctx.moveTo(0, 0);
        ctx.lineTo(pads[i][0] * S, pads[i][1] * S);
      }
      ctx.stroke();
      for (const [px, py] of pads) {
        ctx.beginPath();
        ctx.arc(px * S, py * S, S * 0.14, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (spec.id === 'cloud_city' || spec.id === 'cloud_city_day') {
      // Cloud City saucer & vertical unipod stalk + 6 surrounding Tibanna gas platform clusters
      ctx.beginPath();
      ctx.ellipse(0, -S * 0.44, S * 0.46, S * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -S * 0.32);
      ctx.lineTo(0, S * 0.22);
      ctx.stroke();
      const rigs: [number, number][] = [
        [-0.56, -0.06], [0, -0.02], [0.56, -0.06],
        [-0.48, 0.44], [0, 0.52], [0.48, 0.44],
      ];
      for (const [rx, ry] of rigs) {
        ctx.beginPath();
        ctx.arc(rx * S, ry * S, S * 0.10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (spec.id === 'death_star') {
      ctx.strokeRect(-S * 0.16, -S * 0.85, S * 0.32, S * 1.70);
      ctx.fillRect(-S * 0.16, -S * 0.85, S * 0.32, S * 1.70);
      ctx.beginPath();
      ctx.arc(0, -S * 0.58, S * 0.10, 0, Math.PI * 2);
      ctx.stroke();
      for (const [tx, ty] of [[-0.46, -0.32], [0.46, -0.32], [-0.46, 0.28], [0.46, 0.28]]) {
        ctx.strokeRect(tx * S - 10, ty * S - 10, 20, 20);
      }
    } else if (spec.id === 'lucrehulk_dock') {
      // Central Space Elevator column + 3 staggered docking rings + 3 radially berthed Lucrehulk ring-battleships
      ctx.beginPath();
      ctx.arc(0, 0, S * 0.14, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      for (const rr of [S * 0.34, S * 0.54]) {
        ctx.beginPath();
        ctx.arc(0, 0, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI * 0.5 + (i * Math.PI * 2) / 3;
        const lx = Math.cos(a) * S * 0.72;
        const ly = Math.sin(a) * S * 0.72;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * S * 0.14, Math.sin(a) * S * 0.14);
        ctx.lineTo(Math.cos(a) * S * 0.54, Math.sin(a) * S * 0.54);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(lx, ly, S * 0.18, a + 0.45, a + Math.PI * 2 - 0.45);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(lx, ly, S * 0.06, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (spec.id === 'endor_executor') {
      // Colossal Executor dagger-wedge hull + twin bridge shield domes + Death Star II arc + flanking Rebel cruisers
      ctx.beginPath();
      ctx.moveTo(0, S * 0.74);
      ctx.lineTo(-S * 0.24, -S * 0.34);
      ctx.lineTo(-S * 0.08, -S * 0.72);
      ctx.lineTo(S * 0.08, -S * 0.72);
      ctx.lineTo(S * 0.24, -S * 0.34);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Twin command bridge deflector shield domes
      for (const dx of [-S * 0.08, S * 0.08]) {
        ctx.beginPath();
        ctx.arc(dx, -S * 0.34, S * 0.045, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Partially constructed Death Star II silhouette in upper quadrant
      ctx.beginPath();
      ctx.arc(-S * 0.62, -S * 0.52, S * 0.22, 0.35, Math.PI * 1.65);
      ctx.stroke();
      // Rebel capital line ahead of bow
      for (const rx of [-S * 0.44, S * 0.44]) {
        ctx.beginPath();
        ctx.ellipse(rx, S * 0.48, S * 0.08, S * 0.18, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (spec.id === 'naboo') {
      // Colossal Lucrehulk C-ring battleship with open bow jaws, central reactor core sphere & aft escape corridor
      ctx.beginPath();
      ctx.arc(0, -S * 0.08, S * 0.62, Math.PI * 0.68, Math.PI * 2.32);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -S * 0.08, S * 0.34, Math.PI * 0.72, Math.PI * 2.28);
      ctx.stroke();
      // Central core sphere & exposed main reactor ring
      ctx.beginPath();
      ctx.arc(0, -S * 0.08, S * 0.19, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Open bow hangar & aft escape tunnel sightlines
      ctx.beginPath();
      ctx.moveTo(-S * 0.07, S * 0.56);
      ctx.lineTo(-S * 0.07, -S * 0.76);
      ctx.moveTo(S * 0.07, S * 0.56);
      ctx.lineTo(S * 0.07, -S * 0.76);
      ctx.stroke();
      // Flanking Royal Naboo escort corvettes at bow approach
      for (const rx of [-S * 0.38, S * 0.38]) {
        ctx.beginPath();
        ctx.ellipse(rx, S * 0.64, S * 0.07, S * 0.14, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (spec.id === 'corellia') {
      // Coronet waterfront skyline, coastal bridge span & outer harbor jamming blockade line
      ctx.strokeRect(-S * 0.72, -S * 0.62, S * 0.28, S * 1.24);
      ctx.fillRect(-S * 0.72, -S * 0.62, S * 0.28, S * 1.24);
      ctx.beginPath();
      ctx.moveTo(-S * 0.44, 0);
      ctx.lineTo(S * 0.54, 0);
      ctx.moveTo(-S * 0.36, -S * 0.44);
      ctx.lineTo(S * 0.44, -S * 0.44);
      ctx.stroke();
      for (const jx of [-0.32, 0, 0.32]) {
        ctx.beginPath();
        ctx.arc(jx * S, -S * 0.44, S * 0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else if (spec.id === 'kile2') {
      // Sandstone canyon approach leading to Kile II Spaceport mesa & Command Center
      ctx.beginPath();
      ctx.moveTo(-S * 0.24, S * 0.72);
      ctx.bezierCurveTo(-S * 0.40, S * 0.34, S * 0.02, S * 0.06, -S * 0.22, -S * 0.22);
      ctx.moveTo(S * 0.24, S * 0.72);
      ctx.bezierCurveTo(S * 0.08, S * 0.34, S * 0.46, S * 0.06, S * 0.22, -S * 0.22);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -S * 0.44, S * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeRect(-S * 0.10, -S * 0.54, S * 0.20, S * 0.20);
    } else if (spec.id === 'nonnah') {
      // Winding Barkhesh canyon walls + downed CR90 Nonnah + 4-vehicle Rebel convoy route to GR-75 pad
      ctx.beginPath();
      ctx.moveTo(-S * 0.22, S * 0.72);
      ctx.bezierCurveTo(-S * 0.36, S * 0.22, -S * 0.04, -S * 0.24, -S * 0.24, -S * 0.68);
      ctx.moveTo(S * 0.22, S * 0.72);
      ctx.bezierCurveTo(S * 0.08, S * 0.22, S * 0.40, -S * 0.24, S * 0.20, -S * 0.68);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, S * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(-S * 0.10, -S * 0.64, S * 0.08, S * 0.15, 0, 0, Math.PI * 2);
      ctx.ellipse(S * 0.08, -S * 0.64, S * 0.08, S * 0.15, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.rect(-S * 0.26, -S * 0.48, S * 0.52, S * 0.34);
      ctx.moveTo(0, -S * 0.14);
      ctx.lineTo(0, S * 0.52);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, S * 0.52, S * 0.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    const lockT = Math.min(1, Math.max(0, lt / 0.48));
    const retSize = 54 - easeOutCubic(lockT) * 28;
    this.drawReticle(ctx, 0, 0, retSize, '#ffffff', (Math.max(0, lt) * 2.8) % 1);
    ctx.restore();
  }

  private drawChrome(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    _cx: number,
    _cy: number,
    minD: number,
    spec: DestSpec,
    t: number,
    total: number,
  ): void {
    const pad = Math.round(minD * 0.05);
    const stageIdx = t < 1.15 ? 1 : t < 2.28 ? 2 : 3;
    const stageText =
      stageIdx === 1
        ? '01 / GALACTIC SECTOR LOCK'
        : stageIdx === 2
          ? '02 / PLANETARY ORBIT INSERTION'
          : '03 / DROP ZONE CONFIRMED - DEPLOYING';

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
    ctx.shadowBlur = 8;

    ctx.fillStyle = spec.accent;
    ctx.font = `700 ${Math.round(minD * 0.017)}px "Segoe UI", Consolas, monospace`;
    ctx.fillText(stageText, pad, pad + 14);

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(minD * 0.036)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(spec.planet, pad, pad + Math.round(minD * 0.056));

    ctx.fillStyle = 'rgba(216, 238, 255, 0.88)';
    ctx.font = `600 ${Math.round(minD * 0.016)}px "Segoe UI", Consolas, monospace`;
    ctx.fillText(`${spec.location}   |   ${spec.coords}`, pad, pad + Math.round(minD * 0.082));

    ctx.shadowBlur = 0;
    const barW = Math.min(W - pad * 2, 420);
    const barY = H - pad - 8;
    const frac = Math.min(1, t / total);
    ctx.fillStyle = 'rgba(140, 210, 255, 0.22)';
    ctx.fillRect(pad, barY, barW, 3);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(pad, barY, barW * frac, 3);

    ctx.fillStyle = 'rgba(200, 232, 255, 0.68)';
    ctx.font = `600 ${Math.round(minD * 0.014)}px "Segoe UI", Consolas, monospace`;
    ctx.textAlign = 'right';
    ctx.fillText('PRESS SPACE / CLICK TO SKIP', W - pad, barY + 2);
    ctx.restore();
  }
}
