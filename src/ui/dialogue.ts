import type { Audio } from '../core/audio';
import type { UiNavInput } from '../game';
import { animateAurebeshDecode } from './aurebesh';

export type DialogueTone = 'light' | 'dark' | 'passive';

export interface DialogueChoice {
  tone: DialogueTone;
  label: string;
  delta?: number;
  nextId?: string | null;
  flag?: string;
}

export interface DialogueNode {
  id: string;
  speaker: string;
  title?: string;
  text: string;
  choices: readonly DialogueChoice[];
}

export interface DialogueTree {
  id: string;
  location?: string;
  startId: string;
  mandatory?: boolean;
  nodes: Record<string, DialogueNode>;
  onComplete?: (state: AlignmentState, lastChoice?: DialogueChoice) => void;
  onDismiss?: () => void;
}

export interface AlignmentState {
  score: number; // -100 (Dark) .. +100 (Light)
  completed: string[];
  flags: Record<string, boolean>;
}

const ALIGNMENT_KEY = 'eo42_story_alignment_v1';

const TONE_META: Record<DialogueTone, { tag: string; color: string; defaultDelta: number }> = {
  light: { tag: 'LIGHT', color: '#5cd6ff', defaultDelta: 12 },
  dark: { tag: 'DARK', color: '#ff4e46', defaultDelta: -12 },
  passive: { tag: 'PASSIVE', color: '#d8c088', defaultDelta: 0 },
};

function clampScore(v: number): number {
  return Math.max(-100, Math.min(100, Math.round(v)));
}

export function getAlignmentState(): AlignmentState {
  try {
    const raw = localStorage.getItem(ALIGNMENT_KEY);
    if (!raw) return { score: 0, completed: [], flags: {} };
    const parsed = JSON.parse(raw) as Partial<AlignmentState>;
    return {
      score: typeof parsed.score === 'number' && Number.isFinite(parsed.score) ? clampScore(parsed.score) : 0,
      completed: Array.isArray(parsed.completed) ? parsed.completed.filter((s): s is string => typeof s === 'string') : [],
      flags: parsed.flags && typeof parsed.flags === 'object' ? { ...parsed.flags } : {},
    };
  } catch {
    return { score: 0, completed: [], flags: {} };
  }
}

function saveAlignmentState(st: AlignmentState): void {
  try {
    localStorage.setItem(ALIGNMENT_KEY, JSON.stringify(st));
  } catch {
    // ignore storage quota errors
  }
}

export function setAlignmentDelta(delta: number, flag?: string): AlignmentState {
  const st = getAlignmentState();
  st.score = clampScore(st.score + delta);
  if (flag) st.flags[flag] = true;
  saveAlignmentState(st);
  return st;
}

export function markDialogueCompleted(treeId: string): AlignmentState {
  const st = getAlignmentState();
  if (!st.completed.includes(treeId)) st.completed.push(treeId);
  saveAlignmentState(st);
  return st;
}

export function alignmentLabel(score: number): string {
  if (score >= 45) return 'JEDI MASTER (LIGHT)';
  if (score >= 15) return 'LIGHT ALIGNED';
  if (score <= -45) return 'ABYSS LORD (DARK)';
  if (score <= -15) return 'DARK ALIGNED';
  return 'BALANCED / GRAY';
}

// ---- Singleton DOM Dialogue Controller ----
let activeTree: DialogueTree | null = null;
let activeNodeId: string | null = null;
let activeAudio: Audio | null = null;
let activeDecodeCancels: Array<() => void> = [];

function cancelActiveDecodes(): void {
  for (let i = 0; i < activeDecodeCancels.length; i++) {
    activeDecodeCancels[i]();
  }
  activeDecodeCancels = [];
}
let selectedIdx = 0;
let lastChosenChoice: DialogueChoice | null = null;
let onCloseCb: (() => void) | null = null;
let boundKeys = false;

function getEls() {
  return {
    overlay: document.getElementById('dialogueOverlay'),
    location: document.getElementById('dlgLocation'),
    speaker: document.getElementById('dlgSpeaker'),
    title: document.getElementById('dlgTitle'),
    text: document.getElementById('dlgText'),
    choices: document.getElementById('dlgChoices'),
    alignFill: document.getElementById('dlgAlignFill'),
    alignLabel: document.getElementById('dlgAlignLabel'),
    alignScore: document.getElementById('dlgAlignScore'),
    closeBtn: document.getElementById('dlgCloseBtn'),
  };
}

function syncAlignmentMeter() {
  const els = getEls();
  const st = getAlignmentState();
  const pct = ((st.score + 100) / 200) * 100;
  if (els.alignFill) {
    els.alignFill.style.left = `${Math.max(4, Math.min(96, pct))}%`;
    els.alignFill.style.background = st.score >= 15 ? '#5cd6ff' : st.score <= -15 ? '#ff4e46' : '#d8c088';
  }
  if (els.alignLabel) els.alignLabel.textContent = alignmentLabel(st.score);
  if (els.alignScore) els.alignScore.textContent = st.score > 0 ? `+${st.score}` : String(st.score);
}

function renderActiveNode() {
  const els = getEls();
  if (!els.overlay || !activeTree || !activeNodeId) return;
  const node = activeTree.nodes[activeNodeId];
  if (!node) {
    closeDialogue(true);
    return;
  }

  cancelActiveDecodes();

  // Keep headers and control hints blank/hidden per Jedi Academy minimal dialogue layout.
  if (els.location) els.location.textContent = '';
  if (els.speaker) els.speaker.textContent = '';
  if (els.title) els.title.textContent = '';
  if (els.text) {
    activeDecodeCancels.push(
      animateAurebeshDecode(els.text, node.text, {
        holdMs: 65,
        durationMs: 740,
      }),
    );
  }
  syncAlignmentMeter();

  if (!els.choices) return;
  els.choices.innerHTML = '';
  selectedIdx = Math.max(0, Math.min(node.choices.length - 1, selectedIdx));

  node.choices.forEach((ch, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `dlgChoice ${ch.tone}${idx === selectedIdx ? ' sel' : ''}`;
    btn.dataset.choiceIdx = String(idx);
    const labelSpan = document.createElement('span');
    labelSpan.className = 'dlgChoiceText';
    btn.appendChild(labelSpan);
    activeDecodeCancels.push(
      animateAurebeshDecode(labelSpan, ch.label, {
        holdMs: 55,
        durationMs: 540,
        initialDelayMs: 65 + idx * 45,
      }),
    );
    btn.addEventListener('mouseenter', () => {
      selectedIdx = idx;
      syncChoiceHighlight();
    });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      chooseIndex(idx);
    });
    els.choices!.appendChild(btn);
  });
}

function syncChoiceHighlight() {
  const els = getEls();
  if (!els.choices) return;
  const btns = Array.from(els.choices.querySelectorAll<HTMLButtonElement>('.dlgChoice'));
  btns.forEach((b, i) => b.classList.toggle('sel', i === selectedIdx));
}

function chooseIndex(idx: number) {
  if (!activeTree || !activeNodeId) return;
  const node = activeTree.nodes[activeNodeId];
  if (!node) return;
  const choice = node.choices[idx];
  if (!choice) return;

  const meta = TONE_META[choice.tone];
  const delta = choice.delta !== undefined ? choice.delta : meta.defaultDelta;
  lastChosenChoice = choice;
  setAlignmentDelta(delta, choice.flag);
  activeAudio?.dialogueChime(choice.tone);

  if (choice.nextId && activeTree.nodes[choice.nextId]) {
    activeNodeId = choice.nextId;
    selectedIdx = 0;
    renderActiveNode();
  } else {
    closeDialogue(true);
  }
}

function ensureBoundKeys() {
  if (boundKeys) return;
  boundKeys = true;
  const els = getEls();
  els.closeBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeDialogue(false);
  });
  window.addEventListener(
    'keydown',
    (e) => {
      if (!activeTree) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!activeTree.mandatory) closeDialogue(false);
      } else if (e.code === 'Digit1') {
        e.preventDefault();
        e.stopImmediatePropagation();
        chooseIndex(0);
      } else if (e.code === 'Digit2') {
        e.preventDefault();
        e.stopImmediatePropagation();
        chooseIndex(1);
      } else if (e.code === 'Digit3') {
        e.preventDefault();
        e.stopImmediatePropagation();
        chooseIndex(2);
      } else if (e.code === 'ArrowUp' || e.code === 'KeyW') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const count = activeTree.nodes[activeNodeId ?? '']?.choices.length ?? 3;
        selectedIdx = (selectedIdx - 1 + count) % count;
        syncChoiceHighlight();
      } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const count = activeTree.nodes[activeNodeId ?? '']?.choices.length ?? 3;
        selectedIdx = (selectedIdx + 1) % count;
        syncChoiceHighlight();
      } else if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        e.stopImmediatePropagation();
        chooseIndex(selectedIdx);
      }
    },
    true,
  );
}

export function isDialogueOpen(): boolean {
  return activeTree !== null;
}

export function openDialogue(tree: DialogueTree, audio?: Audio, onClose?: () => void): void {
  ensureBoundKeys();
  const els = getEls();
  if (!els.overlay) return;
  activeTree = tree;
  activeNodeId = tree.startId;
  activeAudio = audio ?? null;
  onCloseCb = onClose ?? null;
  lastChosenChoice = null;
  selectedIdx = 0;
  if (els.closeBtn) els.closeBtn.style.display = tree.mandatory ? 'none' : '';
  els.overlay.style.display = 'flex';
  audio?.dialogueChime('open');
  renderActiveNode();
}

export function closeDialogue(completed = false): void {
  if (!completed && activeTree?.mandatory) return;
  cancelActiveDecodes();
  const els = getEls();
  if (els.overlay) els.overlay.style.display = 'none';
  if (els.closeBtn) els.closeBtn.style.display = '';
  const tree = activeTree;
  const cb = onCloseCb;
  const chosen = lastChosenChoice;
  activeTree = null;
  activeNodeId = null;
  onCloseCb = null;
  lastChosenChoice = null;
  if (tree && completed) {
    const st = markDialogueCompleted(tree.id);
    tree.onComplete?.(st, chosen ?? undefined);
  } else if (tree && !completed) {
    tree.onDismiss?.();
  }
  cb?.();
}

export function handleDialogueNav(nav: UiNavInput): boolean {
  if (!activeTree || !activeNodeId) return false;
  const node = activeTree.nodes[activeNodeId];
  const count = node?.choices.length ?? 3;
  if (nav.cancel) {
    if (!activeTree.mandatory) closeDialogue(false);
    return true;
  }
  if (nav.dy !== 0) {
    selectedIdx = (selectedIdx + nav.dy + count) % count;
    syncChoiceHighlight();
    return true;
  }
  if (nav.confirm) {
    chooseIndex(selectedIdx);
    return true;
  }
  return true;
}

/**
 * Multi-step interactive Holocron meditation dialogue placed at Meridian Outpost Sanctuary
 * and the Ancient Jedi Temple so players can immediately test Light / Dark / Passive choices.
 */
export const MERIDIAN_HOLOCRON_DIALOGUE: DialogueTree = {
  id: 'meridian_vaapad_holocron',
  location: 'MERIDIAN SANCTUARY // ANCIENT JEDI HOLOCRON',
  startId: 'intro',
  nodes: {
    intro: {
      id: 'intro',
      speaker: 'HOLOCRON ECHO - MASTER MACE WINDU',
      title: 'The Edge of Vaapad',
      text: 'The crystalline lattice hums to life. "If you hear this recording, the Order has fallen into shadow. Vaapad channels the fury of your opponent back through your own blade. Tell me, survivor: what drives your hand when the blade ignites?"',
      choices: [
        {
          tone: 'light',
          label: 'Compassion and discipline. I fight to shield the innocent and rebuild the Order.',
          delta: 14,
          flag: 'holocron_path_light',
          nextId: 'trial_light',
        },
        {
          tone: 'dark',
          label: 'Vengeance. Every trooper and inquisitor who hunted us will answer to my blade.',
          delta: -16,
          flag: 'holocron_path_dark',
          nextId: 'trial_dark',
        },
        {
          tone: 'passive',
          label: 'Neither creed nor hatred. I listen to the Force and act only when the moment demands it.',
          delta: 0,
          flag: 'holocron_path_passive',
          nextId: 'trial_passive',
        },
      ],
    },
    trial_light: {
      id: 'trial_light',
      speaker: 'HOLOCRON ECHO - MASTER MACE WINDU',
      title: 'A Guiding Flame',
      text: 'The amethyst hologram steadies into warm azure light. "Then guard your stance carefully. Even a noble heart can slip when the Empire corners you. When a fallen Jedi begs for mercy on the battlefield, how will you answer?"',
      choices: [
        {
          tone: 'light',
          label: 'Lower my guard and offer redemption. The Light never abandons those who turn back.',
          delta: 12,
          flag: 'holocron_mercy_light',
          nextId: 'closing',
        },
        {
          tone: 'dark',
          label: 'End the threat swiftly. Mercy for the Sith only invites betrayal.',
          delta: -12,
          flag: 'holocron_mercy_dark',
          nextId: 'closing',
        },
        {
          tone: 'passive',
          label: 'Disarm them and walk away. Their fate belongs to the Force, not to me.',
          delta: 2,
          flag: 'holocron_mercy_passive',
          nextId: 'closing',
        },
      ],
    },
    trial_dark: {
      id: 'trial_dark',
      speaker: 'HOLOCRON ECHO - MASTER MACE WINDU',
      title: 'Staring Into the Abyss',
      text: 'Crimson static flickers across the holocron runes. "Careful. Vaapad walks the razor edge of the Abyss. Push past 85 percent Resonance and your strikes shatter every guard, yet the Force itself bleeds away. Will you master the fire, or let it consume you?"',
      choices: [
        {
          tone: 'light',
          label: 'I will temper my anger into focus. Darkness is a weapon to contain, never a master.',
          delta: 10,
          flag: 'holocron_abyss_contain',
          nextId: 'closing',
        },
        {
          tone: 'dark',
          label: 'Let the Abyss burn. Power is the only language the Empire understands.',
          delta: -16,
          flag: 'holocron_abyss_embrace',
          nextId: 'closing',
        },
        {
          tone: 'passive',
          label: 'Balance both halves in silence. Neither fear the shadow nor bow to it.',
          delta: 0,
          flag: 'holocron_abyss_balance',
          nextId: 'closing',
        },
      ],
    },
    trial_passive: {
      id: 'trial_passive',
      speaker: 'HOLOCRON ECHO - MASTER MACE WINDU',
      title: 'The Still Center',
      text: 'The holocron rings orbit in calm symmetry. "Detachment grants clarity in a duel, yet silence can also shield a broken galaxy from hope. When the Rebellion calls across the Outer Rim, where will you stand?"',
      choices: [
        {
          tone: 'light',
          label: 'I will answer their beacon openly and stand beside the Alliance.',
          delta: 12,
          flag: 'holocron_rebellion_join',
          nextId: 'closing',
        },
        {
          tone: 'dark',
          label: 'I will bend the coming war to my own design from the shadows.',
          delta: -14,
          flag: 'holocron_rebellion_shadow',
          nextId: 'closing',
        },
        {
          tone: 'passive',
          label: 'I remain a watcher on the rim, stepping in only when the Force shifts.',
          delta: 0,
          flag: 'holocron_rebellion_watch',
          nextId: 'closing',
        },
      ],
    },
    closing: {
      id: 'closing',
      speaker: 'HOLOCRON ECHO - MASTER MACE WINDU',
      title: 'Resonance Attuned',
      text: '"Your choice is etched into the Force. Use the Jedi Workbench nearby to forge your hilt and attune your kyber crystal. Read your enemy\'s guard, time your parry, and strike true. May the Force be with you."',
      choices: [
        {
          tone: 'light',
          label: 'May the Force be with us all. (Close Holocron)',
          delta: 4,
          nextId: null,
        },
        {
          tone: 'dark',
          label: 'The Force shall free me. (Close Holocron)',
          delta: -4,
          nextId: null,
        },
        {
          tone: 'passive',
          label: 'Acknowledge in silence. (Close Holocron)',
          delta: 0,
          nextId: null,
        },
      ],
    },
  },
};
