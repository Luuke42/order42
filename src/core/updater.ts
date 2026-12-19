/**
 * Escape Order 42 Unified Native Auto-Updater (Android .apk & Windows .exe via Tauri v2)
 * - Runs ONLY inside the installed Android APK or native Windows EXE.
 * - Never runs or displays update prompts on desktop browsers or mobile web browsers.
 * - Android APK: in-app HTTPS OTA web-bundle swap + cache-free reload (zero sideloading prompts).
 * - Windows EXE: atomic in-place PE self-replacement + automatic relaunch (with silent NSIS fallback).
 */

declare const __APP_BUILD_VERSION__: string | undefined;
declare const __EO42_BUILD_PLATFORM__: string | undefined;
declare const __EO42_PC_BUILD__: boolean | undefined;

export const APP_VERSION =
  typeof __APP_BUILD_VERSION__ === 'string' && __APP_BUILD_VERSION__.length > 0
    ? __APP_BUILD_VERSION__
    : '0.26.0';

/** Platform ID suffix appended to unified version displays: p = PC, a = Android, w = Web. */
export type PlatformVersionId = 'p' | 'a' | 'w';

export function getPlatformVersionId(): PlatformVersionId {
  if (isDesktopApp()) return 'p';
  if (isAndroidApp()) return 'a';
  if (typeof __EO42_BUILD_PLATFORM__ === 'string') {
    if (__EO42_BUILD_PLATFORM__ === 'pc') return 'p';
    if (__EO42_BUILD_PLATFORM__ === 'android') return 'a';
  }
  if (typeof __EO42_PC_BUILD__ === 'boolean' && __EO42_PC_BUILD__) return 'p';
  return 'w';
}

export function formatDisplayVersion(
  rawVersion: string = getInstalledVersion(),
  platformId: PlatformVersionId = getPlatformVersionId(),
): string {
  const clean = rawVersion.trim().replace(/^v/i, '').replace(/[a-z]+$/i, '') || APP_VERSION;
  return `v${clean}${platformId}`;
}

const RELEASES_LIST_API = 'https://api.github.com/repos/Luuke42/order42/releases?per_page=5';

export interface UpdateInfo {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  bundleUrl: string | null;
  apkUrl: string | null;
  exeUrl: string | null;
  setupExeUrl: string | null;
  releaseUrl: string;
  notes: string;
}

export interface UpdateProgress {
  state: 'idle' | 'downloading' | 'installing' | 'restarting' | 'error';
  pct: number;
  message: string;
  error: string;
}

interface AndroidNativeBridge {
  supportsWebOta?: () => boolean;
  checkUpdateNative?: () => void;
  installWebUpdate?: (bundleUrl: string, version: string) => void;
  installApk?: (url: string, version: string) => void;
  getAppVersion?: () => string;
}

interface TauriCore {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getAndroidBridge(): AndroidNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    Order42Native?: AndroidNativeBridge;
    OWResearchNative?: AndroidNativeBridge;
  };
  return w.Order42Native ?? w.OWResearchNative ?? null;
}

function getTauriCore(): TauriCore | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    __TAURI__?: { core?: TauriCore };
    __TAURI_INTERNALS__?: { invoke?: TauriCore['invoke'] };
  };
  if (w.__TAURI__?.core?.invoke) return w.__TAURI__.core;
  if (typeof w.__TAURI_INTERNALS__?.invoke === 'function') {
    return { invoke: w.__TAURI_INTERNALS__.invoke.bind(w.__TAURI_INTERNALS__) };
  }
  return null;
}

function parseVersionParts(v: string): number[] {
  return v
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => parseInt(n.replace(/[a-z]+$/i, ''), 10) || 0);
}

export function isNewerVersion(latest: string, current: string): boolean {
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

let cachedDesktopVersion: string | null = null;
const progressListeners = new Set<(p: UpdateProgress) => void>();
let desktopPollTimer = 0;
let legacyAndroidEstTimer = 0;
let gotNativeAndroidProgress = false;

function emitProgress(p: UpdateProgress): void {
  for (const fn of progressListeners) {
    try {
      fn(p);
    } catch {}
  }
}

if (typeof window !== 'undefined') {
  const w = window as unknown as {
    __onNativeUpdateProgress?: (p: Partial<UpdateProgress>) => void;
  };
  w.__onNativeUpdateProgress = (raw) => {
    gotNativeAndroidProgress = true;
    if (legacyAndroidEstTimer) {
      clearInterval(legacyAndroidEstTimer);
      legacyAndroidEstTimer = 0;
    }
    const state =
      raw.state === 'downloading' ||
      raw.state === 'installing' ||
      raw.state === 'restarting' ||
      raw.state === 'error'
        ? raw.state
        : 'downloading';
    emitProgress({
      state,
      pct: typeof raw.pct === 'number' ? Math.max(0, Math.min(100, raw.pct)) : 0,
      message: raw.message || '',
      error: raw.error || '',
    });
  };
}

export function onUpdateProgress(listener: (p: UpdateProgress) => void): () => void {
  progressListeners.add(listener);
  return () => progressListeners.delete(listener);
}

/** True strictly inside the installed Android APK wrapper (never on PC or mobile web browsers). */
export function isAndroidApp(): boolean {
  const n = getAndroidBridge();
  return !!(n && (typeof n.installWebUpdate === 'function' || typeof n.installApk === 'function'));
}

/** True strictly inside the native Windows Tauri v2 EXE (never in web browsers). */
export function isDesktopApp(): boolean {
  return getTauriCore() !== null;
}

/** True inside either the Android .apk or the Windows .exe (false on all web browsers). */
export function isNativeInstallApp(): boolean {
  return isAndroidApp() || isDesktopApp();
}

export function getInstalledVersion(): string {
  if (isDesktopApp() && cachedDesktopVersion) {
    return isNewerVersion(APP_VERSION, cachedDesktopVersion) ? APP_VERSION : cachedDesktopVersion;
  }
  if (isAndroidApp()) {
    try {
      const nv = (getAndroidBridge()?.getAppVersion?.() || '').replace(/^v/i, '').trim();
      if (nv) {
        return isNewerVersion(APP_VERSION, nv) ? APP_VERSION : nv;
      }
    } catch {}
  }
  return APP_VERSION;
}

export async function initInstalledVersion(): Promise<string> {
  const tauri = getTauriCore();
  if (tauri) {
    try {
      const v = await tauri.invoke<string>('get_desktop_version');
      if (v && typeof v === 'string') {
        cachedDesktopVersion = v.replace(/^v/i, '').trim();
      }
    } catch {}
  }
  return getInstalledVersion();
}

const PAGES_VERSION_JSON_URL = 'https://luuke42.github.io/order42/dist/version.json';
const REPO_DOWNLOAD_BASE = 'https://github.com/Luuke42/order42/releases/download';

async function checkViaPagesVersionJsonFallback(current: string, wantWindows: boolean): Promise<UpdateInfo | null> {
  try {
    const res = await fetch(`${PAGES_VERSION_JSON_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const vj = (await res.json()) as {
      version?: string;
      tag?: string;
      apk?: string;
      bundle?: string;
      exe?: string;
      setupExe?: string;
    };
    const tag = (vj.tag || '').trim();
    const ver = (vj.version || tag).replace(/^v/i, '').trim();
    if (!tag || !ver) return null;
    const bundleUrl = `${REPO_DOWNLOAD_BASE}/${tag}/${vj.bundle || 'web-bundle.zip'}`;
    const apkUrl = `${REPO_DOWNLOAD_BASE}/${tag}/${vj.apk || 'Escape-Order-42.apk'}`;
    const exeUrl = `${REPO_DOWNLOAD_BASE}/${tag}/${vj.exe || 'Escape-Order-42.exe'}`;
    const setupExeUrl = `${REPO_DOWNLOAD_BASE}/${tag}/${vj.setupExe || 'Escape-Order-42-Setup.exe'}`;
    return {
      available: isNewerVersion(ver, current),
      currentVersion: current,
      latestVersion: ver,
      bundleUrl: wantWindows ? null : bundleUrl,
      apkUrl: wantWindows ? null : apkUrl,
      exeUrl: wantWindows ? exeUrl : null,
      setupExeUrl: wantWindows ? setupExeUrl : null,
      releaseUrl: `https://github.com/Luuke42/order42/releases/tag/${tag}`,
      notes: '',
    };
  } catch {
    return null;
  }
}

async function checkViaRestApiFallback(current: string, wantWindows: boolean): Promise<UpdateInfo> {
  const fallback: UpdateInfo = {
    available: false,
    currentVersion: current,
    latestVersion: current,
    bundleUrl: null,
    apkUrl: null,
    exeUrl: null,
    setupExeUrl: null,
    releaseUrl: 'https://github.com/Luuke42/order42/releases/latest',
    notes: '',
  };
  try {
    const res = await fetch(RELEASES_LIST_API, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
    });
    if (!res.ok) {
      const pagesRes = await checkViaPagesVersionJsonFallback(current, wantWindows);
      return pagesRes ?? fallback;
    }
    const list = (await res.json()) as {
      draft?: boolean;
      tag_name?: string;
      html_url?: string;
      body?: string;
      assets?: { name?: string; browser_download_url?: string }[];
    }[];
    if (!Array.isArray(list)) return fallback;

    for (const data of list) {
      if (data.draft) continue;
      const ver = (data.tag_name || '').replace(/^v/i, '').trim();
      if (!ver) continue;
      const assets = data.assets ?? [];
      const bundle =
        assets.find((a) => a.name && a.name.toLowerCase() === 'web-bundle.zip')?.browser_download_url ?? null;
      const apk =
        assets.find((a) => a.name && a.name.toLowerCase().endsWith('.apk'))?.browser_download_url ?? null;
      const exe =
        assets.find((a) => a.name && a.name.toLowerCase() === 'escape-order-42.exe')?.browser_download_url ?? null;
      const setupExe =
        assets.find((a) => a.name && a.name.toLowerCase().endsWith('-setup.exe'))?.browser_download_url ?? null;

      const hasPlatformAsset = wantWindows ? Boolean(exe || setupExe) : Boolean(bundle || apk);
      if (!hasPlatformAsset) continue;

      return {
        available: isNewerVersion(ver, current),
        currentVersion: current,
        latestVersion: ver,
        bundleUrl: bundle,
        apkUrl: apk,
        exeUrl: exe,
        setupExeUrl: setupExe,
        releaseUrl: data.html_url || fallback.releaseUrl,
        notes: (data.body || '').slice(0, 260),
      };
    }
    const pagesRes = await checkViaPagesVersionJsonFallback(current, wantWindows);
    return pagesRes ?? fallback;
  } catch {
    const pagesRes = await checkViaPagesVersionJsonFallback(current, wantWindows);
    return pagesRes ?? fallback;
  }
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  await initInstalledVersion();
  const current = getInstalledVersion();
  const fallback: UpdateInfo = {
    available: false,
    currentVersion: current,
    latestVersion: current,
    bundleUrl: null,
    apkUrl: null,
    exeUrl: null,
    setupExeUrl: null,
    releaseUrl: 'https://github.com/Luuke42/order42/releases/latest',
    notes: '',
  };

  // Never check or display update prompts on web browsers
  if (!isNativeInstallApp()) {
    return fallback;
  }

  // 1. Native Windows EXE (Tauri v2): rate-limit-free Rust check + PE asset verification
  const tauri = getTauriCore();
  if (tauri) {
    try {
      const res = await tauri.invoke<{
        available: boolean;
        currentVersion: string;
        latestVersion: string;
        exeUrl: string | null;
        setupExeUrl: string | null;
        releaseUrl: string;
        notes: string;
      }>('check_desktop_update');
      if (res && res.latestVersion && Boolean(res.exeUrl || res.setupExeUrl)) {
        return {
          available: isNewerVersion(res.latestVersion, current),
          currentVersion: current,
          latestVersion: res.latestVersion,
          bundleUrl: null,
          apkUrl: null,
          exeUrl: res.exeUrl ?? null,
          setupExeUrl: res.setupExeUrl ?? null,
          releaseUrl: res.releaseUrl || fallback.releaseUrl,
          notes: res.notes || '',
        };
      }
    } catch {}
    return checkViaRestApiFallback(current, true);
  }

  // 2. Native Android APK: rate-limit-free Java version.json check (with REST fallback for older APK shells)
  const android = getAndroidBridge();
  if (android && typeof android.checkUpdateNative === 'function') {
    try {
      const nativeRes = await new Promise<UpdateInfo | null>((resolve) => {
        const timer = window.setTimeout(() => resolve(null), 9000);
        const w = window as unknown as {
          __onNativeUpdateCheck?: (r: {
            available?: boolean;
            currentVersion?: string;
            latestVersion?: string;
            bundleUrl?: string | null;
            apkUrl?: string | null;
            releaseUrl?: string;
          }) => void;
        };
        w.__onNativeUpdateCheck = (r) => {
          window.clearTimeout(timer);
          if (!r || !r.latestVersion) {
            resolve(null);
            return;
          }
          const lat = r.latestVersion.replace(/^v/i, '').trim();
          resolve({
            available: isNewerVersion(lat, current) && Boolean(r.bundleUrl || r.apkUrl),
            currentVersion: current,
            latestVersion: lat,
            bundleUrl: r.bundleUrl ?? null,
            apkUrl: r.apkUrl ?? null,
            exeUrl: null,
            setupExeUrl: null,
            releaseUrl: r.releaseUrl || fallback.releaseUrl,
            notes: '',
          });
        };
        android.checkUpdateNative!();
      });
      if (nativeRes) return nativeRes;
    } catch {}
  }

  return checkViaRestApiFallback(current, false);
}

function startDesktopProgressPolling(): void {
  const tauri = getTauriCore();
  if (!tauri) return;
  if (desktopPollTimer) window.clearInterval(desktopPollTimer);
  desktopPollTimer = window.setInterval(async () => {
    try {
      const p = await tauri.invoke<UpdateProgress>('get_desktop_update_progress');
      if (!p) return;
      emitProgress(p);
      if (p.state === 'error' || p.state === 'idle') {
        window.clearInterval(desktopPollTimer);
        desktopPollTimer = 0;
      }
    } catch {
      window.clearInterval(desktopPollTimer);
      desktopPollTimer = 0;
    }
  }, 140);
}

export async function triggerUpdateInstall(info: UpdateInfo): Promise<void> {
  // 1. Native Windows EXE self-update
  const tauri = getTauriCore();
  if (tauri) {
    const dispVer = formatDisplayVersion(info.latestVersion);
    emitProgress({
      state: 'downloading',
      pct: 2,
      message: `Connecting to GitHub Releases for ${dispVer}...`,
      error: '',
    });
    try {
      await tauri.invoke<boolean>('start_desktop_update', {
        exeUrl: info.exeUrl,
        setupExeUrl: info.setupExeUrl,
        version: info.latestVersion,
      });
      startDesktopProgressPolling();
    } catch (err) {
      const msg = (err as Error)?.message || String(err);
      emitProgress({
        state: 'error',
        pct: 0,
        message: `Update failed: ${msg}`,
        error: msg,
      });
    }
    return;
  }

  // 2. Native Android APK in-app OTA web-bundle update
  const native = getAndroidBridge();
  if (!native) return;
  if (native.installWebUpdate && info.bundleUrl) {
    gotNativeAndroidProgress = false;
    const dispVer = formatDisplayVersion(info.latestVersion);
    emitProgress({
      state: 'downloading',
      pct: 5,
      message: `Downloading ${dispVer}...`,
      error: '',
    });
    // Smooth estimated progress bar fallback for pre-v0.17 APK shells that do not stream byte progress
    if (legacyAndroidEstTimer) window.clearInterval(legacyAndroidEstTimer);
    let est = 6;
    legacyAndroidEstTimer = window.setInterval(() => {
      if (gotNativeAndroidProgress) {
        window.clearInterval(legacyAndroidEstTimer);
        legacyAndroidEstTimer = 0;
        return;
      }
      est = Math.min(88, est + (est < 50 ? 4 : 2));
      emitProgress({
        state: 'downloading',
        pct: est,
        message: `Downloading & applying ${dispVer}... ${est}%`,
        error: '',
      });
    }, 450);

    native.installWebUpdate(info.bundleUrl, info.latestVersion);
    return;
  }
  if (native.installApk && info.apkUrl) {
    native.installApk(info.apkUrl, info.latestVersion);
  }
}
