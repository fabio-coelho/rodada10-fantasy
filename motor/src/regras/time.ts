import type { Escalacao } from './escalacao.ts';
import { arredondar } from './tipos.ts';

export const MULTIPLICADOR_DO_CAPITAO = 1.5;

export interface DesempenhoNaRodada {
  pontos: number;
  entrouEmCampo: boolean;
}

export interface Substituicao {
  saiuId: string;
  entrouId: string;
  motivo: 'titular_nao_jogou' | 'reserva_de_luxo';
}

export interface PontuacaoDoTime {
  total: number;
  /** Pontos de cada atleta que contou para o time, já com o bônus do capitão. */
  pontosPorAtleta: Record<string, number>;
  substituicoes: Substituicao[];
  /** Falso quando o capitão não jogou ou foi substituído: o bônus da rodada é perdido. */
  bonusDeCapitaoAplicado: boolean;
}

/**
 * Pontuação de um time na rodada, a partir da escalação congelada no
 * fechamento do mercado e do desempenho de cada atleta.
 *
 * Ordem de aplicação:
 * 1. Titular que não entrou em campo é trocado pelo reserva da mesma posição,
 *    se o reserva jogou. Há um reserva por posição, então só um titular é trocado.
 * 2. O reserva de luxo, se não foi usado no passo 1, troca com o titular de
 *    menor pontuação da mesma posição, desde que todos os titulares da posição
 *    tenham jogado e o reserva tenha pontuado mais.
 * 3. O capitão multiplica a pontuação por 1,5. O bônus não passa para quem o substitui.
 */
export function pontuarTime(
  escalacao: Escalacao,
  desempenho: ReadonlyMap<string, DesempenhoNaRodada>,
): PontuacaoDoTime {
  const jogou = (id: string) => desempenho.get(id)?.entrouEmCampo === true;
  const pontosDe = (id: string) => (jogou(id) ? desempenho.get(id)!.pontos : 0);

  const emCampo = escalacao.titulares.map((atleta) => ({ ...atleta }));
  const reservas = escalacao.reservas ?? [];
  const reservasUsados = new Set<string>();
  const substituicoes: Substituicao[] = [];

  for (const reserva of reservas) {
    if (!jogou(reserva.id)) continue;
    const indice = emCampo.findIndex((atleta) => atleta.posicao === reserva.posicao && !jogou(atleta.id));
    if (indice === -1) continue;
    substituicoes.push({ saiuId: emCampo[indice].id, entrouId: reserva.id, motivo: 'titular_nao_jogou' });
    emCampo[indice] = { ...reserva };
    reservasUsados.add(reserva.id);
  }

  const luxo = reservas.find((reserva) => reserva.id === escalacao.reservaDeLuxoId);
  if (luxo && !reservasUsados.has(luxo.id) && jogou(luxo.id)) {
    const titularesDaPosicao = escalacao.titulares.filter((atleta) => atleta.posicao === luxo.posicao);
    const todosJogaram = titularesDaPosicao.length > 0 && titularesDaPosicao.every((atleta) => jogou(atleta.id));
    if (todosJogaram) {
      const menor = Math.min(...titularesDaPosicao.map((atleta) => pontosDe(atleta.id)));
      if (pontosDe(luxo.id) > menor) {
        const empatados = titularesDaPosicao.filter((atleta) => pontosDe(atleta.id) === menor);
        const sai = empatados.find((atleta) => atleta.id === escalacao.capitaoId) ?? empatados[0];
        const indice = emCampo.findIndex((atleta) => atleta.id === sai.id);
        substituicoes.push({ saiuId: sai.id, entrouId: luxo.id, motivo: 'reserva_de_luxo' });
        emCampo[indice] = { ...luxo };
      }
    }
  }

  const capitaoEmCampo = emCampo.some((atleta) => atleta.id === escalacao.capitaoId) && jogou(escalacao.capitaoId);
  const pontosPorAtleta: Record<string, number> = {};
  let total = 0;
  for (const atleta of emCampo) {
    const ehCapitao = capitaoEmCampo && atleta.id === escalacao.capitaoId;
    const pontos = pontosDe(atleta.id) * (ehCapitao ? MULTIPLICADOR_DO_CAPITAO : 1);
    pontosPorAtleta[atleta.id] = arredondar(pontos);
    total += pontos;
  }

  return { total: arredondar(total), pontosPorAtleta, substituicoes, bonusDeCapitaoAplicado: capitaoEmCampo };
}
