export type Posicao = 'gol' | 'lat' | 'zag' | 'mei' | 'ata' | 'tec';

export const POSICOES_DE_JOGADOR: readonly Posicao[] = ['gol', 'lat', 'zag', 'mei', 'ata'];

/** Arredonda para duas casas, como as pontuações e os preços são exibidos. */
export function arredondar(valor: number): number {
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}
