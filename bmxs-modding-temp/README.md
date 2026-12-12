# BMX Streets Open-Source Mod Suite (`Luuke42`)

An open-source (MIT-licensed) collection of custom maps, bike parts, and gameplay mods for **BMX Streets** (Unity `2022.3.5f1` LTS / HDRP / IL2CPP + MelonLoader).

- **Repository:** `https://github.com/Luuke42/bmxs-modding`
- **Live 3D Viewer (GitHub Pages):** `https://luuke42.github.io/bmxs-modding/` *(enable Pages on `main` / `/ (root)`)*
- **Third-Party Credits (CC-BY-4.0 Sketchfab Foliage):** See [`CREDITS.md`](CREDITS.md)

## Planned & Scaffolded Mods

| Mod | Folder | Type | Status |
|---|---|---|---|
| **Skatepark Bockenem (Germany)** | `mods/bockenem-skatepark/` | Custom Map (Unity AssetBundle) | Parametric baseline mesh, layout JSON & PBR textures generated — ready for real-world photo refinement & Unity export |
| **KHE MAC2+ BMX Tires** | `mods/khe-mac2-tires/` | Custom Bike Part (Mesh + PBR Textures) | 20"×2.30" ETRTO 55-406 mesh + 2048px micro-tread & sidewall PBR/HDRP MaskMap textures generated |
| **Odyssey Aitken Pivotal Seat** | `mods/odyssey-aitken-seat/` | Custom Bike Part (Mesh + PBR Textures) | 238×128 mm mid-padded Pivotal mesh + 2048px quilted diamond-stitch PBR/HDRP MaskMap textures generated |
| **SkaterXL-Style Skateboard Mod** | `mods/skaterxl-skateboard/` | MelonLoader IL2CPP C# Mod + 3D Board | Dual-stick SkaterXL input/physics/trick core + MelonLoader runtime bridge + scene inspector + 3D skateboard mesh ready for gaming-PC integration |

---

## Repository Layout

```text
bmx-streets-mods/
├── LICENSE                              # MIT License
├── README.md                            # This file
├── HANDOFF_GAMING_PC.md                 # Step-by-step continuation guide for Antigravity on the PC with BMX Streets installed
├── tools/
│   └── mesh_utils.py                    # Shared OBJ + binary glTF (.glb) & HDRP MaskMap utilities
└── mods/
    ├── bockenem-skatepark/
    │   ├── README.md
    │   ├── layout.json                  # Editable obstacle coordinates & dimensions (meters)
    │   ├── generate_park.py             # Generates .obj, .glb, top-down blueprint PNG & PBR textures
    │   ├── references/                  # Drop Bockenem photos & aerial views here
    │   └── output/                      # Generated 3D meshes, textures & blueprint preview
    ├── khe-mac2-tires/
    │   ├── README.md
    │   ├── generate_tire.py             # Generates 20"x2.30" tire mesh + tread/sidewall PBR + HDRP MaskMap
    │   ├── references/                  # Drop KHE MAC2+ reference photos here
    │   └── output/                      # Generated .obj, .glb, albedo/normal/roughness/ao/maskmap PNGs
    ├── odyssey-aitken-seat/
    │   ├── README.md
    │   ├── generate_seat.py             # Generates Pivotal seat mesh + quilted diamond PBR + HDRP MaskMap
    │   ├── references/                  # Drop Odyssey Aitken Pivotal reference photos here
    │   └── output/                      # Generated .obj, .glb, albedo/normal/roughness/ao/maskmap PNGs
    └── skaterxl-skateboard/
        ├── README.md
        ├── SkaterXLBoard.csproj         # .NET 6 MelonLoader IL2CPP project
        ├── Directory.Build.props.example
        ├── generate_skateboard.py       # Generates 8.25" popsicle deck + trucks + wheels (.obj / .glb)
        ├── output/                      # Generated skateboard 3D mesh & grip/deck textures
        └── src/
            ├── Core/                    # Pure C# SkaterXL physics, dual-stick interpreter & trick detector
            └── Runtime/                 # MelonLoader IL2CPP entry point, game inspector & runtime mesh loader
```

---

## Interactive 3D Viewer (Phone & PC)

A single-file, offline-ready WebGL 3D viewer is included at [`viewer/index.html`](viewer/index.html) (and linked from the root [`index.html`](index.html)) containing **all 4 models** (Skatepark Bockenem + grind splines + scenery toggle, KHE MAC2+ Blackwall/Tanwall tire, Odyssey Aitken Black/Brown seat, and SkaterXL 8.25" skateboard):

- **On PC:** Double-click `viewer/index.html` in any browser (zero server, zero internet, zero CORS issues). You can also open the multi-material `.glb` files in Windows 3D Viewer or Blender.
- **On Phone (iOS / Android):**
  1. **Easiest (GitHub Pages):** After pushing to `Luuke42/<repo>`, enable **Settings → Pages → Branch: `main` / `/ (root)`**. Open `https://luuke42.github.io/<repo>/` on your phone for full touch orbit, pinch-zoom, and 2-finger pan.
  2. **Offline / Direct file:** Copy `viewer/index.html` (~1.4 MB) directly to your phone and open it in Safari or Chrome.

Regenerate the viewer after any model edit with:
```powershell
python tools/build_viewer.py
```

---

## Syncing With Your GitHub Repo (`Luuke42`)

This folder is already initialized as its own standalone Git repository. Once you create the empty repository on GitHub (for example `https://github.com/Luuke42/bmx-streets-mods`), connect and push:

```powershell
cd bmx-streets-mods
git remote add origin https://github.com/Luuke42/bmx-streets-mods.git
git branch -M main
git push -u origin main
```

---

## Regenerating All Assets Locally

Requires Python 3.8+ with `numpy` and `Pillow`:

```powershell
python mods/bockenem-skatepark/generate_park.py
python mods/khe-mac2-tires/generate_tire.py
python mods/odyssey-aitken-seat/generate_seat.py
python mods/skaterxl-skateboard/generate_skateboard.py
```

## Continuing on the Gaming PC

See [`HANDOFF_GAMING_PC.md`](HANDOFF_GAMING_PC.md) for the exact checklist to install MelonLoader, dump the BMX Streets IL2CPP assemblies, export Unity `2022.3.5f1` HDRP bundles, and wire up the SkaterXL mod directly against the live game.
