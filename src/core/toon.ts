import * as THREE from 'three';

let GRADIENT_3: THREE.DataTexture | null = null;

/**
 * Crisp 3-band cel-shading gradient map inspired by Genndy Tartakovsky's 2003 Clone Wars micro-series:
 * sharp shadow terminator, clean midtone block, bright graphic highlight.
 */
export function toonGradient(): THREE.DataTexture {
  if (GRADIENT_3) return GRADIENT_3;
  // 4 texels: deep shadow -> cool midtone -> base -> highlight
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

export function toonMat(
  color: THREE.ColorRepresentation,
  opts: { emissive?: THREE.ColorRepresentation; emissiveIntensity?: number; side?: THREE.Side; transparent?: boolean; opacity?: number } = {},
): THREE.MeshToonMaterial {
  const params: THREE.MeshToonMaterialParameters = { color, gradientMap: toonGradient() };
  if (opts.emissive !== undefined) params.emissive = new THREE.Color(opts.emissive);
  if (opts.emissiveIntensity !== undefined) params.emissiveIntensity = opts.emissiveIntensity;
  if (opts.side !== undefined) params.side = opts.side;
  if (opts.transparent !== undefined) params.transparent = opts.transparent;
  if (opts.opacity !== undefined) params.opacity = opts.opacity;
  return new THREE.MeshToonMaterial(params);
}

const OUTLINE_MAT = new THREE.MeshBasicMaterial({ color: 0x10131a, side: THREE.BackSide });

/** Subtle inverted-hull dark ink outline for bold graphic silhouettes (2003 Clone Wars style). */
export function addInkOutline(mesh: THREE.Mesh, scale = 1.035): THREE.Mesh {
  const out = new THREE.Mesh(mesh.geometry, OUTLINE_MAT);
  out.scale.setScalar(scale);
  out.castShadow = false;
  out.receiveShadow = false;
  mesh.add(out);
  return out;
}
