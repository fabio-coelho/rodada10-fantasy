import type { Posicao } from '../regras/tipos.ts';
import type { AtletaNaRodada, PartidaDaRodada } from './provedor.ts';

/**
 * Conversão de uma partida da Sportmonks (API v3) para o vocabulário do jogo.
 * A partida deve ser pedida com:
 *   include=lineups.details;lineups.detailedPosition;participants;coaches;scores
 *
 * Só há conversão aqui, sem acesso à rede: a busca dos dados fica em outro lugar.
 */

/** Códigos de tipo de estatística por jogador (campo type_id de lineups.details). */
const TIPO = {
  finalizacoesForaDoGol: 41,
  impedimentos: 51,
  gols: 52,
  faltasCometidas: 56,
  defesas: 57,
  finalizacoesNaTrave: 64,
  desarmes: 78,
  assistencias: 79,
  cartoesVermelhos: 83,
  cartoesAmarelos: 84,
  segundoAmarelo: 85,
  finalizacoesNoGol: 86,
  faltasSofridas: 96,
  penaltisPerdidos: 112,
  penaltisDefendidos: 113,
  penaltisCometidos: 114,
  penaltisSofridos: 115,
  minutosJogados: 119,
  golsContra: 324,
  golsSofridosPeloGoleiro: 1535,
} as const;

const POSICAO_GERAL: Record<string, Posicao> = {
  Goalkeeper: 'gol',
  Defender: 'zag',
  Midfielder: 'mei',
  Attacker: 'ata',
};

export interface PartidaConvertida {
  partida: PartidaDaRodada;
  atletas: AtletaNaRodada[];
}

/** Identificador do técnico, com prefixo para não colidir com o de jogadores. */
export const idDoTecnico = (coachId: number | string) => `tec-${coachId}`;

/**
 * @param fixture campo `data` da resposta de /fixtures/{id}
 * @param posicaoCadastrada posição de cada jogador no cadastro do jogo. É a que
 *   vale quando existe: a escalação da partida não diz a posição detalhada de
 *   quem está no banco, então sem cadastro todo defensor reserva vira zagueiro.
 */
export function converterPartida(
  fixture: any,
  posicaoCadastrada: ReadonlyMap<string, Posicao> = new Map(),
): PartidaConvertida {
  const participantes: any[] = fixture.participants ?? [];
  const mandante = participantes.find((p) => p.meta?.location === 'home');
  const visitante = participantes.find((p) => p.meta?.location === 'away');
  const gols = (lado: 'home' | 'away'): number | null => {
    const placar = (fixture.scores ?? []).find(
      (s: any) => s.description === 'CURRENT' && s.score?.participant === lado,
    );
    return placar ? Number(placar.score.goals) : null;
  };
  const golsMandante = gols('home');
  const golsVisitante = gols('away');
  const golsSofridosPor = new Map<number, number | null>([
    [mandante?.id, golsVisitante],
    [visitante?.id, golsMandante],
  ]);

  const atletas: AtletaNaRodada[] = [];

  for (const escalado of fixture.lineups ?? []) {
    const valor = new Map<number, number>();
    for (const detalhe of escalado.details ?? []) {
      const v = detalhe.data?.value;
      if (typeof v === 'number') valor.set(detalhe.type_id, v);
    }
    const n = (tipo: number) => valor.get(tipo) ?? 0;

    const id = String(escalado.player_id);
    const posicao = posicaoCadastrada.get(id) ?? posicaoPelaEscalacao(escalado);
    const entrouEmCampo = n(TIPO.minutosJogados) > 0;
    const scouts: Record<string, number> = {};
    const marcar = (scout: string, quantidade: number) => {
      if (quantidade > 0) scouts[scout] = quantidade;
    };

    marcar('G', n(TIPO.gols));
    marcar('A', n(TIPO.assistencias));
    // Cada finalização pontua em um scout só. A Sportmonks conta a bola na trave
    // também como finalização para fora ou no gol, sem dizer em qual das duas:
    // desconta-se primeiro das finalizações para fora e o resto das defendidas.
    const naTrave = n(TIPO.finalizacoesNaTrave);
    const naTraveContadaComoFora = Math.min(naTrave, n(TIPO.finalizacoesForaDoGol));
    marcar('FT', naTrave);
    marcar('FF', n(TIPO.finalizacoesForaDoGol) - naTraveContadaComoFora);
    // Finalização no gol que não virou gol nem bateu na trave foi defendida.
    marcar('FD', n(TIPO.finalizacoesNoGol) - n(TIPO.gols) - (naTrave - naTraveContadaComoFora));
    marcar('PS', n(TIPO.penaltisSofridos));
    marcar('FS', n(TIPO.faltasSofridas));
    marcar('DS', n(TIPO.desarmes));
    marcar('PP', n(TIPO.penaltisPerdidos));
    marcar('GC', n(TIPO.golsContra));
    marcar('CV', n(TIPO.cartoesVermelhos) + n(TIPO.segundoAmarelo) > 0 ? 1 : 0);
    marcar('CA', n(TIPO.cartoesAmarelos));
    marcar('PC', n(TIPO.penaltisCometidos));
    marcar('FC', n(TIPO.faltasCometidas));
    marcar('I', n(TIPO.impedimentos));

    if (posicao === 'gol') {
      marcar('DP', n(TIPO.penaltisDefendidos));
      marcar('DE', n(TIPO.defesas) - n(TIPO.penaltisDefendidos));
      marcar('GS', n(TIPO.golsSofridosPeloGoleiro));
    }
    if (entrouEmCampo && golsSofridosPor.get(escalado.team_id) === 0) marcar('SG', 1);

    atletas.push({
      id,
      apelido: String(escalado.player_name ?? ''),
      clubeId: String(escalado.team_id),
      posicao,
      entrouEmCampo,
      scouts,
    });
  }

  for (const tecnico of fixture.coaches ?? []) {
    const clube = participantes.find((p) => p.id === tecnico.meta?.participant_id);
    if (!clube) continue;
    atletas.push({
      id: idDoTecnico(tecnico.id),
      apelido: String(tecnico.display_name ?? tecnico.name ?? ''),
      clubeId: String(clube.id),
      posicao: 'tec',
      entrouEmCampo: true,
      scouts: clube.meta?.winner === true ? { V: 1 } : {},
    });
  }

  return {
    partida: {
      id: String(fixture.id),
      mandanteId: String(mandante?.id ?? ''),
      visitanteId: String(visitante?.id ?? ''),
      golsMandante,
      golsVisitante,
      valida: true,
    },
    atletas,
  };
}

/** Posição no jogo a partir da posição geral e da detalhada do provedor (lateral é separado de zagueiro). */
export function posicaoPelaEscalacao(escalado: any): Posicao {
  const geral = POSICAO_GERAL[escalado.position?.name] ?? 'mei';
  if (geral !== 'zag') return geral;
  const detalhada: string = (escalado.detailedposition ?? escalado.detailedPosition)?.name ?? '';
  return /(Left|Right)\s*(Wing\s*)?Back/i.test(detalhada) ? 'lat' : 'zag';
}
