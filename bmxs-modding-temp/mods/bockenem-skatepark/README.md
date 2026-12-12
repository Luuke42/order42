# Skatepark Bockenem (Germany) — BMX Streets Custom Map

**Real-world location:** Kinder- und Jugendtreff „Konfetti“, Karl-Binder-Straße 6, 31167 Bockenem, Lower Saxony, Germany.  
**Obstacles:** Precast concrete **Populär** skatepark elements on an angled trapezoidal municipal asphalt pad.

---

## Recreated Obstacles (Matched From Aerial + 6 Ground Photos)

1. **Angled Trapezoidal Asphalt Pad** (`~30m × 20m` matching `references/aerial_google_maps.jpg`).
2. **North Populär Concrete Bank Ramp** (`references/ref06_populaer_bank_ramp.jpg`, `ref04`):
   - `3.60m` wide × `1.50m` tall precast concrete bank with curved bottom lip, steel transition plate, rounded rollover deck, and 3-sided galvanized vertical-picket safety guardrail.
3. **South Populär Concrete Quarter Pipe** (`references/ref04`, `ref05`):
   - `2.75m` wide × `1.50m` tall steep concrete transition with steel coping, bottom transition plate, and 3-sided galvanized vertical-picket safety guardrail.
4. **Central Populär Funbox / Pyramid with Hubba & 3-Stair** (`references/ref02`, `ref04`, `ref05`):
   - North & South concrete banks (`0.75m` center deck) + West 3-sided **hipped pyramid bank** with mitered metal transition plates.
   - East **up-flat-down concrete Hubba ledge** with galvanized steel angle-iron coping.
   - East **3-stair concrete set** tucked beside the hubba + iconic green wheelie bin.
5. **West Precast Concrete Curb / Manual Pad** (`references/ref01_curb_west_trees.jpg`, `ref03`):
   - `3.80m × 0.90m × 0.32m` 2-segment concrete ledge with steel coping edges.
6. **West Galvanized Square Flatbar Rail** (`references/ref02`, `ref03_flatbar_curb_pavilion.jpg`):
   - `4.40m` long × `0.36m` high square steel rail on 4 square legs along the west edge.
7. **Surrounding Bockenem Scenery** (`scenery_*` mesh groups for easy Unity layer separation):
   - **Jugendtreff „Konfetti“** two-story brown building with red-tile pitched roof along the East side, perimeter fence & hedge, West spruce & Lombardy poplar tree lines, and North wooden park shelter.

---

## Generated Outputs

Run `python generate_park.py` to rebuild everything in `output/`:
- `bockenem_skatepark.obj` & `bockenem_skatepark.glb` — Full grouped 3D park (obstacles + surroundings, `1 unit = 1 meter`, Y-up).
- `bockenem_obstacles_only.obj` & `bockenem_obstacles_only.glb` — Rideable pad + obstacles only (ideal for clean Unity MeshColliders).
- `grind_splines.json` — World-space start/end coordinates for every rail, coping, curb edge, and the 3-segment up-flat-down hubba ledge.
- `output/textures/` — **10 complete 1024px PBR texture sets** (30 maps: Albedo + Normal + Unity HDRP MaskMap) for `asphalt`, `concrete`, `galvanized_steel`, `roof_tiles`, `wood_cladding`, `white_plaster`, `brick_pavers`, `grass`, `foliage`, and `bark` + **`bockenem_skybox.png`** (2048×1024 seamless 360° cloud skybox) + `textures_contact_sheet.png`.
- `Skatepark Bockenem.png`, `bockenem_blueprint.png`, `preview_looking_north.png`, `preview_isometric.png` — Thumbnail & visual verification renders.

---

## Unity `2022.3.5f1` (HDRP) 1-Click Export Workflow (on Gaming PC)

Verified directly against working BMX Streets custom maps (`UnityFS` v8, **Unity `2022.3.5f1`**, LZMA Scene AssetBundle without file extension + matching `.png` thumbnail):

```text
Documents\BMX Streets\Maps\
├── Skatepark Bockenem          # Unity 2022.3.5f1 Scene AssetBundle (no extension)
└── Skatepark Bockenem.png      # Matching 1920x1080 RGBA thumbnail
```

### Automatic Setup & Export via [`BockenemMapBuilder.cs`](unity-package/Editor/BockenemMapBuilder.cs)

1. Open your **Unity `2022.3.5f1`** HDRP project (ideally the Volution / BMX Streets Map Template project).
2. Copy `unity-package/Editor/` and `output/` into `Assets/BockenemSkatepark/` inside your Unity project.
3. In the Unity menu bar click **`Tools → BMX Streets → 1. Setup Bockenem Scene`**:
   - Imports `bockenem_skatepark.obj` at `1:1` meter scale, builds and assigns HDRP/Lit PBR materials (`asphalt_*`, `concrete_*`, galvanized steel, Jugendtreff Konfetti facade), adds `MeshCollider`s to all rideable surfaces, and creates `SpawnPoint`.
4. *(Optional)* If your Volution template uses a custom Spawn prefab or Grind Spline component, snap them onto `SpawnPoint` and the coordinates listed in `output/grind_splines.json`.
5. Click **`Tools → BMX Streets → 2. Export BMX Streets Map Bundle`** — exports `Exports/BockenemSkatepark/Skatepark Bockenem` and `Skatepark Bockenem.png` ready to drop straight into `Documents\BMX Streets\Maps\`.
