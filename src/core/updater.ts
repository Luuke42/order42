/**
 * Escape Order 42 Native Android APK Auto-Updater
 * Runs ONLY inside the native Android APK (where MainActivity injects `window.OWResearchNative`).
 * Never runs or displays update prompts on desktop browsers or mobile web browsers.
 */

export const APP_VERSION = '0.16.0';
const REPO_API = 'https://api.github.com/repos/Luuke42/order42/releases/latest';

export interface UpdateInfo {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  bundleUrl: string | null;
  apkUrl: string | null;
  releaseUrl: string;
  notes: string;
}

interface NativeBridge {
  supportsWebOta?: () => boolean;
  installWebUpdate?: (bundleUrl: string, version: string) => void;
  installApk?: (url: string, version: string) => void;
  getAppVersion?: () => string;
}

function getNativeBridge(): NativeBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { Order42Native?: NativeBridge; OWResearchNative?: NativeBridge };
  return w.Order42Native ?? w.OWResearchNative ?? null;
}

function parseVersionParts(v: string): number[] {
  return v
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
}

function isNewer(latest: string, current: string): boolean {
  const a = parseVersionParts(latest);
  const b = parseVersionParts(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    if (va !== vb) return va > vb;
  }
  return false;
}

export function getInstalledVersion(): string {
  try {
    return getNativeBridge()?.getAppVersion?.() || APP_VERSION;
  } catch {
    return APP_VERSION;
  }
}

/** True strictly inside the installed Android APK wrapper (never on PC or mobile browsers). */
export function isAndroidApp(): boolean {
  const n = getNativeBridge();
  return !!(n && (typeof n.installWebUpdate === 'function' || typeof n.installApk === 'function'));
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  const current = getInstalledVersion();
  const fallback: UpdateInfo = {
    available: false,
    currentVersion: current,
    latestVersion: current,
    bundleUrl: null,
    apkUrl: null,
    releaseUrl: 'https://github.com/Luuke42/order42/releases/latest',
    notes: '',
  };
  // Never check or show APK updates outside the native Android APK
  if (!isAndroidApp()) {
    return fallback;
  }
  try {
    const res = await fetch(REPO_API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (!res.ok) return fallback;
    const data = await res.json() as {
      tag_name?: string;
      html_url?: string;
      body?: string;
      assets?: { name?: string; browser_download_url?: string }[];
    };
    const latest = (data.tag_name || current).replace(/^v/i, '');
    const bundle = data.assets?.find((a) => a.name && a.name.toLowerCase() === 'web-bundle.zip')?.browser_download_url ?? null;
    const apk = data.assets?.find((a) => a.name && a.name.toLowerCase().endsWith('.apk'))?.browser_download_url ?? null;
    return {
      available: isNewer(latest, current),
      currentVersion: current,
      latestVersion: latest,
      bundleUrl: bundle,
      apkUrl: apk,
      releaseUrl: data.html_url || fallback.releaseUrl,
      notes: (data.body || '').slice(0, 260),
    };
  } catch {
    return fallback;
  }
}

export function triggerUpdateInstall(info: UpdateInfo): void {
  const native = getNativeBridge();
  if (!native) return;
  if (native.installWebUpdate && info.bundleUrl) {
    native.installWebUpdate(info.bundleUrl, info.latestVersion);
    return;
  }
  if (native.installApk && info.apkUrl) {
    native.installApk(info.apkUrl, info.latestVersion);
  }
}
