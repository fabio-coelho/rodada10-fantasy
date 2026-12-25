/**
 * O motor inteiro num processo só, como vai para o servidor: a API HTTP e a
 * tarefa da rodada, as duas sobre o mesmo banco MongoDB.
 *
 *   npm run servico -- --competicao liga-8:28083
 *
 * --competicao    competição, no formato liga-<id>:<temporada>. Obrigatório.
 * --banco         banco no MongoDB (MONGO_URL). Padrão: rodada10_fantasy
 * --porta         porta da API. Padrão: 3010
 * --endereco      endereço em que a API escuta. Padrão: 127.0.0.1 (só a própria máquina).
 *                 Para expor na rede (0.0.0.0) é obrigatório definir a chave.
 *
 * R10_CHAVE_API (variável de ambiente ou .env): chave exigida em toda chamada da API,
 * no cabeçalho "Authorization: Bearer <chave>". A tela de teste a recebe pelo
 * endereço, uma vez: http://servidor:3010/?chave=<chave>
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
    endereco: { type: 'string', default: '127.0.0.1' },
    intervalo: { type: 'string', default: '2' },
    'espera-horas': { type: 'string', default: '12' },
  },
});
if (!opcoes.competicao?.includes(':')) throw new Error('Informe --competicao, no formato liga-<id>:<temporada>.');
const chave = process.env.R10_CHAVE_API || undefined;
const soLocal = ['127.0.0.1', 'localhost', '::1'].includes(opcoes.endereco);
if (!soLocal && !chave) throw new Error('Para expor a API fora da própria máquina, defina R10_CHAVE_API.');
if (chave && chave.length < 20) throw new Error('R10_CHAVE_API precisa ter pelo menos 20 caracteres.');

const armazenamento = await ArmazenamentoMongo.conectar(process.env.MONGO_URL ?? 'mongodb://localhost:27017', opcoes.banco);
const jogo = new Jogo(armazenamento, opcoes.competicao);
const fonte = fonteSportmonks(new ClienteSportmonks(process.env.SPORTMONKS_TOKEN ?? ''), opcoes.competicao.split(':')[1]);
const agora = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

const servidor = criarServidor(jogo, { paginaDeTeste: path.resolve(import.meta.dirname, '..', '..', 'web', 'index.html'), ...(chave ? { chave } : {}) });
servidor.listen(Number(opcoes.porta), opcoes.endereco, () => {
  console.log(`${agora()}  API em http://${opcoes.endereco}:${opcoes.porta} (banco ${opcoes.banco}, competição ${opcoes.competicao}, ${chave ? 'com chave' : 'sem chave'})`);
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
