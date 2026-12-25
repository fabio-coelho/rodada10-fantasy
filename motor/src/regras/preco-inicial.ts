import { arredondar } from './tipos.ts';

/**
 * Preço de entrada de um atleta quando o jogo começa com a temporada em
 * andamento, a partir do desempenho dele até ali.
 *
 * Ajustado sobre os preços do Cartola depois da rodada 16 de 2024 e 2025 e
 * conferido em 2026 (erro mediano de 0,7 moeda para quem tem 3 jogos ou mais).
 * O script do ajuste está em dados/calibracao/precos-iniciais.cjs.
 *
 * Não serve para o início de uma temporada: ali o desempenho da temporada
 * anterior explica só metade do preço, e a base tem de ser outra.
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

export function precoDeEntrada({ jogos, media, ultimaPontuacao }: DesempenhoAteAqui): number {
  if (jogos <= 0) return PRECO_DE_QUEM_NAO_JOGOU;
  const cheio = 1.88 + 1.22 * media + 0.08 * ultimaPontuacao;
  // Com um ou dois jogos a média diz pouco: o preço parte do de quem não jogou
  // e se aproxima do preço cheio conforme os jogos se acumulam.
  const peso = Math.min(jogos, JOGOS_PARA_PRECO_CHEIO) / JOGOS_PARA_PRECO_CHEIO;
  const preco = PRECO_DE_QUEM_NAO_JOGOU + (cheio - PRECO_DE_QUEM_NAO_JOGOU) * peso;
  return arredondar(Math.max(PRECO_MINIMO, preco));
}
