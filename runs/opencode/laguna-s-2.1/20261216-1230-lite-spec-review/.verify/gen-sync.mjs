// Сверка генераторов SceneCanvas.tsx с topo-sim3.mjs: извлекаем TS-функции, снимаем типы, сравниваем bbox.
import { readFileSync } from 'node:fs';
const src = readFileSync('src/components/SceneCanvas.tsx', 'utf8');
const start = src.indexOf('const CAMERA_TILT');
const end = src.indexOf('/** Сборщик топологий');
let seg = src.slice(start, end);
seg = seg
  .replace(/: Record<string, number>/g, '')
  .replace(/: \[number, number, number\] \|\s*\n?\s*null/g, '')
  .replace(/: \[number, number, number\]/g, '')
  .replace(/as P3/g, '')
  .replace(/: P3\[\]/g, '')
  .replace(/: P3/g, '')
  .replace(/: number/g, '')
  .replace(/: void/g, '');
const fn = new Function(seg + '\nreturn { CAMERA_TILT, TOPO_SCALE, normalizeTopology, fibonacciSphere, torusPoints, discSpiral, doubleHelix, bundlePoints, bundleBrokenPoints, vortexPoints, fractalTreePoints, fractalShellPoints, fractalSnowflakePoints, fractalTetraPoints, shardFieldPoints, latticeCubePoints, nebulaPoints };');
const C = fn();
// сим-версии: читаем topo-sim3.mjs и извлекаем тела функций так же
const sim = readFileSync('.verify/topo-sim3.mjs', 'utf8');
const simStart = sim.indexOf('const PHI');
const simEnd = sim.indexOf('function normalize');
let simSeg = sim.slice(simStart, simEnd);
const simFn = new Function(simSeg + '\nreturn { fibonacciSphere, torusPoints, discSpiral, doubleHelix, bundlePoints, bundleBrokenPoints, vortexPoints, fractalTreePoints, fractalShellPoints, fractalSnowflakePoints, fractalTetraPoints, shardFieldPoints, latticeCubePoints, nebulaPoints };');
const S = simFn();
const TILT_SIM = { sphere:0.3, torus:0.8, disc:1.2, helix:1.25, bundle:1.2, 'bundle-broken':1.2, 'fractal-tree':0.5, 'fractal-shell':0.4, 'fractal-snowflake':0.3, 'fractal-tetra':0.6, 'shard-field':0.5, vortex:1.15, 'lattice-cube':0.6, nebula:0.4 };
const W = 646, SCALE = 1.9, CAMZ = 4;
function bboxPct(pts, tilt){
  const cx=Math.cos(tilt),sx=Math.sin(tilt);
  let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9;
  const cy=Math.cos(0.4),sy=Math.sin(0.4);
  for(const p of pts){
    const ry=[cy*p[0]-sy*p[2],p[1],sy*p[0]+cy*p[2]];
    const r2=[ry[0],cx*ry[1]-sx*ry[2],sx*ry[1]+cx*ry[2]];
    const s=(W/2)*SCALE/(CAMZ+r2[2]);
    const x=r2[0]*s,y=r2[1]*s;
    if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;
  }
  return Math.max(maxX-minX,maxY-minY)/W*100;
}
let bad = 0;
for (const id of Object.keys(S)) {
  const rawC = C[id](150), rawS = S[id](150);
  const normC = C.normalizeTopology(rawC, C.TOPO_SCALE[id] ?? 1.14);
  const normS = S['normalize'] ? null : null;
  // сим-нормализация повторена здесь (та же математика)
  const norm = (pts, tr) => {
    const m=[Infinity,Infinity,Infinity],M=[-Infinity,-Infinity,-Infinity];
    for(const p of pts)for(let a=0;a<3;a++){if(p[a]<m[a])m[a]=p[a];if(p[a]>M[a])M[a]=p[a];}
    const c=[(m[0]+M[0])/2,(m[1]+M[1])/2,(m[2]+M[2])/2];
    let mx=0.001;for(const p of pts)mx=Math.max(mx,Math.hypot(p[0]-c[0],p[1]-c[1],p[2]-c[2]));
    const k=tr/mx;
    return pts.map(p=>[(p[0]-c[0])*k,(p[1]-c[1])*k,(p[2]-c[2])*k]);
  };
  const nS = norm(rawS, C.TOPO_SCALE[id] ?? 1.14);
  const tilt = TILT_SIM[id] ?? 0.3;
  const pC = bboxPct(normC, tilt), pS = bboxPct(nS, tilt);
  const drift = Math.abs(pC - pS);
  const status = drift < 0.5 ? 'ok' : 'DRIFT';
  if (drift >= 0.5) bad++;
  console.log(`${id.padEnd(16)} comp=${pC.toFixed(1)}% sim=${pS.toFixed(1)}% ${status}`);
}
console.log(bad === 0 ? 'gen-sync: OK' : `gen-sync: ${bad} DRIFT`);
