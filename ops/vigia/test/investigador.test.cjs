'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  montarChamada,
  investigar,
  executarProcesso,
  LIMITE_SAIDA_BYTES,
} = require('../lib/investigador.cjs');

const DIR_INVESTIGADOR = path.resolve(__dirname, '..', 'investigador');

function relatorioValido(sobrescrever = {}) {
  return {
    tenant: 'clinica_nubia_oficial',
    sintoma: 'Contingência no pedido de agenda sem serviço.',
    causa: 'O compositor não pedia os dados de check_availability.missing.',
    detalhe_tecnico: 'noria_core.js, compositor: ignora missing do check_availability.',
    contexto: 'Cliente pediu horário sem dizer o serviço; 3 vezes desde ontem; só este tenant.',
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

function valorFlag(args, flag) {
  const idx = args.indexOf(flag);
  assert.notEqual(idx, -1, `flag ausente: ${flag}`);
  return args[idx + 1];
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
    NORIA_VIGIA_REPO: '/dados/repo',
    VARIAVEL_QUALQUER: 'nao-deve-vazar',
  };

  const chamada = montarChamada({
    worktree: '/srv/worktrees/vigia-ab12',
    pacoteArquivo: '/srv/pacotes/ab12.json',
    tetoUsd: 3,
    simuladorDir: '/srv/simulador',
    env: ambienteComSegredos,
  });

  try {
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
    assert.equal(chamada.env.NORIA_VIGIA_REPO, undefined);
  } finally {
    chamada.limpar();
  }
});

test('montarChamada inclui --effort high, flags obrigatórias e não inclui --bare', () => {
  const chamada = chamadaBase({ simuladorDir: '' });

  try {
    assert.equal(chamada.comando, 'claude');
    assert.equal(chamada.cwd, '/tmp/worktree-f7k2');
    assert.equal(chamada.args[0], '-p');
    assert.match(chamada.args[1], /\/tmp\/pacote-f7k2\.json/);
    assert.equal(chamada.args.includes('--bare'), false);

    assert.equal(valorFlag(chamada.args, '--model'), 'opus');
    assert.equal(valorFlag(chamada.args, '--effort'), 'high');
    assert.equal(valorFlag(chamada.args, '--permission-mode'), 'dontAsk');
    assert.equal(valorFlag(chamada.args, '--permission-prompts'), 'none');
    assert.equal(valorFlag(chamada.args, '--settings'), path.join(DIR_INVESTIGADOR, 'settings.json'));
    assert.equal(
      valorFlag(chamada.args, '--append-system-prompt-file'),
      path.join(DIR_INVESTIGADOR, 'instrucoes.md'),
    );
    assert.equal(valorFlag(chamada.args, '--max-budget-usd'), '2.5');
    // stream-json traz o evento de uso do plano do Claude; o --verbose é exigido por ele no -p.
    assert.equal(valorFlag(chamada.args, '--output-format'), 'stream-json');
    assert.equal(chamada.args.includes('--verbose'), true);

    const esquemaTexto = valorFlag(chamada.args, '--json-schema');
    const esquema = JSON.parse(esquemaTexto);
    assert.equal(esquema.type, 'object');
    assert.equal(typeof esquema.properties, 'object');
  } finally {
    chamada.limpar();
  }
});

test('montarChamada isola o claude de MCP, plugins e skills da máquina', () => {
  const chamada = chamadaBase({ simuladorDir: '' });
  try {
    assert.equal(chamada.args.includes('--strict-mcp-config'), true);
    assert.equal(valorFlag(chamada.args, '--setting-sources'), 'project,local');
    assert.equal(chamada.args.includes('--disable-slash-commands'), true);
    // Só as ferramentas que o settings permite: as definições das outras custam ~34 mil tokens.
    assert.equal(valorFlag(chamada.args, '--tools'), 'Read,Glob,Grep,Edit,Write,Bash');
  } finally {
    chamada.limpar();
  }
});

function assertForaDe(caminho, diretorioBase) {
  const rel = path.relative(path.resolve(diretorioBase), path.resolve(caminho));
  assert.equal(
    rel !== '' && (rel.startsWith('..') || path.isAbsolute(rel)),
    true,
    `esperado caminho fora de ${diretorioBase}: ${caminho}`,
  );
}

test('montarChamada usa caminhos absolutos fora da worktree e passa esquema como texto JSON', () => {
  const worktree = path.join(os.tmpdir(), 'worktree-isolada-r1d');
  const chamada = chamadaBase({ worktree });

  try {
    const caminhoSettings = valorFlag(chamada.args, '--settings');
    const caminhoInstrucoes = valorFlag(chamada.args, '--append-system-prompt-file');
    const esquemaTexto = valorFlag(chamada.args, '--json-schema');

    assert.equal(path.isAbsolute(caminhoSettings), true);
    assert.equal(path.isAbsolute(caminhoInstrucoes), true);
    assertForaDe(caminhoSettings, worktree);
    assertForaDe(caminhoInstrucoes, worktree);
    assert.equal(esquemaTexto.endsWith('.json'), false);
    assert.doesNotThrow(() => JSON.parse(esquemaTexto));
    assert.match(chamada.args[1], /no-ar\/\*/);
    assert.match(chamada.args[1], /branch/i);
  } finally {
    chamada.limpar();
  }
});

test('montarChamada gera settings temporário fora da worktree com NORIA_VIGIA_HOME em sandbox.filesystem.denyRead', () => {
  const dirBaseTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'teste-vigia-r1d-'));
  const worktree = path.join(dirBaseTemp, 'worktree-caso');
  const tempSettings = path.join(dirBaseTemp, 'temp-settings');
  fs.mkdirSync(worktree, { recursive: true });
  fs.mkdirSync(tempSettings, { recursive: true });

  let chamada;
  try {
    chamada = montarChamada({
      worktree,
      pacoteArquivo: '/tmp/pacote-r1d.json',
      tetoUsd: 3,
      simuladorDir: '/tmp/simulador',
      tempDir: tempSettings,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: '/home/vigia',
        CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token-ok',
        GEMINI_API_KEY: 'gemini-key-ok',
        NORIA_VIGIA_HOME: '/var/lib/noria-vigia',
      },
    });

    assert.equal(chamada.env.NORIA_VIGIA_HOME, undefined);

    const caminhoSettings = valorFlag(chamada.args, '--settings');
    assert.equal(path.isAbsolute(caminhoSettings), true);
    assert.notEqual(caminhoSettings, path.join(DIR_INVESTIGADOR, 'settings.json'));
    assertForaDe(caminhoSettings, worktree);
    assert.equal(fs.existsSync(caminhoSettings), true);

    const gerado = JSON.parse(fs.readFileSync(caminhoSettings, 'utf8'));
    assert.equal(gerado.sandbox.enabled, true);
    assert.equal(gerado.sandbox.failIfUnavailable, true);
    assert.ok(Array.isArray(gerado.sandbox.filesystem.denyRead));
    assert.ok(gerado.sandbox.filesystem.denyRead.includes('/var/lib/noria-vigia'));

    chamada.limpar();
    assert.equal(fs.existsSync(caminhoSettings), false);

    assert.throws(
      () =>
        montarChamada({
          worktree,
          pacoteArquivo: '/tmp/pacote-r1d.json',
          tetoUsd: 3,
          tempDir: path.join(worktree, 'subpasta'),
          env: {
            PATH: '/usr/bin:/bin',
            NORIA_VIGIA_HOME: '/var/lib/noria-vigia',
          },
        }),
      /fora da worktree/i,
    );
  } finally {
    if (chamada && typeof chamada.limpar === 'function') chamada.limpar();
    fs.rmSync(dirBaseTemp, { recursive: true, force: true });
  }
});

test('montarChamada nega Read(/proc/**) e Read(<repoDir>/.local/**) em permissions.deny e sandbox.filesystem.denyRead', () => {
  const dirBaseTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'teste-vigia-r2c-deny-'));
  const worktree = path.join(dirBaseTemp, 'worktree-caso');
  const tempSettings = path.join(dirBaseTemp, 'temp-settings');
  fs.mkdirSync(worktree, { recursive: true });
  fs.mkdirSync(tempSettings, { recursive: true });

  let chamada;
  try {
    chamada = montarChamada({
      worktree,
      pacoteArquivo: '/tmp/pacote-r2c.json',
      tetoUsd: 3,
      simuladorDir: '/tmp/simulador',
      tempDir: tempSettings,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: '/home/vigia',
        CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token-ok',
        GEMINI_API_KEY: 'gemini-key-ok',
        NORIA_VIGIA_HOME: '/dados/vigia',
        NORIA_VIGIA_REPO: '/dados/repo/',
      },
    });

    assert.equal(chamada.env.NORIA_VIGIA_REPO, undefined);
    const caminhoSettings = valorFlag(chamada.args, '--settings');
    const gerado = JSON.parse(fs.readFileSync(caminhoSettings, 'utf8'));

    assert.ok(gerado.permissions.deny.includes('Read(/proc/**)'));
    assert.ok(gerado.permissions.deny.includes('Read(/dados/repo/.local/**)'));
    assert.ok(gerado.sandbox.filesystem.denyRead.includes('/proc'));
    assert.ok(gerado.sandbox.filesystem.denyRead.includes('/dados/repo/.local'));
    assert.ok(gerado.sandbox.filesystem.denyRead.includes('/dados/vigia'));
  } finally {
    if (chamada && typeof chamada.limpar === 'function') chamada.limpar();
    fs.rmSync(dirBaseTemp, { recursive: true, force: true });
  }
});

test('montarChamada inclui NORIA_SIMULADOR_DIR e git-common-dir da worktree em sandbox.filesystem.allowWrite', () => {
  const dirBaseTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'teste-vigia-r2c-write-'));
  const repoDir = path.join(dirBaseTemp, 'repo');
  const gitCommonDir = path.join(repoDir, '.git');
  const gitWorktreeDir = path.join(gitCommonDir, 'worktrees', 'caso-1');
  const worktree = path.join(dirBaseTemp, 'worktrees', 'caso-1');
  const tempSettings = path.join(dirBaseTemp, 'temp-settings');

  fs.mkdirSync(gitWorktreeDir, { recursive: true });
  fs.mkdirSync(worktree, { recursive: true });
  fs.mkdirSync(tempSettings, { recursive: true });
  fs.writeFileSync(path.join(gitWorktreeDir, 'commondir'), '../..\n', 'utf8');
  fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${gitWorktreeDir}\n`, 'utf8');

  let chamada;
  try {
    chamada = montarChamada({
      worktree,
      pacoteArquivo: '/tmp/pacote-r2c.json',
      tetoUsd: 3,
      simuladorDir: '/tmp/noria-simulador',
      tempDir: tempSettings,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: '/home/vigia',
        CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token-ok',
        GEMINI_API_KEY: 'gemini-key-ok',
      },
    });

    const caminhoSettings = valorFlag(chamada.args, '--settings');
    assertForaDe(caminhoSettings, worktree);
    const gerado = JSON.parse(fs.readFileSync(caminhoSettings, 'utf8'));

    assert.ok(Array.isArray(gerado.sandbox.filesystem.allowWrite));
    assert.ok(gerado.sandbox.filesystem.allowWrite.includes('/tmp/noria-simulador'));
    assert.ok(gerado.sandbox.filesystem.allowWrite.includes(path.resolve(gitCommonDir)));

    const dirLocalEsperado = `${path.resolve(repoDir).replace(/\\/g, '/')}/.local`;
    assert.ok(gerado.permissions.deny.includes(`Read(${dirLocalEsperado}/**)`));
    assert.ok(gerado.sandbox.filesystem.denyRead.includes(dirLocalEsperado));
  } finally {
    if (chamada && typeof chamada.limpar === 'function') chamada.limpar();
    fs.rmSync(dirBaseTemp, { recursive: true, force: true });
  }
});

test('montarChamada aceita gitCommonDir explícito e NORIA_SIMULADOR_DIR via env em sandbox.filesystem.allowWrite', () => {
  const dirBaseTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'teste-vigia-r2c-explicit-'));
  const worktree = path.join(dirBaseTemp, 'worktree-sem-git');
  const tempSettings = path.join(dirBaseTemp, 'temp-settings');
  fs.mkdirSync(worktree, { recursive: true });
  fs.mkdirSync(tempSettings, { recursive: true });

  let chamada;
  try {
    chamada = montarChamada({
      worktree,
      pacoteArquivo: '/tmp/pacote-r2c.json',
      tetoUsd: 3,
      gitCommonDir: '/dados/repo/.git',
      tempDir: tempSettings,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: '/home/vigia',
        CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token-ok',
        GEMINI_API_KEY: 'gemini-key-ok',
        NORIA_SIMULADOR_DIR: '/var/cache/simulador',
      },
    });

    const caminhoSettings = valorFlag(chamada.args, '--settings');
    const gerado = JSON.parse(fs.readFileSync(caminhoSettings, 'utf8'));

    assert.ok(gerado.sandbox.filesystem.allowWrite.includes('/var/cache/simulador'));
    assert.ok(gerado.sandbox.filesystem.allowWrite.includes('/dados/repo/.git'));
    assert.ok(gerado.permissions.deny.includes('Read(/dados/repo/.local/**)'));
    assert.ok(gerado.sandbox.filesystem.denyRead.includes('/dados/repo/.local'));
  } finally {
    if (chamada && typeof chamada.limpar === 'function') chamada.limpar();
    fs.rmSync(dirBaseTemp, { recursive: true, force: true });
  }
});

test('montarChamada detecta .git diretório direto na worktree para sandbox.filesystem.allowWrite', () => {
  const dirBaseTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'teste-vigia-r2c-gitdir-'));
  const worktree = path.join(dirBaseTemp, 'repo-direto');
  const pastaGit = path.join(worktree, '.git');
  const tempSettings = path.join(dirBaseTemp, 'temp-settings');
  fs.mkdirSync(pastaGit, { recursive: true });
  fs.mkdirSync(tempSettings, { recursive: true });

  let chamada;
  try {
    chamada = montarChamada({
      worktree,
      pacoteArquivo: '/tmp/pacote-r2c.json',
      tetoUsd: 2,
      tempDir: tempSettings,
      env: {
        PATH: '/usr/bin:/bin',
      },
    });

    const caminhoSettings = valorFlag(chamada.args, '--settings');
    const gerado = JSON.parse(fs.readFileSync(caminhoSettings, 'utf8'));
    assert.ok(gerado.sandbox.filesystem.allowWrite.includes(path.resolve(pastaGit)));
  } finally {
    if (chamada && typeof chamada.limpar === 'function') chamada.limpar();
    fs.rmSync(dirBaseTemp, { recursive: true, force: true });
  }
});

test('investigar remove o arquivo temporário de settings após concluir', async () => {
  const dirBaseTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'teste-vigia-limpeza-'));
  const worktree = path.join(dirBaseTemp, 'worktree-caso');
  const tempSettings = path.join(dirBaseTemp, 'temp-settings');
  fs.mkdirSync(worktree, { recursive: true });
  fs.mkdirSync(tempSettings, { recursive: true });

  try {
    const chamada = montarChamada({
      worktree,
      pacoteArquivo: '/tmp/pacote-r1d.json',
      tetoUsd: 2,
      tempDir: tempSettings,
      env: {
        PATH: '/usr/bin:/bin',
        CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token-ok',
        GEMINI_API_KEY: 'gemini-key-ok',
        NORIA_VIGIA_HOME: '/srv/vigia-home',
      },
    });
    const caminhoSettings = valorFlag(chamada.args, '--settings');
    assert.equal(fs.existsSync(caminhoSettings), true);

    const resultado = await investigar({
      chamada,
      executar: async () => ({
        codigo: 0,
        stdout: JSON.stringify({
          is_error: false,
          result: 'ok',
          total_cost_usd: 0.5,
          structured_output: relatorioValido(),
        }),
        stderr: '',
      }),
      timeoutMs: 1000,
    });

    assert.equal(resultado.ok, true);
    assert.equal(fs.existsSync(caminhoSettings), false);
  } finally {
    fs.rmSync(dirBaseTemp, { recursive: true, force: true });
  }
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

test('investigar espera o encerramento do processo antes de devolver tempo', async () => {
  let fechou = false;
  const executar = (_chamada, { signal }) =>
    new Promise((resolve) => {
      signal.addEventListener(
        'abort',
        () => {
          setTimeout(() => {
            fechou = true;
            resolve({ codigo: null, stdout: '', stderr: '' });
          }, 40);
        },
        { once: true },
      );
    });

  const resultado = await investigar({
    chamada: chamadaBase(),
    executar,
    timeoutMs: 20,
    esperaEncerramentoMs: 500,
  });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, 'tempo');
  assert.equal(fechou, true);
});

test('investigar devolve o uso do plano lido do stream junto com o relatório', async () => {
  const executar = async () => ({
    codigo: 0,
    stdout: `${JSON.stringify({ is_error: false, structured_output: relatorioValido(), total_cost_usd: 0.42, session_id: 's' })}\n`,
    stderr: '',
    plano: { cincoHoras: 0.77, semana: 0.57 },
  });
  const resultado = await investigar({ chamada: chamadaBase(), executar, timeoutMs: 1000 });
  assert.equal(resultado.ok, true);
  assert.deepEqual(resultado.plano, { cincoHoras: 0.77, semana: 0.57 });
});

test('executarProcesso lê o stream do Claude: devolve só o resultado e o uso do plano', async () => {
  const linhas = [
    { type: 'system', subtype: 'init' },
    { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.4 }, seven_day: { utilization: 0.1 } } } },
    { type: 'assistant', message: { content: 'pensando' } },
    { type: 'result', is_error: false, total_cost_usd: 0.1 },
  ].map((l) => JSON.stringify(l)).join('\n');
  const resultado = await executarProcesso({
    comando: process.execPath,
    args: ['-e', `process.stdout.write(${JSON.stringify(linhas)})`],
    env: process.env,
    cwd: os.tmpdir(),
  });
  assert.equal(resultado.codigo, 0);
  assert.deepEqual(JSON.parse(resultado.stdout), { type: 'result', is_error: false, total_cost_usd: 0.1 });
  assert.deepEqual(resultado.plano, { cincoHoras: 0.4, semana: 0.1 });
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

test('investigar detecta limite_plano pelo stderr mesmo quando stdout traz JSON sem menção ao limite', async () => {
  const casos = [
    {
      codigo: 1,
      stdout: JSON.stringify({ is_error: true, result: 'Falha na execução.' }),
      stderr: 'Error: Claude usage limit reached for this account.',
    },
    {
      codigo: 1,
      stdout: JSON.stringify({ is_error: false, result: 'Interrompido antes do término.' }),
      stderr: 'HTTP 429 rate limit exceeded',
    },
    {
      codigo: 0,
      stdout: JSON.stringify({ is_error: false, result: 'Sessão encerrada.' }),
      stderr: 'Plan limit reached.',
    },
  ];

  for (const saida of casos) {
    const resultado = await investigar({
      chamada: chamadaBase(),
      executar: async () => saida,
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

test('investigar oculta Bearer e credenciais em URL via sanitizar.cjs', async () => {
  const chamada = chamadaBase();
  const executar = async () => ({
    codigo: 1,
    stdout: '',
    stderr: 'Erro com Authorization: Bearer segredo-bearer-999 e https://usuario:senha123@api.exemplo/v1',
  });

  const resultado = await investigar({
    chamada,
    executar,
    timeoutMs: 1000,
  });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, 'falha');
  assert.equal(resultado.detalhe.includes('segredo-bearer-999'), false);
  assert.equal(resultado.detalhe.includes('senha123'), false);
  assert.match(resultado.detalhe, /\[OCULTO\]/);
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
  // Sem urgência no relatório, o vigia completa como média.
  assert.deepEqual(resultado.relatorio, { ...esperado, urgencia: 'media' });
  assert.equal(resultado.custoUsd, 1.37);
});

test('investigar devolve sessionId da saída JSON', async () => {
  const executar = async () => ({
    codigo: 0,
    stdout: JSON.stringify({ is_error: false, session_id: 'sess-abc', total_cost_usd: 0.5, structured_output: relatorioValido() }),
    stderr: '',
  });
  const resultado = await investigar({ chamada: chamadaBase(), executar, timeoutMs: 1000 });
  assert.equal(resultado.sessionId, 'sess-abc');

  const semSessao = async () => ({
    codigo: 0,
    stdout: JSON.stringify({ is_error: false, total_cost_usd: 0.5, structured_output: relatorioValido() }),
    stderr: '',
  });
  assert.equal((await investigar({ chamada: chamadaBase(), executar: semSessao, timeoutMs: 1000 })).sessionId, null);
});

test('investigar usa o validador recebido', async () => {
  const saida = { resposta: 'oi', acao: 'nenhuma' };
  const executar = async () => ({
    codigo: 0,
    stdout: JSON.stringify({ is_error: false, session_id: 's', total_cost_usd: 0.1, structured_output: saida }),
    stderr: '',
  });
  const aceito = await investigar({ chamada: chamadaBase(), executar, timeoutMs: 1000, validar: () => ({ ok: true, erros: [] }) });
  assert.equal(aceito.ok, true);
  assert.deepEqual(aceito.relatorio, saida);

  const recusado = await investigar({ chamada: chamadaBase(), executar, timeoutMs: 1000, validar: () => ({ ok: false, erros: ['x'] }) });
  assert.equal(recusado.motivo, 'json_invalido');
});

test('executarProcesso inicia em grupo detached, encerra com -pid no cancelamento e aguarda close', async () => {
  let opcoesSpawn = null;
  const filhoFalso = new EventEmitter();
  filhoFalso.pid = 4321;
  filhoFalso.stdout = new EventEmitter();
  filhoFalso.stderr = new EventEmitter();
  filhoFalso.kill = () => {};

  const sinaisEnviados = [];
  const spawnImpl = (_cmd, _args, opcoes) => {
    opcoesSpawn = opcoes;
    return filhoFalso;
  };
  const matar = (pid, sinal) => {
    sinaisEnviados.push({ pid, sinal });
  };

  const controller = new AbortController();
  let resolveu = false;
  const promessa = executarProcesso(
    { comando: 'claude', args: [], env: {}, cwd: os.tmpdir() },
    {
      signal: controller.signal,
      graceKillMs: 30,
      spawnImpl,
      matar,
      plataforma: 'linux',
    },
  ).then((res) => {
    resolveu = true;
    return res;
  });

  assert.equal(opcoesSpawn.detached, true);

  controller.abort();
  assert.deepEqual(sinaisEnviados, [{ pid: -4321, sinal: 'SIGTERM' }]);
  assert.equal(resolveu, false);

  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(sinaisEnviados, [
    { pid: -4321, sinal: 'SIGTERM' },
    { pid: -4321, sinal: 'SIGKILL' },
  ]);
  assert.equal(resolveu, false);

  filhoFalso.emit('close', null);
  const resultado = await promessa;
  assert.equal(resolveu, true);
  assert.equal(resultado.codigo, null);
});

test('executarProcesso executa script Node real e retorna stdout, stderr e código', async () => {
  const resultado = await executarProcesso({
    comando: process.execPath,
    args: [
      '-e',
      'process.stdout.write(JSON.stringify({ ok: true })); process.stderr.write("aviso");',
    ],
    env: process.env,
    cwd: os.tmpdir(),
  });

  assert.equal(resultado.codigo, 0);
  assert.equal(resultado.stdout, '{"ok":true}');
  assert.equal(resultado.stderr, 'aviso');
  assert.equal(resultado.stdoutTruncado, false);
  assert.equal(resultado.stderrTruncado, false);
});

test('executarProcesso aplica teto de 2 MB em stdout e stderr com script Node real', async () => {
  const excedente = LIMITE_SAIDA_BYTES + 32 * 1024;
  const resultado = await executarProcesso({
    comando: process.execPath,
    args: [
      '-e',
      `process.stdout.write('A'.repeat(${excedente})); process.stderr.write('E'.repeat(${excedente}));`,
    ],
    env: process.env,
    cwd: os.tmpdir(),
  });

  assert.equal(LIMITE_SAIDA_BYTES, 2 * 1024 * 1024);
  assert.equal(resultado.codigo, 0);
  assert.equal(Buffer.byteLength(resultado.stdout, 'utf8'), LIMITE_SAIDA_BYTES);
  assert.equal(Buffer.byteLength(resultado.stderr, 'utf8'), LIMITE_SAIDA_BYTES);
  assert.equal(resultado.stdoutTruncado, true);
  assert.equal(resultado.stderrTruncado, true);
});

test('executarProcesso encerra script Node real quando abortado por signal', async () => {
  const controller = new AbortController();
  const temporizador = setTimeout(() => controller.abort(), 100);

  try {
    const resultado = await executarProcesso(
      {
        comando: process.execPath,
        args: ['-e', 'setInterval(() => {}, 1000);'],
        env: process.env,
        cwd: os.tmpdir(),
      },
      {
        signal: controller.signal,
        graceKillMs: 200,
      },
    );

    assert.equal(controller.signal.aborted, true);
    assert.notEqual(resultado.codigo, 0);
  } finally {
    clearTimeout(temporizador);
  }
});

test('settings.json configura sandbox estrito, domínios permitidos e bloqueio de .env e publicação', () => {
  const caminho = path.join(DIR_INVESTIGADOR, 'settings.json');
  const settings = JSON.parse(fs.readFileSync(caminho, 'utf8'));

  assert.equal(settings.sandbox.enabled, true);
  assert.equal(settings.sandbox.failIfUnavailable, true);
  assert.equal(settings.sandbox.allowUnsandboxedCommands, false);
  assert.deepEqual(settings.sandbox.network.allowedDomains, [
    'api.anthropic.com',
    'generativelanguage.googleapis.com',
  ]);
  assert.ok(Array.isArray(settings.sandbox.filesystem.denyRead));
  assert.ok(settings.sandbox.filesystem.denyRead.includes('/proc'));
  assert.ok(Array.isArray(settings.sandbox.filesystem.allowWrite));

  assert.ok(settings.permissions.deny.includes('Read(**/.env)'));
  assert.ok(settings.permissions.deny.includes('Read(**/.env.*)'));
  assert.ok(settings.permissions.deny.includes('Read(/proc/**)'));
  assert.ok(settings.permissions.deny.includes('Bash(git push *)'));
  assert.ok(settings.permissions.deny.includes('Bash(node scripts/publish*)'));
  assert.ok(settings.permissions.deny.includes('Bash(curl *)'));

  assert.equal(settings.permissions.allow.includes('Edit'), false);
  assert.equal(settings.permissions.allow.includes('Write'), false);

  for (const permissao of [
    'Read',
    'Glob',
    'Grep',
    // Edit(./**) cobre também o Write; regra Write(...) é ignorada pelo Claude Code e só gera aviso.
    'Edit(./**)',
    'Bash(node *)',
    'Bash(git status*)',
    'Bash(git diff*)',
    'Bash(git rev-parse *)',
    'Bash(git branch --show-current)',
    'Bash(git tag --list*)',
    'Bash(git log*)',
    'Bash(git show*)',
  ]) {
    assert.ok(settings.permissions.allow.includes(permissao), `permissão ausente: ${permissao}`);
  }
  // Quem grava o commit é o vigia (commit_vigia.cjs): o investigador não escreve no repositório.
  assert.equal(settings.permissions.allow.some((p) => /git (add|commit)/.test(p)), false);
});

// O conteúdo do "Mapa do sistema" é conferido em instrucoes.test.cjs.
test('instrucoes.md orienta uso do mapa de marcas no-ar/* e do branch atual do pacote', () => {
  const caminho = path.join(DIR_INVESTIGADOR, 'instrucoes.md');
  const conteudo = fs.readFileSync(caminho, 'utf8');

  assert.match(conteudo, /no-ar\/\*/);
  assert.match(conteudo, /branch atual/i);
});

test('investigar cancelado por sinal externo devolve motivo cancelado e repassa o abort', async () => {
  const externo = new AbortController();
  let sinalVisto = null;
  const executar = (_chamada, { signal }) => new Promise((resolve) => {
    sinalVisto = signal;
    signal.addEventListener('abort', () => resolve({ codigo: null, stdout: '', stderr: 'killed' }), { once: true });
  });
  const promessa = investigar({
    chamada: { comando: 'claude', args: [], env: {} },
    executar,
    timeoutMs: 60_000,
    signal: externo.signal,
  });
  await new Promise((resolve) => setImmediate(resolve));
  externo.abort();
  const resultado = await promessa;
  assert.equal(sinalVisto.aborted, true);
  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, 'cancelado');
});

test('investigar com sinal já abortado não executa', async () => {
  const externo = new AbortController();
  externo.abort();
  let executou = false;
  const resultado = await investigar({
    chamada: { comando: 'claude', args: [], env: {} },
    executar: async () => { executou = true; return { codigo: 0, stdout: '{}', stderr: '' }; },
    signal: externo.signal,
  });
  assert.equal(executou, false);
  assert.equal(resultado.motivo, 'cancelado');
});
