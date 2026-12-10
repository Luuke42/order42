import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ShipVariant } from '../vehicles/ship';
import type { BuiltShipMesh, FoilPivot } from './shipMeshes';

export type FotgModelKey =
  | 'starfighter'
  | 'awing'
  | 'ywing'
  | 'arc170'
  | 'tie_interceptor'
  | 'tie_bomber'
  | 'isd'
  | 'homeone'
  | 'cr90'
  | 'atat';

const MODEL_FILES: Record<FotgModelKey, string> = {
  starfighter: 'x-wing.glb',
  awing: 'a-wing.glb',
  ywing: 'y-wing.glb',
  arc170: 'arc170.glb',
  tie_interceptor: 'tie-interceptor.glb',
  tie_bomber: 'tie-bomber.glb',
  isd: 'isd.glb',
  homeone: 'homeone.glb',
  cr90: 'cr90.glb',
  atat: 'atat.glb',
};

const cache: Partial<Record<FotgModelKey, THREE.Group>> = {};
let coruscantTex: THREE.Texture | null = null;
let loaded = false;

let _flareTex: THREE.CanvasTexture | null = null;
function getEngineFlareTex(): THREE.CanvasTexture {
  if (_flareTex) return _flareTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(255,235,245,0.92)');
  g.addColorStop(0.55, 'rgba(130,210,255,0.34)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  _flareTex = t;
  return t;
}

export function isFotgLoaded(): boolean {
  return loaded;
}

export function getCoruscantSkyboxTexture(): THREE.Texture | null {
  return coruscantTex;
}

/** Preload all Fate of the Galaxy PBR GLB models & Coruscant skybox texture in parallel. */
export async function loadFotgAssets(baseUrl: string, onProgress?: (ratio: number) => void): Promise<void> {
  const loader = new GLTFLoader();
  const texLoader = new THREE.TextureLoader();
  const keys = Object.keys(MODEL_FILES) as FotgModelKey[];
  const total = keys.length + 1;
  let done = 0;
  const bump = () => {
    done++;
    onProgress?.(done / total);
  };

  const tasks: Promise<void>[] = keys.map(async (key) => {
    try {
      const gltf = await loader.loadAsync(`${baseUrl}${MODEL_FILES[key]}`);
      const root = gltf.scene;
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.castShadow = true;
          m.receiveShadow = true;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              const sm = mat as THREE.MeshStandardMaterial;
              sm.envMapIntensity = key === 'isd' || key === 'homeone' ? 1.15 : 1.5;
              if (sm.emissiveMap) {
                sm.emissive.setHex(0xffffff);
                sm.emissiveIntensity = key === 'isd' || key === 'homeone' ? 2.1 : 1.75;
              }
              sm.needsUpdate = true;
            }
          }
        }
      });
      cache[key] = root;
    } catch (e) {
      console.warn(`FotG model fallback (${key}):`, e);
    } finally {
      bump();
    }
  });

  tasks.push(
    texLoader
      .loadAsync(`${baseUrl}bp_coruscant.webp`)
      .then((t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 4;
        coruscantTex = t;
      })
      .catch((e) => console.warn('FotG Coruscant texture fallback:', e))
      .finally(bump),
  );

  await Promise.all(tasks);
  loaded = true;
}

/** Return a clean clone of a loaded FotG PBR model (shares GPU geometries & textures). */
export function cloneFotgModel(key: FotgModelKey): THREE.Group | null {
  const src = cache[key];
  if (!src) return null;
  return src.clone(true);
}

/**
 * Wrap a Fate of the Galaxy PBR starfighter GLB into the exact BuiltShipMesh contract
 * (including articulated S-foils for X-Wing & ARC-170, glowing engine plumes, and muzzle flashes).
 */
export function buildFotgFighterMesh(variant: ShipVariant): BuiltShipMesh | null {
  const model = cloneFotgModel(variant);
  if (!model) return null;

  const root = new THREE.Group();
  root.add(model);

  const isTie = variant === 'tie_interceptor' || variant === 'tie_bomber';
  const isRebelWarm = variant === 'starfighter' || variant === 'awing' || variant === 'arc170';
  const baseGlowHex = isTie ? 0x62ff96 : variant === 'ywing' ? 0x5ae0ff : 0xff7098;
  const boostGlowHex = isTie ? 0xd8ffe6 : 0xffffff;
  const plumeOuterHex = isTie ? 0x3cff80 : variant === 'ywing' ? 0x3ec8ff : 0xff5a8a;
  const plumeCoreHex = 0xfff4ff;

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: plumeOuterHex,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: plumeCoreHex,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const muzzleFlashes: THREE.Group[] = [];
  const foilPivots: FoilPivot[] = [];

  const flareMat = new THREE.SpriteMaterial({
    map: getEngineFlareTex(),
    color: baseGlowHex,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const makePlume = (parent: THREE.Object3D, x: number, y: number, z: number, r = 0.24, len = 2.6) => {
    const glow = new THREE.Mesh(
      new THREE.SphereGeometry(r * 0.92, 10, 8),
      new THREE.MeshBasicMaterial({ color: baseGlowHex }),
    );
    glow.position.set(x, y, z);
    parent.add(glow);
    engines.push(glow);

    const pGroup = new THREE.Group();
    pGroup.position.set(x, y, z - 0.15);
    const outer = new THREE.Mesh(
      new THREE.ConeGeometry(r * 1.15, len, 10, 1, true).rotateX(-Math.PI / 2),
      plumeOuterMat,
    );
    outer.position.z = -len * 0.5;
    const core = new THREE.Mesh(
      new THREE.ConeGeometry(r * 0.55, len * 0.68, 8, 1, true).rotateX(-Math.PI / 2),
      plumeCoreMat,
    );
    core.position.z = -len * 0.34;
    const sp = new THREE.Sprite(flareMat);
    sp.scale.set(r * 7.5, r * 7.5, 1);
    pGroup.add(outer, core, sp);
    parent.add(pGroup);
    plumes.push(pGroup);
  };

  const laserColor = isTie ? 0x48ff70 : isRebelWarm ? 0xff463c : 0xff7040;
  const flashGeo = new THREE.SphereGeometry(0.36, 8, 6);
  const makeFlash = (parent: THREE.Object3D, x: number, y: number, z: number) => {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    const fl = new THREE.Mesh(
      flashGeo,
      new THREE.MeshBasicMaterial({
        color: laserColor,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    grp.add(fl);
    grp.visible = false;
    parent.add(grp);
    muzzleFlashes.push(grp);
    return grp;
  };

  const wrapWingPivot = (node: THREE.Object3D): THREE.Group => {
    const piv = new THREE.Group();
    piv.position.copy(node.position);
    piv.quaternion.copy(node.quaternion);
    piv.scale.copy(node.scale);
    const parent = node.parent ?? model;
    parent.add(piv);
    node.position.set(0, 0, 0);
    node.quaternion.identity();
    node.scale.set(1, 1, 1);
    piv.add(node);
    return piv;
  };

  let muzzleOffsets: THREE.Vector3[] = [];
  let contrailOffsets: THREE.Vector3[] = [];
  let gearHeight = 1.65;

  if (variant === 'starfighter') {
    gearHeight = 1.75;
    // Wire articulated FotG X-Wing S-foils (`WingTopLeft`, `WingTopRight`, `WingBottomLeft`, `WingBottomRight`)!
    // Note: FSO X-Wing exported with X negated, so Left (+X) & Right (-X)
    const wingSpecs = [
      { name: 'WingTopLeft', side: 1, vert: 1 },
      { name: 'WingBottomRight', side: -1, vert: -1 },
      { name: 'WingTopRight', side: -1, vert: 1 },
      { name: 'WingBottomLeft', side: 1, vert: -1 },
    ];
    for (const ws of wingSpecs) {
      const node = model.getObjectByName(ws.name);
      if (node) {
        const piv = wrapWingPivot(node);
        const tipX = ws.side * 4.85;
        const tipY = ws.vert * 0.42;
        const muzzleObj = new THREE.Object3D();
        muzzleObj.position.set(tipX, tipY, 3.1);
        piv.add(muzzleObj);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(tipX, tipY, -1.6);
        piv.add(contrailObj);
        makeFlash(piv, tipX, tipY, 3.1);
        makePlume(piv, ws.side * 1.25, ws.vert * 0.72, -3.55, 0.28, 3.1);
        // FotG X-wing starts closed (0) -> opens to ~13 deg (0.21 rad) in attack position
        foilPivots.push({
          group: piv,
          closedAngle: 0,
          openAngle: ws.side * ws.vert * 0.21,
          muzzleObj,
          contrailObj,
        });
      }
    }
    muzzleOffsets = [
      new THREE.Vector3(4.85, 1.2, 2.2),
      new THREE.Vector3(-4.85, -1.2, 2.2),
      new THREE.Vector3(-4.85, 1.2, 2.2),
      new THREE.Vector3(4.85, -1.2, 2.2),
    ];
    contrailOffsets = [
      new THREE.Vector3(4.85, 1.1, -2.5),
      new THREE.Vector3(-4.85, 1.1, -2.5),
      new THREE.Vector3(4.85, -1.1, -2.5),
      new THREE.Vector3(-4.85, -1.1, -2.5),
    ];
  } else if (variant === 'arc170') {
    gearHeight = 1.85;
    const wingSpecs = [
      { name: 'WingTopLeft_A', side: 1, vert: 1 },
      { name: 'WingBottomRight_A', side: -1, vert: -1 },
      { name: 'WingTopRight_A', side: -1, vert: 1 },
      { name: 'WingBottomLeft_A', side: 1, vert: -1 },
    ];
    for (const ws of wingSpecs) {
      const node = model.getObjectByName(ws.name);
      if (node) {
        const piv = wrapWingPivot(node);
        const muzzleObj = new THREE.Object3D();
        muzzleObj.position.set(ws.side * 7.8, ws.vert * 0.15, 2.4);
        piv.add(muzzleObj);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(ws.side * 7.8, ws.vert * 0.15, -1.8);
        piv.add(contrailObj);
        makeFlash(piv, ws.side * 7.8, ws.vert * 0.15, 2.4);
        foilPivots.push({
          group: piv,
          closedAngle: 0,
          openAngle: ws.side * ws.vert * 0.24,
          muzzleObj,
          contrailObj,
        });
      }
    }
    makePlume(root, -1.65, 0.05, -4.8, 0.44, 3.8);
    makePlume(root, 1.65, 0.05, -4.8, 0.44, 3.8);
    muzzleOffsets = [new THREE.Vector3(7.6, 0, 2.5), new THREE.Vector3(-7.6, 0, 2.5)];
    contrailOffsets = [new THREE.Vector3(7.6, 0, -2.0), new THREE.Vector3(-7.6, 0, -2.0)];
  } else if (variant === 'awing') {
    gearHeight = 1.45;
    makePlume(root, -0.95, 0.0, -4.1, 0.26, 2.9);
    makePlume(root, 0.95, 0.0, -4.1, 0.26, 2.9);
    muzzleOffsets = [new THREE.Vector3(-2.65, -0.05, 1.4), new THREE.Vector3(2.65, -0.05, 1.4)];
    contrailOffsets = [new THREE.Vector3(-2.7, 0.1, -3.5), new THREE.Vector3(2.7, 0.1, -3.5)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'ywing') {
    gearHeight = 1.65;
    makePlume(root, -2.45, -0.1, -6.2, 0.34, 3.6);
    makePlume(root, 2.45, -0.1, -6.2, 0.34, 3.6);
    muzzleOffsets = [new THREE.Vector3(-0.55, -0.15, 6.2), new THREE.Vector3(0.55, -0.15, 6.2)];
    contrailOffsets = [new THREE.Vector3(-2.45, -0.1, -6.2), new THREE.Vector3(2.45, -0.1, -6.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'tie_interceptor') {
    gearHeight = 2.1;
    makePlume(root, -0.32, 0.0, -1.65, 0.18, 2.1);
    makePlume(root, 0.32, 0.0, -1.65, 0.18, 2.1);
    muzzleOffsets = [
      new THREE.Vector3(-2.45, 1.35, 3.8),
      new THREE.Vector3(2.45, -1.35, 3.8),
      new THREE.Vector3(2.45, 1.35, 3.8),
      new THREE.Vector3(-2.45, -1.35, 3.8),
    ];
    contrailOffsets = [
      new THREE.Vector3(-2.4, 1.35, -2.5),
      new THREE.Vector3(2.4, 1.35, -2.5),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else {
    // tie_bomber
    gearHeight = 2.05;
    makePlume(root, -0.95, 0.0, -2.6, 0.22, 2.4);
    makePlume(root, 0.95, 0.0, -2.6, 0.22, 2.4);
    muzzleOffsets = [new THREE.Vector3(-1.35, -0.25, 3.4), new THREE.Vector3(1.35, -0.25, 3.4)];
    contrailOffsets = [new THREE.Vector3(-3.3, 0, -2.2), new THREE.Vector3(3.3, 0, -2.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  }

  return {
    model: root,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    foilPivots: foilPivots.length ? foilPivots : undefined,
    gearHeight,
    baseGlowHex,
    boostGlowHex,
    plumeOuterHex,
    plumeCoreHex,
  };
}
