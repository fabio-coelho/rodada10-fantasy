import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  chaveDaCopa,
  classificar,
  classificarGrupo,
  decidirDuelo,
  embaralhar,
  fasesDoMataMata,
  rodadasDaCopa,
  rodadasDosPontosCorridos,
  situacaoDaChave,
  situacaoDaCopa,
  situacaoDaRepescagem,
  sortearChave,
  sortearCopa,
  sortearTabela,
  type Consulta,
  type Desempenho,
} from '../src/regras/torneios.ts';

const times = (n: number) => [...Array(n).keys()].map((i) => `t${String(i + 1).padStart(2, '0')}`);
const d = (pontos: number, pontosDoCapitao = 0, custo = 100): Desempenho => ({ pontos, pontosDoCapitao, custo });
/** Pontuação fixa por time: quem tem o número maior sempre vence. */
const pelaForca: Consulta = (id) => d(Number(id.slice(1)));

test('sorteio: a mesma semente dá o mesmo resultado, em qualquer ordem de chegada', () => {
  const ids = times(10);
  assert.deepEqual(embaralhar(ids, 's1'), embaralhar([...ids].reverse(), 's1'));
  assert.notDeepEqual(embaralhar(ids, 's1'), embaralhar(ids, 's2'));
  assert.deepEqual([...embaralhar(ids, 's1')].sort(), ids);
});

test('duelo: pontos, depois capitão, depois custo, depois sorteio', () => {
  assert.deepEqual(decidirDuelo('a', d(50), 'b', d(49.99), 's'), { vencedor: 'a', criterio: 'pontos' });
  assert.deepEqual(decidirDuelo('a', d(50, 8), 'b', d(50, 9), 's'), { vencedor: 'b', criterio: 'capitao' });
  assert.deepEqual(decidirDuelo('a', d(50, 8, 90), 'b', d(50, 8, 95), 's'), { vencedor: 'a', criterio: 'custo' });
  const sorteado = decidirDuelo('a', d(50, 8, 90), 'b', d(50, 8, 90), 's');
  assert.equal(sorteado.criterio, 'sorteio');
  assert.equal(decidirDuelo('b', d(50, 8, 90), 'a', d(50, 8, 90), 's').vencedor, sorteado.vencedor);
});

test('mata-mata: número de fases e folgas na primeira fase', () => {
  assert.deepEqual([2, 4, 5, 8, 20, 32, 33].map(fasesDoMataMata), [1, 2, 3, 3, 5, 5, 6]);
  const chave = sortearChave(times(20), 's');
  assert.equal(chave.length, 32);
  assert.equal(chave.filter((p) => p === null).length, 12);
  const pares = [...Array(16).keys()].map((i) => [chave[2 * i], chave[2 * i + 1]]);
  assert.equal(pares.filter(([a, b]) => a && b).length, 4); // 8 times jogam a primeira fase
  assert.ok(pares.every(([a, b]) => a !== null || b !== null)); // nenhum duelo vazio
  assert.throws(() => sortearChave(['a'], 's'));
  assert.throws(() => sortearChave(['a', 'a'], 's'));
});

test('mata-mata: avança rodada a rodada até o campeão', () => {
  const chave = sortearChave(times(20), 's');
  const completo = situacaoDaChave(chave, 10, pelaForca, 's');
  assert.equal(completo.fases.length, 5);
  assert.deepEqual(completo.fases.map((f) => [f.rodada, f.duelos.length]), [[10, 16], [11, 8], [12, 4], [13, 2], [14, 1]]);
  assert.equal(completo.campeao, 't20');
  assert.equal(completo.fases[0].duelos.filter((x) => x.criterio === 'folga').length, 12);

  // Só a rodada 10 fechada: a primeira fase está decidida e a segunda tem os nomes, sem vencedor.
  const parcial = situacaoDaChave(chave, 10, (id, rodada) => (rodada === 10 ? pelaForca(id, rodada) : undefined), 's');
  assert.equal(parcial.campeao, undefined);
  assert.ok(parcial.fases[0].duelos.every((x) => x.vencedor));
  assert.ok(parcial.fases[1].duelos.every((x) => typeof x.a === 'string' && typeof x.b === 'string' && !x.vencedor));
  assert.ok(parcial.fases[2].duelos.every((x) => x.a === undefined && x.b === undefined));
});

test('pontos corridos: todos se enfrentam, uma vez por rodada', () => {
  assert.equal(rodadasDosPontosCorridos(20, false), 19);
  assert.equal(rodadasDosPontosCorridos(20, true), 38);
  assert.equal(rodadasDosPontosCorridos(5, false), 5);
  for (const n of [4, 5, 20]) {
    const ids = times(n);
    const tabela = sortearTabela(ids, 's');
    const confrontos = new Set(tabela.map((j) => [j.a, j.b].sort().join('x')));
    assert.equal(confrontos.size, (n * (n - 1)) / 2);
    assert.equal(tabela.length, (n * (n - 1)) / 2);
    for (let r = 1; r <= rodadasDosPontosCorridos(n, false); r++) {
      const naRodada = tabela.filter((j) => j.rodada === r).flatMap((j) => [j.a, j.b]);
      assert.equal(new Set(naRodada).size, naRodada.length);
      assert.equal(naRodada.length, n % 2 === 0 ? n : n - 1);
    }
  }
  const comReturno = sortearTabela(times(20), 's', true);
  assert.equal(comReturno.length, 380);
  assert.equal(Math.max(...comReturno.map((j) => j.rodada)), 38);
});

test('classificação: 3 por vitória, 1 por empate, desempates na ordem da regra', () => {
  const ids = times(4);
  const tabela = sortearTabela(ids, 's');
  const completa = classificar(ids, tabela, 5, pelaForca, 's');
  assert.equal(completa.completa, true);
  assert.deepEqual(completa.linhas.map((l) => [l.timeId, l.pontos, l.vitorias]), [['t04', 9, 3], ['t03', 6, 2], ['t02', 3, 1], ['t01', 0, 0]]);
  assert.equal(completa.linhas[0].soma, 12);

  // Todos empatam em tudo: 3 pontos cada, mesma soma. Decide o sorteio, sempre igual.
  const empatados = classificar(ids, tabela, 5, () => d(40), 's');
  assert.ok(empatados.linhas.every((l) => l.pontos === 3 && l.empates === 3));
  assert.deepEqual(empatados.linhas, classificar([...ids].reverse(), tabela, 5, () => d(40), 's').linhas);

  // Rodada ainda aberta: os jogos dela não entram.
  const parcial = classificar(ids, tabela, 5, (id, rodada) => (rodada < 7 ? pelaForca(id, rodada) : undefined), 's');
  assert.equal(parcial.completa, false);
  assert.ok(parcial.linhas.every((l) => l.jogos === 2));
});

test('classificação: empate em pontos, vitórias e soma decide no duelo entre eles', () => {
  // a vence b, b vence c, c vence a, todos com a mesma soma; depois a e b ficam à frente de c só no par.
  const jogos = [
    { rodada: 1, a: 'a', b: 'b' },
    { rodada: 2, a: 'a', b: 'c' },
    { rodada: 2, a: 'b', b: 'd' },
    { rodada: 1, a: 'c', b: 'd' },
  ];
  const pontos: Record<string, number[]> = { a: [60, 40], b: [50, 50], c: [45, 45], d: [40, 30] };
  const consulta: Consulta = (id, rodada) => d(pontos[id][rodada - 1]);
  // a: vence b (60x50), perde de c (40x45) -> 3 pts, soma 100. b: perde de a, vence d (50x30) -> 3 pts, soma 100.
  const { linhas } = classificar(['a', 'b', 'c', 'd'], jogos, 1, consulta, 's');
  assert.deepEqual(linhas.map((l) => l.timeId), ['c', 'a', 'b', 'd']);
});

test('copa: grupos de quatro, passam os dois que mais pontuam, mesmo grupo só se reencontra na final', () => {
  assert.deepEqual([8, 16, 32, 64].map((n) => rodadasDaCopa(n)), [3, 4, 5, 6]);
  assert.equal(rodadasDaCopa(16, 3), 6);
  assert.throws(() => sortearCopa(times(10), 's'));
  assert.throws(() => sortearCopa(times(4), 's'));
  const copa = sortearCopa(times(16), 's');
  assert.equal(copa.grupos.length, 4);
  assert.ok(copa.grupos.every((g) => g.length === 4));

  // Antes de a rodada dos grupos fechar não há chave.
  assert.equal(situacaoDaCopa(copa, 1, () => undefined, 's').mataMata, undefined);

  const fechada = situacaoDaCopa(copa, 1, pelaForca, 's');
  for (const [i, g] of fechada.grupos.entries()) {
    const esperados = [...copa.grupos[i]].sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)));
    assert.deepEqual(g.linhas.map((l) => l.timeId), esperados); // ordem pela pontuação
    assert.deepEqual([g.linhas[0].pontos, g.linhas[0].jogos], [Number(esperados[0].slice(1)), 1]);
  }
  const mataMata = fechada.mataMata!;
  assert.deepEqual(mataMata.fases.map((f) => [f.rodada, f.duelos.length]), [[2, 4], [3, 2], [4, 1]]);
  assert.equal(mataMata.campeao, 't16');
  const grupoDe = new Map(copa.grupos.flatMap((g, i) => g.map((t) => [t, i] as const)));
  const primeiros = new Set(fechada.grupos.map((g) => g.linhas[0].timeId));
  for (const duelo of mataMata.fases[0].duelos) {
    assert.notEqual(grupoDe.get(duelo.a as string), grupoDe.get(duelo.b as string));
    assert.notEqual(primeiros.has(duelo.a as string), primeiros.has(duelo.b as string)); // primeiro contra segundo
  }
  // Os dois classificados de cada grupo ficam em metades opostas da chave.
  const chave = chaveDaCopa(fechada.grupos);
  for (const g of fechada.grupos) {
    const [p, s] = [chave.indexOf(g.linhas[0].timeId), chave.indexOf(g.linhas[1].timeId)];
    assert.notEqual(p < chave.length / 2, s < chave.length / 2);
  }
});

test('copa: fase de grupos com mais de uma rodada soma as pontuações; empate vai para capitão, custo e sorteio', () => {
  const grupo = ['a', 'b', 'c', 'd'];
  const pontos: Record<string, Desempenho[]> = {
    a: [d(50, 5, 90), d(30, 5, 90)], // 80, capitão 10
    b: [d(40, 9, 90), d(40, 3, 90)], // 80, capitão 12
    c: [d(70, 1, 80), d(5, 1, 80)], // 75, custo 160
    d: [d(35, 1, 70), d(40, 1, 70)], // 75, custo 140: mais barato
  };
  const consulta: Consulta = (id, rodada) => pontos[id][rodada - 7];
  const completa = classificarGrupo(grupo, 7, 2, consulta, 's');
  assert.equal(completa.completa, true);
  assert.deepEqual(completa.linhas.map((l) => [l.timeId, l.pontos, l.jogos]), [['b', 80, 2], ['a', 80, 2], ['d', 75, 2], ['c', 75, 2]]);
  // Só a primeira rodada fechada: classificação provisória, grupo incompleto.
  const parcial = classificarGrupo(grupo, 7, 2, (id, rodada) => (rodada === 7 ? consulta(id, rodada) : undefined), 's');
  assert.equal(parcial.completa, false);
  assert.deepEqual(parcial.linhas.map((l) => l.timeId), ['c', 'a', 'b', 'd']);
  // Tudo igual: sorteio, sempre o mesmo.
  const iguais = classificarGrupo(grupo, 1, 1, () => d(10, 1, 50), 's').linhas.map((l) => l.timeId);
  assert.deepEqual(iguais, classificarGrupo([...grupo].reverse(), 1, 1, () => d(10, 1, 50), 's').linhas.map((l) => l.timeId));
});

test('copa com 12 times: seis classificados, os dois primeiros de melhor campanha folgam', () => {
  const copa = sortearCopa(times(12), 's');
  const { grupos, mataMata } = situacaoDaCopa(copa, 1, pelaForca, 's');
  const chave = chaveDaCopa(grupos);
  assert.equal(chave.length, 8);
  assert.equal(chave.filter((p) => p === null).length, 2);
  const folgam = mataMata!.fases[0].duelos.filter((x) => x.criterio === 'folga').map((x) => x.vencedor);
  const primeiros = new Set(grupos.map((g) => g.linhas[0].timeId));
  assert.equal(folgam.length, 2);
  assert.ok(folgam.every((t) => primeiros.has(t!)));
  assert.equal(mataMata!.campeao, 't12');
});

test('mata-mata com repescagem: quem perde um duelo da primeira fase disputa uma chave paralela', () => {
  // 13 times: 5 duelos e 3 folgas na primeira fase; os 5 perdedores vão para a repescagem.
  const chave = sortearChave(times(13), 's');
  const principal = situacaoDaChave(chave, 10, pelaForca, 's');
  const perdedores = principal.fases[0].duelos.filter((x) => x.a && x.b).map((x) => (x.vencedor === x.a ? x.b : x.a) as string);
  assert.equal(perdedores.length, 5);
  const repescagem = situacaoDaRepescagem(principal, pelaForca, 's')!;
  assert.deepEqual(repescagem.fases.map((f) => f.rodada), [11, 12, 13]); // começa na rodada seguinte e acaba antes da final
  const naRepescagem = repescagem.fases[0].duelos.flatMap((x) => [x.a, x.b]).filter((t) => typeof t === 'string');
  assert.deepEqual([...naRepescagem].sort(), [...perdedores].sort());
  assert.equal(repescagem.campeao, [...perdedores].sort().at(-1)); // o mais forte entre os perdedores

  // Primeira fase ainda aberta: a repescagem existe, mas espera.
  assert.equal(situacaoDaRepescagem(situacaoDaChave(chave, 10, () => undefined, 's'), () => undefined, 's'), null);
  // Com um duelo só na primeira fase não há com quem disputar.
  assert.equal(situacaoDaRepescagem(situacaoDaChave(sortearChave(times(3), 's'), 1, pelaForca, 's'), pelaForca, 's'), undefined);
});
