# KHE MAC2+ BMX Tire Mod — BMX Streets

Accurate 3D mesh and 2048×2048 PBR texture suite inspired by the **KHE MAC2+** folding park/street BMX tire (`20" x 2.30"`, ETRTO `55-406`, `120 PSI / 8 bar`).

## Real-World Specifications Modeled

- **Rim Bead Seat Diameter:** 406 mm (20" BMX)
- **Inflated Section Width:** 58.4 mm (2.30")
- **Outer Diameter:** ~512 mm (wheel axle centered at `(0, 0, 0)`, wheel axis along `X`)
- **Tread Pattern:** Fast-rolling low-profile center strip + angled directional sipes + fine micro-knurled shoulders
- **Sidewall:** Supple thin high-TPI casing texture with hot-patch `KHEBIKES / MAC2+` sidewall branding (Blackwall + Tanwall variants included)

## Files

- [`generate_tire.py`](generate_tire.py) — Builds:
  - `output/khe_mac2_tire.obj` & `output/khe_mac2_tire.glb`
  - `output/khe_mac2_albedo_blackwall.png` & `output/khe_mac2_albedo_tanwall.png`
  - `output/khe_mac2_normal.png`
  - `output/khe_mac2_roughness.png`
  - `output/khe_mac2_ao.png`
  - `output/khe_mac2_hdrp_maskmap.png` (Unity HDRP Lit MaskMap: R=Metallic, G=AO, B=Detail, A=Smoothness)
- [`references/`](references/) — Drop close-up photos of your exact KHE MAC2+ / MAC2 Proof tire here to match logo fonts, colors, or tread groove spacing 1:1.

## Unity `2022.3.5f1` / BMX Streets Integration (on Gaming PC)

1. Compare the wheel center & axle orientation against the BMX Streets Tire Template mesh from the community modding tools (this mesh is centered at `(0,0,0)` with axle along `X`, matching Unity's standard wheel axis).
2. Assign an HDRP/Lit material with `khe_mac2_albedo_blackwall.png` (or `tanwall`), `khe_mac2_normal.png`, and `khe_mac2_hdrp_maskmap.png` (sRGB unchecked).
3. Export via the BMX Streets custom bike part pipeline / mod.io gear loader.
