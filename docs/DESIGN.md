# Meridian Isle — Design Document (v0.1)

> Open-world, browser-based sandbox for research on human behaviour in virtual worlds.
> **Status:** playable prototype. **No data is collected** (see [RESEARCH.md](RESEARCH.md)).

---

## 1. The four reference experiences

| Feature | Reference project | Licence | The "feel" we keep | How we use it |
|---|---|---|---|---|
| Energy-blade combat | [Virtastic/jka-web](https://github.com/Virtastic/jka-web) (Jedi Academy, Raven GPL source) | GPL-2.0 | 3 stances (fast/medium/strong), **swing direction picked by movement keys**, auto-block when idle, bolt deflection, chained light attacks vs. single heavy attacks, "death-from-above" jump attack, force push | Clean-room re-implementation of the *mechanics*; no code or data copied |
| Skateboarding | [SK8-ENGINE/skate-3-rust-engine](https://github.com/SK8-ENGINE/skate-3-rust-engine) | GPL-3.0 | **"Flick-it"** – tricks come from right-stick gestures (pull back → flick forward = ollie, flick diagonally = kick/heel-flip, sweep sideways = shove-it), push/carve, grinds, bails on unfinished flips | Clean-room re-implementation; gesture tables written from how the game plays |
| GT3 driving | [librecorsa/librecorsa](https://github.com/librecorsa/librecorsa) | AGPL-3.0 | Tyre-slip-based handling (grip peak + slide), weight transfer, downforce, 6-speed sequential box with rev limiter, traction control, lap/sector timing, track limits | Own simplified model now; because Meridian Isle is AGPL-3.0, code from LibreCorsa **can be ported later** (with attribution) |
| Space-fighter flight | [gminustwo/red_two](https://github.com/gminustwo/red_two) (Rogue Squadron II recompilation) + EA Battlefront II (2017) starfighter assault | MIT (runtime only) | Arcade 6-DoF: mouse aims nose, auto-banking, throttle + boost, alternating wing lasers with overheat, lock-on missiles, low-level canyon runs, enemy patrols | Clean-room; feel reference only |

### Licence analysis (why it's a clean-room design)

* **GPL-2.0 (Jedi Academy) and GPL-3.0/AGPL-3.0 (skate engine, LibreCorsa) can't be combined in one program.** Raven's code is GPLv2-*only*. If code from both sides were copied in, the result couldn't be shared legally.
* **red_two** is MIT, but most of it is code machine-translated from Factor 5's commercial GameCube binary. The MIT licence only covers the recompilation runtime. The translated game logic is still copyrighted, so **none of it may be reused**.
* **skate-3-rust-engine** is built on reverse-engineering research of EA's Skate 3. To avoid any EA-derived data (animation tables, constants), we only reproduce the *idea* of flick-it.
* Game *mechanics* (rules, controls, "feel") are not protected by copyright. Code, art, sound, names and trademarks are. So we re-implement mechanics from scratch, use our own procedural placeholder art, and **avoid trademarked names** in-game ("energy blade" instead of *lightsaber*, "interceptor" instead of *TIE fighter*, no "Jedi", "Star Wars", "Skate", "Rogue Squadron").

**Chosen licence: AGPL-3.0-or-later** for code (see `LICENSE`), CC-BY-4.0 for documentation, CC0 for our procedural placeholder assets.
AGPL-3.0 keeps the door open to port real code from LibreCorsa (AGPL-3.0) and the skate engine (GPL-3.0 is compatible with AGPL-3.0, §13). It also suits a *research hub*: anyone running a modified version as an online study service must share their changes. If you'd rather use MIT, switch now, before any (A)GPL code is imported.

---

## 2. How the features fit together

The four activities cover four different kinds of play. That variety is what makes the world useful for research:

| Activity | Core verb | Pace | Risk / conflict | Social reading | Behavioural constructs it can probe (future studies) |
|---|---|---|---|---|---|
| Skateboarding | express / master | flow, medium | self-inflicted (bails) | creative, self-expressive | flow, persistence after failure, risk-taking, skill learning curves |
| GT3 driving | optimise | fast, precise | rule-bound (track limits, lap validity) | competitive vs. the clock | rule compliance (track vs. public road), speed choice, impulsivity |
| Energy-blade combat | fight / defend | bursty | direct interpersonal conflict | aggression vs. avoidance | approach/avoid choices, aggression, defensive vs. offensive styles, fairness |
| Starfighter flight | explore / patrol | very fast, 3-D | optional dogfights | heroic, exploratory | exploration vs. exploitation, curiosity, spatial navigation, wayfinding |

**What ties them together:** one humanoid avatar who can switch freely between activities (on foot → board → car → ship), and **free choice of where to go**. The activity a participant picks, when they switch, and how they move through the world are all research signals in themselves (time allocation, switching rate, exploration radius).

**Design rules so the features coexist:**
1. **One avatar, seamless transitions.** Press `B` to drop the board anywhere and `F` to get into a car or ship, no loading screens.
2. **Every activity has a "home" zone and a "wild" version.** You can skate the park or any road downhill, race the circuit or the open roads, duel at the temple or fight droids roaming elsewhere, and fly the canyon or the whole island.
3. **Shared world, shared fiction:** a frontier spaceport island where racers, skaters, pilots and an old blade order live side by side.
4. **Vehicles open up the space:** foot ≈ 6 m/s, board ≈ 12 m/s, car ≈ 80 m/s, ship ≈ 200 m/s. The island (~1.7 km across) is big enough that each speed feels right.

---

## 3. World concepts considered

| Concept | Pros | Cons |
|---|---|---|
| **A. Meridian Isle: frontier spaceport island** (chosen) | Natural reason for spaceships *and* a modern town with cars & skatepark; sea gives flight space and clear borders; compact and easy to explain to participants | Mix of sci-fi and contemporary must be art-directed consistently |
| B. Desert canyon planet (Tatooine-like) | Great canyon flying, iconic duels | Skating and GT3 racing feel out of place; close to Star Wars IP |
| C. Near-future megacity | Skating, driving natural | Flying through dense city is hard to design; very expensive to build; worse browser performance |
| D. Re-use an existing open world (e.g. OSM-derived real island, Veloren, open game maps) | Less building work | Licence mismatch (OSM = ODbL share-alike database; Veloren GPL-3 voxel art doesn't fit); real places are a confound for research (familiarity effects) |

**Decision:** build our own **procedural island**. It's fully open (CC0/AGPL), deterministic (the same seed gives the same world for every participant), small enough for the browser, and every zone can be controlled for experiments.

---

## 4. Meridian Isle — map

```
                        N (−z)
            ·  ·  sea stacks  ·  ·        ◆ Corsair Rock (pirate outpost,
                    ╲                         interceptor patrols)
                     ╲  Red Canyon (flight run, river to the north sea)
   ▲ Old Temple Ruins ╲        ▲▲ Mount Meridian
   (blade order, droids,╲         (central peak)
    rogue duelists)      ╲
        │ mountain road   ╲                ┌──────────────┐
        │                                  │ Meridian Ring│
        │                                  │ GT3 circuit  │
   ◎ Skyport ────── coastal road ───── Meridian Town ─────┘
   (landing pads,             (plaza, shops, skatepark)
    hangar, your ship)
                        S (+z)
```

| Zone | Location (x, z) | Activities | Notes |
|---|---|---|---|
| **Meridian Town** (spawn) | (30, 330) | social hub, skating, driving | Plaza, buildings, coastal road through town, street car |
| **Concrete Plaza Skatepark** | (140, 310) | skateboarding | Mini halfpipe, kicker, funbox with rail, ledges, flat rails |
| **Meridian Ring** | (460, −90) | GT3 racing | ~1.7 km closed circuit on a plateau, pit straight, curbs, sector timing, a GT3 car on the grid |
| **Skyport** | (−480, 300) | starfighter | Landing pad with your ship, hangar, tower |
| **Old Temple Ruins** | (−420, −380) | blade combat | Highland plateau, stepped temple, pillar ring, sentry droids and rogue duelists |
| **Red Canyon** | (−260, −60) → north coast | low-level flying, exploring | Winding canyon with river |
| **Mount Meridian** | (−50, −200) | flying, exploring | Central peak |
| **Corsair Rock** | (300, −1150) | dogfights | Offshore sea stack, pirate interceptor squadrons, landing pad |

Scattered **data shards** (12 collectibles) reward exploration and give a simple, neutral exploration measure for later studies.

### Fiction (light-touch, for onboarding)
*Meridian Isle used to be a military spaceport. Now it's a free port. Racers took over the old test track, skaters took over the plaza, and pilots fly from the Skyport. The blade order's temple on the highlands has been taken over by leftover sentry droids and rogue duelists, and corsairs raid the skies from Corsair Rock.*

---

## 5. Controls (prototype)

| Context | Controls |
|---|---|
| On foot | `WASD` move · mouse look · `Shift` sprint · `Space` jump · `F` enter vehicle · `B` skateboard |
| Energy blade | `Q` ignite/holster · `LMB` attack (direction = movement key held: `W` overhead, `A`/`D` side, `S` uppercut, diagonals) · `RMB` hold = manual block / aimed deflect · `E` cycle stance · `G` force push · `LMB+RMB` spin attack · strong stance + jump + `W` + attack = death-from-above |
| Skateboard | `W` push · `S` brake · `A/D` carve / spin in air · **hold `RMB` and flick mouse**: down→up = ollie, down→up-left = kickflip, down→up-right = heelflip, down→left/right = shove-it, up→down = nollie · `Space` quick ollie · `B` step off |
| GT3 car | `W` throttle · `S` brake/reverse · `A/D` steer · `Space` handbrake · `E/Q` shift up/down · `T` auto/manual · `C` traction control · `R` reset · `F` exit |
| Starfighter | mouse pitch/yaw · `A/D` roll · `W/S` throttle · `Shift` boost · `LMB` lasers · hold `RMB` lock-on, release = missile · `Space` take off · `F` land / exit |
| General | `M` map · `H` help · `Esc` pause |

---

## 6. Roadmap

1. **Art pass with open assets** (see [ASSETS.md](ASSETS.md)): Quaternius CC0 humanoid + animation library, Kenney CC0 kits (Mini Skate, Racing, Car, Space, City).
2. **Port real handling code**: LibreCorsa tyre/drivetrain model (AGPL-compatible).
3. **Physics engine**: move to Rapier (Apache-2.0) for ragdoll bails and car collisions.
4. **NPC civilians & social situations** (bystanders, help requests). These are typical research paradigms (prosocial behaviour, proxemics).
5. **Study framework** (only after ethics approval): consent screen, condition assignment via URL, event logging to a consented backend. The hooks already exist and are disabled (`src/research/`).
6. **Multiplayer** (WebRTC, as in LibreCorsa) for studies of social behaviour.
