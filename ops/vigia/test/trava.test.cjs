'use strict';
// Testes unitários da trava de arquivo usada para evitar checagens simultâneas.

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { adquirirTrava } = require('../lib/trava.cjs');

const dirsCriados = [];

function criarDirTemporario() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noria-vigia-trava-'));
  dirsCriados.push(dir);
  return dir;
}

afterEach(() => {
  while (dirsCriados.length > 0) {
    const dir = dirsCriados.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('trava de execução do vigia', () => {
  it('adquirirTrava cria arquivo com PID e liberar remove o arquivo', () => {
    const dir = criarDirTemporario();
    const arquivo = path.join(dir, 'vigia.lock');

    const liberar = adquirirTrava(arquivo, {
      pid: 4242,
      processoVivo: () => true,
    });

    assert.equal(typeof liberar, 'function');
    assert.equal(fs.existsSync(arquivo), true);
    assert.equal(fs.readFileSync(arquivo, 'utf8').trim(), '4242');

    liberar();
    assert.equal(fs.existsSync(arquivo), false);
  });

  it('segunda chamada com trava ativa de processo vivo retorna null', () => {
    const dir = criarDirTemporario();
    const arquivo = path.join(dir, 'vigia.lock');

    const liberar = adquirirTrava(arquivo, {
      pid: 1001,
      processoVivo: (pid) => pid === 1001,
    });
    assert.equal(typeof liberar, 'function');

    const segunda = adquirirTrava(arquivo, {
      pid: 1002,
      processoVivo: (pid) => pid === 1001,
    });
    assert.equal(segunda, null);
    assert.equal(fs.readFileSync(arquivo, 'utf8').trim(), '1001');

    liberar();
  });

  it('adquirirTrava retoma trava deixada por processo morto', () => {
    const dir = criarDirTemporario();
    const arquivo = path.join(dir, 'vigia.lock');
    fs.writeFileSync(arquivo, '99999\n', 'utf8');

    const liberar = adquirirTrava(arquivo, {
      pid: 2002,
      processoVivo: (pid) => pid === 2002,
    });

    assert.equal(typeof liberar, 'function');
    assert.equal(fs.readFileSync(arquivo, 'utf8').trim(), '2002');

    liberar();
    assert.equal(fs.existsSync(arquivo), false);
  });

  it('adquirirTrava retoma trava quando arquivo existente tem conteúdo inválido', () => {
    const dir = criarDirTemporario();
    const arquivo = path.join(dir, 'vigia.lock');
    fs.writeFileSync(arquivo, 'corrompido', 'utf8');

    const liberar = adquirirTrava(arquivo, {
      pid: 3003,
      processoVivo: () => true,
    });

    assert.equal(typeof liberar, 'function');
    assert.equal(fs.readFileSync(arquivo, 'utf8').trim(), '3003');

    liberar();
  });

  it('liberar é idempotente e não apaga trava tomada por outro processo', () => {
    const dir = criarDirTemporario();
    const arquivo = path.join(dir, 'vigia.lock');

    const liberar = adquirirTrava(arquivo, {
      pid: 4001,
      processoVivo: () => true,
    });
    assert.equal(typeof liberar, 'function');

    // Simula que outro processo assumiu a trava posteriormente.
    fs.writeFileSync(arquivo, '4002\n', 'utf8');

    liberar();
    liberar();
    assert.equal(fs.existsSync(arquivo), true);
    assert.equal(fs.readFileSync(arquivo, 'utf8').trim(), '4002');
  });

  it('adquirirTrava lança erro claro quando o caminho é inválido', () => {
    assert.throws(() => adquirirTrava(''), /trava/i);
    assert.throws(() => adquirirTrava(null), /trava/i);
  });
});
