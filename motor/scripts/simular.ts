/**
 * Simulação de uma rodada inteira com dados reais já ingeridos, gravando no
 * MongoDB: preços pelas rodadas anteriores, três times escalados por critérios
 * diferentes, fechamento do mercado, pontuação e fechamento da rodada.
 *
 *   npm run simular -- --liga 8 --rodada 16
 *
 * Usa um banco só de simulação (rodada10_fantasy_simulacao), apagado a cada execução.
 */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { AtletaDoMercado } from '../src/armazenamento/armazenamento.ts';
import { ArmazenamentoMongo } from '../src/armazenamento/mongo.ts';
import { calcularPrecosDeEntrada, lerRodadasIngeridas } from '../src/ingestao/precos.ts';
import type { AtletaCadastrado } from '../src/ingestao/rodada.ts';
import { estrategiasDeTeste, montarTime } from '../src/servicos/escalador-automatico.ts';
import { Jogo } from '../src/servicos/jogo.ts';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const arquivoEnv = path.join(RAIZ, '.env');
if (existsSync(arquivoEnv)) process.loadEnvFile(arquivoEnv);
const { values: opcoes } = parseArgs({
  options: { liga: { type: 'string', default: '8' }, rodada: { type: 'string', default: '16' } },
});
const numeroDaRodada = Number(opcoes.rodada);

const pastaDaLiga = path.join(RAIZ, 'dados', 'ingestao', `liga-${opcoes.liga}`);
const pastaDaTemporada = path.join(pastaDaLiga, (await readdir(pastaDaLiga)).filter((n) => n.startsWith('temporada-')).sort().at(-1)!);
const cadastro: AtletaCadastrado[] = JSON.parse(await readFile(path.join(pastaDaTemporada, 'cadastro.json'), 'utf8'));
const rodadas = await lerRodadasIngeridas(pastaDaTemporada);
const anteriores = rodadas.filter((r) => r.rodada.numero < numeroDaRodada);
const daRodada = rodadas.find((r) => r.rodada.numero === numeroDaRodada);
if (!daRodada || anteriores.length === 0) throw new Error(`Faltam dados ingeridos para simular a rodada ${numeroDaRodada}.`);

const armazenamento = await ArmazenamentoMongo.conectar(
  process.env.MONGO_URL ?? 'mongodb://localhost:27017',
  'rodada10_fantasy_simulacao',
);
try {
  await armazenamento.apagarBanco();
  const jogo = new Jogo(armazenamento, `simulacao:liga-${opcoes.liga}`);

  await jogo.abrirTemporada(calcularPrecosDeEntrada(cadastro, anteriores), numeroDaRodada);
  const mercado = await jogo.atletas();
  const nome = new Map(mercado.map((a) => [a.id, a.nome]));
  console.log(`Mercado aberto para a rodada ${numeroDaRodada}: ${mercado.length} atletas, preços pelas rodadas 1 a ${numeroDaRodada - 1}.`);

  const estrategias = estrategiasDeTeste(mercado);

  const times: { id: string; nome: string }[] = [];
  for (const [nomeDoTime, esquema, nota] of estrategias) {
    const time = await jogo.criarTime('simulacao', nomeDoTime);
    const escalacao = montarTime(mercado, esquema, time.patrimonio, nota);
    await jogo.salvarEscalacao(time.id, escalacao);
    const custo = escalacao.titulares.reduce((soma, id) => soma + mercado.find((a) => a.id === id)!.preco, 0);
    console.log(`  ${nomeDoTime} (${esquema}): custo ${custo.toFixed(2)}, capitão ${nome.get(escalacao.capitaoId)}`);
    times.push({ id: time.id, nome: nomeDoTime });
  }

  const fechamentoDoMercado = await jogo.fecharMercado();
  console.log(`Mercado fechado: ${fechamentoDoMercado.timesEscalados} times congelados.`);

  await jogo.registrarPontuacoes(
    daRodada.atletas.map((a) => ({ id: a.id, pontos: a.pontuacao, entrouEmCampo: a.entrouEmCampo, scouts: a.scouts })),
    daRodada.completa,
  );
  const fechamento = await jogo.fecharRodada();
  console.log(`Rodada ${fechamento.rodada} fechada: ${fechamento.timesPontuados} times pontuados, ${fechamento.atletasComNovoPreco} atletas com novo preço.`);

  console.log('Resultado dos times:');
  for (const time of times) {
    const pontuacao = await jogo.pontuacaoDoTime(time.id, numeroDaRodada);
    const salvo = await jogo.time(time.id);
    const melhor = Object.entries(pontuacao.pontosPorAtleta).sort((a, b) => b[1] - a[1])[0];
    console.log(`  ${time.nome.padEnd(16)} ${pontuacao.total.toFixed(2).padStart(7)} pontos | patrimônio ${salvo.patrimonio.toFixed(2)} | melhor: ${nome.get(melhor[0])} ${melhor[1]}`);
  }

  const depois = (await jogo.atletas()).filter((a) => a.variacao !== 0).sort((a, b) => b.variacao - a.variacao);
  const linha = (a: AtletaDoMercado) => `${a.nome} ${a.variacao > 0 ? '+' : ''}${a.variacao.toFixed(2)} (${a.preco.toFixed(2)})`;
  console.log(`Maiores valorizações: ${depois.slice(0, 4).map(linha).join(' | ')}`);
  console.log(`Maiores desvalorizações: ${depois.slice(-4).reverse().map(linha).join(' | ')}`);
  const novo = await jogo.mercado();
  console.log(`Mercado ${novo.status} para a rodada ${novo.rodada}.`);
} finally {
  await armazenamento.fechar();
}
