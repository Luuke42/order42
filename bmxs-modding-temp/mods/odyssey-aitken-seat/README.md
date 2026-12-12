# Odyssey Aitken Pivotal Seat Mod — BMX Streets

Accurate 3D mesh and 2048×2048 PBR texture suite inspired by the **Odyssey Mike Aitken Signature Pivotal BMX Seat** (mid-size padding, quilted diamond top cover, Pivotal center access patch).

## Real-World Specifications Modeled

- **Length:** 238 mm (along `Z`, nose toward `+Z`, tail toward `-Z`)
- **Max Width:** 128 mm (pinchable tapered nose, broad rounded BMX rear)
- **Padding Profile:** Mid-padded domed profile with subtle rear kick and molded underside Pivotal shell
- **Mounting Origin:** Pivotal pivot boss centered at `(0, 0, 0)`
- **Cover Detail:** Quilted diamond-pattern top with recessed dimple buttons, stitched perimeter seams, synthetic leather/vinyl micro-grain, and centered Pivotal Allen-bolt access slit patch (`black_classic` and `vintage_brown` variants included)

## Files

- [`generate_seat.py`](generate_seat.py) — Builds:
  - `output/odyssey_aitken_pivotal_seat.obj` & `output/odyssey_aitken_pivotal_seat.glb`
  - `output/aitken_albedo_black.png` & `output/aitken_albedo_brown.png`
  - `output/aitken_normal.png`
  - `output/aitken_roughness.png`
  - `output/aitken_ao.png`
  - `output/aitken_hdrp_maskmap.png`
- [`references/`](references/) — Drop photos of your exact Odyssey Aitken Pivotal colorway (e.g., Nightwolf, Black/Red, All-Black, Kevlar side panels) to dial in stitch color, logo patch, and cover fabric 1:1.

## Unity `2022.3.5f1` / BMX Streets Integration (on Gaming PC)

1. Match scale & Pivotal bolt origin `(0, 0, 0)` against the BMX Streets Seat Template mesh from the community modding package.
2. Assign an HDRP/Lit material with `aitken_albedo_black.png`, `aitken_normal.png`, and `aitken_hdrp_maskmap.png` (sRGB unchecked).
3. Export via the BMX Streets custom part pipeline / mod.io gear loader.
