import { MongoClient, type AnyBulkWriteOperation, type Collection, type Db } from 'mongodb';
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

type Doc<T> = T & { _id: string };

const semId = <T>(doc: Doc<T> | null): T | null => {
  if (!doc) return null;
  const { _id, ...resto } = doc;
  return resto as T;
};

/**
 * Armazenamento em MongoDB. Cada documento tem um _id composto pela
 * competição, o que torna as gravações repetíveis: gravar duas vezes o mesmo
 * documento substitui, não duplica.
 */
export class ArmazenamentoMongo implements Armazenamento {
  readonly #cliente: MongoClient;
  readonly #db: Db;

  private constructor(cliente: MongoClient, banco: string) {
    this.#cliente = cliente;
    this.#db = cliente.db(banco);
  }

  static async conectar(url: string, banco: string): Promise<ArmazenamentoMongo> {
    const cliente = new MongoClient(url, { serverSelectionTimeoutMS: 5000 });
    await cliente.connect();
    const armazenamento = new ArmazenamentoMongo(cliente, banco);
    await armazenamento.#criarIndices();
    return armazenamento;
  }

  fechar(): Promise<void> {
    return this.#cliente.close();
  }

  /** Apaga o banco inteiro. Só para bancos de teste. */
  async apagarBanco(): Promise<void> {
    await this.#db.dropDatabase();
  }

  get #atletas() { return this.#db.collection<Doc<AtletaDoMercado>>('atletas'); }
  get #mercados() { return this.#db.collection<Doc<Mercado>>('mercados'); }
  get #times() { return this.#db.collection<Doc<Time>>('times'); }
  get #escalacoes() { return this.#db.collection<Doc<EscalacaoDaRodada>>('escalacoes_da_rodada'); }
  get #pontuacoes() { return this.#db.collection<Doc<PontuacoesDaRodada>>('pontuacoes'); }
  get #clubes() { return this.#db.collection<Doc<Clube>>('clubes'); }
  get #partidas() { return this.#db.collection<Doc<PartidasDaRodada>>('partidas'); }
  get #torneios() { return this.#db.collection<Doc<TorneioSalvo>>('torneios'); }

  async #criarIndices(): Promise<void> {
    await this.#atletas.createIndex({ competicao: 1 });
    await this.#times.createIndex({ competicao: 1 });
    await this.#times.createIndex({ dono: 1 });
    await this.#escalacoes.createIndex({ competicao: 1, rodada: 1 });
    await this.#clubes.createIndex({ competicao: 1 });
    await this.#torneios.createIndex({ competicao: 1 });
  }

  async #gravarVarios<T extends object>(colecao: Collection<Doc<T>>, docs: readonly T[], id: (doc: T) => string) {
    if (docs.length === 0) return;
    const operacoes = docs.map((doc) => ({
      replaceOne: { filter: { _id: id(doc) }, replacement: { ...doc, _id: id(doc) }, upsert: true },
    })) as unknown as AnyBulkWriteOperation<Doc<T>>[];
    await colecao.bulkWrite(operacoes, { ordered: false });
  }

  async atletas(competicao: string) {
    return (await this.#atletas.find({ competicao }).toArray()).map((d) => semId(d)!);
  }
  async atletasPorId(competicao: string, ids: readonly string[]) {
    const docs = await this.#atletas.find({ _id: { $in: ids.map((id) => `${competicao}:${id}`) } }).toArray();
    return docs.map((d) => semId(d)!);
  }
  salvarAtletas(atletas: readonly AtletaDoMercado[]) {
    return this.#gravarVarios(this.#atletas, atletas, (a) => `${a.competicao}:${a.id}`);
  }

  async mercado(competicao: string) {
    return semId(await this.#mercados.findOne({ _id: competicao }));
  }
  salvarMercado(mercado: Mercado) {
    return this.#gravarVarios(this.#mercados, [mercado], (m) => m.competicao);
  }

  async time(id: string) {
    return semId(await this.#times.findOne({ _id: id }));
  }
  async times(competicao: string) {
    return (await this.#times.find({ competicao }).toArray()).map((d) => semId(d)!);
  }
  salvarTime(time: Time) {
    return this.#gravarVarios(this.#times, [time], (t) => t.id);
  }
  salvarTimes(times: readonly Time[]) {
    return this.#gravarVarios(this.#times, times, (t) => t.id);
  }

  async escalacaoDaRodada(competicao: string, rodada: number, timeId: string) {
    return semId(await this.#escalacoes.findOne({ _id: `${competicao}:${rodada}:${timeId}` }));
  }
  async escalacoesDaRodada(competicao: string, rodada: number) {
    return (await this.#escalacoes.find({ competicao, rodada }).toArray()).map((d) => semId(d)!);
  }
  salvarEscalacoesDaRodada(escalacoes: readonly EscalacaoDaRodada[]) {
    return this.#gravarVarios(this.#escalacoes, escalacoes, (e) => `${e.competicao}:${e.rodada}:${e.timeId}`);
  }

  async pontuacoes(competicao: string, rodada: number) {
    return semId(await this.#pontuacoes.findOne({ _id: `${competicao}:${rodada}` }));
  }
  salvarPontuacoes(pontuacoes: PontuacoesDaRodada) {
    return this.#gravarVarios(this.#pontuacoes, [pontuacoes], (p) => `${p.competicao}:${p.rodada}`);
  }

  async clubes(competicao: string) {
    return (await this.#clubes.find({ competicao }).toArray()).map((d) => semId(d)!);
  }
  salvarClubes(clubes: readonly Clube[]) {
    return this.#gravarVarios(this.#clubes, clubes, (c) => `${c.competicao}:${c.id}`);
  }

  async torneio(id: string) {
    return semId(await this.#torneios.findOne({ _id: id }));
  }
  async torneios(competicao: string) {
    return (await this.#torneios.find({ competicao }).toArray()).map((d) => semId(d)!);
  }
  salvarTorneio(torneio: TorneioSalvo) {
    return this.#gravarVarios(this.#torneios, [torneio], (t) => t.id);
  }
  async excluirTorneio(id: string) {
    await this.#torneios.deleteOne({ _id: id });
  }

  async partidas(competicao: string, rodada: number) {
    return semId(await this.#partidas.findOne({ _id: `${competicao}:${rodada}` }));
  }
  salvarPartidas(partidas: PartidasDaRodada) {
    return this.#gravarVarios(this.#partidas, [partidas], (p) => `${p.competicao}:${p.rodada}`);
  }
}
