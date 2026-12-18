import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function ok(name, detail = '') {
  passed++;
  console.log(`[PASS] ${name}${detail ? ' -- ' + detail : ''}`);
}

function fail(name, errors) {
  failed++;
  console.error(`[FAIL] ${name}`);
  const list = Array.isArray(errors) ? errors : [errors];
  for (const e of list.slice(0, 30)) {
    console.error(`       - ${e}`);
  }
  if (list.length > 30) {
    console.error(`       ... and ${list.length - 30} more`);
  }
}

function walkFiles(dir, extFilter) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, extFilter));
    } else if (!extFilter || full.endsWith(extFilter)) {
      out.push(full);
    }
  }
  return out;
}

function rel(p) {
  return path.relative(ROOT, p).replace(/\\/g, '/');
}

function stripComments(line) {
  const idx = line.indexOf('//');
  return idx >= 0 ? line.slice(0, idx) : line;
}

const tsFiles = walkFiles(path.join(ROOT, 'src'), '.ts');

// ---------------------------------------------------------------------------
// 1. Static WebGL2 Anti-Stutter Linter across src/
// ---------------------------------------------------------------------------
{
  const lightVisErrors = [];
  const lightVisRe =
    /\b([A-Za-z0-9_]*(?:Light|light|hangarSpot|hangarFill|deckCeilingKey|deckWarmBack|zamBeacon|coruscantPlanetBounce)|sun|hemi|flashlight|squadBeamLight|muzzleLight|envLight1|envLight2)\.visible\s*=/;
  for (const f of tsFiles) {
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const code = stripComments(lines[i]);
      if (lightVisRe.test(code)) {
        lightVisErrors.push(`${rel(f)}:${i + 1}: ${lines[i].trim()}`);
      }
    }
  }
  if (lightVisErrors.length === 0) ok('WebGL2 Lint: Zero Light .visible mutations');
  else fail('WebGL2 Lint: Zero Light .visible mutations', lightVisErrors);
}

{
  const fogNullErrors = [];
  const fogNullRe = /\.fog\s*=\s*null\b/;
  for (const f of tsFiles) {
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const code = stripComments(lines[i]);
      if (fogNullRe.test(code)) {
        fogNullErrors.push(`${rel(f)}:${i + 1}: ${lines[i].trim()}`);
      }
    }
  }
  if (fogNullErrors.length === 0) ok('WebGL2 Lint: Zero .fog = null assignments');
  else fail('WebGL2 Lint: Zero .fog = null assignments', fogNullErrors);
}

{
  const allowedFogFiles = new Set([
    'src/game.ts',
    'src/ui/saberWorkbench.ts',
    'src/ui/menuPreview3d.ts',
  ]);
  const fogAllocErrors = [];
  const fogNewRe = /\bnew\s+THREE\.Fog(?:Exp2)?\s*\(/;
  for (const f of tsFiles) {
    const r = rel(f);
    if (allowedFogFiles.has(r)) continue;
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const code = stripComments(lines[i]);
      if (fogNewRe.test(code)) {
        fogAllocErrors.push(`${r}:${i + 1}: ${lines[i].trim()}`);
      }
    }
  }
  if (fogAllocErrors.length === 0) ok('WebGL2 Lint: Single permanent FogExp2 (no runtime Fog allocations)');
  else fail('WebGL2 Lint: Single permanent FogExp2 (no runtime Fog allocations)', fogAllocErrors);
}

{
  const humanoidPath = path.join(ROOT, 'src/entities/humanoid.ts');
  const humanoidSrc = fs.readFileSync(humanoidPath, 'utf8');
  const badLightRe = /\bnew\s+THREE\.(Point|Spot|Directional)Light\s*\(/;
  const lines = humanoidSrc.split(/\r?\n/);
  const errs = [];
  for (let i = 0; i < lines.length; i++) {
    if (badLightRe.test(stripComments(lines[i]))) {
      errs.push(`src/entities/humanoid.ts:${i + 1}: ${lines[i].trim()}`);
    }
  }
  if (errs.length === 0) ok('WebGL2 Lint: Zero Point/Spot/DirectionalLight in humanoid.ts');
  else fail('WebGL2 Lint: Zero Point/Spot/DirectionalLight in humanoid.ts', errs);
}

{
  // Audit scene.onBeforeRender hooks and atmosphere callbacks for unconditional shadow.camera.updateProjectionMatrix() or new THREE.Fog
  const hookErrors = [];
  for (const f of tsFiles) {
    const r = rel(f);
    const txt = fs.readFileSync(f, 'utf8');
    if (!txt.includes('onBeforeRender')) continue;
    const lines = txt.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const code = stripComments(lines[i]);
      if (/\bnew\s+THREE\.Fog(?:Exp2)?\s*\(/.test(code) && r !== 'src/game.ts') {
        hookErrors.push(`${r}:${i + 1}: Fog allocation in file with onBeforeRender hook`);
      }
      if (/sc\.updateProjectionMatrix\s*\(\)/.test(code)) {
        // Verify guarded by bounds-change / mode-change check or one-time enter()/exit() lifecycle
        const ctx = lines.slice(Math.max(0, i - 40), i).join('\n');
        const hasGuard =
          /sc\.left\s*!==|sc\.right\s*!==|deathStarShadowMode\s*===\s*mode|if\s*\(!this\.active\)|\bexit\s*\([^)]*\)\s*:|\benter\s*\([^)]*\)\s*:/.test(ctx);
        if (!hasGuard) {
          hookErrors.push(`${r}:${i + 1}: Unconditional shadow camera updateProjectionMatrix()`);
        }
      }
    }
  }
  if (hookErrors.length === 0) ok('WebGL2 Lint: onBeforeRender & shadow projection guards clean');
  else fail('WebGL2 Lint: onBeforeRender & shadow projection guards clean', hookErrors);
}

{
  const gameSrc = fs.readFileSync(path.join(ROOT, 'src/game.ts'), 'utf8');
  const startIdx = gameSrc.indexOf('async prepareAndVerifyMission');
  const endIdx = startIdx >= 0 ? gameSrc.indexOf('startCampaign(', startIdx) : -1;
  const body = startIdx >= 0 && endIdx > startIdx ? gameSrc.slice(startIdx, endIdx) : '';
  const hasPreload = body.includes('preloadFotgForMap') && body.includes('Promise.all(preloadTasks)');
  if (hasPreload) ok('WebGL2 Lint: prepareAndVerifyMission awaits preloadFotgForMap');
  else fail('WebGL2 Lint: prepareAndVerifyMission awaits preloadFotgForMap', 'Missing preloadFotgForMap await in src/game.ts');
}

// ---------------------------------------------------------------------------
// 2. Plain ASCII ONLY check (zero bytes > 127)
// ---------------------------------------------------------------------------
{
  const asciiTargets = [
    ...tsFiles,
    path.join(ROOT, 'index.html'),
    path.join(ROOT, 'vite.config.ts'),
    path.join(ROOT, 'AGENTS.md'),
    path.join(ROOT, 'scripts/selftest.mjs'),
    path.join(ROOT, 'scripts/blender_overnight.py'),
    path.join(ROOT, 'docs/combat_design_notes.md'),
    path.join(ROOT, 'docs/BLENDER_OVERNIGHT_PLAN.md'),
  ];
  const asciiErrors = [];
  for (const f of asciiTargets) {
    if (!fs.existsSync(f)) {
      asciiErrors.push(`Missing required file: ${rel(f)}`);
      continue;
    }
    const buf = fs.readFileSync(f);
    let count = 0;
    let firstLine = 1;
    let foundFirst = false;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 0x0a && !foundFirst) firstLine++;
      if (buf[i] > 127) {
        count++;
        foundFirst = true;
      }
    }
    if (count > 0) {
      asciiErrors.push(`${rel(f)}:${firstLine} (${count} non-ASCII bytes)`);
    }
  }
  if (asciiErrors.length === 0) ok('Plain ASCII Check', `${asciiTargets.length} files verified (0 bytes > 127)`);
  else fail('Plain ASCII Check', asciiErrors);
}

// ---------------------------------------------------------------------------
// 3. Act IV Finale Spoiler Guard (Showcase & built __GIT_CHANGELOG__)
// ---------------------------------------------------------------------------
{
  const spoilerPattern = new RegExp('darth\\s*jar\\s*jar|jar\\s*jar|thrawn\\s*fakeout', 'i');
  const spoilerErrors = [];
  const showcasePath = path.join(ROOT, 'src/ui/menuPreview3d.ts');
  const showcaseLines = fs.readFileSync(showcasePath, 'utf8').split(/\r?\n/);
  for (let i = 0; i < showcaseLines.length; i++) {
    if (spoilerPattern.test(showcaseLines[i])) {
      spoilerErrors.push(`src/ui/menuPreview3d.ts:${i + 1}: spoiler term found in Showcase`);
    }
  }

  for (const docRel of ['docs/combat_design_notes.md', 'docs/BLENDER_OVERNIGHT_PLAN.md', 'scripts/blender_overnight.py']) {
    const docPath = path.join(ROOT, docRel);
    if (fs.existsSync(docPath)) {
      const docLines = fs.readFileSync(docPath, 'utf8').split(/\r?\n/);
      for (let i = 0; i < docLines.length; i++) {
        if (spoilerPattern.test(docLines[i])) {
          spoilerErrors.push(`${docRel}:${i + 1}: spoiler term found`);
        }
      }
    }
  }

  const distBundle = path.join(ROOT, 'dist/assets/game.js');
  let checkedDist = false;
  if (fs.existsSync(distBundle)) {
    checkedDist = true;
    const bundleTxt = fs.readFileSync(distBundle, 'utf8');
    // Match BOTH unminified ("hash":...) AND esbuild-minified (hash:...,isLatest:!0|!1|true|false) __GIT_CHANGELOG__ chunks
    const clMatches =
      bundleTxt.match(/\[\{(?:"hash"|hash):"[0-9a-f]{4,12}",(?:"date"|date):".*?(?:"isLatest"|isLatest):(?:!0|!1|true|false)\}\]/g) || [];
    for (const chunk of clMatches) {
      if (spoilerPattern.test(chunk)) {
        spoilerErrors.push('dist/assets/game.js: spoiler term found in embedded __GIT_CHANGELOG__');
      }
    }
  }

  if (spoilerErrors.length === 0) {
    ok('Spoiler Guard', checkedDist ? 'Showcase + dist/assets/game.js changelog clean' : 'Showcase clean (dist not built yet)');
  } else {
    fail('Spoiler Guard', spoilerErrors);
  }
}

// ---------------------------------------------------------------------------
// 4. Version Sync Check
// ---------------------------------------------------------------------------
{
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const expected = pkg.version;
  const expectedWebBadge = `${expected}w`;
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const updaterTs = fs.readFileSync(path.join(ROOT, 'src/core/updater.ts'), 'utf8');
  const viteCfg = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
  const tauriConf = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'));
  const cargoToml = fs.readFileSync(path.join(ROOT, 'src-tauri/Cargo.toml'), 'utf8');
  const buildGradle = fs.readFileSync(path.join(ROOT, 'android/app/build.gradle'), 'utf8');

  const badgeMatch = indexHtml.match(/id="versionBadge"[^>]*>v([^<]+)</);
  const clVerMatch = indexHtml.match(/id="changelogBuildVer"[^>]*>Build v([^<]+)</);
  const queryMatch = indexHtml.match(/\.\/dist\/assets\/game\.js\?v=([^'"]+)/);
  const updaterMatch = updaterTs.match(/APP_VERSION\s*=[\s\S]*?:\s*'([^']+)'/);
  const viteMatch = viteCfg.match(/npm_package_version\s*\|\|\s*'([^']+)'/);
  const cargoMatch = cargoToml.match(/^version\s*=\s*"([^"]+)"/m);
  const gradleMatch = buildGradle.match(/appVersionName\s*=\s*System\.getenv\("APP_VERSION"\)\s*\?:\s*"([^"]+)"/);

  const verErrors = [];
  if (!badgeMatch || badgeMatch[1] !== expectedWebBadge) verErrors.push(`index.html #versionBadge = ${badgeMatch?.[1]} (expected ${expectedWebBadge})`);
  if (!clVerMatch || clVerMatch[1] !== expectedWebBadge) verErrors.push(`index.html #changelogBuildVer = ${clVerMatch?.[1]} (expected ${expectedWebBadge})`);
  if (!queryMatch || queryMatch[1] !== expected) verErrors.push(`index.html ?v= = ${queryMatch?.[1]} (expected ${expected})`);
  if (!updaterMatch || updaterMatch[1] !== expected) verErrors.push(`src/core/updater.ts fallback = ${updaterMatch?.[1]} (expected ${expected})`);
  if (!viteMatch || viteMatch[1] !== expected) verErrors.push(`vite.config.ts fallback = ${viteMatch?.[1]} (expected ${expected})`);
  if (tauriConf.version !== expected) verErrors.push(`src-tauri/tauri.conf.json = ${tauriConf.version} (expected ${expected})`);
  if (!cargoMatch || cargoMatch[1] !== expected) verErrors.push(`src-tauri/Cargo.toml = ${cargoMatch?.[1]} (expected ${expected})`);
  if (!gradleMatch || gradleMatch[1] !== expected) verErrors.push(`android/app/build.gradle = ${gradleMatch?.[1]} (expected ${expected})`);

  const distVerPath = path.join(ROOT, 'dist/version.json');
  let checkedDistVer = false;
  if (fs.existsSync(distVerPath)) {
    checkedDistVer = true;
    const distVer = JSON.parse(fs.readFileSync(distVerPath, 'utf8'));
    if (distVer.version !== expected) {
      verErrors.push(`dist/version.json = ${distVer.version} (expected ${expected})`);
    }
    const platSuffix = distVer.platform === 'pc' ? 'p' : distVer.platform === 'android' ? 'a' : 'w';
    const expectedDisp = `v${expected}${platSuffix}`;
    if (distVer.displayVersion !== expectedDisp) {
      verErrors.push(`dist/version.json displayVersion = ${distVer.displayVersion} (expected ${expectedDisp})`);
    }
  }

  if (verErrors.length === 0) {
    ok('Version Sync', `v${expected} (p/a/w)${checkedDistVer ? ' (+ dist/version.json)' : ''}`);
  } else {
    fail('Version Sync', verErrors);
  }
}

// ---------------------------------------------------------------------------
// 5. GLB Binary Integrity Check
// ---------------------------------------------------------------------------
{
  const specs = [
    { file: 'public/assets/fotg/mace_windu.glb', minMeshes: 1, minJoints: 20 },
    { file: 'public/assets/campaign/' + 'darth_' + 'jar_jar.glb', minMeshes: 1, minJoints: 20 },
    { file: 'public/assets/campaign/inquisitor_body.glb', minMeshes: 1, minJoints: 50 },
    { file: 'public/assets/rc/b1_droid.glb', minMeshes: 10, minJoints: 50 },
    { file: 'public/assets/fotg/v-wing.glb', minMeshes: 1, minJoints: 0 },
    { file: 'public/assets/fotg/atat.glb', minMeshes: 1, minJoints: 0 },
    { file: 'public/assets/fotg/atst.glb', minMeshes: 1, minJoints: 0 },
    { file: 'public/assets/fotg/atte.glb', minMeshes: 1, minJoints: 50 },
    { file: 'public/assets/fotg/hailfire.glb', minMeshes: 1, minJoints: 0 },
  ];
  const glbErrors = [];
  for (const s of specs) {
    const full = path.join(ROOT, s.file);
    if (!fs.existsSync(full)) {
      glbErrors.push(`Missing GLB: ${s.file}`);
      continue;
    }
    const buf = fs.readFileSync(full);
    if (buf.length < 28) {
      glbErrors.push(`Truncated GLB: ${s.file}`);
      continue;
    }
    const magic = buf.toString('ascii', 0, 4);
    const version = buf.readUInt32LE(4);
    const totalLen = buf.readUInt32LE(8);
    const jsonLen = buf.readUInt32LE(12);
    const jsonType = buf.readUInt32LE(16);
    if (magic !== 'glTF' || version !== 2 || jsonType !== 0x4e4f534a || totalLen > buf.length) {
      glbErrors.push(`Invalid glTF2 header in ${s.file} (magic=${magic}, v=${version})`);
      continue;
    }
    try {
      const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
      const meshCount = (json.meshes || []).length;
      const jointCount = (json.skins || []).reduce((acc, sk) => acc + (sk.joints || []).length, 0);
      if (meshCount < s.minMeshes || jointCount < s.minJoints) {
        glbErrors.push(`${s.file}: meshes=${meshCount} (min ${s.minMeshes}), joints=${jointCount} (min ${s.minJoints})`);
      }
    } catch (err) {
      glbErrors.push(`${s.file}: JSON parse error (${err.message})`);
    }
  }
  if (glbErrors.length === 0) ok('GLB Integrity Check', `${specs.length} core binary glTF2 assets validated`);
  else fail('GLB Integrity Check', glbErrors);
}

// ---------------------------------------------------------------------------
// 6. Tython Grounding & Zero Fake Horizon-Drop Check
// ---------------------------------------------------------------------------
{
  const tyWorld = fs.readFileSync(path.join(ROOT, 'src/missions/tythonWorld.ts'), 'utf8');
  const tyVis = fs.readFileSync(path.join(ROOT, 'src/missions/tythonVisuals.ts'), 'utf8');
  const tyErrors = [];
  if (!/export\s+function\s+tythonWalkableHeight\s*\(/.test(tyWorld)) {
    tyErrors.push('src/missions/tythonWorld.ts missing export function tythonWalkableHeight');
  }
  const floorMatch = tyWorld.match(/export\s+function\s+tythonFloorAt[\s\S]*?\n\}/);
  if (!floorMatch || !floorMatch[0].includes('tythonWalkableHeight')) {
    tyErrors.push('tythonFloorAt does not delegate to tythonWalkableHeight');
  }
  if (tyVis.includes('129600.0') || tyVis.includes('0.000024')) {
    tyErrors.push('src/missions/tythonVisuals.ts still contains fake horizon-drop constant (129600.0 / 0.000024)');
  }
  if (tyErrors.length === 0) ok('Tython Grounding Check', 'tythonWalkableHeight wired & zero fake horizon-drop');
  else fail('Tython Grounding Check', tyErrors);
}

// ---------------------------------------------------------------------------
// 7. Git Hygiene Check (bmx-streets-mods/ MUST NOT be staged)
// ---------------------------------------------------------------------------
{
  try {
    const staged = execFileSync('git', ['diff', '--cached', '--name-only'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    const bad = staged
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.startsWith('bmx-streets-mods'));
    if (bad.length === 0) ok('Git Hygiene Check', 'bmx-streets-mods/ not staged');
    else fail('Git Hygiene Check', bad.map((s) => `Forbidden staged path: ${s}`));
  } catch (err) {
    fail('Git Hygiene Check', `git diff --cached failed: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// 8. Zero Local Folder Paths Check (no workstation paths in repo)
// ---------------------------------------------------------------------------
{
  const localPathPattern = new RegExp(
    '[A-Za-z]:[\\\\/]+Users[\\\\/]|/Users/[A-Za-z0-9._-]+/|/home/[A-Za-z0-9._-]+/|' +
      'lroe' + 'sele|' + 'IVV' + '5NET|' + 'order42' + '_assets',
    'i'
  );
  const pathTargets = [
    ...tsFiles,
    path.join(ROOT, 'index.html'),
    path.join(ROOT, 'vite.config.ts'),
    path.join(ROOT, 'AGENTS.md'),
    path.join(ROOT, 'scripts/selftest.mjs'),
    path.join(ROOT, 'scripts/blender_overnight.py'),
    path.join(ROOT, 'docs/combat_design_notes.md'),
    path.join(ROOT, 'docs/BLENDER_OVERNIGHT_PLAN.md'),
  ];
  const pathErrors = [];
  for (const f of pathTargets) {
    if (!fs.existsSync(f)) continue;
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (localPathPattern.test(lines[i])) {
        pathErrors.push(`${rel(f)}:${i + 1}: local filesystem path leaked`);
      }
    }
  }
  if (pathErrors.length === 0) ok('Zero Local Paths Check', `${pathTargets.length} files clean`);
  else fail('Zero Local Paths Check', pathErrors);
}

console.log(`\nSelftest summary: ${passed} passed, ${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
