#!/usr/bin/env python3
"""
Escape Order 42 -- Executable Overnight Blender Asset, AI Texture & Photogrammetry Pipeline.

Run on the Blender workstation overnight:
  blender --background --python scripts/blender_overnight.py

Options (after "--"):
  --assets <dir>      Raw asset folder (default: raw_assets/ inside repo root)
  --phases <list>     Comma-separated phases to run: 1,2,3,4,5 (default: 1,2,3,4,5)
  --upscaler <path>   Optional path to realesrgan-ncnn-vulkan executable (auto-detected if on PATH)
  --max-tex <px>      Max texture edge size for hero/cockpit PBR (default: 2048)
  --skip-backup       Skip timestamped backup of overwritten GLBs in _blender_backups/
  --dry-run           Inspect & log planned targets without writing outputs
"""

from __future__ import annotations

import argparse
import datetime
import gc
import json
import math
import os
import re
import shutil
import site
import struct
import subprocess
import sys
import time
import traceback
import zipfile
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

try:
    import bpy
    import mathutils
except ImportError as exc:
    sys.stderr.write(
        "ERROR: Must be executed inside Blender, e.g.:\n"
        "  blender --background --python scripts/blender_overnight.py\n"
    )
    raise SystemExit(1) from exc

import numpy as np

try:
    from PIL import Image, ImageFilter

    HAS_PIL = True
except ImportError:
    try:
        _user_site = site.getusersitepackages()
        if _user_site and _user_site not in sys.path and os.path.isdir(_user_site):
            sys.path.append(_user_site)
        from PIL import Image, ImageFilter

        HAS_PIL = True
    except ImportError:
        HAS_PIL = False


# ---------------------------------------------------------------------------
# Paths, Arguments & Globals
# ---------------------------------------------------------------------------

SCRIPT_PATH = Path(__file__).resolve()
REPO_ROOT = SCRIPT_PATH.parent.parent
PUBLIC_ASSETS = REPO_ROOT / "public" / "assets"
FOTG_DIR = PUBLIC_ASSETS / "fotg"
COCKPITS_DIR = FOTG_DIR / "cockpits"
CAMPAIGN_DIR = PUBLIC_ASSETS / "campaign"
RC_DIR = PUBLIC_ASSETS / "rc"
ENV_DIR = PUBLIC_ASSETS / "env"
TERRAIN_DIR = PUBLIC_ASSETS / "terrain"
WORK_DIR = REPO_ROOT / "_blender_work"
BACKUP_DIR = REPO_ROOT / "_blender_backups" / datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
REPORT_PATH = REPO_ROOT / "overnight_report.txt"

ALLOWED_EXTS_IN_ZIP = (".gltf", ".glb", ".bin", ".png", ".jpg", ".jpeg", ".webp")


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Escape Order 42 Overnight Blender Pipeline")
    parser.add_argument(
        "--assets",
        type=str,
        default=str(REPO_ROOT / "raw_assets"),
        help="Path to raw_assets directory (default: raw_assets/ inside repo root)",
    )
    parser.add_argument(
        "--phases",
        type=str,
        default="1,2,3,4,5",
        help="Comma-separated phases to run (1,2,3,4,5)",
    )
    parser.add_argument(
        "--upscaler",
        type=str,
        default="",
        help="Path to realesrgan-ncnn-vulkan executable",
    )
    parser.add_argument("--max-tex", type=int, default=2048, help="Max texture size (default 2048)")
    parser.add_argument("--skip-backup", action="store_true", help="Do not backup modified files")
    parser.add_argument("--dry-run", action="store_true", help="Log operations without writing outputs")
    return parser.parse_args(argv)


class Logger:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.lines: List[str] = []

    def log(self, msg: str) -> None:
        stamp = datetime.datetime.now().strftime("%H:%M:%S")
        line = f"[{stamp}] {msg}"
        print(line, flush=True)
        self.lines.append(line)

    def flush(self) -> None:
        self.path.write_text("\n".join(self.lines) + "\n", encoding="ascii", errors="replace")


# ---------------------------------------------------------------------------
# Low-level Scene & glTF Export Helpers
# ---------------------------------------------------------------------------


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)


def safe_name(raw: str, max_len: int = 56) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_.-]+", "_", raw).strip("._")
    return (cleaned or "item")[:max_len]


def configure_cycles(samples: int = 16) -> None:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 2
    scene.cycles.diffuse_bounces = 1
    scene.cycles.glossy_bounces = 1

    # Try GPU acceleration silently if available (enable matching GPU devices only)
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for dev_type in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
            try:
                prefs.compute_device_type = dev_type
                if hasattr(prefs, "refresh_devices"):
                    prefs.refresh_devices()
                else:
                    prefs.get_devices()
                gpu_devs = [d for d in prefs.devices if d.type == dev_type]
                if gpu_devs:
                    for d in prefs.devices:
                        d.use = d.type == dev_type
                    scene.cycles.device = "GPU"
                    return
            except Exception:
                continue
    except Exception:
        pass
    scene.cycles.device = "CPU"


def ensure_backup(target: Path, skip: bool) -> None:
    if skip or not target.exists():
        return
    rel = target.relative_to(REPO_ROOT)
    dst = BACKUP_DIR / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    if not dst.exists():
        shutil.copy2(target, dst)


def count_scene_tris() -> int:
    total = 0
    for obj in bpy.data.objects:
        if obj.type != "MESH" or obj.data is None:
            continue
        mesh = obj.data
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
    return total


def has_armature_or_skins() -> bool:
    for obj in bpy.data.objects:
        if obj.type == "ARMATURE":
            return True
        if obj.type == "MESH" and any(m.type == "ARMATURE" for m in obj.modifiers):
            return True
    return False


def import_gltf_or_glb(path: Path) -> None:
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(path))


def export_glb_safe(out_path: Path, keep_alpha: bool = False, apply_mods: bool = False) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        bpy.ops.file.pack_all()
    except Exception:
        pass

    rigged = has_armature_or_skins()
    kwargs = {
        "filepath": str(out_path),
        "export_format": "GLB",
        "export_yup": True,
        "export_apply": False if rigged else apply_mods,
        "export_texcoords": True,
        "export_normals": True,
        "export_tangents": True,
        "export_materials": "EXPORT",
        "export_skins": True,
        "export_animations": True,
        "export_image_format": "AUTO" if keep_alpha else "JPEG",
        "export_jpeg_quality": 90,
    }
    try:
        bpy.ops.export_scene.gltf(**kwargs)
    except TypeError:
        # Strip newer keyword flags for Blender 3.x exporters
        for k in ("export_jpeg_quality", "export_image_format"):
            kwargs.pop(k, None)
        bpy.ops.export_scene.gltf(**kwargs)


def set_bsdf_input(bsdf: bpy.types.Node, names: Sequence[str], val: object) -> None:
    for name in names:
        sock = bsdf.inputs.get(name)
        if sock is not None and not sock.is_linked:
            sock.default_value = val
            return


def material_has_real_alpha(mat: Optional[bpy.types.Material]) -> bool:
    if not mat:
        return False
    # Blender 4.2+ / 5.x defaults all opaque materials to blend_method='HASHED'
    # (surface_render_method='DITHERED'), so only check true alpha usage.
    srm = getattr(mat, "surface_render_method", None)
    if srm == "BLENDED":
        return True
    if srm is None:
        bm = getattr(mat, "blend_method", "OPAQUE")
        if bm in ("BLEND", "CLIP"):
            return True
    if mat.node_tree:
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is not None:
            alpha_sock = bsdf.inputs.get("Alpha")
            if alpha_sock is not None:
                if alpha_sock.is_linked:
                    return True
                if float(alpha_sock.default_value) < 0.999:
                    return True
            trans_sock = bsdf.inputs.get("Transmission Weight") or bsdf.inputs.get("Transmission")
            if trans_sock is not None and not trans_sock.is_linked and float(trans_sock.default_value) > 0.05:
                return True
    return False


def scene_uses_alpha() -> bool:
    for mat in bpy.data.materials:
        if material_has_real_alpha(mat):
            return True
    return False


# ---------------------------------------------------------------------------
# Image Upscaling, Normal Map Synthesis & Seam Healing (NumPy / AI / PIL)
# ---------------------------------------------------------------------------


def find_upscaler(explicit: str) -> Optional[Path]:
    if explicit:
        p = Path(explicit)
        if p.is_file():
            return p
    for cand in ("realesrgan-ncnn-vulkan", "realesrgan-ncnn-vulkan.exe"):
        hit = shutil.which(cand)
        if hit:
            return Path(hit)
    return None


def image_to_numpy(img: bpy.types.Image) -> np.ndarray:
    w, h = img.size[0], img.size[1]
    if w <= 0 or h <= 0:
        raise ValueError(f"Empty image {img.name}")
    arr = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    arr = arr.reshape((h, w, 4))
    return np.flipud(arr).copy()


def numpy_to_image(arr: np.ndarray, name: str, colorspace: str = "sRGB", out_file: Optional[Path] = None) -> bpy.types.Image:
    h, w, c = arr.shape
    if c == 3:
        rgba = np.ones((h, w, 4), dtype=np.float32)
        rgba[:, :, :3] = np.clip(arr, 0.0, 1.0)
    else:
        rgba = np.clip(arr, 0.0, 1.0).astype(np.float32)

    if out_file is not None:
        out_file.parent.mkdir(parents=True, exist_ok=True)
        save_numpy_image(rgba, out_file)
        loaded = bpy.data.images.load(str(out_file), check_existing=False)
        loaded.name = name
        loaded.colorspace_settings.name = colorspace
        return loaded

    img = bpy.data.images.new(name=name, width=w, height=h, alpha=(c == 4))
    img.colorspace_settings.name = colorspace
    flipped = np.flipud(rgba).ravel()
    img.pixels.foreach_set(flipped)
    img.pack()
    return img


def save_numpy_image(arr: np.ndarray, path: Path, quality: int = 92) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    clamped = np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8)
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

    # Pure Blender fallback save without Pillow
    h, w = clamped_rgba.shape[0], clamped_rgba.shape[1]
    tmp = bpy.data.images.new(name="_tmp_save_img", width=w, height=h, alpha=True)
    tmp.pixels.foreach_set((np.flipud(clamped_rgba).astype(np.float32) / 255.0).ravel())
    tmp.filepath_raw = str(path)
    tmp.file_format = "JPEG" if path.suffix.lower() in (".jpg", ".jpeg") else "PNG"
    tmp.save()
    bpy.data.images.remove(tmp)


def resize_and_sharpen_array(
    arr: np.ndarray,
    target_size: Tuple[int, int],
    upscaler: Optional[Path],
    work_tag: str,
    sharpen: float = 0.25,
) -> np.ndarray:
    th, tw = target_size[1], target_size[0]
    sh, sw = arr.shape[0], arr.shape[1]

    # Try external Real-ESRGAN AI 4x upscaler if strictly enlarging
    if upscaler is not None and (tw > sw or th > sh):
        try:
            in_png = WORK_DIR / f"{safe_name(work_tag)}_in.png"
            out_png = WORK_DIR / f"{safe_name(work_tag)}_out.png"
            save_numpy_image(arr, in_png)
            cmd = [str(upscaler), "-i", str(in_png), "-o", str(out_png), "-s", "4"]
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
            if res.returncode == 0 and out_png.exists():
                if HAS_PIL:
                    im = Image.open(out_png).convert("RGBA").resize((tw, th), Image.Resampling.LANCZOS)
                    return np.asarray(im, dtype=np.float32) / 255.0
                tmp_up = bpy.data.images.load(str(out_png), check_existing=False)
                try:
                    tmp_up.scale(tw, th)
                    return image_to_numpy(tmp_up)
                finally:
                    bpy.data.images.remove(tmp_up)
        except Exception:
            pass

    if HAS_PIL:
        im = Image.fromarray(np.clip(arr * 255.0 + 0.5, 0, 255).astype(np.uint8), mode="RGBA")
        if (sw, sh) != (tw, th):
            im = im.resize((tw, th), Image.Resampling.LANCZOS)
        if sharpen > 0.01 and (tw > sw or th > sh):
            rgb = im.convert("RGB").filter(ImageFilter.UnsharpMask(radius=1.2, percent=int(sharpen * 180), threshold=2))
            r_arr = np.asarray(rgb, dtype=np.float32) / 255.0
            a_arr = np.asarray(im, dtype=np.float32)[:, :, 3:4] / 255.0
            return np.concatenate([r_arr, a_arr], axis=2)
        return np.asarray(im, dtype=np.float32) / 255.0

    # Pure numpy bilinear resize + lightweight unsharp kernel
    ys = np.linspace(0, sh - 1, th)
    xs = np.linspace(0, sw - 1, tw)
    x0 = np.floor(xs).astype(np.int32)
    y0 = np.floor(ys).astype(np.int32)
    x1 = np.minimum(x0 + 1, sw - 1)
    y1 = np.minimum(y0 + 1, sh - 1)
    wx = (xs - x0)[None, :, None]
    wy = (ys - y0)[:, None, None]
    out = (
        arr[np.ix_(y0, x0)] * (1 - wx) * (1 - wy)
        + arr[np.ix_(y0, x1)] * wx * (1 - wy)
        + arr[np.ix_(y1, x0)] * (1 - wx) * wy
        + arr[np.ix_(y1, x1)] * wx * wy
    )
    return np.clip(out, 0.0, 1.0).astype(np.float32)


def compute_normal_and_roughness(albedo: np.ndarray, strength: float = 2.4, base_rough: float = 0.44) -> Tuple[np.ndarray, np.ndarray]:
    rgb = albedo[:, :, :3]
    lum = rgb[:, :, 0] * 0.2126 + rgb[:, :, 1] * 0.7152 + rgb[:, :, 2] * 0.0722

    # 3x3 box blur for macro seam/panel contrast without pixel noise
    p = np.pad(lum, 1, mode="wrap")
    smooth = (
        p[:-2, :-2] + p[:-2, 1:-1] + p[:-2, 2:]
        + p[1:-1, :-2] + p[1:-1, 1:-1] + p[1:-1, 2:]
        + p[2:, :-2] + p[2:, 1:-1] + p[2:, 2:]
    ) / 9.0
    hp = lum * 0.65 + smooth * 0.35

    pad = np.pad(hp, 1, mode="wrap")
    dx = (pad[1:-1, 2:] - pad[1:-1, :-2]) * 0.5 * strength
    dy = (pad[2:, 1:-1] - pad[:-2, 1:-1]) * 0.5 * strength

    # OpenGL +Y normal convention
    nx = -dx
    ny = dy
    nz = np.ones_like(nx)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    n_rgb = np.stack([nx * inv_len * 0.5 + 0.5, ny * inv_len * 0.5 + 0.5, nz * inv_len * 0.5 + 0.5], axis=2)

    edge_mag = np.sqrt(dx * dx + dy * dy)
    rough = np.clip(base_rough + (0.35 - lum) * 0.22 + edge_mag * 0.14, 0.16, 0.88)
    r_rgb = np.stack([rough, rough, rough], axis=2)
    return n_rgb.astype(np.float32), r_rgb.astype(np.float32)


def make_seamless_tile(arr: np.ndarray, blend_frac: float = 0.22) -> np.ndarray:
    h, w, _ = arr.shape
    sx, sy = w // 2, h // 2
    shifted = np.roll(np.roll(arr, sx, axis=1), sy, axis=0)
    u = np.abs(np.linspace(-1.0, 1.0, w))
    v = np.abs(np.linspace(-1.0, 1.0, h))
    wx = np.clip((1.0 - np.abs(u)) / blend_frac, 0.0, 1.0)
    wy = np.clip((1.0 - np.abs(v)) / blend_frac, 0.0, 1.0)
    # Cosine weight peaks along border of shifted buffer -> blends original interior over seams
    mask = 0.5 - 0.5 * np.cos(np.pi * np.minimum(wx[None, :], wy[:, None]))
    mask = mask[:, :, None]
    return np.clip(shifted * (1.0 - mask) + arr * mask, 0.0, 1.0).astype(np.float32)


# ---------------------------------------------------------------------------
# Phase 1: Texture Upscaling + Normal Synthesis + Mesh Decimation
# ---------------------------------------------------------------------------


def find_upstream_image_nodes(sock: Optional[bpy.types.NodeSocket], max_depth: int = 5) -> List[bpy.types.Node]:
    found: List[bpy.types.Node] = []
    if sock is None or not sock.is_linked:
        return found
    visited: Set[int] = set()
    stack: List[Tuple[bpy.types.Node, int]] = [(link.from_node, 0) for link in sock.links]
    while stack:
        node, depth = stack.pop()
        if node is None or depth > max_depth:
            continue
        nid = node.as_pointer()
        if nid in visited:
            continue
        visited.add(nid)
        if node.type == "TEX_IMAGE" and node.image is not None:
            found.append(node)
            continue
        for inp in node.inputs:
            if inp.is_linked:
                for link in inp.links:
                    stack.append((link.from_node, depth + 1))
    return found


def upgrade_material_textures(
    target_px: int,
    add_normals: bool,
    upscaler: Optional[Path],
    tag_prefix: str,
    normal_strength: float = 2.2,
    rough_floor: float = 0.44,
) -> Tuple[int, int]:
    max_seen = 0
    upgraded_cnt = 0
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    safe_prefix = safe_name(tag_prefix)

    # Track per-image scaled outputs so shared images only convert once
    converted_images: Dict[int, bpy.types.Image] = {}
    replaced_old_images: List[bpy.types.Image] = []

    for mat in bpy.data.materials:
        if not mat or not mat.node_tree:
            continue
        lname = mat.name.lower()
        is_glass = ("glass" in lname or "canopy" in lname) or material_has_real_alpha(mat)

        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue

        base_nodes = find_upstream_image_nodes(bsdf.inputs.get("Base Color"))
        base_img_node = base_nodes[0] if base_nodes else None
        emissive_sock = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
        emissive_nodes = set(find_upstream_image_nodes(emissive_sock))
        normal_nodes = set(find_upstream_image_nodes(bsdf.inputs.get("Normal")))
        color_nodes = set(base_nodes) | emissive_nodes

        # Upgrade any oversized (> max_tex) or blurry (< desired) image textures wired to this material
        for node in list(nt.nodes):
            if node.type != "TEX_IMAGE" or node.image is None:
                continue
            img = node.image
            w, h = img.size[0], img.size[1]
            if w <= 0 or h <= 0:
                continue
            cur_max = max(w, h)
            max_seen = max(max_seen, cur_max)

            is_color = (node in color_nodes) or ("emissive" in img.name.lower())
            is_normal = node in normal_nodes
            if is_color:
                desired = target_px
            elif is_normal:
                desired = min(target_px, 1024 if target_px <= 1024 else 2048)
            else:
                desired = min(target_px, 1024)

            if cur_max == desired:
                continue
            need_downscale = cur_max > desired
            need_upscale = cur_max < desired
            if need_downscale or need_upscale:
                key = img.as_pointer()
                if key not in converted_images:
                    scale = desired / float(cur_max)
                    nw = max(64, int(round(w * scale / 2.0) * 2))
                    nh = max(64, int(round(h * scale / 2.0) * 2))
                    # Fast path for huge 4K/8K downscales using PIL directly from disk when available
                    src_disk = Path(bpy.path.abspath(img.filepath)) if img.filepath else None
                    if HAS_PIL and need_downscale and src_disk is not None and src_disk.is_file():
                        with Image.open(src_disk) as pil_im:
                            pil_rgba = pil_im.convert("RGBA").resize((nw, nh), Image.Resampling.LANCZOS)
                            resized = np.asarray(pil_rgba, dtype=np.float32) / 255.0
                    else:
                        arr = image_to_numpy(img)
                        use_ai = upscaler if is_color else None
                        sharp = 0.28 if is_color else 0.0
                        resized = resize_and_sharpen_array(
                            arr, (nw, nh), use_ai, f"{safe_prefix}_{upgraded_cnt}", sharpen=sharp
                        )
                        del arr
                    if is_normal:
                        nxyz = resized[:, :, :3] * 2.0 - 1.0
                        nlen = np.sqrt(np.sum(nxyz * nxyz, axis=2, keepdims=True) + 1e-8)
                        resized[:, :, :3] = np.clip((nxyz / nlen) * 0.5 + 0.5, 0.0, 1.0)
                    out_tex = WORK_DIR / f"{safe_prefix}_tex_{upgraded_cnt}.png"
                    cs = img.colorspace_settings.name
                    new_img = numpy_to_image(resized, f"{safe_name(img.name, 32)}_{nw}", colorspace=cs, out_file=out_tex)
                    del resized
                    converted_images[key] = new_img
                    replaced_old_images.append(img)
                    upgraded_cnt += 1
                    max_seen = max(max_seen, max(nw, nh))
                node.image = converted_images[key]

        # Ensure every opaque material has a tangent-space normal map + roughness contrast
        norm_sock = bsdf.inputs.get("Normal")
        has_norm = norm_sock is not None and norm_sock.is_linked
        if add_normals and not is_glass and not has_norm and base_img_node is not None and base_img_node.image is not None:
            try:
                albedo = image_to_numpy(base_img_node.image)
                n_arr, r_arr = compute_normal_and_roughness(albedo, strength=normal_strength, base_rough=rough_floor)
                mtag = safe_name(mat.name, 32)
                n_file = WORK_DIR / f"{safe_prefix}_{mtag}_N.png"
                r_file = WORK_DIR / f"{safe_prefix}_{mtag}_R.png"
                n_img = numpy_to_image(n_arr, f"{mtag}_Normal", colorspace="Non-Color", out_file=n_file)
                r_img = numpy_to_image(r_arr, f"{mtag}_Rough", colorspace="Non-Color", out_file=r_file)
                del albedo, n_arr, r_arr

                tex_n = nt.nodes.new("ShaderNodeTexImage")
                tex_n.image = n_img
                nmap = nt.nodes.new("ShaderNodeNormalMap")
                nmap.inputs["Strength"].default_value = 0.85
                nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
                nt.links.new(nmap.outputs["Normal"], norm_sock)

                rough_sock = bsdf.inputs.get("Roughness")
                if rough_sock is not None and not rough_sock.is_linked:
                    tex_r = nt.nodes.new("ShaderNodeTexImage")
                    tex_r.image = r_img
                    nt.links.new(tex_r.outputs["Color"], rough_sock)
                upgraded_cnt += 1
            except Exception:
                pass

    # Release replaced high-res source images from Blender memory (critical for 8K assets)
    for old_img in replaced_old_images:
        try:
            if old_img.users == 0:
                bpy.data.images.remove(old_img)
        except Exception:
            pass
    gc.collect()

    return max_seen, upgraded_cnt


def synthesize_procedural_gunmetal(base_hex: Tuple[float, float, float], prefix: str, target_px: int = 1024) -> None:
    """Create procedural scratched dark durasteel Albedo + Normal + Roughness for textureless meshes (e.g. b2_droid, hailfire)."""
    rng = np.random.default_rng(4242)
    h = w = target_px
    # Coarse panel variation + brushed horizontal grain
    coarse = rng.normal(0.0, 0.035, (h // 8, w // 8))
    coarse = np.repeat(np.repeat(coarse, 8, axis=0), 8, axis=1)
    fine = rng.normal(0.0, 0.015, (h, w))
    streak = rng.normal(0.0, 0.025, (h, w // 16))
    streak = np.repeat(streak, 16, axis=1)
    v = np.clip(0.5 + coarse + fine + streak, 0.05, 0.95)

    albedo = np.stack([v * base_hex[0] * 1.45, v * base_hex[1] * 1.45, v * base_hex[2] * 1.45], axis=2)
    albedo = np.clip(albedo, 0.02, 0.92).astype(np.float32)
    n_arr, r_arr = compute_normal_and_roughness(albedo, strength=2.6, base_rough=0.38)

    a_file = WORK_DIR / f"{prefix}_albedo.jpg"
    n_file = WORK_DIR / f"{prefix}_normal.png"
    r_file = WORK_DIR / f"{prefix}_rough.jpg"
    a_img = numpy_to_image(albedo, f"{prefix}_Albedo", colorspace="sRGB", out_file=a_file)
    n_img = numpy_to_image(n_arr, f"{prefix}_Normal", colorspace="Non-Color", out_file=n_file)
    r_img = numpy_to_image(r_arr, f"{prefix}_Rough", colorspace="Non-Color", out_file=r_file)

    for mat in bpy.data.materials:
        if not mat or not mat.use_nodes or not mat.node_tree:
            continue
        lname = mat.name.lower()
        if "glow" in lname or "eye" in lname or "red" in lname:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue
        # Ensure all mesh polygons have valid UVs for sampling
        for obj in bpy.data.objects:
            if obj.type == "MESH" and obj.data and len(obj.data.uv_layers) == 0:
                bpy.context.view_layer.objects.active = obj
                obj.select_set(True)
                bpy.ops.object.mode_set(mode="EDIT")
                bpy.ops.mesh.select_all(action="SELECT")
                bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.02)
                bpy.ops.object.mode_set(mode="OBJECT")
                obj.select_set(False)

        ta = nt.nodes.new("ShaderNodeTexImage")
        ta.image = a_img
        nt.links.new(ta.outputs["Color"], bsdf.inputs["Base Color"])

        tr = nt.nodes.new("ShaderNodeTexImage")
        tr.image = r_img
        nt.links.new(tr.outputs["Color"], bsdf.inputs["Roughness"])

        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = n_img
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
        set_bsdf_input(bsdf, ("Metallic",), 0.72)


def decimate_scene_to_budget(target_tris: int) -> int:
    cur = count_scene_tris()
    if cur <= target_tris or cur <= 0:
        return cur
    ratio = max(0.02, min(0.95, float(target_tris) / float(cur)))
    for obj in bpy.data.objects:
        if obj.type != "MESH" or obj.data is None:
            continue
        if len(obj.data.polygons) < 400:
            continue
        if obj.data.shape_keys is not None:
            continue
        if obj.data.users > 1:
            obj.data = obj.data.copy()
        obj.hide_viewport = False
        obj.hide_set(False)
        mod = obj.modifiers.new(name="OvernightDecimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        try:
            if any(m.type == "ARMATURE" for m in obj.modifiers):
                bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
            bpy.ops.object.modifier_apply(modifier=mod.name)
        except Exception:
            if mod.name in obj.modifiers:
                obj.modifiers.remove(mod)
        obj.select_set(False)
    return count_scene_tris()


def ensure_uv_layer(obj: bpy.types.Object, uv_name: str = "UVAtlas") -> None:
    mesh = obj.data
    orig_render_uv = next((u.name for u in mesh.uv_layers if u.active_render), None)
    if orig_render_uv is None and len(mesh.uv_layers) > 0:
        orig_render_uv = mesh.uv_layers[0].name
        mesh.uv_layers[0].active_render = True

    if uv_name not in mesh.uv_layers:
        # Blender caps UV layers at 8 per mesh; drop non-render extras if full
        while len(mesh.uv_layers) >= 8:
            drop = next((u for u in reversed(mesh.uv_layers) if u.name != orig_render_uv), mesh.uv_layers[-1])
            mesh.uv_layers.remove(drop)
        mesh.uv_layers.new(name=uv_name)
    mesh.uv_layers.active = mesh.uv_layers[uv_name]
    if orig_render_uv and orig_render_uv in mesh.uv_layers:
        mesh.uv_layers[orig_render_uv].active_render = True

    obj.hide_viewport = False
    obj.hide_set(False)
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.025)
    bpy.ops.object.mode_set(mode="OBJECT")
    obj.select_set(False)


def bake_single_atlas_for_object(obj: bpy.types.Object, size: int, tag: str) -> None:
    """Bake multi-material object onto ONE 2K PBR atlas (BaseColor + Normal + ORM + Emission) while keeping skins/armature."""
    if len(obj.material_slots) <= 1:
        return
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    stag = safe_name(tag, 40)
    ensure_uv_layer(obj, "UVAtlas")

    img_albedo = bpy.data.images.new(f"{stag}_AtlasAlbedo", width=size, height=size)
    img_norm = bpy.data.images.new(f"{stag}_AtlasNorm", width=size, height=size)
    img_norm.colorspace_settings.name = "Non-Color"
    img_rough = bpy.data.images.new(f"{stag}_AtlasRough", width=size, height=size)
    img_rough.colorspace_settings.name = "Non-Color"
    img_metal = bpy.data.images.new(f"{stag}_AtlasMetal", width=size, height=size)
    img_metal.colorspace_settings.name = "Non-Color"
    img_emit = bpy.data.images.new(f"{stag}_AtlasEmit", width=size, height=size)

    mat_records = []
    any_metal = False
    any_emit = False
    seen_mats: Set[int] = set()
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

        ms = bsdf.inputs.get("Metallic")
        if ms is not None and (ms.is_linked or float(ms.default_value) > 0.02):
            any_metal = True
        es = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
        estr = bsdf.inputs.get("Emission Strength")
        if es is not None:
            if es.is_linked:
                any_emit = True
            elif max(es.default_value[:3]) > 0.05 and (estr is None or float(estr.default_value) > 0.01):
                any_emit = True

        bn = nt.nodes.new("ShaderNodeTexImage")
        bn.name = "__OVERNIGHT_BAKE_TARGET__"
        nt.nodes.active = bn
        orig_surf = out_node.inputs["Surface"].links[0].from_socket if out_node.inputs["Surface"].is_linked else None
        mat_records.append((nt, bsdf, out_node, bn, orig_surf))

    if not mat_records:
        return

    def clear_temp_emit_nodes(created: List[Tuple[bpy.types.NodeTree, bpy.types.Node]]) -> None:
        for nt_i, n_i in created:
            try:
                nt_i.nodes.remove(n_i)
            except Exception:
                pass
        created.clear()

    def restore_surface_links() -> None:
        for nt, _, out_node, _, orig_surf in mat_records:
            for l in list(out_node.inputs["Surface"].links):
                nt.links.remove(l)
            if orig_surf is not None:
                nt.links.new(orig_surf, out_node.inputs["Surface"])

    def wire_channel_as_emit(channel: str, created: List[Tuple[bpy.types.NodeTree, bpy.types.Node]]) -> None:
        for nt, bsdf, out_node, _, _ in mat_records:
            em = nt.nodes.new("ShaderNodeEmission")
            created.append((nt, em))
            for l in list(out_node.inputs["Surface"].links):
                nt.links.remove(l)
            nt.links.new(em.outputs["Emission"], out_node.inputs["Surface"])

            if channel == "BASE_COLOR":
                sock = bsdf.inputs.get("Base Color")
                if sock and sock.is_linked:
                    nt.links.new(sock.links[0].from_socket, em.inputs["Color"])
                elif sock:
                    em.inputs["Color"].default_value = tuple(sock.default_value)
                em.inputs["Strength"].default_value = 1.0
            elif channel == "METALLIC":
                sock = bsdf.inputs.get("Metallic")
                if sock and sock.is_linked:
                    nt.links.new(sock.links[0].from_socket, em.inputs["Color"])
                else:
                    v = float(sock.default_value) if sock else 0.0
                    em.inputs["Color"].default_value = (v, v, v, 1.0)
                em.inputs["Strength"].default_value = 1.0
            elif channel == "ROUGHNESS":
                sock = bsdf.inputs.get("Roughness")
                if sock and sock.is_linked:
                    nt.links.new(sock.links[0].from_socket, em.inputs["Color"])
                else:
                    v = float(sock.default_value) if sock else 0.5
                    em.inputs["Color"].default_value = (v, v, v, 1.0)
                em.inputs["Strength"].default_value = 1.0
            elif channel == "EMISSION":
                es = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
                estr = bsdf.inputs.get("Emission Strength")
                strength_val = float(estr.default_value) if (estr and not estr.is_linked) else 1.0
                if es and es.is_linked and strength_val > 0.001:
                    nt.links.new(es.links[0].from_socket, em.inputs["Color"])
                    em.inputs["Strength"].default_value = min(strength_val, 2.0)
                elif es and max(es.default_value[:3]) > 0.01 and strength_val > 0.001:
                    em.inputs["Color"].default_value = tuple(es.default_value)
                    em.inputs["Strength"].default_value = min(strength_val, 2.0)
                else:
                    em.inputs["Color"].default_value = (0.0, 0.0, 0.0, 1.0)
                    em.inputs["Strength"].default_value = 0.0

    def run_bake(bake_type: str, target_img: bpy.types.Image) -> None:
        for _, _, _, bn, _ in mat_records:
            bn.image = target_img
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.context.scene.render.bake.use_pass_direct = False
        bpy.context.scene.render.bake.use_pass_indirect = False
        bpy.context.scene.render.bake.use_pass_color = True
        bpy.context.scene.render.bake.margin = 6
        bpy.ops.object.bake(type=bake_type)
        obj.select_set(False)

    temp_emit_nodes: List[Tuple[bpy.types.NodeTree, bpy.types.Node]] = []
    try:
        configure_cycles(samples=2)
        wire_channel_as_emit("BASE_COLOR", temp_emit_nodes)
        run_bake("EMIT", img_albedo)
        clear_temp_emit_nodes(temp_emit_nodes)

        wire_channel_as_emit("ROUGHNESS", temp_emit_nodes)
        run_bake("EMIT", img_rough)
        clear_temp_emit_nodes(temp_emit_nodes)

        if any_metal:
            wire_channel_as_emit("METALLIC", temp_emit_nodes)
            run_bake("EMIT", img_metal)
            clear_temp_emit_nodes(temp_emit_nodes)

        if any_emit:
            wire_channel_as_emit("EMISSION", temp_emit_nodes)
            run_bake("EMIT", img_emit)
            clear_temp_emit_nodes(temp_emit_nodes)

        restore_surface_links()
        configure_cycles(samples=8)
        run_bake("NORMAL", img_norm)
    finally:
        clear_temp_emit_nodes(temp_emit_nodes)
        restore_surface_links()
        for nt, _, _, bn, _ in mat_records:
            try:
                nt.nodes.remove(bn)
            except Exception:
                pass

    a_file = WORK_DIR / f"{stag}_atlas_albedo.jpg"
    n_file = WORK_DIR / f"{stag}_atlas_normal.png"
    orm_file = WORK_DIR / f"{stag}_atlas_orm.jpg"
    e_file = WORK_DIR / f"{stag}_atlas_emit.jpg"

    save_numpy_image(image_to_numpy(img_albedo), a_file)
    save_numpy_image(image_to_numpy(img_norm), n_file)

    r_arr = image_to_numpy(img_rough)[:, :, 0]
    m_arr = image_to_numpy(img_metal)[:, :, 0] if any_metal else np.zeros_like(r_arr)
    orm_arr = np.stack([np.ones_like(r_arr), r_arr, m_arr], axis=2).astype(np.float32)
    save_numpy_image(orm_arr, orm_file)

    emit_has_signal = False
    if any_emit:
        e_arr = image_to_numpy(img_emit)[:, :, :3]
        if float(e_arr.max()) > 0.04:
            save_numpy_image(e_arr, e_file)
            emit_has_signal = True

    unified = bpy.data.materials.new(name=f"{stag}_UnifiedAtlas")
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
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    if emit_has_signal:
        te = nt.nodes.new("ShaderNodeTexImage")
        te.image = bpy.data.images.load(str(e_file))
        te.image.colorspace_settings.name = "sRGB"
        em_sock = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
        if em_sock is not None:
            nt.links.new(te.outputs["Color"], em_sock)
        estr_sock = bsdf.inputs.get("Emission Strength")
        if estr_sock is not None:
            estr_sock.default_value = 1.0

    obj.data.materials.clear()
    obj.data.materials.append(unified)
    for poly in obj.data.polygons:
        poly.material_index = 0
    for uv in list(obj.data.uv_layers):
        if uv.name != "UVAtlas":
            obj.data.uv_layers.remove(uv)
    if "UVAtlas" in obj.data.uv_layers:
        obj.data.uv_layers["UVAtlas"].active = True
        obj.data.uv_layers["UVAtlas"].active_render = True


# ---------------------------------------------------------------------------
# Phase Execution Functions
# ---------------------------------------------------------------------------


def run_phase_1(args: argparse.Namespace, upscaler: Optional[Path], logger: Logger) -> None:
    logger.log("=== PHASE 1: AI Texture Upscaling (512->2K), Normal Baking & Walker Decimation ===")

    cockpit_specs = [
        ("tie_interceptor.glb", 2048, 0),
        ("tie_bomber.glb", 2048, 0),
        ("tie_phantom.glb", 2048, 0),
        ("vwing.glb", 2048, 0),
        ("awing.glb", 2048, 0),
        ("starfighter.glb", 2048, 0),
        ("arc170.glb", 2048, 0),
        ("n1.glb", 2048, 0),
        ("ywing.glb", 2048, 0),
        ("uwing.glb", 2048, 0),
        ("ewing.glb", 2048, 0),
        ("z95.glb", 2048, 0),
        ("firespray.glb", 2048, 0),
        ("v19.glb", 2048, 0),
        ("bwing.glb", 2048, 18000),
        ("falcon.glb", 2048, 22000),
        ("lambda.glb", 2048, 16000),
        ("eta2_anakin.glb", 1024, 0),
        ("eta2_obiwan.glb", 1024, 0),
    ]

    for fname, tpx, tri_cap in cockpit_specs:
        fpath = COCKPITS_DIR / fname
        if not fpath.exists():
            continue
        try:
            t0 = time.time()
            import_gltf_or_glb(fpath)
            before_tris = count_scene_tris()
            _, mods = upgrade_material_textures(min(tpx, args.max_tex), True, upscaler, f"ck_{fpath.stem}")
            after_tris = decimate_scene_to_budget(tri_cap) if tri_cap > 0 else before_tris
            if not args.dry_run:
                ensure_backup(fpath, args.skip_backup)
                export_glb_safe(fpath, keep_alpha=scene_uses_alpha())
            logger.log(
                f"  [P1 Cockpit] {fname}: {before_tris}->{after_tris} tris, {mods} tex/mat upgrades ({time.time()-t0:.1f}s)"
            )
        except Exception as exc:
            logger.log(f"  [WARN P1 Cockpit] {fname} skipped: {exc}")

    # Procedural / high-poly / low-res characters & ground units
    unit_jobs: List[Tuple[Path, int, int, Optional[Tuple[float, float, float]]]] = [
        (FOTG_DIR / "atte.glb", 1024, 22000, None),
        (FOTG_DIR / "atst.glb", 1024, 20000, None),
        (FOTG_DIR / "atpt.glb", 1024, 0, None),
        (FOTG_DIR / "aat.glb", 1024, 0, None),
        (FOTG_DIR / "tridroid.glb", 1024, 0, None),
        (FOTG_DIR / "hailfire.glb", 1024, 0, (0.24, 0.25, 0.28)),
        (FOTG_DIR / "core_ship.glb", 2048, 24000, None),
        (FOTG_DIR / "lucrehulk.glb", 2048, 0, None),
        (FOTG_DIR / "mace_windu.glb", 2048, 0, None),
        (FOTG_DIR / "ravenclaw.glb", 2048, 0, None),
        (CAMPAIGN_DIR / "thrawn.glb", 2048, 0, None),
        (CAMPAIGN_DIR / "scout_trooper.glb", 1024, 0, None),
        (RC_DIR / "b2_droid.glb", 1024, 0, (0.22, 0.24, 0.27)),
        (RC_DIR / "geonosian_zombie.glb", 1024, 0, None),
        (RC_DIR / "delta_fixxer.glb", 1024, 0, None),
        (RC_DIR / "delta_scorch.glb", 1024, 0, None),
        (RC_DIR / "delta_sev.glb", 1024, 0, None),
    ]

    for fpath, tpx, tri_cap, proc_col in unit_jobs:
        if not fpath.exists():
            continue
        try:
            t0 = time.time()
            import_gltf_or_glb(fpath)
            before_tris = count_scene_tris()
            if proc_col is not None:
                synthesize_procedural_gunmetal(proc_col, f"proc_{fpath.stem}", min(tpx, args.max_tex))
                mods = 1
            else:
                _, mods = upgrade_material_textures(min(tpx, args.max_tex), True, upscaler, f"u_{fpath.stem}")
            after_tris = decimate_scene_to_budget(tri_cap) if tri_cap > 0 else before_tris
            if not args.dry_run:
                ensure_backup(fpath, args.skip_backup)
                export_glb_safe(fpath, keep_alpha=scene_uses_alpha())
            logger.log(
                f"  [P1 Unit] {fpath.relative_to(REPO_ROOT)}: {before_tris}->{after_tris} tris, {mods} upgrades ({time.time()-t0:.1f}s)"
            )
        except Exception as exc:
            logger.log(f"  [WARN P1 Unit] {fpath.name} skipped: {exc}")


def extract_zip_gltf(zip_path: Path, tag: str) -> Optional[Path]:
    dest = WORK_DIR / "unzipped" / tag
    dest.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.namelist():
            low = member.lower()
            if low.endswith("/") or not low.endswith(ALLOWED_EXTS_IN_ZIP):
                continue
            target = dest / member
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(member) as src, open(target, "wb") as dst:
                shutil.copyfileobj(src, dst)
    for cand in ("scene.gltf", "scene.glb"):
        p = dest / cand
        if p.exists():
            return p
    gltfs = list(dest.rglob("*.gltf")) + list(dest.rglob("*.glb"))
    return gltfs[0] if gltfs else None


def resolve_asset_source(assets_dir: Path, candidates: Sequence[str], tag: str) -> Optional[Path]:
    """Resolve an unpacked glTF directory, .zip archive, or direct .glb/.gltf file under assets_dir."""
    for name in candidates:
        p = assets_dir / name
        if not p.exists():
            continue
        if p.is_dir():
            for cand in ("scene.gltf", "scene.glb"):
                cp = p / cand
                if cp.exists():
                    return cp
            gltfs = list(p.rglob("*.gltf")) + list(p.rglob("*.glb"))
            if gltfs:
                return gltfs[0]
        elif p.suffix.lower() == ".zip":
            return extract_zip_gltf(p, tag)
        else:
            return p
    return None


def normalize_root_to_canon(target_axis: str, target_meters: float) -> Tuple[float, float, float]:
    """Center mesh assembly on X/Z=0, base near Y=0 or centered, +Z forward, scaled to canon meters."""
    bpy.ops.object.select_all(action="DESELECT")
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if not meshes:
        return (0.0, 0.0, 0.0)

    # Clear Sketchfab parent hierarchy while baking world transforms into vertex coordinates
    for o in meshes:
        if o.data and o.data.users > 1:
            o.data = o.data.copy()
        o.hide_viewport = False
        o.hide_set(False)
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        o.select_set(False)

    # Remove empty parent shells
    for o in list(bpy.data.objects):
        if o.type != "MESH" and o.type != "ARMATURE":
            bpy.data.objects.remove(o, do_unlink=True)

    min_v = [1e18, 1e18, 1e18]
    max_v = [-1e18, -1e18, -1e18]
    for o in meshes:
        for corner in o.bound_box:
            wc = o.matrix_world @ mathutils.Vector(corner)
            for k in range(3):
                min_v[k] = min(min_v[k], wc[k])
                max_v[k] = max(max_v[k], wc[k])

    ext = [max_v[0] - min_v[0], max_v[1] - min_v[1], max_v[2] - min_v[2]]
    if target_axis == "x":
        cur_dim = ext[0]
    elif target_axis == "y":
        cur_dim = ext[1]
    elif target_axis == "z":
        cur_dim = ext[2]
    else:
        cur_dim = max(ext)

    scale = target_meters / max(cur_dim, 1e-4)
    cx = (min_v[0] + max_v[0]) * 0.5
    cy = (min_v[1] + max_v[1]) * 0.5
    cz = (min_v[2] + max_v[2]) * 0.5
    for o in meshes:
        o.location = (
            (o.location.x - cx) * scale,
            (o.location.y - cy) * scale,
            (o.location.z - cz) * scale,
        )
        o.scale = (scale, scale, scale)
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=False, scale=True)
        o.select_set(False)

    return (ext[0] * scale, ext[1] * scale, ext[2] * scale)


def generate_biome_variants(albedo_path: Path, out_dir: Path, prefix: str, schemes: Dict[str, Tuple[Tuple[float, float, float], float]]) -> None:
    arr = image_to_numpy(bpy.data.images.load(str(albedo_path)))
    for img in list(bpy.data.images):
        if img.filepath == str(albedo_path):
            bpy.data.images.remove(img)
    rgb = arr[:, :, :3]
    lum = rgb[:, :, 0] * 0.2126 + rgb[:, :, 1] * 0.7152 + rgb[:, :, 2] * 0.0722

    for biome, (tint, boost) in schemes.items():
        tinted = np.clip(
            rgb * 0.35 + (lum[:, :, None] * np.array(tint)[None, None, :]) * boost,
            0.02,
            0.96,
        )
        out_jpg = out_dir / f"{prefix}_{biome}_albedo.jpg"
        save_numpy_image(tinted, out_jpg)


def run_phase_2(args: argparse.Namespace, assets_dir: Path, upscaler: Optional[Path], logger: Logger) -> None:
    logger.log("=== PHASE 2: Photogrammetry Slicing & Multi-Biome Environment Kits ===")
    ENV_DIR.mkdir(parents=True, exist_ok=True)
    skins_dir = ENV_DIR / "skins"
    skins_dir.mkdir(parents=True, exist_ok=True)

    alpine_schemes = {
        "tython_granite": ((0.56, 0.58, 0.52), 1.05),
        "hoth_snow": ((0.88, 0.92, 0.98), 1.28),
        "nonnah_moss": ((0.36, 0.48, 0.34), 0.96),
        "kile2_sandstone": ((0.76, 0.56, 0.38), 1.08),
    }
    desert_schemes = {
        "geonosis_red": ((0.76, 0.38, 0.22), 1.08),
        "tatooine_sand": ((0.86, 0.74, 0.54), 1.12),
        "kile2_copper": ((0.74, 0.46, 0.28), 1.05),
        "sullust_basalt": ((0.22, 0.20, 0.22), 0.85),
    }

    jobs: List[Tuple[str, Sequence[str], int, float, Dict[str, Tuple[Tuple[float, float, float], float]]]] = [
        ("alpine_glarus", ["alpwustung_dragglochstafel_glarus_gl.glb"], 18000, 48.0, alpine_schemes),
        ("geonosis_temple", ["geonosis_progate_temple", "geonosis_progate_temple.zip"], 16000, 65.0, desert_schemes),
        ("desert_rocks", ["desert_rocks.zip"], 12000, 28.0, desert_schemes),
        ("tatooine_kitbash", ["tattoine_buildings_kitbash.glb"], 14000, 32.0, desert_schemes),
        ("vaporator", ["star_wars_tatooine_moisture_vaporator.glb"], 3500, 4.5, desert_schemes),
        ("death_star_parts", ["star_wars_death_star_surface_parts.glb"], 12000, 24.0, {}),
    ]

    for tag, src_candidates, tri_budget, size_m, schemes in jobs:
        src_model = resolve_asset_source(assets_dir, src_candidates, tag)
        if src_model is None:
            logger.log(f"  [SKIP P2] Missing {assets_dir / src_candidates[0]}")
            continue
        try:
            t0 = time.time()
            import_gltf_or_glb(src_model)
            before_tris = count_scene_tris()
            normalize_root_to_canon("max", size_m)

            # Merge many sub-parts into one clean drawable mesh when non-rigged
            meshes = [o for o in bpy.data.objects if o.type == "MESH"]
            if len(meshes) > 1 and not has_armature_or_skins():
                bpy.ops.object.select_all(action="DESELECT")
                bpy.context.view_layer.objects.active = meshes[0]
                for m in meshes:
                    m.select_set(True)
                bpy.ops.object.join()

            after_tris = decimate_scene_to_budget(tri_budget)
            main_obj = next((o for o in bpy.data.objects if o.type == "MESH"), None)
            if main_obj and len(main_obj.material_slots) > 1:
                try:
                    bake_single_atlas_for_object(main_obj, min(2048, args.max_tex), tag)
                except Exception:
                    upgrade_material_textures(min(2048, args.max_tex), True, upscaler, f"env_{tag}")
            else:
                upgrade_material_textures(min(2048, args.max_tex), True, upscaler, f"env_{tag}")

            out_glb = ENV_DIR / f"{tag}.glb"
            if not args.dry_run:
                export_glb_safe(out_glb, keep_alpha=False)
                atlas_alb = WORK_DIR / f"{safe_name(tag, 40)}_atlas_albedo.jpg"
                if not atlas_alb.exists() and schemes and main_obj and main_obj.data.materials:
                    # Single-material env mesh: export primary Base Color image so biome skins still generate
                    mat0 = main_obj.data.materials[0]
                    if mat0 and mat0.node_tree:
                        bsdf0 = next((n for n in mat0.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
                        b_nodes = find_upstream_image_nodes(bsdf0.inputs.get("Base Color")) if bsdf0 else []
                        if b_nodes and b_nodes[0].image is not None:
                            save_numpy_image(image_to_numpy(b_nodes[0].image), atlas_alb)
                if atlas_alb.exists() and schemes:
                    generate_biome_variants(atlas_alb, skins_dir, tag, schemes)

            logger.log(
                f"  [P2 Env] {out_glb.name}: {before_tris}->{after_tris} tris ({len(schemes)} biome skins) ({time.time()-t0:.1f}s)"
            )
        except Exception as exc:
            logger.log(f"  [WARN P2 Env] {tag} skipped: {exc}")


def run_phase_3(args: argparse.Namespace, upscaler: Optional[Path], logger: Logger) -> None:
    logger.log("=== PHASE 3: Multi-Material Draw-Call Atlas Consolidation ===")
    atlas_targets: List[Tuple[Path, int, int]] = [
        (FOTG_DIR / "venator_republic.glb", 2048, 0),
        (FOTG_DIR / "shield-gate.glb", 2048, 0),
        (RC_DIR / "dc17m.glb", 2048, 12000),
        (CAMPAIGN_DIR / "samurai_jedi.glb", 2048, 15000),
        (FOTG_DIR / "sentinel_shuttle.glb", 2048, 0),
        (FOTG_DIR / "vulture_walker.glb", 2048, 0),
        (FOTG_DIR / "clone_p1_guard.glb", 2048, 16000),
        (FOTG_DIR / "clone_p2_guard.glb", 2048, 16000),
        (FOTG_DIR / "homeone.glb", 2048, 28000),
        (FOTG_DIR / "coruscant_buildings.glb", 2048, 32000),
    ]

    for fpath, atlas_px, tri_cap in atlas_targets:
        if not fpath.exists():
            continue
        try:
            t0 = time.time()
            import_gltf_or_glb(fpath)
            before_tris = count_scene_tris()
            after_tris = decimate_scene_to_budget(tri_cap) if tri_cap > 0 else before_tris
            for obj in [o for o in bpy.data.objects if o.type == "MESH"]:
                if len(obj.material_slots) > 1:
                    bake_single_atlas_for_object(obj, min(atlas_px, args.max_tex), f"p3_{fpath.stem}_{obj.name}")
            upgrade_material_textures(min(atlas_px, args.max_tex), True, upscaler, f"p3_{fpath.stem}")
            if not args.dry_run:
                ensure_backup(fpath, args.skip_backup)
                export_glb_safe(fpath, keep_alpha=scene_uses_alpha())
            logger.log(f"  [P3 Atlas] {fpath.relative_to(REPO_ROOT)}: {before_tris}->{after_tris} tris ({time.time()-t0:.1f}s)")
        except Exception as exc:
            logger.log(f"  [WARN P3 Atlas] {fpath.name} skipped: {exc}")


def run_phase_4(args: argparse.Namespace, assets_dir: Path, upscaler: Optional[Path], logger: Logger) -> None:
    logger.log("=== PHASE 4: Convert Raw Hero Ships (raw_assets/ -> public/assets/fotg/) ===")

    # (source_candidates, out_glb_name, length_axis, canon_meters, tri_budget)
    hero_ships: List[Tuple[Sequence[str], str, str, float, int]] = [
        (["poe_damerons_black_x-wing_the_force_awakens.zip"], "xwing_t70.glb", "max", 12.48, 18000),
        (["ghost_vcx100", "star_wars_rebels_ghost_vcx-100_8k_textures.zip"], "ghost_vcx100.glb", "max", 43.90, 24000),
        (["star_wars_cr90_corvette.zip"], "cr90_hq.glb", "max", 150.0, 18000),
        (["hammerhead_corvette.zip"], "hammerhead.glb", "max", 116.7, 15000),
        (["darth_mauls_sith_infiltrator_scimitar.zip"], "scimitar.glb", "max", 26.5, 16000),
        (["star_wars_galaxies_-_belbullab-22.zip"], "belbullab22.glb", "max", 6.71, 14000),
        (["star_wars_galaxies_-_tie_advanced.zip"], "tie_advanced.glb", "max", 9.20, 14000),
    ]

    for src_candidates, out_name, axis, meters, tri_cap in hero_ships:
        src_gltf = resolve_asset_source(assets_dir, src_candidates, f"hero_{out_name[:-4]}")
        if src_gltf is None:
            logger.log(f"  [SKIP P4] Missing {assets_dir / src_candidates[0]}")
            continue
        try:
            t0 = time.time()
            import_gltf_or_glb(src_gltf)
            before_tris = count_scene_tris()
            normalize_root_to_canon(axis, meters)
            after_tris = decimate_scene_to_budget(tri_cap)
            upgrade_material_textures(min(2048, args.max_tex), True, upscaler, f"hero_{out_name[:-4]}")
            out_glb = FOTG_DIR / out_name
            if not args.dry_run:
                ensure_backup(out_glb, args.skip_backup)
                export_glb_safe(out_glb, keep_alpha=scene_uses_alpha())
            mb = out_glb.stat().st_size / 1048576.0 if out_glb.exists() else 0.0
            logger.log(f"  [P4 Hero] {out_name}: {before_tris}->{after_tris} tris, {mb:.2f} MB ({time.time()-t0:.1f}s)")
        except Exception as exc:
            logger.log(f"  [WARN P4 Hero] {src_candidates[0]} failed: {exc}")


def run_phase_5(args: argparse.Namespace, upscaler: Optional[Path], logger: Logger) -> None:
    logger.log("=== PHASE 5: Seamless 2K Terrain PBR Tiles (public/assets/terrain/) ===")
    tiles = [
        "tython_meadow.jpg",
        "tython_granite.jpg",
        "tython_forest.jpg",
        "hoth_snow.jpg",
        "tatooine_sand.jpg",
        "tatooine_sandstone.jpg",
        "sullust_basalt.jpg",
    ]
    t_size = min(2048, args.max_tex)
    for tname in tiles:
        tpath = TERRAIN_DIR / tname
        if not tpath.exists():
            continue
        try:
            t0 = time.time()
            img = bpy.data.images.load(str(tpath))
            arr = image_to_numpy(img)
            bpy.data.images.remove(img)

            up = resize_and_sharpen_array(arr, (t_size, t_size), upscaler, f"terr_{tpath.stem}", sharpen=0.30)
            seamless = make_seamless_tile(up)
            n_arr, r_arr = compute_normal_and_roughness(seamless, strength=3.0, base_rough=0.68)

            if not args.dry_run:
                ensure_backup(tpath, args.skip_backup)
                save_numpy_image(seamless, tpath, quality=92)
                save_numpy_image(n_arr, TERRAIN_DIR / f"{tpath.stem}_n.jpg", quality=92)
                save_numpy_image(r_arr, TERRAIN_DIR / f"{tpath.stem}_r.jpg", quality=90)
            logger.log(f"  [P5 Terrain] {tname} -> 2048x2048 seamless Albedo + Normal + Roughness ({time.time()-t0:.1f}s)")
        except Exception as exc:
            logger.log(f"  [WARN P5 Terrain] {tname} skipped: {exc}")


# ---------------------------------------------------------------------------
# Entry Point
# ---------------------------------------------------------------------------


def verify_core_glbs(logger: Logger) -> None:
    """Validate binary glTF 2.0 header, mesh count and skin joint count matching scripts/selftest.mjs."""
    logger.log("=== POST-RUN VERIFICATION: Core GLB Binary & Rig Integrity ===")
    specs = [
        (FOTG_DIR / "mace_windu.glb", 1, 20),
        (FOTG_DIR / "v-wing.glb", 1, 0),
        (FOTG_DIR / "atat.glb", 1, 0),
        (FOTG_DIR / "atst.glb", 1, 0),
        (FOTG_DIR / "atte.glb", 1, 50),
        (FOTG_DIR / "hailfire.glb", 1, 0),
        (FOTG_DIR / "clone_p1_guard.glb", 1, 10),
        (FOTG_DIR / "clone_p2_guard.glb", 1, 10),
    ]
    failures = 0
    for fpath, min_meshes, min_joints in specs:
        if not fpath.exists():
            logger.log(f"  [FAIL] Missing {fpath.relative_to(REPO_ROOT)}")
            failures += 1
            continue
        try:
            data = fpath.read_bytes()
            if len(data) < 28:
                raise ValueError("Truncated GLB")
            magic = data[0:4]
            version, total_len, json_len, json_type = struct.unpack("<IIII", data[4:20])
            if magic != b"glTF" or version != 2 or json_type != 0x4E4F534A or total_len > len(data):
                raise ValueError(f"Invalid glTF2 header (magic={magic!r}, v={version})")
            doc = json.loads(data[20 : 20 + json_len].decode("utf-8"))
            mesh_cnt = len(doc.get("meshes", []))
            joint_cnt = sum(len(sk.get("joints", [])) for sk in doc.get("skins", []))
            mb = len(data) / 1048576.0
            if mesh_cnt < min_meshes or joint_cnt < min_joints:
                logger.log(
                    f"  [FAIL] {fpath.relative_to(REPO_ROOT)}: meshes={mesh_cnt} (min {min_meshes}), "
                    f"joints={joint_cnt} (min {min_joints}), {mb:.2f} MB"
                )
                failures += 1
            else:
                logger.log(
                    f"  [PASS] {fpath.relative_to(REPO_ROOT)}: meshes={mesh_cnt}, joints={joint_cnt}, {mb:.2f} MB"
                )
        except Exception as exc:
            logger.log(f"  [FAIL] {fpath.relative_to(REPO_ROOT)}: {exc}")
            failures += 1
    logger.log(f"Verification complete: {len(specs) - failures}/{len(specs)} passed")


def main() -> int:
    args = parse_args()
    assets_dir = Path(args.assets).resolve()
    phases = {int(p.strip()) for p in args.phases.split(",") if p.strip().isdigit()}
    upscaler = find_upscaler(args.upscaler)

    logger = Logger(REPORT_PATH)
    logger.log(f"Escape Order 42 Overnight Pipeline starting (Blender {bpy.app.version_string})")
    logger.log(f"Repo: {REPO_ROOT}")
    logger.log(f"Raw Assets: {assets_dir} (exists={assets_dir.exists()})")
    logger.log(f"Phases: {sorted(phases)}, MaxTex={args.max_tex}, DryRun={args.dry_run}, PIL={HAS_PIL}")
    logger.log(f"AI Upscaler: {upscaler if upscaler else 'Pillow Lanczos+Unsharp fallback' if HAS_PIL else 'NumPy fallback'}")

    WORK_DIR.mkdir(parents=True, exist_ok=True)
    start_all = time.time()

    try:
        if 1 in phases:
            run_phase_1(args, upscaler, logger)
        if 2 in phases:
            run_phase_2(args, assets_dir, upscaler, logger)
        if 3 in phases:
            run_phase_3(args, upscaler, logger)
        if 4 in phases:
            run_phase_4(args, assets_dir, upscaler, logger)
        if 5 in phases:
            run_phase_5(args, upscaler, logger)
        verify_core_glbs(logger)
    except Exception:
        logger.log("FATAL EXCEPTION:\n" + traceback.format_exc())

    logger.log(f"Completed all selected phases in {time.time() - start_all:.1f}s")
    logger.flush()
    print(f"Report written to {REPORT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
