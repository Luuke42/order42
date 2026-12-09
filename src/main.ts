import { Game, SpawnKind, TeleportZone } from './game';
import { loadAvatarAssets } from './entities/avatar';
import { loadV5RCarAssets } from './entities/v5rCarMesh';

(window as unknown as { __MERIDIAN_BOOTED__?: boolean }).__MERIDIAN_BOOTED__ = true;

const status = document.getElementById('loading')!;
const progWrap = document.getElementById('progressWrap')!;
const progFill = document.getElementById('progressFill')!;
const progPct = document.getElementById('progressPct')!;
const startBtn = document.getElementById('startBtn') as HTMLButtonElement;
const overlay = document.getElementById('start')!;
const pause = document.getElementById('pause')!;
const padNote = document.getElementById('padStatus')!;
const menuBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#pauseMenu .menuBtn'));

function setProgress(pct: number, label: string) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  progFill.style.width = `${clamped}%`;
  progPct.textContent = `${clamped}%`;
  status.textContent = label;
}

function updatePadStatus() {
  const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
  if (pads.length) {
    padNote.textContent = `\ud83c\udfae Gamepad connected (${pads[0]!.id.slice(0, 36)}) \u2014 press A / Start or click Play!`;
    padNote.style.color = '#80ffaa';
  } else {
    padNote.textContent = 'Gamepad & mobile-with-gamepad supported (connect any Bluetooth/USB controller, or play with keyboard + mouse).';
    padNote.style.color = '#a8d8ff';
  }
}
window.addEventListener('gamepadconnected', updatePadStatus);
window.addEventListener('gamepaddisconnected', updatePadStatus);
updatePadStatus();

(async () => {
  let game: Game;
  try {
    const assetBase = (window as unknown as { __ASSET_BASE__?: string }).__ASSET_BASE__ ?? '';
    setProgress(4, 'Loading animated character (CC0 glTF)…');
    await loadAvatarAssets(`${assetBase}assets/ual/AnimationLibrary_Godot_Standard.gltf`, (r) => {
      setProgress(4 + r * 22, 'Loading animated character (CC0 glTF)…');
    });
    setProgress(28, 'Loading Vulture V5.R / Corvette C5.R (Speed Dreams)…');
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
  startBtn.style.display = 'inline-block';

  let menuIdx = 0;
  const selectMenu = (idx: number) => {
    menuIdx = ((idx % menuBtns.length) + menuBtns.length) % menuBtns.length;
    menuBtns.forEach((b, i) => b.classList.toggle('sel', i === menuIdx));
    menuBtns[menuIdx]?.scrollIntoView({ block: 'nearest' });
  };

  const resume = () => {
    game.audio.init();
    if (!game.input.isMobile && !game.input.usingGamepad && !game.input.pad.connected) {
      game.input.requestLock();
    }
    overlay.style.display = 'none';
    pause.style.display = 'none';
    game.started = true;
    game.setPaused(false);
  };

  const btnSkateMode = document.getElementById('btnSkateMode');
  const btnFlightY = document.getElementById('btnFlightY');
  const btnMute = document.getElementById('btnMute');
  const syncMenuLabels = () => {
    const isOne = (game.skate as unknown as { controlScheme?: string }).controlScheme === 'skate3';
    if (btnSkateMode) {
      btnSkateMode.innerHTML = isOne
        ? 'Skate: Skate 3 <span class="key">1-Stick</span>'
        : 'Skate: Skater XL <span class="key">2-Stick</span>';
    }
    if (btnFlightY) {
      btnFlightY.innerHTML = game.invertFlightY
        ? 'Flight Pitch: Inverted <span class="key">Y-Axis</span>'
        : 'Flight Pitch: Normal <span class="key">Y-Axis</span>';
    }
    if (btnMute) {
      btnMute.innerHTML = game.audio.muted
        ? 'Audio: Muted <span class="key">N</span>'
        : 'Audio: On <span class="key">N</span>';
    }
  };

  const runAction = (act: string) => {
    if (act === 'resume') { resume(); return; }
    if (act.startsWith('spawn:')) {
      game.spawnNear(act.slice(6) as SpawnKind);
      resume();
      return;
    }
    if (act.startsWith('tp:')) {
      game.teleportTo(act.slice(3) as TeleportZone);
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
      game.hud.toast(game.invertFlightY ? 'Flight pitch: Inverted (pull back = climb)' : 'Flight pitch: Normal (push up = climb)', '#7fd8ff');
      syncMenuLabels();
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

  menuBtns.forEach((btn, i) => {
    btn.addEventListener('mouseenter', () => selectMenu(i));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      runAction(btn.dataset.act || 'resume');
    });
  });

  game.onStartRequest = resume;
  game.onPauseChange = (isPaused) => {
    pause.style.display = game.started && isPaused ? 'flex' : 'none';
    if (isPaused) { syncMenuLabels(); selectMenu(0); }
  };
  game.onPauseNav = (dir, confirm, cancel) => {
    if (cancel) { resume(); return; }
    if (dir !== 0) selectMenu(menuIdx + dir);
    if (confirm) runAction(menuBtns[menuIdx]?.dataset.act || 'resume');
  };

  startBtn.addEventListener('click', resume);
  // Clicking the dark backdrop around the pause card resumes cleanly
  pause.addEventListener('click', (e) => { if (e.target === pause) resume(); });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement != null;
    if (game.started && !locked && !game.hud.showBig && !game.input.usingGamepad && !game.input.pad.connected && !game.input.isMobile) {
      game.setPaused(true);
    }
  });
})();
