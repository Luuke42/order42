import { formatGpuAdapterLabel, Game, GraphicsMode, IS_DEDICATED_PC_BUILD, isSmallScreen, ShipCamMode, SpawnKind, TeleportZone, UiNavInput } from './game';
import { getBestGamepad, PAD, readGamepadState } from './core/input';
import { Audio } from './core/audio';
import { assetUrl } from './core/assetUrl';
import { loadAvatarAssets } from './entities/avatar';
import {
  type FotgModelKey,
  hasFotgModel,
  loadCoruscantBuildingTemplates,
  loadFotgAssets,
  loadFotgModel,
  preloadFotgCockpits,
  preloadFotgHangarAssets,
  setFotgBaseUrl,
  setFotgUltraLowMode,
} from './entities/fotgModels';
import {
  hasOgModel,
  isOgShipVariant,
  loadOgModel,
  OG_VARIANT_TO_KEY,
} from './entities/openGalaxyModels';
import { loadCloneTrooperSource } from './entities/cloneTrooper';
import { preloadTerrainPhotoTextures } from './world/terrainTextures';
import { Order66Mission } from './missions/order66';
import { EscapeOrderCampaign } from './missions/campaign';
import { SULLUST_HANGAR_SHIPS } from './missions/sullust';
import { JEDI_HANGAR_SHIPS } from './missions/jediStarfighter';
import { ROGUE_MISSIONS, RogueMissionId, type RogueMissionSpec, getRogueMedal, getRogueMissionSpec, isRogueMissionId } from './data/rogueMissions';
import { ASSAULT_ERAS, ASSAULT_MAPS, ASSAULT_SHIPS, AssaultEra, AssaultFaction, AssaultMapId, AssaultSplitscreenMode, AssaultStatus, getCanonMapShips } from './modes/starshipAssault';
import { PODRACE_CIRCUITS, PodraceCircuitId } from './modes/tatooinePodrace';
import { AIRSPEEDER_ROSTER, AirspeederId, AirspeederSpec, CORUSCANT_MODES, CoruscantModeKind } from './modes/coruscantSpeeder';
import { getPodracerSpec, PODRACER_ROSTER, PodracerId, PodracerSpec } from './vehicles/hover';
import type { ShipVariant } from './vehicles/ship';
import { BattlefrontDestId, BattlefrontLoader, getGalaxyImageUrl, planetImageUrl } from './ui/battlefrontLoader';
import { GalaxyFocusId, GalaxyHighlighter } from './ui/galaxyHighlight';
import {
  type CanonEmblemId,
  getCanonEmblemSvg,
  getShowcaseItemsByCategory,
  MenuPreview3D,
  type MenuPreviewSpec,
  resolveStageEnvScreenshotPath,
  resolveStagePaintingPath,
  SHOWCASE_CATEGORIES,
  type ShowcaseCategoryId,
  type ShowcaseItem,
} from './ui/menuPreview3d';
import { alignmentLabel, getAlignmentState, isDialogueOpen } from './ui/dialogue';
import {
  checkForUpdates,
  formatDisplayVersion,
  getInstalledVersion,
  initInstalledVersion,
  isAndroidApp,
  isDesktopApp,
  isNativeInstallApp,
  onUpdateProgress,
  triggerUpdateInstall,
  UpdateInfo,
} from './core/updater';
import {
  type ChangelogEntry,
  getCommitProgress,
  getGitChangelog,
  getLastSeenCommitHash,
  isItemTested,
  markLatestCommitSeen,
  toggleCommitTested,
  toggleItemTested,
} from './core/changelog';

(window as unknown as { __MERIDIAN_BOOTED__?: boolean }).__MERIDIAN_BOOTED__ = true;

// Ensure CSS background variables and FotG asset base point to the active asset base (Vite, APK, or GitHub Pages)
setFotgBaseUrl(assetUrl('assets/fotg/'));
document.documentElement.style.setProperty('--galaxy-bg', `url('${getGalaxyImageUrl()}')`);
document.documentElement.style.setProperty('--saber-bg', `url('${assetUrl('icons/saber-bg.jpg')}')`);

const gameCanvas = document.getElementById('game') as HTMLCanvasElement;
const loadingScreen = document.getElementById('loadingScreen')!;
const loadSub = document.getElementById('loadSub')!;
const loadTitle = document.getElementById('loadTitle')!;
const loadStepEls = Array.from(document.querySelectorAll<HTMLElement>('#loadSteps [data-lstep]'));
const status = document.getElementById('loading')!;
const progFill = document.getElementById('progressFill')!;
const progPct = document.getElementById('progressPct')!;
const versionBadge = document.getElementById('versionBadge');
if (versionBadge) versionBadge.textContent = formatDisplayVersion(getInstalledVersion());

const menuOverlay = document.getElementById('menuOverlay')!;
const galaxyMapCanvas = document.getElementById('galaxyMapCanvas') as HTMLCanvasElement;
const galaxyFx = new GalaxyHighlighter(galaxyMapCanvas, menuOverlay);
const menuBody = document.getElementById('menuBody')!;
const campaignSetup = document.getElementById('campaignSetup')!;
const assaultSetup = document.getElementById('assaultSetup')!;
const squadronSetup = document.getElementById('squadronSetup')!;
const nonnahSetup = document.getElementById('nonnahSetup')!;
const podraceSetup = document.getElementById('podraceSetup')!;
const coruscantSetup = document.getElementById('coruscantSetup')!;
const optionsView = document.getElementById('optionsView')!;
const debugView = document.getElementById('debugView')!;
const creditsView = document.getElementById('creditsView')!;
const creditsStage = document.getElementById('creditsStage')!;
const creditsRoll = document.getElementById('creditsRoll')!;
const creditsToggleBtn = document.getElementById('creditsToggleBtn') as HTMLButtonElement;
const creditsRestartBtn = document.getElementById('creditsRestartBtn') as HTMLButtonElement;
const showcaseView = document.getElementById('showcaseView')!;
const showcaseHeading = document.getElementById('showcaseHeading')!;
const showcaseCrumb = document.getElementById('showcaseCrumb')!;
const showcaseGrid = document.getElementById('showcaseGrid')!;
const showcaseBackCatBtn = document.getElementById('showcaseBackCatBtn') as HTMLButtonElement;
const changelogView = document.getElementById('changelogView')!;
const changelogBuildVer = document.getElementById('changelogBuildVer')!;
const changelogTestCounter = document.getElementById('changelogTestCounter')!;
const changelogTabs = document.getElementById('changelogTabs')!;
const changelogList = document.getElementById('changelogList')!;
const changelogHint = document.getElementById('changelogHint')!;
const changelogNewBadge = document.getElementById('changelogNewBadge');
const showcase3dOverlay = document.getElementById('showcase3dOverlay')!;
const showcase3dCanvasHost = document.getElementById('showcase3dCanvasHost')!;
const showcase3dDragLayer = document.getElementById('showcase3dDragLayer')!;
const sc3dLoadingBadge = document.getElementById('sc3dLoadingBadge')!;
const sc3dKicker = document.getElementById('sc3dKicker')!;
const sc3dHint = document.getElementById('sc3dHint');
const sc3dTitle = document.getElementById('sc3dTitle')!;
const sc3dMeta = document.getElementById('sc3dMeta')!;
const sc3dCredit = document.getElementById('sc3dCredit')!;
const sc3dFeatureBar = document.getElementById('sc3dFeatureBar')!;
const sc3dResetCamBtn = document.getElementById('sc3dResetCamBtn') as HTMLButtonElement;
const sc3dBackBtn = document.getElementById('sc3dBackBtn') as HTMLButtonElement;

const missionCategoryTabs = document.getElementById('missionCategoryTabs')!;
const squadronCrumb = document.getElementById('squadronCrumb')!;
const squadronCards = document.getElementById('squadronCards')!;
const squadronBackBtn = document.getElementById('squadronBackBtn') as HTMLButtonElement;
const squadronLaunchBtn = document.getElementById('squadronLaunchBtn') as HTMLButtonElement;

const nonnahCrumb = document.getElementById('nonnahCrumb')!;
const nonnahShipCards = document.getElementById('nonnahShipCards')!;
const nonnahBackBtn = document.getElementById('nonnahBackBtn') as HTMLButtonElement;
const nonnahLaunchBtn = document.getElementById('nonnahLaunchBtn') as HTMLButtonElement;

const podraceSteps = document.getElementById('podraceSteps')!;
const podraceCrumb = document.getElementById('podraceCrumb')!;
const podraceCircuitCards = document.getElementById('podraceCircuitCards')!;
const podraceCards = document.getElementById('podraceCards')!;
const podraceBackBtn = document.getElementById('podraceBackBtn') as HTMLButtonElement;
const podraceLaunchBtn = document.getElementById('podraceLaunchBtn') as HTMLButtonElement;

const coruscantSteps = document.getElementById('coruscantSteps')!;
const coruscantCrumb = document.getElementById('coruscantCrumb')!;
const coruscantModeCards = document.getElementById('coruscantModeCards')!;
const coruscantSpeederCards = document.getElementById('coruscantSpeederCards')!;
const coruscantBackBtn = document.getElementById('coruscantBackBtn') as HTMLButtonElement;
const coruscantLaunchBtn = document.getElementById('coruscantLaunchBtn') as HTMLButtonElement;

const saPodStats = document.getElementById('saPodStats')!;
const podStatSpeed = document.getElementById('podStatSpeed')!;
const podStatHandling = document.getElementById('podStatHandling')!;
const podStatStability = document.getElementById('podStatStability')!;
const podStatBoost = document.getElementById('podStatBoost')!;
const podValSpeed = document.getElementById('podValSpeed')!;
const podValHandling = document.getElementById('podValHandling')!;
const podValStability = document.getElementById('podValStability')!;
const podValBoost = document.getElementById('podValBoost')!;

const saSteps = document.getElementById('saSteps')!;
const saCrumb = document.getElementById('saCrumb')!;
const saEraCards = document.getElementById('saEraCards')!;
const saBonusEraToggle = document.getElementById('saBonusEraToggle') as HTMLButtonElement | null;
const saMapCards = document.getElementById('saMapCards')!;
const saMapViewport = document.getElementById('saMapViewport')!;
const saMapPrev = document.getElementById('saMapPrev') as HTMLButtonElement | null;
const saMapNext = document.getElementById('saMapNext') as HTMLButtonElement | null;
const saFactionCards = document.getElementById('saFactionCards')!;
const saShipCards = document.getElementById('saShipCards')!;
const saShipViewport = document.getElementById('saShipViewport')!;
const saShipPrev = document.getElementById('saShipPrev') as HTMLButtonElement | null;
const saShipNext = document.getElementById('saShipNext') as HTMLButtonElement | null;
const saPlanetStage = document.getElementById('saPlanetStage')!;
const menuPreview3dCanvas = document.getElementById('menuPreview3d') as HTMLCanvasElement;
const saStageArt = document.getElementById('saStageArt') as HTMLImageElement | null;
const saPlanetPip = document.getElementById('saPlanetPip') as HTMLImageElement | null;
const saStageEmblem = document.getElementById('saStageEmblem') as HTMLElement | null;
const saPlanetTitle = document.getElementById('saPlanetTitle')!;
const saPlanetSub = document.getElementById('saPlanetSub')!;
const saBackBtn = document.getElementById('saBackBtn') as HTMLButtonElement;
const saLaunchBtn = document.getElementById('saLaunchBtn') as HTMLButtonElement;

const assaultResult = document.getElementById('assaultResult')!;
const arDebriefBox = document.getElementById('arDebriefBox')!;
const arHeroBg = document.getElementById('arHeroBg') as HTMLImageElement | null;
const arSub = document.getElementById('arSub')!;
const arTitle = document.getElementById('arTitle')!;
const arRankBadge = document.getElementById('arRankBadge')!;
const arTimeBadge = document.getElementById('arTimeBadge')!;
const arAllScore = document.getElementById('arAllScore')!;
const arEmpScore = document.getElementById('arEmpScore')!;
const arAllLabel = document.getElementById('arAllLabel');
const arEmpLabel = document.getElementById('arEmpLabel');
const arTugAll = document.getElementById('arTugAll')!;
const arTugEmp = document.getElementById('arTugEmp')!;
const arStats = document.getElementById('arStats')!;
const arBody = document.getElementById('arBody')!;
const arKpiKills = document.getElementById('arKpiKills')!;
const arKpiObjs = document.getElementById('arKpiObjs')!;
const arKpiDmg = document.getElementById('arKpiDmg')!;
const arKpiKd = document.getElementById('arKpiKd')!;
const arSortieMeta = document.getElementById('arSortieMeta')!;
const arPlayerShips = document.getElementById('arPlayerShips')!;
const arColAllName = document.getElementById('arColAllName')!;
const arColAllTag = document.getElementById('arColAllTag')!;
const arColEmpName = document.getElementById('arColEmpName')!;
const arColEmpTag = document.getElementById('arColEmpTag')!;
const arObjsAllHead = document.getElementById('arObjsAllHead')!;
const arObjsAlliance = document.getElementById('arObjsAlliance')!;
const arObjsEmpHead = document.getElementById('arObjsEmpHead')!;
const arObjsEmpire = document.getElementById('arObjsEmpire')!;
const arRosterAlliance = document.getElementById('arRosterAlliance')!;
const arRosterEmpire = document.getElementById('arRosterEmpire')!;
const arFooterHint = document.getElementById('arFooterHint');
const arReplayBtn = document.getElementById('arReplayBtn') as HTMLButtonElement;
const arMenuBtn = document.getElementById('arMenuBtn') as HTMLButtonElement;

const assaultShipPicker = document.getElementById('assaultShipPicker')!;
const rspSub = document.getElementById('rspSub')!;
const rspShipCards = document.getElementById('rspShipCards')!;
const rspShipStats = document.getElementById('rspShipStats')!;
const rspDeployBtn = document.getElementById('rspDeployBtn') as HTMLButtonElement;

const btnResume = document.getElementById('btnResume') as HTMLButtonElement;
const btnAssaultSwitchShip = document.getElementById('btnAssaultSwitchShip') as HTMLButtonElement | null;
const btnCampaignContinue = document.getElementById('btnCampaignContinue') as HTMLButtonElement | null;
const campaignCpLabel = document.getElementById('campaignCpLabel');
const campaignProgBadge = document.getElementById('campaignProgBadge');
const campaignAlignBadge = document.getElementById('campaignAlignBadge');
const missionComplete = document.getElementById('missionComplete')!;
let battleEndWipeBusy = false;
let battleEndTimer1 = 0;
let battleEndTimer2 = 0;
const cancelBattleEndTransition = () => {
  if (battleEndTimer1) {
    window.clearTimeout(battleEndTimer1);
    battleEndTimer1 = 0;
  }
  if (battleEndTimer2) {
    window.clearTimeout(battleEndTimer2);
    battleEndTimer2 = 0;
  }
  battleEndWipeBusy = false;
  missionComplete.classList.remove('swWipeReveal');
  assaultResult.classList.remove('swWipeReveal');
  const hudEl = document.getElementById('hud');
  if (hudEl) {
    hudEl.style.transition = '';
    hudEl.style.opacity = '';
  }
};
const mcReplayBtn = document.getElementById('mcReplayBtn') as HTMLButtonElement;
const mcReturnBtn = document.getElementById('mcReturnBtn') as HTMLButtonElement;
const hangarOverlay = document.getElementById('hangarOverlay')!;
const hgKicker = document.getElementById('hgKicker')!;
const hgMissionTitle = document.getElementById('hgMissionTitle')!;
const hgBriefText = document.getElementById('hgBriefText')!;
const hgStagePills = document.getElementById('hgStagePills')!;
const hgBayCode = document.getElementById('hgBayCode')!;
const hgRecBadge = document.getElementById('hgRecBadge')!;
const hgShipTitle = document.getElementById('hgShipTitle')!;
const hgShipRole = document.getElementById('hgShipRole')!;
const hgShipWeapons = document.getElementById('hgShipWeapons')!;
const hgShipSummary = document.getElementById('hgShipSummary')!;
const hgBarSpeed = document.getElementById('hgBarSpeed')!;
const hgBarAgility = document.getElementById('hgBarAgility')!;
const hgBarArmor = document.getElementById('hgBarArmor')!;
const hgBarPower = document.getElementById('hgBarPower')!;
const hgValSpeed = document.getElementById('hgValSpeed')!;
const hgValAgility = document.getElementById('hgValAgility')!;
const hgValArmor = document.getElementById('hgValArmor')!;
const hgValPower = document.getElementById('hgValPower')!;
const hgBayTabs = document.getElementById('hgBayTabs')!;
const hgPrevBtn = document.getElementById('hgPrevBtn') as HTMLButtonElement;
const hgNextBtn = document.getElementById('hgNextBtn') as HTMLButtonElement;
const hgBriefBtn = document.getElementById('hgBriefBtn') as HTMLButtonElement | null;
const hgBackBtn = document.getElementById('hgBackBtn') as HTMLButtonElement;
const hgLaunchBtn = document.getElementById('hgLaunchBtn') as HTMLButtonElement;
const hgHint = document.getElementById('hgHint')!;

const briefingOverlay = document.getElementById('briefingOverlay')!;
briefingOverlay.style.display = 'none';
const briefingHoloCanvas = document.getElementById('briefingHoloCanvas') as HTMLCanvasElement;
const rbHoloLabel = document.getElementById('rbHoloLabel')!;
const rbTheaterTag = document.getElementById('rbTheaterTag')!;
const rbSpeaker = document.getElementById('rbSpeaker')!;
const rbWave = document.getElementById('rbWave')!;
const rbSeries = document.getElementById('rbSeries')!;
const rbTitle = document.getElementById('rbTitle')!;
const rbTranscript = document.getElementById('rbTranscript')!;
const rbObjList = document.getElementById('rbObjList')!;
const rbMedalHint = document.getElementById('rbMedalHint')!;
const rbBackBtn = document.getElementById('rbBackBtn') as HTMLButtonElement;
const rbVoiceBtn = document.getElementById('rbVoiceBtn') as HTMLButtonElement;
const rbHangarBtn = document.getElementById('rbHangarBtn') as HTMLButtonElement;
const rbDeployXwingBtn = document.getElementById('rbDeployXwingBtn') as HTMLButtonElement;

const cutsceneBanner = document.getElementById('cutsceneBanner')!;
const csSpeaker = document.getElementById('csSpeaker')!;
const csLine = document.getElementById('csLine')!;
const csHint = document.getElementById('csHint')!;

const mcMedalShowcase = document.getElementById('mcMedalShowcase')!;
const mcMedalSvgBox = document.getElementById('mcMedalSvgBox')!;
const mcMedalTierLabel = document.getElementById('mcMedalTierLabel')!;
const mcMedalGrid = document.getElementById('mcMedalGrid')!;
const mcNextTarget = document.getElementById('mcNextTarget')!;
const padNote = document.getElementById('padStatus')!;

const allMenuBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#menuOverlay .menuBtn'));
const allBackBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#menuOverlay [data-back="1"]'));
allBackBtns.forEach((b) => { b.dataset.act = 'back'; });
const sandboxOnlyEls = Array.from(document.querySelectorAll<HTMLElement>('#menuOverlay [data-sandbox-only="1"]'));

function setProgress(pct: number, label: string) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  progFill.style.width = `${clamped}%`;
  progPct.textContent = `${clamped}%`;
  status.textContent = label;
  status.style.color = '#c8e8ff';
  const activeStep = clamped < 32 ? 0 : clamped < 82 ? 1 : clamped < 94 ? 2 : 3;
  for (let i = 0; i < loadStepEls.length; i++) {
    loadStepEls[i].classList.toggle('done', i < activeStep || clamped >= 100);
    loadStepEls[i].classList.toggle('active', i === activeStep && clamped < 100);
  }
}

function showLoadingScreen(title: string, sub: string) {
  loadTitle.textContent = title;
  loadSub.textContent = sub;
  progFill.style.background = '';
  setProgress(2, 'Initializing mission...');
  loadingScreen.style.display = 'block';
}

function hideLoadingScreen() {
  loadingScreen.style.display = 'none';
}

let uiUsingGamepad = false;

function getActiveGamepad(): Gamepad | null {
  return getBestGamepad();
}

function isControllerActive(): boolean {
  return !!(uiUsingGamepad || game?.input.usingGamepad || getActiveGamepad());
}

/**
 * Spatial 2D grid navigation across any 1-col, 2-col, 3-col, or horizontal button group.
 * Groups items into visual rows from rendered bounding boxes so Up/Down moves vertically
 * within the same visual column and Left/Right steps cleanly across cards.
 */
function navigate2DGrid(items: HTMLElement[], curIdx: number, dx: number, dy: number): number {
  if (items.length <= 1) return 0;
  const idx = Math.max(0, Math.min(items.length - 1, curIdx));
  const rects = items.map((el) => el.getBoundingClientRect());
  const hasLayout = rects[0].width > 0 && rects[0].height > 0;

  const rows: number[][] = [];
  if (hasLayout) {
    let rowTop = -1e9;
    for (let i = 0; i < items.length; i++) {
      if (rows.length === 0 || Math.abs(rects[i].top - rowTop) > 20) {
        rows.push([i]);
        rowTop = rects[i].top;
      } else {
        rows[rows.length - 1].push(i);
      }
    }
  } else {
    for (let i = 0; i < items.length; i++) rows.push([i]);
  }

  let rIdx = 0;
  let cIdx = 0;
  for (let r = 0; r < rows.length; r++) {
    const c = rows[r].indexOf(idx);
    if (c >= 0) {
      rIdx = r;
      cIdx = c;
      break;
    }
  }

  if (dy !== 0) {
    if (rows.length === 1) {
      return (idx + dy + items.length) % items.length;
    }
    const nextR = (rIdx + dy + rows.length) % rows.length;
    const targetRow = rows[nextR];
    if (hasLayout) {
      const curCx = rects[idx].left + rects[idx].width * 0.5;
      let best = targetRow[0];
      let bestDist = Infinity;
      for (const cand of targetRow) {
        const d = Math.abs(rects[cand].left + rects[cand].width * 0.5 - curCx);
        if (d < bestDist) {
          bestDist = d;
          best = cand;
        }
      }
      return best;
    }
    return targetRow[Math.min(cIdx, targetRow.length - 1)];
  }

  if (dx !== 0) {
    return (idx + dx + items.length) % items.length;
  }
  return idx;
}

function updatePadStatus() {
  const gp = getActiveGamepad();
  if (gp) {
    padNote.textContent = 'Gamepad active: D-Pad / Stick navigate | A select | B back';
    padNote.style.color = '#9be8ff';
    padNote.style.display = '';
  } else {
    padNote.textContent = '';
    padNote.style.display = 'none';
  }
}
window.addEventListener('gamepadconnected', () => {
  uiUsingGamepad = true;
  updatePadStatus();
  syncGamepadChrome();
});
window.addEventListener('gamepaddisconnected', () => {
  if (!getActiveGamepad()) uiUsingGamepad = false;
  updatePadStatus();
  syncGamepadChrome();
});
window.addEventListener('pointerdown', () => {
  if (uiUsingGamepad) {
    uiUsingGamepad = false;
    syncGamepadChrome();
  }
}, { passive: true });
updatePadStatus();

// Lightweight shared Audio & BattlefrontLoader created up-front (NO 3D scene loaded until a mission is chosen!)
const audio = new Audio();
audio.setMusicBaseUrl(assetUrl('assets/music/'));
audio.setMusic('menu');
const unlockAudioOnce = () => {
  audio.unlockMusic();
};
window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
window.addEventListener('keydown', unlockAudioOnce, { passive: true });
window.addEventListener('touchstart', unlockAudioOnce, { passive: true });

const bfLoader = new BattlefrontLoader();
(window as unknown as { bfLoader: BattlefrontLoader }).bfLoader = bfLoader;

let game: Game | null = null;
let loadingPromise: Promise<Game | null> | null = null;

// Pre-launch option state so Options menu works immediately before 3D engine is loaded
const isMobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && innerWidth < 1024);
const menuPreview3d = new MenuPreview3D(menuPreview3dCanvas, saPlanetStage, menuOverlay, isMobileDevice);
const isTauriDesktopApp = Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
let savedGfx: GraphicsMode = isMobileDevice || isSmallScreen() ? 'mobile' : 'pc';
try {
  const g = localStorage.getItem('eo42_gfx_mode_v3');
  if (g === 'ultra_low' || g === 'mobile' || g === 'auto' || g === 'performance' || g === 'pc' || g === 'quality') savedGfx = g;
} catch {}

let probedGpuInfo: { label: string; isIntegratedOrSoftware: boolean } | null = null;
function getProbedGpuInfo(): { label: string; isIntegratedOrSoftware: boolean } {
  if (game) {
    return { label: game.gpuAdapterName, isIntegratedOrSoftware: game.isIntegratedOrSoftwareGpu };
  }
  if (probedGpuInfo) return probedGpuInfo;
  try {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const gl = c.getContext('webgl2', { powerPreference: 'high-performance' }) || c.getContext('webgl', { powerPreference: 'high-performance' });
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const raw = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
        : String(gl.getParameter(gl.RENDERER) || '');
      probedGpuInfo = formatGpuAdapterLabel(raw);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return probedGpuInfo;
    }
  } catch {}
  probedGpuInfo = { label: 'WebGL2 Hardware GPU', isIntegratedOrSoftware: false };
  return probedGpuInfo;
}

const pendingOpts = {
  graphicsMode: savedGfx,
  invertFlightY: true,
  shipCamMode: 'standard' as ShipCamMode,
  touchControlsMode: 'auto' as 'auto' | 'on' | 'off',
  vrRequested: false,
};

type MenuView = 'main' | 'campaign' | 'assault' | 'squadrons' | 'nonnah' | 'podrace' | 'coruscant' | 'options' | 'debug' | 'credits' | 'showcase' | 'changelog';
type MissionCategory = 'starfighter' | 'on_foot';
type SquadronMissionId =
  | RogueMissionId
  | 'nonnah'
  | 'corellia'
  | 'kile2'
  | 'scarif_battle'
  | 'sullust'
  | 'geonosis_jedi'
  | 'order66_campaign'
  | 'escape_order_campaign'
  | 'escape_order_tython'
  | 'tython_free_roam'
  | 'escape_order_monolith'
  | 'republic_commando';

interface SquadronMissionMeta {
  id: SquadronMissionId;
  category: MissionCategory;
  title: string;
  shortTitle: string;
  series: string;
  subtitle: string;
  description: string;
  accent: string;
  focus: GalaxyFocusId;
  actionLabel: string;
}

const ROGUE_CARD_ENTRIES: SquadronMissionMeta[] = ROGUE_MISSIONS.map((rm) => ({
  id: rm.id,
  category: 'starfighter' as const,
  title: rm.title,
  shortTitle: `M${String(rm.chapterNumber).padStart(2, '0')}: ${rm.shortTitle}`,
  series: rm.series,
  subtitle: rm.subtitle,
  description: rm.description,
  accent: rm.accent,
  focus: rm.destId,
  actionLabel: 'Select Ship & Deploy',
}));

const LEGACY_SQUADRON_MISSIONS: SquadronMissionMeta[] = [
  {
    id: 'scarif_battle',
    category: 'starfighter',
    title: 'Battle of Scarif: Rogue One',
    shortTitle: 'Battle of Scarif (~10m)',
    series: 'Rogue One / Cinematic 6-Act Battle',
    subtitle: 'Shield Gate / Hammerhead Ram / Beach AT-ACTs / Death Star',
    description: 'Disable the Shield Gate flak grid and ISD Persecutor, watch corvette Lightmaker crash two Star Destroyers into the planetary shield, clear AT-ACTs to transmit the plans from the Citadel, cover the Rebel fleet jump, and witness the Death Star ignition.',
    accent: '#42e8ff',
    focus: 'scarif',
    actionLabel: 'Select Ship & Deploy',
  },
  {
    id: 'nonnah',
    category: 'starfighter',
    title: 'The Search for the Nonnah',
    shortTitle: 'The Search for the Nonnah',
    series: 'Rogue Squadron 3D / Mission 03',
    subtitle: 'Chorax Fog Basin / X-Wing Briefing & Escort',
    description: 'Receive Admiral Ackbar X-Wing tactical briefing, locate the crashed Lambda shuttle Nonnah in the Chorax lake mist, defend it from walkers and TIE Bombers, and escort its liftoff.',
    accent: '#5cead8',
    focus: 'nonnah',
    actionLabel: 'Deploy',
  },
  {
    id: 'corellia',
    category: 'starfighter',
    title: 'Defection at Corellia',
    shortTitle: 'Defection at Corellia',
    series: 'Rogue Squadron 3D / Mission 04',
    subtitle: 'Coronet City Coastal Bay / Madine Escort',
    description: 'Fly above golden-hour Coronet City under a looming Star Destroyer, escort General Crix Madine defector Lambda shuttle past harbor turbolasers and TIE wings, and collapse the jamming blockade.',
    accent: '#ffbe66',
    focus: 'corellia',
    actionLabel: 'Deploy',
  },
  {
    id: 'kile2',
    category: 'starfighter',
    title: 'Assault on Kile II',
    shortTitle: 'Assault on Kile II',
    series: 'Rogue Squadron 3D / Mission 08',
    subtitle: 'Ochre Sandstone Canyons / Imperial Spaceport',
    description: 'Thread twisting red sandstone canyons to knock out 6 Imperial Sensor Arrays, storm the elevated Spaceport plateau, smash 6 Fuel Silos and 3 Sentinel Transports, and demolish the Command Center.',
    accent: '#ff9652',
    focus: 'kile2',
    actionLabel: 'Deploy',
  },
  {
    id: 'sullust',
    category: 'starfighter',
    title: 'Raid on Sullust',
    shortTitle: 'Raid on Sullust',
    series: 'Rogue Squadron 3D / Mission 14',
    subtitle: 'Volcanic Caldera / X-Wing Briefing & 3D Rebel Hangar',
    description: 'Receive Admiral Ackbar tactical briefing, deploy in the T-65B X-Wing or 3D Rebel Hangar fleet, collapse Sullust magma laser shields across 6 transmitters, and destroy 4 magma capacitors.',
    accent: '#ff8a46',
    focus: 'sullust',
    actionLabel: 'Deploy',
  },
  {
    id: 'geonosis_jedi',
    category: 'starfighter',
    title: 'Geonosis: Hammer and Anvil',
    shortTitle: 'Geonosis: Hammer and Anvil',
    series: 'Star Wars: Jedi Starfighter',
    subtitle: 'Adi Gallia & Nym vs Cavik Toth / 3D Republic Hangar',
    description: 'Launch from the 3D Republic Hangar in Adi Gallia Delta-7 or Jedi Interceptors, unleash chaining Force Lightning Storm, destroy Trihexalon depots with Nym, and defeat Cavik Toth.',
    accent: '#ff9a4a',
    focus: 'geonosis',
    actionLabel: 'Deploy',
  },
  {
    id: 'order66_campaign',
    category: 'on_foot',
    title: 'Order 66: Escape to the Ice Moon',
    shortTitle: 'Order 66',
    series: 'On Foot Story Campaign / 5 Acts',
    subtitle: 'Coruscant Temple -> Cyberpunk City -> Jungle -> Orbit -> Ice Moon',
    description: 'Survive Directive 66 with your lightsaber and 5 Force powers across 5 connected acts with auto-saving checkpoints, speeder bike chase, ARC-170 orbital escape, and the Ice Moon Holocron.',
    accent: '#7cc8ff',
    focus: 'order66',
    actionLabel: 'Deploy',
  },
  {
    id: 'republic_commando',
    category: 'on_foot',
    title: 'Republic Commando: Geonosis Hive',
    shortTitle: 'Republic Commando',
    series: 'First-Person Tactical Shooter / Delta Squad',
    subtitle: 'Boss, Sev, Fixer & Scorch / Dark Subterranean Hive',
    description: 'Crash-land in a burning LAAT/i inside Stalgasin Hive. Command Delta Squad through dark catacombs, wield the 3-mode DC-17m rifle & wrist vibroblade, breach the foundry blast door, and destroy 3 Core Conduits.',
    accent: '#5ee8ff',
    focus: 'rc_geonosis',
    actionLabel: 'Deploy',
  },
  {
    id: 'tython_free_roam',
    category: 'on_foot',
    title: 'Tython Free Roam',
    shortTitle: 'Tython Free Roam',
    series: 'Open World Sandbox / All Gear & Fleet Unlocked',
    subtitle: 'Mace Cliffside Sanctuary / All Rebel Base Starfighters / Temples & Patrols',
    description: 'Explore Planet Tython freely with zero forced story locks: Battle-Droid left arm, purified white lightsaber staff, all Force powers, Lightsaber Workbench, every Rebel Base starfighter unlocked, plus all Whills Temples, Imperial towns, Podrace circuit, and patrols active.',
    accent: '#68f2c8',
    focus: 'tython',
    actionLabel: 'Deploy',
  },
  {
    id: 'escape_order_campaign',
    category: 'on_foot',
    title: 'Escape the Order (Acts I - IV)',
    shortTitle: 'Escape the Order',
    series: 'Story Campaign / Playable Mace Windu',
    subtitle: 'Coruscant -> Republic Venator -> Ice Moon -> Tython -> Monolith Finale',
    description: 'Play as Mace Windu across all 4 Acts: survive Coruscant Level 1313 using only the Force, shatter a Republic Venator Star Destroyer in your Purple Eta-2, purify a Sith crystal on the Ice Moon, liberate Tython with your Battle-Droid left arm and Rebel Base, and ascend the Tython Monolith Summit to face the Shadow Master.',
    accent: '#c288ff',
    focus: 'escape_campaign',
    actionLabel: 'Deploy',
  },
  {
    id: 'escape_order_tython',
    category: 'on_foot',
    title: 'Act III: Planet Tython (Open World)',
    shortTitle: 'Act III: Planet Tython',
    series: 'Escape the Order / Direct Chapter Jump',
    subtitle: 'Whills Temples / Battle-Droid Arm / Chiss Inquisitors / AT-AT Boss',
    description: 'Jump directly into Act III on explorable Planet Tython: salvage a Battle-Droid left arm, duel Eleventh Sister & Twelfth Brother, liberate 3 Imperial towns to expand your Rebel Base fleet, race the Tython Podrace circuit, and Force-topple an Imperial AT-AT off the stormy western cliffs.',
    accent: '#78ecff',
    focus: 'tython',
    actionLabel: 'Deploy',
  },
  {
    id: 'escape_order_monolith',
    category: 'on_foot',
    title: 'Act IV: Tython Monolith Summit',
    shortTitle: 'Act IV: Tython Monolith',
    series: 'Escape the Order / Act IV Climax',
    subtitle: 'Tython Summit / Grand Admiral Thrawn / 3-Phase Shadow Master Duel',
    description: 'Ascend Tython far-side summit with your Battle-Droid arm and Purified White Lightsaber Staff. Confront Grand Admiral Thrawn at the obsidian altar, uncover the true Shadow Master behind the Empire, and duel across 3 For-Honor phases to decide the fate of the Whills.',
    accent: '#ff5670',
    focus: 'monolith',
    actionLabel: 'Deploy',
  },
];

const SQUADRON_MISSIONS: SquadronMissionMeta[] = [
  LEGACY_SQUADRON_MISSIONS[0],
  ...ROGUE_CARD_ENTRIES.filter((r) => r.id === 'rs_mos_eisley' || r.id === 'rs_barkhesh'),
  LEGACY_SQUADRON_MISSIONS[1],
  LEGACY_SQUADRON_MISSIONS[2],
  ...ROGUE_CARD_ENTRIES.filter((r) => r.id === 'rs_gerrard' || r.id === 'rs_jade_moon' || r.id === 'rs_imperial_construction'),
  LEGACY_SQUADRON_MISSIONS[3],
  ...ROGUE_CARD_ENTRIES.filter((r) => r.id === 'rs_taloraan' || r.id === 'rs_fest' || r.id === 'rs_chandril' || r.id === 'rs_mon_calamari' || r.id === 'rs_kessel'),
  LEGACY_SQUADRON_MISSIONS[4],
  ...ROGUE_CARD_ENTRIES.filter((r) => r.id === 'rs_thyferra' || r.id === 'rs_beggars_canyon'),
  ...LEGACY_SQUADRON_MISSIONS.slice(5),
];

let selectedMissionCategory: MissionCategory = 'starfighter';
const getMissionsInCategory = (cat: MissionCategory = selectedMissionCategory) =>
  SQUADRON_MISSIONS.filter((m) => m.category === cat);

let currentView: MenuView = 'main';
let assaultStep = 0; // 0: Era -> 1: Planet -> 2: Faction -> 3: Starfighter
const SA_PLANET_SHORT_NAMES: Record<AssaultMapId, string> = {
  star_forge: 'Star Forge',
  korriban_orbit: 'Korriban',
  coruscant: 'Coruscant',
  geonosis: 'Geonosis',
  naboo: 'Naboo',
  kamino: 'Kamino',
  lucrehulk_dock: 'Orbital Ring-Dock',
  death_star: 'Death Star',
  hoth: 'Hoth',
  cloud_city: 'Bespin (Sunset)',
  cloud_city_day: 'Bespin (Day)',
  scarif: 'Scarif',
  endor_executor: 'Endor',
  asteroid_cove: 'Asteroid Cove',
  starkiller_base: 'Starkiller Base',
  supremacy_battle: 'Crait / Supremacy',
  vong_coruscant: 'Coruscant Siege',
  vong_worldship: 'Vong Worldship',
};
const getAssaultFactionLabel = (era: AssaultEra, mapId: AssaultMapId, fac: AssaultFaction): string => {
  if (mapId === 'naboo') return fac === 'alliance' ? 'Royal Naboo' : 'Trade Federation';
  const e = ASSAULT_ERAS.find((x) => x.id === era) ?? ASSAULT_ERAS[0];
  return fac === 'alliance' ? e.allianceName : e.empireName;
};
let podraceStep = 0; // 0: Circuit -> 1: Podracer
const BONUS_ERAS_KEY = 'order42_bonus_eras';
let bonusErasEnabled = (() => {
  try {
    return localStorage.getItem(BONUS_ERAS_KEY) !== '0';
  } catch {
    return true;
  }
})();
const getVisibleAssaultEras = () => ASSAULT_ERAS.filter((e) => bonusErasEnabled || !e.bonusPack);
let selectedEra: AssaultEra = 'clone_wars';
let selectedMap: AssaultMapId = 'coruscant';
let selectedFaction: AssaultFaction = 'alliance';
let selectedShip: ShipVariant = 'arc170';
let selectedAssaultSplit: AssaultSplitscreenMode = 'off';
let selectedAssaultP2Ship: ShipVariant = 'v19';
let selectedSquadronMission: SquadronMissionId = 'nonnah';
const NONNAH_REBEL_SHIPS = ASSAULT_SHIPS.filter((s) => s.era === 'gcw' && s.faction === 'alliance' && (!s.mapId || s.variant === 'snowspeeder'));
const JEDI_RESPAWN_SHIPS = ASSAULT_SHIPS.filter((s) => s.era === 'clone_wars' && s.faction === 'alliance' && !s.mapId);
const getEraAssaultMaps = (era: AssaultEra = selectedEra) =>
  ASSAULT_MAPS.filter((m) => m.era === era);
const ensureMapMatchesEra = () => {
  const eraMaps = getEraAssaultMaps(selectedEra);
  if (!eraMaps.some((m) => m.id === selectedMap) && eraMaps.length > 0) {
    selectedMap = eraMaps[0].id;
  }
};
const getMapAssaultShips = (era: AssaultEra, fac: AssaultFaction, map: AssaultMapId = selectedMap) =>
  getCanonMapShips(era, fac, map);
let selectedNonnahShip: ShipVariant = 'starfighter';
let pendingRebelMission: 'nonnah' | 'corellia' | 'kile2' | 'scarif_battle' | RogueMissionId = 'nonnah';
let selectedPodraceCircuit: PodraceCircuitId = 'boonta_eve';
let selectedPodracer: PodracerId = 'anakin';
let selectedPodraceSplit = false;
let selectedPodracerP2: PodracerId = 'sebulba';
let assaultShipPickerOpen = false;
let hangarOverlayOpen = false;
let briefingOpen = false;
let briefingMission: 'sullust' | 'nonnah' | 'corellia' | 'kile2' = 'sullust';
let briefingFromHangar = false;
let briefingFocusIdx = 3;
let briefingHoloRaf = 0;

type RogueMedalTier = 'BRONZE' | 'SILVER' | 'GOLD';
const MEDAL_RANK: Record<RogueMedalTier, number> = { BRONZE: 1, SILVER: 2, GOLD: 3 };
const MEDAL_STORAGE_KEY = 'eo42_squadron_medals_v1';

function loadSavedSquadronMedals(): Partial<Record<SquadronMissionId, RogueMedalTier>> {
  try {
    const raw = localStorage.getItem(MEDAL_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<Record<SquadronMissionId, RogueMedalTier>>;
  } catch {
    return {};
  }
}

function recordSquadronMedal(id: SquadronMissionId, tier: RogueMedalTier): void {
  const cur = loadSavedSquadronMedals();
  const prev = cur[id];
  if (!prev || MEDAL_RANK[tier] > MEDAL_RANK[prev]) {
    cur[id] = tier;
    try {
      localStorage.setItem(MEDAL_STORAGE_KEY, JSON.stringify(cur));
    } catch {
      // ignore storage quota errors
    }
  }
}

function formatClockMmSs(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function buildRogueMedalSvg(tier: RogueMedalTier): string {
  const pal =
    tier === 'GOLD'
      ? { hi: '#fff7be', mid: '#f3b72b', lo: '#8c5606', rim: '#ffe680', crest: '#fff8cf' }
      : tier === 'SILVER'
        ? { hi: '#ffffff', mid: '#b5c8de', lo: '#4e6278', rim: '#e4f1ff', crest: '#f5faff' }
        : { hi: '#ffe0c2', mid: '#c6733b', lo: '#612d0e', rim: '#f3b787', crest: '#ffe8d1' };
  return `
    <svg viewBox="0 0 108 132" width="108" height="132" aria-label="${tier} Medal">
      <defs>
        <linearGradient id="medDiscG" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${pal.hi}"/>
          <stop offset="48%" stop-color="${pal.mid}"/>
          <stop offset="100%" stop-color="${pal.lo}"/>
        </linearGradient>
        <linearGradient id="medInnerG" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${pal.lo}"/>
          <stop offset="52%" stop-color="${pal.mid}"/>
          <stop offset="100%" stop-color="${pal.hi}"/>
        </linearGradient>
      </defs>
      <!-- Rogue Squadron Crimson & Gold Military Suspension Ribbon -->
      <polygon points="31,2 77,2 69,46 39,46" fill="#8e1b1b" stroke="rgba(255,220,140,0.45)" stroke-width="1"/>
      <polygon points="39,2 45,2 44,46 40,46" fill="#f0b83a"/>
      <polygon points="63,2 69,2 68,46 64,46" fill="#f0b83a"/>
      <rect x="35" y="43" width="38" height="6" rx="2" fill="url(#medDiscG)" stroke="${pal.lo}" stroke-width="1"/>
      <circle cx="54" cy="52" r="4.5" fill="none" stroke="url(#medDiscG)" stroke-width="2.4"/>
      <!-- Embossed Medallion Outer Bevel & Inner Recessed Disc -->
      <circle cx="54" cy="86" r="37" fill="url(#medDiscG)" stroke="${pal.rim}" stroke-width="1.6"/>
      <circle cx="54" cy="86" r="31.5" fill="url(#medInnerG)" stroke="${pal.lo}" stroke-width="1.2"/>
      <circle cx="54" cy="86" r="27.5" fill="none" stroke="${pal.hi}" stroke-width="0.9" stroke-dasharray="3.2 2.2" opacity="0.75"/>
      <!-- Raised Rebel Alliance Phoenix Starbird Emblem -->
      <path d="M54 61 C56 68, 57 74, 55.8 81 C59 80, 63 76, 65 70 C65.5 67, 64 63, 61.5 60.5 C69.5 64, 75 72.5, 74.5 82.5 C74 93.5, 65.2 102.5, 54 103.5 C42.8 102.5, 34 93.5, 33.5 82.5 C33 72.5, 38.5 64, 46.5 60.5 C44 63, 42.5 67, 43 70 C45 76, 49 80, 52.2 81 C51 74, 52 68, 54 61 Z"
            fill="${pal.crest}" stroke="${pal.lo}" stroke-width="1.1"/>
      <polygon points="54,57 57.5,64.5 54,62.5 50.5,64.5" fill="${pal.hi}"/>
    </svg>
  `;
}

function showRogueSquadronMedalCeremony(
  missionId: SquadronMissionId,
  tier: RogueMedalTier,
  stats: { label: string; value: string }[],
  nextHint: string,
): void {
  recordSquadronMedal(missionId, tier);
  renderSquadronMissions();
  audio.setMusicOverride('victory');
  audio.setMusic('victory');

  mcMedalSvgBox.innerHTML = buildRogueMedalSvg(tier);
  mcMedalTierLabel.className = `mcMedalTierLabel ${tier.toLowerCase()}`;
  mcMedalTierLabel.textContent = `${tier} MEDAL AWARDED`;
  mcMedalGrid.innerHTML = stats
    .map(
      (s) => `
      <div class="mcStatCell">
        <div class="mcStatVal">${s.value}</div>
        <div class="mcStatLbl">${s.label}</div>
      </div>`,
    )
    .join('');
  mcNextTarget.textContent = nextHint;
  mcMedalShowcase.classList.add('active');
}

function clearRogueSquadronMedalCeremony(): void {
  mcMedalShowcase.classList.remove('active');
  if (audio.getMusicOverride() === 'victory') {
    audio.setMusicOverride(null);
  }
}

// ----------------------------------------------------------------------------
// Rogue Squadron 3D X-Wing Wireframe Hologram Renderer & Admiral Ackbar Briefing
// ----------------------------------------------------------------------------
const XWING_HOLO_SEGMENTS: readonly [readonly [number, number, number], readonly [number, number, number]][] = (() => {
  const segs: [[number, number, number], [number, number, number]][] = [];
  const add = (a: [number, number, number], b: [number, number, number]) => segs.push([a, b]);
  const mirrorX = (a: [number, number, number], b: [number, number, number]) => {
    add(a, b);
    add([-a[0], a[1], a[2]], [-b[0], b[1], b[2]]);
  };
  // Long tapered Incom T-65B fuselage & nose cone (Z = +4.8 nose -> -3.1 tail)
  mirrorX([0.14, 0.04, 4.85], [0.42, 0.24, 1.85]);
  mirrorX([0.14, -0.10, 4.85], [0.46, -0.28, 1.85]);
  mirrorX([0.42, 0.24, 1.85], [0.58, 0.34, -2.85]);
  mirrorX([0.46, -0.28, 1.85], [0.62, -0.36, -2.85]);
  add([-0.14, 0.04, 4.85], [0.14, 0.04, 4.85]);
  add([-0.58, 0.34, -2.85], [0.58, 0.34, -2.85]);
  add([-0.62, -0.36, -2.85], [0.62, -0.36, -2.85]);
  // Faceted Rebel cockpit canopy & R2 astromech dome
  mirrorX([0.28, 0.24, 1.95], [0.22, 0.68, 0.85]);
  mirrorX([0.22, 0.68, 0.85], [0.22, 0.66, -0.35]);
  mirrorX([0.22, 0.66, -0.35], [0.34, 0.32, -1.05]);
  add([-0.22, 0.68, 0.85], [0.22, 0.68, 0.85]);
  add([-0.22, 0.66, -0.35], [0.22, 0.66, -0.35]);
  // R2 Astromech dome behind canopy
  for (let i = 0; i < 8; i++) {
    const a0 = (i / 8) * Math.PI * 2;
    const a1 = ((i + 1) / 8) * Math.PI * 2;
    add([Math.cos(a0) * 0.22, 0.52, -1.35 + Math.sin(a0) * 0.22], [Math.cos(a1) * 0.22, 0.52, -1.35 + Math.sin(a1) * 0.22]);
  }
  // 4 Locked-Open Attack S-Foils + 4L4 Fusial Turbines + Wingtip KX9 Laser Cannons
  for (const sy of [1, -1]) {
    const wy0 = sy * 0.24;
    const wyTip = sy * 1.48;
    // Wing leading, trailing & tip edges
    mirrorX([0.58, wy0, 0.05], [4.55, wyTip, -0.55]);
    mirrorX([0.58, wy0, -2.55], [4.55, wyTip, -2.45]);
    mirrorX([4.55, wyTip, -0.55], [4.55, wyTip, -2.45]);
    // Mid-wing structural rib
    mirrorX([2.45, (wy0 + wyTip) * 0.5, -0.25], [2.45, (wy0 + wyTip) * 0.5, -2.50]);
    // Cylindrical 4L4 engine intake & nozzle
    const ex = 1.12;
    const ey = sy * 0.54;
    mirrorX([ex - 0.26, ey + 0.24, 0.35], [ex - 0.22, ey + 0.22, -3.15]);
    mirrorX([ex + 0.26, ey + 0.24, 0.35], [ex + 0.22, ey + 0.22, -3.15]);
    mirrorX([ex - 0.26, ey - 0.24, 0.35], [ex - 0.22, ey - 0.22, -3.15]);
    mirrorX([ex + 0.26, ey - 0.24, 0.35], [ex + 0.22, ey - 0.22, -3.15]);
    // Wingtip Taim & Bak KX9 laser cannon barrel + crescent flashback suppressor
    mirrorX([4.55, wyTip, -2.45], [4.55, wyTip, 2.95]);
    mirrorX([4.42, wyTip + 0.14, 2.75], [4.68, wyTip - 0.14, 2.75]);
  }
  return segs;
})();

function drawXWingBriefingHologram(nowMs: number): void {
  const ctx = briefingHoloCanvas.getContext('2d');
  if (!ctx) return;
  const W = briefingHoloCanvas.width;
  const H = briefingHoloCanvas.height;
  ctx.clearRect(0, 0, W, H);

  const t = nowMs * 0.001;
  const cx = W * 0.5;
  const cy = H * 0.54;

  // Holotable concentric range rings & crosshairs
  ctx.save();
  ctx.strokeStyle = 'rgba(72, 198, 255, 0.22)';
  ctx.lineWidth = 1;
  for (const r of [64, 112, 158]) {
    ctx.beginPath();
    ctx.ellipse(cx, cy + 44, r, r * 0.28, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx - 172, cy + 44);
  ctx.lineTo(cx + 172, cy + 44);
  ctx.stroke();

  // 3D rotation matrix (slow heroic Rogue Squadron 3D turntable yaw + slight tactical pitch)
  const yaw = t * 0.72 + 0.55;
  const pitch = 0.28 + Math.sin(t * 0.6) * 0.06;
  const cyaw = Math.cos(yaw);
  const syaw = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  const proj = (p: readonly [number, number, number]): [number, number, number] => {
    const x1 = p[0] * cyaw + p[2] * syaw;
    const z1 = -p[0] * syaw + p[2] * cyaw;
    const y2 = p[1] * cp - z1 * sp;
    const z2 = p[1] * sp + z1 * cp;
    const scale = 258 / (11.5 - z2);
    return [cx + x1 * scale, cy - y2 * scale - 8, z2];
  };

  // Glowing cyan wireframe X-Wing outer halo + crisp bright core
  for (const pass of [0, 1]) {
    ctx.strokeStyle = pass === 0 ? 'rgba(42, 186, 255, 0.30)' : 'rgba(176, 244, 255, 0.92)';
    ctx.lineWidth = pass === 0 ? 3.2 : 1.25;
    ctx.beginPath();
    for (let i = 0; i < XWING_HOLO_SEGMENTS.length; i++) {
      const [a, b] = XWING_HOLO_SEGMENTS[i];
      const pa = proj(a);
      const pb = proj(b);
      ctx.moveTo(pa[0], pa[1]);
      ctx.lineTo(pb[0], pb[1]);
    }
    ctx.stroke();
  }

  // Upper-right mini target schematic (Sullust Magma Shield Dome + 6 Pylons, or Chorax Lagoon Shuttle)
  const tx = W - 56;
  const ty = 46;
  ctx.strokeStyle = briefingMission === 'sullust' ? 'rgba(255, 152, 68, 0.78)' : 'rgba(116, 232, 255, 0.78)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(tx, ty, 24, Math.PI, 0);
  ctx.ellipse(tx, ty, 24, 7, 0, 0, Math.PI * 2);
  ctx.stroke();
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + t * 0.5;
    const px = tx + Math.cos(a) * 31;
    const py = ty + Math.sin(a) * 9;
    ctx.fillStyle = briefingMission === 'sullust' ? '#ffb45c' : '#86ecff';
    ctx.fillRect(px - 1.5, py - 5, 3, 5);
  }

  // Animated holographic scanline sweep
  const scanY = ((t * 68) % (H + 24)) - 12;
  const grad = ctx.createLinearGradient(0, scanY - 12, 0, scanY + 12);
  grad.addColorStop(0, 'rgba(110, 228, 255, 0)');
  grad.addColorStop(0.5, 'rgba(140, 238, 255, 0.16)');
  grad.addColorStop(1, 'rgba(110, 228, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, scanY - 12, W, 24);
  ctx.restore();

  rbWave.classList.toggle('idle', !audio.isAckbarSpeaking());
  if (briefingOpen) {
    briefingHoloRaf = requestAnimationFrame(drawXWingBriefingHologram);
  }
}

const briefingBtns: HTMLButtonElement[] = [rbBackBtn, rbVoiceBtn, rbHangarBtn, rbDeployXwingBtn];
const getVisibleBriefingBtns = (): HTMLButtonElement[] =>
  briefingBtns.filter((b) => b.style.display !== 'none');
const syncBriefingFocus = (idx = briefingFocusIdx) => {
  const vis = getVisibleBriefingBtns();
  briefingBtns.forEach((b) => b.classList.remove('sel'));
  if (!vis.length) {
    briefingFocusIdx = 0;
    return;
  }
  briefingFocusIdx = ((idx % vis.length) + vis.length) % vis.length;
  vis[briefingFocusIdx]?.classList.add('sel');
};
briefingBtns.forEach((b) =>
  b.addEventListener('mouseenter', () => {
    const idx = getVisibleBriefingBtns().indexOf(b);
    if (idx >= 0) syncBriefingFocus(idx);
  }),
);

function playCurrentBriefingVoice(): void {
  if (briefingMission === 'corellia') {
    audio.stopAckbarVoice();
    return;
  }
  const clip =
    briefingMission === 'sullust'
      ? 'ackbar_sullust_brief'
      : briefingMission === 'kile2'
        ? 'ackbar_kile2_brief'
        : 'ackbar_nonnah_brief';
  audio.playAckbarVoice(clip);
}

function openSquadronBriefing(mission: 'sullust' | 'nonnah' | 'corellia' | 'kile2', fromHangar = false): void {
  briefingMission = mission;
  briefingFromHangar = fromHangar;
  briefingOpen = true;

  if (mission === 'sullust') {
    rbHoloLabel.textContent = 'Tactical Hologram // T-65B X-Wing';
    rbTheaterTag.textContent = 'Sullust Volcanic Caldera';
    rbSpeaker.textContent = 'Admiral Ackbar // Rebel Flagship Home One';
    rbSeries.textContent = 'Rogue Squadron 3D / Mission 14';
    rbTitle.textContent = 'Raid on Sullust';
    rbTranscript.textContent =
      "Rogue Squadron, this is Admiral Ackbar. Moff Seerdon has fortified an Imperial geothermal facility deep inside Sullust's volcanic caldera, powering fleet shields across the sector. Pilot your X-Wing through the canyon, knock out the four radar outposts, destroy all six magma laser shield transmitters to collapse the deflector dome, eliminate the four magma capacitors, and intercept Seerdon's escaping shuttles. May the Force be with you.";
    rbObjList.innerHTML = [
      '01 Destroy 4 Canyon Radars',
      '02 Collapse 6 Magma Shield Pylons',
      '03 Smash 4 Magma Capacitors',
      '04 Intercept 3 Escape Shuttles',
    ]
      .map((s) => `<div class="rbObjItem">${s}</div>`)
      .join('');
    rbMedalHint.textContent = 'Gold Medal Target: Under 3:40 | 26+ Imperial Kills | 0 Craft Losses';
    rbHangarBtn.textContent = fromHangar ? 'Return to 3D Hangar' : 'Select Craft in 3D Hangar';
  } else if (mission === 'corellia') {
    rbHoloLabel.textContent = 'Tactical Hologram // T-65B X-Wing';
    rbTheaterTag.textContent = 'Coronet City Coastal Bay';
    rbSpeaker.textContent = 'Rebel Alliance Intelligence // Rogue Squadron';
    rbSeries.textContent = 'Rogue Squadron 3D / Mission 04';
    rbTitle.textContent = 'Defection at Corellia';
    rbTranscript.textContent =
      'Rogue Squadron tactical briefing: Imperial General Crix Madine is defecting from Coronet Spaceport with vital Imperial intelligence. Rendezvous with his Lambda shuttle over Coronet Bay, eliminate harbor turbolasers, AT-PT patrols, and TIE Interceptor/Bomber wings, and destroy the 3 harbor jamming pylons so Madine punches cleanly to hyperspace!';
    rbObjList.innerHTML = [
      '01 Escort Madine Lambda Shuttle',
      '02 Clear Harbor Turbolasers & AT-PTs',
      '03 Collapse 3 Blockade Jammers',
      '04 Squadron Sky Rendezvous Jump',
    ]
      .map((s) => `<div class="rbObjItem">${s}</div>`)
      .join('');
    rbMedalHint.textContent = 'Gold Medal Target: 72%+ Shuttle Hull | 16+ Imperial Kills | 0 Craft Losses';
    rbHangarBtn.textContent = 'Choose Rebel Starfighter';
  } else if (mission === 'kile2') {
    rbHoloLabel.textContent = 'Tactical Hologram // T-65B X-Wing';
    rbTheaterTag.textContent = 'Kile II Sandstone Canyons';
    rbSpeaker.textContent = 'Admiral Ackbar // Rebel Alliance Command';
    rbSeries.textContent = 'Rogue Squadron 3D / Mission 08';
    rbTitle.textContent = 'Assault on Kile II';
    rbTranscript.textContent =
      'Rogue Squadron, Admiral Ackbar here. Imperial Intelligence operates a heavily fortified spaceport beyond the 4,400-meter ochre canyons of Kile II. Fly low through the sandstone gorge to destroy 6 Imperial Sensor Arrays, storm the Spaceport mesa to eliminate 6 fuel silos, 3 Sentinel transports, and 2 shield relays, then smash the Imperial Command Center and its Gozanti cruiser escorts!';
    rbObjList.innerHTML = [
      '01 Destroy 6 Canyon Sensor Arrays',
      '02 Smash 6 Silos, 3 Sentinels & 2 Relays',
      '03 Demolish 540 HP Command & Gozantis',
      '04 High-Altitude Skyward Extraction',
    ]
      .map((s) => `<div class="rbObjItem">${s}</div>`)
      .join('');
    rbMedalHint.textContent = 'Gold Medal Target: Under 4:50 | 24+ Imperial Kills | 0 Craft Losses';
    rbHangarBtn.textContent = 'Choose Rebel Starfighter';
  } else {
    rbHoloLabel.textContent = 'Tactical Hologram // T-65B X-Wing';
    rbTheaterTag.textContent = 'Chorax Fog Lagoons';
    rbSpeaker.textContent = 'Admiral Ackbar // Rebel Alliance Command';
    rbSeries.textContent = 'Rogue Squadron 3D / Mission 03';
    rbTitle.textContent = 'The Search for the Nonnah';
    rbTranscript.textContent =
      'Rogue Squadron, Admiral Ackbar speaking. Our supply shuttle Nonnah has crashed in the fog-shrouded lagoons of Chorax carrying vital Imperial cipher cores. Launch in your X-Wing, locate the downed shuttle in the mist, and protect its crew from Imperial walkers and TIE Bombers until they lift off into hyperspace!';
    rbObjList.innerHTML = [
      '01 Recon Chorax Fog Basin',
      '02 Destroy 3 Imperial Walkers',
      '03 Intercept TIE Bomber Waves',
      '04 Escort Nonnah to Hyperspace',
    ]
      .map((s) => `<div class="rbObjItem">${s}</div>`)
      .join('');
    rbMedalHint.textContent = 'Gold Medal Target: 72%+ Nonnah Hull | 18+ Imperial Kills | Under 3:15';
    rbHangarBtn.textContent = 'Choose Rebel Starfighter';
  }

  rbVoiceBtn.style.display = mission === 'corellia' ? 'none' : '';
  audio.setMusicOverride('hangar');
  audio.setMusic('hangar');
  playCurrentBriefingVoice();

  const visBtns = getVisibleBriefingBtns();
  syncBriefingFocus(Math.max(0, visBtns.length - 1));
  briefingOverlay.style.display = 'flex';
  cancelAnimationFrame(briefingHoloRaf);
  briefingHoloRaf = requestAnimationFrame(drawXWingBriefingHologram);
}

function closeSquadronBriefing(stopVoice = true): void {
  if (!briefingOpen) return;
  briefingOpen = false;
  briefingOverlay.style.display = 'none';
  cancelAnimationFrame(briefingHoloRaf);
  if (stopVoice) audio.stopAckbarVoice();
  if (audio.getMusicOverride() === 'hangar') {
    audio.setMusicOverride(null);
  }
}
let respawnShipChoice: ShipVariant = 'starfighter';
let respawnShipOpts: typeof ASSAULT_SHIPS = [];

/** Automatic dual-path image fallback (`./assets/...` <-> `./public/assets/...`) so planet/backdrop images never 404. */
function bindImgFallback(img: HTMLImageElement | null) {
  if (!img || img.dataset.fbBound === '1') return;
  img.dataset.fbBound = '1';
  img.addEventListener('error', () => {
    if (img.dataset.fbTried === '1') return;
    img.dataset.fbTried = '1';
    const cur = img.getAttribute('src') || '';
    if (!cur) return;
    if (cur.includes('/public/')) {
      img.src = cur.replace('/public/', '/');
    } else if (cur.startsWith('./assets/')) {
      img.src = `./public/${cur.slice(2)}`;
    } else if (cur.includes('assets/')) {
      img.src = cur.replace('assets/', 'public/assets/');
    }
  });
}

function setImgWithFallback(img: HTMLImageElement | null, url: string) {
  if (!img) return;
  bindImgFallback(img);
  if (img.getAttribute('src') !== url) {
    delete img.dataset.fbTried;
    img.src = url;
  }
}

let hoverPreview: {
  preview: MenuPreviewSpec;
  title: string;
  sub: string;
  focus?: GalaxyFocusId;
  podSpec?: PodracerSpec;
  speederSpec?: AirspeederSpec;
} | null = null;

let coruscantStep = 0;
let selectedCoruscantMode: CoruscantModeKind = 'chase';
let selectedAirspeeder: AirspeederId = 'xj6';
let showcaseSelectedCategory: ShowcaseCategoryId | null = null;

const syncSpeederStatBars = (sp: AirspeederSpec | null) => {
  if (!sp) {
    saPodStats.style.display = 'none';
    return;
  }
  saPodStats.style.display = 'flex';
  const applyRow = (bar: HTMLElement, valEl: HTMLElement, n: number) => {
    bar.style.width = `${Math.max(8, Math.min(100, n))}%`;
    bar.style.backgroundColor = sp.accent;
    valEl.textContent = String(n);
  };
  applyRow(podStatSpeed, podValSpeed, sp.uiStats.speed);
  applyRow(podStatHandling, podValHandling, sp.uiStats.handling);
  applyRow(podStatStability, podValStability, sp.uiStats.stability);
  applyRow(podStatBoost, podValBoost, sp.uiStats.boost);
};

const syncPodStatBars = (sp: PodracerSpec | null) => {
  if (!sp) {
    saPodStats.style.display = 'none';
    return;
  }
  saPodStats.style.display = 'flex';
  const applyRow = (bar: HTMLElement, valEl: HTMLElement, n: number) => {
    bar.style.width = `${Math.max(8, Math.min(100, n))}%`;
    bar.style.backgroundColor = sp.accent;
    valEl.textContent = String(n);
  };
  applyRow(podStatSpeed, podValSpeed, sp.stats.speed);
  applyRow(podStatHandling, podValHandling, sp.stats.handling);
  applyRow(podStatStability, podValStability, sp.stats.stability);
  applyRow(podStatBoost, podValBoost, sp.stats.boost);
};

const updateAssaultPreview = () => {
  if (
    currentView !== 'assault' &&
    currentView !== 'campaign' &&
    currentView !== 'squadrons' &&
    currentView !== 'nonnah' &&
    currentView !== 'podrace' &&
    currentView !== 'coruscant' &&
    currentView !== 'showcase'
  ) {
    saPodStats.style.display = 'none';
    saPlanetStage.style.display = 'none';
    menuPreview3d.syncVisible();
    return;
  }
  if (currentView === 'assault') {
    saPodStats.style.display = 'none';
    saPlanetStage.style.display = 'none';
    galaxyFx.setFocus(selectedMap, false);
    menuPreview3d.syncVisible();
    return;
  }
  let preview: MenuPreviewSpec | null = null;
  let title = '';
  let sub = '';
  const activeCircuit = PODRACE_CIRCUITS.find((c) => c.id === selectedPodraceCircuit) ?? PODRACE_CIRCUITS[0];
  const resolveRebelMissionFocus = (): GalaxyFocusId =>
    pendingRebelMission === 'scarif_battle'
      ? 'scarif'
      : isRogueMissionId(pendingRebelMission)
        ? getRogueMissionSpec(pendingRebelMission).destId
        : pendingRebelMission;
  let focus: GalaxyFocusId =
    currentView === 'nonnah'
      ? resolveRebelMissionFocus()
      : currentView === 'coruscant'
        ? 'coruscant'
        : currentView === 'podrace'
          ? (activeCircuit.id === 'malastare_100' ? 'malastare' : 'tatooine')
          : currentView === 'showcase'
            ? 'none'
            : selectedMap;

  if (currentView === 'campaign') {
    syncPodStatBars(null);
    if (hoverPreview) {
      preview = hoverPreview.preview;
      title = hoverPreview.title;
      sub = hoverPreview.sub;
      focus = hoverPreview.focus ?? 'escape_campaign';
    } else {
      preview = { kind: 'planet', mapId: 'coruscant' };
      title = 'Story Campaign: Escape the Order';
      sub = '';
      focus = 'escape_campaign';
    }
  } else if (currentView === 'showcase') {
    syncPodStatBars(null);
    if (hoverPreview) {
      preview = hoverPreview.preview;
      title = hoverPreview.title;
      sub = hoverPreview.sub;
    } else if (showcaseSelectedCategory) {
      const cat = SHOWCASE_CATEGORIES.find((c) => c.id === showcaseSelectedCategory) ?? SHOWCASE_CATEGORIES[0];
      const items = getShowcaseItemsByCategory(cat.id);
      const first = items[0];
      if (first) {
        preview = { kind: 'showcase', itemId: first.id };
        title = first.name;
        sub = `${first.faction} / ${first.role}`;
      }
    } else {
      const cat = SHOWCASE_CATEGORIES[0];
      preview = { kind: 'showcase', itemId: cat.heroItemId };
      title = cat.name;
      sub = cat.subtitle;
    }
    focus = 'none';
  } else if (currentView === 'coruscant') {
    const activeMode = CORUSCANT_MODES.find((m) => m.id === selectedCoruscantMode) ?? CORUSCANT_MODES[0];
    if (coruscantStep === 0 && !hoverPreview?.speederSpec) {
      syncPodStatBars(null);
      preview = hoverPreview?.preview ?? { kind: 'planet', mapId: 'coruscant' };
      title = hoverPreview?.title ?? activeMode.name;
      sub = hoverPreview?.sub ?? `${activeMode.subtitle} - ${activeMode.stats}`;
      focus = 'coruscant';
    } else {
      const sp = hoverPreview?.speederSpec ?? (AIRSPEEDER_ROSTER.find((s) => s.id === selectedAirspeeder) ?? AIRSPEEDER_ROSTER[0]);
      preview = hoverPreview?.preview ?? { kind: 'speeder', id: sp.id };
      title = hoverPreview?.title ?? `${sp.pilotName} - ${sp.name}`;
      sub = hoverPreview?.sub ?? `${sp.role} / ${sp.weapons}`;
      focus = 'coruscant';
      syncSpeederStatBars(sp);
    }
  } else if (currentView === 'podrace') {
    if (podraceStep === 0 && !hoverPreview?.podSpec) {
      syncPodStatBars(null);
      preview = hoverPreview?.preview ?? {
        kind: 'planet',
        mapId: activeCircuit.id === 'malastare_100' ? 'malastare' : 'tatooine',
      };
      title = hoverPreview?.title ?? `${activeCircuit.planet}: ${activeCircuit.name}`;
      sub = hoverPreview?.sub ?? `${activeCircuit.subtitle} - ${activeCircuit.stats}`;
      focus = hoverPreview?.focus ?? activeCircuit.galaxyFocus;
    } else {
      const p = hoverPreview?.podSpec ?? getPodracerSpec(selectedPodracer);
      preview = hoverPreview?.preview ?? { kind: 'podracer', id: p.id };
      title = hoverPreview?.title ?? `${p.pilotName} - ${p.craftName}`;
      sub = hoverPreview?.sub ?? `${activeCircuit.name} / ${p.role}`;
      focus = activeCircuit.galaxyFocus;
      syncPodStatBars(p);
    }
  } else if (currentView === 'squadrons') {
    syncPodStatBars(null);
    const m = SQUADRON_MISSIONS.find((x) => x.id === selectedSquadronMission) ?? SQUADRON_MISSIONS[0];
    const campSaved = m.id === 'escape_order_campaign' ? EscapeOrderCampaign.getSavedCheckpoint() : null;
    preview = hoverPreview?.preview ?? { kind: 'mission', id: m.id };
    title = hoverPreview?.title ?? m.shortTitle;
    sub = '';
    focus = hoverPreview?.focus ?? (m.id === 'escape_order_campaign' && campSaved && campSaved.cp >= 9 ? 'monolith' : m.focus);
  } else {
    syncPodStatBars(null);
    if (currentView === 'nonnah') {
      if (hoverPreview) {
        preview = hoverPreview.preview;
        title = hoverPreview.title;
        sub = hoverPreview.sub;
        focus = hoverPreview.focus ?? resolveRebelMissionFocus();
      } else {
        const s = NONNAH_REBEL_SHIPS.find((x) => x.variant === selectedNonnahShip) ?? NONNAH_REBEL_SHIPS[0];
        if (s) {
          preview = { kind: 'ship', variant: s.variant };
          title = s.name;
          sub = `${s.role} / ${s.stats}`;
        }
        focus = resolveRebelMissionFocus();
      }
    } else if (hoverPreview) {
      preview = hoverPreview.preview;
      title = hoverPreview.title;
      sub = hoverPreview.sub;
      focus = hoverPreview.focus ?? selectedMap;
    } else if (assaultStep === 0) {
      const e = ASSAULT_ERAS.find((x) => x.id === selectedEra) ?? ASSAULT_ERAS[0];
      preview = { kind: 'era', era: e.id };
      title = e.name;
      sub = e.subtitle;
      focus = selectedMap;
    } else if (assaultStep === 1) {
      ensureMapMatchesEra();
      const m = ASSAULT_MAPS.find((x) => x.id === selectedMap) ?? getEraAssaultMaps(selectedEra)[0] ?? ASSAULT_MAPS[0];
      preview = { kind: 'planet', mapId: m.id };
      title = m.name;
      sub = m.subtitle;
      focus = m.id;
    } else if (assaultStep === 2) {
      const ships = getMapAssaultShips(selectedEra, selectedFaction).map((s) => s.name).join(' / ');
      preview = { kind: 'faction', era: selectedEra, faction: selectedFaction };
      title = getAssaultFactionLabel(selectedEra, selectedMap, selectedFaction);
      sub = ships;
      focus = selectedMap;
    } else {
      const mapOpts = getMapAssaultShips(selectedEra, selectedFaction);
      const s = mapOpts.find((x) => x.variant === selectedShip) ?? mapOpts[0];
      if (s) {
        const liv = s.variant === 'firespray' ? (selectedEra === 'clone_wars' ? 'jango' : 'boba') : undefined;
        preview = { kind: 'ship', variant: s.variant, livery: liv };
        title = s.name;
        sub = `${s.role} / ${s.stats}`;
      }
      focus = selectedMap;
    }
  }

const renderStageEmblemShowcase = (preview: Extract<MenuPreviewSpec, { kind: 'era' | 'faction' }>) => {
  if (!saStageEmblem) return;
  const meta: Record<CanonEmblemId, { label: string; color: string; glow: string; ring: string; shadow: string; text: string }> = {
    republic: {
      label: 'Galactic Republic',
      color: '#78e2ff',
      glow: 'rgba(84, 210, 255, 0.26)',
      ring: 'rgba(116, 224, 255, 0.36)',
      shadow: 'rgba(82, 212, 255, 0.72)',
      text: '#bceeff',
    },
    cis: {
      label: 'Separatist Alliance',
      color: '#ff7a58',
      glow: 'rgba(255, 108, 72, 0.26)',
      ring: 'rgba(255, 126, 92, 0.36)',
      shadow: 'rgba(255, 102, 66, 0.72)',
      text: '#ffd2c4',
    },
    rebel: {
      label: 'Rebel Alliance',
      color: '#ffa448',
      glow: 'rgba(255, 154, 62, 0.28)',
      ring: 'rgba(255, 174, 86, 0.38)',
      shadow: 'rgba(255, 152, 54, 0.74)',
      text: '#ffe0b8',
    },
    empire: {
      label: 'Galactic Empire',
      color: '#e8f0fa',
      glow: 'rgba(216, 232, 255, 0.22)',
      ring: 'rgba(218, 234, 255, 0.34)',
      shadow: 'rgba(182, 212, 255, 0.68)',
      text: '#eef5ff',
    },
  };
  const slotHtml = (id: CanonEmblemId) => {
    const m = meta[id];
    return `
      <div class="emblemHeroSlot" style="--emb-glow:${m.glow};--emb-ring:${m.ring};--emb-shadow:${m.shadow};--emb-text:${m.text}">
        <div class="emblemHeroRing">${getCanonEmblemSvg(id, m.color)}</div>
        <div class="emblemHeroLabel">${m.label}</div>
      </div>
    `;
  };
  if (preview.kind === 'era') {
    saStageEmblem.classList.remove('singleCrest');
    const [left, right]: [CanonEmblemId, CanonEmblemId] =
      preview.era === 'clone_wars' ? ['republic', 'cis'] : ['rebel', 'empire'];
    saStageEmblem.innerHTML = `${slotHtml(left)}<div class="emblemVsSep">VS</div>${slotHtml(right)}`;
  } else {
    saStageEmblem.classList.add('singleCrest');
    const id: CanonEmblemId =
      preview.era === 'clone_wars'
        ? (preview.faction === 'alliance' ? 'republic' : 'cis')
        : (preview.faction === 'alliance' ? 'rebel' : 'empire');
    saStageEmblem.innerHTML = slotHtml(id);
  }
};

  // Hide small circular planet badge when the large right-side preview stage is open
  galaxyFx.setFocus(focus, false);
  if (preview) {
    saPlanetTitle.textContent = title;
    saPlanetSub.textContent = sub;
    saPlanetSub.style.display = sub ? 'block' : 'none';
    saPlanetStage.style.display = 'block';
    const paintPath = resolveStagePaintingPath(preview);
    const envPath = resolveStageEnvScreenshotPath(preview);
    if (preview.kind === 'era' || preview.kind === 'faction') {
      menuPreview3d.setCanvasVisible(false);
      if (saStageArt) saStageArt.style.display = 'none';
      if (saPlanetPip) saPlanetPip.style.display = 'none';
      if (saStageEmblem) {
        renderStageEmblemShowcase(preview);
        saStageEmblem.style.display = 'flex';
      }
      menuPreview3d.syncVisible();
    } else if ((envPath || paintPath) && saStageArt) {
      menuPreview3d.setCanvasVisible(false);
      if (saStageEmblem) saStageEmblem.style.display = 'none';
      saStageArt.style.display = 'block';
      setImgWithFallback(saStageArt, assetUrl((envPath ?? paintPath)!));
      if (saPlanetPip) {
        if (envPath && paintPath) {
          saPlanetPip.style.display = 'block';
          setImgWithFallback(saPlanetPip, assetUrl(paintPath));
        } else {
          saPlanetPip.style.display = 'none';
        }
      }
      menuPreview3d.syncVisible();
    } else {
      if (saStageArt) saStageArt.style.display = 'none';
      if (saPlanetPip) saPlanetPip.style.display = 'none';
      if (saStageEmblem) saStageEmblem.style.display = 'none';
      menuPreview3d.setCanvasVisible(true);
      menuPreview3d.show(preview);
    }
  } else {
    if (saPlanetPip) saPlanetPip.style.display = 'none';
    saPlanetStage.style.display = 'none';
    menuPreview3d.syncVisible();
  }
};

const saSplitPills = document.getElementById('saSplitPills');
const saP2Row = document.getElementById('saP2Row');
const saP2Label = document.getElementById('saP2Label');
const saP2Prev = document.getElementById('saP2Prev') as HTMLButtonElement | null;
const saP2Next = document.getElementById('saP2Next') as HTMLButtonElement | null;

const podSplitPills = document.getElementById('podSplitPills');
const podP2Row = document.getElementById('podP2Row');
const podP2Label = document.getElementById('podP2Label');
const podP2Prev = document.getElementById('podP2Prev') as HTMLButtonElement | null;
const podP2Next = document.getElementById('podP2Next') as HTMLButtonElement | null;

const getAssaultP2Faction = (): AssaultFaction =>
  selectedAssaultSplit === 'versus'
    ? (selectedFaction === 'alliance' ? 'empire' : 'alliance')
    : selectedFaction;

const syncAssaultSplitUI = () => {
  const p2Fac = getAssaultP2Faction();
  const p2Opts = getMapAssaultShips(selectedEra, p2Fac, selectedMap);
  if (!p2Opts.some((s) => s.variant === selectedAssaultP2Ship) && p2Opts.length > 0) {
    const fallback = p2Opts.find((s) => s.variant !== selectedShip) ?? p2Opts[0];
    selectedAssaultP2Ship = fallback.variant;
  }
  saSplitPills?.querySelectorAll<HTMLButtonElement>('[data-sa-split]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.saSplit === selectedAssaultSplit);
  });
  if (saP2Row) {
    saP2Row.classList.toggle('active', selectedAssaultSplit !== 'off');
  }
  if (saP2Label && selectedAssaultSplit !== 'off') {
    const p2FacName = getAssaultFactionLabel(selectedEra, selectedMap, p2Fac);
    const p2ShipMeta = p2Opts.find((s) => s.variant === selectedAssaultP2Ship) ?? p2Opts[0];
    const roleTag = selectedAssaultSplit === 'versus' ? `P2 (${p2FacName})` : 'P2 Wingman';
    saP2Label.textContent = `${roleTag}: ${p2ShipMeta ? p2ShipMeta.name : selectedAssaultP2Ship}`;
  }
};

const cycleAssaultP2Ship = (dir: number) => {
  const p2Opts = getMapAssaultShips(selectedEra, getAssaultP2Faction(), selectedMap);
  if (!p2Opts.length) return;
  const curIdx = Math.max(0, p2Opts.findIndex((s) => s.variant === selectedAssaultP2Ship));
  selectedAssaultP2Ship = p2Opts[(curIdx + dir + p2Opts.length) % p2Opts.length].variant;
  syncAssaultSplitUI();
};

saSplitPills?.querySelectorAll<HTMLButtonElement>('[data-sa-split]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    selectedAssaultSplit = (btn.dataset.saSplit as AssaultSplitscreenMode) || 'off';
    if (selectedAssaultSplit !== 'off') pendingOpts.vrRequested = false;
    syncAssaultSplitUI();
    syncMenuLabels();
  });
});
saP2Prev?.addEventListener('click', (e) => { e.stopPropagation(); cycleAssaultP2Ship(-1); });
saP2Next?.addEventListener('click', (e) => { e.stopPropagation(); cycleAssaultP2Ship(1); });

const syncPodraceSplitUI = () => {
  if (selectedPodraceSplit && selectedPodracerP2 === selectedPodracer && PODRACER_ROSTER.length > 1) {
    const diff = PODRACER_ROSTER.find((p) => p.id !== selectedPodracer);
    if (diff) selectedPodracerP2 = diff.id;
  }
  podSplitPills?.querySelectorAll<HTMLButtonElement>('[data-pod-split]').forEach((btn) => {
    btn.classList.toggle('active', (btn.dataset.podSplit === '1') === selectedPodraceSplit);
  });
  if (podP2Row) {
    podP2Row.classList.toggle('active', selectedPodraceSplit);
  }
  if (podP2Label && selectedPodraceSplit) {
    const p2Meta = getPodracerSpec(selectedPodracerP2);
    podP2Label.textContent = `P2 Racer: ${p2Meta.pilotName} - ${p2Meta.craftName}`;
  }
};

const cyclePodraceP2 = (dir: number) => {
  const avail = PODRACER_ROSTER.filter((p) => p.id !== selectedPodracer);
  const list = avail.length > 0 ? avail : PODRACER_ROSTER;
  const curIdx = Math.max(0, list.findIndex((p) => p.id === selectedPodracerP2));
  selectedPodracerP2 = list[(curIdx + dir + list.length) % list.length].id;
  syncPodraceSplitUI();
};

podSplitPills?.querySelectorAll<HTMLButtonElement>('[data-pod-split]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    selectedPodraceSplit = btn.dataset.podSplit === '1';
    if (selectedPodraceSplit) pendingOpts.vrRequested = false;
    syncPodraceSplitUI();
    syncMenuLabels();
  });
});
podP2Prev?.addEventListener('click', (e) => { e.stopPropagation(); cyclePodraceP2(-1); });
podP2Next?.addEventListener('click', (e) => { e.stopPropagation(); cyclePodraceP2(1); });

const positionCarouselTrack = (viewport: HTMLElement | null, track: HTMLElement | null, activeSelector: string) => {
  if (!viewport || !track) return;
  const cards = Array.from(track.children) as HTMLElement[];
  const idx = Math.max(0, cards.findIndex((c) => c.matches(activeSelector)));
  const card = cards[idx];
  if (!card) {
    track.style.transform = '';
    return;
  }
  const vpW = viewport.clientWidth || 780;
  const cardCenter = card.offsetLeft + card.offsetWidth * 0.5;
  const tx = vpW * 0.5 - cardCenter;
  track.style.transform = `translate3d(${Math.round(tx)}px, 0, 0)`;
};

const syncShipLockView = () => {
  const activeSpinNow = currentView === 'assault' && assaultStep === 3;
  let activeMedia: HTMLElement | null = null;
  saShipCards.querySelectorAll<HTMLButtonElement>('[data-ship]').forEach((b) => {
    const isSel = b.dataset.ship === selectedShip;
    const isSpin = isSel && activeSpinNow;
    b.classList.toggle('active', isSel);
    b.classList.toggle('locked', false);
    const media = b.querySelector<HTMLElement>('.sbCarMedia');
    const img = b.querySelector<HTMLImageElement>('img');
    const waitEl = b.querySelector<HTMLElement>('.sbCarThumbWait');
    if (isSpin && media) {
      activeMedia = media;
      if (img) img.style.visibility = 'hidden';
      if (waitEl) waitEl.style.visibility = 'hidden';
    } else {
      if (img) img.style.visibility = '';
      if (waitEl) waitEl.style.visibility = '';
    }
  });
  if (activeSpinNow && activeMedia) {
    const liv = selectedShip === 'firespray' ? (selectedEra === 'clone_wars' ? 'jango' : 'boba') : undefined;
    menuPreview3d.mountCanvasInto(activeMedia);
    menuPreview3d.setSpinEnabled(true);
    menuPreview3d.show({ kind: 'ship', variant: selectedShip, livery: liv });
  } else {
    menuPreview3d.mountCanvasInto(null);
    menuPreview3d.setSpinEnabled(true);
  }
};

const syncAssaultWizardChrome = () => {
  ensureMapMatchesEra();
  const eraMeta = ASSAULT_ERAS.find((e) => e.id === selectedEra) ?? ASSAULT_ERAS[0];
  const mapLabel = SA_PLANET_SHORT_NAMES[selectedMap] ?? (ASSAULT_MAPS.find((m) => m.id === selectedMap)?.name ?? selectedMap);
  const facName = getAssaultFactionLabel(selectedEra, selectedMap, selectedFaction);
  const shipMeta = getMapAssaultShips(selectedEra, selectedFaction).find((s) => s.variant === selectedShip);

  saSteps.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => {
    const st = Number(b.dataset.step);
    b.classList.toggle('active', st === assaultStep);
    b.classList.toggle('done', st < assaultStep);
  });
  assaultSetup.querySelectorAll<HTMLElement>('[data-pane]').forEach((p) => {
    p.classList.toggle('active', Number(p.dataset.pane) === assaultStep);
  });

  const padHints = isControllerActive();
  const splitHint = padHints ? ' | [X] Players | [Y] P2 Ship' : '';
  const tabHint = padHints ? `  [L1 / R1 STEP${splitHint}]` : '';
  if (assaultStep === 0) saCrumb.textContent = `SELECT ERA${tabHint}`;
  else if (assaultStep === 1) saCrumb.textContent = `${eraMeta.name.toUpperCase()} / ${mapLabel.toUpperCase()}${tabHint}`;
  else if (assaultStep === 2) saCrumb.textContent = `${eraMeta.name.toUpperCase()} / ${mapLabel.toUpperCase()} / ${facName.toUpperCase()}${tabHint}`;
  else saCrumb.textContent = `${mapLabel.toUpperCase()} / ${facName.toUpperCase()} / ${(shipMeta ? shipMeta.name : selectedShip).toUpperCase()}${tabHint}`;

  saBackBtn.textContent = padHints ? 'Back [B]' : 'Back';
  if (assaultStep < 3) {
    saLaunchBtn.textContent = padHints ? 'Next [A]' : 'Next';
  } else {
    saLaunchBtn.textContent = padHints ? 'Launch Battle [A]' : 'Launch Battle';
  }
  syncAssaultSplitUI();
  updateAssaultPreview();
  if (assaultStep === 1) {
    requestAnimationFrame(() => positionCarouselTrack(saMapViewport, saMapCards, '.sbCarCard.active'));
  }
  if (assaultStep === 3) {
    syncShipLockView();
    requestAnimationFrame(() => positionCarouselTrack(saShipViewport, saShipCards, '.sbCarCard.active'));
  } else {
    menuPreview3d.mountCanvasInto(null);
    menuPreview3d.setSpinEnabled(true);
  }
};

const syncSquadronChrome = () => {
  const list = getMissionsInCategory(selectedMissionCategory);
  if (!list.some((x) => x.id === selectedSquadronMission) && list.length > 0) {
    selectedSquadronMission = list[0].id;
  }
  const m = list.find((x) => x.id === selectedSquadronMission) ?? list[0] ?? SQUADRON_MISSIONS[0];
  const padHints = isControllerActive();
  missionCategoryTabs.querySelectorAll<HTMLButtonElement>('[data-mission-cat]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.missionCat === selectedMissionCategory);
  });
  squadronBackBtn.textContent = padHints ? 'Back [B]' : 'Back';
  let actLbl = m.actionLabel;
  if (m.id === 'order66_campaign') {
    const saved = Order66Mission.getSavedCheckpoint();
    if (saved && saved.cp > 0) actLbl = `Continue Act ${saved.act}`;
  } else if (m.id === 'escape_order_campaign') {
    const saved = EscapeOrderCampaign.getSavedCheckpoint();
    if (saved && saved.cp > 0) actLbl = `Continue ${saved.stageTag}`;
  }
  squadronLaunchBtn.textContent = padHints ? `${actLbl} [A]` : actLbl;
  updateAssaultPreview();
};

const setMissionCategory = (cat: MissionCategory) => {
  if (selectedMissionCategory === cat) return;
  selectedMissionCategory = cat;
  hoverPreview = null;
  const list = getMissionsInCategory(cat);
  if (list.length > 0 && !list.some((x) => x.id === selectedSquadronMission)) {
    selectedSquadronMission = list[0].id;
  }
  audio.playUiSound('carousel');
  renderSquadronMissions();
  syncSquadronChrome();
  scrollActiveSquadronCardIntoView();
};

missionCategoryTabs.querySelectorAll<HTMLButtonElement>('[data-mission-cat]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const cat = btn.dataset.missionCat as MissionCategory;
    if (cat === 'starfighter' || cat === 'on_foot') {
      setMissionCategory(cat);
    }
  });
});

const syncNonnahChrome = () => {
  const shipMeta = NONNAH_REBEL_SHIPS.find((s) => s.variant === selectedNonnahShip) ?? NONNAH_REBEL_SHIPS[0];
  const padHints = isControllerActive();
  const planetTag = pendingRebelMission === 'scarif_battle'
    ? 'SCARIF'
    : isRogueMissionId(pendingRebelMission)
    ? getRogueMissionSpec(pendingRebelMission).planetName.toUpperCase()
    : pendingRebelMission === 'corellia'
      ? 'CORELLIA'
      : pendingRebelMission === 'kile2'
        ? 'KILE II'
        : 'CHORAX';
  nonnahCrumb.textContent = `SQUADRON MISSIONS / ${planetTag} / REBEL ALLIANCE${shipMeta ? ` / ${shipMeta.name}` : ''}`;
  nonnahBackBtn.textContent = padHints ? 'Back [B]' : 'Back';
  nonnahLaunchBtn.textContent = padHints ? 'Launch [A]' : 'Launch';
  updateAssaultPreview();
};

const syncPodraceChrome = () => {
  const circuitMeta = PODRACE_CIRCUITS.find((c) => c.id === selectedPodraceCircuit) ?? PODRACE_CIRCUITS[0];
  const podMeta = getPodracerSpec(selectedPodracer);
  const padHints = isControllerActive();
  const splitHint = padHints ? ' | [X] Players | [Y] P2 Pod' : '';
  const tabHint = padHints ? `  [L1 / R1 STEP${splitHint}]` : '';

  podraceSteps.querySelectorAll<HTMLButtonElement>('[data-pod-step]').forEach((b) => {
    const st = Number(b.dataset.podStep);
    b.classList.toggle('active', st === podraceStep);
    b.classList.toggle('done', st < podraceStep);
  });
  podraceSetup.querySelectorAll<HTMLElement>('[data-pod-pane]').forEach((p) => {
    p.classList.toggle('active', Number(p.dataset.podPane) === podraceStep);
  });

  if (podraceStep === 0) {
    podraceCrumb.textContent = `STEP 1 OF 2 / SELECT CIRCUIT / ${circuitMeta.planet.toUpperCase()}${tabHint}`;
    podraceLaunchBtn.textContent = padHints ? 'Next [A]' : 'Next';
  } else {
    podraceCrumb.textContent = `${circuitMeta.planet.toUpperCase()} / ${circuitMeta.name.toUpperCase()} / ${podMeta.shortPilot}${tabHint}`;
    podraceLaunchBtn.textContent = padHints ? 'Race [A]' : 'Race';
  }
  podraceBackBtn.textContent = padHints ? 'Back [B]' : 'Back';
  syncPodraceSplitUI();
  updateAssaultPreview();
};

const syncCoruscantChrome = () => {
  const modeMeta = CORUSCANT_MODES.find((m) => m.id === selectedCoruscantMode) ?? CORUSCANT_MODES[0];
  const spMeta = AIRSPEEDER_ROSTER.find((s) => s.id === selectedAirspeeder) ?? AIRSPEEDER_ROSTER[0];
  const padHints = isControllerActive();
  const tabHint = padHints ? '  [L1 / R1 STEP]' : '';

  coruscantSteps.querySelectorAll<HTMLButtonElement>('[data-cor-step]').forEach((b) => {
    const st = Number(b.dataset.corStep);
    b.classList.toggle('active', st === coruscantStep);
    b.classList.toggle('done', st < coruscantStep);
  });
  coruscantSetup.querySelectorAll<HTMLElement>('[data-cor-pane]').forEach((p) => {
    p.classList.toggle('active', Number(p.dataset.corPane) === coruscantStep);
  });

  if (coruscantStep === 0) {
    coruscantCrumb.textContent = `STEP 1 OF 2 / CORUSCANT SKYLANES / ${modeMeta.name.toUpperCase()}${tabHint}`;
    coruscantLaunchBtn.textContent = padHints ? 'Next [A]' : 'Next';
  } else {
    coruscantCrumb.textContent = `CORUSCANT / ${modeMeta.id === 'chase' ? 'EPISODE II CHASE' : 'FREE-ROAM'} / ${spMeta.name.toUpperCase()}${tabHint}`;
    coruscantLaunchBtn.textContent = padHints ? 'Launch [A]' : 'Launch';
  }
  coruscantBackBtn.textContent = padHints ? 'Back [B]' : 'Back';
  updateAssaultPreview();
};

function syncGamepadChrome() {
  const padHints = isControllerActive();
  allBackBtns.forEach((b) => { b.textContent = padHints ? 'Back [B]' : 'Back'; });
  rspDeployBtn.textContent = padHints ? 'Deploy [A]' : 'Deploy';
  const isCampFreeRoam = !!(game?.campaign?.active && game.campaign.completed);
  mcReplayBtn.textContent = isCampFreeRoam
    ? (padHints ? 'Tython Free-Roam [A]' : 'Tython Free-Roam')
    : (padHints ? 'Retry [A]' : 'Retry');
  mcReturnBtn.textContent = padHints ? 'Main Menu [B]' : 'Main Menu';
  arReplayBtn.textContent = padHints ? 'Retry [A]' : 'Retry';
  arMenuBtn.textContent = padHints ? 'Main Menu [B]' : 'Main Menu';
  if (arFooterHint) {
    arFooterHint.textContent = padHints
      ? 'Left / Right select action | Up / Down scroll fleet report | A confirm | B Main Menu'
      : 'Arrow keys navigate | Enter confirm | Esc Main Menu';
  }
  if (currentView === 'assault') syncAssaultWizardChrome();
  if (currentView === 'squadrons') syncSquadronChrome();
  if (currentView === 'nonnah') syncNonnahChrome();
  if (currentView === 'podrace') syncPodraceChrome();
  if (currentView === 'coruscant') syncCoruscantChrome();
  if (currentView === 'changelog') syncChangelogHint();
  if (currentView === 'credits') {
    const isPaused = creditsRoll.classList.contains('paused');
    creditsToggleBtn.textContent = padHints
      ? (isPaused ? 'Resume [A]' : 'Pause [A]')
      : (isPaused ? 'Resume' : 'Pause');
    creditsRestartBtn.textContent = padHints ? 'Restart [X]' : 'Restart';
  }
  if (currentView === 'showcase' && showcaseSelectedCategory !== null) {
    const catMeta = SHOWCASE_CATEGORIES.find((c) => c.id === showcaseSelectedCategory) ?? SHOWCASE_CATEGORIES[0];
    const items = getShowcaseItemsByCategory(catMeta.id);
    showcaseCrumb.textContent = padHints
      ? `STEP 2 OF 2 / ${catMeta.name.toUpperCase()} (${items.length} MODELS)  [L1 / R1 CATEGORY]`
      : `STEP 2 OF 2 / ${catMeta.name.toUpperCase()} (${items.length} MODELS)`;
  }
  if (menuPreview3d.showcaseActive || game?.showcaseActive) syncShowcase3dHint();
  if (hangarOverlayOpen) syncHangarOverlay();
}

const getActiveHangarController = () => {
  if (game?.jediStarfighter?.inHangar) {
    return {
      kind: 'jedi' as const,
      roster: JEDI_HANGAR_SHIPS,
      mission: game.jediStarfighter,
      kicker: 'Star Wars: Jedi Starfighter / Geonosis',
      title: 'Geonosis: Hammer and Anvil',
      brief:
        'Commander Cavik Toth is staging his Sabaoth fleet and Trihexalon chemical depots inside Geonosis red-spire canyon ahead of the Jedi landing. Launch with Captain Nym, unleash chaining Force Lightning Storm, destroy the Trihexalon depots and Sabaoth cruisers, and defeat Cavik Toth.',
      pills: ['01 4 Canyon Jammers', '02 4 Trihexalon Depots', '03 2 Sabaoth Cruisers', '04 Cavik Toth'],
    };
  }
  return {
    kind: 'sullust' as const,
    roster: SULLUST_HANGAR_SHIPS,
    mission: game?.sullust ?? null,
    kicker: 'Rogue Squadron / Mission 14 / Sullust',
    title: 'Raid on Sullust',
    brief:
      "Moff Seerdon's geothermal capacitor complex inside Sullust's volcanic caldera powers Imperial fleet shields. Fly low through the obsidian lava canyon, collapse the caldera deflector shield, destroy the magma capacitors, and intercept escaping Imperial shuttles.",
    pills: ['01 Canyon Radars', '02 6 Shield Transmitters', '03 4 Magma Capacitors', '04 Intercept Shuttles'],
  };
};

const syncHangarOverlay = () => {
  const ctl = getActiveHangarController();
  const roster = ctl.roster;
  const sp = ctl.mission ? ctl.mission.getSelectedHangarShip() : roster[0];
  const curIdx = ctl.mission ? ctl.mission.getSelectedHangarIndex() : 0;
  const padHints = isControllerActive();

  hgKicker.textContent = ctl.kicker;
  hgMissionTitle.textContent = ctl.title;
  hgBriefText.textContent = ctl.brief;
  hgStagePills.innerHTML = ctl.pills.map((p) => `<span class="hgStagePill">${p}</span>`).join('');

  hgBayCode.textContent = `${sp.code} / 0${roster.length}`;
  hgRecBadge.style.display = sp.recommended ? 'inline-block' : 'none';
  hgShipTitle.textContent = sp.name;
  hgShipRole.textContent = sp.role;
  hgShipWeapons.textContent = sp.weapons;
  hgShipSummary.textContent = sp.summary;

  const setBar = (bar: HTMLElement, valEl: HTMLElement, n: number, col: string) => {
    bar.style.width = `${Math.max(8, Math.min(100, n))}%`;
    bar.style.backgroundColor = col;
    valEl.textContent = String(n);
  };
  setBar(hgBarSpeed, hgValSpeed, sp.stats.speed, '#66e6ff');
  setBar(hgBarAgility, hgValAgility, sp.stats.agility, '#84f4c8');
  setBar(hgBarArmor, hgValArmor, sp.stats.armor, '#ffbe5c');
  setBar(hgBarPower, hgValPower, sp.stats.firepower, '#ff784c');

  hgBayTabs.innerHTML = roster.map((s, idx) => `
    <button type="button" class="hgBayTab ${idx === curIdx ? 'active' : ''}" data-hg-idx="${idx}">
      ${s.name
        .replace('BTL-A4 ', '')
        .replace('T-65B ', '')
        .replace('RZ-1 ', '')
        .replace('A/SF-01 ', '')
        .replace('UT-60D ', '')
        .replace(' Escort', '')
        .replace('YT-1300 ', '')
        .replace('Alpha-3 Nimbus ', '')
        .replace(' Heavy Fighter', '')
        .replace(' Starfighter', '')}
    </button>
  `).join('');
  hgBayTabs.querySelectorAll<HTMLButtonElement>('[data-hg-idx]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      getActiveHangarController().mission?.selectHangarIndex(Number(btn.dataset.hgIdx));
      syncHangarOverlay();
    });
    btn.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      getActiveHangarController().mission?.selectHangarIndex(Number(btn.dataset.hgIdx));
      confirmHangarSortieLaunch();
    });
  });

  if (hgBriefBtn) {
    hgBriefBtn.style.display = ctl.kind === 'sullust' ? '' : 'none';
    hgBriefBtn.textContent = padHints ? 'Briefing [Y]' : 'Briefing';
  }
  hgPrevBtn.textContent = padHints ? 'Prev [L1]' : 'Prev';
  hgNextBtn.textContent = padHints ? 'Next [R1]' : 'Next';
  hgBackBtn.textContent = padHints ? 'Main Menu [B]' : 'Main Menu';
  hgLaunchBtn.textContent = padHints ? 'Launch Sortie [A]' : 'Launch Sortie';
  hgHint.textContent = padHints
    ? 'D-Pad / Left Stick cycle bays | Right Stick inspect craft | A Launch Sortie | B Main Menu'
    : 'Left / Right (A / D) cycle bays | Drag mouse to inspect craft | Enter Launch Sortie | Esc Main Menu';
};

const confirmHangarSortieLaunch = () => {
  const ctl = getActiveHangarController();
  if (!ctl.mission?.inHangar) return;
  ctl.mission.confirmHangarLaunch();
  if (game && !game.input.usingGamepad && !game.input.pad.connected && !game.input.isMobile) {
    game.input.requestLock();
  }
};

hgPrevBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  getActiveHangarController().mission?.selectHangarDelta(-1);
  syncHangarOverlay();
});
hgNextBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  getActiveHangarController().mission?.selectHangarDelta(1);
  syncHangarOverlay();
});
hgBackBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  returnToMainMenu();
});
hgBriefBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (game?.jediStarfighter?.inHangar) return;
  openSquadronBriefing('sullust', true);
});
hgLaunchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  confirmHangarSortieLaunch();
});

let saMapRenderedKey = '';
let saShipRenderedKey = '';
let saShipBuildToken = 0;

const syncBonusEraToggleBtn = () => {
  if (!saBonusEraToggle) return;
  saBonusEraToggle.classList.toggle('active', bonusErasEnabled);
  saBonusEraToggle.textContent = bonusErasEnabled
    ? 'Bonus Era Packs: ON (Old Republic / Sequel / Yuuzhan Vong)'
    : 'Bonus Era Packs: OFF (Clone Wars & GCW Only)';
};
syncBonusEraToggleBtn();
if (saBonusEraToggle) {
  saBonusEraToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    bonusErasEnabled = !bonusErasEnabled;
    try {
      localStorage.setItem(BONUS_ERAS_KEY, bonusErasEnabled ? '1' : '0');
    } catch {
      // ignore storage quota errors
    }
    const visible = getVisibleAssaultEras();
    if (!visible.some((er) => er.id === selectedEra) && visible.length) {
      selectedEra = visible[0].id;
    }
    ensureMapMatchesEra();
    const opts = getMapAssaultShips(selectedEra, selectedFaction);
    if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
    audio.playUiSound('select');
    syncBonusEraToggleBtn();
    renderAssaultEras();
    renderAssaultMaps();
    renderAssaultFactions();
    renderAssaultShips();
    syncAssaultWizardChrome();
  });
}

const renderAssaultEras = () => {
  const eras = getVisibleAssaultEras();
  if (!eras.some((er) => er.id === selectedEra) && eras.length) {
    selectedEra = eras[0].id;
  }
  saEraCards.innerHTML = eras.map((e) => {
    const accent =
      e.id === 'old_republic'
        ? '#ffc458'
        : e.id === 'clone_wars'
          ? '#68dcff'
          : e.id === 'sequel'
            ? '#88c8ff'
            : e.id === 'yuuzhan_vong'
              ? '#d47aff'
              : '#ffb85c';
    const crests =
      e.id === 'old_republic'
        ? `<span class="sbSideCrest">${getCanonEmblemSvg('republic', '#ffd268')}</span><span class="sbSideCrest">${getCanonEmblemSvg('empire', '#ff5a4a')}</span>`
        : e.id === 'clone_wars'
          ? `<span class="sbSideCrest">${getCanonEmblemSvg('republic', '#78e2ff')}</span><span class="sbSideCrest">${getCanonEmblemSvg('cis', '#ff7a58')}</span>`
          : e.id === 'sequel'
            ? `<span class="sbSideCrest">${getCanonEmblemSvg('rebel', '#88c8ff')}</span><span class="sbSideCrest">${getCanonEmblemSvg('empire', '#ff6262')}</span>`
            : e.id === 'yuuzhan_vong'
              ? `<span class="sbSideCrest">${getCanonEmblemSvg('rebel', '#78e6b8')}</span><span class="sbSideCrest">${getCanonEmblemSvg('cis', '#d47aff')}</span>`
              : `<span class="sbSideCrest">${getCanonEmblemSvg('rebel', '#ffa448')}</span><span class="sbSideCrest">${getCanonEmblemSvg('empire', '#e8f0fa')}</span>`;
    const bonusBadge = e.bonusPack ? '<div class="saBonusTag">Bonus Pack</div>' : '';
    return `
    <button class="sbSideCard ${e.id === selectedEra ? 'active' : ''}" data-era="${e.id}" style="--card-accent:${accent}">
      ${bonusBadge}
      <div class="sbSideCrests">${crests}</div>
      <div class="sbSideName">${e.name}</div>
    </button>
  `;
  }).join('');
  saEraCards.querySelectorAll<HTMLButtonElement>('[data-era]').forEach((b) => {
    const era = ASSAULT_ERAS.find((x) => x.id === b.dataset.era)!;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedEra = era.id;
      ensureMapMatchesEra();
      const opts = getMapAssaultShips(selectedEra, selectedFaction);
      if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
      audio.playUiSound('select');
      setAssaultStep(1);
    });
  });
};

const renderAssaultMaps = () => {
  ensureMapMatchesEra();
  const eraMaps = getEraAssaultMaps(selectedEra);
  const key = eraMaps.map((m) => m.id).join(',');
  if (key === saMapRenderedKey && saMapCards.children.length === eraMaps.length) {
    saMapCards.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((b) => {
      b.classList.toggle('active', b.dataset.map === selectedMap);
    });
    requestAnimationFrame(() => positionCarouselTrack(saMapViewport, saMapCards, '.sbCarCard.active'));
    return;
  }
  saMapRenderedKey = key;
  saMapCards.innerHTML = eraMaps.map((m) => `
    <button class="sbCarCard ${m.id === selectedMap ? 'active' : ''}" data-map="${m.id}" style="--card-accent:${m.accent}">
      <div class="sbCarMedia">
        <img alt="" />
      </div>
      <div class="sbCarName">${SA_PLANET_SHORT_NAMES[m.id] ?? m.name}</div>
    </button>
  `).join('');
  saMapCards.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((b) => {
    const map = eraMaps.find((m) => m.id === b.dataset.map)!;
    const imgEl = b.querySelector<HTMLImageElement>('img');
    setImgWithFallback(imgEl, planetImageUrl(map.id));
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (map.id === selectedMap) {
        audio.playUiSound('select');
        setAssaultStep(2);
      } else {
        selectedMap = map.id;
        const opts = getMapAssaultShips(selectedEra, selectedFaction);
        if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
        audio.playUiSound('carousel');
        renderAssaultMaps();
        syncAssaultWizardChrome();
      }
    });
  });
  requestAnimationFrame(() => positionCarouselTrack(saMapViewport, saMapCards, '.sbCarCard.active'));
};

const renderAssaultFactions = () => {
  ensureMapMatchesEra();
  const allCrest =
    selectedEra === 'old_republic'
      ? getCanonEmblemSvg('republic', '#ffd268')
      : selectedEra === 'clone_wars'
        ? getCanonEmblemSvg('republic', '#78e2ff')
        : selectedEra === 'sequel'
          ? getCanonEmblemSvg('rebel', '#88c8ff')
          : selectedEra === 'yuuzhan_vong'
            ? getCanonEmblemSvg('rebel', '#78e6b8')
            : getCanonEmblemSvg('rebel', '#ffa448');
  const empCrest =
    selectedEra === 'old_republic'
      ? getCanonEmblemSvg('empire', '#ff5a4a')
      : selectedEra === 'clone_wars'
        ? getCanonEmblemSvg('cis', '#ff7a58')
        : selectedEra === 'sequel'
          ? getCanonEmblemSvg('empire', '#ff6262')
          : selectedEra === 'yuuzhan_vong'
            ? getCanonEmblemSvg('cis', '#d47aff')
            : getCanonEmblemSvg('empire', '#e8f0fa');
  saFactionCards.innerHTML = `
    <button class="sbSideCard ${selectedFaction === 'alliance' ? 'active' : ''}" data-faction="alliance" style="--card-accent:#68e0ff">
      <div class="sbSideCrests"><span class="sbSideCrest">${allCrest}</span></div>
      <div class="sbSideName">${getAssaultFactionLabel(selectedEra, selectedMap, 'alliance')}</div>
    </button>
    <button class="sbSideCard ${selectedFaction === 'empire' ? 'active' : ''}" data-faction="empire" style="--card-accent:#ff685e">
      <div class="sbSideCrests"><span class="sbSideCrest">${empCrest}</span></div>
      <div class="sbSideName">${getAssaultFactionLabel(selectedEra, selectedMap, 'empire')}</div>
    </button>
  `;
  saFactionCards.querySelectorAll<HTMLButtonElement>('[data-faction]').forEach((b) => {
    const fac = b.dataset.faction as AssaultFaction;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedFaction = fac;
      const opts = getMapAssaultShips(selectedEra, selectedFaction);
      if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
      audio.playUiSound('select');
      setAssaultStep(3);
    });
  });
};

const renderAssaultShips = () => {
  ensureMapMatchesEra();
  const opts = getMapAssaultShips(selectedEra, selectedFaction);
  if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
  const key = `${selectedEra}|${selectedFaction}|${selectedMap}|${opts.map((o) => o.variant).join(',')}`;
  if (key === saShipRenderedKey && saShipCards.children.length === opts.length) {
    syncShipLockView();
    requestAnimationFrame(() => positionCarouselTrack(saShipViewport, saShipCards, '.sbCarCard.active'));
    return;
  }
  saShipRenderedKey = key;
  const buildTok = ++saShipBuildToken;
  const facAccent = selectedFaction === 'alliance' ? '#68e0ff' : '#ff685e';
  menuPreview3d.mountCanvasInto(null);
  saShipCards.innerHTML = opts.map((o) => `
    <button class="sbCarCard ${o.variant === selectedShip ? 'active' : ''}" data-faction="${selectedFaction}" data-ship="${o.variant}" style="--card-accent:${facAccent}">
      <div class="sbCarMedia">
        <div class="sbCarThumbWait">Starfighter</div>
        <img alt="" style="display:none" />
      </div>
      <div class="sbCarName">${o.name}</div>
    </button>
  `).join('');

  const cardEls = Array.from(saShipCards.querySelectorAll<HTMLButtonElement>('[data-ship]'));
  // Capture non-selected static cards first; the active card displays the live spinning 3D preview right away.
  const orderedIndices = cardEls
    .map((_, idx) => idx)
    .sort((a, b) => (cardEls[a].dataset.ship === selectedShip ? 1 : cardEls[b].dataset.ship === selectedShip ? -1 : a - b));

  void (async () => {
    for (const idx of orderedIndices) {
      if (buildTok !== saShipBuildToken) return;
      const b = cardEls[idx];
      const opt = opts.find((o) => o.variant === b.dataset.ship);
      if (!opt) continue;
      const liv = opt.variant === 'firespray' ? (selectedEra === 'clone_wars' ? 'jango' : 'boba') : undefined;
      const dataUrl = await menuPreview3d.captureShipThumb(opt.variant, liv);
      if (buildTok !== saShipBuildToken || !b.isConnected || !dataUrl) continue;
      const img = b.querySelector<HTMLImageElement>('img');
      const waitEl = b.querySelector<HTMLElement>('.sbCarThumbWait');
      if (img) {
        img.src = dataUrl;
        img.style.display = 'block';
      }
      if (waitEl) waitEl.style.display = 'none';
    }
  })();

  cardEls.forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const v = b.dataset.ship as ShipVariant;
      if (v !== selectedShip) {
        selectedShip = v;
        audio.playUiSound('carousel');
        renderAssaultShips();
        syncAssaultWizardChrome();
      } else {
        audio.playUiSound('select');
        launchAssault();
      }
    });
  });
  syncShipLockView();
  requestAnimationFrame(() => positionCarouselTrack(saShipViewport, saShipCards, '.sbCarCard.active'));
};

const cycleAssaultCarousel = (stepKind: 'map' | 'ship', dir: number) => {
  if (stepKind === 'map') {
    ensureMapMatchesEra();
    const eraMaps = getEraAssaultMaps(selectedEra);
    if (!eraMaps.length) return;
    const cur = Math.max(0, eraMaps.findIndex((m) => m.id === selectedMap));
    const next = eraMaps[(cur + dir + eraMaps.length) % eraMaps.length];
    selectedMap = next.id;
    const opts = getMapAssaultShips(selectedEra, selectedFaction);
    if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
    audio.playUiSound('carousel');
    renderAssaultMaps();
    syncAssaultWizardChrome();
  } else {
    ensureMapMatchesEra();
    const opts = getMapAssaultShips(selectedEra, selectedFaction);
    if (!opts.length) return;
    const cur = Math.max(0, opts.findIndex((o) => o.variant === selectedShip));
    const next = opts[(cur + dir + opts.length) % opts.length];
    selectedShip = next.variant;
    audio.playUiSound('carousel');
    renderAssaultShips();
    syncAssaultWizardChrome();
  }
};

saMapPrev?.addEventListener('click', (e) => { e.stopPropagation(); cycleAssaultCarousel('map', -1); });
saMapNext?.addEventListener('click', (e) => { e.stopPropagation(); cycleAssaultCarousel('map', 1); });
saShipPrev?.addEventListener('click', (e) => { e.stopPropagation(); cycleAssaultCarousel('ship', -1); });
saShipNext?.addEventListener('click', (e) => { e.stopPropagation(); cycleAssaultCarousel('ship', 1); });
saMapViewport?.addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaX) + Math.abs(e.deltaY) < 4) return;
  e.preventDefault();
  cycleAssaultCarousel('map', (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) > 0 ? 1 : -1);
}, { passive: false });
saShipViewport?.addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaX) + Math.abs(e.deltaY) < 4) return;
  e.preventDefault();
  cycleAssaultCarousel('ship', (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) > 0 ? 1 : -1);
}, { passive: false });
window.addEventListener('resize', () => {
  if (currentView !== 'assault') return;
  if (assaultStep === 1) positionCarouselTrack(saMapViewport, saMapCards, '.sbCarCard.active');
  else if (assaultStep === 3) positionCarouselTrack(saShipViewport, saShipCards, '.sbCarCard.active');
});

const setAssaultStep = (step: number) => {
  assaultStep = Math.max(0, Math.min(3, step));
  hoverPreview = null;
  if (assaultStep !== 3) {
    menuPreview3d.mountCanvasInto(null);
    menuPreview3d.setSpinEnabled(true);
  }
  if (assaultStep === 0) renderAssaultEras();
  else if (assaultStep === 1) renderAssaultMaps();
  else if (assaultStep === 2) renderAssaultFactions();
  else renderAssaultShips();
  syncAssaultWizardChrome();
};

saSteps.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => {
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.playUiSound('carousel');
    setAssaultStep(Number(b.dataset.step));
  });
});

// Initialize Story Campaign sub-view Act orbital thumbnails & hover previews cleanly
campaignSetup.querySelectorAll<HTMLButtonElement>('.campActCard').forEach((card) => {
  const imgRel = card.dataset.campImg || 'assets/maps/coruscant.jpg';
  const cardTitle = card.dataset.campTitle || 'Story Campaign';
  const imgEl = card.querySelector<HTMLImageElement>('img');
  setImgWithFallback(imgEl, assetUrl(imgRel));
  const act = card.dataset.act || '';
  card.addEventListener('mouseenter', () => {
    const mapId: AssaultMapId | 'tython' =
      act === 'level:campaign_tython' ? 'tython' : 'coruscant';
    const missionId = act === 'level:campaign_act4' ? 'escape_order_monolith' : act === 'level:campaign_act2' ? 'order66_campaign' : '';
    hoverPreview = {
      preview: missionId ? { kind: 'mission', id: missionId } : { kind: 'planet', mapId },
      title: cardTitle,
      sub: '',
      focus: focusForMenuAct(act),
    };
    const idx = visibleMenuBtns().indexOf(card);
    if (idx >= 0) selectMenu(idx);
    updateAssaultPreview();
  });
  card.addEventListener('mouseleave', () => {
    hoverPreview = null;
    updateAssaultPreview();
  });
  card.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.playUiSound('select');
    runAction(act);
  });
});

const renderSquadronMissions = () => {
  const sfCount = getMissionsInCategory('starfighter').length;
  const ofCount = getMissionsInCategory('on_foot').length;
  const sfTab = missionCategoryTabs.querySelector<HTMLButtonElement>('[data-mission-cat="starfighter"]');
  const ofTab = missionCategoryTabs.querySelector<HTMLButtonElement>('[data-mission-cat="on_foot"]');
  if (sfTab) sfTab.textContent = `Starfighter (${sfCount})`;
  if (ofTab) ofTab.textContent = `On Foot (${ofCount})`;

  const list = getMissionsInCategory(selectedMissionCategory);
  if (!list.some((x) => x.id === selectedSquadronMission) && list.length > 0) {
    selectedSquadronMission = list[0].id;
  }
  const campSaved = EscapeOrderCampaign.getSavedCheckpoint();
  const savedMedals = loadSavedSquadronMedals();
  squadronCards.innerHTML = list.map((m) => {
    const medal = (isRogueMissionId(m.id) ? getRogueMedal(m.id) : null) ?? savedMedals[m.id] ?? null;
    const medalCol = medal === 'GOLD' ? '#ffd85c' : medal === 'SILVER' ? '#cce4ff' : '#e69c68';
    const badgeHtml = medal ? `<span class="saMedalBadge" style="color:${medalCol}">${medal}</span>` : '';
    return `
    <button class="saCard saMissionClean hasThumb ${m.id === selectedSquadronMission ? 'active' : ''}" data-sq-mission="${m.id}" style="--card-accent:${m.accent}">
      ${badgeHtml}
      <img class="saMissionBg" alt="" />
      <div class="saCardTitle">${m.shortTitle}</div>
    </button>
  `;
  }).join('');
  squadronCards.querySelectorAll<HTMLButtonElement>('[data-sq-mission]').forEach((b) => {
    const m = list.find((x) => x.id === b.dataset.sqMission)!;
    const imgEl = b.querySelector<HTMLImageElement>('img');
    const paintPath = resolveStagePaintingPath({ kind: 'mission', id: m.id }) ?? 'assets/maps/coruscant.jpg';
    setImgWithFallback(imgEl, assetUrl(paintPath));
    const hovFocus = m.id === 'escape_order_campaign' && campSaved && campSaved.cp >= 9 ? 'monolith' : m.focus;
    b.addEventListener('mouseenter', () => {
      hoverPreview = {
        preview: { kind: 'mission', id: m.id },
        title: m.shortTitle,
        sub: '',
        focus: hovFocus,
      };
      updateAssaultPreview();
    });
    b.addEventListener('mouseleave', () => {
      hoverPreview = null;
      updateAssaultPreview();
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = b.dataset.sqMission as SquadronMissionId;
      if (selectedSquadronMission === id) {
        audio.playUiSound('select');
        confirmSquadronMission();
      } else {
        selectedSquadronMission = id;
        hoverPreview = null;
        audio.playUiSound('move');
        renderSquadronMissions();
        syncSquadronChrome();
      }
    });
    b.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      selectedSquadronMission = b.dataset.sqMission as SquadronMissionId;
      audio.playUiSound('select');
      confirmSquadronMission();
    });
  });
};

const renderNonnahShips = () => {
  if (!NONNAH_REBEL_SHIPS.some((o) => o.variant === selectedNonnahShip) && NONNAH_REBEL_SHIPS.length) {
    selectedNonnahShip = NONNAH_REBEL_SHIPS[0].variant;
  }
  nonnahShipCards.innerHTML = NONNAH_REBEL_SHIPS.map((o) => `
    <button class="saCard ${o.variant === selectedNonnahShip ? 'active' : ''}" data-faction="alliance" data-nonnah-ship="${o.variant}" style="--card-accent:#68e0ff">
      <span class="saCardBadge">${o.role}</span>
      <div class="saCardTitle">${o.name}</div>
      <div class="saCardSub">${o.stats}</div>
    </button>
  `).join('');
  nonnahShipCards.querySelectorAll<HTMLButtonElement>('[data-nonnah-ship]').forEach((b) => {
    const opt = NONNAH_REBEL_SHIPS.find((o) => o.variant === b.dataset.nonnahShip);
    b.addEventListener('mouseenter', () => {
      if (!opt) return;
      hoverPreview = {
        preview: { kind: 'ship', variant: opt.variant },
        title: opt.name,
        sub: `${opt.role} / ${opt.stats}`,
        focus: pendingRebelMission === 'scarif_battle'
          ? 'scarif'
          : isRogueMissionId(pendingRebelMission)
            ? getRogueMissionSpec(pendingRebelMission).destId
            : pendingRebelMission,
      };
      updateAssaultPreview();
    });
    b.addEventListener('mouseleave', () => { hoverPreview = null; updateAssaultPreview(); });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedNonnahShip = b.dataset.nonnahShip as ShipVariant;
      hoverPreview = null;
      renderNonnahShips();
      syncNonnahChrome();
    });
    b.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      selectedNonnahShip = b.dataset.nonnahShip as ShipVariant;
      launchNonnah();
    });
  });
};

const renderPodraceCircuits = () => {
  podraceCircuitCards.innerHTML = PODRACE_CIRCUITS.map((c) => {
    const accent = c.id === 'malastare_100' ? '#46f0b0' : '#ffbf5e';
    return `
    <button class="saCard ${c.id === selectedPodraceCircuit ? 'active' : ''}" data-pod-circuit="${c.id}" style="--card-accent:${accent}">
      <span class="saCardBadge">${c.planet}</span>
      <div class="saCardTitle">${c.planet}: ${c.name}</div>
      <div class="saCardSub">${c.subtitle}</div>
    </button>
  `;
  }).join('');
  podraceCircuitCards.querySelectorAll<HTMLButtonElement>('[data-pod-circuit]').forEach((b) => {
    const c = PODRACE_CIRCUITS.find((x) => x.id === b.dataset.podCircuit)!;
    b.addEventListener('mouseenter', () => {
      hoverPreview = {
        preview: { kind: 'planet', mapId: c.id === 'malastare_100' ? 'malastare' : 'tatooine' },
        title: `${c.planet}: ${c.name}`,
        sub: `${c.subtitle} - ${c.stats}`,
        focus: c.galaxyFocus,
      };
      updateAssaultPreview();
    });
    b.addEventListener('mouseleave', () => {
      hoverPreview = null;
      updateAssaultPreview();
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedPodraceCircuit = c.id;
      hoverPreview = null;
      setPodraceStep(1);
    });
  });
};

const renderPodracers = () => {
  if (!PODRACER_ROSTER.some((p) => p.id === selectedPodracer) && PODRACER_ROSTER.length) {
    selectedPodracer = PODRACER_ROSTER[0].id;
  }
  const activeCircuit = PODRACE_CIRCUITS.find((c) => c.id === selectedPodraceCircuit) ?? PODRACE_CIRCUITS[0];
  const circuitFocus: GalaxyFocusId = activeCircuit.id === 'malastare_100' ? 'malastare' : 'tatooine';
  podraceCards.innerHTML = PODRACER_ROSTER.map((p) => `
    <button class="saCard ${p.id === selectedPodracer ? 'active' : ''}" data-podracer="${p.id}" style="--card-accent:${p.accent}">
      <span class="saCardBadge">${p.role}</span>
      <div class="saCardTitle">${p.pilotName}</div>
      <div class="saCardSub">${p.craftName}</div>
    </button>
  `).join('');
  podraceCards.querySelectorAll<HTMLButtonElement>('[data-podracer]').forEach((b) => {
    const opt = PODRACER_ROSTER.find((p) => p.id === b.dataset.podracer);
    b.addEventListener('mouseenter', () => {
      if (!opt) return;
      hoverPreview = {
        preview: { kind: 'podracer', id: opt.id },
        title: `${opt.pilotName} - ${opt.craftName}`,
        sub: `${activeCircuit.name} / ${opt.role}`,
        focus: circuitFocus,
        podSpec: opt,
      };
      updateAssaultPreview();
    });
    b.addEventListener('mouseleave', () => {
      hoverPreview = null;
      updateAssaultPreview();
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedPodracer = b.dataset.podracer as PodracerId;
      hoverPreview = null;
      renderPodracers();
      syncPodraceChrome();
    });
    b.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      selectedPodracer = b.dataset.podracer as PodracerId;
      launchPodrace();
    });
  });
};

const setPodraceStep = (step: number) => {
  podraceStep = Math.max(0, Math.min(1, step));
  hoverPreview = null;
  if (podraceStep === 0) renderPodraceCircuits();
  else renderPodracers();
  syncPodraceChrome();
};

podraceSteps.querySelectorAll<HTMLButtonElement>('[data-pod-step]').forEach((b) => {
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    setPodraceStep(Number(b.dataset.podStep));
  });
});

const renderCoruscantModes = () => {
  coruscantModeCards.innerHTML = CORUSCANT_MODES.map((m) => `
    <button class="saCard ${m.id === selectedCoruscantMode ? 'active' : ''}" data-cor-mode="${m.id}" style="--card-accent:${m.id === 'chase' ? '#ff9e48' : '#68dcff'}">
      <span class="saCardBadge">Coruscant Skylanes</span>
      <div class="saCardTitle">${m.name}</div>
      <div class="saCardSub">${m.subtitle}</div>
    </button>
  `).join('');
  coruscantModeCards.querySelectorAll<HTMLButtonElement>('[data-cor-mode]').forEach((b) => {
    const m = CORUSCANT_MODES.find((x) => x.id === b.dataset.corMode)!;
    b.addEventListener('mouseenter', () => {
      hoverPreview = {
        preview: { kind: 'planet', mapId: 'coruscant' },
        title: m.name,
        sub: `${m.subtitle} - ${m.stats}`,
        focus: 'coruscant',
      };
      updateAssaultPreview();
    });
    b.addEventListener('mouseleave', () => {
      hoverPreview = null;
      updateAssaultPreview();
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedCoruscantMode = m.id;
      hoverPreview = null;
      setCoruscantStep(1);
    });
  });
};

const renderCoruscantSpeeders = () => {
  coruscantSpeederCards.innerHTML = AIRSPEEDER_ROSTER.map((sp) => `
    <button class="saCard ${sp.id === selectedAirspeeder ? 'active' : ''}" data-cor-speeder="${sp.id}" style="--card-accent:${sp.accent}">
      <span class="saCardBadge">${sp.pilotName}</span>
      <div class="saCardTitle">${sp.name}</div>
      <div class="saCardSub">${sp.role}</div>
    </button>
  `).join('');
  coruscantSpeederCards.querySelectorAll<HTMLButtonElement>('[data-cor-speeder]').forEach((b) => {
    const sp = AIRSPEEDER_ROSTER.find((x) => x.id === b.dataset.corSpeeder)!;
    b.addEventListener('mouseenter', () => {
      hoverPreview = {
        preview: { kind: 'speeder', id: sp.id },
        title: `${sp.pilotName} - ${sp.name}`,
        sub: `${sp.role} / ${sp.weapons}`,
        focus: 'coruscant',
        speederSpec: sp,
      };
      updateAssaultPreview();
    });
    b.addEventListener('mouseleave', () => {
      hoverPreview = null;
      updateAssaultPreview();
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedAirspeeder = sp.id;
      hoverPreview = null;
      renderCoruscantSpeeders();
      syncCoruscantChrome();
    });
    b.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      selectedAirspeeder = sp.id;
      launchCoruscant();
    });
  });
};

const setCoruscantStep = (step: number) => {
  coruscantStep = Math.max(0, Math.min(1, step));
  hoverPreview = null;
  if (coruscantStep === 0) renderCoruscantModes();
  else renderCoruscantSpeeders();
  syncCoruscantChrome();
};

coruscantSteps.querySelectorAll<HTMLButtonElement>('[data-cor-step]').forEach((b) => {
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    setCoruscantStep(Number(b.dataset.corStep));
  });
});

const focusForMenuAct = (act?: string): GalaxyFocusId => {
  if (act === 'view:campaign') return 'escape_campaign';
  if (act === 'view:assault') return 'assault';
  if (act === 'view:squadrons') {
    const m = SQUADRON_MISSIONS.find((x) => x.id === selectedSquadronMission);
    return m?.focus ?? 'sullust';
  }
  if (act === 'view:podrace' || act === 'level:podrace') {
    return selectedPodraceCircuit === 'malastare_100' ? 'malastare' : 'tatooine';
  }
  if (act === 'view:coruscant') return 'coruscant';
  if (act === 'level:sullust') return 'sullust';
  if (act === 'level:jedi') return 'geonosis';
  if (act === 'view:nonnah' || act === 'level:nonnah') return 'nonnah';
  if (act === 'level:o66_new' || act === 'level:o66_continue') return 'order66';
  if (act === 'level:campaign_new' || act === 'level:campaign_continue' || act === 'level:campaign_act1' || act === 'level:campaign_act2') return 'escape_campaign';
  if (act === 'level:campaign_tython') return 'tython';
  if (act === 'level:campaign_act4') return 'monolith';
  if (act === 'level:meridian') return 'meridian';
  return 'none';
};

renderAssaultEras();
renderAssaultMaps();
renderAssaultFactions();
renderAssaultShips();
renderSquadronMissions();
renderNonnahShips();
renderPodraceCircuits();
renderPodracers();
renderCoruscantModes();
renderCoruscantSpeeders();

const activeContainer = (): HTMLElement =>
  currentView === 'campaign' ? campaignSetup :
  currentView === 'assault' ? assaultSetup :
  currentView === 'squadrons' ? squadronSetup :
  currentView === 'nonnah' ? nonnahSetup :
  currentView === 'podrace' ? podraceSetup :
  currentView === 'coruscant' ? coruscantSetup :
  currentView === 'options' ? optionsView :
  currentView === 'debug' ? debugView :
  currentView === 'credits' ? creditsView :
  currentView === 'showcase' ? showcaseView :
  currentView === 'changelog' ? changelogView : menuBody;

const visibleMenuBtns = () => {
  const box = activeContainer();
  const base = Array.from(box.querySelectorAll<HTMLButtonElement>('.menuBtn, .campActCard, .actionBtn[data-back="1"]'))
    .filter((b) => b.style.display !== 'none');
  const updBannerEl = document.getElementById('updateBanner');
  const updBtnEl = document.getElementById('updateInstallBtn') as HTMLButtonElement | null;
  if (
    currentView === 'main' &&
    updBannerEl &&
    updBannerEl.style.display !== 'none' &&
    updBtnEl &&
    !updBtnEl.disabled
  ) {
    return [updBtnEl, ...base];
  }
  return base;
};

let menuIdx = 0;
const selectMenu = (idx: number) => {
  const vis = visibleMenuBtns();
  if (!vis.length) return;
  menuIdx = ((idx % vis.length) + vis.length) % vis.length;
  allMenuBtns.forEach((b) => b.classList.remove('sel'));
  allBackBtns.forEach((b) => b.classList.remove('sel'));
  campaignSetup.querySelectorAll<HTMLElement>('.campActCard').forEach((b) => b.classList.remove('sel'));
  document.getElementById('updateInstallBtn')?.classList.remove('sel');
  const cur = vis[menuIdx];
  cur?.classList.add('sel');
  cur?.scrollIntoView({ block: 'nearest' });
  if (currentView === 'main') {
    galaxyFx.setFocus(focusForMenuAct(cur?.dataset.act), true);
  } else if (currentView === 'campaign') {
    const act = cur?.dataset.act || '';
    if (cur?.classList.contains('campActCard')) {
      const mapId: AssaultMapId | 'tython' = act === 'level:campaign_tython' ? 'tython' : 'coruscant';
      const missionId = act === 'level:campaign_act4' ? 'escape_order_monolith' : act === 'level:campaign_act2' ? 'order66_campaign' : '';
      hoverPreview = {
        preview: missionId ? { kind: 'mission', id: missionId } : { kind: 'planet', mapId },
        title: cur.dataset.campTitle || 'Story Campaign',
        sub: '',
        focus: focusForMenuAct(act),
      };
    } else if (act === 'level:campaign_continue' || act === 'level:campaign_new') {
      hoverPreview = {
        preview: { kind: 'planet', mapId: 'coruscant' },
        title: act === 'level:campaign_continue' ? 'Continue Story Campaign' : 'New Story Campaign',
        sub: '',
        focus: 'escape_campaign',
      };
    } else {
      hoverPreview = null;
    }
    updateAssaultPreview();
  }
};

const scrollActiveAssaultCardIntoView = () => {
  const pane = assaultSetup.querySelector<HTMLElement>(`.saStepPane[data-pane="${assaultStep}"]`);
  const activeCard = pane?.querySelector<HTMLElement>('.saCard.active');
  activeCard?.scrollIntoView({ block: 'nearest' });
};

const scrollActiveSquadronCardIntoView = () => {
  const activeCard = squadronCards.querySelector<HTMLElement>('.saCard.active');
  activeCard?.scrollIntoView({ block: 'nearest' });
};

const scrollActiveNonnahCardIntoView = () => {
  const activeCard = nonnahShipCards.querySelector<HTMLElement>('.saCard.active');
  activeCard?.scrollIntoView({ block: 'nearest' });
};

const scrollActivePodraceCardIntoView = () => {
  const pane = podraceSetup.querySelector<HTMLElement>(`.saStepPane[data-pod-pane="${podraceStep}"]`);
  const activeCard = pane?.querySelector<HTMLElement>('.saCard.active');
  activeCard?.scrollIntoView({ block: 'nearest' });
};

const scrollActiveCoruscantCardIntoView = () => {
  const pane = coruscantSetup.querySelector<HTMLElement>(`.saStepPane[data-cor-pane="${coruscantStep}"]`);
  const activeCard = pane?.querySelector<HTMLElement>('.saCard.active');
  activeCard?.scrollIntoView({ block: 'nearest' });
};

const restartCreditsRoll = () => {
  creditsRoll.classList.remove('paused');
  creditsRoll.style.animation = 'none';
  void creditsRoll.offsetWidth;
  creditsRoll.style.animation = '';
  creditsToggleBtn.textContent = isControllerActive() ? 'Pause [A]' : 'Pause';
};

creditsToggleBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const isPaused = creditsRoll.classList.toggle('paused');
  creditsToggleBtn.textContent = isControllerActive()
    ? (isPaused ? 'Resume [A]' : 'Pause [A]')
    : (isPaused ? 'Resume' : 'Pause');
});
creditsRestartBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  restartCreditsRoll();
});

// ---- Automatic Git-Commit Patch Notes & Test Checklist Sub-View ----
type ChangelogFilter = 'latest' | 'all' | 'untested';
let changelogFilter: ChangelogFilter = 'latest';
let changelogFocusIdx = 0;

const syncChangelogNewBadge = () => {
  if (!changelogNewBadge) return;
  const latest = getGitChangelog()[0];
  if (!latest) {
    changelogNewBadge.textContent = 'Log';
    changelogNewBadge.classList.remove('unread');
    return;
  }
  const seen = getLastSeenCommitHash();
  const isUnread = seen !== latest.hash;
  changelogNewBadge.textContent = isUnread ? 'NEW' : (latest.version || latest.hash);
  changelogNewBadge.classList.toggle('unread', isUnread);
};

const syncChangelogHint = () => {
  const padHints = isControllerActive();
  changelogHint.textContent = padHints
    ? 'D-Pad/L-Stick Navigate | A Check Item | X Toggle Commit | LB/RB Filter | B Back'
    : 'Up/Down Navigate | Enter/Click Check Item | X Toggle Commit | Q/E Filter | Esc Back';
};

const syncChangelogFocus = (idx = changelogFocusIdx, scroll = true) => {
  const rows = Array.from(changelogList.querySelectorAll<HTMLButtonElement>('.clCheckItem'));
  if (!rows.length) {
    changelogFocusIdx = 0;
    return;
  }
  changelogFocusIdx = ((idx % rows.length) + rows.length) % rows.length;
  rows.forEach((r, i) => r.classList.toggle('sel', i === changelogFocusIdx));
  if (scroll) {
    rows[changelogFocusIdx]?.scrollIntoView({ block: 'nearest' });
  }
};

const renderChangelogView = () => {
  const entries = getGitChangelog();
  changelogBuildVer.textContent = `Build ${formatDisplayVersion(getInstalledVersion())}`;
  const latestEntry = entries[0];
  if (latestEntry) {
    const lp = getCommitProgress(latestEntry);
    changelogTestCounter.textContent = `Latest Push: ${lp.done} / ${lp.total} tested`;
  } else {
    changelogTestCounter.textContent = '0 / 0 tested';
  }

  changelogTabs.querySelectorAll<HTMLButtonElement>('[data-cl-filter]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.clFilter === changelogFilter);
  });
  syncChangelogHint();

  const filtered: { entry: ChangelogEntry; itemIndices: number[] }[] = [];
  const source = changelogFilter === 'latest' ? entries.slice(0, 1) : entries;
  for (const entry of source) {
    const itemIndices: number[] = [];
    for (let i = 0; i < entry.items.length; i++) {
      if (changelogFilter === 'untested' && isItemTested(entry.hash, i)) continue;
      itemIndices.push(i);
    }
    if (changelogFilter === 'untested' && itemIndices.length === 0) continue;
    filtered.push({ entry, itemIndices });
  }

  changelogList.innerHTML = '';
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'clEmpty';
    empty.textContent =
      changelogFilter === 'untested'
        ? 'All bundled patch notes items are marked tested!'
        : 'No git commit changelog entries bundled in this build.';
    changelogList.appendChild(empty);
    changelogFocusIdx = 0;
    return;
  }

  for (const { entry, itemIndices } of filtered) {
    const card = document.createElement('div');
    card.className = `clCard${entry.isLatest ? ' latest' : ''}`;
    card.dataset.clHash = entry.hash;

    const head = document.createElement('div');
    head.className = 'clCardHead';

    const meta = document.createElement('div');
    meta.className = 'clCardMeta';
    if (entry.isLatest) {
      const lb = document.createElement('span');
      lb.className = 'clLatestBadge';
      lb.textContent = 'LATEST';
      meta.appendChild(lb);
    }
    if (entry.version) {
      const vb = document.createElement('span');
      vb.className = 'clVerBadge';
      vb.textContent = entry.version;
      meta.appendChild(vb);
    }
    const hb = document.createElement('span');
    hb.className = 'clHash';
    hb.textContent = entry.hash;
    const db = document.createElement('span');
    db.textContent = entry.date;
    meta.append(hb, db);

    const prog = getCommitProgress(entry);
    const progEl = document.createElement('div');
    progEl.className = 'clProg';
    progEl.textContent = `${prog.done} / ${prog.total} tested`;
    head.append(meta, progEl);

    const titleEl = document.createElement('div');
    titleEl.className = 'clCardTitle';
    titleEl.textContent = entry.title;

    const itemsWrap = document.createElement('div');
    itemsWrap.className = 'clItems';
    for (const itemIdx of itemIndices) {
      const tested = isItemTested(entry.hash, itemIdx);
      const rowBtn = document.createElement('button');
      rowBtn.type = 'button';
      rowBtn.className = `clCheckItem${tested ? ' tested' : ''}`;
      rowBtn.dataset.clHash = entry.hash;
      rowBtn.dataset.clIdx = String(itemIdx);

      const box = document.createElement('span');
      box.className = 'clCheckBox';
      box.textContent = tested ? '[x]' : '[ ]';

      const txt = document.createElement('span');
      txt.className = 'clCheckText';
      txt.textContent = entry.items[itemIdx];

      rowBtn.append(box, txt);
      rowBtn.addEventListener('mouseenter', () => {
        const rows = Array.from(changelogList.querySelectorAll<HTMLButtonElement>('.clCheckItem'));
        const rIdx = rows.indexOf(rowBtn);
        if (rIdx >= 0) syncChangelogFocus(rIdx, false);
      });
      rowBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const rows = Array.from(changelogList.querySelectorAll<HTMLButtonElement>('.clCheckItem'));
        const rIdx = rows.indexOf(rowBtn);
        if (rIdx >= 0) changelogFocusIdx = rIdx;
        toggleItemTested(entry.hash, itemIdx);
        audio.dialogueChime('passive');
        renderChangelogView();
      });
      itemsWrap.appendChild(rowBtn);
    }

    card.append(head, titleEl, itemsWrap);
    changelogList.appendChild(card);
  }

  syncChangelogFocus(changelogFocusIdx, false);
};

changelogTabs.querySelectorAll<HTMLButtonElement>('[data-cl-filter]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const f = btn.dataset.clFilter as ChangelogFilter;
    if (f === 'latest' || f === 'all' || f === 'untested') {
      changelogFilter = f;
      changelogFocusIdx = 0;
      renderChangelogView();
    }
  });
});

if (versionBadge) {
  versionBadge.addEventListener('click', (e) => {
    e.stopPropagation();
    setView('changelog');
  });
}
syncChangelogNewBadge();

const setView = (v: MenuView) => {
  const prevView = currentView;
  if (prevView === 'changelog' && v !== 'changelog') {
    markLatestCommitSeen();
    syncChangelogNewBadge();
  }
  if (v !== 'assault') {
    menuPreview3d.mountCanvasInto(null);
    menuPreview3d.setSpinEnabled(true);
  }
  currentView = v;
  hoverPreview = null;
  menuBody.style.display = v === 'main' ? 'block' : 'none';
  campaignSetup.style.display = v === 'campaign' ? 'block' : 'none';
  assaultSetup.style.display = v === 'assault' ? 'block' : 'none';
  squadronSetup.style.display = v === 'squadrons' ? 'block' : 'none';
  nonnahSetup.style.display = v === 'nonnah' ? 'block' : 'none';
  podraceSetup.style.display = v === 'podrace' ? 'block' : 'none';
  coruscantSetup.style.display = v === 'coruscant' ? 'block' : 'none';
  optionsView.style.display = v === 'options' ? 'block' : 'none';
  debugView.style.display = v === 'debug' ? 'block' : 'none';
  creditsView.style.display = v === 'credits' ? 'block' : 'none';
  showcaseView.style.display = v === 'showcase' ? 'block' : 'none';
  changelogView.style.display = v === 'changelog' ? 'block' : 'none';
  menuOverlay.classList.add('galaxyBg');
  menuOverlay.classList.toggle('wideCarouselMode', v === 'assault');
  syncGamepadChrome();
  if (v === 'assault') {
    setAssaultStep(0);
    scrollActiveAssaultCardIntoView();
  } else if (v === 'campaign') {
    syncMenuLabels();
    updateAssaultPreview();
    galaxyFx.setFocus('escape_campaign', false);
  } else if (v === 'squadrons') {
    renderSquadronMissions();
    syncSquadronChrome();
    scrollActiveSquadronCardIntoView();
  } else if (v === 'nonnah') {
    renderNonnahShips();
    syncNonnahChrome();
    scrollActiveNonnahCardIntoView();
  } else if (v === 'podrace') {
    setPodraceStep(0);
    scrollActivePodraceCardIntoView();
  } else if (v === 'showcase') {
    renderShowcaseGrid();
    updateAssaultPreview();
    galaxyFx.setFocus('none', false);
  } else if (v === 'changelog') {
    changelogFocusIdx = 0;
    renderChangelogView();
    updateAssaultPreview();
    galaxyFx.setFocus('none', false);
  } else if (v === 'credits') {
    restartCreditsRoll();
    updateAssaultPreview();
    galaxyFx.setFocus('none', false);
  } else {
    updateAssaultPreview();
    if (v !== 'main') galaxyFx.setFocus('none', false);
  }
  let targetIdx = 0;
  if (v === 'main' && prevView !== 'main') {
    const returnAct =
      prevView === 'campaign' ? 'view:campaign' :
      prevView === 'assault' ? 'view:assault' :
      prevView === 'squadrons' || prevView === 'nonnah' ? 'view:squadrons' :
      prevView === 'podrace' ? 'view:podrace' :
      prevView === 'coruscant' ? 'view:coruscant' :
      prevView === 'options' ? 'view:options' :
      prevView === 'credits' ? 'view:credits' :
      prevView === 'showcase' ? 'view:showcase' :
      prevView === 'changelog' ? 'view:changelog' : 'view:debug';
    const found = visibleMenuBtns().findIndex((b) => b.dataset.act === returnAct);
    if (found >= 0) targetIdx = found;
  }
  selectMenu(targetIdx);
  galaxyFx.syncVisible();
  menuPreview3d.syncVisible();
};

interface TauriGlobal {
  core?: { invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T> };
}
const getTauri = (): TauriGlobal | null =>
  (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__ ?? null;

const toggleNativeOrWebFullscreen = async () => {
  const tauri = getTauri();
  if (tauri?.core?.invoke) {
    try {
      await tauri.core.invoke<boolean>('toggle_fullscreen');
      syncMenuLabels();
      return;
    } catch {}
  }
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {}
  syncMenuLabels();
};

window.addEventListener('keydown', (e) => {
  if (e.code === 'F11') {
    e.preventDefault();
    void toggleNativeOrWebFullscreen();
  }
});

const btnGraphics = document.getElementById('btnGraphics');
const btnFullscreen = document.getElementById('btnFullscreen');
const btnQuitDesktop = document.getElementById('btnQuitDesktop');
const btnFlightY = document.getElementById('btnFlightY');
const btnCockpitCam = document.getElementById('btnCockpitCam');
const btnVrModeMain = document.getElementById('btnVrModeMain');
const btnVrMode = document.getElementById('btnVrMode');
const btnTouchCtrl = document.getElementById('btnTouchCtrl');
const btnMute = document.getElementById('btnMute');
const btnMusic = document.getElementById('btnMusic');
const btnUpdate = document.getElementById('btnUpdate');
const updateBanner = document.getElementById('updateBanner');
const updateText = document.getElementById('updateText');
const updateSubText = document.getElementById('updateSubText');
const updateInstallBtn = document.getElementById('updateInstallBtn') as HTMLButtonElement | null;
const updateProgTrack = document.getElementById('updateProgTrack');
const updateProgFill = document.getElementById('updateProgFill');
let latestUpdate: UpdateInfo | null = null;
let updateInProgress = false;
let lastUpdateCheckAt = 0;

if (updateInstallBtn) {
  updateInstallBtn.dataset.act = 'installUpdate';
}

// Unified auto-updater runs ONLY inside the native Android .apk and Windows .exe (never on web browsers)
const showUpdatePrompt = (info: UpdateInfo) => {
  if (!isNativeInstallApp()) return;
  latestUpdate = info;
  const dispCurrent = formatDisplayVersion(info.currentVersion);
  const dispLatest = formatDisplayVersion(info.latestVersion);
  if (versionBadge) versionBadge.textContent = dispCurrent;
  if (info.available && updateBanner && updateText) {
    updateText.textContent = `Update ${dispLatest} available`;
    if (updateSubText && !updateInProgress) {
      updateSubText.style.color = '';
      updateSubText.textContent = isDesktopApp()
        ? `Installed ${dispCurrent} - ready to update & restart`
        : `Installed ${dispCurrent} - ready for in-app update`;
    }
    if (updateInstallBtn && !updateInProgress) {
      updateInstallBtn.disabled = false;
      updateInstallBtn.textContent = 'Update';
    }
    updateBanner.style.display = 'flex';
    if (btnUpdate && !updateInProgress) {
      btnUpdate.innerHTML = `Install ${dispLatest} <span class="key">New</span>`;
    }
    game?.hud.toast(`Update ${dispLatest} available in Menu`, '#88dcff');
    if (currentView === 'main') selectMenu(0);
  }
};

onUpdateProgress((p) => {
  if (!isNativeInstallApp()) return;
  if (p.state === 'downloading' || p.state === 'installing' || p.state === 'restarting') {
    updateInProgress = true;
    if (updateBanner) updateBanner.style.display = 'flex';
    if (updateSubText) {
      updateSubText.style.color = '#bceaff';
      updateSubText.textContent = p.message || 'Downloading update...';
    }
    if (updateProgTrack) updateProgTrack.style.display = 'block';
    if (updateProgFill) updateProgFill.style.width = `${Math.max(3, p.pct)}%`;
    if (updateInstallBtn) {
      updateInstallBtn.disabled = true;
      updateInstallBtn.textContent = p.state === 'restarting' ? 'Restarting' : `${p.pct}%`;
    }
    if (btnUpdate) {
      btnUpdate.innerHTML = `Updating... <span class="key">${p.pct}%</span>`;
    }
  } else if (p.state === 'error') {
    updateInProgress = false;
    if (updateSubText) {
      updateSubText.style.color = '#ff8880';
      updateSubText.textContent = p.message || 'Update failed - tap Retry';
    }
    if (updateInstallBtn) {
      updateInstallBtn.disabled = false;
      updateInstallBtn.textContent = 'Retry';
    }
    if (btnUpdate && latestUpdate?.available) {
      btnUpdate.innerHTML = `Retry ${formatDisplayVersion(latestUpdate.latestVersion)} <span class="key">Retry</span>`;
    }
    game?.hud.toast(p.message || 'Update failed', '#ff7878');
  }
});

const startSelectedUpdate = () => {
  if (!latestUpdate || !isNativeInstallApp() || updateInProgress) return;
  void triggerUpdateInstall(latestUpdate);
};

updateInstallBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  startSelectedUpdate();
});

const runBackgroundUpdateCheck = () => {
  if (!isNativeInstallApp() || updateInProgress) return;
  lastUpdateCheckAt = performance.now();
  checkForUpdates().then(showUpdatePrompt).catch(() => {});
};

let updaterBooted = false;
const ensureNativeUpdaterBooted = () => {
  if (updaterBooted) return;
  if (isNativeInstallApp()) {
    updaterBooted = true;
    if (btnUpdate) btnUpdate.style.display = '';
    if (isDesktopApp() && btnQuitDesktop) btnQuitDesktop.style.display = 'flex';
    void initInstalledVersion().then((v) => {
      if (versionBadge) versionBadge.textContent = formatDisplayVersion(v);
      syncMenuLabels();
    });
    runBackgroundUpdateCheck();
  } else {
    if (btnUpdate) btnUpdate.style.display = 'none';
    if (updateBanner) updateBanner.style.display = 'none';
  }
};

ensureNativeUpdaterBooted();
for (const retryMs of [180, 650, 1600, 3200]) {
  window.setTimeout(ensureNativeUpdaterBooted, retryMs);
}

const maybeRecheckNativeUpdate = (minElapsedMs = 30_000) => {
  ensureNativeUpdaterBooted();
  if (!isNativeInstallApp() || updateInProgress || latestUpdate?.available) return;
  if (performance.now() - lastUpdateCheckAt >= minElapsedMs) {
    runBackgroundUpdateCheck();
  }
};

(window as unknown as { __onNativeAppResume?: () => void }).__onNativeAppResume = () => {
  maybeRecheckNativeUpdate(15_000);
};
window.addEventListener('focus', () => maybeRecheckNativeUpdate(30_000));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) maybeRecheckNativeUpdate(20_000);
});
window.setInterval(() => {
  if (!document.hidden && menuOverlay.style.display !== 'none') {
    maybeRecheckNativeUpdate(70_000);
  }
}, 75_000);

if (isDesktopApp() && btnQuitDesktop) {
  btnQuitDesktop.style.display = 'flex';
}
if (isMobileDevice && btnFullscreen) {
  btnFullscreen.style.display = 'none';
}
if (isMobileDevice) {
  if (btnVrModeMain) btnVrModeMain.style.display = 'none';
  if (btnVrMode) btnVrMode.style.display = 'none';
}

const syncMenuLabels = () => {
  const inO66 = !!game?.order66?.active;
  const inCampaign = !!game?.campaign?.active;
  const inAssault = !!game?.assault?.active;
  const inPodrace = !!game?.podrace?.active;
  const inNonnah = !!game?.nonnah?.active;
  const inSullust = !!game?.sullust?.active;
  const inCorellia = !!game?.corellia?.active;
  const inKile2 = !!game?.kile2?.active;
  const inRogue = !!game?.rogue?.active;
  const inScarif = !!game?.scarifBattle?.active;
  const inJedi = !!game?.jediStarfighter?.active;
  const inRc = !!game?.republicCommando?.active;
  const isStarted = !!game?.started;
  menuOverlay.classList.toggle('titleScreen', !isStarted);
  btnResume.style.display = isStarted ? 'flex' : 'none';
  if (btnAssaultSwitchShip) {
    const canSwitch =
      (inAssault && !game?.assault.getStatus().winner) ||
      (inNonnah && !game?.nonnah.completed && !game?.nonnah.failed) ||
      (inCorellia && !game?.corellia.completed && !game?.corellia.failed) ||
      (inKile2 && !game?.kile2.completed && !game?.kile2.failed) ||
      (inRogue && !game?.rogue.completed && !game?.rogue.failed) ||
      (inSullust && !game?.sullust.completed && !game?.sullust.failed && !game?.sullust.inHangar) ||
      (inJedi && !game?.jediStarfighter.completed && !game?.jediStarfighter.failed && !game?.jediStarfighter.inHangar);
    btnAssaultSwitchShip.style.display = canSwitch ? 'flex' : 'none';
  }
  sandboxOnlyEls.forEach((el) => { el.style.display = (inO66 || inCampaign || inAssault || inPodrace || inNonnah || inSullust || inCorellia || inKile2 || inRogue || inScarif || inJedi || inRc) ? 'none' : ''; });

  const campSaved = EscapeOrderCampaign.getSavedCheckpoint();
  if (btnCampaignContinue && campaignCpLabel) {
    if (campSaved && campSaved.cp > 0) {
      btnCampaignContinue.style.display = 'flex';
      campaignCpLabel.textContent = campSaved.stageTag;
    } else {
      btnCampaignContinue.style.display = 'none';
    }
  }
  if (campaignProgBadge && campaignAlignBadge) {
    const alignSt = getAlignmentState();
    const alignTxt = alignmentLabel(alignSt.score);
    campaignAlignBadge.textContent = alignTxt;
    campaignAlignBadge.style.color = alignSt.score >= 15 ? '#66e4ff' : alignSt.score <= -15 ? '#ff5c66' : '#f2d282';
    if (campSaved && campSaved.cp >= 11) {
      campaignProgBadge.textContent = 'Campaign: Acts I - IV Complete';
    } else if (campSaved && campSaved.cp >= 9) {
      campaignProgBadge.textContent = `Progress: ${campSaved.stageTag} (Monolith Ready)`;
    } else if (campSaved && campSaved.cp > 0) {
      campaignProgBadge.textContent = `Progress: ${campSaved.stageTag} (Act ${campSaved.act}/4)`;
    } else {
      campaignProgBadge.textContent = 'Progress: 4-Act Story Campaign';
    }
  }

  const gfxMode = game ? game.graphicsMode : pendingOpts.graphicsMode;
  if (btnGraphics) {
    const gLabel =
      gfxMode === 'ultra_low'
        ? 'Lite PBR (Low-RAM)'
        : gfxMode === 'mobile'
          ? 'Mobile PBR (30 FPS)'
          : gfxMode === 'performance'
            ? 'Performance'
            : gfxMode === 'pc'
              ? 'PC High (4x MSAA)'
              : gfxMode === 'quality'
                ? 'Ultra (GTAO)'
                : 'Auto';
    btnGraphics.innerHTML = `Graphics <span class="key">${gLabel}</span>`;
  }
  const gpuInfoBadge = document.getElementById('gpuInfoBadge');
  if (gpuInfoBadge) {
    const gpu = getProbedGpuInfo();
    const edition = isTauriDesktopApp || IS_DEDICATED_PC_BUILD
      ? 'PC Native Edition (dGPU Enforced)'
      : isMobileDevice
        ? 'Mobile WebGL2'
        : 'Browser WebGL2 (high-performance)';
    const fpsTag = game && game.started
      ? game.smallScreen
        ? ` / ${Math.round(game.fps)}/${game.targetFps} FPS`
        : ` / ${Math.round(game.fps)} FPS`
      : '';
    const tip = !isMobileDevice && gpu.isIntegratedOrSoftware
      ? 'Integrated/Software GPU active - use Escape-Order-42-PC.exe or set browser to High Performance GPU in Windows Graphics Settings.'
      : `${edition}${fpsTag}`;
    gpuInfoBadge.classList.toggle('warn', !isMobileDevice && gpu.isIntegratedOrSoftware);
    gpuInfoBadge.innerHTML = `<b>GPU:</b> ${gpu.label}<span class="gpuSub">${tip}</span>`;
  }
  if (btnFullscreen && !isMobileDevice) {
    const tauri = getTauri();
    if (tauri?.core?.invoke) {
      tauri.core.invoke<boolean>('is_fullscreen').then((fs) => {
        btnFullscreen.innerHTML = `Fullscreen <span class="key">${fs ? 'On (F11)' : 'Windowed (F11)'}</span>`;
      }).catch(() => {});
    } else {
      const fs = Boolean(document.fullscreenElement);
      btnFullscreen.innerHTML = `Fullscreen <span class="key">${fs ? 'On (F11)' : 'Off (F11)'}</span>`;
    }
  }

  const invY = game ? game.invertFlightY : pendingOpts.invertFlightY;
  if (btnFlightY) {
    btnFlightY.innerHTML = invY
      ? 'Flight Pitch <span class="key">Inverted</span>'
      : 'Flight Pitch <span class="key">Normal</span>';
  }

  const camMode = game ? game.shipCamMode : pendingOpts.shipCamMode;
  if (btnCockpitCam) {
    const camLabel = camMode === 'cockpit' ? 'Cockpit' : camMode === 'close' ? 'Close' : 'Standard';
    btnCockpitCam.innerHTML = `Starship View <span class="key">${camLabel}</span>`;
  }

  if (!isMobileDevice) {
    const vrLabel = game
      ? (game.vr.isActive() ? `${game.vr.getModeLabel()} (V)` : `${game.vr.isWebXrAvailable() ? 'OpenXR Ready' : 'Off'} (V)`)
      : (pendingOpts.vrRequested ? 'Arm on Launch (V)' : 'Off (V)');
    if (btnVrMode) btnVrMode.innerHTML = `VR Cockpit Mode <span class="key">${vrLabel}</span>`;
    if (btnVrModeMain) btnVrModeMain.innerHTML = `VR Cockpit Mode <span class="key">${vrLabel}</span>`;
  }

  const touchM = game ? game.input.touchControlsMode : pendingOpts.touchControlsMode;
  if (btnTouchCtrl) {
    btnTouchCtrl.innerHTML = `Touch Controls <span class="key">${touchM === 'on' ? 'On' : touchM === 'off' ? 'Off' : 'Auto'}</span>`;
  }

  if (btnMute) {
    btnMute.innerHTML = audio.muted
      ? 'Audio <span class="key">Muted</span>'
      : 'Audio <span class="key">On</span>';
  }

  if (btnMusic) {
    btnMusic.innerHTML = audio.musicMuted
      ? 'Music <span class="key">Off</span>'
      : 'Music <span class="key">On</span>';
  }

  if (isNativeInstallApp() && btnUpdate && !latestUpdate?.available && !updateInProgress) {
    btnUpdate.innerHTML = `Check for Updates <span class="key">${formatDisplayVersion(getInstalledVersion())}</span>`;
  }
};

syncMenuLabels();
selectMenu(0);

const resume = (g: Game) => {
  audio.init();
  hideLoadingScreen();
  if (isMobileDevice) menuPreview3d.releaseGpuResources(true);
  gameCanvas.classList.add('activeScene');
  menuOverlay.style.display = 'none';
  galaxyFx.syncVisible();
  menuPreview3d.syncVisible();
  cancelBattleEndTransition();
  missionComplete.style.display = 'none';
  assaultResult.style.display = 'none';
  g.started = true;
  g.setPaused(false);
  if (hangarOverlayOpen && (g.sullust?.inHangar || g.jediStarfighter?.inHangar)) {
    hangarOverlay.style.display = 'flex';
    syncHangarOverlay();
  }
  if (!assaultShipPickerOpen && !hangarOverlayOpen && !g.input.isMobile && !g.input.usingGamepad && !g.input.pad.connected) {
    g.input.requestLock();
  }
};

const isRespawnShipAvail = (v: ShipVariant): boolean =>
  game?.assault?.active ? game.assault.isShipAvailable(v) : true;

const renderRespawnPicker = () => {
  rspShipCards.innerHTML = respawnShipOpts.map((o) => {
    const avail = isRespawnShipAvail(o.variant);
    const sub = avail ? o.stats : 'Claimed (1 per match)';
    const accent = o.faction === 'alliance' ? '#68e0ff' : '#ff685e';
    return `
    <button class="saCard ${respawnShipChoice === o.variant && avail ? 'sel' : ''} ${avail ? '' : 'claimed'}" data-rsp-ship="${o.variant}" style="--card-accent:${accent}">
      <span class="saCardBadge">${o.role}</span>
      <span class="saCardTitle">${o.name}</span>
      <span class="saCardSub">${sub}</span>
    </button>
  `;
  }).join('');
  const cur = respawnShipOpts.find((o) => o.variant === respawnShipChoice && isRespawnShipAvail(o.variant))
    ?? respawnShipOpts.find((o) => isRespawnShipAvail(o.variant))
    ?? respawnShipOpts[0];
  if (cur) {
    respawnShipChoice = cur.variant;
    rspShipStats.textContent = `${cur.name} / ${cur.role} / ${cur.stats}`;
  } else {
    rspShipStats.textContent = '';
  }
  rspShipCards.querySelectorAll<HTMLButtonElement>('[data-rsp-ship]').forEach((b) => {
    b.addEventListener('mouseenter', () => {
      const opt = respawnShipOpts.find((o) => o.variant === b.dataset.rspShip);
      if (opt) {
        const avail = isRespawnShipAvail(opt.variant);
        rspShipStats.textContent = avail
          ? `${opt.name} / ${opt.role} / ${opt.stats}`
          : `${opt.name} / Already claimed in this match (1 per match)`;
      }
    });
    b.addEventListener('mouseleave', () => {
      const sel = respawnShipOpts.find((o) => o.variant === respawnShipChoice) ?? respawnShipOpts[0];
      if (sel) {
        rspShipStats.textContent = `${sel.name} / ${sel.role} / ${sel.stats}`;
      }
    });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const v = b.dataset.rspShip as ShipVariant;
      if (!isRespawnShipAvail(v)) {
        const opt = respawnShipOpts.find((o) => o.variant === v);
        if (opt) rspShipStats.textContent = `${opt.name} / Already claimed in this match (1 per match)`;
        return;
      }
      if (respawnShipChoice === v) {
        confirmRespawnDeploy();
      } else {
        respawnShipChoice = v;
        renderRespawnPicker();
      }
    });
  });
  rspShipCards.querySelector<HTMLElement>('.saCard.sel')?.scrollIntoView({ block: 'nearest' });
  syncGamepadChrome();
};

const openRespawnPicker = (st: AssaultStatus) => {
  if (!game) return;
  respawnShipOpts = getMapAssaultShips(st.era, st.playerFaction, st.mapId);
  const currentVar = game.assault.playerVariant;
  const firstAvail = respawnShipOpts.find((s) => isRespawnShipAvail(s.variant))?.variant ?? 'starfighter';
  respawnShipChoice =
    respawnShipOpts.some((s) => s.variant === currentVar) && isRespawnShipAvail(currentVar)
      ? currentVar
      : firstAvail;
  const facName = st.playerFaction === 'alliance' ? st.allianceName : st.empireName;
  const remTickets = st.playerFaction === 'alliance' ? st.allianceTickets : st.empireTickets;
  rspSub.textContent = `${st.mapName} / ${facName} / ${remTickets} Reinforcements Left`;
  assaultShipPickerOpen = true;
  game.input.exitLock();
  renderRespawnPicker();
  assaultShipPicker.style.display = 'flex';
};

const openNonnahRespawnPicker = () => {
  if (!game) return;
  respawnShipOpts = NONNAH_REBEL_SHIPS;
  const currentVar = game.nonnah.playerVariant;
  respawnShipChoice = respawnShipOpts.some((s) => s.variant === currentVar) ? currentVar : 'starfighter';
  const obj = game.nonnah.getObjective();
  rspSub.textContent = `Chorax / Rebel Alliance / Nonnah Hull ${obj.nonnahHullPct}%`;
  assaultShipPickerOpen = true;
  game.input.exitLock();
  renderRespawnPicker();
  assaultShipPicker.style.display = 'flex';
};

const openSullustRespawnPicker = () => {
  if (!game) return;
  respawnShipOpts = NONNAH_REBEL_SHIPS;
  const currentVar = game.sullust.playerVariant;
  respawnShipChoice = respawnShipOpts.some((s) => s.variant === currentVar) ? currentVar : 'ywing';
  const obj = game.sullust.getObjective();
  rspSub.textContent = `Sullust / Rebel Alliance / Stage ${Math.min(obj.stage + 1, obj.totalStages)} of ${obj.totalStages}`;
  assaultShipPickerOpen = true;
  game.input.exitLock();
  renderRespawnPicker();
  assaultShipPicker.style.display = 'flex';
};

const openCorelliaRespawnPicker = () => {
  if (!game) return;
  respawnShipOpts = NONNAH_REBEL_SHIPS;
  const currentVar = game.corellia.playerVariant;
  respawnShipChoice = respawnShipOpts.some((s) => s.variant === currentVar) ? currentVar : 'starfighter';
  const obj = game.corellia.getObjective();
  rspSub.textContent = `Corellia / Rebel Alliance / Madine Shuttle ${obj.shuttleHullPct}%`;
  assaultShipPickerOpen = true;
  game.input.exitLock();
  renderRespawnPicker();
  assaultShipPicker.style.display = 'flex';
};

const openKile2RespawnPicker = () => {
  if (!game) return;
  respawnShipOpts = NONNAH_REBEL_SHIPS;
  const currentVar = game.kile2.playerVariant;
  respawnShipChoice = respawnShipOpts.some((s) => s.variant === currentVar) ? currentVar : 'starfighter';
  const obj = game.kile2.getObjective();
  rspSub.textContent = `Kile II / Rebel Alliance / Stage ${Math.min(obj.stage + 1, obj.totalStages)} of ${obj.totalStages}`;
  assaultShipPickerOpen = true;
  game.input.exitLock();
  renderRespawnPicker();
  assaultShipPicker.style.display = 'flex';
};

const openRogueRespawnPicker = () => {
  if (!game) return;
  respawnShipOpts = NONNAH_REBEL_SHIPS;
  const currentVar = game.rogue.playerVariant;
  respawnShipChoice = respawnShipOpts.some((s) => s.variant === currentVar) ? currentVar : 'starfighter';
  const obj = game.rogue.getObjective();
  rspSub.textContent = `${obj.planetName} / Rebel Alliance / Stage ${Math.min(obj.stage + 1, obj.totalStages)} of ${obj.totalStages}`;
  assaultShipPickerOpen = true;
  game.input.exitLock();
  renderRespawnPicker();
  assaultShipPicker.style.display = 'flex';
};

const openJediRespawnPicker = () => {
  if (!game) return;
  respawnShipOpts = JEDI_RESPAWN_SHIPS;
  const currentVar = game.jediStarfighter.playerVariant;
  respawnShipChoice = respawnShipOpts.some((s) => s.variant === currentVar) ? currentVar : 'delta7';
  const obj = game.jediStarfighter.getObjective();
  rspSub.textContent = `Geonosis / Jedi Strike Team / Stage ${Math.min(obj.stage + 1, obj.totalStages)} of ${obj.totalStages}`;
  assaultShipPickerOpen = true;
  game.input.exitLock();
  renderRespawnPicker();
  assaultShipPicker.style.display = 'flex';
};

const closeRespawnPicker = () => {
  assaultShipPickerOpen = false;
  assaultShipPicker.style.display = 'none';
  // Swallow any menu navigation edges (D-pad Left/Right, C, X) so they never leak into
  // cycleShipCamMode() / S-foil toggles on the freshly spawned starfighter.
  if (game) {
    game.input.endFrame();
    const pad = game.input.pad;
    pad.prev = pad.buttons.slice();
    pad.prevLt = pad.lt;
    pad.prevRt = pad.rt;
  }
};

let respawnDeployBusy = false;

const confirmRespawnDeploy = () => {
  if (!game || !assaultShipPickerOpen || respawnDeployBusy) return;
  const chosen = respawnShipChoice;
  const ensureChosenLoaded = async () => {
    if (isOgShipVariant(chosen)) {
      const ogKey = OG_VARIANT_TO_KEY[chosen];
      if (!hasOgModel(ogKey)) {
        await loadOgModel(ogKey, game!.isMobileGraphics);
      }
    } else if (!hasFotgModel(chosen as FotgModelKey)) {
      await loadFotgModel(chosen as FotgModelKey, game!.isMobileGraphics);
    }
  };
  respawnDeployBusy = true;
  void (async () => {
    try {
      await ensureChosenLoaded();
      if (!game || !assaultShipPickerOpen) return;
      const savedCamMode = game.shipCamMode;
      if (game.assault.active && game.assault.awaitingShipSelect) {
        closeRespawnPicker();
        selectedShip = chosen;
        game.assault.deployRespawnShip(chosen);
      } else if (game.nonnah?.active && game.nonnah.awaitingShipSelect) {
        closeRespawnPicker();
        selectedNonnahShip = chosen;
        game.nonnah.deployRespawnShip(chosen);
      } else if (game.sullust?.active && game.sullust.awaitingShipSelect) {
        closeRespawnPicker();
        game.sullust.deployRespawnShip(chosen);
      } else if (game.corellia?.active && game.corellia.awaitingShipSelect) {
        closeRespawnPicker();
        selectedNonnahShip = chosen;
        game.corellia.deployRespawnShip(chosen);
      } else if (game.kile2?.active && game.kile2.awaitingShipSelect) {
        closeRespawnPicker();
        selectedNonnahShip = chosen;
        game.kile2.deployRespawnShip(chosen);
      } else if (game.rogue?.active && game.rogue.awaitingShipSelect) {
        closeRespawnPicker();
        selectedNonnahShip = chosen;
        game.rogue.deployRespawnShip(chosen);
      } else if (game.jediStarfighter?.active && game.jediStarfighter.awaitingShipSelect) {
        closeRespawnPicker();
        game.jediStarfighter.deployRespawnShip(chosen);
      } else {
        return;
      }
      // Lock shipCamMode strictly across respawn and enforce post-spawn input grace window
      game.shipCamMode = savedCamMode;
      pendingOpts.shipCamMode = savedCamMode;
      if (game.activeShip) {
        game.activeShip.spawnInputGraceT = Math.max(game.activeShip.spawnInputGraceT, 0.65);
      }
      if (!game.input.usingGamepad && !game.input.pad.connected && !game.input.isMobile) {
        game.input.requestLock();
      }
    } finally {
      respawnDeployBusy = false;
    }
  })();
};

rspDeployBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  confirmRespawnDeploy();
});

let mcFocusIdx = 0;
let arFocusIdx = 0;
const mcBtns = [mcReplayBtn, mcReturnBtn];
const arBtns = [arReplayBtn, arMenuBtn];

const syncMcFocus = (idx = mcFocusIdx) => {
  mcFocusIdx = ((idx % mcBtns.length) + mcBtns.length) % mcBtns.length;
  mcBtns.forEach((b, i) => b.classList.toggle('sel', i === mcFocusIdx));
};
const syncArFocus = (idx = arFocusIdx) => {
  arFocusIdx = ((idx % arBtns.length) + arBtns.length) % arBtns.length;
  arBtns.forEach((b, i) => b.classList.toggle('sel', i === arFocusIdx));
};
mcBtns.forEach((b, i) => b.addEventListener('mouseenter', () => syncMcFocus(i)));
arBtns.forEach((b, i) => b.addEventListener('mouseenter', () => syncArFocus(i)));

const isModalDialogOpen = (): boolean =>
  briefingOpen ||
  missionComplete.style.display === 'flex' ||
  assaultResult.style.display === 'flex' ||
  (assaultShipPickerOpen && assaultShipPicker.style.display === 'flex') ||
  loadingScreen.style.display === 'block' ||
  bfLoader.isActive() ||
  !!game?.workbench?.active ||
  menuPreview3d.showcaseActive ||
  !!game?.showcaseActive ||
  isDialogueOpen();

const navigateAssaultGrid = (dx: number, dy: number) => {
  hoverPreview = null;
  if (assaultStep === 0) {
    const cards = Array.from(saEraCards.querySelectorAll<HTMLButtonElement>('[data-era]'));
    const cur = Math.max(0, cards.findIndex((b) => b.dataset.era === selectedEra));
    const next = navigate2DGrid(cards, cur, dx, dy);
    if (next !== cur) {
      selectedEra = (cards[next]?.dataset.era as AssaultEra) ?? selectedEra;
      ensureMapMatchesEra();
      const opts = getMapAssaultShips(selectedEra, selectedFaction);
      if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
      audio.playUiSound('carousel');
      renderAssaultEras();
    }
    syncAssaultWizardChrome();
  } else if (assaultStep === 1) {
    const step = dx !== 0 ? dx : dy;
    if (step !== 0) cycleAssaultCarousel('map', step > 0 ? 1 : -1);
  } else if (assaultStep === 2) {
    const cards = Array.from(saFactionCards.querySelectorAll<HTMLButtonElement>('[data-faction]'));
    const cur = Math.max(0, cards.findIndex((b) => b.dataset.faction === selectedFaction));
    const next = navigate2DGrid(cards, cur, dx, dy);
    if (next !== cur) {
      selectedFaction = (cards[next]?.dataset.faction as AssaultFaction) ?? selectedFaction;
      const opts = getMapAssaultShips(selectedEra, selectedFaction);
      if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
      audio.playUiSound('carousel');
      renderAssaultFactions();
    }
    syncAssaultWizardChrome();
  } else {
    const step = dx !== 0 ? dx : dy;
    if (step !== 0) cycleAssaultCarousel('ship', step > 0 ? 1 : -1);
  }
};

const cycleOptionDir = (act: string, dir: number): boolean => {
  if (act === 'graphics') {
    const order: GraphicsMode[] = ['ultra_low', 'mobile', 'performance', 'auto', 'pc', 'quality'];
    const cur = game ? game.graphicsMode : pendingOpts.graphicsMode;
    const next = order[(order.indexOf(cur) + dir + order.length) % order.length];
    pendingOpts.graphicsMode = next;
    if (game) {
      game.setGraphicsMode(next);
      const label =
        next === 'ultra_low'
          ? 'Lite PBR (Low-RAM / 30 FPS)'
          : next === 'mobile'
            ? 'Mobile PBR (Crisp 30 FPS + IBL)'
            : next === 'performance'
              ? 'Performance (60 FPS)'
              : next === 'pc'
                ? 'PC High (4x MSAA + 60 FPS dGPU)'
                : next === 'quality'
                  ? 'Ultra Quality (Photorealistic GTAO)'
                  : 'Auto (Adaptive FPS)';
      game.hud.toast(`Graphics: ${label}`, '#88dcff');
    } else {
      try { localStorage.setItem('eo42_gfx_mode_v3', next); } catch {}
    }
    syncMenuLabels();
    return true;
  }
  if (act === 'cockpitCam') {
    const order: ShipCamMode[] = ['standard', 'close', 'cockpit'];
    const cur = game ? game.shipCamMode : pendingOpts.shipCamMode;
    const next = order[(order.indexOf(cur) + dir + order.length) % order.length];
    pendingOpts.shipCamMode = next;
    if (game) {
      game.shipCamMode = next;
      const label = next === 'cockpit' ? 'Cockpit' : next === 'close' ? 'Close' : 'Standard';
      game.hud.toast(`Starship view: ${label} (C / R3)`, '#88dcff');
    }
    syncMenuLabels();
    return true;
  }
  if (act === 'touchCtrl') {
    const order: ('auto' | 'on' | 'off')[] = ['auto', 'on', 'off'];
    const cur = game ? game.input.touchControlsMode : pendingOpts.touchControlsMode;
    const next = order[(order.indexOf(cur) + dir + order.length) % order.length];
    pendingOpts.touchControlsMode = next;
    if (game) {
      game.input.touchControlsMode = next;
      game.hud.toast(`Touch controls: ${next.toUpperCase()}`, '#88dcff');
    }
    syncMenuLabels();
    return true;
  }
  if (act === 'flightY' || act === 'mute' || act === 'music') {
    runAction(act);
    return true;
  }
  return false;
};

const dispatchUiNav = (nav: UiNavInput) => {
  if (loadingPromise || loadingScreen.style.display === 'block' || bfLoader.isActive()) return;
  if (game?.input.usingGamepad && !uiUsingGamepad) {
    uiUsingGamepad = true;
    syncGamepadChrome();
  }

  // 0. Rogue Squadron 3D X-Wing Tactical Briefing Room Modal
  if (briefingOpen && briefingOverlay.style.display === 'flex') {
    const visBrief = getVisibleBriefingBtns();
    if (nav.dx !== 0 || nav.dy !== 0) {
      syncBriefingFocus(briefingFocusIdx + (nav.dx !== 0 ? (nav.dx > 0 ? 1 : -1) : (nav.dy > 0 ? 1 : -1)));
    } else if (nav.confirm || nav.start) {
      visBrief[briefingFocusIdx]?.click();
    } else if (nav.cancel) {
      rbBackBtn.click();
    }
    return;
  }

  // 1. Mission Complete / Failed Modal (Order 66, Nonnah, Tatooine Podrace)
  if (missionComplete.style.display === 'flex') {
    if (nav.dx !== 0 || nav.dy !== 0) {
      syncMcFocus(navigate2DGrid(mcBtns, mcFocusIdx, nav.dx, nav.dy));
    } else if (nav.confirm || nav.start) {
      mcBtns[mcFocusIdx]?.click();
    } else if (nav.cancel) {
      mcReturnBtn.click();
    }
    return;
  }

  // 2. Starship Assault Spectacular Fleet & Squadron Debriefing Modal
  if (assaultResult.style.display === 'flex') {
    if (nav.dx !== 0) {
      syncArFocus(arFocusIdx + (nav.dx > 0 ? 1 : -1));
    } else if (nav.dy !== 0) {
      if (arBody.scrollHeight > arBody.clientHeight + 8) {
        arBody.scrollBy({ top: nav.dy * 150, behavior: 'smooth' });
      } else {
        syncArFocus(arFocusIdx + (nav.dy > 0 ? 1 : -1));
      }
    } else if (nav.confirm || nav.start) {
      arBtns[arFocusIdx]?.click();
    } else if (nav.cancel) {
      arMenuBtn.click();
    }
    return;
  }

  // 3. Mid-Match Starfighter Respawn / Redeploy Ship Picker
  if (assaultShipPickerOpen && assaultShipPicker.style.display === 'flex') {
    if (nav.start) {
      game?.setPaused(true);
      return;
    }
    const availCards = Array.from(rspShipCards.querySelectorAll<HTMLButtonElement>('[data-rsp-ship]:not(.claimed)'));
    if (availCards.length === 0) return;
    if (nav.dx !== 0 || nav.dy !== 0) {
      const curIdx = Math.max(0, availCards.findIndex((b) => b.dataset.rspShip === respawnShipChoice));
      const nextIdx = navigate2DGrid(availCards, curIdx, nav.dx, nav.dy);
      respawnShipChoice = (availCards[nextIdx]?.dataset.rspShip as ShipVariant) ?? respawnShipChoice;
      renderRespawnPicker();
    } else if (nav.confirm && isRespawnShipAvail(respawnShipChoice)) {
      confirmRespawnDeploy();
    }
    return;
  }

  // 3b. Interactive 3D Hangar Bay Starfighter Selection (Raid on Sullust & Jedi Starfighter Geonosis)
  if (hangarOverlayOpen && (game?.sullust?.inHangar || game?.jediStarfighter?.inHangar) && menuOverlay.style.display === 'none') {
    if (nav.cancel) {
      returnToMainMenu();
      return;
    }
    if (nav.actionY && hgBriefBtn && hgBriefBtn.style.display !== 'none') {
      hgBriefBtn.click();
      return;
    }
    if (nav.dx !== 0 || nav.prevTab || nav.nextTab) {
      const dir = nav.dx !== 0 ? (nav.dx > 0 ? 1 : -1) : (nav.nextTab ? 1 : -1);
      getActiveHangarController().mission?.selectHangarDelta(dir);
      syncHangarOverlay();
      return;
    }
    if (nav.confirm || nav.start) {
      confirmHangarSortieLaunch();
      return;
    }
  }

  // 3c. Full-Screen 3D Showcase Interactive Viewer (handles Gamepad + Keyboard BEFORE menuOverlay guard!)
  if ((menuPreview3d.showcaseActive || game?.showcaseActive) && showcase3dOverlay.style.display === 'flex') {
    if (nav.cancel) {
      closeShowcaseViewer();
      return;
    }
    if (nav.actionY) {
      if (menuPreview3d.showcaseActive) menuPreview3d.resetShowcaseCamera();
      else game?.resetShipShowcaseCamera();
      audio.dialogueChime('passive');
      return;
    }
    if (nav.actionX) {
      const firstFeat = sc3dFeatureBar.querySelector<HTMLButtonElement>('.sc3dFeatBtn');
      if (firstFeat) firstFeat.click();
      return;
    }
    if (nav.prevTab || nav.nextTab) {
      const catId = showcaseSelectedCategory ?? activeShowcaseItem?.category ?? SHOWCASE_CATEGORIES[0].id;
      const items = getShowcaseItemsByCategory(catId);
      if (items.length > 0) {
        const curIdx = activeShowcaseItem ? Math.max(0, items.findIndex((it) => it.id === activeShowcaseItem!.id)) : 0;
        const dir = nav.nextTab ? 1 : -1;
        const nextItem = items[(curIdx + dir + items.length) % items.length];
        if (nextItem) void openShowcaseViewer(nextItem);
      }
      return;
    }
    const btns = getShowcase3dBtns();
    if (btns.length > 0) {
      if (nav.dx !== 0 || nav.dy !== 0) {
        const step = nav.dx !== 0 ? (nav.dx > 0 ? 1 : -1) : (nav.dy > 0 ? 1 : -1);
        syncShowcase3dFocus(sc3dFocusIdx + step);
        return;
      }
      if (nav.confirm || nav.start) {
        btns[sc3dFocusIdx]?.click();
        return;
      }
    }
    return;
  }

  // 4. Main / Pause Menu & Sub-Views (Starship Battle Wizard, Story Campaign, Options, Debug)
  if (menuOverlay.style.display === 'none') return;

  if (currentView === 'campaign') {
    if (nav.cancel) {
      audio.playUiSound('back');
      setView('main');
      return;
    }
    if (nav.dx !== 0 || nav.dy !== 0) {
      const vis = visibleMenuBtns();
      if (vis.length) {
        audio.playUiSound('move');
        selectMenu(navigate2DGrid(vis, menuIdx, nav.dx, nav.dy));
      }
      return;
    }
    if (nav.confirm || nav.start) {
      audio.playUiSound('select');
      runAction(visibleMenuBtns()[menuIdx]?.dataset.act || 'back');
    }
    return;
  }

  if (currentView === 'assault') {
    if (nav.cancel) {
      audio.playUiSound('back');
      if (assaultStep > 0) setAssaultStep(assaultStep - 1);
      else setView('main');
      return;
    }
    if (nav.actionX) {
      const order: AssaultSplitscreenMode[] = ['off', 'coop', 'versus'];
      const nextIdx = (order.indexOf(selectedAssaultSplit) + 1) % order.length;
      selectedAssaultSplit = order[nextIdx];
      if (selectedAssaultSplit !== 'off') pendingOpts.vrRequested = false;
      audio.playUiSound('move');
      syncAssaultSplitUI();
      syncMenuLabels();
      syncAssaultWizardChrome();
      return;
    }
    if (nav.actionY && selectedAssaultSplit !== 'off') {
      audio.playUiSound('carousel');
      cycleAssaultP2Ship(1);
      return;
    }
    if (nav.prevTab) {
      if (assaultStep > 0) {
        audio.playUiSound('back');
        setAssaultStep(assaultStep - 1);
      }
      return;
    }
    if (nav.nextTab) {
      if (assaultStep < 3) {
        audio.playUiSound('select');
        setAssaultStep(assaultStep + 1);
      }
      return;
    }
    if (nav.dx !== 0 || nav.dy !== 0) {
      navigateAssaultGrid(nav.dx, nav.dy);
      return;
    }
    if (nav.confirm || nav.start) {
      if (assaultStep < 3) {
        audio.playUiSound('select');
        setAssaultStep(assaultStep + 1);
      } else {
        audio.playUiSound('select');
        launchAssault();
      }
    }
    return;
  }

  if (currentView === 'squadrons') {
    if (nav.cancel) {
      audio.playUiSound('back');
      setView('main');
      return;
    }
    if (nav.prevTab || nav.nextTab || nav.dx !== 0) {
      const nextCat: MissionCategory = selectedMissionCategory === 'starfighter' ? 'on_foot' : 'starfighter';
      setMissionCategory(nextCat);
      return;
    }
    if (nav.dy !== 0) {
      hoverPreview = null;
      const cards = Array.from(squadronCards.querySelectorAll<HTMLButtonElement>('[data-sq-mission]'));
      if (cards.length) {
        const cur = Math.max(0, cards.findIndex((b) => b.dataset.sqMission === selectedSquadronMission));
        const next = navigate2DGrid(cards, cur, 0, nav.dy);
        if (next !== cur) audio.playUiSound('move');
        selectedSquadronMission = (cards[next]?.dataset.sqMission as SquadronMissionId) ?? selectedSquadronMission;
        renderSquadronMissions();
        syncSquadronChrome();
        scrollActiveSquadronCardIntoView();
      }
      return;
    }
    if (nav.confirm || nav.start) {
      audio.playUiSound('select');
      confirmSquadronMission();
    }
    return;
  }

  if (currentView === 'nonnah') {
    if (nav.cancel) {
      setView('squadrons');
      return;
    }
    if (nav.dx !== 0 || nav.dy !== 0) {
      hoverPreview = null;
      const cards = Array.from(nonnahShipCards.querySelectorAll<HTMLButtonElement>('[data-nonnah-ship]'));
      if (cards.length) {
        const cur = Math.max(0, cards.findIndex((b) => b.dataset.nonnahShip === selectedNonnahShip));
        const next = navigate2DGrid(cards, cur, nav.dx, nav.dy);
        selectedNonnahShip = (cards[next]?.dataset.nonnahShip as ShipVariant) ?? selectedNonnahShip;
        renderNonnahShips();
        syncNonnahChrome();
        scrollActiveNonnahCardIntoView();
      }
      return;
    }
    if (nav.confirm || nav.start) {
      launchNonnah();
    }
    return;
  }

  if (currentView === 'podrace') {
    if (nav.cancel) {
      if (podraceStep > 0) setPodraceStep(podraceStep - 1);
      else setView('main');
      scrollActivePodraceCardIntoView();
      return;
    }
    if (nav.actionX) {
      selectedPodraceSplit = !selectedPodraceSplit;
      if (selectedPodraceSplit) pendingOpts.vrRequested = false;
      syncPodraceSplitUI();
      syncMenuLabels();
      syncPodraceChrome();
      return;
    }
    if (nav.actionY && selectedPodraceSplit) {
      cyclePodraceP2(1);
      return;
    }
    if (nav.prevTab) {
      if (podraceStep > 0) {
        setPodraceStep(podraceStep - 1);
        scrollActivePodraceCardIntoView();
      }
      return;
    }
    if (nav.nextTab) {
      if (podraceStep < 1) {
        setPodraceStep(podraceStep + 1);
        scrollActivePodraceCardIntoView();
      }
      return;
    }
    if (nav.dx !== 0 || nav.dy !== 0) {
      hoverPreview = null;
      if (podraceStep === 0) {
        const cards = Array.from(podraceCircuitCards.querySelectorAll<HTMLButtonElement>('[data-pod-circuit]'));
        if (cards.length) {
          const cur = Math.max(0, cards.findIndex((b) => b.dataset.podCircuit === selectedPodraceCircuit));
          const next = navigate2DGrid(cards, cur, nav.dx, nav.dy);
          selectedPodraceCircuit = (cards[next]?.dataset.podCircuit as PodraceCircuitId) ?? selectedPodraceCircuit;
          renderPodraceCircuits();
          syncPodraceChrome();
          scrollActivePodraceCardIntoView();
        }
      } else {
        const cards = Array.from(podraceCards.querySelectorAll<HTMLButtonElement>('[data-podracer]'));
        if (cards.length) {
          const cur = Math.max(0, cards.findIndex((b) => b.dataset.podracer === selectedPodracer));
          const next = navigate2DGrid(cards, cur, nav.dx, nav.dy);
          selectedPodracer = (cards[next]?.dataset.podracer as PodracerId) ?? selectedPodracer;
          renderPodracers();
          syncPodraceChrome();
          scrollActivePodraceCardIntoView();
        }
      }
      return;
    }
    if (nav.confirm || nav.start) {
      if (podraceStep < 1) {
        setPodraceStep(1);
        scrollActivePodraceCardIntoView();
      } else {
        launchPodrace();
      }
    }
    return;
  }

  if (currentView === 'coruscant') {
    if (nav.cancel) {
      if (coruscantStep > 0) setCoruscantStep(coruscantStep - 1);
      else setView('main');
      scrollActiveCoruscantCardIntoView();
      return;
    }
    if (nav.prevTab) {
      if (coruscantStep > 0) {
        setCoruscantStep(coruscantStep - 1);
        scrollActiveCoruscantCardIntoView();
      }
      return;
    }
    if (nav.nextTab) {
      if (coruscantStep < 1) {
        setCoruscantStep(coruscantStep + 1);
        scrollActiveCoruscantCardIntoView();
      }
      return;
    }
    if (nav.dx !== 0 || nav.dy !== 0) {
      hoverPreview = null;
      if (coruscantStep === 0) {
        const cards = Array.from(coruscantModeCards.querySelectorAll<HTMLButtonElement>('[data-cor-mode]'));
        if (cards.length) {
          const cur = Math.max(0, cards.findIndex((b) => b.dataset.corMode === selectedCoruscantMode));
          const next = navigate2DGrid(cards, cur, nav.dx, nav.dy);
          selectedCoruscantMode = (cards[next]?.dataset.corMode as CoruscantModeKind) ?? selectedCoruscantMode;
          renderCoruscantModes();
          syncCoruscantChrome();
          scrollActiveCoruscantCardIntoView();
        }
      } else {
        const cards = Array.from(coruscantSpeederCards.querySelectorAll<HTMLButtonElement>('[data-cor-speeder]'));
        if (cards.length) {
          const cur = Math.max(0, cards.findIndex((b) => b.dataset.corSpeeder === selectedAirspeeder));
          const next = navigate2DGrid(cards, cur, nav.dx, nav.dy);
          selectedAirspeeder = (cards[next]?.dataset.corSpeeder as AirspeederId) ?? selectedAirspeeder;
          renderCoruscantSpeeders();
          syncCoruscantChrome();
          scrollActiveCoruscantCardIntoView();
        }
      }
      return;
    }
    if (nav.confirm || nav.start) {
      if (coruscantStep < 1) {
        setCoruscantStep(1);
        scrollActiveCoruscantCardIntoView();
      } else {
        launchCoruscant();
      }
    }
    return;
  }

  if (currentView === 'credits') {
    if (nav.cancel) {
      setView('main');
      return;
    }
    if (nav.actionX) {
      creditsRestartBtn.click();
      return;
    }
    if (nav.dy !== 0) {
      creditsStage.scrollBy({ top: nav.dy * 120, behavior: 'smooth' });
      return;
    }
    if (nav.confirm) {
      creditsToggleBtn.click();
    }
    return;
  }

  if (currentView === 'changelog') {
    if (nav.cancel) {
      markLatestCommitSeen();
      syncChangelogNewBadge();
      setView('main');
      return;
    }
    if (nav.prevTab || nav.nextTab) {
      const order: ChangelogFilter[] = ['latest', 'all', 'untested'];
      const dir = nav.nextTab ? 1 : -1;
      changelogFilter = order[(order.indexOf(changelogFilter) + dir + order.length) % order.length];
      changelogFocusIdx = 0;
      renderChangelogView();
      return;
    }
    const rows = Array.from(changelogList.querySelectorAll<HTMLButtonElement>('.clCheckItem'));
    if (nav.dy !== 0 && rows.length > 0) {
      syncChangelogFocus(changelogFocusIdx + (nav.dy > 0 ? 1 : -1), true);
      return;
    }
    if (nav.actionX) {
      const focusedRow = rows[changelogFocusIdx];
      const targetHash = focusedRow?.dataset.clHash ?? changelogList.querySelector<HTMLElement>('.clCard')?.dataset.clHash;
      const entry = targetHash ? getGitChangelog().find((e) => e.hash === targetHash) : undefined;
      if (entry) {
        toggleCommitTested(entry);
        audio.dialogueChime('passive');
        renderChangelogView();
      }
      return;
    }
    if (nav.confirm && rows.length > 0) {
      rows[changelogFocusIdx]?.click();
      return;
    }
    return;
  }

  if (currentView === 'showcase') {
    if (nav.cancel) {
      if (showcaseSelectedCategory !== null) {
        showcaseSelectedCategory = null;
        renderShowcaseGrid();
        updateAssaultPreview();
      } else {
        setView('main');
      }
      return;
    }
    if (showcaseSelectedCategory !== null && (nav.prevTab || nav.nextTab)) {
      const curCatIdx = Math.max(0, SHOWCASE_CATEGORIES.findIndex((c) => c.id === showcaseSelectedCategory));
      const dir = nav.nextTab ? 1 : -1;
      showcaseSelectedCategory = SHOWCASE_CATEGORIES[(curCatIdx + dir + SHOWCASE_CATEGORIES.length) % SHOWCASE_CATEGORIES.length].id;
      hoverPreview = null;
      renderShowcaseGrid();
      updateAssaultPreview();
      return;
    }
    const tiles = Array.from(showcaseGrid.querySelectorAll<HTMLButtonElement>('.scTile'));
    if (tiles.length) {
      const curIdx = Math.max(0, tiles.findIndex((t) => t.classList.contains('sel')));
      if (nav.dx !== 0 || nav.dy !== 0) {
        const nextIdx = navigate2DGrid(tiles, curIdx, nav.dx, nav.dy);
        tiles.forEach((t, i) => t.classList.toggle('sel', i === nextIdx));
        tiles[nextIdx]?.scrollIntoView({ block: 'nearest' });
        tiles[nextIdx]?.dispatchEvent(new MouseEvent('mouseenter'));
        return;
      }
      if (nav.confirm || nav.start) {
        tiles[curIdx]?.click();
        return;
      }
    }
    return;
  }

  if (currentView === 'options' || currentView === 'debug') {
    if (nav.cancel) {
      setView('main');
      return;
    }
    if (nav.start && game?.started) {
      resume(game);
      return;
    }
    if (nav.dy !== 0) {
      selectMenu(menuIdx + nav.dy);
      return;
    }
    const curAct = visibleMenuBtns()[menuIdx]?.dataset.act || '';
    if (nav.dx !== 0) {
      if (currentView === 'options' && cycleOptionDir(curAct, nav.dx > 0 ? 1 : -1)) {
        return;
      }
      selectMenu(menuIdx + nav.dx);
      return;
    }
    if (nav.confirm) {
      runAction(curAct);
    }
    return;
  }

  // Primary Main Menu
  if ((nav.cancel || nav.start) && game?.started) {
    resume(game);
    return;
  }
  if (nav.dx !== 0 || nav.dy !== 0) {
    const vis = visibleMenuBtns();
    if (vis.length) {
      audio.playUiSound('move');
      selectMenu(navigate2DGrid(vis, menuIdx, nav.dx, nav.dy));
    }
    return;
  }
  if (nav.confirm || nav.start) {
    audio.playUiSound('select');
    runAction(visibleMenuBtns()[menuIdx]?.dataset.act || 'resume');
  }
};

/**
 * Lazily loads 3D models & constructs `Game` ONLY when the player selects a mission or sandbox mode.
 * The Main Menu opens immediately with zero 3D scene loaded in the background.
 */
async function ensureGame(): Promise<Game | null> {
  if (game) return game;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    try {
      menuOverlay.style.display = 'none';
      galaxyFx.syncVisible();
      menuPreview3d.syncVisible();
      loadingScreen.style.display = 'block';

      const ultraLowBoot = pendingOpts.graphicsMode === 'ultra_low';
      const lowMemBoot = isMobileDevice || ultraLowBoot || pendingOpts.graphicsMode === 'mobile';
      setFotgUltraLowMode(ultraLowBoot);
      if (lowMemBoot) {
        menuPreview3d.releaseGpuResources(isMobileDevice);
      }

      setProgress(4, 'Loading animated character (CC0 glTF)...');
      await loadAvatarAssets(assetUrl('assets/ual/AnimationLibrary_Godot_Standard.gltf'), (r) => {
        setProgress(4 + r * 14, 'Loading animated character (CC0 glTF)...');
      });

      setProgress(19, 'Loading Fate of the Galaxy PBR starfighters & capital fleet...');
      try {
        await loadFotgAssets(
          assetUrl('assets/fotg/'),
          (r) => {
            setProgress(19 + r * 9, 'Loading Fate of the Galaxy PBR starfighters & capital fleet...');
          },
          lowMemBoot,
          lowMemBoot,
        );
        if (!lowMemBoot) {
          setProgress(24, 'Loading Open-Galaxy 3D hangars, gantries & droids...');
          await preloadFotgHangarAssets();
        }
        if (!isMobileDevice && !lowMemBoot) {
          setProgress(26, 'Preloading 3D starfighter cockpits & VR interiors...');
          await preloadFotgCockpits((r) => {
            setProgress(26 + r * 3, 'Preloading 3D starfighter cockpits & VR interiors...');
          }, false);
          setProgress(29, 'Preloading Coruscant 3D skyscrapers & Clone Troopers...');
          await Promise.all([
            loadCoruscantBuildingTemplates(false),
            loadCloneTrooperSource('clone_p2', false),
            loadCloneTrooperSource('clone_p1', false),
          ]);
        }
      } catch (e) {
        console.warn('FotG asset fallback:', e);
      }

      setProgress(30, 'Loading photogrammetry terrain & Star Wars textures...');
      try {
        await preloadTerrainPhotoTextures(assetUrl('assets/terrain/'), lowMemBoot, ultraLowBoot);
      } catch (e) {
        console.warn('Terrain texture load fallback:', e);
      }

      const g = await Game.create(gameCanvas, (p, lbl) => {
        setProgress(32 + Math.round((p / 100) * 34), lbl);
      }, audio, lowMemBoot);
      if (!ultraLowBoot) {
        setProgress(67, 'Preloading Star Wars starfighter & weapon audio...');
        await ((audio as unknown as { loadFotgSfx?: (base: string) => Promise<void> }).loadFotgSfx?.(assetUrl('assets/fotg/sfx/')).catch(() => {}) ?? Promise.resolve());
      }

      // Apply any options configured in the menu prior to engine boot
      g.setGraphicsMode(pendingOpts.graphicsMode);
      g.invertFlightY = pendingOpts.invertFlightY;
      g.shipCamMode = pendingOpts.shipCamMode;
      g.input.touchControlsMode = pendingOpts.touchControlsMode;
      g.vr.onStateChange = () => syncMenuLabels();

      g.onStartRequest = () => {
        runAction(visibleMenuBtns()[menuIdx]?.dataset.act || 'view:assault');
      };
      const runBattleEndTransition = (
        outcome: 'victory' | 'defeat',
        targetEl: HTMLElement,
        onReveal: () => void,
      ) => {
        if (battleEndWipeBusy) {
          cancelBattleEndTransition();
          onReveal();
          return;
        }
        battleEndWipeBusy = true;
        const hudEl = document.getElementById('hud');
        if (hudEl) {
          hudEl.style.transition = 'opacity 0.4s ease';
          hudEl.style.opacity = '0';
        }
        battleEndTimer1 = window.setTimeout(() => {
          battleEndTimer1 = 0;
          targetEl.classList.remove('swWipeReveal');
          onReveal();
          void targetEl.offsetWidth;
          targetEl.classList.add('swWipeReveal');
          battleEndTimer2 = window.setTimeout(() => {
            battleEndTimer2 = 0;
            targetEl.classList.remove('swWipeReveal');
            if (hudEl) {
              hudEl.style.transition = '';
              hudEl.style.opacity = '';
            }
            battleEndWipeBusy = false;
          }, 800);
        }, 420);
      };

      g.onMissionComplete = () => {
        g.input.exitLock();
        clearRogueSquadronMedalCeremony();
        const mcSub = document.getElementById('mcSub');
        const mcTitle = document.getElementById('mcTitle');
        const mcDesc = document.getElementById('mcDesc');
        let missionWon = true;
        if (g.republicCommando?.active) {
          const st = g.republicCommando.getHudState();
          missionWon = !st.failed;
          if (mcSub) mcSub.textContent = 'Republic Commando / Geonosis: Stalgasin Hive';
          if (mcTitle) mcTitle.textContent = st.failed ? 'Delta Squad Down' : 'Conduits Destroyed - To Be Continued';
          if (!st.failed) {
            let pts = 0;
            if (st.elapsed <= 240) pts += 2;
            else if (st.elapsed <= 340) pts += 1;
            if (st.kills >= 20) pts += 2;
            else if (st.kills >= 12) pts += 1;
            if (st.downs === 0) pts += 2;
            else if (st.downs <= 1) pts += 1;
            const tier: RogueMedalTier = pts >= 5 ? 'GOLD' : pts >= 3 ? 'SILVER' : 'BRONZE';
            const nextHint =
              tier === 'GOLD'
                ? 'Delta Squad Elite Commando Citation - Highest Medal Earned!'
                : tier === 'SILVER'
                  ? 'Gold Target: Under 4:00 | 20+ Hostiles Neutralized | 0 Downs'
                  : 'Silver Target: Under 5:40 | 12+ Hostiles Neutralized | <= 1 Down';
            showRogueSquadronMedalCeremony(
              'republic_commando',
              tier,
              [
                { label: 'Mission Time', value: formatClockMmSs(st.elapsed) },
                { label: 'Hostiles Down', value: String(st.kills) },
                { label: 'Conduits', value: '3 / 3' },
                { label: 'Boss Downs', value: String(st.downs) },
              ],
              nextHint,
            );
          }
          if (mcDesc) {
            mcDesc.textContent = st.failed
              ? 'Delta Squad was overwhelmed inside Stalgasin Hive. Regroup and breach the catacombs again.'
              : 'Delta Squad survived the LAAT/i crash, fought through Geonosian Zombies, B1 droids, and B2 Super Battle Droids, breached the foundry blast door, and destroyed all 3 Core Conduits - awakening the Hive Queen in the abyss below.';
          }
        } else if (g.jediStarfighter?.active) {
          const obj = g.jediStarfighter.getObjective();
          missionWon = !obj.failed;
          if (mcSub) mcSub.textContent = 'Star Wars: Jedi Starfighter / Geonosis: Hammer and Anvil';
          if (mcTitle) mcTitle.textContent = obj.failed ? 'Mission Failed' : 'Geonosis Secured';
          if (!obj.failed) {
            const deaths = obj.deaths ?? 0;
            let pts = 0;
            if (obj.elapsed <= 215) pts += 2;
            else if (obj.elapsed <= 295) pts += 1;
            if (obj.kills >= 24) pts += 2;
            else if (obj.kills >= 16) pts += 1;
            if (deaths === 0) pts += 2;
            else if (deaths <= 1) pts += 1;
            const tier: RogueMedalTier = pts >= 5 ? 'GOLD' : pts >= 3 ? 'SILVER' : 'BRONZE';
            const nextHint =
              tier === 'GOLD'
                ? 'Supreme Republic Ace - Highest Medal Earned!'
                : tier === 'SILVER'
                  ? 'Gold Target: Under 3:35 | 24+ CIS Kills | 0 Losses'
                  : 'Silver Target: Under 4:55 | 16+ CIS Kills | <= 1 Loss';
            showRogueSquadronMedalCeremony(
              'geonosis_jedi',
              tier,
              [
                { label: 'Combat Time', value: formatClockMmSs(obj.elapsed) },
                { label: 'CIS Kills', value: String(obj.kills) },
                { label: 'Objectives', value: `${obj.objectivesDestroyed}` },
                { label: 'Craft Losses', value: String(deaths) },
              ],
              nextHint,
            );
          }
          if (mcDesc) {
            mcDesc.textContent = obj.failed
              ? obj.detail
              : `Flying alongside Captain Nym and Siri Tachi, you destroyed the Sabaoth canyon jammers, eliminated all 4 Trihexalon chemical depots, crippled 2 Sabaoth destroyers, and defeated Commander Cavik Toth.`;
          }
        } else if (g.sullust?.active) {
          const obj = g.sullust.getObjective();
          missionWon = !obj.failed;
          if (mcSub) mcSub.textContent = 'Rogue Squadron / Mission 14: Raid on Sullust';
          if (mcTitle) mcTitle.textContent = obj.failed ? 'Mission Failed' : 'Raid on Sullust Complete';
          if (!obj.failed) {
            const deaths = obj.deaths ?? 0;
            const tier: RogueMedalTier = obj.medal ?? 'BRONZE';
            const nextHint =
              tier === 'GOLD'
                ? 'Supreme Allied Commander Citation - Highest Medal Earned!'
                : tier === 'SILVER'
                  ? 'Gold Target: Under 3:40 | 26+ Imperial Kills | 0 Losses'
                  : 'Silver Target: Under 5:00 | 18+ Imperial Kills | <= 1 Loss';
            showRogueSquadronMedalCeremony(
              'sullust',
              tier,
              [
                { label: 'Combat Time', value: formatClockMmSs(obj.elapsed) },
                { label: 'Enemies Down', value: String(obj.kills) },
                { label: 'Targets Hit', value: '17 / 17' },
                { label: 'Craft Losses', value: String(deaths) },
              ],
              nextHint,
            );
          }
          if (mcDesc) {
            mcDesc.textContent = obj.failed
              ? obj.detail
              : `You cleared the Sullust canyon sensor outposts, collapsed the caldera magma shield across 6 transmitter pylons, destroyed all 4 geothermal capacitors, and intercepted all 3 escaping Imperial shuttles.`;
          }
        } else if (g.corellia?.active) {
          const obj = g.corellia.getObjective();
          missionWon = !obj.failed;
          if (mcSub) mcSub.textContent = 'Rogue Squadron / Mission 04: Corellia';
          if (mcTitle) mcTitle.textContent = obj.failed ? 'Mission Failed' : 'Defection at Corellia Complete';
          if (!obj.failed) {
            const tier: RogueMedalTier = (obj.medal as RogueMedalTier) ?? 'BRONZE';
            const nextHint =
              tier === 'GOLD'
                ? 'Supreme Allied Commander Citation - Highest Medal Earned!'
                : tier === 'SILVER'
                  ? 'Gold Target: 72%+ Shuttle Hull | 16+ Imperial Kills | 0 Losses'
                  : 'Silver Target: 44%+ Shuttle Hull | 10+ Imperial Kills';
            showRogueSquadronMedalCeremony(
              'corellia',
              tier,
              [
                { label: 'Combat Time', value: formatClockMmSs(obj.elapsed) },
                { label: 'Enemies Down', value: String(obj.kills) },
                { label: 'Shuttle Hull', value: `${obj.shuttleHullPct}%` },
                { label: 'Craft Losses', value: String(obj.deaths) },
              ],
              nextHint,
            );
          }
          if (mcDesc) {
            mcDesc.textContent = obj.failed
              ? 'General Crix Madine defector Lambda shuttle was destroyed over Coronet Bay before reaching hyperspace.'
              : 'You escorted General Crix Madine past the Coronet City harbor turbolasers and TIE squadrons, collapsed the jamming blockade, and jumped safely to hyperspace with Rogue Squadron.';
          }
        } else if (g.rogue?.active) {
          const obj = g.rogue.getObjective();
          const rm = getRogueMissionSpec(g.rogue.missionId);
          missionWon = !obj.failed;
          if (mcSub) mcSub.textContent = rm.series;
          if (mcTitle) mcTitle.textContent = obj.failed ? 'Mission Failed' : `${rm.title} Complete`;
          if (!obj.failed) {
            const tier: RogueMedalTier = (obj.medal as RogueMedalTier) ?? 'BRONZE';
            const nextHint =
              tier === 'GOLD'
                ? 'Supreme Allied Commander Citation - Highest Medal Earned!'
                : tier === 'SILVER'
                  ? `Gold Target: Under ${formatClockMmSs(rm.medalThresholds.goldSec)} | ${rm.medalThresholds.goldKills}+ Kills | 0 Losses`
                  : `Silver Target: Under ${formatClockMmSs(rm.medalThresholds.silverSec)} | ${rm.medalThresholds.silverKills}+ Kills`;
            showRogueSquadronMedalCeremony(
              g.rogue.missionId,
              tier,
              [
                { label: 'Combat Time', value: formatClockMmSs(obj.elapsed) },
                { label: 'Enemies Down', value: String(obj.kills) },
                { label: 'Objectives', value: `${obj.objectivesDestroyed}` },
                { label: 'Craft Losses', value: String(obj.deaths) },
              ],
              nextHint,
            );
          }
          if (mcDesc) {
            mcDesc.textContent = obj.failed
              ? `Rogue Squadron failed to complete objectives over ${rm.planetName}.`
              : rm.description;
          }
        } else if (g.scarifBattle?.active) {
          const obj = g.scarifBattle.getObjectiveState();
          missionWon = obj.completed;
          if (mcSub) mcSub.textContent = 'Rogue One / Battle of Scarif';
          if (mcTitle) mcTitle.textContent = 'Death Star Plans Transmitted';
          if (obj.completed) {
            const tier: RogueMedalTier = obj.elapsed <= 560 && obj.deaths <= 2 ? 'GOLD' : obj.deaths <= 5 ? 'SILVER' : 'BRONZE';
            showRogueSquadronMedalCeremony(
              'scarif_battle',
              tier,
              [
                { label: 'Mission Time', value: formatClockMmSs(obj.elapsed) },
                { label: 'Targets Destroyed', value: String(obj.kills) },
                { label: 'Acts Complete', value: '6 / 6' },
                { label: 'Craft Losses', value: String(obj.deaths) },
              ],
              tier === 'GOLD'
                ? 'Rebel Alliance Highest Honor -- Hope Survives!'
                : 'Gold Target: Under 9:20 | <= 2 Craft Losses',
            );
          }
          if (mcDesc) {
            mcDesc.textContent =
              'Corvette Lightmaker shattered the Shield Gate, the Citadel dish beamed the Death Star schematics to the Rebel fleet, and Tantive IV escaped into hyperspace as Scarif burned below.';
          }
        } else if (g.kile2?.active) {
          const obj = g.kile2.getObjective();
          missionWon = !obj.failed;
          if (mcSub) mcSub.textContent = 'Rogue Squadron / Mission 08: Kile II';
          if (mcTitle) mcTitle.textContent = obj.failed ? 'Mission Failed' : 'Assault on Kile II Complete';
          if (!obj.failed) {
            const tier: RogueMedalTier = (obj.medal as RogueMedalTier) ?? 'BRONZE';
            const nextHint =
              tier === 'GOLD'
                ? 'Supreme Allied Commander Citation - Highest Medal Earned!'
                : tier === 'SILVER'
                  ? 'Gold Target: Under 3:40 | 18+ Imperial Kills | 0 Losses'
                  : 'Silver Target: Under 5:20 | 12+ Imperial Kills';
            showRogueSquadronMedalCeremony(
              'kile2',
              tier,
              [
                { label: 'Combat Time', value: formatClockMmSs(obj.elapsed) },
                { label: 'Enemies Down', value: String(obj.kills) },
                { label: 'Objectives', value: `${obj.objectivesDestroyed}` },
                { label: 'Craft Losses', value: String(obj.deaths) },
              ],
              nextHint,
            );
          }
          if (mcDesc) {
            mcDesc.textContent = obj.failed
              ? 'Rogue Squadron failed to neutralize the Kile II Imperial Spaceport.'
              : 'You threaded the ochre canyons of Kile II to knock out all 6 Imperial Sensor Arrays, destroyed the 6 Fuel Silos and 3 Sentinel Transports, demolished the Command Center, and jumped safely to hyperspace.';
          }
        } else if (g.nonnah?.active) {
          const obj = g.nonnah.getObjective();
          missionWon = !obj.failed;
          if (mcSub) mcSub.textContent = 'Rogue Squadron / Mission 03: Chorax';
          if (mcTitle) mcTitle.textContent = obj.failed ? 'Mission Failed' : 'The Nonnah Escaped';
          if (!obj.failed) {
            const tier: RogueMedalTier = (obj.medal as RogueMedalTier) ?? 'BRONZE';
            const nextHint =
              tier === 'GOLD'
                ? 'Supreme Allied Commander Citation - Highest Medal Earned!'
                : tier === 'SILVER'
                  ? 'Gold Target: 72%+ Nonnah Hull | 18+ Imperial Kills'
                  : 'Silver Target: 42%+ Nonnah Hull | 10+ Imperial Kills';
            showRogueSquadronMedalCeremony(
              'nonnah',
              tier,
              [
                { label: 'Combat Time', value: formatClockMmSs(obj.elapsed) },
                { label: 'Enemies Down', value: String(obj.kills) },
                { label: 'Nonnah Hull', value: `${obj.nonnahHullPct}%` },
                { label: 'Escort Status', value: 'HYPERSPACE' },
              ],
              nextHint,
            );
          }
          if (mcDesc) {
            mcDesc.textContent = obj.failed
              ? 'The downed Lambda-class shuttle Nonnah was destroyed by Imperial AT-AT walkers and TIE Bombers before it could jump to hyperspace.'
              : `You located the downed Lambda shuttle Nonnah in the Chorax fog, defended it against Imperial walkers and TIE Bombers, and escorted its liftoff into hyperspace.`;
          }
        } else if (g.campaign?.active) {
          recordSquadronMedal('escape_order_campaign', 'GOLD');
          recordSquadronMedal('escape_order_monolith', 'GOLD');
          renderSquadronMissions();
          syncMenuLabels();
          const sum = g.campaign.getCompletionSummary();
          const alignRank = alignmentLabel(getAlignmentState().score);
          const endingNote =
            sum.ending === 'dark'
              ? 'Vaapad Nexus Claimed - Dark Dominion'
              : sum.ending === 'passive'
                ? 'Monolith Sealed - Silent Guardian of Tython'
                : 'Whills Nexus Purified - Balance Restored';
          showRogueSquadronMedalCeremony(
            'escape_order_campaign',
            'GOLD',
            [
              { label: 'Campaign', value: 'ACTS I - IV CLEARED' },
              { label: 'Alignment', value: alignRank },
              { label: 'Rebel Base', value: `TIER ${sum.rebelBaseTier}/7 (${sum.shipsUnlocked}/8 SHIPS)` },
              { label: 'Towns Liberated', value: `${sum.townsLiberated}/3` },
              { label: 'Total Time', value: formatClockMmSs(sum.elapsed) },
            ],
            `${endingNote} | Tython Open-World Free-Roam Unlocked!`,
          );
          if (mcSub) mcSub.textContent = 'Escape the Order / Acts I - IV Complete';
          if (mcTitle) mcTitle.textContent = 'Master of the Whills';
          if (mcDesc) {
            mcDesc.textContent =
              'From Coruscant Level 1313 to the Imperial Star Destroyer, the Spherical Ice Moon, Planet Tython, and the Obsidian Mountain Monolith, Mace Windu unmasked Grand Admiral Thrawn fakeout, defeated the Shadow Master, and decided the destiny of the Whills. Full Tython Free-Roam is now unlocked.';
          }
        } else {
          recordSquadronMedal('order66_campaign', 'GOLD');
          renderSquadronMissions();
          if (mcSub) mcSub.textContent = 'Order 66 / Mission Complete';
          if (mcTitle) mcTitle.textContent = 'Holocron Recovered';
          if (mcDesc) mcDesc.textContent = 'You escaped the Burning Jedi Temple, fought through the city, jungle, and orbital fleet battle, and recovered the Holocron on the Ice Moon.';
        }
        runBattleEndTransition(missionWon ? 'victory' : 'defeat', missionComplete, () => {
          syncGamepadChrome();
          syncMcFocus(0);
          missionComplete.style.display = 'flex';
        });
      };
      g.onPodraceFinish = (pst) => {
        g.input.exitLock();
        clearRogueSquadronMedalCeremony();
        const mcSub = document.getElementById('mcSub');
        const mcTitle = document.getElementById('mcTitle');
        const mcDesc = document.getElementById('mcDesc');
        const ord = pst.place === 1 ? '1st Place' : pst.place === 2 ? '2nd Place' : pst.place === 3 ? '3rd Place' : '4th Place';
        if (mcSub) mcSub.textContent = `${pst.planetName} / ${pst.circuitName}`;
        if (mcTitle) {
          mcTitle.textContent = pst.place === 1 ? `${pst.circuitName} Champion!` : `${ord} Finish`;
        }
        if (mcDesc) {
          const summary = pst.standings
            .map((r) => `${r.place}. ${r.name} (${r.finished ? g.podrace.formatTime(r.finishTime) : `${Math.round(r.progressPct)}%`})`)
            .join(' | ');
          mcDesc.textContent = `Official ${pst.circuitName} circuit time: ${g.podrace.formatTime(pst.finishTime)}. Standings: ${summary}`;
        }
        runBattleEndTransition(pst.place <= 2 ? 'victory' : 'defeat', missionComplete, () => {
          syncGamepadChrome();
          syncMcFocus(0);
          missionComplete.style.display = 'flex';
        });
      };
      g.onCoruscantFinish = (info) => {
        g.input.exitLock();
        clearRogueSquadronMedalCeremony();
        const mcSub = document.getElementById('mcSub');
        const mcTitle = document.getElementById('mcTitle');
        const mcDesc = document.getElementById('mcDesc');
        if (mcSub) mcSub.textContent = info.sub;
        if (mcTitle) mcTitle.textContent = info.title;
        if (mcDesc) mcDesc.textContent = info.desc;
        runBattleEndTransition(info.won ? 'victory' : 'defeat', missionComplete, () => {
          syncGamepadChrome();
          syncMcFocus(0);
          missionComplete.style.display = 'flex';
        });
      };
      g.onAssaultRespawnReady = (st: AssaultStatus) => {
        openRespawnPicker(st);
      };
      g.onNonnahRespawnReady = () => {
        openNonnahRespawnPicker();
      };
      g.onCorelliaRespawnReady = () => {
        openCorelliaRespawnPicker();
      };
      g.onKile2RespawnReady = () => {
        openKile2RespawnPicker();
      };
      g.onRogueRespawnReady = () => {
        openRogueRespawnPicker();
      };
      g.onSullustRespawnReady = () => {
        openSullustRespawnPicker();
      };
      g.onJediRespawnReady = () => {
        openJediRespawnPicker();
      };
      const bindHangarCallbacks = (mission: { onHangarStateChange?: (open: boolean) => void; onCancelToMenu?: () => void }) => {
        mission.onHangarStateChange = (open: boolean) => {
          hangarOverlayOpen = open;
          const canShowNow = open && !g.paused && loadingScreen.style.display !== 'block' && !bfLoader.isActive();
          hangarOverlay.style.display = canShowNow ? 'flex' : 'none';
          if (open) {
            g.input.exitLock();
            syncHangarOverlay();
          }
        };
        mission.onCancelToMenu = () => {
          returnToMainMenu();
        };
      };
      bindHangarCallbacks(g.sullust);
      bindHangarCallbacks(g.jediStarfighter);
      g.sullust.onCutsceneBannerChange = (open, speaker, line, hint) => {
        cutsceneBanner.style.display = open ? 'flex' : 'none';
        if (open) {
          csSpeaker.textContent = speaker;
          csLine.textContent = line;
          csHint.textContent = hint;
        }
      };
      g.campaign.onCutsceneBannerChange = (open, speaker, line, hint) => {
        cutsceneBanner.style.display = open ? 'flex' : 'none';
        if (open) {
          csSpeaker.textContent = speaker;
          csLine.textContent = line;
          csHint.textContent = hint;
        }
      };
      const formatDebriefClock = (sec: number): string => {
        const s = Math.max(0, Math.round(sec));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
      };

      const renderAssaultDebriefing = (st: AssaultStatus) => {
        const won = st.winner === st.playerFaction;
        const eraMeta = ASSAULT_ERAS.find((e) => e.id === st.era) ?? ASSAULT_ERAS[0];
        const allName = st.allianceName || eraMeta.allianceName;
        const empName = st.empireName || eraMeta.empireName;
        const winLabel = st.winner === 'alliance' ? allName : empName;

        arDebriefBox.classList.toggle('defeat', !won);
        setImgWithFallback(arHeroBg, planetImageUrl(st.mapId));
        arSub.textContent = `Starship Battle / ${eraMeta.name} / ${st.mapName}`;
        arTitle.textContent = won ? 'Victory' : 'Defeat';
        arTitle.style.color = won ? '#88e6ff' : '#ff6256';

        const rankScore =
          st.playerKills * 100 +
          st.playerObjectivesDestroyed * 280 +
          st.playerDamageDealt * 0.55 -
          st.playerDeaths * 40 +
          (won ? 200 : 0);
        arRankBadge.textContent =
          rankScore >= 2100 || (st.playerKills >= 14 && st.playerObjectivesDestroyed >= 2) ? 'Sector Ace' :
          st.playerObjectivesDestroyed >= 3 ? 'Capital Ship Breaker' :
          rankScore >= 1300 || st.playerKills >= 9 ? 'Squadron Leader' :
          rankScore >= 650 || st.playerKills >= 4 ? 'Fleet Vanguard' : 'Combat Pilot';
        arTimeBadge.textContent = `Time ${formatDebriefClock(st.elapsed)}`;
        arStats.textContent = `${winLabel} controls the sector`;

        arAllScore.textContent = String(st.allianceTickets);
        arEmpScore.textContent = String(st.empireTickets);
        if (arAllLabel) arAllLabel.textContent = allName;
        if (arEmpLabel) arEmpLabel.textContent = empName;
        const totalRem = st.allianceTickets + st.empireTickets;
        const allPct = totalRem > 0
          ? Math.max(4, Math.min(96, Math.round((st.allianceTickets / totalRem) * 100)))
          : (st.winner === 'alliance' ? 100 : 0);
        arTugAll.style.width = `${st.allianceTickets === 0 ? 0 : allPct}%`;
        arTugEmp.style.width = `${st.empireTickets === 0 ? 0 : 100 - (st.allianceTickets === 0 ? 0 : allPct)}%`;

        // 1. Pilot KPI Strip
        arKpiKills.textContent = String(st.playerKills);
        arKpiObjs.textContent = st.objectivesTotal > 0
          ? `${st.playerObjectivesDestroyed} / ${st.objectivesTotal}`
          : String(st.playerObjectivesDestroyed);
        arKpiDmg.textContent = st.playerDamageDealt.toLocaleString('en-US');
        arKpiKd.textContent = st.playerDeaths === 0
          ? `${st.playerKills}.0`
          : `${(st.playerKills / st.playerDeaths).toFixed(1)} (${st.playerKills}/${st.playerDeaths})`;

        // 2. Your Piloted Starfighters Showcase
        const pShips = st.playerShips.length > 0
          ? st.playerShips
          : [{
              variant: g.assault.playerVariant,
              name: ASSAULT_SHIPS.find((s) => s.variant === g.assault.playerVariant)?.name ?? 'Starfighter',
              role: ASSAULT_SHIPS.find((s) => s.variant === g.assault.playerVariant)?.role ?? 'Multi-Role',
              flightSec: st.elapsed,
              kills: st.playerKills,
              objectivesDestroyed: st.playerObjectivesDestroyed,
              damageDealt: st.playerDamageDealt,
              deaths: st.playerDeaths,
            }];
        arSortieMeta.textContent = `${pShips.length} ${pShips.length === 1 ? 'Craft Flown' : 'Craft Flown'}`;
        arPlayerShips.innerHTML = pShips.map((s, idx) => {
          const isMvp = idx === 0 && (pShips.length > 1 || s.kills > 0 || s.objectivesDestroyed > 0);
          const badgeLabel = pShips.length > 1 ? 'MVP Craft' : 'Signature Craft';
          return `
            <div class="arMyShipCard ${isMvp ? 'mvp' : ''}">
              <div class="arMyShipVisual">
                ${isMvp ? `<span class="arMvpTag">${badgeLabel}</span>` : ''}
                <div class="arMyShipTitleWrap">
                  <div class="arMyShipName">${s.name}</div>
                  <div class="arMyShipRole">${s.role}</div>
                </div>
              </div>
              <div class="arMyShipMetrics">
                <div class="arMyShipStat"><b>${s.kills}</b><span>Kills</span></div>
                <div class="arMyShipStat"><b>${s.objectivesDestroyed}</b><span>Objectives</span></div>
                <div class="arMyShipStat"><b>${s.damageDealt.toLocaleString('en-US')}</b><span>Damage</span></div>
                <div class="arMyShipStat"><b>${formatDebriefClock(s.flightSec)}</b><span>Flight</span></div>
              </div>
            </div>
          `;
        }).join('');

        // 3. Two-Column Fleet & Capital Ship Battle Overview
        arColAllName.textContent = allName;
        arColEmpName.textContent = empName;
        arColAllTag.textContent = st.playerFaction === 'alliance' ? 'Your Fleet' : 'Opposing Fleet';
        arColEmpTag.textContent = st.playerFaction === 'empire' ? 'Your Fleet' : 'Opposing Fleet';

        const renderObjectivesCol = (
          fac: AssaultFaction,
          headEl: HTMLElement,
          listEl: HTMLElement,
        ) => {
          const items = st.objectivesReport.filter((o) => o.faction === fac);
          if (items.length === 0) {
            headEl.style.display = 'none';
            listEl.style.display = 'none';
            listEl.innerHTML = '';
            return;
          }
          headEl.style.display = '';
          listEl.style.display = 'grid';
          listEl.innerHTML = items.map((o) => {
            const stClass = o.alive ? 'ok' : (o.destroyedByPlayer ? 'you' : 'ko');
            const stLabel = o.alive
              ? `Intact ${o.hullPct}%`
              : (o.destroyedByPlayer ? 'Destroyed by You' : 'Destroyed');
            return `
              <div class="arObjRow ${o.alive ? '' : 'down'}">
                <div class="arObjTop">
                  <span>${o.name}</span>
                  <span class="arObjStatus ${stClass}">${stLabel}</span>
                </div>
                <div class="arObjBar"><i style="width:${o.alive ? o.hullPct : 0}%"></i></div>
              </div>
            `;
          }).join('');
        };
        renderObjectivesCol('alliance', arObjsAllHead, arObjsAlliance);
        renderObjectivesCol('empire', arObjsEmpHead, arObjsEmpire);

        const pilotedMap = new Map(pShips.map((s) => [s.variant, s]));
        const renderRosterCol = (fac: AssaultFaction, listEl: HTMLElement) => {
          const isFriendly = fac === st.playerFaction;
          const ships = st.fleetRoster.filter((r) => r.faction === fac);
          listEl.innerHTML = ships.map((r) => {
            const pRec = isFriendly ? pilotedMap.get(r.variant) : undefined;
            const hi = isFriendly ? !!pRec : r.killedByPlayer > 0;
            let mainTally = '';
            let subTally = '';
            if (isFriendly) {
              mainTally = pRec
                ? `${pRec.kills} ${pRec.kills === 1 ? 'Kill' : 'Kills'}`
                : `${r.deployed} Fielded`;
              subTally = pRec
                ? `<span class="pilotTag">Piloted</span>`
                : `<span>${r.losses} Lost</span>`;
            } else {
              mainTally = `${r.losses} Downed`;
              subTally = r.killedByPlayer > 0
                ? `<span class="youTag">${r.killedByPlayer} by You</span>`
                : `<span>${r.deployed} Fielded</span>`;
            }
            return `
              <div class="arShipRow ${hi ? 'highlight' : ''}">
                <div class="arShipInfo">
                  <div class="arShipName">${r.name}</div>
                  <div class="arShipRole">${r.role}</div>
                </div>
                <div class="arShipTally">
                  <b>${mainTally}</b>
                  ${subTally}
                </div>
              </div>
            `;
          }).join('');
        };
        renderRosterCol('alliance', arRosterAlliance);
        renderRosterCol('empire', arRosterEmpire);

        assaultResult.querySelectorAll<HTMLImageElement>('.arDynImg').forEach(bindImgFallback);
      };

      g.onAssaultEnd = (st: AssaultStatus) => {
        closeRespawnPicker();
        g.input.exitLock();
        renderAssaultDebriefing(st);
        const won = st.winner === st.playerFaction;
        runBattleEndTransition(won ? 'victory' : 'defeat', assaultResult, () => {
          syncGamepadChrome();
          syncArFocus(0);
          arBody.scrollTop = 0;
          assaultResult.style.display = 'flex';
        });
      };
      g.onPauseChange = (isPaused) => {
        const showMenu = !g.started || isPaused;
        if (isPaused) {
          setView('main');
          assaultShipPicker.style.display = 'none';
          hangarOverlay.style.display = 'none';
        } else {
          if (hangarOverlayOpen && (g.sullust?.inHangar || g.jediStarfighter?.inHangar)) {
            hangarOverlay.style.display = 'flex';
            syncHangarOverlay();
          }
          if (
            assaultShipPickerOpen &&
            ((g.assault?.active && g.assault.awaitingShipSelect) ||
              (g.nonnah?.active && g.nonnah.awaitingShipSelect) ||
          (g.corellia?.active && g.corellia.awaitingShipSelect) ||
          (g.kile2?.active && g.kile2.awaitingShipSelect) ||
          (g.rogue?.active && g.rogue.awaitingShipSelect) ||
              (g.sullust?.active && g.sullust.awaitingShipSelect) ||
              (g.jediStarfighter?.active && g.jediStarfighter.awaitingShipSelect))
          ) {
            assaultShipPicker.style.display = 'flex';
          }
        }
        if (showMenu) {
          gameCanvas.classList.remove('activeScene');
        } else {
          gameCanvas.classList.add('activeScene');
        }
        menuOverlay.style.display = showMenu ? 'flex' : 'none';
        if (showMenu) {
          menuPreview3d.unlockMobileMenuRenderer();
          if (saShipCards.querySelector('.sbCarThumbWait')) {
            saShipRenderedKey = '';
            if (currentView === 'assault' && assaultStep === 3) renderAssaultShips();
          }
        }
        galaxyFx.syncVisible();
        menuPreview3d.syncVisible();
        if (isPaused) {
          if (isNativeInstallApp() && !latestUpdate?.available && performance.now() - lastUpdateCheckAt > 180_000) {
            runBackgroundUpdateCheck();
          }
          syncMenuLabels();
          syncGamepadChrome();
          selectMenu(0);
        }
      };
      g.isUiModalOpen = isModalDialogOpen;
      g.onUiNav = dispatchUiNav;

      game = g;
      (window as unknown as { game: Game }).game = g;
      loadingPromise = null;
      g.start();
      return g;
    } catch (err) {
      loadingScreen.style.display = 'block';
      status.textContent = 'Failed to load: ' + ((err as Error)?.message ?? String(err));
      status.style.color = '#ff7878';
      progFill.style.background = '#ff5050';
      console.error(err);
      loadingPromise = null;
      return null;
    }
  })();

  return loadingPromise;
}

(window as unknown as { ensureGame: typeof ensureGame }).ensureGame = ensureGame;

/**
 * Full verified loading screen pipeline:
 * 1) Displays the Lightsaber Mission Loading Screen (0% -> 100%)
 * 2) Loads 3D engine if needed, builds the mission, compiles WebGL shaders, and pre-renders 2 live frames
 * 3) Runs the smooth 60 FPS Battlefront Galaxy -> Planet -> Location zoom and deploys directly into live gameplay!
 */
const launchWithBattlefrontZoom = async (
  dest: BattlefrontDestId,
  setupLevel: (g: Game) => void,
  title = 'Deploying Mission',
  sub = 'Preparing Theater',
  preloadHint?: { mapId?: string; extraFotgKeys?: readonly FotgModelKey[] },
) => {
  audio.init();
  if (isMobileDevice) menuPreview3d.releaseGpuResources(true);
  menuOverlay.style.display = 'none';
  galaxyFx.syncVisible();
  menuPreview3d.syncVisible();
  cancelBattleEndTransition();
  missionComplete.style.display = 'none';
  assaultResult.style.display = 'none';
  assaultShipPickerOpen = false;
  assaultShipPicker.style.display = 'none';
  hangarOverlayOpen = false;
  hangarOverlay.style.display = 'none';
  gameCanvas.classList.remove('activeScene');
  showLoadingScreen(title, sub);

  const g = await ensureGame();
  if (!g) return;

  try {
    g.setPaused(true);
    await g.prepareAndVerifyMission(() => setupLevel(g), setProgress, preloadHint);
  } catch (err) {
    status.textContent = 'Mission setup failed: ' + ((err as Error)?.message ?? String(err));
    status.style.color = '#ff7878';
    progFill.style.background = '#ff5050';
    console.error(err);
    return;
  }

  hideLoadingScreen();
  bfLoader.play(
    dest,
    audio,
    () => {},
    () => {
      resume(g);
      if (pendingOpts.vrRequested && !g.isSplitscreenActive() && !g.vr.isActive()) {
        pendingOpts.vrRequested = false;
        void g.vr.enterVR();
      }
    },
  );
};

const launchAssault = () => {
  const mapMeta = ASSAULT_MAPS.find((m) => m.id === selectedMap) ?? ASSAULT_MAPS[0];
  const eraMeta = ASSAULT_ERAS.find((e) => e.id === selectedEra) ?? ASSAULT_ERAS[0];
  syncAssaultSplitUI();
  const splitTag =
    selectedAssaultSplit === 'coop'
      ? ' / 2P Splitscreen Co-op'
      : selectedAssaultSplit === 'versus'
        ? ' / 2P Splitscreen Versus'
        : '';
  setView('main');
  const p2Hint = selectedAssaultSplit === 'coop' || selectedAssaultSplit === 'versus'
    ? [selectedAssaultP2Ship as FotgModelKey]
    : [];
  void launchWithBattlefrontZoom(
    selectedMap,
    (g) => {
      g.startStarshipAssault(
        selectedMap,
        selectedFaction,
        selectedShip,
        selectedEra,
        selectedAssaultSplit,
        selectedAssaultP2Ship,
      );
    },
    mapMeta.name,
    `Starship Battle / ${eraMeta.name}${splitTag}`,
    { mapId: selectedMap, extraFotgKeys: [selectedShip as FotgModelKey, ...p2Hint] },
  );
};

const roguePreloadHint = (spec: RogueMissionSpec, shipVariant: ShipVariant): { mapId: string; extraFotgKeys: FotgModelKey[] } => {
  const extra = new Set<FotgModelKey>(['starfighter']);
  if (!isOgShipVariant(shipVariant)) extra.add(shipVariant as FotgModelKey);
  for (const w of spec.waves) {
    if (!isOgShipVariant(w.variant)) extra.add(w.variant as FotgModelKey);
  }
  return { mapId: 'rogue', extraFotgKeys: [...extra] };
};

const launchNonnah = () => {
  const shipMeta = NONNAH_REBEL_SHIPS.find((s) => s.variant === selectedNonnahShip) ?? NONNAH_REBEL_SHIPS[0];
  setView('main');
  if (pendingRebelMission === 'scarif_battle') {
    void launchWithBattlefrontZoom(
      'scarif',
      (g) => {
        g.startScarifBattle(selectedNonnahShip);
      },
      'Battle of Scarif: Rogue One',
      `Rogue One / Scarif / ${shipMeta?.name ?? 'Rebel Starfighter'}`,
      {
        mapId: 'scarif',
        extraFotgKeys: [
          selectedNonnahShip as FotgModelKey,
          'shield_gate',
          'isd',
          'homeone',
          'nebulonb',
          'cr90',
          'atat',
          'atst',
          'death_star_ii',
        ],
      },
    );
    return;
  }
  if (pendingRebelMission === 'corellia') {
    void launchWithBattlefrontZoom(
      'corellia',
      (g) => {
        g.startCorelliaMission(selectedNonnahShip);
      },
      'Defection at Corellia',
      `Rogue Squadron / Coronet Bay / ${shipMeta?.name ?? 'Rebel Starfighter'}`,
      { mapId: 'corellia', extraFotgKeys: [selectedNonnahShip as FotgModelKey] },
    );
    return;
  }
  if (isRogueMissionId(pendingRebelMission)) {
    const spec = getRogueMissionSpec(pendingRebelMission);
    void launchWithBattlefrontZoom(
      spec.destId,
      (g) => {
        g.startRogueMission(spec.id, selectedNonnahShip);
      },
      spec.title,
      `${spec.series} / ${spec.planetName} / ${shipMeta?.name ?? 'Rebel Starfighter'}`,
      roguePreloadHint(spec, selectedNonnahShip),
    );
    return;
  }
  if (pendingRebelMission === 'kile2') {
    void launchWithBattlefrontZoom(
      'kile2',
      (g) => {
        g.startKile2Mission(selectedNonnahShip);
      },
      'Assault on Kile II',
      `Rogue Squadron / Kile II Canyons / ${shipMeta?.name ?? 'Rebel Starfighter'}`,
      { mapId: 'kile2', extraFotgKeys: [selectedNonnahShip as FotgModelKey] },
    );
    return;
  }
  void launchWithBattlefrontZoom(
    'nonnah',
    (g) => {
      g.startNonnah(selectedNonnahShip);
    },
    'The Search for the Nonnah',
    `Rogue Squadron / Chorax / ${shipMeta?.name ?? 'Rebel Starfighter'}`,
    { mapId: 'nonnah', extraFotgKeys: [selectedNonnahShip as FotgModelKey] },
  );
};

const launchSullust = (skipHangar = false, initialCraft: ShipVariant = 'starfighter') => {
  closeSquadronBriefing(true);
  setView('main');
  void launchWithBattlefrontZoom(
    'sullust',
    (g) => {
      g.startSullust(skipHangar, initialCraft);
    },
    'Raid on Sullust',
    skipHangar ? 'Rogue Squadron / Mission 14 / Incom T-65B X-Wing' : 'Rogue Squadron / Mission 14 / Rebel Hangar Bay',
    { mapId: 'sullust', extraFotgKeys: [initialCraft as FotgModelKey] },
  );
};

const launchJediStarfighter = () => {
  closeSquadronBriefing(true);
  setView('main');
  void launchWithBattlefrontZoom(
    'geonosis',
    (g) => {
      g.startJediStarfighter(false, 'delta7');
    },
    'Geonosis: Hammer and Anvil',
    'Star Wars: Jedi Starfighter / Republic Hangar Bay',
    { mapId: 'geonosis', extraFotgKeys: ['delta7', 'delta7b', 'eta2_yoda'] },
  );
};

const launchRepublicCommando = () => {
  closeSquadronBriefing(true);
  setView('main');
  void launchWithBattlefrontZoom(
    'rc_geonosis',
    (g) => {
      g.startRepublicCommando();
    },
    'Republic Commando: Geonosis Hive',
    'Delta Squad / Dark First-Person Tactical Insertion',
  );
};

function confirmSquadronMission() {
  if (selectedSquadronMission === 'nonnah') {
    pendingRebelMission = 'nonnah';
    openSquadronBriefing('nonnah', false);
  } else if (selectedSquadronMission === 'corellia') {
    pendingRebelMission = 'corellia';
    openSquadronBriefing('corellia', false);
  } else if (selectedSquadronMission === 'scarif_battle') {
    pendingRebelMission = 'scarif_battle';
    selectedNonnahShip = 'starfighter';
    renderNonnahShips();
    syncNonnahChrome();
    setView('nonnah');
  } else if (selectedSquadronMission === 'kile2') {
    pendingRebelMission = 'kile2';
    openSquadronBriefing('kile2', false);
  } else if (isRogueMissionId(selectedSquadronMission)) {
    pendingRebelMission = selectedSquadronMission;
    const spec = getRogueMissionSpec(selectedSquadronMission);
    selectedNonnahShip = NONNAH_REBEL_SHIPS.some((s) => s.variant === spec.defaultShip) ? spec.defaultShip : 'starfighter';
    renderNonnahShips();
    syncNonnahChrome();
    setView('nonnah');
  } else if (selectedSquadronMission === 'sullust') {
    openSquadronBriefing('sullust', false);
  } else if (selectedSquadronMission === 'geonosis_jedi') {
    launchJediStarfighter();
  } else if (selectedSquadronMission === 'republic_commando') {
    launchRepublicCommando();
  } else if (selectedSquadronMission === 'escape_order_campaign') {
    const saved = EscapeOrderCampaign.getSavedCheckpoint();
    if (saved && saved.cp > 0) {
      runAction('level:campaign_continue');
    } else {
      runAction('level:campaign_new');
    }
  } else if (selectedSquadronMission === 'escape_order_tython') {
    runAction('level:campaign_tython');
  } else if (selectedSquadronMission === 'tython_free_roam') {
    runAction('level:tython_free_roam');
  } else if (selectedSquadronMission === 'escape_order_monolith') {
    runAction('level:campaign_act4');
  } else if (selectedSquadronMission === 'order66_campaign') {
    const saved = Order66Mission.getSavedCheckpoint();
    if (saved && saved.cp > 0) {
      runAction('level:o66_continue');
    } else {
      runAction('level:o66_new');
    }
  }
}

rbBackBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const wasFromHangar = briefingFromHangar;
  closeSquadronBriefing(true);
  if (!wasFromHangar) {
    setView('squadrons');
  }
});
rbVoiceBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  playCurrentBriefingVoice();
});
rbHangarBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (briefingMission === 'sullust') {
    if (briefingFromHangar && game?.sullust?.inHangar) {
      closeSquadronBriefing(true);
    } else {
      launchSullust(false, 'starfighter');
    }
  } else {
    closeSquadronBriefing(true);
    pendingRebelMission = briefingMission === 'corellia' ? 'corellia' : briefingMission === 'kile2' ? 'kile2' : 'nonnah';
    selectedNonnahShip = 'starfighter';
    setView('nonnah');
  }
});
rbDeployXwingBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (briefingMission === 'sullust') {
    if (briefingFromHangar && game?.sullust?.inHangar) {
      closeSquadronBriefing(true);
      const xwingIdx = SULLUST_HANGAR_SHIPS.findIndex((s) => s.variant === 'starfighter');
      if (xwingIdx >= 0) game.sullust.selectHangarIndex(xwingIdx);
      syncHangarOverlay();
      confirmHangarSortieLaunch();
    } else {
      launchSullust(true, 'starfighter');
    }
  } else {
    closeSquadronBriefing(true);
    pendingRebelMission = briefingMission === 'corellia' ? 'corellia' : briefingMission === 'kile2' ? 'kile2' : 'nonnah';
    selectedNonnahShip = 'starfighter';
    launchNonnah();
  }
});

const launchPodrace = () => {
  const podMeta = getPodracerSpec(selectedPodracer);
  const circuitMeta = PODRACE_CIRCUITS.find((c) => c.id === selectedPodraceCircuit) ?? PODRACE_CIRCUITS[0];
  const dest: BattlefrontDestId = circuitMeta.id === 'malastare_100' ? 'malastare' : 'tatooine';
  syncPodraceSplitUI();
  const splitSub = selectedPodraceSplit
    ? ` / 2P Splitscreen vs ${getPodracerSpec(selectedPodracerP2).shortPilot}`
    : '';
  setView('main');
  void launchWithBattlefrontZoom(
    dest,
    (g) => {
      g.startTatooinePodrace(
        selectedPodracer,
        selectedPodraceCircuit,
        selectedPodraceSplit,
        selectedPodracerP2,
      );
    },
    `${circuitMeta.planet}: ${circuitMeta.name}`,
    `${circuitMeta.subtitle} / ${podMeta.pilotName} (${podMeta.craftName})${splitSub}`,
    { mapId: 'tatooine_podrace' },
  );
};

const launchCoruscant = () => {
  const modeMeta = CORUSCANT_MODES.find((m) => m.id === selectedCoruscantMode) ?? CORUSCANT_MODES[0];
  const spMeta = AIRSPEEDER_ROSTER.find((s) => s.id === selectedAirspeeder) ?? AIRSPEEDER_ROSTER[0];
  setView('main');
  void launchWithBattlefrontZoom(
    'coruscant',
    (g) => {
      g.startCoruscantCity(selectedCoruscantMode, selectedAirspeeder);
    },
    `Coruscant: ${modeMeta.name}`,
    `${spMeta.name} (${spMeta.pilotName})`,
  );
};

saBackBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  audio.playUiSound('back');
  if (assaultStep > 0) setAssaultStep(assaultStep - 1);
  else setView('main');
});
saLaunchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (assaultStep < 3) {
    audio.playUiSound('select');
    setAssaultStep(assaultStep + 1);
  } else {
    audio.playUiSound('select');
    launchAssault();
  }
});
squadronBackBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  audio.playUiSound('back');
  setView('main');
});
squadronLaunchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  audio.playUiSound('select');
  confirmSquadronMission();
});
nonnahBackBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setView('squadrons');
});
nonnahLaunchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  launchNonnah();
});
podraceBackBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (podraceStep > 0) setPodraceStep(podraceStep - 1);
  else setView('main');
});
podraceLaunchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (podraceStep < 1) setPodraceStep(1);
  else launchPodrace();
});
coruscantBackBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (coruscantStep > 0) setCoruscantStep(coruscantStep - 1);
  else setView('main');
});
coruscantLaunchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (coruscantStep < 1) setCoruscantStep(1);
  else launchCoruscant();
});
document.querySelectorAll<HTMLButtonElement>('[data-back="1"]').forEach((b) => {
  b.addEventListener('click', (e) => { e.stopPropagation(); setView('main'); });
});

const runAction = (act: string) => {
  if (act === 'back') { setView('main'); return; }
  if (act === 'resume') { if (game) resume(game); return; }
  if (act === 'assaultSwitchShip') {
    if (game && game.assault.active) {
      menuOverlay.style.display = 'none';
      galaxyFx.syncVisible();
      gameCanvas.classList.add('activeScene');
      game.setPaused(false);
      game.assault.requestPlayerShipSwitch();
    } else if (game && game.nonnah?.active) {
      menuOverlay.style.display = 'none';
      galaxyFx.syncVisible();
      gameCanvas.classList.add('activeScene');
      game.setPaused(false);
      game.nonnah.requestPlayerShipSwitch();
    } else if (game && game.corellia?.active) {
      menuOverlay.style.display = 'none';
      galaxyFx.syncVisible();
      gameCanvas.classList.add('activeScene');
      game.setPaused(false);
      game.corellia.requestPlayerShipSwitch();
    } else if (game && game.kile2?.active) {
      menuOverlay.style.display = 'none';
      galaxyFx.syncVisible();
      gameCanvas.classList.add('activeScene');
      game.setPaused(false);
      game.kile2.requestPlayerShipSwitch();
    } else if (game && game.rogue?.active) {
      menuOverlay.style.display = 'none';
      galaxyFx.syncVisible();
      gameCanvas.classList.add('activeScene');
      game.setPaused(false);
      game.rogue.requestPlayerShipSwitch();
    } else if (game && game.sullust?.active) {
      menuOverlay.style.display = 'none';
      galaxyFx.syncVisible();
      gameCanvas.classList.add('activeScene');
      game.setPaused(false);
      game.sullust.requestPlayerShipSwitch();
    } else if (game && game.jediStarfighter?.active) {
      menuOverlay.style.display = 'none';
      galaxyFx.syncVisible();
      gameCanvas.classList.add('activeScene');
      game.setPaused(false);
      game.jediStarfighter.requestPlayerShipSwitch();
    }
    return;
  }
  if (act === 'view:campaign') { setView('campaign'); return; }
  if (act === 'view:assault') { setView('assault'); return; }
  if (act === 'view:squadrons') { setView('squadrons'); return; }
  if (act === 'view:nonnah') { setView('nonnah'); return; }
  if (act === 'view:podrace') { setView('podrace'); return; }
  if (act === 'view:coruscant') { setCoruscantStep(0); setView('coruscant'); return; }
  if (act === 'view:options') { setView('options'); return; }
  if (act === 'view:debug') { setView('debug'); return; }
  if (act === 'view:credits') { setView('credits'); return; }
  if (act === 'view:showcase') { showcaseSelectedCategory = null; setView('showcase'); return; }
  if (act === 'view:changelog') { setView('changelog'); return; }
  if (act === 'workbench') { void openMainMenuWorkbench(); return; }
  if (act === 'level:podrace') {
    launchPodrace();
    return;
  }
  if (act === 'level:sullust') {
    launchSullust();
    return;
  }
  if (act === 'level:jedi') {
    launchJediStarfighter();
    return;
  }
  if (act === 'level:republic_commando') {
    launchRepublicCommando();
    return;
  }
  if (act === 'level:nonnah') {
    launchNonnah();
    return;
  }
  if (act === 'level:campaign_continue') {
    const saved = EscapeOrderCampaign.getSavedCheckpoint();
    const dest: BattlefrontDestId =
      saved && saved.cp >= 9 ? 'monolith' : saved && saved.cp >= 5 ? 'tython' : 'escape_campaign';
    const hint = dest === 'tython' || dest === 'monolith'
      ? { mapId: 'tython', extraFotgKeys: ['eta2_mace'] as FotgModelKey[] }
      : undefined;
    void launchWithBattlefrontZoom(
      dest,
      (g) => g.startCampaign(true),
      'Escape the Order',
      saved ? `Continuing Story Campaign / ${saved.stageTag}` : 'Story Campaign / Acts I - IV',
      hint,
    );
    return;
  }
  if (act === 'level:campaign_act1' || act === 'level:campaign_new') {
    void launchWithBattlefrontZoom(
      'escape_campaign',
      (g) => g.startCampaign(false, 0),
      'Escape the Order',
      'Story Campaign / Act I: Coruscant Depths',
    );
    return;
  }
  if (act === 'level:campaign_act2') {
    void launchWithBattlefrontZoom(
      'escape_campaign',
      (g) => g.startCampaign(false, 2),
      'Escape the Order',
      'Story Campaign / Act II: Star Destroyer, Ice Moon & Star Cluster',
    );
    return;
  }
  if (act === 'level:campaign_tython') {
    void launchWithBattlefrontZoom(
      'tython',
      (g) => g.startCampaign(false, 5),
      'Escape the Order',
      'Story Campaign / Act III: Planet Tython',
      { mapId: 'tython', extraFotgKeys: ['eta2_mace'] },
    );
    return;
  }
  if (act === 'level:tython_free_roam') {
    void launchWithBattlefrontZoom(
      'tython',
      (g) => g.startTythonFreeRoam(),
      'Tython Free Roam',
      'Open World Sandbox / All Gear, Workbench & Rebel Fleet Unlocked',
      { mapId: 'tython', extraFotgKeys: ['eta2_mace'] },
    );
    return;
  }
  if (act === 'level:campaign_act4') {
    void launchWithBattlefrontZoom(
      'monolith',
      (g) => g.startCampaign(false, 10),
      'Escape the Order',
      'Story Campaign / Act IV: Tython Summit - The Shadow Master',
      { mapId: 'tython', extraFotgKeys: ['eta2_mace'] },
    );
    return;
  }
  if (act === 'level:o66_continue') {
    const saved = Order66Mission.getSavedCheckpoint();
    const dest: BattlefrontDestId = saved && saved.act >= 5 ? 'icemoon' : 'order66';
    void launchWithBattlefrontZoom(
      dest,
      (g) => g.startOrder66Mission(true),
      'Order 66',
      saved ? `Continuing Checkpoint / Act ${saved.act}` : 'Story Campaign',
    );
    return;
  }
  if (act === 'level:o66_new') {
    void launchWithBattlefrontZoom(
      'order66',
      (g) => g.startOrder66Mission(false),
      'Order 66',
      'Story Campaign / Act 1: Jedi Temple',
    );
    return;
  }
  if (act === 'level:meridian') {
    void launchWithBattlefrontZoom(
      'meridian',
      (g) => {
        if (g.order66?.active || g.campaign?.active || g.assault?.active || g.nonnah?.active || g.sullust?.active || g.corellia?.active || g.kile2?.active || g.rogue?.active || g.scarifBattle?.active || g.jediStarfighter?.active || g.republicCommando?.active || g.podrace?.active) g.returnToMeridianIsle();
      },
      'Meridian Isle',
      'Open World Sandbox',
    );
    return;
  }
  if (act.startsWith('spawn:')) {
    void (async () => {
      showLoadingScreen('Meridian Isle', 'Spawning Vehicle');
      const g = await ensureGame();
      if (!g) return;
      await g.prepareAndVerifyMission(() => {
        if (!g.started) g.started = true;
        g.spawnNear(act.slice(6) as SpawnKind);
      }, setProgress);
      resume(g);
    })();
    return;
  }
  if (act.startsWith('tp:')) {
    const zone = act.slice(3) as TeleportZone;
    if (zone === 'space') {
      void launchWithBattlefrontZoom(
        'coruscant',
        (g) => {
          if (!g.started) g.started = true;
          g.teleportTo('space');
        },
        'Meridian Orbit',
        'Capital Ship Fleet Battle',
      );
    } else {
      void launchWithBattlefrontZoom(
        'meridian',
        (g) => {
          if (!g.started) g.started = true;
          if (g.order66?.active || g.campaign?.active || g.assault?.active || g.nonnah?.active || g.sullust?.active || g.corellia?.active || g.kile2?.active || g.rogue?.active || g.scarifBattle?.active || g.jediStarfighter?.active || g.republicCommando?.active || g.podrace?.active) g.returnToMeridianIsle();
          g.teleportTo(zone);
        },
        'Meridian Isle',
        `Fast Travel / ${zone.toUpperCase()}`,
      );
    }
    return;
  }
  if (act === 'fullscreen') {
    void toggleNativeOrWebFullscreen();
    return;
  }
  if (act === 'quitDesktop') {
    void getTauri()?.core?.invoke('quit_app');
    return;
  }
  if (act === 'graphics') {
    if (game) {
      const next = game.cycleGraphicsMode();
      pendingOpts.graphicsMode = next;
      const label =
        next === 'ultra_low'
          ? 'Lite PBR (Low-RAM / 30 FPS)'
          : next === 'mobile'
            ? 'Mobile PBR (Crisp 30 FPS + IBL)'
            : next === 'performance'
              ? 'Performance (60 FPS)'
              : next === 'pc'
                ? 'PC High (4x MSAA + 60 FPS dGPU)'
                : next === 'quality'
                  ? 'Ultra Quality (Photorealistic GTAO)'
                  : 'Auto (Adaptive FPS)';
      game.hud.toast(`Graphics: ${label}`, '#88dcff');
    } else {
      const order: GraphicsMode[] = ['ultra_low', 'mobile', 'performance', 'auto', 'pc', 'quality'];
      const cur = pendingOpts.graphicsMode;
      const next: GraphicsMode = order[(order.indexOf(cur) + 1) % order.length];
      pendingOpts.graphicsMode = next;
      try { localStorage.setItem('eo42_gfx_mode_v3', next); } catch {}
    }
    syncMenuLabels();
    return;
  }
  if (act === 'flightY') {
    pendingOpts.invertFlightY = !(game ? game.invertFlightY : pendingOpts.invertFlightY);
    if (game) {
      game.invertFlightY = pendingOpts.invertFlightY;
      game.hud.toast(game.invertFlightY ? 'Flight pitch: Inverted' : 'Flight pitch: Normal', '#88dcff');
    }
    syncMenuLabels();
    return;
  }
  if (act === 'cockpitCam') {
    const next: ShipCamMode = game
      ? game.cycleShipCamMode()
      : (pendingOpts.shipCamMode === 'standard' ? 'close' : pendingOpts.shipCamMode === 'close' ? 'cockpit' : 'standard');
    pendingOpts.shipCamMode = next;
    if (game) {
      const label = next === 'cockpit' ? 'Cockpit' : next === 'close' ? 'Close' : 'Standard';
      game.hud.toast(`Starship view: ${label} (C / R3)`, '#88dcff');
    }
    syncMenuLabels();
    return;
  }
  if (act === 'vrMode') {
    if (game && game.started) {
      if (game.isSplitscreenActive()) {
        game.hud.toast('Exit 2P Splitscreen first to activate VR Mode', '#ffb060');
      } else {
        resume(game);
        void game.vr.toggleVR().then(() => syncMenuLabels());
      }
    } else {
      pendingOpts.vrRequested = !pendingOpts.vrRequested;
      if (pendingOpts.vrRequested) {
        selectedAssaultSplit = 'off';
        selectedPodraceSplit = false;
        syncAssaultSplitUI();
        syncPodraceSplitUI();
      }
      syncMenuLabels();
    }
    return;
  }
  if (act === 'touchCtrl') {
    const cur = game ? game.input.touchControlsMode : pendingOpts.touchControlsMode;
    const next = cur === 'auto' ? 'on' : cur === 'on' ? 'off' : 'auto';
    pendingOpts.touchControlsMode = next;
    if (game) {
      game.input.touchControlsMode = next;
      game.hud.toast(`Touch controls: ${next.toUpperCase()}`, '#88dcff');
    }
    syncMenuLabels();
    return;
  }
  if (act === 'installUpdate') {
    startSelectedUpdate();
    return;
  }
  if (act === 'checkUpdate') {
    if (!isNativeInstallApp() || updateInProgress) return;
    if (latestUpdate?.available) {
      startSelectedUpdate();
      return;
    }
    if (btnUpdate) btnUpdate.innerHTML = 'Checking releases... <span class="key">...</span>';
    lastUpdateCheckAt = performance.now();
    checkForUpdates().then((info) => {
      showUpdatePrompt(info);
      if (!info.available) {
        if (updateSubText && updateBanner && updateBanner.style.display !== 'none') {
          updateBanner.style.display = 'none';
        }
        game?.hud.toast(`Escape the Order ${formatDisplayVersion(info.currentVersion)} is up to date`, '#70ffaa');
        syncMenuLabels();
      }
    });
    return;
  }
  if (act === 'mute') {
    audio.setMuted(!audio.muted);
    syncMenuLabels();
    return;
  }
  if (act === 'music') {
    audio.setMusicMuted(!audio.musicMuted);
    game?.hud.toast(audio.musicMuted ? 'Music off' : 'Music on (Classical Dark Soundtrack)', '#88dcff');
    syncMenuLabels();
    return;
  }
  if (act === 'help') {
    if (game && game.started) {
      resume(game);
      game.hud.toggleHelp(true);
      return;
    }
    void (async () => {
      showLoadingScreen('Meridian Isle', 'Controls Reference');
      const g = await ensureGame();
      if (!g) return;
      await g.prepareAndVerifyMission(() => {}, setProgress);
      resume(g);
      g.hud.toggleHelp(true);
    })();
    return;
  }
  if (act === 'map') {
    if (game && game.started) {
      resume(game);
      game.hud.toggleMap(true);
      return;
    }
    void (async () => {
      showLoadingScreen('Meridian Isle', 'Fast-Travel Map');
      const g = await ensureGame();
      if (!g) return;
      await g.prepareAndVerifyMission(() => {}, setProgress);
      resume(g);
      g.hud.toggleMap(true);
    })();
    return;
  }
};

allMenuBtns.forEach((btn) => {
  btn.addEventListener('mouseenter', () => {
    const idx = visibleMenuBtns().indexOf(btn);
    if (idx >= 0) selectMenu(idx);
  });
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.playUiSound('select');
    runAction(btn.dataset.act || 'resume');
  });
});
allBackBtns.forEach((btn) => {
  btn.addEventListener('mouseenter', () => {
    const idx = visibleMenuBtns().indexOf(btn);
    if (idx >= 0) selectMenu(idx);
  });
});
updateInstallBtn?.addEventListener('mouseenter', () => {
  const idx = visibleMenuBtns().indexOf(updateInstallBtn);
  if (idx >= 0) selectMenu(idx);
});

// Lightweight menu keyboard + full 2D gamepad navigation & menu music fade BEFORE `Game` is loaded
window.addEventListener('keydown', (e) => {
  if (game || loadingPromise || (menuOverlay.style.display === 'none' && !menuPreview3d.showcaseActive)) return;
  if (uiUsingGamepad) {
    uiUsingGamepad = false;
    syncGamepadChrome();
  }
  const nav: UiNavInput = { dx: 0, dy: 0, confirm: false, cancel: false, start: false, prevTab: false, nextTab: false, actionX: false, actionY: false };
  if (e.code === 'ArrowDown' || e.code === 'KeyS') nav.dy = 1;
  else if (e.code === 'ArrowUp' || e.code === 'KeyW') nav.dy = -1;
  else if (e.code === 'ArrowRight' || e.code === 'KeyD') nav.dx = 1;
  else if (e.code === 'ArrowLeft' || e.code === 'KeyA') nav.dx = -1;
  else if (e.code === 'Enter' || e.code === 'Space') nav.confirm = true;
  else if (e.code === 'Escape') nav.cancel = true;
  else if (e.code === 'KeyQ') nav.prevTab = true;
  else if (e.code === 'KeyE') nav.nextTab = true;
  else if (e.code === 'KeyX') nav.actionX = true;
  else if (e.code === 'KeyY') nav.actionY = true;
  else return;

  e.preventDefault();
  audio.unlockMusic();
  dispatchUiNav(nav);
});

let prePrevMs = performance.now();
let preHoldX = 0;
let preHoldY = 0;
let preTimerX = 0;
let preTimerY = 0;
let prePadPrevA = false;
let prePadPrevB = false;
let prePadPrevX = false;
let prePadPrevY = false;
let prePadPrevStart = false;
let prePadPrevLB = false;
let prePadPrevRB = false;

const preMenuTick = (now: number) => {
  if (game) return; // Game loop takes over music & menu nav once loaded
  const dt = Math.min(0.05, Math.max(0.001, (now - prePrevMs) / 1000));
  prePrevMs = now;
  audio.setMusic('menu');
  audio.updateMusic(dt);

  if (!loadingPromise && (menuOverlay.style.display !== 'none' || menuPreview3d.showcaseActive)) {
    const pad = getActiveGamepad();
    if (pad) {
      if (padNote.style.display === 'none') updatePadStatus();
      const st = readGamepadState(pad);
      const up = !!st.buttons[PAD.UP];
      const down = !!st.buttons[PAD.DOWN];
      const left = !!st.buttons[PAD.LEFT];
      const right = !!st.buttons[PAD.RIGHT];
      const btnA = !!st.buttons[PAD.A];
      const btnB = !!st.buttons[PAD.B];
      const btnX = !!st.buttons[PAD.X];
      const btnY = !!st.buttons[PAD.Y];
      const btnLB = !!st.buttons[PAD.LB];
      const btnRB = !!st.buttons[PAD.RB];
      const btnStart = !!st.buttons[PAD.START];

      const stickX = st.lx;
      const stickY = st.ly;
      const domX = Math.abs(stickX) >= Math.abs(stickY) * 0.92;
      const domY = Math.abs(stickY) > Math.abs(stickX) * 0.92;

      const wantX = right ? 1 : left ? -1 : (domX && stickX > 0.50 ? 1 : domX && stickX < -0.50 ? -1 : 0);
      const wantY = down ? 1 : up ? -1 : (domY && stickY > 0.50 ? 1 : domY && stickY < -0.50 ? -1 : 0);

      let dx = 0;
      if (wantX === 0) {
        if (Math.abs(stickX) < 0.34 && !left && !right) {
          preHoldX = 0;
          preTimerX = 0;
        }
      } else if (wantX !== preHoldX) {
        preHoldX = wantX;
        preTimerX = 0.28;
        dx = wantX;
      } else {
        preTimerX -= dt;
        if (preTimerX <= 0) {
          preTimerX = 0.13;
          dx = wantX;
        }
      }

      let dy = 0;
      if (wantY === 0) {
        if (Math.abs(stickY) < 0.34 && !up && !down) {
          preHoldY = 0;
          preTimerY = 0;
        }
      } else if (wantY !== preHoldY) {
        preHoldY = wantY;
        preTimerY = 0.28;
        dy = wantY;
      } else {
        preTimerY -= dt;
        if (preTimerY <= 0) {
          preTimerY = 0.13;
          dy = wantY;
        }
      }

      const confirm = btnA && !prePadPrevA;
      const cancel = btnB && !prePadPrevB;
      const actionX = btnX && !prePadPrevX;
      const actionY = btnY && !prePadPrevY;
      const start = btnStart && !prePadPrevStart;
      const prevTab = btnLB && !prePadPrevLB;
      const nextTab = btnRB && !prePadPrevRB;

      prePadPrevA = btnA;
      prePadPrevB = btnB;
      prePadPrevX = btnX;
      prePadPrevY = btnY;
      prePadPrevStart = btnStart;
      prePadPrevLB = btnLB;
      prePadPrevRB = btnRB;

      if (dx !== 0 || dy !== 0 || confirm || cancel || actionX || actionY || start || prevTab || nextTab) {
        if (!uiUsingGamepad) {
          uiUsingGamepad = true;
          syncGamepadChrome();
        }
        audio.unlockMusic();
        dispatchUiNav({ dx, dy, confirm, cancel, start, prevTab, nextTab, actionX, actionY });
      }
    }
  }
  requestAnimationFrame(preMenuTick);
};
requestAnimationFrame(preMenuTick);

mcReplayBtn.addEventListener('click', () => {
  clearRogueSquadronMedalCeremony();
  cancelBattleEndTransition();
  missionComplete.style.display = 'none';
  if (game?.republicCommando?.active) {
    launchRepublicCommando();
    return;
  }
  if (game?.coruscantCity?.active) {
    launchCoruscant();
    return;
  }
  if (game?.podrace?.active) {
    const podMeta = getPodracerSpec(selectedPodracer);
    const circuitMeta = PODRACE_CIRCUITS.find((c) => c.id === selectedPodraceCircuit) ?? PODRACE_CIRCUITS[0];
    const dest: BattlefrontDestId = circuitMeta.id === 'malastare_100' ? 'malastare' : 'tatooine';
    void launchWithBattlefrontZoom(
      dest,
      (g) => g.startTatooinePodrace(selectedPodracer, selectedPodraceCircuit, selectedPodraceSplit, selectedPodracerP2),
      `${circuitMeta.planet}: ${circuitMeta.name}`,
      `${circuitMeta.subtitle} / ${podMeta.pilotName} (${podMeta.craftName})`,
    );
  } else if (game?.jediStarfighter?.active) {
    const v = game.jediStarfighter.playerVariant;
    void launchWithBattlefrontZoom(
      'geonosis',
      (g) => g.startJediStarfighter(false, v),
      'Geonosis: Hammer and Anvil',
      'Star Wars: Jedi Starfighter / Republic Hangar Bay',
      { mapId: 'geonosis', extraFotgKeys: [v as FotgModelKey, 'delta7', 'delta7b', 'eta2_yoda'] },
    );
  } else if (game?.sullust?.active) {
    const v = game.sullust.playerVariant;
    void launchWithBattlefrontZoom(
      'sullust',
      (g) => g.startSullust(false, v),
      'Raid on Sullust',
      'Rogue Squadron / Mission 14 / Rebel Hangar Bay',
      { mapId: 'sullust', extraFotgKeys: [v as FotgModelKey] },
    );
  } else if (game?.corellia?.active) {
    const shipMeta = NONNAH_REBEL_SHIPS.find((s) => s.variant === selectedNonnahShip) ?? NONNAH_REBEL_SHIPS[0];
    void launchWithBattlefrontZoom(
      'corellia',
      (g) => g.startCorelliaMission(selectedNonnahShip),
      'Defection at Corellia',
      `Rogue Squadron / Coronet Bay / ${shipMeta?.name ?? 'Rebel Starfighter'}`,
      { mapId: 'corellia', extraFotgKeys: [selectedNonnahShip as FotgModelKey] },
    );
  } else if (game?.rogue?.active) {
    const spec = getRogueMissionSpec(game.rogue.missionId);
    const shipMeta = NONNAH_REBEL_SHIPS.find((s) => s.variant === selectedNonnahShip) ?? NONNAH_REBEL_SHIPS[0];
    void launchWithBattlefrontZoom(
      spec.destId,
      (g) => g.startRogueMission(spec.id, selectedNonnahShip),
      spec.title,
      `${spec.series} / ${spec.planetName} / ${shipMeta?.name ?? 'Rebel Starfighter'}`,
      roguePreloadHint(spec, selectedNonnahShip),
    );
  } else if (game?.scarifBattle?.active) {
    const shipMeta = NONNAH_REBEL_SHIPS.find((s) => s.variant === selectedNonnahShip) ?? NONNAH_REBEL_SHIPS[0];
    void launchWithBattlefrontZoom(
      'scarif',
      (g) => g.startScarifBattle(selectedNonnahShip),
      'Battle of Scarif: Rogue One',
      `Rogue One / Scarif / ${shipMeta?.name ?? 'Rebel Starfighter'}`,
      {
        mapId: 'scarif',
        extraFotgKeys: [
          selectedNonnahShip as FotgModelKey,
          'shield_gate',
          'isd',
          'homeone',
          'nebulonb',
          'cr90',
          'atat',
          'atst',
          'death_star_ii',
        ],
      },
    );
  } else if (game?.kile2?.active) {
    const shipMeta = NONNAH_REBEL_SHIPS.find((s) => s.variant === selectedNonnahShip) ?? NONNAH_REBEL_SHIPS[0];
    void launchWithBattlefrontZoom(
      'kile2',
      (g) => g.startKile2Mission(selectedNonnahShip),
      'Assault on Kile II',
      `Rogue Squadron / Kile II Canyons / ${shipMeta?.name ?? 'Rebel Starfighter'}`,
      { mapId: 'kile2', extraFotgKeys: [selectedNonnahShip as FotgModelKey] },
    );
  } else if (game?.nonnah?.active) {
    const shipMeta = NONNAH_REBEL_SHIPS.find((s) => s.variant === selectedNonnahShip) ?? NONNAH_REBEL_SHIPS[0];
    void launchWithBattlefrontZoom(
      'nonnah',
      (g) => g.startNonnah(selectedNonnahShip),
      'The Search for the Nonnah',
      `Rogue Squadron / Chorax / ${shipMeta?.name ?? 'Rebel Starfighter'}`,
      { mapId: 'nonnah', extraFotgKeys: [selectedNonnahShip as FotgModelKey] },
    );
  } else if (game?.campaign?.active) {
    if (game.campaign.completed) {
      // Unlock seamless Tython Free-Roam right from the Grand Campaign Medal Ceremony!
      resume(game);
      game.hud?.toast('Tython Free-Roam Unlocked - Explore all temples, towns & Rebel starfighters!', '#90f4ff');
      return;
    }
    void launchWithBattlefrontZoom(
      'escape_campaign',
      (g) => g.startCampaign(false),
      'Escape the Order',
      'Story Campaign / Act I: Coruscant Depths',
    );
  } else {
    void launchWithBattlefrontZoom(
      'order66',
      (g) => g.startOrder66Mission(false),
      'Order 66',
      'Story Campaign / Act 1: Jedi Temple',
    );
  }
});
const returnToMainMenu = () => {
  closeSquadronBriefing(true);
  clearRogueSquadronMedalCeremony();
  const rcHud = document.getElementById('rcVisorHud');
  if (rcHud) rcHud.style.display = 'none';
  cutsceneBanner.style.display = 'none';
  cancelBattleEndTransition();
  missionComplete.style.display = 'none';
  assaultResult.style.display = 'none';
  hangarOverlayOpen = false;
  hangarOverlay.style.display = 'none';
  closeRespawnPicker();
  if (game) {
    game.closeShipShowcase();
    game.closeSaberWorkbench();
  }
  menuPreview3d.closeFullscreenShowcase();
  sc3dLoadingBadge.style.display = 'none';
  showcase3dOverlay.style.display = 'none';
  menuPreview3d.setSuppressed(false);
  if (game) {
    game.returnToMeridianIsle(true);
    game.started = false;
    game.setPaused(true);
  }
  audio.setMusic('menu');
  gameCanvas.classList.remove('activeScene');
  menuOverlay.style.display = 'flex';
  setView('main');
  syncMenuLabels();
  syncGamepadChrome();
  selectMenu(0);
  galaxyFx.syncVisible();
  menuPreview3d.syncVisible();
  maybeRecheckNativeUpdate(45_000);
};

mcReturnBtn.addEventListener('click', returnToMainMenu);
arReplayBtn.addEventListener('click', () => { launchAssault(); });
arMenuBtn.addEventListener('click', returnToMainMenu);

menuOverlay.addEventListener('click', (e) => {
  if (e.target === menuOverlay && game?.started) resume(game);
});

document.addEventListener('pointerlockchange', () => {
  if (!game) return;
  const locked = document.pointerLockElement != null;
  const inHangar = hangarOverlayOpen || !!game.sullust?.inHangar || !!game.jediStarfighter?.inHangar;
  if (
    game.started &&
    !locked &&
    !inHangar &&
    !game.vr?.isActive() &&
    !isModalDialogOpen() &&
    !game.hud.showBig &&
    !game.hud.showHelp &&
    !game.input.usingGamepad &&
    !game.input.pad.connected &&
    !game.input.isMobile
  ) {
    game.setPaused(true);
  }
});

// ---- Two-Level 3D Showcase Menu & Full-Screen Interactive Viewer ----
let activeShowcaseItem: ShowcaseItem | null = null;
let sc3dFocusIdx = 0;

function getShowcase3dBtns(): HTMLButtonElement[] {
  const feats = Array.from(sc3dFeatureBar.querySelectorAll<HTMLButtonElement>('.sc3dFeatBtn'));
  return [...feats, sc3dResetCamBtn, sc3dBackBtn];
}

function syncShowcase3dFocus(idx = sc3dFocusIdx) {
  const btns = getShowcase3dBtns();
  btns.forEach((b) => b.classList.remove('sel'));
  if (!btns.length) {
    sc3dFocusIdx = 0;
    return;
  }
  sc3dFocusIdx = ((idx % btns.length) + btns.length) % btns.length;
  btns[sc3dFocusIdx]?.classList.add('sel');
}

function syncShowcase3dHint() {
  const padHints = isControllerActive();
  if (sc3dHint) {
    sc3dHint.textContent = padHints
      ? 'D-Pad/L-Stick Feature | A Trigger | X Action | LB/RB Prev/Next Model | R-Stick Orbit | LT/RT Zoom | Y Reset Cam | B Back'
      : 'Drag / R-Stick Orbit | Wheel / Pinch / LT-RT Zoom | Q/E Prev/Next Model | X Action | Y Reset Cam | Esc Back';
  }
  sc3dResetCamBtn.textContent = padHints ? 'Reset Camera [Y]' : 'Reset Camera';
  sc3dBackBtn.textContent = padHints ? 'Back to Showcase [B]' : 'Back to Showcase';
}

sc3dResetCamBtn.addEventListener('mouseenter', () => {
  const idx = getShowcase3dBtns().indexOf(sc3dResetCamBtn);
  if (idx >= 0) syncShowcase3dFocus(idx);
});
sc3dBackBtn.addEventListener('mouseenter', () => {
  const idx = getShowcase3dBtns().indexOf(sc3dBackBtn);
  if (idx >= 0) syncShowcase3dFocus(idx);
});

function renderShowcaseGrid() {
  showcaseGrid.innerHTML = '';
  if (showcaseSelectedCategory === null) {
    showcaseGrid.classList.add('catMode');
    showcaseHeading.textContent = '3D Showcase Hangar';
    showcaseCrumb.textContent = 'STEP 1 OF 2 / SELECT CATEGORY (5 CATEGORIES)';
    showcaseBackCatBtn.style.display = 'none';
    SHOWCASE_CATEGORIES.forEach((cat, idx) => {
      const items = getShowcaseItemsByCategory(cat.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `scTile${idx === 0 ? ' sel' : ''}`;
      btn.style.setProperty('--sc-accent', cat.accent);
      const head = document.createElement('div');
      head.className = 'scTileHead';
      const nm = document.createElement('span');
      nm.textContent = cat.name;
      const badge = document.createElement('span');
      badge.className = 'scCountBadge';
      badge.textContent = `${items.length} Models`;
      head.append(nm, badge);
      const sub = document.createElement('small');
      sub.textContent = cat.subtitle;
      btn.append(head, sub);
      btn.addEventListener('mouseenter', () => {
        showcaseGrid.querySelectorAll('.scTile').forEach((t) => t.classList.remove('sel'));
        btn.classList.add('sel');
        hoverPreview = {
          preview: { kind: 'showcase', itemId: cat.heroItemId },
          title: cat.name,
          sub: `${items.length} interactive 3D models - ${cat.subtitle}`,
        };
        updateAssaultPreview();
      });
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        showcaseSelectedCategory = cat.id;
        hoverPreview = null;
        renderShowcaseGrid();
        updateAssaultPreview();
      });
      showcaseGrid.appendChild(btn);
    });
    return;
  }

  const catMeta = SHOWCASE_CATEGORIES.find((c) => c.id === showcaseSelectedCategory) ?? SHOWCASE_CATEGORIES[0];
  const items = getShowcaseItemsByCategory(catMeta.id);
  showcaseGrid.classList.remove('catMode');
  showcaseHeading.textContent = `3D Showcase - ${catMeta.name}`;
  showcaseCrumb.textContent = isControllerActive()
    ? `STEP 2 OF 2 / ${catMeta.name.toUpperCase()} (${items.length} MODELS)  [L1 / R1 CATEGORY]`
    : `STEP 2 OF 2 / ${catMeta.name.toUpperCase()} (${items.length} MODELS)`;
  showcaseBackCatBtn.style.display = '';

  items.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `scTile${idx === 0 ? ' sel' : ''}`;
    btn.dataset.scItemId = item.id;
    btn.style.setProperty('--sc-accent', catMeta.accent);
    const nm = document.createElement('span');
    nm.textContent = item.name;
    const sub = document.createElement('small');
    sub.textContent = `${item.faction} - ${item.role}`;
    btn.append(nm, sub);
    btn.addEventListener('mouseenter', () => {
      showcaseGrid.querySelectorAll('.scTile').forEach((t) => t.classList.remove('sel'));
      btn.classList.add('sel');
      hoverPreview = {
        preview: { kind: 'showcase', itemId: item.id },
        title: item.name,
        sub: `${item.faction} / ${item.role}`,
      };
      updateAssaultPreview();
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      void openShowcaseViewer(item);
    });
    showcaseGrid.appendChild(btn);
  });
}

showcaseBackCatBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  showcaseSelectedCategory = null;
  hoverPreview = null;
  renderShowcaseGrid();
  updateAssaultPreview();
});

function syncShowcaseLoadingBadge(loading: boolean, errMsg?: string) {
  if (loading) {
    sc3dLoadingBadge.textContent = 'Loading 3D Model...';
    sc3dLoadingBadge.style.color = '#dff4ff';
    sc3dLoadingBadge.style.borderColor = 'rgba(118, 218, 255, 0.45)';
    sc3dLoadingBadge.style.display = 'block';
  } else if (errMsg) {
    sc3dLoadingBadge.textContent = errMsg;
    sc3dLoadingBadge.style.color = '#ff8c8c';
    sc3dLoadingBadge.style.borderColor = 'rgba(255, 110, 110, 0.6)';
    sc3dLoadingBadge.style.display = 'block';
  } else {
    sc3dLoadingBadge.style.display = 'none';
  }
}

function renderShowcaseFeatureBar(item: ShowcaseItem) {
  sc3dFeatureBar.innerHTML = '';
  const st = menuPreview3d.showcaseActive
    ? menuPreview3d.getShowcaseState()
    : game?.getShowcaseState();
  if (!st) return;

  for (const feat of item.features) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sc3dFeatBtn';
    if (feat === 'sfoils') {
      btn.textContent = st.sfoilsOpen ? 'Fold S-Foils' : 'Unfold S-Foils';
      btn.classList.toggle('active', st.sfoilsOpen);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = menuPreview3d.showcaseActive
          ? menuPreview3d.toggleShowcaseSfoils()
          : game?.toggleShowcaseSfoils();
        if (open === undefined) return;
        audio.dialogueChime('passive');
        btn.textContent = open ? 'Fold S-Foils' : 'Unfold S-Foils';
        btn.classList.toggle('active', open);
      });
    } else if (feat === 'airbrakes') {
      btn.textContent = st.airbrakesOpen ? 'Close Airbrakes & Flaps' : 'Open Airbrakes & Flaps';
      btn.classList.toggle('active', st.airbrakesOpen);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = menuPreview3d.showcaseActive
          ? menuPreview3d.toggleShowcaseAirbrakes()
          : game?.toggleShowcaseAirbrakes();
        if (open === undefined) return;
        audio.dialogueChime('passive');
        btn.textContent = open ? 'Close Airbrakes & Flaps' : 'Open Airbrakes & Flaps';
        btn.classList.toggle('active', open);
      });
    } else if (feat === 'engines') {
      btn.textContent = st.enginesLit ? 'Shut Down Engines' : 'Ignite Engines / Plumes';
      btn.classList.toggle('active', st.enginesLit);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const lit = menuPreview3d.showcaseActive
          ? menuPreview3d.toggleShowcaseEngines()
          : game?.toggleShowcaseEngines();
        if (lit === undefined) return;
        audio.dialogueChime('passive');
        btn.textContent = lit ? 'Shut Down Engines' : 'Ignite Engines / Plumes';
        btn.classList.toggle('active', lit);
      });
    } else if (feat === 'livery') {
      btn.textContent = item.shipVariant === 'firespray' ? 'Switch Livery (Boba / Jango)' : 'Switch Jedi Livery';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const cyclePromise = menuPreview3d.showcaseActive
          ? menuPreview3d.cycleShowcaseLivery(showcase3dCanvasHost, syncShowcaseLoadingBadge)
          : game?.cycleShowcaseLivery();
        if (!cyclePromise) return;
        void cyclePromise.then((nextItem) => {
          if (!nextItem) return;
          audio.dialogueChime('passive');
          activeShowcaseItem = nextItem;
          syncShowcaseViewerChrome(nextItem);
          renderShowcaseFeatureBar(nextItem);
        });
      });
    } else if (feat === 'action') {
      const baseLbl = item.actionLabel ?? 'Walk / Action Animation';
      btn.textContent = st.actionActive ? `Stop ${baseLbl}` : baseLbl;
      btn.classList.toggle('active', st.actionActive);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const active = menuPreview3d.showcaseActive
          ? menuPreview3d.toggleShowcaseAction()
          : game?.toggleShowcaseAction();
        if (active === undefined) return;
        if (activeShowcaseItem?.kind === 'mace_windu') {
          if (active) audio.saberOn();
          else audio.saberOff();
        } else {
          audio.dialogueChime('passive');
        }
        btn.textContent = active ? `Stop ${baseLbl}` : baseLbl;
        btn.classList.toggle('active', active);
      });
    }
    btn.addEventListener('mouseenter', () => {
      const idx = getShowcase3dBtns().indexOf(btn);
      if (idx >= 0) syncShowcase3dFocus(idx);
    });
    sc3dFeatureBar.appendChild(btn);
  }
  syncShowcase3dFocus(0);
}

function syncShowcaseViewerChrome(item: ShowcaseItem) {
  const catName = SHOWCASE_CATEGORIES.find((c) => c.id === item.category)?.name ?? '3D Showcase';
  sc3dKicker.textContent = `3D Showcase // ${catName} - ${item.faction}`;
  sc3dTitle.textContent = item.name;
  sc3dMeta.textContent = `${item.faction} / ${item.role}`;
  sc3dCredit.textContent = item.credit;
  syncShowcase3dHint();
}

async function openMainMenuWorkbench() {
  menuPreview3d.setSuppressed(true);
  const needBoot = !game;
  if (needBoot) {
    showLoadingScreen('Lightsaber Workbench', 'Preparing 3D Forge & Hilt Components');
  }
  const g = await ensureGame();
  if (!g) {
    menuPreview3d.setSuppressed(false);
    return;
  }
  if (needBoot) {
    setProgress(100, 'Lightsaber Workbench ready');
    hideLoadingScreen();
  }
  const returnToMenu = !g.started || g.paused;
  menuOverlay.style.display = 'none';
  galaxyFx.syncVisible();
  menuPreview3d.syncVisible();
  g.openSaberWorkbench(() => {
    menuPreview3d.unlockMobileMenuRenderer();
    menuPreview3d.setSuppressed(false);
    if (returnToMenu) {
      g.input.pad.prev = g.input.pad.buttons.slice();
      menuOverlay.style.display = 'flex';
      setView('main');
      const wbIdx = visibleMenuBtns().findIndex((b) => b.id === 'btnWorkbenchMain');
      if (wbIdx >= 0) selectMenu(wbIdx);
      galaxyFx.syncVisible();
      menuPreview3d.syncVisible();
    }
  });
}

async function openShowcaseViewer(item: ShowcaseItem) {
  menuOverlay.style.display = 'none';
  galaxyFx.syncVisible();
  activeShowcaseItem = item;
  sc3dFocusIdx = 0;
  sc3dFeatureBar.innerHTML = '';
  syncShowcaseViewerChrome(item);
  showcase3dOverlay.style.display = 'flex';
  const ok = await menuPreview3d.openFullscreenShowcase(
    showcase3dCanvasHost,
    item,
    false,
    syncShowcaseLoadingBadge,
  );
  if (ok && menuPreview3d.showcaseActive && activeShowcaseItem?.id === item.id) {
    renderShowcaseFeatureBar(item);
  }
}

function closeShowcaseViewer() {
  if (!menuPreview3d.showcaseActive && !game?.showcaseActive) return;
  const closedItem = activeShowcaseItem;
  activeShowcaseItem = null;
  if (game) {
    game.input.pad.prev = game.input.pad.buttons.slice();
    if (game.showcaseActive) game.closeShipShowcase();
  }
  menuPreview3d.closeFullscreenShowcase();
  sc3dLoadingBadge.style.display = 'none';
  showcase3dOverlay.style.display = 'none';
  menuPreview3d.unlockMobileMenuRenderer();
  menuPreview3d.setSuppressed(false);
  menuOverlay.style.display = 'flex';
  if (closedItem && showcaseSelectedCategory === null) {
    showcaseSelectedCategory = closedItem.category;
  }
  setView('showcase');
  if (closedItem) {
    const tiles = Array.from(showcaseGrid.querySelectorAll<HTMLButtonElement>('.scTile'));
    const matchIdx = tiles.findIndex((t) => t.dataset.scItemId === closedItem.id);
    if (matchIdx >= 0) {
      tiles.forEach((t, i) => t.classList.toggle('sel', i === matchIdx));
      tiles[matchIdx]?.scrollIntoView({ block: 'nearest' });
      tiles[matchIdx]?.dispatchEvent(new MouseEvent('mouseenter'));
    }
  }
  galaxyFx.syncVisible();
  menuPreview3d.syncVisible();
}

sc3dBackBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  closeShowcaseViewer();
});
sc3dResetCamBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (menuPreview3d.showcaseActive) menuPreview3d.resetShowcaseCamera();
  else game?.resetShipShowcaseCamera();
});

// Silky-smooth pointer-capture drag-to-orbit, wheel zoom, and 2-finger pinch zoom (zero click-freeze!)
let scDragging = false;
let scDragPointerId = -1;
let scLastX = 0;
let scLastY = 0;
let scPinchDist = 0;

const isShowcaseViewerOpen = () => menuPreview3d.showcaseActive || !!game?.showcaseActive;

showcase3dDragLayer.addEventListener('pointerdown', (e) => {
  if (!isShowcaseViewerOpen()) return;
  e.preventDefault();
  e.stopPropagation();
  scDragging = true;
  scDragPointerId = e.pointerId;
  scLastX = e.clientX;
  scLastY = e.clientY;
  showcase3dDragLayer.classList.add('dragging');
  try {
    showcase3dDragLayer.setPointerCapture(e.pointerId);
  } catch { /* ignore */ }
});
showcase3dDragLayer.addEventListener('pointermove', (e) => {
  if (!scDragging || e.pointerId !== scDragPointerId || !isShowcaseViewerOpen()) return;
  e.preventDefault();
  const dx = e.clientX - scLastX;
  const dy = e.clientY - scLastY;
  scLastX = e.clientX;
  scLastY = e.clientY;
  if (menuPreview3d.showcaseActive) menuPreview3d.orbitShowcase(-dx * 0.0085, dy * 0.0065);
  else game?.orbitShipShowcase(-dx * 0.0085, dy * 0.0065);
});
const endShowcaseDrag = (e: PointerEvent) => {
  if (!scDragging || e.pointerId !== scDragPointerId) return;
  scDragging = false;
  scDragPointerId = -1;
  showcase3dDragLayer.classList.remove('dragging');
  try {
    if (showcase3dDragLayer.hasPointerCapture(e.pointerId)) {
      showcase3dDragLayer.releasePointerCapture(e.pointerId);
    }
  } catch { /* ignore */ }
};
showcase3dDragLayer.addEventListener('pointerup', endShowcaseDrag);
showcase3dDragLayer.addEventListener('pointercancel', endShowcaseDrag);
showcase3dDragLayer.addEventListener('wheel', (e) => {
  if (!isShowcaseViewerOpen()) return;
  e.preventDefault();
  const factor = e.deltaY > 0 ? 1.1 : 0.91;
  if (menuPreview3d.showcaseActive) menuPreview3d.zoomShowcase(factor);
  else game?.zoomShipShowcase(factor);
}, { passive: false });
showcase3dDragLayer.addEventListener('touchstart', (e) => {
  if (!isShowcaseViewerOpen()) return;
  if (e.touches.length === 2) {
    scDragging = false;
    showcase3dDragLayer.classList.remove('dragging');
    scPinchDist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY,
    );
  }
}, { passive: true });
showcase3dDragLayer.addEventListener('touchmove', (e) => {
  if (!isShowcaseViewerOpen()) return;
  if (e.touches.length === 2 && scPinchDist > 10) {
    const d = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY,
    );
    if (d > 10) {
      if (menuPreview3d.showcaseActive) menuPreview3d.zoomShowcase(scPinchDist / d);
      else game?.zoomShipShowcase(scPinchDist / d);
      scPinchDist = d;
    }
  }
}, { passive: true });
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && isShowcaseViewerOpen()) {
    e.preventDefault();
    e.stopImmediatePropagation();
    closeShowcaseViewer();
  }
}, true);

const _envshotParam = new URLSearchParams(window.location.search).get('envshot');
if (_envshotParam) {
  document.body.classList.add('envshot-mode');
  gameCanvas.classList.add('activeScene');
  pendingOpts.graphicsMode = 'pc';
  menuPreview3d.setSuppressed(true);
  galaxyFx.setFocus('none', false);
  void (async () => {
    try {
      const g = await ensureGame();
      if (!g) throw new Error('Game failed to initialize for envshot');
      await g.setupEnvshot(_envshotParam);
    } catch (err) {
      (window as unknown as { __envshotError?: string }).__envshotError = String(err);
      console.error('envshot error:', err);
    }
  })();
}

const _animbenchParam = new URLSearchParams(window.location.search).get('animbench');
if (_animbenchParam) {
  document.body.classList.add('envshot-mode');
  gameCanvas.classList.add('activeScene');
  pendingOpts.graphicsMode = 'pc';
  menuPreview3d.setSuppressed(true);
  galaxyFx.setFocus('none', false);
  void (async () => {
    try {
      const g = await ensureGame();
      if (!g) throw new Error('Game failed to initialize for animbench');
      await g.setupAnimbench();
    } catch (err) {
      (window as unknown as { __animbenchError?: string }).__animbenchError = String(err);
      console.error('animbench error:', err);
    }
  })();
}

const _missiontestParam = new URLSearchParams(window.location.search).get('missiontest');
if (_missiontestParam) {
  document.body.classList.add('envshot-mode');
  gameCanvas.classList.add('activeScene');
  const startMode = (_missiontestParam === 'mobile' || _missiontestParam === 'ultra_low' ? _missiontestParam : 'pc') as GraphicsMode;
  pendingOpts.graphicsMode = startMode;
  menuPreview3d.setSuppressed(true);
  galaxyFx.setFocus('none', false);
  const winAny = window as unknown as Record<string, unknown>;
  winAny.__missionTestReady = false;
  winAny.__missionTestErrors = [] as string[];
  window.addEventListener('error', (ev) => {
    (winAny.__missionTestErrors as string[]).push(`window.error: ${ev.message || String(ev.error)}`);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    (winAny.__missionTestErrors as string[]).push(`unhandledrejection: ${String(ev.reason)}`);
  });
  void (async () => {
    try {
      const g = await ensureGame();
      if (!g) throw new Error('Game failed to initialize for missiontest');
      g.setGraphicsMode(startMode);
      g.started = true;
      g.paused = false;
      winAny.__missionTest = {
        setGraphicsMode(mode: GraphicsMode) {
          g.setGraphicsMode(mode);
          return mode;
        },
        getCatalog() {
          return {
            rogue: ROGUE_MISSIONS.map((m) => ({ id: m.id, ship: m.defaultShip })),
            assault: ASSAULT_MAPS.map((m) => ({ id: m.id, era: m.era })),
          };
        },
        async testMission(cfg: {
          kind: string;
          id?: string;
          variant?: ShipVariant;
          era?: AssaultEra;
          skipHangar?: boolean;
          checkpoint?: number;
          circuit?: PodraceCircuitId;
          cityMode?: CoruscantModeKind;
          steps?: number;
        }) {
          const errs = winAny.__missionTestErrors as string[];
          const beforeErrs = errs.length;
          try {
            let startFn: () => void;
            let hint: { mapId: string; extraFotgKeys?: FotgModelKey[] } | undefined;
            if (cfg.kind === 'rogue') {
              const spec = getRogueMissionSpec((cfg.id ?? 'rs_mos_eisley') as RogueMissionId);
              const v = cfg.variant ?? spec.defaultShip;
              startFn = () => g.startRogueMission(spec.id, v);
              hint = roguePreloadHint(spec, v);
            } else if (cfg.kind === 'scarif_battle') {
              const v = cfg.variant ?? 'starfighter';
              startFn = () => g.startScarifBattle(v);
              hint = { mapId: 'scarif', extraFotgKeys: [v as FotgModelKey, 'shield_gate', 'isd', 'homeone', 'nebulonb', 'cr90', 'atat', 'atst', 'death_star_ii'] };
            } else if (cfg.kind === 'nonnah') {
              const v = cfg.variant ?? 'starfighter';
              startFn = () => g.startNonnah(v);
              hint = { mapId: 'nonnah', extraFotgKeys: [v as FotgModelKey] };
            } else if (cfg.kind === 'corellia') {
              const v = cfg.variant ?? 'starfighter';
              startFn = () => g.startCorelliaMission(v);
              hint = { mapId: 'corellia', extraFotgKeys: [v as FotgModelKey] };
            } else if (cfg.kind === 'kile2') {
              const v = cfg.variant ?? 'starfighter';
              startFn = () => g.startKile2Mission(v);
              hint = { mapId: 'kile2', extraFotgKeys: [v as FotgModelKey] };
            } else if (cfg.kind === 'sullust') {
              const v = cfg.variant ?? 'ywing';
              startFn = () => g.startSullust(!!cfg.skipHangar, v);
              hint = { mapId: 'sullust', extraFotgKeys: [v as FotgModelKey] };
            } else if (cfg.kind === 'jediStarfighter') {
              const v = cfg.variant ?? 'delta7';
              startFn = () => g.startJediStarfighter(!!cfg.skipHangar, v);
              hint = { mapId: 'geonosis', extraFotgKeys: [v as FotgModelKey, 'delta7', 'delta7b', 'eta2_yoda'] };
            } else if (cfg.kind === 'assault') {
              const mapId = (cfg.id ?? 'coruscant') as AssaultMapId;
              const era = cfg.era ?? 'gcw';
              const v: ShipVariant = cfg.variant ?? (era === 'clone_wars' ? 'arc170' : era === 'old_republic' ? 'ebon_hawk' : era === 'sequel' ? 'xwing_t70' : era === 'yuuzhan_vong' ? 'xj_wing' : 'starfighter');
              startFn = () => g.startStarshipAssault(mapId, 'alliance', v, era);
              hint = { mapId, extraFotgKeys: [v as FotgModelKey] };
            } else if (cfg.kind === 'republicCommando') {
              startFn = () => g.startRepublicCommando();
            } else if (cfg.kind === 'order66') {
              startFn = () => g.startOrder66Mission(false);
            } else if (cfg.kind === 'campaign') {
              const cp = cfg.checkpoint ?? 0;
              startFn = () => g.startCampaign(cp > 0, cp);
            } else if (cfg.kind === 'tython') {
              startFn = () => g.startTythonFreeRoam();
            } else if (cfg.kind === 'podrace') {
              const circuit = (cfg.circuit ?? 'boonta_eve') as PodraceCircuitId;
              startFn = () => g.startTatooinePodrace('anakin', circuit, false);
            } else if (cfg.kind === 'coruscantCity') {
              const cm = (cfg.cityMode ?? 'chase') as CoruscantModeKind;
              startFn = () => g.startCoruscantCity(cm, 'xj6');
            } else {
              startFn = () => g.returnToMeridianIsle(true);
            }
            await g.prepareAndVerifyMission(startFn, undefined, hint);
            g.hyperspace?.cancel();
            g.started = true;
            g.paused = false;
            const steps = cfg.steps ?? 20;
            const dt = 1 / 30;
            const gPriv = g as unknown as { update: (d: number) => void; visuals: (d: number) => void };
            for (let i = 0; i < steps; i++) {
              if (g.activeShip && i === 4) {
                g.activeShip.sfoilTarget = g.activeShip.sfoilTarget > 0.5 ? 0 : 1;
              }
              if (g.activeShip && i === 10) {
                g.activeShip.sfoilTarget = 1;
              }
              gPriv.update(dt);
              gPriv.visuals(dt);
            }
            const fp = g.focusPos();
            const finite = Number.isFinite(fp.x) && Number.isFinite(fp.y) && Number.isFinite(fp.z);
            const newErrs = errs.slice(beforeErrs);
            return {
              ok: finite && newErrs.length === 0,
              finite,
              errors: newErrs,
              focusPos: [fp.x, fp.y, fp.z],
              drawCalls: g.renderer.info.render.calls,
              triangles: g.renderer.info.render.triangles,
              rogueStage: g.rogue?.active ? g.rogue.getObjective().title : null,
            };
          } catch (e) {
            return {
              ok: false,
              finite: false,
              errors: [...errs.slice(beforeErrs), String(e)],
              focusPos: null,
              drawCalls: 0,
              triangles: 0,
            };
          }
        },
        captureView(camPos?: [number, number, number], lookAt?: [number, number, number]) {
          g.hyperspace?.cancel();
          if (camPos && lookAt) {
            g.camera.position.set(camPos[0], camPos[1], camPos[2]);
            g.camera.lookAt(lookAt[0], lookAt[1], lookAt[2]);
            g.camera.updateMatrixWorld();
          }
          g.syncSkyboxesToCamera(g.camera);
          g.cinematic.render();
          return {
            cam: [g.camera.position.x, g.camera.position.y, g.camera.position.z],
            drawCalls: g.renderer.info.render.calls,
          };
        },
      };
      winAny.__missionTestReady = true;
    } catch (err) {
      winAny.__missionTestError = String(err);
      console.error('missiontest error:', err);
    }
  })();
}
