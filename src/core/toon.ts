import * as THREE from 'three';

let GRADIENT_3: THREE.DataTexture | null = null;

/** Legacy helper kept for API compatibility. */
export function toonGradient(): THREE.DataTexture {
  if (GRADIENT_3) return GRADIENT_3;
  const data = new Uint8Array([
    108, 108, 118, 255,
    182, 184, 190, 255,
    244, 244, 246, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  GRADIENT_3 = tex;
  return tex;
}

const _probeCol = new THREE.Color();
const _hsl = { h: 0, s: 0, l: 0 };

/**
 * Physically-based Battlefront PBR material factory (replaces legacy 3-band cartoon cel-shading):
 * Automatically calibrates GGX roughness, metalness, and IBL envMapIntensity from material hue/luminance
 * so plastoid armor, brushed durasteel, bronze trim, stone, foliage, and emissive conduits render realistically.
 */
export function toonMat(
  color: THREE.ColorRepresentation,
  opts: {
    emissive?: THREE.ColorRepresentation;
    emissiveIntensity?: number;
    side?: THREE.Side;
    transparent?: boolean;
    opacity?: number;
    roughness?: number;
    metalness?: number;
  } = {},
): THREE.MeshStandardMaterial {
  _probeCol.set(color);
  _probeCol.getHSL(_hsl);

  let roughness = 0.64;
  let metalness = 0.12;
  if (opts.emissive !== undefined && (opts.emissiveIntensity ?? 1) > 0.4) {
    // Glowing holo/plasma conduits & visors
    roughness = 0.20;
    metalness = 0.15;
  } else if (_hsl.s < 0.18 && _hsl.l > 0.80) {
    // Glossy Stormtrooper / Clone plastoid white armor & Rebel helmets
    roughness = 0.28;
    metalness = 0.08;
  } else if (_hsl.s < 0.24 && _hsl.l >= 0.18 && _hsl.l <= 0.72) {
    // Brushed Star Wars durasteel, gunmetal, slate armor plates & blaster receivers
    roughness = 0.40;
    metalness = 0.56;
  } else if (_hsl.s < 0.22 && _hsl.l < 0.18) {
    // Dark charcoal under-suits, rubber seals & obsidian trim
    roughness = 0.52;
    metalness = 0.28;
  } else if (_hsl.h >= 0.07 && _hsl.h <= 0.16 && _hsl.s > 0.38 && _hsl.l > 0.35) {
    // Gold / bronze / brass Star Wars filigree & markings
    roughness = 0.32;
    metalness = 0.68;
  } else if (_hsl.h >= 0.22 && _hsl.h <= 0.44) {
    // Natural foliage, moss, jungle canopy
    roughness = 0.82;
    metalness = 0.02;
  } else {
    // Painted livery stripes, sandstone, bark, cloth robes
    roughness = 0.72;
    metalness = 0.06;
  }

  const params: THREE.MeshStandardMaterialParameters = {
    color,
    roughness: opts.roughness ?? roughness,
    metalness: opts.metalness ?? metalness,
    envMapIntensity: 1.05,
  };
  if (opts.emissive !== undefined) params.emissive = new THREE.Color(opts.emissive);
  if (opts.emissiveIntensity !== undefined) params.emissiveIntensity = opts.emissiveIntensity;
  if (opts.side !== undefined) params.side = opts.side;
  if (opts.transparent !== undefined) params.transparent = opts.transparent;
  if (opts.opacity !== undefined) params.opacity = opts.opacity;
  return new THREE.MeshStandardMaterial(params);
}

/**
 * Legacy cartoon inverted-hull outline hook converted to a zero-overhead no-op:
 * Eliminates ratusan duplicate BackSide black outline draw calls and restores clean photorealistic PBR silhouettes.
 */
export function addInkOutline(mesh: THREE.Mesh, _scale = 1.035): THREE.Mesh {
  return mesh;
}
