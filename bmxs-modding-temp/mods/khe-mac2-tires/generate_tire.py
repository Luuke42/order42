"""Procedural 3D mesh and 2048x2048 PBR texture generator for KHE MAC2+ (20" x 2.30") BMX tires.

Outputs:
- output/khe_mac2_tire.obj
- output/khe_mac2_tire.glb (with embedded blackwall albedo)
- output/khe_mac2_albedo_blackwall.png
- output/khe_mac2_albedo_tanwall.png
- output/khe_mac2_normal.png
- output/khe_mac2_roughness.png
- output/khe_mac2_ao.png
- output/khe_mac2_hdrp_maskmap.png
"""

from __future__ import annotations

import math
import os
import sys
from typing import List, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT_DIR, "tools"))

from mesh_utils import MeshBuilder, height_to_normal, pack_hdrp_mask_map


def build_tire_mesh(
    rim_bead_radius: float = 0.203,
    section_width: float = 0.0584,
    section_height: float = 0.054,
    radial_segments: int = 96,
    profile_segments: int = 40,
) -> MeshBuilder:
    """Build a realistic 20x2.30 BMX tire revolved around the X axle.

    Cross-section coordinates: (x = lateral width, r = radial distance from axle).
    """
    mesh = MeshBuilder("KHE_MAC2_Tire_20x230")

    # Parametric cross-section from left bead (t=0) -> crown (t=0.5) -> right bead (t=1)
    # Using a slightly flattened superellipse crown & cinched bead for authentic inflated BMX profile
    profile: List[Tuple[float, float]] = []
    bead_half_w = 0.017  # 34mm inner rim width
    max_half_w = section_width * 0.5

    for j in range(profile_segments + 1):
        t = j / profile_segments
        # Angle goes from -pi*0.72 (left bead) through 0 (top crown) to +pi*0.72 (right bead)
        ang = (t - 0.5) * 2.0 * (math.pi * 0.70)
        # Lateral X
        sin_a = math.sin(ang)
        cos_a = math.cos(ang)
        # Bulge outward smoothly then tuck in at bead
        tuck = 1.0 if abs(ang) < math.pi * 0.5 else (0.62 + 0.38 * math.cos((abs(ang) - math.pi * 0.5) / (math.pi * 0.20) * math.pi * 0.5))
        lat_x = math.copysign(abs(sin_a) ** 0.90, sin_a) * max_half_w * tuck
        # Blend exact bead endpoints to rim width
        if j == 0:
            lat_x = -bead_half_w
        elif j == profile_segments:
            lat_x = bead_half_w

        # Radial distance from axle
        # Normalize cos_a from [cos(0.70*pi), 1.0] -> [0, 1]
        c_min = math.cos(math.pi * 0.70)
        h_norm = (cos_a - c_min) / (1.0 - c_min)
        # Slight high-pressure rounding at the crown
        r = rim_bead_radius + (h_norm ** 0.88) * section_height
        profile.append((lat_x, r))

    # Arc-length V parameter along profile for undistorted UVs
    arc_v = [0.0]
    for j in range(1, len(profile)):
        dx = profile[j][0] - profile[j - 1][0]
        dr = profile[j][1] - profile[j - 1][1]
        arc_v.append(arc_v[-1] + math.hypot(dx, dr))
    total_v = arc_v[-1]
    v_coords = [v / total_v for v in arc_v]

    # Build rings around X-axis
    grid: List[List[int]] = []
    for i in range(radial_segments + 1):
        u = i / radial_segments
        theta = u * 2.0 * math.pi
        ct, st = math.cos(theta), math.sin(theta)
        ring: List[int] = []
        for j, (lat_x, rad) in enumerate(profile):
            py = rad * ct
            pz = rad * st
            ring.append(mesh.add_vertex((lat_x, py, pz), (0.0, ct, st), (u, v_coords[j])))
        grid.append(ring)

    start = mesh.begin_group("tire_casing")
    for i in range(radial_segments):
        for j in range(profile_segments):
            a = grid[i][j]
            b = grid[i + 1][j]
            c = grid[i + 1][j + 1]
            d = grid[i][j + 1]
            mesh.add_quad(a, b, c, d)
    mesh.end_group("tire_casing", start)

    mesh.recompute_smooth_normals()
    return mesh


def _load_font(size: int) -> ImageFont.ImageFont:
    candidates = [
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\calibrib.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                pass
    return ImageFont.load_default()


def generate_tire_textures(out_dir: str, tex_size: int = 2048) -> None:
    """Generate 2048x2048 PBR texture maps for the KHE MAC2+ BMX tire.

    UV layout:
      U (horizontal, 0..1) = Circumference around tire (seamless)
      V (vertical, 0..1)   = Cross-section from left bead (0) -> crown (0.5) -> right bead (1)
        - Tread band: V in [0.28, 0.72]
        - Left sidewall: V in [0.06, 0.27]
        - Right sidewall: V in [0.73, 0.94]
    """
    H = W = tex_size
    u = np.linspace(0.0, 1.0, W, endpoint=False, dtype=np.float32)[None, :]  # (1, W)
    v = np.linspace(0.0, 1.0, H, endpoint=False, dtype=np.float32)[:, None]  # (H, 1)

    dv = v - 0.5  # [-0.5, 0.5], 0 = center crown
    abs_dv = np.abs(dv)

    rng = np.random.default_rng(2026)
    micro_grain = rng.normal(0.0, 0.015, (H, W)).astype(np.float32)

    # --- Heightmap construction ---
    height = np.full((H, W), 0.55, dtype=np.float32)

    # 1. Tread zone mask (smooth transition at tread shoulder |dv| ~ 0.215)
    tread_mask = np.clip((0.22 - abs_dv) / 0.012, 0.0, 1.0)

    # Smooth low-profile fast-rolling center spine (|dv| < 0.032) with micro-sipes
    center_groove_wave = np.sin(2.0 * math.pi * (u * 56.0 + abs_dv * 18.0))
    # Angled KHE MAC2 directional chevron channels outside center spine
    chevron_phase = (u * 48.0 + abs_dv * 11.5) % 1.0
    chevron_groove = np.clip(1.0 - np.abs(chevron_phase - 0.5) * 9.5, 0.0, 1.0)
    # Cross-sipes forming low-profile diamond micro-blocks
    cross_phase = (u * 48.0 - abs_dv * 11.5) % 1.0
    cross_groove = np.clip(1.0 - np.abs(cross_phase - 0.5) * 11.0, 0.0, 1.0)

    # Combine: center spine stays smooth & fast; mid-tread has shallow directional channels; shoulder has micro-knurling
    mid_band = np.clip((abs_dv - 0.025) / 0.015, 0.0, 1.0) * np.clip((0.155 - abs_dv) / 0.015, 0.0, 1.0)
    shoulder_band = np.clip((abs_dv - 0.145) / 0.012, 0.0, 1.0) * np.clip((0.215 - abs_dv) / 0.010, 0.0, 1.0)

    # Fine micro-knurling on shoulders for ramp grip
    knurl_u = np.sin(2.0 * math.pi * u * 192.0)
    knurl_v = np.sin(2.0 * math.pi * v * 160.0)
    micro_knurl = (knurl_u * knurl_v) * 0.5 + 0.5

    tread_relief = (
        0.18 * tread_mask
        - 0.16 * mid_band * np.maximum(chevron_groove, 0.65 * cross_groove)
        - 0.04 * (1.0 - mid_band) * tread_mask * np.clip(center_groove_wave, 0.0, 1.0) * (abs_dv > 0.008)
        + 0.06 * shoulder_band * (micro_knurl - 0.5)
        - 0.10 * shoulder_band * chevron_groove
    )
    height += tread_relief

    # Circumferential longitudinal step lines defining MAC2 tread transitions
    for line_dv in (0.026, 0.150, 0.216):
        ring_line = np.exp(-((abs_dv - line_dv) / 0.0028) ** 2)
        height -= 0.09 * ring_line

    # 2. Sidewall high-TPI casing diagonal weave + circumferential rim-fit line
    sidewall_mask = np.clip((abs_dv - 0.225) / 0.012, 0.0, 1.0) * np.clip((0.46 - abs_dv) / 0.015, 0.0, 1.0)
    casing_ribs = 0.022 * np.sin(2.0 * math.pi * (u * 240.0 + dv * 40.0))
    height += sidewall_mask * casing_ribs
    rim_line = np.exp(-((abs_dv - 0.415) / 0.003) ** 2)
    height += 0.06 * rim_line

    height = np.clip(height + micro_grain, 0.0, 1.0)

    # --- Normal, AO, Roughness ---
    normal_img = height_to_normal(height, strength=5.0)
    normal_img.save(os.path.join(out_dir, "khe_mac2_normal.png"))

    ao = np.clip(0.55 + 0.48 * height, 0.0, 1.0)
    Image.fromarray((ao * 255).astype(np.uint8), mode="L").save(os.path.join(out_dir, "khe_mac2_ao.png"))

    # Tread rubber is matte-satin (roughness ~0.68), sidewall slightly shinier (~0.58)
    roughness = np.clip(0.58 + 0.12 * tread_mask + (0.55 - height) * 0.22 + micro_grain, 0.35, 0.92)
    Image.fromarray((roughness * 255).astype(np.uint8), mode="L").save(os.path.join(out_dir, "khe_mac2_roughness.png"))

    metallic = np.zeros_like(height)
    detail = np.ones_like(height) * 0.5
    pack_hdrp_mask_map(metallic, ao, detail, roughness).save(os.path.join(out_dir, "khe_mac2_hdrp_maskmap.png"))

    # --- Albedo Variants (Blackwall & Tanwall) ---
    def render_albedo(variant: str) -> Image.Image:
        # Base vulcanized dark charcoal rubber
        base_r = np.full((H, W), 30.0, dtype=np.float32)
        base_g = np.full((H, W), 31.0, dtype=np.float32)
        base_b = np.full((H, W), 33.0, dtype=np.float32)

        if variant == "tanwall":
            tan_mask = np.clip((abs_dv - 0.232) / 0.012, 0.0, 1.0) * np.clip((0.435 - abs_dv) / 0.012, 0.0, 1.0)
            base_r = base_r * (1.0 - tan_mask) + 178.0 * tan_mask
            base_g = base_g * (1.0 - tan_mask) + 132.0 * tan_mask
            base_b = base_b * (1.0 - tan_mask) + 84.0 * tan_mask

        # Subtle shading from height & rubber grain
        shade = 0.80 + 0.38 * height + micro_grain * 1.8
        rgb = np.stack([base_r * shade, base_g * shade, base_b * shade], axis=-1)
        img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), mode="RGB")

        # Draw crisp KHE MAC2+ hot-patch branding on both sidewalls (2 logos per side, 180 deg apart)
        draw = ImageDraw.Draw(img)
        font_big = _load_font(int(tex_size * 0.036))
        font_med = _load_font(int(tex_size * 0.022))
        font_sm = _load_font(int(tex_size * 0.015))

        for side_v_center, flip in ((0.165, False), (0.835, True)):
            strip_h = int(tex_size * 0.12)
            strip_w = tex_size
            overlay = Image.new("RGBA", (strip_w, strip_h), (0, 0, 0, 0))
            od = ImageDraw.Draw(overlay)

            for u_anchor in (0.03, 0.53):
                x0 = int(u_anchor * strip_w)
                # Signature KHE MAC2+ graphic badge
                accent_color = (232, 232, 232, 235) if variant == "blackwall" else (28, 28, 30, 235)
                yellow_accent = (242, 196, 36, 240) if variant == "blackwall" else (180, 42, 32, 235)
                sub_color = (165, 168, 174, 210) if variant == "blackwall" else (55, 45, 38, 215)

                # Accent speed-bars
                od.rectangle([x0, int(strip_h * 0.24), x0 + int(strip_w * 0.008), int(strip_h * 0.74)], fill=yellow_accent)
                od.text((x0 + int(strip_w * 0.015), int(strip_h * 0.16)), "KHEBIKES", font=font_med, fill=accent_color)
                od.text((x0 + int(strip_w * 0.015), int(strip_h * 0.44)), "MAC2+", font=font_big, fill=yellow_accent)
                od.text((x0 + int(strip_w * 0.145), int(strip_h * 0.28)), "20 x 2.30 | ETRTO 55-406", font=font_sm, fill=sub_color)
                od.text((x0 + int(strip_w * 0.145), int(strip_h * 0.56)), "KEVLAR FOLDING • 120 PSI / 8 BAR", font=font_sm, fill=sub_color)

            if flip:
                overlay = overlay.rotate(180)
            y_paste = int(side_v_center * H - strip_h * 0.5)
            img.paste(overlay, (0, y_paste), overlay)

        return img

    bw_path = os.path.join(out_dir, "khe_mac2_albedo_blackwall.png")
    tw_path = os.path.join(out_dir, "khe_mac2_albedo_tanwall.png")
    render_albedo("blackwall").save(bw_path)
    render_albedo("tanwall").save(tw_path)


def main() -> None:
    here = os.path.dirname(os.path.abspath(__file__))
    out_dir = os.path.join(here, "output")
    os.makedirs(out_dir, exist_ok=True)

    mesh = build_tire_mesh()
    generate_tire_textures(out_dir, tex_size=2048)

    obj_path = os.path.join(out_dir, "khe_mac2_tire.obj")
    glb_path = os.path.join(out_dir, "khe_mac2_tire.glb")
    mesh.export_obj(obj_path)
    mesh.export_glb(glb_path, albedo_png_path=os.path.join(out_dir, "khe_mac2_albedo_blackwall.png"), roughness=0.68)

    print(f"[KHE MAC2+] Generated {len(mesh.positions)} verts, {len(mesh.indices)//3} tris -> {out_dir}")


if __name__ == "__main__":
    main()
