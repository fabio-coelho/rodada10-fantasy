import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ArmazenamentoEmArquivo } from '../src/armazenamento/arquivo.ts';
import { pontuarPartidas } from '../src/ingestao/rodada.ts';
import { montarTime } from '../src/servicos/escalador-automatico.ts';
import { Jogo } from '../src/servicos/jogo.ts';
import { passo } from '../src/servicos/operador.ts';

// Arsenal 3 x 2 Manchester United, baixada da API como amostra.
const AMOSTRA = path.resolve(import.meta.dirname, '..', '..', 'dados', 'sportmonks-amostra', 'fixture_19722052.json');
const TEM_AMOSTRA = existsSync(AMOSTRA);
const HORA = 3_600_000;

test('operador: fecha o mercado, grava parciais e fecha a rodada, guardando tudo em arquivo', { skip: !TEM_AMOSTRA }, async () => {
  const encerrada = JSON.parse(readFileSync(AMOSTRA, 'utf8')).data;
  const inicio = encerrada.starting_at_timestamp * 1000;
  const emAndamento = { ...encerrada, state: { short_name: '2nd', state: 'INPLAY_2ND_HALF' } };
  // Um atleta da partida vem na lista de desfalques do provedor.
  const lesionado = pontuarPartidas([encerrada]).atletas.find((a) => a.posicao !== 'tec' && !a.entrouEmCampo)!;
  emAndamento.sidelined = [{ player_id: Number(lesionado.id), sideline: { player_id: Number(lesionado.id), category: 'injury', completed: false, end_date: '2027-02-01', type: { name: 'Knee Injury' } } }];
  let partida = emAndamento;
  // Junto vêm uma partida adiada (com os mesmos atletas, que não podem pontuar por ela)
  // e uma remarcada para dez dias depois: nenhuma das duas segura a rodada.
  const adiada = { ...encerrada, id: 1, name: 'Adiada', state: { state: 'POSTPONED' } };
  const remarcada = { ...encerrada, id: 2, name: 'Remarcada', state: { state: 'NS' }, starting_at_timestamp: encerrada.starting_at_timestamp + 10 * 86_400 };
  // O provedor também dá o elenco dos clubes: todos da partida menos um, mais um contratado que ainda não jogou.
  const daAmostra = pontuarPartidas([encerrada]).atletas.filter((a) => a.posicao !== 'tec');
  const dispensado = daAmostra.find((a) => !a.entrouEmCampo && a.id !== lesionado.id)!;
  const contratado = { id: 'contratado', nome: 'Contratado', clubeId: daAmostra[0].clubeId, posicao: 'ata' as const };
  const fonte = {
    partidasDaRodada: async (numero: number) => (numero === 5 ? [adiada, partida, remarcada] : []),
    elencos: async () => [...daAmostra.filter((a) => a !== dispensado).map((a) => ({ id: a.id, nome: a.apelido, clubeId: a.clubeId, posicao: a.posicao })), contratado],
  };

  const pasta = await mkdtemp(path.join(tmpdir(), 'operador-'));
  const arquivo = path.join(pasta, 'estado.json');
  try {
    // Mercado com os atletas da própria partida, todos a 5 moedas.
    let armazenamento = await ArmazenamentoEmArquivo.abrir(arquivo);
    let jogo = new Jogo(armazenamento, 'teste:1');
    const daPartida = pontuarPartidas([encerrada]).atletas;
    // Um jogador que entrou em campo fica fora do mercado, como uma contratação recente.
    const estreante = daPartida.filter((a) => a.entrouEmCampo && a.posicao !== 'tec').sort((a, b) => a.pontuacao - b.pontuacao)[0];
    // Outro está no mercado pelo clube anterior: jogou a rodada já pelo novo.
    const transferido = daPartida.find((a) => a.entrouEmCampo && a.posicao !== 'tec' && a !== estreante)!;
    await jogo.abrirTemporada(daPartida.filter((a) => a !== estreante).map((a) => ({ id: a.id, nome: a.apelido, clubeId: a === transferido ? 'clube-antigo' : a.clubeId, posicao: a.posicao, preco: 5 })), 5);
    const clubeDoDemitido = daPartida.find((a) => a.posicao === 'tec')!.clubeId;
    await jogo.incluirAtletas([{ id: 'tec-demitido', nome: 'Demitido', clubeId: clubeDoDemitido, posicao: 'tec', preco: 5 }]);
    const time = await jogo.criarTime('teste', 'Time');
    const pontosDe = new Map(daPartida.map((a) => [a.id, a.entrouEmCampo ? a.pontuacao : -99]));
    await jogo.salvarEscalacao(time.id, montarTime(await jogo.atletas(), '3-4-3', 100, (a) => pontosDe.get(a.id)!, 0));
    await armazenamento.gravar();

    // Cada passo reabre o arquivo, como acontece entre duas execuções agendadas.
    const darPasso = async (agora: number) => {
      armazenamento = await ArmazenamentoEmArquivo.abrir(arquivo);
      jogo = new Jogo(armazenamento, 'teste:1');
      const resultado = await passo({ jogo, fonte, agora: new Date(agora), esperaMs: 12 * HORA });
      await armazenamento.gravar();
      return resultado;
    };

    const antes = await darPasso(inicio - 61_000);
    assert.equal(antes.acao, 'aguardando');
    assert.equal((await jogo.mercado()).status, 'aberto');
    // A tabela da rodada e os clubes já ficam guardados antes do primeiro jogo.
    assert.deepEqual((await jogo.partidas(5)).map((p) => [p.estado, p.semEfeito]), [['POSTPONED', true], ['INPLAY_2ND_HALF', false]]);
    assert.deepEqual((await jogo.clubes()).map((c) => c.nome).sort(), ['Arsenal', 'Manchester United']);
    assert.equal(await armazenamento.gravar(), false); // nada mudou desde a última gravação
    // O desfalque que o provedor lista para a partida aparece no atleta.
    assert.deepEqual((await jogo.atletas()).filter((a) => a.status).map((a) => [a.id, a.status]), [
      [lesionado.id, { tipo: 'lesionado', motivo: 'Lesão no joelho', ate: '2027-02-01' }],
    ]);

    // Com a escalação da partida divulgada, cada jogador fica marcado como titular ou reserva; técnico não.
    const papeis: Record<string, number> = {};
    for (const a of await jogo.atletas()) papeis[a.ultimoJogo ?? 'nenhum'] = (papeis[a.ultimoJogo ?? 'nenhum'] ?? 0) + 1;
    // Dos 22 titulares, ficam de fora o que ainda não está no mercado e o que está nele por outro clube, se forem titulares.
    assert.ok(papeis.titular >= 20 && papeis.titular <= 22);
    assert.ok(papeis.reserva >= 14);
    assert.equal((await jogo.atletas()).some((a) => a.posicao === 'tec' && a.ultimoJogo), false);

    // Com a escalação já divulgada, os onze de cada clube ficam também como prováveis da rodada.
    const provaveis = (await jogo.atletas()).filter((a) => a.provavel).length;
    assert.ok(provaveis >= 20 && provaveis <= 22);
    assert.equal((await jogo.atletas()).filter((a) => a.provavel === false).length > 10, true);

    // O mercado fecha um minuto antes do início da primeira partida.
    const noInicio = await darPasso(inicio - 60_000);
    assert.equal(noInicio.acao, 'parciais');
    assert.equal(noInicio.fechouMercado, true);
    assert.equal((await jogo.mercado()).status, 'fechado');
    const parcial = await jogo.pontuacaoDoTime(time.id, 5);
    assert.equal(parcial.definitiva, false);
    assert.ok(parcial.total > 0);

    // Partida encerrada, mas ainda dentro do prazo de espera: continua parcial.
    partida = encerrada;
    const noPrazo = await darPasso(inicio + 13 * HORA);
    assert.equal(noPrazo.acao, 'parciais');
    assert.equal(noPrazo.fechouMercado, false);
    assert.deepEqual(noPrazo.partidas.map((p) => [p.encerrada, p.semEfeito]), [[false, true], [true, false]]);
    assert.deepEqual(noPrazo.partidasForaDaJanela, ['Remarcada']);

    const depois = await darPasso(inicio + 14 * HORA + 60_000);
    assert.equal(depois.acao, 'rodada_fechada');
    assert.deepEqual(await jogo.mercado(), { competicao: 'teste:1', rodada: 6, status: 'aberto' });
    const final = await jogo.pontuacaoDoTime(time.id, 5);
    assert.equal(final.definitiva, true);
    assert.equal(final.total, parcial.total);
    assert.deepEqual((await jogo.partidas(5)).map((p) => [p.golsMandante, p.golsVisitante, p.encerrada]), [[3, 2, false], [3, 2, true]]);
    assert.equal((await jogo.ranking()).times[0].pontosTotais, final.total);
    assert.notEqual((await jogo.time(time.id)).patrimonio, 100);

    // Na rodada seguinte o provedor não lista mais o desfalque: o status some.
    assert.equal((await jogo.atletas()).some((a) => a.status), false);

    // O estreante entra no mercado da rodada seguinte, com um jogo e preço de entrada.
    assert.equal(depois.atletasIncluidos, 1);
    const novo = (await jogo.atletas()).find((a) => a.id === estreante.id)!;
    assert.deepEqual([novo.jogos, novo.ultimaPontuacao, novo.rodadaAplicada], [1, estreante.pontuacao, 5]);
    assert.ok(novo.preco >= 1);

    // Quem jogou por outro clube passa a ser dele, sem perder o histórico.
    assert.equal(depois.atletasTransferidos, 1);
    const mudou = (await jogo.atletas()).find((a) => a.id === transferido.id)!;
    assert.deepEqual([mudou.clubeId, mudou.jogos], [transferido.clubeId, 1]);

    // Elencos: o contratado entra sem jogos, e quem não consta mais fica avisado, sem ser bloqueado.
    assert.deepEqual(depois.elencos, { incluidos: 1, transferidos: 0, foraDoElenco: 1 });
    const chegou = (await jogo.atletas()).find((a) => a.id === 'contratado')!;
    assert.deepEqual([chegou.jogos, chegou.posicao, chegou.foraDoElenco], [0, 'ata', undefined]);
    assert.deepEqual((await jogo.atletas()).filter((a) => a.foraDoElenco).map((a) => a.id), [dispensado.id]);

    // O técnico que não comandou o clube na rodada fica inativo e não pode mais ser escalado.
    assert.equal(depois.tecnicosAlterados, 1);
    const demitido = (await jogo.atletas()).find((a) => a.id === 'tec-demitido')!;
    assert.equal(demitido.inativo, true);
    const escalacao = (await jogo.time(time.id)).escalacao!;
    const tecnicoEscalado = (await jogo.atletas()).find((a) => a.posicao === 'tec' && escalacao.titulares.includes(a.id))!;
    assert.equal(tecnicoEscalado.inativo, undefined);
    await assert.rejects(
      jogo.salvarEscalacao(time.id, { ...escalacao, titulares: escalacao.titulares.map((id) => (id === tecnicoEscalado.id ? 'tec-demitido' : id)) }),
      { codigo: 'atleta_inativo' },
    );

    // Rodada seguinte sem partidas no provedor: ninguém tem previsão, e o papel do último jogo continua.
    // Rodada seguinte sem partidas no provedor: nada muda.
    assert.equal((await darPasso(inicio + 15 * HORA)).acao, 'sem_partidas');
    assert.equal((await jogo.mercado()).rodada, 6);
    assert.equal((await jogo.atletas()).some((a) => a.provavel !== undefined), false);
    assert.ok((await jogo.atletas()).filter((a) => a.ultimoJogo === 'titular').length >= 20);
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
});
