const {loadYear}=require('./lib.cjs');const fs=require('fs'),path=require('path');const base=process.argv[2],out=process.argv[3];
function rows(y){const Y=loadYear(path.join(base,y));const R=[];const hist={};for(let r=1;r<=38;r++){for(const id in Y[r]){const a=Y[r][id],b=r>1?Y[r-1][id]:null;const h=hist[id]||(hist[id]=[]);if(b&&a.entrou&&Math.abs(a.preco-a.vari-b.preco)<=0.011&&[a.pontos,a.vari,b.preco].every(Number.isFinite)){const n=h.length;R.push({y,r,pontos:a.pontos,vari:a.vari,p0:b.preco,j0:n,l1:n>0?h[n-1]:0});}if(a.entrou)h.push(a.pontos);}}return R;}
function ols(X,y){const n=X.length,k=X[0].length;const A=Array.from({length:k},()=>Array(k+1).fill(0));for(let i=0;i<n;i++)for(let a=0;a<k;a++){A[a][k]+=X[i][a]*y[i];for(let b=0;b<k;b++)A[a][b]+=X[i][a]*X[i][b];}for(let c=0;c<k;c++){let p=c;for(let r=c+1;r<k;r++)if(Math.abs(A[r][c])>Math.abs(A[p][c]))p=r;[A[c],A[p]]=[A[p],A[c]];for(let r=0;r<k;r++)if(r!==c){const f=A[r][c]/A[c][c];for(let j=c;j<=k;j++)A[r][j]-=f*A[c][j];}}return A.map((r,i)=>r[k]/r[i]);}
function sc(D,pred){let se=0,st=0;const e=[];const mu=D.reduce((s,d)=>s+d.vari,0)/D.length;for(const d of D){const x=Math.abs(d.vari-pred(d));e.push(x);se+=x*x;st+=(d.vari-mu)**2;}e.sort((a,b)=>a-b);const q=p=>e[Math.floor(p*e.length)].toFixed(2);return {n:D.length,R2:+(1-se/st).toFixed(3),mediana:+q(.5),p90:+q(.9),p99:+q(.99)};}
const all={'2024':rows('2024'),'2025':rows('2025'),'2026':rows('2026')};
const CAP=25;const bucket=d=>Math.min(d.j0,CAP);
function table(D){const T={};for(let j=0;j<=CAP;j++){const a=D.filter(d=>bucket(d)==j);const w=j==0?[...ols(a.map(d=>[d.pontos,d.p0]),a.map(d=>d.vari))]:ols(a.map(d=>[d.pontos,d.l1,d.p0]),a.map(d=>d.vari));T[j]=j==0?{a:w[0],b:0,c:-w[1],n:a.length}:{a:w[0],b:-w[1],c:-w[2],n:a.length};}return T;}
const pred=T=>d=>{const t=T[bucket(d)];return t.a*d.pontos-t.b*d.l1-t.c*d.p0;};
// validacao fora da amostra: treina em 2 anos, testa no terceiro
for(const y of ['2024','2025','2026']){const tr=Object.keys(all).filter(k=>k!==y).flatMap(k=>all[k]);console.log('teste em',y,JSON.stringify(sc(all[y],pred(table(tr)))));}
const T=table(Object.values(all).flat());
console.log('jogos_ant |   a (pontos) | b (jogo anterior) | c (preco) | minimo p/ valorizar');
for(const j of [0,1,2,3,4,5,6,8,10,15,20,25]){const t=T[j];console.log(String(j==CAP?j+'+':j).padStart(8),'|',t.a.toFixed(4).padStart(11),'|',t.b.toFixed(4).padStart(16),'|',t.c.toFixed(4).padStart(8),'|',(t.b/t.a).toFixed(2)+' x anterior + '+(t.c/t.a).toFixed(2)+' x preco',' n='+t.n);}
fs.writeFileSync(path.join(out,'coeficientes_valorizacao.json'),JSON.stringify({descricao:'variacao = a*pontos - b*pontos_jogo_anterior - c*preco_antes; indice = jogos disputados antes da rodada (25 = 25 ou mais)',ajuste:'temporadas 2024-2026, atletas que entraram em campo',coeficientes:Object.fromEntries(Object.entries(T).map(([j,t])=>[j,{a:+t.a.toFixed(4),b:+t.b.toFixed(4),c:+t.c.toFixed(4),n:t.n}]))},null,1));
// exemplos
const ex=(j,pts,l1,p)=>{const t=T[j];return (t.a*pts-t.b*l1-t.c*p).toFixed(2);};
console.log('exemplos: estreante de 5 moedas faz 8 pts ->',ex(0,8,0,5),'| veterano(20 jogos) de 15 moedas, anterior 5, faz 12 ->',ex(20,12,5,15),'| mesmo faz 2 ->',ex(20,2,5,15));
