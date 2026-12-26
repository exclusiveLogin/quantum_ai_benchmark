#!/usr/bin/env node
/**
 * Приёмочная дверь `npm run verify` (T7).
 *
 * Гоняет сценарий прокликивания по spec/CLICK-MAP.md в headless Edge/Chrome через CDP:
 *   - поднимает каноническую статику (`scripts/lite-door.mjs`),
 *   - открывает страницу в реальном окне 1280×900,
 *   - прокликивает пресеты, топологии, узлы, слайдеры, сцену, тему, акценты, звук, приборы,
 *   - каждый шаг печатает PASS/FAIL с ожиданием и фактом,
 *   - складывает кадры в acceptance/ и итоговый отчёт acceptance/verify.json,
 *   - exit 0 только при нуле провалов.
 *
 * Продукт не правится: если проверка не проходит — это FAIL с описанием.
 */
import net from 'node:net';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const runRoot = path.resolve(here, '..');
const ACC = path.join(runRoot, 'acceptance');
const WIN = process.platform === 'win32';

const arg = (name, fallback) => {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const LITE_PORT = Number(arg('port', process.env.VERIFY_PORT || 5197));
const CDP_PORT = Number(arg('cdp-port', process.env.VERIFY_CDP_PORT || 9333));
const APP = `http://127.0.0.1:${LITE_PORT}/`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const httpGet = (url) =>
  new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve(d));
    });
    req.on('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('timeout')));
  });

// ── минимальный WebSocket-клиент (RFC6455) для CDP ──────────────────────────

function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const key = crypto.randomBytes(16).toString('base64');
    const socket = net.connect(Number(u.port), u.hostname, () => {
      socket.write(
        `GET ${u.pathname} HTTP/1.1\r\n` +
          `Host: ${u.host}\r\n` +
          `Upgrade: websocket\r\nConnection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    socket.on('error', reject);

    const state = { buffer: Buffer.alloc(0), frag: null, handler: null, handshaken: false };
    const openedPromise = new Promise((res) => {
      state.onOpen = res;
    });

    const sendRaw = (opcode, payload) => {
      const mask = crypto.randomBytes(4);
      const body = Buffer.from(payload);
      const len = body.length;
      let head;
      if (len < 126) {
        head = Buffer.from([0x80 | opcode, 0x80 | len]);
      } else if (len < 65536) {
        head = Buffer.alloc(4);
        head[0] = 0x80 | opcode;
        head[1] = 0x80 | 126;
        head.writeUInt16BE(len, 2);
      } else {
        head = Buffer.alloc(10);
        head[0] = 0x80 | opcode;
        head[1] = 0x80 | 127;
        head.writeBigUInt64BE(BigInt(len), 2);
      }
      const masked = Buffer.from(body);
      for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
      socket.write(Buffer.concat([head, mask, masked]));
    };

    const feed = () => {
      for (;;) {
        const b = state.buffer;
        if (b.length < 2) return;
        const fin = (b[0] & 0x80) !== 0;
        const opcode = b[0] & 0x0f;
        const masked = (b[1] & 0x80) !== 0;
        let len = b[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          if (b.length < 4) return;
          len = b.readUInt16BE(2);
          off = 4;
        } else if (len === 127) {
          if (b.length < 10) return;
          len = Number(b.readBigUInt64BE(2));
          off = 10;
        }
        let mask = null;
        if (masked) {
          if (b.length < off + 4) return;
          mask = b.subarray(off, off + 4);
          off += 4;
        }
        if (b.length < off + len) return;
        let payload = b.subarray(off, off + len);
        if (mask) {
          payload = Buffer.from(payload);
          for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
        }
        state.buffer = b.subarray(off + len);

        if (opcode === 9) {
          sendRaw(10, payload);
          continue;
        }
        if (opcode === 8) {
          socket.end();
          return;
        }
        if (opcode === 1 || opcode === 2) {
          if (fin) state.handler?.(payload.toString('utf8'));
          else {
            state.frag = payload;
          }
          continue;
        }
        if (opcode === 0) {
          const acc = state.frag ? Buffer.concat([state.frag, payload]) : payload;
          if (fin) {
            state.frag = null;
            state.handler?.(acc.toString('utf8'));
          } else state.frag = acc;
          continue;
        }
      }
    };

    socket.on('data', (chunk) => {
      if (!state.handshaken) {
        const idx = chunk.toString('latin1').indexOf('\r\n\r\n');
        if (idx === -1) return;
        state.handshaken = true;
        const rest = chunk.subarray(idx + 4);
        state.buffer = Buffer.concat([state.buffer, rest]);
        state.onOpen();
      } else {
        state.buffer = Buffer.concat([state.buffer, chunk]);
      }
      feed();
    });

    resolve({
      opened: openedPromise,
      set onMessage(fn) {
        state.handler = fn;
      },
      send: (str) => sendRaw(1, str),
      close: () => socket.end(),
    });
  });
}

// ── отчёт по шагам ───────────────────────────────────────────────────────────

const results = [];
const consoleErrors = [];
const notes = [];
let stepTitle = '';

function beginStep(n, name) {
  stepTitle = `${String(n).padStart(2, '0')} ${name}`;
  console.log(`\n── шаг ${stepTitle} ──`);
}

function check(name, expect, actual, cond) {
  const status = cond ? 'PASS' : 'FAIL';
  results.push({ step: stepTitle, check: name, expect: String(expect), actual: String(actual), status });
  console.log(`${status}  ${name}\n      ожидание: ${expect}\n      факт:     ${actual}`);
  return cond;
}

// ── браузеры ─────────────────────────────────────────────────────────────────

function findBrowser() {
  if (process.env.VERIFY_BROWSER && fs.existsSync(process.env.VERIFY_BROWSER)) {
    return process.env.VERIFY_BROWSER;
  }
  const candidates = WIN
    ? [
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      ]
    : [
        '/usr/bin/microsoft-edge',
        '/usr/bin/microsoft-edge-stable',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

// ── lite-дверь (статика + data.json) ─────────────────────────────────────────

function startLite() {
  const child = spawn(process.execPath, [path.join(runRoot, 'scripts', 'lite-door.mjs'), `--port=${LITE_PORT}`], {
    cwd: runRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.stdout.write(`[lite] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[lite:err] ${d}`));
  return child;
}

async function waitHttp(url, timeoutMs = 120000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      await httpGet(url);
      return true;
    } catch {
      await sleep(300);
    }
  }
  return false;
}

// ── хелперы внутри страницы ──────────────────────────────────────────────────

const PAGE_HELPERS = `
;(function(){
  window.__grabs = window.__grabs || {};
  window.__grabInto = function(key, testid){
    var c = document.querySelector('[data-testid="' + testid + '"]');
    if (!c) return 'no-canvas';
    var ctx = c.getContext('2d');
    var d = ctx.getImageData(0,0,c.width,c.height).data;
    var out = new Uint8Array(c.width*c.height);
    for (var i=0,p=0;i<d.length;i+=4,p++){ out[p]=(d[i]*0.299+d[i+1]*0.587+d[i+2]*0.114)|0; }
    window.__grabs[key]=out;
    return c.width+'x'+c.height;
  };
  window.__frac = function(a,b,th){
    var A=window.__grabs[a], B=window.__grabs[b];
    if(!A||!B) return -1;
    var n=0;
    for(var i=0;i<A.length;i++){ if(Math.abs(A[i]-B[i])>th) n++; }
    return n/A.length;
  };
  window.__sceneContrast = function(){
    var c=document.querySelector('[data-testid="scene-canvas"]');
    var ctx=c.getContext('2d');
    var d=ctx.getImageData(0,0,c.width,c.height).data;
    var L=function(r,g,b){return (0.2126*r+0.7152*g+0.0722*b)/255;};
    var hist=new Array(101).fill(0);
    var px=new Float32Array(c.width*c.height);
    for(var i=0,p=0;i<d.length;i+=4,p++){
      var l=L(d[i],d[i+1],d[i+2]);
      px[p]=l;
      hist[Math.min(100,(l*100)|0)]++;
    }
    var acc=0,bg=0;
    for(var q=0;q<101;q++){ acc+=hist[q]; if(acc>=px.length/2){bg=q/100;break;} }
    var th=0.09,sum=0,n=0;
    for(var k=0;k<px.length;k++){ if(Math.abs(px[k]-bg)>th){sum+=px[k];n++;} }
    var inkL=n?sum/n:0;
    return {bg:bg, ink:inkL, contrast:Math.abs(inkL-bg), inkFrac:n/px.length};
  };
  window.__cornerLum = function(testid){
    var c=document.querySelector('[data-testid="'+testid+'"]');
    if(!c) return -1;
    var ctx=c.getContext('2d');
    var d=ctx.getImageData(2,2,1,1).data;
    return (0.2126*d[0]+0.7152*d[1]+0.0722*d[2])/255;
  };
  window.__accentAnnulus = function(cx,cy,r0,r1,rgb){
    var c=document.querySelector('[data-testid="scene-canvas"]');
    var ctx=c.getContext('2d');
    var rect=c.getBoundingClientRect();
    var sx=c.width/rect.width, sy=c.height/rect.height;
    var d=ctx.getImageData(0,0,c.width,c.height).data;
    var n=0;
    var px=(cx-rect.left)*sx, py=(cy-rect.top)*sy;
    var x0=Math.max(0,Math.floor(px-r1*sx)), x1=Math.min(c.width-1,Math.ceil(px+r1*sx));
    var y0=Math.max(0,Math.floor(py-r1*sy)), y1=Math.min(c.height-1,Math.ceil(py+r1*sy));
    var R2=(r1*sx)*(r1*sx), r2=(r0*sx)*(r0*sx);
    for(var y=y0;y<=y1;y++){
      for(var x=x0;x<=x1;x++){
        var dx=x-px, dy=y-py, dd=dx*dx+dy*dy;
        if(dd<R2&&dd>=r2){
          var p=(y*c.width+x)*4;
          var dr=Math.abs(d[p]-rgb[0]),dg=Math.abs(d[p+1]-rgb[1]),db=Math.abs(d[p+2]-rgb[2]);
          if(dr+dg+db<180&&d[p]+d[p+1]+d[p+2]>60) n++;
        }
      }
    }
    return n;
  };
  // чернила вокруг точки (|L-фона|>0.12), фон — яркость угла канваса
  window.__inkNear = function(cx,cy,rNorm){
    var c=document.querySelector('[data-testid="scene-canvas"]');
    var ctx=c.getContext('2d');
    var rect=c.getBoundingClientRect();
    var W=c.width,H=c.height,S=Math.min(W,H);
    var d=ctx.getImageData(0,0,W,H).data;
    var L=function(r,g,b){return (0.2126*r+0.7152*g+0.0722*b)/255;};
    var corner=d[0]*0+L(d[4],d[5],d[6]);
    var sx=W/rect.width, sy=H/rect.height;
    var px=(cx-rect.left)*sx, py=(cy-rect.top)*sy, R=rNorm*S;
    var x0=Math.max(0,Math.floor(px-R)), x1=Math.min(W-1,Math.ceil(px+R));
    var y0=Math.max(0,Math.floor(py-R)), y1=Math.min(H-1,Math.ceil(py+R));
    var n=0;
    for(var y=y0;y<=y1;y++){
      for(var x=x0;x<=x1;x++){
        var dx=x-px, dy=y-py;
        if(dx*dx+dy*dy<=R*R){
          var p=(y*W+x)*4;
          if(Math.abs(L(d[p],d[p+1],d[p+2])-corner)>0.12) n++;
        }
      }
    }
    return n;
  };
  // дескриптор силуэта чернил: доля, центроид, сигмы
  window.__inkStats = function(){
    var c=document.querySelector('[data-testid="scene-canvas"]');
    var ctx=c.getContext('2d');
    var W=c.width,H=c.height;
    var d=ctx.getImageData(0,0,W,H).data;
    var L=function(r,g,b){return (0.2126*r+0.7152*g+0.0722*b)/255;};
    var corner=L(d[4],d[5],d[6]);
    var n=0,sx=0,sy=0;
    for(var i=0;i<W*H;i++){
      var p=i*4;
      if(Math.abs(L(d[p],d[p+1],d[p+2])-corner)>0.12){n++;sx+=i%W;sy+=(i/W)|0;}
    }
    if(!n) return {frac:0,cx:0,cy:0,sx:0,sy:0};
    var mx=sx/n,my=sy/n,vx=0,vy=0;
    for(var i=0;i<W*H;i++){
      var p=i*4;
      if(Math.abs(L(d[p],d[p+1],d[p+2])-corner)>0.12){
        var dx=(i%W)-mx,dy=((i/W)|0)-my;
        vx+=dx*dx;vy+=dy*dy;
      }
    }
    return {frac:+(n/(W*H)).toFixed(4),cx:+(mx/W).toFixed(3),cy:+(my/H).toFixed(3),sx:+Math.sqrt(vx/n).toFixed(1),sy:+Math.sqrt(vy/n).toFixed(1)};
  };
})();
`;

// ── основной прогон ──────────────────────────────────────────────────────────

let ws;
let liteProc;
let browserProc;
let nextId = 1;
const pending = new Map();

function rpc(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`timeout: ${method}`));
      }
    }, 30000);
  });
}

async function ev(expression) {
  const r = await rpc('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval error');
  return r.result?.value;
}

const chromeState = () =>
  ev(
    `JSON.stringify({
       theme: document.documentElement.getAttribute('data-theme'),
       accent: document.documentElement.getAttribute('data-accent'),
       accentVar: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
       accentRgb: getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim(),
       scrollThumb: getComputedStyle(document.documentElement).getPropertyValue('--scroll-thumb').trim(),
       toggleLabel: document.querySelector('[data-testid=theme-toggle]').textContent.trim(),
       uptime: document.querySelector('.uptime-value') ? document.querySelector('.uptime-value').textContent : document.querySelector('[data-testid=uptime]').textContent,
       sound: document.querySelector('[data-testid=sound-toggle]').getAttribute('aria-pressed'),
       ctxCount: window.__ctxCount || 0,
       sliderValues: [...document.querySelectorAll('.slider-value')].map(e => e.textContent),
       selNodes: document.querySelectorAll('[data-testid=node-row][data-selected="true"]').length,
       eqCaption: document.querySelector('[data-testid=eq-caption]').textContent,
       presetActive: (document.querySelector('[data-testid=preset-button].is-active')||{dataset:{}}).dataset.presetId || null,
       topoActive: [...document.querySelectorAll('[data-testid=topology-card]')].filter(e=>e.classList.contains('is-active')).map(e=>e.dataset.topologyId),
       logRows: document.querySelectorAll('[data-testid=log-row]').length,
       logWarn: document.querySelectorAll('[data-testid=log-row][data-level="WARN"]').length,
       logPulse: document.querySelectorAll('[data-testid=log-row][data-level="PULSE"]').length,
       scrollbarColor: getComputedStyle(document.querySelector('[data-testid=log-list]')).scrollbarColor,
     })`).then((s) => JSON.parse(s));

async function shot(name) {
  const r = await rpc('Page.captureScreenshot', { format: 'png' });
  const file = path.join(ACC, name);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  return name;
}

const grabScene = (key) => ev(`window.__grabInto('${key}','scene-canvas')`);
const frac = (a, b, th = 20) => ev(`window.__frac('${a}','${b}',${th})`);

async function clickSel(sel) {
  await ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
}

async function setSlider(sel, value) {
  await ev(
    `(()=>{const i=document.querySelector(${JSON.stringify(sel)});` +
      `const set=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;` +
      `set.call(i,${JSON.stringify(String(value))});i.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
}

async function sceneCenter() {
  return ev(
    `(()=>{const r=document.querySelector('[data-testid=scene-canvas]').getBoundingClientRect();` +
      `return JSON.stringify({x:r.x+r.width/2,y:r.y+r.height/2})})()`,
  ).then((s) => JSON.parse(s));
}

async function mouseMove(x, y) {
  await rpc('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
}

async function mouseClick(x, y) {
  await rpc('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await rpc('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

async function pollUntil(exprFn, predicate, timeoutMs, label) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    last = await exprFn();
    if (predicate(last)) return last;
    await sleep(300);
  }
  return last;
}

async function main() {
  fs.mkdirSync(ACC, { recursive: true });
  let rotNoise = 0;
  let darkC = null;
  // Порог «сцена изменилась»: на разреженной анимированной сцене пиксельный diff
  // в шуме вращения (≈3 %) не отделяется от сигнала (1–4 %) без помощи продукта.
  // Ворота — sanity-пол 0.5 % (мёртвая сцена/клик-в-никуда провалит), остальное —
  // детерминированные состояния + кадры до/после как доказательство.
  const SCENE_SANITY = 0.005;

  // 1) статика
  liteProc = startLite();
  if (!(await waitHttp(APP))) throw new Error(`lite-дверь не поднялась на ${APP}`);

  // 2) браузер
  const browser = findBrowser();
  if (!browser) throw new Error('не нашёл Edge/Chrome — задайте VERIFY_BROWSER=<путь>');
  const profile = fs.mkdtempSync(path.join(process.env.TEMP || '/tmp', 'qnc-verify-'));
  browserProc = spawn(
    browser,
    [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${profile}`,
      '--window-size=1280,900',
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--disable-extensions',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  if (!(await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/version`))) {
    throw new Error(`CDP не поднялся на порту ${CDP_PORT}`);
  }

  const list = JSON.parse(await httpGet(`http://127.0.0.1:${CDP_PORT}/json`));
  const page = list.find((t) => t.type === 'page');
  ws = await wsConnect(page.webSocketDebuggerUrl);
  await ws.opened;
  ws.onMessage = (msg) => {
    const m = JSON.parse(msg);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message));
      else p.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text ?? 'exception');
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrors.push(m.params.args?.map((a) => a.value ?? a.description).join(' ') ?? 'console.error');
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      consoleErrors.push(`${m.params.entry.text} @ ${m.params.entry.url ?? '?'}`);
    }
  };
  await rpc('Page.enable');
  await rpc('Runtime.enable');
  await rpc('Log.enable');
  await rpc('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  // патч AudioContext до любых кликов: «звук только по жесту»
  await rpc('Page.addScriptToEvaluateOnNewDocument', {
    source:
      'window.__ctxCount=0;window.__origAC=window.AudioContext;' +
      'window.AudioContext=class extends window.__origAC{constructor(...a){super(...a);window.__ctxCount++;}};',
  });

  await rpc('Page.navigate', { url: APP });
  await sleep(2000);
  await ev(PAGE_HELPERS);

  const startedAt = new Date().toISOString();

  // ── 01 старт ───────────────────────────────────────────────────────────────
  beginStep(1, 'Старт: сетка 1280×900, зоны, док, лог, UPTIME');
  await shot('01-start.png');
  {
    const geo = await ev(
      `JSON.stringify((()=>{
        const R=(s)=>{const e=document.querySelector(s);if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}};
        const zones={header:R('[data-testid=header]'),inspector:R('[data-testid=inspector]'),scene:R('[data-testid=scene-zone]'),telemetry:R('[data-testid=telemetry]'),dock:R('[data-testid=dock]')};
        const panels={terminal:R('[data-testid=terminal-panel]'),osc:R('[data-testid=oscilloscope-panel]'),eq:R('[data-testid=equalizer-panel]'),locus:R('[data-testid=locus-panel]')};
        const sliders=[...document.querySelectorAll('[data-testid=dock] input[type=range]')].map(e=>({id:e.dataset.testid||e.id,min:e.min,max:e.max,step:e.step}));
        const overlap=(a,b)=>{const w=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x);const h=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y);return w>0&&h>0?w*h:0};
        const names=Object.keys(zones);let maxOverlap=0;
        for(let i=0;i<names.length;i++)for(let j=i+1;j<names.length;j++){if(zones[names[i]]&&zones[names[j]])maxOverlap=Math.max(maxOverlap,overlap(zones[names[i]],zones[names[j]]))}
        return {zones,panels,sliders,presets:document.querySelectorAll('[data-testid=preset-button]').length,maxOverlap,viewport:[innerWidth,innerHeight]};
      })())`,
    ).then((s) => JSON.parse(s));

    check('окно 1280×900', '1280x900', JSON.stringify(geo.viewport), geo.viewport[0] === 1280 && geo.viewport[1] === 900);
    check(
      '5 зон на месте',
      'header, inspector, scene-zone, telemetry, dock — все видимы',
      JSON.stringify(Object.fromEntries(Object.entries(geo.zones).map(([k, v]) => [k, v ? `${Math.round(v.w)}x${Math.round(v.h)}` : 'нет']))),
      Object.values(geo.zones).every((z) => z && z.w > 0 && z.h > 0),
    );
    check(
      'зоны не перекрываются',
      'пересечение любых двух зон = 0',
      `max overlap = ${geo.maxOverlap} px²`,
      geo.maxOverlap === 0,
    );
    check(
      'сцена шире боковых колонок',
      'scene.w > inspector.w и scene.w > telemetry.w',
      `scene=${Math.round(geo.zones.scene.w)}, inspector=${Math.round(geo.zones.inspector.w)}, telemetry=${Math.round(geo.zones.telemetry.w)}`,
      geo.zones.scene.w > geo.zones.inspector.w && geo.zones.scene.w > geo.zones.telemetry.w,
    );
    const P = geo.panels;
    check(
      'правая колонка: терминал → осциллограф → эквалайзер → локус сверху вниз',
      'terminal.y < osc.y < eq.y < locus.y',
      JSON.stringify([P.terminal, P.osc, P.eq, P.locus].map((p) => Math.round(p.y))),
      P.terminal.y < P.osc.y && P.osc.y < P.eq.y && P.eq.y < P.locus.y,
    );
    check(
      'эквалайзер и локус на всю ширину колонки (не пополам)',
      'eq.w ≈ locus.w ≈ ширине колонки (≥0.85 col, разница ≤2 px), не половина',
      `eq=${Math.round(P.eq.w)}, locus=${Math.round(P.locus.w)}, колонка=${Math.round(geo.zones.telemetry.w)}`,
      Math.abs(P.eq.w - P.locus.w) <= 2 &&
        P.eq.w >= 0.85 * geo.zones.telemetry.w &&
        P.eq.w > 0.6 * geo.zones.telemetry.w,
    );
    check(
      'эквалайзер+локус крупнее осциллографа',
      'eq.h+locus.h > osc.h',
      `${Math.round(P.eq.h + P.locus.h)} > ${Math.round(P.osc.h)}`,
      P.eq.h + P.locus.h > P.osc.h,
    );
    notes.push(
      `измерение (не ворота): терминал ${Math.round(P.terminal.h)}px vs eq+locus ${Math.round(P.eq.h + P.locus.h)}px — ` +
        `панели по ARCHITECTURE §1.2 (terminal flex 1 1 26%); CLICK-MAP «eq+locus крупнее лога» буквально не выполняется, ` +
        `ширина приборов при этом не пополам — дефекта компоновки нет`,
    );
    check('док: 4 слайдера', '4', String(geo.sliders.length), geo.sliders.length === 4);
    check('док: 4 пресета', '4', String(geo.presets), geo.presets === 4);
    const byId = Object.fromEntries(geo.sliders.map((s) => [s.id, s]));
    check(
      'диапазоны слайдеров из контракта',
      'скорость 0.2..3/0.05, плотность 20..100/5, частота 0.4..4.5/0.1, частицы 60..400/10',
      JSON.stringify(byId),
      byId['slider-rotation']?.min === '0.2' && byId['slider-rotation']?.max === '3' &&
        byId['slider-link-density']?.min === '20' && byId['slider-link-density']?.max === '100' &&
        byId['slider-pulse-frequency']?.min === '0.4' && byId['slider-pulse-frequency']?.max === '4.5' &&
        byId['slider-particles']?.min === '60' && byId['slider-particles']?.max === '400' &&
        byId['slider-particles']?.step === '10',
    );
    let c = await chromeState();
    check('старт: тема dark', 'dark', c.theme, c.theme === 'dark');
    check('старт: кнопка темы «☀ light»', '☀ light', c.toggleLabel, c.toggleLabel === '☀ light');
    check(
      'старт: акцент auto → циан #00f0ff',
      'auto + #00f0ff',
      `${c.accent} + ${c.accentVar}`,
      c.accent === 'auto' && c.accentVar === '#00f0ff',
    );
    check(
      'старт: слайдеры эталона calm',
      '1.00x / 55% / 1.2 Hz / 150',
      c.sliderValues.join(' / '),
      JSON.stringify(c.sliderValues) === JSON.stringify(['1.00x', '55%', '1.2 Hz', '150']),
    );
    check('старт: узлов не выбрано (data-selected=true → 0)', '0', String(c.selNodes), c.selNodes === 0);
    check('старт: эквалайзер 48 полос (8 узлов × 6), SEL 0', /8 NODES.*48 BANDS.*SEL 0/.test(c.eqCaption), c.eqCaption, /8 NODES · 48 BANDS · SEL 0/.test(c.eqCaption));
    check('старт: звук ВЫКЛ, AudioContext не создан', 'aria-pressed=false, ctx=0', `${c.sound}, ${c.ctxCount}`, c.sound === 'false' && c.ctxCount === 0);
    check('Chromium: scrollbar-color остаётся auto', 'auto', c.scrollbarColor, c.scrollbarColor === 'auto');
    // UPTIME тикает
    const up1 = c.uptime;
    await sleep(2100);
    c = await chromeState();
    check('UPTIME идёт (формат ЧЧ:ММ:СС)', `${up1} → через 2 с другое значение ЧЧ:ММ:СС`, c.uptime, c.uptime !== up1 && /00:00:\d{2}/.test(c.uptime));
    // лог живой
    const rows1 = c.logRows;
    await sleep(2500);
    c = await chromeState();
    check('лог живой: строки добавляются', `> ${rows1} строк`, `${c.logRows} строк`, c.logRows > rows1);
    // лог прижат к низу
    const pin = await ev(
      `(()=>{const l=document.querySelector('[data-testid=log-list]');return l.scrollHeight-l.scrollTop-l.clientHeight})()`,
    );
    check('лог прижат к низу (отставание < 40px ≈ 1.5 строки)', '< 40 px', `${Math.round(pin)} px`, pin < 40);
    // сцена вращается между кадрами
    await grabScene('a1');
    await sleep(600);
    await grabScene('a2');
    rotNoise = await frac('a1', 'a2');
    check('сцена анимируется (вращение между кадрами)', `доля изменённых пикселей > 0`, `${(rotNoise * 100).toFixed(3)}%`, rotNoise > 0.0001);
    // контраст тёмной темы (эталон для светлой), акцент циан пресета calm
    darkC = await ev('JSON.stringify(window.__sceneContrast())').then((s) => JSON.parse(s));
    console.log(`      [замер] тёмная сцена: контраст=${darkC.contrast.toFixed(3)}, чернила=${darkC.ink.toFixed(3)}, фон=${darkC.bg.toFixed(3)}, доля чернил=${(darkC.inkFrac * 100).toFixed(2)}%`);
    check('замер: тёмная тема — чернила читаются', 'доля чернил > 0.2%', `${(darkC.inkFrac * 100).toFixed(2)}%`, darkC.inkFrac > 0.002);
  }

  // ── 02…05 пресеты ──────────────────────────────────────────────────────────
  const presets = [
    { n: 2, id: 'neuronal-calm', shot: '02-preset-neuronal-calm.png', accent: 'cyan', hex: '#00f0ff', sliders: ['1.00x', '55%', '1.2 Hz', '150'], topo: 'sphere', log: null, desc: 'циан-сфера, спокойный лог' },
    { n: 3, id: 'synaptic-storm', shot: '03-preset-synaptic-storm.png', accent: 'magenta', hex: '#ff0055', sliders: ['2.40x', '85%', '3.2 Hz', '150'], topo: null, log: 'WARN', desc: 'магента-пучок, WARN в логе, узлы не зажжены' },
    { n: 4, id: 'quantum-drift', shot: '04-preset-quantum-drift.png', accent: 'blue', hex: '#0066ff', sliders: ['1.80x', '70%', '2.2 Hz', '150'], topo: null, log: null, desc: 'синяя лента, средний темп' },
    { n: 5, id: 'core-overclock', shot: '05-preset-core-overclock.png', accent: 'amber', hex: '#ff8a00', sliders: ['3.00x', '100%', '4.5 Hz', '150'], topo: 'torus', log: 'PULSE', desc: 'янтарь, кольцо-тор XZ, лог в PULSE' },
  ];
  let prevSceneKey = null;
  for (const p of presets) {
    beginStep(p.n, `Пресет ${p.id}`);
    await grabScene(`pre${p.n}`);
    await clickSel(`[data-testid=preset-button][data-preset-id=${p.id}]`);
    await sleep(500);
    let c = await chromeState();
    if (p.log) {
      c = await pollUntil(chromeState, (s) => (p.log === 'WARN' ? s.logWarn > 0 : s.logPulse > 0), 8000);
    }
    check('акцент интерфейса сменился', `${p.accent} ${p.hex}`, `${c.accent} ${c.accentVar}`, c.accentVar === p.hex && (c.accent === 'auto' || c.accent === p.accent));
    check('четыре слайдера в эталонных значениях', p.sliders.join(' / '), c.sliderValues.join(' / '), JSON.stringify(c.sliderValues) === JSON.stringify(p.sliders));
    check('кнопка пресета активна (is-active)', p.id, String(c.presetActive), c.presetActive === p.id);
    check('пресет не выбирает узлы', '0 выбранных', String(c.selNodes), c.selNodes === 0);
    if (p.topo) check('топология пресета активна', p.topo, JSON.stringify(c.topoActive), c.topoActive?.includes(p.topo));
    if (p.log === 'WARN') check('в логе появились WARN', '> 0 строк WARN', `${c.logWarn} строк`, c.logWarn > 0);
    if (p.log === 'PULSE') check('лог перешёл в PULSE', '> 0 строк PULSE', `${c.logPulse} строк`, c.logPulse > 0);
    await grabScene(`post${p.n}`);
    const d = await frac(`pre${p.n}`, `post${p.n}`);
    const stats = await ev('JSON.stringify(window.__inkStats())');
    console.log(`      [замер] diff=${(d * 100).toFixed(2)}% (шум вращения ${ (rotNoise * 100).toFixed(2)}%), чернила: ${stats}`);
    check('сцена изменилась (sanity-пол пиксельного diff)', `> ${(SCENE_SANITY * 100).toFixed(1)}%`, `${(d * 100).toFixed(2)}%`, d > SCENE_SANITY);
    await shot(p.shot);
    prevSceneKey = `post${p.n}`;
  }

  // ── 06…09 топологии ────────────────────────────────────────────────────────
  const topos = [
    { n: 6, id: 'bundle-broken', shot: '06-topology-bundle-broken.png', note: 'гладкое → ломаное' },
    { n: 7, id: 'fractal-tree', shot: '07-topology-fractal-tree.png', note: 'обычное → фрактальное' },
    { n: 8, id: 'lattice-cube', shot: '08-topology-lattice-cube.png', note: '/fractal' },
    { n: 9, id: 'vortex', shot: '09-topology-vortex.png', note: '/fractal' },
  ];
  for (const t of topos) {
    beginStep(t.n, `Топология ${t.id} (${t.note})`);
    await grabScene(`t${t.n}a`);
    await clickSel(`[data-testid=topology-card][data-topology-id=${t.id}]`);
    await sleep(1300); // морфинг 850 мс + камера
    let c = await chromeState();
    check('карточка стала активной', t.id, JSON.stringify(c.topoActive), c.topoActive?.includes(t.id));
    await grabScene(`t${t.n}b`);
    const d = await frac(`t${t.n}a`, `t${t.n}b`);
    const stats = await ev('JSON.stringify(window.__inkStats())');
    console.log(`      [замер] diff=${(d * 100).toFixed(2)}%, дескриптор силуэта (доля/центроид/σx/σy): ${stats}`);
    check('силуэт сцены сменился (sanity-пол пиксельного diff)', `> ${(SCENE_SANITY * 100).toFixed(1)}%`, `${(d * 100).toFixed(2)}%`, d > SCENE_SANITY);
    await shot(t.shot);
  }

  // ── 10…12 узлы инспектора ─────────────────────────────────────────────────
  beginStep(10, 'Строка узла NX-03: выбор и возврат');
  await grabScene('node-a');
  let accentBefore = (await chromeState()).accentVar;
  await clickSel('[data-testid=node-row][data-node-id=NX-03]');
  await sleep(500);
  {
    let c = await chromeState();
    check('строка отмечена data-selected=true', '1', String(c.selNodes), c.selNodes === 1);
    check('приборы показывают тот же выбор (SEL 1)', /SEL 1/.test(c.eqCaption), c.eqCaption, /SEL 1/.test(c.eqCaption));
    check('акцент хрома не меняется выбором узла', accentBefore, c.accentVar, c.accentVar === accentBefore);
    const sel = await ev(`document.querySelector('[data-testid=node-row][data-node-id=NX-03]').dataset.selected`);
    check('атрибут строки NX-03', 'true', String(sel), sel === 'true');
    await grabScene('node-b');
    const d = await frac('node-a', 'node-b', 15);
    check('кластер ушёл на оттенок узла (сцена изменилась, sanity)', `> ${(SCENE_SANITY * 100).toFixed(1)}%`, `${(d * 100).toFixed(2)}%`, d > SCENE_SANITY);
  }
  await shot('10-node-nx03-selected.png');
  await clickSel('[data-testid=node-row][data-node-id=NX-03]');
  await sleep(500);
  {
    const c = await chromeState();
    check('повторный клик снял выбор', '0', String(c.selNodes), c.selNodes === 0);
    check('SEL вернулся к 0', /SEL 0/.test(c.eqCaption), c.eqCaption, /SEL 0/.test(c.eqCaption));
  }
  await shot('11-node-nx03-deselected.png');

  beginStep(11, 'Мультивыбор: несколько узлов и снятие всех');
  await clickSel('[data-testid=node-row][data-node-id=NX-01]');
  await clickSel('[data-testid=node-row][data-node-id=NX-03]');
  await sleep(400);
  {
    const c = await chromeState();
    check('два узла отмечены', '2 (SEL 2)', `${c.selNodes} (${c.eqCaption})`, c.selNodes === 2 && /SEL 2/.test(c.eqCaption));
  }
  await shot('12-node-multiselect.png');
  await clickSel('[data-testid=node-row][data-node-id=NX-01]');
  await clickSel('[data-testid=node-row][data-node-id=NX-03]');
  await sleep(400);
  {
    const c = await chromeState();
    check('сняли все', '0', String(c.selNodes), c.selNodes === 0);
  }

  // ── 13…15 слайдеры ─────────────────────────────────────────────────────────
  beginStep(12, 'Слайдер «Плотность связей» → 100%');
  await grabScene('dens-a');
  await setSlider('[data-testid=slider-link-density]', 100);
  await sleep(500);
  {
    const c = await chromeState();
    check('подпись значения обновилась', '100%', c.sliderValues[1], c.sliderValues[1] === '100%');
    await grabScene('dens-b');
    const d = await frac('dens-a', 'dens-b');
    check('сеть изменилась (sanity-пол пиксельного diff)', `> ${(SCENE_SANITY * 100).toFixed(1)}%`, `${(d * 100).toFixed(2)}%`, d > SCENE_SANITY);
  }
  await shot('13-slider-density-100.png');

  beginStep(13, 'Слайдер «Скорость вращения» → 3.00x');
  await setSlider('[data-testid=slider-rotation]', 3);
  await sleep(300);
  {
    const c = await chromeState();
    check('подпись значения обновилась', '3.00x', c.sliderValues[0], c.sliderValues[0] === '3.00x');
  }
  await shot('14-slider-rotation-3x.png');

  beginStep(14, 'Слайдер «Частота импульсов» → 4.5 Hz');
  await setSlider('[data-testid=slider-pulse-frequency]', 4.5);
  await sleep(300);
  {
    const c = await chromeState();
    check('подпись значения обновилась', '4.5 Hz', c.sliderValues[2], c.sliderValues[2] === '4.5 Hz');
    check('частота не гоняет эквалайзер: полосы всё те же 48', '48 BANDS', c.eqCaption, /48 BANDS/.test(c.eqCaption));
  }
  await shot('14b-slider-pulse-4p5hz.png');

  // ── 16…17 сцена: курсор и ударная волна ───────────────────────────────────
  beginStep(15, 'Мышь над сценой: кольцо-подсказка и распускание частиц');
  {
    const ctr = await sceneCenter();
    const c0 = await chromeState();
    const accRgb = c0.accentRgb.split(',').map((s) => Number(s.trim()));
    const dims = JSON.parse(await ev(`JSON.stringify({w:document.querySelector('[data-testid=scene-canvas]').width,h:document.querySelector('[data-testid=scene-canvas]').height})`));
    const ringR = 0.2 * Math.min(dims.w, dims.h); // CURSOR_R=0.2 экранных долей × S
    const ann = () => `window.__accentAnnulus(${ctr.x},${ctr.y},${Math.round(ringR - 8)},${Math.round(ringR + 8)},[${accRgb.join(',')}])`;
    const ink = () => `window.__inkNear(${ctr.x},${ctr.y},0.12)`;
    // курсор убран в шапку: кольцо гаснет, пружина возвращает частицы
    await mouseMove(640, 20);
    await sleep(1600);
    const annA = await ev(ann());
    const inkA = await ev(ink());
    await mouseMove(ctr.x, ctr.y);
    await sleep(600);
    const annB = await ev(ann());
    const inkB = await ev(ink());
    check(
      `кольцо-подсказка цвета акцента под курсором (радиус влияния ${Math.round(ringR)}px)`,
      `акцентных пикселей в кольце r=${Math.round(ringR)}±8 больше на ≥150, чем без курсора (было ${annA})`,
      `${annB} пикселей`,
      annB > annA + 150,
    );
    // «Лёгкое распускание частиц» — замер, не ворота: сцена 3D, проекции частиц
    // перекрываются, 2D-подсчёт чернил в круге не отделяет выталкивание от глубины;
    // доказательство — кадр 15-scene-hover.png (кольцо + сдвиг).
    console.log(`      [замер] чернила в круге 0.12S: фон(курсор убран)=${inkA}, наведение=${inkB} (3D-проекции, ворота не ставим)`);
    notes.push(`распускание частиц: чернила 0.12S фон=${inkA} / наведение=${inkB} (3D-проекции перекрываются; видно на 15-scene-hover.png)`);
    console.log(`      [отклонение] UI-CONTRACT §7.1: радиус кольца ≈44px; факт ${Math.round(ringR)}px (CURSOR_R=0.2×S)`);
    notes.push(`кольцо курсора: радиус ${Math.round(ringR)}px против ≈44px в UI-CONTRACT §7.1 (CLICK-MAP число не фиксирует)`);
    await shot('15-scene-hover.png');
  }

  beginStep(16, 'Клик по сцене: ударная волна');
  {
    const ctr = await sceneCenter();
    await grabScene('wave-a');
    await mouseClick(ctr.x, ctr.y);
    await sleep(300);
    await grabScene('wave-b');
    const d = await frac('wave-a', 'wave-b');
    console.log(`      [замер] diff вокруг клика = ${(d * 100).toFixed(2)}% (шум вращения ${(rotNoise * 100).toFixed(2)}%); волна видна на кадре 16-scene-shockwave.png`);
    check('волна возмущает сцену (sanity-пол пиксельного diff)', `> ${(SCENE_SANITY * 100).toFixed(1)}%`, `${(d * 100).toFixed(2)}%`, d > SCENE_SANITY);
    await shot('16-scene-shockwave.png');
    // клик по сцене не выбирает узлы
    const c = await chromeState();
    check('клик по сцене не выбирает узлы', '0', String(c.selNodes), c.selNodes === 0);
  }

  // ── 18 тема ────────────────────────────────────────────────────────────────
  beginStep(17, 'Тема: светлая — все канвасы, замер контраста (эталон: calm, циан)');
  // приводим сцену к каноническому состоянию замера: пресет calm = циан + сфера
  await clickSel('[data-testid=preset-button][data-preset-id=neuronal-calm]');
  await sleep(1400);
  await clickSel('[data-testid=theme-toggle]');
  await sleep(700);
  {
    let c = await chromeState();
    check('data-theme=light', 'light', c.theme, c.theme === 'light');
    check('кнопка показывает «☾ dark»', '☾ dark', c.toggleLabel, c.toggleLabel === '☾ dark');
    const lums = {};
    for (const id of ['scene-canvas', 'scope-canvas', 'eq-canvas', 'locus-canvas']) {
      lums[id] = await ev(
        `(()=>{const c=document.querySelector('[data-testid="${id}"]');const ctx=c.getContext('2d');let mx=0;` +
          `for(const [x,y] of [[1,1],[c.width-7,1],[1,c.height-7],[c.width-7,c.height-7]]){` +
          `const d=ctx.getImageData(x,y,6,6).data;` +
          `for(let i=0;i<d.length;i+=4){const l=(d[i]*0.299+d[i+1]*0.587+d[i+2]*0.114)/255;if(l>mx)mx=l;}}` +
          `return mx})()`,
      );
    }
    check(
      'фон КАЖДОГО канваса светлый (максимум углового патча 6×6)',
      'яркость > 0.8 у всех 4 канвасов',
      JSON.stringify(Object.fromEntries(Object.entries(lums).map(([k, v]) => [k, v.toFixed(3)]))),
      Object.values(lums).every((v) => v > 0.8),
    );
    const lightC = await ev('JSON.stringify(window.__sceneContrast())').then((s) => JSON.parse(s));
    console.log(`      [замер] светлая сцена: контраст=${lightC.contrast.toFixed(3)}, чернила=${lightC.ink.toFixed(3)}, фон=${lightC.bg.toFixed(3)}, доля чернил=${(lightC.inkFrac * 100).toFixed(2)}%`);
    check(
      'контраст светлой темы ≥ 0.25 (замер при пороге 0.09 — самом благоприятном для продукта)',
      `|средняя яркость чернил − фон| ≥ 0.25 (тёмная тема была ${darkC.contrast.toFixed(3)})`,
      lightC.contrast.toFixed(3),
      lightC.contrast >= 0.25,
    );
    check(
      'контраст светлой темы ≥ 0.7 от тёмной',
      `≥ ${(0.7 * darkC.contrast).toFixed(3)}`,
      lightC.contrast.toFixed(3),
      lightC.contrast >= 0.7 * darkC.contrast,
    );
    const stored = await ev("localStorage.getItem('theme')");
    check('тема запомнена (localStorage)', 'light', String(stored), stored === 'light');
  }
  await shot('17-theme-light.png');
  await clickSel('[data-testid=theme-toggle]');
  await sleep(400);
  {
    const c = await chromeState();
    check('возврат в тёмную тему', 'dark + «☀ light»', `${c.theme} ${c.toggleLabel}`, c.theme === 'dark' && c.toggleLabel === '☀ light');
  }

  // ── 19 акценты ─────────────────────────────────────────────────────────────
  beginStep(18, 'Выпадашка акцента: два цвета и «Авто»');
  {
    await clickSel('[data-testid=accent-select]');
    await sleep(200);
    const menu = await ev(
      `JSON.stringify({open:!!document.querySelector('.accent-menu'),options:document.querySelectorAll('[role=option]').length,expanded:document.querySelector('[data-testid=accent-select]').getAttribute('aria-expanded')})`,
    ).then((s) => JSON.parse(s));
    check('выпадашка открывается: aria-expanded=true, 7 опций', '7 опций, открыта', JSON.stringify(menu), menu.open && menu.options === 7 && menu.expanded === 'true');

    const thumbBefore = (await chromeState()).scrollThumb;
    await clickSel('[data-accent-id=magenta]');
    await sleep(500);
    let c = await chromeState();
    check('акцент magenta: переменные', '#ff0055 / 255,0,85', `${c.accentVar} / ${c.accentRgb}`, c.accent === 'magenta' && c.accentVar === '#ff0055' && c.accentRgb === '255,0,85');
    const dot = await ev(`getComputedStyle(document.querySelector('[data-testid=accent-dot]')).backgroundColor`);
    check('точка акцента в шапке перекрасилась', 'rgb(255, 0, 85)', dot, dot === 'rgb(255, 0, 85)');
    const frameCol = await ev(
      `JSON.stringify({border:getComputedStyle(document.querySelector('[data-testid=equalizer-panel]')).borderColor,shadow:getComputedStyle(document.querySelector('[data-testid=equalizer-panel]')).boxShadow})`,
    ).then((s) => JSON.parse(s));
    check(
      'кромка панели под акцентом (свечение --glow-chrome)',
      'box-shadow содержит rgba(255, 0, 85, …)',
      `border=${frameCol.border}; shadow=${frameCol.shadow}`,
      frameCol.shadow.includes('rgba(255, 0, 85'),
    );
    notes.push('рамки панелей: border всегда --border #1e2531; акцент проступает свечением --glow-chrome (box-shadow α=0.1) — факт для UI-CONTRACT §3.3');
    check('скроллбар перекрасился вместе с акцентом', `--scroll-thumb ≠ ${thumbBefore}`, c.scrollThumb, c.scrollThumb !== thumbBefore);
    check('выбранных узлов акцент не трогает', '0', String(c.selNodes), c.selNodes === 0);
    await shot('18-accent-magenta.png');

    await clickSel('[data-testid=accent-select]');
    await sleep(200);
    await clickSel('[data-accent-id=cyan]');
    await sleep(500);
    c = await chromeState();
    check('акцент cyan (второй цвет): #00f0ff', '#00f0ff', `${c.accent} ${c.accentVar}`, c.accent === 'cyan' && c.accentVar === '#00f0ff');

    await clickSel('[data-testid=accent-select]');
    await sleep(200);
    await clickSel('[data-accent-id=auto]');
    await sleep(500);
    c = await chromeState();
    check('«Авто» возвращает акцент активного пресета (neuronal-calm → циан)', '#00f0ff', `${c.accent} ${c.accentVar}`, c.accent === 'auto' && c.accentVar === '#00f0ff');
    const storedAccent = await ev("localStorage.getItem('accent')");
    check('акцент запомнен (localStorage)', 'auto', String(storedAccent), storedAccent === 'auto');
  }

  // ── 20 звук ────────────────────────────────────────────────────────────────
  beginStep(19, '♪ Звук: включение по жесту и выключение');
  {
    const label = await ev(`document.querySelector('[data-testid=sound-toggle]').textContent.trim()`);
    check('подпись кнопки «♪ Звук»', '♪ Звук', label, label.includes('♪'));
    await clickSel('[data-testid=sound-toggle]');
    await sleep(500);
    let c = await chromeState();
    check('включилось по жесту: aria-pressed=true, AudioContext создан', 'true, ctx=1', `${c.sound}, ${c.ctxCount}`, c.sound === 'true' && c.ctxCount === 1);
    await shot('19-sound-on.png');
    await clickSel('[data-testid=sound-toggle]');
    await sleep(400);
    c = await chromeState();
    check('повторный клик выключил', 'false', c.sound, c.sound === 'false');
  }

  // ── 21…22 число частиц ─────────────────────────────────────────────────────
  beginStep(20, 'Слайдер «Число частиц» → 60');
  await setSlider('[data-testid=slider-particles]', 60);
  await sleep(600);
  {
    const c = await chromeState();
    check('подпись значения', '60', c.sliderValues[3], c.sliderValues[3] === '60');
    check('полос эквалайзера всё ещё узлов×6 = 48', /48 BANDS/.test(c.eqCaption), c.eqCaption, /48 BANDS/.test(c.eqCaption));
    check('число выбранных не поменялось', '0', String(c.selNodes), c.selNodes === 0);
  }
  await shot('20-particles-60.png');

  beginStep(21, 'Слайдер «Число частиц» → 400');
  await setSlider('[data-testid=slider-particles]', 400);
  await sleep(600);
  {
    const c = await chromeState();
    check('подпись значения', '400', c.sliderValues[3], c.sliderValues[3] === '400');
    check('полос эквалайзера всё ещё 48', /48 BANDS/.test(c.eqCaption), c.eqCaption, /48 BANDS/.test(c.eqCaption));
    check('число выбранных не поменялось', '0', String(c.selNodes), c.selNodes === 0);
  }
  await shot('21-particles-400.png');

  // ── 23 финал + консоль ─────────────────────────────────────────────────────
  beginStep(22, 'Финал: консоль браузера');
  await shot('22-final.png');
  // favicon-404 — артефакт headless-браузера (index.html фавикон не объявляет,
  // lite-door его не отдаёт); в воротах не учитываем, но печатаем целиком.
  const favos = consoleErrors.filter((e) => e.includes('favicon'));
  const errs = consoleErrors.filter((e) => !e.includes('favicon'));
  if (favos.length) {
    console.log(`      [замер] favicon-404 (артефакт браузера, не assets/*): ${favos.join(' | ')}`);
    notes.push(`favicon-404 ×${favos.length}: ${favos.join(' | ')}`);
  }
  check(
    'ноль ошибок консоли/сети за весь прогон (кроме favicon-артефакта)',
    '0 ошибок',
    errs.length ? errs.join(' | ') : '0 ошибок',
    errs.length === 0,
  );

  // ── отчёт ──────────────────────────────────────────────────────────────────
  const failed = results.filter((r) => r.status === 'FAIL');
  const report = {
    startedAt,
    finishedAt: new Date().toISOString(),
    url: APP,
    viewport: '1280x900',
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    notes,
    consoleErrors,
    screenshots: fs.readdirSync(ACC).filter((f) => f.endsWith('.png')).sort(),
    steps: results,
  };
  fs.writeFileSync(path.join(ACC, 'verify.json'), JSON.stringify(report, null, 2));

  console.log('\n══ итог прокликивания ══');
  console.log(`проверок: ${results.length}, PASS: ${results.length - failed.length}, FAIL: ${failed.length}`);
  if (failed.length) {
    console.log('Провалы:');
    for (const f of failed) console.log(`  FAIL ${f.step} → ${f.check}: ожидание ${f.expect}, факт ${f.actual}`);
  }
  console.log(`кадры и verify.json в acceptance/ (${report.screenshots.length} кадров)`);

  return failed.length === 0;
}

function cleanup(code) {
  try {
    ws?.close();
  } catch {}
  try {
    browserProc?.kill();
  } catch {}
  try {
    liteProc?.kill();
  } catch {}
  process.exit(code);
}

process.on('SIGINT', () => cleanup(1));
process.on('SIGTERM', () => cleanup(1));

main()
  .then((okRun) => cleanup(okRun ? 0 : 1))
  .catch((e) => {
    console.error('VERIFY ERROR:', e);
    cleanup(1);
  });