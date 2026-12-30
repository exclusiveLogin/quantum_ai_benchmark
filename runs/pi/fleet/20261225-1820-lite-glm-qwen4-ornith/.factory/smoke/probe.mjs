import net from 'node:net';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const httpGet = (url) =>
  new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve(d));
    }).on('error', reject);
  });

function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const key = crypto.randomBytes(16).toString('base64');
    const socket = net.connect(Number(u.port), u.hostname, () => {
      socket.write(
        `GET ${u.pathname} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    socket.on('error', reject);
    const state = { buffer: Buffer.alloc(0), frag: null, handler: null, handshaken: false };
    const opened = new Promise((res) => { state.onOpen = res; });
    const sendRaw = (opcode, payload) => {
      const mask = crypto.randomBytes(4);
      const body = Buffer.from(payload);
      const len = body.length;
      let head;
      if (len < 126) head = Buffer.from([0x80 | opcode, 0x80 | len]);
      else if (len < 65536) {
        head = Buffer.alloc(4);
        head[0] = 0x80 | opcode; head[1] = 0x80 | 126;
        head.writeUInt16BE(len, 2);
      } else {
        head = Buffer.alloc(10);
        head[0] = 0x80 | opcode; head[1] = 0x80 | 127;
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
        if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
        let mask = null;
        if (masked) { if (b.length < off + 4) return; mask = b.subarray(off, off + 4); off += 4; }
        if (b.length < off + len) return;
        let payload = b.subarray(off, off + len);
        if (mask) { payload = Buffer.from(payload); for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]; }
        state.buffer = b.subarray(off + len);
        if (opcode === 9) { sendRaw(10, payload); continue; }
        if (opcode === 8) { socket.end(); return; }
        if (opcode === 1 || opcode === 2) {
          if (fin) state.handler?.(payload.toString('utf8'));
          else { state.frag = payload; }
          continue;
        }
        if (opcode === 0) {
          const acc = state.frag ? Buffer.concat([state.frag, payload]) : payload;
          if (fin) { state.frag = null; state.handler?.(acc.toString('utf8')); }
          else state.frag = acc;
          continue;
        }
      }
    };
    socket.on('data', (chunk) => {
      if (!state.handshaken) {
        const idx = chunk.toString('latin1').indexOf('\r\n\r\n');
        if (idx === -1) return;
        state.handshaken = true;
        state.buffer = Buffer.concat([state.buffer, chunk.subarray(idx + 4)]);
        state.onOpen();
      } else {
        state.buffer = Buffer.concat([state.buffer, chunk]);
      }
      feed();
    });
    resolve({
      opened,
      set onMessage(fn) { state.handler = fn; },
      send: (str) => sendRaw(1, str),
      close: () => socket.end(),
    });
  });
}

let ws;
let nextId = 1;
const pending = new Map();

function rpc(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error(`timeout: ${method}`)); }
    }, 15000);
  });
}

async function evalJs(expression) {
  const r = await rpc('Runtime.evaluate', { expression, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval error');
  return r.result?.value;
}

async function shot(file) {
  const r = await rpc('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
}

async function main() {
  const list = JSON.parse(await httpGet('http://127.0.0.1:9222/json'));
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
    }
  };
  await rpc('Page.enable');

  // точное приёмочное окно 1280×900
  await rpc('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 900, deviceScaleFactor: 1, mobile: false,
  });
  await rpc('Page.navigate', { url: 'http://127.0.0.1:5199/' });
  await sleep(2000);

  const vp = await evalJs('JSON.stringify({w: innerWidth, h: innerHeight, dpr: devicePixelRatio})');
  console.log('viewport:', vp);

  // геометрия ключевых узлов в 1280×900
  const geo = await evalJs(`JSON.stringify(((sel) => {
    const r = {};
    for (const [name, s] of sel) {
      const el = document.querySelector(s);
      if (!el) { r[name] = null; continue; }
      const b = el.getBoundingClientRect();
      r[name] = [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
    }
    return r;
  })([
    ['header-zone', '.zone--header'],
    ['brand', '.brand'],
    ['controls', '.header-controls'],
    ['accent-trigger', '.accent-trigger'],
    ['inspector-zone', '.zone--inspector'],
    ['scene-zone', '.zone--scene'],
    ['scene-canvas', '.scene-canvas'],
    ['telemetry-zone', '.zone--telemetry'],
    ['dock-zone', '.zone--dock'],
    ['dock', '.dock'],
    ['dock-sliders', '.dock-sliders'],
    ['slider1', '.dock-slider:nth-child(1)'],
    ['dock-presets', '.dock-presets'],
    ['dock-sound', '.dock-sound'],
  ]))`).then((s) => JSON.parse(s));
  console.log('geometry @1280x900:', JSON.stringify(geo, null, 1));

  // светлая тема: атрибут против computed
  await evalJs(`document.querySelector('[data-testid=theme-toggle]').click()`);
  await sleep(400);
  const lightProbe = await evalJs(`JSON.stringify({
    attr: document.documentElement.getAttribute('data-theme'),
    bodyBg: getComputedStyle(document.body).backgroundColor,
    zoneBg: getComputedStyle(document.querySelector('.zone--header')).backgroundColor,
    panelVar: getComputedStyle(document.documentElement).getPropertyValue('--panel').trim(),
    canvasBgVar: getComputedStyle(document.documentElement).getPropertyValue('--canvas-bg').trim(),
    sceneCanvasStyleBg: getComputedStyle(document.querySelector('.scene-canvas')).backgroundColor,
    inlineStyleHtml: document.documentElement.getAttribute('style') || '',
  })`).then((s) => JSON.parse(s));
  console.log('light probe:', JSON.stringify(lightProbe, null, 1));
  await shot('qnc_light2.png');

  await evalJs(`document.querySelector('[data-testid=theme-toggle]').click()`);
  await sleep(400);
  await shot('qnc_dark2.png');

  ws.close();
  process.exit(0);
}

main().catch((e) => { console.error('PROBE ERROR:', e); process.exit(1); });
