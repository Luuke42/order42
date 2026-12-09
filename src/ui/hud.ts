import * as THREE from 'three';
import type { Game } from '../game';
import { NAMED_AREAS } from '../world/layout';
import { Surface, Terrain, WORLD_HALF } from '../world/terrain';
import { STANCES } from '../combat/saber';
import { fmt } from '../vehicles/car';

const css = `
#hud{position:fixed;inset:0;pointer-events:none;font-family:system-ui,Segoe UI,Roboto,sans-serif;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.7);user-select:none}
#hud .panel{position:absolute;background:rgba(10,14,20,.45);border-radius:8px;padding:8px 12px;backdrop-filter:blur(3px)}
#zone{top:14px;left:14px;font-size:15px}
#zone b{font-size:19px;display:block}
#mapwrap{top:14px;right:14px;padding:6px}
#minimap{width:200px;height:200px;border-radius:6px;display:block}
#shards{font-size:13px;margin-top:4px;text-align:center}
#vitals{bottom:16px;left:16px;width:230px}
.bar{height:9px;background:rgba(255,255,255,.15);border-radius:5px;margin:4px 0 7px;overflow:hidden}
.bar>i{display:block;height:100%;border-radius:5px;transition:width .1s}
#prompt{bottom:110px;left:50%;transform:translateX(-50%);font-size:17px;display:none}
#cross{position:absolute;width:26px;height:26px;margin:-13px 0 0 -13px;border:2px solid rgba(160,255,190,.85);border-radius:50%;display:none}
#cross:after{content:'';position:absolute;left:50%;top:50%;width:4px;height:4px;margin:-2px;background:#aff;border-radius:2px}
#lead{position:absolute;width:14px;height:14px;margin:-7px 0 0 -7px;border:2px solid #ffd060;transform:rotate(45deg);display:none}
#lockbox{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border:2px dashed #ff9040;display:none}
#vehicle{bottom:16px;right:16px;min-width:240px;font-variant-numeric:tabular-nums;display:none}
#vehicle .big{font-size:38px;font-weight:700;line-height:1}
#vehicle .gear{font-size:38px;font-weight:700;float:right;line-height:1;color:#ffd84f}
#rpm{height:10px;margin:8px 0;background:rgba(255,255,255,.15);border-radius:4px;overflow:hidden}
#rpm>i{display:block;height:100%}
#trick{top:70px;left:50%;transform:translateX(-50%);font-size:22px;font-weight:700;text-align:center;transition:opacity .4s;opacity:0}
#toasts{position:absolute;top:120px;left:50%;transform:translateX(-50%);text-align:center}
#toasts div{font-size:16px;margin:4px 0;padding:4px 12px;background:rgba(0,0,0,.35);border-radius:6px;transition:opacity .5s}
#vignette{position:absolute;inset:0;box-shadow:inset 0 0 160px rgba(255,0,0,.85);opacity:0;transition:opacity .25s}
#stick{bottom:16px;left:50%;transform:translateX(-50%);display:none;padding:6px}
#stick canvas{display:block}
#bigmap{position:absolute;inset:5vh 50% auto auto;transform:translateX(50%);width:90vh;height:90vh;display:none;border-radius:10px;background:#0b1320;box-shadow:0 0 40px rgba(0,0,0,.6)}
#help{left:50%;top:50%;transform:translate(-50%,-50%);max-width:760px;font-size:14px;line-height:1.5;display:none;background:rgba(10,14,20,.85)}
#help table{border-collapse:collapse}#help td{padding:2px 10px;vertical-align:top}#help td:first-child{color:#ffd84f;white-space:nowrap}
#hint{bottom:16px;left:50%;transform:translateX(-50%);font-size:12px;opacity:.75}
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
      <div id="zone" class="panel"><b id="zoneName">Meridian Isle</b><span id="modeName"></span></div>
      <div id="mapwrap" class="panel"><canvas id="minimap" width="200" height="200"></canvas><div id="shards"></div></div>
      <div id="vitals" class="panel">
        <div id="vitalsLabel" style="font-size:12px;opacity:.85">HEALTH</div><div class="bar"><i id="hp" style="background:#5fe07a;width:100%"></i></div>
        <div id="forceLabel" style="font-size:12px;opacity:.85">FORCE</div><div class="bar"><i id="force" style="background:#6fb7ff;width:100%"></i></div>
        <div id="stance" style="font-size:13px"></div>
      </div>
      <div id="trick" class="panel"></div>
      <div id="toasts"></div>
      <div id="prompt" class="panel"></div>
      <div id="cross"></div><div id="lead"></div><div id="lockbox"></div>
      <div id="vehicle" class="panel"></div>
      <div id="stick" class="panel"><canvas width="90" height="90"></canvas></div>
      <canvas id="bigmap" width="900" height="900"></canvas>
      <div id="help" class="panel"></div>
      <div id="hint">H help · M map · Esc pause</div>`;
    document.body.appendChild(root);
    root.querySelectorAll<HTMLElement>('[id]').forEach((e) => { this.el[e.id] = e; });
    this.mini = this.el['minimap'] as HTMLCanvasElement;
    this.miniCtx = this.mini.getContext('2d')!;
    this.big = this.el['bigmap'] as HTMLCanvasElement;
    this.stickC = this.el['stick'].querySelector('canvas')!;
    this.mapImg = this.renderMap(terrain);
    this.el['help'].innerHTML = HELP_HTML;
  }

  private renderMap(T: Terrain): HTMLCanvasElement {
    const S = 512;
    const c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d')!;
    const img = g.createImageData(S, S);
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        const x = -WORLD_HALF + (i + 0.5) * (2 * WORLD_HALF / S), z = -WORLD_HALF + (j + 0.5) * (2 * WORLD_HALF / S);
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
    setTimeout(() => { d.style.opacity = '0'; }, 2200);
    setTimeout(() => d.remove(), 2800);
  }

  hurt() { this.vignetteT = 0.35; }

  trick(text: string, pts: number, ok: boolean) {
    this.set('trick', ok ? `${text}<br><span style="color:#ffd84f">+${pts}</span>` : `<span style="color:#ff7070">${text}</span>`, true);
    this.trickT = 2.2;
  }

  toggleHelp(v?: boolean) { this.showHelp = v ?? !this.showHelp; this.show('help', this.showHelp); }
  toggleMap() { this.showBig = !this.showBig; this.show('bigmap', this.showBig); }

  update(dt: number) {
    const game = this.game, p = game.player, mode = p.mode;
    const pos = game.focusPos();
    // zone
    const area = NAMED_AREAS.find((a) => Math.hypot(pos.x - a.x, pos.z - a.z) < a.r);
    this.zone = area ? area.name : 'Meridian Isle';
    this.set('zoneName', this.zone);
    const modeNames = { foot: p.saberOn ? 'On foot \u00b7 blade lit' : 'On foot', skate: 'Skateboarding', car: 'Driving', ship: 'Flying' };
    this.set('modeName', modeNames[mode]);
    const taken = game.world.shards.filter((s) => s.taken).length;
    this.set('shards', `\u25c6 Data shards ${taken}/${game.world.shards.length}`);
    // vitals
    if (mode === 'ship') {
      const s = game.ship;
      this.set('vitalsLabel', 'SHIELDS / HULL');
      (this.el['hp'] as HTMLElement).style.width = `${Math.max(0, s.shields)}%`;
      (this.el['hp'] as HTMLElement).style.background = '#6fd0ff';
      this.set('forceLabel', `HULL ${Math.max(0, Math.round(s.hull))}% \u00b7 BOOST`);
      (this.el['force'] as HTMLElement).style.width = `${s.boost}%`;
      this.set('stance', `Laser heat ${Math.round(s.heat * 100)}%${s.overheated ? ' \u2013 OVERHEATED' : ''}`);
    } else {
      this.set('vitalsLabel', 'HEALTH');
      (this.el['hp'] as HTMLElement).style.width = `${p.health}%`;
      (this.el['hp'] as HTMLElement).style.background = p.health > 35 ? '#5fe07a' : '#ff5050';
      this.set('forceLabel', 'FORCE');
      (this.el['force'] as HTMLElement).style.width = `${p.force}%`;
      if (mode === 'skate') this.set('stance', `Skate score ${game.skate.totalScore}`);
      else if (mode === 'foot' && p.saberOn) { const st = STANCES[p.stance]; this.set('stance', `<span style="color:${st.color}">\u25cf ${st.name} stance</span> (E)`, true); }
      else this.set('stance', '');
    }
    // prompt
    const prompt = game.interactPrompt();
    this.show('prompt', !!prompt);
    if (prompt) this.set('prompt', prompt, true);
    // trick feed
    this.trickT -= dt;
    this.el['trick'].style.opacity = this.trickT > 0 ? '1' : '0';
    // damage vignette
    this.vignetteT -= dt;
    this.el['vignette'].style.opacity = this.vignetteT > 0 ? String(Math.min(1, this.vignetteT * 3)) : '0';
    // vehicle panel
    this.show('vehicle', mode === 'car' || mode === 'ship');
    if (mode === 'car' && game.activeCar) this.carPanel();
    if (mode === 'ship') this.shipPanel();
    this.shipReticle(mode === 'ship' && game.ship.state === 'flying');
    // skate stick
    this.show('stick', mode === 'skate');
    if (mode === 'skate') this.drawStick();
    this.drawMinimap(pos);
    if (this.showBig) this.drawBig(pos);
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
      <div style="font-size:12px;opacity:.8">${c.auto ? 'AUTO' : 'MANUAL'} \u00b7 TC ${c.tc ? 'ON' : 'OFF'} \u00b7 ABS ON</div>
      ${lap.idx >= 0 ? `<div style="margin-top:6px;font-size:14px">Lap ${lap.count + 1} ${lap.active ? fmt(cur) : 'cross the line'} ${lap.valid ? '' : '<span style="color:#ff6060">INVALID</span>'} ${delta}<br>Last ${fmt(lap.last)} \u00b7 Best <span style="color:#c08cff">${fmt(lap.best)}</span></div>` : '<div style="font-size:12px;opacity:.7;margin-top:6px">Drive to the Meridian Ring for lap timing</div>'}`, true);
  }

  private shipPanel() {
    const s = this.game.ship;
    const st = s.state === 'landed' ? 'LANDED \u2013 Space to lift off' : s.state === 'flying' ? `${Math.round(s.speed * 3.6)} km/h \u00b7 ALT ${Math.round(s.altitude)} m` : s.state.toUpperCase();
    this.set('vehicle', `<div style="font-size:20px;font-weight:700">${st}</div>
      <div style="font-size:12px;margin-top:4px">THROTTLE</div><div class="bar"><i style="width:${(s.throttle * 100).toFixed(0)}%;background:#ffd84f"></i></div>
      <div style="font-size:12px">LASER HEAT</div><div class="bar"><i style="width:${(s.heat * 100).toFixed(0)}%;background:${s.overheated ? '#ff4040' : '#ff9a40'}"></i></div>
      <div style="font-size:12px">${s.missileCD > 0 ? 'Missile reloading\u2026' : s.lock.target ? (s.lock.t >= 1 ? '<b style="color:#ff6030">LOCKED \u2013 release RMB</b>' : 'Locking\u2026') : 'Hold RMB on a target to lock'}</div>`, true);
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

  private drawStick() {
    const g = this.stickC.getContext('2d')!;
    const sk = this.game.skate;
    g.clearRect(0, 0, 90, 90);
    g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = 2;
    g.beginPath(); g.arc(45, 45, 38, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(255,216,79,.8)'; g.beginPath();
    sk.stickTrail.forEach((s, i) => { const x = 45 + s.x * 38, y = 45 + s.y * 38; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(45 + sk.stick.x * 38, 45 + sk.stick.y * 38, 6, 0, Math.PI * 2); g.fill();
  }

  private markers(g: CanvasRenderingContext2D, toPx: (x: number, z: number) => [number, number], scale: number) {
    const game = this.game;
    for (const s of game.world.shards) if (!s.taken) { const [x, y] = toPx(s.pos.x, s.pos.z); g.fillStyle = '#5ff0ff'; g.fillRect(x - 2.5 * scale, y - 2.5 * scale, 5 * scale, 5 * scale); }
    for (const e of game.enemies.ground) if (e.alive) { const [x, y] = toPx(e.pos.x, e.pos.z); g.fillStyle = '#ff4040'; g.beginPath(); g.arc(x, y, 2.5 * scale, 0, 7); g.fill(); }
    for (const f of game.enemies.fighters) if (f.alive) { const [x, y] = toPx(f.pos.x, f.pos.z); g.fillStyle = '#ff8a3a'; g.beginPath(); g.arc(x, y, 3 * scale, 0, 7); g.fill(); }
    for (const c of game.cars) { const [x, y] = toPx(c.pos.x, c.pos.z); g.fillStyle = '#ffd84f'; g.fillRect(x - 3 * scale, y - 3 * scale, 6 * scale, 6 * scale); }
    { const s = game.ship; const [x, y] = toPx(s.pos.x, s.pos.z); g.fillStyle = '#9fd0ff'; g.beginPath(); g.moveTo(x, y - 5 * scale); g.lineTo(x + 4 * scale, y + 4 * scale); g.lineTo(x - 4 * scale, y + 4 * scale); g.fill(); }
    // player arrow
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

  private drawBig(pos: THREE.Vector3) {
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

const HELP_HTML = `<h3 style="margin:0 0 6px">Meridian Isle \u2013 controls</h3>
<table>
<tr><td>On foot</td><td>WASD move \u00b7 mouse look \u00b7 Shift sprint \u00b7 Space jump \u00b7 F enter car / ship \u00b7 B skateboard</td></tr>
<tr><td>Energy blade</td><td>Q ignite/holster \u00b7 LMB attack \u2013 direction comes from the movement key you hold (W overhead, A/D sideways, S uppercut, diagonals) \u00b7 hold RMB = block / aimed deflection \u00b7 E stance (fast/medium/strong) \u00b7 G force push \u00b7 LMB+RMB spin attack \u00b7 strong stance: jump + W + attack = death from above</td></tr>
<tr><td>Skateboard</td><td>W push \u00b7 S brake \u00b7 A/D carve (spin in the air) \u00b7 <b>hold RMB and flick the mouse</b>: down\u2192up ollie, down\u2192up-left kickflip, down\u2192up-right heelflip, down\u2192left/right shove-it, up\u2192down nollie \u00b7 Space quick ollie \u00b7 land on rails/ledges/coping to grind \u00b7 B step off</td></tr>
<tr><td>GT3 car</td><td>W throttle \u00b7 S brake (hold at standstill for reverse) \u00b7 A/D steer \u00b7 Space handbrake \u00b7 E/Q shift \u00b7 T auto/manual \u00b7 C traction control \u00b7 R reset \u00b7 F exit</td></tr>
<tr><td>Starfighter</td><td>Space/W lift off \u00b7 mouse pitch/yaw \u00b7 A/D roll \u00b7 W/S throttle \u00b7 Shift boost \u00b7 LMB lasers \u00b7 hold RMB to lock, release to fire a missile \u00b7 F land (slow, low) / exit</td></tr>
<tr><td>General</td><td>M map \u00b7 H this help \u00b7 Esc pause \u00b7 gamepad partially supported</td></tr>
</table>
<p style="margin:8px 0 0;opacity:.8">Research prototype \u2013 no data is collected. Placeholder art only.</p>`;
