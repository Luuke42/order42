import { Game, SpawnKind, TeleportZone } from './game';
import { loadAvatarAssets } from './entities/avatar';
import { loadV5RCarAssets } from './entities/v5rCarMesh';
import { loadFotgAssets } from './entities/fotgModels';
import { Order66Mission } from './missions/order66';
import { ASSAULT_MAPS, ASSAULT_SHIPS, AssaultFaction, AssaultMapId, AssaultStatus } from './modes/starshipAssault';
import type { ShipVariant } from './vehicles/ship';
import { checkForUpdates, getInstalledVersion, triggerUpdateInstall, UpdateInfo } from './core/updater';

(window as unknown as { __MERIDIAN_BOOTED__?: boolean }).__MERIDIAN_BOOTED__ = true;

const status = document.getElementById('loading')!;
const progWrap = document.getElementById('progressWrap')!;
const progFill = document.getElementById('progressFill')!;
const progPct = document.getElementById('progressPct')!;
const versionBadge = document.getElementById('versionBadge');
if (versionBadge) versionBadge.textContent = `v${getInstalledVersion()}`;
const menuOverlay = document.getElementById('menuOverlay')!;
const menuBody = document.getElementById('menuBody')!;
const assaultSetup = document.getElementById('assaultSetup')!;
const saMapCards = document.getElementById('saMapCards')!;
const saFactionCards = document.getElementById('saFactionCards')!;
const saShipCards = document.getElementById('saShipCards')!;
const saBackBtn = document.getElementById('saBackBtn') as HTMLButtonElement;
const saLaunchBtn = document.getElementById('saLaunchBtn') as HTMLButtonElement;
const assaultResult = document.getElementById('assaultResult')!;
const arSub = document.getElementById('arSub')!;
const arTitle = document.getElementById('arTitle')!;
const arAllScore = document.getElementById('arAllScore')!;
const arEmpScore = document.getElementById('arEmpScore')!;
const arStats = document.getElementById('arStats')!;
const arReplayBtn = document.getElementById('arReplayBtn') as HTMLButtonElement;
const arChangeBtn = document.getElementById('arChangeBtn') as HTMLButtonElement;
const arMenuBtn = document.getElementById('arMenuBtn') as HTMLButtonElement;
const btnResume = document.getElementById('btnResume') as HTMLButtonElement;
const btnO66Continue = document.getElementById('btnO66Continue') as HTMLButtonElement;
const o66CpLabel = document.getElementById('o66CpLabel')!;
const btnDebugToggle = document.getElementById('btnDebugToggle') as HTMLButtonElement;
const debugArrow = document.getElementById('debugArrow')!;
const debugBody = document.getElementById('debugBody')!;
const missionComplete = document.getElementById('missionComplete')!;
const mcReplayBtn = document.getElementById('mcReplayBtn') as HTMLButtonElement;
const mcReturnBtn = document.getElementById('mcReturnBtn') as HTMLButtonElement;
const padNote = document.getElementById('padStatus')!;
const menuBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#menuBody .menuBtn'));
const sandboxOnlyEls = Array.from(document.querySelectorAll<HTMLElement>('#menuBody [data-sandbox-only="1"]'));

function setProgress(pct: number, label: string) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  progFill.style.width = `${clamped}%`;
  progPct.textContent = `${clamped}%`;
  status.textContent = label;
}

function updatePadStatus() {
  const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
  if (pads.length) {
    padNote.textContent = `Controller connected (${pads[0]!.id.slice(0, 32)}) - Cross/A confirm | Options/Start menu`;
    padNote.style.color = '#80ffaa';
  } else {
    padNote.textContent = 'DualShock / Xbox gamepad, keyboard+mouse & mobile touch supported.';
    padNote.style.color = '#9ad8ff';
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
  } catch (err) {
    status.textContent = 'Failed to load: ' + ((err as Error)?.message ?? String(err));
    status.style.color = '#ff7878';
    progFill.style.background = '#ff5050';
    console.error(err);
    return;
  }

  (window as unknown as { game: Game }).game = game;
  game.start();
  progWrap.style.display = 'none';
  menuBody.style.display = 'block';

  let debugOpen = false;
  let inAssaultSetup = false;
  let selectedMap: AssaultMapId = 'coruscant';
  let selectedFaction: AssaultFaction = 'alliance';
  let selectedShip: ShipVariant = 'starfighter';

  const renderAssaultShips = () => {
    const opts = ASSAULT_SHIPS.filter((s) => s.faction === selectedFaction);
    if (!opts.some((o) => o.variant === selectedShip)) selectedShip = opts[0].variant;
    saShipCards.innerHTML = opts.map((o) => `
      <button class="saCard ${selectedFaction === 'empire' ? 'emp ' : ''}${o.variant === selectedShip ? 'active' : ''}" data-ship="${o.variant}">
        <div class="saCardTitle">${o.name}</div>
        <div class="saCardSub">${o.role} - ${o.stats}</div>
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

  const renderAssaultMaps = () => {
    saMapCards.innerHTML = ASSAULT_MAPS.map((m) => `
      <button class="saCard ${m.id === selectedMap ? 'active' : ''}" data-map="${m.id}">
        <div class="saCardTitle" style="color:${m.accent}">${m.name}</div>
        <div class="saCardSub">${m.subtitle}</div>
      </button>
    `).join('');
    saMapCards.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        selectedMap = b.dataset.map as AssaultMapId;
        renderAssaultMaps();
      });
    });
  };

  saFactionCards.querySelectorAll<HTMLButtonElement>('[data-faction]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      selectedFaction = b.dataset.faction as AssaultFaction;
      saFactionCards.querySelectorAll<HTMLButtonElement>('[data-faction]').forEach((x) => {
        x.classList.toggle('active', x.dataset.faction === selectedFaction);
      });
      renderAssaultShips();
    });
  });

  renderAssaultMaps();
  renderAssaultShips();

  const showAssaultSetup = (show: boolean) => {
    inAssaultSetup = show;
    menuBody.style.display = show ? 'none' : 'block';
    assaultSetup.style.display = show ? 'block' : 'none';
    if (show) {
      renderAssaultMaps();
      renderAssaultShips();
    }
  };

  const hyperspaceFlash = document.getElementById('hyperspaceFlash');
  const triggerHyperspace = () => {
    if (!hyperspaceFlash) return;
    hyperspaceFlash.style.transition = 'none';
    hyperspaceFlash.style.opacity = '0.92';
    void hyperspaceFlash.offsetWidth;
    hyperspaceFlash.style.transition = 'opacity 0.55s ease-out';
    hyperspaceFlash.style.opacity = '0';
  };

  const launchAssault = () => {
    showAssaultSetup(false);
    assaultResult.style.display = 'none';
    triggerHyperspace();
    game.startStarshipAssault(selectedMap, selectedFaction, selectedShip);
    resume();
  };

  saBackBtn.addEventListener('click', (e) => { e.stopPropagation(); showAssaultSetup(false); });
  saLaunchBtn.addEventListener('click', (e) => { e.stopPropagation(); launchAssault(); });

  const setDebugOpen = (open: boolean) => {
    debugOpen = open;
    debugBody.classList.toggle('open', open);
    debugArrow.textContent = open ? 'HIDE' : 'OPEN';
  };

  const visibleMenuBtns = () => menuBtns.filter((b) => {
    if (b.style.display === 'none') return false;
    if (b.closest('#debugBody') && !debugOpen) return false;
    return true;
  });

  let menuIdx = 0;
  const selectMenu = (idx: number) => {
    const vis = visibleMenuBtns();
    if (!vis.length) return;
    menuIdx = ((idx % vis.length) + vis.length) % vis.length;
    menuBtns.forEach((b) => b.classList.remove('sel'));
    vis[menuIdx]?.classList.add('sel');
    vis[menuIdx]?.scrollIntoView({ block: 'nearest' });
  };

  const resume = () => {
    game.audio.init();
    if (!game.input.isMobile && !game.input.usingGamepad && !game.input.pad.connected) {
      game.input.requestLock();
    }
    showAssaultSetup(false);
    menuOverlay.style.display = 'none';
    missionComplete.style.display = 'none';
    assaultResult.style.display = 'none';
    game.started = true;
    game.setPaused(false);
  };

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
      updateText.textContent = `Escape Order 42 v${info.latestVersion} available (v${info.currentVersion})`;
      updateBanner.style.display = 'flex';
      if (btnUpdate) btnUpdate.innerHTML = `Install Update v${info.latestVersion} <span class="key">NEW</span>`;
      game.hud.toast(`Update v${info.latestVersion} available - open Menu to install`, '#ffd84f');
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
    btnResume.style.display = game.started ? 'flex' : 'none';
    sandboxOnlyEls.forEach((el) => { el.style.display = (inO66 || inAssault) ? 'none' : ''; });

    const saved = Order66Mission.getSavedCheckpoint();
    if (saved && saved.cp > 0) {
      btnO66Continue.style.display = 'flex';
      o66CpLabel.textContent = `ACT ${saved.act}`;
    } else {
      btnO66Continue.style.display = 'none';
    }

    const isOne = (game.skate as unknown as { controlScheme?: string }).controlScheme === 'skate3';
    if (btnSkateMode) {
      btnSkateMode.innerHTML = isOne
        ? 'Skate: Skate 3 <span class="key">1-Stick</span>'
        : 'Skate: Skater XL <span class="key">2-Stick</span>';
    }
    if (btnFlightY) {
      btnFlightY.innerHTML = game.invertFlightY
        ? 'Flight Pitch: Inverted <span class="key">Y</span>'
        : 'Flight Pitch: Normal <span class="key">Y</span>';
    }
    if (btnTouchCtrl) {
      const m = game.input.touchControlsMode;
      btnTouchCtrl.innerHTML = `Touch UI: ${m === 'on' ? 'On' : m === 'off' ? 'Off' : 'Auto'} <span class="key">Mobile</span>`;
    }
    if (btnMute) {
      btnMute.innerHTML = game.audio.muted
        ? 'Audio: Muted <span class="key">N</span>'
        : 'Audio: On <span class="key">N</span>';
    }
    if (btnUpdate && !latestUpdate?.available) {
      btnUpdate.innerHTML = `Check for App Update <span class="key">v${getInstalledVersion()}</span>`;
    }
  };

  syncMenuLabels();
  selectMenu(0);

  const runAction = (act: string) => {
    if (act === 'resume') { resume(); return; }
    if (act === 'level:assault_setup') {
      showAssaultSetup(true);
      return;
    }
    if (act === 'level:o66_continue') {
      triggerHyperspace();
      game.startOrder66Mission(true);
      resume();
      return;
    }
    if (act === 'level:o66_new') {
      triggerHyperspace();
      game.startOrder66Mission(false);
      resume();
      return;
    }
    if (act === 'level:meridian') {
      if (game.order66?.active || game.assault?.active) game.returnToMeridianIsle();
      resume();
      return;
    }
    if (act === 'toggleDebug') {
      setDebugOpen(!debugOpen);
      const idx = visibleMenuBtns().indexOf(btnDebugToggle);
      if (idx >= 0) selectMenu(idx);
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
      if (zone === 'space') triggerHyperspace();
      game.teleportTo(zone);
      resume();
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
      game.hud.toast(game.invertFlightY ? 'Flight pitch: Inverted' : 'Flight pitch: Normal', '#7fd8ff');
      syncMenuLabels();
      return;
    }
    if (act === 'touchCtrl') {
      const cur = game.input.touchControlsMode;
      game.input.touchControlsMode = cur === 'auto' ? 'on' : cur === 'on' ? 'off' : 'auto';
      game.hud.toast(`Touch controls: ${game.input.touchControlsMode.toUpperCase()}`, '#7fd8ff');
      syncMenuLabels();
      return;
    }
    if (act === 'checkUpdate') {
      if (latestUpdate?.available) {
        triggerUpdateInstall(latestUpdate);
        return;
      }
      if (btnUpdate) btnUpdate.innerHTML = 'Checking GitHub Releases… <span class="key">…</span>';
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

  menuBtns.forEach((btn) => {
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
    // On start screen, confirm the currently highlighted level button
    runAction(visibleMenuBtns()[menuIdx]?.dataset.act || 'level:o66_new');
  };
  game.onMissionComplete = () => {
    game.input.exitLock();
    missionComplete.style.display = 'flex';
  };
  game.onAssaultEnd = (st: AssaultStatus) => {
    game.input.exitLock();
    const won = st.winner === st.playerFaction;
    arTitle.textContent = won ? 'VICTORY' : 'DEFEAT';
    arTitle.style.color = won ? '#6ef2ff' : '#ff6458';
    arSub.textContent = `STARSHIP ASSAULT / ${st.mapName.toUpperCase()}`;
    arAllScore.textContent = String(st.allianceTickets);
    arEmpScore.textContent = String(st.empireTickets);
    const winLabel = st.winner === 'alliance' ? 'Rebel Alliance / Republic' : 'Galactic Empire';
    arStats.textContent = `${winLabel} wins the battle. Your score: ${st.playerKills} kills, ${st.playerDeaths} deaths.`;
    assaultResult.style.display = 'flex';
  };
  game.onPauseChange = (isPaused) => {
    if (isPaused) showAssaultSetup(false);
    menuOverlay.style.display = !game.started || isPaused ? 'flex' : 'none';
    if (isPaused) { syncMenuLabels(); selectMenu(0); }
  };
  game.onPauseNav = (dir, confirm, cancel) => {
    if (inAssaultSetup) {
      if (cancel) { showAssaultSetup(false); return; }
      if (confirm) { launchAssault(); return; }
      return;
    }
    if (cancel && game.started) { resume(); return; }
    if (dir !== 0) selectMenu(menuIdx + dir);
    if (confirm) runAction(visibleMenuBtns()[menuIdx]?.dataset.act || 'resume');
  };

  arReplayBtn.addEventListener('click', () => { launchAssault(); });
  arChangeBtn.addEventListener('click', () => {
    assaultResult.style.display = 'none';
    game.setPaused(true);
    menuOverlay.style.display = 'flex';
    showAssaultSetup(true);
  });
  arMenuBtn.addEventListener('click', () => {
    assaultResult.style.display = 'none';
    game.returnToMeridianIsle();
    game.setPaused(true);
    menuOverlay.style.display = 'flex';
    showAssaultSetup(false);
    syncMenuLabels();
    selectMenu(0);
  });

  mcReplayBtn.addEventListener('click', () => {
    game.startOrder66Mission(false);
    resume();
  });
  mcReturnBtn.addEventListener('click', () => {
    game.returnToMeridianIsle();
    resume();
  });
  // Clicking the clear right-side viewport resumes cleanly when paused
  menuOverlay.addEventListener('click', (e) => { if (e.target === menuOverlay && game.started) resume(); });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement != null;
    if (game.started && !locked && !game.hud.showBig && !game.input.usingGamepad && !game.input.pad.connected && !game.input.isMobile) {
      game.setPaused(true);
    }
  });
})();
