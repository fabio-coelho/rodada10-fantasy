/**
 * O motor inteiro num processo só, como vai para o servidor: a API HTTP e a
 * tarefa da rodada, as duas sobre o mesmo banco MongoDB.
 *
 *   npm run servico -- --competicao liga-8:28083
 *
 * --competicao    competição, no formato liga-<id>:<temporada>. Obrigatório.
 * --banco         banco no MongoDB (MONGO_URL). Padrão: rodada10_fantasy
 * --porta         porta da API, só em 127.0.0.1. Padrão: 3010
 * --intervalo     minutos entre dois passos da tarefa da rodada. Padrão: 2
 * --espera-horas  horas entre o fim da última partida e o fechamento. Padrão: 12
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { criarServidor } from '../src/api/servidor.ts';
import { ArmazenamentoMongo } from '../src/armazenamento/mongo.ts';
import { fonteSportmonks } from '../src/ingestao/fonte-sportmonks.ts';
import { ClienteSportmonks } from '../src/provedores/sportmonks-cliente.ts';
import { Jogo } from '../src/servicos/jogo.ts';
import { passo } from '../src/servicos/operador.ts';

const arquivoEnv = path.resolve(import.meta.dirname, '..', '..', '.env');
if (existsSync(arquivoEnv)) process.loadEnvFile(arquivoEnv);
const { values: opcoes } = parseArgs({
  options: {
    competicao: { type: 'string' },
    banco: { type: 'string', default: 'rodada10_fantasy' },
    porta: { type: 'string', default: '3010' },
    intervalo: { type: 'string', default: '2' },
    'espera-horas': { type: 'string', default: '12' },
  },
});
if (!opcoes.competicao?.includes(':')) throw new Error('Informe --competicao, no formato liga-<id>:<temporada>.');

const armazenamento = await ArmazenamentoMongo.conectar(process.env.MONGO_URL ?? 'mongodb://localhost:27017', opcoes.banco);
const jogo = new Jogo(armazenamento, opcoes.competicao);
const fonte = fonteSportmonks(new ClienteSportmonks(process.env.SPORTMONKS_TOKEN ?? ''), opcoes.competicao.split(':')[1]);
const agora = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

const servidor = criarServidor(jogo, { paginaDeTeste: path.resolve(import.meta.dirname, '..', '..', 'web', 'index.html') });
servidor.listen(Number(opcoes.porta), '127.0.0.1', () => {
  console.log(`${agora()}  API em http://127.0.0.1:${opcoes.porta} (banco ${opcoes.banco}, competição ${opcoes.competicao})`);
});

// Um passo de cada vez: o seguinte só é marcado quando o anterior termina.
let ultimo = '';
let parar = false;
let espera: NodeJS.Timeout | undefined;
async function ciclo(): Promise<void> {
  try {
    const r = await passo({ jogo, fonte, esperaMs: Number(opcoes['espera-horas']) * 3_600_000 });
    const texto = `rodada ${r.rodada}: ${r.acao}${r.fechouMercado ? ' (mercado fechado agora)' : ''}, ${r.partidas.filter((p) => p.encerrada).length}/${r.partidas.length} partidas encerradas`;
    // Só registra quando a situação muda, para o registro não encher de linhas iguais.
    if (texto !== ultimo) console.log(`${agora()}  ${texto}`);
    ultimo = texto;
  } catch (erro) {
    console.error(`${agora()}  passo falhou: ${(erro as Error).message}`);
  }
  if (!parar) espera = setTimeout(ciclo, Number(opcoes.intervalo) * 60_000);
}
void ciclo();

for (const sinal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sinal, () => {
    parar = true;
    clearTimeout(espera);
    servidor.close(() => void armazenamento.fechar());
  });
}
