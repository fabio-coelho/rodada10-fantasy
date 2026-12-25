import { COEFICIENTES } from './coeficientes.ts';
import { arredondar } from './tipos.ts';

export interface EntradaDeValorizacao {
  /** Pontos do atleta na rodada. */
  pontos: number;
  /** Pontos do último jogo que ele disputou na temporada; ignorado na estreia. */
  pontosDoJogoAnterior: number;
  /** Preço antes da rodada. */
  precoAntes: number;
  /** Jogos que ele já disputou na temporada, sem contar esta rodada. */
  jogosAntes: number;
  entrouEmCampo: boolean;
}

function coeficientesPara(jogosAntes: number) {
  const indice = Math.min(Math.max(Math.trunc(jogosAntes), 0), COEFICIENTES.length - 1);
  return COEFICIENTES[indice];
}

/**
 * Variação de preço do atleta ao fim da rodada.
 * Quem não entra em campo mantém o preço.
 */
export function variacaoDePreco(entrada: EntradaDeValorizacao): number {
  if (!entrada.entrouEmCampo) return 0;
  const { a, b, c } = coeficientesPara(entrada.jogosAntes);
  const anterior = entrada.jogosAntes > 0 ? entrada.pontosDoJogoAnterior : 0;
  return arredondar(a * entrada.pontos - b * anterior - c * entrada.precoAntes);
}

/** Pontuação a partir da qual o atleta valoriza na próxima rodada. */
export function minimoParaValorizar(
  entrada: Pick<EntradaDeValorizacao, 'pontosDoJogoAnterior' | 'precoAntes' | 'jogosAntes'>,
): number {
  const { a, b, c } = coeficientesPara(entrada.jogosAntes);
  const anterior = entrada.jogosAntes > 0 ? entrada.pontosDoJogoAnterior : 0;
  return arredondar((b * anterior + c * entrada.precoAntes) / a);
}
