// ================================================================
// Genesis.js — 生命の誕生（化学進化）と、微生物の系統
//
//   以前は、海のある場所なら確率だけで、でたらめな遺伝子の生物が突然現れ、現代になっても湧き続けていた。
//   ここでは生命を「一度だけ、一か所で、順を追って」生まれるものとして扱う。
//
//     海 → 0 有機物のスープ → 1 複製する分子（RNA） → 2 原始細胞 → 最初の生命（全生物の共通祖先 LUCA）
//
//   ・進む速さは、その星の条件で決まる（地球の初期の海で約1）
//       液体の水     なければ進まない
//       熱水噴出孔   水素・硫化水素・鉱物の触媒。有機物の合成と、膜の内外の濃度差（エネルギー）のもと（Martin & Russell 2007）
//       岸辺         乾いたり濡れたりをくり返すと、分子がつながって長くなる（Damer & Deamer 2020）
//       気温         熱すぎると RNA が壊れる。凍るとゆっくりになる
//       酸素         有機物を分解するので、酸素のある星では新しく生まれない
//   ・海が煮えるほどの大きな隕石（100km 級）は、途中の段階を一つ巻き戻す（Maher & Stevenson 1988）
//   ・LUCA は約42億年前（Moody et al. 2024）。酸素を使わず、噴出孔の水素と CO2 で生きる化学合成の微生物（Weiss et al. 2016）。
//     好適温は生まれた場所の海水に合わせる（高温を好んだかどうかは議論がある）
//   ・生まれた場所から海へ広がる。その後に現れる微生物は、すべて LUCA から分かれた系統の子孫で、
//     時間がたつほど互いに違っていく。系統どうしで遺伝子のやりとりもする（水平伝播）
//   ・プレイヤーが生物を置いた場合は、そこから始まる（胚種。宇宙から運ばれてきた扱い）
//
//   ゲーム側の近似: 各段階の年数は証拠がないので、地球で LUCA が約42億年前になるように決めた。
// ================================================================
const Genesis=(function(){
  const GC=24,LINES=64;                       // LINES: 覚えておく微生物の系統の数
  const STAGES=[
    {name:'有機物のスープ',  sub:'噴出孔で、水素と二酸化炭素からアミノ酸や脂肪酸ができている', wait:7e7},
    {name:'複製する分子',    sub:'岸辺と岩の細かい穴で濃くなった分子がつながり、自分の写しを作る（RNA）',  wait:1.2e8},
    {name:'原始細胞',        sub:'脂肪酸の膜の泡が RNA を包み、育っては分かれる',                        wait:7e7},
  ];
  // 初期の地球（45〜42億年前）の地形で測った、星の面積に対する割合。陸はまだ小さな島だけ。ほかの星はこれとの比で速さが決まる
  const REF={vent:.51,coast:.012};
  const SPREAD=2e7;                           // 海全体へ広がるまでの年数（暗く熱い噴出孔から、浅く冷たい海へ適応しながら）
  const DIVERGE=1.2e9;                        // 系統が LUCA から十分に離れるまでの年数
  const SWAP=3e7;                             // 系統の一つが入れ替わる間隔（年）
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  let rnd=Math.random;

  const S={alive:false,stage:0,prog:0,rate:0,site:null,origin:null,bornAt:null,age:0,reach:0,seeded:false,extinct:false,started:false};
  let jitter=[1,1,1],luca=null,lines=[],cover=null,full=false;
  const api={S,STAGES,REF,onStage:null,onBirth:null};

  function roll(){jitter=STAGES.map(()=>.75+rnd()*.5);}
  function reset(random){
    if(random)rnd=random;
    Object.assign(S,{alive:false,stage:0,prog:0,rate:0,site:null,origin:null,bornAt:null,age:0,reach:0,seeded:false,extinct:false,started:false});
    luca=null;lines=[];cover=null;full=false;roll();
  }

  // 噴出孔と岸辺の広さを測り、いちばん条件のよい噴出孔を選ぶ
  //   w: {N, WM 水, TM 気温, H2SM 硫化水素, HM 高さ, ICE 氷}
  function survey(w){
    const N=w.N;let tot=0,vent=0,coast=0,sea=0,best=null,bs=-1;
    for(let j=0;j<N;j++){const wt=Math.cos((.5-(j+.5)/N)*Math.PI);
      for(let i=0;i<N;i++){const k=j*N+i;tot+=wt;if(w.WM[k]<=.5)continue;
        sea+=wt;
        const isV=w.H2SM[k]>.35&&w.TM[k]<120,l=w.WM[j*N+(i+N-1)%N]<=.5||w.WM[j*N+(i+1)%N]<=.5||(j>0&&w.WM[k-N]<=.5)||(j<N-1&&w.WM[k+N]<=.5);
        if(isV)vent+=wt;if(l)coast+=wt;
        // 候補の点数: 噴出孔 > 浅い海。ほどよい温度・氷のない所。同点は偶然で決まる
        const sc=(isV?2+w.H2SM[k]:0)+(l?.6:0)+tempK(w.TM[k])-(w.ICE?w.ICE[k]:0)+rnd()*.6;
        if(sc>bs){bs=sc;best={i,j,k,vent:isV};}}}
    return{vent:vent/tot,coast:coast/tot,sea:sea/tot,best};
  }
  // 気温の効き: 0〜60℃で1、熱いほど RNA が壊れて 110℃で0。凍った海では氷のすきまで細々と進む
  function tempK(T){return T<-5?.3:T<0?.3+.7*(T+5)/5:T<60?1:clamp((110-T)/50,0,1);}
  // 各段階の速さ（地球の初期の海で約1）
  function rates(sv,T,o2){
    const v=clamp(sv.vent/REF.vent,0,1.6),c=clamp(sv.coast/REF.coast,0,1.6),base=sv.best?tempK(T)*Math.exp(-o2/.002):0;
    return[(.3+.7*v)*base,(.15+.25*v+.6*c)*base,(.3+.5*v+.2*c)*base];
  }

  // LUCA: 化学合成・小さい・光合成なし・神経も筋肉もない
  function makeLUCA(T){
    const g=new Float32Array(GC);for(let i=0;i<GC;i++)g[i]=.1+rnd()*.15;
    g[14]=.85;g[13]=0;g[10]=.45;g[12]=.35;g[16]=.03;g[20]=.8;g[22]=0;g[4]=g[5]=g[1]=g[7]=.03;g[19]=.1;g[21]=.6;
    return fitTemp(g,T,0);
  }
  // 好適温（GamePlanet.html の thermo と同じ式）がその場の気温になるように耐熱 g[18] を決める
  function fitTemp(g,T,wob){g[18]=Math.sqrt(clamp((T+20-g[14]*g[14]*20+g[19]*g[19]*20)/120+(rnd()-.5)*wob,0,1));return g;}
  function randomGenome(){const g=new Float32Array(GC);for(let i=0;i<GC;i++)g[i]=rnd();return g;}

  function begin(u,v,g,simY,N,seeded){
    Object.assign(S,{alive:true,origin:{u,v},bornAt:simY,age:0,reach:.12,seeded:!!seeded,extinct:false});
    luca=Float32Array.from(g);lines=[];for(let k=0;k<LINES;k++)lines.push(randomGenome());   // 各系統が向かう先
    cover=new Uint8Array(N*N);full=false;paint(N);
  }
  // 広がった範囲（大円の角度 reach まで）を塗る
  function paint(N){
    if(S.reach>=Math.PI){cover.fill(1);full=true;return;}
    const la0=(.5-S.origin.v)*Math.PI,c=Math.cos(S.reach);
    for(let j=0;j<N;j++){const la=(.5-(j+.5)/N)*Math.PI,ss=Math.sin(la)*Math.sin(la0),cc=Math.cos(la)*Math.cos(la0);
      for(let i=0;i<N;i++)if(ss+cc*Math.cos(((i+.5)/N-S.origin.u)*2*Math.PI)>=c)cover[j*N+i]=1;}
  }

  // dY: 進める年数。w: survey の配列 + {T 全球の気温, o2, simY, K 年数の倍率, life いま生物か微生物がいるか}
  function step(dY,w){
    if(!(dY>0))return;
    if(S.alive){
      S.age+=dY;
      if(!full){S.reach=Math.min(Math.PI,S.reach+Math.PI*dY/SPREAD);paint(w.N);}
      // 系統の入れ替わり: 半分ほどの遺伝子をほかの系統から受け取り、残りの一部は変わる
      let n=dY/SWAP;n=Math.min(8,Math.floor(n)+(rnd()<n%1?1:0));
      while(n-->0){const a=lines[Math.floor(rnd()*LINES)],b=lines[Math.floor(rnd()*LINES)];
        for(let i=0;i<GC;i++){const r=rnd();if(r<.4)a[i]=b[i];else if(r<.7)a[i]=rnd();}}
      if(!w.life){reset();S.extinct=true;}      // 星から生物が完全に消えた。海が残っていれば、また初めから
      return;
    }
    const sv=survey(w);
    if(!sv.best){S.rate=0;return;}               // 液体の水がない
    if(!S.started){S.started=true;if(api.onStage)api.onStage(0);}
    if(!S.site||w.WM[S.site.k]<=.5||(!S.site.vent&&sv.best.vent))S.site=sv.best;   // 噴出孔が動いたり干上がったりしたら選び直す
    const r=rates(sv,w.T,w.o2||0);let left=dY;
    while(left>0){
      S.rate=r[S.stage];if(!(S.rate>1e-6))return;
      const wait=STAGES[S.stage].wait*jitter[S.stage]*(w.K||1)/S.rate,need=(1-S.prog)*wait;
      if(left<need){S.prog+=left/wait;return;}
      left-=need;S.prog=0;
      if(S.stage<STAGES.length-1){S.stage++;if(api.onStage)api.onStage(S.stage);continue;}
      const s=S.site,u=(s.i+.5)/w.N,v=(s.j+.5)/w.N;
      begin(u,v,makeLUCA(w.TM[s.k]),w.simY,w.N,false);
      if(api.onBirth)api.onBirth(u,v,luca);
      return;
    }
  }
  // 海が煮えるほどの衝突: 途中の段階を一つ失う
  function setback(){if(S.alive||!S.started)return false;S.prog=0;S.stage=Math.max(0,S.stage-1);return true;}
  // プレイヤーが生物を置いた（胚種）
  function introduce(u,v,g,simY,N){if(S.alive)return false;begin(u,v,g,simY,N,true);return true;}

  // その土地に微生物がたどり着いているか
  const covers=k=>S.alive&&(full||cover[k]===1);

  // いまいる微生物の系統から1つ取り出す（LUCA から分かれて、その土地の気温に合ったもの）
  //   photo: 酸素を出す光合成がもう現れているか。現れるまでは光合成の能力は低い
  function sample(T,photo){
    if(!S.alive)return null;
    const t=lines[Math.floor(rnd()*LINES)],k=clamp(S.age/DIVERGE,0,1),g=new Float32Array(GC);
    for(let i=0;i<GC;i++)g[i]=clamp(luca[i]+(t[i]-luca[i])*k+(rnd()<.3?(rnd()-.5)*.2:0),0,1);
    if(!photo)g[13]=Math.min(g[13],.3);
    return T==null?g:fitTemp(g,T,.15);
  }
  function label(){return S.alive?'':!S.started?'海ができるのを待っている':!(S.rate>1e-6)?'止まっている（水・気温・酸素の条件が合わない）':STAGES[S.stage].name+' '+Math.floor(S.prog*100)+'%';}

  reset();
  return Object.assign(api,{reset,step,setback,introduce,covers,sample,survey,rates,tempK,label,distance(a,b){let d=0;for(let i=0;i<GC;i++)d+=Math.abs(a[i]-b[i]);return d/GC;},get luca(){return luca;}});
})();
if(typeof module!=='undefined')module.exports=Genesis;
