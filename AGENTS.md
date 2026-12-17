# Escape Order 42 -- Permanent Agent Engineering Rulebook

All coding agents modifying this repository MUST obey Rules 1 through 5 at all times.
Violations are caught automatically by `npm run selftest` (`scripts/selftest.mjs`) before commit or push.

---

## Rule 1 -- Zero Runtime WebGL2 Shader Recompiles

1. **Permanent Scene-Root Lights ONLY**:
   - Mount every `THREE.PointLight`, `THREE.SpotLight`, `THREE.DirectionalLight`, and `THREE.HemisphereLight` ONCE permanently at `scene` root during boot or mission construction.
   - NEVER place lights inside toggleable `THREE.Group`s, character/weapon rigs (`src/entities/humanoid.ts`), or hide/destroy lights at runtime.
   - NEVER assign `light.visible = true/false` on any light (`sun`, `hemi`, `hangarLight`, `*Light`, etc.). Keep every light `visible = true` forever and modulate `.intensity = 0` when inactive.
   - In every mission/mode loop that hides Meridian Isle `scene.children`, ALWAYS exempt `(child as THREE.Light).isLight` and light targets (`child.userData?.isLightTarget` / `sun.target`). Zero Meridian light intensities via `world.setIslandLightsActive(false)` instead.
2. **Single Permanent `THREE.FogExp2` Instance**:
   - `Game` initializes `this.scene.fog = new THREE.FogExp2(0xbcd3e6, 0.00045)` ONCE at boot.
   - NEVER set `scene.fog = null` and NEVER construct `new THREE.Fog(...)` or `new THREE.FogExp2(...)` outside approved isolated secondary scenes (`src/game.ts`, `src/ui/saberWorkbench.ts`, `src/ui/menuPreview3d.ts`).
   - Always mutate fog in-place via `game.setSceneFog(color, density)`. Convert legacy linear fog far distances via `2.4 / Math.max(120, far)` and use density `0.000005` for deep space. Save/restore fog as `{ color: number; density: number }` via `game.getSceneFogState()`.

---

## Rule 2 -- Zero Lazy Runtime GPU, Audio, or Terrain Stutters

1. **Preload Map Assets Behind the Loading Screen**:
   - `Game.prepareAndVerifyMission()` MUST await `preloadFotgForMap(mapId, this.isMobileGraphics)` for ALL Starship Assault maps (including `geonosis`) and Rogue Squadron / Jedi Starfighter / Podrace missions, plus finish attaching any pending lazy models BEFORE `warmTex(...)` and `renderer.compile(scene, camera)`.
2. **First-Keypress GPU & Audio Pre-Warm**:
   - Call `this.audio.init()` behind `prepareAndVerifyMission()` so WebAudio waveshapers, noise buffers, and reverb impulses are pre-built before gameplay begins.
   - Pre-warm shared starfighter weapon/ability/flare/honeycomb textures & materials (`prewarmShipFx`), pooled `Bolts`, active ship `preloadCockpit()`, and `Player` saber/Force materials behind the loader so first fire, boost, camera toggle, S-foil toggle, or Force input causes zero shader compiles or texture uploads.
3. **DRS Post-Load Grace Window & Hysteresis**:
   - Maintain a `3.5s` `perfGraceT` grace window after mission load and after unpausing during which all DRS & auto-tier switches are skipped.
   - Ignore isolated single-frame OS spikes (`rawDt > 0.12`) and use generous hysteresis (`lowSec >= 2.5`, `highSec >= 6.0` on PC) so render targets never thrash.
4. **Zero-Alloc `onBeforeRender` & Fast Terrain Updates**:
   - `scene.onBeforeRender` hooks and atmosphere callbacks MUST allocate zero `THREE.Fog*` / `THREE.Color` instances and MUST ONLY call `shadow.camera.updateProjectionMatrix()` when shadow frustum bounds (`left/right/top/bottom/near/far`) actually changed.
   - Do not run heavy full-mesh `computeVertexNormals()` or valley-AO rebuilds during player traversal; use coarse snap steps (`snap >= 28`) and inline finite-difference normals.

---

## Rule 3 -- Grounding, Colliders & Asset Integrity

1. **Walkable Raised Platforms**:
   - Every raised stone dais, ziggurat, house floor, altar, and landing pad MUST have a matching walkable surface height / collider (e.g., `tythonWalkableHeight(x, z)` wired into `tythonFloorAt`, `Game.phys`, `Ship.placeLanded`, and `TythonGroundUnit`). Characters, speeders, podracers, and landed starfighters must always rest cleanly ON TOP of stone & pad decks.
2. **No Fake Horizon-Drop Mismatches**:
   - Never apply visual-only vertex horizon-drop offsets (`129600.0` / `0.000024`) that desynchronize rendered terrain from physics heightmaps.
3. **Articulated & Grounded Rigs**:
   - Rigged characters and droids (e.g., 53-bone `B1DroidRigController`) must be posed via their skeleton bones rather than tilting root pivots like rigid planks.
   - Keep all core GLB assets valid binary glTF 2.0 files with intact meshes and skin joints.

---

## Rule 4 -- Controls, Canon & Repository Hygiene

1. **Complete Gamepad Navigation**:
   - Every menu, sub-view, 3D Showcase, Lightsaber Workbench, Hangar Selector, and Dialogue overlay must support full gamepad + keyboard navigation.
2. **Canonical Ships & Content per Era**:
   - Keep Clone Wars vs. Galactic Civil War eras, ships, and loadouts faithful to canon.
3. **Plain ASCII ONLY (`<= 127`)**:
   - Every `.ts` file in `src/`, `index.html`, `vite.config.ts`, `AGENTS.md`, and `scripts/selftest.mjs` MUST contain strictly 7-bit ASCII bytes (`0x00..0x7F`). Use `ae/oe/ue/ss`, `--`, `+/-`, `~`, `x` instead of Unicode glyphs.
4. **Zero Act IV Finale Spoilers**:
   - Never leak the hidden Act IV finale boss identity in UI copy, 3D Showcase definitions (`src/ui/menuPreview3d.ts`), patch notes, or `__GIT_CHANGELOG__`.
5. **Submodule Isolation**:
   - NEVER touch, modify, or stage anything under `bmx-streets-mods/`.
6. **Zero Local Absolute Paths**:
   - Committed files (`src/`, `scripts/`, `docs/`, `AGENTS.md`) MUST NOT contain personal/workstation absolute directory paths or machine usernames. Reference repo-relative paths such as `raw_assets/` instead.

---

## Rule 5 -- Mandatory Pre-Push Verification Gate

Before ANY commit or push, ALL of the following commands MUST exit with code `0` in order:

```powershell
npm run selftest
npx tsc --noEmit
npm run build
npm run selftest
```

Keep version numbers synchronized across `package.json`, `index.html` (`#versionBadge`, `#changelogBuildVer`, `?v=`), `src/core/updater.ts`, `vite.config.ts`, and `dist/version.json`.
