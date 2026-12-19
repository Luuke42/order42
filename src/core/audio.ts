import * as THREE from 'three';

declare const __AVAILABLE_FOTG_SFX__: readonly string[] | undefined;

export const FOTG_SFX_KEYS = [
  'xwing_laser',
  'awing_laser',
  'heavy_laser',
  'yt1300_laser',
  'tie_laser',
  'tie_laser2',
  'blaster1',
  'blaster2',
  'atat_laser',
  'turbolaser',
  'torpedo',
  'exp_fighter1',
  'exp_fighter2',
  'exp_capital',
  'exp_shockwave',
  'tie_flyby',
  'vulture_flyby',
  'sfoils',
  'afterburner',
  'shield_hit',
  'target_lock',
  'eng_xwing',
  'eng_tie',
  'eng_vulture',
  'eng_n1',
  'eng_falcon',
  'eng_lambda',
  'hyperspace_tunnel',
  'hyperspace_exit',
  'seismic_drop',
  'seismic_blast',
  'rain_heavy',
  'thunder_strike',
] as const;

/**
 * Optional drop-in FotG / OpenGalaxy SFX slots (.mp3 / .ogg / .wav).
 * Dropping any of these filenames into public/assets/fotg/sfx/ makes the build
 * automatically discover and prefer the real sample ahead of any mapped or synth fallback.
 */
export const OPTIONAL_FOTG_SFX = [
  'eng_laat',
  'laat_beam',
  'laat_flyby',
  'dc17m_blaster',
  'dc17m_sniper',
  'dc17m_anti_armor',
  'dc17m_reload',
  'vibroblade_slash',
  'b2_wrist_blaster',
  'b2_wrist_rocket',
  'geonosian_screech',
  'hive_queen_roar',
  'rc_footstep_stone',
  'rc_footstep_metal',
  'sandstorm_wind',
  'aa_flak_burst',
  'saber_hum',
  'saber_ignite',
  'saber_ignite2',
  'saber_retract',
  'saber_retract2',
  'saber_swing',
  'saber_swing2',
  'saber_swing3',
  'saber_swing4',
  'saber_clash',
  'saber_clash2',
  'saber_clash3',
  'saber_deflect',
  'saber_deflect2',
  'force_push',
  'force_lightning',
  'atat_step',
  'atst_step',
  'speeder_bike',
  'stormtrooper_blaster',
  'falcon_laser',
  'hyperdrive_jump',
  'exp_heavy',
  'exp_medium',
  'exp_underwater',
  'pod_engine',
  'astromech_chirp',
  'thermal_detonator',
  'beep01_toggle',
  'beep03_weaponchange',
  'beep06_positive',
  'beep_alert',
  'beep_warning',
  'engine04_snowspeeder',
  'engine_awing',
  'engine_largeship',
  'impact02_unshieldedhit',
  'impact03_crash',
  'mid_explosion_01',
  'mid_explosion_02',
  'mid_explosion_03',
  'mid_explosion_04',
  'proton_explosion1',
  'proton_explosion2',
  'r2d2',
  'r5',
  'weapon_counter_measure',
  'weapon_ioncannon',
  'weapon_plasma',
  'wings_close',
  'wings_open',
] as const;

export type OptionalFotgSfxKey = (typeof OPTIONAL_FOTG_SFX)[number];

const EXT_PRIORITY: Record<string, number> = { ogg: 3, wav: 2, mp3: 1 };

function buildAvailableSfxMap(): Record<string, string> {
  const map: Record<string, string> = {};
  const discovered =
    typeof __AVAILABLE_FOTG_SFX__ !== 'undefined' && Array.isArray(__AVAILABLE_FOTG_SFX__)
      ? __AVAILABLE_FOTG_SFX__
      : FOTG_SFX_KEYS.map((k) => `${k}.mp3`);
  for (const file of discovered) {
    const match = /^(.+)\.(mp3|ogg|wav)$/i.exec(file);
    if (!match) continue;
    const stem = match[1].toLowerCase();
    const ext = match[2].toLowerCase();
    const prev = map[stem];
    if (!prev) {
      map[stem] = file;
    } else {
      const prevExt = prev.split('.').pop()?.toLowerCase() ?? 'mp3';
      if ((EXT_PRIORITY[ext] ?? 0) > (EXT_PRIORITY[prevExt] ?? 0)) {
        map[stem] = file;
      }
    }
  }
  return map;
}

const AVAILABLE_FOTG_SFX_MAP: Record<string, string> = buildAvailableSfxMap();

export const AVAILABLE_FOTG_SFX: readonly string[] = Object.keys(AVAILABLE_FOTG_SFX_MAP).sort();

export const MISSING_SFX_ASSETS: readonly OptionalFotgSfxKey[] = OPTIONAL_FOTG_SFX.filter(
  (k) => !(k in AVAILABLE_FOTG_SFX_MAP),
);

export type MusicTrack =
  | 'menu'
  | 'hangar'
  | 'victory'
  | 'open_world'
  | 'open_world_foot_combat'
  | 'whills_temple'
  | 'sith_encounter'
  | 'rebel_base'
  | 'space_battle'
  | 'assault'
  | 'assault_gcw'
  | 'assault_cw'
  | 'assault_atmo'
  | 'assault_storm'
  | 'assault_bespin'
  | 'squadron_nonnah'
  | 'squadron_geonosis'
  | 'podrace'
  | 'speeder_chase'
  | 'coruscant_roam'
  | 'order66'
  | 'campaign_intro'
  | 'star_destroyer'
  | 'dark_scene'
  | 'star_cluster'
  | 'darth_jar_jar'
  | 'silent'
  | 'none';

export type MusicCue = 'hyperspace_exit_cue';

type ClassicalFileId =
  | 'mars'
  | 'mercury'
  | 'neptune'
  | 'saturn'
  | 'jupiter'
  | 'dvorak_newworld4'
  | 'dvorak_scherzo'
  | 'bald_mountain'
  | 'scheherazade_festival'
  | 'mountain_king'
  | 'bach_adagio'
  | 'bach_toccata_fugue'
  | 'beethoven_7_allegretto'
  | 'vivaldi_summer_storm'
  | 'rachmaninoff_paganini';

const CLASSICAL_LIBRARY: Record<ClassicalFileId, { file: string; vol: number }> = {
  mars: { file: 'mars.mp3', vol: 0.42 },                                   // Gustav Holst - Mars, the Bringer of War (PD)
  mercury: { file: 'mercury.mp3', vol: 0.34 },                             // Gustav Holst - Mercury, the Winged Messenger (PD)
  neptune: { file: 'neptune.mp3', vol: 0.38 },                             // Gustav Holst - Neptune, the Mystic (PD)
  saturn: { file: 'saturn.mp3', vol: 0.38 },                               // Gustav Holst - Saturn, the Bringer of Old Age (PD)
  jupiter: { file: 'jupiter.mp3', vol: 0.40 },                             // Gustav Holst - Jupiter, the Bringer of Jollity (PD)
  dvorak_newworld4: { file: 'dvorak_newworld4.mp3', vol: 0.41 },           // Antonin Dvorak - Symphony No. 9 IV. Allegro con fuoco (PD/CC0)
  dvorak_scherzo: { file: 'dvorak_scherzo.mp3', vol: 0.39 },               // Antonin Dvorak - Symphony No. 9 III. Scherzo (PD/CC0)
  bald_mountain: { file: 'bald_mountain.mp3', vol: 0.41 },                 // Modest Mussorgsky - Night on Bald Mountain (PD/CC0)
  scheherazade_festival: { file: 'scheherazade_festival.mp3', vol: 0.40 }, // Nikolai Rimsky-Korsakov - Scheherazade IV (CC0)
  mountain_king: { file: 'mountain_king.mp3', vol: 0.40 },                 // Edvard Grieg - In the Hall of the Mountain King (PD/CC0)
  bach_adagio: { file: 'bach_adagio.mp3', vol: 0.39 },                     // Bach/Marcello - Adagio BWV 974 (Constantin Stephan, 2019)
  bach_toccata_fugue: { file: 'bach_toccata_fugue.mp3', vol: 0.41 },       // J.S. Bach - Toccata & Fugue in D minor BWV 565 (PD)
  beethoven_7_allegretto: { file: 'beethoven_7_allegretto.mp3', vol: 0.40 }, // Ludwig van Beethoven - Symphony No. 7 II. Allegretto (PD)
  vivaldi_summer_storm: { file: 'vivaldi_summer_storm.mp3', vol: 0.42 },   // Antonio Vivaldi - Summer RV 315 III. Presto (Modena Chamber Orchestra, PDM)
  rachmaninoff_paganini: { file: 'rachmaninoff_paganini.mp3', vol: 0.41 }, // Sergei Rachmaninoff - Rhapsody on a Theme of Paganini Op. 43 (PD)
};

const MUSIC_PLAYLISTS: Record<Exclude<MusicTrack, 'none' | 'silent'>, readonly ClassicalFileId[]> = {
  menu: ['mars', 'beethoven_7_allegretto', 'jupiter'],
  hangar: ['jupiter', 'mercury', 'bach_adagio'],
  victory: ['jupiter', 'dvorak_newworld4'],
  open_world: ['mercury', 'jupiter', 'neptune'],
  open_world_foot_combat: ['mars', 'bald_mountain', 'vivaldi_summer_storm'],
  whills_temple: ['bach_adagio', 'neptune', 'saturn'],
  sith_encounter: ['bach_toccata_fugue', 'bald_mountain', 'mars'],
  rebel_base: ['jupiter', 'mercury', 'bach_adagio'],
  space_battle: ['rachmaninoff_paganini', 'mars', 'dvorak_newworld4', 'bach_toccata_fugue'],
  assault: ['rachmaninoff_paganini', 'mars', 'dvorak_newworld4', 'bach_toccata_fugue'],
  assault_gcw: ['rachmaninoff_paganini', 'mars', 'bach_toccata_fugue', 'dvorak_newworld4'],
  assault_cw: ['rachmaninoff_paganini', 'dvorak_newworld4', 'mars', 'dvorak_scherzo'],
  assault_atmo: ['dvorak_newworld4', 'rachmaninoff_paganini', 'bald_mountain', 'mars'],
  assault_storm: ['vivaldi_summer_storm', 'rachmaninoff_paganini', 'bald_mountain'],
  assault_bespin: ['rachmaninoff_paganini', 'jupiter', 'dvorak_newworld4', 'mercury'],
  squadron_nonnah: ['beethoven_7_allegretto', 'saturn', 'dvorak_scherzo', 'mars'],
  squadron_geonosis: ['rachmaninoff_paganini', 'dvorak_newworld4', 'mars', 'bald_mountain'],
  podrace: ['scheherazade_festival', 'mountain_king', 'mercury'],
  speeder_chase: ['mountain_king', 'scheherazade_festival', 'dvorak_scherzo'],
  coruscant_roam: ['neptune', 'bach_adagio', 'saturn'],
  order66: ['beethoven_7_allegretto', 'saturn', 'bald_mountain', 'bach_toccata_fugue'],
  campaign_intro: ['bach_adagio', 'beethoven_7_allegretto'],
  star_destroyer: ['bach_toccata_fugue', 'mars', 'rachmaninoff_paganini'],
  dark_scene: ['beethoven_7_allegretto', 'saturn', 'bach_adagio'],
  star_cluster: ['neptune', 'bach_adagio'],
  darth_jar_jar: [],
};

const BUNDLED_VOICE_CLIPS = new Set<string>([
  'ackbar_nonnah_brief',
  'ackbar_sullust_brief',
  'ackbar_sullust_intro',
  'ackbar_sullust_outro',
  'ackbar_sullust_shield_down',
]);

export type VoiceClipKey =
  | 'ackbar_sullust_brief'
  | 'ackbar_sullust_intro'
  | 'ackbar_sullust_shield_down'
  | 'ackbar_sullust_outro'
  | 'ackbar_nonnah_brief'
  | 'ackbar_corellia_brief'
  | 'ackbar_kile2_brief'
  | 'mon_mothma_brief'
  | 'hangar_pa_welcome'
  | 'hangar_pa_launch';

export type AckbarVoiceKey = VoiceClipKey;

interface VoiceClipMeta {
  channel: 'radio' | 'pa';
  gender: 'male' | 'female';
  pitch: number;
  rate: number;
  transcript: string;
}

const VOICE_CLIP_META: Record<VoiceClipKey, VoiceClipMeta> = {
  ackbar_sullust_brief: {
    channel: 'radio',
    gender: 'male',
    pitch: 0.74,
    rate: 0.95,
    transcript:
      "Rogue Squadron, this is Admiral Ackbar. Moff Seerdon has fortified an Imperial geothermal facility inside Sullust's volcanic caldera. Knock out the four radar outposts, destroy all six shield transmitters, eliminate the magma capacitors, and intercept escaping shuttles. May the Force be with you.",
  },
  ackbar_sullust_intro: {
    channel: 'radio',
    gender: 'male',
    pitch: 0.76,
    rate: 0.98,
    transcript:
      'All wings report in! Fly low through the lava canyon, clear the radar stations, and destroy the six shield transmitters to drop that magma laser shield!',
  },
  ackbar_sullust_shield_down: {
    channel: 'radio',
    gender: 'male',
    pitch: 0.78,
    rate: 1.02,
    transcript:
      'The magma shield is down! All wings, attack the four geothermal capacitors now!',
  },
  ackbar_sullust_outro: {
    channel: 'radio',
    gender: 'male',
    pitch: 0.76,
    rate: 0.96,
    transcript:
      'Magnificent flying, Rogue Squadron! The Sullust magma complex is destroyed and the Imperial shield grid has collapsed. Form up and jump back to the Rebel flagship!',
  },
  ackbar_nonnah_brief: {
    channel: 'radio',
    gender: 'male',
    pitch: 0.74,
    rate: 0.95,
    transcript:
      'Rogue Squadron, Admiral Ackbar speaking. Our supply shuttle Nonnah has crashed in the fog-shrouded lagoons of Chorax. Locate the downed shuttle and protect its crew from Imperial walkers and TIE Bombers until they lift off into hyperspace.',
  },
  mon_mothma_brief: {
    channel: 'radio',
    gender: 'female',
    pitch: 1.06,
    rate: 0.94,
    transcript:
      'Attention Alliance command. Imperial capital forces are mobilizing across the sector. Prepare your squadron for immediate hyperspace deployment. May the Force be with us.',
  },
  hangar_pa_welcome: {
    channel: 'pa',
    gender: 'female',
    pitch: 0.96,
    rate: 0.96,
    transcript:
      'Attention all flight crews. Main hangar bay launch pads are active. Pilots report to your assigned starfighters for pre-flight systems check.',
  },
  hangar_pa_launch: {
    channel: 'pa',
    gender: 'female',
    pitch: 0.98,
    rate: 1.02,
    transcript:
      'Clear the magnetic containment field. Squadron launch sequence initiated. All wings cleared for orbital departure.',
  },
  ackbar_corellia_brief: {
    channel: 'radio',
    gender: 'male',
    pitch: 0.74,
    rate: 0.96,
    transcript:
      'Rogue Squadron, this is Admiral Ackbar. Imperial General Crix Madine is defecting from Coronet City on Corellia. Escort his Lambda shuttle across Coronet Bay, eliminate harbor turbolasers and TIE waves, and collapse the jamming blockade so he reaches hyperspace.',
  },
  ackbar_kile2_brief: {
    channel: 'radio',
    gender: 'male',
    pitch: 0.74,
    rate: 0.96,
    transcript:
      'Rogue Squadron, this is Admiral Ackbar. Imperial Intelligence has fortified a hidden spaceport atop the canyons of Kile Two. Fly low to destroy the four canyon sensor arrays, smash the fuel silos and Sentinel transports, and demolish the Spaceport Command Center.',
  },
};

interface OrganBeatStep {
  pedalHz: number;
  chordHz: readonly number[];
  melodyHz: number | null;
  brassHit: boolean;
}

// 16-beat dark gothic Cathedral Pipe-Organ + Imperial brass boss leitmotif (D minor / Phrygian gravity)
const DARTH_JAR_JAR_SCORE: readonly OrganBeatStep[] = [
  { pedalHz: 36.71, chordHz: [146.83, 174.61, 220.00], melodyHz: 293.66, brassHit: true },  // D1 | Dm | D4
  { pedalHz: 36.71, chordHz: [146.83, 174.61, 220.00], melodyHz: 293.66, brassHit: false }, // D1 | Dm | D4
  { pedalHz: 36.71, chordHz: [146.83, 174.61, 220.00], melodyHz: 293.66, brassHit: true },  // D1 | Dm | D4
  { pedalHz: 58.27, chordHz: [116.54, 174.61, 233.08], melodyHz: 233.08, brassHit: false }, // Bb1 | Bb | Bb3
  { pedalHz: 55.00, chordHz: [138.59, 174.61, 233.08], melodyHz: 349.23, brassHit: true },  // A1 | Bbm/A | F4
  { pedalHz: 36.71, chordHz: [146.83, 174.61, 220.00], melodyHz: 293.66, brassHit: false }, // D1 | Dm | D4
  { pedalHz: 38.89, chordHz: [155.56, 185.00, 233.08], melodyHz: 233.08, brassHit: true },  // Eb1 | Ebm | Bb3
  { pedalHz: 55.00, chordHz: [138.59, 174.61, 220.00], melodyHz: 349.23, brassHit: false }, // A1 | A7(b9) | F4
  { pedalHz: 49.00, chordHz: [196.00, 233.08, 293.66], melodyHz: 440.00, brassHit: true },  // G1 | Gm | A4
  { pedalHz: 49.00, chordHz: [196.00, 233.08, 293.66], melodyHz: 440.00, brassHit: false }, // G1 | Gm | A4
  { pedalHz: 51.91, chordHz: [196.00, 233.08, 277.18], melodyHz: 440.00, brassHit: true },  // Ab1 | Gdim7 | A4
  { pedalHz: 58.27, chordHz: [174.61, 233.08, 293.66], melodyHz: 466.16, brassHit: false }, // Bb1 | Bb | Bb4
  { pedalHz: 55.00, chordHz: [164.81, 220.00, 277.18], melodyHz: 349.23, brassHit: true },  // A1 | A7 | F4
  { pedalHz: 55.00, chordHz: [138.59, 220.00, 277.18], melodyHz: 277.18, brassHit: false }, // A1 | C#dim/A | C#4
  { pedalHz: 46.25, chordHz: [138.59, 174.61, 233.08], melodyHz: 233.08, brassHit: true },  // F#1/Gb1 | dark tension | Bb3
  { pedalHz: 55.00, chordHz: [110.00, 164.81, 220.00, 277.18], melodyHz: 220.00, brassHit: false }, // A1 | A7 resolve -> Dm
];

// Suspended celestial chords for ethereal Star Cluster synth bed (Kevin Kiner inspired)
const STAR_CLUSTER_CHORDS: readonly (readonly number[])[] = [
  [146.83, 220.00, 329.63, 369.99], // Dmaj9
  [123.47, 185.00, 293.66, 440.00], // Bm11
  [98.00, 146.83, 220.00, 246.94],  // Gmaj9
  [110.00, 164.81, 246.94, 277.18], // Aadd9
];
const STAR_CLUSTER_CHIMES: readonly number[] = [587.33, 659.25, 739.99, 880.00, 987.77, 1174.66];

/**
 * Gritty, cinematic WebAudio synthesis + Fate of the Galaxy Star Wars SFX engine.
 * Plays authentic decoded FotG MP3 samples when loaded, with 100% seamless fallback to procedural synths.
 * Routes all buses through an analog-warmth soft-clipper WaveShaperNode, DC-blocking high-pass filter,
 * and punchy master DynamicsCompressorNode so simultaneous explosions, clashes, blasters, and thunder
 * hit hard without digital clipping.
 */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private bus!: GainNode;
  private envReverb: ConvolverNode | null = null;
  private envReverbSend: GainNode | null = null;
  private envReverbAmount = 0;

  // Noise & crackle buffers
  private whiteBuf!: AudioBuffer;
  private pinkBuf!: AudioBuffer;
  private brownBuf!: AudioBuffer;
  private crackleBuf!: AudioBuffer;

  // Saturation curves
  private warmCurve!: Float32Array<ArrayBuffer>;
  private plasmaCurve!: Float32Array<ArrayBuffer>;
  private crunchCurve!: Float32Array<ArrayBuffer>;

  // Per-effect micro-cooldown timestamps (prevents same-frame phase stacking)
  private lastTrig = new Map<string, number>();

  // GT3 V8 engine
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineOsc3: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineDrive!: GainNode;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private engineNoiseGain!: GainNode;

  // Lightsaber plasma hum (movie-authentic 95.5 Hz + 98.8 Hz phasing pair + 440 Hz harmonic shimmer)
  private humOsc!: OscillatorNode;
  private humOsc2!: OscillatorNode;
  private humOsc3!: OscillatorNode;
  private humShimmerGain!: GainNode;
  private humDrive!: GainNode;
  private humBodyFilter!: BiquadFilterNode;
  private humFilter!: BiquadFilterNode;
  private humFizzFilter!: BiquadFilterNode;
  private humFizzGain!: GainNode;
  private humGain!: GainNode;

  // Skateboard urethane roll + pavement seams + powerslide + metallic grind
  private rollGain!: GainNode;
  private rollFilter!: BiquadFilterNode;
  private rollGritFilter!: BiquadFilterNode;
  private rollGritGain!: GainNode;
  private rollClickDist = 0;
  private slideGain!: GainNode;
  private slideFilter!: BiquadFilterNode;
  private grindGain!: GainNode;
  private grindFilter!: BiquadFilterNode;
  private grindFilter2!: BiquadFilterNode;
  private wasGrinding = false;

  // Starfighter / hovercraft dual-ion turbine + afterburner
  private boostGain!: GainNode;
  private boostFilter!: BiquadFilterNode;
  private turbineOsc1!: OscillatorNode;
  private turbineOsc2!: OscillatorNode;
  private turbineFilter!: BiquadFilterNode;
  private turbineGain!: GainNode;

  // Continuous smooth ocean surf wash (zero discrete burst stuttering)
  private surfFilter!: BiquadFilterNode;
  private surfGain!: GainNode;

  // Continuous storm rain ambience loop (Kamino & Escape Order 66) + synchronized thunder tracking
  private rainLoopSrc: AudioBufferSourceNode | null = null;
  private rainLoopFilter: BiquadFilterNode | null = null;
  private rainLoopGain: GainNode | null = null;
  private rainFallbackFilter: BiquadFilterNode | null = null;
  private rainFallbackGain: GainNode | null = null;
  private rainTargetLvl = 0;
  private activeThunderGains: GainNode[] = [];
  private thunderTriggerCount = 0;
  private lastThunderOffset = 0;
  private lastThunderVol = 0;

  // Continuous sandstorm desert wind loop (Geonosis LAAT/i drop-in & catacomb mouth)
  private windLoopSrc: AudioBufferSourceNode | null = null;
  private windLoopFilter: BiquadFilterNode | null = null;
  private windLoopGain: GainNode | null = null;
  private windLoopKey: string | null = null;
  private windFallbackFilter: BiquadFilterNode | null = null;
  private windFallbackGain: GainNode | null = null;

  // Fate of the Galaxy Star Wars SFX sample buffers + looping starfighter engine layer
  private rawSfx = new Map<string, ArrayBuffer>();
  private sfxBufs = new Map<string, AudioBuffer>();
  private failedSfx = new Set<string>();
  private loadSfxPromise: Promise<void> | null = null;
  private decodePromise: Promise<void> | null = null;
  private shipLoopSrc: AudioBufferSourceNode | null = null;
  private shipLoopGain: GainNode | null = null;
  private shipLoopKey: string | null = null;
  private saberHumSrc: AudioBufferSourceNode | null = null;
  private saberHumFilter: BiquadFilterNode | null = null;
  private saberHumGain: GainNode | null = null;

  // Flash Speed Force rushing slipstream + electric arc hum
  private flashGain!: GainNode;
  private flashFilter!: BiquadFilterNode;
  private flashOsc!: OscillatorNode;
  private flashOsc2!: OscillatorNode;
  private flashOscGain!: GainNode;

  // Cached continuous parameter states to avoid redundant WebAudio IPC when idle or steady
  private lastHumState = '';
  private lastRainState = '';
  private lastSpeedForceState = '';
  private lastEngineState = '';
  private lastShipEngineState = '';

  listener = new THREE.Vector3();
  muted = false;
  musicMuted = false;
  private musicBaseUrl = './assets/music/';
  private voiceBaseUrl = './assets/voices/';
  private musicEls = new Map<ClassicalFileId, HTMLAudioElement>();
  private playlistCursor = new Map<Exclude<MusicTrack, 'none' | 'silent'>, number>();
  private lastRequestedMusic: MusicTrack = 'none';
  private desiredMusic: MusicTrack = 'none';
  private musicOverride: MusicTrack | null = null;
  private activeMusicTrack: MusicTrack = 'none';
  private activeClassicalId: ClassicalFileId | null = null;
  private musicNeedsUnlock = false;
  private activeVoiceEl: HTMLAudioElement | null = null;
  private activeVoiceSrc: AudioBufferSourceNode | null = null;
  private activeVoiceKey: VoiceClipKey | null = null;
  private voicePlaying = false;
  private voicePlaybackToken = 0;
  private voiceFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private voiceBufs = new Map<VoiceClipKey, AudioBuffer>();
  private missingVoiceClips = new Set<VoiceClipKey>(['ackbar_corellia_brief', 'ackbar_kile2_brief']);

  // Procedural WebAudio orchestral music & voice buses (Cathedral Pipe-Organ, Star Cluster synth, Voice FX)
  private musicSynthMaster: GainNode | null = null;
  private cathedralReverb: ConvolverNode | null = null;
  private voiceReverb: ConvolverNode | null = null;
  private organBus: GainNode | null = null;
  private starClusterBus: GainNode | null = null;
  private voiceBus: GainNode | null = null;
  private organMix = 0;
  private organBeatAcc = 0;
  private organStepIdx = 0;
  private starClusterMix = 0;
  private starClusterPadAcc = 0;
  private starClusterChordIdx = 0;
  private starClusterChimeAcc = 0;
  private starClusterChimeIdx = 0;

  constructor() {
    // Bind all prototype methods to this instance so detached references (e.g. callbacks/fallbacks)
    // can never lose `this` and throw "Cannot read properties of undefined (reading 'ctx')".
    const proto = Object.getPrototypeOf(this);
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key === 'constructor') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, key);
      if (desc && typeof desc.value === 'function') {
        (this as unknown as Record<string, unknown>)[key] = desc.value.bind(this);
      }
    }
  }

  private makeCurve(drive: number, asym = 0): Float32Array<ArrayBuffer> {
    const n = 2048;
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    const norm = Math.tanh(drive) || 1;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      const biased = x + asym * x * x * 0.18;
      curve[i] = Math.max(-1, Math.min(1, Math.tanh(biased * drive) / norm));
    }
    return curve;
  }

  init() {
    this.unlockMusic();
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      if (this.rawSfx.size > this.sfxBufs.size) void this.decodeAllSamples();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch {
      this.ctx = null;
      return;
    }
    const c = this.ctx;

    // Pre-compute waveshaping curves (analog bus warmth, plasma overdrive, electric arc crunch)
    this.warmCurve = this.makeCurve(1.35, 0.22);
    this.plasmaCurve = this.makeCurve(2.85, 0.3);
    this.crunchCurve = this.makeCurve(5.4, 0.15);

    // ---- Master Bus: Input Bus -> Analog Soft-Clipper -> DC Highpass -> Master Compressor -> Output Gain ----
    this.bus = c.createGain();
    this.bus.gain.value = 0.92;

    const warmShaper = c.createWaveShaper();
    warmShaper.curve = this.warmCurve;
    warmShaper.oversample = '2x';

    const dcBlock = c.createBiquadFilter();
    dcBlock.type = 'highpass';
    dcBlock.frequency.value = 22;
    dcBlock.Q.value = 0.707;

    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;

    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.48;

    this.bus.connect(warmShaper);
    warmShaper.connect(dcBlock);
    dcBlock.connect(comp);

    // ---- Optional Subterranean Cave / Environment Reverb Return Bus ----
    this.envReverb = c.createConvolver();
    this.envReverb.buffer = this.buildCaveImpulse(c, 1.65);
    const revHp = c.createBiquadFilter();
    revHp.type = 'highpass';
    revHp.frequency.value = 140;
    const revLp = c.createBiquadFilter();
    revLp.type = 'lowpass';
    revLp.frequency.value = 3400;
    this.envReverbSend = c.createGain();
    this.envReverbSend.gain.value = this.envReverbAmount * 0.52;
    this.bus.connect(revHp);
    revHp.connect(this.envReverb);
    this.envReverb.connect(revLp);
    revLp.connect(this.envReverbSend);
    this.envReverbSend.connect(comp);

    comp.connect(this.master);
    this.master.connect(c.destination);

    // ---- Clean Orchestral Synth & Voice Channel Buses (bypass gritty SFX waveshaper) ----
    this.musicSynthMaster = c.createGain();
    this.musicSynthMaster.gain.value = this.musicMuted ? 0 : 1.0;
    this.musicSynthMaster.connect(this.master);

    this.cathedralReverb = c.createConvolver();
    this.cathedralReverb.buffer = this.buildCathedralImpulse(c, 2.8);

    this.organBus = c.createGain();
    this.organBus.gain.value = 0;
    const organDry = c.createGain();
    organDry.gain.value = 0.56;
    const organWet = c.createGain();
    organWet.gain.value = 0.54;
    this.organBus.connect(organDry);
    organDry.connect(this.musicSynthMaster);
    this.organBus.connect(this.cathedralReverb);
    this.cathedralReverb.connect(organWet);
    organWet.connect(this.musicSynthMaster);

    this.starClusterBus = c.createGain();
    this.starClusterBus.gain.value = 0;
    const clusterDry = c.createGain();
    clusterDry.gain.value = 0.42;
    const clusterWet = c.createGain();
    clusterWet.gain.value = 0.68;
    const clusterReverb = c.createConvolver();
    clusterReverb.buffer = this.cathedralReverb.buffer;
    this.starClusterBus.connect(clusterDry);
    clusterDry.connect(this.musicSynthMaster);
    this.starClusterBus.connect(clusterReverb);
    clusterReverb.connect(clusterWet);
    clusterWet.connect(this.musicSynthMaster);

    this.voiceBus = c.createGain();
    this.voiceBus.gain.value = 1.0;
    this.voiceBus.connect(this.master);

    this.voiceReverb = c.createConvolver();
    this.voiceReverb.buffer = this.cathedralReverb.buffer;
    const voiceRevWet = c.createGain();
    voiceRevWet.gain.value = 0.34;
    this.voiceReverb.connect(voiceRevWet);
    voiceRevWet.connect(this.voiceBus);

    // ---- Pre-bake 2.5s seamless white, pink, brown, and plasma-crackle buffers ----
    const sr = c.sampleRate;
    const len = Math.floor(sr * 2.5);
    this.whiteBuf = c.createBuffer(1, len, sr);
    this.pinkBuf = c.createBuffer(1, len, sr);
    this.brownBuf = c.createBuffer(1, len, sr);
    this.crackleBuf = c.createBuffer(1, len, sr);
    const wd = this.whiteBuf.getChannelData(0);
    const pd = this.pinkBuf.getChannelData(0);
    const bd = this.brownBuf.getChannelData(0);
    const cd = this.crackleBuf.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, lastB = 0, crackEnv = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      wd[i] = w;

      // Paul Kellet pink noise filter
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      pd[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.145));
      b6 = w * 0.115926;

      // Deep brown noise (sub rumble & fireball roar)
      lastB = (lastB + 0.024 * w) / 1.024;
      bd[i] = Math.max(-1, Math.min(1, lastB * 3.5));

      // High-crest stochastic electric arc / molten plasma crackle
      if (Math.random() < 0.014) crackEnv = 0.55 + Math.random() * 0.45;
      else crackEnv *= 0.92;
      cd[i] = Math.max(-1, Math.min(1, w * (0.16 + crackEnv * 0.84)));
    }

    // ---- GT3 V8 Engine (cross-plane harmonics + exhaust saturation + air rush) ----
    this.engineDrive = c.createGain(); this.engineDrive.gain.value = 0.8;
    const engineShaper = c.createWaveShaper(); engineShaper.curve = this.plasmaCurve; engineShaper.oversample = '2x';
    this.engineFilter = c.createBiquadFilter(); this.engineFilter.type = 'lowpass'; this.engineFilter.frequency.value = 460; this.engineFilter.Q.value = 1.85;
    this.engineGain = c.createGain(); this.engineGain.gain.value = 0;

    this.engineOsc1 = c.createOscillator(); this.engineOsc1.type = 'sawtooth';
    this.engineOsc2 = c.createOscillator(); this.engineOsc2.type = 'sawtooth';
    this.engineOsc3 = c.createOscillator(); this.engineOsc3.type = 'triangle';
    this.engineSub = c.createOscillator(); this.engineSub.type = 'triangle';
    const eg1 = c.createGain(); eg1.gain.value = 0.42;
    const eg2 = c.createGain(); eg2.gain.value = 0.32;
    const eg3 = c.createGain(); eg3.gain.value = 0.18;
    const egSub = c.createGain(); egSub.gain.value = 0.54;
    this.engineOsc1.connect(eg1); eg1.connect(this.engineDrive);
    this.engineOsc2.connect(eg2); eg2.connect(this.engineDrive);
    this.engineOsc3.connect(eg3); eg3.connect(this.engineDrive);
    this.engineSub.connect(egSub); egSub.connect(this.engineDrive);

    const engNoise = c.createBufferSource(); engNoise.buffer = this.brownBuf; engNoise.loop = true;
    this.engineNoiseGain = c.createGain(); this.engineNoiseGain.gain.value = 0.14;
    engNoise.connect(this.engineNoiseGain); this.engineNoiseGain.connect(this.engineDrive);

    this.engineDrive.connect(engineShaper);
    engineShaper.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.bus);
    this.engineOsc1.start(); this.engineOsc2.start(); this.engineOsc3.start(); this.engineSub.start(); engNoise.start();

    // ---- Movie-Authentic Lightsaber Hum (92 Hz sawtooth + 95 Hz triangle beating twin-motor pair -> warm saturation + harmonic buzz) ----
    this.humDrive = c.createGain(); this.humDrive.gain.value = 0.94;
    const humShaper = c.createWaveShaper(); humShaper.curve = this.warmCurve; humShaper.oversample = '2x';

    this.humOsc = c.createOscillator(); this.humOsc.type = 'sawtooth'; this.humOsc.frequency.value = 92.0;
    this.humOsc2 = c.createOscillator(); this.humOsc2.type = 'triangle'; this.humOsc2.frequency.value = 95.0;
    this.humOsc3 = c.createOscillator(); this.humOsc3.type = 'sawtooth'; this.humOsc3.frequency.value = 276.0;
    const hg1 = c.createGain(); hg1.gain.value = 0.62;
    const hg2 = c.createGain(); hg2.gain.value = 0.66;
    this.humShimmerGain = c.createGain(); this.humShimmerGain.gain.value = 0.11;
    this.humOsc.connect(hg1); hg1.connect(this.humDrive);
    this.humOsc2.connect(hg2); hg2.connect(this.humDrive);
    this.humOsc3.connect(this.humShimmerGain); this.humShimmerGain.connect(this.humDrive);
    this.humDrive.connect(humShaper);

    // Parallel low-end magnetic core + dynamic Doppler resonant bandpass (165..560 Hz)
    this.humBodyFilter = c.createBiquadFilter(); this.humBodyFilter.type = 'lowpass'; this.humBodyFilter.frequency.value = 235; this.humBodyFilter.Q.value = 1.3;
    const bodyMix = c.createGain(); bodyMix.gain.value = 0.72;
    this.humFilter = c.createBiquadFilter(); this.humFilter.type = 'bandpass'; this.humFilter.frequency.value = 180; this.humFilter.Q.value = 3.2;
    const bandMix = c.createGain(); bandMix.gain.value = 0.94;

    this.humGain = c.createGain(); this.humGain.gain.value = 0;
    humShaper.connect(this.humBodyFilter); this.humBodyFilter.connect(bodyMix); bodyMix.connect(this.humGain);
    humShaper.connect(this.humFilter); this.humFilter.connect(bandMix); bandMix.connect(this.humGain);

    // Subtle ionized corona buzz that intensifies with blade tip speed
    const fizzSrc = c.createBufferSource(); fizzSrc.buffer = this.crackleBuf; fizzSrc.loop = true;
    this.humFizzFilter = c.createBiquadFilter(); this.humFizzFilter.type = 'bandpass'; this.humFizzFilter.frequency.value = 1120; this.humFizzFilter.Q.value = 2.4;
    this.humFizzGain = c.createGain(); this.humFizzGain.gain.value = 0.014;
    fizzSrc.connect(this.humFizzFilter); this.humFizzFilter.connect(this.humFizzGain); this.humFizzGain.connect(this.humGain);

    this.humGain.connect(this.bus);
    this.humOsc.start(); this.humOsc2.start(); this.humOsc3.start(); fizzSrc.start();

    // ---- Skateboard Urethane-on-Concrete Rumble (brown concrete body + pink urethane bearing/grain grit) ----
    const rollSrc = c.createBufferSource(); rollSrc.buffer = this.brownBuf; rollSrc.loop = true;
    this.rollFilter = c.createBiquadFilter(); this.rollFilter.type = 'lowpass'; this.rollFilter.frequency.value = 180; this.rollFilter.Q.value = 0.9;
    this.rollGain = c.createGain(); this.rollGain.gain.value = 0;

    const rollGritSrc = c.createBufferSource(); rollGritSrc.buffer = this.pinkBuf; rollGritSrc.loop = true;
    this.rollGritFilter = c.createBiquadFilter(); this.rollGritFilter.type = 'bandpass'; this.rollGritFilter.frequency.value = 720; this.rollGritFilter.Q.value = 1.4;
    this.rollGritGain = c.createGain(); this.rollGritGain.gain.value = 0.34;

    rollSrc.connect(this.rollFilter); this.rollFilter.connect(this.rollGain);
    rollGritSrc.connect(this.rollGritFilter); this.rollGritFilter.connect(this.rollGritGain); this.rollGritGain.connect(this.rollGain);
    this.rollGain.connect(this.bus);
    rollSrc.start(); rollGritSrc.start();

    // ---- Skateboard Powerslide (gritty dual-formant urethane bark) ----
    const slideSrc = c.createBufferSource(); slideSrc.buffer = this.pinkBuf; slideSrc.loop = true;
    this.slideFilter = c.createBiquadFilter(); this.slideFilter.type = 'bandpass'; this.slideFilter.frequency.value = 880; this.slideFilter.Q.value = 2.1;
    const slideF2 = c.createBiquadFilter(); slideF2.type = 'peaking'; slideF2.frequency.value = 1650; slideF2.Q.value = 2.6; slideF2.gain.value = 5;
    const slideShaper = c.createWaveShaper(); slideShaper.curve = this.warmCurve;
    this.slideGain = c.createGain(); this.slideGain.gain.value = 0;
    slideSrc.connect(this.slideFilter); this.slideFilter.connect(slideF2); slideF2.connect(slideShaper);
    slideShaper.connect(this.slideGain); this.slideGain.connect(this.bus);
    slideSrc.start();

    // ---- Rail / Coping Grind (dual metallic resonant formants + spark grit) ----
    const grindPink = c.createBufferSource(); grindPink.buffer = this.pinkBuf; grindPink.loop = true;
    const grindCrack = c.createBufferSource(); grindCrack.buffer = this.crackleBuf; grindCrack.loop = true;
    const grindCrackMix = c.createGain(); grindCrackMix.gain.value = 0.42;
    this.grindFilter = c.createBiquadFilter(); this.grindFilter.type = 'bandpass'; this.grindFilter.frequency.value = 1280; this.grindFilter.Q.value = 3.8;
    this.grindFilter2 = c.createBiquadFilter(); this.grindFilter2.type = 'bandpass'; this.grindFilter2.frequency.value = 2620; this.grindFilter2.Q.value = 5.2;
    const gf2Mix = c.createGain(); gf2Mix.gain.value = 0.58;
    const grindShaper = c.createWaveShaper(); grindShaper.curve = this.plasmaCurve;
    this.grindGain = c.createGain(); this.grindGain.gain.value = 0;

    grindPink.connect(this.grindFilter);
    grindPink.connect(this.grindFilter2);
    grindCrack.connect(grindCrackMix);
    grindCrackMix.connect(this.grindFilter);
    grindCrackMix.connect(this.grindFilter2);
    this.grindFilter.connect(grindShaper);
    this.grindFilter2.connect(gf2Mix); gf2Mix.connect(grindShaper);
    grindShaper.connect(this.grindGain);
    this.grindGain.connect(this.bus);
    grindPink.start(); grindCrack.start();

    // ---- Starfighter / Hovercraft Dual-Ion Turbine + Afterburner Roar ----
    const boostSrc = c.createBufferSource(); boostSrc.buffer = this.brownBuf; boostSrc.loop = true;
    const boostShaper = c.createWaveShaper(); boostShaper.curve = this.plasmaCurve;
    this.boostFilter = c.createBiquadFilter(); this.boostFilter.type = 'lowpass'; this.boostFilter.frequency.value = 260; this.boostFilter.Q.value = 1.35;
    this.boostGain = c.createGain(); this.boostGain.gain.value = 0;
    boostSrc.connect(boostShaper); boostShaper.connect(this.boostFilter);
    this.boostFilter.connect(this.boostGain); this.boostGain.connect(this.bus);
    boostSrc.start();

    this.turbineOsc1 = c.createOscillator(); this.turbineOsc1.type = 'sawtooth'; this.turbineOsc1.frequency.value = 96;
    this.turbineOsc2 = c.createOscillator(); this.turbineOsc2.type = 'triangle'; this.turbineOsc2.frequency.value = 145.5;
    this.turbineFilter = c.createBiquadFilter(); this.turbineFilter.type = 'bandpass'; this.turbineFilter.frequency.value = 340; this.turbineFilter.Q.value = 3.6;
    this.turbineGain = c.createGain(); this.turbineGain.gain.value = 0;
    this.turbineOsc1.connect(this.turbineFilter);
    this.turbineOsc2.connect(this.turbineFilter);
    this.turbineFilter.connect(this.turbineGain);
    this.turbineGain.connect(this.bus);
    this.turbineOsc1.start(); this.turbineOsc2.start();

    // ---- Flash Speed Force (supersonic wind + crackling electric harmonic) ----
    const flashSrc = c.createBufferSource(); flashSrc.buffer = this.pinkBuf; flashSrc.loop = true;
    this.flashFilter = c.createBiquadFilter(); this.flashFilter.type = 'bandpass'; this.flashFilter.frequency.value = 520; this.flashFilter.Q.value = 1.1;
    this.flashGain = c.createGain(); this.flashGain.gain.value = 0;
    flashSrc.connect(this.flashFilter); this.flashFilter.connect(this.flashGain); this.flashGain.connect(this.bus);
    flashSrc.start();

    this.flashOsc = c.createOscillator(); this.flashOsc.type = 'sawtooth'; this.flashOsc.frequency.value = 185;
    this.flashOsc2 = c.createOscillator(); this.flashOsc2.type = 'triangle'; this.flashOsc2.frequency.value = 188.5;
    const flashOscFilter = c.createBiquadFilter(); flashOscFilter.type = 'bandpass'; flashOscFilter.frequency.value = 420; flashOscFilter.Q.value = 2.4;
    this.flashOscGain = c.createGain(); this.flashOscGain.gain.value = 0;
    this.flashOsc.connect(flashOscFilter); this.flashOsc2.connect(flashOscFilter);
    flashOscFilter.connect(this.flashOscGain); this.flashOscGain.connect(this.bus);
    this.flashOsc.start(); this.flashOsc2.start();

    // ---- Continuous Smooth Ocean Surf Wash (Kamino & Scarif low wave passes, zero burst stutter) ----
    const surfBrown = c.createBufferSource(); surfBrown.buffer = this.brownBuf; surfBrown.loop = true;
    const surfPink = c.createBufferSource(); surfPink.buffer = this.pinkBuf; surfPink.loop = true;
    const surfPinkMix = c.createGain(); surfPinkMix.gain.value = 0.28;
    this.surfFilter = c.createBiquadFilter(); this.surfFilter.type = 'lowpass'; this.surfFilter.frequency.value = 260; this.surfFilter.Q.value = 0.6;
    this.surfGain = c.createGain(); this.surfGain.gain.value = 0;
    surfBrown.connect(this.surfFilter);
    surfPink.connect(surfPinkMix); surfPinkMix.connect(this.surfFilter);
    this.surfFilter.connect(this.surfGain); this.surfGain.connect(this.bus);
    surfBrown.start(); surfPink.start();

    // ---- Lightweight fallback rain & sandstorm wind beds (used only until real samples decode) ----
    const rainFbSrc = c.createBufferSource(); rainFbSrc.buffer = this.pinkBuf; rainFbSrc.loop = true;
    this.rainFallbackFilter = c.createBiquadFilter(); this.rainFallbackFilter.type = 'bandpass';
    this.rainFallbackFilter.frequency.value = 1550; this.rainFallbackFilter.Q.value = 0.55;
    this.rainFallbackGain = c.createGain(); this.rainFallbackGain.gain.value = 0;
    rainFbSrc.connect(this.rainFallbackFilter);
    this.rainFallbackFilter.connect(this.rainFallbackGain);
    this.rainFallbackGain.connect(this.bus);
    rainFbSrc.start();

    const windFbSrc = c.createBufferSource(); windFbSrc.buffer = this.brownBuf; windFbSrc.loop = true;
    this.windFallbackFilter = c.createBiquadFilter(); this.windFallbackFilter.type = 'bandpass';
    this.windFallbackFilter.frequency.value = 460; this.windFallbackFilter.Q.value = 1.25;
    this.windFallbackGain = c.createGain(); this.windFallbackGain.gain.value = 0;
    windFbSrc.connect(this.windFallbackFilter);
    this.windFallbackFilter.connect(this.windFallbackGain);
    this.windFallbackGain.connect(this.bus);
    windFbSrc.start();

    // Decode any pre-fetched Fate of the Galaxy SFX buffers now that WebAudio is unlocked
    void this.decodeAllSamples();
  }

  /** Pre-fetch all discovered FotG / OpenGalaxy SFX files (.mp3/.ogg/.wav) in parallel with zero 404s. */
  async loadFotgSfx(baseUrl: string): Promise<void> {
    let p = this.loadSfxPromise;
    if (!p) {
      const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
      const entries = Object.entries(AVAILABLE_FOTG_SFX_MAP);
      p = (async () => {
        await Promise.all(
          entries.map(async ([k, filename]) => {
            if (this.sfxBufs.has(k) || this.rawSfx.has(k)) return;
            try {
              const ab = await fetch(`${base}${filename}`).then((r) => (r.ok ? r.arrayBuffer() : null));
              if (ab && ab.byteLength > 0) this.rawSfx.set(k, ab);
            } catch {
              // Offline or missing sample - callers fall back seamlessly to procedural synths
            }
          }),
        );
      })();
      this.loadSfxPromise = p;
    }
    try {
      await p;
    } finally {
      if (this.loadSfxPromise === p) this.loadSfxPromise = null;
    }
    if (this.ctx) {
      await this.decodeAllSamples();
    }
  }

  private async decodeAllSamples(): Promise<void> {
    if (!this.ctx) return;
    if (this.rawSfx.size === 0) return;
    let p = this.decodePromise;
    if (!p) {
      const c = this.ctx;
      const OAC =
        window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
      const decoder: BaseAudioContext = OAC ? new OAC(2, 1, c.sampleRate || 44100) : c;
      p = (async () => {
        let pending = true;
        while (pending) {
          pending = false;
          const entries = Array.from(this.rawSfx.entries()).filter(
            ([k]) => !this.sfxBufs.has(k) && !this.failedSfx.has(k),
          );
          if (entries.length === 0) break;
          for (let i = 0; i < entries.length; i += 6) {
            const batch = entries.slice(i, i + 6);
            await Promise.all(
              batch.map(async ([k, ab]) => {
                try {
                  const buf = await decoder.decodeAudioData(ab.slice(0));
                  this.sfxBufs.set(k, k === 'eng_tie' ? this.makeConstantEngineLoop(decoder, buf) : buf);
                } catch {
                  this.failedSfx.add(k);
                }
              }),
            );
          }
          for (const k of this.rawSfx.keys()) {
            if (!this.sfxBufs.has(k) && !this.failedSfx.has(k)) {
              pending = true;
              break;
            }
          }
        }
      })();
      this.decodePromise = p;
    }
    try {
      await p;
    } finally {
      if (this.decodePromise === p) this.decodePromise = null;
    }
  }

  /**
   * Level dynamic swells and build a clickless equal-power overlap-add loop from an engine sample
   * (fixes TIE Fighter wavy amplitude modulation at constant flight speed).
   */
  private makeConstantEngineLoop(ctx: BaseAudioContext, buf: AudioBuffer): AudioBuffer {
    const chCount = buf.numberOfChannels;
    const len = buf.length;
    const sr = buf.sampleRate || 44100;
    if (chCount === 0 || len < Math.floor(sr * 0.25)) return buf;

    const ch0 = buf.getChannelData(0);
    // 1. Compute coarse RMS in 10ms frames to strip encoder padding & fade-in/out tails
    const hop = Math.max(64, Math.floor(sr * 0.01));
    const nFrames = Math.floor(len / hop);
    if (nFrames < 12) return buf;
    const frameRms = new Float32Array(nFrames);
    let maxRms = 0;
    for (let f = 0; f < nFrames; f++) {
      let sum = 0;
      const start = f * hop;
      for (let k = 0; k < hop; k++) {
        const s = ch0[start + k];
        sum += s * s;
      }
      const rms = Math.sqrt(sum / hop);
      frameRms[f] = rms;
      if (rms > maxRms) maxRms = rms;
    }
    if (maxRms < 1e-4) return buf;

    const thresh = maxRms * 0.18;
    let fStart = 0;
    let fEnd = nFrames - 1;
    while (fStart < fEnd && frameRms[fStart] < thresh) fStart++;
    while (fEnd > fStart && frameRms[fEnd] < thresh) fEnd--;
    const activeFrames = fEnd - fStart + 1;
    const marginF = Math.floor(activeFrames * 0.10);
    const sIdx = (fStart + marginF) * hop;
    const eIdx = Math.min(len, (fEnd - marginF + 1) * hop);
    const trimLen = eIdx - sIdx;
    if (trimLen < 2048) return buf;

    // 2. Compute 45ms sliding RMS envelope & find median RMS for smooth leveling
    const winHalf = Math.max(64, Math.floor(sr * 0.0225));
    const winSize = winHalf * 2 + 1;
    const monoSq = new Float32Array(trimLen);
    for (let i = 0; i < trimLen; i++) {
      let e = 0;
      for (let c = 0; c < chCount; c++) {
        const s = buf.getChannelData(c)[sIdx + i];
        e += s * s;
      }
      monoSq[i] = e / chCount;
    }
    const prefix = new Float64Array(trimLen + 1);
    for (let i = 0; i < trimLen; i++) prefix[i + 1] = prefix[i] + monoSq[i];

    const localRms = new Float32Array(trimLen);
    const sampleStride = Math.max(1, Math.floor(trimLen / 512));
    const rmsSamples: number[] = [];
    for (let i = 0; i < trimLen; i++) {
      const a = Math.max(0, i - winHalf);
      const b = Math.min(trimLen, i + winHalf + 1);
      const r = Math.sqrt(Math.max(1e-10, (prefix[b] - prefix[a]) / Math.max(1, b - a)));
      localRms[i] = r;
      if (i % sampleStride === 0) rmsSamples.push(r);
    }
    rmsSamples.sort((a, b) => a - b);
    const targetRms = rmsSamples[Math.floor(rmsSamples.length * 0.5)] || maxRms * 0.55;
    if (targetRms < 1e-4 || winSize <= 0) return buf;

    // Smooth per-sample leveling gain toward median loudness
    const gainEnv = new Float32Array(trimLen);
    let smGain = 1.0;
    const alpha = 1 - Math.exp(-1 / Math.max(1, sr * 0.018));
    for (let i = 0; i < trimLen; i++) {
      const rawG = Math.max(0.48, Math.min(2.15, targetRms / Math.max(1e-4, localRms[i])));
      smGain += (rawG - smGain) * alpha;
      gainEnv[i] = smGain;
    }

    // 3. Equal-power overlap-add seamless loop (24% tail blended smoothly into head at wrap point)
    const ovLen = Math.floor(trimLen * 0.24);
    const loopLen = trimLen - ovLen;
    if (ovLen < 128 || loopLen < 1024) return buf;

    const out = ctx.createBuffer(chCount, loopLen, sr);
    for (let c = 0; c < chCount; c++) {
      const src = buf.getChannelData(c);
      const dst = out.getChannelData(c);
      for (let k = 0; k < ovLen; k++) {
        const phase = (k / Math.max(1, ovLen - 1)) * (Math.PI * 0.5);
        const wTail = Math.cos(phase);
        const wHead = Math.sin(phase);
        const headS = src[sIdx + k] * gainEnv[k];
        const tailS = src[sIdx + loopLen + k] * gainEnv[loopLen + k];
        dst[k] = tailS * wTail + headS * wHead;
      }
      for (let k = ovLen; k < loopLen; k++) {
        dst[k] = src[sIdx + k] * gainEnv[k];
      }
    }
    return out;
  }

  private playSample(
    key: string,
    vol: number,
    pitch = 1,
    at?: THREE.Vector3,
    refDist = 55,
  ): boolean {
    if (!this.ctx) return false;
    const buf = this.sfxBufs.get(key);
    if (!buf) return false;

    let effVol = vol;
    if (at) {
      const dist = at.distanceTo(this.listener);
      effVol = vol * Math.min(1, refDist / Math.max(refDist, dist));
    }
    if (effVol < 0.015) return true;

    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.max(0.25, pitch * (0.96 + Math.random() * 0.08));

    const g = c.createGain();
    g.gain.value = effVol;

    src.connect(g);
    g.connect(this.bus);
    src.onended = () => {
      try {
        src.disconnect();
        g.disconnect();
      } catch {}
    };
    src.start();
    return true;
  }

  /**
   * Sample-first resolver: checks an ordered list of preferred sample keys (optional drop-ins first,
   * then real bundled FotG MP3 samples), applying optional pitch, filter, offset, and duration shaping.
   * Returns true if a real sample was played (or culled by distance), false if caller should run synth fallback.
   */
  private playSampleFirst(
    keys: readonly string[],
    vol: number,
    pitch = 1,
    at?: THREE.Vector3,
    refDist = 55,
    opts?: {
      filterType?: BiquadFilterType;
      filterFreq?: number;
      filterQ?: number;
      offset?: number;
      duration?: number;
      fadeOut?: number;
      pitchJitter?: number;
    },
  ): boolean {
    if (!this.ctx) return false;
    let buf: AudioBuffer | undefined;
    for (let i = 0; i < keys.length; i++) {
      const candidate = this.sfxBufs.get(keys[i]);
      if (candidate) {
        buf = candidate;
        break;
      }
    }
    if (!buf) return false;

    let effVol = vol;
    if (at) {
      const dist = at.distanceTo(this.listener);
      effVol = vol * Math.min(1, refDist / Math.max(refDist, dist));
    }
    if (effVol < 0.015) return true;

    const c = this.ctx;
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = buf;
    const jitter = opts?.pitchJitter ?? 0.04;
    const rate = Math.max(0.25, pitch * (1 - jitter + Math.random() * jitter * 2));
    src.playbackRate.value = rate;

    const g = c.createGain();
    const cleanupNodes: AudioNode[] = [src, g];

    let head: AudioNode = src;
    if (opts?.filterType && opts.filterFreq) {
      const flt = c.createBiquadFilter();
      flt.type = opts.filterType;
      flt.frequency.value = opts.filterFreq;
      if (opts.filterQ !== undefined) flt.Q.value = opts.filterQ;
      head.connect(flt);
      head = flt;
      cleanupNodes.push(flt);
    }

    const offset = Math.max(0, Math.min(Math.max(0, buf.duration - 0.04), opts?.offset ?? 0));
    const dur = opts?.duration;
    if (dur && dur > 0.02) {
      const fade = Math.min(dur * 0.65, opts?.fadeOut ?? 0.08);
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(effVol, t + 0.005);
      g.gain.setValueAtTime(effVol, t + Math.max(0.006, dur - fade));
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    } else {
      g.gain.value = effVol;
    }

    head.connect(g);
    g.connect(this.bus);
    src.onended = () => {
      for (const n of cleanupNodes) {
        try {
          n.disconnect();
        } catch {}
      }
    };
    if (dur && dur > 0.02) {
      src.start(t, offset, dur / rate + 0.04);
      try {
        src.stop(t + dur + 0.02);
      } catch {}
    } else {
      src.start(t, offset);
    }
    return true;
  }

  /** Return list of optional drop-in FotG/OpenGalaxy SFX stems not currently present in public/assets/fotg/sfx/. */
  getMissingSfxAssets(): readonly OptionalFotgSfxKey[] {
    return MISSING_SFX_ASSETS;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.48, this.ctx.currentTime, 0.035);
    if (this.activeVoiceEl) this.activeVoiceEl.muted = m;
    if (m && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.syncMusicMute();
  }

  setMusicMuted(m: boolean) {
    this.musicMuted = m;
    this.syncMusicMute();
  }

  setMusicBaseUrl(baseUrl: string) {
    this.musicBaseUrl = baseUrl;
    this.voiceBaseUrl = baseUrl.replace(/music\/?$/, 'voices/');
  }

  setMusicOverride(track: MusicTrack | null) {
    this.musicOverride = track;
    if (track === 'silent' || track === 'none') {
      this.desiredMusic = track;
      this.activeMusicTrack = track;
      this.activeClassicalId = null;
      for (const [, el] of this.musicEls) {
        el.volume = 0;
        if (!el.paused) {
          try {
            el.pause();
          } catch {}
        }
      }
      this.organMix = 0;
      this.starClusterMix = 0;
      if (this.ctx) {
        const now = this.ctx.currentTime;
        if (this.organBus) this.organBus.gain.setTargetAtTime(0, now, 0.03);
        if (this.starClusterBus) this.starClusterBus.gain.setTargetAtTime(0, now, 0.03);
      }
      return;
    }
    if (track !== null) {
      this.setMusic(track);
    } else {
      this.setMusic(this.lastRequestedMusic);
    }
  }

  getMusicOverride(): MusicTrack | null {
    return this.musicOverride;
  }

  private isSilentTrack(track: MusicTrack): track is 'none' | 'silent' {
    return track === 'none' || track === 'silent';
  }

  private getMusicEl(id: ClassicalFileId): HTMLAudioElement {
    let el = this.musicEls.get(id);
    if (!el) {
      el = new window.Audio(`${this.musicBaseUrl}${CLASSICAL_LIBRARY[id].file}`);
      el.loop = false;
      el.preload = 'none';
      el.volume = 0;
      el.muted = this.muted || this.musicMuted;
      el.addEventListener('ended', () => {
        if (id === this.activeClassicalId && !this.isSilentTrack(this.desiredMusic)) {
          this.advancePlaylistTrack(this.desiredMusic);
        }
      });
      this.musicEls.set(id, el);
    }
    return el;
  }

  /** Set atmospheric subterranean cave / environment reverb wet send (0 = dry space/outdoors, 0.35..0.65 = Geonosis caves). */
  setEnvironmentReverb(amount: number): void {
    const clamped = Math.max(0, Math.min(1, amount));
    this.envReverbAmount = clamped;
    if (this.ctx && this.envReverbSend) {
      this.envReverbSend.gain.setTargetAtTime(clamped * 0.52, this.ctx.currentTime, 0.06);
    }
  }

  /** Procedural stereo subterranean limestone cave impulse response (early slapback echoes + damped rocky decay). */
  private buildCaveImpulse(c: AudioContext, durSec: number): AudioBuffer {
    const sr = c.sampleRate;
    const len = Math.floor(sr * durSec);
    const buf = c.createBuffer(2, len, sr);
    const caveTaps = [0.019, 0.038, 0.067, 0.104, 0.149, 0.212, 0.288];
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const u = i / len;
        const env = Math.pow(1 - u, 2.75);
        const w = Math.random() * 2 - 1;
        // Limestone walls absorb highs rapidly on each bounce
        const alpha = 0.32 - u * 0.24;
        lp += (w - lp) * Math.max(0.035, alpha);
        data[i] = lp * env * 0.56;
      }
      for (let k = 0; k < caveTaps.length; k++) {
        const tapSec = caveTaps[k] + (ch === 1 ? 0.007 + k * 0.002 : 0);
        const idx = Math.min(len - 1, Math.floor(tapSec * sr));
        data[idx] += (0.34 / (k + 1.15)) * (k % 2 === 0 ? 1 : -1);
      }
    }
    return buf;
  }

  private buildCathedralImpulse(c: AudioContext, durSec: number): AudioBuffer {
    const sr = c.sampleRate;
    const len = Math.floor(sr * durSec);
    const buf = c.createBuffer(2, len, sr);
    const earlyTaps = [0.022, 0.047, 0.083, 0.131, 0.194];
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const u = i / len;
        const env = Math.pow(1 - u, 2.35);
        const w = Math.random() * 2 - 1;
        // Warm stone-hall high-frequency damping as tail decays
        const alpha = 0.24 - u * 0.16;
        lp += (w - lp) * Math.max(0.04, alpha);
        data[i] = lp * env * 0.72;
      }
      for (let k = 0; k < earlyTaps.length; k++) {
        const idx = Math.min(len - 1, Math.floor((earlyTaps[k] + ch * 0.006) * sr));
        data[idx] += (0.28 / (k + 1)) * (k % 2 === 0 ? 1 : -1);
      }
    }
    return buf;
  }

  private advancePlaylistTrack(mood: Exclude<MusicTrack, 'none' | 'silent'>) {
    const list = MUSIC_PLAYLISTS[mood];
    if (list.length === 0) {
      this.activeClassicalId = null;
      return;
    }
    const nextIdx = ((this.playlistCursor.get(mood) ?? 0) + 1) % list.length;
    this.playlistCursor.set(mood, nextIdx);
    const nextId = list[nextIdx];
    if (nextId === this.activeClassicalId) {
      const el = this.getMusicEl(nextId);
      el.currentTime = 0;
      this.tryPlayMusic(el);
      return;
    }
    this.activeClassicalId = nextId;
    const el = this.getMusicEl(nextId);
    el.currentTime = 0;
    el.muted = this.muted || this.musicMuted;
    if (!this.muted && !this.musicMuted) {
      this.tryPlayMusic(el);
    }
  }

  private tryPlayMusic(el: HTMLAudioElement) {
    if (this.muted || this.musicMuted) return;
    const p = el.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        this.musicNeedsUnlock = true;
      });
    }
  }

  private syncMusicMute() {
    const silent = this.muted || this.musicMuted;
    for (const [id, el] of this.musicEls) {
      el.muted = silent;
      if (!silent && id === this.activeClassicalId && el.paused) {
        this.tryPlayMusic(el);
      }
    }
    if (this.musicSynthMaster && this.ctx) {
      const duck = this.voicePlaying && !this.muted ? 0.35 : 1.0;
      this.musicSynthMaster.gain.setTargetAtTime(silent ? 0 : duck, this.ctx.currentTime, 0.06);
    }
  }

  /** Called on user gesture (click / key / touch / gamepad) to start music if autoplay was blocked. */
  unlockMusic() {
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.activeClassicalId || this.isSilentTrack(this.desiredMusic) || this.muted || this.musicMuted) return;
    const el = this.getMusicEl(this.activeClassicalId);
    if (this.musicNeedsUnlock || el.paused) {
      this.musicNeedsUnlock = false;
      this.tryPlayMusic(el);
    }
  }

  /** Switch classical CC0/Public-Domain orchestral mood with automatic multi-track rotation and smooth crossfade. */
  setMusic(track: MusicTrack) {
    if (!this) return;
    if (!this.musicOverride) {
      this.lastRequestedMusic = track;
    } else if (track !== this.musicOverride) {
      this.lastRequestedMusic = track;
    }
    const effTrack = this.musicOverride ?? track;
    if (effTrack === this.desiredMusic) {
      if (!this.isSilentTrack(effTrack) && this.activeClassicalId && !this.muted && !this.musicMuted && !this.musicNeedsUnlock) {
        const el = this.getMusicEl(this.activeClassicalId);
        if (el.paused) this.tryPlayMusic(el);
      }
      return;
    }
    this.desiredMusic = effTrack;
    this.activeMusicTrack = effTrack;
    if (this.isSilentTrack(effTrack)) {
      this.activeClassicalId = null;
      return;
    }
    if (effTrack === 'darth_jar_jar') {
      this.organBeatAcc = 0.72;
      this.organStepIdx = 0;
    } else if (effTrack === 'star_cluster') {
      this.starClusterPadAcc = 2.9;
      this.starClusterChimeAcc = 1.6;
    }
    const list = MUSIC_PLAYLISTS[effTrack];
    if (list.length === 0) {
      this.activeClassicalId = null;
      return;
    }
    const idx = (this.playlistCursor.get(effTrack) ?? 0) % list.length;
    const nextId = list[idx];
    this.activeClassicalId = nextId;
    const el = this.getMusicEl(nextId);
    el.muted = this.muted || this.musicMuted;
    if (!this.muted && !this.musicMuted) {
      this.tryPlayMusic(el);
    }
  }

  get currentMusic(): MusicTrack {
    return this.activeMusicTrack;
  }

  /** Trigger a one-shot orchestral musical cue (e.g. 'hyperspace_exit_cue'). */
  playMusicCue(cue: MusicCue) {
    if (cue === 'hyperspace_exit_cue') {
      this.playHyperspaceExitSting();
    }
  }

  /** Crisp dramatic brass & strings musical sting played alongside hyperspace exit reversion SFX. */
  playHyperspaceExitSting() {
    if (this.muted || this.musicMuted || !this.ctx || !this.musicSynthMaster) return;
    if (!this.gate('hyperspace_exit_sting', 0.85)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const dest = this.musicSynthMaster;

    // 1) Deep orchestral timpani & contrabass impact
    const timpOsc = c.createOscillator();
    const timpG = c.createGain();
    timpOsc.type = 'sine';
    timpOsc.frequency.setValueAtTime(112, t);
    timpOsc.frequency.exponentialRampToValueAtTime(48, t + 0.42);
    timpG.gain.setValueAtTime(0.0005, t);
    timpG.gain.linearRampToValueAtTime(0.28, t + 0.012);
    timpG.gain.exponentialRampToValueAtTime(0.0005, t + 0.65);
    timpOsc.connect(timpG);
    timpG.connect(dest);
    timpOsc.onended = () => {
      try {
        timpOsc.disconnect();
        timpG.disconnect();
      } catch {}
    };
    timpOsc.start(t);
    timpOsc.stop(t + 0.68);

    // 2) Dramatic Star Wars low brass unison-to-fifth punch (D2, D3, A3, D4)
    const brassFilter = c.createBiquadFilter();
    brassFilter.type = 'lowpass';
    brassFilter.Q.value = 1.6;
    brassFilter.frequency.setValueAtTime(340, t);
    brassFilter.frequency.exponentialRampToValueAtTime(2150, t + 0.14);
    brassFilter.frequency.exponentialRampToValueAtTime(760, t + 1.35);

    const brassGain = c.createGain();
    brassGain.gain.setValueAtTime(0.0005, t);
    brassGain.gain.linearRampToValueAtTime(0.16, t + 0.045);
    brassGain.gain.setValueAtTime(0.13, t + 0.42);
    brassGain.gain.exponentialRampToValueAtTime(0.0005, t + 1.48);
    brassFilter.connect(brassGain);
    brassGain.connect(dest);
    if (this.cathedralReverb) brassGain.connect(this.cathedralReverb);

    const brassFreqs = [73.42, 146.83, 220.0, 293.66];
    for (let i = 0; i < brassFreqs.length; i++) {
      const f = brassFreqs[i];
      const o = c.createOscillator();
      o.type = i === 0 ? 'triangle' : 'sawtooth';
      o.frequency.setValueAtTime(f * (i % 2 === 0 ? 0.998 : 1.002), t);
      o.connect(brassFilter);
      if (i === 0) {
        o.onended = () => {
          try {
            brassFilter.disconnect();
            brassGain.disconnect();
          } catch {}
        };
      }
      o.start(t);
      o.stop(t + 1.52);
    }

    // 3) Soaring high octave strings shimmer swell (D5, A5, D6)
    const strFilter = c.createBiquadFilter();
    strFilter.type = 'bandpass';
    strFilter.frequency.setValueAtTime(1450, t + 0.05);
    strFilter.Q.value = 0.8;

    const strGain = c.createGain();
    strGain.gain.setValueAtTime(0.0005, t + 0.04);
    strGain.gain.linearRampToValueAtTime(0.085, t + 0.34);
    strGain.gain.exponentialRampToValueAtTime(0.0005, t + 1.65);
    strFilter.connect(strGain);
    strGain.connect(dest);
    if (this.cathedralReverb) strGain.connect(this.cathedralReverb);

    for (const [idx, f] of ([587.33, 880.0, 1174.66] as const).entries()) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f, t + 0.04);
      o.detune.setValueAtTime(idx === 1 ? 6 : -5, t + 0.04);
      o.connect(strFilter);
      if (idx === 0) {
        o.onended = () => {
          try {
            strFilter.disconnect();
            strGain.disconnect();
          } catch {}
        };
      }
      o.start(t + 0.04);
      o.stop(t + 1.68);
    }
  }

  /** Play voice-over clip (Google AI Studio MP3 via radio/PA WebAudio routing, or clean speech fallback) with music ducking. */
  playVoice(clip: VoiceClipKey, onEnded?: () => void) {
    this.stopVoice();
    const meta = VOICE_CLIP_META[clip];
    if (!meta) {
      onEnded?.();
      return;
    }
    this.init();
    const token = ++this.voicePlaybackToken;
    this.activeVoiceKey = clip;
    this.voicePlaying = true;

    if (meta.channel === 'pa') {
      this.playHangarPaChime();
    } else {
      this.playHolocommChime();
    }

    const finish = () => {
      if (this.voicePlaybackToken !== token) return;
      this.activeVoiceEl = null;
      this.activeVoiceSrc = null;
      this.activeVoiceKey = null;
      this.voicePlaying = false;
      if (this.voiceFallbackTimer !== null) {
        clearTimeout(this.voiceFallbackTimer);
        this.voiceFallbackTimer = null;
      }
      onEnded?.();
    };

    if (this.muted) {
      finish();
      return;
    }

    const cached = this.voiceBufs.get(clip);
    if (cached && this.ctx && this.voiceBus) {
      this.playDecodedVoiceBuffer(cached, meta.channel, token, finish);
      return;
    }

    if (this.missingVoiceClips.has(clip) || !BUNDLED_VOICE_CLIPS.has(clip)) {
      this.playSpeechFallback(meta, token, finish);
      return;
    }

    const url = `${this.voiceBaseUrl}${clip}.mp3`;
    if (this.ctx && this.voiceBus) {
      const ctxRef = this.ctx;
      void fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error('missing_voice');
          return res.arrayBuffer();
        })
        .then((ab) => {
          if (!ab || ab.byteLength === 0) throw new Error('empty_voice');
          return ctxRef.decodeAudioData(ab.slice(0));
        })
        .then((buf) => {
          this.voiceBufs.set(clip, buf);
          if (this.voicePlaybackToken !== token || this.muted) return;
          this.playDecodedVoiceBuffer(buf, meta.channel, token, finish);
        })
        .catch(() => {
          this.missingVoiceClips.add(clip);
          if (this.voicePlaybackToken !== token || this.muted) return;
          this.playSpeechFallback(meta, token, finish);
        });
      return;
    }

    // Fallback when WebAudio context is unavailable prior to first gesture
    const el = new window.Audio(url);
    el.preload = 'auto';
    el.volume = 0.94;
    el.muted = this.muted;
    this.activeVoiceEl = el;
    el.addEventListener('ended', finish, { once: true });
    el.addEventListener(
      'error',
      () => {
        this.missingVoiceClips.add(clip);
        if (this.voicePlaybackToken !== token) return;
        this.activeVoiceEl = null;
        this.playSpeechFallback(meta, token, finish);
      },
      { once: true },
    );
    const p = el.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        // Autoplay blocked before first gesture: retry automatically on next unlock
      });
    }
  }

  /** Backward-compatible alias for `playVoice()`. */
  playAckbarVoice(clip: AckbarVoiceKey, onEnded?: () => void) {
    this.playVoice(clip, onEnded);
  }

  private playDecodedVoiceBuffer(
    buf: AudioBuffer,
    channel: 'radio' | 'pa',
    token: number,
    onDone: () => void,
  ) {
    if (!this.ctx || !this.voiceBus || this.voicePlaybackToken !== token) return;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf;

    const cleanupNodes: AudioNode[] = [src];
    if (channel === 'radio') {
      // Pilot / holocomm radio bandpass (320-3400 Hz) + intelligible vocal presence
      const hp = c.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 320;
      hp.Q.value = 0.85;

      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3400;
      lp.Q.value = 0.85;

      const mid = c.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 1450;
      mid.Q.value = 1.2;
      mid.gain.value = 3.2;

      const outGain = c.createGain();
      outGain.gain.value = 0.98;

      src.connect(hp);
      hp.connect(lp);
      lp.connect(mid);
      mid.connect(outGain);
      outGain.connect(this.voiceBus);
      cleanupNodes.push(hp, lp, mid, outGain);
    } else {
      // Wide hangar bay PA system with clean hall slapback delay + stone/steel reverb send
      const hp = c.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 240;
      hp.Q.value = 0.7;

      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4400;
      lp.Q.value = 0.8;

      const horn = c.createBiquadFilter();
      horn.type = 'peaking';
      horn.frequency.value = 1650;
      horn.Q.value = 1.1;
      horn.gain.value = 2.6;

      const dryG = c.createGain();
      dryG.gain.value = 0.68;

      const slapDelay = c.createDelay(0.4);
      slapDelay.delayTime.value = 0.118;
      const slapLp = c.createBiquadFilter();
      slapLp.type = 'lowpass';
      slapLp.frequency.value = 2200;
      const slapFb = c.createGain();
      slapFb.gain.value = 0.24;
      const slapWet = c.createGain();
      slapWet.gain.value = 0.34;

      src.connect(hp);
      hp.connect(lp);
      lp.connect(horn);
      horn.connect(dryG);
      dryG.connect(this.voiceBus);

      horn.connect(slapDelay);
      slapDelay.connect(slapLp);
      slapLp.connect(slapFb);
      slapFb.connect(slapDelay);
      slapLp.connect(slapWet);
      slapWet.connect(this.voiceBus);
      cleanupNodes.push(hp, lp, horn, dryG, slapDelay, slapLp, slapFb, slapWet);

      if (this.voiceReverb) {
        const revSend = c.createGain();
        revSend.gain.value = 1.0;
        horn.connect(revSend);
        revSend.connect(this.voiceReverb);
        cleanupNodes.push(revSend);
      }
    }

    this.activeVoiceSrc = src;
    src.onended = () => {
      for (const n of cleanupNodes) {
        try {
          n.disconnect();
        } catch {}
      }
      if (this.activeVoiceSrc === src) this.activeVoiceSrc = null;
      onDone();
    };
    const leadDelay = channel === 'pa' ? 0.24 : 0.11;
    src.start(c.currentTime + leadDelay);
  }

  private playSpeechFallback(meta: VoiceClipMeta, token: number, onDone: () => void) {
    if (this.voicePlaybackToken !== token || this.muted) return;
    const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
    const words = meta.transcript.trim().split(/\s+/).length;
    const estMs = Math.max(1800, Math.min(18000, Math.round((words / 2.5) * 1000)));

    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      // Clean melodic comms cadence fallback (never harsh static bursts)
      this.playCleanCommsFallbackCadence(meta.channel);
      this.voiceFallbackTimer = setTimeout(onDone, 850);
      return;
    }

    try {
      synth.cancel();
      const utter = new SpeechSynthesisUtterance(meta.transcript);
      utter.lang = 'en-US';
      utter.pitch = meta.pitch;
      utter.rate = meta.rate;
      utter.volume = 0.88;

      const voices = synth.getVoices();
      if (voices && voices.length > 0) {
        const enVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
        const pool = enVoices.length > 0 ? enVoices : voices;
        const wantFemale = meta.gender === 'female';
        const picked =
          pool.find((v) =>
            wantFemale
              ? /zira|samantha|victoria|karen|aria|jenny|female|google us english/i.test(v.name)
              : /david|mark|alex|daniel|george|guy|male/i.test(v.name),
          ) ?? pool[0];
        if (picked) utter.voice = picked;
      }

      utter.onend = () => onDone();
      utter.onerror = () => onDone();

      // Safety guard in case embedded browser speech engine never fires onend
      this.voiceFallbackTimer = setTimeout(onDone, estMs + 2500);
      const startDelay = meta.channel === 'pa' ? 240 : 110;
      setTimeout(() => {
        if (this.voicePlaybackToken !== token || this.muted) return;
        try {
          synth.speak(utter);
        } catch {
          onDone();
        }
      }, startDelay);
    } catch {
      this.playCleanCommsFallbackCadence(meta.channel);
      this.voiceFallbackTimer = setTimeout(onDone, 850);
    }
  }

  private playCleanCommsFallbackCadence(channel: 'radio' | 'pa') {
    if (this.muted || !this.ctx || !this.voiceBus) return;
    const c = this.ctx;
    const t = c.currentTime + 0.14;
    const notes = channel === 'pa' ? [523.25, 659.25, 783.99] : [622.25, 783.99, 698.46];
    for (let i = 0; i < notes.length; i++) {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], t + i * 0.14);
      g.gain.setValueAtTime(0.0005, t + i * 0.14);
      g.gain.linearRampToValueAtTime(0.075, t + i * 0.14 + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0005, t + i * 0.14 + 0.18);
      osc.connect(g);
      g.connect(this.voiceBus);
      osc.start(t + i * 0.14);
      osc.stop(t + i * 0.14 + 0.2);
    }
  }

  stopVoice() {
    this.voicePlaybackToken++;
    if (this.voiceFallbackTimer !== null) {
      clearTimeout(this.voiceFallbackTimer);
      this.voiceFallbackTimer = null;
    }
    if (this.activeVoiceSrc) {
      try {
        this.activeVoiceSrc.onended = null;
        this.activeVoiceSrc.stop();
        this.activeVoiceSrc.disconnect();
      } catch {
        // ignore
      }
      this.activeVoiceSrc = null;
    }
    if (this.activeVoiceEl) {
      try {
        this.activeVoiceEl.pause();
        this.activeVoiceEl.currentTime = 0;
      } catch {
        // ignore
      }
      this.activeVoiceEl = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.activeVoiceKey = null;
    this.voicePlaying = false;
  }

  stopAckbarVoice() {
    this.stopVoice();
  }

  isVoiceSpeaking(): boolean {
    if (!this.voicePlaying) return false;
    if (this.activeVoiceEl) return !this.activeVoiceEl.paused;
    return true;
  }

  isAckbarSpeaking(): boolean {
    return this.isVoiceSpeaking();
  }

  getActiveVoiceKey(): VoiceClipKey | null {
    return this.voicePlaying ? this.activeVoiceKey : null;
  }

  private playHolocommChime() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const target = this.voiceBus ?? this.bus;
    for (const [freq, off] of [
      [1180, 0.0],
      [1560, 0.055],
    ] as const) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + off);
      g.gain.setValueAtTime(0.0001, now + off);
      g.gain.linearRampToValueAtTime(0.08, now + off + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + off + 0.052);
      osc.connect(g);
      g.connect(target);
      osc.start(now + off);
      osc.stop(now + off + 0.06);
    }
  }

  private playHangarPaChime() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const target = this.voiceBus ?? this.bus;
    // Warm two-note starship hangar intercom bell (E5 -> C5) with soft harmonic overtone
    for (const [freq, off] of [
      [659.25, 0.0],
      [523.25, 0.14],
    ] as const) {
      const osc = this.ctx.createOscillator();
      const over = this.ctx.createOscillator();
      const overG = this.ctx.createGain();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + off);
      over.type = 'triangle';
      over.frequency.setValueAtTime(freq * 2, now + off);
      overG.gain.value = 0.22;
      g.gain.setValueAtTime(0.0001, now + off);
      g.gain.linearRampToValueAtTime(0.09, now + off + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + off + 0.34);
      osc.connect(g);
      over.connect(overG);
      overG.connect(g);
      g.connect(target);
      if (this.voiceReverb) {
        const revSend = this.ctx.createGain();
        revSend.gain.value = 0.85;
        g.connect(revSend);
        revSend.connect(this.voiceReverb);
        osc.onended = () => {
          try {
            osc.disconnect();
            over.disconnect();
            overG.disconnect();
            g.disconnect();
            revSend.disconnect();
          } catch {}
        };
      } else {
        osc.onended = () => {
          try {
            osc.disconnect();
            over.disconnect();
            overG.disconnect();
            g.disconnect();
          } catch {}
        };
      }
      osc.start(now + off);
      over.start(now + off);
      osc.stop(now + off + 0.36);
      over.stop(now + off + 0.36);
    }
  }

  /** Trigger one bar/beat step of the procedural Darth Jar Jar gothic Cathedral Pipe-Organ + brass leitmotif. */
  private triggerDarthJarJarBeat(step: OrganBeatStep, beatDur: number) {
    if (!this.ctx || !this.organBus) return;
    const c = this.ctx;
    const t = c.currentTime;
    const dest = this.organBus;

    // 1) 32' & 16' Cathedral Pedal Sub-Bass Pipe
    const pedSub = c.createOscillator();
    const ped16 = c.createOscillator();
    const pedLp = c.createBiquadFilter();
    const pedG = c.createGain();
    pedSub.type = 'sine';
    pedSub.frequency.setValueAtTime(step.pedalHz, t);
    ped16.type = 'sawtooth';
    ped16.frequency.setValueAtTime(step.pedalHz * 2, t);
    pedLp.type = 'lowpass';
    pedLp.frequency.setValueAtTime(240, t);
    pedLp.Q.value = 1.4;
    pedG.gain.setValueAtTime(0.0005, t);
    pedG.gain.linearRampToValueAtTime(0.28, t + 0.045);
    pedG.gain.setValueAtTime(0.24, t + beatDur * 0.78);
    pedG.gain.exponentialRampToValueAtTime(0.0005, t + beatDur * 1.18);
    pedSub.connect(pedG);
    ped16.connect(pedLp);
    pedLp.connect(pedG);
    pedG.connect(dest);
    pedSub.onended = () => {
      try {
        pedSub.disconnect();
        ped16.disconnect();
        pedLp.disconnect();
        pedG.disconnect();
      } catch {}
    };
    pedSub.start(t);
    ped16.start(t);
    pedSub.stop(t + beatDur * 1.22);
    ped16.stop(t + beatDur * 1.22);

    // 2) Great Manual Gothic Cathedral Pipes (8' Principal + 4' Octave + 2-2/3' sharp reed harmonics)
    const manualFilter = c.createBiquadFilter();
    manualFilter.type = 'lowpass';
    manualFilter.frequency.setValueAtTime(2650, t);
    manualFilter.Q.value = 0.9;

    const reedFormant = c.createBiquadFilter();
    reedFormant.type = 'peaking';
    reedFormant.frequency.setValueAtTime(1080, t);
    reedFormant.Q.value = 2.2;
    reedFormant.gain.setValueAtTime(4.8, t);

    const manualGain = c.createGain();
    const chordAmp = 0.14 / Math.sqrt(step.chordHz.length);
    manualGain.gain.setValueAtTime(0.0005, t);
    manualGain.gain.linearRampToValueAtTime(chordAmp, t + 0.038);
    manualGain.gain.setValueAtTime(chordAmp * 0.88, t + beatDur * 0.72);
    manualGain.gain.exponentialRampToValueAtTime(0.0005, t + beatDur * 1.12);

    manualFilter.connect(reedFormant);
    reedFormant.connect(manualGain);
    manualGain.connect(dest);

    for (let i = 0; i < step.chordHz.length; i++) {
      const f = step.chordHz[i];
      const o8 = c.createOscillator();
      const o4 = c.createOscillator();
      const o4G = c.createGain();
      o8.type = 'sawtooth';
      o8.frequency.setValueAtTime(f, t);
      o8.detune.setValueAtTime(i % 2 === 0 ? -3.5 : 3.5, t);
      o4.type = 'triangle';
      o4.frequency.setValueAtTime(f * 2, t);
      o4G.gain.value = 0.45;
      o8.connect(manualFilter);
      o4.connect(o4G);
      o4G.connect(manualFilter);
      if (i === 0) {
        o8.onended = () => {
          try {
            manualFilter.disconnect();
            reedFormant.disconnect();
            manualGain.disconnect();
          } catch {}
        };
      }
      o8.start(t);
      o4.start(t);
      o8.stop(t + beatDur * 1.16);
      o4.stop(t + beatDur * 1.16);
    }

    // 3) Solo Gothic Reed Leitmotif Voice (cutting 8' Trumpet + Twelfth harmonic)
    if (step.melodyHz) {
      const mf = step.melodyHz;
      const m1 = c.createOscillator();
      const m2 = c.createOscillator();
      const m2G = c.createGain();
      const mBp = c.createBiquadFilter();
      const mGain = c.createGain();
      m1.type = 'sawtooth';
      m1.frequency.setValueAtTime(mf, t);
      m2.type = 'sawtooth';
      m2.frequency.setValueAtTime(mf * 3.0, t); // sharp pipe organ twelfth harmonic
      m2G.gain.value = 0.22;
      mBp.type = 'lowpass';
      mBp.frequency.setValueAtTime(2900, t);
      mGain.gain.setValueAtTime(0.0005, t);
      mGain.gain.linearRampToValueAtTime(0.115, t + 0.03);
      mGain.gain.setValueAtTime(0.095, t + beatDur * 0.68);
      mGain.gain.exponentialRampToValueAtTime(0.0005, t + beatDur * 1.05);
      m1.connect(mBp);
      m2.connect(m2G);
      m2G.connect(mBp);
      mBp.connect(mGain);
      mGain.connect(dest);
      m1.onended = () => {
        try {
          m1.disconnect();
          m2.disconnect();
          m2G.disconnect();
          mBp.disconnect();
          mGain.disconnect();
        } catch {}
      };
      m1.start(t);
      m2.start(t);
      m1.stop(t + beatDur * 1.08);
      m2.stop(t + beatDur * 1.08);
    }

    // 4) Ominous Imperial Low Brass Stabs + Dark Kettle Drum Gravity
    if (step.brassHit) {
      const bf = step.pedalHz * 2;
      const b1 = c.createOscillator();
      const b2 = c.createOscillator();
      const bLp = c.createBiquadFilter();
      const bGain = c.createGain();
      b1.type = 'sawtooth';
      b1.frequency.setValueAtTime(bf, t);
      b2.type = 'sawtooth';
      b2.frequency.setValueAtTime(bf * 1.5, t);
      bLp.type = 'lowpass';
      bLp.Q.value = 2.0;
      bLp.frequency.setValueAtTime(220, t);
      bLp.frequency.exponentialRampToValueAtTime(980, t + 0.09);
      bLp.frequency.exponentialRampToValueAtTime(340, t + beatDur * 0.72);
      bGain.gain.setValueAtTime(0.0005, t);
      bGain.gain.linearRampToValueAtTime(0.16, t + 0.032);
      bGain.gain.exponentialRampToValueAtTime(0.0005, t + beatDur * 0.8);
      b1.connect(bLp);
      b2.connect(bLp);
      bLp.connect(bGain);
      bGain.connect(dest);
      b1.onended = () => {
        try {
          b1.disconnect();
          b2.disconnect();
          bLp.disconnect();
          bGain.disconnect();
        } catch {}
      };
      b1.start(t);
      b2.start(t);
      b1.stop(t + beatDur * 0.84);
      b2.stop(t + beatDur * 0.84);
    }
  }

  /** Trigger lush ethereal celestial pad chord for the Kevin Kiner-inspired Star Cluster layer. */
  private triggerStarClusterPad(chord: readonly number[]) {
    if (!this.ctx || !this.starClusterBus) return;
    const c = this.ctx;
    const t = c.currentTime;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1150, t);
    lp.frequency.linearRampToValueAtTime(1750, t + 2.0);
    lp.frequency.linearRampToValueAtTime(980, t + 4.8);

    const g = c.createGain();
    const amp = 0.075 / Math.sqrt(chord.length);
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(amp, t + 1.45);
    g.gain.setValueAtTime(amp * 0.82, t + 3.2);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 5.1);
    lp.connect(g);
    g.connect(this.starClusterBus);

    for (let i = 0; i < chord.length; i++) {
      const f = chord[i];
      const o1 = c.createOscillator();
      const o2 = c.createOscillator();
      o1.type = 'sine';
      o1.frequency.setValueAtTime(f, t);
      o2.type = 'triangle';
      o2.frequency.setValueAtTime(f * 1.003, t);
      o1.connect(lp);
      o2.connect(lp);
      if (i === 0) {
        o1.onended = () => {
          try {
            lp.disconnect();
            g.disconnect();
          } catch {}
        };
      }
      o1.start(t);
      o2.start(t);
      o1.stop(t + 5.2);
      o2.stop(t + 5.2);
    }
  }

  /** Delicate high crystalline celesta / glass-harmonica chime for the Star Cluster layer. */
  private triggerStarClusterChime(freq: number) {
    if (!this.ctx || !this.starClusterBus) return;
    const c = this.ctx;
    const t = c.currentTime;
    const o1 = c.createOscillator();
    const o2 = c.createOscillator();
    const o2G = c.createGain();
    const g = c.createGain();
    o1.type = 'sine';
    o1.frequency.setValueAtTime(freq, t);
    o2.type = 'sine';
    o2.frequency.setValueAtTime(freq * 2.0, t);
    o2G.gain.value = 0.18;
    g.gain.setValueAtTime(0.0004, t);
    g.gain.linearRampToValueAtTime(0.042, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0004, t + 2.4);
    o1.connect(g);
    o2.connect(o2G);
    o2G.connect(g);
    g.connect(this.starClusterBus);
    o1.onended = () => {
      try {
        o1.disconnect();
        o2.disconnect();
        o2G.disconnect();
        g.disconnect();
      } catch {}
    };
    o1.start(t);
    o2.start(t);
    o1.stop(t + 2.45);
    o2.stop(t + 2.45);
  }

  /** Smoothly crossfade classical tracks & procedural WebAudio themes (with voice ducking). */
  updateMusic(dt: number) {
    if (this.activeVoiceEl && !this.muted && this.activeVoiceEl.paused && this.voicePlaying) {
      const p = this.activeVoiceEl.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    if (dt <= 0) return;

    const clampedDt = Math.min(0.1, dt);
    const step = clampedDt * 0.85; // ~1.15s smooth orchestral crossfade
    const silent = this.muted || this.musicMuted;
    const duck = this.voicePlaying && !this.muted ? 0.35 : 1.0;

    // 1) Crossfade classical MP3 tracks
    for (const [id, el] of this.musicEls) {
      const isTarget = id === this.activeClassicalId && !this.isSilentTrack(this.desiredMusic) && !silent;
      const baseVol = CLASSICAL_LIBRARY[id].vol;
      const targetVol = isTarget ? baseVol * duck : 0;
      if (isTarget) {
        if (el.volume < targetVol) {
          el.volume = Math.min(targetVol, el.volume + step * baseVol);
        } else if (el.volume > targetVol) {
          el.volume = Math.max(targetVol, el.volume - step * baseVol * 1.6);
        }
      } else if (el.volume > 0.001) {
        el.volume = Math.max(0, el.volume - step * baseVol * 1.2);
        if (el.volume <= 0.001) {
          el.volume = 0;
          if (!el.paused) el.pause();
        }
      } else if (!el.paused) {
        el.pause();
      }
    }

    // 2) Crossfade & step procedural WebAudio themes (Darth Jar Jar Pipe-Organ + Star Cluster Celestial Synth)
    if (this.ctx && this.musicSynthMaster) {
      const now = this.ctx.currentTime;
      this.musicSynthMaster.gain.setTargetAtTime(silent ? 0 : duck, now, 0.08);

      const wantOrgan = this.desiredMusic === 'darth_jar_jar' && !silent;
      const organTarget = wantOrgan ? 1.0 : 0.0;
      if (this.organMix < organTarget) {
        this.organMix = Math.min(organTarget, this.organMix + clampedDt * 0.72);
      } else if (this.organMix > organTarget) {
        this.organMix = Math.max(organTarget, this.organMix - clampedDt * 0.95);
      }
      if (this.organBus) {
        this.organBus.gain.setTargetAtTime(this.organMix * 0.72, now, 0.06);
      }
      if (wantOrgan && this.ctx.state === 'running') {
        const beatDur = 0.81; // ~74 BPM ominous gothic organ march
        this.organBeatAcc += clampedDt;
        if (this.organBeatAcc >= beatDur) {
          this.organBeatAcc -= beatDur;
          const beat = DARTH_JAR_JAR_SCORE[this.organStepIdx % DARTH_JAR_JAR_SCORE.length];
          this.organStepIdx = (this.organStepIdx + 1) % DARTH_JAR_JAR_SCORE.length;
          this.triggerDarthJarJarBeat(beat, beatDur);
        }
      }

      const wantCluster = this.desiredMusic === 'star_cluster' && !silent;
      const clusterTarget = wantCluster ? 1.0 : 0.0;
      if (this.starClusterMix < clusterTarget) {
        this.starClusterMix = Math.min(clusterTarget, this.starClusterMix + clampedDt * 0.55);
      } else if (this.starClusterMix > clusterTarget) {
        this.starClusterMix = Math.max(clusterTarget, this.starClusterMix - clampedDt * 0.85);
      }
      if (this.starClusterBus) {
        this.starClusterBus.gain.setTargetAtTime(this.starClusterMix * 0.65, now, 0.08);
      }
      if (wantCluster && this.ctx.state === 'running') {
        this.starClusterPadAcc += clampedDt;
        if (this.starClusterPadAcc >= 3.2) {
          this.starClusterPadAcc -= 3.2;
          const chord = STAR_CLUSTER_CHORDS[this.starClusterChordIdx % STAR_CLUSTER_CHORDS.length];
          this.starClusterChordIdx = (this.starClusterChordIdx + 1) % STAR_CLUSTER_CHORDS.length;
          this.triggerStarClusterPad(chord);
        }
        this.starClusterChimeAcc += clampedDt;
        if (this.starClusterChimeAcc >= 2.15) {
          this.starClusterChimeAcc -= 2.15;
          const note = STAR_CLUSTER_CHIMES[this.starClusterChimeIdx % STAR_CLUSTER_CHIMES.length];
          this.starClusterChimeIdx = (this.starClusterChimeIdx + 1) % STAR_CLUSTER_CHIMES.length;
          this.triggerStarClusterChime(note);
        }
      }
    }
  }

  private distGain(gain: number, at?: THREE.Vector3, refDist = 30): number {
    if (!at) return gain;
    return gain / (1 + at.distanceTo(this.listener) / refDist);
  }

  private gate(key: string, minSec: number): boolean {
    if (!this.ctx) return false;
    const now = performance.now() * 0.001;
    const prev = this.lastTrig.get(key) ?? -999;
    if (now - prev < minSec) return false;
    this.lastTrig.set(key, now);
    return true;
  }

  private env(
    node: AudioNode,
    gain: number,
    attack: number,
    decay: number,
    at?: THREE.Vector3,
    startOffset = 0,
    shaperCurve?: Float32Array<ArrayBuffer>,
    refDist = 30,
    stereoPan = 0,
  ): { end: number; out: GainNode } {
    const c = this.ctx!;
    const t0 = c.currentTime + startOffset;
    const vol = Math.max(0.0001, this.distGain(gain, at, refDist));
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + Math.max(0.001, attack));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(0.002, attack + decay));

    if (shaperCurve) {
      const ws = c.createWaveShaper();
      ws.curve = shaperCurve;
      node.connect(ws);
      ws.connect(g);
    } else {
      node.connect(g);
    }
    if (stereoPan !== 0 && typeof c.createStereoPanner === 'function') {
      const panner = c.createStereoPanner();
      panner.pan.value = Math.max(-0.85, Math.min(0.85, stereoPan));
      g.connect(panner);
      panner.connect(this.bus);
    } else {
      g.connect(this.bus);
    }
    return { end: t0 + attack + decay + 0.03, out: g };
  }

  private bindCleanup(src: AudioScheduledSourceNode, out: GainNode) {
    src.onended = () => {
      out.disconnect();
    };
  }

  private tone(
    type: OscillatorType,
    f0: number,
    f1: number,
    gain: number,
    dur: number,
    at?: THREE.Vector3,
    attack = 0.003,
    startOffset = 0,
    shaperCurve?: Float32Array<ArrayBuffer>,
    refDist = 30,
  ) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t0 = c.currentTime + startOffset;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(18, f0), t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(18, f1), t0 + Math.max(0.005, dur));
    const { end, out } = this.env(o, gain, attack, dur, at, startOffset, shaperCurve, refDist);
    this.bindCleanup(o, out);
    o.start(t0);
    o.stop(end);
  }

  private noise(
    buf: AudioBuffer,
    f0: number,
    f1: number,
    q: number,
    gain: number,
    dur: number,
    at?: THREE.Vector3,
    type: BiquadFilterType = 'bandpass',
    attack = 0.003,
    startOffset = 0,
    shaperCurve?: Float32Array<ArrayBuffer>,
    refDist = 30,
  ) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t0 = c.currentTime + startOffset;
    const s = c.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(Math.max(20, f0), t0);
    if (Math.abs(f1 - f0) > 1) {
      f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + Math.max(0.005, dur));
    }
    s.connect(f);
    const { end, out } = this.env(f, gain, attack, dur, at, startOffset, shaperCurve, refDist);
    this.bindCleanup(s, out);
    s.start(t0, Math.random() * 1.6);
    s.stop(end);
  }

  // =========================================================================
  // 1. MOVIE-AUTHENTIC STAR WARS LIGHTSABER SOUNDSCAPE
  // =========================================================================

  /** Cinema-authentic lightsaber ignition: sample-first (saber_ignite / saber_ignite2) with procedural snap-hiss fallback. */
  saberOn(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('saberOn', 0.035)) return;
    const keys = Math.random() < 0.55 ? ['saber_ignite', 'saber_ignite2'] : ['saber_ignite2', 'saber_ignite'];
    if (this.playSampleFirst(keys, 0.62, 0.98 + Math.random() * 0.04, at, 45)) return;
    const c = this.ctx;
    const t = c.currentTime;

    // 1) Sub-ms white-hot ignition pop + deep magnetic containment thump (112 -> 38 Hz)
    this.noise(this.whiteBuf, 5200, 2200, 1.2, 0.56, 0.018, at, 'highpass', 0.0005, 0, this.crunchCurve);
    this.tone('sine', 112, 38, 0.44, 0.16, at, 0.0015);
    this.tone('triangle', 158, 52, 0.28, 0.13, at, 0.0015, 0, this.warmCurve);

    // 2) Violent crackling plasma snap-hiss transient sweeping upward then settling
    this.noise(this.crackleBuf, 3600, 1400, 1.7, 0.54, 0.068, at, 'highpass', 0.001, 0, this.crunchCurve);
    const hiss = c.createBufferSource();
    hiss.buffer = this.whiteBuf;
    hiss.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 3.8;
    bp.frequency.setValueAtTime(620, t);
    bp.frequency.exponentialRampToValueAtTime(4200, t + 0.062);
    bp.frequency.exponentialRampToValueAtTime(1180, t + 0.40);
    hiss.connect(bp);
    const { end: hEnd, out: hOut } = this.env(bp, 0.44, 0.002, 0.40, at, 0, this.warmCurve);
    this.bindCleanup(hiss, hOut);
    hiss.start(t, Math.random());
    hiss.stop(hEnd);

    // Crisp airy plasma bloom sheen
    this.noise(this.whiteBuf, 3900, 1850, 1.1, 0.22, 0.30, at, 'highpass', 0.004);

    // 3) Dual detuned twin-motor oscillator core blooming cleanly into 92 Hz / 95 Hz + harmonic buzz
    for (const [fStart, fPeak, fSettle, oscType] of [
      [50, 148, 92.0, 'sawtooth'],
      [53, 154, 95.0, 'triangle'],
    ] as const) {
      const osc = c.createOscillator();
      osc.type = oscType;
      osc.frequency.setValueAtTime(fStart, t);
      osc.frequency.exponentialRampToValueAtTime(fPeak, t + 0.11);
      osc.frequency.exponentialRampToValueAtTime(fSettle, t + 0.44);
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 2.8;
      lp.frequency.setValueAtTime(190, t);
      lp.frequency.exponentialRampToValueAtTime(920, t + 0.11);
      lp.frequency.exponentialRampToValueAtTime(295, t + 0.44);
      osc.connect(lp);
      const { end, out } = this.env(lp, 0.28, 0.008, 0.44, at, 0, this.warmCurve);
      this.bindCleanup(osc, out);
      osc.start(t);
      osc.stop(end);
    }
    this.tone('sine', 240, 384, 0.095, 0.34, at, 0.015);
  }

  /** Cinema-authentic lightsaber retraction: sample-first (saber_retract / saber_retract2) with procedural power-down fallback. */
  saberOff(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('saberOff', 0.035)) return;
    const keys = Math.random() < 0.55 ? ['saber_retract', 'saber_retract2'] : ['saber_retract2', 'saber_retract'];
    if (this.playSampleFirst(keys, 0.56, 0.98 + Math.random() * 0.04, at, 45)) return;
    // 1) Crisp pitch-dropping magnetic power-down whine (~220 Hz -> 42 Hz)
    this.tone('sawtooth', 222, 42, 0.22, 0.30, at, 0.004, 0, this.warmCurve);
    this.tone('triangle', 228, 44, 0.20, 0.30, at, 0.004, 0, this.warmCurve);
    this.tone('sine', 440, 128, 0.09, 0.24, at, 0.004);
    // 2) Reverse plasma vacuum draw hiss
    this.noise(this.whiteBuf, 2600, 240, 2.9, 0.24, 0.27, at, 'bandpass', 0.005, 0, this.warmCurve);
    this.noise(this.pinkBuf, 1100, 160, 1.3, 0.18, 0.25, at, 'lowpass', 0.006);
    // 3) Soft hilt capacitor snap at the end of collapse
    this.tone('triangle', 840, 180, 0.14, 0.032, at, 0.001, 0.24);
    this.noise(this.crackleBuf, 2200, 900, 1.6, 0.14, 0.025, at, 'bandpass', 0.001, 0.24);
  }

  /** Backward-compatible helper delegating to cinema-authentic `saberOn` / `saberOff`. */
  ignite(on: boolean, at?: THREE.Vector3) {
    if (on) this.saberOn(at);
    else this.saberOff(at);
  }

  /** Continuous movie-authentic twin-motor plasma hum: seamless looped `saber_hum` sample-first with synth Doppler fallback. */
  hum(ext: number, tipSpeed = 0) {
    if (!this.ctx || !this.humGain) return;
    const lvl = Math.max(0, Math.min(1.2, ext));
    const spd = Math.max(0, Math.min(1, tipSpeed / 18));
    const humBuf = this.sfxBufs.get('saber_hum');
    const needStart = lvl > 0.001 && !!humBuf && !this.saberHumSrc;
    const key = lvl <= 0.001 ? '0' : `${Math.round(lvl * 200)}|${Math.round(spd * 200)}|${humBuf ? 1 : 0}`;
    if (!needStart && key === this.lastHumState) return;
    this.lastHumState = key;
    const t = this.ctx.currentTime;
    if (humBuf && lvl > 0.001) {
      if (!this.saberHumSrc) {
        const src = this.ctx.createBufferSource();
        src.buffer = humBuf;
        src.loop = true;
        const flt = this.ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(740, t);
        flt.Q.value = 1.1;
        const gn = this.ctx.createGain();
        gn.gain.setValueAtTime(0.0001, t);
        src.connect(flt);
        flt.connect(gn);
        gn.connect(this.bus);
        src.start(t);
        this.saberHumSrc = src;
        this.saberHumFilter = flt;
        this.saberHumGain = gn;
      }
      if (this.saberHumSrc && this.saberHumFilter && this.saberHumGain) {
        this.saberHumSrc.playbackRate.setTargetAtTime(0.98 + spd * 0.18, t, 0.036);
        this.saberHumFilter.frequency.setTargetAtTime(740 + spd * 2400, t, 0.04);
        this.saberHumGain.gain.setTargetAtTime(lvl * (0.165 + spd * 0.125), t, 0.045);
      }
      this.humGain.gain.setTargetAtTime(0, t, 0.05);
      return;
    }
    if (this.saberHumGain) {
      this.saberHumGain.gain.setTargetAtTime(0, t, 0.045);
    }
    const doppler = 1 + spd * 0.27;
    const beatSpread = 3.0 + spd * 3.8;

    this.humOsc.frequency.setTargetAtTime(92.0 * doppler, t, 0.032);
    this.humOsc2.frequency.setTargetAtTime((92.0 + beatSpread) * doppler, t, 0.032);
    this.humOsc3.frequency.setTargetAtTime(276.0 * (1 + spd * 0.22), t, 0.038);
    if (this.humShimmerGain) {
      this.humShimmerGain.gain.setTargetAtTime(0.095 + spd * 0.13, t, 0.04);
    }

    // Warm saturation drive + dynamic Doppler resonant bandpass
    this.humDrive.gain.setTargetAtTime(0.94 + spd * 0.76, t, 0.038);
    this.humBodyFilter.frequency.setTargetAtTime(215 + spd * 185, t, 0.042);
    this.humFilter.frequency.setTargetAtTime(168 + spd * 430, t, 0.036);
    this.humFilter.Q.setTargetAtTime(3.2 + spd * 2.4, t, 0.048);
    this.humFizzFilter.frequency.setTargetAtTime(1080 + spd * 1420, t, 0.045);
    this.humFizzGain.gain.setTargetAtTime(0.016 + spd * 0.065, t, 0.045);

    this.humGain.gain.setTargetAtTime(lvl * (0.072 + spd * 0.074), t, 0.044);
  }

  /**
   * Movie-authentic Doppler lightsaber swing:
   * Dual-oscillator frequency sweep + phasing air-ionizing modulation envelope reacting to heavy/light swing speed.
   */
  swing(pitch = 1) {
    if (!this.ctx || !this.gate('swing', 0.035)) return;
    const rate = Math.max(0.78, Math.min(1.24, pitch * (0.96 + Math.random() * 0.08)));
    if (pitch < 0.88) {
      const keys = Math.random() < 0.55
        ? ['saber_swing4', 'saber_swing', 'saber_swing3']
        : ['saber_swing', 'saber_swing4', 'saber_swing3'];
      if (this.playSampleFirst(keys, 0.58, rate)) return;
    } else if (pitch > 1.08) {
      const keys = Math.random() < 0.6
        ? ['saber_swing2', 'saber_swing3', 'saber_swing']
        : ['saber_swing3', 'saber_swing2', 'saber_swing'];
      if (this.playSampleFirst(keys, 0.54, rate)) return;
    } else {
      const pool = ['saber_swing2', 'saber_swing3', 'saber_swing4', 'saber_swing'];
      const pick = pool[Math.floor(Math.random() * pool.length)];
      if (this.playSampleFirst([pick, 'saber_swing3', 'saber_swing'], 0.55, rate)) return;
    }
    const c = this.ctx;
    const t = c.currentTime;

    const heavy = pitch < 0.85
      ? Math.min(1, (0.9 - pitch) * 2.2)
      : Math.max(0, Math.min(1, (pitch - 0.94) / 0.52));

    const dur = 0.21 + heavy * 0.14;
    const peakT = t + dur * 0.36;
    const endT = t + dur;
    const baseHz = (106 - heavy * 28) * (pitch < 0.85 ? Math.max(0.68, pitch) : 1);

    // Layer 1: Doppler phasing core (detuned saw + tri + subtle AM phasing LFO for cinema air-slice flutter)
    const o1 = c.createOscillator(); o1.type = 'sawtooth';
    const o2 = c.createOscillator(); o2.type = 'triangle';
    o1.frequency.setValueAtTime(baseHz * 0.86, t);
    o1.frequency.exponentialRampToValueAtTime(baseHz * (1.64 - heavy * 0.12), peakT);
    o1.frequency.exponentialRampToValueAtTime(baseHz * 0.66, endT);

    o2.frequency.setValueAtTime(baseHz * 0.90 + 3.4, t);
    o2.frequency.exponentialRampToValueAtTime(baseHz * (1.70 - heavy * 0.12) + 5.2, peakT);
    o2.frequency.exponentialRampToValueAtTime(baseHz * 0.70 + 2.8, endT);

    const coreFilter = c.createBiquadFilter();
    coreFilter.type = 'bandpass';
    coreFilter.Q.value = 2.9 + heavy * 1.1;
    const bpBase = 215 - heavy * 52;
    coreFilter.frequency.setValueAtTime(bpBase, t);
    coreFilter.frequency.exponentialRampToValueAtTime(bpBase * 3.1, peakT);
    coreFilter.frequency.exponentialRampToValueAtTime(Math.max(85, bpBase * 0.72), endT);

    // Phasing air-ionizing modulation envelope
    const phaseLfo = c.createOscillator();
    phaseLfo.type = 'sine';
    phaseLfo.frequency.setValueAtTime(16 + heavy * 8, t);
    const phaseDepth = c.createGain();
    phaseDepth.gain.value = 95 + heavy * 65;
    phaseLfo.connect(phaseDepth);
    phaseDepth.connect(coreFilter.frequency);

    const g2 = c.createGain(); g2.gain.value = 0.8;
    o1.connect(coreFilter);
    o2.connect(g2); g2.connect(coreFilter);

    const { end: cEnd, out: cOut } = this.env(coreFilter, 0.23 + heavy * 0.09, dur * 0.24, dur * 0.76, undefined, 0, this.warmCurve);
    this.bindCleanup(o1, cOut);
    o1.start(t); o2.start(t); phaseLfo.start(t);
    o1.stop(cEnd); o2.stop(cEnd); phaseLfo.stop(cEnd);

    // Layer 2: Ionized air-tear noise sweep
    const air = c.createBufferSource(); air.buffer = heavy > 0.35 ? this.brownBuf : this.pinkBuf; air.loop = true;
    const airBp = c.createBiquadFilter(); airBp.type = 'bandpass'; airBp.Q.value = 2.1 + heavy * 0.6;
    const airLow = 280 - heavy * 95;
    airBp.frequency.setValueAtTime(airLow, t);
    airBp.frequency.exponentialRampToValueAtTime(airLow * 2.9, peakT);
    airBp.frequency.exponentialRampToValueAtTime(Math.max(95, airLow * 0.7), endT);
    air.connect(airBp);
    const { end: aEnd, out: aOut } = this.env(airBp, 0.22 + heavy * 0.12, dur * 0.22, dur * 0.78, undefined, 0, this.warmCurve);
    this.bindCleanup(air, aOut);
    air.start(t, Math.random()); air.stop(aEnd);

    // Layer 3: Subtle 440 Hz harmonic blade shimmer & heavy sub-whoosh chest body
    this.tone('sine', 420 - heavy * 70, 560 - heavy * 80, 0.055, dur * 0.65, undefined, dur * 0.14);
    if (heavy > 0.25) {
      this.tone('sine', 88 - heavy * 18, 38, 0.16 + heavy * 0.12, dur * 0.92, undefined, dur * 0.18);
    }
  }

  /** Blistering saber-on-saber metallic crackling spark-burst clash! */
  clash(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('clash', 0.025)) return;
    const clashPool = ['saber_clash', 'saber_clash2', 'saber_clash3'];
    const first = clashPool[Math.floor(Math.random() * clashPool.length)];
    if (this.playSampleFirst([first, 'saber_clash', 'saber_clash2', 'saber_clash3'], 0.66, 0.95 + Math.random() * 0.10, at, 42)) return;
    // 1) Sub-ms plasma arc transient + deep 98 -> 34 Hz chest shock punch
    this.noise(this.whiteBuf, 5400, 2100, 1.3, 0.54, 0.016, at, 'highpass', 0.0005, 0, this.crunchCurve);
    this.tone('sine', 98, 34, 0.50, 0.24, at, 0.0015);
    this.tone('triangle', 148, 44, 0.30, 0.20, at, 0.0015, 0, this.plasmaCurve);
    // 2) Blistering white-hot spark-burst & spitting high-voltage sizzle decay
    this.noise(this.crackleBuf, 3900, 1240, 3.4, 0.54, 0.38, at, 'bandpass', 0.0015, 0, this.crunchCurve);
    this.noise(this.crackleBuf, 5600, 2200, 2.5, 0.30, 0.30, at, 'highpass', 0.003, 0.010, this.plasmaCurve);
    // 3) Superconducting metallic lock ring (inharmonic resonant pair)
    this.tone('sawtooth', 1760, 520, 0.24, 0.26, at, 0.0015, 0, this.plasmaCurve);
    this.tone('triangle', 2640, 790, 0.19, 0.24, at, 0.0015);
  }

  /** Shimmering metallic Parry chime when deflecting a Blue Glint strike. */
  parryChime(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('parryChime', 0.04)) return;
    this.noise(this.whiteBuf, 5400, 2200, 1.4, 0.36, 0.015, at, 'highpass', 0.0005, 0, this.crunchCurve);
    this.tone('sine', 124, 48, 0.38, 0.22, at, 0.001);
    this.tone('triangle', 1046, 1020, 0.22, 0.36, at, 0.001);
    this.tone('sine', 1568, 1540, 0.19, 0.40, at, 0.0015);
    this.noise(this.crackleBuf, 4200, 1600, 2.6, 0.34, 0.20, at, 'bandpass', 0.001, 0, this.crunchCurve);
  }

  /** Iconic Ghost of Tsushima Perfect Parry: slow-mo sub-drop + golden harmonic kyber bell chord! */
  perfectParryChime(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('perfectParryChime', 0.05)) return;
    this.noise(this.whiteBuf, 6200, 2600, 1.5, 0.46, 0.020, at, 'highpass', 0.0005, 0, this.crunchCurve);
    this.tone('sine', 148, 34, 0.54, 0.42, at, 0.001);
    this.tone('triangle', 1175, 1160, 0.28, 0.65, at, 0.001);
    this.tone('sine', 1762, 1748, 0.26, 0.72, at, 0.0015);
    this.tone('sine', 2350, 2330, 0.20, 0.68, at, 0.002);
    this.tone('sine', 3525, 3480, 0.13, 0.56, at, 0.003, 0.015);
    this.noise(this.crackleBuf, 4800, 1800, 3.0, 0.42, 0.28, at, 'bandpass', 0.001, 0, this.crunchCurve);
  }

  /** Crisp high-pitched samurai katana Blue Glint telegraph ping (parryable strike). */
  parryGlint(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('parryGlint', 0.06)) return;
    this.tone('sine', 2480, 3620, 0.14, 0.14, at, 0.001);
    this.tone('triangle', 3720, 4480, 0.10, 0.18, at, 0.002, 0.008);
    this.noise(this.whiteBuf, 6400, 4200, 3.8, 0.12, 0.06, at, 'bandpass', 0.001);
  }

  /** Low ominous crimson Red Glint warning cue (unblockable strike -- DODGE!). */
  unblockableGlint(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('unblockableGlint', 0.06)) return;
    this.tone('sawtooth', 220, 138, 0.28, 0.30, at, 0.002, 0, this.warmCurve);
    this.tone('sine', 110, 62, 0.34, 0.34, at, 0.002);
    this.tone('triangle', 1180, 760, 0.16, 0.22, at, 0.002, 0.010);
    this.noise(this.brownBuf, 840, 280, 1.8, 0.24, 0.18, at, 'bandpass', 0.002);
  }

  /** Crisp slow-mo wind-whip + cyan Force pulse for Perfect Dodge. */
  perfectDodgeWhoosh(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('perfectDodgeWhoosh', 0.06)) return;
    this.tone('sine', 165, 52, 0.42, 0.32, at, 0.002);
    this.tone('sine', 880, 1320, 0.16, 0.30, at, 0.003);
    this.tone('triangle', 1760, 1520, 0.11, 0.36, at, 0.005, 0.02);
    this.noise(this.whiteBuf, 3400, 780, 2.2, 0.32, 0.22, at, 'bandpass', 0.002);
  }

  /** Distinct samurai/kyber stance switch chime pitched per stance (0=Stone, 1=Water, 2=Wind, 3=Moon). */
  stanceSwitch(stanceId: number) {
    if (!this.ctx || !this.gate('stanceSwitch', 0.045)) return;
    const pitches = [0.88, 1.12, 1.28, 0.76];
    const k = pitches[((stanceId % 4) + 4) % 4];
    this.tone('triangle', 980 * k, 1240 * k, 0.10, 0.14, undefined, 0.001);
    this.tone('sine', 1960 * k, 1840 * k, 0.08, 0.16, undefined, 0.002);
    this.tone('sine', 340 * k, 240 * k, 0.08, 0.12, undefined, 0.002);
    this.noise(this.whiteBuf, 4800 * k, 3200 * k, 3.0, 0.08, 0.05, undefined, 'bandpass', 0.001);
  }

  /** Sharp resonant Posture / Stagger Break crack! */
  staggerCrack(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('staggerCrack', 0.05)) return;
    this.tone('sine', 155, 36, 0.52, 0.28, at, 0.001);
    this.tone('triangle', 680, 210, 0.28, 0.22, at, 0.001, 0, this.crunchCurve);
    this.tone('sine', 1480, 1180, 0.16, 0.32, at, 0.002);
    this.noise(this.crackleBuf, 3600, 920, 2.2, 0.44, 0.24, at, 'bandpass', 0.001, 0, this.crunchCurve);
  }

  /** Subtle golden Resolve orb shimmer when earning a full orb. */
  resolveGain() {
    if (!this.ctx || !this.gate('resolveGain', 0.08)) return;
    this.tone('sine', 784, 1175, 0.11, 0.24, undefined, 0.002);
    this.tone('triangle', 1568, 1568, 0.08, 0.34, undefined, 0.004, 0.025);
  }

  /** Unstoppable lightning iaido Heavenly Strike dash-slash! */
  heavenlyStrike(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('heavenlyStrike', 0.08)) return;
    this.tone('sine', 190, 32, 0.62, 0.44, at, 0.001);
    this.tone('sawtooth', 1640, 320, 0.30, 0.34, at, 0.001, 0, this.plasmaCurve);
    this.tone('sine', 2350, 3136, 0.18, 0.36, at, 0.002, 0.015);
    this.noise(this.crackleBuf, 5400, 1400, 2.8, 0.52, 0.38, at, 'bandpass', 0.001, 0, this.crunchCurve);
    this.noise(this.whiteBuf, 7200, 2400, 1.6, 0.34, 0.12, at, 'highpass', 0.001);
  }

  /** Serene Ghost of Tsushima Resolve Force Breath Heal inhale & chime. */
  resolveHeal() {
    if (!this.ctx || !this.gate('resolveHeal', 0.08)) return;
    this.tone('sine', 392, 587, 0.16, 0.42, undefined, 0.01);
    this.tone('triangle', 587, 880, 0.14, 0.48, undefined, 0.015, 0.05);
    this.tone('sine', 1175, 1318, 0.10, 0.46, undefined, 0.02, 0.10);
    this.noise(this.whiteBuf, 1400, 2800, 1.8, 0.12, 0.28, undefined, 'bandpass', 0.02);
  }

  /** Story dialogue harmonic chime for Light / Dark / Passive choices. */
  dialogueChime(kind: 'light' | 'dark' | 'passive' | 'open') {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const target = this.voiceBus ?? this.bus;
    const notes =
      kind === 'light' ? [523.25, 659.25, 783.99]
      : kind === 'dark' ? [220.0, 207.65, 146.83]
      : kind === 'passive' ? [392.0, 440.0]
      : [440.0, 587.33];
    for (let i = 0; i < notes.length; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = kind === 'dark' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(notes[i], t + i * 0.09);
      g.gain.setValueAtTime(0.0005, t + i * 0.09);
      g.gain.linearRampToValueAtTime(kind === 'dark' ? 0.065 : 0.08, t + i * 0.09 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0005, t + i * 0.09 + 0.34);
      osc.connect(g);
      g.connect(target);
      osc.start(t + i * 0.09);
      osc.stop(t + i * 0.09 + 0.36);
    }
  }

  /** Crisp Rogue Squadron tactical console UI audio cues for menus, carousels & ship lock-in. */
  playUiSound(kind: 'move' | 'carousel' | 'select' | 'lock' | 'back'): void {
    if (!this || this.muted) return;
    if (!this.ctx) this.init();
    if (!this.ctx || !this.gate(`ui_${kind}`, 0.035)) return;
    if (kind === 'carousel') {
      // Snappy metallic detent click + crisp rising telemetry glide
      this.tone('triangle', 1180, 1620, 0.085, 0.038, undefined, 0.001);
      this.tone('sine', 290, 210, 0.075, 0.032, undefined, 0.001);
      this.noise(this.whiteBuf, 4400, 2800, 2.8, 0.045, 0.018, undefined, 'bandpass', 0.001);
      return;
    }
    if (kind === 'move') {
      // Subtle console pip on vertical menu / mission step
      this.tone('triangle', 860, 1060, 0.055, 0.026, undefined, 0.001);
      this.noise(this.whiteBuf, 3400, 2600, 2.4, 0.025, 0.012, undefined, 'bandpass', 0.001);
      return;
    }
    if (kind === 'select') {
      // Iconic Rogue Squadron affirmative double-chirp + warm panel confirmation thud
      this.tone('triangle', 740, 1110, 0.11, 0.055, undefined, 0.002);
      this.tone('sine', 1480, 1480, 0.085, 0.08, undefined, 0.002, 0.035);
      this.tone('sine', 210, 150, 0.09, 0.045, undefined, 0.002);
      return;
    }
    if (kind === 'lock') {
      // Exhilarating hangar bay starfighter lock-in (twin chirps + servo lock thrum + ion spool)
      this.tone('triangle', 880, 1320, 0.11, 0.065, undefined, 0.002);
      this.tone('sine', 1320, 1760, 0.10, 0.11, undefined, 0.003, 0.045);
      this.tone('sine', 140, 260, 0.12, 0.16, undefined, 0.008, 0.01);
      this.noise(this.whiteBuf, 1800, 4200, 1.8, 0.045, 0.14, undefined, 'bandpass', 0.008, 0.01);
      return;
    }
    // 'back': crisp descending double-blip + release tap
    this.tone('triangle', 720, 460, 0.09, 0.052, undefined, 0.002);
    this.tone('sine', 240, 180, 0.075, 0.04, undefined, 0.002, 0.02);
  }

  /** Visceral plasma-on-target impact punch + cauterize sizzle! */
  hit(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('hit', 0.022)) return;
    // Sub-bass punch (90 -> 34 Hz)
    this.tone('sine', 90, 34, 0.42, 0.18, at, 0.002);
    // Distorted plasma sear & armor crunch
    this.noise(this.crackleBuf, 1450, 360, 2.0, 0.38, 0.17, at, 'bandpass', 0.002, 0, this.crunchCurve);
    this.noise(this.brownBuf, 680, 190, 1.1, 0.36, 0.15, at, 'lowpass', 0.002, 0, this.warmCurve);
    // Snappy metallic transient + high ring bite
    this.noise(this.whiteBuf, 2200, 1200, 1.2, 0.28, 0.028, at, 'highpass', 0.001, 0, this.crunchCurve);
    this.tone('sawtooth', 860, 185, 0.18, 0.13, at, 0.002, 0, this.plasmaCurve);
  }

  // =========================================================================
  // 2. HOLLYWOOD SCI-FI BLASTERS, DEFLECTS, EXPLOSIONS & THUNDER
  // =========================================================================

  /** Gritty hammered guy-wire FM laser bolt (1900 -> 140 Hz in 0.11s + spring dispersion bounce). */
  blaster(pos?: THREE.Vector3) {
    if (!this.ctx) return;
    const useSt = this.sfxBufs.has('stormtrooper_blaster') && Math.random() < 0.58;
    const sfxKey = useSt ? 'stormtrooper_blaster' : (Math.random() < 0.5 ? 'blaster1' : 'blaster2');
    if (this.sfxBufs.has(sfxKey)) {
      if (!this.gate('blaster', 0.04)) return;
      if (this.playSample(sfxKey, useSt ? 0.44 : 0.42, 0.96 + Math.random() * 0.08, pos, 34)) return;
    }
    if (!this.gate('blaster', 0.018)) return;
    const c = this.ctx;
    const t = c.currentTime;

    const fireChirp = (fStart: number, fEnd: number, dur: number, gain: number, delay: number) => {
      const t0 = t + delay;
      const carrier = c.createOscillator();
      carrier.type = 'sawtooth';
      carrier.frequency.setValueAtTime(fStart, t0);
      carrier.frequency.exponentialRampToValueAtTime(fEnd, t0 + dur);

      // Inharmonic metallic cable FM modulator (~2.41x ratio gives classic guy-wire dispersion)
      const mod = c.createOscillator();
      mod.type = 'sine';
      mod.frequency.setValueAtTime(fStart * 2.41, t0);
      mod.frequency.exponentialRampToValueAtTime(fEnd * 2.41, t0 + dur);

      const modGain = c.createGain();
      modGain.gain.setValueAtTime(420, t0);
      modGain.gain.exponentialRampToValueAtTime(28, t0 + dur);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      // Resonant metallic body filter
      const peak = c.createBiquadFilter();
      peak.type = 'peaking';
      peak.frequency.value = 980;
      peak.Q.value = 2.4;
      peak.gain.value = 4.5;
      carrier.connect(peak);

      const { end, out } = this.env(peak, gain, 0.0015, dur, pos, delay, this.plasmaCurve);
      this.bindCleanup(carrier, out);
      carrier.start(t0); mod.start(t0);
      carrier.stop(end); mod.stop(end);
    };

    // Primary bolt (1900 -> 140 Hz in 0.11s) + spring-reverb dispersion reflection (16 ms later)
    fireChirp(1900, 140, 0.11, 0.25, 0);
    fireChirp(1560, 124, 0.095, 0.095, 0.017);

    // Sub-ms transient click/snap + tight 92 -> 52 Hz chest kick + high-pass plasma muzzle snap
    this.noise(this.whiteBuf, 5200, 2200, 1.4, 0.28, 0.008, pos, 'highpass', 0.0005, 0, this.crunchCurve);
    this.tone('sine', 96, 54, 0.22, 0.055, pos, 0.0008);
    this.noise(this.whiteBuf, 2400, 1500, 1.2, 0.22, 0.024, pos, 'highpass', 0.001, 0, this.plasmaCurve);
  }

  /**
   * Iconic Rebel X-Wing / A-Wing linked laser cannon ("PEW-PEW"):
   * Ben Burtt tensioned guy-wire metallic twang + dual micro-staggered (18 ms) plasma bolts.
   */
  xwingLaser(at?: THREE.Vector3) {
    if (!this.ctx) return;
    if (this.sfxBufs.has('xwing_laser')) {
      if (!this.gate('xwingLaser', 0.04)) return;
      if (this.playSample('xwing_laser', 0.44, 1.0, at, 60)) return;
    }
    if (!this.gate('xwingLaser', 0.045)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const pitch = 0.94 + Math.random() * 0.13;
    const refDist = 48;

    const fireLinkedBolt = (delay: number, gainScale: number, pMul: number) => {
      const t0 = t + delay;
      const dur = 0.15;

      // Layer A: Dual high-Q bandpass-filtered sawtooth/triangle rapid exponential pitch dive (2600 -> 240 Hz)
      const saw = c.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(2600 * pMul, t0);
      saw.frequency.exponentialRampToValueAtTime(240 * pMul, t0 + dur);

      const tri = c.createOscillator();
      tri.type = 'triangle';
      tri.frequency.setValueAtTime(2642 * pMul, t0);
      tri.frequency.exponentialRampToValueAtTime(246 * pMul, t0 + dur);

      const triMix = c.createGain();
      triMix.gain.value = 0.72;

      const bpA = c.createBiquadFilter();
      bpA.type = 'bandpass';
      bpA.Q.value = 4.8;
      bpA.frequency.setValueAtTime(2400 * pMul, t0);
      bpA.frequency.exponentialRampToValueAtTime(420 * pMul, t0 + dur);

      saw.connect(bpA);
      tri.connect(triMix);
      triMix.connect(bpA);

      const { end: endA, out: outA } = this.env(
        bpA,
        0.3 * gainScale,
        0.001,
        dur,
        at,
        delay,
        this.plasmaCurve,
        refDist,
        (Math.random() - 0.5) * 0.34,
      );
      this.bindCleanup(saw, outA);
      saw.start(t0);
      tri.start(t0);
      saw.stop(endA);
      tri.stop(endA);

      // Layer B: Metallic FM/inharmonic shimmer (3900 -> 620 Hz) through resonant bandpass (Q = 8)
      const wire = c.createOscillator();
      wire.type = 'sawtooth';
      wire.frequency.setValueAtTime(3900 * pMul, t0);
      wire.frequency.exponentialRampToValueAtTime(620 * pMul, t0 + 0.145);

      const fmMod = c.createOscillator();
      fmMod.type = 'sine';
      fmMod.frequency.setValueAtTime(3900 * pMul * 1.73, t0);
      fmMod.frequency.exponentialRampToValueAtTime(620 * pMul * 1.73, t0 + 0.145);

      const fmDepth = c.createGain();
      fmDepth.gain.setValueAtTime(640, t0);
      fmDepth.gain.exponentialRampToValueAtTime(32, t0 + 0.145);
      fmMod.connect(fmDepth);
      fmDepth.connect(wire.frequency);

      const wireBp = c.createBiquadFilter();
      wireBp.type = 'bandpass';
      wireBp.Q.value = 8;
      wireBp.frequency.setValueAtTime(3350 * pMul, t0);
      wireBp.frequency.exponentialRampToValueAtTime(760 * pMul, t0 + 0.145);
      wire.connect(wireBp);

      const { end: endB, out: outB } = this.env(
        wireBp,
        0.21 * gainScale,
        0.0012,
        0.145,
        at,
        delay,
        this.plasmaCurve,
        refDist,
      );
      this.bindCleanup(wire, outB);
      wire.start(t0);
      fmMod.start(t0);
      wire.stop(endB);
      fmMod.stop(endB);
    };

    // Resonant quadruple-chirp linked wingtip cannon punch (micro-staggered across stereo field)
    fireLinkedBolt(0, 1.0, pitch);
    fireLinkedBolt(0.014, 0.72, pitch * 0.972);
    fireLinkedBolt(0.028, 0.44, pitch * 1.028);

    // Layer C: Sub-ms transient snap + tight 102 -> 64 Hz chest-kick punch + crisp filtered trigger crack
    this.noise(this.whiteBuf, 5400, 2200, 1.3, 0.30, 0.007, at, 'highpass', 0.0005, 0, this.crunchCurve, refDist);
    this.tone('sine', 105 * pitch, 64, 0.32, 0.075, at, 0.0008, 0, undefined, refDist);
    this.tone('triangle', 148 * pitch, 58, 0.18, 0.070, at, 0.001, 0, this.warmCurve, refDist);
    this.noise(this.whiteBuf, 3400, 1450, 1.4, 0.22, 0.024, at, 'bandpass', 0.001, 0, this.plasmaCurve, refDist);
    this.noise(this.whiteBuf, 3100, 1300, 1.4, 0.14, 0.02, at, 'bandpass', 0.001, 0.016, this.plasmaCurve, refDist);
  }

  /** Rebel A-Wing / Jedi Interceptor rapid high-velocity twin laser chirp. */
  awingLaser(at?: THREE.Vector3) {
    if (!this.ctx) return;
    if (this.sfxBufs.has('awing_laser')) {
      if (!this.gate('awingLaser', 0.04)) return;
      if (this.playSample('awing_laser', 0.44, 1.0, at, 60)) return;
    }
    if (!this.gate('awingLaser', 0.038)) return;
    const refDist = 48;
    const p = 0.95 + Math.random() * 0.12;
    // Sub-ms transient click + razor-fast twin spring-wire pitch sweep + tight 98 Hz chest kick
    this.noise(this.whiteBuf, 5800, 2600, 1.4, 0.28, 0.006, at, 'highpass', 0.0005, 0, this.crunchCurve, refDist);
    this.tone('sawtooth', 3200 * p, 310 * p, 0.28, 0.115, at, 0.001, 0, this.plasmaCurve, refDist);
    this.tone('triangle', 2980 * p, 290 * p, 0.22, 0.110, at, 0.001, 0.012, this.plasmaCurve, refDist);
    this.tone('sine', 102 * p, 66, 0.28, 0.068, at, 0.0008, 0, undefined, refDist);
    this.noise(this.whiteBuf, 3800, 1600, 1.8, 0.20, 0.022, at, 'bandpass', 0.001, 0, this.plasmaCurve, refDist);
  }

  /**
   * Iconic Imperial TIE Fighter / Interceptor / Bomber screeching twin-ion green laser:
   * Harsh 220 Hz FM-modulated detuned sawtooth screech-chirp + narrow 1850 Hz metallic bite + hiss crack.
   */
  tieLaser(at?: THREE.Vector3) {
    if (!this.ctx) return;
    const sfxKey = Math.random() < 0.5 ? 'tie_laser' : 'tie_laser2';
    if (this.sfxBufs.has(sfxKey)) {
      if (!this.gate('tieLaser', 0.04)) return;
      if (this.playSample(sfxKey, 0.44, 1.0, at, 60)) return;
    }
    if (!this.gate('tieLaser', 0.04)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const dur = 0.14;
    const p = 0.96 + Math.random() * 0.08;
    const refDist = 48;

    // Dual detuned sawtooth oscillators (1680 -> 390 Hz & 1810 -> 415 Hz) FM-modulated by fast 220 Hz carrier
    const o1 = c.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.setValueAtTime(1680 * p, t);
    o1.frequency.exponentialRampToValueAtTime(390 * p, t + dur);

    const o2 = c.createOscillator();
    o2.type = 'sawtooth';
    o2.frequency.setValueAtTime(1810 * p, t);
    o2.frequency.exponentialRampToValueAtTime(415 * p, t + dur);

    const fm = c.createOscillator();
    fm.type = 'sawtooth';
    fm.frequency.value = 220;

    const fmGain = c.createGain();
    fmGain.gain.setValueAtTime(460, t);
    fmGain.gain.exponentialRampToValueAtTime(140, t + dur);
    fm.connect(fmGain);
    fmGain.connect(o1.frequency);
    fmGain.connect(o2.frequency);

    const sum = c.createGain();
    sum.gain.value = 0.65;
    o1.connect(sum);
    o2.connect(sum);

    // Narrow high-Q metallic bandpass (1850 Hz, Q = 5.5) + parallel sweeping body so the screech dive cuts cleanly
    const metalBp = c.createBiquadFilter();
    metalBp.type = 'bandpass';
    metalBp.frequency.value = 1850;
    metalBp.Q.value = 5.5;

    const bodyBp = c.createBiquadFilter();
    bodyBp.type = 'bandpass';
    bodyBp.Q.value = 2.4;
    bodyBp.frequency.setValueAtTime(1760 * p, t);
    bodyBp.frequency.exponentialRampToValueAtTime(520 * p, t + dur);

    const bodyMix = c.createGain();
    bodyMix.gain.value = 0.58;

    const merge = c.createGain();
    sum.connect(metalBp);
    metalBp.connect(merge);
    sum.connect(bodyBp);
    bodyBp.connect(bodyMix);
    bodyMix.connect(merge);

    const { end, out } = this.env(
      merge,
      0.29,
      0.001,
      dur,
      at,
      0,
      this.crunchCurve,
      refDist,
      (Math.random() - 0.5) * 0.36,
    );
    this.bindCleanup(o1, out);
    o1.start(t);
    o2.start(t);
    fm.start(t);
    o1.stop(end);
    o2.stop(end);
    fm.stop(end);

    // Sub-ms transient snap + tight 94 -> 62 Hz punch + razor-sharp high-pass hiss crack
    this.noise(this.whiteBuf, 5600, 2400, 1.2, 0.34, 0.007, at, 'highpass', 0.0005, 0, this.crunchCurve, refDist);
    this.tone('sine', 96 * p, 62, 0.24, 0.062, at, 0.0008, 0, undefined, refDist);
    this.noise(this.whiteBuf, 3400, 1750, 1.2, 0.3, 0.032, at, 'highpass', 0.001, 0, this.crunchCurve, refDist);
    this.noise(this.crackleBuf, 2200, 980, 2.2, 0.14, 0.06, at, 'bandpass', 0.001, 0, this.crunchCurve, refDist);
  }

  /**
   * Deep heavy laser cannon / turbolaser / AT-AT / Y-Wing / ARC-170 blast:
   * Bass-forward plasma thump + gritty 420 Hz resonant mid-bark + filtered brown/pink blast burst.
   */
  heavyLaser(at?: THREE.Vector3) {
    if (!this.ctx) return;
    if (this.sfxBufs.has('heavy_laser')) {
      if (!this.gate('heavyLaser', 0.055)) return;
      if (this.playSample('heavy_laser', 0.48, 1.0, at, 75)) return;
    }
    if (!this.gate('heavyLaser', 0.06)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const dur = 0.24;
    const p = 0.95 + Math.random() * 0.1;
    const refDist = 60;

    // 760 -> 88 Hz sawtooth driven through gritty 420 Hz resonant mid-bark + crunchCurve
    const saw = c.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(760 * p, t);
    saw.frequency.exponentialRampToValueAtTime(88 * p, t + dur);

    const bark = c.createBiquadFilter();
    bark.type = 'peaking';
    bark.frequency.value = 420;
    bark.Q.value = 3.2;
    bark.gain.value = 7.5;

    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 1.6;
    lp.frequency.setValueAtTime(1650 * p, t);
    lp.frequency.exponentialRampToValueAtTime(240, t + dur);

    saw.connect(bark);
    bark.connect(lp);
    const { end, out } = this.env(lp, 0.34, 0.002, dur, at, 0, this.crunchCurve, refDist);
    this.bindCleanup(saw, out);
    saw.start(t);
    saw.stop(end);

    // Heavy 210 -> 42 Hz sub-sine plasma punch
    this.tone('sine', 210 * p, 42, 0.44, dur, at, 0.002, 0, undefined, refDist);
    this.tone('triangle', 260 * p, 52, 0.22, dur * 0.85, at, 0.002, 0, this.crunchCurve, refDist);

    // Filtered brown/pink blast burst (0.22s) + muzzle arc crackle
    this.noise(this.brownBuf, 580, 110, 1.25, 0.42, 0.22, at, 'lowpass', 0.002, 0, this.crunchCurve, refDist);
    this.noise(this.pinkBuf, 940, 220, 1.8, 0.28, 0.22, at, 'bandpass', 0.002, 0, this.crunchCurve, refDist);
    this.noise(this.crackleBuf, 1950, 720, 1.8, 0.22, 0.048, at, 'bandpass', 0.001, 0, this.crunchCurve, refDist);
  }

  /** Authentic Millennium Falcon / Corellian YT-1300 CEC AG-2G Quad Laser Cannon blast. */
  yt1300Laser(at?: THREE.Vector3) {
    if (!this.ctx) return;
    if (this.sfxBufs.has('falcon_laser') || this.sfxBufs.has('yt1300_laser')) {
      if (!this.gate('yt1300Laser', 0.045)) return;
      if (this.playSampleFirst(['falcon_laser', 'yt1300_laser'], 0.58, 0.97 + Math.random() * 0.06, at, 90)) return;
    }
    this.heavyLaser(at);
    // Secondary quad-barrel resonant echo snap (22 ms)
    this.tone('sawtooth', 980, 140, 0.20, 0.14, at, 0.001, 0.022, this.plasmaCurve, 70);
  }

  /** Capital-ship / defense-tower turbolaser battery fire: massive deep seismic plasma thump! */
  turbolaser(at?: THREE.Vector3) {
    if (!this.ctx) return;
    if (this.sfxBufs.has('turbolaser')) {
      if (!this.gate('turbolaser', 0.12)) return;
      if (this.playSample('turbolaser', 0.44, 0.96, at, 180)) {
        this.tone('sine', 88, 30, 0.24, 0.34, at, 0.002, 0, undefined, 160);
        return;
      }
    }
    if (!this.gate('turbolaser', 0.10)) return;
    const refDist = 175;
    const p = 0.93 + Math.random() * 0.12;
    this.noise(this.whiteBuf, 4400, 1400, 1.3, 0.38, 0.014, at, 'highpass', 0.0006, 0, this.crunchCurve, refDist);
    this.tone('sine', 102 * p, 28, 0.56, 0.42, at, 0.002, 0, this.warmCurve, refDist);
    this.tone('sawtooth', 420 * p, 64 * p, 0.36, 0.34, at, 0.002, 0, this.crunchCurve, refDist);
    this.tone('triangle', 680 * p, 110 * p, 0.22, 0.24, at, 0.002, 0.012, this.plasmaCurve, refDist);
    this.noise(this.brownBuf, 480, 82, 1.2, 0.52, 0.38, at, 'lowpass', 0.003, 0, this.plasmaCurve, refDist);
    this.noise(this.crackleBuf, 1900, 460, 2.0, 0.28, 0.20, at, 'bandpass', 0.002, 0.015, this.crunchCurve, refDist);
  }

  /** Imperial AT-AT heavy chin-mounted blaster cannon: deep double-barrel seismic plasma slam! */
  atatLaser(at?: THREE.Vector3) {
    if (!this.ctx) return;
    if (this.sfxBufs.has('atat_laser')) {
      if (!this.gate('atatLaser', 0.14)) return;
      if (this.playSample('atat_laser', 0.54, 1.0, at, 160)) {
        this.tone('sine', 84, 28, 0.26, 0.32, at, 0.002, 0, undefined, 150);
        return;
      }
    }
    if (!this.gate('atatLaser', 0.12)) return;
    const refDist = 160;
    const p = 0.94 + Math.random() * 0.1;
    this.noise(this.whiteBuf, 3800, 1200, 1.4, 0.40, 0.015, at, 'highpass', 0.0006, 0, this.crunchCurve, refDist);
    this.tone('sine', 96 * p, 26, 0.58, 0.40, at, 0.002, 0, this.warmCurve, refDist);
    this.tone('sawtooth', 360 * p, 56 * p, 0.38, 0.32, at, 0.002, 0, this.crunchCurve, refDist);
    this.noise(this.brownBuf, 440, 74, 1.15, 0.54, 0.36, at, 'lowpass', 0.003, 0, this.plasmaCurve, refDist);
    this.noise(this.crackleBuf, 1650, 420, 2.2, 0.28, 0.18, at, 'bandpass', 0.002, 0.012, this.crunchCurve, refDist);
  }

  /**
   * Classic Star Wars whistling proton torpedo / concussion missile launch:
   * Rising-then-falling resonant whistle (420 -> 1580 -> 640 Hz) + pressurized gas pop + roaring rocket whoosh.
   */
  protonTorpedo(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('protonTorpedo', 0.05)) return;
    if (this.playSample('torpedo', 0.54, 1.0, at, 80)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const refDist = 52;

    // 1) Signature whistling launch sweep: resonant sine/triangle whistle (420 -> 1580 -> 640 Hz over 0.42s)
    const wDur = 0.42;
    const peakT = t + 0.145;
    const endT = t + wDur;

    const wSine = c.createOscillator();
    wSine.type = 'sine';
    wSine.frequency.setValueAtTime(420, t);
    wSine.frequency.exponentialRampToValueAtTime(1580, peakT);
    wSine.frequency.exponentialRampToValueAtTime(640, endT);

    const wTri = c.createOscillator();
    wTri.type = 'triangle';
    wTri.frequency.setValueAtTime(426, t);
    wTri.frequency.exponentialRampToValueAtTime(1596, peakT);
    wTri.frequency.exponentialRampToValueAtTime(648, endT);

    const triG = c.createGain();
    triG.gain.value = 0.48;

    const whistleBp = c.createBiquadFilter();
    whistleBp.type = 'bandpass';
    whistleBp.Q.value = 4.2;
    whistleBp.frequency.setValueAtTime(520, t);
    whistleBp.frequency.exponentialRampToValueAtTime(1650, peakT);
    whistleBp.frequency.exponentialRampToValueAtTime(700, endT);

    wSine.connect(whistleBp);
    wTri.connect(triG);
    triG.connect(whistleBp);

    const { end: wEnd, out: wOut } = this.env(
      whistleBp,
      0.3,
      0.012,
      wDur,
      at,
      0,
      this.warmCurve,
      refDist,
    );
    this.bindCleanup(wSine, wOut);
    wSine.start(t);
    wTri.start(t);
    wSine.stop(wEnd);
    wTri.stop(wEnd);

    // 2) Pressurized tube launch gas pop
    this.tone('sine', 168, 46, 0.34, 0.13, at, 0.002, 0, undefined, refDist);
    this.noise(this.whiteBuf, 2800, 860, 1.8, 0.32, 0.068, at, 'bandpass', 0.001, 0, this.plasmaCurve, refDist);

    // 3) Roaring bandpass-swept pink/brown rocket ignition whoosh (0.55s)
    this.noise(this.pinkBuf, 1480, 340, 1.15, 0.34, 0.55, at, 'bandpass', 0.018, 0.015, this.warmCurve, refDist);
    this.noise(this.brownBuf, 640, 145, 1.05, 0.42, 0.55, at, 'lowpass', 0.022, 0.02, this.plasmaCurve, refDist);
  }

  /** Starfighter rapid quad-laser cannon bolt (delegates to movie-authentic `xwingLaser`). */
  laser(at?: THREE.Vector3) {
    this.xwingLaser(at);
  }

  /** Proton torpedo / concussion missile launch (delegates to `protonTorpedo`). */
  missile(at?: THREE.Vector3) {
    this.protonTorpedo(at);
  }

  /** Iconic movie blaster deflection: sample-first (saber_deflect -> shield_hit + ricochet zing) with procedural fallback. */
  deflect(pos?: THREE.Vector3) {
    if (!this.ctx || !this.gate('deflect', 0.02)) return;
    const defKeys = Math.random() < 0.5 ? ['saber_deflect', 'saber_deflect2'] : ['saber_deflect2', 'saber_deflect'];
    if (this.playSampleFirst(defKeys, 0.58, 0.94 + Math.random() * 0.12, pos, 40)) return;
    if (
      this.playSampleFirst(['shield_hit'], 0.38, 1.56, pos, 40, {
        filterType: 'highpass',
        filterFreq: 880,
        duration: 0.2,
        fadeOut: 0.08,
      })
    ) {
      this.tone('sawtooth', 1620, 520, 0.14, 0.16, pos, 0.001, 0, this.plasmaCurve);
      return;
    }
    const c = this.ctx;
    const t = c.currentTime;

    // 1) Iconic ricochet zing transient: rapid upward snap into resonant descending laser-whine
    const o1 = c.createOscillator(); o1.type = 'sawtooth';
    const o2 = c.createOscillator(); o2.type = 'triangle';
    o1.frequency.setValueAtTime(1280, t);
    o1.frequency.exponentialRampToValueAtTime(2150, t + 0.011);
    o1.frequency.exponentialRampToValueAtTime(480, t + 0.21);

    o2.frequency.setValueAtTime(1780, t);
    o2.frequency.exponentialRampToValueAtTime(2860, t + 0.011);
    o2.frequency.exponentialRampToValueAtTime(640, t + 0.20);

    const res = c.createBiquadFilter();
    res.type = 'peaking';
    res.frequency.value = 1480;
    res.Q.value = 4.6;
    res.gain.value = 7.2;

    const g2 = c.createGain(); g2.gain.value = 0.6;
    o1.connect(res);
    o2.connect(g2); g2.connect(res);
    const { end, out } = this.env(res, 0.27, 0.0012, 0.21, pos, 0, this.plasmaCurve);
    this.bindCleanup(o1, out);
    o1.start(t); o2.start(t);
    o1.stop(end); o2.stop(end);

    // 2) Crisp high-voltage plasma crackle + sizzle decay + magnetic punch
    this.noise(this.crackleBuf, 3400, 1280, 2.8, 0.36, 0.16, pos, 'bandpass', 0.001, 0, this.crunchCurve);
    this.noise(this.whiteBuf, 4200, 1800, 1.4, 0.24, 0.032, pos, 'highpass', 0.001, 0, this.crunchCurve);
    this.tone('sine', 290, 82, 0.22, 0.072, pos, 0.001);
  }

  /**
   * Film-grade Star Wars layered starfighter & capital-ship detonation:
   * Hull-shear crack -> sub-bass shockwave boom -> roaring fireball -> stochastic burning debris.
   * For `scale >= 2.0`: 65 ms dramatic vacuum-silence dip into seismic-charge-inspired deep metallic bass-drop!
   */
  spaceExplosion(scale = 1, at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('explosion', 0.035)) return;
    if (scale >= 2.0) {
      const playedCap = this.playSampleFirst(['proton_explosion1', 'proton_explosion2', 'exp_heavy', 'exp_capital'], 0.76, 0.95 + Math.random() * 0.08, at, 260);
      const playedShock = this.playSample('exp_shockwave', 0.54, 1.0, at, 260);
      if (playedCap || playedShock) return;
    } else if (scale >= 1.35) {
      const vol = 0.62 * Math.min(1.25, scale * 0.72);
      const keys = Math.random() < 0.5
        ? ['mid_explosion_01', 'mid_explosion_02', 'exp_heavy', 'exp_medium']
        : ['mid_explosion_03', 'mid_explosion_04', 'exp_medium', 'exp_fighter2'];
      if (this.playSampleFirst(keys, vol, 0.96 + Math.random() * 0.08, at, 190)) return;
    } else {
      const vol = 0.56 * Math.min(1.4, Math.max(0.6, scale));
      const keys = Math.random() < 0.55
        ? ['mid_explosion_01', 'mid_explosion_03', 'exp_medium', 'exp_fighter1']
        : ['mid_explosion_02', 'mid_explosion_04', 'exp_fighter2', 'exp_medium'];
      if (this.playSampleFirst(keys, vol, 0.96 + Math.random() * 0.08, at, 140)) return;
    }
    const c = this.ctx;
    const t = c.currentTime;
    const s = Math.max(0.35, Math.min(4.5, scale));
    const amp = Math.min(1.35, 0.86 + s * 0.2);
    const refDist = 30 + Math.max(0, s - 1) * 45;
    const isSeismic = s >= 2.0;
    const baseDelay = isSeismic ? 0.065 : 0;

    // Bonus for capital ships / AT-ATs / objectives (scale >= 2.0):
    // 65 ms dramatic vacuum-silence dip followed by iconic seismic-charge-inspired metallic bass-drop resonance
    if (isSeismic) {
      this.bus.gain.cancelScheduledValues(t);
      this.bus.gain.setValueAtTime(this.bus.gain.value, t);
      this.bus.gain.linearRampToValueAtTime(0.11, t + 0.01);
      this.bus.gain.setValueAtTime(0.11, t + 0.061);
      this.bus.gain.linearRampToValueAtTime(0.92, t + 0.068);

      const seisT = t + baseDelay;
      const seisDur = Math.min(2.3, 1.55 + (s - 2) * 0.35);

      // Deep metallic bass-drop resonance (95 -> 24 Hz)
      this.tone('sine', 95, 24, 0.62 * amp, seisDur, at, 0.004, baseDelay, undefined, refDist);
      this.tone('triangle', 98, 25, 0.36 * amp, seisDur * 0.88, at, 0.005, baseDelay, this.plasmaCurve, refDist);

      // Shimmering 320 -> 110 Hz metallic harmonic seismic wave
      const w1 = c.createOscillator();
      w1.type = 'sawtooth';
      w1.frequency.setValueAtTime(320, seisT);
      w1.frequency.exponentialRampToValueAtTime(110, seisT + seisDur * 0.92);

      const w2 = c.createOscillator();
      w2.type = 'triangle';
      w2.frequency.setValueAtTime(327.5, seisT);
      w2.frequency.exponentialRampToValueAtTime(112.5, seisT + seisDur * 0.92);

      const wMod = c.createOscillator();
      wMod.type = 'sine';
      wMod.frequency.setValueAtTime(640, seisT);
      wMod.frequency.exponentialRampToValueAtTime(165, seisT + seisDur * 0.8);
      const wModG = c.createGain();
      wModG.gain.setValueAtTime(125, seisT);
      wModG.gain.exponentialRampToValueAtTime(14, seisT + seisDur * 0.8);
      wMod.connect(wModG);
      wModG.connect(w1.frequency);

      const seisBp = c.createBiquadFilter();
      seisBp.type = 'bandpass';
      seisBp.Q.value = 4.2;
      seisBp.frequency.setValueAtTime(560, seisT);
      seisBp.frequency.exponentialRampToValueAtTime(145, seisT + seisDur * 0.92);

      const w2Mix = c.createGain();
      w2Mix.gain.value = 0.7;
      w1.connect(seisBp);
      w2.connect(w2Mix);
      w2Mix.connect(seisBp);

      const { end: sEnd, out: sOut } = this.env(
        seisBp,
        0.38 * amp,
        0.006,
        seisDur * 0.92,
        at,
        baseDelay,
        this.plasmaCurve,
        refDist,
      );
      this.bindCleanup(w1, sOut);
      w1.start(seisT);
      w2.start(seisT);
      wMod.start(seisT);
      w1.stop(sEnd);
      w2.stop(sEnd);
      wMod.stop(sEnd);
    }

    // Layer 1 (0 ms): Sharp metallic hull-shear crack (crunchCurve white-noise burst + metallic clang 920 -> 180 Hz)
    this.noise(
      this.whiteBuf,
      1450,
      620,
      1.0,
      0.52 * amp,
      0.06 + s * 0.014,
      at,
      'highpass',
      0.001,
      baseDelay,
      this.crunchCurve,
      refDist,
    );
    this.tone('sawtooth', 920, 180, 0.3 * amp, 0.14 + s * 0.03, at, 0.001, baseDelay, this.crunchCurve, refDist);
    this.tone('triangle', 1380, 275, 0.15 * amp, 0.11 + s * 0.025, at, 0.001, baseDelay, undefined, refDist);

    // Layer 2 (15 ms): Massive cinematic sub-bass shockwave boom (72 -> 18 Hz, duration 0.75s..2.2s with scale)
    const boomDur = Math.max(0.75, Math.min(2.2, 0.75 + (s - 1) * 0.58));
    this.tone('sine', 72, 18, 0.66 * amp, boomDur, at, 0.004, baseDelay + 0.015, undefined, refDist);
    this.tone('triangle', 84, 20, 0.38 * amp, boomDur * 0.86, at, 0.006, baseDelay + 0.015, this.warmCurve, refDist);

    // Layer 3 (20 ms): Roaring low-passed fireball rumble (brown + pink noise, sweeping lowpass 1100 -> 140 Hz, warmCurve)
    const fireDur = Math.max(0.85, Math.min(2.45, 0.95 + (s - 1) * 0.6));
    this.noise(this.brownBuf, 1100, 140, 1.25, 0.68 * amp, fireDur, at, 'lowpass', 0.014, baseDelay + 0.02, this.warmCurve, refDist);
    this.noise(this.pinkBuf, 1100, 140, 1.1, 0.36 * amp, fireDur * 0.85, at, 'lowpass', 0.016, baseDelay + 0.02, this.warmCurve, refDist);

    // Layer 4 (80..900 ms): Stochastic crackling burning debris / secondary pops (crackleBuf through bandpass 1400 Hz)
    const crackleDur = Math.max(0.55, Math.min(1.25, 0.68 + (s - 1) * 0.25));
    this.noise(
      this.crackleBuf,
      1400,
      980,
      2.0,
      0.34 * amp,
      crackleDur,
      at,
      'bandpass',
      0.025,
      baseDelay + 0.08,
      this.crunchCurve,
      refDist,
    );

    const popCount = isSeismic ? 4 : 2;
    for (let i = 0; i < popCount; i++) {
      const popDelay = baseDelay + 0.08 + ((i + Math.random() * 0.75) / popCount) * 0.78;
      const popFreq = 1220 + Math.random() * 380;
      const popAmp = (0.24 - i * 0.035) * amp;
      this.noise(this.crackleBuf, popFreq, popFreq * 0.72, 2.4, Math.max(0.08, popAmp), 0.14 + Math.random() * 0.12, at, 'bandpass', 0.002, popDelay, this.crunchCurve, refDist);
      this.tone('triangle', 190 + Math.random() * 70, 56, Math.max(0.06, popAmp * 0.55), 0.09, at, 0.002, popDelay, this.warmCurve, refDist);
    }
  }

  /**
   * Iconic TIE Fighter howling twin-ion Doppler scream when a TIE whips closely past the player.
   */
  tieFlyby() {
    if (!this.ctx) return;
    if (this.sfxBufs.has('tie_flyby')) {
      if (!this.gate('tieFlyby', 1.2)) return;
      if (this.playSample('tie_flyby', 0.48, 1.0)) return;
    }
    if (!this.gate('tieFlyby', 0.9)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const dur = 0.65;
    const peakT = t + 0.25;
    const endT = t + dur;
    const p = 0.96 + Math.random() * 0.08;

    // Dual detuned sawtooth oscillators (380 -> 790 -> 240 Hz & 418 -> 845 -> 255 Hz)
    const o1 = c.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.setValueAtTime(380 * p, t);
    o1.frequency.exponentialRampToValueAtTime(790 * p, peakT);
    o1.frequency.exponentialRampToValueAtTime(240 * p, endT);

    const o2 = c.createOscillator();
    o2.type = 'sawtooth';
    o2.frequency.setValueAtTime(418 * p, t);
    o2.frequency.exponentialRampToValueAtTime(845 * p, peakT);
    o2.frequency.exponentialRampToValueAtTime(255 * p, endT);

    // Sweeping resonant formant bandpass (600 -> 1400 -> 380 Hz, Q = 4.2) + nasal TIE vowel peak
    const formant = c.createBiquadFilter();
    formant.type = 'bandpass';
    formant.Q.value = 4.2;
    formant.frequency.setValueAtTime(600 * p, t);
    formant.frequency.exponentialRampToValueAtTime(1400 * p, peakT);
    formant.frequency.exponentialRampToValueAtTime(380 * p, endT);

    const vowel = c.createBiquadFilter();
    vowel.type = 'peaking';
    vowel.Q.value = 3.0;
    vowel.gain.value = 5.5;
    vowel.frequency.setValueAtTime(1050 * p, t);
    vowel.frequency.exponentialRampToValueAtTime(2150 * p, peakT);
    vowel.frequency.exponentialRampToValueAtTime(620 * p, endT);

    const o2Mix = c.createGain();
    o2Mix.gain.value = 0.92;
    o1.connect(formant);
    o2.connect(o2Mix);
    o2Mix.connect(formant);
    formant.connect(vowel);

    const { end: fEnd, out: fOut } = this.env(vowel, 0.28, 0.22, 0.43, undefined, 0, this.crunchCurve);
    this.bindCleanup(o1, fOut);
    o1.start(t);
    o2.start(t);
    o1.stop(fEnd);
    o2.stop(fEnd);

    // Rushing air pink-noise Doppler whoosh
    const air = c.createBufferSource();
    air.buffer = this.pinkBuf;
    air.loop = true;
    const airBp = c.createBiquadFilter();
    airBp.type = 'bandpass';
    airBp.Q.value = 1.6;
    airBp.frequency.setValueAtTime(340, t);
    airBp.frequency.exponentialRampToValueAtTime(1650, peakT);
    airBp.frequency.exponentialRampToValueAtTime(260, endT);
    air.connect(airBp);

    const { end: aEnd, out: aOut } = this.env(airBp, 0.26, 0.2, 0.45, undefined, 0, this.warmCurve);
    this.bindCleanup(air, aOut);
    air.start(t, Math.random() * 1.4);
    air.stop(aEnd);
  }

  /** Separatist Vulture Droid close-pass Doppler flyby (falls back to `tieFlyby`). */
  vultureFlyby() {
    if (!this.ctx) return;
    if (this.sfxBufs.has('vulture_flyby')) {
      if (!this.gate('vultureFlyby', 1.2)) return;
      if (this.playSample('vulture_flyby', 0.44, 1.0)) return;
    }
    this.tieFlyby();
  }

  /** Crisp structural pylon snap + plasma arc burst when a starfighter wing or engine nacelle shears off. */
  wingShear(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('wingShear', 0.1)) return;
    if (
      this.playSampleFirst(['exp_fighter2', 'exp_fighter1'], 0.42, 1.44, at, 200, {
        filterType: 'highpass',
        filterFreq: 380,
        duration: 0.34,
        fadeOut: 0.12,
      })
    ) {
      return;
    }
    this.tone('triangle', 720, 96, 0.25, 0.15, at, 0.002, 0, this.crunchCurve, 220);
    this.tone('sawtooth', 310, 62, 0.20, 0.18, at, 0.002, 0.008, this.warmCurve, 220);
    this.noise(this.crackleBuf, 2600, 640, 3.0, 0.23, 0.24, at, 'bandpass', 0.002, 0, this.plasmaCurve, 220);
  }

  /**
   * Doppler-falling warbling spinout scream when a crippled TIE Fighter, droid fighter,
   * or Rebel/Republic starfighter spirals out of control toward impact.
   */
  fighterSpinout(variant: string, dur = 1.45, at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('fighterSpinout', 0.22)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const d = Math.min(2.1, Math.max(0.65, dur));
    const endT = t + d;
    const p = 0.94 + Math.random() * 0.12;
    const isTie = variant.startsWith('tie_');
    const isDroid = variant === 'vulture' || variant === 'vulture_tpm' || variant === 'tridroid' || variant === 'hyena' || variant === 'nantex';

    const o1 = c.createOscillator();
    const o2 = c.createOscillator();
    o1.type = 'sawtooth';
    o2.type = isDroid ? 'square' : isTie ? 'sawtooth' : 'triangle';

    if (isTie) {
      o1.frequency.setValueAtTime(780 * p, t);
      o1.frequency.exponentialRampToValueAtTime(220 * p, endT);
      o2.frequency.setValueAtTime(838 * p, t);
      o2.frequency.exponentialRampToValueAtTime(236 * p, endT);
    } else if (isDroid) {
      o1.frequency.setValueAtTime(920 * p, t);
      o1.frequency.exponentialRampToValueAtTime(185 * p, endT);
      o2.frequency.setValueAtTime(615 * p, t);
      o2.frequency.exponentialRampToValueAtTime(132 * p, endT);
    } else {
      o1.frequency.setValueAtTime(470 * p, t);
      o1.frequency.exponentialRampToValueAtTime(138 * p, endT);
      o2.frequency.setValueAtTime(710 * p, t);
      o2.frequency.exponentialRampToValueAtTime(205 * p, endT);
    }

    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = isTie ? 4.5 : isDroid ? 3.8 : 2.8;
    bp.frequency.setValueAtTime((isTie ? 1420 : isDroid ? 1550 : 920) * p, t);
    bp.frequency.exponentialRampToValueAtTime((isTie ? 360 : 250) * p, endT);

    // Rotational spin-chopper LFO so each revolution of the crippled ship warbles audibly!
    const chopGain = c.createGain();
    chopGain.gain.value = 0.68;
    const lfo = c.createOscillator();
    lfo.type = isDroid ? 'square' : 'sine';
    lfo.frequency.setValueAtTime(isTie ? 11.8 : isDroid ? 16.5 : 8.6, t);
    const lfoDepth = c.createGain();
    lfoDepth.gain.value = isTie ? 0.30 : 0.26;
    lfo.connect(lfoDepth);
    lfoDepth.connect(chopGain.gain);

    const o2Mix = c.createGain();
    o2Mix.gain.value = 0.85;
    o1.connect(bp);
    o2.connect(o2Mix);
    o2Mix.connect(bp);
    bp.connect(chopGain);

    const { end: sEnd, out: sOut } = this.env(
      chopGain,
      isTie ? 0.24 : 0.20,
      0.04,
      d,
      at,
      0,
      isTie ? this.crunchCurve : this.warmCurve,
      230,
    );
    this.bindCleanup(o1, sOut);
    o1.start(t);
    o2.start(t);
    lfo.start(t);
    o1.stop(sEnd);
    o2.stop(sEnd);
    lfo.stop(sEnd);

    // Rushing slipstream / sputtering plasma tail
    this.noise(
      isDroid ? this.crackleBuf : this.pinkBuf,
      isTie ? 1200 : 880,
      230,
      1.8,
      0.16,
      d * 0.92,
      at,
      'bandpass',
      0.03,
      0,
      this.warmCurve,
      230,
    );
  }

  /** Starfighter S-foil lock-to-attack-position chunky hydraulic servo clunk + pneumatic lock. */
  sfoilToggle() {
    if (!this.ctx || !this.gate('sfoilToggle', 0.35)) return;
    if (this.playSample('sfoils', 0.46, 1.0)) return;
    // Chunky hydraulic actuator whine + heavy mechanical wing-lock clunk
    this.tone('sawtooth', 165, 295, 0.18, 0.24, undefined, 0.015, 0, this.warmCurve);
    this.tone('triangle', 330, 520, 0.12, 0.22, undefined, 0.02, 0.02);
    this.noise(this.pinkBuf, 1450, 620, 2.0, 0.18, 0.22, undefined, 'bandpass', 0.01);
    this.tone('sine', 124, 42, 0.36, 0.09, undefined, 0.002, 0.21, this.warmCurve);
    this.noise(this.whiteBuf, 2800, 1100, 2.2, 0.24, 0.045, undefined, 'bandpass', 0.001, 0.21, this.crunchCurve);
  }

  sfoilsOpen() {
    if (!this.ctx || !this.gate('sfoilToggle', 0.35)) return;
    if (this.playSampleFirst(['wings_open', 'sfoils'], 0.46, 1.0)) return;
    this.sfoilToggle();
  }

  sfoilsClose() {
    if (!this.ctx || !this.gate('sfoilToggle', 0.35)) return;
    if (this.playSampleFirst(['wings_close', 'sfoils'], 0.46, 1.0)) return;
    this.sfoilToggle();
  }

  ionCannonFire(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('ionCannon', 0.045)) return;
    if (this.playSampleFirst(['weapon_ioncannon', 'weapon_plasma'], 0.52, 0.96 + Math.random() * 0.08, at, 70)) return;
    this.tone('sawtooth', 780, 185, 0.16, 0.22, at, 0.002, 0, this.plasmaCurve);
    this.tone('sine', 1420, 420, 0.14, 0.18, at, 0.003, 0.02);
  }

  fireLinkSwitch() {
    if (!this.ctx || !this.gate('fireLink', 0.12)) return;
    if (this.playSampleFirst(['beep03_weaponchange', 'beep01_toggle'], 0.38, 1.02)) return;
    this.tone('triangle', 680, 960, 0.08, 0.10, undefined, 0.002, 0);
  }

  repairDockChirp() {
    if (!this.ctx || !this.gate('repairDock', 2.4)) return;
    this.playSampleFirst(['r2d2', 'r5', 'beep06_positive'], 0.52, 1.0);
  }

  /** Starfighter afterburner boost ignition burst + roaring sub-bass thrust kick. */
  afterburnerStart() {
    if (!this.ctx || !this.gate('afterburnerStart', 0.8)) return;
    if (this.playSample('afterburner', 0.44, 1.0)) {
      this.tone('sine', 96, 36, 0.24, 0.28, undefined, 0.004);
      return;
    }
    this.tone('sine', 108, 34, 0.42, 0.36, undefined, 0.004, 0, this.warmCurve);
    this.tone('sawtooth', 140, 420, 0.20, 0.34, undefined, 0.015, 0, this.plasmaCurve);
    this.noise(this.brownBuf, 420, 1280, 1.1, 0.44, 0.48, undefined, 'bandpass', 0.01, 0, this.warmCurve);
    this.noise(this.whiteBuf, 3200, 980, 1.4, 0.24, 0.14, undefined, 'highpass', 0.002, 0, this.plasmaCurve);
  }

  /** Deflector shield impact snappy electric ripple + energy absorption thump. */
  shieldHit() {
    if (!this.ctx || !this.gate('shieldHit', 0.08)) return;
    if (this.playSample('shield_hit', 0.46, 1.0)) return;
    // Snappy electric shield ripple (rising-falling resonant shimmer + spark burst + absorption thump)
    this.tone('sine', 112, 46, 0.30, 0.12, undefined, 0.0015);
    this.tone('sawtooth', 620, 1520, 0.18, 0.065, undefined, 0.001, 0, this.plasmaCurve);
    this.tone('triangle', 1520, 420, 0.20, 0.16, undefined, 0.002, 0.045, this.plasmaCurve);
    this.noise(this.crackleBuf, 3800, 1250, 2.8, 0.32, 0.15, undefined, 'bandpass', 0.001, 0, this.crunchCurve);
  }

  /** Pressurized blaster overheat coolant/steam vent hiss + thermal lock pop. */
  overheatVent() {
    if (!this.ctx || !this.gate('overheatVent', 0.55)) return;
    if (
      this.playSampleFirst(['afterburner'], 0.36, 1.48, undefined, 55, {
        filterType: 'highpass',
        filterFreq: 1650,
        duration: 0.54,
        fadeOut: 0.24,
      })
    ) {
      return;
    }
    // Valve release pop + high-pressure sweeping steam/coolant vent hiss
    this.tone('triangle', 540, 145, 0.22, 0.065, undefined, 0.001, 0, this.crunchCurve);
    this.noise(this.whiteBuf, 4600, 1180, 1.35, 0.34, 0.62, undefined, 'bandpass', 0.006, 0.012, this.warmCurve);
    this.noise(this.pinkBuf, 2800, 620, 1.6, 0.26, 0.70, undefined, 'bandpass', 0.012, 0.02);
    this.tone('sine', 185, 62, 0.18, 0.24, undefined, 0.005, 0.015);
  }

  /** Starfighter targeting computer lock-on (visual-only on HUD; audio intentionally muted). */
  targetLock() {
    // Intentionally silent: missile lock-on feedback is displayed visually on the starfighter HUD.
  }

  /** Authentic FotG hyperspace tunnel roar on respawn / jump entry. */
  hyperspaceJump() {
    if (!this.ctx || !this.gate('hyperJump', 0.4)) return;
    if (this.playSampleFirst(['hyperdrive_jump', 'hyperspace_tunnel'], 0.68, 1.0)) return;
    this.tone('sawtooth', 90, 260, 0.25, 1.1, undefined, 0.08, 0, this.warmCurve);
  }

  /** Authentic FotG hyperspace reversion boom on exiting the tunnel into combat. */
  hyperspaceExit() {
    if (!this.ctx || !this.gate('hyperExit', 0.4)) return;
    const played = this.playSample('hyperspace_exit', 0.78, 1.0);
    this.tone('sine', 78, 28, played ? 0.24 : 0.42, 0.65, undefined, 0.01);
  }

  /** Firespray ventral bay seismic charge release clank (authentic FotG sample). */
  seismicDrop() {
    if (!this.ctx || !this.gate('seismicDrop', 0.4)) return;
    if (this.playSample('seismic_drop', 0.65, 1.0)) return;
    this.tone('triangle', 260, 92, 0.22, 0.24, undefined, 0.005);
  }

  /** Iconic Jango Fett Seismic Charge planar shockwave detonation (authentic FotG sample + sub chest punch). */
  seismicBlast(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('seismicBlast', 0.5)) return;
    const played = this.playSample('seismic_blast', 0.96, 1.0, at, 360);
    // Layer deep physical sub-bass chest thump even on top of the FotG sample!
    this.tone('sine', 64, 24, played ? 0.28 : 0.52, 1.15, at, 0.012, 0, undefined, 220);
    if (!played) {
      this.tone('sawtooth', 142, 34, 0.36, 1.35, at, 0.015, 0, this.warmCurve, 220);
      this.noise(this.brownBuf, 280, 62, 1.2, 0.44, 1.45, at, 'lowpass', 0.02, 0, this.warmCurve);
    }
  }

  /** Death Star II Mk II Superlaser menacing subterranean reactor charge & dark cavernous planet-killer discharge. */
  deathStarSuperlaser(stage: 'charge' | 'fire', majorCapitalKill = false, chargeSec?: number): void {
    if (!this.ctx || this.muted || !this.gate(stage === 'charge' ? 'dsCharge' : 'dsFire', 0.35)) return;
    const c = this.ctx;
    const t0 = c.currentTime;
    if (stage === 'charge') {
      const dur = Math.max(1.2, chargeSec ?? (majorCapitalKill ? 2.55 : 2.05));
      const cutAt = dur - 0.075;
      const boost = majorCapitalKill ? 1.24 : 1.0;

      // 1) Subterranean reactor pressure swell + trembling instability LFO
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 2.4;
      lp.frequency.setValueAtTime(95, t0);
      lp.frequency.exponentialRampToValueAtTime(360, t0 + cutAt);

      const reactorShaper = c.createWaveShaper();
      reactorShaper.curve = this.warmCurve;
      const reactorEnv = c.createGain();
      reactorEnv.gain.setValueAtTime(0.0001, t0);
      reactorEnv.gain.linearRampToValueAtTime(0.08 * boost, t0 + 0.16);
      reactorEnv.gain.exponentialRampToValueAtTime(0.34 * boost, t0 + cutAt);
      reactorEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + dur - 0.012);
      lp.connect(reactorShaper);
      reactorShaper.connect(reactorEnv);
      reactorEnv.connect(this.bus);

      const subSaw = c.createOscillator();
      subSaw.type = 'sawtooth';
      subSaw.frequency.setValueAtTime(34, t0);
      subSaw.frequency.exponentialRampToValueAtTime(76, t0 + cutAt);
      subSaw.connect(lp);

      const subSine = c.createOscillator();
      subSine.type = 'sine';
      subSine.frequency.setValueAtTime(28, t0);
      subSine.frequency.exponentialRampToValueAtTime(58, t0 + cutAt);
      subSine.connect(lp);

      const lfo = c.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(14, t0);
      lfo.frequency.exponentialRampToValueAtTime(26, t0 + cutAt);
      const lfoDepth = c.createGain();
      lfoDepth.gain.value = 65;
      lfo.connect(lfoDepth);
      lfoDepth.connect(lp.frequency);

      this.bindCleanup(subSaw, reactorEnv);
      subSaw.start(t0);
      subSine.start(t0);
      lfo.start(t0);
      subSaw.stop(t0 + dur);
      subSine.stop(t0 + dur);
      lfo.stop(t0 + dur);

      // 2) Converging tributary dark resonant charge whine
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 4.6;
      bp.frequency.setValueAtTime(120, t0);
      bp.frequency.exponentialRampToValueAtTime(760, t0 + cutAt);

      const bpShaper = c.createWaveShaper();
      bpShaper.curve = this.warmCurve;
      const bpEnv = c.createGain();
      bpEnv.gain.setValueAtTime(0.0001, t0);
      bpEnv.gain.linearRampToValueAtTime(0.04 * boost, t0 + 0.18);
      bpEnv.gain.exponentialRampToValueAtTime(0.28 * boost, t0 + cutAt);
      bpEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + dur - 0.01);
      bp.connect(bpShaper);
      bpShaper.connect(bpEnv);
      bpEnv.connect(this.bus);

      const oscA = c.createOscillator();
      oscA.type = 'sawtooth';
      oscA.frequency.setValueAtTime(78, t0);
      oscA.frequency.exponentialRampToValueAtTime(340, t0 + cutAt);
      oscA.connect(bp);

      const oscB = c.createOscillator();
      oscB.type = 'triangle';
      oscB.frequency.setValueAtTime(156, t0);
      oscB.frequency.exponentialRampToValueAtTime(680, t0 + cutAt);
      oscB.connect(bp);

      this.bindCleanup(oscA, bpEnv);
      oscA.start(t0);
      oscB.start(t0);
      oscA.stop(t0 + dur);
      oscB.stop(t0 + dur);

      // 3) Late-stage capacitor lock-in tension + pre-ignition vacuum cut
      const lockStart = t0 + cutAt * 0.55;
      const lockOsc = c.createOscillator();
      lockOsc.type = 'triangle';
      lockOsc.frequency.setValueAtTime(240, lockStart);
      lockOsc.frequency.exponentialRampToValueAtTime(920, t0 + cutAt);
      const lockEnv = c.createGain();
      lockEnv.gain.setValueAtTime(0.0001, lockStart);
      lockEnv.gain.exponentialRampToValueAtTime(0.11 * boost, t0 + cutAt);
      lockEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + cutAt + 0.025);
      lockOsc.connect(lockEnv);
      lockEnv.connect(this.bus);
      this.bindCleanup(lockOsc, lockEnv);
      lockOsc.start(lockStart);
      lockOsc.stop(t0 + dur);

      this.noise(this.brownBuf, 280, 70, 1.4, 0.22 * boost, 0.072, undefined, 'lowpass', 0.018, cutAt, this.warmCurve);
      return;
    }

    const boost = majorCapitalKill ? 1.28 : 1.0;
    const tailDur = majorCapitalKill ? 1.95 : 1.38;

    // 1) Dark planet-killer ignition rip (low-mid filtered plasma tear, zero high-pitched pew)
    const ripFilter = c.createBiquadFilter();
    ripFilter.type = 'lowpass';
    ripFilter.Q.value = 1.8;
    ripFilter.frequency.setValueAtTime(1150, t0);
    ripFilter.frequency.exponentialRampToValueAtTime(130, t0 + 0.42);
    const ripShaper = c.createWaveShaper();
    ripShaper.curve = this.crunchCurve;
    const ripEnv = c.createGain();
    ripEnv.gain.setValueAtTime(0.0001, t0);
    ripEnv.gain.linearRampToValueAtTime(0.42 * boost, t0 + 0.004);
    ripEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.44);
    ripFilter.connect(ripShaper);
    ripShaper.connect(ripEnv);
    ripEnv.connect(this.bus);

    const ripSaw = c.createOscillator();
    ripSaw.type = 'sawtooth';
    ripSaw.frequency.setValueAtTime(460, t0);
    ripSaw.frequency.exponentialRampToValueAtTime(44, t0 + 0.34);
    ripSaw.connect(ripFilter);

    const ripSq = c.createOscillator();
    ripSq.type = 'square';
    ripSq.frequency.setValueAtTime(260, t0);
    ripSq.frequency.exponentialRampToValueAtTime(34, t0 + 0.42);
    ripSq.connect(ripFilter);

    this.bindCleanup(ripSq, ripEnv);
    ripSaw.start(t0);
    ripSq.start(t0);
    ripSaw.stop(t0 + 0.46);
    ripSq.stop(t0 + 0.46);

    // 2) Colossal sub-bass planet-killer roar
    this.tone('sine', 68, 20, 0.62 * boost, tailDur, undefined, 0.005, 0, this.warmCurve);
    const subRoarFilter = c.createBiquadFilter();
    subRoarFilter.type = 'lowpass';
    subRoarFilter.Q.value = 1.4;
    subRoarFilter.frequency.setValueAtTime(240, t0);
    subRoarFilter.frequency.exponentialRampToValueAtTime(58, t0 + tailDur * 0.85);
    const subRoarOsc = c.createOscillator();
    subRoarOsc.type = 'sawtooth';
    subRoarOsc.frequency.setValueAtTime(96, t0);
    subRoarOsc.frequency.exponentialRampToValueAtTime(27, t0 + tailDur * 0.85);
    subRoarOsc.connect(subRoarFilter);
    const { end: subEnd, out: subOut } = this.env(
      subRoarFilter,
      0.38 * boost,
      0.008,
      tailDur * 0.85,
      undefined,
      0,
      this.warmCurve,
    );
    this.bindCleanup(subRoarOsc, subOut);
    subRoarOsc.start(t0);
    subRoarOsc.stop(subEnd);

    // 3) Sustained dark emerald beam growl
    this.noise(this.brownBuf, 520, 72, 1.5, 0.52 * boost, tailDur * 0.92, undefined, 'lowpass', 0.006, 0, this.warmCurve);
    this.noise(this.pinkBuf, 480, 96, 1.8, 0.32 * boost, tailDur * 0.72, undefined, 'bandpass', 0.008, 0, this.crunchCurve);

    // 4) Cavernous space shockwave reverb tail
    this.noise(this.brownBuf, 220, 38, 0.9, 0.40 * boost, tailDur * 1.15, undefined, 'lowpass', 0.025, 0.10, this.warmCurve);
    this.tone('triangle', 132, 32, 0.18 * boost, tailDur, undefined, 0.02, 0.08, this.warmCurve);
  }

  /** R2-D2 / R4-P17 astromech droid expressive whistle/warble (repair & Jedi Starfighter cockpit). */
  astromechChirp(mood: 'curious' | 'happy' | 'alert' = 'happy') {
    if (!this.ctx || !this.gate('astroChirp', 0.5)) return;
    const moodPitch = mood === 'alert' ? 1.16 : mood === 'curious' ? 1.06 : 0.98;
    const droidKeys = Math.random() < 0.5 ? ['r2d2', 'r5', 'astromech_chirp'] : ['r5', 'r2d2', 'astromech_chirp'];
    if (this.playSampleFirst(droidKeys, 0.48, moodPitch)) return;
    const t = this.ctx.currentTime;
    const patterns: Record<typeof mood, Array<[number, number, number, number]>> = {
      curious: [
        [0.0, 1480, 2120, 0.09],
        [0.11, 2340, 1680, 0.08],
        [0.21, 1820, 2680, 0.13],
      ],
      happy: [
        [0.0, 1120, 1780, 0.085],
        [0.09, 1860, 1340, 0.075],
        [0.18, 1420, 2320, 0.10],
        [0.30, 2180, 1680, 0.12],
      ],
      alert: [
        [0.0, 2620, 1520, 0.11],
        [0.13, 2940, 1340, 0.14],
        [0.30, 1760, 2740, 0.09],
      ],
    };
    const notes = patterns[mood];
    for (const [d, f0, f1, dur] of notes) {
      const osc = this.ctx.createOscillator();
      const vib = this.ctx.createOscillator();
      const vibG = this.ctx.createGain();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0, t + d);
      osc.frequency.exponentialRampToValueAtTime(f1, t + d + dur);
      vib.type = 'triangle';
      vib.frequency.setValueAtTime(34, t + d);
      vibG.gain.setValueAtTime(60, t + d);
      vib.connect(vibG).connect(osc.frequency);
      g.gain.setValueAtTime(0.0005, t + d);
      g.gain.linearRampToValueAtTime(0.11, t + d + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0005, t + d + dur);
      osc.connect(g).connect(this.bus);
      osc.start(t + d);
      vib.start(t + d);
      osc.stop(t + d + dur + 0.01);
      vib.stop(t + d + dur + 0.01);
    }
  }

  /** Deflector shield surge harmonic capacitor charge sweep. */
  shieldSurge() {
    if (!this.ctx || !this.gate('shieldSurge', 0.4)) return;
    if (
      this.playSampleFirst(['shield_hit'], 0.34, 1.42, undefined, 55, {
        filterType: 'lowpass',
        filterFreq: 2400,
        duration: 0.32,
        fadeOut: 0.14,
      })
    ) {
      return;
    }
    this.tone('sine', 220, 680, 0.22, 0.38, undefined, 0.015, 0);
    this.tone('triangle', 440, 1180, 0.15, 0.34, undefined, 0.02, 0.04);
  }

  /** Electronic Countermeasures / Stygium Cloak phase-jammer pulse. */
  ecmPulse() {
    if (!this.ctx || !this.gate('ecmPulse', 0.4)) return;
    if (this.playSampleFirst(['weapon_counter_measure'], 0.48, 1.0)) return;
    if (
      this.playSampleFirst(['shield_hit'], 0.32, 0.72, undefined, 55, {
        filterType: 'bandpass',
        filterFreq: 780,
        filterQ: 1.5,
        duration: 0.34,
        fadeOut: 0.14,
      })
    ) {
      return;
    }
    this.tone('sawtooth', 520, 118, 0.18, 0.36, undefined, 0.008, 0, this.warmCurve);
    this.tone('sine', 940, 260, 0.14, 0.30, undefined, 0.01, 0.03);
    this.noise(this.pinkBuf, 1800, 320, 2.2, 0.14, 0.28, undefined, 'bandpass', 0.01, 0);
  }

  /** Cryogenic plasma heat-sink vent hiss + ready lock chime. */
  heatSinkVent() {
    if (!this.ctx || !this.gate('heatSink', 0.4)) return;
    if (
      this.playSampleFirst(['afterburner'], 0.28, 1.54, undefined, 55, {
        filterType: 'highpass',
        filterFreq: 1950,
        duration: 0.34,
        fadeOut: 0.15,
      })
    ) {
      return;
    }
    this.noise(this.pinkBuf, 3200, 780, 1.1, 0.22, 0.34, undefined, 'bandpass', 0.008, 0);
    this.tone('triangle', 740, 1120, 0.14, 0.16, undefined, 0.008, 0.16);
  }

  /** Laser Barrage / Special Modifications capacitor overcharge whine. */
  weaponOvercharge() {
    if (!this.ctx || !this.gate('wepOvercharge', 0.4)) return;
    if (this.playSampleFirst(['sfoils'], 0.36, 1.38, undefined, 55, { duration: 0.32, fadeOut: 0.12 })) return;
    this.tone('sawtooth', 180, 620, 0.20, 0.28, undefined, 0.01, 0, this.plasmaCurve);
    this.tone('triangle', 360, 980, 0.15, 0.24, undefined, 0.01, 0.03);
  }

  /** B-Wing / LAAT 4-emitter converging Composite Beam ignition & sustained plasma roar. */
  compositeBeamFire() {
    if (!this.ctx || !this.gate('compBeam', 0.5)) return;
    if (this.playSampleFirst(['laat_beam'], 0.64, 1.0)) return;
    const p1 = this.playSampleFirst(['turbolaser'], 0.48, 1.16);
    const p2 = this.playSampleFirst(['afterburner'], 0.38, 0.96, undefined, 80, {
      filterType: 'bandpass',
      filterFreq: 860,
      filterQ: 1.3,
      duration: 1.65,
      fadeOut: 0.45,
    });
    if (p1 || p2) return;
    this.tone('sawtooth', 110, 168, 0.26, 2.4, undefined, 0.05, 0, this.plasmaCurve);
    this.tone('triangle', 330, 520, 0.18, 0.45, undefined, 0.015, 0);
    this.noise(this.brownBuf, 420, 240, 1.4, 0.24, 2.3, undefined, 'lowpass', 0.04, 0, this.warmCurve);
  }

  /** Jedi / Sith Force Lightning storm crackle + deep dark-side electrostatic arcs. */
  forceLightningArc() {
    if (!this.ctx || !this.gate('forceArc', 0.22)) return;
    if (this.playSampleFirst(['force_lightning'], 0.58, 1.0)) return;
    if (
      this.playSampleFirst(['shield_hit'], 0.34, 1.64, undefined, 55, {
        filterType: 'bandpass',
        filterFreq: 2250,
        filterQ: 1.4,
        duration: 0.32,
        fadeOut: 0.14,
      })
    ) {
      this.noise(this.crackleBuf, 4000, 1200, 2.0, 0.18, 0.28, undefined, 'bandpass', 0.002, 0, this.crunchCurve);
      return;
    }
    this.noise(this.crackleBuf, 4200, 1150, 2.2, 0.34, 0.38, undefined, 'bandpass', 0.002, 0, this.crunchCurve);
    this.noise(this.pinkBuf, 2600, 820, 1.7, 0.24, 0.36, undefined, 'bandpass', 0.004, 0, this.plasmaCurve);
    this.tone('sawtooth', 940, 195, 0.22, 0.30, undefined, 0.003, 0, this.crunchCurve);
    this.tone('square', 1580, 410, 0.11, 0.20, undefined, 0.002, 0.05);
    this.tone('sine', 92, 42, 0.24, 0.24, undefined, 0.004);
  }

  /** CIS Discord Buzz-Droid swarm hull-sawing chatter. */
  buzzDroidLatch(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('buzzLatch', 0.25)) return;
    this.tone('sawtooth', 640, 1180, 0.15, 0.14, at, 0.004, 0, this.plasmaCurve, 180);
    this.noise(this.pinkBuf, 2400, 1400, 2.6, 0.16, 0.16, at, 'bandpass', 0.004, 0.02);
  }

  /**
   * Incoming enemy missile lock-on alert: rhythmic two-tone cockpit warble whose cadence tightens as the warhead closes.
   * Safe to call every frame; the repeat gap is gated from `urgency` (0 = distant, 1 = about to hit).
   */
  missileLockAlert(urgency: number) {
    const u = Math.max(0, Math.min(1, urgency));
    if (!this.ctx || !this.gate('missileLockAlert', 0.46 - u * 0.33)) return;
    if (
      this.playSampleFirst(['target_lock'], 0.22 + u * 0.12, 0.96 + u * 0.28, undefined, 55, {
        duration: 0.11,
        fadeOut: 0.04,
        pitchJitter: 0.01,
      })
    ) {
      return;
    }
    const f = 980 + u * 420;
    const dur = 0.085 - u * 0.03;
    this.tone('square', f, f * 0.985, 0.055 + u * 0.03, dur, undefined, 0.004, 0);
    this.tone('triangle', f * 1.5, f * 1.48, 0.06 + u * 0.03, dur * 0.8, undefined, 0.004, dur * 0.55);
  }

  /** Buzz droids sheared off the hull: metallic crunch and servo squeal. */
  buzzDroidCrush() {
    if (!this.ctx || !this.gate('buzzCrush', 0.4)) return;
    this.noise(this.pinkBuf, 3400, 620, 1.6, 0.28, 0.26, undefined, 'bandpass', 0.003, 0, this.plasmaCurve);
    this.tone('sawtooth', 1320, 190, 0.16, 0.24, undefined, 0.003, 0.02, this.plasmaCurve);
    this.tone('sine', 150, 52, 0.26, 0.22, undefined, 0.004, 0.03);
  }

  /** T-47 harpoon gun launch: pneumatic thump and cable reel whine. */
  harpoonFire() {
    if (!this.ctx || !this.gate('harpoonFire', 0.4)) return;
    this.tone('sine', 190, 58, 0.36, 0.18, undefined, 0.003, 0);
    this.noise(this.pinkBuf, 2600, 900, 1.4, 0.22, 0.2, undefined, 'bandpass', 0.003, 0);
    this.tone('triangle', 420, 880, 0.10, 0.55, undefined, 0.03, 0.08);
  }

  /** Tow cable strain groan as another loop tightens around the walker legs. */
  towCableStrain(tension: number) {
    if (!this.ctx || !this.gate('towStrain', 0.5)) return;
    const k = Math.max(0, Math.min(1, tension));
    this.tone('sawtooth', 120 + k * 90, 150 + k * 170, 0.08 + k * 0.08, 0.42, undefined, 0.06, 0, this.warmCurve);
    this.tone('triangle', 720 + k * 260, 640 + k * 300, 0.05 + k * 0.04, 0.2, undefined, 0.01, 0.12);
  }

  /**
   * Smooth continuous ocean wave-skim wash (Tipoca City / Kamino & Scarif low passes).
   * Modulates a persistent looping surf filter smoothly without discrete raindrop-like puffs.
   */
  waterSkim(intensity: number) {
    if (!this || !this.ctx || !this.surfGain || !this.surfFilter) return;
    const t = this.ctx.currentTime;
    const lvl = Math.max(0, Math.min(1, intensity));
    this.surfFilter.frequency.setTargetAtTime(220 + lvl * 380, t, 0.16);
    this.surfGain.gain.setTargetAtTime(lvl > 0.03 ? lvl * 0.075 : 0, t, 0.16);
  }

  /** Heavy hydraulic AT-AT footfall thud (uses `atat_step.mp3` when decoded). */
  atatStep(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('atat_step', 0.42)) return;
    if (this.playSampleFirst(['atat_step'], 0.62, 0.94 + Math.random() * 0.12, at, 180)) return;
    this.tone('sine', 68, 28, 0.24, 0.28, at, 0.008, 0, this.warmCurve);
  }

  /** Snappy bipedal AT-ST servo-stride step (uses `atst_step.mp3` when decoded). */
  atstStep(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('atst_step', 0.26)) return;
    if (this.playSampleFirst(['atst_step', 'atat_step'], 0.48, 0.96 + Math.random() * 0.10, at, 110)) return;
    this.tone('triangle', 110, 48, 0.14, 0.14, at, 0.005);
  }

  /** Muffled sub-surface / water-impact detonation (uses `exp_underwater.mp3` when decoded). */
  waterExplosion(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('water_exp', 0.16)) return;
    if (this.playSampleFirst(['exp_underwater', 'exp_medium'], 0.56, 0.94 + Math.random() * 0.12, at, 130)) return;
    this.noise(this.brownBuf, 420, 90, 1.1, 0.24, 0.36, at, 'lowpass', 0.01);
  }

  /**
   * Continuous stereo heavy rain ambience loop for Kamino and Escape Order 66 (Acts 1-3).
   * Loops cleanly inside the steady interior window [0.85s .. 41.20s] of `rain_heavy.mp3` with zero gap,
   * and applies subtle canopy muffling when flying in first-person cockpit view.
   */
  stormRain(intensity: number, muffled = false) {
    if (!this) return;
    const lvl = Math.max(0, Math.min(1, intensity));
    this.rainTargetLvl = lvl;
    if (!this.ctx) return;
    const c = this.ctx;
    const buf = this.sfxBufs.get('rain_heavy');
    const needStartLoop = lvl > 0.004 && !!buf && !this.rainLoopSrc;
    const key = `${lvl <= 0.004 ? 0 : Math.round(lvl * 200)}|${muffled ? 1 : 0}`;
    if (!needStartLoop && key === this.lastRainState) return;
    this.lastRainState = key;
    const t = c.currentTime;

    if (lvl > 0.004) {
      if (buf) {
        if (!this.rainLoopSrc) {
          const src = c.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          const loopStart = 0.85;
          const loopEnd = Math.max(2.0, Math.min(41.2, buf.duration - 0.35));
          src.loopStart = loopStart;
          src.loopEnd = loopEnd;

          const flt = c.createBiquadFilter();
          flt.type = 'lowpass';
          flt.frequency.setValueAtTime(muffled ? 2550 : 9600, t);
          flt.Q.value = 0.55;

          const gn = c.createGain();
          gn.gain.setValueAtTime(0.0001, t);

          src.connect(flt);
          flt.connect(gn);
          gn.connect(this.bus);

          const span = Math.max(0.5, loopEnd - loopStart - 1.5);
          src.start(t, loopStart + Math.random() * span);

          this.rainLoopSrc = src;
          this.rainLoopFilter = flt;
          this.rainLoopGain = gn;
        }
        if (this.rainLoopFilter) {
          this.rainLoopFilter.frequency.setTargetAtTime(muffled ? 2550 : 9600, t, 0.14);
        }
        if (this.rainLoopGain) {
          this.rainLoopGain.gain.setTargetAtTime(lvl * 0.46, t, 0.12);
        }
        if (this.rainFallbackGain) {
          this.rainFallbackGain.gain.setTargetAtTime(0, t, 0.08);
        }
      } else {
        if (this.rainFallbackFilter) {
          this.rainFallbackFilter.frequency.setTargetAtTime(muffled ? 1050 : 1650, t, 0.12);
        }
        if (this.rainFallbackGain) {
          this.rainFallbackGain.gain.setTargetAtTime(lvl * 0.055, t, 0.12);
        }
      }
      return;
    }

    if (this.rainFallbackGain) {
      this.rainFallbackGain.gain.setTargetAtTime(0, t, 0.08);
    }
    if (this.rainLoopSrc && this.rainLoopGain && this.rainLoopFilter) {
      const oldSrc = this.rainLoopSrc;
      const oldFlt = this.rainLoopFilter;
      const oldGn = this.rainLoopGain;
      this.rainLoopSrc = null;
      this.rainLoopFilter = null;
      this.rainLoopGain = null;

      oldGn.gain.setTargetAtTime(0, t, 0.08);
      try {
        oldSrc.stop(t + 0.34);
      } catch {}
      oldSrc.onended = () => {
        try {
          oldSrc.disconnect();
          oldFlt.disconnect();
          oldGn.disconnect();
        } catch {}
      };
    }
  }

  /**
   * Continuous Geonosis desert sandstorm wind loop (sample-first: sandstorm_wind -> filtered rain_heavy.mp3 -> synth fallback).
   * Cleanly fades to 0 and disconnects when intensity <= 0.004.
   */
  sandstormWind(intensity: number, muffled = false) {
    if (!this) return;
    const lvl = Math.max(0, Math.min(1, intensity));
    if (!this.ctx) return;
    const c = this.ctx;
    const t = c.currentTime;
    const prefKey = this.sfxBufs.has('sandstorm_wind')
      ? 'sandstorm_wind'
      : this.sfxBufs.has('rain_heavy')
        ? 'rain_heavy'
        : null;
    const buf = prefKey ? this.sfxBufs.get(prefKey) : undefined;

    if (lvl > 0.004) {
      if (buf && prefKey) {
        if (!this.windLoopSrc || this.windLoopKey !== prefKey) {
          if (this.windLoopSrc && this.windLoopGain && this.windLoopFilter) {
            const oldSrc = this.windLoopSrc;
            const oldFlt = this.windLoopFilter;
            const oldGn = this.windLoopGain;
            oldGn.gain.setTargetAtTime(0, t, 0.06);
            try {
              oldSrc.stop(t + 0.28);
            } catch {}
            oldSrc.onended = () => {
              try {
                oldSrc.disconnect();
                oldFlt.disconnect();
                oldGn.disconnect();
              } catch {}
            };
          }
          const src = c.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          const isRainMapped = prefKey === 'rain_heavy';
          if (isRainMapped && buf.duration > 3.0) {
            src.loopStart = 0.9;
            src.loopEnd = Math.max(2.2, Math.min(40.8, buf.duration - 0.4));
          }
          src.playbackRate.value = isRainMapped ? 0.62 : 1.0;

          const flt = c.createBiquadFilter();
          flt.type = isRainMapped ? 'bandpass' : 'lowpass';
          flt.frequency.setValueAtTime(
            isRainMapped ? (muffled ? 340 : 620) : muffled ? 920 : 4800,
            t,
          );
          flt.Q.value = isRainMapped ? 1.15 : 0.65;

          const gn = c.createGain();
          gn.gain.setValueAtTime(0.0001, t);

          src.connect(flt);
          flt.connect(gn);
          gn.connect(this.bus);

          const startOff = isRainMapped ? 1.2 + Math.random() * 8.0 : 0;
          src.start(t, Math.min(Math.max(0, buf.duration - 0.5), startOff));

          this.windLoopSrc = src;
          this.windLoopFilter = flt;
          this.windLoopGain = gn;
          this.windLoopKey = prefKey;
        }
        const isRainMapped = this.windLoopKey === 'rain_heavy';
        if (this.windLoopFilter) {
          const targetFreq = isRainMapped ? (muffled ? 340 : 640) : muffled ? 920 : 4800;
          this.windLoopFilter.frequency.setTargetAtTime(targetFreq, t, 0.16);
        }
        if (this.windLoopGain) {
          const gainScale = isRainMapped ? 0.56 : 0.48;
          this.windLoopGain.gain.setTargetAtTime(lvl * gainScale, t, 0.14);
        }
        if (this.windFallbackGain) {
          this.windFallbackGain.gain.setTargetAtTime(0, t, 0.08);
        }
      } else {
        if (this.windFallbackFilter) {
          this.windFallbackFilter.frequency.setTargetAtTime(muffled ? 280 : 540, t, 0.14);
        }
        if (this.windFallbackGain) {
          this.windFallbackGain.gain.setTargetAtTime(lvl * 0.16, t, 0.14);
        }
      }
      return;
    }

    if (this.windFallbackGain) {
      this.windFallbackGain.gain.setTargetAtTime(0, t, 0.08);
    }
    if (this.windLoopSrc && this.windLoopGain && this.windLoopFilter) {
      const oldSrc = this.windLoopSrc;
      const oldFlt = this.windLoopFilter;
      const oldGn = this.windLoopGain;
      this.windLoopSrc = null;
      this.windLoopFilter = null;
      this.windLoopGain = null;
      this.windLoopKey = null;

      oldGn.gain.setTargetAtTime(0, t, 0.08);
      try {
        oldSrc.stop(t + 0.34);
      } catch {}
      oldSrc.onended = () => {
        try {
          oldSrc.disconnect();
          oldFlt.disconnect();
          oldGn.disconnect();
        } catch {}
      };
    }
  }

  /**
   * Real recorded thunder strike (`thunder_strike.mp3`) synchronized to visual lightning flashes
   * on Kamino and Escape Order 66.
   * - Close strikes (< 280 m) start at sample offset 0.468 s so the main 0.492 s thunderclap boom
   *   hits within 24 ms of the blinding visual flash.
   * - Medium strikes (280..650 m) start at 0.212 s so the sharp 0.219 s leader crack hits right on
   *   the initial flash and the main thunderclap boom slams in 280 ms later on the restrike pulse.
   * - Far strikes (>= 650 m) start at 0.195 s with warm air-absorption low-pass filtering.
   */
  thunderStrike(intensity = 0.82, strikeDist = 220) {
    if (!this || !this.ctx || !this.gate('thunderStrike', 0.32)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const lvl = Math.max(0.15, Math.min(1.15, intensity));
    const buf = this.sfxBufs.get('thunder_strike');

    if (buf) {
      // Gently duck any earlier lingering 10s thunder rumble tail so the fresh thunderclap cuts through cleanly
      for (let i = 0; i < this.activeThunderGains.length; i++) {
        const prev = this.activeThunderGains[i];
        try {
          const cur = Math.max(0.0001, prev.gain.value);
          prev.gain.cancelScheduledValues(t);
          prev.gain.setValueAtTime(cur, t);
          prev.gain.setTargetAtTime(cur * 0.45, t, 0.16);
        } catch {}
      }

      const offset = strikeDist < 280 ? 0.468 : strikeDist < 650 ? 0.212 : 0.195;
      const src = c.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.90 + Math.random() * 0.18;

      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.65;
      lp.frequency.setValueAtTime(strikeDist >= 650 ? 3200 : strikeDist >= 340 ? 7200 : 13500, t);

      const effVol = Math.min(0.98, lvl * 0.90);
      const gn = c.createGain();
      gn.gain.setValueAtTime(0.0001, t);
      gn.gain.linearRampToValueAtTime(effVol, t + 0.006);

      src.connect(lp);
      lp.connect(gn);
      gn.connect(this.bus);

      this.activeThunderGains.push(gn);
      src.onended = () => {
        const idx = this.activeThunderGains.indexOf(gn);
        if (idx >= 0) this.activeThunderGains.splice(idx, 1);
        try {
          src.disconnect();
          lp.disconnect();
          gn.disconnect();
        } catch {}
      };

      src.start(t, offset);
      this.thunderTriggerCount++;
      this.lastThunderOffset = offset;
      this.lastThunderVol = effVol;

      // Subtle low sub-bass chest thump for close strikes
      if (strikeDist < 380) {
        this.tone('sine', 66, 25, 0.18 * lvl, 0.52, undefined, 0.008);
      }
      return;
    }

    // Seamless procedural fallback if sample has not finished decoding yet
    this.thunderTriggerCount++;
    this.lastThunderOffset = 0;
    this.lastThunderVol = 0.24 * lvl;
    this.noise(this.brownBuf, 165, 44, 0.78, 0.24 * lvl, 2.1, undefined, 'lowpass', 0.04, 0, this.warmCurve);
    this.noise(this.brownBuf, 112, 36, 0.7, 0.15 * lvl, 1.75, undefined, 'lowpass', 0.18, 0.28, this.warmCurve);
  }

  /**
   * Deep atmospheric ocean-storm thunder roll synchronized with lightning strikes.
   */
  distantThunder(intensity = 0.65, strikeDist = 360) {
    this.thunderStrike(intensity, strikeDist);
  }

  /** Diagnostic snapshot for verifying decoded storm buffers, rain loop state & synchronized thunder triggers. */
  getStormAudioDebug() {
    return {
      hasRainBuf: this.sfxBufs.has('rain_heavy'),
      hasThunderBuf: this.sfxBufs.has('thunder_strike'),
      rainLoopActive: !!this.rainLoopSrc,
      rainTargetLvl: Number(this.rainTargetLvl.toFixed(3)),
      thunderTriggerCount: this.thunderTriggerCount,
      lastThunderOffset: Number(this.lastThunderOffset.toFixed(3)),
      lastThunderVol: Number(this.lastThunderVol.toFixed(3)),
    };
  }

  /**
   * Massive cinematic detonation (delegates to layered `spaceExplosion`).
   * Backward compatible with `explosion()`, `explosion(pos)`, `explosion(scale)`, and `explosion(scale, at)`.
   */
  explosion(scale?: number, at?: THREE.Vector3): void;
  explosion(pos?: THREE.Vector3): void;
  explosion(scaleOrPos: number | THREE.Vector3 = 1, at?: THREE.Vector3) {
    if (typeof scaleOrPos === 'number') {
      this.spaceExplosion(scaleOrPos, at);
    } else {
      this.spaceExplosion(1, scaleOrPos);
    }
  }

  /**
   * Classic 2005 Star Wars Battlefront tactical map-zoom loading sequence:
   * Stage 1 (Galaxy):   "beep beep beeep beep"
   * Stage 2 (Planet):   "boop boop boop"
   * Stage 3 (Location): "bee boo deet"
   * Returns a cancel function in case the player skips early.
   */
  battlefrontLoadSeq(): () => void {
    if (!this) return () => {};
    this.init();
    if (!this.ctx || this.muted) return () => {};
    const c = this.ctx;
    const t0 = c.currentTime + 0.04;
    const nodes: AudioScheduledSourceNode[] = [];

    // Shared tactical holoprojector bandpass filter for authentic 2005 console tone
    const bus = c.createBiquadFilter();
    bus.type = 'bandpass';
    bus.frequency.value = 1150;
    bus.Q.value = 0.65;
    const busGain = c.createGain();
    busGain.gain.value = 0.92;
    bus.connect(busGain);
    busGain.connect(this.bus);

    const pip = (
      delay: number,
      f0: number,
      f1: number,
      dur: number,
      vol: number,
      type: OscillatorType = 'sine',
      addHarmonic = true,
    ) => {
      const st = t0 + delay;
      const osc = c.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, st);
      if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(40, f1), st + dur);

      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, st);
      g.gain.linearRampToValueAtTime(vol, st + 0.008);
      g.gain.setValueAtTime(vol * 0.92, st + Math.max(0.012, dur - 0.018));
      g.gain.exponentialRampToValueAtTime(0.0001, st + dur);

      osc.connect(g);
      g.connect(bus);
      osc.start(st);
      osc.stop(st + dur + 0.02);
      nodes.push(osc);

      if (addHarmonic) {
        const h = c.createOscillator();
        h.type = 'triangle';
        h.frequency.setValueAtTime(f0 * 2.0, st);
        if (f1 !== f0) h.frequency.exponentialRampToValueAtTime(Math.max(80, f1 * 2.0), st + dur);
        const hg = c.createGain();
        hg.gain.setValueAtTime(0.0001, st);
        hg.gain.linearRampToValueAtTime(vol * 0.18, st + 0.008);
        hg.gain.exponentialRampToValueAtTime(0.0001, st + dur);
        h.connect(hg);
        hg.connect(bus);
        h.start(st);
        h.stop(st + dur + 0.02);
        nodes.push(h);
      }
    };

    const zoomSweep = (delay: number, f0: number, f1: number, dur: number, vol: number) => {
      if (!this.pinkBuf) return;
      const st = t0 + delay;
      const src = c.createBufferSource();
      src.buffer = this.pinkBuf;
      src.loop = true;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 3.2;
      bp.frequency.setValueAtTime(f0, st);
      bp.frequency.exponentialRampToValueAtTime(f1, st + dur);

      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, st);
      g.gain.linearRampToValueAtTime(vol, st + dur * 0.35);
      g.gain.exponentialRampToValueAtTime(0.0001, st + dur);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.bus);
      src.start(st, Math.random() * 1.2);
      src.stop(st + dur + 0.02);
      nodes.push(src);
    };

    // Stage 1 (Galaxy Map): "beep  beep  beeep  beep"
    pip(0.10, 1340, 1340, 0.068, 0.16, 'sine');
    pip(0.26, 1340, 1340, 0.068, 0.16, 'sine');
    pip(0.44, 1580, 1580, 0.195, 0.19, 'sine');
    pip(0.73, 1340, 1340, 0.082, 0.16, 'sine');
    zoomSweep(0.88, 210, 520, 0.32, 0.11);

    // Stage 2 (Planet Map): "boop  boop  boop"
    pip(1.26, 620, 595, 0.095, 0.20, 'triangle', false);
    pip(1.48, 620, 595, 0.095, 0.20, 'triangle', false);
    pip(1.70, 515, 485, 0.155, 0.22, 'triangle', false);
    zoomSweep(1.98, 280, 740, 0.32, 0.12);

    // Stage 3 (Exact Location): "bee  boo  deet"
    pip(2.38, 1220, 1190, 0.090, 0.18, 'sine');
    pip(2.51, 780, 750, 0.102, 0.19, 'triangle', false);
    pip(2.67, 1660, 1940, 0.175, 0.21, 'sine');

    return () => {
      const now = c.currentTime;
      for (const n of nodes) {
        try { n.stop(now); } catch {}
      }
      try { busGain.gain.setTargetAtTime(0.0001, now, 0.01); } catch {}
    };
  }

  /** Gritty high-voltage electric arc crackle (AM-stuttered filtered noise + jagged FM sawtooth zap). */
  lightningZap() {
    if (!this.ctx || !this.gate('zap', 0.024)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const dur = 0.072;

    // 1) High-rate amplitude-modulated electric arc noise
    const src = c.createBufferSource(); src.buffer = this.crackleBuf; src.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = 2400 + Math.random() * 1900;
    bp.Q.value = 4.0;

    const amGain = c.createGain(); amGain.gain.value = 0.55;
    const amOsc = c.createOscillator(); amOsc.type = 'square';
    amOsc.frequency.value = 52 + Math.random() * 44;
    const amDepth = c.createGain(); amDepth.gain.value = 0.45;
    amOsc.connect(amDepth); amDepth.connect(amGain.gain);

    src.connect(bp); bp.connect(amGain);
    const { end: nEnd, out: nOut } = this.env(amGain, 0.22, 0.001, dur, undefined, 0, this.crunchCurve);
    this.bindCleanup(src, nOut);
    src.start(t, Math.random()); amOsc.start(t);
    src.stop(nEnd); amOsc.stop(nEnd);

    // 2) Jagged FM sawtooth zap
    const zap = c.createOscillator(); zap.type = 'sawtooth';
    const f0 = 1250 + Math.random() * 780;
    zap.frequency.setValueAtTime(f0, t);
    zap.frequency.exponentialRampToValueAtTime(195, t + dur * 0.9);

    const jag = c.createOscillator(); jag.type = 'sawtooth';
    jag.frequency.value = 95 + Math.random() * 90;
    const jagDepth = c.createGain(); jagDepth.gain.value = 440;
    jag.connect(jagDepth); jagDepth.connect(zap.frequency);

    const { end: zEnd, out: zOut } = this.env(zap, 0.13, 0.001, dur * 0.9, undefined, 0, this.crunchCurve);
    this.bindCleanup(zap, zOut);
    zap.start(t); jag.start(t);
    zap.stop(zEnd); jag.stop(zEnd);
  }

  /** Sky-splitting Force Lightning bolt + jagged arc cascade + rolling thunderclap rumble! */
  lightningStrike() {
    if (!this.ctx || !this.gate('strike', 0.04)) return;
    if (this.playSampleFirst(['force_lightning'], 0.72, 1.0)) return;
    if (
      this.playSampleFirst(['thunder_strike'], 0.74, 1.12, undefined, 120, {
        offset: 0.468,
        duration: 1.45,
        fadeOut: 0.45,
      })
    ) {
      this.noise(this.crackleBuf, 3600, 1100, 2.2, 0.26, 0.28, undefined, 'bandpass', 0.002, 0, this.crunchCurve);
      return;
    }
    const c = this.ctx;
    const t = c.currentTime;

    // 1) Blinding high-voltage arc snap + AM-modulated plasma crackle cascade
    this.noise(this.whiteBuf, 2800, 1200, 1.1, 0.52, 0.05, undefined, 'highpass', 0.001, 0, this.crunchCurve);

    const arc = c.createBufferSource(); arc.buffer = this.crackleBuf; arc.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2.6;
    bp.frequency.setValueAtTime(3800, t);
    bp.frequency.exponentialRampToValueAtTime(920, t + 0.34);
    const am = c.createGain(); am.gain.value = 0.65;
    const amOsc = c.createOscillator(); amOsc.type = 'square'; amOsc.frequency.value = 64;
    const amD = c.createGain(); amD.gain.value = 0.35;
    amOsc.connect(amD); amD.connect(am.gain);
    arc.connect(bp); bp.connect(am);
    const { end: aEnd, out: aOut } = this.env(am, 0.5, 0.002, 0.34, undefined, 0, this.crunchCurve);
    this.bindCleanup(arc, aOut);
    arc.start(t, Math.random()); amOsc.start(t);
    arc.stop(aEnd); amOsc.stop(aEnd);

    // 2) Jagged FM sawtooth thunderbolt tear
    const bolt = c.createOscillator(); bolt.type = 'sawtooth';
    bolt.frequency.setValueAtTime(1750, t);
    bolt.frequency.exponentialRampToValueAtTime(56, t + 0.38);
    const mod = c.createOscillator(); mod.type = 'sawtooth'; mod.frequency.value = 82;
    const modG = c.createGain(); modG.gain.value = 520;
    mod.connect(modG); modG.connect(bolt.frequency);
    const { end: bEnd, out: bOut } = this.env(bolt, 0.3, 0.002, 0.38, undefined, 0, this.crunchCurve);
    this.bindCleanup(bolt, bOut);
    bolt.start(t); mod.start(t);
    bolt.stop(bEnd); mod.stop(bEnd);

    // 3) Sub-bass thunderclap shockwave + rolling multi-wave brown-noise thunder rumble
    this.tone('sine', 105, 25, 0.64, 0.74, undefined, 0.003);
    this.noise(this.brownBuf, 440, 80, 1.3, 0.74, 1.15, undefined, 'lowpass', 0.008, 0, this.plasmaCurve);
    this.noise(this.brownBuf, 280, 68, 1.1, 0.42, 0.95, undefined, 'lowpass', 0.09, 0.085, this.warmCurve);
  }

  // =========================================================================
  // 3. FORCE POWERS, VEHICLES & SKATEBOARD UPGRADES
  // =========================================================================

  /** Deep resonant telekinetic shockwave whoosh-thump (sample-first: force_push -> exp_shockwave -> synth fallback). */
  forcePush() {
    if (!this.ctx || !this.gate('forcePush', 0.04)) return;
    if (this.playSampleFirst(['force_push'], 0.62, 1.0)) return;
    if (
      this.playSampleFirst(['exp_shockwave'], 0.48, 1.32, undefined, 55, {
        filterType: 'lowpass',
        filterFreq: 960,
        duration: 0.52,
        fadeOut: 0.22,
      })
    ) {
      return;
    }
    const c = this.ctx;
    const t = c.currentTime;

    // Deep chest kinetic sub-thump (130 -> 38 Hz)
    this.tone('sine', 130, 38, 0.58, 0.42, undefined, 0.004);
    this.tone('triangle', 156, 44, 0.3, 0.36, undefined, 0.006, 0, this.plasmaCurve);

    // Sweeping resonant hollow telekinetic wind surge
    const wind = c.createBufferSource(); wind.buffer = this.brownBuf; wind.loop = true;
    const hollow = c.createBiquadFilter(); hollow.type = 'bandpass'; hollow.Q.value = 3.1;
    hollow.frequency.setValueAtTime(150, t);
    hollow.frequency.exponentialRampToValueAtTime(640, t + 0.09);
    hollow.frequency.exponentialRampToValueAtTime(105, t + 0.44);
    wind.connect(hollow);
    const { end, out } = this.env(hollow, 0.52, 0.012, 0.43, undefined, 0, this.plasmaCurve);
    this.bindCleanup(wind, out);
    wind.start(t, Math.random()); wind.stop(end);

    this.noise(this.pinkBuf, 520, 140, 0.9, 0.28, 0.34, undefined, 'lowpass', 0.01);
    this.noise(this.crackleBuf, 2600, 920, 2.4, 0.18, 0.16, undefined, 'bandpass', 0.003, 0.01, this.plasmaCurve);
  }

  /** Reverse telekinetic vacuum whoosh + low harmonic tug for Force Pull. */
  forcePull() {
    if (!this.ctx || !this.gate('forcePull', 0.06)) return;
    this.tone('sine', 42, 128, 0.44, 0.34, undefined, 0.025, 0, this.warmCurve);
    this.noise(this.brownBuf, 140, 680, 2.6, 0.42, 0.36, undefined, 'bandpass', 0.03, 0, this.plasmaCurve);
    this.noise(this.crackleBuf, 1100, 2800, 2.4, 0.16, 0.18, undefined, 'bandpass', 0.02, 0.06);
  }

  /** Ominous low-frequency throbbing telekinetic drone (48 Hz + pulsing resonant filter). */
  forceGripHum() {
    if (!this.ctx || !this.gate('grip', 0.08)) return;
    const c = this.ctx;
    const t = c.currentTime;
    const dur = 0.36;

    const o1 = c.createOscillator(); o1.type = 'sawtooth';
    const o2 = c.createOscillator(); o2.type = 'triangle';
    o1.frequency.setValueAtTime(48, t);
    o1.frequency.exponentialRampToValueAtTime(51.5, t + dur * 0.45);
    o1.frequency.exponentialRampToValueAtTime(46.5, t + dur);

    o2.frequency.setValueAtTime(96.8, t);
    o2.frequency.exponentialRampToValueAtTime(103, t + dur * 0.45);
    o2.frequency.exponentialRampToValueAtTime(93, t + dur);

    const pulseF = c.createBiquadFilter(); pulseF.type = 'bandpass'; pulseF.Q.value = 3.8;
    pulseF.frequency.setValueAtTime(105, t);
    pulseF.frequency.exponentialRampToValueAtTime(285, t + dur * 0.45);
    pulseF.frequency.exponentialRampToValueAtTime(98, t + dur);

    const g2 = c.createGain(); g2.gain.value = 0.45;
    o1.connect(pulseF);
    o2.connect(g2); g2.connect(pulseF);
    const { end, out } = this.env(pulseF, 0.26, 0.075, dur - 0.05, undefined, 0, this.plasmaCurve);
    this.bindCleanup(o1, out);
    o1.start(t); o2.start(t);
    o1.stop(end); o2.stop(end);

    // Deep 48 Hz sub foundation + eerie dark-air shimmer
    this.tone('sine', 48, 46, 0.22, dur, undefined, 0.07);
    this.noise(this.pinkBuf, 440, 210, 3.6, 0.09, dur * 0.85, undefined, 'bandpass', 0.07);
  }

  repairPulse() {
    if (!this.ctx) return;
    this.tone('sine', 520, 920, 0.08, 0.085, undefined, 0.004);
    this.noise(this.crackleBuf, 2600, 1800, 3.2, 0.08, 0.055, undefined, 'bandpass', 0.002);
  }

  /** Urgent Podracer turbine overheat warning beep / cockpit klaxon escalating before 100% meltdown. */
  podOverheatWarning(urgency: number) {
    if (!this.ctx || !this.gate('podOverheat', 0.11)) return;
    const u = Math.max(0, Math.min(1, urgency));
    if (
      this.playSampleFirst(['target_lock'], 0.24 + u * 0.14, 1.05 + u * 0.32, undefined, 55, {
        duration: 0.12,
        fadeOut: 0.04,
        pitchJitter: 0.01,
      })
    ) {
      return;
    }
    const f1 = 880 + u * 440;
    const f2 = 660 + u * 310;
    const gain = 0.11 + u * 0.09;
    this.tone('sawtooth', f1, f1 * 1.03, gain * 0.65, 0.068, undefined, 0.003);
    this.tone('square', f2, f2 * 0.96, gain * 0.45, 0.064, undefined, 0.003, 0.065);
  }

  speedForce(intensity: number) {
    if (!this.ctx || !this.flashGain || !this.flashOscGain) return;
    const lvl = Math.max(0, Math.min(1, intensity));
    const key = lvl <= 0.001 ? '0' : String(Math.round(lvl * 200));
    if (key === this.lastSpeedForceState) return;
    this.lastSpeedForceState = key;
    const t = this.ctx.currentTime;
    this.flashFilter.frequency.setTargetAtTime(320 + lvl * 1050, t, 0.065);
    this.flashGain.gain.setTargetAtTime(lvl * 0.18, t, 0.065);
    this.flashOsc.frequency.setTargetAtTime(138 + lvl * 225, t, 0.065);
    this.flashOsc2.frequency.setTargetAtTime(141.5 + lvl * 231, t, 0.065);
    this.flashOscGain.gain.setTargetAtTime(lvl * 0.06, t, 0.065);
  }

  /** Grittier V8 GT3 exhaust growl with cross-plane harmonics & throttle overdrive. */
  engine(on: boolean, rpm: number, throttle: number) {
    if (!this.ctx || !this.engineOsc1 || !this.engineOsc2 || !this.engineOsc3 || !this.engineSub) return;
    const thr = Math.max(0, Math.min(1, throttle));
    const key = !on ? 'off' : `${Math.round(rpm * 0.1)}|${Math.round(thr * 200)}`;
    if (key === this.lastEngineState) return;
    this.lastEngineState = key;
    const t = this.ctx.currentTime;
    const f = 32 + (Math.max(0, rpm) / 60) * 1.42;

    this.engineSub.frequency.setTargetAtTime(f * 0.5, t, 0.032);     // deep V8 burble
    this.engineOsc1.frequency.setTargetAtTime(f, t, 0.032);          // primary firing order
    this.engineOsc2.frequency.setTargetAtTime(f * 1.503, t, 0.032);  // snarling V8 cross-plane fifth
    this.engineOsc3.frequency.setTargetAtTime(f * 2.005, t, 0.032);  // high-RPM mechanical wail

    this.engineDrive.gain.setTargetAtTime(0.65 + thr * 0.95 + Math.min(0.4, rpm / 18000), t, 0.045);
    this.engineNoiseGain.gain.setTargetAtTime(0.08 + thr * 0.16, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(280 + thr * 1450 + rpm * 0.11, t, 0.055);
    this.engineGain.gain.setTargetAtTime(on ? 0.075 + thr * 0.085 : 0, t, 0.07);
  }

  /** Loud, punchy GT3 overrun exhaust crack-pop backfire! */
  backfire() {
    if (!this.ctx || !this.gate('backfire', 0.04)) return;
    // Sharp unburned-fuel detonation crack
    this.noise(this.crackleBuf, 1450, 380, 1.5, 0.52, 0.062, undefined, 'bandpass', 0.001, 0, this.crunchCurve);
    this.noise(this.brownBuf, 520, 140, 1.2, 0.5, 0.11, undefined, 'lowpass', 0.002, 0, this.plasmaCurve);
    // Hollow twin-pipe resonance thump
    this.tone('triangle', 185, 46, 0.42, 0.1, undefined, 0.001, 0, this.plasmaCurve);

    // Secondary overrun burble pop 48ms later
    this.noise(this.brownBuf, 440, 130, 1.3, 0.26, 0.075, undefined, 'lowpass', 0.002, 0.048, this.plasmaCurve);
    this.tone('triangle', 150, 44, 0.2, 0.07, undefined, 0.001, 0.048);
  }

  private startShipLoop(key: string, buf: AudioBuffer) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t = c.currentTime;

    // Crossfade out and clean up any previous starfighter engine loop
    if (this.shipLoopSrc && this.shipLoopGain) {
      const oldSrc = this.shipLoopSrc;
      const oldGain = this.shipLoopGain;
      oldGain.gain.setTargetAtTime(0, t, 0.05);
      try {
        oldSrc.stop(t + 0.25);
      } catch {}
      oldSrc.onended = () => {
        try {
          oldSrc.disconnect();
          oldGain.disconnect();
        } catch {}
      };
    }

    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    src.connect(g);
    g.connect(this.bus);
    src.start(t);

    this.shipLoopSrc = src;
    this.shipLoopGain = g;
    this.shipLoopKey = key;
  }

  /**
   * Deeper dual-ion turbine roar + heavy boost afterburner rumble (uses real FotG engine loop when decoded).
   * `gravityClimb` in [-1, 1] modulates engine strain pitch when climbing/diving under planetary gravity
   * (0 in zero-G orbital space so pitch stays purely speed/boost-driven).
   */
  shipEngine(on: boolean, speed: number, boosting: boolean, variant?: string, gravityClimb = 0) {
    if (!this || !this.ctx || !this.boostGain || !this.turbineGain) return;
    const spd = Math.max(0, speed);
    const normSpd = Math.min(1, spd / 215);
    const gClimb = Math.max(-1, Math.min(1, gravityClimb));
    const v = (variant ?? '').toLowerCase();
    const engHint = !on ? 'off' : v === 'laat' ? 'laat' : v;
    const hasBufNow = on && (
      v === 'laat'
        ? this.sfxBufs.has('eng_laat') || this.sfxBufs.has('eng_lambda')
        : this.sfxBufs.has(
            v.startsWith('tie')
              ? 'eng_tie'
              : v.includes('vulture') || v.includes('tridroid') || v.includes('hyena') || v.includes('nantex')
                ? 'eng_vulture'
                : v === 'speeder_bike'
                  ? (this.sfxBufs.has('speeder_bike') ? 'speeder_bike' : 'eng_n1')
                  : v === 'n1'
                    ? 'eng_n1'
                    : v === 'yt1300' || v === 'ravenclaw'
                      ? 'eng_falcon'
                      : v === 'lambda' || v === 'cis_shuttle'
                        ? 'eng_lambda'
                        : 'eng_xwing',
          )
    );
    const key = !on
      ? 'off'
      : `${engHint}|${boosting ? 1 : 0}|${Math.round(normSpd * 200)}|${Math.round(gClimb * 100)}|${hasBufNow ? 1 : 0}`;
    const needStartLoop = on && hasBufNow && !this.shipLoopSrc;
    if (!needStartLoop && key === this.lastShipEngineState) return;
    this.lastShipEngineState = key;
    const t = this.ctx.currentTime;
    // Climbing nose-up under gravity raises turbine strain; diving dips smoothly
    const gravPitchDelta = gClimb >= 0 ? gClimb * 0.115 : gClimb * 0.068;
    // Dedicated Republic LAAT/i Gunship twin-repulsor engine: sample-first (eng_laat -> eng_lambda pitched low)
    if (v === 'laat') {
      const laatKey = this.sfxBufs.has('eng_laat')
        ? 'eng_laat'
        : this.sfxBufs.has('eng_lambda')
          ? 'eng_lambda'
          : null;
      const laatBuf = laatKey ? this.sfxBufs.get(laatKey) : undefined;
      if (on && laatBuf && laatKey) {
        if (!this.shipLoopSrc || this.shipLoopKey !== laatKey) {
          this.startShipLoop(laatKey, laatBuf);
        }
        if (this.shipLoopSrc && this.shipLoopGain) {
          const baseRate = laatKey === 'eng_laat' ? 0.94 : 0.68;
          const rate = Math.max(0.45, baseRate + normSpd * 0.24 + (boosting ? 0.16 : 0) + gravPitchDelta * 0.6);
          this.shipLoopSrc.playbackRate.setTargetAtTime(rate, t, 0.09);
          this.shipLoopGain.gain.setTargetAtTime(0.28 + normSpd * 0.18 + (boosting ? 0.10 : 0), t, 0.1);
        }
        // Subtle heavy sub-repulsor thrum under real sample
        this.boostFilter.frequency.setTargetAtTime(boosting ? 260 : 140 + normSpd * 90, t, 0.09);
        this.boostGain.gain.setTargetAtTime(0.055 + normSpd * 0.045 + (boosting ? 0.05 : 0), t, 0.09);
        this.turbineGain.gain.setTargetAtTime(0.012 + normSpd * 0.014, t, 0.09);
        const repBase = (58 + normSpd * 34) * (1 + gravPitchDelta * 0.6);
        this.turbineOsc1.frequency.setTargetAtTime(repBase, t, 0.09);
        this.turbineOsc2.frequency.setTargetAtTime(repBase * 2.01, t, 0.09);
        return;
      }
      if (this.shipLoopGain) {
        this.shipLoopGain.gain.setTargetAtTime(0, t, 0.09);
      }
      const rumbleLvl = on ? 0.14 + normSpd * 0.11 + (boosting ? 0.12 : 0) : 0;
      this.boostFilter.frequency.setTargetAtTime(boosting ? 340 : 155 + normSpd * 140, t, 0.09);
      this.boostGain.gain.setTargetAtTime(rumbleLvl, t, 0.09);
      const repBase = (56 + normSpd * 44 + (boosting ? 28 : 0)) * (1 + gravPitchDelta * 0.75);
      this.turbineOsc1.frequency.setTargetAtTime(repBase, t, 0.09);
      this.turbineOsc2.frequency.setTargetAtTime(repBase * 2.012, t, 0.09);
      this.turbineFilter.frequency.setTargetAtTime(210 + normSpd * 260 + (boosting ? 170 : 0), t, 0.1);
      this.turbineGain.gain.setTargetAtTime(on ? 0.072 + normSpd * 0.052 + (boosting ? 0.045 : 0) : 0, t, 0.09);
      return;
    }
    const engKey = v.startsWith('tie')
      ? 'eng_tie'
      : v.includes('vulture') || v.includes('tridroid') || v.includes('hyena') || v.includes('nantex')
        ? 'eng_vulture'
        : v === 'speeder_bike'
          ? (this.sfxBufs.has('speeder_bike') ? 'speeder_bike' : 'eng_n1')
          : v === 'n1'
            ? 'eng_n1'
            : v === 'yt1300' || v === 'ravenclaw'
              ? 'eng_falcon'
              : v === 'lambda' || v === 'cis_shuttle'
                ? 'eng_lambda'
                : 'eng_xwing';
    const engBuf = this.sfxBufs.get(engKey);

    if (on && engBuf) {
      if (!this.shipLoopSrc || this.shipLoopKey !== engKey) {
        this.startShipLoop(engKey, engBuf);
      }
      if (this.shipLoopSrc && this.shipLoopGain) {
        const rate = Math.max(0.58, 0.80 + Math.min(0.64, spd / 320) + (boosting ? 0.24 : 0) + gravPitchDelta);
        this.shipLoopSrc.playbackRate.setTargetAtTime(rate, t, 0.09);
        const loopVol = 0.24 + normSpd * 0.19 + (boosting ? 0.12 : 0) + Math.max(0, gClimb) * 0.035;
        this.shipLoopGain.gain.setTargetAtTime(loopVol, t, 0.1);
      }
      // Subtle harmonic turbine undertone + boost sub-rumble for extra punch under the real sample
      const isTie = v.startsWith('tie');
      this.turbineGain.gain.setTargetAtTime(
        (isTie ? 0.006 + normSpd * 0.008 : 0.008 + normSpd * 0.012) + (boosting ? 0.016 : 0),
        t,
        0.09,
      );
      const underBase = (98 + normSpd * 135 + (boosting ? 60 : 0)) * (1 + gravPitchDelta * 0.8);
      this.turbineOsc1.frequency.setTargetAtTime(underBase, t, 0.09);
      this.turbineOsc2.frequency.setTargetAtTime(underBase * (isTie ? 1.5 : 1.515), t, 0.09);
      this.turbineFilter.frequency.setTargetAtTime(310 + normSpd * 480 + (boosting ? 280 : 0), t, 0.1);
      this.boostFilter.frequency.setTargetAtTime(boosting ? 350 : 175, t, 0.1);
      this.boostGain.gain.setTargetAtTime(boosting ? 0.068 : 0.016 + normSpd * 0.018, t, 0.1);
      return;
    }

    // Smoothly fade out real engine sample loop when off or falling back
    if (this.shipLoopGain) {
      this.shipLoopGain.gain.setTargetAtTime(0, t, 0.09);
    }

    const rumbleLvl = on ? 0.075 + Math.min(0.13, spd / 1200) + (boosting ? 0.14 : 0) : 0;
    this.boostFilter.frequency.setTargetAtTime(boosting ? 580 : 210 + normSpd * 260, t, 0.1);
    this.boostGain.gain.setTargetAtTime(rumbleLvl, t, 0.09);

    // Twin-ion turbine scream harmonic layer
    const turbBase = (96 + normSpd * 140 + (boosting ? 62 : 0)) * (1 + gravPitchDelta * 0.9);
    this.turbineOsc1.frequency.setTargetAtTime(turbBase, t, 0.09);
    this.turbineOsc2.frequency.setTargetAtTime(turbBase * 1.515, t, 0.09);
    this.turbineFilter.frequency.setTargetAtTime(320 + normSpd * 520 + (boosting ? 280 : 0), t, 0.1);
    this.turbineGain.gain.setTargetAtTime(on ? 0.032 + normSpd * 0.044 + (boosting ? 0.04 : 0) : 0, t, 0.09);
  }

  /**
   * Rhythmic wavy TIE-fighter spin-out shriek: engine pitch oscillates upward in smooth waves
   * synchronized to the tumbling rotation frequency (~1.0-1.6 Hz).
   */
  tieSpinOutShriek(spinRadPerSec = 7.2, dur = 1.65) {
    if (!this.ctx || !this.gate('tie_spin_shriek', 0.22)) return;
    const t = this.ctx.currentTime;
    const spinHz = Math.max(0.85, Math.min(2.6, Math.abs(spinRadPerSec) / (Math.PI * 2)));
    const len = Math.max(0.85, Math.min(2.6, dur));
    const tieBuf = this.sfxBufs.get('eng_tie');

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(0.24, t + 0.06);
    env.gain.setValueAtTime(0.22, t + len * 0.68);
    env.gain.exponentialRampToValueAtTime(0.001, t + len);
    env.connect(this.bus);

    // LFO pulsing pitch slightly higher in rhythm with each spin revolution
    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(spinHz, t);
    lfo.frequency.linearRampToValueAtTime(spinHz * 1.18, t + len);

    if (tieBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = tieBuf;
      src.loop = true;
      src.playbackRate.setValueAtTime(1.18, t);
      src.playbackRate.linearRampToValueAtTime(1.36, t + len * 0.85);
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.setValueAtTime(0.18, t);
      lfo.connect(lfoGain).connect(src.playbackRate);

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1150, t);
      bp.Q.setValueAtTime(1.4, t);
      src.connect(bp).connect(env);
      src.start(t);
      src.stop(t + len + 0.04);
    } else {
      const o1 = this.ctx.createOscillator();
      const o2 = this.ctx.createOscillator();
      o1.type = 'sawtooth';
      o2.type = 'sawtooth';
      o1.frequency.setValueAtTime(410, t);
      o1.frequency.linearRampToValueAtTime(485, t + len);
      o2.frequency.setValueAtTime(618, t);
      o2.frequency.linearRampToValueAtTime(730, t + len);
      const lfoG1 = this.ctx.createGain();
      const lfoG2 = this.ctx.createGain();
      lfoG1.gain.setValueAtTime(68, t);
      lfoG2.gain.setValueAtTime(102, t);
      lfo.connect(lfoG1).connect(o1.frequency);
      lfo.connect(lfoG2).connect(o2.frequency);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1080, t);
      bp.Q.setValueAtTime(2.6, t);
      o1.connect(bp);
      o2.connect(bp);
      bp.connect(env);
      o1.start(t);
      o2.start(t);
      o1.stop(t + len + 0.04);
      o2.stop(t + len + 0.04);
    }
    lfo.start(t);
    lfo.stop(t + len + 0.04);
  }

  /** No-op legacy hook kept for API compatibility (end-of-game fanfare removed). */
  battleEndFanfare(_outcome: 'victory' | 'defeat' = 'victory') {}

  // ---- Skateboard Soundscape ----

  /** Crisp 7-ply maple tail snap on concrete! */
  pop() {
    if (!this.ctx || !this.gate('pop', 0.03)) return;
    // Sharp concrete tail strike click
    this.noise(this.whiteBuf, 2500, 1300, 1.8, 0.36, 0.024, undefined, 'bandpass', 0.001, 0, this.plasmaCurve);
    // Woody 7-ply maple deck modal resonances
    this.tone('triangle', 435, 148, 0.36, 0.062, undefined, 0.001, 0, this.warmCurve);
    this.tone('sine', 780, 295, 0.18, 0.042, undefined, 0.001);
    // Low tail-on-asphalt punch
    this.tone('sine', 142, 56, 0.28, 0.052, undefined, 0.001);
    this.noise(this.pinkBuf, 1180, 620, 1.6, 0.32, 0.048, undefined, 'bandpass', 0.001);
  }

  /** Alias for `pop()` -- crisp woody maple tail snap. */
  skatePop() {
    this.pop();
  }

  /** Sneaker-on-griptape mid-air wood catch. */
  catchBoard() {
    if (!this.ctx) return;
    this.tone('triangle', 215, 86, 0.26, 0.05, undefined, 0.002);
    this.noise(this.pinkBuf, 1420, 760, 1.5, 0.24, 0.042, undefined, 'bandpass', 0.001);
  }

  /** Realistic 4-wheel urethane slap + truck compression on concrete! */
  land() {
    if (!this.ctx || !this.gate('land', 0.03)) return;
    // Front/main 4-wheel urethane slap + concrete thud
    this.tone('sine', 124, 42, 0.4, 0.1, undefined, 0.002);
    this.tone('triangle', 275, 96, 0.24, 0.065, undefined, 0.002, 0, this.warmCurve);
    this.noise(this.brownBuf, 460, 160, 1.0, 0.38, 0.095, undefined, 'lowpass', 0.002, 0, this.warmCurve);
    // Staggered rear-axle wheel slap + subtle metal truck clack (+14 ms)
    this.noise(this.pinkBuf, 980, 420, 1.5, 0.26, 0.055, undefined, 'bandpass', 0.001, 0.014, this.warmCurve);
    this.tone('triangle', 620, 210, 0.12, 0.038, undefined, 0.001, 0.014);
  }

  /** Alias for `land()` -- realistic 4-wheel slap on concrete. */
  skateLand() {
    this.land();
  }

  bail() {
    if (!this.ctx) return;
    this.tone('sine', 110, 34, 0.42, 0.24, undefined, 0.003);
    this.noise(this.brownBuf, 440, 120, 0.8, 0.48, 0.32, undefined, 'lowpass', 0.004, 0, this.plasmaCurve);
    this.tone('triangle', 360, 125, 0.18, 0.09, undefined, 0.002, 0.04);
  }

  /** Sample-accurate front-and-rear axle concrete expansion-joint click ("ka-thunk"). */
  private sidewalkTick(speed: number) {
    if (!this.ctx) return;
    const v = Math.min(0.16, speed * 0.015);
    const axleDelay = Math.max(0.024, Math.min(0.09, 0.52 / Math.max(2, speed)));

    // Front wheels hit seam
    this.tone('triangle', 175, 74, v, 0.032, undefined, 0.001);
    this.noise(this.pinkBuf, 1450, 720, 2.0, v * 0.7, 0.018, undefined, 'bandpass', 0.001);
    // Rear wheels hit seam
    this.tone('triangle', 158, 68, v * 0.82, 0.03, undefined, 0.001, axleDelay);
    this.noise(this.pinkBuf, 1320, 660, 2.0, v * 0.58, 0.018, undefined, 'bandpass', 0.001, axleDelay);
  }

  /** Metallic steel-truck-on-coping scrape + automatic lock-in clank. */
  grind(on: boolean) {
    if (!this.ctx || !this.grindGain) return;
    const t = this.ctx.currentTime;
    if (on && !this.wasGrinding) {
      // Crisp steel truck lock-in clank on rail/coping
      this.tone('triangle', 980, 360, 0.22, 0.075, undefined, 0.001, 0, this.plasmaCurve);
      this.tone('sine', 1920, 840, 0.12, 0.065, undefined, 0.001);
      this.noise(this.crackleBuf, 2400, 1200, 2.5, 0.22, 0.05, undefined, 'bandpass', 0.001, 0, this.crunchCurve);
    }
    this.wasGrinding = on;
    if (on) {
      const jitter = 1 + (Math.random() - 0.5) * 0.08;
      this.grindFilter.frequency.setTargetAtTime(1280 * jitter, t, 0.05);
      this.grindFilter2.frequency.setTargetAtTime(2620 * jitter, t, 0.05);
    }
    this.grindGain.gain.setTargetAtTime(on ? 0.175 : 0, t, 0.03);
  }

  /** Authentic gritty urethane-on-concrete wheel rumble + rhythmic pavement seam clicks. */
  skateRoll(speed: number, grounded: boolean, dt = 1 / 60) {
    if (!this.ctx || !this.rollGain) return;
    const t = this.ctx.currentTime;
    const lvl = grounded && speed > 0.35 ? Math.min(0.155, speed * 0.013) : 0;
    this.rollFilter.frequency.setTargetAtTime(135 + speed * 24, t, 0.065);
    this.rollGritFilter.frequency.setTargetAtTime(640 + speed * 58, t, 0.065);
    this.rollGain.gain.setTargetAtTime(lvl, t, 0.065);
    if (grounded && speed > 1.5) {
      this.rollClickDist += speed * dt;
      if (this.rollClickDist >= 4.2) {
        this.rollClickDist = 0;
        this.sidewalkTick(speed);
      }
    }
  }

  powerslide(intensity: number) {
    if (!this.ctx || !this.slideGain) return;
    const t = this.ctx.currentTime;
    const lvl = Math.max(0, Math.min(1, intensity));
    this.slideFilter.frequency.setTargetAtTime(820 + lvl * 340, t, 0.05);
    this.slideGain.gain.setTargetAtTime(lvl * 0.17, t, 0.045);
  }

  // =========================================================================
  // 4. ENVIRONMENTAL & COVER IMPACT DETAILS (ADDITIVE)
  // =========================================================================

  /** Subtle sizzling molten plasma hiss when a saber blade grazes ground or walls. */
  scorchTick(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('scorch', 0.055)) return;
    this.noise(this.crackleBuf, 3100, 1350, 2.6, 0.15, 0.085, at, 'bandpass', 0.003, 0, this.plasmaCurve);
    this.tone('sawtooth', 195, 112, 0.085, 0.075, at, 0.004, 0, this.plasmaCurve);
  }

  /** Gritty metallic/concrete thud + ricochet spark when a bolt or Force wave slams into cover. */
  coverBlock(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('cover', 0.025)) return;
    if (
      this.playSampleFirst(['shield_hit'], 0.30, 0.68, at, 36, {
        filterType: 'lowpass',
        filterFreq: 1150,
        duration: 0.18,
        fadeOut: 0.08,
      })
    ) {
      return;
    }
    // Heavy concrete/armor barrier thud
    this.tone('sine', 148, 44, 0.36, 0.14, at, 0.002);
    // Gritty stone/metal spall crunch
    this.noise(this.brownBuf, 760, 220, 1.2, 0.34, 0.12, at, 'lowpass', 0.002, 0, this.crunchCurve);
    // Ricochet spark ping
    this.tone('triangle', 2150, 680, 0.14, 0.09, at, 0.001, 0, this.plasmaCurve);
    this.noise(this.crackleBuf, 2800, 1400, 2.8, 0.22, 0.075, at, 'bandpass', 0.001, 0, this.crunchCurve);
  }

  // =========================================================================
  // 5. REPUBLIC COMMANDO: GEONOSIS HIVE FPS SFX (SAMPLE-FIRST)
  // =========================================================================

  /** Punchy DC-17m tactical carbine: sample-first (dc17m_blaster -> stormtrooper_blaster -> blaster2/1) with synth fallback. */
  rcBlaster(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate(at ? 'rc_blaster_ai' : 'rc_blaster', 0.045)) return;
    if (at) {
      const candidates =
        Math.random() < 0.72
          ? ['dc17m_blaster', 'stormtrooper_blaster', 'blaster2', 'blaster1']
          : ['dc17m_blaster', 'blaster2', 'stormtrooper_blaster', 'blaster1'];
      if (
        this.playSampleFirst(candidates, 0.30, 0.90 + Math.random() * 0.12, at, 46, {
          filterType: 'lowpass',
          filterFreq: 4800,
          duration: 0.34,
          fadeOut: 0.10,
        })
      ) {
        return;
      }
    } else {
      if (
        this.playSampleFirst(
          ['dc17m_blaster', 'stormtrooper_blaster', 'blaster2', 'blaster1'],
          0.42,
          1.02 + (Math.random() - 0.5) * 0.08,
          undefined,
          46,
          {
            filterType: 'lowpass',
            filterFreq: 5800,
            duration: 0.34,
            fadeOut: 0.10,
          },
        )
      ) {
        // Tight DC-17m receiver punch underneath the crisp blaster rifle transient
        this.tone('triangle', 165, 58, 0.16, 0.052, undefined, 0.001, 0, this.warmCurve);
        return;
      }
    }
    const gainScale = at ? 0.65 : 1.0;
    const p = 0.95 + Math.random() * 0.10;
    this.noise(this.whiteBuf, 5400, 2400, 1.6, 0.28 * gainScale, 0.008, at, 'highpass', 0.0005, 0, this.crunchCurve, 42);
    this.tone('sawtooth', 920 * p, 155 * p, 0.28 * gainScale, 0.088, at, 0.001, 0, this.plasmaCurve, 42);
    this.tone('triangle', 240 * p, 64, 0.30 * gainScale, 0.075, at, 0.001, 0, this.warmCurve, 42);
    this.tone('sine', 102 * p, 56, 0.26 * gainScale, 0.060, at, 0.0008, 0, undefined, 42);
    this.noise(this.whiteBuf, 2850, 960, 2.1, 0.24 * gainScale, 0.052, at, 'bandpass', 0.001, 0, this.crunchCurve, 42);
  }

  /** High-energy DC-17m precision sniper: sample-first (dc17m_sniper -> turbolaser/atat_laser/stormtrooper_blaster) with synth fallback. */
  rcSniper() {
    if (!this.ctx || !this.gate('rc_sniper', 0.18)) return;
    if (this.playSampleFirst(['dc17m_sniper'], 0.64, 1.0)) return;
    if (
      this.playSampleFirst(['turbolaser', 'atat_laser', 'stormtrooper_blaster'], 0.50, 0.86 + Math.random() * 0.08, undefined, 60, {
        filterType: 'lowpass',
        filterFreq: 4400,
        duration: 0.44,
        fadeOut: 0.14,
      })
    ) {
      this.tone('sawtooth', 1650, 195, 0.16, 0.14, undefined, 0.001, 0, this.crunchCurve);
      this.tone('sine', 120, 36, 0.30, 0.18, undefined, 0.0015);
      return;
    }
    this.noise(this.whiteBuf, 6200, 2200, 1.4, 0.44, 0.012, undefined, 'highpass', 0.0005, 0, this.crunchCurve);
    this.tone('sawtooth', 2280, 185, 0.36, 0.24, undefined, 0.001, 0, this.crunchCurve);
    this.tone('sine', 128, 34, 0.46, 0.22, undefined, 0.0015);
    this.tone('triangle', 3450, 980, 0.20, 0.26, undefined, 0.0015, 0.012, this.plasmaCurve);
    this.noise(this.crackleBuf, 3800, 720, 2.4, 0.40, 0.20, undefined, 'bandpass', 0.001, 0, this.crunchCurve);
  }

  /** Heavy DC-17m anti-armor launcher: sample-first (dc17m_anti_armor -> seismic_drop + torpedo) with synth fallback. */
  rcAntiArmor() {
    if (!this.ctx || !this.gate('rc_aa', 0.25)) return;
    if (this.playSampleFirst(['dc17m_anti_armor'], 0.68, 1.0)) return;
    const p1 = this.playSampleFirst(['seismic_drop'], 0.54, 0.88);
    const p2 = this.playSampleFirst(['torpedo'], 0.44, 0.78, undefined, 60, {
      filterType: 'lowpass',
      filterFreq: 1450,
      duration: 0.44,
      fadeOut: 0.18,
    });
    if (p1 || p2) return;
    this.tone('sine', 178, 34, 0.56, 0.28, undefined, 0.0015, 0, this.warmCurve);
    this.tone('triangle', 390, 92, 0.34, 0.17, undefined, 0.0015, 0, this.plasmaCurve);
    this.tone('sine', 620, 240, 0.18, 0.09, undefined, 0.001, 0.006);
    this.noise(this.brownBuf, 580, 130, 1.3, 0.46, 0.26, undefined, 'lowpass', 0.002, 0, this.plasmaCurve);
    this.noise(this.pinkBuf, 2100, 580, 1.8, 0.26, 0.16, undefined, 'bandpass', 0.002, 0.014);
  }

  /** Katarn wrist vibroblade: sample-first (vibroblade_slash -> sfoils/shield_hit shaped) with synth fallback. */
  rcVibroblade(hit = false) {
    if (!this.ctx || !this.gate('rc_vibro', 0.16)) return;
    if (this.playSampleFirst(['vibroblade_slash'], 0.58, hit ? 0.96 : 1.08)) {
      if (hit) this.playSampleFirst(['shield_hit'], 0.46, 0.64, undefined, 40, { filterType: 'lowpass', filterFreq: 920, duration: 0.22, fadeOut: 0.09 });
      return;
    }
    const p1 = this.playSampleFirst(['sfoils'], 0.36, 1.78, undefined, 40, {
      filterType: 'highpass',
      filterFreq: 1200,
      duration: 0.18,
      fadeOut: 0.07,
    });
    if (p1) {
      if (hit) {
        this.playSampleFirst(['shield_hit'], 0.48, 0.62, undefined, 40, {
          filterType: 'lowpass',
          filterFreq: 950,
          duration: 0.22,
          fadeOut: 0.09,
        });
      }
      return;
    }
    this.tone('triangle', 2950, 4200, 0.18, 0.036, undefined, 0.0008, 0);
    this.noise(this.whiteBuf, 5200, 3200, 2.8, 0.24, 0.028, undefined, 'bandpass', 0.0008, 0, this.crunchCurve);
    this.tone('sawtooth', 1540, 480, 0.24, 0.16, undefined, 0.002, 0.012, this.crunchCurve);
    this.tone('triangle', 2780, 1020, 0.16, 0.13, undefined, 0.001, 0.016);
    this.noise(this.crackleBuf, 3100, 1180, 2.5, 0.28, 0.15, undefined, 'bandpass', 0.002, 0.01, this.plasmaCurve);
    if (hit) {
      this.tone('sine', 132, 38, 0.50, 0.18, undefined, 0.001, 0.025, this.warmCurve);
      this.noise(this.brownBuf, 920, 190, 1.3, 0.46, 0.16, undefined, 'lowpass', 0.002, 0.02, this.crunchCurve);
    }
  }

  /** Grounded Katarn armored boot footsteps: sample-first (rc_footstep_metal / rc_footstep_stone) with gravel/steel fallback. */
  rcFootstep(metal = false) {
    if (!this.ctx || !this.gate('rc_step', 0.18)) return;
    if (this.playSampleFirst([metal ? 'rc_footstep_metal' : 'rc_footstep_stone'], 0.40, 0.94 + Math.random() * 0.12)) {
      return;
    }
    const p = 0.92 + Math.random() * 0.16;
    if (metal) {
      this.tone('sine', 122 * p, 48 * p, 0.20, 0.085, undefined, 0.0015, 0, this.warmCurve);
      this.tone('triangle', 460 * p, 240 * p, 0.10, 0.075, undefined, 0.001, 0.004);
      this.noise(this.whiteBuf, 2400 * p, 920 * p, 3.4, 0.12, 0.055, undefined, 'bandpass', 0.001);
    } else {
      this.tone('sine', 96 * p, 42 * p, 0.17, 0.070, undefined, 0.002);
      this.noise(this.brownBuf, 520 * p, 180 * p, 1.1, 0.18, 0.085, undefined, 'lowpass', 0.003);
      this.noise(this.pinkBuf, 1950 * p, 840 * p, 1.8, 0.12, 0.072, undefined, 'bandpass', 0.004, 0.012);
    }
  }

  /** Mechanical DC-17m magazine eject / switch click: sample-first (dc17m_reload -> sfoils short mechanical click). */
  rcReload() {
    if (!this.ctx || !this.gate('rc_reload', 0.2)) return;
    if (this.playSampleFirst(['dc17m_reload'], 0.48, 1.0)) return;
    if (
      this.playSampleFirst(['sfoils'], 0.30, 1.48, undefined, 40, {
        filterType: 'bandpass',
        filterFreq: 1850,
        filterQ: 1.1,
        duration: 0.24,
        fadeOut: 0.09,
      })
    ) {
      return;
    }
    this.tone('triangle', 760, 320, 0.18, 0.055, undefined, 0.001);
    this.noise(this.whiteBuf, 2200, 1200, 2.4, 0.16, 0.04, undefined, 'bandpass', 0.001);
    this.tone('triangle', 480, 920, 0.22, 0.075, undefined, 0.002, 0.22, this.warmCurve);
    this.noise(this.pinkBuf, 1900, 960, 2.2, 0.20, 0.055, undefined, 'bandpass', 0.001, 0.22);
  }

  /** Heavy B2 Super Battle Droid twin wrist blaster / wrist rocket: sample-first. */
  rcB2Cannon(at?: THREE.Vector3, rocket = false) {
    if (!this.ctx || !this.gate(rocket ? 'rc_b2_r' : 'rc_b2_c', 0.09)) return;
    if (rocket) {
      if (this.playSampleFirst(['b2_wrist_rocket', 'torpedo'], 0.54, 1.15, at, 54)) return;
      this.tone('sawtooth', 260, 72, 0.38, 0.28, at, 0.003, 0, this.crunchCurve, 48);
      this.noise(this.brownBuf, 980, 240, 1.1, 0.36, 0.32, at, 'bandpass', 0.004, 0, this.plasmaCurve, 48);
    } else {
      if (
        this.playSampleFirst(['b2_wrist_blaster', 'atat_laser', 'turbolaser'], 0.40, 0.98 + Math.random() * 0.08, at, 48, {
          filterType: 'lowpass',
          filterFreq: 3600,
          duration: 0.38,
          fadeOut: 0.12,
        })
      ) {
        return;
      }
      this.tone('sawtooth', 520, 118, 0.32, 0.14, at, 0.002, 0, this.plasmaCurve, 45);
      this.tone('sine', 165, 52, 0.30, 0.12, at, 0.002, 0, this.warmCurve, 45);
      this.noise(this.pinkBuf, 1650, 520, 1.5, 0.24, 0.10, at, 'bandpass', 0.001, 0, this.crunchCurve, 45);
    }
  }

  /** Eerie insectoid Geonosian zombie screech: sample-first (geonosian_screech -> pitched vulture_flyby) with fallback. */
  rcGeonosianScreech(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('rc_geo_screech', 0.22)) return;
    if (this.playSampleFirst(['geonosian_screech'], 0.54, 1.0, at, 42)) return;
    if (
      this.playSampleFirst(['vulture_flyby'], 0.32, 1.72, at, 40, {
        filterType: 'bandpass',
        filterFreq: 1680,
        filterQ: 2.2,
        duration: 0.36,
        fadeOut: 0.14,
      })
    ) {
      return;
    }
    this.tone('sawtooth', 1620, 740, 0.22, 0.26, at, 0.01, 0, this.crunchCurve, 36);
    this.tone('triangle', 2480, 1340, 0.15, 0.19, at, 0.008, 0.04, this.plasmaCurve, 36);
    this.noise(this.crackleBuf, 3200, 1450, 3.2, 0.20, 0.24, at, 'bandpass', 0.006, 0, this.crunchCurve, 36);
  }

  /** Katarn helmet shield hit, recharge hum, critical low-shield chirp, or electric visor wiper sweep (sample-first). */
  rcShieldSfx(kind: 'hit' | 'recharge' | 'low' | 'visor_wipe') {
    if (!this.ctx) return;
    if (kind === 'hit') {
      if (!this.gate('rc_sh_hit', 0.09)) return;
      if (this.playSampleFirst(['shield_hit'], 0.42, 1.06)) return;
      this.tone('sawtooth', 420, 150, 0.24, 0.14, undefined, 0.002, 0, this.plasmaCurve);
      this.noise(this.crackleBuf, 2200, 820, 2.4, 0.22, 0.12, undefined, 'bandpass', 0.001, 0, this.crunchCurve);
    } else if (kind === 'recharge') {
      if (!this.gate('rc_sh_rec', 0.45)) return;
      if (
        this.playSampleFirst(['sfoils'], 0.24, 1.32, undefined, 40, {
          filterType: 'lowpass',
          filterFreq: 2100,
          duration: 0.30,
          fadeOut: 0.14,
        })
      ) {
        return;
      }
      this.tone('sine', 280, 740, 0.14, 0.42, undefined, 0.04);
      this.tone('triangle', 560, 1120, 0.08, 0.36, undefined, 0.06, 0.05);
    } else if (kind === 'low') {
      if (!this.gate('rc_sh_low', 0.75)) return;
      if (
        this.playSampleFirst(['target_lock'], 0.26, 1.18, undefined, 40, {
          duration: 0.20,
          fadeOut: 0.06,
          pitchJitter: 0.01,
        })
      ) {
        return;
      }
      this.tone('square', 960, 880, 0.11, 0.09, undefined, 0.002);
      this.tone('square', 960, 880, 0.11, 0.09, undefined, 0.002, 0.14);
    } else if (kind === 'visor_wipe') {
      if (!this.gate('rc_wipe', 0.35)) return;
      if (
        this.playSampleFirst(['sfoils'], 0.22, 1.65, undefined, 40, {
          filterType: 'highpass',
          filterFreq: 1500,
          duration: 0.26,
          fadeOut: 0.12,
        })
      ) {
        return;
      }
      this.tone('sine', 620, 1780, 0.12, 0.28, undefined, 0.01);
      this.noise(this.crackleBuf, 2800, 4200, 3.0, 0.10, 0.24, undefined, 'bandpass', 0.01);
    }
  }

  /** Heavy LAAT/i crash or breach detonation: sample-first (thermal_detonator / exp_capital + exp_shockwave). */
  rcCrashImpact(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('rc_crash', 0.35)) return;
    const p1 = this.playSampleFirst(['thermal_detonator', 'exp_capital', 'exp_fighter1'], 0.68, 0.96, at, 160);
    const p2 = this.playSampleFirst(['exp_shockwave'], 0.52, 0.94, at, 160);
    if (p1 || p2) {
      this.tone('sine', 96, 26, 0.28, 0.55, at, 0.004, 0, undefined, 160);
      return;
    }
    this.tone('sine', 120, 26, 0.65, 0.95, at, 0.003, 0, this.warmCurve);
    this.noise(this.brownBuf, 420, 80, 0.9, 0.62, 1.15, at, 'lowpass', 0.005, 0, this.plasmaCurve);
    this.tone('sawtooth', 620, 145, 0.22, 0.52, at, 0.01, 0.06, this.crunchCurve);
    this.noise(this.crackleBuf, 2400, 680, 1.8, 0.34, 0.58, at, 'bandpass', 0.006, 0.08, this.crunchCurve);
  }

  /** Geonosian anti-aircraft flak burst in the sandstorm: sample-first (aa_flak_burst -> exp_fighter1/2 + thunder crack). */
  rcFlakBurst(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('rc_flak', 0.18)) return;
    const alt = Math.random() < 0.5 ? 'exp_fighter1' : 'exp_fighter2';
    const alt2 = alt === 'exp_fighter1' ? 'exp_fighter2' : 'exp_fighter1';
    const p1 = this.playSampleFirst(['aa_flak_burst', alt, alt2], 0.54, 0.94 + Math.random() * 0.22, at, 165);
    const p2 = this.playSampleFirst(['thunder_strike'], 0.32, 1.24, at, 165, {
      offset: 0.468,
      duration: 0.45,
      fadeOut: 0.22,
    });
    if (p1 || p2) return;
    this.tone('sine', 138, 32, 0.48, 0.36, at, 0.002, 0, this.warmCurve, 150);
    this.noise(this.brownBuf, 780, 120, 1.1, 0.48, 0.42, at, 'lowpass', 0.003, 0, this.crunchCurve, 150);
  }

  /** Republic LAAT/i green composite beam turrets raking the cave mouth: sample-first (laat_beam -> turbolaser + afterburner). */
  rcLaatCompositeBeam(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('rc_laat_beam', 0.38)) return;
    if (this.playSampleFirst(['laat_beam'], 0.68, 1.0, at, 140)) return;
    const p1 = this.playSampleFirst(['turbolaser'], 0.50, 1.26, at, 140);
    const p2 = this.playSampleFirst(['afterburner'], 0.44, 1.18, at, 140, {
      filterType: 'bandpass',
      filterFreq: 960,
      filterQ: 1.5,
      duration: 1.18,
      fadeOut: 0.34,
    });
    if (p1 || p2) return;
    this.tone('sawtooth', 165, 220, 0.30, 1.15, at, 0.03, 0, this.plasmaCurve, 140);
    this.noise(this.brownBuf, 640, 280, 1.4, 0.34, 1.1, at, 'bandpass', 0.03, 0, this.warmCurve, 140);
  }

  /** LAAT/i gunship low-altitude pass / bank-away roar: sample-first (laat_flyby -> tie_flyby pitched low). */
  rcLaatFlyby(at?: THREE.Vector3) {
    if (!this.ctx || !this.gate('rc_laat_flyby', 0.8)) return;
    if (
      this.playSampleFirst(['laat_flyby', 'tie_flyby'], 0.50, 0.72, at, 140, {
        filterType: 'lowpass',
        filterFreq: 1450,
      })
    ) {
      return;
    }
    this.tone('sawtooth', 140, 68, 0.26, 0.9, at, 0.08, 0, this.warmCurve, 140);
    this.noise(this.brownBuf, 520, 160, 1.1, 0.32, 0.95, at, 'lowpass', 0.08, 0, this.warmCurve, 140);
  }

  /** Abyssal Geonosian Hive Queen subterranean roar: sample-first (hive_queen_roar -> pitched exp_shockwave + thunder). */
  rcQueenRoar() {
    if (!this.ctx || !this.gate('rc_queen', 1.2)) return;
    if (this.playSampleFirst(['hive_queen_roar'], 0.84, 1.0)) return;
    const p1 = this.playSampleFirst(['exp_shockwave'], 0.62, 0.48, undefined, 160, {
      filterType: 'lowpass',
      filterFreq: 680,
    });
    const p2 = this.playSampleFirst(['thunder_strike'], 0.56, 0.54, undefined, 160, {
      offset: 0.46,
      duration: 1.9,
      fadeOut: 0.6,
    });
    if (p1 || p2) {
      this.tone('sawtooth', 110, 34, 0.32, 1.55, undefined, 0.06, 0, this.crunchCurve);
      return;
    }
    this.tone('sawtooth', 112, 34, 0.58, 1.65, undefined, 0.05, 0, this.crunchCurve);
    this.tone('sawtooth', 320, 138, 0.34, 1.35, undefined, 0.08, 0.06, this.plasmaCurve);
    this.tone('triangle', 1580, 620, 0.24, 0.95, undefined, 0.04, 0.14, this.crunchCurve);
    this.noise(this.brownBuf, 520, 110, 1.0, 0.54, 1.55, undefined, 'lowpass', 0.04, 0, this.plasmaCurve);
    this.noise(this.crackleBuf, 2800, 920, 2.4, 0.26, 1.10, undefined, 'bandpass', 0.03, 0.12, this.crunchCurve);
  }
}
