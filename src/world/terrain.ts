import * as THREE from 'three';
import { clamp, distPointSeg2D, fbm, gauss, lerp, smoothstep } from '../core/math';
import { protectCustomShaderMaterial } from '../entities/fotgModels';
import { CANYON, FLATTEN_ZONES, FlattenZone, SEA_STACKS, TRACK_POINTS, TRACK_WIDTH } from './layout';
import { getTerrainPhotoUniform } from './terrainTextures';

export const WORLD_HALF = 1400;
const N = 448;                       // cells per side
const CELL = (WORLD_HALF * 2) / N;   // 6.25 m
const SURF_RES = 2;
const SURF_N = (WORLD_HALF * 2) / SURF_RES;
export const WATER_LEVEL = 0;

export const Surface = { Grass: 0, Road: 1, Track: 2, Curb: 3, Paved: 4, Sand: 5, Water: 6 } as const;
export type Surface = (typeof Surface)[keyof typeof Surface];

export interface PathSample { x: number; z: number; y: number; hx: number; hz: number; curv: number }

/** Raw procedural island height (before zones and Podrace canyon). */
function rawHeight(x: number, z: number, out?: { canyon: number }): number {
  const r = Math.hypot(x, z);
  const warp = fbm(x * 0.0021 + 11.3, z * 0.0021 - 7.1, 3) * 2 - 1;
  const mask = smoothstep(980, 620, r + warp * 150);
  const hilly = 0.35 + 0.65 * smoothstep(450, -350, z);
  let h = -28 + mask * (32 + fbm(x * 0.0045, z * 0.0045, 5) * 30 * hilly);
  // central volcanic peak + ancient temple highlands
  h += mask * gauss(x, z, -50, -200, 160) * 150;
  h += mask * gauss(x, z, -420, -380, 210) * 48;
  h += mask * gauss(x, z, -220, -560, 150) * 40 * fbm(x * 0.01, z * 0.01, 2);
  // sea stacks (mesa-like pillars)
  for (const [sx, sz, sh] of SEA_STACKS) {
    const d = Math.hypot(x - sx, z - sz);
    h = Math.max(h, lerp(-28, sh, smoothstep(34, 14, d)));
  }
  // Corsair Listening Post (offshore rocky atoll)
  {
    const d = Math.hypot(x - 300, z + 1150) + (fbm(x * 0.03, z * 0.03, 2) - 0.5) * 30;
    h = Math.max(h, lerp(-28, 42, smoothstep(120, 55, d)));
  }
  // Red Sandstone Gorge carve
  let best = 1e9, bestT = 0, acc = 0, total = 0;
  const segLen: number[] = [];
  for (let i = 0; i < CANYON.length - 1; i++) {
    const l = Math.hypot(CANYON[i + 1][0] - CANYON[i][0], CANYON[i + 1][1] - CANYON[i][1]);
    segLen.push(l); total += l;
  }
  for (let i = 0; i < CANYON.length - 1; i++) {
    const [ax, az] = CANYON[i], [bx, bz] = CANYON[i + 1];
    const { d, t } = distPointSeg2D(x, z, ax, az, bx, bz);
    if (d < best) { best = d; bestT = (acc + t * segLen[i]) / total; }
    acc += segLen[i];
  }
  const wiggle = (fbm(x * 0.02, z * 0.02, 2) - 0.5) * 18;
  const halfW = 22 + bestT * 25;
  const cm = 1 - smoothstep(halfW, halfW + 55, best + wiggle);
  const floor = lerp(22, -4, smoothstep(0.0, 0.85, bestT));
  if (h > floor) h = lerp(h, floor, cm);
  if (out) out.canyon = cm;
  return h;
}

function zoneMask(zn: FlattenZone, x: number, z: number): number {
  let d: number;
  if (zn.kind === 'rect') {
    const dx = Math.max(Math.abs(x - zn.cx) - zn.hx!, 0);
    const dz = Math.max(Math.abs(z - zn.cz) - zn.hz!, 0);
    d = Math.hypot(dx, dz);
  } else {
    d = Math.max(0, Math.hypot(x - zn.cx, z - zn.cz) - zn.r!);
  }
  return 1 - smoothstep(0, zn.blend, d);
}

function samplePath(points: [number, number][], closed: boolean, spacing: number) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), closed, 'centripetal');
  const n = Math.max(8, Math.round(curve.getLength() / spacing));
  const pts = curve.getSpacedPoints(n);
  if (closed) pts.pop();
  const out: PathSample[] = pts.map((p) => ({ x: p.x, z: p.z, y: 0, hx: 0, hz: 0, curv: 0 }));
  const m = out.length;
  for (let i = 0; i < m; i++) {
    const a = out[closed ? (i - 1 + m) % m : Math.max(0, i - 1)];
    const b = out[closed ? (i + 1) % m : Math.min(m - 1, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    out[i].hx = dx / l; out[i].hz = dz / l;
  }
  for (let i = 0; i < m; i++) {
    const a = out[closed ? (i - 1 + m) % m : Math.max(0, i - 1)];
    const b = out[closed ? (i + 1) % m : Math.min(m - 1, i + 1)];
    const cross = a.hx * b.hz - a.hz * b.hx;
    out[i].curv = cross / (2 * spacing);
  }
  return out;
}

export class Terrain {
  readonly heights = new Float32Array((N + 1) * (N + 1));
  private canyonMask = new Float32Array((N + 1) * (N + 1));
  private zoneW = new Float32Array((N + 1) * (N + 1)); // base ferrocrete tarmac weight
  private podTrackW = new Float32Array((N + 1) * (N + 1)); // sandy podrace track bed weight
  readonly surface = new Uint8Array(SURF_N * SURF_N);
  readonly zoneHeight: Record<string, number> = {};
  roads: { id: string; width: number; samples: PathSample[] }[] = [];
  track: PathSample[] = [];
  trackY = 14.5;

  constructor(defer = false) {
    if (!defer) this.generateSync();
  }

  private generateSync() {
    const t0 = performance.now();
    this.initZoneHeights();
    this.sampleRows(0, N + 1);
    this.buildTrack();
    this.carvePodraceCanyon();
    this.rasterSurface();
    console.info(`[terrain] generated in ${(performance.now() - t0).toFixed(0)} ms`);
  }

  /** Non-blocking terrain generator that yields between slices so the loading bar animates smoothly. */
  static async createAsync(onProgress?: (ratio: number, label: string) => void): Promise<Terrain> {
    const t0 = performance.now();
    const T = new Terrain(true);
    const yieldFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    T.initZoneHeights();
    const S = N + 1;
    const step = 64;
    for (let j0 = 0; j0 < S; j0 += step) {
      T.sampleRows(j0, Math.min(S, j0 + step));
      onProgress?.((Math.min(S, j0 + step) / S) * 0.68, 'Sculpting island terrain & coral atolls...');
      await yieldFrame();
    }
    T.buildTrack();
    T.carvePodraceCanyon();
    onProgress?.(0.88, 'Carving Meridian Podrace sandstone canyon...');
    await yieldFrame();
    T.rasterSurface();
    onProgress?.(1.0, 'Surfacing Flight Deck & Outpost aprons...');
    await yieldFrame();
    console.info(`[terrain] generated async in ${(performance.now() - t0).toFixed(0)} ms`);
    return T;
  }

  private initZoneHeights() {
    for (const zn of FLATTEN_ZONES) this.zoneHeight[zn.id] = zn.height === 'auto' ? Math.max(3, rawHeight(zn.cx, zn.cz)) : zn.height;
  }

  private sampleRows(jStart: number, jEnd: number) {
    const S = N + 1;
    const tmp = { canyon: 0 };
    for (let j = jStart; j < jEnd; j++) {
      for (let i = 0; i < S; i++) {
        const x = -WORLD_HALF + i * CELL, z = -WORLD_HALF + j * CELL;
        let h = rawHeight(x, z, tmp);
        let paved = 0;
        for (const zn of FLATTEN_ZONES) {
          const m = zoneMask(zn, x, z);
          if (m > 0) h = lerp(h, this.zoneHeight[zn.id], m);
          if (zn.paved) paved = Math.max(paved, m);
        }
        const k = j * S + i;
        this.heights[k] = h;
        this.canyonMask[k] = tmp.canyon;
        this.zoneW[k] = paved;
      }
    }
  }

  private buildTrack() {
    this.trackY = this.zoneHeight['circuit'] ?? 14.5;
    this.track = samplePath(TRACK_POINTS, true, 3);
    const m = this.track.length;
    // Smooth Episode I canyon elevation profile: flat 14.5 m across Arena straight, rising +12.5 m into the eastern sandstone mesas!
    for (let i = 0; i < m; i++) {
      const s = this.track[i];
      const eastLift = smoothstep(375, 635, s.x) * 11.5;
      const northDip = smoothstep(-140, -295, s.z) * 4.5;
      s.y = this.trackY + eastLift + northDip;
    }
    for (let pass = 0; pass < 6; pass++) {
      const src = this.track.map((s) => s.y);
      for (let i = 0; i < m; i++) {
        let sum = 0;
        let cnt = 0;
        for (let k = -10; k <= 10; k++) {
          sum += src[(i + k + m) % m];
          cnt++;
        }
        const arenaLock = 1 - smoothstep(332, 378, this.track[i].x);
        this.track[i].y = lerp(sum / cnt, this.trackY, arenaLock);
      }
    }
  }

  /** Carve the wide sandy Podrace canyon raceway and raise dramatic weathered red-ochre sandstone canyon walls around it! */
  private carvePodraceCanyon() {
    const S = N + 1;
    const m = this.track.length;
    if (!m) return;
    const half = TRACK_WIDTH * 0.5;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const s of this.track) {
      minX = Math.min(minX, s.x);
      maxX = Math.max(maxX, s.x);
      minZ = Math.min(minZ, s.z);
      maxZ = Math.max(maxZ, s.z);
    }
    const pad = half + 62;
    const i0 = Math.max(0, Math.floor((minX - pad + WORLD_HALF) / CELL));
    const i1 = Math.min(N, Math.ceil((maxX + pad + WORLD_HALF) / CELL));
    const j0 = Math.max(0, Math.floor((minZ - pad + WORLD_HALF) / CELL));
    const j1 = Math.min(N, Math.ceil((maxZ + pad + WORLD_HALF) / CELL));
    const arenaZone = FLATTEN_ZONES.find((z) => z.id === 'circuit');

    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = -WORLD_HALF + i * CELL;
        const z = -WORLD_HALF + j * CELL;
        let best = 1e9;
        let by = this.trackY;
        for (let k = 0; k < m; k++) {
          const a = this.track[k];
          const b = this.track[(k + 1) % m];
          if (Math.abs(a.x - x) > pad + 10 && Math.abs(b.x - x) > pad + 10) continue;
          if (Math.abs(a.z - z) > pad + 10 && Math.abs(b.z - z) > pad + 10) continue;
          const { d, t } = distPointSeg2D(x, z, a.x, a.z, b.x, b.z);
          if (d < best) {
            best = d;
            by = lerp(a.y, b.y, t);
          }
        }
        if (best > pad) continue;
        const idx = j * S + i;

        // Smooth compacted sand raceway bed (zero protruding curb bumps)
        const bedBlend = 1 - smoothstep(half + 2.5, half + 15.0, best);
        let h = lerp(this.heights[idx], by, bedBlend);

        // Sculpted Beggar's Canyon / Ord Ibanna sandstone walls flanking the outside of the canyon loop
        const inArena = arenaZone ? zoneMask(arenaZone, x, z) : 0;
        if (best > half + 3.5 && inArena < 0.85) {
          const wallRise = smoothstep(half + 4.5, half + 21.0, best) * (1 - smoothstep(half + 32.0, pad, best));
          if (wallRise > 0.005) {
            const crag = 0.62 + 0.58 * Math.abs(fbm(x * 0.024 + 3.7, z * 0.024 - 5.1, 3));
            const strata = Math.round(crag * 4) * 2.4 + crag * 16.5;
            const wallH = by + strata * wallRise * (1 - inArena);
            h = Math.max(h, lerp(h, wallH, wallRise * (1 - inArena)));
            this.canyonMask[idx] = Math.max(this.canyonMask[idx], wallRise * (1 - inArena));
          }
        }

        this.heights[idx] = h;
        this.podTrackW[idx] = Math.max(this.podTrackW[idx], 1 - smoothstep(half - 1.5, half + 7.5, best));
      }
    }
  }

  private markSurf(samples: PathSample[], closed: boolean, half: number, value: number, curbValue?: number) {
    const m = samples.length;
    const segs = closed ? m : m - 1;
    for (let k = 0; k < segs; k++) {
      const a = samples[k], b = samples[(k + 1) % m];
      const curbing = curbValue !== undefined && Math.abs(a.curv) > 0.006;
      const ext = half + (curbing ? 1.6 : 0);
      const x0 = Math.min(a.x, b.x) - ext, x1 = Math.max(a.x, b.x) + ext;
      const z0 = Math.min(a.z, b.z) - ext, z1 = Math.max(a.z, b.z) + ext;
      for (let gz = Math.floor((z0 + WORLD_HALF) / SURF_RES); gz <= Math.ceil((z1 + WORLD_HALF) / SURF_RES); gz++) {
        for (let gx = Math.floor((x0 + WORLD_HALF) / SURF_RES); gx <= Math.ceil((x1 + WORLD_HALF) / SURF_RES); gx++) {
          if (gx < 0 || gz < 0 || gx >= SURF_N || gz >= SURF_N) continue;
          const x = -WORLD_HALF + (gx + 0.5) * SURF_RES, z = -WORLD_HALF + (gz + 0.5) * SURF_RES;
          const { d } = distPointSeg2D(x, z, a.x, a.z, b.x, b.z);
          const idx = gz * SURF_N + gx;
          if (d <= half) this.surface[idx] = value;
          else if (curbing && d <= ext && this.surface[idx] !== value) this.surface[idx] = curbValue!;
        }
      }
    }
  }

  private rasterSurface() {
    for (const zn of FLATTEN_ZONES) {
      if (!zn.paved) continue;
      const ext = zn.kind === 'rect' ? Math.max(zn.hx!, zn.hz!) : zn.r!;
      for (let gz = Math.floor((zn.cz - ext + WORLD_HALF) / SURF_RES); gz <= Math.ceil((zn.cz + ext + WORLD_HALF) / SURF_RES); gz++) {
        for (let gx = Math.floor((zn.cx - ext + WORLD_HALF) / SURF_RES); gx <= Math.ceil((zn.cx + ext + WORLD_HALF) / SURF_RES); gx++) {
          if (gx < 0 || gz < 0 || gx >= SURF_N || gz >= SURF_N) continue;
          const x = -WORLD_HALF + (gx + 0.5) * SURF_RES, z = -WORLD_HALF + (gz + 0.5) * SURF_RES;
          if (zoneMask(zn, x, z) >= 0.999) this.surface[gz * SURF_N + gx] = Surface.Paved;
        }
      }
    }
    this.markSurf(this.track, true, TRACK_WIDTH / 2, Surface.Track);
  }

  heightAt(x: number, z: number): number {
    const fx0 = (x + WORLD_HALF) / CELL, fz0 = (z + WORLD_HALF) / CELL;
    if (fx0 < 0 || fz0 < 0 || fx0 >= N || fz0 >= N) return -30;
    const i = Math.floor(fx0), j = Math.floor(fz0);
    const fx = fx0 - i, fz = fz0 - j;
    const S = N + 1;
    const ha = this.heights[j * S + i], hb = this.heights[(j + 1) * S + i];
    const hd = this.heights[j * S + i + 1], hc = this.heights[(j + 1) * S + i + 1];
    if (fx + fz <= 1) return ha + (hd - ha) * fx + (hb - ha) * fz;
    return hc + (hb - hc) * (1 - fx) + (hd - hc) * (1 - fz);
  }

  normalAt(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    const e = 1.0;
    const hl = this.heightAt(x - e, z), hr = this.heightAt(x + e, z);
    const hd = this.heightAt(x, z - e), hu = this.heightAt(x, z + e);
    return out.set(hl - hr, 2 * e, hd - hu).normalize();
  }

  surfaceAt(x: number, z: number): Surface {
    const gx = Math.floor((x + WORLD_HALF) / SURF_RES), gz = Math.floor((z + WORLD_HALF) / SURF_RES);
    if (gx >= 0 && gz >= 0 && gx < SURF_N && gz < SURF_N) {
      const s = this.surface[gz * SURF_N + gx];
      if (s) return s as Surface;
    }
    const h = this.heightAt(x, z);
    if (h < WATER_LEVEL - 0.3) return Surface.Water;
    if (h < 2.6) return Surface.Sand;
    return Surface.Grass;
  }

  buildMesh(): THREE.Mesh {
    const S = N + 1;
    const pos = new Float32Array(S * S * 3);
    const col = new Float32Array(S * S * 3);
    const biome = new Float32Array(S * S * 3); // x: canyon/sandstone, y: base tarmac, z: podrace sand
    const n = new THREE.Vector3();
    const c = new THREE.Color();
    const sand = new THREE.Color(0.86, 0.79, 0.63);
    const scrubA = new THREE.Color(0.24, 0.36, 0.17);
    const scrubB = new THREE.Color(0.38, 0.44, 0.22);
    const rock = new THREE.Color(0.38, 0.36, 0.34);
    const redSandstone = new THREE.Color(0.68, 0.40, 0.23);
    const podDirt = new THREE.Color(0.76, 0.58, 0.38);
    const snow = new THREE.Color(0.92, 0.94, 0.96);
    const tarmac = new THREE.Color(0.44, 0.45, 0.46);
    const seabed = new THREE.Color(0.18, 0.36, 0.38);

    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        const k = j * S + i;
        const x = -WORLD_HALF + i * CELL, z = -WORLD_HALF + j * CELL;
        const h = this.heights[k];
        pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
        this.normalAt(x, z, n);
        const v = fbm(x * 0.026, z * 0.026, 3);
        c.copy(scrubA).lerp(scrubB, v);
        if (n.y < 0.84) c.lerp(rock, smoothstep(0.84, 0.60, n.y));
        if (this.canyonMask[k] > 0.04) c.lerp(redSandstone, clamp(this.canyonMask[k] * 1.15, 0, 1));
        if (h > 122) c.lerp(snow, smoothstep(122, 152, h) * smoothstep(0.58, 0.80, n.y));
        if (h < 3.0) c.copy(sand).lerp(seabed, smoothstep(0.2, -10, h));
        if (this.zoneW[k] > 0.35) c.lerp(tarmac, smoothstep(0.35, 0.92, this.zoneW[k]) * 0.82);
        if (this.podTrackW[k] > 0.05) c.lerp(podDirt, smoothstep(0.05, 0.85, this.podTrackW[k]));
        col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
        biome[k * 3] = clamp(this.canyonMask[k], 0, 1);
        biome[k * 3 + 1] = clamp(this.zoneW[k], 0, 1);
        biome[k * 3 + 2] = clamp(this.podTrackW[k], 0, 1);
      }
    }
    const idx = new Uint32Array(N * N * 6);
    let p = 0;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * S + i, b = (j + 1) * S + i, d = j * S + i + 1, cc = (j + 1) * S + i + 1;
        idx[p++] = a; idx[p++] = b; idx[p++] = d;
        idx[p++] = b; idx[p++] = cc; idx[p++] = d;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aBiome', new THREE.BufferAttribute(biome, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();

    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.90, metalness: 0.02 });
    protectCustomShaderMaterial(m);
    m.customProgramCacheKey = () => 'meridian-starwars-island-photoreal-v1';
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uPhotoSand = getTerrainPhotoUniform('tatooine_sand');
      shader.uniforms.uPhotoSandstone = getTerrainPhotoUniform('tatooine_sandstone');
      shader.uniforms.uPhotoBasalt = getTerrainPhotoUniform('sullust_basalt');
      shader.uniforms.uPhotoSnow = getTerrainPhotoUniform('hoth_snow');
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec3 aBiome;
          varying vec3 vMdWorldPos;
          varying vec3 vMdWorldNorm;
          varying vec3 vMdBiome;`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vMdWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vMdWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
          vMdBiome = aBiome;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uPhotoSand;
          uniform sampler2D uPhotoSandstone;
          uniform sampler2D uPhotoBasalt;
          uniform sampler2D uPhotoSnow;
          varying vec3 vMdWorldPos;
          varying vec3 vMdWorldNorm;
          varying vec3 vMdBiome;`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          {
            vec3 wp = vMdWorldPos;
            vec3 wn = normalize(vMdWorldNorm);
            vec3 aw = abs(wn);
            vec2 triUv = (aw.y >= aw.x && aw.y >= aw.z) ? wp.xz : ((aw.x >= aw.z) ? wp.zy : wp.xy);
            mat2 rotM = mat2(0.80, -0.60, 0.60, 0.80);

            vec3 sandDetail = mix(
              texture2D(uPhotoSand, wp.xz * 0.068).rgb,
              texture2D(uPhotoSand, (rotM * wp.xz) * 0.017 + vec2(0.31, 0.19)).rgb,
              0.40
            );
            vec3 rockDetail = mix(
              texture2D(uPhotoSandstone, triUv * 0.045).rgb,
              texture2D(uPhotoBasalt, (rotM * triUv) * 0.022 + vec2(0.14, 0.47)).rgb,
              0.38
            );
            vec3 basaltDetail = mix(
              texture2D(uPhotoBasalt, wp.xz * 0.052).rgb,
              texture2D(uPhotoBasalt, (rotM * wp.xz) * 0.014).rgb,
              0.42
            );

            float h = wp.y;
            float slope = clamp(1.0 - wn.y, 0.0, 1.0);
            float canyonW = clamp(vMdBiome.x, 0.0, 1.0);
            float baseW = clamp(vMdBiome.y, 0.0, 1.0);
            float podW = clamp(vMdBiome.z, 0.0, 1.0);

            // 1. Tropical Adelphi / Scarif Jungle & Coastal Scrub modulated by real photogrammetry soil grain
            vec3 grassPhoto = diffuseColor.rgb * (0.58 + 0.82 * dot(sandDetail, vec3(0.333))) * mix(vec3(1.0), basaltDetail * 1.45, 0.26);

            // 2. Scarif Coral-Sand Atoll Beaches & Wet Shoreline
            float beachMask = 1.0 - smoothstep(1.8, 4.4, h);
            vec3 coralSand = sandDetail * vec3(1.16, 1.09, 0.96);
            float wetShore = 1.0 - smoothstep(-0.2, 1.05, h);
            coralSand *= mix(1.0, 0.62, wetShore);
            vec3 colOut = mix(grassPhoto, coralSand, beachMask);

            // 3. Tri-Planar Sedimentary Sandstone & Volcanic Basalt Cliffs + Podrace Canyon Strata
            float cliffMask = clamp(smoothstep(0.14, 0.38, slope) + canyonW * 0.88, 0.0, 1.0) * (1.0 - podW * 0.85);
            float strata = 0.82 + 0.26 * sin(h * 0.62 + sandDetail.r * 2.4);
            vec3 canyonRock = rockDetail * mix(vec3(0.86, 0.82, 0.78), vec3(1.18, 0.74, 0.48) * strata, canyonW);
            colOut = mix(colOut, canyonRock, cliffMask);

            // 4. High Mountain Snow Cap (> 122 m)
            if (h > 118.0) {
              vec3 snowTex = texture2D(uPhotoSnow, wp.xz * 0.045).rgb;
              float snowM = smoothstep(120.0, 150.0, h) * (1.0 - smoothstep(0.22, 0.46, slope));
              colOut = mix(colOut, snowTex * 1.08, snowM);
            }

            // 5. Adelphi Garrison & Flight Deck Weathered Ferrocrete Base Apron
            if (baseW > 0.05) {
              float slabGrid = step(0.03, fract(wp.x * 0.125)) * step(0.03, fract(wp.z * 0.125));
              vec3 ferrocrete = basaltDetail * vec3(0.86, 0.88, 0.90) * (0.90 + 0.10 * slabGrid);
              colOut = mix(colOut, ferrocrete, smoothstep(0.15, 0.88, baseW) * (1.0 - beachMask));
            }

            // 6. Sun-Baked Compacted Ochre Podrace Canyon Dirt Bed
            if (podW > 0.02) {
              vec3 raceSand = mix(sandDetail, rockDetail, 0.32) * vec3(1.06, 0.84, 0.58);
              colOut = mix(colOut, raceSand, smoothstep(0.05, 0.82, podW));
            }

            diffuseColor.rgb = colOut;
          }`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          {
            float wet = (1.0 - smoothstep(-0.2, 1.0, vMdWorldPos.y)) * 0.55;
            float tarmacSmooth = clamp(vMdBiome.y, 0.0, 1.0) * 0.16;
            roughnessFactor = clamp(0.90 - wet - tarmacSmooth, 0.28, 0.95);
          }`,
        );
    };

    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    return mesh;
  }

  /** Ribbon mesh along a path (Podrace canyon track). */
  static ribbon(samples: PathSample[], closed: boolean, width: number, yOff: number, colorFn: (i: number, side: number) => THREE.Color, edgeOffset = 0): THREE.BufferGeometry {
    const m = samples.length;
    const cnt = closed ? m + 1 : m;
    const pos = new Float32Array(cnt * 2 * 3);
    const col = new Float32Array(cnt * 2 * 3);
    const uv = new Float32Array(cnt * 2 * 2);
    let dist = 0;
    for (let k = 0; k < cnt; k++) {
      const s = samples[k % m];
      if (k > 0) { const pr = samples[(k - 1) % m]; dist += Math.hypot(s.x - pr.x, s.z - pr.z); }
      const rx = -s.hz, rz = s.hx; // left/right normal
      for (let side = 0; side < 2; side++) {
        const off = side === 0 ? -width / 2 - edgeOffset : width / 2 + edgeOffset;
        const o = (k * 2 + side) * 3;
        pos[o] = s.x + rx * off; pos[o + 1] = s.y + yOff; pos[o + 2] = s.z + rz * off;
        const cc = colorFn(k % m, side);
        col[o] = cc.r; col[o + 1] = cc.g; col[o + 2] = cc.b;
        uv[(k * 2 + side) * 2] = side; uv[(k * 2 + side) * 2 + 1] = dist / width;
      }
    }
    const idx: number[] = [];
    for (let k = 0; k < cnt - 1; k++) {
      const a = k * 2, b = k * 2 + 1, c = k * 2 + 2, d = k * 2 + 3;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    if (nrm.count && nrm.getY(0) < 0) {
      for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
      g.setIndex(idx); g.computeVertexNormals();
    }
    return g;
  }
}
