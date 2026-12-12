"""Procedural tileable PBR Texture Suite (1024x1024) + 360-degree Equirectangular Skybox (2048x1024)
for Skatepark Bockenem (Unity 2022.3.5f1 HDRP / URP / Standard).

Every material generates 3 matched maps in output/textures/:
  - <name>_albedo.png         (sRGB RGB)
  - <name>_normal.png         (OpenGL/Unity tangent-space Normal Map)
  - <name>_hdrp_maskmap.png   (Linear RGBA: R=Metallic, G=AO, B=Detail, A=Smoothness)

Also generates:
  - output/textures/bockenem_skybox.png          (2048x1024 seamless 360 equirectangular cloud skybox)
  - output/textures/textures_contact_sheet.png   (Visual overview of all generated materials + skybox)
"""

from __future__ import annotations

import math
import os
import sys
from typing import Dict, List, Tuple

import numpy as np
from PIL import Image, ImageDraw

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT_DIR, "tools"))

from mesh_utils import height_to_normal, pack_hdrp_mask_map


def _fft_fbm(rng: np.random.Generator, h: int, w: int, octaves: List[Tuple[float, float]]) -> np.ndarray:
    """Fast tileable multi-octave 2D noise via FFT Gaussian band-limiting."""
    base = rng.random((h, w), dtype=np.float32)
    spec = np.fft.fft2(base)
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.fftfreq(w)[None, :]
    freq = np.sqrt(fx * fx + fy * fy)

    acc = np.zeros((h, w), dtype=np.float32)
    w_sum = 0.0
    for scale, weight in octaves:
        band = np.real(np.fft.ifft2(spec * np.exp(-((freq * scale) ** 2)))).astype(np.float32)
        band = (band - band.min()) / (band.max() - band.min() + 1e-6)
        acc += band * weight
        w_sum += weight
    return np.clip(acc / max(w_sum, 1e-6), 0.0, 1.0)


def _save_pbr(
    out_dir: str,
    name: str,
    albedo_rgb: np.ndarray,
    height: np.ndarray,
    metallic: np.ndarray,
    roughness: np.ndarray,
    ao: np.ndarray,
    normal_strength: float = 3.0,
) -> Image.Image:
    a_img = Image.fromarray(np.clip(albedo_rgb, 0, 255).astype(np.uint8), mode="RGB")
    a_img.save(os.path.join(out_dir, f"{name}_albedo.png"))
    height_to_normal(height, strength=normal_strength).save(os.path.join(out_dir, f"{name}_normal.png"))
    detail = np.full_like(height, 0.5)
    m_2d = np.broadcast_to(metallic, height.shape)
    a_2d = np.broadcast_to(ao, height.shape)
    r_2d = np.broadcast_to(roughness, height.shape)
    pack_hdrp_mask_map(m_2d, a_2d, detail, r_2d).save(os.path.join(out_dir, f"{name}_hdrp_maskmap.png"))
    return a_img


def generate_galvanized_steel(out_dir: str, size: int = 1024) -> Image.Image:
    """Hot-dip galvanized steel with authentic crystalline zinc spangle facets."""
    rng = np.random.default_rng(101)
    # Worley/Voronoi crystalline facets on a tileable grid
    n_pts = 95
    px = rng.random(n_pts)
    py = rng.random(n_pts)
    p_val = rng.uniform(0.35, 1.0, n_pts)

    u = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)
    v = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)
    uu, vv = np.meshgrid(u, v)

    # Downsample Voronoi to 256x256 then upscale with nearest/bilinear for crisp crystal flakes
    s_small = 256
    us = np.linspace(0.0, 1.0, s_small, endpoint=False, dtype=np.float32)[None, :, None]
    vs = np.linspace(0.0, 1.0, s_small, endpoint=False, dtype=np.float32)[:, None, None]
    dx = np.abs(us - px[None, None, :])
    dx = np.minimum(dx, 1.0 - dx)
    dy = np.abs(vs - py[None, None, :])
    dy = np.minimum(dy, 1.0 - dy)
    d2 = dx * dx + dy * dy
    nearest = np.argmin(d2, axis=-1)
    spangle_small = p_val[nearest].astype(np.float32)
    spangle = np.array(
        Image.fromarray((spangle_small * 255).astype(np.uint8)).resize((size, size), Image.BILINEAR),
        dtype=np.float32,
    ) / 255.0

    micro = _fft_fbm(rng, size, size, [(6.0, 0.5), (1.8, 0.5)])
    scratches = np.clip(np.sin(2.0 * math.pi * (uu * 7.0 + micro * 0.4)) * 0.5 + 0.5, 0.0, 1.0) * 0.08
    height = np.clip(0.5 + (spangle - 0.5) * 0.25 + (micro - 0.5) * 0.18 - scratches, 0.0, 1.0)

    luma = 148.0 + (spangle - 0.5) * 46.0 + (micro - 0.5) * 20.0
    albedo = np.stack([luma * 0.97, luma * 1.00, luma * 1.04], axis=-1)
    metallic = np.clip(0.80 + 0.12 * spangle, 0.0, 1.0)
    roughness = np.clip(0.32 + (1.0 - spangle) * 0.24 + micro * 0.10, 0.18, 0.72)
    ao = np.clip(0.84 + 0.16 * height, 0.0, 1.0)
    return _save_pbr(out_dir, "galvanized_steel", albedo, height, metallic, roughness, ao, normal_strength=1.8)


def generate_roof_tiles(out_dir: str, size: int = 1024) -> Image.Image:
    """German terracotta red clay roof tiles (curved overlapping courses)."""
    rng = np.random.default_rng(202)
    u = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)[:, None]

    cols, rows = 10.0, 8.0
    col_wave = np.sin(2.0 * math.pi * u * cols) * 0.5 + 0.5
    row_frac = (v * rows) % 1.0
    # Terracotta step overhang at bottom of each tile course
    step_shadow = np.clip(row_frac / 0.12, 0.0, 1.0)
    tile_h = (0.35 + 0.35 * col_wave) * (0.65 + 0.35 * (1.0 - row_frac)) * step_shadow

    weather = _fft_fbm(rng, size, size, [(18.0, 0.6), (4.0, 0.4)])
    height = np.clip(tile_h * 0.85 + weather * 0.15, 0.0, 1.0)

    # Terracotta red-orange with subtle moss/weathering variation
    var = 0.82 + 0.32 * weather
    shade = 0.68 + 0.38 * step_shadow * (0.85 + 0.15 * col_wave)
    albedo = np.stack([
        178.0 * var * shade,
        74.0 * var * shade,
        46.0 * var * shade,
    ], axis=-1)
    metallic = np.zeros_like(height)
    roughness = np.clip(0.68 + (1.0 - weather) * 0.18, 0.45, 0.92)
    ao = np.clip(0.45 + 0.55 * step_shadow, 0.25, 1.0)
    return _save_pbr(out_dir, "roof_tiles", albedo, height, metallic, roughness, ao, normal_strength=5.0)


def generate_wood_cladding(out_dir: str, size: int = 1024) -> Image.Image:
    """Dark red-brown vertical timber siding for Jugendtreff Konfetti upper floor."""
    rng = np.random.default_rng(303)
    u = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)[:, None]

    planks = 12.0
    p_frac = (u * planks) % 1.0
    p_idx = np.floor(u * planks).astype(np.int32)
    plank_tones = rng.uniform(0.86, 1.14, int(planks))[p_idx]

    # Vertical plank seam groove
    groove = np.exp(-((np.minimum(p_frac, 1.0 - p_frac)) / 0.035) ** 2)
    # Stretched vertical wood grain
    grain_noise = _fft_fbm(rng, size, size, [(28.0, 0.5), (6.0, 0.5)])
    wood_rings = np.sin(2.0 * math.pi * (u * 38.0 + grain_noise * 2.5)) * 0.5 + 0.5
    fine = _fft_fbm(rng, size, size, [(3.0, 1.0)])

    height = np.clip(0.72 - 0.52 * groove + 0.10 * wood_rings + 0.06 * fine, 0.0, 1.0)

    shade = plank_tones * (1.0 - 0.55 * groove) * (0.86 + 0.22 * wood_rings)
    albedo = np.stack([
        118.0 * shade,
        52.0 * shade,
        38.0 * shade,
    ], axis=-1)
    metallic = np.zeros_like(height)
    roughness = np.clip(0.70 + 0.18 * groove + (1.0 - wood_rings) * 0.12, 0.50, 0.95)
    ao = np.clip(1.0 - 0.60 * groove, 0.25, 1.0)
    return _save_pbr(out_dir, "wood_cladding", albedo, height, metallic, roughness, ao, normal_strength=4.0)


def generate_white_plaster(out_dir: str, size: int = 1024) -> Image.Image:
    """Off-white German exterior mineral stucco / Rauputz for Jugendtreff Konfetti ground floor."""
    rng = np.random.default_rng(404)
    macro = _fft_fbm(rng, size, size, [(24.0, 0.7), (8.0, 0.3)])
    stucco = np.clip(rng.normal(0.5, 0.18, (size, size)).astype(np.float32), 0.0, 1.0)
    height = np.clip(0.55 * macro + 0.45 * stucco, 0.0, 1.0)

    luma = 218.0 + (macro - 0.5) * 18.0 + (stucco - 0.5) * 14.0
    albedo = np.stack([luma * 1.01, luma * 1.00, luma * 0.97], axis=-1)
    metallic = np.zeros_like(height)
    roughness = np.clip(0.84 + (1.0 - stucco) * 0.10, 0.72, 0.96)
    ao = np.clip(0.82 + 0.18 * height, 0.0, 1.0)
    return _save_pbr(out_dir, "white_plaster", albedo, height, metallic, roughness, ao, normal_strength=2.4)


def generate_brick_pavers(out_dir: str, size: int = 1024) -> Image.Image:
    """Weathered red-grey German running-bond sidewalk pavers along the East fence."""
    rng = np.random.default_rng(505)
    u = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)[:, None]

    rows, cols = 12.0, 6.0
    row_i = np.floor(v * rows).astype(np.int32)
    u_shift = (u * cols + (row_i % 2) * 0.5) % cols
    col_i = np.floor(u_shift).astype(np.int32)
    fu = u_shift % 1.0
    fv = (v * rows) % 1.0

    mortar_u = np.exp(-((np.minimum(fu, 1.0 - fu)) / 0.032) ** 2)
    mortar_v = np.exp(-((np.minimum(fv, 1.0 - fv)) / 0.055) ** 2)
    mortar = np.maximum(mortar_u, mortar_v)

    brick_var = rng.uniform(0.80, 1.18, (int(rows), int(cols)))[row_i % int(rows), col_i % int(cols)]
    grain = _fft_fbm(rng, size, size, [(12.0, 0.5), (2.5, 0.5)])
    height = np.clip(0.75 * (1.0 - 0.65 * mortar) + 0.20 * grain, 0.0, 1.0)

    # Mix brick color with sandy-grey mortar
    br = 132.0 * brick_var * (0.85 + 0.25 * grain)
    bg = 88.0 * brick_var * (0.85 + 0.25 * grain)
    bb = 76.0 * brick_var * (0.85 + 0.25 * grain)
    albedo = np.stack([
        br * (1.0 - mortar) + 110.0 * mortar,
        bg * (1.0 - mortar) + 108.0 * mortar,
        bb * (1.0 - mortar) + 102.0 * mortar,
    ], axis=-1)
    metallic = np.zeros_like(height)
    roughness = np.clip(0.78 + 0.14 * mortar, 0.65, 0.96)
    ao = np.clip(1.0 - 0.55 * mortar, 0.30, 1.0)
    return _save_pbr(out_dir, "brick_pavers", albedo, height, metallic, roughness, ao, normal_strength=4.2)


def generate_grass(out_dir: str, size: int = 1024) -> Image.Image:
    """Organic German park grass lawn with subtle blades and natural color patches."""
    rng = np.random.default_rng(606)
    patch = _fft_fbm(rng, size, size, [(28.0, 0.65), (9.0, 0.35)])
    blades = _fft_fbm(rng, size, size, [(2.8, 0.55), (1.1, 0.45)])
    fine = np.clip(rng.normal(0.5, 0.16, (size, size)).astype(np.float32), 0.0, 1.0)

    height = np.clip(0.25 * patch + 0.45 * blades + 0.30 * fine, 0.0, 1.0)
    albedo = np.stack([
        68.0 + patch * 34.0 + (blades - 0.5) * 26.0,
        112.0 + patch * 42.0 + (blades - 0.5) * 32.0,
        46.0 + patch * 20.0 + (blades - 0.5) * 18.0,
    ], axis=-1)
    metallic = np.zeros_like(height)
    roughness = np.clip(0.84 + (1.0 - blades) * 0.12, 0.72, 0.98)
    ao = np.clip(0.58 + 0.42 * height, 0.30, 1.0)
    return _save_pbr(out_dir, "grass", albedo, height, metallic, roughness, ao, normal_strength=3.6)


def generate_foliage(out_dir: str, size: int = 1024) -> Image.Image:
    """Dense dark spruce needles / trimmed hedge leaf clusters."""
    rng = np.random.default_rng(707)
    clumps = _fft_fbm(rng, size, size, [(16.0, 0.5), (5.0, 0.5)])
    needles = _fft_fbm(rng, size, size, [(1.6, 0.6), (0.8, 0.4)])
    height = np.clip(0.45 * clumps + 0.55 * needles, 0.0, 1.0)

    albedo = np.stack([
        28.0 + clumps * 26.0 + needles * 18.0,
        56.0 + clumps * 46.0 + needles * 28.0,
        24.0 + clumps * 18.0 + needles * 14.0,
    ], axis=-1)
    metallic = np.zeros_like(height)
    roughness = np.clip(0.74 + (1.0 - height) * 0.20, 0.58, 0.96)
    ao = np.clip(0.35 + 0.65 * height, 0.18, 1.0)
    return _save_pbr(out_dir, "foliage", albedo, height, metallic, roughness, ao, normal_strength=4.5)


def generate_bark(out_dir: str, size: int = 1024) -> Image.Image:
    """Vertical cracked dark spruce tree bark."""
    rng = np.random.default_rng(808)
    u = np.linspace(0.0, 1.0, size, endpoint=False, dtype=np.float32)[None, :]
    noise = _fft_fbm(rng, size, size, [(18.0, 0.55), (4.5, 0.45)])
    ridges = np.sin(2.0 * math.pi * (u * 18.0 + noise * 1.4)) * 0.5 + 0.5
    fine = _fft_fbm(rng, size, size, [(2.0, 1.0)])

    height = np.clip(0.55 * ridges + 0.30 * noise + 0.15 * fine, 0.0, 1.0)
    shade = 0.60 + 0.55 * height
    albedo = np.stack([78.0 * shade, 58.0 * shade, 44.0 * shade], axis=-1)
    metallic = np.zeros_like(height)
    roughness = np.clip(0.86 + (1.0 - height) * 0.12, 0.75, 0.98)
    ao = np.clip(0.42 + 0.58 * height, 0.20, 1.0)
    return _save_pbr(out_dir, "bark", albedo, height, metallic, roughness, ao, normal_strength=5.2)


def generate_skybox_equirect(out_dir: str, width: int = 2048, height: int = 1024) -> Image.Image:
    """Generate a seamless 360-degree equirectangular Lower Saxony afternoon cloud skybox.

    Matches the crisp pale-blue + soft cumulus cloud sky from ref07 and ref08.
    Directly usable in Unity as:
      - Built-in/URP: Skybox/Panoramic (Mapping: Latitude Longitude Layout)
      - HDRP: TextureCube (Texture Shape: Cube -> Equirectangular) in HDRISky Volume!
    """
    rng = np.random.default_rng(2026)
    # Spherical angles: theta in [0..2*pi] (azimuth), phi in [+pi/2 .. -pi/2] (elevation)
    u = np.linspace(0.0, 1.0, width, endpoint=False, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, height, endpoint=False, dtype=np.float32)[:, None]

    az = u * 2.0 * math.pi
    el = (0.5 - v) * math.pi  # +pi/2 at zenith (row 0), 0 at horizon (row H/2), -pi/2 at nadir

    # Direction vectors on unit sphere
    ce = np.cos(el)
    dx = ce * np.cos(az)
    dy = np.sin(el)
    dz = ce * np.sin(az)

    # Sun direction (afternoon SW-W sun matching shadows in ref07/ref08)
    sun_dir = np.array([-0.52, 0.58, 0.63], dtype=np.float32)
    sun_dir /= np.linalg.norm(sun_dir)
    sun_dot = np.clip(dx * sun_dir[0] + dy * sun_dir[1] + dz * sun_dir[2], -1.0, 1.0)

    # Sky zenith-to-horizon gradient
    sky_t = np.clip(dy, 0.0, 1.0) ** 0.55
    zenith_col = np.array([92.0, 138.0, 198.0], dtype=np.float32)
    horizon_col = np.array([204.0, 218.0, 232.0], dtype=np.float32)

    r = horizon_col[0] * (1.0 - sky_t) + zenith_col[0] * sky_t
    g = horizon_col[1] * (1.0 - sky_t) + zenith_col[1] * sky_t
    b = horizon_col[2] * (1.0 - sky_t) + zenith_col[2] * sky_t

    # Soft multi-octave seamless cumulus clouds projected onto upper dome
    cloud_noise = _fft_fbm(rng, height, width, [(36.0, 0.45), (16.0, 0.30), (7.0, 0.15), (3.0, 0.10)])
    # Taper clouds softly near horizon and zenith pole to prevent pinching
    dome_mask = np.clip(dy / 0.14, 0.0, 1.0) * np.clip((1.0 - dy) / 0.15, 0.0, 1.0)
    cloud = np.clip((cloud_noise - 0.48) / 0.34, 0.0, 1.0) ** 1.35 * dome_mask * 0.88

    # Cloud self-shading (bright silver tops facing sun, gentle cool grey undersides)
    cloud_lit = 0.88 + 0.14 * np.clip(sun_dot, 0.0, 1.0)
    cr = 246.0 * cloud_lit
    cg = 248.0 * cloud_lit
    cb = 252.0 * cloud_lit
    r = r * (1.0 - cloud) + cr * cloud
    g = g * (1.0 - cloud) + cg * cloud
    b = b * (1.0 - cloud) + cb * cloud

    # Warm sun halo + crisp bright sun disc
    halo = (np.clip(sun_dot, 0.0, 1.0) ** 18.0) * 58.0
    disc = (np.clip(sun_dot, 0.0, 1.0) ** 900.0) * 180.0
    r += halo * 1.08 + disc * 1.05
    g += halo * 0.98 + disc * 1.00
    b += halo * 0.82 + disc * 0.90

    # Lower hemisphere (below horizon): subtle distant green treeline & warm grey-green ground bounce
    ground_mask = np.clip(-dy / 0.06, 0.0, 1.0)
    ground_t = np.clip(-dy, 0.0, 1.0) ** 0.5
    gr = 96.0 * (1.0 - ground_t) + 52.0 * ground_t
    gg = 114.0 * (1.0 - ground_t) + 68.0 * ground_t
    gb = 86.0 * (1.0 - ground_t) + 48.0 * ground_t
    # Soft atmospheric haze right at the horizon band
    r = r * (1.0 - ground_mask) + gr * ground_mask
    g = g * (1.0 - ground_mask) + gg * ground_mask
    b = b * (1.0 - ground_mask) + gb * ground_mask

    rgb = np.stack([r, g, b], axis=-1)
    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), mode="RGB")
    img.save(os.path.join(out_dir, "bockenem_skybox.png"))
    return img


def build_contact_sheet(
    out_dir: str,
    tiles: List[Tuple[str, Image.Image]],
    sky_img: Image.Image,
) -> None:
    """Create a visual contact sheet of all PBR textures + 360 skybox for instant inspection."""
    cell = 240
    pad = 14
    cols = 5
    rows = (len(tiles) + cols - 1) // cols
    sheet_w = pad + cols * (cell + pad)
    sky_h = int((sheet_w - 2 * pad) * 0.38)
    sheet_h = 46 + rows * (cell + 26 + pad) + sky_h + 36 + pad

    sheet = Image.new("RGB", (sheet_w, sheet_h), (20, 24, 30))
    draw = ImageDraw.Draw(sheet)
    draw.text((pad, 14), "Skatepark Bockenem - Complete PBR Texture Suite (1024px Albedo/Normal/HDRP MaskMap) + 360 Skybox", fill=(238, 242, 248))

    for idx, (label, im) in enumerate(tiles):
        r, c = divmod(idx, cols)
        x = pad + c * (cell + pad)
        y = 44 + r * (cell + 26 + pad)
        thumb = im.resize((cell, cell), Image.LANCZOS)
        sheet.paste(thumb, (x, y))
        draw.rectangle([x, y, x + cell, y + cell], outline=(72, 82, 96), width=1)
        draw.text((x + 4, y + cell + 6), label, fill=(210, 218, 228))

    sky_y = 44 + rows * (cell + 26 + pad) + 8
    sky_w = sheet_w - 2 * pad
    sky_thumb = sky_img.resize((sky_w, sky_h), Image.LANCZOS)
    sheet.paste(sky_thumb, (pad, sky_y))
    draw.rectangle([pad, sky_y, pad + sky_w, sky_y + sky_h], outline=(72, 82, 96), width=1)
    draw.text((pad + 4, sky_y + sky_h + 6), "bockenem_skybox.png (2048x1024 seamless 360 equirectangular HDRI / Panoramic Skybox)", fill=(245, 195, 70))

    sheet.save(os.path.join(out_dir, "textures_contact_sheet.png"))


def generate_all_textures(park_output_dir: str, size: int = 1024) -> None:
    tex_dir = os.path.join(park_output_dir, "textures")
    os.makedirs(tex_dir, exist_ok=True)

    # Copy existing asphalt & concrete textures into textures/ too so Unity has one clean folder
    tiles: List[Tuple[str, Image.Image]] = []
    for base_name in ("asphalt", "concrete"):
        src_a = os.path.join(park_output_dir, f"{base_name}_albedo.png")
        if os.path.exists(src_a):
            for suf in ("albedo", "normal", "hdrp_maskmap"):
                src = os.path.join(park_output_dir, f"{base_name}_{suf}.png")
                dst = os.path.join(tex_dir, f"{base_name}_{suf}.png")
                if os.path.exists(src):
                    Image.open(src).save(dst)
            tiles.append((base_name, Image.open(src_a).convert("RGB")))

    tiles.append(("galvanized_steel", generate_galvanized_steel(tex_dir, size)))
    tiles.append(("roof_tiles", generate_roof_tiles(tex_dir, size)))
    tiles.append(("wood_cladding", generate_wood_cladding(tex_dir, size)))
    tiles.append(("white_plaster", generate_white_plaster(tex_dir, size)))
    tiles.append(("brick_pavers", generate_brick_pavers(tex_dir, size)))
    tiles.append(("grass", generate_grass(tex_dir, size)))
    tiles.append(("foliage", generate_foliage(tex_dir, size)))
    tiles.append(("bark", generate_bark(tex_dir, size)))

    sky_img = generate_skybox_equirect(tex_dir, width=2048, height=1024)
    build_contact_sheet(tex_dir, tiles, sky_img)
    print(f"[Bockenem Textures] Generated {len(tiles)} PBR texture sets (30 maps) + 360 skybox -> {tex_dir}")


def main() -> None:
    here = os.path.dirname(os.path.abspath(__file__))
    out_dir = os.path.join(here, "output")
    generate_all_textures(out_dir, size=1024)


if __name__ == "__main__":
    main()
