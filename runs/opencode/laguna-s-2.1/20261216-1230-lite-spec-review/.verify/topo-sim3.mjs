// v3: генераторы по spec/MATH.md §6 (морфология) + боковые ракурсы для осевых форм.
// Медиана экранного bbox за оборот камеры → пер-топологический множитель под окно 50–60%.
const SCALE = 1.9, CAMZ = 4, W = 646;
const TILT = { sphere:0.3, torus:0.8, disc:1.2, helix:1.25, bundle:1.2, 'bundle-broken':1.2,
  'fractal-tree':0.5, 'fractal-shell':0.4, 'fractal-snowflake':0.3, 'fractal-tetra':0.6,
  'shard-field':0.5, vortex:1.15, 'lattice-cube':0.6, nebula:0.4 };
const PHI = Math.PI * (3 - Math.sqrt(5)); // 2.4005… золотой угол

function fibonacciSphere(n){const p=[],phi=PHI;for(let i=0;i<n;i++){const y=1-(i/(n-1))*2,r=Math.sqrt(1-y*y);p.push([Math.cos(phi*i)*r,y,Math.sin(phi*i)*r]);}return p;}
function torusPoints(n){const R=0.62,r=0.27,p=[];const NT=6,NR=Math.max(3,Math.ceil(n/NT));for(let i=0;i<n;i++){const ir=i%NR,it=Math.floor(i/NR)%NT,a=(ir/NR)*Math.PI*2,b=(it/NT)*Math.PI*2;const ring=R+r*Math.cos(b);p.push([ring*Math.cos(a),r*Math.sin(b),ring*Math.sin(a)]);}return p;}
function discSpiral(n){const p=[];for(let i=0;i<n;i++){const f=i/(n-1),r=f,a=f*Math.PI*2*1.618;p.push([Math.cos(a)*r,0,Math.sin(a)*r]);}return p;}
function doubleHelix(n){const p=[];for(let i=0;i<n;i++){const t=(i/n)*Math.PI*6,strand=i%2===0?0:Math.PI,a=t+strand;p.push([Math.cos(a)*0.5,Math.sin(a)*0.5,t/(Math.PI*3)-1]);}return p;}
function bundlePoints(n){const p=[];for(let i=0;i<n;i++){const t=i/n,z=(t-0.5)*1.1,a=t*Math.PI*2*4,r=0.26*(0.8+0.4*Math.sin(t*Math.PI));p.push([Math.cos(a)*r,Math.sin(a)*r,z]);}return p;}
function bundleBrokenPoints(n){const seg=5,per=Math.max(1,Math.floor(n/seg)),p=[];for(let s=0;s<seg;s++){const z0=(s/seg-0.5)*1.1,z1=((s+1)/seg-0.5)*1.1,off=((s*0.7)%1-0.5)*0.5;for(let i=0;i<per;i++){const t=i/per,z=z0+(z1-z0)*t,a=t*Math.PI*2*4,r=0.24*(0.8+0.4*Math.sin(t*Math.PI));p.push([Math.cos(a)*r+off,Math.sin(a)*r,z]);}if(s<seg-1)p.push([off,off,z1]);}while(p.length<n)p.push([0,0,0]);return p.slice(0,n);}
function vortexPoints(n){const p=[];for(let i=0;i<n;i++){const t=i/(n-1),r=0.55*(1-t*0.85),a=t*Math.PI*2*6,z=(t-0.5)*2.2;p.push([Math.cos(a)*r,Math.sin(a)*r,z]);}return p;}
function fractalTreePoints(n){const p=[];let rem=n;function br(pos,dir,len,d){if(d<=0||rem<=0)return;p.push([...pos]);rem--;const nl=len*0.6;for(let b=0;b<3;b++){const a=(b-1)*0.35,dx=dir[0]*Math.cos(a)-dir[1]*Math.sin(a),dy=dir[0]*Math.sin(a)+dir[1]*Math.cos(a);br([pos[0]+dx*nl,pos[1]+dy*nl,pos[2]],[dx,dy,0],nl,d-1);}}br([0,-0.8,0],[0,1,0],0.5,5);const trunkExtra=p.length;while(p.length<n){const f=(p.length-trunkExtra)/(n-trunkExtra);p.push([0,-0.8+0.8*f,0]);}return p;}
function fractalShellPoints(n){const p=[];const radii=[0.7,0.35,0.175,0.09],fr=[0.5,0.25,0.15,0.1];let idx=0;for(let s=0;s<4;s++){const cnt=Math.max(4,Math.round(n*fr[s])),r=radii[s],phi=PHI;for(let i=0;i<cnt&&idx<n;i++,idx++){const y=1-(i/(cnt-1))*2,rad=Math.sqrt(1-y*y);p.push([Math.cos(phi*i)*rad*r,y*r,Math.sin(phi*i)*rad*r]);}}while(p.length<n)p.push([0,0,0]);return p.slice(0,n);}
function fractalSnowflakePoints(n){const p=[];let rem=n;function arm(st,dir,len,d){if(d<=0||rem<=0)return;p.push([...st]);rem--;const nl=len*0.45;for(let b=0;b<2;b++){const a=b===0?0.35:-0.35,dx=dir[0]*Math.cos(a)-dir[1]*Math.sin(a),dy=dir[0]*Math.sin(a)+dir[1]*Math.cos(a);arm([st[0]+dx*nl,st[1]+dy*nl,0],[dx,dy,0],nl,d-1);st=[st[0]+dir[0]*nl,st[1]+dir[1]*nl,0];}}for(let a=0;a<6;a++)arm([0,0,0],[Math.cos(a*Math.PI/3),Math.sin(a*Math.PI/3),0],0.6,4);while(p.length<n)p.push([0,0,0]);return p.slice(0,n);}
function fractalTetraPoints(n){const p=[];let rem=n;const s3=1/Math.sqrt(3),v1=[0.7,0,-0.7*s3],v2=[-0.7,0,-0.7*s3],v3=[0,0.7,0.7*s3],v4=[0,-0.7,0.7*s3];const mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];function tet(a,b,c,d,dep){if(dep<=0||rem<=0){if(rem>0){p.push([...a]);rem--;}return;}const m12=mid(a,b),m13=mid(a,c),m14=mid(a,d),m23=mid(b,c),m24=mid(b,d),m34=mid(c,d);tet(a,m12,m13,m14,dep-1);tet(b,m12,m23,m24,dep-1);tet(c,m13,m23,m34,dep-1);tet(d,m14,m24,m34,dep-1);}tet(v1,v2,v3,v4,4);while(p.length<n)p.push([0,0,0]);return p.slice(0,n);}
function latticeBox(n){ // a·b·c = n (кубичность), иначе a×a×c с частичным верхним слоем
  let best=null;
  for(let a=Math.floor(Math.cbrt(n))+1;a>=2;a--){ if(n%a) continue; const m=n/a;
    for(let b=a;b<=m;b++){ if(m%b) continue; const c=m/b; if(c<b||c/b>2.6) continue;
      const q=a/b*b/c; if(!best||q>best.q) best={a,b,c,q}; } }
  if(best) return {dims:[best.a,best.c?best.b:best.b,best.c],exact:true,box:[best.a,best.b,best.c]};
  const a=Math.max(2,Math.round(Math.cbrt(n))), c=Math.ceil(n/(a*a)); return {dims:[a,a,c],exact:false,box:[a,a,c]};
}
function latticeCubePoints(n){const {box}=latticeBox(n);const [A,B,C]=box,p=[];
  for(let k=0;k<C&&p.length<n;k++)for(let j=0;j<B&&p.length<n;j++)for(let i=0;i<A&&p.length<n;i++)
    p.push([(i-(A-1)/2),(j-(B-1)/2),(k-(C-1)/2)]);
  return p;}
function shardFieldPoints(n){const p=[],sh=9,R=0.55,cr=0.18;let seed=42;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
  const cs=[];for(let s=0;s<sh;s++){const y=1-(2*s+1)/sh,r=Math.sqrt(1-y*y),g=PHI*s;cs.push([r*Math.cos(g)*R,y*R,r*Math.sin(g)*R]);}
  for(const c of cs)for(let i=0;i<Math.floor(n/sh);i++){const rr=cr*Math.cbrt(rnd()),th=Math.acos(2*rnd()-1),ph=rnd()*Math.PI*2;
    p.push([c[0]+rr*Math.sin(th)*Math.cos(ph),c[1]+rr*Math.cos(th),c[2]+rr*Math.sin(th)*Math.sin(ph)]);}
  while(p.length<n){const c=cs[Math.floor(rnd()*sh)];const rr=cr*Math.cbrt(rnd()),th=Math.acos(2*rnd()-1),ph=rnd()*Math.PI*2;
    p.push([c[0]+rr*Math.sin(th)*Math.cos(ph),c[1]+rr*Math.cos(th),c[2]+rr*Math.sin(th)*Math.sin(ph)]);}
  return p.slice(0,n);}
function nebulaPoints(n){const p=[];let seed=7;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
  for(let i=0;i<n;i++){const u1=rnd(),u2=rnd(),v=rnd(),r=0.7*Math.pow(u1,2.2),th=Math.acos(2*u2-1),ph=v*Math.PI*2;
    p.push([r*Math.sin(th)*Math.cos(ph),r*Math.cos(th),r*Math.sin(th)*Math.sin(ph)]);}return p;}
const GEN = { sphere:fibonacciSphere, torus:torusPoints, disc:discSpiral, helix:doubleHelix,
  bundle:bundlePoints, 'bundle-broken':bundleBrokenPoints, vortex:vortexPoints, 'fractal-tree':fractalTreePoints,
  'fractal-shell':fractalShellPoints, 'fractal-snowflake':fractalSnowflakePoints, 'fractal-tetra':fractalTetraPoints,
  'shard-field':shardFieldPoints, 'lattice-cube':latticeCubePoints, nebula:nebulaPoints };

function normalize(pts, targetRadius){
  const m=[Infinity,Infinity,Infinity],M=[-Infinity,-Infinity,-Infinity];
  for(const p of pts)for(let a=0;a<3;a++){if(p[a]<m[a])m[a]=p[a];if(p[a]>M[a])M[a]=p[a];}
  const c=[(m[0]+M[0])/2,(m[1]+M[1])/2,(m[2]+M[2])/2];
  let mx=0.001;for(const p of pts)mx=Math.max(mx,Math.hypot(p[0]-c[0],p[1]-c[1],p[2]-c[2]));
  const k=targetRadius/mx;
  return {pts:pts.map(p=>[(p[0]-c[0])*k,(p[1]-c[1])*k,(p[2]-c[2])*k]),maxNorm:mx};
}
function projectedPct(pts, tilt){
  const pcts=[];
  for(let k=0;k<11;k++){
    const angY=k*Math.PI*2/11*0.5+0.4;
    const cx=Math.cos(tilt),sx=Math.sin(tilt),cy=Math.cos(angY),sy=Math.sin(angY);
    let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9;
    for(const p of pts){
      const ry=[cy*p[0]-sy*p[2],p[1],sy*p[0]+cy*p[2]];
      const r2=[ry[0],cx*ry[1]-sx*ry[2],sx*ry[1]+cx*ry[2]];
      const s=(W/2)*SCALE/(CAMZ+r2[2]);
      const x=r2[0]*s,y=r2[1]*s;
      if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;
    }
    pcts.push(Math.max(maxX-minX,maxY-minY)/W*100);
  }
  pcts.sort((a,b)=>a-b);
  return {min:pcts[0],med:pcts[5],max:pcts[10]};
}
console.log('topo             | med% | m_topo | итог med% [min..max] | окно?');
const table={};
for(const [id,gen] of Object.entries(GEN)){
  const n0=gen(150);
  const {pts:norm}=normalize(n0,1);
  const tilt=TILT[id]??0.3;
  const r1=projectedPct(norm,tilt);
  let m=55/r1.med; if(id==='fractal-tetra') m=Math.min(m,1.5); m=Math.min(1.8,Math.max(0.6,m));
  const {pts:scaled}=normalize(n0, m);
  const r2=projectedPct(scaled,tilt);
  const ok=r2.med>=48&&r2.med<=62&&r2.max<=70&&r2.min>=42;
  table[id]=+m.toFixed(3);
  console.log(`${id.padEnd(16)}| ${r1.med.toFixed(0).padStart(4)}% | ${m.toFixed(2).padStart(5)} | ${r2.med.toFixed(0)}% [${r2.min.toFixed(0)}..${r2.max.toFixed(0)}]    | ${ok?'OK':'подстроить'}`);
}
console.log('\nTOPO_SCALE =', JSON.stringify(table));
// поле осколков: сколько межкластерных пар связывается после нормализации
{
  const raw=shardFieldPoints(150);const {pts:norm}=normalize(raw,table['shard-field']);
  const cs=[];{const sh=9,R=0.55;for(let s=0;s<sh;s++){const y=1-(2*s+1)/sh,r=Math.sqrt(1-y*y),g=PHI*s;cs.push([r*Math.cos(g)*R,y*R,r*Math.sin(g)*R]);}}
  // масштаб из нормализации: k = TOPO/maxNorm
  let mx=0.001;for(const q of raw)mx=Math.max(mx,Math.hypot(...[[0,1,2].map(a=>q[a])][0]));
  const k=table['shard-field']/mx;
  let linked=0,tot=0;const cr=0.18;
  for(let i=0;i<cs.length;i++)for(let j=i+1;j<cs.length;j++){tot++;const d=Math.hypot(cs[i][0]-cs[j][0],cs[i][1]-cs[j][1],cs[i][2]-cs[j][2]);
    if((d-2*cr)*k<0.55)linked++;}
  console.log('shard: межкластерных пар в cutoff после нормализации:',linked,'из',tot,'(редкие = 2-8)');
}
// проверка решётки: факторизации для шагов слайдера
for(const n of [60,150,400]) console.log('lattice',n,JSON.stringify(latticeBox(n)));
