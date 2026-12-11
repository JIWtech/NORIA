'use strict';
// O vigia usa as mesmas travas que o publicador: git serializado e estado com a trava curta compartilhada.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { criarExecutorGit, criarEstadoComTrava } = require('../vigia.cjs');
const { resolverCaminhos } = require('../lib/caminhos.cjs');

function dirTemporario() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'noria-vigia-travas-'));
}

test('o executor git do vigia segura a trava do git enquanto o comando roda', () => {
  const trava = path.join(dirTemporario(), 'git.trava');
  const vistos = [];
  const git = criarExecutorGit('/repo', trava, {
    execFileSyncImpl: (comando, args, opcoes) => {
      vistos.push({ comando, args, cwd: opcoes.cwd, travado: fs.existsSync(trava) });
      return 'ok';
    },
  });
  assert.equal(git(['worktree', 'add', '--detach', '/tmp/x', 'abc']), 'ok');
  assert.deepEqual(vistos, [{ comando: 'git', args: ['worktree', 'add', '--detach', '/tmp/x', 'abc'], cwd: '/repo', travado: true }]);
  assert.equal(fs.existsSync(trava), false);
});

test('o estado do vigia usa a trava curta que o publicador também usa', () => {
  const home = dirTemporario();
  const caminhos = resolverCaminhos({ NORIA_VIGIA_HOME: home, NORIA_VIGIA_TRAVA_ESTADO: path.join(home, 'estado.trava') });
  const chamadas = [];
  const estado = criarEstadoComTrava(caminhos.travaEstadoArquivo, {
    atualizarEstado: (arquivo, fn, opcoes) => { chamadas.push({ arquivo, opcoes }); },
    outraFuncao: () => 'mantida',
  });
  estado.atualizarEstado(caminhos.estadoArquivo, () => {});
  assert.deepEqual(chamadas, [{ arquivo: caminhos.estadoArquivo, opcoes: { travaArquivo: path.join(home, 'estado.trava') } }]);
  assert.equal(estado.outraFuncao(), 'mantida');
});
