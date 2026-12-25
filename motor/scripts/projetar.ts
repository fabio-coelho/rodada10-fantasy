/**
 * Projeção de pontos por atleta, com teste nas rodadas já ingeridas.
 *
 *   npm run projetar -- --liga 8              só o teste retroativo
 *   npm run projetar -- --liga 8 --rodada 17  teste e projeção da rodada 17
 *
 * O teste projeta cada rodada usando só as anteriores e compara com o que
 * aconteceu. A projeção da rodada pedida usa os onze previstos pelo provedor e
 * fica gravada em dados/ingestao/.../rodada-NN/projecao.json para conferir depois.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fonteSportmonks } from '../src/ingestao/fonte-sportmonks.ts';
import { lerRodadasIngeridas } from '../src/ingestao/precos.ts';
import type { AtletaCadastrado } from '../src/ingestao/rodada.ts';
import { ClienteSportmonks } from '../src/provedores/sportmonks-cliente.ts';
import { ESQUEMAS } from '../src/regras/escalacao.ts';
import type { Posicao } from '../src/regras/tipos.ts';
import {
  ajustarPesos,
  NOMES_DOS_SINAIS,
  pontosOfensivos,
  prepararSinais,
  projetar,
  zonasDasPartidas,
  type Alvo,
  type Atuacao,
  type Zona,
} from '../src/servicos/projecao.ts';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const arquivoEnv = path.join(RAIZ, '.env');
if (existsSync(arquivoEnv)) process.loadEnvFile(arquivoEnv);
const { values: opcoes } = parseArgs({
  options: { liga: { type: 'string', default: '8' }, rodada: { type: 'string' }, janela: { type: 'string' } },
});

const pastaDaLiga = path.join(RAIZ, 'dados', 'ingestao', `liga-${opcoes.liga}`);
const nomeDaTemporada = (await readdir(pastaDaLiga)).filter((n) => n.startsWith('temporada-')).sort().at(-1)!;
const pastaDaTemporada = path.join(pastaDaLiga, nomeDaTemporada);
const pastaDaRodada = (n: number) => path.join(pastaDaTemporada, `rodada-${String(n).padStart(2, '0')}`);
const cadastro: AtletaCadastrado[] = JSON.parse(await readFile(path.join(pastaDaTemporada, 'cadastro.json'), 'utf8'));
const nomeDoAtleta = new Map(cadastro.map((a) => [a.id, a.nome]));
const nomeDoClube = new Map<string, string>();

// Histórico: uma atuação por atleta que entrou em campo, com a zona de quem foi titular.
const historico: Atuacao[] = [];
const rodadas = await lerRodadasIngeridas(pastaDaTemporada);
for (const rodada of rodadas) {
  const numero = rodada.rodada.numero;
  const brutas = JSON.parse(await readFile(path.join(pastaDaRodada(numero), 'bruto.json'), 'utf8')).partidas;
  for (const p of brutas) for (const t of p.participants ?? []) nomeDoClube.set(String(t.id), t.name);
  const zonas = zonasDasPartidas(brutas);
  const partidaDoClube = new Map<string, { id: string; adversarioId: string; emCasa: boolean }>();
  for (const p of rodada.partidas) {
    if (p.semEfeito || (p as any).valida === false) continue;
    partidaDoClube.set(p.mandanteId, { id: p.id, adversarioId: p.visitanteId, emCasa: true });
    partidaDoClube.set(p.visitanteId, { id: p.id, adversarioId: p.mandanteId, emCasa: false });
  }
  for (const a of rodada.atletas) {
    const partida = partidaDoClube.get(a.clubeId);
    if (!partida || !a.entrouEmCampo) continue;
    nomeDoAtleta.set(a.id, (a as any).apelido ?? nomeDoAtleta.get(a.id) ?? a.id);
    const zona = zonas.get(a.id);
    historico.push({
      rodada: numero,
      partidaId: partida.id,
      atletaId: a.id,
      clubeId: a.clubeId,
      adversarioId: partida.adversarioId,
      emCasa: partida.emCasa,
      posicao: a.posicao,
      pontos: a.pontuacao,
      ofensivo: pontosOfensivos(a.scouts as Record<string, number>),
      zona: zona?.clubeId === a.clubeId ? zona.zona : undefined,
    });
  }
}
const ultima = rodadas.at(-1)!.rodada.numero;
console.log(`Histórico: ${rodadas.length} rodadas (até a ${ultima}), ${historico.length} atuações.`);

/** Com --janela N, só as N rodadas anteriores entram nas contas: o momento dos times. */
const janela = opcoes.janela ? Number(opcoes.janela) : 0;
const recorte = (rodadaAlvo: number) => (janela ? historico.filter((h) => h.rodada >= rodadaAlvo - janela) : historico);
if (janela) console.log(`Usando só as ${janela} rodadas anteriores a cada projeção.`);

// ---------- Teste retroativo ----------
const PRIMEIRA_COM_SINAIS = 6; // antes disso há pouco histórico para medir adversário e zona
const PRIMEIRA_TESTADA = 9;
/** O modelo usado na projeção: as zonas medidas pelos jogadores escalados, não pelo clube. */
const COM_ESCALADOS = [true, true, true, true, false, false, true, true];
const MODELOS: [string, boolean[] | null][] = [
  ['Média simples', null],
  ['Fase', [true, true, false, false, false, false, false, false]],
  ['Fase + adversário + mando', [true, true, true, true, false, false, false, false]],
  ['Com zonas por clube', [true, true, true, true, true, true, false, false]],
  ['Com zonas pelos escalados', COM_ESCALADOS],
];

interface Linha { rodada: number; atuacao: Atuacao; vetor: number[]; mediaSimples: number; pontos: number }
const linhas: Linha[] = [];
for (let n = PRIMEIRA_COM_SINAIS; n <= ultima; n++) {
  // Só titulares de linha e goleiros: é o que a previsão dos onze nos dá antes do jogo.
  const titulares = historico.filter((h) => h.rodada === n && h.zona);
  const sinais = prepararSinais(recorte(n), n, titulares.map((t) => ({ ...t, zona: t.zona! })));
  for (const a of titulares) {
    const s = sinais(a);
    linhas.push({ rodada: n, atuacao: a, vetor: s.vetor, mediaSimples: s.mediaSimples, pontos: a.pontos });
  }
}

const VAGAS = ESQUEMAS['4-3-3'] as Record<string, number>;
const resultados = MODELOS.map(([nome]) => ({ nome, erro: 0, n: 0, sxy: 0, sx: 0, sy: 0, sxx: 0, syy: 0, time: 0, top: 0, rodadas: 0 }));
let timePerfeito = 0;
for (let n = PRIMEIRA_TESTADA; n <= ultima; n++) {
  const treino = linhas.filter((l) => l.rodada < n);
  const teste = linhas.filter((l) => l.rodada === n);
  const melhorTime = (nota: (l: Linha) => number) =>
    Object.entries(VAGAS).reduce((soma, [posicao, vagas]) => {
      if (posicao === 'tec') return soma;
      const daPosicao = teste.filter((l) => l.atuacao.posicao === posicao).sort((a, b) => nota(b) - nota(a));
      return soma + daPosicao.slice(0, vagas).reduce((s, l) => s + l.pontos, 0);
    }, 0);
  timePerfeito += melhorTime((l) => l.pontos);
  MODELOS.forEach(([, usar], i) => {
    const pesos = usar ? ajustarPesos(treino, usar) : null;
    const nota = (l: Linha) => (pesos ? projetar(pesos, l.vetor) : l.mediaSimples);
    const r = resultados[i];
    for (const l of teste) {
      const x = nota(l);
      r.erro += Math.abs(x - l.pontos);
      r.n++;
      r.sx += x; r.sy += l.pontos; r.sxy += x * l.pontos; r.sxx += x * x; r.syy += l.pontos * l.pontos;
    }
    r.time += melhorTime(nota);
    // Dos 20 mais bem projetados, quantos pontos fizeram em média.
    r.top += [...teste].sort((a, b) => nota(b) - nota(a)).slice(0, 20).reduce((s, l) => s + l.pontos, 0) / 20;
    r.rodadas++;
  });
}
console.log(`\nTeste nas rodadas ${PRIMEIRA_TESTADA} a ${ultima} (cada uma projetada só com as anteriores; titulares reais):`);
console.log('modelo'.padEnd(28), 'erro médio', ' correlação', ' time 4-3-3', ' top 20 (média)');
for (const r of resultados) {
  const correlacao = (r.n * r.sxy - r.sx * r.sy) / Math.sqrt((r.n * r.sxx - r.sx ** 2) * (r.n * r.syy - r.sy ** 2));
  console.log(
    r.nome.padEnd(28),
    (r.erro / r.n).toFixed(3).padStart(10),
    correlacao.toFixed(3).padStart(11),
    (r.time / r.rodadas).toFixed(1).padStart(11),
    (r.top / r.rodadas).toFixed(2).padStart(15),
  );
}
console.log(`Média de pontos dos titulares: ${(resultados[0].sy / resultados[0].n).toFixed(2)}. Time 4-3-3 perfeito (sabendo o resultado): ${(timePerfeito / resultados[0].rodadas).toFixed(1)}.`);

const pesosFinais = ajustarPesos(linhas, COM_ESCALADOS);
console.log('\nPesos com todas as rodadas:', NOMES_DOS_SINAIS.map((nome, i) => `${nome} ${pesosFinais[i].toFixed(2)}`).filter((_, i) => COM_ESCALADOS[i]).join(' | '));

// ---------- Projeção da rodada pedida ----------
if (opcoes.rodada) {
  const numero = Number(opcoes.rodada);
  const cliente = new ClienteSportmonks(process.env.SPORTMONKS_TOKEN ?? '');
  const temporadaId = nomeDaTemporada.replace('temporada-', '');
  const partidas = await fonteSportmonks(cliente, temporadaId).partidasDaRodada(numero);
  const zonas = zonasDasPartidas(partidas);
  const posicaoDoCadastro = new Map(cadastro.map((a) => [a.id, a.posicao]));
  const ultimaPosicao = new Map(historico.map((h) => [h.atletaId, h.posicao]));
  const posicaoDe = (id: string): Posicao | undefined => ultimaPosicao.get(id) ?? posicaoDoCadastro.get(id);
  const escalados = [...zonas].flatMap(([atletaId, z]) => {
    const posicao = posicaoDe(atletaId);
    return posicao ? [{ atletaId, clubeId: z.clubeId, posicao, zona: z.zona }] : [];
  });
  const sinais = prepararSinais(recorte(numero), numero, escalados);
  const projecoes: any[] = [];
  for (const p of partidas) {
    const casa = (p.participants ?? []).find((t: any) => t.meta?.location === 'home');
    const fora = (p.participants ?? []).find((t: any) => t.meta?.location === 'away');
    if (!casa || !fora) continue;
    nomeDoClube.set(String(casa.id), casa.name);
    nomeDoClube.set(String(fora.id), fora.name);
    for (const l of (p.lineups ?? []).filter((x: any) => x.type_id === 11)) {
      const id = String(l.player_id);
      const zona = zonas.get(id);
      const posicao = posicaoDe(id);
      if (!zona || !posicao) continue;
      const emCasa = zona.clubeId === String(casa.id);
      const alvo: Alvo = { atletaId: id, clubeId: zona.clubeId, adversarioId: String(emCasa ? fora.id : casa.id), emCasa, posicao, zona: zona.zona };
      const s = sinais(alvo);
      projecoes.push({
        atletaId: id,
        nome: nomeDoAtleta.get(id) ?? l.player_name,
        clube: nomeDoClube.get(alvo.clubeId),
        adversario: nomeDoClube.get(alvo.adversarioId),
        emCasa,
        posicao,
        zona: zona.zona as Zona,
        projecao: Number(projetar(pesosFinais, s.vetor).toFixed(2)),
        mediaSimples: Number(s.mediaSimples.toFixed(2)),
        sinais: Object.fromEntries(NOMES_DOS_SINAIS.map((nome, i) => [nome, Number(s.vetor[i].toFixed(2))])),
      });
    }
  }
  if (projecoes.length === 0) throw new Error(`O provedor ainda não tem os onze previstos da rodada ${numero}.`);
  projecoes.sort((a, b) => b.projecao - a.projecao);
  const arquivo = path.join(pastaDaRodada(numero), janela ? `projecao-janela-${janela}.json` : 'projecao.json');
  await mkdir(path.dirname(arquivo), { recursive: true });
  await writeFile(arquivo, JSON.stringify({ rodada: numero, geradaEm: new Date().toISOString(), pesos: pesosFinais, projecoes }, null, 1));

  console.log(`\nProjeção da rodada ${numero}: ${projecoes.length} titulares previstos. Gravada em ${path.relative(RAIZ, arquivo)}`);
  const ROTULO: Record<string, string> = { gol: 'Goleiros', lat: 'Laterais', zag: 'Zagueiros', mei: 'Meias', ata: 'Atacantes' };
  const LADO: Record<Zona, string> = { dir: 'direita', cen: 'centro', esq: 'esquerda' };
  for (const [posicao, rotulo] of Object.entries(ROTULO)) {
    console.log(`\n${rotulo}`);
    for (const a of projecoes.filter((x) => x.posicao === posicao).slice(0, 5)) {
      const zona = a.sinais['zona dos escalados (ataque)'] || a.sinais['zona dos escalados (defesa)'];
      console.log(
        `  ${a.projecao.toFixed(2).padStart(5)}  ${String(a.nome).padEnd(24)} ${String(a.clube).padEnd(22)} ${a.emCasa ? 'x' : '@'} ${String(a.adversario).padEnd(22)}` +
          ` média ${a.mediaSimples.toFixed(2).padStart(5)} | adv ${a.sinais['adversário'].toFixed(2).padStart(5)} | ${LADO[a.zona as Zona]} ${zona.toFixed(2).padStart(5)}`,
      );
    }
  }
}
