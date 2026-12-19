import * as THREE from 'three';

/**
 * Loader for the Speed Dreams Vulture V5.R (Corvette C5.R) binary car mesh from luuke42/omegasim.
 * Model & textures: Free Art License 1.3 (public/assets/v5r/LIZENZ.txt).
 * Coordinate convention: metres; +X left, +Y up, +Z forward (matches Meridian Isle directly!).
 */
interface PartDef {
  name: string;
  rolle: string;
  gruppe: 'auto' | 'rad';
  tex: string;
  ecke0: number;
  ecken: number;
  index0: number;
  indizes: number;
}

interface CarJson {
  name: string;
  ecken: number;
  indizes: number;
  indexAb: number;
  schritt: number;
  teile: PartDef[];
  physik: {
    vorderachse: number;
    hinterachse: number;
    reifen: {
      vorn: { radius: number; breite: number; spur: number; bodenfreiheit: number };
      hinten: { radius: number; breite: number; spur: number; bodenfreiheit: number };
    };
  };
}

interface V5RSource {
  meta: CarJson;
  bodyParts: { geo: THREE.BufferGeometry; rolle: string; tex: string }[];
  wheelParts: { geo: THREE.BufferGeometry; tex: string }[];
  textures: Map<string, THREE.Texture>;
}

let SRC: V5RSource | null = null;

function buildPartGeometry(verts: Float32Array, indices: Uint16Array, part: PartDef): THREE.BufferGeometry {
  const floatsPerVert = 8;
  const count = part.ecken;
  const pos = new Float32Array(count * 3);
  const nrm = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const so = (part.ecke0 + i) * floatsPerVert;
    pos[i * 3] = verts[so];
    pos[i * 3 + 1] = verts[so + 1];
    pos[i * 3 + 2] = verts[so + 2];
    nrm[i * 3] = verts[so + 3];
    nrm[i * 3 + 1] = verts[so + 4];
    nrm[i * 3 + 2] = verts[so + 5];
    uv[i * 2] = verts[so + 6];
    uv[i * 2 + 1] = 1 - verts[so + 7];
  }
  const idx = new Uint16Array(part.indizes);
  for (let i = 0; i < part.indizes; i++) {
    idx[i] = indices[part.index0 + i];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

export async function loadV5RCarAssets(baseUrl = 'assets/v5r/') {
  const [metaRes, binRes] = await Promise.all([
    fetch(`${baseUrl}auto.json`),
    fetch(`${baseUrl}auto.bin`),
  ]);
  if (!metaRes.ok || !binRes.ok) throw new Error('Failed to load Vulture V5.R car assets');
  const meta = (await metaRes.json()) as CarJson;
  const buf = await binRes.arrayBuffer();
  const verts = new Float32Array(buf, 0, meta.indexAb / 4);
  const indices = new Uint16Array(buf, meta.indexAb, meta.indizes);

  const texLoader = new THREE.TextureLoader();
  const uniqueTex = Array.from(new Set(meta.teile.map((t) => t.tex)));
  const textures = new Map<string, THREE.Texture>();
  await Promise.all(
    uniqueTex.map(async (name) => {
      try {
        const tex = await texLoader.loadAsync(`${baseUrl}${name}`);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.flipY = false;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        textures.set(name, tex);
      } catch {
        /* fallback untextured */
      }
    }),
  );

  const bodyParts: V5RSource['bodyParts'] = [];
  const wheelParts: V5RSource['wheelParts'] = [];
  for (const part of meta.teile) {
    const geo = buildPartGeometry(verts, indices, part);
    if (part.gruppe === 'rad') wheelParts.push({ geo, tex: part.tex });
    else bodyParts.push({ geo, rolle: part.rolle, tex: part.tex });
  }
  SRC = { meta, bodyParts, wheelParts, textures };
}

export function hasV5RCarAssets() { return !!SRC; }

export interface V5RInstance {
  bodyGroup: THREE.Group;
  wheels: THREE.Object3D[]; // [FL, FR, RL, RR] pivots; child[0] spins on X
  brakeMat: THREE.MeshStandardMaterial;
}

/**
 * Instantiate the Speed Dreams Vulture V5.R (Corvette C5.R) with working steerable/spinning wheels
 * and reactive brake-light material. Pass `tintHex` to tint the livery (or undefined for original livery).
 */
export function createV5RCarMesh(tintHex?: number, isMobile = false): V5RInstance | null {
  if (!SRC) return null;
  const { meta, bodyParts, wheelParts, textures } = SRC;
  const bodyGroup = new THREE.Group();
  const brakeMat = new THREE.MeshStandardMaterial({
    map: textures.get('rearlights.jpg') ?? null,
    color: 0xff4040,
    emissive: 0xff1616,
    emissiveIntensity: 0.45,
    roughness: 0.25,
  });

  const bodyMatCache = new Map<string, THREE.Material>();
  const getBodyMat = (rolle: string, texName: string): THREE.Material => {
    if (rolle === 'ruecklicht') return brakeMat;
    const key = `${rolle}:${texName}`;
    const hit = bodyMatCache.get(key);
    if (hit) return hit;
    const map = textures.get(texName) ?? null;
    let mat: THREE.Material;
    if (rolle === 'glas' || rolle === 'scheinwerferglas') {
      mat = isMobile
        ? new THREE.MeshStandardMaterial({
            map,
            color: 0x202b38,
            roughness: 0.1,
            metalness: 0.75,
            transparent: true,
            opacity: rolle === 'scheinwerferglas' ? 0.55 : 0.78,
          })
        : new THREE.MeshPhysicalMaterial({
            map,
            color: 0x202b38,
            roughness: 0.05,
            metalness: 0.65,
            clearcoat: 1.0,
            clearcoatRoughness: 0.04,
            envMapIntensity: 1.9,
            transparent: true,
            opacity: rolle === 'scheinwerferglas' ? 0.55 : 0.78,
          });
    } else if (rolle === 'scheinwerfer') {
      mat = new THREE.MeshStandardMaterial({
        map,
        color: 0xfff6dd,
        emissive: 0xffefc2,
        emissiveIntensity: 1.4,
        roughness: 0.2,
      });
    } else {
      const tint = tintHex !== undefined && texName === 'ls1-vulture-v5r.jpg' ? tintHex : 0xffffff;
      const isCarbon = texName === 'carbon.jpg';
      mat = isMobile
        ? new THREE.MeshStandardMaterial({
            map,
            color: tint,
            roughness: isCarbon ? 0.55 : 0.34,
            metalness: isCarbon ? 0.25 : 0.32,
          })
        : new THREE.MeshPhysicalMaterial({
            map,
            color: tint,
            roughness: isCarbon ? 0.44 : 0.22,
            metalness: isCarbon ? 0.32 : 0.38,
            clearcoat: 1.0,
            clearcoatRoughness: isCarbon ? 0.22 : 0.08,
            envMapIntensity: 1.6,
          });
    }
    bodyMatCache.set(key, mat);
    return mat;
  };

  // Lift body slightly by ground clearance so tyres touch y = 0 cleanly
  const rideLift = 0.06;
  for (const p of bodyParts) {
    const m = new THREE.Mesh(p.geo, getBodyMat(p.rolle, p.tex));
    m.position.y = rideLift;
    m.castShadow = true;
    m.receiveShadow = true;
    bodyGroup.add(m);
  }

  // Build 4 wheel pivots at exact axle & track-width coordinates from Speed Dreams physics
  const wheelMatCache = new Map<string, THREE.MeshStandardMaterial>();
  const getWheelMat = (texName: string) => {
    let m = wheelMatCache.get(texName);
    if (!m) {
      const isTyre = texName === 'tyre.jpg';
      m = new THREE.MeshStandardMaterial({
        map: textures.get(texName) ?? null,
        roughness: isTyre ? 0.90 : isMobile ? 0.32 : 0.22,
        metalness: isTyre ? 0.04 : isMobile ? 0.78 : 0.88,
        envMapIntensity: isTyre ? 0.75 : isMobile ? 1.0 : 1.45,
      });
      wheelMatCache.set(texName, m);
    }
    return m;
  };

  const f = meta.physik.reifen.vorn;
  const r = meta.physik.reifen.hinten;
  const specs: { x: number; y: number; z: number; rad: number; w: number; mirror: boolean }[] = [
    { x: f.spur * 0.5, y: f.radius, z: meta.physik.vorderachse, rad: f.radius, w: f.breite, mirror: false },
    { x: -f.spur * 0.5, y: f.radius, z: meta.physik.vorderachse, rad: f.radius, w: f.breite, mirror: true },
    { x: r.spur * 0.5, y: r.radius, z: meta.physik.hinterachse, rad: r.radius, w: r.breite, mirror: false },
    { x: -r.spur * 0.5, y: r.radius, z: meta.physik.hinterachse, rad: r.radius, w: r.breite, mirror: true },
  ];

  const wheels: THREE.Object3D[] = [];
  for (const sp of specs) {
    const pivot = new THREE.Group();
    pivot.position.set(sp.x, sp.y, sp.z);
    const spinGroup = new THREE.Group();
    const inner = new THREE.Group();
    inner.scale.set(sp.w, sp.rad * 2, sp.rad * 2);
    if (sp.mirror) inner.rotation.y = Math.PI;
    for (const wp of wheelParts) {
      const wm = new THREE.Mesh(wp.geo, getWheelMat(wp.tex));
      wm.castShadow = true;
      inner.add(wm);
    }
    spinGroup.add(inner);
    pivot.add(spinGroup);
    wheels.push(pivot);
  }

  return { bodyGroup, wheels, brakeMat };
}
