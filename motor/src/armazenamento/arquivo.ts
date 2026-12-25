import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ArmazenamentoEmMemoria } from './memoria.ts';

/**
 * Armazenamento num único arquivo JSON: carrega tudo ao abrir e só grava
 * quando `gravar` é chamado. Serve para um processo por vez e poucos times
 * (testes de rodada fora do computador local); a produção usa o MongoDB.
 */
export class ArmazenamentoEmArquivo extends ArmazenamentoEmMemoria {
  readonly caminho: string;

  private constructor(caminho: string) {
    super();
    this.caminho = caminho;
  }

  static async abrir(caminho: string): Promise<ArmazenamentoEmArquivo> {
    const armazenamento = new ArmazenamentoEmArquivo(caminho);
    if (existsSync(caminho)) await armazenamento.importar(JSON.parse(await readFile(caminho, 'utf8')));
    return armazenamento;
  }

  /** Grava num arquivo temporário e troca, para nunca deixar o arquivo pela metade. */
  async gravar(): Promise<void> {
    await mkdir(path.dirname(this.caminho), { recursive: true });
    const temporario = `${this.caminho}.tmp`;
    await writeFile(temporario, JSON.stringify(this.exportar(), null, 1));
    await rename(temporario, this.caminho);
  }
}
