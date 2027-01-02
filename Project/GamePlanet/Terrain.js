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
//   地図（PaleoData.js）を opt.paleo に渡すと、乱数のプレートではなく、実際の地球の標高の復元（過去5.4億年）から地形を作る:
//     地球（opt.earth）   5.4億年前〜現在は復元図のとおり。それより古い時代は信頼できる復元がないので、同じ地図を時間を折り返し、
//                         回してゆがめて使う（架空の配置）
//     ほかの星            同じ地図のアレンジ: 種ごとに、向き・南北の傾き・東西の裏返し・時代のずらし・ゆがみが違う。海の面積は opt.ocean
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
  // ---- 実際の地形の復元図（PaleoData.js） ----
  const dec=b=>{if(typeof atob==='function'){const s=atob(b),a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return a;}return new Uint8Array(Buffer.from(b,'base64'));};
  const QH=new Float32Array(256);for(let q=0;q<256;q++){const k=(q-128)/127;QH[q]=k*Math.abs(k)*.8;}   // 1バイトの値 → 高さ
  const AGE_MAX=540;                              // 復元図のある範囲（百万年前）
  const tri=t=>{t=((t%(2*AGE_MAX))+2*AGE_MAX)%(2*AGE_MAX);return t>AGE_MAX?2*AGE_MAX-t:t;};
  function rotation(ax,ay,az,a){const l=Math.hypot(ax,ay,az)||1,x=ax/l,y=ay/l,z=az/l,c=Math.cos(a),s=Math.sin(a),k=1-c;
    return[c+x*x*k,x*y*k-z*s,x*z*k+y*s, y*x*k+z*s,c+y*y*k,y*z*k-x*s, z*x*k-y*s,z*y*k+x*s,c+z*z*k];}
  // 星ごとのアレンジ。at(t 百万年前) → {a 復元図の年代, m 回転（なければ null）, mir 裏返し, w ゆがみの強さ, s ゆがみの位相}
  function arrangement(earth,seed){
    if(earth)return t=>{const k=Math.max(0,t-AGE_MAX);return{a:tri(t),m:k?rotation(.45,.8,.4,k/AGE_MAX*2.2):null,mir:1,w:Math.min(1,k/300)*.3,s:1.7};};
    const r=k=>rng(seed*101+k*17+5),off=r(1)*2*AGE_MAX,base=rotation(r(2)-.5,(r(3)-.5)*.6,r(4)-.5,.8+r(5)*1.8),mir=r(6)>.5?-1:1,s=r(7)*6.28,w=.19+.09*r(8);
    const mul=(a,b)=>{const o=[];for(let i=0;i<3;i++)for(let j=0;j<3;j++)o.push(a[i*3]*b[j]+a[i*3+1]*b[3+j]+a[i*3+2]*b[6+j]);return o;};
    return t=>({a:tri(t+off),m:mul(base,rotation(.2,1,.3,t/900)),mir,w,s});}
  // この星の球面上の点 (x,y,z) が、復元図のどこに当たるか → out[0]=u, out[1]=v
  function toMap(A,x,y,z,out){x*=A.mir;const m=A.m,w=A.w,s=A.s;let X=m[0]*x+m[1]*y+m[2]*z,Y=m[3]*x+m[4]*y+m[5]*z,Z=m[6]*x+m[7]*y+m[8]*z;
    if(w){const a=X+w*Math.sin(2.3*Y+s)+w*.4*Math.sin(5.1*Z+2*s),b=Y+w*Math.sin(2.7*Z+2.1*s)+w*.4*Math.sin(4.7*X+s),c=Z+w*Math.sin(2.1*X+3.3*s)+w*.4*Math.sin(5.7*Y+3*s),l=Math.hypot(a,b,c)||1;X=a/l;Y=b/l;Z=c/l;}
    out[0]=(.5+Math.atan2(X,Z)/(Math.PI*2)+1)%1;out[1]=.5-Math.asin(Y>1?1:Y<-1?-1:Y)/Math.PI;}
  // 復元図の古い時代の海底は、記録が残らず平ら（深さ4000m）に描かれている。実際の海底には海嶺と海山があるので、なめらかな起伏を足す。
  // 平らなままだと、海の少ない星で水面を決められず（わずかな水で海底の半分が沈む）、海底の火山もなくなる。絵と計算で同じ式を使う
  const wave=(x,y,z,s)=>(Math.sin(3.1*x+2.3*y+s)*Math.sin(2.9*z-1.7*y+2*s)+.5*Math.sin(6.3*y+4.1*z+3*s)*Math.sin(5.7*x-3.3*z+s)+.25*Math.sin(12.7*x+9.1*z+5*s)*Math.sin(11.3*y-8.9*x+4*s))/1.3;
  const ridge=(x,y,z,s)=>Math.max(0,1-Math.abs(wave(x,y,z,s+4))*14);          // 海嶺: wave が 0 になる線に沿った細い高まり
  function seabed(h,x,y,z,s){if(h>-.12)return h;const k=Math.min(1,(-.12-h)*6);return Math.min(-.12,h+k*(.13*wave(x,y,z,s)+.06*ridge(x,y,z,s)));}
  // 陸の面積の移り変わり（現在=1）。乱数の地形で水の量を一定にしたときの値を、そのまま使う [百万年前, 割合]
  const LAND=[[0,1],[540,.9],[600,.85],[700,.81],[1000,.7],[1500,.57],[2000,.47],[3000,.27],[4000,.095],[4300,.04],[4600,.016]];
  function landGrow(t){for(let i=1;i<LAND.length;i++)if(t<=LAND[i][0]){const a=LAND[i-1],b=LAND[i];return a[1]+(b[1]-a[1])*(t-a[0])/(b[0]-a[0]);}return LAND[LAND.length-1][1];}
  const seedOffset=seed=>seed===42?0:seed*3;      // ノイズの種のずらし。地球(42)の地形は従来どおり

  function create(opt){
    if(opt.paleo&&opt.N===80)return createPaleo(opt);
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
  let PZ=null,PF=null;
  function createPaleo(opt){
    const N=opt.N,seed=opt.seed,so=seedOffset(seed),PD=opt.paleo;
    if(!PZ){PZ=PD.z.map(dec);PF=PD.f.map(dec);}
    // 火山活動の強い所（BFM）は、広さの配分を乱数の地形と同じにする（噴出孔の数が変わると、生命の誕生や化学の計算が変わるため）。
    // 場所は復元図の中央海嶺・海溝・若い高山
    const old=create({N,seed:42,ocean:.7});const BQ=Float32Array.from(old.BFM).sort();
    const RAWH=new Float32Array(N*N),BFM=new Float32Array(N*N),DEFORM=new Float32Array(N*N),H0=new Float32Array(N*N),F0=new Float32Array(N*N);
    const tileW=old.tileW,at=arrangement(!!opt.earth,seed),uv=[0,0];
    const ph=seed*.37,PX=new Float32Array(N*N*3);for(let j=0;j<N;j++)for(let i=0;i<N;i++){const la=(.5-(j+.5)/N)*Math.PI,lo=((i+.5)/N-.5)*Math.PI*2,q=(j*N+i)*3;PX[q]=Math.cos(la)*Math.sin(lo);PX[q+1]=Math.sin(la);PX[q+2]=Math.cos(la)*Math.cos(lo);}
    const ord=Array.from({length:N*N},(_,i)=>i);
    const z=(i,k)=>QH[PZ[i][k]],f=(i,k)=>{const b=PF[i][k>>1];return(k&1?b&15:b>>4)/15;};
    const T={N,seed,seedOff:so,RAWH,BFM,DEFORM,VOL:0,volNow:0,paleo:true,relief:1,phase:ph,raw,oceanAt,levelFor:null,tileW,frame,arrange:at};
    // 年代 a に当たる2枚の図と混ぜる割合
    function frame(a){const x=Math.min(PD.n-1,a/PD.step),i=Math.min(PD.n-2,Math.floor(x));return{i,j:i+1,k:x-i};}
    function volOf(H,level){let v=0;for(let j=0;j<N;j++){const w=tileW(j);for(let i=0;i<N;i++){const d=level-H[j*N+i];if(d>0)v+=d*w;}}return v;}
    function areaOf(H,level){let a=0,t=0;for(let j=0;j<N;j++){const w=tileW(j);t+=N*w;for(let i=0;i<N;i++)if(H[j*N+i]<level)a+=w;}return a/t;}
    function raw(aN){
      const t=aN*4600,A=at(t),F=frame(A.a),k=F.k;
      for(let j=0;j<N;j++){const la=(.5-(j+.5)/N)*Math.PI,cl=Math.cos(la),sl=Math.sin(la);
        for(let i=0;i<N;i++){const q=j*N+i;
          if(!A.m){H0[q]=z(F.i,q)*(1-k)+z(F.j,q)*k;F0[q]=f(F.i,q)*(1-k)+f(F.j,q)*k;continue;}
          const lo=((i+.5)/N-.5)*Math.PI*2;toMap(A,cl*Math.sin(lo),sl,cl*Math.cos(lo),uv);
          const fu=uv[0]*N-.5,fv=Math.max(0,Math.min(N-1.001,uv[1]*N-.5)),x0=Math.floor(fu),y0=Math.floor(fv),tx=fu-x0,ty=fv-y0;
          const a=y0*N+(x0+N)%N,b=y0*N+(x0+1)%N,c=a+N,d=b+N,wa=(1-tx)*(1-ty),wb=tx*(1-ty),wc=(1-tx)*ty,wd=tx*ty;
          H0[q]=(z(F.i,a)*wa+z(F.i,b)*wb+z(F.i,c)*wc+z(F.i,d)*wd)*(1-k)+(z(F.j,a)*wa+z(F.j,b)*wb+z(F.j,c)*wc+z(F.j,d)*wd)*k;
          F0[q]=(f(F.i,a)*wa+f(F.i,b)*wb+f(F.i,c)*wc+f(F.i,d)*wd)*(1-k)+(f(F.j,a)*wa+f(F.j,b)*wb+f(F.j,c)*wc+f(F.j,d)*wd)*k;}}
      // 地球の最近は海底の観測があるので足さない（1.5億年前より古い海底はほとんど沈み込んで残っていない）
      const sb=T.seabedK=opt.earth?Math.max(0,Math.min(1,(t-60)/100)):1;
      if(sb)for(let q=0;q<N*N;q++)if(H0[q]<-.12){const x=PX[q*3],y=PX[q*3+1],z3=PX[q*3+2];H0[q]+=sb*(seabed(H0[q],x,y,z3,ph)-H0[q]);F0[q]=Math.max(F0[q],sb*.55*ridge(x,y,z3,ph));}
      // 起伏は時代とともに育つ。5.4億年前からは復元図のまま
      const rel=T.relief=Math.min(1,(.3+.7*(1-aN))/(.3+.7*(1-AGE_MAX/4600)));
      // 水の量: 地球の5.4億年前からは、復元図の海岸線（高さ0）が現れる量。それ以外は、陸の面積が landGrow(t) の割合になる量
      //（大陸の地殻は時代とともに増えた。初期の地球は島だけの海の星）。現在の氷が海から取っている1.8%を足しておく
      if(opt.ocean<=0)T.volNow=0;
      else{const e=opt.earth?Math.max(0,Math.min(1,(t-AGE_MAX)/60)):1;
        const l=e>0?bisect(l=>areaOf(H0,l),opt.ocean+(1-opt.ocean)*(1-landGrow(t))*Math.min(1,opt.ocean/.55)):0;T.volNow=volOf(H0,l*e)*rel/(1-.018);}
      for(let q=0;q<N*N;q++)RAWH[q]=Math.max(-1,Math.min(1,H0[q]*rel+DEFORM[q]));
      // 火山の強さの順に並べ、乱数の地形での値を上から割り当てる。昔は火山が広いので、特徴のない所もなめらかな起伏で順番を決める
      for(let q=0;q<N*N;q++)F0[q]+=.08*wave(PX[q*3]*1.3,PX[q*3+1]*1.3,PX[q*3+2]*1.3,ph+9);
      ord.sort((a,b)=>F0[a]-F0[b]||a-b);for(let q=0;q<N*N;q++)BFM[ord[q]]=BQ[q];
    }
    function oceanAt(level){return{area:areaOf(RAWH,level),vol:volOf(RAWH,level)};}
    T.levelFor=vol=>bisect(l=>volOf(RAWH,l),vol);
    raw(0);T.VOL=T.volNow;
    return T;
  }
  return{create,toMap,seabed,arrangement,QH,AGE_MAX,rng,n2d,fbm,wrapD,seamless,bisect,NP,seedOffset};
})();
if(typeof module!=='undefined')module.exports=TerrainGen;
