import type {
  Armazenamento,
  AtletaDoMercado,
  Clube,
  EscalacaoDaRodada,
  Mercado,
  PartidasDaRodada,
  PontuacoesDaRodada,
  Time,
  TorneioSalvo,
} from './armazenamento.ts';

export interface EstadoGuardado {
  atletas: AtletaDoMercado[];
  mercados: Mercado[];
  times: Time[];
  escalacoes: EscalacaoDaRodada[];
  pontuacoes: PontuacoesDaRodada[];
  clubes: Clube[];
  partidas: PartidasDaRodada[];
  torneios?: TorneioSalvo[];
}

/** Armazenamento em memória, para testes e simulações. Entrega e guarda cópias. */
export class ArmazenamentoEmMemoria implements Armazenamento {
  readonly #atletas = new Map<string, AtletaDoMercado>();
  readonly #mercados = new Map<string, Mercado>();
  readonly #times = new Map<string, Time>();
  readonly #escalacoes = new Map<string, EscalacaoDaRodada>();
  readonly #pontuacoes = new Map<string, PontuacoesDaRodada>();
  readonly #clubes = new Map<string, Clube>();
  readonly #partidas = new Map<string, PartidasDaRodada>();
  readonly #torneios = new Map<string, TorneioSalvo>();

  /** Tudo o que está guardado, num objeto que pode virar JSON. */
  exportar(): EstadoGuardado {
    return structuredClone({
      atletas: [...this.#atletas.values()],
      mercados: [...this.#mercados.values()],
      times: [...this.#times.values()],
      escalacoes: [...this.#escalacoes.values()],
      pontuacoes: [...this.#pontuacoes.values()],
      clubes: [...this.#clubes.values()],
      partidas: [...this.#partidas.values()],
      // Só aparece se houver algum, para não mudar o arquivo de quem não usa torneios.
      ...(this.#torneios.size > 0 ? { torneios: [...this.#torneios.values()] } : {}),
    });
  }

  /** Acrescenta ao que está guardado o conteúdo de um `exportar` anterior. */
  async importar(estado: Partial<EstadoGuardado>): Promise<void> {
    await this.salvarAtletas(estado.atletas ?? []);
    for (const mercado of estado.mercados ?? []) await this.salvarMercado(mercado);
    await this.salvarTimes(estado.times ?? []);
    await this.salvarEscalacoesDaRodada(estado.escalacoes ?? []);
    for (const pontuacoes of estado.pontuacoes ?? []) await this.salvarPontuacoes(pontuacoes);
    await this.salvarClubes(estado.clubes ?? []);
    for (const partidas of estado.partidas ?? []) await this.salvarPartidas(partidas);
    for (const torneio of estado.torneios ?? []) await this.salvarTorneio(torneio);
  }

  async torneio(id: string) {
    const torneio = this.#torneios.get(id);
    return torneio ? structuredClone(torneio) : null;
  }
  async torneios(competicao: string) {
    return [...this.#torneios.values()].filter((t) => t.competicao === competicao).map((t) => structuredClone(t));
  }
  async salvarTorneio(torneio: TorneioSalvo) {
    this.#torneios.set(torneio.id, structuredClone(torneio));
  }
  async excluirTorneio(id: string) {
    this.#torneios.delete(id);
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

  async clubes(competicao: string) {
    return [...this.#clubes.values()].filter((c) => c.competicao === competicao).map((c) => structuredClone(c));
  }
  async salvarClubes(clubes: readonly Clube[]) {
    for (const c of clubes) this.#clubes.set(`${c.competicao}:${c.id}`, structuredClone(c));
  }

  async partidas(competicao: string, rodada: number) {
    const partidas = this.#partidas.get(`${competicao}:${rodada}`);
    return partidas ? structuredClone(partidas) : null;
  }
  async salvarPartidas(partidas: PartidasDaRodada) {
    this.#partidas.set(`${partidas.competicao}:${partidas.rodada}`, structuredClone(partidas));
  }
}
