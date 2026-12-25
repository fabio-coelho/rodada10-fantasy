import type { ClienteSportmonks } from '../provedores/sportmonks-cliente.ts';
import { converterPartida } from '../provedores/sportmonks.ts';
import type { AtletaNaRodada, PartidaDaRodada } from '../provedores/provedor.ts';
import { pontuarJogador } from '../regras/scouts.ts';
import { pontuarTecnico } from '../regras/tecnico.ts';
import type { Posicao } from '../regras/tipos.ts';

/** O que a partida precisa trazer para ser convertida e pontuada. */
export const INCLUDES_DA_PARTIDA =
  'lineups.details;lineups.detailedPosition;lineups.position;participants;coaches;scores;state';

/** Estados em que o resultado da partida não muda mais. */
const ESTADOS_ENCERRADOS = new Set(['FT', 'AET', 'FT_PEN']);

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
}

export interface RodadaPontuada {
  partidas: PartidaPontuada[];
  atletas: AtletaPontuado[];
  /** Verdadeiro quando todas as partidas estão encerradas. */
  completa: boolean;
}

function posicaoDoCadastro(posicao: string | undefined, detalhada: string | undefined): Posicao {
  if (posicao === 'Goalkeeper') return 'gol';
  if (posicao === 'Attacker') return 'ata';
  if (posicao === 'Defender') return /(Left|Right)\s*(Wing\s*)?Back/i.test(detalhada ?? '') ? 'lat' : 'zag';
  return 'mei';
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
    const { partida, atletas } = converterPartida(bruta, posicoes);
    const estado = String(bruta.state?.short_name ?? bruta.state?.state ?? '');
    const encerrada = ESTADOS_ENCERRADOS.has(estado);
    if (!encerrada) resultado.completa = false;
    resultado.partidas.push({
      ...partida,
      nome: String(bruta.name ?? ''),
      inicio: String(bruta.starting_at ?? ''),
      estado,
      encerrada,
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
