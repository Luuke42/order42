import { Game, SpawnKind, TeleportZone } from './game';
import { loadAvatarAssets } from './entities/avatar';
import { loadV5RCarAssets } from './entities/v5rCarMesh';
import { loadFotgAssets } from './entities/fotgModels';
import { Order66Mission } from './missions/order66';
import { ASSAULT_ERAS, ASSAULT_MAPS, ASSAULT_SHIPS, AssaultEra, AssaultFaction, AssaultMapId, AssaultStatus } from './modes/starshipAssault';
import type { ShipVariant } from './vehicles/ship';
import { BattlefrontDestId, BattlefrontLoader, PLANET_IMAGES } from './ui/battlefrontLoader';
import { GalaxyFocusId, GalaxyHighlighter } from './ui/galaxyHighlight';
import { checkForUpdates, getInstalledVersion, triggerUpdateInstall, UpdateInfo } from './core/updater';

(window as unknown as { __MERIDIAN_BOOTED__?: boolean }).__MERIDIAN_BOOTED__ = true;

const status = document.getElementById('loading')!;
const progWrap = document.getElementById('progressWrap')!;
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
const rspShipCards = document.getElementById('rspShipCards')!;
const rspShipStats = document.getElementById('rspShipStats')!;
const rspDeployBtn = document.getElementById('rspDeployBtn') as HTMLButtonElement;

const btnResume = document.getElementById('btnResume') as HTMLButtonElement;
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

(async () => {
  let game: Game;
  try {
    const assetBase = (window as unknown as { __ASSET_BASE__?: string }).__ASSET_BASE__ ?? '';
    setProgress(4, 'Loading animated character (CC0 glTF)...');
    await loadAvatarAssets(`${assetBase}assets/ual/AnimationLibrary_Godot_Standard.gltf`, (r) => {
      setProgress(4 + r * 14, 'Loading animated character (CC0 glTF)...');
    });
    setProgress(19, 'Loading Fate of the Galaxy PBR starfighters & capital fleet...');
    try {
      await loadFotgAssets(`${assetBase}assets/fotg/`, (r) => {
        setProgress(19 + r * 11, 'Loading Fate of the Galaxy PBR starfighters & capital fleet...');
      });
    } catch (e) { console.warn('FotG asset fallback:', e); }
    setProgress(30, 'Loading GT3 Corvette C5.R (Speed Dreams)...');
    try { await loadV5RCarAssets(`${assetBase}assets/v5r/`); } catch (e) { console.warn('V5R load fallback:', e); }
    game = await Game.create(document.getElementById('game') as HTMLCanvasElement, setProgress);
    // Pre-fetch Fate of the Galaxy real Star Wars weapon, starship & explosion audio in background
    (game.audio as unknown as { loadFotgSfx?: (base: string) => Promise<void> }).loadFotgSfx?.(`${assetBase}assets/fotg/sfx/`).catch(() => {});
    // Configure Gustav Holst's The Planets public-domain orchestral soundtrack base path
    game.audio.setMusicBaseUrl(`${assetBase}assets/music/`);
    const unlockOnce = () => {
      game.audio.unlockMusic();
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce, { passive: true });
    window.addEventListener('touchstart', unlockOnce, { passive: true });
  } catch (err) {
    status.textContent = 'Failed to load: ' + ((err as Error)?.message ?? String(err));
    status.style.color = '#ff7878';
    progFill.style.background = '#ff5050';
    console.error(err);
    return;
  }

  const bfLoader = new BattlefrontLoader();
  (window as unknown as { game: Game; bfLoader: BattlefrontLoader }).game = game;
  (window as unknown as { bfLoader: BattlefrontLoader }).bfLoader = bfLoader;
  game.start();
  progWrap.style.display = 'none';
  menuBody.style.display = 'block';

  type MenuView = 'main' | 'assault' | 'options' | 'debug';
  let currentView: MenuView = 'main';
  let assaultStep = 0; // 0: Era -> 1: Planet -> 2: Faction -> 3: Starfighter
  let selectedEra: AssaultEra = 'clone_wars';
  let selectedMap: AssaultMapId = 'coruscant';
  let selectedFaction: AssaultFaction = 'alliance';
  let selectedShip: ShipVariant = 'arc170';

  const ERA_IMAGES: Record<AssaultEra, string> = {
    gcw: './assets/maps/era_gcw.jpg',
    clone_wars: './assets/maps/era_clone_wars.jpg',
  };
  const FACTION_IMAGES: Record<string, string> = {
    'gcw:alliance': './assets/cards/faction_rebel.jpg',
    'gcw:empire': './assets/cards/faction_empire.jpg',
    'clone_wars:alliance': './assets/cards/faction_republic.jpg',
    'clone_wars:empire': './assets/cards/faction_separatist.jpg',
  };
  const shipImageUrl = (variant: string): string => `./assets/cards/ship_${variant}.jpg`;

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
      img = ERA_IMAGES[e.id];
      title = e.name;
      sub = e.subtitle;
      focus = 'assault';
    } else if (assaultStep === 1) {
      const m = ASSAULT_MAPS.find((x) => x.id === selectedMap) ?? ASSAULT_MAPS[0];
      img = PLANET_IMAGES[m.id] ?? '';
      title = m.name;
      sub = m.subtitle;
      focus = m.id;
    } else if (assaultStep === 2) {
      const e = ASSAULT_ERAS.find((x) => x.id === selectedEra) ?? ASSAULT_ERAS[0];
      const ships = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === selectedFaction).map((s) => s.name).join(' / ');
      img = FACTION_IMAGES[`${selectedEra}:${selectedFaction}`] ?? '';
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

    galaxyFx.setFocus(focus);
    if (img) {
      if (saPlanetImg.getAttribute('src') !== img) saPlanetImg.src = img;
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

  const renderAssaultShips = () => {
    const opts = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === selectedFaction);
    if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
    saShipCards.innerHTML = opts.map((o) => `
      <button class="saCard ${o.variant === selectedShip ? 'active' : ''}" data-ship="${o.variant}" style="background-image:url('${shipImageUrl(o.variant)}')">
        <div class="saCardTitle">${o.name}</div>
        <div class="saCardSub">${o.role}</div>
      </button>
    `).join('');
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
        if (selectedShip === v && assaultStep === 3) {
          launchAssault();
          return;
        }
        selectedShip = v;
        hoverPreview = null;
        renderAssaultShips();
        syncAssaultWizardChrome();
      });
    });
  };

  const renderAssaultFactions = () => {
    const eraMeta = ASSAULT_ERAS.find((e) => e.id === selectedEra) ?? ASSAULT_ERAS[0];
    const allShips = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === 'alliance').map((s) => s.name).join(' / ');
    const empShips = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === 'empire').map((s) => s.name).join(' / ');
    const allImg = FACTION_IMAGES[`${selectedEra}:alliance`];
    const empImg = FACTION_IMAGES[`${selectedEra}:empire`];
    saFactionCards.innerHTML = `
      <button class="saCard ${selectedFaction === 'alliance' ? 'active' : ''}" data-faction="alliance" style="background-image:url('${allImg}')">
        <div class="saCardTitle">${eraMeta.allianceName}</div>
        <div class="saCardSub">${allShips}</div>
      </button>
      <button class="saCard ${selectedFaction === 'empire' ? 'active' : ''}" data-faction="empire" style="background-image:url('${empImg}')">
        <div class="saCardTitle">${eraMeta.empireName}</div>
        <div class="saCardSub">${empShips}</div>
      </button>
    `;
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

  const renderAssaultEras = () => {
    saEraCards.innerHTML = ASSAULT_ERAS.map((e) => `
      <button class="saCard ${e.id === selectedEra ? 'active' : ''}" data-era="${e.id}" style="background-image:url('${ERA_IMAGES[e.id]}')">
        <div class="saCardTitle">${e.name}</div>
        <div class="saCardSub">${e.subtitle}</div>
      </button>
    `).join('');
    saEraCards.querySelectorAll<HTMLButtonElement>('[data-era]').forEach((b) => {
      const era = ASSAULT_ERAS.find((x) => x.id === b.dataset.era)!;
      b.addEventListener('mouseenter', () => {
        hoverPreview = { img: ERA_IMAGES[era.id], title: era.name, sub: era.subtitle, focus: 'assault' };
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

  const focusForMenuAct = (act?: string): GalaxyFocusId => {
    if (act === 'view:assault') return 'assault';
    if (act === 'level:o66_new' || act === 'level:o66_continue') return 'order66';
    if (act === 'level:meridian') return 'meridian';
    return 'none';
  };

  const renderAssaultMaps = () => {
    saMapCards.innerHTML = ASSAULT_MAPS.map((m) => {
      const thumb = PLANET_IMAGES[m.id] ?? '';
      return `
      <button class="saCard ${m.id === selectedMap ? 'active' : ''}" data-map="${m.id}" style="background-image:url('${thumb}')">
        <div class="saCardTitle">${m.name}</div>
        <div class="saCardSub">${m.subtitle}</div>
      </button>
    `;
    }).join('');
    saMapCards.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((b) => {
      const map = ASSAULT_MAPS.find((m) => m.id === b.dataset.map)!;
      b.addEventListener('mouseenter', () => {
        hoverPreview = { img: PLANET_IMAGES[map.id] ?? '', title: map.name, sub: map.subtitle, focus: map.id };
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
    return Array.from(box.querySelectorAll<HTMLButtonElement>('.menuBtn')).filter((b) => b.style.display !== 'none');
  };

  let menuIdx = 0;
  const selectMenu = (idx: number) => {
    const vis = visibleMenuBtns();
    if (!vis.length) return;
    menuIdx = ((idx % vis.length) + vis.length) % vis.length;
    allMenuBtns.forEach((b) => b.classList.remove('sel'));
    const cur = vis[menuIdx];
    cur?.classList.add('sel');
    cur?.scrollIntoView({ block: 'nearest' });
    if (currentView === 'main') {
      galaxyFx.setFocus(focusForMenuAct(cur?.dataset.act));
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
      if (v !== 'main') galaxyFx.setFocus('none');
    }
    selectMenu(0);
    galaxyFx.syncVisible();
  };

  const resume = () => {
    game.audio.init();
    if (!assaultShipPickerOpen && !game.input.isMobile && !game.input.usingGamepad && !game.input.pad.connected) {
      game.input.requestLock();
    }
    menuOverlay.style.display = 'none';
    galaxyFx.syncVisible();
    missionComplete.style.display = 'none';
    assaultResult.style.display = 'none';
    game.started = true;
    game.setPaused(false);
  };

  /** Play authentic 2005 Battlefront Galaxy -> Planet -> Location zoom & beeps while loading a level! */
  const launchWithBattlefrontZoom = (dest: BattlefrontDestId, setupLevel: () => void) => {
    game.audio.init();
    menuOverlay.style.display = 'none';
    galaxyFx.syncVisible();
    missionComplete.style.display = 'none';
    assaultResult.style.display = 'none';
    assaultShipPickerOpen = false;
    assaultShipPicker.style.display = 'none';
    game.setPaused(true);
    bfLoader.play(
      dest,
      game.audio,
      () => {
        setupLevel();
      },
      () => {
        resume();
      },
    );
  };

  const launchAssault = () => {
    setView('main');
    launchWithBattlefrontZoom(selectedMap, () => {
      game.startStarshipAssault(selectedMap, selectedFaction, selectedShip, selectedEra);
    });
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

  const btnGraphics = document.getElementById('btnGraphics');
  const btnSkateMode = document.getElementById('btnSkateMode');
  const btnFlightY = document.getElementById('btnFlightY');
  const btnTouchCtrl = document.getElementById('btnTouchCtrl');
  const btnMute = document.getElementById('btnMute');
  const btnUpdate = document.getElementById('btnUpdate');
  const updateBanner = document.getElementById('updateBanner');
  const updateText = document.getElementById('updateText');
  const updateInstallBtn = document.getElementById('updateInstallBtn');
  let latestUpdate: UpdateInfo | null = null;

  const showUpdatePrompt = (info: UpdateInfo) => {
    latestUpdate = info;
    if (info.available && updateBanner && updateText) {
      updateText.textContent = `v${info.latestVersion} available`;
      updateBanner.style.display = 'flex';
      if (btnUpdate) btnUpdate.innerHTML = `Install v${info.latestVersion} <span class="key">New</span>`;
      game.hud.toast(`Update v${info.latestVersion} available in Menu`, '#88dcff');
    }
  };
  updateInstallBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (latestUpdate) triggerUpdateInstall(latestUpdate);
  });
  checkForUpdates().then(showUpdatePrompt).catch(() => {});

  const syncMenuLabels = () => {
    const inO66 = !!game.order66?.active;
    const inAssault = !!game.assault?.active;
    menuOverlay.classList.toggle('titleScreen', !game.started);
    btnResume.style.display = game.started ? 'flex' : 'none';
    sandboxOnlyEls.forEach((el) => { el.style.display = (inO66 || inAssault) ? 'none' : ''; });

    const saved = Order66Mission.getSavedCheckpoint();
    if (saved && saved.cp > 0) {
      btnO66Continue.style.display = 'flex';
      o66CpLabel.textContent = `Act ${saved.act}`;
    } else {
      btnO66Continue.style.display = 'none';
    }

    const isOne = (game.skate as unknown as { controlScheme?: string }).controlScheme === 'skate3';
    if (btnSkateMode) {
      btnSkateMode.innerHTML = isOne
        ? 'Skate Controls <span class="key">Skate 3</span>'
        : 'Skate Controls <span class="key">Skater XL</span>';
    }
    if (btnGraphics) {
      const gLabel = game.graphicsMode === 'performance' ? 'Performance' : game.graphicsMode === 'quality' ? 'Quality' : 'Auto';
      btnGraphics.innerHTML = `Graphics <span class="key">${gLabel}</span>`;
    }
    if (btnFlightY) {
      btnFlightY.innerHTML = game.invertFlightY
        ? 'Flight Pitch <span class="key">Inverted</span>'
        : 'Flight Pitch <span class="key">Normal</span>';
    }
    const btnCockpitCam = document.getElementById('btnCockpitCam');
    if (btnCockpitCam) {
      btnCockpitCam.innerHTML = game.cockpitView
        ? 'Starship View <span class="key">Cockpit</span>'
        : 'Starship View <span class="key">Third-Person</span>';
    }
    if (btnTouchCtrl) {
      const m = game.input.touchControlsMode;
      btnTouchCtrl.innerHTML = `Touch Controls <span class="key">${m === 'on' ? 'On' : m === 'off' ? 'Off' : 'Auto'}</span>`;
    }
    if (btnMute) {
      btnMute.innerHTML = game.audio.muted
        ? 'Audio <span class="key">Muted</span>'
        : 'Audio <span class="key">On</span>';
    }
    const btnMusic = document.getElementById('btnMusic');
    if (btnMusic) {
      btnMusic.innerHTML = game.audio.musicMuted
        ? 'Music <span class="key">Off</span>'
        : 'Music <span class="key">On</span>';
    }
    if (btnUpdate && !latestUpdate?.available) {
      btnUpdate.innerHTML = `Check for Updates <span class="key">v${getInstalledVersion()}</span>`;
    }
  };

  syncMenuLabels();
  selectMenu(0);

  const runAction = (act: string) => {
    if (act === 'resume') { resume(); return; }
    if (act === 'view:assault') { setView('assault'); return; }
    if (act === 'view:options') { setView('options'); return; }
    if (act === 'view:debug') { setView('debug'); return; }
    if (act === 'level:nonnah') {
      launchWithBattlefrontZoom('scarif', () => game.startNonnah());
      return;
    }
    if (act === 'level:o66_continue') {
      launchWithBattlefrontZoom('order66', () => game.startOrder66Mission(true));
      return;
    }
    if (act === 'level:o66_new') {
      launchWithBattlefrontZoom('order66', () => game.startOrder66Mission(false));
      return;
    }
    if (act === 'level:meridian') {
      launchWithBattlefrontZoom('meridian', () => {
        if (game.order66?.active || game.assault?.active || game.nonnah?.active) game.returnToMeridianIsle();
      });
      return;
    }
    if (act.startsWith('spawn:')) {
      if (!game.started) game.started = true;
      game.spawnNear(act.slice(6) as SpawnKind);
      resume();
      return;
    }
    if (act.startsWith('tp:')) {
      if (!game.started) game.started = true;
      const zone = act.slice(3) as TeleportZone;
      if (zone === 'space') {
        launchWithBattlefrontZoom('coruscant', () => game.teleportTo('space'));
      } else {
        game.teleportTo(zone);
        resume();
      }
      return;
    }
    if (act === 'skateMode') {
      const sk = game.skate as unknown as { toggleControlScheme?: () => void };
      sk.toggleControlScheme?.();
      syncMenuLabels();
      return;
    }
    if (act === 'graphics') {
      const next = game.cycleGraphicsMode();
      const label = next === 'performance' ? 'Performance (High FPS)' : next === 'quality' ? 'Quality (Bloom + Shadows)' : 'Auto (Adaptive FPS)';
      game.hud.toast(`Graphics: ${label}`, '#88dcff');
      syncMenuLabels();
      return;
    }
    if (act === 'flightY') {
      game.invertFlightY = !game.invertFlightY;
      game.hud.toast(game.invertFlightY ? 'Flight pitch: Inverted' : 'Flight pitch: Normal', '#88dcff');
      syncMenuLabels();
      return;
    }
    if (act === 'cockpitCam') {
      game.cockpitView = !game.cockpitView;
      game.hud.toast(game.cockpitView ? 'Starship view: Cockpit (C / R3)' : 'Starship view: Third-Person (C / R3)', '#88dcff');
      syncMenuLabels();
      return;
    }
    if (act === 'touchCtrl') {
      const cur = game.input.touchControlsMode;
      game.input.touchControlsMode = cur === 'auto' ? 'on' : cur === 'on' ? 'off' : 'auto';
      game.hud.toast(`Touch controls: ${game.input.touchControlsMode.toUpperCase()}`, '#88dcff');
      syncMenuLabels();
      return;
    }
    if (act === 'checkUpdate') {
      if (latestUpdate?.available) {
        triggerUpdateInstall(latestUpdate);
        return;
      }
      if (btnUpdate) btnUpdate.innerHTML = 'Checking releases... <span class="key">...</span>';
      checkForUpdates().then((info) => {
        showUpdatePrompt(info);
        if (!info.available) {
          game.hud.toast(`Escape Order 42 v${info.currentVersion} is up to date`, '#70ffaa');
          syncMenuLabels();
        }
      });
      return;
    }
    if (act === 'mute') {
      game.audio.setMuted(!game.audio.muted);
      syncMenuLabels();
      return;
    }
    if (act === 'music') {
      game.audio.setMusicMuted(!game.audio.musicMuted);
      game.hud.toast(game.audio.musicMuted ? 'Music off' : 'Music on (Gustav Holst - The Planets)', '#88dcff');
      syncMenuLabels();
      return;
    }
    if (act === 'help') { resume(); game.hud.toggleHelp(true); return; }
    if (act === 'map') { resume(); game.hud.toggleMap(); return; }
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

  game.onStartRequest = () => {
    runAction(visibleMenuBtns()[menuIdx]?.dataset.act || 'view:assault');
  };
  game.onMissionComplete = () => {
    game.input.exitLock();
    const mcSub = document.getElementById('mcSub');
    const mcTitle = document.getElementById('mcTitle');
    const mcDesc = document.getElementById('mcDesc');
    if (game.nonnah?.active) {
      const obj = game.nonnah.getObjective();
      if (mcSub) mcSub.textContent = 'Rogue Squadron / Mission 02: Barkhesh';
      if (mcTitle) mcTitle.textContent = obj.failed ? 'Mission Failed' : `Nonnah Extracted (${obj.medal ?? 'BRONZE'} Medal)`;
      if (mcDesc) {
        mcDesc.textContent = obj.failed
          ? 'The Rebel convoy from the downed CR90 Nonnah was destroyed by Imperial forces. Launch again to defend the canyon.'
          : `You located the downed CR90 Nonnah and escorted ${obj.convoyAlive}/${obj.convoyTotal} convoy hover-transports safely to the GR-75 extraction pad with ${obj.kills} Imperial kills in ${Math.round(obj.elapsed)}s.`;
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
  let assaultShipPickerOpen = false;
  let respawnShipChoice: ShipVariant = 'starfighter';
  let respawnShipOpts: typeof ASSAULT_SHIPS = [];

  const renderRespawnPicker = () => {
    rspShipCards.innerHTML = respawnShipOpts.map((o) => `
      <button class="saCard ${respawnShipChoice === o.variant ? 'sel' : ''}" data-rsp-ship="${o.variant}" style="background-image:url('${shipImageUrl(o.variant)}')">
        <span class="saCardTitle">${o.name}</span>
        <span class="saCardSub">${o.role}</span>
      </button>
    `).join('');
    const cur = respawnShipOpts.find((o) => o.variant === respawnShipChoice) ?? respawnShipOpts[0];
    rspShipStats.textContent = cur ? `${cur.name} / ${cur.stats}` : '';
    rspShipCards.querySelectorAll<HTMLButtonElement>('[data-rsp-ship]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const v = b.dataset.rspShip as ShipVariant;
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
    respawnShipOpts = ASSAULT_SHIPS.filter((s) => s.era === st.era && s.faction === st.playerFaction);
    const currentVar = game.assault.playerVariant;
    respawnShipChoice = respawnShipOpts.some((s) => s.variant === currentVar)
      ? currentVar
      : (respawnShipOpts[0]?.variant ?? 'starfighter');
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
    if (!assaultShipPickerOpen || !game.assault.active || !game.assault.awaitingShipSelect) return;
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

  game.onAssaultRespawnReady = (st: AssaultStatus) => {
    openRespawnPicker(st);
  };
  game.onAssaultRespawnNav = (dir, confirm) => {
    if (!assaultShipPickerOpen || respawnShipOpts.length === 0) return;
    if (dir !== 0) {
      const idx = Math.max(0, respawnShipOpts.findIndex((o) => o.variant === respawnShipChoice));
      const next = (idx + dir + respawnShipOpts.length) % respawnShipOpts.length;
      respawnShipChoice = respawnShipOpts[next].variant;
      renderRespawnPicker();
    }
    if (confirm) confirmRespawnDeploy();
  };

  game.onAssaultEnd = (st: AssaultStatus) => {
    closeRespawnPicker();
    game.input.exitLock();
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
  game.onPauseChange = (isPaused) => {
    if (isPaused) {
      setView('main');
      assaultShipPicker.style.display = 'none';
    } else if (assaultShipPickerOpen && game.assault?.active && game.assault.awaitingShipSelect) {
      assaultShipPicker.style.display = 'flex';
    }
    menuOverlay.style.display = !game.started || isPaused ? 'flex' : 'none';
    galaxyFx.syncVisible();
    if (isPaused) { syncMenuLabels(); selectMenu(0); }
  };
  game.onPauseNav = (dir, confirm, cancel) => {
    if (currentView !== 'main') {
      if (currentView === 'assault') {
        if (cancel) {
          if (assaultStep > 0) setAssaultStep(assaultStep - 1);
          else setView('main');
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
    if (cancel && game.started) { resume(); return; }
    if (dir !== 0) selectMenu(menuIdx + dir);
    if (confirm) runAction(visibleMenuBtns()[menuIdx]?.dataset.act || 'resume');
  };

  mcReplayBtn.addEventListener('click', () => {
    if (game.nonnah?.active) {
      launchWithBattlefrontZoom('scarif', () => game.startNonnah());
    } else {
      launchWithBattlefrontZoom('order66', () => game.startOrder66Mission(false));
    }
  });
  mcReturnBtn.addEventListener('click', () => {
    launchWithBattlefrontZoom('meridian', () => game.returnToMeridianIsle());
  });
  arReplayBtn.addEventListener('click', () => { launchAssault(); });
  arChangeBtn.addEventListener('click', () => {
    assaultResult.style.display = 'none';
    game.setPaused(true);
    menuOverlay.style.display = 'flex';
    setView('assault');
  });
  arMenuBtn.addEventListener('click', () => {
    assaultResult.style.display = 'none';
    game.returnToMeridianIsle();
    game.started = false;
    game.setPaused(true);
    menuOverlay.style.display = 'flex';
    setView('main');
    syncMenuLabels();
    selectMenu(0);
  });

  menuOverlay.addEventListener('click', (e) => {
    if (e.target === menuOverlay && game.started) resume();
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement != null;
    if (game.started && !locked && !assaultShipPickerOpen && !game.hud.showBig && !game.input.usingGamepad && !game.input.pad.connected && !game.input.isMobile) {
      game.setPaused(true);
    }
  });
})();
