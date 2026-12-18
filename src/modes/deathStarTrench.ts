import * as THREE from 'three';
import { cloneOgModel, loadOgModel, type OgModelKey } from '../entities/openGalaxyModels';
import { mulberry32 } from '../core/math';

const TILE_KEYS: readonly OgModelKey[] = [
  'ds_tile01',
  'ds_tile02',
  'ds_tile03',
  'ds_tile04',
  'ds_tile05',
  'ds_tile06',
];
const TRENCH_KEYS: readonly OgModelKey[] = [
  'ds_trench01',
  'ds_trench02',
  'ds_trench03',
  'ds_trench04',
  'ds_trench05',
];
const SUBTRENCH_KEYS: readonly OgModelKey[] = [
  'ds_subtrench01',
  'ds_subtrench02',
  'ds_subtrench03',
];

interface TrenchChunk {
  slotIdx: number;
  zCenter: number;
  group: THREE.Group;
  turretWorldPts: THREE.Vector3[];
}

/**
 * A1+H5 Open-Galaxy Modular Streaming Death Star Surface & Trench Kit:
 * Streams ds_tile01..06 surface armor plates, ds_trench01..05 equatorial trench walls,
 * ds_subtrench01..03 recessed cross-channels, ds_hangar, ds_tower, and A2 heavy turrets
 * smoothly ahead/behind the player's Z position with constant GPU memory.
 */
export class DeathStarTileStreamer {
  readonly root = new THREE.Group();
  private readonly chunkLen = 240;
  private readonly chunkCount: number;
  private chunks: TrenchChunk[] = [];
  private disposed = false;
  private initialized = false;
  private loadingStarted = false;
  private rnd = mulberry32(421977);
  private turretPoints: THREE.Vector3[] = [];

  constructor(parent: THREE.Group, private readonly isMobile: boolean) {
    this.root.name = 'og-ds-tile-streamer';
    parent.add(this.root);
    this.chunkCount = isMobile ? 9 : 15;
    this.kickoffPreload();
  }

  private kickoffPreload(): void {
    if (this.loadingStarted) return;
    this.loadingStarted = true;
    const keys: OgModelKey[] = [
      ...TILE_KEYS,
      ...TRENCH_KEYS,
      ...SUBTRENCH_KEYS,
      'ds_hangar',
      'ds_tower',
      'ds_globe',
      'turret_2big',
      'imp_gun_turret',
    ];
    void Promise.all(keys.map((k) => loadOgModel(k, this.isMobile).catch(() => null))).then(() => {
      if (!this.disposed && !this.initialized) {
        this.buildInitialChunks();
      }
    });
  }

  private buildChunkContent(chunkGroup: THREE.Group, slotIdx: number, turretOut: THREE.Vector3[]): void {
    const r = mulberry32(1977 + slotIdx * 131);
    const tKey = TRENCH_KEYS[Math.floor(r() * TRENCH_KEYS.length)];
    const trenchMdl = cloneOgModel(tKey, this.chunkLen);
    if (trenchMdl) {
      trenchMdl.position.set(0, -18, 0);
      chunkGroup.add(trenchMdl);
    }

    // Side equatorial subtrenches + flanking Death Star hull tiles
    const sideOffsets = this.isMobile ? [-185, 185] : [-175, 175, -360, 360];
    for (let s = 0; s < sideOffsets.length; s++) {
      const sx = sideOffsets[s];
      const useSub = Math.abs(sx) < 220 && slotIdx % 2 === 0;
      const key = useSub
        ? SUBTRENCH_KEYS[(slotIdx + s) % SUBTRENCH_KEYS.length]
        : TILE_KEYS[(slotIdx * 3 + s) % TILE_KEYS.length];
      const tile = cloneOgModel(key, this.chunkLen * 0.86);
      if (tile) {
        tile.position.set(sx, useSub ? -4 : 6, (r() - 0.5) * 18);
        tile.rotation.y = (Math.floor(r() * 4) * Math.PI) / 2;
        chunkGroup.add(tile);
      }
    }

    // Turbolaser defense towers (ds_tower) & A2 heavy batteries flanking the trench rim
    if (slotIdx % 2 === 0) {
      const towerSide = slotIdx % 4 === 0 ? -1 : 1;
      const twr = cloneOgModel('ds_tower', 52);
      if (twr) {
        twr.position.set(towerSide * 132, 16, -24);
        chunkGroup.add(twr);
      }
      const turKey: OgModelKey = slotIdx % 4 === 0 ? 'turret_2big' : 'imp_gun_turret';
      const tur = cloneOgModel(turKey, 24);
      if (tur) {
        const tx = -towerSide * 112;
        const ty = 14;
        const tz = 32;
        tur.position.set(tx, ty, tz);
        chunkGroup.add(tur);
        turretOut.push(new THREE.Vector3(tx, ty + 10, tz));
      }
    }

    // Occasional recessed hangar bay & deflector globe landmarks along the surface belt
    if (slotIdx % 5 === 2) {
      const hng = cloneOgModel('ds_hangar', 120);
      if (hng) {
        hng.position.set(290, 10, 0);
        hng.rotation.y = -Math.PI * 0.5;
        chunkGroup.add(hng);
      }
    } else if (slotIdx % 7 === 3) {
      const glb = cloneOgModel('ds_globe', 68);
      if (glb) {
        glb.position.set(-295, 18, 0);
        chunkGroup.add(glb);
      }
    }
  }

  private buildInitialChunks(): void {
    this.initialized = true;
    const halfSpan = Math.floor(this.chunkCount * 0.5);
    for (let i = 0; i < this.chunkCount; i++) {
      const slot = i - halfSpan;
      const grp = new THREE.Group();
      const zCenter = slot * this.chunkLen;
      grp.position.set(0, 0, zCenter);
      const localTurrets: THREE.Vector3[] = [];
      this.buildChunkContent(grp, slot, localTurrets);
      this.root.add(grp);
      this.chunks.push({ slotIdx: slot, zCenter, group: grp, turretWorldPts: localTurrets });
    }
    this.refreshWorldTurrets();
  }

  private refreshWorldTurrets(): void {
    this.turretPoints.length = 0;
    for (let i = 0; i < this.chunks.length; i++) {
      const ch = this.chunks[i];
      for (const lp of ch.turretWorldPts) {
        this.turretPoints.push(new THREE.Vector3(lp.x, lp.y, lp.z + ch.zCenter));
      }
    }
  }

  /** Recycle farthest trailing trench chunks smoothly ahead/behind `playerPos.z`. */
  update(playerPos: THREE.Vector3): void {
    if (!this.initialized || this.disposed) return;
    const totalSpan = this.chunkCount * this.chunkLen;
    const halfSpan = totalSpan * 0.5;
    let moved = false;
    for (let i = 0; i < this.chunks.length; i++) {
      const ch = this.chunks[i];
      const dz = ch.zCenter - playerPos.z;
      if (dz > halfSpan + this.chunkLen * 0.25) {
        ch.zCenter -= totalSpan;
        ch.group.position.z = ch.zCenter;
        moved = true;
      } else if (dz < -halfSpan - this.chunkLen * 0.25) {
        ch.zCenter += totalSpan;
        ch.group.position.z = ch.zCenter;
        moved = true;
      }
    }
    if (moved) this.refreshWorldTurrets();
  }

  getTurretMuzzles(): readonly THREE.Vector3[] {
    return this.turretPoints;
  }

  dispose(): void {
    this.disposed = true;
    this.chunks.length = 0;
    this.turretPoints.length = 0;
    this.root.clear();
  }
}
