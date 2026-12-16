/**
 * Automatic in-game Git commit patch notes & testable QA checklist persistence.
 * Commits are bundled at build time via Vite define `__GIT_CHANGELOG__` (plain ASCII, spoiler-free).
 */

export interface ChangelogEntry {
  hash: string;
  date: string;
  version: string;
  title: string;
  items: string[];
  isLatest: boolean;
}

declare const __GIT_CHANGELOG__: ChangelogEntry[] | undefined;

const TESTED_STORAGE_KEY = 'eo42_tested_items_v1';
const SEEN_HASH_STORAGE_KEY = 'eo42_changelog_seen_hash';

let cachedTested: Record<string, true> | null = null;

function loadTestedMap(): Record<string, true> {
  if (cachedTested) return cachedTested;
  cachedTested = {};
  try {
    const raw = localStorage.getItem(TESTED_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v) cachedTested[k] = true;
        }
      }
    }
  } catch {
    // Ignore storage quota / private mode failures
  }
  return cachedTested;
}

function saveTestedMap(map: Record<string, true>): void {
  cachedTested = map;
  try {
    localStorage.setItem(TESTED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage failures
  }
}

function itemKey(hash: string, idx: number): string {
  return `${hash}:${idx}`;
}

export function getGitChangelog(): ChangelogEntry[] {
  if (typeof __GIT_CHANGELOG__ === 'undefined' || !Array.isArray(__GIT_CHANGELOG__)) {
    return [];
  }
  return __GIT_CHANGELOG__;
}

export function isItemTested(hash: string, idx: number): boolean {
  const map = loadTestedMap();
  return !!map[itemKey(hash, idx)];
}

export function toggleItemTested(hash: string, idx: number): boolean {
  const map = loadTestedMap();
  const key = itemKey(hash, idx);
  if (map[key]) {
    delete map[key];
    saveTestedMap(map);
    return false;
  }
  map[key] = true;
  saveTestedMap(map);
  return true;
}

export function toggleCommitTested(entry: ChangelogEntry): boolean {
  const map = loadTestedMap();
  const { done, total } = getCommitProgress(entry);
  const markAll = total > 0 && done < total;
  for (let i = 0; i < entry.items.length; i++) {
    const key = itemKey(entry.hash, i);
    if (markAll) map[key] = true;
    else delete map[key];
  }
  saveTestedMap(map);
  return markAll;
}

export function getCommitProgress(entry: ChangelogEntry): { done: number; total: number } {
  const map = loadTestedMap();
  const total = entry.items.length;
  let done = 0;
  for (let i = 0; i < total; i++) {
    if (map[itemKey(entry.hash, i)]) done++;
  }
  return { done, total };
}

export function getLastSeenCommitHash(): string {
  try {
    return localStorage.getItem(SEEN_HASH_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function markLatestCommitSeen(): void {
  const entries = getGitChangelog();
  const latest = entries[0];
  if (!latest) return;
  try {
    localStorage.setItem(SEEN_HASH_STORAGE_KEY, latest.hash);
  } catch {
    // Ignore storage failures
  }
}
