import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ArmazenamentoEmMemoria } from '../src/armazenamento/memoria.ts';
import { buscarCadastroDeAbertura, montarMercadoDeAbertura } from '../src/ingestao/abertura.ts';
import { Jogo } from '../src/servicos/jogo.ts';

test('abertura de temporada: clubes, elenco, técnico em atividade, rodada e preços', async () => {
  const cliente: any = {
    lista: async (caminho: string) =>
      caminho.startsWith('teams/')
        ? [
            {
              id: 1, name: 'Alfa', short_code: 'ALF', image_path: 'a.png',
              coaches: [
                { coach_id: 10, active: false, position_id: 221, start: '2020-01-01', coach: { display_name: 'Antigo' } },
                { coach_id: 11, active: true, position_id: 560, start: '2025-01-01', coach: { display_name: 'Auxiliar' } },
                { coach_id: 12, active: true, position_id: 221, start: '2024-01-01', coach: { display_name: 'Atual' } },
              ],
            },
            { id: 2, name: 'Beta', short_code: 'BET', image_path: 'b.png', coaches: [] },
          ]
        : [{ name: '2', finished: false }, { name: '1', finished: true }, { name: '3', finished: false }],
  };
  const fonte = {
    partidasDaRodada: async () => [],
    elencos: async (clubes: readonly string[]) =>
      clubes.map((clubeId) => ({ id: `j${clubeId}`, nome: `Jogador ${clubeId}`, clubeId, posicao: 'ata' as const })),
  };
  const cadastro = await buscarCadastroDeAbertura(cliente, 99, fonte);
  assert.equal(cadastro.rodada, 2);
  assert.deepEqual(cadastro.clubes.map((c) => c.abreviacao), ['ALF', 'BET']);
  assert.deepEqual(cadastro.atletas.map((a) => [a.id, a.nome, a.clubeId, a.posicao]), [
    ['j1', 'Jogador 1', '1', 'ata'],
    ['j2', 'Jogador 2', '2', 'ata'],
    ['tec-12', 'Atual', '1', 'tec'],
  ]);
  assert.deepEqual(cadastro.clubesSemTecnico, ['Beta']);

  // Quem tem preço da temporada anterior começa nele, arredondado; os demais, no de estreante da posição.
  const mercado = montarMercadoDeAbertura(cadastro.atletas, new Map([['j1', 12.4]]));
  assert.deepEqual(mercado.map((a) => a.preco), [12, 3, 6]);

  const jogo = new Jogo(new ArmazenamentoEmMemoria(), 'teste:99');
  await jogo.abrirTemporada(mercado, cadastro.rodada);
  assert.deepEqual(await jogo.mercado(), { competicao: 'teste:99', rodada: 2, status: 'aberto' });
  assert.equal((await jogo.atletas()).length, 3);
});
