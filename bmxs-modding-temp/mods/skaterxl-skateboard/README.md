# SkaterXL-Style Skateboard Mod for BMX Streets (MelonLoader IL2CPP)

Brings **SkaterXL's dual-stick independent foot control & physics** directly into **BMX Streets** via **MelonLoader** (.NET 6 / IL2CPP), allowing you to ride a skateboard on any BMX Streets map (including Skatepark Bockenem!).

---

## Controls (Authentic SkaterXL Mapping)

| Action | Gamepad (Xbox / DualSense) | Keyboard Fallback |
|---|---|---|
| **Toggle BMX ↔ Skateboard** | — | `F8` |
| **Switch Stance (Regular / Goofy)** | — | `F7` |
| **Dump BMX Streets Scene Info** | — | `F9` |
| **Left Foot** (Front in Regular, Back in Goofy) | Left Stick (`LS`) | `W/A/S/D` |
| **Right Foot** (Back in Regular, Front in Goofy) | Right Stick (`RS`) | `Arrow Keys` |
| **Crouch / Load Ollie Pop** | Pull Back-Foot Stick Down | Hold `S` / `Down` |
| **High Pop** | Pull Both Sticks Down before Pop | Hold `S` + `Down` |
| **Nollie / Switch Pop** | Push Front-Foot Stick Up | Hold `W` / `Up` |
| **Kickflip / Heelflip** | Flick Front-Foot Stick Left / Right on Pop | Tap `A` / `D` on Pop |
| **Shuvit / 360 Flip Scoop** | Sweep Back-Foot Stick Left / Right while Popping | Hold `Left`/`Right` during Pop |
| **Catch Board Mid-Air** | Click `L3` / `R3` (or center sticks) | `Space` |
| **Carve (Ground) / Body Spin (Air)** | `LT` / `RT` | `Q` / `E` |
| **Push (Regular) / Push (Mongo)** | `A` / `X` | `Left Shift` / `Left Ctrl` |
| **Brake / Powerslide** | `B` | `C` |
| **Manual / Nose Manual** | Half-tilt Back / Front Stick (`~25%–65%`) | `R` / `F` |

---

## Architecture & Relationship to `skate-3-rust-engine`

```text
src/
├── Core/                               # 100% pure C# (engine-agnostic, unit-testable)
│   ├── SkateTypes.cs                   # Vec3, Stance, BoardPhysicsState, GrindType
│   ├── SkaterXLInputInterpreter.cs     # Dual-stick SkaterXL gesture & flick/scoop solver
│   ├── SkateboardPhysicsEngine.cs      # Suspension, carving, pop, 3-axis trick physics, grinds
│   └── TrickDetector.cs                # Real-time flip/shuv/spin/grind trick recognizer
└── Runtime/                            # MelonLoader IL2CPP Unity bridge
    ├── SkaterXLMod.cs                  # MelonMod lifecycle, F8/F9 hotkeys, OnGUI HUD
    ├── BikeHandoffBridge.cs            # Suspends BMX bike & hands camera/position to board
    ├── GameInspector.cs                # F9 scene & IL2CPP component dumper for BMX Streets
    └── ProceduralSkateboardVisual.cs   # Runtime deck/truck/wheel visual builder
```

### Why Pure C# + Optional `skate-3-rust-engine` Physics Reference?
- **[SK8-ENGINE/skate-3-rust-engine](https://github.com/SK8-ENGINE/skate-3-rust-engine)** is an excellent open-source reference for **grind spline projection, transition/ramp normal alignment, and trick state machines**.
- Keeping the MelonLoader mod itself in **pure C# (.NET 6)** avoids native DLL ABI/marshaling crashes inside Unity IL2CPP while letting us port any spline/physics algorithms directly into `src/Core/` (or optionally load a Rust `cdylib` via `[DllImport]` later if you ever want to share a Rust solver directly).

---

## Building on Your Gaming PC

1. Install **MelonLoader v0.6+** onto `BMX Streets.exe` and launch the game once to generate `MelonLoader\Il2CppAssemblies\`.
2. Copy [`Directory.Build.props.example`](Directory.Build.props.example) to `Directory.Build.props.local` and set `<GameBaseDir>` to your BMX Streets folder.
3. Run:
   ```powershell
   dotnet build SkaterXLBoard.csproj -c Release
   ```
4. Launch BMX Streets, press **`F9`** once inside a map to dump `UserData/SkaterXLBoard_Inspection.txt`, and press **`F8`** to ride the skateboard!
