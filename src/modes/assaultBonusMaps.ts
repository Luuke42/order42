import * as THREE from 'three';
import { cloneOgModel, loadOgModel, type OgModelKey } from '../entities/openGalaxyModels';
import { createTexturedPlanet, createLowOrbitBackdrop, type OgPlanetId, type OgSkyboxId } from '../fx/celestialBodies';
import { mulberry32 } from '../core/math';

export type BonusAssaultMapId =
  | 'star_forge'
  | 'korriban_orbit'
  | 'asteroid_cove'
  | 'starkiller_base'
  | 'supremacy_battle'
  | 'vong_coruscant'
  | 'vong_worldship';

export interface BonusMapBuildCtx {
  isMobile: boolean;
  era: string;
  createObj: (
    id: string,
    name: string,
    faction: 'alliance' | 'empire',
    pos: THREE.Vector3,
    radius: number,
    maxHp: number,
    group: THREE.Group,
    ticketVal?: number,
    onDestroy?: () => void,
  ) => void;
  registerSphereCollider: (pos: THREE.Vector3, radius: number) => void;
  registerRepairBay: (
    faction: 'alliance' | 'empire',
    shipName: string,
    anchorObj: THREE.Object3D,
    localOffset: THREE.Vector3,
    radius?: number,
  ) => void;
  spawnBreakupWreck: (pos: THREE.Vector3, yaw: number, scale: number) => void;
  setPlanetAnimator: (fn: (t: number) => void) => void;
  setSkyboxAnchor: (obj: THREE.Object3D) => void;
}

function attachOg(
  parent: THREE.Group,
  key: OgModelKey,
  targetSize: number,
  isMobile: boolean,
  onAttached?: (mdl: THREE.Group) => void,
): void {
  const existing = cloneOgModel(key, targetSize);
  if (existing) {
    parent.add(existing);
    onAttached?.(existing);
    return;
  }
  void loadOgModel(key, isMobile).then((loaded) => {
    if (!loaded || !parent.parent) return;
    const c = cloneOgModel(key, targetSize);
    if (!c) return;
    parent.add(c);
    onAttached?.(c);
  });
}

function spawnOgCapital(
  g: THREE.Group,
  ctx: BonusMapBuildCtx,
  opts: {
    id: string;
    name: string;
    key: OgModelKey;
    faction: 'alliance' | 'empire';
    targetSize: number;
    x: number;
    y: number;
    z: number;
    yaw: number;
    hp: number;
    ticketVal?: number;
    hasRepairBay?: boolean;
    turretCount?: number;
    breakupIsd?: boolean;
  },
): THREE.Group {
  const cap = new THREE.Group();
  cap.position.set(opts.x, opts.y, opts.z);
  cap.rotation.y = opts.yaw;
  g.add(cap);
  attachOg(cap, opts.key, opts.targetSize, ctx.isMobile, (mdl) => {
    // Optionally mount A2 heavy turrets along dorsal spine
    const nTur = opts.turretCount ?? (ctx.isMobile ? 2 : 4);
    for (let i = 0; i < nTur; i++) {
      const zOff = (i - (nTur - 1) * 0.5) * (opts.targetSize * 0.16);
      const tKey: OgModelKey = i % 2 === 0 ? 'turret_8' : 'turret_4';
      const tur = cloneOgModel(tKey, Math.max(12, opts.targetSize * 0.045));
      if (tur) {
        tur.position.set(0, opts.targetSize * 0.11, zOff);
        mdl.add(tur);
      }
    }
  });
  ctx.registerSphereCollider(new THREE.Vector3(opts.x, opts.y, opts.z), opts.targetSize * 0.34);
  if (opts.hasRepairBay) {
    ctx.registerRepairBay(opts.faction, opts.name, cap, new THREE.Vector3(0, -opts.targetSize * 0.08, 0), 82);
  }
  const objWorld = new THREE.Vector3(opts.x, opts.y + opts.targetSize * 0.05, opts.z);
  ctx.createObj(
    opts.id,
    opts.name,
    opts.faction,
    objWorld,
    Math.max(46, opts.targetSize * 0.15),
    opts.hp,
    cap,
    opts.ticketVal ?? 6,
    opts.breakupIsd ? () => ctx.spawnBreakupWreck(new THREE.Vector3(opts.x, opts.y, opts.z), opts.yaw, opts.targetSize * 0.0022) : undefined,
  );
  return cap;
}

function addBackdropAndPlanet(
  g: THREE.Group,
  ctx: BonusMapBuildCtx,
  skyKind: OgSkyboxId,
  planetId: OgPlanetId,
  planetPos: THREE.Vector3,
  planetRadius: number,
  clouds: 1 | 2 | 3,
  atmoColor: number,
  rings = false,
): void {
  const sky = createLowOrbitBackdrop(skyKind, 14500);
  g.add(sky);
  ctx.setSkyboxAnchor(sky);

  const planet = createTexturedPlanet({
    id: planetId,
    radius: planetRadius,
    clouds,
    rings,
    atmoColor,
    isMobile: ctx.isMobile,
  });
  planet.group.position.copy(planetPos);
  g.add(planet.group);
  ctx.setPlanetAnimator((t) => planet.update(t));
}

function spawnAsteroidField(
  g: THREE.Group,
  ctx: BonusMapBuildCtx,
  seed: number,
  count: number,
  radiusMin: number,
  radiusMax: number,
  ySpread: number,
): void {
  const rnd = mulberry32(seed);
  const astKeys: readonly OgModelKey[] = ['asteroid_small', 'asteroid_medium', 'asteroid_large', 'asteroid_mega'];
  for (let i = 0; i < count; i++) {
    const ang = rnd() * Math.PI * 2;
    const dist = radiusMin + rnd() * (radiusMax - radiusMin);
    const x = Math.cos(ang) * dist;
    const z = Math.sin(ang) * dist;
    const y = (rnd() - 0.5) * ySpread + 120;
    const key = astKeys[Math.floor(rnd() * astKeys.length)];
    const size = key === 'asteroid_mega' ? 140 : key === 'asteroid_large' ? 85 : key === 'asteroid_medium' ? 48 : 26;
    const rock = new THREE.Group();
    rock.position.set(x, y, z);
    rock.rotation.set(rnd() * Math.PI, rnd() * Math.PI, rnd() * Math.PI);
    g.add(rock);
    attachOg(rock, key, size, ctx.isMobile);
    if (size >= 48) {
      ctx.registerSphereCollider(new THREE.Vector3(x, y, z), size * 0.42);
    }
  }
}

export function buildAssaultBonusMap(
  mapId: BonusAssaultMapId,
  g: THREE.Group,
  ctx: BonusMapBuildCtx,
): void {
  switch (mapId) {
    case 'star_forge': {
      addBackdropAndPlanet(g, ctx, 'desert', 'gaseous01', new THREE.Vector3(-4200, -1400, -5200), 2600, 1, 0xffaa58, false);
      // Giant Rakata Star Forge centerpiece
      spawnOgCapital(g, ctx, {
        id: 'sf-core-1', name: 'Star Forge Reactor Spine', key: 'starforge', faction: 'empire',
        targetSize: 1200, x: 0, y: 260, z: -1250, yaw: 0.15, hp: 620, ticketVal: 10, turretCount: 4,
      });
      spawnOgCapital(g, ctx, {
        id: 'sf-sith-1', name: 'Sith Leviathan flagship', key: 'sith_battlecruiser', faction: 'empire',
        targetSize: 520, x: -720, y: 220, z: -680, yaw: 0.35, hp: 380, ticketVal: 7,
      });
      spawnOgCapital(g, ctx, {
        id: 'sf-sith-2', name: 'Sith Harrower Dreadnought', key: 'sith_destroyer', faction: 'empire',
        targetSize: 480, x: 760, y: 180, z: -760, yaw: -0.32, hp: 360, ticketVal: 7,
      });
      spawnOgCapital(g, ctx, {
        id: 'sf-rep-1', name: 'Republic Hammerhead Cruiser 1', key: 'hammerhead', faction: 'alliance',
        targetSize: 360, x: -460, y: 190, z: 980, yaw: Math.PI - 0.18, hp: 320, ticketVal: 6, hasRepairBay: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'sf-rep-2', name: 'Republic Centurion Flagship', key: 'centurion', faction: 'alliance',
        targetSize: 540, x: 520, y: 240, z: 1050, yaw: Math.PI + 0.2, hp: 410, ticketVal: 8, hasRepairBay: true,
      });
      break;
    }

    case 'korriban_orbit': {
      addBackdropAndPlanet(g, ctx, 'volcanic', 'korriban', new THREE.Vector3(3600, -1600, -4800), 2500, 2, 0xff5a32, false);
      spawnOgCapital(g, ctx, {
        id: 'kor-sith-1', name: 'Sith Dreadnought Dominance', key: 'sith_destroyer', faction: 'empire',
        targetSize: 540, x: -420, y: 260, z: -920, yaw: 0.22, hp: 420, ticketVal: 8,
      });
      spawnOgCapital(g, ctx, {
        id: 'kor-sith-2', name: 'Sith Battlecruiser Harbinger', key: 'sith_battlecruiser', faction: 'empire',
        targetSize: 500, x: 540, y: 180, z: -840, yaw: -0.26, hp: 390, ticketVal: 8,
      });
      spawnOgCapital(g, ctx, {
        id: 'kor-golan', name: 'Sith Orbital Defense Station', key: 'golan2', faction: 'empire',
        targetSize: 340, x: 0, y: 310, z: -1380, yaw: 0, hp: 320, ticketVal: 6,
      });
      spawnOgCapital(g, ctx, {
        id: 'kor-rep-1', name: 'Republic Hammerhead Vanguard', key: 'hammerhead', faction: 'alliance',
        targetSize: 380, x: 0, y: 200, z: 1020, yaw: Math.PI, hp: 350, ticketVal: 7, hasRepairBay: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'kor-rep-2', name: 'Republic Centurion Striker', key: 'centurion', faction: 'alliance',
        targetSize: 510, x: -640, y: 240, z: 880, yaw: Math.PI - 0.3, hp: 380, ticketVal: 7, hasRepairBay: true,
      });
      break;
    }

    case 'asteroid_cove': {
      addBackdropAndPlanet(g, ctx, 'sky_clouds01', 'moon01', new THREE.Vector3(-4800, 900, -5600), 2100, 1, 0x70b8ff, true);
      // Giant hollowed Pirate/Rebel Asteroid Cove + Golan defense platforms & imperial blockade
      const coveAnchor = new THREE.Group();
      coveAnchor.position.set(0, 140, 1280);
      g.add(coveAnchor);
      attachOg(coveAnchor, 'asteroid_cove', 720, ctx.isMobile);
      ctx.registerSphereCollider(new THREE.Vector3(0, 140, 1280), 240);

      spawnOgCapital(g, ctx, {
        id: 'ac-reb-quasar', name: 'Quasar Fire Carrier Phoenix', key: 'quasar_fire', faction: 'alliance',
        targetSize: 380, x: -420, y: 190, z: 960, yaw: Math.PI - 0.14, hp: 340, ticketVal: 6, hasRepairBay: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'ac-reb-pelta', name: 'Pelta Frigate Phoenix Home', key: 'pelta_phoenix', faction: 'alliance',
        targetSize: 310, x: 480, y: 170, z: 920, yaw: Math.PI + 0.18, hp: 300, ticketVal: 6, hasRepairBay: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'ac-imp-vic1', name: 'Victory-I Destroyer Dominator', key: 'victory1', faction: 'empire',
        targetSize: 640, x: -480, y: 240, z: -1020, yaw: 0.24, hp: 430, ticketVal: 8, breakupIsd: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'ac-imp-interdictor', name: 'Immobilizer 418 Cruiser', key: 'immobilizer418', faction: 'empire',
        targetSize: 520, x: 540, y: 210, z: -1120, yaw: -0.22, hp: 390, ticketVal: 7, breakupIsd: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'ac-imp-golan', name: 'Golan III Defense Platform', key: 'golan3', faction: 'empire',
        targetSize: 390, x: 0, y: 280, z: -680, yaw: 0, hp: 340, ticketVal: 6,
      });
      spawnAsteroidField(g, ctx, 7731, ctx.isMobile ? 28 : 54, 420, 2100, 560);
      break;
    }

    case 'starkiller_base': {
      addBackdropAndPlanet(g, ctx, 'snow', 'snow01', new THREE.Vector3(3800, -1100, -4900), 2200, 2, 0x8ad4ff, false);
      spawnOgCapital(g, ctx, {
        id: 'skb-oscillator', name: 'Starkiller Thermal Oscillator', key: 'starkiller_base', faction: 'empire',
        targetSize: 1150, x: 0, y: 120, z: -1350, yaw: 0, hp: 650, ticketVal: 12,
      });
      spawnOgCapital(g, ctx, {
        id: 'skb-fin-1', name: 'Resurgent-Class Finalizer', key: 'finalizer', faction: 'empire',
        targetSize: 780, x: -780, y: 290, z: -680, yaw: 0.25, hp: 460, ticketVal: 8, breakupIsd: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'skb-fin-2', name: 'Resurgent-Class Steadfast', key: 'finalizer', faction: 'empire',
        targetSize: 720, x: 820, y: 240, z: -740, yaw: -0.22, hp: 440, ticketVal: 8, breakupIsd: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'skb-res-1', name: 'Resistance Pelta Command Ship', key: 'pelta_phoenix', faction: 'alliance',
        targetSize: 340, x: -380, y: 200, z: 1080, yaw: Math.PI - 0.12, hp: 330, ticketVal: 7, hasRepairBay: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'skb-res-2', name: 'Resistance Quasar Support Carrier', key: 'quasar_fire', faction: 'alliance',
        targetSize: 400, x: 460, y: 210, z: 1120, yaw: Math.PI + 0.16, hp: 360, ticketVal: 7, hasRepairBay: true,
      });
      break;
    }

    case 'supremacy_battle': {
      addBackdropAndPlanet(g, ctx, 'gasgiant01', 'gaseous02', new THREE.Vector3(-4200, -1350, -5200), 2550, 3, 0xffc078, true);
      spawnOgCapital(g, ctx, {
        id: 'sup-dreadnought', name: 'Mega-Class SSD Supremacy', key: 'supremacy', faction: 'empire',
        targetSize: 1650, x: 0, y: 240, z: -1350, yaw: 0, hp: 740, ticketVal: 14, turretCount: 6,
      });
      spawnOgCapital(g, ctx, {
        id: 'sup-fin-l', name: 'Finalizer Escort Left', key: 'finalizer', faction: 'empire',
        targetSize: 680, x: -980, y: 210, z: -680, yaw: 0.18, hp: 410, ticketVal: 7, breakupIsd: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'sup-fin-r', name: 'Finalizer Escort Right', key: 'finalizer', faction: 'empire',
        targetSize: 680, x: 980, y: 260, z: -720, yaw: -0.18, hp: 410, ticketVal: 7, breakupIsd: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'sup-res-1', name: 'Resistance Heavy Carrier Raddus II', key: 'quasar_fire', faction: 'alliance',
        targetSize: 460, x: 0, y: 190, z: 1150, yaw: Math.PI, hp: 420, ticketVal: 9, hasRepairBay: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'sup-res-2', name: 'Resistance Frigate Ninka', key: 'pelta_phoenix', faction: 'alliance',
        targetSize: 330, x: -580, y: 170, z: 980, yaw: Math.PI - 0.25, hp: 320, ticketVal: 6, hasRepairBay: true,
      });
      break;
    }

    case 'vong_coruscant': {
      addBackdropAndPlanet(g, ctx, 'coruscant', 'coruscant', new THREE.Vector3(0, -3200, -4200), 2750, 2, 0xff9254, false);
      spawnOgCapital(g, ctx, {
        id: 'vc-world-kor', name: 'Yuuzhan Vong Kor Chokk Dreadnought', key: 'vong_dreadnought', faction: 'empire',
        targetSize: 980, x: 0, y: 280, z: -1180, yaw: 0.08, hp: 560, ticketVal: 10,
      });
      spawnOgCapital(g, ctx, {
        id: 'vc-miid-1', name: 'Miid Ro\'ik Warship 1', key: 'vong_miid_roik', faction: 'empire',
        targetSize: 640, x: -680, y: 220, z: -760, yaw: 0.28, hp: 400, ticketVal: 7,
      });
      spawnOgCapital(g, ctx, {
        id: 'vc-matalok', name: 'Matalok Assault Cruiser', key: 'vong_matalok', faction: 'empire',
        targetSize: 520, x: 720, y: 180, z: -820, yaw: -0.26, hp: 370, ticketVal: 7,
      });
      spawnOgCapital(g, ctx, {
        id: 'vc-nr-vic2', name: 'New Republic Errant Venture (VSD-II)', key: 'victory2', faction: 'alliance',
        targetSize: 660, x: -460, y: 220, z: 1020, yaw: Math.PI - 0.14, hp: 440, ticketVal: 8, hasRepairBay: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'vc-nr-quasar', name: 'New Republic Carrier Lusankya Tender', key: 'quasar_fire', faction: 'alliance',
        targetSize: 420, x: 520, y: 190, z: 1080, yaw: Math.PI + 0.18, hp: 380, ticketVal: 7, hasRepairBay: true,
      });
      break;
    }

    case 'vong_worldship': {
      addBackdropAndPlanet(g, ctx, 'desert', 'narshadda', new THREE.Vector3(-4200, -1500, -5400), 2550, 2, 0xffb864, false);
      spawnOgCapital(g, ctx, {
        id: 'vw-worldship', name: 'Yuuzhan Vong Baanu Miir Worldship', key: 'vong_worldship', faction: 'empire',
        targetSize: 1550, x: 0, y: 220, z: -1350, yaw: 0.04, hp: 740, ticketVal: 14,
      });
      spawnOgCapital(g, ctx, {
        id: 'vw-yammka', name: 'Yammka Bioship Station', key: 'vong_station', faction: 'empire',
        targetSize: 540, x: -820, y: 270, z: -720, yaw: 0.34, hp: 400, ticketVal: 7,
      });
      spawnOgCapital(g, ctx, {
        id: 'vw-frigate', name: 'Uro-ik V\'alh Heavy Frigate', key: 'vong_heavy_frigate', faction: 'empire',
        targetSize: 480, x: 800, y: 180, z: -760, yaw: -0.32, hp: 370, ticketVal: 7,
      });
      spawnOgCapital(g, ctx, {
        id: 'vw-nr-1', name: 'New Republic Victory-II Destroyer', key: 'victory2', faction: 'alliance',
        targetSize: 640, x: 0, y: 210, z: 1120, yaw: Math.PI, hp: 440, ticketVal: 8, hasRepairBay: true,
      });
      spawnOgCapital(g, ctx, {
        id: 'vw-nr-2', name: 'New Republic Pelta Hospital Frigate', key: 'pelta_phoenix', faction: 'alliance',
        targetSize: 330, x: -560, y: 170, z: 960, yaw: Math.PI - 0.24, hp: 320, ticketVal: 6, hasRepairBay: true,
      });
      spawnAsteroidField(g, ctx, 9912, ctx.isMobile ? 16 : 32, 650, 1950, 480);
      break;
    }
  }
}
