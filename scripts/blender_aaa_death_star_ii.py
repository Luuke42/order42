"""
Build a film-grade, multi-tier AAA Death Star II GLB in Blender 5.3.1
calibrated to Return of the Jedi ILM studio miniatures.

Canonical GLB frame (glTF Y-up via g2b):
- Radius R = 380.0 m centered at (0, 0, 0)
- Completed Imperial armor hemisphere on -X (west) with 3D surface sectors,
  3D recessed equatorial trench, and sculpted 3D concave Superlaser focusing dish
- Superlaser focusing dish aligned along DISH_AXIS = (0.00552, 0.42597, 0.90472)
  with ZERO idle emissive glow
- Unfinished +X (east) construction hemisphere featuring stepped blocky cavity walls,
  solid recessed inner core, 3D concentric latticework deck girders, radial trusses,
  and subtle orbital city / construction bay lights

Exports <repo>/public/assets/fotg/death_star_ii.glb
and optionally renders inspection previews to --preview-dir.
"""

import argparse
import math
import random
import sys
from pathlib import Path
from typing import List, Optional, Tuple

import bmesh
import bpy
from mathutils import Matrix, Vector

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_GLB = REPO_ROOT / "public" / "assets" / "fotg" / "death_star_ii.glb"

R_SPHERE = 380.0
R_INNER_HULL = 368.0
R_TRENCH_FLOOR = 371.0
R_CORE = 250.0

N_LON = 96
N_LAT = 64
DISH_ANG = math.radians(15.6)
DISH_COS = math.cos(DISH_ANG)
DISH_AXIS = Vector((0.00552, 0.42597, 0.90472)).normalized()
DISH_U = Vector((0.0, 1.0, 0.0)).cross(DISH_AXIS).normalized()
DISH_V = DISH_AXIS.cross(DISH_U).normalized()


def g2b(x: float, y: float, z: float) -> Vector:
    """Convert glTF Y-up coordinate (x, y, z) to Blender Z-up (x, -z, y)."""
    return Vector((float(x), float(-z), float(y)))


def b2g(v: Vector) -> Vector:
    """Convert Blender Z-up coordinate back to glTF Y-up."""
    return Vector((v.x, v.z, -v.y))


def unit_from_lat_lon(lat: float, lon: float) -> Vector:
    cl = math.cos(lat)
    return Vector((cl * math.sin(lon), math.sin(lat), cl * math.cos(lon)))


def dish_unit(rho: float, phi: float) -> Vector:
    sr = math.sin(rho)
    cr = math.cos(rho)
    return (DISH_AXIS * cr + (DISH_U * math.cos(phi) + DISH_V * math.sin(phi)) * sr).normalized()


def cell_hash(a: int, b: int) -> float:
    x = math.sin(a * 127.1 + b * 311.7) * 43758.5453123
    return x - math.floor(x)


def _make_face_outward(bm, vs, inside_hint_bl: Vector) -> None:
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
    if n.dot(cent - inside_hint_bl) < 0.0:
        clean.reverse()
    try:
        bm.faces.new(clean)
    except ValueError:
        pass


def add_prism_g(
    bm,
    bot_pts_g: List[Vector],
    top_pts_g: List[Vector],
    cap_bot: bool = True,
    cap_top: bool = True,
    sides: Tuple[bool, ...] = (True, True, True, True),
) -> None:
    n = len(bot_pts_g)
    pb = [g2b(p.x, p.y, p.z) for p in bot_pts_g]
    pt = [g2b(p.x, p.y, p.z) for p in top_pts_g]
    vb = [bm.verts.new(p) for p in pb]
    vt = [bm.verts.new(p) for p in pt]
    center = sum(pb + pt, Vector((0.0, 0.0, 0.0))) / (2 * n)
    for i in range(n):
        if not sides[i]:
            continue
        j = (i + 1) % n
        _make_face_outward(bm, [vb[i], vb[j], vt[j], vt[i]], center)
    if cap_bot:
        _make_face_outward(bm, list(vb), center)
    if cap_top:
        _make_face_outward(bm, list(vt), center)


def add_beam_g(bm, p0_g: Vector, p1_g: Vector, half_w: float, half_h: float) -> None:
    axis = p1_g - p0_g
    if axis.length < 1e-4:
        return
    fwd = axis.normalized()
    ref = Vector((0.0, 1.0, 0.0)) if abs(fwd.y) < 0.92 else Vector((1.0, 0.0, 0.0))
    right = fwd.cross(ref).normalized() * half_w
    up = right.normalized().cross(fwd).normalized() * half_h
    ring0 = [p0_g - right - up, p0_g + right - up, p0_g + right + up, p0_g - right + up]
    ring1 = [p1_g - right - up, p1_g + right - up, p1_g + right + up, p1_g - right + up]
    add_prism_g(bm, ring0, ring1)


def is_cavity_cell(i_lat: int, i_lon: int) -> bool:
    lat_min = -math.radians(86.0)
    lat_max = math.radians(86.0)
    lat_c = lat_min + ((i_lat + 0.5) / N_LAT) * (lat_max - lat_min)
    lon_c = -math.pi + ((i_lon + 0.5) / N_LON) * (2.0 * math.pi)
    u_c = unit_from_lat_lon(lat_c, lon_c)

    # Always keep superlaser dish & generous surrounding armor ring intact
    if u_c.dot(DISH_AXIS) > 0.89:
        return False

    # Blocky quantized coordinates (2x2 sector groups -> Return of the Jedi staircase silhouette)
    b_lat = i_lat // 2
    b_lon = i_lon // 2
    lat_b = lat_min + ((b_lat * 2 + 1.0) / N_LAT) * (lat_max - lat_min)
    lon_b = -math.pi + ((b_lon * 2 + 1.0) / N_LON) * (2.0 * math.pi)
    u_b = unit_from_lat_lon(lat_b, lon_b)
    h = cell_hash(b_lat, b_lon)

    main_cav = u_b.x > (0.16 + (h - 0.5) * 0.24 - max(0.0, u_b.y) * 0.12) and (-0.64 < u_b.y < 0.78)
    lower_cav = u_b.x > (0.34 + (h - 0.5) * 0.22) and (-0.84 < u_b.y <= -0.08)
    jagged_notch = u_b.x > 0.04 and abs(u_b.y) < 0.44 and h > 0.78
    return main_cav or lower_cav or jagged_notch


def make_mat(
    name: str,
    col: Tuple[float, float, float],
    metallic: float = 0.34,
    roughness: float = 0.50,
    emissive: Optional[Tuple[float, float, float]] = None,
    emissive_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*col, 1.0)
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if emissive is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emissive, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def build_death_star_ii(preview_dir: Optional[Path]) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)

    mats = {
        "armor": make_mat("DS2_Armor", (0.72, 0.76, 0.81), 0.28, 0.50),
        "dark": make_mat("DS2_ArmorDark", (0.44, 0.48, 0.54), 0.36, 0.54),
        "city": make_mat("DS2_SurfaceCity", (0.58, 0.62, 0.68), 0.30, 0.52),
        "dish": make_mat("DS2_Dish", (0.52, 0.56, 0.62), 0.34, 0.48),
        "trench": make_mat("DS2_Trench", (0.24, 0.27, 0.32), 0.40, 0.58),
        "skeleton": make_mat("DS2_Skeleton", (0.42, 0.46, 0.52), 0.42, 0.50),
        "core": make_mat("DS2_InnerCore", (0.10, 0.12, 0.16), 0.28, 0.76),
        "cool": make_mat("DS2_LightsCool", (0.78, 0.90, 1.0), 0.0, 0.2, (0.76, 0.90, 1.0), 1.6),
        "warm": make_mat("DS2_LightsWarm", (1.0, 0.80, 0.48), 0.0, 0.2, (1.0, 0.76, 0.44), 1.4),
    }
    bms = {k: bmesh.new() for k in mats}

    lat_min = -math.radians(86.0)
    lat_max = math.radians(86.0)
    trench_half_ang = math.radians(2.4)

    def grid_unit(i_lat: int, i_lon: int) -> Vector:
        la = lat_min + (i_lat / N_LAT) * (lat_max - lat_min)
        lo = -math.pi + ((i_lon % N_LON) / N_LON) * (2.0 * math.pi)
        return unit_from_lat_lon(la, lo)

    cav_map = [[is_cavity_cell(il, io) for io in range(N_LON)] for il in range(N_LAT)]

    # Mark dish cutout zone separately if center OR any corner sits inside dish rim so zero armor corners poke into bowl
    dish_cut_cos = math.cos(DISH_ANG * 1.03)
    dish_map = [[False for _ in range(N_LON)] for _ in range(N_LAT)]
    for il in range(N_LAT):
        la_c = lat_min + ((il + 0.5) / N_LAT) * (lat_max - lat_min)
        for io in range(N_LON):
            lo_c = -math.pi + ((io + 0.5) / N_LON) * (2.0 * math.pi)
            pts_u = [
                unit_from_lat_lon(la_c, lo_c),
                grid_unit(il, io),
                grid_unit(il, io + 1),
                grid_unit(il + 1, io + 1),
                grid_unit(il + 1, io),
            ]
            if any(u.dot(DISH_AXIS) >= dish_cut_cos for u in pts_u):
                dish_map[il][io] = True

    rnd = random.Random(19830525)

    # =========================================================================
    # 1. COMPLETED IMPERIAL ARMOR SHELL + 3D SECTOR BLOCKS + EQUATORIAL TRENCH
    # =========================================================================
    for il in range(N_LAT):
        la0 = lat_min + (il / N_LAT) * (lat_max - lat_min)
        la1 = lat_min + ((il + 1) / N_LAT) * (lat_max - lat_min)
        la_c = 0.5 * (la0 + la1)
        in_trench = abs(la_c) < trench_half_ang
        r_out = R_TRENCH_FLOOR if in_trench else R_SPHERE

        for io in range(N_LON):
            if cav_map[il][io] or dish_map[il][io]:
                continue

            u00 = grid_unit(il, io)
            u10 = grid_unit(il, io + 1)
            u11 = grid_unit(il + 1, io + 1)
            u01 = grid_unit(il + 1, io)
            ring_u = [u00, u10, u11, u01]

            # Emit boundary walls wherever a completed tile borders cavity or trench step
            n_cav_s = (il == 0) or cav_map[il - 1][io] or dish_map[il - 1][io]
            n_cav_n = (il == N_LAT - 1) or cav_map[il + 1][io] or dish_map[il + 1][io]
            n_cav_w = cav_map[il][(io - 1) % N_LON] or dish_map[il][(io - 1) % N_LON]
            n_cav_e = cav_map[il][(io + 1) % N_LON] or dish_map[il][(io + 1) % N_LON]

            # Also keep trench canyon lip walls when stepping between outer armor and trench floor
            t_edge_s = (not in_trench) and (il > 0) and (abs(lat_min + ((il - 0.5) / N_LAT) * (lat_max - lat_min)) < trench_half_ang)
            t_edge_n = (not in_trench) and (il < N_LAT - 1) and (abs(lat_min + ((il + 1.5) / N_LAT) * (lat_max - lat_min)) < trench_half_ang)

            bot_pts = [u * R_INNER_HULL for u in ring_u]
            top_pts = [u * r_out for u in ring_u]

            if in_trench:
                add_prism_g(
                    bms["trench"],
                    bot_pts,
                    top_pts,
                    cap_bot=True,
                    cap_top=True,
                    sides=(n_cav_s, n_cav_e, n_cav_n, n_cav_w),
                )
                if io % 3 == 0:
                    uc = (u00 + u10 + u11 + u01).normalized()
                    c_bot = [((u * 0.65 + uc * 0.35).normalized()) * (R_TRENCH_FLOOR - 0.5) for u in ring_u]
                    c_top = [((u * 0.65 + uc * 0.35).normalized()) * (R_SPHERE - 2.2) for u in ring_u]
                    add_prism_g(bms["dark"], c_bot, c_top, cap_bot=False, cap_top=True)
            else:
                add_prism_g(
                    bms["armor"],
                    bot_pts,
                    top_pts,
                    cap_bot=True,
                    cap_top=True,
                    sides=(n_cav_s or t_edge_s, n_cav_e, n_cav_n or t_edge_n, n_cav_w),
                )

                # Extrude crisp 3D surface armor plates & sector buildings safely outside dish collar
                uc = (u00 + u10 + u11 + u01).normalized()
                if uc.dot(DISH_AXIS) < math.cos(DISH_ANG * 1.24):
                    roll = cell_hash(il + 19, io + 41)
                    if roll < 0.42:
                        h_blk = 2.0 + cell_hash(il * 3, io * 5) * 3.2
                        inset = 0.06
                        sub_u = [(u * (1.0 - inset) + uc * inset).normalized() for u in ring_u]
                        key_blk = "dark" if roll < 0.14 else ("city" if roll < 0.32 else "armor")
                        add_prism_g(
                            bms[key_blk],
                            [u * (r_out - 0.4) for u in sub_u],
                            [u * (r_out + h_blk) for u in sub_u],
                            cap_bot=False,
                            cap_top=True,
                        )
                        # Clustered subtle orbital viewport micro-patches (strictly non-measles)
                        if key_blk == "city" and rnd.random() < 0.14:
                            w_mid = (sub_u[0] + sub_u[1]).normalized()
                            right_dir = (sub_u[1] - sub_u[0]).normalized()
                            p_a = w_mid * (r_out + h_blk * 0.45) - right_dir * 2.4
                            p_b = w_mid * (r_out + h_blk * 0.45) + right_dir * 2.4
                            add_beam_g(bms["cool"], p_a, p_b, half_w=0.45, half_h=0.35)

            # Deep recessed construction cutaway bulkhead wall on cavity border
            if n_cav_e or n_cav_w or n_cav_n or n_cav_s:
                pass

    # North & South polar armor caps so sphere ends are 100% closed
    for sign_p, lat_edge in ((1.0, lat_max), (-1.0, lat_min)):
        pole_u = Vector((0.0, sign_p, 0.0))
        for io in range(N_LON):
            lo0 = -math.pi + (io / N_LON) * (2.0 * math.pi)
            lo1 = -math.pi + ((io + 1) / N_LON) * (2.0 * math.pi)
            u0 = unit_from_lat_lon(lat_edge, lo0)
            u1 = unit_from_lat_lon(lat_edge, lo1)
            bot = [pole_u * R_INNER_HULL, u0 * R_INNER_HULL, u1 * R_INNER_HULL]
            top = [pole_u * R_SPHERE, u0 * R_SPHERE, u1 * R_SPHERE]
            vb = [bms["armor"].verts.new(g2b(p.x, p.y, p.z)) for p in bot]
            vt = [bms["armor"].verts.new(g2b(p.x, p.y, p.z)) for p in top]
            ctr = g2b(0.0, sign_p * (R_INNER_HULL + R_SPHERE) * 0.5, 0.0)
            _make_face_outward(bms["armor"], vt, ctr)
            _make_face_outward(bms["armor"], vb, ctr)
            _make_face_outward(bms["armor"], [vb[1], vb[2], vt[2], vt[1]], ctr)

    # =========================================================================
    # 2. TRUE 3D CARVED CONCAVE SUPERLASER FOCUSING DISH (ZERO IDLE GLOW!)
    # =========================================================================
    n_dish_rad = 48
    n_dish_rings = 8
    max_depth = 32.0

    # Stepped carved parabolic rings from outer rim (r0 = DISH_ANG) inward to focal core (0.015 rad)
    for ri in range(n_dish_rings):
        f0 = ri / n_dish_rings
        f1 = (ri + 1) / n_dish_rings
        rho0 = DISH_ANG * (1.0 - f0 * 0.90)
        rho1 = DISH_ANG * (1.0 - f1 * 0.90)
        d0 = max_depth * (1.0 - (1.0 - f0) ** 1.75)
        d1 = max_depth * (1.0 - (1.0 - f1) ** 1.75)
        r0_d = R_SPHERE - d0
        r1_d = R_SPHERE - d1
        mat_key = "dark" if ri % 3 == 1 else "dish"
        for ai in range(n_dish_rad):
            a0 = (ai / n_dish_rad) * (2.0 * math.pi)
            a1 = ((ai + 1) / n_dish_rad) * (2.0 * math.pi)
            u00 = dish_unit(rho0, a0)
            u10 = dish_unit(rho0, a1)
            u11 = dish_unit(rho1, a1)
            u01 = dish_unit(rho1, a0)
            p_top = [u00 * r0_d, u10 * r0_d, u11 * r1_d, u01 * r1_d]
            p_bot = [u00 * (r0_d - 9.0), u10 * (r0_d - 9.0), u11 * (r1_d - 9.0), u01 * (r1_d - 9.0)]
            add_prism_g(bms[mat_key], p_bot, p_top, cap_bot=True, cap_top=True)

    # Raised beveled outer dish rim collar ring + wide sealing apron bridging cleanly onto sphere armor
    rho_rim_in = DISH_ANG * 0.96
    rho_rim_out = DISH_ANG * 1.22
    for ai in range(n_dish_rad):
        a0 = (ai / n_dish_rad) * (2.0 * math.pi)
        a1 = ((ai + 1) / n_dish_rad) * (2.0 * math.pi)
        u_i0 = dish_unit(rho_rim_in, a0)
        u_i1 = dish_unit(rho_rim_in, a1)
        u_o0 = dish_unit(rho_rim_out, a0)
        u_o1 = dish_unit(rho_rim_out, a1)
        add_prism_g(
            bms["dark"],
            [u_o0 * (R_SPHERE - 12.0), u_o1 * (R_SPHERE - 12.0), u_i1 * (R_SPHERE - 12.0), u_i0 * (R_SPHERE - 12.0)],
            [u_o0 * (R_SPHERE + 2.4), u_o1 * (R_SPHERE + 2.4), u_i1 * (R_SPHERE + 2.4), u_i0 * (R_SPHERE + 2.4)],
        )

    # 8 raised radial structural spoke ribs + 8 outer perimeter tributary emitter housings (NO green glow!)
    for k in range(8):
        phi = (k / 8.0) * (2.0 * math.pi)
        u_out = dish_unit(DISH_ANG * 0.96, phi)
        u_in = dish_unit(DISH_ANG * 0.14, phi)
        p_out = u_out * (R_SPHERE - 1.5)
        p_in = u_in * (R_SPHERE - max_depth * 0.88)
        add_beam_g(bms["dark"], p_out, p_in, half_w=2.1, half_h=2.2)

        # Perimeter emitter housing block at rim
        em_p0 = u_out * (R_SPHERE - 4.0)
        em_p1 = u_out * (R_SPHERE + 5.0)
        add_beam_g(bms["trench"], em_p0, em_p1, half_w=3.8, half_h=3.8)

    # Central apex focusing lens hub spire inside deep dish bowl
    apex_base = DISH_AXIS * (R_SPHERE - max_depth - 2.0)
    apex_tip = DISH_AXIS * (R_SPHERE - max_depth + 14.0)
    add_beam_g(bms["trench"], apex_base, apex_tip, half_w=7.5, half_h=7.5)
    add_beam_g(bms["dark"], apex_base + DISH_AXIS * 3.0, apex_tip + DISH_AXIS * 6.0, half_w=3.4, half_h=3.4)

    # =========================================================================
    # 3. TRUE 3D EXPOSED INTERNAL SKELETAL GIRDER LATTICEWORK INSIDE CAVITY
    # =========================================================================
    # Solid dark inner reactor core sphere (r = R_CORE = 250 m) + stepped mechanical superstructure core blocks
    bm_core = bms["core"]
    bmesh.ops.create_uvsphere(bm_core, u_segments=32, v_segments=20, radius=R_CORE)
    for il in range(6, N_LAT - 6, 6):
        la_c = lat_min + ((il + 0.5) / N_LAT) * (lat_max - lat_min)
        for io in range(0, N_LON, 4):
            if not cav_map[il][io]:
                continue
            lo0 = -math.pi + (io / N_LON) * (2.0 * math.pi)
            lo1 = -math.pi + ((io + 3) / N_LON) * (2.0 * math.pi)
            la0 = la_c - math.radians(3.2)
            la1 = la_c + math.radians(3.2)
            ring_c = [
                unit_from_lat_lon(la0, lo0),
                unit_from_lat_lon(la0, lo1),
                unit_from_lat_lon(la1, lo1),
                unit_from_lat_lon(la1, lo0),
            ]
            r_blk = R_CORE + 12.0 + cell_hash(il, io + 3) * 26.0
            add_prism_g(bms["trench"], [u * (R_CORE - 2.0) for u in ring_c], [u * r_blk for u in ring_c])

    # 14 Horizontal Latitude Girder Deck Rings across 4 concentric radial depth tiers inside cavity!
    r_tiers = [278.0, 310.0, 342.0, 368.0]
    for il in range(3, N_LAT - 3, 4):
        la_c = lat_min + ((il + 0.5) / N_LAT) * (lat_max - lat_min)
        for io in range(N_LON):
            if not cav_map[il][io]:
                continue
            lo0 = -math.pi + (io / N_LON) * (2.0 * math.pi)
            lo1 = -math.pi + ((io + 1) / N_LON) * (2.0 * math.pi)
            u0 = unit_from_lat_lon(la_c, lo0)
            u1 = unit_from_lat_lon(la_c, lo1)
            for rt_idx, r_t in enumerate(r_tiers):
                # Skip a few outer beams deterministically so the construction lattice looks partially built
                if rt_idx >= 2 and cell_hash(il + rt_idx, io) > 0.72:
                    continue
                add_beam_g(bms["skeleton"], u0 * r_t, u1 * r_t, half_w=1.8, half_h=2.0)

    # 18 Radial & Meridional Structural Girder Trusses + Cross-Ties
    for io in range(0, N_LON, 4):
        lo_c = -math.pi + ((io + 0.5) / N_LON) * (2.0 * math.pi)
        for il in range(3, N_LAT - 4, 2):
            if not cav_map[il][io]:
                continue
            la0 = lat_min + (il / N_LAT) * (lat_max - lat_min)
            la1 = lat_min + ((il + 2) / N_LAT) * (lat_max - lat_min)
            u0 = unit_from_lat_lon(la0, lo_c)
            u1 = unit_from_lat_lon(la1, lo_c)
            for rt_idx in (0, 1, 2):
                if rt_idx == 2 and cell_hash(il, io + 7) > 0.65:
                    continue
                r_t = r_tiers[rt_idx]
                add_beam_g(bms["skeleton"], u0 * r_t, u1 * r_t, half_w=1.6, half_h=1.6)

            # Radial tie-beam spanning from inner core outward toward unfinished skin
            if il % 6 == 3 and io % 8 == 0:
                u_c = unit_from_lat_lon(0.5 * (la0 + la1), lo_c)
                r_end = 368.0 if cell_hash(il + 5, io) < 0.6 else 390.0
                add_beam_g(bms["skeleton"], u_c * R_CORE, u_c * r_end, half_w=2.1, half_h=2.1)
                if cell_hash(il, io + 17) < 0.45:
                    r_wl = rnd.uniform(285.0, 342.0)
                    add_beam_g(
                        bms["warm"],
                        u_c * r_wl - Vector((0.8, 0.0, 0.0)),
                        u_c * r_wl + Vector((0.8, 0.0, 0.0)),
                        half_w=0.9,
                        half_h=0.9,
                    )

    # =========================================================================
    # Triangulate, Build Mesh Objects, Export GLB & Render Inspection Shots
    # =========================================================================
    key_names = {
        "armor": "DS2_Armor",
        "dark": "DS2_ArmorDark",
        "city": "DS2_SurfaceCity",
        "dish": "DS2_Dish",
        "trench": "DS2_Trench",
        "skeleton": "DS2_Skeleton",
        "core": "DS2_InnerCore",
        "cool": "DS2_LightsCool",
        "warm": "DS2_LightsWarm",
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
            p.use_smooth = (k == "core")
        obj = bpy.data.objects.new(key_names[k], me)
        bpy.context.scene.collection.objects.link(obj)
        objs.append(obj)
        total_tris += len(me.polygons)
        print(f"PART {key_names[k]:20s}: verts={len(me.vertices):6d} tris={len(me.polygons):6d}")

    print(f"TOTAL DS2 TRIS = {total_tris}")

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

    if preview_dir is None:
        return

    preview_dir.mkdir(parents=True, exist_ok=True)
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x = 960
    sc.render.resolution_y = 720
    sc.render.image_settings.file_format = "PNG"

    w = bpy.data.worlds.new("Space")
    sc.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.015, 0.020, 0.032, 1.0)
        bg.inputs[1].default_value = 0.80

    for nm, rot, en in [("Key", (0.55, 0.35, 0.7), 3.0), ("Fill", (-0.6, -0.4, -2.0), 1.1)]:
        ld = bpy.data.lights.new(nm, type="SUN")
        ld.energy = en
        lo = bpy.data.objects.new(nm, ld)
        lo.rotation_euler = rot
        sc.collection.objects.link(lo)

    cd = bpy.data.cameras.new("Cam")
    cd.lens = 42.0
    cd.clip_start = 1.0
    cd.clip_end = 5000.0
    cam = bpy.data.objects.new("Cam", cd)
    sc.collection.objects.link(cam)
    sc.camera = cam

    shots = [
        ("ds2_aaa_front.png", (380.0, 260.0, 1080.0), (0.0, 0.0, 0.0)),
        ("ds2_aaa_dish.png", (-180.0, 320.0, 620.0), (0.0, 150.0, 330.0)),
        ("ds2_aaa_cavity.png", (880.0, 160.0, 380.0), (140.0, 0.0, 0.0)),
    ]
    for fname, pos_g, tgt_g in shots:
        cam.location = g2b(*pos_g)
        direction = g2b(*tgt_g) - cam.location
        cam.rotation_mode = "QUATERNION"
        cam.rotation_quaternion = direction.to_track_quat("-Z", "Y")
        sc.render.filepath = str(preview_dir / fname)
        bpy.ops.render.render(write_still=True)


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Build AAA Death Star II GLB")
    parser.add_argument("--preview-dir", default="", help="Optional directory for preview PNGs")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    prev = Path(args.preview_dir) if args.preview_dir else None
    build_death_star_ii(prev)
