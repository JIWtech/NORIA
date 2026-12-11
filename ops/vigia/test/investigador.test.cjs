'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { montarChamada, investigar } = require('../lib/investigador.cjs');

function relatorioValido(sobrescrever = {}) {
  return {
    tenant: 'clinica_nubia_oficial',
    sintoma: 'Contingência no pedido de agenda sem serviço.',
    causa: 'O compositor não pedia os dados de check_availability.missing.',
    tipo: 'correcao',
    pergunta: null,
    correcao_resumo: 'Instrução do compositor + regra do auditor (noria_core.js).',
    arquivos: ['n8n/sources/noria_core.js'],
    testes: 'serviços 74/74, anti-hardcode OK',
    gemini_real: 'aprovado',
    workflows: ['noria-core'],
    branch: 'vigia/20261211-1405-1',
    precisa_humano: false,
    ...sobrescrever,
  };
}

function chamadaBase(sobrescrever = {}) {
  return montarChamada({
    worktree: '/tmp/worktree-f7k2',
    pacoteArquivo: '/tmp/pacote-f7k2.json',
    tetoUsd: 2.5,
    simuladorDir: '/tmp/simulador-copia',
    env: {
      PATH: '/usr/bin:/bin',
      HOME: '/home/vigia',
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token-secreto-123',
      GEMINI_API_KEY: 'gemini-key-secreta-456',
      SIM_MAX_CHAMADAS: '5',
    },
    ...sobrescrever,
  });
}

test('montarChamada não inclui variáveis proibidas mesmo que estejam em process.env', () => {
  const ambienteComSegredos = {
    PATH: '/usr/bin:/bin',
    HOME: '/home/vigia',
    CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token-ok',
    GEMINI_API_KEY: 'gemini-key-ok',
    SIM_MAX_CHAMADAS: '4',
    ANTHROPIC_API_KEY: 'sk-ant-proibida',
    SUPABASE_URL: 'https://proj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'srv-proibida',
    N8N_BASE_URL: 'https://n8n.exemplo',
    N8N_API_KEY: 'n8n-proibida',
    EVOLUTION_BASE_URL: 'https://evo.exemplo',
    EVOLUTION_API_KEY: 'evo-proibida',
    VARIAVEL_QUALQUER: 'nao-deve-vazar',
  };

  const chamada = montarChamada({
    worktree: '/srv/worktrees/vigia-ab12',
    pacoteArquivo: '/srv/pacotes/ab12.json',
    tetoUsd: 3,
    simuladorDir: '/srv/simulador',
    env: ambienteComSegredos,
  });

  assert.deepEqual(Object.keys(chamada.env).sort(), [
    'CLAUDE_CODE_OAUTH_TOKEN',
    'GEMINI_API_KEY',
    'HOME',
    'NORIA_SIMULADOR_DIR',
    'PATH',
    'SIM_MAX_CHAMADAS',
  ]);
  assert.equal(chamada.env.NORIA_SIMULADOR_DIR, '/srv/simulador');
  assert.equal(chamada.env.SIM_MAX_CHAMADAS, '4');
  assert.equal(chamada.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(chamada.env.SUPABASE_SERVICE_ROLE_KEY, undefined);
  assert.equal(chamada.env.N8N_API_KEY, undefined);
  assert.equal(chamada.env.EVOLUTION_API_KEY, undefined);
});

test('montarChamada inclui --effort high, flags obrigatórias e não inclui --bare', () => {
  const chamada = chamadaBase();

  assert.equal(chamada.comando, 'claude');
  assert.equal(chamada.cwd, '/tmp/worktree-f7k2');
  assert.equal(chamada.args[0], '-p');
  assert.match(chamada.args[1], /\/tmp\/pacote-f7k2\.json/);
  assert.equal(chamada.args.includes('--bare'), false);

  const esperarPar = (flag, valor) => {
    const idx = chamada.args.indexOf(flag);
    assert.notEqual(idx, -1, `flag ausente: ${flag}`);
    assert.equal(chamada.args[idx + 1], valor, `valor incorreto para ${flag}`);
  };

  esperarPar('--model', 'opus');
  esperarPar('--effort', 'high');
  esperarPar('--permission-mode', 'dontAsk');
  esperarPar('--permission-prompts', 'none');
  esperarPar('--settings', 'ops/vigia/investigador/settings.json');
  esperarPar('--append-system-prompt-file', 'ops/vigia/investigador/instrucoes.md');
  esperarPar('--max-budget-usd', '2.5');
  esperarPar('--output-format', 'json');
  esperarPar('--json-schema', 'ops/vigia/investigador/relatorio.schema.json');
});

test('investigar devolve tempo quando o dublê não termina', async () => {
  let sinalRecebido = null;
  const executar = (_chamada, { signal }) => {
    sinalRecebido = signal;
    return new Promise(() => {});
  };

  const resultado = await investigar({
    chamada: chamadaBase(),
    executar,
    timeoutMs: 25,
  });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, 'tempo');
  assert.equal(typeof resultado.detalhe, 'string');
  assert.equal(sinalRecebido?.aborted, true);
});

test('investigar devolve json_invalido quando falta structured_output', async () => {
  const executar = async () => ({
    codigo: 0,
    stdout: JSON.stringify({
      is_error: false,
      result: 'Investigação concluída sem esquema.',
      session_id: 'sess-1',
      total_cost_usd: 0.42,
    }),
    stderr: '',
  });

  const resultado = await investigar({
    chamada: chamadaBase(),
    executar,
    timeoutMs: 1000,
  });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, 'json_invalido');
  assert.match(resultado.detalhe, /structured_output/i);
});

test('investigar devolve json_invalido quando structured_output falha em validarRelatorio', async () => {
  const invalido = relatorioValido({ causa: '' });
  const executar = async () => ({
    codigo: 0,
    stdout: JSON.stringify({
      is_error: false,
      result: 'ok',
      session_id: 'sess-2',
      total_cost_usd: 0.5,
      structured_output: invalido,
    }),
    stderr: '',
  });

  const resultado = await investigar({
    chamada: chamadaBase(),
    executar,
    timeoutMs: 1000,
  });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, 'json_invalido');
  assert.match(resultado.detalhe, /causa/i);
});

test('investigar devolve limite_plano quando a saída indica limite de uso', async () => {
  const mensagens = [
    'Claude Usage Limit reached for this window.',
    'Error: rate limit exceeded, try again later.',
    'Session stopped: Limit Reached.',
  ];

  for (const texto of mensagens) {
    const executar = async () => ({
      codigo: 1,
      stdout: JSON.stringify({
        is_error: true,
        result: texto,
        session_id: 'sess-limite',
        total_cost_usd: 0.1,
      }),
      stderr: '',
    });

    const resultado = await investigar({
      chamada: chamadaBase(),
      executar,
      timeoutMs: 1000,
    });

    assert.equal(resultado.ok, false);
    assert.equal(resultado.motivo, 'limite_plano');
  }
});

test('investigar devolve falha quando is_error é true por teto de custo e oculta segredos', async () => {
  const chamada = chamadaBase();
  const executar = async () => ({
    codigo: 1,
    stdout: JSON.stringify({
      is_error: true,
      result: `Budget exceeded using token ${chamada.env.CLAUDE_CODE_OAUTH_TOKEN} e GEMINI_API_KEY=${chamada.env.GEMINI_API_KEY}`,
      session_id: 'sess-custo',
      total_cost_usd: 2.5,
    }),
    stderr: '',
  });

  const resultado = await investigar({
    chamada,
    executar,
    timeoutMs: 1000,
  });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, 'falha');
  assert.equal(resultado.detalhe.includes(chamada.env.CLAUDE_CODE_OAUTH_TOKEN), false);
  assert.equal(resultado.detalhe.includes(chamada.env.GEMINI_API_KEY), false);
});

test('investigar devolve ok com relatório válido e custo', async () => {
  const esperado = relatorioValido();
  const executar = async () => ({
    codigo: 0,
    stdout: JSON.stringify({
      is_error: false,
      result: 'Correção aplicada e validada.',
      session_id: 'sess-ok',
      total_cost_usd: 1.37,
      structured_output: esperado,
    }),
    stderr: '',
  });

  const resultado = await investigar({
    chamada: chamadaBase(),
    executar,
    timeoutMs: 1000,
  });

  assert.equal(resultado.ok, true);
  assert.deepEqual(resultado.relatorio, esperado);
  assert.equal(resultado.custoUsd, 1.37);
});

test('settings.json configura sandbox estrito, domínios permitidos e bloqueio de .env e publicação', () => {
  const caminho = path.join(__dirname, '..', 'investigador', 'settings.json');
  const settings = JSON.parse(fs.readFileSync(caminho, 'utf8'));

  assert.equal(settings.sandbox.enabled, true);
  assert.equal(settings.sandbox.failIfUnavailable, true);
  assert.equal(settings.sandbox.allowUnsandboxedCommands, false);
  assert.deepEqual(settings.sandbox.network.allowedDomains, [
    'api.anthropic.com',
    'generativelanguage.googleapis.com',
  ]);

  assert.ok(settings.permissions.deny.includes('Read(**/.env)'));
  assert.ok(settings.permissions.deny.includes('Read(**/.env.*)'));
  assert.ok(settings.permissions.deny.includes('Bash(git push *)'));
  assert.ok(settings.permissions.deny.includes('Bash(node scripts/publish*)'));
  assert.ok(settings.permissions.deny.includes('Bash(curl *)'));

  for (const permissao of [
    'Read',
    'Edit',
    'Write',
    'Bash(node *)',
    'Bash(git status*)',
    'Bash(git diff*)',
    'Bash(git add *)',
    'Bash(git commit *)',
  ]) {
    assert.ok(settings.permissions.allow.includes(permissao), `permissão ausente: ${permissao}`);
  }
});
