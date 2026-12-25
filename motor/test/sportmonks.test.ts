import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { converterPartida } from '../src/provedores/sportmonks.ts';
import { pontuarJogador } from '../src/regras/scouts.ts';
import { pontuarTecnico } from '../src/regras/tecnico.ts';

// Arsenal 3 x 2 Manchester United, 20/12/2026, baixada da API como amostra.
const AMOSTRA = path.resolve(import.meta.dirname, '..', '..', 'dados', 'sportmonks-amostra', 'fixture_19722052.json');
const TEM_AMOSTRA = existsSync(AMOSTRA);
const carregar = () => converterPartida(JSON.parse(readFileSync(AMOSTRA, 'utf8')).data);

test('converte placar, clubes e técnicos da partida de amostra', { skip: !TEM_AMOSTRA }, () => {
  const { partida, atletas } = carregar();
  assert.equal(partida.golsMandante, 3);
  assert.equal(partida.golsVisitante, 2);

  const tecnicos = atletas.filter((a) => a.posicao === 'tec');
  assert.equal(tecnicos.length, 2);
  const vencedor = tecnicos.find((t) => t.clubeId === partida.mandanteId)!;
  const perdedor = tecnicos.find((t) => t.clubeId === partida.visitanteId)!;
  assert.deepEqual(vencedor.scouts, { V: 1 });
  assert.deepEqual(perdedor.scouts, {});
});

test('os scouts convertidos fecham com os totais da partida', { skip: !TEM_AMOSTRA }, () => {
  const { atletas } = carregar();
  const total = (scout: string) => atletas.reduce((soma, a) => soma + (a.scouts[scout] ?? 0), 0);

  assert.equal(total('G') + total('GC'), 5, 'gols');
  assert.equal(total('FT'), 2, 'finalizações na trave');
  assert.equal(total('FD'), 12 - total('G') - 1, 'finalizações no gol, sem os gols e sem a bola na trave contada como no gol');
  assert.equal(total('FF'), 6 - 1, 'finalizações para fora, sem a bola na trave contada como para fora');
  assert.equal(total('DS'), 22, 'desarmes');
  assert.equal(total('FC'), 23, 'faltas cometidas');
  assert.equal(total('DE'), 7, 'defesas');
  assert.equal(total('SG'), 0, 'ninguém passou sem sofrer gol');
  assert.equal(total('GS'), 5, 'gols sofridos pelos goleiros');
});

test('só quem tem minutos jogados entrou em campo', { skip: !TEM_AMOSTRA }, () => {
  const { atletas } = carregar();
  const jogadores = atletas.filter((a) => a.posicao !== 'tec');
  const emCampo = jogadores.filter((a) => a.entrouEmCampo);
  assert.ok(emCampo.length >= 22 && emCampo.length <= 32, `${emCampo.length} em campo`);
  assert.equal(jogadores.filter((a) => a.posicao === 'gol' && a.entrouEmCampo).length, 2);
});

test('a partida convertida pode ser pontuada pelas regras do jogo', { skip: !TEM_AMOSTRA }, () => {
  const { partida, atletas } = carregar();
  const pontos = new Map(atletas.filter((a) => a.posicao !== 'tec').map((a) => [a.id, pontuarJogador(a.posicao, a.scouts)]));
  for (const valor of pontos.values()) assert.ok(Number.isFinite(valor));

  const doClube = (clubeId: string) =>
    atletas.filter((a) => a.clubeId === clubeId && a.posicao !== 'tec').map((a) => pontos.get(a.id)!);
  const tecnicoVencedor = pontuarTecnico(doClube(partida.mandanteId), true);
  const tecnicoPerdedor = pontuarTecnico(doClube(partida.visitanteId), false);
  assert.ok(tecnicoVencedor > tecnicoPerdedor);
});

test('pontuarPartidas pontua jogadores e técnicos e usa a posição do cadastro', { skip: !TEM_AMOSTRA }, async () => {
  const { pontuarPartidas } = await import('../src/ingestao/rodada.ts');
  const bruta = JSON.parse(readFileSync(AMOSTRA, 'utf8')).data;

  const semCadastro = pontuarPartidas([bruta]);
  assert.equal(semCadastro.partidas.length, 1);
  assert.equal(semCadastro.completa, true);
  const bruno = semCadastro.atletas.find((a) => a.apelido === 'Bruno Fernandes')!;
  assert.equal(bruno.pontuacao, 20.9);
  const arteta = semCadastro.atletas.find((a) => a.posicao === 'tec' && a.scouts.V === 1)!;
  assert.equal(arteta.pontuacao, 6.8);

  // Um reserva defensor sem posição detalhada vira zagueiro, salvo se o cadastro disser outra coisa.
  const reserva = semCadastro.atletas.find((a) => a.posicao === 'zag' && !a.entrouEmCampo)!;
  const comCadastro = pontuarPartidas([bruta], [{ id: reserva.id, nome: reserva.apelido, clubeId: reserva.clubeId, posicao: 'lat' }]);
  assert.equal(comCadastro.atletas.find((a) => a.id === reserva.id)!.posicao, 'lat');
});

test('desfalques: suspensão e falta de condição de jogo são reconhecidas pelo motivo', async () => {
  const { desfalquesDasPartidas } = await import('../src/ingestao/rodada.ts');
  const ficha = (player_id: number, name: string, extra = {}) => ({ sideline: { player_id, category: 'injury', completed: false, end_date: null, type: { name }, ...extra } });
  const desfalques = desfalquesDasPartidas([
    { sidelined: [ficha(1, 'Hamstring Injury', { end_date: '2027-01-03' }), ficha(2, 'Yellow Card Suspension'), ficha(3, 'No Eligibility')] },
    { sidelined: [ficha(4, 'Knee Injury', { completed: true })] },
    {},
  ]);
  assert.deepEqual([...desfalques].map(([id, s]) => [id, s.tipo, s.ate]), [
    ['1', 'lesionado', '2027-01-03'],
    ['2', 'suspenso', null],
    ['3', 'indisponivel', null],
  ]);
});

test('motivo do desfalque sai em português, e o desconhecido passa como veio', async () => {
  const { traduzirMotivo } = await import('../src/ingestao/motivos.ts');
  assert.deepEqual(
    ['Hamstring Injury', 'Thigh Problems', 'Knee Surgery', 'Cruciate Ligament Tear', 'Indirect Card Suspension', 'No Eligibility', 'Knock', 'Achilles tendon rupture', 'Something New'].map(traduzirMotivo),
    ['Lesão no posterior da coxa', 'Problema na coxa', 'Cirurgia no joelho', 'Ruptura do ligamento cruzado', 'Suspenso por dois amarelos no mesmo jogo', 'Sem condição de jogo', 'Pancada', 'Ruptura do tendão de Aquiles', 'Something New'],
  );
});
