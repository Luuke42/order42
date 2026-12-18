"""
Convert user-supplied high-detail Podracer GLBs into game-ready split assets
for Escape the Order 42 (public/assets/podracers/pod_<id>.glb).

Exports named child meshes expected by src/entities/podracerModels.ts:
  - CockpitPod
  - EngineL
  - EngineR

Blender <-> glTF coordinate convention (export_yup=True):
  - Blender +X -> glTF +X (Right)
  - Blender -Y -> glTF +Z (Forward)
  - Blender +Z -> glTF +Y (Up)

Note: hover.ts applies PODRACER_ROSTER[id].nacelleScale (sx, sy, sz in glTF)
directly onto nacelles[0/1].root at runtime. We divide out that runtime scale
during export so the assembled in-game proportions are 100% distortion-free.
"""

import argparse
import math
from pathlib import Path
from typing import Dict, List, Set, Tuple

import bmesh
import bpy
import mathutils

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_POD_DIR = REPO_ROOT / "public" / "assets" / "podracers"

PRESETS: Dict[str, dict] = {
    "sebulba": {
        "split_mode": "face_x_split",
        "forward_axis": "+X",
        "nacelle_scale": (1.22, 1.22, 1.16),
        "nacelle_span": 2.12,
        "world_engine_scale": 0.39,
        "world_cockpit_scale": 0.72,
        "cockpit_pivot_raw": (-2.85, 0.0, 1.05),
        "engine_rear_x_raw": 3.00,
        "engine_core_y_raw": 3.65,
        "engine_core_z_raw": 3.31,
        "target_rear_local_z": -1.82,
        "cockpit_max_x": 0.30,
        "engine_min_x": 2.98,
        "weld_dist": 0.002,
        "target_tris_cockpit": 7500,
        "target_tris_engine": 11500,
    },
    "teemto": {
        "split_mode": "object_split",
        "forward_axis": "+Y",
        "nacelle_scale": (1.0, 1.0, 1.0),
        "nacelle_span": 1.72,
        "world_engine_scale": 0.00108,
        "world_cockpit_scale": 0.00145,
        "cockpit_pivot_raw": (0.0, 0.0, -40.0),
        "engine_rear_y_raw": 2431.0,
        "engine_core_x_raw": 1020.0,
        "engine_core_z_raw": -1290.0,
        "target_rear_local_z": -1.82,
        "exclude_name_substrings": ("Chasis-010", "Rayos", "Icosphere"),
        "cockpit_name_substrings": ("Gabina", "Chasis"),
        "engine_name_substrings": ("Propulsores",),
        "weld_dist": 0.05,
        "target_tris_cockpit": 10000,
        "target_tris_engine": 11000,
    },
    "anakin": {
        "split_mode": "cockpit_plus_twin_engine_mesh",
        "forward_axis": "-Y",
        "nacelle_scale": (1.0, 1.0, 1.0),
        "nacelle_span": 1.75,
        "world_engine_scale": 0.80,
        "world_cockpit_scale": 0.80,
        "cockpit_pivot_raw": (0.0, 12.40, 4.85),
        "engine_rear_y_raw": 6.05,
        "engine_core_x_raw": 1.935,
        "engine_core_z_raw": 3.665,
        "target_rear_local_z": -1.82,
        "cockpit_object_names": ("Object_2",),
        "engine_object_names": ("Object_3",),
        "engine_cable_max_y": 6.30,
        "engine_cable_min_abs_x": 1.30,
        "engine_cable_top_min_z": 4.16,
        "engine_cable_top_min_y": 2.80,
        "weld_dist": 0.0,
        "target_tris_cockpit": 12000,
        "target_tris_engine": 12000,
    },
    "bumpy": {
        "split_mode": "spatial_objects",
        "forward_axis": "-Y",
        "nacelle_scale": (1.0, 1.0, 1.0),
        "nacelle_span": 2.16,
        "world_engine_scale": 9.0,
        "world_cockpit_scale": 12.5,
        "cockpit_pivot_raw": (0.0, 0.295, 0.155),
        "engine_rear_y_raw": -0.15,
        "engine_core_x_raw": 0.255,
        "engine_core_z_raw": 0.160,
        "target_rear_local_z": -1.82,
        "min_center_x": -0.50,
        "cockpit_min_y": 0.15,
        "exclude_material_names": (
            "material_32",
            "050A43D_c_png",
            "1130998_c_png",
            "177F2E9_c_png",
            "DEF53C_c_png",
            "9811D32_c_png",
        ),
        "weld_dist": 0.0,
        "target_tris_cockpit": 16000,
        "target_tris_engine": 10000,
        "export_image_format": "AUTO",
    },
}


def collect_reachable_images(root_node: bpy.types.Node, visited: Set[int], out: Set[bpy.types.Image]) -> None:
    ptr = root_node.as_pointer()
    if ptr in visited:
        return
    visited.add(ptr)
    if root_node.type == "TEX_IMAGE" and root_node.image is not None:
        out.add(root_node.image)
    for inp in root_node.inputs:
        for link in inp.links:
            collect_reachable_images(link.from_node, visited, out)


def cleanup_materials_and_images() -> None:
    kept_images: Set[bpy.types.Image] = set()
    keep_sockets = {
        "Base Color",
        "Roughness",
        "Metallic",
        "Normal",
        "Emission",
        "Emission Color",
        "Emission Strength",
    }
    for mat in bpy.data.materials:
        if hasattr(mat, "blend_method"):
            mat.blend_method = "OPAQUE"
        nt = getattr(mat, "node_tree", None)
        if not nt:
            continue
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bsdf:
            continue
        for drop_name in ("Alpha", "Specular IOR Level", "Specular"):
            sock = bsdf.inputs.get(drop_name)
            if sock is not None:
                for lnk in list(sock.links):
                    nt.links.remove(lnk)
                if drop_name == "Alpha":
                    sock.default_value = 1.0
        for sname in keep_sockets:
            sock = bsdf.inputs.get(sname)
            if sock is not None:
                for lnk in sock.links:
                    collect_reachable_images(lnk.from_node, set(), kept_images)

    for img in list(bpy.data.images):
        if img not in kept_images:
            bpy.data.images.remove(img)


def select_albedo_nodes_for_workbench() -> None:
    for mat in bpy.data.materials:
        nt = getattr(mat, "node_tree", None)
        if not nt:
            continue
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bsdf:
            continue
        bc = bsdf.inputs.get("Base Color")
        if bc and bc.is_linked:
            src = bc.links[0].from_node
            if src.type == "TEX_IMAGE":
                nt.nodes.active = src


def make_yaw_for_forward(forward_axis: str) -> float:
    if forward_axis == "+X":
        return -math.pi * 0.5
    if forward_axis == "-X":
        return math.pi * 0.5
    if forward_axis == "+Y":
        return math.pi
    return 0.0


def count_tris(obj: bpy.types.Object) -> int:
    return sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)


def join_and_bake_world(objs: List[bpy.types.Object], name: str) -> bpy.types.Object:
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    try:
        bpy.ops.object.material_slot_remove_unused()
    except Exception:
        pass
    return joined


def extract_tagged_part(
    source_obj: bpy.types.Object,
    name: str,
    tag_value: int,
    layer_name: str,
    weld_dist: float,
) -> bpy.types.Object:
    part = source_obj.copy()
    part.data = source_obj.data.copy()
    part.name = name
    part.data.name = f"{name}_mesh"
    bpy.context.collection.objects.link(part)

    bm = bmesh.new()
    bm.from_mesh(part.data)
    layer = bm.faces.layers.int.get(layer_name)
    if layer is not None:
        del_faces = [f for f in bm.faces if f[layer] != tag_value]
        if del_faces:
            bmesh.ops.delete(bm, geom=del_faces, context="FACES")
        bm.faces.layers.int.remove(layer)
    loose_verts = [v for v in bm.verts if not v.link_faces]
    if loose_verts:
        bmesh.ops.delete(bm, geom=loose_verts, context="VERTS")
    if weld_dist > 0 and len(bm.verts) > 0:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld_dist)
    bm.normal_update()
    bm.to_mesh(part.data)
    bm.free()

    bpy.ops.object.select_all(action="DESELECT")
    part.select_set(True)
    bpy.context.view_layer.objects.active = part
    try:
        bpy.ops.object.material_slot_remove_unused()
    except Exception:
        pass
    return part


def transform_mesh_verts(obj: bpy.types.Object, mat: mathutils.Matrix) -> None:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.transform(bm, matrix=mat, verts=bm.verts)
    bm.normal_update()
    bm.to_mesh(obj.data)
    bm.free()


def decimate_to_target(obj: bpy.types.Object, target_tris: int) -> None:
    cur = count_tris(obj)
    if cur <= int(target_tris * 1.05):
        return
    ratio = max(0.02, min(1.0, target_tris / float(max(1, cur))))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    dec = obj.modifiers.new("DecimateTarget", "DECIMATE")
    dec.decimate_type = "COLLAPSE"
    dec.ratio = ratio
    dec.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=dec.name)
    bpy.ops.object.shade_smooth()


def split_face_x(preset: dict) -> Dict[str, bpy.types.Object]:
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError("No meshes found")
    joined = join_and_bake_world(meshes, "_JoinedRaw")

    bm = bmesh.new()
    bm.from_mesh(joined.data)
    bm.faces.ensure_lookup_table()
    layer_name = "pod_part_tag"
    tag_layer = bm.faces.layers.int.get(layer_name) or bm.faces.layers.int.new(layer_name)

    cp_max_x = float(preset["cockpit_max_x"])
    eng_min_x = float(preset["engine_min_x"])
    counts = {-1: 0, 0: 0, 1: 0, 2: 0}

    for f in bm.faces:
        c = f.calc_center_median()
        if c.x <= cp_max_x:
            # Trim dangling tow-cable tips flanking the cockpit nose tip
            if c.x > -0.35 and abs(c.y) > 0.60:
                tag = -1
            else:
                tag = 0  # CockpitPod
        elif c.x >= eng_min_x:
            # Trim arching tow-cable tails extending inboard or above the rear exhaust nozzle
            if (c.x < 6.00 and (abs(c.y) < 2.20 or c.z > 4.72)) or (
                c.x < 5.55 and c.z > 4.05 and abs(c.y) < 3.40
            ):
                tag = -1
            elif c.y > 0.0:
                tag = 1  # EngineR (maps to glTF +X after -90 deg Z yaw)
            else:
                tag = 2  # EngineL (maps to glTF -X after -90 deg Z yaw)
        else:
            tag = -1  # Static cables between cockpit and engines
        f[tag_layer] = tag
        counts[tag] = counts.get(tag, 0) + 1

    print(f"Face-X classification: {counts}")
    bm.to_mesh(joined.data)
    bm.free()

    weld = float(preset.get("weld_dist", 0.002))
    parts = {
        "CockpitPod": extract_tagged_part(joined, "CockpitPod", 0, layer_name, weld),
        "EngineR": extract_tagged_part(joined, "EngineR", 1, layer_name, weld),
        "EngineL": extract_tagged_part(joined, "EngineL", 2, layer_name, weld),
    }
    joined_mesh = joined.data
    bpy.data.objects.remove(joined, do_unlink=True)
    bpy.data.meshes.remove(joined_mesh)
    return parts


def split_by_objects(preset: dict) -> Dict[str, bpy.types.Object]:
    bpy.context.view_layer.update()
    excludes = tuple(preset["exclude_name_substrings"])
    cockpit_keys = tuple(preset["cockpit_name_substrings"])
    engine_keys = tuple(preset["engine_name_substrings"])

    cp_objs: List[bpy.types.Object] = []
    eng_l_objs: List[bpy.types.Object] = []
    eng_r_objs: List[bpy.types.Object] = []
    to_drop: List[bpy.types.Object] = []

    for o in list(bpy.data.objects):
        if o.type != "MESH":
            continue
        nm = o.name
        if any(ex in nm for ex in excludes):
            to_drop.append(o)
            continue
        if any(k in nm for k in engine_keys):
            mw = o.matrix_world
            pts = [mw @ mathutils.Vector(b) for b in o.bound_box]
            cx = sum(p.x for p in pts) / float(len(pts))
            # After rotZ(180 deg) for forward_axis=+Y: raw +X -> Blender -X (EngineL), raw -X -> Blender +X (EngineR)
            if cx >= 0.0:
                eng_l_objs.append(o)
            else:
                eng_r_objs.append(o)
        elif any(k in nm for k in cockpit_keys):
            cp_objs.append(o)
        else:
            to_drop.append(o)

    for d in to_drop:
        me = d.data
        bpy.data.objects.remove(d, do_unlink=True)
        if me.users == 0:
            bpy.data.meshes.remove(me)

    if not cp_objs or not eng_l_objs or not eng_r_objs:
        raise RuntimeError(f"Object split incomplete: cp={len(cp_objs)} engL={len(eng_l_objs)} engR={len(eng_r_objs)}")

    parts = {
        "CockpitPod": join_and_bake_world(cp_objs, "CockpitPod"),
        "EngineL": join_and_bake_world(eng_l_objs, "EngineL"),
        "EngineR": join_and_bake_world(eng_r_objs, "EngineR"),
    }
    weld = float(preset.get("weld_dist", 0.05))
    for obj in parts.values():
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        if weld > 0 and len(bm.verts) > 0:
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld)
        bm.normal_update()
        bm.to_mesh(obj.data)
        bm.free()
    return parts


def split_cockpit_plus_twin_engine_mesh(preset: dict) -> Dict[str, bpy.types.Object]:
    bpy.context.view_layer.update()
    cp_names = set(preset["cockpit_object_names"])
    eng_names = set(preset["engine_object_names"])

    cp_objs: List[bpy.types.Object] = []
    eng_objs: List[bpy.types.Object] = []
    to_drop: List[bpy.types.Object] = []

    for o in list(bpy.data.objects):
        if o.type != "MESH":
            continue
        if o.name in cp_names:
            cp_objs.append(o)
        elif o.name in eng_names:
            eng_objs.append(o)
        else:
            to_drop.append(o)

    for d in to_drop:
        me = d.data
        bpy.data.objects.remove(d, do_unlink=True)
        if me.users == 0:
            bpy.data.meshes.remove(me)

    if not cp_objs or not eng_objs:
        raise RuntimeError(f"Twin-engine split incomplete: cp={len(cp_objs)} eng={len(eng_objs)}")

    weld = float(preset.get("weld_dist", 0.0))
    cockpit_pod = join_and_bake_world(cp_objs, "CockpitPod")
    if weld > 0:
        bm_cp = bmesh.new()
        bm_cp.from_mesh(cockpit_pod.data)
        if len(bm_cp.verts) > 0:
            bmesh.ops.remove_doubles(bm_cp, verts=bm_cp.verts, dist=weld)
        bm_cp.normal_update()
        bm_cp.to_mesh(cockpit_pod.data)
        bm_cp.free()

    raw_engines = join_and_bake_world(eng_objs, "_RawEngines")
    bm = bmesh.new()
    bm.from_mesh(raw_engines.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    layer_name = "pod_part_tag"
    tag_layer = bm.faces.layers.int.get(layer_name) or bm.faces.layers.int.new(layer_name)

    max_y = float(preset["engine_cable_max_y"])
    min_abs_x_lim = float(preset["engine_cable_min_abs_x"])
    top_min_z = float(preset["engine_cable_top_min_z"])
    top_min_y = float(preset["engine_cable_top_min_y"])
    is_neg_y = preset["forward_axis"] == "-Y"

    visited: Set[int] = set()
    island_counts = {-1: 0, 1: 0, 2: 0}
    face_counts = {-1: 0, 1: 0, 2: 0}

    for f in bm.faces:
        if f.index in visited:
            continue
        stack = [f]
        comp = []
        visited.add(f.index)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for v in cur.verts:
                for nf in v.link_faces:
                    if nf.index not in visited:
                        visited.add(nf.index)
                        stack.append(nf)

        pts = [v.co for face in comp for v in face.verts]
        mn_x = min(p.x for p in pts)
        mx_x = max(p.x for p in pts)
        mx_y = max(p.y for p in pts)
        mn_z = min(p.z for p in pts)
        min_abs_x = min(abs(mn_x), abs(mx_x))
        cx = 0.5 * (mn_x + mx_x)

        if mx_y > max_y or min_abs_x < min_abs_x_lim or (mn_z >= top_min_z and mx_y > top_min_y):
            tag = -1
        elif is_neg_y:
            tag = 1 if cx >= 0.0 else 2
        else:
            tag = 2 if cx >= 0.0 else 1

        for face in comp:
            face[tag_layer] = tag
        island_counts[tag] = island_counts.get(tag, 0) + 1
        face_counts[tag] = face_counts.get(tag, 0) + len(comp)

    print(f"Twin-engine island classification: islands={island_counts} faces={face_counts}")
    bm.to_mesh(raw_engines.data)
    bm.free()

    parts = {
        "CockpitPod": cockpit_pod,
        "EngineR": extract_tagged_part(raw_engines, "EngineR", 1, layer_name, weld),
        "EngineL": extract_tagged_part(raw_engines, "EngineL", 2, layer_name, weld),
    }
    raw_mesh = raw_engines.data
    bpy.data.objects.remove(raw_engines, do_unlink=True)
    if raw_mesh.users == 0:
        bpy.data.meshes.remove(raw_mesh)
    return parts


def split_spatial_objects(preset: dict) -> Dict[str, bpy.types.Object]:
    bpy.context.view_layer.update()
    min_cx = float(preset.get("min_center_x", -1e9))
    cp_min_y = float(preset["cockpit_min_y"])
    exclude_mats = set(preset.get("exclude_material_names", ()))
    is_neg_y = preset["forward_axis"] == "-Y"

    cp_objs: List[bpy.types.Object] = []
    eng_r_objs: List[bpy.types.Object] = []
    eng_l_objs: List[bpy.types.Object] = []
    to_drop: List[bpy.types.Object] = []

    for o in list(bpy.data.objects):
        if o.type != "MESH":
            continue
        mw = o.matrix_world
        pts = [mw @ v.co for v in o.data.vertices]
        if not pts:
            to_drop.append(o)
            continue
        mn_x = min(p.x for p in pts)
        mx_x = max(p.x for p in pts)
        mn_y = min(p.y for p in pts)
        cx = 0.5 * (mn_x + mx_x)
        obj_mats = {m.name for m in o.data.materials if m}

        if cx < min_cx or bool(obj_mats & exclude_mats):
            to_drop.append(o)
        elif mn_y >= cp_min_y:
            cp_objs.append(o)
        elif is_neg_y:
            if cx >= 0.0:
                eng_r_objs.append(o)
            else:
                eng_l_objs.append(o)
        else:
            if cx >= 0.0:
                eng_l_objs.append(o)
            else:
                eng_r_objs.append(o)

    for d in to_drop:
        me = d.data
        bpy.data.objects.remove(d, do_unlink=True)
        if me.users == 0:
            bpy.data.meshes.remove(me)

    print(
        f"Spatial object split: cp={len(cp_objs)} engR={len(eng_r_objs)} engL={len(eng_l_objs)} dropped={len(to_drop)}"
    )
    if not cp_objs or not eng_l_objs or not eng_r_objs:
        raise RuntimeError(f"Spatial object split incomplete: cp={len(cp_objs)} engL={len(eng_l_objs)} engR={len(eng_r_objs)}")

    parts = {
        "CockpitPod": join_and_bake_world(cp_objs, "CockpitPod"),
        "EngineR": join_and_bake_world(eng_r_objs, "EngineR"),
        "EngineL": join_and_bake_world(eng_l_objs, "EngineL"),
    }
    weld = float(preset.get("weld_dist", 0.0))
    if weld > 0:
        for obj in parts.values():
            bm = bmesh.new()
            bm.from_mesh(obj.data)
            if len(bm.verts) > 0:
                bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld)
            bm.normal_update()
            bm.to_mesh(obj.data)
            bm.free()
    return parts


def apply_part_transforms(parts: Dict[str, bpy.types.Object], preset: dict) -> None:
    yaw = make_yaw_for_forward(preset["forward_axis"])
    rot_m = mathutils.Matrix.Rotation(yaw, 4, "Z")

    cp_pivot = mathutils.Vector(preset["cockpit_pivot_raw"])
    cp_s = float(preset["world_cockpit_scale"])
    cp_mat = mathutils.Matrix.Scale(cp_s, 4) @ rot_m @ mathutils.Matrix.Translation(-cp_pivot)
    transform_mesh_verts(parts["CockpitPod"], cp_mat)

    ns = preset["nacelle_scale"]
    es = float(preset["world_engine_scale"])
    inv_scale_m = mathutils.Matrix.Diagonal((es / ns[0], es / ns[2], es / ns[1], 1.0))
    rear_y_offset = -float(preset["target_rear_local_z"])  # glTF Z -> Blender -Y

    if preset["forward_axis"] == "+X":
        # EngineR raw +Y, EngineL raw -Y
        pivots = {
            "EngineR": (
                float(preset["engine_rear_x_raw"]),
                float(preset["engine_core_y_raw"]),
                float(preset["engine_core_z_raw"]),
            ),
            "EngineL": (
                float(preset["engine_rear_x_raw"]),
                -float(preset["engine_core_y_raw"]),
                float(preset["engine_core_z_raw"]),
            ),
        }
    elif preset["forward_axis"] == "-Y":
        # yaw = 0: EngineR raw +X, EngineL raw -X
        pivots = {
            "EngineR": (
                float(preset["engine_core_x_raw"]),
                float(preset["engine_rear_y_raw"]),
                float(preset["engine_core_z_raw"]),
            ),
            "EngineL": (
                -float(preset["engine_core_x_raw"]),
                float(preset["engine_rear_y_raw"]),
                float(preset["engine_core_z_raw"]),
            ),
        }
    else:
        # forward_axis == "+Y": EngineL raw +X, EngineR raw -X
        pivots = {
            "EngineL": (
                float(preset["engine_core_x_raw"]),
                float(preset["engine_rear_y_raw"]),
                float(preset["engine_core_z_raw"]),
            ),
            "EngineR": (
                -float(preset["engine_core_x_raw"]),
                float(preset["engine_rear_y_raw"]),
                float(preset["engine_core_z_raw"]),
            ),
        }

    for nm, piv_t in pivots.items():
        eng_mat = (
            mathutils.Matrix.Translation((0.0, rear_y_offset, 0.0))
            @ inv_scale_m
            @ rot_m
            @ mathutils.Matrix.Translation(-mathutils.Vector(piv_t))
        )
        transform_mesh_verts(parts[nm], eng_mat)


def render_assembled_preview(
    parts: Dict[str, bpy.types.Object],
    preset: dict,
    preview_dir: Path,
    pod_id: str,
) -> None:
    preview_dir.mkdir(parents=True, exist_ok=True)
    select_albedo_nodes_for_workbench()
    ns = preset["nacelle_scale"]
    span = float(preset["nacelle_span"])

    # Exact runtime layout from src/vehicles/hover.ts (glTF (x,y,z) -> Blender (x,-z,y))
    saved: Dict[str, Tuple[Tuple[float, float, float], Tuple[float, float, float]]] = {}
    layout = {
        "CockpitPod": ((0.0, 2.2, -0.1), (1.0, 1.0, 1.0)),
        "EngineR": ((span, -3.8, 0.08), (ns[0], ns[2], ns[1])),
        "EngineL": ((-span, -3.8, 0.08), (ns[0], ns[2], ns[1])),
    }
    for nm, (loc, sc) in layout.items():
        obj = parts[nm]
        saved[nm] = (tuple(obj.location), tuple(obj.scale))
        obj.location = loc
        obj.scale = sc

    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.render.resolution_x = 1280
    sc.render.resolution_y = 720
    sc.display.shading.light = "STUDIO"
    sc.display.shading.color_type = "TEXTURE"

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 42.0
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    sc.collection.objects.link(cam)
    sc.camera = cam

    def shoot(loc: Tuple[float, float, float], target: Tuple[float, float, float], filename: str) -> None:
        cam.location = mathutils.Vector(loc)
        direction = mathutils.Vector(target) - cam.location
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = str(preview_dir / filename)
        bpy.ops.render.render(write_still=True)

    shoot((8.2, -9.8, 3.6), (0.0, -1.6, 0.0), f"{pod_id}_verify_3q_front.png")
    shoot((-8.4, 6.4, 3.5), (0.0, -1.4, 0.0), f"{pod_id}_verify_3q_rear.png")
    shoot((0.0, -1.5, 16.5), (0.0, -1.5, 0.0), f"{pod_id}_verify_top.png")

    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cam_data)
    for nm, (loc, sc_orig) in saved.items():
        parts[nm].location = loc
        parts[nm].scale = sc_orig


def convert_podracer(pod_id: str, input_path: Path, output_path: Path, preview_dir: Path | None) -> None:
    if pod_id not in PRESETS:
        raise ValueError(f"Unknown podracer preset '{pod_id}'. Available: {list(PRESETS.keys())}")
    preset = PRESETS[pod_id]

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(input_path))
    bpy.context.view_layer.update()

    cleanup_materials_and_images()

    if preset["split_mode"] == "face_x_split":
        parts = split_face_x(preset)
    elif preset["split_mode"] == "cockpit_plus_twin_engine_mesh":
        parts = split_cockpit_plus_twin_engine_mesh(preset)
    elif preset["split_mode"] == "spatial_objects":
        parts = split_spatial_objects(preset)
    else:
        parts = split_by_objects(preset)

    apply_part_transforms(parts, preset)

    decimate_to_target(parts["CockpitPod"], int(preset["target_tris_cockpit"]))
    decimate_to_target(parts["EngineR"], int(preset["target_tris_engine"]))
    decimate_to_target(parts["EngineL"], int(preset["target_tris_engine"]))

    for nm, obj in parts.items():
        tris = count_tris(obj)
        xs = [v.co.x for v in obj.data.vertices]
        ys = [v.co.y for v in obj.data.vertices]
        zs = [v.co.z for v in obj.data.vertices]
        print(
            f"PART {nm}: verts={len(obj.data.vertices)} tris={tris} "
            f"X=[{min(xs):.3f},{max(xs):.3f}] Y=[{min(ys):.3f},{max(ys):.3f}] Z=[{min(zs):.3f},{max(zs):.3f}]"
        )

    if preview_dir is not None:
        render_assembled_preview(parts, preset, preview_dir, pod_id)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in parts.values():
        obj.select_set(True)
    bpy.context.view_layer.objects.active = parts["CockpitPod"]

    bpy.ops.export_scene.gltf(
        filepath=str(output_path),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format=str(preset.get("export_image_format", "JPEG")),
        export_jpeg_quality=80,
    )
    size_mb = output_path.stat().st_size / (1024.0 * 1024.0)
    print(f"EXPORTED: {output_path} ({size_mb:.2f} MB)")


def parse_args() -> argparse.Namespace:
    import sys

    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Convert Podracer GLB for Escape the Order 42")
    parser.add_argument("--id", required=True, help="Podracer preset ID (e.g. sebulba, teemto)")
    parser.add_argument("--input", required=True, help="Input GLB path")
    parser.add_argument("--output", default="", help="Optional output GLB path")
    parser.add_argument("--preview-dir", default="", help="Optional directory to render preview PNGs")
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    out = Path(args.output) if args.output else (DEFAULT_POD_DIR / f"pod_{args.id}.glb")
    prev = Path(args.preview_dir) if args.preview_dir else None
    convert_podracer(args.id, Path(args.input), out, prev)
