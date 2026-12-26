import { randomUUID } from 'node:crypto';
import type {
  Armazenamento,
  AtletaDoMercado,
  Clube,
  EscalacaoDaRodada,
  EscalacaoSalva,
  EscudoDoTime,
  EtiquetaDeTime,
  FormatoDeTorneio,
  LimitesDeEscalacao,
  Mercado,
  PartidaSalva,
  PontuacaoDoAtleta,
  PontuacoesDaRodada,
  StatusDoAtleta,
  Time,
  TorneioSalvo,
  PapelNoJogo,
} from '../armazenamento/armazenamento.ts';
import { custoDaEscalacao, PATRIMONIO_INICIAL, validarEscalacao, type Escalacao } from '../regras/escalacao.ts';
import { MULTIPLICADOR_DO_CAPITAO, pontuarTime, type DesempenhoNaRodada, type PontuacaoDoTime } from '../regras/time.ts';
import {
  classificar,
  embaralhar,
  fasesDoMataMata,
  rodadasDaCopa,
  RODADAS_DE_GRUPOS_PADRAO,
  rodadasDosPontosCorridos,
  situacaoDaChave,
  situacaoDaCopa,
  situacaoDaRepescagem,
  sortearChave,
  sortearCopa,
  sortearTabela,
  type Classificacao,
  type Consulta,
  type Desempenho,
  type Jogo as JogoDoTorneio,
  type SituacaoDaChave,
} from '../regras/torneios.ts';
import { arredondar, type Posicao } from '../regras/tipos.ts';
import { variacaoDePreco } from '../regras/valorizacao.ts';

export type CodigoDeErro =
  | 'temporada_nao_aberta'
  | 'mercado_fechado'
  | 'mercado_aberto'
  | 'time_inexistente'
  | 'atleta_inexistente'
  | 'atleta_inativo'
  | 'escalacao_invalida'
  | 'sem_escalacao_na_rodada'
  | 'torneio_invalido'
  | 'torneio_inexistente'
  | 'inscricoes_encerradas'
  | 'rodada_incompleta';

export type { FormatoDeTorneio };
/** Torneio de valorização: no máximo este número de rodadas. */
export const MAXIMO_DE_RODADAS_DE_VALORIZACAO = 60;
export const MAXIMO_DE_TIMES_NO_TORNEIO = 1024;

/** O torneio como o site o guarda: quem participa, quando começa e a semente do sorteio. */
export interface PedidoDeTorneio {
  formato: FormatoDeTorneio;
  timeIds: readonly string[];
  semente: string;
  rodadaInicial: number;
  /** Só nos pontos corridos: turno e returno. */
  returno?: boolean;
  /** Só na copa: quantas rodadas dura a fase de grupos (padrão 1). */
  rodadasDeGrupos?: number;
  /** Só no mata-mata: chave paralela para quem perde na primeira fase. */
  repescagem?: boolean;
  /** Só no torneio de valorização: quantas rodadas dura (padrão 1). */
  rodadas?: number;
  restricoes?: RestricoesDoTorneio;
}

/** Linha da classificação de um torneio de valorização. */
export interface LinhaDeValorizacao {
  timeId: string;
  /** Soma, em moedas, do que os titulares do time valorizaram nas rodadas fechadas do torneio. */
  valorizacao: number;
  /** Soma dos pontos nas mesmas rodadas: é o primeiro desempate. */
  pontos: number;
  /** Valorização em cada rodada do torneio; null enquanto a rodada não fecha. */
  porRodada: (number | null)[];
}

/** O que o criador define num torneio guardado. */
export type DadosDoTorneio = Pick<TorneioSalvo, 'nome' | 'descricao' | 'capa' | 'formato' | 'rodadaInicial' | 'rodadas' | 'returno' | 'repescagem' | 'rodadasDeGrupos' | 'restricoes'>;

/** O torneio guardado e o que a vitrine precisa saber dele. */
export interface TorneioDaVitrine {
  torneio: TorneioSalvo;
  inscricoesAbertas: boolean;
  /** null se, com os inscritos de agora, o formato não fecha. */
  rodadaFinal: number | null;
  /** Por que o formato não fecha com os inscritos de agora. */
  problema?: string;
  situacao: 'inscricoes' | 'em_andamento' | 'encerrado' | 'nao_formado';
}

/**
 * Regras de escalação próprias do torneio. O site as grava como limites dos
 * times inscritos, e o jogo recusa a escalação que passa deles. Valem os
 * preços do momento em que a escalação foi salva: a valorização posterior não
 * a torna irregular. Só entra no torneio com zero a escalação que já estava
 * fora das regras quando foi salva (por exemplo, salva antes da inscrição).
 */
export type RestricoesDoTorneio = LimitesDeEscalacao;

export type Irregularidade = 'teto_de_custo' | 'maximo_por_clube' | 'preco_maximo_por_atleta';

/** O que a escalação descumpre dos limites dados. `clubeDe` só é consultado se há limite por clube. */
export function irregularidades(
  escalacao: Escalacao,
  limites: LimitesDeEscalacao,
  clubeDe: (atletaId: string) => string | undefined,
): Irregularidade[] {
  const achados: Irregularidade[] = [];
  if (limites.tetoDeCusto !== undefined && arredondar(custoDaEscalacao(escalacao)) > limites.tetoDeCusto) achados.push('teto_de_custo');
  if (limites.maximoPorClube !== undefined) {
    const porClube = new Map<string, number>();
    for (const a of [...escalacao.titulares, ...(escalacao.reservas ?? [])]) {
      const clube = clubeDe(a.id) ?? a.id;
      porClube.set(clube, (porClube.get(clube) ?? 0) + 1);
    }
    if ([...porClube.values()].some((n) => n > limites.maximoPorClube!)) achados.push('maximo_por_clube');
  }
  if (limites.precoMaximoPorAtleta !== undefined && escalacao.titulares.some((a) => a.preco > limites.precoMaximoPorAtleta!)) {
    achados.push('preco_maximo_por_atleta');
  }
  return achados;
}

/** Jogo de tabela com a rodada do campeonato e, se já decidido, a pontuação de cada lado. */
export interface JogoComPlacar extends JogoDoTorneio {
  pontosA?: number;
  pontosB?: number;
}

export interface SituacaoDoTorneio {
  formato: FormatoDeTorneio;
  rodadaInicial: number;
  rodadaFinal: number;
  rodadaAtual: number;
  times: Record<string, { nome: string; dono: string; escudo: EscudoDoTime | null }>;
  /** Pontuação parcial de cada time na rodada em andamento, se houver uma dentro do torneio. */
  parciais: Record<string, number> | null;
  mataMata?: SituacaoDaChave;
  /** Mata-mata com repescagem: null enquanto a primeira fase não termina. */
  repescagem?: SituacaoDaChave | null;
  /** Por rodada, os times cuja escalação descumpriu as regras do torneio (entram com zero). */
  irregulares: Record<string, Record<string, Irregularidade[]>>;
  /** Pontos corridos: um grupo só. Copa: um por grupo. */
  grupos?: {
    timeIds: string[];
    jogos: JogoComPlacar[];
    classificacao: Classificacao;
    /** Só na copa: a pontuação de cada time em cada rodada da fase de grupos (null enquanto não fecha). */
    pontosPorRodada?: Record<string, (number | null)[]>;
  }[];
  /** Só na copa: as rodadas da fase de grupos. */
  rodadasDeGrupos?: number[];
  /** Só no torneio de valorização: a classificação, do primeiro ao último. */
  valorizacao?: LinhaDeValorizacao[];
  campeao?: string;
}

export class ErroDeJogo extends Error {
  readonly codigo: CodigoDeErro;
  readonly detalhes: readonly string[];

  constructor(codigo: CodigoDeErro, detalhes: readonly string[] = []) {
    super(detalhes.length ? `${codigo}: ${detalhes.join(', ')}` : codigo);
    this.codigo = codigo;
    this.detalhes = detalhes;
  }
}

export interface AtletaInicial {
  id: string;
  nome: string;
  clubeId: string;
  posicao: Posicao;
  preco: number;
  jogos?: number;
  media?: number;
  ultimaPontuacao?: number;
  inativo?: boolean;
}

export interface AtletaComPontuacao extends PontuacaoDoAtleta {
  id: string;
}

export interface LinhaDoPeriodo {
  timeId: string;
  nome: string;
  etiqueta: EtiquetaDeTime | null;
  escudo: EscudoDoTime | null;
  dono: string;
  /** Soma dos pontos do time nas rodadas do período. */
  pontos: number;
  /** Soma da variação de patrimônio do time nas rodadas fechadas do período. */
  valorizacao: number;
  /** Em quantas rodadas do período o time esteve escalado. */
  rodadas: number;
}

export interface LinhaDoRanking {
  timeId: string;
  nome: string;
  etiqueta: EtiquetaDeTime | null;
  escudo: EscudoDoTime | null;
  dono: string;
  patrimonio: number;
  /** Pontos na rodada consultada; null se o time não estava escalado nela. */
  pontosDaRodada: number | null;
  /** Rodadas fechadas, mais a parcial da rodada consultada se ela ainda está em andamento. */
  pontosTotais: number;
}

/**
 * O ciclo do jogo numa competição:
 * mercado aberto -> fecharMercado -> pontuações da rodada -> fecharRodada -> mercado aberto.
 */
export class Jogo {
  readonly #arm: Armazenamento;
  readonly competicao: string;

  constructor(armazenamento: Armazenamento, competicao: string) {
    this.#arm = armazenamento;
    this.competicao = competicao;
  }

  /** Cria o mercado com os preços iniciais e abre para a rodada informada. */
  async abrirTemporada(atletas: readonly AtletaInicial[], rodada: number): Promise<void> {
    await this.#arm.salvarAtletas(atletas.map((a) => this.#novoAtleta(a, rodada)));
    await this.#arm.salvarMercado({ competicao: this.competicao, rodada, status: 'aberto' });
  }

  /**
   * Põe no mercado atletas que ainda não estão nele (contratações, técnico
   * novo). Só com o mercado aberto; quem já está no mercado não é alterado.
   */
  async incluirAtletas(atletas: readonly AtletaInicial[]): Promise<number> {
    const mercado = await this.mercado();
    if (mercado.status !== 'aberto') throw new ErroDeJogo('mercado_fechado');
    const existentes = new Set((await this.#arm.atletasPorId(this.competicao, atletas.map((a) => a.id))).map((a) => a.id));
    const novos = atletas.filter((a) => !existentes.has(a.id));
    await this.#arm.salvarAtletas(novos.map((a) => this.#novoAtleta(a, mercado.rodada)));
    return novos.length;
  }

  #novoAtleta(a: AtletaInicial, rodada: number): AtletaDoMercado {
    const jogos = a.jogos ?? 0;
    const media = a.media ?? 0;
    return {
      competicao: this.competicao,
      id: a.id,
      nome: a.nome,
      clubeId: a.clubeId,
      posicao: a.posicao,
      preco: a.preco,
      variacao: 0,
      jogos,
      somaDePontos: arredondar(media * jogos),
      media,
      ultimaPontuacao: a.ultimaPontuacao ?? 0,
      rodadaAplicada: rodada - 1,
      ...(a.inativo ? { inativo: true } : {}),
    };
  }

  /**
   * Marca atletas como inativos ou ativos de novo. Quem está inativo continua
   * no mercado e nas escalações já salvas, mas não entra em escalação nova.
   * Devolve quantos mudaram.
   */
  async definirInativos(situacoes: ReadonlyMap<string, boolean>): Promise<number> {
    const atletas = await this.#arm.atletasPorId(this.competicao, [...situacoes.keys()]);
    const mudaram = atletas.filter((a) => (a.inativo ?? false) !== situacoes.get(a.id));
    for (const atleta of mudaram) {
      if (situacoes.get(atleta.id)) atleta.inativo = true;
      else delete atleta.inativo;
    }
    await this.#arm.salvarAtletas(mudaram);
    return mudaram.length;
  }

  /**
   * Troca o clube dos atletas indicados (id -> clube). Preço, média e histórico
   * seguem com o atleta. Devolve quantos mudaram.
   */
  async definirClubes(clubes: ReadonlyMap<string, string>): Promise<number> {
    const atletas = await this.#arm.atletasPorId(this.competicao, [...clubes.keys()]);
    const mudaram = atletas.filter((a) => a.clubeId !== clubes.get(a.id));
    for (const atleta of mudaram) atleta.clubeId = clubes.get(atleta.id)!;
    await this.#arm.salvarAtletas(mudaram);
    return mudaram.length;
  }

  /**
   * Acerta o mercado pelos elencos atuais dos clubes consultados: inclui quem
   * falta (ao preço dado), troca o clube de quem mudou dentro da liga e marca
   * como fora do elenco quem é de um clube consultado e não está em nenhum.
   * Técnicos ficam de fora: são tratados pelo banco de cada rodada.
   */
  async sincronizarElencos(
    elenco: readonly AtletaInicial[],
    clubesConsultados: readonly string[],
  ): Promise<{ incluidos: number; transferidos: number; foraDoElenco: number }> {
    const noElenco = new Map(elenco.map((a) => [a.id, a]));
    const consultados = new Set(clubesConsultados);
    const mudaram: AtletaDoMercado[] = [];
    let transferidos = 0;
    let foraDoElenco = 0;
    const existentes = new Set<string>();
    for (const atleta of await this.atletas()) {
      existentes.add(atleta.id);
      if (atleta.posicao === 'tec') continue;
      const atual = noElenco.get(atleta.id);
      let mudou = false;
      if (atual && atual.clubeId !== atleta.clubeId) {
        atleta.clubeId = atual.clubeId;
        transferidos++;
        mudou = true;
      }
      const fora = !atual && consultados.has(atleta.clubeId);
      if (atual ? atleta.foraDoElenco : fora !== (atleta.foraDoElenco ?? false)) {
        if (fora) atleta.foraDoElenco = true;
        else delete atleta.foraDoElenco;
        mudou = true;
      }
      if (fora) foraDoElenco++;
      if (mudou) mudaram.push(atleta);
    }
    await this.#arm.salvarAtletas(mudaram);
    const incluidos = await this.incluirAtletas(elenco.filter((a) => !existentes.has(a.id)));
    return { incluidos, transferidos, foraDoElenco };
  }

  async mercado(): Promise<Mercado> {
    const mercado = await this.#arm.mercado(this.competicao);
    if (!mercado) throw new ErroDeJogo('temporada_nao_aberta');
    return mercado;
  }

  atletas(): Promise<AtletaDoMercado[]> {
    return this.#arm.atletas(this.competicao);
  }

  async criarTime(dono: string, nome: string, etiqueta?: EtiquetaDeTime, escudo?: EscudoDoTime): Promise<Time> {
    const mercado = await this.mercado();
    const time: Time = {
      id: randomUUID(),
      competicao: this.competicao,
      dono,
      nome,
      ...(etiqueta ? { etiqueta } : {}),
      ...(escudo ? { escudo } : {}),
      patrimonio: PATRIMONIO_INICIAL,
      escalacao: null,
      rodadaAplicada: mercado.rodada - 1,
    };
    await this.#arm.salvarTime(time);
    return time;
  }

  async time(timeId: string): Promise<Time> {
    const time = await this.#arm.time(timeId);
    if (!time || time.competicao !== this.competicao) throw new ErroDeJogo('time_inexistente');
    return time;
  }

  /** Troca o nome ou a etiqueta do time; etiqueta null tira a etiqueta. Vale com o mercado aberto ou fechado. */
  async alterarTime(
    timeId: string,
    mudancas: { nome?: string; etiqueta?: EtiquetaDeTime | null; escudo?: EscudoDoTime | null; limites?: LimitesDeEscalacao | null },
  ): Promise<Time> {
    const time = await this.time(timeId);
    if (mudancas.limites === null || (mudancas.limites && Object.keys(mudancas.limites).length === 0)) delete time.limites;
    else if (mudancas.limites !== undefined) {
      // É a inscrição num torneio com regras: o time que já está escalado só entra se a escalação couber nelas.
      if (time.escalacao) {
        const fora = await this.#foraDosLimites(time.escalacao, mudancas.limites);
        if (fora.length > 0) throw new ErroDeJogo('escalacao_invalida', fora);
      }
      time.limites = mudancas.limites;
    }
    if (mudancas.nome !== undefined) time.nome = mudancas.nome;
    if (mudancas.etiqueta === null) delete time.etiqueta;
    else if (mudancas.etiqueta !== undefined) time.etiqueta = mudancas.etiqueta;
    if (mudancas.escudo === null) delete time.escudo;
    else if (mudancas.escudo !== undefined) time.escudo = mudancas.escudo;
    await this.#arm.salvarTime(time);
    return time;
  }

  /**
   * Registra o papel de cada jogador no último jogo do clube (clube -> jogador -> papel).
   * Jogador de um clube informado que não aparece fica sem papel: não foi relacionado.
   * Clubes não informados não mudam. Devolve quantos atletas mudaram.
   */
  async definirUltimoJogo(porClube: ReadonlyMap<string, ReadonlyMap<string, PapelNoJogo>>): Promise<number> {
    if (porClube.size === 0) return 0;
    const mudaram: AtletaDoMercado[] = [];
    for (const atleta of await this.atletas()) {
      const doClube = porClube.get(atleta.clubeId);
      if (!doClube || atleta.posicao === 'tec') continue;
      const papel = doClube.get(atleta.id);
      if (atleta.ultimoJogo === papel) continue;
      if (papel) atleta.ultimoJogo = papel;
      else delete atleta.ultimoJogo;
      mudaram.push(atleta);
    }
    await this.#arm.salvarAtletas(mudaram);
    return mudaram.length;
  }

  /**
   * Registra os onze previstos de cada clube para a rodada do mercado (clube -> jogadores).
   * Nos clubes informados, cada jogador fica como provável ou não; nos demais, sem previsão.
   */
  async definirProvaveis(porClube: ReadonlyMap<string, ReadonlySet<string>>): Promise<number> {
    const mudaram: AtletaDoMercado[] = [];
    for (const atleta of await this.atletas()) {
      if (atleta.posicao === 'tec') continue;
      const onze = porClube.get(atleta.clubeId);
      const novo = onze ? onze.has(atleta.id) : undefined;
      if (atleta.provavel === novo) continue;
      if (novo === undefined) delete atleta.provavel;
      else atleta.provavel = novo;
      mudaram.push(atleta);
    }
    await this.#arm.salvarAtletas(mudaram);
    return mudaram.length;
  }

  /**
   * Define quem está lesionado ou suspenso para a rodada do mercado. Quem não
   * vem na lista fica sem status. Devolve quantos atletas mudaram.
   */
  async definirStatus(desfalques: ReadonlyMap<string, StatusDoAtleta>): Promise<number> {
    const mudaram: AtletaDoMercado[] = [];
    for (const atleta of await this.atletas()) {
      const novo = desfalques.get(atleta.id);
      if (JSON.stringify(atleta.status ?? null) === JSON.stringify(novo ?? null)) continue;
      if (novo) atleta.status = novo;
      else delete atleta.status;
      mudaram.push(atleta);
    }
    await this.#arm.salvarAtletas(mudaram);
    return mudaram.length;
  }

  /** Os times de um dono nesta competição. */
  async timesDoDono(dono: string): Promise<Time[]> {
    return (await this.#arm.times(this.competicao)).filter((time) => time.dono === dono);
  }

  /** Salva a escalação do time. Só com o mercado aberto, e aos preços do momento. */
  async salvarEscalacao(timeId: string, pedido: EscalacaoSalva): Promise<Time> {
    const mercado = await this.mercado();
    if (mercado.status !== 'aberto') throw new ErroDeJogo('mercado_fechado');
    const time = await this.time(timeId);

    const escalacao = await this.#resolver(pedido);
    // Os limites gravados no time e os dos torneios guardados aqui em que ele está inscrito.
    const limites = maisApertado([time.limites, ...(await this.#torneiosEmVigor(mercado)).filter((t) => t.timeIds.includes(time.id)).map((t) => t.restricoes)]);
    // Com teto de torneio, é o teto que o time pode gastar, e não o patrimônio.
    const comTeto = limites?.tetoDeCusto !== undefined;
    const erros = validarEscalacao(escalacao, comTeto ? Infinity : time.patrimonio);
    if (erros.length > 0) throw new ErroDeJogo('escalacao_invalida', erros);
    if (limites) {
      const clubes = limites.maximoPorClube
        ? new Map((await this.#arm.atletasPorId(this.competicao, [...pedido.titulares, ...(pedido.reservas ?? [])])).map((a) => [a.id, a.clubeId]))
        : null;
      const fora = irregularidades(escalacao, limites, (id) => clubes?.get(id));
      if (fora.length > 0) throw new ErroDeJogo('escalacao_invalida', fora);
    }

    time.escalacao = {
      esquema: pedido.esquema,
      titulares: [...pedido.titulares],
      capitaoId: pedido.capitaoId,
      reservas: [...(pedido.reservas ?? [])],
      ...(pedido.reservaDeLuxoId ? { reservaDeLuxoId: pedido.reservaDeLuxoId } : {}),
      precos: Object.fromEntries(escalacao.titulares.map((a) => [a.id, a.preco])),
    };
    await this.#arm.salvarTime(time);
    return time;
  }

  /** Fecha o mercado e congela a escalação de cada time para a rodada. */
  async fecharMercado(): Promise<{ rodada: number; timesEscalados: number }> {
    const mercado = await this.mercado();
    if (mercado.status !== 'aberto') throw new ErroDeJogo('mercado_fechado');

    const atletas = new Map((await this.atletas()).map((a) => [a.id, a]));
    const congeladas: EscalacaoDaRodada[] = [];
    for (const time of await this.#arm.times(this.competicao)) {
      if (!time.escalacao) continue;
      const daTabela = (id: string) => {
        const atleta = atletas.get(id);
        // Atleta que saiu do mercado segue na escalação, mas não pontua.
        return { id, posicao: atleta?.posicao ?? ('mei' as Posicao), preco: atleta?.preco ?? 0 };
      };
      congeladas.push({
        competicao: this.competicao,
        rodada: mercado.rodada,
        timeId: time.id,
        escalacao: {
          esquema: time.escalacao.esquema,
          titulares: time.escalacao.titulares.map(daTabela),
          capitaoId: time.escalacao.capitaoId,
          reservas: time.escalacao.reservas.map(daTabela),
          reservaDeLuxoId: time.escalacao.reservaDeLuxoId,
        },
        ...(time.escalacao.precos ? { precosAoSalvar: time.escalacao.precos } : {}),
        pontuacao: null,
      });
    }
    // As cópias são gravadas antes de o mercado constar como fechado: se algo
    // falhar no meio, repetir a chamada refaz as cópias sem perder nada.
    await this.#arm.salvarEscalacoesDaRodada(congeladas);
    await this.#arm.salvarMercado({ ...mercado, status: 'fechado' });
    return { rodada: mercado.rodada, timesEscalados: congeladas.length };
  }

  /** Grava as pontuações da rodada em andamento. Pode ser chamada a cada leitura das parciais. */
  async registrarPontuacoes(atletas: readonly AtletaComPontuacao[], completa: boolean): Promise<void> {
    const mercado = await this.mercado();
    if (mercado.status !== 'fechado') throw new ErroDeJogo('mercado_aberto');
    await this.#arm.salvarPontuacoes({
      competicao: this.competicao,
      rodada: mercado.rodada,
      atletas: Object.fromEntries(
        atletas.map((a) => [a.id, { pontos: a.pontos, entrouEmCampo: a.entrouEmCampo, scouts: a.scouts }]),
      ),
      completa,
      definitiva: false,
      atualizadoEm: new Date().toISOString(),
    });
  }

  clubes(): Promise<Clube[]> {
    return this.#arm.clubes(this.competicao);
  }

  /** Cadastra ou atualiza clubes (nome, abreviação, escudo). */
  registrarClubes(clubes: readonly Omit<Clube, 'competicao'>[]): Promise<void> {
    return this.#arm.salvarClubes(clubes.map((c) => ({ ...c, competicao: this.competicao })));
  }

  async partidas(rodada: number): Promise<PartidaSalva[]> {
    return (await this.#arm.partidas(this.competicao, rodada))?.partidas ?? [];
  }

  /** Grava a tabela de partidas de uma rodada: horários antes, placares durante e depois. */
  registrarPartidas(rodada: number, partidas: readonly PartidaSalva[]): Promise<void> {
    return this.#arm.salvarPartidas({ competicao: this.competicao, rodada, partidas: [...partidas] });
  }

  /**
   * Classificação de um grupo de times: os de um torneio (pelos identificadores)
   * ou os de um dono. Sem filtro, todos os times da competição. Sem rodada
   * informada, vale a rodada em andamento (mercado fechado) ou a última fechada
   * (mercado aberto).
   *
   * O motor não sabe o que é um torneio: quem conhece os inscritos é o site,
   * que pede aqui a classificação deles.
   */
  async ranking(
    rodadaPedida?: number,
    filtro: { timeIds?: readonly string[]; dono?: string } = {},
  ): Promise<{ rodada: number; definitiva: boolean; times: LinhaDoRanking[] }> {
    const mercado = await this.mercado();
    const rodada = rodadaPedida ?? (mercado.status === 'fechado' ? mercado.rodada : mercado.rodada - 1);
    const congeladas = new Map((await this.#arm.escalacoesDaRodada(this.competicao, rodada)).map((c) => [c.timeId, c]));
    const pontuacoes = await this.#arm.pontuacoes(this.competicao, rodada);
    const definitiva = pontuacoes?.definitiva === true;
    const desempenho = desempenhos(pontuacoes?.atletas ?? {});
    const pedidos = filtro.timeIds && new Set(filtro.timeIds);
    const doGrupo = (await this.#arm.times(this.competicao)).filter(
      (time) => (!pedidos || pedidos.has(time.id)) && (filtro.dono === undefined || time.dono === filtro.dono),
    );
    const times = doGrupo.map((time) => {
      const congelada = congeladas.get(time.id);
      const pontosDaRodada = congelada ? (congelada.pontuacao ?? pontuarTime(congelada.escalacao, desempenho)).total : null;
      // A rodada em andamento ainda não entrou no acumulado do time.
      const parcial = time.rodadaAplicada < rodada ? (pontosDaRodada ?? 0) : 0;
      return {
        timeId: time.id,
        nome: time.nome,
        etiqueta: time.etiqueta ?? null,
        escudo: time.escudo ?? null,
        dono: time.dono,
        patrimonio: time.patrimonio,
        pontosDaRodada,
        pontosTotais: arredondar((time.pontos ?? 0) + parcial),
      };
    });
    times.sort((a, b) => b.pontosTotais - a.pontosTotais || (b.pontosDaRodada ?? 0) - (a.pontosDaRodada ?? 0) || a.nome.localeCompare(b.nome));
    return { rodada, definitiva, times };
  }

  /**
   * Classificação de um grupo de times num período de rodadas (de..ate, inclusive),
   * como num torneio de várias rodadas. Soma os pontos e a valorização do time
   * em cada rodada do período; a rodada em andamento entra com a pontuação
   * parcial e sem valorização, que só existe depois do fechamento.
   */
  async rankingDoPeriodo(
    de: number,
    ate: number,
    filtro: { timeIds?: readonly string[]; dono?: string } = {},
    criterio: 'pontos' | 'valorizacao' = 'pontos',
  ): Promise<{ de: number; ate: number; definitiva: boolean; times: LinhaDoPeriodo[] }> {
    const mercado = await this.mercado();
    const pedidos = filtro.timeIds && new Set(filtro.timeIds);
    const linhas = new Map<string, LinhaDoPeriodo>(
      (await this.#arm.times(this.competicao))
        .filter((time) => (!pedidos || pedidos.has(time.id)) && (filtro.dono === undefined || time.dono === filtro.dono))
        .map((time) => [time.id, { timeId: time.id, nome: time.nome, etiqueta: time.etiqueta ?? null, escudo: time.escudo ?? null, dono: time.dono, pontos: 0, valorizacao: 0, rodadas: 0 }]),
    );
    for (let rodada = de; rodada <= Math.min(ate, mercado.rodada); rodada++) {
      const congeladas = await this.#arm.escalacoesDaRodada(this.competicao, rodada);
      if (congeladas.length === 0) continue;
      const emAndamento = congeladas.some((c) => !c.pontuacao);
      const desempenho = emAndamento ? desempenhos((await this.#arm.pontuacoes(this.competicao, rodada))?.atletas ?? {}) : null;
      for (const congelada of congeladas) {
        const linha = linhas.get(congelada.timeId);
        if (!linha) continue;
        linha.pontos = arredondar(linha.pontos + (congelada.pontuacao ?? pontuarTime(congelada.escalacao, desempenho ?? new Map())).total);
        linha.valorizacao = arredondar(linha.valorizacao + (congelada.valorizacao ?? 0));
        linha.rodadas += 1;
      }
    }
    const times = [...linhas.values()];
    const [primeiro, segundo] = criterio === 'valorizacao' ? (['valorizacao', 'pontos'] as const) : (['pontos', 'valorizacao'] as const);
    times.sort((a, b) => b[primeiro] - a[primeiro] || b[segundo] - a[segundo] || a.nome.localeCompare(b.nome));
    return { de, ate, definitiva: mercado.rodada > ate, times };
  }

  /**
   * Situação de um torneio de duelos. Nada fica guardado aqui: o sorteio sai
   * da semente e os resultados, das rodadas já fechadas, de modo que o mesmo
   * pedido dá sempre a mesma resposta.
   */
  async torneio(pedido: PedidoDeTorneio): Promise<SituacaoDoTorneio> {
    const mercado = await this.mercado();
    const ids = [...pedido.timeIds];
    const cadastrados = new Map((await this.#arm.times(this.competicao)).map((t) => [t.id, t]));
    const desconhecidos = ids.filter((id) => !cadastrados.has(id));
    if (desconhecidos.length > 0) throw new ErroDeJogo('time_inexistente', desconhecidos.slice(0, 5));

    let rodadas: number;
    // Quanto cada time valorizou em cada rodada fechada (rodada|time). Preenchido adiante, antes de montar.
    const ganhos = new Map<string, number>();
    let montar: (consulta: Consulta) => Pick<SituacaoDoTorneio, 'mataMata' | 'repescagem' | 'grupos' | 'campeao' | 'rodadasDeGrupos' | 'valorizacao'>;
    const comPlacar = (jogos: readonly JogoDoTorneio[], consulta: Consulta): JogoComPlacar[] =>
      jogos.map((j) => {
        const rodada = pedido.rodadaInicial + j.rodada - 1;
        const [doA, doB] = [consulta(j.a, rodada), consulta(j.b, rodada)];
        return { ...j, rodada, ...(doA && doB ? { pontosA: doA.pontos, pontosB: doB.pontos } : {}) };
      });
    try {
      if (pedido.formato === 'mata_mata') {
        const chave = sortearChave(ids, pedido.semente);
        rodadas = fasesDoMataMata(ids.length);
        montar = (consulta) => {
          const mataMata = situacaoDaChave(chave, pedido.rodadaInicial, consulta, pedido.semente);
          return {
            mataMata,
            campeao: mataMata.campeao,
            ...(pedido.repescagem ? { repescagem: situacaoDaRepescagem(mataMata, consulta, pedido.semente) } : {}),
          };
        };
      } else if (pedido.formato === 'valorizacao') {
        const duracao = pedido.rodadas ?? 1;
        if (!Number.isInteger(duracao) || duracao < 1 || duracao > MAXIMO_DE_RODADAS_DE_VALORIZACAO) {
          throw new Error(`O torneio de valorização dura de 1 a ${MAXIMO_DE_RODADAS_DE_VALORIZACAO} rodadas.`);
        }
        if (new Set(ids).size !== ids.length) throw new Error('Há time repetido no torneio.');
        if (ids.length < 2) throw new Error('O torneio de valorização precisa de pelo menos 2 times.');
        rodadas = duracao;
        // Empate total (valorização e pontos): vale a ordem sorteada.
        const sorteio = new Map(embaralhar(ids, pedido.semente).map((id, i) => [id, i]));
        montar = (consulta) => {
          const linhas: LinhaDeValorizacao[] = ids.map((timeId) => {
            const porRodada = [...Array(duracao).keys()].map((i) => ganhos.get(`${pedido.rodadaInicial + i}|${timeId}`) ?? null);
            return {
              timeId,
              valorizacao: arredondar(porRodada.reduce<number>((soma, v) => soma + (v ?? 0), 0)),
              pontos: arredondar([...Array(duracao).keys()].reduce((soma, i) => soma + (consulta(timeId, pedido.rodadaInicial + i)?.pontos ?? 0), 0)),
              porRodada,
            };
          });
          linhas.sort((a, b) => b.valorizacao - a.valorizacao || b.pontos - a.pontos || sorteio.get(a.timeId)! - sorteio.get(b.timeId)!);
          return { valorizacao: linhas, campeao: mercado.rodada > pedido.rodadaInicial + duracao - 1 ? linhas[0].timeId : undefined };
        };
      } else if (pedido.formato === 'pontos_corridos') {
        const jogos = sortearTabela(ids, pedido.semente, pedido.returno ?? false);
        rodadas = rodadasDosPontosCorridos(ids.length, pedido.returno ?? false);
        montar = (consulta) => {
          const classificacao = classificar(ids, jogos, pedido.rodadaInicial, consulta, pedido.semente);
          return {
            grupos: [{ timeIds: ids, jogos: comPlacar(jogos, consulta), classificacao }],
            campeao: classificacao.completa ? classificacao.linhas[0].timeId : undefined,
          };
        };
      } else {
        const copa = sortearCopa(ids, pedido.semente);
        const deGrupos = pedido.rodadasDeGrupos ?? RODADAS_DE_GRUPOS_PADRAO;
        if (!Number.isInteger(deGrupos) || deGrupos < 1 || deGrupos > 38) throw new Error('A fase de grupos dura de 1 a 38 rodadas.');
        rodadas = rodadasDaCopa(ids.length, deGrupos);
        const rodadasDeGrupos = [...Array(deGrupos).keys()].map((i) => pedido.rodadaInicial + i);
        montar = (consulta) => {
          const situacao = situacaoDaCopa(copa, pedido.rodadaInicial, consulta, pedido.semente, deGrupos);
          return {
            rodadasDeGrupos,
            grupos: copa.grupos.map((timeIds, i) => ({
              timeIds,
              jogos: [],
              classificacao: situacao.grupos[i],
              pontosPorRodada: Object.fromEntries(timeIds.map((id) => [id, rodadasDeGrupos.map((r) => consulta(id, r)?.pontos ?? null)])),
            })),
            mataMata: situacao.mataMata,
            campeao: situacao.mataMata?.campeao,
          };
        };
      }
    } catch (erro) {
      throw new ErroDeJogo('torneio_invalido', [erro instanceof Error ? erro.message : String(erro)]);
    }

    const rodadaFinal = pedido.rodadaInicial + rodadas - 1;
    const noTorneio = new Set(ids);
    const restricoes = pedido.restricoes ?? {};
    // O clube é o de hoje: a escalação congelada guarda posição e preço do momento, mas não o clube.
    const clubeDe = restricoes.maximoPorClube
      ? new Map((await this.#arm.atletas(this.competicao)).map((a) => [a.id, a.clubeId]))
      : null;
    const problemas = (escalacao: Escalacao) => irregularidades(escalacao, restricoes, (id) => clubeDe?.get(id));
    const irregulares: SituacaoDoTorneio['irregulares'] = {};
    const irregular = (rodada: number, c: EscalacaoDaRodada): boolean => {
      // Para teto e preço máximo valem os preços de quando a escalação foi salva.
      const aoSalvar = c.precosAoSalvar;
      const achados = problemas(
        aoSalvar ? { ...c.escalacao, titulares: c.escalacao.titulares.map((a) => ({ ...a, preco: aoSalvar[a.id] ?? a.preco })) } : c.escalacao,
      );
      if (achados.length > 0) (irregulares[rodada] ??= {})[c.timeId] = achados;
      return achados.length > 0;
    };
    const fechadas = new Map<string, Desempenho>();
    let parciais: Record<string, number> | null = null;
    for (let rodada = pedido.rodadaInicial; rodada <= Math.min(rodadaFinal, mercado.rodada); rodada++) {
      const congeladas = (await this.#arm.escalacoesDaRodada(this.competicao, rodada)).filter((c) => noTorneio.has(c.timeId));
      if (mercado.rodada > rodada) {
        // Rodada fechada. Quem não estava escalado disputa com zero e perde qualquer desempate por custo.
        for (const id of ids) {
          fechadas.set(`${rodada}|${id}`, { pontos: 0, pontosDoCapitao: 0, custo: Infinity });
          ganhos.set(`${rodada}|${id}`, 0);
        }
        for (const c of congeladas) {
          if (irregular(rodada, c)) continue;
          ganhos.set(`${rodada}|${c.timeId}`, c.valorizacao ?? 0);
          const doCapitao = c.pontuacao?.pontosPorAtleta[c.escalacao.capitaoId] ?? 0;
          fechadas.set(`${rodada}|${c.timeId}`, {
            pontos: c.pontuacao?.total ?? 0,
            pontosDoCapitao: arredondar(c.pontuacao?.bonusDeCapitaoAplicado ? doCapitao / MULTIPLICADOR_DO_CAPITAO : doCapitao),
            custo: arredondar(custoDaEscalacao(c.escalacao)),
          });
        }
      } else if (mercado.status === 'fechado') {
        const desempenho = desempenhos((await this.#arm.pontuacoes(this.competicao, rodada))?.atletas ?? {});
        parciais = Object.fromEntries(ids.map((id) => [id, 0]));
        for (const c of congeladas) {
          if (!irregular(rodada, c)) parciais[c.timeId] = (c.pontuacao ?? pontuarTime(c.escalacao, desempenho)).total;
        }
      }
    }
    return {
      formato: pedido.formato,
      rodadaInicial: pedido.rodadaInicial,
      rodadaFinal,
      rodadaAtual: mercado.rodada,
      times: Object.fromEntries(ids.map((id) => [id, { nome: cadastrados.get(id)!.nome, dono: cadastrados.get(id)!.dono, escudo: cadastrados.get(id)!.escudo ?? null }])),
      parciais,
      irregulares,
      ...montar((timeId, rodada) => fechadas.get(`${rodada}|${timeId}`)),
    };
  }

  // ---- Torneios guardados no motor: a vitrine ----

  #inscricoesAbertas(torneio: TorneioSalvo, mercado: Mercado): boolean {
    return mercado.rodada < torneio.rodadaInicial || (mercado.rodada === torneio.rodadaInicial && mercado.status === 'aberto');
  }

  #pedidoDe(torneio: TorneioSalvo, semente: string): PedidoDeTorneio {
    return {
      formato: torneio.formato,
      timeIds: torneio.timeIds,
      semente,
      rodadaInicial: torneio.rodadaInicial,
      ...(torneio.rodadas !== undefined ? { rodadas: torneio.rodadas } : {}),
      ...(torneio.returno ? { returno: true } : {}),
      ...(torneio.repescagem ? { repescagem: true } : {}),
      ...(torneio.rodadasDeGrupos !== undefined ? { rodadasDeGrupos: torneio.rodadasDeGrupos } : {}),
      ...(torneio.restricoes ? { restricoes: torneio.restricoes } : {}),
    };
  }

  #daVitrine(torneio: TorneioSalvo, mercado: Mercado): TorneioDaVitrine {
    const abertas = this.#inscricoesAbertas(torneio, mercado);
    const duracao = duracaoDoTorneio(torneio);
    const rodadaFinal = typeof duracao === 'number' ? torneio.rodadaInicial + duracao - 1 : null;
    return {
      torneio,
      inscricoesAbertas: abertas,
      rodadaFinal,
      ...(typeof duracao === 'string' ? { problema: duracao } : {}),
      situacao: abertas ? 'inscricoes' : rodadaFinal === null ? 'nao_formado' : mercado.rodada > rodadaFinal ? 'encerrado' : 'em_andamento',
    };
  }

  /** Torneios cujas regras de escalação ainda valem: com inscrição aberta ou em andamento. */
  async #torneiosEmVigor(mercado: Mercado): Promise<TorneioSalvo[]> {
    return (await this.#arm.torneios(this.competicao)).filter((t) => {
      const situacao = this.#daVitrine(t, mercado).situacao;
      return t.restricoes && (situacao === 'inscricoes' || situacao === 'em_andamento');
    });
  }

  /**
   * Os limites de escalação que valem para cada time agora: os gravados no
   * time e os dos torneios em vigor em que ele está inscrito; de cada regra,
   * o mais apertado. Time sem limite não aparece.
   */
  async limitesEmVigor(times: readonly Time[]): Promise<Map<string, LimitesDeEscalacao>> {
    const emVigor = await this.#torneiosEmVigor(await this.mercado());
    const limites = new Map<string, LimitesDeEscalacao>();
    for (const time of times) {
      const doTime = maisApertado([time.limites, ...emVigor.filter((t) => t.timeIds.includes(time.id)).map((t) => t.restricoes)]);
      if (doTime) limites.set(time.id, doTime);
    }
    return limites;
  }

  async #torneioSalvo(id: string): Promise<TorneioSalvo> {
    const torneio = await this.#arm.torneio(id);
    if (!torneio || torneio.competicao !== this.competicao) throw new ErroDeJogo('torneio_inexistente');
    return torneio;
  }

  /** Cria um torneio sem inscritos. A rodada de início precisa estar com a inscrição ainda aberta. */
  async criarTorneio(dados: DadosDoTorneio & Pick<TorneioSalvo, 'criadoPor'>): Promise<TorneioDaVitrine> {
    const mercado = await this.mercado();
    const torneio: TorneioSalvo = {
      id: randomUUID(),
      competicao: this.competicao,
      criadoPor: dados.criadoPor,
      criadoEm: new Date().toISOString(),
      timeIds: [],
      ...this.#definicao(dados, mercado),
    };
    await this.#arm.salvarTorneio(torneio);
    return this.#daVitrine(torneio, mercado);
  }

  /** A parte do torneio que o criador define, já conferida e só com os campos do formato. */
  #definicao(dados: DadosDoTorneio, mercado: Mercado): DadosDoTorneio {
    const definicao: DadosDoTorneio = {
      nome: dados.nome,
      ...(dados.descricao ? { descricao: dados.descricao } : {}),
      ...(dados.capa ? { capa: dados.capa } : {}),
      formato: dados.formato,
      rodadaInicial: dados.rodadaInicial,
      ...(dados.formato === 'valorizacao' ? { rodadas: dados.rodadas ?? 1 } : {}),
      ...(dados.formato === 'pontos_corridos' && dados.returno ? { returno: true } : {}),
      ...(dados.formato === 'mata_mata' && dados.repescagem ? { repescagem: true } : {}),
      ...(dados.formato === 'copa' ? { rodadasDeGrupos: dados.rodadasDeGrupos ?? RODADAS_DE_GRUPOS_PADRAO } : {}),
      ...(dados.restricoes && Object.keys(dados.restricoes).length > 0 ? { restricoes: dados.restricoes } : {}),
    };
    if (!this.#inscricoesAbertas({ ...definicao, timeIds: [] } as unknown as TorneioSalvo, mercado)) {
      throw new ErroDeJogo('torneio_invalido', ['A rodada de início já está com o mercado fechado.']);
    }
    const duracao = definicao.rodadas ?? definicao.rodadasDeGrupos ?? 1;
    if (!Number.isInteger(duracao) || duracao < 1 || duracao > MAXIMO_DE_RODADAS_DE_VALORIZACAO) {
      throw new ErroDeJogo('torneio_invalido', [`O número de rodadas vai de 1 a ${MAXIMO_DE_RODADAS_DE_VALORIZACAO}.`]);
    }
    return definicao;
  }

  /**
   * Edita o torneio. Nome, descrição e capa mudam a qualquer momento (texto
   * vazio tira a descrição ou a capa). Formato, rodadas e regras de escalação
   * só mudam com a inscrição aberta e nenhum time inscrito, para ninguém ter
   * entrado num torneio e ficar em outro.
   */
  async alterarTorneio(torneioId: string, mudancas: Partial<DadosDoTorneio>): Promise<TorneioDaVitrine> {
    const mercado = await this.mercado();
    const atual = await this.#torneioSalvo(torneioId);
    const { nome, descricao, capa, ...estrutura } = mudancas;
    const base = { id: atual.id, competicao: atual.competicao, criadoPor: atual.criadoPor, criadoEm: atual.criadoEm, timeIds: atual.timeIds, ...(atual.semente ? { semente: atual.semente } : {}) };
    let torneio: TorneioSalvo;
    if (Object.values(estrutura).some((v) => v !== undefined)) {
      if (!this.#inscricoesAbertas(atual, mercado) || atual.timeIds.length > 0) {
        throw new ErroDeJogo('torneio_invalido', ['Com times inscritos ou com a inscrição fechada, só dá para mudar nome, descrição e capa.']);
      }
      const definidas = Object.fromEntries(Object.entries(estrutura).filter(([, v]) => v !== undefined));
      // Regras: o que vier substitui as anteriores por inteiro.
      torneio = { ...base, ...this.#definicao({ ...atual, ...definidas }, mercado) };
    } else {
      torneio = atual;
    }
    if (nome !== undefined) torneio.nome = nome;
    for (const [campo, valor] of [['descricao', descricao], ['capa', capa]] as const) {
      if (valor === undefined) torneio[campo] = atual[campo];
      else torneio[campo] = valor;
      if (!torneio[campo]) delete torneio[campo];
    }
    await this.#arm.salvarTorneio(torneio);
    return this.#daVitrine(torneio, mercado);
  }

  async torneiosDaVitrine(): Promise<TorneioDaVitrine[]> {
    const mercado = await this.mercado();
    return (await this.#arm.torneios(this.competicao))
      .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm))
      .map((t) => this.#daVitrine(t, mercado));
  }

  /**
   * Inscreve o time, até o fechamento do mercado da rodada de início. Se o
   * torneio tem regras e o time já está escalado fora delas, recusa.
   */
  async inscreverNoTorneio(torneioId: string, timeId: string): Promise<TorneioDaVitrine> {
    const mercado = await this.mercado();
    const torneio = await this.#torneioSalvo(torneioId);
    const time = await this.time(timeId);
    if (!this.#inscricoesAbertas(torneio, mercado)) throw new ErroDeJogo('inscricoes_encerradas');
    if (!torneio.timeIds.includes(timeId)) {
      if (torneio.timeIds.length >= MAXIMO_DE_TIMES_NO_TORNEIO) throw new ErroDeJogo('torneio_invalido', ['O torneio está cheio.']);
      if (torneio.restricoes && time.escalacao) {
        const fora = await this.#foraDosLimites(time.escalacao, torneio.restricoes);
        if (fora.length > 0) throw new ErroDeJogo('escalacao_invalida', fora);
      }
      torneio.timeIds.push(timeId);
      await this.#arm.salvarTorneio(torneio);
    }
    return this.#daVitrine(torneio, mercado);
  }

  /**
   * Os times de um dono diante de um torneio: quais já estão inscritos e, dos outros, o que a escalação salva
   * de cada um descumpre das regras do torneio (vazio = pode se inscrever).
   */
  async timesDianteDoTorneio(torneioId: string, dono: string): Promise<{ time: Time; inscrito: boolean; fora: Irregularidade[]; custo: number | null }[]> {
    const torneio = await this.#torneioSalvo(torneioId);
    const times = await this.timesDoDono(dono);
    return Promise.all(
      times.map(async (time) => ({
        time,
        inscrito: torneio.timeIds.includes(time.id),
        fora: torneio.restricoes && time.escalacao ? await this.#foraDosLimites(time.escalacao, torneio.restricoes) : [],
        // Custo dos titulares pelos preços de quando a escalação foi salva; null sem escalação ou sem esses preços.
        custo: time.escalacao?.precos ? Math.round(time.escalacao.titulares.reduce((soma, id) => soma + (time.escalacao!.precos![id] ?? 0), 0) * 100) / 100 : null,
      })),
    );
  }

  async retirarDoTorneio(torneioId: string, timeId: string): Promise<TorneioDaVitrine> {
    const mercado = await this.mercado();
    const torneio = await this.#torneioSalvo(torneioId);
    if (!this.#inscricoesAbertas(torneio, mercado)) throw new ErroDeJogo('inscricoes_encerradas');
    torneio.timeIds = torneio.timeIds.filter((id) => id !== timeId);
    await this.#arm.salvarTorneio(torneio);
    return this.#daVitrine(torneio, mercado);
  }

  async excluirTorneio(torneioId: string): Promise<void> {
    await this.#torneioSalvo(torneioId);
    await this.#arm.excluirTorneio(torneioId);
  }

  /**
   * O torneio guardado, seus inscritos e, fechada a inscrição, a situação. É
   * no primeiro pedido depois do fechamento que a semente do sorteio é gerada.
   */
  async torneioDaVitrine(torneioId: string): Promise<
    TorneioDaVitrine & { inscritos: { timeId: string; nome: string; dono: string; escalado: boolean; escudo: EscudoDoTime | null }[]; andamento: SituacaoDoTorneio | null }
  > {
    const mercado = await this.mercado();
    const torneio = await this.#torneioSalvo(torneioId);
    const daVitrine = this.#daVitrine(torneio, mercado);
    const cadastrados = new Map((await this.#arm.times(this.competicao)).map((t) => [t.id, t]));
    const inscritos = torneio.timeIds.flatMap((id) => {
      const t = cadastrados.get(id);
      return t ? [{ timeId: id, nome: t.nome, dono: t.dono, escalado: t.escalacao !== null, escudo: t.escudo ?? null }] : [];
    });
    let andamento: SituacaoDoTorneio | null = null;
    if (daVitrine.situacao === 'em_andamento' || daVitrine.situacao === 'encerrado') {
      if (!torneio.semente) {
        torneio.semente = randomUUID();
        await this.#arm.salvarTorneio(torneio);
      }
      andamento = await this.torneio(this.#pedidoDe(torneio, torneio.semente));
    }
    return { ...daVitrine, inscritos, andamento };
  }

  /** Pontuações dos atletas numa rodada, ou null se ainda não há nenhuma. */
  pontuacoes(rodada: number): Promise<PontuacoesDaRodada | null> {
    return this.#arm.pontuacoes(this.competicao, rodada);
  }

  /** As rodadas em que o time esteve escalado, da primeira à mais recente, com a pontuação de cada uma. */
  async historicoDoTime(timeId: string): Promise<{ rodada: number; total: number; definitiva: boolean }[]> {
    await this.time(timeId);
    const mercado = await this.mercado();
    const historico: { rodada: number; total: number; definitiva: boolean }[] = [];
    for (let rodada = 1; rodada <= mercado.rodada; rodada++) {
      const congelada = await this.#arm.escalacaoDaRodada(this.competicao, rodada, timeId);
      if (!congelada) continue;
      const pontuacao = await this.pontuacaoDoTime(timeId, rodada);
      historico.push({ rodada, total: pontuacao.total, definitiva: pontuacao.definitiva });
    }
    return historico;
  }

  /** A escalação com que o time entrou na rodada, congelada no fechamento do mercado. */
  async escalacaoDaRodada(timeId: string, rodada: number): Promise<EscalacaoDaRodada['escalacao']> {
    const congelada = await this.#arm.escalacaoDaRodada(this.competicao, rodada, timeId);
    if (!congelada) throw new ErroDeJogo('sem_escalacao_na_rodada');
    return congelada.escalacao;
  }

  /** Pontuação do time numa rodada: parcial enquanto a rodada corre, definitiva depois de fechada. */
  async pontuacaoDoTime(timeId: string, rodada: number): Promise<PontuacaoDoTime & { definitiva: boolean }> {
    const congelada = await this.#arm.escalacaoDaRodada(this.competicao, rodada, timeId);
    if (!congelada) throw new ErroDeJogo('sem_escalacao_na_rodada');
    if (congelada.pontuacao) return { ...congelada.pontuacao, definitiva: true };
    const pontuacoes = await this.#arm.pontuacoes(this.competicao, rodada);
    return { ...pontuarTime(congelada.escalacao, desempenhos(pontuacoes?.atletas ?? {})), definitiva: false };
  }

  /**
   * Fecha a rodada: pontuação definitiva dos times, valorização dos atletas,
   * patrimônio dos times e reabertura do mercado para a rodada seguinte.
   * Repetir a chamada depois de uma falha não aplica nada duas vezes.
   */
  async fecharRodada(): Promise<{ rodada: number; timesPontuados: number; atletasComNovoPreco: number }> {
    const mercado = await this.mercado();
    if (mercado.status !== 'fechado') throw new ErroDeJogo('mercado_aberto');
    const rodada = mercado.rodada;
    const pontuacoes = await this.#arm.pontuacoes(this.competicao, rodada);
    if (!pontuacoes?.completa) throw new ErroDeJogo('rodada_incompleta');
    const desempenho = desempenhos(pontuacoes.atletas);

    // 1. Pontuação definitiva de cada time.
    const congeladas = await this.#arm.escalacoesDaRodada(this.competicao, rodada);
    for (const congelada of congeladas) congelada.pontuacao = pontuarTime(congelada.escalacao, desempenho);
    await this.#arm.salvarEscalacoesDaRodada(congeladas);

    // 2. Valorização. A variação fica gravada no atleta, com a rodada em que foi aplicada.
    const atletas = await this.atletas();
    const alterados: AtletaDoMercado[] = [];
    for (const atleta of atletas) {
      if (atleta.rodadaAplicada >= rodada) continue;
      const feito = pontuacoes.atletas[atleta.id];
      const entrou = feito?.entrouEmCampo === true;
      atleta.variacao = variacaoDePreco({
        pontos: feito?.pontos ?? 0,
        pontosDoJogoAnterior: atleta.ultimaPontuacao,
        precoAntes: atleta.preco,
        jogosAntes: atleta.jogos,
        entrouEmCampo: entrou,
      });
      atleta.preco = arredondar(atleta.preco + atleta.variacao);
      if (entrou) {
        atleta.jogos += 1;
        atleta.somaDePontos = arredondar(atleta.somaDePontos + feito!.pontos);
        atleta.media = arredondar(atleta.somaDePontos / atleta.jogos);
        atleta.ultimaPontuacao = feito!.pontos;
      }
      atleta.rodadaAplicada = rodada;
      alterados.push(atleta);
    }
    await this.#arm.salvarAtletas(alterados);

    // 3. Patrimônio e pontos: cada time ganha ou perde a variação dos titulares que escalou.
    const variacao = new Map(atletas.map((a) => [a.id, a.rodadaAplicada === rodada ? a.variacao : 0]));
    const titularesPorTime = new Map(congeladas.map((c) => [c.timeId, c.escalacao.titulares.map((t) => t.id)]));
    const pontosPorTime = new Map(congeladas.map((c) => [c.timeId, c.pontuacao?.total ?? 0]));
    const times = (await this.#arm.times(this.competicao)).filter((time) => time.rodadaAplicada < rodada);
    for (const time of times) {
      const ganho = (titularesPorTime.get(time.id) ?? []).reduce((soma, id) => soma + (variacao.get(id) ?? 0), 0);
      time.patrimonio = arredondar(time.patrimonio + ganho);
      time.pontos = arredondar((time.pontos ?? 0) + (pontosPorTime.get(time.id) ?? 0));
      time.rodadaAplicada = rodada;
    }
    await this.#arm.salvarTimes(times);
    // O ganho de cada time na rodada fica guardado, para a classificação por valorização num período.
    for (const congelada of congeladas) {
      congelada.valorizacao = arredondar(congelada.escalacao.titulares.reduce((soma, t) => soma + (variacao.get(t.id) ?? 0), 0));
    }
    await this.#arm.salvarEscalacoesDaRodada(congeladas);

    // 4. A rodada vira definitiva e o mercado reabre.
    await this.#arm.salvarPontuacoes({ ...pontuacoes, definitiva: true });
    await this.#arm.salvarMercado({ competicao: this.competicao, rodada: rodada + 1, status: 'aberto' });
    return { rodada, timesPontuados: congeladas.length, atletasComNovoPreco: alterados.filter((a) => a.variacao !== 0).length };
  }

  /** Troca os identificadores da escalação por posição e preço atuais do mercado. */
  /** Confere a escalação salva com os limites, pelos preços de quando foi salva. */
  async #foraDosLimites(salva: EscalacaoSalva, limites: LimitesDeEscalacao): Promise<Irregularidade[]> {
    const ids = [...salva.titulares, ...(salva.reservas ?? [])];
    const atletas = new Map((await this.#arm.atletasPorId(this.competicao, ids)).map((a) => [a.id, a]));
    const daTabela = (id: string) => {
      const atleta = atletas.get(id);
      return { id, posicao: atleta?.posicao ?? ('mei' as Posicao), preco: salva.precos?.[id] ?? atleta?.preco ?? 0 };
    };
    const escalacao: Escalacao = { esquema: salva.esquema, titulares: salva.titulares.map(daTabela), capitaoId: salva.capitaoId, reservas: (salva.reservas ?? []).map(daTabela), reservaDeLuxoId: salva.reservaDeLuxoId };
    return irregularidades(escalacao, limites, (id) => atletas.get(id)?.clubeId);
  }

  async #resolver(pedido: EscalacaoSalva): Promise<Escalacao> {
    const reservas = pedido.reservas ?? [];
    const ids = [...new Set([...pedido.titulares, ...reservas])];
    const encontrados = new Map((await this.#arm.atletasPorId(this.competicao, ids)).map((a) => [a.id, a]));
    const faltando = ids.filter((id) => !encontrados.has(id));
    if (faltando.length > 0) throw new ErroDeJogo('atleta_inexistente', faltando);
    const inativos = ids.filter((id) => encontrados.get(id)!.inativo);
    if (inativos.length > 0) throw new ErroDeJogo('atleta_inativo', inativos);
    const daTabela = (id: string) => {
      const atleta = encontrados.get(id)!;
      return { id, posicao: atleta.posicao, preco: atleta.preco };
    };
    return {
      esquema: pedido.esquema,
      titulares: pedido.titulares.map(daTabela),
      capitaoId: pedido.capitaoId,
      reservas: reservas.map(daTabela),
      reservaDeLuxoId: pedido.reservaDeLuxoId,
    };
  }
}

/** De cada regra, o limite mais apertado; undefined se não há nenhum. */
function maisApertado(lista: readonly (LimitesDeEscalacao | undefined)[]): LimitesDeEscalacao | undefined {
  const limites: LimitesDeEscalacao = {};
  for (const l of lista) {
    for (const campo of ['tetoDeCusto', 'maximoPorClube', 'precoMaximoPorAtleta'] as const) {
      if (l?.[campo] !== undefined) limites[campo] = Math.min(limites[campo] ?? Infinity, l[campo]);
    }
  }
  return Object.keys(limites).length > 0 ? limites : undefined;
}

/** Quantas rodadas o torneio dura com os inscritos de agora, ou por que o formato não fecha. */
export function duracaoDoTorneio(t: Pick<TorneioSalvo, 'formato' | 'timeIds' | 'rodadas' | 'returno' | 'rodadasDeGrupos'>): number | string {
  const n = t.timeIds.length;
  try {
    if (t.formato === 'valorizacao') {
      if (n < 2) throw new Error('O torneio de valorização precisa de pelo menos 2 times.');
      return t.rodadas ?? 1;
    }
    if (t.formato === 'mata_mata') {
      sortearChave(t.timeIds, 'x');
      return fasesDoMataMata(n);
    }
    if (t.formato === 'pontos_corridos') {
      sortearTabela(t.timeIds, 'x', t.returno ?? false);
      return rodadasDosPontosCorridos(n, t.returno ?? false);
    }
    sortearCopa(t.timeIds, 'x');
    return rodadasDaCopa(n, t.rodadasDeGrupos ?? RODADAS_DE_GRUPOS_PADRAO);
  } catch (erro) {
    return erro instanceof Error ? erro.message : String(erro);
  }
}

function desempenhos(atletas: Record<string, PontuacaoDoAtleta>): Map<string, DesempenhoNaRodada> {
  return new Map(Object.entries(atletas).map(([id, a]) => [id, { pontos: a.pontos, entrouEmCampo: a.entrouEmCampo }]));
}
