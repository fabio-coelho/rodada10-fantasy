/**
 * Preços de entrada dos atletas de uma liga já ingerida, a partir do
 * desempenho nas rodadas completas gravadas em dados/ingestao.
 *
 *   npm run precos -- --liga 8
 *   npm run precos -- --liga 8 --ate 16
 *
 * --ate  última rodada a considerar. Padrão: todas as rodadas completas ingeridas.
 *
 * Grava precos-iniciais.json e precos-iniciais.csv na pasta da temporada.
 */
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { calcularPrecosDeEntrada, lerRodadasIngeridas } from '../src/ingestao/precos.ts';
import type { AtletaCadastrado } from '../src/ingestao/rodada.ts';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const { values: opcoes } = parseArgs({
  options: { liga: { type: 'string', default: '8' }, ate: { type: 'string' } },
});

const pastaDaLiga = path.join(RAIZ, 'dados', 'ingestao', `liga-${opcoes.liga}`);
const temporadas = existsSync(pastaDaLiga) ? (await readdir(pastaDaLiga)).filter((n) => n.startsWith('temporada-')).sort() : [];
if (temporadas.length === 0) throw new Error(`Nenhuma temporada ingerida para a liga ${opcoes.liga}.`);
const pastaDaTemporada = path.join(pastaDaLiga, temporadas.at(-1)!);

const cadastro: AtletaCadastrado[] = JSON.parse(await readFile(path.join(pastaDaTemporada, 'cadastro.json'), 'utf8'));
const limite = opcoes.ate ? Number(opcoes.ate) : Infinity;
const rodadas = (await lerRodadasIngeridas(pastaDaTemporada)).filter((r) => r.rodada.numero <= limite);
if (rodadas.length === 0) throw new Error('Nenhuma rodada completa ingerida.');
const numeros = rodadas.map((r) => r.rodada.numero);

const linhas = calcularPrecosDeEntrada(cadastro, rodadas);

await writeFile(
  path.join(pastaDaTemporada, 'precos-iniciais.json'),
  JSON.stringify({ rodadas: numeros, geradoEm: new Date().toISOString(), atletas: linhas }, null, 1),
);
const csv = (v: string | number) => (typeof v === 'number' ? String(v).replace('.', ',') : `"${v.replaceAll('"', '""')}"`);
await writeFile(
  path.join(pastaDaTemporada, 'precos-iniciais.csv'),
  // BOM e ponto e vírgula para abrir direto no Excel em português.
  '\uFEFF' +
    ['id;nome;clube;posicao;jogos;media;ultima;preco', ...linhas.map((l) => [l.id, l.nome, l.clubeId, l.posicao, l.jogos, l.media, l.ultimaPontuacao, l.preco].map(csv).join(';'))].join('\r\n'),
);

const precos = linhas.map((l) => l.preco).sort((a, b) => a - b);
const q = (p: number) => precos[Math.floor(p * (precos.length - 1))];
console.log(`Rodadas ${Math.min(...numeros)} a ${Math.max(...numeros)}: ${linhas.length} atletas, ${linhas.filter((l) => l.jogos > 0).length} com jogos.`);
console.log(`Preços: mínimo ${precos[0]}, mediana ${q(0.5)}, 75% até ${q(0.75)}, 95% até ${q(0.95)}, máximo ${precos.at(-1)}.`);
for (const posicao of ['gol', 'lat', 'zag', 'mei', 'ata', 'tec'] as const) {
  const top = linhas.filter((l) => l.posicao === posicao).slice(0, 3);
  console.log(`  ${posicao}: ${top.map((l) => `${l.nome} ${l.preco.toFixed(2)} (média ${l.media}, ${l.jogos}j)`).join(' | ')}`);
}
console.log(`Gravado em ${path.relative(RAIZ, pastaDaTemporada)}`);
