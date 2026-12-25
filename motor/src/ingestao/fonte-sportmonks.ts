import type { ClienteSportmonks } from '../provedores/sportmonks-cliente.ts';
import type { FonteDePartidas } from '../servicos/operador.ts';
import { buscarPartidasDaRodada } from './rodada.ts';

/** Partidas de uma rodada na Sportmonks, achando a rodada pelo número dentro da temporada. */
export function fonteSportmonks(cliente: ClienteSportmonks, temporadaId: string | number): FonteDePartidas {
  return {
    async partidasDaRodada(numero) {
      const rodadas = await cliente.lista(`rounds/seasons/${temporadaId}`);
      const rodada = rodadas.find((r) => String(r.name) === String(numero));
      return rodada ? buscarPartidasDaRodada(cliente, rodada.id) : [];
    },
  };
}
