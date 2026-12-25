import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { criarServidor } from '../src/api/servidor.ts';
import { ArmazenamentoEmMemoria } from '../src/armazenamento/memoria.ts';
import type { Posicao } from '../src/regras/tipos.ts';
import { minimoParaValorizar } from '../src/regras/valorizacao.ts';
import { Jogo } from '../src/servicos/jogo.ts';

// 4-4-2: 1 gol, 2 lat, 2 zag, 4 mei, 2 ata, 1 tec, a 5 moedas cada.
const POSICOES: Posicao[] = ['gol', 'lat', 'lat', 'zag', 'zag', 'mei', 'mei', 'mei', 'mei', 'ata', 'ata', 'tec'];
const ATLETAS = POSICOES.map((posicao, i) => ({ id: `a${i + 1}`, nome: `Atleta ${i + 1}`, clubeId: 'c1', posicao, preco: 5 }));
const IDS = ATLETAS.map((a) => a.id);

const jogo = new Jogo(new ArmazenamentoEmMemoria(), 'teste-api');
const servidor = criarServidor(jogo);
let base = '';

const chamar = async (metodo: string, caminho: string, corpo?: unknown) => {
  const resposta = await fetch(base + caminho, {
    method: metodo,
    headers: { 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  return { status: resposta.status, json: (await resposta.json()) as any };
};

before(async () => {
  await new Promise<void>((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
after(() => servidor.close());

test('API: uma rodada inteira pelo HTTP', async () => {
  assert.deepEqual((await chamar('GET', '/mercado/status')).json, { erro: 'temporada_nao_aberta', detalhes: [] });
  await jogo.abrirTemporada(ATLETAS, 1);

  const status = await chamar('GET', '/mercado/status');
  assert.deepEqual(status.json, { rodada_atual: 1, status_mercado: 1, status: 'aberto' });

  const mercado = await chamar('GET', '/atletas/mercado');
  const minimo = minimoParaValorizar({ pontosDoJogoAnterior: 0, precoAntes: 5, jogosAntes: 0 });
  assert.ok(minimo > 0);
  assert.equal(mercado.json.atletas.length, 12);
  assert.deepEqual(mercado.json.atletas.find((a: any) => a.atleta_id === 'a12'), {
    atleta_id: 'a12', apelido: 'Atleta 12', clube_id: 'c1', posicao_id: 6,
    preco_num: 5, variacao_num: 0, media_num: 0, jogos_num: 0, pontos_num: 0, minimo_para_valorizar: minimo, inativo: false, ultimo_jogo: null, provavel: null, status: null, status_motivo: null, status_ate: null,
  });

  const criado = await chamar('POST', '/times', { dono: 'usuario-1', nome: 'Time do Teste' });
  assert.equal(criado.status, 201);
  assert.equal(criado.json.patrimonio, 100);
  assert.equal(criado.json.etiqueta, null);

  // Etiqueta opcional do time: só um rótulo, que pode ser trocado ou tirado.
  const etiquetado = await chamar('POST', '/times', { dono: 'usuario-3', nome: 'Para valorizar', etiqueta: 'valorizacao' });
  assert.equal(etiquetado.json.etiqueta, 'valorizacao');
  const trocado = await chamar('PATCH', `/times/${etiquetado.json.time_id}`, { nome: 'Tiro', etiqueta: 'tiro_curto' });
  assert.deepEqual([trocado.json.nome, trocado.json.etiqueta], ['Tiro', 'tiro_curto']);
  assert.equal((await chamar('PATCH', `/times/${etiquetado.json.time_id}`, { etiqueta: null })).json.etiqueta, null);
  assert.equal((await chamar('GET', `/times/${etiquetado.json.time_id}`)).json.nome, 'Tiro');
  assert.equal((await chamar('POST', '/times', { dono: 'usuario-3', nome: 'X', etiqueta: 'inventada' })).status, 400);
  assert.equal((await chamar('PATCH', '/times/nao-existe', { nome: 'X' })).status, 404);
  const id = criado.json.time_id;

  // Escalação inválida: capitão é o técnico.
  const invalida = await chamar('PUT', `/times/${id}/escalacao`, { esquema: '4-4-2', titulares: IDS, capitao_id: 'a12' });
  assert.equal(invalida.status, 422);
  assert.equal(invalida.json.erro, 'escalacao_invalida');
  assert.deepEqual(invalida.json.detalhes, ['tecnico_capitao']);

  const salva = await chamar('PUT', `/times/${id}/escalacao`, { esquema: '4-4-2', titulares: IDS, capitao_id: 'a10' });
  assert.equal(salva.status, 200);
  assert.equal(salva.json.escalacao.capitao_id, 'a10');
  assert.deepEqual((await chamar('GET', `/times/${id}`)).json, salva.json);
  assert.deepEqual((await chamar('GET', '/times?dono=usuario-1')).json, { times: [salva.json] });
  assert.deepEqual((await chamar('GET', '/times?dono=ninguem')).json, { times: [] });
  assert.deepEqual((await chamar('GET', '/esquemas')).json.esquemas['4-4-2'], { gol: 1, lat: 2, zag: 2, mei: 4, ata: 2, tec: 1 });

  await jogo.fecharMercado();
  assert.equal((await chamar('GET', '/mercado/status')).json.status_mercado, 2);
  const tarde = await chamar('PUT', `/times/${id}/escalacao`, { esquema: '4-4-2', titulares: IDS, capitao_id: 'a9' });
  assert.equal(tarde.status, 409);
  assert.equal(tarde.json.erro, 'mercado_fechado');

  await jogo.registrarPontuacoes(IDS.map((i) => ({ id: i, pontos: 2, entrouEmCampo: true, scouts: { DS: 1 } })), false);
  const rankingParcial = await chamar('GET', '/ranking');
  assert.deepEqual([rankingParcial.json.definitiva, rankingParcial.json.times[0].pontos_rodada, rankingParcial.json.times[0].pontos_total], [false, 25, 25]);
  const parcial = await chamar('GET', `/times/${id}/rodadas/1`);
  assert.equal(parcial.json.total, 11 * 2 + 3); // 11 a 2 pontos e o capitão a 3
  assert.deepEqual(parcial.json.escalacao, { esquema: '4-4-2', titulares: IDS, capitao_id: 'a10', reservas: [], reserva_de_luxo_id: null });
  assert.equal(parcial.json.definitiva, false);
  const pontuados = await chamar('GET', '/atletas/pontuados');
  assert.deepEqual(pontuados.json.atletas.a1, { pontuacao: 2, entrou_em_campo: true, scout: { DS: 1 } });
  assert.equal(pontuados.json.definitiva, false);

  await jogo.registrarPontuacoes(IDS.map((i) => ({ id: i, pontos: 2, entrouEmCampo: true, scouts: { DS: 1 } })), true);
  await jogo.fecharRodada();
  const final = await chamar('GET', `/times/${id}/rodadas/1`);
  assert.equal(final.json.total, 25);
  assert.equal(final.json.definitiva, true);
  assert.equal((await chamar('GET', '/atletas/pontuados?rodada=1')).json.definitiva, true);
  assert.deepEqual((await chamar('GET', `/times/${id}/rodadas`)).json.rodadas, [{ rodada: 1, total: 25, definitiva: true }]);
  assert.deepEqual((await chamar('GET', `/times/${etiquetado.json.time_id}/rodadas`)).json.rodadas, []);

  // Ranking: a rodada fechada entra no acumulado do time.
  const outro = await chamar('POST', '/times', { dono: 'usuario-2', nome: 'Sem escalação' });
  const ranking = await chamar('GET', '/ranking');
  assert.equal(ranking.json.rodada, 1);
  assert.equal(ranking.json.definitiva, true);
  assert.deepEqual(ranking.json.times.map((t: any) => [t.posicao, t.time_id, t.pontos_rodada, t.pontos_total]), [
    [1, id, 25, 25],
    [2, outro.json.time_id, null, 0],
    [3, etiquetado.json.time_id, null, 0],
  ]);

  // Ranking de um grupo: os inscritos de um torneio (por id) ou os times de um dono.
  assert.deepEqual((await chamar('GET', `/ranking?times=${outro.json.time_id},nao-existe`)).json.times.map((t: any) => [t.posicao, t.time_id]), [[1, outro.json.time_id]]);
  assert.deepEqual((await chamar('GET', '/ranking?dono=usuario-1')).json.times.map((t: any) => [t.posicao, t.time_id, t.pontos_total]), [[1, id, 25]]);
  assert.deepEqual((await chamar('GET', '/ranking?dono=ninguem')).json.times, []);

  // Ranking de um período de rodadas (torneio de várias rodadas): soma pontos e valorização.
  const ganho = Math.round(((await chamar('GET', `/times/${id}`)).json.patrimonio - 100) * 100) / 100;
  const periodo = await chamar('GET', `/ranking?de=1&ate=3&times=${id},${outro.json.time_id}`);
  assert.deepEqual([periodo.json.rodada_inicial, periodo.json.rodada_final, periodo.json.criterio, periodo.json.definitiva], [1, 3, 'pontos', false]);
  assert.deepEqual(periodo.json.times.map((t: any) => [t.posicao, t.time_id, t.pontos, t.valorizacao, t.rodadas]), [
    [1, id, 25, ganho, 1],
    [2, outro.json.time_id, 0, 0, 0],
  ]);
  assert.equal((await chamar('GET', '/ranking?de=1&ate=1&criterio=valorizacao')).json.definitiva, true);
  assert.equal((await chamar('GET', '/ranking?de=2&ate=1')).status, 400);
  assert.equal((await chamar('GET', '/ranking?de=1&ate=2&criterio=outro')).status, 400);

  await jogo.registrarClubes([{ id: 'c1', nome: 'Clube Um', abreviacao: 'CL1', escudo: 'https://exemplo/c1.png' }]);
  assert.deepEqual((await chamar('GET', '/clubes')).json.clubes.c1, { id: 'c1', nome: 'Clube Um', abreviacao: 'CL1', escudo: 'https://exemplo/c1.png' });
  await jogo.registrarPartidas(2, [
    { id: 'p1', mandanteId: 'c1', visitanteId: 'c2', golsMandante: null, golsVisitante: null, inicio: '2027-01-30T19:00:00.000Z', estado: 'NS', encerrada: false, semEfeito: false },
  ]);
  assert.deepEqual((await chamar('GET', '/partidas')).json, {
    rodada: 2,
    partidas: [{
      partida_id: 'p1', clube_casa_id: 'c1', clube_visitante_id: 'c2', placar_oficial_mandante: null, placar_oficial_visitante: null,
      partida_data: '2027-01-30T19:00:00.000Z', status: 'NS', encerrada: false, valida: true,
    }],
  });
  assert.deepEqual((await chamar('GET', '/partidas?rodada=9')).json.partidas, []);
  assert.deepEqual((await chamar('GET', '/mercado/status')).json, { rodada_atual: 2, status_mercado: 1, status: 'aberto' });
});

test('API: erros de entrada', async () => {
  assert.equal((await chamar('GET', '/nada')).status, 404);
  assert.equal((await chamar('GET', '/times/nao-existe')).status, 404);
  assert.equal((await chamar('GET', '/times/nao-existe/rodadas/1')).json.erro, 'time_inexistente');
  assert.equal((await chamar('POST', '/times', { dono: 'x' })).status, 400);
  assert.equal((await chamar('GET', '/atletas/pontuados?rodada=abc')).status, 400);
  const semJson = await fetch(base + '/times', { method: 'POST', body: 'isto não é json' });
  assert.equal(semJson.status, 400);
});

test('API com chave: só responde a quem traz a chave no cabeçalho', async () => {
  const protegido = criarServidor(jogo, { chave: 'chave-de-teste-com-mais-de-20' });
  await new Promise<void>((pronto) => protegido.listen(0, '127.0.0.1', pronto));
  const endereco = `http://127.0.0.1:${(protegido.address() as { port: number }).port}/mercado/status`;
  try {
    const sem = await fetch(endereco);
    assert.deepEqual([sem.status, await sem.json()], [401, { erro: 'nao_autorizado' }]);
    assert.equal((await fetch(endereco, { headers: { authorization: 'Bearer chave-errada' } })).status, 401);
    assert.equal((await fetch(endereco, { headers: { authorization: 'Bearer chave-de-teste-com-mais-de-20' } })).status, 200);
  } finally {
    await new Promise((fim) => protegido.close(fim));
  }
});
