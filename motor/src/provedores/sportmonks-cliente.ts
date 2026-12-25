/** Cliente mínimo da API v3 da Sportmonks: autenticação, paginação e erros. */
export class ClienteSportmonks {
  static readonly BASE = 'https://api.sportmonks.com/v3/football';

  readonly #token: string;
  /** Chamadas restantes na hora, por tipo de consulta, conforme a última resposta. */
  readonly limites = new Map<string, number>();

  constructor(token: string) {
    if (!token) throw new Error('Token da Sportmonks não informado (variável SPORTMONKS_TOKEN).');
    this.#token = token;
  }

  /** Uma página. Devolve o corpo inteiro da resposta. */
  async pagina(caminho: string, parametros: Record<string, string | number> = {}): Promise<any> {
    const url = new URL(`${ClienteSportmonks.BASE}/${caminho}`);
    for (const [chave, valor] of Object.entries(parametros)) url.searchParams.set(chave, String(valor));

    const resposta = await fetch(url, {
      headers: { Authorization: this.#token, Accept: 'application/json' },
      signal: AbortSignal.timeout(60_000),
    });
    const corpo: any = await resposta.json().catch(() => null);
    if (!resposta.ok || !corpo || corpo.data === undefined) {
      const motivo = corpo?.message ?? `HTTP ${resposta.status}`;
      throw new Error(`Sportmonks recusou ${caminho}: ${motivo}`);
    }
    if (corpo.rate_limit) this.limites.set(corpo.rate_limit.requested_entity, corpo.rate_limit.remaining);
    return corpo;
  }

  /** O campo `data` de uma consulta de item único. */
  async item(caminho: string, parametros: Record<string, string | number> = {}): Promise<any> {
    return (await this.pagina(caminho, parametros)).data;
  }

  /** Todas as páginas de uma consulta de lista, concatenadas. */
  async lista(caminho: string, parametros: Record<string, string | number> = {}): Promise<any[]> {
    const itens: any[] = [];
    for (let pagina = 1; pagina <= 200; pagina++) {
      const corpo = await this.pagina(caminho, { per_page: 50, ...parametros, page: pagina });
      itens.push(...(Array.isArray(corpo.data) ? corpo.data : [corpo.data]));
      if (!corpo.pagination?.has_more) break;
    }
    return itens;
  }
}
