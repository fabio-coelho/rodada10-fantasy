import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ajustarPesos, prepararSinais, projetar, zonaNoCampo, zonaOposta, zonasDasPartidas, type Atuacao } from '../src/servicos/projecao.ts';

test('zona no campo: colunas da direita para a esquerda no mandante e espelhadas no visitante', () => {
  assert.deepEqual([1, 2, 3, 4].map((c) => zonaNoCampo(c, 4, true)), ['dir', 'dir', 'esq', 'esq']);
  assert.deepEqual([1, 2, 3, 4].map((c) => zonaNoCampo(c, 4, false)), ['esq', 'esq', 'dir', 'dir']);
  assert.deepEqual([1, 2, 3].map((c) => zonaNoCampo(c, 3, true)), ['dir', 'cen', 'esq']);
  assert.equal(zonaNoCampo(1, 1, false), 'cen');
  assert.equal(zonaOposta('esq'), 'dir');
});

test('zonas das partidas: só titulares, com o mando de cada clube', () => {
  const zonas = zonasDasPartidas([
    {
      participants: [{ id: 1, meta: { location: 'home' } }, { id: 2, meta: { location: 'away' } }],
      lineups: [
        { type_id: 11, team_id: 1, player_id: 10, formation_field: '2:1' },
        { type_id: 11, team_id: 1, player_id: 11, formation_field: '2:2' },
        { type_id: 11, team_id: 2, player_id: 20, formation_field: '2:1' },
        { type_id: 11, team_id: 2, player_id: 21, formation_field: '2:2' },
        { type_id: 12, team_id: 2, player_id: 22, formation_field: null },
      ],
    },
  ]);
  assert.equal(zonas.get('10')?.zona, 'dir');
  assert.equal(zonas.get('20')?.zona, 'esq');
  assert.equal(zonas.has('22'), false);
});

test('sinais: sem histórico vale a média da posição, e rodadas futuras não entram', () => {
  const atuacao = (rodada: number, atletaId: string, clubeId: string, adversarioId: string, zona: 'dir' | 'esq', ofensivo: number): Atuacao => ({
    rodada, partidaId: `${rodada}-${clubeId}-${adversarioId}`, atletaId, clubeId, adversarioId, emCasa: true, posicao: 'ata', pontos: ofensivo, ofensivo, zona,
  });
  const historico: Atuacao[] = [];
  for (let r = 1; r <= 6; r++) {
    // O clube D cede muito pelo seu lado esquerdo (atacado por quem joga na direita) e pouco pelo direito.
    historico.push(atuacao(r, `x${r}`, `c${r}`, 'D', 'dir', 10), atuacao(r, `y${r}`, `c${r}`, 'D', 'esq', 1));
  }
  historico.push(atuacao(9, 'futuro', 'c9', 'D', 'esq', 99));
  const sinais = prepararSinais(historico, 7);
  const base = { atletaId: 'novo', clubeId: 'N', adversarioId: 'D', emCasa: true, posicao: 'ata' as const };
  const pelaDireita = sinais({ ...base, zona: 'dir' }).vetor;
  const pelaEsquerda = sinais({ ...base, zona: 'esq' }).vetor;
  assert.equal(pelaDireita[4], 0); // todo mundo que jogou pela direita enfrentou D: a liga é o próprio D
  assert.equal(pelaEsquerda[4], 0);
  assert.equal(pelaDireita[1], pelaEsquerda[1]);
  assert.ok(Math.abs(pelaDireita[1] - 5.5) < 1e-9); // sem jogos, vale a média da posição
});

test('ajuste de pesos recupera uma relação linear e respeita os sinais desligados', () => {
  const linhas = [...Array(40).keys()].map((i) => ({ vetor: [1, i % 7, (i * 3) % 5], pontos: 2 + 0.5 * (i % 7) }));
  const pesos = ajustarPesos(linhas, [true, true, false]);
  assert.equal(pesos[2], 0);
  assert.ok(Math.abs(projetar(pesos, [1, 4, 0]) - 4) < 0.1);
});
