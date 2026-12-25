import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const RAIZ = path.resolve(import.meta.dirname, '..', '..', '..', 'dados');

export const PASTA_HISTORICO_2026 = path.join(RAIZ, 'historico-2026');
export const PASTA_PRECOS = path.join(RAIZ, 'precos');
export const TEM_HISTORICO = existsSync(path.join(PASTA_HISTORICO_2026, 'pontuados_38.json'));
export const TEM_PRECOS = existsSync(path.join(PASTA_PRECOS, '2026', 'rodada-38.csv'));

function lerCsv(texto: string): string[][] {
  const linhas: string[][] = [];
  let linha: string[] = [];
  let campo = '';
  let entreAspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (entreAspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') entreAspas = false;
      else campo += c;
    } else if (c === '"') entreAspas = true;
    else if (c === ',') { linha.push(campo); campo = ''; }
    else if (c === '\n') { linha.push(campo); linhas.push(linha); linha = []; campo = ''; }
    else if (c !== '\r') campo += c;
  }
  if (campo.length > 0 || linha.length > 0) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

export interface PrecoNaRodada {
  preco: number;
  variacao: number;
  pontos: number;
  entrouEmCampo: boolean;
}

/** Retrato do mercado depois de uma rodada: preço, variação e pontos por atleta. */
export function precosDaRodada(ano: number, rodada: number): Map<string, PrecoNaRodada> {
  const texto = readFileSync(path.join(PASTA_PRECOS, String(ano), `rodada-${rodada}.csv`), 'utf8');
  const [cabecalho, ...linhas] = lerCsv(texto);
  const coluna = (nome: string) => cabecalho.indexOf(`atletas.${nome}`);
  const [id, preco, variacao, pontos, entrou] = ['atleta_id', 'preco_num', 'variacao_num', 'pontos_num', 'entrou_em_campo'].map(coluna);
  const mapa = new Map<string, PrecoNaRodada>();
  for (const linha of linhas) {
    if (!linha[id]) continue;
    mapa.set(linha[id], {
      preco: Number(linha[preco]),
      variacao: Number(linha[variacao]),
      pontos: Number(linha[pontos]),
      entrouEmCampo: String(linha[entrou]).toLowerCase() === 'true',
    });
  }
  return mapa;
}
