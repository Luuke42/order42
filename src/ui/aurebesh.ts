// Pure 7-bit ASCII inline-SVG Aurebesh glyph table + <1s decode animator + HUD canvas font helper.
// Zero Unicode symbols (> 0x7F) to comply with AGENTS.md Rule 4.3.

const AUREBESH_PATHS: Record<string, string> = {
  A: 'M2,2 L14,6 L14,12 L2,16 M10,4.5 L14,2',
  B: 'M13,2 L3,2 L3,16 L13,16 M3,9 L11,9 M11,5 L11,13',
  C: 'M4,2 L4,16 M4,4 L13,4 L10,9 M4,14 L13,14',
  D: 'M3,2 L13,9 L5,16 L5,7',
  E: 'M13,2 L4,2 L2,9 L4,16 L13,16 M6,9 L13,9',
  F: 'M13,3 L5,3 L2,10 L6,16 L13,16 M13,3 L13,7',
  G: 'M3,3 L13,3 L13,15 L7,15 M3,3 L3,10 L9,10',
  H: 'M3,2 L11,2 L6,16 L14,16 M5,9 L12,9',
  I: 'M8,2 L8,16 M4,2 L12,2 M4,16 L10,13',
  J: 'M12,2 L4,16 L13,16 M12,2 L14,7',
  K: 'M3,2 L13,2 L5,15 L14,15',
  L: 'M4,2 L4,16 L14,16 M4,2 L9,5',
  M: 'M2,16 L5,3 L9,10 L13,3 L14,16',
  N: 'M2,3 L13,3 L4,15 M9,9 L13,15',
  O: 'M8,2 L14,6 L14,12 L8,16 L2,12 L2,6 Z',
  P: 'M3,2 L13,2 L13,10 L7,10 L7,16',
  Q: 'M2,5 L8,15 L14,5 M8,15 L8,2',
  R: 'M2,2 L13,2 L9,15 M6,8 L14,8',
  S: 'M13,2 L4,2 L12,9 L4,16 L13,16',
  T: 'M2,3 L14,3 M5,3 L5,15 M11,3 L11,15',
  U: 'M2,2 L5,15 L11,15 L14,2 M2,2 L5,5 M14,2 L11,5',
  V: 'M3,2 L8,10 L13,2 M8,10 L8,16 M4,13 L12,13',
  W: 'M2,15 L5,3 L8,12 L11,3 L14,15 M2,15 L14,15',
  X: 'M3,2 L13,16 M13,2 L3,16 M3,2 L13,2',
  Y: 'M3,2 L8,8 L13,2 M8,8 L8,16 M4,8 L12,8',
  Z: 'M2,3 L13,3 L3,15 L14,15 M5,9 L11,9',
  '0': 'M4,3 L12,3 L12,15 L4,15 Z M4,15 L12,3',
  '1': 'M5,5 L9,2 L9,16 M5,16 L13,16',
  '2': 'M3,3 L13,3 L13,9 L3,15 L13,15',
  '3': 'M3,3 L13,3 L9,9 L13,15 L3,15',
  '4': 'M4,2 L4,10 L13,10 M11,2 L11,16',
  '5': 'M13,3 L4,3 L4,8 L13,10 L12,15 L3,15',
  '6': 'M12,3 L4,3 L4,15 L12,15 L12,10 L4,10',
  '7': 'M3,3 L13,3 L6,16',
  '8': 'M4,3 L12,3 L12,15 L4,15 Z M4,9 L12,9',
  '9': 'M4,15 L12,15 L12,3 L4,3 L4,8 L12,8',
};

export interface AurebeshDecodeOpts {
  /** Brief initial time displaying pure Aurebesh before letter-by-letter reveal starts. */
  holdMs?: number;
  /** Sweep time from first to final decoded character (keep total < 1000ms). */
  durationMs?: number;
  /** Optional stagger before starting this element's hold+decode window. */
  initialDelayMs?: number;
}

interface CharSlot {
  el: HTMLSpanElement;
  ch: string;
}

/**
 * Renders `text` initially as inline-SVG Aurebesh glyphs and animates a crisp
 * left-to-right letter-by-letter translation to Latin characters in under 1 second.
 * Returns a cancel function safe to call at any time.
 */
export function animateAurebeshDecode(
  target: HTMLElement,
  text: string,
  opts: AurebeshDecodeOpts = {},
): () => void {
  const holdMs = Math.max(0, Math.min(180, opts.holdMs ?? 70));
  const initialDelayMs = Math.max(0, Math.min(240, opts.initialDelayMs ?? 0));
  const maxAllowedDuration = Math.max(180, 920 - holdMs - initialDelayMs);
  const durationMs = Math.max(160, Math.min(maxAllowedDuration, opts.durationMs ?? 720));

  target.textContent = '';
  const slots: CharSlot[] = [];
  const frag = document.createDocumentFragment();

  const words = text.split(/(\s+)/);
  for (let w = 0; w < words.length; w++) {
    const token = words[w];
    if (!token) continue;
    if (/^\s+$/.test(token)) {
      frag.appendChild(document.createTextNode(token));
      continue;
    }
    const wordSpan = document.createElement('span');
    wordSpan.className = 'abWord';
    for (let i = 0; i < token.length; i++) {
      const ch = token[i];
      const upper = ch.toUpperCase();
      const d = AUREBESH_PATHS[upper];
      if (!d) {
        wordSpan.appendChild(document.createTextNode(ch));
        continue;
      }
      const span = document.createElement('span');
      span.className = 'abChar abEnc';
      span.innerHTML =
        `<svg class="abGlyph" viewBox="0 0 16 18" aria-hidden="true">` +
        `<path d="${d}" /></svg>`;
      wordSpan.appendChild(span);
      slots.push({ el: span, ch });
    }
    frag.appendChild(wordSpan);
  }
  target.appendChild(frag);

  if (slots.length === 0) {
    return () => {};
  }

  let cancelled = false;
  let rafId = 0;
  let decodedCount = 0;
  const startT = performance.now();

  const step = (now: number) => {
    if (cancelled) return;
    const elapsed = now - startT - initialDelayMs;
    if (elapsed < holdMs) {
      rafId = requestAnimationFrame(step);
      return;
    }
    const p = Math.min(1, (elapsed - holdMs) / durationMs);
    const nextCount = Math.min(slots.length, Math.floor(p * slots.length + 0.0001));
    while (decodedCount < nextCount) {
      const slot = slots[decodedCount++];
      slot.el.textContent = slot.ch;
      slot.el.className = 'abChar abDec';
    }
    if (decodedCount < slots.length && p < 1) {
      rafId = requestAnimationFrame(step);
    } else {
      while (decodedCount < slots.length) {
        const slot = slots[decodedCount++];
        slot.el.textContent = slot.ch;
        slot.el.className = 'abChar abDec';
      }
    }
  };

  rafId = requestAnimationFrame(step);
  return () => {
    cancelled = true;
    if (rafId) cancelAnimationFrame(rafId);
  };
}

export const AUREBESH_FONT_FAMILY = "'AurebeshCondensed', 'Aurebesh', monospace";
export const SW_DISPLAY_FONT_FAMILY = "'StarWarsDisplay', 'Segoe UI', system-ui, sans-serif";

/**
 * Draw a decorative Aurebesh Star Wars galactic glyph subtitle strip on a 2D HUD canvas.
 * Always keep primary interactive controls and objectives in readable Latin text alongside this flair.
 */
export function drawAurebeshTag(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  sizePx = 9,
  color = 'rgba(136, 224, 255, 0.55)',
  alpha = 0.72,
  align: CanvasTextAlign = 'center',
): void {
  if (!text) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `${sizePx}px ${AUREBESH_FONT_FAMILY}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(text, x, y);
  ctx.restore();
}
