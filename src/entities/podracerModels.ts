import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetUrl } from '../core/assetUrl';
import {
  disposeObjectTree,
  attachStarshipMetalShader,
  downscaleMobileTexture,
  isFotgUltraLowMode,
  protectCustomShaderObject,
  runSerializedMobile,
  stripSecondaryPbrMapsOnMobile,
} from './fotgModels';

export type TrackPropKey =
  | 'mos_espa_grandstand'
  | 'start_gantry'
  | 'canyon_arch'
  | 'viaduct_pillar'
  | 'pit_hangar'
  | 'checkpoint_pylon';

const PODRACER_IDS = [
  'anakin',
  'sebulba',
  'gasgano',
  'bumpy',
  'quadinaros',
  'teemto',
] as const;

const TRACK_KEYS: readonly TrackPropKey[] = [
  'mos_espa_grandstand',
  'start_gantry',
  'canyon_arch',
  'viaduct_pillar',
  'pit_hangar',
  'checkpoint_pylon',
];

interface CachedPodracerEntry {
  cockpit: THREE.Object3D | null;
  engineL: THREE.Object3D | null;
  engineR: THREE.Object3D | null;
  fanL: THREE.Object3D | null;
  fanR: THREE.Object3D | null;
}

const podCache = new Map<string, CachedPodracerEntry>();
const podPending = new Map<string, Promise<CachedPodracerEntry | null>>();
const trackCache = new Map<TrackPropKey, THREE.Object3D>();
const trackPending = new Map<TrackPropKey, Promise<THREE.Object3D | null>>();

const gltfLoader = new GLTFLoader();

function configurePbrObject(root: THREE.Object3D, isMobile: boolean, envIntensity = 1.2): void {
  const ultraLow = isFotgUltraLowMode();
  const lowMem = isMobile || ultraLow;
  const aniso = ultraLow ? 1 : lowMem ? 2 : 8;
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = !lowMem;
    m.receiveShadow = true;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      if (!std || !std.isMeshStandardMaterial) continue;
      if (lowMem) {
        downscaleMobileTexture(std.map, ultraLow ? 256 : 512);
        if (std.emissiveMap) downscaleMobileTexture(std.emissiveMap, 128);
        stripSecondaryPbrMapsOnMobile(std, ultraLow);
      }
      for (const t of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.aoMap, std.emissiveMap]) {
        if (t) {
          t.anisotropy = aniso;
          t.needsUpdate = true;
        }
      }
      std.envMapIntensity = lowMem ? envIntensity : Math.max(envIntensity, 1.55);
      if (!lowMem && !std.transparent) {
        const em = std.emissive;
        const isGlowMat = !!(em && em.r + em.g + em.b > 0.15);
        if (!isGlowMat) {
          attachStarshipMetalShader(std, 4.0, 'weathered');
        }
      }
      std.needsUpdate = true;
    }
  });
}

export function clearPodracerCache(): void {
  for (const entry of podCache.values()) {
    disposeObjectTree(entry.cockpit);
    disposeObjectTree(entry.engineL);
    disposeObjectTree(entry.engineR);
    disposeObjectTree(entry.fanL);
    disposeObjectTree(entry.fanR);
  }
  podCache.clear();
  podPending.clear();
  for (const obj of trackCache.values()) {
    disposeObjectTree(obj);
  }
  trackCache.clear();
  trackPending.clear();
}

function findNodePrefix(root: THREE.Object3D, prefix: string): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (!found && obj.name && obj.name.startsWith(prefix)) {
      found = obj;
    }
  });
  return found;
}

export async function loadPodracerModel(id: string, isMobile = false): Promise<CachedPodracerEntry | null> {
  const cached = podCache.get(id);
  if (cached) return cached;
  const lowMem = isMobile || isFotgUltraLowMode();
  let pending = podPending.get(id);
  if (!pending) {
    pending = runSerializedMobile(lowMem, () =>
      gltfLoader
        .loadAsync(assetUrl(`assets/podracers/pod_${id}.glb`))
        .then((gltf) => {
          const scene = gltf.scene;
          configurePbrObject(scene, lowMem, 1.35);
          const cockpit = findNodePrefix(scene, 'CockpitPod');
          const engineL = findNodePrefix(scene, 'EngineL');
          const engineR = findNodePrefix(scene, 'EngineR');
          const fanL = findNodePrefix(scene, 'FanL');
          const fanR = findNodePrefix(scene, 'FanR');
          if (!cockpit || !engineL || !engineR) return null;
          const entry: CachedPodracerEntry = { cockpit, engineL, engineR, fanL, fanR };
          podCache.set(id, entry);
          return entry;
        })
        .catch(() => null),
    );
    podPending.set(id, pending);
  }
  return pending;
}

export async function preloadPodracerAssets(isMobile = false): Promise<void> {
  const lowMem = isMobile || isFotgUltraLowMode();
  if (lowMem) {
    for (const id of PODRACER_IDS) {
      await loadPodracerModel(id, true);
    }
    return;
  }
  await Promise.all(PODRACER_IDS.map((id) => loadPodracerModel(id, false)));
}

export function clonePodracerParts(
  id: string,
  isMobile = false,
): {
  cockpit: THREE.Object3D;
  engineL: THREE.Object3D;
  engineR: THREE.Object3D;
  fanL: THREE.Object3D | null;
  fanR: THREE.Object3D | null;
} | null {
  const entry = podCache.get(id);
  if (!entry || !entry.cockpit || !entry.engineL || !entry.engineR) return null;
  const cockpit = entry.cockpit.clone(true);
  const engineL = entry.engineL.clone(true);
  const engineR = entry.engineR.clone(true);
  const fanL = entry.fanL ? entry.fanL.clone(true) : null;
  const fanR = entry.fanR ? entry.fanR.clone(true) : null;
  for (const part of [cockpit, engineL, engineR, fanL, fanR]) {
    if (!part) continue;
    part.position.set(0, 0, 0);
    part.rotation.set(0, 0, 0);
    part.scale.set(1, 1, 1);
    part.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = !isMobile;
        m.receiveShadow = true;
      }
    });
    protectCustomShaderObject(part);
  }
  return { cockpit, engineL, engineR, fanL, fanR };
}

export async function loadTrackPropModel(key: TrackPropKey, isMobile = false): Promise<THREE.Object3D | null> {
  const cached = trackCache.get(key);
  if (cached) return cached;
  const lowMem = isMobile || isFotgUltraLowMode();
  let pending = trackPending.get(key);
  if (!pending) {
    pending = runSerializedMobile(lowMem, () =>
      gltfLoader
        .loadAsync(assetUrl(`assets/podracers/tracks/track_${key}.glb`))
        .then((gltf) => {
          const scene = gltf.scene;
          configurePbrObject(scene, lowMem, 1.0);
          trackCache.set(key, scene);
          return scene;
        })
        .catch(() => null),
    );
    trackPending.set(key, pending);
  }
  return pending;
}

export async function preloadTrackAssets(isMobile = false): Promise<void> {
  const lowMem = isMobile || isFotgUltraLowMode();
  if (lowMem) {
    for (const k of TRACK_KEYS) {
      await loadTrackPropModel(k, true);
    }
    return;
  }
  await Promise.all(TRACK_KEYS.map((k) => loadTrackPropModel(k, false)));
}

export function cloneTrackProp(key: TrackPropKey, isMobile = false): THREE.Object3D | null {
  const cached = trackCache.get(key);
  if (!cached) return null;
  const clone = cached.clone(true);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.set(1, 1, 1);
  clone.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = !isMobile;
      m.receiveShadow = true;
    }
  });
  protectCustomShaderObject(clone);
  return clone;
}
