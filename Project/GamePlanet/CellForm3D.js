/**
 * CellForm3D.js — たまたま集まった細胞の塊（3D）を物理シミュレーションで泳がせ・食べさせ・食べさせて、
 *                  生き残った形を「3つの細胞 → 三角形」に変換し、なめらかにして 3D の体（メッシュ）をつくる
 *
 * CellGenesis.html（画面）・GamePlanet.html（ゲーム）・creature-test.html（テスト）から読み込む。classic script・グローバル定数 CellForm3D。
 * 依存: なし（buildModel だけ CreatureEngine を使う）。
 *
 * 流れ
 *   1. 偶然の集合: 細胞が一つずつ、塊の表面のどこかにくっつく（場所も細胞の型もランダム）→ いろいろな 3D の形の塊
 *   2. 物理: 細胞=質点、接着=ばね（接している細胞どうし＋共通の隣をもつ細胞どうしで形を保つ）
 *      ・鞭毛細胞は外へ向けて水をかき、体を反対へ押す（体のどこに鞭毛があるかで、進む・回る・進まないが決まる）
 *      ・筋肉細胞は周期的に縮み、つながりの長さを変える（体の波打ち）
 *      ・水の抵抗は抵抗力理論（細長い部分は横に動かすほうが重い: Cn≈2Ct, Gray & Hancock 1955）
 *        → 波打ちが「前に進む力」になるかどうかは形しだい（Purcell 1977 のホタテ貝の定理: 往復運動だけでは進めない）
 *   3. 生態: 餌（有機物の粒）を消化細胞が食べる、光合成細胞は上の光で稼ぐ、細胞ごとに維持費がかかる。
 *      捕食者は口に入る大きさの塊を追いかけてかじる（殻で防ぎ、毒で追い払い、感覚細胞で早く気づいて逃げる）
 *   4. 生き残った塊は子を出す。子は親の形のコピーに小さな変化（細胞の追加・欠失・型の変化・部品の鏡像複製・繰り返し複製）
 *   5. 形づくり: 生き残った塊の細胞の中心で 3D ドロネー分割 → 近い細胞どうしの四面体だけ残す（アルファ形状: Edelsbrunner & Mücke 1994）
 *      → 外側の三角形（3つの細胞を結ぶ面）を取り出し、細胞の半径ぶん外へふくらませ、
 *        細分割（Loop 1987 の中点分割）と体積を保つ平滑化（Taubin 1995 のλ|μ法）でなめらかな体にする
 *
 * API
 *   createWorld(opts) → w         opts:{seed, env:'water'|'floor', founder:{types:{type:count}, g:[24]}, pop, predators, food, light}
 *   step(w)                        1ステップ
 *   randomClump(w, n)              偶然の集合で塊をつくる
 *   mesh(cells, opts) → {raw, smooth}  raw:{v,f}（細胞の中心を結ぶ三角形） smooth:{v,f,c}（ふくらませて、なめらかにした面）
 *   normalize(cells) → cells3      ゲーム用（主軸を x・半径 1・[x,y,z,型,半径]）
 *   toOrganism(clump, w) → org     ゲームに取り込める形（cells は 3D の配置 [x,y,z,型,半径]）
 *   buildModel(G, cells3) → model  ゲームの描画・物理リグ用のモデル（CreatureEngine と同じ形式。メッシュは model.mesh）
 */
const CellForm3D=(function(){
'use strict';
const TYPES=['stem','flagella','photo','armor','sensor','digest','muscle','nerve','transport','germ','toxin','chemo'];
const TYPE_COL={stem:[.78,.74,.66],flagella:[.3,1,.8],photo:[.3,.95,.35],sensor:[1,.92,.3],armor:[.7,.62,.48],transport:[.35,.8,1],
  digest:[1,.55,.15],nerve:[.55,.6,1],toxin:[.8,.2,1],chemo:[1,.85,.2],muscle:[1,.3,.3],germ:[.12,.5,.2]};
const TI={};TYPES.forEach((t,i)=>TI[t]=i);
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],mul=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],len=a=>Math.sqrt(dot(a,a));
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>{const l=len(a)||1;return[a[0]/l,a[1]/l,a[2]/l];};
function randDir(rand){const z=rand()*2-1,a=rand()*6.283,s=Math.sqrt(1-z*z);return[s*Math.cos(a),s*Math.sin(a),z];}

// 細胞の型ごとの性質
//   cost: 1ステップの維持費 / 鞭毛 thrust / 筋肉 contract / 殻 armor（かじられにくさ） / 毒 toxin / 感覚 sense
const COST={stem:.0003,flagella:.0006,photo:.0004,armor:.0003,sensor:.00045,digest:.00045,muscle:.0007,nerve:.0005,transport:.0004,germ:.00025,toxin:.0009,chemo:.0004};

// ---------------------------------------------------------------- 世界
function createWorld(opts){
  opts=opts||{};
  const seed=opts.seed!=null?opts.seed:(Math.random()*1e9)|0;
  const w={seed,rand:mulberry32(seed),t:0,env:opts.env||'water',L:opts.size||70,
    founder:opts.founder||null,popMax:opts.pop||24,light:opts.light!=null?opts.light:0.6,foodN:opts.food!=null?opts.food:240,
    clumps:[],food:[],preds:[],nextId:1,hall:[],events:[],stats:{born:0,eaten:0,starved:0,old:0,bites:0},firsts:{}};
  const np=opts.predators!=null?opts.predators:5;
  for(let k=0;k<np;k++)w.preds.push({p:[(w.rand()-.5)*w.L,(w.rand()-.5)*w.L,w.env==='floor'?3:(w.rand()-.5)*w.L*0.6],r:4.5,dir:randDir(w.rand),cool:0,target:null});
  for(let i=0;i<w.foodN;i++)w.food.push(newFood(w));
  const n0=opts.initial||Math.min(w.popMax,14);
  for(let i=0;i<n0;i++){const c=randomClump(w,6+Math.floor(w.rand()*16));place(w,c);w.clumps.push(c);}
  log(w,'start','🧊 3D の水槽に、細胞がたまたま集まった塊を '+n0+' 個入れた（'+(w.env==='floor'?'海底':'水中')+'）');
  return w;
}
function log(w,kind,text){w.events.push({t:w.t,kind,text});if(w.events.length>200)w.events.shift();}
function first(w,key,text){if(w.firsts[key])return;w.firsts[key]=w.t;log(w,key,text);}
function newFood(w){const h=w.L/2;return{p:[(w.rand()-.5)*w.L*.95,(w.rand()-.5)*w.L*.95,w.env==='floor'?0.6:(w.rand()-.5)*w.L*.95],e:1};}
function place(w,c){const h=w.L*0.4,ctr=centroid(c.cells),to=[(w.rand()-.5)*2*h,(w.rand()-.5)*2*h,w.env==='floor'?2:(w.rand()-.5)*2*h];
  c.cells.forEach(x=>{x.p=add(sub(x.p,ctr),to);x.v=[0,0,0];});}

// 細胞の型をくじ引き（始祖の型の割合に従う。ないときは一様）
function drawType(w,from){
  // 始祖の型の割合から引く。ただし 3 割は他の型も出る（偶然の集合: 周りの別の細胞も混ざる）
  const tc=from||(w.founder&&w.founder.types&&w.rand()<0.7?w.founder.types:null);
  if(tc){let s=0;for(const k in tc)if(TI[k]!=null)s+=tc[k];let r=w.rand()*s;for(const k in tc){if(TI[k]==null)continue;r-=tc[k];if(r<=0)return k;}}
  return['stem','flagella','photo','armor','sensor','digest','muscle','toxin'][Math.floor(w.rand()*8)];
}
function centroid(cells){let c=[0,0,0];cells.forEach(x=>{c=add(c,x.p);});return mul(c,1/Math.max(1,cells.length));}

// ---------------------------------------------------------------- 塊（体）
function newClump(w,cells,parent){
  const c={id:w.nextId++,cells,links:[],e:1.5+cells.length*0.12,age:0,gen:parent?parent.gen+1:0,lin:parent?parent.lin:0,kids:0,eaten:0,
    alive:true,dist:0,last:null,escape:0,ph:w.rand()*6.283,freq:0.18+w.rand()*0.1,born:w.t,parent:parent?parent.id:0,
    wave:parent&&parent.wave?parent.wave.map(v=>v+(w.rand()-.5)*0.15):mul(randDir(w.rand),0.2+w.rand()*0.6)};
  if(!c.lin)c.lin=c.id;
  relink(c);return c;
}
// 接している細胞どうし（強いばね）と、共通の隣をもつ細胞どうし（弱いばね: 形を保つ）を結ぶ
function relink(c){
  const cs=c.cells,n=cs.length,L=[],nb=cs.map(()=>[]);
  // 筋収縮の位相は体に固定した方向（c.wave）に沿って変わる → 体を伝わる進行波（体が回っても波の向きは体に対して同じ）
  const ctr=centroid(cs),wv=c.wave||[0.35,0,0],ph=(i,j)=>dot(sub(mul(add(cs[i].p,cs[j].p),0.5),ctr),wv);
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){const d=len(sub(cs[i].p,cs[j].p));if(d<(cs[i].r+cs[j].r)*1.18){L.push({i,j,rest:d,k:1,ph:ph(i,j)});nb[i].push(j);nb[j].push(i);}}
  const has=new Set(L.map(l=>l.i*4096+l.j));
  for(let m=0;m<n;m++){const a=nb[m];for(let x=0;x<a.length;x++)for(let y=x+1;y<a.length;y++){const i=Math.min(a[x],a[y]),j=Math.max(a[x],a[y]),key=i*4096+j;
    if(has.has(key))continue;has.add(key);L.push({i,j,rest:len(sub(cs[i].p,cs[j].p)),k:0.35,ph:ph(i,j)});}}
  c.links=L;c.nb=nb.map(a=>a.length);
}
// 表面のどこかに 1 個くっつける（偶然の集合 / 出芽）。成功したら細胞を返す
function stick(w,cl,type,near){
  const cs=cl.cells,r=1;
  if(!cs.length){const x={p:[0,0,0],v:[0,0,0],t:type,r};cs.push(x);return x;}
  const ctr=centroid(cs);
  // 候補の場所をいくつか試し、半分の確率で「たくさんの細胞に接する場所」（くぼみ）を選ぶ → ひも状だけでなく、まとまった塊もできる
  const compact=w.rand()<0.5;let best=null,bk=-1;
  for(let tries=0;tries<30;tries++){
    const A=near&&tries<15?near:cs[Math.floor(w.rand()*cs.length)];
    let u=randDir(w.rand);const out=sub(A.p,ctr);if(len(out)>1e-6&&dot(u,out)<0)u=mul(u,-1);
    const p=add(A.p,mul(u,A.r+r));
    if(cs.some(o=>o!==A&&len(sub(o.p,p))<(o.r+r)*0.92))continue;
    const k=cs.filter(o=>len(sub(o.p,p))<(o.r+r)*1.25).length;
    if(k>bk){bk=k;best=p;}
    if(!compact||tries>=8)break;}
  if(!best)return null;
  const x={p:best,v:[0,0,0],t:type,r};cs.push(x);return x;
}
function randomClump(w,n){
  const cl={cells:[]};
  for(let i=0;i<n;i++)stick(w,cl,drawType(w));
  return newClump(w,cl.cells,null);
}

// ---------------------------------------------------------------- 1ステップ
function step(w){
  w.t++;
  const sub_=2,dt=0.12;
  for(let s=0;s<sub_;s++)for(const c of w.clumps)physics(w,c,dt);
  for(const c of w.clumps){ecology(w,c);}
  predators(w);
  reproduce(w);
  // 片付け
  if(w.clumps.some(c=>!c.alive))w.clumps=w.clumps.filter(c=>c.alive);
  for(let k=0;k<2;k++)if(w.food.length<w.foodN&&w.rand()<0.6)w.food.push(newFood(w));
  // 全滅しないように、少なくなったら新しい偶然の塊が流れ込む
  if(w.clumps.length<6&&w.t%40===0){const c=randomClump(w,6+Math.floor(w.rand()*14));place(w,c);w.clumps.push(c);log(w,'immig','🫧 新しい細胞の塊が流れ込んだ');}
  if(w.t%50===0)hallOfFame(w);
}

// 物理（1サブステップ）: ばね・反発・推進・水の抵抗（抵抗力理論）・壁/海底
function physics(w,c,dt){
  const cs=c.cells,n=cs.length,F=cs.map(()=>[0,0,0]),t=w.t*0.12;
  const ctr=centroid(cs);
  const burst=c.escape>0?2.2:1;
  // ばね（筋肉細胞を含むつながりは周期的に縮む: 筋収縮の波。位相は体の中の位置で変わる → 進行波）
  for(const l of c.links){const a=cs[l.i],b=cs[l.j];let rest=l.rest;
    const mus=(a.t==='muscle'?1:0)+(b.t==='muscle'?1:0);
    if(mus)rest*=1-0.12*mus*(1+Math.sin(t*c.freq*6.283*burst+c.ph+l.ph));
    const d=sub(b.p,a.p),L=len(d)||1e-6,u=mul(d,1/L),rv=dot(sub(b.v,a.v),u);
    const f=(l.k*2.2*(L-rest)+0.6*l.k*rv);
    F[l.i]=add(F[l.i],mul(u,f));F[l.j]=sub(F[l.j],mul(u,f));}
  // 重なりの反発（結ばれていない細胞どうし）
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){const d=sub(cs[j].p,cs[i].p),s=cs[i].r+cs[j].r,L2=dot(d,d);
    if(L2<s*s*0.9){const L=Math.sqrt(L2)||1e-6,f=(s*0.95-L)*1.5;if(f>0){const u=mul(d,1/L);F[i]=sub(F[i],mul(u,f));F[j]=add(F[j],mul(u,f));}}}
  // 推進: 鞭毛細胞は体の外側へ向けて水をかき、反作用で体を内側へ押す（表面にある鞭毛だけ）
  for(let i=0;i<n;i++){const x=cs[i];if(x.t!=='flagella'||(c.nb&&c.nb[i]>=7))continue;
    const o=sub(x.p,ctr),L=len(o);const u=L>1e-6?mul(o,1/L):[1,0,0];
    F[i]=sub(F[i],mul(u,1.1*burst*(0.8+0.2*Math.sin(t*2+i))));}
  // 水の抵抗: 細胞ごとの等方抵抗（ストークス）＋つながりごとの異方抵抗（横向き Cn は縦向き Ct の 2 倍）
  for(let i=0;i<n;i++)F[i]=sub(F[i],mul(cs[i].v,0.35));
  const floor=w.env==='floor';
  for(const l of c.links){if(l.k<1)continue;const a=cs[l.i],b=cs[l.j],d=sub(b.p,a.p),L=len(d)||1e-6,u=mul(d,1/L);
    const v=mul(add(a.v,b.v),0.5),vt=mul(u,dot(v,u)),vn=sub(v,vt);
    // 海底では地面との摩擦も異方的（ヘビの鱗: Hu et al. 2009）
    const ground=floor&&(a.p[2]<a.r*1.3||b.p[2]<b.r*1.3)?2.5:1;
    const f=add(mul(vt,0.25*ground),mul(vn,0.5*ground*2));
    F[l.i]=sub(F[l.i],mul(f,0.5));F[l.j]=sub(F[l.j],mul(f,0.5));}
  const h=w.L/2;
  for(let i=0;i<n;i++){const x=cs[i];
    if(floor)F[i][2]-=0.05;                                  // 海底: 細胞は水より少し重い
    x.v=add(x.v,mul(F[i],dt));x.p=add(x.p,mul(x.v,dt));
    for(let k=0;k<3;k++){const lo=k===2&&floor?x.r:-h+x.r,hi=h-x.r;
      if(x.p[k]<lo){x.p[k]=lo;if(x.v[k]<0)x.v[k]*=-0.3;}else if(x.p[k]>hi){x.p[k]=hi;if(x.v[k]>0)x.v[k]*=-0.3;}}}
}

// 生態: 光合成・捕食（餌）・維持費・老化
function ecology(w,c){
  const cs=c.cells,n=cs.length,ctr=centroid(cs);
  if(c.last)c.dist+=len(sub(ctr,c.last));c.last=ctr;c.age++;
  if(c.escape>0)c.escape--;
  const h=w.L/2;let gain=0,cost=0;
  for(let i=0;i<n;i++){const x=cs[i];cost+=COST[x.t]||.0008;
    const surf=!c.nb||c.nb[i]<7;
    if(x.t==='photo'&&surf)gain+=0.0042*w.light*(0.35+0.65*clamp((x.p[2]+h)/w.L,0,1));
    if(x.t==='chemo'&&surf)gain+=0.0009;}
  if(c.escape>0)cost+=0.0008*n;
  // 餌を食べる: 消化細胞（未分化の細胞も少しだけ）が近くの餌を取り込む。鞭毛がつくる水流で取り込める範囲が広がる（ろ過食: Short et al. 2006）
  const nf=cs.filter(x=>x.t==='flagella').length,reach=1.4+Math.min(2,nf*0.25);
  for(let k=w.food.length-1;k>=0;k--){const f=w.food[k];
    if(len(sub(f.p,ctr))>Math.sqrt(n)*2.2+6)continue;
    for(const x of cs){if(x.t!=='digest'&&x.t!=='stem')continue;
      if(len(sub(f.p,x.p))<x.r+reach){gain+=x.t==='digest'?1.0:0.3;w.food.splice(k,1);c.eaten++;break;}}}
  // 分業の利益: 細胞の種類が多い体ほど、同じ細胞から多くのエネルギーを得る（Michod 2007 の凸型トレードオフ）
  const kinds=new Set(cs.map(x=>x.t)).size;gain*=1+0.12*Math.max(0,kinds-2);
  c.e+=gain-cost;
  if(c.e<0){c.alive=false;w.stats.starved++;return;}
  const life=2600+n*25;
  if(c.age>life){c.alive=false;w.stats.old++;}
}

// 捕食者: 口に入る大きさ（半径）の塊を追いかけ、触れた表面の細胞をかじる
function predators(w){
  const h=w.L/2,floor=w.env==='floor';
  for(const p of w.preds){
    if(p.cool>0){p.cool--;}
    if(w.t%10===0||!p.target||!p.target.alive){
      let best=null,bd=1e9;
      for(const c of w.clumps){const ctr=centroid(c.cells),R=radiusOf(c,ctr);if(R>p.r*1.15)continue;   // 大きすぎる塊は口に入らない（Boraas et al. 1998）
        const d=len(sub(ctr,p.p));if(d<bd){bd=d;best=c;}}
      p.target=best;}
    let dir=p.dir;
    if(p.target&&p.cool<=0){dir=norm(sub(centroid(p.target.cells),p.p));}
    else if(w.rand()<0.03)p.dir=randDir(w.rand),dir=p.dir;
    if(floor)dir=norm([dir[0],dir[1],0]);
    p.p=add(p.p,mul(dir,p.cool>0?0.25:0.55));
    for(let k=0;k<3;k++){const lo=k===2&&floor?p.r*0.6:-h+p.r,hi=h-p.r;if(p.p[k]<lo)p.p[k]=lo;if(p.p[k]>hi)p.p[k]=hi;}
    if(p.cool>0||!p.target)continue;
    const c=p.target,cs=c.cells;
    // 感覚細胞: 近づく捕食者に早く気づいて逃げる（推進が一時的に強まる）
    const sens=cs.filter(x=>x.t==='sensor').length;
    if(sens&&len(sub(centroid(cs),p.p))<p.r+8+sens*2){c.escape=Math.max(c.escape,30);}
    let hit=-1,hd=1e9;cs.forEach((x,i)=>{const d=len(sub(x.p,p.p));if(d<p.r+x.r&&d<hd){hd=d;hit=i;}});
    if(hit<0)continue;
    const x=cs[hit];
    if(x.t==='toxin'&&w.rand()<0.5){p.cool=60;p.dir=mul(norm(sub(p.p,x.p)),1);first(w,'toxin','☠ 毒の細胞をかじった捕食者が逃げ出した');continue;}
    if(x.t==='armor'&&w.rand()<0.85){p.cool=20;continue;}
    cs.splice(hit,1);w.stats.bites++;p.cool=8;
    if(!cs.length){c.alive=false;w.stats.eaten++;continue;}
    keepLargest(c);relink(c);
  }
}
function radiusOf(c,ctr){ctr=ctr||centroid(c.cells);let R=0;c.cells.forEach(x=>{R=Math.max(R,len(sub(x.p,ctr))+x.r);});return R;}
// かじられてちぎれたら、いちばん大きなかけらだけが生き残る
function keepLargest(c){
  const cs=c.cells,n=cs.length,adj=cs.map(()=>[]);
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if(len(sub(cs[i].p,cs[j].p))<(cs[i].r+cs[j].r)*1.2){adj[i].push(j);adj[j].push(i);}
  const seen=new Array(n).fill(-1);let best=null;
  for(let s=0;s<n;s++){if(seen[s]>=0)continue;const comp=[s],st=[s];seen[s]=s;
    while(st.length){const a=st.pop();for(const b of adj[a])if(seen[b]<0){seen[b]=s;comp.push(b);st.push(b);}}
    if(!best||comp.length>best.length)best=comp;}
  if(best.length<n)c.cells=best.map(i=>cs[i]);
}

// ---------------------------------------------------------------- 生殖と変異
function reproduce(w){
  const born=[];
  for(const c of w.clumps){
    if(!c.alive)continue;const n=c.cells.length;
    const need=1+n*0.1;
    if(c.e<need*1.5||c.age<120)continue;
    if(w.clumps.length+born.length>=w.popMax){
      // 満員: いちばん蓄えの少ない塊と入れ替わる（資源をめぐる競争）
      let worst=null;for(const o of w.clumps)if(o!==c&&o.alive&&(!worst||o.e/o.cells.length<worst.e/worst.cells.length))worst=o;
      if(!worst||worst.e/worst.cells.length>c.e/n*0.5)continue;worst.alive=false;}
    const kid=mutateClump(w,c);
    c.e-=need;kid.e=need*0.8;c.kids++;w.stats.born++;
    const ctr=centroid(c.cells),off=add(ctr,mul(randDir(w.rand),radiusOf(c,ctr)+radiusOf(kid)+1));
    const kc=centroid(kid.cells);kid.cells.forEach(x=>{x.p=add(sub(x.p,kc),off);x.v=[0,0,0];});
    born.push(kid);
    if(c.kids===1)first(w,'repro','🥚 生き残った塊が、自分と同じ形の子をつくった（形が受け継がれる）');
  }
  born.forEach(k=>w.clumps.push(k));
}
function mutateClump(w,c){
  // 親の形をコピー（体の向きはそのまま）
  const cells=c.cells.map(x=>({p:x.p.slice(),v:[0,0,0],t:x.t,r:x.r}));
  const cl={cells};
  const nm=1+(w.rand()<0.4?1:0)+(w.rand()<0.15?1:0);
  const notes=[];
  for(let k=0;k<nm;k++){
    const r=w.rand();
    if(r<0.32){const tc={};cells.forEach(x=>tc[x.t]=(tc[x.t]||0)+1);
      const t=w.rand()<0.75?drawType(w,tc):drawType(w,null);if(stick(w,cl,t))notes.push('add');}
    else if(r<0.44&&cells.length>3){   // 表面の細胞が 1 個なくなる
      const ctr=centroid(cells);let far=0;cells.forEach((x,i)=>{if(len(sub(x.p,ctr))>len(sub(cells[far].p,ctr)))far=i;});
      const i=w.rand()<0.5?far:Math.floor(w.rand()*cells.length);cells.splice(i,1);keepLargest(cl);notes.push('del');}
    else if(r<0.66){const x=cells[Math.floor(w.rand()*cells.length)];x.t=w.rand()<0.7?drawType(w,null):drawType(w);notes.push('type');}
    else if(r<0.86){if(mirrorModule(w,cl))notes.push('mirror');}
    else{if(repeatModule(w,cl))notes.push('repeat');}
  }
  const kid=newClump(w,cl.cells,c);kid.freq=clamp(c.freq+(w.rand()-.5)*0.04,0.08,0.4);kid.ph=c.ph+(w.rand()-.5)*0.6;
  kid.notes=notes;
  if(notes.includes('mirror'))first(w,'mirror','🪞 部品の鏡像複製: 体の片側の細胞のまとまりが反対側にも作られた（左右対称の芽生え）');
  if(notes.includes('repeat'))first(w,'repeat','🔁 部品の繰り返し: 細胞のまとまりが体の軸に沿って繰り返された（体節の芽生え）');
  return kid;
}
// 主軸（慣性主軸）
function axes(cells){
  const c=centroid(cells);let xx=0,yy=0,zz=0,xy=0,xz=0,yz=0;
  cells.forEach(x=>{const d=sub(x.p,c);xx+=d[0]*d[0];yy+=d[1]*d[1];zz+=d[2]*d[2];xy+=d[0]*d[1];xz+=d[0]*d[2];yz+=d[1]*d[2];});
  const M=[[xx,xy,xz],[xy,yy,yz],[xz,yz,zz]];
  // べき乗法で固有ベクトル（大きい順）
  const ev=[];let A=M.map(r=>r.slice());
  for(let k=0;k<3;k++){let v=k===0?[1,0.3,0.1]:k===1?[0.2,1,0.3]:[0.1,0.2,1];
    for(let it=0;it<40;it++){let u=[dot(A[0],v),dot(A[1],v),dot(A[2],v)];ev.forEach(e=>{u=sub(u,mul(e.v,dot(u,e.v)));});const l=len(u);if(l<1e-12)break;v=mul(u,1/l);}
    ev.forEach(e=>{v=sub(v,mul(e.v,dot(v,e.v)));});v=norm(v);
    const lam=dot(v,[dot(M[0],v),dot(M[1],v),dot(M[2],v)]);ev.push({v,lam});}
  return{c,e:ev};
}
// 部品の鏡像複製: 表面の細胞のまとまりを、体の中心を通る面で鏡に映した位置に作る
function mirrorModule(w,cl){
  const cs=cl.cells;if(cs.length<3)return false;
  const ax=axes(cs),nrm=ax.e[w.rand()<0.7?1:2].v;
  const S=cs[Math.floor(w.rand()*cs.length)],rad=1.5+w.rand()*2.5;
  const mod=cs.filter(x=>len(sub(x.p,S.p))<rad);let added=0;
  mod.forEach(x=>{const d=sub(x.p,ax.c),q=sub(x.p,mul(nrm,2*dot(d,nrm)));
    if(cs.some(o=>len(sub(o.p,q))<(o.r+x.r)*0.9))return;cs.push({p:q,v:[0,0,0],t:x.t,r:x.r});added++;});
  return added>0;
}
// 部品の繰り返し: まとまりを主軸に沿ってずらしてもう一つ作る（体が長くなる）
function repeatModule(w,cl){
  const cs=cl.cells;if(cs.length<3)return false;
  const ax=axes(cs),u=ax.e[0].v;
  let tip=cs[0],tv=-1e9,sgn=w.rand()<0.5?-1:1;cs.forEach(x=>{const v=sgn*dot(sub(x.p,ax.c),u);if(v>tv){tv=v;tip=x;}});
  const rad=1.6+w.rand()*2,mod=cs.filter(x=>len(sub(x.p,tip.p))<rad),sh=mul(u,sgn*(rad+0.6)*1.25);let added=0;
  mod.forEach(x=>{const q=add(x.p,sh);if(cs.some(o=>len(sub(o.p,q))<(o.r+x.r)*0.9))return;cs.push({p:q,v:[0,0,0],t:x.t,r:x.r});added++;});
  // 新しい部分がつながっていなければ、間を細胞で埋める
  if(added){const a=tip.p,b=add(tip.p,sh),m=mul(add(a,b),0.5);if(!cs.some(o=>len(sub(o.p,m))<o.r*1.5))cs.push({p:m,v:[0,0,0],t:tip.t,r:1});}
  keepLargest(cl);return added>0;
}

// 生き残った個体の記録（子をたくさん残した・長く生きた塊）
function fitness(c){return c.kids*2+c.age/400+c.dist/60+c.cells.length*0.2;}
function hallOfFame(w){
  for(const c of w.clumps){if(!c.alive||c.cells.length<4||(c.kids<2&&c.age<900))continue;
    const f=fitness(c);const ex=w.hall.find(h=>h.id===c.id);
    const snap={id:c.id,lin:c.lin,gen:c.gen,kids:c.kids,age:c.age,dist:+c.dist.toFixed(1),eaten:c.eaten,fit:+f.toFixed(2),t:w.t,
      cells:c.cells.map(x=>({p:x.p.slice(),t:x.t,r:x.r}))};
    if(ex)Object.assign(ex,snap);else{w.hall.push(snap);if(w.hall.length===1)first(w,'survivor','🏅 生き残った塊が記録された（子を残し、長く生きた形）');}}
  // 同じ系統は最も成功した 2 体まで、全体で 24 体まで
  w.hall.sort((a,b)=>b.fit-a.fit);
  const per={};w.hall=w.hall.filter(h=>{per[h.lin]=(per[h.lin]||0)+1;return per[h.lin]<=2;}).slice(0,24);
}

// ---------------------------------------------------------------- 形づくり（細胞 → 三角形 → なめらかな体）
// 3D ドロネー分割（Bowyer–Watson）
function circum(P,a,b,c,d){
  const A=P[a],u=sub(P[b],A),v=sub(P[c],A),w_=sub(P[d],A);
  const vw=cross(v,w_),wu=cross(w_,u),uv=cross(u,v),den=2*dot(u,vw);
  if(Math.abs(den)<1e-12)return{cc:A,r2:Infinity,bad:true};
  const o=mul(add(add(mul(vw,dot(u,u)),mul(wu,dot(v,v))),mul(uv,dot(w_,w_))),1/den);
  return{cc:add(A,o),r2:dot(o,o)};
}
function delaunay(pts){
  const n=pts.length;let mn=[1e9,1e9,1e9],mx=[-1e9,-1e9,-1e9];
  pts.forEach(p=>{for(let k=0;k<3;k++){mn[k]=Math.min(mn[k],p[k]);mx[k]=Math.max(mx[k],p[k]);}});
  const c=mul(add(mn,mx),0.5),S=Math.max(1,len(sub(mx,mn)))*40;
  const P=pts.concat([add(c,[S,S,S]),add(c,[-S,-S,S]),add(c,[-S,S,-S]),add(c,[S,-S,-S])]);
  let tets=[];const mk=(a,b,c_,d)=>{const t={v:[a,b,c_,d]};Object.assign(t,circum(P,a,b,c_,d));return t;};
  tets.push(mk(n,n+1,n+2,n+3));
  for(let i=0;i<n;i++){
    const p=P[i],bad=[],keep=[];
    for(const t of tets){const d=sub(p,t.cc);if(t.bad||dot(d,d)<t.r2*(1+1e-9))bad.push(t);else keep.push(t);}
    const fc=new Map();
    for(const t of bad){const v=t.v;[[v[0],v[1],v[2]],[v[0],v[1],v[3]],[v[0],v[2],v[3]],[v[1],v[2],v[3]]].forEach(f=>{
      const k=f.slice().sort((x,y)=>x-y).join(',');const e=fc.get(k);if(e)e.n++;else fc.set(k,{f,n:1});});}
    tets=keep;
    fc.forEach(e=>{if(e.n===1)tets.push(mk(e.f[0],e.f[1],e.f[2],i));});
  }
  return tets.filter(t=>t.v.every(x=>x<n)&&!t.bad);
}
// アルファ形状の外側の三角形（向きは外向き）
function alphaSurface(pts,alpha){
  const tets=delaunay(pts).filter(t=>Math.sqrt(t.r2)<alpha);
  const fc=new Map(),used=new Set();
  for(const t of tets){const v=t.v;t.v.forEach(x=>used.add(x));
    for(let o=0;o<4;o++){const f=v.filter((_,k)=>k!==o),k=f.slice().sort((a,b)=>a-b).join(',');const e=fc.get(k);if(e)e.n++;else fc.set(k,{f,opp:v[o],n:1});}}
  const F=[];
  fc.forEach(e=>{if(e.n!==1)return;let[a,b,c]=e.f;const nrm=cross(sub(pts[b],pts[a]),sub(pts[c],pts[a]));
    if(dot(nrm,sub(pts[e.opp],pts[a]))>0){const t=b;b=c;c=t;}F.push(a,b,c);});
  return{F,used,tets:tets.length};
}
// 細胞 → メッシュ。cells: [{p,t,r}]
function mesh(cells,opts){
  opts=opts||{};
  if(cells.length<1)return{raw:{v:[],f:[]},smooth:{v:[],f:[],c:[]},cells:0};
  // 1) 細胞 → 点: 各細胞の表面に 12 個の点（正二十面体の頂点。細胞ごとに向きをずらし、少し揺らして縮退を避ける）。
  //    ほかの細胞の中に入ってしまう点（細胞どうしが接する面）は捨てる → 塊の外側の点だけが残る
  const ico=(()=>{const t=(1+Math.sqrt(5))/2;return[[-1,t,0],[1,t,0],[-1,-t,0],[1,-t,0],[0,-1,t],[0,1,t],[0,-1,-t],[0,1,-t],[t,0,-1],[t,0,1],[-t,0,-1],[-t,0,1]].map(norm);})();
  const jr=mulberry32(cells.length*7919+13),pts=[],own=[];
  cells.forEach((x,i)=>{const r=x.r||1,a=jr()*6.283,b=jr()*6.283,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
    ico.forEach(d0=>{const d1=[d0[0]*ca-d0[1]*sa,d0[0]*sa+d0[1]*ca,d0[2]],d=[d1[0],d1[1]*cb-d1[2]*sb,d1[1]*sb+d1[2]*cb];
      const q=add(x.p,mul(d,r*(1+(jr()-.5)*0.03)));
      if(cells.some((o,j)=>j!==i&&len(sub(o.p,q))<(o.r||1)*0.97))return;
      pts.push(q);own.push(i);});});
  // 2) 三角形: 3D ドロネー分割し、近い点どうしの四面体だけを残す（アルファ形状）→ 外側の三角形
  const rm=cells.reduce((a,x)=>a+(x.r||1),0)/cells.length;
  const S=alphaSurface(pts,(opts.alpha||1.35)*rm);
  const map=new Map(),V=[],C=[];
  const F=S.F.map(i=>{if(!map.has(i)){map.set(i,V.length);V.push(pts[i].slice());C.push((TYPE_COL[cells[own[i]].t]||TYPE_COL.stem).slice());}return map.get(i);});
  if(!F.length)return{raw:{v:[],f:[]},smooth:sphereMesh(cells),cells:cells.length};
  const raw={v:V.map(p=>p.slice()),f:F.slice(),c:C.map(c=>c.slice())};
  // 3) なめらかに: 中点分割（細分割）＋ 体積を保つ平滑化（Taubin λ|μ）
  let M={V,F,C};
  const subdiv=opts.subdiv!=null?opts.subdiv:1;
  for(let s=0;s<subdiv;s++)M=midSubdiv(M);
  taubin(M,opts.iters||10,0.5,-0.53);
  return{raw,smooth:{v:M.V,f:M.F,c:M.C},cells:cells.length,points:pts.length};
}
function vnormals(V,F){const N=V.map(()=>[0,0,0]);
  for(let k=0;k<F.length;k+=3){const a=F[k],b=F[k+1],c=F[k+2],n=cross(sub(V[b],V[a]),sub(V[c],V[a]));N[a]=add(N[a],n);N[b]=add(N[b],n);N[c]=add(N[c],n);}
  return N.map(n=>len(n)>1e-12?norm(n):[0,0,1]);}
function midSubdiv(M){const V=M.V.map(v=>v.slice()),C=M.C.map(c=>c.slice()),F=[],E=new Map();
  const mid=(a,b)=>{const k=a<b?a*1e6+b:b*1e6+a;let i=E.get(k);if(i==null){i=V.length;V.push(mul(add(V[a],V[b]),0.5));C.push(mul(add(C[a],C[b]),0.5));E.set(k,i);}return i;};
  for(let k=0;k<M.F.length;k+=3){const a=M.F[k],b=M.F[k+1],c=M.F[k+2],ab=mid(a,b),bc=mid(b,c),ca=mid(c,a);
    F.push(a,ab,ca,ab,b,bc,ca,bc,c,ab,bc,ca);}
  return{V,F,C};}
function taubin(M,iters,lam,mu){
  const V=M.V,n=V.length,nb=V.map(()=>new Set());
  for(let k=0;k<M.F.length;k+=3){const a=M.F[k],b=M.F[k+1],c=M.F[k+2];nb[a].add(b);nb[a].add(c);nb[b].add(a);nb[b].add(c);nb[c].add(a);nb[c].add(b);}
  const NB=nb.map(s=>Array.from(s));
  const pass=f=>{const D=V.map((v,i)=>{const a=NB[i];if(!a.length)return[0,0,0];let s=[0,0,0];a.forEach(j=>{s=add(s,V[j]);});return sub(mul(s,1/a.length),v);});
    for(let i=0;i<n;i++)V[i]=add(V[i],mul(D[i],f));};
  for(let it=0;it<iters;it++){pass(lam);pass(mu);}
  // 色も少しなじませる
  for(let it=0;it<2;it++){const C2=M.C.map((c,i)=>{const a=NB[i];if(!a.length)return c;let s=c.slice();a.forEach(j=>{s=add(s,M.C[j]);});return mul(s,1/(a.length+1));});M.C=C2;}
}
function sphereMesh(cells){   // 細胞が 1〜3 個しかないとき
  const V=[],F=[],C=[];const ctr=centroid(cells);let R=0;cells.forEach(x=>{R=Math.max(R,len(sub(x.p,ctr))+(x.r||1));});
  const st=8,sl=12;for(let i=0;i<=st;i++){const th=i/st*Math.PI;for(let j=0;j<sl;j++){const ph=j/sl*6.283;V.push(add(ctr,[R*Math.sin(th)*Math.cos(ph),R*Math.sin(th)*Math.sin(ph),R*Math.cos(th)]));C.push((TYPE_COL[cells[0].t]||TYPE_COL.stem).slice());}}
  for(let i=0;i<st;i++)for(let j=0;j<sl;j++){const a=i*sl+j,b=i*sl+(j+1)%sl,c=a+sl,d=b+sl;F.push(a,c,b,b,c,d);}
  return{v:V,f:F,c:C};
}

// ---------------------------------------------------------------- ゲームへの書き出し
// 主軸を x（前 = 感覚・神経細胞の多い側。なければ鞭毛の反対側）、最も薄い方向を z、半径 1 に正規化 → [[x,y,z,型番号,半径]]
function normalize(cells){
  const ax=axes(cells.map(x=>({p:x.p}))),c=ax.c;
  let ex=ax.e[0].v,ez=ax.e[2].v;
  let fs=0;cells.forEach(x=>{const d=dot(sub(x.p,c),ex);if(x.t==='sensor'||x.t==='nerve')fs+=d;else if(x.t==='flagella')fs-=d*0.5;});
  if(fs<0)ex=mul(ex,-1);
  let up=0;cells.forEach(x=>{if(x.t==='photo'||x.t==='armor')up+=dot(sub(x.p,c),ez);});if(up<0)ez=mul(ez,-1);
  const ey=norm(cross(ez,ex));ez=cross(ex,ey);
  let R=1e-6;const L=cells.map(x=>{const d=sub(x.p,c),q=[dot(d,ex),dot(d,ey),dot(d,ez)];R=Math.max(R,len(q)+(x.r||1));return[q,x];});
  return L.map(([q,x])=>[+(q[0]/R).toFixed(3),+(q[1]/R).toFixed(3),+(q[2]/R).toFixed(3),Math.max(0,TI[x.t]|0),+((x.r||1)/R).toFixed(3)]);
}
function fromCells3(c3){return c3.map(a=>({p:[+a[0],+a[1],+a[2]],t:TYPES[a[3]|0]||'stem',r:+a[4]||0.1}));}
function shape3(cells){
  const ax=axes(cells),l=ax.e.map(e=>Math.max(1e-6,e.lam));
  // 左右対称性: 第2主軸で鏡に映したとき、近くに同じ型の細胞があるか
  const nrm=ax.e[1].v;let sym=0;
  cells.forEach(x=>{const d=sub(x.p,ax.c),q=sub(x.p,mul(nrm,2*dot(d,nrm)));if(cells.some(o=>o.t===x.t&&len(sub(o.p,q))<(x.r||1)*1.2))sym++;});
  return{elong:Math.sqrt(l[0]/l[1]),flat:Math.sqrt(l[1]/l[2]),sym:sym/cells.length};
}
function typeCounts(cells){const t={};cells.forEach(x=>{t[x.t]=(t[x.t]||0)+1;});return t;}
const NAME_A={photo:'ミドリ',flagella:'オヨギ',armor:'カタ',digest:'クイ',sensor:'メダマ',nerve:'ハリ',muscle:'ウゴキ',transport:'ナガレ',toxin:'ドク',chemo:'キイロ',germ:'タネ',stem:'マル'};
const TYPE_GENE={flagella:17,photo:13,armor:2,sensor:7,digest:8,muscle:1,nerve:4,transport:12,toxin:11,chemo:14};
function toOrganism(clump,w){
  const cells=clump.cells,n=cells.length,tc=typeCounts(cells),sh=shape3(cells);
  const base=(w&&w.founder&&w.founder.g)?w.founder.g:null;
  const g=new Array(24).fill(0).map((_,i)=>base?+base[i]||0:0.4);
  // 細胞型の割合を遺伝子に反映
  for(const t in TYPE_GENE){const f=(tc[t]||0)/n;g[TYPE_GENE[t]]=+clamp(Math.max(f>0.04?0.4+f*1.2:0,base?g[TYPE_GENE[t]]*0.6:0.15),0,1).toFixed(4);}
  g[3]=Math.max(g[3],0.7);g[9]=Math.max(g[9],0.55);g[16]=+clamp(0.12+Math.log10(n)*0.16,0,1).toFixed(4);
  if((tc.nerve||0)>0)g[4]=Math.max(g[4],0.35);if((tc.muscle||0)>0)g[1]=Math.max(g[1],0.4);
  g[20]=w&&w.env==='floor'?0.6:0.8;
  // 段階: 神経か筋肉と3種類以上の細胞 → 組織(4)、細長く左右対称で神経と筋肉 → 左右相称(5)、さらに感覚と殻/運動 → 6
  const types=Object.keys(tc).length,tissue=types>=3&&((tc.nerve||0)+(tc.muscle||0))>0;
  let grade=tissue?4:3;
  if(tissue&&sh.elong>=1.6&&sh.sym>=0.45&&(tc.muscle||0)>0&&(tc.nerve||0)+(tc.sensor||0)>0)grade=5;
  if(grade===5&&n>=40&&(tc.sensor||0)>=2&&((tc.armor||0)>=3||(tc.flagella||0)+(tc.muscle||0)>=6))grade=6;
  const form=[clamp(((tc.flagella||0)+(tc.muscle||0))/n*2,0,1),0,clamp((tc.armor||0)/n*2,0,1),clamp((sh.elong-1)/2.5,0,1),
    clamp(1-sh.sym,0,1)*0.5,0,clamp((tc.armor||0)/n*1.5,0,1),clamp((tc.armor||0)/n,0,1),clamp(0.5-(sh.flat-1)*0.15,0,1),0.5].map(v=>+v.toFixed(4));
  const dom=Object.keys(tc).filter(t=>t!=='germ').sort((a,b)=>tc[b]-tc[a])[0]||'stem';
  const shapeName=sh.elong>=2?'ナガ':sh.sym>0.6?'ツイ':sh.flat>1.8?'ヒラ':'カタマリ';
  return{name:(NAME_A[dom]||'マル')+shapeName+' #'+clump.id,g,form,grade,cells:normalize(cells),
    trophic:trophicOf(g),gen:clump.gen||0,source:'CellGenesis',dim:3,
    mc:{cells:n,types,germSoma:true,route:'clonal',R_um:+(radiusOf({cells})*20).toFixed(1),circ:false},
    stats:{kids:clump.kids||0,age:clump.age||0,dist:+(clump.dist||0).toFixed(1),eaten:clump.eaten||0,types:tc,elong:+sh.elong.toFixed(2),sym:+sh.sym.toFixed(2),flat:+sh.flat.toFixed(2),
      relatedness:1,eukaryote:true},
    created:Date.now()};
}
function trophicOf(g){const au=g[13]+g[14],he=g[12]+g[22];
  if(au>0.9||(au>0.5&&he<0.6))return 'plant';if(g[22]>0.6&&au<0.35)return 'carnivore';if(g[10]>0.5&&au<0.45)return 'herbivore';
  if(au>0.3&&he>0.3)return 'omnivore';return 'detritivore';}

// ゲーム用モデル: 細胞から作ったメッシュを体として描き、物理リグは浮遊（泳ぐ微生物と同じ）で動かす
const meshCache=new Map();
function meshOf(c3){
  const key=c3.length+':'+c3.slice(0,6).map(a=>a.join(',')).join('|');
  let m=meshCache.get(key);if(m)return m;
  const cells=fromCells3(c3).map(x=>({p:x.p.map(v=>v*10),t:x.t,r:x.r*10}));    // 半径1 → 10（細胞の大きさ≈1 の単位で分割）
  const M=mesh(cells,{subdiv:1,iters:6}).smooth;
  const v=new Float32Array(M.v.length*3),c=new Float32Array(M.v.length*3);
  M.v.forEach((p,i)=>{v[i*3]=p[0]/10;v[i*3+1]=p[1]/10;v[i*3+2]=p[2]/10;c[i*3]=M.c[i][0];c[i*3+1]=M.c[i][1];c[i*3+2]=M.c[i][2];});
  m={v,c,f:Uint32Array.from(M.f),id:meshCache.size+1};
  if(meshCache.size>200)meshCache.clear();
  meshCache.set(key,m);return m;
}
function buildModel(G,c3){
  const CE=typeof CreatureEngine!=='undefined'?CreatureEngine:null;if(!CE)return null;
  const m=CE.buildRaw(CE.padGenome(G),{arch:'microbe'});
  const s0=3+G[16]*9,Rb=s0*1.7,z0=Rb*1.05;
  const mesh_=meshOf(c3);
  const organs=m.organs.filter(o=>o.type==='core').map(o=>Object.assign({},o,{p:[0,0,z0],size:s0*0.08}));
  organs.push({type:'mesh',p:[0,0,z0],dir:[1,0,0],size:Rb,depth:0,free:1});
  // 表面の感覚細胞 → 眼、鞭毛細胞 → 外へ伸びる鞭毛
  // 胴の芯（メッシュの中に隠れる）: 物理リグが体の厚みを知って、地面に沈まないように太さをメッシュの下面までにする
  let zb=0.3;for(let i=2;i<mesh_.v.length;i+=3)zb=Math.max(zb,-mesh_.v[i]);
  const strokes=m.strokes.slice(0,1).map(st=>Object.assign({},st,{pts:st.pts.slice(0,2).map(q=>({p:[q.p[0]*0.2,q.p[1]*0.2,z0],r:Rb*zb*0.95}))}));
  let eyes=0;
  c3.forEach((a,i)=>{const p=[a[0],a[1],a[2]],rho=len(p),t=TYPES[a[3]|0];if(rho<0.5)return;const u=norm(p),P=add([0,0,z0],mul(p,Rb));
    if(t==='sensor'&&eyes<6){eyes++;organs.push({type:'eye',p:add(P,mul(u,a[4]*Rb*0.6)),dir:u,size:a[4]*Rb*0.55,depth:0,free:1});}
    if(t==='flagella'&&i%2===0){const L=a[4]*Rb*3;strokes.push({pts:[0,0.5,1].map(k=>({p:add(P,add(mul(u,a[4]*Rb+L*k),[0,0,Math.sin(k*3+i)*L*0.1])),r:a[4]*Rb*(0.2-0.1*k)})),
      fiber:1,depth:1,kind:'soft',group:'cilia'});}});
  if(!strokes.some(s=>s.group==='cilia'))strokes.push({pts:[0,1].map(k=>({p:[-k*0.1,0,z0],r:s0*0.02})),fiber:1,depth:1,kind:'soft',group:'cilia'});
  return Object.assign(m,{plan:'cellmesh',arch:'cellmesh',archName:'細胞の形（CellGenesis 3D）',organs,strokes,mesh:mesh_,
    size:Math.max(3,(Rb+z0)/3.0),eyeCount:eyes,legCount:0,cellBody:true});
}

return{createWorld,step,randomClump,newClump,relink,mesh,normalize,toOrganism,buildModel,meshOf,fromCells3,shape3,axes,delaunay,alphaSurface,centroid,radiusOf,fitness,
  TYPES,TYPE_COL,TI};
})();
if(typeof module!=='undefined')module.exports=CellForm3D;
