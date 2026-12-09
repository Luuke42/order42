import { Game } from './game';

const status = document.getElementById('loading')!;
const startBtn = document.getElementById('startBtn') as HTMLButtonElement;
const overlay = document.getElementById('start')!;
const pause = document.getElementById('pause')!;

// Let the loading screen paint before the (synchronous) world generation starts.
setTimeout(() => {
  let game: Game;
  try {
    game = new Game(document.getElementById('game') as HTMLCanvasElement);
  } catch (err) {
    status.textContent = 'Failed to start: ' + (err as Error).message;
    console.error(err);
    return;
  }
  (window as unknown as { game: Game }).game = game; // handy for debugging in the console
  game.start();
  status.style.display = 'none';
  startBtn.style.display = 'inline-block';

  const begin = () => {
    game.audio.init();
    game.input.requestLock();
    overlay.style.display = 'none';
    game.started = true;
  };
  startBtn.addEventListener('click', begin);
  pause.addEventListener('click', () => { game.input.requestLock(); game.audio.init(); });
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement != null;
    pause.style.display = game.started && !locked ? 'flex' : 'none';
  });
}, 30);
