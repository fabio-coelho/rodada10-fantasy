import { PONTOS_POR_SCOUT, type Scout } from '../regras/scouts.ts';
import type { Posicao } from '../regras/tipos.ts';

/**
 * Projeção de pontos de um atleta numa partida, a partir só do que aconteceu
 * antes dela. Junta quatro sinais: a fase do atleta, quanto o adversário cede
 * para a posição, o mando e o cruzamento de zonas (o lado em que o atleta joga
 * contra o lado correspondente do adversário). Não acessa rede nem disco.
 */

/** Lado do campo do ponto de vista do próprio time. */
export type Zona = 'dir' | 'cen' | 'esq';

/** O que um atleta fez numa partida em que entrou em campo. */
export interface Atuacao {
  rodada: number;
  partidaId: string;
  atletaId: string;
  clubeId: string;
  adversarioId: string;
  emCasa: boolean;
  posicao: Posicao;
  pontos: number;
  /** Pontos vindos só dos scouts de ataque. */
  ofensivo: number;
  /** Só para quem começou jogando. */
  zona?: Zona;
}

/** Quem se quer projetar: o atleta, a partida e, se conhecida, a zona em que joga. */
export interface Alvo {
  atletaId: string;
  clubeId: string;
  adversarioId: string;
  emCasa: boolean;
  posicao: Posicao;
  zona?: Zona;
}

const SCOUTS_DE_ATAQUE: readonly Scout[] = ['G', 'A', 'FT', 'FD', 'FF', 'PS', 'FS'];

export function pontosOfensivos(scouts: Readonly<Record<string, number>>): number {
  return SCOUTS_DE_ATAQUE.reduce((soma, s) => soma + PONTOS_POR_SCOUT[s] * (scouts[s] ?? 0), 0);
}

/** O lado esquerdo de um time enfrenta o lado direito do outro. */
export const zonaOposta = (zona: Zona): Zona => (zona === 'dir' ? 'esq' : zona === 'esq' ? 'dir' : 'cen');

/**
 * Zona de um titular pela posição no campo dada pelo provedor ("linha:coluna").
 * O provedor conta as colunas da direita para a esquerda no mandante e ao
 * contrário no visitante (conferido contra a posição detalhada dos 3.520
 * titulares das rodadas 1 a 16 da Premier League 2026/27).
 */
export function zonaNoCampo(coluna: number, colunasNaLinha: number, emCasa: boolean): Zona {
  if (colunasNaLinha <= 1) return 'cen';
  const daDireita = (coluna - 1) / (colunasNaLinha - 1);
  const x = emCasa ? daDireita : 1 - daDireita;
  return x < 0.4 ? 'dir' : x > 0.6 ? 'esq' : 'cen';
}

/** Zona de cada titular nas partidas brutas do provedor, por id do jogador. */
export function zonasDasPartidas(partidas: readonly any[]): Map<string, { clubeId: string; zona: Zona }> {
  const zonas = new Map<string, { clubeId: string; zona: Zona }>();
  for (const partida of partidas) {
    const mando = new Map<string, boolean>(
      (partida.participants ?? []).map((p: any) => [String(p.id), p.meta?.location === 'home']),
    );
    const titulares = (partida.lineups ?? []).filter((l: any) => l.type_id === 11 && l.formation_field);
    for (const l of titulares) {
      const [linha, coluna] = String(l.formation_field).split(':').map(Number);
      const naLinha = titulares.filter(
        (o: any) => o.team_id === l.team_id && String(o.formation_field).startsWith(`${linha}:`),
      ).length;
      const clubeId = String(l.team_id);
      zonas.set(String(l.player_id), { clubeId, zona: zonaNoCampo(coluna, naLinha, mando.get(clubeId) ?? true) });
    }
  }
  return zonas;
}

const ATACA = (p: Posicao) => p === 'mei' || p === 'ata';
const DEFENDE = (p: Posicao) => p === 'gol' || p === 'lat' || p === 'zag';

class Media {
  soma = 0;
  n = 0;
  junta(valor: number, peso = 1) {
    this.soma += valor * peso;
    this.n += peso;
  }
  get valor() {
    return this.n > 0 ? this.soma / this.n : 0;
  }
}
const mediaEm = <K>(mapa: Map<K, Media>, chave: K): Media => {
  let m = mapa.get(chave);
  if (!m) mapa.set(chave, (m = new Media()));
  return m;
};

/** Peso de uma rodada passada: cada rodada mais antiga vale um pouco menos. */
const ESQUECIMENTO = 0.93;
/** Jogos "fictícios" na média da posição que seguram quem tem pouco histórico. */
const PESO_DA_POSICAO = 4;
/** Partidas a partir das quais o desvio de um clube em relação à liga vale quase inteiro. */
const PARTIDAS_DE_CONFIANCA = 5;

export const NOMES_DOS_SINAIS = [
  'constante',
  'fase',
  'adversário',
  'mando',
  'zona do clube (ataque)',
  'zona do clube (defesa)',
  'zona dos escalados (ataque)',
  'zona dos escalados (defesa)',
] as const;

/** Um titular (real ou previsto) da rodada que se quer projetar. */
export interface Escalado {
  atletaId: string;
  clubeId: string;
  posicao: Posicao;
  zona: Zona;
}

export interface Sinais {
  /** Média de todos os jogos do atleta, sem ajuste: a referência a bater. */
  mediaSimples: number;
  /** Na ordem de NOMES_DOS_SINAIS. */
  vetor: number[];
}

/** Prepara as médias do histórico e devolve a função que calcula os sinais de um alvo. */
export function prepararSinais(
  historico: readonly Atuacao[],
  rodadaAlvo: number,
  escalados: readonly Escalado[] = [],
): (alvo: Alvo) => Sinais {
  const porAtleta = new Map<string, Atuacao[]>();
  const daPosicao = new Map<Posicao, Media>();
  const cedidoNaPosicao = new Map<string, Media>(); // adversário|posição
  const cedidoNaZona = new Map<string, Media>(); // defesa|zona da defesa -> ofensivo por atacante
  const ligaNaZonaDeAtaque = new Map<Zona, Media>();
  const produzidoNaPartida = new Map<string, number>(); // clube|partida|zona -> ofensivo somado
  const partidasDoClube = new Map<string, Set<string>>();

  for (const a of historico) {
    if (a.rodada >= rodadaAlvo) continue;
    (porAtleta.get(a.atletaId) ?? porAtleta.set(a.atletaId, []).get(a.atletaId)!).push(a);
    mediaEm(daPosicao, a.posicao).junta(a.pontos);
    mediaEm(cedidoNaPosicao, `${a.adversarioId}|${a.posicao}`).junta(a.pontos);
    (partidasDoClube.get(a.clubeId) ?? partidasDoClube.set(a.clubeId, new Set()).get(a.clubeId)!).add(a.partidaId);
    if (a.zona && ATACA(a.posicao)) {
      mediaEm(cedidoNaZona, `${a.adversarioId}|${zonaOposta(a.zona)}`).junta(a.ofensivo);
      mediaEm(ligaNaZonaDeAtaque, a.zona).junta(a.ofensivo);
      const chave = `${a.clubeId}|${a.partidaId}|${a.zona}`;
      produzidoNaPartida.set(chave, (produzidoNaPartida.get(chave) ?? 0) + a.ofensivo);
    }
  }

  /** Ofensivo que o ataque de um clube produz por partida em cada zona (zero quando ninguém jogou ali). */
  const produzidoNaZona = new Map<string, Media>();
  const ligaProduzidoNaZona = new Map<Zona, Media>();
  for (const [clubeId, partidas] of partidasDoClube) {
    for (const partidaId of partidas) {
      for (const zona of ['dir', 'cen', 'esq'] as const) {
        const valor = produzidoNaPartida.get(`${clubeId}|${partidaId}|${zona}`) ?? 0;
        mediaEm(produzidoNaZona, `${clubeId}|${zona}`).junta(valor);
        mediaEm(ligaProduzidoNaZona, zona).junta(valor);
      }
    }
  }

  const desvio = (doClube: Media | undefined, daLiga: number) =>
    doClube && doClube.n > 0 ? (doClube.valor - daLiga) * (doClube.n / (doClube.n + PARTIDAS_DE_CONFIANCA)) : 0;

  // ----- Zonas medidas pelos jogadores, e não pelo clube -----
  // Atacantes titulares de cada clube em cada partida passada, por zona.
  const atacantesNaPartida = new Map<string, Atuacao[]>(); // clube|partida|zona
  for (const a of historico) {
    if (a.rodada >= rodadaAlvo || !a.zona || !ATACA(a.posicao)) continue;
    const chave = `${a.clubeId}|${a.partidaId}|${a.zona}`;
    (atacantesNaPartida.get(chave) ?? atacantesNaPartida.set(chave, []).get(chave)!).push(a);
  }
  /** Quanto cada defensor cedeu, por atacante que jogou do lado dele, acima ou abaixo da liga. */
  const cedidoPeloDefensor = new Map<string, Media>();
  /** Ofensivo de cada atacante por jogo como titular. */
  const ofensivoDoAtacante = new Map<string, Media>();
  const ofensivoDaPosicao = new Map<Posicao, Media>();
  for (const a of historico) {
    if (a.rodada >= rodadaAlvo || !a.zona) continue;
    if (ATACA(a.posicao)) {
      mediaEm(ofensivoDoAtacante, a.atletaId).junta(a.ofensivo);
      mediaEm(ofensivoDaPosicao, a.posicao).junta(a.ofensivo);
    } else if (a.posicao === 'lat' || a.posicao === 'zag') {
      const oposta = zonaOposta(a.zona);
      const rivais = atacantesNaPartida.get(`${a.adversarioId}|${a.partidaId}|${oposta}`) ?? [];
      if (rivais.length === 0) continue;
      const cedido = rivais.reduce((s, r) => s + r.ofensivo, 0) / rivais.length;
      mediaEm(cedidoPeloDefensor, a.atletaId).junta(cedido - (ligaNaZonaDeAtaque.get(oposta)?.valor ?? 0));
    }
  }
  const fraquezaDoDefensor = (id: string) => {
    const m = cedidoPeloDefensor.get(id);
    return m ? m.valor * (m.n / (m.n + PARTIDAS_DE_CONFIANCA)) : 0;
  };
  const forcaDoAtacante = (e: Escalado) => {
    const m = new Media();
    m.junta(ofensivoDaPosicao.get(e.posicao)?.valor ?? 0, PESO_DA_POSICAO);
    const dele = ofensivoDoAtacante.get(e.atletaId);
    if (dele) m.junta(dele.valor, dele.n);
    return m.valor;
  };
  const doClube = new Map<string, Escalado[]>();
  for (const e of escalados) (doClube.get(e.clubeId) ?? doClube.set(e.clubeId, []).get(e.clubeId)!).push(e);
  const ligaProduzidoNoTotal = [...ligaProduzidoNaZona.values()].reduce((s, m) => s + m.valor, 0);

  return (alvo) => {
    const jogos = porAtleta.get(alvo.atletaId) ?? [];
    const posicao = daPosicao.get(alvo.posicao)?.valor ?? 0;
    const fase = new Media();
    fase.junta(posicao, PESO_DA_POSICAO);
    for (const j of jogos) fase.junta(j.pontos, ESQUECIMENTO ** (rodadaAlvo - 1 - j.rodada));
    const mediaSimples = jogos.length > 0 ? jogos.reduce((s, j) => s + j.pontos, 0) / jogos.length : posicao;

    // Quanto o adversário cede para a posição, em pontos acima ou abaixo da liga.
    const adversario = desvio(cedidoNaPosicao.get(`${alvo.adversarioId}|${alvo.posicao}`), posicao);

    let zonaDeAtaque = 0;
    let zonaDeDefesa = 0;
    if (alvo.zona && ATACA(alvo.posicao)) {
      // A zona da defesa adversária que este atleta ataca cede mais ou menos que o normal?
      zonaDeAtaque = desvio(
        cedidoNaZona.get(`${alvo.adversarioId}|${zonaOposta(alvo.zona)}`),
        ligaNaZonaDeAtaque.get(alvo.zona)?.valor ?? 0,
      );
    } else if (alvo.zona && DEFENDE(alvo.posicao)) {
      // O ataque adversário é mais ou menos forte que o normal pelo lado que este atleta defende?
      const oposta = zonaOposta(alvo.zona);
      zonaDeDefesa = desvio(produzidoNaZona.get(`${alvo.adversarioId}|${oposta}`), ligaProduzidoNaZona.get(oposta)?.valor ?? 0);
    }

    let escaladosNoAtaque = 0;
    let escaladosNaDefesa = 0;
    const rivais = doClube.get(alvo.adversarioId) ?? [];
    if (alvo.zona && rivais.length > 0) {
      const oposta = zonaOposta(alvo.zona);
      if (ATACA(alvo.posicao)) {
        // Os defensores escalados do lado que este atleta ataca. Pelo meio, sem ninguém
        // exatamente no centro (linha de quatro), valem os zagueiros.
        let defensores = rivais.filter((e) => (e.posicao === 'lat' || e.posicao === 'zag') && e.zona === oposta);
        if (defensores.length === 0 && oposta === 'cen') defensores = rivais.filter((e) => e.posicao === 'zag');
        if (defensores.length > 0) {
          escaladosNoAtaque = defensores.reduce((s, e) => s + fraquezaDoDefensor(e.atletaId), 0) / defensores.length;
        }
      } else if (DEFENDE(alvo.posicao)) {
        // Os atacantes escalados do lado que este atleta defende; o goleiro enfrenta todos.
        const atacantes = rivais.filter((e) => ATACA(e.posicao) && (alvo.posicao === 'gol' || e.zona === oposta));
        const daLiga = alvo.posicao === 'gol' ? ligaProduzidoNoTotal : (ligaProduzidoNaZona.get(oposta)?.valor ?? 0);
        escaladosNaDefesa = atacantes.reduce((s, e) => s + forcaDoAtacante(e), 0) - daLiga;
      }
    }

    return {
      mediaSimples,
      vetor: [1, fase.valor, adversario, alvo.emCasa ? 1 : -1, zonaDeAtaque, zonaDeDefesa, escaladosNoAtaque, escaladosNaDefesa],
    };
  };
}

/**
 * Mínimos quadrados com uma regularização pequena: os pesos de cada sinal que
 * melhor explicam os pontos nas linhas dadas. `usar` escolhe quais sinais
 * entram; os demais ficam com peso zero.
 */
export function ajustarPesos(linhas: readonly { vetor: number[]; pontos: number }[], usar?: readonly boolean[]): number[] {
  const total = linhas[0]?.vetor.length ?? 0;
  const indices = [...Array(total).keys()].filter((i) => usar?.[i] ?? true);
  const k = indices.length;
  const A = Array.from({ length: k }, () => Array<number>(k + 1).fill(0));
  for (const { vetor, pontos } of linhas) {
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) A[i][j] += vetor[indices[i]] * vetor[indices[j]];
      A[i][k] += vetor[indices[i]] * pontos;
    }
  }
  for (let i = 0; i < k; i++) A[i][i] += 1e-6 + (i > 0 ? 1 : 0);
  for (let col = 0; col < k; col++) {
    let pivo = col;
    for (let l = col + 1; l < k; l++) if (Math.abs(A[l][col]) > Math.abs(A[pivo][col])) pivo = l;
    [A[col], A[pivo]] = [A[pivo], A[col]];
    for (let l = 0; l < k; l++) {
      if (l === col) continue;
      const fator = A[l][col] / A[col][col];
      for (let c = col; c <= k; c++) A[l][c] -= fator * A[col][c];
    }
  }
  const pesos = Array<number>(total).fill(0);
  indices.forEach((indice, i) => (pesos[indice] = A[i][k] / A[i][i]));
  return pesos;
}

export const projetar = (pesos: readonly number[], vetor: readonly number[]): number =>
  pesos.reduce((soma, peso, i) => soma + peso * vetor[i], 0);
