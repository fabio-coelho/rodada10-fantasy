import type { AtletaDoMercado, EscalacaoSalva } from '../armazenamento/armazenamento.ts';
import { ESQUEMAS, type Esquema } from '../regras/escalacao.ts';
import type { Posicao } from '../regras/tipos.ts';

/**
 * Monta um time dentro do orçamento, escolhendo em cada vaga o melhor atleta
 * pelo critério dado. Serve para criar times de teste, não para o usuário.
 */
export function montarTime(
  atletas: readonly AtletaDoMercado[],
  esquema: Esquema,
  orcamento: number,
  nota: (atleta: AtletaDoMercado) => number,
  minimoDeJogos = 5,
): EscalacaoSalva {
  const vagas = Object.entries(ESQUEMAS[esquema]).flatMap(([posicao, n]) => Array<Posicao>(n).fill(posicao as Posicao));
  const elegiveis = atletas.filter((a) => a.jogos >= minimoDeJogos);
  const porPreco = [...elegiveis].sort((a, b) => a.preco - b.preco);
  const escolhidos: AtletaDoMercado[] = [];
  let saldo = orcamento;
  /** Menor custo para preencher as vagas restantes sem repetir atleta. */
  const custoDoRestante = (restantes: readonly Posicao[], fora: readonly AtletaDoMercado[]) => {
    const usados = new Set(fora);
    let custo = 0;
    for (const p of restantes) {
      const barato = porPreco.find((a) => a.posicao === p && !usados.has(a));
      if (!barato) return Infinity;
      usados.add(barato);
      custo += barato.preco;
    }
    return custo;
  };
  vagas.forEach((posicao, i) => {
    const restantes = vagas.slice(i + 1);
    const candidato = elegiveis
      .filter((a) => a.posicao === posicao && !escolhidos.includes(a))
      .sort((a, b) => nota(b) - nota(a))
      .find((a) => a.preco + custoDoRestante(restantes, [...escolhidos, a]) <= saldo);
    if (!candidato) throw new Error(`Sem atleta para a vaga de ${posicao} dentro do orçamento.`);
    escolhidos.push(candidato);
    saldo -= candidato.preco;
  });
  const capitao = escolhidos.filter((a) => a.posicao !== 'tec').sort((a, b) => b.media - a.media)[0];
  return { esquema, titulares: escolhidos.map((a) => a.id), capitaoId: capitao.id, reservas: [] };
}

/** Os três times de teste: melhor média, custo-benefício e um sorteado (sempre o mesmo). */
export function estrategiasDeTeste(atletas: readonly AtletaDoMercado[]): [string, Esquema, (a: AtletaDoMercado) => number][] {
  let semente = 42;
  const sorteio = () => (semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648;
  const sorteados = new Map(atletas.map((a) => [a.id, sorteio()]));
  return [
    ['Maior média', '4-3-3', (a) => a.media],
    ['Custo-benefício', '4-4-2', (a) => a.media / a.preco],
    ['Sorteado', '3-5-2', (a) => sorteados.get(a.id)!],
  ];
}
