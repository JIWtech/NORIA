'use strict';

// O gerador e a validação da branch rodam código escrito pelo investigador: nunca no usuário do serviço
// e nunca com as senhas dele. A base (código no ar) roda no vigia, mas também sem senhas.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { criarCalculadorWorkflowsAfetados, lerMapaWorkflowsGerados } = require('../vigia.cjs');
const { gerarBuildsPadrao, lerWorkflowsDoDiretorio, comandoDaValidacao } = require('../lib/publicacao.cjs');

const ENV_SERVICO = {
  PATH: '/usr/local/bin:/usr/bin:/bin',
  HOME: '/home/vigia',
  N8N_API_KEY: 'n8n-secreto',
  SUPABASE_SERVICE_ROLE_KEY: 'service-secreto',
  NORIA_VIGIA_USUARIO_CLAUDE: 'investigador',
  NORIA_ROYAL_ENABLED: '1',
};

function semSegredos(env) {
  assert.equal(env.N8N_API_KEY, undefined);
  assert.equal(env.SUPABASE_SERVICE_ROLE_KEY, undefined);
  assert.equal(env.NORIA_VIGIA_USUARIO_CLAUDE, undefined);
  assert.equal(env.NORIA_ROYAL_ENABLED, '1');
}

test('diff de workflows: base no vigia sem senhas, branch no usuário isolado', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'isolamento-diff-'));
  const chamadas = [];
  const calcular = criarCalculadorWorkflowsAfetados({
    git: () => '',
    repoDir: '/dados/repo',
    worktreesBaseDir: base,
    prepararWorktreeImpl: () => ({ env: { MAGIA_TEST_MODULES: '/dados/repo/app/node_modules' } }),
    env: ENV_SERVICO,
    execFileSyncImpl: (comando, args, opcoes) => chamadas.push({ comando, args, cwd: opcoes.cwd, env: opcoes.env }),
  });

  await calcular('abc1234', 'vigia/caso-1');

  const builds = chamadas.filter((c) => c.comando !== 'chmod');
  assert.equal(builds.length, 2);
  const [doBase, daBranch] = builds;
  assert.equal(doBase.comando, process.execPath);
  assert.match(doBase.cwd, /diff-base-/);
  semSegredos(doBase.env);

  assert.equal(daBranch.comando, 'sudo');
  assert.deepEqual(daBranch.args.slice(0, 4), ['-n', '-H', '-u', 'investigador']);
  assert.ok(daBranch.args.includes(process.execPath));
  semSegredos(daBranch.env);
  // A pasta da branch foi liberada ao grupo antes do build.
  const chmod = chamadas.find((c) => c.comando === 'chmod');
  assert.deepEqual(chmod.args.slice(0, 2), ['-R', 'g+rwX']);
  assert.match(chmod.args[2], /diff-branch-/);
  assert.ok(chamadas.indexOf(chmod) < chamadas.indexOf(daBranch));
});

test('publicação: gerador da branch e validação no usuário isolado, sem senhas', async () => {
  const chamadas = [];
  const rodar = async (comando, args, opcoes = {}) => {
    chamadas.push({ comando, args, cwd: opcoes.cwd, env: opcoes.env });
    if (comando === 'git' && args[0] === 'rev-parse') return 'f'.repeat(40);
    if (comando === 'git' && args[0] === 'worktree' && args[1] === 'add') {
      fs.mkdirSync(path.join(args[args.length - 2], 'n8n', 'workflows'), { recursive: true });
    }
    return '';
  };
  const chmods = [];
  const builds = await gerarBuildsPadrao({
    correcao: { base: 'abc1234', commit: 'f'.repeat(40), branch: 'vigia/caso-1' },
    repoDir: '/dados/repo',
    rodar,
    fsImpl: { ...fs, chmodSync: (alvo, modo) => chmods.push([alvo, modo]) },
    env: ENV_SERVICO,
    prepararWorktreeImpl: () => ({ env: { MAGIA_TEST_MODULES: '/dados/repo/app/node_modules' } }),
  });
  try {
    const nodes = chamadas.filter((c) => c.comando !== 'git' && c.comando !== 'chmod');
    assert.equal(nodes.length, 2);
    assert.equal(nodes[0].comando, process.execPath);
    assert.match(nodes[0].cwd, /base$/);
    semSegredos(nodes[0].env);
    assert.equal(nodes[1].comando, 'sudo');
    assert.match(nodes[1].cwd, /branch$/);
    semSegredos(nodes[1].env);
    // A pasta temporária só é atravessável pelo grupo; a branch é liberada para o gerador isolado.
    assert.ok(chmods.some(([, modo]) => modo === 0o750));
    assert.ok(chamadas.some((c) => c.comando === 'chmod' && c.args[2] && /branch$/.test(c.args[2])));
    const validacao = comandoDaValidacao(ENV_SERVICO, '/tmp/pub/branch', builds.envBuild);
    assert.equal(validacao.comando, 'sudo');
    assert.equal(validacao.args[validacao.args.length - 1], path.join('/tmp/pub/branch', 'scripts', 'validate_noria_release.cjs'));
    semSegredos(validacao.env);
    assert.equal(validacao.env.MAGIA_TEST_MODULES, '/dados/repo/app/node_modules');
  } finally {
    await builds.limpar();
  }
});

test('workflow gerado que é link é recusado (o vigia não lê arquivos dele por atalho)', () => {
  if (process.platform === 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'isolamento-link-'));
  const pasta = path.join(dir, 'n8n', 'workflows');
  fs.mkdirSync(pasta, { recursive: true });
  const segredo = path.join(dir, 'segredo.json');
  fs.writeFileSync(segredo, '{"chave":"x"}');
  fs.symlinkSync(segredo, path.join(pasta, 'NORIA-CORE--wf1.json'));
  assert.throws(() => lerMapaWorkflowsGerados(dir), /não é arquivo comum/);
  assert.throws(() => lerWorkflowsDoDiretorio(dir, fs), /não é arquivo comum/);
});
