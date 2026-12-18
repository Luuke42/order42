#!/usr/bin/env python3
"""
Escape Order 42 -- Rebuild Broken Gozanti Cruiser & Model AAA Mace Windu Cybernetic Left Arm.

Run headless with Blender 5.3+:
  blender --background --python scripts/blender_repair_gozanti_and_mace_arm.py
"""

from __future__ import annotations

import datetime
import math
import shutil
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

import bmesh
import bpy
import mathutils
import numpy as np

try:
    from PIL import Image
    HAS_PIL = True
except ImportError:
    HAS_PIL = False


REPO_ROOT = Path(__file__).resolve().parent.parent
FOTG_DIR = REPO_ROOT / "public" / "assets" / "fotg"
WORK_DIR = REPO_ROOT / "_blender_work" / "gozanti_mace"
BACKUP_DIR = REPO_ROOT / "_blender_backups" / datetime.datetime.now().strftime("%Y%m%d_%H%M%S")


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)


def configure_cycles(samples: int = 8) -> None:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 2
    scene.cycles.diffuse_bounces = 1
    scene.cycles.glossy_bounces = 1
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for dev_type in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
            try:
                prefs.compute_device_type = dev_type
                if hasattr(prefs, "refresh_devices"):
                    prefs.refresh_devices()
                else:
                    prefs.get_devices()
                gpus = [d for d in prefs.devices if d.type == dev_type]
                if gpus:
                    for d in prefs.devices:
                        d.use = d.type == dev_type
                    scene.cycles.device = "GPU"
                    return
            except Exception:
                continue
    except Exception:
        pass
    scene.cycles.device = "CPU"


def ensure_backup(target: Path) -> None:
    if not target.exists():
        return
    rel = target.relative_to(REPO_ROOT)
    dst = BACKUP_DIR / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    if not dst.exists():
        shutil.copy2(target, dst)


def image_to_numpy(img: bpy.types.Image) -> np.ndarray:
    w, h = img.size[0], img.size[1]
    arr = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    arr = arr.reshape((h, w, 4))
    return np.flipud(arr).copy()


def save_numpy_image(arr: np.ndarray, path: Path, quality: int = 92) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    clamped = np.clip(arr * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)
    if clamped.shape[2] == 3:
        alpha = np.full((clamped.shape[0], clamped.shape[1], 1), 255, dtype=np.uint8)
        clamped_rgba = np.concatenate([clamped, alpha], axis=2)
    else:
        clamped_rgba = clamped
    if HAS_PIL:
        ext = path.suffix.lower()
        if ext in (".jpg", ".jpeg"):
            Image.fromarray(clamped_rgba[:, :, :3], mode="RGB").save(path, quality=quality, subsampling=0)
        else:
            Image.fromarray(clamped_rgba, mode="RGBA").save(path)
        return
    h, w = clamped_rgba.shape[0], clamped_rgba.shape[1]
    tmp = bpy.data.images.new(name="_tmp_save", width=w, height=h, alpha=True)
    tmp.pixels.foreach_set((np.flipud(clamped_rgba).astype(np.float32) / 255.0).ravel())
    tmp.filepath_raw = str(path)
    tmp.file_format = "JPEG" if path.suffix.lower() in (".jpg", ".jpeg") else "PNG"
    tmp.save()
    bpy.data.images.remove(tmp)


def set_bsdf_input(bsdf: bpy.types.Node, names: Sequence[str], val: object) -> None:
    for name in names:
        sock = bsdf.inputs.get(name)
        if sock is not None and not sock.is_linked:
            sock.default_value = val
            return


def make_pbr_mat(
    name: str,
    color: Tuple[float, float, float],
    metallic: float,
    roughness: float,
    emit: Optional[Tuple[float, float, float]] = None,
    emit_strength: float = 0.0,
    aztec_scale: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    if aztec_scale > 0.0:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        # Subtle multi-scale hull panel tonal variation (Voronoi F1 Manhattan = clean crisp rectangular/angular plates without brick masonry!)
        vor = nt.nodes.new("ShaderNodeTexVoronoi")
        vor.feature = "F1"
        vor.distance = "MANHATTAN"
        vor.inputs["Scale"].default_value = aztec_scale * 0.55
        vor.inputs["Randomness"].default_value = 0.06
        nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])

        vor_fine = nt.nodes.new("ShaderNodeTexVoronoi")
        vor_fine.feature = "DISTANCE_TO_EDGE"
        vor_fine.distance = "MANHATTAN"
        vor_fine.inputs["Scale"].default_value = aztec_scale * 0.55
        vor_fine.inputs["Randomness"].default_value = 0.06
        nt.links.new(tc.outputs["Object"], vor_fine.inputs["Vector"])

        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = aztec_scale * 0.9
        noise.inputs["Detail"].default_value = 5.0
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])

        ramp_panel = nt.nodes.new("ShaderNodeMapRange")
        ramp_panel.inputs["From Min"].default_value = 0.0
        ramp_panel.inputs["From Max"].default_value = 1.0
        ramp_panel.inputs["To Min"].default_value = 0.88
        ramp_panel.inputs["To Max"].default_value = 1.08
        nt.links.new(vor.outputs["Color"], ramp_panel.inputs["Value"])

        seam_ramp = nt.nodes.new("ShaderNodeMapRange")
        seam_ramp.inputs["From Min"].default_value = 0.0
        seam_ramp.inputs["From Max"].default_value = 0.032
        seam_ramp.inputs["To Min"].default_value = 0.72
        seam_ramp.inputs["To Max"].default_value = 1.0
        nt.links.new(vor_fine.outputs["Distance"], seam_ramp.inputs["Value"])

        mul_panel = nt.nodes.new("ShaderNodeMath")
        mul_panel.operation = "MULTIPLY"
        nt.links.new(ramp_panel.outputs["Result"], mul_panel.inputs[0])
        nt.links.new(seam_ramp.outputs["Result"], mul_panel.inputs[1])

        base_rgb = nt.nodes.new("ShaderNodeRGB")
        base_rgb.outputs["Color"].default_value = (*color, 1.0)

        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        nt.links.new(base_rgb.outputs["Color"], mix.inputs["A"])
        nt.links.new(mul_panel.outputs["Value"], mix.inputs["B"])

        mix_wear = nt.nodes.new("ShaderNodeMix")
        mix_wear.data_type = "RGBA"
        mix_wear.blend_type = "MULTIPLY"
        mix_wear.inputs["Factor"].default_value = 0.14
        nt.links.new(mix.outputs["Result"], mix_wear.inputs["A"])
        nt.links.new(noise.outputs["Color"], mix_wear.inputs["B"])
        nt.links.new(mix_wear.outputs["Result"], bsdf.inputs["Base Color"])

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.22
        bump.inputs["Distance"].default_value = 0.03
        nt.links.new(seam_ramp.outputs["Result"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    else:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    set_bsdf_input(bsdf, ("Metallic",), metallic)
    set_bsdf_input(bsdf, ("Roughness",), roughness)
    if emit is not None and emit_strength > 0.0:
        es = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
        if es is not None:
            es.default_value = (*emit, 1.0)
        set_bsdf_input(bsdf, ("Emission Strength",), emit_strength)
    return mat


def new_prim(
    kind: str,
    loc: Tuple[float, float, float],
    rot: Tuple[float, float, float],
    scale: Tuple[float, float, float],
    mat: bpy.types.Material,
    segs: int = 20,
    radius1: float = 1.0,
    radius2: float = 1.0,
    depth: float = 1.0,
) -> bpy.types.Object:
    if kind == "CYL":
        bpy.ops.mesh.primitive_cylinder_add(vertices=segs, radius=radius1, depth=depth, location=loc, rotation=rot)
    elif kind == "CONE":
        bpy.ops.mesh.primitive_cone_add(vertices=segs, radius1=radius1, radius2=radius2, depth=depth, location=loc, rotation=rot)
    elif kind == "BOX":
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    elif kind == "SPHERE":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=max(8, segs // 2), radius=radius1, location=loc, rotation=rot)
    elif kind == "TORUS":
        bpy.ops.mesh.primitive_torus_add(
            major_segments=segs,
            minor_segments=10,
            major_radius=radius1,
            minor_radius=radius2,
            location=loc,
            rotation=rot,
        )
    obj = bpy.context.view_layer.objects.active
    if scale != (1.0, 1.0, 1.0):
        obj.scale = scale
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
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
        bev.angle_limit = math.radians(32.0)
        bpy.ops.object.modifier_apply(modifier=bev.name)

    bpy.ops.object.shade_smooth()
    es = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
    es.split_angle = math.radians(split_deg)
    bpy.ops.object.modifier_apply(modifier=es.name)

    tri = obj.modifiers.new("Triangulate", "TRIANGULATE")
    tri.quad_method = "BEAUTY"
    tri.ngon_method = "BEAUTY"
    bpy.ops.object.modifier_apply(modifier=tri.name)
    return obj


def bake_single_pbr_atlas(
    objs: List[bpy.types.Object],
    tex_size: int,
    tag: str,
    ao_samples: int = 16,
) -> None:
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    for idx, obj in enumerate(objs):
        if obj.type != "MESH":
            continue
        stag = f"{tag}_{idx}"
        me = obj.data
        if not me.uv_layers:
            me.uv_layers.new(name="UVMap")
        me.uv_layers.active_index = 0

        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(58.0), island_margin=0.015)
        bpy.ops.object.mode_set(mode="OBJECT")

        img_albedo = bpy.data.images.new(f"{stag}_Albedo", width=tex_size, height=tex_size)
        img_rough = bpy.data.images.new(f"{stag}_Rough", width=tex_size, height=tex_size)
        img_rough.colorspace_settings.name = "Non-Color"
        img_metal = bpy.data.images.new(f"{stag}_Metal", width=tex_size, height=tex_size)
        img_metal.colorspace_settings.name = "Non-Color"
        img_norm = bpy.data.images.new(f"{stag}_Norm", width=tex_size, height=tex_size)
        img_norm.colorspace_settings.name = "Non-Color"
        img_ao = bpy.data.images.new(f"{stag}_AO", width=tex_size, height=tex_size)
        img_ao.colorspace_settings.name = "Non-Color"
        img_emit = bpy.data.images.new(f"{stag}_Emit", width=tex_size, height=tex_size)

        mat_records = []
        seen_mats = set()
        any_emit = False
        for slot in obj.material_slots:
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

        if not mat_records:
            continue

        def restore_surface() -> None:
            for nt, _, out_node, _, orig_surf in mat_records:
                for l in list(out_node.inputs["Surface"].links):
                    nt.links.remove(l)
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
                for l in list(out_node.inputs["Surface"].links):
                    nt.links.remove(l)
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
            bpy.context.view_layer.objects.active = obj
            obj.select_set(True)
            bpy.context.scene.render.bake.use_pass_direct = False
            bpy.context.scene.render.bake.use_pass_indirect = False
            bpy.context.scene.render.bake.use_pass_color = True
            bpy.context.scene.render.bake.margin = 8
            bpy.ops.object.bake(type=btype)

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
            configure_cycles(samples=8)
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

        a_file = WORK_DIR / f"{stag}_albedo.jpg"
        n_file = WORK_DIR / f"{stag}_normal.jpg"
        orm_file = WORK_DIR / f"{stag}_orm.jpg"
        e_file = WORK_DIR / f"{stag}_emit.jpg"

        save_numpy_image(a_lit, a_file, quality=90)
        save_numpy_image(n_arr, n_file, quality=95)
        save_numpy_image(orm_arr, orm_file, quality=90)
        emit_signal = False
        if any_emit:
            e_arr = image_to_numpy(img_emit)[:, :, :3]
            if float(e_arr.max()) > 0.04:
                save_numpy_image(e_arr, e_file, quality=90)
                emit_signal = True

        unified = bpy.data.materials.new(name=f"{stag}_PBR")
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

        obj.data.materials.clear()
        obj.data.materials.append(unified)

        for tmp_img in (img_albedo, img_rough, img_metal, img_norm, img_ao, img_emit):
            try:
                bpy.data.images.remove(tmp_img)
            except Exception:
                pass


# ---------------------------------------------------------------------------
# 1. Canon Hard-Surface Imperial Gozanti-Class Cruiser (64m, +Z Forward)
#    Note: Blender -Y maps to glTF +Z (bow), Blender +Y maps to glTF -Z (stern).
#    Stern nozzles in fotgModels.ts: (0, 0.2, -31.8) and (+/-6.2, -0.4, -31.6)
# ---------------------------------------------------------------------------


def build_clean_gozanti() -> Path:
    out_path = FOTG_DIR / "gozanti.glb"
    ensure_backup(out_path)
    clear_scene()

    hull_light = make_pbr_mat("GozantiHullLight", (0.56, 0.59, 0.63), 0.44, 0.44, aztec_scale=0.38)
    hull_mid = make_pbr_mat("GozantiHullMid", (0.39, 0.43, 0.48), 0.50, 0.46, aztec_scale=0.48)
    hull_dark = make_pbr_mat("GozantiHullDark", (0.18, 0.21, 0.25), 0.66, 0.38, aztec_scale=0.60)
    chrome_metal = make_pbr_mat("GozantiSteel", (0.64, 0.68, 0.74), 0.90, 0.26)
    bridge_glass = make_pbr_mat("GozantiBridgeGlass", (0.04, 0.08, 0.12), 0.25, 0.12, emit=(0.24, 0.62, 0.92), emit_strength=1.2)
    engine_glow = make_pbr_mat("GozantiEngineGlow", (0.30, 0.84, 1.00), 0.10, 0.15, emit=(0.40, 0.88, 1.00), emit_strength=2.2)

    parts: List[bpy.types.Object] = []

    # 1. Sleek Octagonal Chamfered Central Spine Hull (wide armored flank slopes, NOT boxy!)
    parts.append(new_prim("CONE", (0.0, 2.0, 0.2), (-math.pi * 0.5, math.pi / 8.0, 0), (1.35, 1.0, 0.74), hull_light, segs=8, radius1=5.6, radius2=4.6, depth=42.0))
    # Angled Imperial Side Armor Skirts
    for sx in (-1, 1):
        parts.append(new_prim("BOX", (sx * 5.2, 2.5, 0.0), (0, sx * -0.48, 0), (3.4, 38.0, 5.2), hull_mid))
    # Sleek Tapered Forward Nose Cone (Y = -19..-30)
    parts.append(new_prim("CONE", (0.0, -23.5, 0.1), (-math.pi * 0.5, math.pi / 8.0, 0), (1.28, 1.0, 0.74), hull_light, segs=8, radius1=4.8, radius2=2.4, depth=13.5))
    # Twin Forward Gozanti Mandible Sensor Forks (tapered wedges)
    for sx in (-1, 1):
        parts.append(new_prim("CONE", (sx * 2.9, -27.2, -0.2), (-math.pi * 0.5, math.pi / 4.0, sx * -0.05), (0.95, 1.0, 0.70), hull_mid, segs=4, radius1=2.2, radius2=1.1, depth=10.5))
        parts.append(new_prim("BOX", (sx * 3.1, -31.2, -0.2), (0, 0, 0), (1.6, 1.6, 2.2), hull_dark))
        parts.append(new_prim("CYL", (sx * 3.1, -31.8, 0.3), (math.pi * 0.5, 0, 0), (1, 1, 1), chrome_metal, segs=12, radius1=0.32, depth=1.6))

    # 2. Sleek Sloped Imperial Bridge Superstructure & Recessed Glowing Viewport Strip
    parts.append(new_prim("CONE", (0.0, -16.8, 4.6), (-math.pi * 0.5, math.pi / 4.0, 0), (1.4, 1.0, 0.55), hull_mid, segs=4, radius1=4.6, radius2=3.4, depth=9.5))
    parts.append(new_prim("BOX", (0.0, -20.2, 5.1), (0.34, 0, 0), (6.6, 3.2, 1.9), hull_dark))
    parts.append(new_prim("BOX", (0.0, -21.4, 5.0), (0.34, 0, 0), (5.8, 0.5, 0.75), bridge_glass))
    for sx in (-1, 1):
        parts.append(new_prim("BOX", (sx * 4.4, -16.0, 4.6), (0, sx * 0.25, 0), (1.6, 5.2, 1.4), hull_dark))

    # 3. Dorsal Armored Spine Ribs & Ventral TIE Docking Pylons
    for gy in (-9.0, -2.0, 5.0, 12.0, 19.0):
        parts.append(new_prim("CONE", (0.0, gy, 4.7), (-math.pi * 0.5, math.pi / 4.0, 0), (1.5, 1.0, 0.35), hull_mid, segs=4, radius1=4.4, radius2=3.8, depth=5.2))
        parts.append(new_prim("BOX", (0.0, gy, 5.6), (0, 0, 0), (4.6, 3.4, 0.7), hull_dark))
    parts.append(new_prim("BOX", (0.0, 2.0, -4.6), (0, 0, 0), (8.0, 34.0, 2.0), hull_dark))
    for cy in (-6.5, 7.5):
        parts.append(new_prim("BOX", (0.0, cy, -6.5), (0, 0, 0), (5.6, 4.8, 1.9), hull_dark))
        for sx in (-2.2, 2.2):
            parts.append(new_prim("CYL", (sx, cy, -7.6), (0, 0, 0), (1, 1, 1), chrome_metal, segs=12, radius1=0.60, depth=1.0))

    # 4. Swept Broad Starboard & Port Gozanti Cargo Wings + Tapered Fairings
    for sx in (-1, 1):
        parts.append(new_prim("BOX", (sx * 11.4, 13.5, -0.5), (0, sx * -0.06, sx * 0.34), (15.5, 19.0, 2.6), hull_light))
        parts.append(new_prim("CONE", (sx * 15.8, 17.5, -0.5), (-math.pi * 0.5, math.pi / 4.0, sx * 0.16), (0.85, 1.0, 0.55), hull_mid, segs=4, radius1=4.2, radius2=2.8, depth=15.0))
        parts.append(new_prim("BOX", (sx * 11.2, 4.8, -0.4), (0, 0, sx * 0.34), (13.8, 1.8, 3.0), hull_dark))
        parts.append(new_prim("SPHERE", (sx * 14.5, 19.0, 1.1), (0, 0, 0), (3.2, 6.0, 1.8), hull_mid, segs=18))
        parts.append(new_prim("CYL", (sx * 18.4, 18.5, -0.6), (0, math.pi * 0.5, 0), (1, 1, 1), chrome_metal, segs=16, radius1=1.35, depth=1.0))

    # 5. Dorsal Twin-Laser Turret & Ventral Ball Turret
    parts.append(new_prim("CYL", (0.0, 8.5, 5.8), (0, 0, 0), (1, 1, 1), hull_mid, segs=18, radius1=3.0, depth=1.2))
    parts.append(new_prim("SPHERE", (0.0, 8.5, 6.5), (0, 0, 0), (2.1, 2.3, 1.4), hull_light, segs=16))
    for sx in (-0.7, 0.7):
        parts.append(new_prim("CYL", (sx, 5.2, 6.8), (math.pi * 0.5, 0, 0), (1, 1, 1), chrome_metal, segs=10, radius1=0.22, depth=4.6))

    parts.append(new_prim("SPHERE", (0.0, 12.0, -5.6), (0, 0, 0), (1.9, 2.1, 1.3), hull_dark, segs=14))
    for sx in (-0.55, 0.55):
        parts.append(new_prim("CYL", (sx, 14.2, -5.8), (math.pi * 0.5, 0, 0), (1, 1, 1), chrome_metal, segs=10, radius1=0.18, depth=3.6))

    # 6. Stern Engineering Block & 3 Ion Engine Thruster Cowls matching fotgModels.ts
    parts.append(new_prim("CONE", (0.0, 24.5, 0.2), (-math.pi * 0.5, math.pi / 8.0, 0), (1.55, 1.0, 0.70), hull_mid, segs=8, radius1=5.4, radius2=4.8, depth=12.0))
    parts.append(new_prim("CYL", (0.0, 28.8, 0.2), (math.pi * 0.5, 0, 0), (1, 1, 1), hull_dark, segs=22, radius1=2.7, depth=6.2))
    parts.append(new_prim("TORUS", (0.0, 31.7, 0.2), (math.pi * 0.5, 0, 0), (1, 1, 1), chrome_metal, segs=22, radius1=2.55, radius2=0.28))
    parts.append(new_prim("CYL", (0.0, 31.5, 0.2), (math.pi * 0.5, 0, 0), (1, 1, 1), engine_glow, segs=20, radius1=2.15, depth=0.6))

    for sx in (-1, 1):
        parts.append(new_prim("CYL", (sx * 6.2, 28.6, -0.4), (math.pi * 0.5, 0, 0), (1, 1, 1), hull_dark, segs=20, radius1=2.35, depth=6.0))
        parts.append(new_prim("TORUS", (sx * 6.2, 31.5, -0.4), (math.pi * 0.5, 0, 0), (1, 1, 1), chrome_metal, segs=20, radius1=2.22, radius2=0.25))
        parts.append(new_prim("CYL", (sx * 6.2, 31.3, -0.4), (math.pi * 0.5, 0, 0), (1, 1, 1), engine_glow, segs=18, radius1=1.88, depth=0.6))

    hull = join_bevel_triangulate(parts, "GozantiCruiserHull", bevel_w=0.14, split_deg=44.0)

    # Normalize exact canonical length 64.0 m along Y (glTF +Z) centered around origin
    pts = [hull.matrix_world @ mathutils.Vector(b) for b in hull.bound_box]
    mn = mathutils.Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    mx = mathutils.Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    hull.location.y -= (mn.y + mx.y) * 0.5
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    sc = 64.0 / max(1.0, mx.y - mn.y)
    hull.scale = (sc, sc, sc)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    bake_single_pbr_atlas([hull], tex_size=2048, tag="gozanti_aaa", ao_samples=16)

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
        export_jpeg_quality=90,
    )
    print(f"[OK] Built Clean AAA Gozanti -> {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")
    return out_path


# ---------------------------------------------------------------------------
# 2. AAA Mace Windu Cybernetic Left Arm (public/assets/fotg/mace_cyber_arm.glb)
# ---------------------------------------------------------------------------


def build_mace_cyber_arm() -> Path:
    out_path = FOTG_DIR / "mace_cyber_arm.glb"
    ensure_backup(out_path)
    clear_scene()

    titanium = make_pbr_mat("CyberTitanium", (0.68, 0.71, 0.76), 0.88, 0.25)
    brushed_steel = make_pbr_mat("CyberSteel", (0.48, 0.52, 0.58), 0.92, 0.22)
    dark_chassis = make_pbr_mat("CyberChassis", (0.13, 0.15, 0.19), 0.78, 0.42)
    gold_brass = make_pbr_mat("CyberBrass", (0.80, 0.58, 0.26), 0.92, 0.24)
    copper_wire = make_pbr_mat("CyberCopper", (0.72, 0.36, 0.20), 0.86, 0.32)
    rubber_grip = make_pbr_mat("CyberGrip", (0.08, 0.09, 0.11), 0.10, 0.78)
    jedi_led = make_pbr_mat("CyberJediLed", (0.58, 0.24, 0.98), 0.1, 0.12, emit=(0.72, 0.34, 1.0), emit_strength=2.5)

    # Part A: MaceCyberUpper (elbow joint drum + retention cuff along -Z, origin = (0,0,0))
    upper_parts: List[bpy.types.Object] = []
    upper_parts.append(new_prim("CONE", (0.0, 0.0, -0.042), (0, 0, 0), (1, 1, 1), dark_chassis, segs=24, radius1=0.056, radius2=0.049, depth=0.078))
    upper_parts.append(new_prim("TORUS", (0.0, 0.0, -0.075), (0, 0, 0), (1, 1, 0.7), gold_brass, segs=24, radius1=0.056, radius2=0.0055))
    upper_parts.append(new_prim("TORUS", (0.0, 0.0, -0.020), (0, 0, 0), (1, 1, 0.7), titanium, segs=24, radius1=0.049, radius2=0.005))
    upper_parts.append(new_prim("CYL", (0.0, 0.0, 0.0), (0, math.pi * 0.5, 0), (1, 1, 1), titanium, segs=24, radius1=0.036, depth=0.078))
    upper_parts.append(new_prim("CYL", (0.0, 0.0, 0.0), (0, math.pi * 0.5, 0), (1, 1, 1), dark_chassis, segs=20, radius1=0.026, depth=0.088))
    for sx in (-0.045, 0.045):
        upper_parts.append(new_prim("CYL", (sx, 0.0, 0.0), (0, math.pi * 0.5, 0), (1, 1, 1), gold_brass, segs=16, radius1=0.017, depth=0.012))
    for bz in (-0.014, -0.004, 0.008):
        upper_parts.append(new_prim("TORUS", (0.0, 0.0, bz), (0, 0, 0), (1, 1, 0.65), rubber_grip, segs=20, radius1=0.038, radius2=0.0045))

    upper_obj = join_bevel_triangulate(upper_parts, "MaceCyberUpper", bevel_w=0.0012, split_deg=42.0)
    bpy.context.scene.cursor.location = (0, 0, 0)
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")

    # Part B: MaceCyberForearm (elbow Z=0 -> wrist Z=0.275 -> 5-finger articulated hand Z=0.275..0.445)
    fore_parts: List[bpy.types.Object] = []
    wrist_z = 0.275

    fore_parts.append(new_prim("CYL", (0.0, 0.0, wrist_z * 0.50), (0, 0, 0), (1.0, 0.86, 1.0), dark_chassis, segs=18, radius1=0.030, depth=wrist_z * 0.94))
    for sx in (-0.022, 0.022):
        fore_parts.append(new_prim("CYL", (sx, 0.006, wrist_z * 0.48), (0, 0, 0), (1, 1, 1), brushed_steel, segs=14, radius1=0.0095, depth=wrist_z * 0.88))

    fore_parts.append(new_prim("CONE", (0.0, 0.014, wrist_z * 0.48), (0, 0, 0), (1.12, 0.72, 1.0), titanium, segs=20, radius1=0.037, radius2=0.027, depth=wrist_z * 0.72))
    for vi in range(4):
        vz = 0.08 + vi * 0.040
        vw = 0.046 - vi * 0.003
        fore_parts.append(new_prim("BOX", (0.0, 0.031 - vi * 0.0018, vz), (0.12, 0, 0), (vw, 0.010, 0.024), titanium))
        fore_parts.append(new_prim("BOX", (0.0, 0.034 - vi * 0.0018, vz + 0.013), (0.12, 0, 0), (vw * 0.82, 0.005, 0.006), dark_chassis))

    for sx in (-0.019, 0.019):
        fore_parts.append(new_prim("CYL", (sx, -0.022, 0.095), (0.05, 0, 0), (1, 1, 1), gold_brass, segs=14, radius1=0.0085, depth=0.11))
        fore_parts.append(new_prim("CYL", (sx, -0.020, 0.195), (0.03, 0, 0), (1, 1, 1), brushed_steel, segs=12, radius1=0.0052, depth=0.11))
        fore_parts.append(new_prim("CYL", (sx, -0.022, 0.145), (0, 0, 0), (1, 1, 1), dark_chassis, segs=12, radius1=0.0105, depth=0.018))

    fore_parts.append(new_prim("CYL", (0.0, -0.030, wrist_z * 0.48), (0, 0, 0), (1, 1, 1), copper_wire, segs=10, radius1=0.0052, depth=wrist_z * 0.78))
    fore_parts.append(new_prim("TORUS", (0.0, 0.0, 0.155), (0, 0, 0), (1.08, 0.92, 0.8), dark_chassis, segs=22, radius1=0.035, radius2=0.0055))
    fore_parts.append(new_prim("BOX", (-0.034, 0.008, 0.135), (0, 0, 0), (0.006, 0.012, 0.044), jedi_led))

    fore_parts.append(new_prim("CYL", (0.0, 0.0, wrist_z - 0.016), (0, 0, 0), (1.15, 0.85, 1.0), dark_chassis, segs=20, radius1=0.028, depth=0.034))
    fore_parts.append(new_prim("TORUS", (0.0, 0.0, wrist_z - 0.002), (0, 0, 0), (1.15, 0.85, 0.8), gold_brass, segs=20, radius1=0.025, radius2=0.0045))
    fore_parts.append(new_prim("SPHERE", (0.0, 0.0, wrist_z + 0.006), (0, 0, 0), (1.15, 0.85, 0.85), brushed_steel, segs=16, radius1=0.021))

    palm_z = wrist_z + 0.046
    # Contoured trapezoidal mechanical palm chassis + dorsal armored metacarpal shield
    fore_parts.append(new_prim("CONE", (0.0, 0.0, palm_z), (0, 0, math.pi * 0.25), (1.36, 0.44, 1.0), titanium, segs=4, radius1=0.036, radius2=0.052, depth=0.072))
    fore_parts.append(new_prim("CONE", (0.0, 0.011, palm_z + 0.002), (0, 0, math.pi * 0.25), (1.24, 0.22, 1.0), dark_chassis, segs=4, radius1=0.032, radius2=0.046, depth=0.064))
    fore_parts.append(new_prim("BOX", (0.0, -0.011, palm_z - 0.002), (0, 0, 0), (0.054, 0.006, 0.056), rubber_grip))
    knuckle_z = wrist_z + 0.084
    fore_parts.append(new_prim("CYL", (0.0, -0.002, knuckle_z), (0, math.pi * 0.5, 0), (1, 1, 1), gold_brass, segs=16, radius1=0.0095, depth=0.074))

    finger_specs = [
        (-0.027, 0.076, 0.0085),
        (-0.009, 0.084, 0.0088),
        (0.009, 0.078, 0.0082),
        (0.027, 0.064, 0.0074),
    ]
    for fx, flen, frad in finger_specs:
        l1, l2, l3 = flen * 0.44, flen * 0.32, flen * 0.24
        fore_parts.append(new_prim("SPHERE", (fx, -0.002, knuckle_z), (0, 0, 0), (1, 1, 1), brushed_steel, segs=12, radius1=frad * 1.12))
        a1 = 0.35
        fore_parts.append(new_prim("CYL", (fx, -0.002 - math.sin(a1) * l1 * 0.5, knuckle_z + math.cos(a1) * l1 * 0.5), (a1, 0, 0), (1, 1, 1), titanium, segs=12, radius1=frad, depth=l1))
        j2_y, j2_z = -0.002 - math.sin(a1) * l1, knuckle_z + math.cos(a1) * l1
        fore_parts.append(new_prim("CYL", (fx, j2_y, j2_z), (0, math.pi * 0.5, 0), (1, 1, 1), gold_brass, segs=10, radius1=frad * 0.92, depth=frad * 2.1))
        a2 = 0.78
        fore_parts.append(new_prim("CYL", (fx, j2_y - math.sin(a2) * l2 * 0.5, j2_z + math.cos(a2) * l2 * 0.5), (a2, 0, 0), (1, 1, 1), titanium, segs=12, radius1=frad * 0.88, depth=l2))
        j3_y, j3_z = j2_y - math.sin(a2) * l2, j2_z + math.cos(a2) * l2
        fore_parts.append(new_prim("SPHERE", (fx, j3_y, j3_z), (0, 0, 0), (1, 1, 1), dark_chassis, segs=10, radius1=frad * 0.88))
        a3 = 1.10
        fore_parts.append(new_prim("CYL", (fx, j3_y - math.sin(a3) * l3 * 0.5, j3_z + math.cos(a3) * l3 * 0.5), (a3, 0, 0), (1, 1, 1), dark_chassis, segs=10, radius1=frad * 0.76, depth=l3))
        fore_parts.append(new_prim("SPHERE", (fx, j3_y - math.sin(a3) * l3, j3_z + math.cos(a3) * l3), (0, 0, 0), (1, 1, 1), rubber_grip, segs=10, radius1=frad * 0.74))

    fore_parts.append(new_prim("SPHERE", (-0.036, -0.010, wrist_z + 0.026), (0, 0, 0), (1, 1, 1), gold_brass, segs=12, radius1=0.0115))
    fore_parts.append(new_prim("CYL", (-0.047, -0.020, wrist_z + 0.044), (0.45, 0.0, 0.55), (1, 1, 1), titanium, segs=12, radius1=0.0092, depth=0.036))
    fore_parts.append(new_prim("SPHERE", (-0.055, -0.028, wrist_z + 0.058), (0, 0, 0), (1, 1, 1), dark_chassis, segs=10, radius1=0.0092))
    fore_parts.append(new_prim("CYL", (-0.048, -0.040, wrist_z + 0.072), (0.72, 0.0, -0.35), (1, 1, 1), dark_chassis, segs=10, radius1=0.0078, depth=0.028))

    fore_obj = join_bevel_triangulate(fore_parts, "MaceCyberForearm", bevel_w=0.0008, split_deg=42.0)
    bpy.context.scene.cursor.location = (0, 0, 0)
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")

    bake_single_pbr_atlas([upper_obj, fore_obj], tex_size=1024, tag="mace_cyber_arm", ao_samples=16)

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
        export_jpeg_quality=90,
    )
    print(f"[OK] Built AAA Mace Cyber Arm -> {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")
    return out_path


if __name__ == "__main__":
    build_clean_gozanti()
    build_mace_cyber_arm()
