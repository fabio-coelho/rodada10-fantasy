import { traduzirMotivo } from './motivos.ts';
import type { PapelNoJogo, StatusDoAtleta } from '../armazenamento/armazenamento.ts';
import type { ClienteSportmonks } from '../provedores/sportmonks-cliente.ts';
import { converterPartida } from '../provedores/sportmonks.ts';
import type { AtletaNaRodada, PartidaDaRodada } from '../provedores/provedor.ts';
import { pontuarJogador } from '../regras/scouts.ts';
import { pontuarTecnico } from '../regras/tecnico.ts';
import type { Posicao } from '../regras/tipos.ts';

/** O que a partida precisa trazer para ser convertida e pontuada. */
export const INCLUDES_DA_PARTIDA =
  'lineups.details;lineups.detailedPosition;lineups.position;participants;coaches;scores;state;sidelined.sideline.type';

/** Estados em que o resultado da partida não muda mais. */
const ESTADOS_ENCERRADOS = new Set(['FT', 'AET', 'FT_PEN']);

/**
 * Estados em que a partida não vai acontecer nesta rodada: ninguém dela pontua
 * e ela não segura o fechamento. Partida suspensa, interrompida ou abandonada
 * fica de fora de propósito: nesses casos a rodada espera uma decisão.
 */
const ESTADOS_SEM_EFEITO = new Set(['POSTPONED', 'CANCELLED', 'DELETED', 'WO', 'AWARDED']);

export interface AtletaCadastrado {
  id: string;
  nome: string;
  clubeId: string;
  posicao: Posicao;
}

export interface AtletaPontuado extends AtletaNaRodada {
  pontuacao: number;
}

export interface PartidaPontuada extends PartidaDaRodada {
  nome: string;
  inicio: string;
  estado: string;
  encerrada: boolean;
  /** Adiada, cancelada ou decidida fora de campo: não conta para a rodada. */
  semEfeito: boolean;
}

export interface RodadaPontuada {
  partidas: PartidaPontuada[];
  atletas: AtletaPontuado[];
  /** Verdadeiro quando todas as partidas estão encerradas ou sem efeito. */
  completa: boolean;
}

function posicaoDoCadastro(posicao: string | undefined, detalhada: string | undefined): Posicao {
  if (posicao === 'Goalkeeper') return 'gol';
  if (posicao === 'Attacker') return 'ata';
  if (posicao === 'Defender') return /(Left|Right)\s*(Wing\s*)?Back/i.test(detalhada ?? '') ? 'lat' : 'zag';
  return 'mei';
}

/** Tipos de escalado na Sportmonks: quem começa jogando e quem fica no banco. */
const TIPO_DE_ESCALADO: Record<number, PapelNoJogo> = { 11: 'titular', 12: 'reserva' };

/**
 * Quem foi titular e quem ficou no banco em cada clube, nas partidas dadas que
 * já têm escalação divulgada. Clube sem escalação (partida ainda longe, ou
 * adiada) não aparece, para o papel do jogo anterior continuar valendo.
 */
export function papeisDasPartidas(partidas: readonly any[]): Map<string, Map<string, PapelNoJogo>> {
  const porClube = new Map<string, Map<string, PapelNoJogo>>();
  for (const partida of partidas) {
    if (ESTADOS_SEM_EFEITO.has(String(partida.state?.state ?? ''))) continue;
    for (const escalado of partida.lineups ?? []) {
      const papel = TIPO_DE_ESCALADO[escalado.type_id];
      if (!papel) continue;
      const clubeId = String(escalado.team_id);
      if (!porClube.has(clubeId)) porClube.set(clubeId, new Map());
      porClube.get(clubeId)!.set(String(escalado.player_id), papel);
    }
  }
  // Só vale a escalação de verdade, com onze titulares e banco. Antes da partida o provedor
  // lista onze previstos, sem banco: isso é previsão (ver provaveisDasPartidas), não papel.
  for (const [clubeId, papeis] of porClube) {
    const titulares = [...papeis.values()].filter((p) => p === 'titular').length;
    if (titulares < 11 || titulares === papeis.size) porClube.delete(clubeId);
  }
  return porClube;
}

/**
 * Os onze de cada clube nas partidas dadas: a previsão do provedor antes do
 * jogo e, depois de divulgada, a escalação confirmada. Clube sem onze nomes
 * listados fica de fora.
 */
export function provaveisDasPartidas(partidas: readonly any[]): Map<string, Set<string>> {
  const porClube = new Map<string, Set<string>>();
  for (const partida of partidas) {
    if (ESTADOS_SEM_EFEITO.has(String(partida.state?.state ?? ''))) continue;
    for (const escalado of partida.lineups ?? []) {
      if (TIPO_DE_ESCALADO[escalado.type_id] !== 'titular') continue;
      const clubeId = String(escalado.team_id);
      if (!porClube.has(clubeId)) porClube.set(clubeId, new Set());
      porClube.get(clubeId)!.add(String(escalado.player_id));
    }
  }
  for (const [clubeId, onze] of porClube) if (onze.size < 11) porClube.delete(clubeId);
  return porClube;
}

/**
 * Lesionados e suspensos que o provedor lista para as partidas dadas.
 * O plano em uso não traz escalação provável, só os desfalques.
 */
export function desfalquesDasPartidas(partidas: readonly any[]): Map<string, StatusDoAtleta> {
  const desfalques = new Map<string, StatusDoAtleta>();
  for (const item of partidas.flatMap((p) => p.sidelined ?? [])) {
    const ficha = item.sideline;
    if (!ficha || ficha.completed) continue;
    const motivo = String(ficha.type?.name ?? '');
    // A categoria do provedor marca suspensão por cartão como lesão; o nome do motivo é mais confiável.
    const tipo = /suspens/i.test(motivo) || ficha.category === 'suspension' ? 'suspenso' : /eligib/i.test(motivo) ? 'indisponivel' : 'lesionado';
    desfalques.set(String(ficha.player_id ?? item.player_id), {
      tipo,
      motivo: traduzirMotivo(motivo),
      ate: ficha.end_date ? String(ficha.end_date) : null,
    });
  }
  return desfalques;
}

/** Elencos dos clubes na temporada, com a posição que vale no jogo. */
export async function buscarCadastro(
  cliente: ClienteSportmonks,
  temporadaId: number,
  clubeIds: readonly (number | string)[],
): Promise<AtletaCadastrado[]> {
  const cadastro: AtletaCadastrado[] = [];
  for (const clubeId of clubeIds) {
    const elenco = await cliente.lista(`squads/seasons/${temporadaId}/teams/${clubeId}`, {
      include: 'player.detailedPosition;player.position',
    });
    for (const vaga of elenco) {
      const jogador = vaga.player;
      if (!jogador) continue;
      cadastro.push({
        id: String(vaga.player_id),
        nome: String(jogador.display_name ?? jogador.name ?? ''),
        clubeId: String(clubeId),
        posicao: posicaoDoCadastro(jogador.position?.name, (jogador.detailedposition ?? jogador.detailedPosition)?.name),
      });
    }
  }
  return cadastro;
}

/** Partidas de uma rodada, já com escalações e estatísticas por jogador. */
export async function buscarPartidasDaRodada(cliente: ClienteSportmonks, rodadaId: number): Promise<any[]> {
  const rodada = await cliente.item(`rounds/${rodadaId}`, { include: 'fixtures' });
  const ids: number[] = (rodada.fixtures ?? []).map((partida: any) => partida.id);
  if (ids.length === 0) return [];
  return cliente.lista(`fixtures/multi/${ids.join(',')}`, { include: INCLUDES_DA_PARTIDA });
}

/**
 * Converte e pontua as partidas de uma rodada. Não acessa rede nem disco.
 * Um atleta que aparece em mais de uma partida da rodada fica com a primeira.
 */
export function pontuarPartidas(partidas: readonly any[], cadastro: readonly AtletaCadastrado[] = []): RodadaPontuada {
  const posicoes = new Map(cadastro.map((atleta) => [atleta.id, atleta.posicao]));
  const resultado: RodadaPontuada = { partidas: [], atletas: [], completa: partidas.length > 0 };
  const vistos = new Set<string>();

  for (const bruta of partidas) {
    const convertida = converterPartida(bruta, posicoes);
    const { partida } = convertida;
    const estado = String(bruta.state?.state ?? bruta.state?.short_name ?? '');
    const encerrada = ESTADOS_ENCERRADOS.has(estado);
    const semEfeito = ESTADOS_SEM_EFEITO.has(estado);
    if (!encerrada && !semEfeito) resultado.completa = false;
    const atletas = semEfeito ? [] : convertida.atletas;
    resultado.partidas.push({
      ...partida,
      nome: String(bruta.name ?? ''),
      inicio: String(bruta.starting_at ?? ''),
      estado,
      encerrada,
      semEfeito,
    });

    const pontosPorClube = new Map<string, number[]>();
    const jogadores: AtletaPontuado[] = [];
    for (const atleta of atletas) {
      if (atleta.posicao === 'tec') continue;
      const pontuacao = pontuarJogador(atleta.posicao, atleta.scouts);
      jogadores.push({ ...atleta, pontuacao });
      pontosPorClube.set(atleta.clubeId, [...(pontosPorClube.get(atleta.clubeId) ?? []), pontuacao]);
    }
    const tecnicos: AtletaPontuado[] = atletas
      .filter((atleta) => atleta.posicao === 'tec')
      .map((tecnico) => ({
        ...tecnico,
        pontuacao: pontuarTecnico(pontosPorClube.get(tecnico.clubeId) ?? [], (tecnico.scouts.V ?? 0) > 0),
      }));

    for (const atleta of [...jogadores, ...tecnicos]) {
      if (vistos.has(atleta.id)) continue;
      vistos.add(atleta.id);
      resultado.atletas.push(atleta);
    }
  }
  return resultado;
}
