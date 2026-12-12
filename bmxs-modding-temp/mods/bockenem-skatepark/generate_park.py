"""1:1 Reference 3D Generator for Skatepark Bockenem (Jugendtreff 'Konfetti', Karl-Binder-Str. 6).

Reconstructed from Google Maps aerial + 6 ground-level reference photos in references/.
Generates:
- output/bockenem_skatepark.obj & .glb         (Full park + Jugendtreff Konfetti surroundings)
- output/bockenem_obstacles_only.obj & .glb    (Rideable pad + Populär concrete obstacles only)
- output/grind_splines.json                    (World-space coordinates for rails, copings, hubba & curb)
- output/asphalt_{albedo,normal,hdrp_maskmap}.png
- output/concrete_{albedo,normal,hdrp_maskmap}.png
- output/bockenem_blueprint.png                (Top-down dimensioned plan matching aerial photo)
- output/preview_looking_north.png             (3D shaded perspective matching ref04_overview_looking_north.jpg)
- output/preview_isometric.png                 (Elevated 3/4 shaded overview of the entire park)
"""

from __future__ import annotations

import json
import math
import os
import sys
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT_DIR, "tools"))

from mesh_utils import MeshBuilder, height_to_normal, pack_hdrp_mask_map


def rotate_xz(x: float, z: float, deg: float) -> Tuple[float, float]:
    rad = math.radians(deg)
    c, s = math.cos(rad), math.sin(rad)
    return (x * c + z * s, -x * s + z * c)


def local_to_world(
    lx: float, ly: float, lz: float, origin: Tuple[float, float, float], rot_y_deg: float
) -> Tuple[float, float, float]:
    rx, rz = rotate_xz(lx, lz, rot_y_deg)
    return (origin[0] + rx, origin[1] + ly, origin[2] + rz)


def add_polygon_slab(
    mesh: MeshBuilder,
    poly_xz: List[Tuple[float, float]],
    top_y: float,
    thickness: float,
    group_name: str,
    uv_scale: float = 0.25,
) -> None:
    """Extrude a convex XZ polygon downward from `top_y` by `thickness`."""
    start = mesh.begin_group(group_name)
    n = len(poly_xz)
    bot_y = top_y - thickness

    # Ensure counter-clockwise winding in (x, -z) -> upward normal +Y
    cx = sum(p[0] for p in poly_xz) / n
    cz = sum(p[1] for p in poly_xz) / n

    # Top face (+Y)
    c_top = mesh.add_vertex((cx, top_y, cz), (0.0, 1.0, 0.0), (cx * uv_scale, cz * uv_scale))
    top_ring = [mesh.add_vertex((x, top_y, z), (0.0, 1.0, 0.0), (x * uv_scale, z * uv_scale)) for x, z in poly_xz]
    # Check signed area to keep +Y winding consistent
    area2 = sum(
        poly_xz[i][0] * poly_xz[(i + 1) % n][1] - poly_xz[(i + 1) % n][0] * poly_xz[i][1]
        for i in range(n)
    )
    for i in range(n):
        ni = (i + 1) % n
        if area2 < 0:
            mesh.add_triangle(c_top, top_ring[i], top_ring[ni])
        else:
            mesh.add_triangle(c_top, top_ring[ni], top_ring[i])

    # Bottom face (-Y)
    c_bot = mesh.add_vertex((cx, bot_y, cz), (0.0, -1.0, 0.0), (cx * uv_scale, cz * uv_scale))
    bot_ring = [mesh.add_vertex((x, bot_y, z), (0.0, -1.0, 0.0), (x * uv_scale, z * uv_scale)) for x, z in poly_xz]
    for i in range(n):
        ni = (i + 1) % n
        if area2 < 0:
            mesh.add_triangle(c_bot, bot_ring[ni], bot_ring[i])
        else:
            mesh.add_triangle(c_bot, bot_ring[i], bot_ring[ni])

    # Perimeter sides
    for i in range(n):
        ni = (i + 1) % n
        x0, z0 = poly_xz[i]
        x1, z1 = poly_xz[ni]
        dx, dz = x1 - x0, z1 - z0
        seg = math.hypot(dx, dz)
        if seg < 1e-6:
            continue
        sgn = 1.0 if area2 < 0 else -1.0
        nx, nz = sgn * (-dz / seg), sgn * (dx / seg)
        v0 = mesh.add_vertex((x0, bot_y, z0), (nx, 0.0, nz), (0.0, 0.0))
        v1 = mesh.add_vertex((x1, bot_y, z1), (nx, 0.0, nz), (seg * uv_scale, 0.0))
        v2 = mesh.add_vertex((x1, top_y, z1), (nx, 0.0, nz), (seg * uv_scale, thickness * uv_scale))
        v3 = mesh.add_vertex((x0, top_y, z0), (nx, 0.0, nz), (0.0, thickness * uv_scale))
        mesh.add_quad(v0, v1, v2, v3)

    mesh.end_group(group_name, start)


def add_extruded_profile(
    mesh: MeshBuilder,
    profile_yz: List[Tuple[float, float]],
    width_x: float,
    origin: Tuple[float, float, float],
    rot_y_deg: float,
    group_name: str,
) -> None:
    """Extrude a closed 2D (z_local, y_local) ramp profile along local X [-w/2, +w/2]."""
    start = mesh.begin_group(group_name)
    hx = width_x * 0.5
    n_pts = len(profile_yz)

    # Check 2D signed area in (z, y) so normals always point outward
    area2 = sum(
        profile_yz[i][0] * profile_yz[(i + 1) % n_pts][1] - profile_yz[(i + 1) % n_pts][0] * profile_yz[i][1]
        for i in range(n_pts)
    )
    pts = list(profile_yz)
    if area2 > 0:
        pts.reverse()

    dist_acc = 0.0
    for i in range(n_pts):
        z0, y0 = pts[i]
        z1, y1 = pts[(i + 1) % n_pts]
        dz, dy = z1 - z0, y1 - y0
        seg = math.hypot(dz, dy)
        if seg < 1e-6:
            continue
        nz_loc = -dy / seg
        ny_loc = dz / seg
        rnx, rnz = rotate_xz(0.0, nz_loc, rot_y_deg)
        nw = (rnx, ny_loc, rnz)

        v0 = mesh.add_vertex(local_to_world(-hx, y0, z0, origin, rot_y_deg), nw, (0.0, dist_acc))
        v1 = mesh.add_vertex(local_to_world(hx, y0, z0, origin, rot_y_deg), nw, (width_x, dist_acc))
        v2 = mesh.add_vertex(local_to_world(hx, y1, z1, origin, rot_y_deg), nw, (width_x, dist_acc + seg))
        v3 = mesh.add_vertex(local_to_world(-hx, y1, z1, origin, rot_y_deg), nw, (0.0, dist_acc + seg))
        mesh.add_quad(v0, v1, v2, v3)
        dist_acc += seg

    cz = sum(p[0] for p in pts) / n_pts
    cy = sum(p[1] for p in pts) / n_pts

    nl = rotate_xz(-1.0, 0.0, rot_y_deg)
    n_left = (nl[0], 0.0, nl[1])
    c_left = mesh.add_vertex(local_to_world(-hx, cy, cz, origin, rot_y_deg), n_left, (cz, cy))
    ring_l = [mesh.add_vertex(local_to_world(-hx, y, z, origin, rot_y_deg), n_left, (z, y)) for z, y in pts]
    for i in range(n_pts):
        mesh.add_triangle(c_left, ring_l[i], ring_l[(i + 1) % n_pts])

    nr = rotate_xz(1.0, 0.0, rot_y_deg)
    n_right = (nr[0], 0.0, nr[1])
    c_right = mesh.add_vertex(local_to_world(hx, cy, cz, origin, rot_y_deg), n_right, (cz, cy))
    ring_r = [mesh.add_vertex(local_to_world(hx, y, z, origin, rot_y_deg), n_right, (z, y)) for z, y in pts]
    for i in range(n_pts):
        mesh.add_triangle(c_right, ring_r[(i + 1) % n_pts], ring_r[i])

    mesh.end_group(group_name, start)


def add_guardrail(
    mesh: MeshBuilder,
    width_x: float,
    deck_z_front: float,
    deck_z_back: float,
    deck_y: float,
    rail_height: float,
    origin: Tuple[float, float, float],
    rot_y_deg: float,
    group_prefix: str,
) -> None:
    """Build authentic Populär 3-sided galvanized vertical-picket safety guardrail."""
    hx = width_x * 0.5 - 0.05
    z_f = deck_z_front - 0.08
    z_b = deck_z_back + 0.05
    y0 = deck_y
    y_bot_rail = deck_y + 0.14
    y_top_rail = deck_y + rail_height

    def seg_box(p0_l: Tuple[float, float, float], p1_l: Tuple[float, float, float], radius: float, gname: str) -> None:
        w0 = local_to_world(*p0_l, origin, rot_y_deg)
        w1 = local_to_world(*p1_l, origin, rot_y_deg)
        mesh.add_cylinder(w0, w1, radius=radius, segments=8, group_name=gname)

    g = f"{group_prefix}_metal_railing"
    # 4 corner posts
    for px, pz in ((-hx, z_f), (-hx, z_b), (hx, z_b), (hx, z_f)):
        seg_box((px, y0, pz), (px, y_top_rail, pz), 0.024, g)

    # Top and bottom horizontal rails along Left, Back, and Right deck edges
    for ry in (y_bot_rail, y_top_rail):
        seg_box((-hx, ry, z_f), (-hx, ry, z_b), 0.022, g)
        seg_box((-hx, ry, z_b), (hx, ry, z_b), 0.022, g)
        seg_box((hx, ry, z_b), (hx, ry, z_f), 0.022, g)

    # Vertical safety pickets (spaced ~0.16m apart, matching ref04 & ref06)
    back_count = max(4, int((2 * hx) / 0.17))
    for i in range(1, back_count):
        px = -hx + (2.0 * hx) * (i / back_count)
        seg_box((px, y_bot_rail, z_b), (px, y_top_rail, z_b), 0.011, g)

    side_len = abs(z_f - z_b)
    side_count = max(3, int(side_len / 0.17))
    for sx in (-hx, hx):
        for i in range(1, side_count):
            pz = z_b + (z_f - z_b) * (i / side_count)
            seg_box((sx, y_bot_rail, pz), (sx, y_top_rail, pz), 0.011, g)


def build_north_populaer_bank(
    mesh: MeshBuilder,
    cfg: Dict[str, Any],
    splines: List[Dict[str, Any]],
) -> None:
    """Build the North Populär precast concrete Bank Ramp with curved bottom & rounded rollover top (ref06)."""
    ox, oz = float(cfg["x"]), float(cfg["z"])
    w = float(cfg["width"])
    h = float(cfg["height"])
    c_bot = float(cfg["lower_curve_len"])
    s_flat = float(cfg["flat_slope_len"])
    c_top = float(cfg["upper_curve_len"])
    deck = float(cfg["deck_depth"])
    rot = float(cfg["rot_y_deg"])
    origin = (ox, 0.0, oz)

    # Local +Z faces into the park (downward ramp); local -Z is the rear deck.
    total_run = c_bot + s_flat + c_top
    # Smooth C1 curve from (z = total_run, y = 0) up to (z = 0, y = h)
    # Using piecewise quadratic-linear-quadratic blend for exact Populär bank profile
    slope_dy = h / (0.5 * c_bot + s_flat + 0.5 * c_top)

    def eval_bank_y(d_from_bottom: float) -> float:
        if d_from_bottom <= c_bot:
            t = d_from_bottom / max(c_bot, 1e-4)
            return 0.5 * slope_dy * c_bot * (t * t)
        if d_from_bottom <= c_bot + s_flat:
            return 0.5 * slope_dy * c_bot + slope_dy * (d_from_bottom - c_bot)
        rem = total_run - d_from_bottom
        t = max(0.0, rem / max(c_top, 1e-4))
        return h - 0.5 * slope_dy * c_top * (t * t)

    steps = 20
    profile: List[Tuple[float, float]] = [(-deck, 0.0), (-deck, h)]
    for i in range(steps + 1):
        d = total_run * (1.0 - i / steps)
        z_loc = total_run - d
        y_loc = eval_bank_y(d)
        profile.append((z_loc, y_loc))

    add_extruded_profile(mesh, profile, w, origin, rot, cfg["id"])

    # Galvanized steel entry transition plate at bottom lip
    plate_z = total_run + 0.14
    plate_center = local_to_world(0.0, 0.006, plate_z, origin, rot)
    mesh.add_box(plate_center, (w, 0.012, 0.30), rot_y_deg=rot, group_name=f"{cfg['id']}_metal_lip")

    # 3-sided galvanized vertical-picket safety guardrail (ref06)
    add_guardrail(mesh, w, 0.0, -deck, h, float(cfg["railing_height"]), origin, rot, cfg["id"])

    # Top rollover lip grind spline
    p0 = local_to_world(-w * 0.5, h, 0.0, origin, rot)
    p1 = local_to_world(w * 0.5, h, 0.0, origin, rot)
    splines.append({"id": f"{cfg['id']}_top_lip", "type": "coping", "p0": list(p0), "p1": list(p1)})


def build_south_populaer_quarter(
    mesh: MeshBuilder,
    cfg: Dict[str, Any],
    splines: List[Dict[str, Any]],
) -> None:
    """Build the South Populär precast concrete Quarter Pipe (ref04 foreground right & ref05 background)."""
    ox, oz = float(cfg["x"]), float(cfg["z"])
    w = float(cfg["width"])
    h = float(cfg["height"])
    r = max(float(cfg["radius"]), h + 0.08)
    deck = float(cfg["deck_depth"])
    rot = float(cfg["rot_y_deg"])
    origin = (ox, 0.0, oz)

    theta_max = math.acos(max(-1.0, min(1.0, (r - h) / r)))
    run_len = r * math.sin(theta_max)
    steps = 18

    profile: List[Tuple[float, float]] = [(-deck, 0.0), (-deck, h)]
    for i in range(steps + 1):
        t = i / steps
        ang = theta_max * (1.0 - t)
        # Go from lip (z=0, y=h) down curve to bottom (z=+run_len, y=0)
        ang_top = theta_max * t
        z_loc = r * math.sin(theta_max) - r * math.sin(theta_max - ang_top)
        y_loc = r - r * math.cos(theta_max - ang_top)
        profile.append((z_loc, y_loc))

    add_extruded_profile(mesh, profile, w, origin, rot, cfg["id"])

    # Galvanized steel entry transition plate at bottom lip
    plate_center = local_to_world(0.0, 0.006, run_len + 0.14, origin, rot)
    mesh.add_box(plate_center, (w, 0.012, 0.30), rot_y_deg=rot, group_name=f"{cfg['id']}_metal_lip")

    # Steel coping bar along top transition edge
    p0 = local_to_world(-w * 0.5, h + 0.014, 0.0, origin, rot)
    p1 = local_to_world(w * 0.5, h + 0.014, 0.0, origin, rot)
    mesh.add_cylinder(p0, p1, radius=0.030, segments=12, group_name=f"{cfg['id']}_metal_coping")
    splines.append({"id": f"{cfg['id']}_coping", "type": "coping", "p0": list(p0), "p1": list(p1)})

    # 3-sided galvanized vertical-picket safety guardrail
    add_guardrail(mesh, w, 0.0, -deck, h, float(cfg["railing_height"]), origin, rot, cfg["id"])


def build_central_populaer_funbox(
    mesh: MeshBuilder,
    cfg: Dict[str, Any],
    splines: List[Dict[str, Any]],
) -> None:
    """Build Bockenem's signature central Populär Funbox:
    - North & South concrete banks
    - West 3-sided hipped pyramid bank (ref04 left, ref05 right)
    - East up-flat-down concrete Hubba ledge with steel coping (ref02, ref04, ref05)
    - East 3-stair concrete set tucked next to the hubba (ref02, ref04)
    """
    ox, oz = float(cfg["x"]), float(cfg["z"])
    rot = float(cfg["rot_y_deg"])
    origin = (ox, 0.0, oz)
    dw = float(cfg["deck_width_x"])
    dl = float(cfg["deck_length_z"])
    h = float(cfg["height"])
    bn = float(cfg["north_bank_len"])
    bs = float(cfg["south_bank_len"])
    hw_hip = float(cfg["west_hip_len"])

    x_w = -dw * 0.5
    x_e = dw * 0.5
    z_s = -dl * 0.5
    z_n = dl * 0.5

    x_hip = x_w - hw_hip
    z_south_foot = z_s - bs
    z_north_foot = z_n + bn

    # Build welded multi-face hipped funbox body (top deck + 3 banks + 2 triangular hip corners + east vertical wall)
    start = mesh.begin_group(f"{cfg['id']}_body")

    def add_face(pts_local: List[Tuple[float, float, float]]) -> None:
        wpts = [local_to_world(*p, origin, rot) for p in pts_local]
        v0 = np.array(wpts[0])
        v1 = np.array(wpts[1])
        v2 = np.array(wpts[2])
        n = np.cross(v1 - v0, v2 - v0)
        nl = float(np.linalg.norm(n))
        norm = tuple(n / nl) if nl > 1e-6 else (0.0, 1.0, 0.0)
        idxs = [mesh.add_vertex(wp, norm, (wp[0] * 0.4, wp[2] * 0.4)) for wp in wpts]
        if len(idxs) == 3:
            mesh.add_triangle(idxs[0], idxs[1], idxs[2])
        elif len(idxs) == 4:
            mesh.add_quad(idxs[0], idxs[1], idxs[2], idxs[3])

    # Deck corners at Y=h
    d_sw = (x_w, h, z_s)
    d_se = (x_e, h, z_s)
    d_ne = (x_e, h, z_n)
    d_nw = (x_w, h, z_n)

    # Ground footprint corners at Y=0
    g_sw_hip = (x_hip, 0.0, z_south_foot)
    g_sw_mid = (x_w, 0.0, z_south_foot)
    g_se = (x_e, 0.0, z_south_foot)
    g_ne = (x_e, 0.0, z_north_foot)
    g_nw_mid = (x_w, 0.0, z_north_foot)
    g_nw_hip = (x_hip, 0.0, z_north_foot)
    g_w_s = (x_hip, 0.0, z_s)
    g_w_n = (x_hip, 0.0, z_n)

    # Top flat deck (+Y)
    add_face([d_sw, d_nw, d_ne, d_se])
    # South bank facing -Z
    add_face([g_sw_mid, d_sw, d_se, g_se])
    # North bank facing +Z
    add_face([d_nw, g_nw_mid, g_ne, d_ne])
    # West bank facing -X
    add_face([g_w_n, d_nw, d_sw, g_w_s])
    # SW Hipped pyramid corner (two crisp triangles meeting at the miter hip line d_sw -> g_sw_hip)
    add_face([d_sw, g_sw_mid, g_sw_hip])
    add_face([d_sw, g_sw_hip, g_w_s])
    # NW Hipped pyramid corner (two crisp triangles meeting at d_nw -> g_nw_hip)
    add_face([d_nw, g_nw_hip, g_nw_mid])
    add_face([d_nw, g_w_n, g_nw_hip])
    # East vertical closure wall (+X)
    add_face([g_se, d_se, d_ne, g_ne])
    add_face([g_se, d_se, (x_e, 0.0, z_s)])
    add_face([(x_e, 0.0, z_n), d_ne, g_ne])
    mesh.end_group(f"{cfg['id']}_body", start)

    # Galvanized steel bottom transition plates around South, North, and West perimeter (ref02, ref04, ref05)
    mesh.add_box(local_to_world((x_hip + x_e) * 0.5, 0.006, z_south_foot - 0.14, origin, rot), (x_e - x_hip, 0.012, 0.28), rot_y_deg=rot, group_name=f"{cfg['id']}_metal_lip_s")
    mesh.add_box(local_to_world((x_hip + x_e) * 0.5, 0.006, z_north_foot + 0.14, origin, rot), (x_e - x_hip, 0.012, 0.28), rot_y_deg=rot, group_name=f"{cfg['id']}_metal_lip_n")
    mesh.add_box(local_to_world(x_hip - 0.14, 0.006, 0.0, origin, rot), (0.28, 0.012, z_north_foot - z_south_foot), rot_y_deg=rot, group_name=f"{cfg['id']}_metal_lip_w")

    # East Up-Flat-Down Concrete Hubba Ledge (ref02, ref04, ref05)
    hub_w = float(cfg["hubba_width"])
    hub_rise = float(cfg["hubba_ledge_rise"])
    hub_x = x_e + hub_w * 0.5 - 0.08  # slightly overlaps east deck edge just like real Populär hubba
    hub_profile = [
        (z_south_foot, 0.0),
        (z_south_foot, hub_rise),
        (z_s, h + hub_rise),
        (z_n, h + hub_rise),
        (z_north_foot, hub_rise),
        (z_north_foot, 0.0),
    ]
    hub_origin = local_to_world(hub_x, 0.0, 0.0, origin, rot)
    add_extruded_profile(mesh, hub_profile, hub_w, hub_origin, rot, f"{cfg['id']}_hubba")

    # Steel angle-iron coping + 3 grind spline segments along Hubba top (up, flat, down)
    for edge_dx, side_lbl in ((-hub_w * 0.46, "inner"), (hub_w * 0.46, "outer")):
        pts_h = [
            local_to_world(hub_x + edge_dx, hub_rise, z_south_foot, origin, rot),
            local_to_world(hub_x + edge_dx, h + hub_rise, z_s, origin, rot),
            local_to_world(hub_x + edge_dx, h + hub_rise, z_n, origin, rot),
            local_to_world(hub_x + edge_dx, hub_rise, z_north_foot, origin, rot),
        ]
        for k, seg_name in enumerate(("south_up", "top_flat", "north_down")):
            mesh.add_cylinder(pts_h[k], pts_h[k + 1], radius=0.018, segments=8, group_name=f"{cfg['id']}_metal_hubba_coping")
            splines.append({
                "id": f"{cfg['id']}_hubba_{side_lbl}_{seg_name}",
                "type": "ledge",
                "p0": list(pts_h[k]),
                "p1": list(pts_h[k + 1]),
            })

    # East Side Concrete Stair Set tucked directly along the East side of the Hubba (ref02 & ref04):
    # Top landing aligns cleanly with the center deck (z_s .. z_n) at Y = h, and 3 concrete steps
    # descend southward alongside the South slope of the Hubba (leaving the bottom step near the backpack in ref02/ref04).
    n_stairs = int(cfg["stair_count"])
    st_w = float(cfg["stair_width"])
    st_tread = float(cfg["stair_tread"])
    st_x = x_e + hub_w - 0.08 + st_w * 0.5

    # Full flat top platform on the East side of the Hubba deck (connects from North side around to the stairs)
    mesh.add_box(
        local_to_world(st_x, h * 0.5, 0.0, origin, rot),
        (st_w, h, dl),
        rot_y_deg=rot,
        group_name=f"{cfg['id']}_stairs_landing",
    )
    # North-facing bank on the East side of the Hubba (clearly visible on left of Hubba in ref08!)
    north_stair_bank = [(z_n, 0.0), (z_n, h), (z_north_foot, 0.0)]
    add_extruded_profile(
        mesh,
        north_stair_bank,
        st_w,
        local_to_world(st_x, 0.0, 0.0, origin, rot),
        rot,
        f"{cfg['id']}_stairs_north_rollin",
    )
    # Continuous galvanized steel bottom transition plate at foot of East North-facing bank (ref08)
    mesh.add_box(
        local_to_world(st_x, 0.006, z_north_foot + 0.14, origin, rot),
        (st_w, 0.012, 0.28),
        rot_y_deg=rot,
        group_name=f"{cfg['id']}_metal_lip_east_n",
    )

    # 3 descending concrete steps along the South side of the Hubba (descending from z_s southward)
    step_rise = h / (n_stairs + 1)
    for i in range(n_stairs):
        step_h = h - (i + 1) * step_rise
        step_z = z_s - (i + 0.5) * st_tread
        mesh.add_box(
            local_to_world(st_x, step_h * 0.5, step_z, origin, rot),
            (st_w, step_h, st_tread),
            rot_y_deg=rot,
            group_name=f"{cfg['id']}_stair_{i+1}",
        )


def build_concrete_curb(
    mesh: MeshBuilder,
    cfg: Dict[str, Any],
    splines: List[Dict[str, Any]],
) -> None:
    """Build West 2-segment precast concrete curb / grind box with steel coping (ref01 & ref03)."""
    ox, oz = float(cfg["x"]), float(cfg["z"])
    length = float(cfg["length"])
    w = float(cfg["width"])
    h = float(cfg["height"])
    rot = float(cfg["rot_y_deg"])
    origin = (ox, 0.0, oz)

    # Two precast modular concrete halves with subtle 1cm center joint (visible in ref01)
    half_l = length * 0.5 - 0.006
    mesh.add_box(local_to_world(-length * 0.25, h * 0.5, 0.0, origin, rot), (half_l, h, w), rot_y_deg=rot, group_name=f"{cfg['id']}_block_a")
    mesh.add_box(local_to_world(length * 0.25, h * 0.5, 0.0, origin, rot), (half_l, h, w), rot_y_deg=rot, group_name=f"{cfg['id']}_block_b")

    # Steel angle-iron coping along both long top edges
    for side_lbl, sz in (("edge_a", -w * 0.5 + 0.015), ("edge_b", w * 0.5 - 0.015)):
        p0 = local_to_world(-length * 0.5, h, sz, origin, rot)
        p1 = local_to_world(length * 0.5, h, sz, origin, rot)
        mesh.add_cylinder(p0, p1, radius=0.018, segments=8, group_name=f"{cfg['id']}_metal_coping")
        splines.append({"id": f"{cfg['id']}_{side_lbl}", "type": "ledge", "p0": list(p0), "p1": list(p1)})


def build_square_flatbar(
    mesh: MeshBuilder,
    cfg: Dict[str, Any],
    splines: List[Dict[str, Any]],
) -> None:
    """Build West galvanized square-tube 4-leg flatbar rail (ref02 & ref03)."""
    ox, oz = float(cfg["x"]), float(cfg["z"])
    length = float(cfg["length"])
    h = float(cfg["height"])
    bw = float(cfg["bar_width"])
    bh = float(cfg["bar_height"])
    n_legs = int(cfg.get("legs", 4))
    rot = float(cfg["rot_y_deg"])
    origin = (ox, 0.0, oz)

    # Top square horizontal rail
    mesh.add_box(
        local_to_world(0.0, h - bh * 0.5, 0.0, origin, rot),
        (length, bh, bw),
        rot_y_deg=rot,
        group_name=f"{cfg['id']}_metal_rail",
    )

    # 4 square vertical posts straight into asphalt (matching ref03)
    post_h = h - bh
    for i in range(n_legs):
        t = -0.5 + (i / max(1, n_legs - 1))
        px = t * (length - bw)
        mesh.add_box(
            local_to_world(px, post_h * 0.5, 0.0, origin, rot),
            (bw, post_h, bw),
            rot_y_deg=rot,
            group_name=f"{cfg['id']}_metal_leg_{i+1}",
        )

    p0 = local_to_world(-length * 0.5, h, 0.0, origin, rot)
    p1 = local_to_world(length * 0.5, h, 0.0, origin, rot)
    splines.append({"id": cfg["id"], "type": "rail", "p0": list(p0), "p1": list(p1)})


def add_pitched_building(
    mesh: MeshBuilder,
    b: Dict[str, Any],
    prefix: str,
) -> None:
    """Build a simple rectangular building with pitched gable roof (Jugendtreff Konfetti / pavilion)."""
    ox, oz = float(b["x"]), float(b["z"])
    wx, lz = float(b["width_x"]), float(b["length_z"])
    wh, rp = float(b["wall_height"]), float(b["roof_peak"])
    rot = float(b["rot_y_deg"])
    origin = (ox, 0.0, oz)

    # Main walls
    mesh.add_box(local_to_world(0.0, wh * 0.5, 0.0, origin, rot), (wx, wh, lz), rot_y_deg=rot, group_name=f"scenery_{prefix}_walls")

    # Pitched roof prism extruded along Z (profile in local X, Y -> rotate +90 around Y to reuse add_extruded_profile)
    overhang = 0.45
    roof_profile = [
        (-(wx * 0.5 + overhang), wh - 0.12),
        (0.0, rp),
        (wx * 0.5 + overhang, wh - 0.12),
    ]
    add_extruded_profile(mesh, roof_profile, lz + 0.7, origin, rot + 90.0, f"scenery_{prefix}_roof")


def add_konfetti_building(mesh: MeshBuilder, b: Dict[str, Any], prefix: str) -> None:
    """Build authentic two-tone Jugendtreff Konfetti building (ref07):
    white plastered ground floor, dark red-brown upper floor with green-framed windows, pitched red tile roof.
    """
    ox, oz = float(b["x"]), float(b["z"])
    wx, lz = float(b["width_x"]), float(b["length_z"])
    wh, rp = float(b["wall_height"]), float(b["roof_peak"])
    rot = float(b["rot_y_deg"])
    origin = (ox, 0.0, oz)

    # White plastered lower story (0 .. 2.65m)
    lower_h = 2.65
    upper_h = wh - lower_h
    mesh.add_box(local_to_world(0.0, lower_h * 0.5, 0.0, origin, rot), (wx, lower_h, lz), rot_y_deg=rot, group_name=f"scenery_{prefix}_white_base")
    # Red-brown timber upper story (2.65 .. 5.6m)
    mesh.add_box(local_to_world(0.0, lower_h + upper_h * 0.5, 0.0, origin, rot), (wx + 0.08, upper_h, lz + 0.08), rot_y_deg=rot, group_name=f"scenery_{prefix}_walls")

    # Upper-floor green-framed windows facing the skatepark (-X facade, visible in ref07)
    n_win = 8
    for i in range(n_win):
        wz = -lz * 0.42 + (lz * 0.84) * (i / max(1, n_win - 1))
        mesh.add_box(local_to_world(-wx * 0.5 - 0.06, lower_h + upper_h * 0.52, wz, origin, rot), (0.08, 1.15, 0.92), rot_y_deg=rot, group_name=f"scenery_{prefix}_window_frame")
        mesh.add_box(local_to_world(-wx * 0.5 - 0.10, lower_h + upper_h * 0.52, wz, origin, rot), (0.05, 0.88, 0.66), rot_y_deg=rot, group_name=f"scenery_{prefix}_window_glass")

    # Pitched red clay-tile roof
    overhang = 0.45
    roof_profile = [
        (-(wx * 0.5 + overhang), wh - 0.12),
        (0.0, rp),
        (wx * 0.5 + overhang, wh - 0.12),
    ]
    add_extruded_profile(mesh, roof_profile, lz + 0.7, origin, rot + 90.0, f"scenery_{prefix}_roof")


def add_organic_icosphere(
    mesh: MeshBuilder,
    center: Tuple[float, float, float],
    radii: Tuple[float, float, float],
    seed: int,
    roughness: float,
    group_name: str,
    lat_segs: int = 7,
    lon_segs: int = 10,
) -> None:
    """Add a ruffled organic foliage cluster (perturbed ellipsoid) with natural irregular volume."""
    start = mesh.begin_group(group_name)
    rng = np.random.default_rng(seed)
    cx, cy, cz = center
    rx, ry, rz = radii

    grid: List[List[int]] = []
    # Precompute consistent seam perturbations so lon=0 == lon=lon_segs
    pert = rng.uniform(1.0 - roughness, 1.0 + roughness, (lat_segs + 1, lon_segs))

    for i in range(lat_segs + 1):
        v = i / lat_segs
        phi = v * math.pi  # 0 (top) .. pi (bottom)
        sin_p = math.sin(phi)
        cos_p = math.cos(phi)
        ring: List[int] = []
        for j in range(lon_segs + 1):
            u = j / lon_segs
            theta = u * 2.0 * math.pi
            p_mul = 1.0 if (i == 0 or i == lat_segs) else float(pert[i, j % lon_segs])
            lx = sin_p * math.cos(theta) * rx * p_mul
            ly = cos_p * ry * p_mul
            lz = sin_p * math.sin(theta) * rz * p_mul
            nx = sin_p * math.cos(theta)
            ny = cos_p
            nz = sin_p * math.sin(theta)
            ring.append(mesh.add_vertex((cx + lx, cy + ly, cz + lz), (nx, ny, nz), (u * 2.0, v * 2.0)))
        grid.append(ring)

    for i in range(lat_segs):
        for j in range(lon_segs):
            a = grid[i][j]
            b = grid[i + 1][j]
            c = grid[i + 1][j + 1]
            d = grid[i][j + 1]
            mesh.add_quad(a, b, c, d)
    mesh.end_group(group_name, start)


def add_realistic_spruce(
    mesh: MeshBuilder,
    x: float,
    z: float,
    height: float,
    seed: int,
    group_prefix: str,
) -> None:
    """Build a realistic German Norway Spruce (Fichte) with tapered trunk & 8 drooping ruffled bough whorls."""
    rng = np.random.default_rng(seed)
    trunk_g = f"{group_prefix}_trunk"
    foliage_g = f"{group_prefix}_canopy"

    # Tapered trunk in 3 segments (slightly organic lean)
    lean_x = float(rng.uniform(-0.18, 0.18))
    lean_z = float(rng.uniform(-0.18, 0.18))
    base_r = max(0.18, height * 0.022)
    h1, h2, h3 = height * 0.35, height * 0.70, height * 0.96
    mesh.add_cylinder((x, 0.0, z), (x + lean_x * 0.3, h1, z + lean_z * 0.3), radius=base_r, segments=8, group_name=trunk_g)
    mesh.add_cylinder((x + lean_x * 0.3, h1, z + lean_z * 0.3), (x + lean_x * 0.7, h2, z + lean_z * 0.7), radius=base_r * 0.65, segments=7, group_name=trunk_g)
    mesh.add_cylinder((x + lean_x * 0.7, h2, z + lean_z * 0.7), (x + lean_x, h3, z + lean_z), radius=base_r * 0.25, segments=6, group_name=trunk_g)

    # 8 overlapping ruffled conical conifer whorls from y=1.8m up to pointed tip
    n_tiers = 8
    start_y = max(1.6, height * 0.17)
    max_r = height * float(rng.uniform(0.18, 0.23))
    start = mesh.begin_group(foliage_g)

    for t in range(n_tiers):
        frac = t / (n_tiers - 1)
        tier_base_y = start_y + frac * (height * 0.74)
        tier_top_y = min(height, tier_base_y + (height * 0.24) * (1.0 - 0.38 * frac))
        tier_r = max_r * ((1.0 - frac * 0.86) ** 0.88)
        cx = x + lean_x * (tier_base_y / height)
        cz = z + lean_z * (tier_base_y / height)

        lobes = 10 if t < 5 else 8
        twist = float(rng.uniform(0.0, 2.0 * math.pi))
        apex_idx = mesh.add_vertex((cx, tier_top_y, cz), (0.0, 1.0, 0.0), (0.5, 0.5))
        under_idx = mesh.add_vertex((cx, tier_base_y + 0.18, cz), (0.0, -1.0, 0.0), (0.5, 0.5))

        rim_verts: List[int] = []
        for k in range(lobes * 2):
            ang = twist + (k / (lobes * 2)) * 2.0 * math.pi
            # Alternate outward drooping bough tip & inward notch for jagged pine silhouette
            is_tip = (k % 2 == 0)
            r_mul = float(rng.uniform(0.92, 1.15)) if is_tip else float(rng.uniform(0.58, 0.74))
            droop = -float(rng.uniform(0.18, 0.42)) * (1.0 - 0.5 * frac) if is_tip else 0.10
            rad = tier_r * r_mul
            px = cx + math.cos(ang) * rad
            pz = cz + math.sin(ang) * rad
            py = max(0.3, tier_base_y + droop)
            nx = math.cos(ang) * 0.75
            nz = math.sin(ang) * 0.75
            ny = 0.66
            rim_verts.append(mesh.add_vertex((px, py, pz), (nx, ny, nz), (k / lobes, frac)))

        n_rim = len(rim_verts)
        for k in range(n_rim):
            nk = (k + 1) % n_rim
            mesh.add_triangle(apex_idx, rim_verts[nk], rim_verts[k])
            mesh.add_triangle(under_idx, rim_verts[k], rim_verts[nk])

    mesh.end_group(foliage_g, start)


def add_realistic_poplar(
    mesh: MeshBuilder,
    x: float,
    z: float,
    height: float,
    seed: int,
    group_prefix: str,
) -> None:
    """Build a slender Lombardy Poplar (Pappel) with tapered trunk & stacked ruffled foliage clusters (ref02)."""
    rng = np.random.default_rng(seed)
    mesh.add_cylinder((x, 0.0, z), (x, height * 0.55, z), radius=0.22, segments=8, group_name=f"{group_prefix}_trunk")
    foliage_g = f"{group_prefix}_canopy"
    n_clusters = 6
    for i in range(n_clusters):
        f = i / (n_clusters - 1)
        cy = height * (0.28 + 0.64 * f)
        env = math.sin(math.pi * (0.15 + 0.80 * f))
        rx = (1.15 + 0.75 * env) * float(rng.uniform(0.88, 1.12))
        rz = (1.15 + 0.75 * env) * float(rng.uniform(0.88, 1.12))
        ry = height * 0.14
        ox = float(rng.uniform(-0.32, 0.32))
        oz = float(rng.uniform(-0.32, 0.32))
        add_organic_icosphere(mesh, (x + ox, cy, z + oz), (rx, ry, rz), seed=seed + i * 17, roughness=0.24, group_name=foliage_g, lat_segs=6, lon_segs=8)


def add_organic_hedge_row(
    mesh: MeshBuilder,
    p0: Tuple[float, float],
    p1: Tuple[float, float],
    height: float,
    width: float,
    density_step: float,
    seed: int,
    group_name: str,
    sparse_climbers: bool = False,
) -> None:
    """Build an organic billowing hedge or sporadic climbing ivy bushes along a line."""
    rng = np.random.default_rng(seed)
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    dist = math.hypot(dx, dz)
    count = max(2, int(dist / density_step))
    for i in range(count + 1):
        if sparse_climbers and rng.random() < 0.42:
            continue
        t = i / max(1, count)
        bx = p0[0] + dx * t + float(rng.uniform(-0.18, 0.18))
        bz = p0[1] + dz * t + float(rng.uniform(-0.18, 0.18))
        bh = height * float(rng.uniform(0.68, 1.12)) if sparse_climbers else height * float(rng.uniform(0.88, 1.08))
        bw = width * float(rng.uniform(0.75, 1.15))
        add_organic_icosphere(
            mesh,
            (bx, bh * 0.52, bz),
            (bw * 0.62, bh * 0.54, max(density_step * 0.62, bw * 0.62)),
            seed=seed + i * 31,
            roughness=0.22,
            group_name=group_name,
            lat_segs=5,
            lon_segs=8,
        )


def add_realistic_wheelie_bin(
    mesh: MeshBuilder,
    x: float,
    z: float,
    rot_y_deg: float = 8.0,
) -> None:
    """Build an authentic German EN 840 240L Biomuelltonne (tapered HDPE body, comb rim, hinged lid, handle, 2 rubber wheels)."""
    origin = (x, 0.0, z)
    g_body = "scenery_wheelie_bin_green"
    g_wheel = "scenery_wheelie_bin_rubber"
    g_metal = "scenery_wheelie_bin_metal_axle"

    # 1. Tapered rectangular HDPE bin body (y = 0.09 .. 0.96m)
    y0, y1 = 0.09, 0.96
    bx0, bz0 = 0.22, 0.26  # bottom half-dims (44 x 52 cm)
    bx1, bz1 = 0.28, 0.34  # top half-dims (56 x 68 cm)

    def xf(lx: float, ly: float, lz: float) -> Tuple[float, float, float]:
        return local_to_world(lx, ly, lz, origin, rot_y_deg)

    def add_quad_local(pts: List[Tuple[float, float, float]], grp: str) -> None:
        st = mesh.begin_group(grp)
        wpts = [xf(*p) for p in pts]
        v0, v1, v2 = np.array(wpts[0]), np.array(wpts[1]), np.array(wpts[2])
        n = np.cross(v1 - v0, v2 - v0)
        nl = float(np.linalg.norm(n))
        norm = tuple(n / nl) if nl > 1e-6 else (0.0, 1.0, 0.0)
        idxs = [mesh.add_vertex(wp, norm, (i % 2, i // 2)) for i, wp in enumerate(wpts)]
        mesh.add_quad(*idxs)
        mesh.end_group(grp, st)

    # 4 tapered side walls + bottom
    add_quad_local([(-bx0, y0, bz0), (bx0, y0, bz0), (bx1, y1, bz1), (-bx1, y1, bz1)], g_body)      # Front (+Z)
    add_quad_local([(bx0, y0, -bz0), (-bx0, y0, -bz0), (-bx1, y1, -bz1), (bx1, y1, -bz1)], g_body)  # Back (-Z)
    add_quad_local([(bx0, y0, bz0), (bx0, y0, -bz0), (bx1, y1, -bz1), (bx1, y1, bz1)], g_body)      # Right (+X)
    add_quad_local([(-bx0, y0, -bz0), (-bx0, y0, bz0), (-bx1, y1, bz1), (-bx1, y1, -bz1)], g_body)  # Left (-X)
    add_quad_local([(-bx0, y0, -bz0), (bx0, y0, -bz0), (bx0, y0, bz0), (-bx0, y0, bz0)], g_body)    # Bottom

    # Molded vertical front/side stiffening ribs
    for rx in (-0.12, 0.12):
        mesh.add_box(xf(rx, 0.56, 0.305), (0.04, 0.62, 0.025), rot_y_deg=rot_y_deg, group_name=g_body)

    # 2. Overhanging top comb lifting rim (Aufnahmekamm)
    mesh.add_box(xf(0.0, 0.96, 0.0), (0.61, 0.055, 0.73), rot_y_deg=rot_y_deg, group_name=g_body)
    mesh.add_box(xf(0.0, 0.945, 0.37), (0.56, 0.06, 0.04), rot_y_deg=rot_y_deg, group_name=g_body)

    # 3. Gently domed hinged lid (Deckel) + front grip lip
    mesh.add_box(xf(0.0, 1.015, -0.005), (0.59, 0.05, 0.72), rot_y_deg=rot_y_deg, group_name=g_body)
    mesh.add_box(xf(0.0, 1.05, -0.02), (0.48, 0.035, 0.58), rot_y_deg=rot_y_deg, group_name=g_body)
    mesh.add_box(xf(0.0, 1.005, 0.365), (0.28, 0.028, 0.045), rot_y_deg=rot_y_deg, group_name=g_body)

    # 4. Rear tubular push handle (Schiebegriff) + side arms
    mesh.add_cylinder(xf(-0.24, 0.97, -0.43), xf(0.24, 0.97, -0.43), radius=0.018, segments=10, group_name=g_body)
    mesh.add_cylinder(xf(-0.24, 0.97, -0.34), xf(-0.24, 0.97, -0.43), radius=0.017, segments=8, group_name=g_body)
    mesh.add_cylinder(xf(0.24, 0.97, -0.34), xf(0.24, 0.97, -0.43), radius=0.017, segments=8, group_name=g_body)

    # 5. Rear steel axle & 2 realistic 200mm black rubber wheels + front foot pads
    mesh.add_cylinder(xf(-0.27, 0.10, -0.22), xf(0.27, 0.10, -0.22), radius=0.012, segments=8, group_name=g_metal)
    mesh.add_cylinder(xf(-0.285, 0.10, -0.22), xf(-0.235, 0.10, -0.22), radius=0.10, segments=16, group_name=g_wheel)
    mesh.add_cylinder(xf(0.235, 0.10, -0.22), xf(0.285, 0.10, -0.22), radius=0.10, segments=16, group_name=g_wheel)
    # Front molded plastic feet
    mesh.add_box(xf(-0.18, 0.045, 0.21), (0.06, 0.09, 0.06), rot_y_deg=rot_y_deg, group_name=g_body)
    mesh.add_box(xf(0.18, 0.045, 0.21), (0.06, 0.09, 0.06), rot_y_deg=rot_y_deg, group_name=g_body)


def add_doppelstab_fence_run(
    mesh: MeshBuilder,
    p0: Tuple[float, float],
    p1: Tuple[float, float],
    height: float = 1.85,
    post_spacing: float = 2.5,
    bar_spacing: float = 0.32,
    group_name: str = "scenery_metal_wire_fence",
) -> None:
    """Build a realistic German galvanized Doppelstabmattenzaun (square posts + horizontal rails + vertical wire mesh)."""
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    length = math.hypot(dx, dz)
    if length < 0.2:
        return
    ux, uz = dx / length, dz / length
    rot_deg = math.degrees(math.atan2(-uz, ux))

    # Square fence posts every ~2.5m
    n_posts = max(1, int(round(length / post_spacing)))
    for i in range(n_posts + 1):
        t = i / n_posts
        px = p0[0] + dx * t
        pz = p0[1] + dz * t
        mesh.add_box((px, height * 0.5, pz), (0.055, height + 0.06, 0.055), rot_y_deg=rot_deg, group_name=group_name)

    # Horizontal twin wire rails along entire run (bottom, lower-mid, upper-mid, top)
    mid_x, mid_z = (p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5
    for ry in (0.12, height * 0.36, height * 0.68, height - 0.06):
        mesh.add_box((mid_x, ry, mid_z), (length, 0.022, 0.026), rot_y_deg=rot_deg, group_name=group_name)

    # Crisp vertical galvanized mesh bars between posts
    n_bars = max(2, int(length / bar_spacing))
    for i in range(1, n_bars):
        t = i / n_bars
        bx = p0[0] + dx * t
        bz = p0[1] + dz * t
        mesh.add_box((bx, height * 0.5, bz), (0.014, height - 0.14, 0.014), rot_y_deg=rot_deg, group_name=group_name)


def build_surroundings(mesh: MeshBuilder, layout: Dict[str, Any]) -> None:
    """Add Jugendtreff Konfetti, full perimeter Doppelstabmattenzaun, realistic EN 840 Biomuelltonne,
    and organic botanical spruce trees, poplars & climbing ivy hedges."""
    sc = layout.get("scenery", {})
    if not sc.get("include_surroundings", True):
        return

    # Surrounding green grass ground plane slightly below asphalt
    mesh.add_box((0.0, -0.18, 1.0), (74.0, 0.20, 64.0), group_name="scenery_grass_lawn")

    # Jugendtreff "Konfetti" two-tone main building + North annex (East side, ref04, ref05, ref07)
    if "konfetti_building" in sc:
        add_konfetti_building(mesh, sc["konfetti_building"], "konfetti")
    if "north_annex_building" in sc:
        add_pitched_building(mesh, sc["north_annex_building"], "north_annex")

    # Realistic German 240L EN 840 Biomuelltonne next to the funbox stairs (ref04)
    fb = layout["central_funbox"]
    bin_x = float(fb["x"]) + float(fb["deck_width_x"]) * 0.5 + float(fb["hubba_width"]) + float(fb["stair_width"]) + 0.65
    add_realistic_wheelie_bin(mesh, bin_x, float(fb["z"]) - 2.10, rot_y_deg=-18.0)

    # East paver/brick border strip along fence (visible on left of ref08)
    mesh.add_box((10.0, 0.01, 0.5), (1.0, 0.02, 30.2), rot_y_deg=-1.8, group_name="scenery_east_brick_border")

    # === Full Perimeter Galvanized Doppelstabmattenzaun (ref04, ref07, ref08) ===
    # East perimeter (with clean 2.2m walkway gate gap at SE corner visible in ref08)
    add_doppelstab_fence_run(mesh, (10.3, 16.0), (10.9, -11.8), height=1.85, post_spacing=2.5, bar_spacing=0.32)
    add_doppelstab_fence_run(mesh, (10.9, -14.0), (11.0, -15.4), height=1.85, post_spacing=2.0, bar_spacing=0.32)
    # North perimeter (tall sports-court mesh fence visible across ref07)
    add_doppelstab_fence_run(mesh, (-15.0, 15.8), (10.3, 16.0), height=2.20, post_spacing=2.6, bar_spacing=0.35)
    # South perimeter (behind South Quarter Pipe along grass edge, ref08)
    add_doppelstab_fence_run(mesh, (11.0, -15.4), (-15.2, -13.2), height=1.80, post_spacing=2.6, bar_spacing=0.35)
    # West perimeter behind organic hedge
    add_doppelstab_fence_run(mesh, (-15.2, -13.2), (-15.0, 15.8), height=1.80, post_spacing=2.6, bar_spacing=0.38)

    # Sporadic organic climbing ivy bushes along the East wire fence (so Konfetti's white ground floor shines through!)
    add_organic_hedge_row(mesh, (10.45, 13.5), (10.95, -10.5), height=1.75, width=0.85, density_step=1.8, seed=401, group_name="scenery_east_ivy", sparse_climbers=True)

    # Organic trimmed billowing West hedge row (ref02)
    add_organic_hedge_row(mesh, (-15.6, -11.5), (-15.4, 14.5), height=2.15, width=1.45, density_step=1.4, seed=402, group_name="scenery_west_hedge", sparse_climbers=False)

    # === Realistic Botanical Trees (Norway Spruces + Lombardy Poplars) ===
    # South wall of 8 tall realistic Norway Spruces behind the South Quarter Pipe (ref05 & ref08!)
    south_spruce = [
        (7.8, -17.0, 11.6),
        (5.5, -16.7, 12.2),
        (3.2, -16.4, 12.8),
        (0.9, -16.2, 12.4),
        (-1.4, -16.0, 11.9),
        (-3.6, -15.7, 11.5),
        (-5.8, -15.4, 11.8),
        (-8.0, -15.2, 10.6),
        (-12.4, -14.6, 8.8),  # Conical cypress/spruce to South-West (ref01 & ref08 right)
    ]
    for idx, (tx, tz, th) in enumerate(south_spruce):
        add_realistic_spruce(mesh, tx, tz, th, seed=1100 + idx * 37, group_prefix=f"scenery_south_spruce_{idx}")

    # North spruce trees + tall double spruce beside Konfetti (ref07!)
    north_trees = [
        (6.4, 18.2, 12.0),
        (7.9, 19.1, 10.8),
        (-1.2, 19.2, 9.2),
        (-4.5, 19.6, 10.0),
        (-7.6, 19.8, 10.5),
        (-10.6, 20.0, 10.1),
        (-13.4, 20.0, 9.4),
    ]
    for idx, (tx, tz, th) in enumerate(north_trees):
        add_realistic_spruce(mesh, tx, tz, th, seed=2100 + idx * 41, group_prefix=f"scenery_north_spruce_{idx}")

    # West Lombardy Poplars behind the West hedge (ref02!)
    west_poplars = [
        (-17.4, -5.0, 13.0),
        (-17.2, 0.2, 13.6),
        (-17.0, 5.4, 13.2),
        (-16.8, 10.6, 12.6),
    ]
    for idx, (tx, tz, th) in enumerate(west_poplars):
        add_realistic_poplar(mesh, tx, tz, th, seed=3100 + idx * 53, group_prefix=f"scenery_west_poplar_{idx}")


def generate_pbr_textures(out_dir: str, size: int = 1024) -> None:
    """Generate tileable PBR sets for weathered asphalt AND precast Populär light concrete."""
    rng = np.random.default_rng(42)
    fy = np.fft.fftfreq(size)[:, None]
    fx = np.fft.fftfreq(size)[None, :]
    freq = np.sqrt(fx * fx + fy * fy)

    # --- 1. Weathered Municipal Asphalt ---
    base_noise = rng.random((size, size), dtype=np.float32)
    spec = np.fft.fft2(base_noise)
    macro = np.real(np.fft.ifft2(spec * np.exp(-((freq * 16.0) ** 2)))).astype(np.float32)
    macro = (macro - macro.min()) / (macro.max() - macro.min() + 1e-6)
    pebble = np.real(np.fft.ifft2(spec * np.exp(-((freq * 2.2) ** 2)))).astype(np.float32)
    pebble = (pebble - pebble.min()) / (pebble.max() - pebble.min() + 1e-6)
    fine = np.clip(rng.normal(0.5, 0.14, (size, size)).astype(np.float32), 0.0, 1.0)

    a_h = np.clip(0.35 * macro + 0.45 * pebble + 0.20 * fine, 0.0, 1.0)
    a_luma = 68.0 + macro * 20.0 + pebble * 24.0 + (fine - 0.5) * 20.0
    a_rgb = np.stack([a_luma * 0.99, a_luma * 1.00, a_luma * 1.03], axis=-1)
    Image.fromarray(np.clip(a_rgb, 0, 255).astype(np.uint8), mode="RGB").save(os.path.join(out_dir, "asphalt_albedo.png"))
    height_to_normal(a_h, strength=3.4).save(os.path.join(out_dir, "asphalt_normal.png"))
    pack_hdrp_mask_map(np.zeros_like(a_h), np.clip(0.68 + 0.32 * a_h, 0.0, 1.0), np.full_like(a_h, 0.5), np.clip(0.76 + (1.0 - macro) * 0.14, 0.0, 1.0)).save(os.path.join(out_dir, "asphalt_hdrp_maskmap.png"))

    # --- 2. Precast Populär Light Architectural Concrete ---
    c_noise = rng.random((size, size), dtype=np.float32)
    c_spec = np.fft.fft2(c_noise)
    c_cloud = np.real(np.fft.ifft2(c_spec * np.exp(-((freq * 22.0) ** 2)))).astype(np.float32)
    c_cloud = (c_cloud - c_cloud.min()) / (c_cloud.max() - c_cloud.min() + 1e-6)
    c_fine = np.clip(rng.normal(0.5, 0.08, (size, size)).astype(np.float32), 0.0, 1.0)

    # Subtle concrete panel seam lines + tire/wax streaks
    u = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)[None, :]
    seam = np.exp(-((u - 0.5) / 0.0025) ** 2)
    c_h = np.clip(0.55 + 0.25 * (c_cloud - 0.5) + 0.20 * (c_fine - 0.5) - 0.25 * seam, 0.0, 1.0)

    # Warm pale grey concrete matching ref02, ref04, ref06
    c_luma = 186.0 + (c_cloud - 0.5) * 28.0 + (c_fine - 0.5) * 14.0 - seam * 38.0
    c_rgb = np.stack([c_luma * 1.02, c_luma * 1.00, c_luma * 0.95], axis=-1)
    Image.fromarray(np.clip(c_rgb, 0, 255).astype(np.uint8), mode="RGB").save(os.path.join(out_dir, "concrete_albedo.png"))
    height_to_normal(c_h, strength=2.2).save(os.path.join(out_dir, "concrete_normal.png"))
    pack_hdrp_mask_map(np.zeros_like(c_h), np.clip(0.75 + 0.25 * c_h, 0.0, 1.0), np.full_like(c_h, 0.5), np.clip(0.58 + (1.0 - c_cloud) * 0.16, 0.0, 1.0)).save(os.path.join(out_dir, "concrete_hdrp_maskmap.png"))


def group_preview_color(gname: str) -> Tuple[int, int, int]:
    """Return realistic base RGB color per mesh group for software 3D preview renders."""
    gl = gname.lower()
    if "asphalt" in gl:
        return (90, 93, 98)
    if "grass" in gl:
        return (86, 134, 68)
    if "wheelie_bin_rubber" in gl:
        return (34, 36, 38)
    if "wheelie_bin_green" in gl:
        return (40, 88, 48)
    if "ivy" in gl or "hedge" in gl:
        return (50, 96, 44)
    if "brick_border" in gl:
        return (126, 86, 74)
    if "white_base" in gl:
        return (232, 230, 224)
    if "window_frame" in gl:
        return (56, 104, 62)
    if "window_glass" in gl:
        return (44, 54, 62)
    if "roof" in gl:
        return (168, 72, 48)
    if "konfetti_walls" in gl or "north_annex_walls" in gl:
        return (124, 56, 42)
    if "pavilion_walls" in gl:
        return (168, 128, 78)
    if "hedge" in gl:
        return (54, 102, 46)
    if "canopy" in gl:
        return (46, 86, 44)
    if "trunk" in gl:
        return (82, 62, 46)
    if "metal" in gl or "railing" in gl or "flatbar" in gl:
        return (142, 152, 162)
    # Populär precast concrete
    return (206, 202, 192)


def _clip_poly_near(
    poly: List[Tuple[float, float, float]], z_near: float = 0.35
) -> List[Tuple[float, float, float]]:
    """Sutherland-Hodgman clip of a 3D camera-space polygon against z >= z_near."""
    out: List[Tuple[float, float, float]] = []
    n = len(poly)
    for i in range(n):
        a = poly[i]
        b = poly[(i + 1) % n]
        a_in = a[2] >= z_near
        b_in = b[2] >= z_near
        if a_in:
            out.append(a)
        if a_in != b_in:
            t = (z_near - a[2]) / (b[2] - a[2])
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), z_near))
    return out


def render_software_3d_view(
    mesh: MeshBuilder,
    cam_pos: Tuple[float, float, float],
    look_at: Tuple[float, float, float],
    out_path: str,
    title: str,
    width: int = 1280,
    height: int = 720,
    fov_deg: float = 52.0,
) -> None:
    """Render a clean depth-sorted flat-shaded 3D perspective preview using pure numpy + Pillow."""
    img = Image.new("RGB", (width, height), (186, 202, 218))
    draw = ImageDraw.Draw(img)

    # Sky gradient
    for y in range(height // 2):
        t = y / (height * 0.5)
        c = (int(155 + 45 * t), int(175 + 35 * t), int(198 + 24 * t))
        draw.line([(0, y), (width, y)], fill=c)

    cam = np.array(cam_pos, dtype=np.float64)
    target = np.array(look_at, dtype=np.float64)
    fwd = target - cam
    fwd /= np.linalg.norm(fwd)
    # In Unity/glTF Y-up right-handed coordinates (+X East, +Z North):
    # Looking +Z (North), +X (East) is to screen-right -> cross(up, fwd) = (0,1,0)x(0,0,1) = (+1,0,0)
    right = np.cross(np.array([0.0, 1.0, 0.0]), fwd)
    right /= np.linalg.norm(right)
    up = np.cross(fwd, right)

    f = (height * 0.5) / math.tan(math.radians(fov_deg * 0.5))
    cx, cy = width * 0.5, height * 0.5

    light_dir = np.array([-0.42, 0.78, 0.46])
    light_dir /= np.linalg.norm(light_dir)

    pos = np.array(mesh.positions, dtype=np.float64)

    # Collect visible triangles split into ground layers (grass -> asphalt) and 3D objects
    # so huge ground polygons never painter-sort in front of low curbs or flatbars.
    ground_tris: List[Tuple[int, float, List[Tuple[float, float]], Tuple[int, int, int]]] = []
    obj_tris: List[Tuple[float, List[Tuple[float, float]], Tuple[int, int, int]]] = []

    for gname, start, count in mesh.groups:
        base_col = np.array(group_preview_color(gname), dtype=np.float64)
        gl = gname.lower()
        is_grass = "grass" in gl
        is_asphalt = "asphalt" in gl
        for i in range(start, start + count, 3):
            ia, ib, ic = mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]
            pa, pb, pc = pos[ia], pos[ib], pos[ic]

            # Near-plane clip / transform to camera space (clip against z=0.35 for large ground slabs)
            tri_cam = []
            for p in (pa, pb, pc):
                vr = p - cam
                tri_cam.append((float(np.dot(vr, right)), float(np.dot(vr, up)), float(np.dot(vr, fwd))))

            clipped = _clip_poly_near(tri_cam, z_near=0.35)
            if len(clipped) < 3:
                continue

            # Face normal & shading
            fn = np.cross(pb - pa, pc - pa)
            fn_len = float(np.linalg.norm(fn))
            if fn_len < 1e-8:
                continue
            fn /= fn_len
            view_dir = (pa + pb + pc) / 3.0 - cam
            if float(np.dot(fn, view_dir)) > 0.0:
                fn = -fn

            ndotl = max(0.0, float(np.dot(fn, light_dir)))
            shade = 0.48 + 0.52 * ndotl
            col = tuple(int(max(0, min(255, c * shade))) for c in base_col)

            pts_2d = [(cx + (vx / vz) * f, cy - (vy / vz) * f) for vx, vy, vz in clipped]
            xs = [p[0] for p in pts_2d]
            ys = [p[1] for p in pts_2d]
            if max(xs) < 0 or min(xs) > width or max(ys) < 0 or min(ys) > height:
                continue

            depth = sum(p[2] for p in clipped) / len(clipped)
            if is_grass:
                ground_tris.append((0, depth, pts_2d, col))
            elif is_asphalt:
                ground_tris.append((1, depth, pts_2d, col))
            else:
                obj_tris.append((depth, pts_2d, col))

    ground_tris.sort(key=lambda item: (item[0], -item[1]))
    for _, _, pts_2d, col in ground_tris:
        draw.polygon(pts_2d, fill=col)

    obj_tris.sort(key=lambda item: item[0], reverse=True)
    for _, pts_2d, col in obj_tris:
        draw.polygon(pts_2d, fill=col)

    # HUD title bar (omit when title is empty, e.g. for clean BMX Streets map thumbnail)
    if title:
        draw.rectangle([16, 14, 720, 44], fill=(20, 24, 30))
        draw.text((26, 23), title, fill=(235, 240, 245))
    img.convert("RGBA").save(out_path)


def render_blueprint(layout: Dict[str, Any], out_path: str) -> None:
    """Render top-down dimensioned blueprint aligned with aerial_google_maps.jpg (+Z = Up, +X = Right)."""
    w_img, h_img = 1200, 1280
    img = Image.new("RGB", (w_img, h_img), (22, 26, 32))
    draw = ImageDraw.Draw(img)

    scale = 31.0  # px per meter
    cx, cy = w_img * 0.48, h_img * 0.52

    def to_px(wx: float, wz: float) -> Tuple[float, float]:
        # +Z up (North), +X right (East) matching Google Maps aerial!
        return (cx + wx * scale, cy - wz * scale)

    # 2m grid
    for gx in range(-18, 22, 2):
        p0, p1 = to_px(gx, -18), to_px(gx, 20)
        draw.line([p0, p1], fill=(34, 40, 48), width=1)
    for gz in range(-18, 22, 2):
        p0, p1 = to_px(-18, gz), to_px(22, gz)
        draw.line([p0, p1], fill=(34, 40, 48), width=1)

    # Trapezoidal asphalt pad
    poly = [to_px(p[0], p[1]) for p in layout["pad_polygon_xz"]]
    draw.polygon(poly, fill=(64, 68, 76), outline=(210, 218, 226))

    def draw_rot_rect(ox: float, oz: float, rw: float, rl: float, rot_deg: float, fill: Tuple[int, int, int], label: str) -> None:
        corners = [(-rw * 0.5, -rl * 0.5), (rw * 0.5, -rl * 0.5), (rw * 0.5, rl * 0.5), (-rw * 0.5, rl * 0.5)]
        pts = []
        for lx, lz in corners:
            rx, rz = rotate_xz(lx, lz, rot_deg)
            pts.append(to_px(ox + rx, oz + rz))
        draw.polygon(pts, fill=fill, outline=(245, 245, 245))
        tx, ty = to_px(ox, oz)
        draw.text((tx - 44, ty - 6), label, fill=(255, 255, 255))

    # Jugendtreff Konfetti building on East
    kb = layout["scenery"]["konfetti_building"]
    draw_rot_rect(kb["x"], kb["z"], kb["width_x"], kb["length_z"], kb["rot_y_deg"], (148, 66, 48), "Jugendtreff Konfetti")

    # Obstacles
    nb = layout["north_rollin_bank"]
    nb_len = nb["lower_curve_len"] + nb["flat_slope_len"] + nb["upper_curve_len"] + nb["deck_depth"]
    draw_rot_rect(nb["x"], nb["z"] - 0.7, nb["width"], nb_len, nb["rot_y_deg"], (182, 168, 138), "North Roll-in Bank")

    sq = layout["south_quarter_pipe"]
    draw_rot_rect(sq["x"], sq["z"] + 0.5, sq["width"], 3.2, sq["rot_y_deg"], (120, 152, 182), "South Quarter Pipe")

    fb = layout["central_funbox"]
    draw_rot_rect(fb["x"] - 0.4, fb["z"], fb["deck_width_x"] + fb["west_hip_len"], fb["deck_length_z"] + fb["north_bank_len"] + fb["south_bank_len"], 0.0, (186, 154, 112), "Funbox + West Hip")
    draw_rot_rect(fb["x"] + fb["deck_width_x"] * 0.5 + 0.2, fb["z"], fb["hubba_width"], fb["deck_length_z"] + fb["north_bank_len"] + fb["south_bank_len"], 0.0, (215, 198, 175), "Hubba")
    draw_rot_rect(fb["x"] + fb["deck_width_x"] * 0.5 + 1.2, fb["z"] - 0.6, fb["stair_width"], 3.4, 0.0, (145, 145, 155), "Side Stairs")

    cb = layout["concrete_curb"]
    draw_rot_rect(cb["x"], cb["z"], cb["length"], cb["width"], cb["rot_y_deg"], (160, 165, 172), "Mannypad / Curb")

    fl = layout["square_flatbar"]
    draw_rot_rect(fl["x"], fl["z"], fl["length"], 0.35, fl["rot_y_deg"], (215, 86, 78), "Square Flatbar")

    sp = layout["spawn_point"]
    sx, sy = to_px(sp["x"], sp["z"])
    draw.ellipse([sx - 8, sy - 8, sx + 8, sy + 8], fill=(80, 235, 120), outline=(255, 255, 255), width=2)
    draw.text((sx + 12, sy - 6), "SPAWN", fill=(80, 235, 120))

    draw.text((24, 18), f"{layout['name']}", fill=(240, 245, 250))
    draw.text((24, 38), "Scale: 2m grid | +Z Up = North (Roll-in & Flatrail) | -Z Down = South (Quarter & Mannypad) | +X Right = East (Konfetti)", fill=(175, 185, 198))
    img.save(out_path)


def build_park_meshes(layout: Dict[str, Any], include_scenery: bool) -> Tuple[MeshBuilder, List[Dict[str, Any]]]:
    mesh = MeshBuilder("BockenemSkatepark" if include_scenery else "BockenemObstaclesOnly")
    splines: List[Dict[str, Any]] = []

    poly = [(float(p[0]), float(p[1])) for p in layout["pad_polygon_xz"]]
    add_polygon_slab(mesh, poly, top_y=0.0, thickness=float(layout["pad_thickness"]), group_name="asphalt_pad")

    build_north_populaer_bank(mesh, layout["north_rollin_bank"], splines)
    build_south_populaer_quarter(mesh, layout["south_quarter_pipe"], splines)
    build_central_populaer_funbox(mesh, layout["central_funbox"], splines)
    build_concrete_curb(mesh, layout["concrete_curb"], splines)
    build_square_flatbar(mesh, layout["square_flatbar"], splines)

    if include_scenery:
        build_surroundings(mesh, layout)

    return mesh, splines


def main() -> None:
    here = os.path.dirname(os.path.abspath(__file__))
    out_dir = os.path.join(here, "output")
    os.makedirs(out_dir, exist_ok=True)

    with open(os.path.join(here, "layout.json"), "r", encoding="utf-8") as f:
        layout = json.load(f)

    if not os.path.exists(os.path.join(out_dir, "textures", "bockenem_skybox.png")):
        generate_pbr_textures(out_dir, size=1024)
        import generate_textures
        generate_textures.generate_all_textures(out_dir, size=1024)

    full_mesh, splines = build_park_meshes(layout, include_scenery=True)
    obs_mesh, _ = build_park_meshes(layout, include_scenery=False)

    def build_group_materials(m: MeshBuilder) -> Dict[str, Tuple[Tuple[float, float, float, float], float, float]]:
        mats: Dict[str, Tuple[Tuple[float, float, float, float], float, float]] = {}
        for gname, _, _ in m.groups:
            r, g, b = group_preview_color(gname)
            gl = gname.lower()
            is_metal = ("metal" in gl) or ("railing" in gl) or ("flatbar" in gl)
            met = 0.78 if is_metal else 0.0
            rough = 0.36 if is_metal else (0.88 if "asphalt" in gl or "grass" in gl else 0.68)
            mats[gname] = ((r / 255.0, g / 255.0, b / 255.0, 1.0), met, rough)
        return mats

    full_mesh.export_obj(os.path.join(out_dir, "bockenem_skatepark.obj"))
    full_mesh.export_glb(os.path.join(out_dir, "bockenem_skatepark.glb"), group_materials=build_group_materials(full_mesh))

    obs_mesh.export_obj(os.path.join(out_dir, "bockenem_obstacles_only.obj"))
    obs_mesh.export_glb(os.path.join(out_dir, "bockenem_obstacles_only.glb"), group_materials=build_group_materials(obs_mesh))

    with open(os.path.join(out_dir, "grind_splines.json"), "w", encoding="utf-8") as f:
        json.dump({"spawn_point": layout["spawn_point"], "grind_splines": splines}, f, indent=2)

    render_blueprint(layout, os.path.join(out_dir, "bockenem_blueprint.png"))

    # Render perspective view matching ref04_overview_looking_north.jpg (standing South-West-Center looking North)
    render_software_3d_view(
        full_mesh,
        cam_pos=(-1.8, 1.45, -13.2),
        look_at=(1.4, 1.0, 2.0),
        out_path=os.path.join(out_dir, "preview_looking_north.png"),
        title="Bockenem 3D Preview - Looking North (compare with ref04_overview_looking_north.jpg)",
    )

    # Render elevated isometric overview from SW
    render_software_3d_view(
        full_mesh,
        cam_pos=(-16.5, 16.5, -19.5),
        look_at=(0.5, 0.5, 1.5),
        out_path=os.path.join(out_dir, "preview_isometric.png"),
        title="Bockenem 3D Preview - Elevated SW Isometric Overview",
    )

    # Render clean widescreen RGBA thumbnail matching BMX Streets map format (<MapName>.png alongside <MapName> bundle)
    render_software_3d_view(
        full_mesh,
        cam_pos=(-12.0, 4.2, -11.0),
        look_at=(0.2, 1.0, 2.0),
        out_path=os.path.join(out_dir, "Skatepark Bockenem.png"),
        title="",
        width=1920,
        height=1080,
    )

    print(
        f"[Bockenem 1:1] Full: {len(full_mesh.positions)} verts / {len(full_mesh.indices)//3} tris | "
        f"Obstacles-only: {len(obs_mesh.positions)} verts / {len(obs_mesh.indices)//3} tris | "
        f"{len(splines)} grind splines -> {out_dir}"
    )


if __name__ == "__main__":
    main()
