// ================================================================
// Niche.js — 進化の「窓」: 新しい体制が現れる速さを、その時代の環境と生態系から決める
//
//   DOM に触らず、ブラウザでも Node でも動く（Climate.js と同じ形）。
//
//   以前は、段階ごとに「条件がそろってから何年待つか」を地球の年代から逆算して置いていた。
//   そのため時期は「前の段階＋固定の年数」で決まり、恐竜が絶滅してもしなくても、草原があってもなくても、霊長類とヒト属が現れた。
//
//   ここでは、動物の革新の速さはどの段階も同じ（INNOV 年）とし、時期の違いは次の「窓」（0〜1）から出す。
//     進み（1年あたり）= 窓 ÷ INNOV        窓 = 酸素 × 食べ物や土地の環境 × 空いた生態的地位 × 集団の大きさ
//   （人類までの長い時間は「まれな偶然」ではなく、環境の窓が順に開くのを待った時間とみる説: Mills et al. 2025 Science Advances）
//
//   陸の植生（vascular 維管束植物 → forest 森林 → seed 種子植物 → angio 被子植物 → grass 草原）もここで持つ。画面の植物の個体は、
//   海藻・陸上植物・多様化の3段階しか区別しないので、陸を変えた植生の移り変わりは面積の割合（0〜1）で表す。
//
//   観測から置いた待ち時間は2つだけ残る（理由が分かっていないもの）:
//     ・藻類が陸に上がるまで（Evolution.js の PLANT_LAND）   ・種子植物から被子植物が現れるまで（ANGIO_WAIT）
// ================================================================
const Niche=(function(){
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  const ramp=(v,a,b)=>clamp((v-a)/(b-a),0,1);
  const INNOV=8e6;          // 窓が全開のとき、新しい体制が現れるまでの年数（動物の全段階と、維管束・樹木・種子で共通）
  const POP_HALF=5;         // 候補の個体がこの数のとき、速さが半分（集団が大きいほど、変異も試される場所も多い）
  const ANGIO_WAIT=1.5e8;   // 種子植物（約3.7億年前）から被子植物の起源（分子時計で約2.1億年前: Li et al. 2019）まで。理由は未解明
  const ANGIO_TAU=1.8e7;    // 被子植物が広がる速さ。起源から主役になるまで1億年以上かかった（Ramírez-Barahona et al. 2020）
  const SPREAD=3e7;         // 維管束植物・森林・種子植物が陸に広がる速さ（年）
  const RELEASE_TAU=2e7;    // 大量絶滅で空いた地位が埋まるまで。哺乳類の体の大きさが頭打ちになるまで約2500万年（Smith et al. 2010）
  const FREE0=.25;          // 先住の動物が地位を占めている間でも、割り込める余地
  // 酸素の窓。[これ以下では0, これ以上で1]。動ける捕食者は現在の10〜25%の酸素で多様になる（Sperling et al. 2013）
  const OX={3:[.004,.012],4:[.006,.03],5:[.02,.07],6:[.03,.08],7:[.1,.17],8:[.12,.17],9:[.13,.17],10:[.13,.17],11:[.13,.17]};

  const S={vascular:0,forest:0,seed:0,angio:0,grass:0,dry:0,c4:0,release:0,algae:0,hab:1,prog:0,step:0};
  const last={};            // 段階 → 直近の窓とその内訳（画面の説明用）

  const toward=(k,target,dY,tau)=>{S[k]+=(target-S[k])*(1-Math.exp(-dY/tau));};
  const logistic=(a,r)=>{const e=Math.exp(clamp(r,-50,50));return a*e/(1-a+a*e);};
  // dY: 進める年数。x: {landPlants 陸上植物の広がり, algae 藻類の広がり, T 気温, co2 (bar), ice 氷の割合, K 進化にかかる時間の倍率}
  function step(dY,x){
    if(!(dY>0))return S;
    S.algae=x.algae;S.hab=(1-clamp(x.ice,0,1))**2;
    S.release*=Math.exp(-dY/RELEASE_TAU);
    // 植生の革新。土台になる植生が広がっているほど早く次が現れる
    const base=[x.landPlants,S.vascular,S.forest,S.seed][S.step];
    if(S.step<4){S.prog+=dY*base*S.hab/((S.step===3?ANGIO_WAIT:INNOV)*(x.K||1));
      if(S.prog>=1){S.prog=0;S.step++;if(S.step===4)S.angio=.002;}}
    const cover=x.landPlants;
    toward('vascular',S.step>=1?cover:0,dY,SPREAD);
    toward('forest',S.step>=2?S.vascular:0,dY,SPREAD);
    toward('seed',S.step>=3?S.forest:0,dY,SPREAD);
    if(S.step>=4)S.angio=Math.min(cover,clamp(logistic(S.angio,dY/ANGIO_TAU),.0005,.9999));
    // 草原: 寒くなると海からの蒸発が減って大陸の内部が乾き、森が開ける。CO2 が薄いほど C4 型の草が有利になる
    //（C3 と C4 の境い目は約500ppm で、暖かい土地ほど高い: Ehleringer et al. 1997; Edwards et al. 2010; Zhou et al. 2018）
    S.dry=ramp(-x.T,-20,-15);S.c4=ramp(-x.co2*1e6,-550,-300);
    toward('grass',S.angio*S.dry*(.3+.7*S.c4),dY,3e6);
    return S;
  }
  // 大量絶滅で失われた「陸の」動物の割合 f（使っていた資源で重みづけ）を渡す。空いた地位は release として残り、ゆっくり埋まる。
  // release を使うのは陸の段階（9・10）だけなので、海の動物は数えない（白亜紀末は、陸の大型動物ほど激しく失われた）。
  // 続けて起きた絶滅は積み重なる: 1回目の残りから、さらに f が失われる（デカンの噴火とチクシュルーブの隕石）。
  // 以前は海も混ぜ、大きいほうの1回だけを数えたので、恐竜が消えても空きは3〜8割にとどまり、霊長類が約2千万年遅れた
  function vacate(f){S.release=1-(1-S.release)*(1-clamp(f,0,1));}
  // 段階 n を開く窓。c: {o2 この星の生物にとっての酸素, pop 候補の個体数}
  function window(n,c){
    const P=[];const add=(name,v)=>P.push([name,clamp(v,0,1)]);
    if(OX[n])add('酸素',ramp(c.o2,OX[n][0],OX[n][1]));
    if(n<=6){add('藻類の広がり（食べ物）',ramp(S.algae,.05,.6));add('凍っていない海',S.hab);}
    else if(n<=8)add(n===7?'森林と湿地':'森林の広がり',S.forest);
    // 先にいる動物が地位を占めている間は、別の体制が割り込みにくい。大量絶滅がそれを空ける
    else if(n===9)add('空いた生態的地位',FREE0+(1-FREE0)*S.release);
    else if(n===10){add('被子植物の森（果実・花）',S.angio);add('空いた生態的地位',FREE0+(1-FREE0)*S.release);}
    else if(n===11)add('開けた草原',S.grass);
    add('集団の大きさ',c.pop/(c.pop+POP_HALF));
    const w=P.reduce((a,p)=>a*p[1],1);
    return last[n]={w,parts:P};
  }
  // いちばん進化を遅らせている要因の説明
  function why(n){const L=last[n];if(!L)return '';
    return L.parts.map(p=>p[0]+' '+Math.round(p[1]*100)+'%').join(' × ')+' → 進む速さ '+(L.w*100).toFixed(L.w<.1?1:0)+'%';}
  function reset(){Object.assign(S,{vascular:0,forest:0,seed:0,angio:0,grass:0,dry:0,c4:0,release:0,algae:0,hab:1,prog:0,step:0});for(const k in last)delete last[k];}
  return{S,step,window,why,vacate,reset,INNOV,OX,ANGIO_WAIT};
})();
if(typeof module!=='undefined')module.exports=Niche;
