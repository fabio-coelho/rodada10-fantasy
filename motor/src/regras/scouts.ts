import { arredondar, type Posicao } from './tipos.ts';

/** Pontos de cada scout. Conferido contra as 38 rodadas de 2026. */
export const PONTOS_POR_SCOUT = {
  G: 8, // gol
  A: 5, // assistência
  FT: 3, // finalização na trave
  FD: 1.2, // finalização defendida
  FF: 0.8, // finalização para fora
  PS: 1, // pênalti sofrido
  FS: 0.5, // falta sofrida
  DS: 1.5, // desarme
  SG: 5, // jogo sem sofrer gol
  DP: 7, // defesa de pênalti
  DE: 1.3, // defesa
  GS: -1, // gol sofrido
  PP: -4, // pênalti perdido
  GC: -3, // gol contra
  CV: -3, // cartão vermelho
  CA: -1, // cartão amarelo
  PC: -1, // pênalti cometido
  FC: -0.3, // falta cometida
  I: -0.1, // impedimento
} as const;

export type Scout = keyof typeof PONTOS_POR_SCOUT;
export type Scouts = Partial<Record<Scout, number>>;

/** Scouts que só valem para algumas posições. Os demais valem para qualquer jogador. */
const SCOUTS_RESTRITOS: Partial<Record<Scout, readonly Posicao[]>> = {
  SG: ['gol', 'lat', 'zag'],
  DP: ['gol'],
  DE: ['gol'],
  GS: ['gol'],
};

export function scoutValeParaPosicao(scout: Scout, posicao: Posicao): boolean {
  if (posicao === 'tec') return false;
  const restricao = SCOUTS_RESTRITOS[scout];
  return !restricao || restricao.includes(posicao);
}

/**
 * Pontuação de um jogador na rodada. Scouts desconhecidos ou que não valem
 * para a posição são ignorados. O técnico é pontuado em tecnico.ts.
 */
export function pontuarJogador(posicao: Posicao, scouts: Readonly<Record<string, number>>): number {
  let total = 0;
  for (const [scout, quantidade] of Object.entries(scouts)) {
    if (!(scout in PONTOS_POR_SCOUT)) continue;
    if (!scoutValeParaPosicao(scout as Scout, posicao)) continue;
    total += PONTOS_POR_SCOUT[scout as Scout] * quantidade;
  }
  return arredondar(total);
}
