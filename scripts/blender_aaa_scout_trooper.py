"""
Build a clean, 100% watertight, hard-surface AAA Imperial Scout Trooper (Biker Scout) in Blender 5.3.1.
- Exact normalized pose: soles at Z=0, helmet crown at Z=1.83m, facing -Y_bl (+Z_gltf).
- Clean symmetric A-pose tailored for AutoRigController / buildAutoRiggedTemplate:
  clear armpit gap between chest and angled upper arms, clear thigh gap, thumbs forward (-Y).
- Exports public/assets/campaign/scout_trooper.glb
  and renders a full-height Front-3/4 + Rear-3/4 verification sheet.
"""

import math
import os
import tempfile
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_GLB = os.path.join(REPO, 'public', 'assets', 'campaign', 'scout_trooper.glb')
RENDER_OUT = os.path.join(tempfile.gettempdir(), 'scout_trooper_aaa_check.png')


def make_mat(name, base_color, metallic=0.06, roughness=0.30, bump_scale=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = (*base_color, 1.0)
        bsdf.inputs['Metallic'].default_value = metallic
        bsdf.inputs['Roughness'].default_value = roughness
        if bump_scale > 0.0:
            tex = nt.nodes.new('ShaderNodeTexNoise')
            tex.inputs['Scale'].default_value = 42.0
            tex.inputs['Detail'].default_value = 6.0
            bump = nt.nodes.new('ShaderNodeBump')
            bump.inputs['Strength'].default_value = bump_scale
            bump.inputs['Distance'].default_value = 0.003
            nt.links.new(tex.outputs['Fac'], bump.inputs['Height'])
            nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def create_obj_from_bm(name, bm, mat, smooth=True, bevel_width=0.0, subsurf_lvl=0):
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new(name + '_Mesh')
    me.materials.append(mat)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    if bevel_width > 0.0:
        bev = obj.modifiers.new('Bevel', 'BEVEL')
        bev.width = bevel_width
        bev.segments = 2
        bev.limit_method = 'ANGLE'
        bev.angle_limit = math.radians(34.0)
    if subsurf_lvl > 0:
        sub = obj.modifiers.new('Subsurf', 'SUBSURF')
        sub.levels = subsurf_lvl
        sub.render_levels = subsurf_lvl
    return obj


def super_xy(a, rx, ry, power=2.0):
    ca, sa = math.cos(a), math.sin(a)
    if abs(power - 2.0) < 1e-4:
        return ca * rx, sa * ry
    e = 2.0 / power
    sx = (1.0 if ca >= 0.0 else -1.0) * (abs(ca) ** e) * rx
    sy = (1.0 if sa >= 0.0 else -1.0) * (abs(sa) ** e) * ry
    return sx, sy


def add_loft(bm, rings, segs=26, power=2.0, cap_bottom=True, cap_top=True):
    """Watertight lofted superellipse shell across [(cx, cy, cz, rx, ry, rot_x), ...]."""
    ring_verts = []
    for cx, cy, cz, rx, ry, rot_x in rings:
        rm = Matrix.Rotation(rot_x, 3, 'X')
        vs = []
        for i in range(segs):
            a = (i / segs) * math.pi * 2.0
            sx, sy = super_xy(a, rx, ry, power)
            p_local = rm @ Vector((sx, sy, 0.0))
            vs.append(bm.verts.new((cx + p_local.x, cy + p_local.y, cz + p_local.z)))
        ring_verts.append(vs)

    for ri in range(len(ring_verts) - 1):
        r0, r1 = ring_verts[ri], ring_verts[ri + 1]
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    if cap_bottom and ring_verts:
        cx, cy, cz, _, _, _ = rings[0]
        vc = bm.verts.new((cx, cy, cz - 0.004))
        r0 = ring_verts[0]
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((vc, r0[j], r0[i]))

    if cap_top and ring_verts:
        cx, cy, cz, _, _, _ = rings[-1]
        vc = bm.verts.new((cx, cy, cz + 0.004))
        rt = ring_verts[-1]
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((vc, rt[i], rt[j]))


def add_limb_capsule(bm, p0, p1, r0, r1, rings=6, segs=18, pad=0.0):
    """Watertight tapered capsule along p0 -> p1 with optional radial armor thickness offset."""
    v0, v1 = Vector(p0), Vector(p1)
    d = v1 - v0
    if d.length < 1e-5:
        return
    q = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
    ring_vs = []
    for k in range(rings + 1):
        t = k / rings
        r = r0 + (r1 - r0) * t + pad
        c = v0.lerp(v1, t)
        row = []
        for i in range(segs):
            a = (i / segs) * math.pi * 2.0
            off = q @ Vector((math.cos(a) * r, math.sin(a) * r, 0.0))
            row.append(bm.verts.new(c + off))
        ring_vs.append(row)
    for k in range(rings):
        ra, rb = ring_vs[k], ring_vs[k + 1]
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((ra[i], ra[j], rb[j], rb[i]))
    ra0, ran = ring_vs[0], ring_vs[-1]
    c0 = bm.verts.new(v0 - d.normalized() * ((r0 + pad) * 0.35))
    c1 = bm.verts.new(v1 + d.normalized() * ((r1 + pad) * 0.35))
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((c0, ra0[j], ra0[i]))
        bm.faces.new((c1, ran[i], ran[j]))


def add_curved_visor_arc(bm, center, r_x, r_y, z0, z1, ang_half, thickness=0.022, segs=14):
    """Watertight curved horseshoe visor/brow arc facing -Y (-PI/2)."""
    rings = []
    for z in (z0, z1):
        outer = []
        inner = []
        for i in range(segs + 1):
            a = -math.pi * 0.5 - ang_half + (2.0 * ang_half) * (i / segs)
            ca, sa = math.cos(a), math.sin(a)
            outer.append(bm.verts.new((center[0] + ca * r_x, center[1] + sa * r_y, z)))
            inner.append(bm.verts.new((center[0] + ca * max(0.01, r_x - thickness), center[1] + sa * max(0.01, r_y - thickness), z)))
        rings.append((outer, inner))
    o0, i0 = rings[0]
    o1, i1 = rings[1]
    for k in range(segs):
        bm.faces.new((o0[k], o0[k + 1], o1[k + 1], o1[k])) # outer
        bm.faces.new((i0[k + 1], i0[k], i1[k], i1[k + 1])) # inner
        bm.faces.new((o1[k], o1[k + 1], i1[k + 1], i1[k])) # top
        bm.faces.new((i0[k], i0[k + 1], o0[k + 1], o0[k])) # bottom
    # End caps
    bm.faces.new((i0[0], o0[0], o1[0], i1[0]))
    bm.faces.new((o0[segs], i0[segs], i1[segs], o1[segs]))


def add_box(bm, center, size, euler=(0.0, 0.0, 0.0), bevel=0.0):
    m = Matrix.Translation(center) @ Euler(euler, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    if bevel > 0.0:
        edges = list({e for v in res['verts'] for e in v.link_edges})
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)


def add_cyl(bm, center, r1, r2, depth, segs=18, euler=(0.0, 0.0, 0.0)):
    m = Matrix.Translation(center) @ Euler(euler, 'XYZ').to_matrix().to_4x4()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth, matrix=m)


def build_scout_trooper():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    mat_white = make_mat('scout_armor_white', (0.89, 0.90, 0.92), metallic=0.06, roughness=0.22, bump_scale=0.03)
    mat_undersuit = make_mat('scout_undersuit', (0.045, 0.048, 0.056), metallic=0.04, roughness=0.80, bump_scale=0.08)
    mat_visor = make_mat('scout_visor_black', (0.012, 0.016, 0.022), metallic=0.30, roughness=0.05)
    mat_metal = make_mat('scout_gunmetal', (0.16, 0.18, 0.21), metallic=0.78, roughness=0.36)
    mat_boot_dust = make_mat('scout_boot_dust', (0.64, 0.61, 0.56), metallic=0.04, roughness=0.60, bump_scale=0.06)

    objs = []

    # ------------------------------------------------------------------
    # 1. Undersuit Flightsuit Body (clean matte charcoal-black, A-pose)
    # ------------------------------------------------------------------
    bm_suit = bmesh.new()
    # Narrow sculpted torso + waist valley (|x| <= 0.155 at chest, 0.125 at waist)
    add_loft(bm_suit, [
        (0.0, 0.00, 0.84, 0.145, 0.105, 0.0),
        (0.0, -0.005, 0.98, 0.126, 0.094, 0.0),
        (0.0, -0.010, 1.15, 0.140, 0.102, 0.0),
        (0.0, -0.012, 1.36, 0.158, 0.112, 0.0),
        (0.0, 0.00, 1.48, 0.132, 0.092, 0.0),
        (0.0, 0.00, 1.56, 0.066, 0.063, 0.0),
        (0.0, 0.00, 1.63, 0.058, 0.058, 0.0),
    ], power=2.3)
    for nz in (1.515, 1.540, 1.565):
        add_cyl(bm_suit, (0.0, 0.0, nz), 0.070, 0.070, 0.013, segs=18)

    # Symmetric A-pose Arms (clear armpit gap; elbows ~28 deg; thumbs forward -Y)
    arm_sh_x = 0.215
    arm_el_x = 0.325
    arm_wr_x = 0.415
    for s in (-1.0, 1.0):
        sh = (s * arm_sh_x, 0.00, 1.41)
        el = (s * arm_el_x, -0.012, 1.16)
        wr = (s * arm_wr_x, -0.055, 0.925)
        add_limb_capsule(bm_suit, sh, el, 0.058, 0.048, rings=5, segs=16)
        add_limb_capsule(bm_suit, el, wr, 0.046, 0.038, rings=5, segs=16)
        # Armored gloved hands
        add_box(bm_suit, (s * 0.432, -0.068, 0.875), (0.046, 0.076, 0.088), euler=(0.16, s * -0.28, 0.0), bevel=0.010)
        add_limb_capsule(bm_suit, (s * 0.418, -0.095, 0.89), (s * 0.415, -0.132, 0.845), 0.014, 0.011, rings=3, segs=10)

    # Separated Sculpted Legs with quilted thigh ribs
    for s in (-1.0, 1.0):
        hip = (s * 0.115, 0.00, 0.86)
        knee = (s * 0.125, -0.012, 0.49)
        ank = (s * 0.132, 0.008, 0.10)
        add_limb_capsule(bm_suit, hip, knee, 0.084, 0.065, rings=6, segs=18)
        add_limb_capsule(bm_suit, knee, ank, 0.060, 0.048, rings=5, segs=16)
        for rz in (0.76, 0.70, 0.64, 0.58):
            r_band = 0.085 - (0.76 - rz) * 0.045
            add_cyl(bm_suit, (s * 0.118, -0.005, rz), r_band, r_band, 0.014, segs=18)

    objs.append(create_obj_from_bm('ScoutUndersuit', bm_suit, mat_undersuit, smooth=True))

    # ------------------------------------------------------------------
    # 2. Hard-Surface Curved Imperial Scout Trooper White Plastoid Armor
    # ------------------------------------------------------------------
    bm_arm = bmesh.new()

    # Contoured Torso Cuirass (crisp beveled chest & backplate)
    add_loft(bm_arm, [
        (0.0, -0.012, 1.135, 0.156, 0.114, 0.0),
        (0.0, -0.018, 1.245, 0.174, 0.132, 0.0),
        (0.0, -0.022, 1.375, 0.184, 0.140, 0.0),
        (0.0, -0.014, 1.465, 0.158, 0.115, 0.0),
        (0.0, -0.002, 1.500, 0.095, 0.086, 0.0),
    ], power=2.8)
    # Crisp beveled breastplate chest ridge & lower abdominal plate
    add_box(bm_arm, (0.0, -0.136, 1.350), (0.19, 0.044, 0.195), euler=(-0.08, 0.0, 0.0), bevel=0.006)
    add_box(bm_arm, (0.0, -0.128, 1.200), (0.165, 0.036, 0.095), euler=(0.06, 0.0, 0.0), bevel=0.005)
    for s in (-1.0, 1.0):
        add_box(bm_arm, (s * 0.110, 0.0, 1.488), (0.062, 0.15, 0.032), euler=(0.0, s * 0.22, 0.0), bevel=0.005)

    # Compact Hard-Surface Scout Dorsal Backpack
    add_box(bm_arm, (0.0, 0.155, 1.305), (0.195, 0.088, 0.275), euler=(0.04, 0.0, 0.0), bevel=0.007)
    add_box(bm_arm, (0.0, 0.190, 1.398), (0.170, 0.048, 0.072), euler=(-0.15, 0.0, 0.0), bevel=0.006)
    for s in (-1.0, 1.0):
        add_cyl(bm_arm, (s * 0.090, 0.166, 1.30), 0.032, 0.032, 0.25, segs=16)

    # 6 Crisp Rectangular Beveled Utility Belt Pouches
    for ang_deg in (38, 82, 132, -38, -82, -132):
        ang = math.radians(ang_deg)
        px = math.sin(ang) * 0.165
        py = -math.cos(ang) * 0.128 - 0.008
        add_box(bm_arm, (px, py, 0.992), (0.064, 0.044, 0.086), euler=(0.0, 0.0, ang), bevel=0.005)

    # Contoured Hard-Surface Pelvic Codpiece & Rear Seat Armor
    add_box(bm_arm, (0.0, -0.092, 0.875), (0.135, 0.078, 0.145), euler=(0.16, 0.0, 0.0), bevel=0.008)
    add_box(bm_arm, (0.0, 0.096, 0.875), (0.170, 0.065, 0.130), euler=(-0.10, 0.0, 0.0), bevel=0.008)

    # Coaxial Arm & Leg Armor (+15mm radial clearance along true limb vectors so ZERO poking/z-fighting!)
    for s in (-1.0, 1.0):
        sh_v = Vector((s * arm_sh_x, 0.00, 1.41))
        el_v = Vector((s * arm_el_x, -0.012, 1.16))
        wr_v = Vector((s * arm_wr_x, -0.055, 0.925))

        # Sculpted Shoulder Pauldron shell covering top 55% of upper arm
        p_end = sh_v.lerp(el_v, 0.56)
        add_limb_capsule(bm_arm, sh_v.lerp(el_v, -0.06), p_end, 0.075, 0.064, rings=5, segs=18, pad=0.018)
        # Coaxial Bicep Strap Cuff (exact vector along sh_v -> el_v!)
        add_limb_capsule(bm_arm, sh_v.lerp(el_v, 0.62), sh_v.lerp(el_v, 0.78), 0.054, 0.051, rings=2, segs=18, pad=0.015)
        # Contoured Forearm Bracer + Crisp Dorsal Gauntlet Spine
        add_limb_capsule(bm_arm, el_v.lerp(wr_v, 0.18), el_v.lerp(wr_v, 0.88), 0.045, 0.039, rings=4, segs=16, pad=0.014)

        # Crisp Beveled Knee Pad Cup + Tall Contoured Shin Greaves + Boot Cuff
        add_box(bm_arm, (s * 0.125, -0.072, 0.49), (0.098, 0.050, 0.105), euler=(0.06, 0.0, 0.0), bevel=0.006)
        add_limb_capsule(bm_arm, (s * 0.127, -0.002, 0.425), (s * 0.132, 0.006, 0.140), 0.060, 0.048, rings=5, segs=18, pad=0.015)
        add_box(bm_arm, (s * 0.129, -0.056, 0.285), (0.058, 0.044, 0.23), bevel=0.005)
        add_limb_capsule(bm_arm, (s * 0.132, 0.007, 0.155), (s * 0.133, 0.002, 0.085), 0.050, 0.050, rings=3, segs=16, pad=0.014)

    # ------------------------------------------------------------------
    # 3. Iconic Hard-Surface Biker Scout Helmet (Z = 1.56..1.83, facing -Y!)
    # ------------------------------------------------------------------
    add_loft(bm_arm, [
        (0.0, 0.026, 1.565, 0.114, 0.138, -0.10),
        (0.0, 0.016, 1.635, 0.116, 0.134, 0.0),
        (0.0, 0.006, 1.718, 0.120, 0.135, 0.0),
        (0.0, 0.014, 1.788, 0.100, 0.116, 0.0),
        (0.0, 0.024, 1.825, 0.054, 0.064, 0.0),
    ], segs=28, power=2.4)
    # Overhanging Curved Flat Sun-Visor Hood / Brow Bill jutting forward (-Y)
    add_curved_visor_arc(bm_arm, (0.0, -0.025, 1.728), 0.124, 0.152, 1.716, 1.744, math.radians(74.0), thickness=0.040, segs=18)
    # Iconic Protruding Angular Scout Snout Respirator Mandible + Cheek Wings
    add_box(bm_arm, (0.0, -0.122, 1.616), (0.122, 0.112, 0.072), euler=(0.16, 0.0, 0.0), bevel=0.008)
    add_box(bm_arm, (0.0, -0.158, 1.622), (0.088, 0.058, 0.052), euler=(0.24, 0.0, 0.0), bevel=0.006)
    for s in (-1.0, 1.0):
        # Angled Cheek Blinder Flaps flanking the T-visor & snout
        add_box(bm_arm, (s * 0.104, -0.078, 1.674), (0.028, 0.122, 0.118), euler=(0.18, s * -0.14, s * 0.16), bevel=0.005)
        add_cyl(bm_arm, (s * 0.116, 0.012, 1.692), 0.034, 0.034, 0.022, segs=18, euler=(0.0, math.pi * 0.5, 0.0))

    objs.append(create_obj_from_bm('ScoutArmor', bm_arm, mat_white, smooth=True, bevel_width=0.003))

    # ------------------------------------------------------------------
    # 4. Glossy Curved Obsidian T-Visor (recessed cleanly under brow hood!)
    # ------------------------------------------------------------------
    bm_vis = bmesh.new()
    add_curved_visor_arc(bm_vis, (0.0, -0.018, 1.688), 0.112, 0.132, 1.662, 1.716, math.radians(66.0), thickness=0.026, segs=16)
    # Recessed snout bridge notch
    add_box(bm_vis, (0.0, -0.132, 1.658), (0.044, 0.055, 0.058), euler=(0.18, 0.0, 0.0), bevel=0.006)
    objs.append(create_obj_from_bm('ScoutVisor', bm_vis, mat_visor, smooth=True))

    # ------------------------------------------------------------------
    # 5. Dark Metallic Hardware (Belt Buckle, Thermal Detonator, Aerator, Holster)
    # ------------------------------------------------------------------
    bm_met = bmesh.new()
    add_cyl(bm_met, (0.0, -0.008, 0.992), 0.140, 0.140, 0.052, segs=24)
    add_box(bm_met, (0.0, -0.144, 0.992), (0.082, 0.030, 0.064), bevel=0.006)
    add_cyl(bm_met, (0.0, 0.138, 0.992), 0.026, 0.026, 0.150, segs=18, euler=(0.0, math.pi * 0.5, 0.0))
    # Snout Nose Aerator Grill Nozzle
    add_cyl(bm_met, (0.0, -0.178, 1.615), 0.022, 0.026, 0.028, segs=16, euler=(math.pi * 0.5 + 0.16, 0.0, 0.0))
    # Backpack vertical intake spine
    add_box(bm_met, (0.0, 0.205, 1.295), (0.062, 0.026, 0.18), bevel=0.005)
    # Character Right Outer-Calf EC-17 Holster (-X side!)
    add_box(bm_met, (-0.194, 0.008, 0.285), (0.044, 0.078, 0.155), euler=(0.10, 0.0, 0.0), bevel=0.008)
    add_box(bm_met, (-0.196, -0.015, 0.370), (0.032, 0.068, 0.048), euler=(0.35, 0.0, 0.0), bevel=0.006)
    for gz in (0.24, 0.33):
        add_cyl(bm_met, (-0.132, 0.005, gz), 0.069, 0.069, 0.014, segs=18)
    objs.append(create_obj_from_bm('ScoutHardware', bm_met, mat_metal, smooth=True))

    # ------------------------------------------------------------------
    # 6. Contoured Lower Scout Boots (Soles Z=0.0, Toe facing -Y!)
    # ------------------------------------------------------------------
    bm_boots = bmesh.new()
    for s in (-1.0, 1.0):
        add_box(bm_boots, (s * 0.133, -0.038, 0.040), (0.098, 0.235, 0.080), bevel=0.018)
        add_box(bm_boots, (s * 0.133, -0.140, 0.030), (0.086, 0.062, 0.060), euler=(0.22, 0.0, 0.0), bevel=0.016)
    objs.append(create_obj_from_bm('ScoutBoots', bm_boots, mat_boot_dust, smooth=True))

    # Apply modifiers & normalize vertically to exact 1.83m (soles Z=0.000)
    bpy.context.view_layer.update()
    for o in objs:
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        for mod in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=mod.name)
        o.select_set(False)

    min_z = min((o.matrix_world @ v.co).z for o in objs for v in o.data.vertices)
    max_z = max((o.matrix_world @ v.co).z for o in objs for v in o.data.vertices)
    scale_f = 1.83 / max(0.1, max_z - min_z)

    root = bpy.data.objects.new('scout_trooper', None)
    scene.collection.objects.link(root)
    for o in objs:
        o.parent = root
        o.location = (0.0, 0.0, -min_z * scale_f)
        o.scale = (scale_f, scale_f, scale_f)

    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format='GLB',
        export_yup=True,
        export_materials='EXPORT',
        use_selection=False,
    )
    print(f'Exported AAA Scout Trooper GLB: {OUT_GLB} ({os.path.getsize(OUT_GLB) / 1024.0:.1f} KB)')


def render_verification():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 1400
    scene.render.resolution_y = 820
    scene.render.film_transparent = False
    world = bpy.data.worlds.new('W')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.12, 0.13, 0.15, 1.0)

    bpy.ops.mesh.primitive_plane_add(size=20.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    fm = make_mat('Floor', (0.20, 0.21, 0.23), metallic=0.05, roughness=0.85)
    floor.data.materials.append(fm)

    # Panel 0: Front-3/4 view (left), Panel 1: Rear-3/4 view (right)
    for idx, (ox, yaw) in enumerate([(-0.68, 0.42), (0.68, math.pi - 0.50)]):
        bpy.ops.import_scene.gltf(filepath=OUT_GLB)
        imp = list(bpy.context.selected_objects)
        h = bpy.data.objects.new(f'Pose_{idx}', None)
        scene.collection.objects.link(h)
        for o in imp:
            if o.parent is None:
                o.parent = h
        h.location = Vector((ox, 0.0, 0.0))
        h.rotation_euler = (0.0, 0.0, yaw)

    for name, loc, e in [('Key', (3, -6, 5), 4.0), ('Fill', (-5, -4, 3), 2.2), ('Rim', (0, 6, 4), 2.8)]:
        ld = bpy.data.lights.new(name, 'SUN')
        ld.energy = e
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 0.9)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        scene.collection.objects.link(lo)

    cd = bpy.data.cameras.new('Cam')
    cd.lens = 40.0
    co = bpy.data.objects.new('Cam', cd)
    co.location = (0.0, -4.45, 0.98)
    co.rotation_euler = (Vector((0.0, 0.0, 0.92)) - co.location).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(co)
    scene.camera = co
    scene.render.filepath = RENDER_OUT
    bpy.ops.render.render(write_still=True)
    print(f'Rendered AAA Scout Trooper check: {RENDER_OUT}')


if __name__ == '__main__':
    build_scout_trooper()
    render_verification()
