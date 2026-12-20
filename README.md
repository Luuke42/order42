<p align="center">
  <img src="https://raw.githubusercontent.com/Luuke42/order42/godot-squadrons/assets/icon.png" alt="Omega Squadrons" width="108" style="border-radius:18px" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/Luuke42/order42/main/public/icons/icon-192.png" alt="Escape Order 42" width="108" style="border-radius:18px" />
</p>

<h1 align="center">Omega Squadrons &amp; Escape Order 42</h1>

<p align="center">
  <em>This repository hosts <strong>two playable open-source Star Wars-inspired games</strong> on separate branches and release channels.</em>
</p>

<p align="center">
  <a href="https://github.com/Luuke42/order42/releases?q=gs-v"><img src="https://img.shields.io/github/v/tag/Luuke42/order42?filter=gs-v*&sort=semver&style=for-the-badge&logo=github&label=Omega%20Squadrons&color=38d4ff" alt="Omega Squadrons Releases (gs-v*)" /></a>
  <a href="https://github.com/Luuke42/order42/actions/workflows/godot-squadrons-apk.yml"><img src="https://img.shields.io/github/actions/workflow/status/Luuke42/order42/godot-squadrons-apk.yml?branch=godot-squadrons&style=for-the-badge&logo=godotengine&logoColor=white&label=Omega%20Squadrons%20Build" alt="Omega Squadrons Workflow Status" /></a>
</p>

<p align="center">
  <a href="https://luuke42.github.io/order42/"><img src="https://img.shields.io/badge/Escape%20Order%2042-Play%20in%20Browser-e63946?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Play Escape Order 42 in Browser" /></a>
  <a href="https://github.com/Luuke42/order42/releases/latest"><img src="https://img.shields.io/github/v/release/Luuke42/order42?style=for-the-badge&logo=github&label=Escape%20Order%2042&color=7c8da6" alt="Escape Order 42 Releases (v*)" /></a>
</p>

<p align="center">
  <a href="https://github.com/Luuke42/order42/releases?q=gs-v"><img src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Luuke42/order42/godot-squadrons/assets/badges/downloads_omega.json&style=for-the-badge&logo=github&logoColor=white" alt="Omega Squadrons Downloads" /></a>
  <a href="https://github.com/Luuke42/order42/releases"><img src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/Luuke42/order42/godot-squadrons/assets/badges/downloads_order42.json&style=for-the-badge&logo=github&logoColor=white" alt="Escape Order 42 Downloads" /></a>
  <img src="https://komarev.com/ghpvc/?username=Luuke42-order42&label=Players%20%2F%20Visits&color=0e75b6&style=for-the-badge" alt="Players / Visits" />
  <a href="https://github.com/Luuke42/order42/stargazers"><img src="https://img.shields.io/github/stars/Luuke42/order42?style=for-the-badge&logo=github&color=ffd84f" alt="GitHub Stars" /></a>
  <a href="https://github.com/Luuke42/order42/blob/main/LICENSE"><img src="https://img.shields.io/github/license/Luuke42/order42?style=for-the-badge&color=a86cff" alt="License" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Telemetry-0%25%20Data%20Collected-22a06b?style=flat-square" alt="No Data Collected" />
</p>

<p align="center">
  <sub><em>Download badges are strictly separated by release channel: <strong>Omega Squadrons</strong> counts only <code>gs-v*</code> releases, while <strong>Escape Order 42</strong> counts only <code>v*</code> releases (refreshed automatically on every release build).</em></sub>
</p>

| Project | Status | Branch | Releases | Engine | Platforms | Quick Link |
|---|---|---|---|---|---|---|
| **[Omega Squadrons](#1-omega-squadrons-active-main-project--godot-squadrons-branch)** | **Active Flagship** | [`godot-squadrons`](https://github.com/Luuke42/order42/tree/godot-squadrons) | `gs-v*` | Godot 4.8 (Mobile Vulkan / Forward Plus) | Windows x64 PC · Android APK · OpenXR VR | [Download `gs-v*`](https://github.com/Luuke42/order42/releases?q=gs-v) |
| **[Escape Order 42](#2-escape-order-42-feature-frozen-prototype--main-branch)** | **Paused / Feature-Frozen** | [`main`](https://github.com/Luuke42/order42/tree/main) | `v*` (`/releases/latest`) | Three.js / Tauri v2 | Browser (WebGL2) · Windows EXE · Android APK | [Play in Browser](https://luuke42.github.io/order42/) |

---

## 1. Omega Squadrons (Active Main Project — `godot-squadrons` branch)

> [!TIP]
> ### Downloads & Auto-Updater (`gs-v*` Channel)
> - **All Omega Squadrons Releases (`gs-v*`):** [github.com/Luuke42/order42/releases?q=gs-v](https://github.com/Luuke42/order42/releases?q=gs-v)
> - **Automated Build Workflow (Windows x64 + Android APK):** [godot-squadrons-apk.yml](https://github.com/Luuke42/order42/actions/workflows/godot-squadrons-apk.yml)
> - **Release Assets inside every `gs-v*` tag:**
>   - **`Godot-Squadrons.apk`** — Signed Android (`arm64-v8a`) APK
>   - **`Godot-Squadrons-Windows-x64.zip`** — Standalone Windows x64 PC App (`Godot-Squadrons.exe` + `Godot-Squadrons.pck`)
>   - **`Godot-Squadrons-Patch-Code.pck`** (~1.4 MB) & **`Godot-Squadrons-{Android,Windows}-OTA.pck`** — Direct In-App OTA update packs
> - **Direct In-App OTA `.pck` Updater (v0.16.6+):** The built-in **UPDATE** button checks exclusively for `gs-v*` releases and downloads either the lightweight **~1.4 MB Code Patch** (when assets match) or the **Platform OTA `.pck`** directly inside the app — **no browser download required after v0.16.6**, completely isolated from Escape Order 42's `v*` / `/releases/latest` channel.

### Features

| Area | Highlights |
|---|---|
| **77 Starfighters Across 4 Eras** | **Old Republic**, **Clone Wars**, **Galactic Civil War**, and **Sequel / Yuuzhan Vong** rosters featuring rotating astromech domes, foldable S-foils, playable **Vulture Droid & Hyena Droid Bomber 4-legged walker mode** (`F` / `Y`), automatic rear turrets (ARC-170, Lambda-class Shuttle, etc.), and working ship headlights. |
| **25 Chronological Battle Theaters** | **Naboo**, flyable **Lucrehulk Interior** (shield generators & reactor core), **Geonosis** Ground & Rings, **Kamino** towering storm waves & unique forked lightning, **Umbara** mist & bio-glow, **Mustafar**, **Death Star Trench**, **Scarif** Planetary Shield & Death Star I, **Endor** Death Star II & Executor, **Mandalore** (*Night of a Thousand Tears* with shattered Sundari dome & live shootable TIE Bombers), **Jakku** (*Graveyard of Giants*), **Starkiller Base** dynamic darkening ground battle, **Exegol**, and more. |
| **16 Classic Flight Missions & 18-Planet Galaxy Explorer** | Dedicated classic Rogue-style mission scenarios alongside an interactive **18-Planet Galaxy Explorer** for seamless theater hopping. |
| **3D Orbital Hangars & Hyperspace Sequences** | Faction-authentic **Rebel**, **Venator**, and **Imperial** 3D hangars with launch takeoffs into a hyperspace loading tunnel plus dynamic wingman and capital-ship hyperspace arrivals. |
| **Cameras, Splitscreen, Multiplayer & VR** | **Fern / Nah / 3D Cockpit** views everywhere (`C` / `Select`), **`R3` Free-Orbit** camera look, **2-Player Local Splitscreen** with dual-hangar ship picker, **6v6 Online Multiplayer** with AI backfill & hyperspace jump-out, and **OpenXR 6DOF VR** (Meta Quest / PCVR). |
| **Controls & Clean UI** | Full Gamepad menu & flight navigation, auto-detect **Mobile Touch Controls** (auto-hides on Gamepad connect) with adjustable **UI Scale** (`AUTO / 125% / 150% / 175% / 100%`), and borderless *Operation Skyhook*-inspired HUD (no trick banners or combo overlays). |
| **12-Track Symphonic Orchestral OST & 3D Audio** | Custom orchestral soundtrack rendered via **FluidSynth + `MuseScore_General.sf2`** (including a *Rogue Squadron 3D*–style Main Title Theme and Thrawn Baroque Pipe Organ Toccata) paired with 3D spatial engine hums, flybys, and blaster SFX. |

### Controls (Omega Squadrons)

| Action | Keyboard + Mouse | Xbox / PlayStation Gamepad | Mobile Touch (Auto-Detect) |
|---|---|---|---|
| **Pitch & Yaw** | Mouse virtual stick (or `Arrow Keys`) | `Right Stick` | Left floating virtual stick |
| **Throttle & Roll** | `W` / `S` throttle · `A` / `D` roll | `Left Stick` (up/down throttle, left/right roll) | Left vertical throttle slider · `ROLL L` / `ROLL R` |
| **Primary Lasers & Zoom** | `LMB` / `Space` fire · `RMB` zoom | `RT` (`R2`) fire · `LT` (`L2`) zoom | Right `FIRE` button · `ZOOM` pill |
| **Fire Link & Boost-Drift** | `U` fire link · `S` + turn (or `Space` during boost) drift | `X` (`Square`) fire link · `B` (`Circle`) boost-drift | `LINK` pill |
| **3 Ship Abilities** | `Q` / `1` Slot 1 · `Shift` / `2` Slot 2 (Boost) · `E` / `3` Slot 3 (Torpedo) · `R` Repair | `LB` (`L1`) Slot 1 · `LB + RB` (`L1 + R1`) Slot 2 · `RB` (`R1`) Slot 3 | 3 radial ability buttons around `FIRE` |
| **S-Foils / Walker Mode & Lights** | `F` S-Foils / Vulture Walker · `L` Headlights · `I` Invert Y | `Y` (`Triangle`) S-Foils / Vulture Walker · `D-Pad ↓` Headlights | `WINGS` pill (context-aware) · `LIGHT` pill |
| **Camera & Free-Orbit** | `C` / `V` cycle camera · `O` Free-Orbit · `B` Rear · `N` Top | `Select` (`Back`) / `D-Pad ↑` cycle camera · `R3` Free-Orbit | HUD Camera toggle · `ORBIT` pill + drag |
| **Menus, Map & VR** | `M` Galaxy Map · `H` Hangar · `Esc` Pause · `F8` / `F9` VR Recenter / Toggle | Full menu nav (`D-Pad`/`LS`, `A`/`Cross`, `B`/`Circle`) | On-screen HUD buttons (scales via `UI Scale`) |

> **Build Pipeline (`godot-squadrons` branch):** Built on **Godot 4.8** using `Forward Plus` on Windows x64 Desktop and `Forward Mobile` Vulkan on Android, with the `assets/icon.png` launcher icon and an automated compact Android asset shrinker (`tools/shrink_android_assets.py`) inside `.github/workflows/godot-squadrons-apk.yml`. Releases are published with `--latest=false` under `gs-v*` tags so Escape Order 42 releases remain untouched.

---

## 2. Escape Order 42 (Feature-Frozen Prototype — `main` branch)

> [!NOTE]
> **Status — Paused / Feature-Frozen (v0.26.0):** Active development is currently focused exclusively on **Omega Squadrons**. Escape Order 42 (titled *Escape the Order* in-app) remains hosted and fully playable across Browser, Windows, and Android via its existing `main` branch and `v*` releases.

### Play & Download (Escape Order 42)
- **Play in Browser (WebGL2):** [https://luuke42.github.io/order42/](https://luuke42.github.io/order42/)
- **Windows PC (`.exe`, Tauri v2):** Download `Escape-Order-42.exe` (portable single-file executable) or `Escape-Order-42-Setup.exe` (Windows installer) from [Latest Release (`v*`)](https://github.com/Luuke42/order42/releases/latest).
- **Android APK (`Escape Order 42`):** Download `Escape-Order-42.apk` from [Latest Release (`v*`)](https://github.com/Luuke42/order42/releases/latest) once; future web bundles update in-app via HTTPS `web-bundle.zip` OTA.

### Features & Maps

| Mode / Activity | Inspired by | Highlights |
|---|---|---|
| **Starship Assault (8 Maps)** | *Star Wars Battlefront (2015 / II)* / *Rogue Squadron II* / *Fate of the Galaxy* | Choose **Map -> Faction -> Starfighter** across **Battle over Coruscant**, **Hoth Rebel Outpost** (Echo Base Ion Cannon & AT-AT Walkers), **Scarif Tropical Islands** (Citadel Tower, AT-ACTs & Shield Gate), **Kamino: Tipoca City** (stormy 3D ocean waves), **Death Star Trench**, **Bespin: Cloud City** (Tibanna platforms), **Battle of Geonosis (Ep. II)** (animated AT-TEs, CIS Core Ships & sandstorm), and **Orbital Ring-Dock: Lucrehulk** (space elevator spires & docked Lucrehulk battleships). Full PBR models, UnrealBloom HDR, canon NPC rosters & 35 vs 35 ticket attrition. |
| **Order 66: Escape to the Ice Moon** | *Jedi Fallen Order* / *2003 Clone Wars* | 5-act story escape with **auto-saving checkpoints**: Burning Jedi Temple in rain & red sunset -> Gritty Cyberpunk City (**Speeder Bike**) -> Bioluminescent Alien Jungle (**velocity-aligned rain**, storm lightning, **ARC-170 Starfighter**) -> Orbital Space Battle -> Abandoned Ice Moon Sanctuary & **Holocron**. |
| **Republic Commando: Geonosis Hive (FPS)** | *Star Wars: Republic Commando (2005)* | Dark First-Person Tactical Shooter in `Missions -> On Foot`: LAAT/i crash-landing intro, curved Katarn helmet visor HUD with auto-recharging shields & electric blue visor wiper, 3-mode **DC-17m rifle** (Rapid Blaster, Precision Sniper, Anti-Armor) + **Wrist Vibroblade**, AI **Delta Squad** (`Sev 07`, `Fixer 40`, `Scorch 62`) with squad orders & Bacta-Revive, **Geonosian Zombies**, **B1 / B2 Battle Droids**, breachable Foundry Blast Door, 3 **Core Conduits**, and a **Hive Queen** cliffhanger finale. |
| **Lightsaber Combat & 5 Force Powers** | *Jedi Academy* ([jka-web](https://github.com/Virtastic/jka-web)) · *Batman: Arkham Knight* · *The Force Unleashed* | Arkham freeflow magnetic leap + JKA 8-way 3-hit directional combos, **Dual-Blade Lightsaber Staff**, block + zoom, 5 selectable Force Powers (**Flash Speed**, **Force Push**, **Force Grab** w/ mid-air ragdoll spin, throw damage & 3-stage push-up recovery, **Boomerang Saber Throw**, **Glowing Force Lightning**), and ragdoll enemy collapses. |
| **Multi-Capital-Ship Space Battle & Hangars** | *Battlefront II (2005 / 2017)* · *Rogue Squadron* ([red_two](https://github.com/gminustwo/red_two)) | **2 Imperial Star Destroyers + 2 Escort Frigates** vs. **2 Alliance Cruisers** & 22 AI fighters. Fly straight into illuminated **landable Hangar Bays**, board parked faction ships (**X-Wing w/ S-foils**, **A-Wing**, **Y-Wing**, **ARC-170**, **TIE Interceptor**, **TIE Bomber**), breach the **Blast Door**, destroy the **Reactor Core**, and escape before the **20-second red-alert meltdown**! |
| **Meridian Isle Open World — Skate & Racing** | *Skater XL* · *Skate 3* ([skate-3-rust-engine](https://github.com/SK8-ENGINE/skate-3-rust-engine)) · [LibreCorsa](https://github.com/librecorsa/librecorsa) · *Episode I: Racer* | Realistic Skater XL (2-stick) / Skate 3 (1-stick) flips & 12 grabs, **Corvette C5.R GT3** (ACC-style telemetry HUD), **Speeder Bike** & **Podracer** (sideways tilt, overheat flames/explosion & hold-to-repair droids), 32 m **Grand Temple Ruins**, and interactive Fast-Travel Map. |

> **Privacy & Open Source:** Character model and animations use Quaternius' **Universal Animation Library (CC0)** with fitted cel-shaded Jedi tunic, Clone Trooper helmet, Verlet cloth cloak, and bone-locked Verlet denim jeans. **No user or gameplay data is collected, stored, or transmitted.** See [docs/RESEARCH.md](https://github.com/Luuke42/order42/blob/main/docs/RESEARCH.md).

### Quick Start (`main` branch)

```bash
npm install
npm run dev        # local dev server at http://localhost:5173
npm run build      # production build in dist/
```

### Controls (Escape Order 42)

- **Keyboard + Mouse:**
  - **Lightsaber Combat:** `LMB` attack (Arkham magnetic leap + 3-hit directional combo based on `WASD`) · `RMB` block + slight zoom / parry / deflect · **Mouse Wheel** change stance (`Fast` / `Medium` / `Strong` / **Dual-Blade Staff**) · `U` quick Staff · `T` ignite/holster · `C` dodge roll · `Tab` lock-on
  - **Force Powers:** **`Q` / `E`** select (`FLASH` · `PUSH` · `GRAB` · `THROW` · `BOLT`) · **`F` (or `V`)** cast / hold · `Ctrl + LMB` Flash Lightning Dash (1-hit KO!)
  - **Vehicles & Starfighters:** `F` enter/exit/land (including capital ship hangars!) · `WASD` drive/throttle · Starfighter: Mouse steer, `A/D` roll, `RMB` zoom, `Shift` boost, `E` auto-rockets, `X` S-foils, `LMB` lasers
  - **Menu & Debug:** `Esc` centered-left overlay menu (`Level Selection` · `Options` · `Debug` vehicle spawner) · `F1–F9` instant vehicle spawn · `M` Fast-Travel Map · `H` full controls
- **DualShock / Xbox Gamepad (Desktop & Mobile):**
  - **Lightsaber Combat:** **`Square` (`X`)** attack · **`L2` (`LT`)** block + zoom · **`R3`** change stance (**Dual-Blade Staff** included) · `D-pad ←` quick Staff · `D-pad →` ignite/holster · `Circle` (`B`) roll
  - **Force Powers:** **`L1` / `R1`** (`LB` / `RB`) select Force Power · **`R2` (`RT`)** cast / hold
  - **Vehicles & Starfighters:** **`Triangle` (`Y`)** enter/exit/land · Starfighter: `LS` throttle/roll, `RS` pitch/yaw, `L2` zoom, `L1` boost, `R1` auto-rockets, `R2` lasers, `D-pad ←` S-foils · `Options` (`Start`) menu

### Project Layout (`main` branch)

```text
android/             Native Android WebView wrapper + FileProvider auto-update APK installer
.github/workflows/   Automated Android APK & Windows EXE build & GitHub Releases workflows
public/
  icons/             Glowing lightsaber app icon, favicon & menu backdrop
  assets/fotg/       Fate of the Galaxy (FSO) PBR starfighters, ISD, MC80 Home One, CR90, AT-AT & Coruscant skybox
  assets/ual/        Quaternius Universal Animation Library (CC0) rigged humanoid + animations
  assets/v5r/        Speed Dreams Corvette C5.R (Vulture V5.R) GT3 mesh (FAL 1.3)
src/
  core/              Input (KB/mouse/gamepad/touch/haptics), camera, audio, toon shading, updater
  world/             Island terrain, Grand Temple Ruins, physics, multi-capital-ship SpaceSector + hangars
  missions/          Order 66 5-act story campaign (checkpoints, velocity rain, jungle, Ice Moon, Holocron)
  entities/          Avatar + two-bone IK, Jedi tunic/Clone helmet/Verlet cloak, Verlet denim jeans, ships
  player/            Arkham/JKA player combat, 5 Force Powers, Skater XL / Skate 3 controller
  combat/            8-way 3-hit directional saber move sets & Dual-Blade Staff stances
  vehicles/          GT3 car, Speeder Bike, Podracer, 6 flyable Starfighters
  ai/                Animated Stormtroopers (ragdoll + Force Grab get-up), Rogue Duelists, AI squadrons
  fx/                Particles, blaster bolts, multi-layer glowing plasma lightning ribbons
  ui/                JKA + ACC hybrid HUD, mobile touch controls, Fast-Travel Map
```

---

## Shared Licence & Credits

- **Code:** GNU AGPL-3.0-or-later ([LICENSE](https://github.com/Luuke42/order42/blob/main/LICENSE))
- **Character & Animations:** CC0 1.0 (Quaternius Universal Animation Library)
- **Starfighter, Capital Ship & AT-AT PBR Assets:** [Fate of the Galaxy](https://www.fateofthegalaxy.net/) (FreeSpace 2 Open Total Conversion community artists - converted from POF/DDS to glTF 2.0 PBR)
- **Additional Star Wars 3D Models (CC BY 4.0):**
  - "At-st Gg" (https://skfb.ly/6AuWr) by super7, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Delta-7 Aethersprite-class Light Interceptor" (https://skfb.ly/oOZJx) by DrEgguin, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Eta-2 Actis-class Light Interceptor" (https://skfb.ly/ozHtX) by DrEgguin, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Jedi Eta-2 Interceptor" (https://skfb.ly/oJqNC) by Rowen Halpern, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Laat Coruscant Corps" (https://sketchfab.com/3d-models/laat-coruscant-corps-2c907e5d0ea44ef0a5272b5ddd956539) by Just Ryk (https://sketchfab.com/dryk4085), licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Clone Trooper Phase2 (Coruscant Guard)" (https://sketchfab.com/3d-models/clone-trooper-phase2-coruscant-guard-b523a380441f4269ba5da15450b3af69) by Admiral Tributon (https://sketchfab.com/doctor10), licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Clone Trooper Phase1 (Coruscant Guard)" (https://sketchfab.com/3d-models/clone-trooper-phase1-coruscant-guard-d1b99496719447179c5015fedaf32389) by Admiral Tributon (https://sketchfab.com/doctor10), licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Star Wars: Buildings Coruscant" (https://sketchfab.com/3d-models/star-wars-buildings-coruscant-cf2f3b9d265e45f7ab36b440c8bf690d) by Daniel (https://sketchfab.com/DanielAndersson), licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Star Wars: Hunters - XJ-6 Airspeeder" (https://sketchfab.com/3d-models/star-wars-hunters-xj-6-airspeeder-e3544a7b83624ef498829404578b17ab) by Zorg_Sinister (https://sketchfab.com/4130ff15fe394c239cc064b5286c43), licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Star Wars Galaxies - Koro-2 Exodrive Airspeeder" (https://skfb.ly/pwpCv) by Zorg_Sinister, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "AT-TE Walker (Animated)" by R3negadeAidan, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Vulture Droid" by A308 Digital, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)
  - "Lucrehulk Battleship" (Orbital Ring-Dock Battleship 3D model)
  - "Delta-38 (Boss)", "Delta-07 (Sev)", "Delta-40 (Fixxer)", "Delta-62 (Scorch)" by jance (sketchfab.com/spyfire01) - CC BY 4.0
  - "B1 Battle Droid Star Wars" by leoxx300 (sketchfab.com/leoxx300) - CC BY 4.0
  - "Star Wars B1 battle droid blaster" by eknightger (sketchfab.com/eknightger) - CC BY 4.0
  - "Battle Droid B2" by Andres Kuiper (sketchfab.com/kuiperesteve) - CC BY 4.0
  - "Geonosian Zombie" by StrangeUsernames1 (sketchfab.com/StrangeUsernames1) - CC BY 4.0
  - "Star Wars LAAT/i Gunship" by smithson17 (sketchfab.com/smithson17) - CC BY 4.0
  - "Mace Windu - Lightsaber" (https://skfb.ly/6RYCF) by denniswelling - CC BY 4.0
  - "Mace Windu" (https://sketchfab.com/3d-models/mace-windu-ba2eaba7ff6b45c89c1b2c4919e46880) by Mind Mulch for The Masses - CC BY 4.0
  - "Samurai character" (https://sketchfab.com/3d-models/samurai-character-fe444532b1284e93b3ff10d1954052ee) by Marfa4
  - "Grand Admiral Thrawn" (https://sketchfab.com/3d-models/grand-admiral-thrawn-4939efc40ae44556894a56d95dbb1d36) by Tigerar1
  - "Woman Walking" (Chiss head) (https://sketchfab.com/3d-models/woman-walking-7fdd3ab66966442db81cc8a7f4f741aa) by Arion Digital - CC BY 4.0
  - "Inquisitor body" (https://sketchfab.com/3d-models/inquisitor-body-61c0f1a9e01b483a920d9bab1217b7bd) by Cyber_Monkey - CC BY 4.0
  - "Scout Trooper Starwars" (https://sketchfab.com/3d-models/scout-trooper-starwars-d4e82e4467324f04a80c0652fc6d901b) by twitte_king - CC BY 4.0
  - "Jar Jar Binks" (https://sketchfab.com/3d-models/jar-jar-binks-85aef3e496d44e9b95c7386035c0ef10) by Mind Mulch for The Masses - CC BY 4.0
  - "Clone trooper (Phase I) || Episode II: AOTC" (https://sketchfab.com/3d-models/clone-trooper-phase-i-episode-ii-aotc-c64ea97f5e854920b092d1d29763c935) by Aurek - CC BY 4.0
- **Classical Music (Public Domain / CC0):**
  - "Bach/Marcello, Adagio BWV 974" performed by Constantin Stephan (2019)
  - "Vivaldi's Summer, RV 315 - III. Presto" performed by The Modena Chamber Orchestra (PDM-owner, via Wikimedia Commons)
  - J.S. Bach (`Toccata & Fugue in D minor, BWV 565`), Ludwig van Beethoven (`Symphony No. 7, II. Allegretto`), Sergei Rachmaninoff (`Rhapsody on a Theme of Paganini, Op. 43`) - Public Domain
  - Gustav Holst (`The Planets`), Antonin Dvorak (`Symphony No. 9`), Modest Mussorgsky (`Night on Bald Mountain`), Nikolai Rimsky-Korsakov (`Scheherazade`), Edvard Grieg (`In the Hall of the Mountain King`) - Public Domain / CC0
- **Orchestral Synthesis (Omega Squadrons):** FluidSynth + `MuseScore_General.sf2`
- **GT3 Corvette C5.R (`Vulture V5.R`) Mesh:** Free Art License 1.3 (Speed Dreams / `Luuke42/omegasim`)
- **Documentation:** CC-BY-4.0 · Procedural geometry & audio: CC0

*Star Wars, Jedi, Lightsaber, Rogue Squadron, Battlefront, Batman: Arkham Knight, Skate, Skater XL and Assetto Corsa Competizione are trademarks of their respective owners. This open-source project is not affiliated with or endorsed by them.*
