import { Game } from './game';
import { loadAvatarAssets } from './entities/avatar';

(window as unknown as { __MERIDIAN_BOOTED__?: boolean }).__MERIDIAN_BOOTED__ = true;

const status = document.getElementById('loading')!;
const progWrap = document.getElementById('progressWrap')!;
const progFill = document.getElementById('progressFill')!;
const progPct = document.getElementById('progressPct')!;
const startBtn = document.getElementById('startBtn') as HTMLButtonElement;
const overlay = document.getElementById('start')!;
const pause = document.getElementById('pause')!;
const padNote = document.getElementById('padStatus')!;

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
      setProgress(4 + r * 26, 'Loading animated character (CC0 glTF)…');
    });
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

  const begin = () => {
    game.audio.init();
    if (!game.input.isMobile && !game.input.usingGamepad && !game.input.pad.connected) {
      game.input.requestLock();
    }
    overlay.style.display = 'none';
    pause.style.display = 'none';
    game.started = true;
    game.setPaused(false);
  };

  game.onStartRequest = begin;
  game.onPauseChange = (isPaused) => {
    pause.style.display = game.started && isPaused ? 'flex' : 'none';
  };

  startBtn.addEventListener('click', begin);
  pause.addEventListener('click', () => {
    game.audio.init();
    if (!game.input.isMobile && !game.input.usingGamepad && !game.input.pad.connected) {
      game.input.requestLock();
    }
    game.setPaused(false);
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement != null;
    if (game.started && !locked && !game.input.usingGamepad && !game.input.pad.connected && !game.input.isMobile) {
      game.setPaused(true);
    }
  });
})();
