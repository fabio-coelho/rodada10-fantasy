import type { Posicao } from '../regras/tipos.ts';

/** Um atleta numa rodada, já no vocabulário do jogo. */
export interface AtletaNaRodada {
  id: string;
  apelido: string;
  clubeId: string;
  posicao: Posicao;
  entrouEmCampo: boolean;
  /** Scouts no vocabulário do jogo (G, A, DS...). Vazio para técnicos. */
  scouts: Record<string, number>;
}

export interface PartidaDaRodada {
  id: string;
  mandanteId: string;
  visitanteId: string;
  /** Nulos enquanto a partida não tem placar oficial. */
  golsMandante: number | null;
  golsVisitante: number | null;
  valida: boolean;
}

export interface DadosDaRodada {
  rodada: number;
  partidas: PartidaDaRodada[];
  atletas: AtletaNaRodada[];
}

/**
 * Fonte de estatísticas. O motor só conhece esta interface: trocar de
 * fornecedor significa escrever outro adaptador, sem tocar nas regras.
 */
export interface ProvedorDeEstatisticas {
  dadosDaRodada(rodada: number): Promise<DadosDaRodada>;
}
