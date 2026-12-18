"""
Articulate CIS Vulture Droid (public/assets/fotg/vulture.glb) in Blender 5.3.1.

Preserves original UV mapping and d_vulture texture intact while bisecting and
separating the single static mesh into articulated child nodes under 'vulture':
  - VultureFuselage : Central semicircular saucer + fixed shoulder struts + hip axles
  - VultureHead     : Red-eyed teardrop droid head dome (cleanly capped bottom)
  - VultureNeck     : Dark gunmetal twin-rail mechanical neck strut + hydraulic ram
  - VultureLegFL    : Port Upper wing blade  (pivots forward-down as Front-Left leg)
  - VultureLegRL    : Port Lower wing blade  (pivots rear-down    as Rear-Left leg)
  - VultureLegFR    : Stbd Upper wing blade  (pivots forward-down as Front-Right leg)
  - VultureLegRR    : Stbd Lower wing blade  (pivots rear-down    as Rear-Right leg)

Renders a 3-pose verification sheet (Flight k=0, Mid k=0.55, Walker Stance k=1.0).
"""

import math
import os
import tempfile
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIG_GLB = os.path.join(REPO, '_blender_backups', 'vulture_orig.glb')
OUT_GLB = os.path.join(REPO, 'public', 'assets', 'fotg', 'vulture.glb')
RENDER_OUT = os.path.join(tempfile.gettempdir(), 'vulture_animated_poses.png')


def make_joint_material():
    mat = bpy.data.materials.new('vulture_joint_metal')
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = (0.12, 0.14, 0.17, 1.0)
        bsdf.inputs['Metallic'].default_value = 0.78
        bsdf.inputs['Roughness'].default_value = 0.42
    return mat


def is_cut_seam_vert(v, part_kind):
    c = v.co
    if part_kind == 'head':
        return abs(c.z - 0.128) < 0.008
    if part_kind == 'fuselage':
        return abs(abs(c.x) - 1.545) < 0.008 or (abs(c.x) < 0.49 and abs(c.z - 0.128) < 0.008)
    # wing leg blades
    return abs(abs(c.x) - 1.545) < 0.008 or abs(c.z) < 0.008


def cap_head_underside(bm, joint_mat_idx):
    """Build a solid gunmetal recessed underside plate & neck socket for VultureHead (watertight from rear/below)."""
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    cx, cy = 0.0, 1.65
    # Bin outer cut-plane vertices into angular sectors taking max XY radius per sector (avoids chin eye-recess zig-zags)
    SECTORS = 36
    bins = {}
    for e in bm.edges:
        if not e.is_boundary:
            continue
        for v in e.verts:
            if abs(v.co.z - 0.128) < 0.006 and 0.28 <= v.co.y <= 3.20:
                dx = v.co.x - cx
                dy = v.co.y - cy
                ang = math.atan2(dy, dx)
                sec = int(((ang + math.pi) / (2.0 * math.pi)) * SECTORS) % SECTORS
                r2 = dx * dx + dy * dy
                prev = bins.get(sec)
                if prev is None or r2 > prev[0]:
                    bins[sec] = (r2, v.co.x, v.co.y, v.co.z)
    if len(bins) < 8:
        return
    rim_pts = [(bins[s][1], bins[s][2], bins[s][3]) for s in sorted(bins.keys())]

    # Inset outer cap slightly (94%) inside the armor skirt edge so cap triangles never peek past the chin rim
    outer_vs = [bm.verts.new((cx + (px - cx) * 0.94, cy + (py - cy) * 0.94, pz + 0.006)) for (px, py, pz) in rim_pts]
    # Recessed dark gunmetal inner cavity ceiling inside dome
    inner_vs = [bm.verts.new((cx + (px - cx) * 0.70, cy + (py - cy) * 0.72, 0.215)) for (px, py, _) in rim_pts]
    center_v = bm.verts.new((cx, cy, 0.225))

    n = len(outer_vs)
    added = []
    for i in range(n):
        j = (i + 1) % n
        # Outer rim -> recessed cavity wall + inner floor (CW/CCW checked below via normal.z < 0)
        f1 = bm.faces.new((outer_vs[i], outer_vs[j], inner_vs[j]))
        f2 = bm.faces.new((outer_vs[i], inner_vs[j], inner_vs[i]))
        f3 = bm.faces.new((inner_vs[i], inner_vs[j], center_v))
        for f in (f1, f2, f3):
            f.material_index = joint_mat_idx
            f.smooth = False
            added.append(f)

    bm.normal_update()
    for f in added:
        if f.normal.z > 0.0:
            f.normal_flip()

    # Add sculpted internal mechanical socket cradle inside the recessed head underside
    m_sock = Matrix.Translation((0.0, 1.56, 0.205)) @ Matrix.Diagonal((0.36, 0.56, 0.09, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=m_sock)
    sock_faces = list({f for v in res['verts'] for f in v.link_faces})
    for f in sock_faces:
        f.material_index = joint_mat_idx
        f.smooth = False
    bmesh.ops.recalc_face_normals(bm, faces=sock_faces)


def cap_cut_seams(bm, joint_mat_idx, part_kind):
    """Fill ONLY boundary loops lying directly on our bisect planes (never pre-existing crevices)."""
    if part_kind == 'head':
        cap_head_underside(bm, joint_mat_idx)
        return
    bm.edges.ensure_lookup_table()
    bm.verts.ensure_lookup_table()
    cut_edges = [
        e for e in bm.edges
        if e.is_boundary and is_cut_seam_vert(e.verts[0], part_kind) and is_cut_seam_vert(e.verts[1], part_kind)
    ]
    if not cut_edges:
        return
    try:
        res = bmesh.ops.holes_fill(bm, edges=cut_edges, sides=0)
        for f in res.get('faces', []):
            # Guard against degenerate spanning polygons across distant seams
            if f.calc_area() > 0.95:
                bmesh.ops.delete(bm, geom=[f], context='FACES')
            else:
                f.material_index = joint_mat_idx
                f.smooth = False
    except Exception:
        pass


def bisect_mesh_clean(bm, plane_co, plane_no):
    geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
    bmesh.ops.bisect_plane(
        bm,
        geom=geom,
        dist=1e-4,
        plane_co=plane_co,
        plane_no=plane_no,
        use_snap_center=False,
        clear_inner=False,
        clear_outer=False,
    )


def create_part_from_faces(name, src_mesh_obj, predicate, joint_mat, pivot_world, part_kind):
    src_data = src_mesh_obj.data
    src_mat = src_mesh_obj.matrix_world

    bm = bmesh.new()
    bm.from_mesh(src_data)
    bm.transform(src_mat)
    bm.normal_update()

    # Exact seam planes matching vulture.glb anatomy
    bisect_mesh_clean(bm, (-1.545, 0.0, 0.0), (1.0, 0.0, 0.0))
    bisect_mesh_clean(bm, (1.545, 0.0, 0.0), (1.0, 0.0, 0.0))
    if part_kind == 'wing':
        bisect_mesh_clean(bm, (0.0, 0.0, 0.0), (0.0, 0.0, 1.0))
    else:
        bisect_mesh_clean(bm, (0.0, 0.0, 0.128), (0.0, 0.0, 1.0))

    bm.faces.ensure_lookup_table()
    to_delete = [f for f in bm.faces if not predicate(f.calc_center_median())]
    bmesh.ops.delete(bm, geom=to_delete, context='FACES')
    unused_verts = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=unused_verts, context='VERTS')

    me = bpy.data.meshes.new(name + '_Mesh')
    for m in src_data.materials:
        me.materials.append(m)
    joint_idx = len(me.materials)
    me.materials.append(joint_mat)

    cap_cut_seams(bm, joint_idx, part_kind)
    # Preserve original d_vulture normals verbatim (recalc_face_normals would flip non-manifold thin wing shells!).
    # Ensure newly added wing cap faces point outward cleanly (head cap already oriented in cap_head_underside).
    for f in bm.faces:
        if f.material_index == joint_idx and part_kind == 'wing' and abs(f.calc_center_median().z) < 0.01:
            want_z = 1.0 if ('Lower' in name or 'RL' in name or 'RR' in name) else -1.0
            if f.normal.z * want_z < 0.0:
                f.normal_flip()

    bm.transform(Matrix.Translation(-Vector(pivot_world)))
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(pivot_world)
    bpy.context.scene.collection.objects.link(obj)
    for poly in me.polygons:
        if poly.material_index != joint_idx:
            poly.use_smooth = True
    return obj


def build_neck_object(joint_mat, pivot_world):
    """Build sleek twin-rail gunmetal droid neck strut extending along +Z_bl from pivot."""
    bm = bmesh.new()

    def add_box(cx, cy, cz, sx, sy, sz):
        m = Matrix.Translation((cx, cy, cz)) @ Matrix.Diagonal((sx, sy, sz, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=m)

    # Base dorsal swivel knuckle
    m_base = Euler((0.0, math.pi * 0.5, 0.0), 'XYZ').to_matrix().to_4x4()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=14, radius1=0.10, radius2=0.10, depth=0.24, matrix=m_base
    )

    # Twin angled structural rails rising along +Z (0 .. 0.92)
    for sx in (-0.075, 0.075):
        add_box(sx, 0.0, 0.45, 0.048, 0.12, 0.90)
    # Central hydraulic piston core
    m_ram = Matrix.Translation((0.0, 0.02, 0.43))
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=12, radius1=0.05, radius2=0.038, depth=0.86, matrix=m_ram
    )
    # Upper head socket yoke
    add_box(0.0, -0.02, 0.90, 0.24, 0.15, 0.10)

    me = bpy.data.meshes.new('VultureNeck_Mesh')
    me.materials.append(joint_mat)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new('VultureNeck', me)
    obj.location = Vector(pivot_world)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def add_fuselage_hardware(fuselage_obj, joint_mat):
    """Add dark gunmetal head-bay recess ribs and hip rotor axle pins to VultureFuselage."""
    bm = bmesh.new()
    bm.from_mesh(fuselage_obj.data)

    joint_idx = None
    for i, m in enumerate(fuselage_obj.data.materials):
        if m == joint_mat:
            joint_idx = i
            break
    if joint_idx is None:
        joint_idx = len(fuselage_obj.data.materials)
        fuselage_obj.data.materials.append(joint_mat)

    def add_cyl_x(cx, cy, cz, r, length, segs=16):
        m = Matrix.Translation((cx, cy, cz)) @ Euler((0.0, math.pi * 0.5, 0.0), 'XYZ').to_matrix().to_4x4()
        res = bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r, depth=length, matrix=m
        )
        for v in res['verts']:
            for f in v.link_faces:
                f.material_index = joint_idx
                f.smooth = True

    def add_box(cx, cy, cz, sx, sy, sz):
        m = Matrix.Translation((cx, cy, cz)) @ Matrix.Diagonal((sx, sy, sz, 1.0))
        res = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
        for v in res['verts']:
            for f in v.link_faces:
                f.material_index = joint_idx
                f.smooth = False

    # Fixed gunmetal hip rotor axles + outer locking collars (centered at world hip by = 0.60)
    for sx in (-1.0, 1.0):
        add_cyl_x(sx * 1.72, 0.60, 0.0, 0.14, 0.56, segs=16)
        add_cyl_x(sx * 1.55, 0.60, 0.0, 0.21, 0.12, segs=16)
        add_box(sx * 1.50, 0.60, 0.0, 0.09, 0.66, 0.22)

    # Dorsal neck cavity housing plate & ribs under VultureHead slot (covers saucer white hatch under raised head)
    add_box(0.0, 1.72, 0.126, 0.84, 2.24, 0.024)
    add_box(0.0, 1.72, 0.136, 0.48, 1.88, 0.018)
    for sx in (-0.36, 0.36):
        add_box(sx, 1.72, 0.138, 0.055, 1.98, 0.024)
    for ry in (0.94, 1.32, 1.70, 2.08, 2.46):
        add_box(0.0, ry, 0.144, 0.36, 0.055, 0.020)

    # Preserve original d_vulture faces untouched; only recalc normals on newly added joint hardware faces!
    hw_faces = [f for f in bm.faces if f.material_index == joint_idx]
    bmesh.ops.recalc_face_normals(bm, faces=hw_faces)
    bm.to_mesh(fuselage_obj.data)
    bm.free()


def is_head_center(c):
    return abs(c.x) < 0.58 and c.z > 0.128 and (0.28 <= c.y <= 3.30)


def is_fuselage_center(c):
    return abs(c.x) < 1.545 and not is_head_center(c)


def is_leg_fl(c):
    return c.x <= -1.545 and c.z >= 0.0


def is_leg_rl(c):
    return c.x <= -1.545 and c.z < 0.0


def is_leg_fr(c):
    return c.x >= 1.545 and c.z >= 0.0


def is_leg_rr(c):
    return c.x >= 1.545 and c.z < 0.0


def build_articulated_vulture():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    bpy.ops.import_scene.gltf(filepath=ORIG_GLB)
    src_obj = next((o for o in scene.objects if o.type == 'MESH'), None)
    if src_obj is None:
        raise RuntimeError('Failed to import original vulture.glb mesh')

    bpy.context.view_layer.update()
    joint_mat = make_joint_material()

    hip_l = (-1.75, 0.60, 0.0)
    hip_r = (1.75, 0.60, 0.0)
    head_pivot = (0.0, 1.65, 0.14)
    neck_pivot = (0.0, 1.74, 0.09)

    fuselage = create_part_from_faces('VultureFuselage', src_obj, is_fuselage_center, joint_mat, (0.0, 0.0, 0.0), 'fuselage')
    add_fuselage_hardware(fuselage, joint_mat)

    head = create_part_from_faces('VultureHead', src_obj, is_head_center, joint_mat, head_pivot, 'head')
    neck = build_neck_object(joint_mat, neck_pivot)

    leg_fl = create_part_from_faces('VultureLegFL', src_obj, is_leg_fl, joint_mat, hip_l, 'wing')
    leg_rl = create_part_from_faces('VultureLegRL', src_obj, is_leg_rl, joint_mat, hip_l, 'wing')
    leg_fr = create_part_from_faces('VultureLegFR', src_obj, is_leg_fr, joint_mat, hip_r, 'wing')
    leg_rr = create_part_from_faces('VultureLegRR', src_obj, is_leg_rr, joint_mat, hip_r, 'wing')

    for o in list(scene.objects):
        if o not in (fuselage, head, neck, leg_fl, leg_rl, leg_fr, leg_rr):
            bpy.data.objects.remove(o, do_unlink=True)

    root = bpy.data.objects.new('vulture', None)
    scene.collection.objects.link(root)
    for child in (fuselage, head, neck, leg_fl, leg_rl, leg_fr, leg_rr):
        child.parent = root

    neck.scale = (0.85, 0.85, 0.01)

    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format='GLB',
        export_yup=True,
        export_materials='EXPORT',
        use_selection=False,
    )
    print(f'Exported articulated GLB: {OUT_GLB} ({os.path.getsize(OUT_GLB) / 1024.0:.1f} KB)')


def smoothstep(edge0, edge1, x):
    t = max(0.0, min(1.0, (x - edge0) / max(1e-6, edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def pose_imported_vulture(root_objs, k):
    by_name = {}
    for o in root_objs:
        for base in ('VultureFuselage', 'VultureHead', 'VultureNeck', 'VultureLegFL', 'VultureLegRL', 'VultureLegFR', 'VultureLegRR'):
            if o.name.startswith(base):
                by_name[base] = o

    e_turn = smoothstep(0.0, 0.72, k)
    e_splay = smoothstep(0.20, 1.0, k)
    e_head = smoothstep(0.36, 1.0, k)
    e_neck = smoothstep(0.32, 0.92, k)

    # Blender Z-up, nose = -Y_bl: +X rotation bends nose (-Y) down to ground (-Z)
    base_pitch = (math.pi * 0.5) * e_turn
    splay = 0.21 * e_splay

    for key, side, front in (
        ('VultureLegFL', -1.0, 1.0),
        ('VultureLegRL', -1.0, -1.0),
        ('VultureLegFR', 1.0, 1.0),
        ('VultureLegRR', 1.0, -1.0),
    ):
        leg = by_name.get(key)
        if not leg:
            continue
        hip_x = side * 1.75 + (side * 0.07 if front > 0 else -side * 0.03) * e_splay
        leg.location = Vector((hip_x, 0.60, 0.0))
        pitch_x = base_pitch - front * splay
        roll_y = -side * (0.065 if front > 0 else 0.045) * e_splay
        leg.rotation_mode = 'XYZ'
        leg.rotation_euler = (Matrix.Rotation(roll_y, 3, 'Y') @ Matrix.Rotation(pitch_x, 3, 'X')).to_euler('XYZ')

    neck = by_name.get('VultureNeck')
    if neck:
        neck.rotation_mode = 'XYZ'
        if k < 0.32:
            neck.scale = (0.01, 0.01, 0.01)
        else:
            neck.location = Vector((0.0, 1.74 - 0.35 * e_neck, 0.09))
            neck.scale = (1.0, 1.0, 0.20 + 1.18 * e_neck)
            neck.rotation_euler = (0.48 * e_neck, 0.0, 0.0)

    head = by_name.get('VultureHead')
    if head:
        head.rotation_mode = 'XYZ'
        head.location = Vector((0.0, 1.65 - 1.05 * e_head, 0.14 + 1.02 * e_head))
        head.rotation_euler = (0.66 * e_head, 0.0, 0.0)


def render_pose_verification():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 1800
    scene.render.resolution_y = 760
    scene.render.film_transparent = False
    world = bpy.data.worlds.new('W')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs[0].default_value = (0.09, 0.11, 0.14, 1.0)

    bpy.ops.mesh.primitive_plane_add(size=60.0, location=(0.0, 0.0, 0.0))
    floor_obj = bpy.context.active_object
    fmat = bpy.data.materials.new('Floor')
    fmat.use_nodes = True
    bsdf = fmat.node_tree.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = (0.16, 0.18, 0.21, 1.0)
        bsdf.inputs['Roughness'].default_value = 0.85
    floor_obj.data.materials.append(fmat)

    poses = [
        (-7.4, 0.0, 0.42),   # Pose 0: Flight
        (-0.2, 0.55, 0.42),  # Pose 1: Mid-landing transition
        (7.2,  1.0, -0.45),  # Pose 2: Full Crossed-X Walker Stance (angled cleanly toward camera)
    ]

    for idx, (ox, k, yaw) in enumerate(poses):
        bpy.ops.import_scene.gltf(filepath=OUT_GLB)
        imp = list(bpy.context.selected_objects)
        pose_imported_vulture(imp, k)
        bpy.context.view_layer.update()

        min_z = 1e9
        deps = bpy.context.evaluated_depsgraph_get()
        for o in imp:
            if o.type != 'MESH':
                continue
            eo = o.evaluated_get(deps)
            m = eo.matrix_world
            for v in eo.data.vertices:
                wz = (m @ v.co).z
                if wz < min_z:
                    min_z = wz

        holder = bpy.data.objects.new(f'PoseHolder_{idx}', None)
        scene.collection.objects.link(holder)
        for o in imp:
            if o.parent is None:
                o.parent = holder
        lift_z = (-min_z) if k > 0.02 else 1.8
        holder.location = Vector((ox, 0.0, lift_z))
        holder.rotation_euler = (0.0, 0.0, yaw)

    for name, loc, e in [('Key', (6, -14, 12), 4.2), ('Fill', (-9, -9, 6), 2.2), ('Rim', (0, 12, 9), 2.5)]:
        ld = bpy.data.lights.new(name, 'SUN')
        ld.energy = e
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 2.5)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        scene.collection.objects.link(lo)

    cd = bpy.data.cameras.new('Cam')
    cd.lens = 30.0
    co = bpy.data.objects.new('Cam', cd)
    co.location = (0.0, -23.0, 5.4)
    co.rotation_euler = (Vector((0.0, 0.0, 3.1)) - co.location).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(co)
    scene.camera = co
    scene.render.filepath = RENDER_OUT
    bpy.ops.render.render(write_still=True)
    print(f'Rendered pose sheet: {RENDER_OUT}')


if __name__ == '__main__':
    build_articulated_vulture()
    render_pose_verification()
