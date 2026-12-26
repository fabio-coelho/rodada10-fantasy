import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { criarServidor } from '../src/api/servidor.ts';
import { ArmazenamentoEmMemoria } from '../src/armazenamento/memoria.ts';
import type { Posicao } from '../src/regras/tipos.ts';
import { Jogo } from '../src/servicos/jogo.ts';

// 4-4-2 a 5 moedas cada (time de 60); o atleta N faz N pontos por rodada.
const POSICOES: Posicao[] = ['gol', 'lat', 'lat', 'zag', 'zag', 'mei', 'mei', 'mei', 'mei', 'ata', 'ata', 'tec'];
const ATLETAS = POSICOES.map((posicao, i) => ({ id: `a${i + 1}`, nome: `Atleta ${i + 1}`, clubeId: 'c1', posicao, preco: 5 }));
const IDS = ATLETAS.map((a) => a.id);
const PONTOS = IDS.map((id, i) => ({ id, pontos: i + 1, entrouEmCampo: true, scouts: {} }));

const armazenamento = new ArmazenamentoEmMemoria();
const jogo = new Jogo(armazenamento, 'teste-vitrine');
const servidor = criarServidor(jogo);
let base = '';
const chamar = async (metodo: string, caminho: string, corpo?: unknown) => {
  const resposta = await fetch(base + caminho, { method: metodo, headers: { 'content-type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  return { status: resposta.status, json: (await resposta.json()) as any };
};
before(async () => {
  await new Promise<void>((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
after(() => servidor.close());

test('vitrine: criar, inscrever até o início e torneio de valorização', async () => {
  await jogo.abrirTemporada(ATLETAS, 1);
  const a = await jogo.criarTime('u1', 'A');
  const b = await jogo.criarTime('u2', 'B');
  const c = await jogo.criarTime('u3', 'C');
  await jogo.salvarEscalacao(a.id, { esquema: '4-4-2', titulares: IDS, capitaoId: 'a11', reservas: [] });
  await jogo.salvarEscalacao(b.id, { esquema: '4-4-2', titulares: IDS, capitaoId: 'a6', reservas: [] });

  // Torneio com teto de 50: o time já escalado por 60 não entra; o que ainda não escalou entra e passa a ter o teto.
  const comTeto = await chamar('POST', '/torneios', { nome: 'Teto 50', criado_por: 'u1', formato: 'valorizacao', rodada_inicial: 1, rodadas: 2, restricoes: { teto_de_custo: 50 } });
  assert.deepEqual([comTeto.status, comTeto.json.situacao, comTeto.json.inscricoes_abertas, comTeto.json.times], [201, 'inscricoes', true, []]);
  const recusada = await chamar('POST', `/torneios/${comTeto.json.torneio_id}/inscricoes`, { time_id: a.id });
  assert.deepEqual([recusada.status, recusada.json.erro, recusada.json.detalhes], [422, 'escalacao_invalida', ['teto_de_custo']]);
  const aceita = await chamar('POST', `/torneios/${comTeto.json.torneio_id}/inscricoes`, { time_id: c.id });
  assert.deepEqual([aceita.status, aceita.json.times, aceita.json.rodada_final], [200, [c.id], null]);
  assert.match(aceita.json.problema, /pelo menos 2 times/);
  // Antes de inscrever, a tela pergunta quais times do dono cabem nas regras.
  const diante = async (dono: string) => (await chamar('GET', `/torneios/${comTeto.json.torneio_id}?dono=${dono}`)).json.meus_times;
  assert.deepEqual(await diante('u1'), [{ time_id: a.id, nome: 'A', inscrito: false, escalado: true, etiqueta: null, escudo: null, custo: 60, fora_das_regras: ['teto_de_custo'] }]);
  assert.deepEqual(await diante('u3'), [{ time_id: c.id, nome: 'C', inscrito: true, escalado: false, etiqueta: null, escudo: null, custo: null, fora_das_regras: [] }]);
  assert.equal((await chamar('GET', `/torneios/${comTeto.json.torneio_id}`)).json.meus_times, undefined);
  assert.equal((await chamar('GET', `/times/${c.id}`)).json.limites.teto_de_custo, 50);
  assert.equal((await chamar('GET', '/times?dono=u3')).json.times[0].limites.teto_de_custo, 50);
  // O teto do torneio vale na escalação: 60 moedas não passam.
  const cara = await chamar('PUT', `/times/${c.id}/escalacao`, { esquema: '4-4-2', titulares: IDS, capitao_id: 'a10' });
  assert.deepEqual([cara.status, cara.json.detalhes], [422, ['teto_de_custo']]);
  // Retirado do torneio, o time fica sem o limite.
  assert.deepEqual((await chamar('DELETE', `/torneios/${comTeto.json.torneio_id}/inscricoes/${c.id}`)).json.times, []);
  assert.equal((await chamar('GET', `/times/${c.id}`)).json.limites, null);

  // Torneio de valorização de duas rodadas, sem regras: A, B e C (que nunca escala).
  const capa = 'data:image/png;base64,iVBORw0KGgo=';
  const livre = (await chamar('POST', '/torneios', { nome: 'Valorização', descricao: '  Duas rodadas.\nVence quem mais valoriza. ', capa, criado_por: 'u2', formato: 'valorizacao', rodada_inicial: 1, rodadas: 2 })).json;
  assert.deepEqual([livre.descricao, livre.capa, comTeto.json.descricao, comTeto.json.capa], ['Duas rodadas.\nVence quem mais valoriza.', capa, null, null]);
  // Edição sem inscritos: tudo muda, inclusive formato e regras.
  const editado = await chamar('PATCH', `/torneios/${livre.torneio_id}`, { nome: 'Copa?', formato: 'copa', rodadas_de_grupos: 2, restricoes: { maximo_por_clube: 3 }, descricao: '' });
  assert.deepEqual([editado.status, editado.json.nome, editado.json.formato, editado.json.rodadas, editado.json.rodadas_de_grupos, editado.json.restricoes.maximo_por_clube, editado.json.descricao, editado.json.capa],
    [200, 'Copa?', 'copa', null, 2, 3, null, capa]);
  assert.equal((await chamar('PATCH', `/torneios/${livre.torneio_id}`, { rodada_inicial: 0 })).status, 400);
  const devolta = (await chamar('PATCH', `/torneios/${livre.torneio_id}`, { nome: 'Valorização', formato: 'valorizacao', rodadas: 2, restricoes: null, descricao: 'Duas rodadas.' })).json;
  assert.deepEqual([devolta.formato, devolta.rodadas, devolta.rodadas_de_grupos, devolta.restricoes, devolta.criado_por], ['valorizacao', 2, null, null, 'u2']);
  // Copa criada sem dizer a duração da fase de grupos: três rodadas.
  const copaPadrao = (await chamar('POST', '/torneios', { nome: 'Copa padrão', criado_por: 'u2', formato: 'copa', rodada_inicial: 1 })).json;
  assert.equal(copaPadrao.rodadas_de_grupos, 3);
  assert.equal((await chamar('DELETE', `/torneios/${copaPadrao.torneio_id}`)).status, 200);
  for (const ruim of [{ capa: 'https://exemplo.com/capa.png' }, { capa: 'data:text/html;base64,PGI+' }, { descricao: 'x'.repeat(2001) }]) {
    assert.equal((await chamar('POST', '/torneios', { nome: 'Ruim', criado_por: 'u2', formato: 'valorizacao', rodada_inicial: 1, ...ruim })).status, 400);
  }
  for (const time of [a, b, c, a]) assert.equal((await chamar('POST', `/torneios/${livre.torneio_id}/inscricoes`, { time_id: time.id })).status, 200);
  // Com times inscritos: nome, descrição e capa ainda mudam; o resto, não.
  const travado = await chamar('PATCH', `/torneios/${livre.torneio_id}`, { rodadas: 5 });
  assert.deepEqual([travado.status, travado.json.erro], [422, 'torneio_invalido']);
  const retocado = (await chamar('PATCH', `/torneios/${livre.torneio_id}`, { descricao: 'Nova descrição', capa: '' })).json;
  assert.deepEqual([retocado.descricao, retocado.capa, retocado.rodadas, retocado.times.length], ['Nova descrição', null, 2, 3]);
  assert.equal((await chamar('PATCH', '/torneios/nao-existe', { nome: 'x' })).status, 404);
  const vitrine = (await chamar('GET', '/torneios')).json.torneios;
  assert.deepEqual(vitrine.map((t: any) => [t.nome, t.times.length, t.situacao, t.rodada_final]), [['Teto 50', 0, 'inscricoes', null], ['Valorização', 3, 'inscricoes', 2]]);
  const aberto = (await chamar('GET', `/torneios/${livre.torneio_id}`)).json;
  assert.equal(aberto.andamento, null);
  assert.deepEqual(aberto.inscritos.map((i: any) => [i.nome, i.escalado]), [['A', true], ['B', true], ['C', false]]);

  // Mercado fechado: a inscrição acaba e o torneio começa.
  await jogo.fecharMercado();
  assert.deepEqual((await chamar('POST', `/torneios/${livre.torneio_id}/inscricoes`, { time_id: c.id })).json.erro, 'inscricoes_encerradas');
  assert.equal((await chamar('DELETE', `/torneios/${livre.torneio_id}/inscricoes/${c.id}`)).status, 409);
  assert.equal((await chamar('POST', '/torneios', { nome: 'Tarde', criado_por: 'u1', formato: 'mata_mata', rodada_inicial: 1 })).status, 422);
  await jogo.registrarPontuacoes(PONTOS, true);
  await jogo.fecharRodada();

  const meio = (await chamar('GET', `/torneios/${livre.torneio_id}`)).json;
  assert.deepEqual([meio.situacao, meio.rodada_final, meio.andamento.campeao], ['em_andamento', 2, null]);
  const [primeiro, segundo, terceiro] = meio.andamento.valorizacao;
  // A e B têm os mesmos titulares, logo a mesma valorização: decide a soma de pontos (o capitão de A pontua mais).
  assert.deepEqual([primeiro.time_id, segundo.time_id, terceiro.time_id], [a.id, b.id, c.id]);
  assert.equal(primeiro.valorizacao, segundo.valorizacao);
  assert.ok(primeiro.valorizacao !== 0 && primeiro.pontos > segundo.pontos);
  assert.deepEqual([primeiro.por_rodada[0], primeiro.por_rodada[1]], [primeiro.valorizacao, null]);
  assert.deepEqual([terceiro.valorizacao, terceiro.pontos, terceiro.por_rodada], [0, 0, [0, null]]);
  // A valorização do torneio é a variação do patrimônio do time na rodada.
  assert.equal(Math.round((60 + primeiro.valorizacao) * 100), Math.round(((await chamar('GET', `/times/${a.id}`)).json.patrimonio - 40) * 100));
  assert.deepEqual((await chamar('GET', `/torneios/${livre.torneio_id}`)).json, meio); // o mesmo sorteio a cada consulta

  // Quem não fechou o formato até o início não é formado.
  const vazio = (await chamar('GET', `/torneios/${comTeto.json.torneio_id}`)).json;
  assert.deepEqual([vazio.situacao, vazio.andamento], ['nao_formado', null]);

  await jogo.fecharMercado();
  await jogo.registrarPontuacoes(PONTOS, true);
  await jogo.fecharRodada();
  const fim = (await chamar('GET', `/torneios/${livre.torneio_id}`)).json;
  assert.deepEqual([fim.situacao, fim.andamento.campeao], ['encerrado', a.id]);
  assert.ok(fim.andamento.valorizacao[0].por_rodada.every((v: unknown) => typeof v === 'number'));

  // O mesmo torneio pelo pedido sem guarda, como o site faria.
  const semGuarda = await chamar('POST', '/torneios/situacao', { formato: 'valorizacao', times: [a.id, b.id, c.id], semente: 's', rodada_inicial: 1, rodadas: 2 });
  assert.deepEqual(semGuarda.json.valorizacao.map((l: any) => l.valorizacao), fim.andamento.valorizacao.map((l: any) => l.valorizacao));
  assert.equal((await chamar('POST', '/torneios/situacao', { formato: 'valorizacao', times: [a.id, b.id], semente: 's', rodada_inicial: 1, rodadas: 0 })).status, 422);

  // Os torneios vão junto no estado exportado e voltam na importação.
  const copia = new ArmazenamentoEmMemoria();
  await copia.importar(armazenamento.exportar());
  assert.equal((await copia.torneios('teste-vitrine')).length, 2);

  assert.equal((await chamar('DELETE', `/torneios/${livre.torneio_id}`)).status, 200);
  assert.deepEqual([(await chamar('GET', `/torneios/${livre.torneio_id}`)).status, (await chamar('GET', '/torneios')).json.torneios.length], [404, 1]);
  assert.equal((await chamar('POST', '/torneios', { nome: 'X', criado_por: 'u1', formato: 'bolao', rodada_inicial: 3 })).status, 400);
});

test('escudo do time: guardado na criação, trocado e tirado na edição, recusado quando inválido', async () => {
  const escudo = { formato: 'hexagono', padrao: 'faixa_diagonal', simbolo: 'estrela', cores: ['#0B6B3A', '#ffffff', '#f2c230'] };
  const criado = await chamar('POST', '/times', { dono: 'u9', nome: 'Com escudo', escudo });
  assert.deepEqual([criado.status, criado.json.escudo], [201, { ...escudo, cores: ['#0b6b3a', '#ffffff', '#f2c230'] }]);
  assert.equal((await chamar('POST', '/times', { dono: 'u9', nome: 'Sem escudo' })).json.escudo, null);
  for (const ruim of [{ ...escudo, formato: 'estrela' }, { ...escudo, cores: ['red', '#fff', '#000000'] }, { ...escudo, cores: ['#000000', '#ffffff'] }, 'hexagono']) {
    assert.equal((await chamar('PATCH', `/times/${criado.json.time_id}`, { escudo: ruim })).status, 400);
  }
  const trocado = await chamar('PATCH', `/times/${criado.json.time_id}`, { escudo: { ...escudo, simbolo: 'letra' } });
  assert.deepEqual([trocado.json.escudo.simbolo, trocado.json.nome], ['letra', 'Com escudo']);
  assert.equal((await chamar('GET', '/ranking?dono=u9')).json.times.find((t: any) => t.nome === 'Com escudo').escudo.formato, 'hexagono');
  assert.equal((await chamar('PATCH', `/times/${criado.json.time_id}`, { escudo: null })).json.escudo, null);
});
