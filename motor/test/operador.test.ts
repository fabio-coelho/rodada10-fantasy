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
  let partida = emAndamento;
  const fonte = { partidasDaRodada: async (numero: number) => (numero === 5 ? [partida] : []) };

  const pasta = await mkdtemp(path.join(tmpdir(), 'operador-'));
  const arquivo = path.join(pasta, 'estado.json');
  try {
    // Mercado com os atletas da própria partida, todos a 5 moedas.
    let armazenamento = await ArmazenamentoEmArquivo.abrir(arquivo);
    let jogo = new Jogo(armazenamento, 'teste:1');
    const daPartida = pontuarPartidas([encerrada]).atletas;
    await jogo.abrirTemporada(daPartida.map((a) => ({ id: a.id, nome: a.apelido, clubeId: a.clubeId, posicao: a.posicao, preco: 5 })), 5);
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

    const antes = await darPasso(inicio - 60_000);
    assert.equal(antes.acao, 'aguardando');
    assert.equal((await jogo.mercado()).status, 'aberto');

    const noInicio = await darPasso(inicio + 60_000);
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
    assert.equal(noPrazo.partidas[0].encerrada, true);

    const depois = await darPasso(inicio + 14 * HORA + 60_000);
    assert.equal(depois.acao, 'rodada_fechada');
    assert.deepEqual(await jogo.mercado(), { competicao: 'teste:1', rodada: 6, status: 'aberto' });
    const final = await jogo.pontuacaoDoTime(time.id, 5);
    assert.equal(final.definitiva, true);
    assert.equal(final.total, parcial.total);
    assert.notEqual((await jogo.time(time.id)).patrimonio, 100);

    // Rodada seguinte sem partidas no provedor: nada muda.
    assert.equal((await darPasso(inicio + 15 * HORA)).acao, 'sem_partidas');
    assert.equal((await jogo.mercado()).rodada, 6);
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
});
