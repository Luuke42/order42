# openworldresearch – Meridian Isle

*A virtual playground to study human behaviour, disguised as a video game (early WIP / prototype).*

**An open-source, browser-based open-world sandbox for research on human behaviour in virtual worlds — playable on desktop (keyboard+mouse or gamepad) and mobile with a Bluetooth/USB gamepad.**

You control one animated humanoid avatar on a procedurally generated island and can switch freely between four activities, each modelled on the feel of a well-known game:

| Activity | Inspired by | Where |
|---|---|---|
| Energy-blade combat (3 stances, 8-directional swings, lunge, dodge roll, Perfect Parry, lock-on, bolt deflection, force push) | *Jedi Knight: Jedi Academy* ([jka-web](https://github.com/Virtastic/jka-web)) | Old Temple Ruins |
| Full Skater XL dual-stick skateboarding (Single/Double/Triple flips, Shuvs, Varial, 360 Tre Flip, Laser, Hardflip, Inward Heel, Impossible, Dolphin, Hospital, Late Flips, Bigspin/Bigflip, Manuals, 6 Grind styles, 12 Grabs with IK poses) | *Skate 3* ([skate-3-rust-engine](https://github.com/SK8-ENGINE/skate-3-rust-engine)) & *Skater XL* | Concrete Plaza Skatepark (and anywhere) |
| GT3 car, Speeder Bike & Podracer (tyre-slip GT3 handling + spring-damper hovercraft + crackling podracer energy binders + lap/sector timing) | [LibreCorsa](https://github.com/librecorsa/librecorsa) & 2003 *Clone Wars* stylized racers | Meridian Ring circuit (or spawn anywhere via `Esc` / `Start` Menu!) |
| Starfighter flight — **Vanguard Starfighter**, **A-Wing Interceptor** & **TIE Interceptor** (arcade 6-DoF, auto-banking, red/green twin & quad lasers + overheat, lock-on missiles, enemy TIE Interceptor patrols) | *Rogue Squadron* ([red_two](https://github.com/gminustwo/red_two)) / *Battlefront II (2017)* | Skyport (3 pads), Red Canyon, Corsair Rock, or `F2`/`F5`/`F6` |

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
* **On foot:** `LS` move · `RS` camera · `A` jump · `L3` sprint · `Y` enter car/ship · `D-pad ↓` skateboard · `Back` map · `Start` pause
* **Energy blade:** `D-pad →` ignite/holster · `X` or `RT` swing (LS direction chooses slash) · `LT` hold block / timed **Perfect Parry** / aimed deflection · `LB` cycle stance · `RB` force push · `B` dodge roll (while moving) · `R3` lock-on target
* **Skateboard (Skater XL Dual-Stick):** `LS` = Left Foot · `RS` = Right Foot · `LT / RT` carve & spin in air · `A` push · `B` brake/powerslide · Pull back foot down & release = **Ollie** (+ flick front foot L/R = **Kickflip/Heelflip**, scoop back foot = **Shove-it / Varial / 360 Flip / Hardflip**) · Push front foot up & release = **Nollie** · Hold stick halfway = **Manual / Nose Manual** · Stick tilt on rails = **50-50, 5-0, Nosegrind, Crooked, Smith, Boardslide** · `LB / RB` Melon/Indy grabs · `X` switch Regular/Goofy · `Y` or `D-pad ↓` step off
* **GT3 car:** `RT` throttle · `LT` brake · `LS` steer · `A/B` handbrake · `RB/LB` shift · `D-pad ↑` auto/manual · `D-pad ↓` TC · `X` reset · `Y` exit
* **Starfighter:** `A` lift off · `LS` steer · `LB/RB` or `RS-X` roll · `D-pad ↑/↓` or `RS-Y` throttle · `A / L3` boost · `RT / X` lasers · hold/release `LT` lock-on missile · `Y` land/exit

### Keyboard + Mouse
* **On foot:** `WASD`, mouse look, `Shift` sprint, `Space` jump, `F` vehicle, `B` skateboard, `M` map, `H` help, `Esc` pause
* **Blade:** `Q` ignite, `LMB` attack (movement key picks direction), `RMB` block/parry/deflect, `E` stance, `G` force push, `C` roll, `Tab` lock-on, `LMB+RMB` spin
* **Skate:** `W` push, `S` brake, `A/D` carve/spin, `Space` ollie, `Q/E` kickflip/heelflip, `R` 360 flip, hold `RMB` + flick mouse, `G` Regular/Goofy, `B` step off
* **Car:** `W/S`, `A/D`, `Space` handbrake, `E/Q` shift, `T` auto/manual, `C` TC, `R` reset, `F` exit
* **Quick spawn / Debug menu (`Esc` or `Start`):** `F1` GT3 Car · `F2` Starfighter · `F3` Speeder Bike · `F4` Podracer · `F5` A-Wing · `F6` TIE Interceptor · Toggle **Skater XL (2-Stick)** / **Skate 3 (1-Stick)**
* **Ship:** `Space` lift off, mouse steer, `A/D` roll, `W/S` throttle, `Shift` boost, `LMB` lasers, hold/release `RMB` missile, `F` land/exit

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
