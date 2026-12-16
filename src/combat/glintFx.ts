import * as THREE from 'three';
import type { GroundEnemy } from '../ai/enemies';

export type GlintKind = 'blue' | 'red' | 'gold';

const _texCache: Partial<Record<GlintKind, THREE.CanvasTexture>> = {};

/**
 * Procedural additive 4-point samurai star-glint canvas texture (cached once per color).
 * ZERO dynamic THREE.PointLight allocations (AGENTS.md Rule 1 compliant).
 */
export function getGlintTexture(kind: GlintKind): THREE.CanvasTexture {
  const existing = _texCache[kind];
  if (existing) return existing;

  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;

  const coreCol = kind === 'blue' ? '#ffffff' : kind === 'red' ? '#fff4e6' : '#ffffff';
  const midCol = kind === 'blue' ? '#58e0ff' : kind === 'red' ? '#ff3842' : '#ffe272';
  const outerCol = kind === 'blue' ? 'rgba(24,148,255,0)' : kind === 'red' ? 'rgba(255,28,36,0)' : 'rgba(255,168,36,0)';

  ctx.clearRect(0, 0, size, size);

  // Soft radial halo
  const rg = ctx.createRadialGradient(half, half, 2, half, half, half * 0.94);
  rg.addColorStop(0.0, coreCol);
  rg.addColorStop(0.18, midCol);
  rg.addColorStop(0.52, kind === 'blue' ? 'rgba(72,216,255,0.34)' : kind === 'red' ? 'rgba(255,48,58,0.38)' : 'rgba(255,216,96,0.36)');
  rg.addColorStop(1.0, outerCol);
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, size, size);

  // Crisp 4-point samurai glint rays (horizontal & vertical needles)
  const drawRay = (angle: number, len: number, width: number, alpha: number) => {
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(angle);
    const lg = ctx.createLinearGradient(-len, 0, len, 0);
    lg.addColorStop(0.0, outerCol);
    lg.addColorStop(0.42, midCol);
    lg.addColorStop(0.5, coreCol);
    lg.addColorStop(0.58, midCol);
    lg.addColorStop(1.0, outerCol);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(-len, 0);
    ctx.quadraticCurveTo(0, -width, len, 0);
    ctx.quadraticCurveTo(0, width, -len, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  drawRay(0, half * 0.98, 6.5, 0.95);
  drawRay(Math.PI * 0.5, half * 0.98, 6.5, 0.95);
  drawRay(Math.PI * 0.25, half * 0.62, 3.8, 0.65);
  drawRay(-Math.PI * 0.25, half * 0.62, 3.8, 0.65);

  // Inner bright ring
  ctx.save();
  ctx.strokeStyle = coreCol;
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(half, half, 13, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  _texCache[kind] = tex;
  return tex;
}

/** Create a pooled additive 3D glint sprite (blue = parryable, red = unblockable, gold = perfect riposte). */
export function makeGlintSprite(kind: GlintKind): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: getGlintTexture(kind),
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(0.01, 0.01, 1);
  spr.visible = false;
  spr.renderOrder = 24;
  return spr;
}

/** Update a pair of Blue/Red 3D glint sprites on an enemy during attack windup. */
export function syncEnemyGlintSprites(
  blueSpr: THREE.Sprite,
  redSpr: THREE.Sprite,
  glint: 'blue' | 'red' | null,
  progress: number,
  pulseT: number,
): void {
  if (!glint) {
    blueSpr.visible = false;
    redSpr.visible = false;
    return;
  }
  const activeSpr = glint === 'red' ? redSpr : blueSpr;
  const otherSpr = glint === 'red' ? blueSpr : redSpr;
  otherSpr.visible = false;
  activeSpr.visible = true;

  // Sharp flash pop at telegraph onset, then tight rhythmic pulse into impact
  const onset = progress < 0.28 ? Math.sin((progress / 0.28) * Math.PI * 0.5) : 1.0;
  const tail = progress > 0.78 ? Math.max(0.2, 1 - (progress - 0.78) / 0.24) : 1.0;
  const shimmer = 0.88 + 0.22 * Math.sin(pulseT * 38);
  const scale = (glint === 'red' ? 1.58 : 1.38) * (0.45 + 0.72 * onset) * shimmer;
  activeSpr.scale.set(scale, scale, 1);
  const mat = activeSpr.material as THREE.SpriteMaterial;
  mat.opacity = Math.min(1, (0.35 + 0.65 * onset) * tail);
  mat.rotation = pulseT * (glint === 'red' ? 3.2 : 2.1);
}

export interface StanceRecommendation {
  stance: number;
  target: GroundEnemy | null;
  reason: string;
}

/**
 * Ghost of Tsushima dynamic counter-stance recommender:
 * - Single-blade saber duelist -> 0 (Stone / Form II Makashi)
 * - Isolated Stormtrooper / Scout / single blaster -> 1 (Water / Form III Soresu)
 * - Double-blade / spinning ring-blade Inquisitor or heavy melee brute -> 2 (Wind / Form IV-V Ataru-Shien)
 * - Battle Droid squads, heavy armor, OR >= 2 hostile ranged shooters within 18m -> 3 (Moon / Form VII Vaapad-Djem So)
 */
export function getRecommendedStance(
  playerPos: THREE.Vector3,
  enemies: readonly GroundEnemy[],
  focusTarget?: GroundEnemy | null,
): StanceRecommendation {
  let rangedCountNear = 0;
  let nearest: GroundEnemy | null = null;
  let nearestD2 = 18 * 18;

  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!e.alive) continue;
    const dx = e.pos.x - playerPos.x;
    const dz = e.pos.z - playerPos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 <= 18 * 18) {
      if (e.kind === 'droid') rangedCountNear++;
      if (d2 < nearestD2) {
        nearestD2 = d2;
        nearest = e;
      }
    }
  }

  const target = focusTarget && focusTarget.alive && focusTarget.pos.distanceToSquared(playerPos) <= 24 * 24
    ? focusTarget
    : nearest;

  if (!target) {
    return { stance: 0, target: null, reason: '' };
  }

  // Explicit double-blade / brute tag -> Wind (2)
  if (target.isDoubleBlade || target.counterStance === 2) {
    return { stance: 2, target, reason: 'WIND RECOM.' };
  }
  // Explicit single-blade saber duelist -> Stone (0)
  if (target.kind === 'duelist' || target.counterStance === 0) {
    return { stance: 0, target, reason: 'STONE RECOM.' };
  }
  // Heavy armor / battle droids / >= 2 clustered ranged shooters within 18m -> Moon (3)
  if (target.kind === 'atst' || target.counterStance === 3 || (target.kind === 'droid' && rangedCountNear >= 2)) {
    return { stance: 3, target, reason: 'MOON RECOM.' };
  }
  // Isolated blaster trooper / shield -> Water (1)
  return { stance: 1, target, reason: 'WATER RECOM.' };
}
