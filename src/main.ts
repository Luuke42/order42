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
  } else {
    padNote.textContent = 'Gamepad, keyboard + mouse, and touch supported';
    padNote.style.color = 'rgba(186, 218, 255, 0.52)';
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
  let selectedEra: AssaultEra = 'gcw';
  let selectedMap: AssaultMapId = 'coruscant';
  let selectedFaction: AssaultFaction = 'alliance';
  let selectedShip: ShipVariant = 'starfighter';

  const renderAssaultShips = () => {
    const opts = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === selectedFaction);
    if (!opts.some((o) => o.variant === selectedShip) && opts.length) selectedShip = opts[0].variant;
    saShipCards.innerHTML = opts.map((o) => `
      <button class="saCard ${o.variant === selectedShip ? 'active' : ''}" data-ship="${o.variant}">
        <div class="saCardTitle">${o.name}</div>
        <div class="saCardSub">${o.role}</div>
      </button>
    `).join('');
    saShipCards.querySelectorAll<HTMLButtonElement>('[data-ship]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        selectedShip = b.dataset.ship as ShipVariant;
        renderAssaultShips();
      });
    });
  };

  const renderAssaultFactions = () => {
    const eraMeta = ASSAULT_ERAS.find((e) => e.id === selectedEra) ?? ASSAULT_ERAS[0];
    const allShips = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === 'alliance').map((s) => s.name).join(' / ');
    const empShips = ASSAULT_SHIPS.filter((s) => s.era === selectedEra && s.faction === 'empire').map((s) => s.name).join(' / ');
    saFactionCards.innerHTML = `
      <button class="saCard ${selectedFaction === 'alliance' ? 'active' : ''}" data-faction="alliance">
        <div class="saCardTitle">${eraMeta.allianceName}</div>
        <div class="saCardSub">${allShips}</div>
      </button>
      <button class="saCard ${selectedFaction === 'empire' ? 'active' : ''}" data-faction="empire">
        <div class="saCardTitle">${eraMeta.empireName}</div>
        <div class="saCardSub">${empShips}</div>
      </button>
    `;
    saFactionCards.querySelectorAll<HTMLButtonElement>('[data-faction]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        selectedFaction = b.dataset.faction as AssaultFaction;
        renderAssaultFactions();
        renderAssaultShips();
      });
    });
  };

  const renderAssaultEras = () => {
    saEraCards.innerHTML = ASSAULT_ERAS.map((e) => `
      <button class="saCard ${e.id === selectedEra ? 'active' : ''}" data-era="${e.id}">
        <div class="saCardTitle">${e.name}</div>
        <div class="saCardSub">${e.subtitle}</div>
      </button>
    `).join('');
    saEraCards.querySelectorAll<HTMLButtonElement>('[data-era]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        selectedEra = b.dataset.era as AssaultEra;
        renderAssaultEras();
        renderAssaultFactions();
        renderAssaultShips();
      });
    });
  };

  const focusForMenuAct = (act?: string): GalaxyFocusId => {
    if (act === 'view:assault') return 'assault';
    if (act === 'level:o66_new' || act === 'level:o66_continue') return 'order66';
    if (act === 'level:meridian') return 'meridian';
    return 'none';
  };

  let hoveredAssaultMap: AssaultMapId | null = null;
  const updateAssaultPlanetPreview = () => {
    const activeMap = hoveredAssaultMap ?? selectedMap;
    const mapMeta = ASSAULT_MAPS.find((m) => m.id === activeMap);
    const imgUrl = PLANET_IMAGES[activeMap];
    if (currentView === 'assault') {
      galaxyFx.setFocus(activeMap);
    }
    if (currentView === 'assault' && imgUrl && mapMeta) {
      if (saPlanetImg.getAttribute('src') !== imgUrl) saPlanetImg.src = imgUrl;
      saPlanetTitle.textContent = mapMeta.name;
      saPlanetSub.textContent = mapMeta.subtitle;
      saPlanetStage.style.display = 'block';
    } else {
      saPlanetStage.style.display = 'none';
    }
  };

  const renderAssaultMaps = () => {
    saMapCards.innerHTML = ASSAULT_MAPS.map((m) => {
      const thumb = PLANET_IMAGES[m.id];
      const style = thumb
        ? ` style="background-image:linear-gradient(90deg, rgba(6, 12, 22, 0.86) 0%, rgba(6, 12, 22, 0.56) 62%, rgba(6, 12, 22, 0.24) 100%), url('${thumb}')"`
        : '';
      return `
      <button class="saCard ${m.id === selectedMap ? 'active' : ''} ${thumb ? 'hasThumb' : ''}" data-map="${m.id}"${style}>
        <div class="saCardTitle">${m.name}</div>
        <div class="saCardSub">${m.subtitle}</div>
      </button>
    `;
    }).join('');
    saMapCards.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((b) => {
      b.addEventListener('mouseenter', () => {
        hoveredAssaultMap = b.dataset.map as AssaultMapId;
        updateAssaultPlanetPreview();
      });
      b.addEventListener('mouseleave', () => {
        hoveredAssaultMap = null;
        updateAssaultPlanetPreview();
      });
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        selectedMap = b.dataset.map as AssaultMapId;
        hoveredAssaultMap = null;
        renderAssaultMaps();
        updateAssaultPlanetPreview();
      });
    });
    updateAssaultPlanetPreview();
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
    hoveredAssaultMap = null;
    menuBody.style.display = v === 'main' ? 'block' : 'none';
    assaultSetup.style.display = v === 'assault' ? 'block' : 'none';
    optionsView.style.display = v === 'options' ? 'block' : 'none';
    debugView.style.display = v === 'debug' ? 'block' : 'none';
    menuOverlay.classList.add('galaxyBg');
    if (v === 'assault') {
      renderAssaultEras();
      renderAssaultMaps();
      renderAssaultFactions();
      renderAssaultShips();
    } else {
      updateAssaultPlanetPreview();
      if (v !== 'main') galaxyFx.setFocus('none');
    }
    selectMenu(0);
    galaxyFx.syncVisible();
  };

  const resume = () => {
    game.audio.init();
    if (!game.input.isMobile && !game.input.usingGamepad && !game.input.pad.connected) {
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

  saBackBtn.addEventListener('click', (e) => { e.stopPropagation(); setView('main'); });
  saLaunchBtn.addEventListener('click', (e) => { e.stopPropagation(); launchAssault(); });
  document.querySelectorAll<HTMLButtonElement>('[data-back="1"]').forEach((b) => {
    b.addEventListener('click', (e) => { e.stopPropagation(); setView('main'); });
  });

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
    if (btnFlightY) {
      btnFlightY.innerHTML = game.invertFlightY
        ? 'Flight Pitch <span class="key">Inverted</span>'
        : 'Flight Pitch <span class="key">Normal</span>';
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
        if (game.order66?.active || game.assault?.active) game.returnToMeridianIsle();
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
    if (act === 'flightY') {
      game.invertFlightY = !game.invertFlightY;
      game.hud.toast(game.invertFlightY ? 'Flight pitch: Inverted' : 'Flight pitch: Normal', '#88dcff');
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
    missionComplete.style.display = 'flex';
  };
  game.onAssaultEnd = (st: AssaultStatus) => {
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
    if (isPaused) setView('main');
    menuOverlay.style.display = !game.started || isPaused ? 'flex' : 'none';
    galaxyFx.syncVisible();
    if (isPaused) { syncMenuLabels(); selectMenu(0); }
  };
  game.onPauseNav = (dir, confirm, cancel) => {
    if (currentView !== 'main') {
      if (cancel) { setView('main'); return; }
      if (currentView === 'assault') {
        if (confirm) launchAssault();
        return;
      }
      if (dir !== 0) selectMenu(menuIdx + dir);
      if (confirm) runAction(visibleMenuBtns()[menuIdx]?.dataset.act || '');
      return;
    }
    if (cancel && game.started) { resume(); return; }
    if (dir !== 0) selectMenu(menuIdx + dir);
    if (confirm) runAction(visibleMenuBtns()[menuIdx]?.dataset.act || 'resume');
  };

  mcReplayBtn.addEventListener('click', () => {
    launchWithBattlefrontZoom('order66', () => game.startOrder66Mission(false));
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
    if (game.started && !locked && !game.hud.showBig && !game.input.usingGamepad && !game.input.pad.connected && !game.input.isMobile) {
      game.setPaused(true);
    }
  });
})();
