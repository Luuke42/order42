import { Game, GraphicsMode, ShipCamMode, SpawnKind, TeleportZone } from './game';
import { Audio } from './core/audio';
import { assetUrl } from './core/assetUrl';
import { loadAvatarAssets } from './entities/avatar';
import { loadV5RCarAssets } from './entities/v5rCarMesh';
import { loadFotgAssets } from './entities/fotgModels';
import { Order66Mission } from './missions/order66';
import { ASSAULT_ERAS, ASSAULT_MAPS, ASSAULT_SHIPS, AssaultEra, AssaultFaction, AssaultMapId, AssaultStatus } from './modes/starshipAssault';
import type { ShipVariant } from './vehicles/ship';
import { BattlefrontDestId, BattlefrontLoader, getGalaxyImageUrl, planetImageUrl } from './ui/battlefrontLoader';
import { GalaxyFocusId, GalaxyHighlighter } from './ui/galaxyHighlight';
import {
  checkForUpdates,
  getInstalledVersion,
  initInstalledVersion,
  isAndroidApp,
  isDesktopApp,
  isNativeInstallApp,
  onUpdateProgress,
  triggerUpdateInstall,
  UpdateInfo,
} from './core/updater';

(window as unknown as { __MERIDIAN_BOOTED__?: boolean }).__MERIDIAN_BOOTED__ = true;

// Ensure CSS background variables point to the active asset base (Vite, APK, or GitHub Pages)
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
if (versionBadge) versionBadge.textContent = `v${getInstalledVersion()}`;

const menuOverlay = document.getElementById('menuOverlay')!;
const galaxyMapCanvas = document.getElementById('galaxyMapCanvas') as HTMLCanvasElement;
const galaxyFx = new GalaxyHighlighter(galaxyMapCanvas, menuOverlay);
const menuBody = document.getElementById('menuBody')!;
const assaultSetup = document.getElementById('assaultSetup')!;
const optionsView = document.getElementById('optionsView')!;
const debugView = document.getElementById('debugView')!;

const saSteps = document.getElementById('saSteps')!;
const saCrumb = document.getElementById('saCrumb')!;
const saEraCards = document.getElementById('saEraCards')!;
const saMapCards = document.getElementById('saMapCards')!;
const saFactionCards = document.getElementById('saFactionCards')!;
const saShipCards = document.getElementById('saShipCards')!;
const saPlanetStage = document.getElementById('saPlanetStage')!;
const saPlanetImg = document.getElementById('saPlanetImg') as HTMLImageElement;
const saPlanetTitle = document.getElementById('saPlanetTitle')!;
const saPlanetSub = document.getElementById('saPlanetSub')!;
const saBackBtn = document.getElementById('saBackBtn') as HTMLButtonElement;
const saLaunchBtn = document.getElementById('saLaunchBtn') as HTMLButtonElement;

const assaultResult = document.getElementById('assaultResult')!;
const arSub = document.getElementById('arSub')!;
const arTitle = document.getElementById('arTitle')!;
const arAllScore = document.getElementById('arAllScore')!;
const arEmpScore = document.getElementById('arEmpScore')!;
const arAllLabel = document.getElementById('arAllLabel');
const arEmpLabel = document.getElementById('arEmpLabel');
const arStats = document.getElementById('arStats')!;
const arReplayBtn = document.getElementById('arReplayBtn') as HTMLButtonElement;
const arChangeBtn = document.getElementById('arChangeBtn') as HTMLButtonElement;
const arMenuBtn = document.getElementById('arMenuBtn') as HTMLButtonElement;

const assaultShipPicker = document.getElementById('assaultShipPicker')!;
const rspSub = document.getElementById('rspSub')!;
const rspPreviewImg = document.getElementById('rspPreviewImg') as HTMLImageElement | null;
const rspShipCards = document.getElementById('rspShipCards')!;
const rspShipStats = document.getElementById('rspShipStats')!;
const rspDeployBtn = document.getElementById('rspDeployBtn') as HTMLButtonElement;

const btnResume = document.getElementById('btnResume') as HTMLButtonElement;
const btnAssaultSwitchShip = document.getElementById('btnAssaultSwitchShip') as HTMLButtonElement | null;
const btnO66Continue = document.getElementById('btnO66Continue') as HTMLButtonElement;
const o66CpLabel = document.getElementById('o66CpLabel')!;
const missionComplete = document.getElementById('missionComplete')!;
const mcReplayBtn = document.getElementById('mcReplayBtn') as HTMLButtonElement;
const mcReturnBtn = document.getElementById('mcReturnBtn') as HTMLButtonElement;
const padNote = document.getElementById('padStatus')!;

const allMenuBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#menuOverlay .menuBtn'));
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

function updatePadStatus() {
  const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
  if (pads.length) {
    padNote.textContent = `Controller connected: ${pads[0]!.id.slice(0, 34)}`;
    padNote.style.color = '#9be8ff';
    padNote.style.display = '';
  } else {
    padNote.textContent = '';
    padNote.style.display = 'none';
  }
}
window.addEventListener('gamepadconnected', updatePadStatus);
window.addEventListener('gamepaddisconnected', updatePadStatus);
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
let savedGfx: GraphicsMode = isMobileDevice ? 'performance' : 'auto';
try {
  const g = localStorage.getItem('eo42_gfx_mode');
  if (g === 'auto' || g === 'performance' || g === 'quality') savedGfx = g;
} catch {}

const pendingOpts = {
  graphicsMode: savedGfx,
  invertFlightY: true,
  shipCamMode: 'standard' as ShipCamMode,
  touchControlsMode: 'auto' as 'auto' | 'on' | 'off',
  skateScheme: 'skaterxl' as 'skaterxl' | 'skate3',
};

type MenuView = 'main' | 'assault' | 'options' | 'debug';
let currentView: MenuView = 'main';
let assaultStep = 0; // 0: Era -> 1: Planet -> 2: Faction -> 3: Starfighter
let selectedEra: AssaultEra = 'clone_wars';
let selectedMap: AssaultMapId = 'coruscant';
let selectedFaction: AssaultFaction = 'alliance';
let selectedShip: ShipVariant = 'arc170';
let assaultShipPickerOpen = false;
let respawnShipChoice: ShipVariant = 'starfighter';
let respawnShipOpts: typeof ASSAULT_SHIPS = [];

const eraImageUrl = (era: AssaultEra): string =>
  era === 'clone_wars' ? assetUrl('assets/maps/era_clone_wars.jpg') : assetUrl('assets/maps/era_gcw.jpg');

const factionImageUrl = (era: AssaultEra, fac: AssaultFaction): string => {
  if (era === 'clone_wars') {
    return assetUrl(fac === 'alliance' ? 'assets/cards/faction_republic.jpg' : 'assets/cards/faction_separatist.jpg');
  }
  return assetUrl(fac === 'alliance' ? 'assets/cards/faction_rebel.jpg' : 'assets/cards/faction_empire.jpg');
};

const shipImageUrl = (variant: string): string => assetUrl(`assets/cards/ship_${variant}.jpg`);

/** Automatic dual-path image fallback (`./assets/...` <-> `./public/assets/...`) so previews never 404. */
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

bindImgFallback(saPlanetImg);
bindImgFallback(rspPreviewImg);

let hoverPreview: { img: string; title: string; sub: string; focus?: GalaxyFocusId } | null = null;

const updateAssaultPreview = () => {
  if (currentView !== 'assault') {
    saPlanetStage.style.display = 'none';
    return;
  }
  let img = '';
  let title = '';
  let sub = '';
  let focus: GalaxyFocusId = selectedMap;

  if (hoverPreview) {
    img = hoverPreview.img;
    title = hoverPreview.title;
    sub = hoverPreview.sub;
    focus = hoverPreview.focus ?? selectedMap;
  } else if (assaultStep === 0) {
    const e = ASSAULT_ERAS.find((x) => x.id === selectedEra) ?? ASSAULT_ERAS[0];
    img = eraImageUrl(e.id);
    title = e.name;
    sub = e.subtitle;
    focus = 'assault';
  } else if (assaultStep === 1) {
    const m = ASSAULT_MAPS.find((x) => x.id === selectedMap) ?? ASSAULT_MAPS[0];
    img = planetImageUrl(m.id);
    title = m.name;
    sub = m.subtitle;
    focus = m.id;
  } else if (assaultStep === 2) {
    const e = ASSAULT_ERAS.find((x) => x.id === selectedEra) ?? ASSAULT_ERAS[0];
    const ships = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === selectedFaction).map((s) => s.name).join(' / ');
    img = factionImageUrl(selectedEra, selectedFaction);
    title = selectedFaction === 'alliance' ? e.allianceName : e.empireName;
    sub = ships;
    focus = selectedMap;
  } else {
    const s = ASSAULT_SHIPS.find((x) => x.era === selectedEra && x.faction === selectedFaction && x.variant === selectedShip)
      ?? ASSAULT_SHIPS.find((x) => x.era === selectedEra && x.faction === selectedFaction);
    if (s) {
      img = shipImageUrl(s.variant);
      title = s.name;
      sub = `${s.role} / ${s.stats}`;
    }
    focus = selectedMap;
  }

  // Hide small circular planet badge when the large right-side theater preview stage is open
  galaxyFx.setFocus(focus, false);
  if (img) {
    setImgWithFallback(saPlanetImg, img);
    saPlanetTitle.textContent = title;
    saPlanetSub.textContent = sub;
    saPlanetStage.style.display = 'block';
  } else {
    saPlanetStage.style.display = 'none';
  }
};

const syncAssaultWizardChrome = () => {
  const eraMeta = ASSAULT_ERAS.find((e) => e.id === selectedEra) ?? ASSAULT_ERAS[0];
  const mapMeta = ASSAULT_MAPS.find((m) => m.id === selectedMap) ?? ASSAULT_MAPS[0];
  const facName = selectedFaction === 'alliance' ? eraMeta.allianceName : eraMeta.empireName;
  const shipMeta = ASSAULT_SHIPS.find((s) => s.era === selectedEra && s.faction === selectedFaction && s.variant === selectedShip);

  saSteps.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => {
    const st = Number(b.dataset.step);
    b.classList.toggle('active', st === assaultStep);
    b.classList.toggle('done', st < assaultStep);
  });
  assaultSetup.querySelectorAll<HTMLElement>('[data-pane]').forEach((p) => {
    p.classList.toggle('active', Number(p.dataset.pane) === assaultStep);
  });

  if (assaultStep === 0) saCrumb.textContent = 'STEP 1 OF 4 / SELECT ERA';
  else if (assaultStep === 1) saCrumb.textContent = `${eraMeta.name} / SELECT PLANET`;
  else if (assaultStep === 2) saCrumb.textContent = `${eraMeta.name} / ${mapMeta.name} / SELECT FACTION`;
  else saCrumb.textContent = `${eraMeta.name} / ${mapMeta.name} / ${facName}${shipMeta ? ` / ${shipMeta.name}` : ''}`;

  saLaunchBtn.textContent = assaultStep < 3 ? 'Next' : 'Launch';
  updateAssaultPreview();
};

const renderAssaultEras = () => {
  saEraCards.innerHTML = ASSAULT_ERAS.map((e) => {
    const img = eraImageUrl(e.id);
    return `
    <button class="saCard ${e.id === selectedEra ? 'active' : ''}" data-era="${e.id}">
      <img class="saCardImg" src="${img}" alt="${e.name}" loading="eager" />
      <div class="saCardTitle">${e.name}</div>
      <div class="saCardSub">${e.subtitle}</div>
    </button>
  `;
  }).join('');
  saEraCards.querySelectorAll<HTMLImageElement>('.saCardImg').forEach(bindImgFallback);
  saEraCards.querySelectorAll<HTMLButtonElement>('[data-era]').forEach((b) => {
    const era = ASSAULT_ERAS.find((x) => x.id === b.dataset.era)!;
    b.addEventListener('mouseenter', () => {
      hoverPreview = { img: eraImageUrl(era.id), title: era.name, sub: era.subtitle, focus: 'assault' };
      updateAssaultPreview();
    });
    b.addEventListener('mouseleave', () => { hoverPreview = null; updateAssaultPreview(); });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedEra = era.id;
      const opts = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === selectedFaction);
      if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
      setAssaultStep(1);
    });
  });
};

const renderAssaultMaps = () => {
  saMapCards.innerHTML = ASSAULT_MAPS.map((m) => {
    const thumb = planetImageUrl(m.id);
    return `
    <button class="saCard ${m.id === selectedMap ? 'active' : ''}" data-map="${m.id}">
      <img class="saCardImg" src="${thumb}" alt="${m.name}" loading="eager" />
      <div class="saCardTitle">${m.name}</div>
      <div class="saCardSub">${m.subtitle}</div>
    </button>
  `;
  }).join('');
  saMapCards.querySelectorAll<HTMLImageElement>('.saCardImg').forEach(bindImgFallback);
  saMapCards.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((b) => {
    const map = ASSAULT_MAPS.find((m) => m.id === b.dataset.map)!;
    b.addEventListener('mouseenter', () => {
      hoverPreview = { img: planetImageUrl(map.id), title: map.name, sub: map.subtitle, focus: map.id };
      updateAssaultPreview();
    });
    b.addEventListener('mouseleave', () => { hoverPreview = null; updateAssaultPreview(); });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedMap = map.id;
      setAssaultStep(2);
    });
  });
};

const renderAssaultFactions = () => {
  const eraMeta = ASSAULT_ERAS.find((e) => e.id === selectedEra) ?? ASSAULT_ERAS[0];
  const allShips = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === 'alliance').map((s) => s.name).join(' / ');
  const empShips = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === 'empire').map((s) => s.name).join(' / ');
  const allImg = factionImageUrl(selectedEra, 'alliance');
  const empImg = factionImageUrl(selectedEra, 'empire');
  saFactionCards.innerHTML = `
    <button class="saCard ${selectedFaction === 'alliance' ? 'active' : ''}" data-faction="alliance">
      <img class="saCardImg" src="${allImg}" alt="${eraMeta.allianceName}" loading="eager" />
      <div class="saCardTitle">${eraMeta.allianceName}</div>
      <div class="saCardSub">${allShips}</div>
    </button>
    <button class="saCard ${selectedFaction === 'empire' ? 'active' : ''}" data-faction="empire">
      <img class="saCardImg" src="${empImg}" alt="${eraMeta.empireName}" loading="eager" />
      <div class="saCardTitle">${eraMeta.empireName}</div>
      <div class="saCardSub">${empShips}</div>
    </button>
  `;
  saFactionCards.querySelectorAll<HTMLImageElement>('.saCardImg').forEach(bindImgFallback);
  saFactionCards.querySelectorAll<HTMLButtonElement>('[data-faction]').forEach((b) => {
    const fac = b.dataset.faction as AssaultFaction;
    const img = fac === 'alliance' ? allImg : empImg;
    const title = fac === 'alliance' ? eraMeta.allianceName : eraMeta.empireName;
    const sub = fac === 'alliance' ? allShips : empShips;
    b.addEventListener('mouseenter', () => {
      hoverPreview = { img, title, sub, focus: selectedMap };
      updateAssaultPreview();
    });
    b.addEventListener('mouseleave', () => { hoverPreview = null; updateAssaultPreview(); });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedFaction = fac;
      const opts = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === selectedFaction);
      if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
      setAssaultStep(3);
    });
  });
};

const renderAssaultShips = () => {
  const opts = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === selectedFaction);
  if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
  saShipCards.innerHTML = opts.map((o) => {
    const img = shipImageUrl(o.variant);
    return `
    <button class="saCard ${o.variant === selectedShip ? 'active' : ''}" data-ship="${o.variant}">
      <img class="saCardImg" src="${img}" alt="${o.name}" loading="eager" />
      <div class="saCardTitle">${o.name}</div>
      <div class="saCardSub">${o.role}</div>
    </button>
  `;
  }).join('');
  saShipCards.querySelectorAll<HTMLImageElement>('.saCardImg').forEach(bindImgFallback);
  saShipCards.querySelectorAll<HTMLButtonElement>('[data-ship]').forEach((b) => {
    const opt = opts.find((o) => o.variant === b.dataset.ship);
    b.addEventListener('mouseenter', () => {
      if (!opt) return;
      hoverPreview = { img: shipImageUrl(opt.variant), title: opt.name, sub: `${opt.role} / ${opt.stats}`, focus: selectedMap };
      updateAssaultPreview();
    });
    b.addEventListener('mouseleave', () => { hoverPreview = null; updateAssaultPreview(); });
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const v = b.dataset.ship as ShipVariant;
      selectedShip = v;
      hoverPreview = null;
      renderAssaultShips();
      syncAssaultWizardChrome();
    });
    b.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      selectedShip = b.dataset.ship as ShipVariant;
      launchAssault();
    });
  });
};

const setAssaultStep = (step: number) => {
  assaultStep = Math.max(0, Math.min(3, step));
  hoverPreview = null;
  if (assaultStep === 0) renderAssaultEras();
  else if (assaultStep === 1) renderAssaultMaps();
  else if (assaultStep === 2) renderAssaultFactions();
  else renderAssaultShips();
  syncAssaultWizardChrome();
};

saSteps.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => {
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    setAssaultStep(Number(b.dataset.step));
  });
});

const focusForMenuAct = (act?: string): GalaxyFocusId => {
  if (act === 'view:assault') return 'assault';
  if (act === 'level:podrace') return 'tatooine';
  if (act === 'level:nonnah') return 'nonnah';
  if (act === 'level:o66_new' || act === 'level:o66_continue') return 'order66';
  if (act === 'level:meridian') return 'meridian';
  return 'none';
};

renderAssaultEras();
renderAssaultMaps();
renderAssaultFactions();
renderAssaultShips();

const activeContainer = (): HTMLElement =>
  currentView === 'assault' ? assaultSetup :
  currentView === 'options' ? optionsView :
  currentView === 'debug' ? debugView : menuBody;

const visibleMenuBtns = () => {
  const box = activeContainer();
  const base = Array.from(box.querySelectorAll<HTMLButtonElement>('.menuBtn')).filter((b) => b.style.display !== 'none');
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
  document.getElementById('updateInstallBtn')?.classList.remove('sel');
  const cur = vis[menuIdx];
  cur?.classList.add('sel');
  cur?.scrollIntoView({ block: 'nearest' });
  if (currentView === 'main') {
    galaxyFx.setFocus(focusForMenuAct(cur?.dataset.act), true);
  }
};

const setView = (v: MenuView) => {
  currentView = v;
  hoverPreview = null;
  menuBody.style.display = v === 'main' ? 'block' : 'none';
  assaultSetup.style.display = v === 'assault' ? 'block' : 'none';
  optionsView.style.display = v === 'options' ? 'block' : 'none';
  debugView.style.display = v === 'debug' ? 'block' : 'none';
  menuOverlay.classList.add('galaxyBg');
  if (v === 'assault') {
    setAssaultStep(0);
  } else {
    updateAssaultPreview();
    if (v !== 'main') galaxyFx.setFocus('none', false);
  }
  selectMenu(0);
  galaxyFx.syncVisible();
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
const btnSkateMode = document.getElementById('btnSkateMode');
const btnFlightY = document.getElementById('btnFlightY');
const btnCockpitCam = document.getElementById('btnCockpitCam');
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
  if (versionBadge) versionBadge.textContent = `v${info.currentVersion}`;
  if (info.available && updateBanner && updateText) {
    updateText.textContent = `Update v${info.latestVersion} available`;
    if (updateSubText && !updateInProgress) {
      updateSubText.style.color = '';
      updateSubText.textContent = isDesktopApp()
        ? `Installed v${info.currentVersion} - ready to update & restart`
        : `Installed v${info.currentVersion} - ready for in-app update`;
    }
    if (updateInstallBtn && !updateInProgress) {
      updateInstallBtn.disabled = false;
      updateInstallBtn.textContent = 'Update';
    }
    updateBanner.style.display = 'flex';
    if (btnUpdate && !updateInProgress) {
      btnUpdate.innerHTML = `Install v${info.latestVersion} <span class="key">New</span>`;
    }
    game?.hud.toast(`Update v${info.latestVersion} available in Menu`, '#88dcff');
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
      btnUpdate.innerHTML = `Retry v${latestUpdate.latestVersion} <span class="key">Retry</span>`;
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
      if (versionBadge) versionBadge.textContent = `v${v}`;
      syncMenuLabels();
    });
    runBackgroundUpdateCheck();
  } else {
    if (btnUpdate) btnUpdate.style.display = 'none';
    if (updateBanner) updateBanner.style.display = 'none';
  }
};

ensureNativeUpdaterBooted();
window.setTimeout(ensureNativeUpdaterBooted, 220);

if (isDesktopApp() && btnQuitDesktop) {
  btnQuitDesktop.style.display = 'flex';
}
if (isMobileDevice && btnFullscreen) {
  btnFullscreen.style.display = 'none';
}

const syncMenuLabels = () => {
  const inO66 = !!game?.order66?.active;
  const inAssault = !!game?.assault?.active;
  const inPodrace = !!game?.podrace?.active;
  const isStarted = !!game?.started;
  menuOverlay.classList.toggle('titleScreen', !isStarted);
  btnResume.style.display = isStarted ? 'flex' : 'none';
  if (btnAssaultSwitchShip) {
    const canSwitch = inAssault && !game?.assault.getStatus().winner;
    btnAssaultSwitchShip.style.display = canSwitch ? 'flex' : 'none';
  }
  sandboxOnlyEls.forEach((el) => { el.style.display = (inO66 || inAssault || inPodrace) ? 'none' : ''; });

  const saved = Order66Mission.getSavedCheckpoint();
  if (saved && saved.cp > 0) {
    btnO66Continue.style.display = 'flex';
    o66CpLabel.textContent = `Act ${saved.act}`;
  } else {
    btnO66Continue.style.display = 'none';
  }

  const skateScheme = game
    ? ((game.skate as unknown as { controlScheme?: string }).controlScheme ?? 'skaterxl')
    : pendingOpts.skateScheme;
  if (btnSkateMode) {
    btnSkateMode.innerHTML = skateScheme === 'skate3'
      ? 'Skate Controls <span class="key">Skate 3</span>'
      : 'Skate Controls <span class="key">Skater XL</span>';
  }

  const gfxMode = game ? game.graphicsMode : pendingOpts.graphicsMode;
  if (btnGraphics) {
    const gLabel = gfxMode === 'performance' ? 'Performance' : gfxMode === 'quality' ? 'Quality' : 'Auto';
    btnGraphics.innerHTML = `Graphics <span class="key">${gLabel}</span>`;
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
    btnUpdate.innerHTML = `Check for Updates <span class="key">v${getInstalledVersion()}</span>`;
  }
};

syncMenuLabels();
selectMenu(0);

const resume = (g: Game) => {
  audio.init();
  hideLoadingScreen();
  gameCanvas.classList.add('activeScene');
  menuOverlay.style.display = 'none';
  galaxyFx.syncVisible();
  missionComplete.style.display = 'none';
  assaultResult.style.display = 'none';
  g.started = true;
  g.setPaused(false);
  if (!assaultShipPickerOpen && !g.input.isMobile && !g.input.usingGamepad && !g.input.pad.connected) {
    g.input.requestLock();
  }
};

const isRespawnShipAvail = (v: ShipVariant): boolean =>
  game?.assault?.active ? game.assault.isShipAvailable(v) : true;

const renderRespawnPicker = () => {
  rspShipCards.innerHTML = respawnShipOpts.map((o) => {
    const img = shipImageUrl(o.variant);
    const avail = isRespawnShipAvail(o.variant);
    const sub = avail ? o.role : 'Claimed (1 per match)';
    return `
    <button class="saCard ${respawnShipChoice === o.variant && avail ? 'sel' : ''} ${avail ? '' : 'claimed'}" data-rsp-ship="${o.variant}">
      <img class="saCardImg" src="${img}" alt="${o.name}" loading="eager" />
      <span class="saCardTitle">${o.name}</span>
      <span class="saCardSub">${sub}</span>
    </button>
  `;
  }).join('');
  rspShipCards.querySelectorAll<HTMLImageElement>('.saCardImg').forEach(bindImgFallback);
  const cur = respawnShipOpts.find((o) => o.variant === respawnShipChoice && isRespawnShipAvail(o.variant))
    ?? respawnShipOpts.find((o) => isRespawnShipAvail(o.variant))
    ?? respawnShipOpts[0];
  if (cur) {
    respawnShipChoice = cur.variant;
    setImgWithFallback(rspPreviewImg, shipImageUrl(cur.variant));
    rspShipStats.textContent = `${cur.name} / ${cur.role} / ${cur.stats}`;
  } else {
    rspShipStats.textContent = '';
  }
  rspShipCards.querySelectorAll<HTMLButtonElement>('[data-rsp-ship]').forEach((b) => {
    b.addEventListener('mouseenter', () => {
      const opt = respawnShipOpts.find((o) => o.variant === b.dataset.rspShip);
      if (opt) {
        const avail = isRespawnShipAvail(opt.variant);
        setImgWithFallback(rspPreviewImg, shipImageUrl(opt.variant));
        rspShipStats.textContent = avail
          ? `${opt.name} / ${opt.role} / ${opt.stats}`
          : `${opt.name} / Already claimed in this match (1 per match)`;
      }
    });
    b.addEventListener('mouseleave', () => {
      const sel = respawnShipOpts.find((o) => o.variant === respawnShipChoice) ?? respawnShipOpts[0];
      if (sel) {
        setImgWithFallback(rspPreviewImg, shipImageUrl(sel.variant));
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
};

const openRespawnPicker = (st: AssaultStatus) => {
  if (!game) return;
  respawnShipOpts = ASSAULT_SHIPS.filter((s) => s.era === st.era && s.faction === st.playerFaction);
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

const closeRespawnPicker = () => {
  assaultShipPickerOpen = false;
  assaultShipPicker.style.display = 'none';
};

const confirmRespawnDeploy = () => {
  if (!game || !assaultShipPickerOpen || !game.assault.active || !game.assault.awaitingShipSelect) return;
  closeRespawnPicker();
  selectedShip = respawnShipChoice;
  game.assault.deployRespawnShip(respawnShipChoice);
  if (!game.input.usingGamepad && !game.input.pad.connected && !game.input.isMobile) {
    game.input.requestLock();
  }
};

rspDeployBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  confirmRespawnDeploy();
});

const cycleAssaultCard = (dir: number) => {
  hoverPreview = null;
  if (assaultStep === 0) {
    const idx = Math.max(0, ASSAULT_ERAS.findIndex((e) => e.id === selectedEra));
    selectedEra = ASSAULT_ERAS[(idx + dir + ASSAULT_ERAS.length) % ASSAULT_ERAS.length].id;
    const opts = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === selectedFaction);
    if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
    renderAssaultEras();
  } else if (assaultStep === 1) {
    const idx = Math.max(0, ASSAULT_MAPS.findIndex((m) => m.id === selectedMap));
    selectedMap = ASSAULT_MAPS[(idx + dir + ASSAULT_MAPS.length) % ASSAULT_MAPS.length].id;
    renderAssaultMaps();
  } else if (assaultStep === 2) {
    selectedFaction = selectedFaction === 'alliance' ? 'empire' : 'alliance';
    const opts = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === selectedFaction);
    if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
    renderAssaultFactions();
  } else {
    const opts = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === selectedFaction);
    if (opts.length) {
      const idx = Math.max(0, opts.findIndex((o) => o.variant === selectedShip));
      selectedShip = opts[(idx + dir + opts.length) % opts.length].variant;
      renderAssaultShips();
    }
  }
  syncAssaultWizardChrome();
};

const handleMenuNav = (dir: number, confirm: boolean, cancel: boolean) => {
  if (currentView !== 'main') {
    if (currentView === 'assault') {
      if (cancel) {
        if (assaultStep > 0) setAssaultStep(assaultStep - 1);
        else setView('main');
        return;
      }
      if (dir !== 0) {
        cycleAssaultCard(dir);
        return;
      }
      if (confirm) {
        if (assaultStep < 3) setAssaultStep(assaultStep + 1);
        else launchAssault();
        return;
      }
      return;
    }
    if (cancel) { setView('main'); return; }
    if (dir !== 0) selectMenu(menuIdx + dir);
    if (confirm) runAction(visibleMenuBtns()[menuIdx]?.dataset.act || '');
    return;
  }
  if (cancel && game?.started) { resume(game); return; }
  if (dir !== 0) selectMenu(menuIdx + dir);
  if (confirm) runAction(visibleMenuBtns()[menuIdx]?.dataset.act || 'resume');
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
      loadingScreen.style.display = 'block';

      setProgress(4, 'Loading animated character (CC0 glTF)...');
      await loadAvatarAssets(assetUrl('assets/ual/AnimationLibrary_Godot_Standard.gltf'), (r) => {
        setProgress(4 + r * 14, 'Loading animated character (CC0 glTF)...');
      });

      setProgress(19, 'Loading Fate of the Galaxy PBR starfighters & capital fleet...');
      try {
        await loadFotgAssets(assetUrl('assets/fotg/'), (r) => {
          setProgress(19 + r * 11, 'Loading Fate of the Galaxy PBR starfighters & capital fleet...');
        });
      } catch (e) {
        console.warn('FotG asset fallback:', e);
      }

      setProgress(30, 'Loading GT3 Corvette C5.R (Speed Dreams)...');
      try {
        await loadV5RCarAssets(assetUrl('assets/v5r/'));
      } catch (e) {
        console.warn('V5R load fallback:', e);
      }

      const g = await Game.create(gameCanvas, (p, lbl) => {
        setProgress(32 + Math.round((p / 100) * 36), lbl);
      }, audio);
      (audio as unknown as { loadFotgSfx?: (base: string) => Promise<void> }).loadFotgSfx?.(assetUrl('assets/fotg/sfx/')).catch(() => {});

      // Apply any options configured in the menu prior to engine boot
      g.setGraphicsMode(pendingOpts.graphicsMode);
      g.invertFlightY = pendingOpts.invertFlightY;
      g.shipCamMode = pendingOpts.shipCamMode;
      g.input.touchControlsMode = pendingOpts.touchControlsMode;
      const sk = g.skate as unknown as { controlScheme?: string; toggleControlScheme?: () => void };
      if (pendingOpts.skateScheme === 'skate3' && sk.controlScheme !== 'skate3') {
        sk.toggleControlScheme?.();
      }

      g.onStartRequest = () => {
        runAction(visibleMenuBtns()[menuIdx]?.dataset.act || 'view:assault');
      };
      g.onMissionComplete = () => {
        g.input.exitLock();
        const mcSub = document.getElementById('mcSub');
        const mcTitle = document.getElementById('mcTitle');
        const mcDesc = document.getElementById('mcDesc');
        if (g.nonnah?.active) {
          const obj = g.nonnah.getObjective();
          if (mcSub) mcSub.textContent = 'Rogue Squadron / Mission 03: Chorax';
          if (mcTitle) mcTitle.textContent = obj.failed ? 'Mission Failed' : `Nonnah Escaped (${obj.medal ?? 'BRONZE'} Medal)`;
          if (mcDesc) {
            mcDesc.textContent = obj.failed
              ? 'The downed Lambda-class shuttle Nonnah was destroyed by Imperial AT-AT walkers and TIE Bombers before it could jump to hyperspace.'
              : `You located the downed Lambda shuttle Nonnah in the Chorax fog, defended it against Imperial walkers and TIE Bombers, and escorted its liftoff to hyperspace with ${obj.nonnahHullPct}% hull remaining and ${obj.kills} kills in ${Math.round(obj.elapsed)}s.`;
          }
          mcReplayBtn.textContent = obj.failed ? 'Retry Mission' : 'Replay Nonnah';
        } else {
          if (mcSub) mcSub.textContent = 'Order 66 / Mission Complete';
          if (mcTitle) mcTitle.textContent = 'Holocron Recovered';
          if (mcDesc) mcDesc.textContent = 'You escaped the Burning Jedi Temple, fought through the city, jungle, and orbital fleet battle, and recovered the Holocron on the Ice Moon.';
          mcReplayBtn.textContent = 'Replay Order 66';
        }
        missionComplete.style.display = 'flex';
      };
      g.onPodraceFinish = (pst) => {
        g.input.exitLock();
        const mcSub = document.getElementById('mcSub');
        const mcTitle = document.getElementById('mcTitle');
        const mcDesc = document.getElementById('mcDesc');
        const ord = pst.place === 1 ? '1st Place' : pst.place === 2 ? '2nd Place' : pst.place === 3 ? '3rd Place' : '4th Place';
        if (mcSub) mcSub.textContent = 'Tatooine / Boonta Eve Classic';
        if (mcTitle) {
          mcTitle.textContent = pst.place === 1 ? 'Boonta Eve Champion!' : `${ord} Finish`;
        }
        if (mcDesc) {
          const summary = pst.standings
            .map((r) => `${r.place}. ${r.name} (${r.finished ? g.podrace.formatTime(r.finishTime) : `${Math.round(r.progressPct)}%`})`)
            .join(' | ');
          mcDesc.textContent = `Official Boonta Eve circuit time: ${g.podrace.formatTime(pst.finishTime)}. Standings: ${summary}`;
        }
        mcReplayBtn.textContent = 'Race Again';
        missionComplete.style.display = 'flex';
      };
      g.onAssaultRespawnReady = (st: AssaultStatus) => {
        openRespawnPicker(st);
      };
      g.onAssaultRespawnNav = (dir, confirm) => {
        if (!assaultShipPickerOpen || respawnShipOpts.length === 0) return;
        const availOpts = respawnShipOpts.filter((o) => isRespawnShipAvail(o.variant));
        if (availOpts.length === 0) return;
        if (dir !== 0) {
          const idx = Math.max(0, availOpts.findIndex((o) => o.variant === respawnShipChoice));
          const next = (idx + dir + availOpts.length) % availOpts.length;
          respawnShipChoice = availOpts[next].variant;
          renderRespawnPicker();
        }
        if (confirm && isRespawnShipAvail(respawnShipChoice)) confirmRespawnDeploy();
      };
      g.onAssaultEnd = (st: AssaultStatus) => {
        closeRespawnPicker();
        g.input.exitLock();
        const won = st.winner === st.playerFaction;
        arTitle.textContent = won ? 'Victory' : 'Defeat';
        arTitle.style.color = won ? '#88e2ff' : '#ff6458';
        arSub.textContent = `Starship Assault / ${st.mapName}`;
        arAllScore.textContent = String(st.allianceTickets);
        arEmpScore.textContent = String(st.empireTickets);
        if (arAllLabel) arAllLabel.textContent = st.allianceName || 'Alliance';
        if (arEmpLabel) arEmpLabel.textContent = st.empireName || 'Empire';
        const winLabel = st.winner === 'alliance' ? (st.allianceName || 'Rebel Alliance') : (st.empireName || 'Galactic Empire');
        arStats.textContent = `${winLabel} wins the battle. Your score: ${st.playerKills} kills, ${st.playerDeaths} deaths.`;
        assaultResult.style.display = 'flex';
      };
      g.onPauseChange = (isPaused) => {
        const showMenu = !g.started || isPaused;
        if (isPaused) {
          setView('main');
          assaultShipPicker.style.display = 'none';
        } else if (assaultShipPickerOpen && g.assault?.active && g.assault.awaitingShipSelect) {
          assaultShipPicker.style.display = 'flex';
        }
        if (showMenu) {
          gameCanvas.classList.remove('activeScene');
        } else {
          gameCanvas.classList.add('activeScene');
        }
        menuOverlay.style.display = showMenu ? 'flex' : 'none';
        galaxyFx.syncVisible();
        if (isPaused) {
          if (isNativeInstallApp() && !latestUpdate?.available && performance.now() - lastUpdateCheckAt > 180_000) {
            runBackgroundUpdateCheck();
          }
          syncMenuLabels();
          selectMenu(0);
        }
      };
      g.onPauseNav = handleMenuNav;

      game = g;
      (window as unknown as { game: Game }).game = g;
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
) => {
  audio.init();
  menuOverlay.style.display = 'none';
  galaxyFx.syncVisible();
  missionComplete.style.display = 'none';
  assaultResult.style.display = 'none';
  assaultShipPickerOpen = false;
  assaultShipPicker.style.display = 'none';
  gameCanvas.classList.remove('activeScene');
  showLoadingScreen(title, sub);

  const g = await ensureGame();
  if (!g) return;

  try {
    g.setPaused(true);
    await g.prepareAndVerifyMission(() => setupLevel(g), setProgress);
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
    },
  );
};

const launchAssault = () => {
  const mapMeta = ASSAULT_MAPS.find((m) => m.id === selectedMap) ?? ASSAULT_MAPS[0];
  const eraMeta = ASSAULT_ERAS.find((e) => e.id === selectedEra) ?? ASSAULT_ERAS[0];
  setView('main');
  void launchWithBattlefrontZoom(
    selectedMap,
    (g) => {
      g.startStarshipAssault(selectedMap, selectedFaction, selectedShip, selectedEra);
    },
    mapMeta.name,
    `Starship Assault / ${eraMeta.name}`,
  );
};

saBackBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (assaultStep > 0) setAssaultStep(assaultStep - 1);
  else setView('main');
});
saLaunchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (assaultStep < 3) setAssaultStep(assaultStep + 1);
  else launchAssault();
});
document.querySelectorAll<HTMLButtonElement>('[data-back="1"]').forEach((b) => {
  b.addEventListener('click', (e) => { e.stopPropagation(); setView('main'); });
});

const runAction = (act: string) => {
  if (act === 'resume') { if (game) resume(game); return; }
  if (act === 'assaultSwitchShip') {
    if (game && game.assault.active) {
      menuOverlay.style.display = 'none';
      galaxyFx.syncVisible();
      gameCanvas.classList.add('activeScene');
      game.setPaused(false);
      game.assault.requestPlayerShipSwitch();
    }
    return;
  }
  if (act === 'view:assault') { setView('assault'); return; }
  if (act === 'view:options') { setView('options'); return; }
  if (act === 'view:debug') { setView('debug'); return; }
  if (act === 'level:podrace') {
    void launchWithBattlefrontZoom(
      'tatooine',
      (g) => g.startTatooinePodrace(),
      'Tatooine Podrace',
      'Boonta Eve Classic / 4 Podracers',
    );
    return;
  }
  if (act === 'level:nonnah') {
    void launchWithBattlefrontZoom(
      'nonnah',
      (g) => g.startNonnah(),
      'The Search for the Nonnah',
      'Rogue Squadron / Mission 03: Chorax',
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
        if (g.order66?.active || g.assault?.active || g.nonnah?.active || g.podrace?.active) g.returnToMeridianIsle();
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
          if (g.order66?.active || g.assault?.active || g.nonnah?.active || g.podrace?.active) g.returnToMeridianIsle();
          g.teleportTo(zone);
        },
        'Meridian Isle',
        `Fast Travel / ${zone.toUpperCase()}`,
      );
    }
    return;
  }
  if (act === 'skateMode') {
    if (game) {
      const sk = game.skate as unknown as { controlScheme?: string; toggleControlScheme?: () => void };
      sk.toggleControlScheme?.();
      pendingOpts.skateScheme = sk.controlScheme === 'skate3' ? 'skate3' : 'skaterxl';
    } else {
      pendingOpts.skateScheme = pendingOpts.skateScheme === 'skaterxl' ? 'skate3' : 'skaterxl';
    }
    syncMenuLabels();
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
      const label = next === 'performance' ? 'Performance (High FPS)' : next === 'quality' ? 'Quality (Bloom + Shadows)' : 'Auto (Adaptive FPS)';
      game.hud.toast(`Graphics: ${label}`, '#88dcff');
    } else {
      const cur = pendingOpts.graphicsMode;
      const next: GraphicsMode = cur === 'auto' ? 'performance' : cur === 'performance' ? 'quality' : 'auto';
      pendingOpts.graphicsMode = next;
      try { localStorage.setItem('eo42_gfx_mode', next); } catch {}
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
        game?.hud.toast(`Escape Order 42 v${info.currentVersion} is up to date`, '#70ffaa');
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
    game?.hud.toast(audio.musicMuted ? 'Music off' : 'Music on (Gustav Holst - The Planets)', '#88dcff');
    syncMenuLabels();
    return;
  }
  if (act === 'help') {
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
    void (async () => {
      showLoadingScreen('Meridian Isle', 'Fast-Travel Map');
      const g = await ensureGame();
      if (!g) return;
      await g.prepareAndVerifyMission(() => {}, setProgress);
      resume(g);
      g.hud.toggleMap();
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
    runAction(btn.dataset.act || 'resume');
  });
});

// Lightweight menu keyboard + gamepad navigation & menu music fade BEFORE `Game` is loaded
window.addEventListener('keydown', (e) => {
  if (game || loadingPromise || menuOverlay.style.display === 'none') return;
  if (e.code === 'ArrowDown' || e.code === 'ArrowRight' || e.code === 'KeyS' || e.code === 'KeyD') {
    e.preventDefault();
    audio.unlockMusic();
    handleMenuNav(1, false, false);
  } else if (e.code === 'ArrowUp' || e.code === 'ArrowLeft' || e.code === 'KeyW' || e.code === 'KeyA') {
    e.preventDefault();
    audio.unlockMusic();
    handleMenuNav(-1, false, false);
  } else if (e.code === 'Enter' || e.code === 'Space') {
    e.preventDefault();
    audio.unlockMusic();
    handleMenuNav(0, true, false);
  } else if (e.code === 'Escape') {
    e.preventDefault();
    audio.unlockMusic();
    handleMenuNav(0, false, true);
  }
});

let prePrevMs = performance.now();
let prePadCD = 0;
let prePadPrevA = false;
let prePadPrevB = false;
let prePadPrevUp = false;
let prePadPrevDown = false;
const preMenuTick = (now: number) => {
  if (game) return; // Game loop takes over music & menu nav once loaded
  const dt = Math.min(0.05, Math.max(0.001, (now - prePrevMs) / 1000));
  prePrevMs = now;
  audio.setMusic('menu');
  audio.updateMusic(dt);
  prePadCD = Math.max(0, prePadCD - dt);

  if (!loadingPromise && menuOverlay.style.display !== 'none' && navigator.getGamepads) {
    const pad = Array.from(navigator.getGamepads()).find(Boolean);
    if (pad) {
      const up = !!pad.buttons[12]?.pressed;
      const down = !!pad.buttons[13]?.pressed;
      const btnA = !!pad.buttons[0]?.pressed;
      const btnB = !!pad.buttons[1]?.pressed;
      const ly = pad.axes[1] ?? 0;
      let dir = 0;
      if (down && !prePadPrevDown) dir = 1;
      else if (up && !prePadPrevUp) dir = -1;
      else if (prePadCD <= 0 && Math.abs(ly) > 0.55) {
        dir = ly > 0 ? 1 : -1;
        prePadCD = 0.22;
      }
      const confirm = btnA && !prePadPrevA;
      const cancel = btnB && !prePadPrevB;
      prePadPrevUp = up;
      prePadPrevDown = down;
      prePadPrevA = btnA;
      prePadPrevB = btnB;
      if (dir !== 0 || confirm || cancel) {
        audio.unlockMusic();
        handleMenuNav(dir, confirm, cancel);
      }
    }
  }
  requestAnimationFrame(preMenuTick);
};
requestAnimationFrame(preMenuTick);

mcReplayBtn.addEventListener('click', () => {
  if (game?.podrace?.active) {
    void launchWithBattlefrontZoom(
      'tatooine',
      (g) => g.startTatooinePodrace(),
      'Tatooine Podrace',
      'Boonta Eve Classic / 4 Podracers',
    );
  } else if (game?.nonnah?.active) {
    void launchWithBattlefrontZoom(
      'nonnah',
      (g) => g.startNonnah(),
      'The Search for the Nonnah',
      'Rogue Squadron / Mission 03: Chorax',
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
mcReturnBtn.addEventListener('click', () => {
  void launchWithBattlefrontZoom(
    'meridian',
    (g) => g.returnToMeridianIsle(),
    'Meridian Isle',
    'Open World Sandbox',
  );
});
arReplayBtn.addEventListener('click', () => { launchAssault(); });
arChangeBtn.addEventListener('click', () => {
  assaultResult.style.display = 'none';
  game?.setPaused(true);
  gameCanvas.classList.remove('activeScene');
  menuOverlay.style.display = 'flex';
  setView('assault');
});
arMenuBtn.addEventListener('click', () => {
  assaultResult.style.display = 'none';
  if (game) {
    game.returnToMeridianIsle();
    game.started = false;
    game.setPaused(true);
  }
  gameCanvas.classList.remove('activeScene');
  menuOverlay.style.display = 'flex';
  setView('main');
  syncMenuLabels();
  selectMenu(0);
});

menuOverlay.addEventListener('click', (e) => {
  if (e.target === menuOverlay && game?.started) resume(game);
});

document.addEventListener('pointerlockchange', () => {
  if (!game) return;
  const locked = document.pointerLockElement != null;
  if (game.started && !locked && !assaultShipPickerOpen && !game.hud.showBig && !game.input.usingGamepad && !game.input.pad.connected && !game.input.isMobile) {
    game.setPaused(true);
  }
});
