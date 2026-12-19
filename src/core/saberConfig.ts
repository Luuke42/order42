/**
 * Persistent Jedi: Fallen Order style Lightsaber customization configuration.
 * Defaults to Mace Windu's iconic amethyst chrome-and-electrum hilt (`assets/fotg/mace_saber.glb`).
 */

export type HiltStyleId = 'mace_windu' | 'katana_ronin' | 'jedi_temple' | 'whills_ancient';
export type EmitterPartId = 'standard' | 'shroud' | 'vented' | 'flared';
export type SwitchPartId = 'gold_panel' | 'chron_toggle' | 'obsidian_band' | 'minimal';
export type SleevePartId = 'heat_tiles' | 'ribbed_grip' | 'leather_wrap' | 'engraved';
export type PommelPartId = 'spiked' | 'ring_hook' | 'balanced_cap' | 'beveled';
export type MaterialFinishId =
  | 'chrome'
  | 'electrum_gold'
  | 'beskar'
  | 'obsidian'
  | 'weathered_bronze'
  | 'durasteel_slate'
  | 'high_republic_ivory'
  | 'sith_crimson_alloy';

export type SaberWearPolish = 0 | 1 | 2;
export type KyberCrystalId = 'amethyst' | 'white' | 'blue' | 'green' | 'gold' | 'cyan' | 'magenta' | 'crimson';
export type BladeConfigId = 'single' | 'shoto' | 'staff' | 'crossguard';

export interface SaberConfig {
  hiltStyle: HiltStyleId;
  emitter: EmitterPartId;
  switchPart: SwitchPartId;
  sleeve: SleevePartId;
  pommel: PommelPartId;
  materialFinish: MaterialFinishId;
  secondaryFinish: MaterialFinishId;
  gripFinish: MaterialFinishId;
  polish: SaberWearPolish;
  crystalColor: KyberCrystalId;
  bladeConfig: BladeConfigId;
}

export interface CrystalSpec {
  id: KyberCrystalId;
  name: string;
  hex: number;
  css: string;
  coreHex: number;
  lore: string;
}

export interface MaterialFinishSpec {
  id: MaterialFinishId;
  name: string;
  primaryHex: number;
  accentHex: number;
  metalness: number;
  roughness: number;
  swatch: string;
}

export interface SaberPartOption<T extends string> {
  id: T;
  name: string;
  note: string;
}

export const KYBER_CRYSTALS: readonly CrystalSpec[] = [
  { id: 'amethyst', name: 'Amethyst', hex: 0xa84cff, css: '#a84cff', coreHex: 0xf8ebff, lore: 'Hurrikaine violet resonance of Master Mace Windu.' },
  { id: 'white', name: 'Purified White', hex: 0xeef8ff, css: '#eef8ff', coreHex: 0xffffff, lore: 'Healed crystal radiating serene silver-white light.' },
  { id: 'blue', name: 'Guardian Blue', hex: 0x38b6ff, css: '#38b6ff', coreHex: 0xf2fbff, lore: 'Classic Jedi Guardian kyber attuned on Ilum.' },
  { id: 'green', name: 'Consular Green', hex: 0x42ff6e, css: '#42ff6e', coreHex: 0xf2fff5, lore: 'Balanced harmonic crystal of Force scholars.' },
  { id: 'gold', name: 'Sentinel Gold', hex: 0xffc838, css: '#ffc838', coreHex: 0xfffbec, lore: 'Temple Guard amber-gold plasma focus.' },
  { id: 'cyan', name: 'Ilum Cyan', hex: 0x48f6ff, css: '#48f6ff', coreHex: 0xf0feff, lore: 'High-clarity glacial kyber with crisp plasma edge.' },
  { id: 'magenta', name: 'Magenta', hex: 0xff48c8, css: '#ff48c8', coreHex: 0xfff0fb, lore: 'Rare harmonic rose-violet focusing matrix.' },
  { id: 'crimson', name: 'Bled Crimson', hex: 0xff2e2e, css: '#ff2e2e', coreHex: 0xfff0f0, lore: 'Volatile dark-side bled kyber crystal.' },
];

export const MATERIAL_FINISHES: readonly MaterialFinishSpec[] = [
  { id: 'chrome', name: 'Polished Chrome', primaryHex: 0xd4dce6, accentHex: 0xd8a846, metalness: 0.94, roughness: 0.18, swatch: '#cfd8e4' },
  { id: 'electrum_gold', name: 'Electrum Gold', primaryHex: 0xd8b058, accentHex: 0x262a34, metalness: 0.92, roughness: 0.22, swatch: '#dfb558' },
  { id: 'beskar', name: 'Brushed Beskar', primaryHex: 0x9aa4b2, accentHex: 0x5c6674, metalness: 0.88, roughness: 0.30, swatch: '#9aa4b2' },
  { id: 'obsidian', name: 'Matte Obsidian', primaryHex: 0x232732, accentHex: 0xc29044, metalness: 0.72, roughness: 0.44, swatch: '#2a303e' },
  { id: 'weathered_bronze', name: 'Weathered Bronze', primaryHex: 0x8e6948, accentHex: 0x463426, metalness: 0.78, roughness: 0.42, swatch: '#98704c' },
  { id: 'durasteel_slate', name: 'Durasteel Slate', primaryHex: 0x5c6674, accentHex: 0x242a32, metalness: 0.86, roughness: 0.32, swatch: '#647080' },
  { id: 'high_republic_ivory', name: 'High Republic Ceramic', primaryHex: 0xe8e2d4, accentHex: 0xd8b25c, metalness: 0.22, roughness: 0.24, swatch: '#e8e2d4' },
  { id: 'sith_crimson_alloy', name: 'Crimson Beskar Alloy', primaryHex: 0x5a1c22, accentHex: 0x1b1d22, metalness: 0.84, roughness: 0.28, swatch: '#7a222b' },
];

export const HILT_STYLES: readonly SaberPartOption<HiltStyleId>[] = [
  { id: 'mace_windu', name: 'Mace Windu (Canon GLB)', note: 'Electrum & chrome Form VII master hilt' },
  { id: 'katana_ronin', name: 'Katana Ronin', note: 'Tsuba handguard with balanced grip' },
  { id: 'jedi_temple', name: 'Jedi Temple', note: 'High Republic fluted sanctuary hilt' },
  { id: 'whills_ancient', name: 'Whills Ancient', note: 'Relic emitter rings & etched bronze core' },
];

export const EMITTER_PARTS: readonly SaberPartOption<EmitterPartId>[] = [
  { id: 'standard', name: 'Standard', note: 'Clean cylindrical magnetic shroud' },
  { id: 'shroud', name: 'Blade Shroud', note: 'Extended half-guard deflector cowl' },
  { id: 'vented', name: 'Vented Crown', note: 'Side plasma exhaust ports' },
  { id: 'flared', name: 'Flared Bell', note: 'Wide ceremonial emitter dish' },
];

export const SWITCH_PARTS: readonly SaberPartOption<SwitchPartId>[] = [
  { id: 'gold_panel', name: 'Electrum Panel', note: 'Inlaid gold activation plate' },
  { id: 'chron_toggle', name: 'Chron Toggle', note: 'Dual-stage tactical clamp box' },
  { id: 'obsidian_band', name: 'Obsidian Band', note: 'Dark recessed ignition collar' },
  { id: 'minimal', name: 'Minimal Flush', note: 'Sleek zero-snag sensor band' },
];

export const SLEEVE_PARTS: readonly SaberPartOption<SleevePartId>[] = [
  { id: 'heat_tiles', name: 'Heat Tiles', note: 'Segmented thermal grip channels' },
  { id: 'ribbed_grip', name: 'Ribbed Grip', note: 'Machined circumferential traction rings' },
  { id: 'leather_wrap', name: 'Leather Wrap', note: 'Tactile dark leather duelist wrap' },
  { id: 'engraved', name: 'Engraved Alloy', note: 'Ornamental gilded inlay sleeve' },
];

export const POMMEL_PARTS: readonly SaberPartOption<PommelPartId>[] = [
  { id: 'spiked', name: 'Spiked Crown', note: 'Heavy pommel counterweight for shoves' },
  { id: 'ring_hook', name: 'D-Ring Hook', note: 'Traditional Jedi belt-clip loop' },
  { id: 'balanced_cap', name: 'Balanced Cap', note: 'Precision domed acoustic vent' },
  { id: 'beveled', name: 'Beveled Cone', note: 'Tapered duelist speed pommel' },
];

export const BLADE_CONFIGS: readonly SaberPartOption<BladeConfigId>[] = [
  { id: 'single', name: 'Single Blade', note: 'Medium balanced Form II dueling blade' },
  { id: 'shoto', name: 'Shoto Blade', note: 'Fast compact speed-dueling blade' },
  { id: 'staff', name: 'Double-Blade Staff', note: 'Twin opposing crowd-control emitters' },
  { id: 'crossguard', name: 'Crossguard', note: 'Heavy unstable greatsaber with side vents' },
];

export const DEFAULT_SABER_CONFIG: SaberConfig = {
  hiltStyle: 'mace_windu',
  emitter: 'standard',
  switchPart: 'gold_panel',
  sleeve: 'heat_tiles',
  pommel: 'balanced_cap',
  materialFinish: 'chrome',
  secondaryFinish: 'electrum_gold',
  gripFinish: 'obsidian',
  polish: 0,
  crystalColor: 'amethyst',
  bladeConfig: 'single',
};

const STORAGE_KEY = 'eo42_saber_config_v1';

export function getCrystalSpec(id: KyberCrystalId): CrystalSpec {
  return KYBER_CRYSTALS.find((c) => c.id === id) ?? KYBER_CRYSTALS[0];
}

export function getMaterialFinishSpec(id: MaterialFinishId): MaterialFinishSpec {
  return MATERIAL_FINISHES.find((m) => m.id === id) ?? MATERIAL_FINISHES[0];
}

export function loadSaberConfig(): SaberConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SABER_CONFIG };
    const parsed = JSON.parse(raw) as Partial<SaberConfig>;
    return {
      hiltStyle: HILT_STYLES.some((x) => x.id === parsed.hiltStyle) ? parsed.hiltStyle! : DEFAULT_SABER_CONFIG.hiltStyle,
      emitter: EMITTER_PARTS.some((x) => x.id === parsed.emitter) ? parsed.emitter! : DEFAULT_SABER_CONFIG.emitter,
      switchPart: SWITCH_PARTS.some((x) => x.id === parsed.switchPart) ? parsed.switchPart! : DEFAULT_SABER_CONFIG.switchPart,
      sleeve: SLEEVE_PARTS.some((x) => x.id === parsed.sleeve) ? parsed.sleeve! : DEFAULT_SABER_CONFIG.sleeve,
      pommel: POMMEL_PARTS.some((x) => x.id === parsed.pommel) ? parsed.pommel! : DEFAULT_SABER_CONFIG.pommel,
      materialFinish: MATERIAL_FINISHES.some((x) => x.id === parsed.materialFinish) ? parsed.materialFinish! : DEFAULT_SABER_CONFIG.materialFinish,
      secondaryFinish: MATERIAL_FINISHES.some((x) => x.id === parsed.secondaryFinish) ? parsed.secondaryFinish! : DEFAULT_SABER_CONFIG.secondaryFinish,
      gripFinish: MATERIAL_FINISHES.some((x) => x.id === parsed.gripFinish) ? parsed.gripFinish! : DEFAULT_SABER_CONFIG.gripFinish,
      polish: parsed.polish === 0 || parsed.polish === 1 || parsed.polish === 2 ? parsed.polish : DEFAULT_SABER_CONFIG.polish,
      crystalColor: KYBER_CRYSTALS.some((x) => x.id === parsed.crystalColor) ? parsed.crystalColor! : DEFAULT_SABER_CONFIG.crystalColor,
      bladeConfig: BLADE_CONFIGS.some((x) => x.id === parsed.bladeConfig) ? parsed.bladeConfig! : DEFAULT_SABER_CONFIG.bladeConfig,
    };
  } catch {
    return { ...DEFAULT_SABER_CONFIG };
  }
}

export function saveSaberConfig(cfg: SaberConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}
