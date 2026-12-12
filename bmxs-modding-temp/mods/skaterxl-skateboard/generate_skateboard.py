"""Procedural 3D skateboard model & texture generator (8.25" x 31.8" popsicle deck + trucks + 54mm wheels).

Outputs:
- output/skateboard_825.obj
- output/skateboard_825.glb
- output/deck_albedo.png (griptape top + custom open-source graphic bottom)
- output/deck_normal.png
"""

from __future__ import annotations

import math
import os
import sys
from typing import List, Tuple

import numpy as np
from PIL import Image, ImageDraw

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT_DIR, "tools"))

from mesh_utils import MeshBuilder, height_to_normal


def deck_half_width(s: float) -> float:
    """Half-width along normalized deck length s in [0 (tail) .. 1 (nose)] for an 8.25\" popsicle."""
    hw = 0.1048  # 8.25 in / 2 = 104.8 mm
    if s < 0.14:
        t = max(0.0, s / 0.14)
        return hw * math.sqrt(max(0.0, 1.0 - (1.0 - t) ** 2))
    if s > 0.86:
        t = max(0.0, (1.0 - s) / 0.14)
        return hw * math.sqrt(max(0.0, 1.0 - (1.0 - t) ** 2))
    return hw


def deck_kick_y(s: float) -> float:
    """Longitudinal nose & tail kick rise (meters)."""
    if s < 0.21:
        d = (0.21 - s) / 0.21
        return 0.046 * (d ** 1.65)
    if s > 0.79:
        d = (s - 0.79) / 0.21
        return 0.049 * (d ** 1.65)
    return 0.0


def build_skateboard_mesh() -> MeshBuilder:
    mesh = MeshBuilder("SkaterXL_Skateboard_825")

    length = 0.808  # 31.8 inches
    thick = 0.011   # 7-ply Canadian maple
    z0 = -length * 0.5
    len_steps = 44
    width_steps = 12

    # Top and bottom deck grids with authentic mellow concave
    top_grid: List[List[int]] = []
    bot_grid: List[List[int]] = []

    for i in range(len_steps + 1):
        s = 0.002 + 0.996 * (i / len_steps)
        z = z0 + s * length
        hw = max(0.002, deck_half_width(s))
        kick = deck_kick_y(s)

        top_row: List[int] = []
        bot_row: List[int] = []
        for j in range(width_steps + 1):
            xn = -1.0 + 2.0 * (j / width_steps)
            x = xn * hw
            # Concave rises subtly toward rails in the flat wheelbase section
            concave_env = math.sin(s * math.pi)
            concave = 0.010 * (xn * xn) * concave_env
            y_top = kick + concave + thick * 0.5
            y_bot = kick + concave - thick * 0.5

            # Left half of UV (U in 0..0.48) = grip tape top; Right half (U in 0.52..1.0) = graphic bottom
            u_top = 0.24 + (x / 0.23) * 0.44
            u_bot = 0.76 + (x / 0.23) * 0.44
            v = s

            top_row.append(mesh.add_vertex((x, y_top, z), (0.0, 1.0, 0.0), (u_top, v)))
            bot_row.append(mesh.add_vertex((x, y_bot, z), (0.0, -1.0, 0.0), (u_bot, v)))

        top_grid.append(top_row)
        bot_grid.append(bot_row)

    start_deck = mesh.begin_group("maple_deck")
    for i in range(len_steps):
        for j in range(width_steps):
            # Top face (+Y)
            mesh.add_quad(top_grid[i][j], top_grid[i][j + 1], top_grid[i + 1][j + 1], top_grid[i + 1][j])
            # Bottom face (-Y)
            mesh.add_quad(bot_grid[i][j], bot_grid[i + 1][j], bot_grid[i + 1][j + 1], bot_grid[i][j + 1])

    # Deck ply rail edges
    for i in range(len_steps):
        mesh.add_quad(bot_grid[i][0], top_grid[i][0], top_grid[i + 1][0], bot_grid[i + 1][0])
        mesh.add_quad(top_grid[i][-1], bot_grid[i][-1], bot_grid[i + 1][-1], top_grid[i + 1][-1])
    mesh.end_group("maple_deck", start_deck)

    # Trucks & 54mm wheels (wheelbase 14.25" = 0.362m)
    for label, tz in (("front", 0.181), ("rear", -0.181)):
        # Baseplate
        mesh.add_box((0.0, -0.011, tz), (0.052, 0.010, 0.068), group_name=f"truck_{label}_baseplate")
        # Kingpin & bushing tower
        mesh.add_cylinder((0.0, -0.014, tz), (0.0, -0.054, tz), radius=0.014, segments=12, group_name=f"truck_{label}_kingpin")
        # Hanger & axle
        mesh.add_cylinder((-0.072, -0.054, tz), (0.072, -0.054, tz), radius=0.011, segments=12, group_name=f"truck_{label}_hanger")
        mesh.add_cylinder((-0.104, -0.054, tz), (0.104, -0.054, tz), radius=0.0045, segments=10, group_name=f"truck_{label}_axle")
        # Conical 54mm urethane wheels (radius = 0.027m, width = 0.032m)
        mesh.add_cylinder((-0.100, -0.054, tz), (-0.068, -0.054, tz), radius=0.027, segments=20, group_name=f"wheel_{label}_left")
        mesh.add_cylinder((0.068, -0.054, tz), (0.100, -0.054, tz), radius=0.027, segments=20, group_name=f"wheel_{label}_right")

    mesh.recompute_smooth_normals()
    return mesh


def generate_deck_textures(out_dir: str, size: int = 1024) -> str:
    """Generate grip tape (left UV half) + clean geometric skate graphic (right UV half)."""
    rng = np.random.default_rng(77)
    grit = rng.normal(0.5, 0.22, (size, size)).astype(np.float32)
    grit = np.clip(grit, 0.0, 1.0)

    img = Image.new("RGB", (size, size), (24, 24, 26))
    arr = np.array(img, dtype=np.float32)

    # Left half: gritty charcoal black grip tape
    half = size // 2
    grip_val = 20.0 + grit[:, :half] * 26.0
    arr[:, :half, 0] = grip_val
    arr[:, :half, 1] = grip_val
    arr[:, :half, 2] = grip_val + 2.0

    # Right half: natural birch/maple wood stain base
    arr[:, half:, 0] = 216.0 - grit[:, half:] * 16.0
    arr[:, half:, 1] = 178.0 - grit[:, half:] * 14.0
    arr[:, half:, 2] = 128.0 - grit[:, half:] * 10.0

    albedo = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB")
    draw = ImageDraw.Draw(albedo)

    # Subtle grip stripe cutout across top
    draw.rectangle([int(half * 0.15), int(size * 0.23), int(half * 0.85), int(size * 0.245)], fill=(212, 174, 124))

    # Bottom deck open-source graphic stripes (Luuke42 / Bockenem colors)
    gx0 = half + int(half * 0.14)
    gx1 = size - int(half * 0.14)
    draw.rectangle([gx0, int(size * 0.18), gx1, int(size * 0.82)], fill=(28, 34, 48))
    draw.polygon([(gx0, int(size * 0.35)), (gx1, int(size * 0.25)), (gx1, int(size * 0.42)), (gx0, int(size * 0.52))], fill=(235, 168, 42))
    draw.polygon([(gx0, int(size * 0.56)), (gx1, int(size * 0.46)), (gx1, int(size * 0.58)), (gx0, int(size * 0.68))], fill=(214, 72, 58))

    albedo_path = os.path.join(out_dir, "deck_albedo.png")
    albedo.save(albedo_path)

    # Normal map (strong grit on left grip half, smooth lacquered wood on right half)
    hmap = np.full((size, size), 0.5, dtype=np.float32)
    hmap[:, :half] = grit[:, :half]
    hmap[:, half:] = 0.5 + (grit[:, half:] - 0.5) * 0.08
    height_to_normal(hmap, strength=3.0).save(os.path.join(out_dir, "deck_normal.png"))
    return albedo_path


def main() -> None:
    here = os.path.dirname(os.path.abspath(__file__))
    out_dir = os.path.join(here, "output")
    os.makedirs(out_dir, exist_ok=True)

    mesh = build_skateboard_mesh()
    albedo_path = generate_deck_textures(out_dir)

    mesh.export_obj(os.path.join(out_dir, "skateboard_825.obj"))
    mesh.export_glb(os.path.join(out_dir, "skateboard_825.glb"), albedo_png_path=albedo_path, roughness=0.55)
    print(f"[SkaterXL Board] Generated {len(mesh.positions)} verts, {len(mesh.indices)//3} tris -> {out_dir}")


if __name__ == "__main__":
    main()
