import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { EscalacaoSalva } from '../src/armazenamento/armazenamento.ts';
import { ArmazenamentoEmMemoria } from '../src/armazenamento/memoria.ts';
import { ErroDeJogo, Jogo, type AtletaComPontuacao, type AtletaInicial } from '../src/servicos/jogo.ts';
import { arredondar, type Posicao } from '../src/regras/tipos.ts';
import { variacaoDePreco } from '../src/regras/valorizacao.ts';

/** Mercado pequeno: dois atletas a mais que o necessário em cada posição, todos a 5 moedas. */
function mercadoDeTeste(): AtletaInicial[] {
  const quantidade: Record<Posicao, number> = { gol: 2, lat: 4, zag: 4, mei: 6, ata: 4, tec: 2 };
  return Object.entries(quantidade).flatMap(([posicao, n]) =>
    Array.from({ length: n }, (_, i) => ({
      id: `${posicao}${i + 1}`,
      nome: `${posicao} ${i + 1}`,
      clubeId: i % 2 === 0 ? 'A' : 'B',
      posicao: posicao as Posicao,
      preco: 5,
    })),
  );
}

const ESCALACAO: EscalacaoSalva = {
  esquema: '4-4-2',
  titulares: ['gol1', 'lat1', 'lat2', 'zag1', 'zag2', 'mei1', 'mei2', 'mei3', 'mei4', 'ata1', 'ata2', 'tec1'],
  capitaoId: 'ata1',
  reservas: ['mei5'],
};

/** Todos os atletas do mercado jogam e fazem 2 pontos, salvo ajuste. */
function pontuacoes(ajustes: Record<string, Partial<AtletaComPontuacao>> = {}): AtletaComPontuacao[] {
  return mercadoDeTeste().map((a) => ({ id: a.id, pontos: 2, entrouEmCampo: true, scouts: {}, ...ajustes[a.id] }));
}

const erro = (codigo: string) => (e: unknown) => e instanceof ErroDeJogo && e.codigo === codigo;

describe('ciclo do jogo', () => {
  let jogo: Jogo;
  let timeId: string;

  beforeEach(async () => {
    jogo = new Jogo(new ArmazenamentoEmMemoria(), 'teste');
    await jogo.abrirTemporada(mercadoDeTeste(), 1);
    timeId = (await jogo.criarTime('fabio', 'Time de Teste')).id;
  });

  test('time novo começa com 100 de patrimônio e sem escalação', async () => {
    const time = await jogo.time(timeId);
    assert.equal(time.patrimonio, 100);
    assert.equal(time.escalacao, null);
  });

  test('salva escalação válida com o mercado aberto', async () => {
    const time = await jogo.salvarEscalacao(timeId, ESCALACAO);
    assert.deepEqual(time.escalacao?.titulares, ESCALACAO.titulares);
  });

  test('recusa escalação inválida, atleta inexistente e time inexistente', async () => {
    await assert.rejects(jogo.salvarEscalacao(timeId, { ...ESCALACAO, capitaoId: 'tec1' }), erro('escalacao_invalida'));
    await assert.rejects(
      jogo.salvarEscalacao(timeId, { ...ESCALACAO, titulares: [...ESCALACAO.titulares.slice(1), 'fantasma'] }),
      erro('atleta_inexistente'),
    );
    await assert.rejects(jogo.salvarEscalacao('outro', ESCALACAO), erro('time_inexistente'));
  });

  test('recusa escalação mais cara que o patrimônio, aos preços do mercado', async () => {
    const caro = new Jogo(new ArmazenamentoEmMemoria(), 'caro');
    await caro.abrirTemporada(mercadoDeTeste().map((a) => ({ ...a, preco: 9 })), 1);
    const id = (await caro.criarTime('fabio', 'Caro')).id;
    await assert.rejects(caro.salvarEscalacao(id, ESCALACAO), erro('escalacao_invalida'));
  });

  test('com o mercado fechado não se escala, e sem fechar não se pontua', async () => {
    await jogo.salvarEscalacao(timeId, ESCALACAO);
    await assert.rejects(jogo.registrarPontuacoes(pontuacoes(), false), erro('mercado_aberto'));
    assert.deepEqual(await jogo.fecharMercado(), { rodada: 1, timesEscalados: 1 });
    await assert.rejects(jogo.salvarEscalacao(timeId, ESCALACAO), erro('mercado_fechado'));
    await assert.rejects(jogo.fecharMercado(), erro('mercado_fechado'));
  });

  test('time sem escalação não entra na rodada', async () => {
    await jogo.fecharMercado();
    await assert.rejects(jogo.pontuacaoDoTime(timeId, 1), erro('sem_escalacao_na_rodada'));
  });

  test('parcial acompanha as pontuações e aplica capitão e banco', async () => {
    await jogo.salvarEscalacao(timeId, ESCALACAO);
    await jogo.fecharMercado();
    assert.equal((await jogo.pontuacaoDoTime(timeId, 1)).total, 0);

    await jogo.registrarPontuacoes(pontuacoes({ ata1: { pontos: 10 }, mei1: { entrouEmCampo: false }, mei5: { pontos: 6 } }), false);
    const parcial = await jogo.pontuacaoDoTime(timeId, 1);
    // 9 titulares a 2, capitão 10 x 1,5, reserva mei5 com 6 no lugar de mei1, técnico 2.
    assert.equal(parcial.total, 9 * 2 + 15 + 6 + 2);
    assert.equal(parcial.definitiva, false);
    assert.deepEqual(parcial.substituicoes, [{ saiuId: 'mei1', entrouId: 'mei5', motivo: 'titular_nao_jogou' }]);
  });

  test('rodada incompleta não fecha', async () => {
    await jogo.salvarEscalacao(timeId, ESCALACAO);
    await jogo.fecharMercado();
    await assert.rejects(jogo.fecharRodada(), erro('rodada_incompleta'));
    await jogo.registrarPontuacoes(pontuacoes(), false);
    await assert.rejects(jogo.fecharRodada(), erro('rodada_incompleta'));
  });

  test('fechar a rodada valoriza atletas, ajusta o patrimônio e reabre o mercado', async () => {
    await jogo.salvarEscalacao(timeId, ESCALACAO);
    await jogo.fecharMercado();
    await jogo.registrarPontuacoes(pontuacoes({ ata1: { pontos: 12 }, zag3: { entrouEmCampo: false, pontos: 0 } }), true);
    const fechamento = await jogo.fecharRodada();
    assert.equal(fechamento.rodada, 1);
    assert.equal(fechamento.timesPontuados, 1);

    const atletas = new Map((await jogo.atletas()).map((a) => [a.id, a]));
    const estreia = (pontos: number) =>
      variacaoDePreco({ pontos, pontosDoJogoAnterior: 0, precoAntes: 5, jogosAntes: 0, entrouEmCampo: true });

    const ata1 = atletas.get('ata1')!;
    assert.equal(ata1.variacao, estreia(12));
    assert.equal(ata1.preco, arredondar(5 + estreia(12)));
    assert.deepEqual([ata1.jogos, ata1.media, ata1.ultimaPontuacao], [1, 12, 12]);

    const parado = atletas.get('zag3')!;
    assert.deepEqual([parado.preco, parado.variacao, parado.jogos], [5, 0, 0]);

    // Patrimônio: 11 titulares com 2 pontos e o capitão com 12. O reserva não conta.
    const time = await jogo.time(timeId);
    assert.equal(time.patrimonio, arredondar(100 + 11 * estreia(2) + estreia(12)));

    const definitiva = await jogo.pontuacaoDoTime(timeId, 1);
    assert.equal(definitiva.definitiva, true);
    assert.equal(definitiva.total, 11 * 2 + 18);

    assert.deepEqual(await jogo.mercado(), { competicao: 'teste', rodada: 2, status: 'aberto' });
  });

  test('a escalação segue valendo na rodada seguinte e cabe no patrimônio depois da valorização', async () => {
    await jogo.salvarEscalacao(timeId, ESCALACAO);
    await jogo.fecharMercado();
    await jogo.registrarPontuacoes(pontuacoes({ ata1: { pontos: 20 } }), true);
    await jogo.fecharRodada();

    // Salvar de novo a mesma escalação, agora mais cara, tem de ser aceito.
    await jogo.salvarEscalacao(timeId, ESCALACAO);
    assert.deepEqual(await jogo.fecharMercado(), { rodada: 2, timesEscalados: 1 });
  });

  test('mudar a escalação depois não altera a pontuação de uma rodada fechada', async () => {
    await jogo.salvarEscalacao(timeId, ESCALACAO);
    await jogo.fecharMercado();
    await jogo.registrarPontuacoes(pontuacoes({ ata1: { pontos: 10 } }), true);
    await jogo.fecharRodada();
    const antes = await jogo.pontuacaoDoTime(timeId, 1);

    await jogo.salvarEscalacao(timeId, { ...ESCALACAO, titulares: ESCALACAO.titulares.map((id) => (id === 'ata1' ? 'ata3' : id)), capitaoId: 'ata2' });
    assert.deepEqual(await jogo.pontuacaoDoTime(timeId, 1), antes);
  });

  test('falha no meio do fechamento: repetir não aplica valorização nem patrimônio duas vezes', async () => {
    class FalhaAoReabrir extends ArmazenamentoEmMemoria {
      falhar = true;
      override async salvarMercado(mercado: Parameters<ArmazenamentoEmMemoria['salvarMercado']>[0]) {
        if (this.falhar && mercado.rodada === 2) throw new Error('queda simulada');
        return super.salvarMercado(mercado);
      }
    }
    const armazenamento = new FalhaAoReabrir();
    const fragil = new Jogo(armazenamento, 'fragil');
    await fragil.abrirTemporada(mercadoDeTeste(), 1);
    const id = (await fragil.criarTime('fabio', 'Frágil')).id;
    await fragil.salvarEscalacao(id, ESCALACAO);
    await fragil.fecharMercado();
    await fragil.registrarPontuacoes(pontuacoes({ ata1: { pontos: 12 } }), true);

    await assert.rejects(fragil.fecharRodada(), /queda simulada/);
    const precoDepoisDaFalha = (await fragil.atletas()).find((a) => a.id === 'ata1')!.preco;
    const patrimonioDepoisDaFalha = (await fragil.time(id)).patrimonio;

    armazenamento.falhar = false;
    await fragil.fecharRodada();
    assert.equal((await fragil.atletas()).find((a) => a.id === 'ata1')!.preco, precoDepoisDaFalha);
    assert.equal((await fragil.time(id)).patrimonio, patrimonioDepoisDaFalha);
    assert.equal((await fragil.mercado()).rodada, 2);
  });
});
