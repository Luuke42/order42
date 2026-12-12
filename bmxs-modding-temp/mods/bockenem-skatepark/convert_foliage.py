"""Convert downloaded CC-BY-4.0 Sketchfab glTF foliage assets into normalized Unity-ready OBJ + 1024px PBR textures.

Reads from assets/foliage/{spruce_tree,poplar_tree,hanging_plants}/scene.gltf
Writes to output/foliage/:
  - spruce_tree.obj + spruce_{bark,branch}_{albedo,normal}.png
  - poplar_tree.obj + poplar_{bark,branch}_{albedo,normal}.png
  - ivy_fence.obj   + ivy_{albedo,normal}.png
  - foliage_placements.json (exact world-space coordinates around Skatepark Bockenem)
"""

from __future__ import annotations

import json
import math
import os
import shutil
import struct
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(HERE, "assets", "foliage")
OUT_DIR = os.path.join(HERE, "output", "foliage")


def _gltf_component_dtype(comp_type: int) -> np.dtype:
    return {
        5120: np.int8,
        5121: np.uint8,
        5122: np.int16,
        5123: np.uint16,
        5125: np.uint32,
        5126: np.float32,
    }[comp_type]


def _gltf_num_components(acc_type: str) -> int:
    return {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc_type]


def _read_accessor(gltf: Dict[str, Any], bin_data: bytes, acc_idx: int) -> np.ndarray:
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    comp_dt = _gltf_component_dtype(acc["componentType"])
    n_comp = _gltf_num_components(acc["type"])
    count = acc["count"]
    offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = bv.get("byteStride", comp_dt().itemsize * n_comp)

    if stride == comp_dt().itemsize * n_comp:
        arr = np.frombuffer(bin_data, dtype=comp_dt, count=count * n_comp, offset=offset)
        return arr.reshape((count, n_comp)) if n_comp > 1 else arr.copy()

    # Strided read
    out = np.empty((count, n_comp), dtype=comp_dt)
    item_sz = comp_dt().itemsize * n_comp
    for i in range(count):
        pos = offset + i * stride
        out[i] = np.frombuffer(bin_data, dtype=comp_dt, count=n_comp, offset=pos)
    return out if n_comp > 1 else out.reshape(-1)


def _node_local_matrix(node: Dict[str, Any]) -> np.ndarray:
    if "matrix" in node:
        # glTF matrices are column-major -> transpose to row-major for (M @ v)
        return np.array(node["matrix"], dtype=np.float64).reshape((4, 4)).T
    M = np.eye(4, dtype=np.float64)
    if "scale" in node:
        sx, sy, sz = node["scale"]
        S = np.diag([sx, sy, sz, 1.0])
        M = S @ M
    if "rotation" in node:
        x, y, z, w = node["rotation"]
        R = np.array([
            [1 - 2*(y*y + z*z), 2*(x*y - z*w),     2*(x*z + y*w),     0],
            [2*(x*y + z*w),     1 - 2*(x*x + z*z), 2*(y*z - x*w),     0],
            [2*(x*z - y*w),     2*(y*z + x*w),     1 - 2*(x*x + y*y), 0],
            [0,                 0,                 0,                 1],
        ], dtype=np.float64)
        M = R @ M
    if "translation" in node:
        tx, ty, tz = node["translation"]
        T = np.eye(4, dtype=np.float64)
        T[0, 3], T[1, 3], T[2, 3] = tx, ty, tz
        M = T @ M
    return M


def _collect_mesh_instances(gltf: Dict[str, Any]) -> List[Tuple[int, np.ndarray, str]]:
    """Walk scene graph and return list of (mesh_idx, world_matrix_4x4, node_name)."""
    nodes = gltf.get("nodes", [])
    scenes = gltf.get("scenes", [])
    roots = scenes[gltf.get("scene", 0)].get("nodes", []) if scenes else [0]
    results: List[Tuple[int, np.ndarray, str]] = []

    def walk(n_idx: int, parent_m: np.ndarray) -> None:
        node = nodes[n_idx]
        world_m = parent_m @ _node_local_matrix(node)
        if "mesh" in node:
            results.append((node["mesh"], world_m, node.get("name", f"node_{n_idx}")))
        for ch in node.get("children", []):
            walk(ch, world_m)

    for r in roots:
        walk(r, np.eye(4, dtype=np.float64))
    return results


def convert_gltf_to_normalized_obj(
    src_dir: str,
    dst_obj_path: str,
    material_group_map: Dict[str, str],
    mesh_name_filter: Optional[List[str]] = None,
    target_height: float = 1.0,
) -> Dict[str, Any]:
    """Extract selected primitives from a Sketchfab glTF, normalize to Y-up height=`target_height` with base at Y=0."""
    with open(os.path.join(src_dir, "scene.gltf"), "r", encoding="utf-8") as f:
        gltf = json.load(f)
    with open(os.path.join(src_dir, "scene.bin"), "rb") as f:
        bin_data = f.read()

    materials = gltf.get("materials", [])
    meshes = gltf.get("meshes", [])
    instances = _collect_mesh_instances(gltf)

    # Collect transformed vertices per target group
    group_chunks: List[Tuple[str, np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = []
    all_pts = []

    for mesh_idx, world_m, node_name in instances:
        m = meshes[mesh_idx]
        mname = m.get("name", node_name)
        if mesh_name_filter is not None:
            if not any(tok in mname for tok in mesh_name_filter):
                continue

        rot_m = world_m[:3, :3]
        det = float(np.linalg.det(rot_m))
        norm_m = np.linalg.inv(rot_m).T if abs(det) > 1e-12 else np.eye(3)

        for prim in m.get("primitives", []):
            mat_idx = prim.get("material", 0)
            mat_name = materials[mat_idx].get("name", f"mat_{mat_idx}") if mat_idx < len(materials) else "default"
            grp = None
            for key, val in material_group_map.items():
                if key.lower() in mat_name.lower():
                    grp = val
                    break
            if grp is None:
                continue

            pos = _read_accessor(gltf, bin_data, prim["attributes"]["POSITION"]).astype(np.float64)
            ones = np.ones((len(pos), 1), dtype=np.float64)
            wpos = (world_m @ np.hstack([pos, ones]).T).T[:, :3]

            if "NORMAL" in prim["attributes"]:
                nrm = _read_accessor(gltf, bin_data, prim["attributes"]["NORMAL"]).astype(np.float64)
                wnrm = (norm_m @ nrm.T).T
                lens = np.linalg.norm(wnrm, axis=1, keepdims=True)
                wnrm /= np.where(lens > 1e-8, lens, 1.0)
            else:
                wnrm = np.tile(np.array([[0.0, 1.0, 0.0]]), (len(pos), 1))

            if "TEXCOORD_0" in prim["attributes"]:
                uv = _read_accessor(gltf, bin_data, prim["attributes"]["TEXCOORD_0"]).astype(np.float64)
                # Flip V from glTF (top-left) to OBJ/Unity (bottom-left)
                uv[:, 1] = 1.0 - uv[:, 1]
            else:
                uv = np.zeros((len(pos), 2), dtype=np.float64)

            if "indices" in prim:
                idx = _read_accessor(gltf, bin_data, prim["indices"]).astype(np.int64).reshape(-1)
            else:
                idx = np.arange(len(pos), dtype=np.int64)

            if det < 0:
                idx = idx.reshape(-1, 3)[:, [0, 2, 1]].reshape(-1)

            group_chunks.append((grp, wpos, wnrm, uv, idx))
            all_pts.append(wpos)

    if not all_pts:
        raise RuntimeError(f"No matching primitives extracted from {src_dir}")

    cat = np.vstack(all_pts)
    pmin = cat.min(axis=0)
    pmax = cat.max(axis=0)
    raw_h = max(float(pmax[1] - pmin[1]), 1e-6)
    cx = float((pmin[0] + pmax[0]) * 0.5)
    cz = float((pmin[2] + pmax[2]) * 0.5)
    min_y = float(pmin[1])
    scale = target_height / raw_h

    # Write clean grouped OBJ
    os.makedirs(os.path.dirname(os.path.abspath(dst_obj_path)), exist_ok=True)
    v_offset = 1
    total_v = 0
    total_t = 0
    with open(dst_obj_path, "w", encoding="utf-8") as f:
        f.write(f"# Normalized Y-up Unity OBJ (height={target_height:.2f}m, base at Y=0)\n")
        for grp, wpos, wnrm, uv, idx in group_chunks:
            # Normalize: center X/Z, sit base at Y=0, scale to target_height
            npos = np.empty_like(wpos)
            npos[:, 0] = (wpos[:, 0] - cx) * scale
            npos[:, 1] = (wpos[:, 1] - min_y) * scale
            npos[:, 2] = (wpos[:, 2] - cz) * scale

            f.write(f"g {grp}\n")
            for p in npos:
                f.write(f"v {p[0]:.5f} {p[1]:.5f} {p[2]:.5f}\n")
            for t in uv:
                f.write(f"vt {t[0]:.5f} {t[1]:.5f}\n")
            for n in wnrm:
                f.write(f"vn {n[0]:.4f} {n[1]:.4f} {n[2]:.4f}\n")

            tris = idx.reshape(-1, 3) + v_offset
            for a, b, c in tris:
                f.write(f"f {a}/{a}/{a} {b}/{b}/{b} {c}/{c}/{c}\n")

            v_offset += len(npos)
            total_v += len(npos)
            total_t += len(tris)

    print(f"  -> {os.path.basename(dst_obj_path)}: {total_v} verts, {total_t} tris (raw_h={raw_h:.3f} -> {target_height:.2f}m)")
    return {"verts": total_v, "tris": total_t, "target_height": target_height}


def resize_texture(src_path: str, dst_path: str, max_size: int = 1024, keep_alpha: bool = False) -> None:
    img = Image.open(src_path)
    img = img.convert("RGBA" if keep_alpha else "RGB")
    if max(img.size) > max_size:
        img = img.resize((max_size, max_size), Image.LANCZOS)
    img.save(dst_path, optimize=True)


def write_placements_json(out_dir: str) -> None:
    """Export exact real-world Bockenem coordinates for all Sketchfab trees & climbing fence ivy."""
    placements = {
        "coordinate_system": "Unity Y-up meters (matches bockenem_skatepark.obj)",
        "spruce_trees": [
            # South spruce wall behind Quarter Pipe (ref05 & ref08)
            {"x": 7.8, "y": 0.0, "z": -17.0, "height": 11.6, "rot_y_deg": 18.0},
            {"x": 5.5, "y": 0.0, "z": -16.7, "height": 12.2, "rot_y_deg": 94.0},
            {"x": 3.2, "y": 0.0, "z": -16.4, "height": 12.8, "rot_y_deg": 172.0},
            {"x": 0.9, "y": 0.0, "z": -16.2, "height": 12.4, "rot_y_deg": 248.0},
            {"x": -1.4, "y": 0.0, "z": -16.0, "height": 11.9, "rot_y_deg": 35.0},
            {"x": -3.6, "y": 0.0, "z": -15.7, "height": 11.5, "rot_y_deg": 122.0},
            {"x": -5.8, "y": 0.0, "z": -15.4, "height": 11.8, "rot_y_deg": 210.0},
            {"x": -8.0, "y": 0.0, "z": -15.2, "height": 10.6, "rot_y_deg": 305.0},
            {"x": -12.4, "y": 0.0, "z": -14.6, "height": 8.8, "rot_y_deg": 62.0},
            # North spruce row + double spruce behind NE Roll-in (ref07)
            {"x": 6.4, "y": 0.0, "z": 18.2, "height": 12.0, "rot_y_deg": 45.0},
            {"x": 7.9, "y": 0.0, "z": 19.1, "height": 10.8, "rot_y_deg": 155.0},
            {"x": -1.2, "y": 0.0, "z": 19.2, "height": 9.2, "rot_y_deg": 230.0},
            {"x": -4.5, "y": 0.0, "z": 19.6, "height": 10.0, "rot_y_deg": 15.0},
            {"x": -7.6, "y": 0.0, "z": 19.8, "height": 10.5, "rot_y_deg": 110.0},
            {"x": -10.6, "y": 0.0, "z": 20.0, "height": 10.1, "rot_y_deg": 265.0},
            {"x": -13.4, "y": 0.0, "z": 20.0, "height": 9.4, "rot_y_deg": 340.0},
        ],
        "poplar_trees": [
            # Tall West Lombardy Poplars behind West hedge (ref02)
            {"x": -17.4, "y": 0.0, "z": -5.0, "height": 13.0, "rot_y_deg": 22.0},
            {"x": -17.2, "y": 0.0, "z": 0.2, "height": 13.6, "rot_y_deg": 118.0},
            {"x": -17.0, "y": 0.0, "z": 5.4, "height": 13.2, "rot_y_deg": 215.0},
            {"x": -16.8, "y": 0.0, "z": 10.6, "height": 12.6, "rot_y_deg": 310.0},
        ],
        "fence_ivy": [
            # Sporadic climbing ivy clusters along East Doppelstabmattenzaun (ref04, ref07, ref08)
            {"x": 10.42, "y": 0.0, "z": 11.8, "height": 1.85, "rot_y_deg": 90.0},
            {"x": 10.50, "y": 0.0, "z": 8.0, "height": 1.75, "rot_y_deg": 90.0},
            {"x": 10.62, "y": 0.0, "z": 3.6, "height": 1.90, "rot_y_deg": 90.0},
            {"x": 10.72, "y": 0.0, "z": -1.4, "height": 1.70, "rot_y_deg": 90.0},
            {"x": 10.82, "y": 0.0, "z": -6.2, "height": 1.85, "rot_y_deg": 90.0},
            {"x": 10.90, "y": 0.0, "z": -9.8, "height": 1.65, "rot_y_deg": 90.0},
        ],
    }
    with open(os.path.join(out_dir, "foliage_placements.json"), "w", encoding="utf-8") as f:
        json.dump(placements, f, indent=2)


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    print("[Foliage Converter] Converting CC-BY-4.0 Sketchfab assets to Unity OBJ + 1024px textures...")

    # 1. Spruce Tree (Georgeous, CC-BY-4.0)
    sp_src = os.path.join(ASSETS_DIR, "spruce_tree")
    convert_gltf_to_normalized_obj(
        sp_src,
        os.path.join(OUT_DIR, "spruce_tree.obj"),
        material_group_map={"bark": "spruce_bark", "branch": "spruce_branch"},
        target_height=1.0,
    )
    resize_texture(os.path.join(sp_src, "textures", "M_Bark.001_baseColor.png"), os.path.join(OUT_DIR, "spruce_bark_albedo.png"), 1024, False)
    resize_texture(os.path.join(sp_src, "textures", "M_Bark.001_normal.png"), os.path.join(OUT_DIR, "spruce_bark_normal.png"), 1024, False)
    resize_texture(os.path.join(sp_src, "textures", "M_Branch.001_baseColor.png"), os.path.join(OUT_DIR, "spruce_branch_albedo.png"), 1024, True)
    resize_texture(os.path.join(sp_src, "textures", "M_Branch.001_normal.png"), os.path.join(OUT_DIR, "spruce_branch_normal.png"), 1024, False)
    shutil.copyfile(os.path.join(sp_src, "license.txt"), os.path.join(OUT_DIR, "LICENSE_spruce_tree.txt"))

    # 2. Poplar Tree (Georgeous, CC-BY-4.0)
    pp_src = os.path.join(ASSETS_DIR, "poplar_tree")
    convert_gltf_to_normalized_obj(
        pp_src,
        os.path.join(OUT_DIR, "poplar_tree.obj"),
        material_group_map={"bark": "poplar_bark", "branch": "poplar_branch"},
        target_height=1.0,
    )
    resize_texture(os.path.join(pp_src, "textures", "M_Bark.011_baseColor.png"), os.path.join(OUT_DIR, "poplar_bark_albedo.png"), 1024, False)
    resize_texture(os.path.join(pp_src, "textures", "M_Bark.011_normal.png"), os.path.join(OUT_DIR, "poplar_bark_normal.png"), 1024, False)
    resize_texture(os.path.join(pp_src, "textures", "M_Branch.011_baseColor.png"), os.path.join(OUT_DIR, "poplar_branch_albedo.png"), 1024, True)
    resize_texture(os.path.join(pp_src, "textures", "M_Branch.011_normal.png"), os.path.join(OUT_DIR, "poplar_branch_normal.png"), 1024, False)
    shutil.copyfile(os.path.join(pp_src, "license.txt"), os.path.join(OUT_DIR, "LICENSE_poplar_tree.txt"))

    # 3. Hanging / Climbing Fence Ivy (LOLIPOP, CC-BY-4.0 — clean no-flowers LOD2 cluster)
    iv_src = os.path.join(ASSETS_DIR, "hanging_plants")
    convert_gltf_to_normalized_obj(
        iv_src,
        os.path.join(OUT_DIR, "ivy_fence.obj"),
        material_group_map={"hanging_plant": "ivy_leaves"},
        mesh_name_filter=["Hanging_plant_side_5_no_flowers_floor_LOD2_Hanging_plant_mat_0"],
        target_height=1.0,
    )
    resize_texture(os.path.join(iv_src, "textures", "Hanging_plant_mat_baseColor.png"), os.path.join(OUT_DIR, "ivy_albedo.png"), 1024, True)
    resize_texture(os.path.join(iv_src, "textures", "Hanging_plant_mat_normal.png"), os.path.join(OUT_DIR, "ivy_normal.png"), 1024, False)
    shutil.copyfile(os.path.join(iv_src, "license.txt"), os.path.join(OUT_DIR, "LICENSE_hanging_plants.txt"))

    write_placements_json(OUT_DIR)
    print(f"[Foliage Converter] Done -> {OUT_DIR}")


if __name__ == "__main__":
    main()
