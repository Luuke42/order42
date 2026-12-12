"""Shared 3D mesh (.obj + binary glTF .glb) and Unity HDRP PBR texture utilities.

Requires only Python standard library + numpy + Pillow.
"""

from __future__ import annotations

import json
import math
import os
import struct
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image


class MeshBuilder:
    """Builds indexed triangle meshes with positions, normals, and UVs.

    Coordinate system follows Unity/glTF right-handed Y-up meters (1 unit = 1 meter).
    """

    def __init__(self, name: str = "Mesh") -> None:
        self.name = name
        self.positions: List[Tuple[float, float, float]] = []
        self.normals: List[Tuple[float, float, float]] = []
        self.uvs: List[Tuple[float, float]] = []
        self.indices: List[int] = []
        self.groups: List[Tuple[str, int, int]] = []  # (name, start_index, count)

    def add_vertex(
        self,
        pos: Tuple[float, float, float],
        normal: Tuple[float, float, float] = (0.0, 1.0, 0.0),
        uv: Tuple[float, float] = (0.0, 0.0),
    ) -> int:
        idx = len(self.positions)
        self.positions.append((float(pos[0]), float(pos[1]), float(pos[2])))
        nx, ny, nz = float(normal[0]), float(normal[1]), float(normal[2])
        length = math.sqrt(nx * nx + ny * ny + nz * nz)
        if length > 1e-8:
            nx, ny, nz = nx / length, ny / length, nz / length
        else:
            nx, ny, nz = 0.0, 1.0, 0.0
        self.normals.append((nx, ny, nz))
        self.uvs.append((float(uv[0]), float(uv[1])))
        return idx

    def add_triangle(self, a: int, b: int, c: int) -> None:
        self.indices.extend([a, b, c])

    def add_quad(self, a: int, b: int, c: int, d: int) -> None:
        self.indices.extend([a, b, c, a, c, d])

    def begin_group(self, name: str) -> int:
        return len(self.indices)

    def end_group(self, name: str, start_idx: int) -> None:
        count = len(self.indices) - start_idx
        if count > 0:
            self.groups.append((name, start_idx, count))

    def add_box(
        self,
        center: Tuple[float, float, float],
        size: Tuple[float, float, float],
        rot_y_deg: float = 0.0,
        uv_scale: float = 1.0,
        group_name: Optional[str] = None,
    ) -> None:
        """Add an oriented box centered at `center` with dimensions `size` (wx, hy, dz)."""
        start = self.begin_group(group_name or "box")
        cx, cy, cz = center
        hx, hy, hz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
        rad = math.radians(rot_y_deg)
        cos_r, sin_r = math.cos(rad), math.sin(rad)

        def xf(x: float, y: float, z: float) -> Tuple[float, float, float]:
            rx = x * cos_r + z * sin_r + cx
            rz = -x * sin_r + z * cos_r + cz
            return (rx, y + cy, rz)

        def xf_n(x: float, y: float, z: float) -> Tuple[float, float, float]:
            return (x * cos_r + z * sin_r, y, -x * sin_r + z * cos_r)

        faces = [
            # +Y top
            ([(-hx, hy, hz), (hx, hy, hz), (hx, hy, -hz), (-hx, hy, -hz)], (0, 1, 0), size[0], size[2]),
            # -Y bottom
            ([(-hx, -hy, -hz), (hx, -hy, -hz), (hx, -hy, hz), (-hx, -hy, hz)], (0, -1, 0), size[0], size[2]),
            # +Z front
            ([(-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)], (0, 0, 1), size[0], size[1]),
            # -Z back
            ([(hx, -hy, -hz), (-hx, -hy, -hz), (-hx, hy, -hz), (hx, hy, -hz)], (0, 0, -1), size[0], size[1]),
            # +X right
            ([(hx, -hy, hz), (hx, -hy, -hz), (hx, hy, -hz), (hx, hy, hz)], (1, 0, 0), size[2], size[1]),
            # -X left
            ([(-hx, -hy, -hz), (-hx, -hy, hz), (-hx, hy, hz), (-hx, hy, -hz)], (-1, 0, 0), size[2], size[1]),
        ]
        for corners, norm, u_dim, v_dim in faces:
            n = xf_n(*norm)
            u = u_dim * uv_scale
            v = v_dim * uv_scale
            uv_coords = [(0.0, 0.0), (u, 0.0), (u, v), (0.0, v)]
            idxs = [self.add_vertex(xf(*p), n, uv_coords[i]) for i, p in enumerate(corners)]
            self.add_quad(*idxs)
        if group_name:
            self.end_group(group_name, start)

    def add_cylinder(
        self,
        p0: Tuple[float, float, float],
        p1: Tuple[float, float, float],
        radius: float,
        segments: int = 16,
        cap: bool = True,
        group_name: Optional[str] = None,
    ) -> None:
        """Add a cylinder between two 3D points `p0` and `p1`."""
        start = self.begin_group(group_name or "cylinder")
        v0 = np.array(p0, dtype=np.float64)
        v1 = np.array(p1, dtype=np.float64)
        axis = v1 - v0
        length = float(np.linalg.norm(axis))
        if length < 1e-6:
            return
        axis_u = axis / length
        up = np.array([0.0, 1.0, 0.0]) if abs(axis_u[1]) < 0.95 else np.array([1.0, 0.0, 0.0])
        tangent = np.cross(axis_u, up)
        tangent /= np.linalg.norm(tangent)
        bitangent = np.cross(axis_u, tangent)

        ring0: List[int] = []
        ring1: List[int] = []
        for i in range(segments + 1):
            t = i / segments
            ang = t * 2.0 * math.pi
            d = math.cos(ang) * tangent + math.sin(ang) * bitangent
            pos0 = v0 + d * radius
            pos1 = v1 + d * radius
            ring0.append(self.add_vertex(tuple(pos0), tuple(d), (t, 0.0)))
            ring1.append(self.add_vertex(tuple(pos1), tuple(d), (t, length)))

        for i in range(segments):
            self.add_quad(ring0[i], ring0[i + 1], ring1[i + 1], ring1[i])

        if cap:
            c0 = self.add_vertex(tuple(v0), tuple(-axis_u), (0.5, 0.5))
            c1 = self.add_vertex(tuple(v1), tuple(axis_u), (0.5, 0.5))
            cap0 = []
            cap1 = []
            for i in range(segments):
                ang = (i / segments) * 2.0 * math.pi
                d = math.cos(ang) * tangent + math.sin(ang) * bitangent
                cap0.append(self.add_vertex(tuple(v0 + d * radius), tuple(-axis_u), (0.5 + 0.5 * math.cos(ang), 0.5 + 0.5 * math.sin(ang))))
                cap1.append(self.add_vertex(tuple(v1 + d * radius), tuple(axis_u), (0.5 + 0.5 * math.cos(ang), 0.5 + 0.5 * math.sin(ang))))
            for i in range(segments):
                ni = (i + 1) % segments
                self.add_triangle(c0, cap0[ni], cap0[i])
                self.add_triangle(c1, cap1[i], cap1[ni])

        if group_name:
            self.end_group(group_name, start)

    def recompute_smooth_normals(self) -> None:
        """Recompute area-weighted vertex normals from triangle indices."""
        pos = np.array(self.positions, dtype=np.float64)
        acc = np.zeros_like(pos)
        idx = np.array(self.indices, dtype=np.int64).reshape(-1, 3)
        v0 = pos[idx[:, 0]]
        v1 = pos[idx[:, 1]]
        v2 = pos[idx[:, 2]]
        fn = np.cross(v1 - v0, v2 - v0)
        np.add.at(acc, idx[:, 0], fn)
        np.add.at(acc, idx[:, 1], fn)
        np.add.at(acc, idx[:, 2], fn)
        lens = np.linalg.norm(acc, axis=1, keepdims=True)
        lens = np.where(lens > 1e-8, lens, 1.0)
        acc /= lens
        self.normals = [tuple(map(float, row)) for row in acc]

    def export_obj(self, path: str, mtl_filename: Optional[str] = None) -> None:
        """Export mesh to Wavefront .obj (directly importable in Unity & Blender)."""
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(f"# Generated by BMX Streets Open-Source Mod Suite ({self.name})\n")
            if mtl_filename:
                f.write(f"mtllib {mtl_filename}\n")
            f.write(f"o {self.name}\n")
            for x, y, z in self.positions:
                f.write(f"v {x:.6f} {y:.6f} {z:.6f}\n")
            for u, v in self.uvs:
                f.write(f"vt {u:.6f} {v:.6f}\n")
            for nx, ny, nz in self.normals:
                f.write(f"vn {nx:.6f} {ny:.6f} {nz:.6f}\n")

            if self.groups:
                for gname, start, count in self.groups:
                    f.write(f"g {gname}\n")
                    for i in range(start, start + count, 3):
                        a = self.indices[i] + 1
                        b = self.indices[i + 1] + 1
                        c = self.indices[i + 2] + 1
                        f.write(f"f {a}/{a}/{a} {b}/{b}/{b} {c}/{c}/{c}\n")
            else:
                for i in range(0, len(self.indices), 3):
                    a = self.indices[i] + 1
                    b = self.indices[i + 1] + 1
                    c = self.indices[i + 2] + 1
                    f.write(f"f {a}/{a}/{a} {b}/{b}/{b} {c}/{c}/{c}\n")

    def export_glb(
        self,
        path: str,
        base_color_factor: Tuple[float, float, float, float] = (0.75, 0.75, 0.75, 1.0),
        metallic: float = 0.0,
        roughness: float = 0.7,
        albedo_png_path: Optional[str] = None,
        group_materials: Optional[Dict[str, Tuple[Tuple[float, float, float, float], float, float]]] = None,
    ) -> None:
        """Export mesh to standalone glTF 2.0 binary (.glb).

        Supports either a single material (with optional embedded albedo PNG) or
        per-group PBR materials via `group_materials` mapping group_name -> ((r,g,b,a), metallic, roughness).
        """
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)

        pos_arr = np.array(self.positions, dtype=np.float32)
        norm_arr = np.array(self.normals, dtype=np.float32)
        uv_arr = np.array(self.uvs, dtype=np.float32)
        uv_gltf = uv_arr.copy()
        uv_gltf[:, 1] = 1.0 - uv_gltf[:, 1]

        def pad4(b: bytes) -> bytes:
            rem = len(b) % 4
            return b + (b"\x00" * (4 - rem) if rem else b"")

        pos_bytes = pad4(pos_arr.tobytes())
        norm_bytes = pad4(norm_arr.tobytes())
        uv_bytes = pad4(uv_gltf.tobytes())

        bin_chunks = [pos_bytes, norm_bytes, uv_bytes]
        cursor = len(pos_bytes) + len(norm_bytes) + len(uv_bytes)

        buffer_views = [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(pos_arr.tobytes()), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos_bytes), "byteLength": len(norm_arr.tobytes()), "target": 34962},
            {"buffer": 0, "byteOffset": len(pos_bytes) + len(norm_bytes), "byteLength": len(uv_gltf.tobytes()), "target": 34962},
        ]

        pos_min = pos_arr.min(axis=0).tolist()
        pos_max = pos_arr.max(axis=0).tolist()
        accessors: List[Dict[str, object]] = [
            {"bufferView": 0, "componentType": 5126, "count": len(pos_arr), "type": "VEC3", "min": pos_min, "max": pos_max},
            {"bufferView": 1, "componentType": 5126, "count": len(norm_arr), "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": len(uv_gltf), "type": "VEC2"},
        ]

        materials: List[Dict[str, object]] = []
        primitives: List[Dict[str, object]] = []
        img_view_index: Optional[int] = None

        if group_materials and self.groups:
            # Bucket triangle indices by unique material key so draw calls stay compact
            mat_key_to_idx: Dict[Tuple[Tuple[float, ...], float, float], int] = {}
            buckets: Dict[int, List[int]] = {}
            for gname, start, count in self.groups:
                rgba, met, rough = group_materials.get(gname, (base_color_factor, metallic, roughness))
                key = (tuple(round(c, 4) for c in rgba), round(met, 3), round(rough, 3))
                if key not in mat_key_to_idx:
                    m_idx = len(materials)
                    mat_key_to_idx[key] = m_idx
                    materials.append({
                        "name": f"Mat_{m_idx}",
                        "doubleSided": True,
                        "pbrMetallicRoughness": {
                            "baseColorFactor": list(key[0]),
                            "metallicFactor": key[1],
                            "roughnessFactor": key[2],
                        },
                    })
                    buckets[m_idx] = []
                m_idx = mat_key_to_idx[key]
                buckets[m_idx].extend(self.indices[start : start + count])

            for m_idx, idx_list in buckets.items():
                if not idx_list:
                    continue
                idx_arr = np.array(idx_list, dtype=np.uint32)
                raw_idx = idx_arr.tobytes()
                bv_idx = len(buffer_views)
                buffer_views.append({"buffer": 0, "byteOffset": cursor, "byteLength": len(raw_idx), "target": 34963})
                padded = pad4(raw_idx)
                bin_chunks.append(padded)
                cursor += len(padded)

                acc_idx = len(accessors)
                accessors.append({"bufferView": bv_idx, "componentType": 5125, "count": len(idx_arr), "type": "SCALAR"})
                primitives.append({
                    "attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2},
                    "indices": acc_idx,
                    "material": m_idx,
                })
        else:
            idx_arr = np.array(self.indices, dtype=np.uint32)
            raw_idx = idx_arr.tobytes()
            bv_idx = len(buffer_views)
            buffer_views.append({"buffer": 0, "byteOffset": cursor, "byteLength": len(raw_idx), "target": 34963})
            padded = pad4(raw_idx)
            bin_chunks.append(padded)
            cursor += len(padded)

            acc_idx = len(accessors)
            accessors.append({"bufferView": bv_idx, "componentType": 5125, "count": len(idx_arr), "type": "SCALAR"})

            if albedo_png_path and os.path.exists(albedo_png_path):
                with open(albedo_png_path, "rb") as img_f:
                    raw_png = img_f.read()
                padded_png = pad4(raw_png)
                img_view_index = len(buffer_views)
                buffer_views.append({"buffer": 0, "byteOffset": cursor, "byteLength": len(raw_png)})
                bin_chunks.append(padded_png)
                cursor += len(padded_png)

            pbr: Dict[str, object] = {
                "baseColorFactor": list(base_color_factor),
                "metallicFactor": metallic,
                "roughnessFactor": roughness,
            }
            if img_view_index is not None:
                pbr["baseColorTexture"] = {"index": 0}
                pbr["baseColorFactor"] = [1.0, 1.0, 1.0, 1.0]

            materials.append({"name": f"{self.name}_Mat", "doubleSided": True, "pbrMetallicRoughness": pbr})
            primitives.append({
                "attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2},
                "indices": acc_idx,
                "material": 0,
            })

        bin_data = b"".join(bin_chunks)

        gltf: Dict[str, object] = {
            "asset": {"version": "2.0", "generator": "BMX Streets Open-Source Mod Suite"},
            "scene": 0,
            "scenes": [{"nodes": [0]}],
            "nodes": [{"mesh": 0, "name": self.name}],
            "materials": materials,
            "meshes": [{"name": self.name, "primitives": primitives}],
            "buffers": [{"byteLength": len(bin_data)}],
            "bufferViews": buffer_views,
            "accessors": accessors,
        }

        if img_view_index is not None:
            gltf["images"] = [{"bufferView": img_view_index, "mimeType": "image/png"}]
            gltf["samplers"] = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]
            gltf["textures"] = [{"sampler": 0, "source": 0}]

        json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
        json_pad = (4 - (len(json_bytes) % 4)) % 4
        json_bytes += b" " * json_pad

        total_length = 12 + 8 + len(json_bytes) + 8 + len(bin_data)
        header = struct.pack("<III", 0x46546C67, 2, total_length)
        json_chunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
        bin_chunk = struct.pack("<II", len(bin_data), 0x004E4942) + bin_data

        with open(path, "wb") as f:
            f.write(header)
            f.write(json_chunk)
            f.write(bin_chunk)


def height_to_normal(height: np.ndarray, strength: float = 4.0) -> Image.Image:
    """Convert a float32 [0..1] tileable heightmap into an OpenGL/Unity tangent-space normal map."""
    gx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    gy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -gx
    ny = gy  # Unity OpenGL Y+ normal convention
    nz = np.ones_like(height)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    rgb = np.stack([
        (nx * inv * 0.5 + 0.5) * 255.0,
        (ny * inv * 0.5 + 0.5) * 255.0,
        (nz * inv * 0.5 + 0.5) * 255.0,
    ], axis=-1)
    return Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), mode="RGB")


def pack_hdrp_mask_map(
    metallic: np.ndarray,
    ao: np.ndarray,
    detail_mask: np.ndarray,
    roughness: np.ndarray,
) -> Image.Image:
    """Pack a Unity HDRP Lit MaskMap RGBA texture.

    R = Metallic, G = Ambient Occlusion, B = Detail Mask, A = Smoothness (1 - Roughness).
    All inputs are float32 arrays in [0..1] of identical (H, W) shape.
    """
    smoothness = 1.0 - np.clip(roughness, 0.0, 1.0)
    rgba = np.stack([
        np.clip(metallic, 0.0, 1.0) * 255.0,
        np.clip(ao, 0.0, 1.0) * 255.0,
        np.clip(detail_mask, 0.0, 1.0) * 255.0,
        smoothness * 255.0,
    ], axis=-1)
    return Image.fromarray(rgba.astype(np.uint8), mode="RGBA")
