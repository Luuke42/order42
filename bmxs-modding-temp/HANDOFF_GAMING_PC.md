# Gaming PC Handoff Guide (BMX Streets + Antigravity)

Use this checklist when you clone this repository onto the computer where **BMX Streets** is installed and resume with Antigravity.

---

## 1. Prerequisites on the Gaming PC

1. **BMX Streets** installed via Steam (default path: `C:\Program Files (x86)\Steam\steamapps\common\BMX Streets`).
2. **MelonLoader** (`v0.6.x+`, .NET 6 IL2CPP):
   - Download from [LavaGang/MelonLoader](https://github.com/LavaGang/MelonLoader/releases).
   - Install onto `BMX Streets.exe`.
   - Launch BMX Streets **once** so MelonLoader generates:
     - `BMX Streets\MelonLoader\net6.0\`
     - `BMX Streets\MelonLoader\Il2CppAssemblies\`
     - `BMX Streets\Mods\`
3. **.NET 6 / .NET 8 SDK** (for building `mods/skaterxl-skateboard/SkaterXLBoard.csproj` via `dotnet build`).
4. **Unity Hub + Unity `2022.3.5f1` (LTS)** with **HDRP** support — required for exporting custom maps and bike part asset bundles matching BMX Streets' exact engine version.
5. **Community Unity Exporter Tools** (from the BMX Streets / Volution Modding Discord):
   - Map Exporter package (bundles scene + grind splines + layers into `Documents\BMX Streets\Maps\`).
   - Bike Part / Gear Exporter templates (exact pivot origins, bone/socket names, and shader references for tires and pivotal seats).

---

## 2. Providing Reference Photos (Optional, High Impact)

Drop real-world photos into the `references/` folders and ask Antigravity to match them:

- `mods/bockenem-skatepark/references/`:
  - Aerial / Google Maps top-down screenshot of **Skatepark Bockenem (Karl-Binder-Straße, 31167 Bockenem)** + ground-level photos of every ramp, ledge, rail, bank, and coping.
  - Antigravity will update `mods/bockenem-skatepark/layout.json` and regenerate the exact 1:1 park geometry and textures.
- `mods/khe-mac2-tires/references/`:
  - Close-up of KHE MAC2+ tread & sidewall stamp (wire vs Kevlar folding, blackwall vs tanwall, MAC2+ vs MAC2 Proof).
- `mods/odyssey-aitken-seat/references/`:
  - Top/side photos of your preferred Odyssey Aitken Pivotal colorway (standard black quilted vinyl, brown, kevlar panels, logo patch detail).

---

## 3. Building & Wiring the SkaterXL Skateboard Mod

1. Copy `mods/skaterxl-skateboard/Directory.Build.props.example` to `mods/skaterxl-skateboard/Directory.Build.props.local` and set `<GameBaseDir>` to your BMX Streets Steam folder.
2. Build the mod:
   ```powershell
   dotnet build mods/skaterxl-skateboard/SkaterXLBoard.csproj -c Release
   ```
   The `.csproj` automatically copies `SkaterXLBoard.dll` into `$(GameBaseDir)\Mods\`.
3. Launch BMX Streets and load into any park:
   - Press **`F9`** to run the built-in `GameInspector`. It writes a full dump of active player, bike, rider IK, camera rig, and grind-spline classes/components to `BMX Streets\UserData\SkaterXLBoard_Inspection.txt`.
   - Share `SkaterXLBoard_Inspection.txt` (or let Antigravity read it directly on that machine).
   - Antigravity will then replace the placeholder hooks in `Runtime/BikeHandoffBridge.cs` with exact Harmony patches against BMX Streets' `Il2CppAssemblies` (hiding/freezing the BMX bike, binding the rider's feet/IK to the skateboard deck, hooking the follow camera, and snapping grinds onto native map grind splines).
   - Press **`F8`** in-game to toggle seamlessly between **BMX Mode** and **SkaterXL Skateboard Mode**!

---

## 4. Reference Inspiration: `SK8-ENGINE/skate-3-rust-engine`

For advanced physics parity (spline projection math, ramp transition alignment, grind lock tolerances, and trick state machines), you can optionally clone [SK8-ENGINE/skate-3-rust-engine](https://github.com/SK8-ENGINE/skate-3-rust-engine) alongside this repo on your gaming PC as a read-only physics reference while keeping our MelonLoader mod 100% pure C# (no native DLL ABI/crash issues inside Unity IL2CPP) — or experiment with a Rust `cdylib` FFI backend later if desired.
