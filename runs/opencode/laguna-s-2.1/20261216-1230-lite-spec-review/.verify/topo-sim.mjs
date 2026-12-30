// Симуляция 14 генераторов топологий: bbox, центр, сплющенность, доля зоны после проекции.
// Проекция как в SceneCanvas: s = (W/2)*SCALE/(camZ+z), потом поворот камеры (tilt, вращение Y).
const SCALE = 1.9, CAMZ = 4;
const TILT = { sphere:0.3, torus:0.8, disc:1.2, helix:0.0, bundle:0.0, 'bundle-broken':0.6,
  'fractal-tree':0.5, 'fractal-shell':0.4, 'fractal-snowflake':0.3, 'fractal-tetra':0.6,
  'shard-field':0.5, vortex:1.0, 'lattice-cube':0.6, nebula:0.4 };

// ── Генераторы (копия из SceneCanvas.tsx, n=150) ──
function fibonacciSphere(n){const p=[],phi=Math.PI*(3-Math.sqrt(5));for(let i=0;i<n;i++){const y=1-(i/(n-1))*2,r=Math.sqrt(1-y*y);p.push([Math.cos(phi*i)*r,y,Math.sin(phi*i)*r]);}return p;}
function torusPoints(n){const R=0.6,r=0.25,p=[];for(let i=0;i<n;i++){const t1=(i/n)*Math.PI*2,t2=((i/n)*37)%(Math.PI*2);p.push([(R+r*Math.cos(t1))*Math.cos(t2),r*Math.sin(t1),(R+r*Math.cos(t1))*Math.sin(t2)]);}return p;}
function discSpiral(n){const p=[];for(let i=0;i<n;i++){const f=i/n,r=Math.sqrt(f),a=f*Math.PI*2*5.3;p.push([Math.cos(a)*r,0,Math.sin(a)*r]);}return p;}
function doubleHelix(n){const p=[];for(let i=0;i<n;i++){const t=(i/n)*Math.PI*6,strand=i%2===0?1:-1;p.push([Math.cos(t)*0.5,Math.sin(t)*strand*0.1,t/(Math.PI*3)]);}return p;}
function bundlePoints(n){const p=[];for(let i=0;i<n;i++){const t=i/n,z=(t-0.5)*1.8,a=t*Math.PI*2*4,r=0.12*(0.8+0.4*Math.sin(t*Math.PI));p.push([Math.cos(a)*r,Math.sin(a)*r,z]);}return p;}
function bundleBrokenPoints(n){const seg=5,per=Math.max(1,Math.floor(n/seg)),p=[];for(let s=0;s<seg;s++){const z0=(s/seg-0.5)*1.8,z1=((s+1)/seg-0.5)*1.8,off=((s*0.7)%1-0.5)*0.5;for(let i=0;i<per;i++){const t=i/per,z=z0+(z1-z0)*t,a=t*Math.PI*2*4,r=0.1*(0.8+0.4*Math.sin(t*Math.PI));p.push([Math.cos(a)*r+off,Math.sin(a)*r,z]);}if(s<seg-1)p.push([off,off,z1]);}while(p.length<n)p.push([0,0,0]);return p.slice(0,n);}
function vortexPoints(n){const p=[];for(let i=0;i<n;i++){const t=i/n,r=0.7*(1-t*0.8),a=t*Math.PI*2*5,z=(t-0.5)*1.5;p.push([Math.cos(a)*r,Math.sin(a)*r,z]);}return p;}
function fractalTreePoints(n){const p=[];let rem=n;function br(pos,dir,len,d){if(d<=0||rem<=0)return;p.push([...pos]);rem--;const nl=len*0.6;for(let b=0;b<3;b++){const a=(b-1)*0.45,dx=dir[0]*Math.cos(a)-dir[1]*Math.sin(a),dy=dir[0]*Math.sin(a)+dir[1]*Math.cos(a);br([pos[0]+dx*nl,pos[1]+dy*nl,pos[2]],[dx,dy,0],nl,d-1);}}br([0,-0.8,0],[0,1,0],0.5,5);while(p.length<n)p.push([0,0,0]);return p.slice(0,n);}
function fractalShellPoints(n){const p=[],sh=4,per=Math.max(1,Math.floor(n/sh)),phi=Math.PI*(3-Math.sqrt(5));for(let s=0;s<sh;s++){const r=0.7*(1-s*0.22);for(let i=0;i<per;i++){const y=1-(i/(per-1))*2,rad=Math.sqrt(1-y*y);p.push([Math.cos(phi*i)*rad*r,y*r,Math.sin(phi*i)*rad*r]);}}while(p.length<n)p.push([0,0,0]);return p.slice(0,n);}
function fractalSnowflakePoints(n){const p=[];let rem=n;function arm(st,dir,len,d){if(d<=0||rem<=0)return;p.push([...st]);rem--;const nl=len*0.45;for(let b=0;b<2;b++){const a=b===0?0.35:-0.35,dx=dir[0]*Math.cos(a)-dir[1]*Math.sin(a),dy=dir[0]*Math.sin(a)+dir[1]*Math.cos(a);arm([st[0]+dx*nl,st[1]+dy*nl,0],[dx,dy,0],nl,d-1);st=[st[0]+dir[0]*nl,st[1]+dir[1]*nl,0];}}for(let a=0;a<6;a++)arm([0,0,0],[Math.cos(a*Math.PI/3),Math.sin(a*Math.PI/3),0],0.6,4);while(p.length<n)p.push([0,0,0]);return p.slice(0,n);}
function fractalTetraPoints(n){const p=[];let rem=n;const s3=1/Math.sqrt(3),v1=[0.7,0,-0.7*s3],v2=[-0.7,0,-0.7*s3],v3=[0,0.7,0.7*s3],v4=[0,-0.7,0.7*s3];const mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];function tet(a,b,c,d,dep){if(dep<=0||rem<=0){if(rem>0){p.push([...a]);rem--;}return;}const m12=mid(a,b),m13=mid(a,c),m14=mid(a,d),m23=mid(b,c),m24=mid(b,d),m34=mid(c,d);tet(a,m12,m13,m14,dep-1);tet(b,m12,m23,m24,dep-1);tet(c,m13,m23,m34,dep-1);tet(d,m14,m24,m34,dep-1);}tet(v1,v2,v3,v4,4);while(p.length<n)p.push([0,0,0]);return p.slice(0,n);}
function shardFieldPoints(n){const p=[],sh=6,per=Math.max(1,Math.floor(n/sh));let seed=42;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};for(let s=0;s<sh;s++){const cx=(s/sh*2-1)*0.6,cy=(((s*0.7)%1)*2-1)*0.5,cz=(((s*1.3)%1)*2-1)*0.5;for(let i=0;i<per;i++){const r=0.08*Math.sqrt(rnd()),a=rnd()*Math.PI*2;p.push([cx+Math.cos(a)*r,cy+Math.sin(a)*r,cz+(rnd()-0.5)*0.1]);}}while(p.length<n)p.push([0,0,0]);return p.slice(0,n);}
function latticeCubePoints(n){const p=[],side=Math.ceil(Math.cbrt(n));for(let i=0;i<side&&p.length<n;i++)for(let j=0;j<side&&p.length<n;j++)for(let k=0;k<side&&p.length<n;k++)p.push([(i/(side-1)-0.5)*1.4,(j/(side-1)-0.5)*1.4,(k/(side-1)-0.5)*1.4]);return p;}
function nebulaPoints(n){const p=[];for(let i=0;i<n;i++){const u=Math.random(),v=Math.random(),r=0.7*Math.pow(u,2.5),th=Math.acos(2*u-1),ph=v*Math.PI*2;p.push([r*Math.sin(th)*Math.cos(ph),r*Math.cos(th),r*Math.sin(th)*Math.sin(ph)]);}return p;}
const GEN = { sphere:fibonacciSphere, torus:torusPoints, disc:discSpiral, helix:doubleHelix,
  bundle:bundlePoints, 'bundle-broken':bundleBrokenPoints, vortex:vortexPoints, 'fractal-tree':fractalTreePoints,
  'fractal-shell':fractalShellPoints, 'fractal-snowflake':fractalSnowflakePoints, 'fractal-tetra':fractalTetraPoints,
  'shard-field':shardFieldPoints, 'lattice-cube':latticeCubePoints, nebula:nebulaPoints };

// ── Проекция как в приложении: tilt X, вращение Y (angleY — снимок для 10 «секунд» работы) ──
function render3d(pts, tilt, angleY){
  const cx=Math.cos(tilt),sx=Math.sin(tilt),cy=Math.cos(angleY),sy=Math.sin(angleY);
  return pts.map(p=>{
    const ry=[cy*p[0]-sy*p[2],p[1],sy*p[0]+cy*p[2]];
    return [ry[0],cx*ry[1]-sx*ry[2],sx*ry[1]+cx*ry[2]];
  });
}
function bbox(pts){ // в мировых координатах после поворота
  const m=[Infinity,Infinity,Infinity],M=[-Infinity,-Infinity,-Infinity];
  for(const p of pts)for(let a=0;a<3;a++){m[a]=Math.min(m[a],p[a]);M[a]=Math.max(M[a],p[a]);}
  return {min:m,max:M,center:[(m[0]+M[0])/2,(m[1]+M[1])/2,(m[2]+M[2])/2],size:[M[0]-m[0],M[1]-m[1],M[2]-m[2]]};
}
// Экранный bbox: проекция x*s, y*s; зона 646x780 (как в acceptance 1280x900)
function screenBBox(world, W=646, H=780){
  let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9;
  for(const p of world){
    const s=(W/2)*SCALE/(CAMZ+p[2]);
    const x=p[0]*s,y=p[1]*s;
    minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
  }
  return {minX,maxX,minY,maxY,cx:(minX+maxX)/2,cy:(minY+maxY)/2,w:maxX-minX,h:maxY-minY};
}
console.log('topo          | 3D центр (x,y,z)          | экран: центр (px)   | экран W×H   | W/H   | % зоны');
for(const [id,gen] of Object.entries(GEN)){
  const pts=gen(150);
  const tilt=TILT[id]??0.3;
  const angY=0.003*1*60*5; // ~5 сек работы приложения при speed 1
  const world=render3d(pts,tilt,angY);
  const b3=bbox(pts), sb=screenBBox(world);
  const pct=Math.max(sb.w,sb.h)/646*100;
  const flag=(Math.abs(sb.cx)>40||Math.abs(sb.cy)>40||pct<40||pct>75)?'  ← ПРОБЛЕМА':'';
  console.log(`${id.padEnd(13)}| (${b3.center.map(v=>v.toFixed(2)).join(', ')}) | (${sb.cx.toFixed(0)}, ${sb.cy.toFixed(0)}) | ${sb.w.toFixed(0)}×${sb.h.toFixed(0)} | ${(sb.w/sb.h).toFixed(2)} | ${pct.toFixed(0)}%${flag}`);
}
