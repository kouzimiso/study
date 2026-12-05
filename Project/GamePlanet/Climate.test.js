// Climate.js の単体検証（ブラウザ不要）:  node Climate.test.js
//   46億年前から5億年後まで step を回し、節目の値を表示して、地球の値が想定の範囲にあるか確かめる。
//   陸の広さ・生物量・CH4 はゲーム本体が地形と生物から渡す値なので、ここでは時代ごとのおおよその値を仮定する
//   （陸は昔ほど狭い、CH4 は24億年前の大酸化で急減、陸の生物は4.5億年前から増える）。
//   地球の史実の出来事（新原生代の風化の増加）は Climate.PLANETS の history にあり、step が自分で発動する。
const C=require('./Climate.js');
function run(p,show){
  C.reset(p,4.6e9);const dY=2e6,rows=[];let simY=4.6e9,next=4.6e9,snowMyr=0,oceanAt=null,now=null;const snow=[];
  while(simY>-5e8){
    const aN=Math.max(0,simY/4.6e9);
    const s=C.step(dY,simY,{landFrac:(1-p.ocean)*(1-.8*aN),landBio:simY<4.5e8?.3:simY<2.5e9?.08:.02,ch4:simY>2.4e9?.55:.02});
    if(s.snowball){snowMyr+=dY/1e6;snow.push(simY);}
    if(oceanAt==null&&s.T<s.Tboil)oceanAt=simY;
    if(now==null&&simY<=0)now={T:s.T,pCO2:s.pCO2,ice:s.ice};
    if(simY<=next){rows.push(`  ${(simY/1e9).toFixed(2).padStart(5)}Ga  ${s.T.toFixed(0).padStart(5)}℃  CO2 ${C.co2Label().padEnd(8)} 氷 ${(s.ice*100).toFixed(0).padStart(3)}%  光 ${C.light().toFixed(2)}`);next-=simY>4.3e9?1e8:5e8;}
    simY-=dY;
  }
  if(show)console.log(`${p.name}（全球凍結 ${snowMyr}百万年、海ができた時期 ${oceanAt==null?'なし':(oceanAt/1e9).toFixed(2)+'Ga'}）\n`+rows.join('\n'));
  return{snowMyr,oceanAt,now,snow};
}
let fail=0;const check=(name,ok,val)=>{console.log((ok?'  ✓ ':'  ✗ ')+name+': '+val);if(!ok)fail++;};
C.PLANETS.forEach(p=>{const r=run(p,true);
  if(p.id==='earth'){
    check('現在の気温が 10〜20℃',r.now.T>=10&&r.now.T<=20,r.now.T.toFixed(1)+'℃');
    check('現在のCO2が 100〜1000ppm',r.now.pCO2>=100e-6&&r.now.pCO2<=1000e-6,Math.round(r.now.pCO2*1e6)+'ppm');
    check('現在の氷が 2〜15%',r.now.ice>=.02&&r.now.ice<=.15,(r.now.ice*100).toFixed(1)+'%');
    check('海が44億年前より前にできる',r.oceanAt!=null&&r.oceanAt>4.4e9,(r.oceanAt/1e9).toFixed(2)+'Ga');
    const cnt=(a,b)=>r.snow.filter(y=>y<=a&&y>b).length*2,span=(a,b)=>{const v=r.snow.filter(y=>y<=a&&y>b);return v.length?(v[0]/1e9).toFixed(2)+'〜'+(v[v.length-1]/1e9).toFixed(2)+'Ga':'なし';};
    check('大酸化の後（24.5〜22億年前）に全球凍結する',cnt(2.45e9,2.2e9)>0,span(2.45e9,2.2e9)+' '+cnt(2.45e9,2.2e9)+'百万年');
    check('20〜7.5億年前は凍結しない',cnt(2.0e9,7.5e8)===0,cnt(2.0e9,7.5e8)+'百万年');
    check('7.2〜6.3億年前に全球凍結する（風化の増加）',cnt(7.2e8,6.3e8)>0,span(7.2e8,6.3e8)+' '+cnt(7.2e8,6.3e8)+'百万年');
    check('6億年前以降は凍結しない',cnt(6.0e8,-5e8)===0,cnt(6.0e8,-5e8)+'百万年');
  }});
console.log(fail?`\n${fail}件が範囲外`:'\n地球の値はすべて想定の範囲内');process.exit(fail?1:0);
