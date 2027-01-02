// ================================================================
// Climate.js — 惑星の気候（全球平均のエネルギー収支 + 炭酸塩‐ケイ酸塩サイクル）
//
//   気温は「時代の関数」ではなく、次の収支から毎回計算する（単位はすべて摂氏）。
//
//     吸収する日射  S/4 × (1 − アルベド)   =   宇宙へ逃げる赤外  A + B·T − 温室効果
//
//   ・恒星は年とともに明るくなる（誕生時は現在の約7割。Gough 1981）
//   ・温室効果は CO2 と CH4 から計算する（CO2 の基本式は Myhre et al. 1998 の 5.35·ln(C/C0)。
//     高濃度では対数より強く効くので二次の項を足している。この係数はゲーム側の近似）
//   ・氷が広がるとアルベドが上がってさらに冷える（氷‐アルベド フィードバック。Budyko 1969）
//     → 氷が低緯度まで達すると暴走して全球凍結する。解は前回の気温から探すので履歴が残る
//   ・CO2 は火山が出し、岩石の風化が吸う。風化は暖かいほど速い（Walker, Hays & Kasting 1981）
//     → 暖まると CO2 が減り、冷えると増える。これが海を数十億年保つ「サーモスタット」
//   ・誕生直後はマグマオーシャンの熱が残る（数千万年で冷え、水蒸気が雨になって海ができる）
//
//   地球以外の星も同じ式で動く。星ごとの違いは PLANETS の値だけ:
//     starL  恒星の明るさ（現在の太陽=1）      dist   軌道距離（天文単位）
//     ocean  水の量（地球の現在の地形で海が占める割合に換算） outgas 火山活動の強さ
//     seed   地形（プレート配置）の乱数の種
//
//   ・海のある星が宇宙へ逃がせる赤外には上限がある。吸収する日射がこれを超えると、海がすべて蒸発するまで暖まり続ける
//     （暴走温室。Nakajima et al. 1992; Leconte et al. 2013）。水蒸気は上空で壊れて水素が宇宙へ逃げ、星は海を失う（金星）
//
//   単純化している点: 緯度方向は平均気温からの決まった分布で与える（熱輸送は解かない）。
//   雲・水蒸気は係数 A, B に含める。季節・自転・地軸の傾きは扱わない。
// ================================================================
const Climate=(function(){
  const PLANETS=[
    {id:'earth', name:'地球',   desc:'太陽から1天文単位。海が7割',            seed:42,  starL:1,   dist:1,    ocean:.70, outgas:1,
     // 史実の出来事（地球だけ）。from〜to は「何年前」。新原生代に超大陸が低緯度で分裂し、風化が急に強まって全球凍結した
     // （スターティアン 7.17〜6.60億年前、マリノアン 6.50〜6.35億年前。Hoffman et al. 1998; Rooney et al. 2015）
     // 火山の CO2 と山の侵食のうつりかわり [百万年前, 火山の倍率, 風化しやすさの倍率]（現在=1）。プレートの配置と山脈は
     // この星でたまたま起きたことなので、史実として与える。気温と CO2 はここから式で決まる。概略値: 白亜紀は海底の拡大が速く火山の CO2 が約2倍
     // （Müller et al. 2022）、石炭紀〜ペルム紀はパンゲアの山脈、新生代はインドの衝突とヒマラヤの隆起で風化が強まった（Raymo & Ruddiman 1992）
     tect:[[560,1,1],[540,1.5,1],[450,1.5,.9],[400,1.4,.9],[320,1,1.15],[290,.9,1.15],[250,1.1,.85],[200,1.2,.75],[150,1.3,.7],[100,1.8,.6],[50,1.6,.6],[34,1.25,.8],[15,1.1,.9],[5,1,1]],
     // 顕生代の隕石と巨大噴火。起きたこと（原因）だけを書き、何が絶滅するかは生態系の計算に任せる
     events:[{t:3.72e8,lip:3,name:'ヴィリュイ・トラップ'},{t:2.52e8,lip:6,name:'シベリア・トラップ'},{t:2.01e8,lip:4,name:'中央大西洋マグマ分布域'},
             {t:6.63e7,lip:2.5,name:'デカン・トラップ'},
             // 直径は10km級だが、有機物と硫黄の多い岩に落ち、煤（Kaiho & Oshima 2017）や硫酸の霧で長い冬になった → 生き残りやすさを下げる
             {t:6.60e7,impact:0,base:.35,name:'チクシュルーブ'}],
     history:[{from:7.17e8,to:6.60e8,wBoost:10},{from:6.50e8,to:6.35e8,wBoost:10}]},
    {id:'aqua',  name:'アクア', desc:'陸がほとんどない海洋惑星',              seed:7,   starL:1,   dist:1,    ocean:.94, outgas:1},
    {id:'arida', name:'アリダ', desc:'水が少ない乾いた惑星。海は盆地だけ',    seed:123, starL:1,   dist:1,    ocean:.22, outgas:1.2},
    {id:'frigia',name:'フリギア',desc:'恒星から遠い寒冷な星。活発な火山が凍結を防ぐ',seed:271, starL:1,   dist:1.15, ocean:.65, outgas:1.7},
    {id:'calda', name:'カルダ', desc:'恒星に近く、熱い。後半は灼熱になる',    seed:314, starL:1,   dist:.88,  ocean:.60, outgas:1},
    {id:'rubra', name:'ルブラ', desc:'暗い恒星のすぐ近くを回る、火山の多い星',seed:99,  starL:.45, dist:.66,  ocean:.55, outgas:1.8},
  ];
  const S0=1361;                 // 現在の地球が受ける日射 W/m²
  const B=1.7;                   // 気温1度あたりの赤外放射の増分 W/m²/K
  const A=S0/4*(1-.30)-B*15;     // 現在の地球（アルベド0.30・15℃）でつり合うように決めた定数
  const C0=280e-6;               // 産業革命前の CO2（bar）
  const T_ICE=-10;               // 年平均がこれ以下の緯度は氷に覆われる
  const ALB0=.30-(.20*.057+.26*.057*.057);   // 氷がないときのアルベド（現在の氷の量 5.7% で0.30になる値）
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;

  let P=PLANETS[0],useHistory=true;   // useHistory: 星の history（史実の出来事）を起こすか
  // T: 地表の全球平均気温（マグマの熱を含む） Tgh: 収支だけの気温 ice: 氷に覆われた割合
  const S={pCO2:10,T:1200,Tgh:40,ice:0,alb:.3,D:45,magma:1200,Tboil:160,flux:1,lum:.71,snowball:false,
           water:1,runaway:false,      // water: 残っている水（はじめの量=1） runaway: 暴走温室の最中か
           landFrac:.3,landBio:0,ch4:.55,weather:0,weatherLand:0,outgas:1,wBoost:1,dF:0,upl:1};

  // 恒星の明るさ（Gough 1981）。simY は「何年前か」（負は未来）
  // 小さく暗い恒星ほど寿命が長く、ゆっくり明るくなる（明るさ ∝ 質量^4 → 寿命 ∝ 質量/明るさ = 明るさ^-0.75）
  function luminosity(simY){return P.starL/Math.max(.3,1+.4*(simY/1e9)/4.57*Math.pow(P.starL,.75));}
  // プレート運動の移り変わり → [火山の CO2 の倍率, 風化しやすさの倍率]
  //   史実の年表（tect）のない星では、超大陸が集まって分かれる約4.5億年の周期（ウィルソンサイクル）で揺れる。時期は地形の種で決まる
  function tectonics(simY){const m=simY/1e6,T=P.tect;
    if(T&&useHistory){if(m>=T[0][0]||m<=T[T.length-1][0])return[1,1];
      for(let i=1;i<T.length;i++)if(m>=T[i][0]){const a=T[i-1],b=T[i],k=(a[0]-m)/(a[0]-b[0]);return[a[1]+(b[1]-a[1])*k,a[2]+(b[2]-a[2])*k];}}
    const ph=2*Math.PI*(m/450+(P.seed*.618)%1);return[1+.2*Math.sin(ph),1+.15*Math.sin(ph+2)];}
  function magmaHeat(simY){return 1200*Math.exp(-Math.max(0,4.6e9-simY)/30e6);}
  function forcingCO2(p){const x=Math.log(Math.max(p,1e-7)/C0);return 5.35*x+(x>0?.5*x*x:0);}
  // ゲーム内の CH4（0.02〜0.55）を ppm に換算: 太古代で約1000ppm、現在で約1ppm
  function forcingCH4(ch4){const ppm=1000*Math.pow(clamp(ch4,0,1)/.55,2);return 4.6*(Math.log(1+ppm)-Math.log(2.32));}   // 1000ppm で約28 W/m²。CH4 単独の文献値（約10 W/m²）より強い: エタンなど CH4 由来の気体のぶんを含め、大酸化で全球凍結が起きる強さに合わせた
  // 赤道と極の温度差（暖かい時代ほど小さい）
  function gradient(T){return 45*clamp(1-(T-15)/80,.5,1.25);}
  // 氷に覆われる面積の割合。緯度φの気温 = T + D·(1/3 − sin²φ)
  function iceFrac(T){const D=gradient(T),s2=1/3+(T-T_ICE)/D;return s2>=1?0:s2<=0?1:1-Math.sqrt(s2);}
  // 極の氷は日射が弱いので効きが小さく、低緯度まで広がるほど強く効く
  // 一次の係数は敏感: .14 では地球は一度も凍らず、.26 では凍結から抜けられなくなる
  function albedo(f){return ALB0+.20*f+.26*f*f;}
  // 暴走温室: 海のある星が逃がせる赤外の上限。氷のない地球が今の1.10倍の光を受けたとき（約10億年後）に超える値（Leconte et al. 2013）
  const OLR_MAX=S0/4*1.10*(1-ALB0);
  const T_STEAM=900;             // 海がすべて水蒸気になった大気の地表（℃）
  const TAU_ESC=1.5e8;           // 暴走温室のあいだに水が宇宙へ失われる時間（年）
  const absorbed=(T,flux)=>S0*flux/4*(1-albedo(iceFrac(T)));
  // 上限に近づくと、水蒸気が増えて気温の上がり方が急になる（現在の地球で0）。氷の量ではなく日射で決める:
  // 吸収量で決めると氷の増減と互いに強め合い、暖かくなるはずの時代に急に全球凍結した
  function vapour(flux,ice){const x=clamp((flux-1)/.10,0,.9);return S.water>0?5*x/(1-x)*(1-ice):0;}
  // 乾いた星の厚い CO2 大気の温室効果。金星（92気圧・約460℃）に合わせた値
  const dryHeat=()=>4.5*S.pCO2*(1-S.water);
  function balance(T,flux,F){const a=absorbed(T,flux);return (a+F-A)/B+vapour(flux,iceFrac(T))+dryHeat();}
  // 前回の気温から出発して収支のつり合う気温を探す（凍結・解凍のどちらの解に落ちるかは履歴で決まる）
  function solveT(flux,F,T0){let T=clamp(T0,-120,500);for(let k=0;k<60;k++){T+=.4*(balance(T,flux,F)-T);}return T;}

  // 風化（CO2 の吸収）。現在の地球で1。陸の風化（陸の広さ・生物・CO2・気温）+ 海底の風化
  function weathering(p,T,ice){
    const r=p/C0,fl=S.landFrac/.30,fbio=(1+1.5*S.landBio)/(1+1.5*.25);
    return .75*S.wBoost*S.upl*fl*fbio*Math.pow(r,.3)*Math.exp((Math.min(T,90)-15)/13.7)*(1-ice)
          +.25*Math.pow(r,.2)*Math.exp((Math.min(T,90)-15)/25)*(1-ice*.9);
  }
  // 陸の風化だけ（現在の地球で1）。海へ流れ込むリンの量の目安として Ocean.js が使う
  function landWeathering(p,T,ice){const r=p/C0,fl=S.landFrac/.30,fbio=(1+1.5*S.landBio)/(1+1.5*.25);
    return S.wBoost*S.upl*fl*fbio*Math.pow(r,.3)*Math.exp((Math.min(T,90)-15)/13.7)*(1-ice);}
  // ある気温のもとで、火山の放出とつり合う CO2
  function co2Equilibrium(V,T,ice){let lo=Math.log(1e-5),hi=Math.log(100);
    for(let k=0;k<40;k++){const m=(lo+hi)/2;if(weathering(Math.exp(m),T,ice)>V)hi=m;else lo=m;}
    return Math.exp((lo+hi)/2);}

  // dY: 進める年数。surf: {landFrac, landBio, ch4}（地形と生物の側から渡す）
  //   出来事（隕石・巨大火成岩区・風化の増加）用の口: wBoost 陸の風化の倍率 / pulse CO2 の追加(bar) / dF 放射強制力の追加(W/m²)
  //   この3つは渡した回だけ効く（渡さなければ wBoost=1, pulse=0, dF=0 に戻る）
  function step(dY,simY,surf){
    if(surf){if(surf.landFrac!=null)S.landFrac=surf.landFrac;if(surf.landBio!=null)S.landBio=surf.landBio;if(surf.ch4!=null)S.ch4=surf.ch4;}
    S.wBoost=surf&&surf.wBoost!=null?surf.wBoost:1;S.dF=surf&&surf.dF||0;
    // 史実の出来事は、期間のうち「一度凍って解けるまで」だけ効かせる。期間いっぱい効かせると、解けた直後にもう一度凍る
    if(P.history&&useHistory)P.history.forEach(h=>{if(simY<=h.from&&simY>h.to){
      if(S.snowball)h.froze=true;else if(h.froze)h.done=true;
      if(h.done)return;
      if(h.wBoost)S.wBoost*=h.wBoost;if(h.dF)S.dF+=h.dF;}});
    if(surf&&surf.pulse)S.pCO2=clamp(S.pCO2+surf.pulse,1e-5,100);
    S.lum=luminosity(simY);S.flux=S.lum/(P.dist*P.dist);S.magma=magmaHeat(simY);
    const tec=tectonics(simY);S.upl=tec[1];
    S.outgas=P.outgas*Math.exp(Math.max(0,simY/1e9)/3)*tec[0];   // 昔ほど地球内部が熱く、火山が活発。プレート運動の速さでも変わる
    S.Tboil=Math.min(340,100+28*Math.log(1+S.pCO2));              // 気圧が高いほど沸点が上がる
    const F=forcingCO2(S.pCO2)+forcingCH4(S.ch4)+S.dF;
    S.Tgh=solveT(S.flux,F,S.Tgh);
    const a=absorbed(S.Tgh,S.flux);
    S.runaway=S.water>0&&a>OLR_MAX*(S.runaway?.95:1);              // 一度暴走すると、光が少し弱まったくらいでは戻らない
    if(S.runaway){S.Tgh=Math.max(S.Tgh,T_STEAM*Math.sqrt(S.water));
      if(dY>0){S.water*=Math.exp(-dY/TAU_ESC);if(S.water<.01)S.water=0;}}
    S.T=S.Tgh+S.magma;
    S.ice=S.magma>50?0:iceFrac(S.Tgh);S.alb=albedo(S.ice);S.D=gradient(S.Tgh);
    S.snowball=S.ice>.9;
    S.weatherLand=S.water>0&&S.T<S.Tboil?landWeathering(S.pCO2,S.Tgh,S.ice):0;
    if(dY>0){
      const wet=S.water>0&&S.T<S.Tboil;                                       // 液体の水がなければ風化は起きない
      // 火山が出せる量の上限（bar）。全球凍結中は氷の下の海にも溶けるので、大気にたまるのは遅い
      const maxUp=6e-8*S.outgas*dY*(S.snowball?.6:1);
      let next;
      if(!wet){next=S.pCO2+maxUp;S.weather=0;}
      else{
        S.weather=weathering(S.pCO2,S.Tgh,S.ice);
        const eq=co2Equilibrium(S.outgas,S.Tgh,S.ice),k=Math.min(.2,1-Math.exp(-dY/1e6));
        next=Math.exp(Math.log(S.pCO2)+k*(Math.log(eq)-Math.log(S.pCO2)));
        if(next-S.pCO2>maxUp)next=S.pCO2+maxUp;
      }
      S.pCO2=clamp(next,1e-5,100);
    }
    return S;
  }
  // 地点の気温（sin2: 緯度の正弦の二乗、hUp: 海面からの高さ 0..1）
  function tempAt(sin2,hUp){return S.T+S.D*(1/3-sin2)-40*hUp;}
  // 氷の厚さの目安 0..1
  function iceAt(T){return clamp((-8-T)/6,0,1);}
  // 光合成に使える光（現在の地球で約1.08）。水蒸気の厚い大気は光を通さない
  function light(){return 1.08*S.flux*(1-clamp((S.T-80)/120,0,1));}
  // CO2 が薄いと光合成が落ちる（CO2 飢餓。現在の地球で1）。陸の植物は150ppm で弱り始め、10ppm で育たなくなる
  //（Caldeira & Kasting 1992）。海の藻類は CO2 を濃縮する仕組みをもつので、50ppm まで弱らない
  function co2Land(){return clamp((S.pCO2-1e-5)/1.4e-4,0,1);}
  function co2Sea(){return clamp(S.pCO2/5e-5,0,1);}
  // ゲーム内の CO2 の単位（0.05〜0.95）: 10ppm → 0.05、1bar → 0.95 の対数目盛り
  function co2Game(){return clamp(.05+.9*(Math.log10(S.pCO2)+5)/5,.05,.95);}
  function co2Label(){const p=S.pCO2;return p>=.1?p.toFixed(1)+'気圧':p>=.001?(p*100).toFixed(1)+'%':Math.round(p*1e6)+'ppm';}
  function reset(planet,simY){
    if(planet)P=planet;
    if(P.history)P.history.forEach(h=>{h.froze=h.done=false;});
    Object.assign(S,{pCO2:10,Tgh:40,ice:0,snowball:false,water:P.ocean>0?1:0,runaway:false,landFrac:.3,landBio:0,ch4:.55,wBoost:1,dF:0});
    step(0,simY==null?4.6e9:simY);
  }
  reset();
  return{PLANETS,S,step,reset,tectonics,tempAt,iceAt,light,co2Land,co2Sea,co2Game,co2Label,luminosity,iceFrac,
         get planet(){return P;},get useHistory(){return useHistory;},set useHistory(v){useHistory=!!v;}};
})();
if(typeof module!=='undefined')module.exports=Climate;
