import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { criarServidor } from '../src/api/servidor.ts';
import { ArmazenamentoEmMemoria } from '../src/armazenamento/memoria.ts';
import type { Posicao } from '../src/regras/tipos.ts';
import { Jogo } from '../src/servicos/jogo.ts';

// 4-4-2 a 5 moedas cada; o atleta N faz N pontos por rodada.
const POSICOES: Posicao[] = ['gol', 'lat', 'lat', 'zag', 'zag', 'mei', 'mei', 'mei', 'mei', 'ata', 'ata', 'tec'];
const ATLETAS = POSICOES.map((posicao, i) => ({ id: `a${i + 1}`, nome: `Atleta ${i + 1}`, clubeId: 'c1', posicao, preco: 5 }));
const IDS = ATLETAS.map((a) => a.id);
const PONTOS = IDS.map((id, i) => ({ id, pontos: i + 1, entrouEmCampo: true, scouts: {} }));
const SOMA = 78; // 1 + 2 + ... + 12

const jogo = new Jogo(new ArmazenamentoEmMemoria(), 'teste-torneios');
const servidor = criarServidor(jogo);
let base = '';
const situacao = async (corpo: unknown) => {
  const resposta = await fetch(`${base}/torneios/situacao`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
  return { status: resposta.status, json: (await resposta.json()) as any };
};
before(async () => {
  await new Promise<void>((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
after(() => servidor.close());

test('torneios pela API: mata-mata e pontos corridos com a pontuação real dos times', async () => {
  await jogo.abrirTemporada(ATLETAS, 1);
  // Três times escalados, cada um com um capitão diferente, e um que nunca escala.
  const forte = await jogo.criarTime('u1', 'Forte');
  const medio = await jogo.criarTime('u2', 'Médio');
  const fraco = await jogo.criarTime('u3', 'Fraco');
  const ausente = await jogo.criarTime('u4', 'Ausente');
  for (const [time, capitaoId] of [[forte, 'a11'], [medio, 'a10'], [fraco, 'a6']] as const) {
    await jogo.salvarEscalacao(time.id, { esquema: '4-4-2', titulares: IDS, capitaoId, reservas: [] });
  }
  const times = [forte.id, medio.id, fraco.id, ausente.id];
  const total = { [forte.id]: SOMA + 5.5, [medio.id]: SOMA + 5, [fraco.id]: SOMA + 3, [ausente.id]: 0 };
  const mataMata = { formato: 'mata_mata', times, semente: 'torneio-1', rodada_inicial: 1 };

  // Antes da rodada: chave sorteada, nada decidido.
  const antes = (await situacao(mataMata)).json;
  assert.deepEqual([antes.rodada_inicial, antes.rodada_final, antes.rodada_atual, antes.campeao, antes.parciais], [1, 2, 1, null, null]);
  assert.equal(antes.times[forte.id].nome, 'Forte');
  assert.equal(antes.mata_mata.fases[0].duelos.length, 2);
  assert.ok(antes.mata_mata.fases[0].duelos.every((x: any) => x.vencedor === null && x.pontos_a === null));
  assert.deepEqual((await situacao(mataMata)).json, antes); // o mesmo pedido, a mesma chave

  // Rodada 1 em andamento: parciais, ainda sem vencedor.
  await jogo.fecharMercado();
  await jogo.registrarPontuacoes(PONTOS, false);
  const durante = (await situacao(mataMata)).json;
  assert.deepEqual(durante.parciais, total);
  assert.ok(durante.mata_mata.fases[0].duelos.every((x: any) => x.vencedor === null));

  // Rodada 1 fechada: semifinais decididas, final com os dois nomes.
  await jogo.registrarPontuacoes(PONTOS, true);
  await jogo.fecharRodada();
  const semis = (await situacao(mataMata)).json;
  for (const duelo of semis.mata_mata.fases[0].duelos) {
    assert.deepEqual([duelo.pontos_a, duelo.pontos_b], [total[duelo.a], total[duelo.b]]);
    assert.equal(duelo.vencedor, total[duelo.a] > total[duelo.b] ? duelo.a : duelo.b);
    assert.equal(duelo.criterio, 'pontos');
  }
  const final = semis.mata_mata.fases[1].duelos[0];
  assert.ok(final.a && final.b && final.vencedor === null);
  assert.equal(semis.campeao, null);

  // Rodada 2 fechada: campeão e vice.
  await jogo.fecharMercado();
  await jogo.registrarPontuacoes(PONTOS, true);
  await jogo.fecharRodada();
  const fim = (await situacao(mataMata)).json;
  assert.equal(fim.campeao, forte.id);
  assert.ok([medio.id, fraco.id].includes(fim.mata_mata.vice));

  // Pontos corridos com os mesmos times: duas das três rodadas jogadas.
  const corridos = (await situacao({ formato: 'pontos_corridos', times, semente: 'torneio-2', rodada_inicial: 1 })).json;
  assert.deepEqual([corridos.rodada_final, corridos.campeao, corridos.grupos[0].completa], [3, null, false]);
  const linhas = corridos.grupos[0].classificacao;
  assert.deepEqual(linhas.map((l: any) => l.jogos), [2, 2, 2, 2]);
  assert.deepEqual([linhas[0].time_id, linhas[0].pontos], [forte.id, 6]);
  assert.deepEqual([linhas[3].time_id, linhas[3].pontos], [ausente.id, 0]);
  assert.equal(corridos.grupos[0].jogos.length, 6);
  assert.equal(corridos.grupos[0].jogos.filter((j: any) => j.pontos_a !== null).length, 4);

  // Empate em tudo (o mesmo time dos dois lados não existe; aqui dois times iguais em pontos, capitão e custo).
  const gemeo = await jogo.criarTime('u5', 'Gêmeo');
  await jogo.salvarEscalacao(gemeo.id, { esquema: '4-4-2', titulares: IDS, capitaoId: 'a11', reservas: [] });
  await jogo.salvarEscalacao(forte.id, { esquema: '4-4-2', titulares: IDS, capitaoId: 'a11', reservas: [] });
  await jogo.fecharMercado();
  await jogo.registrarPontuacoes(PONTOS, true);
  await jogo.fecharRodada();
  const empate = (await situacao({ formato: 'mata_mata', times: [forte.id, gemeo.id], semente: 'torneio-3', rodada_inicial: 3 })).json;
  assert.equal(empate.mata_mata.fases[0].duelos[0].criterio, 'sorteio');
  assert.ok(empate.campeao);
});

test('torneios pela API: repescagem e regras de escalação do torneio', async () => {
  const meus = async (dono: string) => ((await (await fetch(`${base}/times?dono=${dono}`)).json()) as any).times[0].time_id as string;
  const times = [await meus('u1'), await meus('u2'), await meus('u3'), await meus('u4')];
  const pedido = { formato: 'mata_mata', times, semente: 'torneio-4', rodada_inicial: 1 };

  // Sem pedir, não há repescagem na resposta.
  assert.equal('repescagem' in (await situacao(pedido)).json, false);
  // Quatro times: dois duelos na primeira fase, os dois perdedores decidem a repescagem na rodada 2.
  const r = (await situacao({ ...pedido, repescagem: true })).json;
  const perdedores = r.mata_mata.fases[0].duelos.map((x: any) => (x.vencedor === x.a ? x.b : x.a));
  assert.equal(r.repescagem.fases.length, 1);
  assert.equal(r.repescagem.fases[0].rodada, 2);
  assert.deepEqual([r.repescagem.fases[0].duelos[0].a, r.repescagem.fases[0].duelos[0].b].sort(), [...perdedores].sort());
  assert.ok(perdedores.includes(r.repescagem.campeao));
  assert.notEqual(r.repescagem.campeao, r.campeao);

  // Teto de custo abaixo do que os times gastaram (60): todos os escalados ficam irregulares e entram com zero.
  const comTeto = (await situacao({ ...pedido, restricoes: { teto_de_custo: 50 } })).json;
  assert.deepEqual(Object.keys(comTeto.irregulares), ['1', '2']);
  assert.equal(Object.keys(comTeto.irregulares['1']).length, 3); // o quarto time nem escalou
  assert.deepEqual(comTeto.irregulares['1'][times[0]], ['teto_de_custo']);
  for (const duelo of comTeto.mata_mata.fases[0].duelos) assert.deepEqual([duelo.pontos_a, duelo.pontos_b], [0, 0]);
  // O teto vale pelos preços de quando o time foi escalado (60): a valorização depois da rodada 1 não o torna irregular.
  assert.deepEqual((await situacao({ ...pedido, restricoes: { teto_de_custo: 60, preco_maximo_por_atleta: 5 } })).json.irregulares, {});
  // Limites folgados: ninguém irregular, resultado igual ao sem regra.
  const folgado = (await situacao({ ...pedido, restricoes: { teto_de_custo: 500, preco_maximo_por_atleta: 50 } })).json;
  assert.deepEqual(folgado.irregulares, {});
  assert.deepEqual(folgado.mata_mata, (await situacao(pedido)).json.mata_mata);
  // Todos os atletas são do mesmo clube: no máximo 5 por clube deixa todos irregulares.
  const porClube = (await situacao({ ...pedido, restricoes: { maximo_por_clube: 5 } })).json;
  assert.deepEqual(porClube.irregulares['1'][times[1]], ['maximo_por_clube']);
  assert.equal((await situacao({ ...pedido, restricoes: { teto_de_custo: -1 } })).status, 400);
  assert.equal((await situacao({ ...pedido, restricoes: 'nenhuma' })).status, 400);
});

test('limites do torneio no time: a escalação que passa deles é recusada ao salvar', async () => {
  const chamar = async (metodo: string, caminho: string, corpo?: unknown) => {
    const resposta = await fetch(base + caminho, { method: metodo, headers: { 'content-type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    return { status: resposta.status, json: (await resposta.json()) as any };
  };
  const time = (await chamar('POST', '/times', { dono: 'u7', nome: 'Com teto' })).json;
  assert.equal(time.limites, null);
  const escalacao = { esquema: '4-4-2', titulares: IDS, capitao_id: 'a10' };
  const custo = (await chamar('GET', '/atletas/mercado')).json.atletas.reduce((soma: number, a: any) => soma + a.preco_num, 0);
  assert.ok(custo <= 100);

  // Teto abaixo do custo: recusa, mesmo com patrimônio sobrando.
  const comTeto = await chamar('PATCH', `/times/${time.time_id}`, { limites: { teto_de_custo: custo - 1 } });
  assert.deepEqual(comTeto.json.limites, { teto_de_custo: custo - 1, maximo_por_clube: null, preco_maximo_por_atleta: null });
  const recusada = await chamar('PUT', `/times/${time.time_id}/escalacao`, escalacao);
  assert.deepEqual([recusada.status, recusada.json.erro, recusada.json.detalhes], [422, 'escalacao_invalida', ['teto_de_custo']]);

  // Os três limites de uma vez: todos os atletas são do mesmo clube e algum custa mais que o preço máximo.
  await chamar('PATCH', `/times/${time.time_id}`, { limites: { teto_de_custo: custo - 1, maximo_por_clube: 5, preco_maximo_por_atleta: 0.5 } });
  assert.deepEqual((await chamar('PUT', `/times/${time.time_id}/escalacao`, escalacao)).json.detalhes, ['teto_de_custo', 'maximo_por_clube', 'preco_maximo_por_atleta']);

  // Com teto, é ele que conta, e não o patrimônio: um teto acima do patrimônio deixa gastar mais que o patrimônio.
  const rico = (await chamar('PATCH', `/times/${time.time_id}`, { limites: { teto_de_custo: 1000 } })).json;
  assert.ok(rico.patrimonio < 1000);
  // Limites folgados ou retirados: aceita.
  await chamar('PATCH', `/times/${time.time_id}`, { limites: { teto_de_custo: custo, maximo_por_clube: 12 } });
  assert.equal((await chamar('PUT', `/times/${time.time_id}/escalacao`, escalacao)).status, 200);
  // Inscrição com o time já escalado: limite em que a escalação não cabe é recusado e o time fica como estava.
  const inscricao = await chamar('PATCH', `/times/${time.time_id}`, { limites: { teto_de_custo: custo - 1, maximo_por_clube: 5 } });
  assert.deepEqual([inscricao.status, inscricao.json.erro, inscricao.json.detalhes], [422, 'escalacao_invalida', ['teto_de_custo', 'maximo_por_clube']]);
  assert.deepEqual((await chamar('GET', `/times/${time.time_id}`)).json.limites, { teto_de_custo: custo, maximo_por_clube: 12, preco_maximo_por_atleta: null });
  const semLimites = await chamar('PATCH', `/times/${time.time_id}`, { limites: null });
  assert.equal(semLimites.json.limites, null);
  assert.equal(semLimites.json.nome, 'Com teto');
  assert.equal((await chamar('PATCH', `/times/${time.time_id}`, { limites: { teto_de_custo: 0 } })).status, 400);
});

test('torneios pela API: pedidos inválidos', async () => {
  const um = await jogo.criarTime('u9', 'Só');
  assert.equal((await situacao({ formato: 'liga', times: [um.id], semente: 's', rodada_inicial: 1 })).status, 400);
  assert.equal((await situacao({ formato: 'mata_mata', times: [um.id], semente: 's', rodada_inicial: 0 })).status, 400);
  assert.equal((await situacao({ formato: 'mata_mata', times: [um.id], rodada_inicial: 1 })).status, 400);
  const sozinho = await situacao({ formato: 'mata_mata', times: [um.id], semente: 's', rodada_inicial: 1 });
  assert.deepEqual([sozinho.status, sozinho.json.erro], [422, 'torneio_invalido']);
  const copa = await situacao({ formato: 'copa', times: [um.id, um.id], semente: 's', rodada_inicial: 1 });
  assert.equal(copa.status, 422);
  const fantasma = await situacao({ formato: 'mata_mata', times: [um.id, 'nao-existe'], semente: 's', rodada_inicial: 1 });
  assert.deepEqual([fantasma.status, fantasma.json.erro], [404, 'time_inexistente']);
});
