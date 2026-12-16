# Escape Order 42 -- Lightsaber Combat Design & Architecture Notes

This document archives the three major lightsaber combat iterations built and evaluated in
Escape Order 42, documenting what each paradigm contributed, why we pivoted away from
mouse-locked directional dueling, and how the active Ghost of Tsushima 4-Stance Counter
System is architected across gameplay, animation, audio, and HUD layers.

---

## Section 1: Jedi Knight: Jedi Academy Lightsaber System (Foundational Era)

### Core Mechanics Explored
1. **8-Way WASD Directional Swing Arcs (`swingFromInput`)**:
   - Movement input `(mx, my)` at swing start mapped into 8 local strike vectors plus neutral
     3-hit katana chains: forward overhead helm-cleave / iaido thrust / leaping sky-splitter,
     retreating rising uppercut / crouching low back-sweep, and lateral crescent / whirlwind
     finisher arcs.
   - Character local coordinates (`+X = LEFT`, `+Z = FORWARD`) paired every slash arc with a
     directional footwork step impulse `(stepX, stepZ)` so swings carried grounded momentum.
2. **Three Speed / Weight Tiers (Fast, Medium, Strong)**:
   - **Fast**: rapid `0.32s` swings, high movement retention (`0.90x`), low guard break (`0.24`),
     one-handed agile slashes.
   - **Medium**: balanced `0.44s` two-handed cadence, versatile 3-hit combos, moderate guard break.
   - **Strong**: heavy `0.58s` two-handed arcs, heavy lunge commitment, high damage and posture break.
3. **Blade-on-Blade Collision & Momentum Curve**:
   - Analytic segment-vs-capsule (`segSegDist`) hit detection sampled along the live animated
     hilt-to-tip plasma segment `(bladeA -> bladeB)` during the active middle window of each
     swing curve, plus continuous glowing surface scorch decals (`scorch.stamp`) whenever tips
     grazed terrain, walls, or cover props.
4. **Aerial Death-From-Above (DFA), Spin Strikes & Dual-Blade Staff**:
   - Jumping and attacking triggered a downward plunging `dfa` shockwave slam on touchdown.
   - Block-tap + Attack or Force Lightning follow-up launched a 360-degree `spin` cyclone.
   - Toggling **Dual-Blade Staff** (`staffMode`) extended a second rear emitter (`rearTip`)
     with quintic S-curve figure-8 sweeps (`staffCurve`) so both ends traced live hitboxes.

### Lessons Retained in Active Combat
- Fluid free-orbit camera movement, Arkham-style magnetic gap-closing (`findArkhamTarget`),
  aerial `dfa` plunges, Force-to-Saber combo chains (`dash_strike`, `pull_strike`, `spin`),
  live blade scorch marks, and **Dual-Blade Staff (`KeyU` / `D-Pad Left`)** as an independent
  weapon configuration that layers cleanly onto any combat stance.

---

## Section 2: For Honor Art-of-Battle Guard System (Archived in v0.23.9)

### Architecture Overview (Previously `v0.23.0` -- `v0.23.8`)
1. **2D Mouse Guard Vector & Hysteresis Wedges**:
   - A 2D unit-circle vector `(guardVecX, guardVecY)` integrated raw mouse deltas (`GUARD_MOUSE_SENS = 1/45`)
     with a central deadzone (`0.24`), rim clamping, rest-point return (`GUARD_REST_R = 0.35`),
     and `0.10 rad` angular hysteresis (`guardDirFromAngle`) dividing space into three 120-degree
     guard sectors: `top`, `left`, and `right`.
2. **Mirrored Attacker / Defender Triangles (`#guardWidget`)**:
   - A chest-projected 3-sector SVG triangle displayed the player's active guard alongside the
     opponent's mirrored guard (`enemy left -> player right`) and incoming strike telegraphs.
   - Blocking in the matching sector produced a clean clash; blocking in the wrong sector leaked
     `42%` chip damage and heavy Force posture drain.
3. **Directional Timed Parries & Guard Break Shoves**:
   - Tapping Block (`RMB` / `L2`) in the matching sector within `0.24s` of impact triggered a
     Timed Parry (including against 3rd-chain orange unblockables), shattering enemy posture.
   - Middle Click / `G` / standing `Circle` executed an unblockable Guard Break Shove to crack
     turtling duelists open for a punish.

### Why Mouse-Lock Dueling Conflicted with Star Wars Multi-Enemy Combat
1. **Camera Lock Friction**:
   - Routing mouse deltas into a 2D guard vector required locking the orbit camera whenever the
     player locked on or held `RMB` near a duelist (`isMouseGuardActive()`). In open Star Wars
     encounters -- with Scout Troopers flanking from ridges, Battle Droid squads firing crossfire,
     and two Chiss Inquisitors pressuring simultaneously -- losing free mouse camera look felt
     restrictive and disorienting compared to fluid third-person action games.
2. **Multi-Threat Scaling**:
   - A 3-direction triangle excels in isolated 1v1 duels, but breaks down visually and ergonomically
     when switching rapidly between blaster deflection, crowd control, and melee parries.
3. **Decision to Pivot**:
   - We retired the mouse-locked guard triangle completely in `v0.23.9` and pivoted to a true
     **Ghost of Tsushima 4-Stance Counter + Blue/Red Glint** combat architecture where the mouse
     ALWAYS orbits the camera freely and tactical depth comes from reading enemy archetypes,
     counter-stance switching, and split-second Blue/Red Glint timing windows.

---

## Section 3: Ghost of Tsushima 4-Stance Counter System (Active Architecture)

### 1. Enemy-Type Counter Matrix (4 Stances + Independent Dual-Blade Staff)
Dual-Blade Staff (`sab.staffMode`, toggled via `KeyU` / `D-Pad Left` / Lightsaber Workbench)
is now completely independent of stance and works seamlessly across all four stances:

| ID | Stance | Jedi Form | Color | Counter Target | Signature Heavy & Perk |
|----|--------|-----------|-------|----------------|------------------------|
| 0 | **Stone** | Form II Makashi | `#e8c468` | Single-Blade Inquisitors & Sith Duelists | Makashi Triple-Piercing Thrusts (`2.6x` Stagger vs 1-blade swordsmen) |
| 1 | **Water** | Form III Soresu | `#56d8ff` | Single Precision Blasters & Shielded Troopers | Flowing 4-Hit Surging Flurry + tight return-to-sender blaster deflection |
| 2 | **Wind** | Form IV-V Ataru-Shien | `#66f0a8` | Double-Blade Inquisitors, Act IV Shadow Master & Heavy Brutes | Typhoon Side-Kick + Overhead Breaker + **Auto-Parry** frames on heavy wind-up vs double-blades |
| 3 | **Moon** | Form VII Vaapad-Djem So | `#c870ff` | Battle Droid Swarms, `>= 2` Clustered Shooters (`18m`), Heavy Armor | 360-deg Vaapad Spinning Whirlwind Tornado + **360-deg Multi-Bolt Deflection** + Vaapad Resonance |

Dynamic targeting (`getRecommendedStance` in `src/combat/glintFx.ts`) continuously evaluates
engaged foes and gently pulses the recommended diamond on the bottom-right `#stanceDiamond` HUD
whenever the player's current stance is mismatched (or if a heavy strike hits in the wrong stance).

### 2. White Posture / Stagger Bars & Multipliers
- Every melee and tough enemy renders a crisp **White Posture / Stagger Bar** directly above its
  crimson HP bar.
- **Counter-Stance Heavy (`2.6x` Stagger)**: shatters Posture rapidly with golden-white sparks and
  a resonant `staggerCrack` cue.
- **Wrong-Stance Heavy (`0.45x` Stagger)**: deals reduced stagger and pulses a gentle HUD counter hint.
- **STAGGERED State (`2.8s`)**: enemy drops into a slumped stumble pose, cancels all attacks,
  takes **`2.2x` damage**, and suffers an immediate dramatic finisher kill if HP falls below `45%`.

### 3. Blue Glint vs. Red Glint Windows & Time Dilation (`src/game.ts`)
- Pooled 3D additive star-glint sprites (`src/combat/glintFx.ts`, ZERO dynamic `PointLight`s,
  prewarmed via `Player.getPrewarmObjects()`) flash on enemy weapons alongside projected `#glintHud`
  reticles and distinct WebAudio cues (`parryGlint` / `unblockableGlint`).
- **Blue Glint (Parryable)**:
  - Tap Block (`RMB` / `L2`) within **`0.32s`** of impact -> **PARRY** (`+0.4` Resolve, `+18` Force,
    staggers attacker).
  - Tap Block within **`0.15s`** of impact -> **PERFECT PARRY** (`0.28s` slow-mo at `0.22x`,
    golden flash + `perfectParryChime`, `+1.0` Resolve orb, instant Posture break, and a `1.1s`
    `perfectRiposteWindow` turning the next attack into a lethal counter-slash).
- **Red Glint (Unblockable)**:
  - Cannot be blocked or parried.
  - Tap Evade (`C` / `Circle`) within **`0.22s`** of impact -> **PERFECT DODGE** (`0.32s` slow-mo
    at `0.20x`, agile flank sidestep, cyan-gold afterimage ring, `perfectDodgeWhoosh`, `+1.0` Resolve
    orb, and a `1.0s` `perfectDodgeCounterWindow` unlocking a blazing slow-mo side-slash counter).
- **Stance Wheel Slow-Mo**: holding `Alt` (PC) or `RT/R2` (Gamepad, saber lit) slows gameplay to
  `0.22x` while picking a stance (`1-4` / click / `A-B-X-Y`). DRS low-FPS counters automatically
  pause during slow-mo so render targets never thrash (`AGENTS.md` Rule 2).

### 4. Golden Resolve Orbs (`0..4`) & Mythic Techniques
- Earned from Perfect Parries (`+1.0`), Perfect Dodges (`+1.0`), Parries (`+0.4`), Stagger Breaks
  (`+0.5`), and defeated enemies (`+0.35`).
- **Heavenly Strike (`R` / `G` / `LB+RB`, 1 Resolve)**: unstoppable golden-violet lightning iaido
  dash-slash ignoring enemy guard for massive damage (`112`) and posture shatter (`95`) with slow-mo
  follow-through.
- **Force Breath Heal (`H` / `D-Pad Down`, 1 Resolve)**: instant resolve inhale + emerald-cyan
  Force pulse restoring `+45` HP and `+20` Force.

### 5. Full-Body Skeletal Choreography & Zanshin
- Distinct stance idle silhouettes (Stone Chudan center guard, Water high right-ear one-handed
  guard, Wind low waist-left Ataru stance, Moon heavy shoulder-poised Vaapad stance).
- Full-body animation channels (`bodyDip`, `bodyLeanX`, `bodyLeanZ`, `bodySpinYaw`, `kickSide`/`kickAmt`
  for Wind Typhoon Kick leg extension, and `lungeStride` for wide Makashi / Iaido lunges) drive
  both `Avatar` IK and `MaceWinduSkin.syncFromAvatar()`.
- Finishing the final enemy in a nearby group triggers a dramatic slow-mo **Zanshin** blade-flick
  follow-through pose before returning smoothly to stance idle.
