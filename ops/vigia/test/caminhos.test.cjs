'use strict';
// Testes unitários da resolução centralizada de caminhos do vigia (R2-A item 8).

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { resolverCaminhos } = require('../lib/caminhos.cjs');

describe('resolverCaminhos (lib/caminhos.cjs)', () => {
  it('devolve os 8 caminhos esperados com defaults seguros fora de vigiaHome', () => {
    const homeFalso = path.resolve('/home/vigia');
    const tmpFalso = path.resolve('/tmp/vigia-tmp');
    const raizFalsa = path.resolve('/opt/noria');

    const caminhos = resolverCaminhos(
      {},
      {
        homedir: () => homeFalso,
        tmpdir: () => tmpFalso,
        raizPadrao: raizFalsa,
      },
    );

    assert.deepEqual(Object.keys(caminhos).sort(), [
      'estadoArquivo',
      'pacotesDir',
      'repoDir',
      'travaArquivo',
      'travaEstadoArquivo',
      'travaGitArquivo',
      'vigiaHome',
      'worktreesDir',
    ]);

    assert.equal(caminhos.vigiaHome, path.join(homeFalso, '.noria-vigia'));
    assert.equal(caminhos.estadoArquivo, path.join(caminhos.vigiaHome, 'estado.json'));
    assert.equal(caminhos.travaArquivo, path.join(caminhos.vigiaHome, 'vigia.lock'));
    // Mesmo padrão de atualizarEstado: vigia e publicador disputam a mesma trava do estado.
    assert.equal(caminhos.travaEstadoArquivo, `${caminhos.estadoArquivo}.lock`);
    assert.equal(caminhos.travaGitArquivo, path.join(caminhos.vigiaHome, 'git.trava'));
    assert.equal(caminhos.pacotesDir, path.join(tmpFalso, 'noria-vigia-pacotes'));
    assert.equal(caminhos.worktreesDir, path.join(tmpFalso, 'noria-vigia-worktrees'));
    assert.equal(caminhos.repoDir, raizFalsa);
  });

  it('respeita sobrescritas explícitas das variáveis de ambiente', () => {
    const env = {
      NORIA_VIGIA_HOME: '/dados/vigia',
      NORIA_VIGIA_REPO_DIR: '/dados/repo',
      NORIA_VIGIA_ESTADO_ARQUIVO: '/dados/vigia/custom-estado.json',
      NORIA_VIGIA_TRAVA_ARQUIVO: '/dados/vigia/custom.lock',
      NORIA_VIGIA_TRAVA_ESTADO: '/dados/vigia/estado.trava',
      NORIA_VIGIA_TRAVA_GIT: '/dados/vigia/git-custom.trava',
      NORIA_VIGIA_PACOTES_DIR: '/var/tmp/pacotes',
      NORIA_VIGIA_WORKTREES_DIR: '/var/tmp/worktrees',
    };

    const caminhos = resolverCaminhos(env);

    assert.deepEqual(caminhos, {
      vigiaHome: path.resolve('/dados/vigia'),
      estadoArquivo: path.resolve('/dados/vigia/custom-estado.json'),
      travaArquivo: path.resolve('/dados/vigia/custom.lock'),
      travaEstadoArquivo: path.resolve('/dados/vigia/estado.trava'),
      travaGitArquivo: path.resolve('/dados/vigia/git-custom.trava'),
      pacotesDir: path.resolve('/var/tmp/pacotes'),
      worktreesDir: path.resolve('/var/tmp/worktrees'),
      repoDir: path.resolve('/dados/repo'),
    });
  });

  it('aceita NORIA_VIGIA_REPO e dá precedência a NORIA_VIGIA_REPO_DIR', () => {
    const soRepo = resolverCaminhos({ NORIA_VIGIA_REPO: '/dados/repo-easypanel' });
    assert.equal(soRepo.repoDir, path.resolve('/dados/repo-easypanel'));

    const ambos = resolverCaminhos({
      NORIA_VIGIA_REPO: '/dados/repo-easypanel',
      NORIA_VIGIA_REPO_DIR: '/dados/repo-prioritario',
    });
    assert.equal(ambos.repoDir, path.resolve('/dados/repo-prioritario'));
  });
});
