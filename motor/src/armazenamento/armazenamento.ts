import type { Escalacao, Esquema } from '../regras/escalacao.ts';
import type { PontuacaoDoTime } from '../regras/time.ts';
import type { Posicao } from '../regras/tipos.ts';

/**
 * Tudo é separado por competição (por exemplo "liga-8:28083"), para que o
 * mesmo motor rode mais de um campeonato ao mesmo tempo.
 */

export interface AtletaDoMercado {
  competicao: string;
  id: string;
  nome: string;
  clubeId: string;
  posicao: Posicao;
  preco: number;
  /** Variação aplicada no último fechamento de rodada. */
  variacao: number;
  jogos: number;
  somaDePontos: number;
  media: number;
  ultimaPontuacao: number;
  /** Última rodada cuja valorização já foi aplicada; evita aplicar duas vezes. */
  rodadaAplicada: number;
  /** Fora do jogo (por exemplo, técnico que deixou o clube): aparece no mercado, mas não pode ser escalado. */
  inativo?: boolean;
  /** Papel no último jogo do clube: titular ou reserva. Ausente se não foi relacionado (ou se o clube ainda não jogou). */
  ultimoJogo?: PapelNoJogo;
  /**
   * Está entre os onze que o provedor prevê (ou já confirmou) para a partida do clube na rodada
   * do mercado. Falso: o clube tem previsão e ele não está nela. Ausente: o clube não tem previsão.
   */
  provavel?: boolean;
  /** Não consta no elenco atual do clube no provedor (saiu, ou é da base). É só aviso: não impede a escalação. */
  foraDoElenco?: boolean;
  /** Desfalque informado pelo provedor para a rodada do mercado. É só informação: não impede a escalação. */
  status?: StatusDoAtleta;
}

export type PapelNoJogo = 'titular' | 'reserva';

export interface StatusDoAtleta {
  /** "indisponivel" cobre os demais casos, como jogador sem condição de jogo. */
  tipo: 'lesionado' | 'suspenso' | 'indisponivel';
  /** Motivo como o provedor informa (em inglês). */
  motivo: string;
  /** Data prevista de volta (AAAA-MM-DD), quando informada. */
  ate: string | null;
}

export interface Mercado {
  competicao: string;
  rodada: number;
  status: 'aberto' | 'fechado';
}

/** A escalação como o usuário salva: só os identificadores. */
export interface EscalacaoSalva {
  esquema: Esquema;
  titulares: string[];
  capitaoId: string;
  reservas: string[];
  reservaDeLuxoId?: string;
  /** Preço de cada titular no momento em que a escalação foi salva: é o que vale para o teto de um torneio. */
  precos?: Record<string, number>;
}

/**
 * Etiqueta opcional que o dono dá ao time para se organizar: o que ele
 * pretende com aquele time. É só um rótulo, não muda nenhuma regra.
 */
export const ETIQUETAS_DE_TIME = ['valorizacao', 'tiro_curto', 'regular'] as const;
export type EtiquetaDeTime = (typeof ETIQUETAS_DE_TIME)[number];

/**
 * Limites de escalação além do patrimônio, vindos dos torneios em que o time
 * está inscrito. Quem define é o site; o jogo recusa a escalação que passa deles.
 */
export interface LimitesDeEscalacao {
  /**
   * Custo máximo dos titulares, pelos preços do momento em que a escalação é
   * salva. Substitui o patrimônio: com teto, é ele que o time pode gastar.
   */
  tetoDeCusto?: number;
  /** Máximo de atletas do mesmo clube, entre titulares, técnico e banco. */
  maximoPorClube?: number;
  /** Preço máximo de cada titular. */
  precoMaximoPorAtleta?: number;
}

/**
 * Escudo do time, montado de peças: um formato, um desenho de fundo, um símbolo e três cores
 * (fundo, detalhe e símbolo com contorno). O motor só guarda a escolha; quem desenha é a tela.
 */
export const FORMATOS_DE_ESCUDO = ['classico', 'suico', 'circulo', 'pontudo', 'hexagono', 'losango', 'oval', 'ameias', 'quadrado'] as const;
export const PADROES_DE_ESCUDO = ['liso', 'listras_verticais', 'listras_horizontais', 'faixa_diagonal', 'faixa_horizontal', 'metades', 'quartos', 'chevron', 'chefe', 'cruz'] as const;
export const SIMBOLOS_DE_ESCUDO = ['nenhum', 'letra', 'estrela', 'bola', 'coroa', 'raio', 'diamante', 'anel', 'montanha', 'coracao', 'tres_estrelas', 'leao', 'lobo', 'touro', 'aguia', 'peixe', 'ancora', 'chama'] as const;
export interface EscudoDoTime {
  formato: (typeof FORMATOS_DE_ESCUDO)[number];
  padrao: (typeof PADROES_DE_ESCUDO)[number];
  simbolo: (typeof SIMBOLOS_DE_ESCUDO)[number];
  /** Fundo, detalhe e símbolo, em "#rrggbb". */
  cores: [string, string, string];
}

export interface Time {
  id: string;
  competicao: string;
  dono: string;
  nome: string;
  etiqueta?: EtiquetaDeTime;
  escudo?: EscudoDoTime;
  limites?: LimitesDeEscalacao;
  /** Saldo mais o valor dos titulares escalados. Fica no mesmo documento da escalação. */
  patrimonio: number;
  escalacao: EscalacaoSalva | null;
  rodadaAplicada: number;
  /** Soma das pontuações definitivas das rodadas já fechadas. */
  pontos?: number;
}

export type FormatoDeTorneio = 'mata_mata' | 'pontos_corridos' | 'copa' | 'valorizacao';

/**
 * Torneio guardado no motor, para a vitrine: a definição, quem está inscrito
 * e, depois de fechada a inscrição, a semente do sorteio.
 */
export interface TorneioSalvo {
  id: string;
  competicao: string;
  nome: string;
  criadoPor: string;
  /** Texto livre de apresentação, mostrado na vitrine e na página do torneio. */
  descricao?: string;
  /** Imagem de capa, como endereço "data:image/...". Sem ela, a tela desenha uma capa pelo formato. */
  capa?: string;
  /** ISO 8601 (UTC). */
  criadoEm: string;
  formato: FormatoDeTorneio;
  rodadaInicial: number;
  /** Só no torneio de valorização: quantas rodadas dura. */
  rodadas?: number;
  returno?: boolean;
  repescagem?: boolean;
  rodadasDeGrupos?: number;
  restricoes?: LimitesDeEscalacao;
  timeIds: string[];
  /** Gerada quando a inscrição fecha, para ninguém conhecer o sorteio antes. */
  semente?: string;
}

export interface Clube {
  competicao: string;
  id: string;
  nome: string;
  abreviacao: string;
  escudo: string;
}

export interface PartidaSalva {
  id: string;
  mandanteId: string;
  visitanteId: string;
  golsMandante: number | null;
  golsVisitante: number | null;
  /** Início em ISO 8601 (UTC). */
  inicio: string;
  estado: string;
  encerrada: boolean;
  /** Adiada, cancelada ou remarcada para fora da rodada: não conta. */
  semEfeito: boolean;
}

export interface PartidasDaRodada {
  competicao: string;
  rodada: number;
  partidas: PartidaSalva[];
}

/** Cópia imutável da escalação no fechamento do mercado, com posição e preço daquele momento. */
export interface EscalacaoDaRodada {
  competicao: string;
  rodada: number;
  timeId: string;
  escalacao: Escalacao;
  /** Preço de cada titular quando a escalação foi salva (pode ser de rodadas atrás). */
  precosAoSalvar?: Record<string, number>;
  /** Preenchida no fechamento da rodada. */
  pontuacao: PontuacaoDoTime | null;
  /** Quanto o patrimônio do time variou nesta rodada. Preenchida no fechamento. */
  valorizacao?: number;
}

export interface PontuacaoDoAtleta {
  pontos: number;
  entrouEmCampo: boolean;
  scouts: Record<string, number>;
}

export interface PontuacoesDaRodada {
  competicao: string;
  rodada: number;
  atletas: Record<string, PontuacaoDoAtleta>;
  /** Todas as partidas da rodada estão encerradas. */
  completa: boolean;
  /** A rodada foi fechada: a pontuação não muda mais. */
  definitiva: boolean;
  atualizadoEm: string;
}

export interface Armazenamento {
  atletas(competicao: string): Promise<AtletaDoMercado[]>;
  atletasPorId(competicao: string, ids: readonly string[]): Promise<AtletaDoMercado[]>;
  salvarAtletas(atletas: readonly AtletaDoMercado[]): Promise<void>;

  mercado(competicao: string): Promise<Mercado | null>;
  salvarMercado(mercado: Mercado): Promise<void>;

  time(id: string): Promise<Time | null>;
  times(competicao: string): Promise<Time[]>;
  salvarTime(time: Time): Promise<void>;
  salvarTimes(times: readonly Time[]): Promise<void>;

  escalacaoDaRodada(competicao: string, rodada: number, timeId: string): Promise<EscalacaoDaRodada | null>;
  escalacoesDaRodada(competicao: string, rodada: number): Promise<EscalacaoDaRodada[]>;
  salvarEscalacoesDaRodada(escalacoes: readonly EscalacaoDaRodada[]): Promise<void>;

  pontuacoes(competicao: string, rodada: number): Promise<PontuacoesDaRodada | null>;
  salvarPontuacoes(pontuacoes: PontuacoesDaRodada): Promise<void>;

  clubes(competicao: string): Promise<Clube[]>;
  salvarClubes(clubes: readonly Clube[]): Promise<void>;

  torneio(id: string): Promise<TorneioSalvo | null>;
  torneios(competicao: string): Promise<TorneioSalvo[]>;
  salvarTorneio(torneio: TorneioSalvo): Promise<void>;
  excluirTorneio(id: string): Promise<void>;

  partidas(competicao: string, rodada: number): Promise<PartidasDaRodada | null>;
  salvarPartidas(partidas: PartidasDaRodada): Promise<void>;
}
