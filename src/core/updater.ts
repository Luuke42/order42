/**
 * OW Research Auto-Updater
 * Checks GitHub Releases API for newer versions of the app / Android APK.
 * Inside the Android WebView wrapper, delegates one-tap download & install to `window.OWResearchNative`.
 * In mobile/desktop browsers, offers a direct APK download or live reload banner.
 */

export const APP_VERSION = '0.5.0';
const REPO_API = 'https://api.github.com/repos/LukasRoeseler/openworldresearch/releases/latest';

export interface UpdateInfo {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  apkUrl: string | null;
  releaseUrl: string;
  notes: string;
}

interface NativeBridge {
  installApk?: (url: string, version: string) => void;
  getAppVersion?: () => string;
}

function getNativeBridge(): NativeBridge | null {
  return (window as unknown as { OWResearchNative?: NativeBridge }).OWResearchNative ?? null;
}

function parseSemver(v: string): [number, number, number] {
  const clean = v.replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

function isNewer(latest: string, current: string): boolean {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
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

export function isAndroidApp(): boolean {
  return !!getNativeBridge()?.installApk;
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  const current = getInstalledVersion();
  const fallback: UpdateInfo = {
    available: false,
    currentVersion: current,
    latestVersion: current,
    apkUrl: null,
    releaseUrl: 'https://github.com/LukasRoeseler/openworldresearch/releases/latest',
    notes: '',
  };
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
    const apk = data.assets?.find((a) => a.name && a.name.toLowerCase().endsWith('.apk'))?.browser_download_url ?? null;
    return {
      available: isNewer(latest, current),
      currentVersion: current,
      latestVersion: latest,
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
  if (native?.installApk && info.apkUrl) {
    native.installApk(info.apkUrl, info.latestVersion);
    return;
  }
  const url = info.apkUrl || info.releaseUrl;
  window.open(url, '_blank', 'noopener');
}
