# Escape Order 42 -- Overnight Blender, AI Texture & Photogrammetry Asset Pipeline

Run the ready-to-execute headless script directly on the Blender PC workstation:

```powershell
blender --background --python scripts/blender_overnight.py
```

Every target filename, triangle count, texture resolution, and multi-biome reuse path below has been audited directly against `public/assets/` and the in-repo `raw_assets/` folder.

---

## North Star Vision & Game-Wide Quality Pillars

All Blender assets, shader pipelines, animations, VFX, and combat systems serve these overarching product goals:

1. **Cohesive AAA Polish Across the Entire Game**: Every mode, cockpit, character, walker, capital ship, UI transition, and environment must feel unified, intentional, and production-polished with zero placeholder look.
2. **High-Quality Animations for Every Character & Vehicle**: Crisp, weightful skeletal animations, smooth blending, accurate ground/cockpit/speeder IK, responsive recoil/hit reactions, and articulated vehicle parts (walker gaits, S-foils, control surfaces, landing gear, turrets).
3. **Photorealistic PC Visuals at 60+ FPS**: When installed natively on PC (`.exe`), deliver photorealistic PBR materials (2K albedo, tangent-space normals, packed metallic/roughness/AO, curved glass reflections, atmospheric lighting & bloom) while maintaining a locked **60+ FPS**.
4. **Locked 60 FPS on Mobile with Smart, Readable Scaling**: Automatic mobile quality tiering (scaled resolution, draw-call-consolidated atlases, trimmed triangle budgets, tuned post-processing) that hits **60 FPS** on phones while keeping silhouettes, cockpits, HUD readability, and combat clarity sharp and recognizable.
5. **Cinema-Grade Explosions & VFX**: Multi-stage volumetric fireballs, shockwave rings, glowing embers, scorch decals, secondary hull detonations, sparks, and dynamic lighting impacts that make every starfighter kill and capital ship breach unforgettable.
6. **Best-in-Class Lightsaber Combat (Surpassing *Jedi: Fallen Order* & *Ghost of Tsushima*)**: Razor-sharp, deeply responsive lightsaber combat against both **blaster enemies** (timed deflections, directional bolt return, aggressive gap-closing, Force integration) and **lightsaber duelists** (telegraphed stances, crisp parry/clash windows, posture/guard breaking, fluid freeflow footwork, micro-hitstop, directional finishers, and zero floaty/janky animation locks).

---

## 0. Mandatory Technical Constraints & Quality Guardrails (WebGL2 / Mobile-Safe)

Obey ALL export rules so every asset boosts visual fidelity while preserving 60+ FPS and zero WebGL2 stalls:

1. **Container & Orientation**:
   - Export **glTF 2.0 Binary (`.glb`)** ONLY, `Y-up`, **`+Z` forward**, scale applied (`1, 1, 1`).
   - Preserve exact armature / skeleton hierarchies, bone names, root pivots, and origin anchors on rigged assets (`atte.glb`, `atst.glb`, `aat.glb`, `thrawn.glb`, `mace_windu.glb`, `clone_p1_guard.glb`, `clone_p2_guard.glb`, `delta_*.glb`, `geonosian_zombie.glb`).
   - Keep zero-spoiler, strictly **7-bit ASCII** filenames, mesh names, and material names (`[A-Za-z0-9_.-]`).
2. **Texture Ceilings (Performance-Safe Crispness)**:
   - **Never ship 4K or 8K textures inside `.glb`**. WebGL2 VRAM + Chromium texture decode stalls hurt FPS far more than 4K helps on a viewport.
   - **First-Person Cockpits, Hero Ships & Environment Kitbash**: cap albedo/normal/roughness/AO at **`2048x2048`** (`2K`), **JPEG quality 90** for albedo & roughness/metalness, **PNG** or high-bitrate JPEG for normal maps (`glTF MetallicRoughness` packed `G=Roughness, B=Metallic`).
   - **AI Fighters, Walkers, Ground Droids & Secondary Props**: **`1024x1024`** (`1K`) packed PBR atlas (`2048x2048` ONLY for multi-material capital ships & hero troopers).
   - Every exported material MUST include tangent-space **`normalTexture`** so specular grazing highlights replace flat shading.
3. **Triangle & Draw-Call Budgets**:
   - Cockpit GLBs: **`12,000 - 24,000` tris**, max **2-3 materials**.
   - Playable Starfighters / AI Fighters: **`8,000 - 20,000` tris**, **1-2 materials**.
   - Walkers & Capital Ships: **`18,000 - 45,000` tris**, **1-3 materials** (consolidate 10-33 sub-materials into 1-2 atlases).
   - Modular Terrain / Photogrammetry Cliffs: **`3,000 - 8,000` tris per chunk** + **1x `2048x2048` PBR atlas** (instanced across maps).
4. **Repository Hygiene**:
   - NEVER modify anything under `bmx-streets-mods/`.
   - Keep ALL hidden Act IV finale assets & boss naming strictly unmentioned in filenames/notes.
   - After copying updated `.glb` or texture files into `public/assets/`, run `npm run selftest` + `npm run build`.

---

## 1. Phase 1 -- AI Texture Upscaling (512 -> 2K) & Normal/Roughness Baking (Highest Visual ROI)

### 1A. Muddy `512x512` Starfighter Cockpits (`public/assets/fotg/cockpits/*.glb`)

These cockpits sit directly 0.4 m from the player camera and currently look muddy because of `512x512` source textures (note: `tie_interceptor.glb` is shared by `tie_fighter`, `tie_defender`, `tie_avenger`, `tie_interceptor` -- **Priority #1**!).

| File | Current Specs | Target Overnight Action |
|---|---|---|
| `tie_interceptor.glb` | 1.37 MB, 27,827 tris, 512x512 | AI 4x upscale albedo+emissive -> **2048x2048**; sharpen telemetry bezels/dials; bake fresh crisp normal+roughness+AO |
| `tie_bomber.glb` | 1.39 MB, 28,305 tris, 512x512 | AI 4x upscale -> **2048x2048** + gauge sharpening + normal/roughness re-bake |
| `tie_phantom.glb` | 1.38 MB, 26,775 tris, 512x512 | AI 4x upscale -> **2048x2048** + normal/roughness re-bake |
| `vwing.glb` | 0.72 MB, 14,443 tris, 512x512 | AI 4x upscale -> **2048x2048** + normal/roughness re-bake (pairs with new curved canopy shader) |
| `awing.glb` | 0.73 MB, 12,650 tris, 512x512 | AI 4x upscale -> **2048x2048** + console scratch/bezel normal bake |
| `starfighter.glb` (X-Wing) | 0.80 MB, 16,573 tris, 512x512 | AI 4x upscale -> **2048x2048** + targeting computer detail pass + normal/roughness |
| `arc170.glb` | 0.89 MB, 16,670 tris, 512x512 | AI 4x upscale -> **2048x2048** + brushed steel console normal/AO bake |
| `n1.glb` (Naboo N-1) | 1.29 MB, 24,707 tris, 512x512 | AI 4x upscale -> **2048x2048**; clean wood/chrome console trim + normal bake |
| `ywing.glb` | 1.22 MB, 28,761 tris, 512x512 | AI 4x upscale -> **2048x2048** + weathered brass/panel seam normal bake |
| `uwing.glb` | 1.22 MB, 28,761 tris, 512x512 | AI 4x upscale -> **2048x2048** + normal/roughness re-bake |
| `ewing.glb` | 0.80 MB, 16,412 tris, 512x512 | AI 4x upscale -> **2048x2048** + normal/roughness re-bake |
| `z95.glb` | 0.84 MB, 17,056 tris, 512x512 | AI 4x upscale -> **2048x2048** + normal/roughness re-bake |
| `firespray.glb` | 1.41 MB, 29,203 tris, 512x512 | AI 4x upscale -> **2048x2048** + bounty-hunter console weathering + normal |
| `v19.glb` | 0.84 MB, 834 tris, 512/1024 | AI upscale 512 sub-tex -> **2048x2048** + add clean interior console bevels (~4k tris) |

### 1B. Over-Budget, `noN` (Missing Normal Map) & Placeholder Cockpits

| File | Current Issue | Target Overnight Action |
|---|---|---|
| `bwing.glb` | 3.25 MB, **67,486 tris**, **noN**, 1024 | **Decimate 67k -> ~18k tris** preserving gyro console silhouette; bake 2048x2048 Normal + AO from high-poly |
| `falcon.glb` | 2.75 MB, **48,240 tris**, **noN**, 1024/2048 | **Decimate 48k -> ~22k tris**; bake 2048x2048 Normal + MetallicRoughness + AO from high-poly before decimation |
| `lambda.glb` | 1.03 MB, 20,964 tris, **noN**, 1024 + **256x256** | AI upscale 256 -> **2048x2048** + bake normal/roughness/AO; decimate cleanly to ~16k tris |
| `cis_shuttle.glb` | 0.02 MB, **132 tris**, **noN**, **256x256** | Replace placeholder cube console with clean ~4,500-tri Separatist bridge console, dual yokes & 2048x2048 PBR maps |
| `nantex.glb` | 0.02 MB, **132 tris**, **noN**, **256x256** | Replace placeholder with organic Geonosian chitinous ribs, optic hood (~4,500 tris) + 2048x2048 normal/roughness |
| `eta2_anakin.glb` & `eta2_obiwan.glb` | 21,755 tris, 5 mats, `128x128` sub-tex | AI upscale `128x128` gauge decals to `1024x1024` + merge minor trim materials |
| `delta7.glb` | 27,545 tris, **11 mats**, `32x32` sub-tex | Pack 11 materials down to **2-3 draw calls** + upscale small accent textures |

### 1C. Low-Res & `noN` Characters, Walkers & Gunships

| File | Current Specs | Target Overnight Action |
|---|---|---|
| `public/assets/fotg/atte.glb` | **10.53 MB, 60,997 tris**, noN, 1024 | Bake 2048 Normal+AO from high-poly -> **Decimate 60,997 -> ~22,000 tris** (preserving 6 rigged legs + dorsal turret!) -> huge Geonosis FPS win |
| `public/assets/fotg/atst.glb` | 3.03 MB, **56,946 tris**, noN, 1024 + 32x64 | Bake Normal+AO from high-poly -> **Decimate 56,946 -> ~20,000 tris**, 2048 PBR maps (big Hoth & Scarif FPS win!) |
| `public/assets/fotg/atpt.glb` | 0.23 MB, 3,136 tris, noN, **64x64 + 256x256** | AI upscale textures -> **1024x1024**, add subtle armor panel bevels/normal map (~6k tris) preserving legs |
| `public/assets/fotg/aat.glb` | 0.79 MB, 14,762 tris, noN, 3 mats | Synthesize & bake 1024 tangent-space Normal + panel seams + roughness |
| `public/assets/fotg/tridroid.glb` | 0.34 MB, 5,010 tris, noN | AI upscale -> 1024 PBR + crimson/gunmetal metallic roughness & normal bake |
| `public/assets/fotg/hailfire.glb` | 0.60 MB, 22,318 tris, 0 embedded tex, noN | Procedural brushed CIS gunmetal + wheel tread dust 1024 albedo/normal/roughness bake |
| `public/assets/fotg/mace_windu.glb` | 0.83 MB, 8,080 tris, noN, 512/1024 | **Upscale tunic/face textures 512 -> 2048** + bake crisp cloth weave + skin pore normal/roughness maps (do NOT move Mixamo bones!) |
| `public/assets/campaign/thrawn.glb` | 0.48 MB, 12,792 tris, noN, **128x128 + 256x256** | AI 8x upscale uniform & Chiss skin -> **2048x2048** + cloth fold/rank-plaque normal map |
| `public/assets/campaign/scout_trooper.glb` | 0.56 MB, 10,077 tris, noN | Add glossy plastoid armor roughness contrast + visor reflectivity + 1024 normal bake |
| `public/assets/rc/b2_droid.glb` | 0.46 MB, 15,864 tris, **0 tex**, noN | Bake procedural scratched dark-gunmetal 1024 Albedo + Normal + MetallicRoughness + red chest optic |
| `public/assets/rc/geonosian_zombie.glb` | 0.53 MB, 5,736 tris, noN, **256x512** | AI upscale -> 1024 chitin + torn wing vein normal/roughness map |
| `public/assets/rc/delta_fixxer.glb`, `delta_scorch.glb`, `delta_sev.glb` | ~0.81 MB, ~5.1k tris, 4 mats, noN | Add scuffed Katarn armor panel normal/roughness + visor gloss normal map (`1024`) preserving humanoid rig |
| `public/assets/fotg/core_ship.glb` | 2.50 MB, 39,998 tris, noN | Bake spherical Separatist armor plating 2048 normal+AO + decimate gently to ~24k tris |
| `public/assets/fotg/lucrehulk.glb` | 1.76 MB, 9,814 tris, noN | Bake recessed ring trench plates & docking bay 2048 normal + roughness/metallic |
| `public/assets/fotg/executor.glb` | 1.60 MB, 26,766 tris, 6 mats, noN | Unify 6 materials to 2 materials + bake 2048 cityscape trench normal + AO map (note: procedural watertight hull in `fotgModels.ts` wraps primary geometry; keep bow/tower alignment identical!) |
| `public/assets/fotg/munificent.glb` | 1.22 MB, 28,437 tris, 7 mats, noN | Merge 7 mats -> 2 mats (`2048`) + normal/metallic bake |

---

## 2. Phase 2 -- Photogrammetry Processing & Smart Multi-Biome Level Upgrades

Source folder: `raw_assets/` (in-repo; large archives are pre-unpacked into subdirectories so every tracked file stays under GitHub's blob limit).
Export destination: `public/assets/env/` (new lightweight modular GLB kit pieces for multi-biome instancing!).

### 2A. Swiss Alpine Photogrammetry (`alpwustung_dragglochstafel_glarus_gl.glb` -- 54.49 MB)

Turn this single 54 MB raw scan into a **5-chunk modular rock & ridge kit** (`3,000 - 8,000` tris each, baked 2K Normal + AO + Cavity) and generate **4 fast palette/roughness biome texture variants** sharing the EXACT SAME `.glb` geometry/UVs across **5+ levels**:

1. **Chunk Split (`env/alpine_*.glb`)**:
   - `alpine_cliff_wall.glb` (steep sheer buttress, ~7k tris)
   - `alpine_ridge_crest.glb` (serrated horizon spur, ~6k tris)
   - `alpine_talus_boulder_a.glb` & `_b.glb` (scree boulders, ~2.5k tris each)
   - `alpine_outcrop_overhang.glb` (cave/ledge overhang, ~5k tris)
2. **4 Shared 2K Texture Skin Sets** (`albedo_2k.jpg`, `normal_2k.png`, `orm_2k.jpg` = AO/Roughness/Metallic):
   - **Pack A -- Granite & Alpine Meadow**: **Tython** highlands/ruins & **Meridian Isle** mountain peaks
   - **Pack B -- Wind-Scoured Snow & Slate**: **Hoth** Echo Base canyon rims & ridge crests (replaces smooth sinusoidal terrain peaks along skyline)
   - **Pack C -- Wet Moss & Dark Shale**: **Nonnah / Chorax** lake cliffs & **Endor** forest rock shelves
   - **Pack D -- Sun-Baked Ochre Slate**: **Kile II** & dry sandstone highland ridges

### 2B. Geonosis Photogrammetry & Desert Rocks (`raw_assets/geonosis_progate_temple/` + `desert_rocks.zip` 25.88 MB + `star_wars_geonosis_build_prop.zip` 0.13 MB)

Decimate to **4-6 modular canyon/mesa/temple assets** (`2,500 - 9,000` tris each, 2K baked Normal/AO) and generate **4 biome texture packs** upgrading **5 modes**:

- **Meshes (`env/canyon_*.glb`)**:
  - `geonosis_progate_arch.glb` (decimated archway + temple buttress, ~9k tris)
  - `geonosis_termite_spire_a.glb` & `_b.glb` (conical spire rock formations, ~4k tris each)
  - `desert_mesa_slab.glb` & `desert_arch_bridge.glb` (~3k-5k tris)
- **4 Biome Texture Variants** reusing the same UVs:
  1. **Ochre Red Geonosis**: **Geonosis Starship Battle**, **Jedi Starfighter Canyon**, **Republic Commando** outer cavern mouths
  2. **Pale Tatooine Dune Sandstone**: **Tatooine Podrace** canyon gates & Boonta arches
  3. **Burnt Copper Sandstone**: **Kile II** & **Malastare** tracks
  4. **Charred Volcanic Obsidian + Glowing Orange Lava Cracks (Emissive)**: **Sullust** volcanic caldera cliffs & hangar rim!

### 2C. Architecture & Surface Dressing Kits (`raw_assets/`)

1. **`tattoine_buildings_kitbash.glb` (24.19 MB) + `star_wars_tatooine_moisture_vaporator.glb` (7.34 MB) + `star_wars_inspired_low_poly_buildings.zip` (1.29 MB)**:
   - Split kitbash into 10-14 clean origin-grounded sub-meshes (`< 1,800` tris each) sharing ONE **`2048x2048` desert/stucco trim atlas** (plus a slate/sandstone **Tython Ancient Settlement** skin variant).
   - Export to `public/assets/env/desert_kit_*.glb` and `public/assets/env/vaporator.glb` (`< 400 KB`!).
   - Upgrades: **Tatooine Podrace** Mos Espa skyline/pits, **Tython** valley villages, **Corellia** & **Kile II** landing outposts.
2. **`star_wars_death_star_surface_parts.glb` (9.79 MB) + `death_star_ii.glb` (20.99 MB)**:
   - Extract 4-6 tileable greeble/turbolaser/superstructure panel clusters (`1,500 - 4,000` tris each) with **1 shared `2048x2048` normal + AO + metallic atlas** (`env/ds_surface_tile_*.glb`) -> upgrades **Death Star Trench**, **Endor** Death Star II orbital diorama, and **Executor** upper cityscape dressing.

---

## 3. Phase 3 -- Multi-Texture Draw-Call Consolidation (Direct GPU/FPS Win)

Many current GLBs trigger **10 to 33 separate WebGL draw calls per ship/trooper** because materials were never atlased. Bake all materials per model into **1 or 2 `2048x2048` PBR atlases** (`BaseColor`, `Normal`, `MetallicRoughness+AO`):

| Asset | Current Materials / Textures | Overnight Target |
|---|---|---|
| `public/assets/fotg/venator_republic.glb` | 12 mats / **33 textures** (`512x512`), 38k tris | **1-2 mats (`2048` atlas)** + baked Normal/AO; keep dorsal hangar coordinates identical |
| `public/assets/fotg/shield-gate.glb` | 6 mats / **23 textures** (`512x512`), 15k tris | **1-2 mats (`2048` atlas)** + crisp metallic normal/AO |
| `public/assets/rc/dc17m.glb` | **16 mats / 19 textures** (`512x512`), 14.8k tris | **1 mat (`2048` atlas)** + normal map -> cuts FPS weapon draw calls by 16x! |
| `public/assets/campaign/samurai_jedi.glb` | 6 mats / **17 textures** (`512x512`), 20.9k tris | **2 mats (`2048` atlas)** + decimate accessories to ~14k tris |
| `public/assets/fotg/sentinel_shuttle.glb` | **12 mats / 15 textures** (`512x512`), 19.9k tris | **1 mat (`2048` atlas)** + crisp Imperial wing panel normal |
| `public/assets/fotg/vulture_walker.glb` | 3 mats / **11 textures** (`1024`), 14.7k tris | **1-2 mats (`2048` atlas)** (used heavily on Naboo & Geonosis ground!) |
| `public/assets/fotg/clone_p1_guard.glb` & `clone_p2_guard.glb` | 3 mats / **10 & 9 textures**, ~34k tris | **1 mat (`2048` atlas)** + gently decimate from ~34k -> ~16k tris (massive hangar FPS gain!) |
| `public/assets/fotg/homeone.glb` | 4 mats / **16 textures**, 47.2k tris | **1-2 mats (`2048` atlas)** + decimate gently to ~28k tris |
| `public/assets/fotg/coruscant_buildings.glb` | 7 mats / **80,410 tris**, noN | **2-3 mats (`2048` trim+emissive windows)** + decimate to ~32k tris + normal map |

---

## 4. Phase 4 -- Raw Hero Ships Waiting in `raw_assets/`

Convert these unintegrated raw models in `raw_assets/` into web-optimized GLBs (`+Z` forward, `Y-up`, centered pivot, separate named foil/wing/turret nodes, max `2048x2048` PBR maps):

1. **`raw_assets/ghost_vcx100/` (unpacked Ghost VCX-100 with 8K textures)**:
   - Re-pack **8K textures down to `2048x2048`**, decimate to ~24,000 tris -> target **`< 3.5 MB`** GLB (`public/assets/fotg/ghost_vcx100.glb`). Separate dorsal turret & Phantom II dock nodes.
2. **`star_wars_cr90_corvette.zip` (20.32 MB)**:
   - Upgrade/compare against `public/assets/fotg/cr90.glb`; normalize scale, add missing tangent normals, cap textures at `2048` (`< 2.5 MB`, ~18k tris).
3. **`hammerhead_corvette.zip` (2.02 MB)**:
   - Clean transforms + `2048` PBR atlas (`< 1.8 MB`, ~15k tris) -> Rogue One Scarif Shield Gate ramming / Rebel escort ship (`public/assets/fotg/hammerhead.glb`).
4. **`darth_mauls_sith_infiltrator_scimitar.zip` (4.08 MB)**:
   - Clean curved folding wings as separate pivot nodes (`WingL`, `WingR`), bake `2048` normal/metallic (`< 2.2 MB`, ~16k tris) -> `public/assets/fotg/scimitar.glb` (Naboo / Showcase).
5. **`star_wars_galaxies_-_belbullab-22.zip` (3.02 MB)**:
   - General Grievous / CIS heavy starfighter (`public/assets/fotg/belbullab22.glb`), `1024/2048` bronze+steel PBR + normal bake (`< 1.8 MB`, ~12k tris) -> Clone Wars CIS Hero.
6. **`star_wars_galaxies_-_tie_advanced.zip` (2.74 MB)**:
   - Darth Vader's TIE Advanced x1 (`public/assets/fotg/tie_advanced.glb`), `2048` solar-grid & steel normal bake (`< 1.8 MB`, ~14k tris) -> Death Star Trench pursuit & Endor/Bespin Imperial hero fighter.
7. **`poe_damerons_black_x-wing_the_force_awakens.zip` (2.70 MB)**:
   - Poe Dameron's T-70 Black One (`public/assets/fotg/xwing_t70.glb`), player-only Galactic Civil War Hero Ship (merged & decimated from 196k -> ~18k tris + 2K PBR). Already playable via stealth-painted T-65 base; overnight run swaps in dedicated T-70 hull!
8. **`ravenclaw.zip` (0.81 MB)**:
   - Kyle Katarn's *Raven's Claw* (`public/assets/fotg/ravenclaw.glb`), already packed & playable as player-only GCW Hero Ship; Phase 1 + Phase 4 upscale its JPEGs to 2K + add tangent-space normals.

---

## 5. Phase 5 -- Seamless 2K Terrain PBR Tiles (`public/assets/terrain/*.jpg`)

Current terrain tiles (`tython_meadow.jpg`, `tython_granite.jpg`, `tython_forest.jpg`, `hoth_snow.jpg`, `tatooine_sand.jpg`, `tatooine_sandstone.jpg`, `sullust_basalt.jpg`) are flat diffuse JPEGs without matching baked normal/roughness detail maps.

For each tile:
1. Tile seamlessly (`Offset 50%` + Seam Heal / Substance / Blender Procedural Height Bake).
2. AI-upscale or re-synthesize at **`2048x2048`** (`1024x1024` lightweight option if needed) saving:
   - `<name>.jpg` (albedo, matte-calibrated, no baked directional shadow!)
   - `<name>_n.png` or `_n.jpg` (crisp OpenGL `+Y` tangent-space normal map)
   - `<name>_r.jpg` (micro-roughness variation: snow crystal sparkle, damp moss sheen, warm sand matte, basalt specular veins)

---

## 6. Recommended Overnight Execution Order & Headless `bpy` Batch Command

Run on the Blender workstation overnight using the included script (`scripts/blender_overnight.py`):

```powershell
blender --background --python scripts/blender_overnight.py
```

Optional flags: `--assets <dir>` (default: `raw_assets/`), `--phases 1,4` (to run specific phases), `--upscaler <path-to-realesrgan-ncnn-vulkan>`, `--dry-run`, `--skip-backup`. All overwritten originals are backed up automatically under `_blender_backups/`.

1. **Step 1 (Fastest Win -- ~45 min GPU)**: Run AI 4x super-resolution + batch normal/roughness generator on all 15 `cockpits/*.glb` textures, `thrawn.glb`, `atpt.glb`, `mace_windu.glb`, and `terrain/*.jpg`. Re-pack GLBs with embedded `2048x2048` textures.
2. **Step 2 (~1.5 hrs)**: Bake High->Low tangent Normal + AO maps & Decimate heavy walkers/cockpits (`atte.glb` 61k->22k, `atst.glb` 57k->20k, `bwing.glb` 67k->18k, `falcon.glb` 48k->22k, `core_ship.glb` 40k->24k). Verify all bone weights on `atte.glb` and `atst.glb` (`Armature` deformation intact!).
3. **Step 3 (~2 hrs)**: Atlas consolidation (`venator_republic.glb`, `shield-gate.glb`, `dc17m.glb`, `sentinel_shuttle.glb`, `clone_p1_guard.glb`, `clone_p2_guard.glb`, `homeone.glb`, `vulture_walker.glb`).
4. **Step 4 (~2 hrs)**: Photogrammetry slicing & 2K Cycles Baking for `alpwustung_dragglochstafel_glarus_gl.glb` (4 biome skin sets), `raw_assets/geonosis_progate_temple/` + `desert_rocks.zip` (4 biome skin sets), `tattoine_buildings_kitbash.glb`, and `star_wars_death_star_surface_parts.glb`.
5. **Step 5 (~1 hr)**: Convert raw hero ships (`ghost_vcx-100`, `cr90`, `hammerhead`, `scimitar`, `belbullab-22`, `tie_advanced`, `xwing_t70`) to `< 3.5 MB` `+Z` forward web GLBs.

### Essential `bpy` Sanity Checks Inside Your Batch Script
- Before export, set all mesh scales to `(1, 1, 1)` ONLY AFTER checking no keyframed animations/arches depend on unapplied parent transforms. For rigged armatures, keep armature + bone transforms untouched (`export_apply=False`, `export_skins=True`, `export_all_influences=False`).
- Always pack textures (`bpy.ops.file.pack_all()`) and export with `export_format='GLB'`, `export_tangents=True`, `export_texcoords=True`, `export_normals=True`, `export_materials='EXPORT'`, `export_image_format='JPEG'` (use `AUTO` if alpha transparency textures are present!).
- Clamp any image dimension `max(w, h) > 2048` down to `2048` (`PIL` / `bpy.data.images[i].scale`) BEFORE packing so giant 8K source files never slip into `public/assets/`.
- Log triangle count, material count, max texture resolution, and final `.glb` byte size per asset into `overnight_report.txt` for quick morning review, then copy approved GLBs back and run `npm run selftest` + `npx tsc --noEmit` + `npm run build`.
