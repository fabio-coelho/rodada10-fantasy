import type {
  Armazenamento,
  AtletaDoMercado,
  EscalacaoDaRodada,
  Mercado,
  PontuacoesDaRodada,
  Time,
} from './armazenamento.ts';

export interface EstadoGuardado {
  atletas: AtletaDoMercado[];
  mercados: Mercado[];
  times: Time[];
  escalacoes: EscalacaoDaRodada[];
  pontuacoes: PontuacoesDaRodada[];
}

/** Armazenamento em memória, para testes e simulações. Entrega e guarda cópias. */
export class ArmazenamentoEmMemoria implements Armazenamento {
  readonly #atletas = new Map<string, AtletaDoMercado>();
  readonly #mercados = new Map<string, Mercado>();
  readonly #times = new Map<string, Time>();
  readonly #escalacoes = new Map<string, EscalacaoDaRodada>();
  readonly #pontuacoes = new Map<string, PontuacoesDaRodada>();

  /** Tudo o que está guardado, num objeto que pode virar JSON. */
  exportar(): EstadoGuardado {
    return structuredClone({
      atletas: [...this.#atletas.values()],
      mercados: [...this.#mercados.values()],
      times: [...this.#times.values()],
      escalacoes: [...this.#escalacoes.values()],
      pontuacoes: [...this.#pontuacoes.values()],
    });
  }

  /** Acrescenta ao que está guardado o conteúdo de um `exportar` anterior. */
  async importar(estado: Partial<EstadoGuardado>): Promise<void> {
    await this.salvarAtletas(estado.atletas ?? []);
    for (const mercado of estado.mercados ?? []) await this.salvarMercado(mercado);
    await this.salvarTimes(estado.times ?? []);
    await this.salvarEscalacoesDaRodada(estado.escalacoes ?? []);
    for (const pontuacoes of estado.pontuacoes ?? []) await this.salvarPontuacoes(pontuacoes);
  }

  async atletas(competicao: string) {
    return [...this.#atletas.values()].filter((a) => a.competicao === competicao).map((a) => structuredClone(a));
  }
  async atletasPorId(competicao: string, ids: readonly string[]) {
    return ids.flatMap((id) => {
      const atleta = this.#atletas.get(`${competicao}:${id}`);
      return atleta ? [structuredClone(atleta)] : [];
    });
  }
  async salvarAtletas(atletas: readonly AtletaDoMercado[]) {
    for (const a of atletas) this.#atletas.set(`${a.competicao}:${a.id}`, structuredClone(a));
  }

  async mercado(competicao: string) {
    const mercado = this.#mercados.get(competicao);
    return mercado ? structuredClone(mercado) : null;
  }
  async salvarMercado(mercado: Mercado) {
    this.#mercados.set(mercado.competicao, structuredClone(mercado));
  }

  async time(id: string) {
    const time = this.#times.get(id);
    return time ? structuredClone(time) : null;
  }
  async times(competicao: string) {
    return [...this.#times.values()].filter((t) => t.competicao === competicao).map((t) => structuredClone(t));
  }
  async salvarTime(time: Time) {
    this.#times.set(time.id, structuredClone(time));
  }
  async salvarTimes(times: readonly Time[]) {
    for (const time of times) await this.salvarTime(time);
  }

  async escalacaoDaRodada(competicao: string, rodada: number, timeId: string) {
    const escalacao = this.#escalacoes.get(`${competicao}:${rodada}:${timeId}`);
    return escalacao ? structuredClone(escalacao) : null;
  }
  async escalacoesDaRodada(competicao: string, rodada: number) {
    return [...this.#escalacoes.values()]
      .filter((e) => e.competicao === competicao && e.rodada === rodada)
      .map((e) => structuredClone(e));
  }
  async salvarEscalacoesDaRodada(escalacoes: readonly EscalacaoDaRodada[]) {
    for (const e of escalacoes) this.#escalacoes.set(`${e.competicao}:${e.rodada}:${e.timeId}`, structuredClone(e));
  }

  async pontuacoes(competicao: string, rodada: number) {
    const pontuacoes = this.#pontuacoes.get(`${competicao}:${rodada}`);
    return pontuacoes ? structuredClone(pontuacoes) : null;
  }
  async salvarPontuacoes(pontuacoes: PontuacoesDaRodada) {
    this.#pontuacoes.set(`${pontuacoes.competicao}:${pontuacoes.rodada}`, structuredClone(pontuacoes));
  }
}
