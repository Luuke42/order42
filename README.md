# openworldresearch – Meridian Isle

*A virtual playground to study human behaviour, disguised as a video game (early WIP / prototype).*

**An open-source, browser-based open-world sandbox for research on human behaviour in virtual worlds — playable on desktop (keyboard+mouse or gamepad) and mobile with a Bluetooth/USB gamepad.**

You control one animated humanoid avatar on a procedurally generated island and can switch freely between four activities, each modelled on the feel of a well-known game:

| Activity | Inspired by | Where |
|---|---|---|
| Energy-blade combat (3 stances, hold-to-combo JKA chains, 8-directional swings, lunge, dodge roll, Perfect Parry, lock-on, bolt deflection, force push) + **Flash Super Speed** (`Ctrl` / `LT`) | *Jedi Knight: Jedi Academy* ([jka-web](https://github.com/Virtastic/jka-web)) | Old Temple Ruins & everywhere |
| Realistic Skater XL / Skate 3 skateboarding (grounded gravity, snappy flips, deep impact crouch, dual-foot `A/X` push, 12 Grabs with IK poses, Verlet cloth-physics denim jeans) | *Skate 3* ([skate-3-rust-engine](https://github.com/SK8-ENGINE/skate-3-rust-engine)) & *Skater XL* | Concrete Plaza Skatepark (and anywhere) |
| GT3 car (Corvette C5.R), Speeder Bike & *Episode I: Racer* Podracer (sideways tilt, overheat flames/explosion & hold-to-repair droids + lap/sector timing) | [LibreCorsa](https://github.com/librecorsa/librecorsa) & *Star Wars Episode I: Racer* | Meridian Ring circuit (or spawn via `Esc` / `Start` Menu!) |
| 5 Starfighters (**X-Wing w/ folding S-foils**, **A-Wing**, **Y-Wing**, **TIE Interceptor**, **TIE Bomber**) + **Seamless Atmosphere-to-Space Orbital Star Destroyer Fleet Battle** | *Rogue Squadron* ([red_two](https://github.com/gminustwo/red_two)) / *Battlefront II (2017)* | Skyport (`F2`/`F5`–`F8`), fly up past 650 m or Launch to Orbit! |

> **Status: prototype.** Character model and animations use Quaternius' **Universal Animation Library (CC0)**. All other geometry and WebAudio sound effects are procedural. **No data is collected.** See [docs/RESEARCH.md](docs/RESEARCH.md).

## Quick start

```bash
npm install
npm run dev        # open http://localhost:5173
npm run build      # static build in dist/ (deployable to GitHub Pages)
```

Works in modern WebGL2 browsers on desktop and mobile. On **mobile with a gamepad**, connect any Bluetooth/USB controller (Xbox, PlayStation, Switch Pro, Backbone, etc.), open the page, and press **A / Start** (or tap **Play**) — Pointer Lock is not required!

## Controls

### Gamepad (Desktop & Mobile)
* **On foot & Flash:** `LS` move · `RS` camera · **Hold `LT` (blade off) = Flash Super Speed** · `A` jump · `L3` sprint · `Y` enter vehicle · `D-pad ↓` skateboard · `Back` fast-travel map · `Start` pause
* **Energy blade:** `D-pad →` ignite/holster · **Hold `X` / `RT` = Jedi Academy combo chains** · `LT` hold block / timed **Perfect Parry** · `LB` cycle stance · `RB` force push · `B` dodge roll · `R3` lock-on
* **Skateboard:** `LS/RS` feet (or `D-pad ←` for Skate 3 1-stick) · `LT/RT` carve & spin · **`A/✕` back-foot push · `X/□` front-foot push** · `B` brake/powerslide · `LB/RB` 12 grabs · `D-pad →` stance · `Y` / `D-pad ↓` step off
* **GT3 car & Podracer:** `RT` throttle · `LT` brake · `LS` steer · Podracer: **`LB/RB` or `RS` sideways tilt**, **`A/L3` boost** (overheat explodes!), **hold `B` repair** · `X` reset · `Y` exit
* **Starfighters:** `A` lift off · **`LS` throttle & roll** · **`RS` pitch & yaw (inverted, toggle in Menu)** · **`LT` zoom in** · **`LB` boost** · **`RB` auto-targeting rockets** · **`RT` lasers** · `D-pad ←` X-Wing S-foils · `Y` land/exit

### Keyboard + Mouse
* **On foot:** `WASD`, mouse look, `Shift` sprint, `Space` jump, `F` vehicle, `B` skateboard, `M` map, `H` help, `Esc` pause
* **Blade:** `Q` ignite, `LMB` attack (movement key picks direction), `RMB` block/parry/deflect, `E` stance, `G` force push, `C` roll, `Tab` lock-on, `LMB+RMB` spin
* **Skate:** `W` push, `S` brake, `A/D` carve/spin, `Space` ollie, `Q/E` kickflip/heelflip, `R` 360 flip, hold `RMB` + flick mouse, `G` Regular/Goofy, `B` step off
* **Car:** `W/S`, `A/D`, `Space` handbrake, `E/Q` shift, `T` auto/manual, `C` TC, `R` reset, `F` exit
* **Quick spawn / Debug menu (`Esc` or `Start`):** `F1` GT3 Car · `F2` X-Wing · `F3` Speeder Bike · `F4` Podracer · `F5` A-Wing · `F6` TIE Interceptor · `F7` Y-Wing · `F8` TIE Bomber · Launch to Space Battle · Toggle **Skater XL / Skate 3** & **Flight Pitch Inverted / Normal**
* **Ship:** `Space` lift off, mouse steer (inverted Y), `A/D` roll, `W/S` throttle, `RMB` zoom, `Shift` boost, `E` auto-targeting rockets, `X` X-Wing S-foils, `LMB` lasers, `F` land/exit (fly UP past 650 m into Meridian Orbit!)

## Project layout

```
public/assets/ual/   Quaternius Universal Animation Library (CC0) rigged humanoid + 46 animations
src/
  core/              input (KB/mouse/gamepad/mobile/haptics), camera rig, maths/noise, procedural audio
  world/             layout (zones, roads, track), terrain heightfield, physics queries, world builder
  entities/          CC0 animated Avatar with two-bone IK, detailed procedural SkateboardMesh, Saber
  player/            player on-foot & blade combat controller, Skater XL dual-stick skateboard controller
  combat/            JKA-inspired 8-directional blade move set & stances
  vehicles/          GT3 car, starfighter
  ai/                sentry droids, animated rogue duelists, interceptor squadrons
  fx/                particles, projectiles
  ui/                responsive HUD, dual-stick widget, minimap, full map, mobile quick bar
  research/          event hooks (disabled; NullSink)
  docs/
    DESIGN.md          how the features fit together, world design, licence analysis
    ART_STYLE.md       2003 Clone Wars cel-shaded art direction & migration plan
    ASSETS.md          open-licence assets used & verified downloadable Sketchfab models (Podracer, GT3, X-Wing, TIE, Speeder)
    RESEARCH.md        ethics and data-collection plan
```

## Licence

* Code: **GNU AGPL-3.0-or-later** (see [LICENSE](LICENSE)).
* Character model & animations: **CC0 1.0** (Quaternius Universal Animation Library, see `public/assets/ual/LICENSE`).
* GT3 Corvette C5.R (`Vulture V5.R`) body mesh: **Free Art License 1.3** (Speed Dreams / `luuke42/omegasim`, see `public/assets/v5r/LICENSE`).
* Documentation: CC-BY-4.0. Procedural geometry & audio: CC0.

The reference projects are used **only as design references**. No code or proprietary assets were copied from them. In-game names avoid third-party trademarks.

*Star Wars, Jedi, Lightsaber, Rogue Squadron, Battlefront, Skate, Skater XL and the other names mentioned here are trademarks of their respective owners. This project is not affiliated with or endorsed by them.*
