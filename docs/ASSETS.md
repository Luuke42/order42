# Open assets used & how to add more

## Currently included open assets

| Asset | Source | Licence | Location |
|---|---|---|---|
| Animated humanoid character + 46 clips (walk/jog/sprint/jump/swim/roll/hit/death/sword) | **Quaternius – Universal Animation Library (Standard)** via [J-Ponzo/gltf-universal-animation-library](https://github.com/J-Ponzo/gltf-universal-animation-library) | **CC0 1.0** | `public/assets/ual/` |
| Concave popsicle skateboard, trucks, graphic, vehicles, world, sound effects | Procedural Three.js geometry + CanvasTexture + WebAudio | **CC0** | `src/` |

When you add more external assets, **prefer CC0** (no conditions). CC-BY is fine but needs a credit in `ASSETS_CREDITS.md`. **Avoid** CC-BY-NC / CC-BY-ND (not "open" for GitHub redistribution and derivative works), "Standard/Editorial" licences, Mixamo-derived files (Adobe terms forbid redistributing raw files), and any fan-art of Star Wars ships, characters or blades (trademark/copyright).

## Recommended CC0 packs (verified licences)

| Need | Source | Licence | Notes |
|---|---|---|---|
| Humanoid character + rig | **Quaternius – Universal Base Characters / Ultimate Animated Character Pack** (quaternius.com) | CC0 | glTF, standard humanoid rig |
| Animations (locomotion, combat, falls) | **Quaternius – Universal Animation Library 1 & 2** | CC0 | 120+ clips on one rig: walk/run/jump, sword combos, deaths |
| Skatepark pieces, boards, skater | **Kenney – Mini Skate** (kenney.nl) | CC0 | ramps, rails, characters |
| Race track pieces, GT car | **Kenney – Racing Kit**, **Car Kit** | CC0 | low-poly; good stand-ins for the circuit and street cars |
| Spaceships, pads, sci-fi props | **Kenney – Space Kit**, **Quaternius – Ultimate Spaceships / Sci-Fi Essentials** | CC0 | generic fighters (not Star Wars look-alikes) |
| Town buildings | **Kenney – City Kit (Commercial / Suburban)** | CC0 | modular |
| Nature (trees, rocks) | **Quaternius – Ultimate Nature Pack / Stylized Nature MegaKit** | CC0 | replaces the instanced cones |
| Robots/droids | **Quaternius – Mech / Robot packs** | CC0 | sentry droids |
| Textures / HDRIs | **Poly Haven**, **ambientCG** | CC0 | PBR textures and sky HDRIs |
| Sound effects | **Kenney – Sci-fi Sounds / Impact Sounds**, **freesound.org (CC0 filter)** | CC0 | lasers, impacts, engines |

## Using Sketchfab safely

Sketchfab hosts many great models, but licences differ per model:

1. Search → **Filters → Downloadable** and **License: CC0** (or CC Attribution).
2. Open the model page and check the licence badge again (authors change them).
3. Download **glTF/GLB**, keep the page URL, author and licence in `ASSETS_CREDITS.md`.
4. Skip anything tagged as fan art of a franchise (Star Wars, Skate, etc.) even if it says CC-BY. The uploader can't license IP they don't own.

Good search terms that produce generic, IP-free results: `low poly starfighter`, `sci-fi interceptor`, `GT race car low poly`, `skateboard`, `skatepark ramp`, `ancient temple ruins`, `sentry robot`, `stylized island`, `energy sword`.

## How to plug assets in

* Characters: replace `Humanoid` (`src/entities/humanoid.ts`) with a `GLTFLoader` model + `AnimationMixer`. Keep the same origin (feet) and facing (+Z). The blade attaches to the right-hand bone.
* Vehicles: load the GLB into `Car.chassis` / `Ship.model`. Wheel pivots are expected at the same local positions.
* World props: `WorldBuilder` (`src/world/builders.ts`). Keep the collider calls (`phys.addOBB`, `phys.walkables`) next to each visual mesh.
