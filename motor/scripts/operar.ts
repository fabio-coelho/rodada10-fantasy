/**
 * Tarefa agendada da rodada: fecha o mercado quando a primeira partida começa,
 * grava as parciais enquanto a rodada corre e fecha a rodada depois do prazo
 * de espera. Cada execução dá um passo e termina; quem repete é o agendador.
 *
 *   npm run operar -- --preparar          abre a temporada e cria os times de teste
 *   npm run operar                        um passo
 *   npm run operar -- --intervalo 5       um passo a cada 5 minutos, sem parar
 *
 * --estado        arquivo com o estado do jogo. Padrão: estado/liga-8.json
 * --liga          liga, usada só no --preparar. Padrão: 8
 * --espera-horas  horas entre o fim da última partida e o fechamento. Padrão: 12
 *
 * Além do estado, grava RESUMO.md e registro.log na mesma pasta.
 */
import { existsSync } from 'node:fs';
import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ArmazenamentoEmArquivo } from '../src/armazenamento/arquivo.ts';
import { calcularPrecosDeEntrada, lerRodadasIngeridas } from '../src/ingestao/precos.ts';
import { buscarPartidasDaRodada } from '../src/ingestao/rodada.ts';
import { ClienteSportmonks } from '../src/provedores/sportmonks-cliente.ts';
import { estrategiasDeTeste, montarTime } from '../src/servicos/escalador-automatico.ts';
import { Jogo } from '../src/servicos/jogo.ts';
import { passo, type FonteDePartidas, type ResultadoDoPasso } from '../src/servicos/operador.ts';

const RAIZ = path.resolve(import.meta.dirname, '..', '..');
const arquivoEnv = path.join(RAIZ, '.env');
if (existsSync(arquivoEnv)) process.loadEnvFile(arquivoEnv);
const { values: opcoes } = parseArgs({
  options: {
    estado: { type: 'string', default: 'estado/liga-8.json' },
    liga: { type: 'string', default: '8' },
    preparar: { type: 'boolean', default: false },
    'espera-horas': { type: 'string', default: '12' },
    intervalo: { type: 'string' },
  },
});

const arquivoDoEstado = path.resolve(RAIZ, opcoes.estado);
const pasta = path.dirname(arquivoDoEstado);
const armazenamento = await ArmazenamentoEmArquivo.abrir(arquivoDoEstado);
const hora = (data: Date | string) =>
  new Date(data).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });

if (opcoes.preparar) {
  if (armazenamento.exportar().mercados.length > 0) throw new Error(`${opcoes.estado} já tem uma temporada aberta.`);
  const pastaDaLiga = path.join(RAIZ, 'dados', 'ingestao', `liga-${opcoes.liga}`);
  const temporada = (await readdir(pastaDaLiga)).filter((n) => n.startsWith('temporada-')).sort().at(-1)!;
  const pastaDaTemporada = path.join(pastaDaLiga, temporada);
  const rodadas = await lerRodadasIngeridas(pastaDaTemporada);
  const numeros = rodadas.map((r) => r.rodada.numero);
  const ultima = Math.max(...numeros);
  if (numeros.length !== ultima) throw new Error(`Faltam rodadas ingeridas: há ${numeros.length} de ${ultima}.`);

  const jogo = new Jogo(armazenamento, `liga-${opcoes.liga}:${temporada.replace('temporada-', '')}`);
  const cadastro = JSON.parse(await readFile(path.join(pastaDaTemporada, 'cadastro.json'), 'utf8'));
  await jogo.abrirTemporada(calcularPrecosDeEntrada(cadastro, rodadas), ultima + 1);
  const mercado = await jogo.atletas();
  for (const [nome, esquema, nota] of estrategiasDeTeste(mercado)) {
    const time = await jogo.criarTime('teste', nome);
    await jogo.salvarEscalacao(time.id, montarTime(mercado, esquema, time.patrimonio, nota));
  }
  await armazenamento.gravar();
  console.log(`${jogo.competicao}: mercado aberto para a rodada ${ultima + 1}, ${mercado.length} atletas, 3 times de teste.`);
  process.exit(0);
}

const [mercadoSalvo] = armazenamento.exportar().mercados;
if (!mercadoSalvo) throw new Error(`${opcoes.estado} não tem temporada aberta. Rode com --preparar.`);
const jogo = new Jogo(armazenamento, mercadoSalvo.competicao);
const temporadaId = jogo.competicao.split(':')[1];
const cliente = new ClienteSportmonks(process.env.SPORTMONKS_TOKEN ?? '');

const fonte: FonteDePartidas = {
  async partidasDaRodada(numero) {
    const rodadas = await cliente.lista(`rounds/seasons/${temporadaId}`);
    const rodada = rodadas.find((r) => String(r.name) === String(numero));
    return rodada ? buscarPartidasDaRodada(cliente, rodada.id) : [];
  },
};

async function resumo(resultado: ResultadoDoPasso): Promise<string> {
  const atletas = new Map((await jogo.atletas()).map((a) => [a.id, a]));
  const linhas = [
    `# ${jogo.competicao}, rodada ${resultado.rodada}`,
    '',
    `Atualizado em ${hora(new Date())} (horário de Brasília). Situação: **${
      resultado.acao === 'rodada_fechada' ? 'rodada fechada, pontuação definitiva' : 'rodada em andamento, pontuação parcial'
    }**.`,
    resultado.acao === 'parciais' && resultado.fechamentoApos ? `Fechamento previsto a partir de ${hora(resultado.fechamentoApos)}.` : '',
    '',
    '## Partidas',
    '',
    '| Início | Partida | Placar | Estado |',
    '|---|---|---|---|',
    ...resultado.partidas.map((p) => `| ${hora(`${p.inicio.replace(' ', 'T')}Z`)} | ${p.nome} | ${p.golsMandante ?? '-'} x ${p.golsVisitante ?? '-'} | ${p.estado}${p.semEfeito ? ' (não conta para a rodada)' : ''} |`),
    ...resultado.partidasForaDaJanela.map((nome) => `| remarcada | ${nome} | - | não conta para a rodada |`),
    '',
    '## Times',
    '',
    '| Time | Pontos | Patrimônio | Capitão | Maior pontuador |',
    '|---|---|---|---|---|',
  ];
  for (const time of await armazenamento.times(jogo.competicao)) {
    const pontuacao = await jogo.pontuacaoDoTime(time.id, resultado.rodada).catch(() => null);
    if (!pontuacao) continue;
    const melhor = Object.entries(pontuacao.pontosPorAtleta).sort((a, b) => b[1] - a[1])[0];
    const congelada = await armazenamento.escalacaoDaRodada(jogo.competicao, resultado.rodada, time.id);
    linhas.push(
      `| ${time.nome} | ${pontuacao.total.toFixed(2)} | ${time.patrimonio.toFixed(2)} | ${atletas.get(congelada!.escalacao.capitaoId)?.nome ?? '?'} | ${
        melhor ? `${atletas.get(melhor[0])?.nome ?? melhor[0]} ${melhor[1]}` : '-'
      } |`,
    );
  }
  if (resultado.acao === 'rodada_fechada') {
    const mudaram = [...atletas.values()].filter((a) => a.variacao !== 0).sort((a, b) => b.variacao - a.variacao);
    const item = (a: (typeof mudaram)[number]) => `| ${a.nome} | ${a.variacao > 0 ? '+' : ''}${a.variacao.toFixed(2)} | ${a.preco.toFixed(2)} |`;
    linhas.push('', '## Valorização', '', '| Atleta | Variação | Novo preço |', '|---|---|---|', ...mudaram.slice(0, 8).map(item), ...mudaram.slice(-8).map(item));
  }
  return linhas.filter((linha, i, todas) => !(linha === '' && todas[i - 1] === '')).join('\n') + '\n';
}

async function umPasso(): Promise<void> {
  const resultado = await passo({ jogo, fonte, esperaMs: Number(opcoes['espera-horas']) * 3_600_000 });
  const encerradas = resultado.partidas.filter((p) => p.encerrada).length;
  const texto = {
    sem_partidas: `rodada ${resultado.rodada}: o provedor não tem partidas`,
    aguardando: `rodada ${resultado.rodada}: mercado aberto, primeira partida em ${resultado.primeiraPartida && hora(resultado.primeiraPartida)}`,
    parciais: `rodada ${resultado.rodada}: ${resultado.fechouMercado ? 'MERCADO FECHADO; ' : ''}parciais gravadas, ${encerradas}/${resultado.partidas.length} partidas encerradas`,
    rodada_fechada: `rodada ${resultado.rodada}: RODADA FECHADA, ${resultado.atletasIncluidos} atletas novos no mercado, mercado aberto para a rodada ${resultado.rodada + 1}`,
  }[resultado.acao];
  console.log(`${hora(new Date())}  ${texto}`);
  // Antes do primeiro jogo só muda a tabela de partidas, e o arquivo só é regravado se ela mudou.
  await armazenamento.gravar();
  if (resultado.acao === 'aguardando' || resultado.acao === 'sem_partidas') return;

  await writeFile(path.join(pasta, 'RESUMO.md'), await resumo(resultado));
  await appendFile(path.join(pasta, 'registro.log'), `${new Date().toISOString()}  ${texto}\n`);
}

if (opcoes.intervalo) {
  for (;;) {
    await umPasso().catch((erro) => console.error(`${hora(new Date())}  falhou: ${erro.message}`));
    await new Promise((pronto) => setTimeout(pronto, Number(opcoes.intervalo) * 60_000));
  }
} else {
  await umPasso();
}
