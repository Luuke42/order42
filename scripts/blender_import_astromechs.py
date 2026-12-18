"""
Convert user-supplied R2-D2 and R5-D4 GLB models into optimized, game-ready
articulated astromech assets for Escape the Order 42:
  - public/assets/fotg/hangar/droid_r2.glb
  - public/assets/fotg/hangar/droid_r5.glb

Both exports follow the repository glTF convention (export_yup=True):
  - Blender +X -> glTF +X (Right)
  - Blender -Y -> glTF +Z (Forward)
  - Blender +Z -> glTF +Y (Up)
  - Feet flush at Blender Z = 0 (glTF Y = 0)

Node structure inside each GLB:
  - AstromechBody (torso + legs/feet, centered horizontally, grounded at Z = 0)
  - AstromechDome (rotatable head/dome centered at its own local neck pivot so
    rotating local Y in Three.js spins cleanly without wobble, plus an optional
    tilted parent Empty AstromechNeck when the chassis leans back like R5-D4).
"""

import argparse
import math
import sys
from collections import deque
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_HANGAR_DIR = REPO_ROOT / "public" / "assets" / "fotg" / "hangar"


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def bake_all_meshes() -> List[bpy.types.Object]:
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    baked: List[Tuple[bpy.types.Object, Matrix]] = [(o, o.matrix_world.copy()) for o in meshes]
    for o, mw in baked:
        o.data = o.data.copy()
        o.data.transform(mw)
        o.parent = None
        o.rotation_mode = "XYZ"
        o.matrix_world = Matrix.Identity(4)
    # Remove leftover empty parent nodes from glTF hierarchy
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.context.view_layer.update()
    return meshes


def count_tris(obj: bpy.types.Object) -> int:
    return sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)


def set_smooth_shading(obj: bpy.types.Object) -> None:
    me = obj.data
    n = len(me.polygons)
    if n > 0:
        me.polygons.foreach_set("use_smooth", [True] * n)


def set_bsdf_scalars(
    mat: bpy.types.Material,
    metallic: Optional[float] = None,
    roughness: Optional[float] = None,
    specular: Optional[float] = None,
) -> None:
    if not mat or not mat.node_tree:
        return
    for node in mat.node_tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            if metallic is not None and not node.inputs["Metallic"].is_linked:
                node.inputs["Metallic"].default_value = metallic
            if roughness is not None and not node.inputs["Roughness"].is_linked:
                node.inputs["Roughness"].default_value = roughness
            if specular is not None:
                inp = node.inputs.get("Specular IOR Level")
                if inp is not None and not inp.is_linked:
                    inp.default_value = specular


def add_inner_neck_collar(
    target_obj: bpy.types.Object,
    radius: float,
    z_bottom: float,
    z_top: float,
    segments: int = 24,
) -> None:
    """Append a closed dark gunmetal cylinder collar onto target_obj (local coords)."""
    bm = bmesh.new()
    bm.from_mesh(target_obj.data)

    collar_mat = bpy.data.materials.get("AstromechInnerCollar")
    if collar_mat is None:
        collar_mat = bpy.data.materials.new("AstromechInnerCollar")
        collar_mat.use_nodes = True
        bsdf = next(
            (n for n in collar_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"),
            None,
        )
        if bsdf is not None:
            bsdf.inputs["Base Color"].default_value = (0.045, 0.050, 0.060, 1.0)
            bsdf.inputs["Metallic"].default_value = 0.62
            bsdf.inputs["Roughness"].default_value = 0.44

    mat_idx = len(target_obj.data.materials)
    for idx, m in enumerate(target_obj.data.materials):
        if m == collar_mat:
            mat_idx = idx
            break
    else:
        target_obj.data.materials.append(collar_mat)

    h = max(0.01, z_top - z_bottom)
    mid_z = 0.5 * (z_bottom + z_top)
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius * 0.96,
        depth=h,
        matrix=Matrix.Translation((0.0, 0.0, mid_z)),
    )
    created_verts = set(res["verts"])
    for f in bm.faces:
        if all(v in created_verts for v in f.verts):
            f.material_index = mat_idx
            f.smooth = True

    bm.to_mesh(target_obj.data)
    bm.free()
    target_obj.data.update()


def add_cap_disk(
    target_obj: bpy.types.Object,
    center: Vector,
    normal: Vector,
    radius: float,
    segments: int = 24,
) -> None:
    """Seal an open neck cut with a flat dark gunmetal disk oriented along normal."""
    bm = bmesh.new()
    bm.from_mesh(target_obj.data)

    cap_mat = bpy.data.materials.get("AstromechInnerCollar")
    if cap_mat is None:
        cap_mat = bpy.data.materials.new("AstromechInnerCollar")
        cap_mat.use_nodes = True
        bsdf = next(
            (n for n in cap_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"),
            None,
        )
        if bsdf is not None:
            bsdf.inputs["Base Color"].default_value = (0.045, 0.050, 0.060, 1.0)
            bsdf.inputs["Metallic"].default_value = 0.62
            bsdf.inputs["Roughness"].default_value = 0.44

    mat_idx = len(target_obj.data.materials)
    for idx, m in enumerate(target_obj.data.materials):
        if m == cap_mat:
            mat_idx = idx
            break
    else:
        target_obj.data.materials.append(cap_mat)

    rot = Vector((0.0, 0.0, 1.0)).rotation_difference(normal.normalized()).to_matrix().to_4x4()
    xform = Matrix.Translation(center) @ rot
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius,
        depth=0.012,
        matrix=xform,
    )
    created_verts = set(res["verts"])
    for f in bm.faces:
        if all(v in created_verts for v in f.verts):
            f.material_index = mat_idx
            f.smooth = True

    bm.to_mesh(target_obj.data)
    bm.free()
    target_obj.data.update()


def join_objects(objs: List[bpy.types.Object], name: str) -> bpy.types.Object:
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    res = bpy.context.active_object
    res.name = name
    res.data.name = name
    return res


def decimate_object(obj: bpy.types.Object, target_tris: int) -> None:
    cur = count_tris(obj)
    if cur <= target_tris:
        return
    ratio = max(0.002, min(1.0, float(target_tris) / float(cur)))
    mod = obj.modifiers.new(name="DecimateCollapse", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def process_r2d2(input_path: Path, output_path: Path) -> None:
    print(f"[R2-D2] Importing {input_path} ...")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(input_path))
    meshes = bake_all_meshes()
    if not meshes:
        raise RuntimeError("No meshes found in R2-D2 GLB")

    # Classify dome vs body+legs using each submesh's min world Z.
    # In R2-D2, dome + eye + holoprojectors sit at Z >= 225, body + legs below Z < 225.
    dome_objs: List[bpy.types.Object] = []
    body_objs: List[bpy.types.Object] = []
    hemi_obj: Optional[bpy.types.Object] = None

    all_zs: List[float] = []
    for o in meshes:
        zs = [v.co.z for v in o.data.vertices]
        xs = [v.co.x for v in o.data.vertices]
        ys = [v.co.y for v in o.data.vertices]
        all_zs.extend((min(zs), max(zs)))
        if min(zs) >= 220.0:
            dome_objs.append(o)
            span_xy = (max(xs) - min(xs)) + (max(ys) - min(ys))
            if span_xy > 220.0:
                hemi_obj = o
        else:
            body_objs.append(o)

    if not dome_objs or not body_objs:
        raise RuntimeError(
            f"Unexpected R2-D2 split: {len(dome_objs)} dome objs, {len(body_objs)} body objs"
        )
    if hemi_obj is None:
        hemi_obj = dome_objs[0]

    hxs = [v.co.x for v in hemi_obj.data.vertices]
    hys = [v.co.y for v in hemi_obj.data.vertices]
    hzs = [v.co.z for v in hemi_obj.data.vertices]
    cx = 0.5 * (min(hxs) + max(hxs))
    cy = 0.5 * (min(hys) + max(hys))
    dome_base_z_raw = min(hzs)
    dome_rad_raw = 0.25 * ((max(hxs) - min(hxs)) + (max(hys) - min(hys)))

    min_z = min(all_zs)
    max_z = max(all_zs)
    target_height = 1.09
    scale = target_height / max(1e-6, max_z - min_z)
    z_neck = (dome_base_z_raw - min_z) * scale
    dome_rad = dome_rad_raw * scale

    print(
        f"[R2-D2] raw Z=[{min_z:.3f},{max_z:.3f}] center=({cx:.3f},{cy:.3f}) "
        f"scale={scale:.6f} neck_z={z_neck:.4f}m dome_rad={dome_rad:.4f}m"
    )

    xform_world = Matrix.Scale(scale, 4) @ Matrix.Translation((-cx, -cy, -min_z))
    for o in meshes:
        o.data.transform(xform_world)
        o.data.update()

    body = join_objects(body_objs, "AstromechBody")
    dome = join_objects(dome_objs, "AstromechDome")

    # Shift dome vertices so pivot (0, 0, 0) sits right at dome base center (0, 0, z_neck)
    dome.data.transform(Matrix.Translation((0.0, 0.0, -z_neck)))
    dome.data.update()
    dome.location = (0.0, 0.0, z_neck)

    # Recessed dark gunmetal inner neck plug so underside never looks hollow when tilted/mounted
    add_inner_neck_collar(dome, radius=dome_rad * 0.90, z_bottom=-0.055, z_top=0.012)
    # Seal body top neck opening inside collar diameter as well
    add_cap_disk(body, Vector((0.0, 0.0, z_neck - 0.008)), Vector((0.0, 0.0, 1.0)), dome_rad * 0.92)

    set_smooth_shading(body)
    set_smooth_shading(dome)

    for nm, obj in (("Body", body), ("Dome", dome)):
        mw = obj.matrix_world
        pts_check = [mw @ v.co for v in obj.data.vertices]
        xs = [p.x for p in pts_check]
        ys = [p.y for p in pts_check]
        zs = [p.z for p in pts_check]
        print(
            f"[R2-D2] {nm}: tris={count_tris(obj)} "
            f"X=[{min(xs):.3f},{max(xs):.3f}] Y=[{min(ys):.3f},{max(ys):.3f}] Z=[{min(zs):.3f},{max(zs):.3f}]"
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    dome.select_set(True)
    bpy.context.view_layer.objects.active = body

    bpy.ops.export_scene.gltf(
        filepath=str(output_path),
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="JPEG",
        export_jpeg_quality=90,
    )
    mb = output_path.stat().st_size / (1024.0 * 1024.0)
    print(f"[R2-D2] EXPORTED: {output_path} ({mb:.2f} MB)")


def _largest_component_prune(bm: bmesh.types.BMesh, min_verts: int = 400) -> int:
    visited = set()
    to_delete = []
    for v in bm.verts:
        if v in visited:
            continue
        comp = []
        q = deque([v])
        visited.add(v)
        while q:
            cur = q.popleft()
            comp.append(cur)
            for e in cur.link_edges:
                nb = e.other_vert(cur)
                if nb not in visited:
                    visited.add(nb)
                    q.append(nb)
        if len(comp) < min_verts:
            to_delete.extend(comp)
    if to_delete:
        bmesh.ops.delete(bm, geom=to_delete, context="VERTS")
    return len(to_delete)


def process_r5d4(input_path: Path, output_path: Path) -> None:
    print(f"[R5-D4] Importing {input_path} ...")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(input_path))
    meshes = bake_all_meshes()
    if not meshes:
        raise RuntimeError("No meshes found in R5-D4 GLB")

    combined = join_objects(meshes, "R5RawCombined")
    me = combined.data

    # Extract coordinates as numpy array for plane fitting & orientation detection
    nverts = len(me.vertices)
    coords = np.empty(nverts * 3, dtype=np.float64)
    me.vertices.foreach_get("co", coords)
    pts = coords.reshape((-1, 3))

    # 1. Fit outer scan carpet plane (r_xy > 4.6) via SVD
    r_xy = np.hypot(pts[:, 0], pts[:, 1])
    floor_pts = pts[r_xy > 4.6]
    floor_mean = floor_pts.mean(axis=0)
    _, _, vt = np.linalg.svd(floor_pts - floor_mean, full_matrices=False)
    normal = vt[-1]
    if np.dot(pts.mean(axis=0) - floor_mean, normal) < 0.0:
        normal = -normal

    up_q = Vector(normal).normalized().rotation_difference(Vector((0.0, 0.0, 1.0)))
    rot_m = np.array(up_q.to_matrix(), dtype=np.float64)
    aligned = (pts - floor_mean) @ rot_m.T

    # 2. Measure lean direction of torso/head cylinder so back-lean aligns strictly with +Y (front -> -Y = glTF +Z)
    c_lo = aligned[(aligned[:, 2] >= 3.0) & (aligned[:, 2] < 4.0) & (np.hypot(aligned[:, 0], aligned[:, 1]) < 4.2)].mean(axis=0)
    c_hi = aligned[(aligned[:, 2] >= 8.2) & (aligned[:, 2] < 9.5) & (np.hypot(aligned[:, 0], aligned[:, 1]) < 4.2)].mean(axis=0)
    axis_vec = c_hi - c_lo
    axis_vec /= np.linalg.norm(axis_vec)
    tilt_rad = math.acos(max(-1.0, min(1.0, float(axis_vec[2]))))
    lean_yaw = math.atan2(float(axis_vec[1]), float(axis_vec[0]))
    yaw_corr = (math.pi * 0.5) - lean_yaw

    xform = (
        Euler((0.0, 0.0, yaw_corr), "XYZ").to_matrix().to_4x4()
        @ up_q.to_matrix().to_4x4()
        @ Matrix.Translation((-float(floor_mean[0]), -float(floor_mean[1]), -float(floor_mean[2])))
    )
    me.transform(xform)
    me.update()
    print(f"[R5-D4] Aligned floor & yaw: tilt={math.degrees(tilt_rad):.2f} deg, yaw_corr={math.degrees(yaw_corr):.2f} deg")

    # 3. Strip blue-grey photogrammetry carpet mat using height + albedo texture sampling
    img = bpy.data.images[0]
    iw, ih = img.size
    pixels = np.array(img.pixels[:], dtype=np.float32).reshape((ih, iw, 4))

    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    uv_layer = bm.loops.layers.uv.active
    del_faces = []
    for f in bm.faces:
        fc = f.calc_center_median()
        if fc.z < 0.08:
            del_faces.append(f)
            continue
        if fc.z < 1.20 and math.hypot(fc.x, fc.y) > 4.25:
            del_faces.append(f)
            continue
        if fc.z < 0.92 and uv_layer is not None:
            u_avg = 0.0
            v_avg = 0.0
            n_l = len(f.loops)
            for l in f.loops:
                uv = l[uv_layer].uv
                u_avg += uv.x
                v_avg += uv.y
            u_avg /= max(1, n_l)
            v_avg /= max(1, n_l)
            px_x = max(0, min(iw - 1, int(u_avg * iw)))
            px_y = max(0, min(ih - 1, int(v_avg * ih)))
            r_c, g_c, b_c = float(pixels[px_y, px_x, 0]), float(pixels[px_y, px_x, 1]), float(pixels[px_y, px_x, 2])
            is_blue_carpet = (b_c > r_c + 0.030 and r_c < 0.48) or (b_c > g_c + 0.020 and r_c < 0.38)
            if is_blue_carpet:
                del_faces.append(f)

    print(f"[R5-D4] Deleting {len(del_faces)} / {len(bm.faces)} carpet faces ...")
    bmesh.ops.delete(bm, geom=del_faces, context="FACES")

    # Weld chunk seams and prune stray disconnected carpet fragments
    merged = bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.008)
    print(f"[R5-D4] Welded seam verts cleanly; remaining verts={len(bm.verts)}")
    pruned = _largest_component_prune(bm, min_verts=500)
    print(f"[R5-D4] Pruned {pruned} debris vertices; clean tris ~ {len(bm.faces)}")

    bm.to_mesh(me)
    bm.free()
    me.update()

    # 4. Center horizontally using middle torso slice center + ground feet flat at Z = 0, scale to 1.14 m
    nverts = len(me.vertices)
    coords = np.empty(nverts * 3, dtype=np.float64)
    me.vertices.foreach_get("co", coords)
    pts = coords.reshape((-1, 3))

    z_min_clean = float(np.percentile(pts[:, 2], 0.05))
    z_max_clean = float(pts[:, 2].max())
    foot_pts = pts[pts[:, 2] < z_min_clean + 1.6]
    cx = float(0.5 * (foot_pts[:, 0].min() + foot_pts[:, 0].max()))
    cy = float(0.5 * (foot_pts[:, 1].min() + foot_pts[:, 1].max()))

    target_height = 1.14
    scale = target_height / max(1e-6, z_max_clean - z_min_clean)
    norm_xform = Matrix.Scale(scale, 4) @ Matrix.Translation((-cx, -cy, -z_min_clean))
    me.transform(norm_xform)
    me.update()

    # Refresh coordinates after normalization
    coords = np.empty(nverts * 3, dtype=np.float64)
    me.vertices.foreach_get("co", coords)
    pts = coords.reshape((-1, 3))
    print(
        f"[R5-D4] Normalized clean bounds: X=[{pts[:,0].min():.3f},{pts[:,0].max():.3f}] "
        f"Y=[{pts[:,1].min():.3f},{pts[:,1].max():.3f}] Z=[{pts[:,2].min():.3f},{pts[:,2].max():.3f}]"
    )

    # 5. Locate exact neck ring groove along 3D body axis u_axis
    # Recompute exact 3D body axis on the normalized mesh across main torso (z in [0.34, 0.75])
    u_lo = pts[(pts[:, 2] >= 0.34) & (pts[:, 2] < 0.44)].mean(axis=0)
    u_hi = pts[(pts[:, 2] >= 0.65) & (pts[:, 2] < 0.75)].mean(axis=0)
    u_np = u_hi - u_lo
    u_np /= np.linalg.norm(u_np)
    u_axis = Vector((float(u_np[0]), float(u_np[1]), float(u_np[2]))).normalized()
    tilt_rad = math.acos(max(-1.0, min(1.0, u_axis.z)))

    proj = pts @ u_np
    # Sweep around expected neck range [0.68, 0.90] along u_axis.
    # Shoulders poke out along X only, so Y-half-extent cleanly finds the waist/neck groove!
    best_t = 0.79
    best_hy = 1e9
    best_center = np.zeros(3)
    for idx_s in range(28):
        t0 = 0.68 + idx_s * 0.008
        mask = (proj >= t0 - 0.008) & (proj < t0 + 0.008)
        if mask.sum() < 40:
            continue
        sub = pts[mask]
        y_min = float(np.percentile(sub[:, 1], 2))
        y_max = float(np.percentile(sub[:, 1], 98))
        x_min = float(np.percentile(sub[:, 0], 10))
        x_max = float(np.percentile(sub[:, 0], 90))
        hy = 0.5 * (y_max - y_min)
        if hy < best_hy:
            best_hy = hy
            best_t = t0
            best_center = np.array([0.5 * (x_min + x_max), 0.5 * (y_min + y_max), sub[:, 2].mean()])

    # Place cut plane right at the top rim of the recessed dark neck groove so inner collar stays completely concealed
    t_cut = best_t + 0.024
    neck_center = Vector((float(best_center[0]), float(best_center[1]), float(best_center[2])))
    cur_t = float(neck_center.dot(u_axis))
    neck_center = neck_center + u_axis * (t_cut - cur_t)
    print(f"[R5-D4] Neck groove t={best_t:.4f}m cut={t_cut:.4f}m half_y={best_hy:.4f}m center={tuple(round(c,4) for c in neck_center)} tilt={math.degrees(tilt_rad):.2f} deg")

    # 6. Split cleanly into AstromechBody (below neck plane) and AstromechDome (above neck plane)
    body = combined
    body.name = "AstromechBody"
    body.data.name = "AstromechBody"
    dome = combined.copy()
    dome.data = combined.data.copy()
    dome.name = "AstromechDome"
    dome.data.name = "AstromechDome"
    dome.rotation_mode = "XYZ"
    dome.matrix_world = Matrix.Identity(4)
    bpy.context.scene.collection.objects.link(dome)

    def bisect_part(obj: bpy.types.Object, clear_upper: bool) -> None:
        bm_p = bmesh.new()
        bm_p.from_mesh(obj.data)
        geom = list(bm_p.verts) + list(bm_p.edges) + list(bm_p.faces)
        bmesh.ops.bisect_plane(
            bm_p,
            geom=geom,
            dist=1e-5,
            plane_co=neck_center,
            plane_no=u_axis,
            clear_outer=clear_upper,
            clear_inner=not clear_upper,
            use_snap_center=False,
        )
        bm_p.to_mesh(obj.data)
        bm_p.free()
        obj.data.update()

    bisect_part(body, clear_upper=True)
    bisect_part(dome, clear_upper=False)

    # Decimate before adding small low-poly caps/collars
    decimate_object(body, 11000)
    decimate_object(dome, 4800)

    # Tune photogrammetry material PBR scalars so finish looks natural metallic/painted white & red
    for m in body.data.materials:
        set_bsdf_scalars(m, metallic=0.16, roughness=0.62, specular=0.35)
    for m in dome.data.materials:
        set_bsdf_scalars(m, metallic=0.18, roughness=0.58, specular=0.38)

    # Seal body top cut right inside neck opening
    inner_r = max(0.11, best_hy * 0.78)
    add_cap_disk(body, neck_center - u_axis * 0.006, u_axis, radius=inner_r)

    # Create tilted parent Empty AstromechNeck so AstromechDome sits upright at local (0,0,0)
    # Rotating local +Y (Blender +Z) of AstromechDome spins around u_axis cleanly with zero wobble!
    neck_empty = bpy.data.objects.new("AstromechNeck", None)
    bpy.context.scene.collection.objects.link(neck_empty)
    neck_empty.rotation_mode = "XYZ"
    neck_empty.location = neck_center
    # Compute exact rotation taking +Z -> u_axis (which equals X rotation by -tilt_rad since u_axis.y > 0)
    neck_q = Vector((0.0, 0.0, 1.0)).rotation_difference(u_axis)
    neck_empty.rotation_euler = neck_q.to_euler("XYZ")
    bpy.context.view_layer.update()

    # Verify u_axis alignment
    neck_world_up = neck_empty.matrix_world.to_3x3() @ Vector((0.0, 0.0, 1.0))
    align_err = (neck_world_up - u_axis).length
    print(f"[R5-D4] AstromechNeck alignment error: {align_err:.6f}")

    # Transform dome mesh into AstromechNeck local space
    dome.data.transform(neck_empty.matrix_world.inverted())
    dome.data.update()
    dome.parent = neck_empty
    dome.rotation_mode = "XYZ"
    dome.matrix_basis.identity()

    # Add inner recessed collar on AstromechDome (now in upright local space, Z=0 is cut plane)
    add_inner_neck_collar(dome, radius=inner_r, z_bottom=-0.024, z_top=0.016)

    set_smooth_shading(body)
    set_smooth_shading(dome)

    bpy.context.view_layer.update()
    for nm, obj in (("Body", body), ("Dome", dome)):
        mw = obj.matrix_world
        wpts = [mw @ v.co for v in obj.data.vertices]
        print(
            f"[R5-D4] {nm}: tris={count_tris(obj)} "
            f"X=[{min(p.x for p in wpts):.3f},{max(p.x for p in wpts):.3f}] "
            f"Y=[{min(p.y for p in wpts):.3f},{max(p.y for p in wpts):.3f}] "
            f"Z=[{min(p.z for p in wpts):.3f},{max(p.z for p in wpts):.3f}]"
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    neck_empty.select_set(True)
    dome.select_set(True)
    bpy.context.view_layer.objects.active = body

    bpy.ops.export_scene.gltf(
        filepath=str(output_path),
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="JPEG",
        export_jpeg_quality=88,
    )
    mb = output_path.stat().st_size / (1024.0 * 1024.0)
    print(f"[R5-D4] EXPORTED: {output_path} ({mb:.2f} MB)")


def select_albedo_nodes_for_workbench() -> None:
    for mat in bpy.data.materials:
        if not mat.node_tree:
            continue
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue
        bc = bsdf.inputs.get("Base Color")
        if bc and bc.links and bc.links[0].from_node.type == "TEX_IMAGE":
            img_node = bc.links[0].from_node
            for n in mat.node_tree.nodes:
                n.select = False
            img_node.select = True
            mat.node_tree.nodes.active = img_node


def render_verification_previews(glb_path: Path, preview_dir: Path, tag: str) -> None:
    preview_dir.mkdir(parents=True, exist_ok=True)
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    bpy.context.view_layer.update()
    select_albedo_nodes_for_workbench()

    # Use Textured Workbench studio lighting so materials render cleanly without EEVEE shader compile overhead
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.render.resolution_x = 960
    sc.render.resolution_y = 960
    sc.display.shading.light = "STUDIO"
    sc.display.shading.color_type = "TEXTURE"
    sc.display.shading.show_backface_culling = False

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 48.0
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    sc.collection.objects.link(cam)
    sc.camera = cam

    def shoot(loc: Tuple[float, float, float], target: Tuple[float, float, float], name: str) -> None:
        cam.location = Vector(loc)
        cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = str(preview_dir / f"{tag}_{name}.png")
        bpy.ops.render.render(write_still=True)

    # Front (-Y in Blender = glTF +Z), Back (+Y in Blender)
    shoot((0.65, -2.15, 0.72), (0.0, 0.0, 0.54), "final_front")
    shoot((-0.75, 2.15, 0.72), (0.0, 0.0, 0.54), "final_back")

    dome = bpy.data.objects.get("AstromechDome")
    if dome is not None:
        dome.rotation_mode = "XYZ"
        dome.rotation_euler.z = math.radians(55.0)
        bpy.context.view_layer.update()
        shoot((0.75, -2.05, 0.80), (0.0, 0.0, 0.62), "final_dome_turned")


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Convert R2-D2 and R5-D4 astromech GLBs")
    parser.add_argument("--r2", default="", help="Input raw R2-D2 GLB path")
    parser.add_argument("--r5", default="", help="Input raw R5-D4 GLB path")
    parser.add_argument("--out-r2", default="", help="Output path for droid_r2.glb")
    parser.add_argument("--out-r5", default="", help="Output path for droid_r5.glb")
    parser.add_argument("--preview-dir", default="", help="Optional verification PNG folder")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    out_r2 = Path(args.out_r2) if args.out_r2 else (DEFAULT_HANGAR_DIR / "droid_r2.glb")
    out_r5 = Path(args.out_r5) if args.out_r5 else (DEFAULT_HANGAR_DIR / "droid_r5.glb")
    prev = Path(args.preview_dir) if args.preview_dir else None

    if args.r2:
        process_r2d2(Path(args.r2), out_r2)
        if prev is not None:
            render_verification_previews(out_r2, prev, "r2d2")

    if args.r5:
        process_r5d4(Path(args.r5), out_r5)
        if prev is not None:
            render_verification_previews(out_r5, prev, "r5d4")
