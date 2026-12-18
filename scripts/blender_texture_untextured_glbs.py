import math
import os
import tempfile
import bpy
import bmesh
import numpy as np
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRATCH = os.path.join(tempfile.gettempdir(), 'order42_blender_scratch')
os.makedirs(SCRATCH, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def tileable_fbm(size: int, base_period: int = 8, octaves: int = 4, seed: int = 42, scale_x: float = 1.0, scale_y: float = 1.0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    acc = np.zeros((size, size), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    yy, xx = np.mgrid[0:size, 0:size]
    u = (xx.astype(np.float32) / size) * scale_x
    v = (yy.astype(np.float32) / size) * scale_y
    for i in range(octaves):
        per = max(2, int(base_period * (2 ** i)))
        grid = rng.random((per, per), dtype=np.float32)
        gx = (u * per) % per
        gy = (v * per) % per
        ix0 = np.floor(gx).astype(np.int32) % per
        iy0 = np.floor(gy).astype(np.int32) % per
        ix1 = (ix0 + 1) % per
        iy1 = (iy0 + 1) % per
        fx = gx - np.floor(gx)
        fy = gy - np.floor(gy)
        ux = fx * fx * (3.0 - 2.0 * fx)
        uy = fy * fy * (3.0 - 2.0 * fy)
        a = grid[iy0, ix0]
        b = grid[iy0, ix1]
        c = grid[iy1, ix0]
        d = grid[iy1, ix1]
        n = (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy
        acc += n * amp
        norm += amp
        amp *= 0.5
    return np.clip(acc / max(norm, 1e-6), 0.0, 1.0)


def make_bpy_image_from_rgb01(name: str, rgb01: np.ndarray, colorspace: str = "sRGB", jpg_quality: int = 88) -> bpy.types.Image:
    h, w, _ = rgb01.shape
    u8 = np.clip(rgb01 * 255.0 + 0.5, 0, 255).astype(np.uint8)
    # Write uncompressed bottom-up 24-bit BGR TGA directly (zero Blender generated-buffer quirks!)
    bgr = u8[:, :, ::-1].copy()
    header = bytes([
        0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        w & 0xFF, (w >> 8) & 0xFF,
        h & 0xFF, (h >> 8) & 0xFF,
        24, 0,
    ])
    tga_path = os.path.join(SCRATCH, f"{name}.tga")
    with open(tga_path, "wb") as f:
        f.write(header)
        f.write(bgr.tobytes())
    loaded = bpy.data.images.load(tga_path, check_existing=False)
    loaded.colorspace_settings.name = colorspace
    loaded.pack()
    return loaded


def height_to_normal_rgb(height: np.ndarray, strength: float = 2.6) -> np.ndarray:
    tl = np.roll(np.roll(height, 1, axis=0), 1, axis=1)
    t = np.roll(height, 1, axis=0)
    tr = np.roll(np.roll(height, 1, axis=0), -1, axis=1)
    l = np.roll(height, 1, axis=1)
    r = np.roll(height, -1, axis=1)
    bl = np.roll(np.roll(height, -1, axis=0), 1, axis=1)
    b = np.roll(height, -1, axis=0)
    br = np.roll(np.roll(height, -1, axis=0), -1, axis=1)
    dx = ((tr + 2.0 * r + br) - (tl + 2.0 * l + bl)) * strength
    dy = ((bl + 2.0 * b + br) - (tl + 2.0 * t + tr)) * strength
    nx = -dx
    ny = -dy
    nz = np.ones_like(dx)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx * inv * 0.5 + 0.5, ny * inv * 0.5 + 0.5, nz * inv * 0.5 + 0.5], axis=-1)


def add_aztec_panels(size: int, cols: int, rows: int, seed: int, tone_amp: float = 0.08):
    rng = np.random.default_rng(seed)
    tone = np.zeros((size, size), dtype=np.float32)
    seam = np.zeros((size, size), dtype=np.float32)
    cw = size // cols
    ch = size // rows
    lw = max(2, size // 200)
    for r in range(rows):
        for c in range(cols):
            x0, x1 = c * cw, (c + 1) * cw
            y0, y1 = r * ch, (r + 1) * ch
            tone[y0:y1, x0:x1] = (rng.random() - 0.5) * tone_amp
            # Sub-split panel
            if rng.random() > 0.35:
                sx = x0 + int(cw * (0.32 + rng.random() * 0.36))
                tone[y0:y1, x0:sx] += (rng.random() - 0.5) * (tone_amp * 0.7)
                seam[y0:y1, max(0, sx - 1):min(size, sx + lw - 1)] = 1.0
            seam[y0:min(size, y0 + lw), x0:x1] = 1.0
            seam[max(0, y1 - lw):y1, x0:x1] = 1.0
            seam[y0:y1, x0:min(size, x0 + lw)] = 1.0
            seam[y0:y1, max(0, x1 - lw):x1] = 1.0
    return tone, seam


def apply_pbr_to_material(mat, albedo_rgb, rough_map, height_map, metallic: float, normal_strength: float, prefix: str, jpeg_q: int = 86):
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Base Color
    img_col = make_bpy_image_from_rgb01(f"{prefix}_col", albedo_rgb, "sRGB", jpeg_q)
    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.image = img_col
    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])

    # Roughness
    r_rgb = np.stack([rough_map, rough_map, rough_map], axis=-1)
    img_r = make_bpy_image_from_rgb01(f"{prefix}_rough", r_rgb, "Non-Color", 84)
    tex_r = nt.nodes.new("ShaderNodeTexImage")
    tex_r.image = img_r
    nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    # Normal
    n_rgb = height_to_normal_rgb(height_map, normal_strength)
    img_n = make_bpy_image_from_rgb01(f"{prefix}_norm", n_rgb, "Non-Color", 90)
    tex_n = nt.nodes.new("ShaderNodeTexImage")
    tex_n.image = img_n
    norm_node = nt.nodes.new("ShaderNodeNormalMap")
    norm_node.inputs["Strength"].default_value = 0.85
    nt.links.new(tex_n.outputs["Color"], norm_node.inputs["Color"])
    nt.links.new(norm_node.outputs["Normal"], bsdf.inputs["Normal"])


def box_project_uv(obj: bpy.types.Object, tiles_per_max_span: float = 2.6):
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    uv_layer = bm.loops.layers.uv.verify()
    coords = np.array([v.co[:] for v in bm.verts], dtype=np.float32)
    bmin = coords.min(axis=0)
    bmax = coords.max(axis=0)
    span = float(max(bmax - bmin))
    if span < 1e-5:
        span = 1.0
    scale = tiles_per_max_span / span
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            c = loop.vert.co - Vector(bmin)
            if ax >= ay and ax >= az:
                loop[uv_layer].uv = (c.y * scale, c.z * scale)
            elif ay >= ax and ay >= az:
                loop[uv_layer].uv = (c.x * scale, c.z * scale)
            else:
                loop[uv_layer].uv = (c.x * scale, c.y * scale)
    bm.to_mesh(me)
    bm.free()
    me.update()


def render_preview(out_png: str, cam_dist_mult: float = 1.9, pitch_deg: float = 18.0, yaw_deg: float = 28.0):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 640
    scene.render.resolution_y = 640
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.12, 0.14, 0.18, 1.0)
        bg.inputs["Strength"].default_value = 0.85

    sun = bpy.data.lights.new("KeySun", type="SUN")
    sun.energy = 3.2
    sun_obj = bpy.data.objects.new("KeySun", sun)
    sun_obj.rotation_euler = (math.radians(48), math.radians(-22), math.radians(38))
    scene.collection.objects.link(sun_obj)

    fill = bpy.data.lights.new("FillSun", type="SUN")
    fill.energy = 1.1
    fill_obj = bpy.data.objects.new("FillSun", fill)
    fill_obj.rotation_euler = (math.radians(-40), math.radians(20), math.radians(-120))
    scene.collection.objects.link(fill_obj)

    bpy.context.view_layer.update()
    pts = []
    for o in bpy.data.objects:
        if o.type == "MESH":
            for corner in o.bound_box:
                pts.append(o.matrix_world @ Vector(corner))
    arr = np.array([[p.x, p.y, p.z] for p in pts], dtype=np.float32)
    bmin = arr.min(axis=0)
    bmax = arr.max(axis=0)
    center = Vector(((bmin + bmax) * 0.5).tolist())
    radius = float(np.linalg.norm(bmax - bmin)) * 0.5
    dist = max(1.0, radius * cam_dist_mult)

    yaw = math.radians(yaw_deg)
    pitch = math.radians(pitch_deg)
    cam_pos = center + Vector((
        dist * math.cos(pitch) * math.sin(yaw),
        -dist * math.cos(pitch) * math.cos(yaw),
        dist * math.sin(pitch),
    ))
    cam_data = bpy.data.cameras.new("PrevCam")
    cam_data.lens = 38.0
    cam_obj = bpy.data.objects.new("PrevCam", cam_data)
    cam_obj.location = cam_pos
    direction = (center - cam_pos).normalized()
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)


def process_scout_trooper():
    in_glb = os.path.join(ROOT, "public", "assets", "campaign", "scout_trooper.glb")
    print("[1/2] Processing:", in_glb)
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=in_glb)

    # Box-project UVs cleanly across every Scout mesh while preserving node names and transforms verbatim
    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    for obj in mesh_objs:
        box_project_uv(obj, tiles_per_max_span=2.8)

    # Material 1: scout_armor_white (512x512 weathered Imperial plastoid plates - subtle scuffs & clean satin seams)
    sz = 512
    n_arm = tileable_fbm(sz, 8, 4, seed=11)
    tone_arm, seam_arm = add_aztec_panels(sz, 2, 2, seed=21, tone_amp=0.025)
    scuff = tileable_fbm(sz, 24, 3, seed=31)
    base_arm = 0.89 + (n_arm - 0.5) * 0.09 + tone_arm - seam_arm * 0.06 - np.clip(scuff - 0.72, 0.0, 0.3) * 0.28
    col_arm = np.stack([base_arm * 1.0, base_arm * 0.995, base_arm * 0.985], axis=-1)
    rough_arm = np.clip(0.26 + (1.0 - n_arm) * 0.16 + seam_arm * 0.25 + np.clip(scuff - 0.7, 0, 1) * 0.38, 0.16, 0.88)
    height_arm = np.clip(0.58 + (n_arm - 0.5) * 0.18 - seam_arm * 0.18, 0.05, 0.98)

    # Material 2: scout_boot_dust (512x512 dusty Endor/Tython leather boots)
    n_boot = tileable_fbm(sz, 12, 4, seed=41)
    grain_boot = tileable_fbm(sz, 32, 3, seed=43)
    _, stitch = add_aztec_panels(sz, 2, 4, seed=47, tone_amp=0.04)
    r_boot = np.clip(0.52 + (n_boot - 0.5) * 0.2 + (grain_boot - 0.5) * 0.12 - stitch * 0.15, 0.15, 0.88)
    col_boot = np.stack([r_boot * 1.04, r_boot * 0.98, r_boot * 0.89], axis=-1)
    rough_boot = np.clip(0.68 + (grain_boot - 0.5) * 0.18 + stitch * 0.18, 0.45, 0.96)
    height_boot = np.clip(0.55 + (grain_boot - 0.5) * 0.24 - stitch * 0.32, 0.05, 0.98)

    # Material 3: scout_gunmetal (512x512 brushed dark alloy utility belt & pack)
    n_gun = tileable_fbm(sz, 8, 4, seed=53, scale_x=1.0, scale_y=5.0)
    tone_gun, seam_gun = add_aztec_panels(sz, 3, 3, seed=59, tone_amp=0.08)
    base_gun = np.clip(0.24 + (n_gun - 0.5) * 0.1 + tone_gun - seam_gun * 0.12, 0.08, 0.55)
    col_gun = np.stack([base_gun * 0.92, base_gun * 0.98, base_gun * 1.06], axis=-1)
    rough_gun = np.clip(0.36 + (1.0 - n_gun) * 0.18 + seam_gun * 0.38, 0.2, 0.86)
    height_gun = np.clip(0.56 + (n_gun - 0.5) * 0.18 - seam_gun * 0.38, 0.05, 0.98)

    # Material 4: scout_undersuit (512x512 ribbed black tactical cloth)
    yy, xx = np.mgrid[0:sz, 0:sz]
    rib = 0.5 + 0.5 * np.sin((yy.astype(np.float32) / sz) * math.pi * 64.0)
    weave = 0.5 + 0.5 * np.sin((xx.astype(np.float32) / sz) * math.pi * 64.0)
    n_und = tileable_fbm(sz, 10, 4, seed=67)
    base_und = np.clip(0.068 + rib * 0.032 + (n_und - 0.5) * 0.025 + weave * 0.012, 0.03, 0.16)
    col_und = np.stack([base_und * 0.95, base_und * 0.98, base_und * 1.05], axis=-1)
    rough_und = np.clip(0.8 + (1.0 - rib) * 0.1 + (n_und - 0.5) * 0.08, 0.62, 0.96)
    height_und = np.clip(0.45 + rib * 0.35 + weave * 0.12, 0.05, 0.98)

    # Material 5: scout_visor_black (256x256 tinted polycarbonate visor with sleek specular sheen)
    sz_v = 256
    n_vis = tileable_fbm(sz_v, 8, 3, seed=79)
    base_vis = np.clip(0.028 + (n_vis - 0.5) * 0.016, 0.015, 0.06)
    col_vis = np.stack([base_vis * 0.85, base_vis * 0.95, base_vis * 1.15], axis=-1)
    rough_vis = np.clip(0.08 + n_vis * 0.06, 0.04, 0.2)
    height_vis = np.clip(0.5 + (n_vis - 0.5) * 0.06, 0.2, 0.8)

    mat_specs = {
        "scout_armor_white": (col_arm, rough_arm, height_arm, 0.12, 2.2, 86),
        "scout_boot_dust": (col_boot, rough_boot, height_boot, 0.05, 2.8, 86),
        "scout_gunmetal": (col_gun, rough_gun, height_gun, 0.78, 2.6, 86),
        "scout_undersuit": (col_und, rough_und, height_und, 0.06, 2.4, 86),
        "scout_visor_black": (col_vis, rough_vis, height_vis, 0.42, 0.8, 90),
    }

    for mat in bpy.data.materials:
        key = (mat.name or "").split(".")[0]
        if key in mat_specs:
            col_m, r_m, h_m, met, nstr, jq = mat_specs[key]
            apply_pbr_to_material(mat, col_m, r_m, h_m, met, nstr, f"scout_{key}", jq)

    render_preview(os.path.join(SCRATCH, "preview_scout_trooper.png"), cam_dist_mult=1.85, pitch_deg=12.0, yaw_deg=26.0)

    # Delete preview lights/camera so only original scout_trooper hierarchy is exported
    for o in list(bpy.data.objects):
        if o.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.export_scene.gltf(
        filepath=in_glb,
        export_format="GLB",
        export_image_format="JPEG",
        export_jpeg_quality=86,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    print("Exported:", in_glb, "bytes:", os.path.getsize(in_glb))


def process_death_star_parts():
    in_glb = os.path.join(ROOT, "public", "assets", "env", "death_star_parts.glb")
    print("[2/2] Processing:", in_glb)
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=in_glb)

    for obj in bpy.data.objects:
        if obj.type == "MESH":
            box_project_uv(obj, tiles_per_max_span=3.2)

    # Rich 1024x1024 Imperial Death Star battleship durasteel greeble & Aztec panel PBR set
    sz = 1024
    n_macro = tileable_fbm(sz, 6, 4, seed=101)
    n_micro = tileable_fbm(sz, 24, 3, seed=103, scale_x=1.0, scale_y=4.0)
    tone_big, seam_big = add_aztec_panels(sz, 4, 4, seed=107, tone_amp=0.14)
    tone_sub, seam_sub = add_aztec_panels(sz, 8, 12, seed=109, tone_amp=0.09)
    seam = np.maximum(seam_big, seam_sub * 0.65)
    base_ds = np.clip(
        0.54 + (n_macro - 0.5) * 0.14 + (n_micro - 0.5) * 0.08 + tone_big + tone_sub * 0.6 - seam * 0.24,
        0.18,
        0.86,
    )
    # Cool neutral Imperial battleship grey with subtle panel wear
    col_ds = np.stack([base_ds * 0.96, base_ds * 0.985, base_ds * 1.03], axis=-1)
    rough_ds = np.clip(0.46 + (1.0 - n_macro) * 0.18 + seam * 0.34 - tone_big * 0.35, 0.24, 0.9)
    height_ds = np.clip(0.58 + tone_sub * 0.6 + (n_micro - 0.5) * 0.14 - seam * 0.44, 0.04, 0.98)

    for mat in bpy.data.materials:
        mat.name = "DeathStarArmorPlates"
        apply_pbr_to_material(mat, col_ds, rough_ds, height_ds, metallic=0.38, normal_strength=3.0, prefix="ds_parts", jpeg_q=86)

    render_preview(os.path.join(SCRATCH, "preview_death_star_parts.png"), cam_dist_mult=1.95, pitch_deg=24.0, yaw_deg=35.0)

    for o in list(bpy.data.objects):
        if o.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.export_scene.gltf(
        filepath=in_glb,
        export_format="GLB",
        export_image_format="JPEG",
        export_jpeg_quality=86,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    print("Exported:", in_glb, "bytes:", os.path.getsize(in_glb))


if __name__ == "__main__":
    process_scout_trooper()
    process_death_star_parts()
