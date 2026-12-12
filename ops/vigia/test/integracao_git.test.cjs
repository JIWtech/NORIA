'use strict';
// Integração no dev com git de verdade: origin bare + clone, sem dublês de git.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { integrarNoDevPadrao, registrarPublicacaoPadrao, rodarPadrao } = require('../lib/publicacao.cjs');

const ARQUIVO_REGISTRO = path.join('docs', 'operations', 'vigia_publicacoes.md');
const ENV_GIT = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Vigia Teste',
  GIT_AUTHOR_EMAIL: 'vigia@example.invalid',
  GIT_COMMITTER_NAME: 'Vigia Teste',
  GIT_COMMITTER_EMAIL: 'vigia@example.invalid',
};

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, env: ENV_GIT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function escrever(dir, rel, conteudo) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), conteudo);
}

// origin (bare) com dev; clone com um branch de correção que muda motor.js.
function montarRepositorios({ conflitar = false } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'noria-integracao-git-'));
  const origem = path.join(raiz, 'origin.git');
  const semente = path.join(raiz, 'semente');
  const clone = path.join(raiz, 'clone');
  git(raiz, 'init', '--bare', '-b', 'dev', origem);
  git(raiz, 'clone', origem, semente);
  escrever(semente, 'motor.js', 'linha 1\n');
  git(semente, 'add', '.');
  git(semente, 'commit', '-m', 'base');
  git(semente, 'push', 'origin', 'HEAD:refs/heads/dev');

  git(raiz, 'clone', origem, clone);
  git(clone, 'checkout', '-b', 'vigia/20261211-1405-1');
  escrever(clone, 'motor.js', 'linha 1 corrigida\n');
  git(clone, 'commit', '-am', 'correção');
  git(clone, 'checkout', 'dev');

  // Alguém da equipe empurra para o dev depois que o clone foi feito (o fetch precisa pegar isso).
  escrever(semente, conflitar ? 'motor.js' : 'outro.js', conflitar ? 'linha 1 humana\n' : 'novo\n');
  git(semente, 'add', '.');
  git(semente, 'commit', '-m', 'commit humano');
  git(semente, 'push', 'origin', 'HEAD:refs/heads/dev');
  return { origem, clone };
}

function rodarComEnv(comando, args, opcoes = {}) {
  return rodarPadrao(comando, args, { env: ENV_GIT, ...opcoes });
}

function integrar(clone) {
  return integrarNoDevPadrao({
    repoDir: clone,
    correcao: { codigo: 'F7K2', branch: 'vigia/20261211-1405-1' },
    linha: '| 2026-12-11 | F7K2 | nb_bronze | wf-core | v10 | v11 | ***9999 | reativar |',
    arquivoRegistro: ARQUIVO_REGISTRO,
    remote: 'origin',
    branchDev: 'dev',
    rodar: rodarComEnv,
    fsImpl: fs,
    registrar: registrarPublicacaoPadrao,
  });
}

test('integra no dev a partir do origin atualizado, sem trocar o branch do clone', async () => {
  const { origem, clone } = montarRepositorios();
  const resultado = await integrar(clone);

  assert.equal(resultado.conflito, null);
  assert.equal(git(clone, 'branch', '--show-current'), 'dev');
  assert.equal(git(clone, 'worktree', 'list').split('\n').length, 1, 'worktree temporária removida');
  const arquivos = git(origem, 'ls-tree', '-r', '--name-only', 'dev');
  assert.match(arquivos, /outro\.js/, 'commit humano preservado');
  assert.match(arquivos, /vigia_publicacoes\.md/);
  assert.equal(git(origem, 'show', 'dev:motor.js'), 'linha 1 corrigida');
  assert.match(git(origem, 'show', `dev:${ARQUIVO_REGISTRO.split(path.sep).join('/')}`), /F7K2/);
});

test('publicar usa o commit da correção mesmo com commit novo no branch', async () => {
  const { origem, clone } = montarRepositorios();
  const commitRelatado = git(clone, 'rev-parse', 'vigia/20261211-1405-1');
  // Um ajuste em andamento empurra mais um commit no mesmo branch depois do relatório.
  git(clone, 'checkout', 'vigia/20261211-1405-1');
  escrever(clone, 'motor.js', 'linha 1 ajustada pela metade\n');
  git(clone, 'commit', '-am', 'ajuste parcial');
  git(clone, 'checkout', 'dev');

  const resultado = await integrarNoDevPadrao({
    repoDir: clone,
    correcao: { codigo: 'F7K2', branch: 'vigia/20261211-1405-1', commit: commitRelatado },
    linha: '| 2026-12-11 | F7K2 | nb_bronze | wf-core | v10 | v11 | ***9999 | reativar |',
    arquivoRegistro: ARQUIVO_REGISTRO,
    remote: 'origin',
    branchDev: 'dev',
    rodar: rodarComEnv,
    fsImpl: fs,
    registrar: registrarPublicacaoPadrao,
  });

  assert.equal(resultado.conflito, null);
  assert.equal(git(origem, 'show', 'dev:motor.js'), 'linha 1 corrigida');
});

test('com conflito, aborta o merge e sobe só o registro', async () => {
  const { origem, clone } = montarRepositorios({ conflitar: true });
  const resultado = await integrar(clone);

  assert.ok(resultado.conflito, 'devia reportar o conflito');
  assert.equal(git(origem, 'show', 'dev:motor.js'), 'linha 1 humana', 'código humano intacto');
  assert.match(git(origem, 'show', `dev:${ARQUIVO_REGISTRO.split(path.sep).join('/')}`), /F7K2/);
  assert.equal(git(clone, 'worktree', 'list').split('\n').length, 1);
});
