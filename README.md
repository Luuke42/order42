# openworldresearch – Meridian Isle

*A virtual playground to study human behaviour, disguised as a video game (very early WIP / prototype).*

**An open-source, browser-based open-world sandbox for research on human behaviour in virtual worlds.**

You control one humanoid avatar on a procedurally generated island and can switch freely between four activities, each modelled on the feel of a well-known game:

| Activity | Inspired by | Where |
|---|---|---|
| Energy-blade combat (stances, directional swings, blocking, bolt deflection, force push) | *Jedi Knight: Jedi Academy* ([jka-web](https://github.com/Virtastic/jka-web)) | Old Temple Ruins |
| Skateboarding with flick-it gesture tricks, grinds and bails | *Skate 3* ([skate-3-rust-engine](https://github.com/SK8-ENGINE/skate-3-rust-engine)) | Concrete Plaza Skatepark (and anywhere) |
| GT3 driving with tyre-slip handling, gearbox, lap/sector timing, track limits | [LibreCorsa](https://github.com/librecorsa/librecorsa) | Meridian Ring circuit (and the roads) |
| Starfighter flight with lasers, overheat, lock-on missiles, enemy patrols | *Rogue Squadron* ([red_two](https://github.com/gminustwo/red_two)) / *Battlefront II (2017)* | Skyport, Red Canyon, Corsair Rock |

> **Status: prototype.** All art is procedural placeholder geometry and all sounds are synthesised. **No data is collected.** See [docs/RESEARCH.md](docs/RESEARCH.md).

## Quick start

```bash
npm install
npm run dev        # open the printed URL (http://localhost:5173)
npm run build      # static build in dist/ (deployable to GitHub Pages)
```

Requires a WebGL2-capable desktop browser, mouse and keyboard (gamepad partly supported). Press **H** in game for controls and **M** for the map.

## Controls (summary)

* **On foot:** WASD, mouse, Shift sprint, Space jump, **F** enter car/ship, **B** skateboard
* **Blade:** **Q** ignite, **LMB** attack (the direction comes from the movement key you hold), **RMB** block/aimed deflect, **E** stance, **G** force push, LMB+RMB spin
* **Skate:** W push, A/D carve, **hold RMB and flick the mouse** for tricks (down→up ollie, down→up-left kickflip, down→up-right heelflip, down→side shove-it), Space ollie
* **Car:** W/S, A/D, Space handbrake, E/Q shift, T auto/manual, C traction control, R reset
* **Ship:** Space lift off, mouse steer, A/D roll, W/S throttle, Shift boost, LMB lasers, hold/release RMB missile, F land

## Project layout

```
src/
  core/       input, camera rig, maths/noise, procedural audio
  world/      layout (zones, roads, track), terrain heightfield, physics queries, world builder
  player/     avatar + on-foot/blade controller, skateboard controller
  combat/     blade move set (stances, swings, poses)
  vehicles/   GT3 car, starfighter
  ai/         sentry droids, rogue duelists, interceptor squadrons
  fx/         particles, projectiles
  ui/         HUD, minimap, map, help
  research/   event hooks (disabled; NullSink)
docs/
  DESIGN.md   how the features fit together, world design, licence analysis
  ASSETS.md   open-licence assets to replace the placeholders
  RESEARCH.md ethics and data-collection plan
```

## Licence

* Code: **GNU AGPL-3.0-or-later** (see [LICENSE](LICENSE)).
* Documentation: CC-BY-4.0. Procedural placeholder assets: CC0.

The four reference projects are used **only as design references**. No code or assets were copied from them. GPL-2.0 (Jedi Academy) can't be combined with GPL-3.0/AGPL-3.0 code, and *red_two*'s recompiled game logic remains Nintendo/Factor 5 copyright. The mechanics are therefore clean-room re-implementations (see [docs/DESIGN.md](docs/DESIGN.md#licence-analysis-why-its-a-clean-room-design)). In-game names avoid third-party trademarks.

*Star Wars, Jedi, Lightsaber, Rogue Squadron, Battlefront, Skate and the other names mentioned here are trademarks of their respective owners. This project is not affiliated with or endorsed by them.*
