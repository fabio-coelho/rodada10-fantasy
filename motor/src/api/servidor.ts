import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { ETIQUETAS_DE_TIME, FORMATOS_DE_ESCUDO, PADROES_DE_ESCUDO, SIMBOLOS_DE_ESCUDO, type AtletaDoMercado, type EscudoDoTime, type EtiquetaDeTime, type LimitesDeEscalacao, type Time } from '../armazenamento/armazenamento.ts';
import { ESQUEMAS } from '../regras/escalacao.ts';
import type { Posicao } from '../regras/tipos.ts';
import { minimoParaValorizar } from '../regras/valorizacao.ts';
import type { Duelo, Linha, SituacaoDaChave } from '../regras/torneios.ts';
import {
  ErroDeJogo,
  MAXIMO_DE_TIMES_NO_TORNEIO,
  type CodigoDeErro,
  type DadosDoTorneio,
  type FormatoDeTorneio,
  type Jogo,
  type RestricoesDoTorneio,
  type SituacaoDoTorneio,
  type TorneioDaVitrine,
} from '../servicos/jogo.ts';

/**
 * API HTTP do motor, para ser chamada pelo servidor do Rodada10 (não pelo
 * navegador): confia no "dono" informado. Com uma chave configurada, toda
 * chamada precisa trazer "Authorization: Bearer <chave>"; sem chave, só deve
 * ser exposta na própria máquina.
 * Os nomes dos campos seguem o formato que o site já consumia.
 *
 *   GET  /mercado/status
 *   GET  /atletas/mercado
 *   GET  /atletas/pontuados            (rodada em andamento ou ?rodada=N)
 *   GET  /clubes
 *   GET  /partidas                     (rodada do mercado ou ?rodada=N)
 *   GET  /ranking?times=a,b,c          classificação de um grupo de times (os inscritos de um torneio)
 *   GET  /ranking?dono=X               classificação dos times de um dono
 *                                      (rodada em andamento ou última fechada, ou &rodada=N)
 *   GET  /ranking?...&de=N&ate=M       classificação num período de rodadas, com pontos e valorização
 *                                      somados; &criterio=pontos (padrão) ou valorizacao
 *   GET  /esquemas
 *   GET  /times?dono=X
 *   (escudo, em POST e PATCH /times: { formato, padrao, simbolo, cores: [fundo, detalhe, simbolo] em "#rrggbb" }; null tira)
 *   POST /times                        { dono, nome, etiqueta?, escudo? }   etiqueta: valorizacao | tiro_curto | regular
 *   PATCH /times/:id                   { nome?, etiqueta?, limites? }   etiqueta null tira a etiqueta; limites são as regras
 *                                      do torneio em que o time se inscreve (null tira): se o time já está escalado
 *                                      fora delas, a resposta é 422 escalacao_invalida e nada muda
 *   GET  /times/:id
 *   PUT  /times/:id/escalacao          { esquema, titulares, capitao_id, reservas?, reserva_de_luxo_id? }
 *   GET  /times/:id/rodadas            rodadas em que o time esteve escalado, com a pontuação de cada uma
 *   GET  /times/:id/rodadas/:rodada
 *
 * Torneios guardados no motor (a vitrine da tela de teste; o site pode usar os seus e só pedir /torneios/situacao):
 *   GET    /torneios                          todos, com situação: inscricoes | em_andamento | encerrado | nao_formado
 *   POST   /torneios                          { nome, descricao?, capa? (data:image/..., até 80 mil caracteres), criado_por, formato, rodada_inicial, rodadas?, returno?, repescagem?,
 *                                               rodadas_de_grupos?, restricoes? }   formato: mata_mata | pontos_corridos | copa | valorizacao
 *   PATCH  /torneios/:id                      os mesmos campos da criação, só os que mudam. Nome, descrição e capa
 *                                             mudam sempre (texto vazio tira descrição ou capa); o resto, só com a
 *                                             inscrição aberta e nenhum time inscrito (senão 422 torneio_invalido)
 *   GET    /torneios/:id[?dono=]              definição, inscritos e, fechada a inscrição, o andamento; com dono,
 *                                             meus_times[{ time_id, nome, inscrito, escalado, etiqueta, custo, fora_das_regras[] }]
 *   DELETE /torneios/:id
 *   POST   /torneios/:id/inscricoes           { time_id }   até o fechamento do mercado da rodada de início; 422 se o
 *                                             time já está escalado fora das regras do torneio
 *   DELETE /torneios/:id/inscricoes/:time_id
 *
 * Fechar mercado e fechar rodada não ficam na API: são tarefas agendadas.
 */

export const POSICAO_ID: Record<Posicao, number> = { gol: 1, lat: 2, zag: 3, mei: 4, ata: 5, tec: 6 };
const STATUS_DO_MERCADO = { aberto: 1, fechado: 2 } as const;

const HTTP_DO_ERRO: Record<CodigoDeErro, number> = {
  temporada_nao_aberta: 409,
  mercado_fechado: 409,
  mercado_aberto: 409,
  rodada_incompleta: 409,
  time_inexistente: 404,
  sem_escalacao_na_rodada: 404,
  atleta_inexistente: 422,
  atleta_inativo: 422,
  escalacao_invalida: 422,
  torneio_invalido: 422,
  torneio_inexistente: 404,
  inscricoes_encerradas: 409,
};

const MAXIMO_DA_DESCRICAO = 2000;
const MAXIMO_DA_CAPA = 80_000;
const FORMATOS_DE_TORNEIO: readonly FormatoDeTorneio[] = ['mata_mata', 'pontos_corridos', 'copa', 'valorizacao'];

const dueloDaApi = (d: Duelo) => ({
  // null numa das posições é folga; ausente é "a definir pelo duelo anterior".
  a: d.a,
  b: d.b,
  pontos_a: d.pontosA ?? null,
  pontos_b: d.pontosB ?? null,
  vencedor: d.vencedor ?? null,
  criterio: d.criterio ?? null,
});
const chaveDaApi = (chave: SituacaoDaChave) => ({
  vice: chave.vice ?? null,
  fases: chave.fases.map((f) => ({ rodada: f.rodada, duelos: f.duelos.map(dueloDaApi) })),
});
/** Regras de escalação do torneio vindas do pedido: números positivos, ou ausentes. */
function restricoesDoTorneio(valor: unknown, campo = 'restricoes'): RestricoesDoTorneio {
  if (valor === undefined || valor === null) return {};
  if (typeof valor !== 'object' || Array.isArray(valor)) throw new ErroHttp(400, `campo_invalido: ${campo}`);
  const bruto = valor as Record<string, unknown>;
  const restricoes: RestricoesDoTorneio = {};
  const campos = [['teto_de_custo', 'tetoDeCusto'], ['maximo_por_clube', 'maximoPorClube'], ['preco_maximo_por_atleta', 'precoMaximoPorAtleta']] as const;
  for (const [daApi, interno] of campos) {
    if (bruto[daApi] === undefined || bruto[daApi] === null) continue;
    const numero = Number(bruto[daApi]);
    if (!Number.isFinite(numero) || numero <= 0) throw new ErroHttp(400, `campo_invalido: ${campo}.${daApi}`);
    restricoes[interno] = numero;
  }
  return restricoes;
}
const situacaoDaApi = (t: SituacaoDoTorneio) => ({
  formato: t.formato,
  rodada_inicial: t.rodadaInicial,
  rodada_final: t.rodadaFinal,
  rodada_atual: t.rodadaAtual,
  campeao: t.campeao ?? null,
  times: t.times,
  parciais: t.parciais,
  ...(t.rodadasDeGrupos ? { rodadas_de_grupos: t.rodadasDeGrupos } : {}),
  ...(t.grupos
    ? {
        grupos: t.grupos.map((g) => ({
          times: g.timeIds,
          completa: g.classificacao.completa,
          classificacao: g.classificacao.linhas.map(linhaDaApi),
          ...(g.pontosPorRodada ? { pontos_por_rodada: g.pontosPorRodada } : {}),
          jogos: g.jogos.map((j) => ({ rodada: j.rodada, a: j.a, b: j.b, pontos_a: j.pontosA ?? null, pontos_b: j.pontosB ?? null })),
        })),
      }
    : {}),
  irregulares: t.irregulares,
  ...(t.mataMata ? { mata_mata: chaveDaApi(t.mataMata) } : {}),
  // Ausente: o torneio não tem repescagem. null: ela espera o fim da primeira fase.
  ...(t.repescagem !== undefined ? { repescagem: t.repescagem && { campeao: t.repescagem.campeao ?? null, ...chaveDaApi(t.repescagem) } } : {}),
  ...(t.valorizacao
    ? { valorizacao: t.valorizacao.map((l, i) => ({ posicao: i + 1, time_id: l.timeId, valorizacao: l.valorizacao, pontos: l.pontos, por_rodada: l.porRodada })) }
    : {}),
});
const limitesDaApi = (l: LimitesDeEscalacao | undefined) =>
  l ? { teto_de_custo: l.tetoDeCusto ?? null, maximo_por_clube: l.maximoPorClube ?? null, preco_maximo_por_atleta: l.precoMaximoPorAtleta ?? null } : null;
const torneioDaApi = (v: TorneioDaVitrine) => ({
  torneio_id: v.torneio.id,
  nome: v.torneio.nome,
  criado_por: v.torneio.criadoPor,
  descricao: v.torneio.descricao ?? null,
  capa: v.torneio.capa ?? null,
  formato: v.torneio.formato,
  rodada_inicial: v.torneio.rodadaInicial,
  // null enquanto o número de inscritos não fecha o formato; "problema" diz por quê.
  rodada_final: v.rodadaFinal,
  problema: v.problema ?? null,
  rodadas: v.torneio.rodadas ?? null,
  returno: v.torneio.returno ?? false,
  repescagem: v.torneio.repescagem ?? false,
  rodadas_de_grupos: v.torneio.rodadasDeGrupos ?? null,
  restricoes: limitesDaApi(v.torneio.restricoes),
  times: v.torneio.timeIds,
  inscricoes_abertas: v.inscricoesAbertas,
  // inscricoes | em_andamento | encerrado | nao_formado
  situacao: v.situacao,
});
/**
 * A definição do torneio vinda do pedido. Na criação, nome, formato e rodada
 * de início são obrigatórios; na edição (parcial) só entra o que veio.
 */
function dadosDoTorneio(corpo: Record<string, unknown>, parcial: boolean): Partial<DadosDoTorneio> {
  const veio = (campo: string) => corpo[campo] !== undefined && corpo[campo] !== null;
  const dados: Partial<DadosDoTorneio> = {};
  if (!parcial || veio('nome')) dados.nome = texto(corpo.nome, 'nome').slice(0, 60);
  if (corpo.descricao !== undefined) {
    const descricao = corpo.descricao ?? '';
    if (typeof descricao !== 'string' || descricao.length > MAXIMO_DA_DESCRICAO) throw new ErroHttp(400, 'campo_invalido: descricao');
    dados.descricao = descricao.trim();
  }
  if (corpo.capa !== undefined) {
    const capa = corpo.capa ?? '';
    // A capa vem pronta da tela, já reduzida: só imagem embutida e pequena.
    if (typeof capa !== 'string' || capa.length > MAXIMO_DA_CAPA || (capa !== '' && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(capa))) {
      throw new ErroHttp(400, 'campo_invalido: capa');
    }
    dados.capa = capa;
  }
  if (!parcial || veio('formato')) {
    if (!FORMATOS_DE_TORNEIO.includes(corpo.formato as FormatoDeTorneio)) throw new ErroHttp(400, 'campo_invalido: formato');
    dados.formato = corpo.formato as FormatoDeTorneio;
  }
  const inteiro = (campo: string): number => {
    const numero = Number(corpo[campo]);
    if (!Number.isInteger(numero) || numero < 1) throw new ErroHttp(400, `campo_invalido: ${campo}`);
    return numero;
  };
  if (!parcial || veio('rodada_inicial')) dados.rodadaInicial = inteiro('rodada_inicial');
  if (veio('rodadas')) dados.rodadas = inteiro('rodadas');
  if (veio('rodadas_de_grupos')) dados.rodadasDeGrupos = inteiro('rodadas_de_grupos');
  if (corpo.returno !== undefined) dados.returno = corpo.returno === true;
  if (corpo.repescagem !== undefined) dados.repescagem = corpo.repescagem === true;
  // Na edição, restricoes: null tira as regras.
  if (corpo.restricoes !== undefined) dados.restricoes = restricoesDoTorneio(corpo.restricoes);
  return dados;
}
const linhaDaApi = (l: Linha, i: number) => ({
  posicao: i + 1,
  time_id: l.timeId,
  pontos: l.pontos,
  jogos: l.jogos,
  vitorias: l.vitorias,
  empates: l.empates,
  derrotas: l.derrotas,
  soma: l.soma,
});

class ErroHttp extends Error {
  readonly status: number;
  constructor(status: number, mensagem: string) {
    super(mensagem);
    this.status = status;
  }
}

const atletaDoMercado = (a: AtletaDoMercado) => ({
  atleta_id: a.id,
  apelido: a.nome,
  clube_id: a.clubeId,
  posicao_id: POSICAO_ID[a.posicao],
  preco_num: a.preco,
  variacao_num: a.variacao,
  media_num: a.media,
  jogos_num: a.jogos,
  pontos_num: a.ultimaPontuacao,
  // Pontuação a partir da qual o atleta valoriza na próxima rodada que jogar.
  minimo_para_valorizar: minimoParaValorizar({ pontosDoJogoAnterior: a.ultimaPontuacao, precoAntes: a.preco, jogosAntes: a.jogos }),
  inativo: a.inativo ?? false,
  // Papel no último jogo do clube: 'titular', 'reserva' ou null (não relacionado).
  ultimo_jogo: a.ultimoJogo ?? null,
  // Entre os onze previstos pelo provedor para a rodada: true, false, ou null se o clube não tem previsão.
  provavel: a.provavel ?? null,
  // Sem desfalque informado, quem não consta no elenco do clube aparece como indisponível.
  status: a.status?.tipo ?? (a.foraDoElenco ? 'indisponivel' : null),
  status_motivo: a.status?.motivo ?? (a.foraDoElenco ? 'Fora do elenco atual do clube' : null),
  status_ate: a.status?.ate ?? null,
});

const timeDaApi = (t: Time, limites: LimitesDeEscalacao | undefined = t.limites) => ({
  time_id: t.id,
  dono: t.dono,
  nome: t.nome,
  etiqueta: t.etiqueta ?? null,
  escudo: t.escudo ?? null,
  // Limites de escalação vindos dos torneios do time, ou null.
  // Os gravados no time e os dos torneios em vigor em que ele está inscrito; de cada regra, o mais apertado.
  limites: limitesDaApi(limites),
  patrimonio: t.patrimonio,
  escalacao: t.escalacao && {
    esquema: t.escalacao.esquema,
    titulares: t.escalacao.titulares,
    capitao_id: t.escalacao.capitaoId,
    reservas: t.escalacao.reservas,
    reserva_de_luxo_id: t.escalacao.reservaDeLuxoId ?? null,
  },
});

async function corpoJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const partes: Buffer[] = [];
  let tamanho = 0;
  for await (const parte of req) {
    tamanho += parte.length;
    if (tamanho > 100_000) throw new ErroHttp(413, 'corpo_grande_demais');
    partes.push(parte);
  }
  try {
    const corpo = JSON.parse(Buffer.concat(partes).toString('utf8'));
    if (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) return corpo;
  } catch {
    // cai no erro abaixo
  }
  throw new ErroHttp(400, 'json_invalido');
}

const texto = (valor: unknown, campo: string): string => {
  if (typeof valor !== 'string' || valor.trim() === '' || valor.length > 200) throw new ErroHttp(400, `campo_invalido: ${campo}`);
  return valor.trim();
};
const escudoValido = (valor: unknown): EscudoDoTime => {
  const e = valor as Partial<EscudoDoTime> | null;
  const ok =
    typeof e === 'object' && e !== null &&
    FORMATOS_DE_ESCUDO.includes(e.formato as never) && PADROES_DE_ESCUDO.includes(e.padrao as never) && SIMBOLOS_DE_ESCUDO.includes(e.simbolo as never) &&
    Array.isArray(e.cores) && e.cores.length === 3 && e.cores.every((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c));
  if (!ok) throw new ErroHttp(400, 'campo_invalido: escudo');
  return { formato: e!.formato!, padrao: e!.padrao!, simbolo: e!.simbolo!, cores: e!.cores!.map((c) => c.toLowerCase()) as [string, string, string] };
};
const etiquetaValida = (valor: unknown): EtiquetaDeTime => {
  if (!ETIQUETAS_DE_TIME.includes(valor as EtiquetaDeTime)) throw new ErroHttp(400, 'campo_invalido: etiqueta');
  return valor as EtiquetaDeTime;
};
const listaDeIds = (valor: unknown, campo: string): string[] => {
  if (!Array.isArray(valor) || valor.length > 20) throw new ErroHttp(400, `campo_invalido: ${campo}`);
  return valor.map((v) => texto(typeof v === 'number' ? String(v) : v, campo));
};

/** O parâmetro ?rodada=N, ou null se não veio. */
function rodadaDaConsulta(url: URL): number | null {
  const pedida = url.searchParams.get('rodada');
  if (pedida === null) return null;
  const rodada = Number(pedida);
  if (!Number.isInteger(rodada) || rodada < 1) throw new ErroHttp(400, 'campo_invalido: rodada');
  return rodada;
}

async function rotear(jogo: Jogo, metodo: string, url: URL, req: IncomingMessage): Promise<[number, unknown]> {
  const partes = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const comId = partes[0] === 'times' || (partes[0] === 'torneios' && partes[1] !== 'situacao');
  const rota = `${metodo} /${partes.map((p, i) => (comId && (i === 1 || i === 3) ? ':x' : p)).join('/')}`;
  const umTime = async (t: Time) => timeDaApi(t, (await jogo.limitesEmVigor([t])).get(t.id));

  switch (rota) {
    case 'GET /mercado/status': {
      const mercado = await jogo.mercado();
      return [200, { rodada_atual: mercado.rodada, status_mercado: STATUS_DO_MERCADO[mercado.status], status: mercado.status }];
    }
    case 'GET /atletas/mercado': {
      const mercado = await jogo.mercado();
      return [200, { rodada_atual: mercado.rodada, atletas: (await jogo.atletas()).map(atletaDoMercado) }];
    }
    case 'GET /atletas/pontuados': {
      const rodada = rodadaDaConsulta(url) ?? (await jogo.mercado()).rodada;
      const pontuacoes = await jogo.pontuacoes(rodada);
      return [
        200,
        {
          rodada,
          definitiva: pontuacoes?.definitiva ?? false,
          atualizado_em: pontuacoes?.atualizadoEm ?? null,
          atletas: Object.fromEntries(
            Object.entries(pontuacoes?.atletas ?? {}).map(([id, a]) => [
              id,
              { pontuacao: a.pontos, entrou_em_campo: a.entrouEmCampo, scout: a.scouts ?? {} },
            ]),
          ),
        },
      ];
    }
    case 'GET /clubes':
      return [
        200,
        { clubes: Object.fromEntries((await jogo.clubes()).map((c) => [c.id, { id: c.id, nome: c.nome, abreviacao: c.abreviacao, escudo: c.escudo }])) },
      ];
    case 'GET /partidas': {
      const rodada = rodadaDaConsulta(url) ?? (await jogo.mercado()).rodada;
      return [
        200,
        {
          rodada,
          partidas: (await jogo.partidas(rodada)).map((p) => ({
            partida_id: p.id,
            clube_casa_id: p.mandanteId,
            clube_visitante_id: p.visitanteId,
            placar_oficial_mandante: p.golsMandante,
            placar_oficial_visitante: p.golsVisitante,
            partida_data: p.inicio,
            status: p.estado,
            encerrada: p.encerrada,
            valida: !p.semEfeito,
          })),
        },
      ];
    }
    case 'GET /ranking': {
      const times = url.searchParams.get('times');
      const dono = url.searchParams.get('dono');
      const grupo = {
        ...(times !== null ? { timeIds: times.split(',').filter(Boolean).slice(0, 5000) } : {}),
        ...(dono !== null ? { dono } : {}),
      };
      // Com ?de e ?ate, a classificação é a de um período de rodadas (torneio de várias rodadas).
      if (url.searchParams.has('de') || url.searchParams.has('ate')) {
        const [de, ate] = ['de', 'ate'].map((campo) => {
          const numero = Number(url.searchParams.get(campo));
          if (!Number.isInteger(numero) || numero < 1) throw new ErroHttp(400, `campo_invalido: ${campo}`);
          return numero;
        });
        if (ate < de || ate - de > 60) throw new ErroHttp(400, 'campo_invalido: ate');
        const criterio = url.searchParams.get('criterio') ?? 'pontos';
        if (criterio !== 'pontos' && criterio !== 'valorizacao') throw new ErroHttp(400, 'campo_invalido: criterio');
        const periodo = await jogo.rankingDoPeriodo(de, ate, grupo, criterio);
        return [
          200,
          {
            rodada_inicial: periodo.de,
            rodada_final: periodo.ate,
            criterio,
            definitiva: periodo.definitiva,
            times: periodo.times.map((t, i) => ({
              posicao: i + 1,
              time_id: t.timeId,
              nome: t.nome,
              etiqueta: t.etiqueta, escudo: t.escudo,
              dono: t.dono,
              pontos: t.pontos,
              valorizacao: t.valorizacao,
              rodadas: t.rodadas,
            })),
          },
        ];
      }
      const ranking = await jogo.ranking(rodadaDaConsulta(url) ?? undefined, {
        ...(times !== null ? { timeIds: times.split(',').filter(Boolean).slice(0, 5000) } : {}),
        ...(dono !== null ? { dono } : {}),
      });
      return [
        200,
        {
          rodada: ranking.rodada,
          definitiva: ranking.definitiva,
          times: ranking.times.map((t, i) => ({
            posicao: i + 1,
            time_id: t.timeId,
            nome: t.nome,
            etiqueta: t.etiqueta, escudo: t.escudo,
            dono: t.dono,
            pontos_rodada: t.pontosDaRodada,
            pontos_total: t.pontosTotais,
            patrimonio: t.patrimonio,
          })),
        },
      ];
    }
    case 'POST /torneios/situacao': {
      // Consulta, e não gravação: vai por POST só porque a lista de times pode ser longa.
      const corpo = await corpoJson(req);
      const formato = corpo.formato as FormatoDeTorneio;
      if (!FORMATOS_DE_TORNEIO.includes(formato)) throw new ErroHttp(400, 'campo_invalido: formato');
      if (!Array.isArray(corpo.times) || corpo.times.length > MAXIMO_DE_TIMES_NO_TORNEIO) throw new ErroHttp(400, 'campo_invalido: times');
      const rodadaInicial = Number(corpo.rodada_inicial);
      if (!Number.isInteger(rodadaInicial) || rodadaInicial < 1) throw new ErroHttp(400, 'campo_invalido: rodada_inicial');
      const t = await jogo.torneio({
        formato,
        timeIds: corpo.times.map((id) => texto(id, 'times')),
        semente: texto(corpo.semente, 'semente'),
        rodadaInicial,
        returno: corpo.returno === true,
        repescagem: corpo.repescagem === true,
        restricoes: restricoesDoTorneio(corpo.restricoes),
        ...(corpo.rodadas_de_grupos !== undefined ? { rodadasDeGrupos: Number(corpo.rodadas_de_grupos) } : {}),
        ...(corpo.rodadas !== undefined ? { rodadas: Number(corpo.rodadas) } : {}),
      });
      return [200, situacaoDaApi(t)];
    }
    case 'GET /torneios':
      return [200, { torneios: (await jogo.torneiosDaVitrine()).map(torneioDaApi) }];
    case 'POST /torneios': {
      const corpo = await corpoJson(req);
      const dados = dadosDoTorneio(corpo, false) as DadosDoTorneio;
      return [201, torneioDaApi(await jogo.criarTorneio({ ...dados, criadoPor: texto(corpo.criado_por, 'criado_por') }))];
    }
    case 'PATCH /torneios/:x':
      return [200, torneioDaApi(await jogo.alterarTorneio(partes[1], dadosDoTorneio(await corpoJson(req), true)))];
    case 'GET /torneios/:x': {
      const t = await jogo.torneioDaVitrine(partes[1]);
      const dono = url.searchParams.get('dono');
      return [
        200,
        {
          ...torneioDaApi(t),
          inscritos: t.inscritos.map((i) => ({ time_id: i.timeId, nome: i.nome, dono: i.dono, escalado: i.escalado, escudo: i.escudo })),
          // null até a inscrição fechar e o formato estar completo.
          andamento: t.andamento && situacaoDaApi(t.andamento),
          // Com ?dono=: os times dele, e o que a escalação de cada um descumpre das regras do torneio.
          ...(dono
            ? {
                meus_times: (await jogo.timesDianteDoTorneio(partes[1], dono)).map((m) => ({
                  time_id: m.time.id,
                  nome: m.time.nome,
                  inscrito: m.inscrito,
                  escalado: Boolean(m.time.escalacao),
                  etiqueta: m.time.etiqueta ?? null,
                  escudo: m.time.escudo ?? null,
                  custo: m.custo,
                  fora_das_regras: m.fora,
                })),
              }
            : {}),
        },
      ];
    }
    case 'DELETE /torneios/:x':
      await jogo.excluirTorneio(partes[1]);
      return [200, { excluido: partes[1] }];
    case 'POST /torneios/:x/inscricoes': {
      const corpo = await corpoJson(req);
      return [200, torneioDaApi(await jogo.inscreverNoTorneio(partes[1], texto(corpo.time_id, 'time_id')))];
    }
    case 'DELETE /torneios/:x/inscricoes/:x':
      return [200, torneioDaApi(await jogo.retirarDoTorneio(partes[1], partes[3]))];
    case 'GET /esquemas':
      return [200, { esquemas: ESQUEMAS }];
    case 'GET /times':
      {
      const times = await jogo.timesDoDono(texto(url.searchParams.get('dono'), 'dono'));
      const limites = await jogo.limitesEmVigor(times);
      return [200, { times: times.map((t) => timeDaApi(t, limites.get(t.id))) }];
    }
    case 'POST /times': {
      const corpo = await corpoJson(req);
      const etiqueta = corpo.etiqueta === undefined || corpo.etiqueta === null ? undefined : etiquetaValida(corpo.etiqueta);
      const escudo = corpo.escudo === undefined || corpo.escudo === null ? undefined : escudoValido(corpo.escudo);
      return [201, await umTime(await jogo.criarTime(texto(corpo.dono, 'dono'), texto(corpo.nome, 'nome'), etiqueta, escudo))];
    }
    case 'PATCH /times/:x': {
      const corpo = await corpoJson(req);
      return [
        200,
        await umTime(
          await jogo.alterarTime(partes[1], {
            ...(corpo.nome !== undefined ? { nome: texto(corpo.nome, 'nome') } : {}),
            ...(corpo.etiqueta !== undefined ? { etiqueta: corpo.etiqueta === null ? null : etiquetaValida(corpo.etiqueta) } : {}),
            ...(corpo.escudo !== undefined ? { escudo: corpo.escudo === null ? null : escudoValido(corpo.escudo) } : {}),
            ...(corpo.limites !== undefined ? { limites: corpo.limites === null ? null : restricoesDoTorneio(corpo.limites, 'limites') } : {}),
          }),
        ),
      ];
    }
    case 'GET /times/:x':
      return [200, await umTime(await jogo.time(partes[1]))];
    case 'PUT /times/:x/escalacao': {
      const corpo = await corpoJson(req);
      const time = await jogo.salvarEscalacao(partes[1], {
        esquema: texto(corpo.esquema, 'esquema') as never,
        titulares: listaDeIds(corpo.titulares, 'titulares'),
        capitaoId: texto(typeof corpo.capitao_id === 'number' ? String(corpo.capitao_id) : corpo.capitao_id, 'capitao_id'),
        reservas: corpo.reservas === undefined ? [] : listaDeIds(corpo.reservas, 'reservas'),
        ...(corpo.reserva_de_luxo_id ? { reservaDeLuxoId: texto(corpo.reserva_de_luxo_id, 'reserva_de_luxo_id') } : {}),
      });
      return [200, await umTime(time)];
    }
    case 'GET /times/:x/rodadas':
      return [200, { time_id: partes[1], rodadas: await jogo.historicoDoTime(partes[1]) }];
    case 'GET /times/:x/rodadas/:x': {
      const rodada = Number(partes[3]);
      if (!Number.isInteger(rodada) || rodada < 1) throw new ErroHttp(400, 'campo_invalido: rodada');
      await jogo.time(partes[1]);
      const p = await jogo.pontuacaoDoTime(partes[1], rodada);
      const congelada = await jogo.escalacaoDaRodada(partes[1], rodada);
      const escalacao = {
        esquema: congelada.esquema,
        titulares: congelada.titulares.map((a) => a.id),
        capitao_id: congelada.capitaoId,
        reservas: (congelada.reservas ?? []).map((a) => a.id),
        reserva_de_luxo_id: congelada.reservaDeLuxoId ?? null,
      };
      return [200, { time_id: partes[1], rodada, escalacao, ...p }];
    }
    default:
      throw new ErroHttp(404, 'rota_inexistente');
  }
}

export function criarServidor(jogo: Jogo, opcoes: { paginaDeTeste?: string; chave?: string } = {}): Server {
  // Comparação em tempo constante, sobre o resumo, para a chave não vazar pelo tempo de resposta.
  const resumo = (valor: string) => createHash('sha256').update(valor).digest();
  const esperado = opcoes.chave ? resumo(`Bearer ${opcoes.chave}`) : null;
  return createServer(async (req, res) => {
    // A tela de teste, se configurada, é servida na raiz. Lida do disco a cada pedido, para facilitar ajustes.
    if (opcoes.paginaDeTeste && req.method === 'GET' && (req.url === '/' || req.url?.startsWith('/?'))) {
      const pagina = await readFile(opcoes.paginaDeTeste).catch(() => null);
      res.writeHead(pagina ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(pagina ?? 'Tela de teste não encontrada.');
      return;
    }
    if (esperado && !timingSafeEqual(resumo(req.headers.authorization ?? ''), esperado)) {
      res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ erro: 'nao_autorizado' }));
      return;
    }
    let status = 500;
    let corpo: unknown = { erro: 'erro_interno' };
    try {
      [status, corpo] = await rotear(jogo, req.method ?? 'GET', new URL(req.url ?? '/', 'http://motor'), req);
    } catch (erro) {
      if (erro instanceof ErroDeJogo) {
        status = HTTP_DO_ERRO[erro.codigo];
        corpo = { erro: erro.codigo, detalhes: erro.detalhes };
      } else if (erro instanceof ErroHttp) {
        status = erro.status;
        corpo = { erro: erro.message };
      } else if (erro instanceof URIError) {
        status = 400;
        corpo = { erro: 'endereco_invalido' };
      } else {
        console.error(erro);
      }
    }
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(corpo));
  });
}
