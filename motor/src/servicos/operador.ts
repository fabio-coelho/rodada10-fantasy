import { desfalquesDasPartidas, papeisDasPartidas, pontuarPartidas, provaveisDasPartidas, type PartidaPontuada } from '../ingestao/rodada.ts';
import { precoDeEntrada } from '../regras/preco-inicial.ts';
import type { Posicao } from '../regras/tipos.ts';
import type { Jogo } from './jogo.ts';

/** De onde vêm as partidas de uma rodada, no formato bruto do provedor. */
export interface FonteDePartidas {
  partidasDaRodada(numero: number): Promise<any[]>;
  /** Elenco atual (sem técnico) dos clubes dados. Opcional: sem isso o mercado só cresce pelas súmulas. */
  elencos?(clubeIds: readonly string[]): Promise<Array<{ id: string; nome: string; clubeId: string; posicao: Posicao }>>;
}

export type AcaoDoPasso =
  | 'sem_partidas' // o provedor não tem partidas para a rodada do mercado
  | 'aguardando' // mercado aberto, primeira partida ainda não começou
  | 'parciais' // mercado fechado, pontuações atualizadas
  | 'rodada_fechada'; // pontuação definitiva, valorização aplicada, mercado reaberto

export interface ResultadoDoPasso {
  acao: AcaoDoPasso;
  rodada: number;
  /** Verdadeiro se este passo foi o que fechou o mercado. */
  fechouMercado: boolean;
  partidas: PartidaPontuada[];
  /** Partidas remarcadas para muito depois do início da rodada, tratadas como adiadas. */
  partidasForaDaJanela: string[];
  /** Atletas que estrearam na rodada e entraram no mercado no fechamento. */
  atletasIncluidos: number;
  /** Atletas do mercado que jogaram a rodada por outro clube e passaram a ser dele. */
  atletasTransferidos: number;
  /** Técnicos que mudaram de situação no fechamento (saíram do clube ou voltaram). */
  tecnicosAlterados: number;
  /**
   * Acerto do mercado pelos elencos dos clubes, feito no fechamento da rodada.
   * Nulo se não foi feito (fora do fechamento, fonte sem elencos ou consulta que falhou).
   */
  elencos: { incluidos: number; transferidos: number; foraDoElenco: number } | null;
  /** Início da primeira partida da rodada. */
  primeiraPartida: Date | null;
  /** A partir de quando a rodada pode ser fechada, se todas as partidas estiverem encerradas. */
  fechamentoApos: Date | null;
}

const DURACAO_DA_PARTIDA_MS = 2 * 60 * 60 * 1000;
/** O mercado fecha um minuto antes do início da primeira partida. */
const ANTECEDENCIA_DO_FECHAMENTO_MS = 60 * 1000;
/**
 * Uma rodada cabe em poucos dias. Partida marcada para mais de 5 dias depois da
 * primeira foi remarcada: não conta para a rodada nem segura o fechamento.
 */
const JANELA_DA_RODADA_MS = 5 * 24 * 60 * 60 * 1000;

const inicioDe = (partida: any): number =>
  partida.starting_at_timestamp ? partida.starting_at_timestamp * 1000 : Date.parse(`${partida.starting_at}Z`);

/**
 * Um passo do ciclo da rodada. Olha o estado do jogo e o do provedor e faz o
 * que estiver na hora de fazer, uma coisa de cada vez:
 *
 *   mercado aberto, a 1 minuto da primeira partida -> fecha o mercado
 *   mercado fechado                              -> atualiza as pontuações
 *   todas encerradas e passado o prazo de espera -> fecha a rodada
 *
 * Pode ser repetido à vontade e em qualquer intervalo: não guarda nada fora do
 * armazenamento do jogo, e repetir depois de uma falha não aplica nada em dobro.
 */
export async function passo(opcoes: {
  jogo: Jogo;
  fonte: FonteDePartidas;
  agora?: Date;
  /** Tempo entre o fim da última partida e o fechamento, para correções do provedor. */
  esperaMs: number;
}): Promise<ResultadoDoPasso> {
  const { jogo, fonte, esperaMs } = opcoes;
  const agora = (opcoes.agora ?? new Date()).getTime();
  const mercado = await jogo.mercado();
  const todas = await fonte.partidasDaRodada(mercado.rodada);
  const limite = Math.min(...todas.map(inicioDe)) + JANELA_DA_RODADA_MS;
  const brutas = todas.filter((p) => inicioDe(p) <= limite);
  // Clubes e tabela da rodada ficam guardados desde antes do primeiro jogo, para as telas.
  const clubes = new Map<string, { id: string; nome: string; abreviacao: string; escudo: string }>();
  for (const clube of todas.flatMap((p) => p.participants ?? [])) {
    clubes.set(String(clube.id), {
      id: String(clube.id),
      nome: String(clube.name ?? ''),
      abreviacao: String(clube.short_code ?? ''),
      escudo: String(clube.image_path ?? ''),
    });
  }
  await jogo.registrarClubes([...clubes.values()]);
  // Lesionados e suspensos da rodada, para o usuário ver no mercado antes de escalar.
  await jogo.definirStatus(desfalquesDasPartidas(brutas));
  // Titular ou reserva no último jogo do clube. Vale a escalação desta rodada assim que é
  // divulgada; enquanto ninguém tem papel (mercado recém-aberto), busca os da rodada anterior.
  if (mercado.rodada > 1 && !(await jogo.atletas()).some((a) => a.ultimoJogo)) {
    await jogo.definirUltimoJogo(papeisDasPartidas(await fonte.partidasDaRodada(mercado.rodada - 1)));
  }
  await jogo.definirUltimoJogo(papeisDasPartidas(brutas));
  // Os onze que o provedor prevê para cada clube nesta rodada (ou já confirmou).
  await jogo.definirProvaveis(provaveisDasPartidas(brutas));
  const guardarPartidas = (pontuadas: readonly PartidaPontuada[]) =>
    jogo.registrarPartidas(mercado.rodada, [
      ...pontuadas.map((p) => ({
        id: p.id,
        mandanteId: p.mandanteId,
        visitanteId: p.visitanteId,
        golsMandante: p.golsMandante,
        golsVisitante: p.golsVisitante,
        inicio: new Date(`${p.inicio.replace(' ', 'T')}Z`).toISOString(),
        estado: p.estado,
        encerrada: p.encerrada,
        semEfeito: p.semEfeito,
      })),
    ]);

  const base = {
    rodada: mercado.rodada,
    fechouMercado: false,
    partidas: [],
    partidasForaDaJanela: todas.filter((p) => inicioDe(p) > limite).map((p) => String(p.name ?? p.id)),
    atletasIncluidos: 0,
    atletasTransferidos: 0,
    tecnicosAlterados: 0,
    elencos: null,
    primeiraPartida: null,
    fechamentoApos: null,
  };
  if (brutas.length === 0) return { ...base, acao: 'sem_partidas' };

  const inicios = brutas.map(inicioDe);
  const primeiraPartida = new Date(Math.min(...inicios));
  const fechamentoApos = new Date(Math.max(...inicios) + DURACAO_DA_PARTIDA_MS + esperaMs);

  let fechouMercado = false;
  if (mercado.status === 'aberto') {
    if (agora < primeiraPartida.getTime() - ANTECEDENCIA_DO_FECHAMENTO_MS) {
      await guardarPartidas(pontuarPartidas(brutas).partidas);
      return { ...base, acao: 'aguardando', primeiraPartida, fechamentoApos };
    }
    await jogo.fecharMercado();
    fechouMercado = true;
  }

  // As posições que valem são as do mercado do jogo, não as que o provedor informa na partida.
  const mercadoDeAtletas = await jogo.atletas();
  const pontuada = pontuarPartidas(brutas, mercadoDeAtletas);
  await jogo.registrarPontuacoes(
    pontuada.atletas.map((a) => ({ id: a.id, pontos: a.pontuacao, entrouEmCampo: a.entrouEmCampo, scouts: a.scouts })),
    pontuada.completa,
  );
  await guardarPartidas(pontuada.partidas);
  const resultado = { ...base, fechouMercado, partidas: pontuada.partidas, primeiraPartida, fechamentoApos };

  if (pontuada.completa && agora >= fechamentoApos.getTime()) {
    await jogo.fecharRodada();
    // Quem apareceu nas partidas e não estava no mercado entra agora, para a rodada seguinte.
    const noMercado = new Set(mercadoDeAtletas.map((a) => a.id));
    const atletasIncluidos = await jogo.incluirAtletas(
      pontuada.atletas
        .filter((a) => !noMercado.has(a.id))
        .map((a) => {
          const jogos = a.entrouEmCampo ? 1 : 0;
          const desempenho = { jogos, media: jogos ? a.pontuacao : 0, ultimaPontuacao: jogos ? a.pontuacao : 0 };
          return { id: a.id, nome: a.apelido, clubeId: a.clubeId, posicao: a.posicao, preco: precoDeEntrada(desempenho), ...desempenho };
        }),
    );
    // Quem estava na partida por um clube diferente do que tem no mercado foi transferido.
    const atletasTransferidos = await jogo.definirClubes(
      new Map(pontuada.atletas.filter((a) => noMercado.has(a.id)).map((a) => [a.id, a.clubeId])),
    );
    // Técnico do mercado cujo clube jogou a rodada com outro no banco deixou o clube.
    const tecnicosDaRodada = new Map<string, Set<string>>();
    for (const a of pontuada.atletas) {
      if (a.posicao === 'tec') tecnicosDaRodada.set(a.clubeId, (tecnicosDaRodada.get(a.clubeId) ?? new Set()).add(a.id));
    }
    const situacoes = new Map<string, boolean>();
    for (const a of await jogo.atletas()) {
      const doClube = tecnicosDaRodada.get(a.clubeId);
      if (a.posicao === 'tec' && doClube) situacoes.set(a.id, !doClube.has(a.id));
    }
    const tecnicosAlterados = await jogo.definirInativos(situacoes);
    // Por fim, os elencos: quem falta entra, quem trocou de clube sem jogar é acertado e quem
    // saiu fica marcado. Se a consulta falhar a rodada já está fechada; fica para a próxima.
    let elencos: ResultadoDoPasso['elencos'] = null;
    if (fonte.elencos) {
      try {
        const clubeIds = [...clubes.keys()];
        const semJogo = { jogos: 0, media: 0, ultimaPontuacao: 0 };
        const elenco = (await fonte.elencos(clubeIds)).map((a) => ({ ...a, preco: precoDeEntrada(semJogo), ...semJogo }));
        if (elenco.length > 0) elencos = await jogo.sincronizarElencos(elenco, clubeIds);
      } catch {
        elencos = null;
      }
    }
    return { ...resultado, atletasIncluidos, atletasTransferidos, tecnicosAlterados, elencos, acao: 'rodada_fechada' };
  }
  return { ...resultado, acao: 'parciais' };
}
