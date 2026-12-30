import net from 'node:net';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';

const DBG = 'http://127.0.0.1:9222';
const APP = 'http://127.0.0.1:5199/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const httpGet = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => resolve(d));
      })
      .on('error', reject);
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

    const state = { buffer: Buffer.alloc(0), frag: null, fragOp: 0, handler: null, handshaken: false };
    const openedPromise = new Promise((res) => { state.onOpen = res; });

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
          sendRaw(10, payload); // ping → pong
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
            state.fragOp = opcode;
          }
          continue;
        }
        if (opcode === 0) {
          // continuation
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
        if (idx === -1) return; // ждём конец рукопожатия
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

// ── драйвер ──────────────────────────────────────────────────────────────────

let ws;
let nextId = 1;
const pending = new Map();
const evals = [];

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
    }, 15000);
  });
}

async function evalJs(expression) {
  const r = await rpc('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval error');
  return r.result?.value;
}

const q = (sel) => `document.querySelector('${sel}')`;

async function shot(file) {
  const r = await rpc('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
}

const ok = [];
const check = (name, cond) => ok.push(`${cond ? 'OK  ' : 'FAIL'} ${name}`);

async function main() {
  const list = JSON.parse(await httpGet(`${DBG}/json`));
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
  await rpc('Runtime.enable');
  // приёмочное окно (ARCHITECTURE §1.1): ровно 1280×900
  await rpc('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await rpc('Page.navigate', { url: APP });
  await sleep(1800); // данные, стор, первые кадры rAF

  // патч AudioContext до любых кликов (проверка «звук только по жесту»)
  await evalJs(
    'window.__ctxCount = 0; window.OrigAC = window.AudioContext;' +
      'window.AudioContext = class extends window.OrigAC { constructor(...a){ super(...a); window.__ctxCount++; } };',
  );

  const chrome = () =>
    evalJs(
      `JSON.stringify({
        theme: document.documentElement.getAttribute('data-theme'),
        accent: document.documentElement.getAttribute('data-accent'),
        accentVar: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
        accentRgb: getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim(),
        toggleLabel: ${q('[data-testid=theme-toggle]')}.textContent.trim(),
        uptime: ${q('.uptime-value')}.textContent,
        sound: ${q('[data-testid=sound-toggle]')}.getAttribute('aria-pressed'),
        ctxCount: window.__ctxCount,
        sliderValues: [...document.querySelectorAll('.slider-value')].map(e => e.textContent),
        selNodes: document.querySelectorAll('[data-testid=node-row][data-selected="true"]').length,
        eqCaption: ${q('[data-testid=eq-caption]')}.textContent,
        presetActive: ${q('[data-testid=preset-button].is-active')}.dataset.presetId,
        scrollThumb: getComputedStyle(document.documentElement).getPropertyValue('--scroll-thumb').trim(),
      })`,
    ).then((s) => JSON.parse(s));

  let c = await chrome();
  console.log('INITIAL', JSON.stringify(c));
  check('старт: тема dark', c.theme === 'dark');
  check('старт: акцент auto → циан пресета', c.accent === 'auto' && c.accentVar === '#00f0ff');
  check('старт: кнопка темы «☀ light»', c.toggleLabel === '☀ light');
  check('старт: слайдеры эталона calm (1.00x/55%/1.2Hz/150)', JSON.stringify(c.sliderValues) === JSON.stringify(['1.00x', '55%', '1.2 Hz', '150']));
  check('старт: выбранных узлов 0', c.selNodes === 0);
  check('старт: звук ВЫКЛ и контекста нет', c.sound === 'false' && c.ctxCount === 0);
  await shot('qnc_dark.png');

  // живой UPTIME: два замера с зазором
  const up1 = c.uptime;
  await sleep(2100);
  c = await chrome();
  check(`UPTIME тикает (${up1} → ${c.uptime})`, c.uptime !== up1 && /^00:00:\d{2}$/.test(c.uptime));

  // тема: dark → light → dark
  await evalJs(`${q('[data-testid=theme-toggle]')}.click()`);
  await sleep(450);
  c = await chrome();
  check('клик темы: data-theme=light', c.theme === 'light');
  check('клик темы: кнопка «☾ dark»', c.toggleLabel === '☾ dark');
  check('клик темы: акцент-переменная жива', c.accentVar === '#00f0ff');
  await shot('qnc_light.png');
  const storedTheme = await evalJs("localStorage.getItem('theme')");
  check('тема запомнена в localStorage', storedTheme === 'light');
  await evalJs(`${q('[data-testid=theme-toggle]')}.click()`);
  await sleep(300);
  c = await chrome();
  check('обратный клик: снова dark', c.theme === 'dark' && c.toggleLabel === '☀ light');

  // выпадашка акцента: открыть, выбрать магенту
  await evalJs(`${q('[data-testid=accent-select]')}.click()`);
  await sleep(120);
  const menuOpen = await evalJs(
    `JSON.stringify({
       open: !!document.querySelector('.accent-menu'),
       options: [...document.querySelectorAll('[role=option]')].length,
       expanded: ${q('[data-testid=accent-select]')}.getAttribute('aria-expanded'),
     })`,
  ).then((s) => JSON.parse(s));
  check('выпадашка: aria-expanded=true, 7 опций', menuOpen.open && menuOpen.options === 7 && menuOpen.expanded === 'true');
  await shot('qnc_menu.png');
  await evalJs(`${q('[data-accent-id=magenta]')}.click()`);
  await sleep(350);
  c = await chrome();
  check('акцент magenta: html-атрибут и переменная', c.accent === 'magenta' && c.accentVar === '#ff0055' && c.accentRgb === '255,0,85');
  const dotColor = await evalJs(
    `getComputedStyle(${q('[data-testid=accent-dot]')}).backgroundColor`,
  );
  check('точка акцента перекрасилась', dotColor === 'rgb(255, 0, 85)');
  const storedAccent = await evalJs("localStorage.getItem('accent')");
  check('акцент запомнен в localStorage', storedAccent === 'magenta');

  // выбор узла: строка + приборы, повторный клик снимает
  await evalJs(`${q('[data-testid=node-row][data-node-id=NX-01]')}.click()`);
  await sleep(250);
  c = await chrome();
  check('клик узла: 1 выбран, SEL 1', c.selNodes === 1 && c.eqCaption.includes('SEL 1'));
  await evalJs(`${q('[data-testid=node-row][data-node-id=NX-03]')}.click()`);
  await sleep(250);
  c = await chrome();
  check('мультивыбор: 2 выбрано, SEL 2', c.selNodes === 2 && c.eqCaption.includes('SEL 2'));
  await evalJs(`${q('[data-testid=node-row][data-node-id=NX-01]')}.click()`);
  await sleep(250);
  c = await chrome();
  check('повторный клик снял NX-01', c.selNodes === 1);
  await evalJs(`${q('[data-testid=node-row][data-node-id=NX-03]')}.click()`);
  await sleep(250);

  // пресет: synaptic-storm — слайдеры едут, акцент авто не задет (ручной magenta)
  await evalJs(`${q('[data-testid=preset-button][data-preset-id=synaptic-storm]')}.click()`);
  await sleep(400);
  c = await chrome();
  check(
    'пресет storm: слайдеры 2.40x/85%/3.2Hz, активна кнопка',
    JSON.stringify(c.sliderValues) === JSON.stringify(['2.40x', '85%', '3.2 Hz', '150']) && c.presetActive === 'synaptic-storm',
  );
  check('пресет не трогает ручной акцент', c.accent === 'magenta' && c.accentVar === '#ff0055');
  check('пресет узлы не выбирает', c.selNodes === 0);

  // «Авто (по пресету)» возвращает акцент пресета (storm → магента; тут уже magenta, проверим на overclock)
  await evalJs(`${q('[data-testid=preset-button][data-preset-id=core-overclock]')}.click()`);
  await sleep(400);
  c = await chrome();
  check(
    'пресет overclock: 3.00x/100%/4.5Hz',
    JSON.stringify(c.sliderValues) === JSON.stringify(['3.00x', '100%', '4.5 Hz', '150']) && c.presetActive === 'core-overclock',
  );
  await evalJs(`${q('[data-testid=accent-select]')}.click()`);
  await sleep(120);
  await evalJs(`${q('[data-accent-id=auto]')}.click()`);
  await sleep(350);
  c = await chrome();
  check('«Авто» возвращает акцент активного пресета (янтарь)', c.accent === 'auto' && c.accentVar === '#ff8a00');

  // слайдер: движение меняет значение (нативный сеттер + событие)
  await evalJs(
    `const i = ${q('[data-testid=slider-rotation]')};
     const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
     set.call(i, '0.55'); i.dispatchEvent(new Event('input', {bubbles:true}));`,
  );
  await sleep(250);
  c = await chrome();
  check('слайдер скорости: значение 0.55x', c.sliderValues[0] === '0.55x');
  await evalJs(
    `const i2 = ${q('[data-testid=slider-particles]')};
     const set2 = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
     set2.call(i2, '400'); i2.dispatchEvent(new Event('input', {bubbles:true}));`,
  );
  await sleep(250);
  c = await chrome();
  check('слайдер частиц: значение 400', c.sliderValues[3] === '400');

  // звук: жест по кнопке, повторный клик выключает
  await evalJs(`${q('[data-testid=sound-toggle]')}.click()`);
  await sleep(400);
  c = await chrome();
  check('звук: aria-pressed=true, контекст создан по жесту', c.sound === 'true' && c.ctxCount === 1);
  await evalJs(`${q('[data-testid=sound-toggle]')}.click()`);
  await sleep(400);
  c = await chrome();
  check('звук: повторный клик выключил (aria-pressed=false)', c.sound === 'false');

  // финальный кадр: overclock + авто-акцент, слайдеры уехали
  await shot('qnc_overclock.png');
  c = await chrome();
  console.log('FINAL', JSON.stringify(c));
  await shot('qnc_final.png');

  console.log('\n── итог проклика ──');
  const fails = ok.filter((s) => s.startsWith('FAIL')).length;
  ok.forEach((s) => console.log(s));
  console.log(`\n${ok.length - fails}/${ok.length} проверок пройдено`);
  ws.close();
  process.exit(fails === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('SMOKE ERROR:', e);
  ws?.close();
  process.exit(1);
});
void 0;
