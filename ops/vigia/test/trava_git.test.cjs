'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { comTravaGit, comTravaGitSync, serializarGit } = require('../lib/trava_git.cjs');
const { adquirirTrava } = require('../lib/trava.cjs');

function arquivoTemporario() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'noria-trava-git-')), 'git.trava');
}

test('comTravaGit roda a função e libera a trava no fim, mesmo com erro', async () => {
  const trava = arquivoTemporario();
  assert.equal(await comTravaGit(trava, async () => 'ok'), 'ok');
  assert.equal(fs.existsSync(trava), false);
  await assert.rejects(comTravaGit(trava, async () => { throw new Error('falhou'); }), /falhou/);
  assert.equal(fs.existsSync(trava), false);
});

test('comTravaGit espera a trava de outro dono e segue quando ela é liberada', async () => {
  const trava = arquivoTemporario();
  let tentativas = 0;
  const adquirir = (arquivo) => {
    tentativas += 1;
    return tentativas < 3 ? null : adquirirTrava(arquivo);
  };
  const resultado = await comTravaGit(trava, async () => 'rodou', { adquirirTrava: adquirir, esperar: async () => {} });
  assert.equal(resultado, 'rodou');
  assert.equal(tentativas, 3);
});

test('comTravaGit desiste com TRAVA_GIT_OCUPADA depois do tempo máximo', async () => {
  let relogio = 0;
  await assert.rejects(
    comTravaGit(arquivoTemporario(), async () => 'nunca', {
      adquirirTrava: () => null,
      esperar: async () => { relogio += 1000; },
      agoraMs: () => relogio,
      tempoMaximoMs: 3000,
    }),
    (erro) => erro.code === 'TRAVA_GIT_OCUPADA',
  );
});

test('comTravaGitSync segura a trava só durante a função', () => {
  const trava = arquivoTemporario();
  const visto = comTravaGitSync(trava, () => fs.existsSync(trava));
  assert.equal(visto, true);
  assert.equal(fs.existsSync(trava), false);
});

test('vigia e publicador usando o mesmo arquivo nunca rodam git ao mesmo tempo', async () => {
  const trava = arquivoTemporario();
  let ativos = 0;
  let maximo = 0;
  const rodar = async () => {
    ativos += 1;
    maximo = Math.max(maximo, ativos);
    await new Promise((r) => setTimeout(r, 5));
    ativos -= 1;
    return '';
  };
  const rodarSerializado = serializarGit(rodar, trava, { esperar: (ms) => new Promise((r) => setTimeout(r, 1)) });
  await Promise.all([1, 2, 3, 4].map(() => rodarSerializado('git', ['status'])));
  assert.equal(maximo, 1);
});

test('serializarGit não trava comandos que não são git', async () => {
  const chamadas = [];
  const rodar = async (comando) => { chamadas.push(comando); return ''; };
  const rodarSerializado = serializarGit(rodar, arquivoTemporario(), { adquirirTrava: () => null, esperar: async () => { throw new Error('não devia esperar'); } });
  await rodarSerializado('node', ['build.cjs']);
  assert.deepEqual(chamadas, ['node']);
});
