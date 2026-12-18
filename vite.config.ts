import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface BuildChangelogEntry {
  hash: string;
  date: string;
  version: string;
  title: string;
  items: string[];
  isLatest: boolean;
}

function toPlainAscii(raw: string): string {
  return raw
    .replace(/[\u2014\u2013]/g, '--')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00E4/g, 'ae')
    .replace(/\u00F6/g, 'oe')
    .replace(/\u00FC/g, 'ue')
    .replace(/\u00C4/g, 'Ae')
    .replace(/\u00D6/g, 'Oe')
    .replace(/\u00DC/g, 'Ue')
    .replace(/\u00DF/g, 'ss')
    .replace(/[^\x20-\x7E\n]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function sanitizeChangelogText(raw: string): string {
  const noSpoilers = raw
    .replace(/Darth\s*Jar\s*Jar/gi, 'Secret Finale Boss')
    .replace(/Jar\s*Jar/gi, 'Secret Boss')
    .replace(/Thrawn\s*Fakeout/gi, 'Act IV Finale Twist');
  return toPlainAscii(noSpoilers);
}

function splitSubjectItems(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[') {
      depth++;
      cur += ch;
      continue;
    }
    if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
      cur += ch;
      continue;
    }
    if (depth === 0) {
      if (text.startsWith(', ', i)) {
        const part = cur.trim();
        if (part) out.push(part);
        cur = '';
        i += 1;
        continue;
      }
      if (text.startsWith(' + ', i) || text.startsWith(' & ', i)) {
        const part = cur.trim();
        if (part) out.push(part);
        cur = '';
        i += 2;
        continue;
      }
    }
    cur += ch;
  }
  const tail = cur.trim();
  if (tail) out.push(tail);
  return out;
}

function readGitChangelog(): BuildChangelogEntry[] {
  try {
    const raw = execFileSync(
      'git',
      ['log', '-n', '40', '--date=format:%Y-%m-%d %H:%M', '--pretty=format:%h%x1f%ad%x1f%s%x1f%b%x1e'],
      { cwd: __dirname, encoding: 'utf8' },
    );
    const records = raw
      .split('\x1e')
      .map((r) => r.trim())
      .filter((r) => r.length > 0);
    const entries: BuildChangelogEntry[] = [];
    for (let idx = 0; idx < records.length; idx++) {
      const fields = records[idx].split('\x1f');
      const hash = sanitizeChangelogText(fields[0] ?? '').slice(0, 12);
      const date = sanitizeChangelogText(fields[1] ?? '');
      const cleanSubject = sanitizeChangelogText((fields[2] ?? '').replace(/\r?\n/g, ' '));
      const rawBody = fields[3] ?? '';
      if (!hash || !cleanSubject) continue;

      const verMatch = cleanSubject.match(/\bv\d+\.\d+(?:\.\d+)?\b/i);
      const version = verMatch ? verMatch[0].toLowerCase() : '';

      const bodyBullets = rawBody
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /^[-*]\s+/.test(line))
        .map((line) => sanitizeChangelogText(line.replace(/^[-*]\s+/, '')))
        .filter((line) => line.length > 0);

      let items: string[] = [];
      if (bodyBullets.length > 0) {
        items = bodyBullets;
      } else {
        const colonIdx = cleanSubject.indexOf(':');
        const dashIdx = cleanSubject.indexOf(' - ');
        let detail = '';
        if (colonIdx >= 0 && (dashIdx < 0 || colonIdx < dashIdx)) {
          detail = cleanSubject.slice(colonIdx + 1).trim();
          const subDash = detail.indexOf(' - ');
          if (subDash >= 0 && subDash < 28) {
            detail = detail.slice(subDash + 3).trim();
          }
        } else if (dashIdx >= 0) {
          detail = cleanSubject.slice(dashIdx + 3).trim();
        }
        const parsed = detail ? splitSubjectItems(detail) : [];
        items = parsed.length > 0 ? parsed : [cleanSubject];
      }

      entries.push({
        hash,
        date,
        version,
        title: cleanSubject,
        items,
        isLatest: idx === 0,
      });
    }
    return entries;
  } catch {
    return [];
  }
}

function scanAvailableFotgSfx(): string[] {
  try {
    const dir = path.resolve(__dirname, 'public/assets/fotg/sfx');
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => /\.(mp3|ogg|wav)$/i.test(f))
      .sort();
  } catch {
    return [];
  }
}

// Relative base so the built game works on GitHub Pages, Android WebViewAssetLoader, and Tauri v2.
export default defineConfig(({ mode }) => {
  const buildVer = process.env.VITE_APP_VERSION || process.env.npm_package_version || '0.25.0';
  const buildTag = buildVer.startsWith('v') ? buildVer : `v${buildVer}`;
  const rawPlatform = (process.env.VITE_PLATFORM || '').trim().toLowerCase();
  const isPcBuild = mode === 'pc' || rawPlatform === 'pc';
  const buildPlatform: 'pc' | 'android' | 'web' = isPcBuild
    ? 'pc'
    : rawPlatform === 'android'
      ? 'android'
      : 'web';
  const platformSuffix = buildPlatform === 'pc' ? 'p' : buildPlatform === 'android' ? 'a' : 'w';
  const displayVer = `v${buildVer.replace(/^v/i, '').replace(/[a-z]+$/i, '')}${platformSuffix}`;
  const availableFotgSfx = scanAvailableFotgSfx();
  const gitChangelog = readGitChangelog();
  return {
    base: './',
    define: {
      __APP_BUILD_VERSION__: JSON.stringify(buildVer),
      __ASSET_BUILD_STAMP__: JSON.stringify(String(Date.now())),
      __EO42_PC_BUILD__: JSON.stringify(isPcBuild),
      __EO42_BUILD_PLATFORM__: JSON.stringify(buildPlatform),
      __AVAILABLE_FOTG_SFX__: JSON.stringify(availableFotgSfx),
      __GIT_CHANGELOG__: JSON.stringify(gitChangelog),
    },
    plugins: [
      {
        name: 'stamp-bundle-version',
        transformIndexHtml(html) {
          return html
            .replace(/src="(\.\/assets\/game\.js)"/g, `src="$1?v=${encodeURIComponent(buildVer)}"`)
            .replace(/(id="versionBadge"[^>]*>)v[^<]+(<)/, `$1${displayVer}$2`)
            .replace(/(id="changelogBuildVer"[^>]*>)Build v[^<]+(<)/, `$1Build ${displayVer}$2`);
        },
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'version.json',
            source: JSON.stringify(
              {
                name: 'Escape Order 42',
                version: buildVer,
                displayVersion: displayVer,
                platform: buildPlatform,
                tag: buildTag,
                apk: 'Escape-Order-42.apk',
                bundle: 'web-bundle.zip',
                exe: 'Escape-Order-42.exe',
                pcExe: 'Escape-Order-42-PC.exe',
                setupExe: 'Escape-Order-42-Setup.exe',
              },
              null,
              2,
            ),
          });
        },
      },
    ],
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          entryFileNames: 'assets/game.js',
          chunkFileNames: 'assets/[name].js',
          assetFileNames: 'assets/[name][extname]',
        },
      },
    },
  };
});
