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
  // 水槽は広め（1辺 110 細胞分）。捕食者は遠くの獲物には気づかず、追いかけるにもエネルギーがいる
  const w={seed,rand:mulberry32(seed),t:0,env:opts.env||'water',L:opts.size||110,
    founder:opts.founder||null,popMax:opts.pop||50,light:opts.light!=null?opts.light:0.6,foodN:opts.food!=null?opts.food:360,
    predMax:opts.predators!=null?opts.predators:0,immig:opts.immigration!==false,   // 外から来る捕食者（既定ではいない。捕食者は生き物の中から進化して現れる）
    clumps:[],food:[],preds:[],nextId:1,hall:[],events:[],stats:{born:0,eaten:0,starved:0,old:0,bites:0,grazed:0,regrown:0,predBorn:0,predStarved:0},firsts:{},noPred:0};
  const np=Math.min(w.predMax,Math.max(0,Math.ceil(w.predMax*0.6)));
  for(let k=0;k<np;k++)w.preds.push(newPred(w,4.5));
  for(let i=0;i<w.foodN;i++)w.food.push(newFood(w));
  // 細菌と溶けた有機物の「スープ」（濃度の場: 11×11×11 の格子）。小さな従属栄養生物の主な餌で、植物のしみ出しと死がいの分解で補われる（微生物ループ: Azam et al. 1983）
  w.FG=11;w.soup=new Float32Array(w.FG**3).fill(0.4);w.soupTmp=new Float32Array(w.FG**3);
  const n0=opts.initial!=null?opts.initial:Math.min(w.popMax,26);
  // 生態系の土台は植物（光合成する塊）。はじめの塊の半分は光合成細胞の多い塊にする（実際の生物量の大半は植物: Bar-On et al. 2018）
  // はじめは単細胞〜数細胞の生き物（半分は光合成する）。多細胞の体は、発生のプログラムの進化で後から大きく複雑になる
  for(let i=0;i<n0;i++){const c=newOrganism(w,randomDNA(w,i%2===0?'photo':'animal'),null,true);place(w,c);w.clumps.push(c);}
  log(w,'start','🧫 3D の水槽に、単細胞〜数細胞の生き物を '+n0+' 個入れた（'+(w.env==='floor'?'海底':'水中')+'）。体は 1 個の細胞から発生のプログラムで育つ');
  return w;
}
function log(w,kind,text){w.events.push({t:w.t,kind,text});if(w.events.length>200)w.events.shift();}
function first(w,key,text){if(key in w.firsts)return;w.firsts[key]=w.t;log(w,key,text);}
function newPred(w,r,at){return{p:at?at.slice():[(w.rand()-.5)*w.L,(w.rand()-.5)*w.L,w.env==='floor'?3:(w.rand()-.5)*w.L*0.6],r,dir:randDir(w.rand),cool:0,target:null,e:3,chase:0,age:0,id:w.nextId++};}
function soupIdx(w,p){const G=w.FG,h=w.L/2,q=k=>clamp(Math.floor((p[k]+h)/w.L*G),0,G-1);return(q(2)*G+q(1))*G+q(0);}
function soupAt(w,p){return w.soup?w.soup[soupIdx(w,p)]:0;}
// スープの更新: 少しずつ補われ（外から流れ込む有機物）、となりの格子へ広がる（拡散）
function soupStep(w){const G=w.FG,S=w.soup,T=w.soupTmp;
  for(let z=0;z<G;z++)for(let y=0;y<G;y++)for(let x=0;x<G;x++){const i=(z*G+y)*G+x;let s=0,m=0;
    if(x>0){s+=S[i-1];m++;}if(x<G-1){s+=S[i+1];m++;}if(y>0){s+=S[i-G];m++;}if(y<G-1){s+=S[i+G];m++;}if(z>0){s+=S[i-G*G];m++;}if(z<G-1){s+=S[i+G*G];m++;}
    T[i]=S[i]+0.15*(s/m-S[i])+0.0015*(0.35-S[i]);}
  S.set(T);}
function newFood(w){const h=w.L/2;return{p:[(w.rand()-.5)*w.L*.95,(w.rand()-.5)*w.L*.95,w.env==='floor'?0.6:(w.rand()-.5)*w.L*.95],e:1};}
function place(w,c){const h=w.L*0.4,ctr=centroid(c.cells),to=[(w.rand()-.5)*2*h,(w.rand()-.5)*2*h,w.env==='floor'?2:(w.rand()-.5)*2*h];
  c.cells.forEach(x=>{x.p=add(sub(x.p,ctr),to);x.v=[0,0,0];});}

// 細胞の型をくじ引き（始祖の型の割合に従う。ないときは一様）
function drawType(w,from){
  // 始祖の型の割合から引く。ただし 3 割は他の型も出る（偶然の集合: 周りの別の細胞も混ざる）
  const tc=from||(w.founder&&w.founder.types&&w.rand()<0.7?w.founder.types:null);
  if(tc){let s=0;for(const k in tc)if(TI[k]!=null)s+=tc[k];let r=w.rand()*s;for(const k in tc){if(TI[k]==null)continue;r-=tc[k];if(r<=0)return k;}}
  const all=['stem','flagella','photo','armor','sensor','digest','muscle','toxin','nerve','transport','chemo'];return all[Math.floor(w.rand()*all.length)];
}
const s_i=c=>c.id&1;
function centroid(cells){let c=[0,0,0];cells.forEach(x=>{c=add(c,x.p);});return mul(c,1/Math.max(1,cells.length));}

// ---------------------------------------------------------------- 塊（体）
function newClump(w,cells,parent,tpl){
  const c={id:w.nextId++,cells,links:[],e:1.5+cells.length*0.12,age:0,gen:parent?parent.gen+1:0,lin:parent?parent.lin:0,kids:0,eaten:0,
    alive:true,dist:0,last:null,escape:0,ph:w.rand()*6.283,freq:0.18+w.rand()*0.1,born:w.t,parent:parent?parent.id:0,
    wave:parent&&parent.wave?parent.wave.map(v=>v+(w.rand()-.5)*0.15):mul(randDir(w.rand),0.2+w.rand()*0.6)};
  if(!c.lin)c.lin=c.id;
  // 体の設計図（おとなの形）。子は設計図の一部（小さな芽）として生まれ、設計図どおりに育つ。かじられた体も設計図に向けて再生する
  if(tpl){c.tpl=tpl;}
  else{const ctr=centroid(cells);c.tpl=cells.map(x=>({p:sub(x.p,ctr),t:x.t,r:x.r}));cells.forEach((x,i)=>{x.k=i;});}
  setTemplate(c);c.had=new Set(cells.map(x=>x.k));
  relink(c);return c;
}
// 設計図のつながり（接している細胞どうし）と、芽から育つ順番（中心に近い細胞から幅優先）
function setTemplate(c){
  const T=c.tpl,n=T.length,adj=T.map(()=>[]);
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if(len(sub(T[i].p,T[j].p))<(T[i].r+T[j].r)*1.2){adj[i].push(j);adj[j].push(i);}
  let s0=0,bd=1e9;T.forEach((x,i)=>{const d=len(x.p);if(d<bd){bd=d;s0=i;}});
  const order=[s0],seen=new Set([s0]);for(let q=0;q<order.length;q++)for(const b of adj[order[q]])if(!seen.has(b)){seen.add(b);order.push(b);}
  T.forEach((x,i)=>{if(!seen.has(i))order.push(i);});
  c.tadj=adj;c.order=order;
}
// 設計図の座標 → いまの体の座標（Horn 1987 の四元数法で、いまある細胞に最もよく重なる回転と平行移動を求める）
function fitFrame(c){
  const cs=c.cells.filter(x=>x.k!=null&&c.tpl[x.k]);
  const P=cs.map(x=>x.p),Q=cs.map(x=>c.tpl[x.k].p),n=P.length;
  if(!n)return null;
  let pc=[0,0,0],qc=[0,0,0];for(let i=0;i<n;i++){pc=add(pc,P[i]);qc=add(qc,Q[i]);}pc=mul(pc,1/n);qc=mul(qc,1/n);
  if(n<3)return{rot:v=>v,pc,qc};
  const S=[[0,0,0],[0,0,0],[0,0,0]];
  for(let i=0;i<n;i++){const a=sub(Q[i],qc),b=sub(P[i],pc);for(let r=0;r<3;r++)for(let k=0;k<3;k++)S[r][k]+=a[r]*b[k];}
  const[[xx,xy,xz],[yx,yy,yz],[zx,zy,zz]]=S;
  const N=[[xx+yy+zz,yz-zy,zx-xz,xy-yx],[yz-zy,xx-yy-zz,xy+yx,zx+xz],[zx-xz,xy+yx,-xx+yy-zz,yz+zy],[xy-yx,zx+xz,yz+zy,-xx-yy+zz]];
  let sh=0;N.forEach(r=>r.forEach(v=>{sh+=Math.abs(v);}));
  let q=c._q||[1,0,0,0];
  for(let it=0;it<30;it++){const u=[0,1,2,3].map(r=>N[r][0]*q[0]+N[r][1]*q[1]+N[r][2]*q[2]+N[r][3]*q[3]+sh*q[r]);const l=Math.hypot(...u)||1;q=u.map(v=>v/l);}
  c._q=q;const[w0,x0,y0,z0]=q;
  const rot=v=>{const t=mul(cross([x0,y0,z0],v),2);return add(add(v,mul(t,w0)),cross([x0,y0,z0],t));};
  return{rot,pc,qc};
}
// 成長と再生: 設計図にあって体にない細胞を、すでにある隣の細胞のそばに 1 つ作る
function grow(w,c){
  const cs=c.cells,have=new Set(cs.map(x=>x.k));if(have.size>=c.tpl.length)return false;
  const fr=fitFrame(c);if(!fr)return false;
  // 再生（なくした細胞を作り直す）には幹細胞（未分化の細胞）が要る（プラナリアの新生細胞: Reddien & Sánchez Alvarado 2004）。発生の途中の成長は要らない
  const canRegen=cs.some(x=>x.t==='stem')||cs.length<=3;
  for(const k of c.order){if(have.has(k)||!c.tadj[k].some(j=>have.has(j)))continue;
    if(c.had.has(k)&&!canRegen)continue;
    const T=c.tpl[k],p=add(fr.rot(sub(T.p,fr.qc)),fr.pc);
    if(cs.some(o=>len(sub(o.p,p))<(o.r+T.r)*0.85))continue;
    cs.push({p,v:[0,0,0],t:T.t,r:T.r,k});
    if(c.had.has(k)){w.stats.regrown++;first(w,'regrow','🌱 かじられた塊が、なくした細胞を設計図どおりに作り直した（再生）');}
    else{c.had.add(k);w.stats.grown=(w.stats.grown||0)+1;}
    return true;}
  return false;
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
  // 表面からの深さ（接触のつながりをたどる）と、近くに輸送細胞があるか（2つ先まで）
  const depth=new Array(n).fill(-1),q=[];for(let i=0;i<n;i++)if(nb[i].length<7){depth[i]=0;q.push(i);}
  while(q.length){const a=q.shift();for(const b of nb[a])if(depth[b]<0){depth[b]=depth[a]+1;q.push(b);}}
  c.depth=depth.map(d=>d<0?0:d);
  c.supplied=cs.map((x,i)=>x.t==='transport'||nb[i].some(j=>cs[j].t==='transport'||nb[j].some(k=>cs[k].t==='transport')));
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
function randomClump(w,n,bias){
  const cl={cells:[]};
  const pickB=()=>Array.isArray(bias)?bias[Math.floor(w.rand()*bias.length)]:bias;
  for(let i=0;i<n;i++)stick(w,cl,bias&&w.rand()<0.55?pickB():drawType(w));
  return newClump(w,cl.cells,null);
}


// ================================================================ 発生（1 個の細胞から体ができるしくみ）
// 動物や植物の体は、別々の細胞が集まってできるのではなく、1 個の細胞（受精卵・胞子）が分裂して離れずにできる（クローン型の多細胞化:
// 単細胞のボトルネック。Grosberg & Strathmann 2007; Ratcliff et al. 2012）。遺伝子がもっているのは「形そのもの」ではなく「発生のしかた」で、
// 進化で変わるのもこの発生のプログラム（エボデボ: Carroll 2005; Davidson & Erwin 2006）。ここでは次の 4 つで体をつくる。
//   1. 向きのある細胞分裂（Gillies & Cabernard 2011）と、後端の成長帯からの伸長（体軸の伸長）
//   2. 位置情報: 前後（AP）・背腹（DV）・表面からの深さの濃度勾配（モルフォゲン）を細胞が読み、しきい値で運命が決まる（Wolpert 1969 の位置情報、フランス国旗モデル）
//      ＋体節時計の周期的な信号（時計と波面モデル: Cooke & Zeeman 1976; Oates et al. 2012）＋肢芽の先端からの距離（近位―遠位）
//   3. 遺伝子制御ネットワーク: 細胞の型ごとに「どの信号でオンになるか」の重み（DNA の後半）。最も強くオンになった型になる
//   4. 対称性: 左右相称（左右の位置情報を鏡に映す）か、放射相称（肢芽を体軸のまわりに等間隔に置く）
//   体の細胞はみな同じ DNA をもち、位置によって違う型になる（細胞分化）。64 細胞以上の体は、生殖細胞がないと子を残せない（生殖細胞と体細胞の分業: Weismann; Kirk 2005; Michod 2007）
const DNA={SIZE:0,AXIS:1,FLAT:2,POST:3,BILAT:4,SEG:5,LIMB:6,LLEN:7,LPOS:8,LN:9,COMPACT:10,FREQ:11,LATINH:12,GRN:13};
// 位置の信号: [常にオン, 前後AP, 背腹DV, 表面, 体節の周期信号, 肢の遠位, 正中―側方ML, 頭部形成体, 体節の偶奇]
//   頭部形成体: 前端から広がる信号（シュペーマンの形成体・頭部の組織化中心: Spemann & Mangold 1924）
//   体節の偶奇: 1 節おきにオンになる信号（ショウジョウバエのペアルール遺伝子: Nüsslein-Volhard & Wieschaus 1980）→ 節ごとに違う型がくり返せる
const GRN_IN=9;
const DNA_LEN=DNA.GRN+TYPES.length*GRN_IN;
function hashDNA(d){let h=2166136261;for(let i=0;i<d.length;i++){h^=Math.round(d[i]*997);h=Math.imul(h,16777619)>>>0;}return h;}
function randomDNA(w,bias){
  const d=new Float32Array(DNA_LEN);for(let i=0;i<DNA_LEN;i++)d[i]=w.rand();
  d[DNA.SIZE]=w.rand()*0.4;            // はじめは単細胞〜数細胞
  d[DNA.LIMB]=w.rand()*0.45;            // 肢はまだない（しきい値 0.5 を超えたら肢芽ができる）
  d[DNA.BILAT]=w.rand()*0.45;           // 左右相称もまだない（0.5 を超えたら）
  d[DNA.SEG]=w.rand()*0.12;             // 体節時計もまだない
  const W=(t,j)=>DNA.GRN+TI[t]*GRN_IN+j;
  for(const t of TYPES)d[W(t,0)]=0.25+w.rand()*0.3;   // 型ごとの基本のオンになりやすさ
  if(bias==='photo'){d[W('photo',0)]=0.9;d[W('photo',3)]=0.8;}
  else if(bias==='animal'){d[W('flagella',0)]=0.75;d[W('flagella',3)]=0.8;d[W('digest',0)]=0.7;}
  return d;
}
function mutateDNA(w,d){
  const n=Float32Array.from(d);
  for(let i=0;i<n.length;i++)if(w.rand()<0.05){const g=(w.rand()+w.rand()+w.rand()-1.5)*0.18;n[i]=clamp(n[i]+g,0,1);}
  if(w.rand()<0.08){const i=Math.floor(w.rand()*n.length);n[i]=w.rand();}                 // まれな大きな変異
  if(w.rand()<0.15)n[DNA.SIZE]=clamp(n[DNA.SIZE]+(w.rand()-0.45)*0.16,0,1);          // 分裂回数（体の大きさ）は変わりやすい
  if(w.rand()<0.05){const a=Math.floor(w.rand()*TYPES.length),b=Math.floor(w.rand()*TYPES.length);   // 遺伝子の重複と転用: ある型の制御を別の型へ写す（Ohno 1970）
    for(let j=1;j<GRN_IN;j++)n[DNA.GRN+b*GRN_IN+j]=clamp(n[DNA.GRN+a*GRN_IN+j]+(w.rand()-.5)*0.1,0,1);}
  return n;
}
// 細胞どうしの押し合い（重なりを解く）と接着（いちばん近い細胞から離れすぎない）
function relaxDev(P,compact,flat,iters){
  const n=P.length;
  for(let it=0;it<iters;it++){
    let c=[0,0,0];P.forEach(p=>{c=add(c,p);});c=mul(c,1/n);
    for(let i=0;i<n;i++){let nd=1e9,nj=-1;
      for(let j=0;j<n;j++){if(j===i)continue;const d=sub(P[j],P[i]),L=len(d);if(L<nd){nd=L;nj=j;}
        if(L<1.96&&j>i){const u=L>1e-6?mul(d,1/L):[1,0,0],f=(1.98-L)*0.5;P[i]=sub(P[i],mul(u,f));P[j]=add(P[j],mul(u,f));}}
      if(nj>=0&&nd>2.08){const u=norm(sub(P[nj],P[i]));P[i]=add(P[i],mul(u,(nd-2)*0.5));}
      P[i]=add(P[i],mul(sub(c,P[i]),0.01*compact));P[i][2]*=1-0.08*flat;}}
}
function develop(d){
  const rng=mulberry32(hashDNA(d));
  const N=Math.max(1,Math.min(90,Math.round(Math.pow(2,d[DNA.SIZE]*6.5))));
  const axis=d[DNA.AXIS],flat=d[DNA.FLAT],post=d[DNA.POST],compact=d[DNA.COMPACT];
  // 1. 分裂: 後端の成長帯の細胞ほど分裂しやすく、分裂の向きは体軸（x）にそろいやすい
  const P=[[0,0,0]];
  for(let k=1;k<N;k++){
    let xmin=1e9;P.forEach(p=>{if(p[0]<xmin)xmin=p[0];});
    let tot=0;const wt=P.map(p=>{const v=1+post*8*Math.exp(-(p[0]-xmin)/1.5);tot+=v;return v;});
    let r=rng()*tot,pi=0;for(;pi<P.length-1;pi++){r-=wt[pi];if(r<=0)break;}
    const par=P[pi],sgn=(par[0]-xmin<2&&post>0.3)?-1:(rng()<0.5?-1:1);
    let dd=add(mul([sgn,0,0],axis*1.5),mul(randDir(rng),1-axis*0.7));dd[2]*=1-flat*0.9;dd=norm(dd);
    P.push(add(par,mul(dd,2)));relaxDev(P,compact,flat,2);}
  relaxDev(P,compact,flat,8);
  let c=[0,0,0];P.forEach(p=>{c=add(c,p);});c=mul(c,1/P.length);P.forEach((p,i)=>{P[i]=sub(p,c);});
  // 4a. 左右相称: 左半分を捨て、右半分を鏡に映す（正中の細胞はそのまま）
  let body=P.map((p,i)=>({p,o:i}));
  const bilat=d[DNA.BILAT]>0.5&&N>=4;
  if(bilat){const keep=body.filter(x=>x.p[1]>=-0.4),out=[];
    keep.forEach(x=>{out.push(x);if(x.p[1]>0.9){const q=[x.p[0],-x.p[1],x.p[2]];if(!out.some(o=>len(sub(o.p,q))<1.7))out.push({p:q,o:x.o+0.5});}});
    body=out.sort((a,b)=>a.o-b.o);const Q=body.map(x=>x.p);relaxDev(Q,compact,flat,4);body.forEach((x,i)=>{x.p=Q[i];});}
  // 位置情報（モルフォゲンの濃度）
  let xmn=1e9,xmx=-1e9,zmn=1e9,zmx=-1e9;body.forEach(x=>{xmn=Math.min(xmn,x.p[0]);xmx=Math.max(xmx,x.p[0]);zmn=Math.min(zmn,x.p[2]);zmx=Math.max(zmx,x.p[2]);});
  const n=body.length,nb=body.map((x,i)=>body.filter((o,j)=>j!==i&&len(sub(o.p,x.p))<2.4).length);
  const depth=new Array(n).fill(-1),q=[];nb.forEach((k,i)=>{if(k<6){depth[i]=0;q.push(i);}});
  while(q.length){const a=q.shift();for(let j=0;j<n;j++)if(depth[j]<0&&len(sub(body[j].p,body[a].p))<2.4){depth[j]=depth[a]+1;q.push(j);}}
  const segF=d[DNA.SEG]<0.15?0:1+d[DNA.SEG]*4;
  let ymx=0;body.forEach(x=>{ymx=Math.max(ymx,Math.abs(x.p[1]));});
  const sig=(p,dep,dist)=>{const ap=xmx>xmn?(p[0]-xmn)/(xmx-xmn):0.5,dv=zmx-zmn>1?(p[2]-zmn)/(zmx-zmn):0.5;
    return[1,ap,dv,dep<=0?1:Math.exp(-dep),segF?0.5+0.5*Math.cos(6.283*segF*ap):0.5,dist,
      Math.min(1,Math.abs(p[1])/(ymx+1)),Math.exp(-(1-ap)*5),segF?0.5+0.5*Math.cos(3.1416*segF*ap):0.5];};
  const cells=body.map((x,i)=>({p:x.p,s:sig(x.p,depth[i],0)}));
  // 肢芽: 体の表面の決まった前後位置から、細胞が外へ伸びる（近位→遠位）。左右相称なら左右一対、そうでなければ体軸のまわりに放射状
  let limbs=0;
  if(d[DNA.LIMB]>0.5&&n>=4){const np=1+Math.floor(d[DNA.LN]*3.99),L=1+Math.round(d[DNA.LLEN]*4);
    for(let i=0;i<np;i++){const apT=clamp(d[DNA.LPOS]+(i-(np-1)/2)*0.25,0.05,0.95);
      const dirs=bilat?[[0,1,-0.35],[0,-1,-0.35]]:[[0,Math.cos(i*6.283/np),Math.sin(i*6.283/np)]];
      for(const dir0 of dirs){const dir=norm(dir0);
        let best=-1,bv=-1e9;cells.forEach((x,j)=>{if(j>=n)return;const ap=xmx>xmn?(x.p[0]-xmn)/(xmx-xmn):0.5;if(Math.abs(ap-apT)>0.2)return;const v=dot(x.p,dir);if(v>bv){bv=v;best=j;}});
        if(best<0)continue;let p=cells[best].p;
        for(let k=1;k<=L;k++){const qq=add(p,mul(dir,2));if(cells.some(o=>len(sub(o.p,qq))<1.8))break;cells.push({p:qq,s:sig(qq,0,k/L),limb:1});p=qq;limbs++;}}}}
  // 3. 遺伝子制御ネットワーク: 細胞の型ごとに、位置の信号の重みつきの和を計算し、最も大きい型になる
  cells.forEach(x=>{x.sc=[];let bt=0,bv=-1e9;for(let t=0;t<TYPES.length;t++){let v=0;for(let j=0;j<GRN_IN;j++)v+=(d[DNA.GRN+t*GRN_IN+j]-0.5)*4*x.s[j];x.sc.push(v);if(v>bv){bv=v;bt=t;}}x.t=TYPES[bt];});
  // 側方抑制（ノッチ―デルタのシグナル: Collier et al. 1996）: となりの細胞の多くがすでに同じ型になっている細胞は、次に強い型へ切り替わる。
  //   これで、同じ信号を受けた細胞どうしでも違う型が散らばって現れる（感覚細胞・生殖細胞が点々と生まれるしくみ）。強さは DNA の LATINH
  const li=d[DNA.LATINH];
  if(li>0.2&&cells.length>=3)for(let pass=0;pass<2;pass++)cells.forEach((x,i)=>{
    const nbs=cells.filter((o,j)=>j!==i&&len(sub(o.p,x.p))<2.4);if(nbs.length<2)return;
    const same=nbs.filter(o=>o.t===x.t).length/nbs.length;if(same<1-li*0.6)return;
    const ti=TI[x.t],best=x.sc[ti];let b2=-1,v2=-1e9;x.sc.forEach((v,t)=>{if(t!==ti&&v>v2){v2=v;b2=t;}});
    if(b2>=0&&best-v2<li*3)x.t=TYPES[b2];});
  return{cells:cells.map(x=>({p:x.p,t:x.t,r:1})),order:cells.map((x,i)=>i),limbs,bilat,segF,n:cells.length};
}
// 発生のプログラムから生き物をつくる。adult=true ならおとなの体、false なら 1 細胞（受精卵）から
function newOrganism(w,dna,parent,adult){
  const dv=develop(dna),T=dv.cells;
  const cells=(adult?dv.order:dv.order.slice(0,1)).map(k=>({p:T[k].p.slice(),v:[0,0,0],t:T[k].t,r:1,k}));
  const c=newClump(w,cells,parent,T.map(x=>({p:x.p,t:x.t,r:1})));
  c.order=dv.order.slice();c.dna=dna;c.dev={limbs:dv.limbs,bilat:dv.bilat,segF:dv.segF};
  c.freq=0.1+dna[DNA.FREQ]*0.3;
  if(T.length>=2)first(w,'multi','🔗 多細胞化: 1 個の細胞が分裂して、離れずに一つの体になった（クローン型）');
  if(dv.bilat&&T.length>=8)first(w,'bilat','🪞 左右相称: 左右で鏡に映したように同じ位置情報を読む体ができた');
  if(dv.segF&&T.length>=16)first(w,'segment','🐛 体節: 体節時計の周期的な信号で、前後に同じ型の細胞がくり返す体ができた');
  if(dv.limbs)first(w,'limb','🦵 肢芽: 体の表面の決まった位置から細胞が外へ伸び、先端の細胞が別の型になった（近位―遠位）');
  if(T.length>=8&&T.some((x,i)=>x.t==='sensor'&&T.some(o=>o.t==='nerve'&&len(sub(o.p,x.p))<2.4)))first(w,'eye','👁 眼の芽生え: 感覚細胞と神経細胞がとなり合う体ができた');
  if(T.length>=64&&T.some(x=>x.t==='germ'))first(w,'germ','🧫 生殖細胞と体細胞の分業: 大きな体の中に、子をつくる細胞が分かれた');
  return c;
}

// ---------------------------------------------------------------- 1ステップ
function step(w){
  w.t++;
  const sub_=1,dt=0.24;   // 慣性のない（過減衰の）運動なので、1 ステップ 1 回の計算で安定
  for(let s=0;s<sub_;s++)for(const c of w.clumps)physics(w,c,dt);
  // 光の取り合い: 水槽に届く光の量は決まっていて、光合成する表面の細胞で分ける（植物が増えすぎると 1 細胞あたりの光が減る）
  let ps=0;for(const c of w.clumps)c.cells.forEach((x,i)=>{if(x.t==='photo'&&(!c.nb||c.nb[i]<7))ps++;});
  w.lightShare=Math.min(1,(w.lightCap||500)/Math.max(1,ps));
  for(const c of w.clumps){ecology(w,c);}
  predators(w);
  reproduce(w);
  // 片付け
  if(w.clumps.some(c=>!c.alive)){
    // 死がいは分解されてスープに戻る（物質の循環）
    if(w.soup)w.clumps.forEach(c=>{if(!c.alive&&c.cells.length){const i=soupIdx(w,centroid(c.cells));w.soup[i]=Math.min(1.5,w.soup[i]+0.015*c.cells.length);}});
    w.clumps=w.clumps.filter(c=>c.alive);}
  if(w.soup&&w.t%5===0)soupStep(w);
  for(let k=0;k<2;k++)if(w.food.length<w.foodN&&w.rand()<0.6)w.food.push(newFood(w));
  // 全滅しないように、少なくなったら新しい偶然の塊が流れ込む
  if(w.immig&&w.clumps.length<16&&w.t%20===0){const c=newOrganism(w,randomDNA(w,w.rand()<0.5?'photo':'animal'),null,true);place(w,c);w.clumps.push(c);log(w,'immig','🫧 新しい単細胞の生き物が流れ込んだ');}
  // 動物（光合成の少ない塊）がほとんどいなくなったら、ときどき動く塊が流れ込む（動物のすき間を探り続ける）
  if(w.immig&&w.t%200===100){const an=w.clumps.filter(c=>c.cells.filter(x=>x.t==='photo').length<c.cells.length*0.3).length;
    if(an<3){const c=newOrganism(w,randomDNA(w,'animal'),null,true);place(w,c);w.clumps.push(c);log(w,'immig','🫧 動く単細胞の生き物が流れ込んだ');}}
  if(w.t%50===0)hallOfFame(w);
}

// 物理（1サブステップ）— 低レイノルズ数（Re = ρUL/μ ≈ 0.01〜1）の世界: 慣性がなく、力をかけるのをやめた瞬間に止まる（Purcell 1977）。
//   単位: 長さ 1 = 10 μm（細胞の半径）、時間 1 ≈ 0.37 秒。速度 = 力 ÷ 抵抗（ストークス抵抗 ζ = 6πμa を細胞ごとに 1 とおく）
//   ・鞭毛 1 本の推進力 ≈ 3.6 pN（クラミドモナス: 鞭毛の動きと抵抗力理論から）→ 単独の細胞で約 50 μm/s
//   ・細長い部分の抵抗は横向きが縦向きの 2 倍（抵抗力理論: Gray & Hancock 1955; Lauga & Powers 2009）
//   ・筋肉は縮む向きにしか力を出さず、縮む速さが速いほど力が落ちる（Hill 1938 の力―速度関係、a/F0 = 0.25）
//   ・使ったエネルギー = 鞭毛・筋肉がした仕事 ÷ 効率（筋肉 25%）
const ZETA=1.0,CT=0.25,CN=0.5,F_FLAG=1.8,F_MUS=1.6,VMAX=2.5,HILL_A=0.25,EFF=0.25;
// 細胞の型ごとの水との密度差（正: 沈む）。光合成細胞はガス胞・脂質で浮きやすく（Walsby 1994）、殻（鉱物）は重い
const DENS={photo:-0.012,armor:0.05,stem:0.012,digest:0.012,muscle:0.015,nerve:0.012,sensor:0.012,flagella:0.01,transport:0.012,germ:0.012,toxin:0.015,chemo:0.01};
function physics(w,c,dt){
  const cs=c.cells,n=cs.length,F=cs.map(()=>[0,0,0]),t=w.t*0.24;
  const ctr=centroid(cs);
  const burst=c.escape>0?2.0:1;
  // 舵取りの準備: いまの進む向きと、目標の向き（感覚細胞が決める）
  let head=null,side=null,turnAx=null,g=0;
  if(c.steer){const tv=c.thrust&&len(c.thrust)>0.3?c.thrust:(c.vel&&len(c.vel)>0.01?c.vel:null);
    if(tv){head=norm(tv);const d=c.steer.dir,perp=sub(d,mul(head,dot(d,head)));turnAx=cross(head,d);g=c.steer.gain;
      if(len(perp)>1e-3)side=norm(perp);}}
  let work=0;
  // 受け身のばね（接している細胞どうし・共通の隣どうし）
  for(const l of c.links){const a=cs[l.i],b=cs[l.j],d=sub(b.p,a.p),L=len(d)||1e-6,u=mul(d,1/L);
    let f=l.k*2.2*(L-l.rest);
    // 筋肉: 接している筋肉細胞のつながりが、体を伝わる波（位相 l.ph）に合わせて縮む。Hill の力―速度関係で縮む速さとともに力が落ちる
    const mus=l.k===1?(a.t==='muscle'?1:0)+(b.t==='muscle'?1:0):0;
    if(mus){let act=Math.max(0,Math.sin(t*c.freq*6.283*burst+c.ph+l.ph));
      // 曲がって向きを変える: 目標の側にある筋肉を強く、反対側を弱く縮める（左右の筋肉の非対称な収縮）
      if(side&&g>0){const m=sub(mul(add(a.p,b.p),0.5),ctr);act*=clamp(1+g*6*Math.sign(dot(m,side)),0.2,1.8);}
      const vs=-dot(sub(b.v||[0,0,0],a.v||[0,0,0]),u);                       // 縮む速さ
      const h=vs>=0?Math.max(0,(1-vs/VMAX)/(1+vs/(HILL_A*VMAX))):Math.min(1.5,1-0.5*vs/VMAX);
      const fm=F_MUS*mus*act*h;f+=fm;if(vs>0)work+=fm*vs*dt;}
    F[l.i]=add(F[l.i],mul(u,f));F[l.j]=sub(F[l.j],mul(u,f));}
  // 重なりの反発（結ばれていない細胞どうし）
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){const d=sub(cs[j].p,cs[i].p),s=cs[i].r+cs[j].r,L2=dot(d,d);
    if(L2<s*s*0.9){const L=Math.sqrt(L2)||1e-6,f=(s*0.95-L)*1.5;if(f>0){const u=mul(d,1/L);F[i]=sub(F[i],mul(u,f));F[j]=add(F[j],mul(u,f));}}}
  // 推進: 表面の鞭毛細胞は外側へ水をかき、反作用で体を内側へ押す。
  //   向きを変えるときは、目標へ回す向きのトルクを生む鞭毛を強く、逆の鞭毛を弱く打つ（クラミドモナスの走光性: 左右の鞭毛の打ち方の差）
  let th=[0,0,0];
  // 単細胞〜3 細胞の小さな体では、どの細胞も鞭毛をもち泳ぐ（単細胞の真核生物は、泳ぐ・食べる・光合成するを 1 個でこなす。
  //   分業は多細胞になってから: 鞭毛をもったままでは分裂しにくい「鞭毛の制約」Buss 1987; Margulis 1981）
  const gen=n<=3;
  // 泳ぐ向き: 多細胞の体では、鞭毛・繊毛は体の前後軸にそろって後ろへ水をかき、体を前へ進める
  //   （繊毛をもつ幼生・クシクラゲ・プラナリアの繊毛の協調した打ち方: Tamm 2014; Gilpin et al. 2020）。前後軸は発生で決まった体の x 軸
  //   1〜3 細胞の体は、まっすぐ泳いでときどき向きを変える（走って転がる: Berg & Brown 1972）。濃度が上がっている間は向きを変えにくい
  if(!c.runDir||w.rand()<((c.cTrend||0)>0?0.002:0.012))c.runDir=randDir(w.rand);
  let fwd=c.runDir;
  if(!gen&&c.tpl){const frF=fitFrame(c);if(frF)fwd=norm(frF.rot([1,0,0]));}
  for(let i=0;i<n;i++){const x=cs[i];if((x.t!=='flagella'&&!gen)||(c.nb&&c.nb[i]>=7))continue;
    const o=sub(x.p,ctr);
    let f=mul(fwd,F_FLAG*burst*(x.t==='flagella'?1:0.5));
    if(turnAx&&g>0){const tq=cross(o,f);f=mul(f,clamp(1+g*8*Math.sign(dot(tq,turnAx)),0.2,1.8));}
    F[i]=add(F[i],f);th=add(th,f);x._fa=f;}
  c.thrust=th;
  // 形を保つ力（細胞骨格・細胞外基質）: 体の設計図をいまの体に重ねた位置へ、各細胞をゆるく引き戻す（形状マッチング: Müller et al. 2005）
  if(c.tpl&&n>=3){const fr=fitFrame(c);if(fr)for(let i=0;i<n;i++){const x=cs[i],T=c.tpl[x.k];if(!T)continue;
    const gp=add(fr.rot(sub(T.p,fr.qc)),fr.pc);F[i]=add(F[i],mul(sub(gp,x.p),0.35));}}
  // 浮力と重さ（沈降・浮上）
  const floor=w.env==='floor';
  for(let i=0;i<n;i++)F[i][2]-=(DENS[cs[i].t]||0.012)*(floor?3:1);
  // 速度を求める（慣性なし）: 細胞ごとのストークス抵抗＋つながりごとの異方抵抗のもとで、力とつり合う速度（ヤコビ反復）
  // 対角成分を重くしたヤコビ反復（各細胞の自分のつながりの抵抗 s_i を両辺に足す → 対角優位で必ず収束する）。
  //   以前は、接する細胞が多い詰まった体で反復が発散し、細胞が水槽の端まで飛ぶことがあった
  const S=new Float32Array(n);for(const l of c.links){if(l.k<1)continue;S[l.i]+=CN*0.5;S[l.j]+=CN*0.5;}
  let V=F.map(f=>mul(f,1/ZETA));
  for(let it=0;it<3;it++){const D=cs.map(()=>[0,0,0]);
    for(const l of c.links){if(l.k<1)continue;const a=cs[l.i],b=cs[l.j],d=sub(b.p,a.p),L=len(d)||1e-6,u=mul(d,1/L);
      const vm=mul(add(V[l.i],V[l.j]),0.5),vt=mul(u,dot(vm,u)),vn=sub(vm,vt);
      const gr=floor&&(a.p[2]<a.r*1.3||b.p[2]<b.r*1.3)?2.5:1;   // 海底: 地面との摩擦も異方的（Hu et al. 2009）
      const f=add(mul(vt,CT*gr),mul(vn,CN*gr));D[l.i]=sub(D[l.i],mul(f,0.5));D[l.j]=sub(D[l.j],mul(f,0.5));}
    V=F.map((f,i)=>mul(add(add(f,D[i]),mul(V[i],S[i])),1/(ZETA+S[i])));}
  for(let i=0;i<n;i++){const sp=len(V[i]);if(sp>4)V[i]=mul(V[i],4/sp);}   // 念のための速さの上限（約 100 μm/s の 4 倍）
  // 鞭毛の仕事（推進力 × その細胞の速度の、前に進んだ分）
  for(let i=0;i<n;i++){const x=cs[i];if(x._fa){const p_=dot(x._fa,V[i]);if(p_>0)work+=p_*dt;x._fa=null;}}
  c.work=(c.work||0)+work;
  const h=w.L/2;
  for(let i=0;i<n;i++){const x=cs[i];x.v=V[i];x.p=add(x.p,mul(V[i],dt));
    for(let k=0;k<3;k++){const lo=k===2&&floor?x.r:-h+x.r,hi=h-x.r;if(x.p[k]<lo)x.p[k]=lo;else if(x.p[k]>hi)x.p[k]=hi;}}
}

const isPlantC=c=>c.cells.filter(y=>y.t==='photo').length>=c.cells.length*0.3;
// 捕食できる体: 16 細胞以上・消化細胞 2 以上・運動細胞（鞭毛か筋肉）2 以上、そして感覚細胞が神経細胞に接している（眼と神経のつながり）
//   体のつくりが整った系統だけが捕食者になる（毎ステップ数えると重いので、体が変わったときだけ調べ直す）
function canHunt(c){const key=c.cells.length+':'+c.cells.reduce((a,x)=>a+(TI[x.t]|0)*(x.k+1),0);if(c._hk===key)return c._hunt;
  const cs=c.cells;let d=0,m=0;cs.forEach(x=>{if(x.t==='digest')d++;else if(x.t==='flagella'||x.t==='muscle')m++;});
  let eye=false;if(cs.length>=16&&d>=2&&m>=2&&!isPlantC(c))for(const x of cs){if(x.t!=='sensor')continue;if(cs.some(o=>o.t==='nerve'&&len(sub(o.p,x.p))<(o.r+x.r)*1.2)){eye=true;break;}}
  c._hk=key;c._hunt=eye;return eye;}
// 生態: 光合成・捕食（餌）・維持費・老化
function ecology(w,c){
  const cs=c.cells,n=cs.length,ctr=centroid(cs);
  if(c.last)c.dist+=len(sub(ctr,c.last));c.last=ctr;c.age++;
  if(c.escape>0)c.escape--;
  const h=w.L/2;let gain=0,cost=0,photoG=0;
  for(let i=0;i<n;i++){const x=cs[i];cost+=COST[x.t]||.0008;
    // 拡散の限界: 表面から2層より深い細胞は、近くに輸送細胞がないと酸素・栄養が届かず維持費がかさむ（Harvey 1928）
    if(c.depth&&c.depth[i]>=2&&!(c.supplied&&c.supplied[i]))cost+=0.0003*(c.depth[i]-1);
    const surf=!c.nb||c.nb[i]<7;
    if(x.t==='photo'&&surf)photoG+=0.0042*w.light*(w.lightShare||1)*(0.35+0.65*clamp((x.p[2]+h)/w.L,0,1));
    if(x.t==='chemo'&&surf)gain+=0.0009;}
  if(c.escape>0)cost+=0.0008*n;
  // 移動のコスト: 水の抵抗に逆らって動いた分の仕事（速さの2乗×大きさ）
  const vel=c.lastC?sub(ctr,c.lastC):[0,0,0];c.lastC=ctr;c.vel=vel;
  // 動いたコスト: 鞭毛と筋肉がした仕事 ÷ 効率（25%）。慣性がないので、仕事はすべて水の粘性で熱になる
  cost+=(c.work||0)*0.004/EFF;c.work=0;
  // 舵取りの目標（5ステップごと）: 感覚細胞が感じる範囲の捕食者から逃げ、餌へ向かう。神経細胞がないと体の向きを変えられない
  if(w.t%5===0){const sens=cs.filter(x=>x.t==='sensor').length,nerv=cs.filter(x=>x.t==='nerve').length;c.steer=null;
    if(sens&&nerv){
      // 感覚の届く距離は、体の中心から最も外にある感覚細胞までの距離のぶん伸びる（触角・眼柄のように突き出た感覚細胞ほど遠くを感じる）
      let reachOut=0;cs.forEach(x=>{if(x.t==='sensor')reachOut=Math.max(reachOut,len(sub(x.p,ctr)));});
      const range=8+sens*3+reachOut,gain=0.06*Math.min(1,nerv/Math.max(1,n*0.06));let dir=null;
      for(const p of w.preds){const d=sub(ctr,p.p),L_=len(d);if(L_<range+p.r){dir=norm(d);break;}}
      // 自分より大きな「捕食する生き物」が近くにいたら逃げる
      if(!dir)for(const o of w.clumps){if(o===c||!o.ctr||!(o.kills>0)||o.cells.length<n*1.25)continue;const d=sub(ctr,o.ctr);if(len(d)<range+o.R){dir=norm(d);c.escape=Math.max(c.escape,20);break;}}
      // 捕食できる体（消化・感覚・神経がそろう）は、自分よりずっと小さな動物を追う
      if(!dir&&canHunt(c)){let bd=range*range,bf=null;for(const o of w.clumps){if(o===c||!o.ctr||o.cells.length*1.25>n||isPlantC(o))continue;const d=sub(o.ctr,ctr),d2=dot(d,d);if(d2<bd){bd=d2;bf=d;}}if(bf)dir=norm(bf);}
      if(!dir&&cs.some(x=>x.t==='digest')){let bd=range*range,bf=null;for(const f of w.food){const d=sub(f.p,ctr),d2=dot(d,d);if(d2<bd){bd=d2;bf=d;}}
        if(cs.filter(x=>x.t==='photo').length<n*0.3)for(const o of w.clumps){if(o===c||!o.ctr)continue;const d=sub(o.ctr,ctr),d2=dot(d,d);if(d2<bd&&o.cells.some(y=>y.t==='photo')){bd=d2;bf=d;}}
        if(bf)dir=norm(bf);
        // 化学走性: 近くに餌の粒がなければ、スープの濃い方へ向かう（濃度の勾配を前後左右上下で比べる）
        if(!dir&&w.soup){const g=[0,1,2].map(k=>{const a=ctr.slice(),b=ctr.slice();a[k]+=6;b[k]-=6;return soupAt(w,a)-soupAt(w,b);});if(len(g)>0.01)dir=norm(g);}}
      if(dir){c.steer={dir,gain};first(w,'steer','🧠 感覚細胞と神経細胞をもつ体が、左右の鞭毛・筋肉の動きに差をつけて向きを変え、餌へ向かうようになった');}}}
  // 成長と再生: 蓄えを使って、設計図にある細胞を 1 つずつ作る（芽から育つ・かじられた所を作り直す）
  //   発生中の細胞の数は指数関数的に増える（どの細胞も分裂できる）ので、体が大きいほど一度に多くの細胞を作れる（約 1 割ずつ。蓄えしだい）
  if(w.t%4===(c.id%4)&&cs.length<c.tpl.length&&c.e>0.3+n*0.015){let made=0;const k=Math.max(1,Math.floor(n*0.1));
    for(let j=0;j<k&&c.e>0.3+cs.length*0.015;j++){if(!grow(w,c))break;c.e-=0.1;made++;}if(made)relink(c);}
  // 食作用（原生生物の捕食）: 光合成の少ない小さな体（2〜3 細胞）は、自分より細胞の少ない体を丸ごと飲み込める。単細胞の藻類はこうした捕食者のもとで数か月のうちに多細胞の群体へ進化する（Boraas et al. 1998; Herron et al. 2019）
  if(c.phago>0)c.phago--;
  //   大きな動物も、消化細胞があれば自分の細胞数の 1/4 までの生き物を丸ごと飲み込める（口の大きさで食べられる獲物が決まる: プランクトンの捕食者と獲物の大きさの比、Hansen et al. 1994）。
  //   大きくなるほど食べられる相手が増え、獲物は大きくなるか、殻・毒をもつことで逃れる → 大きさと防御の軍拡競争
  const gape=n<=3?n-1:(cs.some(x=>x.t==='digest')?Math.floor(n/4):0);
  if(!c.phago&&gape>=1&&w.t%2===0&&!isPlantC(c)){
    for(const o of w.clumps){if(o===c||!o.alive||!o.ctr||o.cells.length>gape||len(sub(o.ctr,ctr))>c.R+o.R+0.6)continue;
      if(o.cells.some(y=>y.t==='armor'||y.t==='toxin')&&w.rand()<0.7){c.phago=20;break;}   // 殻・毒は飲み込みにくい
      o.alive=false;gain+=0.25*o.cells.length+0.15+Math.max(0,o.e)*0.5;c.phago=n<=3?60:25;if(n>=4)c.kills=(c.kills||0)+1;if(n>=8)first(w,'engulf','🐋 大きな動物が、口に入る大きさの生き物を丸ごと飲み込んだ（大きいほど食べられる相手が増える）');c.phagoN=(c.phagoN||0)+1;w.stats.phago=(w.stats.phago||0)+1;
      first(w,'phago','🦠 食作用: 小さな生き物が、さらに小さな単細胞を丸ごと飲み込んだ（原生生物の捕食。4 細胞以上の体は飲み込まれない → 多細胞化をうながす）');break;}}
  // 捕食（肉食）: 消化・感覚・神経がそろった体は、自分よりずっと小さな動物（光合成の少ない体）の細胞をかじり取る。
  //   はじめからいる捕食者ではなく、体のつくりが整った系統から後になって現れる（大型の獲物を食べる捕食の最古の証拠はカンブリア紀前期: Bengtson 2002; Zhao et al. 2022）
  //   口の大きさの制約: 獲物は自分の細胞数の 8 割以下。殻は 85% で防ぎ、毒の細胞をかじると逆に消化細胞を失う（刺胞・毒による防御）
  if(c.bite>0)c.bite--;
  if(!c.bite&&w.t%3===1&&canHunt(c)){
    for(const o of w.clumps){if(o===c||!o.alive||!o.ctr||o.cells.length*1.25>n||isPlantC(o)||len(sub(o.ctr,ctr))>c.R+o.R+1)continue;let done=false;
      for(let xi=0;xi<cs.length&&!done;xi++){const x=cs[xi];if(x.t!=='digest')continue;
        for(let j=0;j<o.cells.length;j++){const y=o.cells[j];if(len(sub(y.p,x.p))>x.r+y.r+0.8)continue;done=true;
          if(y.t==='armor'&&w.rand()<0.85){c.bite=15;break;}
          if(y.t==='toxin'&&w.rand()<0.6){cs.splice(xi,1);keepLargest(c);relink(c);c.bite=40;first(w,'sting','☠ 毒の細胞をかじった捕食者が、逆に消化細胞を失った（毒による防御）');break;}
          o.cells.splice(j,1);gain+=0.6;c.kills=(c.kills||0)+1;c.bite=10;o.escape=Math.max(o.escape||0,30);w.stats.preyed=(w.stats.preyed||0)+1;
          if(!o.cells.length)o.alive=false;else{keepLargest(o);relink(o);}
          if(c.kills===3)first(w,'carn','🦈 捕食者の誕生: 消化・感覚・神経をそろえた体が、自分より小さな生き物を追いかけて食べるようになった（世代 '+c.gen+'）');
          break;}}
      if(done)break;}}
  // 植物を食べる（草食）: 消化細胞が、ほかの塊の光合成細胞に触れるとかじり取る。かじられた植物は死なずに再生する
  c.ctr=ctr;c.R=radiusOf(c,ctr);
  if(c.graze>0)c.graze--;
  const photoN=cs.filter(x=>x.t==='photo').length;
  if(!c.graze&&w.t%3===0&&photoN<n*0.3&&cs.some(x=>x.t==='digest')){
    for(const o of w.clumps){if(o===c||!o.alive||!o.ctr||len(sub(o.ctr,ctr))>c.R+o.R+1)continue;let done=false;
      for(const x of cs){if(x.t!=='digest')continue;
        for(let j=0;j<o.cells.length;j++){const y=o.cells[j];if(y.t!=='photo'||len(sub(y.p,x.p))>x.r+y.r+0.8)continue;
          o.cells.splice(j,1);gain+=0.45;c.graze=12;w.stats.grazed++;done=true;
          if(!o.cells.length)o.alive=false;else{keepLargest(o);relink(o);}
          first(w,'graze','🐛 草食: 消化細胞をもつ塊が、植物（光合成する塊）をかじって食べた');break;}
        if(done)break;}
      if(done)break;}}
  // 光合成でできた有機物の 15% は水にしみ出してスープになる（植物プランクトンの細胞外放出: Baines & Pace 1991）
  if(photoG){gain+=photoG*0.85;if(w.soup){const i=soupIdx(w,ctr);w.soup[i]=Math.min(1.5,w.soup[i]+photoG*0.15*0.6);}}
  // スープを食べる: 表面の消化細胞が細菌・有機物をこし取る。鞭毛の水流でこし取る水の量が増える（ろ過速度: Fenchel 1986）。
  //   小さな体（1〜3 細胞）は、光合成細胞以外のどの細胞も食作用で少しずつ取り込める
  if(w.soup){const si=soupIdx(w,ctr),C=w.soup[si],nfl=cs.filter(x=>x.t==='flagella').length,flow=1+0.25*Math.min(8,nfl+(n<=3?n:0));let up=0;
    cs.forEach((x,i)=>{const surf=!c.nb||c.nb[i]<7;if(!surf)return;
      if(x.t==='digest')up+=0.004;else if(n<=3&&x.t!=='photo')up+=0.002;else if(x.t==='stem')up+=0.0008;});
    up*=C*flow;if(up>0){gain+=up;w.soup[si]=Math.max(0,C-up*0.6);}
    c.cTrend=C-(c.lastSoup!=null?c.lastSoup:C);c.lastSoup=C;}
  // 餌を食べる: 消化細胞（未分化の細胞も少しだけ）が近くの餌を取り込む。鞭毛がつくる水流で取り込める範囲が広がる（ろ過食: Short et al. 2006）
  const nf=cs.filter(x=>x.t==='flagella').length,reach=1.4+Math.min(2,nf*0.25);
  for(let k=w.food.length-1;k>=0;k--){const f=w.food[k];
    if(len(sub(f.p,ctr))>Math.sqrt(n)*2.2+6)continue;
    const genF=n<=3;   // 小さな体の細胞は、どの型でも食作用で餌を取り込める（ただし効率は低い）
    for(const x of cs){if(x.t!=='digest'&&x.t!=='stem'&&!(genF&&x.t!=='photo'))continue;
      if(len(sub(f.p,x.p))<x.r+reach){gain+=x.t==='digest'?1.0:(x.t==='stem'?0.3:0.5);w.food.splice(k,1);c.eaten++;break;}}}
  // 分業の利益: 細胞の種類が多い体ほど、同じ細胞から多くのエネルギーを得る（Michod 2007 の凸型トレードオフ）
  //   種類の数ではなく「細胞の種類の実効数」（割合も考えたシャノン多様度の指数）で数える。ほとんど 1 種類の体に数個だけ別の細胞が混ざっても、分業にはならない
  {const tc={};cs.forEach(x=>{tc[x.t]=(tc[x.t]||0)+1;});let hh=0;for(const k in tc){const q_=tc[k]/n;hh-=q_*Math.log(q_);}
    gain*=1+0.3*Math.max(0,Math.min(6,Math.exp(hh))-1);}   // 仕事を分け合う利益は大きい（分業の凸型トレードオフ: Michod 2007）
  c.e+=gain-cost;
  if(c.e<0){c.alive=false;w.stats.starved++;return;}
  // 寿命は体の大きさの 1/4 乗に比例して長くなる（Lindstedt & Calder 1981）。小さな生き物ほど世代が早く回る
  const life=c.dna?150*Math.pow(Math.max(1,c.tpl.length),0.25):1300+n*20;
  if(c.age>life){c.alive=false;w.stats.old++;}
}

// 捕食者: 口に入る大きさ（半径）の塊を、気づける範囲（感覚の届く距離）の中でだけ追いかけ、触れた表面の細胞をかじる
//   ・動くとエネルギーを使う（速さ²×体の大きさ³）。食べられなければ飢えて死に、たくさん食べると殖える（ロトカ＝ヴォルテラ型の個体数の増減）
//   ・かじったあとは消化の時間（処理時間: Holling 1959 の II 型の機能の反応）→ 1 匹が食べられる量には上限がある
//   ・子の口の大きさは少し変わる（大きな獲物を食べられる捕食者が現れうる）
function predators(w){
  const h=w.L/2,floor=w.env==='floor',born=[];
  for(const p of w.preds){
    p.age++;const sz=Math.pow(p.r/4.5,3);
    if(p.cool>0)p.cool--;
    const sense=20+p.r*2;
    if(w.t%10===0||!p.target||!p.target.alive){
      let best=null,bd=sense*sense;
      for(const c of w.clumps){const ctr=centroid(c.cells),d=sub(ctr,p.p),d2=dot(d,d);if(d2>bd+400)continue;
        const R_=radiusOf(c,ctr);if(R_>p.r*1.15)continue;   // 大きすぎる塊は口に入らない（Boraas et al. 1998）
        if(d2<bd){bd=d2;best=c;}}
      if(best!==p.target)p.chase=0;p.target=best;}
    let dir=p.dir,speed=0.18;
    if(p.target&&p.cool<=0){dir=norm(sub(centroid(p.target.cells),p.p));speed=0.55*Math.pow(4.5/p.r,0.3);p.chase++;
      if(p.chase>260){p.target=null;p.cool=40;p.chase=0;}}   // 追いつけない獲物はあきらめる
    else if(w.rand()<0.03)p.dir=randDir(w.rand),dir=p.dir;
    if(floor)dir=norm([dir[0],dir[1],0]);
    p.p=add(p.p,mul(dir,p.cool>0?speed*0.4:speed));
    for(let k=0;k<3;k++){const lo=k===2&&floor?p.r*0.6:-h+p.r,hi=h-p.r;if(p.p[k]<lo)p.p[k]=lo;if(p.p[k]>hi)p.p[k]=hi;}
    p.e-=0.0012*sz+0.02*speed*speed*sz;
    if(p.e<0){p.dead=true;w.stats.predStarved++;first(w,'predstarve','🥀 獲物を捕まえられなかった捕食者が飢えて死んだ（追いかけるのにもエネルギーがいる）');continue;}
    if(p.e>6*sz&&w.preds.length+born.length<w.predMax){p.e/=2;const r=clamp(p.r*Math.exp((w.rand()-.5)*0.25),3,14);
      born.push(Object.assign(newPred(w,r,p.p),{e:p.e}));w.stats.predBorn++;}
    if(p.cool>0||!p.target)continue;
    const c=p.target,cs=c.cells;
    // 感覚細胞: 近づく捕食者に早く気づいて逃げる（推進が一時的に強まる）
    const sens=cs.filter(x=>x.t==='sensor').length;
    if(sens&&len(sub(centroid(cs),p.p))<p.r+8+sens*2){c.escape=Math.max(c.escape,30);}
    let hit=-1,hd=1e9;cs.forEach((x,i)=>{const d=len(sub(x.p,p.p));if(d<p.r+x.r&&d<hd){hd=d;hit=i;}});
    if(hit<0)continue;
    const x=cs[hit];
    if(x.t==='toxin'&&w.rand()<0.5){p.cool=60;p.target=null;first(w,'toxin','☠ 毒の細胞をかじった捕食者が逃げ出した');continue;}
    if(x.t==='armor'&&w.rand()<0.85){p.cool=20;continue;}
    cs.splice(hit,1);w.stats.bites++;p.cool=30;p.e+=x.t==='photo'?0.35:0.5;p.chase=0;
    if(!cs.length){c.alive=false;w.stats.eaten++;p.target=null;continue;}
    if(x.t==='photo')w.stats.grazed++;
    keepLargest(c);relink(c);
    // 一口かじったら離れる（植物は一部を食べられるだけで生き残る）
    if(w.rand()<0.6)p.target=null;
  }
  w.preds=w.preds.filter(p=>!p.dead).concat(born);
  // 捕食者がいなくなったら、しばらくして外から入ってくる
  if(!w.preds.length&&w.predMax>0){if(++w.noPred>1500){w.noPred=0;w.preds.push(newPred(w,4.5));log(w,'predimmig','🦠 捕食者が外から入ってきた');}}else w.noPred=0;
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
    // おとなになってから（体の 85% 以上まで育ってから）、1 個の細胞（受精卵・胞子）を出す。子はそこから発生して育つ
    if(n<c.tpl.length*0.85||c.age<60)continue;
    // 64 細胞以上の体は、生殖細胞がないと子を残せない（ボルボックスの仲間では 16〜32 細胞のユードリナはどの細胞からでも殖え、
    //   64〜128 細胞のプレオドリナから生殖細胞と体細胞が分かれ始める: Kirk 2005; Herron & Michod 2008）
    if(c.tpl.length>=64&&!c.cells.some(x=>x.t==='germ'))continue;
    const need=0.4+0.03*c.tpl.length;   // 卵に持たせる栄養（親の投資）
    if(c.e<need+0.4+n*0.03)continue;
    // すみかの上限は植物と動物で別（植物は光、動物は餌で養える数が決まる）。植物のほうがずっと多い
    const isPlant=x=>x.cells.filter(y=>y.t==='photo').length>=x.cells.length*0.3,pl=isPlant(c);
    const same=w.clumps.filter(o=>o.alive&&isPlant(o)===pl).length+born.filter(o=>isPlant(o)===pl).length;
    if(same>=(pl?w.popMax*0.7:w.popMax*0.35)||w.clumps.length+born.length>=w.popMax*1.05){
      // 満員（すみかがない）: 飢えかけている塊がいるときだけ、その場所に入れ替わる。育ち盛りの子は蓄えが少なくても飢えていなければ残る
      let worst=null;for(const o of w.clumps)if(o!==c&&o.alive&&isPlant(o)===pl&&o.e<0.25&&(!worst||o.e<worst.e))worst=o;
      if(!worst)continue;worst.alive=false;w.stats.starved++;}
    const kid=c.dna?newOrganism(w,mutateDNA(w,c.dna),c,false):mutateClump(w,c);
    c.e-=need;kid.e=need;c.kids++;w.stats.born++;
    const ctr=centroid(c.cells),off=add(ctr,mul(randDir(w.rand),radiusOf(c,ctr)+radiusOf(kid)+1));
    const kc=centroid(kid.cells);kid.cells.forEach(x=>{x.p=add(sub(x.p,kc),off);x.v=[0,0,0];});
    born.push(kid);
    if(c.kids===1)first(w,'repro','🥚 生き物が 1 個の細胞の子を出した。子は親から受け継いだ発生のプログラム（少し変異あり）で育つ');
  }
  born.forEach(k=>w.clumps.push(k));
}
function mutateClump(w,c){
  // 親の形をコピー（体の向きはそのまま）
  const src=c.tpl||c.cells.map(x=>({p:x.p,t:x.t,r:x.r}));
  const cells=src.map(x=>({p:x.p.slice(),v:[0,0,0],t:x.t,r:x.r}));
  const cl={cells};
  const nm=1+(w.rand()<0.5?1:0)+(w.rand()<0.25?1:0)+(w.rand()<0.1?1:0);
  const notes=[];
  for(let k=0;k<nm;k++){
    const r=w.rand();
    if(r<0.32){const tc={};cells.forEach(x=>tc[x.t]=(tc[x.t]||0)+1);
      const t=w.rand()<0.75?drawType(w,tc):drawType(w,null);if(stick(w,cl,t))notes.push('add');}
    else if(r<0.44&&cells.length>3){   // 表面の細胞が 1 個なくなる
      const ctr=centroid(cells);let far=0;cells.forEach((x,i)=>{if(len(sub(x.p,ctr))>len(sub(cells[far].p,ctr)))far=i;});
      const i=w.rand()<0.5?far:Math.floor(w.rand()*cells.length);cells.splice(i,1);keepLargest(cl);notes.push('del');}
    else if(r<0.52){const x=cells[Math.floor(w.rand()*cells.length)];x.t=w.rand()<0.7?drawType(w,null):drawType(w);notes.push('type');}
    else if(r<0.63){if(mirrorModule(w,cl))notes.push('mirror');}
    else if(r<0.71){if(repeatModule(w,cl))notes.push('repeat');}
    else if(r<0.84){if(limbModule(w,cl,w.rand()<0.6))notes.push('limb');}
    else if(r<0.93){if(segmentModule(w,cl))notes.push('segment');}
    else{if(eyeModule(w,cl))notes.push('eye');}
  }
  // 変異した設計図から、中心に近い細胞のつながった小さな芽を切り出して子にする
  const ctr=centroid(cl.cells),T=cl.cells.map(x=>({p:sub(x.p,ctr),t:x.t,r:x.r}));
  const tmp={tpl:T};setTemplate(tmp);const m=Math.min(T.length,Math.max(3,Math.ceil(T.length*0.2)));
  const seed=tmp.order.slice(0,m).map(k=>({p:T[k].p.slice(),v:[0,0,0],t:T[k].t,r:T[k].r,k}));
  const kid=newClump(w,seed,c,T);kid.freq=clamp(c.freq+(w.rand()-.5)*0.04,0.08,0.4);kid.ph=c.ph+(w.rand()-.5)*0.6;
  kid.notes=notes;
  if(notes.includes('mirror'))first(w,'mirror','🪞 部品の鏡像複製: 体の片側の細胞のまとまりが反対側にも作られた（左右対称の芽生え）');
  if(notes.includes('repeat'))first(w,'repeat','🔁 部品の繰り返し: 細胞のまとまりが体の軸に沿って繰り返された（体節の芽生え）');
  if(notes.includes('limb'))first(w,'limb','🦵 付属肢: 体の表面から細胞の列が外へ伸びた（肢・触手の芽生え。先端に鞭毛・感覚・消化などの細胞）');
  if(notes.includes('segment'))first(w,'segment','🐛 体節の追加: 体の端の輪切り一層ぶんがそっくり繰り返され、体が一節長くなった');
  if(notes.includes('eye'))first(w,'eye','👁 眼の芽生え: 体の前の表面に感覚細胞が加わり、その下の細胞が神経になった');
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
// 付属肢: 表面の細胞から外へ細胞の列（2〜5個）を伸ばす。根元は筋肉、先端は鞭毛・感覚・消化・殻・毒のどれか。
//   体の主軸から横へ向かいやすい（左右に出る肢）。pair なら左右相称の面で鏡に映した反対側にも同じ肢を作る（Hox 遺伝子による肢の位置決めの単純化: Carroll 2005）
function limbModule(w,cl,pair){
  const cs=cl.cells;if(cs.length<3)return false;
  const ax=axes(cs),ctr=ax.c,u=ax.e[0].v,nrm=ax.e[1].v;let Rm=0;cs.forEach(x=>{Rm=Math.max(Rm,len(sub(x.p,ctr)));});
  const nb=x=>cs.filter(o=>o!==x&&len(sub(o.p,x.p))<(o.r+x.r)*1.2).length;
  const cand=cs.filter(x=>len(sub(x.p,ctr))>Rm*0.45&&nb(x)<6);if(!cand.length)return false;
  const S=cand[Math.floor(w.rand()*cand.length)];
  let out=sub(S.p,ctr);out=sub(out,mul(u,dot(out,u)*0.6));if(len(out)<1e-6)out=nrm;let d=norm(out);
  const bend=mul(randDir(w.rand),0.25),L=2+Math.floor(w.rand()*4);
  const tipT=['flagella','sensor','digest','armor','toxin','muscle'][Math.floor(w.rand()*6)];
  const made=[];let p=S.p;
  for(let k=1;k<=L;k++){d=norm(add(d,mul(bend,0.4)));const q=add(p,mul(d,2*S.r));
    if(cs.some(o=>len(sub(o.p,q))<(o.r+S.r)*0.9)||made.some(o=>len(sub(o.p,q))<1.8))break;
    const t=k===L?tipT:(w.rand()<0.6?'muscle':'stem');made.push({p:q,v:[0,0,0],t,r:S.r});p=q;}
  if(!made.length)return false;
  made.forEach(x=>cs.push(x));
  if(pair){made.forEach(x=>{const dd=sub(x.p,ctr),q=sub(x.p,mul(nrm,2*dot(dd,nrm)));
    if(!cs.some(o=>len(sub(o.p,q))<(o.r+x.r)*0.9))cs.push({p:q,v:[0,0,0],t:x.t,r:x.r});});}
  keepLargest(cl);return true;
}
// 体節の追加: 主軸の端の「輪切り一層」（そこに付いた肢ごと）を、主軸に沿って一節ぶんずらして繰り返す
function segmentModule(w,cl){
  const cs=cl.cells;if(cs.length<4)return false;
  const ax=axes(cs),u=ax.e[0].v,sgn=w.rand()<0.5?-1:1;
  let mx=-1e9;cs.forEach(x=>{mx=Math.max(mx,sgn*dot(sub(x.p,ax.c),u));});
  const slab=cs.filter(x=>sgn*dot(sub(x.p,ax.c),u)>mx-2.1);if(!slab.length||slab.length>24)return false;
  const sh=mul(u,sgn*2*slab[0].r);let added=0;
  slab.forEach(x=>{const q=add(x.p,sh);if(cs.some(o=>len(sub(o.p,q))<(o.r+x.r)*0.9))return;cs.push({p:q,v:[0,0,0],t:x.t,r:x.r});added++;});
  keepLargest(cl);return added>0;
}
// 眼の芽生え: 体の前のほう（主軸の端）の表面に感覚細胞を加え、その下の細胞を神経にする
function eyeModule(w,cl){
  const cs=cl.cells;if(cs.length<3)return false;
  const ax=axes(cs),u=ax.e[0].v,sgn=w.rand()<0.5?-1:1;
  const front=cs.slice().sort((a,b)=>sgn*(dot(sub(b.p,ax.c),u)-dot(sub(a.p,ax.c),u)))[Math.floor(w.rand()*Math.min(4,cs.length))];
  const d=norm(sub(front.p,ax.c)),q=add(front.p,mul(d,2*front.r));
  if(cs.some(o=>len(sub(o.p,q))<(o.r+front.r)*0.9))return false;
  cs.push({p:q,v:[0,0,0],t:'sensor',r:front.r});front.t='nerve';return true;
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
// 体の複雑さ: 細胞数（log2）× 細胞の種類の実効数（シャノン多様度の指数）× 左右対称性、と付属肢（先端の細胞）の数
function complexity(cells){const t={};cells.forEach(x=>{t[x.t]=(t[x.t]||0)+1;});let h=0;const n=cells.length;for(const k in t){const p=t[k]/n;h-=p*Math.log(p);}
  const sym=n>=3?shape3(cells).sym:0;let tips=0;cells.forEach((x,i)=>{let k=0;for(let j=0;j<n;j++)if(j!==i&&len(sub(cells[j].p,x.p))<(cells[j].r+x.r)*1.2)k++;if(k===1)tips++;});
  return{ci:+(Math.log2(Math.max(2,n))*Math.exp(h)*(0.5+sym)).toFixed(2),eff:+Math.exp(h).toFixed(2),sym:+sym.toFixed(2),tips};}
function fitness(c){const kinds=new Set(c.cells.map(x=>x.t)).size;return c.kids*2+c.age/400+c.dist/60+c.cells.length*0.2+kinds*0.5+(c.ci||0)*0.3;}
function hallOfFame(w){
  for(const c of w.clumps){if(!c.alive||c.cells.length<4||(c.kids<2&&c.age<900))continue;
    if(c.ci==null){const cx=complexity(c.tpl||c.cells);c.ci=cx.ci;c.cx=cx;}
    const f=fitness(c);const ex=w.hall.find(h=>h.id===c.id);
    // 記録する形は「設計図」（かじられて欠けた今の体ではなく、生まれたときの完全な形）
    const snap={id:c.id,lin:c.lin,gen:c.gen,kids:c.kids,age:c.age,dist:+c.dist.toFixed(1),eaten:c.eaten,fit:+f.toFixed(2),t:w.t,cx:c.cx,kills:c.kills||0,
      cells:(c.tpl||c.cells).map(x=>({p:x.p.slice(),t:x.t,r:x.r}))};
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
  if((clump.kills||0)>=3){g[22]=Math.max(g[22],0.75);g[13]=Math.min(g[13],0.3);g[14]=Math.min(g[14],0.3);}   // 捕食してきた系統は肉食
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
    stats:{kills:clump.kills||0,kids:clump.kids||0,age:clump.age||0,dist:+(clump.dist||0).toFixed(1),eaten:clump.eaten||0,types:tc,elong:+sh.elong.toFixed(2),sym:+sh.sym.toFixed(2),flat:+sh.flat.toFixed(2),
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
  // 植物（独立栄養）はその場にとどまり、それ以外は泳ぐ（植物か動物かの判定と同じ規則で決める）
  const plantLike=trophicOf(Array.from(G))==='plant';
  return Object.assign(m,{plan:'cellmesh',arch:'cellmesh',archName:'細胞の形（CellGenesis 3D）',organs,strokes,mesh:mesh_,sessility:plantLike?0.8:0,
    size:Math.max(3,(Rb+z0)/3.0),eyeCount:eyes,legCount:0,cellBody:true});
}

return{createWorld,step,randomClump,newClump,relink,fitFrame,complexity,canHunt,develop,randomDNA,mutateDNA,newOrganism,DNA,DNA_LEN,mesh,normalize,toOrganism,buildModel,meshOf,fromCells3,shape3,axes,delaunay,alphaSurface,centroid,radiusOf,fitness,
  TYPES,TYPE_COL,TI};
})();
if(typeof module!=='undefined')module.exports=CellForm3D;
