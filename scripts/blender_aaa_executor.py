"""
Build a film-grade, watertight AAA Executor-Class Super Star Destroyer in Blender 5.3.1
calibrated pixel-for-pixel to the Return of the Jedi ILM studio model planform reference.

Canonical GLB frame (glTF Y-up via g2b):
- Bow tip +Z = +360.0, Stern tail -Z = -360.0 (Length = 720.0 m raw -> 1.000x at 720 m normalize)
- Port/Starboard X in [-114.0, +114.0] (Beam = 228.0 m -> exact 3.16:1 length-to-beam ratio)
- Razor-sleek flat dorsal wing deck (dorsal outer Y = 0.0 from bow +360 to stern -360)
- Sharp crossguard shoulder step-in at Z = -172 -> -188 (X = +/-114 -> +/-62)
- Straight-tapered stern tail Z = -188 -> -349 -> -360 (X = +/-62 -> +/-42 -> 0)
- Command Bridge forward glass viewport at (0.0, 23.8, -168.0)
- Bridge Shield Generator Domes mount plinths at (+/-5.6, 26.4, -171.2)
- 13 canonical stern thruster bells tucked beneath stern drive overhang

Exports <repo>/public/assets/fotg/executor.glb
and optionally renders close-up + top-down inspection images to --preview-dir.
"""

import argparse
import math
import os
import random
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import bmesh
import bpy
from mathutils import Matrix, Vector

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_GLB = REPO_ROOT / "public" / "assets" / "fotg" / "executor.glb"

# 13 canonical Executor stern thruster nozzles (x, y, z, bell_r)
ENGINE_SPECS: List[Tuple[float, float, float, float]] = [
    (0.0, -7.0, -332.0, 4.0),
    (15.5, -7.0, -330.0, 3.8),
    (-15.5, -7.0, -330.0, 3.8),
    (19.0, -9.8, -292.0, 3.8),
    (-19.0, -9.8, -292.0, 3.8),
    (33.5, -8.8, -292.0, 4.0),
    (-33.5, -8.8, -292.0, 4.0),
    (16.0, -14.2, -248.0, 3.6),
    (-16.0, -14.2, -248.0, 3.6),
    (31.5, -13.5, -248.0, 4.4),
    (-31.5, -13.5, -248.0, 4.4),
    (47.0, -12.8, -248.0, 3.8),
    (-47.0, -12.8, -248.0, 3.8),
]

# 8 destructible superstructure tower pads (cx, cz, half_x, half_z)
TOWER_PADS: List[Tuple[float, float, float, float]] = [
    (0.0, 134.0, 4.6, 5.2),
    (-26.0, 52.0, 4.8, 5.2),
    (26.0, 52.0, 4.8, 5.2),
    (0.0, -14.0, 4.8, 5.2),
    (-42.0, -96.0, 4.8, 5.2),
    (42.0, -96.0, 4.8, 5.2),
    (0.0, -222.0, 4.8, 5.2),
    (0.0, -278.0, 4.8, 5.2),
]

# 48 canonical destructible turbolaser pad coords (sector, rx, rz)
TURRET_PADS: List[Tuple[int, float, float]] = [
    # Sector 0: Bow Dorsal Gun Deck (12)
    (0, 0.0, 310.0),
    (0, -9.0, 280.0),
    (0, 9.0, 280.0),
    (0, -16.0, 245.0),
    (0, 16.0, 245.0),
    (0, 0.0, 224.0),
    (0, -24.0, 205.0),
    (0, 24.0, 205.0),
    (0, -32.0, 165.0),
    (0, 32.0, 165.0),
    (0, -22.0, 155.0),
    (0, 22.0, 155.0),
    # Sector 1: Port Arrowhead Flank & Tail Battery (12)
    (1, -38.0, 120.0),
    (1, -48.0, 75.0),
    (1, -58.0, 30.0),
    (1, -68.0, -20.0),
    (1, -78.0, -65.0),
    (1, -66.0, -110.0),
    (1, -88.0, -110.0),
    (1, -72.0, -152.0),
    (1, -98.0, -152.0),
    (1, -82.0, -168.0),
    (1, -44.0, -215.0),
    (1, -38.0, -285.0),
    # Sector 2: Starboard Arrowhead Flank & Tail Battery (12)
    (2, 38.0, 120.0),
    (2, 48.0, 75.0),
    (2, 58.0, 30.0),
    (2, 68.0, -20.0),
    (2, 78.0, -65.0),
    (2, 66.0, -110.0),
    (2, 88.0, -110.0),
    (2, 72.0, -152.0),
    (2, 98.0, -152.0),
    (2, 82.0, -168.0),
    (2, 44.0, -215.0),
    (2, 38.0, -285.0),
    # Sector 3: Cityscape Spine & Citadel Defense Battery (12)
    (3, -12.0, 100.0),
    (3, 12.0, 100.0),
    (3, 0.0, 62.0),
    (3, -18.0, 14.0),
    (3, 18.0, 14.0),
    (3, -24.0, -52.0),
    (3, 24.0, -52.0),
    (3, -26.0, -124.0),
    (3, 26.0, -124.0),
    (3, -18.0, -158.0),
    (3, 18.0, -158.0),
    (3, 0.0, -250.0),
]


def g2b(x: float, y: float, z: float) -> Vector:
    """Convert glTF Y-up coordinate (x, y, z) to Blender Z-up (x, -z, y)."""
    return Vector((float(x), float(-z), float(y)))


def b2g(v: Vector) -> Vector:
    """Convert Blender Z-up coordinate back to glTF Y-up."""
    return Vector((v.x, v.z, -v.y))


def _interp_pts(z: float, pts: List[Tuple[float, float]]) -> float:
    if z >= pts[0][0]:
        return pts[0][1]
    for i in range(len(pts) - 1):
        z0, v0 = pts[i]
        z1, v1 = pts[i + 1]
        if z <= z0 and z >= z1:
            t = (z0 - z) / max(1e-6, z0 - z1)
            return v0 + t * (v1 - v0)
    return pts[-1][1]


# ---------------------------------------------------------------------------
# Reference-Calibrated Hull Planform & Razor-Sleek Profile Curves
# ---------------------------------------------------------------------------
def outer_rim_x(z: float) -> float:
    if z >= -172.0:
        t = max(0.0, min(1.0, (360.0 - z) / (360.0 + 172.0)))
        return 0.6 + t * (114.0 - 0.6)
    if z >= -188.0:
        t = max(0.0, min(1.0, (-172.0 - z) / 16.0))
        return 114.0 + t * (62.0 - 114.0)
    if z >= -349.0:
        t = max(0.0, min(1.0, (-188.0 - z) / (349.0 - 188.0)))
        return 62.0 + t * (42.0 - 62.0)
    t = max(0.0, min(1.0, (z + 360.0) / 11.0))
    return t * 42.0


def city_edge_x(z: float) -> float:
    if z >= 185.0 or z <= -318.0:
        return 0.0
    pts = [
        (185.0, 0.0),
        (168.0, 12.5),
        (110.0, 21.0),
        (30.0, 33.5),
        (-50.0, 46.0),
        (-125.0, 57.0),
        (-152.0, 53.0),
        (-172.0, 39.0),
        (-192.0, 23.5),
        (-245.0, 17.5),
        (-290.0, 11.0),
        (-318.0, 0.0),
    ]
    return _interp_pts(z, pts)


def dorsal_outer_y(_z: float) -> float:
    return 0.0


def dorsal_rim_bot_y(z: float) -> float:
    if z >= -172.0:
        t = max(0.0, min(1.0, (360.0 - z) / (360.0 + 172.0)))
        return -0.8 - t * 6.0
    if z >= -188.0:
        t = max(0.0, min(1.0, (-172.0 - z) / 16.0))
        return -6.8 + t * 0.6
    if z >= -349.0:
        t = max(0.0, min(1.0, (-188.0 - z) / (349.0 - 188.0)))
        return -6.2 + t * 1.8
    t = max(0.0, min(1.0, (-349.0 - z) / 11.0))
    return -4.4 + t * 0.8


def dorsal_inner_y(z: float) -> float:
    pts = [
        (360.0, 0.15),
        (185.0, 4.4),
        (110.0, 4.6),
        (0.0, 5.4),
        (-125.0, 6.2),
        (-172.0, 6.4),
        (-188.0, 5.8),
        (-260.0, 4.6),
        (-318.0, 3.4),
        (-349.0, 2.4),
        (-360.0, 1.6),
    ]
    return _interp_pts(z, pts)


def city_floor_y(z: float) -> float:
    iy = dorsal_inner_y(z)
    if z >= -192.0:
        return iy - 4.8
    t = max(0.0, min(1.0, (-192.0 - z) / (318.0 - 192.0)))
    return iy - (4.8 - t * 2.2)


def keel_y_at(z: float) -> float:
    pts = [
        (360.0, -0.9),
        (185.0, -8.2),
        (0.0, -15.5),
        (-172.0, -21.5),
        (-240.0, -19.0),
        (-300.0, -11.0),
        (-349.0, -5.2),
        (-360.0, -4.0),
    ]
    return _interp_pts(z, pts)


def spine_plateau_y(z: float) -> float:
    """Stepped rising central cityscape skyline peaking at aft citadel around z = -172."""
    if z > 130.0:
        t = max(0.0, min(1.0, (185.0 - z) / 55.0))
        return 4.8 + t * 1.6
    if z > 30.0:
        return 6.4 + ((130.0 - z) / 100.0) * 3.4
    if z > -70.0:
        return 9.8 + ((30.0 - z) / 100.0) * 3.8
    if z > -184.0:
        return 13.6 + ((-70.0 - z) / 114.0) * 2.8
    if z > -250.0:
        return 15.0 - ((-184.0 - z) / 66.0) * 4.5
    if z > -318.0:
        return max(4.5, 10.5 - ((-250.0 - z) / 68.0) * 4.7)
    return 5.8


# ---------------------------------------------------------------------------
# Outward-Oriented BMesh Geometry Primitives
# ---------------------------------------------------------------------------
def _make_face_outward(bm, vs, inside_hint: Vector) -> None:
    if len(vs) < 3:
        return
    clean = []
    for v in vs:
        if not clean or (v.co - clean[-1].co).length > 1e-6:
            clean.append(v)
    if len(clean) >= 2 and (clean[0].co - clean[-1].co).length <= 1e-6:
        clean.pop()
    if len(clean) < 3:
        return
    p0, p1, p2 = clean[0].co, clean[1].co, clean[2].co
    n = (p1 - p0).cross(p2 - p0)
    if n.length_squared < 1e-12 and len(clean) >= 4:
        n = (p2 - p0).cross(clean[3].co - p0)
    cent = sum((v.co for v in clean), Vector((0.0, 0.0, 0.0))) / len(clean)
    if n.dot(cent - inside_hint) < 0.0:
        clean.reverse()
    try:
        bm.faces.new(clean)
    except ValueError:
        pass


def add_box_g(bm, x0: float, x1: float, y0: float, y1: float, z0: float, z1: float) -> None:
    if x1 < x0:
        x0, x1 = x1, x0
    if y1 < y0:
        y0, y1 = y1, y0
    if z1 < z0:
        z0, z1 = z1, z0
    if x1 - x0 < 1e-4 or y1 - y0 < 1e-4 or z1 - z0 < 1e-4:
        return
    corners = [
        g2b(x0, y0, z0), g2b(x1, y0, z0), g2b(x1, y1, z0), g2b(x0, y1, z0),
        g2b(x0, y0, z1), g2b(x1, y0, z1), g2b(x1, y1, z1), g2b(x0, y1, z1),
    ]
    vs = [bm.verts.new(c) for c in corners]
    center = sum(corners, Vector((0.0, 0.0, 0.0))) / 8.0
    faces = [
        (0, 1, 2, 3),
        (4, 5, 6, 7),
        (0, 1, 5, 4),
        (2, 3, 7, 6),
        (1, 2, 6, 5),
        (3, 0, 4, 7),
    ]
    for a, b, c, d in faces:
        _make_face_outward(bm, [vs[a], vs[b], vs[c], vs[d]], center)


def add_chamfer_box_g(
    bm,
    x0: float,
    x1: float,
    y0: float,
    y1: float,
    z0: float,
    z1: float,
    ch: float = 0.20,
    top_taper: float = 0.0,
) -> None:
    if x1 < x0:
        x0, x1 = x1, x0
    if y1 < y0:
        y0, y1 = y1, y0
    if z1 < z0:
        z0, z1 = z1, z0
    hx = (x1 - x0) * 0.5
    hz = (z1 - z0) * 0.5
    cx = (x0 + x1) * 0.5
    cz = (z0 + z1) * 0.5
    hy = (y1 - y0) * 0.5
    if hx < 0.04 or hz < 0.04 or hy < 0.04:
        return
    c0 = min(ch, hx * 0.36, hz * 0.36)
    hx_t = max(0.04, hx - top_taper)
    hz_t = max(0.04, hz - top_taper)
    c1 = min(ch, hx_t * 0.36, hz_t * 0.36)

    def oct_pts(px: float, pz: float, py: float, ahx: float, ahz: float, ach: float):
        offs = [
            (ahx, ahz - ach),
            (ahx - ach, ahz),
            (-ahx + ach, ahz),
            (-ahx, ahz - ach),
            (-ahx, -ahz + ach),
            (-ahx + ach, -ahz),
            (ahx - ach, -ahz),
            (ahx, -ahz + ach),
        ]
        return [bm.verts.new(g2b(px + ox, py, pz + oz)) for ox, oz in offs]

    bot = oct_pts(cx, cz, y0, hx, hz, c0)
    top = oct_pts(cx, cz, y1, hx_t, hz_t, c1)
    center = g2b(cx, (y0 + y1) * 0.5, cz)
    for i in range(8):
        j = (i + 1) % 8
        _make_face_outward(bm, [bot[i], bot[j], top[j], top[i]], center)
    _make_face_outward(bm, list(bot), center)
    _make_face_outward(bm, list(top), center)


def add_prism_loft_g(
    bm,
    ring0_g: List[Tuple[float, float, float]],
    ring1_g: List[Tuple[float, float, float]],
    cap0: bool = True,
    cap1: bool = True,
) -> None:
    pts0 = [g2b(*p) for p in ring0_g]
    pts1 = [g2b(*p) for p in ring1_g]
    n = len(pts0)
    v0 = [bm.verts.new(p) for p in pts0]
    v1 = [bm.verts.new(p) for p in pts1]
    center = sum(pts0 + pts1, Vector((0.0, 0.0, 0.0))) / (2 * n)
    for i in range(n):
        j = (i + 1) % n
        _make_face_outward(bm, [v0[i], v0[j], v1[j], v1[i]], center)
    if cap0:
        _make_face_outward(bm, list(v0), center)
    if cap1:
        _make_face_outward(bm, list(v1), center)


def add_cyl_z_g(
    bm,
    cx: float,
    cy: float,
    z0: float,
    z1: float,
    r0: float,
    r1: float,
    segs: int = 16,
    open_front: bool = False,
    open_back: bool = False,
) -> None:
    if z1 < z0:
        z0, z1 = z1, z0
        r0, r1 = r1, r0
    pts0, pts1 = [], []
    for i in range(segs):
        a = (i / segs) * math.pi * 2.0
        ca, sa = math.cos(a), math.sin(a)
        pts0.append(g2b(cx + ca * r0, cy + sa * r0, z0))
        pts1.append(g2b(cx + ca * r1, cy + sa * r1, z1))
    v0 = [bm.verts.new(p) for p in pts0]
    v1 = [bm.verts.new(p) for p in pts1]
    center = g2b(cx, cy, (z0 + z1) * 0.5)
    for i in range(segs):
        j = (i + 1) % segs
        _make_face_outward(bm, [v0[i], v0[j], v1[j], v1[i]], center)
    if not open_back:
        _make_face_outward(bm, list(v0), center)
    if not open_front:
        _make_face_outward(bm, list(v1), center)


def add_cyl_y_g(bm, cx: float, cz: float, y0: float, y1: float, r0: float, r1: float, segs: int = 12) -> None:
    if y1 < y0:
        y0, y1 = y1, y0
        r0, r1 = r1, r0
    pts0, pts1 = [], []
    for i in range(segs):
        a = (i / segs) * math.pi * 2.0
        ca, sa = math.cos(a), math.sin(a)
        pts0.append(g2b(cx + ca * r0, y0, cz + sa * r0))
        pts1.append(g2b(cx + ca * r1, y1, cz + sa * r1))
    v0 = [bm.verts.new(p) for p in pts0]
    v1 = [bm.verts.new(p) for p in pts1]
    center = g2b(cx, (y0 + y1) * 0.5, cz)
    for i in range(segs):
        j = (i + 1) % segs
        _make_face_outward(bm, [v0[i], v0[j], v1[j], v1[i]], center)
    _make_face_outward(bm, list(v0), center)
    _make_face_outward(bm, list(v1), center)


def add_dome_y_g(
    bm,
    cx: float,
    base_y: float,
    cz: float,
    rad: float,
    h_rad: Optional[float] = None,
    rings: int = 4,
    segs: int = 12,
    sign_y: float = 1.0,
) -> None:
    if h_rad is None:
        h_rad = rad * 0.72
    center = g2b(cx, base_y + sign_y * h_rad * 0.25, cz)
    lat_loops = []
    for ri in range(rings):
        phi = (ri / rings) * (math.pi * 0.5)
        r_ring = max(0.05, math.cos(phi) * rad)
        y = base_y + sign_y * math.sin(phi) * h_rad
        loop = []
        for si in range(segs):
            a = (si / segs) * math.pi * 2.0
            loop.append(bm.verts.new(g2b(cx + math.cos(a) * r_ring, y, cz + math.sin(a) * r_ring)))
        lat_loops.append(loop)
    apex = bm.verts.new(g2b(cx, base_y + sign_y * h_rad, cz))
    for ri in range(len(lat_loops) - 1):
        r0, r1 = lat_loops[ri], lat_loops[ri + 1]
        for si in range(segs):
            sj = (si + 1) % segs
            _make_face_outward(bm, [r0[si], r0[sj], r1[sj], r1[si]], center)
    top_loop = lat_loops[-1]
    for si in range(segs):
        sj = (si + 1) % segs
        _make_face_outward(bm, [top_loop[si], top_loop[sj], apex], center)
    _make_face_outward(bm, list(lat_loops[0]), center)


def add_hollow_ring_bell_z(
    bm_outer,
    bm_inner,
    cx: float,
    cy: float,
    z_front: float,
    z_back: float,
    r_outer_f: float,
    r_outer_b: float,
    r_inner: float,
    segs: int = 20,
) -> None:
    f_out, b_out, f_in, b_in = [], [], [], []
    for i in range(segs):
        a = (i / segs) * math.pi * 2.0
        ca, sa = math.cos(a), math.sin(a)
        f_out.append(bm_outer.verts.new(g2b(cx + ca * r_outer_f, cy + sa * r_outer_f, z_front)))
        b_out.append(bm_outer.verts.new(g2b(cx + ca * r_outer_b, cy + sa * r_outer_b, z_back)))
        f_in.append(bm_outer.verts.new(g2b(cx + ca * r_inner * 0.92, cy + sa * r_inner * 0.92, z_front)))
        b_in.append(bm_outer.verts.new(g2b(cx + ca * r_inner, cy + sa * r_inner, z_back)))

    mid_r = (r_outer_b + r_inner) * 0.5
    for i in range(segs):
        j = (i + 1) % segs
        a_mid = ((i + 0.5) / segs) * math.pi * 2.0
        wall_center = g2b(cx + math.cos(a_mid) * mid_r, cy + math.sin(a_mid) * mid_r, (z_front + z_back) * 0.5)
        _make_face_outward(bm_outer, [b_out[i], b_out[j], f_out[j], f_out[i]], wall_center)
        _make_face_outward(bm_outer, [f_in[i], f_in[j], b_in[j], b_in[i]], wall_center)
        _make_face_outward(bm_outer, [b_in[i], b_in[j], b_out[j], b_out[i]], wall_center)
        _make_face_outward(bm_outer, [f_out[i], f_out[j], f_in[j], f_in[i]], wall_center)

    for k in range(6):
        ang = (k / 6.0) * math.pi * 2.0
        ca, sa = math.cos(ang), math.sin(ang)
        rx = cx + ca * (r_inner * 0.72)
        ry = cy + sa * (r_inner * 0.72)
        add_box_g(bm_inner, rx - 0.16, rx + 0.16, ry - 0.16, ry + 0.16, z_back + 0.14, z_front)


# ---------------------------------------------------------------------------
# Pad Collision / Reservation & Surface Height Helpers
# ---------------------------------------------------------------------------
def overlaps_reserved_zone(x0: float, x1: float, z0: float, z1: float) -> bool:
    if x1 >= -10.5 and x0 <= 10.5 and z1 >= -181.5 and z0 <= -162.5:
        return True
    for px, pz, hx, hz in TOWER_PADS:
        if x1 >= px - hx and x0 <= px + hx and z1 >= pz - hz and z0 <= pz + hz:
            return True
    for _, tx, tz in TURRET_PADS:
        if x1 >= tx - 3.6 and x0 <= tx + 3.6 and z1 >= tz - 3.6 and z0 <= tz + 3.6:
            return True
    return False


def make_mat(
    name: str,
    base_col: Tuple[float, float, float],
    metallic: float = 0.35,
    roughness: float = 0.48,
    emissive_col: Optional[Tuple[float, float, float]] = None,
    emissive_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*base_col, 1.0)
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if emissive_col is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emissive_col, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def sector_cleft_gap(z: float) -> bool:
    for cz in (122.0, 42.0, -38.0, -118.0, -206.0):
        if abs(z - cz) < 3.4:
            return True
    return False


def in_longitudinal_canyon(xc: float, bw: float, zc: float, cx_lim: float) -> bool:
    if zc > -160.0 and zc < 170.0 and abs(xc) < 2.2:
        return True
    if cx_lim > 22.0 and zc < 120.0 and zc > -175.0:
        lat_x = cx_lim * 0.54
        if abs(abs(xc) - lat_x) < 1.9 + bw * 0.15:
            return True
    return False


def build_executor(preview_dir: Optional[Path]) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)

    mats = {
        "armor": make_mat("ExecutorArmor", (0.78, 0.82, 0.86), 0.30, 0.46),
        "trim": make_mat("ExecutorArmorDark", (0.36, 0.40, 0.46), 0.42, 0.48),
        "city": make_mat("ExecutorCityscape", (0.50, 0.55, 0.62), 0.32, 0.54),
        "trench": make_mat("ExecutorTrench", (0.20, 0.24, 0.30), 0.40, 0.58),
        "red": make_mat("RedEngineGlow", (1.0, 0.34, 0.18), 0.0, 0.2, (1.0, 0.32, 0.16), 4.0),
        "blue": make_mat("BlueLight", (0.64, 0.90, 1.0), 0.0, 0.2, (0.62, 0.90, 1.0), 2.8),
        "warm": make_mat("WarmLight", (1.0, 0.80, 0.46), 0.0, 0.2, (1.0, 0.76, 0.42), 2.2),
        "glass": make_mat("ReflectiveGlass", (0.14, 0.22, 0.32), 0.68, 0.14, (0.36, 0.72, 0.96), 0.7),
    }
    bms = {k: bmesh.new() for k in mats}

    bm_armor = bms["armor"]
    bm_trim = bms["trim"]
    bm_city = bms["city"]
    bm_trench = bms["trench"]
    bm_red = bms["red"]
    bm_blue = bms["blue"]
    bm_warm = bms["warm"]
    bm_glass = bms["glass"]

    # =====================================================================
    # 1. ULTRA-CLEAN RAZOR-SLEEK BOW DAGGER HULL (z = 360.0 -> 185.0)
    # Zero dark bow stripes or clutter - pure iconic pale durasteel wedge!
    # =====================================================================
    bow_zs = [360.0, 344.0, 316.0, 282.0, 246.0, 212.0, 185.0]
    for i in range(len(bow_zs) - 1):
        z0, z1 = bow_zs[i], bow_zs[i + 1]
        ox0, ox1 = outer_rim_x(z0), outer_rim_x(z1)
        iy0, iy1 = dorsal_inner_y(z0), dorsal_inner_y(z1)
        oy0, oy1 = dorsal_outer_y(z0), dorsal_outer_y(z1)
        by0, by1 = dorsal_rim_bot_y(z0), dorsal_rim_bot_y(z1)
        ky0, ky1 = keel_y_at(z0), keel_y_at(z1)

        for s in (1.0, -1.0):
            # Clean smooth sloped dorsal bow plate
            add_prism_loft_g(
                bm_armor,
                [(0.0, iy0, z0), (s * ox0, oy0, z0), (s * ox0, oy0 - 0.65, z0), (0.0, iy0 - 1.6, z0)],
                [(0.0, iy1, z1), (s * ox1, oy1, z1), (s * ox1, oy1 - 0.65, z1), (0.0, iy1 - 1.6, z1)],
            )
            # Clean watertight bow ventral belly wedge
            vx0 = max(0.3, ox0 - min(4.2, max(0.25, ox0 * 0.08)))
            vx1 = max(0.3, ox1 - min(4.2, max(0.25, ox1 * 0.08)))
            add_prism_loft_g(
                bm_armor,
                [(s * vx0, by0, z0), (0.0, ky0, z0), (0.0, ky0 + 2.0, z0), (s * vx0, oy0 - 0.8, z0)],
                [(s * vx1, by1, z1), (0.0, ky1, z1), (0.0, ky1 + 2.0, z1), (s * vx1, oy1 - 0.8, z1)],
            )

    # Bow nose blunt prow cap + iconic pointed forward arrow-spire housing right at cityscape tip (z = 206..180)
    add_box_g(bm_trim, -0.60, 0.60, -0.95, 0.16, 357.5, 360.0)
    add_prism_loft_g(
        bm_armor,
        [(0.0, dorsal_inner_y(206.0), 206.0), (0.4, dorsal_inner_y(206.0) - 0.2, 206.0), (0.0, dorsal_inner_y(206.0) - 0.8, 206.0), (-0.4, dorsal_inner_y(206.0) - 0.2, 206.0)],
        [(0.0, 6.2, 180.0), (5.5, 4.4, 180.0), (0.0, 3.6, 180.0), (-5.5, 4.4, 180.0)],
    )
    add_chamfer_box_g(bm_trim, -3.4, 3.4, 3.8, 5.5, 179.0, 188.0, ch=0.65, top_taper=0.35)

    # =====================================================================
    # 2. MAIN DORSAL OUTER ARMOR WINGS, SHOULDER STEP-IN & STERN TAIL CAP
    # Wide smooth unbroken outer flanks contrasting cleanly with dark cityscape
    # =====================================================================
    hull_zs = [
        185.0, 168.0, 140.0, 110.0, 70.0, 30.0, -10.0, -50.0, -90.0,
        -125.0, -152.0, -172.0, -188.0, -215.0, -245.0, -290.0, -318.0, -349.0, -360.0,
    ]
    for i in range(len(hull_zs) - 1):
        z0, z1 = hull_zs[i], hull_zs[i + 1]
        cx0, cx1 = city_edge_x(z0), city_edge_x(z1)
        iy0, iy1 = dorsal_inner_y(z0), dorsal_inner_y(z1)
        ox0, ox1 = outer_rim_x(z0), outer_rim_x(z1)
        oy0, oy1 = dorsal_outer_y(z0), dorsal_outer_y(z1)
        fy0, fy1 = city_floor_y(z0), city_floor_y(z1)

        # Solid recessed dark basin floor spanning full cityscape width under buildings
        if max(cx0, cx1) > 0.0:
            fw0 = max(2.0, cx0 + 2.5)
            fw1 = max(2.0, cx1 + 2.5)
            add_prism_loft_g(
                bm_trench,
                [(-fw0, fy0, z0), (fw0, fy0, z0), (fw0, fy0 - 1.5, z0), (-fw0, fy0 - 1.5, z0)],
                [(-fw1, fy1, z1), (fw1, fy1, z1), (fw1, fy1 - 1.5, z1), (-fw1, fy1 - 1.5, z1)],
            )

        for s in (1.0, -1.0):
            # Smooth unbroken light-grey upper armor flank / stern wing / tail cap
            bot_in0 = min(fy0 - 0.6, oy0 - 0.7) if cx0 > 0.1 else oy0 - 1.4
            bot_in1 = min(fy1 - 0.6, oy1 - 0.7) if cx1 > 0.1 else oy1 - 1.4
            add_prism_loft_g(
                bm_armor,
                [(s * cx0, iy0, z0), (s * ox0, oy0, z0), (s * ox0, oy0 - 0.75, z0), (s * cx0, bot_in0, z0)],
                [(s * cx1, iy1, z1), (s * ox1, oy1, z1), (s * ox1, oy1 - 0.75, z1), (s * cx1, bot_in1, z1)],
            )

            # Subtle 3D stepped durasteel armor plate relief across outer wings (all bm_armor so top-down stays clean pale grey!)
            if z0 <= 140.0 and z1 >= -172.0 and (ox0 - cx0) > 18.0 and (ox1 - cx1) > 18.0:
                for u_a, u_b, h_plate in ((0.18, 0.42, 0.24), (0.50, 0.78, 0.19)):
                    xa0 = cx0 + (ox0 - cx0) * u_a
                    xb0 = cx0 + (ox0 - cx0) * u_b
                    xa1 = cx1 + (ox1 - cx1) * u_a
                    xb1 = cx1 + (ox1 - cx1) * u_b
                    ya0 = iy0 + (oy0 - iy0) * u_a
                    yb0 = iy0 + (oy0 - iy0) * u_b
                    ya1 = iy1 + (oy1 - iy1) * u_a
                    yb1 = iy1 + (oy1 - iy1) * u_b
                    add_prism_loft_g(
                        bm_armor,
                        [(s * xa0, ya0 + h_plate, z0 - 1.0), (s * xb0, yb0 + h_plate, z0 - 1.0), (s * xb0, yb0 - 0.15, z0 - 1.0), (s * xa0, ya0 - 0.15, z0 - 1.0)],
                        [(s * xa1, ya1 + h_plate, z1 + 1.0), (s * xb1, yb1 + h_plate, z1 + 1.0), (s * xb1, yb1 - 0.15, z1 + 1.0), (s * xa1, ya1 - 0.15, z1 + 1.0)],
                    )

            # Underside fairing plate enclosing the overhanging stern tail wings cleanly (z <= -172)
            if z0 <= -172.0:
                by0, by1 = dorsal_rim_bot_y(z0), dorsal_rim_bot_y(z1)
                add_prism_loft_g(
                    bm_trench,
                    [(s * ox0, by0, z0), (s * max(0.0, cx0), bot_in0, z0), (s * max(0.0, cx0), oy0 - 0.7, z0), (s * ox0, oy0 - 0.7, z0)],
                    [(s * ox1, by1, z1), (s * max(0.0, cx1), bot_in1, z1), (s * max(0.0, cx1), oy1 - 0.7, z1), (s * ox1, oy1 - 0.7, z1)],
                )

            # Razor-thin dark bezel cornice curb framing ONLY the cityscape canyon rim (1.2 m wide)
            if (cx0 > 0.1 or cx1 > 0.1) and z1 >= -318.0:
                lip_w = 1.25
                den0 = max(1.0, ox0 - cx0)
                den1 = max(1.0, ox1 - cx1)
                t0 = lip_w / den0
                t1 = lip_w / den1
                ly0 = iy0 + t0 * (oy0 - iy0)
                ly1 = iy1 + t1 * (oy1 - iy1)
                add_prism_loft_g(
                    bm_trim,
                    [(s * cx0, iy0 + 0.20, z0), (s * (cx0 + lip_w), ly0 + 0.20, z0), (s * (cx0 + lip_w), ly0 - 0.35, z0), (s * cx0, fy0 - 0.4, z0)],
                    [(s * cx1, iy1 + 0.20, z1), (s * (cx1 + lip_w), ly1 + 0.20, z1), (s * (cx1 + lip_w), ly1 - 0.35, z1), (s * cx1, fy1 - 0.4, z1)],
                )

    # Stern flat wide tail end bevel sealing cap (z = -349 -> -360)
    add_chamfer_box_g(bm_trim, -4.0, 4.0, -3.6, 1.8, -360.0, -349.0, ch=1.0, top_taper=0.5)

    # =====================================================================
    # 3. SLEEK EQUATORIAL RIM TRENCH AROUND ENTIRE ARROWHEAD + STERN TAIL
    # Slim upper/lower lip overhang + dark recessed mechanical channel + tiny slit lights
    # =====================================================================
    tr_zs = [
        356.0, 326.0, 286.0, 246.0, 206.0, 168.0, 128.0, 88.0, 48.0, 8.0,
        -32.0, -72.0, -112.0, -148.0, -172.0, -188.0, -222.0, -264.0, -306.0, -349.0,
    ]
    for i in range(len(tr_zs) - 1):
        z0, z1 = tr_zs[i], tr_zs[i + 1]
        ox0, ox1 = outer_rim_x(z0), outer_rim_x(z1)
        ins0 = min(4.2, max(0.30, ox0 * 0.08))
        ins1 = min(4.2, max(0.30, ox1 * 0.08))
        ix0, ix1 = max(0.15, ox0 - ins0), max(0.15, ox1 - ins1)
        oy0, oy1 = dorsal_outer_y(z0), dorsal_outer_y(z1)
        by0, by1 = dorsal_rim_bot_y(z0), dorsal_rim_bot_y(z1)

        for s in (1.0, -1.0):
            # Slim upper overhang lip
            add_prism_loft_g(
                bm_trim,
                [(s * ox0, oy0, z0), (s * ox0, oy0 - 0.75, z0), (s * ix0, oy0 - 0.75, z0), (s * ix0, oy0, z0)],
                [(s * ox1, oy1, z1), (s * ox1, oy1 - 0.75, z1), (s * ix1, oy1 - 0.75, z1), (s * ix1, oy1, z1)],
            )
            # Slim lower overhang lip
            add_prism_loft_g(
                bm_trim,
                [(s * ox0, by0 + 0.70, z0), (s * ox0, by0, z0), (s * ix0, by0, z0), (s * ix0, by0 + 0.70, z0)],
                [(s * ox1, by1 + 0.70, z1), (s * ox1, by1, z1), (s * ix1, by1, z1), (s * ix1, by1 + 0.70, z1)],
            )
            # Deep recessed dark trench backing wall
            bk0 = max(0.05, ix0 - 3.2)
            bk1 = max(0.05, ix1 - 3.2)
            add_prism_loft_g(
                bm_trench,
                [(s * ix0, oy0 - 0.5, z0), (s * ix0, by0 + 0.4, z0), (s * bk0, by0 + 0.4, z0), (s * bk0, oy0 - 0.5, z0)],
                [(s * ix1, oy1 - 0.5, z1), (s * ix1, by1 + 0.4, z1), (s * bk1, by1 + 0.4, z1), (s * bk1, oy1 - 0.5, z1)],
            )

    # Fine vertical rib bulkheads & sparse thin window slits along bow & main flanks (skip tight shoulder corner)
    z_cur = 342.0
    rib_idx = 0
    while z_cur >= -342.0:
        if -190.0 <= z_cur <= -170.0:
            z_cur -= 7.0
            rib_idx += 1
            continue
        ox = outer_rim_x(z_cur)
        ins = min(4.2, max(0.35, ox * 0.08))
        ix = max(0.2, ox - ins)
        by = dorsal_rim_bot_y(z_cur)
        ymid = (-0.75 + by + 0.70) * 0.5
        for s in (1.0, -1.0):
            rib_w = 0.72 if rib_idx % 2 == 0 else 0.38
            rib_d = 0.72 if rib_idx % 2 == 0 else 0.42
            add_box_g(bm_trim, s * ix, s * (ix + ins * rib_d), by + 0.6, -0.65, z_cur - rib_w, z_cur + rib_w)
            if rib_idx % 3 == 0 and ins > 1.6 and z_cur > -170.0:
                lit = bm_blue if rib_idx % 6 == 0 else bm_warm
                add_box_g(lit, s * ix, s * (ix + 0.14), ymid - 0.16, ymid + 0.16, z_cur - 3.2, z_cur - 1.4)
        z_cur -= 7.0
        rib_idx += 1

    # =====================================================================
    # 4. WATERTIGHT VENTRAL BELLY HULL + VENTRAL CITYSCAPE BASIN (z = 140..10)
    # =====================================================================
    ven_zs = [185.0, 140.0, 90.0, 50.0, 10.0, -45.0, -110.0, -172.0, -188.0, -245.0]
    for i in range(len(ven_zs) - 1):
        z0, z1 = ven_zs[i], ven_zs[i + 1]
        ox0, ox1 = outer_rim_x(z0), outer_rim_x(z1)
        by0, by1 = dorsal_rim_bot_y(z0), dorsal_rim_bot_y(z1)
        ky0, ky1 = keel_y_at(z0), keel_y_at(z1)
        vx0 = max(1.0, ox0 - min(4.2, max(0.30, ox0 * 0.08)))
        vx1 = max(1.0, ox1 - min(4.2, max(0.30, ox1 * 0.08)))
        in_vc = z0 <= 140.0 and z1 >= 10.0
        if in_vc:
            vcx0 = min(vx0 - 2.5, 22.0 if z0 > 90.0 else 32.0)
            vcx1 = min(vx1 - 2.5, 22.0 if z1 > 90.0 else 32.0)
            add_prism_loft_g(
                bm_trench,
                [(-vcx0 - 2.0, -8.5, z0), (vcx0 + 2.0, -8.5, z0), (vcx0 + 2.0, -6.5, z0), (-vcx0 - 2.0, -6.5, z0)],
                [(-vcx1 - 2.0, -8.5, z1), (vcx1 + 2.0, -8.5, z1), (vcx1 + 2.0, -6.5, z1), (-vcx1 - 2.0, -6.5, z1)],
            )
            for s in (1.0, -1.0):
                add_prism_loft_g(
                    bm_armor,
                    [(s * vx0, by0 + 0.1, z0), (s * vcx0, ky0 * 0.72, z0), (s * vcx0, -8.2, z0), (s * vx0, by0 + 1.5, z0)],
                    [(s * vx1, by1 + 0.1, z1), (s * vcx1, ky1 * 0.72, z1), (s * vcx1, -8.2, z1), (s * vx1, by1 + 1.5, z1)],
                )
        else:
            for s in (1.0, -1.0):
                add_prism_loft_g(
                    bm_armor,
                    [(s * vx0, by0 + 0.1, z0), (0.0, ky0, z0), (0.0, ky0 + 2.5, z0), (s * vx0, by0 + 1.8, z0)],
                    [(s * vx1, by1 + 0.1, z1), (0.0, ky1, z1), (0.0, ky1 + 2.5, z1), (s * vx1, by1 + 1.8, z1)],
                )

    # Ventral bay bulkheads, reactor spheres & glowing main ventral docking bay
    add_box_g(bm_trench, -24.0, 24.0, -14.2, -6.0, 137.0, 141.0)
    add_box_g(bm_trench, -34.0, 34.0, -17.5, -6.0, 9.0, 13.0)
    rnd_v = random.Random(7701983)
    for vz in range(22, 132, 18):
        span_x = 18.0 if vz > 90 else 28.0
        for bi in range(4):
            bx = -span_x + (bi + 0.5) * (2.0 * span_x / 4.0) + rnd_v.uniform(-1.2, 1.2)
            bw = rnd_v.uniform(3.4, 6.2)
            bd = rnd_v.uniform(4.5, 9.0)
            bh = rnd_v.uniform(3.5, 8.2)
            add_chamfer_box_g(bm_city, bx - bw * 0.5, bx + bw * 0.5, -8.5 - bh, -8.2, vz - bd * 0.5, vz + bd * 0.5, ch=0.35)
        if vz % 36 == 22:
            add_dome_y_g(bm_trim, 0.0, -8.4, vz + 4.0, 4.8, 4.0, sign_y=-1.0)
    add_box_g(bm_trench, -9.0, 9.0, -15.5, -8.2, 58.0, 92.0)
    add_box_g(bm_blue, -6.5, 6.5, -14.2, -13.6, 62.0, 88.0)
    add_box_g(bm_trim, -3.5, 3.5, -21.5, -16.0, -180.0, -20.0)

    # =====================================================================
    # 5. STEPPED STERN DRIVE BAY HOUSING + 13 CANONICAL THRUSTER BELLS
    # =====================================================================
    # Stepped solid backing housings forward of each thruster exit (nozzles project 5 m aft into space!)
    add_box_g(bm_trench, -53.0, 53.0, -20.5, -2.5, -243.0, -216.0)
    add_box_g(bm_trench, -40.0, 40.0, -16.2, -1.8, -287.0, -241.0)
    add_box_g(bm_trench, -24.0, 24.0, -12.8, -1.2, -326.5, -285.0)
    # Reinforcement fin gussets bracing drive cluster
    for gx in (-50.0, -38.0, -24.0, -11.0, 11.0, 24.0, 38.0, 50.0):
        gz0 = -244.0 if abs(gx) > 40.0 else (-288.0 if abs(gx) > 22.0 else -327.0)
        add_box_g(bm_trim, gx - 0.85, gx + 0.85, -19.0 if abs(gx) > 40.0 else -14.5, -2.0, gz0 + 1.0, gz0 + 18.0)

    for ex, ey, ez, er in ENGINE_SPECS:
        add_hollow_ring_bell_z(
            bm_trim,
            bm_trench,
            ex,
            ey,
            z_front=ez + er * 3.0,
            z_back=ez,
            r_outer_f=er * 1.42,
            r_outer_b=er * 1.16,
            r_inner=er * 0.94,
            segs=20,
        )
        add_hollow_ring_bell_z(
            bm_armor,
            bm_trench,
            ex,
            ey,
            z_front=ez + er * 1.25,
            z_back=ez + er * 0.16,
            r_outer_f=er * 1.46,
            r_outer_b=er * 1.22,
            r_inner=er * 1.12,
            segs=20,
        )
        add_cyl_z_g(bm_red, ex, ey, ez + er * 0.12, ez + er * 0.36, er * 0.93, er * 0.93, segs=18)

    # =====================================================================
    # 6. 4-TIER ILM ARCHITECTURAL CITYSCAPE (MACRO TERRACES + MID MODULES + FINE GREEBLE)
    # =====================================================================
    rnd = random.Random(19830525)

    # Tier 1: 75+ Macro Stepped Architectural Super-Blocks & Terraced Plateaus
    # Alternating left-right & spine super-blocks creating realistic ILM stepped massing & deep canyon contrast
    tier1_top_records: List[Tuple[float, float, float, float, float]] = []  # (x0, x1, z0, z1, top_y)
    macro_zs = [
        (178.0, 148.0), (146.0, 125.0), (118.0, 90.0), (88.0, 62.0), (60.0, 45.0),
        (38.0, 12.0), (10.0, -16.0), (-18.0, -34.0), (-42.0, -68.0), (-70.0, -96.0),
        (-98.0, -114.0), (-122.0, -148.0), (-150.0, -172.0), (-174.0, -202.0),
        (-210.0, -242.0), (-244.0, -276.0), (-278.0, -308.0),
    ]
    for z0, z1 in macro_zs:
        zc = 0.5 * (z0 + z1)
        cx_lim = city_edge_x(zc)
        if cx_lim < 6.0:
            continue
        fy = city_floor_y(zc)
        iy = dorsal_inner_y(zc)
        spy = spine_plateau_y(zc)

        # Spine macro platform (leaving subtle dark longitudinal canyon gap forward of -160)
        if zc <= -160.0 or rnd.random() < 0.80:
            sw = min(cx_lim * 0.44, rnd.uniform(7.5, 16.0))
            if sw > 2.5 and not overlaps_reserved_zone(-sw, sw, z1 + 1.0, z0 - 1.0):
                t_h = min(15.2 if zc > -185.0 else 13.8, spy - rnd.uniform(1.6, 2.8))
                if t_h > fy + 1.2:
                    mat_t1 = bm_trim if rnd.random() < 0.35 else bm_city
                    add_chamfer_box_g(mat_t1, -sw, sw, fy - 0.5, t_h, z1 + 0.8, z0 - 0.8, ch=0.6, top_taper=0.35)
                    tier1_top_records.append((-sw, sw, z1 + 0.8, z0 - 0.8, t_h))

        # Flank terraced step blocks (port & starboard)
        if cx_lim > 14.0:
            n_tiers = 2 if cx_lim > 32.0 else 1
            for ti in range(n_tiers):
                in_x = 3.2 + ti * ((cx_lim - 5.0) * 0.44)
                out_x = min(cx_lim - 1.4, in_x + rnd.uniform(7.0, 15.0))
                if out_x - in_x < 4.0:
                    continue
                for sx in (-1.0, 1.0):
                    bx0, bx1 = sorted((sx * in_x, sx * out_x))
                    bz0 = z1 + rnd.uniform(0.5, 2.2)
                    bz1 = z0 - rnd.uniform(0.5, 2.2)
                    if bz1 - bz0 < 4.0 or overlaps_reserved_zone(bx0, bx1, bz0, bz1):
                        continue
                    frac = (0.5 * (in_x + out_x)) / max(1.0, cx_lim)
                    step_h = fy + (spy - fy) * (0.78 - frac * 0.38) + rnd.uniform(-1.2, 0.8)
                    step_h = max(fy + 1.4, min(step_h, iy + 5.5))
                    roll_m = rnd.random()
                    tmat = bm_trim if roll_m < 0.34 else (bm_armor if roll_m > 0.88 else bm_city)
                    add_chamfer_box_g(tmat, bx0, bx1, fy - 0.5, step_h, bz0, bz1, ch=0.55, top_taper=0.3)
                    tier1_top_records.append((bx0, bx1, bz0, bz1, step_h))

    def macro_deck_y(x: float, z: float, base_fy: float) -> float:
        best = base_fy
        for x0, x1, z0, z1, ty in tier1_top_records:
            if x0 <= x <= x1 and z0 <= z <= z1 and ty > best:
                best = ty
        return best

    # Longitudinal spine conduits & transverse armored canyon sky-bridges (clipped strictly inside cityscape basin!)
    for sx in (-1.0, 1.0):
        for px in (8.5, 19.0, 31.0):
            for z0, z1 in [(108.0, 44.0), (24.0, -34.0), (-50.0, -114.0), (-124.0, -168.0)]:
                if px + 2.0 >= min(city_edge_x(z0), city_edge_x(z1)):
                    continue
                ymid = min(spine_plateau_y((z0 + z1) * 0.5), dorsal_inner_y((z0 + z1) * 0.5)) - 1.2
                add_box_g(bm_trim, sx * (px - 0.65), sx * (px + 0.65), ymid - 0.7, ymid + 0.65, z1, z0)
    for bz in (98.0, 56.0, -6.0, -64.0, -134.0, -218.0):
        if overlaps_reserved_zone(-28.0, 28.0, bz - 3.0, bz + 3.0):
            continue
        bx = max(8.0, city_edge_x(bz) - 1.5)
        iy = dorsal_inner_y(bz)
        add_chamfer_box_g(bm_trim, -bx, bx, iy - 1.8, iy - 0.25, bz - 1.9, bz + 1.9, ch=0.45)

    # Tier 2 & Tier 3: Horizontal Multi-Tier ILM Warship Superstructures (wider/longer-than-tall terraced decks!)
    grid_rows: List[float] = []
    z_g = 172.0
    while z_g >= -308.0:
        if not sector_cleft_gap(z_g):
            grid_rows.append(z_g)
        z_g -= 7.2

    for gz in grid_rows:
        cx_lim = city_edge_x(gz)
        if cx_lim < 5.0:
            continue
        fy = city_floor_y(gz)
        iy = dorsal_inner_y(gz)
        spy = spine_plateau_y(gz)

        n_cols = max(2, min(8, int((cx_lim * 2.0 - 2.0) / 7.8)))
        cell_w = (cx_lim * 2.0 - 2.0) / n_cols
        for ci in range(n_cols):
            xc = -cx_lim + 1.0 + (ci + 0.5) * cell_w + rnd.uniform(-0.35, 0.35)
            zc = gz + rnd.uniform(-0.35, 0.35)
            bw = min(cell_w * rnd.uniform(0.72, 0.92), cx_lim - abs(xc) - 0.45)
            bd = rnd.uniform(4.8, 6.8)
            if bw < 2.2:
                continue
            if in_longitudinal_canyon(xc, bw, zc, cx_lim):
                continue
            x0, x1 = xc - bw * 0.5, xc + bw * 0.5
            z0, z1 = zc - bd * 0.5, zc + bd * 0.5
            if overlaps_reserved_zone(x0, x1, z0, z1):
                continue

            dist_frac = abs(xc) / max(1.0, cx_lim)
            if dist_frac < 0.38:
                base_top = spy + rnd.uniform(-1.0, 2.0)
            elif dist_frac < 0.72:
                base_top = fy + (spy - fy) * 0.80 + rnd.uniform(-1.0, 1.6)
            else:
                base_top = fy + (iy - fy) * 0.92 + rnd.uniform(-0.8, 1.2)
            top_y = min(base_top, 17.6 if gz > -185.0 else 15.8)
            bot_y = max(fy - 0.4, macro_deck_y(xc, zc, fy) - 0.7)
            tot_h = top_y - bot_y
            if tot_h < 1.1:
                continue

            roll = rnd.random()
            if roll < 0.48:
                # Archetype A: 3-tier horizontal terraced warship command complex + dark shadow groove belts
                t1_y = bot_y + tot_h * 0.46
                t2_y = bot_y + tot_h * 0.80
                m0 = bm_trim if rnd.random() < 0.34 else bm_city
                add_chamfer_box_g(m0, x0, x1, bot_y, t1_y, z0, z1, ch=min(0.45, bw * 0.14), top_taper=0.22)
                # Recessed horizontal shadow gallery crease between tier 1 & tier 2
                add_box_g(bm_trench, x0 + 0.15, x1 - 0.15, t1_y - 0.18, t1_y + 0.24, z0 + 0.15, z1 - 0.15)
                # Recessed hairline gallery micro-slits (3-5 tiny pinpoints across deck seam, NEVER robot eyes!)
                if tot_h > 2.4 and bw > 3.6 and rnd.random() < 0.48:
                    lit = bm_blue if rnd.random() < 0.80 else bm_warm
                    n_slit = 4 if bw > 5.5 else 3
                    span_sl = bw * 0.68
                    for si in range(n_slit):
                        sx0 = xc - span_sl * 0.5 + si * (span_sl / n_slit) + 0.15
                        add_box_g(lit, sx0, sx0 + 0.36, t1_y - 0.02, t1_y + 0.05, z0 - 0.03, z1 + 0.03)
                ins1 = min(0.9, bw * 0.16)
                insz1 = min(0.9, bd * 0.16)
                add_chamfer_box_g(bm_armor if rnd.random() < 0.22 else bm_city, x0 + ins1, x1 - ins1, t1_y + 0.20, t2_y, z0 + insz1, z1 - insz1, ch=0.24, top_taper=0.14)
                add_box_g(bm_trim, x0 + ins1 * 1.4, x1 - ins1 * 1.4, t2_y - 0.05, top_y, z0 + insz1 * 1.4, z1 - insz1 * 1.4)
            elif roll < 0.72:
                # Archetype B: Sloped trapezoidal armored bunker cowling + twin side glacis manifolds
                ins_t = min(1.4, bw * 0.22)
                ins_zt = min(1.4, bd * 0.22)
                add_prism_loft_g(
                    bm_city if rnd.random() < 0.6 else bm_trim,
                    [(x0, bot_y, z0), (x1, bot_y, z0), (x1, bot_y, z1), (x0, bot_y, z1)],
                    [(x0 + ins_t, top_y - 0.3, z0 + ins_zt), (x1 - ins_t, top_y - 0.3, z0 + ins_zt), (x1 - ins_t, top_y - 0.3, z1 - ins_zt), (x0 + ins_t, top_y - 0.3, z1 - ins_zt)],
                )
                add_box_g(bm_trench, x0 + ins_t * 1.15, x1 - ins_t * 1.15, top_y - 0.35, top_y + 0.18, z0 + ins_zt * 1.15, z1 - ins_zt * 1.15)
            elif roll < 0.88:
                # Archetype C: Multi-fin radiator cooling bay & horizontal conduit conduits
                add_box_g(bm_trench, x0, x1, bot_y, top_y - 0.75, z0, z1)
                n_fins = max(4, min(9, int(bw / 0.82)))
                fin_step = (bw - 0.4) / n_fins
                for fi in range(n_fins):
                    fx0 = x0 + 0.20 + fi * fin_step
                    add_box_g(bm_trim, fx0, fx0 + fin_step * 0.44, top_y - 0.85, top_y + 0.15, z0 + 0.20, z1 - 0.20)
            else:
                # Archetype D: Broad low-profile reactor manifold pad & cylindrical containment dome
                rad_c = min(bw, bd) * 0.34
                mid_h = bot_y + tot_h * 0.48
                add_chamfer_box_g(bm_trench, x0, x1, bot_y, mid_h, z0, z1, ch=0.35)
                add_cyl_y_g(bm_city, xc, zc, mid_h - 0.1, top_y - 0.45, rad_c, rad_c * 0.90, segs=12)
                add_dome_y_g(bm_trim, xc, top_y - 0.50, zc, rad_c * 0.86, rad_c * 0.48, rings=3, segs=12)

    # Flush armored bastion mounting pads for all 8 destructible towers & ALL 48 turrets
    for px, pz, hx, hz in TOWER_PADS:
        sy = max(spine_plateau_y(pz) - 0.2, city_floor_y(pz) + 3.2) if abs(px) < 12.0 else max(dorsal_inner_y(pz) - 0.4, city_floor_y(pz) + 2.6)
        fy = city_floor_y(pz)
        add_chamfer_box_g(bm_trench, px - hx * 0.90, px + hx * 0.90, fy - 0.5, sy - 0.5, pz - hz * 0.90, pz + hz * 0.90, ch=0.7)
        add_chamfer_box_g(bm_trim, px - hx * 0.76, px + hx * 0.76, sy - 0.6, sy + 0.25, pz - hz * 0.76, pz + hz * 0.76, ch=0.6)
    for sec, tx, tz in TURRET_PADS:
        if sec == 3:
            sy = spine_plateau_y(tz) - 0.4
            fy = city_floor_y(tz)
            add_chamfer_box_g(bm_trench, tx - 2.9, tx + 2.9, fy - 0.4, sy - 0.4, tz - 2.9, tz + 2.9, ch=0.5)
            add_chamfer_box_g(bm_trim, tx - 2.4, tx + 2.4, sy - 0.5, sy + 0.1, tz - 2.4, tz + 2.4, ch=0.45)
        else:
            ox_s = outer_rim_x(tz)
            cx_s = city_edge_x(tz)
            iy_s = dorsal_inner_y(tz)
            u_s = max(0.0, min(1.0, (abs(tx) - cx_s) / max(1.0, ox_s - cx_s)))
            wy_s = iy_s + u_s * (dorsal_outer_y(tz) - iy_s)
            add_chamfer_box_g(bm_trim, tx - 2.2, tx + 2.2, wy_s - 0.8, wy_s + 0.24, tz - 2.2, tz + 2.2, ch=0.55, top_taper=0.25)

    # =====================================================================
    # 7. HERO COMMAND BRIDGE TOWER AT AFT CITADEL PEAK (z = -172.0)
    # Forward panoramic ReflectiveGlass viewport at (0.0, 23.8, -168.0)
    # Twin Shield Generator Dome plinths at (+/-5.6, 26.4, -171.2)
    # =====================================================================
    bz_c = -172.0
    add_chamfer_box_g(bm_trench, -9.2, 9.2, 12.0, 17.6, bz_c - 6.2, bz_c + 6.2, ch=1.2, top_taper=0.9)
    add_chamfer_box_g(bm_trim, -7.0, 7.0, 17.4, 18.6, bz_c - 4.8, bz_c + 4.8, ch=0.9, top_taper=0.5)

    # Tapered vertical bridge neck (x = +/-2.6 -> +/-2.0, y = 17.5 -> 22.4)
    add_prism_loft_g(
        bm_city,
        [(-2.6, 17.5, bz_c + 3.6), (2.6, 17.5, bz_c + 3.6), (2.8, 17.5, bz_c - 3.8), (-2.8, 17.5, bz_c - 3.8)],
        [(-2.0, 22.4, bz_c + 3.1), (2.0, 22.4, bz_c + 3.1), (2.2, 22.4, bz_c - 3.5), (-2.2, 22.4, bz_c - 3.5)],
    )
    for ns in (-1.0, 1.0):
        for nz in (bz_c - 2.3, bz_c, bz_c + 2.1):
            add_box_g(bm_trim, ns * 1.9, ns * 2.85, 17.5, 22.5, nz - 0.48, nz + 0.48)
        add_box_g(bm_blue, ns * 2.0, ns * 2.30, 19.3, 19.44, bz_c - 1.4, bz_c + 1.4)
        add_box_g(bm_warm, ns * 2.0, ns * 2.30, 20.6, 20.74, bz_c - 1.2, bz_c + 1.2)

    # Sharper Swept Executor T-Head Command Module (x in [-7.2, +7.2], y = 22.3 -> 26.2, z in [-176.2, -167.8])
    add_chamfer_box_g(bm_city, -7.2, 7.2, 22.3, 25.0, -176.2, -167.8, ch=1.1, top_taper=0.36)
    add_chamfer_box_g(bm_armor, -6.5, 6.5, 24.85, 25.75, -175.6, -168.4, ch=0.85, top_taper=0.45)
    add_chamfer_box_g(bm_trim, -4.0, 4.0, 25.60, 26.25, -174.4, -169.6, ch=0.55, top_taper=0.28)

    # Forward panoramic ReflectiveGlass 7-pane viewport centered at (0.0, 23.8, -168.0)
    add_box_g(bm_trench, -4.4, 4.4, 23.2, 24.35, -168.5, -167.85)
    for gx in (-3.0, -2.0, -1.0, 0.0, 1.0, 2.0, 3.0):
        add_box_g(bm_glass, gx - 0.38, gx + 0.38, 23.35, 24.20, -168.18, -167.78)
        add_box_g(bm_trim, gx + 0.38, gx + 0.50, 23.30, 24.25, -168.14, -167.72)
    add_box_g(bm_blue, -3.7, 3.7, 23.42, 23.56, -168.25, -167.92)

    # Aft bridge engineering bustle & Twin Dome Mounting Plinths at (+/-5.6, 26.4, -171.2)
    add_box_g(bm_trench, -4.8, 4.8, 22.8, 24.6, -176.8, -175.7)
    add_box_g(bm_warm, -2.8, 2.8, 23.4, 23.85, -176.9, -176.2)
    for s in (-1.0, 1.0):
        add_chamfer_box_g(bm_trim, s * 4.5, s * 6.7, 25.4, 26.35, -172.4, -170.0, ch=0.45)
        add_cyl_y_g(bm_trench, s * 5.6, -171.2, 25.2, 26.45, 1.18, 0.96, segs=12)
    for mx in (-1.6, 0.0, 1.6):
        add_cyl_y_g(bm_trim, mx, -172.2, 26.15, 27.6 if mx == 0.0 else 27.0, 0.14, 0.06, segs=8)

    # =====================================================================
    # Triangulate, Create Mesh Objects, Export GLB, Raycast Pads & Preview
    # =====================================================================
    key_names = {
        "armor": "Exec_Armor",
        "trim": "Exec_ArmorDark",
        "city": "Exec_Cityscape",
        "trench": "Exec_Trench",
        "red": "Exec_RedEngineGlow",
        "blue": "Exec_BlueLight",
        "warm": "Exec_WarmLight",
        "glass": "Exec_ReflectiveGlass",
    }
    objs = []
    total_tris = 0
    for k, bm in bms.items():
        bmesh.ops.triangulate(bm, faces=list(bm.faces))
        me = bpy.data.meshes.new(key_names[k] + "_Mesh")
        me.materials.append(mats[k])
        bm.to_mesh(me)
        bm.free()
        for p in me.polygons:
            p.use_smooth = False
        obj = bpy.data.objects.new(key_names[k], me)
        bpy.context.scene.collection.objects.link(obj)
        objs.append(obj)
        total_tris += len(me.polygons)
        print(f"PART {key_names[k]:24s}: verts={len(me.vertices):6d} tris={len(me.polygons):6d}")

    print(f"TOTAL TRIS = {total_tris}")

    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    fsize = OUT_GLB.stat().st_size
    print(f"EXPORTED {OUT_GLB} ({fsize:,} bytes = {fsize / (1024 * 1024):.2f} MB)")

    # Re-import exported GLB to verify Y-up bounds + downward raycasts
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(OUT_GLB))

    all_g: List[Vector] = []
    for o in bpy.data.objects:
        if o.type == "MESH":
            mw = o.matrix_world
            for v in o.data.vertices:
                all_g.append(b2g(mw @ v.co))
    xs = [p.x for p in all_g]
    ys = [p.y for p in all_g]
    zs = [p.z for p in all_g]
    print(
        f"REIMPORT GLTF BBOX: X[{min(xs):.2f}, {max(xs):.2f}] Y[{min(ys):.2f}, {max(ys):.2f}] Z[{min(zs):.2f}, {max(zs):.2f}] "
        f"size=({max(xs) - min(xs):.2f}, {max(ys) - min(ys):.2f}, {max(zs) - min(zs):.2f})"
    )

    deps = bpy.context.evaluated_depsgraph_get()
    scene = bpy.context.scene

    print("\n=== RAYCAST TOWER PAD SURFACE Y (48 TURRETS) ===")
    ray_turret_specs = []
    for cidx, rx, rz in TURRET_PADS:
        ok, loc, _norm, _idx, _obj, _mat = scene.ray_cast(deps, g2b(rx, 45.0, rz), Vector((0.0, 0.0, -1.0)))
        ry = b2g(loc).y if ok else dorsal_inner_y(rz)
        ray_turret_specs.append((cidx, rx, round(ry, 2), rz))
    print("TS_TURRET_SPECS = [")
    for spec in ray_turret_specs:
        print(f"  [{spec[0]}, {spec[1]}, {spec[2]}, {spec[3]}],")
    print("]")

    print("\n=== RAYCAST DECK TOWER SURFACE Y (8 TOWERS) ===")
    for idx_t, (rx, rz, _, _) in enumerate(TOWER_PADS):
        ok, loc, _norm, _idx, obj, _mat = scene.ray_cast(deps, g2b(rx, 45.0, rz), Vector((0.0, 0.0, -1.0)))
        ry = b2g(loc).y if ok else dorsal_inner_y(rz)
        print(f"  Tower {idx_t}: ({rx}, {round(ry, 2)}, {rz}) hit={ok} obj={obj.name if ok else None}")

    if preview_dir is None:
        return

    preview_dir.mkdir(parents=True, exist_ok=True)
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("Space")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.015, 0.022, 0.036, 1.0)
        bg.inputs[1].default_value = 0.78

    for name, rot, energy in [("Key", (0.65, 0.35, 0.8), 3.4), ("Fill", (-0.7, -0.4, -2.2), 1.35), ("Under", (2.4, 0.2, 0.4), 1.1)]:
        ld = bpy.data.lights.new(name, type="SUN")
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.rotation_euler = rot
        scene.collection.objects.link(lo)

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 40.0
    cam_d.clip_start = 0.5
    cam_d.clip_end = 8000.0
    cam = bpy.data.objects.new("Cam", cam_d)
    scene.collection.objects.link(cam)
    scene.camera = cam

    # 6 shots: vertical topdown (bow pointing UP), 3/4 overview, cityscape, bridge, bow/trench, stern engines
    shots = [
        ("topdown", (0.0, 1220.0, 0.0), (0.0, 0.0, 0.0), (0.0, 0.0, 1.0)),
        ("overview", (165.0, 108.0, 195.0), (0.0, 4.0, -40.0), (0.0, 1.0, 0.0)),
        ("cityscape", (44.0, 30.0, 36.0), (0.0, 11.0, -108.0), (0.0, 1.0, 0.0)),
        ("bridge", (24.0, 34.0, -124.0), (0.0, 22.0, -172.0), (0.0, 1.0, 0.0)),
        ("trench_bow", (112.0, 14.0, 105.0), (46.0, -2.0, 20.0), (0.0, 1.0, 0.0)),
        ("engines", (-52.0, -14.0, -395.0), (0.0, -9.5, -270.0), (0.0, 1.0, 0.0)),
    ]
    for name, pos, tgt, up_g in shots:
        cam.location = g2b(*pos)
        forward_bl = (g2b(*tgt) - cam.location).normalized()
        up_bl = g2b(*up_g).normalized()
        right_bl = forward_bl.cross(up_bl).normalized()
        true_up_bl = right_bl.cross(forward_bl).normalized()
        rot_mat = Matrix((right_bl, true_up_bl, -forward_bl)).transposed().to_4x4()
        cam.rotation_mode = "QUATERNION"
        cam.rotation_quaternion = rot_mat.to_quaternion()
        scene.render.filepath = str(preview_dir / f"exec_aaa_{name}.png")
        bpy.ops.render.render(write_still=True)


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Build AAA Executor SSD GLB")
    parser.add_argument("--preview-dir", default="", help="Optional directory to render preview PNGs")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    prev = Path(args.preview_dir) if args.preview_dir else None
    build_executor(prev)
