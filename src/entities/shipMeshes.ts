import * as THREE from 'three';
import { addInkOutline, toonMat } from '../core/toon';

export interface FoilPivot {
  group: THREE.Group;
  openAngle: number;
  closedAngle: number;
  muzzleObj: THREE.Object3D;
  contrailObj: THREE.Object3D;
  muzzleLocal?: THREE.Vector3;
  muzzleIdx?: number;
}

export interface BuiltShipMesh {
  model: THREE.Group;
  engines: THREE.Mesh[];
  plumes: THREE.Group[];
  plumeOuterMat: THREE.MeshBasicMaterial;
  plumeCoreMat: THREE.MeshBasicMaterial;
  muzzleFlashes: THREE.Group[];
  muzzleOffsets: THREE.Vector3[];
  contrailOffsets: THREE.Vector3[];
  gearHeight: number;
  baseGlowHex: number;
  boostGlowHex: number;
  plumeOuterHex: number;
  plumeCoreHex: number;
  foilPivots?: FoilPivot[];
}

function makePlume(outerG: THREE.BufferGeometry, coreG: THREE.BufferGeometry, outerMat: THREE.Material, coreMat: THREE.Material) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(outerG, outerMat), new THREE.Mesh(coreG, coreMat));
  g.visible = false;
  return g;
}

function makeMuzzleFlash(colorHex: number) {
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const g = new THREE.Group();
  g.add(
    new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), mat),
    new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.54, 6).translate(0, 0.27, 0).rotateX(Math.PI / 2), mat),
  );
  g.visible = false;
  return g;
}

/**
 * 2003 Clone Wars cel-shaded A-Wing Interceptor mesh (+Z forward, +Y up).
 * Compact wedge hull, crimson livery stripes, bubble canopy with pilot,
 * twin wide rear thrusters, canted vertical tail fins, and dual side swivel blasters.
 */
export function buildAWingMesh(): BuiltShipMesh {
  const model = new THREE.Group();
  const cream = toonMat(0xe8e2d6);
  const crimson = toonMat(0xc92a2a);
  const slate = toonMat(0x5d6774);
  const dark = toonMat(0x20252d);
  const glass = new THREE.MeshStandardMaterial({
    color: 0x16364d,
    roughness: 0.08,
    metalness: 0.28,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });
  const helmetM = toonMat(0xf4f6f9);
  const visorM = new THREE.MeshStandardMaterial({ color: 0x0a1018, roughness: 0.08, metalness: 0.9 });

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0x45b8ff,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xd8f5ff,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Iconic sleek RZ-1 wedge arrowhead fuselage (tapers vertically toward a razor nose at +Z)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, 3.45);          // razor nose point
  hullShape.lineTo(0.44, 3.18);
  hullShape.lineTo(1.88, -1.72);      // wide rear shoulder
  hullShape.lineTo(1.48, -2.58);
  hullShape.lineTo(0.45, -2.38);      // rear recess between engines
  hullShape.lineTo(-0.45, -2.38);
  hullShape.lineTo(-1.48, -2.58);
  hullShape.lineTo(-1.88, -1.72);
  hullShape.lineTo(-0.44, 3.18);
  hullShape.closePath();

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
    depth: 0.44,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.11,
    bevelSegments: 2,
  });
  hullGeo.rotateX(Math.PI / 2); // shape +Y -> world +Z, extrude +Z -> world -Y
  hullGeo.translate(0, 0.22, 0);
  // Taper thickness smoothly toward the nose so the A-Wing has its iconic sloped wedge profile
  const hp = hullGeo.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    const z = hp.getZ(i);
    const t = Math.max(0, Math.min(1, (z + 2.58) / 6.05));
    const scaleY = 1.0 - 0.62 * Math.pow(t, 1.15);
    const droop = -0.10 * t;
    hp.setY(i, hp.getY(i) * scaleY + droop);
  }
  hullGeo.computeVertexNormals();
  const hull = new THREE.Mesh(hullGeo, cream);
  addInkOutline(hull, 1.022);
  model.add(hull);

  // Dorsal crimson racing stripes following the sloped wedge top surface
  const stripeShape = new THREE.Shape();
  stripeShape.moveTo(0.24, 2.98);
  stripeShape.lineTo(1.64, -1.64);
  stripeShape.lineTo(1.16, -2.22);
  stripeShape.lineTo(0.16, 2.15);
  stripeShape.closePath();
  for (const s of [-1, 1]) {
    const g = new THREE.ExtrudeGeometry(stripeShape, { depth: 0.03, bevelEnabled: false });
    g.rotateX(Math.PI / 2);
    if (s < 0) g.scale(-1, 1, 1);
    const sp = g.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const z = sp.getZ(i);
      const t = Math.max(0, Math.min(1, (z + 2.58) / 6.05));
      const topY = 0.36 * (1.0 - 0.62 * Math.pow(t, 1.15)) - 0.10 * t + 0.025;
      sp.setY(i, sp.getY(i) + topY);
    }
    g.computeVertexNormals();
    const stripe = new THREE.Mesh(g, crimson);
    model.add(stripe);
  }

  // Forward recessed nose sensor slot + center crimson nose stripe + rear engine cowling deck
  const intake = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.82), dark);
  intake.position.set(0, -0.08, 3.02);
  const noseCap = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.06, 0.42), crimson);
  noseCap.position.set(0, 0.07, 2.75);
  noseCap.rotation.x = 0.09;
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.32, 1.88), slate);
  rearDeck.position.set(0, 0.28, -1.42);
  addInkOutline(rearDeck, 1.03);
  model.add(intake, noseCap, rearDeck);

  // Bubble canopy + pilot silhouette
  const tub = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.26, 1.48), dark);
  tub.position.set(0, 0.32, 0.04);
  const pilotTorso = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.26, 0.28), crimson);
  pilotTorso.position.set(0, 0.44, -0.08);
  const pilotHead = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), helmetM);
  pilotHead.position.set(0, 0.65, -0.04);
  const pilotVisor = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8).scale(0.95, 0.65, 0.85), visorM);
  pilotVisor.position.set(0, 0.65, 0.02);
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.56, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.88, 0.90, 2.15),
    glass,
  );
  canopy.position.set(0, 0.28, 0.10);
  canopy.renderOrder = 2;
  const canopyArc = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.028, 6, 14, Math.PI), dark);
  canopyArc.position.set(0, 0.34, 0.38);
  canopyArc.rotation.x = -0.25;
  model.add(tub, pilotTorso, pilotHead, pilotVisor, canopy, canopyArc);

  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  const contrailOffsets: THREE.Vector3[] = [];

  const plumeOuterG = new THREE.ConeGeometry(0.36, 2.35, 14, 1, true).translate(0, 1.175, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.20, 1.48, 12).translate(0, 0.74, 0).rotateX(-Math.PI / 2);

  for (const side of [-1, 1]) {
    // Twin wide cylindrical engine nacelles
    const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.44, 2.1, 12).rotateX(Math.PI / 2), slate);
    nacelle.position.set(side * 1.05, 0.06, -2.08);
    addInkOutline(nacelle, 1.035);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.36, 0.38, 12).rotateX(Math.PI / 2), dark);
    collar.position.set(side * 1.05, 0.06, -3.16);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.33, 14), new THREE.MeshBasicMaterial({ color: 0x8fdfff }));
    glow.position.set(side * 1.05, 0.06, -3.37);
    glow.rotation.y = Math.PI;
    const plume = makePlume(plumeOuterG, plumeCoreG, plumeOuterMat, plumeCoreMat);
    plume.position.set(side * 1.05, 0.06, -3.36);

    // Iconic canted vertical stabilizer tail fins (swept cleanly backward along -Z, angled outward)
    const finGroup = new THREE.Group();
    finGroup.position.set(side * 1.44, 0.24, -1.90);
    finGroup.rotation.z = side * -0.34;
    const finShape = new THREE.Shape();
    finShape.moveTo(-0.85, 0);     // front base (+Z after rotateY(-PI/2) -> wait: rotateY(PI/2) maps +X -> -Z!)
    finShape.lineTo(0.95, 0);      // rear base (-Z)
    finShape.lineTo(1.22, 1.05);   // swept-back rear tip (-Z)
    finShape.lineTo(0.22, 1.05);   // swept-back front tip
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.08, bevelEnabled: false });
    finGeo.translate(0, 0, -0.04);
    finGeo.rotateY(Math.PI / 2); // +X -> -Z (rear), +Y -> +Y (up)
    const fin = new THREE.Mesh(finGeo, cream);
    addInkOutline(fin, 1.04);

    // Flush crimson tip stripe directly aligned on the fin top edge
    const tipShape = new THREE.Shape();
    tipShape.moveTo(0.01, 0.80);
    tipShape.lineTo(1.15, 0.80);
    tipShape.lineTo(1.22, 1.05);
    tipShape.lineTo(0.22, 1.05);
    tipShape.closePath();
    const tipGeo = new THREE.ExtrudeGeometry(tipShape, { depth: 0.095, bevelEnabled: false });
    tipGeo.translate(0, 0, -0.0475);
    tipGeo.rotateY(Math.PI / 2);
    const finStripe = new THREE.Mesh(tipGeo, crimson);
    finGroup.add(fin, finStripe);

    // Side swivel laser cannon pod + barrel
    const gunMount = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.42, 10).rotateZ(Math.PI / 2), dark);
    gunMount.position.set(side * 1.98, -0.04, -0.58);
    const gunBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.062, 1.95, 8).rotateX(Math.PI / 2), slate);
    gunBarrel.position.set(side * 2.16, -0.04, 0.35);
    const gunTip = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.18, 8).rotateX(Math.PI / 2), crimson);
    gunTip.position.set(side * 2.16, -0.04, 1.32);

    const flash = makeMuzzleFlash(0xff6b5a);
    flash.position.set(side * 2.16, -0.04, 1.48);

    model.add(nacelle, collar, glow, plume, finGroup, gunMount, gunBarrel, gunTip, flash);
    engines.push(glow);
    plumes.push(plume);
    muzzleFlashes.push(flash);
    muzzleOffsets.push(new THREE.Vector3(side * 2.16, -0.04, 1.50));
    contrailOffsets.push(new THREE.Vector3(side * 1.80, 1.22, -2.95));
  }

  // Retractable tricycle landing gear with sleek pads
  const gFront = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.14), dark);
  gFront.position.set(0, -0.56, 1.95);
  const gL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.14), dark);
  gL.position.set(1.08, -0.62, -1.55);
  const gR = gL.clone();
  gR.position.x = -1.08;
  gFront.name = gL.name = gR.name = 'gear';
  model.add(gFront, gL, gR);

  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m.material as THREE.Material).transparent && (m.material as THREE.Material).side !== THREE.BackSide) {
      m.castShadow = true;
    }
  });

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight: 1.05,
    baseGlowHex: 0x70d8ff,
    boostGlowHex: 0xffffff,
    plumeOuterHex: 0x45b8ff,
    plumeCoreHex: 0xd8f5ff,
  };
}

/**
 * 2003 Clone Wars cel-shaded TIE Interceptor mesh (+Z forward, +Y up).
 * Spherical cockpit pod with octagonal viewport, twin side pylons,
 * four forward-swept razor-sharp bent dagger solar wings, and 4 wingtip quad-lasers.
 * Used both as a flyable player ship and for elite enemy squadrons!
 */
export function buildTieInterceptorMesh(opts: { eliteStripe?: boolean } = {}): BuiltShipMesh {
  const model = new THREE.Group();
  const hullGrey = toonMat(0x7c8a98);
  const frameLight = toonMat(0x9aa8b6);
  const solarBlack = toonMat(0x141a22);
  const dark = toonMat(0x232933);
  const redAccent = toonMat(0xb8242a);

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff5a32,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xffd088,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Spherical central cockpit pod
  const pod = new THREE.Mesh(new THREE.SphereGeometry(1.06, 16, 12), hullGrey);
  addInkOutline(pod, 1.03);
  model.add(pod);

  // Iconic octagonal front viewport glass + spoked frame ring
  const vpRing = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.085, 8, 8), frameLight);
  vpRing.position.set(0, 0.04, 0.88);
  vpRing.rotation.z = Math.PI / 8;
  const vpGlass = new THREE.Mesh(new THREE.CircleGeometry(0.60, 8), solarBlack);
  vpGlass.position.set(0, 0.04, 0.90);
  vpGlass.rotation.z = Math.PI / 8;
  const vpCenter = new THREE.Mesh(new THREE.TorusGeometry(0.20, 0.032, 6, 8), frameLight);
  vpCenter.position.set(0, 0.04, 0.92);
  model.add(vpRing, vpGlass, vpCenter);
  for (let i = 0; i < 4; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.045, 0.04), frameLight);
    spoke.position.set(0, 0.04, 0.915);
    spoke.rotation.z = (i * Math.PI) / 4;
    model.add(spoke);
  }

  // Top hatch & lower chin sensor bar
  const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.52, 0.14, 8), dark);
  hatch.position.set(0, 1.03, -0.05);
  const chin = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.24, 0.42), dark);
  chin.position.set(0, -0.84, 0.62);
  model.add(hatch, chin);

  // Rear Twin-Ion-Engine reactor ports (glowing crimson-orange!)
  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const plumeOuterG = new THREE.ConeGeometry(0.20, 1.55, 10, 1, true).translate(0, 0.775, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.11, 0.95, 10).translate(0, 0.475, 0).rotateX(-Math.PI / 2);

  const rearPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 0.28, 8).rotateX(Math.PI / 2), dark);
  rearPlate.position.set(0, 0, -0.98);
  model.add(rearPlate);

  for (const side of [-1, 1]) {
    const port = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.20, 0.24, 10).rotateX(Math.PI / 2), frameLight);
    port.position.set(side * 0.30, 0, -1.12);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.16, 10), new THREE.MeshBasicMaterial({ color: 0xff5a38 }));
    glow.position.set(side * 0.30, 0, -1.25);
    glow.rotation.y = Math.PI;
    const plume = makePlume(plumeOuterG, plumeCoreG, plumeOuterMat, plumeCoreMat);
    plume.position.set(side * 0.30, 0, -1.24);
    model.add(port, glow, plume);
    engines.push(glow);
    plumes.push(plume);
  }

  // Forward-swept Dagger Solar Wing geometry (in XY plane before placement: X = Z forward, Y = height)
  // Upper half dagger panel: starts at mid-wing hub, extends sharply forward (+Z) and slightly back (-Z)
  const daggerShape = new THREE.Shape();
  daggerShape.moveTo(-2.05, 0.0);    // rear hub edge
  daggerShape.lineTo(0.85, 0.0);     // inner V-notch behind nose
  daggerShape.lineTo(3.45, 0.95);    // razor-sharp forward dagger tip!
  daggerShape.lineTo(2.75, 1.48);    // outer bevel tip
  daggerShape.lineTo(-1.35, 1.48);   // rear top edge
  daggerShape.lineTo(-2.15, 0.65);   // rear chamfer
  daggerShape.closePath();

  const frameGeo = new THREE.ExtrudeGeometry(daggerShape, { depth: 0.11, bevelEnabled: false });
  frameGeo.translate(0, 0, -0.055);
  frameGeo.rotateY(-Math.PI / 2); // shape +X -> world +Z (forward), shape +Y -> world +Y (up)

  const panelShape = new THREE.Shape();
  panelShape.moveTo(-1.82, 0.14);
  panelShape.lineTo(0.75, 0.14);
  panelShape.lineTo(3.02, 0.96);
  panelShape.lineTo(2.58, 1.32);
  panelShape.lineTo(-1.24, 1.32);
  panelShape.lineTo(-1.90, 0.62);
  panelShape.closePath();
  const panelGeo = new THREE.ExtrudeGeometry(panelShape, { depth: 0.145, bevelEnabled: false });
  panelGeo.translate(0, 0, -0.0725);
  panelGeo.rotateY(-Math.PI / 2);

  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  const contrailOffsets: THREE.Vector3[] = [];

  for (const side of [-1, 1]) {
    // Hexagonal side pylon arm connecting cockpit to wing hub
    const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 1.65, 6).rotateZ(Math.PI / 2), hullGrey);
    pylon.position.set(side * 1.68, 0, -0.08);
    addInkOutline(pylon, 1.035);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.28, 6).rotateZ(Math.PI / 2), frameLight);
    hub.position.set(side * 2.52, 0, -0.08);
    model.add(pylon, hub);

    // Optional red 181st/elite squadron stripe along the pylon
    if (opts.eliteStripe) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.36, 6).rotateZ(Math.PI / 2), redAccent);
      band.position.set(side * 1.72, 0, -0.08);
      model.add(band);
    }

    // Upper (+1) & Lower (-1) bent inward dagger wing halves
    for (const vert of [-1, 1]) {
      const wingPivot = new THREE.Group();
      wingPivot.position.set(side * 2.56, 0, -0.08);
      // Tilt upper wings inward toward cockpit, lower wings inward too (classic TIE Interceptor silhouette!)
      wingPivot.rotation.z = side * vert * 0.42;

      const fMesh = new THREE.Mesh(frameGeo, opts.eliteStripe && vert > 0 ? frameLight : hullGrey);
      const pMesh = new THREE.Mesh(panelGeo, solarBlack);
      if (vert < 0) {
        fMesh.scale.y = -1;
        pMesh.scale.y = -1;
      }
      addInkOutline(fMesh, 1.02);
      wingPivot.add(fMesh, pMesh);

      // Wingtip laser cannon at the forward dagger tip
      const tipY = vert * 1.12;
      const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.85, 6).rotateX(Math.PI / 2), dark);
      cannon.position.set(0, tipY, 3.25);
      const tipCap = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.14, 6).rotateX(Math.PI / 2), frameLight);
      tipCap.position.set(0, tipY, 3.68);
      wingPivot.add(cannon, tipCap);

      model.add(wingPivot);
      wingPivot.updateMatrixWorld(true);

      // Compute exact world/model-local muzzle & contrail coordinates from the bent wing pivot
      const muzzleLocal = new THREE.Vector3(0, tipY, 3.82).applyMatrix4(wingPivot.matrix);
      const flash = makeMuzzleFlash(0x52ff72);
      flash.position.copy(muzzleLocal);
      model.add(flash);
      muzzleFlashes.push(flash);
      muzzleOffsets.push(muzzleLocal);

      if (vert > 0) {
        const rearTip = new THREE.Vector3(0, 1.48, -1.45).applyMatrix4(wingPivot.matrix);
        contrailOffsets.push(rearTip);
      }
    }
  }

  // Compact ventral landing struts (hidden in flight)
  for (const sx of [-0.75, 0.75]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.9, 0.18), dark);
    leg.position.set(sx, -1.45, 0);
    leg.name = 'gear';
    model.add(leg);
  }

  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m.material as THREE.Material).transparent && (m.material as THREE.Material).side !== THREE.BackSide) {
      m.castShadow = true;
    }
  });

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight: 1.9,
    baseGlowHex: 0xff5a38,
    boostGlowHex: 0xffd088,
    plumeOuterHex: 0xff5a32,
    plumeCoreHex: 0xffe29a,
  };
}

/**
 * 2003 Clone Wars cel-shaded T-65B X-Wing Starfighter mesh (+Z forward, +Y up, ~11.5 m long).
 * Long octagonal tapered ivory nose with Red-Five crimson markings, angular canopy + pilot + glowing console,
 * astromech droid socket behind cockpit, and 4 articulated hinged S-foil wings with turbine engines,
 * cyan-pink plasma plumes, and prong-tipped wingtip KX9 quad-laser cannons.
 */
export function buildXWingMesh(): BuiltShipMesh {
  const model = new THREE.Group();
  const ivory = toonMat(0xebe5d8);
  const panelGrey = toonMat(0xb4bcc6);
  const slate = toonMat(0x616c79);
  const dark = toonMat(0x222730);
  const crimson = toonMat(0xc92a2a);
  const amber = toonMat(0xd99b26);
  const rebelOrange = toonMat(0xd95824);
  const droidDomeM = toonMat(0xe8eef4);
  const droidBlueM = toonMat(0x2864c8);
  const helmetM = toonMat(0xf4f6f9);
  const visorM = new THREE.MeshStandardMaterial({ color: 0x0b1119, roughness: 0.08, metalness: 0.9 });
  const hudM = toonMat(0x162836, { emissive: 0x38d8ff, emissiveIntensity: 0.95 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x16364d,
    roughness: 0.08,
    metalness: 0.28,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  });

  // Cyan-pink fusial thrust plasma plumes
  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff4fa8,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0x98f5ff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Aft octagonal fuselage core & S-foil actuator housing (wings hinge cleanly at x = ±0.58, z = -1.6)
  const aftBody = new THREE.Mesh(new THREE.CylinderGeometry(0.60, 0.72, 4.20, 8).rotateX(Math.PI / 2), ivory);
  aftBody.position.set(0, -0.02, -1.55);
  addInkOutline(aftBody, 1.028);

  const aftTail = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.52, 0.56, 8).rotateX(Math.PI / 2), slate);
  aftTail.position.set(0, -0.02, -3.93);
  addInkOutline(aftTail, 1.03);

  const aftCap = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.42, 0.14, 8).rotateX(Math.PI / 2), dark);
  aftCap.position.set(0, -0.02, -4.24);

  const sFoilHousing = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.50, 3.05), ivory);
  sFoilHousing.position.set(0, -0.02, -1.75);
  addInkOutline(sFoilHousing, 1.026);

  // Dorsal hyperdrive tech deck & power greebles behind astromech
  const dorsalSpine = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.28, 2.45), slate);
  dorsalSpine.position.set(0, 0.50, -2.25);
  addInkOutline(dorsalSpine, 1.03);
  for (let i = 0; i < 4; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.10, 0.24), dark);
    rib.position.set(0, 0.66, -1.42 - i * 0.54);
    model.add(rib);
  }

  // Ventral cargo keel & twin proton-torpedo launcher ports
  const bellyKeel = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.24, 4.55), slate);
  bellyKeel.position.set(0, -0.54, -0.45);
  addInkOutline(bellyKeel, 1.028);
  for (const side of [-1, 1]) {
    const torpTube = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 0.24, 10).rotateX(Math.PI / 2), dark);
    torpTube.position.set(side * 0.19, -0.52, 1.84);
    model.add(torpTube);
  }

  // Long slender octagonal tapered forward nose (+Z forward, total ship length ~11.5 m)
  const fwdNose = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.60, 5.75, 8).rotateX(Math.PI / 2), ivory);
  fwdNose.position.set(0, -0.04, 3.425);
  addInkOutline(fwdNose, 1.028);

  const noseCone = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.28, 0.72, 8).rotateX(Math.PI / 2), panelGrey);
  noseCone.position.set(0, -0.04, 6.66);
  addInkOutline(noseCone, 1.038);

  const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.10, 8, 6), dark);
  noseTip.position.set(0, -0.04, 7.02);

  // Crimson squadron nose band, dorsal racing stripe & lateral cheek chines
  const noseBand = new THREE.Mesh(new THREE.CylinderGeometry(0.358, 0.396, 0.66, 8).rotateX(Math.PI / 2), crimson);
  noseBand.position.set(0, -0.04, 4.95);

  const dorsalNoseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.06, 2.45), crimson);
  dorsalNoseStripe.position.set(0, 0.40, 2.90);
  dorsalNoseStripe.rotation.x = 0.056;

  for (const side of [-1, 1]) {
    const chine = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 5.45), panelGrey);
    chine.position.set(side * 0.42, -0.08, 3.35);
    chine.rotation.y = side * -0.0555;

    const noseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.13, 4.35), crimson);
    noseStripe.position.set(side * 0.40, 0.08, 3.22);
    noseStripe.rotation.y = side * -0.0555;

    const noseTechPatch = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.52), amber);
    noseTechPatch.position.set(side * 0.32, 0.05, 5.58);
    noseTechPatch.rotation.y = side * -0.0555;

    const aftBand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 1.10), crimson);
    aftBand.position.set(side * 0.62, 0.16, -2.65);

    model.add(chine, noseStripe, noseTechPatch, aftBand);
  }

  model.add(aftBody, aftTail, aftCap, sFoilHousing, dorsalSpine, bellyKeel, fwdNose, noseCone, noseTip, noseBand, dorsalNoseStripe);

  // Cockpit interior: tub, seat, glowing targeting computer console & Rebel pilot silhouette
  const cockpitTub = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.32, 1.82), dark);
  cockpitTub.position.set(0, 0.36, 0.45);
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.44, 0.12), dark);
  seatBack.position.set(0, 0.60, -0.10);
  seatBack.rotation.x = -0.14;
  const hudConsole = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.28), hudM);
  hudConsole.position.set(0, 0.54, 1.04);
  hudConsole.rotation.x = -0.35;
  const targetScope = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.12), amber);
  targetScope.position.set(0, 0.63, 0.96);

  const pilotTorso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.30), rebelOrange);
  pilotTorso.position.set(0, 0.52, 0.28);
  const chestBox = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.07), ivory);
  chestBox.position.set(0, 0.53, 0.45);
  const pilotHead = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), helmetM);
  pilotHead.position.set(0, 0.75, 0.30);
  const helmetCrest = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, 0.26), crimson);
  helmetCrest.position.set(0, 0.90, 0.29);
  const pilotVisor = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8).scale(0.95, 0.66, 0.88), visorM);
  pilotVisor.position.set(0, 0.75, 0.37);

  // Faceted X-Wing canopy + structural dark frame arches & windshield rails
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.50, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.84, 0.88, 2.28),
    glass,
  );
  canopy.position.set(0, 0.42, 0.45);
  canopy.renderOrder = 2;

  const frameFwd = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.028, 6, 8, Math.PI), dark);
  frameFwd.position.set(0, 0.44, 0.98);
  frameFwd.rotation.x = -0.36;
  const frameMid = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.028, 6, 8, Math.PI), dark);
  frameMid.position.set(0, 0.44, 0.22);
  frameMid.rotation.x = 0.08;
  const frameSpine = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.04, 1.56), dark);
  frameSpine.position.set(0, 0.85, 0.44);
  frameSpine.rotation.x = 0.05;

  model.add(
    cockpitTub, seatBack, hudConsole, targetScope,
    pilotTorso, chestBox, pilotHead, helmetCrest, pilotVisor,
    canopy, frameFwd, frameMid, frameSpine,
  );

  // Cute dome-head astromech droid socket directly behind cockpit (#e8eef4 dome, #2864c8 cobalt trim, red optical eye)
  const droidGroup = new THREE.Group();
  droidGroup.position.set(0, 0.56, -0.82);
  const droidSocket = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.35, 0.16, 12), slate);
  const droidBody = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.14, 12), droidDomeM);
  droidBody.position.y = 0.08;
  const droidDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.25, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
    droidDomeM,
  );
  droidDome.position.y = 0.13;
  addInkOutline(droidDome, 1.045);
  const droidBand = new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.255, 0.05, 14), droidBlueM);
  droidBand.position.y = 0.15;
  const droidTopCap = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.15, 0.04, 12), droidBlueM);
  droidTopCap.position.y = 0.36;
  const droidEyeMount = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.085, 0.075), droidBlueM);
  droidEyeMount.position.set(0, 0.24, 0.215);
  const droidEye = new THREE.Mesh(
    new THREE.SphereGeometry(0.036, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xff2034 }),
  );
  droidEye.position.set(0, 0.24, 0.258);
  const droidHolo = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.05, 8).rotateX(Math.PI / 2), dark);
  droidHolo.position.set(0.09, 0.20, 0.22);
  droidGroup.add(droidSocket, droidBody, droidDome, droidBand, droidTopCap, droidEyeMount, droidEye, droidHolo);
  model.add(droidGroup);

  // Build positive-winding port (+1) & starboard (-1) swept S-foil wing blade geometries (centered around centroid for crisp ink outlines)
  const makeWingBladeGeo = (side: 1 | -1) => {
    const sh = new THREE.Shape();
    if (side > 0) {
      sh.moveTo(0.0, -1.22);
      sh.lineTo(3.82, -1.16);
      sh.lineTo(3.82, 0.08);
      sh.lineTo(1.18, 0.78);
      sh.lineTo(0.0, 1.05);
    } else {
      sh.moveTo(0.0, 1.05);
      sh.lineTo(-1.18, 0.78);
      sh.lineTo(-3.82, 0.08);
      sh.lineTo(-3.82, -1.16);
      sh.lineTo(0.0, -1.22);
    }
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.09, bevelEnabled: false });
    g.translate(-side * 1.91, 0.14, -0.045);
    g.rotateX(Math.PI / 2); // shape +Y -> +Z forward, centered around (0, 0, 0)
    return g;
  };

  const makeWingStripeGeo = (side: 1 | -1) => {
    const sh = new THREE.Shape();
    if (side > 0) {
      sh.moveTo(1.88, -1.04);
      sh.lineTo(3.18, -1.02);
      sh.lineTo(3.18, 0.16);
      sh.lineTo(1.88, 0.50);
    } else {
      sh.moveTo(-1.88, 0.50);
      sh.lineTo(-3.18, 0.16);
      sh.lineTo(-3.18, -1.02);
      sh.lineTo(-1.88, -1.04);
    }
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.104, bevelEnabled: false });
    g.translate(0, 0, -0.052);
    g.rotateX(Math.PI / 2);
    return g;
  };

  const portBladeGeo = makeWingBladeGeo(1);
  const stbdBladeGeo = makeWingBladeGeo(-1);
  const portStripeGeo = makeWingStripeGeo(1);
  const stbdStripeGeo = makeWingStripeGeo(-1);

  const plumeOuterG = new THREE.ConeGeometry(0.24, 2.25, 12, 1, true).translate(0, 1.125, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.13, 1.42, 10).translate(0, 0.71, 0).rotateX(-Math.PI / 2);

  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  const contrailOffsets: THREE.Vector3[] = [];
  const foilPivots: FoilPivot[] = [];

  // Criss-cross quad order (top-right, bottom-left, top-left, bottom-right) for authentic alternating X-Wing quad fire!
  const foils: [1 | -1, 1 | -1][] = [
    [-1, 1],
    [1, -1],
    [1, 1],
    [-1, -1],
  ];

  for (let idx = 0; idx < foils.length; idx++) {
    const [side, vert] = foils[idx];
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.58, vert * 0.11, -1.60);
    const closedAngle = 0;
    const openAngle = side * vert * 0.24;

    // Swept cel-shaded S-foil wing blade + Red-Five crimson markings + trailing-edge flap panel
    const blade = new THREE.Mesh(side > 0 ? portBladeGeo : stbdBladeGeo, ivory);
    blade.position.set(side * 1.91, 0, -0.14);
    addInkOutline(blade, 1.025);

    const mainStripe = new THREE.Mesh(side > 0 ? portStripeGeo : stbdStripeGeo, crimson);
    const tallyA = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.106, 0.96), crimson);
    tallyA.position.set(side * 3.36, 0, -0.50);
    const tallyB = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.106, 0.90), crimson);
    tallyB.position.set(side * 3.56, 0, -0.53);

    const flapPanel = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.098, 0.28), panelGrey);
    flapPanel.position.set(side * 1.02, 0, -1.04);

    // Cylindrical Incom 4L4 fusial thrust turbine intake + body + aft nozzle + glowing cyan-pink core + additive plume
    const engX = side * 0.58;
    const engY = vert * 0.31;
    const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.31, 0.70, 14).rotateX(Math.PI / 2), ivory);
    cowl.position.set(engX, engY, 0.90);
    addInkOutline(cowl, 1.036);

    const cowlLip = new THREE.Mesh(new THREE.CylinderGeometry(0.316, 0.316, 0.13, 14).rotateX(Math.PI / 2), crimson);
    cowlLip.position.set(engX, engY, 1.20);

    const intakeVoid = new THREE.Mesh(new THREE.CircleGeometry(0.27, 14), new THREE.MeshBasicMaterial({ color: 0x0b0e14 }));
    intakeVoid.position.set(engX, engY, 1.268);
    const intakeSplitter = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.045, 0.07), panelGrey);
    intakeSplitter.position.set(engX, engY, 1.25);
    const intakeCone = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.20, 10).rotateX(Math.PI / 2), slate);
    intakeCone.position.set(engX, engY, 1.28);

    const engBody = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 1.85, 14).rotateX(Math.PI / 2), slate);
    engBody.position.set(engX, engY, -0.375);
    addInkOutline(engBody, 1.035);

    const engCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.304, 0.304, 0.24, 14).rotateX(Math.PI / 2), dark);
    engCollar.position.set(engX, engY, -0.52);

    const nozzleStep = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.28, 0.35, 12).rotateX(Math.PI / 2), dark);
    nozzleStep.position.set(engX, engY, -1.475);

    const aftPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.22, 1.15, 12).rotateX(Math.PI / 2), slate);
    aftPipe.position.set(engX, engY, -2.20);
    addInkOutline(aftPipe, 1.04);

    const nozzleBell = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.23, 0.22, 12).rotateX(Math.PI / 2), dark);
    nozzleBell.position.set(engX, engY, -2.78);

    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.185, 14), new THREE.MeshBasicMaterial({ color: 0xff6eb8 }));
    glow.position.set(engX, engY, -2.90);
    glow.rotation.y = Math.PI;
    const cyanCore = new THREE.Mesh(new THREE.CircleGeometry(0.095, 12), new THREE.MeshBasicMaterial({ color: 0x9ef6ff }));
    cyanCore.position.z = 0.004;
    glow.add(cyanCore);

    const plume = makePlume(plumeOuterG, plumeCoreG, plumeOuterMat, plumeCoreMat);
    plume.position.set(engX, engY, -2.89);

    // Wingtip KX9 laser cannon pod + long barrel + cooling drum + crescent fork prongs
    const tipX = side * 3.84;
    const tipY = vert * 0.09;
    const tipPod = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.115, 1.75, 10).rotateX(Math.PI / 2), ivory);
    tipPod.position.set(tipX, tipY, -0.45);
    addInkOutline(tipPod, 1.045);

    const tipPodBand = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.24, 10).rotateX(Math.PI / 2), crimson);
    tipPodBand.position.set(tipX, tipY, -0.95);

    const barrelSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.086, 0.70, 8).rotateX(Math.PI / 2), slate);
    barrelSleeve.position.set(tipX, tipY, 0.75);

    const barrelShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.054, 2.05, 8).rotateX(Math.PI / 2), panelGrey);
    barrelShaft.position.set(tipX, tipY, 2.05);
    addInkOutline(barrelShaft, 1.07);

    const flashDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.30, 8).rotateX(Math.PI / 2), dark);
    flashDrum.position.set(tipX, tipY, 2.75);

    const muzzleNeedle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.042, 0.38, 8).rotateX(Math.PI / 2), slate);
    muzzleNeedle.position.set(tipX, tipY, 3.22);

    const prongYoke = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.23, 0.06), dark);
    prongYoke.position.set(tipX, tipY, 3.02);
    const prongTop = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.038, 0.38), dark);
    prongTop.position.set(tipX, tipY + 0.10, 3.20);
    const prongBot = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.038, 0.38), dark);
    prongBot.position.set(tipX, tipY - 0.10, 3.20);

    const muzzleLocal = new THREE.Vector3(tipX, tipY, 3.46);
    const flash = makeMuzzleFlash(0xff3b30);
    flash.position.copy(muzzleLocal);

    const muzzleObj = new THREE.Object3D();
    muzzleObj.position.copy(muzzleLocal);

    const contrailLocal = new THREE.Vector3(side * 3.88, tipY, -1.32);
    const contrailObj = new THREE.Object3D();
    contrailObj.position.copy(contrailLocal);

    pivot.add(
      blade, mainStripe, tallyA, tallyB, flapPanel,
      cowl, cowlLip, intakeVoid, intakeSplitter, intakeCone,
      engBody, engCollar, nozzleStep, aftPipe, nozzleBell, glow, plume,
      tipPod, tipPodBand, barrelSleeve, barrelShaft, flashDrum,
      muzzleNeedle, prongYoke, prongTop, prongBot,
      flash, muzzleObj, contrailObj,
    );

    // Default S-foil rotation in open X-Wing attack silhouette so fallback offsets & static previews look iconic
    pivot.rotation.z = openAngle;
    model.add(pivot);
    pivot.updateMatrixWorld(true);

    engines.push(glow);
    plumes.push(plume);
    muzzleFlashes.push(flash);
    muzzleOffsets.push(muzzleLocal.clone().applyMatrix4(pivot.matrix));
    contrailOffsets.push(contrailLocal.clone().applyMatrix4(pivot.matrix));
    foilPivots.push({
      group: pivot,
      openAngle,
      closedAngle,
      muzzleObj,
      contrailObj,
      muzzleLocal: muzzleLocal.clone(),
      muzzleIdx: idx,
    });
  }

  // Retractable tricycle landing gear (direct children of model named 'gear', gearHeight: 1.45)
  const frontGear = new THREE.Group();
  frontGear.name = 'gear';
  const fStrut = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.96, 0.16), dark);
  fStrut.position.set(0, -0.90, 3.10);
  fStrut.rotation.x = 0.12;
  const fPad = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.10, 0.58), slate);
  fPad.position.set(0, -1.40, 3.16);
  frontGear.add(fStrut, fPad);
  model.add(frontGear);

  for (const side of [-1, 1]) {
    const rearGear = new THREE.Group();
    rearGear.name = 'gear';
    const rStrut = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.98, 0.18), dark);
    rStrut.position.set(side * 0.98, -0.90, -1.95);
    rStrut.rotation.z = side * 0.22;
    const rPad = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.11, 0.68), slate);
    rPad.position.set(side * 1.12, -1.395, -1.95);
    rearGear.add(rStrut, rPad);
    model.add(rearGear);
  }

  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m.material as THREE.Material).transparent && (m.material as THREE.Material).side !== THREE.BackSide) {
      m.castShadow = true;
    }
  });

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight: 1.45,
    baseGlowHex: 0xff6eb8,
    boostGlowHex: 0x9ef6ff,
    plumeOuterHex: 0xff4fa8,
    plumeCoreHex: 0x98f5ff,
    foilPivots,
  };
}

/**
 * 2003 Clone Wars cel-shaded BTL-A4 Y-Wing Fighter-Bomber mesh (+Z forward, +Y up, ~12.5 m long).
 * Tapered Gold Squadron (#e6a820) wedge command pod, recessed cockpit + pilot, dorsal rotating twin-barrel
 * ion cannon turret, astromech socket, stripped-down mechanical dorsal spine/piping neck, wide cross-pylon,
 * and twin huge cylindrical outboard engine nacelles with front dome cowlings, ribbed heat-sink vents,
 * sky-blue ion thrusters, and aft thrust-deflector stabilizer vane brackets.
 */
export function buildYWingMesh(): BuiltShipMesh {
  const model = new THREE.Group();
  const ivory = toonMat(0xebe4d4);
  const gold = toonMat(0xe6a820);
  const slate = toonMat(0x6c7582);
  const pipeDark = toonMat(0x3a414b);
  const dark = toonMat(0x1f242c);
  const copper = toonMat(0xb87338);
  const rebelOrange = toonMat(0xd95824);
  const droidDomeM = toonMat(0xe8eef4);
  const helmetM = toonMat(0xf4f6f9);
  const visorM = new THREE.MeshStandardMaterial({ color: 0x0a1018, roughness: 0.08, metalness: 0.9 });
  const hudM = toonMat(0x162836, { emissive: 0x45d8ff, emissiveIntensity: 0.9 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x16364d,
    roughness: 0.08,
    metalness: 0.28,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0x38b6ff,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xdcf7ff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Forward tapered shovel-nose wedge command pod (z = +0.35 to +5.42, centered around z = 2.88 for uniform ink outline)
  const podShape = new THREE.Shape();
  podShape.moveTo(-0.62, 5.42);
  podShape.lineTo(-0.96, 5.04);
  podShape.lineTo(-1.56, 1.65);
  podShape.lineTo(-1.12, 0.35);
  podShape.lineTo(1.12, 0.35);
  podShape.lineTo(1.56, 1.65);
  podShape.lineTo(0.96, 5.04);
  podShape.lineTo(0.62, 5.42);
  podShape.closePath();

  const podGeo = new THREE.ExtrudeGeometry(podShape, {
    depth: 0.56,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.12,
    bevelSegments: 2,
  });
  podGeo.translate(0, -2.88, -0.28);
  podGeo.rotateX(Math.PI / 2);
  const pp = podGeo.attributes.position;
  for (let i = 0; i < pp.count; i++) {
    const zRel = pp.getZ(i);
    const t = Math.max(0, Math.min(1, (zRel + 2.53) / 5.07));
    const scaleY = 1.0 - 0.56 * Math.pow(t, 1.2);
    const droop = -0.08 * t;
    pp.setY(i, pp.getY(i) * scaleY + droop);
  }
  podGeo.computeVertexNormals();
  const cmdPod = new THREE.Mesh(podGeo, ivory);
  cmdPod.position.set(0, 0.10, 2.88);
  addInkOutline(cmdPod, 1.024);
  model.add(cmdPod);

  // Bold Gold Squadron (#e6a820) nose stripes & bevel cheek accents hugging the wedge deck
  for (const side of [1, -1] as const) {
    const qShape = new THREE.Shape();
    if (side > 0) {
      qShape.moveTo(0.84, 1.85);
      qShape.lineTo(1.32, 1.85);
      qShape.lineTo(0.76, 4.92);
      qShape.lineTo(0.28, 5.18);
    } else {
      qShape.moveTo(-0.28, 5.18);
      qShape.lineTo(-0.76, 4.92);
      qShape.lineTo(-1.32, 1.85);
      qShape.lineTo(-0.84, 1.85);
    }
    qShape.closePath();

    const sg = new THREE.ExtrudeGeometry(qShape, { depth: 0.032, bevelEnabled: false });
    sg.rotateX(Math.PI / 2);
    const sp = sg.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const zWorld = sp.getZ(i);
      const t = Math.max(0, Math.min(1, (zWorld - 0.35) / 5.07));
      const topY = 0.10 + 0.42 * (1.0 - 0.56 * Math.pow(t, 1.2)) - 0.08 * t + 0.022;
      sp.setY(i, sp.getY(i) + topY);
    }
    sg.computeVertexNormals();
    model.add(new THREE.Mesh(sg, gold));

    const cheekPatch = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.20, 1.85), gold);
    cheekPatch.position.set(side * 1.26, 0.05, 3.32);
    cheekPatch.rotation.y = side * 0.175;
    model.add(cheekPatch);
  }

  const prowGoldBar = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.07, 0.46), gold);
  prowGoldBar.position.set(0, 0.14, 5.06);
  prowGoldBar.rotation.x = 0.09;

  const prowBumper = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.15, 0.24), dark);
  prowBumper.position.set(0, 0.01, 5.46);
  model.add(prowGoldBar, prowBumper);

  // Recessed dark cockpit canopy + pilot silhouette
  const cockpitTub = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.28, 1.65), dark);
  cockpitTub.position.set(0, 0.38, 2.88);
  const hudConsole = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.15, 0.24), hudM);
  hudConsole.position.set(0, 0.50, 3.44);
  hudConsole.rotation.x = -0.34;
  const pilotTorso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 0.28), rebelOrange);
  pilotTorso.position.set(0, 0.50, 2.76);
  const pilotHead = new THREE.Mesh(new THREE.SphereGeometry(0.175, 10, 8), helmetM);
  pilotHead.position.set(0, 0.72, 2.78);
  const helmetBand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.25), gold);
  helmetBand.position.set(0, 0.86, 2.77);
  const pilotVisor = new THREE.Mesh(new THREE.SphereGeometry(0.155, 10, 8).scale(0.95, 0.65, 0.86), visorM);
  pilotVisor.position.set(0, 0.72, 2.85);

  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.54, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.92, 0.78, 1.82),
    glass,
  );
  canopy.position.set(0, 0.42, 2.88);
  canopy.renderOrder = 2;

  const canopyRoof = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.58), ivory);
  canopyRoof.position.set(0, 0.80, 2.45);
  addInkOutline(canopyRoof, 1.04);
  const canopyArch = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.03, 6, 8, Math.PI), dark);
  canopyArch.position.set(0, 0.43, 3.30);
  canopyArch.rotation.x = -0.35;
  model.add(cockpitTub, hudConsole, pilotTorso, pilotHead, helmetBand, pilotVisor, canopy, canopyRoof, canopyArch);

  // Dorsal rotating twin-barrel ion cannon turret dome behind canopy
  const turretBase = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.50, 0.16, 12), slate);
  turretBase.position.set(0, 0.54, 1.46);
  addInkOutline(turretBase, 1.04);
  const turretDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.36, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
    ivory,
  );
  turretDome.position.set(0, 0.58, 1.46);
  addInkOutline(turretDome, 1.04);
  const turretMantlet = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.26), dark);
  turretMantlet.position.set(0, 0.82, 1.56);
  model.add(turretBase, turretDome, turretMantlet);
  for (const side of [-1, 1]) {
    const ionBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.048, 0.92, 8).rotateX(Math.PI / 2), slate);
    ionBarrel.position.set(side * 0.11, 0.83, 2.02);
    const ionTip = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.14, 8).rotateX(Math.PI / 2), dark);
    ionTip.position.set(side * 0.11, 0.83, 2.48);
    model.add(ionBarrel, ionTip);
  }

  // Astromech droid socket behind the dorsal turret
  const astroSocket = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.33, 0.15, 12), dark);
  astroSocket.position.set(0, 0.50, 0.68);
  const astroDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
    droidDomeM,
  );
  astroDome.position.set(0, 0.56, 0.68);
  addInkOutline(astroDome, 1.045);
  const astroTrim = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.245, 0.048, 12), gold);
  astroTrim.position.set(0, 0.59, 0.68);
  const astroEye = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2234 }));
  astroEye.position.set(0, 0.68, 0.89);
  model.add(astroSocket, astroDome, astroTrim, astroEye);

  // Forward twin chin laser cannons (red-orange bolts, 2 muzzle flashes)
  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  const chinPod = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.18, 0.72), slate);
  chinPod.position.set(0, -0.22, 4.88);
  addInkOutline(chinPod, 1.04);
  model.add(chinPod);
  for (const side of [-1, 1]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.062, 1.15, 8).rotateX(Math.PI / 2), dark);
    barrel.position.set(side * 0.38, -0.23, 5.44);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.16, 8).rotateX(Math.PI / 2), slate);
    tip.position.set(side * 0.38, -0.23, 6.02);
    const flash = makeMuzzleFlash(0xff5a36);
    flash.position.set(side * 0.38, -0.23, 6.18);
    model.add(barrel, tip, flash);
    muzzleFlashes.push(flash);
    muzzleOffsets.push(new THREE.Vector3(side * 0.38, -0.23, 6.20));
  }

  // Exposed dark-grey mechanical dorsal spine / piping neck & central hyperdrive core
  const neckGirder = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.46, 3.15), pipeDark);
  neckGirder.position.set(0, 0.04, -1.18);
  addInkOutline(neckGirder, 1.03);

  const coreDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.42, 2.85, 12).rotateX(Math.PI / 2), slate);
  coreDrum.position.set(0, -0.02, -1.32);
  addInkOutline(coreDrum, 1.03);

  const coreTailCap = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.26, 0.46, 10).rotateX(Math.PI / 2), dark);
  coreTailCap.position.set(0, -0.02, -2.95);
  model.add(neckGirder, coreDrum, coreTailCap);

  for (const side of [-1, 1]) {
    const steelPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 2.95, 8).rotateX(Math.PI / 2), ivory);
    steelPipe.position.set(side * 0.33, 0.34, -1.10);
    const copperPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 2.75, 8).rotateX(Math.PI / 2), copper);
    copperPipe.position.set(side * 0.49, 0.22, -1.15);
    model.add(steelPipe, copperPipe);
  }
  for (let i = 0; i < 6; i++) {
    const frameRib = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.54, 0.13), dark);
    frameRib.position.set(0, 0.05, 0.12 - i * 0.48);
    model.add(frameRib);
  }

  // Sturdy wide transverse cross-pylon (x = ±2.4)
  const crossPylon = new THREE.Mesh(new THREE.BoxGeometry(4.80, 0.34, 1.34), ivory);
  crossPylon.position.set(0, 0.02, -1.35);
  addInkOutline(crossPylon, 1.026);
  const frontSpar = new THREE.Mesh(new THREE.BoxGeometry(4.65, 0.22, 0.24), pipeDark);
  frontSpar.position.set(0, 0.02, -0.60);
  const rearSpar = new THREE.Mesh(new THREE.BoxGeometry(4.65, 0.22, 0.24), pipeDark);
  rearSpar.position.set(0, 0.02, -2.10);
  const pylonPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 4.55, 8).rotateZ(Math.PI / 2), copper);
  pylonPipe.position.set(0, 0.23, -1.05);
  model.add(crossPylon, frontSpar, rearSpar, pylonPipe);

  // Twin huge cylindrical outboard engine nacelles (radius 0.56, length 6.8 m, x = ±2.48)
  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const contrailOffsets: THREE.Vector3[] = [];
  const plumeOuterG = new THREE.ConeGeometry(0.45, 2.85, 14, 1, true).translate(0, 1.425, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.24, 1.80, 12).translate(0, 0.90, 0).rotateX(-Math.PI / 2);

  for (const side of [-1, 1]) {
    const sx = side * 2.48;

    // Gold Squadron pylon band & exposed greeble bay
    const pylonGold = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.37, 1.16), gold);
    pylonGold.position.set(side * 1.48, 0.02, -1.35);
    const pylonVent = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.38, 0.82), dark);
    pylonVent.position.set(side * 0.88, 0.02, -1.35);
    model.add(pylonGold, pylonVent);

    // Front rounded dome cowling (z = +0.10 to +1.21)
    const cowlCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.55, 16).rotateX(Math.PI / 2), ivory);
    cowlCyl.position.set(sx, 0.02, 0.38);
    addInkOutline(cowlCyl, 1.032);

    const cowlGold = new THREE.Mesh(new THREE.CylinderGeometry(0.574, 0.574, 0.32, 16).rotateX(Math.PI / 2), gold);
    cowlGold.position.set(sx, 0.02, 0.24);

    const cowlDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.56, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2),
      ivory,
    );
    cowlDome.position.set(sx, 0.02, 0.65);
    addInkOutline(cowlDome, 1.032);

    const cowlPort = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.14, 14).rotateX(Math.PI / 2), dark);
    cowlPort.position.set(sx, 0.02, 1.15);

    // Forward armored nacelle section + ribbed heat-sink vents (z = -1.95 to +0.11)
    const fwdNacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 2.06, 16).rotateX(Math.PI / 2), ivory);
    fwdNacelle.position.set(sx, 0.02, -0.92);
    addInkOutline(fwdNacelle, 1.03);

    const ventTrench = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.18, 1.24), dark);
    ventTrench.position.set(sx, 0.52, -0.78);
    for (let r = 0; r < 5; r++) {
      const sinkRib = new THREE.Mesh(new THREE.CylinderGeometry(0.578, 0.578, 0.075, 16).rotateX(Math.PI / 2), dark);
      sinkRib.position.set(sx, 0.02, -0.30 - r * 0.24);
      model.add(sinkRib);
    }

    // Aft skeletonized nacelle core + 4 external longitudinal support struts & hoop rings (z = -5.15 to -1.95)
    const aftCore = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.48, 3.20, 14).rotateX(Math.PI / 2), pipeDark);
    aftCore.position.set(sx, 0.02, -3.55);
    addInkOutline(aftCore, 1.032);

    for (const [ox, oy] of [[0.50, 0], [-0.50, 0], [0, 0.50], [0, -0.50]] as const) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 3.24), ivory);
      strut.position.set(sx + ox, 0.02 + oy, -3.55);
      addInkOutline(strut, 1.06);
      model.add(strut);
    }
    for (let h = 0; h < 4; h++) {
      const hoop = new THREE.Mesh(new THREE.CylinderGeometry(0.556, 0.556, 0.14, 16).rotateX(Math.PI / 2), slate);
      hoop.position.set(sx, 0.02, -2.42 - h * 0.80);
      model.add(hoop);
    }

    // Rear thruster bell (nacelle ends at z = -5.59 -> 1.21 - (-5.59) = 6.80 m nacelle length!)
    const thrusterBell = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.48, 0.45, 16).rotateX(Math.PI / 2), dark);
    thrusterBell.position.set(sx, 0.02, -5.37);
    addInkOutline(thrusterBell, 1.035);

    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.43, 16), new THREE.MeshBasicMaterial({ color: 0x72e2ff }));
    glow.position.set(sx, 0.02, -5.61);
    glow.rotation.y = Math.PI;

    const plume = makePlume(plumeOuterG, plumeCoreG, plumeOuterMat, plumeCoreMat);
    plume.position.set(sx, 0.02, -5.60);

    // Iconic twin rear flat stabilizer / thrust-vectoring vane brackets & deflector ring sticking aft behind each nozzle
    for (const vs of [-1, 1]) {
      const vane = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.64, 1.06), ivory);
      vane.position.set(sx + vs * 0.50, 0.02, -5.94);
      addInkOutline(vane, 1.05);
      const vaneTip = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.42, 0.22), slate);
      vaneTip.position.set(sx + vs * 0.50, 0.02, -6.36);
      model.add(vane, vaneTip);
    }
    const deflectorRing = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.048, 6, 12), slate);
    deflectorRing.position.set(sx, 0.02, -6.34);

    model.add(
      cowlCyl, cowlGold, cowlDome, cowlPort,
      fwdNacelle, ventTrench, aftCore,
      thrusterBell, glow, plume, deflectorRing,
    );
    engines.push(glow);
    plumes.push(plume);
    contrailOffsets.push(new THREE.Vector3(sx + side * 0.50, 0.02, -6.45));
  }

  // Retractable tricycle landing gear (direct children of model named 'gear', gearHeight: 1.4)
  const noseGear = new THREE.Group();
  noseGear.name = 'gear';
  const nStrut = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.04, 0.18), dark);
  nStrut.position.set(0, -0.82, 3.55);
  const nPad = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.11, 0.64), slate);
  nPad.position.set(0, -1.345, 3.58);
  noseGear.add(nStrut, nPad);
  model.add(noseGear);

  for (const side of [-1, 1]) {
    const mainGear = new THREE.Group();
    mainGear.name = 'gear';
    const mStrut = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.88, 0.22), dark);
    mStrut.position.set(side * 2.48, -0.90, -2.25);
    const mPad = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.82), slate);
    mPad.position.set(side * 2.48, -1.34, -2.25);
    mainGear.add(mStrut, mPad);
    model.add(mainGear);
  }

  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m.material as THREE.Material).transparent && (m.material as THREE.Material).side !== THREE.BackSide) {
      m.castShadow = true;
    }
  });

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight: 1.4,
    baseGlowHex: 0x62dcff,
    boostGlowHex: 0xffffff,
    plumeOuterHex: 0x38b6ff,
    plumeCoreHex: 0xdcf7ff,
  };
}

/**
 * 2003 Clone Wars cel-shaded TIE/sa Bomber mesh (+Z forward, +Y up).
 * Twin side-by-side cylindrical hull pods — starboard pilot cockpit cylinder (x = -1.15) with 8-spoke
 * octagonal TIE viewport, dorsal hatch & twin chin green lasers, and port ordnance/proton-bomb bay cylinder
 * (x = +1.15) with nose targeting sensor dish, forward bomb-sight blister & ventral bomb-chute bay —
 * joined by a sturdy center bridge yoke and flanked by wide hexagonal pylons & heavy bent-hexagonal solar wings.
 */
export function buildTieBomberMesh(opts: { eliteStripe?: boolean } = {}): BuiltShipMesh {
  const model = new THREE.Group();
  const hullGrey = toonMat(0x8f9aa8);
  const frameLight = toonMat(0xa5b1bf);
  const charcoal = toonMat(0x3a414c);
  const obsidian = toonMat(0x12161e);
  const dark = toonMat(0x1d222b);
  const redAccent = toonMat(0xb8242a);

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff542e,
    transparent: true,
    opacity: 0.54,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xffd28a,
    transparent: true,
    opacity: 0.90,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // ---- Starboard Hull Pod (x = -1.15): Pilot Cockpit Cylinder ----
  const stbdX = -1.15;
  const stbdBody = new THREE.Mesh(new THREE.CylinderGeometry(0.90, 0.90, 3.10, 16).rotateX(Math.PI / 2), hullGrey);
  stbdBody.position.set(stbdX, 0, -0.05);
  addInkOutline(stbdBody, 1.028);

  const stbdFwd = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.90, 0.48, 16).rotateX(Math.PI / 2), hullGrey);
  stbdFwd.position.set(stbdX, 0, 1.74);
  addInkOutline(stbdFwd, 1.03);

  const stbdRear = new THREE.Mesh(new THREE.CylinderGeometry(0.90, 0.70, 0.46, 16).rotateX(Math.PI / 2), charcoal);
  stbdRear.position.set(stbdX, 0, -1.83);
  addInkOutline(stbdRear, 1.03);

  for (const bz of [0.68, -0.78]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.926, 0.926, 0.24, 16).rotateX(Math.PI / 2), charcoal);
    band.position.set(stbdX, 0, bz);
    model.add(band);
  }

  // Classic 8-spoke octagonal TIE front viewport on starboard pod
  const vpRing = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.08, 8, 8), frameLight);
  vpRing.position.set(stbdX, 0.02, 1.97);
  vpRing.rotation.z = Math.PI / 8;
  const vpGlass = new THREE.Mesh(new THREE.CircleGeometry(0.56, 8), obsidian);
  vpGlass.position.set(stbdX, 0.02, 1.99);
  vpGlass.rotation.z = Math.PI / 8;
  const vpCenter = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.032, 6, 8), frameLight);
  vpCenter.position.set(stbdX, 0.02, 2.015);
  vpCenter.rotation.z = Math.PI / 8;
  model.add(stbdBody, stbdFwd, stbdRear, vpRing, vpGlass, vpCenter);
  for (let i = 0; i < 4; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(1.10, 0.044, 0.04), frameLight);
    spoke.position.set(stbdX, 0.02, 2.01);
    spoke.rotation.z = (i * Math.PI) / 4;
    model.add(spoke);
  }

  // Starboard dorsal pilot hatch + twin forward chin green laser cannons (2 muzzle flashes)
  const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.14, 8), charcoal);
  hatch.position.set(stbdX, 0.92, 0.12);
  const hatchCap = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.34, 0.17, 8), frameLight);
  hatchCap.position.set(stbdX, 0.93, 0.12);
  const chinMount = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.22, 0.58), charcoal);
  chinMount.position.set(stbdX, -0.76, 1.56);
  model.add(hatch, hatchCap, chinMount);

  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  for (const s of [-1, 1]) {
    const cx = stbdX + s * 0.21;
    const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.56, 8).rotateX(Math.PI / 2), dark);
    cannon.position.set(cx, -0.78, 2.04);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.064, 0.12, 8).rotateX(Math.PI / 2), frameLight);
    tip.position.set(cx, -0.78, 2.34);
    const flash = makeMuzzleFlash(0x52ff72);
    flash.position.set(cx, -0.78, 2.48);
    model.add(cannon, tip, flash);
    muzzleFlashes.push(flash);
    muzzleOffsets.push(new THREE.Vector3(cx, -0.78, 2.50));
  }

  // ---- Port Hull Pod (x = +1.15): Heavy Ordnance / Proton-Bomb Bay Cylinder ----
  const portX = 1.15;
  const portBody = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 3.24, 16).rotateX(Math.PI / 2), hullGrey);
  portBody.position.set(portX, 0, -0.05);
  addInkOutline(portBody, 1.028);

  const portFwd = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.95, 0.52, 16).rotateX(Math.PI / 2), hullGrey);
  portFwd.position.set(portX, 0, 1.83);
  addInkOutline(portFwd, 1.03);

  const portRear = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.74, 0.46, 16).rotateX(Math.PI / 2), charcoal);
  portRear.position.set(portX, 0, -1.90);
  addInkOutline(portRear, 1.03);

  for (const bz of [0.74, -0.82]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.976, 0.976, 0.28, 16).rotateX(Math.PI / 2), charcoal);
    band.position.set(portX, 0, bz);
    model.add(band);
  }
  const magazineRidge = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.18, 2.55), charcoal);
  magazineRidge.position.set(portX, 0.95, -0.08);
  addInkOutline(magazineRidge, 1.04);

  // Port nose targeting sensor dish + glowing optical spike
  const dishCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.60, 0.14, 14).rotateX(Math.PI / 2), charcoal);
  dishCollar.position.set(portX, 0.10, 2.11);
  const dishFace = new THREE.Mesh(new THREE.CircleGeometry(0.46, 14), obsidian);
  dishFace.position.set(portX, 0.10, 2.185);
  const dishRing = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.034, 6, 12), frameLight);
  dishRing.position.set(portX, 0.10, 2.19);
  const sensorProbe = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.06, 0.36, 8).rotateX(Math.PI / 2), charcoal);
  sensorProbe.position.set(portX, 0.10, 2.32);
  const sensorEye = new THREE.Mesh(new THREE.SphereGeometry(0.044, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  sensorEye.position.set(portX, 0.10, 2.51);

  // Forward underslung bomb-sight blister + ventral proton-bomb chute bay
  const sightBlister = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.28, 0.78), charcoal);
  sightBlister.position.set(portX, -0.74, 1.54);
  addInkOutline(sightBlister, 1.04);
  const sightLens = new THREE.Mesh(new THREE.CircleGeometry(0.10, 10), new THREE.MeshBasicMaterial({ color: 0xff6a28 }));
  sightLens.position.set(portX, -0.74, 1.94);

  const bombChute = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.48, 0.44, 12), charcoal);
  bombChute.position.set(portX, -0.96, -0.15);
  addInkOutline(bombChute, 1.04);
  const bombBayDoor = new THREE.Mesh(new THREE.CircleGeometry(0.40, 12).rotateX(Math.PI / 2), obsidian);
  bombBayDoor.position.set(portX, -1.185, -0.15);
  const bombSeam = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.76), frameLight);
  bombSeam.position.set(portX, -1.18, -0.15);

  model.add(
    portBody, portFwd, portRear, magazineRidge,
    dishCollar, dishFace, dishRing, sensorProbe, sensorEye,
    sightBlister, sightLens, bombChute, bombBayDoor, bombSeam,
  );

  // ---- Center Bridge Yoke (x = 0) ----
  const bridgeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 2.20, 10).rotateZ(Math.PI / 2), charcoal);
  bridgeTube.position.set(0, 0, -0.08);
  addInkOutline(bridgeTube, 1.035);

  const bridgeSaddle = new THREE.Mesh(new THREE.BoxGeometry(1.50, 0.78, 1.88), hullGrey);
  bridgeSaddle.position.set(0, 0.04, -0.08);
  addInkOutline(bridgeSaddle, 1.03);

  const bridgeGreeble = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.18, 1.44), charcoal);
  bridgeGreeble.position.set(0, 0.48, -0.08);

  const torpedoChute = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.21, 1.65, 8).rotateX(Math.PI / 2), charcoal);
  torpedoChute.position.set(-0.18, 0.36, 0.36);
  model.add(bridgeTube, bridgeSaddle, bridgeGreeble, torpedoChute);

  // ---- Twin Rear Crimson-Orange Ion Thrusters + Orange-Red Plumes ----
  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const plumeOuterG = new THREE.ConeGeometry(0.28, 1.95, 12, 1, true).translate(0, 0.975, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.15, 1.22, 10).translate(0, 0.61, 0).rotateX(-Math.PI / 2);

  for (const [podX, rearZ] of [[stbdX, -2.08], [portX, -2.15]] as const) {
    const port = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.24, 12).rotateX(Math.PI / 2), charcoal);
    port.position.set(podX, 0, rearZ);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.26, 12), new THREE.MeshBasicMaterial({ color: 0xff5430 }));
    glow.position.set(podX, 0, rearZ - 0.13);
    glow.rotation.y = Math.PI;
    const plume = makePlume(plumeOuterG, plumeCoreG, plumeOuterMat, plumeCoreMat);
    plume.position.set(podX, 0, rearZ - 0.12);
    model.add(port, glow, plume);
    engines.push(glow);
    plumes.push(plume);
  }

  // ---- Heavy Bent-Hexagonal TIE Bomber Solar Wings & Wide Hexagonal Pylons (x = ±2.9) ----
  const makeSlabGeo = (pts: [number, number][], cy: number, depth: number) => {
    const sh = new THREE.Shape();
    sh.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false });
    g.translate(0, -cy, -depth / 2);
    g.rotateY(-Math.PI / 2); // shape +X -> +Z forward, shape +Y -> +Y up
    return g;
  };

  // Vertical center wing section (y = -0.82..+0.82, z = -2.18..+2.18)
  const midFrameGeo = makeSlabGeo([[-2.18, -0.82], [2.18, -0.82], [2.18, 0.82], [-2.18, 0.82]], 0, 0.14);
  const midPanelGeo = makeSlabGeo([[-1.96, -0.68], [1.96, -0.68], [1.96, 0.68], [-1.96, 0.68]], 0, 0.176);

  // Upper bent trapezoid (y_local = 0..+1.62, centered at cy = +0.81)
  const upFrameGeo = makeSlabGeo([[-2.18, 0], [2.18, 0], [1.38, 1.62], [-1.38, 1.62]], 0.81, 0.14);
  const upPanelGeo = makeSlabGeo([[-1.94, 0.12], [1.94, 0.12], [1.24, 1.46], [-1.24, 1.46]], 0.81, 0.176);

  // Lower bent trapezoid (y_local = -1.62..0, centered at cy = -0.81, strictly CCW so zero negative scales!)
  const loFrameGeo = makeSlabGeo([[-1.38, -1.62], [1.38, -1.62], [2.18, 0], [-2.18, 0]], -0.81, 0.14);
  const loPanelGeo = makeSlabGeo([[-1.24, -1.46], [1.24, -1.46], [1.94, -0.12], [-1.94, -0.12]], -0.81, 0.176);

  const contrailOffsets: THREE.Vector3[] = [];

  for (const side of [-1, 1] as const) {
    // Wide hexagonal outer pylon (tapers outward toward x = ±2.92)
    const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.44, 1.15, 6).rotateZ(-side * (Math.PI / 2)), hullGrey);
    pylon.position.set(side * 2.40, 0, -0.08);
    addInkOutline(pylon, 1.035);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.30, 6).rotateZ(Math.PI / 2), charcoal);
    hub.position.set(side * 2.90, 0, -0.08);
    addInkOutline(hub, 1.04);
    model.add(pylon, hub);

    if (opts.eliteStripe) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.32, 6).rotateZ(Math.PI / 2), redAccent);
      band.position.set(side * 2.42, 0, -0.08);
      model.add(band);
    }

    const wingX = side * 2.96;
    const wingZ = -0.08;

    // Vertical mid-section + horizontal/vertical charcoal structural ribs
    const midFrame = new THREE.Mesh(midFrameGeo, hullGrey);
    midFrame.position.set(wingX, 0, wingZ);
    addInkOutline(midFrame, 1.022);
    const midPanel = new THREE.Mesh(midPanelGeo, obsidian);
    midPanel.position.set(wingX, 0, wingZ);
    const midHorizRib = new THREE.Mesh(new THREE.BoxGeometry(0.195, 0.16, 4.30), charcoal);
    midHorizRib.position.set(wingX, 0, wingZ);
    const midVertRib = new THREE.Mesh(new THREE.BoxGeometry(0.195, 1.60, 0.22), charcoal);
    midVertRib.position.set(wingX, 0, wingZ);
    model.add(midFrame, midPanel, midHorizRib, midVertRib);

    // Upper (+1) & Lower (-1) bent-inward hexagonal wing halves
    for (const vert of [1, -1] as const) {
      const knuckle = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 4.36, 8).rotateX(Math.PI / 2), hullGrey);
      knuckle.position.set(wingX, vert * 0.81, wingZ);
      model.add(knuckle);

      const wingPivot = new THREE.Group();
      wingPivot.position.set(wingX, vert * 0.80, wingZ);
      wingPivot.rotation.z = side * vert * 0.58;

      const fMesh = new THREE.Mesh(vert > 0 ? upFrameGeo : loFrameGeo, opts.eliteStripe && vert > 0 ? frameLight : hullGrey);
      fMesh.position.y = vert * 0.81;
      addInkOutline(fMesh, 1.022);

      const pMesh = new THREE.Mesh(vert > 0 ? upPanelGeo : loPanelGeo, obsidian);
      pMesh.position.y = vert * 0.81;

      const centerRib = new THREE.Mesh(new THREE.BoxGeometry(0.195, 1.56, 0.20), charcoal);
      centerRib.position.y = vert * 0.81;

      // Angled diagonal ribs fanning toward the forward & aft trapezoidal corners
      for (const zs of [-1, 1]) {
        const diagRib = new THREE.Mesh(new THREE.BoxGeometry(0.19, 1.62, 0.13), charcoal);
        diagRib.position.set(0, vert * 0.81, zs * 1.12);
        diagRib.rotation.x = vert * zs * -0.26;
        wingPivot.add(diagRib);
      }

      wingPivot.add(fMesh, pMesh, centerRib);
      model.add(wingPivot);
      wingPivot.updateMatrixWorld(true);

      if (vert > 0) {
        const rearTip = new THREE.Vector3(0, 1.62, -1.38).applyMatrix4(wingPivot.matrix);
        contrailOffsets.push(rearTip);
      }
    }
  }

  // Ventral landing skids (direct children of model named 'gear', gearHeight: 2.35)
  for (const podX of [stbdX, portX]) {
    const skidGroup = new THREE.Group();
    skidGroup.name = 'gear';
    for (const sz of [0.68, -0.78]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.38, 0.18), charcoal);
      leg.position.set(podX, -1.56, sz);
      skidGroup.add(leg);
    }
    const runner = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 2.25), dark);
    runner.position.set(podX, -2.28, -0.05);
    skidGroup.add(runner);
    model.add(skidGroup);
  }

  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m.material as THREE.Material).transparent && (m.material as THREE.Material).side !== THREE.BackSide) {
      m.castShadow = true;
    }
  });

  return {
    model,
    engines,
    plumes,
    plumeOuterMat,
    plumeCoreMat,
    muzzleFlashes,
    muzzleOffsets,
    contrailOffsets,
    gearHeight: 2.35,
    baseGlowHex: 0xff5430,
    boostGlowHex: 0xffd28a,
    plumeOuterHex: 0xff542e,
    plumeCoreHex: 0xffe29a,
  };
}
