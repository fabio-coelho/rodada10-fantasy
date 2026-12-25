import { arredondar, type Posicao } from './tipos.ts';

/**
 * Preço de entrada de um atleta quando o jogo começa com a temporada em
 * andamento, a partir do desempenho dele até ali.
 *
 * Ajustado sobre os preços do Cartola depois da rodada 16 de 2024 e 2025 e
 * conferido em 2026 (erro mediano de 0,7 moeda para quem tem 3 jogos ou mais).
 * O script do ajuste está em dados/calibracao/precos-iniciais.cjs.
 *
 * Não serve para o início de uma temporada: para isso há precoDeInicioDeTemporada.
 */
export const PRECO_DE_QUEM_NAO_JOGOU = 2;
export const PRECO_MINIMO = 1;
const JOGOS_PARA_PRECO_CHEIO = 3;

export interface DesempenhoAteAqui {
  /** Jogos disputados na temporada. */
  jogos: number;
  /** Média de pontos nos jogos disputados. */
  media: number;
  /** Pontos do último jogo disputado. */
  ultimaPontuacao: number;
}

/** Preço de quem chega sem ter jogado a competição na temporada anterior, por posição. */
export const PRECO_DE_ESTREANTE: Record<Posicao, number> = { gol: 3, lat: 3, zag: 3, mei: 4, ata: 3, tec: 6 };

/**
 * Preço antes da rodada 1 de uma temporada nova.
 *
 * Quem jogou a competição na temporada anterior começa pelo preço com que
 * terminou, arredondado para inteiro. Conferido contra os preços de abertura
 * do Cartola: erro mediano de 1 moeda e 90% dentro de 3 a 4 moedas, em 2025
 * e em 2026. Nenhuma fórmula com média ou número de jogos fez melhor.
 *
 * Quem não tem histórico entra pelo preço da posição (a mediana do que o
 * Cartola dava a estreantes). É o ponto fraco da regra: um reforço de peso
 * começa barato, e vale ajustar esses casos à mão antes de abrir o mercado.
 */
export function precoDeInicioDeTemporada(posicao: Posicao, precoFinalAnterior?: number | null): number {
  if (precoFinalAnterior === undefined || precoFinalAnterior === null) return PRECO_DE_ESTREANTE[posicao];
  return Math.max(PRECO_MINIMO, Math.round(precoFinalAnterior));
}

export function precoDeEntrada({ jogos, media, ultimaPontuacao }: DesempenhoAteAqui): number {
  if (jogos <= 0) return PRECO_DE_QUEM_NAO_JOGOU;
  const cheio = 1.88 + 1.22 * media + 0.08 * ultimaPontuacao;
  // Com um ou dois jogos a média diz pouco: o preço parte do de quem não jogou
  // e se aproxima do preço cheio conforme os jogos se acumulam.
  const peso = Math.min(jogos, JOGOS_PARA_PRECO_CHEIO) / JOGOS_PARA_PRECO_CHEIO;
  const preco = PRECO_DE_QUEM_NAO_JOGOU + (cheio - PRECO_DE_QUEM_NAO_JOGOU) * peso;
  return arredondar(Math.max(PRECO_MINIMO, preco));
}
