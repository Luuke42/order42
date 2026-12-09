import * as THREE from 'three';

/**
 * Primitive-based humanoid placeholder (≈1.8 m). Origin at the feet, faces +Z.
 * Limbs are pivot groups so we can animate procedurally. Swap for a CC0 rigged glTF later (see docs/ASSETS.md).
 */
export class Humanoid {
  root = new THREE.Group();
  body = new THREE.Group(); // tilts for leaning / bails
  torso: THREE.Mesh;
  head: THREE.Mesh;
  armL = new THREE.Group(); armR = new THREE.Group();
  legL = new THREE.Group(); legR = new THREE.Group();
  shinL = new THREE.Group(); shinR = new THREE.Group();
  saber: Saber;
  private phase = 0;
  static SHOULDER_Y = 1.42;
  static SHOULDER_X = 0.24;

  constructor(opts: { shirt?: number; pants?: number; skin?: number; blade?: number } = {}) {
    const shirt = new THREE.MeshStandardMaterial({ color: opts.shirt ?? 0x3d6fb6, roughness: 0.8 });
    const pants = new THREE.MeshStandardMaterial({ color: opts.pants ?? 0x2b2b33, roughness: 0.9 });
    const skin = new THREE.MeshStandardMaterial({ color: opts.skin ?? 0xd9a066, roughness: 0.7 });
    this.root.add(this.body);
    this.torso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.56, 0.24), shirt);
    this.torso.position.y = 1.2;
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.18, 0.22), pants);
    pelvis.position.y = 0.92;
    this.head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 12), skin);
    this.head.position.y = 1.64;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.05), new THREE.MeshStandardMaterial({ color: 0x111111 }));
    visor.position.set(0, 1.66, 0.11);
    this.body.add(this.torso, pelvis, this.head, visor);
    const limb = (len: number, w: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, len, w), mat);
      m.position.y = -len / 2;
      m.castShadow = true;
      return m;
    };
    this.armL.position.set(Humanoid.SHOULDER_X, Humanoid.SHOULDER_Y, 0);
    this.armR.position.set(-Humanoid.SHOULDER_X, Humanoid.SHOULDER_Y, 0);
    this.armL.add(limb(0.6, 0.1, shirt)); this.armR.add(limb(0.6, 0.1, shirt));
    const handL = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), skin); handL.position.y = -0.62; this.armL.add(handL);
    const handR = handL.clone(); this.armR.add(handR);
    this.legL.position.set(0.11, 0.9, 0); this.legR.position.set(-0.11, 0.9, 0);
    this.legL.add(limb(0.45, 0.13, pants)); this.legR.add(limb(0.45, 0.13, pants));
    this.shinL.position.y = -0.45; this.shinR.position.y = -0.45;
    this.shinL.add(limb(0.45, 0.12, pants)); this.shinR.add(limb(0.45, 0.12, pants));
    this.legL.add(this.shinL); this.legR.add(this.shinR);
    this.body.add(this.armL, this.armR, this.legL, this.legR);
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; } });
    this.saber = new Saber(opts.blade ?? 0x4fd8ff);
    this.root.add(this.saber.group);
  }

  /** Walk/run cycle. speed in m/s. */
  locomotion(speed: number, dt: number, grounded: boolean, armsFree = { l: true, r: true }) {
    const s = Math.min(speed, 9);
    this.phase += dt * (2.2 + s * 1.25);
    const amp = grounded ? Math.min(1, s / 5) * 0.75 : 0.25;
    const sw = Math.sin(this.phase) * amp;
    this.legL.rotation.set(sw, 0, 0);
    this.legR.rotation.set(-sw, 0, 0);
    const kneeL = grounded ? Math.max(0, -Math.cos(this.phase)) * amp * 1.2 : 0.6;
    const kneeR = grounded ? Math.max(0, Math.cos(this.phase)) * amp * 1.2 : 0.6;
    this.shinL.rotation.set(kneeL, 0, 0);
    this.shinR.rotation.set(kneeR, 0, 0);
    if (armsFree.l) { this.armL.quaternion.identity(); this.armL.rotation.set(-sw * 0.8, 0, 0.08); }
    if (armsFree.r) { this.armR.quaternion.identity(); this.armR.rotation.set(sw * 0.8, 0, -0.08); }
    this.body.position.y = grounded ? Math.abs(Math.cos(this.phase)) * 0.04 * amp : 0;
    this.body.rotation.x = Math.min(0.25, s * 0.02);
  }

  /** Point an arm (pivot at shoulder) at a target given in root-local space. */
  aimArm(arm: THREE.Group, target: THREE.Vector3) {
    _v.copy(target).sub(arm.position);
    _v.applyQuaternion(_q.copy(this.body.quaternion).invert());
    _v.normalize();
    arm.quaternion.setFromUnitVectors(DOWN, _v);
  }

  /** Crouched sideways stance for skateboarding. crouch 0..1. */
  skatePose(crouch: number, lean: number, push: number) {
    const c = 0.25 + crouch * 0.7;
    this.legL.rotation.set(-c * 0.9, 0, 0.32);
    this.legR.rotation.set(-c * 0.9, 0, -0.32);
    this.shinL.rotation.set(c * 1.6, 0, 0);
    this.shinR.rotation.set(c * 1.6, 0, 0);
    if (push > 0) {
      // back leg swings to push
      this.legR.rotation.set(Math.sin(push * Math.PI) * 0.9 - 0.2, 0, -0.32);
      this.shinR.rotation.set(0.2, 0, 0);
    }
    this.body.position.y = -c * 0.32;
    this.body.rotation.set(0.15 + crouch * 0.25, 0, lean);
    this.armL.quaternion.identity(); this.armR.quaternion.identity();
    this.armL.rotation.set(0.2, 0, 1.1 + lean * 0.5);
    this.armR.rotation.set(-0.2, 0, -1.1 + lean * 0.5);
  }

  seatedPose() {
    this.legL.rotation.set(-1.5, 0, 0.05); this.legR.rotation.set(-1.5, 0, -0.05);
    this.shinL.rotation.set(1.5, 0, 0); this.shinR.rotation.set(1.5, 0, 0);
    this.body.position.y = 0; this.body.rotation.set(0, 0, 0);
  }
}

const DOWN = new THREE.Vector3(0, -1, 0);
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** Energy blade: hilt + glowing blade + motion trail. Positioned in its owner's root space. */
export class Saber {
  group = new THREE.Group();
  blade: THREE.Group;
  length = 1.05;
  on = false;
  private ext = 0; // 0..1 ignition
  hiltLocal = new THREE.Vector3();
  dirLocal = new THREE.Vector3(0, 1, 0);
  // trail
  private trailMesh: THREE.Mesh;
  private trailPos: Float32Array;
  private history: { h: THREE.Vector3; t: THREE.Vector3 }[] = [];
  private static TRAIL = 14;

  constructor(color: number) {
    const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.028, 0.26, 10), new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.9, roughness: 0.3 }));
    hilt.position.y = -0.08;
    this.group.add(hilt);
    this.blade = new THREE.Group();
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1, 8).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 1.02, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.blade.add(core, glow);
    this.blade.position.y = 0.05;
    this.group.add(this.blade);
    // trail lives in world space (added to scene by owner)
    const n = Saber.TRAIL;
    this.trailPos = new Float32Array(n * 2 * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    const alpha = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { alpha[i * 2] = alpha[i * 2 + 1] = 1 - i / (n - 1); }
    g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1));
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(color) } },
      vertexShader: 'attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 color; varying float vA; void main(){ gl_FragColor = vec4(color, vA * 0.45); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.trailMesh = new THREE.Mesh(g, mat);
    this.trailMesh.frustumCulled = false;
    this.group.visible = false;
  }

  get trail() { return this.trailMesh; }

  setColor(color: number) {
    ((this.blade.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.setHex(color);
    ((this.trailMesh.material as THREE.ShaderMaterial).uniforms.color.value as THREE.Color).setHex(color);
  }

  /** Place the saber in owner-root space. */
  pose(hilt: THREE.Vector3, dir: THREE.Vector3) {
    this.hiltLocal.copy(hilt);
    this.dirLocal.copy(dir).normalize();
    this.group.position.copy(hilt);
    this.group.quaternion.setFromUnitVectors(UPV, this.dirLocal);
  }

  update(dt: number, visible: boolean, emitTrail: boolean) {
    this.group.visible = visible;
    this.ext = Math.max(0, Math.min(1, this.ext + (this.on ? 6 : -6) * dt));
    this.blade.visible = this.ext > 0.01;
    this.blade.scale.set(1, this.ext * this.length, 1);
    // trail
    const hw = new THREE.Vector3(), tw = new THREE.Vector3();
    this.worldSegment(hw, tw);
    if (emitTrail && this.ext > 0.9 && visible) this.history.unshift({ h: hw, t: tw });
    else if (this.history.length) this.history.pop();
    if (this.history.length > Saber.TRAIL) this.history.length = Saber.TRAIL;
    const n = Saber.TRAIL;
    for (let i = 0; i < n; i++) {
      const e = this.history[Math.min(i, this.history.length - 1)];
      const o = i * 6;
      if (!e) { this.trailPos.fill(0); break; }
      this.trailPos[o] = e.h.x; this.trailPos[o + 1] = e.h.y; this.trailPos[o + 2] = e.h.z;
      this.trailPos[o + 3] = e.t.x; this.trailPos[o + 4] = e.t.y; this.trailPos[o + 5] = e.t.z;
    }
    this.trailMesh.visible = this.history.length > 1;
    (this.trailMesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  get extended() { return this.ext; }

  /** Blade hilt/tip in world space. */
  worldSegment(hiltOut: THREE.Vector3, tipOut: THREE.Vector3) {
    this.group.updateWorldMatrix(true, false);
    hiltOut.set(0, 0.05, 0).applyMatrix4(this.group.matrixWorld);
    tipOut.set(0, 0.05 + this.length * Math.max(this.ext, 0.001), 0).applyMatrix4(this.group.matrixWorld);
  }
}
const UPV = new THREE.Vector3(0, 1, 0);
