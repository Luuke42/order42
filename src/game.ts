import * as THREE from 'three';
import { Input, PAD } from './core/input';
import { CameraRig } from './core/camera';
import { Audio } from './core/audio';
import { distPointSeg3, segSegDist } from './core/math';
import { Terrain } from './world/terrain';
import { Physics } from './world/physics';
import { WorldBuild, WorldBuilder } from './world/builders';
import { SPAWNS, TEMPLE } from './world/layout';
import { FX } from './fx/fx';
import { Bolt, Bolts } from './fx/bolts';
import { Player } from './player/player';
import { Skate } from './player/skate';
import { Car } from './vehicles/car';
import { Ship } from './vehicles/ship';
import { Duelist, EnemyManager } from './ai/enemies';
import { HUD } from './ui/hud';
import { ResearchLog } from './research/events';

const FIXED = 1 / 120;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _v = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  input: Input;
  cam: CameraRig;
  audio = new Audio();
  research = new ResearchLog();
  terrain: Terrain;
  phys: Physics;
  world: WorldBuild;
  fx: FX;
  bolts: Bolts;
  hud!: HUD;
  player!: Player;
  skate!: Skate;
  cars: Car[] = [];
  activeCar: Car | null = null;
  ship!: Ship;
  enemies!: EnemyManager;
  time = 0;
  started = false;
  paused = false;
  onPauseChange?: (paused: boolean) => void;
  onStartRequest?: () => void;
  private hitStopT = 0;
  private last = performance.now();
  private lastArea = '';
  private sunOffset = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, prebuiltTerrain?: Terrain) {
    this.input = new Input(canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.input.isMobile, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.input.isMobile ? 1.25 : 1.5));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 9000);
    window.addEventListener('resize', () => {
      this.renderer.setSize(innerWidth, innerHeight);
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
    });

    this.terrain = prebuiltTerrain ?? new Terrain();
    this.phys = new Physics(this.terrain);
    this.world = new WorldBuilder(this.scene, this.phys, this.terrain, this.input.isMobile).build();
    this.scene.updateMatrixWorld(true);
    this.sunOffset.copy(this.world.sun.position).normalize().multiplyScalar(250);
    this.cam = new CameraRig(this.camera, this.phys);
    this.fx = new FX(this.scene);
    this.bolts = new Bolts(this.scene, (x, z) => this.phys.floorAt(x, z));
    this.hud = new HUD(this, this.terrain);
    this.player = new Player(this);
    this.skate = new Skate(this);
    this.cars.push(new Car(this, 0xd23b2f, SPAWNS.townCar.x, SPAWNS.townCar.z, SPAWNS.townCar.yaw, 'Street GT'));
    this.cars.push(new Car(this, 0x2f6fd2, SPAWNS.trackCar.x, SPAWNS.trackCar.z, SPAWNS.trackCar.yaw, 'GT3 #7'));
    this.ship = new Ship(this, SPAWNS.ship.x, SPAWNS.ship.z, SPAWNS.ship.yaw);
    this.enemies = new EnemyManager(this);
    this.player.place(SPAWNS.player.x, SPAWNS.player.z, SPAWNS.player.yaw);
    this.player.respawnPoint.set(SPAWNS.player.x, 0, SPAWNS.player.z);
    this.research.log('session_start', { condition: this.research.condition, mobile: this.input.isMobile });
  }

  /** Phased async startup that reports progress to the loading bar without freezing the UI. */
  static async create(canvas: HTMLCanvasElement, onProgress?: (pct: number, label: string) => void): Promise<Game> {
    const yieldFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    onProgress?.(32, 'Sculpting Meridian Isle terrain…');
    await yieldFrame();
    const terrain = await Terrain.createAsync((ratio, label) => {
      onProgress?.(32 + Math.round(ratio * 34), label);
    });
    onProgress?.(70, 'Building town, skatepark, GT3 circuit, skyport & temple…');
    await yieldFrame();
    const game = new Game(canvas, terrain);
    onProgress?.(92, 'Warming up renderer & shaders…');
    await yieldFrame();
    game.renderer.compile(game.scene, game.camera);
    onProgress?.(100, 'Meridian Isle ready!');
    await yieldFrame();
    return game;
  }

  /** Brief freeze-frame on heavy saber clashes & impacts for tactile combat juice. */
  hitStop(dur: number) {
    this.hitStopT = Math.max(this.hitStopT, dur);
  }

  setPaused(p: boolean) {
    if (this.paused === p) return;
    this.paused = p;
    if (p) this.input.exitLock();
    this.onPauseChange?.(p);
  }

  /** True when the simulation should actively advance. */
  get isRunning(): boolean {
    if (!this.started || this.paused) return false;
    // Desktop mouse+keyboard uses Pointer Lock; gamepad or mobile runs freely without Pointer Lock!
    return this.input.locked || this.input.usingGamepad || this.input.pad.connected || this.input.isMobile;
  }

  // ------------------------------------------------------------------ helpers
  focusPos(): THREE.Vector3 {
    switch (this.player.mode) {
      case 'skate': return this.skate.pos;
      case 'car': return this.activeCar!.pos;
      case 'ship': return this.ship.pos;
      default: return this.player.pos;
    }
  }

  focusYaw(): number {
    switch (this.player.mode) {
      case 'skate': return Math.atan2(this.skate.heading.x, this.skate.heading.z);
      case 'car': return this.activeCar!.yaw;
      case 'ship': { const f = this.ship.forward; return Math.atan2(f.x, f.z); }
      default: return this.player.yaw;
    }
  }

  private nearestCar(maxD: number): Car | null {
    let best: Car | null = null, bd = maxD;
    for (const c of this.cars) { const d = c.pos.distanceTo(this.player.pos); if (d < bd) { bd = d; best = c; } }
    return best;
  }

  private nearShip() {
    return this.ship.state === 'landed' && this.ship.pos.distanceTo(this.player.pos) < 10;
  }

  interactPrompt(): string {
    const p = this.player;
    const gp = this.input.usingGamepad;
    const btnEnter = gp ? 'Y' : 'F';
    const btnLift = gp ? 'A / RT' : 'Space';
    if (p.dead) return 'You were defeated \u2013 respawning\u2026';
    switch (p.mode) {
      case 'foot':
        if (this.nearestCar(4.5)) return `Press <b>${btnEnter}</b> to drive`;
        if (this.nearShip()) return `Press <b>${btnEnter}</b> to board the starfighter`;
        return '';
      case 'car': return this.activeCar!.speed < 4 ? `Press <b>${btnEnter}</b> to get out` : '';
      case 'ship':
        if (this.ship.state === 'landed') return `<b>${btnLift}</b> lift off \u00b7 <b>${btnEnter}</b> get out`;
        if (this.ship.state === 'flying' && this.ship.speed < 90 && this.ship.altitude < 45) return `Press <b>${btnEnter}</b> to land`;
        return '';
      case 'skate': return this.skate.bail > 0 ? 'Bail!' : '';
    }
  }

  private setMode(m: Player['mode']) {
    const from = this.player.mode;
    this.player.mode = m;
    this.player.lockTarget = null;
    this.research.log('mode_change', { from, to: m });
    this.cam.resetUp();
    this.camera.fov = 70; this.camera.updateProjectionMatrix();
  }

  forceFoot() {
    const p = this.player;
    if (p.mode === 'skate') this.skate.exit();
    if (p.mode === 'car' && this.activeCar) { this.activeCar.occupied = false; p.pos.copy(this.activeCar.pos); this.activeCar = null; }
    if (p.mode === 'ship') { this.ship.occupied = false; p.place(SPAWNS.ship.x + 14, SPAWNS.ship.z + 8, p.yaw); }
    this.setMode('foot');
  }

  private handleInteract() {
    const inp = this.input, p = this.player;
    if (p.dead) return;
    const f = inp.pressed('KeyF') || inp.padPressed(PAD.Y);
    const b = inp.pressed('KeyB') || inp.padPressed(PAD.DOWN);
    switch (p.mode) {
      case 'foot': {
        if (f) {
          const car = this.nearestCar(4.5);
          if (car) {
            this.activeCar = car; car.occupied = true; car.gear = 2; car.lap.idx = -1; car.lap.active = false;
            p.avatar.saber.on = false;
            this.setMode('car');
            this.hud.toast(
              inp.usingGamepad
                ? `${car.name} \u2013 RT gas · LT brake · LS steer · A handbrake · Y exit`
                : `${car.name} \u2013 W/S throttle & brake · A/D steer · F exit`,
            );
            return;
          }
          if (this.nearShip()) {
            this.ship.occupied = true; p.avatar.saber.on = false;
            this.setMode('ship');
            this.hud.toast(inp.usingGamepad ? 'Starfighter \u2013 Press A to lift off' : 'Starfighter \u2013 Space to lift off');
            return;
          }
        }
        if (b && (p.grounded || !p.swimming)) { this.skate.enter(); this.setMode('skate'); }
        break;
      }
      case 'skate':
        if ((b || f) && this.skate.bail <= 0) { this.skate.exit(); this.setMode('foot'); }
        break;
      case 'car': {
        const car = this.activeCar!;
        if (f && car.speed < 4) {
          const lx = Math.cos(car.yaw), lz = -Math.sin(car.yaw);
          car.occupied = false;
          this.activeCar = null;
          p.place(car.pos.x + lx * 2.4, car.pos.z + lz * 2.4, car.yaw);
          this.setMode('foot');
        }
        break;
      }
      case 'ship': {
        if (!f) break;
        if (this.ship.state === 'landed') {
          const s = this.ship, fw = s.forward;
          const lx = fw.z, lz = -fw.x;
          s.occupied = false;
          p.place(s.pos.x + lx * 6, s.pos.z + lz * 6, Math.atan2(fw.x, fw.z));
          this.setMode('foot');
        } else this.ship.tryLand();
        break;
      }
    }
  }

  // ------------------------------------------------------------------ combat resolution
  private boltCollide = (b: Bolt, from: THREE.Vector3, to: THREE.Vector3): boolean => {
    const p = this.player;
    if (b.team === 'enemy') {
      if ((p.mode === 'foot' || p.mode === 'skate') && !p.dead && !p.isRolling) {
        const cpos = p.mode === 'skate' ? this.skate.pos : p.pos;
        _a.copy(cpos).y += 0.25; _b.copy(cpos).y += 1.65;
        if (segSegDist(from, to, _a, _b) < 0.5) {
          if (p.mode === 'foot' && p.isBlocking(from) && (p.blockHeld || Math.random() < 0.78)) {
            const perfect = p.isPerfectParry();
            this.deflect(b, p.pos.clone().setY(p.pos.y + 1.25), p.blockHeld);
            p.onBlocked(perfect);
            return false;
          }
          p.takeDamage(b.damage);
          this.fx.burst(to, 0xff6040, 12, 3.5, { life: 0.3 });
          return true;
        }
      } else if (p.mode === 'ship' && this.ship.state !== 'destroyed') {
        if (distPointSeg3(this.ship.pos, from, to).d < 4.5) {
          this.ship.damage(b.damage);
          this.fx.burst(to, 0x80d0ff, 14, 6, { life: 0.3, gravity: 0 });
          return true;
        }
      }
      return false;
    }
    for (const e of this.enemies.ground) {
      if (!e.alive || e.pos.distanceToSquared(to) > 900) continue;
      e.capsule(_a, _b);
      if (segSegDist(from, to, _a, _b) < e.radius + 0.16) {
        if (e instanceof Duelist && e.canDeflect(from)) {
          const back = p.pos.clone().setY(p.pos.y + 1.2);
          b.vel.copy(back.sub(to).normalize().multiplyScalar(b.vel.length()));
          b.team = 'enemy';
          this.fx.burst(to, 0xfff2b0, 14, 5, { life: 0.25 });
          this.audio.deflect();
          return false;
        }
        e.damage(b.damage);
        this.fx.burst(to, 0xffa060, 16, 4.5, { life: 0.35 });
        return true;
      }
    }
    for (const f of this.enemies.fighters) {
      if (!f.alive) continue;
      if (distPointSeg3(f.pos, from, to).d < (b.kind === 'missile' ? 9.5 : 5.8)) { f.damage(b.damage); return true; }
    }
    return false;
  };

  private deflect(b: Bolt, chest: THREE.Vector3, aimed: boolean) {
    const speed = b.vel.length() * 1.22;
    let dir: THREE.Vector3;
    if (aimed) {
      const cf = this.cam.forward(new THREE.Vector3());
      let best: THREE.Vector3 | null = null, bestA = 0.42;
      for (const e of this.enemies.ground) {
        if (!e.alive) continue;
        _v.copy(e.pos).setY(e.pos.y + 1.15).sub(chest);
        const a = cf.angleTo(_v.clone().normalize());
        if (a < bestA && _v.length() < 65) { bestA = a; best = _v.clone(); }
      }
      dir = (best ?? cf).normalize();
    } else {
      dir = b.vel.clone().negate().normalize().add(new THREE.Vector3((Math.random() - 0.5) * 0.5, Math.random() * 0.25, (Math.random() - 0.5) * 0.5)).normalize();
    }
    b.vel.copy(dir).multiplyScalar(speed);
    b.pos.copy(chest).addScaledVector(dir, 0.95);
    b.team = 'player'; b.deflected = true; b.damage = 28;
    this.fx.burst(b.pos, 0xfff2b0, 18, 6, { life: 0.28 });
    this.fx.flash(b.pos, 0x80f0ff, 0.55, 0.1);
    this.audio.deflect();
    this.research.log('bolt_deflected', { aimed });
  }

  // ------------------------------------------------------------------ main loop
  start() {
    const loop = () => {
      requestAnimationFrame(loop);
      const now = performance.now();
      const raw = (now - this.last) / 1000;
      this.last = now;
      this.frame(Math.min(raw, 0.05));
    };
    requestAnimationFrame(loop);
  }

  private frame(dt: number) {
    const inp = this.input;
    inp.beginFrame();

    // Gamepad start/resume right from overlays (essential on mobile & living-room gamepad!)
    if (!this.started && (inp.padPressed(PAD.A) || inp.padPressed(PAD.START))) {
      this.onStartRequest?.();
    } else if (this.started && this.paused && (inp.padPressed(PAD.START) || inp.padPressed(PAD.A) || inp.pressed('Escape'))) {
      this.setPaused(false);
    } else if (this.started && !this.paused && (inp.padPressed(PAD.START) || (inp.pressed('Escape') && !inp.locked))) {
      this.setPaused(true);
    }

    if (inp.pressed('KeyH')) this.hud.toggleHelp();
    if (inp.pressed('KeyM') || inp.padPressed(PAD.BACK)) this.hud.toggleMap();

    const running = this.isRunning;
    if (running) {
      if (this.hitStopT > 0) {
        this.hitStopT = Math.max(0, this.hitStopT - dt);
        this.fx.update(dt * 0.25);
      } else {
        this.time += dt;
        this.update(dt);
      }
    }
    this.visuals(running && this.hitStopT <= 0 ? dt : 0);
    this.renderer.render(this.scene, this.camera);
    inp.endFrame();
  }

  private update(dt: number) {
    const p = this.player, inp = this.input;
    this.handleInteract();
    switch (p.mode) {
      case 'foot': this.cam.mouseLook(inp, this.time, true, dt, true); p.footPre(dt); break;
      case 'skate': this.skate.pre(dt); break;
      case 'car': this.cam.mouseLook(inp, this.time, true, dt, true); this.activeCar!.pre(); break;
      case 'ship': this.ship.pre(dt); break;
    }
    const steps = Math.max(1, Math.ceil(dt / FIXED - 1e-6));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      switch (p.mode) {
        case 'foot': p.footFixed(h); break;
        case 'skate': this.skate.fixed(h); p.pos.copy(this.skate.pos); break;
        case 'car': p.pos.copy(this.activeCar!.pos); break;
        case 'ship': p.pos.copy(this.ship.pos); break;
      }
      for (const c of this.cars) if (c.occupied || c.speed > 0.05 || c.airborne) c.fixed(h);
      this.ship.fixed(h);
    }
    if (p.mode !== 'foot') {
      if (this.time - p.lastHurt > 5) p.health = Math.min(100, p.health + 5 * dt);
      p.force = Math.min(100, p.force + 12 * dt);
    }
    this.enemies.update(dt);
    this.bolts.update(dt, this.boltCollide, (b) => this.fx.burst(b.pos, b.team === 'enemy' ? 0xff6040 : 0x80ff90, 6, 3, { life: 0.3 }));
    this.fx.update(dt);
    this.collectShards();
    this.trackAreas();

    if (p.mode === 'foot' && !p.dead) {
      if (Math.hypot(p.pos.x - TEMPLE.x, p.pos.z - TEMPLE.z) < 160) p.respawnPoint.set(TEMPLE.x, 0, TEMPLE.z + 70);
      else if (Math.hypot(p.pos.x - SPAWNS.player.x, p.pos.z - SPAWNS.player.z) < 300) p.respawnPoint.set(SPAWNS.player.x, 0, SPAWNS.player.z);
    }
  }

  private visuals(dt: number) {
    const p = this.player;
    const av = p.avatar;
    switch (p.mode) {
      case 'foot': {
        p.footFrame(dt);
        const t = p.pos.clone(); t.y += 1.5;
        this.cam.orbit(t, p.saberOn ? 3.5 : 4.2, dt || 1 / 60, p.saberOn ? 0.25 : 0, p.lockTarget?.alive ? p.lockTarget.pos : null);
        break;
      }
      case 'skate': av.root.visible = true; this.skate.frame(dt || 1 / 60); break;
      case 'car': {
        av.root.visible = false;
        const c = this.activeCar!;
        this.cam.chase(c.pos, c.forward, UP, 7.2, 2.25, 9, dt || 1 / 60, 9);
        break;
      }
      case 'ship': av.root.visible = false; this.ship.frame(dt || 1 / 60); break;
    }
    for (const c of this.cars) c.syncVisual(dt);
    this.ship.sync();

    const fp = this.focusPos();
    const sun = this.world.sun;
    sun.target.position.copy(fp);
    sun.position.copy(fp).add(this.sunOffset);
    for (const s of this.world.shards) {
      if (!s.taken) {
        s.mesh.rotation.y += dt * 1.6;
        s.mesh.position.y = s.pos.y + Math.sin(this.time * 2 + s.pos.x) * 0.22;
      }
    }

    // Audio
    this.audio.listener.copy(this.camera.position);
    const car = p.mode === 'car' ? this.activeCar : null;
    this.audio.engine(!!car && dt > 0, car ? car.rpm : 0, car ? car.throttle : 0);
    this.audio.hum(p.mode === 'foot' && dt > 0 ? av.saber.extended : 0, av.saber.tipSpeed);
    this.audio.grind(p.mode === 'skate' && !!this.skate.grind && dt > 0);
    this.audio.shipEngine(p.mode === 'ship' && this.ship.state === 'flying' && dt > 0, this.ship.speed, this.ship.boosting);
    if (p.mode !== 'skate' || dt === 0) {
      this.audio.skateRoll(0, false);
      this.audio.powerslide(0);
    }
    this.hud.update(dt);
  }

  private collectShards() {
    const fp = this.focusPos();
    const r = this.player.mode === 'ship' ? 12 : this.player.mode === 'car' ? 4 : 2.3;
    for (const s of this.world.shards) {
      if (s.taken) continue;
      if (s.pos.distanceTo(fp) < r + (this.player.mode === 'foot' ? 0.6 : 0)) {
        s.taken = true; s.mesh.visible = false;
        const n = this.world.shards.filter((x) => x.taken).length;
        this.hud.toast(`Data shard collected (${n}/${this.world.shards.length})`, '#5ff0ff');
        this.fx.burst(s.pos, 0x5ff0ff, 44, 6.5, { life: 0.6, gravity: 0 });
        this.input.rumble(100, 0.4, 0.25);
        this.research.log('shard_collected', { index: this.world.shards.indexOf(s), mode: this.player.mode });
      }
    }
  }

  private trackAreas() {
    const fp = this.focusPos();
    const zone = this.hud.zone;
    if (zone && zone !== this.lastArea) {
      this.research.log('area_enter', { area: zone, mode: this.player.mode, x: Math.round(fp.x), z: Math.round(fp.z) });
      this.lastArea = zone;
    }
  }
}
