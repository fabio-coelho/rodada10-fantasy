import type { ClienteSportmonks } from '../provedores/sportmonks-cliente.ts';
import type { FonteDePartidas } from '../servicos/operador.ts';
import { posicaoPelaEscalacao } from '../provedores/sportmonks.ts';
import { buscarPartidasDaRodada } from './rodada.ts';

/** Partidas de uma rodada na Sportmonks, achando a rodada pelo número dentro da temporada. */
export function fonteSportmonks(cliente: ClienteSportmonks, temporadaId: string | number): FonteDePartidas {
  return {
    async partidasDaRodada(numero) {
      const rodadas = await cliente.lista(`rounds/seasons/${temporadaId}`);
      const rodada = rodadas.find((r) => String(r.name) === String(numero));
      return rodada ? buscarPartidasDaRodada(cliente, rodada.id) : [];
    },
    async elencos(clubeIds) {
      const atletas = [];
      for (const clubeId of clubeIds) {
        const elenco = await cliente.lista(`squads/teams/${clubeId}`, { include: 'player.position;player.detailedPosition' });
        for (const item of elenco) {
          if (!item.player) continue;
          atletas.push({
            id: String(item.player_id),
            nome: String(item.player.display_name ?? item.player.name ?? ''),
            clubeId: String(clubeId),
            posicao: posicaoPelaEscalacao(item.player),
          });
        }
      }
      return atletas;
    },
  };
}
