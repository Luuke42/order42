"""
AAA Podracers & Racetrack Architecture Blender 5.3 Generator for Escape the Order.

Generates:
  - 6 playable/AI podracer GLBs in public/assets/podracers/pod_<id>.glb
    Exported child objects: CockpitPod, EngineL, EngineR, FanL, FanR (+Y up, +Z forward)
  - 6 racetrack architecture GLBs in public/assets/podracers/tracks/track_<name>.glb

Strict conventions:
  - Blender -Y = glTF +Z (forward), Blender +Z = glTF +Y (up), Blender +X = glTF +X (right)
  - Open cockpit tub kept clear inside x=[-0.34..0.34], y=[-0.44..0.60], z > -0.18
  - Cycles fast emit + normal + AO bake packed as 1024x1024/768x768 single atlas per asset
  - Repo-relative paths only, 100% 7-bit ASCII
"""

import argparse
import math
import os
import shutil
import tempfile
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import bmesh
import bpy
import mathutils
import numpy as np

REPO_ROOT = Path(__file__).resolve().parent.parent
POD_DIR = REPO_ROOT / "public" / "assets" / "podracers"
TRACK_DIR = POD_DIR / "tracks"
TMP_BAKE_DIR = Path(tempfile.gettempdir()) / "order42_pod_bake"


# ---------------------------------------------------------------------------
# Core Scene & Baking Utilities
# ---------------------------------------------------------------------------


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_bsdf_input(bsdf: bpy.types.Node, names: Sequence[str], val) -> None:
    for nm in names:
        sock = bsdf.inputs.get(nm)
        if sock is not None:
            try:
                sock.default_value = val
                return
            except Exception:
                pass


def image_to_numpy(img: bpy.types.Image) -> np.ndarray:
    w, h = img.size
    arr = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    return arr.reshape((h, w, 4))


def save_numpy_image(arr_hwc: np.ndarray, path: Path, quality: int = 90) -> None:
    h, w, c = arr_hwc.shape
    if c == 3:
        rgba = np.ones((h, w, 4), dtype=np.float32)
        rgba[:, :, :3] = np.clip(arr_hwc, 0.0, 1.0)
    else:
        rgba = np.clip(arr_hwc, 0.0, 1.0)
    tmp = bpy.data.images.new("_tmp_save", width=w, height=h, alpha=False)
    tmp.pixels.foreach_set(rgba.ravel())
    tmp.filepath_raw = str(path)
    tmp.file_format = "JPEG"
    scene = bpy.context.scene
    prev_q = scene.render.image_settings.quality
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = quality
    tmp.save()
    scene.render.image_settings.quality = prev_q
    bpy.data.images.remove(tmp)


def configure_cycles(samples: int = 2) -> None:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False


def make_pbr_mat(
    name: str,
    color: Tuple[float, float, float],
    metallic: float = 0.72,
    roughness: float = 0.34,
    emit: Optional[Tuple[float, float, float]] = None,
    emit_strength: float = 0.0,
    noise_scale: float = 4.5,
    wear: float = 0.14,
    strata: bool = False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")

    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = noise_scale
    noise.inputs["Detail"].default_value = 7.0
    noise.inputs["Roughness"].default_value = 0.62

    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.feature = "DISTANCE_TO_EDGE"
    vor.distance = "MANHATTAN"
    vor.inputs["Scale"].default_value = max(1.2, noise_scale * 0.42)
    vor.inputs["Randomness"].default_value = 0.08 if not strata else 0.72

    if strata:
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (1.0, 1.0, 6.2)
        nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
        nt.links.new(mp.outputs["Vector"], noise.inputs["Vector"])
        nt.links.new(mp.outputs["Vector"], vor.inputs["Vector"])
    else:
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])

    # Panel seam edge crease / stratification modulation
    seam_ramp = nt.nodes.new("ShaderNodeValToRGB")
    seam_ramp.color_ramp.elements[0].position = 0.0
    seam_ramp.color_ramp.elements[0].color = (0.45, 0.45, 0.45, 1.0)
    seam_ramp.color_ramp.elements[1].position = 0.055 if not strata else 0.25
    seam_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(vor.outputs["Distance"], seam_ramp.inputs["Fac"])

    mix_col = nt.nodes.new("ShaderNodeMix")
    mix_col.data_type = "RGBA"
    mix_col.inputs["Factor"].default_value = min(0.45, wear)
    c_lo = (max(0.0, color[0] * 0.72), max(0.0, color[1] * 0.72), max(0.0, color[2] * 0.72), 1.0)
    c_hi = (min(1.0, color[0] * 1.12), min(1.0, color[1] * 1.12), min(1.0, color[2] * 1.12), 1.0)
    mix_col.inputs[6].default_value = c_lo
    mix_col.inputs[7].default_value = c_hi
    nt.links.new(noise.outputs["Fac"], mix_col.inputs["Factor"])

    mult = nt.nodes.new("ShaderNodeMix")
    mult.data_type = "RGBA"
    mult.blend_type = "MULTIPLY"
    mult.inputs["Factor"].default_value = 0.28 if not strata else 0.36
    nt.links.new(mix_col.outputs[2], mult.inputs[6])
    nt.links.new(seam_ramp.outputs["Color"], mult.inputs[7])
    nt.links.new(mult.outputs[2], bsdf.inputs["Base Color"])

    # Roughness variation from noise + panel seams
    r_map = nt.nodes.new("ShaderNodeMapRange")
    r_map.inputs["To Min"].default_value = max(0.08, roughness - 0.10)
    r_map.inputs["To Max"].default_value = min(0.96, roughness + 0.14)
    nt.links.new(noise.outputs["Fac"], r_map.inputs["Value"])
    nt.links.new(r_map.outputs["Result"], bsdf.inputs["Roughness"])

    set_bsdf_input(bsdf, ("Metallic",), metallic)

    # Normal micro-relief bump from Voronoi + Noise
    b_mix = nt.nodes.new("ShaderNodeMath")
    b_mix.operation = "MULTIPLY_ADD"
    nt.links.new(seam_ramp.outputs["Color"], b_mix.inputs[0])
    b_mix.inputs[1].default_value = 0.55
    nt.links.new(noise.outputs["Fac"], b_mix.inputs[2])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.22 if not strata else 0.55
    bump.inputs["Distance"].default_value = 0.015 if not strata else 0.08
    nt.links.new(b_mix.outputs["Value"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    if emit is not None and emit_strength > 0.01:
        set_bsdf_input(bsdf, ("Emission Color", "Emission"), (*emit, 1.0))
        set_bsdf_input(bsdf, ("Emission Strength",), emit_strength)

    return mat


def new_prim(
    kind: str,
    loc: Tuple[float, float, float],
    rot: Tuple[float, float, float],
    scale: Tuple[float, float, float],
    mat: bpy.types.Material,
    segs: int = 16,
    radius1: float = 1.0,
    radius2: float = 1.0,
    depth: float = 2.0,
    hollow: bool = False,
    wall_t: float = 0.065,
) -> bpy.types.Object:
    if kind == "BOX":
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    elif kind == "CYL":
        bpy.ops.mesh.primitive_cylinder_add(vertices=segs, radius=radius1, depth=depth, location=loc, rotation=rot)
    elif kind == "CONE":
        fill_mode = "NOTHING" if hollow else "NGON"
        bpy.ops.mesh.primitive_cone_add(
            vertices=segs,
            radius1=radius1,
            radius2=radius2,
            depth=depth,
            end_fill_type=fill_mode,
            location=loc,
            rotation=rot,
        )
    elif kind == "SPHERE":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=max(8, segs // 2), radius=radius1, location=loc, rotation=rot)
    elif kind == "TORUS":
        bpy.ops.mesh.primitive_torus_add(major_segments=segs, minor_segments=max(8, segs // 2), major_radius=radius1, minor_radius=radius2, location=loc, rotation=rot)
    else:
        raise ValueError(f"Unknown primitive kind: {kind}")

    obj = bpy.context.active_object
    if kind == "BOX":
        obj.scale = scale
    elif scale != (1, 1, 1) and scale != (1.0, 1.0, 1.0):
        obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if hollow and kind == "CONE":
        sol = obj.modifiers.new("Solidify", "SOLIDIFY")
        sol.thickness = wall_t
        sol.offset = -1.0
        sol.use_rim = True
        bpy.ops.object.modifier_apply(modifier=sol.name)
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)
    return obj


def new_arched_ring_segment(
    inner_r: float,
    outer_r: float,
    depth_y: float,
    loc: Tuple[float, float, float],
    mat: bpy.types.Material,
    segs: int = 18,
    ang_start: float = 0.0,
    ang_end: float = math.pi,
    split_x: bool = True,
) -> bpy.types.Object:
    """Build an arch ribbon extruded along Y around local XZ centered at loc."""
    bm = bmesh.new()
    v_rings = []
    for i in range(segs + 1):
        t = i / segs
        a = ang_start + (ang_end - ang_start) * t
        ca, sa = math.cos(a), math.sin(a)
        v_in_f = bm.verts.new((ca * inner_r, -depth_y * 0.5, sa * inner_r))
        v_out_f = bm.verts.new((ca * outer_r, -depth_y * 0.5, sa * outer_r))
        v_in_b = bm.verts.new((ca * inner_r, depth_y * 0.5, sa * inner_r))
        v_out_b = bm.verts.new((ca * outer_r, depth_y * 0.5, sa * outer_r))
        v_rings.append((v_in_f, v_out_f, v_in_b, v_out_b))

    for i in range(segs):
        a0, a1, a2, a3 = v_rings[i]
        b0, b1, b2, b3 = v_rings[i + 1]
        bm.faces.new((a0, a1, b1, b0))
        bm.faces.new((a3, a2, b2, b3))
        bm.faces.new((a2, a0, b0, b2))
        bm.faces.new((a1, a3, b3, b1))

    # End caps
    s0, s1, s2, s3 = v_rings[0]
    bm.faces.new((s2, s3, s1, s0))
    e0, e1, e2, e3 = v_rings[-1]
    bm.faces.new((e0, e1, e3, e2))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("ArchSeg")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("ArchSeg", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    if not split_x:
        obj.rotation_euler = (0.0, math.pi * 0.5, 0.0)
    obj.data.materials.append(mat)
    return obj


def join_bevel_triangulate(
    parts: List[bpy.types.Object],
    name: str,
    bevel_w: float = 0.0,
    split_deg: float = 42.0,
) -> bpy.types.Object:
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    if obj.data:
        obj.data.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    if bevel_w > 0.0:
        bev = obj.modifiers.new("Bevel", "BEVEL")
        bev.width = bevel_w
        bev.segments = 2
        bev.limit_method = "ANGLE"
        bev.angle_limit = math.radians(34.0)
        bpy.ops.object.modifier_apply(modifier=bev.name)

    bpy.ops.object.shade_smooth()
    es = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
    es.split_angle = math.radians(split_deg)
    bpy.ops.object.modifier_apply(modifier=es.name)

    tri = obj.modifiers.new("Triangulate", "TRIANGULATE")
    tri.quad_method = "BEAUTY"
    tri.ngon_method = "BEAUTY"
    bpy.ops.object.modifier_apply(modifier=tri.name)

    bpy.context.scene.cursor.location = (0, 0, 0)
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    return obj


def bake_shared_atlas_and_split(
    parts_by_name: List[Tuple[str, bpy.types.Object]],
    tex_size: int,
    tag: str,
    ao_samples: int = 8,
) -> List[bpy.types.Object]:
    """
    Tag each part with a bmesh integer face layer, join into one unified mesh,
    smart-project once so all parts share one 0..1 non-overlapping UV atlas,
    fast-bake BASE/ROUGH/METAL/EMIT/NORMAL/AO into one Principled BSDF material,
    then cleanly split back into the original named objects.
    """
    TMP_BAKE_DIR.mkdir(parents=True, exist_ok=True)
    unified_objs: List[bpy.types.Object] = []

    for pid, (nm, obj) in enumerate(parts_by_name):
        obj.name = nm
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        layer = bm.faces.layers.int.get("part_pid") or bm.faces.layers.int.new("part_pid")
        for f in bm.faces:
            f[layer] = pid
        bm.to_mesh(obj.data)
        bm.free()
        unified_objs.append(obj)

    if len(unified_objs) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for uo in unified_objs:
            uo.select_set(True)
        bpy.context.view_layer.objects.active = unified_objs[0]
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    me = joined.data
    if not me.uv_layers:
        me.uv_layers.new(name="UVMap")
    me.uv_layers.active_index = 0

    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = joined
    joined.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(58.0), island_margin=0.012)
    bpy.ops.object.mode_set(mode="OBJECT")

    img_albedo = bpy.data.images.new(f"{tag}_Albedo", width=tex_size, height=tex_size)
    img_rough = bpy.data.images.new(f"{tag}_Rough", width=tex_size, height=tex_size)
    img_rough.colorspace_settings.name = "Non-Color"
    img_metal = bpy.data.images.new(f"{tag}_Metal", width=tex_size, height=tex_size)
    img_metal.colorspace_settings.name = "Non-Color"
    img_norm = bpy.data.images.new(f"{tag}_Norm", width=tex_size, height=tex_size)
    img_norm.colorspace_settings.name = "Non-Color"
    img_ao = bpy.data.images.new(f"{tag}_AO", width=tex_size, height=tex_size)
    img_ao.colorspace_settings.name = "Non-Color"
    img_emit = bpy.data.images.new(f"{tag}_Emit", width=tex_size, height=tex_size)

    mat_records = []
    seen_mats = set()
    any_emit = False
    for slot in joined.material_slots:
        mat = slot.material
        if not mat or not mat.node_tree:
            continue
        mid = mat.as_pointer()
        if mid in seen_mats:
            continue
        seen_mats.add(mid)
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        out_node = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
        if out_node is None:
            out_node = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        if bsdf is None or out_node is None:
            continue
        es = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
        estr = bsdf.inputs.get("Emission Strength")
        if es and (es.is_linked or max(es.default_value[:3]) > 0.02):
            if estr is None or estr.is_linked or float(estr.default_value) > 0.01:
                any_emit = True
        bn = nt.nodes.new("ShaderNodeTexImage")
        bn.name = "_BakeTarget"
        for n in nt.nodes:
            n.select = False
        bn.select = True
        nt.nodes.active = bn
        orig_surf = out_node.inputs["Surface"].links[0].from_socket if out_node.inputs["Surface"].is_linked else None
        mat_records.append((nt, bsdf, out_node, bn, orig_surf))

    def restore_surface() -> None:
        for nt, _, out_node, _, orig_surf in mat_records:
            for lk in list(out_node.inputs["Surface"].links):
                nt.links.remove(lk)
            if orig_surf is not None:
                nt.links.new(orig_surf, out_node.inputs["Surface"])

    temp_nodes = []

    def clear_temp() -> None:
        for nt, node in temp_nodes:
            try:
                nt.nodes.remove(node)
            except Exception:
                pass
        temp_nodes.clear()

    def wire_emit(chan: str) -> None:
        for nt, bsdf, out_node, _, _ in mat_records:
            em = nt.nodes.new("ShaderNodeEmission")
            temp_nodes.append((nt, em))
            for lk in list(out_node.inputs["Surface"].links):
                nt.links.remove(lk)
            nt.links.new(em.outputs["Emission"], out_node.inputs["Surface"])
            if chan == "BASE":
                s = bsdf.inputs.get("Base Color")
                if s and s.is_linked:
                    nt.links.new(s.links[0].from_socket, em.inputs["Color"])
                elif s:
                    em.inputs["Color"].default_value = tuple(s.default_value)
                em.inputs["Strength"].default_value = 1.0
            elif chan == "ROUGH":
                s = bsdf.inputs.get("Roughness")
                if s and s.is_linked:
                    nt.links.new(s.links[0].from_socket, em.inputs["Color"])
                else:
                    v = float(s.default_value) if s else 0.5
                    em.inputs["Color"].default_value = (v, v, v, 1.0)
                em.inputs["Strength"].default_value = 1.0
            elif chan == "METAL":
                s = bsdf.inputs.get("Metallic")
                if s and s.is_linked:
                    nt.links.new(s.links[0].from_socket, em.inputs["Color"])
                else:
                    v = float(s.default_value) if s else 0.0
                    em.inputs["Color"].default_value = (v, v, v, 1.0)
                em.inputs["Strength"].default_value = 1.0
            elif chan == "EMIT":
                es = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
                estr = bsdf.inputs.get("Emission Strength")
                sv = float(estr.default_value) if (estr and not estr.is_linked) else 1.0
                if es and es.is_linked and sv > 0.001:
                    nt.links.new(es.links[0].from_socket, em.inputs["Color"])
                    em.inputs["Strength"].default_value = min(sv, 2.0)
                elif es and max(es.default_value[:3]) > 0.01 and sv > 0.001:
                    em.inputs["Color"].default_value = tuple(es.default_value)
                    em.inputs["Strength"].default_value = min(sv, 2.0)
                else:
                    em.inputs["Color"].default_value = (0.0, 0.0, 0.0, 1.0)
                    em.inputs["Strength"].default_value = 0.0

    def do_bake(btype: str, target_img: bpy.types.Image) -> None:
        for _, _, _, bn, _ in mat_records:
            bn.image = target_img
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = joined
        joined.select_set(True)
        bpy.context.scene.render.bake.use_pass_direct = False
        bpy.context.scene.render.bake.use_pass_indirect = False
        bpy.context.scene.render.bake.use_pass_color = True
        bpy.context.scene.render.bake.margin = 6
        bpy.ops.object.bake(type=btype)

    if mat_records:
        try:
            configure_cycles(samples=2)
            wire_emit("BASE")
            do_bake("EMIT", img_albedo)
            clear_temp()

            wire_emit("ROUGH")
            do_bake("EMIT", img_rough)
            clear_temp()

            wire_emit("METAL")
            do_bake("EMIT", img_metal)
            clear_temp()

            if any_emit:
                wire_emit("EMIT")
                do_bake("EMIT", img_emit)
                clear_temp()

            restore_surface()
            configure_cycles(samples=6)
            do_bake("NORMAL", img_norm)

            configure_cycles(samples=ao_samples)
            do_bake("AO", img_ao)
        finally:
            clear_temp()
            restore_surface()
            for nt, _, _, bn, _ in mat_records:
                try:
                    nt.nodes.remove(bn)
                except Exception:
                    pass

        a_arr = image_to_numpy(img_albedo)[:, :, :3]
        ao_arr = image_to_numpy(img_ao)[:, :, 0]
        r_arr = image_to_numpy(img_rough)[:, :, 0]
        m_arr = image_to_numpy(img_metal)[:, :, 0]
        n_arr = image_to_numpy(img_norm)[:, :, :3]

        a_lit = np.clip(a_arr * (0.76 + 0.24 * ao_arr[:, :, None]), 0.0, 1.0).astype(np.float32)
        orm_arr = np.stack([ao_arr, r_arr, m_arr], axis=2).astype(np.float32)

        a_file = TMP_BAKE_DIR / f"{tag}_albedo.jpg"
        n_file = TMP_BAKE_DIR / f"{tag}_normal.jpg"
        orm_file = TMP_BAKE_DIR / f"{tag}_orm.jpg"
        e_file = TMP_BAKE_DIR / f"{tag}_emit.jpg"

        save_numpy_image(a_lit, a_file, quality=88)
        save_numpy_image(n_arr, n_file, quality=92)
        save_numpy_image(orm_arr, orm_file, quality=88)
        emit_signal = False
        if any_emit:
            e_arr = image_to_numpy(img_emit)[:, :, :3]
            if float(e_arr.max()) > 0.04:
                save_numpy_image(e_arr, e_file, quality=88)
                emit_signal = True

        unified = bpy.data.materials.new(name=f"{tag}_PBR")
        unified.use_nodes = True
        nt = unified.node_tree
        bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")

        ta = nt.nodes.new("ShaderNodeTexImage")
        ta.image = bpy.data.images.load(str(a_file))
        ta.image.colorspace_settings.name = "sRGB"
        nt.links.new(ta.outputs["Color"], bsdf.inputs["Base Color"])

        torm = nt.nodes.new("ShaderNodeTexImage")
        torm.image = bpy.data.images.load(str(orm_file))
        torm.image.colorspace_settings.name = "Non-Color"
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(torm.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = bpy.data.images.load(str(n_file))
        tn.image.colorspace_settings.name = "Non-Color"
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 1.0
        nt.links.new(tn.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

        if emit_signal:
            te = nt.nodes.new("ShaderNodeTexImage")
            te.image = bpy.data.images.load(str(e_file))
            te.image.colorspace_settings.name = "sRGB"
            em_sock = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
            if em_sock is not None:
                nt.links.new(te.outputs["Color"], em_sock)
            set_bsdf_input(bsdf, ("Emission Strength",), 1.8)

        joined.data.materials.clear()
        joined.data.materials.append(unified)

    for tmp_img in (img_albedo, img_rough, img_metal, img_norm, img_ao, img_emit):
        try:
            bpy.data.images.remove(tmp_img)
        except Exception:
            pass

    if len(parts_by_name) == 1:
        joined.name = parts_by_name[0][0]
        return [joined]

    # Split back by part_pid via bmesh
    bm_full = bmesh.new()
    bm_full.from_mesh(joined.data)
    out_objs: List[bpy.types.Object] = []
    mats = list(joined.data.materials)

    for pid, (nm, _) in enumerate(parts_by_name):
        bm_sub = bm_full.copy()
        layer = bm_sub.faces.layers.int.get("part_pid")
        if layer is not None:
            del_faces = [f for f in bm_sub.faces if f[layer] != pid]
            if del_faces:
                bmesh.ops.delete(bm_sub, geom=del_faces, context="FACES")
            loose_verts = [v for v in bm_sub.verts if not v.link_faces]
            if loose_verts:
                bmesh.ops.delete(bm_sub, geom=loose_verts, context="VERTS")
            bm_sub.faces.layers.int.remove(layer)
        sub_mesh = bpy.data.meshes.new(nm)
        bm_sub.to_mesh(sub_mesh)
        bm_sub.free()
        for m in mats:
            sub_mesh.materials.append(m)
        sub_obj = bpy.data.objects.new(nm, sub_mesh)
        bpy.context.scene.collection.objects.link(sub_obj)
        out_objs.append(sub_obj)

    bm_full.free()
    bpy.data.objects.remove(joined, do_unlink=True)
    return out_objs


def export_glb(out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.file.pack_all()
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=True,
        export_materials="EXPORT",
        export_image_format="JPEG",
        export_jpeg_quality=88,
    )
    print(f"[OK] Exported {out_path.name} ({out_path.stat().st_size / 1024:.1f} KB)")


# ---------------------------------------------------------------------------
# 1. AAA Podracers (6 Playable / AI Racers)
# ---------------------------------------------------------------------------


def build_turbine_fan(rad: float, blade_cnt: int, mat_hub: bpy.types.Material, mat_blade: bpy.types.Material) -> List[bpy.types.Object]:
    """Centered at (0,0,0), disc in Blender X-Z plane so glTF Z-rotation spins coaxially inside intake."""
    parts: List[bpy.types.Object] = []
    parts.append(new_prim("CONE", (0, -0.05, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), mat_hub, segs=16, radius1=rad * 0.34, radius2=0.04, depth=0.28))
    parts.append(new_prim("CYL", (0, 0.04, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), mat_hub, segs=16, radius1=rad * 0.34, depth=0.14))
    for i in range(blade_cnt):
        ang = (i / blade_cnt) * math.pi * 2.0
        ca, sa = math.cos(ang), math.sin(ang)
        mid_r = rad * 0.58
        parts.append(
            new_prim(
                "BOX",
                (ca * mid_r, 0.0, sa * mid_r),
                (0.0, 0.38, ang),
                (rad * 0.66, 0.035, rad * 0.17),
                mat_blade,
            )
        )
    return parts


def build_cockpit_pod(
    rid: str,
    m_pri: bpy.types.Material,
    m_sec: bpy.types.Material,
    m_steel: bpy.types.Material,
    m_dark: bpy.types.Material,
    m_glow: bpy.types.Material,
) -> List[bpy.types.Object]:
    """
    Open-top Podracer cockpit tub facing Blender -Y (glTF +Z).
    CRITICAL: keep x in [-0.34..0.34], y in [-0.44..0.60], z > -0.18 unobstructed for Mace/pilot!
    """
    p: List[bpy.types.Object] = []

    # Under-tub fuselage floor & tapered forward prow (ahead of y = -0.52)
    p.append(new_prim("BOX", (0, 0.05, -0.34), (0, 0, 0), (0.86, 1.48, 0.24), m_dark))
    p.append(new_prim("BOX", (0, 0.02, -0.21), (0, 0, 0), (0.72, 1.24, 0.06), m_dark))
    # Nose prow (Blender y = -0.56..-1.72 -> glTF z = +0.56..+1.72)
    p.append(new_prim("CONE", (0, -1.06, -0.14), (math.pi * 0.5, math.pi * 0.25, 0), (0.98, 1.0, 0.58), m_pri, segs=4, radius1=0.62, radius2=0.18, depth=1.36))
    p.append(new_prim("BOX", (0, -0.78, -0.02), (0.14, 0, 0), (0.64, 0.56, 0.20), m_sec))
    # Illuminated telemetry HUD console on dash lip (y = -0.54)
    p.append(new_prim("BOX", (0, -0.54, 0.08), (-0.42, 0, 0), (0.42, 0.08, 0.14), m_dark))
    p.append(new_prim("BOX", (0, -0.51, 0.10), (-0.42, 0, 0), (0.34, 0.03, 0.09), m_glow))

    # Raised armored side sills & curved side thruster fairings (|x| >= 0.43 so seat stays open!)
    for sx in (-1, 1):
        p.append(new_prim("BOX", (sx * 0.47, 0.06, -0.10), (0, sx * -0.12, 0), (0.14, 1.38, 0.34), m_pri))
        p.append(new_prim("CYL", (sx * 0.56, -0.15, -0.14), (math.pi * 0.5, 0, 0), (0.85, 1.0, 1.15), m_sec, segs=12, radius1=0.14, depth=1.45))
        # Forward control cable tow-brackets
        p.append(new_prim("CYL", (sx * 0.46, -0.86, -0.04), (math.pi * 0.5, sx * 0.22, 0), (1, 1, 1), m_steel, segs=10, radius1=0.05, depth=0.52))
        p.append(new_prim("TORUS", (sx * 0.52, -1.08, -0.02), (math.pi * 0.5, 0, 0), (1, 1, 1), m_steel, segs=12, radius1=0.065, radius2=0.022))

    # Low aft seat headrest spine & armored bulkhead (y >= 0.66 -> glTF z <= -0.66)
    p.append(new_prim("BOX", (0, 0.72, 0.02), (-0.18, 0, 0), (0.68, 0.26, 0.52), m_pri))
    p.append(new_prim("CONE", (0, 1.18, -0.06), (-math.pi * 0.5, math.pi * 0.25, 0), (1.0, 1.0, 0.72), m_sec, segs=4, radius1=0.52, radius2=0.22, depth=0.92))
    p.append(new_prim("CYL", (0, 1.62, -0.08), (math.pi * 0.5, 0, 0), (1, 1, 1), m_glow, segs=14, radius1=0.14, depth=0.12))

    # Tail stabilizer fins (pushed well behind y >= 0.65 & |x| >= 0.48)
    fin_cant = 0.34 if rid != "gasgano" else 0.78
    fin_h = 0.74 if rid != "mars_guo" else 0.88
    for sx in (-1, 1):
        p.append(new_prim("BOX", (sx * 0.58, 0.96, 0.24), (0.28, sx * fin_cant, sx * -0.10), (0.07, 0.76, fin_h), m_sec))
        p.append(new_prim("BOX", (sx * 0.68, 1.02, 0.48), (0.30, sx * fin_cant, 0), (0.05, 0.42, 0.14), m_steel))

    # Racer-specific pod silhouettes
    if rid == "sebulba":
        for sx in (-1, 1):
            p.append(new_prim("BOX", (sx * 0.66, -0.62, -0.12), (0, 0, sx * -0.26), (0.26, 1.15, 0.22), m_sec))
    elif rid == "gasgano":
        p.append(new_prim("CONE", (0, -1.68, -0.16), (math.pi * 0.5, 0, 0), (0.65, 1.0, 0.45), m_steel, segs=8, radius1=0.22, radius2=0.04, depth=0.85))
        for sx in (-1, 1):
            p.append(new_prim("BOX", (sx * 0.72, 0.22, -0.16), (0, sx * 0.12, sx * 0.42), (0.58, 0.95, 0.06), m_pri))
    elif rid == "quadinaros":
        for sx in (-1, 1):
            p.append(new_prim("BOX", (sx * 0.60, 0.12, -0.18), (0, 0, 0), (0.24, 1.12, 0.44), m_sec))
    elif rid == "mawhonic":
        for sx in (-1, 1):
            p.append(new_prim("CONE", (sx * 0.36, -1.35, -0.10), (math.pi * 0.5, 0, sx * 0.14), (1, 1, 0.7), m_steel, segs=8, radius1=0.14, radius2=0.03, depth=0.95))

    return p


def build_single_turbine(
    rid: str,
    side: int,
    offset: Tuple[float, float, float],
    scale: float,
    m_pri: bpy.types.Material,
    m_sec: bpy.types.Material,
    m_steel: bpy.types.Material,
    m_dark: bpy.types.Material,
    m_bronze: bpy.types.Material,
    m_glow: bpy.types.Material,
    include_static_fan: bool = False,
) -> List[bpy.types.Object]:
    ox, oy, oz = offset
    r = 0.54 * scale
    L = 3.25 * scale
    p: List[bpy.types.Object] = []

    def tr(dx, dy, dz):
        return (ox + dx * scale, oy + dy * scale, oz + dz * scale)

    # Core combustion cylinder & ribbed turbine armor rings
    p.append(new_prim("CYL", tr(0, 0.0, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_pri, segs=22, radius1=r, depth=L))
    for rz in (-0.95, -0.35, 0.35, 0.95):
        p.append(new_prim("TORUS", tr(0, rz, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_dark, segs=22, radius1=r * 1.03, radius2=0.055 * scale))

    # Forward open hollow air intake cowling collar (y = -1.38 clear for spinning FanL/FanR!)
    p.append(new_prim("CONE", tr(0, -1.42, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_sec, segs=22, radius1=r * 0.98, radius2=r * 1.18, depth=0.72 * scale, hollow=True, wall_t=0.065 * scale))
    p.append(new_prim("TORUS", tr(0, -1.78, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_steel, segs=22, radius1=r * 1.16, radius2=0.075 * scale))
    # Inner dark intake throat lining recessed aft of fan plane
    p.append(new_prim("CYL", tr(0, -1.04, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_dark, segs=18, radius1=r * 0.88, depth=0.24 * scale))

    # Aft heat-scorched hollow bronze exhaust nozzle & glowing recessed plasma core disc
    p.append(new_prim("CONE", tr(0, 1.56, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_bronze, segs=20, radius1=r * 0.72, radius2=r * 0.96, depth=0.68 * scale, hollow=True, wall_t=0.055 * scale))
    p.append(new_prim("TORUS", tr(0, 1.88, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_steel, segs=20, radius1=r * 0.74, radius2=0.05 * scale))
    p.append(new_prim("CYL", tr(0, 1.58, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_glow, segs=18, radius1=r * 0.62, depth=0.18 * scale))

    # External side cooling manifold pipes
    for sx in (-1, 1):
        p.append(new_prim("CYL", tr(sx * 0.56, 0.12, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_steel, segs=10, radius1=0.055 * scale, depth=2.1 * scale))
        p.append(new_prim("BOX", tr(sx * 0.58, -0.55, 0), (0, 0, 0), (0.14 * scale, 0.45 * scale, 0.22 * scale), m_dark))

    # Iconic racer-specific engine features
    if rid == "anakin":
        # 3 Iconic Radon-Ulzer curved radial air scoops around forward cowl
        for k in range(3):
            a = (k / 3.0) * math.pi * 2.0 + side * 0.35
            ca, sa = math.cos(a), math.sin(a)
            p.append(new_prim("BOX", tr(ca * 0.66, -1.25, sa * 0.66), (0, a - math.pi * 0.5, 0), (0.14 * scale, 1.35 * scale, 0.42 * scale), m_sec))
            p.append(new_prim("BOX", tr(ca * 0.78, -1.68, sa * 0.78), (0, a - math.pi * 0.5, 0), (0.10 * scale, 0.52 * scale, 0.36 * scale), m_steel))
    elif rid == "sebulba":
        # Massive Colossal Split-X forward intake jaws + glowing amber split cavity!
        for sy in (-1, 1):
            p.append(new_prim("BOX", tr(side * 0.52, -1.25, sy * 0.48), (sy * -0.14, side * sy * 0.52, 0), (0.76 * scale, 2.35 * scale, 0.20 * scale), m_pri))
            p.append(new_prim("BOX", tr(side * 0.74, -2.15, sy * 0.62), (sy * -0.18, side * sy * 0.52, 0), (0.36 * scale, 0.68 * scale, 0.16 * scale), m_sec))
            p.append(new_prim("BOX", tr(side * 0.18, -1.35, sy * 0.24), (0, 0, 0), (0.18 * scale, 1.65 * scale, 0.08 * scale), m_glow))
    elif rid == "gasgano":
        # Sleek open elongated chrome intake shroud + 4 delta fins
        p.append(new_prim("CONE", tr(0, -1.72, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_steel, segs=16, radius1=r * 1.06, radius2=r * 1.16, depth=0.64 * scale, hollow=True, wall_t=0.055 * scale))
        for k in range(4):
            a = (k / 4.0) * math.pi * 2.0 + math.pi * 0.25
            ca, sa = math.cos(a), math.sin(a)
            p.append(new_prim("BOX", tr(ca * 0.62, 0.45, sa * 0.62), (0, a - math.pi * 0.5, 0), (0.06 * scale, 2.2 * scale, 0.44 * scale), m_sec))
    elif rid == "mars_guo":
        # Heavy open flared brass bell cannon cowl + massive manifold barrels
        p.append(new_prim("CONE", tr(0, -1.78, 0), (math.pi * 0.5, 0, 0), (1, 1, 1), m_bronze, segs=20, radius1=r * 1.08, radius2=r * 1.42, depth=0.82 * scale, hollow=True, wall_t=0.075 * scale))
        for sx in (-1, 1):
            p.append(new_prim("CYL", tr(sx * 0.72, 0.35, 0.15), (math.pi * 0.5, 0, 0), (1, 1, 1), m_bronze, segs=12, radius1=0.14 * scale, depth=1.8 * scale))
    elif rid == "mawhonic":
        # Forward curving twin ram-horn scoop prongs
        for sy in (-1, 1):
            p.append(new_prim("CONE", tr(side * 0.12, -2.05, sy * 0.54), (math.pi * 0.5 + sy * 0.16, 0, 0), (0.65, 1.0, 0.8), m_sec, segs=10, radius1=0.22 * scale, radius2=0.07 * scale, depth=1.35 * scale))
            p.append(new_prim("BOX", tr(side * 0.56, -0.45, sy * 0.36), (0, side * sy * 0.35, 0), (0.14 * scale, 1.45 * scale, 0.32 * scale), m_bronze))

    if include_static_fan:
        for fp in build_turbine_fan(r * 0.84, 6, m_steel, m_dark):
            fp.location.x += ox
            fp.location.y += oy - 1.38 * scale
            fp.location.z += oz
            p.append(fp)

    return p


def build_all_podracers(render_only: bool = False) -> None:
    specs = [
        ("anakin", (0.86, 0.64, 0.14), (0.16, 0.38, 0.82), (0.28, 0.86, 1.00)),
        ("sebulba", (0.82, 0.32, 0.08), (0.18, 0.19, 0.22), (1.00, 0.46, 0.12)),
        ("gasgano", (0.12, 0.56, 0.34), (0.84, 0.72, 0.24), (0.32, 1.00, 0.68)),
        ("mars_guo", (0.76, 0.34, 0.16), (0.18, 0.32, 0.56), (1.00, 0.62, 0.22)),
        ("quadinaros", (0.82, 0.68, 0.18), (0.32, 0.35, 0.40), (0.58, 0.82, 1.00)),
        ("mawhonic", (0.74, 0.36, 0.18), (0.14, 0.48, 0.54), (0.42, 0.92, 1.00)),
    ]

    for rid, c_pri, c_sec, c_glow in specs:
        clear_scene()
        m_pri = make_pbr_mat(f"{rid}_Pri", c_pri, metallic=0.66, roughness=0.34, noise_scale=5.0, wear=0.18)
        m_sec = make_pbr_mat(f"{rid}_Sec", c_sec, metallic=0.58, roughness=0.40, noise_scale=4.2, wear=0.15)
        m_steel = make_pbr_mat(f"{rid}_Steel", (0.72, 0.75, 0.79), metallic=0.92, roughness=0.24, noise_scale=7.5)
        m_dark = make_pbr_mat(f"{rid}_Dark", (0.14, 0.15, 0.18), metallic=0.72, roughness=0.50, noise_scale=6.0)
        m_bronze = make_pbr_mat(f"{rid}_Bronze", (0.58, 0.42, 0.26), metallic=0.88, roughness=0.32, noise_scale=6.5)
        m_glow = make_pbr_mat(f"{rid}_Glow", c_glow, metallic=0.1, roughness=0.15, emit=c_glow, emit_strength=2.2)

        pod_obj = join_bevel_triangulate(build_cockpit_pod(rid, m_pri, m_sec, m_steel, m_dark, m_glow), "CockpitPod", bevel_w=0.012)

        def make_engine(side_sign: int, nm: str) -> bpy.types.Object:
            s_scale = 1.08 if rid == "sebulba" else (0.94 if rid == "gasgano" else (1.12 if rid == "mars_guo" else 1.0))
            eparts = build_single_turbine(rid, side_sign, (0.0, 0.0, 0.0), s_scale, m_pri, m_sec, m_steel, m_dark, m_bronze, m_glow, include_static_fan=False)
            if rid == "quadinaros":
                # Stacked secondary upper/outboard turbine + structural truss strut!
                up_off = (side_sign * 0.24, 0.18, 1.02)
                eparts.append(new_prim("BOX", (side_sign * 0.12, 0.14, 0.51), (0, side_sign * -0.22, 0), (0.14, 1.25, 0.92), m_dark))
                eparts.extend(build_single_turbine(rid, side_sign, up_off, 0.78, m_sec, m_pri, m_steel, m_dark, m_bronze, m_glow, include_static_fan=True))
            return join_bevel_triangulate(eparts, nm, bevel_w=0.014)

        eng_l = make_engine(-1, "EngineL")
        eng_r = make_engine(1, "EngineR")

        fan_r_val = 0.44 * (1.08 if rid == "sebulba" else (0.94 if rid == "gasgano" else (1.12 if rid == "mars_guo" else 1.0)))
        fan_l = join_bevel_triangulate(build_turbine_fan(fan_r_val, 6, m_steel, m_dark), "FanL", bevel_w=0.005)
        fan_r = join_bevel_triangulate(build_turbine_fan(fan_r_val, 6, m_steel, m_dark), "FanR", bevel_w=0.005)

        bake_shared_atlas_and_split(
            [("CockpitPod", pod_obj), ("EngineL", eng_l), ("EngineR", eng_r), ("FanL", fan_l), ("FanR", fan_r)],
            tex_size=1024,
            tag=f"pod_{rid}",
            ao_samples=8,
        )
        export_glb(POD_DIR / f"pod_{rid}.glb")


# ---------------------------------------------------------------------------
# 2. AAA Racetrack Architecture GLBs (6 Monumental Mos Espa / Beggar's Canyon Props)
# ---------------------------------------------------------------------------


def build_all_track_props() -> None:
    # 1. Mos Espa Grandstand (56m W x 24m H x 22m D)
    clear_scene()
    m_stucco_l = make_pbr_mat("StuccoCream", (0.86, 0.74, 0.58), metallic=0.04, roughness=0.88, noise_scale=2.2, wear=0.22, strata=True)
    m_stucco_d = make_pbr_mat("StuccoDark", (0.64, 0.49, 0.36), metallic=0.05, roughness=0.90, noise_scale=2.5, wear=0.24, strata=True)
    m_awning = make_pbr_mat("AwningGold", (0.78, 0.46, 0.18), metallic=0.08, roughness=0.78, noise_scale=4.0, wear=0.20)
    m_iron = make_pbr_mat("TrackIron", (0.24, 0.23, 0.24), metallic=0.76, roughness=0.52, noise_scale=5.0)
    m_lamp = make_pbr_mat("TrackLamp", (1.00, 0.72, 0.28), metallic=0.1, roughness=0.2, emit=(1.00, 0.72, 0.28), emit_strength=2.2)

    p: List[bpy.types.Object] = []
    # Main tiered back retaining wall & battered outer colonnade
    p.append(new_prim("BOX", (0, 6.2, 11.5), (0, 0, 0), (56.0, 9.5, 23.0), m_stucco_l))
    for rx in (-26.5, -18.0, -9.0, 0.0, 9.0, 18.0, 26.5):
        p.append(new_prim("BOX", (rx, 8.8, 12.0), (0.08, 0, 0), (3.2, 6.0, 24.0), m_stucco_d))
        p.append(new_prim("SPHERE", (rx, 8.2, 24.2), (0, 0, 0), (1.8, 1.8, 1.4), m_stucco_l, segs=12))
    # 7 Raked spectator seating tiers (facing track at -Y -> glTF +Z)
    for step in range(7):
        t = step / 6.0
        sy = -7.8 + t * 11.5
        sz = 1.6 + t * 13.8
        p.append(new_prim("BOX", (0, sy, sz), (0, 0, 0), (53.6, 2.8, 2.2), m_stucco_d if step % 2 == 0 else m_stucco_l))
    # Side terraced retaining cheeks
    for sx in (-27.0, 27.0):
        p.append(new_prim("BOX", (sx, 0.5, 10.0), (0.45, 0, 0), (2.2, 22.0, 19.5), m_stucco_d))
    # Cantilevered VIP Skybox + arched desert fabric awnings
    p.append(new_prim("BOX", (0, -2.5, 18.5), (0, 0, 0), (14.5, 8.0, 5.2), m_stucco_d))
    for ax in (-18.0, 0.0, 18.0):
        p.append(new_prim("BOX", (ax, -3.5, 22.2), (-0.18, 0, 0), (15.5, 11.5, 0.35), m_awning))
        p.append(new_prim("CYL", (ax - 6.5, -7.8, 16.5), (0.2, 0, 0), (1, 1, 1), m_iron, segs=8, radius1=0.28, depth=12.0))
        p.append(new_prim("CYL", (ax + 6.5, -7.8, 16.5), (0.2, 0, 0), (1, 1, 1), m_iron, segs=8, radius1=0.28, depth=12.0))
        p.append(new_prim("SPHERE", (ax, -8.5, 20.8), (0, 0, 0), (0.8, 0.8, 0.8), m_lamp, segs=10))
    gs = join_bevel_triangulate(p, "TrackMosEspaGrandstand", bevel_w=0.14)
    bake_shared_atlas_and_split([("TrackMosEspaGrandstand", gs)], tex_size=768, tag="track_grandstand", ao_samples=6)
    export_glb(TRACK_DIR / "track_mos_espa_grandstand.glb")

    # 2. Start/Finish Gate Gantry (Clear Span 48m, Bridge at Z=19.5m)
    clear_scene()
    m_stucco_l = make_pbr_mat("StuccoCream", (0.88, 0.76, 0.60), metallic=0.04, roughness=0.86, noise_scale=2.2, strata=True)
    m_stucco_d = make_pbr_mat("StuccoWarm", (0.68, 0.52, 0.38), metallic=0.05, roughness=0.88, noise_scale=2.5, strata=True)
    m_awning = make_pbr_mat("Canopy", (0.82, 0.44, 0.16), metallic=0.08, roughness=0.76, noise_scale=3.8)
    m_iron = make_pbr_mat("Iron", (0.25, 0.25, 0.28), metallic=0.80, roughness=0.45, noise_scale=5.0)
    m_lamp = make_pbr_mat("StartLamp", (0.22, 0.92, 1.00), metallic=0.1, roughness=0.2, emit=(0.22, 0.92, 1.00), emit_strength=2.0)

    p = []
    for sx in (-26.5, 26.5):
        p.append(new_prim("CYL", (sx, 0, 11.5), (0, 0, 0), (1, 1, 1), m_stucco_l, segs=18, radius1=5.4, depth=23.0))
        p.append(new_prim("SPHERE", (sx, 0, 23.0), (0, 0, 0), (5.3, 5.3, 4.2), m_stucco_d, segs=18))
        p.append(new_prim("TORUS", (sx, 0, 21.8), (0, 0, 0), (1, 1, 1), m_stucco_d, segs=18, radius1=5.6, radius2=0.65))
        for b in range(4):
            ba = (b / 4.0) * math.pi * 2.0 + 0.4
            p.append(new_prim("BOX", (sx + math.cos(ba) * 5.0, math.sin(ba) * 5.0, 7.5), (0, 0, ba), (2.2, 2.2, 15.0), m_stucco_d))
    p.append(new_prim("BOX", (0, 0, 20.0), (0, 0, 0), (48.0, 4.6, 3.6), m_stucco_l))
    p.append(new_prim("BOX", (0, 0, 18.0), (0, 0, 0), (44.0, 5.2, 0.8), m_iron))
    p.append(new_prim("CYL", (0, 0, 22.8), (0, 0, 0), (1, 1, 1), m_stucco_d, segs=16, radius1=4.8, depth=3.8))
    p.append(new_prim("CONE", (0, 0, 26.2), (0, 0, 0), (1, 1, 1), m_awning, segs=16, radius1=5.6, radius2=0.4, depth=3.2))
    for i in range(5):
        lx = (i - 2) * 5.0
        p.append(new_prim("BOX", (lx, -2.5, 19.6), (0, 0, 0), (1.8, 0.8, 1.8), m_iron))
        p.append(new_prim("SPHERE", (lx, -3.0, 19.6), (0, 0, 0), (0.68, 0.4, 0.68), m_lamp, segs=10))
    sg = join_bevel_triangulate(p, "TrackStartGantry", bevel_w=0.12)
    bake_shared_atlas_and_split([("TrackStartGantry", sg)], tex_size=768, tag="track_gantry", ao_samples=6)
    export_glb(TRACK_DIR / "track_start_gantry.glb")

    # 3. Beggar's Canyon Natural Sandstone Arch (Clear span 46m x 28m H)
    clear_scene()
    m_sand_l = make_pbr_mat("CanyonStrataL", (0.82, 0.56, 0.36), metallic=0.02, roughness=0.92, noise_scale=1.6, wear=0.28, strata=True)
    m_sand_d = make_pbr_mat("CanyonStrataD", (0.58, 0.34, 0.22), metallic=0.02, roughness=0.94, noise_scale=2.0, wear=0.30, strata=True)
    p = []
    # Main stratified vaulted rock arch spanning +-26m, base embedded cleanly at z=0
    p.append(new_arched_ring_segment(22.5, 29.8, 11.5, (0, 0, 0.0), m_sand_l, segs=18, ang_start=-0.06, ang_end=math.pi + 0.06))
    p.append(new_arched_ring_segment(24.0, 31.2, 7.2, (0, 2.5, 0.0), m_sand_d, segs=16, ang_start=0.05, ang_end=math.pi - 0.05))
    # Battered talus buttress abutments on both sides
    for sx in (-1, 1):
        p.append(new_prim("CONE", (sx * 26.8, 0, 7.5), (0, 0, 0), (1.15, 1.35, 1.0), m_sand_d, segs=8, radius1=8.8, radius2=5.6, depth=15.0))
        p.append(new_prim("BOX", (sx * 25.5, 1.5, 4.5), (0, sx * 0.14, 0.3), (11.0, 14.0, 9.0), m_sand_l))
    # Crown sandstone bridge cap rocks
    p.append(new_prim("BOX", (0, -0.5, 27.6), (0.04, -0.05, 0.08), (22.0, 13.0, 4.8), m_sand_d))
    ca = join_bevel_triangulate(p, "TrackCanyonArch", bevel_w=0.28)
    bake_shared_atlas_and_split([("TrackCanyonArch", ca)], tex_size=768, tag="track_arch", ao_samples=6)
    export_glb(TRACK_DIR / "track_canyon_arch.glb")

    # 4. Monumental Viaduct Pier Pillar (12m W x 32m H)
    clear_scene()
    m_stucco_l = make_pbr_mat("PierLight", (0.76, 0.62, 0.48), metallic=0.05, roughness=0.88, noise_scale=2.4, strata=True)
    m_stucco_d = make_pbr_mat("PierDark", (0.48, 0.36, 0.28), metallic=0.08, roughness=0.90, noise_scale=2.8, strata=True)
    m_iron = make_pbr_mat("PierIron", (0.28, 0.29, 0.32), metallic=0.82, roughness=0.45, noise_scale=5.5)
    p = []
    p.append(new_prim("CONE", (0, 0, 3.0), (0, 0, math.pi * 0.25), (1.0, 1.0, 1.0), m_stucco_d, segs=4, radius1=8.2, radius2=6.4, depth=6.0))
    p.append(new_prim("BOX", (0, 0, 16.5), (0, 0, 0), (7.6, 8.2, 23.0), m_stucco_l))
    for rx, ry in ((-3.8, 0), (3.8, 0), (0, -4.1), (0, 4.1)):
        p.append(new_prim("BOX", (rx, ry, 16.5), (0, 0, 0), (2.2, 2.2, 24.5), m_stucco_d))
    for cz in (8.0, 16.0, 24.0):
        p.append(new_prim("BOX", (0, 0, cz), (0, 0, 0), (9.0, 9.6, 1.2), m_iron))
    p.append(new_prim("CONE", (0, 0, 29.8), (0, 0, math.pi * 0.25), (1.0, 1.0, 1.0), m_stucco_l, segs=4, radius1=5.6, radius2=8.4, depth=4.4))
    vp = join_bevel_triangulate(p, "TrackViaductPillar", bevel_w=0.14)
    bake_shared_atlas_and_split([("TrackViaductPillar", vp)], tex_size=768, tag="track_viaduct", ao_samples=6)
    export_glb(TRACK_DIR / "track_viaduct_pillar.glb")

    # 5. Mos Espa Pit Hangar Alcove (18m W x 9.5m H x 14m D)
    clear_scene()
    m_stucco_l = make_pbr_mat("PitAdobe", (0.84, 0.72, 0.56), metallic=0.04, roughness=0.88, noise_scale=2.5, strata=True)
    m_stucco_d = make_pbr_mat("PitStone", (0.56, 0.44, 0.34), metallic=0.06, roughness=0.90, noise_scale=3.0)
    m_awning = make_pbr_mat("PitAwning", (0.72, 0.34, 0.16), metallic=0.08, roughness=0.80, noise_scale=4.5)
    m_iron = make_pbr_mat("PitMetal", (0.30, 0.32, 0.36), metallic=0.82, roughness=0.42, noise_scale=5.5)
    m_bay_dark = make_pbr_mat("PitRecess", (0.04, 0.04, 0.05), metallic=0.1, roughness=0.95)
    p = []
    # Main domed stone hangar block + deep recessed archway facing -Y
    p.append(new_prim("BOX", (0, 1.2, 3.8), (0, 0, 0), (16.5, 11.5, 7.6), m_stucco_l))
    p.append(new_prim("SPHERE", (0, 1.2, 6.2), (0, 0, 0), (7.6, 5.4, 3.4), m_stucco_d, segs=18))
    p.append(new_prim("BOX", (0, -4.4, 2.8), (0, 0, 0), (9.2, 1.2, 5.6), m_bay_dark))
    for sx in (-5.6, 5.6):
        p.append(new_prim("BOX", (sx, -4.6, 3.6), (0, 0, 0), (2.2, 2.2, 7.2), m_stucco_d))
    # Corrugated sun canopy & propellant tanks/crates outside bay
    p.append(new_prim("BOX", (0, -6.4, 6.2), (-0.18, 0, 0), (14.0, 4.4, 0.32), m_awning))
    for bx in (-7.2, 7.2):
        p.append(new_prim("CYL", (bx, -5.2, 1.8), (0, 0, 0), (1, 1, 1), m_iron, segs=12, radius1=0.95, depth=3.6))
        p.append(new_prim("BOX", (bx - math.copysign(1.4, bx), -5.8, 0.9), (0, 0, 0.2), (1.6, 1.5, 1.8), m_stucco_d))
    ph = join_bevel_triangulate(p, "TrackPitHangar", bevel_w=0.10)
    bake_shared_atlas_and_split([("TrackPitHangar", ph)], tex_size=768, tag="track_pit", ao_samples=6)
    export_glb(TRACK_DIR / "track_pit_hangar.glb")

    # 6. Telemetry Checkpoint Pylon (3.5m W x 16m H)
    clear_scene()
    m_base = make_pbr_mat("PylonStone", (0.66, 0.54, 0.42), metallic=0.08, roughness=0.86, noise_scale=3.0, strata=True)
    m_steel = make_pbr_mat("PylonSteel", (0.48, 0.52, 0.56), metallic=0.86, roughness=0.34, noise_scale=6.0)
    m_dark = make_pbr_mat("PylonDark", (0.18, 0.20, 0.24), metallic=0.76, roughness=0.48)
    m_amber = make_pbr_mat("PylonAmber", (1.00, 0.58, 0.12), metallic=0.1, roughness=0.2, emit=(1.00, 0.58, 0.12), emit_strength=2.2)
    m_cyan = make_pbr_mat("PylonCyan", (0.24, 0.90, 1.00), metallic=0.1, roughness=0.2, emit=(0.24, 0.90, 1.00), emit_strength=2.2)
    p = []
    p.append(new_prim("CONE", (0, 0, 1.4), (0, 0, math.pi * 0.25), (1, 1, 1), m_base, segs=4, radius1=2.2, radius2=1.45, depth=2.8))
    p.append(new_prim("CYL", (0, 0, 7.6), (0, 0, 0), (1, 1, 1), m_steel, segs=8, radius1=0.68, depth=10.5))
    for tz in (5.0, 8.2, 11.4):
        p.append(new_prim("BOX", (0, 0, tz), (0, 0, 0), (1.75, 1.75, 0.55), m_dark))
    for sy in (-1, 1):
        p.append(new_prim("BOX", (0, sy * 1.15, 10.8), (0, 0, 0), (2.4, 0.35, 3.8), m_dark))
        p.append(new_prim("BOX", (0, sy * 1.38, 10.8), (0, 0, 0), (1.8, 0.18, 2.8), m_amber))
    p.append(new_prim("CYL", (0, 0, 14.2), (0, 0, 0), (1, 1, 1), m_dark, segs=12, radius1=0.82, depth=2.6))
    p.append(new_prim("SPHERE", (0, 0, 15.6), (0, 0, 0), (0.65, 0.65, 0.65), m_cyan, segs=12))
    cp = join_bevel_triangulate(p, "TrackCheckpointPylon", bevel_w=0.05)
    bake_shared_atlas_and_split([("TrackCheckpointPylon", cp)], tex_size=512, tag="track_pylon", ao_samples=6)
    export_glb(TRACK_DIR / "track_checkpoint_pylon.glb")


# ---------------------------------------------------------------------------
# 3. Visual Contact Sheet Renderer (Verification)
# ---------------------------------------------------------------------------


def aim_camera(cam_obj: bpy.types.Object, target: mathutils.Vector) -> None:
    d = target - cam_obj.location
    cam_obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def render_contact_sheet(
    items: List[Tuple[str, Path, Tuple[float, float, float]]],
    out_png: Path,
    cols: int = 3,
    rows: int = 2,
    tile_w: int = 600,
    tile_h: int = 440,
) -> None:
    tiles: List[np.ndarray] = []
    for label, glb_path, cam_dir in items:
        clear_scene()
        bpy.ops.import_scene.gltf(filepath=str(glb_path))
        if label in ("anakin", "sebulba", "gasgano", "mars_guo", "quadinaros", "mawhonic"):
            span = 1.65 if label != "quadinaros" else 1.95
            for obj in bpy.context.scene.objects:
                if obj.name.startswith("CockpitPod"):
                    obj.location = (0.0, 2.2, -0.1)
                elif obj.name.startswith("EngineL"):
                    obj.location = (-span, -2.5, 0.15)
                elif obj.name.startswith("EngineR"):
                    obj.location = (span, -2.5, 0.15)
                elif obj.name.startswith("FanL"):
                    obj.location = (-span, -3.88, 0.15)
                elif obj.name.startswith("FanR"):
                    obj.location = (span, -3.88, 0.15)
        bpy.context.view_layer.update()

        min_v = mathutils.Vector((1e9, 1e9, 1e9))
        max_v = mathutils.Vector((-1e9, -1e9, -1e9))
        for obj in bpy.context.scene.objects:
            if obj.type != "MESH":
                continue
            for corner in obj.bound_box:
                wc = obj.matrix_world @ mathutils.Vector(corner)
                min_v.x = min(min_v.x, wc.x)
                min_v.y = min(min_v.y, wc.y)
                min_v.z = min(min_v.z, wc.z)
                max_v.x = max(max_v.x, wc.x)
                max_v.y = max(max_v.y, wc.y)
                max_v.z = max(max_v.z, wc.z)

        center = (min_v + max_v) * 0.5
        size = max_v - min_v
        diag = max(0.5, size.length)

        scene = bpy.context.scene
        scene.render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = 16
        scene.cycles.use_denoising = True
        scene.render.resolution_x = tile_w
        scene.render.resolution_y = tile_h
        scene.render.image_settings.file_format = "PNG"

        world = bpy.data.worlds.new("SheetWorld")
        scene.world = world
        world.use_nodes = True
        nt = world.node_tree
        nt.nodes.clear()
        bg = nt.nodes.new("ShaderNodeBackground")
        bg.inputs["Color"].default_value = (0.09, 0.08, 0.07, 1.0)
        bg.inputs["Strength"].default_value = 0.42
        w_out = nt.nodes.new("ShaderNodeOutputWorld")
        nt.links.new(bg.outputs["Background"], w_out.inputs["Surface"])

        cam_data = bpy.data.cameras.new("Cam")
        cam_data.lens_unit = "FOV"
        cam_data.angle = math.radians(38.0)
        cam_data.clip_start = max(0.05, diag * 0.01)
        cam_data.clip_end = max(500.0, diag * 25.0)
        cam_obj = bpy.data.objects.new("Cam", cam_data)
        scene.collection.objects.link(cam_obj)
        cam_obj.location = center + mathutils.Vector(cam_dir).normalized() * (diag * 1.32)
        aim_camera(cam_obj, center)
        scene.camera = cam_obj

        l_scale = diag * diag
        for nm, off, en, col in (
            ("Key", (diag * 1.4, -diag * 1.5, diag * 1.3), 20.0 * l_scale, (1.0, 0.94, 0.86)),
            ("Fill", (-diag * 1.5, -diag * 0.9, diag * 0.5), 9.0 * l_scale, (0.76, 0.88, 1.0)),
            ("Rim", (-diag * 0.7, diag * 1.6, diag * 0.9), 15.0 * l_scale, (1.0, 0.85, 0.65)),
        ):
            ld = bpy.data.lights.new(nm, type="AREA")
            ld.energy = en
            ld.color = col
            ld.size = diag * 0.9
            lo = bpy.data.objects.new(nm, ld)
            scene.collection.objects.link(lo)
            lo.location = center + mathutils.Vector(off)
            aim_camera(lo, center)

        tile_png = TMP_BAKE_DIR / f"_tile_{label}.png"
        scene.render.filepath = str(tile_png)
        bpy.ops.render.render(write_still=True)

        img = bpy.data.images.load(str(tile_png))
        arr = image_to_numpy(img)
        bpy.data.images.remove(img)
        # Flip Y since Blender stores bottom-to-top
        tiles.append(np.flipud(arr))

    sheet_w = cols * tile_w
    sheet_h = rows * tile_h
    canvas = np.zeros((sheet_h, sheet_w, 4), dtype=np.float32)
    for idx, tile in enumerate(tiles):
        r = idx // cols
        c = idx % cols
        y0 = r * tile_h
        x0 = c * tile_w
        canvas[y0 : y0 + tile_h, x0 : x0 + tile_w, :] = tile

    # Save PNG cleanly via Blender image
    canvas_flipped = np.flipud(canvas)
    out_img = bpy.data.images.new("_sheet", width=sheet_w, height=sheet_h, alpha=False)
    out_img.pixels.foreach_set(np.clip(canvas_flipped, 0.0, 1.0).ravel())
    out_img.filepath_raw = str(out_png)
    out_img.file_format = "PNG"
    bpy.context.scene.render.image_settings.file_format = "PNG"
    out_img.save()
    bpy.data.images.remove(out_img)
    print(f"[OK] Saved contact sheet -> {out_png}")


def main() -> None:
    import sys

    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--render-sheets", type=str, default="", help="Optional folder to render podracers & tracks contact sheets")
    parser.add_argument("--only-sheets", action="store_true", help="Skip GLB rebuild and only render contact sheets")
    parser.add_argument("--only-podracers", action="store_true", help="Rebuild only the 6 podracer GLBs and podracer contact sheet")
    args, _ = parser.parse_known_args(argv)

    try:
        if not args.only_sheets:
            build_all_podracers()
            if not args.only_podracers:
                build_all_track_props()

        if args.render_sheets:
            sdir = Path(args.render_sheets)
            sdir.mkdir(parents=True, exist_ok=True)
            pod_items = [
                (rid, POD_DIR / f"pod_{rid}.glb", (0.85, -1.05, 0.55))
                for rid in ("anakin", "sebulba", "gasgano", "mars_guo", "quadinaros", "mawhonic")
            ]
            render_contact_sheet(pod_items, sdir / "podracers_sheet.png")
            if not args.only_podracers:
                track_items = [
                    ("grandstand", TRACK_DIR / "track_mos_espa_grandstand.glb", (0.72, -1.08, 0.55)),
                    ("gantry", TRACK_DIR / "track_start_gantry.glb", (0.65, -1.15, 0.45)),
                    ("arch", TRACK_DIR / "track_canyon_arch.glb", (0.62, -1.12, 0.42)),
                    ("viaduct", TRACK_DIR / "track_viaduct_pillar.glb", (0.88, -0.88, 0.40)),
                    ("pit", TRACK_DIR / "track_pit_hangar.glb", (0.78, -1.10, 0.45)),
                    ("pylon", TRACK_DIR / "track_checkpoint_pylon.glb", (0.88, -0.88, 0.35)),
                ]
                render_contact_sheet(track_items, sdir / "tracks_sheet.png")
    finally:
        shutil.rmtree(TMP_BAKE_DIR, ignore_errors=True)


if __name__ == "__main__":
    main()
