"""Procedural 3D mesh and 2048x2048 PBR texture generator for the Odyssey Aitken Pivotal BMX Seat.

Dimensions: ~238 mm length x 128 mm max width (mid-padding Pivotal profile).
Origin (0, 0, 0) sits at the Pivotal mounting boss.

Outputs:
- output/odyssey_aitken_pivotal_seat.obj
- output/odyssey_aitken_pivotal_seat.glb
- output/aitken_albedo_black.png
- output/aitken_albedo_brown.png
- output/aitken_normal.png
- output/aitken_roughness.png
- output/aitken_ao.png
- output/aitken_hdrp_maskmap.png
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


def seat_half_width(s: float) -> float:
    """Return half-width (meters) along normalized length s in [0 (tail) .. 1 (nose)]."""
    # Rounded rear tail, wide hip around s=0.22 (128mm total = 0.064m half-width),
    # tapering cleanly to a 46mm pinchable BMX nose, then closing smoothly at nose tip.
    if s <= 0.0 or s >= 1.0:
        return 0.0005

    # Rear cap envelope
    rear_cap = min(1.0, (s / 0.14) ** 0.52) if s < 0.14 else 1.0
    # Nose cap envelope
    nose_cap = min(1.0, ((1.0 - s) / 0.10) ** 0.55) if s > 0.90 else 1.0

    # Smooth hip-to-nose width curve
    hip = 0.064 * math.exp(-((s - 0.24) / 0.34) ** 2)
    nose_body = 0.024 + 0.012 * (1.0 - s)
    base_w = max(nose_body, hip)
    return base_w * rear_cap * nose_cap


def seat_top_y(s: float, x_norm: float) -> float:
    """Return top surface Y height (meters) for length s in [0..1] and lateral x_norm in [-1..1]."""
    # Mid-padded Aitken profile: slight rear kick, subtle center cradle, rounded nose
    rear_kick = 0.014 * math.exp(-((s - 0.06) / 0.16) ** 2)
    nose_rise = 0.005 * math.exp(-((s - 0.92) / 0.14) ** 2)
    mid_pad = 0.036 + 0.006 * math.sin(s * math.pi)
    # Cross-section dome (flatter across top, rounds down to skirt edge)
    dome = (1.0 - abs(x_norm) ** 2.4)
    edge_y = 0.008 + 0.006 * (1.0 - s)
    return edge_y + (mid_pad + rear_kick + nose_rise - edge_y) * max(0.0, dome)


def seat_bottom_y(s: float, x_norm: float) -> float:
    """Return underside molded shell Y height (meters)."""
    arch = 0.007 * math.sin(s * math.pi)
    edge_y = 0.008 + 0.006 * (1.0 - s)
    belly = -0.004 + arch
    t = abs(x_norm) ** 2.0
    return belly * (1.0 - t) + edge_y * t


def build_seat_mesh(len_steps: int = 56, ring_steps: int = 36) -> MeshBuilder:
    """Build closed Pivotal BMX seat mesh + underside Pivotal ratchet mount boss."""
    mesh = MeshBuilder("Odyssey_Aitken_Pivotal_Seat")

    length = 0.238  # 238 mm
    z_tail = -0.112
    z_nose = z_tail + length  # +0.126

    # Build closed cross-section rings from tail (s=0.005) to nose (s=0.995)
    rings: List[List[int]] = []
    s_values = [0.004 + (0.992 * i / len_steps) for i in range(len_steps + 1)]

    for s in s_values:
        z = z_tail + s * length
        hw = seat_half_width(s)
        ring: List[int] = []
        for j in range(ring_steps + 1):
            # Parameter phi in [0, 2*pi):
            # 0..pi = top cover from left (-1) over crown (0) to right (+1)
            # pi..2*pi = underside shell from right (+1) back to left (-1)
            phi = (j / ring_steps) * 2.0 * math.pi
            if phi <= math.pi:
                xn = -math.cos(phi)  # -1 -> +1
                x = xn * hw
                y = seat_top_y(s, xn)
                # Planar top-down UVs in [0.05..0.95] so quilted diamond texture is undistorted
                u = 0.5 + (x / 0.145)
                v = 0.05 + s * 0.90
            else:
                xn = -math.cos(phi)  # +1 -> -1
                x = xn * hw * 0.96
                y = seat_bottom_y(s, xn)
                # Map underside outside main diamond patch to dark shell border region
                u = 0.02 + 0.03 * (0.5 + 0.5 * xn)
                v = 0.02 + 0.04 * s
            ring.append(mesh.add_vertex((x, y, z), (0.0, 1.0, 0.0), (u, v)))
        rings.append(ring)

    start_body = mesh.begin_group("seat_cover_and_shell")
    for i in range(len_steps):
        for j in range(ring_steps):
            a = rings[i][j]
            b = rings[i + 1][j]
            c = rings[i + 1][j + 1]
            d = rings[i][j + 1]
            mesh.add_quad(a, b, c, d)

    # Close tail & nose caps
    tail_c = mesh.add_vertex((0.0, 0.018, z_tail), (0.0, 0.0, -1.0), (0.5, 0.05))
    nose_c = mesh.add_vertex((0.0, 0.014, z_nose), (0.0, 0.0, 1.0), (0.5, 0.95))
    for j in range(ring_steps):
        mesh.add_triangle(tail_c, rings[0][j + 1], rings[0][j])
        mesh.add_triangle(nose_c, rings[-1][j], rings[-1][j + 1])
    mesh.end_group("seat_cover_and_shell", start_body)

    # Underside Pivotal mounting boss & cradle at (0, 0, 0)
    mesh.add_box((0.0, -0.008, -0.005), (0.028, 0.018, 0.052), group_name="pivotal_mount_boss")
    mesh.add_cylinder((-0.015, -0.012, -0.005), (0.015, -0.012, -0.005), radius=0.008, segments=16, group_name="pivotal_cradle_pin")

    mesh.recompute_smooth_normals()
    return mesh


def _load_font(size: int) -> ImageFont.ImageFont:
    for path in (r"C:\Windows\Fonts\arialbd.ttf", r"C:\Windows\Fonts\segoeuib.ttf"):
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                pass
    return ImageFont.load_default()


def generate_seat_textures(out_dir: str, tex_size: int = 2048) -> None:
    """Generate 2048x2048 quilted diamond PBR textures for the Odyssey Aitken Pivotal seat."""
    H = W = tex_size
    # Note: image row 0 is V=1 (nose), row H-1 is V=0 (tail) when flipped for OpenGL/glTF.
    # Let's build in (u, v) space directly and flip vertically when saving to PNG so UV(u, v) aligns intuitively.
    u = np.linspace(0.0, 1.0, W, endpoint=False, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, endpoint=False, dtype=np.float32)[:, None]

    rng = np.random.default_rng(1985)
    # Fine synthetic vinyl / leatherette pebble grain
    leather_grain = rng.normal(0.0, 0.022, (H, W)).astype(np.float32)

    # --- 1. Quilted diamond pillow grid (45-degree rotated) ---
    # Scaled so ~6-7 diamonds span the width of the seat and ~11 span the length
    scale_x = 12.0
    scale_y = 14.0
    du = (u - 0.5) * scale_x
    dv = (v - 0.5) * scale_y

    # Diamond coordinates
    p = du + dv
    q = du - dv
    fp = np.abs((p - np.floor(p)) - 0.5) * 2.0  # 0 at pillow center, 1 at stitch seam
    fq = np.abs((q - np.floor(q)) - 0.5) * 2.0

    # Pillow puff height: smooth rounded cushion peaking at center, pinching sharply at seam lines
    seam_dist = np.minimum(1.0 - fp, 1.0 - fq)  # 0 on stitch line, 1 at center
    pillow = np.sin(np.clip(seam_dist, 0.0, 1.0) * math.pi * 0.5) ** 0.72

    # Stitch grooves along seam lines + dashed stitch bumps
    on_p_seam = np.exp(-((1.0 - fp) / 0.045) ** 2)
    on_q_seam = np.exp(-((1.0 - fq) / 0.045) ** 2)
    stitch_dash_p = (np.sin(q * math.pi * 10.0) > 0.15).astype(np.float32)
    stitch_dash_q = (np.sin(p * math.pi * 10.0) > 0.15).astype(np.float32)
    stitch_thread = np.maximum(on_p_seam * stitch_dash_p, on_q_seam * stitch_dash_q)

    # Signature Aitken recessed circular dimple buttons at every diamond intersection (fp~1 & fq~1)
    dist_node = np.sqrt((1.0 - fp) ** 2 + (1.0 - fq) ** 2)
    dimple = np.exp(-((dist_node) / 0.13) ** 2)
    dimple_rim = np.exp(-((dist_node - 0.14) / 0.045) ** 2)

    # --- 2. Central Pivotal Allen-bolt rubber access patch (centered at u=0.5, v=0.47) ---
    pu = (u - 0.5) / 0.092
    pv = (v - 0.47) / 0.068
    patch_r = np.sqrt(pu * pu + pv * pv)
    patch_mask = np.clip((1.0 - patch_r) / 0.06, 0.0, 1.0)
    patch_border = np.exp(-((patch_r - 0.94) / 0.045) ** 2)

    # Vertical rubber slit for 6mm Pivotal Allen key
    slit_mask = (np.abs(u - 0.5) < 0.0045) & (np.abs(v - 0.47) < 0.042)
    slit_f = slit_mask.astype(np.float32)

    # Combine heightmap
    quilt_height = 0.30 + 0.52 * pillow - 0.24 * dimple + 0.06 * dimple_rim + 0.09 * stitch_thread
    patch_height = 0.72 + 0.10 * patch_border - 0.55 * slit_f
    height = quilt_height * (1.0 - patch_mask) + patch_height * patch_mask

    # Mask underside shell UV corner (u < 0.06, v < 0.08) to smooth matte nylon plastic
    shell_mask = ((u < 0.06) & (v < 0.08)).astype(np.float32)
    height = height * (1.0 - shell_mask) + 0.5 * shell_mask
    height = np.clip(height + leather_grain * (1.0 - shell_mask * 0.8), 0.0, 1.0)

    # Flip vertically so PNG top corresponds to V=1 (standard UV image orientation)
    def flip_v(arr: np.ndarray) -> np.ndarray:
        return np.flipud(arr)

    h_img = flip_v(height)
    stitch_img = flip_v(stitch_thread * (1.0 - patch_mask) * (1.0 - shell_mask))
    patch_img = flip_v(patch_mask)
    slit_img = flip_v(slit_f)
    dimple_img = flip_v(dimple * (1.0 - patch_mask))

    # --- Normal, AO, Roughness, HDRP MaskMap ---
    normal_img = height_to_normal(h_img, strength=6.0)
    normal_img.save(os.path.join(out_dir, "aitken_normal.png"))

    ao = np.clip(0.42 + 0.62 * h_img - 0.22 * dimple_img - 0.45 * slit_img, 0.08, 1.0)
    Image.fromarray((ao * 255).astype(np.uint8), mode="L").save(os.path.join(out_dir, "aitken_ao.png"))

    # Vinyl cover has soft satin sheen (~0.48 roughness), rubber patch & stitches more matte (~0.72)
    roughness = np.clip(0.46 + 0.24 * patch_img + 0.22 * stitch_img + (1.0 - h_img) * 0.16, 0.25, 0.92)
    Image.fromarray((roughness * 255).astype(np.uint8), mode="L").save(os.path.join(out_dir, "aitken_roughness.png"))

    metallic = np.zeros_like(h_img)
    detail = np.ones_like(h_img) * 0.5
    pack_hdrp_mask_map(metallic, ao, detail, roughness).save(os.path.join(out_dir, "aitken_hdrp_maskmap.png"))

    # --- Albedo Variants ---
    def render_albedo(base_rgb: Tuple[float, float, float], stitch_rgb: Tuple[float, float, float], patch_rgb: Tuple[float, float, float], out_name: str) -> str:
        shade = 0.68 + 0.42 * h_img
        r = base_rgb[0] * shade * (1.0 - patch_img) + patch_rgb[0] * patch_img
        g = base_rgb[1] * shade * (1.0 - patch_img) + patch_rgb[1] * patch_img
        b = base_rgb[2] * shade * (1.0 - patch_img) + patch_rgb[2] * patch_img

        # Highlight stitch thread
        r = r * (1.0 - 0.75 * stitch_img) + stitch_rgb[0] * 0.75 * stitch_img
        g = g * (1.0 - 0.75 * stitch_img) + stitch_rgb[1] * 0.75 * stitch_img
        b = b * (1.0 - 0.75 * stitch_img) + stitch_rgb[2] * 0.75 * stitch_img

        # Darken Pivotal bolt slit
        r *= (1.0 - 0.85 * slit_img)
        g *= (1.0 - 0.85 * slit_img)
        b *= (1.0 - 0.85 * slit_img)

        rgb = np.stack([r, g, b], axis=-1)
        img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), mode="RGB")

        # Embossed subtle lettering around the Pivotal center patch
        draw = ImageDraw.Draw(img)
        font_patch = _load_font(int(tex_size * 0.015))
        cx = int(W * 0.5)
        cy = int(H * (1.0 - 0.47))
        draw.text((cx - int(W * 0.044), cy - int(H * 0.048)), "ODYSSEY", font=font_patch, fill=(170, 170, 175))
        draw.text((cx - int(W * 0.036), cy + int(H * 0.032)), "AITKEN", font=font_patch, fill=(170, 170, 175))

        path = os.path.join(out_dir, out_name)
        img.save(path)
        return path

    bw_path = render_albedo((28.0, 28.0, 31.0), (92.0, 92.0, 98.0), (20.0, 20.0, 22.0), "aitken_albedo_black.png")
    render_albedo((78.0, 48.0, 32.0), (145.0, 108.0, 74.0), (30.0, 22.0, 18.0), "aitken_albedo_brown.png")
    return bw_path


def main() -> None:
    here = os.path.dirname(os.path.abspath(__file__))
    out_dir = os.path.join(here, "output")
    os.makedirs(out_dir, exist_ok=True)

    mesh = build_seat_mesh()
    albedo_path = generate_seat_textures(out_dir, tex_size=2048)

    obj_path = os.path.join(out_dir, "odyssey_aitken_pivotal_seat.obj")
    glb_path = os.path.join(out_dir, "odyssey_aitken_pivotal_seat.glb")
    mesh.export_obj(obj_path)
    mesh.export_glb(glb_path, albedo_png_path=albedo_path, roughness=0.52)

    print(f"[Odyssey Aitken] Generated {len(mesh.positions)} verts, {len(mesh.indices)//3} tris -> {out_dir}")


if __name__ == "__main__":
    main()
