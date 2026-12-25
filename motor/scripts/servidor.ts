/**
 * Sobe a API HTTP do motor para uma competição.
 *
 *   npm run servidor -- --competicao liga-8:28083
 *   npm run servidor -- --banco rodada10_fantasy_simulacao --competicao simulacao:liga-8
 *
 * Escuta só em 127.0.0.1: a API não tem autenticação e é para o servidor do site.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { criarServidor } from '../src/api/servidor.ts';
import { ArmazenamentoMongo } from '../src/armazenamento/mongo.ts';
import { Jogo } from '../src/servicos/jogo.ts';

const arquivoEnv = path.resolve(import.meta.dirname, '..', '..', '.env');
if (existsSync(arquivoEnv)) process.loadEnvFile(arquivoEnv);
const { values: opcoes } = parseArgs({
  options: {
    competicao: { type: 'string' },
    banco: { type: 'string', default: 'rodada10_fantasy' },
    porta: { type: 'string', default: '3010' },
  },
});
if (!opcoes.competicao) throw new Error('Informe --competicao.');

const armazenamento = await ArmazenamentoMongo.conectar(process.env.MONGO_URL ?? 'mongodb://localhost:27017', opcoes.banco);
const servidor = criarServidor(new Jogo(armazenamento, opcoes.competicao), {
  paginaDeTeste: path.resolve(import.meta.dirname, '..', '..', 'web', 'index.html'),
});
servidor.listen(Number(opcoes.porta), '127.0.0.1', () => {
  console.log(`Motor no ar em http://127.0.0.1:${opcoes.porta} (banco ${opcoes.banco}, competição ${opcoes.competicao}).`);
});
process.on('SIGINT', () => servidor.close(() => armazenamento.fechar()));
