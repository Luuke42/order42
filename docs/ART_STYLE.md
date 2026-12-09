# Art Direction — 2003 *Clone Wars* Micro-Series Style

Long-run visual direction for **Meridian Isle**, inspired by Genndy Tartakovsky's 2003 animated *Clone Wars* micro-series (clean-room stylized art; no copyrighted franchise assets).

## Core Visual Pillars

1. **Crisp 3-Band Cel Shading (`MeshToonMaterial` + Nearest Gradient Map)**
   - Sharp shadow terminators instead of soft photorealistic falloff (implemented in `src/core/toon.ts`).
   - Deep cool shadows, bold flat midtones, punchy bright rim/key highlights.
2. **Bold Graphic Silhouettes & Ink Outlines**
   - Exaggerated angular shapes: sharp wedges on speeder bikes, towering twin nacelles on podracers, sweeping geometric temple monoliths, crisp faceted clouds.
   - Selective dark inverted-hull ink outlines (`addInkOutline`) on foreground hero objects (vehicles, characters, props) so silhouettes pop cleanly even on mobile screens.
3. **High-Contrast Atmospheric Color Blocks**
   - Sunlit terracotta/ochre canyon walls, pale ivory concrete plazas, deep slate-blue sea, stark obsidian/crimson enemies vs. ivory/cobalt hero palette.
   - Bright emissive accents (cyan plasma blades, magenta podracer energy binders, amber temple braziers, glowing starfighter exhaust) read unmistakably against flat shaded geometry.
4. **Expressive Kinetic Effects**
   - Long sweeping additive motion ribbons on energy blades, crackle arcs between podracer engines, speed-widened FOV & dust bursts on skate landings and high-speed hover runs, brief hit-stop frames on sword clashes.

## Migration Plan

- **Done now**: `src/core/toon.ts` (3-band gradient map + ink outline helper), cel-shaded CC0 `Avatar` + `Duelist`, cel-shaded `SpeederBike` and `Podracer` with graphic outlines.
- **Next passes**:
  1. Convert terrain, town architecture, and temple stone to a unified cel-shaded palette with stylized painted cliff bands.
  2. Add subtle stylized screen-space rim lighting / edge detection pass (optional toggle for desktop GPUs; off on mobile).
  3. Re-texture imported CC0/CC-BY vehicle models with flat graphic livery strips rather than noisy photo-real PBR dirt maps.
