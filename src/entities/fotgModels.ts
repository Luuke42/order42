import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ShipVariant } from '../vehicles/ship';
import type { BuiltShipMesh, FoilPivot } from './shipMeshes';

export type FotgModelKey =
  | 'starfighter'
  | 'awing'
  | 'ywing'
  | 'uwing'
  | 'bwing'
  | 'ewing'
  | 'yt1300'
  | 'arc170'
  | 'tie_fighter'
  | 'tie_interceptor'
  | 'tie_bomber'
  | 'tie_phantom'
  | 'lambda'
  | 'vwing'
  | 'z95'
  | 'n1'
  | 'delta7'
  | 'eta2_anakin'
  | 'eta2_obiwan'
  | 'vulture'
  | 'firespray'
  | 'isd'
  | 'interdictor'
  | 'homeone'
  | 'mc40'
  | 'cr90'
  | 'gr75'
  | 'atat'
  | 'atst'
  | 'probe'
  | 'venator'
  | 'arquitens'
  | 'nebulonb'
  | 'dreadnaught'
  | 'shield_gate'
  | 'hyperspace_tunnel'
  | 'debris01'
  | 'debris02'
  | 'debris03'
  | 'debris04';

const MODEL_FILES: Record<FotgModelKey, string> = {
  starfighter: 'x-wing.glb',
  awing: 'a-wing.glb',
  ywing: 'y-wing.glb',
  uwing: 'u-wing.glb',
  bwing: 'b-wing.glb',
  ewing: 'e-wing.glb',
  yt1300: 'yt1300.glb',
  arc170: 'arc170.glb',
  tie_fighter: 'tie-fighter.glb',
  tie_interceptor: 'tie-interceptor.glb',
  tie_bomber: 'tie-bomber.glb',
  tie_phantom: 'tie-phantom.glb',
  lambda: 'lambda.glb',
  vwing: 'v-wing.glb',
  z95: 'z-95.glb',
  n1: 'n-1.glb',
  delta7: 'delta7.glb',
  eta2_anakin: 'eta2_anakin.glb',
  eta2_obiwan: 'eta2_obiwan.glb',
  vulture: 'vulture.glb',
  firespray: 'firespray.glb',
  isd: 'isd.glb',
  interdictor: 'interdictor.glb',
  homeone: 'homeone.glb',
  mc40: 'mc40.glb',
  cr90: 'cr90.glb',
  gr75: 'gr75.glb',
  atat: 'atat.glb',
  atst: 'atst.glb',
  probe: 'probe.glb',
  venator: 'venator.glb',
  arquitens: 'arquitens.glb',
  nebulonb: 'nebulon-b.glb',
  dreadnaught: 'dreadnaught.glb',
  shield_gate: 'shield-gate.glb',
  hyperspace_tunnel: 'hyperspace-tunnel.glb',
  debris01: 'debris01.glb',
  debris02: 'debris02.glb',
  debris03: 'debris03.glb',
  debris04: 'debris04.glb',
};

const cache: Partial<Record<FotgModelKey, THREE.Group>> = {};
const cockpitCache: Partial<Record<ShipVariant, THREE.Group>> = {};
const cockpitPending: Partial<Record<ShipVariant, Promise<THREE.Group | null>>> = {};
let fotgBaseUrl = './assets/fotg/';
let coruscantTex: THREE.Texture | null = null;
let loaded = false;

const COCKPIT_FILES: Partial<Record<ShipVariant, string>> = {
  starfighter: 'starfighter.glb',
  awing: 'awing.glb',
  ywing: 'ywing.glb',
  uwing: 'uwing.glb',
  bwing: 'bwing.glb',
  ewing: 'ewing.glb',
  yt1300: 'ywing.glb',
  arc170: 'arc170.glb',
  vwing: 'vwing.glb',
  z95: 'z95.glb',
  n1: 'n1.glb',
  delta7: 'awing.glb',
  eta2_anakin: 'vwing.glb',
  eta2_obiwan: 'vwing.glb',
  tie_fighter: 'tie_interceptor.glb',
  tie_interceptor: 'tie_interceptor.glb',
  tie_bomber: 'tie_bomber.glb',
  tie_phantom: 'tie_phantom.glb',
  lambda: 'lambda.glb',
  firespray: 'firespray.glb',
};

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
  fotgBaseUrl = baseUrl;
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
      const isCap = key === 'isd' || key === 'interdictor' || key === 'homeone' || key === 'mc40' || key === 'venator' || key === 'dreadnaught' || key === 'nebulonb' || key === 'arquitens' || key === 'gr75' || key === 'shield_gate';
      const isTunnel = key === 'hyperspace_tunnel';
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.castShadow = !isTunnel;
          m.receiveShadow = !isTunnel;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              const sm = mat as THREE.MeshStandardMaterial;
              if (isTunnel) {
                sm.transparent = true;
                sm.opacity = 0.82;
                sm.blending = THREE.AdditiveBlending;
                sm.side = THREE.DoubleSide;
                sm.depthWrite = false;
                sm.emissive.setHex(0x68d4ff);
                sm.emissiveIntensity = 1.65;
                if (sm.map) {
                  sm.map.wrapS = THREE.RepeatWrapping;
                  sm.map.wrapT = THREE.RepeatWrapping;
                }
              } else {
                sm.envMapIntensity = isCap ? 1.15 : 1.5;
                if (sm.emissiveMap) {
                  sm.emissive.setHex(0xffffff);
                  sm.emissiveIntensity = isCap ? 2.1 : 1.75;
                }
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

/** Dynamically adjust texture anisotropy across all cached & shared FotG PBR hull/cockpit textures. */
export function applyFotgTextureAnisotropy(aniso: number): void {
  const target = Math.max(1, Math.round(aniso));
  const seen = new Set<THREE.Texture>();
  const touchTex = (t: THREE.Texture | null | undefined) => {
    if (!t || seen.has(t)) return;
    seen.add(t);
    if (t.anisotropy !== target) {
      t.anisotropy = target;
      t.needsUpdate = true;
    }
  };
  touchTex(coruscantTex);
  const scanRoot = (root?: THREE.Object3D | null) => {
    if (!root) return;
    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const sm = mat as THREE.MeshStandardMaterial;
        if (!sm) continue;
        touchTex(sm.map);
        touchTex(sm.normalMap);
        touchTex(sm.roughnessMap);
        touchTex(sm.metalnessMap);
        touchTex(sm.emissiveMap);
        touchTex(sm.bumpMap);
        touchTex(sm.aoMap);
      }
    });
  };
  for (const k of Object.keys(cache) as FotgModelKey[]) scanRoot(cache[k]);
  for (const k of Object.keys(cockpitCache) as ShipVariant[]) scanRoot(cockpitCache[k]);
}

/**
 * Lazily load and clone an authentic Fate of the Galaxy 3D first-person cockpit GLB
 * centered directly on the pilot's EYE point (0, 0, 0). Returns null for droid fighters (Vulture).
 */
export async function loadFotgCockpit(variant: ShipVariant): Promise<THREE.Group | null> {
  const file = COCKPIT_FILES[variant];
  if (!file) return null;
  const existing = cockpitCache[variant];
  if (existing) return existing.clone(true);

  let pending = cockpitPending[variant];
  if (!pending) {
    const loader = new GLTFLoader();
    pending = loader
      .loadAsync(`${fotgBaseUrl}cockpits/${file}`)
      .then((gltf) => {
        const root = gltf.scene;
        root.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            m.castShadow = false;
            m.receiveShadow = false;
            m.frustumCulled = false;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of mats) {
              if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
                const sm = mat as THREE.MeshStandardMaterial;
                sm.envMapIntensity = 1.15;
                if (sm.name.toLowerCase().includes('hud')) {
                  sm.transparent = true;
                  sm.opacity = 0.28;
                  sm.depthWrite = false;
                }
                if (sm.emissiveMap) {
                  sm.emissive.setHex(0xffffff);
                  sm.emissiveIntensity = 1.6;
                }
                sm.needsUpdate = true;
              }
            }
          }
        });
        // Subtle interior instrument console illumination so gauges & struts read clearly in deep space
        const dashLight = new THREE.PointLight(0x98dcff, 1.85, 5.5);
        dashLight.position.set(0, 0.22, 0.45);
        const rimLight = new THREE.PointLight(0xdce8ff, 0.95, 5.0);
        rimLight.position.set(0, 0.48, -0.35);
        root.add(dashLight, rimLight);
        cockpitCache[variant] = root;
        return root;
      })
      .catch((e) => {
        console.warn(`FotG cockpit load failed (${variant}):`, e);
        return null;
      });
    cockpitPending[variant] = pending;
  }
  const src = await pending;
  return src ? src.clone(true) : null;
}

/**
 * Wrap a Fate of the Galaxy PBR starfighter GLB into the exact BuiltShipMesh contract,
 * using millimeter-exact POF FUEL thruster nozzle coordinates and proper S-foil wing folding
 * (X-Wing & ARC-170 models start in open attack pose, so openAngle = 0 and closedAngle folds flat!).
 */
export function buildFotgFighterMesh(variant: ShipVariant): BuiltShipMesh | null {
  if (!(variant in MODEL_FILES)) return null;
  const model = cloneFotgModel(variant as FotgModelKey);
  if (!model) return null;

  const root = new THREE.Group();
  root.add(model);
  const gearObj = model.getObjectByName('gear');
  if (gearObj) gearObj.visible = false;

  const isTie = variant === 'tie_fighter' || variant === 'tie_interceptor' || variant === 'tie_bomber' || variant === 'tie_phantom';
  const isVulture = variant === 'vulture';
  const isJediHero = variant === 'delta7' || variant === 'eta2_anakin' || variant === 'eta2_obiwan';
  const isBlueIon = variant === 'ywing' || variant === 'vwing' || variant === 'firespray' || variant === 'n1' || variant === 'uwing' || variant === 'yt1300' || variant === 'lambda' || variant === 'ewing' || isJediHero;
  const baseGlowHex = isTie ? 0x62ff96 : isVulture ? 0xff7038 : isBlueIon ? 0x5ae0ff : 0xff6e9a;
  const boostGlowHex = isTie ? 0xd8ffe6 : 0xffffff;
  const plumeOuterHex = isTie ? 0x3cff80 : isVulture ? 0xff4c24 : isBlueIon ? 0x3ec8ff : 0xff5a8a;
  const plumeCoreHex = 0xfff6ff;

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
    pGroup.position.set(x, y, z - 0.1);
    const outer = new THREE.Mesh(
      new THREE.ConeGeometry(r * 1.12, len, 10, 1, true).rotateX(-Math.PI / 2),
      plumeOuterMat,
    );
    outer.position.z = -len * 0.5;
    const core = new THREE.Mesh(
      new THREE.ConeGeometry(r * 0.52, len * 0.66, 8, 1, true).rotateX(-Math.PI / 2),
      plumeCoreMat,
    );
    core.position.z = -len * 0.33;
    const sp = new THREE.Sprite(flareMat);
    sp.scale.set(r * 6.8, r * 6.8, 1);
    pGroup.add(outer, core, sp);
    parent.add(pGroup);
    plumes.push(pGroup);
  };

  const laserColor = isTie || variant === 'lambda' ? 0x48ff70 : isVulture || variant === 'firespray' ? 0xff4632 : variant === 'vwing' || variant === 'n1' || isJediHero ? 0x44ff72 : variant === 'ywing' ? 0xff6e38 : 0xff463c;
  const flashGeo = new THREE.SphereGeometry(0.34, 8, 6);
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
  let gearHeight = 1.55;

  if (variant === 'starfighter') {
    gearHeight = 1.65;
    // Exact POF FUEL coordinates for x-wing.pof:
    // Each Wing* pivot sits at (0, 0, -3.50); FUEL nozzles sit at world (+/-1.25, +/-1.25, -6.18) -> local (+/-1.25, +/-1.25, -2.68)!
    // x-wing.pof is modeled in the open X attack position, so openAngle = 0 and closedAngle folds the wings inward toward flat!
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
        const tipX = ws.side * 5.05;
        const tipY = ws.vert * 1.65;
        const muzzleObj = new THREE.Object3D();
        muzzleObj.position.set(tipX, tipY, 5.75);
        piv.add(muzzleObj);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(tipX, tipY, 0.25);
        piv.add(contrailObj);
        makeFlash(piv, tipX, tipY, 5.75);
        // Millimeter-exact inside each X-Wing turbine nozzle!
        makePlume(piv, ws.side * 1.25, ws.vert * 1.25, -2.68, 0.29, 3.0);
        foilPivots.push({
          group: piv,
          openAngle: 0,
          closedAngle: -ws.side * ws.vert * 0.2618, // Exact canonical FotG 15.0 deg fold
          muzzleObj,
          contrailObj,
        });
      }
    }
    muzzleOffsets = [
      new THREE.Vector3(5.05, 1.65, 2.25),
      new THREE.Vector3(-5.05, -1.65, 2.25),
      new THREE.Vector3(-5.05, 1.65, 2.25),
      new THREE.Vector3(5.05, -1.65, 2.25),
    ];
    contrailOffsets = [
      new THREE.Vector3(5.05, 1.65, -3.25),
      new THREE.Vector3(-5.05, 1.65, -3.25),
      new THREE.Vector3(5.05, -1.65, -3.25),
      new THREE.Vector3(-5.05, -1.65, -3.25),
    ];
  } else if (variant === 'arc170') {
    gearHeight = 1.75;
    // Exact POF FUEL coordinates for arc170.pof: (-2.35, -0.52, -6.16) & (+2.35, -0.52, -6.16), r = 0.43!
    // S-foil wing subobjects are modeled open in attack pose -> openAngle = 0, closedAngle folds flat during boost!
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
        muzzleObj.position.set(ws.side * 8.4, ws.vert * 0.9, 2.8);
        piv.add(muzzleObj);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(ws.side * 8.4, ws.vert * 0.9, -2.0);
        piv.add(contrailObj);
        makeFlash(piv, ws.side * 8.4, ws.vert * 0.9, 2.8);
        foilPivots.push({
          group: piv,
          openAngle: 0,
          // Exact canonical FotG fotg-anim.tbm S-foil angles: top foils fold 24.8 deg (0.4328 rad), bottom foils 15.3 deg (0.2670 rad) flush onto Wing_A!
          closedAngle: -ws.side * ws.vert * (ws.vert > 0 ? 0.4328 : 0.2670),
          muzzleObj,
          contrailObj,
        });
      }
    }
    makePlume(root, -2.35, -0.52, -6.16, 0.43, 3.8);
    makePlume(root, 2.35, -0.52, -6.16, 0.43, 3.8);
    muzzleOffsets = [new THREE.Vector3(10.2, -0.4, 2.2), new THREE.Vector3(-10.2, -0.4, 2.2)];
    contrailOffsets = [new THREE.Vector3(10.2, -0.4, -2.4), new THREE.Vector3(-10.2, -0.4, -2.4)];
  } else if (variant === 'awing') {
    gearHeight = 1.35;
    // Exact POF FUEL coordinates for a-wing.pof: (-1.52, -0.21, -4.0) & (+1.52, -0.21, -4.0)
    makePlume(root, -1.52, -0.21, -4.0, 0.42, 3.0);
    makePlume(root, 1.52, -0.21, -4.0, 0.42, 3.0);
    muzzleOffsets = [new THREE.Vector3(-2.95, -0.22, 1.55), new THREE.Vector3(2.95, -0.22, 1.55)];
    contrailOffsets = [new THREE.Vector3(-2.95, 0.1, -3.5), new THREE.Vector3(2.95, 0.1, -3.5)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'ywing') {
    gearHeight = 1.55;
    // Exact POF FUEL coordinates for y-wing.pof: (-2.87, -0.14, -3.91) & (+2.87, -0.14, -3.91)
    makePlume(root, -2.87, -0.14, -3.91, 0.42, 3.6);
    makePlume(root, 2.87, -0.14, -3.91, 0.42, 3.6);
    muzzleOffsets = [new THREE.Vector3(-0.55, -0.15, 6.2), new THREE.Vector3(0.55, -0.15, 6.2)];
    contrailOffsets = [new THREE.Vector3(-2.87, -0.14, -5.8), new THREE.Vector3(2.87, -0.14, -5.8)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'tie_fighter') {
    gearHeight = 1.9;
    // Exact POF FUEL coordinates for t-lnfighter.pof
    makePlume(root, -0.82, 0.0, -0.96, 0.14, 1.9);
    makePlume(root, 0.82, 0.0, -0.96, 0.14, 1.9);
    muzzleOffsets = [new THREE.Vector3(-0.45, -0.65, 2.2), new THREE.Vector3(0.45, -0.65, 2.2)];
    contrailOffsets = [new THREE.Vector3(-2.8, 0.0, -1.2), new THREE.Vector3(2.8, 0.0, -1.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'tie_phantom') {
    gearHeight = 2.0;
    // Exact POF FUEL coordinates for t-phantom.pof (tri-wing stealth cluster)
    makePlume(root, 1.23, 0.71, -2.12, 0.18, 2.5);
    makePlume(root, 0.0, -1.41, -2.12, 0.18, 2.5);
    makePlume(root, -1.23, 0.71, -2.12, 0.18, 2.5);
    muzzleOffsets = [
      new THREE.Vector3(-2.6, 1.45, 3.6),
      new THREE.Vector3(2.6, 1.45, 3.6),
      new THREE.Vector3(0.0, -2.6, 3.6),
    ];
    contrailOffsets = [
      new THREE.Vector3(-3.4, 1.8, -2.2),
      new THREE.Vector3(3.4, 1.8, -2.2),
    ];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'yt1300') {
    gearHeight = 2.5;
    // Exact POF FUEL wide curved sublight thruster ribbon for yt1300_falcon.pof!
    for (const [fx, fz] of [[-3.1, -7.1], [-2.1, -7.45], [-1.05, -7.68], [0.0, -7.76], [1.05, -7.68], [2.1, -7.45], [3.1, -7.1]] as const) {
      makePlume(root, fx, 0.0, fz, 0.36, 3.4);
    }
    muzzleOffsets = [new THREE.Vector3(0.0, 2.2, 1.8), new THREE.Vector3(0.0, -1.8, 1.8)];
    contrailOffsets = [new THREE.Vector3(-7.4, 0.0, -3.2), new THREE.Vector3(7.4, 0.0, -3.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'ewing') {
    gearHeight = 1.55;
    // Exact POF FUEL coordinates for e-wing.pof
    makePlume(root, -2.93, -0.85, -2.79, 0.30, 3.2);
    makePlume(root, 2.91, -0.85, -2.79, 0.30, 3.2);
    muzzleOffsets = [
      new THREE.Vector3(-3.3, -0.85, 3.6),
      new THREE.Vector3(3.3, -0.85, 3.6),
      new THREE.Vector3(0.0, 1.25, 3.2),
    ];
    contrailOffsets = [new THREE.Vector3(-3.5, -0.85, -2.8), new THREE.Vector3(3.5, -0.85, -2.8)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'lambda') {
    gearHeight = 2.8;
    // Folding trihedral Imperial Lambda Shuttle lateral wings (openAngle = 0 downward flight V, closedAngle folds UP!)
    for (const ws of [{ name: 'WingLeft', side: 1 }, { name: 'WingRight', side: -1 }] as const) {
      const node = model.getObjectByName(ws.name);
      if (node) {
        const piv = wrapWingPivot(node);
        const muzzleObj = new THREE.Object3D();
        muzzleObj.position.set(ws.side * 1.4, -0.4, 4.2);
        piv.add(muzzleObj);
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(ws.side * 8.2, -11.8, -1.6);
        piv.add(contrailObj);
        makeFlash(piv, ws.side * 1.4, -0.4, 4.2);
        foilPivots.push({
          group: piv,
          openAngle: 0,
          closedAngle: ws.side * 2.05,
          muzzleObj,
          contrailObj,
        });
      }
    }
    // Exact POF FUEL twin wide cyan sublight bars for lambda.pof
    for (const fx of [-2.85, -1.85, -0.95, 0.95, 1.85, 2.85]) {
      makePlume(root, fx, 0.0, -3.97, 0.36, 3.4);
    }
    muzzleOffsets = [new THREE.Vector3(-4.2, -1.9, 2.4), new THREE.Vector3(4.2, -1.9, 2.4)];
    contrailOffsets = [new THREE.Vector3(-11.5, -12.5, -3.6), new THREE.Vector3(11.5, -12.5, -3.6)];
  } else if (variant === 'tie_interceptor') {
    gearHeight = 1.95;
    // Exact POF FUEL coordinates for t-interc.pof: (-0.92, 0.0, -3.09) & (+0.92, 0.0, -3.09)
    makePlume(root, -0.92, 0.0, -3.09, 0.16, 2.1);
    makePlume(root, 0.92, 0.0, -3.09, 0.16, 2.1);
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
  } else if (variant === 'tie_bomber') {
    gearHeight = 1.95;
    // Exact POF FUEL coordinates for t-bomber.pof: (-1.95, 0.0, -2.39) & (+1.95, 0.0, -2.39)
    makePlume(root, -1.95, 0.0, -2.39, 0.22, 2.4);
    makePlume(root, 1.95, 0.0, -2.39, 0.22, 2.4);
    muzzleOffsets = [new THREE.Vector3(-1.35, -0.25, 3.4), new THREE.Vector3(1.35, -0.25, 3.4)];
    contrailOffsets = [new THREE.Vector3(-3.3, 0, -2.2), new THREE.Vector3(3.3, 0, -2.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'uwing') {
    gearHeight = 1.8;
    // Exact POF FUEL coordinates for u-wing.pof (quad Incom 4J.7 fusial thrust engines)
    makePlume(root, -1.99, 0.61, -3.02, 0.27, 3.2);
    makePlume(root, 1.99, 0.61, -3.02, 0.27, 3.2);
    makePlume(root, -1.99, -0.56, -3.02, 0.27, 3.2);
    makePlume(root, 1.99, -0.56, -3.02, 0.27, 3.2);
    muzzleOffsets = [new THREE.Vector3(-2.3, 0.12, 7.1), new THREE.Vector3(2.3, 0.12, 7.1)];
    contrailOffsets = [new THREE.Vector3(-10.2, 0.0, -3.2), new THREE.Vector3(10.2, 0.0, -3.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'bwing') {
    gearHeight = 2.8;
    // Exact POF FUEL coordinates for b-wing.pof scaled to len=6.5 (quad Slayn & Korpil engines)
    makePlume(root, -0.51, 3.07, -3.32, 0.34, 3.4);
    makePlume(root, 0.51, 3.07, -3.32, 0.34, 3.4);
    makePlume(root, -0.51, 4.08, -3.32, 0.34, 3.4);
    makePlume(root, 0.51, 4.08, -3.32, 0.34, 3.4);
    muzzleOffsets = [
      new THREE.Vector3(0.0, -6.2, 2.2),
      new THREE.Vector3(-5.1, 1.3, 1.9),
      new THREE.Vector3(5.1, 1.3, 1.9),
    ];
    contrailOffsets = [new THREE.Vector3(-5.3, 1.3, -2.1), new THREE.Vector3(5.3, 1.3, -2.1)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'vwing') {
    gearHeight = 1.45;
    // Exact POF FUEL coordinates for v-wing.pof: stacked vertical twin ion turbines (0, 0.83, -3.86) & (0, -0.02, -3.86)
    makePlume(root, 0.0, 0.83, -3.86, 0.25, 2.9);
    makePlume(root, 0.0, -0.02, -3.86, 0.25, 2.9);
    muzzleOffsets = [new THREE.Vector3(-1.7, 0.15, 2.2), new THREE.Vector3(1.7, 0.15, 2.2)];
    contrailOffsets = [new THREE.Vector3(-1.8, 0.2, -2.2), new THREE.Vector3(1.8, 0.2, -2.2)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'z95') {
    gearHeight = 1.45;
    // Exact POF FUEL coordinates for z-95.pof (quad Incom/Subpro engines)
    makePlume(root, -1.49, 0.42, -5.73, 0.25, 2.8);
    makePlume(root, 1.49, 0.42, -5.73, 0.25, 2.8);
    makePlume(root, -1.49, -0.67, -5.73, 0.25, 2.8);
    makePlume(root, 1.49, -0.67, -5.73, 0.25, 2.8);
    muzzleOffsets = [new THREE.Vector3(-4.54, 0.12, 2.75), new THREE.Vector3(4.54, 0.12, 2.75)];
    contrailOffsets = [new THREE.Vector3(-4.75, 0.12, -2.5), new THREE.Vector3(4.75, 0.12, -2.5)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'n1') {
    gearHeight = 1.35;
    // Exact POF FUEL coordinates for n-1.pof (twin J-type outboard nacelle turbines)
    makePlume(root, -2.65, -0.41, 2.38, 0.24, 2.9);
    makePlume(root, 2.65, -0.41, 2.38, 0.24, 2.9);
    muzzleOffsets = [new THREE.Vector3(-0.34, 0.03, 3.68), new THREE.Vector3(0.34, 0.03, 3.68)];
    contrailOffsets = [new THREE.Vector3(-2.72, -0.41, -1.9), new THREE.Vector3(2.72, -0.41, -1.9)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'delta7') {
    gearHeight = 1.45;
    // Episode II Delta-7 Aethersprite Jedi Starfighter twin J-type sublight drives & recessed wing laser cannons
    makePlume(root, -0.66, -0.22, -3.18, 0.27, 3.0);
    makePlume(root, 0.66, -0.22, -3.18, 0.27, 3.0);
    muzzleOffsets = [new THREE.Vector3(-1.05, -0.05, 1.45), new THREE.Vector3(1.05, -0.05, 1.45)];
    contrailOffsets = [new THREE.Vector3(-2.45, -0.14, -1.9), new THREE.Vector3(2.45, -0.14, -1.9)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'eta2_anakin' || variant === 'eta2_obiwan') {
    gearHeight = 1.5;
    // Episode III Eta-2 Actis Jedi Interceptor: 4 articulated S-foil radiator wings + twin Kuat ion engines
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
        const contrailObj = new THREE.Object3D();
        contrailObj.position.set(-ws.side * 0.56, ws.vert * 1.82, -0.75);
        piv.add(contrailObj);
        foilPivots.push({
          group: piv,
          openAngle: 0,
          closedAngle: ws.side * ws.vert * 1.26,
          contrailObj,
        });
      }
    }
    makePlume(root, -0.42, -0.09, -4.05, 0.25, 3.0);
    makePlume(root, 0.42, -0.09, -4.05, 0.25, 3.0);
    muzzleOffsets = [
      new THREE.Vector3(-1.32, -0.10, 2.68),
      new THREE.Vector3(1.32, -0.10, 2.68),
      new THREE.Vector3(-2.88, -0.08, 0.35),
      new THREE.Vector3(2.88, -0.08, 0.35),
    ];
    contrailOffsets = [new THREE.Vector3(-3.12, 0.0, -1.9), new THREE.Vector3(3.12, 0.0, -1.9)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else if (variant === 'vulture') {
    gearHeight = 1.25;
    // Clone Wars CIS Vulture Droid twin rear thruster ports
    makePlume(root, -0.42, 0.0, -3.45, 0.17, 2.4);
    makePlume(root, 0.42, 0.0, -3.45, 0.17, 2.4);
    muzzleOffsets = [new THREE.Vector3(-1.8, 0.0, 2.4), new THREE.Vector3(1.8, 0.0, 2.4)];
    contrailOffsets = [new THREE.Vector3(-1.9, 0.0, -2.4), new THREE.Vector3(1.9, 0.0, -2.4)];
    for (const m of muzzleOffsets) makeFlash(root, m.x, m.y, m.z);
  } else {
    // firespray (scaled to len=7.2 -> half-scale of len=14.5 FUEL coords!)
    gearHeight = 2.6;
    makePlume(root, -1.45, 0.96, -2.25, 0.56, 3.6);
    makePlume(root, 1.45, 0.96, -2.25, 0.56, 3.6);
    makePlume(root, 0.0, 3.82, -2.42, 0.42, 3.0);
    muzzleOffsets = [new THREE.Vector3(-0.6, -6.2, 2.2), new THREE.Vector3(0.6, -6.2, 2.2)];
    contrailOffsets = [new THREE.Vector3(-6.2, 2.6, -1.6), new THREE.Vector3(6.2, 2.6, -1.6)];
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
