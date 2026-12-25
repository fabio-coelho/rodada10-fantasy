import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Posicao } from '../regras/tipos.ts';
import type { DadosDaRodada, ProvedorDeEstatisticas } from './provedor.ts';

const POSICAO_POR_CODIGO: Record<number, Posicao> = { 1: 'gol', 2: 'lat', 3: 'zag', 4: 'mei', 5: 'ata', 6: 'tec' };

/**
 * Lê os arquivos de 2026 guardados em dados/historico-2026. Serve para testar
 * o motor reproduzindo uma temporada inteira; não é fonte de produção.
 * Devolve também a pontuação registrada na época, para conferência.
 */
export class ProvedorHistorico2026 implements ProvedorDeEstatisticas {
  readonly #pasta: string;

  constructor(pasta: string) {
    this.#pasta = pasta;
  }

  async dadosDaRodada(rodada: number): Promise<DadosDaRodada & { pontuacaoRegistrada: Record<string, number> }> {
    const ler = async (arquivo: string) => JSON.parse(await readFile(path.join(this.#pasta, arquivo), 'utf8'));
    const pontuados = await ler(`pontuados_${rodada}.json`);
    const partidas = await ler(`partidas_${rodada}.json`);

    const pontuacaoRegistrada: Record<string, number> = {};
    const atletas = Object.entries<any>(pontuados.atletas ?? {}).map(([id, atleta]) => {
      pontuacaoRegistrada[id] = atleta.pontuacao;
      return {
        id,
        apelido: String(atleta.apelido),
        clubeId: String(atleta.clube_id),
        posicao: POSICAO_POR_CODIGO[atleta.posicao_id],
        entrouEmCampo: atleta.entrou_em_campo === true,
        scouts: { ...(atleta.scout ?? {}) } as Record<string, number>,
      };
    });

    return {
      rodada,
      atletas,
      pontuacaoRegistrada,
      partidas: (partidas.partidas ?? []).map((partida: any) => ({
        id: String(partida.partida_id),
        mandanteId: String(partida.clube_casa_id),
        visitanteId: String(partida.clube_visitante_id),
        golsMandante: partida.placar_oficial_mandante ?? null,
        golsVisitante: partida.placar_oficial_visitante ?? null,
        valida: partida.valida !== false,
      })),
    };
  }
}
