import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ArmazenamentoMongo } from '../src/armazenamento/mongo.ts';
import { Jogo } from '../src/servicos/jogo.ts';
import type { Posicao } from '../src/regras/tipos.ts';

// Roda contra um banco só de teste, apagado no fim. Pulado se não houver Mongo.
const URL = process.env.MONGO_URL ?? 'mongodb://localhost:27017';
const BANCO_DE_TESTE = 'rodada10_fantasy_teste';

let armazenamento: ArmazenamentoMongo | null = null;
before(async () => {
  try {
    armazenamento = await ArmazenamentoMongo.conectar(URL, BANCO_DE_TESTE);
    await armazenamento.apagarBanco();
  } catch {
    armazenamento = null;
  }
});
after(async () => {
  if (!armazenamento) return;
  await armazenamento.apagarBanco();
  await armazenamento.fechar();
});

test('uma rodada inteira gravada no MongoDB', async (t) => {
  if (!armazenamento) return t.skip('MongoDB indisponível');

  const quantidade: Record<Posicao, number> = { gol: 1, lat: 2, zag: 2, mei: 5, ata: 2, tec: 1 };
  const atletas = Object.entries(quantidade).flatMap(([posicao, n]) =>
    Array.from({ length: n }, (_, i) => ({ id: `${posicao}${i + 1}`, nome: `${posicao} ${i + 1}`, clubeId: 'A', posicao: posicao as Posicao, preco: 6 })),
  );
  const jogo = new Jogo(armazenamento, 'teste-mongo');
  await jogo.abrirTemporada(atletas, 5);
  const time = await jogo.criarTime('fabio', 'No Mongo');
  await jogo.salvarEscalacao(time.id, {
    esquema: '4-4-2',
    titulares: ['gol1', 'lat1', 'lat2', 'zag1', 'zag2', 'mei1', 'mei2', 'mei3', 'mei4', 'ata1', 'ata2', 'tec1'],
    capitaoId: 'mei1',
    reservas: ['mei5'],
    reservaDeLuxoId: 'mei5',
  });
  await jogo.fecharMercado();
  await jogo.registrarPontuacoes(
    atletas.map((a) => ({ id: a.id, pontos: a.id === 'mei5' ? 9 : 3, entrouEmCampo: true, scouts: { DS: 2 } })),
    true,
  );
  const parcial = await jogo.pontuacaoDoTime(time.id, 5);
  // Empate pela menor pontuação entre os meias: sai o capitão, entra o reserva de luxo, sem bônus.
  assert.equal(parcial.total, 11 * 3 + 9);
  assert.equal(parcial.bonusDeCapitaoAplicado, false);

  await jogo.fecharRodada();
  await jogo.fecharRodada().then(
    () => assert.fail('o mercado já reabriu: fechar de novo tem de ser recusado'),
    (erro) => assert.equal(erro.codigo, 'mercado_aberto'),
  );

  // Lido de volta do banco por outra instância.
  const outro = new Jogo(armazenamento, 'teste-mongo');
  assert.deepEqual(await outro.mercado(), { competicao: 'teste-mongo', rodada: 6, status: 'aberto' });
  assert.equal((await outro.pontuacaoDoTime(time.id, 5)).definitiva, true);
  const salvo = await outro.time(time.id);
  assert.ok(salvo.patrimonio !== 100, 'o patrimônio mudou com a valorização');
  assert.equal((await outro.atletas()).length, atletas.length);
  assert.ok((await outro.atletas()).every((a) => a.rodadaAplicada === 5 && a.jogos === 1));
});
