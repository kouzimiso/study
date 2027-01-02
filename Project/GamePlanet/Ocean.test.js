// Ocean.js の単体検証（ブラウザ不要）:  node Ocean.test.js
const O=require('./Ocean.js');
let fail=0;const check=(name,ok,val)=>{console.log((ok?'  ✓ ':'  ✗ ')+name+': '+val);if(!ok)fail++;};
// 条件を固定して、つり合うまで進める。生産は「光と微生物で決まる上限 base」にリンの制限をかけたもの
function settle(x,base){for(let k=0;k<400;k++)O.step(5e5,Object.assign({},x,{prod:base*O.limit()}));return O.S;}
const NOW={weatherLand:1,o2:.21,T:15,D:45,oxic:true,frozen:false};
O.reset();let s=settle(NOW,1);
check('現在の地球でリンが 0.9〜1.1',s.P>.9&&s.P<1.1,s.P.toFixed(2));
check('現在の地球で深層の酸素が 0.9〜1.1、無酸素でない',s.deepO2>.9&&s.deepO2<1.1&&!s.anoxic,s.deepO2.toFixed(2));
O.reset();s=settle(Object.assign({},NOW,{o2:0,oxic:false,weatherLand:1.5}),1.5);
check('大酸化の前は深層が無酸素で、リンは鉄に奪われて 1 未満',s.anoxic&&s.P<1,'P '+s.P.toFixed(2));
O.reset();s=settle(Object.assign({},NOW,{o2:.03}),1);
check('大気の酸素が3%だと深層は無酸素',s.anoxic,'深層 '+s.deepO2.toFixed(2));
const pOx=(O.reset(),settle(NOW,1).P),pAn=(O.reset(),settle(Object.assign({},NOW,{o2:.06}),1).P);   // 鉄に富む海がなくなった後（酸素6%）での無酸素
check('無酸素だとリンが海底から戻って増える',pAn>pOx*1.2,pOx.toFixed(2)+' → '+pAn.toFixed(2));
O.reset();s=settle(Object.assign({},NOW,{o2:.017,weatherLand:1.5}),1.2);
check('大酸化の後も、酸素が薄い間は鉄がリンを奪い続ける（リン 1 未満）',s.P<1,s.P.toFixed(2));
O.reset();settle(NOW,1);const d0=O.S.deepO2;s=settle(Object.assign({},NOW,{T:27,D:38}),1);
check('暖かくなると深層の酸素が減る',s.deepO2<d0*.75,d0.toFixed(2)+' → '+s.deepO2.toFixed(2));
O.reset();settle(NOW,1);s=settle(Object.assign({},NOW,{weatherLand:4}),1);
check('風化が急増するとリンが増えるが、上限を超えない',s.P>1.5&&s.P<=O.P_MAX,s.P.toFixed(2));
O.reset();settle(NOW,1);s=settle(Object.assign({},NOW,{frozen:true,weatherLand:0}),.05);
check('全球凍結中は深層の酸素が大きく減り、リンは減るが 0 にはならない（海底からの供給が残る）',s.deepO2<.3&&s.P>.05&&s.P<.4,'P '+s.P.toFixed(2)+' 深層 '+s.deepO2.toFixed(2));
O.reset();settle(Object.assign({},NOW,{o2:.017,weatherLand:1.5}),1.2);const pB=O.S.P;for(let k=0;k<60;k++)O.step(5e5,Object.assign({},NOW,{o2:.015,weatherLand:0,frozen:true,prod:.05}));
let pk=0;for(let k=0;k<20;k++){O.step(5e5,Object.assign({},NOW,{o2:.015,weatherLand:1.5,prod:1}));pk=Math.max(pk,O.S.P);}
check('全球凍結が解けた後、氷河が削った岩の粉でリンが急増する',pk>pB*1.8,pB.toFixed(2)+' → '+pk.toFixed(2));
console.log(fail?'\n'+fail+'件が範囲外':'\n海の値はすべて想定どおり');process.exit(fail?1:0);
