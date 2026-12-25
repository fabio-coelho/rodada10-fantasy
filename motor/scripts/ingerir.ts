/**
 * Ingestão de uma rodada: busca as partidas na Sportmonks, pontua pelas regras
 * do jogo e grava o resultado em dados/ingestao.
 *
 *   npm run ingerir -- --liga 8 --rodada atual
 *   npm run ingerir -- --liga 8 --rodada 16
 *   npm run ingerir -- --liga 8 --rodada ultima --cadastro
 *
 * --rodada   número da rodada, "atual" ou "ultima" (a última encerrada). Padrão: atual.
 * --cadastro busca de novo os elencos, mesmo que já exista cadastro salvo.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buscarCadastro, buscarPartidasDaRodada, pontuarPartidas, type AtletaCadastrado } from '../src/ingestao/rodada.ts';
import { ClienteSportmonks } from '../src/provedores/sportmonks-cliente.ts';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const arquivoEnv = path.join(RAIZ, '.env');
if (existsSync(arquivoEnv)) process.loadEnvFile(arquivoEnv);

const { values: opcoes } = parseArgs({
  options: {
    liga: { type: 'string', default: '8' },
    rodada: { type: 'string', default: 'atual' },
    cadastro: { type: 'boolean', default: false },
  },
});

const gravar = async (arquivo: string, conteudo: unknown) => {
  await mkdir(path.dirname(arquivo), { recursive: true });
  await writeFile(arquivo, JSON.stringify(conteudo, null, 1));
};

const cliente = new ClienteSportmonks(process.env.SPORTMONKS_TOKEN ?? '');

const liga = await cliente.item(`leagues/${opcoes.liga}`, { include: 'currentSeason' });
const temporada = liga.currentseason ?? liga.currentSeason;
if (!temporada) throw new Error(`A liga ${opcoes.liga} não tem temporada em andamento.`);

const rodadas: any[] = (await cliente.lista(`rounds/seasons/${temporada.id}`)).sort((a, b) =>
  String(a.starting_at).localeCompare(String(b.starting_at)),
);
const rodada =
  opcoes.rodada === 'atual'
    ? rodadas.find((r) => r.is_current) ?? rodadas.find((r) => !r.finished)
    : opcoes.rodada === 'ultima'
      ? rodadas.filter((r) => r.finished).at(-1)
      : rodadas.find((r) => String(r.name) === opcoes.rodada);
if (!rodada) throw new Error(`Rodada "${opcoes.rodada}" não encontrada na temporada ${temporada.name}.`);

const pastaDaTemporada = path.join(RAIZ, 'dados', 'ingestao', `liga-${liga.id}`, `temporada-${temporada.id}`);
const pastaDaRodada = path.join(pastaDaTemporada, `rodada-${String(rodada.name).padStart(2, '0')}`);
console.log(`${liga.name} ${temporada.name}, rodada ${rodada.name} (${rodada.starting_at} a ${rodada.ending_at})`);

const partidas = await buscarPartidasDaRodada(cliente, rodada.id);
await gravar(path.join(pastaDaRodada, 'bruto.json'), { buscadoEm: new Date().toISOString(), partidas });

const arquivoDoCadastro = path.join(pastaDaTemporada, 'cadastro.json');
let cadastro: AtletaCadastrado[];
if (existsSync(arquivoDoCadastro) && !opcoes.cadastro) {
  cadastro = JSON.parse(await readFile(arquivoDoCadastro, 'utf8'));
} else {
  const clubes = [...new Set(partidas.flatMap((p) => (p.participants ?? []).map((c: any) => c.id)))];
  cadastro = await buscarCadastro(cliente, temporada.id, clubes);
  await gravar(arquivoDoCadastro, cadastro);
  console.log(`Cadastro: ${cadastro.length} atletas de ${clubes.length} clubes.`);
}

const pontuada = pontuarPartidas(partidas, cadastro);
await gravar(path.join(pastaDaRodada, 'pontuados.json'), {
  liga: { id: liga.id, nome: liga.name },
  temporada: { id: temporada.id, nome: temporada.name },
  rodada: { id: rodada.id, numero: Number(rodada.name), inicio: rodada.starting_at, fim: rodada.ending_at },
  pontuadoEm: new Date().toISOString(),
  ...pontuada,
});

const encerradas = pontuada.partidas.filter((p) => p.encerrada).length;
const emCampo = pontuada.atletas.filter((a) => a.entrouEmCampo && a.posicao !== 'tec');
console.log(`Partidas: ${pontuada.partidas.length}, encerradas: ${encerradas}. Rodada ${pontuada.completa ? 'completa' : 'em aberto'}.`);
console.log(`Atletas pontuados: ${pontuada.atletas.length}, dos quais ${emCampo.length} jogadores entraram em campo.`);
for (const atleta of [...pontuada.atletas].sort((a, b) => b.pontuacao - a.pontuacao).slice(0, 10)) {
  console.log(`  ${atleta.pontuacao.toFixed(2).padStart(6)}  ${atleta.posicao}  ${atleta.apelido}`);
}
console.log(`Gravado em ${path.relative(RAIZ, pastaDaRodada)}`);
console.log(`Chamadas restantes na hora: ${[...cliente.limites].map(([tipo, n]) => `${tipo} ${n}`).join(', ')}`);
