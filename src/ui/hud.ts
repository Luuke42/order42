import * as THREE from 'three';
import type { Game } from '../game';
import { PAD } from '../core/input';
import { NAMED_AREAS, WALKER_SPAWNS } from '../world/layout';
import { Surface, Terrain, WORLD_HALF } from '../world/terrain';
import { STANCES } from '../combat/saber';
import { FORCE_POWERS } from '../player/player';
import { TouchControls } from './touchControls';
import { LensFX } from './lensFx';
import { drawCanvasAbilitySymbol, UI_ICONS } from './uiIcons';
import { resolveDominantSphericalBody, surfaceBasis } from '../missions/tythonSphere';
import { assetUrl } from '../core/assetUrl';

const _hudTmp = new THREE.Vector3();
const _hudProjV = new THREE.Vector3();
const _hudCamFwd = new THREE.Vector3();
const _hudRel = new THREE.Vector3();
const _hudShipRight = new THREE.Vector3();
const _hudAim = new THREE.Vector3();

/**
 * OW Research HUD - Jedi Academy + Assetto Corsa Competizione (ACC) hybrid aesthetic:
 * - Chamfered dark carbon telemetry panels with subtle cyan/crimson accent strips
 * - JKA luminous crimson Health + azure Force bars & colored Stance chevron badge
 * - ACC segmented LED RPM shift bar, framed gear box, and crisp tabular telemetry
 * - Interactive clickable Minimap & Full Map fast-travel + optional mobile touch controls
 */
const css = `
#hud{position:fixed;inset:0;pointer-events:none;font-family:'Segoe UI',Inter,system-ui,-apple-system,Roboto,sans-serif;color:#eef6ff;text-shadow:0 1px 2px rgba(0,0,0,.6);user-select:none;-webkit-user-select:none}
#hud.showcase-hidden{display:none !important}
#touchUI.showcase-hidden{display:none !important}
#hud .panel{position:absolute;background:linear-gradient(155deg,rgba(10,16,26,.84),rgba(6,10,18,.88));clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px);padding:6px 10px;border:1px solid rgba(95,212,255,.20);box-shadow:0 4px 14px rgba(0,0,0,.32)}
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
#hud.touch-on #vitals{left:50%;right:auto;transform:translateX(-50%);bottom:max(14px,env(safe-area-inset-bottom))}
#hud.touch-on #vehicle{left:50%;right:auto;transform:translateX(-50%);bottom:max(14px,env(safe-area-inset-bottom))}
#vitalsLabel,#forceLabel{font-size:9px !important;letter-spacing:.10em;text-transform:uppercase;color:#a8c4dc !important;font-weight:700}
.bar{height:5px;background:rgba(255,255,255,.10);margin:3px 0 6px;overflow:hidden;border:1px solid rgba(255,255,255,.06)}
.bar>i{display:block;height:100%;transition:width .07s;box-shadow:0 0 8px currentColor}
#stance{font-size:10.5px !important;font-weight:700;letter-spacing:.06em;text-transform:uppercase}
#vaapadWrap{display:none;margin:4px 0 4px}
#vaapadLabel{font-size:8.5px;letter-spacing:.11em;text-transform:uppercase;font-weight:800;color:#d682ff;display:flex;justify-content:space-between}
#vaapadWrap.abyss #vaapadLabel{color:#ff60b8}
#vaapadWrap .bar{height:4.5px;margin:2px 0 0;border-color:rgba(208,72,255,.32)}
#vaapadBar{background:linear-gradient(90deg,#8d2eff,#e068ff);color:#d048ff}
#vaapadWrap.abyss #vaapadBar{background:linear-gradient(90deg,#d048ff,#ff3c68);color:#ff4880}
#forcePowers{display:flex;gap:4px;margin-top:6px;pointer-events:auto}
#forcePowers button{flex:1;height:24px;display:flex;align-items:center;justify-content:center;padding:2px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);color:rgba(220,238,255,.56);border-radius:3px;cursor:pointer}
#forcePowers button svg.uiSym{width:15px;height:15px;pointer-events:none}
#forcePowers button.on{background:rgba(56,212,255,.26);border-color:#5ff0ff;color:#fff;box-shadow:0 0 8px rgba(88,224,255,.45)}
#meltdownBanner{position:absolute;top:112px;left:50%;transform:translateX(-50%);display:none;padding:7px 18px;font-size:12.5px;font-weight:900;letter-spacing:.09em;text-transform:uppercase;color:#fff;background:rgba(165,16,24,.90);border:1.5px solid #ff5858;box-shadow:0 0 26px rgba(255,35,35,.72);clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px);white-space:nowrap}
#assaultBar{position:absolute;top:max(8px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:2;display:none;width:min(460px,84vw);padding:5px 14px 6px;background:linear-gradient(180deg,rgba(8,24,48,.82),rgba(6,18,36,.72));clip-path:polygon(0 0,100% 0,calc(100% - 12px) 100%,12px 100%);border-top:2px solid rgba(112,216,255,.72);border-bottom:1px solid rgba(112,216,255,.38);box-shadow:0 4px 14px rgba(0,12,32,.36);text-align:center}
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
#hud.vr-on > *:not(#lensFx):not(#help):not(#bigmapWrap){display:none !important}
#splitDivider{position:absolute;left:0;right:0;top:50%;height:2px;margin-top:-1px;background:linear-gradient(90deg,rgba(82,224,255,.35),rgba(140,238,255,.92) 50%,rgba(82,224,255,.35));box-shadow:0 0 12px rgba(82,224,255,.55);display:none;z-index:4;pointer-events:none}
#splitDivider .spBadge{position:absolute;left:10px;padding:1px 7px;font-size:9px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;background:rgba(6,16,30,.86);border:1px solid rgba(110,224,255,.48)}
#splitDivider .spBadge.p1{bottom:6px;color:#82f0ff}
#splitDivider .spBadge.p2{top:6px;color:#ffcf78;border-color:rgba(255,196,102,.52)}
#hud.split-on #splitDivider{display:block}
#hud.split-on #vehicle{bottom:calc(50% + 12px)}
#vehicleP2{bottom:max(14px,env(safe-area-inset-bottom));right:max(10px,env(safe-area-inset-right));min-width:196px;padding:7px 11px;font-variant-numeric:tabular-nums;display:none;border-right:2.5px solid #ffb84d}
#vehicleP2 .big{font-size:25px;font-weight:800;line-height:1.0;letter-spacing:-.02em;color:#fff}
#vehicleP2 .gear{font-size:16px;font-weight:800;float:right;line-height:1;color:#ffd878;background:rgba(255,204,96,.14);border:1px solid rgba(255,204,96,.48);padding:3px 7px;min-width:24px;text-align:center}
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
#waypoint .wpDist:empty{display:none}
#vehicle{bottom:max(24px,env(safe-area-inset-bottom));right:max(10px,env(safe-area-inset-right));min-width:196px;padding:7px 11px;font-variant-numeric:tabular-nums;display:none;border-right:2.5px solid #e63946}
#vehicle .big{font-size:25px;font-weight:800;line-height:1.0;letter-spacing:-.02em;color:#fff}
#vehicle .gear{font-size:19px;font-weight:800;float:right;line-height:1;color:#ffd84f;background:rgba(255,216,79,.12);border:1px solid rgba(255,216,79,.45);padding:3px 8px;min-width:24px;text-align:center}
#rpm{height:7px;margin:7px 0 5px;background:rgba(255,255,255,.08);overflow:hidden;display:flex;gap:2px;padding:1px}
#rpm span{flex:1;height:100%;background:rgba(255,255,255,.09);transition:background .04s}
#trick{display:none !important}
#toasts{display:none !important}
#vignette{position:absolute;inset:0;box-shadow:inset 0 0 140px rgba(230,25,35,.82);opacity:0;transition:opacity .25s}
#speedLines{position:absolute;inset:0;pointer-events:none;opacity:0;background:radial-gradient(circle at 50% 50%, rgba(255,200,40,0) 52%, rgba(255,180,30,0.28) 82%, rgba(255,115,10,0.52) 100%),repeating-conic-gradient(from 0deg at 50% 50%, rgba(255,235,120,0.16) 0deg 1.4deg, transparent 1.4deg 8deg);mask-image:radial-gradient(circle at 50% 50%, transparent 45%, black 85%);-webkit-mask-image:radial-gradient(circle at 50% 50%, transparent 45%, black 85%);transition:opacity .08s}
#stick{bottom:max(24px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%) scale(0.84);transform-origin:bottom center;display:none;padding:4px 8px;text-align:center;opacity:.86}
#stick canvas{display:block;margin:0 auto}
#stickLabel{font-size:9px;color:#9ad8ff;margin-top:1px;letter-spacing:.08em;text-transform:uppercase;font-weight:700}
#bigmapWrap{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);display:none;flex-direction:column;align-items:center;gap:8px;padding:10px;clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px);background:rgba(8,13,22,.96);box-shadow:0 0 40px rgba(0,0,0,.78);border:1px solid rgba(56,212,255,.32);pointer-events:auto}
#bigmapBar{width:100%;display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:12px;letter-spacing:.04em;text-transform:uppercase}
#bigmapBar button{background:rgba(18,28,44,.85);color:#fff;border:1px solid rgba(95,216,255,.32);width:34px;height:30px;padding:0;display:inline-flex;align-items:center;justify-content:center;border-radius:4px;cursor:pointer}
#bigmapBar button svg.uiSym{width:17px;height:17px;pointer-events:none}
#bigmapBar button:hover{background:rgba(56,185,255,.28);border-color:#5ff0ff}
#bigmapBar button.orbitBtn{background:rgba(28,110,175,.45);border-color:#5ff0ff;color:#e6fbff}
#bigmap{width:min(78vh,84vw);height:min(78vh,84vw);display:block;background:#070c14;cursor:crosshair;border:1px solid rgba(56,212,255,.22)}
#help{left:50%;top:50%;transform:translate(-50%,-50%);width:min(840px,92vw);max-height:84vh;overflow:auto;font-size:12px;line-height:1.45;display:none;background:rgba(8,13,22,.95);pointer-events:auto;padding:14px 18px;border-left:3px solid #e63946}
#help table{border-collapse:collapse;width:100%}#help td{padding:4px 8px;vertical-align:top;border-bottom:1px solid rgba(95,216,255,.10)}#help td:first-child{color:#ffd84f;white-space:nowrap;font-weight:700;text-transform:uppercase;font-size:11px;letter-spacing:.04em}
#hint{display:none !important}
#mobileBar{position:absolute;top:max(6px,env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));display:none;gap:5px;pointer-events:auto;z-index:8}
#mobileBar button{background:rgba(10,16,26,.78);color:#e6f6ff;border:1px solid rgba(95,216,255,.32);width:32px;height:28px;padding:0;display:inline-flex;align-items:center;justify-content:center;border-radius:5px;clip-path:polygon(4px 0,100% 0,100% calc(100% - 4px),calc(100% - 4px) 100%,0 100%,0 4px);cursor:pointer}
#mobileBar button svg.uiSym{width:16px;height:16px;pointer-events:none}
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
  #hud.touch-on #vitals{left:50%;right:auto;transform:translateX(-50%) scale(0.84);transform-origin:bottom center;bottom:max(6px,env(safe-area-inset-bottom))}
  #hud.touch-on #vehicle{left:50%;right:auto;transform:translateX(-50%) scale(0.76);transform-origin:bottom center;bottom:max(6px,env(safe-area-inset-bottom))}
  #vitalsLabel,#forceLabel{font-size:7px !important}
  .bar{height:3.5px;margin:2px 0 4px}
  #stance{font-size:8px !important}
  #forcePowers{gap:3px;margin-top:4px}
  #forcePowers button{height:20px;padding:1px}
  #forcePowers button svg.uiSym{width:13px;height:13px}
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
  private domCache = new Map<string, HTMLElement>();
  private minimapAcc = 1;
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
  private hitConfirmT = 0;
  private hitConfirmKill = false;
  private hitConfirmColor = '#ffe478';
  private hitConfirmImg: HTMLImageElement | null = null;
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
  private letterboxOn = false;
  private subSpeaker = '';
  private subLine = '';

  constructor(private game: Game, terrain: Terrain) {
    const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
    const root = document.createElement('div'); root.id = 'hud';
    root.innerHTML = `
      <div id="vignette"></div>
      <div id="speedLines"></div>
      <div id="zone" class="panel"><b id="zoneName">Meridian Outpost</b><span id="modeName"></span><div id="padBadge" style="display:none"></div></div>
      <div id="mobileBar">
        <button type="button" id="mbPause" aria-label="Pause" title="Pause">${UI_ICONS.pause}</button>
        <button type="button" id="mbMap" aria-label="Tactical Map" title="Tactical Map">${UI_ICONS.map}</button>
        <button type="button" id="mbHelp" aria-label="Controls" title="Controls">${UI_ICONS.help}</button>
      </div>
      <div id="mapwrap" class="panel"><canvas id="minimap" width="200" height="200" title="Click anywhere to Fast Travel"></canvas><div id="miniTip">Click map / M: Fast Travel</div><div id="shards"></div></div>
      <div id="vitals" class="panel">
        <div id="vitalsLabel" style="font-size:11px;opacity:.85">HEALTH</div><div class="bar"><i id="hp" style="background:#5fe07a;width:100%"></i></div>
        <div id="forceLabel" style="font-size:11px;opacity:.85">FORCE</div><div class="bar"><i id="force" style="background:#6fb7ff;width:100%"></i></div>
        <div id="vaapadWrap"><div id="vaapadLabel"><span id="vaapadTitle">VAAPAD RESONANCE</span><span id="vaapadPct">0%</span></div><div class="bar"><i id="vaapadBar" style="width:0%"></i></div></div>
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
      <div id="splitDivider"><span class="spBadge p1">P1</span><span class="spBadge p2">P2</span></div>
      <div id="vehicle" class="panel"></div>
      <div id="vehicleP2" class="panel"></div>
      <div id="stick" class="panel"><canvas width="184" height="86"></canvas><div id="stickLabel"></div></div>
      <div id="bigmapWrap">
        <div id="bigmapBar">
          <span id="bigmapInfo"><b>Fast Travel Map</b> - Click anywhere (or LS + A) to teleport</span>
          <div style="display:flex;gap:6px">
            <button type="button" id="btnOrbitMap" class="orbitBtn" aria-label="Launch to Space Battle" title="Launch to Space Battle">${UI_ICONS.orbit}</button>
            <button type="button" id="btnCloseMap" aria-label="Close Map" title="Close Map (M)">${UI_ICONS.close}</button>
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
    const hcImg = new Image();
    hcImg.onload = () => { this.hitConfirmImg = hcImg; };
    hcImg.src = assetUrl('assets/og/hud/cross-01-hit.png');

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

    this.el['mbPause'].addEventListener('click', (e) => { e.stopPropagation(); game.setPaused(!game.paused); });
    this.el['mbMap'].addEventListener('click', (e) => { e.stopPropagation(); this.toggleMap(); });
    this.el['mbHelp'].addEventListener('click', (e) => { e.stopPropagation(); this.toggleHelp(); });
    this.el['forcePowers'].addEventListener('pointerdown', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-fp-idx]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      const idx = Number(btn.dataset.fpIdx);
      if (Number.isFinite(idx) && idx >= 0 && idx < FORCE_POWERS.length) {
        game.player.forcePower = idx;
      }
    });

    // Click / touch listeners for Ghost of Tsushima 4-Stance Diamond & Resolve action buttons
    const sd = document.getElementById('stanceDiamond');
    if (sd) {
      const pickStance = (e: Event) => {
        const tile = (e.target as Element | null)?.closest('[data-stance]') as HTMLElement | null;
        if (tile) {
          const idx = Number(tile.dataset.stance);
          if (Number.isFinite(idx) && idx >= 0 && idx < STANCES.length) {
            e.preventDefault();
            e.stopPropagation();
            game.player.setStance(idx);
          }
          return;
        }
        const btn = (e.target as Element | null)?.closest('button') as HTMLButtonElement | null;
        if (btn?.id === 'sdHeavenlyBtn') {
          e.preventDefault();
          e.stopPropagation();
          game.player.triggerHeavenlyStrike();
        } else if (btn?.id === 'sdHealBtn') {
          e.preventDefault();
          e.stopPropagation();
          game.player.triggerResolveHeal();
        }
      };
      sd.addEventListener('pointerdown', pickStance);
      sd.addEventListener('touchstart', pickStance, { passive: false });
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
        if (h < 0) { const d = Math.min(1, -h / 25); r = 28 - d * 14; gg = 108 - d * 48; b = 136 - d * 34; }
        else if (s === Surface.Track || s === Surface.Curb) { r = 198; gg = 154; b = 98; }
        else if (s === Surface.Paved) { r = 142; gg = 144; b = 142; }
        else if (h < 2.4) { r = 216; gg = 198; b = 152; }
        else { const t = Math.min(1, h / 140); r = 68 + t * 114; gg = 116 + t * 58; b = 58 + t * 102; }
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

  toast(_text: string, _color = '#ffffff') {
    // Top-of-screen activity log intentionally disabled for an unobstructed cockpit/chase view
  }

  private notices: { text: string; color: string; until: number; dur: number; p2: boolean }[] = [];
  private combatBannerT = 0;

  /** Punchy Ghost of Tsushima combat callout flash (PERFECT PARRY!, PERFECT DODGE!, STAGGERED!, HEAVENLY STRIKE!). */
  flashCombatBanner(text: string, color = '#ffe478') {
    const el = document.getElementById('combatBanner');
    if (!el) return;
    el.textContent = text;
    el.style.color = color;
    el.style.opacity = '1';
    this.combatBannerT = 1.15;
  }

  /** Short combat banner drawn on the starfighter HUD canvas (tow cable, buzz droids, missile evasion). */
  notice(text: string, color = '#9be4ff', dur = 2.2, p2 = false) {
    const now = this.game.time;
    this.notices = this.notices.filter((n) => n.until > now && n.text !== text);
    this.notices.push({ text, color, until: now + dur, dur, p2 });
    if (this.notices.length > 3) this.notices.shift();
  }

  private syncCinematicBanner() {
    const banner = document.getElementById('cutsceneBanner');
    const spEl = document.getElementById('csSpeaker');
    const lnEl = document.getElementById('csLine');
    const hintEl = document.getElementById('csHint');
    if (!banner) return;
    if (this.letterboxOn) {
      banner.classList.remove('commsOnly');
      banner.style.display = 'flex';
      if (spEl) spEl.textContent = this.subSpeaker;
      if (lnEl) lnEl.textContent = this.subLine;
      if (hintEl) hintEl.textContent = 'CINEMATIC';
    } else if (this.subLine) {
      banner.classList.add('commsOnly');
      banner.style.display = 'flex';
      if (spEl) spEl.textContent = this.subSpeaker;
      if (lnEl) lnEl.textContent = this.subLine;
      if (hintEl) hintEl.textContent = '';
    } else {
      banner.classList.remove('commsOnly');
      banner.style.display = 'none';
    }
  }

  setLetterbox(on: boolean) {
    this.letterboxOn = on;
    this.syncCinematicBanner();
  }

  setCinematicSub(speaker: string, line: string) {
    this.subSpeaker = speaker;
    this.subLine = line;
    this.syncCinematicBanner();
  }

  hurt() { this.vignetteT = 0.35; }
  flare(color: string, intensity = 0.55, x = 0.5, y = 0.48, life = 0.34) { this.lensFx.triggerFlare(color, intensity, x, y, life); }
  notifyHitConfirm(kill = false, color = '#ffe478') {
    this.hitConfirmT = kill ? 0.24 : 0.14;
    this.hitConfirmKill = kill;
    this.hitConfirmColor = kill ? '#ff5840' : color;
  }

  trick(_text: string, _pts: number, _ok: boolean) {
    // Flip trick popups intentionally disabled for a cleaner minimal HUD
    this.trickT = 0;
  }

  toggleHelp(v?: boolean) { this.showHelp = v ?? !this.showHelp; this.show('help', this.showHelp); }

  /** Dedicated gamepad + keyboard controller for the Full Fast-Travel Map (isolates gameplay inputs). */
  updateBigMapInput(dt: number) {
    if (!this.showBig) return;
    const inp = this.game.input;
    const step = 980 * Math.max(dt, 1 / 60);
    const dpadX = (inp.padDown(PAD.RIGHT) || inp.down('ArrowRight') || inp.down('KeyD') ? 1 : 0)
      - (inp.padDown(PAD.LEFT) || inp.down('ArrowLeft') || inp.down('KeyA') ? 1 : 0);
    const dpadY = (inp.padDown(PAD.DOWN) || inp.down('ArrowDown') || inp.down('KeyS') ? 1 : 0)
      - (inp.padDown(PAD.UP) || inp.down('ArrowUp') || inp.down('KeyW') ? 1 : 0);
    const sx = Math.abs(inp.pad.lx) >= Math.abs(inp.pad.rx) ? inp.pad.lx : inp.pad.rx;
    const sy = Math.abs(inp.pad.ly) >= Math.abs(inp.pad.ry) ? inp.pad.ly : inp.pad.ry;
    const mx = Math.abs(sx) > 0.12 ? sx : dpadX * 0.85;
    const my = Math.abs(sy) > 0.12 ? sy : dpadY * 0.85;
    if (Math.hypot(mx, my) > 0.05) {
      this.bigHover = null;
      this.mapCursor.x = THREE.MathUtils.clamp(this.mapCursor.x + mx * step, -WORLD_HALF, WORLD_HALF);
      this.mapCursor.y = THREE.MathUtils.clamp(this.mapCursor.y + my * step, -WORLD_HALF, WORLD_HALF);
    }
    if (inp.padPressed(PAD.A) || inp.pressed('Enter') || inp.pressed('Space')) {
      this.game.fastTravelTo(this.mapCursor.x, this.mapCursor.y);
      this.toggleMap(false);
    } else if (inp.padPressed(PAD.X)) {
      this.game.teleportTo('space');
      this.toggleMap(false);
    } else if (
      inp.padPressed(PAD.B) ||
      inp.padPressed(PAD.BACK) ||
      inp.padPressed(PAD.START) ||
      inp.pressed('Escape') ||
      inp.pressed('KeyM')
    ) {
      this.toggleMap(false);
    }
  }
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
    const inHangarPhase = !!(
      this.game.sullust?.inHangar ||
      this.game.sullust?.isLaunchingFromHangar ||
      this.game.jediStarfighter?.inHangar ||
      this.game.jediStarfighter?.isLaunchingFromHangar
    );
    const rcHudEl = document.getElementById('rcVisorHud');
    const inRc = !!this.game.republicCommando?.active;
    if (rcHudEl) {
      rcHudEl.style.display = this.game.started && !this.game.paused && inRc && !this.uiHidden ? 'block' : 'none';
    }
    const hideAssaultEnd = !!(this.game.assault?.active && this.game.assault.hideHudForMatchEnd);
    this.el['hud'].style.display = this.game.started && !inHangarPhase && !hideAssaultEnd ? 'block' : 'none';
    if (!this.game.started || inHangarPhase || hideAssaultEnd) {
      const sdEl = document.getElementById('stanceDiamond');
      if (sdEl) sdEl.style.display = 'none';
      const ghEl = document.getElementById('glintHud');
      if (ghEl) ghEl.style.display = 'none';
      if (this.spaceDirty) {
        this.spaceCtx.clearRect(0, 0, this.spaceCanvas.width, this.spaceCanvas.height);
        this.spaceDirty = false;
      }
      return;
    }
    if (this.game.input.isMobile && this.uiHidden) {
      this.uiHidden = false;
      this.el['hud'].classList.remove('ui-hidden');
    }
    this.lensFx.update(dt);
    if (this.hitConfirmT > 0) this.hitConfirmT = Math.max(0, this.hitConfirmT - dt);
    const vrOn = !!this.game.vr?.isActive();
    const splitOn = !!this.game.isSplitscreenActive?.();
    this.el['hud'].classList.toggle('vr-on', vrOn);
    this.el['hud'].classList.toggle('split-on', splitOn && !vrOn);
    if (vrOn) {
      if (this.spaceDirty) {
        this.spaceCtx.clearRect(0, 0, this.spaceCanvas.width, this.spaceCanvas.height);
        this.spaceDirty = false;
      }
      return;
    }
    if (this.uiHidden && !this.showBig && !this.showHelp) return;
    if (inRc && this.game.republicCommando) {
      this.updateRepublicCommandoHud(dt);
      return;
    }
    const game = this.game, p = game.player, mode = p.mode, inp = game.input;
    const pos = game.focusPos();

    const inAssault = !!game.assault?.active;
    const inNonnah = !!game.nonnah?.active;
    const inSullust = !!game.sullust?.active;
    const inCorellia = !!game.corellia?.active;
    const inKile2 = !!game.kile2?.active;
    const inRogue = !!game.rogue?.active;
    const inScarif = !!game.scarifBattle?.active;
    const inJedi = !!game.jediStarfighter?.active;
    const inPodrace = !!game.podrace?.active;
    const inCoruscant = !!game.coruscantCity?.active;
    const inSpace = !inAssault && !inNonnah && !inSullust && !inCorellia && !inKile2 && !inRogue && !inScarif && !inJedi && !inPodrace && !inCoruscant && !!game.space?.inSpace;
    const area = inSpace || inAssault || inNonnah || inSullust || inCorellia || inKile2 || inRogue || inScarif || inJedi || inPodrace || inCoruscant ? null : NAMED_AREAS.find((a) => Math.hypot(pos.x - a.x, pos.z - a.z) < a.r);
    this.zone = inAssault
      ? game.assault.getStatus().mapName
      : inCoruscant
        ? `Coruscant / ${game.coruscantCity.getStatus().districtName}`
      : inNonnah
        ? 'Chorax Lake Basin'
        : inSullust
          ? 'Sullust Volcanic Caldera'
          : inCorellia
            ? 'Corellia / Coronet Bay'
            : inKile2
              ? 'Kile II Sandstone Canyons'
              : inRogue && game.rogue
                ? game.rogue.getObjective().planetName
                : inScarif
                  ? 'Scarif / Citadel & Shield Gate'
                : inJedi
            ? 'Geonosis Red Spire Canyon'
          : inPodrace
          ? `${game.podrace.getStatus().planetName} / ${game.podrace.getStatus().circuitName}`
          : inSpace
            ? 'Meridian Orbit'
            : area
              ? area.name
              : 'Meridian Island';
    this.set('zoneName', this.zone);
    const skMode = (game.skate as unknown as { controlScheme?: string }).controlScheme === 'skate3' ? 'Skate 3' : 'Skater XL';
    const modeNames = {
      foot: p.flashIntensity > 0.2 ? 'On foot / SUPER SPEED' : p.saberOn ? 'On foot / Blade lit' : 'On foot',
      skate: `${skMode} / ${game.skate.goofy ? 'Goofy' : 'Regular'}`,
      car: 'Driving',
      hover: game.activeHover ? game.activeHover.name : 'Hovercraft',
      ship: inAssault
        ? `Starship Battle / ${game.activeShip ? game.activeShip.name : 'Fighter'}`
        : inSpace
          ? `Fleet Battle / ${game.activeShip ? game.activeShip.name : 'Flying'}`
          : (game.activeShip ? game.activeShip.name : 'Flying'),
    };
    this.set('modeName', inCoruscant ? game.coruscantCity.getStatus().speederName : modeNames[mode]);

    // Gamepad connected badge
    this.show('padBadge', inp.pad.connected);
    if (inp.pad.connected) this.set('padBadge', 'Gamepad active');

      const taken = game.world.shards.filter((s) => s.taken).length;
    this.set('shards', taken >= game.world.shards.length && game.world.shards.length > 0 ? 'All Shards Found' : '');

    // Vitals (hidden in starfighters, podrace & Coruscant speeders because vehicle telemetry is shown instead)
    this.show('vitals', mode !== 'ship' && !inAssault && !inNonnah && !inSullust && !inCorellia && !inKile2 && !inRogue && !inScarif && !inJedi && !inPodrace && !inCoruscant);
    if (mode !== 'ship') {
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
        this.show('vaapadWrap', false);
      } else if (mode === 'foot') {
        if (p.saberLocked) {
          this.set('stance', '<span style="color:#b46cff">FORCE ONLY (NO SABER)</span>', true);
        } else if (p.saberOn) {
          const st = STANCES[p.stance];
          const wf = p.avatar.saber.weaponForm;
          const formTag =
            wf === 'staff'
              ? 'DOUBLE STAFF'
              : wf === 'crossguard'
                ? 'CROSSGUARD'
                : wf === 'shoto'
                  ? 'SHOTO'
                  : 'SINGLE';
          const lk = p.gripTarget ? ' / GRIP' : p.lockTarget ? ' / LOCK' : '';
          this.set('stance', `<span style="color:${st.color}">[ ${st.name} // ${formTag} ]</span> <span style="opacity:.6">(${inp.usingGamepad ? 'RT+Btns' : '1-4 / Alt'})</span>${lk}`, true);
        } else {
          this.set('stance', p.flashIntensity > 0.2 ? '<span style="color:#ffe44d">SPEED FORCE</span>' : '<span style="opacity:.65">BLADE HOLSTERED (T / Right)</span>', true);
        }
        const showVaapad = p.saberOn && p.isVaapad;
        this.show('vaapadWrap', showVaapad);
        if (showVaapad) {
          const pct = Math.round(p.vaapadResonance);
          this.el['vaapadWrap'].classList.toggle('abyss', p.inAbyssEdge);
          this.set('vaapadTitle', p.inAbyssEdge ? 'ABYSS EDGE (VAAPAD)' : 'VAAPAD RESONANCE');
          this.set('vaapadPct', `${pct}%`);
          (this.el['vaapadBar'] as HTMLElement).style.width = `${pct}%`;
        }
        this.el['forcePowers'].style.display = 'flex';
        const fpIcons: Record<string, string> = {
          speed: UI_ICONS.forceSpeed,
          push: UI_ICONS.forcePush,
          grab: UI_ICONS.forceGrab,
          throw: UI_ICONS.forceThrow,
          lightning: UI_ICONS.forceLightning,
        };
        const fpHtml = FORCE_POWERS.map((fp, i) => {
          const icon = fpIcons[fp.id] ?? UI_ICONS.forceCast;
          const active = i === p.forcePower;
          return `<button type="button" data-fp-idx="${i}" aria-label="${fp.name}" title="${fp.name}" class="${active ? 'on' : ''}" style="${active ? `border-color:${fp.color};color:${fp.color}` : ''}">${icon}</button>`;
        }).join('');
        this.set('forcePowers', fpHtml, true);
      } else {
        this.set('stance', '', true);
        this.show('forcePowers', false);
        this.show('vaapadWrap', false);
      }
    }
    this.updateStanceDiamond();
    this.updateGlintOverlay(dt);

    // Capital ship 20-second Reactor Meltdown flashing red alert banner (visible while in orbit/hangar)
    const bsAny = game.space?.getBattleStatus() as { activeMeltdown?: { shipName: string; timeLeft: number; inside: boolean } | null } | undefined;
    const md = game.space?.inSpace ? bsAny?.activeMeltdown : null;
    if (md && md.timeLeft > 0) {
      const pulse = Math.sin(game.time * (md.timeLeft < 6 ? 26 : 14)) > 0;
      this.show('meltdownBanner', true);
      this.el['meltdownBanner'].style.opacity = pulse ? '1' : '0.45';
      this.set('meltdownBanner', `ALERT: ${md.shipName} REACTOR CRITICAL - ${md.inside ? 'EVACUATE HANGAR!' : 'IMMINENT DETONATION!'}`);
    } else {
      this.show('meltdownBanner', false);
    }

    // Bottom controls hint strip hidden permanently (controls remain accessible in Options -> Controls Reference / H)
    this.show('hint', false);

    const prompt = game.interactPrompt();
    this.show('prompt', !!prompt);
    if (prompt) this.set('prompt', prompt, true);

    this.trickT -= dt;
    this.el['trick'].style.opacity = this.trickT > 0 ? '1' : '0';
    this.vignetteT -= dt;
    this.el['vignette'].style.opacity = this.vignetteT > 0 ? String(Math.min(1, this.vignetteT * 3)) : '0';
    const speedOp = inCoruscant
      ? (game.coruscantCity.boosting ? 0.42 : 0)
      : mode === 'foot' && p.flashIntensity > 0.05
        ? Math.min(0.95, p.flashIntensity)
        : 0;
    this.el['speedLines'].style.opacity = String(speedOp);

    // Fast-Travel Map keyboard & gamepad controls are handled centrally via updateBigMapInput()
    this.show('vehicle', mode === 'car' || mode === 'hover' || inCoruscant);
    if (inCoruscant) this.coruscantPanel();
    else if (mode === 'car' && game.activeCar) this.carPanel();
    else if (mode === 'hover' && game.activeHover) this.hoverPanel();
    const showPodP2 = inPodrace && splitOn && !!game.podrace?.getStatus().p2;
    this.show('vehicleP2', showPodP2);
    if (showPodP2) this.podraceP2Panel();
    this.shipReticle(!inCoruscant && mode === 'ship' && (game.ship.state !== 'destroyed' || (inAssault && splitOn)));
    this.show('cross', inCoruscant);
    if (inCoruscant) {
      this.el['cross'].style.left = `${innerWidth * 0.5}px`;
      this.el['cross'].style.top = `${innerHeight * 0.5}px`;
    }

    this.show('stick', mode === 'skate');
    if (mode === 'skate') this.drawDualStick();
    this.touchControls.update();
    const touchVis = this.touchControls.shouldShow();
    this.el['hud'].classList.toggle('touch-on', touchVis);
    this.el['mobileBar'].style.display = touchVis ? 'flex' : 'none';

    // Order 66 Story Mission, Escape the Order Story Campaign & Starship Assault HUD overlays
    const o66 = game.order66;
    const inO66 = !!o66?.active;
    const camp = game.campaign;
    const inCampaign = !!camp?.active;
    this.el['hud'].classList.toggle('assault-on', inAssault || inNonnah || inSullust || inCorellia || inKile2 || inRogue || inScarif || inJedi);
    this.show('assaultBar', inAssault);
    if (inAssault) {
      const st = game.assault.getStatus();
      const allPct = Math.max(0, Math.min(100, (st.allianceTickets / Math.max(1, st.maxTickets)) * 100));
      const empPct = Math.max(0, Math.min(100, (st.empireTickets / Math.max(1, st.maxTickets)) * 100));
      const allLabel = (st.allianceName || 'Alliance').replace('Galactic ', '').replace('Rebel ', '').toUpperCase();
      const empLabel = (st.empireName || 'Empire').replace('Galactic ', '').replace('Separatist ', 'CIS ').trim().toUpperCase();
      const cleanObj = (st.objectiveLabel || '').replace(/\s*\(\d+\s*\/\s*\d+[^)]*\)/g, '').trim();
      this.set('assaultBar', `
        <div class="abRow">
          <div class="abSide all">
            <div class="abLabel" style="color:#78e6ff">${allLabel}${st.playerFaction === 'alliance' ? ' *' : ''}</div>
            <div class="abTrack"><i style="width:${allPct.toFixed(1)}%;background:linear-gradient(90deg,#1a78d8,#68e8ff);box-shadow:0 0 8px #48d8ff"></i></div>
          </div>
          <div class="abMid">${st.mapName}</div>
          <div class="abSide emp">
            <div class="abLabel" style="color:#ff786e">${empLabel}${st.playerFaction === 'empire' ? ' *' : ''}</div>
            <div class="abTrack"><i style="width:${empPct.toFixed(1)}%;background:linear-gradient(90deg,#ff5644,#c81e28);box-shadow:0 0 8px #ff4848"></i></div>
          </div>
        </div>
        <div class="abObj">${cleanObj}</div>
      `, true);
      this.show('assaultRespawn', false);
    } else {
      this.show('assaultRespawn', false);
    }

    this.show('mapwrap', !inO66 && !inCampaign && !inAssault && !inNonnah && !inPodrace && !inSullust && !inCorellia && !inKile2 && !inRogue && !inScarif && !inJedi && !inCoruscant);
    if (this.el['mbMap']) this.el['mbMap'].style.display = (inO66 || inCampaign || inAssault || inNonnah || inPodrace || inSullust || inCorellia || inKile2 || inRogue || inScarif || inJedi || inCoruscant) ? 'none' : '';
    this.show('missionObj', inO66 || inCampaign || inNonnah || inPodrace || inSullust || inCorellia || inKile2 || inRogue || inScarif || inJedi || inCoruscant);
    if (inCoruscant && game.coruscantCity) {
      const cst = game.coruscantCity.getStatus();
      const gp = inp.usingGamepad;
      this.el['missionObj'].style.left = 'auto';
      this.el['missionObj'].style.right = 'max(10px,env(safe-area-inset-right))';
      this.el['missionObj'].style.transform = 'none';
      this.el['missionObj'].style.top = this.touchControls.shouldShow()
        ? 'max(40px,calc(env(safe-area-inset-top) + 36px))'
        : 'max(10px,env(safe-area-inset-top))';
      if (cst.modeKind === 'chase') {
        const warnHtml = cst.loseTimer > 1.0
          ? `<div style="margin-top:5px;padding:3px 7px;background:rgba(255,60,48,0.28);border:1px solid #ff5e4c;color:#ffd4c8;font-weight:800;text-align:center;letter-spacing:.10em">LOSING ZAM!</div>`
          : '';
        this.set(
          'missionObj',
          `<div class="mTag">EPISODE II / PURSUIT</div>` +
          `<div class="mTitle">${cst.chaseStageTitle}</div>` +
          `<div style="font-size:9.5px;margin-top:4px;color:#b8f5cc;font-weight:700">ZAM KORO-2 ENGINE INTEGRITY</div>` +
          `<div style="height:5px;background:rgba(255,255,255,0.12);margin:3px 0 6px;overflow:hidden">` +
          `<div style="height:100%;width:${cst.zamHullPct}%;background:linear-gradient(90deg,#38d868,#88ff9e)"></div></div>` +
          `<div class="mDetail">${cst.chaseDetail}</div>${warnHtml}`,
          true,
        );
        if (cst.zamScreenPos && cst.zamScreenPos.vis && !cst.completed && !cst.failed) {
          const sx = THREE.MathUtils.clamp(cst.zamScreenPos.x, 36, innerWidth - 36);
          const sy = THREE.MathUtils.clamp(cst.zamScreenPos.y, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', 'ZAM');
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.set(
          'missionObj',
          `<div class="mTag">CORUSCANT SKYLANES / FREE-ROAM</div>` +
          `<div class="mTitle">${cst.districtName}</div>` +
          `<div class="mDetail"><span style="color:#ffd868">Press ${gp ? 'Y' : 'G'} anytime to start Episode II Zam Wesell Chase</span></div>`,
          true,
        );
        this.show('waypoint', false);
      }
    } else if (inPodrace && game.podrace) {
      const pst = game.podrace.getStatus();
      const ord = pst.place === 1 ? '1ST' : pst.place === 2 ? '2ND' : pst.place === 3 ? '3RD' : '4TH';
      this.set('zoneName', `${pst.planetName} / ${pst.sectorName}`);
      if (this.touchControls.shouldShow()) {
        this.el['missionObj'].style.left = '50%';
        this.el['missionObj'].style.right = 'auto';
        this.el['missionObj'].style.transform = 'translateX(-50%)';
        this.el['missionObj'].style.top = 'max(6px,env(safe-area-inset-top))';
      } else {
        this.el['missionObj'].style.left = 'auto';
        this.el['missionObj'].style.right = 'max(10px,env(safe-area-inset-right))';
        this.el['missionObj'].style.transform = 'none';
        this.el['missionObj'].style.top = 'max(10px,env(safe-area-inset-top))';
      }
      const rowsHtml = pst.standings.map((r) => {
        const gapStr = r.destroyed
          ? '<span style="color:#ff5e48;font-weight:800">WRECKED</span>'
          : r.finished
            ? '<span style="color:#5ef59a;font-weight:800">FIN</span>'
            : '';
        const hpCol = r.hpPct > 55 ? '#5ef59a' : r.hpPct > 28 ? '#ffb848' : '#ff4e3c';
        const hpBar =
          `<span style="display:inline-block;width:36px;height:4px;background:rgba(255,255,255,0.14);vertical-align:middle;margin:0 4px">` +
          `<span style="display:block;height:100%;width:${r.hpPct}%;background:${hpCol}"></span></span>`;
        const wgt = r.isPlayer ? 'font-weight:800;color:#ffffff' : 'opacity:0.88';
        return `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:10.5px;${wgt}"><span style="color:${r.accent}">${r.name}</span><span style="display:flex;align-items:center">${hpBar}${gapStr}</span></div>`;
      }).join('');
      const cdHtml = pst.countdown > 0
        ? `<div style="margin-top:6px;padding:4px 8px;background:rgba(255,70,40,0.22);border:1px solid #ff6848;color:#ffd8a8;font-weight:800;text-align:center;letter-spacing:.14em">READY</div>`
        : pst.goFlashT > 0
          ? `<div style="margin-top:6px;padding:4px 8px;background:rgba(60,245,130,0.22);border:1px solid #58f59a;color:#9effc4;font-weight:800;text-align:center;letter-spacing:.18em">GO!</div>`
          : '';
      this.set(
        'missionObj',
        `<div class="mTag">${pst.circuitName.toUpperCase()} / ${pst.sectorName}</div>` +
        `<div class="mTitle"><span style="color:${pst.place === 1 ? '#5ef59a' : '#ffd868'}">${ord}</span></div>` +
        `<div style="height:5px;background:rgba(255,255,255,0.12);margin:6px 0 7px;overflow:hidden">` +
        `<div style="height:100%;width:${pst.progressPct.toFixed(1)}%;background:linear-gradient(90deg,#ff9c38,#ffe478)"></div></div>` +
        `<div class="mDetail" style="display:flex;flex-direction:column;gap:2px">${rowsHtml}</div>${cdHtml}`,
        true,
      );
      this.show('waypoint', false);
    } else if (inNonnah && game.nonnah) {
      const obj = game.nonnah.getObjective();
      this.set('zoneName', 'Chorax / The Search for the Nonnah');
      this.el['missionObj'].style.left = 'auto';
      this.el['missionObj'].style.right = 'max(10px,env(safe-area-inset-right))';
      this.el['missionObj'].style.transform = 'none';
      this.el['missionObj'].style.top = this.touchControls.shouldShow()
        ? 'max(40px,calc(env(safe-area-inset-top) + 36px))'
        : 'max(10px,env(safe-area-inset-top))';
      let nonnahBarHtml = '';
      if (obj.showHealthBar) {
        const pct = THREE.MathUtils.clamp(obj.nonnahHullPct, 0, 100);
        const crit = pct <= 35;
        const warn = pct <= 65 && !crit;
        const pulse = crit && Math.sin(game.time * 14) > 0;
        const barCol = crit
          ? (pulse ? 'linear-gradient(90deg,#ff2820,#ff7860)' : 'linear-gradient(90deg,#b81c18,#e83c30)')
          : warn
            ? 'linear-gradient(90deg,#e07c18,#ffc448)'
            : 'linear-gradient(90deg,#28b86e,#6ef5a8)';
        const lblCol = crit ? '#ff7c6e' : warn ? '#ffd070' : '#9ef5cb';
        nonnahBarHtml =
          `<div style="font-size:9px;margin-top:5px;letter-spacing:.12em;color:${lblCol};font-weight:800">NONNAH SHUTTLE INTEGRITY${crit ? ' - CRITICAL' : ''}</div>` +
          `<div style="height:6px;background:rgba(255,255,255,0.12);border:1px solid rgba(150,220,255,0.22);margin:3px 0 6px;overflow:hidden">` +
          `<div style="height:100%;width:${pct.toFixed(1)}%;background:${barCol};transition:width .18s ease-out"></div></div>`;
      }
      this.set(
        'missionObj',
        `<div class="mTag">ROGUE SQUADRON / CHORAX</div><div class="mTitle">${obj.title}</div>${nonnahBarHtml}<div class="mDetail">${obj.detail}</div>`,
        true,
      );
      if (!obj.completed && !obj.failed && obj.waypoint) {
        const wpProj = _hudProjV.copy(obj.waypoint).project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 34, innerWidth - 34);
          const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', obj.extractionActive ? 'HYPERSPACE' : '');
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.show('waypoint', false);
      }
    } else if (inSullust && game.sullust) {
      const obj = game.sullust.getObjective();
      this.set('zoneName', 'Sullust / Raid on Sullust');
      this.el['missionObj'].style.left = 'auto';
      this.el['missionObj'].style.right = 'max(10px,env(safe-area-inset-right))';
      this.el['missionObj'].style.transform = 'none';
      this.el['missionObj'].style.top = this.touchControls.shouldShow()
        ? 'max(40px,calc(env(safe-area-inset-top) + 36px))'
        : 'max(10px,env(safe-area-inset-top))';
      this.set(
        'missionObj',
        `<div class="mTag">ROGUE SQUADRON / SULLUST</div><div class="mTitle">${obj.title}</div><div class="mDetail">${obj.detail}</div>`,
        true,
      );
      if (!obj.completed && !obj.failed && obj.waypoint) {
        const wpProj = _hudProjV.copy(obj.waypoint).project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 34, innerWidth - 34);
          const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', '');
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.show('waypoint', false);
      }
    } else if (inCorellia && game.corellia) {
      const obj = game.corellia.getObjective();
      this.set('zoneName', 'Corellia / Defection at Corellia');
      this.el['missionObj'].style.left = 'auto';
      this.el['missionObj'].style.right = 'max(10px,env(safe-area-inset-right))';
      this.el['missionObj'].style.transform = 'none';
      this.el['missionObj'].style.top = this.touchControls.shouldShow()
        ? 'max(40px,calc(env(safe-area-inset-top) + 36px))'
        : 'max(10px,env(safe-area-inset-top))';
      let shuttleBarHtml = '';
      if (obj.showHealthBar) {
        const pct = THREE.MathUtils.clamp(obj.shuttleHullPct, 0, 100);
        const crit = pct <= 35;
        const warn = pct <= 65 && !crit;
        const pulse = crit && Math.sin(game.time * 14) > 0;
        const barCol = crit
          ? (pulse ? 'linear-gradient(90deg,#ff2820,#ff7860)' : 'linear-gradient(90deg,#b81c18,#e83c30)')
          : warn
            ? 'linear-gradient(90deg,#e07c18,#ffc448)'
            : 'linear-gradient(90deg,#28b86e,#6ef5a8)';
        const lblCol = crit ? '#ff7c6e' : warn ? '#ffd070' : '#9ef5cb';
        shuttleBarHtml =
          `<div style="font-size:9px;margin-top:5px;letter-spacing:.12em;color:${lblCol};font-weight:800">MADINE SHUTTLE INTEGRITY${crit ? ' - CRITICAL' : ''}</div>` +
          `<div style="height:6px;background:rgba(255,255,255,0.12);border:1px solid rgba(150,220,255,0.22);margin:3px 0 6px;overflow:hidden">` +
          `<div style="height:100%;width:${pct.toFixed(1)}%;background:${barCol};transition:width .18s ease-out"></div></div>`;
      }
      this.set(
        'missionObj',
        `<div class="mTag">ROGUE SQUADRON / CORELLIA</div><div class="mTitle">${obj.title}</div>${shuttleBarHtml}<div class="mDetail">${obj.detail}</div>`,
        true,
      );
      if (!obj.completed && !obj.failed && obj.waypoint) {
        const wpProj = _hudProjV.copy(obj.waypoint).project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 34, innerWidth - 34);
          const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', obj.extractionActive ? 'HYPERSPACE' : '');
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.show('waypoint', false);
      }
    } else if (inScarif && game.scarifBattle) {
      const obj = game.scarifBattle.getObjectiveState();
      this.set('zoneName', 'Scarif / Battle of Scarif');
      this.el['missionObj'].style.left = 'auto';
      this.el['missionObj'].style.right = 'max(10px,env(safe-area-inset-right))';
      this.el['missionObj'].style.transform = 'none';
      this.el['missionObj'].style.top = this.touchControls.shouldShow()
        ? 'max(40px,calc(env(safe-area-inset-top) + 36px))'
        : 'max(10px,env(safe-area-inset-top))';
      const showBar = obj.uploadActive || obj.act === 5;
      const barPct = Math.round(Math.max(0, Math.min(1, obj.progress)) * 100);
      const barHtml = showBar
        ? `<div class="mBar" style="margin-top:5px;height:6px;background:rgba(12,32,48,0.72);border:1px solid rgba(90,224,255,0.45)"><i style="display:block;height:100%;width:${barPct}%;background:linear-gradient(90deg,#1da8e0,#68f0ff)"></i></div>`
        : '';
      this.set(
        'missionObj',
        `<div class="mTag">ROGUE ONE / SCARIF</div><div class="mTitle">${obj.title}</div>${barHtml}<div class="mDetail">${obj.detail}</div>`,
        true,
      );
      if (!obj.completed && obj.waypoint && !game.scarifBattle.isCutsceneActive()) {
        const wpProj = _hudProjV.copy(obj.waypoint).project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 34, innerWidth - 34);
          const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', obj.uploadActive ? 'CITADEL' : '');
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.show('waypoint', false);
      }
    } else if (inRogue && game.rogue) {
      const obj = game.rogue.getObjective();
      this.set('zoneName', `${obj.planetName} / ${obj.missionTitle}`);
      this.el['missionObj'].style.left = 'auto';
      this.el['missionObj'].style.right = 'max(10px,env(safe-area-inset-right))';
      this.el['missionObj'].style.transform = 'none';
      this.el['missionObj'].style.top = this.touchControls.shouldShow()
        ? 'max(40px,calc(env(safe-area-inset-top) + 36px))'
        : 'max(10px,env(safe-area-inset-top))';
      this.set(
        'missionObj',
        `<div class="mTag">ROGUE SQUADRON / ${obj.planetName.toUpperCase()}</div><div class="mTitle">${obj.title}</div><div class="mDetail">${obj.detail}</div>`,
        true,
      );
      if (!obj.completed && !obj.failed && obj.waypoint) {
        const wpProj = _hudProjV.copy(obj.waypoint).project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 34, innerWidth - 34);
          const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', obj.extractionActive ? 'HYPERSPACE' : '');
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.show('waypoint', false);
      }
    } else if (inKile2 && game.kile2) {
      const obj = game.kile2.getObjective();
      this.set('zoneName', 'Kile II / Assault on Kile II');
      this.el['missionObj'].style.left = 'auto';
      this.el['missionObj'].style.right = 'max(10px,env(safe-area-inset-right))';
      this.el['missionObj'].style.transform = 'none';
      this.el['missionObj'].style.top = this.touchControls.shouldShow()
        ? 'max(40px,calc(env(safe-area-inset-top) + 36px))'
        : 'max(10px,env(safe-area-inset-top))';
      this.set(
        'missionObj',
        `<div class="mTag">ROGUE SQUADRON / KILE II</div><div class="mTitle">${obj.title}</div><div class="mDetail">${obj.detail}</div>`,
        true,
      );
      if (!obj.completed && !obj.failed && obj.waypoint) {
        const wpProj = _hudProjV.copy(obj.waypoint).project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 34, innerWidth - 34);
          const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', obj.extractionActive ? 'HYPERSPACE' : '');
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.show('waypoint', false);
      }
    } else if (inJedi && game.jediStarfighter) {
      const obj = game.jediStarfighter.getObjective();
      this.set('zoneName', 'Geonosis / Battle of Geonosis');
      this.el['missionObj'].style.left = 'auto';
      this.el['missionObj'].style.right = 'max(10px,env(safe-area-inset-right))';
      this.el['missionObj'].style.transform = 'none';
      this.el['missionObj'].style.top = this.touchControls.shouldShow()
        ? 'max(40px,calc(env(safe-area-inset-top) + 36px))'
        : 'max(10px,env(safe-area-inset-top))';
      this.set(
        'missionObj',
        `<div class="mTag">JEDI STARFIGHTER / GEONOSIS</div><div class="mTitle">${obj.title}</div><div class="mDetail">${obj.detail}</div>`,
        true,
      );
      if (!obj.completed && !obj.failed && obj.waypoint) {
        const wpProj = _hudProjV.copy(obj.waypoint).project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 34, innerWidth - 34);
          const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', '');
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.show('waypoint', false);
      }
    } else if (inCampaign && camp) {
      this.el['missionObj'].style.left = '';
      this.el['missionObj'].style.right = '';
      this.el['missionObj'].style.transform = 'none';
      this.el['missionObj'].style.top = '';
      const obj = camp.getObjective();
      const tyComp = camp.getTythonCompassStatus();
      if (tyComp) {
        const camFwd = _hudCamFwd.set(0, 0, -1).applyQuaternion(game.camera.quaternion);
        let deg: number;
        if (game.isInSphericalMode()) {
          const dom = resolveDominantSphericalBody(game.camera.position, game.activeSphericalBodies);
          if (dom) {
            const east = _hudShipRight;
            const north = _hudAim;
            surfaceBasis(dom.up, east, north);
            const tang = _hudRel.copy(camFwd).addScaledVector(dom.up, -camFwd.dot(dom.up));
            deg = (Math.round(((Math.atan2(tang.dot(east), tang.dot(north)) * 180) / Math.PI + 360) % 360) + 360) % 360;
          } else {
            deg = (Math.round(((Math.atan2(camFwd.x, -camFwd.z) * 180) / Math.PI + 360) % 360) + 360) % 360;
          }
        } else {
          deg = (Math.round(((Math.atan2(camFwd.x, -camFwd.z) * 180) / Math.PI + 360) % 360) + 360) % 360;
        }
        const card = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
        const distTxt =
          tyComp.nearestDist >= 1000
            ? `${(tyComp.nearestDist / 1000).toFixed(1)} KM`
            : `${tyComp.nearestDist}M`;
        this.set(
          'zoneName',
          `${tyComp.zoneLabel} | HDG ${String(deg).padStart(3, '0')} ${card} | ${tyComp.nearestPoi} ${distTxt} | ALT ${tyComp.altitude}M`,
        );
      } else {
        this.set(
          'zoneName',
          obj.completed
            ? 'Escape the Order / Act III Complete'
            : obj.act === 3
              ? 'Escape the Order / Act III - Tython'
              : `Escape the Order / Act ${obj.act}`,
        );
      }
      const progBar =
        obj.progressLabel && typeof obj.progressPct === 'number'
          ? `<div style="font-size:9.5px;margin-top:5px;color:#d8b8ff;font-weight:700">${obj.progressLabel} (${obj.progressPct}%)</div>` +
            `<div style="height:5px;background:rgba(255,255,255,0.14);margin:3px 0 4px;overflow:hidden">` +
            `<div style="height:100%;width:${obj.progressPct}%;background:linear-gradient(90deg,#8b46ff,#e8d4ff)"></div></div>`
          : '';
      this.set(
        'missionObj',
        `<div class="mTag">${obj.stageTag}</div><div class="mTitle">${obj.title}</div>${progBar}<div class="mDetail">${obj.detail}</div>`,
        true,
      );
      if (!obj.completed && !camp.isCutsceneActive() && obj.waypoint) {
        let occludedBySphere = false;
        let projTarget = obj.waypoint;
        if (game.isInSphericalMode()) {
          const dom = resolveDominantSphericalBody(game.camera.position, game.activeSphericalBodies);
          if (dom && dom.body.id === 'tython') {
            const camDir = _hudRel.subVectors(game.camera.position, dom.body.center).normalize();
            const wpDir = _hudAim.subVectors(obj.waypoint, dom.body.center).normalize();
            const horizonCos = Math.min(0.999, (dom.body.radius * 0.992) / Math.max(dom.body.radius, dom.dist));
            const wpCos = camDir.dot(wpDir);
            if (wpCos < horizonCos - 0.12) {
              occludedBySphere = true;
              // Project great-circle tangent direction toward the far-side waypoint cleanly along the upper screen rim!
              const tangDir = _hudShipRight.copy(wpDir).addScaledVector(camDir, -wpCos);
              if (tangDir.lengthSq() > 1e-6) tangDir.normalize();
              projTarget = _hudTmp.copy(game.camera.position).addScaledVector(tangDir, 220).addScaledVector(camDir, 45);
            }
          }
        }
        const wpProj = _hudProjV.copy(projTarget).project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 44, innerWidth - 44);
          const sy = occludedBySphere
            ? 54
            : THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          const baseLbl = obj.waypointLabel ?? '';
          this.set('wpDist', occludedBySphere ? `${baseLbl} | BEYOND HORIZON` : baseLbl);
        } else if (occludedBySphere) {
          const sx = THREE.MathUtils.clamp((-wpProj.x * 0.5 + 0.5) * innerWidth, 48, innerWidth - 48);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = '54px';
          const baseLbl = obj.waypointLabel ?? '';
          this.set('wpDist', `${baseLbl} | BEYOND HORIZON`);
        } else {
          this.show('waypoint', false);
        }
      } else {
        this.show('waypoint', false);
      }
    } else if (inO66 && o66) {
      this.el['missionObj'].style.left = '';
      this.el['missionObj'].style.right = '';
      this.el['missionObj'].style.transform = 'none';
      this.el['missionObj'].style.top = '';
      const obj = o66.getObjective();
      this.set('zoneName', obj.completed ? 'Order 66 / Complete' : 'Order 66');
      this.set('missionObj', `<div class="mTag">MISSION OBJECTIVE</div><div class="mTitle">${obj.title}</div><div class="mDetail">${obj.detail}</div>`, true);
      if (!obj.completed && obj.waypoint) {
        const wpProj = _hudProjV.copy(obj.waypoint).project(game.camera);
        if (wpProj.z < 1) {
          const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 34, innerWidth - 34);
          const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 44, innerHeight - 54);
          this.show('waypoint', true);
          this.el['waypoint'].style.left = `${sx}px`;
          this.el['waypoint'].style.top = `${sy}px`;
          this.set('wpDist', '');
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
      this.minimapAcc += dt;
      if (this.minimapAcc >= 0.05 || this.miniHover !== null) {
        this.minimapAcc = 0;
        this.drawMinimap(pos);
      }
      if (this.showBig) this.drawBig();
    }
  }

  private byIdCached(id: string): HTMLElement | null {
    const cached = this.domCache.get(id);
    if (cached) return cached;
    const found = document.getElementById(id);
    if (found) this.domCache.set(id, found);
    return found;
  }

  private updateRepublicCommandoHud(dt: number) {
    const rc = this.game.republicCommando;
    if (!rc) return;
    const st = rc.getHudState();

    // Hide standard HUD panels cleanly while curved Katarn helmet visor is active
    this.show('zone', false);
    this.show('vitals', false);
    this.show('mapwrap', false);
    this.show('missionObj', false);
    this.show('vehicle', false);
    this.show('vehicleP2', false);
    this.show('cross', false);
    this.show('lead', false);
    this.show('lockbox', false);
    this.show('prompt', false);
    this.show('stick', false);
    this.show('assaultBar', false);
    this.show('assaultRespawn', false);
    this.show('meltdownBanner', false);
    if (this.spaceDirty) {
      this.spaceCtx.clearRect(0, 0, this.spaceCanvas.width, this.spaceCanvas.height);
      this.spaceDirty = false;
    }

    this.vignetteT -= dt;
    this.el['vignette'].style.opacity = this.vignetteT > 0 ? String(Math.min(1, this.vignetteT * 3)) : '0';
    this.el['speedLines'].style.opacity = '0';

    this.touchControls.update();
    const touchVis = this.touchControls.shouldShow();
    this.el['hud'].classList.toggle('touch-on', touchVis);
    this.el['mobileBar'].style.display = touchVis ? 'flex' : 'none';
    if (this.el['mbMap']) this.el['mbMap'].style.display = 'none';

    const byId = (id: string) => this.byIdCached(id);
    const rcRoot = byId('rcVisorHud');
    if (rcRoot) {
      rcRoot.classList.toggle('rc-intro', st.phase === 'intro' || st.phase === 'finale');
      rcRoot.classList.toggle('rc-touch', touchVis);
    }

    // Compass heading + objective distance
    const deg = (Math.round((((-st.yaw + Math.PI) * 180) / Math.PI) % 360) + 360) % 360;
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const card = dirs[Math.round(deg / 45) % 8];
    const compEl = byId('rcCompass');
    if (compEl) {
      compEl.textContent = st.objectivePos
        ? `${card}  ${String(deg).padStart(3, '0')}   ${st.objectiveDist}M`
        : `${card}  ${String(deg).padStart(3, '0')}`;
    }

    const zEl = byId('rcZoneTag');
    const oEl = byId('rcObjTitle');
    const sEl = byId('rcObjSub');
    if (zEl) zEl.textContent = st.zoneName;
    if (oEl) oEl.textContent = st.objectiveTitle;
    if (sEl) sEl.textContent = st.objectiveDetail;

    // 3D objective waypoint marker on visor
    if (st.phase === 'combat' && st.objectivePos) {
      const wpProj = _hudProjV.copy(st.objectivePos).project(this.game.camera);
      if (wpProj.z < 1) {
        const sx = THREE.MathUtils.clamp((wpProj.x * 0.5 + 0.5) * innerWidth, 42, innerWidth - 42);
        const sy = THREE.MathUtils.clamp((-wpProj.y * 0.5 + 0.5) * innerHeight, 74, innerHeight - 74);
        this.show('waypoint', true);
        this.el['waypoint'].style.left = `${sx}px`;
        this.el['waypoint'].style.top = `${sy}px`;
        this.set('wpDist', `${st.objectiveDist}M`);
      } else {
        this.show('waypoint', false);
      }
    } else {
      this.show('waypoint', false);
    }

    // Shield & Vitality bars
    const shVal = byId('rcShieldVal');
    const shBar = byId('rcShieldBar');
    const hpVal = byId('rcHpVal');
    const hpBar = byId('rcHpBar');
    const ltTag = byId('rcLightTag');
    if (shVal) shVal.textContent = st.shieldRecharging ? `${st.shield} +` : `${st.shield}`;
    if (shBar) {
      shBar.style.width = `${Math.max(0, Math.min(100, (st.shield / Math.max(1, st.maxShield)) * 100))}%`;
      shBar.style.background = st.shield <= 20 ? '#ff6a52' : '#7ad8ff';
    }
    if (hpVal) hpVal.textContent = st.playerDbno ? 'CRITICAL' : `${st.hp}`;
    if (hpBar) {
      hpBar.style.width = `${Math.max(0, Math.min(100, (st.hp / Math.max(1, st.maxHp)) * 100))}%`;
      hpBar.style.background = st.hp <= 30 ? '#e0483e' : '#5fc486';
    }
    if (ltTag) {
      ltTag.textContent = st.flashlightOn ? 'LAMP ON' : 'LAMP OFF';
    }

    // Weapon & DC-17m Attachment Telemetry
    const wepEl = byId('rcWepName');
    const magEl = byId('rcAmmoMag');
    const resEl = byId('rcAmmoRes');
    const relBar = byId('rcReloadBar');
    if (wepEl) {
      wepEl.textContent =
        st.attachment === 'blaster'
          ? 'DC-17m'
          : st.attachment === 'sniper'
            ? 'DC-17m SNIPER'
            : 'DC-17m AA';
    }
    if (magEl) magEl.textContent = st.reloading ? 'RLD' : String(st.ammo).padStart(2, '0');
    if (resEl) resEl.textContent = st.infiniteReserve ? '/ INF' : `/ ${st.reserve}`;
    if (relBar) {
      const fillPct = st.reloading
        ? st.reloadFrac * 100
        : (st.ammo / Math.max(1, st.magSize)) * 100;
      relBar.style.width = `${Math.max(0, Math.min(100, fillPct))}%`;
      relBar.style.background = st.reloading ? '#ffd058' : st.attachment === 'anti_armor' ? '#ffa238' : '#8ee0ff';
    }
    byId('rcAtt1')?.classList.toggle('active', st.attachment === 'blaster');
    byId('rcAtt2')?.classList.toggle('active', st.attachment === 'sniper');
    byId('rcAtt3')?.classList.toggle('active', st.attachment === 'anti_armor');

    // Delta Squad Strip
    const sqEl = byId('rcSquadList');
    if (sqEl) {
      const sqHtml = st.squad
        .map(
          (m) => `
          <div class="rcMateCard ${m.state === 'DOWN' ? 'down' : ''}">
            <div class="rcMateTop">
              <span class="rcMateId"><i class="rcMatePip" style="background:${m.accent}"></i>${m.code} ${m.callsign}</span>
              <span class="rcMateState">${m.state}</span>
            </div>
            <div class="rcMateBar"><i style="width:${Math.max(0, Math.min(100, m.hp))}%;background:${m.state === 'DOWN' ? '#e05040' : '#88d8ff'}"></i></div>
          </div>`,
        )
        .join('');
      if (this.cache['rcSquadList'] !== sqHtml) {
        this.cache['rcSquadList'] = sqHtml;
        sqEl.innerHTML = sqHtml;
      }
    }
    const ordEl = byId('rcOrderRow');
    if (ordEl) {
      ordEl.textContent = st.squadOrder === 'form_up' ? 'FORM UP' : 'SEARCH & DESTROY';
    }

    // Dynamic FPS Crosshair & Sniper Scope
    const scopeEl = byId('rcSniperScope');
    const chEl = byId('rcCrosshair');
    if (scopeEl) scopeEl.style.display = st.sniperScope ? 'block' : 'none';
    if (chEl) {
      chEl.style.display = st.phase === 'combat' && !st.sniperScope && !st.playerDbno ? 'block' : 'none';
      const gap = Math.max(4, Math.round(st.spreadPx));
      const tEl = byId('rcChTop');
      const bEl = byId('rcChBot');
      const lEl = byId('rcChLeft');
      const rEl = byId('rcChRight');
      if (tEl) tEl.style.top = `${-gap - 7}px`;
      if (bEl) bEl.style.top = `${gap}px`;
      if (lEl) lEl.style.left = `${-gap - 7}px`;
      if (rEl) rEl.style.left = `${gap}px`;
    }

    // Hitmarker & Directional Damage Arc
    const hmEl = byId('rcHitMarker');
    if (hmEl) {
      hmEl.style.opacity = String(st.hitMarkerAlpha);
      hmEl.style.transform = st.hitMarkerCrit ? 'scale(1.22)' : 'scale(1.0)';
    }
    const dmgEl = byId('rcDmgArc');
    if (dmgEl) {
      dmgEl.style.opacity = String(st.damageDirAlpha);
      dmgEl.style.transform = `rotate(${((st.damageDirAngle * 180) / Math.PI).toFixed(1)}deg)`;
    }

    // Visor Plasma / Geonosian Ichor Splatter + Electric Blue Wiper Sweep
    const splEl = byId('rcSplatter');
    if (splEl) {
      splEl.style.opacity = String(st.splatterAlpha * 0.72);
      if (st.splatterAlpha > 0.01) {
        splEl.style.background =
          st.splatterColor === 'ichor'
            ? 'radial-gradient(circle at 28% 36%, rgba(92,255,88,0.58) 0%, rgba(44,170,42,0.28) 12%, transparent 24%), radial-gradient(circle at 72% 62%, rgba(110,255,90,0.52) 0%, rgba(36,152,38,0.22) 10%, transparent 22%), radial-gradient(circle at 58% 24%, rgba(86,245,78,0.44) 0%, transparent 14%)'
            : 'radial-gradient(circle at 34% 40%, rgba(255,148,58,0.42) 0%, rgba(30,22,18,0.48) 12%, transparent 24%), radial-gradient(circle at 66% 58%, rgba(255,120,42,0.36) 0%, rgba(24,18,16,0.45) 11%, transparent 22%)';
      }
    }
    const wipEl = byId('rcWiper');
    if (wipEl) {
      if (st.wiperFrac > 0 && st.wiperFrac < 1) {
        wipEl.style.display = 'block';
        wipEl.style.top = `${(st.wiperFrac * 100).toFixed(1)}%`;
      } else {
        wipEl.style.display = 'none';
      }
    }

    // Intro Visor Boot Calibration & Skip Hint
    const bootEl = byId('rcBootOverlay');
    const bootPctEl = byId('rcBootPct');
    if (bootEl) {
      const showBoot = st.phase === 'intro' && st.visorBootFrac > 0 && st.visorBootFrac < 0.99;
      bootEl.style.display = showBoot ? 'flex' : 'none';
      if (showBoot && bootPctEl) {
        bootPctEl.textContent = `REBOOTING OPTICS... ${Math.round(st.visorBootFrac * 100)}%`;
      }
    }
    const skipEl = byId('rcSkipHint');
    if (skipEl) {
      skipEl.style.display = st.introSkipHint ? 'block' : 'none';
    }

    // Delta Squad Radio Comms Strip
    const commBox = byId('rcCommsBox');
    const commSpk = byId('rcCommsSpk');
    const commLine = byId('rcCommsLine');
    if (commBox) {
      if (st.commsText) {
        commBox.style.display = 'block';
        commBox.style.borderLeftColor = st.commsAccent;
        if (commSpk) {
          commSpk.textContent = st.commsSpeaker;
          commSpk.style.color = st.commsAccent;
        }
        if (commLine) commLine.textContent = st.commsText;
      } else {
        commBox.style.display = 'none';
      }
    }

    // Context Interact / Breach / Revive Progress
    const intBox = byId('rcInteractBox');
    const intTxt = byId('rcInteractText');
    const intFill = byId('rcInteractFill');
    if (intBox) {
      if (st.interactPrompt) {
        intBox.style.display = 'block';
        if (intTxt) intTxt.textContent = st.interactPrompt;
        if (intFill) intFill.style.width = `${Math.round(st.interactFrac * 100)}%`;
      } else {
        intBox.style.display = 'none';
      }
    }

    // Cliffhanger Finale Blackout Card
    const clEl = byId('rcCliffhanger');
    if (clEl) {
      if (st.cliffhangerAlpha > 0.01) {
        clEl.style.display = 'flex';
        clEl.style.opacity = String(st.cliffhangerAlpha);
        const ct = byId('rcCliffTitle');
        const cs = byId('rcCliffSub');
        if (ct) ct.textContent = st.cliffhangerTitle;
        if (cs) cs.textContent = st.cliffhangerSub;
      } else {
        clEl.style.display = 'none';
      }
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
        const sh = this.game.activeShip ?? this.game.ship;
        const a1 = sh ? sh.abilities.slot1.title : 'Ability 1';
        const a2 = sh ? sh.abilities.slot2.title : 'Ability 2';
        return `LS throttle/roll | RS pitch/yaw | LT zoom | LB ${a1} | RB ${a2} | RT lasers | R3 camera | L3 hide UI`;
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
      const sh = this.game.activeShip ?? this.game.ship;
      const a1 = sh ? sh.abilities.slot1.title : 'Ability 1';
      const a2 = sh ? sh.abilities.slot2.title : 'Ability 2';
      return `Space lift off | Mouse steer | A/D roll | W/S throttle | RMB zoom | Shift ${a1} | E ${a2} | C camera | J hide UI`;
    }
    return 'LMB attack (3-hit dir combo) | RMB block+zoom | Wheel stance | Q/E Force | F/V cast | Ctrl Flash | J hide UI | Esc menu';
  }

  private carPanel() {
    const c = this.game.activeCar!;
    const spdPct = Math.min(100, Math.round((c.speed * 3.6 / 240) * 100));
    const rpmFrac = Math.min(1, c.rpm / 8600);
    const segs = 16;
    const lit = Math.round(rpmFrac * segs);
    let leds = '';
    for (let i = 0; i < segs; i++) {
      const col = i >= 13 ? '#ff3238' : i >= 10 ? '#ffd84f' : '#32e676';
      leds += `<span style="background:${i < lit ? col : 'rgba(255,255,255,.08)'}"></span>`;
    }
    this.set('vehicle', `<span class="gear">${c.gearLabel}</span><div style="font-size:10.5px;font-weight:700;letter-spacing:.08em">SPEED</div>
      <div class="bar"><i style="width:${spdPct}%;background:#66e8ff"></i></div>
      <div id="rpm">${leds}</div>
      <div style="font-size:9.5px;letter-spacing:.08em;color:#9ad8ff">${c.auto ? 'AUTO' : 'MANUAL'} | TC ${c.tc ? 'ON' : 'OFF'} | ABS ON</div>`, true);
  }

  private hoverPanel() {
    const hv = this.game.activeHover!;
    const spdPct = Math.min(100, Math.round((hv.speed * 3.6 / (hv.kind === 'podracer' ? 880 : 320)) * 100));
    const gp = this.game.input.usingGamepad;
    let podExtra = '';
    if (hv.kind === 'podracer') {
      const integ = Math.round(hv.integrity ?? 100);
      const onFire = !!hv.onFire;
      const repairing = !!hv.repairing;
      const destroyed = !!hv.destroyed;
      const overheatWarn = !destroyed && !repairing && (hv.heat >= 0.68 || onFire);
      const overheatCrit = !destroyed && !repairing && (hv.heat >= 0.84 || onFire);
      const flashOn = Math.sin(this.game.time * (overheatCrit ? 22 : 12)) > 0;
      const warnBanner = overheatCrit
        ? `<div style="margin:5px 0 3px;padding:3px 6px;background:${flashOn ? 'rgba(255,36,24,0.38)' : 'rgba(180,20,16,0.18)'};border:1px solid #ff4232;color:${flashOn ? '#fff2e8' : '#ff8a78'};font-size:10.5px;font-weight:800;letter-spacing:.10em;text-align:center">CRITICAL OVERHEAT - RELEASE BOOST!</div>`
        : overheatWarn
          ? `<div style="margin:5px 0 3px;padding:3px 6px;background:${flashOn ? 'rgba(255,158,32,0.32)' : 'rgba(180,96,14,0.14)'};border:1px solid #ffaa2c;color:${flashOn ? '#fff4d4' : '#ffc268'};font-size:10px;font-weight:800;letter-spacing:.10em;text-align:center">ENGINE OVERHEAT WARNING</div>`
          : '';
      const statusHtml = destroyed
        ? `<div style="font-size:12px;color:#ff4c4c;font-weight:700">ENGINES DESTROYED - RESPAWNING...</div>`
        : onFire
          ? `<div style="font-size:12px;color:#ff5530;font-weight:700">ENGINES ON FIRE! RELEASE BOOST OR HOLD ${gp ? 'B' : 'C'} TO REPAIR</div>`
          : repairing
            ? `<div style="font-size:12px;color:#5ff0ff;font-weight:700">REPAIRING ENGINES...</div>`
            : `<div style="font-size:10.5px;opacity:.8">Hold ${gp ? 'B' : 'C'} to repair</div>`;
      const heatBarCol = overheatCrit
        ? (flashOn ? '#ff2418' : '#ff7630')
        : overheatWarn
          ? (flashOn ? '#ff9e24' : '#ffd048')
          : '#ff80f0';
      const heatBorder = overheatWarn ? `border:1px solid ${overheatCrit ? '#ff3c28' : '#ffaa2c'};box-shadow:0 0 10px ${overheatCrit ? 'rgba(255,48,32,0.55)' : 'rgba(255,168,40,0.45)'}` : '';
      podExtra = `
        ${warnBanner}
        <div style="font-size:11px;margin-top:4px">ENGINE TEMP${overheatCrit ? ' <b style="color:#ff4438">CRITICAL</b>' : overheatWarn ? ' <b style="color:#ffbe42">WARNING</b>' : ''}</div>
        <div class="bar" style="${heatBorder}"><i style="width:${Math.round(hv.heat * 100)}%;background:${heatBarCol}"></i></div>
        <div style="font-size:11px">INTEGRITY</div>
        <div class="bar"><i style="width:${integ}%;background:${integ < 35 ? '#ff4040' : repairing ? '#5ff0ff' : '#5fe07a'}"></i></div>
        ${statusHtml}`;
    }
    this.set('vehicle', `<span class="gear" style="font-size:15px;color:${hv.kind === 'podracer' ? '#ff80ff' : '#5ff0ff'}">${hv.kind === 'podracer' ? 'POD' : 'BIKE'}</span>
      <div style="font-size:11px">SPEED</div><div class="bar"><i style="width:${spdPct}%;background:#7ceeff"></i></div>
      <div style="font-size:11px;margin-top:4px">BOOST${hv.boosting ? ' / ACTIVE' : ''}</div><div class="bar"><i style="width:${Math.round(hv.boost)}%;background:#5ff0ff"></i></div>
      ${podExtra}
      ${this.game.podrace?.active ? `<div style="font-size:11px;opacity:.78;margin-top:4px;color:#ffd88a">${this.game.podrace.getStatus().circuitName}</div>` : ''}`, true);
  }

  private podraceP2Panel() {
    const pst = this.game.podrace.getStatus();
    const p2 = pst.p2;
    if (!p2) return;
    const ord = p2.place === 1 ? '1ST' : p2.place === 2 ? '2ND' : p2.place === 3 ? '3RD' : '4TH';
    const spdPct = Math.min(100, Math.round((p2.speedKmh / 880) * 100));
    const p2Boosting = !!this.game.podrace.p2Pod?.boosting;
    const statusLine = p2.destroyed
      ? `<div style="font-size:11px;color:#ff4c4c;font-weight:700">WRECKED - RESPAWNING...</div>`
      : p2.onFire
        ? `<div style="font-size:11px;color:#ff5530;font-weight:700">ENGINES ON FIRE!</div>`
        : p2.repairing
          ? `<div style="font-size:11px;color:#5ff0ff;font-weight:700">REPAIRING ENGINES...</div>`
          : `<div style="font-size:10px;opacity:.82;color:#ffe29a">${p2.name}</div>`;
    const p2Warn = !p2.destroyed && !p2.repairing && (p2.heatPct >= 68 || p2.onFire);
    const p2Crit = !p2.destroyed && !p2.repairing && (p2.heatPct >= 84 || p2.onFire);
    const p2Flash = Math.sin(this.game.time * (p2Crit ? 22 : 12)) > 0;
    const p2HeatCol = p2Crit ? (p2Flash ? '#ff2418' : '#ff7630') : p2Warn ? (p2Flash ? '#ff9e24' : '#ffd048') : '#ff80f0';
    this.set(
      'vehicleP2',
      `<span class="gear">P2 ${ord}</span>` +
      `<div style="font-size:10.5px">SPEED</div>` +
      `<div class="bar"><i style="width:${spdPct}%;background:#7ceeff"></i></div>` +
      `<div style="font-size:10.5px;margin-top:4px">BOOST${p2Boosting ? ' / ACTIVE' : ''}</div>` +
      `<div class="bar"><i style="width:${Math.round(p2.boostPct)}%;background:#5ff0ff"></i></div>` +
      `<div style="font-size:10.5px">ENGINE TEMP${p2Crit ? ' <b style="color:#ff4438">CRITICAL</b>' : p2Warn ? ' <b style="color:#ffbe42">WARNING</b>' : ''}</div>` +
      `<div class="bar"><i style="width:${Math.round(p2.heatPct)}%;background:${p2HeatCol}"></i></div>` +
      `<div style="font-size:10.5px">INTEGRITY</div>` +
      `<div class="bar"><i style="width:${Math.round(p2.hullPct)}%;background:${p2.hullPct < 35 ? '#ff4040' : '#5fe07a'}"></i></div>` +
      statusLine,
      true,
    );
  }

  private coruscantPanel() {
    const cst = this.game.coruscantCity.getStatus();
    const gp = this.game.input.usingGamepad;
    const spdPct = Math.min(100, Math.round((cst.speedKmh / 650) * 100));
    this.set(
      'vehicle',
      `<div style="font-size:10.5px">SPEED</div>` +
      `<div class="bar"><i style="width:${spdPct}%;background:#7ceeff"></i></div>` +
      `<div style="font-size:10.5px;margin-top:5px">OVERDRIVE (${gp ? 'LB' : 'Shift'})${cst.boosting ? ' / ACTIVE' : ''}</div>` +
      `<div class="bar"><i style="width:${cst.boostPct}%;background:#5ce8ff"></i></div>` +
      `<div style="font-size:10.5px">REPULSOR SHIELD</div>` +
      `<div class="bar"><i style="width:${cst.shieldPct}%;background:${cst.shieldPct < 30 ? '#ff4840' : '#5ef29a'}"></i></div>` +
      `<div style="font-size:9.5px;opacity:.82;color:#bfe8ff">${gp ? 'RB' : 'LMB'} Blasters | ${gp ? 'R3' : 'C'} Cam</div>`,
      true,
    );
  }

  private project(
    v: THREE.Vector3,
    cam: THREE.Camera = this.game.camera,
    vy0 = 0,
    vh = innerHeight,
  ): { x: number; y: number; vis: boolean } {
    const p = _hudProjV.copy(v).project(cam);
    return {
      x: (p.x * 0.5 + 0.5) * innerWidth,
      y: vy0 + (-p.y * 0.5 + 0.5) * vh,
      vis: p.z < 1 && p.z > -1,
    };
  }

  private shipReticle(on: boolean) {
    // Center curved arcs + bore sight + lead diamond + lock bracket are rendered on #spaceHud canvas
    this.show('cross', false);
    this.show('lead', false);
    this.show('lockbox', false);
    this.drawSpaceTactical(on);
  }

  /** Crisp tactical target brackets & off-screen directional chevrons for starfighters in space & sky! */
  private drawSpaceTactical(on: boolean) {
    const ctx = this.spaceCtx;
    const w = this.spaceCanvas.width, h = this.spaceCanvas.height;
    if (!on || this.game.hyperspace?.isInTunnel()) {
      if (this.game.coruscantCity?.active && this.notices.length > 0 && !this.game.hyperspace?.isInTunnel()) {
        const now = this.game.time;
        const activeNotices = this.notices.filter((n) => n.until > now && !n.p2);
        if (activeNotices.length > 0) {
          ctx.clearRect(0, 0, w, h);
          this.spaceDirty = true;
          const fs = Math.max(12, Math.min(16, Math.round(Math.min(w, h) * 0.022)));
          let y = Math.round(h * 0.24);
          ctx.save();
          ctx.font = `800 ${fs}px "Segoe UI", system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (const n of activeNotices) {
            const left = n.until - now;
            const alpha = Math.min(1, left / 0.35);
            const tw = ctx.measureText(n.text).width;
            const padX = 14;
            const boxH = fs + 12;
            ctx.globalAlpha = alpha * 0.72;
            ctx.fillStyle = 'rgba(6,12,24,0.88)';
            ctx.fillRect(w * 0.5 - tw * 0.5 - padX, y - boxH * 0.5, tw + padX * 2, boxH);
            ctx.globalAlpha = alpha;
            ctx.strokeStyle = n.color;
            ctx.lineWidth = 1.4;
            ctx.strokeRect(w * 0.5 - tw * 0.5 - padX, y - boxH * 0.5, tw + padX * 2, boxH);
            ctx.fillStyle = n.color;
            ctx.fillText(n.text, w * 0.5, y);
            y += boxH + 8;
          }
          ctx.restore();
          return;
        }
      }
      if (this.spaceDirty) { ctx.clearRect(0, 0, w, h); this.spaceDirty = false; }
      return;
    }
    ctx.clearRect(0, 0, w, h);
    this.spaceDirty = true;

    const splitAssault = !!(this.game.assault?.active && this.game.assault.splitscreenMode !== 'off');
    if (splitAssault) {
      const halfH = Math.floor(h * 0.5);
      if (this.game.ship && this.game.ship.state !== 'destroyed') {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, w, halfH);
        ctx.clip();
        this.drawSpaceTacticalViewport(ctx, w, 0, halfH, this.game.camera, this.game.ship, false);
        ctx.restore();
      }
      const p2 = this.game.assault.p2Ship;
      if (p2 && p2.state !== 'destroyed') {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, halfH, w, h - halfH);
        ctx.clip();
        this.drawSpaceTacticalViewport(ctx, w, halfH, h - halfH, this.game.camera2, p2, true);
        ctx.restore();
      } else if (this.game.assault.getStatus().p2) {
        const p2St = this.game.assault.getStatus().p2!;
        ctx.save();
        ctx.font = '800 13px "Segoe UI", Consolas, monospace';
        ctx.fillStyle = '#ffd080';
        ctx.textAlign = 'center';
        ctx.fillText(
          p2St.respawnTimer > 0 ? 'PLAYER 2 RESPAWNING...' : 'PLAYER 2 DOWN',
          w * 0.5,
          halfH + (h - halfH) * 0.5,
        );
        ctx.restore();
      }
      return;
    }

    this.drawSpaceTacticalViewport(ctx, w, 0, h, this.game.camera, this.game.ship, false);
  }

  private drawSpaceTacticalViewport(
    ctx: CanvasRenderingContext2D,
    w: number,
    vy0: number,
    vh: number,
    cam: THREE.Camera,
    ship: Game['ship'],
    isPlayer2: boolean,
  ) {
    const camPos = cam.position;
    const lockedTarget = ship.lock.target;
    const inAssault = !!this.game.assault?.active;
    const inNonnah = !!this.game.nonnah?.active;
    const inSullust = !!this.game.sullust?.active;
    const inCorellia = !!this.game.corellia?.active;
    const inKile2 = !!this.game.kile2?.active;
    const inRogue = !!this.game.rogue?.active;
    const inScarif = !!this.game.scarifBattle?.active;
    const inJedi = !!this.game.jediStarfighter?.active;
    const inSpace = !inAssault && !inNonnah && !inSullust && !inCorellia && !inKile2 && !inRogue && !inScarif && !inJedi && !!this.game.space?.inSpace;
    const myFaction = inAssault
      ? (isPlayer2 ? this.game.assault.p2Faction : this.game.assault.playerFaction)
      : 'alliance';
    // In Starship Assault, Rebels & Galactic Republic ('alliance') are always Blue and Empire & Separatists ('empire') are always Red
    const enemyIsBlue = inAssault && myFaction === 'empire';
    const allyIsRed = enemyIsBlue;

    type Contact = { pos: THREE.Vector3; team: 'enemy' | 'ally' | 'capital'; name: string; dist: number };
    const contacts: Contact[] = [];
    if (inAssault && this.game.assault) {
      const flipTeams = isPlayer2 && this.game.assault.p2Faction !== this.game.assault.playerFaction;
      for (const c of this.game.assault.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 2200) {
          const team: Contact['team'] = flipTeams
            ? (c.team === 'enemy' ? 'ally' : c.team === 'ally' ? 'enemy' : 'capital')
            : c.team;
          contacts.push({ ...c, team, dist: d });
        }
      }
      if (this.game.assault.splitscreenMode === 'versus') {
        const opp = isPlayer2 ? this.game.activeShip : this.game.assault.p2Ship;
        if (opp && opp.state === 'flying' && !opp.isRadarHidden) {
          contacts.push({
            pos: opp.pos,
            team: 'enemy',
            name: isPlayer2 ? 'PLAYER 1' : 'PLAYER 2',
            dist: opp.pos.distanceTo(camPos),
          });
        }
      } else if (this.game.assault.splitscreenMode === 'coop') {
        const mate = isPlayer2 ? this.game.activeShip : this.game.assault.p2Ship;
        if (mate && mate.state === 'flying') {
          contacts.push({
            pos: mate.pos,
            team: 'ally',
            name: isPlayer2 ? 'P1 WINGMAN' : 'P2 WINGMAN',
            dist: mate.pos.distanceTo(camPos),
          });
        }
      }
    } else if (inNonnah && this.game.nonnah) {
      for (const c of this.game.nonnah.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 1800) contacts.push({ ...c, dist: d });
      }
    } else if (inSullust && this.game.sullust) {
      for (const c of this.game.sullust.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 2200) contacts.push({ ...c, dist: d });
      }
    } else if (inCorellia && this.game.corellia) {
      for (const c of this.game.corellia.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 2200) contacts.push({ ...c, dist: d });
      }
    } else if (inKile2 && this.game.kile2) {
      for (const c of this.game.kile2.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 2200) contacts.push({ ...c, dist: d });
      }
    } else if (inRogue && this.game.rogue) {
      for (const c of this.game.rogue.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 2600) contacts.push({ ...c, dist: d });
      }
    } else if (inScarif && this.game.scarifBattle) {
      for (const c of this.game.scarifBattle.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 2800) contacts.push({ ...c, dist: d });
      }
    } else if (inJedi && this.game.jediStarfighter) {
      for (const c of this.game.jediStarfighter.getRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 2200) contacts.push({ ...c, dist: d });
      }
    } else if (this.game.campaign?.isTythonFreeFlight()) {
      for (const c of this.game.campaign.getTythonRadarContacts()) {
        const d = c.pos.distanceTo(camPos);
        if (d < 4200) contacts.push({ ...c, dist: d });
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

    const tmp = _hudTmp;
    const camFwd = _hudCamFwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
    const isSplitHalf = vh < this.spaceCanvas.height * 0.75;
    const compact = w < 960 || vh < 340 || this.touchControls.shouldShow();
    const maxLabeled = compact ? 4 : 8;
    const maxArrows = compact ? 3 : 4;
    let labeledEnemies = 0;
    let edgeArrows = 0;
    const cyMid = vy0 + vh * 0.5;

    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i];
      tmp.copy(c.pos).project(cam);
      const inFront = camFwd.dot(_hudRel.copy(c.pos).sub(camPos)) > 0;
      const sx = (tmp.x * 0.5 + 0.5) * w;
      const sy = vy0 + (-tmp.y * 0.5 + 0.5) * vh;
      const onScreen = inFront && sx >= 24 && sx <= w - 24 && sy >= vy0 + 18 && sy <= vy0 + vh - 18;

      if (onScreen) {
        if (c.team === 'enemy') {
          const isLocked = !!(lockedTarget && lockedTarget.pos.distanceToSquared(c.pos) < 4);
          const sz = (isLocked ? 14 : c.dist < 420 ? 11 : 8) * (compact ? 0.68 : 1);
          ctx.strokeStyle = isLocked ? '#ff9640' : enemyIsBlue ? '#48d4ff' : '#ff4848';
          ctx.lineWidth = (isLocked ? 2.2 : 1.6) * (compact ? 0.78 : 1);
          // Crisp corner bracket box around enemy fighter!
          const b = sz * 0.45;
          ctx.beginPath();
          ctx.moveTo(sx - sz, sy - sz + b); ctx.lineTo(sx - sz, sy - sz); ctx.lineTo(sx - sz + b, sy - sz);
          ctx.moveTo(sx + sz - b, sy - sz); ctx.lineTo(sx + sz, sy - sz); ctx.lineTo(sx + sz, sy - sz + b);
          ctx.moveTo(sx - sz, sy + sz - b); ctx.lineTo(sx - sz, sy + sz); ctx.lineTo(sx - sz + b, sy + sz);
          ctx.moveTo(sx + sz - b, sy + sz); ctx.lineTo(sx + sz, sy + sz); ctx.lineTo(sx + sz, sy + sz - b);
          ctx.stroke();

          if ((c.name === 'PLAYER 1' || c.name === 'PLAYER 2') && labeledEnemies < maxLabeled) {
            labeledEnemies++;
            ctx.fillStyle = isLocked ? '#ffd080' : enemyIsBlue ? 'rgba(156,232,255,0.94)' : 'rgba(255,150,150,0.92)';
            ctx.font = compact ? 'bold 8px Segoe UI, system-ui, sans-serif' : 'bold 10px Segoe UI, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(c.name, sx, sy + sz + (compact ? 9 : 11));
          }
        } else if (c.team === 'ally') {
          const as = compact ? 0.68 : 1;
          ctx.strokeStyle = allyIsRed ? 'rgba(255, 92, 84, 0.54)' : 'rgba(78, 220, 255, 0.50)';
          ctx.lineWidth = compact ? 0.95 : 1.2;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 6 * as); ctx.lineTo(sx + 5.5 * as, sy + 4.5 * as); ctx.lineTo(sx - 5.5 * as, sy + 4.5 * as); ctx.closePath();
          ctx.stroke();
        } else {
          // Hostile Capital Ship / Frigate / Ground Objective diamond marker (clean graphical diamond, zero distance numbers)
          const ds = compact ? 6.5 : 9;
          ctx.strokeStyle = inAssault
            ? (enemyIsBlue ? 'rgba(86, 224, 255, 0.90)' : 'rgba(255, 92, 78, 0.88)')
            : 'rgba(255, 198, 72, 0.85)';
          ctx.lineWidth = compact ? 1.15 : 1.5;
          ctx.beginPath();
          ctx.moveTo(sx, sy - ds); ctx.lineTo(sx + ds, sy); ctx.lineTo(sx, sy + ds); ctx.lineTo(sx - ds, sy); ctx.closePath();
          ctx.stroke();
        }
      } else if (c.team === 'enemy' && edgeArrows < maxArrows) {
        // Off-screen directional chevron arrow pointing to nearest enemy fighters!
        edgeArrows++;
        let dx = sx - w * 0.5;
        let dy = sy - cyMid;
        if (!inFront) { dx = -dx; dy = -dy; }
        const ang = Math.atan2(dy, dx);
        const padX = w * 0.5 - (compact ? 18 : 32);
        const padY = vh * 0.5 - (compact ? 16 : 28);
        const cosA = Math.cos(ang), sinA = Math.sin(ang);
        const scale = Math.min(Math.abs(padX / (cosA || 1e-4)), Math.abs(padY / (sinA || 1e-4)));
        const ex = w * 0.5 + cosA * scale;
        const ey = cyMid + sinA * scale;

        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(ang);
        if (compact) ctx.scale(0.7, 0.7);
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

    this.drawBattlefrontAssaultHUD(ctx, w, vy0, vh, contacts, cam, ship, isPlayer2, isSplitHalf);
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
    vy0: number,
    vh: number,
    contacts: { pos: THREE.Vector3; team: 'enemy' | 'ally' | 'capital'; name: string; dist: number }[],
    cam: THREE.Camera = this.game.camera,
    s: Game['ship'] = this.game.ship,
    isPlayer2 = false,
    isSplitHalf = false,
  ) {
    const assault = this.game.assault;
    const inAssault = !!assault?.active;
    const inNonnah = !!this.game.nonnah?.active;
    const inSullust = !!this.game.sullust?.active;
    const inCorellia = !!this.game.corellia?.active;
    const inKile2 = !!this.game.kile2?.active;
    const inRogue = !!this.game.rogue?.active;
    const inScarif = !!this.game.scarifBattle?.active;
    const inJedi = !!this.game.jediStarfighter?.active;
    const t = this.game.time;
    const touchOn = this.touchControls.shouldShow();
    const compact = w < 960 || vh < 340 || touchOn;

    const shFrac = THREE.MathUtils.clamp(s.shields / Math.max(1, s.spec.maxShields), 0, 1);
    const hullFrac = THREE.MathUtils.clamp(s.hull / Math.max(1, s.spec.maxHull), 0, 1);
    const spdFrac = THREE.MathUtils.clamp(s.speed / Math.max(1, s.spec.boostSpeed), 0, 1);
    const heatFrac = THREE.MathUtils.clamp(s.heat, 0, 1);
    const hullColor =
      hullFrac > 0.5
        ? '#38ec78'
        : hullFrac > 0.25
          ? '#ffba38'
          : Math.sin(t * 14) > 0
            ? '#ff3c38'
            : '#ff8a60';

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
    if ((!compact || isSplitHalf) && (inAssault || inNonnah || inSullust || inCorellia || inKile2 || inRogue || inScarif || inJedi)) {
      const rx = isSplitHalf ? 64 : 80;
      const ry = vy0 + (isSplitHalf ? 62 : 82);
      const R = isSplitHalf ? 42 : 58;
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
      const shipRight = _hudShipRight.set(-1, 0, 0).applyQuaternion(s.q);
      const shipUp = s.up;
      const radarRange = (inNonnah || inSullust || inCorellia || inKile2 || inRogue || inScarif || inJedi)
        ? 1450
        : assault.mapId === 'endor_executor'
          ? 3800
          : assault.mapId === 'lucrehulk_dock' || assault.mapId === 'naboo'
            ? 2400
            : assault.mapId === 'coruscant'
              ? 1650
              : 1050;
      const rel = _hudRel;

      const radarEnemyBlue = !inNonnah && !inSullust && !inCorellia && !inKile2 && !inRogue && !inScarif && !inJedi && (isPlayer2 ? assault.p2Faction : assault.playerFaction) === 'empire';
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
          ctx.fillStyle = (inNonnah || inSullust || inCorellia || inKile2 || inRogue || inScarif || inJedi) ? '#ffd84f' : (radarEnemyBlue ? '#58e0ff' : '#ff5c4e');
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

      // Subtle ship label tucked directly below the radar circle (shadowed cleanly without expensive blur filter)
      ctx.font = '700 9.5px "Segoe UI", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(2, 10, 24, 0.85)';
      ctx.fillText(s.name.toUpperCase(), rx + 1, ry + R + 16);
      ctx.fillStyle = '#c8f2ff';
      ctx.fillText(s.name.toUpperCase(), rx, ry + R + 15);
      ctx.restore();
    }

    // ------------------------------------------------------------------
    // 2. CENTER CLASSIC BF2 CURVED COCKPIT ARCS & BORE RETICLE
    // ------------------------------------------------------------------
    const aim = this.project(_hudAim.copy(s.pos).addScaledVector(s.forward, 250), cam, vy0, vh);
    const ax = aim.vis ? THREE.MathUtils.clamp(aim.x, w * 0.2, w * 0.8) : w * 0.5;
    const ay = aim.vis ? THREE.MathUtils.clamp(aim.y, vy0 + vh * 0.2, vy0 + vh * 0.8) : vy0 + vh * 0.5;
    const arcR = isSplitHalf ? Math.min(72, vh * 0.21) : compact ? Math.min(48, vh * 0.13) : Math.min(126, vh * 0.19);
    const arcGap = compact && !isSplitHalf ? 5.5 : 8.5;
    const arcW1 = compact && !isSplitHalf ? 2.4 : 4.0;
    const arcW2 = compact && !isSplitHalf ? 2.0 : 3.4;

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

    // Battlefront II Triple Starfighter Special Ability Tiles + Fire-Link pill at bottom center
    if (!touchOn || isSplitHalf) {
      const gp = this.game.input.usingGamepad;
      const ab1 = s.getAbilityStatus(1);
      const ab2 = s.getAbilityStatus(2);
      const ab3 = s.getAbilityStatus(3);
      const tw = compact && !isSplitHalf ? 72 : 94;
      const th = compact && !isSplitHalf ? 25 : 30;
      const drawAbilityTile = (
        ab: ReturnType<typeof s.getAbilityStatus>,
        keyLbl: string,
        tx: number,
        ty: number,
        hasLock: boolean,
      ) => {
        const x0 = tx - tw * 0.5;
        const y0 = ty;
        ctx.save();
        ctx.fillStyle = ab.active
          ? 'rgba(18, 56, 86, 0.84)'
          : ab.ready
            ? 'rgba(6, 20, 42, 0.72)'
            : 'rgba(5, 13, 26, 0.56)';
        ctx.strokeStyle = ab.active
          ? '#ffffff'
          : ab.ready
            ? ab.accent
            : 'rgba(110, 185, 225, 0.30)';
        ctx.lineWidth = ab.active ? 1.7 : 1.15;
        ctx.beginPath();
        ctx.moveTo(x0 + 6, y0);
        ctx.lineTo(x0 + tw, y0);
        ctx.lineTo(x0 + tw, y0 + th - 6);
        ctx.lineTo(x0 + tw - 6, y0 + th);
        ctx.lineTo(x0, y0 + th);
        ctx.lineTo(x0, y0 + 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Key prompt pill on left
        ctx.fillStyle = ab.active ? '#ffffff' : 'rgba(112, 218, 255, 0.18)';
        ctx.fillRect(x0 + 4, y0 + 5, 28, 13);
        ctx.font = '800 8px "Segoe UI", Consolas, monospace';
        ctx.fillStyle = ab.active ? '#061528' : '#bceeff';
        ctx.textAlign = 'center';
        ctx.fillText(keyLbl, x0 + 18, y0 + 14.3);

        // Vector ability symbol in center
        const symColor = ab.active ? '#ffffff' : ab.ready ? ab.accent : 'rgba(170, 212, 240, 0.52)';
        drawCanvasAbilitySymbol(ctx, ab.id, x0 + tw * 0.62, y0 + 11.5, 7.2, symColor);

        if (hasLock && ab.cooldownSec <= 0) {
          // Compact vector target-lock diamond pip
          const lx = x0 + tw - 11;
          const ly = y0 + 11.5;
          ctx.strokeStyle = '#ff8658';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(lx, ly - 4.4);
          ctx.lineTo(lx + 4.4, ly);
          ctx.lineTo(lx, ly + 4.4);
          ctx.lineTo(lx - 4.4, ly);
          ctx.closePath();
          ctx.stroke();
        }

        // Progress / charge / active duration bar along bottom edge
        const barW = tw - 10;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.fillRect(x0 + 5, y0 + th - 6, barW, 3.2);
        ctx.fillStyle = ab.active ? '#ffffff' : ab.ready ? ab.accent : 'rgba(130, 206, 245, 0.55)';
        ctx.fillRect(x0 + 5, y0 + th - 6, barW * THREE.MathUtils.clamp(ab.fillFrac, 0, 1), 3.2);
        ctx.restore();
      };

      const bottomMargin = isSplitHalf ? 12 : 18;
      const tileY = vy0 + vh - th - bottomMargin;
      const centerX = w * 0.5;
      const stride = tw + 8;
      const k1Lbl = isPlayer2 ? 'P2-1' : gp ? 'LB' : 'SHF';
      const k2Lbl = isPlayer2 ? 'P2-2' : gp ? 'RB' : 'E';
      const k3Lbl = isPlayer2 ? 'P2-3' : gp ? 'L+R' : 'R';
      const targetLockedReady = !!(s.usesTargetLock && s.lock.target && s.lock.target.alive && s.lock.t >= 1);
      drawAbilityTile(ab1, k1Lbl, centerX - stride, tileY, false);
      drawAbilityTile(ab2, k2Lbl, centerX, tileY, targetLockedReady && ab2.ready && !ab3.active);
      drawAbilityTile(ab3, k3Lbl, centerX + stride, tileY, targetLockedReady && ab3.ready && ab3.id === 'force_lightning');

      if (!isPlayer2 && s.barrelCount >= 2) {
        const linkLbl = s.getFireLinkLabel();
        const linkKey = gp ? 'L3' : 'U';
        const pillText = s.isAbilityActive('ion_cannon') ? `ION | ${linkLbl}` : `${linkKey} LINK ${linkLbl}`;
        ctx.save();
        ctx.font = '800 8.5px "Segoe UI", Consolas, monospace';
        const pw = Math.max(58, ctx.measureText(pillText).width + 14);
        const py = tileY - 17;
        ctx.fillStyle = s.isAbilityActive('ion_cannon') ? 'rgba(20, 72, 108, 0.85)' : 'rgba(6, 18, 36, 0.72)';
        ctx.strokeStyle = s.isAbilityActive('ion_cannon') ? '#42dcff' : 'rgba(116, 224, 255, 0.36)';
        ctx.lineWidth = 1;
        ctx.fillRect(centerX - pw * 0.5, py, pw, 13);
        ctx.strokeRect(centerX - pw * 0.5, py, pw, 13);
        ctx.fillStyle = s.isAbilityActive('ion_cannon') ? '#9ef4ff' : s.fireLinkMode > 1 ? '#ffd864' : '#a8e8ff';
        ctx.textAlign = 'center';
        ctx.fillText(pillText, centerX, py + 9.2);
        ctx.restore();
      }
    }

    // Classic Battlefront II / Rogue Squadron Central Bore Sight + Sticky Lead Diamond + Missile Lock Box
    const lead = s.getLeadPoint(560 + s.speed);
    const lp = lead ? this.project(lead.point, cam, vy0, vh) : null;
    const isTouchHud = this.touchControls.shouldShow();
    const onTarget = !!(
      lp &&
      lp.vis &&
      (isTouchHud
        ? lead !== null && lead.angle < 0.175
        : Math.hypot(lp.x - ax, lp.y - ay) < (compact ? 18 : 26))
    );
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

    // Open-Galaxy G2 Crosshair Hit-Confirm flash around bore sight
    if (this.hitConfirmT > 0 && !isPlayer2) {
      const k = THREE.MathUtils.clamp(this.hitConfirmT / (this.hitConfirmKill ? 0.24 : 0.14), 0, 1);
      ctx.save();
      ctx.globalAlpha = Math.min(1, k * 1.15);
      if (this.hitConfirmImg) {
        const hs = (this.hitConfirmKill ? 42 : 30) * (compact ? 0.72 : 1) * (1.15 - k * 0.15);
        ctx.drawImage(this.hitConfirmImg, ax - hs * 0.5, ay - hs * 0.5, hs, hs);
      }
      ctx.strokeStyle = this.hitConfirmColor;
      ctx.lineWidth = (this.hitConfirmKill ? 2.6 : 1.9) * (compact ? 0.75 : 1);
      const rIn = (compact ? 7 : 11) + (1 - k) * 4;
      const rOut = rIn + (this.hitConfirmKill ? 10 : 6.5);
      ctx.beginPath();
      ctx.moveTo(ax - rOut, ay - rOut); ctx.lineTo(ax - rIn, ay - rIn);
      ctx.moveTo(ax + rOut, ay - rOut); ctx.lineTo(ax + rIn, ay - rIn);
      ctx.moveTo(ax - rOut, ay + rOut); ctx.lineTo(ax - rIn, ay + rIn);
      ctx.moveTo(ax + rOut, ay + rOut); ctx.lineTo(ax + rIn, ay + rIn);
      ctx.stroke();
      ctx.restore();
    }

    // Lead indicator diamond + subtle tether line from the sticky locked/engaged target
    if (lp && lp.vis) {
      const tetherTarget = lead?.target && lead.target.alive ? lead.target : s.lock.target;
      if (tetherTarget && tetherTarget.alive) {
        const tp = this.project(tetherTarget.pos, cam, vy0, vh);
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
      const lb = this.project(s.lock.target.pos, cam, vy0, vh);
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

    this.drawCombatAlerts(ctx, w, vy0, vh, ax, ay, arcR, cam, s, isPlayer2, compact);
  }

  /** Incoming missile / buzz droid warnings, tow-cable progress and short combat notices, stacked above the reticle. */
  private drawCombatAlerts(
    ctx: CanvasRenderingContext2D,
    w: number,
    vy0: number,
    vh: number,
    ax: number,
    ay: number,
    arcR: number,
    cam: THREE.Camera,
    s: Game['ship'],
    isPlayer2: boolean,
    compact: boolean,
  ) {
    const now = this.game.time;
    const assault = this.game.assault;
    const inAssault = !!assault?.active;
    const fs = compact ? 11 : 16;
    let y = vy0 + Math.max(compact ? 52 : 84, vh * 0.17);

    const banner = (text: string, color: string, alpha: number, frac: number | null, size = fs) => {
      ctx.save();
      let px = size;
      ctx.font = `800 ${px}px "Segoe UI", system-ui, sans-serif`;
      let tw = ctx.measureText(text).width;
      const maxW = w * 0.86;
      if (tw > maxW) {
        px = Math.max(8, px * (maxW / tw));
        ctx.font = `800 ${px}px "Segoe UI", system-ui, sans-serif`;
        tw = ctx.measureText(text).width;
      }
      const bw = tw + px * 2.2;
      const bh = px * 1.75 + (frac !== null ? px * 0.42 : 0);
      const x0 = w * 0.5 - bw * 0.5;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(6, 14, 28, 0.72)';
      ctx.beginPath();
      ctx.moveTo(x0 + 8, y);
      ctx.lineTo(x0 + bw, y);
      ctx.lineTo(x0 + bw, y + bh - 8);
      ctx.lineTo(x0 + bw - 8, y + bh);
      ctx.lineTo(x0, y + bh);
      ctx.lineTo(x0, y + 8);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = compact ? 1.1 : 1.6;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, w * 0.5, y + px * 0.92);
      if (frac !== null) {
        const barW = bw - px * 1.4;
        const by = y + bh - px * 0.5;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.fillRect(x0 + px * 0.7, by, barW, px * 0.22);
        ctx.fillStyle = color;
        ctx.fillRect(x0 + px * 0.7, by, barW * THREE.MathUtils.clamp(frac, 0, 1), px * 0.22);
      }
      ctx.restore();
      y += bh + (compact ? 4 : 7);
    };

    const missile = inAssault ? assault.getIncomingMissile(isPlayer2) : null;
    if (missile) {
      const pulse = 0.62 + 0.38 * Math.sin(now * (9 + missile.urgency * 16));
      const col = missile.kind === 'discord' ? '#58d8ff' : '#ff4a3c';
      banner('INCOMING MISSILE', col, 0.45 + 0.55 * pulse, null, fs * 1.14);

      // Bearing chevron on the reticle ring pointing at the warhead
      const camFwd = _hudCamFwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
      const inFront = camFwd.dot(_hudRel.copy(missile.pos).sub(cam.position)) > 0;
      const mp = this.project(missile.pos, cam, vy0, vh);
      let dx = mp.x - ax;
      let dy = mp.y - ay;
      if (!inFront) { dx = -dx; dy = -dy; }
      const ang = Math.atan2(dy, dx);
      const rr = arcR + (compact ? 14 : 24);
      ctx.save();
      ctx.translate(ax + Math.cos(ang) * rr, ay + Math.sin(ang) * rr);
      ctx.rotate(ang);
      if (compact) ctx.scale(0.7, 0.7);
      ctx.globalAlpha = 0.4 + 0.6 * pulse;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(15, 0);
      ctx.lineTo(-8, -10);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-8, 10);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      if (inFront && mp.vis) {
        const b = (compact ? 8 : 13) + (1 - missile.urgency) * 8;
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = compact ? 1.3 : 2;
        ctx.globalAlpha = 0.5 + 0.5 * pulse;
        ctx.beginPath();
        ctx.moveTo(mp.x, mp.y - b); ctx.lineTo(mp.x + b, mp.y); ctx.lineTo(mp.x, mp.y + b); ctx.lineTo(mp.x - b, mp.y);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }

    if (s.buzzDroidTimeLeft > 0) {
      const on = Math.sin(now * 15) > -0.35;
      const buzzText = s.isEta2Interceptor
        ? 'BUZZ DROIDS ON WINGS! HIT BOOST (SHIFT) TO CRUSH WITH S-FOILS!'
        : 'BUZZ DROIDS ON HULL - BOOST / FOLD WINGS TO CRUSH!';
      banner(buzzText, on ? '#ffb02e' : '#ff5a34', on ? 1 : 0.72, s.hull / Math.max(1, s.spec.maxHull));
    }

    if (inAssault) {
      const tow = assault.getTowHud(isPlayer2);
      if (tow) banner(tow.label, '#ffd27a', 1, tow.frac);
      else if (s.variant === 'snowspeeder' && s.getAbilityStatus(2).ready && assault.isWalkerInTowRange(s)) {
        banner('AT-AT IN RANGE - TOW CABLE READY', '#ffd27a', 0.7 + 0.3 * Math.sin(now * 6), null, fs * 0.86);
      }
    }

    for (const n of this.notices) {
      const left = n.until - now;
      if (left <= 0 || left > n.dur + 0.5 || n.p2 !== isPlayer2) continue;
      banner(n.text, n.color, Math.min(1, left / 0.35), null, fs * 0.92);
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
    // Stationary Garrison AT-AT & AT-ST markers on Meridian Island map
    if (!game.order66?.active) {
      for (const [wx, wz, sz] of [
        [WALKER_SPAWNS.atat.x, WALKER_SPAWNS.atat.z, 4.6],
        [WALKER_SPAWNS.atst.x, WALKER_SPAWNS.atst.z, 3.4],
      ] as const) {
        const [mx, my] = toPx(wx, wz);
        g.strokeStyle = '#ffd84f';
        g.lineWidth = 1.4 * scale;
        g.strokeRect(mx - sz * scale, my - sz * scale, sz * 2 * scale, sz * 2 * scale);
      }
    }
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

  private updateStanceDiamond() {
    const sd = this.byIdCached('stanceDiamond');
    if (!sd) return;
    const game = this.game;
    const p = game.player;
    const show = !!(
      p.mode === 'foot' &&
      !p.dead &&
      !p.saberLocked &&
      (p.saberOn || p.stanceWheelOpen) &&
      game.started &&
      !game.paused &&
      !this.uiHidden &&
      !game.workbench?.active &&
      !game.showcaseActive &&
      !game.assault?.active &&
      !game.podrace?.active &&
      !game.coruscantCity?.active &&
      !game.republicCommando?.active
    );
    if (!show) {
      if (sd.style.display !== 'none') sd.style.display = 'none';
      return;
    }
    if (sd.style.display !== 'flex') sd.style.display = 'flex';
    sd.classList.toggle('wheelOpen', p.stanceWheelOpen);

    const gp = game.input.usingGamepad;
    const keyLabels = gp ? ['A', 'B', 'X', 'Y'] : ['[1]', '[2]', '[3]', '[4]'];
    const showRecom =
      (!!p.recommendedTarget && p.recommendedStance !== p.stance) ||
      (p.wrongStancePulseT > 0 && p.recommendedStance !== p.stance);

    for (let i = 0; i < 4; i++) {
      const tile = this.byIdCached(`sdTile${i}`);
      if (tile) {
        tile.classList.toggle('active', p.stance === i);
        tile.classList.toggle('recommended', showRecom && p.recommendedStance === i);
      }
      const keyEl = this.byIdCached(`sdKey${i}`);
      if (keyEl && keyEl.textContent !== keyLabels[i]) {
        keyEl.textContent = keyLabels[i];
      }
    }

    const recomTag = this.byIdCached('sdRecomTag');
    if (recomTag) {
      if (showRecom) {
        recomTag.style.display = 'block';
        recomTag.textContent = `${STANCES[p.recommendedStance].short} RECOM.`;
      } else {
        recomTag.style.display = 'none';
      }
    }

    const dot = this.byIdCached('sdFormDot');
    if (dot) {
      const col = STANCES[p.stance].color;
      dot.style.background = col;
      dot.style.boxShadow = `0 0 10px ${col}`;
    }
    const staffPill = this.byIdCached('sdStaffPill');
    if (staffPill) {
      const wf = p.avatar.saber.weaponForm;
      const wfLabel =
        wf === 'staff' ? 'STAFF' : wf === 'crossguard' ? 'X-GUARD' : wf === 'shoto' ? 'SHOTO' : 'SINGLE';
      if (staffPill.textContent !== wfLabel) staffPill.textContent = wfLabel;
      staffPill.style.color = STANCES[p.stance].color;
      staffPill.classList.toggle('on', wf !== 'single');
    }

    // 4 Golden Resolve Orbs (0..4)
    for (let i = 0; i < 4; i++) {
      const fillPct = Math.round(Math.max(0, Math.min(1, p.resolve - i)) * 100);
      const orb = this.byIdCached(`resOrb${i}`);
      const fill = this.byIdCached(`resFill${i}`);
      if (orb) orb.classList.toggle('full', fillPct >= 100);
      if (fill) fill.style.height = `${fillPct}%`;
    }

    const hBtn = this.byIdCached('sdHeavenlyBtn');
    if (hBtn) {
      hBtn.textContent = gp ? 'LB+RB: HEAVENLY' : 'R: HEAVENLY STRIKE';
      hBtn.classList.toggle('disabled', p.resolve < 1);
    }
    const healBtn = this.byIdCached('sdHealBtn');
    if (healBtn) {
      healBtn.textContent = gp ? 'D-DN: HEAL' : 'H: HEAL';
      healBtn.classList.toggle('disabled', !p.canResolveHeal());
    }
  }

  private updateGlintOverlay(dt: number) {
    if (this.combatBannerT > 0) {
      this.combatBannerT = Math.max(0, this.combatBannerT - Math.max(dt, 1 / 60));
      if (this.combatBannerT <= 0) {
        const b = document.getElementById('combatBanner');
        if (b) b.style.opacity = '0';
      }
    }

    const gh = document.getElementById('glintHud');
    if (!gh) return;
    const game = this.game;
    const p = game.player;
    if (
      p.mode !== 'foot' ||
      p.dead ||
      !p.saberOn ||
      !game.started ||
      game.paused ||
      this.uiHidden ||
      game.workbench?.active ||
      game.showcaseActive
    ) {
      if (gh.style.display !== 'none') gh.style.display = 'none';
      return;
    }

    // Find nearest enemy currently flashing a Blue or Red Glint telegraph
    let bestEnemy = null;
    let bestD = 12.5;
    for (const e of game.enemies.ground) {
      if (!e.alive || !e.attackTelegraph) continue;
      const d = e.pos.distanceTo(p.pos);
      if (d < bestD) {
        bestD = d;
        bestEnemy = e;
      }
    }

    if (!bestEnemy || !bestEnemy.attackTelegraph) {
      if (gh.style.display !== 'none') gh.style.display = 'none';
      return;
    }

    const tel = bestEnemy.attackTelegraph;
    if (gh.style.display !== 'flex') gh.style.display = 'flex';
    gh.classList.toggle('red', tel.glint === 'red');

    // Project onto enemy chest/hilt with crisp screen clamping
    let sx = innerWidth * 0.5;
    let sy = innerHeight * 0.42;
    _hudTmp.copy(bestEnemy.pos);
    _hudTmp.y += 1.48;
    _hudTmp.project(game.camera);
    if (_hudTmp.z > -1 && _hudTmp.z < 1) {
      const px = (_hudTmp.x * 0.5 + 0.5) * innerWidth;
      const py = (-_hudTmp.y * 0.5 + 0.5) * innerHeight;
      if (px > 64 && px < innerWidth - 64 && py > 64 && py < innerHeight - 88) {
        sx = px;
        sy = py;
      }
    }
    gh.style.left = `${Math.round(sx)}px`;
    gh.style.top = `${Math.round(sy)}px`;

    const lbl = document.getElementById('glintLabel');
    if (lbl) {
      if (tel.glint === 'red') {
        lbl.textContent = tel.perfectWindow ? 'DODGE NOW!' : 'DODGE';
      } else {
        lbl.textContent = tel.perfectWindow ? 'PERFECT PARRY!' : 'PARRY';
      }
    }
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
<tr><td>Lightsaber 4-Stance &amp; Glint Combat</td><td><b>KB/Mouse:</b> <b>1 / 2 / 3 / 4</b> or <b>Wheel</b> or hold <b>Alt</b> (Slow-Mo Diamond) to switch Blade Form &amp; Counter Stance: <b>Medium</b> (Single Blade vs 1-Blade Duelists), <b>Fast</b> (Shoto Speed Blade vs 1 Blaster &amp; Scouts), <b>Double</b> (Double-Blade Staff vs Blaster Swarms + 360 Deflect), <b>Heavy</b> (Crossguard Greatsaber vs Heavy Armor/AT-ST/B2/2-Blade + Heavy Auto-Parry &amp; Vaapad) | <b>T</b> Ignite/Holster | <b>U</b> Quick Double-Staff toggle | <b>LMB</b> Light Attack &amp; <b>Shift + LMB or Middle Click (MMB)</b> Heavy Stagger (freely mixable 5-hit combos per stance!) | <b>RMB</b> Block &amp; <b>Blue Glint Parry / Perfect Parry</b> (slow-mo riposte!) | <b>C</b> Evade &amp; <b>Red Glint Perfect Dodge</b> (slow-mo counter!) | <b>R / G</b> Heavenly Strike (1 Resolve) | <b>H</b> Force Breath Heal (1 Resolve, +45 HP) | <b>Tab</b> Lock-On | <b>F</b> Workbench &amp; Holocron<br><b>DualShock/Pad:</b> Hold <b>R2/RT + A/B/X/Y</b> Slow-Mo Stance Wheel (works with all Force Powers; quick RT tap fires Push/Throw; or <b>D-Pad Up</b> cycle) | <b>D-Pad Left</b> Double-Staff | <b>D-Pad Right</b> Ignite | <b>Square</b> Light | <b>Triangle (or RB locked-on)</b> Heavy Stagger | <b>L2</b> Block / Blue Glint Parry | <b>Circle</b> Evade / Red Glint Perfect Dodge | <b>LB + RB</b> Heavenly Strike | <b>D-Pad Down</b> Force Breath Heal | <b>R3</b> Lock-On</td></tr>
<tr><td>Force Powers &amp; Flash Speed</td><td><b>KB/Mouse:</b> <b>Q / E = Select Force Power</b> (<b>Flash Speed, Force Push, Force Grab, Saber Throw, Force Lightning</b>) | <b>F (or V) = Activate Force Power</b> (hold for Flash Speed / Force Grab drag-and-drop / Lightning; tap for Push / Boomerang Saber Throw) | <b>Ctrl + LMB = Flash Lightning Dash (1-hit KO)</b><br><b>DualShock/Pad:</b> <b>L1 / R1 (LB / RB) = Select Force Power</b> | <b>R2 (RT) = Activate Force Power</b></td></tr>
<tr><td>Space Hangars &amp; Capital Ships</td><td>Fly straight UP into Meridian Orbit (or launch from Debug menu): <b>2 Imperial Star Destroyers + 2 Alliance Cruisers + Escort Frigates.</b> Fly into any illuminated <b>Hangar Bay</b> and press <b>F / Triangle (Y)</b> to land, board parked faction fighters (TIE Interceptor/Bomber or X-Wing/A-Wing/ARC-170), slash through the <b>Blast Door</b>, destroy the <b>Reactor Core</b>, and <b>evacuate within 20 seconds</b> before self-destruct detonation.</td></tr>
<tr><td>Order 66 Campaign</td><td>5-act story mission with <b>auto-saving checkpoints</b>: Burning Jedi Temple, Rainy Cyberpunk City (Speeder Bike), Bioluminescent Alien Jungle (ARC-170), Orbital Space Battle, Abandoned Ice Moon Temple and Holocron.</td></tr>
<tr><td>Republic Commando (FPS)</td><td><b>KB/Mouse:</b> <b>WASD</b> move | <b>Shift</b> sprint | <b>C / Ctrl</b> Crouch &amp; Tactical Cover-Snap (in cover: <b>RMB</b> Peek-ADS, <b>LMB</b> Blindfire, <b>Space</b> Cover Vault) | <b>Space</b> jump | <b>LMB</b> fire | <b>RMB</b> ADS / Sniper Scope | <b>R</b> reload | <b>1 / 2 / 3</b> or <b>Wheel</b> DC-17m attachments (Blaster / Sniper / Anti-Armor) | <b>V</b> Wrist Vibroblade melee | <b>L</b> Helmet Flashlight | <b>F</b> Breach / Bacta-Revive / Resupply | <b>4 / 5</b> Squad Orders (Form Up / Search &amp; Destroy)<br><b>Gamepad:</b> <b>LS</b> move | <b>L3</b> sprint | <b>RS</b> aim | <b>Circle (B)</b> Crouch / Cover-Snap | <b>A</b> Jump / Cover Vault | <b>R2</b> fire / Blindfire | <b>L2</b> Peek-ADS / zoom | <b>Square (X)</b> reload | <b>R3</b> Vibroblade | <b>D-Pad Left/Right</b> switch attachment | <b>D-Pad Up/Down</b> squad orders | <b>Triangle (Y)</b> Breach / Revive.</td></tr>
<tr><td>Repulsorcraft &amp; Starfighters</td><td><b>Speeder Bike / Podracer:</b> WASD / RT+LT+LS | Podracer Q/E or L1/R1 tilt, Shift/A boost, hold C/B repair | F / Triangle exit<br><b>Starfighters:</b> Space/A lift off | Mouse/RS pitch &amp; yaw | A/D &amp; LS roll/throttle | RMB/L2 zoom | <b>Shift (or Q) / L1 = Ability 1 (Boost)</b> | <b>E / R1 = Ability 2 (Ordnance / Primary Strike)</b> | <b>R (or 3) / L1+R1 = Ability 3 (Specialist: Ion Cannon, Repair, Heat Sink, ECM, Cloak)</b> | <b>U / L3 = Fire-Link (1x / 2x / 4x)</b> | LMB/R2 lasers | X/Left S-foils | F/Triangle land.</td></tr>
<tr><td>2-Player Splitscreen &amp; PCVR</td><td><b>2P Splitscreen (Starship Battle Co-op / Versus &amp; Podracing):</b> Top = Player 1, Bottom = Player 2. Supports <b>2 Gamepads</b> (Pad 1 = P1, Pad 2 = P2), <b>1 Gamepad + KB/Mouse</b> (KB/Mouse = P1, Pad = P2), or <b>Shared Keyboard</b> (WASD/Mouse = P1, Arrow Keys / IJKL + Enter / Numpad 0 fire + Right Shift boost = P2). Press <b>P</b> to cycle Player 2 camera (Chase / Close / 3D Cockpit).<br><b>PCVR &amp; VR Stereo 360 Cockpit Mode:</b> Press <b>V</b> in vehicles (or <b>Shift+V</b> on foot, or toggle VR Cockpit Mode in Menu / Options) to enter native <b>OpenXR / WebXR</b> headset stereo (SteamVR, Quest Link, Index, Vive) with motion controller flight input, or Desktop <b>Side-by-Side 64mm IPD Stereo 360 Cockpit</b> preview (hold <b>Alt + Mouse</b> or <b>[ / ]</b> &amp; <b>PageUp / PageDown</b> to look 360 degrees around the cockpit, <b>Home</b> or <b>Left Stick Click</b> to recenter). Press <b>T / C</b> in Podracers to enter 1st-person 3D Cockpit cam.</td></tr>
<tr><td>Menu &amp; Debug</td><td><b>Esc / Options (Start)</b> opens the centered-left menu (Level Selection, Options, Debug Vehicle Spawner) | <b>J (or F10) / L3</b> Hide UI | Hotkeys: <b>F2-F9</b> spawn starfighters &amp; repulsorcraft | <b>M / Share</b> Fast-Travel Map</td></tr>
</table>
<p style="margin:8px 0 0;opacity:.78">Escape Order 42 - open-source prototype, no data collected. Character: Quaternius UAL (CC0).</p>`;
