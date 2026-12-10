import * as THREE from 'three';
import { addInkOutline, toonMat } from '../core/toon';
import type { BuiltShipMesh, FoilPivot } from './shipMeshes';

/**
 * 2003 Clone Wars cel-shaded ARC-170 Heavy Clone Starfighter (+Z forward, +Y up):
 * - Broad delta-swept main wings with 4 articulated split outer S-foil wing flaps
 * - Long sleek ivory/crimson Republic nose with forward cheek fins
 * - Triple tandem cockpit canopy (pilot + co-pilot + rear tail gunner) + astromech dome
 * - Twin massive inboard cylindrical turbine nacelles + glowing cyan-orange plasma plumes
 * - Dual heavy wingtip laser cannons (crimson bolts) + retractable landing gear
 */
export function buildArc170Mesh(): BuiltShipMesh {
  const model = new THREE.Group();
  const ivory = toonMat(0xeae6dc);
  const crimson = toonMat(0xb82428);
  const slate = toonMat(0x5b6472);
  const dark = toonMat(0x20252e);
  const glass = new THREE.MeshStandardMaterial({
    color: 0x16344a, roughness: 0.08, metalness: 0.3, transparent: true, opacity: 0.5, depthWrite: false,
  });

  const plumeOuterMat = new THREE.MeshBasicMaterial({
    color: 0x45c4ff, transparent: true, opacity: 0.58, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const plumeCoreMat = new THREE.MeshBasicMaterial({
    color: 0xe6f8ff, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xff6a50, transparent: true, opacity: 0.94, blending: THREE.AdditiveBlending, depthWrite: false,
  });

  // Central elongated heavy fuselage + tapered nose
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.92, 7.8), ivory);
  body.position.set(0, 0.05, 0.2);
  addInkOutline(body, 1.02);
  const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.72, 3.6, 6).rotateX(Math.PI / 2), ivory);
  nose.position.set(0, -0.02, 5.8);
  addInkOutline(nose, 1.025);
  const noseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.14, 4.4), crimson);
  noseStripe.position.set(0, 0.49, 4.4);
  const noseTip = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.9), dark);
  noseTip.position.set(0, -0.04, 7.6);
  // Characteristic forward ARC-170 vertical nose twin sensor fins
  for (const s of [-1, 1]) {
    const nf = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.52, 2.2), crimson);
    nf.position.set(s * 0.54, 0.26, 4.65);
    nf.rotation.z = s * -0.18;
    model.add(nf);
  }
  // Long triple tandem canopy + astromech socket
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.64, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.86, 0.78, 3.3),
    glass,
  );
  canopy.position.set(0, 0.48, 0.85);
  canopy.renderOrder = 2;
  const canopyFrame = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.08, 3.9), dark);
  canopyFrame.position.set(0, 0.92, 0.85);
  const droidDome = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), toonMat(0x2864c8));
  droidDome.position.set(0, 0.52, -1.65);
  // Rear tail gunner bubble
  const tailGun = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.3, 8).rotateX(Math.PI / 2), dark);
  tailGun.position.set(0, 0.22, -4.15);
  model.add(body, nose, noseStripe, noseTip, canopy, canopyFrame, droidDome, tailGun);

  const engines: THREE.Mesh[] = [];
  const plumes: THREE.Group[] = [];
  const muzzleFlashes: THREE.Group[] = [];
  const muzzleOffsets: THREE.Vector3[] = [];
  const contrailOffsets: THREE.Vector3[] = [];
  const foilPivots: FoilPivot[] = [];

  const plumeOuterG = new THREE.ConeGeometry(0.56, 3.0, 14, 1, true).translate(0, 1.5, 0).rotateX(-Math.PI / 2);
  const plumeCoreG = new THREE.ConeGeometry(0.30, 1.85, 12).translate(0, 0.925, 0).rotateX(-Math.PI / 2);

  for (const side of [-1, 1]) {
    // Huge cylindrical inboard turbine engines
    const intake = new THREE.Mesh(new THREE.CylinderGeometry(0.64, 0.68, 4.6, 14).rotateX(Math.PI / 2), slate);
    intake.position.set(side * 1.58, 0.08, -1.35);
    addInkOutline(intake, 1.03);
    const cowlRing = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.64, 0.45, 14).rotateX(Math.PI / 2), crimson);
    cowlRing.position.set(side * 1.58, 0.08, 0.95);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.52, 14), new THREE.MeshBasicMaterial({ color: 0x82e6ff }));
    glow.position.set(side * 1.58, 0.08, -3.68);
    glow.rotation.y = Math.PI;
    const plume = new THREE.Group();
    plume.position.set(side * 1.58, 0.08, -3.66);
    plume.add(new THREE.Mesh(plumeOuterG, plumeOuterMat), new THREE.Mesh(plumeCoreG, plumeCoreMat));
    plume.visible = false;

    // Broad swept main wing + massive wingtip heavy blaster cannon
    const mainWing = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.18, 2.75), ivory);
    mainWing.position.set(side * 4.5, 0.02, -0.85);
    mainWing.rotation.y = side * -0.18;
    addInkOutline(mainWing, 1.02);
    const wingStripe = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.20, 2.5), crimson);
    wingStripe.position.set(side * 5.2, 0.03, -0.95);
    wingStripe.rotation.y = side * -0.18;

    const cannonBody = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 3.6, 10).rotateX(Math.PI / 2), dark);
    cannonBody.position.set(side * 7.45, 0.02, 0.55);
    const cannonTip = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.9, 8).rotateX(Math.PI / 2), slate);
    cannonTip.position.set(side * 7.45, 0.02, 3.15);

    const flash = new THREE.Group();
    flash.position.set(side * 7.45, 0.02, 4.18);
    flash.add(
      new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), flashMat),
      new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.72, 6).translate(0, 0.36, 0).rotateX(Math.PI / 2), flashMat),
    );
    flash.visible = false;

    model.add(intake, cowlRing, glow, plume, mainWing, wingStripe, cannonBody, cannonTip, flash);
    engines.push(glow);
    plumes.push(plume);
    muzzleFlashes.push(flash);
    muzzleOffsets.push(new THREE.Vector3(side * 7.45, 0.02, 4.2));
    contrailOffsets.push(new THREE.Vector3(side * 7.5, 0.02, -1.8));

    // Articulated upper & lower split S-foil stabilizer flaps on each wing!
    for (const vert of [1, -1]) {
      const piv = new THREE.Group();
      piv.position.set(side * 2.4, vert * 0.14, -1.4);
      const flap = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.09, 1.65), ivory);
      flap.position.set(side * 1.95, 0, -0.1);
      flap.rotation.y = side * -0.14;
      addInkOutline(flap, 1.03);
      const fStripe = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.105, 1.5), crimson);
      fStripe.position.set(side * 2.5, 0, -0.15);
      fStripe.rotation.y = side * -0.14;
      const tipObj = new THREE.Object3D();
      tipObj.position.set(side * 5.05, 0, 5.55);
      const cObj = new THREE.Object3D();
      cObj.position.set(side * 3.85, 0, -0.5);
      piv.add(flap, fStripe, tipObj, cObj);
      model.add(piv);
      foilPivots.push({
        group: piv,
        closedAngle: 0,
        openAngle: side * vert * 0.32,
        muzzleObj: tipObj,
        contrailObj: cObj,
      });
    }
  }

  // Retractable tricycle landing gear
  const gF = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.05, 0.2), dark); gF.position.set(0, -0.92, 3.6);
  const gL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.05, 0.2), dark); gL.position.set(1.8, -0.92, -1.8);
  const gR = gL.clone(); gR.position.x = -1.8;
  gF.name = gL.name = gR.name = 'gear';
  model.add(gF, gL, gR);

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
    foilPivots,
    gearHeight: 1.48,
    baseGlowHex: 0x70dcff,
    boostGlowHex: 0xffffff,
    plumeOuterHex: 0x45c4ff,
    plumeCoreHex: 0xe6f8ff,
  };
}
