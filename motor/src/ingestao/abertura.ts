import type { ClienteSportmonks } from '../provedores/sportmonks-cliente.ts';
import { precoDeInicioDeTemporada } from '../regras/preco-inicial.ts';
import type { Posicao } from '../regras/tipos.ts';
import type { FonteDePartidas } from '../servicos/operador.ts';

/** Posição "treinador principal" no cadastro de técnicos da Sportmonks. */
const TREINADOR_PRINCIPAL = 221;

export interface CadastroDeAbertura {
  /** Primeira rodada ainda não encerrada da temporada. */
  rodada: number;
  clubes: Array<{ id: string; nome: string; abreviacao: string; escudo: string }>;
  atletas: Array<{ id: string; nome: string; clubeId: string; posicao: Posicao }>;
  /** Clubes para os quais o provedor não informa treinador principal em atividade. */
  clubesSemTecnico: string[];
}

/**
 * O que é preciso para abrir uma temporada do zero, sem nenhuma partida jogada:
 * os clubes, o elenco de cada um, o técnico em atividade e a rodada de abertura.
 */
export async function buscarCadastroDeAbertura(
  cliente: ClienteSportmonks,
  temporadaId: string | number,
  fonte: FonteDePartidas,
): Promise<CadastroDeAbertura> {
  const times = await cliente.lista(`teams/seasons/${temporadaId}`, { include: 'coaches.coach' });
  const clubes = times.map((t) => ({
    id: String(t.id),
    nome: String(t.name ?? ''),
    abreviacao: String(t.short_code ?? ''),
    escudo: String(t.image_path ?? ''),
  }));
  const atletas = [...(await fonte.elencos!(clubes.map((c) => c.id)))];
  const clubesSemTecnico: string[] = [];
  for (const time of times) {
    const emAtividade = (time.coaches ?? []).filter((c: any) => c.active && c.position_id === TREINADOR_PRINCIPAL);
    // Com mais de um registro ativo, vale o que começou por último.
    const atual = emAtividade.sort((a: any, b: any) => String(b.start ?? '').localeCompare(String(a.start ?? '')))[0];
    if (!atual) {
      clubesSemTecnico.push(String(time.name));
      continue;
    }
    atletas.push({
      id: `tec-${atual.coach_id}`,
      nome: String(atual.coach?.display_name ?? atual.coach?.name ?? `Técnico ${atual.coach_id}`),
      clubeId: String(time.id),
      posicao: 'tec',
    });
  }
  const abertas = (await cliente.lista(`rounds/seasons/${temporadaId}`)).filter((r) => !r.finished).map((r) => Number(r.name)).filter(Number.isFinite);
  if (abertas.length === 0) throw new Error(`A temporada ${temporadaId} não tem rodada em aberto.`);
  return { rodada: Math.min(...abertas), clubes, atletas, clubesSemTecnico };
}

/**
 * Mercado de abertura: cada atleta ao preço final da temporada anterior,
 * arredondado, ou ao preço de estreante da posição se não tiver preço anterior.
 */
export function montarMercadoDeAbertura(
  atletas: CadastroDeAbertura['atletas'],
  precosAnteriores: ReadonlyMap<string, number> = new Map(),
) {
  return atletas.map((a) => ({ ...a, preco: precoDeInicioDeTemporada(a.posicao, precosAnteriores.get(a.id)) }));
}
