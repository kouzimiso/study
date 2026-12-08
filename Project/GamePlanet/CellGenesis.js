/**
 * CellGenesis.js — 微生物が集まって「一つの生命（多細胞の個体）」になるまでのシミュレーション（DOM なし）
 *
 * CellGenesis.html（画面）と creature-test.html（テスト）から読み込む。classic script・グローバル定数 CellGenesis を定義。
 * 依存: なし。
 *
 * 流れ（各段階の根拠は CellGenesis_設計と文献.md）
 *   1. 原核生物（細菌・古細菌）が栄養・光・化学エネルギーを取り込んで分裂する
 *   2. 内部共生: 宿主が好気性細菌を取り込んで消化せずに抱え込む → ミトコンドリアをもつ真核細胞（Margulis 1967, Lane & Martin 2010）
 *      さらにシアノバクテリアを抱え込むと葉緑体（光合成する真核細胞）
 *   3. 多細胞化の二つの経路（Grosberg & Strathmann 2007）
 *      ・クローン型（staying together）: 分裂した娘細胞が離れない。体の細胞はみな同じ親から → 血縁度 ≈ 1
 *      ・集合型（coming together）: 飢えた細胞がシグナルを出して集まる（細胞性粘菌）。血縁度 < 1 で、裏切り者が出やすい
 *   4. 分業: クローン型で大きくなった群体だけが、生殖細胞と体細胞（鞭毛・光合成・殻・感覚・神経・筋肉…）に分かれる（Kirk 2005, Michod 2007）
 *   5. 個体の誕生: 分業した群体は、生殖細胞から単細胞の子を出して殖える「一つの生命」になる（主要な進化的移行: Maynard Smith & Szathmáry 1995）
 *
 * API
 *   create(opts) → world            opts: {seed, O2, light, nutrient, predators, start:'prokaryote'|'eukaryote', initial, maxCells}
 *   step(world)                      1ステップ進める
 *   bodies(world) → [body]           いま結合している細胞の塊（2細胞以上）
 *   toOrganism(body, world) → org    ゲームに取り込める形（遺伝子24・体形10・進化段階・多細胞情報・細胞の配置）
 *   world.births                     誕生した個体の記録（toOrganism の結果）
 *   world.events                     出来事の記録 {t, kind, text}
 *
 * 単位: 長さ μm、時間は「ステップ」（細胞周期の約1/100）。描画のため細胞は実物より大きめ（原核 3μm・真核 7μm 程度）。
 */
const CellGenesis=(function(){
'use strict';
const GC=24;
// 細胞の型（ゲームの細胞型と同じ遺伝子に対応）
const TYPES=['stem','flagella','photo','armor','sensor','digest','muscle','nerve','transport','germ','toxin','chemo'];
const TYPE_NAME={stem:'未分化',flagella:'鞭毛（運動）',photo:'光合成',armor:'殻',sensor:'感覚',digest:'消化',muscle:'筋肉',nerve:'神経',
  transport:'輸送',germ:'生殖',toxin:'毒',chemo:'化学合成'};
const TYPE_COL={stem:[.78,.74,.66],flagella:[.3,1,.8],photo:[.3,.95,.35],sensor:[1,.92,.3],armor:[.7,.62,.48],transport:[.35,.8,1],
  digest:[1,.55,.15],nerve:[.55,.6,1],toxin:[.8,.2,1],chemo:[1,.85,.2],muscle:[1,.3,.3],germ:[.12,.5,.2]};
const TYPE_GENE={flagella:17,photo:13,armor:2,sensor:7,digest:8,muscle:1,nerve:4,transport:12,toxin:11,chemo:14};
const GENE_NAMES=['外皮（極性出芽）','筋肉','装甲','接着','神経','神経維持','走化性','感覚','消化','幹細胞','触媒','毒','代謝（輸送）',
  '光合成','化学合成','APレート','体格','運動','耐熱','耐寒','水適応','生殖','攻撃','寿命'];

const clamp=(v,a,b)=>v<a?a:v>b?b:v;
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}

// ---------------------------------------------------------------- 世界
function create(opts){
  opts=opts||{};
  const seed=opts.seed!=null?opts.seed:(Math.random()*1e9)|0;
  const W=opts.size||720,G=36;
  const w={seed,rand:mulberry32(seed),t:0,W,R:W/2,G,
    O2:opts.O2!=null?opts.O2:0.21,light:opts.light!=null?opts.light:0.7,nutrient:opts.nutrient!=null?opts.nutrient:0.6,
    mutation:opts.mutation!=null?opts.mutation:0.06,settle:opts.settle||0,maxCells:opts.maxCells||900,
    N:new Float32Array(G*G),S:new Float32Array(G*G),tmp:new Float32Array(G*G),
    cells:[],byId:new Map(),preds:[],nextId:1,bodyState:new Map(),births:[],events:[],firsts:{},
    sources:[],stats:{born:0,eaten:0,starved:0,old:0,phago:0}};
  for(let i=0;i<G*G;i++)w.N[i]=0.5*w.nutrient;
  // 有機物のたまり場（栄養の勾配をつくる）
  for(let k=0;k<3;k++){const a=w.rand()*6.283,r=w.rand()*w.R*0.6;w.sources.push({x:Math.cos(a)*r,y:Math.sin(a)*r});}
  const n0=opts.initial||140,euk=opts.start==='eukaryote';
  for(let i=0;i<n0;i++){const a=w.rand()*6.283,r=Math.sqrt(w.rand())*w.R*0.85;
    const c=addCell(w,Math.cos(a)*r,Math.sin(a)*r,randomGenome(w,euk),null);
    if(euk){c.euk=1;c.mito=1;if(c.g[13]>0.55)c.plast=1;c.r=radiusOf(c);}}
  const np=opts.predators!=null?opts.predators:8;
  for(let k=0;k<np;k++)w.preds.push({x:(w.rand()-.5)*w.R,y:(w.rand()-.5)*w.R,r:16,dir:w.rand()*6.283,cool:0});
  log(w,'start',euk?'真核細胞（ミトコンドリアをもつ）から開始':'原核生物（細菌・古細菌）から開始');
  return w;
}
function randomGenome(w,euk){
  const g=new Float32Array(GC);for(let i=0;i<GC;i++)g[i]=w.rand();
  // 細胞は小さく、単純なものから。暮らし方（光合成・化学合成・従属栄養）はばらばら
  g[16]=w.rand()*0.3;g[3]=w.rand()*0.7;g[9]=w.rand()*0.6;g[4]=w.rand()*(euk?0.7:0.25);g[1]=w.rand()*(euk?0.7:0.25);
  const mode=w.rand();
  if(mode<0.3){g[13]=0.6+w.rand()*0.4;g[8]=w.rand()*0.3;}          // 光合成（シアノバクテリア型）
  else if(mode<0.45){g[14]=0.6+w.rand()*0.4;g[13]=w.rand()*0.2;}   // 化学合成
  else{g[8]=0.45+w.rand()*0.55;g[13]=w.rand()*0.3;}                 // 従属栄養（有機物を吸収・捕食）
  return g;
}
function radiusOf(c){return c.euk?6.5+c.g[16]*4:2.8+c.g[16]*1.6;}
function addCell(w,x,y,g,parent){
  const c={id:w.nextId++,x,y,g,e:parent?0:0.55,age:0,euk:parent?parent.euk:0,mito:parent?parent.mito:0,plast:parent?parent.plast:0,
    lin:parent?parent.lin:0,fid:0,dir:w.rand()*6.283,links:[],role:'free',type:'stem',agg:0,alive:true,starve:0,gen:parent?parent.gen+1:0,r:0};
  if(!c.lin)c.lin=c.id;c.fid=c.id;c.r=radiusOf(c);c.type=dominantType(c);
  w.cells.push(c);w.byId.set(c.id,c);return c;
}
function log(w,kind,text){w.events.push({t:w.t,kind,text});if(w.events.length>300)w.events.shift();}
function first(w,key,text){if(w.firsts[key])return false;w.firsts[key]=w.t;log(w,key,text);return true;}

// ---------------------------------------------------------------- 場（栄養・集合シグナル）
function fi(w,x,y){const G=w.G,i=clamp(Math.floor((x+w.R)/w.W*G),0,G-1),j=clamp(Math.floor((y+w.R)/w.W*G),0,G-1);return j*G+i;}
function diffuse(w,F,D,decay){const G=w.G,T=w.tmp;
  for(let j=0;j<G;j++)for(let i=0;i<G;i++){const k=j*G+i,c=F[k];
    const l=i?F[k-1]:c,r=i<G-1?F[k+1]:c,u=j?F[k-G]:c,d=j<G-1?F[k+G]:c;T[k]=(c+D*(l+r+u+d-4*c))*(1-decay);}
  F.set(T);}
function fieldStep(w){
  const N=w.N,sup=0.0025*w.nutrient;
  for(let i=0;i<N.length;i++)N[i]=Math.min(1,N[i]+sup*(1-N[i]));
  w.sources.forEach(s=>{const k=fi(w,s.x,s.y);N[k]=Math.min(1,N[k]+0.05*w.nutrient);});
  diffuse(w,N,0.18,0);diffuse(w,w.S,0.22,0.05);
}

// ---------------------------------------------------------------- 近傍探索（空間ハッシュ）
function hashBuild(w){const H=new Map(),cs=16;w.hash=H;w.hcs=cs;
  for(const c of w.cells){const k=((Math.floor(c.x/cs)+1000)<<11)|(Math.floor(c.y/cs)+1000);let a=H.get(k);if(!a)H.set(k,a=[]);a.push(c);}}
function near(w,x,y,rad,fn){const cs=w.hcs,i0=Math.floor((x-rad)/cs),i1=Math.floor((x+rad)/cs),j0=Math.floor((y-rad)/cs),j1=Math.floor((y+rad)/cs);
  for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){const a=w.hash.get(((i+1000)<<11)|(j+1000));if(a)for(const c of a)fn(c);}}

// ---------------------------------------------------------------- 結合と塊（体）
function link(a,b){if(a.links.includes(b.id))return;a.links.push(b.id);b.links.push(a.id);}
function unlink(w,a,b){a.links=a.links.filter(i=>i!==b.id);b.links=b.links.filter(i=>i!==a.id);}
function components(w){
  const seen=new Set(),out=[];
  for(const c of w.cells){if(seen.has(c.id)||!c.links.length)continue;
    const comp=[],st=[c];seen.add(c.id);
    while(st.length){const x=st.pop();comp.push(x);for(const id of x.links){if(seen.has(id))continue;const y=w.byId.get(id);if(y&&y.alive){seen.add(id);st.push(y);}}}
    out.push(comp);}
  return out;
}
// 血縁度: 体の細胞から2つ選んだとき同じクローン系統である確率（シンプソン指数）
function relatedness(cells){const m=new Map();cells.forEach(c=>m.set(c.lin,(m.get(c.lin)||0)+1));let s=0;const n=cells.length;m.forEach(k=>{s+=(k/n)*(k/n);});return s;}
function majority(cells,key){const m=new Map();let best=null,bn=0;cells.forEach(c=>{const v=c[key],k=(m.get(v)||0)+1;m.set(v,k);if(k>bn){bn=k;best=v;}});return best;}
function analyze(w){
  const comps=components(w),list=[];
  for(const cells of comps){
    if(cells.length<2)continue;
    let x=0,y=0;cells.forEach(c=>{x+=c.x;y+=c.y;});x/=cells.length;y/=cells.length;
    const fid=majority(cells,'fid');let st=w.bodyState.get(fid);
    if(!st){st={fid,born:w.t,germSoma:false,fruit:0,recorded:{},route:'clonal'};w.bodyState.set(fid,st);}
    cells.forEach(c=>{c.fid=fid;c.bodyKey=fid;});
    if(cells.some(c=>c.agg))st.route='aggregate';
    let gx=0;cells.forEach(c=>{gx+=(c.x-x)**2+(c.y-y)**2;});
    const b={id:fid,cells,n:cells.length,x,y,rg:Math.sqrt(gx/cells.length),st,r:relatedness(cells),route:st.route,
      euk:cells.filter(c=>c.euk).length/cells.length};
    depthOf(w,b);
    list.push(b);
  }
  w._bodies=list;
  const bodyOf=new Map();list.forEach(b=>b.cells.forEach(c=>bodyOf.set(c.id,b)));w._bodyOf=bodyOf;
  return list;
}
// 体の表面から何層目か（表面=0）。表面の細胞は周りの細胞が少ない
function depthOf(w,b){
  const ids=new Set(b.cells.map(c=>c.id));
  const q=[];b.cells.forEach(c=>{let k=0;near(w,c.x,c.y,c.r*2.6,o=>{if(o!==c&&ids.has(o.id)&&(o.x-c.x)**2+(o.y-c.y)**2<(c.r+o.r)**2*1.6)k++;});
    c.nb=k;c.depth=k<5?0:-1;if(!c.depth)q.push(c);});
  while(q.length){const c=q.shift();for(const id of c.links){const o=w.byId.get(id);if(o&&o.depth<0){o.depth=c.depth+1;q.push(o);}}}
  b.cells.forEach(c=>{if(c.depth<0)c.depth=1;});
  b.maxDepth=b.cells.reduce((a,c)=>Math.max(a,c.depth),0);
}
function bodies(w){return w._bodies||analyze(w);}

// ---------------------------------------------------------------- 1ステップ
function step(w){
  w.t++;
  fieldStep(w);
  hashBuild(w);
  const B=analyze(w),bodyOf=w._bodyOf;
  metabolism(w,bodyOf);
  share(w,B);
  interactions(w,bodyOf);
  divide(w,bodyOf);
  differentiate(w,B);
  aggregateCycle(w,B);
  move(w,bodyOf);
  predators(w,bodyOf);
  breakLinks(w,B);
  settleSelect(w,bodyOf);
  // 死んだ細胞を取り除く
  if(w.cells.some(c=>!c.alive)){
    w.cells.forEach(c=>{if(!c.alive)c.links.forEach(id=>{const o=w.byId.get(id);if(o)o.links=o.links.filter(i=>i!==c.id);});});
    w.cells=w.cells.filter(c=>{if(!c.alive)w.byId.delete(c.id);return c.alive;});
  }
  // 絶滅しないよう、空になった皿には周りから細胞が流れ込む（培養の継ぎ足し）
  if(w.cells.length<20&&w.t%50===0)for(let i=0;i<10;i++){const a=w.rand()*6.283;addCell(w,Math.cos(a)*w.R*0.8,Math.sin(a)*w.R*0.8,randomGenome(w,false),null);}
  if(w.t%10===0){hashBuild(w);records(w,analyze(w));}
  // 消えた塊の状態を片付ける
  if(w.t%100===0){const live=new Set(w.cells.map(c=>c.fid));for(const k of w.bodyState.keys())if(!live.has(k))w.bodyState.delete(k);}
}

// 代謝: 光合成・化学合成・有機物の吸収。好気呼吸（ミトコンドリア）は同じ餌から数倍のエネルギーを得る
// 分業した体細胞は自分の役割だけを担う
const roleW=(c,t)=>c.role!=='soma'?1:(c.type===t?1.6:(t==='photo'?0:0.25));
function photoDemand(c,bodyOf){const b=bodyOf.get(c.id),depth=b?c.depth:0;
  // 光合成: 原核（シアノバクテリア）か、葉緑体をもつ真核細胞。体の内側は影になる
  return c.g[13]>0.45&&(!c.euk||c.plast)?c.g[13]*Math.exp(-depth*0.7)*roleW(c,'photo'):0;}
function metabolism(w,bodyOf){
  const N=w.N,G2=w.G*w.G,D=new Float32Array(G2);
  for(const c of w.cells){c._pd=photoDemand(c,bodyOf);if(c._pd)D[fi(w,c.x,c.y)]+=c._pd;}
  // 光は場所ごとの取り合い（その場所に届く光を、光合成する細胞で分ける）
  const Lg=0.0016*w.light;
  for(const c of w.cells){
    const g=c.g,b=bodyOf.get(c.id),depth=b?c.depth:0,trans=b?avgGene(b,12):g[12];
    const k=fi(w,c.x,c.y);
    // 鞭毛をもつ群体は水流を起こし、周りから新しい栄養を運び込む（Short et al. 2006; Roper et al. 2013）
    //   → 体の細胞は周囲（3×3区画）の栄養を使え、大きく鞭毛の多い体ほど取り込みが増える
    let n=N[k],flow=1;
    if(b){const G=w.G,i0=k%G,j0=(k/G)|0;let s=0,m=0;
      for(let dj=-1;dj<=1;dj++)for(let di=-1;di<=1;di++){const i=i0+di,j=j0+dj;if(i>=0&&j>=0&&i<G&&j<G){s+=N[j*G+i];m++;}}
      n=s/m;flow=1+0.9*(b.n/(b.n+10))*avgGene(b,17);}
    // 体の内側ほど酸素が届かない（拡散限界: Harvey 1928）。輸送の遺伝子が高いと深くまで届く
    const L=1.2+trans*5,o2=w.O2*Math.exp(-depth/L);
    let gain=c._pd?Lg*c._pd/Math.max(D[k],0.25):0;
    const chemo=0.009*n*g[14]*roleW(c,'chemo')*flow,osmo=0.008*n*g[8]*roleW(c,'digest')*flow;
    const aer=Math.min(1,o2/0.05);
    const resp=c.mito?1+4*aer:1+0.8*aer;   // 好気呼吸の利得（真核は約5倍、原核は小さめ: Lane & Martin 2010 の遺伝子あたりエネルギー）
    gain+=(chemo+osmo)*resp;
    N[k]=Math.max(0,N[k]-(chemo+osmo)*4);
    // 遺伝子のコストは、その働きを使っている（発現している）細胞だけが払う。分業した体細胞は自分の型の分だけ
    const ex=t=>c.role!=='soma'||c.type===t?1:0;
    let cost=0.0016*(c.euk?1.8:1)+0.0007*g[3]+0.0005*g[2]*ex('armor')+0.0004*g[11]*ex('toxin')
      +(c.type==='nerve'?0.0012*g[4]:0)+(c.type==='muscle'?0.0012*g[1]:0);
    if(c.role!=='soma'||c.type==='flagella')cost+=0.0012*g[17];
    if(c.role==='germ')cost*=0.6;
    c.e=Math.min(3,c.e+gain-cost);c.age++;   // 蓄えには上限がある
    if(c.e<0.05)c.starve++;else c.starve=0;
    const life=1500+g[23]*3000;
    if(c.e<-0.15){c.alive=false;w.stats.starved++;if(b)w.stats.starvedBody=(w.stats.starvedBody||0)+1;}else if(c.age>life*(c.euk?1.4:1)){c.alive=false;w.stats.old++;}
  }
}
function avgGene(b,k){if(!b._avg)b._avg={};if(b._avg[k]==null){let s=0;b.cells.forEach(c=>{s+=c.g[k];});b._avg[k]=s/b.n;}return b._avg[k];}
// 体の中でエネルギーを分け合う（輸送の遺伝子が高いほど速い）。体細胞は生殖細胞にエネルギーを渡す
function share(w,B){
  for(const b of B){const k=0.04+0.25*avgGene(b,12);
    for(const c of b.cells)for(const id of c.links){if(id<c.id)continue;const o=w.byId.get(id);if(!o)continue;
      const f=k*(c.e-o.e)*0.5;c.e-=f;o.e+=f;
      if(c.role==='soma'&&o.role==='germ'&&c.e>0.3){c.e-=0.003;o.e+=0.003;}
      if(o.role==='soma'&&c.role==='germ'&&o.e>0.3){o.e-=0.003;c.e+=0.003;}}}
}

// 捕食（食作用）と内部共生
function interactions(w,bodyOf){
  for(const h of w.cells){
    if(!h.alive)continue;
    const hb=bodyOf.get(h.id);
    if(hb&&!(h.depth===0&&(h.type==='digest'||h.type==='stem')))continue;   // 体の中では表面の消化細胞だけが食べる
    if(h.g[8]<0.55)continue;
    near(w,h.x,h.y,h.r+8,p=>{
      if(!h.alive||!p.alive||p===h||p.euk||p.links.length||bodyOf.has(p.id))return;
      const d2=(p.x-h.x)**2+(p.y-h.y)**2;if(d2>(h.r+p.r+1)**2)return;
      // 真核細胞は小さな細菌を食作用で飲み込む。原核どうしでは、まれに「絡みつく」だけ（アスガルド古細菌: Imachi et al. 2020）
      let pEat;if(h.euk)pEat=h.r>p.r*1.6?0.25:0;else pEat=0.004*h.g[8];
      if(w.rand()>pEat)return;
      p.alive=false;h.e+=Math.max(0,p.e)+0.25;w.stats.phago++;
      // 消化せずに抱え込む: 好気性の細菌 → ミトコンドリア / 光合成細菌 → 葉緑体
      if(!h.mito&&p.g[12]>0.45&&w.O2>0.005&&w.rand()<(h.euk?0.15:0.4)){
        h.mito=1;h.euk=1;h.r=radiusOf(h);if(!h.links.length)h.type=dominantType(h);
        first(w,'euk','🧬 内部共生: 好気性の細菌が消化されずに残り、ミトコンドリアになった → 真核細胞の誕生');
      }else if(h.mito&&!h.plast&&p.g[13]>0.6&&w.rand()<0.06){
        h.plast=1;h.g[13]=Math.max(h.g[13],p.g[13]);if(!h.links.length)h.type=dominantType(h);
        first(w,'plast','🌿 二度目の内部共生: シアノバクテリアが葉緑体になった → 光合成する真核細胞');
      }
    });
  }
}

// 分裂。接着の遺伝子が高いと娘細胞が離れない（クローン型の多細胞化）
function mutate(w,g){const n=new Float32Array(g),m=w.mutation;for(let i=0;i<GC;i++)if(w.rand()<m)n[i]=clamp(n[i]+(w.rand()-0.5)*0.24,0,1);return n;}
function bodyCap(g){return Math.round(Math.pow(2,3+g[9]*6+g[16]*3));}   // 遺伝的な体の大きさ（8〜4096細胞）
function divide(w,bodyOf){
  if(w.cells.length>=w.maxCells)return;
  const born=[];
  for(const c of w.cells){
    if(!c.alive||c.role==='soma'||c.agg)continue;
    const thr=c.euk?1.3:0.9;if(c.e<thr)continue;
    if(w.cells.length+born.length>=w.maxCells)break;
    const b=bodyOf.get(c.id),n=b?b.n:1,cap=bodyCap(c.g);
    // 出芽の方向: 「極性出芽」の遺伝子（g[0]）が高いと母細胞の軸に沿って伸び、枝分かれした雪片状になる（Ratcliff et al. 2012）
    const ang=c.dir+(w.rand()-0.5)*Math.PI*2*(1-c.g[0]*0.85);
    const d=c.r*2*0.95,x=c.x+Math.cos(ang)*d,y=c.y+Math.sin(ang)*d;
    const kid=addCell(w,x,y,mutate(w,c.g),c);kid.dir=ang;kid.e=c.e/2;c.e/=2;kid.lin=c.lin;
    born.push(kid);w.stats.born++;if(b)w.stats.bornBody=(w.stats.bornBody||0)+1;
    let stay;
    if(b&&b.st.germSoma)stay=n<cap;                       // 分業した個体: 成長中は体に加え、大きくなったら子（単細胞）を出す
    else stay=n<cap&&w.rand()<c.g[3]*(c.euk?1:0.7);
    if(stay&&c.links.length<6){link(c,kid);kid.fid=c.fid;
      if(b&&b.st.germSoma)kid.role='free';                  // 新しい細胞は次の分化で役割が決まる
    }else{kid.fid=kid.id;
      if(b&&b.st.germSoma&&c.role==='germ'){kid.lin=kid.id;kid.prop=1;   // 単細胞の繁殖体（単細胞ボトルネック）。新しい個体の始まり
        first(w,'repro','🥚 個体が単細胞の子（繁殖体）を出した → 一つの生命として殖える');}}
    if(c.links.length===0&&!stay&&c.g[3]<0.3)kid.dir=w.rand()*6.283;
  }
}

// 分業: クローン性が高く大きな群体だけが、体細胞と生殖細胞に分かれる（Michod 2007 の凸型トレードオフ）
function differentiate(w,B){
  for(const b of B){
    const st=b.st;
    if(st.route==='aggregate')continue;
    const euk=b.euk>0.5,g9=avgGene(b,9);
    const need=0.35*Math.sqrt(64/Math.max(1,b.n));
    if(!st.germSoma&&euk&&b.n>=32&&b.r>=0.9&&g9>=need){
      st.germSoma=true;st.gsT=w.t;
      first(w,'germ','🧫 分業: 群体が体細胞と生殖細胞に分かれた（体細胞は自分では殖えず、体のために働く）');
    }
    if(!st.germSoma){b.cells.forEach(c=>{if(c.role!=='soma'){c.role='free';c.type=dominantType(c);}});continue;}
    // 体が大きくなったら一度だけ、体細胞の配置を決め直す（発生のパターン形成。神経・筋肉が加わりうる）
    if(b.n>=40&&!st.repatterned){st.repatterned=true;b.cells.forEach(c=>{if(c.role==='soma'){c.role='free';}});}
    if((w.t+b.id)%15!==0&&b.cells.every(c=>c.role!=='free'))continue;
    assignRoles(w,b);
  }
}
function dominantType(c){let best='stem',bv=0.6;for(const t in TYPE_GENE){if((t==='muscle'||t==='nerve')&&!c.euk)continue;if(t==='photo'&&c.euk&&!c.plast)continue;
  const v=c.g[TYPE_GENE[t]];if(v>bv){bv=v;best=t;}}return best;}
// 細胞型の数は体の細胞数で増える（Bell & Mooers 1997: log10(型数)=c+z·log10(細胞数)）
function typeBudget(b){const photo=avgGene(b,13)>0.5;return Math.max(2,Math.floor(Math.pow(10,photo?0.26:0.63)*Math.pow(b.n,photo?0.11:0.10)));}
function assignRoles(w,b){
  // 体の前後: 鞭毛細胞が向いている方向を前とする
  let hx=0,hy=0;b.cells.forEach(c=>{if(c.type==='flagella'){hx+=Math.cos(c.dir);hy+=Math.sin(c.dir);}});
  const hl=Math.hypot(hx,hy)||1;hx/=hl;hy/=hl;if(!isFinite(hx)){hx=1;hy=0;}
  // 使える細胞型（遺伝子の平均が高い順に、細胞型の数の上限まで）
  const allowed=[];for(const t in TYPE_GENE){if((t==='muscle'||t==='nerve')&&(b.euk<0.5||b.n<40))continue;if(t==='photo'&&!b.cells.some(c=>c.plast||!c.euk))continue;
    allowed.push([t,avgGene(b,TYPE_GENE[t])]);}
  allowed.sort((a,c)=>c[1]-a[1]);
  const K=Math.max(1,typeBudget(b)-1),use=allowed.slice(0,K).filter(a=>a[1]>0.22).map(a=>a[0]);
  // 大きな体（40細胞以上）では、内側で働く神経・筋肉の細胞が分化しうる（遺伝子がある程度あれば）
  if(b.euk>=0.5&&b.n>=40)['muscle','nerve'].forEach(t=>{if(!use.includes(t)&&avgGene(b,TYPE_GENE[t])>0.25)use.push(t);});
  if(!use.length)use.push('flagella');
  // 生殖細胞は内側（ボルボックスでは体細胞が外、生殖細胞が内）。少なくとも1割
  const sorted=b.cells.slice().sort((a,c)=>c.depth-a.depth);
  const nGerm=Math.max(1,Math.round(b.n*clamp(0.1+(1-avgGene(b,21))*0.05,0.08,0.2)));
  sorted.forEach((c,i)=>{
    if(c.role==='soma')return;                           // 体細胞の分化は最終的（もとに戻らない）
    if(i<nGerm){c.role='germ';c.type='germ';return;}
    // 裏切り者: 生殖の遺伝子が体の平均より大きく高い細胞は体細胞になるのを拒む（Michod 2007）
    if(c.g[21]>avgGene(b,21)+0.2&&w.rand()<0.5){c.role='germ';c.type='germ';c.cheat=1;return;}
    const px=c.x-b.x,py=c.y-b.y,pl=Math.hypot(px,py)||1,front=(px*hx+py*hy)/pl;
    let best=use[0],bv=-1;
    for(const t of use){let v=c.g[TYPE_GENE[t]];
      if(c.depth===0){if(t==='flagella'||t==='photo'||t==='armor'||t==='toxin')v+=0.25;if((t==='sensor'||t==='nerve')&&front>0.5)v+=0.4;if(t==='flagella'&&front<-0.3)v+=0.2;}
      else{if(t==='transport'||t==='digest'||t==='muscle'||t==='nerve'||t==='chemo')v+=0.3;}
      if(v>bv){bv=v;best=t;}}
    c.role='soma';c.type=best;
  });
}

// 集合型の一生（細胞性粘菌）: 飢えた細胞がシグナルで集まり、一部が柄（体細胞）になって死に、残りが胞子として散る
function aggregateCycle(w,B){
  for(const b of B){
    const st=b.st;if(st.route!=='aggregate')continue;
    if(!st.fruit&&b.n>=12&&w.t-st.born>40){
      st.fruit=w.t;
      const s=b.cells.slice().sort((a,c)=>a.g[21]-c.g[21]);   // 生殖の遺伝子が低い細胞ほど柄になる → 高い細胞は「ただ乗り」
      const nStalk=Math.round(b.n*0.25);
      s.forEach((c,i)=>{c.role=i<nStalk?'soma':'germ';c.type=i<nStalk?'armor':'germ';});
      const stalkLin=majority(s.slice(0,nStalk),'lin');
      st.cheaters=s.slice(nStalk).filter(c=>c.lin!==stalkLin&&c.g[21]>avgGene(b,21)).length;
      first(w,'fruit','🍄 集合した細胞が子実体をつくった（柄の細胞は胞子のために死ぬ）');
    }
    if(st.fruit&&w.t-st.fruit>30){
      const stalk=b.cells.filter(c=>c.role==='soma').length,ok=stalk>=b.n*0.12;
      b.cells.forEach(c=>{
        if(c.role==='soma'){c.alive=false;return;}
        c.links=[];c.agg=0;c.role='free';c.type=dominantType(c);c.fid=c.id;
        if(ok){c.e+=0.5;const a=w.rand()*6.283,r=40+w.rand()*120;c.x=clamp(c.x+Math.cos(a)*r,-w.R*.95,w.R*.95);c.y=clamp(c.y+Math.sin(a)*r,-w.R*.95,w.R*.95);}
      });
      w.bodyState.delete(st.fid);
      if(!ok)first(w,'cheatfail','⚠ 裏切り者（柄にならない細胞）が増えすぎて、柄が足りず胞子を散らせなかった');
    }
  }
}

// 動き: 低レイノルズ数（慣性なし: Purcell 1977）。速度 = 力 / 抵抗
function move(w,bodyOf){
  const S=w.S,N=w.N;
  // 集合シグナルの放出
  for(const c of w.cells)if(c.starve>20&&c.g[6]>0.35&&!c.links.length){S[fi(w,c.x,c.y)]+=0.08*c.g[6];}
  const F=new Map();const add=(c,fx,fy)=>{const f=F.get(c);if(f){f[0]+=fx;f[1]+=fy;}else F.set(c,[fx,fy]);};
  // 体ごとの向きをそろえる（神経細胞が多いほど協調する）
  for(const b of (w._bodies||[])){
    let hx=0,hy=0,nn=0;b.cells.forEach(c=>{hx+=Math.cos(c.dir);hy+=Math.sin(c.dir);if(c.type==='nerve')nn++;});
    let ha=Math.atan2(hy,hx);const k=0.05+0.6*nn/b.n;
    // 体ぐるみの走化性: 前方の栄養が今より少なければ向きを変える（感覚細胞が多いほど正確）
    if((w.t+b.id)%5===0){const sens=b.cells.filter(c=>c.type==='sensor').length/b.n,a=b.rg+12;
      const here=w.N[fi(w,b.x,b.y)],there=w.N[fi(w,b.x+Math.cos(ha)*a,b.y+Math.sin(ha)*a)];
      if(there<here&&w.rand()<0.5+sens){ha+=(w.rand()-0.5)*Math.PI*1.5;b.cells.forEach(c=>{c.dir=ha;});}}
    b.cells.forEach(c=>{let d=ha-c.dir;d=Math.atan2(Math.sin(d),Math.cos(d));c.dir+=d*k+(w.rand()-0.5)*0.05;});
    b.heading=ha;
  }
  for(const c of w.cells){
    const b=bodyOf.get(c.id),free=!b;
    // 推進: 自由な細胞は鞭毛で泳ぐ。体の中では鞭毛細胞（体細胞）と未分化の細胞だけが押す
    let thrust=0;
    if(free)thrust=c.g[17]*2.2;
    else if(c.type==='flagella')thrust=c.g[17]*3.0;
    else if(c.type==='muscle')thrust=c.g[1]*4.0;   // 筋肉の収縮は大きな体を動かす（鞭毛では大きな体は動かしにくい）
    else if(c.role!=='soma'&&c.role!=='germ')thrust=c.g[17]*0.8;
    if(free){
      // 走化性（Run & Tumble: Berg & Brown 1972）: 好ましい方向へ進んでいる間は向きを変えにくい
      const ahead=[c.x+Math.cos(c.dir)*12,c.y+Math.sin(c.dir)*12];
      const aggr=c.starve>20&&c.g[6]>0.35;
      const here=aggr?S[fi(w,c.x,c.y)]:N[fi(w,c.x,c.y)],there=aggr?S[fi(w,ahead[0],ahead[1])]:N[fi(w,ahead[0],ahead[1])];
      const better=there>here;
      const pT=0.12*(better?1-c.g[6]*0.8:1+c.g[6]);
      if(w.rand()<pT)c.dir=w.rand()*6.283;
      if(aggr)thrust=Math.max(thrust,c.g[6]*2.2);
    }
    if(thrust>0)add(c,Math.cos(c.dir)*thrust,Math.sin(c.dir)*thrust);
    // ブラウン運動（小さいほど大きい）
    const br=1.2/c.r;add(c,(w.rand()-0.5)*br*4,(w.rand()-0.5)*br*4);
    // 重なりの反発と、接触したときの接着（集合型）
    near(w,c.x,c.y,c.r+12,o=>{
      if(o.id<=c.id)return;
      const dx=o.x-c.x,dy=o.y-c.y,d=Math.hypot(dx,dy)||1e-6,s=c.r+o.r;
      if(d<s){const f=(s-d)*0.5;add(c,-dx/d*f,-dy/d*f);add(o,dx/d*f,dy/d*f);}
      if(d<s+1&&!c.links.includes(o.id))tryAggregate(w,c,o,bodyOf);
    });
    // 結合ばね
    for(const id of c.links){if(id<c.id)continue;const o=w.byId.get(id);if(!o)continue;
      const dx=o.x-c.x,dy=o.y-c.y,d=Math.hypot(dx,dy)||1e-6,rest=(c.r+o.r)*0.95,f=(d-rest)*0.35;
      add(c,dx/d*f,dy/d*f);add(o,-dx/d*f,-dy/d*f);}
  }
  // 位置の更新（抵抗はストークス則で半径に比例）
  for(const c of w.cells){const f=F.get(c);if(!f)continue;const mob=3/c.r;
    c.x+=f[0]*mob;c.y+=f[1]*mob;
    const rr=Math.hypot(c.x,c.y),lim=w.R-c.r;if(rr>lim){c.x*=lim/rr;c.y*=lim/rr;c.dir+=Math.PI;}}
}
function tryAggregate(w,a,b,bodyOf){
  if(a.links.length>=6||b.links.length>=6)return;
  // 集合: 両方が飢えていて接着の遺伝子をもち、遺伝的に似ている（同種認識）ときだけくっつく
  const starving=(a.starve>20||a.agg)&&(b.starve>20||b.agg);
  if(!starving||a.g[3]<0.4||b.g[3]<0.4||a.role==='soma'||b.role==='soma')return;
  let d=0;for(let i=0;i<GC;i++)d+=Math.abs(a.g[i]-b.g[i]);d/=GC;
  if(d>0.3)return;
  const ba=bodyOf.get(a.id),bb=bodyOf.get(b.id);
  if((ba&&ba.st.route!=='aggregate'&&!a.agg)||(bb&&bb.st.route!=='aggregate'&&!b.agg))return;
  link(a,b);a.agg=1;b.agg=1;
  first(w,'agg','🫧 集合: 飢えた細胞がシグナルで集まり、くっついた（細胞性粘菌型の多細胞化）');
}

// 捕食者（大きな食作用性の原生生物）: 口に入る大きさの細胞・小さな塊しか食べられない（Boraas et al. 1998; Herron et al. 2019）
function predators(w,bodyOf){
  for(const p of w.preds){
    const mouth=p.r*1.0;let best=null,bd=1e9;
    near(w,p.x,p.y,140,c=>{const b=bodyOf.get(c.id);const size=b?b.rg+c.r:c.r;if(size>mouth)return;
      const d=(c.x-p.x)**2+(c.y-p.y)**2;if(d<bd){bd=d;best=c;}});
    if(best){p.dir=Math.atan2(best.y-p.y,best.x-p.x);}else if(w.rand()<0.05)p.dir+=(w.rand()-0.5)*2;
    p.x+=Math.cos(p.dir)*2.4;p.y+=Math.sin(p.dir)*2.4;
    const rr=Math.hypot(p.x,p.y);if(rr>w.R-p.r){p.x*=(w.R-p.r)/rr;p.y*=(w.R-p.r)/rr;p.dir+=Math.PI;}
    if(p.cool>0){p.cool--;continue;}
    if(best&&bd<(p.r+best.r)**2){
      // 装甲・毒は食べられにくい
      if(w.rand()<0.75-best.g[2]*0.35-best.g[11]*0.35){best.alive=false;p.cool=4;w.stats.eaten++;if(bodyOf.has(best.id))w.stats.eatenBody=(w.stats.eatenBody||0)+1;}
    }
  }
}

// 沈降選択（Ratcliff et al. 2012）: 実験者が一定時間ごとに「底に沈んだもの」だけを次へ移す。
// 大きな塊ほど速く沈む（ストークス則）ので、単独の細胞と小さな塊は捨てられやすい
function settleSelect(w,bodyOf){
  if(!w.settle||w.t%150!==0)return;
  // 実験と同じく、培養が十分に増えてから移す（数が少ないうちは捨てない。選んだ塊を移した直後に絶滅しないように）
  if(w.cells.length<250)return;
  let k=0;
  // 塊ごとに「沈むかどうか」を決める（大きいほど沈みやすい＝残りやすい）
  const seen=new Map();
  for(const c of w.cells){const b=bodyOf.get(c.id),n=b?b.n:1,key=b?b.id:-c.id;
    if(!seen.has(key))seen.set(key,w.rand()<w.settle*Math.max(0,1-n/40)**2);
    if(seen.get(key)){c.alive=false;k++;}}
  w.stats.settled=(w.stats.settled||0)+k;
  if(k)first(w,'settle','⏬ 沈降選択: 底に沈んだ大きな塊だけを次の培養へ移す（Ratcliff et al. 2012 の実験）');
}
// 結合の破断: 引っ張られるほど切れやすい（Bell 1978: k_off = k0·exp(F/Fb)）。接着が強いほど切れにくい
function breakLinks(w,B){
  for(const b of B){const ga=avgGene(b,3);
    for(const c of b.cells)for(const id of c.links.slice()){if(id<c.id)continue;const o=w.byId.get(id);if(!o)continue;
      const d=Math.hypot(o.x-c.x,o.y-c.y),rest=(c.r+o.r)*0.95,ten=Math.max(0,d/rest-1);
      const p=0.00003*Math.exp(ten*10)*(1.3-ga);
      if(ten>0.9||w.rand()<p)unlink(w,c,o);}}
}

// 人為選択: 実験者が選んだ塊だけを新しい培地へ移す（ほかの細胞は捨て、栄養を新しくする）
function selectBody(w,id){
  hashBuild(w);const B=analyze(w),b=B.find(x=>x.id===id);if(!b)return false;
  const keep=new Set(b.cells.map(c=>c.id));
  w.cells.forEach(c=>{if(!keep.has(c.id))c.alive=false;});
  w.cells.forEach(c=>{if(!c.alive)c.links=[];});
  w.cells=w.cells.filter(c=>{if(!c.alive)w.byId.delete(c.id);return c.alive;});
  // 選んだ塊を皿の中央へ
  w.cells.forEach(c=>{c.x-=b.x;c.y-=b.y;c.e=Math.max(c.e,0.8);});
  for(let i=0;i<w.N.length;i++)w.N[i]=0.5*w.nutrient;w.S.fill(0);
  w.preds.forEach(p=>{const a=w.rand()*6.283;p.x=Math.cos(a)*w.R*0.8;p.y=Math.sin(a)*w.R*0.8;});
  w.stats.selections=(w.stats.selections||0)+1;
  log(w,'select','🧪 人為選択: '+b.n+'細胞の塊を選んで新しい培地へ移した（'+w.stats.selections+'回目）');
  return true;
}

// ---------------------------------------------------------------- 個体の記録
// 記録する塊: 分業した個体（クローン型）、子実体（集合型）、大きな群体
function records(w,B){
  for(const b of B){const st=b.st;
    let kind=null;
    if(st.germSoma&&b.n>=32&&w.t-st.gsT>=30)kind='individual';
    else if(st.route==='aggregate'&&st.fruit&&b.n>=12)kind='fruiting';
    else if(st.route==='clonal'&&b.n>=24&&b.r>=0.8)kind='colony';
    if(!kind)continue;
    // 同じ体は一度だけ記録する。ただし育って進化段階が上がったら、新しい姿として記録し直す
    let org=null;
    if(st.recorded[kind]){if(kind!=='individual'||w.t-st.recorded[kind]<100)continue;
      org=toOrganism(b,w);if(org.grade<=(st.recGrade||0))continue;}
    st.recorded[kind]=w.t;
    org=org||toOrganism(b,w);org.kind=kind;org.t=w.t;st.recGrade=org.grade;
    w.births.push(org);if(w.births.length>60)w.births.shift();
    if(kind==='individual')first(w,'indiv','✨ 個体の誕生: 分業した細胞の集まりが「一つの生命」として記録された');
    if(org.grade>=4)first(w,'tissue','🧠 組織: 神経と筋肉の細胞をもつ体ができた（刺胞動物型）');
    if(org.grade>=5)first(w,'bilat','➡ 前後のある細長い体: 前に感覚・神経が集まった（左右相称動物型）');
    else if(kind==='colony')first(w,'colony','🔗 群体: 分裂した細胞が離れずにくっついた（クローン型の多細胞化）');
  }
}

// ---------------------------------------------------------------- ゲームへの書き出し
// 体の形を測る: 主軸（細長さ）・放射状の突起の数・枝分かれ・運動細胞の位置
function measureShape(b){
  const cs=b.cells,n=cs.length;
  let sxx=0,syy=0,sxy=0;cs.forEach(c=>{const x=c.x-b.x,y=c.y-b.y;sxx+=x*x;syy+=y*y;sxy+=x*y;});
  sxx/=n;syy/=n;sxy/=n;
  const tr=sxx+syy,det=sxx*syy-sxy*sxy,disc=Math.sqrt(Math.max(0,tr*tr/4-det)),l1=tr/2+disc,l2=Math.max(1e-6,tr/2-disc);
  let ax=Math.atan2(l1-sxx,sxy);if(!isFinite(ax)||Math.abs(sxy)<1e-9)ax=sxx>=syy?0:Math.PI/2;
  // 前: 感覚・神経細胞が多い側（なければ体の向き）
  const ux=Math.cos(ax),uy=Math.sin(ax);let fs=0;cs.forEach(c=>{if(c.type==='sensor'||c.type==='nerve')fs+=(c.x-b.x)*ux+(c.y-b.y)*uy;});
  if(fs<0||(fs===0&&b.heading!=null&&Math.cos(b.heading-ax)<0))ax+=Math.PI;
  const elong=Math.sqrt(l1/l2);
  // 外周の半径の角度分布から突起（腕・葉）を数える
  const bins=24,prof=new Array(bins).fill(0);
  cs.forEach(c=>{const x=c.x-b.x,y=c.y-b.y,r=Math.hypot(x,y)+c.r,a=Math.atan2(y,x)-ax,k=((Math.floor((a/(2*Math.PI))*bins)%bins)+bins)%bins;prof[k]=Math.max(prof[k],r);});
  const mean=prof.reduce((a,v)=>a+v,0)/bins;let peaks=0;
  for(let k=0;k<bins;k++){const v=prof[k];if(v>mean*1.15&&v>=prof[(k+1)%bins]&&v>prof[(k+bins-1)%bins])peaks++;}
  const branch=cs.filter(c=>c.links.length>=3).length/n;
  let mx=0,mn=0;const R=Math.sqrt(l1)||1;
  cs.forEach(c=>{if(c.type==='flagella'||c.type==='muscle'){mx+=((c.x-b.x)*Math.cos(ax)+(c.y-b.y)*Math.sin(ax))/R;mn++;}});
  return{ax,elong,peaks,branch,motilePos:mn?mx/mn:0,R};
}
function typeCounts(b){const t={};b.cells.forEach(c=>{t[c.type]=(t[c.type]||0)+1;});return t;}
function gradeOf(b,tc,sh){
  if(b.st.route==='aggregate'||!b.st.germSoma||b.euk<0.5)return 2;          // 群体・集合体（細胞性粘菌型は単純なまま）
  const types=Object.keys(tc).length;
  const tissue=types>=3&&((tc.nerve||0)>0||(tc.muscle||0)>0);
  if(!tissue)return 3;                                                        // 単純な多細胞体（海綿・ボルボックス型）
  // 左右相称: 細長く、前に感覚・神経が集まる（頭化）
  if(sh.elong>=1.7&&b.n>=40&&(tc.nerve||0)>0)return 5;
  return 4;                                                                   // 組織と神経網
}
function trophicOf(g){const au=g[13]+g[14],he=g[12]+g[22];
  if(au>0.9||(au>0.5&&he<0.6))return 'plant';if(g[22]>0.6&&au<0.35)return 'carnivore';if(g[10]>0.5&&au<0.45)return 'herbivore';
  if(au>0.3&&he>0.3)return 'omnivore';return 'detritivore';}
const NAME_A={photo:'ミドリ',flagella:'オヨギ',armor:'カタ',digest:'クイ',sensor:'メダマ',nerve:'ハリ',muscle:'ウゴキ',transport:'ナガレ',toxin:'ドク',chemo:'キイロ',germ:'タネ',stem:'マル'};
function toOrganism(b,w){
  const cs=b.cells,n=cs.length,tc=typeCounts(b),sh=measureShape(b);
  // 遺伝子: 体を構成する細胞の遺伝子の平均（クローン型ならほぼ同じ遺伝子）
  const g=new Array(GC).fill(0);cs.forEach(c=>{for(let i=0;i<GC;i++)g[i]+=c.g[i];});for(let i=0;i<GC;i++)g[i]=+(g[i]/n).toFixed(4);
  g[16]=+clamp(Math.max(g[16],0.08+Math.log10(n)*0.14),0,1).toFixed(4);
  // 分業した細胞型の割合を遺伝子に反映（その型の細胞が多い体は、その性質が強い）
  for(const t in TYPE_GENE){const f=(tc[t]||0)/n;if(f>0.05)g[TYPE_GENE[t]]=+clamp(Math.max(g[TYPE_GENE[t]],0.4+f*1.2),0,1).toFixed(4);}
  // 体形（ゲームの形態遺伝子 24〜33）
  const radial=sh.elong<1.35&&sh.peaks>=3;
  const motileFrac=((tc.flagella||0)+(tc.muscle||0))/n;
  const form=[
    clamp(motileFrac*2.2+(radial?0:sh.peaks*0.06),0,1),        // 肢ペア数: 運動細胞が多く突起があるほど
    clamp(sh.branch*1.6,0,1),                                    // 肢分岐: 枝分かれした群体
    clamp(((tc.armor||0)/n)*2+((tc.digest||0)/n),0,1),            // 指爪
    clamp((sh.elong-1)/2.5,0,1),                                 // 体節数: 細長いほど多い
    radial?clamp(0.45+sh.peaks*0.05,0,1):clamp(0.3-(sh.elong-1)*0.15,0,0.35),   // 対称性（放射度）
    clamp(sh.peaks/10,0,1),                                      // 放射腕数
    clamp(((tc.armor||0)/n)*1.5,0,1),                            // 角の量
    clamp(((tc.armor||0)/n),0,1),                                // 角の本数
    clamp(0.5-((tc.photo||0)/n)*0.45+(sh.elong>2?0.1:0),0,1),    // 体断面: 光合成細胞が多い薄い体ほど扁平
    clamp(0.5+sh.motilePos*0.35,0,1)].map(v=>+v.toFixed(4));    // 肢位置: 運動細胞が前寄りか後ろ寄りか
  // 細胞の配置（主軸を x、前を +x に回し、最大半径 1 に正規化）
  const ca=Math.cos(-sh.ax),sa=Math.sin(-sh.ax);let rmax=1e-6;
  const pts=cs.map(c=>{const x=c.x-b.x,y=c.y-b.y,X=x*ca-y*sa,Y=x*sa+y*ca;rmax=Math.max(rmax,Math.hypot(X,Y)+c.r);return[X,Y,TYPES.indexOf(c.type),c.r];});
  const cells=pts.map(p=>[+(p[0]/rmax).toFixed(3),+(p[1]/rmax).toFixed(3),Math.max(0,p[2]),+(p[3]/rmax).toFixed(3)]);
  const grade=gradeOf(b,tc,sh);
  const dom=Object.keys(tc).filter(t=>t!=='germ').sort((a,c)=>tc[c]-tc[a])[0]||'stem';
  const shapeName=radial?'ボシ':sh.elong>=1.9?'ムシ':sh.branch>0.25?'エダ':'タマ';
  const name=(NAME_A[dom]||'マル')+shapeName+' #'+b.id;
  const R_um=+(sh.R*2).toFixed(1);
  return{
    name,g,form,grade,cells,
    trophic:trophicOf(g),gen:0,source:'CellGenesis',
    mc:{cells:n,types:Object.keys(tc).length,germSoma:!!b.st.germSoma,route:b.st.route,R_um,circ:false},
    stats:{relatedness:+b.r.toFixed(3),eukaryote:b.euk>=0.5,mito:cs.some(c=>c.mito),plastid:cs.some(c=>c.plast),
      cheaters:b.st.route==='aggregate'?(b.st.cheaters||0):cs.filter(c=>c.cheat).length,types:tc,elong:+sh.elong.toFixed(2),peaks:sh.peaks},
    created:Date.now()};
}

return{create,step,selectBody,trophic:trophicOf,_addCell:addCell,link,bodies:w=>{hashBuild(w);return analyze(w);},toOrganism,measureShape,relatedness,bodyCap,
  TYPES,TYPE_NAME,TYPE_COL,TYPE_GENE,GENE_NAMES,GC};
})();
if(typeof module!=='undefined')module.exports=CellGenesis;
