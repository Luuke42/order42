"""
Convert user-supplied Clone Wars Jedi Starfighter GLBs into optimized, flight-ready
game assets for Escape the Order 42:
  - public/assets/fotg/delta7b.glb (Anakin's Delta-7B Aethersprite, 8.00m length)
  - public/assets/fotg/eta2_yoda.glb (Yoda's Custom Eta-2 Actis, 4.65m length + landing gear node)

Both exports follow the repository glTF convention (export_yup=True):
  - Blender +X -> glTF +X (Right)
  - Blender -Y -> glTF +Z (Forward / Nose)
  - Blender +Z -> glTF +Y (Up)
"""

import argparse
import math
import sys
from collections import deque
from pathlib import Path
from typing import List, Optional, Tuple

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_FOTG_DIR = REPO_ROOT / "public" / "assets" / "fotg"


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


def downscale_images_and_calibrate_pbr(
    max_tex: int,
    metallic: float,
    roughness: float,
    specular: float,
) -> None:
    for im in bpy.data.images:
        w, h = im.size
        if w > max_tex or h > max_tex:
            scale = float(max_tex) / float(max(w, h))
            im.scale(max(64, int(round(w * scale))), max(64, int(round(h * scale))))
    for mat in bpy.data.materials:
        if not mat or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED":
                if not node.inputs["Metallic"].is_linked:
                    node.inputs["Metallic"].default_value = metallic
                if not node.inputs["Roughness"].is_linked:
                    node.inputs["Roughness"].default_value = roughness
                spec_inp = node.inputs.get("Specular IOR Level")
                if spec_inp is not None and not spec_inp.is_linked:
                    spec_inp.default_value = specular


def prune_small_components(bm: bmesh.types.BMesh, min_verts: int) -> int:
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


def process_delta7b(input_path: Path, output_path: Path) -> None:
    print(f"[Delta-7B] Importing {input_path} ...")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(input_path))
    meshes = bake_all_meshes()
    if not meshes:
        raise RuntimeError("No meshes found in Delta-7B GLB")

    hull = join_objects(meshes, "hull")
    me = hull.data

    # Weld chunk seams cleanly, rotate +X nose -> -Y (glTF +Z) and scale to 8.00 m length
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bm.to_mesh(me)
    bm.free()

    xform = Matrix.Scale(8.0, 4) @ Euler((0.0, 0.0, -math.pi * 0.5), "XYZ").to_matrix().to_4x4()
    me.transform(xform)
    me.update()

    # Re-center cleanly at (0, 0, 0)
    pts = np.array([list(v.co) for v in me.vertices], dtype=np.float64)
    center = 0.5 * (pts.min(axis=0) + pts.max(axis=0))
    me.transform(Matrix.Translation((-float(center[0]), -float(center[1]), -float(center[2]))))
    me.update()

    # Recess static baked blue R2 dome at (x=0, y=+1.65, z>0.22) into an open dorsal socket
    # so our live rotating sculpted R2-D2 AstromechDome seats flush with zero clipping!
    bm = bmesh.new()
    bm.from_mesh(me)
    recessed = 0
    for v in bm.verts:
        r_sock = math.hypot(v.co.x, v.co.y - 1.65)
        if r_sock < 0.255 and v.co.z > 0.20:
            t = max(0.0, min(1.0, (0.255 - r_sock) / 0.14))
            target_z = 0.21 - 0.06 * t
            if v.co.z > target_z:
                v.co.z = target_z
                recessed += 1
    print(f"[Delta-7B] Recessed {recessed} astromech socket vertices")
    bm.to_mesh(me)
    bm.free()
    me.update()

    decimate_object(hull, 24000)
    set_smooth_shading(hull)
    downscale_images_and_calibrate_pbr(max_tex=1280, metallic=0.24, roughness=0.42, specular=0.45)

    pts = np.array([list(v.co) for v in me.vertices], dtype=np.float64)
    gx, gy, gz = pts[:, 0], pts[:, 2], -pts[:, 1]
    print(
        f"[Delta-7B] tris={count_tris(hull)} glTF BOUNDS: "
        f"X=[{gx.min():.3f},{gx.max():.3f}] Y=[{gy.min():.3f},{gy.max():.3f}] Z=[{gz.min():.3f},{gz.max():.3f}]"
    )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    hull.select_set(True)
    bpy.context.view_layer.objects.active = hull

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
        export_jpeg_quality=82,
    )
    mb = output_path.stat().st_size / (1024.0 * 1024.0)
    print(f"[Delta-7B] EXPORTED: {output_path} ({mb:.2f} MB)")


def process_yoda_eta2(input_path: Path, output_path: Path) -> None:
    print(f"[Yoda Eta-2] Importing {input_path} ...")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(input_path))
    meshes = bake_all_meshes()
    if not meshes:
        raise RuntimeError("No meshes found in Yoda Starfighter GLB")

    raw_src = join_objects(meshes, "YodaRawSrc")
    me_raw = raw_src.data

    # Grab original 4K albedo texture before swapping to EMIT bake shader
    orig_img = None
    for m in me_raw.materials:
        if m and m.node_tree:
            for node in m.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image is not None:
                    orig_img = node.image
                    break
        if orig_img is not None:
            break
    if orig_img is None and len(bpy.data.images) > 0:
        orig_img = bpy.data.images[0]
    if orig_img is None:
        raise RuntimeError("No albedo image found in Yoda Starfighter GLB")

    # Drop stray high-Z floating dust faces (Z > 5.5 in raw scan coords) without welding UVs
    bm = bmesh.new()
    bm.from_mesh(me_raw)
    dust_faces = [f for f in bm.faces if f.calc_center_median().z > 5.5]
    if dust_faces:
        bmesh.ops.delete(bm, geom=dust_faces, context="FACES")
    print(f"[Yoda Eta-2] Removed {len(dust_faces)} high-Z stray dust faces")
    bm.to_mesh(me_raw)
    bm.free()
    me_raw.update()

    # Align forward axis (+X) and level roll using left/right forward fork tips
    pts = np.array([list(v.co) for v in me_raw.vertices], dtype=np.float64)
    cy0 = float(pts[:, 1].mean())
    m_pos = pts[:, 1] > cy0 + 0.5
    m_neg = pts[:, 1] < cy0 - 0.5
    t_pos = pts[m_pos][np.argmax(pts[m_pos, 0])]
    t_neg = pts[m_neg][np.argmax(pts[m_neg, 0])]
    dv_f = t_pos - t_neg
    yaw_rad = math.atan2(float(dv_f[0]), float(dv_f[1]))
    roll_rad = -math.atan2(float(dv_f[2]), math.hypot(float(dv_f[0]), float(dv_f[1])))
    align_q = Euler((roll_rad, 0.0, yaw_rad), "XYZ").to_matrix().to_4x4()
    me_raw.transform(align_q)
    me_raw.update()

    pts = np.array([list(v.co) for v in me_raw.vertices], dtype=np.float64)
    t_pos2 = align_q @ Vector(t_pos.tolist())
    t_neg2 = align_q @ Vector(t_neg.tolist())
    sym_y = 0.5 * (t_pos2.y + t_neg2.y)
    hull_pts = pts[pts[:, 2] > 1.25]
    cx_raw = 0.5 * float(hull_pts[:, 0].min() + hull_pts[:, 0].max())
    cz_raw = 0.5 * float(hull_pts[:, 2].min() + hull_pts[:, 2].max())
    length_raw = float(hull_pts[:, 0].max() - hull_pts[:, 0].min())
    scale = 4.65 / max(1e-6, length_raw)

    to_gltf_space = (
        Matrix.Scale(scale, 4)
        @ Euler((0.0, 0.0, -math.pi * 0.5), "XYZ").to_matrix().to_4x4()
        @ Matrix.Translation((-cx_raw, -sym_y, -cz_raw))
    )
    me_raw.transform(to_gltf_space)
    me_raw.update()

    # Build clean manifold decimated mesh (ignoring sharded source UVs) -> Smart UV Project -> Cycles EMIT bake
    clean_all = raw_src.copy()
    clean_all.data = raw_src.data.copy()
    clean_all.name = "YodaCleanAll"
    clean_all.data.name = "YodaCleanAll"
    clean_all.rotation_mode = "XYZ"
    clean_all.matrix_world = Matrix.Identity(4)
    bpy.context.scene.collection.objects.link(clean_all)

    bpy.ops.object.select_all(action="DESELECT")
    clean_all.select_set(True)
    bpy.context.view_layer.objects.active = clean_all
    try:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    except Exception:
        pass

    bm_c = bmesh.new()
    bm_c.from_mesh(clean_all.data)
    bmesh.ops.remove_doubles(bm_c, verts=bm_c.verts, dist=0.0006)
    bmesh.ops.recalc_face_normals(bm_c, faces=bm_c.faces)
    bm_c.to_mesh(clean_all.data)
    bm_c.free()
    clean_all.data.update()

    decimate_object(clean_all, 26000)
    clean_all.data.validate()
    set_smooth_shading(clean_all)

    # Create fresh contiguous UV atlas
    while len(clean_all.data.uv_layers) > 0:
        clean_all.data.uv_layers.remove(clean_all.data.uv_layers[0])
    clean_all.data.uv_layers.new(name="UVMap")
    bpy.ops.object.select_all(action="DESELECT")
    clean_all.select_set(True)
    bpy.context.view_layer.objects.active = clean_all
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Bake 4K raw albedo onto clean 1536x1536 atlas using deterministic 1-sample Cycles EMIT raycast
    emit_mat = bpy.data.materials.new("BakeSrcEmit")
    emit_mat.use_nodes = True
    nt_s = emit_mat.node_tree
    nt_s.nodes.clear()
    n_out_s = nt_s.nodes.new("ShaderNodeOutputMaterial")
    n_em_s = nt_s.nodes.new("ShaderNodeEmission")
    n_em_s.inputs["Strength"].default_value = 1.0
    n_tex_s = nt_s.nodes.new("ShaderNodeTexImage")
    n_tex_s.image = orig_img
    nt_s.links.new(n_tex_s.outputs["Color"], n_em_s.inputs["Color"])
    nt_s.links.new(n_em_s.outputs["Emission"], n_out_s.inputs["Surface"])
    raw_src.data.materials.clear()
    raw_src.data.materials.append(emit_mat)

    baked_img = bpy.data.images.new("YodaBakedAlbedo", width=1536, height=1536, alpha=False, float_buffer=False)
    baked_img.colorspace_settings.name = "sRGB"

    yoda_mat = bpy.data.materials.new("YodaEta2Mat")
    yoda_mat.use_nodes = True
    nt_d = yoda_mat.node_tree
    bsdf_d = next((n for n in nt_d.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf_d is None:
        bsdf_d = nt_d.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf_d.inputs["Metallic"].default_value = 0.22
    bsdf_d.inputs["Roughness"].default_value = 0.44
    spec_inp = bsdf_d.inputs.get("Specular IOR Level")
    if spec_inp is not None:
        spec_inp.default_value = 0.45
    n_tex_d = nt_d.nodes.new("ShaderNodeTexImage")
    n_tex_d.image = baked_img
    nt_d.links.new(n_tex_d.outputs["Color"], bsdf_d.inputs["Base Color"])
    for n in nt_d.nodes:
        n.select = False
    n_tex_d.select = True
    nt_d.nodes.active = n_tex_d
    clean_all.data.materials.clear()
    clean_all.data.materials.append(yoda_mat)

    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = 1
    sc.cycles.use_denoising = False
    sc.view_settings.view_transform = "Standard"

    bpy.ops.object.select_all(action="DESELECT")
    raw_src.select_set(True)
    clean_all.select_set(True)
    bpy.context.view_layer.objects.active = clean_all
    bpy.ops.object.bake(
        type="EMIT",
        use_selected_to_active=True,
        cage_extrusion=0.06,
        max_ray_distance=0.14,
        margin=6,
        use_clear=True,
    )
    baked_img.pack()

    bpy.data.objects.remove(raw_src, do_unlink=True)
    bpy.data.materials.remove(emit_mat, do_unlink=True)
    for im in list(bpy.data.images):
        if im != baked_img:
            bpy.data.images.remove(im, do_unlink=True)

    # Split clean baked airframe AFTER baking into flight hull + retracted landing gear
    z_gear_cut = (1.25 - cz_raw) * scale
    z_gear_cut_rear = (1.36 - cz_raw) * scale
    x_strut_half = 1.48 * scale
    y_rear_thresh = 1.55
    print(f"[Yoda Eta-2] yaw={math.degrees(yaw_rad):.2f} deg, scale={scale:.4f}, z_gear_cut={z_gear_cut:.3f}m")

    hull = clean_all
    hull.name = "hull"
    hull.data.name = "hull"
    gear = clean_all.copy()
    gear.data = clean_all.data.copy()
    gear.name = "gear"
    gear.data.name = "gear"
    gear.rotation_mode = "XYZ"
    gear.matrix_world = Matrix.Identity(4)
    bpy.context.scene.collection.objects.link(gear)

    def is_gear_face(fc: Vector, pad: float = 0.0) -> bool:
        if abs(fc.x) >= x_strut_half:
            return False
        if fc.z < z_gear_cut + pad:
            return True
        return fc.y > y_rear_thresh and fc.z < z_gear_cut_rear + pad

    bm_h = bmesh.new()
    bm_h.from_mesh(hull.data)
    drop_h = [f for f in bm_h.faces if is_gear_face(f.calc_center_median(), 0.0)]
    bmesh.ops.delete(bm_h, geom=drop_h, context="FACES")
    bm_h.to_mesh(hull.data)
    bm_h.free()
    hull.data.update()

    bm_g = bmesh.new()
    bm_g.from_mesh(gear.data)
    drop_g = [f for f in bm_g.faces if not is_gear_face(f.calc_center_median(), 0.04 * scale)]
    bmesh.ops.delete(bm_g, geom=drop_g, context="FACES")
    bm_g.to_mesh(gear.data)
    bm_g.free()
    gear.data.update()

    set_smooth_shading(hull)
    set_smooth_shading(gear)

    for nm, obj in (("hull", hull), ("gear", gear)):
        pts_o = np.array([list(v.co) for v in obj.data.vertices], dtype=np.float64)
        gx, gy, gz = pts_o[:, 0], pts_o[:, 2], -pts_o[:, 1]
        print(
            f"[Yoda Eta-2] {nm}: verts={len(obj.data.vertices)} tris={count_tris(obj)} glTF BOUNDS: "
            f"X=[{gx.min():.3f},{gx.max():.3f}] Y=[{gy.min():.3f},{gy.max():.3f}] Z=[{gz.min():.3f},{gz.max():.3f}]"
        )

    # Measure exact glTF weapon tips, rear twin main engines, and open dorsal astromech well
    pts_h = np.array([list(v.co) for v in hull.data.vertices], dtype=np.float64)
    gx, gy, gz = pts_h[:, 0], pts_h[:, 2], -pts_h[:, 1]
    for s_val, nm in ((1.0, "+X"), (-1.0, "-X")):
        m_tip = (gz > 1.85) & (gx * s_val > 0.35)
        if m_tip.any():
            idx = int(np.argmax(gz[m_tip]))
            print(f"[Yoda Eta-2] Cannon {nm}: ({gx[m_tip][idx]:+.3f}, {gy[m_tip][idx]:+.3f}, {gz[m_tip][idx]:+.3f})")
        m_eng = (gz < -1.55) & (gx * s_val > 0.12) & (gx * s_val < 0.72) & (gy > -0.78) & (gy < -0.10)
        if m_eng.any():
            print(
                f"[Yoda Eta-2] Engine {nm}: X={gx[m_eng].mean():+.3f} Y={gy[m_eng].mean():+.3f} Z={gz[m_eng].min():+.3f}"
            )
    m_well = (np.abs(gx) < 0.32) & (gz >= -1.65) & (gz <= -0.70) & (gy > 0.15)
    if m_well.any():
        print(
            f"[Yoda Eta-2] Dorsal bay: X=[{gx[m_well].min():+.3f},{gx[m_well].max():+.3f}] "
            f"Y_p25={np.percentile(gy[m_well],25):+.3f} Y_max={gy[m_well].max():+.3f} "
            f"Z=[{gz[m_well].min():+.3f},{gz[m_well].max():+.3f}]"
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    hull.select_set(True)
    gear.select_set(True)
    bpy.context.view_layer.objects.active = hull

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
        export_jpeg_quality=85,
    )
    mb = output_path.stat().st_size / (1024.0 * 1024.0)
    print(f"[Yoda Eta-2] EXPORTED: {output_path} ({mb:.2f} MB)")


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


def render_verification_previews(glb_path: Path, preview_dir: Path, tag: str, span: float) -> None:
    preview_dir.mkdir(parents=True, exist_ok=True)
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    bpy.context.view_layer.update()
    select_albedo_nodes_for_workbench()

    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.render.resolution_x = 960
    sc.render.resolution_y = 720
    sc.display.shading.light = "STUDIO"
    sc.display.shading.color_type = "TEXTURE"
    sc.display.shading.show_backface_culling = False

    cam_d = bpy.data.cameras.new("PreviewCam")
    cam_d.lens = 45.0
    cam = bpy.data.objects.new("PreviewCam", cam_d)
    sc.collection.objects.link(cam)
    sc.camera = cam

    def shoot(loc: Tuple[float, float, float], target: Tuple[float, float, float], suf: str) -> None:
        cam.location = Vector(loc)
        cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = str(preview_dir / f"{tag}_{suf}.png")
        bpy.ops.render.render(write_still=True)

    gear_obj = bpy.data.objects.get("gear")
    if gear_obj is not None:
        gear_obj.hide_render = False
        shoot((-span * 1.45, -span * 0.25, -span * 0.10), (0.0, 0.0, -span * 0.04), "final_parked_side")
        gear_obj.hide_render = True

    shoot((span * 0.95, -span * 1.20, span * 0.65), (0.0, 0.0, 0.0), "final_3q_front")
    shoot((0.0, 0.0, span * 1.75), (0.0, 0.0, 0.0), "final_top")
    shoot((-span * 1.45, 0.0, span * 0.08), (0.0, 0.0, 0.0), "final_flight_side")


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Convert Clone Wars Jedi Starfighter GLBs")
    parser.add_argument("--delta7b", default="", help="Input Anakin Delta-7B GLB path")
    parser.add_argument("--yoda", default="", help="Input Yoda Eta-2 GLB path")
    parser.add_argument("--out-delta7b", default="", help="Output path for delta7b.glb")
    parser.add_argument("--out-yoda", default="", help="Output path for eta2_yoda.glb")
    parser.add_argument("--preview-dir", default="", help="Optional verification PNG folder")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    out_d7b = Path(args.out_delta7b) if args.out_delta7b else (DEFAULT_FOTG_DIR / "delta7b.glb")
    out_yoda = Path(args.out_yoda) if args.out_yoda else (DEFAULT_FOTG_DIR / "eta2_yoda.glb")
    prev = Path(args.preview_dir) if args.preview_dir else None

    if args.delta7b:
        process_delta7b(Path(args.delta7b), out_d7b)
        if prev is not None:
            render_verification_previews(out_d7b, prev, "delta7b", 7.8)

    if args.yoda:
        process_yoda_eta2(Path(args.yoda), out_yoda)
        if prev is not None:
            render_verification_previews(out_yoda, prev, "yoda_eta2", 4.8)
