/**
 * Evolution.js — 微生物から「魚・トカゲ・ネズミの祖先」までの進化段階（グレード）
 *
 * GamePlanet.html と creature-test.html から読み込む（classic script・グローバル定数 Evo を定義）。
 *
 * 考え方:
 *   ・各系統は進化段階 grade（0〜9）を持ち、子は親の段階を受け継ぐ
 *   ・次の段階へ進むには「大気の酸素」と「必要な遺伝子（接着・神経・筋肉・感覚…）」の条件がそろい、
 *     そのうえで繁殖のたびに小さな確率で革新が起きる（主要な進化的移行: Maynard Smith & Szathmáry 1995）
 *   ・段階ごとに遺伝子の上限（体の大きさ・神経・筋肉・装甲…）があり、上限を超える形質は生まれない
 *     → その段階に達するまで魚・トカゲ・ネズミのような生物は現れない
 *   ・見た目（形態）も段階で制限する。微生物・植物の遺伝子を段階に合わせて調整し（phenotype）、
 *     動物の体制（クラゲ・魚・カニ・カエル・トカゲ・鳥…）は段階を渡して CreatureEngine が選ぶ
 *
 * 依存（呼び出し時に参照）: CreatureEngine（形態生成）、trophic(g)（植物かどうかの判定）
 * 公開: Evo.GRADES / Evo.world / assign / canAdvance / constrain / phenotype / build / label / colonyCells / onAdvance
 */
const Evo=(function(){
'use strict';
const c01=v=>v<0?0:v>1?1:v;
// ---- 段階の定義（年代は地球史での目安） ----
const GRADES=[
  {name:'原核生物',sub:'細菌・古細菌。核をもたない小さな細胞',ago:'約38億年前',rep:'シアノバクテリア・古細菌',plant:'シアノバクテリア'},
  {name:'真核生物（単細胞）',sub:'核とミトコンドリアをもつ大きな細胞',ago:'約18億年前',rep:'アメーバ・鞭毛虫',plant:'単細胞の藻類'},
  {name:'群体',sub:'分裂した細胞が離れずに集まる',ago:'約10億年前',rep:'ボルボックス・襟鞭毛虫の群体',plant:'群体性の藻類'},
  {name:'単純な多細胞体',sub:'体細胞と生殖細胞の分業',ago:'約8〜6億年前',rep:'海綿・平板動物',plant:'多細胞の藻類（海藻）'},
  {name:'組織と神経網',sub:'放射相称・刺胞動物型',ago:'約5.8億年前（エディアカラ紀）',rep:'クラゲ・イソギンチャク',plant:'多細胞の藻類（海藻）'},
  {name:'左右相称動物',sub:'前後・左右・中枢神経と筋肉',ago:'約5.55億年前',rep:'キンベレラ・イカリア（蠕虫）',plant:'多細胞の藻類（海藻）'},
  {name:'カンブリア爆発',sub:'眼と硬い殻。原始的な魚と節足動物',ago:'約5.3億年前',rep:'ハイコウイクチス（魚）・三葉虫',plant:'多細胞の藻類（海藻）'},
  {name:'四肢動物の祖先',sub:'肉鰭と肺。ひれが脚になる',ago:'約3.75億年前（デボン紀）',rep:'ティクターリク・イクチオステガ',plant:'陸上植物'},
  {name:'有羊膜類',sub:'乾燥に耐える卵で陸上に産卵',ago:'約3.55〜3.2億年前（石炭紀）',rep:'ヒロノムス（トカゲとネズミの共通祖先）',plant:'陸上植物'},
  {name:'多様化（制限なし）',sub:'爬虫類・哺乳類・鳥類などへの自由な放散',ago:'約2.5億年前〜',rep:'トカゲ・ネズミ・恐竜…',plant:'陸上植物'},
  {name:'霊長類',sub:'大きな脳・前を向く眼・物をつかむ手。樹上の暮らし',ago:'約6600万〜5600万年前〜',rep:'プルガトリウス・サル・類人猿',plant:'陸上植物'},
  {name:'ヒト属',sub:'直立二足歩行・道具・言葉。長い子ども時代',ago:'約280万年前〜',rep:'ホモ・ハビリス〜ホモ・サピエンス',plant:'陸上植物'},
];
const MAXG=GRADES.length-1;   // 11 = ヒト属
const FREE=9;                 // 9 以上は遺伝子の上限なし（体制は自由に放散する）。植物の系統は 9 まで

// ---- 次の段階へ進む条件（O2 は大気の酸素分圧: 0.21 ≈ 現在）----
//   真核生物の呼吸とステロール合成には酸素が要る。動物の出現は O2 ≳ 1〜4% PAL（Mills et al. 2014）、
//   カンブリア紀の大型捕食動物は 10〜25% PAL 以上（Sperling et al. 2013）、四肢動物の陸上化はデボン紀の
//   陸上植物の拡大後（Clack 2012）、有羊膜卵は乾燥した陸での産卵を可能にした（Carroll 1969; Sumida & Martin 1997）
// wait: 条件がそろってから、その界（動物・植物）で最初の系統がこの段階に達するまでの年数の目安（微生物〜多細胞の藻類）。
//   動物の段階3以降は、どの段階も同じ年数（STEP）を使い、時期の違いは Niche.js の「窓」（酸素・食べ物・森林・空いた地位・草原）から出す。
//   地球の記録に合わせた値: 真核生物 約18億年前、多細胞の藻類 約10億年前（Bangiomorpha）、動物 約6.5億年前、
//   カンブリア爆発 約5.4億年前、陸上植物 約4.7億年前、四肢動物 約3.7億年前、有羊膜類 約3.1億年前、哺乳類 約2億年前
// 以前は段階ごとに 5千万〜6億年の別々の値を地球の年代から逆算して置いていた（何が起きても同じ年数で次へ進んだ）
const STEP=typeof Niche!=='undefined'?Niche.INNOV:8e6;
const REQ=[
  null,
  {wait:5e8,o2:.004,txt:'酸素 ≥ 0.4%（大酸化イベント後）',gene:g=>true},
  {wait:2e8,o2:.004,need:{3:.5},txt:'接着 ≥ 0.5（分裂後も離れない）',gene:g=>g[3]>=.5},
  {wait:4e8,o2:.006,need:{3:.6,9:.5},txt:'接着 ≥ 0.6・幹細胞 ≥ 0.5（体細胞と生殖細胞の分業）',gene:g=>g[3]>=.6&&g[9]>=.5},
  {wait:STEP,o2:.006,need:{4:.3},txt:'酸素 ≥ 0.6%・神経 ≥ 0.3（神経網）',gene:g=>g[4]>=.3},
  {wait:STEP,o2:.02,need:{1:.45,4:.4},txt:'酸素 ≥ 2%・筋肉 ≥ 0.45・神経 ≥ 0.4（中枢神経）',gene:g=>g[1]>=.45&&g[4]>=.4},
  {wait:STEP,o2:.03,need:{7:.45,17:.5},txt:'酸素 ≥ 3%・感覚 ≥ 0.45（眼）・運動 ≥ 0.5 または装甲 ≥ 0.35',gene:g=>g[7]>=.45&&(g[17]>=.5||g[2]>=.35)},
  {wait:STEP,o2:.1,need:{1:.55,20:-.65},txt:'酸素 ≥ 10%・陸上植物がある・筋肉 ≥ 0.55・水適応 ≤ 0.65（肺と肉鰭）',gene:g=>g[1]>=.55&&g[20]<=.65,landPlants:true},
  {wait:STEP,free:true,o2:.12,need:{20:-.5,0:.35},txt:'酸素 ≥ 12%・陸にいる・水適応 ≤ 0.5・外皮 ≥ 0.35（乾燥に耐える卵と皮膚）',gene:g=>g[20]<=.5&&g[0]>=.35,onLand:true},
  // 多様化（段階9）は内温性を条件にしない。爬虫類（外温性）と哺乳類・鳥（内温性）のどちらへも分かれる。
  // 以前は神経維持 ≥ 0.5 が条件で、全系統が下限の0.5に張り付き、哺乳類の判定（> 0.55）にほとんど届かなかった
  {wait:STEP,free:true,o2:.15,need:{4:.5,1:.6},txt:'酸素 ≥ 15%・陸にいる・神経 ≥ 0.5・筋肉 ≥ 0.6（活発に動く体）',gene:g=>g[4]>=.5&&g[1]>=.6,onLand:true},
  // 霊長類: 内温性の哺乳類の系統（pre）から。森（陸上植物）の樹上で、大きな脳と立体視が選ばれた（Cartmill 1992; Sussman 1991）
  {wait:STEP,o2:.15,need:{5:.6,4:.6,7:.55},lead:true,pre:g=>g[5]>.5&&g[2]<.35,soft:g=>g[2]<.35,txt:'内温性の哺乳類の系統・森がある・神経維持 ≥ 0.6・神経 ≥ 0.6・感覚 ≥ 0.55（大きな脳と立体視）',gene:g=>g[5]>=.6&&g[4]>=.6&&g[7]>=.55,onLand:true,landPlants:true},
  // ヒト属: 脳は体重の2%で安静時エネルギーの約20%を使う（Aiello & Wheeler 1995）。長い寿命と子ども時代（Kaplan et al. 2000）
  {wait:STEP,lead:true,o2:.15,need:{4:.75,5:.65,23:.5},txt:'神経 ≥ 0.75・神経維持 ≥ 0.65（大きな脳を養う）・寿命 ≥ 0.5（長い子ども時代）',gene:g=>g[4]>=.75&&g[5]>=.65&&g[23]>=.5,onLand:true},
];
// 植物の系統: 0→1→2→3（海藻）→7（陸上植物）。陸上化にはオゾン層（酸素）と陸に接していることが要る
// 紫外線を遮るオゾン層は、酸素が現在の1〜数%あればできる（Kasting & Catling 2003）
// wait は、藻類が海の主役になり酸素が足りてから陸に上がるまで。乾燥に耐える胚・胞子・クチクラなど多くの革新が要ったが、
// なぜこれだけかかったかは分かっていないので、地球の観測（約5.15〜4.7億年前: Morris et al. 2018）から置いている
const PLANT_LAND={wait:1.4e8,o2:.008,txt:'酸素 ≥ 0.8%（オゾン層が紫外線を遮る）・陸に接している',gene:g=>true,onLand:true};

// ---- 段階ごとの遺伝子の上限（実際の遺伝子に適用。次の段階の条件より 0.15 以上上に置き、進化の余地を残す。
//      以前は条件のすぐ上（差0.05）で、遺伝子がその狭い帯に入らないと次へ進めず、進化が止まりやすかった） ----
// 16:体格 4:神経 7:感覚 1:筋肉 2:装甲 22:攻撃 17:運動
const CAPS=[
  {16:.06,4:.2,7:.3,1:.3,2:.3,22:.5},
  {16:.12,4:.3,7:.4,1:.4,2:.35},
  {16:.18,4:.3,7:.4,1:.45,2:.35},
  {16:.35,4:.45,7:.45,1:.5,2:.4},
  {16:.45,4:.55,7:.5,1:.6,2:.4},
  {16:.5,4:.55,7:.6,1:.65,2:.4},
  {16:.6,4:.65,7:.7,1:.7,2:.7},
  {16:.7,4:.7,7:.75,1:.8},
  {16:.75,4:.75,7:.8,1:.85},
  {},{},{},
];
// 内温性（神経維持 g[5] が高い）は多様化（段階9）より前には現れない。以前は上限がなく、有羊膜類（段階8）の時点で g[5] が高い回は
// 全員が哺乳類に、低い回は全員が爬虫類になっていた（回ごとの結果のばらつきの主因）
for(let i=0;i<FREE;i++)CAPS[i][5]=.4;
const isPlant=g=>typeof trophic==='function'&&trophic(g)==='plant';
function nextGrade(grade,g){if(grade>=MAXG)return MAXG;if(isPlant(g))return grade<3?grade+1:grade<7?7:Math.max(grade,FREE);return grade+1;}
function reqFor(grade,g){const n=nextGrade(grade,g);if(n===grade)return null;return isPlant(g)&&grade>=3&&grade<7?PLANT_LAND:REQ[n];}
// 次の段階へ進める条件がそろっているか。env: {O2, landPlants, onLand}
function canAdvance(grade,g,env){
  const r=reqFor(grade,g);if(!r)return false;
  if((env.O2||0)<r.o2)return false;
  if(r.landPlants&&!env.landPlants)return false;
  if(r.onLand&&!env.onLand)return false;
  if(r.pre&&!r.pre(g))return false;
  return r.gene(g);
}
// 系統の時計を進められるか（その界で最初にこの段階へ達する系統の候補）。free・lead の付いた段階（有羊膜類以降）は、
// 環境と前提の系統がそろっていれば遺伝子の条件を問わない（達したときに constrain が下限 FLOORS まで引き上げる）。
// 遺伝子まで求めると、条件の値に届いた個体が陸にいる間しか時計が進まず、多様化の時期が回ごとに 2.8億〜1.45億年前とばらついた
function canLead(grade,g,env){const r=reqFor(grade,g);if(!r||!(r.lead||r.free))return canAdvance(grade,g,env);
  // 「陸にいる」も問わない: 達した系統をゲーム本体が岸辺の陸へ移す（両生類は水辺で暮らし、そこから陸に卵を産む系統が出た）
  return (env.O2||0)>=r.o2&&!(r.landPlants&&!env.landPlants)&&!(r.pre&&!r.pre(g));}
// lead の付いた段階（霊長類・ヒト属）は一つの系統の名前で、ほかの系統があとから同じ段階へ進むことはない（子孫だけが受け継ぐ）。
// 以前の段階（多細胞化・上陸など）は複数の系統が独立に達しうるが、霊長類は一度きりの分岐。
// これがないと、条件の遺伝子に届いた哺乳類・爬虫類がすべて霊長類になり、動物が霊長類だけになった
const isLead=n=>!!(REQ[n]&&REQ[n].lead);
// 次の段階が、その界でまだ誰も達していない段階か（新しい段階は「系統の時計」だけが開く）
const bookOf=(g,n)=>isPlant(g)&&n>=1?world.firstPlant:world.first;
function isNovel(grade,g){const n=nextGrade(grade,g);return n!==grade&&!bookOf(g,n)[n];}
// 次の段階の条件に出てくる遺伝子を、条件のほうへ少し寄せる（need: 正の値は「以上」、負の値は「以下」）。
// 系統の時計の変異で使う。向きのない変異だけだと、段階の上限（CAPS）の内側で値が中ほどに散らばり、上限近くにある条件にいつまでも届かない。
// 新しい体制に近い個体ほど子孫を残す、という選択をまとめて表したもの
// pre（前提の系統）を満たさない系統は寄せない。ただし soft を満たす系統は6割の確率で寄せる
//（爬虫類型の有羊膜類の一部が、長い時間をかけて内温性の哺乳類型へ移っていく: 単弓類 → 哺乳類に約1億年）
function toward(g,grade){const r=reqFor(grade,g);if(!r||!r.need)return g;
  if(r.pre&&!r.pre(g)&&!(r.soft&&r.soft(g)&&Math.random()<.6))return g;
  for(const k in r.need){const t=r.need[k];if(t>0){if(g[k]<t)g[k]=Math.min(t+.02,g[k]+.1);}else if(g[k]>-t)g[k]=Math.max(-t-.02,g[k]-.1);}
  return g;}
function waitFor(grade,g){const r=reqFor(grade,g);return r?(grade===2&&!isPlant(g)?STEP:r.wait):Infinity;}   // 段階3は、植物（藻類）は REQ の値、動物は共通の値
// 到達した段階の特徴は失われない（体制の固定）: 動物の系統は、到達済みの段階の条件を遺伝子の下限として保つ。
// 以前は段階に上がった後、維持コストのかかる遺伝子（神経・筋肉・接着など）が選択で下がり、
// 段階4の系統が神経0.2・筋肉0.2まで落ちて、次の段階（神経0.4・筋肉0.45）へ進めなくなっていた
const FLOORS=[{},{},{3:.5},{3:.6,9:.5},{4:.3},{1:.45,4:.4},{7:.45},{1:.55},{0:.35},{4:.5,1:.6},{5:.6,4:.6,7:.55},{4:.75,5:.65,23:.5}];
// 遺伝子を段階の上限に収め、動物は到達済みの段階の下限を保つ（その場で書き換える）
function constrain(g,grade){const gr=Math.max(0,Math.min(MAXG,grade|0)),c=CAPS[gr];for(const k in c)if(g[k]>c[k])g[k]=c[k];
  // 下限は条件よりわずかに上に置く（遺伝子は Float32 なので、0.45 がちょうどだと 0.4499… になり条件を割る）
  if(!isPlant(g))for(let k=1;k<=gr;k++){const f=FLOORS[k];for(const i in f)if(g[i]<f[i]+1e-4)g[i]=Math.min(f[i]+1e-4,c[i]!=null?c[i]:1);}
  return g;}

// 大気の酸素の上限（地球史）: 光合成が始まっても、酸素は海の鉄・火山ガスなどの吸収源に消費され、長く低いままだった。
//   大酸化イベント（約24億年前）までほぼ0、その後「退屈な10億年」は現在の数%程度、
//   新原生代（約8〜5.4億年前）に上昇して現在の値に近づいた（Lyons, Reinhard & Planavsky 2014 Nature 506:307）。
// 以前は光合成の量だけで増えたため、25億年前に左右相称動物（酸素2%が条件）が現れるなど、進化が地球史より大きく早かった。
// 未来（simY<0）は上限なし
function o2Ceiling(sy){
  if(sy<=0)return 1;
  const P=[[2.45e9,.0005],[2.4e9,.01],[0.8e9,.01],[0.635e9,.02],[0.54e9,.06],[0.4e9,.15],[0.3e9,.3]];
  if(sy>=P[0][0])return P[0][1];
  for(let i=1;i<P.length;i++)if(sy>=P[i][0]){const [y0,v0]=P[i-1],[y1,v1]=P[i];return v0+(v1-v0)*(y0-sy)/(y0-y1);}
  return .3;
}
// ---- 世界の記録（各段階に最初に到達した時刻と系統） ----
// first: 動物（と微生物）の系統が各段階に最初に到達した記録、firstPlant: 植物の系統の記録
// prog: 新しい段階への進み具合（0〜1）。a: 動物と微生物、p: 植物
const world={max:0,first:{},firstPlant:{},landPlants:false,prog:{a:0,p:0}};
function record(o,grade,simY){
  const pl=isPlant(o.g),book=pl&&grade>=1?world.firstPlant:world.first;
  let fresh=false;
  if(!book[grade]){book[grade]={simY,g:Array.from(o.g),plant:pl,grade};fresh=true;}
  if(grade>world.max&&!pl)world.max=grade;
  if(pl&&grade>=7)world.landPlants=true;
  if(fresh&&grade>0&&typeof api.onAdvance==='function')api.onAdvance(grade,o);
}
function reset(){world.max=0;world.first={};world.firstPlant={};world.landPlants=false;world.prog={a:0,p:0};}
// 個体に段階を割り当てる（誕生時に呼ぶ）。parent があれば受け継ぎ、条件がそろえば確率 pAdv で一段進む。
// ただし誕生で進めるのは、その界ですでに誰かが達した段階まで。誰も達していない段階は、暦の年数で進む「系統の時計」
// （GamePlanet.html の simOrgs）が開く。誕生の回数は再生速度で変わるので、誕生だけに任せると進化の時期が速度で変わる
// parent がない場合は given（散布・移住で運ばれた系統の段階）か 0（自然発生）
// 突然変異で植物 ↔ 動物（栄養のとり方）が入れ替わった系統は、もう一方の系統の段階をそのまま持ち込まない。
// 以前は陸上植物（段階7）の子が動物になると、動物の段階5・6を飛ばして段階7の動物になっていた。
//   植物 → 動物: 動物の世界で到達済みの段階（world.max）まで。単細胞〜群体（0〜2）は共通なのでそこまでは保つ
//   動物 → 植物: 植物の系統で到達済みの段階まで（同様に 0〜2 は保つ）
function crossGrade(grade,fromPlant,toPlant){
  if(fromPlant===toPlant)return grade;
  const reached=toPlant?Math.max(-1,...Object.keys(world.firstPlant).map(Number)):world.max;
  const g=Math.min(grade,Math.max(reached,Math.min(grade,2)));
  // 植物の系統がとる段階は 0,1,2,3,7,9 だけ（海藻→陸上植物→多様化）。その間の値は下の段階へ丸める
  return toPlant?PLANT_GRADES.filter(v=>v<=g).pop():g;
}
const PLANT_GRADES=[0,1,2,3,7,FREE];
function assign(o,parent,env,given){
  let grade=parent&&parent.grade!=null?crossGrade(parent.grade,isPlant(parent.g),isPlant(o.g)):(given!=null?Math.min(given,isPlant(o.g)?Math.max(world.max,7):world.max):0);
  if(isPlant(o.g))grade=PLANT_GRADES.filter(v=>v<=grade).pop();   // 植物の系統がとる段階に丸める（拠点間の伝播で動物の段階が渡る場合など）
  if(parent&&Math.random()<(env.pAdv!=null?env.pAdv:.1)&&!isNovel(grade,o.g)&&!isLead(nextGrade(grade,o.g))&&canAdvance(grade,o.g,env))grade=nextGrade(grade,o.g);
  o.grade=grade;constrain(o.g,grade);record(o,grade,env.simY);
  return grade;
}

// ---- 見た目: 段階に合わせて CreatureEngine に渡す遺伝子（34遺伝子）を調整する ----
const lo=(n,k,v)=>{if(n[k]>v)n[k]=v;},hi=(n,k,v)=>{if(n[k]<v)n[k]=v;};
// form: 体形の遺伝子（24〜33。CellGenesis で生まれた系統は、細胞の塊の形から測った値を受け継ぐ）
function phenotype(g,grade,form){
  const n=Float32Array.from(CreatureEngine.padGenome(g));
  if(form&&form.length>=10)for(let k=0;k<10;k++)n[24+k]=c01(+form[k]);
  if(grade==null)return n;
  // 多細胞の動物（段階3以上）は、遺伝子上は小さくても微生物の姿にはしない
  if(grade>=3&&!isPlant(g))hi(n,16,.32);
  if(grade>=FREE)return n;
  if(isPlant(g)){
    if(grade<3){lo(n,16,grade?.1:.05);n[27]=0;lo(n,1,.25);}           // 微細な藻類・シアノバクテリア
    else if(grade<7){hi(n,20,.85);}                                   // 海藻（水中のみ）
    return n;
  }
  if(grade<=2){lo(n,16,grade===0?.05:.1);n[27]=0;lo(n,1,.25);lo(n,20,.4);return n;}     // 単細胞（群体は描画側で複数並べる）
  // ここから動物の体。体制（クラゲ・魚・カニ・カエル・トカゲ…）は CreatureEngine が段階に応じて選ぶ
  n[30]=0;n[31]=0;                                                   // 角は多様化（段階9）まで出さない
  return n;
}
// cells: CellGenesis で生まれた系統の細胞の配置。単純な多細胞体のあいだ（段階2〜5）は、その細胞の塊の姿で描く
function build(g,grade,form,cells){
  let m;
  // 3D の細胞の配置 [x,y,z,型,半径]（CellGenesis 3D で生き残った形）は、カンブリア爆発（段階6）までその形のまま描く
  const c3=cells&&cells.length>=1&&cells[0]&&cells[0].length>=5;
  if(c3&&grade!=null&&grade>=2&&grade<=6&&typeof CellForm3D!=='undefined')m=CellForm3D.buildModel(phenotype(g,grade,form),cells);
  else if(!c3&&cells&&cells.length>=2&&grade!=null&&grade>=2&&grade<=5)m=CreatureEngine.buildFromCells(phenotype(g,grade,form),cells);
  if(!m)m=CreatureEngine.build(phenotype(g,grade,form),{grade:grade==null?null:Math.min(grade,MAXG)});
  m.grade=grade;return m;}
// 段階が上がるほどエネルギーの使い方がうまくなる（餌から得るエネルギーの倍率）
//   真核化: ミトコンドリアで遺伝子あたりのエネルギーが桁違いに増えた（Lane & Martin 2010）。好気呼吸なので酸素が要る
//   多細胞化以降: 分業・大きな体・効率のよい採餌（Grosberg & Strathmann 2007）
function efficiency(grade,O2){const g=Math.min(grade||0,MAXG),ox=Math.min(1,(O2||0)/.02);return 1+(g>=1?.25*ox:0)+.15*Math.max(0,g-1);}
// 群体（段階2）を描くときの細胞数
function colonyCells(o){return 3+Math.round(c01(o.g[3])*6);}
function label(grade,g){const G=GRADES[Math.max(0,Math.min(MAXG,grade|0))];return g&&isPlant(g)?G.plant:G.name;}
// 次の段階の条件の説明（パネル表示用）
function nextReqText(grade,g){const r=reqFor(grade,g);return r?r.txt:'';}

const api={FREE,canLead,isLead,isNovel,waitFor,toward,o2Ceiling,FLOORS,crossGrade,efficiency,GRADES,MAXG,REQ,CAPS,world,onAdvance:null,assign,canAdvance,constrain,nextGrade,phenotype,build,colonyCells,label,nextReqText,reset,record};
return api;
})();
