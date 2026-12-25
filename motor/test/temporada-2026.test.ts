import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProvedorHistorico2026 } from '../src/provedores/historico-2026.ts';
import { pontuarJogador } from '../src/regras/scouts.ts';
import { pontuarTecnico } from '../src/regras/tecnico.ts';
import { variacaoDePreco } from '../src/regras/valorizacao.ts';
import { PASTA_HISTORICO_2026, TEM_HISTORICO, TEM_PRECOS, precosDaRodada } from './apoio/dados.ts';

const TOLERANCIA = 0.011;

test('pontuação dos jogadores bate com as 38 rodadas de 2026', { skip: !TEM_HISTORICO }, async () => {
  const provedor = new ProvedorHistorico2026(PASTA_HISTORICO_2026);
  let conferidos = 0;
  for (let rodada = 1; rodada <= 38; rodada++) {
    const dados = await provedor.dadosDaRodada(rodada);
    for (const atleta of dados.atletas) {
      if (atleta.posicao === 'tec') continue;
      const calculado = pontuarJogador(atleta.posicao, atleta.scouts);
      const registrado = dados.pontuacaoRegistrada[atleta.id];
      assert.ok(
        Math.abs(calculado - registrado) < TOLERANCIA,
        `rodada ${rodada}, ${atleta.apelido}: calculado ${calculado}, registrado ${registrado}`,
      );
      conferidos++;
    }
  }
  assert.ok(conferidos > 11000, `só ${conferidos} registros conferidos`);
});

test('pontuação dos técnicos bate com as 38 rodadas de 2026', { skip: !TEM_HISTORICO }, async () => {
  const provedor = new ProvedorHistorico2026(PASTA_HISTORICO_2026);
  let conferidos = 0;
  const divergentes: string[] = [];
  for (let rodada = 1; rodada <= 38; rodada++) {
    const dados = await provedor.dadosDaRodada(rodada);
    for (const tecnico of dados.atletas.filter((atleta) => atleta.posicao === 'tec')) {
      const pontosDoClube = dados.atletas
        .filter((atleta) => atleta.clubeId === tecnico.clubeId && atleta.posicao !== 'tec')
        .map((atleta) => dados.pontuacaoRegistrada[atleta.id]);
      const calculado = pontuarTecnico(pontosDoClube, (tecnico.scouts.V ?? 0) > 0);
      const registrado = dados.pontuacaoRegistrada[tecnico.id];
      conferidos++;
      if (Math.abs(calculado - registrado) >= TOLERANCIA) {
        divergentes.push(`rodada ${rodada}, ${tecnico.apelido}: calculado ${calculado}, registrado ${registrado}`);
      }
    }
  }
  assert.ok(conferidos > 700, `só ${conferidos} técnicos conferidos`);
  assert.deepEqual(divergentes, []);
});

test('valorização reproduz os preços de 2026 com erro pequeno', { skip: !TEM_PRECOS }, () => {
  const jogos = new Map<string, number[]>();
  const erros: number[] = [];
  let anterior = precosDaRodada(2026, 1);
  for (const [id, atleta] of anterior) if (atleta.entrouEmCampo) jogos.set(id, [atleta.pontos]);

  for (let rodada = 2; rodada <= 38; rodada++) {
    const atual = precosDaRodada(2026, rodada);
    for (const [id, atleta] of atual) {
      const antes = anterior.get(id);
      const historico = jogos.get(id) ?? [];
      if (antes && atleta.entrouEmCampo) {
        const calculada = variacaoDePreco({
          pontos: atleta.pontos,
          pontosDoJogoAnterior: historico.at(-1) ?? 0,
          precoAntes: antes.preco,
          jogosAntes: historico.length,
          entrouEmCampo: true,
        });
        erros.push(Math.abs(calculada - atleta.variacao));
      }
      if (atleta.entrouEmCampo) jogos.set(id, [...historico, atleta.pontos]);
    }
    anterior = atual;
  }

  erros.sort((a, b) => a - b);
  const percentil = (p: number) => erros[Math.floor(p * erros.length)];
  assert.ok(erros.length > 11000, `só ${erros.length} variações conferidas`);
  assert.ok(percentil(0.5) <= 0.06, `erro mediano ${percentil(0.5)}`);
  assert.ok(percentil(0.9) <= 0.2, `erro no percentil 90: ${percentil(0.9)}`);
});
