import { arredondar } from './tipos.ts';

export const BONUS_DE_VITORIA_DO_TECNICO = 1;

/**
 * Pontuação do técnico: soma dos pontos de todos os jogadores do clube na
 * rodada, dividida por 11, mais 1 ponto se o clube venceu. A soma inclui quem
 * pontuou sem entrar em campo, como o reserva que leva cartão no banco.
 * Conferido contra as 38 rodadas de 2026.
 */
export function pontuarTecnico(pontosDosJogadoresDoClube: readonly number[], venceu: boolean): number {
  const soma = pontosDosJogadoresDoClube.reduce((total, pontos) => total + pontos, 0);
  return arredondar(soma / 11 + (venceu ? BONUS_DE_VITORIA_DO_TECNICO : 0));
}
