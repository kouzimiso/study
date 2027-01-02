// Genesis.js の単体検証（ブラウザ不要）:  node Genesis.test.js
//   Climate.js と Terrain.js で初期の星の海と気温を作り、化学進化を進めて、生命の誕生の時期と、その後の系統を確かめる。
const C=require('./Climate.js'),G=require('./Genesis.js'),T=require('./Terrain.js'),TG=T.create?T:T.TerrainGen;
const N=80;
let seed=1;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
let fail=0;const check=(name,ok,val)=>{console.log((ok?'  ✓ ':'  ✗ ')+name+': '+val);if(!ok)fail++;};
// 星の表面（genTerrain の、誕生に関わる部分だけ）
function surface(p,t,simY){
  const aN=Math.max(0,Math.min(1,simY/4.6e9)),A=()=>new Float32Array(N*N),w={N,WM:A(),TM:A(),H2SM:A(),HM:A(),ICE:A()};
  t.raw(aN);const dry=!(t.VOL>0),sL=dry?0:t.levelFor(t.VOL*C.S.water);
  for(let j=0;j<N;j++){const s=Math.sin((.5-(j+.5)/N)*Math.PI);for(let i=0;i<N;i++){const k=j*N+i,h=Math.max(-1,Math.min(1,t.RAWH[k]-sL));
    w.HM[k]=h;w.TM[k]=C.tempAt(s*s,Math.max(0,h));w.WM[k]=!dry&&h<0&&w.TM[k]<C.S.Tboil?1:0;w.ICE[k]=C.iceAt(w.TM[k]);
    const vm=t.BFM[k]*(.5+.5*aN)*(w.TM[k]>600?1:.85);w.H2SM[k]=Math.min(1,vm>.4&&w.WM[k]>.5?.55+.45*vm:0);}}
  return w;}
function run(p,s0,opt){opt=opt||{};seed=s0;G.reset(rnd);C.reset(p,4.6e9);
  const t=TG.create({N,seed:p.seed,ocean:p.ocean}),dY=opt.dY||5e6;let w=null,n=0;const st=[];G.onStage=k=>st.push(k);let born=null;G.onBirth=()=>born=y;let y=4.6e9;
  for(;y>1e9&&!born;y-=dY,n++){C.step(dY,y,{landFrac:.02,landBio:.02,ch4:.55});if(n%Math.ceil(2e7/dY)===0||!w)w=surface(p,t,y);
    G.step(dY,Object.assign(w,{T:C.S.T,o2:opt.o2||0,simY:y,K:opt.K||1,life:true}));
    if(opt.hit&&Math.abs(y-opt.hit)<dY/2)G.setback();}
  return{born,st,w};}
const Ga=v=>v?(v/1e9).toFixed(2)+'Ga':'なし',by=id=>C.PLANETS.find(p=>p.id===id);
const E=[...Array(12)].map((_,k)=>run(by('earth'),k*77+1).born),mean=E.reduce((a,b)=>a+b)/12;
check('地球の生命は約42億年前（平均 41〜43億年前）',mean>4.1e9&&mean<4.3e9,Ga(mean)+'（'+Ga(Math.max(...E))+'〜'+Ga(Math.min(...E))+'）');
C.PLANETS.forEach(p=>console.log('    '+p.name+': '+Ga(run(p,5).born)));
check('岸辺のない海洋惑星は地球より遅い',run(by('aqua'),5).born<run(by('earth'),5).born,'アクア '+Ga(run(by('aqua'),5).born));
check('水のない星では生まれない',!run({id:'x',seed:5,starL:1,dist:1,ocean:0,outgas:1},5).born,'なし');
check('酸素の多い星（2%）では生まれない',!run(by('earth'),5,{o2:.02}).born,'なし');
{const a=run(by('earth'),5,{dY:1e6}).born,b=run(by('earth'),5,{dY:2e7}).born;check('再生速度で時期が変わらない（差5千万年以内）',Math.abs(a-b)<5e7,Ga(a)+' / '+Ga(b));}
{const a=run(by('earth'),5).born,b=run(by('earth'),5,{hit:4.3e9}).born;check('巨大隕石で遅れる',b<a,Ga(a)+' → '+Ga(b));}
{run(by('earth'),5);const w=G.S;let c=0;for(let k=0;k<N*N;k++)if(G.covers(k))c++;check('生まれた直後は一部の海だけ',c<N*N*.1,c+'タイル');
  const env={N,WM:[],life:true,simY:0};const avg=()=>{let d=0;for(let i=0;i<200;i++)d+=G.distance(G.sample(20,true),G.sample(20,true));return d/200;};
  const d0=avg();G.step(3e7,env);c=0;for(let k=0;k<N*N;k++)if(G.covers(k))c++;check('3千万年後には海全体へ',c===N*N,c+'タイル');
  G.step(1.5e9,env);const d1=avg();check('系統は時間とともに離れる',d1>d0*3,d0.toFixed(3)+' → '+d1.toFixed(3));
  env.life=false;G.step(1e6,env);check('生物が絶えたら初めから',!G.S.alive&&G.S.extinct,G.label());}
console.log(fail?fail+'件の失敗':'すべて合格');process.exit(fail?1:0);
