import * as THREE from 'three';

const UPV = new THREE.Vector3(0, 1, 0);
const _prevTip = new THREE.Vector3();

/**
 * Energy blade: detailed metallic hilt + multi-layered glowing plasma blade + dynamic light + ribbon trail.
 * Positioned in its owner's root space.
 */
export class Saber {
  group = new THREE.Group();
  blade: THREE.Group;
  blade2: THREE.Group;
  private staffHilt: THREE.Group;
  length = 1.44;
  on = false;
  staffMode = false;
  private ext = 0; // 0..1 ignition
  private ext2 = 0; // 0..1 second staff blade ignition
  hiltLocal = new THREE.Vector3();
  dirLocal = new THREE.Vector3(0, 1, 0);
  tipSpeed = 0;
  private lastTipWorld = new THREE.Vector3();
  private hasLastTip = false;
  private light: THREE.PointLight | null = null;
  private innerGlow: THREE.Mesh;
  private outerGlow: THREE.Mesh;
  private innerGlow2: THREE.Mesh;
  private outerGlow2: THREE.Mesh;
  private flickerT = 0;
  // ribbon trails in world space (trail2 parented under trailMesh so scene.add(saber.trail) renders both!)
  private trailMesh: THREE.Mesh;
  private trailPos: Float32Array;
  private history: { h: THREE.Vector3; t: THREE.Vector3 }[] = [];
  private trailMesh2: THREE.Mesh;
  private trailPos2: Float32Array;
  private history2: { h: THREE.Vector3; t: THREE.Vector3 }[] = [];
  private static TRAIL = 26;

  constructor(color: number, withLight = false) {
    const steel = new THREE.MeshStandardMaterial({ color: 0xb4bec8, metalness: 0.92, roughness: 0.25 });
    const darkIron = new THREE.MeshStandardMaterial({ color: 0x22262e, metalness: 0.78, roughness: 0.36 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x1a1e26, metalness: 0.35, roughness: 0.8 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xd4a44a, metalness: 0.85, roughness: 0.28 });

    // Detailed katana-inspired lightsaber hilt + samurai tsuba handguard
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.30, 12), steel);
    body.position.y = -0.08;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.16, 12), gripMat);
    grip.position.y = -0.105;
    const pommel = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.022, 0.036, 10), steel);
    pommel.position.y = -0.23;
    const emitter = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.024, 0.044, 12), steel);
    emitter.position.y = 0.052;
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.016, 12), brass);
    ring.position.y = 0.014;
    // Samurai tsuba guard disc + gold-etched rim right below emitter
    const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.072, 0.011, 14), darkIron);
    tsuba.position.y = 0.030;
    const tsubaRim = new THREE.Mesh(new THREE.TorusGeometry(0.070, 0.005, 6, 16), brass);
    tsubaRim.rotation.x = Math.PI / 2;
    tsubaRim.position.y = 0.030;
    this.group.add(body, grip, pommel, emitter, ring, tsuba, tsubaRim);

    // Multi-layer plasma blade (longer, sleek katana-saber reach)
    this.blade = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.013, 0.96, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    this.innerGlow = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.034, 0.97, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.68, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.outerGlow = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.074, 0.98, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.blade.add(core, this.innerGlow, this.outerGlow);
    this.blade.position.y = 0.070;
    this.group.add(this.blade);

    // Dual-blade Lightsaber Staff extension hilt + opposite plasma blade (-Y)
    this.staffHilt = new THREE.Group();
    const extBody = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.28, 12), steel);
    extBody.position.y = -0.34;
    const extGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.13, 12), gripMat);
    extGrip.position.y = -0.32;
    const extRing = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.016, 12), brass);
    extRing.position.y = -0.435;
    const extTsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.058, 0.010, 12), darkIron);
    extTsuba.position.y = -0.452;
    const extEmitter = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.030, 0.044, 12), steel);
    extEmitter.position.y = -0.472;
    this.staffHilt.add(extBody, extGrip, extRing, extTsuba, extEmitter);
    this.staffHilt.visible = false;
    this.group.add(this.staffHilt);

    this.blade2 = new THREE.Group();
    const core2 = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.013, 0.96, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    this.innerGlow2 = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.034, 0.97, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.68, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.outerGlow2 = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.074, 0.98, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.blade2.add(core2, this.innerGlow2, this.outerGlow2);
    this.blade2.position.y = -0.492;
    this.blade2.rotation.x = Math.PI;
    this.blade2.visible = false;
    this.group.add(this.blade2);

    if (withLight) {
      this.light = new THREE.PointLight(color, 0, 8.8, 1.75);
      this.light.position.y = 0.70;
      this.group.add(this.light);
    }

    // World-space trail
    const n = Saber.TRAIL;
    this.trailPos = new Float32Array(n * 2 * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    const alpha = new Float32Array(n * 2);
    const edge = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = Math.pow(1 - i / (n - 1), 1.5);
      alpha[i * 2] = a;
      alpha[i * 2 + 1] = a;
      edge[i * 2] = 0;
      edge[i * 2 + 1] = 1;
    }
    g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1));
    g.setAttribute('edge', new THREE.BufferAttribute(edge, 1));
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(color) } },
      vertexShader: 'attribute float alpha; attribute float edge; varying float vA; varying float vE; void main(){ vA = alpha; vE = edge; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 color; varying float vA; varying float vE; void main(){ vec3 c = mix(color, vec3(1.0), smoothstep(0.55, 1.0, vE) * 0.45 * vA); gl_FragColor = vec4(c, vA * (0.28 + 0.42 * vE)); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.trailMesh = new THREE.Mesh(g, mat);
    this.trailMesh.frustumCulled = false;

    // Second trail ribbon for dual-blade Staff rear blade
    this.trailPos2 = new Float32Array(n * 2 * 3);
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.BufferAttribute(this.trailPos2, 3));
    g2.setAttribute('alpha', new THREE.BufferAttribute(alpha.slice(), 1));
    g2.setAttribute('edge', new THREE.BufferAttribute(edge.slice(), 1));
    g2.setIndex(idx.slice());
    this.trailMesh2 = new THREE.Mesh(g2, mat);
    this.trailMesh2.frustumCulled = false;
    this.trailMesh2.visible = false;
    this.trailMesh.add(this.trailMesh2);
    this.group.visible = false;
  }

  get trail() { return this.trailMesh; }
  get extended() { return this.ext; }

  setColor(color: number) {
    (this.innerGlow.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.outerGlow.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.innerGlow2.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.outerGlow2.material as THREE.MeshBasicMaterial).color.setHex(color);
    ((this.trailMesh.material as THREE.ShaderMaterial).uniforms.color.value as THREE.Color).setHex(color);
    if (this.light) this.light.color.setHex(color);
  }

  pose(hilt: THREE.Vector3, dir: THREE.Vector3) {
    this.hiltLocal.copy(hilt);
    this.dirLocal.copy(dir).normalize();
    this.group.position.copy(hilt);
    this.group.quaternion.setFromUnitVectors(UPV, this.dirLocal);
  }

  /** Position and orient the saber directly in world space (used during Lightsaber Throw). */
  poseWorld(worldPos: THREE.Vector3, worldDir: THREE.Vector3) {
    const parent = this.group.parent;
    if (!parent) return;
    parent.updateWorldMatrix(true, false);
    const localP = parent.worldToLocal(worldPos.clone());
    const invParentQ = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    const localD = worldDir.clone().normalize().applyQuaternion(invParentQ);
    this.pose(localP, localD);
  }

  update(dt: number, visible: boolean, emitTrail: boolean) {
    this.group.visible = visible;
    this.staffHilt.visible = this.staffMode;
    this.ext = Math.max(0, Math.min(1, this.ext + (this.on ? 7.5 : -6.5) * dt));
    this.ext2 = Math.max(0, Math.min(1, this.ext2 + (this.on && this.staffMode ? 7.5 : -7.5) * dt));
    this.blade.visible = this.ext > 0.01;
    this.blade2.visible = this.ext2 > 0.01;
    this.flickerT += dt * 45;
    const pulse = 1 + Math.sin(this.flickerT) * 0.04 + Math.sin(this.flickerT * 2.3) * 0.025;
    this.blade.scale.set(pulse, this.ext * this.length, pulse);
    this.blade2.scale.set(pulse, this.ext2 * this.length, pulse);
    if (this.light) this.light.intensity = visible ? this.ext * (4.5 + (emitTrail ? 2.5 : 0) + (this.staffMode ? 1.5 : 0)) : 0;

    const hw = new THREE.Vector3(), tw = new THREE.Vector3();
    this.worldSegment(hw, tw);
    if (this.hasLastTip && dt > 0) {
      this.tipSpeed = _prevTip.copy(tw).distanceTo(this.lastTipWorld) / dt;
    } else {
      this.tipSpeed = 0;
    }
    this.lastTipWorld.copy(tw);
    this.hasLastTip = visible && this.ext > 0.5;

    if ((emitTrail || this.tipSpeed > 5.5) && this.ext > 0.85 && visible) {
      this.history.unshift({ h: hw, t: tw });
    } else if (this.history.length) {
      this.history.pop();
      if (this.history.length) this.history.pop();
    }
    if (this.history.length > Saber.TRAIL) this.history.length = Saber.TRAIL;

    const n = Saber.TRAIL;
    for (let i = 0; i < n; i++) {
      const e = this.history[Math.min(i, this.history.length - 1)];
      const o = i * 6;
      if (!e) { this.trailPos.fill(0); break; }
      this.trailPos[o] = e.h.x; this.trailPos[o + 1] = e.h.y; this.trailPos[o + 2] = e.h.z;
      this.trailPos[o + 3] = e.t.x; this.trailPos[o + 4] = e.t.y; this.trailPos[o + 5] = e.t.z;
    }
    this.trailMesh.visible = this.history.length > 1 || this.history2.length > 1;
    (this.trailMesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;

    // Rear staff blade ribbon trail
    if ((emitTrail || this.tipSpeed > 5.0) && this.ext2 > 0.85 && visible) {
      const hw2 = new THREE.Vector3(), tw2 = new THREE.Vector3();
      this.worldSegment2(hw2, tw2);
      this.history2.unshift({ h: hw2, t: tw2 });
    } else if (this.history2.length) {
      this.history2.pop();
      if (this.history2.length) this.history2.pop();
    }
    if (this.history2.length > Saber.TRAIL) this.history2.length = Saber.TRAIL;
    for (let i = 0; i < n; i++) {
      const e = this.history2[Math.min(i, this.history2.length - 1)];
      const o = i * 6;
      if (!e) { this.trailPos2.fill(0); break; }
      this.trailPos2[o] = e.h.x; this.trailPos2[o + 1] = e.h.y; this.trailPos2[o + 2] = e.h.z;
      this.trailPos2[o + 3] = e.t.x; this.trailPos2[o + 4] = e.t.y; this.trailPos2[o + 5] = e.t.z;
    }
    this.trailMesh2.visible = this.history2.length > 1;
    (this.trailMesh2.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  worldSegment(hiltOut: THREE.Vector3, tipOut: THREE.Vector3) {
    this.group.updateWorldMatrix(true, false);
    hiltOut.set(0, 0.070, 0).applyMatrix4(this.group.matrixWorld);
    tipOut.set(0, 0.070 + this.length * Math.max(this.ext, 0.001), 0).applyMatrix4(this.group.matrixWorld);
  }

  /** World-space segment for the second (rear) staff blade when `staffMode` is active. */
  worldSegment2(hiltOut: THREE.Vector3, tipOut: THREE.Vector3) {
    this.group.updateWorldMatrix(true, false);
    hiltOut.set(0, -0.492, 0).applyMatrix4(this.group.matrixWorld);
    tipOut.set(0, -0.492 - this.length * Math.max(this.ext2, 0.001), 0).applyMatrix4(this.group.matrixWorld);
  }
}
