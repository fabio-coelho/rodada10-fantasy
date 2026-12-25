import assert from 'node:assert/strict';
import { test } from 'node:test';
import { golsDaPartida, mediana, minutoCorrente, mudancasDeScout } from '../src/ingestao/ao-vivo.ts';
import type { AtletaPontuado } from '../src/ingestao/rodada.ts';

const atleta = (id: string, scouts: Record<string, number>, pontuacao: number): AtletaPontuado => ({
  id,
  apelido: `Atleta ${id}`,
  clubeId: 'c1',
  posicao: 'ata',
  entrouEmCampo: true,
  scouts,
  pontuacao,
});

test('lista os scouts que mudaram entre duas leituras', () => {
  const antes = new Map([['1', atleta('1', { FD: 1 }, 1.2)], ['2', atleta('2', { DS: 2 }, 3)]]);
  const depois = [atleta('1', { FD: 1, G: 1 }, 9.2), atleta('2', { DS: 2 }, 3)];
  assert.deepEqual(mudancasDeScout(antes, depois), [
    { atletaId: '1', apelido: 'Atleta 1', clubeId: 'c1', scout: 'G', de: 0, para: 1, correcao: false, pontuacaoAntes: 1.2, pontuacaoDepois: 9.2 },
  ]);
});

test('scout que diminui ou some é marcado como correção', () => {
  const antes = new Map([['1', atleta('1', { A: 1, DS: 3 }, 9.5)]]);
  const mudancas = mudancasDeScout(antes, [atleta('1', { DS: 2 }, 3)]);
  assert.deepEqual(mudancas.map((m) => [m.scout, m.de, m.para, m.correcao]), [['A', 1, 0, true], ['DS', 3, 2, true]]);
});

test('atleta que aparece pela primeira vez conta a partir de zero', () => {
  const mudancas = mudancasDeScout(new Map(), [atleta('9', { FS: 2 }, 1)]);
  assert.deepEqual(mudancas.map((m) => [m.scout, m.de, m.para, m.pontuacaoAntes]), [['FS', 0, 2, 0]]);
});

test('estima o momento do gol pelo início do período e pelo minuto', () => {
  const inicioDoSegundoTempo = 1_800_000_000;
  const partida = {
    id: 7,
    periods: [
      { id: 1, started: inicioDoSegundoTempo - 3600, counts_from: 0, ticking: false, minutes: 47 },
      { id: 2, started: inicioDoSegundoTempo, counts_from: 45, ticking: true, minutes: 68 },
    ],
    events: [
      { id: 100, type_id: 14, period_id: 2, minute: 60, extra_minute: null, player_id: 5, player_name: 'Fulano' },
      { id: 101, type_id: 19, period_id: 2, minute: 62, player_id: 6, player_name: 'Amarelado' },
      { id: 102, type_id: 16, period_id: 3, minute: 80, player_id: 8, player_name: 'Sem período' },
    ],
  };
  const gols = golsDaPartida(partida);
  assert.equal(gols.length, 2, 'cartão não é gol');
  assert.equal(gols[0].ocorridoEm, (inicioDoSegundoTempo + 14.5 * 60) * 1000);
  assert.equal(gols[1].ocorridoEm, null);
  assert.equal(minutoCorrente(partida), 68);
  assert.equal(minutoCorrente({ periods: [{ ticking: false, minutes: 90 }] }), null);
});

test('mediana', () => {
  assert.equal(mediana([]), null);
  assert.equal(mediana([30, 10, 20]), 20);
  assert.equal(mediana([10, 20, 30, 40]), 25);
});
