import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type AtletaEscalado, type Escalacao, validarEscalacao } from '../src/regras/escalacao.ts';
import { pontuarJogador } from '../src/regras/scouts.ts';
import { pontuarTecnico } from '../src/regras/tecnico.ts';
import { type DesempenhoNaRodada, pontuarTime } from '../src/regras/time.ts';
import type { Posicao } from '../src/regras/tipos.ts';
import { minimoParaValorizar, variacaoDePreco } from '../src/regras/valorizacao.ts';

const atleta = (id: string, posicao: Posicao, preco = 5): AtletaEscalado => ({ id, posicao, preco });

/** Escalação 4-4-2 válida: g1, l1-l2, z1-z2, m1-m4, a1-a2 e t1; capitão a1. */
function escalacaoBase(extra: Partial<Escalacao> = {}): Escalacao {
  return {
    esquema: '4-4-2',
    titulares: [
      atleta('g1', 'gol'),
      atleta('l1', 'lat'), atleta('l2', 'lat'),
      atleta('z1', 'zag'), atleta('z2', 'zag'),
      atleta('m1', 'mei'), atleta('m2', 'mei'), atleta('m3', 'mei'), atleta('m4', 'mei'),
      atleta('a1', 'ata'), atleta('a2', 'ata'),
      atleta('t1', 'tec'),
    ],
    capitaoId: 'a1',
    ...extra,
  };
}

/** Todos os titulares jogam e fazem 2 pontos, salvo o que for informado. */
function desempenho(ajustes: Record<string, Partial<DesempenhoNaRodada>> = {}): Map<string, DesempenhoNaRodada> {
  const mapa = new Map<string, DesempenhoNaRodada>();
  for (const titular of escalacaoBase().titulares) mapa.set(titular.id, { pontos: 2, entrouEmCampo: true });
  for (const [id, ajuste] of Object.entries(ajustes)) {
    mapa.set(id, { pontos: 2, entrouEmCampo: true, ...mapa.get(id), ...ajuste });
  }
  return mapa;
}

describe('pontuação', () => {
  test('soma os scouts do jogador', () => {
    assert.equal(pontuarJogador('ata', { G: 1, FD: 2, FC: 1, I: 2 }), 9.9);
    assert.equal(pontuarJogador('mei', { CA: 1, FC: 3 }), -1.9);
  });

  test('jogo sem sofrer gol só vale para goleiro, lateral e zagueiro', () => {
    assert.equal(pontuarJogador('zag', { SG: 1, DS: 2 }), 8);
    assert.equal(pontuarJogador('mei', { SG: 1, DS: 2 }), 3);
  });

  test('scouts de goleiro não pontuam para jogador de linha, e scout desconhecido é ignorado', () => {
    assert.equal(pontuarJogador('gol', { DE: 3, GS: 1, DP: 1 }), 9.9);
    assert.equal(pontuarJogador('ata', { DE: 3, GS: 1, XX: 9 }), 0);
  });

  test('técnico recebe a soma do clube dividida por 11, mais 1 se vencer', () => {
    assert.equal(pontuarTecnico([10, 5, 7], false), 2);
    assert.equal(pontuarTecnico([10, 5, 7], true), 3);
    assert.equal(pontuarTecnico([], false), 0);
  });
});

describe('validação da escalação', () => {
  test('aceita uma escalação completa dentro do patrimônio', () => {
    assert.deepEqual(validarEscalacao(escalacaoBase(), 100), []);
  });

  test('recusa vagas que não fecham com o esquema', () => {
    const escalacao = escalacaoBase({ esquema: '3-4-3' });
    assert.deepEqual(validarEscalacao(escalacao, 100), ['vagas_do_esquema']);
  });

  test('recusa custo acima do patrimônio, sem contar o banco', () => {
    const comBanco = escalacaoBase({ reservas: [atleta('a9', 'ata', 5)] });
    assert.deepEqual(validarEscalacao(comBanco, 60), []);
    assert.deepEqual(validarEscalacao(comBanco, 59.9), ['patrimonio_insuficiente']);
  });

  test('reserva não pode custar mais que o titular mais barato da posição', () => {
    // Todos os titulares custam 5.
    assert.deepEqual(validarEscalacao(escalacaoBase({ reservas: [atleta('a9', 'ata', 5)] }), 100), []);
    assert.deepEqual(validarEscalacao(escalacaoBase({ reservas: [atleta('a9', 'ata', 5.01)] }), 100), ['reserva_mais_caro_que_titular']);
    assert.deepEqual(validarEscalacao(escalacaoBase({ reservas: [atleta('g9', 'gol', 30)] }), 100), ['reserva_mais_caro_que_titular']);
  });

  test('recusa capitão técnico ou fora dos titulares', () => {
    assert.deepEqual(validarEscalacao(escalacaoBase({ capitaoId: 't1' }), 100), ['tecnico_capitao']);
    assert.deepEqual(validarEscalacao(escalacaoBase({ capitaoId: 'x' }), 100), ['capitao_fora_dos_titulares']);
  });

  test('recusa atleta repetido entre titulares e banco', () => {
    const escalacao = escalacaoBase({ reservas: [atleta('a1', 'ata')] });
    assert.deepEqual(validarEscalacao(escalacao, 100), ['atleta_repetido']);
  });

  test('recusa banco fora das regras', () => {
    const doisAtacantes = escalacaoBase({ reservas: [atleta('a8', 'ata'), atleta('a9', 'ata')] });
    assert.deepEqual(validarEscalacao(doisAtacantes, 100), ['mais_de_um_reserva_na_posicao']);

    const tecnico = escalacaoBase({ reservas: [atleta('t9', 'tec')] });
    assert.deepEqual(validarEscalacao(tecnico, 100), ['reserva_de_tecnico']);

    const luxoFora = escalacaoBase({ reservas: [atleta('a9', 'ata')], reservaDeLuxoId: 'm9' });
    assert.deepEqual(validarEscalacao(luxoFora, 100), ['reserva_de_luxo_fora_do_banco']);
  });

  test('recusa reserva de posição que o esquema não tem', () => {
    const base = escalacaoBase();
    const semLaterais: Escalacao = {
      esquema: '3-5-2',
      titulares: [
        ...base.titulares.filter((t) => t.posicao !== 'lat'),
        atleta('z3', 'zag'), atleta('m5', 'mei'),
      ],
      capitaoId: 'a1',
      reservas: [atleta('l9', 'lat')],
    };
    assert.deepEqual(validarEscalacao(semLaterais, 100), ['reserva_sem_vaga_no_esquema']);
  });
});

describe('pontuação do time', () => {
  test('soma os 12 e multiplica o capitão por 1,5', () => {
    const resultado = pontuarTime(escalacaoBase(), desempenho({ a1: { pontos: 10 } }));
    assert.equal(resultado.total, 11 * 2 + 15);
    assert.equal(resultado.bonusDeCapitaoAplicado, true);
  });

  test('o multiplicador vale para pontuação negativa do capitão', () => {
    const resultado = pontuarTime(escalacaoBase(), desempenho({ a1: { pontos: -3 } }));
    assert.equal(resultado.total, 11 * 2 - 4.5);
  });

  test('titular que não joga vale zero quando não há reserva', () => {
    const resultado = pontuarTime(escalacaoBase(), desempenho({ m1: { entrouEmCampo: false, pontos: 0 } }));
    assert.equal(resultado.total, 9 * 2 + 3 + 2);
    assert.deepEqual(resultado.substituicoes, []);
  });

  test('reserva da mesma posição entra no lugar do titular que não jogou', () => {
    const escalacao = escalacaoBase({ reservas: [atleta('m9', 'mei'), atleta('z9', 'zag')] });
    const resultado = pontuarTime(
      escalacao,
      desempenho({ m1: { entrouEmCampo: false }, m9: { pontos: 6 }, z9: { pontos: 20 } }),
    );
    assert.deepEqual(resultado.substituicoes, [{ saiuId: 'm1', entrouId: 'm9', motivo: 'titular_nao_jogou' }]);
    assert.equal(resultado.total, 9 * 2 + 3 + 6 + 2);
  });

  test('reserva que não jogou não entra', () => {
    const escalacao = escalacaoBase({ reservas: [atleta('m9', 'mei')] });
    const resultado = pontuarTime(
      escalacao,
      desempenho({ m1: { entrouEmCampo: false }, m9: { entrouEmCampo: false } }),
    );
    assert.deepEqual(resultado.substituicoes, []);
  });

  test('capitão que não joga perde o bônus, mesmo com reserva entrando', () => {
    const escalacao = escalacaoBase({ reservas: [atleta('a9', 'ata')] });
    const resultado = pontuarTime(escalacao, desempenho({ a1: { entrouEmCampo: false }, a9: { pontos: 10 } }));
    assert.equal(resultado.bonusDeCapitaoAplicado, false);
    assert.equal(resultado.total, 10 * 2 + 10 + 2);
  });

  test('reserva de luxo troca com o titular de menor pontuação da posição', () => {
    const escalacao = escalacaoBase({ reservas: [atleta('m9', 'mei')], reservaDeLuxoId: 'm9' });
    const resultado = pontuarTime(escalacao, desempenho({ m3: { pontos: -1 }, m9: { pontos: 7 } }));
    assert.deepEqual(resultado.substituicoes, [{ saiuId: 'm3', entrouId: 'm9', motivo: 'reserva_de_luxo' }]);
    assert.equal(resultado.total, 9 * 2 + 3 + 7 + 2);
  });

  test('reserva de luxo não entra se pontuou menos ou se um titular da posição não jogou', () => {
    const escalacao = escalacaoBase({ reservas: [atleta('m9', 'mei')], reservaDeLuxoId: 'm9' });
    assert.deepEqual(pontuarTime(escalacao, desempenho({ m9: { pontos: 1 } })).substituicoes, []);

    const comAusente = pontuarTime(
      escalacao,
      desempenho({ m1: { entrouEmCampo: false }, m3: { pontos: -5 }, m9: { pontos: 7 } }),
    );
    assert.deepEqual(comAusente.substituicoes, [{ saiuId: 'm1', entrouId: 'm9', motivo: 'titular_nao_jogou' }]);
  });

  test('reserva de luxo entra com pontuação negativa se for maior que a do titular', () => {
    const escalacao = escalacaoBase({ reservas: [atleta('m9', 'mei')], reservaDeLuxoId: 'm9' });
    const resultado = pontuarTime(escalacao, desempenho({ m2: { pontos: -4 }, m9: { pontos: -1 } }));
    assert.equal(resultado.substituicoes[0]?.saiuId, 'm2');
  });

  test('no empate pela menor pontuação sai o capitão, e o bônus é perdido', () => {
    const escalacao = escalacaoBase({ reservas: [atleta('a9', 'ata')], reservaDeLuxoId: 'a9' });
    const resultado = pontuarTime(escalacao, desempenho({ a1: { pontos: 1 }, a2: { pontos: 1 }, a9: { pontos: 8 } }));
    assert.deepEqual(resultado.substituicoes, [{ saiuId: 'a1', entrouId: 'a9', motivo: 'reserva_de_luxo' }]);
    assert.equal(resultado.bonusDeCapitaoAplicado, false);
    assert.equal(resultado.total, 9 * 2 + 1 + 8 + 2);
  });
});

describe('valorização', () => {
  test('quem não entra em campo mantém o preço', () => {
    const entrada = { pontos: 0, pontosDoJogoAnterior: 9, precoAntes: 12, jogosAntes: 10, entrouEmCampo: false };
    assert.equal(variacaoDePreco(entrada), 0);
  });

  test('estreante barato que pontua bem valoriza', () => {
    const entrada = { pontos: 8, pontosDoJogoAnterior: 0, precoAntes: 5, jogosAntes: 0, entrouEmCampo: true };
    assert.equal(variacaoDePreco(entrada), 2.35);
  });

  test('pontuar exatamente o mínimo deixa o preço praticamente parado', () => {
    const base = { pontosDoJogoAnterior: 5, precoAntes: 15, jogosAntes: 20 };
    const minimo = minimoParaValorizar(base);
    const variacao = variacaoDePreco({ ...base, pontos: minimo, entrouEmCampo: true });
    assert.ok(Math.abs(variacao) <= 0.01, `variação ${variacao} com mínimo ${minimo}`);
    assert.ok(variacaoDePreco({ ...base, pontos: minimo + 3, entrouEmCampo: true }) > 0);
    assert.ok(variacaoDePreco({ ...base, pontos: minimo - 3, entrouEmCampo: true }) < 0);
  });

  test('acima de 25 jogos usa a última linha da tabela', () => {
    const base = { pontos: 6, pontosDoJogoAnterior: 4, precoAntes: 10, entrouEmCampo: true };
    assert.equal(variacaoDePreco({ ...base, jogosAntes: 25 }), variacaoDePreco({ ...base, jogosAntes: 37 }));
  });
});

describe('preço de entrada', async () => {
  const { precoDeEntrada, precoDeInicioDeTemporada, PRECO_DE_QUEM_NAO_JOGOU, PRECO_MINIMO } = await import('../src/regras/preco-inicial.ts');

  test('quem não jogou entra pelo preço base', () => {
    assert.equal(precoDeEntrada({ jogos: 0, media: 0, ultimaPontuacao: 0 }), PRECO_DE_QUEM_NAO_JOGOU);
  });

  test('com 3 jogos ou mais o preço segue a média e o último jogo', () => {
    assert.equal(precoDeEntrada({ jogos: 10, media: 5, ultimaPontuacao: 5 }), 8.38);
    assert.ok(precoDeEntrada({ jogos: 10, media: 8, ultimaPontuacao: 5 }) > precoDeEntrada({ jogos: 10, media: 5, ultimaPontuacao: 5 }));
  });

  test('com poucos jogos o preço fica entre o base e o cheio', () => {
    const um = precoDeEntrada({ jogos: 1, media: 9, ultimaPontuacao: 9 });
    const tres = precoDeEntrada({ jogos: 3, media: 9, ultimaPontuacao: 9 });
    assert.ok(um > PRECO_DE_QUEM_NAO_JOGOU && um < tres, `${um} e ${tres}`);
  });

  test('início de temporada: preço final anterior arredondado, ou o da posição para estreantes', () => {
    assert.equal(precoDeInicioDeTemporada('ata', 12.49), 12);
    assert.equal(precoDeInicioDeTemporada('ata', 12.5), 13);
    assert.equal(precoDeInicioDeTemporada('gol', 0.3), 1);
    assert.equal(precoDeInicioDeTemporada('mei'), 4);
    assert.equal(precoDeInicioDeTemporada('tec', null), 6);
  });

  test('média negativa não leva o preço abaixo do mínimo', () => {
    assert.equal(precoDeEntrada({ jogos: 8, media: -3, ultimaPontuacao: -4 }), PRECO_MINIMO);
  });
});
