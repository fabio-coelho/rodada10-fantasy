/**
 * Torneios de duelo: mata-mata, pontos corridos e copa (grupos + mata-mata).
 * Tudo aqui é conta pura: recebe os times, a semente do sorteio e uma consulta
 * à pontuação de cada time por rodada, e devolve a situação do torneio. Quem
 * está inscrito e o que se paga ficam no site.
 *
 * Os sorteios saem de uma semente: a mesma semente dá sempre o mesmo
 * resultado, de modo que qualquer sorteio pode ser refeito e conferido.
 */

/** O que um time fez numa rodada já fechada. */
export interface Desempenho {
  pontos: number;
  /** Pontos do capitão sem o multiplicador. */
  pontosDoCapitao: number;
  /** Custo da escalação na rodada. */
  custo: number;
}

/** Devolve undefined enquanto a rodada não está fechada para o time. */
export type Consulta = (timeId: string, rodada: number) => Desempenho | undefined;

// ---------- Sorteio ----------

function semear(texto: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let estado = h >>> 0;
  return () => {
    estado = (estado + 0x6d2b79f5) >>> 0;
    let t = estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ordem sorteada dos itens. Não depende da ordem em que os times chegam. */
export function embaralhar<T>(itens: readonly T[], semente: string, chave: (item: T) => string = String): T[] {
  const sorteio = semear(semente);
  const lista = [...itens].sort((a, b) => chave(a).localeCompare(chave(b)));
  for (let i = lista.length - 1; i > 0; i--) {
    const j = Math.floor(sorteio() * (i + 1));
    [lista[i], lista[j]] = [lista[j], lista[i]];
  }
  return lista;
}

/** Posição de cada time num sorteio de desempate: quem tem o menor número leva. */
const bilhete = (semente: string, timeId: string) => semear(`${semente}|desempate|${timeId}`)();

// ---------- Duelo ----------

export type Criterio = 'pontos' | 'capitao' | 'custo' | 'sorteio' | 'folga';

/**
 * Duelo eliminatório: avança quem pontuou mais; no empate, o capitão que fez
 * mais pontos, depois a escalação mais barata, depois o sorteio.
 */
export function decidirDuelo(
  a: string,
  doA: Desempenho,
  b: string,
  doB: Desempenho,
  semente: string,
): { vencedor: string; criterio: Criterio } {
  if (doA.pontos !== doB.pontos) return { vencedor: doA.pontos > doB.pontos ? a : b, criterio: 'pontos' };
  if (doA.pontosDoCapitao !== doB.pontosDoCapitao) {
    return { vencedor: doA.pontosDoCapitao > doB.pontosDoCapitao ? a : b, criterio: 'capitao' };
  }
  if (doA.custo !== doB.custo) return { vencedor: doA.custo < doB.custo ? a : b, criterio: 'custo' };
  return { vencedor: bilhete(semente, a) < bilhete(semente, b) ? a : b, criterio: 'sorteio' };
}

// ---------- Mata-mata ----------

const potenciaDeDois = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(n, 1)));

/** Número de fases (rodadas) de um mata-mata com n times. */
export const fasesDoMataMata = (n: number) => Math.ceil(Math.log2(n));

/**
 * Chave sorteada: posições em pares (0 com 1, 2 com 3...), do tamanho da
 * potência de dois que comporta os times. Quando sobram posições, quem cai
 * ao lado de uma vazia (null) folga na primeira fase.
 */
export function sortearChave(timeIds: readonly string[], semente: string): (string | null)[] {
  if (new Set(timeIds).size !== timeIds.length) throw new Error('Há time repetido no torneio.');
  if (timeIds.length < 2) throw new Error('O mata-mata precisa de pelo menos 2 times.');
  const sorteados = embaralhar(timeIds, semente);
  const folgas = potenciaDeDois(sorteados.length) - sorteados.length;
  const pares: (string | null)[][] = sorteados.slice(0, folgas).map((t) => [t, null]);
  for (let i = folgas; i < sorteados.length; i += 2) pares.push([sorteados[i], sorteados[i + 1]]);
  return embaralhar(pares, `${semente}|pares`, (par) => par[0]!).flat();
}

export interface Duelo {
  /** undefined: ainda depende de um duelo anterior. null: posição vazia (folga). */
  a?: string | null;
  b?: string | null;
  pontosA?: number;
  pontosB?: number;
  vencedor?: string;
  criterio?: Criterio;
}

export interface Fase {
  rodada: number;
  duelos: Duelo[];
}

export interface SituacaoDaChave {
  fases: Fase[];
  campeao?: string;
  vice?: string;
}

/** Todas as fases da chave até onde as rodadas fechadas permitem decidir. */
export function situacaoDaChave(
  chave: readonly (string | null)[],
  rodadaInicial: number,
  consulta: Consulta,
  semente: string,
): SituacaoDaChave {
  if (chave.length < 2 || potenciaDeDois(chave.length) !== chave.length) throw new Error('Chave de tamanho inválido.');
  const fases: Fase[] = [];
  let posicoes: (string | null | undefined)[] = [...chave];
  for (let rodada = rodadaInicial; posicoes.length > 1; rodada++) {
    const duelos: Duelo[] = [];
    for (let i = 0; i < posicoes.length; i += 2) {
      const duelo: Duelo = { a: posicoes[i], b: posicoes[i + 1] };
      const { a, b } = duelo;
      if (typeof a === 'string' && typeof b === 'string') {
        const doA = consulta(a, rodada);
        const doB = consulta(b, rodada);
        if (doA && doB) Object.assign(duelo, { pontosA: doA.pontos, pontosB: doB.pontos }, decidirDuelo(a, doA, b, doB, semente));
      } else if (a === null || b === null) {
        const sozinho = a ?? b;
        if (typeof sozinho === 'string') Object.assign(duelo, { vencedor: sozinho, criterio: 'folga' });
      }
      duelos.push(duelo);
    }
    fases.push({ rodada, duelos });
    posicoes = duelos.map((d) => d.vencedor);
  }
  const final = fases.at(-1)!.duelos[0];
  if (!final.vencedor) return { fases };
  return { fases, campeao: final.vencedor, vice: (final.vencedor === final.a ? final.b : final.a) ?? undefined };
}

/**
 * Repescagem: quem perde um duelo da primeira fase disputa uma chave paralela
 * a partir da rodada seguinte. Quem folgou na primeira fase não entra.
 * Devolve undefined quando não há perdedores suficientes para uma chave, e
 * null enquanto a primeira fase não termina.
 */
export function situacaoDaRepescagem(
  principal: SituacaoDaChave,
  consulta: Consulta,
  semente: string,
): SituacaoDaChave | null | undefined {
  const primeira = principal.fases[0];
  const disputados = primeira.duelos.filter((d) => typeof d.a === 'string' && typeof d.b === 'string');
  if (disputados.length < 2) return undefined;
  if (disputados.some((d) => !d.vencedor)) return null;
  const perdedores = disputados.map((d) => (d.vencedor === d.a ? d.b : d.a) as string);
  return situacaoDaChave(sortearChave(perdedores, `${semente}|repescagem`), primeira.rodada + 1, consulta, `${semente}|repescagem`);
}

// ---------- Pontos corridos ----------

export interface Jogo {
  /** Rodada do torneio, contada a partir de 1. */
  rodada: number;
  a: string;
  b: string;
}

/** Rodadas de um torneio de pontos corridos com n times. */
export const rodadasDosPontosCorridos = (n: number, returno: boolean) => (n % 2 === 0 ? n - 1 : n) * (returno ? 2 : 1);

/**
 * Tabela sorteada em que todos se enfrentam uma vez (ou duas, com returno, na
 * mesma ordem do turno). Com número ímpar de times, um folga a cada rodada.
 */
export function sortearTabela(timeIds: readonly string[], semente: string, returno = false): Jogo[] {
  if (new Set(timeIds).size !== timeIds.length) throw new Error('Há time repetido no torneio.');
  if (timeIds.length < 2) throw new Error('A tabela precisa de pelo menos 2 times.');
  const roda: (string | null)[] = embaralhar(timeIds, semente);
  if (roda.length % 2 === 1) roda.push(null);
  const m = roda.length;
  const turno: Jogo[] = [];
  for (let r = 0; r < m - 1; r++) {
    for (let i = 0; i < m / 2; i++) {
      const a = roda[i];
      const b = roda[m - 1 - i];
      if (a !== null && b !== null) turno.push({ rodada: r + 1, a, b });
    }
    roda.splice(1, 0, roda.pop()!);
  }
  return returno ? [...turno, ...turno.map((j) => ({ ...j, rodada: j.rodada + m - 1 }))] : turno;
}

export interface Linha {
  timeId: string;
  pontos: number;
  jogos: number;
  vitorias: number;
  empates: number;
  derrotas: number;
  /** Soma das pontuações do time nos duelos já decididos. */
  soma: number;
}

export interface Classificacao {
  linhas: Linha[];
  /** Todos os jogos da tabela já foram decididos. */
  completa: boolean;
}

/**
 * Classificação: 3 pontos por vitória, 1 por empate. Desempate por vitórias,
 * soma das pontuações, duelos entre os empatados e sorteio.
 */
export function classificar(
  timeIds: readonly string[],
  jogos: readonly Jogo[],
  rodadaInicial: number,
  consulta: Consulta,
  semente: string,
): Classificacao {
  const linhas = new Map<string, Linha>(
    timeIds.map((timeId) => [timeId, { timeId, pontos: 0, jogos: 0, vitorias: 0, empates: 0, derrotas: 0, soma: 0 }]),
  );
  /** Pontos de tabela que cada time ganhou em cima de cada adversário. */
  const contra = new Map<string, number>();
  let completa = true;
  for (const jogo of jogos) {
    const rodada = rodadaInicial + jogo.rodada - 1;
    const doA = consulta(jogo.a, rodada);
    const doB = consulta(jogo.b, rodada);
    if (!doA || !doB) {
      completa = false;
      continue;
    }
    const lados = [
      [linhas.get(jogo.a)!, doA.pontos, doB.pontos, jogo.b],
      [linhas.get(jogo.b)!, doB.pontos, doA.pontos, jogo.a],
    ] as const;
    for (const [linha, feitos, sofridos, adversario] of lados) {
      const ganhos = feitos > sofridos ? 3 : feitos === sofridos ? 1 : 0;
      linha.jogos++;
      linha.pontos += ganhos;
      linha.soma = Math.round((linha.soma + feitos) * 100) / 100;
      if (ganhos === 3) linha.vitorias++;
      else if (ganhos === 1) linha.empates++;
      else linha.derrotas++;
      contra.set(`${linha.timeId}|${adversario}`, (contra.get(`${linha.timeId}|${adversario}`) ?? 0) + ganhos);
    }
  }
  const geral = (a: Linha, b: Linha) => b.pontos - a.pontos || b.vitorias - a.vitorias || b.soma - a.soma;
  const ordenadas = [...linhas.values()].sort(geral);
  // Dentro de cada bloco ainda empatado: duelos entre eles, depois sorteio.
  const resultado: Linha[] = [];
  for (let i = 0; i < ordenadas.length; ) {
    let fim = i + 1;
    while (fim < ordenadas.length && geral(ordenadas[i], ordenadas[fim]) === 0) fim++;
    const bloco = ordenadas.slice(i, fim);
    const entreEles = (linha: Linha) => bloco.reduce((s, o) => s + (contra.get(`${linha.timeId}|${o.timeId}`) ?? 0), 0);
    bloco.sort((a, b) => entreEles(b) - entreEles(a) || bilhete(semente, a.timeId) - bilhete(semente, b.timeId));
    resultado.push(...bloco);
    i = fim;
  }
  return { linhas: resultado, completa };
}

// ---------- Copa ----------

export const TIMES_POR_GRUPO = 4;

export interface Copa {
  grupos: string[][];
}

/** Grupos de quatro sorteados. */
export function sortearCopa(timeIds: readonly string[], semente: string): Copa {
  if (new Set(timeIds).size !== timeIds.length) throw new Error('Há time repetido no torneio.');
  if (timeIds.length < 2 * TIMES_POR_GRUPO || timeIds.length % TIMES_POR_GRUPO !== 0) {
    throw new Error('A copa precisa de um número de times múltiplo de 4, a partir de 8.');
  }
  const sorteados = embaralhar(timeIds, semente);
  const grupos: string[][] = [];
  for (let i = 0; i < sorteados.length; i += TIMES_POR_GRUPO) grupos.push(sorteados.slice(i, i + TIMES_POR_GRUPO));
  return { grupos };
}

/** Rodadas da fase de grupos de uma copa quando o organizador não escolhe outra quantidade. */
export const RODADAS_DE_GRUPOS_PADRAO = 3;

/** Rodadas de uma copa com n times: as da fase de grupos mais as do mata-mata. */
export const rodadasDaCopa = (n: number, rodadasDeGrupos = 1) => rodadasDeGrupos + fasesDoMataMata((n / TIMES_POR_GRUPO) * 2);

/**
 * Classificação de um grupo da copa. Não há duelo dentro do grupo: os quatro
 * pontuam nas rodadas da fase e vale a soma. Em `pontos` e `soma` vai essa
 * soma; `jogos` conta as rodadas já fechadas. Desempate como no duelo: soma
 * dos pontos do capitão, menor custo somado e sorteio.
 */
export function classificarGrupo(
  timeIds: readonly string[],
  rodadaInicial: number,
  rodadasDeGrupos: number,
  consulta: Consulta,
  semente: string,
): Classificacao {
  let completa = true;
  const campanhas = timeIds.map((timeId) => {
    const linha: Linha = { timeId, pontos: 0, jogos: 0, vitorias: 0, empates: 0, derrotas: 0, soma: 0 };
    let doCapitao = 0;
    let custo = 0;
    for (let rodada = rodadaInicial; rodada < rodadaInicial + rodadasDeGrupos; rodada++) {
      const feito = consulta(timeId, rodada);
      if (!feito) {
        completa = false;
        continue;
      }
      linha.jogos++;
      linha.soma = Math.round((linha.soma + feito.pontos) * 100) / 100;
      doCapitao += feito.pontosDoCapitao;
      custo += feito.custo;
    }
    linha.pontos = linha.soma;
    return { linha, doCapitao, custo };
  });
  campanhas.sort(
    (a, b) =>
      b.linha.soma - a.linha.soma ||
      b.doCapitao - a.doCapitao ||
      (a.custo === b.custo ? 0 : a.custo < b.custo ? -1 : 1) ||
      bilhete(semente, a.linha.timeId) - bilhete(semente, b.linha.timeId),
  );
  return { linhas: campanhas.map((c) => c.linha), completa };
}

/**
 * Chave do mata-mata da copa. Primeiro e segundo de cada grupo caem em lados
 * opostos, de modo que só se reencontram na final. Sem folgas, o primeiro de
 * um grupo enfrenta o segundo do grupo vizinho no sorteio. Quando os
 * classificados não fecham a chave, os primeiros de melhor campanha folgam.
 */
export function chaveDaCopa(classificacoes: readonly Classificacao[]): (string | null)[] {
  type Vaga = { linha: Linha; primeiro: boolean };
  const lados: [Vaga[], Vaga[]] = [[], []];
  classificacoes.forEach((c, i) => {
    lados[i % 2].push({ linha: c.linhas[0], primeiro: true });
    lados[(i + 1) % 2].push({ linha: c.linhas[1], primeiro: false });
  });
  const porLado = potenciaDeDois(classificacoes.length * 2) / 2;
  return lados.flatMap((lado) => {
    const folgas = porLado - lado.length;
    if (folgas === 0) return lado.map((v) => v.linha.timeId);
    const campanha = (a: Vaga, b: Vaga) =>
      Number(b.primeiro) - Number(a.primeiro) ||
      b.linha.soma - a.linha.soma;
    const ordem = [...lado].sort(campanha).map((v) => v.linha.timeId);
    const posicoes: (string | null)[] = ordem.slice(0, folgas).flatMap((t) => [t, null]);
    const resto = ordem.slice(folgas);
    while (resto.length > 0) posicoes.push(resto.shift()!, resto.pop()!);
    return posicoes;
  });
}

export interface SituacaoDaCopa {
  grupos: Classificacao[];
  /** Só existe depois de fechada a fase de grupos. */
  mataMata?: SituacaoDaChave;
}

export function situacaoDaCopa(
  copa: Copa,
  rodadaInicial: number,
  consulta: Consulta,
  semente: string,
  rodadasDeGrupos = 1,
): SituacaoDaCopa {
  const grupos = copa.grupos.map((grupo, i) => classificarGrupo(grupo, rodadaInicial, rodadasDeGrupos, consulta, `${semente}|grupo-${i}`));
  if (grupos.some((g) => !g.completa)) return { grupos };
  return { grupos, mataMata: situacaoDaChave(chaveDaCopa(grupos), rodadaInicial + rodadasDeGrupos, consulta, semente) };
}
