'use strict';
// Testes unitários das marcas no-ar/<workflowId> sobre tags git injetadas.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { lerMarca, gravarMarca, listarMarcas } = require('../lib/marcas.cjs');

describe('marcas no-ar/<workflowId>', () => {
  it('lerMarca retorna commit da tag no-ar/<workflowId> quando existe', () => {
    const chamadas = [];
    const git = (args) => {
      chamadas.push(args);
      return 'abc1234def5678901234567890abcdef12345678\n';
    };

    const commit = lerMarca(git, 'wf_abc123');

    assert.equal(commit, 'abc1234def5678901234567890abcdef12345678');
    assert.equal(chamadas.length, 1);
    assert.deepEqual(chamadas[0], [
      'rev-parse',
      '--verify',
      '--quiet',
      'refs/tags/no-ar/wf_abc123^{commit}',
    ]);
  });

  it('lerMarca retorna null quando a tag não existe', () => {
    const gitVazio = () => '';
    assert.equal(lerMarca(gitVazio, 'wf_inexistente'), null);

    const gitErroRef = () => {
      const erro = new Error('fatal: Needed a single revision');
      erro.status = 128;
      throw erro;
    };
    assert.equal(lerMarca(gitErroRef, 'wf_inexistente'), null);
  });

  it('lerMarca propaga erro quando o executável git não está disponível', () => {
    const gitAusente = () => {
      const erro = new Error('spawnSync git ENOENT');
      erro.code = 'ENOENT';
      throw erro;
    };

    assert.throws(() => lerMarca(gitAusente, 'wf_abc123'), /ENOENT/);
  });

  it('gravarMarca atualiza a tag no-ar/<workflowId> com git tag -f', () => {
    const chamadas = [];
    const git = (args) => {
      chamadas.push(args);
      return '';
    };

    gravarMarca(git, 'wf_abc123', 'deadbeef1234');

    assert.equal(chamadas.length, 1);
    assert.deepEqual(chamadas[0], ['tag', '-f', 'no-ar/wf_abc123', 'deadbeef1234']);
  });

  it('gravarMarca rejeita workflowId inválido ou commit com opção de CLI', () => {
    const git = () => '';

    assert.throws(() => gravarMarca(git, '', 'deadbeef'), /workflow/i);
    assert.throws(() => gravarMarca(git, '../x', 'deadbeef'), /workflow/i);
    assert.throws(() => gravarMarca(git, 'wf com espaco', 'deadbeef'), /workflow/i);
    assert.throws(() => gravarMarca(git, 'wf_abc123', '--delete'), /commit/i);
    assert.throws(() => gravarMarca(git, 'wf_abc123', ''), /commit/i);
  });

  it('listarMarcas retorna mapa no-ar/<workflowId> para commit', () => {
    const chamadas = [];
    const git = (args) => {
      chamadas.push(args);
      return [
        'no-ar/wf_core 1111111111111111111111111111111111111111',
        'no-ar/wf_ext  2222222222222222222222222222222222222222',
        '',
      ].join('\n');
    };

    const mapa = listarMarcas(git);

    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0][0], 'for-each-ref');
    assert.equal(chamadas[0][chamadas[0].length - 1], 'refs/tags/no-ar/*');
    assert.deepEqual(mapa, {
      'no-ar/wf_core': '1111111111111111111111111111111111111111',
      'no-ar/wf_ext': '2222222222222222222222222222222222222222',
    });
  });

  it('listarMarcas retorna objeto vazio quando não há marcas no-ar', () => {
    const git = () => '\n';
    assert.deepEqual(listarMarcas(git), {});
  });
});
