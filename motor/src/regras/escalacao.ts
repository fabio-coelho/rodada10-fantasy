import { POSICOES_DE_JOGADOR, type Posicao } from './tipos.ts';

export const PATRIMONIO_INICIAL = 100;

/** Quantidade de vagas por posição em cada esquema. Todos têm 1 goleiro e 1 técnico. */
export const ESQUEMAS = {
  '3-4-3': { gol: 1, lat: 0, zag: 3, mei: 4, ata: 3, tec: 1 },
  '3-5-2': { gol: 1, lat: 0, zag: 3, mei: 5, ata: 2, tec: 1 },
  '4-3-3': { gol: 1, lat: 2, zag: 2, mei: 3, ata: 3, tec: 1 },
  '4-4-2': { gol: 1, lat: 2, zag: 2, mei: 4, ata: 2, tec: 1 },
  '4-5-1': { gol: 1, lat: 2, zag: 2, mei: 5, ata: 1, tec: 1 },
  '5-3-2': { gol: 1, lat: 2, zag: 3, mei: 3, ata: 2, tec: 1 },
  '5-4-1': { gol: 1, lat: 2, zag: 3, mei: 4, ata: 1, tec: 1 },
} as const satisfies Record<string, Record<Posicao, number>>;

export type Esquema = keyof typeof ESQUEMAS;

export interface AtletaEscalado {
  id: string;
  posicao: Posicao;
  preco: number;
}

export interface Escalacao {
  esquema: Esquema;
  /** Os 11 jogadores e o técnico. */
  titulares: readonly AtletaEscalado[];
  capitaoId: string;
  /**
   * Opcional: no máximo um reserva por posição do esquema. Não consome
   * patrimônio, mas não pode custar mais que o titular mais barato da posição.
   */
  reservas?: readonly AtletaEscalado[];
  /** Opcional: um dos reservas. */
  reservaDeLuxoId?: string;
}

export type ErroDeEscalacao =
  | 'esquema_invalido'
  | 'vagas_do_esquema'
  | 'atleta_repetido'
  | 'capitao_fora_dos_titulares'
  | 'tecnico_capitao'
  | 'patrimonio_insuficiente'
  | 'reserva_de_tecnico'
  | 'reserva_sem_vaga_no_esquema'
  | 'mais_de_um_reserva_na_posicao'
  | 'reserva_mais_caro_que_titular'
  | 'reserva_de_luxo_fora_do_banco';

/** Custo da escalação: só os titulares contam. */
export function custoDaEscalacao(escalacao: Escalacao): number {
  return escalacao.titulares.reduce((total, atleta) => total + atleta.preco, 0);
}

/** Devolve a lista de erros; lista vazia significa escalação válida. */
export function validarEscalacao(escalacao: Escalacao, patrimonio: number): ErroDeEscalacao[] {
  const vagas = ESQUEMAS[escalacao.esquema];
  if (!vagas) return ['esquema_invalido'];

  const erros = new Set<ErroDeEscalacao>();
  const reservas = escalacao.reservas ?? [];

  const contagem: Record<Posicao, number> = { gol: 0, lat: 0, zag: 0, mei: 0, ata: 0, tec: 0 };
  for (const atleta of escalacao.titulares) contagem[atleta.posicao]++;
  for (const posicao of [...POSICOES_DE_JOGADOR, 'tec' as const]) {
    if (contagem[posicao] !== vagas[posicao]) erros.add('vagas_do_esquema');
  }

  const ids = [...escalacao.titulares, ...reservas].map((atleta) => atleta.id);
  if (new Set(ids).size !== ids.length) erros.add('atleta_repetido');

  const capitao = escalacao.titulares.find((atleta) => atleta.id === escalacao.capitaoId);
  if (!capitao) erros.add('capitao_fora_dos_titulares');
  else if (capitao.posicao === 'tec') erros.add('tecnico_capitao');

  // Tolerância de meio centavo para a soma de preços com duas casas.
  if (custoDaEscalacao(escalacao) > patrimonio + 0.005) erros.add('patrimonio_insuficiente');

  const posicoesNoBanco = new Set<Posicao>();
  for (const reserva of reservas) {
    if (reserva.posicao === 'tec') erros.add('reserva_de_tecnico');
    else if (vagas[reserva.posicao] === 0) erros.add('reserva_sem_vaga_no_esquema');
    if (posicoesNoBanco.has(reserva.posicao)) erros.add('mais_de_um_reserva_na_posicao');
    const titularesDaPosicao = escalacao.titulares.filter((titular) => titular.posicao === reserva.posicao);
    if (titularesDaPosicao.length > 0 && reserva.preco > Math.min(...titularesDaPosicao.map((t) => t.preco)) + 0.005) {
      erros.add('reserva_mais_caro_que_titular');
    }
    posicoesNoBanco.add(reserva.posicao);
  }

  if (
    escalacao.reservaDeLuxoId !== undefined &&
    !reservas.some((reserva) => reserva.id === escalacao.reservaDeLuxoId)
  ) {
    erros.add('reserva_de_luxo_fora_do_banco');
  }

  return [...erros];
}
