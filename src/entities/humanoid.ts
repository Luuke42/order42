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
  length = 1.12;
  on = false;
  private ext = 0; // 0..1 ignition
  hiltLocal = new THREE.Vector3();
  dirLocal = new THREE.Vector3(0, 1, 0);
  tipSpeed = 0;
  private lastTipWorld = new THREE.Vector3();
  private hasLastTip = false;
  private light: THREE.PointLight | null = null;
  private innerGlow: THREE.Mesh;
  private outerGlow: THREE.Mesh;
  private flickerT = 0;
  // ribbon trail in world space
  private trailMesh: THREE.Mesh;
  private trailPos: Float32Array;
  private history: { h: THREE.Vector3; t: THREE.Vector3 }[] = [];
  private static TRAIL = 22;

  constructor(color: number, withLight = false) {
    const steel = new THREE.MeshStandardMaterial({ color: 0xb4bec8, metalness: 0.92, roughness: 0.25 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x1e2228, metalness: 0.4, roughness: 0.75 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xd4a44a, metalness: 0.85, roughness: 0.3 });

    // Detailed hilt
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.27, 12), steel);
    body.position.y = -0.07;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.12, 12), gripMat);
    grip.position.y = -0.1;
    const pommel = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.022, 0.035, 10), steel);
    pommel.position.y = -0.21;
    const emitter = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.024, 0.045, 12), steel);
    emitter.position.y = 0.045;
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, 0.018, 12), brass);
    ring.position.y = 0.015;
    this.group.add(body, grip, pommel, emitter, ring);

    // Multi-layer plasma blade
    this.blade = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.013, 0.96, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    this.innerGlow = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.032, 0.97, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.outerGlow = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.068, 0.98, 6, 10).translate(0, 0.5, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.blade.add(core, this.innerGlow, this.outerGlow);
    this.blade.position.y = 0.065;
    this.group.add(this.blade);

    if (withLight) {
      this.light = new THREE.PointLight(color, 0, 7.5, 1.8);
      this.light.position.y = 0.55;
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
    this.group.visible = false;
  }

  get trail() { return this.trailMesh; }
  get extended() { return this.ext; }

  setColor(color: number) {
    (this.innerGlow.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.outerGlow.material as THREE.MeshBasicMaterial).color.setHex(color);
    ((this.trailMesh.material as THREE.ShaderMaterial).uniforms.color.value as THREE.Color).setHex(color);
    if (this.light) this.light.color.setHex(color);
  }

  pose(hilt: THREE.Vector3, dir: THREE.Vector3) {
    this.hiltLocal.copy(hilt);
    this.dirLocal.copy(dir).normalize();
    this.group.position.copy(hilt);
    this.group.quaternion.setFromUnitVectors(UPV, this.dirLocal);
  }

  update(dt: number, visible: boolean, emitTrail: boolean) {
    this.group.visible = visible;
    this.ext = Math.max(0, Math.min(1, this.ext + (this.on ? 7.5 : -6.5) * dt));
    this.blade.visible = this.ext > 0.01;
    this.flickerT += dt * 45;
    const pulse = 1 + Math.sin(this.flickerT) * 0.04 + Math.sin(this.flickerT * 2.3) * 0.025;
    this.blade.scale.set(pulse, this.ext * this.length, pulse);
    if (this.light) this.light.intensity = visible ? this.ext * (4.5 + (emitTrail ? 2.5 : 0)) : 0;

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
    this.trailMesh.visible = this.history.length > 1;
    (this.trailMesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  worldSegment(hiltOut: THREE.Vector3, tipOut: THREE.Vector3) {
    this.group.updateWorldMatrix(true, false);
    hiltOut.set(0, 0.065, 0).applyMatrix4(this.group.matrixWorld);
    tipOut.set(0, 0.065 + this.length * Math.max(this.ext, 0.001), 0).applyMatrix4(this.group.matrixWorld);
  }
}
