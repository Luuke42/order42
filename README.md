<p align="center">
  <img src="public/icons/icon-192.png" alt="Escape the Order" width="112" style="border-radius:18px" />
</p>

<h1 align="center">Escape the Order</h1>

<p align="center">
  <em>An open-source 3D Jedi action story prototype &amp; Starfighter Assault game - playable natively on Windows PC (.exe), Android (.apk), and in the browser.</em>
</p>

<p align="center">
  <a href="https://luuke42.github.io/order42/"><img src="https://img.shields.io/badge/Play%20in%20Browser-Live-e63946?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Play in Browser" /></a>
  <a href="https://github.com/Luuke42/order42/releases/latest"><img src="https://img.shields.io/github/downloads/Luuke42/order42/total?style=for-the-badge&logo=github&logoColor=white&label=Downloads&color=3ddc84" alt="Downloads" /></a>
  <a href="https://github.com/Luuke42/order42/releases/latest"><img src="https://img.shields.io/github/v/release/Luuke42/order42?style=for-the-badge&logo=github&label=Release&color=38d4ff" alt="Latest Release" /></a>
  <a href="https://github.com/Luuke42/order42/actions/workflows/windows-exe.yml"><img src="https://img.shields.io/github/actions/workflow/status/Luuke42/order42/windows-exe.yml?style=for-the-badge&logo=windows&logoColor=white&label=Windows%20EXE" alt="Windows EXE Build" /></a>
  <a href="https://github.com/Luuke42/order42/actions/workflows/android-apk.yml"><img src="https://img.shields.io/github/actions/workflow/status/Luuke42/order42/android-apk.yml?style=for-the-badge&logo=android&logoColor=white&label=Android%20APK" alt="Android APK Build" /></a>
</p>

<p align="center">
  <img src="https://komarev.com/ghpvc/?username=Luuke42-order42&label=Players%20%2F%20Visits&color=0e75b6&style=for-the-badge" alt="Players / Visits" />
  <a href="https://github.com/Luuke42/order42/stargazers"><img src="https://img.shields.io/github/stars/Luuke42/order42?style=for-the-badge&logo=github&color=ffd84f" alt="GitHub Stars" /></a>
  <a href="https://github.com/Luuke42/order42/commits/main"><img src="https://img.shields.io/github/last-commit/Luuke42/order42?style=for-the-badge&color=58e0ff" alt="Last Commit" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Luuke42/order42?style=for-the-badge&color=a86cff" alt="License" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platforms-WebGL2%20%C2%B7%20Android%20APK-182436?style=flat-square" alt="Platforms" />
  <img src="https://img.shields.io/badge/Input-Keyboard%2BMouse%20%C2%B7%20DualShock%2FXbox%20%C2%B7%20Mobile%20Touch-182436?style=flat-square" alt="Input" />
  <img src="https://img.shields.io/badge/Built%20With-Three.js%20%C2%B7%20TypeScript%20%C2%B7%20Vite-182436?style=flat-square" alt="Tech Stack" />
  <img src="https://img.shields.io/badge/Telemetry-0%25%20Data%20Collected-22a06b?style=flat-square" alt="No Data Collected" />
</p>

---

## Features & Maps

| Mode / Activity | Inspired by | Highlights |
|---|---|---|
| **Starship Assault (8 Maps)** | *Star Wars Battlefront (2015 / II)* / *Rogue Squadron II* / *Fate of the Galaxy* | Choose **Map -> Faction -> Starfighter** across **Battle over Coruscant**, **Hoth Rebel Outpost** (Echo Base Ion Cannon & AT-AT Walkers), **Scarif Tropical Islands** (Citadel Tower, AT-ACTs & Shield Gate), **Kamino: Tipoca City** (stormy 3D ocean waves), **Death Star Trench**, **Bespin: Cloud City** (Tibanna platforms), **Battle of Geonosis (Ep. II)** (animated AT-TEs, CIS Core Ships & sandstorm), and **Orbital Ring-Dock: Lucrehulk** (space elevator spires & docked Lucrehulk battleships). Full PBR models, UnrealBloom HDR, canon NPC rosters & 35 vs 35 ticket attrition. |
| **Order 66: Escape to the Ice Moon** | *Jedi Fallen Order* / *2003 Clone Wars* | 5-act story escape with **auto-saving checkpoints**: Burning Jedi Temple in rain & red sunset -> Gritty Cyberpunk City (**Speeder Bike**) -> Bioluminescent Alien Jungle (**velocity-aligned rain**, storm lightning, **ARC-170 Starfighter**) -> Orbital Space Battle -> Abandoned Ice Moon Sanctuary & **Holocron**. |
| **Republic Commando: Geonosis Hive (FPS)** | *Star Wars: Republic Commando (2005)* | Dark First-Person Tactical Shooter in `Missions -> On Foot`: LAAT/i crash-landing intro, curved Katarn helmet visor HUD with auto-recharging shields & electric blue visor wiper, 3-mode **DC-17m rifle** (Rapid Blaster, Precision Sniper, Anti-Armor) + **Wrist Vibroblade**, AI **Delta Squad** (`Sev 07`, `Fixer 40`, `Scorch 62`) with squad orders & Bacta-Revive, **Geonosian Zombies**, **B1 / B2 Battle Droids**, breachable Foundry Blast Door, 3 **Core Conduits**, and a **Hive Queen** cliffhanger finale. |
| **Lightsaber Combat & 5 Force Powers** | *Jedi Academy* ([jka-web](https://github.com/Virtastic/jka-web)) · *Batman: Arkham Knight* · *The Force Unleashed* | Arkham freeflow magnetic leap + JKA 8-way 3-hit directional combos, **Dual-Blade Lightsaber Staff**, block + zoom, 5 selectable Force Powers (**Flash Speed**, **Force Push**, **Force Grab** w/ mid-air ragdoll spin, throw damage & 3-stage push-up recovery, **Boomerang Saber Throw**, **Glowing Force Lightning**), and ragdoll enemy collapses. |
| **Multi-Capital-Ship Space Battle & Hangars** | *Battlefront II (2005 / 2017)* · *Rogue Squadron* ([red_two](https://github.com/gminustwo/red_two)) | **2 Imperial Star Destroyers + 2 Escort Frigates** vs. **2 Alliance Cruisers** & 22 AI fighters. Fly straight into illuminated **landable Hangar Bays**, board parked faction ships (**X-Wing w/ S-foils**, **A-Wing**, **Y-Wing**, **ARC-170**, **TIE Interceptor**, **TIE Bomber**), breach the **Blast Door**, destroy the **Reactor Core**, and escape before the **20-second red-alert meltdown**! |
| **Meridian Isle Open World — Skate & Racing** | *Skater XL* · *Skate 3* ([skate-3-rust-engine](https://github.com/SK8-ENGINE/skate-3-rust-engine)) · [LibreCorsa](https://github.com/librecorsa/librecorsa) · *Episode I: Racer* | Realistic Skater XL (2-stick) / Skate 3 (1-stick) flips & 12 grabs, **Corvette C5.R GT3** (ACC-style telemetry HUD), **Speeder Bike** & **Podracer** (sideways tilt, overheat flames/explosion & hold-to-repair droids), 32 m **Grand Temple Ruins**, and interactive Fast-Travel Map. |

> **Privacy & Open Source:** Character model and animations use Quaternius' **Universal Animation Library (CC0)** with fitted cel-shaded Jedi tunic, Clone Trooper helmet, Verlet cloth cloak, and bone-locked Verlet denim jeans. **No user or gameplay data is collected, stored, or transmitted.** See [docs/RESEARCH.md](docs/RESEARCH.md).

## Quick Start

```bash
npm install
npm run dev        # local dev server at http://localhost:5173
npm run build      # production build in dist/
```

- **Windows PC (`.exe`, Tauri v2)**: Download `Escape-Order-42.exe` (portable single-file executable) or `Escape-Order-42-Setup.exe` (Windows installer) from [Releases](https://github.com/Luuke42/order42/releases/latest).
- **Android APK (`Escape Order 42`)**: Download the latest `Escape-Order-42.apk` from [Releases](https://github.com/Luuke42/order42/releases/latest) once. All future updates download and apply seamlessly in-app via HTTPS `web-bundle.zip` OTA updates (no sideloading or Secure Mode toggling required).

## Controls

### Keyboard + Mouse
- **Lightsaber Combat:** `LMB` attack (Arkham magnetic leap + 3-hit directional combo based on `WASD`) · `RMB` block + slight zoom / parry / deflect · **Mouse Wheel** change stance (`Fast` / `Medium` / `Strong` / **Dual-Blade Staff**) · `U` quick Staff · `T` ignite/holster · `C` dodge roll · `Tab` lock-on
- **Force Powers:** **`Q` / `E`** select (`FLASH` · `PUSH` · `GRAB` · `THROW` · `BOLT`) · **`F` (or `V`)** cast / hold · `Ctrl + LMB` Flash Lightning Dash (1-hit KO!)
- **Vehicles & Starfighters:** `F` enter/exit/land (including capital ship hangars!) · `WASD` drive/throttle · Starfighter: Mouse steer, `A/D` roll, `RMB` zoom, `Shift` boost, `E` auto-rockets, `X` S-foils, `LMB` lasers
- **Menu & Debug:** `Esc` centered-left overlay menu (`Level Selection` · `Options` · `Debug` vehicle spawner) · `F1–F9` instant vehicle spawn · `M` Fast-Travel Map · `H` full controls

### DualShock / Xbox Gamepad (Desktop & Mobile)
- **Lightsaber Combat:** **`Square` (`X`)** attack · **`L2` (`LT`)** block + zoom · **`R3`** change stance (**Dual-Blade Staff** included) · `D-pad ←` quick Staff · `D-pad →` ignite/holster · `Circle` (`B`) roll
- **Force Powers:** **`L1` / `R1`** (`LB` / `RB`) select Force Power · **`R2` (`RT`)** cast / hold
- **Vehicles & Starfighters:** **`Triangle` (`Y`)** enter/exit/land · Starfighter: `LS` throttle/roll, `RS` pitch/yaw, `L2` zoom, `L1` boost, `R1` auto-rockets, `R2` lasers, `D-pad ←` S-foils · `Options` (`Start`) menu

## Project Layout

```text
android/             Native Android WebView wrapper + FileProvider auto-update APK installer
.github/workflows/   Automated Android APK build & GitHub Releases workflow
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

## Licence

- **Code:** GNU AGPL-3.0-or-later ([LICENSE](LICENSE))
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
- **GT3 Corvette C5.R (`Vulture V5.R`) Mesh:** Free Art License 1.3 (Speed Dreams / `Luuke42/omegasim`)
- **Documentation:** CC-BY-4.0 · Procedural geometry & audio: CC0

*Star Wars, Jedi, Lightsaber, Rogue Squadron, Battlefront, Batman: Arkham Knight, Skate, Skater XL and Assetto Corsa Competizione are trademarks of their respective owners. This open-source project is not affiliated with or endorsed by them.*
