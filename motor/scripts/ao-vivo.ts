/**
 * Acompanhamento ao vivo de uma rodada: consulta as partidas em andamento a
 * cada intervalo, pontua, grava as parciais e registra cada mudança de scout
 * com a hora em que foi observada.
 *
 *   npm run ao-vivo -- --liga 8 --rodada atual
 *   npm run ao-vivo -- --liga 8 --rodada 17 --intervalo 60
 *   npm run ao-vivo -- --liga 8 --rodada atual --uma-vez
 *
 * --intervalo  segundos entre consultas com jogo em andamento. Padrão: 60.
 * --pos-jogo   minutos em que a partida segue sendo consultada depois de
 *              encerrada, para captar correções de scout. Padrão: 45.
 * --uma-vez    faz uma consulta só e termina.
 *
 * Pode ser interrompido e retomado: o estado fica em parciais.json.
 * Arquivos, em dados/ingestao/liga-X/temporada-Y/rodada-NN:
 *   parciais.json    última leitura pontuada
 *   ao-vivo.ndjson   uma linha por mudança de scout ou gol observado
 *   bruto.json       última resposta bruta de cada partida
 */
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { INCLUDES_AO_VIVO, golsDaPartida, mediana, minutoCorrente, mudancasDeScout } from '../src/ingestao/ao-vivo.ts';
import {
  INCLUDES_DA_PARTIDA,
  buscarCadastro,
  pontuarPartidas,
  type AtletaCadastrado,
  type AtletaPontuado,
} from '../src/ingestao/rodada.ts';
import { ClienteSportmonks } from '../src/provedores/sportmonks-cliente.ts';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const arquivoEnv = path.join(RAIZ, '.env');
if (existsSync(arquivoEnv)) process.loadEnvFile(arquivoEnv);

const { values: opcoes } = parseArgs({
  options: {
    liga: { type: 'string', default: '8' },
    rodada: { type: 'string', default: 'atual' },
    intervalo: { type: 'string', default: '60' },
    'pos-jogo': { type: 'string', default: '45' },
    'uma-vez': { type: 'boolean', default: false },
  },
});
const INTERVALO_MS = Math.max(20, Number(opcoes.intervalo)) * 1000;
const POS_JOGO_MS = Number(opcoes['pos-jogo']) * 60_000;
const ANTECEDENCIA_MS = 10 * 60_000;
const ESPERA_MAXIMA_MS = 15 * 60_000;
const ENCERRADOS = new Set(['FT', 'AET', 'FT_PEN']);
/** Partidas que não vão acontecer nesta janela: não seguram o fim do acompanhamento. */
const FORA_DA_RODADA = new Set(['POSTP', 'POSTPONED', 'CANC', 'CANCELLED', 'ABAN', 'ABANDONED', 'WO', 'AWARDED', 'DELETED']);

const hora = (ms = Date.now()) => new Date(ms).toLocaleTimeString('pt-BR', { hour12: false });
const gravar = async (arquivo: string, conteudo: unknown) => {
  await mkdir(path.dirname(arquivo), { recursive: true });
  await writeFile(`${arquivo}.tmp`, JSON.stringify(conteudo, null, 1));
  await rename(`${arquivo}.tmp`, arquivo);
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
    : rodadas.find((r) => String(r.name) === opcoes.rodada);
if (!rodada) throw new Error(`Rodada "${opcoes.rodada}" não encontrada na temporada ${temporada.name}.`);

const pastaDaTemporada = path.join(RAIZ, 'dados', 'ingestao', `liga-${liga.id}`, `temporada-${temporada.id}`);
const pastaDaRodada = path.join(pastaDaTemporada, `rodada-${String(rodada.name).padStart(2, '0')}`);
const arquivoDeParciais = path.join(pastaDaRodada, 'parciais.json');
const arquivoDeRegistro = path.join(pastaDaRodada, 'ao-vivo.ndjson');
const arquivoBruto = path.join(pastaDaRodada, 'bruto.json');
await mkdir(pastaDaRodada, { recursive: true });

/** Agenda da rodada: uma chamada leve, sem escalações. */
async function buscarAgenda(): Promise<Map<string, { id: string; nome: string; inicioMs: number }>> {
  const dados = await cliente.item(`rounds/${rodada.id}`, { include: 'fixtures' });
  return new Map(
    (dados.fixtures ?? []).map((p: any) => [
      String(p.id),
      { id: String(p.id), nome: String(p.name ?? ''), inicioMs: Number(p.starting_at_timestamp) * 1000 },
    ]),
  );
}

let agenda = await buscarAgenda();
let agendaBuscadaEm = Date.now();
if (agenda.size === 0) throw new Error(`A rodada ${rodada.name} não tem partidas.`);

// Estado, retomado do disco quando existe.
const brutas = new Map<string, any>();
const encerradaEm = new Map<string, number>();
const golsVistos = new Set<string>();
const atrasosDeGol: number[] = [];
let anteriores = new Map<string, AtletaPontuado>();
if (existsSync(arquivoDeParciais)) {
  const salvo = JSON.parse(await readFile(arquivoDeParciais, 'utf8'));
  anteriores = new Map((salvo.atletas ?? []).map((a: AtletaPontuado) => [a.id, a]));
  for (const id of salvo.estado?.golsVistos ?? []) golsVistos.add(id);
  for (const [id, quando] of Object.entries<number>(salvo.estado?.encerradaEm ?? {})) encerradaEm.set(id, quando);
  atrasosDeGol.push(...(salvo.estado?.atrasosDeGol ?? []));
  if (existsSync(arquivoBruto)) {
    for (const partida of JSON.parse(await readFile(arquivoBruto, 'utf8')).partidas ?? []) brutas.set(String(partida.id), partida);
  }
  console.log(`Retomando: ${anteriores.size} atletas e ${brutas.size} partidas já lidos.`);
}

// Cadastro de atletas, para separar lateral de zagueiro também no banco.
const arquivoDoCadastro = path.join(pastaDaTemporada, 'cadastro.json');
let cadastro: AtletaCadastrado[] = [];
if (existsSync(arquivoDoCadastro)) {
  cadastro = JSON.parse(await readFile(arquivoDoCadastro, 'utf8'));
} else {
  const amostra = await cliente.lista(`fixtures/multi/${[...agenda.keys()].join(',')}`, { include: 'participants' });
  const clubes = [...new Set(amostra.flatMap((p) => (p.participants ?? []).map((c: any) => c.id)))];
  cadastro = await buscarCadastro(cliente, temporada.id, clubes);
  await gravar(arquivoDoCadastro, cadastro);
}

console.log(`${liga.name} ${temporada.name}, rodada ${rodada.name}: ${agenda.size} partidas, consulta a cada ${INTERVALO_MS / 1000}s.`);
for (const partida of [...agenda.values()].sort((a, b) => a.inicioMs - b.inicioMs)) {
  console.log(`  ${new Date(partida.inicioMs).toLocaleString('pt-BR')}  ${partida.nome}`);
}

const estadoDe = (id: string) => String(brutas.get(id)?.state?.short_name ?? '');

/** Partidas que precisam de consulta agora. */
function partidasAtivas(agora: number): string[] {
  return [...agenda.values()]
    .filter((partida) => {
      const fim = encerradaEm.get(partida.id);
      if (fim !== undefined) return agora - fim < POS_JOGO_MS;
      if (FORA_DA_RODADA.has(estadoDe(partida.id))) return false;
      return partida.inicioMs - agora <= ANTECEDENCIA_MS;
    })
    .map((partida) => partida.id);
}

function rodadaTerminou(agora: number): boolean {
  return [...agenda.values()].every((partida) => {
    const fim = encerradaEm.get(partida.id);
    return fim !== undefined ? agora - fim >= POS_JOGO_MS : FORA_DA_RODADA.has(estadoDe(partida.id));
  });
}

async function consultar(ids: string[]): Promise<void> {
  const observadoEm = Date.now();
  const respostas = await cliente.lista(`fixtures/multi/${ids.join(',')}`, {
    include: `${INCLUDES_DA_PARTIDA};${INCLUDES_AO_VIVO}`,
  });
  const linhas: object[] = [];

  for (const partida of respostas) {
    const id = String(partida.id);
    brutas.set(id, partida);
    if (ENCERRADOS.has(estadoDe(id)) && !encerradaEm.has(id)) {
      encerradaEm.set(id, observadoEm);
      linhas.push({ tipo: 'partida_encerrada', observadoEm: new Date(observadoEm).toISOString(), partidaId: id, partida: partida.name });
    }
    for (const gol of golsDaPartida(partida)) {
      if (golsVistos.has(gol.eventoId)) continue;
      golsVistos.add(gol.eventoId);
      const atrasoSeg = gol.ocorridoEm === null ? null : Math.round((observadoEm - gol.ocorridoEm) / 1000);
      // Só conta para a medida o gol visto com a partida em andamento.
      if (atrasoSeg !== null && !encerradaEm.has(id) && atrasoSeg >= 0 && atrasoSeg < 1800) atrasosDeGol.push(atrasoSeg);
      linhas.push({ tipo: 'gol', observadoEm: new Date(observadoEm).toISOString(), ...gol, atrasoEstimadoSeg: atrasoSeg });
    }
  }

  const pontuada = pontuarPartidas([...brutas.values()], cadastro);
  const minutos = new Map(respostas.map((p) => [String(p.id), minutoCorrente(p)]));
  const partidaDoClube = new Map<string, string>();
  for (const partida of pontuada.partidas) {
    partidaDoClube.set(partida.mandanteId, partida.id);
    partidaDoClube.set(partida.visitanteId, partida.id);
  }
  const mudancas = mudancasDeScout(anteriores, pontuada.atletas);
  for (const mudanca of mudancas) {
    const partidaId = partidaDoClube.get(mudanca.clubeId) ?? '';
    linhas.push({
      tipo: 'scout',
      observadoEm: new Date(observadoEm).toISOString(),
      partidaId,
      minuto: minutos.get(partidaId) ?? null,
      aposEncerrada: encerradaEm.has(partidaId) && encerradaEm.get(partidaId) !== observadoEm,
      ...mudanca,
    });
  }
  anteriores = new Map(pontuada.atletas.map((atleta) => [atleta.id, atleta]));

  if (linhas.length > 0) await appendFile(arquivoDeRegistro, linhas.map((linha) => JSON.stringify(linha)).join('\n') + '\n');
  await gravar(arquivoBruto, { buscadoEm: new Date(observadoEm).toISOString(), partidas: [...brutas.values()] });
  await gravar(arquivoDeParciais, {
    liga: { id: liga.id, nome: liga.name },
    rodada: { id: rodada.id, numero: Number(rodada.name) },
    atualizadoEm: new Date(observadoEm).toISOString(),
    ...pontuada,
    estado: { golsVistos: [...golsVistos], encerradaEm: Object.fromEntries(encerradaEm), atrasosDeGol },
  });

  const placares = respostas
    .map((p) => {
      const feita = pontuada.partidas.find((x) => x.id === String(p.id));
      const minuto = minutos.get(String(p.id));
      return `${p.name} ${feita?.golsMandante ?? '-'}x${feita?.golsVisitante ?? '-'} ${minuto !== null && minuto !== undefined ? `${minuto}'` : estadoDe(String(p.id))}`;
    })
    .join(' | ');
  const correcoes = mudancas.filter((m) => m.correcao).length;
  console.log(`${hora(observadoEm)}  ${mudancas.length} mudanças de scout${correcoes ? ` (${correcoes} correções)` : ''}  ${placares}`);
}

function resumo(): void {
  const med = mediana(atrasosDeGol);
  console.log(
    med === null
      ? 'Nenhum gol observado ao vivo até aqui.'
      : `Atraso estimado dos gols: mediana ${med}s, maior ${Math.max(...atrasosDeGol)}s, em ${atrasosDeGol.length} gols.`,
  );
  const restantes = [...cliente.limites].map(([tipo, n]) => `${tipo} ${n}`).join(', ');
  if (restantes) console.log(`Chamadas restantes na hora: ${restantes}`);
}

for (;;) {
  const agora = Date.now();
  if (agora - agendaBuscadaEm > 60 * 60_000) {
    // Horários mudam e partidas são adiadas: a agenda é relida a cada hora.
    try { agenda = await buscarAgenda(); agendaBuscadaEm = agora; } catch (erro) { console.error(`${hora()}  agenda: ${(erro as Error).message}`); }
  }

  const ativas = partidasAtivas(agora);
  if (ativas.length > 0) {
    try {
      await consultar(ativas);
    } catch (erro) {
      // Falha de rede ou limite de chamadas: registra e tenta de novo no próximo ciclo.
      console.error(`${hora()}  falha na consulta: ${(erro as Error).message}`);
    }
  }
  if (opcoes['uma-vez']) {
    if (ativas.length === 0) console.log(`${hora()}  Nenhuma partida em andamento ou prestes a começar.`);
    break;
  }
  if (rodadaTerminou(Date.now())) {
    console.log(`${hora()}  Rodada encerrada.`);
    break;
  }

  if (ativas.length > 0) {
    await esperar(INTERVALO_MS);
  } else {
    const proximas = [...agenda.values()].filter((p) => !encerradaEm.has(p.id) && !FORA_DA_RODADA.has(estadoDe(p.id)));
    const proximoInicio = Math.min(...proximas.map((p) => p.inicioMs));
    const ate = Math.max(INTERVALO_MS, Math.min(proximoInicio - ANTECEDENCIA_MS - Date.now(), ESPERA_MAXIMA_MS));
    console.log(`${hora()}  Sem partida em andamento. Próxima às ${hora(proximoInicio)}; nova verificação em ${Math.round(ate / 60_000)} min.`);
    await esperar(ate);
  }
}
resumo();
