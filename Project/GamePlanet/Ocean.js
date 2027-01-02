// ================================================================
// Ocean.js — 海の栄養（リン）と、深層の酸素（表層・深層の2箱）
//
//   DOM に触らず、ブラウザでも Node でも動く（Climate.js と同じ形）。値はどれも「現在の地球 = 1」。
//
//   1. リン P（海の生産力を決める栄養）
//        入り: 陸の岩石の風化（Climate の陸の風化に比例。山が多い・暖かい・CO2 が多いほど増える）
//        出:   有機物の埋没（生産に比例）
//              + 酸素のある海底で鉄の酸化物に吸着されて埋まる分（深層に酸素があるときだけ）
//              + 鉄に富む海での吸着（海に溶けた鉄がリンを奪う: Bjerrum & Canfield 2002）。大酸化の前だけでなく、酸素が現在の4分の1ほどに
//                増えるまで続く（深い海は原生代の終わりまで鉄に富んでいた: Reinhard et al. 2017）。リン不足 → 生産が少ない → 酸素が
//                増えない → 鉄が残る、と互いに支え合うので、酸素の薄い時代が長く続く
//              + リンが濃いほど増える分（リン酸塩の鉱物として沈む。濃さの2乗に比例）
//        深層が無酸素になると、吸着されていたリンが海底から戻る → 生産が上がる（正のフィードバック。
//        Van Cappellen & Ingall 1996）。濃いほど出が増えるので暴走しない（P の上限は念のため）。
//      生産への効き方: limit() = P·(1+h)/(P+h)。P=1 で 1、P が小さいと比例して落ち、大きいと頭打ち。
//      全球凍結の後は、氷が削った岩と高い CO2 で風化が急増し、P が増えて生産と酸素が跳ねる。
//
//   2. 深層の酸素 deepO2
//        入り: 表層から沈む水が運ぶ酸素 = 大気の O2 × 溶けやすさ（冷たいほど多い）× 沈み込みの強さ（極と赤道の温度差が大きいほど強い）
//        出:   沈んできた有機物の分解（生産に比例）
//      大気の O2 が低い時代・暖かい時代・生産が高すぎる時代に、深層は無酸素になる（海洋無酸素事変）。
//      地球の深海が酸素で満たされたのは、大気の酸素が現在に近づいた数億年前（Sperling et al. 2015 ほか）。
//
//   単純化: 海は全球で1つの表層と1つの深層。リンのほかの栄養（窒素・鉄）は扱わない。
// ================================================================
const Ocean=(function(){
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  const H=.5;            // リンの半飽和（生産が頭打ちになる濃さ）
  const BURY=.4;         // 出のうち、有機物の埋没（現在の地球）
  const SORB=.3;         // 出のうち、酸素のある海底での吸着（現在の地球）
  const SHELF=.3;        // 出のうち、リンが濃いほど増える分（リン酸塩の鉱物として大陸棚に沈む）。BURY+SORB+SHELF=1 で P=1 につり合う
  const P_VENT=.05;      // 陸の風化が止まっても残る供給（海底の岩石の風化と熱水）。全球凍結中に P が 0 に張りつかないための下限
  const FERRO=1.5;       // 大酸化の前の、鉄に富む海での吸着
  const FERRO_LO=.02,FERRO_HI=.05;   // 鉄に富む海は、大気の酸素が現在の約1割を超えると縮みはじめ、約4分の1でなくなる
  const FLOUR=2;         // 氷河が削った岩の粉が解けた後に海へ流れ込み、リンの供給を増やす強さ（最大で 1+FLOUR 倍）。
                         // 全球凍結の後にリンの多い鉄鉱床がたまった（Planavsky et al. 2010）
  const TAU_GRIND=1e7,TAU_FLOUR=1e7;   // 凍結中に粉がたまる時間と、解けた後に使い切る時間（年）
  const P_MAX=3;         // P の上限
  const TAU_P=1e6;       // P がつり合いに近づく時間（年）
  const TAU_D=2e5;       // 深層の酸素がつり合いに近づく時間（年）。海の一巡りは千年ほどだが、刻みに合わせて長めに取る
  const ANOX_IN=.1,ANOX_OUT=.2;   // 無酸素とみなす境い目（入り・出で差をつけて、ちらつきを防ぐ）

  // P: リン。deepO2: 深層の酸素。anoxic: 深層が無酸素か。supply/demand: 直近の酸素の入り・出
  const S={P:.5,deepO2:0,anoxic:true,supply:0,demand:0,pIn:0,flour:0};

  function limit(){return S.P*(1+H)/(S.P+H);}
  // dY: 進める年数。x: {weatherLand 陸の風化(現在=1), prod 海の生産(現在=1), o2 大気の酸素(割合), T 全球平均気温,
  //                     D 赤道と極の温度差, oxic 大酸化が済んだか, frozen 全球凍結中か}
  function step(dY,x){
    const prod=Math.max(0,x.prod),o2=Math.max(0,x.o2);
    // ---- 深層の酸素 ----
    const sol=clamp(Math.exp(-(x.T-15)/25),.3,1.6);              // 冷たい水ほど酸素が溶ける
    const overturn=x.frozen?.15:clamp(x.D/45,.4,1.3);            // 全球凍結中は海が氷で蓋をされ、ほとんど届かない
    S.supply=1.6*(o2/.21)*sol*overturn;S.demand=.6*prod;
    const dEq=clamp(S.supply-S.demand,0,1.5);
    if(dY>0)S.deepO2+=(dEq-S.deepO2)*(1-Math.exp(-dY/TAU_D));
    if(S.anoxic&&S.deepO2>ANOX_OUT)S.anoxic=false;else if(!S.anoxic&&S.deepO2<ANOX_IN)S.anoxic=true;
    // ---- リン ----
    const ox=clamp(S.deepO2/.5,0,1);                             // 深層に酸素があるほど、鉄の酸化物がリンをつかまえる
    if(dY>0)S.flour+=((x.frozen?1:0)-S.flour)*(1-Math.exp(-dY/(x.frozen?TAU_GRIND:TAU_FLOUR)));
    S.pIn=Math.max(P_VENT,x.weatherLand*(1+(x.frozen?0:FLOUR*S.flour)));
    const out=BURY*Math.max(.05,prod)+SORB*ox+(x.oxic?FERRO*clamp((FERRO_HI-o2)/(FERRO_HI-FERRO_LO),0,1)*(1-ox):FERRO);  // P 1あたりの出（濃さによらない分）
    // つり合い: pIn = P·(out + SHELF·P)。濃いほど出が増えるので、凍結後に風化が急増しても上限に張りつかない
    const pEq=clamp((-out+Math.sqrt(out*out+4*SHELF*S.pIn))/(2*SHELF),0,P_MAX);
    if(dY>0)S.P+=(pEq-S.P)*(1-Math.exp(-dY/TAU_P));
    return S;
  }
  function reset(){S.P=.5;S.deepO2=0;S.anoxic=true;S.supply=S.demand=S.pIn=S.flour=0;}
  return{S,step,reset,limit,H,P_MAX};
})();
if(typeof module!=='undefined')module.exports=Ocean;
