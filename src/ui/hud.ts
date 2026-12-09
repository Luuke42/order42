import * as THREE from 'three';
import type { Game } from '../game';
import { NAMED_AREAS } from '../world/layout';
import { Surface, Terrain, WORLD_HALF } from '../world/terrain';
import { STANCES } from '../combat/saber';
import { fmt } from '../vehicles/car';

const css = `
#hud{position:fixed;inset:0;pointer-events:none;font-family:system-ui,Segoe UI,Roboto,sans-serif;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.75);user-select:none;-webkit-user-select:none}
#hud .panel{position:absolute;background:rgba(10,14,20,.5);border-radius:10px;padding:8px 12px;backdrop-filter:blur(4px);border:1px solid rgba(255,255,255,.08)}
#zone{top:max(12px,env(safe-area-inset-top));left:max(12px,env(safe-area-inset-left));font-size:14px}
#zone b{font-size:18px;display:block}
#padBadge{display:inline-block;margin-top:3px;font-size:11px;padding:2px 6px;border-radius:4px;background:rgba(95,240,255,.18);color:#8df6ff}
#mapwrap{top:max(12px,env(safe-area-inset-top));right:max(12px,env(safe-area-inset-right));padding:6px}
#minimap{width:190px;height:190px;border-radius:6px;display:block}
#shards{font-size:12px;margin-top:4px;text-align:center}
#vitals{bottom:max(14px,env(safe-area-inset-bottom));left:max(14px,env(safe-area-inset-left));width:225px}
.bar{height:8px;background:rgba(255,255,255,.16);border-radius:5px;margin:4px 0 7px;overflow:hidden}
.bar>i{display:block;height:100%;border-radius:5px;transition:width .08s}
#prompt{bottom:118px;left:50%;transform:translateX(-50%);font-size:16px;display:none}
#cross{position:absolute;width:26px;height:26px;margin:-13px 0 0 -13px;border:2px solid rgba(160,255,190,.85);border-radius:50%;display:none}
#cross:after{content:'';position:absolute;left:50%;top:50%;width:4px;height:4px;margin:-2px;background:#aff;border-radius:2px}
#lead{position:absolute;width:14px;height:14px;margin:-7px 0 0 -7px;border:2px solid #ffd060;transform:rotate(45deg);display:none}
#lockbox{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border:2px dashed #ff9040;display:none}
#vehicle{bottom:max(14px,env(safe-area-inset-bottom));right:max(14px,env(safe-area-inset-right));min-width:230px;font-variant-numeric:tabular-nums;display:none}
#vehicle .big{font-size:36px;font-weight:700;line-height:1}
#vehicle .gear{font-size:36px;font-weight:700;float:right;line-height:1;color:#ffd84f}
#rpm{height:10px;margin:8px 0;background:rgba(255,255,255,.16);border-radius:4px;overflow:hidden}
#rpm>i{display:block;height:100%}
#trick{top:68px;left:50%;transform:translateX(-50%);font-size:21px;font-weight:700;text-align:center;transition:opacity .35s;opacity:0}
#toasts{position:absolute;top:124px;left:50%;transform:translateX(-50%);text-align:center}
#toasts div{font-size:15px;margin:4px 0;padding:4px 12px;background:rgba(0,0,0,.45);border-radius:6px;transition:opacity .5s}
#vignette{position:absolute;inset:0;box-shadow:inset 0 0 160px rgba(255,0,0,.85);opacity:0;transition:opacity .25s}
#stick{bottom:max(28px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);display:none;padding:6px 10px;text-align:center}
#stick canvas{display:block;margin:0 auto}
#stickLabel{font-size:11px;opacity:.85;margin-top:2px}
#bigmap{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:min(88vh,88vw);height:min(88vh,88vw);display:none;border-radius:10px;background:#0b1320;box-shadow:0 0 40px rgba(0,0,0,.65)}
#help{left:50%;top:50%;transform:translate(-50%,-50%);width:min(840px,92vw);max-height:84vh;overflow:auto;font-size:13px;line-height:1.45;display:none;background:rgba(10,14,20,.92);pointer-events:auto}
#help table{border-collapse:collapse;width:100%}#help td{padding:3px 8px;vertical-align:top;border-bottom:1px solid rgba(255,255,255,.08)}#help td:first-child{color:#ffd84f;white-space:nowrap;font-weight:600}
#hint{position:absolute;bottom:max(6px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);font-size:11px;opacity:.82;white-space:nowrap;background:rgba(0,0,0,.35);padding:3px 10px;border-radius:6px}
#mobileBar{position:absolute;top:max(12px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:none;gap:6px;pointer-events:auto}
#mobileBar button{background:rgba(12,18,28,.65);color:#fff;border:1px solid rgba(255,255,255,.22);border-radius:8px;padding:6px 10px;font-size:13px;font-weight:600;backdrop-filter:blur(4px)}
@media (max-width: 820px), (max-height: 500px){
  #minimap{width:118px;height:118px}
  #vitals{width:155px;padding:6px 8px}
  #vehicle{min-width:168px;padding:6px 9px}
  #vehicle .big,#vehicle .gear{font-size:26px}
  #zone{padding:6px 9px;font-size:12px}#zone b{font-size:14px}
  #stick{bottom:4px;transform:translateX(-50%) scale(0.72);transform-origin:bottom center}
  #hint{display:none}
}
`;

export class HUD {
  private el: Record<string, HTMLElement> = {};
  private cache: Record<string, string> = {};
  private mini: HTMLCanvasElement;
  private miniCtx: CanvasRenderingContext2D;
  private mapImg: HTMLCanvasElement;
  private big: HTMLCanvasElement;
  private stickC: HTMLCanvasElement;
  private trickT = 0;
  private vignetteT = 0;
  showBig = false;
  showHelp = false;
  zone = '';

  constructor(private game: Game, terrain: Terrain) {
    const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
    const root = document.createElement('div'); root.id = 'hud';
    root.innerHTML = `
      <div id="vignette"></div>
      <div id="zone" class="panel"><b id="zoneName">Meridian Isle</b><span id="modeName"></span><div id="padBadge" style="display:none"></div></div>
      <div id="mobileBar">
        <button id="mbPause">Pause</button>
        <button id="mbMap">Map</button>
        <button id="mbBoard">Board</button>
        <button id="mbHelp">Controls</button>
      </div>
      <div id="mapwrap" class="panel"><canvas id="minimap" width="200" height="200"></canvas><div id="shards"></div></div>
      <div id="vitals" class="panel">
        <div id="vitalsLabel" style="font-size:11px;opacity:.85">HEALTH</div><div class="bar"><i id="hp" style="background:#5fe07a;width:100%"></i></div>
        <div id="forceLabel" style="font-size:11px;opacity:.85">FORCE</div><div class="bar"><i id="force" style="background:#6fb7ff;width:100%"></i></div>
        <div id="stance" style="font-size:12px"></div>
      </div>
      <div id="trick" class="panel"></div>
      <div id="toasts"></div>
      <div id="prompt" class="panel"></div>
      <div id="cross"></div><div id="lead"></div><div id="lockbox"></div>
      <div id="vehicle" class="panel"></div>
      <div id="stick" class="panel"><canvas width="184" height="86"></canvas><div id="stickLabel"></div></div>
      <canvas id="bigmap" width="900" height="900"></canvas>
      <div id="help" class="panel"></div>
      <div id="hint">H controls · M map · Esc pause</div>`;
    document.body.appendChild(root);
    root.querySelectorAll<HTMLElement>('[id]').forEach((e) => { this.el[e.id] = e; });
    this.mini = this.el['minimap'] as HTMLCanvasElement;
    this.miniCtx = this.mini.getContext('2d')!;
    this.big = this.el['bigmap'] as HTMLCanvasElement;
    this.stickC = this.el['stick'].querySelector('canvas')!;
    this.mapImg = this.renderMap(terrain);
    this.el['help'].innerHTML = HELP_HTML;

    if (game.input.isTouch) {
      this.el['mobileBar'].style.display = 'flex';
      this.el['mbPause'].addEventListener('click', () => game.setPaused(!game.paused));
      this.el['mbMap'].addEventListener('click', () => this.toggleMap());
      this.el['mbBoard'].addEventListener('click', () => game.input.virtualPress('KeyB'));
      this.el['mbHelp'].addEventListener('click', () => this.toggleHelp());
    }
  }

  private renderMap(T: Terrain): HTMLCanvasElement {
    const S = 512;
    const c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d')!;
    const img = g.createImageData(S, S);
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        const x = -WORLD_HALF + (i + 0.5) * ((2 * WORLD_HALF) / S), z = -WORLD_HALF + (j + 0.5) * ((2 * WORLD_HALF) / S);
        const h = T.heightAt(x, z), s = T.surfaceAt(x, z);
        let r: number, gg: number, b: number;
        if (h < 0) { const d = Math.min(1, -h / 25); r = 30 - d * 15; gg = 95 - d * 40; b = 130 - d * 30; }
        else if (s === Surface.Track || s === Surface.Curb) { r = 40; gg = 40; b = 46; }
        else if (s === Surface.Road) { r = 70; gg = 70; b = 75; }
        else if (s === Surface.Paved) { r = 150; gg = 148; b = 140; }
        else if (h < 2.4) { r = 214; gg = 196; b = 148; }
        else { const t = Math.min(1, h / 140); r = 70 + t * 110; gg = 120 + t * 60; b = 60 + t * 110; }
        const k = (j * S + i) * 4;
        img.data[k] = r; img.data[k + 1] = gg; img.data[k + 2] = b; img.data[k + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  private set(id: string, text: string, html = false) {
    if (this.cache[id] === text) return;
    this.cache[id] = text;
    if (html) this.el[id].innerHTML = text; else this.el[id].textContent = text;
  }
  private show(id: string, on: boolean) {
    const v = on ? 'block' : 'none';
    if (this.el[id].style.display !== v) this.el[id].style.display = v;
  }

  toast(text: string, color = '#ffffff') {
    const d = document.createElement('div');
    d.textContent = text; d.style.color = color;
    this.el['toasts'].appendChild(d);
    while (this.el['toasts'].children.length > 4) this.el['toasts'].firstChild!.remove();
    setTimeout(() => { d.style.opacity = '0'; }, 2300);
    setTimeout(() => d.remove(), 2900);
  }

  hurt() { this.vignetteT = 0.35; }

  trick(text: string, pts: number, ok: boolean) {
    this.set('trick', ok ? `${text}<br><span style="color:#ffd84f">+${pts}</span>` : `<span style="color:#ff7070">${text}</span>`, true);
    this.trickT = 2.2;
  }

  toggleHelp(v?: boolean) { this.showHelp = v ?? !this.showHelp; this.show('help', this.showHelp); }
  toggleMap() { this.showBig = !this.showBig; this.show('bigmap', this.showBig); }

  update(dt: number) {
    const game = this.game, p = game.player, mode = p.mode, inp = game.input;
    const pos = game.focusPos();

    const area = NAMED_AREAS.find((a) => Math.hypot(pos.x - a.x, pos.z - a.z) < a.r);
    this.zone = area ? area.name : 'Meridian Isle';
    this.set('zoneName', this.zone);
    const skMode = (game.skate as unknown as { controlScheme?: string }).controlScheme === 'skate3' ? 'Skate 3' : 'Skater XL';
    const modeNames = {
      foot: p.saberOn ? 'On foot \u00b7 blade lit' : 'On foot',
      skate: `${skMode} \u00b7 ${game.skate.goofy ? 'Goofy' : 'Regular'}`,
      car: 'Driving',
      hover: game.activeHover ? game.activeHover.name : 'Hovercraft',
      ship: game.activeShip ? game.activeShip.name : 'Flying',
    };
    this.set('modeName', modeNames[mode]);

    // Gamepad connected badge
    this.show('padBadge', inp.pad.connected);
    if (inp.pad.connected) this.set('padBadge', '\ud83c\udfae Gamepad active');

    const taken = game.world.shards.filter((s) => s.taken).length;
    this.set('shards', `\u25c6 Shards ${taken}/${game.world.shards.length}`);

    // Vitals
    if (mode === 'ship') {
      const s = game.ship;
      this.set('vitalsLabel', 'SHIELDS / HULL');
      (this.el['hp'] as HTMLElement).style.width = `${Math.max(0, (s.shields / s.spec.maxShields) * 100)}%`;
      (this.el['hp'] as HTMLElement).style.background = '#6fd0ff';
      this.set('forceLabel', `HULL ${Math.max(0, Math.round((s.hull / s.spec.maxHull) * 100))}% \u00b7 BOOST`);
      (this.el['force'] as HTMLElement).style.width = `${s.boost}%`;
      this.set('stance', `Laser heat ${Math.round(s.heat * 100)}%${s.overheated ? ' \u2013 OVERHEATED' : ''}`);
    } else {
      this.set('vitalsLabel', 'HEALTH');
      (this.el['hp'] as HTMLElement).style.width = `${p.health}%`;
      (this.el['hp'] as HTMLElement).style.background = p.health > 35 ? '#5fe07a' : '#ff5050';
      this.set('forceLabel', 'FORCE');
      (this.el['force'] as HTMLElement).style.width = `${p.force}%`;
      if (mode === 'skate') {
        const sk = game.skate;
        const extra = sk.grind ? ` \u00b7 ${sk.grind.kind}` : sk.manual !== 'none' ? ` \u00b7 ${sk.manual === 'manual' ? 'Manual' : 'Nose Manual'}` : '';
        this.set('stance', `Score ${sk.totalScore}${extra}`);
      } else if (mode === 'foot' && p.saberOn) {
        const st = STANCES[p.stance];
        const lk = p.lockTarget ? ' \u00b7 LOCKED' : '';
        this.set('stance', `<span style="color:${st.color}">\u25cf ${st.name} stance</span> (${inp.usingGamepad ? 'LB' : 'E'})${lk}`, true);
      } else {
        this.set('stance', '');
      }
    }

    // Dynamic footer controls hint
    this.set('hint', this.contextHint());

    const prompt = game.interactPrompt();
    this.show('prompt', !!prompt);
    if (prompt) this.set('prompt', prompt, true);

    this.trickT -= dt;
    this.el['trick'].style.opacity = this.trickT > 0 ? '1' : '0';
    this.vignetteT -= dt;
    this.el['vignette'].style.opacity = this.vignetteT > 0 ? String(Math.min(1, this.vignetteT * 3)) : '0';

    this.show('vehicle', mode === 'car' || mode === 'ship' || mode === 'hover');
    if (mode === 'car' && game.activeCar) this.carPanel();
    if (mode === 'hover' && game.activeHover) this.hoverPanel();
    if (mode === 'ship') this.shipPanel();
    this.shipReticle(mode === 'ship' && game.ship.state === 'flying');

    this.show('stick', mode === 'skate');
    if (mode === 'skate') this.drawDualStick();
    this.drawMinimap(pos);
    if (this.showBig) this.drawBig();
  }

  private contextHint(): string {
    const m = this.game.player.mode;
    const gp = this.game.input.usingGamepad;
    if (gp) {
      if (m === 'skate') {
        const isOne = (this.game.skate as unknown as { controlScheme?: string }).controlScheme === 'skate3';
        return isOne
          ? 'Skate 3 mode: LS carve/spin · RS flick-it tricks & manual · LT/RT grabs · A push · B brake · ← toggle XL/S3 · Start menu'
          : 'Skater XL mode: LS/RS feet · LT/RT carve/spin · LB/RB+stick grabs · A push · B brake · ← toggle XL/S3 · Start menu';
      }
      if (m === 'car') return 'RT gas · LT brake · LS steer · A handbrake · LB/RB shift · X reset · Y exit · Start menu';
      if (m === 'hover') return 'RT throttle · LT airbrake · LS steer · A/B drift · RB/L3 boost · X reset · Y dismount · Start menu';
      if (m === 'ship') return 'LS steer · LB/RB roll · ↑/↓ throttle · A/L3 boost · RT lasers · hold/rel LT missile · Y land/exit · Start menu';
      return this.game.player.saberOn
        ? 'X/RT attack · LT block/parry · LB stance · RB push · B roll · R3 lock-on · → holster · ↓ board · Start menu'
        : 'LS move · RS look · A jump · L3 sprint · → blade · ↓ skateboard · Y enter vehicle · Back map · Start spawn menu';
    }
    if (m === 'skate') return 'W push · S brake · A/D carve · Space ollie · Q/E/R/T/Y/U/I/O/P flips · Z/C/V+WASD grabs · B step off · Esc menu';
    if (m === 'car') return 'W/S gas/brake · A/D steer · Space handbrake · E/Q shift · R reset · F exit · Esc spawn menu';
    if (m === 'hover') return 'W/S throttle/airbrake · A/D steer · Space drift · Shift boost · R reset · F dismount · Esc spawn menu';
    if (m === 'ship') return 'Space lift off · Mouse steer · A/D roll · W/S throttle · Shift boost · LMB lasers · RMB missile · F land · Esc menu';
    return 'WASD move · Q blade · B skateboard · F vehicle · F1–F6 spawn vehicles · M map · H help · Esc menu';
  }

  private carPanel() {
    const c = this.game.activeCar!;
    const kmh = Math.round(c.speed * 3.6);
    const rpmPct = Math.min(100, (c.rpm / 8600) * 100);
    const col = c.rpm > 8000 ? '#ff4040' : c.rpm > 7000 ? '#ffd040' : '#60e080';
    const lap = c.lap;
    const cur = lap.active ? this.game.time - lap.start : 0;
    const delta = lap.delta ? `<span style="color:${lap.delta < 0 ? '#60ff80' : '#ff7070'}">${lap.delta > 0 ? '+' : ''}${lap.delta.toFixed(3)}</span>` : '';
    this.set('vehicle', `<span class="gear">${c.gearLabel}</span><div class="big">${kmh}<span style="font-size:14px"> km/h</span></div>
      <div id="rpm"><i style="width:${rpmPct.toFixed(0)}%;background:${col}"></i></div>
      <div style="font-size:11px;opacity:.8">${c.auto ? 'AUTO' : 'MANUAL'} \u00b7 TC ${c.tc ? 'ON' : 'OFF'} \u00b7 ABS ON</div>
      ${lap.idx >= 0 ? `<div style="margin-top:6px;font-size:13px">Lap ${lap.count + 1} ${lap.active ? fmt(cur) : 'cross the line'} ${lap.valid ? '' : '<span style="color:#ff6060">INVALID</span>'} ${delta}<br>Last ${fmt(lap.last)} \u00b7 Best <span style="color:#c08cff">${fmt(lap.best)}</span></div>` : '<div style="font-size:11px;opacity:.7;margin-top:5px">Drive to Meridian Ring for lap timing</div>'}`, true);
  }

  private hoverPanel() {
    const hv = this.game.activeHover!;
    const kmh = Math.round(hv.speed * 3.6);
    const lap = hv.lap;
    const cur = lap.active ? this.game.time - lap.start : 0;
    const delta = lap.delta ? `<span style="color:${lap.delta < 0 ? '#60ff80' : '#ff7070'}">${lap.delta > 0 ? '+' : ''}${lap.delta.toFixed(3)}</span>` : '';
    const heatRow = hv.kind === 'podracer'
      ? `<div style="font-size:11px">ENGINE HEAT</div><div class="bar"><i style="width:${Math.round(hv.heat * 100)}%;background:${hv.heat > 0.8 ? '#ff4040' : '#ff80f0'}"></i></div>`
      : '';
    this.set('vehicle', `<span class="gear" style="font-size:18px;color:${hv.kind === 'podracer' ? '#ff80ff' : '#5ff0ff'}">${hv.kind === 'podracer' ? 'POD' : 'BIKE'}</span><div class="big">${kmh}<span style="font-size:14px"> km/h</span></div>
      <div style="font-size:11px;margin-top:4px">BOOST${hv.boosting ? ' \u00b7 ACTIVE' : ''}</div><div class="bar"><i style="width:${Math.round(hv.boost)}%;background:#5ff0ff"></i></div>
      ${heatRow}
      ${lap.idx >= 0 ? `<div style="margin-top:6px;font-size:13px">Lap ${lap.count + 1} ${lap.active ? fmt(cur) : 'cross the line'} ${lap.valid ? '' : '<span style="color:#ff6060">INVALID</span>'} ${delta}<br>Last ${fmt(lap.last)} \u00b7 Best <span style="color:#c08cff">${fmt(lap.best)}</span></div>` : '<div style="font-size:11px;opacity:.7;margin-top:4px">Race on Meridian Ring for lap timing</div>'}`, true);
  }

  private shipPanel() {
    const s = this.game.ship;
    const gp = this.game.input.usingGamepad;
    const st = s.state === 'landed' ? `LANDED \u2013 ${gp ? 'A' : 'Space'} to lift off` : s.state === 'flying' ? `${Math.round(s.speed * 3.6)} km/h \u00b7 ALT ${Math.round(s.altitude)} m` : s.state.toUpperCase();
    this.set('vehicle', `<div style="font-size:18px;font-weight:700">${st}</div>
      <div style="font-size:11px;margin-top:4px">THROTTLE</div><div class="bar"><i style="width:${(s.throttle * 100).toFixed(0)}%;background:#ffd84f"></i></div>
      <div style="font-size:11px">LASER HEAT</div><div class="bar"><i style="width:${(s.heat * 100).toFixed(0)}%;background:${s.overheated ? '#ff4040' : '#ff9a40'}"></i></div>
      <div style="font-size:11px">${s.missileCD > 0 ? 'Missile reloading\u2026' : s.lock.target ? (s.lock.t >= 1 ? `<b style="color:#ff6030">LOCKED \u2013 release ${gp ? 'LT' : 'RMB'}</b>` : 'Locking\u2026') : `Hold ${gp ? 'LT' : 'RMB'} on a target to lock`}</div>`, true);
  }

  private project(v: THREE.Vector3): { x: number; y: number; vis: boolean } {
    const p = v.clone().project(this.game.camera);
    return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight, vis: p.z < 1 && p.z > -1 };
  }

  private shipReticle(on: boolean) {
    this.show('cross', on);
    if (!on) { this.show('lead', false); this.show('lockbox', false); return; }
    const s = this.game.ship;
    const aim = this.project(s.pos.clone().addScaledVector(s.forward, 250));
    this.el['cross'].style.left = `${aim.x}px`; this.el['cross'].style.top = `${aim.y}px`;
    const lead = this.game.enemies.leadPoint(s.pos, s.forward, 560 + s.speed);
    const lp = lead ? this.project(lead.point) : null;
    this.show('lead', !!lp && lp.vis);
    if (lp) { this.el['lead'].style.left = `${lp.x}px`; this.el['lead'].style.top = `${lp.y}px`; }
    const lt = s.lock.target;
    const lb = lt ? this.project(lt.pos) : null;
    this.show('lockbox', !!lb && lb.vis);
    if (lb && lt) {
      this.el['lockbox'].style.left = `${lb.x}px`; this.el['lockbox'].style.top = `${lb.y}px`;
      this.el['lockbox'].style.borderStyle = s.lock.t >= 1 ? 'solid' : 'dashed';
      this.el['lockbox'].style.transform = `scale(${s.lock.t >= 1 ? 1 : 1.6 - s.lock.t * 0.6})`;
    }
  }

  /** Dual-stick Skater XL visualiser (Left Foot + Right Foot). */
  private drawDualStick() {
    const g = this.stickC.getContext('2d')!;
    const sk = this.game.skate;
    g.clearRect(0, 0, 184, 86);
    const drawOne = (cx: number, vec: THREE.Vector2, trail: THREE.Vector2[], label: string, accent: string) => {
      const cy = 40, r = 32;
      g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 2;
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(cx - r, cy); g.lineTo(cx + r, cy); g.moveTo(cx, cy - r); g.lineTo(cx, cy + r); g.stroke();
      g.strokeStyle = accent; g.lineWidth = 2; g.beginPath();
      trail.forEach((s, i) => { const x = cx + s.x * r, y = cy + s.y * r; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      g.stroke();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(cx + vec.x * r, cy + vec.y * r, 5, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(255,255,255,.85)'; g.font = 'bold 10px system-ui'; g.textAlign = 'center';
      g.fillText(label, cx, 83);
    };
    const isOne = (sk as unknown as { controlScheme?: string }).controlScheme === 'skate3';
    drawOne(46, sk.leftStick, sk.leftTrail, isOne ? 'L · STEER' : sk.goofy ? 'L · BACK' : 'L · FRONT', '#5ff0ff');
    drawOne(138, sk.rightStick, sk.rightTrail, isOne ? 'R · FLICK-IT' : sk.goofy ? 'R · FRONT' : 'R · BACK', '#ffd84f');
    const grabText = sk.grab !== 'none' ? `GRAB: ${sk.grab.toUpperCase()}` : '';
    this.set('stickLabel', grabText || (sk.manual !== 'none' ? (sk.manual === 'manual' ? 'MANUAL' : 'NOSE MANUAL') : sk.grind ? sk.grind.kind : (isOne ? 'SKATE 3 (1-STICK)' : 'SKATER XL (2-STICK)')));
  }

  private markers(g: CanvasRenderingContext2D, toPx: (x: number, z: number) => [number, number], scale: number) {
    const game = this.game;
    for (const s of game.world.shards) if (!s.taken) { const [x, y] = toPx(s.pos.x, s.pos.z); g.fillStyle = '#5ff0ff'; g.fillRect(x - 2.5 * scale, y - 2.5 * scale, 5 * scale, 5 * scale); }
    for (const e of game.enemies.ground) if (e.alive) { const [x, y] = toPx(e.pos.x, e.pos.z); g.fillStyle = '#ff4040'; g.beginPath(); g.arc(x, y, 2.5 * scale, 0, 7); g.fill(); }
    for (const f of game.enemies.fighters) if (f.alive) { const [x, y] = toPx(f.pos.x, f.pos.z); g.fillStyle = '#ff8a3a'; g.beginPath(); g.arc(x, y, 3 * scale, 0, 7); g.fill(); }
    for (const c of game.cars) { const [x, y] = toPx(c.pos.x, c.pos.z); g.fillStyle = '#ffd84f'; g.fillRect(x - 3 * scale, y - 3 * scale, 6 * scale, 6 * scale); }
    for (const hv of game.hovers) { const [x, y] = toPx(hv.pos.x, hv.pos.z); g.fillStyle = hv.kind === 'podracer' ? '#ff70ff' : '#5ff0ff'; g.fillRect(x - 3 * scale, y - 3 * scale, 6 * scale, 6 * scale); }
    for (const s of game.ships) {
      const [x, y] = toPx(s.pos.x, s.pos.z);
      g.fillStyle = s.variant === 'awing' ? '#ff6464' : s.variant === 'tie_interceptor' ? '#70ff88' : '#9fd0ff';
      g.beginPath(); g.moveTo(x, y - 5 * scale); g.lineTo(x + 4 * scale, y + 4 * scale); g.lineTo(x - 4 * scale, y + 4 * scale); g.fill();
    }
    const pos = game.focusPos();
    const [px, py] = toPx(pos.x, pos.z);
    const yaw = game.focusYaw();
    g.save(); g.translate(px, py); g.rotate(-yaw + Math.PI);
    g.fillStyle = '#ffffff'; g.strokeStyle = '#000'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, -7 * scale); g.lineTo(5 * scale, 6 * scale); g.lineTo(0, 3 * scale); g.lineTo(-5 * scale, 6 * scale); g.closePath(); g.fill(); g.stroke();
    g.restore();
  }

  private drawMinimap(pos: THREE.Vector3) {
    const g = this.miniCtx, W = 200;
    const span = this.game.player.mode === 'ship' ? 1400 : this.game.player.mode === 'car' ? 700 : 360;
    const S = this.mapImg.width, k = S / (2 * WORLD_HALF);
    const sx = (pos.x + WORLD_HALF - span / 2) * k, sy = (pos.z + WORLD_HALF - span / 2) * k;
    g.fillStyle = '#123'; g.fillRect(0, 0, W, W);
    g.drawImage(this.mapImg, sx, sy, span * k, span * k, 0, 0, W, W);
    const toPx = (x: number, z: number): [number, number] => [((x - pos.x) / span + 0.5) * W, ((z - pos.z) / span + 0.5) * W];
    this.markers(g, toPx, 1);
    g.fillStyle = 'rgba(255,255,255,.8)'; g.font = '10px sans-serif'; g.fillText('N', W / 2 - 3, 11);
  }

  private drawBig() {
    const g = this.big.getContext('2d')!, W = this.big.width;
    g.drawImage(this.mapImg, 0, 0, W, W);
    const toPx = (x: number, z: number): [number, number] => [((x + WORLD_HALF) / (2 * WORLD_HALF)) * W, ((z + WORLD_HALF) / (2 * WORLD_HALF)) * W];
    g.font = 'bold 15px system-ui'; g.textAlign = 'center';
    for (const a of NAMED_AREAS) {
      const [x, y] = toPx(a.x, a.z);
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillText(a.name, x + 1, y + 1);
      g.fillStyle = a.color; g.fillText(a.name, x, y);
    }
    this.markers(g, toPx, 1.6);
    g.textAlign = 'left';
  }
}

const HELP_HTML = `<h3 style="margin:0 0 8px">Meridian Isle \u2013 Controls (Keyboard+Mouse &amp; Gamepad)</h3>
<table>
<tr><td>On foot</td><td><b>KB:</b> WASD move · Mouse look · Shift sprint · Space jump · F vehicle · B board<br><b>Pad:</b> LS move · RS look · L3 sprint · A jump · Y vehicle · D-pad ↓ board</td></tr>
<tr><td>Energy blade</td><td><b>KB:</b> Q ignite · LMB swing (movement key picks direction) · RMB block / timed <b>Perfect Parry</b> / aimed deflect · E stance · G force push · C dodge roll · Tab lock-on · LMB+RMB spin · Strong+Jump+W+LMB Death From Above<br><b>Pad:</b> D-pad → ignite · X/RT swing · LT block/parry · LB stance · RB push · B roll · R3 lock-on</td></tr>
<tr><td>Skateboard<br>(Full Skater XL!)</td><td><b>Pad:</b> <b>LS = Left Foot</b>, <b>RS = Right Foot</b> · <b>LT/RT</b> carve &amp; spin · <b>A</b> push · <b>B</b> brake/powerslide · <b>Flips:</b> pull back foot down &amp; release (Ollie) / push front foot up (Nollie) + flick sideways for Kickflip/Heelflip (hold for Double/Triple!), scoop for Shuv/360 Shuv/Varial/360 Tre Flip/Laser/Hardflip/Inward Heel/Impossible/Dolphin/Hospital/Late Flip! · <b>Grabs (12):</b> hold <b>LB</b> (front: Melon/Nose/Mute/Method/Japan), <b>RB</b> (back: Indy/Tail/Stalefish/Benihana/Christ Air), or <b>LB+RB</b> (Cannonball/Rocket Air) + stick direction · <b>Grinds:</b> 50-50, 5-0, Nosegrind, Crooked, Smith, Boardslide · X stance · Y/↓ off<br><b>KB:</b> W/S push/brake · A/D carve · Space ollie · Q/E kick/heel (hold=double/triple) · R 360 flip · T hardflip · Y impossible · U dolphin · I laser · O varial · P inward heel · Z/C/V + WASD grabs · B step off</td></tr>
<tr><td>GT3 car</td><td><b>KB:</b> W/S gas/brake · A/D steer · Space handbrake · E/Q shift · T auto · C TC · R reset · F exit<br><b>Pad:</b> RT gas · LT brake · LS steer · A/B handbrake · RB/LB shift · ↑ auto/manual · ↓ TC · X reset · Y exit</td></tr>
<tr><td>Speeder &amp; Podracer</td><td><b>KB:</b> W/S throttle/airbrake · A/D steer · Space drift · Shift boost · R reset · F dismount<br><b>Pad:</b> RT throttle · LT airbrake · LS steer · A/B drift · RB/L3 boost · X reset · Y dismount (parked at Meridian Ring, or spawn via Menu!)</td></tr>
<tr><td>Starfighter</td><td><b>KB:</b> Space lift off · Mouse steer · A/D roll · W/S throttle · Shift boost · LMB lasers · hold/release RMB missile · F land/exit<br><b>Pad:</b> A/RT lift off · LS steer · LB/RB or RS-X roll · ↑/↓ or RS-Y throttle · A/L3 boost · RT/X lasers · hold/release LT missile · Y land/exit</td></tr>
<tr><td>Menu &amp; Debug</td><td><b>Esc</b> or <b>Start / Options</b> opens the Menu &amp; Debug Spawner (spawn GT3 Car / Starfighter / Speeder Bike / Podracer nearby + Fast Travel) · Hotkeys: <b>F1–F4</b> spawn vehicles · <b>M / Back</b> map · <b>H</b> help</td></tr>
</table>
<p style="margin:8px 0 0;opacity:.78">Research prototype \u2013 no data is collected. Character: Quaternius Universal Animation Library (CC0).</p>`;
