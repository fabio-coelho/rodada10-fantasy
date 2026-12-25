import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { precoDeEntrada } from '../regras/preco-inicial.ts';
import { arredondar, type Posicao } from '../regras/tipos.ts';
import type { AtletaCadastrado, AtletaPontuado, RodadaPontuada } from './rodada.ts';

export interface AtletaComPreco {
  id: string;
  nome: string;
  clubeId: string;
  posicao: Posicao;
  jogos: number;
  media: number;
  ultimaPontuacao: number;
  preco: number;
  /** Técnico que não comandou o clube na última partida dele. */
  inativo?: boolean;
}

/** Rodadas completas já ingeridas numa pasta de temporada, em ordem. */
export async function lerRodadasIngeridas(
  pastaDaTemporada: string,
): Promise<(RodadaPontuada & { rodada: { numero: number } })[]> {
  const rodadas: (RodadaPontuada & { rodada: { numero: number } })[] = [];
  for (const pasta of (await readdir(pastaDaTemporada)).filter((nome) => /^rodada-\d+$/.test(nome)).sort()) {
    const arquivo = path.join(pastaDaTemporada, pasta, 'pontuados.json');
    if (!existsSync(arquivo)) continue;
    const rodada = JSON.parse(await readFile(arquivo, 'utf8'));
    if (rodada.completa) rodadas.push(rodada);
  }
  return rodadas.sort((a, b) => a.rodada.numero - b.rodada.numero);
}

/**
 * Preço de entrada de cada atleta a partir do desempenho nas rodadas dadas.
 * Clube e posição dos jogadores vêm do cadastro; técnicos só existem nas
 * partidas, e vale o clube da mais recente.
 */
export function calcularPrecosDeEntrada(
  cadastro: readonly AtletaCadastrado[],
  rodadas: readonly { atletas: readonly AtletaPontuado[] }[],
): AtletaComPreco[] {
  const dados = new Map<string, { nome: string; clubeId: string; posicao: Posicao }>();
  for (const atleta of cadastro) dados.set(atleta.id, { nome: atleta.nome, clubeId: atleta.clubeId, posicao: atleta.posicao });

  const pontos = new Map<string, number[]>();
  /** Quem comandou cada clube na partida mais recente dele. */
  const tecnicoAtual = new Map<string, Set<string>>();
  for (const rodada of rodadas) {
    const tecnicosDaRodada = new Map<string, Set<string>>();
    for (const atleta of rodada.atletas) {
      if (atleta.posicao === 'tec') tecnicosDaRodada.set(atleta.clubeId, (tecnicosDaRodada.get(atleta.clubeId) ?? new Set()).add(atleta.id));
    }
    for (const [clubeId, ids] of tecnicosDaRodada) tecnicoAtual.set(clubeId, ids);
    for (const atleta of rodada.atletas) {
      if (atleta.posicao === 'tec' || !dados.has(atleta.id)) {
        dados.set(atleta.id, { nome: atleta.apelido, clubeId: atleta.clubeId, posicao: atleta.posicao });
      } else {
        // O clube que vale é o da partida mais recente: o cadastro pode ser de antes de uma transferência.
        dados.get(atleta.id)!.clubeId = atleta.clubeId;
      }
      if (atleta.entrouEmCampo) pontos.set(atleta.id, [...(pontos.get(atleta.id) ?? []), atleta.pontuacao]);
    }
  }

  const linhas = [...dados].map(([id, atleta]) => {
    const jogos = pontos.get(id) ?? [];
    const media = jogos.length ? arredondar(jogos.reduce((soma, p) => soma + p, 0) / jogos.length) : 0;
    const ultimaPontuacao = jogos.at(-1) ?? 0;
    return {
      id,
      ...atleta,
      jogos: jogos.length,
      media,
      ultimaPontuacao,
      preco: precoDeEntrada({ jogos: jogos.length, media, ultimaPontuacao }),
      ...(atleta.posicao === 'tec' && !tecnicoAtual.get(atleta.clubeId)?.has(id) ? { inativo: true } : {}),
    };
  });
  return linhas.sort((a, b) => b.preco - a.preco || a.nome.localeCompare(b.nome));
}
