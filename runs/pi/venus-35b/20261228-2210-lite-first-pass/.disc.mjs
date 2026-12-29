import { chromium } from 'playwright-core';
const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
await p.goto('http://127.0.0.1:5178/', { waitUntil: 'networkidle' });
await p.waitForFunction(() => !!window.__qnc);
await p.evaluate(() => window.__qnc.engine.setTopology('disc'));
await p.waitForTimeout(1500);
console.log(JSON.stringify(await p.evaluate(() => {
  const e = window.__qnc.engine;
  let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9;
  for (let i=0;i<e.count;i++){minX=Math.min(minX,e.baseB[i*3]);maxX=Math.max(maxX,e.baseB[i*3]);minY=Math.min(minY,e.baseB[i*3+1]);maxY=Math.max(maxY,e.baseB[i*3+1]);}
  let sminX=1e9,smaxX=-1e9,sminY=1e9,smaxY=-1e9;
  for (let i=0;i<e.count;i++){sminX=Math.min(sminX,e.sx[i]);smaxX=Math.max(smaxX,e.sx[i]);sminY=Math.min(sminY,e.sy[i]);smaxY=Math.max(smaxY,e.sy[i]);}
  return { base: [minX,maxX,minY,maxY], screen: [sminX,smaxX,sminY,smaxY], tiltX: e.tiltX, tiltZ: e.tiltZ, morph: e.morphT, count: e.count };
})));
await b.close();
