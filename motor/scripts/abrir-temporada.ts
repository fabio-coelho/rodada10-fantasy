/**
 * Abre uma temporada do zero, antes da primeira partida: busca no provedor os
 * clubes, os elencos e os técnicos, dá o preço de abertura a cada atleta e
 * deixa o mercado aberto para a primeira rodada ainda não encerrada.
 *
 *   npm run abrir-temporada -- --liga 648 --temporada 12345 --mongo rodada10_fantasy
 *   npm run abrir-temporada -- --liga 501 --temporada 28275 --estado estado/liga-501.json
 *
 * --precos   JSON com o preço final da temporada anterior, por id de atleta do provedor:
 *            { "123": 12.4, ... } ou [{ "id": "123", "preco": 12.4 }, ...].
 *            Quem não estiver nele entra ao preço de estreante da posição.
 * --rodada   rodada de abertura. Padrão: a primeira ainda não encerrada no provedor (com a
 *            temporada em andamento, uma partida adiada pode deixar uma rodada antiga em aberto).
 * --simular  só mostra o que seria aberto, sem gravar.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ArmazenamentoEmArquivo } from '../src/armazenamento/arquivo.ts';
import { ArmazenamentoMongo } from '../src/armazenamento/mongo.ts';
import { buscarCadastroDeAbertura, montarMercadoDeAbertura } from '../src/ingestao/abertura.ts';
import { fonteSportmonks } from '../src/ingestao/fonte-sportmonks.ts';
import { ClienteSportmonks } from '../src/provedores/sportmonks-cliente.ts';
import { Jogo } from '../src/servicos/jogo.ts';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const arquivoEnv = path.join(RAIZ, '.env');
if (existsSync(arquivoEnv)) process.loadEnvFile(arquivoEnv);
const { values: opcoes } = parseArgs({
  options: {
    liga: { type: 'string' },
    temporada: { type: 'string' },
    estado: { type: 'string' },
    mongo: { type: 'string' },
    precos: { type: 'string' },
    rodada: { type: 'string' },
    simular: { type: 'boolean', default: false },
  },
});
if (!opcoes.liga || !opcoes.temporada) throw new Error('Informe --liga e --temporada.');
if (!opcoes.simular && !opcoes.estado === !opcoes.mongo) throw new Error('Informe --estado ou --mongo (um dos dois), ou --simular.');

const precos = new Map<string, number>();
if (opcoes.precos) {
  const lido = JSON.parse(await readFile(path.resolve(RAIZ, opcoes.precos), 'utf8'));
  const pares: Array<[string, number]> = Array.isArray(lido) ? lido.map((a: any) => [String(a.id), Number(a.preco)]) : Object.entries(lido).map(([id, preco]) => [id, Number(preco)]);
  for (const [id, preco] of pares) if (Number.isFinite(preco)) precos.set(id, preco);
}

const cliente = new ClienteSportmonks(process.env.SPORTMONKS_TOKEN ?? '');
const cadastro = await buscarCadastroDeAbertura(cliente, opcoes.temporada, fonteSportmonks(cliente, opcoes.temporada));
if (opcoes.rodada) cadastro.rodada = Number(opcoes.rodada);
const mercado = montarMercadoDeAbertura(cadastro.atletas, precos);

const porPosicao: Record<string, number> = {};
for (const a of mercado) porPosicao[a.posicao] = (porPosicao[a.posicao] ?? 0) + 1;
const comPrecoAnterior = mercado.filter((a) => precos.has(a.id)).length;
console.log(`Rodada de abertura: ${cadastro.rodada}`);
console.log(`Clubes: ${cadastro.clubes.length}. Atletas: ${mercado.length} (${Object.entries(porPosicao).map(([p, n]) => `${p} ${n}`).join(', ')}).`);
console.log(`Com preço da temporada anterior: ${comPrecoAnterior}. Ao preço de estreante: ${mercado.length - comPrecoAnterior}.`);
if (cadastro.clubesSemTecnico.length) console.log(`ATENÇÃO, sem técnico informado: ${cadastro.clubesSemTecnico.join(', ')}.`);

if (!opcoes.simular) {
  const competicao = `liga-${opcoes.liga}:${opcoes.temporada}`;
  const arquivo = opcoes.estado ? await ArmazenamentoEmArquivo.abrir(path.resolve(RAIZ, opcoes.estado)) : null;
  const mongo = opcoes.mongo ? await ArmazenamentoMongo.conectar(process.env.MONGO_URL ?? 'mongodb://localhost:27017', opcoes.mongo) : null;
  const armazenamento = (arquivo ?? mongo)!;
  try {
    if (await armazenamento.mercado(competicao)) throw new Error(`A temporada ${competicao} já está aberta em ${opcoes.estado ?? opcoes.mongo}.`);
    const jogo = new Jogo(armazenamento, competicao);
    await jogo.abrirTemporada(mercado, cadastro.rodada);
    await jogo.registrarClubes(cadastro.clubes);
    await arquivo?.gravar();
    console.log(`${competicao} aberta em ${opcoes.estado ?? `banco ${opcoes.mongo}`}: mercado aberto para a rodada ${cadastro.rodada}.`);
  } finally {
    await mongo?.fechar();
  }
}
