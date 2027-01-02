// ================================================================
// Terrain.js — 惑星の地形（プレートの配置から、海面を引く前の高さを作る）
//
//   GamePlanet.html から切り出した。DOM に触らず、ブラウザでも Node でも動く（Climate.js と同じ形）。
//   グローバル名は TerrainGen。GamePlanet.html には別に Terrain（差し替え用モジュール）があるので、名前を分けている。
//
//   使い方:
//     const T=TerrainGen.create({N:80, seed:42, ocean:.70});
//     T.raw(aN);                       // 時代 aN（1=誕生時, 0=現在）の高さを T.RAWH に、プレート境界の近さを T.BFM に書く
//     const sL=T.levelFor(T.VOL);      // 水の量から海面の高さを求める
//
//   返すもの:
//     RAWH    海面を引く前の高さ（-1..1）       BFM   プレート境界の近さ（0..1）
//     DEFORM  後から足す変形（クレーターなど）。開始時は 0。raw() の最後で高さに足す
//     VOL     水の総量（高さ×面積）。現在（aN=0）の地形で海が ocean の面積を占める量
//     raw(aN) / oceanAt(level) → {area, vol} / levelFor(vol) / tileW(j) / plateAt(u,v) / plates
//
//   経度方向は一周してつながる: 距離は近い側で測り、ノイズは u=0.9〜1 で u−1 側の値へなめらかに移す（継ぎ目をなくす）。
// ================================================================
const TerrainGen=(function(){
  // ---- 乱数とノイズ ----
  function rng(s){let h=(s^s>>>16)*0x45d9f3b|0;h=(h^h>>>16)*0x45d9f3b|0;return((h^h>>>16)>>>0)/0xffffffff;}
  function n2d(x,y,f,s){
    const ix=Math.floor(x*f+s*17),iy=Math.floor(y*f+s*31);
    const fx=x*f+s*17-ix,fy=y*f+s*31-iy,ux=fx*fx*(3-2*fx),uy=fy*fy*(3-2*fy);
    const r=v=>{let h=(v*1234567+s*89101)&0x7fffffff;h=Math.imul(h^h>>>16,0x45d9f3b);h=Math.imul(h^h>>>16,0x45d9f3b);return((h^h>>>16)>>>0)/0xffffffff*2-1;};
    return r(ix+iy*1031)*(1-ux)*(1-uy)+r(ix+1+iy*1031)*ux*(1-uy)+r(ix+(iy+1)*1031)*(1-ux)*uy+r(ix+1+(iy+1)*1031)*ux*uy;
  }
  function fbm(x,y,o,s){let v=0,a=.5,f=1;for(let i=0;i<o;i++){v+=n2d(x,y,f,s+i*7)*a;a*=.5;f*=2.1;}return v;}
  const wrapD=d=>((d+1.5)%1)-.5;
  function seamless(u,f){if(u<.9)return f(u);const t=(u-.9)*10,k=t*t*(3-2*t);return f(u)*(1-k)+f(u-1)*k;}
  function bisect(f,target){let lo=-1.3,hi=1.3;for(let k=0;k<26;k++){const m=(lo+hi)/2;if(f(m)>target)hi=m;else lo=m;}return(lo+hi)/2;}
  const NP=10;                                    // プレートの数
  const seedOffset=seed=>seed===42?0:seed*3;      // ノイズの種のずらし。地球(42)の地形は従来どおり

  function create(opt){
    const N=opt.N,seed=opt.seed,so=seedOffset(seed);
    const RAWH=new Float32Array(N*N),BFM=new Float32Array(N*N),DEFORM=new Float32Array(N*N);
    const plates=[];
    for(let p=0;p<NP;p++)plates.push({x:rng(seed*NP+p*3),y:rng(seed*NP+p*7+1),c:rng(seed*NP+p*11+2)>.4?1:0});
    const tileW=j=>Math.cos((.5-(j+.5)/N)*Math.PI);       // 緯度による面積の重み（極のタイルは実際には小さい）
    function plateAt(u,v){let m=1e9,b=0;for(let p=0;p<NP;p++){const dx=wrapD(u-plates[p].x),dy=v-plates[p].y,d=dx*dx+dy*dy;if(d<m){m=d;b=p;}}return b;}
    // 海面を引く前の高さ。時代（aN: 1=誕生時, 0=現在）とともに起伏が育つ
    function raw(aN){
      const cool=1-aN;
      for(let j=0;j<N;j++)for(let i=0;i<N;i++){
        const u=i/N,v=j/N,idx=j*N+i,p=plateAt(u,v);
        let h=(plates[p].c?.3:-.2)+seamless(u,x=>fbm(x*2,v*2,5,p*13+7+so))*.7;
        let mbd=1e9;
        for(let q=0;q<NP;q++){if(q===p)continue;const dx=wrapD(u-plates[q].x),dy=v-plates[q].y,bd=Math.sqrt(dx*dx+dy*dy);if(bd<mbd)mbd=bd;}
        const bf=1-Math.min(1,Math.abs(Math.sqrt(wrapD(u-plates[p].x)**2+(v-plates[p].y)**2)-mbd)/.15);
        h+=bf*.4*aN;h=h*(.3+.7*cool)+seamless(u,x=>fbm(x*3,v*3,3,999+so))*.1*aN+aN*.3;
        h=Math.max(-1,Math.min(1,h));
        if(DEFORM[idx])h=Math.max(-1,Math.min(1,h+DEFORM[idx]));
        RAWH[idx]=h;BFM[idx]=bf;
      }
    }
    // 海面の高さ level のとき、海の面積の割合(area)と水の量(vol)
    function oceanAt(level){let ar=0,vol=0,tot=0;for(let j=0;j<N;j++){const w=tileW(j);for(let i=0;i<N;i++){const d=level-RAWH[j*N+i];tot+=w;if(d>0){ar+=w;vol+=d*w;}}}return{area:ar/tot,vol};}
    const levelFor=vol=>bisect(l=>oceanAt(l).vol,vol);
    // 水の総量を決める: 現在の地形で、海が ocean の面積を占める量
    raw(0);
    const VOL=opt.ocean<=0?0:oceanAt(bisect(l=>oceanAt(l).area,opt.ocean)).vol;
    return{N,seed,seedOff:so,RAWH,BFM,DEFORM,VOL,raw,oceanAt,levelFor,tileW,plateAt,plates};
  }
  return{create,rng,n2d,fbm,wrapD,seamless,bisect,NP,seedOffset};
})();
if(typeof module!=='undefined')module.exports=TerrainGen;
