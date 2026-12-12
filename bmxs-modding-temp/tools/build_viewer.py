"""Build a single-file, zero-dependency WebGL 3D Viewer (viewer/index.html) for Phone & PC.

Features:
- Full 10-material PBR textures on Skatepark Bockenem (asphalt, concrete, galvanized steel, roof tiles, wood, plaster, pavers, grass, foliage, bark)
- 360-degree equirectangular cloud Skybox dome (bockenem_skybox.png)
- 1024x1024 soft PCF sun Shadow Map + sky/concrete GI bounce + ACES filmic tone mapping (previewing Unity HDRP Mixed Baked Lighting!)
- All 4 mods switchable in one viewer (Bockenem Park, KHE MAC2+ Tire, Odyssey Aitken Seat, SkaterXL 8.25" Skateboard)
- Works offline on PC (file://) and on Phone (GitHub Pages or local HTML copy)
"""

from __future__ import annotations

import base64
import io
import json
import os
import sys
from typing import Any, Dict, List, Optional, Tuple

from PIL import Image

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT_DIR, "tools"))
sys.path.insert(0, os.path.join(ROOT_DIR, "mods", "bockenem-skatepark"))
sys.path.insert(0, os.path.join(ROOT_DIR, "mods", "khe-mac2-tires"))
sys.path.insert(0, os.path.join(ROOT_DIR, "mods", "odyssey-aitken-seat"))
sys.path.insert(0, os.path.join(ROOT_DIR, "mods", "skaterxl-skateboard"))

import generate_park  # type: ignore
import generate_seat  # type: ignore
import generate_skateboard  # type: ignore
import generate_tire  # type: ignore
from mesh_utils import MeshBuilder


def encode_image_data_uri(path: str, max_w: int = 512, max_h: Optional[int] = None, quality: int = 84, keep_alpha: bool = False) -> str:
    """Resize and base64-encode a texture as a compact JPEG (or RGBA PNG when alpha-cutout is needed)."""
    img = Image.open(path).convert("RGBA" if keep_alpha else "RGB")
    target_h = max_h or max_w
    if img.size[0] > max_w or img.size[1] > target_h:
        img = img.resize((min(img.size[0], max_w), min(img.size[1], target_h)), Image.LANCZOS)
    buf = io.BytesIO()
    if keep_alpha:
        img.save(buf, format="PNG", optimize=True)
        mime = "image/png"
    else:
        img.save(buf, format="JPEG", quality=quality, optimize=True)
        mime = "image/jpeg"
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:{mime};base64,{b64}"


def load_obj_for_viewer(
    obj_path: str,
    group_tex_map: Dict[str, Tuple[int, bool]],
    quantize: int = 4,
) -> Dict[str, Any]:
    """Load a normalized Y-up OBJ (from convert_foliage.py) into viewer JSON format (flipped Z for OpenGL RH)."""
    verts: List[Tuple[float, float, float]] = []
    uvs: List[Tuple[float, float]] = []
    norms: List[Tuple[float, float, float]] = []
    cur_grp = "default"
    grp_tris: Dict[str, List[int]] = {}

    with open(obj_path, "r", encoding="utf-8") as f:
        for line in f:
            if line.startswith("v "):
                parts = line.split()
                verts.append((float(parts[1]), float(parts[2]), -float(parts[3])))
            elif line.startswith("vt "):
                parts = line.split()
                uvs.append((float(parts[1]), 1.0 - float(parts[2])))
            elif line.startswith("vn "):
                parts = line.split()
                norms.append((float(parts[1]), float(parts[2]), -float(parts[3])))
            elif line.startswith("g "):
                cur_grp = line[2:].strip()
                grp_tris.setdefault(cur_grp, [])
            elif line.startswith("f "):
                parts = line.split()[1:]
                idxs = [int(p.split("/")[0]) - 1 for p in parts]
                # Flip winding because we negated Z
                for k in range(1, len(idxs) - 1):
                    grp_tris.setdefault(cur_grp, []).extend([idxs[0], idxs[k + 1], idxs[k]])

    pos_flat: List[float] = []
    norm_flat: List[float] = []
    uv_flat: List[float] = []
    for x, y, z in verts:
        pos_flat.extend([round(x, quantize), round(y, quantize), round(z, quantize)])
    for nx, ny, nz in norms:
        norm_flat.extend([round(nx, 3), round(ny, 3), round(nz, 3)])
    for u, v in uvs:
        uv_flat.extend([round(u, 4), round(v, 4)])

    batches: List[Dict[str, Any]] = []
    for gname, idxs in grp_tris.items():
        if not idxs:
            continue
        tex_idx, alpha_cutout = group_tex_map.get(gname, (0, False))
        batches.append({
            "scenery": True,
            "texIdx": tex_idx,
            "alphaCutout": alpha_cutout,
            "triplanar": False,
            "uvScale": 1.0,
            "color": [1.0, 1.0, 1.0],
            "spec": 0.08,
            "indices": idxs,
        })
    return {"positions": pos_flat, "normals": norm_flat, "uvs": uv_flat, "batches": batches}


# Material index lookup for Bockenem park textures
PARK_TEX_LIST = [
    ("asphalt", 0.35),          # 0
    ("concrete", 0.35),         # 1
    ("galvanized_steel", 1.2),  # 2
    ("roof_tiles", 0.45),       # 3
    ("wood_cladding", 0.38),    # 4
    ("white_plaster", 0.40),    # 5
    ("brick_pavers", 0.65),     # 6
    ("grass", 0.16),            # 7
    ("foliage", 0.45),          # 8
    ("bark", 0.70),             # 9
]


def classify_park_group(gname: str) -> Tuple[int, Tuple[float, float, float], float, float]:
    """Return (tex_index_or_-1, tint_rgb, spec_strength, uv_scale) for a Bockenem mesh group."""
    gl = gname.lower()
    if "asphalt" in gl:
        return (0, (1.0, 1.0, 1.0), 0.10, 0.35)
    if "metal" in gl or "railing" in gl or "flatbar" in gl or "fence" in gl:
        return (2, (1.0, 1.0, 1.0), 0.78, 1.2)
    if "grass" in gl:
        return (7, (1.0, 1.0, 1.0), 0.06, 0.16)
    if "canopy" in gl or "hedge" in gl or "ivy" in gl:
        return (8, (1.0, 1.0, 1.0), 0.08, 0.45)
    if "trunk" in gl:
        return (9, (1.0, 1.0, 1.0), 0.08, 0.70)
    if "roof" in gl:
        return (3, (1.0, 1.0, 1.0), 0.16, 0.45)
    if "white_base" in gl:
        return (5, (1.0, 1.0, 1.0), 0.10, 0.40)
    if "brick_border" in gl:
        return (6, (1.0, 1.0, 1.0), 0.12, 0.65)
    if "konfetti_walls" in gl or "north_annex_walls" in gl:
        return (4, (1.0, 1.0, 1.0), 0.14, 0.38)
    if "window_frame" in gl:
        return (-1, (0.22, 0.41, 0.24), 0.25, 1.0)
    if "window_glass" in gl:
        return (-1, (0.14, 0.20, 0.26), 0.85, 1.0)
    if "wheelie_bin_rubber" in gl:
        return (-1, (0.11, 0.12, 0.13), 0.18, 1.0)
    if "wheelie_bin" in gl:
        return (-1, (0.16, 0.35, 0.19), 0.42, 1.0)
    # Default: Populär precast concrete
    return (1, (1.0, 1.0, 1.0), 0.24, 0.35)


def pack_mesh_for_viewer(
    mesh: MeshBuilder,
    use_park_materials: bool = False,
    scenery_prefix: str = "scenery_",
    quantize: int = 4,
    flip_z: bool = False,
) -> Dict[str, Any]:
    """Serialize a MeshBuilder into compact JSON arrays grouped by material/scenery."""
    pos_flat: List[float] = []
    norm_flat: List[float] = []
    uv_flat: List[float] = []
    z_sign = -1.0 if flip_z else 1.0

    for x, y, z in mesh.positions:
        pos_flat.extend([round(x, quantize), round(y, quantize), round(z * z_sign, quantize)])
    for nx, ny, nz in mesh.normals:
        norm_flat.extend([round(nx, 3), round(ny, 3), round(nz * z_sign, 3)])
    for u, v in mesh.uvs:
        uv_flat.extend([round(u, 4), round(1.0 - v, 4)])

    def maybe_flip_indices(idxs: List[int]) -> List[int]:
        if not flip_z:
            return list(idxs)
        out: List[int] = []
        for i in range(0, len(idxs), 3):
            out.extend([idxs[i], idxs[i + 2], idxs[i + 1]])
        return out

    batches: List[Dict[str, Any]] = []
    if use_park_materials and mesh.groups:
        # Group indices by (is_scenery, tex_idx, r, g, b, spec, uv_scale)
        buckets: Dict[Tuple[bool, int, float, float, float, float, float], List[int]] = {}
        for gname, start, count in mesh.groups:
            gl = gname.lower()
            # Skip procedural placeholder trees & east ivy when real Sketchfab CC-BY foliage is instanced
            if "_spruce_" in gl or "_poplar_" in gl or "east_ivy" in gl:
                continue
            tex_idx, (r, g, b), spec, uv_scale = classify_park_group(gname)
            is_scenery = gl.startswith(scenery_prefix)
            key = (is_scenery, tex_idx, round(r, 3), round(g, 3), round(b, 3), spec, uv_scale)
            buckets.setdefault(key, []).extend(mesh.indices[start : start + count])

        for (is_scenery, tex_idx, r, g, b, spec, uv_scale), idxs in buckets.items():
            batches.append({
                "scenery": is_scenery,
                "texIdx": tex_idx,
                "triplanar": True,
                "uvScale": uv_scale,
                "color": [r, g, b],
                "spec": spec,
                "indices": maybe_flip_indices(idxs),
            })
    else:
        batches.append({
            "scenery": False,
            "texIdx": 0,
            "triplanar": False,
            "uvScale": 1.0,
            "color": [1.0, 1.0, 1.0],
            "spec": 0.28,
            "indices": maybe_flip_indices(mesh.indices),
        })

    return {
        "positions": pos_flat,
        "normals": norm_flat,
        "uvs": uv_flat,
        "batches": batches,
    }


HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<title>BMX Streets Mods — Interactive 3D PBR + Skybox + Shadow Viewer</title>
<style>
  :root {
    --bg: #0f131a;
    --panel: rgba(14, 19, 27, 0.84);
    --border: rgba(255, 255, 255, 0.13);
    --accent: #f5b935;
    --accent-dim: rgba(245, 185, 53, 0.18);
    --text: #eef2f7;
    --muted: #9aa7b8;
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden;
    background: var(--bg); color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    touch-action: none; user-select: none;
  }
  #glCanvas { display: block; width: 100%; height: 100%; cursor: grab; }
  #glCanvas:active { cursor: grabbing; }

  .top-bar {
    position: fixed; top: 10px; left: 10px; right: 10px;
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    z-index: 10; pointer-events: none;
  }
  .pill-group {
    display: flex; flex-wrap: nowrap; overflow-x: auto; gap: 6px;
    background: var(--panel); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
    border: 1px solid var(--border); border-radius: 14px; padding: 6px;
    pointer-events: auto; max-width: 100%; scrollbar-width: none;
  }
  .pill-group::-webkit-scrollbar { display: none; }
  .btn {
    border: 1px solid transparent; background: transparent; color: var(--muted);
    padding: 6px 11px; border-radius: 9px; font-size: 12.5px; font-weight: 600;
    cursor: pointer; white-space: nowrap; transition: all 0.15s ease;
  }
  .btn:hover { color: var(--text); background: rgba(255,255,255,0.06); }
  .btn.active { color: #111; background: var(--accent); border-color: var(--accent); }
  .btn.toggle-on { color: var(--accent); background: var(--accent-dim); border-color: rgba(245, 185, 53, 0.45); }

  .info-badge {
    position: fixed; top: 62px; left: 12px; z-index: 9;
    background: var(--panel); backdrop-filter: blur(8px);
    border: 1px solid var(--border); border-radius: 12px;
    padding: 8px 12px; font-size: 12px; line-height: 1.42;
    max-width: min(390px, calc(100vw - 24px)); pointer-events: none;
  }
  .info-badge strong { color: var(--accent); font-size: 13px; display: block; margin-bottom: 2px; }
  .info-badge span { color: var(--muted); }

  .bottom-bar {
    position: fixed; bottom: 10px; left: 10px; right: 10px;
    display: flex; flex-direction: column; align-items: center; gap: 6px;
    z-index: 10; pointer-events: none;
  }
  .controls-row {
    display: flex; flex-wrap: wrap; justify-content: center; gap: 5px;
    background: var(--panel); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
    border: 1px solid var(--border); border-radius: 14px; padding: 6px;
    pointer-events: auto; max-width: 100%;
  }
  .hint {
    font-size: 11px; color: rgba(235,242,250,0.75);
    background: rgba(12,16,22,0.70); padding: 4px 10px; border-radius: 999px;
    border: 1px solid rgba(255,255,255,0.08);
  }
</style>
</head>
<body>
<canvas id="glCanvas"></canvas>

<div class="top-bar"><div class="pill-group" id="modelTabs"></div></div>
<div class="info-badge" id="infoBadge">
  <strong id="infoTitle">Skatepark Bockenem</strong>
  <span id="infoDesc">Loading 3D scene...</span>
</div>
<div class="bottom-bar">
  <div class="controls-row" id="contextControls"></div>
  <div class="hint">Drag: Orbit &bull; Pinch / Scroll: Zoom &bull; 2-Finger / Right-Drag: Pan &bull; Double-Tap / R: Reset</div>
</div>

<script>
const MODELS = __MODELS_JSON__;
const SKYBOX_URI = __SKYBOX_URI__;

// === Minimal Mat4 & Vec3 Math ===
function v3Sub(a, b) { return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; }
function v3Add(a, b) { return [a[0]+b[0], a[1]+b[1], a[2]+b[2]]; }
function v3Scale(a, s) { return [a[0]*s, a[1]*s, a[2]*s]; }
function v3Dot(a, b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
function v3Cross(a, b) { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; }
function v3Norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0]/l, a[1]/l, a[2]/l]; }

function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad / 2), nf = 1 / (near - far);
  return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
}
function mat4Ortho(l, r, b, t, n, f) {
  const lr = 1/(l-r), bt = 1/(b-t), nf = 1/(n-f);
  return new Float32Array([-2*lr,0,0,0, 0,-2*bt,0,0, 0,0,2*nf,0, (l+r)*lr,(t+b)*bt,(f+n)*nf,1]);
}
function mat4LookAt(eye, target, up) {
  const z = v3Norm(v3Sub(eye, target));
  const x = v3Norm(v3Cross(up, z));
  const y = v3Cross(z, x);
  return new Float32Array([
    x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0,
    -v3Dot(x,eye),-v3Dot(y,eye),-v3Dot(z,eye),1
  ]);
}
function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      out[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
  return out;
}

function mat4TRS(tx, ty, tz, rotYDeg, s) {
  const rad = rotYDeg * Math.PI / 180;
  const c = Math.cos(rad) * s, sn = Math.sin(rad) * s;
  return new Float32Array([
    c, 0, -sn, 0,
    0, s, 0, 0,
    sn, 0, c, 0,
    tx, ty, tz, 1
  ]);
}
const MAT4_ID = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
// === WebGL Setup ===
const canvas = document.getElementById("glCanvas");
const gl = canvas.getContext("webgl", { antialias: true, alpha: false });
if (!gl) { document.getElementById("infoDesc").textContent = "WebGL unavailable."; throw new Error("No WebGL"); }
const uintExt = gl.getExtension("OES_element_index_uint");

function compileProg(vs, fs) {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(p, sh);
  }
  gl.linkProgram(p);
  return p;
}

// 1. Depth Shadow Map Shader (supports instanced uModel + alpha cutout for real tree foliage shadows!)
const shadowProg = compileProg(`
attribute vec3 aPos;
attribute vec2 aUv;
uniform mat4 uLightMVP;
uniform mat4 uModel;
varying float vDepth;
varying vec2 vUv;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vec4 p = uLightMVP * wp;
  vDepth = p.z * 0.5 + 0.5;
  vUv = aUv;
  gl_Position = p;
}
`, `
precision highp float;
varying float vDepth;
varying vec2 vUv;
uniform float uAlphaCutout;
uniform sampler2D uTex;
vec4 packDepth(float d) {
  vec4 bitShift = vec4(16777216.0, 65536.0, 256.0, 1.0);
  vec4 bitMask = vec4(0.0, 1.0/256.0, 1.0/256.0, 1.0/256.0);
  vec4 res = fract(d * bitShift);
  res -= res.xxyz * bitMask;
  return res;
}
void main() {
  if (uAlphaCutout > 0.5 && texture2D(uTex, vUv).a < 0.42) discard;
  gl_FragColor = packDepth(clamp(vDepth, 0.0, 1.0));
}
`);

// 2. 360 Equirectangular Skybox Dome Shader
const skyProg = compileProg(`
attribute vec3 aPos;
uniform mat4 uViewProjNoTrans;
varying vec3 vDir;
void main() {
  vDir = aPos;
  vec4 p = uViewProjNoTrans * vec4(aPos, 1.0);
  gl_Position = p.xyww;
}
`, `
precision mediump float;
varying vec3 vDir;
uniform sampler2D uSkyTex;
void main() {
  vec3 d = normalize(vDir);
  float u = atan(d.z, d.x) / 6.2831853 + 0.5;
  float v = 0.5 - asin(clamp(d.y, -1.0, 1.0)) / 3.1415926;
  gl_FragColor = texture2D(uSkyTex, vec2(u, v));
}
`);

// 3. Main PBR + Triplanar + Alpha-Cutout Foliage + Soft PCF Shadow + Baked GI Bounce + ACES Filmic Shader
const mainProg = compileProg(`
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec2 aUv;
uniform mat4 uVP;
uniform mat4 uModel;
uniform mat4 uLightMVP;
varying vec3 vWorldPos;
varying vec3 vNorm;
varying vec2 vUv;
varying vec4 vShadowCoord;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNorm = mat3(uModel) * aNorm;
  vUv = aUv;
  vShadowCoord = uLightMVP * wp;
  gl_Position = uVP * wp;
}
`, `
precision highp float;
varying vec3 vWorldPos;
varying vec3 vNorm;
varying vec2 vUv;
varying vec4 vShadowCoord;

uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uBaseColor;
uniform float uSpecStrength;
uniform float uUseTex;
uniform float uAlphaCutout;
uniform float uTriplanar;
uniform float uUvScale;
uniform float uFlatMode;
uniform float uUseShadows;
uniform sampler2D uTex;
uniform sampler2D uShadowMap;
uniform vec3 uFogColor;
uniform float uFogStart;
uniform float uFogEnd;

float unpackDepth(vec4 rgba) {
  return dot(rgba, vec4(1.0/16777216.0, 1.0/65536.0, 1.0/256.0, 1.0));
}

float calcShadow(vec4 sc, float ndotl) {
  vec3 p = sc.xyz / sc.w * 0.5 + 0.5;
  if (p.x < 0.01 || p.x > 0.99 || p.y < 0.01 || p.y > 0.99 || p.z > 0.99) return 1.0;
  float bias = max(0.0042 * (1.0 - ndotl), 0.0018);
  float texel = 1.0 / 1024.0;
  float lit = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      float d = unpackDepth(texture2D(uShadowMap, p.xy + vec2(float(x), float(y)) * texel * 1.4));
      lit += (p.z - bias <= d) ? 1.0 : 0.0;
    }
  }
  return lit / 9.0;
}

vec3 sampleTriplanar(sampler2D t, vec3 wp, vec3 n, float sc) {
  vec3 w = abs(n);
  w = pow(w, vec3(4.0));
  w /= max(w.x + w.y + w.z, 0.001);
  vec3 cx = texture2D(t, wp.zy * sc).rgb;
  vec3 cy = texture2D(t, wp.xz * sc).rgb;
  vec3 cz = texture2D(t, wp.xy * sc).rgb;
  return cx * w.x + cy * w.y + cz * w.z;
}

vec3 acesToneMap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorldPos);
  if (dot(N, V) < 0.0) N = -N;

  vec3 texCol = vec3(1.0);
  if (uUseTex > 0.5) {
    if (uTriplanar > 0.5) {
      texCol = sampleTriplanar(uTex, vWorldPos, N, uUvScale);
    } else {
      vec4 s = texture2D(uTex, vUv);
      if (uAlphaCutout > 0.5 && s.a < 0.42) discard;
      texCol = s.rgb;
    }
  }
  vec3 albedo = pow(texCol * uBaseColor, vec3(2.2)); // linearize sRGB

  if (uFlatMode > 0.5) {
    gl_FragColor = vec4(uBaseColor, 1.0);
    return;
  }

  vec3 L = normalize(uSunDir);
  float ndotl = max(dot(N, L), 0.0);
  float shadow = (uUseShadows > 0.5) ? calcShadow(vShadowCoord, ndotl) : 1.0;

  // Subtle baked contact AO near the asphalt plane (y = 0) on vertical obstacle bases
  float groundProximity = smoothstep(0.0, 0.32, abs(vWorldPos.y));
  float contactAO = mix(0.74, 1.0, max(groundProximity, max(0.0, N.y)));

  // Blinn-Phong metallic/concrete specular highlight
  vec3 H = normalize(L + V);
  float specPow = mix(24.0, 72.0, uSpecStrength);
  float spec = pow(max(dot(N, H), 0.0), specPow) * uSpecStrength * shadow * 0.85;

  // Baked Indirect Hemisphere Sky + Warm Concrete Ground Bounce GI
  float hemi = N.y * 0.5 + 0.5;
  vec3 skyGI = vec3(0.30, 0.44, 0.68);
  vec3 groundGI = vec3(0.26, 0.24, 0.21);
  vec3 indirect = mix(groundGI, skyGI, hemi) * contactAO * 0.92;

  // Warm afternoon sunlight (direct)
  vec3 sunCol = vec3(1.48, 1.38, 1.22);
  vec3 direct = sunCol * ndotl * shadow;

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0) * uSpecStrength * 0.28;
  vec3 hdr = albedo * (indirect + direct) + vec3(spec) + skyGI * fresnel;
  vec3 mapped = pow(acesToneMap(hdr), vec3(1.0 / 2.2));

  float dist = length(uCamPos - vWorldPos);
  float fog = clamp((dist - uFogStart) / max(0.001, (uFogEnd - uFogStart)), 0.0, 0.42);
  gl_FragColor = vec4(mix(mapped, uFogColor, fog), 1.0);
}
`);

// === Shadow Map Framebuffer (1024x1024) ===
const SHADOW_SIZE = 1024;
const shadowTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, shadowTex);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SHADOW_SIZE, SHADOW_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

const shadowFbo = gl.createFramebuffer();
gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shadowTex, 0);
const shadowRb = gl.createRenderbuffer();
gl.bindRenderbuffer(gl.RENDERBUFFER, shadowRb);
gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SHADOW_SIZE, SHADOW_SIZE);
gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, shadowRb);
gl.bindFramebuffer(gl.FRAMEBUFFER, null);

// === Skybox Cube Mesh ===
const skyVerts = new Float32Array([
  -1,-1,-1,  1,-1,-1,  1, 1,-1, -1, 1,-1,
  -1,-1, 1,  1,-1, 1,  1, 1, 1, -1, 1, 1
]);
const skyIdx = new Uint16Array([
  0,1,2, 0,2,3,  4,6,5, 4,7,6,
  0,4,5, 0,5,1,  3,2,6, 3,6,7,
  0,3,7, 0,7,4,  1,5,6, 1,6,2
]);
const skyVbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, skyVbo); gl.bufferData(gl.ARRAY_BUFFER, skyVerts, gl.STATIC_DRAW);
const skyIbo = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, skyIbo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, skyIdx, gl.STATIC_DRAW);

function createTextureFromDataURI(uri, clamp) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([140, 145, 150, 255]));
  const img = new Image();
  img.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, clamp ? gl.CLAMP_TO_EDGE : gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, clamp ? gl.CLAMP_TO_EDGE : gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, clamp ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (!clamp) gl.generateMipmap(gl.TEXTURE_2D);
    shadowDirty = true;
  };
  img.src = uri;
  return tex;
}

const skyboxTex = createTextureFromDataURI(SKYBOX_URI, true);

// === State ===
let currentModelId = "bockenem";
let showScenery = true;
let showSplines = false; // Default OFF for clean realistic lighting preview; 1-tap toggle ON!
let showShadows = true;
let wireframeMode = false;
let autoSpin = false;
let activeVariant = 0;
let shadowDirty = true;

const SUN_DIR = v3Norm([-0.52, 0.58, -0.63]); // Matches skybox sun in right-handed viewer coords
const LIGHT_MVP = mat4Mul(
  mat4Ortho(-26, 26, -24, 24, 2.0, 90.0),
  mat4LookAt(v3Scale(SUN_DIR, 42.0), [0, 1, 0], [0, 1, 0])
);

const cam = { target: [0, 1, 0], yaw: -0.44, pitch: 0.08, dist: 23.5, minDist: 0.15, maxDist: 80 };
const gpuCache = {};

function uploadMeshData(meshObj, idxType) {
  const posBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, posBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(meshObj.positions), gl.STATIC_DRAW);
  const normBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, normBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(meshObj.normals), gl.STATIC_DRAW);
  const uvBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(meshObj.uvs), gl.STATIC_DRAW);
  const batches = meshObj.batches.map(b => {
    const ibo = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, uintExt ? new Uint32Array(b.indices) : new Uint16Array(b.indices), gl.STATIC_DRAW);
    const wire = [];
    for (let i = 0; i < b.indices.length; i += 3) wire.push(b.indices[i], b.indices[i+1], b.indices[i+1], b.indices[i+2], b.indices[i+2], b.indices[i]);
    const wbo = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, uintExt ? new Uint32Array(wire) : new Uint16Array(wire), gl.STATIC_DRAW);
    return { ...b, ibo, count: b.indices.length, wbo, wcount: wire.length };
  });
  return { posBuf, normBuf, uvBuf, batches };
}

function getGpuModel(id) {
  if (gpuCache[id]) return gpuCache[id];
  const m = MODELS[id];
  const idxType = uintExt ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
  const base = uploadMeshData(m.mesh, idxType);

  let splineBuf = null, splineCount = 0;
  if (m.splines && m.splines.length) {
    const pts = [];
    for (const sp of m.splines) {
      pts.push(sp.p0[0], sp.p0[1] + 0.035, sp.p0[2], sp.p1[0], sp.p1[1] + 0.035, sp.p1[2]);
    }
    splineBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, splineBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.STATIC_DRAW);
    splineCount = pts.length / 3;
  }

  const textures = (m.textures || []).map(t => ({ label: t.label, tex: createTextureFromDataURI(t.dataUri, false) }));
  const instanced = (m.instanced || []).map(grp => ({
    mesh: uploadMeshData(grp.mesh, idxType),
    matrices: grp.instances.map(it => mat4TRS(it.x, it.y, it.z, it.rotY, it.scale))
  }));

  gpuCache[id] = { ...base, idxType, splineBuf, splineCount, textures, instanced };
  return gpuCache[id];
}

function renderShadowMap(gpu) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
  gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
  gl.clearColor(1, 1, 1, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.useProgram(shadowProg);
  const sLightMVP = gl.getUniformLocation(shadowProg, "uLightMVP");
  const sModel = gl.getUniformLocation(shadowProg, "uModel");
  const sAlpha = gl.getUniformLocation(shadowProg, "uAlphaCutout");
  const sTex = gl.getUniformLocation(shadowProg, "uTex");
  const aPos = gl.getAttribLocation(shadowProg, "aPos");
  const aUv = gl.getAttribLocation(shadowProg, "aUv");
  gl.uniformMatrix4fv(sLightMVP, false, LIGHT_MVP);
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform1i(sTex, 0);

  function drawShadowMesh(mObj, mat4M) {
    gl.uniformMatrix4fv(sModel, false, mat4M);
    gl.bindBuffer(gl.ARRAY_BUFFER, mObj.posBuf);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, mObj.uvBuf);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);
    for (const b of mObj.batches) {
      if (b.scenery && !showScenery) continue;
      if (b.alphaCutout && b.texIdx >= 0 && b.texIdx < gpu.textures.length) {
        gl.bindTexture(gl.TEXTURE_2D, gpu.textures[b.texIdx].tex);
        gl.uniform1f(sAlpha, 1.0);
      } else {
        gl.uniform1f(sAlpha, 0.0);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.ibo);
      gl.drawElements(gl.TRIANGLES, b.count, gpu.idxType, 0);
    }
  }

  drawShadowMesh(gpu, MAT4_ID);
  if (showScenery && gpu.instanced) {
    for (const grp of gpu.instanced) {
      for (const mtx of grp.matrices) drawShadowMesh(grp.mesh, mtx);
    }
  }

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  shadowDirty = false;
}

function applyPreset(p) { cam.target = [...p.target]; cam.yaw = p.yaw; cam.pitch = p.pitch; cam.dist = p.dist; }

function selectModel(id) {
  currentModelId = id; activeVariant = 0; shadowDirty = true;
  const m = MODELS[id];
  cam.minDist = m.minDist; cam.maxDist = m.maxDist; autoSpin = !!m.defaultSpin;
  applyPreset(m.presets[0]);
  document.getElementById("infoTitle").textContent = m.title;
  document.getElementById("infoDesc").textContent = m.subtitle;
  rebuildUI();
}

function rebuildUI() {
  const tabs = document.getElementById("modelTabs"); tabs.innerHTML = "";
  for (const id of Object.keys(MODELS)) {
    const b = document.createElement("button");
    b.className = "btn" + (id === currentModelId ? " active" : "");
    b.textContent = MODELS[id].tabLabel;
    b.onclick = () => selectModel(id);
    tabs.appendChild(b);
  }
  const ctrl = document.getElementById("contextControls"); ctrl.innerHTML = "";
  const m = MODELS[currentModelId];
  for (const p of m.presets) {
    const b = document.createElement("button"); b.className = "btn"; b.textContent = p.label;
    b.onclick = () => { autoSpin = false; applyPreset(p); rebuildUI(); };
    ctrl.appendChild(b);
  }
  if (currentModelId !== "bockenem" && m.textures && m.textures.length > 1) {
    m.textures.forEach((t, idx) => {
      const b = document.createElement("button");
      b.className = "btn" + (activeVariant === idx ? " toggle-on" : "");
      b.textContent = t.label;
      b.onclick = () => { activeVariant = idx; rebuildUI(); };
      ctrl.appendChild(b);
    });
  }
  if (currentModelId === "bockenem") {
    const shBtn = document.createElement("button");
    shBtn.className = "btn" + (showShadows ? " toggle-on" : "");
    shBtn.textContent = showShadows ? "Shadows & GI: ON" : "Shadows & GI: OFF";
    shBtn.onclick = () => { showShadows = !showShadows; rebuildUI(); };
    ctrl.appendChild(shBtn);

    const scBtn = document.createElement("button");
    scBtn.className = "btn" + (showScenery ? " toggle-on" : "");
    scBtn.textContent = showScenery ? "Scenery: ON" : "Scenery: OFF";
    scBtn.onclick = () => { showScenery = !showScenery; shadowDirty = true; rebuildUI(); };
    ctrl.appendChild(scBtn);

    const spBtn = document.createElement("button");
    spBtn.className = "btn" + (showSplines ? " toggle-on" : "");
    spBtn.textContent = showSplines ? "Grind Splines: ON" : "Grind Splines";
    spBtn.onclick = () => { showSplines = !showSplines; rebuildUI(); };
    ctrl.appendChild(spBtn);
  } else {
    const spinBtn = document.createElement("button");
    spinBtn.className = "btn" + (autoSpin ? " toggle-on" : "");
    spinBtn.textContent = autoSpin ? "Spin: ON" : "Spin: OFF";
    spinBtn.onclick = () => { autoSpin = !autoSpin; rebuildUI(); };
    ctrl.appendChild(spinBtn);
  }
  const wfBtn = document.createElement("button");
  wfBtn.className = "btn" + (wireframeMode ? " toggle-on" : "");
  wfBtn.textContent = wireframeMode ? "Wireframe: ON" : "Wireframe";
  wfBtn.onclick = () => { wireframeMode = !wireframeMode; rebuildUI(); };
  ctrl.appendChild(wfBtn);
}

// === Mouse & Multi-Touch Orbit / Zoom / Pan ===
let isDragging = false, dragMode = "orbit", lastX = 0, lastY = 0;
let activeTouches = new Map(), lastPinchDist = 0, lastTapTime = 0;

function panCamera(dx, dy) {
  const speed = cam.dist * 0.0014;
  const eye = [
    cam.target[0] + cam.dist * Math.cos(cam.pitch) * Math.sin(cam.yaw),
    cam.target[1] + cam.dist * Math.sin(cam.pitch),
    cam.target[2] + cam.dist * Math.cos(cam.pitch) * Math.cos(cam.yaw)
  ];
  const fwd = v3Norm(v3Sub(cam.target, eye));
  const right = v3Norm(v3Cross(fwd, [0, 1, 0]));
  const up = v3Cross(right, fwd);
  cam.target = v3Add(cam.target, v3Scale(right, -dx * speed));
  cam.target = v3Add(cam.target, v3Scale(up, dy * speed));
}

canvas.addEventListener("contextmenu", e => e.preventDefault());
canvas.addEventListener("mousedown", e => { autoSpin = false; isDragging = true; dragMode = (e.button === 2 || e.shiftKey) ? "pan" : "orbit"; lastX = e.clientX; lastY = e.clientY; });
window.addEventListener("mousemove", e => {
  if (!isDragging) return;
  const dx = e.clientX - lastX, dy = e.clientY - lastY; lastX = e.clientX; lastY = e.clientY;
  if (dragMode === "pan") panCamera(dx, dy);
  else { cam.yaw -= dx * 0.0065; cam.pitch = Math.max(-1.42, Math.min(1.52, cam.pitch + dy * 0.0065)); }
});
window.addEventListener("mouseup", () => { isDragging = false; });
canvas.addEventListener("wheel", e => { e.preventDefault(); cam.dist = Math.max(cam.minDist, Math.min(cam.maxDist, cam.dist * Math.exp(e.deltaY * 0.0011))); }, { passive: false });
window.addEventListener("keydown", e => { if (e.key === "r" || e.key === "R") applyPreset(MODELS[currentModelId].presets[0]); });

canvas.addEventListener("touchstart", e => {
  e.preventDefault(); autoSpin = false;
  const now = Date.now();
  if (e.touches.length === 1 && now - lastTapTime < 280) applyPreset(MODELS[currentModelId].presets[0]);
  if (e.touches.length === 1) lastTapTime = now;
  for (const t of e.changedTouches) activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
  if (activeTouches.size === 2) { const pts = Array.from(activeTouches.values()); lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y); }
}, { passive: false });
canvas.addEventListener("touchmove", e => {
  e.preventDefault();
  if (e.touches.length === 1 && activeTouches.size === 1) {
    const t = e.touches[0], prev = activeTouches.get(t.identifier);
    if (prev) { cam.yaw -= (t.clientX - prev.x) * 0.0075; cam.pitch = Math.max(-1.42, Math.min(1.52, cam.pitch + (t.clientY - prev.y) * 0.0075)); prev.x = t.clientX; prev.y = t.clientY; }
  } else if (e.touches.length === 2) {
    const t0 = e.touches[0], t1 = e.touches[1], p0 = activeTouches.get(t0.identifier), p1 = activeTouches.get(t1.identifier);
    if (p0 && p1) {
      panCamera((t0.clientX+t1.clientX - p0.x-p1.x)*0.5, (t0.clientY+t1.clientY - p0.y-p1.y)*0.5);
      const dist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
      if (lastPinchDist > 4 && dist > 4) cam.dist = Math.max(cam.minDist, Math.min(cam.maxDist, cam.dist * (lastPinchDist / dist)));
      lastPinchDist = dist; p0.x = t0.clientX; p0.y = t0.clientY; p1.x = t1.clientX; p1.y = t1.clientY;
    }
  }
}, { passive: false });
canvas.addEventListener("touchend", e => { for (const t of e.changedTouches) activeTouches.delete(t.identifier); lastPinchDist = 0; });
canvas.addEventListener("touchcancel", e => { for (const t of e.changedTouches) activeTouches.delete(t.identifier); lastPinchDist = 0; });

// === Render Loop ===
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.floor(window.innerWidth * dpr), h = Math.floor(window.innerHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}

const mLoc = {
  aPos: gl.getAttribLocation(mainProg, "aPos"),
  aNorm: gl.getAttribLocation(mainProg, "aNorm"),
  aUv: gl.getAttribLocation(mainProg, "aUv"),
  uVP: gl.getUniformLocation(mainProg, "uVP"),
  uModel: gl.getUniformLocation(mainProg, "uModel"),
  uLightMVP: gl.getUniformLocation(mainProg, "uLightMVP"),
  uCamPos: gl.getUniformLocation(mainProg, "uCamPos"),
  uSunDir: gl.getUniformLocation(mainProg, "uSunDir"),
  uBaseColor: gl.getUniformLocation(mainProg, "uBaseColor"),
  uSpecStrength: gl.getUniformLocation(mainProg, "uSpecStrength"),
  uUseTex: gl.getUniformLocation(mainProg, "uUseTex"),
  uAlphaCutout: gl.getUniformLocation(mainProg, "uAlphaCutout"),
  uTriplanar: gl.getUniformLocation(mainProg, "uTriplanar"),
  uUvScale: gl.getUniformLocation(mainProg, "uUvScale"),
  uFlatMode: gl.getUniformLocation(mainProg, "uFlatMode"),
  uUseShadows: gl.getUniformLocation(mainProg, "uUseShadows"),
  uTex: gl.getUniformLocation(mainProg, "uTex"),
  uShadowMap: gl.getUniformLocation(mainProg, "uShadowMap"),
  uFogColor: gl.getUniformLocation(mainProg, "uFogColor"),
  uFogStart: gl.getUniformLocation(mainProg, "uFogStart"),
  uFogEnd: gl.getUniformLocation(mainProg, "uFogEnd"),
};

let lastTime = performance.now();
function render(now) {
  const dt = Math.min(0.05, (now - lastTime) * 0.001); lastTime = now;
  resize();
  if (autoSpin) cam.yaw += dt * 0.45;

  const isPark = currentModelId === "bockenem";
  const gpu = getGpuModel(currentModelId);

  if (isPark && showShadows && shadowDirty) {
    renderShadowMap(gpu);
  }

  gl.viewport(0, 0, canvas.width, canvas.height);
  const bg = isPark ? [0.76, 0.84, 0.91] : [0.09, 0.11, 0.15];
  gl.clearColor(bg[0], bg[1], bg[2], 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);

  const eye = [
    cam.target[0] + cam.dist * Math.cos(cam.pitch) * Math.sin(cam.yaw),
    cam.target[1] + cam.dist * Math.sin(cam.pitch),
    cam.target[2] + cam.dist * Math.cos(cam.pitch) * Math.cos(cam.yaw)
  ];
  const proj = mat4Perspective(48 * Math.PI / 180, canvas.width / Math.max(1, canvas.height), cam.minDist * 0.25, cam.maxDist * 3.5);
  const view = mat4LookAt(eye, cam.target, [0, 1, 0]);
  const mvp = mat4Mul(proj, view);

  // Draw 360 Cloud Skybox Dome for Skatepark Bockenem
  if (isPark) {
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.useProgram(skyProg);
    const viewNoTrans = new Float32Array(view);
    viewNoTrans[12] = 0; viewNoTrans[13] = 0; viewNoTrans[14] = 0;
    gl.uniformMatrix4fv(gl.getUniformLocation(skyProg, "uViewProjNoTrans"), false, mat4Mul(proj, viewNoTrans));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, skyboxTex);
    gl.uniform1i(gl.getUniformLocation(skyProg, "uSkyTex"), 0);
    const sPos = gl.getAttribLocation(skyProg, "aPos");
    gl.bindBuffer(gl.ARRAY_BUFFER, skyVbo);
    gl.enableVertexAttribArray(sPos);
    gl.vertexAttribPointer(sPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, skyIbo);
    gl.drawElements(gl.TRIANGLES, skyIdx.length, gl.UNSIGNED_SHORT, 0);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
  }

  // Draw Main Lit Scene
  gl.useProgram(mainProg);
  gl.uniformMatrix4fv(mLoc.uVP, false, mvp);
  gl.uniformMatrix4fv(mLoc.uLightMVP, false, LIGHT_MVP);
  gl.uniform3fv(mLoc.uCamPos, eye);
  gl.uniform3fv(mLoc.uSunDir, isPark ? SUN_DIR : v3Norm([0.55, 0.72, 0.42]));
  gl.uniform3fv(mLoc.uFogColor, bg);
  gl.uniform1f(mLoc.uFogStart, isPark ? 42.0 : 8.0);
  gl.uniform1f(mLoc.uFogEnd, isPark ? 110.0 : 24.0);
  gl.uniform1f(mLoc.uUseShadows, (isPark && showShadows) ? 1.0 : 0.0);
  gl.uniform1f(mLoc.uFlatMode, 0.0);

  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.uniform1i(mLoc.uShadowMap, 1);

  gl.activeTexture(gl.TEXTURE0);
  gl.uniform1i(mLoc.uTex, 0);

  function drawLitMesh(mObj, mat4M) {
    gl.uniformMatrix4fv(mLoc.uModel, false, mat4M);
    gl.bindBuffer(gl.ARRAY_BUFFER, mObj.posBuf);
    gl.enableVertexAttribArray(mLoc.aPos);
    gl.vertexAttribPointer(mLoc.aPos, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, mObj.normBuf);
    gl.enableVertexAttribArray(mLoc.aNorm);
    gl.vertexAttribPointer(mLoc.aNorm, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, mObj.uvBuf);
    gl.enableVertexAttribArray(mLoc.aUv);
    gl.vertexAttribPointer(mLoc.aUv, 2, gl.FLOAT, false, 0, 0);

    for (const b of mObj.batches) {
      if (b.scenery && !showScenery) continue;
      let useTex = 0.0;
      if (isPark) {
        if (b.texIdx >= 0 && b.texIdx < gpu.textures.length) {
          gl.bindTexture(gl.TEXTURE_2D, gpu.textures[b.texIdx].tex);
          useTex = 1.0;
        }
      } else if (gpu.textures.length > 0) {
        gl.bindTexture(gl.TEXTURE_2D, gpu.textures[activeVariant % gpu.textures.length].tex);
        useTex = 1.0;
      }

      gl.uniform1f(mLoc.uUseTex, useTex);
      gl.uniform1f(mLoc.uAlphaCutout, b.alphaCutout ? 1.0 : 0.0);
      gl.uniform1f(mLoc.uTriplanar, b.triplanar ? 1.0 : 0.0);
      gl.uniform1f(mLoc.uUvScale, b.uvScale || 1.0);
      gl.uniform3fv(mLoc.uBaseColor, b.color);
      gl.uniform1f(mLoc.uSpecStrength, b.spec);

      if (wireframeMode) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.wbo);
        gl.drawElements(gl.LINES, b.wcount, gpu.idxType, 0);
      } else {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.ibo);
        gl.drawElements(gl.TRIANGLES, b.count, gpu.idxType, 0);
      }
    }
  }

  drawLitMesh(gpu, MAT4_ID);
  if (isPark && showScenery && gpu.instanced) {
    for (const grp of gpu.instanced) {
      for (const mtx of grp.matrices) drawLitMesh(grp.mesh, mtx);
    }
  }

  // Optional Grind Splines Overlay
  if (isPark && showSplines && gpu.splineBuf && gpu.splineCount > 0) {
    gl.uniformMatrix4fv(mLoc.uModel, false, MAT4_ID);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.splineBuf);
    gl.vertexAttribPointer(mLoc.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.disableVertexAttribArray(mLoc.aNorm);
    gl.disableVertexAttribArray(mLoc.aUv);
    gl.uniform1f(mLoc.uUseTex, 0.0);
    gl.uniform1f(mLoc.uAlphaCutout, 0.0);
    gl.uniform1f(mLoc.uFlatMode, 1.0);
    gl.uniform3fv(mLoc.uBaseColor, [1.0, 0.72, 0.10]);
    gl.drawArrays(gl.LINES, 0, gpu.splineCount);
  }

  requestAnimationFrame(render);
}

selectModel("bockenem");
requestAnimationFrame(render);
</script>
</body>
</html>
"""


def main() -> None:
    # 1. Skatepark Bockenem (Full with 10 PBR textures + 360 Skybox + Shadow Map)
    park_dir = os.path.join(ROOT_DIR, "mods", "bockenem-skatepark")
    park_tex_dir = os.path.join(park_dir, "output", "textures")
    with open(os.path.join(park_dir, "layout.json"), "r", encoding="utf-8") as f:
        park_layout = json.load(f)
    park_mesh, park_splines_raw = generate_park.build_park_meshes(park_layout, include_scenery=True)
    park_data = pack_mesh_for_viewer(park_mesh, use_park_materials=True, quantize=3, flip_z=True)
    park_splines = [
        {
            "id": sp["id"],
            "type": sp["type"],
            "p0": [sp["p0"][0], sp["p0"][1], -sp["p0"][2]],
            "p1": [sp["p1"][0], sp["p1"][1], -sp["p1"][2]],
        }
        for sp in park_splines_raw
    ]
    park_textures = [
        {"label": name, "dataUri": encode_image_data_uri(os.path.join(park_tex_dir, f"{name}_albedo.png"), max_w=512, quality=80)}
        for name, _ in PARK_TEX_LIST
    ]

    # Load real CC-BY-4.0 Sketchfab Foliage meshes & RGBA alpha-cutout textures for instanced WebGL rendering!
    foliage_dir = os.path.join(park_dir, "output", "foliage")
    park_instanced: List[Dict[str, Any]] = []
    if os.path.exists(os.path.join(foliage_dir, "foliage_placements.json")):
        with open(os.path.join(foliage_dir, "foliage_placements.json"), "r", encoding="utf-8") as f:
            fp = json.load(f)

        # Append Sketchfab foliage textures (indices 10..14)
        idx_spruce_bark = len(park_textures)
        park_textures.append({"label": "spruce_bark", "dataUri": encode_image_data_uri(os.path.join(foliage_dir, "spruce_bark_albedo.png"), max_w=256, quality=80)})
        idx_spruce_branch = len(park_textures)
        park_textures.append({"label": "spruce_branch", "dataUri": encode_image_data_uri(os.path.join(foliage_dir, "spruce_branch_albedo.png"), max_w=512, keep_alpha=True)})

        idx_poplar_bark = len(park_textures)
        park_textures.append({"label": "poplar_bark", "dataUri": encode_image_data_uri(os.path.join(foliage_dir, "poplar_bark_albedo.png"), max_w=256, quality=80)})
        idx_poplar_branch = len(park_textures)
        park_textures.append({"label": "poplar_branch", "dataUri": encode_image_data_uri(os.path.join(foliage_dir, "poplar_branch_albedo.png"), max_w=512, keep_alpha=True)})

        idx_ivy = len(park_textures)
        park_textures.append({"label": "ivy", "dataUri": encode_image_data_uri(os.path.join(foliage_dir, "ivy_albedo.png"), max_w=512, keep_alpha=True)})

        spruce_obj = load_obj_for_viewer(
            os.path.join(foliage_dir, "spruce_tree.obj"),
            {"spruce_bark": (idx_spruce_bark, False), "spruce_branch": (idx_spruce_branch, True)},
            quantize=3,
        )
        poplar_obj = load_obj_for_viewer(
            os.path.join(foliage_dir, "poplar_tree.obj"),
            {"poplar_bark": (idx_poplar_bark, False), "poplar_branch": (idx_poplar_branch, True)},
            quantize=3,
        )
        ivy_obj = load_obj_for_viewer(
            os.path.join(foliage_dir, "ivy_fence.obj"),
            {"ivy_leaves": (idx_ivy, True)},
            quantize=3,
        )

        def map_insts(lst: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
            return [{"x": p["x"], "y": p["y"], "z": -p["z"], "scale": p["height"], "rotY": p["rot_y_deg"]} for p in lst]

        park_instanced.append({"mesh": spruce_obj, "instances": map_insts(fp.get("spruce_trees", []))})
        park_instanced.append({"mesh": poplar_obj, "instances": map_insts(fp.get("poplar_trees", []))})
        park_instanced.append({"mesh": ivy_obj, "instances": map_insts(fp.get("fence_ivy", []))})

    skybox_uri = encode_image_data_uri(os.path.join(park_tex_dir, "bockenem_skybox.png"), max_w=1024, max_h=512, quality=85)

    # 2. KHE MAC2+ Tire
    tire_dir = os.path.join(ROOT_DIR, "mods", "khe-mac2-tires")
    tire_mesh = generate_tire.build_tire_mesh()
    tire_data = pack_mesh_for_viewer(tire_mesh, quantize=4)

    # 3. Odyssey Aitken Pivotal Seat
    seat_dir = os.path.join(ROOT_DIR, "mods", "odyssey-aitken-seat")
    seat_mesh = generate_seat.build_seat_mesh()
    seat_data = pack_mesh_for_viewer(seat_mesh, quantize=4)

    # 4. SkaterXL 8.25" Skateboard
    board_dir = os.path.join(ROOT_DIR, "mods", "skaterxl-skateboard")
    board_mesh = generate_skateboard.build_skateboard_mesh()
    board_data = pack_mesh_for_viewer(board_mesh, quantize=4)

    models_payload = {
        "bockenem": {
            "tabLabel": "Bockenem Park",
            "title": "Skatepark Bockenem — PBR + 360 Skybox + Shadows/GI",
            "subtitle": "10 PBR materials, 360 cloud skybox & soft sun shadows + contact AO (Unity HDRP Mixed GI preview)",
            "mesh": park_data,
            "instanced": park_instanced,
            "splines": park_splines,
            "textures": park_textures,
            "minDist": 4.0,
            "maxDist": 65.0,
            "defaultSpin": False,
            "presets": [
                {"label": "Wide SW (ref07)", "target": [-0.2, 1.4, -3.5], "yaw": -0.50, "pitch": 0.14, "dist": 17.5},
                {"label": "From Roll-in (ref08)", "target": [2.8, 0.7, 2.0], "yaw": 3.14, "pitch": 0.14, "dist": 13.0},
                {"label": "Biomuelltonne & Zaun", "target": [6.5, 0.65, 1.6], "yaw": -0.65, "pitch": 0.22, "dist": 4.2},
                {"label": "Isometric", "target": [-1.8, 0.8, 0.0], "yaw": -0.68, "pitch": 0.56, "dist": 35.0},
                {"label": "Top-Down", "target": [-1.8, 0.0, -0.5], "yaw": 0.0, "pitch": 1.50, "dist": 40.0},
            ],
        },
        "tire": {
            "tabLabel": "KHE MAC2+ Tire",
            "title": "KHE MAC2+ BMX Tire (20\" × 2.30\")",
            "subtitle": "ETRTO 55-406 folding micro-tread park tire • Switch Blackwall / Tanwall below",
            "mesh": tire_data,
            "splines": [],
            "textures": [
                {"label": "Blackwall", "dataUri": encode_image_data_uri(os.path.join(tire_dir, "output", "khe_mac2_albedo_blackwall.png"), max_w=1024, quality=88)},
                {"label": "Tanwall", "dataUri": encode_image_data_uri(os.path.join(tire_dir, "output", "khe_mac2_albedo_tanwall.png"), max_w=1024, quality=88)},
            ],
            "minDist": 0.30,
            "maxDist": 2.2,
            "defaultSpin": True,
            "presets": [
                {"label": "3/4 View", "target": [0.0, 0.0, 0.0], "yaw": 0.95, "pitch": 0.28, "dist": 0.78},
                {"label": "Sidewall", "target": [0.0, 0.0, 0.0], "yaw": 1.57, "pitch": 0.02, "dist": 0.72},
                {"label": "Tread", "target": [0.0, 0.0, 0.0], "yaw": 0.0, "pitch": 0.20, "dist": 0.72},
            ],
        },
        "seat": {
            "tabLabel": "Odyssey Aitken Seat",
            "title": "Odyssey Aitken Pivotal BMX Seat",
            "subtitle": "238 × 128 mm mid-padded quilted diamond cover + Pivotal mount boss",
            "mesh": seat_data,
            "splines": [],
            "textures": [
                {"label": "Classic Black", "dataUri": encode_image_data_uri(os.path.join(seat_dir, "output", "aitken_albedo_black.png"), max_w=512, quality=86)},
                {"label": "Vintage Brown", "dataUri": encode_image_data_uri(os.path.join(seat_dir, "output", "aitken_albedo_brown.png"), max_w=512, quality=86)},
            ],
            "minDist": 0.16,
            "maxDist": 1.2,
            "defaultSpin": True,
            "presets": [
                {"label": "3/4 Top", "target": [0.0, 0.02, 0.0], "yaw": 0.75, "pitch": 0.55, "dist": 0.38},
                {"label": "Top Quilt", "target": [0.0, 0.02, 0.0], "yaw": 0.0, "pitch": 1.48, "dist": 0.36},
                {"label": "Side Profile", "target": [0.0, 0.02, 0.0], "yaw": 1.57, "pitch": 0.08, "dist": 0.38},
            ],
        },
        "skateboard": {
            "tabLabel": "Skateboard 8.25\"",
            "title": "SkaterXL Mod — 8.25\" Popsicle Skateboard",
            "subtitle": "Concave 7-ply maple deck, griptape, trucks & 54mm wheels (MelonLoader IL2CPP mod)",
            "mesh": board_data,
            "splines": [],
            "textures": [
                {"label": "Grip & Deck", "dataUri": encode_image_data_uri(os.path.join(board_dir, "output", "deck_albedo.png"), max_w=512, quality=86)},
            ],
            "minDist": 0.35,
            "maxDist": 3.0,
            "defaultSpin": True,
            "presets": [
                {"label": "3/4 View", "target": [0.0, 0.0, 0.0], "yaw": 0.85, "pitch": 0.42, "dist": 1.05},
                {"label": "Bottom Graphic", "target": [0.0, -0.02, 0.0], "yaw": 0.70, "pitch": -0.75, "dist": 1.05},
                {"label": "Top Grip", "target": [0.0, 0.02, 0.0], "yaw": 0.0, "pitch": 1.48, "dist": 1.15},
            ],
        },
    }

    html_out = HTML_TEMPLATE.replace("__MODELS_JSON__", json.dumps(models_payload, separators=(",", ":")))
    html_out = html_out.replace("__SKYBOX_URI__", json.dumps(skybox_uri))

    viewer_dir = os.path.join(ROOT_DIR, "viewer")
    os.makedirs(viewer_dir, exist_ok=True)
    viewer_path = os.path.join(viewer_dir, "index.html")
    with open(viewer_path, "w", encoding="utf-8") as f:
        f.write(html_out)

    size_kb = os.path.getsize(viewer_path) / 1024.0
    print(f"[Viewer] Built PBR+Skybox+Shadow mobile+PC 3D viewer ({size_kb:.1f} KB) -> {viewer_path}")


if __name__ == "__main__":
    main()
