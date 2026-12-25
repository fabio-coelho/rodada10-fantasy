import type { AtletaPontuado } from './rodada.ts';

/** Além do necessário para pontuar, o acompanhamento ao vivo pede eventos e períodos. */
export const INCLUDES_AO_VIVO = 'events;periods';

/** Tipos de evento da Sportmonks que são gol: gol, gol contra e pênalti convertido. */
const TIPOS_DE_GOL = new Set([14, 15, 16]);

export interface MudancaDeScout {
  atletaId: string;
  apelido: string;
  clubeId: string;
  scout: string;
  de: number;
  para: number;
  /** Verdadeiro quando a quantidade diminuiu: o provedor voltou atrás num scout. */
  correcao: boolean;
  pontuacaoAntes: number;
  pontuacaoDepois: number;
}

/** Compara duas leituras da rodada e lista os scouts que mudaram, por atleta. */
export function mudancasDeScout(
  antes: ReadonlyMap<string, AtletaPontuado>,
  depois: readonly AtletaPontuado[],
): MudancaDeScout[] {
  const mudancas: MudancaDeScout[] = [];
  for (const atleta of depois) {
    const anterior = antes.get(atleta.id);
    const scoutsAntes = anterior?.scouts ?? {};
    for (const scout of new Set([...Object.keys(scoutsAntes), ...Object.keys(atleta.scouts)])) {
      const de = scoutsAntes[scout] ?? 0;
      const para = atleta.scouts[scout] ?? 0;
      if (de === para) continue;
      mudancas.push({
        atletaId: atleta.id,
        apelido: atleta.apelido,
        clubeId: atleta.clubeId,
        scout,
        de,
        para,
        correcao: para < de,
        pontuacaoAntes: anterior?.pontuacao ?? 0,
        pontuacaoDepois: atleta.pontuacao,
      });
    }
  }
  return mudancas;
}

export interface GolObservado {
  eventoId: string;
  partidaId: string;
  jogadorId: string;
  jogador: string;
  minuto: number;
  /** Momento estimado do gol no relógio, em milissegundos; nulo se o período não informa o início. */
  ocorridoEm: number | null;
}

/**
 * Gols da partida com o momento estimado em que aconteceram. A estimativa usa
 * o início do período e o minuto do evento, então tem margem de cerca de meio
 * minuto para mais ou para menos.
 */
export function golsDaPartida(partida: any): GolObservado[] {
  const periodos = new Map<number, any>((partida.periods ?? []).map((periodo: any) => [periodo.id, periodo]));
  const gols: GolObservado[] = [];
  for (const evento of partida.events ?? []) {
    if (!TIPOS_DE_GOL.has(evento.type_id)) continue;
    const periodo = periodos.get(evento.period_id);
    const minuto = Number(evento.minute ?? 0) + Number(evento.extra_minute ?? 0);
    let ocorridoEm: number | null = null;
    if (periodo && Number.isFinite(Number(periodo.started)) && Number(periodo.started) > 0) {
      // O evento "aos N minutos" aconteceu entre N-1 e N: usa-se o meio do minuto.
      const minutosNoPeriodo = minuto - Number(periodo.counts_from ?? 0) - 0.5;
      ocorridoEm = (Number(periodo.started) + Math.max(0, minutosNoPeriodo) * 60) * 1000;
    }
    gols.push({
      eventoId: String(evento.id),
      partidaId: String(partida.id),
      jogadorId: String(evento.player_id ?? ''),
      jogador: String(evento.player_name ?? ''),
      minuto,
      ocorridoEm,
    });
  }
  return gols;
}

/** Minuto corrente da partida, pelo período que está com o relógio andando; nulo fora de jogo. */
export function minutoCorrente(partida: any): number | null {
  const emAndamento = (partida.periods ?? []).find((periodo: any) => periodo.ticking === true);
  return emAndamento ? Number(emAndamento.minutes ?? 0) : null;
}

/** Mediana de uma lista de números; nulo para lista vazia. */
export function mediana(valores: readonly number[]): number | null {
  if (valores.length === 0) return null;
  const ordenados = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ordenados.length / 2);
  return ordenados.length % 2 === 1 ? ordenados[meio] : (ordenados[meio - 1] + ordenados[meio]) / 2;
}
