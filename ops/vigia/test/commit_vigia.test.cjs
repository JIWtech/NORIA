'use strict';

// Quem grava o commit da correção é o vigia, não o investigador: o investigador não escreve no
// repositório (hooks, config, refs e objetos são do vigia). O vigia confere o que entra na correção.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  problemasNoDiff,
  localizarWorktreeDaBranch,
  registrarCommitPendente,
} = require('../lib/commit_vigia.cjs');

function rawZ(linhas) {
  return linhas.map(([modos, caminho]) => `${modos}\0${caminho}\0`).join('');
}

test('diff limpo em n8n/sources não tem problema', () => {
  const raw = rawZ([[':100644 100644 aaa bbb M', 'n8n/sources/noria_router.js']]);
  assert.deepEqual(problemasNoDiff(raw), []);
});

test('recusa link simbólico e submódulo na correção', () => {
  const raw = rawZ([
    [':000000 120000 000 abc A', 'n8n/sources/atalho.js'],
    [':000000 160000 000 def A', 'vendor/sub'],
  ]);
  assert.deepEqual(problemasNoDiff(raw), [
    'link simbólico: n8n/sources/atalho.js',
    'submódulo: vendor/sub',
  ]);
});

test('recusa mexer no próprio vigia, no gerador, na validação e em arquivos de configuração', () => {
  const proibidos = [
    'ops/vigia/servico.cjs',
    'scripts/build_noria_workflows.cjs',
    'scripts/validate_noria_release.cjs',
    '.github/workflows/ci.yml',
    '.gitattributes',
    'app/.gitattributes',
    '.gitmodules',
    'app/package.json',
    'package-lock.json',
    '.claude/settings.json',
    '.agents/README.md',
    '.husky/pre-commit',
    'AGENTS.md',
    'CLAUDE.md',
  ];
  const raw = rawZ(proibidos.map((p) => [':100644 100644 aaa bbb M', p]));
  assert.equal(problemasNoDiff(raw).length, proibidos.length);
  assert.match(problemasNoDiff(raw)[0], /^arquivo protegido: ops\/vigia\/servico\.cjs$/);
});

test('apagar um link simbólico antigo não é problema', () => {
  const raw = rawZ([[':120000 000000 abc 000 D', 'n8n/sources/velho']]);
  assert.deepEqual(problemasNoDiff(raw), []);
});

test('mensagem do commit é uma linha curta e a recusa vira aviso humano', () => {
  const { mensagemDoCommit } = require('../lib/caso.cjs');
  const { motivoDoErro } = require('../lib/falhas_claude.cjs');
  assert.equal(
    mensagemDoCommit({ sintoma: 'A IA não respondeu\no preço da aliança' }, 'joyeria'),
    'fix(vigia/joyeria): A IA não respondeu o preço da aliança',
  );
  assert.ok(mensagemDoCommit({ sintoma: 'x'.repeat(300) }, null).length <= 'fix(vigia): '.length + 72);
  assert.equal(motivoDoErro('correção recusada: arquivo protegido: ops/vigia/servico.cjs'), 'recusada');
});

test('acha a worktree de uma branch pela lista do próprio repositório', () => {
  const lista = [
    'worktree /dados/repo', 'HEAD aaa', 'branch refs/heads/dev', '',
    'worktree /tmp/noria-vigia-worktrees/vigia_caso-1', 'HEAD bbb', 'branch refs/heads/vigia/caso-1', '',
  ].join('\n');
  const git = (args) => {
    assert.deepEqual(args, ['worktree', 'list', '--porcelain']);
    return lista;
  };
  assert.equal(localizarWorktreeDaBranch(git, 'vigia/caso-1'), '/tmp/noria-vigia-worktrees/vigia_caso-1');
  assert.equal(localizarWorktreeDaBranch(git, 'vigia/outra'), null);
});

// Teste com git de verdade: repositório, worktree, alterações e o commit feito pelo vigia.
function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function repoDeTeste() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'commit-vigia-')));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, 'n8n', 'sources'), { recursive: true });
  git(repo, ['init', '-q', '-b', 'dev']);
  git(repo, ['config', 'user.name', 'Teste']);
  git(repo, ['config', 'user.email', 'teste@exemplo.invalid']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(repo, 'n8n', 'sources', 'motor.js'), 'v1\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'base']);
  const worktree = path.join(base, 'wt');
  git(repo, ['worktree', 'add', '-q', '-b', 'vigia/caso-1', worktree]);
  const executor = (args, opcoes = {}) => git(opcoes.cwd || repo, args);
  return { base, repo, worktree, executor };
}

test('o vigia grava o commit do que o investigador deixou na worktree', () => {
  const { repo, worktree, executor } = repoDeTeste();
  fs.writeFileSync(path.join(worktree, 'n8n', 'sources', 'motor.js'), 'v2\n');
  fs.mkdirSync(path.join(worktree, 'clients', 'arte', 'simulador'), { recursive: true });
  fs.writeFileSync(path.join(worktree, 'clients', 'arte', 'simulador', 'saida.txt'), 'relatorio\n');

  const gravou = registrarCommitPendente({ git: executor, branch: 'vigia/caso-1', mensagem: 'fix(vigia): motor responde' });

  assert.equal(gravou, true);
  assert.equal(git(repo, ['log', '-1', '--format=%s|%an', 'vigia/caso-1']).trim(), 'fix(vigia): motor responde|Vigia NORIA');
  const arquivos = git(repo, ['show', '--name-only', '--format=', 'vigia/caso-1']).trim().split('\n');
  assert.deepEqual(arquivos, ['n8n/sources/motor.js']);
});

test('hook plantado no repositório não roda no commit do vigia', () => {
  const { base, repo, worktree, executor } = repoDeTeste();
  const marcador = path.join(base, 'hook-repo-rodou');
  for (const hook of ['pre-commit', 'commit-msg', 'post-commit']) {
    fs.writeFileSync(path.join(repo, '.git', 'hooks', hook), `#!/bin/sh\ntouch "${marcador}"\n`, { mode: 0o755 });
  }
  fs.writeFileSync(path.join(worktree, 'n8n', 'sources', 'motor.js'), 'v4\n');
  assert.equal(registrarCommitPendente({ git: executor, branch: 'vigia/caso-1', mensagem: 'fix: v4' }), true);
  assert.equal(fs.existsSync(marcador), false);
});

test('sem alteração na worktree não há commit', () => {
  const { executor } = repoDeTeste();
  assert.equal(registrarCommitPendente({ git: executor, branch: 'vigia/caso-1', mensagem: 'x' }), false);
});

test('alteração proibida é recusada e nada entra no commit', () => {
  const { repo, worktree, executor } = repoDeTeste();
  fs.mkdirSync(path.join(worktree, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(worktree, 'scripts', 'validate_noria_release.cjs'), 'process.exit(0)\n');
  const antes = git(repo, ['rev-parse', 'vigia/caso-1']).trim();

  assert.throws(
    () => registrarCommitPendente({ git: executor, branch: 'vigia/caso-1', mensagem: 'x' }),
    /correção recusada: arquivo protegido: scripts\/validate_noria_release\.cjs/,
  );
  assert.equal(git(repo, ['rev-parse', 'vigia/caso-1']).trim(), antes);
  assert.equal(git(worktree, ['diff', '--cached', '--name-only']).trim(), '');
});

test('o .git da worktree trocado pelo investigador não engana o vigia', () => {
  const { base, repo, worktree, executor } = repoDeTeste();
  // Um repositório falso com hook: se o vigia seguisse o .git da worktree, o hook rodaria.
  const falso = path.join(base, 'falso');
  git(base, ['init', '-q', falso]);
  const marcador = path.join(base, 'hook-rodou');
  for (const hook of ['pre-commit', 'post-commit']) {
    fs.writeFileSync(path.join(falso, '.git', 'hooks', hook), `#!/bin/sh\ntouch "${marcador}"\n`, { mode: 0o755 });
  }
  // No Windows o arquivo .git é oculto e não aceita sobrescrita direta.
  fs.rmSync(path.join(worktree, '.git'));
  fs.writeFileSync(path.join(worktree, '.git'), `gitdir:${path.join(falso, '.git')}\n`);
  fs.writeFileSync(path.join(worktree, 'n8n', 'sources', 'motor.js'), 'v3\n');

  assert.equal(registrarCommitPendente({ git: executor, branch: 'vigia/caso-1', mensagem: 'fix: v3' }), true);
  assert.equal(fs.existsSync(marcador), false);
  assert.equal(git(repo, ['show', 'vigia/caso-1:n8n/sources/motor.js']), 'v3\n');
});
