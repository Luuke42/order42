import * as THREE from 'three';
import { addInkOutline, toonMat } from '../core/toon';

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
