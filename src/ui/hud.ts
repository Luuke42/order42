import * as THREE from 'three';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { NAMED_AREAS } from '../world/layout';
import { Surface, Terrain, WORLD_HALF } from '../world/terrain';
import { STANCES } from '../combat/saber';
import { FORCE_POWERS } from '../player/player';
import { fmt } from '../vehicles/car';
import { TouchControls } from './touchControls';
import { LensFX } from './lensFx';

/**
 * OW Research HUD — Jedi Academy + Assetto Corsa Competizione (ACC) hybrid aesthetic:
 * - Chamfered dark carbon telemetry panels with subtle cyan/crimson accent strips
 * - JKA luminous crimson Health + azure Force bars & colored Stance chevron badge
 * - ACC segmented LED RPM shift bar, framed gear box, and crisp tabular telemetry
 * - Interactive clickable Minimap & Full Map fast-travel + optional mobile touch controls
 */
const css = `
#hud{position:fixed;inset:0;pointer-events:none;font-family:'Segoe UI',Inter,system-ui,-apple-system,Roboto,sans-serif;color:#eef6ff;text-shadow:0 1px 2px rgba(0,0,0,.6);user-select:none;-webkit-user-select:none}
#hud .panel{position:absolute;background:linear-gradient(155deg,rgba(10,15,24,.72),rgba(6,10,16,.80));clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px);padding:6px 10px;backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);border:1px solid rgba(95,212,255,.18);box-shadow:0 6px 20px rgba(0,0,0,.32)}
#zone{top:max(10px,env(safe-area-inset-top));left:max(10px,env(safe-area-inset-left));font-size:10.5px;letter-spacing:.06em;text-transform:uppercase;padding:5px 11px;border-left:2.5px solid #38d4ff}
#zone b{font-size:13px;font-weight:800;display:block;letter-spacing:.07em;color:#fff}
#modeName{color:#8ad8ff;font-weight:600}
#padBadge{display:inline-block;margin-top:3px;font-size:9.5px;padding:1px 6px;background:rgba(56,212,255,.14);color:#9beeff;border-left:2px solid #38d4ff;letter-spacing:.05em}
#mapwrap{top:max(10px,env(safe-area-inset-top));right:max(10px,env(safe-area-inset-right));padding:5px;pointer-events:auto;border-top:2px solid rgba(56,212,255,.45);transition:background .15s}
#mapwrap:hover{background:rgba(10,16,26,.88)}
#minimap{width:108px;height:108px;display:block;cursor:crosshair;opacity:.94;border:1px solid rgba(56,212,255,.28)}
#miniTip{font-size:8px;opacity:.62;text-align:center;margin-top:2px;color:#8ad8ff;letter-spacing:.06em;text-transform:uppercase}
#shards{font-size:9.5px;margin-top:1px;text-align:center;color:#d6ecff;font-variant-numeric:tabular-nums;letter-spacing:.04em}
#vitals{bottom:max(24px,env(safe-area-inset-bottom));left:max(10px,env(safe-area-inset-left));width:222px;padding:7px 10px;border-left:2.5px solid #e63946;transition:bottom .12s}
#hud.touch-on #vitals{bottom:max(146px,calc(env(safe-area-inset-bottom) + 142px))}
#hud.touch-on #vehicle{bottom:max(146px,calc(env(safe-area-inset-bottom) + 142px))}
#vitalsLabel,#forceLabel{font-size:9px !important;letter-spacing:.10em;text-transform:uppercase;color:#a8c4dc !important;font-weight:700}
.bar{height:5px;background:rgba(255,255,255,.10);margin:3px 0 6px;overflow:hidden;border:1px solid rgba(255,255,255,.06)}
.bar>i{display:block;height:100%;transition:width .07s;box-shadow:0 0 8px currentColor}
#stance{font-size:10.5px !important;font-weight:700;letter-spacing:.06em;text-transform:uppercase}
#forcePowers{display:flex;gap:3px;margin-top:5px}
#forcePowers span{flex:1;text-align:center;font-size:8.5px;font-weight:800;letter-spacing:.06em;padding:2px 2px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.10);color:rgba(220,238,255,.55)}
#forcePowers span.on{background:rgba(56,212,255,.26);border-color:#5ff0ff;color:#fff;box-shadow:0 0 8px rgba(88,224,255,.45)}
#meltdownBanner{position:absolute;top:112px;left:50%;transform:translateX(-50%);display:none;padding:7px 18px;font-size:12.5px;font-weight:900;letter-spacing:.09em;text-transform:uppercase;color:#fff;background:rgba(165,16,24,.90);border:1.5px solid #ff5858;box-shadow:0 0 26px rgba(255,35,35,.72);clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px);white-space:nowrap}
#assaultBar{position:absolute;top:max(8px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:2;display:none;width:min(460px,84vw);padding:5px 14px 6px;background:linear-gradient(180deg,rgba(8,24,48,.66),rgba(6,18,36,.46));clip-path:polygon(0 0,100% 0,calc(100% - 12px) 100%,12px 100%);border-top:2px solid rgba(112,216,255,.72);border-bottom:1px solid rgba(112,216,255,.38);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);box-shadow:0 4px 18px rgba(0,12,32,.38);text-align:center}
#assaultBar .abRow{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:10px}
#assaultBar .abSide{display:flex;align-items:center;gap:7px}
#assaultBar .abSide.emp{flex-direction:row-reverse}
#assaultBar .abLabel{font-size:8.5px;font-weight:700;letter-spacing:.11em;text-transform:uppercase;line-height:1.1;white-space:nowrap}
#assaultBar .abCount{font-size:20px;font-weight:800;line-height:1;font-variant-numeric:tabular-nums;min-width:28px;text-shadow:0 0 10px currentColor}
#assaultBar .abTrack{flex:1;height:6px;background:rgba(110,205,255,.12);border:1px solid rgba(110,205,255,.30);overflow:hidden;display:flex}
#assaultBar .abSide.all .abTrack{justify-content:flex-end}
#assaultBar .abSide.emp .abTrack{justify-content:flex-start}
#assaultBar .abTrack>i{display:block;height:100%;transition:width .16s ease-out}
#assaultBar .abMid{font-size:8.5px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#a8e6ff;padding:0 6px;border-left:1px solid rgba(112,216,255,.32);border-right:1px solid rgba(112,216,255,.32);white-space:nowrap}
#assaultBar .abObj{margin-top:3px;font-size:9px;font-weight:700;color:#bceaff;letter-spacing:.09em;text-transform:uppercase;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#assaultRespawn{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);display:none;padding:12px 26px;font-size:14px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#e8f8ff;background:rgba(8,22,42,.78);border:1px solid rgba(112,216,255,.55);border-top:2px solid #ff5850;clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px);text-align:center}
#hud.assault-on #toasts{top:64px}
#hud.assault-on #zone,#hud.assault-on #vitals,#hud.assault-on #vehicle,#hud.assault-on #cross,#hud.assault-on #lead,#hud.assault-on #lockbox{display:none !important}
#hud.assault-on #hint{background:rgba(6,18,36,.42);border-color:rgba(112,216,255,.24);color:#a4e2ff;opacity:.68}
#hud.ui-hidden > *:not(#lensFx):not(#help):not(#bigmapWrap){display:none !important}
#prompt{bottom:96px;left:50%;transform:translateX(-50%);font-size:11.5px;padding:5px 14px;display:none;letter-spacing:.05em;text-transform:uppercase;border-left:2.5px solid #ffd84f}
#cross{position:absolute;width:24px;height:24px;margin:-12px 0 0 -12px;border:1.5px solid rgba(110,240,255,.88);border-radius:50%;display:none;box-shadow:0 0 6px rgba(95,240,255,.45)}
#cross:after{content:'';position:absolute;left:50%;top:50%;width:3px;height:3px;margin:-1.5px;background:#fff;border-radius:2px}
#lead{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border:1.5px solid #ffd84f;transform:rotate(45deg);display:none}
#lockbox{position:absolute;width:40px;height:40px;margin:-20px 0 0 -20px;border:1.5px dashed #ff5840;display:none}
#missionObj{top:max(72px,calc(env(safe-area-inset-top) + 62px));left:max(10px,env(safe-area-inset-left));max-width:295px;padding:7px 11px;display:none;border-left:3px solid #ffd84f}
#missionObj .mTag{font-size:9px;letter-spacing:.12em;color:#ffd84f;font-weight:800;text-transform:uppercase}
#missionObj .mTitle{font-size:12px;font-weight:800;color:#fff;margin-top:2px;letter-spacing:.03em}
#missionObj .mDetail{font-size:10.5px;color:#b8d8f0;margin-top:2px;line-height:1.35}
#waypoint{position:absolute;display:none;transform:translate(-50%,-50%);text-align:center;pointer-events:none}
#waypoint .wpDia{width:14px;height:14px;margin:0 auto 2px;border:2px solid #ffd84f;background:rgba(255,216,79,.22);transform:rotate(45deg);box-shadow:0 0 10px rgba(255,216,79,.7)}
#waypoint .wpDist{font-size:10px;font-weight:800;color:#ffe680;letter-spacing:.05em;background:rgba(8,12,20,.7);padding:1px 5px;border-radius:3px;font-variant-numeric:tabular-nums;white-space:nowrap}
#vehicle{bottom:max(24px,env(safe-area-inset-bottom));right:max(10px,env(safe-area-inset-right));min-width:196px;padding:7px 11px;font-variant-numeric:tabular-nums;display:none;border-right:2.5px solid #e63946}
#vehicle .big{font-size:25px;font-weight:800;line-height:1.0;letter-spacing:-.02em;color:#fff}
#vehicle .gear{font-size:19px;font-weight:800;float:right;line-height:1;color:#ffd84f;background:rgba(255,216,79,.12);border:1px solid rgba(255,216,79,.45);padding:3px 8px;min-width:24px;text-align:center}
#rpm{height:7px;margin:7px 0 5px;background:rgba(255,255,255,.08);overflow:hidden;display:flex;gap:2px;padding:1px}
#rpm span{flex:1;height:100%;background:rgba(255,255,255,.09);transition:background .04s}
#trick{display:none !important}
#toasts{position:absolute;top:14px;left:50%;transform:translateX(-50%);text-align:center}
#toasts div{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;margin:3px 0;padding:4px 12px;background:rgba(8,13,22,.72);border:1px solid rgba(95,216,255,.22);border-left:2.5px solid #38d4ff;backdrop-filter:blur(6px);clip-path:polygon(6px 0,100% 0,100% calc(100% - 6px),calc(100% - 6px) 100%,0 100%,0 6px);transition:opacity .4s}
#vignette{position:absolute;inset:0;box-shadow:inset 0 0 140px rgba(230,25,35,.82);opacity:0;transition:opacity .25s}
#speedLines{position:absolute;inset:0;pointer-events:none;opacity:0;background:radial-gradient(circle at 50% 50%, rgba(255,200,40,0) 52%, rgba(255,180,30,0.28) 82%, rgba(255,115,10,0.52) 100%),repeating-conic-gradient(from 0deg at 50% 50%, rgba(255,235,120,0.16) 0deg 1.4deg, transparent 1.4deg 8deg);mask-image:radial-gradient(circle at 50% 50%, transparent 45%, black 85%);-webkit-mask-image:radial-gradient(circle at 50% 50%, transparent 45%, black 85%);transition:opacity .08s}
#stick{bottom:max(24px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%) scale(0.84);transform-origin:bottom center;display:none;padding:4px 8px;text-align:center;opacity:.86}
#stick canvas{display:block;margin:0 auto}
#stickLabel{font-size:9px;color:#9ad8ff;margin-top:1px;letter-spacing:.08em;text-transform:uppercase;font-weight:700}
#bigmapWrap{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);display:none;flex-direction:column;align-items:center;gap:8px;padding:10px;clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px);background:rgba(8,13,22,.96);box-shadow:0 0 40px rgba(0,0,0,.78);border:1px solid rgba(56,212,255,.32);pointer-events:auto}
#bigmapBar{width:100%;display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:12px;letter-spacing:.04em;text-transform:uppercase}
#bigmapBar button{background:rgba(18,28,44,.85);color:#fff;border:1px solid rgba(95,216,255,.3);padding:5px 11px;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;cursor:pointer}
#bigmapBar button:hover{background:rgba(56,185,255,.28);border-color:#5ff0ff}
#bigmapBar button.orbitBtn{background:rgba(28,110,175,.45);border-color:#5ff0ff;color:#e6fbff}
#bigmap{width:min(78vh,84vw);height:min(78vh,84vw);display:block;background:#070c14;cursor:crosshair;border:1px solid rgba(56,212,255,.22)}
#help{left:50%;top:50%;transform:translate(-50%,-50%);width:min(840px,92vw);max-height:84vh;overflow:auto;font-size:12px;line-height:1.45;display:none;background:rgba(8,13,22,.95);pointer-events:auto;padding:14px 18px;border-left:3px solid #e63946}
#help table{border-collapse:collapse;width:100%}#help td{padding:4px 8px;vertical-align:top;border-bottom:1px solid rgba(95,216,255,.10)}#help td:first-child{color:#ffd84f;white-space:nowrap;font-weight:700;text-transform:uppercase;font-size:11px;letter-spacing:.04em}
#hint{position:absolute;bottom:max(5px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);font-size:9.5px;opacity:.58;white-space:nowrap;background:rgba(8,13,22,.48);padding:2px 10px;letter-spacing:.04em;border:1px solid rgba(95,216,255,.12);text-transform:uppercase}
#mobileBar{position:absolute;top:max(6px,env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));display:none;gap:4px;pointer-events:auto;z-index:8}
#mobileBar button{background:rgba(10,16,26,.54);color:#e6f6ff;border:1px solid rgba(95,216,255,.26);padding:3px 7px;font-size:8.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;backdrop-filter:blur(4px)}
@media (max-width: 960px), (max-height: 540px){
  #mapwrap{display:none !important}
  #assaultBar{top:max(4px,env(safe-area-inset-top));width:min(286px,56vw);padding:2px 7px 3px}
  #assaultBar .abRow{gap:5px}
  #assaultBar .abSide{gap:4px}
  #assaultBar .abLabel{font-size:6.5px;letter-spacing:.06em}
  #assaultBar .abCount{font-size:12px;min-width:16px}
  #assaultBar .abTrack{height:3.5px}
  #assaultBar .abMid{font-size:6.5px;padding:0 4px;letter-spacing:.07em}
  #assaultBar .abObj{margin-top:1px;font-size:7px;letter-spacing:.04em}
  #hud.assault-on #toasts{top:34px}
  #toasts{top:32px}
  #toasts div{font-size:8px;padding:2px 7px;margin:2px 0}
  #vitals{width:132px;padding:4px 6px;bottom:max(10px,env(safe-area-inset-bottom))}
  #hud.touch-on #vitals{bottom:max(98px,calc(env(safe-area-inset-bottom) + 94px))}
  #hud.touch-on #vehicle{bottom:max(98px,calc(env(safe-area-inset-bottom) + 94px))}
  #vitalsLabel,#forceLabel{font-size:7px !important}
  .bar{height:3.5px;margin:2px 0 4px}
  #stance{font-size:8px !important}
  #forcePowers{gap:2px;margin-top:3px}
  #forcePowers span{font-size:6.5px;padding:1px;letter-spacing:.02em}
  #vehicle{min-width:120px;padding:4px 6px}
  #vehicle .big,#vehicle .gear{font-size:15px}
  #zone{padding:3px 6px;font-size:8px}#zone b{font-size:10px}
  #missionObj{top:max(40px,calc(env(safe-area-inset-top) + 34px));max-width:185px;padding:4px 7px}
  #missionObj .mTag{font-size:7px}#missionObj .mTitle{font-size:9.5px}#missionObj .mDetail{font-size:8px}
  #prompt{bottom:70px;font-size:9px;padding:3px 9px}
  #stick{bottom:4px;transform:translateX(-50%) scale(0.56);transform-origin:bottom center}
  #hint{display:none}
}
`;

export class HUD {
  private el: Record<string, HTMLElement> = {};
  private cache: Record<string, string> = {};
  private mini: HTMLCanvasElement;
  private miniCtx: CanvasRenderingContext2D;
  private spaceCanvas: HTMLCanvasElement;
  private spaceCtx: CanvasRenderingContext2D;
  private spaceDirty = false;
  private mapImg: HTMLCanvasElement;
  private big: HTMLCanvasElement;
  private stickC: HTMLCanvasElement;
  private trickT = 0;
  private vignetteT = 0;
  private lastMiniPos = new THREE.Vector3();
  private lastMiniSpan = 360;
  private miniHover: { px: number; py: number } | null = null;
  private bigHover: { x: number; z: number } | null = null;
  private mapCursor = new THREE.Vector2(0, 0);
  touchControls: TouchControls;
  lensFx: LensFX;
  showBig = false;
  showHelp = false;
  uiHidden = false;
  zone = '';

  constructor(private game: Game, terrain: Terrain) {
    const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
    const root = document.createElement('div'); root.id = 'hud';
    root.innerHTML = `
      <div id="vignette"></div>
      <div id="speedLines"></div>
      <div id="zone" class="panel"><b id="zoneName">Meridian Isle</b><span id="modeName"></span><div id="padBadge" style="display:none"></div></div>
      <div id="mobileBar">
        <button id="mbPause">Pause</button>
        <button id="mbMap">Map</button>
        <button id="mbBoard">Board</button>
        <button id="mbHelp">Controls</button>
      </div>
      <div id="mapwrap" class="panel"><canvas id="minimap" width="200" height="200" title="Click anywhere to Fast Travel"></canvas><div id="miniTip">Click map / M: Fast Travel</div><div id="shards"></div></div>
      <div id="vitals" class="panel">
        <div id="vitalsLabel" style="font-size:11px;opacity:.85">HEALTH</div><div class="bar"><i id="hp" style="background:#5fe07a;width:100%"></i></div>
        <div id="forceLabel" style="font-size:11px;opacity:.85">FORCE</div><div class="bar"><i id="force" style="background:#6fb7ff;width:100%"></i></div>
        <div id="stance" style="font-size:12px"></div>
        <div id="forcePowers"></div>
      </div>
      <div id="trick" class="panel"></div>
      <div id="assaultBar"></div>
      <div id="assaultRespawn"></div>
      <div id="toasts"></div>
      <div id="meltdownBanner"></div>
      <div id="prompt" class="panel"></div>
      <canvas id="spaceHud" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1"></canvas>
      <div id="cross"></div><div id="lead"></div><div id="lockbox"></div>
      <div id="missionObj" class="panel"></div>
      <div id="waypoint"><div class="wpDia"></div><div class="wpDist" id="wpDist"></div></div>
      <div id="vehicle" class="panel"></div>
      <div id="stick" class="panel"><canvas width="184" height="86"></canvas><div id="stickLabel"></div></div>
      <div id="bigmapWrap">
        <div id="bigmapBar">
          <span id="bigmapInfo"><b>Fast Travel Map</b> - Click anywhere (or LS + A) to teleport</span>
          <div style="display:flex;gap:6px">
            <button id="btnOrbitMap" class="orbitBtn">Launch to Space Battle</button>
            <button id="btnCloseMap">Close (M)</button>
          </div>
        </div>
        <canvas id="bigmap" width="900" height="900"></canvas>
      </div>
      <div id="help" class="panel"></div>
      <div id="hint">H controls | M map | Esc pause</div>`;
    document.body.appendChild(root);
    this.el['hud'] = root;
    root.querySelectorAll<HTMLElement>('[id]').forEach((e) => { this.el[e.id] = e; });
    this.mini = this.el['minimap'] as HTMLCanvasElement;
    this.miniCtx = this.mini.getContext('2d')!;
    this.spaceCanvas = this.el['spaceHud'] as HTMLCanvasElement;
    this.spaceCtx = this.spaceCanvas.getContext('2d')!;
    const sizeSpaceCanvas = () => {
      this.spaceCanvas.width = innerWidth;
      this.spaceCanvas.height = innerHeight;
    };
    sizeSpaceCanvas();
    window.addEventListener('resize', sizeSpaceCanvas);
    this.big = this.el['bigmap'] as HTMLCanvasElement;
    this.stickC = this.el['stick'].querySelector('canvas')!;
    this.mapImg = this.renderMap(terrain);
    this.el['help'].innerHTML = HELP_HTML;
    this.touchControls = new TouchControls(game);
    this.lensFx = new LensFX(game, root);

    // ---- Minimap click-to-fast-travel ----
    const stopAll = (e: Event) => { e.stopPropagation(); };
    this.mini.addEventListener('pointerdown', stopAll);
    this.mini.addEventListener('mousemove', (e) => {
      const r = this.mini.getBoundingClientRect();
      this.miniHover = { px: ((e.clientX - r.left) / r.width) * 200, py: ((e.clientY - r.top) / r.height) * 200 };
    });
    this.mini.addEventListener('mouseleave', () => { this.miniHover = null; });
    this.mini.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!game.started) return;
      const r = this.mini.getBoundingClientRect();
      const u = (e.clientX - r.left) / r.width;
      const v = (e.clientY - r.top) / r.height;
      const wx = this.lastMiniPos.x + (u - 0.5) * this.lastMiniSpan;
      const wz = this.lastMiniPos.z + (v - 0.5) * this.lastMiniSpan;
      game.fastTravelTo(wx, wz);
    });

    // ---- Full Map click-to-fast-travel & Space Battle launch ----
    this.el['bigmapWrap'].addEventListener('pointerdown', stopAll);
    this.big.addEventListener('mousemove', (e) => {
      const r = this.big.getBoundingClientRect();
      const wx = ((e.clientX - r.left) / r.width * 2 - 1) * WORLD_HALF;
      const wz = ((e.clientY - r.top) / r.height * 2 - 1) * WORLD_HALF;
      this.bigHover = { x: wx, z: wz };
      this.mapCursor.set(wx, wz);
    });
    this.big.addEventListener('mouseleave', () => { this.bigHover = null; });
    this.big.addEventListener('click', (e) => {
      e.stopPropagation();
      const r = this.big.getBoundingClientRect();
      const wx = ((e.clientX - r.left) / r.width * 2 - 1) * WORLD_HALF;
      const wz = ((e.clientY - r.top) / r.height * 2 - 1) * WORLD_HALF;
      game.fastTravelTo(wx, wz);
      this.toggleMap(false);
    });
    this.el['btnOrbitMap'].addEventListener('click', (e) => {
      e.stopPropagation();
      game.teleportTo('space');
      this.toggleMap(false);
    });
    this.el['btnCloseMap'].addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleMap(false);
    });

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
  flare(color: string, intensity = 0.55, x = 0.5, y = 0.48, life = 0.34) { this.lensFx.triggerFlare(color, intensity, x, y, life); }

  trick(_text: string, _pts: number, _ok: boolean) {
    // Flip trick popups intentionally disabled for a cleaner minimal HUD
    this.trickT = 0;
  }

  toggleHelp(v?: boolean) { this.showHelp = v ?? !this.showHelp; this.show('help', this.showHelp); }
  toggleUiHidden(v?: boolean) {
    if (this.game.input.isMobile) return;
    this.uiHidden = v ?? !this.uiHidden;
    this.el['hud'].classList.toggle('ui-hidden', this.uiHidden);
    if (!this.uiHidden) {
      this.toast('UI visible (J / L3 to hide)', '#88dcff');
    }
  }
  toggleMap(v?: boolean) {
    this.showBig = v ?? !this.showBig;
    this.el['bigmapWrap'].style.display = this.showBig ? 'flex' : 'none';
    if (this.showBig) {
      const fp = this.game.focusPos();
      this.mapCursor.set(fp.x, fp.z);
      if (this.game.input.locked) this.game.input.exitLock();
    } else if (this.game.started && !this.game.paused && !this.game.input.isMobile && !this.game.input.usingGamepad && !this.game.input.pad.connected) {
      this.game.input.requestLock();
    }
  }

  update(dt: number) {
    this.el['hud'].style.display = this.game.started ? 'block' : 'none';
    if (!this.game.started) return;
    if (this.game.input.isMobile && this.uiHidden) {
      this.uiHidden = false;
      this.el['hud'].classList.remove('ui-hidden');
    }
    this.lensFx.update(dt);
    if (this.uiHidden && !this.showBig && !this.showHelp) return;
    const game = this.game, p = game.player, mode = p.mode, inp = game.input;
    const pos = game.focusPos();

    const inAssault = !!game.assault?.active;
    const inNonnah = !!game.nonnah?.active;
    const inSpace = !inAssault && !inNonnah && !!game.space?.inSpace;
    const area = inSpace || inAssault || inNonnah ? null : NAMED_AREAS.find((a) => Math.hypot(pos.x - a.x, pos.z - a.z) < a.r);
    this.zone = inAssault ? game.assault.getStatus().mapName : inNonnah ? 'Barkhesh Canyon' : inSpace ? 'Meridian Orbit' : area ? area.name : 'Meridian Isle';
    this.set('zoneName', this.zone);
    const skMode = (game.skate as unknown as { controlScheme?: string }).controlScheme === 'skate3' ? 'Skate 3' : 'Skater XL';
    const modeNames = {
      foot: p.flashIntensity > 0.2 ? 'On foot / SUPER SPEED' : p.saberOn ? 'On foot / Blade lit' : 'On foot',
      skate: `${skMode} / ${game.skate.goofy ? 'Goofy' : 'Regular'}`,
      car: 'Driving',
      hover: game.activeHover ? game.activeHover.name : 'Hovercraft',
      ship: inAssault
        ? `Starship Assault / ${game.activeShip ? game.activeShip.name : 'Fighter'}`
        : inSpace
          ? `Fleet Battle / ${game.activeShip ? game.activeShip.name : 'Flying'}`
          : (game.activeShip ? game.activeShip.name : 'Flying'),
    };
    this.set('modeName', modeNames[mode]);

    // Gamepad connected badge
    this.show('padBadge', inp.pad.connected);
    if (inp.pad.connected) this.set('padBadge', 'Gamepad active');

    const taken = game.world.shards.filter((s) => s.taken).length;
    this.set('shards', `Shards ${taken}/${game.world.shards.length}`);

    // Vitals
    if (mode === 'ship') {
      const s = game.ship;
      const shPct = Math.max(0, Math.round((s.shields / s.spec.maxShields) * 100));
      const hullPct = Math.max(0, Math.round((s.hull / s.spec.maxHull) * 100));
      this.set('vitalsLabel', `SHIELDS ${shPct}%`);
      (this.el['hp'] as HTMLElement).style.width = `${shPct}%`;
      (this.el['hp'] as HTMLElement).style.background = 'linear-gradient(90deg,#2898e8,#5ef0ff)';
      (this.el['hp'] as HTMLElement).style.color = '#5ef0ff';
      this.set('forceLabel', `HULL ${hullPct}%`);
      (this.el['force'] as HTMLElement).style.width = `${hullPct}%`;
      (this.el['force'] as HTMLElement).style.background = hullPct > 35 ? 'linear-gradient(90deg,#d88228,#ffba4a)' : 'linear-gradient(90deg,#c82028,#ff4242)';
      (this.el['force'] as HTMLElement).style.color = hullPct > 35 ? '#ffba4a' : '#ff4242';
      this.set('stance', `Laser heat ${Math.round(s.heat * 100)}%${s.overheated ? ' - OVERHEATED' : ''}`);
    } else {
      this.set('vitalsLabel', 'HEALTH');
      (this.el['hp'] as HTMLElement).style.width = `${p.health}%`;
      // Classic Jedi Academy luminous crimson Health + azure Force bars!
      (this.el['hp'] as HTMLElement).style.background = p.health > 30 ? 'linear-gradient(90deg,#c92434,#ff4d5a)' : '#ff2a2a';
      (this.el['hp'] as HTMLElement).style.color = '#ff4d5a';
      this.set('forceLabel', 'FORCE');
      (this.el['force'] as HTMLElement).style.width = `${p.force}%`;
      (this.el['force'] as HTMLElement).style.background = 'linear-gradient(90deg,#2478e6,#58e0ff)';
      (this.el['force'] as HTMLElement).style.color = '#58e0ff';
      if (mode === 'skate') {
        const sk = game.skate;
        const extra = sk.grind ? ` / ${sk.grind.kind}` : sk.manual !== 'none' ? ` / ${sk.manual === 'manual' ? 'Manual' : 'Nose Manual'}` : '';
        this.set('stance', `${skMode}${extra}`);
        this.show('forcePowers', false);
      } else if (mode === 'foot') {
        if (p.saberOn) {
          const st = STANCES[p.stance];
          const lk = p.gripTarget ? ' / GRIP' : p.lockTarget ? ' / LOCK' : '';
          this.set('stance', `<span style="color:${st.color}">[ ${st.name} ]</span> <span style="opacity:.6">(${inp.usingGamepad ? 'R3' : 'Wheel'})</span>${lk}`, true);
        } else {
          this.set('stance', p.flashIntensity > 0.2 ? '<span style="color:#ffe44d">SPEED FORCE</span>' : '<span style="opacity:.65">BLADE HOLSTERED (T / Right)</span>', true);
        }
        this.el['forcePowers'].style.display = 'flex';
        const fpHtml = FORCE_POWERS.map((fp, i) => `<span class="${i === p.forcePower ? 'on' : ''}" style="${i === p.forcePower ? `border-color:${fp.color};color:${fp.color}` : ''}">${fp.short}</span>`).join('');
        this.set('forcePowers', fpHtml, true);
      } else {
        this.set('stance', '', true);
        this.show('forcePowers', false);
      }
    }
    if (mode === 'ship') this.show('forcePowers', false);

    // Capital ship 20-second Reactor Meltdown flashing red alert banner (visible while in orbit/hangar)
    const bsAny = game.space?.getBattleStatus() as { activeMeltdown?: { shipName: string; timeLeft: number; inside: boolean } | null } | undefined;
    const md = game.space?.inSpace ? bsAny?.activeMeltdown : null;
    if (md && md.timeLeft > 0) {
      const pulse = Math.sin(game.time * (md.timeLeft < 6 ? 26 : 14)) > 0;
      this.show('meltdownBanner', true);
      this.el['meltdownBanner'].style.opacity = pulse ? '1' : '0.45';
      this.set('meltdownBanner', `ALERT: ${md.shipName} REACTOR CRITICAL - ${md.inside ? 'EVACUATE HANGAR!' : 'DETONATION IN'} ${md.timeLeft.toFixed(1)}s`);
    } else {
      this.show('meltdownBanner', false);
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
    const speedOp = mode === 'foot' && p.flashIntensity > 0.05 ? Math.min(0.95, p.flashIntensity) : 0;
    this.el['speedLines'].style.opacity = String(speedOp);

    // Gamepad navigation inside Full Fast-Travel Map
    if (this.showBig && inp.pad.connected) {
      const step = 950 * Math.max(dt, 1 / 60);
      if (Math.hypot(inp.pad.lx, inp.pad.ly) > 0.12) {
        this.mapCursor.x = THREE.MathUtils.clamp(this.mapCursor.x + inp.pad.lx * step, -WORLD_HALF, WORLD_HALF);
        this.mapCursor.y = THREE.MathUtils.clamp(this.mapCursor.y + inp.pad.ly * step, -WORLD_HALF, WORLD_HALF);
      }
      if (inp.padPressed(PAD.A)) {
        game.fastTravelTo(this.mapCursor.x, this.mapCursor.y);
        this.toggleMap(false);
      } else if (inp.padPressed(PAD.X)) {
        game.teleportTo('space');
        this.toggleMap(false);
      } else if (inp.padPressed(PAD.B)) {
        this.toggleMap(false);
      }
    }

    this.show('vehicle', mode === 'car' || mode === 'hover');
    if (mode === 'car' && game.activeCar) this.carPanel();
    if (mode === 'hover' && game.activeHover) this.hoverPanel();
    this.shipReticle(mode === 'ship' && game.ship.state === 'flying');

    this.show('stick', mode === 'skate');
    if (mode === 'skate') this.drawDualStick();
    this.touchControls.update();
    this.el['hud'].classList.toggle('touch-on', this.touchControls.shouldShow());

    // Order 66 Story Mission & Starship Assault HUD overlays
    const o66 = game.order66;
    const inO66 = !!o66?.active;
    this.el['hud'].classList.toggle('assault-on', inAssault || inNonnah);
    this.show('assaultBar', inAssault);
    if (inAssault) {
      const st = game.assault.getStatus();
      const allPct = Math.max(0, Math.min(100, (st.allianceTickets / Math.max(1, st.maxTickets)) * 100));
      const empPct = Math.max(0, Math.min(100, (st.empireTickets / Math.max(1, st.maxTickets)) * 100));
      const allLabel = (st.allianceName || 'Alliance').replace('Galactic ', '').replace('Rebel ', '').toUpperCase();
      const empLabel = (st.empireName || 'Empire').replace('Galactic ', '').replace('Separatist ', 'CIS ').trim().toUpperCase();
      this.set('assaultBar', `
        <div class="abRow">
          <div class="abSide all">
            <div class="abLabel" style="color:#78e6ff">${allLabel}${st.playerFaction === 'alliance' ? ' *' : ''}</div>
            <div class="abTrack"><i style="width:${allPct.toFixed(1)}%;background:linear-gradient(90deg,#1a78d8,#68e8ff);box-shadow:0 0 8px #48d8ff"></i></div>
            <div class="abCount" style="color:#88f0ff">${st.allianceTickets}</div>
          </div>
          <div class="abMid">${st.mapName}</div>
          <div class="abSide emp">
            <div class="abLabel" style="color:#ff786e">${empLabel}${st.playerFaction === 'empire' ? ' *' : ''}</div>
            <div class="abTrack"><i style="width:${empPct.toFixed(1)}%;background:linear-gradient(90deg,#ff5644,#c81e28);box-shadow:0 0 8px #ff4848"></i></div>
            <div class="abCount" style="color:#ff8478">${st.empireTickets}</div>
          </div>
        </div>
        <div class="abObj">${st.objectiveLabel}   |   KILLS ${st.playerKills}   DEATHS ${st.playerDeaths}</div>
      `, true);
      this.show('assaultRespawn', false);
    } else {
      this.show('assaultRespawn', false);
    }

    this.show('mapwrap', !inO66 && !inAssault && !inNonnah);
    if (this.el['mbBoard']) this.el['mbBoard'].style.display = (inO66 || inAssault || inNonnah) ? 'none' : '';
    if (this.el['mbMap']) this.el['mbMap'].style.display = (inO66 || inAssault || inNonnah) ? 'none' : '';
    this.show('missionObj', inO66 || inNonnah);
    if (inNonnah && game.nonnah) {
      const obj = game.nonnah.getObjective();
      this.set('zoneName', 'Barkhesh / The Search for the Nonnah');
      this.el['missionObj'].style.left = 'auto';
      this.el['missionObj'].style.right = 'max(10px,env(safe-area-inset-right))';
      this.el['missionObj'].style.top = 'max(10px,env(safe-area-inset-top))';
      this.set('missionObj', `<div class="mTag">ROGUE SQUADRON / MISSION 02</div><div class="mTitle">${obj.title}</div><div class="mDetail">${obj.detail}</div>`, true);
      if (!obj.completed && !obj.failed && obj.waypoint) {
        const dist = Math.round(pos.distanceTo(obj.waypoint));
        const wpProj = obj.waypoint.clone().project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 34, innerWidth - 34);
          const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', `${dist} m`);
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.show('waypoint', false);
      }
    } else if (inO66 && o66) {
      this.el['missionObj'].style.left = '';
      this.el['missionObj'].style.right = '';
      this.el['missionObj'].style.top = '';
      const obj = o66.getObjective();
      this.set('zoneName', obj.completed ? 'Order 66 / Complete' : `Order 66 / Act ${Math.min(obj.stage + 1, obj.totalStages)}/${obj.totalStages}`);
      this.set('missionObj', `<div class="mTag">MISSION OBJECTIVE / ACT ${Math.min(obj.stage + 1, obj.totalStages)}/${obj.totalStages}</div><div class="mTitle">${obj.title}</div><div class="mDetail">${obj.detail}</div>`, true);
      if (!obj.completed && obj.waypoint) {
        const dist = Math.round(pos.distanceTo(obj.waypoint));
        const wpProj = obj.waypoint.clone().project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 34, innerWidth - 34);
          const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', `${dist} m`);
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.show('waypoint', false);
      }
    } else if (inAssault) {
      this.show('waypoint', false);
    } else {
      this.show('waypoint', false);
      this.drawMinimap(pos);
      if (this.showBig) this.drawBig();
    }
  }

  private contextHint(): string {
    const m = this.game.player.mode;
    const gp = this.game.input.usingGamepad;
    if (gp) {
      if (m === 'skate') {
        const isOne = (this.game.skate as unknown as { controlScheme?: string }).controlScheme === 'skate3';
        return isOne
          ? 'Skate 3: LS carve | RS flick-it | A/X push | B brake | Left XL/S3 | Right stance'
          : 'Skater XL: LS/RS feet | LT/RT carve | A/X push | LB/RB grabs | Left XL/S3 | Right stance';
      }
      if (m === 'car') return 'RT gas | LT brake | LS steer | A handbrake | LB/RB shift | X reset | Y exit';
      if (m === 'hover') {
        const isPod = this.game.activeHover?.kind === 'podracer';
        return isPod
          ? 'RT gas | LT brake | LS steer | LB/RB or RS tilt | A boost | hold B repair | X reset | Y exit | L3 hide UI'
          : 'RT throttle | LT airbrake | LS steer | A/B drift | RB boost | X reset | Y dismount | L3 hide UI';
      }
      if (m === 'ship') {
        const isFirespray = this.game.ship?.variant === 'firespray';
        return isFirespray
          ? 'LS throttle/roll | RS pitch/yaw | LT zoom | LB seismic charge | RB rockets | RT lasers | R3 cockpit | L3 hide UI'
          : 'LS throttle/roll | RS pitch/yaw | LT zoom | LB boost | RB rockets | RT lasers | Left S-foils | R3 cockpit | L3 hide UI';
      }
      return this.game.player.saberOn
        ? 'Square/X attack | L2 block+zoom | R3 stance | L1/R1 Force | R2 cast | Circle roll | L3 hide UI | Options menu'
        : 'LS move | RS look | Square attack | L1/R1 Force | R2 cast | Triangle vehicle | L3 hide UI | Options menu';
    }
    if (m === 'skate') return 'W push | S brake | A/D carve | Space ollie | Q-P flips | Z/C/V grabs | B step off | J hide UI | Esc menu';
    if (m === 'car') return 'W/S gas/brake | A/D steer | Space handbrake | E/Q shift | R reset | F exit | J hide UI | Esc menu';
    if (m === 'hover') {
      const isPod = this.game.activeHover?.kind === 'podracer';
      return isPod
        ? 'W/S gas/brake | A/D or Mouse steer | Q/E (or RMB+Mouse) tilt | Shift boost | hold C repair | R reset | J hide UI'
        : 'W/S throttle/airbrake | A/D steer | Space drift | Shift boost | R reset | F dismount | J hide UI | Esc menu';
    }
    if (m === 'ship') {
      const isFirespray = this.game.ship?.variant === 'firespray';
      return isFirespray
        ? 'Space lift off | Mouse steer | A/D roll | W/S throttle | RMB zoom | Shift seismic | E rockets | C cockpit | J hide UI'
        : 'Space lift off | Mouse steer | A/D roll | W/S throttle | RMB zoom | Shift boost | E rockets | X S-foils | C cockpit | J hide UI';
    }
    return 'LMB attack (3-hit dir combo) | RMB block+zoom | Wheel stance | Q/E Force | F/V cast | Ctrl Flash | J hide UI | Esc menu';
  }

  private carPanel() {
    const c = this.game.activeCar!;
    const kmh = Math.round(c.speed * 3.6);
    const rpmFrac = Math.min(1, c.rpm / 8600);
    const segs = 16;
    const lit = Math.round(rpmFrac * segs);
    let leds = '';
    for (let i = 0; i < segs; i++) {
      const col = i >= 13 ? '#ff3238' : i >= 10 ? '#ffd84f' : '#32e676';
      leds += `<span style="background:${i < lit ? col : 'rgba(255,255,255,.08)'}"></span>`;
    }
    const lap = c.lap;
    const cur = lap.active ? this.game.time - lap.start : 0;
    const delta = lap.delta ? `<span style="color:${lap.delta < 0 ? '#32e676' : '#ff4d5a'};font-weight:700;margin-left:4px">${lap.delta > 0 ? '+' : ''}${lap.delta.toFixed(3)}</span>` : '';
    this.set('vehicle', `<span class="gear">${c.gearLabel}</span><div class="big">${kmh}<span style="font-size:11px;opacity:.7;margin-left:3px">KM/H</span></div>
      <div id="rpm">${leds}</div>
      <div style="font-size:9.5px;letter-spacing:.08em;color:#9ad8ff">${c.auto ? 'AUTO' : 'MANUAL'} | TC ${c.tc ? 'ON' : 'OFF'} | ABS ON</div>
      ${lap.idx >= 0 ? `<div style="margin-top:5px;font-size:11px;border-top:1px solid rgba(255,255,255,.09);padding-top:4px">LAP ${lap.count + 1} / ${lap.active ? fmt(cur) : 'GRID'} ${lap.valid ? '' : '<span style="color:#ff4d5a">INV</span>'}${delta}<br><span style="opacity:.72">LAST ${fmt(lap.last)} | BEST</span> <span style="color:#c898ff">${fmt(lap.best)}</span></div>` : '<div style="font-size:9.5px;opacity:.6;margin-top:4px;text-transform:uppercase">Meridian Ring / Live Telemetry</div>'}`, true);
  }

  private hoverPanel() {
    const hv = this.game.activeHover!;
    const kmh = Math.round(hv.speed * 3.6);
    const lap = hv.lap;
    const cur = lap.active ? this.game.time - lap.start : 0;
    const delta = lap.delta ? `<span style="color:${lap.delta < 0 ? '#60ff80' : '#ff7070'}">${lap.delta > 0 ? '+' : ''}${lap.delta.toFixed(3)}</span>` : '';
    const gp = this.game.input.usingGamepad;
    let podExtra = '';
    if (hv.kind === 'podracer') {
      const integ = Math.round(hv.integrity ?? 100);
      const onFire = !!hv.onFire;
      const repairing = !!hv.repairing;
      const destroyed = !!hv.destroyed;
      const tiltDeg = Math.round((hv.tilt ?? 0) * 77);
      const statusHtml = destroyed
        ? `<div style="font-size:12px;color:#ff4c4c;font-weight:700">ENGINES DESTROYED - RESPAWNING...</div>`
        : onFire
          ? `<div style="font-size:12px;color:#ff5530;font-weight:700">ENGINES ON FIRE! RELEASE BOOST OR HOLD ${gp ? 'B' : 'C'} TO REPAIR</div>`
          : repairing
            ? `<div style="font-size:12px;color:#5ff0ff;font-weight:700">REPAIRING ENGINES...</div>`
            : `<div style="font-size:11px;opacity:.8">TILT ${tiltDeg >= 0 ? '+' : ''}${tiltDeg} deg | Hold ${gp ? 'B' : 'C'} to repair</div>`;
      podExtra = `
        <div style="font-size:11px;margin-top:4px">ENGINE TEMP${hv.heat > 0.78 ? ' <b style="color:#ff4c4c">DANGER</b>' : ''}</div>
        <div class="bar"><i style="width:${Math.round(hv.heat * 100)}%;background:${hv.heat > 0.8 ? '#ff3828' : hv.heat > 0.62 ? '#ffaa30' : '#ff80f0'}"></i></div>
        <div style="font-size:11px">INTEGRITY ${integ}%</div>
        <div class="bar"><i style="width:${integ}%;background:${integ < 35 ? '#ff4040' : repairing ? '#5ff0ff' : '#5fe07a'}"></i></div>
        ${statusHtml}`;
    }
    this.set('vehicle', `<span class="gear" style="font-size:18px;color:${hv.kind === 'podracer' ? '#ff80ff' : '#5ff0ff'}">${hv.kind === 'podracer' ? 'POD' : 'BIKE'}</span><div class="big">${kmh}<span style="font-size:14px"> km/h</span></div>
      <div style="font-size:11px;margin-top:4px">BOOST${hv.boosting ? ' / ACTIVE' : ''}</div><div class="bar"><i style="width:${Math.round(hv.boost)}%;background:#5ff0ff"></i></div>
      ${podExtra}
      ${lap.idx >= 0 ? `<div style="margin-top:6px;font-size:13px">Lap ${lap.count + 1} ${lap.active ? fmt(cur) : 'cross the line'} ${lap.valid ? '' : '<span style="color:#ff6060">INVALID</span>'} ${delta}<br>Last ${fmt(lap.last)} | Best <span style="color:#c08cff">${fmt(lap.best)}</span></div>` : '<div style="font-size:11px;opacity:.7;margin-top:4px">Race on Meridian Ring for lap timing</div>'}`, true);
  }

  private shipPanel() {
    const s = this.game.ship;
    const gp = this.game.input.usingGamepad;
    const inAssault = !!this.game.assault?.active;
    const alt = Math.round(s.altitude);
    const space = this.game.space;
    let altNote = space?.inSpace ? 'ORBIT' : alt > 320 ? `ALT ${alt} m / SPACE` : `ALT ${alt} m`;
    if (inAssault) {
      if (this.game.assault.mapId === 'coruscant') altNote = 'ORBITAL SPACE';
      else if (this.game.assault.mapId === 'death_star') altNote = s.pos.y < -2 ? `TRENCH | ${Math.max(1, alt)} m` : `SURFACE | ${Math.max(0, alt)} m`;
      else if (this.game.assault.waterSprayIntensity > 0.12) altNote = `WAVE SKIM | ${Math.max(1, alt)} m`;
      else altNote = `ALT ${Math.max(0, alt)} m`;
    }
    const st = s.state === 'landed' ? `LANDED - ${gp ? 'A' : 'Space'} to lift off` : s.state === 'flying' ? `${Math.round(s.speed * 3.6)} km/h | ${altNote}` : s.state.toUpperCase();
    let battleHtml = '';
    if (inAssault) {
      const ast = this.game.assault.getStatus();
      battleHtml = `<div style="margin-top:5px;padding-top:5px;border-top:1px solid rgba(95,216,255,.22);font-size:10px;color:#bfe8ff;letter-spacing:.03em">
        <b>STARSHIP ASSAULT</b><br>
        ${ast.objectiveLabel}<br>
        Kills: ${ast.playerKills} | Deaths: ${ast.playerDeaths}
      </div>`;
    } else if (space?.inSpace) {
      const bs = space.getBattleStatus() as { enemyFighters: number; sdSystems: number; sdSystemsTotal: number; kills: number; sdHullPct?: number; sdDestroyed?: boolean; frigatesAlive?: number; frigatesTotal?: number };
      const hullLine = bs.sdDestroyed
        ? '<b style="color:#ffd84f">STAR DESTROYER DESTROYED!</b>'
        : `SD Hull: <b>${Math.round(bs.sdHullPct ?? 100)}%</b> | Sys: ${bs.sdSystems}/${bs.sdSystemsTotal}`;
      const frigLine = bs.frigatesTotal ? ` | Frigates: ${bs.frigatesAlive ?? 0}/${bs.frigatesTotal}` : '';
      battleHtml = `<div style="margin-top:5px;padding-top:5px;border-top:1px solid rgba(95,216,255,.22);font-size:10px;color:#bfe8ff;letter-spacing:.03em">
        <b>ORBITAL FLEET TELEMETRY</b><br>
        ${hullLine}<br>
        TIEs: ${bs.enemyFighters}${frigLine} | Kills: ${bs.kills}
      </div>`;
    }
    this.set('vehicle', `<div style="font-size:16px;font-weight:700">${st}</div>
      <div style="font-size:10.5px;margin-top:4px">THROTTLE</div><div class="bar"><i style="width:${(s.throttle * 100).toFixed(0)}%;background:#ffd84f"></i></div>
      <div style="font-size:10.5px">BOOST</div><div class="bar"><i style="width:${Math.round(s.boost)}%;background:#5ff0ff"></i></div>
      <div style="font-size:10.5px">LASER HEAT</div><div class="bar"><i style="width:${(s.heat * 100).toFixed(0)}%;background:${s.overheated ? '#ff4040' : '#ff9a40'}"></i></div>
      <div style="font-size:10px">${s.missileCD > 0 ? 'Rockets reloading...' : s.lock.target ? `<b style="color:#ff8040">TARGET LOCKED - ${gp ? 'RB' : 'E'} rocket</b>` : `Rockets ready (${gp ? 'RB' : 'E'}) | ${gp ? 'LT' : 'RMB'} zoom`}</div>
      ${battleHtml}`, true);
  }

  private project(v: THREE.Vector3): { x: number; y: number; vis: boolean } {
    const p = v.clone().project(this.game.camera);
    return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight, vis: p.z < 1 && p.z > -1 };
  }

  private shipReticle(on: boolean) {
    this.show('cross', on);
    if (!on) { this.show('lead', false); this.show('lockbox', false); this.drawSpaceTactical(false); return; }
    const s = this.game.ship;
    const aim = this.project(s.pos.clone().addScaledVector(s.forward, 250));
    this.el['cross'].style.left = `${aim.x}px`; this.el['cross'].style.top = `${aim.y}px`;
    const lead = this.game.assault?.active
      ? this.game.assault.leadPoint(s.pos, s.forward, 560 + s.speed)
      : this.game.nonnah?.active
        ? this.game.nonnah.leadPoint(s.pos, s.forward, 560 + s.speed)
        : this.game.space?.inSpace
          ? this.game.space.leadPoint(s.pos, s.forward, 560 + s.speed)
          : this.game.enemies.leadPoint(s.pos, s.forward, 560 + s.speed);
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
    this.drawSpaceTactical(on);
  }

  /** Crisp tactical target brackets & off-screen directional chevrons for starfighters in space & sky! */
  private drawSpaceTactical(on: boolean) {
    const ctx = this.spaceCtx;
    const w = this.spaceCanvas.width, h = this.spaceCanvas.height;
    if (!on) {
      if (this.spaceDirty) { ctx.clearRect(0, 0, w, h); this.spaceDirty = false; }
      return;
    }
    ctx.clearRect(0, 0, w, h);
    this.spaceDirty = true;

    const cam = this.game.camera;
    const camPos = cam.position;
    const lockedTarget = this.game.ship.lock.target;
    const inAssault = !!this.game.assault?.active;
    const inNonnah = !!this.game.nonnah?.active;
    const inSpace = !inAssault && !inNonnah && !!this.game.space?.inSpace;
    // In Starship Assault, Rebels & Galactic Republic ('alliance') are always Blue and Empire & Separatists ('empire') are always Red
    const enemyIsBlue = inAssault && this.game.assault?.playerFaction === 'empire';
    const allyIsRed = enemyIsBlue;

    type Contact = { pos: THREE.Vector3; team: 'enemy' | 'ally' | 'capital'; name: string; dist: number };
    const contacts: Contact[] = [];
    if (inAssault && this.game.assault) {
      for (const c of this.game.assault.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 2200) contacts.push({ ...c, dist: d });
      }
    } else if (inNonnah && this.game.nonnah) {
      for (const c of this.game.nonnah.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 1800) contacts.push({ ...c, dist: d });
      }
    } else if (inSpace && this.game.space) {
      for (const c of this.game.space.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 1900) contacts.push({ ...c, dist: d });
      }
    } else {
      for (const f of this.game.enemies.fighters) {
        if (!f.alive) continue;
        const d = f.pos.distanceTo(camPos);
        if (d < 1700) contacts.push({ pos: f.pos, team: 'enemy', name: 'TIE Interceptor', dist: d });
      }
    }
    contacts.sort((a, b) => a.dist - b.dist);

    const tmp = new THREE.Vector3();
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const compact = w < 960 || h < 540 || this.touchControls.shouldShow();
    const maxLabeled = compact ? 4 : 8;
    const maxArrows = compact ? 3 : 4;
    let labeledEnemies = 0;
    let edgeArrows = 0;

    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i];
      tmp.copy(c.pos).project(cam);
      const inFront = camFwd.dot(c.pos.clone().sub(camPos)) > 0;
      const sx = (tmp.x * 0.5 + 0.5) * w;
      const sy = (-tmp.y * 0.5 + 0.5) * h;
      const onScreen = inFront && sx >= 24 && sx <= w - 24 && sy >= 24 && sy <= h - 24;

      if (onScreen) {
        if (c.team === 'enemy') {
          const isLocked = !!(lockedTarget && lockedTarget.pos.distanceToSquared(c.pos) < 4);
          const sz = (isLocked ? 14 : c.dist < 420 ? 11 : 8) * (compact ? 0.62 : 1);
          ctx.strokeStyle = isLocked ? '#ff9640' : enemyIsBlue ? '#48d4ff' : '#ff4848';
          ctx.lineWidth = (isLocked ? 2.2 : 1.6) * (compact ? 0.72 : 1);
          // Crisp corner bracket box around enemy fighter!
          const b = sz * 0.45;
          ctx.beginPath();
          ctx.moveTo(sx - sz, sy - sz + b); ctx.lineTo(sx - sz, sy - sz); ctx.lineTo(sx - sz + b, sy - sz);
          ctx.moveTo(sx + sz - b, sy - sz); ctx.lineTo(sx + sz, sy - sz); ctx.lineTo(sx + sz, sy - sz + b);
          ctx.moveTo(sx - sz, sy + sz - b); ctx.lineTo(sx - sz, sy + sz); ctx.lineTo(sx - sz + b, sy + sz);
          ctx.moveTo(sx + sz - b, sy + sz); ctx.lineTo(sx + sz, sy + sz); ctx.lineTo(sx + sz, sy + sz - b);
          ctx.stroke();

          if (labeledEnemies < maxLabeled) {
            labeledEnemies++;
            ctx.fillStyle = isLocked ? '#ffd080' : enemyIsBlue ? 'rgba(156,232,255,0.94)' : 'rgba(255,150,150,0.92)';
            ctx.font = compact ? 'bold 7.5px Segoe UI, system-ui, sans-serif' : 'bold 10px Segoe UI, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(`${Math.round(c.dist)}m`, sx, sy + sz + (compact ? 8 : 11));
          }
        } else if (c.team === 'ally') {
          const as = compact ? 0.64 : 1;
          ctx.strokeStyle = allyIsRed ? 'rgba(255, 92, 84, 0.54)' : 'rgba(78, 220, 255, 0.50)';
          ctx.lineWidth = compact ? 0.9 : 1.2;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 6 * as); ctx.lineTo(sx + 5.5 * as, sy + 4.5 * as); ctx.lineTo(sx - 5.5 * as, sy + 4.5 * as); ctx.closePath();
          ctx.stroke();
        } else {
          // Hostile Capital Ship / Frigate diamond marker
          const ds = compact ? 6 : 9;
          ctx.strokeStyle = inAssault
            ? (enemyIsBlue ? 'rgba(86, 224, 255, 0.90)' : 'rgba(255, 92, 78, 0.88)')
            : 'rgba(255, 198, 72, 0.85)';
          ctx.lineWidth = compact ? 1.1 : 1.5;
          ctx.beginPath();
          ctx.moveTo(sx, sy - ds); ctx.lineTo(sx + ds, sy); ctx.lineTo(sx, sy + ds); ctx.lineTo(sx - ds, sy); ctx.closePath();
          ctx.stroke();
          ctx.fillStyle = inAssault
            ? (enemyIsBlue ? 'rgba(176, 240, 255, 0.90)' : 'rgba(255, 178, 168, 0.90)')
            : 'rgba(255, 224, 130, 0.85)';
          ctx.font = compact ? 'bold 7.5px Segoe UI, system-ui, sans-serif' : 'bold 9.5px Segoe UI, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`${Math.round(c.dist)}m`, sx, sy + ds + (compact ? 8 : 11));
        }
      } else if (c.team === 'enemy' && edgeArrows < maxArrows) {
        // Off-screen directional chevron arrow pointing to nearest enemy fighters!
        edgeArrows++;
        let dx = sx - w * 0.5;
        let dy = sy - h * 0.5;
        if (!inFront) { dx = -dx; dy = -dy; }
        const ang = Math.atan2(dy, dx);
        const padX = w * 0.5 - (compact ? 18 : 32);
        const padY = h * 0.5 - (compact ? 18 : 32);
        const cosA = Math.cos(ang), sinA = Math.sin(ang);
        const scale = Math.min(Math.abs(padX / (cosA || 1e-4)), Math.abs(padY / (sinA || 1e-4)));
        const ex = w * 0.5 + cosA * scale;
        const ey = h * 0.5 + sinA * scale;

        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(ang);
        if (compact) ctx.scale(0.65, 0.65);
        ctx.fillStyle = enemyIsBlue ? 'rgba(72, 208, 255, 0.86)' : 'rgba(255, 72, 72, 0.84)';
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(-7, -6.5);
        ctx.lineTo(-3.5, 0);
        ctx.lineTo(-7, 6.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    if (inAssault || inNonnah) {
      this.drawBattlefrontAssaultHUD(ctx, w, h, contacts);
    }
  }

  /**
   * Classic Star Wars Battlefront II (2005) Starfighter Assault HUD:
   * - Top-left translucent cyan circular space radar with 3D altitude blips
   * - Center curved cockpit arc gauges (Shield / Hull on left, Speed / Heat on right) + crisp bore reticle
   * - Bottom-left translucent ship schematic & shield/hull status widget
   * - Bottom-right weapon heat, torpedo lock/reload & flight speed widget
   */
  private drawBattlefrontAssaultHUD(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    contacts: { pos: THREE.Vector3; team: 'enemy' | 'ally' | 'capital'; name: string; dist: number }[],
  ) {
    const s = this.game.ship;
    const assault = this.game.assault;
    const inNonnah = !!this.game.nonnah?.active;
    const t = this.game.time;
    const touchOn = this.touchControls.shouldShow();
    const compact = w < 960 || h < 540 || touchOn;

    const shFrac = THREE.MathUtils.clamp(s.shields / Math.max(1, s.spec.maxShields), 0, 1);
    const hullFrac = THREE.MathUtils.clamp(s.hull / Math.max(1, s.spec.maxHull), 0, 1);
    const spdFrac = THREE.MathUtils.clamp(s.speed / Math.max(1, s.spec.boostSpeed), 0, 1);
    const heatFrac = THREE.MathUtils.clamp(s.heat, 0, 1);
    const kmh = Math.round(s.speed * 3.6);
    const hullColor =
      hullFrac > 0.5
        ? '#38ec78'
        : hullFrac > 0.25
          ? '#ffba38'
          : Math.sin(t * 14) > 0
            ? '#ff3c38'
            : '#ff8a60';

    // Helper: classic BF2 chamfered translucent holo-blue panel
    const drawHoloBox = (x: number, y: number, bw: number, bh: number, cut = 10) => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x + cut, y);
      ctx.lineTo(x + bw, y);
      ctx.lineTo(x + bw, y + bh - cut);
      ctx.lineTo(x + bw - cut, y + bh);
      ctx.lineTo(x, y + bh);
      ctx.lineTo(x, y + cut);
      ctx.closePath();
      ctx.fillStyle = 'rgba(6, 20, 42, 0.54)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(110, 214, 255, 0.52)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
      // Top bright cyan hairline accent
      ctx.strokeStyle = 'rgba(156, 236, 255, 0.82)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(x + cut, y + 0.5);
      ctx.lineTo(x + bw, y + 0.5);
      ctx.stroke();
      ctx.restore();
    };

    // Helper: segmented curved cockpit gauge arc (iconic BF2 cockpit look)
    const drawSegmentedArc = (
      cx: number,
      cy: number,
      radius: number,
      startAng: number,
      endAng: number,
      segs: number,
      fillFrac: number,
      litColor: string,
      dimColor: string,
      lineW: number,
    ) => {
      const span = endAng - startAng;
      const gap = (span / segs) * 0.22;
      const step = span / segs;
      const litCount = Math.round(THREE.MathUtils.clamp(fillFrac, 0, 1) * segs);
      ctx.save();
      ctx.lineCap = 'butt';
      // Soft dark backing arc for crisp readability on Hoth snow
      ctx.strokeStyle = 'rgba(3, 12, 26, 0.50)';
      ctx.lineWidth = lineW + 3;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, Math.min(startAng, endAng), Math.max(startAng, endAng));
      ctx.stroke();

      ctx.lineWidth = lineW;
      for (let i = 0; i < segs; i++) {
        const a0 = startAng + i * step + gap * 0.5;
        const a1 = startAng + (i + 1) * step - gap * 0.5;
        ctx.strokeStyle = i < litCount ? litColor : dimColor;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, Math.min(a0, a1), Math.max(a0, a1));
        ctx.stroke();
      }
      ctx.restore();
    };

    // ------------------------------------------------------------------
    // 1. TOP-LEFT CLASSIC BATTLEFRONT II CIRCULAR SPACE RADAR (desktop)
    // ------------------------------------------------------------------
    if (!compact) {
      const rx = 80;
      const ry = 82;
      const R = 58;
      ctx.save();
      // Translucent holo-blue circular radar disc
      const rg = ctx.createRadialGradient(rx, ry, 4, rx, ry, R);
      rg.addColorStop(0, 'rgba(18, 62, 112, 0.44)');
      rg.addColorStop(0.75, 'rgba(7, 24, 52, 0.56)');
      rg.addColorStop(1, 'rgba(4, 14, 32, 0.68)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(rx, ry, R, 0, Math.PI * 2);
      ctx.fill();

      // Forward 60-deg scanner cone pointing up
      ctx.fillStyle = 'rgba(104, 218, 255, 0.13)';
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.arc(rx, ry, R - 2, -Math.PI * 0.5 - 0.52, -Math.PI * 0.5 + 0.52);
      ctx.closePath();
      ctx.fill();

      // Concentric cyan rings & hairlines
      ctx.strokeStyle = 'rgba(108, 216, 255, 0.24)';
      ctx.lineWidth = 1;
      for (const rr of [R * 0.36, R * 0.68]) {
        ctx.beginPath();
        ctx.arc(rx, ry, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(rx - R, ry); ctx.lineTo(rx + R, ry);
      ctx.moveTo(rx, ry - R); ctx.lineTo(rx, ry + R);
      ctx.stroke();

      // Outer glowing holo bezel + 4 cardinal ticks
      ctx.strokeStyle = 'rgba(116, 224, 255, 0.78)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(rx, ry, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      for (const a of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
        ctx.moveTo(rx + Math.cos(a) * (R - 5), ry + Math.sin(a) * (R - 5));
        ctx.lineTo(rx + Math.cos(a) * (R + 3), ry + Math.sin(a) * (R + 3));
      }
      ctx.stroke();

      // Plot heading-relative radar blips (with BF2 altitude stalks!)
      const shipFwd = s.forward;
      const shipRight = new THREE.Vector3(-1, 0, 0).applyQuaternion(s.q);
      const shipUp = s.up;
      const radarRange = inNonnah ? 1450 : assault.mapId === 'coruscant' ? 1650 : 1050;
      const rel = new THREE.Vector3();

      const radarEnemyBlue = !inNonnah && assault.playerFaction === 'empire';
      for (let i = 0; i < contacts.length; i++) {
        const c = contacts[i];
        rel.copy(c.pos).sub(s.pos);
        const fwdD = rel.dot(shipFwd);
        const rightD = rel.dot(shipRight);
        const upD = rel.dot(shipUp);
        let nx = rightD / radarRange;
        let ny = -fwdD / radarRange;
        const mag = Math.hypot(nx, ny);
        if (mag > 0.9) { nx = (nx / mag) * 0.9; ny = (ny / mag) * 0.9; }
        const bx = rx + nx * R;
        const by = ry + ny * R;

        if (c.team === 'capital') {
          ctx.fillStyle = inNonnah ? '#ffd84f' : (radarEnemyBlue ? '#58e0ff' : '#ff5c4e');
          ctx.beginPath();
          ctx.moveTo(bx, by - 4); ctx.lineTo(bx + 4, by); ctx.lineTo(bx, by + 4); ctx.lineTo(bx - 4, by);
          ctx.closePath();
          ctx.fill();
        } else if (c.team === 'enemy') {
          // Tiny altitude stalk above/below radar dot (classic BF2 3D radar cue)
          const altOff = THREE.MathUtils.clamp(-upD / 160, -5, 5);
          if (Math.abs(altOff) > 1.2) {
            ctx.strokeStyle = radarEnemyBlue ? 'rgba(96, 214, 255, 0.58)' : 'rgba(255, 110, 100, 0.55)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(bx, by + altOff);
            ctx.stroke();
          }
          ctx.fillStyle = radarEnemyBlue ? '#54dcff' : '#ff4844';
          ctx.beginPath();
          ctx.arc(bx, by + altOff, 2.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = radarEnemyBlue ? '#ff5248' : '#62dcff';
          ctx.beginPath();
          ctx.arc(bx, by, 2.0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Center player ship chevron
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(rx, ry - 5.5);
      ctx.lineTo(rx + 4, ry + 4);
      ctx.lineTo(rx, ry + 1.8);
      ctx.lineTo(rx - 4, ry + 4);
      ctx.closePath();
      ctx.fill();

      // Subtle ship label tucked directly below the radar circle (shadowed for bright Hoth snow readability)
      ctx.font = '700 9.5px "Segoe UI", Consolas, monospace';
      ctx.shadowColor = 'rgba(2, 10, 24, 0.92)';
      ctx.shadowBlur = 4;
      ctx.fillStyle = '#c8f2ff';
      ctx.textAlign = 'center';
      ctx.fillText(s.name.toUpperCase(), rx, ry + R + 15);
      ctx.restore();
    }

    // ------------------------------------------------------------------
    // 2. CENTER CLASSIC BF2 CURVED COCKPIT ARCS & BORE RETICLE
    // ------------------------------------------------------------------
    const aim = this.project(s.pos.clone().addScaledVector(s.forward, 250));
    const ax = aim.vis ? THREE.MathUtils.clamp(aim.x, w * 0.2, w * 0.8) : w * 0.5;
    const ay = aim.vis ? THREE.MathUtils.clamp(aim.y, h * 0.2, h * 0.8) : h * 0.5;
    const arcR = compact ? Math.min(48, h * 0.13) : Math.min(126, h * 0.19);
    const arcGap = compact ? 5.5 : 9;
    const arcW1 = compact ? 2.4 : 4.2;
    const arcW2 = compact ? 2.0 : 3.6;

    // Left Curved Cockpit Arcs: Shield (outer cyan) + Hull (inner green/amber/red)
    // Angles go bottom-left -> top-left so bars fill bottom-to-top naturally!
    const shColor = shFrac < 0.2 ? '#4498cc' : '#64ecff';
    drawSegmentedArc(ax, ay, arcR, Math.PI * 0.80, Math.PI * 1.20, 12, shFrac, shColor, 'rgba(92,216,255,0.16)', arcW1);
    drawSegmentedArc(ax, ay, arcR - arcGap, Math.PI * 0.83, Math.PI * 1.17, 10, hullFrac, hullColor, 'rgba(92,216,255,0.12)', arcW2);

    // Right Curved Cockpit Arcs: Speed/Throttle (outer ice-blue) + Laser Heat (inner cyan->amber->red)
    // Angles go bottom-right -> top-right so bars fill bottom-to-top!
    const spdColor = s.boosting ? '#e4fdff' : '#7ae8ff';
    const heatColor = s.overheated ? (Math.sin(t * 16) > 0 ? '#ff3428' : '#ff8c40') : heatFrac > 0.65 ? '#ffaa34' : '#58dcff';
    drawSegmentedArc(ax, ay, arcR, Math.PI * 0.20, -Math.PI * 0.20, 12, spdFrac, spdColor, 'rgba(92,216,255,0.16)', arcW1);
    drawSegmentedArc(ax, ay, arcR - arcGap, Math.PI * 0.17, -Math.PI * 0.17, 10, heatFrac, heatColor, 'rgba(92,216,255,0.12)', arcW2);

    // Subtle crisp arc tip micro-readouts (desktop, shadowed for bright snow contrast)
    if (!compact) {
      ctx.save();
      ctx.font = '700 9.5px "Segoe UI", Consolas, monospace';
      ctx.shadowColor = 'rgba(2, 10, 24, 0.95)';
      ctx.shadowBlur = 4;
      ctx.fillStyle = '#d4f6ff';
      ctx.textAlign = 'right';
      ctx.fillText(`SHD ${Math.round(shFrac * 100)}`, ax - arcR * 0.78, ay + arcR * 0.68);
      ctx.textAlign = 'left';
      ctx.fillText(`${kmh} KM/H`, ax + arcR * 0.78, ay + arcR * 0.68);
      ctx.restore();
    }

    // Classic Battlefront II / Rogue Squadron Central Bore Sight + Lead Diamond + Missile Lock Box
    const lead = inNonnah
      ? this.game.nonnah.leadPoint(s.pos, s.forward, 560 + s.speed)
      : assault.leadPoint(s.pos, s.forward, 560 + s.speed);
    const lp = lead ? this.project(lead.point) : null;
    const onTarget = !!(lp && lp.vis && Math.hypot(lp.x - ax, lp.y - ay) < (compact ? 18 : 26));
    const boreR = compact ? 10 : 16;
    const tickIn = compact ? 7 : 11;
    const tickOut = compact ? 14 : 22;

    ctx.save();
    // Dark outline shadow so bore reticle is razor-sharp on bright Hoth snow
    ctx.strokeStyle = 'rgba(4, 14, 28, 0.65)';
    ctx.lineWidth = compact ? 2.2 : 3.2;
    ctx.beginPath();
    ctx.arc(ax, ay, boreR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = onTarget ? '#ff7a48' : 'rgba(116, 236, 255, 0.92)';
    ctx.lineWidth = compact ? 1.2 : 1.6;
    ctx.beginPath();
    ctx.arc(ax, ay, boreR, 0, Math.PI * 2);
    ctx.stroke();
    // 4 classic BF2 inward bore ticks
    ctx.beginPath();
    ctx.moveTo(ax - tickOut, ay); ctx.lineTo(ax - tickIn, ay);
    ctx.moveTo(ax + tickIn, ay); ctx.lineTo(ax + tickOut, ay);
    ctx.moveTo(ax, ay - tickOut); ctx.lineTo(ax, ay - tickIn);
    ctx.moveTo(ax, ay + tickIn); ctx.lineTo(ax, ay + tickOut);
    ctx.stroke();
    ctx.fillStyle = onTarget ? '#ffe280' : '#ffffff';
    ctx.beginPath();
    ctx.arc(ax, ay, compact ? 1.6 : 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Lead indicator diamond + subtle tether line from target
    if (lp && lp.vis) {
      if (s.lock.target && s.lock.target.alive) {
        const tp = this.project(s.lock.target.pos);
        if (tp.vis) {
          ctx.strokeStyle = 'rgba(255, 216, 79, 0.35)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(tp.x, tp.y);
          ctx.lineTo(lp.x, lp.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      const lr = compact ? 5.5 : 8;
      ctx.strokeStyle = '#ffd84f';
      ctx.lineWidth = compact ? 1.4 : 1.8;
      ctx.beginPath();
      ctx.moveTo(lp.x, lp.y - lr);
      ctx.lineTo(lp.x + lr, lp.y);
      ctx.lineTo(lp.x, lp.y + lr);
      ctx.lineTo(lp.x - lr, lp.y);
      ctx.closePath();
      ctx.stroke();
    }

    // Auto-targeting missile lock-on rotating corner bracket
    if (s.lock.target && s.lock.target.alive) {
      const lb = this.project(s.lock.target.pos);
      if (lb.vis) {
        const locked = s.lock.t >= 1;
        const sz = (locked ? 20 : 34 - s.lock.t * 14) * (compact ? 0.64 : 1);
        const b = sz * 0.42;
        ctx.save();
        ctx.translate(lb.x, lb.y);
        if (!locked) ctx.rotate((1 - s.lock.t) * 0.7);
        ctx.strokeStyle = locked ? '#ff4a3d' : '#ffaa38';
        ctx.lineWidth = (locked ? 2.2 : 1.6) * (compact ? 0.75 : 1);
        ctx.beginPath();
        ctx.moveTo(-sz, -sz + b); ctx.lineTo(-sz, -sz); ctx.lineTo(-sz + b, -sz);
        ctx.moveTo(sz - b, -sz); ctx.lineTo(sz, -sz); ctx.lineTo(sz, -sz + b);
        ctx.moveTo(-sz, sz - b); ctx.lineTo(-sz, sz); ctx.lineTo(-sz + b, sz);
        ctx.moveTo(sz - b, sz); ctx.lineTo(sz, sz); ctx.lineTo(sz, sz - b);
        ctx.stroke();
        if (locked) {
          ctx.font = compact ? '800 7.5px "Segoe UI", Consolas, monospace' : '800 9px "Segoe UI", Consolas, monospace';
          ctx.fillStyle = '#ff7260';
          ctx.textAlign = 'center';
          ctx.fillText('LOCK', 0, -sz - 5);
        }
        ctx.restore();
      }
    }
    ctx.restore();

    // ------------------------------------------------------------------
    // 3. BOTTOM-LEFT CLASSIC BF2 SHIP SCHEMATIC & SHIELD/HULL WIDGET
    // ------------------------------------------------------------------
    const padX = compact ? 8 : 16;
    const bottomY = touchOn ? h - (compact ? 114 : 168) : h - (compact ? 10 : 26);
    const blW = compact ? 116 : 212;
    const blH = compact ? 38 : 66;
    const blX = padX;
    const blY = bottomY - blH;
    drawHoloBox(blX, blY, blW, blH, compact ? 6 : 10);

    // Top-down translucent holo ship silhouette with live shield aura & hull color
    ctx.save();
    const sx = blX + (compact ? 18 : 34);
    const sy = blY + blH * 0.52;
    ctx.translate(sx, sy);
    if (compact) ctx.scale(0.56, 0.56);
    if (shFrac > 0.04) {
      ctx.strokeStyle = `rgba(92, 232, 255, ${0.28 + shFrac * 0.62})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(0, 0, 20, 22, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = hullFrac > 0.5 ? 'rgba(92, 224, 255, 0.34)' : hullFrac > 0.25 ? 'rgba(255, 184, 56, 0.42)' : 'rgba(255, 62, 56, 0.52)';
    ctx.strokeStyle = hullColor;
    ctx.lineWidth = 1.4;
    const v = s.variant;
    ctx.beginPath();
    if (v === 'tie_interceptor' || v === 'tie_bomber' || v === 'vulture') {
      // Twin-panel TIE / Vulture Droid silhouette
      ctx.rect(-13, -13, 3.5, 26);
      ctx.rect(9.5, -13, 3.5, 26);
      ctx.moveTo(-9.5, 0); ctx.lineTo(9.5, 0);
      ctx.arc(0, 0, 5, 0, Math.PI * 2);
    } else if (v === 'awing' || v === 'vwing' || v === 'n1') {
      // Wedge / interceptor silhouette
      ctx.moveTo(0, -15);
      ctx.lineTo(13, 12);
      ctx.lineTo(4, 8);
      ctx.lineTo(-4, 8);
      ctx.lineTo(-13, 12);
      ctx.closePath();
    } else {
      // Classic X-Wing / ARC-170 / Y-Wing / U-Wing / B-Wing swept starfighter silhouette
      ctx.moveTo(0, -16);
      ctx.lineTo(3.5, -2);
      ctx.lineTo(15, 7);
      ctx.lineTo(14, 11);
      ctx.lineTo(3.5, 8);
      ctx.lineTo(3, 14);
      ctx.lineTo(-3, 14);
      ctx.lineTo(-3.5, 8);
      ctx.lineTo(-14, 11);
      ctx.lineTo(-15, 7);
      ctx.lineTo(-3.5, -2);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();

    // Flashing red damage marker on failing engine when hull < 45%
    if (hullFrac < 0.45 && Math.sin(t * 14) > -0.2) {
      ctx.fillStyle = '#ff4238';
      ctx.beginPath();
      ctx.arc(-6, 9, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Horizontal segmented SHIELD & HULL bars beside silhouette
    ctx.save();
    const barX = blX + (compact ? 36 : 68);
    const barW = blW - (compact ? 42 : 80);
    const barH = compact ? 3.5 : 6;
    const drawMiniBar = (y: number, label: string, pct: number, col: string) => {
      ctx.font = compact ? '700 7px "Segoe UI", Consolas, monospace' : '700 9px "Segoe UI", Consolas, monospace';
      ctx.fillStyle = '#a8e6ff';
      ctx.textAlign = 'left';
      ctx.fillText(label, barX, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${Math.round(pct * 100)}%`, barX + barW, y);
      const by = y + (compact ? 2.5 : 4);
      ctx.fillStyle = 'rgba(110, 205, 255, 0.14)';
      ctx.fillRect(barX, by, barW, barH);
      ctx.fillStyle = col;
      ctx.fillRect(barX, by, barW * THREE.MathUtils.clamp(pct, 0, 1), barH);
    };
    drawMiniBar(blY + (compact ? 11 : 21), 'SHD', shFrac, '#5ae8ff');
    drawMiniBar(blY + (compact ? 27 : 47), 'HULL', hullFrac, hullColor);
    ctx.restore();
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
    drawOne(46, sk.leftStick, sk.leftTrail, isOne ? 'L STEER' : sk.goofy ? 'L BACK' : 'L FRONT', '#5ff0ff');
    drawOne(138, sk.rightStick, sk.rightTrail, isOne ? 'R FLICK-IT' : sk.goofy ? 'R FRONT' : 'R BACK', '#ffd84f');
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
      g.fillStyle = s.variant === 'awing' ? '#ff6464' : s.variant === 'ywing' ? '#ffd040' : s.variant === 'tie_interceptor' ? '#70ff88' : s.variant === 'tie_bomber' ? '#80d8a0' : '#9fd0ff';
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
    this.lastMiniPos.copy(pos);
    this.lastMiniSpan = span;
    const S = this.mapImg.width, k = S / (2 * WORLD_HALF);
    const sx = (pos.x + WORLD_HALF - span / 2) * k, sy = (pos.z + WORLD_HALF - span / 2) * k;
    g.fillStyle = this.game.space?.inSpace ? '#060c1a' : '#123';
    g.fillRect(0, 0, W, W);
    g.drawImage(this.mapImg, sx, sy, span * k, span * k, 0, 0, W, W);
    const toPx = (x: number, z: number): [number, number] => [((x - pos.x) / span + 0.5) * W, ((z - pos.z) / span + 0.5) * W];
    this.markers(g, toPx, 1);
    if (this.miniHover) {
      g.strokeStyle = '#ffd84f'; g.lineWidth = 1.6;
      g.beginPath(); g.arc(this.miniHover.px, this.miniHover.py, 7, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(this.miniHover.px - 10, this.miniHover.py); g.lineTo(this.miniHover.px + 10, this.miniHover.py);
      g.moveTo(this.miniHover.px, this.miniHover.py - 10); g.lineTo(this.miniHover.px, this.miniHover.py + 10); g.stroke();
    }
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
    // Fast-travel target crosshair (mouse hover or gamepad cursor)
    const cx = this.bigHover ? this.bigHover.x : this.mapCursor.x;
    const cz = this.bigHover ? this.bigHover.z : this.mapCursor.y;
    const [tx, ty] = toPx(cx, cz);
    g.strokeStyle = '#ffd84f'; g.lineWidth = 2.5;
    g.beginPath(); g.arc(tx, ty, 14, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(tx - 22, ty); g.lineTo(tx + 22, ty); g.moveTo(tx, ty - 22); g.lineTo(tx, ty + 22); g.stroke();
    g.textAlign = 'left';
  }
}

const HELP_HTML = `<h3 style="margin:0 0 8px;letter-spacing:.06em;text-transform:uppercase">Escape Order 42 - Controls (Keyboard+Mouse, DualShock/Xbox &amp; Mobile Touch)</h3>
<table>
<tr><td>Lightsaber &amp; Fallen Order Combat</td><td><b>KB/Mouse:</b> <b>LMB = Attack</b> (3-hit directional combo + magnetic leap) | <b>RMB = Block / Perfect Parry + Zoom</b> (shatters enemy Posture bar for Guard Break criticals) | <b>Mouse Wheel = Stance</b> (Fast / Medium / Strong / <b>Dual-Blade Staff</b>) | <b>C tap = Quick Evade, double-tap = Roll</b> | Space twice = Force Double Jump | Tab lock-on<br><b>Combos:</b> <b>Jump + Attack = Air Plunge Slam</b> | <b>Saber + Push = Saber Repulse</b> | <b>Force + Attack = Dash Strike</b> | <b>Force Grab + Attack = Pull Strike</b> | <b>Lightning + Attack = Storm Cyclone</b><br><b>DualShock/Pad:</b> <b>Square = Attack</b> | <b>L2 = Block / Parry</b> | <b>R3 = Stance</b> | Circle tap Evade / double-tap Roll | Cross twice = Double Jump</td></tr>
<tr><td>Force Powers &amp; Flash Speed</td><td><b>KB/Mouse:</b> <b>Q / E = Select Force Power</b> (<b>Flash Speed, Force Push, Force Grab, Saber Throw, Force Lightning</b>) | <b>F (or V) = Activate Force Power</b> (hold for Flash Speed / Force Grab drag-and-drop / Lightning; tap for Push / Boomerang Saber Throw) | <b>Ctrl + LMB = Flash Lightning Dash (1-hit KO)</b><br><b>DualShock/Pad:</b> <b>L1 / R1 (LB / RB) = Select Force Power</b> | <b>R2 (RT) = Activate Force Power</b></td></tr>
<tr><td>Space Hangars &amp; Capital Ships</td><td>Fly straight UP into Meridian Orbit (or launch from Debug menu): <b>2 Imperial Star Destroyers + 2 Alliance Cruisers + Escort Frigates.</b> Fly into any illuminated <b>Hangar Bay</b> and press <b>F / Triangle (Y)</b> to land, board parked faction fighters (TIE Interceptor/Bomber or X-Wing/A-Wing/ARC-170), slash through the <b>Blast Door</b>, destroy the <b>Reactor Core</b>, and <b>evacuate within 20 seconds</b> before self-destruct detonation.</td></tr>
<tr><td>Order 66 Campaign</td><td>5-act story mission with <b>auto-saving checkpoints</b>: Burning Jedi Temple, Rainy Cyberpunk City (Speeder Bike), Bioluminescent Alien Jungle (ARC-170), Orbital Space Battle, Abandoned Ice Moon Temple and Holocron.</td></tr>
<tr><td>Skateboard (Meridian Isle)</td><td><b>Pad:</b> <b>LS = Left Foot</b>, <b>RS = Right Foot</b> | <b>LT/RT</b> carve | <b>A/X</b> dual-foot push | <b>LB/RB</b> 12 grabs | D-pad Left Skater XL / Skate 3 | Y/Down off<br><b>KB:</b> W/S push/brake | A/D carve | Space ollie | Q-P flips | Z/C/V + WASD grabs | B off</td></tr>
<tr><td>Vehicles &amp; Starfighters</td><td><b>Car / Speeder / Podracer:</b> WASD / RT+LT+LS | Podracer Q/E or L1/R1 tilt, Shift/A boost, hold C/B repair | F / Triangle exit<br><b>Starfighters:</b> Space/A lift off | Mouse/RS pitch &amp; yaw | A/D &amp; LS roll/throttle | RMB/L2 zoom | Shift/L1 boost | E/R1 auto-rockets | LMB/R2 lasers | X/Left S-foils | F/Triangle land. Shields regenerate after a cooldown; hull damage is permanent.</td></tr>
<tr><td>Menu &amp; Debug</td><td><b>Esc / Options (Start)</b> opens the centered-left menu (Level Selection, Options, Debug Vehicle Spawner) | <b>J (or F10) / L3</b> Hide UI | Hotkeys: <b>F1-F9</b> spawn vehicles | <b>M / Share</b> Fast-Travel Map</td></tr>
</table>
<p style="margin:8px 0 0;opacity:.78">Escape Order 42 - open-source prototype, no data collected. Character: Quaternius UAL (CC0).</p>`;
