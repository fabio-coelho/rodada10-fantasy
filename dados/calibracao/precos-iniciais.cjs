// Estuda como o preço do Cartola depende do desempenho, para definir preços iniciais.
// Uso: node dados/calibracao/precos-iniciais.js dados/precos
const {loadYear}=require('./lib.cjs');const path=require('path');const base=process.argv[2];
function ols(X,y){const n=X.length,k=X[0].length;const A=Array.from({length:k},()=>Array(k+1).fill(0));for(let i=0;i<n;i++)for(let a=0;a<k;a++){A[a][k]+=X[i][a]*y[i];for(let b=0;b<k;b++)A[a][b]+=X[i][a]*X[i][b];}for(let c=0;c<k;c++){let p=c;for(let r=c+1;r<k;r++)if(Math.abs(A[r][c])>Math.abs(A[p][c]))p=r;[A[c],A[p]]=[A[p],A[c]];for(let r=0;r<k;r++)if(r!==c){const f=A[r][c]/A[c][c];for(let j=c;j<=k;j++)A[r][j]-=f*A[c][j];}}return A.map((r,i)=>r[k]/r[i]);}
function sc(D,pred){let se=0,st=0;const e=[];const mu=D.reduce((s,d)=>s+d.y,0)/D.length;for(const d of D){const x=Math.abs(d.y-pred(d));e.push(x);se+=x*x;st+=(d.y-mu)**2;}e.sort((a,b)=>a-b);return 'n='+D.length+' R2='+(1-se/st).toFixed(3)+' erro mediano='+e[Math.floor(.5*e.length)].toFixed(2)+' p90='+e[Math.floor(.9*e.length)].toFixed(2);}
const Y={};for(const y of ['2024','2025','2026'])Y[y]=loadYear(path.join(base,y));
// historico por atleta ate a rodada R (jogos e media proprios, contados pelos arquivos)
function meio(y,R){const h={};for(let r=1;r<=R;r++)for(const id in Y[y][r]){const a=Y[y][r][id];if(a.entrou)(h[id]||(h[id]=[])).push(a.pontos);}const D=[];for(const id in Y[y][R]){const a=Y[y][R][id];const g=h[id]||[];if(!(a.preco>0))continue;D.push({y:a.preco,pos:a.pos,j:g.length,m:g.length?g.reduce((s,x)=>s+x,0)/g.length:0,ult:g.length?g[g.length-1]:0,m3:g.length?g.slice(-3).reduce((s,x)=>s+x,0)/Math.min(3,g.length):0});}return D;}
console.log('=== MEIO DE TEMPORADA: preco apos a rodada 16 em funcao do desempenho ate ali');
const tr=[...meio('2024',16),...meio('2025',16)],te=meio('2026',16);
const fit=(lab,f,sel=()=>true)=>{const a=tr.filter(sel),b=te.filter(sel);const w=ols(a.map(f),a.map(d=>d.y));const pr=d=>f(d).reduce((s,x,i)=>s+x*w[i],0);console.log(lab.padEnd(40),w.map(x=>x.toFixed(3)).join(' ').padEnd(40),'| 2026',sc(b,pr));return w;};
fit('media,1',d=>[d.m,1]);
fit('media,jogos,1',d=>[d.m,d.j,1]);
fit('media,ultimo,jogos,1',d=>[d.m,d.ult,d.j,1]);
fit('media,media3,ultimo,jogos,1',d=>[d.m,d.m3,d.ult,d.j,1]);
fit('media*min(j,5)/5, jogos, 1',d=>[d.m*Math.min(d.j,5)/5,d.j,1]);
console.log('-- so quem jogou 3+ vezes');fit('media,ultimo,1',d=>[d.m,d.ult,1],d=>d.j>=3);fit('media,media3,ultimo,1',d=>[d.m,d.m3,d.ult,1],d=>d.j>=3);
console.log('-- quem nao jogou: preco mediano por posicao');for(const p of ['1','2','3','4','5','6']){const v=[...tr,...te].filter(d=>d.j===0&&d.pos===p).map(d=>d.y).sort((a,b)=>a-b);if(v.length)console.log('  pos',p,'n',v.length,'mediana',v[Math.floor(v.length/2)],'p10',v[Math.floor(.1*v.length)],'p90',v[Math.floor(.9*v.length)]);}
const q=(v,p)=>v[Math.floor(p*(v.length-1))];const pr=te.map(d=>d.y).sort((a,b)=>a-b);console.log('distribuicao de precos 2026 r16: min',pr[0],'p25',q(pr,.25),'mediana',q(pr,.5),'p75',q(pr,.75),'p95',q(pr,.95),'max',pr[pr.length-1]);
console.log('=== INICIO DE TEMPORADA: preco antes da rodada 1 em funcao da temporada anterior');
function inicio(y,yAnt){const fim=Y[yAnt][38];const D=[];for(const id in Y[y][1]){const a=Y[y][1][id];const p0=a.preco-a.vari;const b=fim[id];if(!(p0>0))continue;D.push({y:p0,pos:a.pos,tem:b?1:0,m:b?b.media:0,j:b?b.jogos:0,pf:b?b.preco:0});}return D;}
const itr=inicio('2025','2024'),ite=inicio('2026','2025');
const fit2=(lab,f,sel=()=>true)=>{const a=itr.filter(sel),b=ite.filter(sel);if(a.length<30||b.length<30){console.log(lab,'poucos dados',a.length,b.length);return;}const w=ols(a.map(f),a.map(d=>d.y));const pr=d=>f(d).reduce((s,x,i)=>s+x*w[i],0);console.log(lab.padEnd(40),w.map(x=>x.toFixed(3)).join(' ').padEnd(40),'| 2026',sc(b,pr));};
console.log('atletas na r1 de 2026:',ite.length,'| com historico em 2025:',ite.filter(d=>d.tem).length);
fit2('com historico: media,1',d=>[d.m,1],d=>d.tem&&d.j>=5);
fit2('com historico: media,jogos,1',d=>[d.m,d.j,1],d=>d.tem);
fit2('com historico: preco final,1',d=>[d.pf,1],d=>d.tem);
fit2('com historico: media,preco final,jogos,1',d=>[d.m,d.pf,d.j,1],d=>d.tem);
for(const p of ['1','2','3','4','5','6']){const v=ite.filter(d=>!d.tem&&d.pos===p).map(d=>d.y).sort((a,b)=>a-b);if(v.length)console.log('  sem historico, pos',p,'n',v.length,'mediana',q(v,.5),'p10',q(v,.1),'p90',q(v,.9));}
